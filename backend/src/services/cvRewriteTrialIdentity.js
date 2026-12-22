
import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

import CvRewriteTrial from "../models/CvRewriteTrial.js";
import CvRewriteTrialSession from "../models/CvRewriteTrialSession.js";

import {
  CV_REWRITE_TRIAL_CAMPAIGN,
  CV_REWRITE_TRIAL_SESSION_TTL_MS,
  CV_REWRITE_TRIAL_LIMIT,
} from "../config/cvRewriteTrial.js";

const identityError = (code, message, statusCode = 400) =>
  Object.assign(new Error(message), {
    code,
    statusCode,
  });

function getSecret(name) {
  const secret = process.env[name]?.trim();

  if (!secret || Buffer.byteLength(secret, "utf8") < 32) {
    throw identityError(
      "CV_TRIAL_CONFIGURATION_ERROR",
      "Anonymous CV Rewrite is temporarily unavailable.",
      503
    );
  }

  return secret;
}

function sha256(value) {
  return createHash("sha256")
    .update(value)
    .digest("hex");
}

function hmac(value, secret) {
  return createHmac("sha256", secret)
    .update(value)
    .digest("hex");
}

function generateToken() {
  return randomBytes(32).toString("base64url");
}

function hashSessionToken(token) {
  return sha256(token);
}

function generateCsrfToken(sessionToken) {
  return createHmac(
    "sha256",
    getSecret("CV_TRIAL_CSRF_SECRET")
  )
    .update(`qnduit-cv-trial-csrf:${sessionToken}`)
    .digest("base64url");
}

function verifyHash(value, expectedHash) {
  if (
    typeof value !== "string" ||
    typeof expectedHash !== "string" ||
    !/^[a-f\d]{64}$/i.test(expectedHash)
  ) {
    return false;
  }

  const actual = Buffer.from(sha256(value), "hex");
  const expected = Buffer.from(expectedHash, "hex");

  return timingSafeEqual(actual, expected);
}

function validateFingerprint(fingerprint) {
  if (
    typeof fingerprint !== "string" ||
    fingerprint.length < 16 ||
    fingerprint.length > 256 ||
    !/^[A-Za-z0-9_-]+$/.test(fingerprint)
  ) {
    throw identityError(
      "INVALID_DEVICE_FINGERPRINT",
      "Unable to establish a valid trial session."
    );
  }

  return fingerprint;
}

export function createDeviceHash(fingerprint) {
  const value = validateFingerprint(fingerprint);

  return hmac(
    `qnduit-cv-device:${CV_REWRITE_TRIAL_CAMPAIGN}:${value}`,
    getSecret("CV_TRIAL_FINGERPRINT_SECRET")
  );
}

async function findOrCreateTrial(deviceHash) {
  const now = new Date();

  try {
    return await CvRewriteTrial.findOneAndUpdate(
      {
        campaign: CV_REWRITE_TRIAL_CAMPAIGN,
        deviceHash,
      },
      {
        $set: {
          lastSeenAt: now,
        },
        $setOnInsert: {
          firstSeenAt: now,
          usedCount: 0,
        },
      },
      {
        new: true,
        upsert: true,
        runValidators: true,
        setDefaultsOnInsert: true,
      }
    );
  } catch (error) {
    // Concurrent first-time requests can race against the unique index.
    if (error.code !== 11000) throw error;

    const existing = await CvRewriteTrial.findOne({
      campaign: CV_REWRITE_TRIAL_CAMPAIGN,
      deviceHash,
    });

    if (!existing) throw error;

    await CvRewriteTrial.updateOne(
      { _id: existing._id },
      { $set: { lastSeenAt: now } }
    );

    return existing;
  }
}

function assertTrialNotBlocked(trial) {
  if (!trial || trial.blockedAt) {
    throw identityError(
      "CV_TRIAL_RESTRICTED",
      "This trial session is currently unavailable.",
      403
    );
  }
}

function validateSessionToken(token) {
  return (
    typeof token === "string" &&
    /^[A-Za-z0-9_-]{40,60}$/.test(token)
  );
}

function createSessionResponse(sessionToken, trial, expiresAt) {
  const csrfToken = generateCsrfToken(sessionToken);

  return {
    sessionToken,
    csrfToken,
    trialId: String(trial._id),
    expiresAt,
    allowance: {
      limit: CV_REWRITE_TRIAL_LIMIT,
      used: trial.usedCount,
      remaining: Math.max(
        0,
        CV_REWRITE_TRIAL_LIMIT - trial.usedCount
      ),
      canGenerate:
        trial.usedCount < CV_REWRITE_TRIAL_LIMIT,
    },
  };
}

export async function createOrRestoreTrialSession({
  fingerprint,
  existingSessionToken,
}) {
  const now = new Date();

  // First attempt to restore the existing secure session.
  if (validateSessionToken(existingSessionToken)) {
    const tokenHash = hashSessionToken(existingSessionToken);

    const session = await CvRewriteTrialSession.findOne({
      tokenHash,
      expiresAt: { $gt: now },
      revokedAt: null,
    });

    if (session) {
      const trial = await CvRewriteTrial.findById(
        session.trial
      );

      assertTrialNotBlocked(trial);

      const csrfToken = generateCsrfToken(
        existingSessionToken
      );

      session.csrfTokenHash = sha256(csrfToken);
      session.lastSeenAt = now;

      await session.save();

      trial.lastSeenAt = now;
      await trial.save();

      return createSessionResponse(
        existingSessionToken,
        trial,
        session.expiresAt
      );
    }
  }

  // No valid session exists. Establish device identity.
  const deviceHash = createDeviceHash(fingerprint);

  const trial = await findOrCreateTrial(deviceHash);

  assertTrialNotBlocked(trial);

  const sessionToken = generateToken();
  const csrfToken = generateCsrfToken(sessionToken);

  const expiresAt = new Date(
    now.getTime() + CV_REWRITE_TRIAL_SESSION_TTL_MS
  );

  await CvRewriteTrialSession.create({
    trial: trial._id,
    tokenHash: hashSessionToken(sessionToken),
    csrfTokenHash: sha256(csrfToken),
    expiresAt,
    lastSeenAt: now,
  });

  return createSessionResponse(
    sessionToken,
    trial,
    expiresAt
  );
}

export async function getTrialSession(sessionToken) {
  if (!validateSessionToken(sessionToken)) {
    throw identityError(
      "CV_TRIAL_SESSION_REQUIRED",
      "Your trial session has expired. Please start again.",
      401
    );
  }

  const session = await CvRewriteTrialSession.findOne({
    tokenHash: hashSessionToken(sessionToken),
    expiresAt: { $gt: new Date() },
    revokedAt: null,
  }).lean();

  if (!session) {
    throw identityError(
      "CV_TRIAL_SESSION_INVALID",
      "Your trial session has expired. Please start again.",
      401
    );
  }

  const trial = await CvRewriteTrial.findOne({
    _id: session.trial,
    campaign: CV_REWRITE_TRIAL_CAMPAIGN,
  }).lean();

  if (!trial) {
    throw identityError(
      "CV_TRIAL_NOT_FOUND",
      "Your trial session could not be verified.",
      401
    );
  }

  if (trial.blockedAt) {
    throw identityError(
      "CV_TRIAL_RESTRICTED",
      "This trial session is currently unavailable.",
      403
    );
  }

  return {
    session,
    trial,
  };
}

export function verifyTrialCsrf(session, suppliedToken) {
  if (
    !session ||
    !verifyHash(
      suppliedToken,
      session.csrfTokenHash
    )
  ) {
    throw identityError(
      "CV_TRIAL_CSRF_INVALID",
      "Your request could not be verified. Refresh the page and try again.",
      403
    );
  }

  return true;
}

export async function revokeTrialSession(sessionId) {
  if (!sessionId) return;

  await CvRewriteTrialSession.updateOne(
    {
      _id: sessionId,
      revokedAt: null,
    },
    {
      $set: {
        revokedAt: new Date(),
      },
    }
  );
}
