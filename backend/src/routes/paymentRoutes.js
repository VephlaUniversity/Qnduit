import express from "express";

import {
  createCheckoutSession,
  getMySubscription,
  talentFlutterwaveCallback,

  createEmployerCheckoutSession,
  // employerFlutterwaveCallback,
  getEmployerSubscription,
  employerPayLater
} from "../controllers/paymentController.js";
import {
  previewOwnCancellation,
  confirmOwnCancellation,
} from "../controllers/userSubscriptionCancellationController.js";

import { protect, authorize } from "../middleware/authMiddleware.js";
import { getOwnPlanRequests, submitOwnPlanRequest } from "../controllers/employerPlanRequestController.js";
import { getCheckoutPrice, quoteDiscount } from "../controllers/discountQuoteController.js";
import { reserveDiscount } from "../controllers/discountReservationController.js";
import { activateZeroDiscountCheckout, createDiscountCheckout, getDiscountCheckout } from "../controllers/discountCheckoutController.js";

import { releaseDiscount } from "../controllers/discountReleaseController.js";

import { stopIntroRenewal } from "../services/introRenewal.js";
import { getIntroOffer, getSignupIntroStatus, startIntroCheckout } from "../services/introOffer.js";

import { checkExisting, pendingPaymentStatus, refreshPendingPayment } from "../services/pendingPayment.js";

const router = express.Router();
const introAccess = [protect, authorize("talent", "employer")];
const introTarget = req => ({
  role: req.user.role, accountId: req.user._id, merchant: req.app.locals.introOfferMerchant,
});
router.post("/intro-renewal/cancel", ...introAccess, async (req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  try {
    return res.json(await stopIntroRenewal({ role: req.user.role, accountId: req.user._id }));
  } catch (error) {
    if (typeof error.code === "string" && error.code.startsWith("SUBSCRIPTION_")) {
      return res.status(error.status).json({ code: error.code, message: error.message });
    }
    return next(error);
  }
});
router.get("/intro-offer", ...introAccess, async (req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  try {
    return res.json(await getIntroOffer(introTarget(req)));
  } catch (error) {
    return next(error);
  }
});
router.get("/intro-checkout/status", ...introAccess, async (req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  try {
    const status = await getSignupIntroStatus({ ...introTarget(req), txRef: req.query.ref });
    return status ? res.json(status) : res.status(404).json({ code: "INTRO_ATTEMPT_NOT_FOUND" });
  } catch (error) {
    return next(error);
  }
});
router.post("/intro-checkout", ...introAccess, async (req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  try {
    const { accepted, termsVersion, renewalPlan, signup } = req.body ?? {};
    return res.json(await startIntroCheckout({ checkExisting, ...introTarget(req), retryRef: req.body?.retryRef, accepted, termsVersion, renewalPlan, signup: signup === true }));
  } catch (error) {
    if (typeof error.code === "string" && (error.code.startsWith("INTRO_") || error.code === "SUBSCRIPTION_PAYMENT_UNRESOLVED")) {
      return res.status(error.status).json({ code: error.code, message: error.message });
    }
    return next(error);
  }
});
const discountAccess = [
  (req, res, next) => { res.set("Cache-Control", "private, no-store"); next(); },
  protect, authorize("talent", "employer"),
];
router.get("/pending-payment", ...discountAccess, async (req, res, next) => {
  try { return res.json(await pendingPaymentStatus(req.user)); }
  catch (error) { return next(error); }
});
router.post("/pending-payment/refresh", ...discountAccess, async (req, res, next) => {
  try { return res.json(await refreshPendingPayment(req.user, req.app.locals.introOfferMerchant)); }
  catch (error) { return next(error); }
});
router.get("/checkout-price", ...discountAccess, getCheckoutPrice);
router.post("/discount-quote", ...discountAccess, quoteDiscount);
router.post("/discount-reservation", ...discountAccess, reserveDiscount);
router.post("/discount-reservation/release", ...discountAccess, releaseDiscount);
router.get("/discount-checkout", ...discountAccess, getDiscountCheckout);
router.post("/discount-checkout", ...discountAccess, createDiscountCheckout);
router.post("/discount-checkout/activate-zero", ...discountAccess, activateZeroDiscountCheckout);
router.get("/employer/plan-requests", protect, getOwnPlanRequests);
router.post("/employer/plan-requests", protect, submitOwnPlanRequest);

// Talent Routes
router.post(
  "/create-checkout",
  protect,
  createCheckoutSession
);

router.get(
  "/subscription",
  protect,
  getMySubscription
);

router.get("/callback", talentFlutterwaveCallback);

// Employers Routes

router.post(
  "/employer/create-checkout",
  protect,
  createEmployerCheckoutSession
);

/* router.get(
  "/employer/payment/callback",
  employerFlutterwaveCallback
); */

router.get(
  "/employer/subscription",
  protect,
  getEmployerSubscription
);

router.post(
  "/employer/pay-later",
  protect,
  employerPayLater
);

// All User Routes

router.get(
  "/cancellation/preview",
  protect,
  previewOwnCancellation,
);

router.post(
  "/cancellation",
  protect,
  confirmOwnCancellation,
);

export default router;
