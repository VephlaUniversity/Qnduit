import { createHash, randomUUID } from "node:crypto";
import path from "node:path";

import Talent from "../models/Talent.js";
import Resume from "../models/Resume.js";
import CvRewrite from "../models/CvRewrite.js";

import {
  selectActiveSavedCv,
} from "./activeTalentCv.js";

import {
  publicCvAsset,
} from "./publicTalentCv.js";

import {
  renderCvExport,
} from "./cvRewriteExport.js";

import cloudinary from "../utils/cloudinary.js";

const fail = (status, message, code) =>
  Object.assign(new Error(message), {
    status,
    ...(code ? { code } : {}),
  });

const validId = value =>
  typeof value === "string" && /^[a-f\d]{24}$/i.test(value);

function profileName(talent) {
  return talent.fullName?.trim() ||
    [talent.firstName, talent.lastName]
      .filter(value => typeof value === "string" && value.trim())
      .map(value => value.trim())
      .join(" ");
}

function applicantDetails(input, talent) {
  if (
    input !== undefined &&
    (!input || typeof input !== "object" || Array.isArray(input))
  ) {
    throw fail(400, "Invalid applicant details.");
  }

  const name = input?.name ?? profileName(talent);
  const email = input?.email ?? talent.email ?? "";
  const phone = input?.phone ?? talent.phone ?? "";

  if (
    typeof name !== "string" ||
    !name.trim() ||
    name.trim().length > 120
  ) {
    throw fail(400, "Enter a valid applicant name.");
  }

  if (
    typeof email !== "string" ||
    email.trim().length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
  ) {
    throw fail(400, "Enter a valid applicant email address.");
  }

  if (
    typeof phone !== "string" ||
    phone.trim().length > 40
  ) {
    throw fail(400, "Enter a valid phone number.");
  }

  return {
    name: name.trim(),
    email: email.trim().toLowerCase(),
    phone: phone.trim(),
  };
}

function cvFormat(file) {
  const extension = path.extname(
    file.name || file.url || ""
  ).toLowerCase();

  if (extension === ".pdf") return "PDF";
  if (extension === ".docx") return "DOCX";
  if (extension === ".doc") return "DOC";

  return String(file.type || "").toUpperCase() === "PDF"
    ? "PDF"
    : "DOC";
}

function uploadTailoredPdf(buffer, talentId) {
  return new Promise((resolve, reject) => {
    const publicId = `${talentId}-${randomUUID()}_Tailored_CV.pdf`;

    const stream = cloudinary.uploader.upload_stream(
      {
        folder: "qnduit/applications/cv",
        resource_type: "raw",
        public_id: publicId,
      },
      (error, result) => {
        if (error) return reject(error);
        resolve(result);
      }
    );

    stream.once("error", reject);
    stream.end(buffer);
  });
}

export async function createApplicationSubmission({
  talentId,
  body = {},
}) {
  const talent = await Talent.findById(talentId)
    .select("fullName firstName lastName email phone resume")
    .lean();

  if (!talent) {
    throw fail(404, "Talent account not found.");
  }

  const applicantSnapshot = applicantDetails(
    body.applicant,
    talent
  );

  const coverLetter = body.coverLetter ?? "";

  if (
    typeof coverLetter !== "string" ||
    coverLetter.length > 5000
  ) {
    throw fail(400, "Cover letter cannot exceed 5,000 characters.");
  }

  const submission = {
    applicantSnapshot,
    coverLetter: coverLetter.trim(),
    resumeSnapshot: null,
  };

  // Preserve compatibility with older clients by defaulting to the
  // active Master CV when no selection was submitted.
  const explicitSelection = Object.hasOwn(body, "cvSelection");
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

  if (selection.type === "master") {
    if (
      explicitSelection &&
      selection.fileId !== undefined &&
      !validId(selection.fileId)
    ) {
      throw fail(400, "Invalid Master CV selection.");
    }

    const resumeDocs = await Resume.find({ talent: talentId })
      .select("talent cvFiles")
      .lean();

    const masterCv = selectActiveSavedCv(
      resumeDocs,
      talent.resume
    );

    if (!masterCv?._id || !masterCv.url) {
      if (explicitSelection) {
        throw fail(400, "Your Master CV is no longer available. Refresh your CV choices.");
      }

      return submission;
    }

    if (
      selection.fileId &&
      String(masterCv._id) !== selection.fileId
    ) {
      throw fail(409, "Your Master CV selection has changed. Refresh your CV choices.");
    }

    const asset = publicCvAsset(masterCv.url);

    if (!asset?.url) {
      throw fail(409, "The selected Master CV is unavailable.");
    }

    submission.resumeSnapshot = {
      source: "master",
      fileId: String(masterCv._id),
      fileName: masterCv.name || "Master CV",
      format: cvFormat(masterCv),
      url: asset.url,
      publicId: masterCv.public_id || null,
      contentHash: masterCv.contentHash || null,
    };

    return submission;
  }

  if (selection.type === "tailored") {
    if (
      !validId(selection.rewriteId) ||
      !Number.isSafeInteger(selection.revision) ||
      selection.revision < 1
    ) {
      throw fail(400, "Invalid tailored CV selection.");
    }

    const rewrite = await CvRewrite.findOne({
      _id: selection.rewriteId,
      talent: talentId,
    })
      .select("_id content revision")
      .lean();

    if (!rewrite) {
      throw fail(404, "The selected tailored CV was not found.");
    }

    if (rewrite.revision !== selection.revision) {
      throw fail(
        409,
        "This tailored CV has been updated. Refresh your CV choices and select the latest version.",
        "CV_REWRITE_VERSION_CONFLICT"
      );
    }

    const rendered = await renderCvExport(
      rewrite.content,
      "pdf"
    );

    if (
      !rendered?.buffer ||
      !Buffer.isBuffer(rendered.buffer) ||
      !rendered.buffer.length
    ) {
      throw fail(503, "Unable to prepare the selected tailored CV.");
    }

    const uploaded = await uploadTailoredPdf(
      rendered.buffer,
      talentId
    );

    const asset = publicCvAsset(uploaded?.secure_url);

    if (!asset?.url || !uploaded?.public_id) {
      // The upload may already exist; retain it rather than risking
      // deletion if the provider's response is incomplete.
      throw fail(503, "Unable to save the application CV copy.");
    }

    const safeName = String(
      rewrite.content?.contact?.fullName ||
      applicantSnapshot.name ||
      "Candidate"
    )
      .normalize("NFKC")
      .replace(/[\r\n\\/"<>:*?|]/g, "")
      .trim()
      .slice(0, 80)
      .replace(/[^A-Za-z0-9._-]/g, "_") || "Candidate";

    submission.resumeSnapshot = {
      source: "tailored",
      rewriteId: String(rewrite._id),
      revision: rewrite.revision,
      fileName: `${safeName}_Tailored_CV.pdf`,
      format: "PDF",
      url: asset.url,
      publicId: uploaded.public_id,
      contentHash: createHash("sha256")
        .update(rendered.buffer)
        .digest("hex"),
    };

    return submission;
  }

  throw fail(400, "Choose either your Master CV or a tailored CV.");
}

export async function cleanupApplicationCvUpload(snapshot) {
  if (
    snapshot?.source !== "tailored" ||
    !snapshot.publicId
  ) {
    return;
  }

  try {
    await cloudinary.uploader.destroy(snapshot.publicId, {
      resource_type: "raw",
    });
  } catch (error) {
    console.error(
      "Application CV cleanup failed:",
      snapshot.publicId,
      error.message
    );
  }
}