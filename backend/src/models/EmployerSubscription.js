import mongoose from "mongoose";

const employerSubscriptionSchema = new mongoose.Schema(
  {
    employer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Employer",
      required: true,
      unique: true,
      index: true,
    },

    provider: {
      type: String,
      enum: ["flutterwave", "bachs", "no_charge"],
      default: "flutterwave",
      required: true,
    },

    providerCustomerId: {
      type: String,
      trim: true,
    },

    providerSubscriptionId: {
      type: String,
      trim: true,
    },

    providerProductId: {
      type: String,
      trim: true,
    },

    providerStatus: {
      type: String,
      trim: true,
    },

    providerEventCreatedAt: {
      type: Date,
    },

    providerEventId: {
      type: String,
    },

    grantAttemptId: String,
    introExpiresAt: Date,
    introOfferRef: { type: String, select: false },
    graceEndsAt: Date,

    plan: {
      type: String,
      enum: ["bronze", "silver", "platinum"],
      required: true,
    },

    status: {
      type: String,
      enum: [
        "pending",
        "active",
        "past_due",
        "canceled",
        "expired",
      ],
      default: "pending",
    },

    currentPeriodStart: {
      type: Date,
    },

    currentPeriodEnd: {
      type: Date,
    },

    cancelAtPeriodEnd: {
      type: Boolean,
      default: false,
    },

    canceledAt: {
      type: Date,
    },

    endedAt: {
      type: Date,
    },

    // Funded plan above stays immutable during access-only downgrades.
    accessPlan: { type: String, enum: ["bronze", "silver"] },
    accessPlanHistory: String,
    accessPlanGeneration: Number,

    lastTransactionId: {
      type: String,
      index: true,
      sparse: true,
    },

    lastTxRef: {
      type: String,
      index: true,
      sparse: true,
    },
  },
  {
    timestamps: true,
  }
);

export default mongoose.model(
  "EmployerSubscription",
  employerSubscriptionSchema
);
