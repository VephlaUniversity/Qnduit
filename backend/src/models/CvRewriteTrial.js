import mongoose from "mongoose";

const { Schema } = mongoose;

const cvRewriteTrialSchema = new Schema(
  {
    campaign: {
      type: String,
      required: true,
      trim: true,
      maxlength: 80,
      immutable: true,
    },

    deviceHash: {
      type: String,
      required: true,
      match: /^[a-f\d]{64}$/i,
    },

    usedCount: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
      max: 2,
      validate: {
        validator: Number.isInteger,
        message: "Trial usage must be a whole number.",
      },
    },

    blockedAt: {
      type: Date,
      default: null,
    },

    blockReason: {
      type: String,
      maxlength: 100,
      default: null,
    },

    firstSeenAt: {
      type: Date,
      default: Date.now,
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

cvRewriteTrialSchema.index(
  {
    campaign: 1,
    deviceHash: 1,
  },
  {
    unique: true,
    name: "unique_cv_trial_device",
  }
);

cvRewriteTrialSchema.index({
  campaign: 1,
  blockedAt: 1,
});

export default mongoose.models.CvRewriteTrial ||
  mongoose.model("CvRewriteTrial", cvRewriteTrialSchema);