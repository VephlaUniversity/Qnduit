
import mongoose from "mongoose";

const talentCredentialSchema = new mongoose.Schema(
  {
    talent: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Talent",
      required: true,
      index: true,
    },

    type: {
      type: String,
      enum: ["certification", "award", "achievement"],
      required: true,
    },

    title: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 150,
    },

    issuingOrganization: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 150,
    },

    description: {
      type: String,
      trim: true,
      maxlength: 1500,
      default: "",
    },

    issueDate: {
      type: Date,
      default: null,
    },

    expiryDate: {
      type: Date,
      default: null,
    },

    credentialId: {
      type: String,
      trim: true,
      maxlength: 150,
      default: "",
    },

    verificationUrl: {
      type: String,
      trim: true,
      maxlength: 2048,
      default: "",
    },

    status: {
      type: String,
      enum: ["draft", "published"],
      default: "draft",
      index: true,
    },
  },
  { timestamps: true }
);

talentCredentialSchema.index({
  talent: 1,
  status: 1,
  createdAt: -1,
});

export default mongoose.models.TalentCredential ||
  mongoose.model("TalentCredential", talentCredentialSchema);
