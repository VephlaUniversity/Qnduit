
import mongoose from "mongoose";

import Talent from "../models/Talent.js";
import Resume from "../models/Resume.js";
import TalentPortfolioVersion from "../models/TalentPortfolioVersion.js";
import TalentPortfolioDisplay from "../models/TalentPortfolioDisplay.js";

import { resolveSubscriptionStatus } from "../services/subscriptionStatus.js";
import { findPublishedPortfolio } from "../services/publicTalentAccess.js";

import {
  MAX_VERSION_PROJECTS,
  buildPortfolioProjectCatalog,
  normalizePortfolioVersionInput,
  portfolioVersionSlug,
  resolvePortfolioVersionContent,
  validatePortfolioVersionSelections,
} from "../utils/talentPortfolioVersions.js";

import {
  resolvePortfolioBackground,
  resolvePortfolioColors,
  resolvePortfolioFont,
  resolvePortfolioTheme,
} from "../utils/portfolioAppearance.js";

import {
  publicAnalyticsPolicy,
  analyticsProjectKey,
} from "../utils/portfolioAnalytics.js";

import {
  PUBLIC_TALENT_FIELDS,
  PUBLIC_RESUME_FIELDS,
  publicTalentProfileDto,
  resolvePortfolioCover,
} from "../utils/publicTalentProfile.js";

import TalentTestimonial from "../models/TalentTestimonial.js";
import TalentCredential from "../models/TalentCredential.js";

const validId = value =>
  typeof value === "string" && /^[a-f\d]{24}$/i.test(value);

const paidAccessRequired = res => res.status(403).json({
  success: false,
  code: "PAID_SUBSCRIPTION_REQUIRED",
  message: "An active paid Talent subscription is required for targeted portfolio versions.",
});

const getPaidEligibility = async accountId => {
  const status = await resolveSubscriptionStatus({
    accountId,
    role: "talent",
  });

  return status.eligibility?.talentPublicProfile === true;
};

const requirePaidAccess = async (req, res) => {
  if (!await getPaidEligibility(req.user._id)) {
    paidAccessRequired(res);
    return false;
  }

  return true;
};

const slugConflict = error =>
  error?.code === 11000 &&
  (
    error.keyPattern?.slug === 1 ||
    error.keyPattern?.talent === 1 ||
    error.message?.includes("talent_portfolio_version_slug_unique")
  );

const versionNotFound = res => res.status(404).json({
  success: false,
  message: "Portfolio version not found.",
});

const serializeVersion = (version, username) => {
  const row = typeof version.toObject === "function"
    ? version.toObject()
    : version;

  return {
    id: String(row._id),
    title: row.title,
    slug: row.slug,
    targetRole: row.targetRole || "",
    introduction: row.introduction || "",
    selectedProjects: row.selectedProjects || [],
    selectedSkills: row.selectedSkills || [],
    selectedExperience: row.selectedExperience || [],
    selectedEducation: row.selectedEducation || [],
    status: row.status,
    publishedAt: row.publishedAt || null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    sharePath: row.status === "published" && username
        ? `/${encodeURIComponent(username)}/${encodeURIComponent(row.slug)}`
        : null,
  };
};

// Load current project records without modifying either collection.
const loadOwnerProjectState = async ownerId => {
  const talent = await Talent.collection.findOne(
    { _id: ownerId },
    {
        projection: {
        username: 1,
        portfolio: 1,
        tags: 1,
        experience: 1,
        },
    }
    );

  if (!talent) {
    throw Object.assign(new Error("Talent account not found."), {
      statusCode: 404,
    });
  }

  const resumeCount = await Resume.collection.countDocuments(
    { talent: ownerId },
    { limit: 2 }
  );

  if (resumeCount > 1) {
    throw Object.assign(
      new Error("Multiple Resume records need review. Your project selections have not been changed."),
      { statusCode: 409 }
    );
  }

  const resume = resumeCount === 1
    ? await Resume.collection.findOne({ talent: ownerId })
    : null;

  const catalog = buildPortfolioProjectCatalog(talent, resume, ownerId);

  return { talent, resume, catalog };
};

// --------------------------------------------------
// GET TALENT PORTFOLIO VERSIONS
// --------------------------------------------------

export const getTalentPortfolioVersions = async (req, res, next) => {
  try {
    if (!await requirePaidAccess(req, res)) return;

    const talent = await Talent.collection.findOne(
      { _id: req.user._id },
      { projection: { username: 1 } }
    );

    if (!talent) {
      return res.status(404).json({
        success: false,
        message: "Talent account not found.",
      });
    }

    const versions = await TalentPortfolioVersion.find({
      talent: req.user._id,
    })
      .sort({ updatedAt: -1, _id: -1 })
      .lean();

    res.set("Cache-Control", "private, no-store");

    return res.json({
      success: true,
      versions: versions.map(version =>
        serializeVersion(version, talent.username)
      ),
    });
  } catch (error) {
    next(error);
  }
};

// --------------------------------------------------
// GET EXISTING PROJECTS AVAILABLE FOR SELECTION
// --------------------------------------------------

export const getPortfolioVersionProjects = async (req, res, next) => {
  try {
    if (!await requirePaidAccess(req, res)) return;

    const { catalog } = await loadOwnerProjectState(req.user._id);

    res.set("Cache-Control", "private, no-store");

    return res.json({
      success: true,
      projects: catalog.projects,
      skills: catalog.skills,
      experience: catalog.experience,
      education: catalog.education,
      unavailable: catalog.unavailable,
      limits: {
        projects: 20,
        skills: 60,
        experience: 50,
        education: 50,
      },
    });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({
        success: false,
        message: error.message,
      });
    }

    next(error);
  }
};

// --------------------------------------------------
// CREATE A PORTFOLIO VERSION
// --------------------------------------------------

export const createTalentPortfolioVersion = async (req, res, next) => {
  try {
    if (!await requirePaidAccess(req, res)) return;

    const normalized = normalizePortfolioVersionInput(req.body);

    if (normalized.error) {
      return res.status(400).json({
        success: false,
        message: normalized.error,
      });
    }

    const value = normalized.value;

    // Generate the initial slug from the title unless the owner supplied one.
    const slug = value.slug || portfolioVersionSlug(value.title);

    if (!slug || slug.length < 2) {
      return res.status(400).json({
        success: false,
        message: "The title cannot produce a valid URL slug. Enter a different title or supply a slug.",
      });
    }

    const { talent, catalog } = await loadOwnerProjectState(req.user._id);

    const selectionError = validatePortfolioVersionSelections(
        value,
        catalog
    );

    if (selectionError) {
      return res.status(409).json({
        success: false,
        code: "PORTFOLIO_PROJECT_SELECTION_STALE",
        message: selectionError,
      });
    }

    const version = await TalentPortfolioVersion.create({
        talent: req.user._id,
        title: value.title,
        slug,
        targetRole: value.targetRole || "",
        introduction: value.introduction || "",
        selectedProjects: value.selectedProjects || [],
        selectedSkills: value.selectedSkills || [],
        selectedExperience: value.selectedExperience || [],
        selectedEducation: value.selectedEducation || [],
        status: "draft",
    });

    return res.status(201).json({
      success: true,
      message: "Portfolio version created.",
      version: serializeVersion(version, talent.username),
    });
  } catch (error) {
    if (slugConflict(error)) {
      return res.status(409).json({
        success: false,
        code: "PORTFOLIO_VERSION_SLUG_TAKEN",
        message: "You already have a portfolio version with this URL slug. Choose another slug.",
      });
    }

    next(error);
  }
};

// --------------------------------------------------
// UPDATE A PORTFOLIO VERSION
// --------------------------------------------------

export const updateTalentPortfolioVersion = async (req, res, next) => {
  try {
    if (!await requirePaidAccess(req, res)) return;

    const { id } = req.params;

    if (!validId(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid portfolio version reference.",
      });
    }

    const normalized = normalizePortfolioVersionInput(req.body, {
      partial: true,
    });

    if (normalized.error) {
      return res.status(400).json({
        success: false,
        message: normalized.error,
      });
    }

    const version = await TalentPortfolioVersion.findOne({
      _id: new mongoose.Types.ObjectId(id),
      talent: req.user._id,
    });

    if (!version) return versionNotFound(res);

    const value = normalized.value;

    // Validate new selections against the owner's current saved projects.
    // Unchanged selections do not need to be resubmitted.
    const selectionFields = [
    "selectedProjects",
    "selectedSkills",
    "selectedExperience",
    "selectedEducation",
    ];

    const hasSelectionUpdate = selectionFields.some(
    field => value[field] !== undefined
    );

    if (hasSelectionUpdate) {
        const { catalog } = await loadOwnerProjectState(req.user._id);

        const selectionError = validatePortfolioVersionSelections(
            {
            ...version.toObject(),
            ...value,
            },
            catalog
        );

        if (selectionError) {
            return res.status(409).json({
            success: false,
            code: "PORTFOLIO_PROJECT_SELECTION_STALE",
            message: selectionError,
            });
        }
    }

    version.set(value);
    await version.save();

    const talent = await Talent.collection.findOne(
      { _id: req.user._id },
      { projection: { username: 1 } }
    );

    return res.json({
      success: true,
      message: "Portfolio version updated.",
      version: serializeVersion(version, talent?.username),
    });
  } catch (error) {
    if (slugConflict(error)) {
      return res.status(409).json({
        success: false,
        code: "PORTFOLIO_VERSION_SLUG_TAKEN",
        message: "You already have a portfolio version with this URL slug. Choose another slug.",
      });
    }

    next(error);
  }
};

// --------------------------------------------------
// PUBLISH A PORTFOLIO VERSION
// --------------------------------------------------

export const publishTalentPortfolioVersion = async (req, res, next) => {
  try {
    if (!await requirePaidAccess(req, res)) return;

    const { id } = req.params;

    if (!validId(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid portfolio version reference.",
      });
    }

    const version = await TalentPortfolioVersion.findOne({
      _id: new mongoose.Types.ObjectId(id),
      talent: req.user._id,
    });

    if (!version) return versionNotFound(res);

    if (
      !version.targetRole ||
      version.targetRole.trim().length < 2
    ) {
      return res.status(400).json({
        success: false,
        message: "Add a target role before publishing this version.",
      });
    }

    if (
      !version.introduction ||
      version.introduction.trim().length < 20
    ) {
      return res.status(400).json({
        success: false,
        message: "Your introduction must contain at least 20 characters before publishing.",
      });
    }

    if (
      !version.selectedProjects?.length ||
      version.selectedProjects.length > MAX_VERSION_PROJECTS
    ) {
      return res.status(400).json({
        success: false,
        message: "Select at least one project before publishing.",
      });
    }

    const { talent, catalog } = await loadOwnerProjectState(req.user._id);

    const selectionError = validatePortfolioVersionSelections(
        version.toObject(),
        catalog
    );

    if (selectionError) {
      return res.status(409).json({
        success: false,
        code: "PORTFOLIO_PROJECT_SELECTION_STALE",
        message: selectionError,
      });
    }

    // Targeted versions are extensions of an existing published public
    // portfolio, not a way to bypass the owner's publication settings.
    const publishedPortfolio = talent.username
      ? await findPublishedPortfolio(talent.username, "_id username")
      : null;

    if (!publishedPortfolio) {
      return res.status(409).json({
        success: false,
        code: "PUBLIC_PORTFOLIO_REQUIRED",
        message: "Publish your main public portfolio before publishing a targeted version.",
      });
    }

    version.status = "published";
    version.publishedAt = version.publishedAt || new Date();

    await version.save();

    return res.json({
      success: true,
      message: "Portfolio version published.",
      version: serializeVersion(version, talent.username),
    });
  } catch (error) {
    next(error);
  }
};

// --------------------------------------------------
// UNPUBLISH A PORTFOLIO VERSION
// --------------------------------------------------

export const unpublishTalentPortfolioVersion = async (req, res, next) => {
  try {
    if (!await requirePaidAccess(req, res)) return;

    const { id } = req.params;

    if (!validId(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid portfolio version reference.",
      });
    }

    const version = await TalentPortfolioVersion.findOne({
      _id: new mongoose.Types.ObjectId(id),
      talent: req.user._id,
    });

    if (!version) return versionNotFound(res);

    version.status = "draft";
    version.publishedAt = null;

    await version.save();

    const talent = await Talent.collection.findOne(
      { _id: req.user._id },
      { projection: { username: 1 } }
    );

    return res.json({
      success: true,
      message: "Portfolio version unpublished.",
      version: serializeVersion(version, talent?.username),
    });
  } catch (error) {
    next(error);
  }
};

// --------------------------------------------------
// DELETE A PORTFOLIO VERSION
// --------------------------------------------------

export const deleteTalentPortfolioVersion = async (req, res, next) => {
  try {
    if (!await requirePaidAccess(req, res)) return;

    const { id } = req.params;

    if (!validId(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid portfolio version reference.",
      });
    }

    const deleted = await TalentPortfolioVersion.findOneAndDelete({
      _id: new mongoose.Types.ObjectId(id),
      talent: req.user._id,
    });

    if (!deleted) return versionNotFound(res);

    return res.json({
      success: true,
      message: "Portfolio version deleted.",
    });
  } catch (error) {
    next(error);
  }
};

// --------------------------------------------------
// GET PORTFOLIO VERSION
// --------------------------------------------------
export const getPublicTalentPortfolioVersion = async (req, res, next) => {
  res.set("Cache-Control", "private, no-store");

  try {
    const { username, slug } = req.params;

    if (
      typeof username !== "string" ||
      typeof slug !== "string" ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(slug)
    ) {
      return res.status(404).json({
        success: false,
        message: "Portfolio version not found.",
      });
    }

    const published = await findPublishedPortfolio(
      username,
      PUBLIC_TALENT_FIELDS
    );

    if (
      !published ||
      published.publication.subscriptionStatus?.eligibility
        ?.talentPublicProfile !== true
    ) {
      return res.status(404).json({
        success: false,
        message: "Portfolio version not found.",
      });
    }

    const { talent, publication } = published;

    const version = await TalentPortfolioVersion.findOne({
      talent: talent._id,
      slug: slug.toLowerCase(),
      status: "published",
    }).lean();

    if (!version) {
      return res.status(404).json({
        success: false,
        message: "Portfolio version not found.",
      });
    }

    const [resume, testimonials, credentials] = await Promise.all([
        Resume.findOne({
            talent: talent._id,
        })
            .select(PUBLIC_RESUME_FIELDS)
            .lean(),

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
    ]);

    // Resolve only the content explicitly selected for this version.
    // Empty selection arrays intentionally produce empty sections.
    const resolvedContent = resolvePortfolioVersionContent({
      talent,
      resume,
      ownerId: talent._id,
      selectedProjects: version.selectedProjects || [],
      selectedSkills: version.selectedSkills || [],
      selectedExperience: version.selectedExperience || [],
      selectedEducation: version.selectedEducation || [],
    });

    const subscriptionStatus = publication.subscriptionStatus;

    const publicTalent = publicTalentProfileDto(
      resolvedContent.talent,
      resolvedContent.resume,
      {
        subscriptionStatus,
        theme: resolvePortfolioTheme(
          talent.portfolioAppearance?.theme,
          subscriptionStatus
        ),
        colors: resolvePortfolioColors(
          talent.portfolioAppearance,
          subscriptionStatus
        ),
        font: resolvePortfolioFont(
          talent.portfolioAppearance,
          subscriptionStatus
        ),
        backgroundColor: resolvePortfolioBackground(
          talent.portfolioAppearance,
          subscriptionStatus
        ),
        cover: resolvePortfolioCover(
          talent.portfolioAppearance,
          subscriptionStatus,
          talent._id
        ),
        paidPortfolio: true,
        preserveProjectRows: true,
        testimonials,
        credentials,
        analyticsKey: analyticsProjectKey,

        projectKey: (source, row) =>
          resolvedContent.projectKeyByRow.get(row) ||
          `unavailable:${source}`,
      }
    );

    return res.status(200).json({
      success: true,
      talent: {
        ...publicTalent,
        portfolioVersion: {
          title: version.title,
          targetRole: version.targetRole,
          introduction: version.introduction,
          projectKeys: resolvedContent.projectKeys,
        },
        analyticsPolicy: publicAnalyticsPolicy(),
        requiresQnduitBranding:
          publication.publicPortfolio.requiresQnduitBranding,
        cvs: [],
      },
    });
  } catch (error) {
    next(error);
  }
};


// --------------------------------------------------
// GET MAIN PORTFOLIO PROJECT SELECTION
// --------------------------------------------------


// --------------------------------------------------
// GET MAIN PORTFOLIO PROJECT SELECTION
// --------------------------------------------------

export const getTalentPortfolioDisplay = async (req, res, next) => {
  try {
    if (!await requirePaidAccess(req, res)) return;

    const { catalog } = await loadOwnerProjectState(req.user._id);

    const display = await TalentPortfolioDisplay.findOne({
      talent: req.user._id,
    }).lean();

    // Existing profiles retain their original display until a selection
    // has actually been saved. The editor starts with all current projects
    // selected so the owner can immediately customise that display.
    const selectedProjects = display
      ? display.selectedProjects
      : catalog.projects.map(project => ({
          source: project.source,
          identityType: project.identityType,
          projectId: project.projectId,
        }));

    res.set("Cache-Control", "private, no-store");

    return res.json({
      success: true,
      configured: Boolean(display),
      selectedProjects,
      projects: catalog.projects,
      unavailableProjects: catalog.unavailableProjects,
    });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({
        success: false,
        message: error.message,
      });
    }

    next(error);
  }
};

// --------------------------------------------------
// SAVE MAIN PORTFOLIO PROJECT SELECTION
// --------------------------------------------------

export const updateTalentPortfolioDisplay = async (req, res, next) => {
  try {
    if (!await requirePaidAccess(req, res)) return;

    const normalized = normalizePortfolioVersionInput(
      req.body,
      { partial: true }
    );

    if (
      normalized.error ||
      Object.keys(normalized.value || {}).some(
        key => key !== "selectedProjects"
      ) ||
      !Object.hasOwn(normalized.value || {}, "selectedProjects")
    ) {
      return res.status(400).json({
        success: false,
        message: normalized.error || "Provide a valid main portfolio project selection.",
      });
    }

    const { catalog } = await loadOwnerProjectState(req.user._id);

    const selectionError = validatePortfolioVersionSelections(
      normalized.value,
      catalog
    );

    if (selectionError) {
      return res.status(409).json({
        success: false,
        code: "PORTFOLIO_PROJECT_SELECTION_STALE",
        message: selectionError,
      });
    }

    // Atomic upsert. The model's unique Talent index prevents multiple
    // display configurations for the same account.
    let display;

    try {
      display = await TalentPortfolioDisplay.findOneAndUpdate(
        { talent: req.user._id },
        {
          $set: {
            selectedProjects: normalized.value.selectedProjects,
          },
        },
        {
          new: true,
          upsert: true,
          runValidators: true,
          setDefaultsOnInsert: true,
        }
      );
    } catch (error) {
      // Handle concurrent first-time saves by updating the document
      // created by the competing request.
      if (error.code !== 11000) throw error;

      display = await TalentPortfolioDisplay.findOneAndUpdate(
        { talent: req.user._id },
        {
          $set: {
            selectedProjects: normalized.value.selectedProjects,
          },
        },
        {
          new: true,
          runValidators: true,
        }
      );

      if (!display) throw error;
    }

    return res.json({
      success: true,
      message: "Main portfolio project selection saved.",
      selectedProjects: display.selectedProjects,
      configured: true,
    });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({
        success: false,
        message: error.message,
      });
    }

    next(error);
  }
};



