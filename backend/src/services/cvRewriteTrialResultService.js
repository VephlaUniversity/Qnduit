
import mongoose from "mongoose";

import AnonymousCvRewrite from "../models/AnonymousCvRewrite.js";
import CvRewriteTrialAttempt from "../models/CvRewriteTrialAttempt.js";

import {
  CV_REWRITE_TRIAL_CAMPAIGN,
  CV_REWRITE_TRIAL_RESULT_TTL_MS,
} from "../config/cvRewriteTrial.js";

export async function saveAnonymousCvRewrite({
  trialId,
  attemptId,
  sourceCv,
  job,
  generated,
}) {
  const session = await mongoose.startSession();

  let saved;

  try {
    await session.withTransaction(
      async () => {
        const [rewrite] = await AnonymousCvRewrite.create(
          [
            {
              trial: trialId,
              attempt: attemptId,
              campaign: CV_REWRITE_TRIAL_CAMPAIGN,
              sourceCv,
              job,
              content: generated.content,
              evidence: generated.evidence,
              warnings: generated.warnings
                .filter(value => typeof value === "string")
                .map(value => value.slice(0, 500))
                .slice(0, 30),
              generation: generated.generation,
              expiresAt: new Date(
                Date.now() + CV_REWRITE_TRIAL_RESULT_TTL_MS
              ),
            },
          ],
          { session }
        );

        const completed =
          await CvRewriteTrialAttempt.findOneAndUpdate(
            {
              _id: attemptId,
              trial: trialId,
              status: "processing",
            },
            {
              $set: {
                status: "succeeded",
                rewriteId: rewrite._id,
                completedAt: new Date(),
              },
            },
            {
              new: true,
              session,
              runValidators: true,
            }
          );

        if (!completed) {
          throw Object.assign(
            new Error("The trial attempt could not be finalised."),
            {
              code: "CV_TRIAL_FINALIZATION_FAILED",
              statusCode: 500,
            }
          );
        }

        saved = rewrite;
      },
      {
        readConcern: { level: "snapshot" },
        writeConcern: { w: "majority" },
        readPreference: "primary",
      }
    );

    return saved;
  } catch (error) {
    const existing = await AnonymousCvRewrite.findOne({
      attempt: attemptId,
      trial: trialId,
      expiresAt: { $gt: new Date() },
    });

    if (existing) {
      const attempt = await CvRewriteTrialAttempt.findOne({
        _id: attemptId,
        trial: trialId,
        status: "succeeded",
        rewriteId: existing._id,
      });

      if (attempt) return existing;
    }

    throw error;
  } finally {
    await session.endSession();
  }
}
