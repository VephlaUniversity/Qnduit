
import {
  getTrialSession,
  verifyTrialCsrf,
} from "../services/cvRewriteTrialIdentity.js";

import {
  CV_REWRITE_TRIAL_COOKIE,
} from "../config/cvRewriteTrial.js";

const sendError = (res, error) => {
  return res.status(error.statusCode || 500).json({
    success: false,
    code: error.code || "CV_TRIAL_SECURITY_ERROR",
    message:
      error.statusCode && error.statusCode < 500
        ? error.message
        : "The trial request could not be verified. Please try again.",
  });
};

function getAllowedOrigins() {
  const configured = process.env.CV_TRIAL_ALLOWED_ORIGINS;

  if (!configured?.trim()) {
    throw Object.assign(
      new Error("Trial origins are not configured."),
      { statusCode: 503 }
    );
  }

  const origins = new Set();

  for (const value of configured.split(",")) {
    const entry = value.trim();

    if (!entry) continue;

    let parsed;

    try {
      parsed = new URL(entry);
    } catch {
      throw Object.assign(
        new Error("Invalid trial origin configuration."),
        { statusCode: 503 }
      );
    }

    if (
      parsed.origin !== entry.replace(/\/$/, "") ||
      !["https:", "http:"].includes(parsed.protocol) ||
      (
        parsed.protocol !== "https:" &&
        !["localhost", "127.0.0.1"].includes(parsed.hostname)
      )
    ) {
      throw Object.assign(
        new Error("Invalid trial origin configuration."),
        { statusCode: 503 }
      );
    }

    origins.add(parsed.origin);
  }

  if (!origins.size) {
    throw Object.assign(
      new Error("No trial origins are configured."),
      { statusCode: 503 }
    );
  }

  return origins;
}

/**
 * Require an exact, configured browser origin.
 * Do not allow wildcard origins or requests with a missing Origin.
 */
export function protectTrialOrigin(req, res, next) {
  try {
    const origin = req.get("Origin");

    if (!origin || origin === "null") {
      return res.status(403).json({
        success: false,
        code: "CV_TRIAL_ORIGIN_REJECTED",
        message: "This request could not be verified.",
      });
    }

    const allowedOrigins = getAllowedOrigins();

    let normalized;

    try {
      normalized = new URL(origin).origin;
    } catch {
      return res.status(403).json({
        success: false,
        code: "CV_TRIAL_ORIGIN_REJECTED",
        message: "This request could not be verified.",
      });
    }

    if (!allowedOrigins.has(normalized)) {
      return res.status(403).json({
        success: false,
        code: "CV_TRIAL_ORIGIN_REJECTED",
        message: "This request could not be verified.",
      });
    }

    const fetchSite = req.get("Sec-Fetch-Site");

    if (fetchSite === "cross-site") {
      return res.status(403).json({
        success: false,
        code: "CV_TRIAL_CROSS_SITE_REJECTED",
        message: "Cross-site trial requests are not permitted.",
      });
    }

    next();
  } catch (error) {
    return sendError(res, error);
  }
}

/**
 * Validate a Turnstile token against Cloudflare.
 *
 * The widget action must match the expected action.
 * A valid token is accepted only once by Cloudflare.
 */
export function verifyTrialTurnstile(expectedAction) {
  if (
    typeof expectedAction !== "string" ||
    !/^cv_trial_[a-z_]+$/.test(expectedAction)
  ) {
    throw new TypeError("Invalid Turnstile action.");
  }

  return async (req, res, next) => {
    const secret = process.env.CV_TRIAL_TURNSTILE_SECRET?.trim();
    const token = req.get("X-Turnstile-Token");

    if (!secret) {
      return res.status(503).json({
        success: false,
        code: "CV_TRIAL_CHALLENGE_UNAVAILABLE",
        message: "Trial verification is temporarily unavailable.",
      });
    }

    if (
      typeof token !== "string" ||
      !token.length ||
      token.length > 2048
    ) {
      return res.status(400).json({
        success: false,
        code: "CV_TRIAL_CHALLENGE_REQUIRED",
        message: "Complete the security verification and try again.",
      });
    }

    try {
      const siteverifyResponse = await fetch(
        "https://challenges.cloudflare.com/turnstile/v0/siteverify",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            secret,
            response: token,
          }),
          signal: AbortSignal.timeout(6000),
        }
      );

      if (!siteverifyResponse.ok) {
        throw new Error("Turnstile provider unavailable.");
      }

      const result = await siteverifyResponse.json();

      if (
        !result ||
        typeof result.success !== "boolean"
      ) {
        throw new Error("Invalid Turnstile response.");
      }

      if (!result.success) {
        return res.status(403).json({
          success: false,
          code: "CV_TRIAL_CHALLENGE_FAILED",
          message: "Security verification failed. Please try again.",
        });
      }

      const origin = new URL(req.get("Origin"));
      const allowedHostnames = getAllowedOrigins();

      const hostnameAllowed = [...allowedHostnames].some(
        value => new URL(value).hostname === result.hostname
      );

      const timestamp = Date.parse(result.challenge_ts);
      const age = Date.now() - timestamp;

      if (
        result.action !== expectedAction ||
        !hostnameAllowed ||
        result.hostname !== origin.hostname ||
        !Number.isFinite(timestamp) ||
        age < -60_000 ||
        age > 300_000
      ) {
        return res.status(403).json({
          success: false,
          code: "CV_TRIAL_CHALLENGE_INVALID",
          message: "Security verification could not be confirmed.",
        });
      }

      req.cvTrialChallenge = {
        action: expectedAction,
        hostname: result.hostname,
      };

      next();
    } catch {
      return res.status(503).json({
        success: false,
        code: "CV_TRIAL_CHALLENGE_UNAVAILABLE",
        message: "Security verification is temporarily unavailable. Please try again.",
      });
    }
  };
}

/**
 * Authenticate the anonymous session using its HTTP-only cookie.
 */
export async function requireCvRewriteTrialSession(req, res, next) {
  try {
    const token = req.cookies?.[CV_REWRITE_TRIAL_COOKIE];

    const authenticated = await getTrialSession(token);

    req.cvRewriteTrial = authenticated;

    next();
  } catch (error) {
    return sendError(res, error);
  }
}

/**
 * Require CSRF verification on state-changing requests.
 */
export function requireCvRewriteTrialCsrf(req, res, next) {
  try {
    verifyTrialCsrf(
      req.cvRewriteTrial?.session,
      req.get("X-CSRF-Token")
    );

    next();
  } catch (error) {
    return sendError(res, error);
  }
}
