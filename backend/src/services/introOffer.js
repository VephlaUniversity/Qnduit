import { createHmac, randomUUID } from "node:crypto";
import EmployerPayment from "../models/EmployerPayment.js";
import { getActiveSubscriptionPaymentProvider } from "../config/paymentProvider.js";
import { EMPLOYER_PLANS } from "../config/employerPlans.js";
import TalentPayment from "../models/TalentPayment.js";
import { IntroCardRedemption, IntroOfferAttempt } from "../models/IntroOffer.js";
import { SubscriptionLifecycle } from "../models/SubscriptionLifecycle.js";
import flutterwave from "../utils/flutterwave.js";
import { usdMinorUnits } from "../utils/subscriptionPrice.js";
import { flutterwaveLinkExpiry } from "./pendingPaymentGateway.js";
import { requestFlutterwaveHostedCheckout } from "./discountCheckoutGateway.js";
import { bachsTalentTerms, bachsTalentFeeVersions, hasCurrentIntroConsent, hasLegacyTalentMonthlyConsent, introTermsFor, introVersion, revisedIntroVersions, bachsEmployerVersions } from "./introConsent.js";
import { introProvider, introMerchantFor, isIntroCheckoutUrl } from "./introProviders.js";
import { introRenewalGatewayReady } from "./introRenewal.js";
import { readPremiumOffer } from "./premiumOffer.js";
import { loadSubscriptionEvidence, subscriptionStatusFromEvidence } from "./subscriptionStatus.js";
import {
  requireNoUnresolvedSubscriptionPayment, retainVerifiedSubscriptionCharge, withSubscriptionLifecycleTransaction, writeSubscriptionPeriod,
} from "./subscriptionLifecycle.js";

const payments = { talent: TalentPayment, employer: EmployerPayment };
const checkoutStates = ["initializing", "ready", "unconfirmed"];
const fail = (status, code, message) => Object.assign(new Error(message), { status, code: "INTRO_" + code });

// Merchant readiness is independent of the switches for accepting new checkouts.
export function introMerchantReady(merchant, role, requiresCardSetup = role === "talent") {
  return Object.hasOwn(payments, role) && merchant?.automaticRenewalConfirmed === true &&
    (merchant.provider === "bachs" || (merchant.crossAccountIdentityConfirmed === true &&
      typeof merchant.cardIdentity === "function" && Buffer.isBuffer(merchant.cardIdentityKey) && merchant.cardIdentityKey.length >= 32)) &&
    introRenewalGatewayReady(merchant.renewals) &&
    (merchant.provider === "bachs"
      ? typeof merchant.checkout?.start === "function" && typeof merchant.checkout?.verify === "function" &&
        (!requiresCardSetup || merchant.noChargeCardSetupConfirmed === true)
      : (!requiresCardSetup ||
      merchant.noChargeCardSetupConfirmed === true &&
      typeof merchant.cardSetup?.start === "function" && typeof merchant.cardSetup?.verify === "function"));
}

async function isEligible({
  role, Payment, session = null, now, evidence, account = evidence?.account,
}) {
  if (account?.accountStatus !== "active" || !account.isVerified) return false;
  evidence ??= await loadSubscriptionEvidence({ accountId: account._id, role, session });
  if (subscriptionStatusFromEvidence(evidence, { role, now }).accessState !== "free") return false;
  if (await IntroOfferAttempt.exists({ role, account: account._id, status: "redeemed" }).session(session)) return false;
  const history = await Payment.exists({
    [role]: account._id, provider: { $in: ["flutterwave", "bachs"] }, status: { $in: ["successful", "refunded"] },
    type: { $in: ["subscription", "subscription_renewal", "subscription_intro"] },
    amount: { $gt: 0 }, transactionId: { $type: "string", $ne: "" },
    activationOutcome: { $in: ["activated", null] },
  }).session(session);
  return !history;
}

export async function getIntroBilling(role, accountId, { subscription, payment }) {
  if (!["subscription_intro", "subscription_renewal"].includes(payment?.type)) return null;
  const offerRef = subscription?.introOfferRef ??
    (payment.type === "subscription_intro" ? subscription?.lastTxRef : null);
  if (!offerRef) return null;
  const attempt = await IntroOfferAttempt.findOne({
    _id: offerRef, role, account: accountId, status: "redeemed",
  }).select("consent renewal").lean();
  if (!attempt?.consent || payment.currency !== attempt.consent.currency) return null;
  const priceMinor = usdMinorUnits(payment.amount);
  if (priceMinor === null) return null;

  const legacyPaid = role === "talent" && payment.type === "subscription_renewal" &&
    hasLegacyTalentMonthlyConsent(attempt.consent);
  const requiresFreshConsent = Boolean(attempt.renewal?.consentRequiredAt) ||
    (!legacyPaid && !hasCurrentIntroConsent(attempt.consent, role));
  return {
    phase: payment.type === "subscription_intro" ? "intro" : "monthly",
    priceMinor,
    currency: payment.currency,
    introHours: attempt.consent.introHours,
    renewalMinor: attempt.consent.renewalMinor,
    renewalPlan: attempt.consent.renewalPlan ?? subscription.plan,
    requiresFreshConsent,
    processingFeeMayApply: bachsTalentFeeVersions.includes(attempt.consent.version),
    nextBillingAt: !requiresFreshConsent && !subscription.cancelAtPeriodEnd && !subscription.endedAt && !attempt.renewal?.stoppedAt
      ? attempt.renewal?.dueAt ?? null : null,
  };
}

function talentTerms(merchant) {
  return merchant.provider === "bachs" && !merchant.nativeTalentProductId
    ? bachsTalentTerms() : introTermsFor("talent", "public");
}

export async function getIntroOffer({ role, accountId, merchant }) {
  merchant = introMerchantFor(merchant, getActiveSubscriptionPaymentProvider());
  if (!introMerchantReady(merchant, role) || merchant.checkoutEnabled?.(role) === false) return { available: false };
  if ((await readPremiumOffer(`${role}:${accountId}`)).status === "expired") return { available: false };
  const evidence = await loadSubscriptionEvidence({ accountId, role });
  const available = await isEligible({ role, Payment: payments[role], evidence, now: new Date() });
  if (!available) return { available };
  return role === "talent" ? { available, terms: talentTerms(merchant), plan: "public" } :
    { available, plan: "platinum", renewalOptions: merchant.nativeEmployerProducts
      ? Object.keys(EMPLOYER_PLANS).filter(plan => Object.hasOwn(merchant.nativeEmployerProducts, plan))
        .map(plan => introTermsFor(role, plan, true))
      : Object.keys(EMPLOYER_PLANS).map(plan => introTermsFor(role, plan)) };
}

export async function startIntroCheckout({ role, accountId, merchant, accepted, termsVersion, renewalPlan = role === "talent" ? "public" : undefined, signup = false }) {
  const provider = getActiveSubscriptionPaymentProvider();
  merchant = introMerchantFor(merchant, provider);
  if (!introMerchantReady(merchant, role) || merchant.checkoutEnabled?.(role) === false) throw fail(503, "UNAVAILABLE", "Intro checkout is currently unavailable.");
  const nativeEmployer = role === "employer" && provider === "bachs" && merchant.nativeEmployerProducts;
  const employerProduct = typeof renewalPlan === "string" && nativeEmployer && Object.hasOwn(nativeEmployer, renewalPlan)
    ? nativeEmployer[renewalPlan] : undefined;
  const terms = role === "talent" && renewalPlan === "public" ? talentTerms(merchant)
    : nativeEmployer && !employerProduct ? null : introTermsFor(role, renewalPlan, Boolean(nativeEmployer));
  const nativeProduct = employerProduct || (role === "talent" ? merchant.nativeTalentProductId : undefined);
  if (!terms) throw fail(400, "PLAN_REQUIRED", "Select a valid renewal plan.");
  if (accepted !== true || termsVersion !== terms.version) {
    throw fail(400, "CONSENT_REQUIRED", "Accept the current intro and monthly renewal terms to continue.");
  }
  if (provider === "bachs") await IntroOfferAttempt.init();
  const redirectUrl = new URL(role === "talent" ? "/api/payments/callback" : "/api/payments/employer/payment/callback", process.env.BACKEND_URL);
  const reservation = await withSubscriptionLifecycleTransaction(role, accountId, async context => {
    const { account, Payment, state, session } = context;
    const offer = await readPremiumOffer(`${role}:${accountId}`, session);
    if (offer.status === "expired") {
      throw fail(409, "OFFER_EXPIRED", "The limited-time offer has ended. Choose a standard subscription to continue.");
    }
    const now = new Date();
    if (!await isEligible({ ...context, role, now })) {
      throw fail(409, "INELIGIBLE", "This account is not eligible for the intro offer.");
    }

    const previous = await IntroOfferAttempt.findOne({
      role, account: accountId, status: { $in: checkoutStates },
    }).select("+checkoutUrl").session(session).lean();
    if (previous) {
      if (introProvider(previous) === provider && hasCurrentIntroConsent(previous.consent, role) && previous.consent.version === terms.version && previous.consent.renewalPlan === renewalPlan &&
          previous.status === "ready" && previous.returnState !== "pending" && isIntroCheckoutUrl(provider, previous.checkoutUrl) &&
          await Payment.exists({ _id: previous.payment, activationGeneration: state.generation,
            status: { $in: ["pending", "failed"] } }).session(session) &&
          String(state.pendingPayment) === String(previous.payment)) {
        await requireNoUnresolvedSubscriptionPayment({ role, accountId, Payment, state, session, exceptPaymentId: previous.payment });
        if (signup && !previous.signup) {
          await IntroOfferAttempt.updateOne({ _id: previous._id }, { $set: { signup: true } }, { session });
        }
        return { checkoutUrl: previous.checkoutUrl, checkoutQuote: previous.checkoutQuote };
      }
      throw fail(409, "CHECKOUT_UNRESOLVED", "Your previous intro checkout is still being resolved.");
    }
    await requireNoUnresolvedSubscriptionPayment({ role, accountId, Payment, state, session });

    const txRef = "QND-INTRO-" + randomUUID();
    const generation = state.generation + 1;
    const [payment] = await Payment.create([{
      [role]: accountId, provider, txRef, amount: terms.initialMinor / 100, currency: terms.currency,
      plan: terms.trialPlan, type: "subscription_intro", status: "pending", activationGeneration: generation,
    }], { session });
    await IntroOfferAttempt.create([{
      _id: txRef, role, provider, account: accountId, payment: payment._id, status: "initializing",
      ...(nativeProduct && { bachsTrialProductId: nativeProduct }),
      ...(employerProduct && merchant.employerFeeProductId && {
        bachsIntroFeeProductId: merchant.employerFeeProductId, bachsCheckoutEmail: account.email,
      }),
      signup: signup === true, consent: { ...terms, acceptedAt: now },
    }], { session });
    await SubscriptionLifecycle.updateOne({ _id: state._id }, {
      $set: { generation, pendingPayment: payment._id },
    }, { session });
    return { txRef, email: account.email };
  });
  if (reservation.checkoutUrl) return reservation;

  let result;
  const checkoutExpiresAt = provider === "flutterwave" && role === "employer" ? flutterwaveLinkExpiry() : null;
  try {
    if (provider === "bachs") {
      redirectUrl.searchParams.set("tx_ref", reservation.txRef);
      result = await merchant.checkout.start({
        txRef: reservation.txRef, email: reservation.email, redirectUrl: redirectUrl.href, terms,
        bachsTrialProductId: nativeProduct,
        async bindCustomer(providerCustomerId) {
          try {
            const result = await IntroOfferAttempt.updateOne({
              _id: reservation.txRef, provider: "bachs", status: "initializing",
            }, { $set: { providerCustomerId } });
            return result.matchedCount === 1;
          } catch (error) {
            if (error.code !== 11000) throw error;
            return false;
          }
        },
      });
    } else result = role === "talent"
      ? await merchant.cardSetup.start({ txRef: reservation.txRef, email: reservation.email, redirectUrl: redirectUrl.href })
      : await requestFlutterwaveHostedCheckout({
        tx_ref: reservation.txRef, amount: terms.initialMinor / 100, currency: terms.currency,
        payment_options: "card", link_expiration: checkoutExpiresAt.toISOString(), customer: { email: reservation.email },
        redirect_url: redirectUrl.href, customizations: { title: "QNDUIT 48-hour intro" },
      });
  } catch {
    result = { state: "unconfirmed" };
  }
  const ready = result?.state === "ready" && isIntroCheckoutUrl(provider, result.checkoutUrl) &&
    (provider !== "bachs" || Boolean(result.providerCheckoutId)) && (!nativeEmployer || Boolean(result.checkoutQuote));
  const status = ready ? "ready" : result?.state === "rejected" ? "rejected" : "unconfirmed";
  const saved = await withSubscriptionLifecycleTransaction(role, accountId, async ({ Payment, session, state }) => {
    const attempt = await IntroOfferAttempt.findOneAndUpdate({ _id: reservation.txRef, status: "initializing" }, {
      $set: { status, ...(result?.providerCheckoutId && { providerCheckoutId: result.providerCheckoutId }),
        ...(ready && { checkoutUrl: result.checkoutUrl,
          ...(result.checkoutQuote && { checkoutQuote: result.checkoutQuote }) }) },
    }, { session });
    if (!attempt) return false;
    if (ready && checkoutExpiresAt) await Payment.updateOne({ _id: attempt.payment }, { $set: {
      "metadata.checkoutExpiresAt": checkoutExpiresAt, "metadata.checkoutCardOnly": true,
    } }, { session });
    if (result?.providerCheckoutId) {
      await Payment.updateOne({ _id: attempt.payment, provider }, {
        $set: { providerCheckoutId: result.providerCheckoutId },
      }, { session });
    }
    if (status === "rejected") {
      await Payment.updateOne({ _id: attempt.payment, status: { $in: ["pending", "failed"] } },
        { $set: { status: "failed", "metadata.collectionClosed": true } }, { session });
      await SubscriptionLifecycle.updateOne({ _id: state._id, pendingPayment: attempt.payment },
        { $unset: { pendingPayment: "" } }, { session });
    }
    return ready && String(state.pendingPayment) === String(attempt.payment);
  });
  if (!saved) {
    throw fail(503, "CHECKOUT_UNCONFIRMED", "The intro checkout could not be opened. Check your plan before trying again.");
  }
  return { checkoutUrl: result.checkoutUrl, checkoutQuote: result.checkoutQuote };
}

function cardDigest(merchant, transaction, role) {
  if (!introMerchantReady(merchant, role) || transaction.payment_type !== "card") return null;
  const identity = merchant.cardIdentity(transaction);
  if (typeof identity !== "string" || !/^[A-Za-z0-9_-]{16,256}$/.test(identity) || /^\d+$/.test(identity)) return null;
  // Keep the existing digest namespace so compatible provider evidence matches past redemptions.
  return createHmac("sha256", merchant.cardIdentityKey).update("flutterwave:intro:v1:").update(identity).digest("hex");
}

export async function activateVerifiedIntro({ role, paymentId, txRef, transaction, merchant, verifiedSetup = false }) {
  const id = String(transaction?.id ?? "");
  if (!id || transaction.status !== "successful" || transaction.tx_ref !== txRef ||
      !/^[A-Z]{3}$/.test(transaction.currency || "") || !Number.isFinite(Number(transaction.amount)) ||
      Number(transaction.amount) < 0 || (Number(transaction.amount) === 0 && (!verifiedSetup || usdMinorUnits(transaction.amount) !== 0))) return { activated: false, reason: "intro_verification_mismatch" };

  const owner = await IntroOfferAttempt.findOne({ _id: txRef, role, payment: paymentId }).lean();
  if (!owner) return { activated: false, reason: "intro_attempt_missing" };
  const provider = introProvider(owner);
  if (introProvider(transaction) !== provider) return { activated: false, reason: "intro_provider_mismatch" };
  if (provider === "bachs" && transaction.checkoutId !== owner.providerCheckoutId) {
    return { activated: false, reason: "intro_checkout_mismatch" };
  }
  merchant = introMerchantFor(merchant, provider);
  const verifiedAt = new Date();
  const collected = Number(transaction.amount) > 0;
  const sandboxEmployer = role === "employer" && provider === "bachs" && owner.bachsTrialProductId &&
    bachsEmployerVersions.includes(owner.consent?.version);
  const revised = revisedIntroVersions.includes(owner.consent?.version) || sandboxEmployer;
  const base = usdMinorUnits(transaction.amount);
  const total = usdMinorUnits(transaction.charged_amount ?? transaction.amount);
  const exact = transaction.payment_type === "card" && transaction.currency === "USD" &&
    (sandboxEmployer ? base === owner.consent.initialMinor && transaction.nativeTrial && Number.isInteger(transaction.processingFeeMinor) &&
      transaction.processingFeeMinor >= 0 && total === base + transaction.processingFeeMinor &&
      owner.checkoutQuote?.currency === "USD" && owner.checkoutQuote.baseMinor === base &&
      owner.checkoutQuote.feeMinor === transaction.processingFeeMinor && owner.checkoutQuote.totalMinor === total
      : total === base && base === (revised ? owner.consent.initialMinor : 99)) &&
    (!revised || role !== "talent" || verifiedSetup);
  // Bachs claims the account through the serialized redeemed attempt. Flutterwave also claims the card.
  const claimCard = provider !== "bachs";
  const digest = claimCard && exact && revised ? cardDigest(merchant, transaction, role) : null;
  function settle() {
    return withSubscriptionLifecycleTransaction(role, owner.account, async context => {
      const { account, Payment, session, state } = context;
      const attempt = await IntroOfferAttempt.findById(txRef).session(session);
      const payment = await Payment.findById(paymentId).session(session);
      if (!payment || payment.provider !== provider || payment.type !== "subscription_intro" || payment.txRef !== txRef ||
          String(payment[role]) !== String(owner.account)) return { activated: false, reason: "intro_payment_missing" };
      const ownership = { role, account: owner.account, payment: payment._id };
      if (attempt.transactionId) {
        if (attempt.transactionId === id) {
          if (attempt.status === "redeemed" && !exact) return { activated: false, reason: "intro_verification_mismatch" };
          if (collected) await retainVerifiedSubscriptionCharge(sandboxEmployer ? { ...transaction, amount: transaction.charged_amount } : transaction, { ...ownership, outcome: attempt.outcome }, session, true);
          return { activated: attempt.status === "redeemed", reason: attempt.outcome, replayed: true };
        }
        if (collected) await retainVerifiedSubscriptionCharge(transaction, { ...ownership, outcome: "intro_extra_charge" }, session, true);
        return { activated: false, reason: "intro_extra_charge" };
      }

      let outcome = "intro_activated";
      if (!exact || Boolean(attempt.bachsTrialProductId) !== Boolean(transaction.nativeTrial)) outcome = "intro_verification_mismatch";
      else if (!hasCurrentIntroConsent(attempt.consent, role)) outcome = "intro_terms_superseded";
      else if (provider === "bachs" && (!transaction.agreement?.customerId || !transaction.agreement?.paymentMethodId)) outcome = "intro_card_agreement_unavailable";
      else if (!claimCard && (!revised || !introMerchantReady(merchant, role))) outcome = "intro_merchant_unavailable";
      else if (claimCard && !digest) outcome = "intro_card_identity_unavailable";
      else if (!checkoutStates.includes(attempt.status) || payment.plan !== attempt.consent.trialPlan ||
               usdMinorUnits(payment.amount) !== attempt.consent.initialMinor ||
               payment.activationGeneration !== state.generation || String(state.pendingPayment) !== String(payment._id) ||
               !await isEligible({ ...context, role, now: verifiedAt })) outcome = "intro_ineligible_at_verification";
      else if (claimCard && await IntroCardRedemption.exists({ _id: digest }).session(session)) outcome = "intro_card_already_redeemed";
      if (collected) await retainVerifiedSubscriptionCharge(sandboxEmployer ? { ...transaction, amount: transaction.charged_amount } : transaction, { ...ownership, outcome }, session, true);
      const activated = outcome === "intro_activated";
      payment.set({ status: "successful", activationOutcome: activated ? "activated" : outcome,
        paidAt: verifiedAt, transactionId: id, flwRef: transaction.flw_ref });
      if (revised) payment.set("metadata.introTermsVersion", attempt.consent.version);
      if (sandboxEmployer && activated) {
        payment.set("metadata.verifiedGrossMinor", total);
        payment.set("metadata.processingFeeMinor", transaction.processingFeeMinor);
      }
      if (activated && transaction.nativeTrial) payment.set("metadata.providerProductId", attempt.bachsTrialProductId);
      if (verifiedSetup && !collected) {
        if (activated) payment.set("metadata.introCardSetupVerified", true);
        else payment.set("metadata.collectionClosed", true);
      }
      await payment.save({ session });
      attempt.set({ status: activated ? "redeemed" : "reconciliation", transactionId: id, outcome,
        ...(activated ? { redeemedAt: verifiedAt, ...(transaction.agreement && { agreement: transaction.agreement }) } : {}) });

      if (activated && claimCard) {
        try {
          await IntroCardRedemption.create([{ _id: digest, attempt: txRef }], { session });
        } catch (error) {
          if (error.code === 11000) throw fail(409, "CARD_CLAIM_RACE", "Card redemption was claimed concurrently.");
          throw error;
        }
      }
      if (activated) {
        const native = transaction.nativeTrial;
        const introExpiresAt = native?.end ?? new Date(verifiedAt.getTime() + attempt.consent.introHours * 60 * 60 * 1000);
        await writeSubscriptionPeriod({
          ...context, role, now: native?.start ?? verifiedAt, plan: payment.plan, provider: payment.provider, introExpiresAt, introOfferRef: txRef,
          billing: { lastTxRef: txRef, lastTransactionId: id, ...(role === "talent" && provider === "flutterwave" ? { flutterwaveCustomerEmail: account.email } : {}),
            ...(native && { providerSubscriptionId: native.subscriptionId, providerCustomerId: attempt.providerCustomerId,
              providerProductId: attempt.bachsTrialProductId, providerStatus: "trialing" }),
          },
        });
        attempt.renewal = { dueAt: introExpiresAt, generation: state.generation };
      }
      await attempt.save({ session });
      await SubscriptionLifecycle.updateOne({ _id: state._id, pendingPayment: payment._id }, {
        $unset: { pendingPayment: "" },
        ...(activated ? { $set: { activePayment: payment._id } } : {}),
      }, { session });
      return { activated, reason: outcome };
    }, { allowMissingAccount: true });
  }
  try {
    return await settle();
  } catch (error) {
    if (error.code !== "INTRO_CARD_CLAIM_RACE") throw error;
    return settle();
  }
}

const signupRef = /^QND-INTRO-[a-f0-9-]{36}$/i;
const providerId = /^\d{1,20}$/;

export async function closeBachsIntroCheckout({ txRef, checkoutId }) {
  const owner = await IntroOfferAttempt.findOne({ _id: txRef, provider: "bachs", providerCheckoutId: checkoutId }).lean();
  if (!owner) return false;
  return withSubscriptionLifecycleTransaction(owner.role, owner.account, async ({ Payment, state, session }) => {
    const attempt = await IntroOfferAttempt.findOne({ _id: txRef, status: { $in: checkoutStates } }).session(session);
    if (!attempt) return false;
    const result = await Payment.updateOne({
      _id: attempt.payment, provider: "bachs", providerCheckoutId: checkoutId, status: { $in: ["pending", "failed"] },
    }, { $set: { status: "failed", "metadata.collectionClosed": true } }, { session });
    if (!result.matchedCount) return false;
    attempt.status = "rejected";
    attempt.returnState = "cancelled";
    await attempt.save({ session });
    await SubscriptionLifecycle.updateOne({ _id: state._id, pendingPayment: attempt.payment },
      { $unset: { pendingPayment: "" } }, { session });
    return true;
  }, { allowMissingAccount: true });
}

export async function reconcileBachsIntroCheckout({ txRef, checkoutId, merchant, savedEvidence }) {
  const attempt = await IntroOfferAttempt.findOne({ _id: txRef, provider: "bachs" }).lean();
  if (!attempt) return null;
  if (["redeemed", "reconciliation", "rejected"].includes(attempt.status)) return { state: attempt.status };
  if (attempt.providerCheckoutId && checkoutId && attempt.providerCheckoutId !== checkoutId) return { state: "mismatch" };
  merchant = introMerchantFor(merchant, "bachs");
  if (!attempt.providerCheckoutId || typeof merchant?.checkout?.verify !== "function") return { state: "pending" };
  const transaction = await merchant.checkout.verify({
    attempt, savedEvidence,
    async bindCustomer(providerCustomerId) {
      try {
        const result = await IntroOfferAttempt.updateOne({
          _id: attempt._id, provider: "bachs", providerCheckoutId: attempt.providerCheckoutId,
          status: { $in: checkoutStates }, providerCustomerId: { $in: [null, providerCustomerId] },
        }, { $set: { providerCustomerId } });
        return result.matchedCount === 1;
      } catch (error) {
        if (error.code !== 11000) throw error;
        return false;
      }
    },
  });
  if (!transaction) return { state: "pending" };
  if (transaction.status === "awaiting_evidence") {
    await IntroOfferAttempt.updateOne({ _id: txRef, status: { $in: checkoutStates } },
      { $set: { outcome: "bachs_trial_unverified: " + transaction.field } });
    return { state: "pending", missingEvidence: transaction.field };
  }
  if (transaction.status === "closed") {
    await closeBachsIntroCheckout({ txRef, checkoutId: attempt.providerCheckoutId });
    return { state: "rejected" };
  }
  if (transaction.status === "successful") {
    const result = await activateVerifiedIntro({
      role: attempt.role, paymentId: attempt.payment, txRef, transaction, merchant,
      verifiedSetup: attempt.role === "talent",
    });
    return { state: result.activated ? "redeemed" : "reconciliation" };
  }
  if (transaction.status === "failed") {
    await IntroOfferAttempt.updateOne({ _id: txRef, status: { $in: checkoutStates } }, { $set: { returnState: "declined" } });
    return { state: "declined" };
  }
  return { state: "pending" };
}

async function verifySignupIntro(attempt, id, merchant) {
  if (attempt.status === "redeemed" || attempt.status === "reconciliation") return;
  let transaction;
  merchant = introMerchantFor(merchant, "flutterwave");
  const setup = attempt.role === "talent" && attempt.consent?.version === introVersion;
  try {
    if (setup) {
      if (typeof merchant?.cardSetup?.verify !== "function") return;
      transaction = await merchant.cardSetup.verify({ txRef: attempt._id, id });
    } else {
      const response = await flutterwave.get(`/transactions/${id}/verify`);
      transaction = response.data?.data;
    }
  } catch {
    // A provider timeout leaves the attempt pending. A later status read can
    // verify the same transaction without opening or dispatching a new charge.
  }
  if (transaction && (String(transaction.id) !== id || transaction.tx_ref !== attempt._id)) return;
  if (transaction?.status === "successful") {
    return activateVerifiedIntro({
      role: attempt.role, paymentId: attempt.payment, txRef: attempt._id, transaction, merchant, verifiedSetup: setup,
    });
  }
  const state = transaction?.status === "failed" || transaction?.status === "cancelled" ? "declined" : "pending";
  await IntroOfferAttempt.updateOne({ _id: attempt._id, status: { $in: checkoutStates } }, {
    $set: { returnPaymentId: id, returnState: state },
  });
}

export async function signupIntroReturn({ role, txRef, transactionId, checkoutId, cancelled, merchant }) {
  if (typeof txRef !== "string" || !signupRef.test(txRef)) return null;
  const attempt = await IntroOfferAttempt.findOne({ _id: txRef, role }).lean();
  const revised = [...revisedIntroVersions, ...bachsEmployerVersions].includes(attempt?.consent?.version);
  if (!attempt || (!attempt.signup && !revised)) return null;
  const bachs = introProvider(attempt) === "bachs";
  const hasId = bachs ? typeof checkoutId === "string" && Boolean(checkoutId) : typeof transactionId === "string" && providerId.test(transactionId);
  let bachsReturn;
  if (hasId && bachs) {
    try { bachsReturn = await reconcileBachsIntroCheckout({ txRef, checkoutId, merchant }); }
    catch { /* The owner status endpoint rechecks the original hosted checkout. */ }
  } else if (hasId) await verifySignupIntro(attempt, transactionId, merchant);
  if (role === "employer" && !revised) {
    const reconciled = await IntroOfferAttempt.findById(txRef).select("status").lean();
    return new URL(reconciled?.status === "redeemed" ? "/dashboard/packages" : "/employer/payment/cancelled",
      process.env.FRONTEND_URL).href;
  }
  const nativeTrialReturn = bachs && attempt.bachsTrialProductId && hasId &&
    checkoutId === attempt.providerCheckoutId && cancelled !== "1" &&
    !["rejected", "declined", "mismatch"].includes(bachsReturn?.state);
  const path = attempt.signup && !nativeTrialReturn ? (role === "talent" ? "/talent-signup" : "/employer-signup")
    : (role === "talent" ? "/talent-dashboard/my-plan" : "/dashboard/packages");
  const url = new URL(path, process.env.FRONTEND_URL);
  url.searchParams.set("intro", txRef);
  if (!hasId || bachs && cancelled === "1") url.searchParams.set("cancelled", "1");
  return url.href;
}

export async function getSignupIntroStatus({ role, accountId, txRef, merchant }) {
  if (typeof txRef !== "string" || !signupRef.test(txRef)) return null;
  const filter = { _id: txRef, role, account: accountId,
    $or: [{ signup: true }, { "consent.version": { $in: [...revisedIntroVersions, ...bachsEmployerVersions] } }],
  };
  let attempt = await IntroOfferAttempt.findOne(filter).lean();
  if (!attempt) return null;
  if (checkoutStates.includes(attempt.status) && introProvider(attempt) === "bachs") {
    try { await reconcileBachsIntroCheckout({ txRef, merchant }); } catch { /* Leave verification pending. */ }
    attempt = await IntroOfferAttempt.findOne(filter).lean();
  }
  if (introProvider(attempt) === "flutterwave" && checkoutStates.includes(attempt.status) && attempt.returnState === "pending" &&
      providerId.test(attempt.returnPaymentId || "")) {
    await verifySignupIntro(attempt, attempt.returnPaymentId, merchant);
    attempt = await IntroOfferAttempt.findOne(filter).lean();
  }
  if (attempt.status === "redeemed") {
    const evidence = await loadSubscriptionEvidence({ accountId, role });
    const status = subscriptionStatusFromEvidence(evidence, { role });
    const linked = evidence.subscription?.lastTxRef === attempt._id ||
      evidence.subscription?.introOfferRef === attempt._id;
    return { state: linked && status.paidEligible ? "active" : "inactive" };
  }
  if (attempt.status === "reconciliation") return { state: "reconciliation" };
  return {
    state: attempt.returnState || "ready",
    ...(attempt.bachsTrialProductId && attempt.outcome?.startsWith("bachs_trial_unverified: ") && {
      missingEvidence: attempt.outcome.slice("bachs_trial_unverified: ".length),
    }),
  };
}
