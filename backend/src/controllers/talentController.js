import { resolvePortfolioBackground, resolvePortfolioColors, resolvePortfolioFont, resolvePortfolioTheme } from "../utils/portfolioAppearance.js";
import { publicAnalyticsPolicy, analyticsProjectKey } from "../utils/portfolioAnalytics.js";
import { avatarProcessor, avatarError, allocateTalentAvatar, uploadTalentAvatar, cleanupTalentAvatar, persistTalentAvatar } from "../services/talentAvatar.js";
export { talentUpload } from "../middleware/talentAvatarUpload.js";
import { GENDER_OPTIONS, savedChoiceError } from "../utils/talentFieldChoices.js";
import { findPublishedPortfolio } from "../services/publicTalentAccess.js";
import { talentLocationPatch } from "../utils/talentLocation.js";
import { OWNER_TALENT_FIELDS, ownerTalentProfile } from "../utils/ownerTalentProfile.js";
import { withVerificationBadge } from "../services/verificationBadge.js";
import { authIdentity } from "../utils/authSession.js";
import Talent from "../models/Talent.js";
import { generateTalentUsername } from "../utils/generateTalentUsername.js";
import { addCvToResume } from "./resumeController.js";
import Resume from "../models/Resume.js";
import { createHash } from "node:crypto";
import { PUBLIC_TALENT_FIELDS, PUBLIC_RESUME_FIELDS, resolvePortfolioCover, publicTalentProfileDto, publicTalentCard } from "../utils/publicTalentProfile.js";
import generateToken from "../utils/generateToken.js";
import multer from "multer";
import path from "path";
import cloudinary from "../utils/cloudinary.js";
import { sendVerificationEmail } from "../utils/sendEmail.js";
import { resolveTalentPublication } from "../services/talentPublication.js";
import TalentPortfolioDisplay from "../models/TalentPortfolioDisplay.js";

import {
  resolvePortfolioProjectSelection,
} from "../utils/talentPortfolioVersions.js";

import TalentTestimonial from "../models/TalentTestimonial.js";
import TalentCredential from "../models/TalentCredential.js";

/*const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, "uploads/resumes/");
  },
  filename: (req, file, cb) => {
    cb(null, `${Date.now()}-${file.originalname}`);
  },
});*/

const resumeStorage = multer.memoryStorage();

export const upload = multer({
  storage: resumeStorage,
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();

    if (![".pdf", ".doc", ".docx"].includes(ext)) {
      return cb(new Error("Only .pdf, .doc, and .docx files are allowed"));
    }

    cb(null, true);
  },
});

export const registerTalent = async (req, res, next) => {
  try {
    const { email, firstName, lastName, password } = req.body;

    const existingTalent = await Talent.findOne({ email });
    if (existingTalent)
      return res.status(400).json({ message: "Email already registered" });

    // Generate a 4-digit verification code
    const verificationCode = Math.floor(1000 + Math.random() * 9000).toString();

    let talent;
    const name = [firstName, lastName].filter(value => typeof value === "string").join(" ");
    const maxAttempts = 5;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const username = await generateTalentUsername(name);
      try {
        // One insert includes the username; validation/password hashing stay in the model.
        talent = await Talent.create({
          email, firstName, lastName, password, verificationCode, username,
        });
        break;
      } catch (error) {
        // Retry only an identified username-index race, never an email/unknown index error.
        const keys = Object.keys(error.keyPattern || error.keyValue || {});
        if (
          error.code !== 11000 || keys.length !== 1 || keys[0] !== "username" ||
          attempt === maxAttempts - 1
        ) throw error;
      }
    }

    // ********Send this via email service (SendGrid, Nodemailer, etc.)********
    // console.log(`📩 Verification code for ${email}: ${verificationCode}`);

    try {
      await sendVerificationEmail(email, firstName, verificationCode);
    } catch (error) {
      // Roll back only this newly created, still-unverified account on delivery failure.
      // Never remove an existing account or one already verified concurrently.
      await Talent.deleteOne({ _id: talent._id, isVerified: false, verificationCode });
      throw error;
    }

    res.status(201).json({
      success: true,
      message: "Talent registered successfully. Verification code sent.",
      talentId: talent._id,
    });
  } catch (error) {
    next(error);
  }
};

// Explicit owner action only; public profile reads never allocate usernames.
export const recoverTalentPortfolioUsername = async (req, res) => {
  const failure = (statusCode, code, message) =>
    Object.assign(new Error(message), { statusCode, code });
  try {
    if (!req.user?._id)
      throw failure(
        401,
        "AUTH_REQUIRED",
        "Please sign in to set up your portfolio.",
      );
    if (req.user.role !== "talent")
      throw failure(
        403,
        "TALENT_REQUIRED",
        "A Talent account is required.",
      );
    if (
      req.body &&
      (typeof req.body !== "object" || Array.isArray(req.body) || Object.keys(req.body).length)
    ) {
      throw failure(
        400,
        "PORTFOLIO_USERNAME_REQUEST_INVALID",
        "This action does not accept an account ID or requested username.",
      );
    }
    const owner = req.user._id;
    const loadOwner = async () => {
      const talent = await Talent.findById(owner)
        .select("username fullName firstName lastName isVerified accountStatus")
        .lean();
      if (!talent)
        throw failure(
          404,
          "ACCOUNT_MISSING",
          "Your Talent account could not be found.",
        );
      if (talent.accountStatus !== "active" || talent.isVerified !== true) {
        throw failure(
          403,
          "PORTFOLIO_USERNAME_ACCOUNT_INELIGIBLE",
          "An active, email-verified Talent account is required.",
        );
      }
      if (
        talent.username != null && talent.username !== "" &&
        (typeof talent.username !== "string" || !talent.username.trim())
      ) {
        throw failure(
          409,
          "PORTFOLIO_USERNAME_REVIEW_REQUIRED",
          "Your existing portfolio username needs support review. It has not been changed.",
        );
      }
      return talent;
    };
    const respond = async talent => {
      const publication = await resolveTalentPublication(owner);
      return res.json({
        success: true,
        username: talent.username,
        publicPortfolio: publication.publicPortfolio,
      });
    };
    let talent = await loadOwner();
    if (talent.username) return await respond(talent);

    let indexes;
    try {
      indexes = await Talent.collection.listIndexes().toArray();
    } catch {
      throw failure(
        503,
        "PORTFOLIO_USERNAME_INDEX_UNAVAILABLE",
        "Portfolio setup is temporarily unavailable. Please try again later or contact support.",
      );
    }
    // A declared schema index is not proof of database enforcement. Conservatively
    // require a full unique username index with ordinary string comparison.
    if (!indexes.some(index =>
      index.unique === true && index.key?.username === 1 &&
      Object.keys(index.key).length === 1 && !index.partialFilterExpression &&
      !index.buildUUID && index.ready !== false &&
      (!index.collation || index.collation.locale === "simple")
    )) {
      throw failure(
        503,
        "PORTFOLIO_USERNAME_INDEX_REQUIRED",
        "Portfolio username uniqueness could not be confirmed. Please contact support.",
      );
    }
    for (let attempt = 0; attempt < 5; attempt++) {
      const name = typeof talent.fullName === "string" && talent.fullName.trim()
        ? talent.fullName
        : [talent.firstName, talent.lastName]
          .filter(value => typeof value === "string")
          .join(" ");
      const username = await generateTalentUsername(name, { excludeId: owner });
      try {
        await Talent.updateOne(
          {
            _id: owner,
            isVerified: true,
            accountStatus: "active",
            // Match scalar missing values exactly; malformed arrays/objects must
            // not match through MongoDB's array-element equality semantics.
            $expr: {
              $or: [
                { $in: [{ $type: "$username" }, ["missing", "null"]] },
                { $and: [
                  { $eq: [{ $type: "$username" }, "string"] },
                  { $eq: ["$username", ""] },
                ] },
              ],
            },
          },
          { $set: { username } },
          { runValidators: true, writeConcern: { w: "majority" } },
        );
      } catch (error) {
        const keys = Object.keys(error.keyPattern || error.keyValue || {});
        if (error.code !== 11000 || keys.length !== 1 || keys[0] !== "username") throw error;
        // A winner for this owner takes precedence over generating another name.
      }
      talent = await loadOwner();
      if (talent.username) return await respond(talent);
    }
    throw failure(
      409,
      "PORTFOLIO_USERNAME_BUSY",
      "Portfolio setup is busy. Please try again.",
    );
  } catch (error) {
    // An uncertain write/response failure must never unset an assigned username.
    return res.status(error.statusCode || 503).json({
      success: false,
      code: error.code && error.statusCode ? error.code : "PORTFOLIO_USERNAME_SETUP_UNAVAILABLE",
      message: error.statusCode ? error.message : "Portfolio setup could not be confirmed. Please try again; an existing username will be preserved.",
    });
  }
};
export const verifyTalentEmail = async (req, res, next) => {
  try {
    const { email, verificationCode } = req.body;

    const talent = await Talent.findOne({ email });
    if (!talent)
      return res.status(404).json({ message: "Talent not found" });

    if (talent.verificationCode !== verificationCode)
      return res.status(400).json({ message: "Invalid verification code" });

    talent.isVerified = true;
    talent.verificationCode = null;
    await talent.save();

    res.json({
      success: true,
      message: "Email verified successfully.",
      token: generateToken(talent._id, "talent"),
      user: authIdentity(talent, "talent"),
    });
  } catch (error) {
    next(error);
  }
};

export const updateTalentProfile = async (req, res, next) => {
  let newAvatar, avatarSaveAttempted = false;
  try {
    const id = req.user._id;
    const existingTalent = await Talent.findById(id);
    if (!existingTalent) {
      return res.status(404).json({
        success: false,
        message: "Talent not found",
      });
    }

    // Owner editors may resend account metadata; only profile fields are editable.
    const editableFields = [
      "firstName", "lastName", "fullName", "dateOfBirth", "phone", "gender", "age",
      "jobTitle", "qualification", "experienceTime", "language", "location", "address",
      "aboutMe", "showProfile", "offeredSalary", "salaryType", "categories", "tags",
      "skills", "socialNetworks", "introVideo", "geoLocation", "lat", "lng",
    ];
    const body = req.body && typeof req.body === "object" ? req.body : {};
    if (Object.hasOwn(body, "avatar")) {
      const supplied = typeof body.avatar === "string" ? body.avatar : body.avatar?.url;
      if (supplied !== existingTalent.avatar?.url) throw avatarError("Choose a JPG or PNG file to replace your profile picture.");
    }
    if (Object.hasOwn(body, "gender")) {
      const error = savedChoiceError(body.gender, existingTalent.gender, GENDER_OPTIONS, "Gender");
      if (error) return res.status(400).json({ success: false, message: error, errors: { gender: error } });
    }
    const location = talentLocationPatch(body);
    if (Object.keys(location.errors).length) return res.status(400).json({ success: false, message: "Check your public location.", errors: location.errors });
    const updates = Object.fromEntries(editableFields
      .filter(key => Object.hasOwn(body, key)).map(key => [key, body[key]]));

    Object.assign(updates, location.updates);
    if (Object.hasOwn(updates, "gender") && updates.gender === existingTalent.gender) delete updates.gender;

    const parseArrayField = (field) => {
      if (Array.isArray(field)) {
        return field.flatMap((item) => parseArrayField(item));
      }

      if (typeof field === "string") {
        const value = field.trim();

        if (!value) return [];

        try {
          const parsed = JSON.parse(value);

          if (Array.isArray(parsed)) {
            return parsed.flatMap((item) => parseArrayField(item));
          }

          if (typeof parsed === "string") {
            return parseArrayField(parsed);
          }
        } catch { /* Non-JSON array input is handled as plain text below. */ }

        if (value.includes(",")) {
          return value
            .split(",")
            .flatMap((item) => parseArrayField(item))
            .filter(Boolean);
        }

        return [value];
      }

      return [];
    };

    ["categories", "tags", "skills"].forEach((key) => {
      if (updates[key] !== undefined) {
        updates[key] = [
          ...new Set(
            parseArrayField(updates[key])
              .map((item) => String(item).trim())
              .filter(Boolean)
          ),
        ];
      }
    });

    // Suggestions are not an enum: keep custom and previously saved values valid.
    for (const field of ["categories", "tags"]) {
      if (updates[field] && (updates[field].length > 50 ||
        updates[field].some(value => value.length > 200))) {
        return res.status(400).json({
          success: false,
          message: `${field === "tags" ? "Skills" : "Categories"} must contain at most 50 values of 200 characters each.`,
        });
      }
    }

    if (updates.socialNetworks) {
      try {
        updates.socialNetworks =
          typeof updates.socialNetworks === "string"
            ? JSON.parse(updates.socialNetworks)
            : updates.socialNetworks;
      } catch {
        updates.socialNetworks = {};
      }
    }

    if (
      updates.lat !== undefined &&
      updates.lng !== undefined &&
      !isNaN(parseFloat(updates.lat)) &&
      !isNaN(parseFloat(updates.lng))
    ) {
      updates.geoLocation = {
        type: "Point",
        coordinates: [
          parseFloat(updates.lng),
          parseFloat(updates.lat),
        ],
      };
    }

    delete updates.lat;
    delete updates.lng;

    if (req.files?.avatar) {
      const processed = await avatarProcessor.process(req.files.avatar[0]);
      newAvatar = allocateTalentAvatar(id);
      await uploadTalentAvatar(newAvatar, processed.buffer);
      updates.avatar = { url: newAvatar.url, public_id: newAvatar.public_id };
    }

    if (req.files?.introVideo) {
      const videoFile = req.files.introVideo[0];

      const uploadResult = await new Promise((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream(
          {
            folder: "qnduit/talent-videos",
            resource_type: "video",
          },
          (error, result) => {
            if (error) {
              reject(error);
            } else {
              resolve(result);
            }
          }
        );

        stream.end(videoFile.buffer);
      });

      updates.introVideo = {
        url: uploadResult.secure_url,
        public_id: uploadResult.public_id,
      };
    }

    if (
      (updates.fullName || existingTalent.fullName) &&
      (updates.jobTitle || existingTalent.jobTitle) &&
      (updates.aboutMe || existingTalent.aboutMe) &&
      (updates.avatar || existingTalent.avatar?.url)
    ) {
      updates.profileCompleted = true;
    }

    updates.profileUpdatedAt = new Date();

    let talent;
    if (newAvatar) {
      avatarSaveAttempted = true;
      const outcome = await persistTalentAvatar(id, existingTalent, updates, newAvatar);
      if (outcome.pending) return res.status(503).json({ success: false, saveState: "pending", code: "AVATAR_SAVE_PENDING",
        message: "We couldn’t confirm this save. Reload your profile to check the saved picture before trying again." });
      talent = outcome.talent;
    } else {
      talent = await Talent.findByIdAndUpdate(id, { $set: updates, $inc: { portfolioShareRevision: 1 } }, {
        new: true, runValidators: true, context: "query", omitUndefined: true,
      }).select("-password -verificationCode");
    }

    res.json({
      success: true,
      message: "Profile updated successfully",
      talent: ownerTalentProfile(talent),
    });
  } catch (error) {
    if (newAvatar && (!avatarSaveAttempted || error.definiteAvatarFailure)) await cleanupTalentAvatar(newAvatar);
    if (newAvatar && error.definiteAvatarFailure && !error.statusCode) return next(avatarError("We couldn’t save the profile. Your saved picture is unchanged. Check your profile fields and try again."));
    next(error);
  }
};

export const uploadResume = async (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: "No resume uploaded",
      });
    }
    if (!req.file.buffer?.length) return res.status(400).json({ success: false, message: "Choose a non-empty CV." });

    const talent = await Talent.findById(req.user._id);

    if (!talent) {
      return res.status(404).json({
        success: false,
        message: "Talent not found",
      });
    }

    const extension = path.extname(req.file.originalname).toLowerCase();

    const managedResume = await Resume.findOne({ talent: talent._id }).lean();
    if (await Resume.countDocuments({ talent: talent._id }).limit(2) > 1) {
      return res.status(409).json({ success: false, message: "Multiple saved Resume records need review. No CV was changed." });
    }
    const contentHash = createHash("sha256").update(req.file.buffer).digest("hex");
    if (managedResume?.cvFiles?.length === 1 && managedResume.cvFiles[0].contentHash === contentHash) {
      const saved = managedResume.cvFiles[0];
      return res.json({ success: true, message: "This CV is already saved.", resume: { url: saved.url, public_id: saved.public_id } });
    }
    if (talent.resume?.url || managedResume?.cvFiles?.length) {
      return res.status(409).json({ success: false, message: "A CV is already saved. Replace it explicitly on the Resumes page." });
    }
    if (![".pdf", ".doc", ".docx"].includes(extension) || req.file.buffer.length > 10 * 1024 * 1024) {
      return res.status(400).json({ success: false, message: "Choose one PDF, DOC or DOCX up to 10 MiB." });
    }

    const uploadResult = await new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        {
          folder: "qnduit/talent-resumes",
          resource_type: "raw",
          public_id: `${talent._id}-${Date.now()}${extension}`,
        },
        (error, result) => {
          if (error) {
            reject(error);
          } else {
            resolve(result);
          }
        }
      );

      stream.end(req.file.buffer);
    });

    talent.resume = {
      url: uploadResult.secure_url,
      public_id: uploadResult.public_id,
    };

    // Install both owner references atomically; concurrent initial uploads cannot add another CV.

    // Also list it on the talent's Resume page.
    const installed = await addCvToResume(talent._id, {
      url: uploadResult.secure_url,
      public_id: uploadResult.public_id,
      type: extension === ".pdf" ? "PDF" : "Doc",
      name: req.file.originalname,
      contentHash,
    });

    res.json({
      success: true,
      message: "Resume uploaded successfully",
      resume: { url: installed.cvFiles[0].url, public_id: installed.cvFiles[0].public_id },
    });
  } catch (error) {
    next(error);
  }
};

export const selectTalentPlan = async (req, res) => {
  try {
    const { id } = req.params;
    if (!/^[a-f\d]{24}$/i.test(id)) {
      return res.status(400).json({ message: "Invalid Talent ID." });
    }
    if (String(req.user._id).toLowerCase() !== id.toLowerCase()) {
      return res.status(403).json({ message: "You can only select your own plan." });
    }
    const { selectedPlan } = req.body || {};
    if (!["free", "public"].includes(selectedPlan)) {
      return res.status(400).json({ message: "Select a valid Talent plan." });
    }
    // Selection is intent only; payment activation remains in paymentController.
    const talent = await Talent.findByIdAndUpdate(id, { $set: { selectedPlan } }, {
      new: true, runValidators: true,
    }).select("_id selectedPlan");
    if (!talent) return res.status(404).json({ message: "Talent not found" });
    res.json({
      success: true,
      message: `Plan '${selectedPlan}' selected successfully`,
      talent: { _id: talent._id, selectedPlan: talent.selectedPlan },
    });
  } catch {
    res.status(500).json({ message: "Unable to select your plan. Please try again." });
  }
};

export const getTalentProfile = async (req, res, next) => {
  try {

    const id = req.user._id;

    const talent = await Talent.findById(id)
      .select("-password -verificationCode");

    if (!talent)
      return res.status(404).json({ message: "Talent not found" });

    const profile = withVerificationBadge({
      ...ownerTalentProfile(talent),
      avatar: talent.avatar?.url || "",
      introVideo: talent.introVideo?.url || "",
      resume: talent.resume?.url || "",
      lat: talent.geoLocation?.coordinates?.[1] || "",
      lng: talent.geoLocation?.coordinates?.[0] || "",

      socialNetworks: talent.socialNetworks || {
        facebook: "",
        linkedin: "",
        twitter: "",
        pinterest: "",
        instagram: "",
        youtube: "",
      },
    });

    res.json({
      success: true,
      profile,
    });

  } catch (error) {
    next(error);
  }
};

const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Public directory of talents. Same eligibility rule as getPublicTalentProfile:
// verified, active, profile shown and a username; subscription is not required.
export const listPublicTalents = async (req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(24, Math.max(1, parseInt(req.query.limit, 10) || 12));
    const q = String(req.query.q || "").trim().slice(0, 60);
    const country = String(req.query.country || "").trim().slice(0, 60);
    const experience = String(req.query.experience || "").trim();
    const qualification = String(req.query.qualification || "").trim().slice(0, 60);

    // Same experience choices and stored values the employer talent search uses.
    const experienceValues = {
      "< 1 year": "Less than 1 Year",
      "1–3 years": "1-3 Years",
      "3–5 years": "3-5 Years",
      "5+ years": "5 Years+",
    };
    if (experience && experience !== "Any experience" && !Object.hasOwn(experienceValues, experience)) {
      return res.status(400).json({ success: false, message: "Invalid experience filter." });
    }

    const filter = {
      isVerified: true,
      accountStatus: "active",
      showProfile: "show",
      username: { $exists: true, $ne: "" },
    };

    if (country) filter.country = new RegExp(`^${escapeRegex(country)}$`, "i");

    if (experience && experience !== "Any experience") {
      filter.experienceTime = new RegExp(`^${escapeRegex(experienceValues[experience])}$`, "i");
    }

    if (qualification && qualification !== "Any qualification") {
      filter.qualification = new RegExp(`^\\s*${escapeRegex(qualification)}\\s*$`, "i");
    }

    if (q) {
      const pattern = new RegExp(escapeRegex(q), "i");
      filter.$or = [
        { fullName: pattern },
        { firstName: pattern },
        { lastName: pattern },
        { jobTitle: pattern },
        { tags: pattern },
        // Profiles may store first/last names without a fullName field.
        { $expr: { $regexMatch: {
          input: { $concat: [{ $ifNull: ["$firstName", ""] }, " ", { $ifNull: ["$lastName", ""] }] },
          regex: pattern.source, options: "i",
        } } },
      ];
    }

    // Only include talents with a published public portfolio
    // and an active subscription eligible for public profile access.
    const candidates = await Talent.find(filter).select("_id").lean();
    const eligibleIds = [];

    for (let offset = 0; offset < candidates.length; offset += 20) {
      const batch = candidates.slice(offset, offset + 20);

      const publications = await Promise.all(
        batch.map(row => resolveTalentPublication(row._id)),
      );

      batch.forEach((row, index) => {
        const publication = publications[index];

        if (
          publication?.publicPortfolio?.status === "published" &&
          publication?.subscriptionStatus?.eligibility?.talentPublicProfile === true
        ) {
          eligibleIds.push(row._id);
        }
      });
    }

    filter._id = { $in: eligibleIds };

    const [total, talents] = await Promise.all([
      Talent.countDocuments(filter),
      Talent.find(filter)
        .select("username fullName firstName lastName jobTitle city country tags avatar experienceTime")
        .sort({ profileUpdatedAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
    ]);

    const resumes = await Resume.find({ talent: { $in: talents.map(row => row._id) } }).select("talent skills").lean();
    const byTalent = new Map();
    for (const resume of resumes) {
      const id = String(resume.talent);
      // Ambiguous Resume records are omitted rather than merged or guessed.
      byTalent.set(id, byTalent.has(id) ? null : resume);
    }
    return res.status(200).json({
      success: true,
      page,
      limit,
      total,
      pages: Math.ceil(total / limit),
      talents: talents.map(talent => publicTalentCard(talent, byTalent.get(String(talent._id)))),
    });
  } catch (error) {
    next(error);
  }
};

export const getPublicTalentProfile = async (req, res, next) => {
  res.set("Cache-Control", "private, no-store");

  try {
    const { username } = req.params;

    const published = await findPublishedPortfolio(username, PUBLIC_TALENT_FIELDS);
    if (!published) return res.status(404).json({ success: false, message: "Public profile not found." });
    const { talent, publication } = published;
    if (publication.publicPortfolio.noindex) res.set("X-Robots-Tag", "noindex");

    const resume = await Resume.findOne({
      talent: talent._id,
    })
      .select(PUBLIC_RESUME_FIELDS)
      .lean();

    const paidPortfolio =
      publication.subscriptionStatus?.eligibility?.talentPublicProfile === true;

      const [testimonials, credentials] = paidPortfolio
        ? await Promise.all([
            TalentTestimonial.find({
              talent: talent._id,
              status: "approved",
            })
              .select(
                "authorName authorRole authorCompany relationship relationshipOther testimonial status"
              )
              .sort({ createdAt: -1, _id: -1 })
              .limit(30)
              .lean(),

            TalentCredential.find({
              talent: talent._id,
              status: "published",
            })
              .select(
                "type title issuingOrganization description issueDate expiryDate credentialId verificationUrl status"
              )
              .sort({ issueDate: -1, createdAt: -1 })
              .limit(50)
              .lean(),
          ])
        : [[], []];

    // Main-profile selection is a paid feature. When eligibility is lost,
    // the original public display behaviour is restored without deleting settings.
    const display = paidPortfolio
      ? await TalentPortfolioDisplay.findOne({
          talent: talent._id,
        }).lean()
      : null;

    const projectSelection = display
      ? resolvePortfolioProjectSelection(
          talent,
          resume,
          display.selectedProjects,
          talent._id
        )
      : null;

    const publicTalentSource = projectSelection
      ? {
          ...talent,
          portfolio: projectSelection.talentProjects,
        }
      : talent;

    const publicResumeSource = projectSelection && resume
      ? {
          ...resume,
          portfolioImages: projectSelection.resumeProjects,
        }
      : resume;

    const projectOccurrences = new Map();

    const publicTalent = publicTalentProfileDto(
      publicTalentSource,
      publicResumeSource,
      {
        subscriptionStatus: publication.subscriptionStatus,
        theme: resolvePortfolioTheme(
          talent.portfolioAppearance?.theme,
          publication.subscriptionStatus
        ),
        colors: resolvePortfolioColors(
          talent.portfolioAppearance,
          publication.subscriptionStatus
        ),
        font: resolvePortfolioFont(
          talent.portfolioAppearance,
          publication.subscriptionStatus
        ),
        backgroundColor: resolvePortfolioBackground(
          talent.portfolioAppearance,
          publication.subscriptionStatus
        ),
        cover: resolvePortfolioCover(
          talent.portfolioAppearance,
          publication.subscriptionStatus,
          talent._id
        ),
        paidPortfolio,
        testimonials,
        credentials,
        // preserveProjectRows: Boolean(projectSelection),
        analyticsKey: analyticsProjectKey,

        projectKey: (source, row) => {
          // Selected projects get deterministic opaque keys. These allow the
          // frontend to restore the owner's selection order without exposing IDs.
          const selectedKey = projectSelection?.projectKeyByRow.get(row);

          if (selectedKey) return selectedKey;

          // Preserve the original project-key generation when no selection exists.
          const identity =
            row?.portfolioItemId ||
            row?._id ||
            (typeof row === "string" ? row : row?.imageUrl || row?.url || "");

          const seed = JSON.stringify([
            String(talent._id),
            source,
            String(identity),
          ]);

          const occurrence = projectOccurrences.get(seed) || 0;
          projectOccurrences.set(seed, occurrence + 1);

          return createHash("sha256")
            .update(`${seed}:${occurrence}`)
            .digest("hex");
        },
      }
    );

    return res.status(200).json({
      success: true,
      talent: {
        ...publicTalent,
        analyticsPolicy: publicAnalyticsPolicy(),
        requiresQnduitBranding: publication.publicPortfolio.requiresQnduitBranding,
        // Retain the public DTO shape without exposing CV metadata or file links.
        cvs: [],
        ...(projectSelection
          ? {
              portfolioDisplay: {
                projectKeys: projectSelection.projectKeys,
              },
            }
          : {}),
      },
    });
  } catch (error) {
    next(error);
  }
};

export const getTalentDashboard = async (req, res, next) => {
  try {
    res.set("Cache-Control", "private, no-store");
    const { id } = req.params;
    if (!/^[a-f\d]{24}$/i.test(id)) return res.status(400).json({ message: "Invalid Talent ID." });
    if (req.user.role !== "talent" || String(req.user._id) !== id.toLowerCase()) {
      return res.status(403).json({ message: "Only the Talent owner can access this dashboard record." });
    }
    const talent = await Talent.findById(req.user._id).select(OWNER_TALENT_FIELDS);
    if (!talent) return res.status(404).json({ message: "Talent not found" });

    res.json({ success: true, talent: ownerTalentProfile(talent) });
  } catch (error) {
    next(error);
  }
};

export const searchTalentByEmail = async (req, res, next) => {
  try {
    const { email } = req.query;

    const talent = await Talent.findOne({ email }).select(
      "_id firstName lastName email"
    );

    if (!talent) {
      return res.status(404).json({
        success: false,
        message: "Talent not found",
      });
    }

    res.json({
      success: true,
      talent,
    });
  } catch (error) {
    next(error);
  }
};
