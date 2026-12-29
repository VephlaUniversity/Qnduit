import { continueCheckoutSelection } from "../services/checkoutSwitch.js";
import { EMPLOYER_PLANS } from "../config/employerPlans.js";
import { TALENT_PLANS } from "../config/talentPlans.js";
import { createEmployerUpgradeCheckout } from "./employerUpgradeController.js";
import { getEmployerPlan } from "../services/employerPlan.js";
import process from "node:process";
import { withSubscriptionLifecycleTransaction, initiateSubscriptionCheckout, activateVerifiedSubscription, recordFailedSubscriptionPayment, currentPendingDowngrade, selectUnpaidSubscription } from "../services/subscriptionLifecycle.js";
import { loadSubscriptionEvidence } from "../services/subscriptionStatus.js";
import { introMerchantFor } from "../services/introProviders.js";
import { settleVerifiedIntroRenewal } from "../services/introRenewal.js";
import { activateVerifiedIntro, getIntroBilling, signupIntroReturn } from "../services/introOffer.js";
import { resolveTalentPublication } from "../services/talentPublication.js";
import flutterwave from "../utils/flutterwave.js";
import crypto from "crypto";
import Talent from "../models/Talent.js";
import TalentSubscription from "../models/TalentSubscription.js";
import TalentPayment from "../models/TalentPayment.js";
import Employer from "../models/Employer.js";
import EmployerSubscription from "../models/EmployerSubscription.js";
import EmployerPayment from "../models/EmployerPayment.js";
import {
  getActiveSubscriptionPaymentProvider,
} from "../config/paymentProvider.js";

import {
  bachsCheckoutReturnUrls, createBachsCheckoutSession, getBachsProduct, getBachsFeePreference,
} from "../utils/bachs.js";

import { isIntroCheckoutUrl } from "../services/introProviders.js";
import { requestFlutterwaveHostedCheckout } from "../services/discountCheckoutGateway.js";
import { flutterwaveLinkExpiry } from "../services/pendingPaymentGateway.js";
import { checkExisting, closePendingPayment } from "../services/pendingPayment.js";

const respondLifecycleError = (error, res, next) => {
  if (typeof error.code === "string" && error.code.startsWith("SUBSCRIPTION_")) {
    return res.status(error.status || 503).json({ success: false, code: error.code, message: error.message });
  }
  next(error);
};

// Share only concurrent catalogue reads. Never cache a previous successful validation.
let productCheck;
async function validateTalentProduct(price) {
  productCheck ??= Promise.all([getBachsProduct(price.bachsProductId), getBachsFeePreference()])
    .finally(() => { productCheck = undefined; });
  const [product, fee] = await productCheck.catch(() => []);
  if (product?.id !== price.bachsProductId || product.status !== "active" || product.price?.currency !== price.currency ||
      Number(product.price.amount) !== price.amount || product.price.price_type !== "fixed" || product.trial_period ||
      product.billing_cycle?.interval !== "month" || product.billing_cycle.frequency !== 1 || fee !== "org_pays") {
    throw Object.assign(new Error("Public Listing billing settings are unavailable."), {
      status: 503, code: "SUBSCRIPTION_CHECKOUT_CONFIGURATION",
    });
  }
}

async function launchSubscriptionCheckout({ retryRef, switchRef, role, account, plan, price, provider, txRef }) {
  const employer = role === "employer";
  const prefix = employer ? "/employer/payment" : "/payment";
  const callback = employer ? "/api/payments/employer/payment/callback" : "/api/payments/callback";
  const providerReady = provider === "flutterwave"
    ? Boolean(process.env.FLW_SECRET_KEY)
    : /^sk_(sandbox|live)_/.test(process.env.BACHS_API_KEY?.trim() || "");
  const base = provider === "flutterwave" ? process.env.BACKEND_URL : process.env.FRONTEND_URL;
  let redirect;
  try {
    redirect = new URL(provider === "flutterwave" ? callback : `${prefix}/success`, base);
    if (!["http:", "https:"].includes(redirect.protocol) || redirect.username || redirect.password) throw new Error();
  } catch {
    throw Object.assign(new Error("The payment return URL is unavailable."), { status: 503, code: "SUBSCRIPTION_CHECKOUT_CONFIGURATION" });
  }
  if (!providerReady) throw Object.assign(new Error("The payment provider is unavailable."), { status: 503, code: "SUBSCRIPTION_CHECKOUT_CONFIGURATION" });

  if (!employer && provider === "bachs") await validateTalentProduct(price);
  const payment = await initiateSubscriptionCheckout({
    checkExisting, retryRef, switchRef, role, accountId: account._id, plan, txRef, amount: price.amount, currency: price.currency, provider,
    ...(provider === "bachs" ? { providerProductId: price.bachsProductId } : { paymentPlanId: price.paymentPlanId }),
  });
  if (payment.reused) return payment;
  const Payment = employer ? EmployerPayment : TalentPayment;
  // Bachs Sandbox rejects loopback return URLs. Its hosted completion page
  // can finish independently, and the customer can refresh from QNDUIT.

  const customer = { email: account.email, name: (employer ? account.displayName : account.fullName) ||
    `${account.firstName || ""} ${account.lastName || ""}`.trim() };
  let fields;
  try {
    if (provider === "bachs") {
      const checkout = await createBachsCheckoutSession({
        product_cart: [{ product_id: price.bachsProductId, quantity: 1 }],
        billing_currency: price.currency, payment_method_types: ["USD_CARD"], customer, reference: txRef,
        ...bachsCheckoutReturnUrls(redirect.href, new URL(`${prefix}/cancelled`, base).href),
        metadata: { role, accountId: String(account._id), plan, txRef },
      }, { idempotencyKey: `qnduit-checkout-${txRef}` });
      if (typeof checkout.checkout_id !== "string" || !checkout.checkout_id) throw new Error();
      fields = { providerCheckoutId: checkout.checkout_id };
      if (isIntroCheckoutUrl(provider, checkout.checkout_url)) {
        fields["metadata.checkoutUrl"] = checkout.checkout_url;
        fields["metadata.checkoutInitialized"] = true;
      }
    } else {
      const expires = flutterwaveLinkExpiry();
      const reply = await requestFlutterwaveHostedCheckout({
        tx_ref: txRef, amount: price.amount, currency: price.currency, payment_plan: price.paymentPlanId,
        payment_options: "card", link_expiration: expires.toISOString(), redirect_url: redirect.href,
        customer: { ...customer, phone_number: account.phone || undefined },
        customizations: { title: employer ? "Qnduit Employer Plan" : "Qnduit Talent Plan", description: `${plan} subscription` },
        meta: { [`${role}Id`]: String(account._id), plan, txRef },
        configurations: { session_duration: 10, max_retry_attempt: 5 },
      });
      if (reply.state === "rejected") {
        await closePendingPayment({ role, accountId: account._id, payment: { _id: payment.paymentId, txRef, provider } });
        throw Object.assign(new Error("The payment provider rejected checkout. Try again."), { status: 503, code: "SUBSCRIPTION_CHECKOUT_REJECTED" });
      }
      if (reply.state !== "ready" || !isIntroCheckoutUrl(provider, reply.checkoutUrl)) throw new Error();
      fields = { "metadata.checkoutUrl": reply.checkoutUrl, "metadata.checkoutExpiresAt": expires, "metadata.checkoutCardOnly": true };
    }

    const save = session => Payment.updateOne({ txRef, provider, "metadata.collectionClosed": { $ne: true } },
      { $set: fields, $unset: { "metadata.launchingUntil": 1 } }, { session });
    const selected = provider === "bachs"
      ? await withSubscriptionLifecycleTransaction(role, account._id, async ({ state, session }) => {
        // Preserve the session ID even if an earlier payment won during the provider call.
        const saved = await save(session);
        return saved.matchedCount === 1 && String(state.pendingPayment) === payment.paymentId;
      }, { allowMissingAccount: true })
      : (await save(null)).matchedCount === 1;
    if (!selected || !fields["metadata.checkoutUrl"]) throw new Error();
    return { success: true, provider, checkoutUrl: fields["metadata.checkoutUrl"], txRef };
  } catch (error) {
    if (provider === "bachs") await Payment.updateOne({ txRef, provider }, { $unset: { "metadata.launchingUntil": 1 } });
    if (error.code === "SUBSCRIPTION_CHECKOUT_REJECTED") throw error;
    throw Object.assign(new Error("Checkout could not be confirmed. Refresh Payment Status before trying again."), {
      status: 503, code: "SUBSCRIPTION_CHECKOUT_UNCONFIRMED",
    });
  }
}

// CREATE TALENT CHECKOUT

export const createCheckoutSession = async (
  req,
  res,
  next
) => {
  try {
    if (req.user.role !== "talent") return res.status(403).json({ message: "Talent account required." });
    const talentId = req.user._id;
    const { plan } = req.body;

    // FREE PLAN

    if (plan === "free") {
      await selectUnpaidSubscription({ role: "talent", accountId: talentId, plan });

      return res.json({
        success: true,
        free: true,
        redirectUrl:
          `${process.env.FRONTEND_URL}/talent-dashboard`,
      });
    }

    // VALIDATE PAID PLAN

    const selectedPlan = Object.hasOwn(TALENT_PLANS, plan) ? TALENT_PLANS[plan] : null;

    if (!selectedPlan) {
      return res.status(400).json({
        success: false,
        message: "Invalid payment plan",
      });
    }

    if (req.body.expectedMinor !== Math.round(selectedPlan.amount * 100)) {
      return res.status(409).json({ message: "Reload checkout to review the current monthly price." });
    }
    const provider = getActiveSubscriptionPaymentProvider();

    if (provider === "flutterwave" && !selectedPlan.paymentPlanId) {
      return res.status(500).json({
        success: false,
        message: "Flutterwave talent payment plan is not configured.",
      });
    }

    if (provider === "bachs" && !selectedPlan.bachsProductId) {
      return res.status(500).json({
        success: false,
        message: "Bachs talent product is not configured.",
      });
    }

    // GET TALENT

    const talent = await Talent.findById(talentId);

    if (!talent) {
      return res.status(404).json({
        success: false,
        message: "Talent not found",
      });
    }

    if (!talent.isVerified) {
      return res.status(403).json({
        success: false,
        message: "Please verify your email first",
      });
    }

    // UNIQUE TRANSACTION REFERENCE

    const txRef =
      `QND-TAL-${talent._id}-${Date.now()}-${crypto
        .randomBytes(4)
        .toString("hex")}`;

    return res.json(await continueCheckoutSelection({
      user: req.user, merchant: req.app.locals.introOfferMerchant, type: "subscription", plan, retryRef: req.body.retryRef,
    }, switchRef => launchSubscriptionCheckout({ retryRef: req.body.retryRef, switchRef, role: "talent", account: talent, plan, price: selectedPlan, provider, txRef })));
  } catch (error) {
    console.error(
      "TALENT checkout initialization error:",
      error.response?.data ||
        error.message
    );

    respondLifecycleError(error, res, next);
  }
};

// TALENT FLUTTERWAVE CALLBACK

export const talentFlutterwaveCallback = async (
  req,
  res,
  next
) => {
  try {
    const {
      tx_ref,
      transaction_id,
    } = req.query;

    const signupRedirect = await signupIntroReturn({
      role: "talent", txRef: tx_ref, transactionId: transaction_id, checkoutId: req.query.checkout_id, cancelled: req.query.cancelled, merchant: req.app.locals.introOfferMerchant,
    });
    if (signupRedirect) return res.redirect(signupRedirect);

    if (!tx_ref || !transaction_id) {
      return res.redirect(
        `${process.env.FRONTEND_URL}/payment/cancelled`
      );
    }

    const payment = await TalentPayment.findOne({
      txRef: tx_ref,
      provider: "flutterwave",
    });

    if (!payment) {
      return res.redirect(
        `${process.env.FRONTEND_URL}/payment/cancelled`
      );
    }

    const response = await flutterwave.get(
      `/transactions/${encodeURIComponent(transaction_id)}/verify`
    );

    const transaction =
      response.data?.data;

    if (payment.metadata?.introRenewalRef) {
      const matchedId = transaction?.id != null && String(transaction.id) === String(transaction_id);
      if (matchedId) await settleVerifiedIntroRenewal({
        role: "talent", paymentId: payment._id, offerRef: payment.metadata.introRenewalRef, transaction,
        gateway: introMerchantFor(req.app.locals.introOfferMerchant, "flutterwave")?.renewals,
      });
      return res.redirect(`${process.env.FRONTEND_URL}/talent-dashboard/my-plan`);
    }

    if (payment.type === "subscription_intro") {
      const matchedId = transaction?.id != null && String(transaction.id) === String(transaction_id);
      const result = matchedId ? await activateVerifiedIntro({
        role: "talent", paymentId: payment._id, txRef: payment.txRef, transaction,
        merchant: req.app.locals.introOfferMerchant,
      }) : { activated: false };
      return res.redirect(`${process.env.FRONTEND_URL}/payment/${result.activated ? "success" : "cancelled"}`);
    }

    if (transaction?.tx_ref === payment.txRef && String(transaction.id) === String(transaction_id) &&
        ["pending", "processing"].includes(transaction.status)) {
      return res.redirect(`${process.env.FRONTEND_URL}/talent-dashboard/my-plan`);
    }

    if (
      !transaction ||
      transaction.status !== "successful" ||
      transaction.tx_ref !== payment.txRef || String(transaction.id) !== String(transaction_id) ||
      (!payment.metadata?.discountCheckoutAttemptId &&
        (transaction.currency !== payment.currency || Number(transaction.amount) < Number(payment.amount)))
    ) {
      await recordFailedSubscriptionPayment({ role: "talent", paymentId: payment._id });

      return res.redirect(
        `${process.env.FRONTEND_URL}/payment/cancelled`
      );
    }

    const activation = await activateTalentPayment(payment, transaction);

    return res.redirect(
      `${process.env.FRONTEND_URL}/payment/success${activation.activated ? "" : "?activation=blocked"}`
    );
  } catch (error) {
    if (error.isAxiosError) return res.redirect(`${process.env.FRONTEND_URL}/talent-dashboard/my-plan`);
    console.error("Flutterwave talent callback error:", error.code ?? "verification_error");

    respondLifecycleError(error, res, next);
  }
};

// ACTIVATE TALENT PAYMENT

export const activateTalentPayment = (payment, transaction) =>
  activateVerifiedSubscription({ role: "talent", paymentId: payment._id, transaction });

// Get Talent Subscription
export const getMySubscription = async (req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  try {
    if (req.user.role !== "talent") {
      return res.status(403).json({ message: "Talent account required." });
    }
    const subscription = await TalentSubscription.findOne({
      talent: req.user._id,
    });

    const publication = await resolveTalentPublication(req.user._id);
    // Match the existing downgrade reader's projected activation evidence.
    const evidence = publication.subscriptionStatus.paidEligible
      ? await loadSubscriptionEvidence({ role: "talent", accountId: req.user._id })
      : null;
    const [pendingDowngrade, introBilling] = evidence
      ? await Promise.all([
        currentPendingDowngrade({ role: "talent", accountId: req.user._id, subscription: evidence.subscription }),
        getIntroBilling("talent", req.user._id, evidence),
      ])
      : [null, null];
    res.json({
      success: true,
      accountId: String(req.user._id),
      subscription,
      ...publication,
      subscriptionStatus: { ...publication.subscriptionStatus, introBilling,
        standardMonthlyMinor: evidence?.payment?.type === "subscription" && !evidence.subscription.grantAttemptId
          ? evidence.payment.metadata?.recurringTerms?.amountMinor ?? Math.round(evidence.payment.amount * 100) : null },
      pendingDowngrade,
    });
  } catch (error) {
    respondLifecycleError(error, res, next);
  }
};

// CREATE EMPLOYER CHECKOUT SESSION

export const createEmployerCheckoutSession = async (
  req,
  res,
  next
) => {
  try {
    if (req.user.role !== "employer") return res.status(403).json({ message: "Employer account required." });
    if (req.body && (Object.hasOwn(req.body, "requestId") || Object.hasOwn(req.body, "previewToken"))) return createEmployerUpgradeCheckout(req, res, next);
    const employerId = req.user._id;
    const { plan } = req.body;

    const selectedPlan = Object.hasOwn(EMPLOYER_PLANS, plan) ? EMPLOYER_PLANS[plan] : null;

    if (!selectedPlan) {
      return res.status(400).json({
        success: false,
        message: "Invalid employer payment plan",
      });
    }

    const provider = getActiveSubscriptionPaymentProvider();

    if (provider === "flutterwave" && !selectedPlan.paymentPlanId) {
      return res.status(500).json({
        success: false,
        message: `Flutterwave ${plan} payment plan is not configured.`,
      });
    }

    if (provider === "bachs" && !selectedPlan.bachsProductId) {
      return res.status(500).json({
        success: false,
        message: `Bachs ${plan} product is not configured.`,
      });
    }

    const employer = await Employer.findById(employerId);

    if (!employer) {
      return res.status(404).json({
        success: false,
        message: "Employer not found",
      });
    }

    if (!employer.isVerified) {
      return res.status(403).json({
        success: false,
        message: "Please verify your email first",
      });
    }

    // Unique Flutterwave transaction reference
    const txRef = `QND-EMP-${employer._id}-${Date.now()}-${crypto
      .randomBytes(4)
      .toString("hex")}`;

    return res.json(await continueCheckoutSelection({
      user: req.user, merchant: req.app.locals.introOfferMerchant, type: "subscription", plan, retryRef: req.body.retryRef,
    }, switchRef => launchSubscriptionCheckout({ retryRef: req.body.retryRef, switchRef, role: "employer", account: employer, plan, price: selectedPlan, provider, txRef })));
  } catch (error) {
    console.error(
      "EMPLOYER checkout initialization error:",
      error.response?.data || error.message
    );

    respondLifecycleError(error, res, next);
  }
};

// EMPLOYER FLUTTER CALLBAACK

export async function employerIntroCallback(req, res) {
  res.set("Cache-Control", "no-store");
  const redirect = await signupIntroReturn({
    role: "employer", expectedProvider: "bachs", txRef: req.query.tx_ref,
    checkoutId: req.query.checkout_id, merchant: req.app.locals.introOfferMerchant,
  });
  return res.redirect(redirect ?? new URL("/dashboard/packages", process.env.FRONTEND_URL).href);
}

export const employerFlutterwaveCallback = async (
  req,
  res,
  next
) => {
  try {
    const {
      tx_ref,
      transaction_id,
    } = req.query;

    const signupRedirect = await signupIntroReturn({
      role: "employer", txRef: tx_ref, transactionId: transaction_id, checkoutId: req.query.checkout_id, cancelled: req.query.cancelled, merchant: req.app.locals.introOfferMerchant,
    });
    if (signupRedirect) return res.redirect(signupRedirect);

    if (!tx_ref || !transaction_id) {
      return res.redirect(
        `${process.env.FRONTEND_URL}/employer/payment/cancelled`
      );
    }

    const payment = await EmployerPayment.findOne({
      txRef: tx_ref,
      provider: "flutterwave",
    });

    if (!payment) {
      return res.redirect(
        `${process.env.FRONTEND_URL}/employer/payment/cancelled`
      );
    }

    // Always verify with Flutterwave
    const response = await flutterwave.get(
      `/transactions/${encodeURIComponent(transaction_id)}/verify`
    );

    const transaction = response.data?.data;

    if (payment.metadata?.introRenewalRef) {
      const matchedId = transaction?.id != null && String(transaction.id) === String(transaction_id);
      if (matchedId) await settleVerifiedIntroRenewal({
        role: "employer", paymentId: payment._id, offerRef: payment.metadata.introRenewalRef, transaction,
        gateway: introMerchantFor(req.app.locals.introOfferMerchant, "flutterwave")?.renewals,
      });
      return res.redirect(`${process.env.FRONTEND_URL}/dashboard/packages`);
    }

    if (payment.type === "subscription_intro") {
      const matchedId = transaction?.id != null && String(transaction.id) === String(transaction_id);
      const result = matchedId ? await activateVerifiedIntro({
        role: "employer", paymentId: payment._id, txRef: payment.txRef, transaction,
        merchant: req.app.locals.introOfferMerchant,
      }) : { activated: false };
      return res.redirect(`${process.env.FRONTEND_URL}/employer/payment/${result.activated ? "success" : "cancelled"}`);
    }

    if (transaction?.tx_ref === payment.txRef && String(transaction.id) === String(transaction_id) &&
        ["pending", "processing"].includes(transaction.status)) {
      return res.redirect(`${process.env.FRONTEND_URL}/dashboard/packages`);
    }

    if (
      !transaction ||
      transaction.status !== "successful" ||
      transaction.tx_ref !== payment.txRef || String(transaction.id) !== String(transaction_id) ||
      (!payment.metadata?.discountCheckoutAttemptId &&
        (transaction.currency !== payment.currency || Number(transaction.amount) < Number(payment.amount)))
    ) {
      await recordFailedSubscriptionPayment({ role: "employer", paymentId: payment._id });

      return res.redirect(
        `${process.env.FRONTEND_URL}/employer/payment/cancelled`
      );
    }

    const activation = await activateEmployerPayment(payment, transaction);

    return res.redirect(
      `${process.env.FRONTEND_URL}/employer/payment/success${activation.activated ? "" : "?activation=blocked"}`
    );
  } catch (error) {
    if (error.isAxiosError) return res.redirect(`${process.env.FRONTEND_URL}/dashboard/packages`);
    console.error(
      "Flutterwave employer callback error:",
      error.response?.data || error.message
    );

    respondLifecycleError(error, res, next);
  }
};

// ACTIVATE EMPLOYER SUBSCRIPTION

export const activateEmployerPayment = (payment, transaction) =>
  activateVerifiedSubscription({ role: "employer", paymentId: payment._id, transaction });

// GET EMPLOYER SUBSCRIPTION

export const getEmployerSubscription = async (
  req,
  res,
  next
) => {
  try {
    res.set("Cache-Control", "private, no-store");
    if (req.user.role !== "employer") return res.status(403).json({ success: false, message: "Employer account required." });
    return res.json({ success: true, ...await getEmployerPlan(req.user._id) });
  } catch (error) {
    if (error.code === "AUTH_ACCOUNT_MISSING") return res.status(401).json({ success: false, code: error.code, message: error.message });
    respondLifecycleError(error, res, next);
  }
};

// CANCEL EMPLOYER SUBSCRIPTION

/*export const cancelEmployerSubscription = async (
  req,
  res,
  next
) => {
  try {
    const subscription =
      await EmployerSubscription.findOne({
        employer: req.user._id,
        status: {
          $in: [
            "active",
            "trialing",
            "past_due",
          ],
        },
      });

    if (!subscription) {
      return res.status(404).json({
        success: false,
        message: "Active subscription not found",
      });
    }

    const updatedSubscription =
      await stripe.subscriptions.update(
        subscription.stripeSubscriptionId,
        {
          cancel_at_period_end: true,
        }
      );

    subscription.cancelAtPeriodEnd = true;

    await subscription.save();

    return res.json({
      success: true,
      message:
        "Subscription will be cancelled at the end of the current billing period",
      subscription: updatedSubscription,
    });
  } catch (error) {
    next(error);
  }
};

// RESUME EMPLOYER SUBSCRIPTION

export const resumeEmployerSubscription = async (
  req,
  res,
  next
) => {
  try {
    const subscription =
      await EmployerSubscription.findOne({
        employer: req.user._id,
        stripeSubscriptionId: {
          $exists: true,
        },
      });

    if (!subscription) {
      return res.status(404).json({
        success: false,
        message: "Subscription not found",
      });
    }

    const updatedSubscription =
      await stripe.subscriptions.update(
        subscription.stripeSubscriptionId,
        {
          cancel_at_period_end: false,
        }
      );

    subscription.cancelAtPeriodEnd = false;

    await subscription.save();

    return res.json({
      success: true,
      message:
        "Subscription cancellation has been reversed",
      subscription: updatedSubscription,
    });
  } catch (error) {
    next(error);
  }
};*/

// EMPLOYER PAY LATER

export const employerPayLater = async (req, res, next) => {
  try {
    if (req.user.role !== "employer") return res.status(403).json({ message: "Employer account required." });
    const employerId = req.user._id;
    const { plan } = req.body;

    if (!plan || !["bronze", "silver", "platinum"].includes(plan)) {
      return res.status(400).json({
        success: false,
        message: "Invalid employer plan",
      });
    }

    await selectUnpaidSubscription({ role: "employer", accountId: employerId, plan });

    return res.json({
      success: true,
      message: "Plan selected. Payment can be completed later.",
      plan,
      redirectUrl: `${process.env.FRONTEND_URL}/dashboard`,
    });
  } catch (error) {
    respondLifecycleError(error, res, next);
  }
};
