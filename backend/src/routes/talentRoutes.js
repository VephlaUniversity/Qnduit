import { getPublicPortfolioMetadata } from "../controllers/portfolio/appearance/publicPortfolioMetadataController.js";
import { getPortfolioPreview } from "../controllers/portfolio/appearance/portfolioPreviewController.js";
import { ingestPortfolioEvent, getPortfolioAnalytics } from "../controllers/portfolio/portfolioAnalyticsController.js";
import { getPublicTalentCv } from "../controllers/publicTalentCvController.js";
import { getPortfolioAppearance, putPortfolioAppearance } from "../controllers/portfolio/appearance/portfolioAppearanceController.js";
import { requirePaidCoverOwner, putPortfolioCover, deletePortfolioCover, requirePaidSocialImageOwner, putPortfolioSocialImage, deletePortfolioSocialImage } from "../controllers/portfolio/appearance/portfolioCoverController.js";
import { portfolioCoverUpload, portfolioSocialImageUpload } from "../middleware/portfolioCoverUpload.js";
import express from "express";
import {
  registerTalent,
  recoverTalentPortfolioUsername,
  verifyTalentEmail,
  updateTalentProfile,
  selectTalentPlan,
  getTalentDashboard,
  getTalentProfile,
  getPublicTalentProfile,
  listPublicTalents,
  upload,
  talentUpload,
  searchTalentByEmail,
  uploadResume
} from "../controllers/talentController.js";
import {
  getPortfolioEngagement,
  updatePortfolioEngagement,
  getTalentEnquiries,
  updateTalentEnquiryStatus,
  submitPublicTalentEnquiry,
} from "../controllers/talentPortfolioEngagementController.js";
import {
  getTalentPortfolioVersions,
  getPortfolioVersionProjects,
  createTalentPortfolioVersion,
  updateTalentPortfolioVersion,
  publishTalentPortfolioVersion,
  unpublishTalentPortfolioVersion,
  deleteTalentPortfolioVersion,
  getPublicTalentPortfolioVersion,
  createUnlistedPortfolioLink,
  revokeUnlistedPortfolioLink,
  getUnlistedPortfolioVersion,
  getTalentPortfolioDisplay,
  updateTalentPortfolioDisplay,
} from "../controllers/talentPortfolioVersionController.js";

import {
  getPortfolioTestimonials,
  createPortfolioTestimonialRequest,
  submitPublicTalentTestimonial,
  approvePortfolioTestimonial,
  rejectPortfolioTestimonial,
  deletePortfolioTestimonial,
  getPortfolioCredentials,
  createPortfolioCredential,
  updatePortfolioCredential,
  deletePortfolioCredential,
} from "../controllers/talentPortfolioCredibilityController.js";

import { protect, authorize } from "../middleware/authMiddleware.js";

const router = express.Router();

router.get("/portfolio-appearance/preview", protect, authorize("talent"), getPortfolioPreview);
router.get("/portfolio-appearance", protect, authorize("talent"), getPortfolioAppearance);
router.put("/portfolio-appearance", protect, authorize("talent"), putPortfolioAppearance);
router.put("/portfolio-appearance/cover", protect, authorize("talent"), requirePaidCoverOwner, portfolioCoverUpload, putPortfolioCover);
router.delete("/portfolio-appearance/cover", protect, authorize("talent"), requirePaidCoverOwner, deletePortfolioCover);

router.put("/portfolio-appearance/social-image", protect, authorize("talent"), requirePaidSocialImageOwner, portfolioSocialImageUpload, putPortfolioSocialImage);
router.delete("/portfolio-appearance/social-image", protect, authorize("talent"), requirePaidSocialImageOwner, deletePortfolioSocialImage);

router.get("/portfolio-analytics", protect, authorize("talent"), getPortfolioAnalytics);
router.post("/public/:username/events", express.json({ limit: "2kb" }), ingestPortfolioEvent);

router.post("/register", registerTalent);

router.post("/verify", verifyTalentEmail);

router.post(
  "/portfolio-username",
  protect,
  authorize("talent"),
  recoverTalentPortfolioUsername,
);

router.post(
  "/resume",
  protect,
  authorize("talent"),
  upload.single("resume"),
  uploadResume
);

router.put(
  "/:id/profile",
  protect,
  authorize("talent"),
  updateTalentProfile
);

router.put("/:id/plan", protect, authorize("talent"), selectTalentPlan);

router.put(
  "/update",
  protect,
  authorize("talent"),
  talentUpload.fields([
    { name: "avatar", maxCount: 1 },
    { name: "introVideo", maxCount: 1 }
  ]),
  updateTalentProfile
);

router.get("/profile", protect, getTalentProfile);

router.get("/:id/dashboard", protect, authorize("talent"), getTalentDashboard);

router.get(
  "/search-by-email",
  protect,
  authorize("employer"),
  searchTalentByEmail
);

router.get("/public", listPublicTalents);

router.get("/public/:username/cvs/:cvId", getPublicTalentCv);
router.get("/public/:username/cvs/:cvId/file", getPublicTalentCv);
router.get("/public/:username/metadata", getPublicPortfolioMetadata);
router.get("/public/:username", getPublicTalentProfile);
router.get("/unlisted/:token", getUnlistedPortfolioVersion);
router.post("/portfolio-versions/:id/unlisted-link", protect, authorize("talent"), createUnlistedPortfolioLink);
router.delete("/portfolio-versions/:id/unlisted-link", protect, authorize("talent"), revokeUnlistedPortfolioLink);

// Paid Talent portfolio engagement settings
router.get(
  "/portfolio-engagement",
  protect,
  authorize("talent"),
  getPortfolioEngagement
);

router.put(
  "/portfolio-engagement",
  protect,
  authorize("talent"),
  updatePortfolioEngagement
);

// Paid Talent enquiry inbox
router.get(
  "/portfolio-enquiries",
  protect,
  authorize("talent"),
  getTalentEnquiries
);

router.patch(
  "/portfolio-enquiries/:id",
  protect,
  authorize("talent"),
  updateTalentEnquiryStatus
);

// Public portfolio contact form
router.post(
  "/public/:username/enquiries",
  submitPublicTalentEnquiry
);

// Paid Targeted Portfolio Versions

router.get(
  "/portfolio-versions",
  protect,
  authorize("talent"),
  getTalentPortfolioVersions
);

router.get(
  "/portfolio-versions/projects",
  protect,
  authorize("talent"),
  getPortfolioVersionProjects
);

router.post(
  "/portfolio-versions",
  protect,
  authorize("talent"),
  createTalentPortfolioVersion
);

router.patch(
  "/portfolio-versions/:id",
  protect,
  authorize("talent"),
  updateTalentPortfolioVersion
);

router.post(
  "/portfolio-versions/:id/publish",
  protect,
  authorize("talent"),
  publishTalentPortfolioVersion
);

router.post(
  "/portfolio-versions/:id/unpublish",
  protect,
  authorize("talent"),
  unpublishTalentPortfolioVersion
);

router.delete(
  "/portfolio-versions/:id",
  protect,
  authorize("talent"),
  deleteTalentPortfolioVersion
);

router.get(
  "/public/:username/portfolio-versions/:slug",
  getPublicTalentPortfolioVersion
);

router.get(
  "/portfolio-display",
  protect,
  authorize("talent"),
  getTalentPortfolioDisplay
);

router.put(
  "/portfolio-display",
  protect,
  authorize("talent"),
  updateTalentPortfolioDisplay
);


// Paid Talent testimonials and professional credibility

router.get(
  "/portfolio-testimonials",
  protect,
  authorize("talent"),
  getPortfolioTestimonials
);

router.post(
  "/portfolio-testimonial-requests",
  protect,
  authorize("talent"),
  createPortfolioTestimonialRequest
);

router.post(
  "/public/:username/testimonials/:token",
  express.json({ limit: "8kb" }),
  submitPublicTalentTestimonial
);

router.patch(
  "/portfolio-testimonials/:id/approve",
  protect,
  authorize("talent"),
  approvePortfolioTestimonial
);

router.patch(
  "/portfolio-testimonials/:id/reject",
  protect,
  authorize("talent"),
  rejectPortfolioTestimonial
);

router.delete(
  "/portfolio-testimonials/:id",
  protect,
  authorize("talent"),
  deletePortfolioTestimonial
);

router.get(
  "/portfolio-credentials",
  protect,
  authorize("talent"),
  getPortfolioCredentials
);

router.post(
  "/portfolio-credentials",
  protect,
  authorize("talent"),
  createPortfolioCredential
);

router.patch(
  "/portfolio-credentials/:id",
  protect,
  authorize("talent"),
  updatePortfolioCredential
);

router.delete(
  "/portfolio-credentials/:id",
  protect,
  authorize("talent"),
  deletePortfolioCredential
);


export default router;
