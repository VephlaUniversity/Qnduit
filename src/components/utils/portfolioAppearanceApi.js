import { portfolioLayoutFromResponse } from "./portfolioLayoutDraft.js";
import axios from "axios";
import { API_BASE_URL } from "./api.js";
import { portfolioCoverImage } from "../../../backend/src/utils/publicTalentProfile.js";
import { PORTFOLIO_SHARE_TEXT_LIMITS, isPortfolioFont, isPortfolioTheme, normalizePortfolioColor } from "../../../backend/src/utils/portfolioAppearance.js";

export async function portfolioAppearanceRequest(token, { signal, ...patch } = {}) {
  patch = Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined));
  const writing = Object.keys(patch).length > 0;
  const response = await axios({
    method: writing ? "put" : "get",
    url: `${API_BASE_URL}/api/talents/portfolio-appearance`,
    headers: { Authorization: `Bearer ${token}` },
    ...(writing ? { data: patch } : {}),
    signal, timeout: 10000,
  });
  const saved = response.data?.portfolioAppearance;
  if (response.data?.success !== true || !(saved?.theme === null || isPortfolioTheme(saved?.theme))
    || Object.hasOwn(saved, "allowSearchIndexing") && typeof saved.allowSearchIndexing !== "boolean"
    || Object.entries(PORTFOLIO_SHARE_TEXT_LIMITS).some(([field, limit]) => saved[field] != null
      && (typeof saved[field] !== "string" || saved[field].length > limit))
    || saved.socialImage != null && !portfolioCoverImage(saved.socialImage)
    || saved.socialImageVersion != null && (!Number.isSafeInteger(saved.socialImageVersion) || saved.socialImageVersion < 0)
    || saved.cover != null && !portfolioCoverImage(saved.cover)
    || saved.coverVersion != null && (!Number.isSafeInteger(saved.coverVersion) || saved.coverVersion < 0)
    || saved.font != null && !isPortfolioFont(saved.font)
    || ["primaryColor", "secondaryColor", "backgroundColor"].some(field => saved[field] != null && !normalizePortfolioColor(saved[field]))) {
    throw new Error("The saved appearance could not be confirmed.");
  }
  return { allowSearchIndexing: saved.allowSearchIndexing ?? true, title: saved.title ?? null, description: saved.description ?? null, layout: portfolioLayoutFromResponse(saved.layout, saved.hasCustomSectionOrder, saved.usesStandardSectionGrouping), cover: portfolioCoverImage(saved.cover), coverVersion: saved.coverVersion ?? 0, socialImage: portfolioCoverImage(saved.socialImage), socialImageVersion: saved.socialImageVersion ?? 0, theme: saved.theme, primaryColor: normalizePortfolioColor(saved.primaryColor), secondaryColor: normalizePortfolioColor(saved.secondaryColor), backgroundColor: normalizePortfolioColor(saved.backgroundColor), font: saved.font ?? null };
}

export async function portfolioCoverRequest(token, { file, remove = false, version, signal, social = false }) {
  const data = remove ? undefined : new FormData();
  const field = social ? "socialImage" : "cover";
  const versionField = `${field}Version`;
  if (!remove) data.append(social ? "socialImage" : "coverImage", file);
  const response = await axios({ method: remove ? "delete" : "put",
    url: `${API_BASE_URL}/api/talents/portfolio-appearance/${social ? "social-image" : "cover"}`, data, signal, timeout: 60000,
    headers: { Authorization: `Bearer ${token}`, "If-Match": `"${version}"` },
  });
  const body = response.data;
  if (body?.success !== true || !Number.isSafeInteger(body[versionField]) || body[versionField] < 0
    || body[field] !== null && !portfolioCoverImage(body[field])) throw new Error("The saved cover could not be confirmed.");
  return { [field]: portfolioCoverImage(body[field]), [versionField]: body[versionField] };
}
