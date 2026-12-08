import Talent from "../../../models/Talent.js";
import { resolveSubscriptionStatus } from "../../../services/subscriptionStatus.js";
import { hasPortfolioAppearanceAccess } from "../../../utils/portfolioAppearance.js";
import { publicImageUrl } from "../../../utils/publicTalentProfile.js";
import { ownedPortfolioCover, PORTFOLIO_COVER_FOLDER, PORTFOLIO_SOCIAL_IMAGE_FOLDER } from "../../../config/portfolioCover.js";
import { coverFailure, processPortfolioCover, portfolioCoverStorage, createPortfolioImageStorage } from "../../../services/portfolioCover.js";

export function createPortfolioCoverHandlers({ model = Talent, subscription = resolveSubscriptionStatus,
  process = processPortfolioCover, storage = portfolioCoverStorage, social = false } = {}) {
  const field = social ? "socialImage" : "cover";
  const versionField = `${field}Version`;
  const assetPath = `portfolioAppearance.${field}`;
  const versionPath = `portfolioAppearance.${versionField}`;
  const fields = `${assetPath} ${versionPath}`;
  const label = social ? "social image" : "cover";
  const folder = social ? PORTFOLIO_SOCIAL_IMAGE_FOLDER : PORTFOLIO_COVER_FOLDER;
  const owns = (asset, owner) => ownedPortfolioCover(asset, owner, folder);
  const getAsset = record => record?.portfolioAppearance?.[field];
  const versionOf = talent => talent?.portfolioAppearance?.[versionField] ?? 0;
  const matches = (record, asset, version) => versionOf(record) === version + 1
    && (asset ? getAsset(record)?.public_id === asset.public_id
      && getAsset(record).url === asset.url : !getAsset(record));
  const coverDto = (record, owner) => {
    const cover = getAsset(record);
    return owns(cover, owner) && publicImageUrl(cover?.url)
      ? { url: cover.url, width: cover.width, height: cover.height } : null;
  };

  async function requirePaidCoverOwner(req, res, next) {
    res.set("Cache-Control", "private, no-store");
    try {
      if (!req.user) return res.status(401).json({ success: false, message: "Sign in to continue." });
      if (req.user.role !== "talent") return res.status(403).json({ success: false, message: "Talent account required." });
      const status = await subscription({ accountId: req.user._id, role: "talent" });
      if (!hasPortfolioAppearanceAccess(status)) throw coverFailure(`An active Public Listing subscription is required to change the ${label}.`, 403);
      const header = req.get("If-Match");
      if (!/^"(?:0|[1-9][0-9]{0,8})"$/.test(header || "")) throw coverFailure(`Reload your saved appearance before changing the ${label}.`, 428);
      const talent = await model.findById(req.user._id).select(fields).lean();
      if (!talent) throw coverFailure("Talent not found.", 404);
      if (versionOf(talent) !== Number(header.slice(1, -1))) throw coverFailure(`Your ${label} changed in another session. Reload before changing it.`, 409);
      req.portfolioImage = { previous: talent, version: versionOf(talent) };
      next();
    } catch (error) { next(error); }
  }
  async function change(req, res, next, removing) {
    let asset, allocated, attempted = false, confirmed = false;
    const imageStorage = storage;
    try {
      if (Object.keys(req.body || {}).length || !removing && !req.file) throw coverFailure(`Choose one image, or remove the saved ${label}.`);
      const { previous, version } = req.portfolioImage;
      if (!removing) {
        const processed = await process(req.file);
        try { asset = await imageStorage.upload(processed, req.user._id, value => { allocated = value; }); }
        catch (error) { throw coverFailure(`We couldn't upload the ${label}. Your saved ${label} is unchanged.`, error.statusCode === 503 ? 503 : 502); }
        if (!owns(asset, req.user._id) || !publicImageUrl(asset?.url)
          || asset.public_id !== allocated?.public_id) throw coverFailure(`The ${label} upload could not be verified. Your saved ${label} is unchanged.`, 502);
      }
      // A subscription can expire during image processing/provider work.
      if (!hasPortfolioAppearanceAccess(await subscription({ accountId: req.user._id, role: "talent" })))
        throw coverFailure(`Paid access has ended. Your saved ${label} is unchanged.`, 403);
      const filter = { _id: req.user._id, ...(version === 0
        ? { $or: [{ [versionPath]: 0 }, { [versionPath]: { $exists: false } }] }
        : { [versionPath]: version }) };
      const update = { $inc: { [versionPath]: 1 }, ...(removing
        ? { $unset: { [assetPath]: "" } } : { $set: { [assetPath]: asset } }) };
      let record;
      attempted = true;
      try {
        record = await model.findOneAndUpdate(filter, update,
          { new: true, runValidators: true, timestamps: false, writeConcern: { w: "majority" } }).select(fields).lean();
        if (!record) throw Object.assign(coverFailure(`Your ${label} changed in another session. Reload before changing it.`, 409), { definiteCoverFailure: true });
      } catch (error) {
        if (error.definiteCoverFailure || ["ValidationError", "CastError", "StrictModeError"].includes(error.name)) {
          attempted = false; throw error;
        }
        // Never delete an asset that an in-flight write could still commit.
        try { record = await model.findById(req.user._id).select(fields).readConcern("majority").lean(); }
        catch { /* Unreadable outcomes remain pending. */ }
      }
      if (!matches(record, asset, version)) return res.status(503).json({ success: false, code: social ? "SOCIAL_IMAGE_SAVE_PENDING" : "COVER_SAVE_PENDING",
        message: `We couldn't confirm this ${label} change. Reload the saved ${label} before trying again.` });
      confirmed = true;
      if (owns(getAsset(previous), req.user._id)) {
        try { await imageStorage.cleanup(getAsset(previous)); }
        catch { console.warn("A retired portfolio cover could not be cleaned up."); }
      }
      return res.json({ success: true, [field]: coverDto(record, req.user._id), [versionField]: versionOf(record) });
    } catch (error) {
      if (!attempted && !confirmed && allocated) {
        try { await imageStorage.cleanup(allocated); }
        catch { console.warn("An unused portfolio cover could not be cleaned up."); }
      }
      next(error);
    }
  }
  return { requirePaidCoverOwner, putPortfolioCover: (req, res, next) => change(req, res, next, false),
    deletePortfolioCover: (req, res, next) => change(req, res, next, true) };
}
export const { requirePaidCoverOwner, putPortfolioCover, deletePortfolioCover } = createPortfolioCoverHandlers();

export const {
  requirePaidCoverOwner: requirePaidSocialImageOwner,
  putPortfolioCover: putPortfolioSocialImage,
  deletePortfolioCover: deletePortfolioSocialImage,
} = createPortfolioCoverHandlers({
  social: true,
  storage: createPortfolioImageStorage(PORTFOLIO_SOCIAL_IMAGE_FOLDER),
});
