import { findPublishedPortfolio } from "../../../services/publicTalentAccess.js";
import { isReservedTalentUsername } from "../../../utils/generateTalentUsername.js";
import { PORTFOLIO_SHARE_TEXT_LIMITS } from "../../../utils/portfolioAppearance.js";
import { publicPortfolioSocialImage } from "../../../utils/publicTalentProfile.js";

// Match the site's default document metadata in index.html.
const defaultTitle = "QNDUIT | Find Jobs and Hire Talent";
const defaultDescription = "QNDUIT connects skilled professionals with teams ready to hire. Browse jobs, discover talent from around the world, and get seen by the right employers.";

const metadataFields = "portfolioAppearance.title portfolioAppearance.description portfolioAppearance.socialImage";

function savedText(value, limit) {
  return typeof value === "string" ? value.trim().slice(0, limit) || null : null;
}

export async function getPublicPortfolioMetadata(req, res, next) {
  res.set("Cache-Control", "private, no-store");

  try {
    const { username } = req.params;
    const published = isReservedTalentUsername(username.toLowerCase())
      ? null
      : await findPublishedPortfolio(username, metadataFields);
    if (!published) return res.status(404).json({ message: "Public profile not found." });

    const appearance = published.publication.subscriptionStatus.eligibility.talentPublicProfile
      ? published.talent.portfolioAppearance
      : null;
    const { noindex } = published.publication.publicPortfolio;
    if (noindex) res.set("X-Robots-Tag", "noindex");
    return res.json({
      noindex,
      title: savedText(appearance?.title, PORTFOLIO_SHARE_TEXT_LIMITS.title) ?? defaultTitle,
      description: savedText(appearance?.description, PORTFOLIO_SHARE_TEXT_LIMITS.description) ?? defaultDescription,
      imageUrl: publicPortfolioSocialImage(appearance?.socialImage, published.talent._id)?.url ?? null,
    });
  } catch (error) {
    next(error);
  }
}
