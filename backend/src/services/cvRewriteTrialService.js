
import mongoose from "mongoose";
import { createHash } from "node:crypto";

import CvRewriteTrial from "../models/CvRewriteTrial.js";
import CvRewriteTrialAttempt from "../models/CvRewriteTrialAttempt.js";

import {
  CV_REWRITE_TRIAL_CAMPAIGN,
  CV_REWRITE_TRIAL_LIMIT,
} from "../config/cvRewriteTrial.js";

const trialError = (code, message, statusCode = 400) =>
  Object.assign(new Error(message), {
    code,
    statusCode,
  });

function hashIdempotencyKey(value) {
  return createHash("sha256")
    .update(value)
    .digest("hex");
}

function validateReservationInput({
  trialId,
  idempotencyKey,
  requestHash,
}) {
  if (!mongoose.isValidObjectId(trialId)) {
    throw trialError(
      "INVALID_TRIAL",
      "The trial session is invalid.",
      400
    );
  }

  if (
    typeof idempotencyKey !== "string" ||
    idempotencyKey.length < 16 ||
    idempotencyKey.length > 128 ||
    !/^[A-Za-z0-9._~-]+$/.test(idempotencyKey)
  ) {
    throw trialError(
      "INVALID_IDEMPOTENCY_KEY",
      "A valid generation request identifier is required.",
      400
    );
  }

  if (
    typeof requestHash !== "string" ||
    !/^[a-f\d]{64}$/i.test(requestHash)
  ) {
    throw trialError(
      "INVALID_REQUEST_HASH",
      "The generation request could not be verified.",
      400
    );
  }
}

function existingAttemptResponse(attempt, requestHash) {
  if (attempt.requestHash !== requestHash) {
    throw trialError(
      "IDEMPOTENCY_KEY_REUSED",
      "This request identifier has already been used with different CV information.",
      409
    );
  }

  return {
    replay: true,
    attempt,
  };
}

async function findExistingAttempt(
  trialId,
  idempotencyKeyHash,
  requestHash
) {
  const existing = await CvRewriteTrialAttempt.findOne({
    trial: trialId,
    idempotencyKeyHash,
  }).lean();

  if (!existing) return null;

  return existingAttemptResponse(
    existing,
    requestHash
  );
}

export async function getCvRewriteTrialStatus(trialId) {
  if (!mongoose.isValidObjectId(trialId)) {
    throw trialError(
      "INVALID_TRIAL",
      "The trial session is invalid.",
      400
    );
  }

  const trial = await CvRewriteTrial.findOne({
    _id: trialId,
    campaign: CV_REWRITE_TRIAL_CAMPAIGN,
  })
    .select("_id usedCount blockedAt")
    .lean();

  if (!trial) {
    throw trialError(
      "CV_TRIAL_NOT_FOUND",
      "The trial session could not be found.",
      404
    );
  }

  const used = trial.usedCount;

  return {
    limit: CV_REWRITE_TRIAL_LIMIT,
    used,
    remaining: Math.max(
      0,
      CV_REWRITE_TRIAL_LIMIT - used
    ),
    canGenerate:
      !trial.blockedAt &&
      used < CV_REWRITE_TRIAL_LIMIT,
    restricted: Boolean(trial.blockedAt),
  };
}

export async function assertCvRewriteTrialAvailable(trialId) {
  const status = await getCvRewriteTrialStatus(trialId);

  if (status.restricted) {
    throw trialError(
      "CV_TRIAL_RESTRICTED",
      "This trial is currently unavailable.",
      403
    );
  }

  if (!status.canGenerate) {
    throw trialError(
      "CV_REWRITE_TRIAL_EXHAUSTED",
      "You have used both free CV Rewrite attempts. Subscribe to continue.",
      429
    );
  }

  return status;
}

export async function reserveCvRewriteTrialAttempt({
  trialId,
  idempotencyKey,
  requestHash,
}) {
  validateReservationInput({
    trialId,
    idempotencyKey,
    requestHash,
  });

  const idempotencyKeyHash =
    hashIdempotencyKey(idempotencyKey);

  // Fast path for browser retries and repeated requests.
  const existing = await findExistingAttempt(
    trialId,
    idempotencyKeyHash,
    requestHash
  );

  if (existing) return existing;

  const dbSession = await mongoose.startSession();

  let outcome = null;

  try {
    await dbSession.withTransaction(
      async () => {
        // Recheck inside the transaction to handle concurrent requests.
        const duplicate =
          await CvRewriteTrialAttempt.findOne({
            trial: trialId,
            idempotencyKeyHash,
          })
            .session(dbSession)
            .lean();

        if (duplicate) {
          outcome = existingAttemptResponse(
            duplicate,
            requestHash
          );

          return;
        }

        // The quota increment is atomic.
        const trial = await CvRewriteTrial.findOneAndUpdate(
          {
            _id: trialId,
            campaign: CV_REWRITE_TRIAL_CAMPAIGN,
            blockedAt: null,
            usedCount: {
              $lt: CV_REWRITE_TRIAL_LIMIT,
            },
          },
          {
            $inc: {
              usedCount: 1,
            },
            $set: {
              lastSeenAt: new Date(),
            },
          },
          {
            new: true,
            session: dbSession,
            runValidators: true,
          }
        ).lean();

        if (!trial) {
          outcome = {
            unavailable: true,
          };

          return;
        }

        // Both writes commit or both roll back.
        const [attempt] = await CvRewriteTrialAttempt.create(
          [
            {
              trial: trial._id,
              attemptNumber: trial.usedCount,
              idempotencyKeyHash,
              requestHash,
              status: "processing",
            },
          ],
          {
            session: dbSession,
          }
        );

        outcome = {
          replay: false,
          attempt: attempt.toObject(),
          usage: {
            limit: CV_REWRITE_TRIAL_LIMIT,
            used: trial.usedCount,
            remaining: Math.max(
              0,
              CV_REWRITE_TRIAL_LIMIT - trial.usedCount
            ),
          },
        };
      },
      {
        readConcern: {
          level: "snapshot",
        },
        writeConcern: {
          w: "majority",
        },
        readPreference: "primary",
      }
    );
  } catch (error) {
    // Concurrent requests using the same key may collide at the unique index.
    if (error.code === 11000) {
      const replay = await findExistingAttempt(
        trialId,
        idempotencyKeyHash,
        requestHash
      );

      if (replay) return replay;
    }

    throw error;
  } finally {
    await dbSession.endSession();
  }

  if (!outcome) {
    throw trialError(
      "CV_TRIAL_RESERVATION_FAILED",
      "Your trial attempt could not be reserved. Please try again.",
      503
    );
  }

  if (outcome.unavailable) {
    const current = await CvRewriteTrial.findOne({
      _id: trialId,
      campaign: CV_REWRITE_TRIAL_CAMPAIGN,
    })
      .select("usedCount blockedAt")
      .lean();

    if (!current) {
      throw trialError(
        "CV_TRIAL_NOT_FOUND",
        "The trial session could not be found.",
        404
      );
    }

    if (current.blockedAt) {
      throw trialError(
        "CV_TRIAL_RESTRICTED",
        "This trial is currently unavailable.",
        403
      );
    }

    throw trialError(
      "CV_REWRITE_TRIAL_EXHAUSTED",
      "You have used both free CV Rewrite attempts. Subscribe to continue.",
      429
    );
  }

  return outcome;
}

export async function markCvRewriteTrialProviderStarted(
  attemptId
) {
  const result = await CvRewriteTrialAttempt.updateOne(
    {
      _id: attemptId,
      status: "processing",
      providerStartedAt: null,
    },
    {
      $set: {
        providerStartedAt: new Date(),
      },
    }
  );

  return result.modifiedCount === 1;
}

export async function completeCvRewriteTrialAttempt({
  attemptId,
  rewriteId,
}) {
  const updated = await CvRewriteTrialAttempt.findOneAndUpdate(
    {
      _id: attemptId,
      status: "processing",
    },
    {
      $set: {
        status: "succeeded",
        rewriteId,
        completedAt: new Date(),
      },
    },
    {
      new: true,
      runValidators: true,
    }
  ).lean();

  if (!updated) {
    throw trialError(
      "CV_TRIAL_ATTEMPT_FINALIZATION_FAILED",
      "The generated CV could not be confirmed. Please contact support.",
      500
    );
  }

  return updated;
}

export async function failCvRewriteTrialAttempt({
  attemptId,
  code = "CV_REWRITE_FAILED",
}) {
  return CvRewriteTrialAttempt.findOneAndUpdate(
    {
      _id: attemptId,
      status: "processing",
    },
    {
      $set: {
        status: "failed",
        failureCode: String(code).slice(0, 100),
        completedAt: new Date(),
      },
    },
    {
      new: true,
    }
  ).lean();
}

export async function interruptStaleCvRewriteTrialAttempt(
  attemptId
) {
  const staleBefore = new Date(Date.now() - 3 * 60 * 1000);

  return CvRewriteTrialAttempt.findOneAndUpdate(
    {
      _id: attemptId,
      status: "processing",
      updatedAt: { $lt: staleBefore },
    },
    {
      $set: {
        status: "interrupted",
        failureCode: "GENERATION_INTERRUPTED",
        completedAt: new Date(),
      },
    },
    {
      new: true,
    }
  ).lean();
}
