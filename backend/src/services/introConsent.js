import { EMPLOYER_PLANS } from "../config/employerPlans.js";
import { usdMinorUnits } from "../utils/subscriptionPrice.js";

export const introVersion = "intro-usd-v3";
export const employerIntroVersion = "intro-employer-usd-v4";
const previousBachsEmployerVersion = "intro-bachs-sandbox-usd-v1";
export const bachsEmployerSandboxVersion = "intro-bachs-sandbox-usd-v2";
export const bachsEmployerVersions = [previousBachsEmployerVersion, bachsEmployerSandboxVersion];
const renewalFeeDisclosure = "Bachs may add a processing fee to each renewal.";

const previousBachsTalentVersion = "intro-bachs-talent-usd-v1";
export const bachsTalentFeeVersion = "intro-bachs-talent-usd-v2";
export const bachsTalentFeeVersions = [previousBachsTalentVersion, bachsTalentFeeVersion];
// Freeze each accepted version independently of the current catalogue.
export const paidTalentVersion = "intro-bachs-talent-usd-v3";
export function paidTalentTerms() {
  return {
    version: paidTalentVersion, role: "talent", trialPlan: "public", renewalPlan: "public",
    currency: "USD", initialMinor: 100, renewalMinor: 599, introHours: 48, interval: "monthly",
    summary: "Pay $1.00 USD today for 48 hours of Public Listing access, then $5.99 USD per month until cancelled.",
    authorization: "I authorize $1.00 USD today and automatic monthly payments of $5.99 USD starting 48 hours after checkout unless I cancel before renewal.",
  };
}

export const revisedIntroVersions = [paidTalentVersion, introVersion, employerIntroVersion, ...bachsTalentFeeVersions];

export function bachsTalentTerms(version = bachsTalentFeeVersion) {
  const terms = introTermsFor("talent", "public");
  if (version === bachsTalentFeeVersion) {
    return {
      ...terms, version,
      summary: `Free for ${terms.introHours / 24} days, then $${(terms.renewalMinor / 100).toFixed(2)} USD per month.`,
      authorization: renewalFeeDisclosure,
    };
  }
  // Keep the exact text previously accepted by existing subscribers.
  return {
    ...terms, version: previousBachsTalentVersion,
    authorization: `I authorize $${(terms.renewalMinor / 100).toFixed(2)} USD plus any Bachs processing fee charged to me when the 2-day free trial ends and every month after that until I cancel. The processing fee may vary.`,
  };
}

export function introTermsFor(role, renewalPlan, bachsEmployerSandbox = false) {
  if (typeof renewalPlan !== "string") return null;
  const talent = role === "talent" && renewalPlan === "public";
  const plan = role === "employer" && Object.hasOwn(EMPLOYER_PLANS, renewalPlan)
    ? EMPLOYER_PLANS[renewalPlan] : null;
  if (!talent && !plan) return null;
  const renewalMinor = talent ? 199 : usdMinorUnits(plan.amount);
  const price = (renewalMinor / 100).toFixed(2);
  const planName = renewalPlan[0].toUpperCase() + renewalPlan.slice(1);
  const tier = talent ? "" : ` for ${planName}`;
  const terms = {
    version: bachsEmployerSandbox ? bachsEmployerSandboxVersion : talent ? introVersion : employerIntroVersion, role, renewalPlan, trialPlan: talent ? "public" : "platinum",
    currency: "USD", initialMinor: talent ? 0 : 100, renewalMinor, introHours: 48, interval: "monthly",
    authorization: `I authorize a $${price} USD charge${tier} when the 2-day ${talent ? "free trial" : "intro"} ends and every month after that until I cancel.`,
  };
  if (bachsEmployerSandbox && plan) {
    terms.summary = `Platinum for ${terms.introHours / 24} days at $${(terms.initialMinor / 100).toFixed(2)} USD, then ${planName} at $${price} USD per month.`;
    terms.authorization = renewalFeeDisclosure;
  }
  return terms;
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
  const terms = role === "talent" && consent?.version === paidTalentVersion ? paidTalentTerms()
    : role === "talent" && bachsTalentFeeVersions.includes(consent?.version)
    ? bachsTalentTerms(consent.version)
    : introTermsFor(role, consent?.renewalPlan, role === "employer" && consent?.version === bachsEmployerSandboxVersion);
  // Validate previously issued Employer checkouts against their original terms.
  if (terms && role === "employer" && consent.version === previousBachsEmployerVersion) {
    terms.version = previousBachsEmployerVersion;
  }
  if (terms && role === "employer" && consent.version === introVersion) {
    terms.version = introVersion;
    terms.initialMinor = 99;
  }
  return Boolean(terms && consent?.acceptedAt instanceof Date && Number.isFinite(consent.acceptedAt.getTime()) &&
    Object.entries(terms).every(([field, value]) => consent[field] === value));
}
