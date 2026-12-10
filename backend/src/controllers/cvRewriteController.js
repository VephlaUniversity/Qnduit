
import { rateLimit } from "express-rate-limit";

import CvRewrite from "../models/CvRewrite.js";
import { resolveSubscriptionStatus } from "../services/subscriptionStatus.js";
import { loadAndParseActiveMasterCv } from "../services/cvRewriteSource.js";
import { generateTailoredCv } from "../services/cvRewriteAi.js";
import { renderCvExport } from "../services/cvRewriteExport.js";

export const cvRewriteLimit = rateLimit({
  windowMs: 60000,
  limit: 4,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: req => String(req.user._id),
  message: {
    success: false,
    message: "Please wait before generating another tailored CV.",
  },
});

let inflight = 0;

export function cvRewriteCapacity(_req, res, next) {
  if (inflight >= 2) {
    return res
      .status(429)
      .set("Retry-After", "5")
      .json({
        success: false,
        message: "CV Rewrite is busy. Please try again shortly.",
      });
  }

  inflight++;

  let released = false;

  const release = () => {
    if (released) return;

    released = true;
    inflight--;

    res.removeListener("finish", release);
    res.removeListener("close", release);
  };

  res.once("finish", release);
  res.once("close", release);

  next();
}

export async function requireCvRewriteAccess(req, res, next) {
  try {
    const status = await resolveSubscriptionStatus({
      accountId: req.user._id,
      role: "talent",
    });

    if (status.eligibility?.talentPublicProfile !== true) {
      return res.status(403).json({
        success: false,
        code: "PAID_SUBSCRIPTION_REQUIRED",
        message: "An active Public subscription is required to use CV Rewrite.",
      });
    }

    next();
  } catch {
    return res.status(503).json({
      success: false,
      message: "Your subscription status could not be verified. Please try again.",
    });
  }
}

function validateJobInput(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  const description =
    typeof value.description === "string"
      ? value.description.trim()
      : "";

  const title =
    typeof value.title === "string"
      ? value.title.trim()
      : "";

  const company =
    typeof value.company === "string"
      ? value.company.trim()
      : "";

  if (
    !description ||
    description.length > 30000 ||
    title.length > 300 ||
    company.length > 300
  ) {
    return null;
  }

  return {
    source: "manual",
    title,
    company,
    description,
  };
}

export async function generateCvRewrite(req, res) {
  res.set("Cache-Control", "private, no-store");

  const job = validateJobInput(req.body?.job);

  if (!job) {
    return res.status(400).json({
      success: false,
      message: "Provide a valid job description before generating your tailored CV.",
    });
  }

  const controller = new AbortController();

  const stop = () => {
    if (!res.writableEnded) {
      controller.abort();
    }
  };

  req.on("aborted", stop);
  res.on("close", stop);

  let parsedDocument;

  try {
    const source = await loadAndParseActiveMasterCv(
      req.user._id,
      { signal: controller.signal }
    );

    parsedDocument = source.parsedDocument;

    if (controller.signal.aborted) return;

    const generated = await generateTailoredCv({
      parsedDocument,
      job,
      signal: controller.signal,
    });

    if (controller.signal.aborted) return;

    const rewrite = await CvRewrite.create({
      talent: req.user._id,
      sourceCv: source.sourceCv,
      job,
      content: generated.content,
      evidence: generated.evidence,
      warnings: generated.warnings.map(value =>
        String(value).slice(0, 500)
      ),
      generation: generated.generation,
      revision: 1,
    });

    if (controller.signal.aborted) return;

    return res.status(201).json({
      success: true,
      rewrite: {
        id: String(rewrite._id),
        sourceCv: {
          fileName: rewrite.sourceCv.fileName,
          format: rewrite.sourceCv.format,
        },
        job: rewrite.job,
        content: rewrite.content,
        evidence: rewrite.evidence,
        warnings: rewrite.warnings,
        revision: rewrite.revision,
        createdAt: rewrite.createdAt,
        updatedAt: rewrite.updatedAt,
      },
    });
  } catch (error) {
    if (controller.signal.aborted) return;

    const statusCode =
      Number.isInteger(error.statusCode) &&
      error.statusCode >= 400 &&
      error.statusCode <= 599
        ? error.statusCode
        : error.name === "ValidationError"
          ? 422
          : 500;

    const message =
      statusCode === 500
        ? "Unable to generate your tailored CV. Please try again."
        : error.message;

    return res.status(statusCode).json({
      success: false,
      code: error.code || "CV_REWRITE_FAILED",
      message,
    });
  } finally {
    req.removeListener("aborted", stop);
    res.removeListener("close", stop);

    if (parsedDocument?.segments) {
      parsedDocument.segments.length = 0;
    }

    parsedDocument = undefined;
  }
}


export async function getCvRewriteHistory(req, res) {
  res.set("Cache-Control", "private, no-store");

  const rawLimit = req.query.limit ?? "10";
  const cursor = req.query.before ?? null;

  const limit = Number(rawLimit);

  if (
    typeof rawLimit !== "string" ||
    !/^\d+$/.test(rawLimit) ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 50
  ) {
    return res.status(400).json({
      success: false,
      message: "Invalid history pagination limit.",
    });
  }

  if (
    cursor !== null &&
    (
      typeof cursor !== "string" ||
      !/^[a-f\d]{24}$/i.test(cursor)
    )
  ) {
    return res.status(400).json({
      success: false,
      message: "Invalid history cursor.",
    });
  }

  try {
    const filter = {
      talent: req.user._id,
    };

    if (cursor) {
      const anchor = await CvRewrite.findOne({
        _id: cursor,
        talent: req.user._id,
      })
        .select("_id createdAt")
        .lean();

      if (!anchor) {
        return res.status(400).json({
          success: false,
          message: "Invalid history cursor.",
        });
      }

      filter.$or = [
        { createdAt: { $lt: anchor.createdAt } },
        {
          createdAt: anchor.createdAt,
          _id: { $lt: anchor._id },
        },
      ];
    }

    const records = await CvRewrite.find(filter)
      .select(
        "_id sourceCv.fileName sourceCv.format job.source job.title job.company application.source application.applicationId warnings revision createdAt updatedAt"
      )
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1)
      .lean();

    const hasMore = records.length > limit;
    const rewrites = hasMore
      ? records.slice(0, limit)
      : records;

    return res.json({
      success: true,
      rewrites: rewrites.map(record => ({
        id: String(record._id),
        sourceCv: {
          fileName: record.sourceCv.fileName,
          format: record.sourceCv.format,
        },
        job: record.job,
        application: record.application || null,
        warnings: record.warnings || [],
        revision: record.revision,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
      })),
      pagination: {
        limit,
        hasMore,
        nextCursor: hasMore
          ? String(rewrites[rewrites.length - 1]._id)
          : null,
      },
    });
  } catch {
    return res.status(500).json({
      success: false,
      message: "Unable to load CV Rewrite history.",
    });
  }
}

export async function getCvRewrite(req, res) {
  res.set("Cache-Control", "private, no-store");

  const { rewriteId } = req.params;

  if (!/^[a-f\d]{24}$/i.test(rewriteId)) {
    return res.status(400).json({
      success: false,
      message: "Invalid CV Rewrite ID.",
    });
  }

  try {
    const record = await CvRewrite.findOne({
      _id: rewriteId,
      talent: req.user._id,
    })
      .select(
        "_id sourceCv.fileName sourceCv.format job application content evidence warnings generation.provider generation.model generation.promptVersion generation.completedAt revision createdAt updatedAt"
      )
      .lean();

    if (!record) {
      return res.status(404).json({
        success: false,
        message: "CV Rewrite not found.",
      });
    }

    return res.json({
      success: true,
      rewrite: {
        id: String(record._id),
        sourceCv: {
          fileName: record.sourceCv.fileName,
          format: record.sourceCv.format,
        },
        job: record.job,
        application: record.application || null,
        content: record.content,
        evidence: record.evidence,
        warnings: record.warnings || [],
        generation: record.generation,
        revision: record.revision,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
      },
    });
  } catch {
    return res.status(500).json({
      success: false,
      message: "Unable to retrieve this CV Rewrite.",
    });
  }
}


function collectContentValues(value, prefix = "", result = new Map()) {
  if (typeof value === "string") {
    if (value.trim()) result.set(prefix, value);
    return result;
  }

  if (Array.isArray(value)) {
    value.forEach((item, index) => {
      collectContentValues(
        item,
        prefix ? `${prefix}.${index}` : String(index),
        result
      );
    });
    return result;
  }

  if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      collectContentValues(
        child,
        prefix ? `${prefix}.${key}` : key,
        result
      );
    }
  }

  return result;
}

export async function editCvRewrite(req, res) {
  res.set("Cache-Control", "private, no-store");

  const { rewriteId } = req.params;
  const { expectedRevision, content } = req.body || {};

  if (!/^[a-f\d]{24}$/i.test(rewriteId)) {
    return res.status(400).json({
      success: false,
      message: "Invalid CV Rewrite ID.",
    });
  }

  if (
    !Number.isSafeInteger(expectedRevision) ||
    expectedRevision < 1 ||
    !content ||
    typeof content !== "object" ||
    Array.isArray(content)
  ) {
    return res.status(400).json({
      success: false,
      message: "A valid CV and revision number are required.",
    });
  }

  try {
    const record = await CvRewrite.findOne({
      _id: rewriteId,
      talent: req.user._id,
    });

    if (!record) {
      return res.status(404).json({
        success: false,
        message: "CV Rewrite not found.",
      });
    }

    if (record.revision !== expectedRevision) {
      return res.status(409).json({
        success: false,
        code: "CV_REWRITE_VERSION_CONFLICT",
        message: "This CV was updated elsewhere. Refresh it before saving again.",
        currentRevision: record.revision,
      });
    }

    const previousContent = record.content.toObject();
    const previousValues = collectContentValues(previousContent);

    record.content = content;
    await record.validate();

    const updatedContent = record.content.toObject();
    const updatedValues = collectContentValues(updatedContent);

    // Keep evidence only when the exact generated text is unchanged.
    const retainedEvidence = (record.evidence || []).filter(entry =>
      previousValues.has(entry.path) &&
      updatedValues.has(entry.path) &&
      previousValues.get(entry.path) === updatedValues.get(entry.path)
    );

    const verifiedPaths = new Set(
      retainedEvidence.map(entry => entry.path)
    );

    const unverifiedFields = [...updatedValues.keys()].filter(
      field => !verifiedPaths.has(field)
    );

    const warnings = [...(record.warnings || [])];

    if (unverifiedFields.length) {
      warnings.push(
        "Some CV fields have been manually changed or added. Review these fields against your original CV."
      );
    }

    const saved = await CvRewrite.findOneAndUpdate(
      {
        _id: rewriteId,
        talent: req.user._id,
        revision: expectedRevision,
      },
      {
        $set: {
          content: updatedContent,
          evidence: retainedEvidence,
          warnings: [...new Set(warnings)].slice(0, 30),
        },
        $inc: {
          revision: 1,
        },
      },
      {
        new: true,
        runValidators: true,
      }
    )
      .select(
        "_id content evidence warnings revision updatedAt"
      )
      .lean();

    if (!saved) {
      return res.status(409).json({
        success: false,
        code: "CV_REWRITE_VERSION_CONFLICT",
        message: "This CV was updated elsewhere. Refresh it before saving again.",
      });
    }

    return res.json({
      success: true,
      rewrite: {
        id: String(saved._id),
        content: saved.content,
        evidence: saved.evidence,
        warnings: saved.warnings,
        revision: saved.revision,
        updatedAt: saved.updatedAt,
        unverifiedFields,
      },
    });
  } catch (error) {
    if (error.name === "ValidationError" || error.name === "StrictModeError") {
      return res.status(422).json({
        success: false,
        message: "Some CV fields contain invalid values. Review your changes.",
      });
    }

    return res.status(500).json({
      success: false,
      message: "Unable to save your CV changes. Please try again.",
    });
  }
}


export async function exportCvRewrite(req, res) {
  res.set("Cache-Control", "private, no-store");

  const { rewriteId, format } = req.params;

  if (!/^[a-f\d]{24}$/i.test(rewriteId)) {
    return res.status(400).json({
      success: false,
      message: "Invalid CV Rewrite ID.",
    });
  }

  if (!["pdf", "docx"].includes(format)) {
    return res.status(400).json({
      success: false,
      message: "Choose PDF or DOCX format.",
    });
  }

  try {
    const record = await CvRewrite.findOne({
      _id: rewriteId,
      talent: req.user._id,
    })
      .select("content")
      .lean();

    if (!record) {
      return res.status(404).json({
        success: false,
        message: "CV Rewrite not found.",
      });
    }

    const result = await renderCvExport(
      record.content,
      format
    );

    const rawName =
      record.content?.contact?.fullName || "Candidate";

    const safeName = rawName
      .normalize("NFKC")
      .replace(/[\r\n\\/"<>:*?|]/g, "")
      .trim()
      .slice(0, 80) || "Candidate";

    const fallbackName = safeName
      .replace(/[^A-Za-z0-9._-]/g, "_");

    const filename = `${fallbackName}_Tailored_CV.${result.extension}`;

    const encodedFilename = encodeURIComponent(
      `${safeName}_Tailored_CV.${result.extension}`
    );

    res.set({
      "Content-Type": result.mimeType,
      "Content-Length": String(result.buffer.length),
      "Content-Disposition":
        `attachment; filename="${filename}"; filename*=UTF-8''${encodedFilename}`,
      "X-Content-Type-Options": "nosniff",
    });

    return res.end(result.buffer);
  } catch (error) {
    if (error.statusCode && error.statusCode >= 400) {
      return res.status(error.statusCode).json({
        success: false,
        code: error.code || "CV_EXPORT_FAILED",
        message: error.message,
      });
    }

    return res.status(500).json({
      success: false,
      message: "Unable to export this CV. Please try again.",
    });
  }
}



