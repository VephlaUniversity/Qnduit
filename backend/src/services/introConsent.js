import { EMPLOYER_PLANS } from "../config/employerPlans.js";
import { usdMinorUnits } from "../utils/subscriptionPrice.js";

export const introVersion = "intro-usd-v3";
export const employerIntroVersion = "intro-employer-usd-v4";
export const bachsEmployerSandboxVersion = "intro-bachs-sandbox-usd-v1";

export const revisedIntroVersions = [introVersion, employerIntroVersion];

export function introTermsFor(role, renewalPlan, bachsEmployerSandbox = false) {
  if (typeof renewalPlan !== "string") return null;
  const talent = role === "talent" && renewalPlan === "public";
  const plan = role === "employer" && Object.hasOwn(EMPLOYER_PLANS, renewalPlan)
    ? EMPLOYER_PLANS[renewalPlan] : null;
  if (!talent && !plan) return null;
  const renewalMinor = talent ? 199 : usdMinorUnits(plan.amount);
  const price = (renewalMinor / 100).toFixed(2);
  const tier = talent ? "" : ` for ${renewalPlan[0].toUpperCase()}${renewalPlan.slice(1)}`;
  return {
    version: bachsEmployerSandbox ? bachsEmployerSandboxVersion : talent ? introVersion : employerIntroVersion, role, renewalPlan, trialPlan: talent ? "public" : "platinum",
    currency: "USD", initialMinor: talent ? 0 : 100, renewalMinor, introHours: 48, interval: "monthly",
    authorization: `I authorize a $${price} USD charge${tier} when the 2-day ${talent ? "free trial" : "intro"} ends and every month after that until I cancel.`,
  };
}

const legacyTalentTerms = Object.freeze({
  version: "intro-usd-v2", currency: "USD", initialMinor: 99, renewalMinor: 599,
  introHours: 48, interval: "monthly",
  authorization: "I authorize a $5.99 USD charge when the 2-day intro ends and every month after that until I cancel.",
});

export function hasLegacyTalentMonthlyConsent(consent) {
  return Boolean(consent?.acceptedAt instanceof Date && Number.isFinite(consent.acceptedAt.getTime()) &&
    Object.entries(legacyTalentTerms).every(([field, value]) => consent[field] === value));
}

export function hasCurrentIntroConsent(consent, role) {
  const terms = introTermsFor(role, consent?.renewalPlan, role === "employer" && consent?.version === bachsEmployerSandboxVersion);
  // Validate previously issued Employer checkouts against their original terms.
  if (terms && role === "employer" && consent.version === introVersion) {
    terms.version = introVersion;
    terms.initialMinor = 99;
  }
  return Boolean(terms && consent?.acceptedAt instanceof Date && Number.isFinite(consent.acceptedAt.getTime()) &&
    Object.entries(terms).every(([field, value]) => consent[field] === value));
}
