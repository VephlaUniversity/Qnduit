
import mongoose from "mongoose";

import CvRewrite from "./CvRewrite.js";

const { Schema } = mongoose;

const cvContentSchema =
  CvRewrite.schema.path("content")?.schema;

if (!cvContentSchema) {
  throw new Error(
    "Unable to load the shared CV content schema."
  );
}

const sourceCvSchema = new Schema(
  {
    fileName: {
      type: String,
      required: true,
      maxlength: 200,
    },

    format: {
      type: String,
      enum: ["PDF", "DOCX"],
      required: true,
    },

    contentHash: {
      type: String,
      required: true,
      match: /^[a-f\d]{64}$/i,
    },
  },
  { _id: false, strict: "throw" }
);

const jobSchema = new Schema(
  {
    source: {
      type: String,
      enum: ["manual"],
      required: true,
      default: "manual",
    },

    title: {
      type: String,
      trim: true,
      maxlength: 300,
      default: "",
    },

    company: {
      type: String,
      trim: true,
      maxlength: 300,
      default: "",
    },

    description: {
      type: String,
      required: true,
      maxlength: 30000,
    },
  },
  { _id: false, strict: "throw" }
);

const evidenceSchema = new Schema(
  {
    path: {
      type: String,
      required: true,
      trim: true,
      maxlength: 500,
    },

    segmentIds: {
      type: [{
        type: String,
        required: true,
        match: /^S\d{4}$/,
      }],
      required: true,
      validate: {
        validator: value =>
          Array.isArray(value) &&
          value.length >= 1 &&
          value.length <= 20,
        message: "Invalid CV source evidence.",
      },
    },
  },
  { _id: false, strict: "throw" }
);

const generationSchema = new Schema(
  {
    provider: {
      type: String,
      enum: ["openai"],
      required: true,
    },

    model: {
      type: String,
      required: true,
      maxlength: 100,
    },

    promptVersion: {
      type: String,
      required: true,
      maxlength: 50,
    },

    completedAt: {
      type: Date,
      required: true,
    },
  },
  { _id: false, strict: "throw" }
);

const anonymousCvRewriteSchema = new Schema(
  {
    trial: {
      type: Schema.Types.ObjectId,
      ref: "CvRewriteTrial",
      required: true,
      index: true,
    },

    attempt: {
      type: Schema.Types.ObjectId,
      ref: "CvRewriteTrialAttempt",
      required: true,
    },

    campaign: {
      type: String,
      required: true,
      maxlength: 80,
      immutable: true,
    },

    sourceCv: {
      type: sourceCvSchema,
      required: true,
    },

    job: {
      type: jobSchema,
      required: true,
    },

    content: {
      type: cvContentSchema,
      required: true,
    },

    evidence: {
      type: [evidenceSchema],
      required: true,
      default: undefined,
    },

    warnings: {
      type: [{
        type: String,
        maxlength: 500,
      }],
      default: [],
    },

    generation: {
      type: generationSchema,
      required: true,
    },

    revision: {
      type: Number,
      default: 1,
        min: 1,
    },

    expiresAt: {
      type: Date,
      required: true,
    },
  },
  {
    timestamps: true,
    strict: "throw",
  }
);

anonymousCvRewriteSchema.index(
  { attempt: 1 },
  {
    unique: true,
    name: "unique_anonymous_cv_rewrite_attempt",
  }
);

anonymousCvRewriteSchema.index({
  trial: 1,
  createdAt: -1,
});

anonymousCvRewriteSchema.index(
  { expiresAt: 1 },
  {
    expireAfterSeconds: 0,
    name: "ttl_anonymous_cv_rewrites",
  }
);

export default mongoose.models.AnonymousCvRewrite ||
  mongoose.model(
    "AnonymousCvRewrite",
    anonymousCvRewriteSchema
  );
