import mongoose from "mongoose";

const subscriptionSchema = new mongoose.Schema(
  {
    talent: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Talent",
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

    flutterwavePlanId: {
      type: String,
      required() { return this.provider === "flutterwave" && !this.introExpiresAt && !this.introOfferRef; },
      index: true,
    },

    flutterwaveCustomerEmail: {
      type: String,
      required() { return this.provider === "flutterwave"; },
      lowercase: true,
      trim: true,
    },

    grantAttemptId: String,
    introExpiresAt: Date,
    introOfferRef: { type: String, select: false },
    graceEndsAt: Date,

    plan: {
      type: String,
      enum: ["public"],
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

    paymentPlanId: {
      type: Number,
      index: true,
    },
  },
  {
    timestamps: true,
  }
);

export default mongoose.model(
  "TalentSubscription",
  subscriptionSchema
);
