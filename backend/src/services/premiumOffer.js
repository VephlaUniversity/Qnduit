import PremiumOffer from "../models/PremiumOffer.js";

export const OFFER_DURATION_MS = 48 * 60 * 60 * 1000;
const features = new Set([
  "profile_views", "jobs", "application_tracking", "messaging",
  "portfolio_themes", "extra_projects", "cv_rewrite",
]);

export function isOfferEvent({ feature, action } = {}) {
  return features.has(feature) && (action === "view" || action === "click");
}

export function offerStatus(offer, now = new Date()) {
  const expiresAt = offer?.expiresAt ?? null;
  return {
    expiresAt,
    serverNow: now,
    status: !expiresAt ? "not_started" : expiresAt <= now ? "expired" : "active",
  };
}

export async function readPremiumOffer(accountKey, session = null) {
  const offer = await PremiumOffer.findById(accountKey, { expiresAt: 1 }).session(session).lean();
  return offerStatus(offer);
}

export async function trackPremiumOffer(accountKey, { feature, action }) {
  const counter = `tracking.${feature}.${action === "click" ? "clicks" : "views"}`;
  const changes = { [counter]: { $add: [{ $ifNull: [`$${counter}`, 0] }, 1] } };
  if (action === "click") {
    changes.expiresAt = { $ifNull: ["$expiresAt", { $add: ["$$NOW", OFFER_DURATION_MS] }] };
  }
  const filter = { _id: accountKey };
  const update = [{ $set: changes }];
  const options = { new: true, projection: { expiresAt: 1 }, upsert: true };
  let offer;
  try {
    offer = await PremiumOffer.findOneAndUpdate(filter, update, options).lean();
  } catch (error) {
    if (error.code !== 11000) throw error;
    // A concurrent first view or click may have inserted this account already.
    offer = await PremiumOffer.findOneAndUpdate(filter, update, { ...options, upsert: false }).lean();
  }
  return offerStatus(offer);
}
