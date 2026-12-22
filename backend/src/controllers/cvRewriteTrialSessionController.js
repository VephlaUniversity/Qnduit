
import {
  createOrRestoreTrialSession,
} from "../services/cvRewriteTrialIdentity.js";

import {
  CV_REWRITE_TRIAL_COOKIE,
} from "../config/cvRewriteTrial.js";

function cookieOptions(maxAge) {
  return {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
    maxAge,
  };
}

export async function createCvRewriteTrialSession(req, res) {
  res.set("Cache-Control", "private, no-store");

  try {
    const result = await createOrRestoreTrialSession({
      fingerprint: req.body?.fingerprint,
      existingSessionToken:
        req.cookies?.[CV_REWRITE_TRIAL_COOKIE],
    });

    const expiresAt = new Date(result.expiresAt).getTime();

    const maxAge = Math.max(
      0,
      expiresAt - Date.now()
    );

    // __Host cookies must be Secure, Path=/ and have no Domain.
    res.cookie(
      CV_REWRITE_TRIAL_COOKIE,
      result.sessionToken,
      cookieOptions(maxAge)
    );

    return res.status(200).json({
      success: true,
      csrfToken: result.csrfToken,
      expiresAt: result.expiresAt,
      trial: result.allowance,
    });
  } catch (error) {
    return res.status(error.statusCode || 500).json({
      success: false,
      code: error.code || "CV_TRIAL_SESSION_FAILED",
      message:
        error.statusCode && error.statusCode < 500
          ? error.message
          : "Unable to establish your trial session. Please try again.",
    });
  }
}

export async function getCvRewriteTrialStatus(req, res) {
  res.set("Cache-Control", "private, no-store");

  const { trial } = req.cvRewriteTrial;

  return res.json({
    success: true,
    trial: {
      limit: 2,
      used: trial.usedCount,
      remaining: Math.max(0, 2 - trial.usedCount),
      canGenerate: trial.usedCount < 2,
    },
  });
}
