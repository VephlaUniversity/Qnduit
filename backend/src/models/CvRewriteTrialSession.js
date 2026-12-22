import mongoose from "mongoose";

const { Schema } = mongoose;

const cvRewriteTrialSessionSchema = new Schema(
  {
    trial: {
      type: Schema.Types.ObjectId,
      ref: "CvRewriteTrial",
      required: true,
      index: true,
    },

    tokenHash: {
      type: String,
      required: true,
      match: /^[a-f\d]{64}$/i,
    },

    csrfTokenHash: {
      type: String,
      required: true,
      match: /^[a-f\d]{64}$/i,
    },

    expiresAt: {
      type: Date,
      required: true,
    },

    revokedAt: {
      type: Date,
      default: null,
    },

    lastSeenAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    timestamps: true,
    strict: "throw",
  }
);

cvRewriteTrialSessionSchema.index(
  { tokenHash: 1 },
  {
    unique: true,
    name: "unique_cv_trial_session_token",
  }
);

cvRewriteTrialSessionSchema.index(
  { expiresAt: 1 },
  { expireAfterSeconds: 0 }
);

export default mongoose.models.CvRewriteTrialSession ||
  mongoose.model(
    "CvRewriteTrialSession",
    cvRewriteTrialSessionSchema
  );