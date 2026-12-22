
import { createHmac } from "node:crypto";
import { isIP } from "node:net";

import { ipKeyGenerator } from "express-rate-limit";

import CvRewriteTrialRateLimit from "../models/CvRewriteTrialRateLimit.js";

const WINDOW_MS = 15 * 60 * 1000;

function getRateLimitSecret() {
  const secret = process.env.CV_TRIAL_RATE_LIMIT_SECRET?.trim();

  if (!secret || Buffer.byteLength(secret, "utf8") < 32) {
    throw new Error("CV trial rate-limit secret is unavailable.");
  }

  return secret;
}

/**
 * Railway public ingress supplies X-Real-IP.
 * Do not fall back to an untrusted forwarded header.
 */
function getTrustedClientIp(req) {
  const value = req.get("X-Real-IP")?.trim();

  if (!value || isIP(value) === 0) {
    throw new Error("Trusted client IP is unavailable.");
  }

  return value;
}

function createNetworkKeys(ip) {
  const version = isIP(ip);

  const exact =
    version === 4
      ? ip
      : ip.toLowerCase();

  const subnet =
    version === 4
      ? `${ip.split(".").slice(0, 3).join(".")}.0/24`
      : ipKeyGenerator(ip, 56);

  return {
    exact,
    subnet,
  };
}

function hashRateLimitKey(scope, value) {
  return createHmac(
    "sha256",
    getRateLimitSecret()
  )
    .update(`qnduit-cv-trial:${scope}:${value}`)
    .digest("hex");
}

/**
 * Atomically increments a MongoDB fixed-window counter.
 */
async function incrementCounter({
  scope,
  keyHash,
  windowMs,
}) {
  const now = Date.now();

  const windowStartMs =
    Math.floor(now / windowMs) * windowMs;

  const windowStart = new Date(windowStartMs);

  const resetAt = new Date(
    windowStartMs + windowMs
  );

  const expiresAt = new Date(
    windowStartMs + windowMs * 2
  );

  const filter = {
    scope,
    keyHash,
    windowStart,
  };

  const update = {
    $inc: {
      count: 1,
    },
    $setOnInsert: {
      scope,
      keyHash,
      windowStart,
      expiresAt,
    },
  };

  let record;

  try {
    record = await CvRewriteTrialRateLimit.findOneAndUpdate(
      filter,
      update,
      {
        upsert: true,
        new: true,
        setDefaultsOnInsert: true,
      }
    ).lean();
  } catch (error) {
    if (error.code !== 11000) throw error;

    record = await CvRewriteTrialRateLimit.findOneAndUpdate(
      filter,
      {
        $inc: {
          count: 1,
        },
      },
      {
        new: true,
      }
    ).lean();

    if (!record) throw error;
  }

  return {
    count: record.count,
    resetAt,
  };
}

function makeLimiter({
  scope,
  limit,
  windowMs = WINDOW_MS,
  keyType = "exact",
}) {
  return async function cvRewriteTrialLimiter(req, res, next) {
    try {
      const ip = getTrustedClientIp(req);

      const keys = createNetworkKeys(ip);

      const selectedKey =
        keyType === "subnet"
          ? keys.subnet
          : keys.exact;

      const keyHash = hashRateLimitKey(
        scope,
        selectedKey
      );

      const result = await incrementCounter({
        scope,
        keyHash,
        windowMs,
      });

      const remaining = Math.max(
        0,
        limit - result.count
      );

      const retryAfter = Math.max(
        1,
        Math.ceil(
          (result.resetAt.getTime() - Date.now()) / 1000
        )
      );

      res.set({
        "Cache-Control": "no-store",
        "RateLimit-Policy":
          `${limit};w=${Math.ceil(windowMs / 1000)}`,
        "RateLimit-Limit": String(limit),
        "RateLimit-Remaining": String(remaining),
        "RateLimit-Reset": String(retryAfter),
        "RateLimit-Scope": scope,
      });

      if (result.count > limit) {
        res.set("Retry-After", String(retryAfter));

        return res.status(429).json({
          success: false,
          code: "CV_TRIAL_RATE_LIMITED",
          scope,
          message:
            "Too many trial requests. Please try again later.",
        });
      }

      next();
    } catch {
      return res.status(503).json({
        success: false,
        code: "CV_TRIAL_RATE_LIMIT_UNAVAILABLE",
        message:
          "Trial verification is temporarily unavailable. Please try again.",
      });
    }
  };
}

export const cvTrialSessionIpLimit = makeLimiter({
  scope: "cv-trial-session-ip",
  limit: 12,
});

export const cvTrialSessionSubnetLimit = makeLimiter({
  scope: "cv-trial-session-subnet",
  limit: 100,
  keyType: "subnet",
});

export const cvTrialGenerateIpLimit = makeLimiter({
  scope: "cv-trial-generate-ip",
  limit: 6,
});

export const cvTrialGenerateSubnetLimit = makeLimiter({
  scope: "cv-trial-generate-subnet",
  limit: 30,
  keyType: "subnet",
});
