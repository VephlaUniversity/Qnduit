import mongoose from "mongoose";

const { Schema } = mongoose;

const cvRewriteTrialAttemptSchema = new Schema(
  {
    trial: {
      type: Schema.Types.ObjectId,
      ref: "CvRewriteTrial",
      required: true,
    },

    attemptNumber: {
      type: Number,
      required: true,
      min: 1,
      max: 2,
      validate: {
        validator: Number.isInteger,
        message: "Invalid trial attempt number.",
      },
    },

    idempotencyKeyHash: {
      type: String,
      required: true,
      match: /^[a-f\d]{64}$/i,
    },

    requestHash: {
      type: String,
      required: true,
      match: /^[a-f\d]{64}$/i,
    },

    status: {
      type: String,
      enum: [
        "processing",
        "succeeded",
        "failed",
        "interrupted",
      ],
      default: "processing",
      required: true,
    },

    rewriteId: {
      type: Schema.Types.ObjectId,
      ref: "AnonymousCvRewrite",
      default: null,
    },

    providerStartedAt: {
      type: Date,
      default: null,
    },

    completedAt: {
      type: Date,
      default: null,
    },

    failureCode: {
      type: String,
      maxlength: 100,
      default: null,
    },
  },
  {
    timestamps: true,
    strict: "throw",
  }
);

cvRewriteTrialAttemptSchema.index(
  {
    trial: 1,
    idempotencyKeyHash: 1,
  },
  {
    unique: true,
    name: "unique_cv_trial_idempotency",
  }
);

cvRewriteTrialAttemptSchema.index(
  {
    trial: 1,
    attemptNumber: 1,
  },
  {
    unique: true,
    name: "unique_cv_trial_attempt_number",
  }
);

cvRewriteTrialAttemptSchema.index({
  trial: 1,
  createdAt: -1,
});

export default mongoose.models.CvRewriteTrialAttempt ||
  mongoose.model(
    "CvRewriteTrialAttempt",
    cvRewriteTrialAttemptSchema
  );