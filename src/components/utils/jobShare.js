import { getJobStatus } from "./jobDeadline.js";
import { jobPath, talentJobPath } from "./jobDisplay.js";

const validId = id => typeof id === "string" && /^[a-f\d]{24}$/i.test(id);

export function jobSharePath(job) {
  if (!validId(job?._id) || job.status !== "published" || job.isDeleted ||
      getJobStatus(job) !== "Published") return null;
  return `/jobs/share/${job._id}`;
}

export function sharedJobDestination(id, user) {
  if (!validId(id)) return null;
  return user?.userType === "talent" ? talentJobPath({ _id: id }) : jobPath({ _id: id });
}

export function internalApplyDestination(intent, user) {
  if (user?.userType !== "talent" || !validId(intent?.id) ||
      !["employer", "admin"].includes(intent.source)) return null;
  return talentJobPath({ _id: intent.id, source: intent.source });
}
