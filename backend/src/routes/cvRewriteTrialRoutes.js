
import express from "express";

import {
  protectTrialOrigin,
  verifyTrialTurnstile,
  requireCvRewriteTrialSession,
  requireCvRewriteTrialCsrf,
} from "../middleware/cvRewriteTrialProtection.js";

import {
  createCvRewriteTrialSession,
  getCvRewriteTrialStatus,
} from "../controllers/cvRewriteTrialSessionController.js";

import {
  generateAnonymousCvRewrite,
} from "../controllers/cvRewriteTrialController.js";

import {
  getAnonymousCvRewrite,
  editAnonymousCvRewrite,
  exportAnonymousCvRewrite,
  getAnonymousCvRewriteAttemptStatus,
} from "../controllers/cvRewriteTrialResultController.js";

import {
  cvTrialSessionIpLimit,
  cvTrialSessionSubnetLimit,
  cvTrialGenerateIpLimit,
  cvTrialGenerateSubnetLimit,
} from "../middleware/cvRewriteTrialRateLimit.js";

import {
  cvRewriteTrialCapacity,
} from "../middleware/cvRewriteTrialCapacity.js";

import {
  uploadCvRewriteTrialFile,
} from "../middleware/cvRewriteTrialUpload.js";

const router = express.Router();

router.use(protectTrialOrigin);

router.post(
  "/session",
  cvTrialSessionIpLimit,
  cvTrialSessionSubnetLimit,
  verifyTrialTurnstile("cv_trial_session"),
  createCvRewriteTrialSession
);

router.get(
  "/status",
  requireCvRewriteTrialSession,
  getCvRewriteTrialStatus
);

router.post(
  "/generate",
  cvTrialGenerateIpLimit,
  cvTrialGenerateSubnetLimit,
  requireCvRewriteTrialSession,
  requireCvRewriteTrialCsrf,
  verifyTrialTurnstile("cv_trial_generate"),
  cvRewriteTrialCapacity,
  uploadCvRewriteTrialFile,
  generateAnonymousCvRewrite
);

router.get(
  "/attempts/:attemptId",
  requireCvRewriteTrialSession,
  getAnonymousCvRewriteAttemptStatus
);

router.get(
  "/rewrites/:rewriteId",
  requireCvRewriteTrialSession,
  getAnonymousCvRewrite
);

router.patch(
  "/rewrites/:rewriteId",
  requireCvRewriteTrialSession,
  requireCvRewriteTrialCsrf,
  editAnonymousCvRewrite
);

router.get(
  "/rewrites/:rewriteId/export/:format",
  requireCvRewriteTrialSession,
  exportAnonymousCvRewrite
);

export default router;
