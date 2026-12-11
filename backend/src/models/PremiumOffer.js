import mongoose from "mongoose";

const premiumOfferSchema = new mongoose.Schema({
  _id: { type: String, required: true }, // role:accountId
  expiresAt: Date,
  tracking: mongoose.Schema.Types.Mixed,
}, { versionKey: false });

// Expired offers are retained so the same account cannot start another countdown.
export default mongoose.model("PremiumOffer", premiumOfferSchema);
