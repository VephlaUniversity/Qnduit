
import { createHash } from "node:crypto";
import path from "node:path";

import {
  parseCvRewriteTrialDocument,
} from "../services/educationExtraction.js";

import {
  generateTailoredCv,
} from "../services/cvRewriteAi.js";

import {
  reserveCvRewriteTrialAttempt,
  markCvRewriteTrialProviderStarted,
  failCvRewriteTrialAttempt,
  interruptStaleCvRewriteTrialAttempt
} from "../services/cvRewriteTrialService.js";

import {
  saveAnonymousCvRewrite,
} from "../services/cvRewriteTrialResultService.js";

import AnonymousCvRewrite from "../models/AnonymousCvRewrite.js";

import {
  CV_REWRITE_TRIAL_CAMPAIGN,
  CV_REWRITE_TRIAL_LIMIT,
} from "../config/cvRewriteTrial.js";

const MAX_JOB_DESCRIPTION = 30000;

const controllerError = (
  code,
  message,
  statusCode = 400
) =>
  Object.assign(new Error(message), {
    code,
    statusCode,
  });

function validateJobInput(value) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    return null;
  }

  if (
    value.title !== undefined &&
    typeof value.title !== "string"
  ) {
    return null;
  }

  if (
    value.company !== undefined &&
    typeof value.company !== "string"
  ) {
    return null;
  }

  if (typeof value.description !== "string") {
    return null;
  }

  const title = (value.title || "").trim();
  const company = (value.company || "").trim();
  const description = value.description.trim();

  if (
    !description ||
    description.length > MAX_JOB_DESCRIPTION ||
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

function parseJobField(value) {
  try {
    return validateJobInput(JSON.parse(value));
  } catch {
    return null;
  }
}

function getSafeFilename(originalname) {
  const normalized = String(originalname || "")
    .replace(/\\/g, "/");

  let filename = path.posix.basename(normalized);

  filename = filename
    .replace(/[^\p{L}\p{N} _.-]/gu, "_")
    .trim()
    .slice(0, 200);

  return filename || "master-cv";
}

function getFileFormat(originalname) {
  const extension = path
    .extname(originalname || "")
    .toLowerCase();

  if (extension === ".pdf") return "PDF";
  if (extension === ".docx") return "DOCX";

  throw controllerError(
    "UNSUPPORTED_CV_FORMAT",
    "Only PDF and DOCX files are supported.",
    415
  );
}

function sha256(value) {
  return createHash("sha256")
    .update(value)
    .digest("hex");
}

function createRequestHash({ contentHash, job }) {
  const canonicalRequest = JSON.stringify({
    campaign: CV_REWRITE_TRIAL_CAMPAIGN,
    contentHash,
    job: {
      source: job.source,
      title: job.title,
      company: job.company,
      description: job.description,
    },
  });

  return sha256(canonicalRequest);
}

function serializeRewrite(rewrite) {
  return {
    id: String(rewrite._id),

    sourceCv: {
      fileName: rewrite.sourceCv.fileName,
      format: rewrite.sourceCv.format,
    },

    job: rewrite.job,
    content: rewrite.content,
    evidence: rewrite.evidence,
    warnings: rewrite.warnings || [],
    generation: rewrite.generation,
    revision: rewrite.revision,

    createdAt: rewrite.createdAt,
    updatedAt: rewrite.updatedAt,
    expiresAt: rewrite.expiresAt,
  };
}

async function handleReplay(reservation, trialId, res) {
  const recovered = await interruptStaleCvRewriteTrialAttempt(
    reservation.attempt._id
  );

  const attempt = recovered || reservation.attempt;

  if (attempt.status === "succeeded") {
    const rewrite = await AnonymousCvRewrite.findOne({
      trial: trialId,
      attempt: attempt._id,
      expiresAt: { $gt: new Date() },
    }).lean();

    if (!rewrite) {
      return res.status(410).json({
        success: false,
        code: "CV_TRIAL_RESULT_EXPIRED",
        message:
          "This generated CV has expired. Start a new trial generation if you have an attempt remaining.",
      });
    }

    return res.status(200).json({
      success: true,
      replayed: true,
      rewrite: serializeRewrite(rewrite),
    });
  }

  if (attempt.status === "processing") {
    res.set("Retry-After", "3");

    return res.status(202).json({
      success: true,
      code: "CV_TRIAL_GENERATION_PROCESSING",
      message: "Your CV is still being generated.",
      attemptId: String(attempt._id),
      retryAfter: 3,
    });
  }

  return res.status(409).json({
    success: false,
    code: "CV_TRIAL_ATTEMPT_ALREADY_USED",
    message:
      "This generation attempt has already been processed. Use a new request identifier for another available attempt.",
    attemptStatus: attempt.status,
  });
}

export async function generateAnonymousCvRewrite(req, res) {
  res.set("Cache-Control", "private, no-store");

  const { trial } = req.cvRewriteTrial;

  if (
    !process.env.OPENAI_API_KEY?.trim() ||
    !process.env.OPENAI_MODEL?.trim()
  ) {
    return res.status(503).json({
        success: false,
        code: "AI_NOT_CONFIGURED",
        message: "CV Rewrite is temporarily unavailable.",
    });
  }

  let parsedDocument;
  let reservedAttemptId = null;

  const controller = new AbortController();

  const stop = () => {
    if (!res.writableEnded) {
      controller.abort();
    }
  };

  req.on("aborted", stop);
  res.on("close", stop);

  try {
    const job = parseJobField(req.body?.job);

    if (!job) {
      throw controllerError(
        "INVALID_JOB_DESCRIPTION",
        "Provide a valid job description of no more than 30,000 characters.",
        400
      );
    }

    if (!req.file?.buffer?.length) {
      throw controllerError(
        "CV_FILE_REQUIRED",
        "Upload your CV before generating a tailored version.",
        400
      );
    }

    if (controller.signal.aborted) {
      throw controllerError(
        "REQUEST_ABORTED",
        "The generation request was cancelled.",
        499
      );
    }

    const format = getFileFormat(req.file.originalname);

    const contentHash = sha256(req.file.buffer);

    const sourceCv = {
      fileName: getSafeFilename(req.file.originalname),
      format,
      contentHash,
    };

    const requestHash = createRequestHash({
      contentHash,
      job,
    });

    parsedDocument = await parseCvRewriteTrialDocument(
      req.file,
      {
        signal: controller.signal,
      }
    );

    if (controller.signal.aborted) {
      throw controllerError(
        "REQUEST_ABORTED",
        "The generation request was cancelled.",
        499
      );
    }

    const idempotencyKey =
      req.get("Idempotency-Key");

    const reservation = await reserveCvRewriteTrialAttempt({
      trialId: trial._id,
      idempotencyKey,
      requestHash,
    });

    if (reservation.replay) {
      return await handleReplay(
        reservation,
        trial._id,
        res
      );
    }

    reservedAttemptId = reservation.attempt._id;

    if (controller.signal.aborted) {
      throw controllerError(
        "REQUEST_ABORTED",
        "The generation request was cancelled.",
        499
      );
    }

    const providerMarked =
      await markCvRewriteTrialProviderStarted(
        reservedAttemptId
      );

    if (!providerMarked) {
      throw controllerError(
        "CV_TRIAL_ATTEMPT_INVALID",
        "The generation attempt could not be confirmed.",
        409
      );
    }

    const generated = await generateTailoredCv({
      parsedDocument,
      job,
      signal: controller.signal,
    });

    if (controller.signal.aborted) {
      throw controllerError(
        "REQUEST_ABORTED",
        "The generation request was cancelled.",
        499
      );
    }

    const rewrite = await saveAnonymousCvRewrite({
      trialId: trial._id,
      attemptId: reservedAttemptId,
      sourceCv,
      job,
      generated,
    });

    return res.status(201).json({
      success: true,
      replayed: false,
      rewrite: serializeRewrite(rewrite),
      trial: {
        limit: 2,
        used: reservation.usage.used,
        remaining: reservation.usage.remaining,
        canGenerate: reservation.usage.remaining > 0,
      },
    });
  } catch (error) {
    if (reservedAttemptId) {
      try {
        await failCvRewriteTrialAttempt({
          attemptId: reservedAttemptId,
          code:
            error.code ||
            "CV_REWRITE_FAILED",
        });
      } catch {
      }
    }

    if (controller.signal.aborted || error.statusCode === 499) {
      return;
    }

    const statusCode =
      Number.isInteger(error.statusCode) &&
      error.statusCode >= 400 &&
      error.statusCode <= 599
        ? error.statusCode
        : error.name === "ValidationError"
          ? 422
          : 500;

    return res.status(statusCode).json({
      success: false,
      code: error.code || "CV_REWRITE_TRIAL_FAILED",
      message:
        statusCode === 500
          ? "Unable to generate your tailored CV. Please try again."
          : error.message,
    });
  } finally {
    req.removeListener("aborted", stop);
    res.removeListener("close", stop);

    if (req.file?.buffer) {
      req.file.buffer.fill(0);
      req.file.buffer = undefined;
    }

    if (parsedDocument?.segments) {
      parsedDocument.segments.length = 0;
    }

    parsedDocument = undefined;
  }
}
