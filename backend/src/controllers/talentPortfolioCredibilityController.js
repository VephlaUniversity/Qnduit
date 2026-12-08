import { editSharedPortfolio } from "../services/portfolioShareRevision.js";

import { createHash, randomBytes } from "node:crypto";

import Talent from "../models/Talent.js";
import TalentTestimonial from "../models/TalentTestimonial.js";
import TalentTestimonialRequest from "../models/TalentTestimonialRequest.js";
import TalentCredential from "../models/TalentCredential.js";

import { resolveSubscriptionStatus } from "../services/subscriptionStatus.js";
import { findPublishedPortfolio } from "../services/publicTalentAccess.js";

// --------------------------------------------------
// SHARED HELPERS
// --------------------------------------------------

const getPaidEligibility = async accountId => {
  const status = await resolveSubscriptionStatus({
    accountId,
    role: "talent",
  });

  return status.eligibility?.talentPublicProfile === true;
};

const paidAccessRequired = res => res.status(403).json({
  success: false,
  code: "PAID_SUBSCRIPTION_REQUIRED",
  message: "An active paid Talent subscription is required for this feature.",
});

const validId = value =>
  typeof value === "string" && /^[a-f\d]{24}$/i.test(value);

const validEmail = value =>
  typeof value === "string" &&
  value.length <= 254 &&
  /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value);

const hasForbiddenControls = value =>
  /[\u0000-\u001F\u007F]/.test(value);

const hasForbiddenMultilineControls = value =>
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value);

const hashRequestToken = token =>
  createHash("sha256").update(token).digest("hex");

const REQUEST_EXPIRY_DAYS = 14;
const REQUEST_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

const normalizeOptionalLine = (value, maxLength) => {
  if (value === undefined || value === null) {
    return { valid: true, value: "" };
  }

  if (typeof value !== "string") {
    return { valid: false };
  }

  const normalized = value.trim().replace(/\s+/g, " ");

  if (
    normalized.length > maxLength ||
    hasForbiddenControls(normalized)
  ) {
    return { valid: false };
  }

  return { valid: true, value: normalized };
};

const normalizeRequiredLine = (value, minLength, maxLength) => {
  if (typeof value !== "string") {
    return null;
  }

  const normalized = value.trim().replace(/\s+/g, " ");

  if (
    normalized.length < minLength ||
    normalized.length > maxLength ||
    hasForbiddenControls(normalized)
  ) {
    return null;
  }

  return normalized;
};

const normalizeTestimonial = value => {
  if (typeof value !== "string") {
    return null;
  }

  const normalized = value.trim();

  if (
    normalized.length < 20 ||
    normalized.length > 2000 ||
    hasForbiddenMultilineControls(normalized)
  ) {
    return null;
  }

  return normalized;
};

const normalizeDate = value => {
  if (value === undefined || value === null || value === "") {
    return { valid: true, value: null };
  }

  if (typeof value !== "string") {
    return { valid: false };
  }

  // Accept date-only input and valid ISO date strings.
  const date = new Date(value);

  if (!Number.isFinite(date.getTime())) {
    return { valid: false };
  }

  return { valid: true, value: date };
};

const normalizeVerificationUrl = value => {
  if (value === undefined || value === null || value === "") {
    return { valid: true, value: "" };
  }

  if (typeof value !== "string" || value.length > 2048) {
    return { valid: false };
  }

  const input = value.trim();

  try {
    const url = new URL(input);
    const hostname = url.hostname.toLowerCase();

    if (
      !["http:", "https:"].includes(url.protocol) ||
      !hostname ||
      url.username ||
      url.password ||
      hostname === "localhost" ||
      hostname.endsWith(".localhost") ||
      hostname.endsWith(".local") ||
      hostname.endsWith(".internal")
    ) {
      return { valid: false };
    }

    return { valid: true, value: url.toString() };
  } catch {
    return { valid: false };
  }
};

const validDateOrder = (issueDate, expiryDate) =>
  !issueDate ||
  !expiryDate ||
  new Date(expiryDate).getTime() >= new Date(issueDate).getTime();

// --------------------------------------------------
// TESTIMONIAL INPUT VALIDATION
// --------------------------------------------------

const normalizeTestimonialInput = body => {
  const authorName = normalizeRequiredLine(body.authorName, 2, 100);
  const authorRole = normalizeOptionalLine(body.authorRole, 100);
  const authorCompany = normalizeOptionalLine(body.authorCompany, 120);
  const relationshipOther = normalizeOptionalLine(
    body.relationshipOther,
    100
  );
  const testimonial = normalizeTestimonial(body.testimonial);

  const authorEmail = typeof body.authorEmail === "string"
    ? body.authorEmail.trim().toLowerCase()
    : "";

  const allowedRelationships = [
    "client",
    "employer",
    "collaborator",
    "manager",
    "colleague",
    "other",
  ];

  if (
    !authorName ||
    !authorRole.valid ||
    !authorCompany.valid ||
    !relationshipOther.valid ||
    !validEmail(authorEmail) ||
    !allowedRelationships.includes(body.relationship) ||
    !testimonial
  ) {
    return {
      error: "Please provide valid testimonial details.",
    };
  }

  if (
    body.relationship === "other" &&
    relationshipOther.value.length < 2
  ) {
    return {
      error: "Please describe your professional relationship.",
    };
  }

  return {
    value: {
      authorName,
      authorRole: authorRole.value,
      authorCompany: authorCompany.value,
      authorEmail,
      relationship: body.relationship,
      relationshipOther: body.relationship === "other"
        ? relationshipOther.value
        : "",
      testimonial,
    },
  };
};

// --------------------------------------------------
// CREDENTIAL INPUT VALIDATION
// --------------------------------------------------

const normalizeCredentialInput = (body, { partial = false } = {}) => {
  const value = {};
  const owns = key => Object.prototype.hasOwnProperty.call(body, key);

  if (!partial || owns("type")) {
    if (!["certification", "award", "achievement"].includes(body.type)) {
      return { error: "Select a valid credential type." };
    }

    value.type = body.type;
  }

  if (!partial || owns("title")) {
    const title = normalizeRequiredLine(body.title, 2, 150);

    if (!title) {
      return { error: "Enter a valid credential title." };
    }

    value.title = title;
  }

  if (!partial || owns("issuingOrganization")) {
    const organization = normalizeRequiredLine(
      body.issuingOrganization,
      2,
      150
    );

    if (!organization) {
      return { error: "Enter a valid issuing organization." };
    }

    value.issuingOrganization = organization;
  }

  if (!partial || owns("description")) {
    const description = normalizeOptionalLine(body.description, 1500);

    if (!description.valid) {
      return { error: "Enter a valid credential description." };
    }

    value.description = description.value;
  }

  if (!partial || owns("credentialId")) {
    const credentialId = normalizeOptionalLine(body.credentialId, 150);

    if (!credentialId.valid) {
      return { error: "Enter a valid credential ID." };
    }

    value.credentialId = credentialId.value;
  }

  if (!partial || owns("verificationUrl")) {
    const verificationUrl = normalizeVerificationUrl(body.verificationUrl);

    if (!verificationUrl.valid) {
      return { error: "Enter a valid public HTTP or HTTPS verification URL." };
    }

    value.verificationUrl = verificationUrl.value;
  }

  if (!partial || owns("issueDate")) {
    const issueDate = normalizeDate(body.issueDate);

    if (!issueDate.valid) {
      return { error: "Enter a valid issue date." };
    }

    value.issueDate = issueDate.value;
  }

  if (!partial || owns("expiryDate")) {
    const expiryDate = normalizeDate(body.expiryDate);

    if (!expiryDate.valid) {
      return { error: "Enter a valid expiry date." };
    }

    value.expiryDate = expiryDate.value;
  }

  if (owns("status")) {
    if (!["draft", "published"].includes(body.status)) {
      return { error: "Select a valid credential publication status." };
    }

    value.status = body.status;
  } else if (!partial) {
    value.status = "draft";
  }

  return { value };
};

// --------------------------------------------------
// GET TALENT TESTIMONIALS
// --------------------------------------------------

export const getPortfolioTestimonials = async (req, res, next) => {
  try {
    if (!await getPaidEligibility(req.user._id)) {
      return paidAccessRequired(res);
    }

    const page = Number.parseInt(req.query.page, 10) || 1;
    const limit = Number.parseInt(req.query.limit, 10) || 20;
    const status = req.query.status || "all";

    if (
      page < 1 ||
      limit < 1 ||
      limit > 50 ||
      !["all", "pending", "approved", "rejected"].includes(status)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid testimonial pagination or status filter.",
      });
    }

    const filter = {
      talent: req.user._id,
      ...(status !== "all" ? { status } : {}),
    };

    const [testimonials, total] = await Promise.all([
      TalentTestimonial.find(filter)
        .select(
          "_id authorName authorRole authorCompany authorEmail relationship relationshipOther testimonial status createdAt approvedAt rejectedAt"
        )
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),

      TalentTestimonial.countDocuments(filter),
    ]);

    return res.json({
      success: true,
      testimonials,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    next(error);
  }
};

// --------------------------------------------------
// CREATE TESTIMONIAL REQUEST LINK
// --------------------------------------------------

export const createPortfolioTestimonialRequest = async (req, res, next) => {
  try {
    if (!await getPaidEligibility(req.user._id)) {
      return paidAccessRequired(res);
    }

    const talent = await Talent.findById(req.user._id)
      .select("_id username")
      .lean();

    if (!talent) {
      return res.status(404).json({
        success: false,
        message: "Talent account not found.",
      });
    }

    if (!talent.username) {
      return res.status(400).json({
        success: false,
        message: "Set a public portfolio username before requesting testimonials.",
      });
    }

    const token = randomBytes(32).toString("base64url");
    const tokenHash = hashRequestToken(token);
    const expiresAt = new Date(
      Date.now() + REQUEST_EXPIRY_DAYS * 24 * 60 * 60 * 1000
    );

    await TalentTestimonialRequest.create({
      talent: talent._id,
      tokenHash,
      expiresAt,
    });

    // The frontend submission page will use this route.
    const submissionPath =
      `/testimonial-request/${encodeURIComponent(talent.username)}/${token}`;

    return res.status(201).json({
      success: true,
      message: "Testimonial request link created.",
      request: {
        submissionPath,
        expiresAt,
      },
    });
  } catch (error) {
    next(error);
  }
};

// --------------------------------------------------
// PUBLIC TESTIMONIAL SUBMISSION
// --------------------------------------------------

export const submitPublicTalentTestimonial = async (req, res, next) => {
  let claimedRequest = null;

  try {
    const body = req.body && typeof req.body === "object"
      ? req.body
      : {};

    // Honeypot: return a generic success response without storing the submission.
    if (typeof body.website === "string" && body.website.trim()) {
      return res.status(202).json({
        success: true,
        message: "Your testimonial has been submitted.",
      });
    }

    const { username, token } = req.params;

    if (
      typeof username !== "string" ||
      typeof token !== "string" ||
      !REQUEST_TOKEN_PATTERN.test(token)
    ) {
      return res.status(404).json({
        success: false,
        message: "This testimonial request is unavailable or has expired.",
      });
    }

    const normalized = normalizeTestimonialInput(body);

    if (normalized.error) {
      return res.status(400).json({
        success: false,
        message: normalized.error,
      });
    }

    const published = await findPublishedPortfolio(
      username,
      "_id username"
    );

    if (
      !published ||
      published.publication.subscriptionStatus?.eligibility
        ?.talentPublicProfile !== true
    ) {
      return res.status(404).json({
        success: false,
        message: "This testimonial request is unavailable or has expired.",
      });
    }

    const now = new Date();

    // Atomically claim the request. Concurrent submissions using the same
    // token cannot both create testimonials.
    claimedRequest = await TalentTestimonialRequest.findOneAndUpdate(
      {
        talent: published.talent._id,
        tokenHash: hashRequestToken(token),
        expiresAt: { $gt: now },
        usedAt: null,
      },
      {
        $set: { usedAt: now },
      },
      {
        new: true,
      }
    )
      .select("_id")
      .lean();

    if (!claimedRequest) {
      return res.status(404).json({
        success: false,
        message: "This testimonial request is unavailable or has expired.",
      });
    }

    try {
      await TalentTestimonial.create({
        talent: published.talent._id,
        ...normalized.value,
        status: "pending",
      });
    } catch (error) {
      // Restore the request if testimonial creation fails.
      await TalentTestimonialRequest.updateOne(
        {
          _id: claimedRequest._id,
          usedAt: now,
        },
        {
          $set: { usedAt: null },
        }
      );

      claimedRequest = null;
      throw error;
    }

    return res.status(201).json({
      success: true,
      message: "Thank you. Your testimonial has been submitted for approval.",
    });
  } catch (error) {
    next(error);
  }
};

// --------------------------------------------------
// APPROVE TESTIMONIAL
// --------------------------------------------------

export const approvePortfolioTestimonial = async (req, res, next) => {
  try {
    if (!await getPaidEligibility(req.user._id)) {
      return paidAccessRequired(res);
    }

    if (!validId(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid testimonial reference.",
      });
    }

    const testimonial = await editSharedPortfolio(req.user._id, session => TalentTestimonial.findOneAndUpdate(
      {
        _id: req.params.id,
        talent: req.user._id,
      },
      {
        $set: {
          status: "approved",
          approvedAt: new Date(),
          rejectedAt: null,
        },
      },
      {
        new: true,
        runValidators: true,
      }
    )
      .select(
        "_id authorName authorRole authorCompany authorEmail relationship relationshipOther testimonial status createdAt approvedAt rejectedAt"
      )
      .session(session).lean());

    if (!testimonial) {
      return res.status(404).json({
        success: false,
        message: "Testimonial not found.",
      });
    }

    return res.json({
      success: true,
      message: "Testimonial approved.",
      testimonial,
    });
  } catch (error) {
    next(error);
  }
};

// --------------------------------------------------
// REJECT TESTIMONIAL
// --------------------------------------------------

export const rejectPortfolioTestimonial = async (req, res, next) => {
  try {
    if (!await getPaidEligibility(req.user._id)) {
      return paidAccessRequired(res);
    }

    if (!validId(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid testimonial reference.",
      });
    }

    const testimonial = await editSharedPortfolio(req.user._id, session => TalentTestimonial.findOneAndUpdate(
      {
        _id: req.params.id,
        talent: req.user._id,
      },
      {
        $set: {
          status: "rejected",
          rejectedAt: new Date(),
          approvedAt: null,
        },
      },
      {
        new: true,
        runValidators: true,
      }
    )
      .select(
        "_id authorName authorRole authorCompany authorEmail relationship relationshipOther testimonial status createdAt approvedAt rejectedAt"
      )
      .session(session).lean());

    if (!testimonial) {
      return res.status(404).json({
        success: false,
        message: "Testimonial not found.",
      });
    }

    return res.json({
      success: true,
      message: "Testimonial rejected.",
      testimonial,
    });
  } catch (error) {
    next(error);
  }
};

// --------------------------------------------------
// DELETE TESTIMONIAL
// --------------------------------------------------

export const deletePortfolioTestimonial = async (req, res, next) => {
  try {
    if (!await getPaidEligibility(req.user._id)) {
      return paidAccessRequired(res);
    }

    if (!validId(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid testimonial reference.",
      });
    }

    const testimonial = await editSharedPortfolio(req.user._id, session => TalentTestimonial.findOneAndDelete({
      _id: req.params.id,
      talent: req.user._id,
    }).session(session));

    if (!testimonial) {
      return res.status(404).json({
        success: false,
        message: "Testimonial not found.",
      });
    }

    return res.json({
      success: true,
      message: "Testimonial deleted.",
    });
  } catch (error) {
    next(error);
  }
};

// --------------------------------------------------
// GET TALENT CREDENTIALS
// --------------------------------------------------

export const getPortfolioCredentials = async (req, res, next) => {
  try {
    if (!await getPaidEligibility(req.user._id)) {
      return paidAccessRequired(res);
    }

    const status = req.query.status || "all";

    if (!["all", "draft", "published"].includes(status)) {
      return res.status(400).json({
        success: false,
        message: "Invalid credential status filter.",
      });
    }

    const filter = {
      talent: req.user._id,
      ...(status !== "all" ? { status } : {}),
    };

    const credentials = await TalentCredential.find(filter)
      .select(
        "_id type title issuingOrganization description issueDate expiryDate credentialId verificationUrl status createdAt updatedAt"
      )
      .sort({ issueDate: -1, createdAt: -1 })
      .lean();

    return res.json({
      success: true,
      credentials,
    });
  } catch (error) {
    next(error);
  }
};

// --------------------------------------------------
// CREATE TALENT CREDENTIAL
// --------------------------------------------------

export const createPortfolioCredential = async (req, res, next) => {
  try {
    if (!await getPaidEligibility(req.user._id)) {
      return paidAccessRequired(res);
    }

    const normalized = normalizeCredentialInput(req.body || {});

    if (normalized.error) {
      return res.status(400).json({
        success: false,
        message: normalized.error,
      });
    }

    const { issueDate, expiryDate } = normalized.value;

    if (!validDateOrder(issueDate, expiryDate)) {
      return res.status(400).json({
        success: false,
        message: "The expiry date cannot be earlier than the issue date.",
      });
    }

    const credential = await editSharedPortfolio(req.user._id, async session => {
      const [created] = await TalentCredential.create([{
        talent: req.user._id,
        ...normalized.value,
      }], { session });
      return created;
    });

    return res.status(201).json({
      success: true,
      message: "Credential created.",
      credential,
    });
  } catch (error) {
    next(error);
  }
};

// --------------------------------------------------
// UPDATE TALENT CREDENTIAL
// --------------------------------------------------

export const updatePortfolioCredential = async (req, res, next) => {
  try {
    if (!await getPaidEligibility(req.user._id)) {
      return paidAccessRequired(res);
    }

    if (!validId(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid credential reference.",
      });
    }

    const normalized = normalizeCredentialInput(req.body || {}, {
      partial: true,
    });

    if (normalized.error) {
      return res.status(400).json({
        success: false,
        message: normalized.error,
      });
    }

    if (!Object.keys(normalized.value).length) {
      return res.status(400).json({
        success: false,
        message: "Provide at least one credential field to update.",
      });
    }

    const existing = await TalentCredential.findOne({
      _id: req.params.id,
      talent: req.user._id,
    }).lean();

    if (!existing) {
      return res.status(404).json({
        success: false,
        message: "Credential not found.",
      });
    }

    const issueDate = Object.prototype.hasOwnProperty.call(
      normalized.value,
      "issueDate"
    )
      ? normalized.value.issueDate
      : existing.issueDate;

    const expiryDate = Object.prototype.hasOwnProperty.call(
      normalized.value,
      "expiryDate"
    )
      ? normalized.value.expiryDate
      : existing.expiryDate;

    if (!validDateOrder(issueDate, expiryDate)) {
      return res.status(400).json({
        success: false,
        message: "The expiry date cannot be earlier than the issue date.",
      });
    }

    const credential = await editSharedPortfolio(req.user._id, session => TalentCredential.findOneAndUpdate(
      {
        _id: req.params.id,
        talent: req.user._id,
      },
      {
        $set: normalized.value,
      },
      {
        new: true,
        runValidators: true,
      }
    )
      .select(
        "_id type title issuingOrganization description issueDate expiryDate credentialId verificationUrl status createdAt updatedAt"
      )
      .session(session).lean());

    if (!credential) {
      return res.status(404).json({
        success: false,
        message: "Credential not found.",
      });
    }

    return res.json({
      success: true,
      message: "Credential updated.",
      credential,
    });
  } catch (error) {
    next(error);
  }
};

// --------------------------------------------------
// DELETE TALENT CREDENTIAL
// --------------------------------------------------

export const deletePortfolioCredential = async (req, res, next) => {
  try {
    if (!await getPaidEligibility(req.user._id)) {
      return paidAccessRequired(res);
    }

    if (!validId(req.params.id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid credential reference.",
      });
    }

    const credential = await editSharedPortfolio(req.user._id, session => TalentCredential.findOneAndDelete({
      _id: req.params.id,
      talent: req.user._id,
    }).session(session));

    if (!credential) {
      return res.status(404).json({
        success: false,
        message: "Credential not found.",
      });
    }

    return res.json({
      success: true,
      message: "Credential deleted.",
    });
  } catch (error) {
    next(error);
  }
};
