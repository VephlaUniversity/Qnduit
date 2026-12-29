import mongoose from "mongoose";

const attempt = new mongoose.Schema({
  _id: String, // Flutterwave checkout reference.
  provider: { type: String, enum: ["flutterwave", "bachs"], default: "flutterwave" },
  providerCheckoutId: String,
  bachsTrialProductId: String,
  bachsIntroFeeProductId: String,
  bachsCheckoutEmail: String,
  checkoutQuote: new mongoose.Schema({ currency: String, baseMinor: Number, feeMinor: Number, totalMinor: Number }, { _id: false }),
  providerCustomerId: String,
  // Keep the unique customer claim on the original attempt.
  sharedCustomerId: String,
  agreement: { type: new mongoose.Schema({ customerId: String, paymentMethodId: String }, { _id: false }), select: false },
  role: { type: String, enum: ["talent", "employer"], required: true },
  account: { type: mongoose.Schema.Types.ObjectId, required: true },
  payment: { type: mongoose.Schema.Types.ObjectId, required: true },
  consent: {
    version: String,
    role: String,
    trialPlan: String,
    renewalPlan: String,
    acceptedAt: Date,
    currency: String,
    initialMinor: Number,
    renewalMinor: Number,
    introHours: Number,
    interval: String,
    summary: String,
    authorization: String,
  },
  status: { type: String, enum: ["initializing", "ready", "rejected", "unconfirmed", "redeemed", "reconciliation"], required: true },
  signup: Boolean,
  returnPaymentId: String,
  replacedBy: String,
  switchedTo: String,
  returnState: { type: String, enum: ["pending", "declined", "cancelled"] },
  checkoutUrl: { type: String, select: false },
  transactionId: String,
  outcome: String,
  redeemedAt: Date,
  renewal: new mongoose.Schema({
    dueAt: Date,
    pendingRef: String,
    reconcileAt: Date,
    stoppedAt: Date,
    consentRequiredAt: Date,
    generation: Number,
    retry: Boolean,
  }, { _id: false }),
}, { timestamps: true });

attempt.index({ provider: 1, providerCustomerId: 1 }, {
  unique: true, partialFilterExpression: { provider: "bachs", providerCustomerId: { $type: "string" } },
});
attempt.index({ role: 1, account: 1, status: 1 });
attempt.index({ status: 1, "renewal.dueAt": 1 });
attempt.index({ status: 1, "renewal.reconcileAt": 1 });
export const IntroOfferAttempt = mongoose.model("IntroOfferAttempt", attempt);

// One durable redemption per card across Talent and Employer. The built-in
// unique _id index enforces the claim even when two account locks differ.
export const IntroCardRedemption = mongoose.model("IntroCardRedemption", new mongoose.Schema({
  _id: String, // Keyed digest of the merchant's verified stable card identity.
  attempt: { type: String, required: true },
}, { timestamps: true }));
