
import { createHash } from "node:crypto";
import path from "node:path";

import { activeSavedCv } from "./activeTalentCv.js";
import { publicCvAsset } from "./publicTalentCv.js";
import {
  parseCvDocument,
  EDUCATION_MAX_BYTES,
  educationError,
} from "./educationExtraction.js";
import { cvReference } from "../utils/singleCv.js";

const DOWNLOAD_TIMEOUT_MS = 15000;

const sourceError = (code, message, statusCode) =>
  Object.assign(new Error(message), { code, statusCode });

function getSafeFilename(name, format) {
  const extension = format.toLowerCase() === "pdf" ? ".pdf" : ".docx";

  let base = typeof name === "string"
    ? path.basename(name)
    : "";

  base = base
    .replace(/\.(pdf|docx?)$/i, "")
    .replace(/[^\p{L}\p{N} _.-]/gu, "_")
    .trim()
    .slice(0, 160);

  return `${base || "master-cv"}${extension}`;
}

async function downloadCv(url, { signal } = {}) {
  const timeoutSignal = AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS);

  const requestSignal = signal
    ? AbortSignal.any([signal, timeoutSignal])
    : timeoutSignal;

  let response;

  try {
    response = await fetch(url, {
      method: "GET",
      redirect: "error",
      signal: requestSignal,
    });
  } catch (error) {
    if (signal?.aborted) {
      throw sourceError(
        "REQUEST_ABORTED",
        "CV retrieval was cancelled.",
        499
      );
    }

    if (timeoutSignal.aborted) {
      throw sourceError(
        "CV_DOWNLOAD_TIMEOUT",
        "The master CV could not be retrieved in time. Please try again.",
        504
      );
    }

    throw sourceError(
      "CV_DOWNLOAD_FAILED",
      "The master CV could not be retrieved. Please try again.",
      502
    );
  }

  if (!response.ok || !response.body) {
    throw sourceError(
      "CV_SOURCE_UNAVAILABLE",
      "The stored master CV is currently unavailable.",
      502
    );
  }

  const contentLength = Number(
    response.headers.get("content-length")
  );

  if (
    Number.isFinite(contentLength) &&
    contentLength > EDUCATION_MAX_BYTES
  ) {
    await response.body.cancel().catch(() => {});

    throw educationError("RESOURCE_LIMIT");
  }

  const reader = response.body.getReader();
  const chunks = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) break;

      totalBytes += value.byteLength;

      if (totalBytes > EDUCATION_MAX_BYTES) {
        await reader.cancel().catch(() => {});
        throw educationError("RESOURCE_LIMIT");
      }

      chunks.push(Buffer.from(value));
    }
  } catch (error) {
    if (error.code) throw error;

    if (signal?.aborted) {
      throw sourceError(
        "REQUEST_ABORTED",
        "CV retrieval was cancelled.",
        499
      );
    }

    if (timeoutSignal.aborted) {
      throw sourceError(
        "CV_DOWNLOAD_TIMEOUT",
        "The master CV could not be retrieved in time. Please try again.",
        504
      );
    }

    throw sourceError(
      "CV_DOWNLOAD_FAILED",
      "The master CV could not be retrieved. Please try again.",
      502
    );
  } finally {
    reader.releaseLock();
  }

  if (!totalBytes) {
    throw sourceError(
      "EMPTY_CV",
      "The stored master CV is empty.",
      422
    );
  }

  return Buffer.concat(chunks, totalBytes);
}

export async function loadAndParseActiveMasterCv(talentId, { signal } = {}) {
  if (!/^[a-f\d]{24}$/i.test(String(talentId))) {
    throw sourceError(
      "INVALID_TALENT",
      "A valid talent account is required.",
      400
    );
  }

  const master = await activeSavedCv(talentId);

  if (!master) {
    throw sourceError(
      "MASTER_CV_UNAVAILABLE",
      "Upload or select one master CV before using CV Rewrite.",
      409
    );
  }

  const asset = publicCvAsset(master.url);

  if (!asset) {
    throw sourceError(
      "INVALID_MASTER_CV",
      "The stored master CV could not be validated.",
      422
    );
  }

  // The existing isolated parser supports PDF and DOCX only.
  if (!["PDF", "DOCX"].includes(asset.format)) {
    throw educationError("UNSUPPORTED_FORMAT");
  }

  const fileName = getSafeFilename(master.name, asset.format);

  const buffer = await downloadCv(asset.url, { signal });

  const parsedDocument = await parseCvDocument(
    {
      originalname: fileName,
      buffer,
    },
    { signal }
  );

  const contentHash = createHash("sha256")
    .update(buffer)
    .digest("hex");

  const sourceCv = {
    fileId: cvReference(talentId, master, 0),
    fileName,
    format: asset.format,
    contentHash,
  };

  buffer.fill(0);

  return {
    sourceCv,
    parsedDocument,
  };
}
