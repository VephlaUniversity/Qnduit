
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

const validProjects = projects => {
  if (!Array.isArray(projects) || projects.length > 20) return false;

  const seen = new Set();

  for (const project of projects) {
    const valid =
      project.source === "talent"
        ? ["subdocumentId", "portfolioItemId"].includes(project.identityType)
        : project.source === "resume" &&
          project.identityType === "subdocumentId";

    if (!valid) return false;

    const key = JSON.stringify([
      project.source,
      project.identityType,
      project.projectId,
    ]);

    if (seen.has(key)) return false;
    seen.add(key);
  }

  return true;
};

const talentPortfolioDisplaySchema = new mongoose.Schema(
  {
    talent: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Talent",
      required: true,
      unique: true,
    },

    selectedProjects: {
      type: [projectReferenceSchema],
      default: [],
      validate: {
        validator: validProjects,
        message: "Invalid or duplicate main portfolio project selections.",
      },
    },
  },
  { timestamps: true }
);

export default mongoose.models.TalentPortfolioDisplay ||
  mongoose.model("TalentPortfolioDisplay", talentPortfolioDisplaySchema);
