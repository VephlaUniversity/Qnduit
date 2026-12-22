
import mongoose from "mongoose";

import AnonymousCvRewrite from "../models/AnonymousCvRewrite.js";

import {
  renderCvExport,
} from "../services/cvRewriteExport.js";

import CvRewriteTrialAttempt from "../models/CvRewriteTrialAttempt.js";

const sendError = (res, error) => {
  const statusCode =
    Number.isInteger(error.statusCode) &&
    error.statusCode >= 400 &&
    error.statusCode <= 599
      ? error.statusCode
      : 500;

  return res.status(statusCode).json({
    success: false,
    code: error.code || "CV_TRIAL_RESULT_FAILED",
    message:
      statusCode === 500
        ? "Unable to process this CV. Please try again."
        : error.message,
  });
};

function validRewriteId(value) {
  return (
    typeof value === "string" &&
    /^[a-f\d]{24}$/i.test(value)
  );
}

function collectContentValues(value, prefix = "", result = new Map()) {
  if (typeof value === "string") {
    if (value.trim()) {
      result.set(prefix, value);
    }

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

function serializeRewrite(record) {
  return {
    id: String(record._id),

    sourceCv: {
      fileName: record.sourceCv.fileName,
      format: record.sourceCv.format,
    },

    job: record.job,
    content: record.content,
    evidence: record.evidence,
    warnings: record.warnings || [],
    generation: record.generation,

    revision: record.revision,

    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    expiresAt: record.expiresAt,
  };
}

async function findOwnedRewrite(rewriteId, trialId) {
  if (!validRewriteId(rewriteId)) {
    const error = new Error("Invalid CV Rewrite ID.");
    error.statusCode = 400;
    error.code = "INVALID_REWRITE_ID";
    throw error;
  }

  const record = await AnonymousCvRewrite.findOne({
    _id: rewriteId,
    trial: trialId,
  });

  if (!record) {
    const error = new Error("CV Rewrite not found.");
    error.statusCode = 404;
    error.code = "CV_TRIAL_RESULT_NOT_FOUND";
    throw error;
  }

  if (record.expiresAt.getTime() <= Date.now()) {
    const error = new Error(
      "This generated CV has expired. Generate a new one if you have an attempt remaining."
    );

    error.statusCode = 410;
    error.code = "CV_TRIAL_RESULT_EXPIRED";

    throw error;
  }

  return record;
}

export async function getAnonymousCvRewrite(req, res) {
  res.set("Cache-Control", "private, no-store");

  try {
    const { trial } = req.cvRewriteTrial;

    const record = await findOwnedRewrite(
      req.params.rewriteId,
      trial._id
    );

    return res.json({
      success: true,
      rewrite: serializeRewrite(record),
    });
  } catch (error) {
    return sendError(res, error);
  }
}

export async function editAnonymousCvRewrite(req, res) {
  res.set("Cache-Control", "private, no-store");

  const { trial } = req.cvRewriteTrial;

  const {
    rewriteId,
  } = req.params;

  const {
    expectedRevision,
    content,
  } = req.body || {};

  if (
    !Number.isSafeInteger(expectedRevision) ||
    expectedRevision < 1 ||
    !content ||
    typeof content !== "object" ||
    Array.isArray(content)
  ) {
    return res.status(400).json({
      success: false,
      code: "INVALID_CV_EDIT",
      message: "A valid CV and revision number are required.",
    });
  }

  try {
    const record = await findOwnedRewrite(
      rewriteId,
      trial._id
    );

    if (record.revision !== expectedRevision) {
      return res.status(409).json({
        success: false,
        code: "CV_REWRITE_VERSION_CONFLICT",
        message:
          "This CV was updated elsewhere. Refresh it before saving again.",
        currentRevision: record.revision,
      });
    }

    const previousContent = record.content.toObject();

    const previousValues = collectContentValues(
      previousContent
    );

    record.content = content;

    await record.validate();

    const updatedContent = record.content.toObject();

    const updatedValues = collectContentValues(
      updatedContent
    );

    const retainedEvidence = (record.evidence || []).filter(
      entry =>
        previousValues.has(entry.path) &&
        updatedValues.has(entry.path) &&
        previousValues.get(entry.path) ===
          updatedValues.get(entry.path)
    );

    const verifiedPaths = new Set(
      retainedEvidence.map(entry => entry.path)
    );

    const unverifiedFields = [
      ...updatedValues.keys(),
    ].filter(field => !verifiedPaths.has(field));

    const warnings = [...(record.warnings || [])];

    if (unverifiedFields.length) {
      warnings.push(
        "Some CV fields have been manually changed or added. Review these fields against your original CV."
      );
    }

    const saved = await AnonymousCvRewrite.findOneAndUpdate(
      {
        _id: record._id,
        trial: trial._id,
        revision: expectedRevision,
        expiresAt: { $gt: new Date() },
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
        "_id sourceCv job content evidence warnings generation revision createdAt updatedAt expiresAt"
      )
      .lean();

    if (!saved) {
      const current = await AnonymousCvRewrite.findOne({
        _id: record._id,
        trial: trial._id,
      })
        .select("revision expiresAt")
        .lean();

      if (!current) {
        return res.status(404).json({
          success: false,
          code: "CV_TRIAL_RESULT_NOT_FOUND",
          message: "CV Rewrite not found.",
        });
      }

      if (current.expiresAt.getTime() <= Date.now()) {
        return res.status(410).json({
          success: false,
          code: "CV_TRIAL_RESULT_EXPIRED",
          message: "This generated CV has expired.",
        });
      }

      return res.status(409).json({
        success: false,
        code: "CV_REWRITE_VERSION_CONFLICT",
        message:
          "This CV was updated elsewhere. Refresh it before saving again.",
        currentRevision: current.revision,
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
        expiresAt: saved.expiresAt,
      },

      unverifiedFields,
    });
  } catch (error) {
    if (
      error.name === "ValidationError" ||
      error.name === "StrictModeError"
    ) {
      return res.status(422).json({
        success: false,
        code: "INVALID_CV_CONTENT",
        message:
          "Some CV fields contain invalid values. Review your changes.",
      });
    }

    return sendError(res, error);
  }
}

export async function exportAnonymousCvRewrite(req, res) {
  res.set("Cache-Control", "private, no-store");

  const { trial } = req.cvRewriteTrial;

  const {
    rewriteId,
    format,
  } = req.params;

  if (!["pdf", "docx"].includes(format)) {
    return res.status(400).json({
      success: false,
      code: "INVALID_EXPORT_FORMAT",
      message: "Choose PDF or DOCX format.",
    });
  }

  try {
    const record = await findOwnedRewrite(
      rewriteId,
      trial._id
    );

    const result = await renderCvExport(
      record.content.toObject(),
      format
    );

    const rawName =
      record.content?.contact?.fullName ||
      "Candidate";

    const safeName = String(rawName)
      .normalize("NFKC")
      .replace(/[\r\n\\/"<>:*?|]/g, "")
      .trim()
      .slice(0, 80) || "Candidate";

    const fallbackName = safeName
      .replace(/[^A-Za-z0-9._-]/g, "_");

    const filename =
      `${fallbackName}_Tailored_CV.${result.extension}`;

    const encodedFilename = encodeURIComponent(
      `${safeName}_Tailored_CV.${result.extension}`
    ).replace(/['()*]/g, character =>
      `%${character.charCodeAt(0).toString(16).toUpperCase()}`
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
    return sendError(res, error);
  }
}


export async function getAnonymousCvRewriteAttemptStatus(req, res) {
  res.set("Cache-Control", "private, no-store");

  const { trial } = req.cvRewriteTrial;
  const { attemptId } = req.params;

  if (!validRewriteId(attemptId)) {
    return res.status(400).json({
      success: false,
      code: "INVALID_ATTEMPT_ID",
      message: "Invalid generation attempt ID.",
    });
  }

  try {
    const attempt = await CvRewriteTrialAttempt.findOne({
      _id: attemptId,
      trial: trial._id,
    }).lean();

    if (!attempt) {
      return res.status(404).json({
        success: false,
        code: "CV_TRIAL_ATTEMPT_NOT_FOUND",
        message: "Generation attempt not found.",
      });
    }

    if (attempt.status === "processing") {
      return res.status(202).json({
        success: true,
        status: "processing",
        retryAfter: 3,
      });
    }

    if (attempt.status === "succeeded") {
      const rewrite = await AnonymousCvRewrite.findOne({
        _id: attempt.rewriteId,
        trial: trial._id,
        expiresAt: { $gt: new Date() },
      }).lean();

      if (!rewrite) {
        return res.status(410).json({
          success: false,
          code: "CV_TRIAL_RESULT_EXPIRED",
          message: "This generated CV has expired.",
        });
      }

      if (attempt.status === "processing") {
        const recovered = await interruptStaleCvRewriteTrialAttempt(
            attempt._id
        );

        if (recovered) {
            return res.status(409).json({
            success: false,
            code: "CV_TRIAL_ATTEMPT_INTERRUPTED",
            message: "Generation was interrupted. This attempt has been used.",
            });
        }

        return res.status(202).json({
            success: true,
            status: "processing",
            retryAfter: 3,
        });
      }

      return res.json({
        success: true,
        status: "succeeded",
        rewrite: serializeRewrite(rewrite),
      });
    }

    return res.status(409).json({
      success: false,
      code: "CV_TRIAL_ATTEMPT_FINISHED",
      status: attempt.status,
      message:
        attempt.status === "interrupted"
          ? "Generation was interrupted. This attempt has been used."
          : "Generation could not be completed. This attempt has been used.",
    });
  } catch {
    return res.status(500).json({
      success: false,
      code: "CV_TRIAL_STATUS_FAILED",
      message: "Unable to check generation status. Please try again.",
    });
  }
}

