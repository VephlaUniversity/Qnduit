import mongoose from "mongoose";
import Talent from "../models/Talent.js";

export const portfolioRevisionFields = "portfolioShareRevision portfolioSaveVersion portfolioAppearance.coverVersion portfolioAppearance.socialImageVersion";

export function portfolioShareRevision(talent) {
  return [
    talent.portfolioShareRevision ?? 0,
    talent.portfolioSaveVersion ?? 0,
    talent.portfolioAppearance?.coverVersion ?? 0,
    talent.portfolioAppearance?.socialImageVersion ?? 0,
  ].join(":");
}

// Multi-collection edits commit their invalidation with the data write.
export async function editSharedPortfolio(owner, write) {
  return mongoose.connection.transaction(async session => {
    const result = await write(session);
    if (result) {
      const update = await Talent.updateOne({ _id: owner }, { $inc: { portfolioShareRevision: 1 } }, { session, timestamps: false });
      if (update.matchedCount !== 1) throw Object.assign(new Error("Talent account not found."), { statusCode: 404 });
    }
    return result;
  });
}
