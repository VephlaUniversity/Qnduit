
import mongoose from "mongoose";

const { Schema } = mongoose;

const cvRewriteTrialRateLimitSchema = new Schema(
  {
    scope: {
      type: String,
      required: true,
      maxlength: 60,
    },

    keyHash: {
      type: String,
      required: true,
      match: /^[a-f\d]{64}$/i,
    },

    windowStart: {
      type: Date,
      required: true,
    },

    count: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },

    expiresAt: {
      type: Date,
      required: true,
    },
  },
  {
    versionKey: false,
    timestamps: false,
    strict: "throw",
  }
);

cvRewriteTrialRateLimitSchema.index(
  {
    scope: 1,
    keyHash: 1,
    windowStart: 1,
  },
  {
    unique: true,
    name: "unique_cv_trial_rate_limit_window",
  }
);

cvRewriteTrialRateLimitSchema.index(
  { expiresAt: 1 },
  {
    expireAfterSeconds: 0,
    name: "ttl_cv_trial_rate_limits",
  }
);

export default mongoose.models.CvRewriteTrialRateLimit ||
  mongoose.model(
    "CvRewriteTrialRateLimit",
    cvRewriteTrialRateLimitSchema
  );
