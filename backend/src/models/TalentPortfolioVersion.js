
import mongoose from "mongoose";

const projectReferenceSchema = new mongoose.Schema(
  {
    source: {
      type: String,
      enum: ["talent", "resume"],
      required: true,
    },
    identityType: {
      type: String,
      enum: ["subdocumentId", "portfolioItemId"],
      required: true,
    },
    projectId: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },
  },
  { _id: false }
);

const skillReferenceSchema = new mongoose.Schema(
  {
    source: {
      type: String,
      enum: ["resumeSkill", "talentTag"],
      required: true,
    },
    identityType: {
      type: String,
      enum: ["subdocumentId", "value"],
      required: true,
    },
    projectId: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
    },
  },
  { _id: false }
);

const experienceReferenceSchema = new mongoose.Schema(
  {
    source: {
      type: String,
      enum: ["talent", "resume"],
      required: true,
    },
    identityType: {
      type: String,
      enum: ["subdocumentId"],
      required: true,
    },
    projectId: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },
  },
  { _id: false }
);

const educationReferenceSchema = new mongoose.Schema(
  {
    source: {
      type: String,
      enum: ["resume"],
      required: true,
    },
    identityType: {
      type: String,
      enum: ["subdocumentId"],
      required: true,
    },
    projectId: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },
  },
  { _id: false }
);

const uniqueReferences = (items, limit) => {
  if (!Array.isArray(items) || items.length > limit) return false;

  const keys = items.map(item =>
    JSON.stringify([
      item.source,
      item.identityType,
      item.projectId,
    ])
  );

  return new Set(keys).size === keys.length;
};

const validProjectReferences = items =>
  uniqueReferences(items, 20) &&
  items.every(item =>
    item.source === "talent"
      ? ["subdocumentId", "portfolioItemId"].includes(item.identityType)
      : item.source === "resume" &&
        item.identityType === "subdocumentId"
  );

const validSkillReferences = items =>
  uniqueReferences(items, 60) &&
  items.every(item =>
    item.source === "resumeSkill"
      ? item.identityType === "subdocumentId"
      : item.source === "talentTag" &&
        item.identityType === "value"
  );

const validExperienceReferences = items =>
  uniqueReferences(items, 50) &&
  items.every(item =>
    ["talent", "resume"].includes(item.source) &&
    item.identityType === "subdocumentId"
  );

const validEducationReferences = items =>
  uniqueReferences(items, 50) &&
  items.every(item =>
    item.source === "resume" &&
    item.identityType === "subdocumentId"
  );

const talentPortfolioVersionSchema = new mongoose.Schema(
  {
    talent: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Talent",
      required: true,
    },

    title: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 100,
    },

    slug: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      minlength: 2,
      maxlength: 64,
      match: /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    },

    targetRole: {
      type: String,
      trim: true,
      maxlength: 100,
      default: "",
    },

    introduction: {
      type: String,
      trim: true,
      maxlength: 5000,
      default: "",
    },

    selectedProjects: {
      type: [projectReferenceSchema],
      default: [],
      validate: {
        validator: validProjectReferences,
        message: "Invalid or duplicate project selections.",
      },
    },

    selectedSkills: {
      type: [skillReferenceSchema],
      default: [],
      validate: {
        validator: validSkillReferences,
        message: "Invalid or duplicate skill selections.",
      },
    },

    selectedExperience: {
      type: [experienceReferenceSchema],
      default: [],
      validate: {
        validator: validExperienceReferences,
        message: "Invalid or duplicate experience selections.",
      },
    },

    selectedEducation: {
      type: [educationReferenceSchema],
      default: [],
      validate: {
        validator: validEducationReferences,
        message: "Invalid or duplicate education selections.",
      },
    },

    status: {
      type: String,
      enum: ["draft", "published"],
      default: "draft",
      index: true,
    },

    unlistedRevision: { type: String, select: false },
    unlistedLink: {
      type: new mongoose.Schema({
        hash: { type: String, required: true },
        ownerRevision: { type: String, required: true },
        versionRevision: { type: String, default: null },
        expiresAt: { type: Date, required: true },
      }, { _id: false }),
      default: undefined,
      select: false,
    },
    publishedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

talentPortfolioVersionSchema.index(
  { talent: 1, slug: 1 },
  {
    unique: true,
    name: "talent_portfolio_version_slug_unique",
  }
);

talentPortfolioVersionSchema.index(
  { talent: 1, updatedAt: -1 },
  {
    name: "talent_portfolio_versions_owner_updated",
  }
);

talentPortfolioVersionSchema.index({ "unlistedLink.hash": 1 }, { sparse: true });

export default mongoose.models.TalentPortfolioVersion ||
  mongoose.model("TalentPortfolioVersion", talentPortfolioVersionSchema);
