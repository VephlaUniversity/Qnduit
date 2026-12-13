import { Buffer } from "node:buffer";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";

import Talent from "../models/Talent.js";
import Resume from "../models/Resume.js";
import CvRewrite from "../models/CvRewrite.js";

import { selectActiveSavedCv } from "./activeTalentCv.js";
import { publicCvAsset } from "./publicTalentCv.js";
import { renderCvExport } from "./cvRewriteExport.js";

import cloudinary from "../utils/cloudinary.js";

const fail = (status, message, code) =>
  Object.assign(new Error(message), {
    status,
    ...(code ? { code } : {}),
  });

const validEmail = value =>
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

function normalizeFormat(value, fallback = "PDF") {
  const format = String(value || "").toUpperCase();

  if (["PDF", "DOC", "DOCX"].includes(format)) return format;

  return fallback;
}

function getApplicantSnapshot(talent, supplied = {}) {
  const accountName =
    talent.fullName?.trim() ||
    [talent.firstName, talent.lastName]
      .filter(value => typeof value === "string" && value.trim())
      .map(value => value.trim())
      .join(" ");

  const name = String(supplied.name ?? supplied.fullName ?? accountName).trim();
  const email = String(supplied.email ?? talent.email ?? "").trim().toLowerCase();
  const phone = String(supplied.phone ?? talent.phone ?? "").trim();

  if (!name || name.length > 120) {
    throw fail(400, "Enter a valid applicant name.");
  }

  if (!email || email.length > 254 || !validEmail(email)) {
    throw fail(400, "Enter a valid applicant email address.");
  }

  if (phone.length > 40) {
    throw fail(400, "Phone number must not exceed 40 characters.");
  }

  return { name, email, phone };
}

function getCoverLetter(value) {
  if (value === undefined || value === null) return "";

  if (typeof value !== "string" || value.length > 5000) {
    throw fail(400, "Cover letter must not exceed 5,000 characters.");
  }

  return value.trim();
}

function uploadRawPdf(buffer) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: "qnduit/applications/cv",
        resource_type: "raw",
        public_id: `${randomUUID()}.pdf`,
      },
      (error, result) => {
        if (error) return reject(error);
        resolve(result);
      },
    );

    stream.once("error", reject);
    stream.end(buffer);
  });
}

export async function cleanupApplicationCvUpload(snapshot) {
  if (snapshot?.source !== "tailored" || !snapshot.publicId) return;

  try {
    await cloudinary.uploader.destroy(snapshot.publicId, {
      resource_type: "raw",
    });
  } catch {
    // Cleanup must not hide the original application error.
  }
}

async function createMasterCvSnapshot(talent, selection, explicitSelection) {
  const resumeDocs = await Resume.find({ talent: talent._id })
    .select("talent cvFiles")
    .lean();

  if (resumeDocs.length > 1) {
    throw fail(
      409,
      "Multiple saved Resume records need review. Please contact support.",
    );
  }

  const masterCv = selectActiveSavedCv(resumeDocs, talent.resume);

  if (!masterCv) {
    if (explicitSelection) {
      throw fail(409, "Your selected Master CV is no longer available.");
    }

    // Preserve the previous application flow for requests without a CV choice.
    return null;
  }

  const activeFileId = String(masterCv._id || "");

  if (
    selection.fileId &&
    (!activeFileId || String(selection.fileId) !== activeFileId)
  ) {
    throw fail(
      409,
      "Your Master CV selection has changed. Refresh your CV choices and try again.",
    );
  }

  const asset = publicCvAsset(masterCv.url);

  if (!asset?.url) {
    throw fail(409, "Your saved Master CV is currently unavailable.");
  }

  const extension = path.extname(masterCv.name || asset.url).toLowerCase();

  const fallbackFormat =
    extension === ".docx"
      ? "DOCX"
      : extension === ".doc"
        ? "DOC"
        : masterCv.type === "PDF"
          ? "PDF"
          : "DOC";

  return {
    source: "master",
    fileId: activeFileId || null,
    rewriteId: null,
    revision: null,
    fileName: String(masterCv.name || "Master CV").slice(0, 255),
    format: normalizeFormat(asset.format, fallbackFormat),
    url: asset.url,
    publicId: masterCv.public_id || null,
    contentHash: masterCv.contentHash || null,
  };
}

async function createTailoredCvSnapshot(talentId, selection) {
  const rewriteId = String(selection.rewriteId || "");
  const revision = selection.revision;

  if (!/^[a-f\d]{24}$/i.test(rewriteId)) {
    throw fail(400, "Select a valid tailored CV.");
  }

  if (!Number.isSafeInteger(revision) || revision < 1) {
    throw fail(400, "The tailored CV revision is invalid.");
  }

  const rewrite = await CvRewrite.findOne({
    _id: rewriteId,
    talent: talentId,
  })
    .select("_id sourceCv.fileName content revision")
    .lean();

  if (!rewrite) {
    throw fail(404, "The selected tailored CV could not be found.");
  }

  if (rewrite.revision !== revision) {
    throw fail(
      409,
      "This tailored CV has been updated. Refresh your CV choices and select the latest version.",
      "CV_REWRITE_VERSION_CONFLICT",
    );
  }

  let rendered;

  try {
    rendered = await renderCvExport(rewrite.content, "pdf");
  } catch {
    throw fail(503, "Unable to prepare the selected tailored CV. Please try again.");
  }

  const buffer = Buffer.from(rendered?.buffer || []);

  if (!buffer.length) {
    throw fail(503, "The selected tailored CV could not be exported.");
  }

  const sourceName = path.basename(
    String(rewrite.sourceCv?.fileName || "Tailored_CV"),
  );

  const safeBaseName = sourceName
    .replace(/\.[^.]+$/, "")
    .replace(/[^\w.-]+/g, "_")
    .slice(0, 180);

  const fileName = `${safeBaseName || "Tailored_CV"}_Tailored.pdf`;
  const contentHash = createHash("sha256").update(buffer).digest("hex");

  let uploaded;

  try {
    uploaded = await uploadRawPdf(buffer);
  } catch {
    throw fail(503, "Unable to save the tailored CV for this application. Please try again.");
  }

  const asset = publicCvAsset(uploaded?.secure_url);

  if (!uploaded?.public_id || !asset?.url) {
    if (uploaded?.public_id) {
      try {
        await cloudinary.uploader.destroy(uploaded.public_id, {
          resource_type: "raw",
        });
      } catch {
        // Do not hide the original validation failure.
      }
    }

    throw fail(503, "Unable to verify the saved tailored CV. Please try again.");
  }

  return {
    source: "tailored",
    fileId: null,
    rewriteId: String(rewrite._id),
    revision: rewrite.revision,
    fileName,
    format: "PDF",
    url: asset.url,
    publicId: uploaded.public_id,
    contentHash,
  };
}

export async function createApplicationSubmission({ talentId, body = {} }) {
  const talent = await Talent.findById(talentId)
    .select("fullName firstName lastName email phone resume")
    .lean();

  if (!talent) {
    throw fail(404, "Talent account not found.");
  }

  const suppliedApplicant =
    body.applicant &&
    typeof body.applicant === "object" &&
    !Array.isArray(body.applicant)
      ? body.applicant
      : {};

  const applicantSnapshot = getApplicantSnapshot(talent, suppliedApplicant);
  const coverLetter = getCoverLetter(body.coverLetter);

  const explicitSelection =
    body.cvSelection !== undefined && body.cvSelection !== null;

  const selection = explicitSelection
    ? body.cvSelection
    : { type: "master" };

  if (
    !selection ||
    typeof selection !== "object" ||
    Array.isArray(selection)
  ) {
    throw fail(400, "Choose a valid CV for your application.");
  }

  let resumeSnapshot = null;

  if (selection.type === "master") {
    resumeSnapshot = await createMasterCvSnapshot(
      talent,
      selection,
      explicitSelection,
    );
  } else if (selection.type === "tailored") {
    resumeSnapshot = await createTailoredCvSnapshot(
      talentId,
      selection,
    );
  } else {
    throw fail(400, "Choose a valid CV for your application.");
  }

  return {
    applicantSnapshot,
    resumeSnapshot,
    coverLetter,
  };
}

