import express from "express";
import { createApiRateLimits } from "./middleware/apiRateLimits.js";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import cookieParser from "cookie-parser";
import dotenv from "dotenv";
import { configuredIntroMerchants } from "./config/introMerchants.js";
import connectDB from "./config/db.js";
import authRoutes from "./routes/authRoutes.js";
import talentRoutes from "./routes/talentRoutes.js";
import employerRoutes from "./routes/employerRoutes.js";
import jobRoutes from "./routes/jobRoutes.js";
import meetingRoutes from "./routes/meetingRoutes.js";
import resumeRoutes from "./routes/resumeRoutes.js";
import messageRoutes from "./routes/messageRoutes.js";
import jobApplicationRoutes from "./routes/jobApplicationRoutes.js";
import savedJobRoutes from "./routes/savedJobRoutes.js";
import paymentRoutes from "./routes/paymentRoutes.js";
import errorHandler from "./middleware/errorHandler.js";
import genRoutes from "./routes/genRoutes.js";
import adminRoutes from "./routes/adminRoutes.js";
import adminJobRoutes from "./routes/adminJobRoutes.js";
import adminBlogRoutes from "./routes/adminBlogRoutes.js";
import blogRoutes from "./routes/blogRoutes.js";
import adminAuthRoutes from "./routes/adminAuthRoutes.js";
import followRoutes from "./routes/followRoutes.js";
import supportRoutes from "./routes/supportRoutes.js";
import profileRoutes from "./routes/profileRoutes.js";
import notificationRoutes from "./routes/notificationRoutes.js";
import contactRoutes from "./routes/contactRoutes.js";
import talentCustomDomainRoutes from "./routes/talentCustomDomainRoutes.js";
import { createCustomDomainCorsOrigin } from "./middleware/customDomainCors.js";
import cvRewriteRoutes from "./routes/cvRewriteRoutes.js";
import premiumOfferRoutes from "./routes/premiumOfferRoutes.js";
import cvRewriteTrialRoutes from "./routes/cvRewriteTrialRoutes.js";

/* import {
  handleFlutterwaveWebhook,
} from "./controllers/flutterwaveWebhookController.js"; */

import {
  handleBachsWebhook,
} from "./controllers/bachsWebhookController.js";

dotenv.config();
connectDB();

const app = express();
app.locals.introOfferMerchant = configuredIntroMerchants();

// Middlewares

app.use(express.json({
  verify: (req, res, buf) => {
    const requestPath = req.originalUrl.split("?")[0];

    if (requestPath === "/api/payments/bachs/webhook") {
      req.rawBody = Buffer.from(buf);
    }
  },
}));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());
const allowedOrigins = new Set(
  (process.env.CORS_ORIGINS || "")
    .split(",")
    .map(origin => origin.trim().replace(/\/$/, "").toLowerCase())
    .filter(Boolean)
);

const customDomainCorsOrigin = createCustomDomainCorsOrigin();

app.use(
  cors({
    origin: (origin, callback) => {
      // Requests without an Origin header are not browser CORS requests.
      if (!origin) {
        return callback(null, false);
      }

      let normalizedOrigin;

      try {
        normalizedOrigin = new URL(origin).origin.toLowerCase();
      } catch {
        return callback(null, false);
      }

      if (allowedOrigins.has(normalizedOrigin)) {
        return callback(null, origin);
      }

      // Check whether this is an active, connected talent domain.
      return customDomainCorsOrigin(origin, callback);
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "If-Match",
      "Idempotency-Key",
      "X-CSRF-Token",
      "X-Turnstile-Token",
    ],
    exposedHeaders: [
      "Retry-After",
      "RateLimit-Policy",
      "RateLimit-Limit",
      "RateLimit-Remaining",
      "RateLimit-Reset",
      "RateLimit-Scope",
      "Date",
    ],
  })
);

app.use(helmet());
app.use(morgan("dev", { skip: req => /^\/api\/talents\/unlisted(?:\/|$)/i.test(req.path) }));

app.use("/api", createApiRateLimits());

// Flutter webhook
/* app.post(
  "/api/payments/flutterwave/webhook",
  handleFlutterwaveWebhook
); */

// Bachs webhook
app.post(
  "/api/payments/bachs/webhook",
  handleBachsWebhook
);

// API Routes
app.use("/api/auth", authRoutes);
app.use("/api/talents", talentRoutes);
app.use("/api/employers", employerRoutes);
app.use("/api/jobs", jobRoutes);
app.use("/api/meetings", meetingRoutes);
app.use("/api/resume", resumeRoutes);
app.use("/api/messages", messageRoutes);
app.use("/api/applications", jobApplicationRoutes);
app.use("/api/saved-jobs", savedJobRoutes);
app.use("/api/payments", paymentRoutes);
app.use("/api/gen", genRoutes);
app.use("/api/admin/auth", adminAuthRoutes);
app.use("/api/admin/posted-jobs", adminJobRoutes);
app.use("/api/blog", blogRoutes);
app.use("/api/admin/blog", adminBlogRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/follows", followRoutes);
app.use("/api/support", supportRoutes);
app.use("/api/profiles", profileRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/contact", contactRoutes);
app.use("/api/talents/custom-domain", talentCustomDomainRoutes);
app.use("/api/resume", resumeRoutes);
app.use("/api/cv-rewrite/trial", cvRewriteTrialRoutes);
app.use("/api/cv-rewrite", cvRewriteRoutes);
app.use("/api/premium-offer", premiumOfferRoutes);

// Error Handler
app.use(errorHandler);

export default app;
