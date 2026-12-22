import CvRewriteTrial from "../models/CvRewriteTrial.js";
import CvRewriteTrialSession from "../models/CvRewriteTrialSession.js";
import CvRewriteTrialAttempt from "../models/CvRewriteTrialAttempt.js";
import CvRewriteTrialRateLimit from "../models/CvRewriteTrialRateLimit.js";
import AnonymousCvRewrite from "../models/AnonymousCvRewrite.js";

export async function createCvRewriteTrialIndexes() {
  await Promise.all([
    CvRewriteTrial.createIndexes(),
    CvRewriteTrialSession.createIndexes(),
    CvRewriteTrialAttempt.createIndexes(),
    CvRewriteTrialRateLimit.createIndexes(),
    AnonymousCvRewrite.createIndexes(),
  ]);
}