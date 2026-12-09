import mongoose from "mongoose";

const employerPaymentSchema = new mongoose.Schema(
  {
    employer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Employer",
      required: true,
      index: true,
    },

    provider: {
      type: String,
      enum: ["flutterwave", "bachs"],
      default: "flutterwave",
      required: true,
    },

    providerCheckoutId: {
      type: String,
      trim: true,
    },

    txRef: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },

    transactionId: {
      type: String,
      index: true,
      sparse: true,
    },

    flwRef: {
      type: String,
      index: true,
      sparse: true,
    },

    amount: {
      type: Number,
      required: true,
    },

    currency: {
      type: String,
      default: "USD",
      uppercase: true,
    },

    plan: {
      type: String,
      enum: ["bronze", "silver", "platinum"],
      required: true,
    },

    type: {
      type: String,
      enum: [
        "subscription",
        "subscription_renewal",
        "subscription_intro",
        "refund",
      ],
      required: true,
    },

    status: {
      type: String,
      enum: [
        "pending",
        "successful",
        "failed",
        "refunded",
      ],
      default: "pending",
    },

    paidAt: {
      type: Date,
    },

    failureReason: {
      type: String,
    },

    // Only explicit server-created checkouts receive an activation generation.
    activationGeneration: Number,
    activationOutcome: String,

    metadata: {
      type: mongoose.Schema.Types.Mixed,
    },
  },
  {
    timestamps: true,
  }
);

export default mongoose.model(
  "EmployerPayment",
  employerPaymentSchema
);
