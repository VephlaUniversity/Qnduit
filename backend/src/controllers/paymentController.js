import { EMPLOYER_PLANS } from "../config/employerPlans.js";
import { TALENT_PLANS } from "../config/talentPlans.js";
import { createEmployerUpgradeCheckout } from "./employerUpgradeController.js";
import { getEmployerPlan } from "../services/employerPlan.js";
import process from "node:process";
import { initiateSubscriptionCheckout, activateVerifiedSubscription, recordFailedSubscriptionPayment, currentPendingDowngrade, selectUnpaidSubscription } from "../services/subscriptionLifecycle.js";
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
  createBachsCheckoutSession,
} from "../utils/bachs.js";

const respondLifecycleError = (error, res, next) => {
  if (typeof error.code === "string" && error.code.startsWith("SUBSCRIPTION_")) {
    return res.status(error.status || 503).json({ success: false, code: error.code, message: error.message });
  }
  next(error);
};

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

    // CREATE PENDING PAYMENT WITH THE SELECTED PROVIDER

    await initiateSubscriptionCheckout({
      role: "talent",
      accountId: talent._id,
      plan,
      txRef,
      amount: selectedPlan.amount,
      currency: selectedPlan.currency,
      provider,
      ...(provider === "bachs"
        ? { providerProductId: selectedPlan.bachsProductId }
        : { paymentPlanId: selectedPlan.paymentPlanId }),
    });

    // BACHS CHECKOUT

    if (provider === "bachs") {
      const fullName =
        talent.fullName ||
        `${talent.firstName || ""} ${talent.lastName || ""}`.trim();

      const checkout = await createBachsCheckoutSession(
        {
          product_cart: [
            {
              product_id: selectedPlan.bachsProductId,
              quantity: 1,
            },
          ],

          billing_currency: selectedPlan.currency,

          payment_method_types: ["USD_CARD"],

          customer: {
            email: talent.email,
            name: fullName,
          },

          reference: txRef,

          success_url:
            `${process.env.FRONTEND_URL}/payment/success`,

          cancel_url:
            `${process.env.FRONTEND_URL}/payment/cancelled`,

          metadata: {
            role: "talent",
            accountId: String(talent._id),
            plan,
            txRef,
          },
        },
        {
          idempotencyKey: `qnduit-checkout-${txRef}`,
        }
      );

      // SAVE THE PROVIDER CHECKOUT ID FOR RECONCILIATION

      const savedCheckout = await TalentPayment.updateOne(
        {
          txRef,
          provider: "bachs",
        },
        {
          $set: {
            providerCheckoutId: checkout.checkout_id,
          },
        }
      );

      if (savedCheckout.matchedCount !== 1) {
        throw new Error(
          "Bachs checkout was created, but its ID could not be linked to the talent payment."
        );
      }

      return res.json({
        success: true,
        checkoutUrl: checkout.checkout_url,
        txRef,
      });
    }

    // FLUTTERWAVE CHECKOUT

    const response = await flutterwave.post(
      "/payments",
      {
        tx_ref: txRef,
        amount: selectedPlan.amount,
        currency: selectedPlan.currency,
        payment_plan: selectedPlan.paymentPlanId,

        redirect_url:
          `${process.env.BACKEND_URL}/api/payments/callback`,

        customer: {
          email: talent.email,
          name:
            talent.fullName ||
            `${talent.firstName || ""} ${talent.lastName || ""}`.trim(),
          phonenumber: talent.phone || undefined,
        },

        customizations: {
          title: "Qnduit Talent Plan",
          description: "Qnduit Public Talent Plan",
        },

        meta: {
          talentId: talent._id.toString(),
          plan,
          txRef,
        },

        configurations: {
          session_duration: 10,
          max_retry_attempt: 5,
        },
      }
    );

    return res.json({
      success: true,
      checkoutUrl: response.data?.data?.link,
      txRef,
    });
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

    if (
      !transaction ||
      transaction.status !== "successful" ||
      transaction.tx_ref !== payment.txRef ||
      (payment.metadata?.discountCheckoutAttemptId
        ? String(transaction.id) !== String(transaction_id)
        : (transaction.currency !== payment.currency || Number(transaction.amount) < Number(payment.amount)))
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
      subscriptionStatus: { ...publication.subscriptionStatus, introBilling },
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

    const fullName =
      employer.displayName ||
      `${employer.firstName || ""} ${employer.lastName || ""}`.trim();

    // CREATE PENDING PAYMENT WITH THE SELECTED PROVIDER

    await initiateSubscriptionCheckout({
      role: "employer",
      accountId: employer._id,
      plan,
      txRef,
      amount: selectedPlan.amount,
      currency: selectedPlan.currency,
      provider,
      ...(provider === "bachs"
        ? { providerProductId: selectedPlan.bachsProductId }
        : { paymentPlanId: selectedPlan.paymentPlanId }),
    });

    // BACHS CHECKOUT

    if (provider === "bachs") {
      const checkout = await createBachsCheckoutSession(
        {
          product_cart: [
            {
              product_id: selectedPlan.bachsProductId,
              quantity: 1,
            },
          ],

          billing_currency: selectedPlan.currency,

          payment_method_types: ["USD_CARD"],

          customer: {
            email: employer.email,
            name: fullName,
          },

          reference: txRef,

          success_url:
            `${process.env.FRONTEND_URL}/employer/payment/success`,

          cancel_url:
            `${process.env.FRONTEND_URL}/employer/payment/cancelled`,

          metadata: {
            role: "employer",
            accountId: String(employer._id),
            plan,
            txRef,
          },
        },
        {
          idempotencyKey: `qnduit-checkout-${txRef}`,
        }
      );

      const savedCheckout = await EmployerPayment.updateOne(
        {
          txRef,
          provider: "bachs",
        },
        {
          $set: {
            providerCheckoutId: checkout.checkout_id,
          },
        }
      );

      if (savedCheckout.matchedCount !== 1) {
        throw new Error(
          "Bachs checkout was created, but its ID could not be linked to the employer payment."
        );
      }

      return res.json({
        success: true,
        checkoutUrl: checkout.checkout_url,
        txRef,
      });
    }

    // EXISTING FLUTTERWAVE CHECKOUT

    const response = await flutterwave.post("/payments", {
      tx_ref: txRef,
      amount: selectedPlan.amount,
      currency: selectedPlan.currency,
      payment_plan: selectedPlan.paymentPlanId,

      redirect_url:
        `${process.env.BACKEND_URL}/api/payments/employer/payment/callback`,

      customer: {
        email: employer.email,
        name: fullName,
        phonenumber: employer.phone || undefined,
      },

      customizations: {
        title: "Qnduit Employer Plan",
        description: `${plan} employer plan`,
      },

      meta: {
        employerId: employer._id.toString(),
        plan,
        txRef,
      },

      configurations: {
        session_duration: 10,
        max_retry_attempt: 5,
      },
    });

    return res.json({
      success: true,
      checkoutUrl: response.data?.data?.link,
      txRef,
    });
  } catch (error) {
    console.error(
      "EMPLOYER checkout initialization error:",
      error.response?.data || error.message
    );

    respondLifecycleError(error, res, next);
  }
};

// EMPLOYER FLUTTER CALLBAACK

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

    if (
      !transaction ||
      transaction.status !== "successful" ||
      transaction.tx_ref !== payment.txRef ||
      (payment.metadata?.discountCheckoutAttemptId
        ? String(transaction.id) !== String(transaction_id)
        : (transaction.currency !== payment.currency || Number(transaction.amount) < Number(payment.amount)))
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
