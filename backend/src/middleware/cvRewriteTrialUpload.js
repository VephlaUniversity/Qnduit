import multer from "multer";
import path from "node:path";

import {
  EDUCATION_MAX_BYTES,
} from "../services/educationExtraction.js";

const MAX_JOB_FIELD_BYTES = 31 * 1024;

const trialCvUpload = multer({
  storage: multer.memoryStorage(),

  limits: {
    fileSize: EDUCATION_MAX_BYTES,
    files: 1,
    fields: 1,

    // TEMPORARY DIAGNOSTIC: restore to 2 after identifying the issue.
    parts: 5,

    fieldSize: 128 * 1024,
    fieldNameSize: 100,
  },

  fileFilter: (_req, file, callback) => {
    const extension = path
      .extname(file.originalname || "")
      .toLowerCase();

    if (![".pdf", ".docx"].includes(extension)) {
      return callback(
        Object.assign(
          new Error("Only PDF and DOCX files are supported."),
          {
            statusCode: 415,
            code: "UNSUPPORTED_CV_FORMAT",
          }
        )
      );
    }

    callback(null, true);
  },
}).single("cvFile");

export function uploadCvRewriteTrialFile(req, res, next) {
  trialCvUpload(req, res, error => {
    if (error) {
      console.error("[CV TRIAL UPLOAD ERROR]", {
        name: error.name,
        code: error.code,
        message: error.message,
        field: error.field,
        contentType: req.headers["content-type"],
        contentLength: req.headers["content-length"],
        receivedFields: Object.keys(req.body || {}),
      });

      const tooLarge =
        error.code === "LIMIT_FILE_SIZE" ||
        error.statusCode === 413;

      const unsupported =
        error.code === "UNSUPPORTED_CV_FORMAT";

      const statusCode = tooLarge
        ? 413
        : unsupported
          ? 415
          : 400;

      return res.status(statusCode).json({
        success: false,
        code: error.code || "TRIAL_UPLOAD_REJECTED",
        message: tooLarge
          ? "Your CV must not exceed 10 MiB."
          : unsupported
            ? error.message
            : "The selected CV could not be accepted. Please check the file and try again.",
      });
    }

    if (!req.file) {
      return res.status(400).json({
        success: false,
        code: "CV_FILE_REQUIRED",
        message: "Upload your CV before generating a tailored version.",
      });
    }

    if (typeof req.body?.job !== "string") {
      req.file.buffer.fill(0);

      return res.status(400).json({
        success: false,
        code: "JOB_DESCRIPTION_REQUIRED",
        message: "Provide a valid job description.",
      });
    }

    // Log accepted multipart fields and file metadata.
    console.log("[CV TRIAL UPLOAD ACCEPTED]", {
      receivedFields: Object.keys(req.body || {}),
      file: {
        fieldname: req.file.fieldname,
        originalname: req.file.originalname,
        size: req.file.size,
        mimetype: req.file.mimetype,
      },
    });

    next();
  });
}