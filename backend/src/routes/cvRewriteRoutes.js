
import express from "express";

import {
  protect,
  authorize,
} from "../middleware/authMiddleware.js";

import {
  requireCvRewriteAccess,
  cvRewriteLimit,
  cvRewriteCapacity,
  generateCvRewrite,
  getCvRewriteHistory,
  getCvRewrite,
  editCvRewrite,
  exportCvRewrite
} from "../controllers/cvRewriteController.js";

const router = express.Router();

router.get(
  "/",
  protect,
  authorize("talent"),
  requireCvRewriteAccess,
  getCvRewriteHistory
);

router.get(
  "/:rewriteId",
  protect,
  authorize("talent"),
  requireCvRewriteAccess,
  getCvRewrite
);

router.post(
  "/generate",
  protect,
  authorize("talent"),
  requireCvRewriteAccess,
  cvRewriteLimit,
  cvRewriteCapacity,
  generateCvRewrite
);

router.patch(
  "/:rewriteId",
  protect,
  authorize("talent"),
  requireCvRewriteAccess,
  editCvRewrite
);

router.get(
  "/:rewriteId/export/:format",
  protect,
  authorize("talent"),
  requireCvRewriteAccess,
  exportCvRewrite
);

export default router;
