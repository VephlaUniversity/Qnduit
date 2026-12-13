import { talentLocation } from "../utils/talentLocation.js";
import mongoose from "mongoose";
import { jobApplicationMetadata, usesInternalApplications, internalApplicationFilter } from "../utils/jobApplicationMetadata.js";
import JobApplication from "../models/JobApplication.js";
import { employerExternalTotals } from "../services/employerExternalActivity.js";
import { talentApplicationSummary } from "../services/talentApplicationSummary.js";
import AdminJobApplication from "../models/AdminJobApplication.js";
import { publicAdminJob } from "../services/publicAdminJob.js";
import { applyForAdminJob } from "../services/adminJobApplication.js";
import Job from "../models/Job.js";
import Talent from "../models/Talent.js";
import Resume from "../models/Resume.js";
import { jobDateKey, lagosDateKey } from "../utils/jobDeadline.js";
import { applicationEvent } from "../services/notifications.js";
import { publicImageUrl } from "../utils/publicTalentProfile.js";
import { selectActiveSavedCv, activeSavedCv } from "../services/activeTalentCv.js";
import { publicCvAsset } from "../services/publicTalentCv.js";
import { resolveSubscriptionStatus } from "../services/subscriptionStatus.js";
import CvRewrite from "../models/CvRewrite.js";
import {
  createApplicationSubmission,
  cleanupApplicationCvUpload,
} from "../services/applicationSubmission.js";

// Apply for job
export const applyForJob = async (req, res, next) => {
  if (req.jobSource === "admin") {
    return applyForAdminJob(req, res, next);
  }

  let session;
  let submission;

  const rejection = (status, message, code) =>
    Object.assign(new Error(message), {
      status,
      ...(code ? { code } : {}),
    });

  try {
    const applicantId = req.user._id;
    const { jobId } = req.body;

    if (
      typeof jobId !== "string" ||
      !/^[a-f\d]{24}$/i.test(jobId)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid job ID.",
      });
    }

    const initialJob = await Job.findById(jobId).lean();

    if (
      !initialJob ||
      initialJob.isDeleted ||
      initialJob.status !== "published"
    ) {
      return res.status(404).json({
        success: false,
        message: "Job not found or no longer available",
      });
    }

    if (
      initialJob.deadlineDate &&
      jobDateKey(initialJob.deadlineDate) < lagosDateKey()
    ) {
      return res.status(400).json({
        success: false,
        message: "The application deadline for this job has passed",
      });
    }

    if (!usesInternalApplications(initialJob)) {
      return res.status(400).json({
        success: false,
        code: "JOB_APPLICATION_EXTERNAL",
        message: "This job does not accept QNDUIT applications. Use its application link.",
      });
    }

    if (await JobApplication.exists({ jobId, applicantId })) {
      return res.status(400).json({
        success: false,
        message: "You already applied for this job",
      });
    }

    submission = await createApplicationSubmission({
      talentId: applicantId,
      body: req.body,
    });

    session = await mongoose.startSession();

    let application;

    await session.withTransaction(async () => {
      const job = await Job.findById(jobId).session(session);

      if (!job || job.isDeleted || job.status !== "published") {
        throw rejection(404, "Job not found or no longer available");
      }

      if (
        job.deadlineDate &&
        jobDateKey(job.deadlineDate) < lagosDateKey()
      ) {
        throw rejection(400, "The application deadline for this job has passed");
      }

      if (!usesInternalApplications(job)) {
        throw rejection(
          400,
          "This job does not accept QNDUIT applications. Use its application link.",
          "JOB_APPLICATION_EXTERNAL"
        );
      }

      if (
        await JobApplication.findOne({
          jobId,
          applicantId,
        }).session(session)
      ) {
        throw rejection(400, "You already applied for this job");
      }

      const accepted = await Job.findOneAndUpdate(
        {
          _id: jobId,
          status: "published",
          isDeleted: { $ne: true },
          deadlineDate: job.deadlineDate ?? null,
          $and: [internalApplicationFilter()],
        },
        { $inc: { applicantsCount: 1 } },
        { new: true, session }
      );

      if (!accepted) {
        throw rejection(404, "Job not found or no longer available");
      }

      const intent = req.user.role === "talent"
        ? applicationEvent("application", {
            employerId: job.employer,
          })
        : null;

      [application] = await JobApplication.create(
        [{
          jobId,
          applicantId,
          employerId: job.employer,

          coverLetter: submission.coverLetter,
          applicantSnapshot: submission.applicantSnapshot,

          ...(submission.resumeSnapshot
            ? { resumeSnapshot: submission.resumeSnapshot }
            : {}),

          ...(intent
            ? {
                notificationOutbox: [intent],
                notificationNextAttemptAt: intent.occurredAt,
              }
            : {}),
        }],
        { session }
      );
    }, {
      readConcern: { level: "snapshot" },
      writeConcern: { w: "majority" },
      readPreference: "primary",
    });

    return res.status(201).json({
      success: true,
      message: "Application submitted successfully",
      application,
    });
  } catch (error) {
    if (
      submission?.resumeSnapshot &&
      !error.hasErrorLabel?.("UnknownTransactionCommitResult")
    ) {
      await cleanupApplicationCvUpload(submission.resumeSnapshot);
    }

    if (error.code === 11000) {
      return res.status(400).json({
        success: false,
        message: "You already applied for this job",
      });
    }

    if (error.status) {
      return res.status(error.status).json({
        success: false,
        message: error.message,
        ...(error.code ? { code: error.code } : {}),
      });
    }

    next(error);
  } finally {
    await session?.endSession().catch(() => {});
  }
};

// get applications for logged in user
export const getMyApplications = async (req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  try {
    const applicantId = req.user._id;
    if (req.query.summaryOnly !== undefined && !["true", "false"].includes(req.query.summaryOnly)) {
      return res.status(400).json({ success: false, message: "Invalid application summary option." });
    }
    if (req.query.summaryOnly === "true") {
      return res.json({ success: true, ...await talentApplicationSummary(applicantId) });
    }

    const access = await resolveSubscriptionStatus({ accountId: applicantId, role: "talent" });
    const trackingLocked = !access.eligibility.talentPublicProfile;
    const applications = await JobApplication.find({
      applicantId,
    })
      .populate({ path: "jobId", populate: { path: "employer", select: "companyName logo.url" } })
      .sort({ createdAt: -1 });

    const adminApplications = await AdminJobApplication.find({ applicantId }).populate("jobId").lean();
    const combined = [
      ...applications.map(row => {
        const application = row.toObject();
        if (application.jobId) Object.assign(application.jobId, jobApplicationMetadata(application.jobId));
        if (application.jobId?.employer?.logo) {
          const url = publicImageUrl(application.jobId.employer.logo.url);
          application.jobId.employer.logo = url ? { url } : undefined;
        }
        return { ...application, source: "employer" };
      }),
      ...adminApplications.map(row => ({ _id: row._id, source: "admin", applicantId: row.applicantId,
        status: row.status, appliedAt: row.appliedAt, createdAt: row.createdAt,
        jobId: row.jobId ? publicAdminJob(row.jobId) : null })),
    ].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    if (trackingLocked) {
      // Job details still need these records to show that the user applied.
      for (const application of combined) {
        delete application.status;
        delete application.updatedAt;
      }
    }
    res.status(200).json({ success: true, applications: combined, trackingLocked });
  } catch (error) {
    if (req.query.summaryOnly === "true") {
      return res.status(503).json({ success: false, message: "Unable to load your application figures. Please try again." });
    }
    next(error);
  }
};

// employer view applications for job
export const getJobApplications = async (req, res) => {
  res.set("Cache-Control", "private, no-store");
  try {
    const { jobId } = req.params;
    if (!/^[a-f\d]{24}$/i.test(jobId)) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid job ID." });
    }
    const job = await Job.findById(jobId).select("employer").lean();
    if (!job)
      return res
        .status(404)
        .json({ success: false, message: "Job not found." });
    if (String(job.employer) !== String(req.user._id)) {
      return res.status(403).json({
        success: false,
        message: "You are not authorized to view these applications.",
      });
    }
    const applications = await JobApplication.find({
      jobId,
      employerId: req.user._id,
      employerArchivedAt: null,
    })
      .populate("applicantId", "name fullName firstName lastName avatar email")
      .sort({ createdAt: -1 });
    const current = await Promise.all(
      applications.map(async (application) => {
        const hasSnapshot = Boolean(application.resumeSnapshot);
        let url = "";

        if (hasSnapshot) {
          url = publicCvAsset(application.resumeSnapshot.url)?.url || "";
        } else {
          const file = application.applicantId?._id
            ? await activeSavedCv(application.applicantId._id)
            : null;

          url = publicCvAsset(file?.url)?.url || "";
        }

        const resumeSource = url
          ? hasSnapshot
            ? "application"
            : "talent"
          : null;

        return {
          ...application.toObject(),
          resumeUrl: url,
          resumeSource,
          resumeDownloadPath: url
            ? `/api/applications/${application._id}/cv`
            : null,
        };
      }),
    );
    res.json({ success: true, applications: current });
  } catch {
    res.status(500).json({
      success: false,
      message: "Unable to load applications. Please try again.",
    });
  }
};
// Shared application-scoped CV ownership checks and download analytics.
export { getApplicationCv } from "./employerCvController.js";

// Employer Applications
export const getEmployerApplications = async (req, res) => {
  res.set("Cache-Control", "private, no-store");
  try {
    const employerId = req.user._id;

    const {
      q = "",
      status = "all",
      page,
      limit = "20",
      summaryOnly,
    } = req.query;
    const paginated = page !== undefined;
    if (
      typeof q !== "string" ||
      q.length > 200 ||
      typeof status !== "string" ||
      ![
        "all",
        "pending",
        "reviewed",
        "shortlisted",
        "rejected",
        "hired",
      ].includes(status) ||
      (paginated &&
        (typeof page !== "string" ||
          typeof limit !== "string" ||
          !/^[1-9]\d{0,5}$/.test(page) ||
          !/^[1-9]\d{0,2}$/.test(limit) ||
          Number(limit) > 100))
    ) {
      return res
        .status(400)
        .json({ message: "Invalid application search parameters." });
    }
    const owner = { employerId };
    const active = {
      ...owner,
      employerArchivedAt: null,
      ...(status === "all" ? {} : { status }),
    };
    let matchingTotal;
    const currentPage = paginated ? Number(page) : 1;
    const pageSize = Number(limit);
    let rowFilter = active;
    if (summaryOnly !== "true" && (paginated || q.trim())) {
      const pipeline = [{ $match: active }];
      if (q.trim()) {
        const regex = q.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        pipeline.push(
          {
            $lookup: {
              from: Talent.collection.name,
              localField: "applicantId",
              foreignField: "_id",
              pipeline: [
                {
                  $project: {
                    fullName: 1,
                    firstName: 1,
                    lastName: 1,
                    city: 1,
                    country: 1,
                  },
                },
              ],
              as: "talent",
            },
          },
          {
            $lookup: {
              from: Job.collection.name,
              localField: "jobId",
              foreignField: "_id",
              pipeline: [{ $project: { jobTitle: 1 } }],
              as: "job",
            },
          },
          {
            $match: {
              $or: [
                { "talent.fullName": { $regex: regex, $options: "i" } },
                { "talent.city": { $regex: regex, $options: "i" } },
                { "talent.country": { $regex: regex, $options: "i" } },
                { "job.jobTitle": { $regex: regex, $options: "i" } },
                {
                  $expr: {
                    $regexMatch: {
                      input: {
                        $concat: [
                          {
                            $ifNull: [
                              { $arrayElemAt: ["$talent.firstName", 0] },
                              "",
                            ],
                          },
                          " ",
                          {
                            $ifNull: [
                              { $arrayElemAt: ["$talent.lastName", 0] },
                              "",
                            ],
                          },
                        ],
                      },
                      regex,
                      options: "i",
                    },
                  },
                },
              ],
            },
          },
        );
      }
      // One aggregation snapshot supplies both matching totals and the bounded page.
      const [result] = await JobApplication.aggregate([
        ...pipeline,
        {
          $facet: {
            count: [{ $count: "total" }],
            rows: [
              { $sort: { createdAt: -1, _id: -1 } },
              ...(paginated
                ? [
                  { $skip: (currentPage - 1) * pageSize },
                  { $limit: pageSize },
                ]
                : []),
              { $project: { _id: 1 } },
            ],
          },
        },
      ]);
      matchingTotal = result.count[0]?.total || 0;
      const ids = result.rows;
      rowFilter = { ...active, _id: { $in: ids.map((item) => item._id) } };
    }
    const [applications, totalApplications, reviewedApplications, externalTotals] =
      await Promise.all([
        summaryOnly === "true"
          ? []
          : JobApplication.find(rowFilter)
            .populate({
              path: "applicantId",
              select:
                  "fullName firstName lastName email phone city country jobTitle experienceTime avatar resume",
            })
            .populate("jobId", "jobTitle")
            .sort({ createdAt: -1, _id: -1 }),
        JobApplication.countDocuments(owner),
        // Current reviewed status across all owner records, including archived applications.
        JobApplication.countDocuments({ ...owner, status: "reviewed" }),
        // Summary scope includes immutable owned events even when jobs are removed.
        summaryOnly === "true" ? employerExternalTotals(employerId) : null,
      ]);

    // Use the same authoritative saved selection as profile/download views.
    const applicantIds = [
      ...new Set(
        applications
          .map((app) => String(app.applicantId?._id || ""))
          .filter(Boolean),
      ),
    ];
    const resumeDocs = applicantIds.length
      ? await Resume.find({ talent: { $in: applicantIds } })
        .select("talent cvFiles")
        .lean()
      : [];
    const cvByTalent = new Map(applicantIds.map(id => [id, resumeDocs.filter(doc => String(doc.talent) === id)]));

    const talentResumeUrl = (app) => {
      const cv = selectActiveSavedCv(cvByTalent.get(String(app.applicantId?._id)) || [], app.applicantId?.resume);
      return publicCvAsset(cv?.url)?.url || "";
    };

    const applicationResume = (app) => {
      if (app.resumeSnapshot) {
        const url = publicCvAsset(app.resumeSnapshot.url)?.url || "";

        return {
          url,
          source: url ? "application" : null,
        };
      }

      const url = talentResumeUrl(app);

      return {
        url,
        source: url ? "talent" : null,
      };
    };

    const formatted = applications.map((app) => {
      const resume = applicationResume(app);

      return {
        id: app._id,
        status: app.status || "Pending",
        date: app.createdAt,
        appliedAt: app.appliedAt ?? app.createdAt,
        createdAt: app.createdAt,

        resumeUrl: resume.url,
        resumeSource: resume.source,
        resumeDownloadPath: resume.url
          ? `/api/applications/${app._id}/cv`
          : null,

        applicant: {
          id: app.applicantId?._id,
          name:
            app.applicantId?.fullName?.trim() ||
            [app.applicantId?.firstName, app.applicantId?.lastName]
              .filter((value) => typeof value === "string" && value.trim())
              .map((value) => value.trim())
              .join(" ") ||
            "Unknown",
          email: app.applicantId?.email,
          phone: app.applicantId?.phone,
          location: talentLocation(app.applicantId),
          jobTitle: app.applicantId?.jobTitle,
          experience: app.applicantId?.experienceTime,
          avatar:
            typeof app.applicantId?.avatar === "string"
              ? app.applicantId.avatar
              : app.applicantId?.avatar?.url,
          resume: resume.url || undefined,
        },

        job: {
          id: app.jobId?._id,
          title: app.jobId?.jobTitle,
        },
      };
    });

    res.status(200).json({
      success: true,
      applications: formatted,
      totalApplications,
      reviewedApplications,
      ...(externalTotals || {}),
      seenApplications: reviewedApplications, // Deprecated compatibility alias; no obsolete Seen status query.
      ...(paginated && summaryOnly !== "true"
        ? {
          pagination: {
            page: currentPage,
            limit: pageSize,
            total: matchingTotal,
            pages: Math.max(1, Math.ceil(matchingTotal / pageSize)),
          },
        }
        : {}),
    });
  } catch {
    return res
      .status(500)
      .json({ message: "Unable to load applications. Please try again." });
  }
};
const applicationStatuses = [
  "pending",
  "reviewed",
  "shortlisted",
  "hired",
  "rejected",
];
const statusTransitions = {
  pending: ["reviewed", "rejected"],
  reviewed: ["shortlisted", "rejected"],
  shortlisted: ["hired", "rejected"],
  hired: [],
  rejected: [],
};
const savedStatus = (application) => ({
  applicationId: String(application._id),
  talentId: String(application.applicantId),
  jobId: String(application.jobId),
  status: application.status,
  updatedAt: application.updatedAt,
});
export const updateApplicationStatus = async (req, res) => {
  try {
    const { applicationId } = req.params;
    const { status, expectedStatus } = req.body || {};
    if (
      !/^[a-f\d]{24}$/i.test(applicationId) ||
      !applicationStatuses.includes(status) ||
      !applicationStatuses.includes(expectedStatus)
    ) {
      return res.status(400).json({
        message:
          "A valid application ID, status and expectedStatus are required.",
      });
    }
    const filter = { _id: applicationId, employerId: req.user._id };
    const current = await JobApplication.findOne(filter);
    if (!current)
      return res.status(404).json({ message: "Application not found." });
    if (current.employerArchivedAt)
      return res
        .status(409)
        .json({ message: "Application is archived. Refresh your list." });
    if (current.status === status)
      return res.json({ success: true, application: savedStatus(current) });
    if (current.status !== expectedStatus)
      return res.status(409).json({
        message: "This application changed. Refresh before trying again.",
        application: savedStatus(current),
      });
    if (!statusTransitions[current.status]?.includes(status))
      return res.status(400).json({
        message: "This status transition is not allowed.",
        application: savedStatus(current),
      });
    const intent = applicationEvent("application-status", current, status);
    const saved = await JobApplication.findOneAndUpdate(
      { ...filter, status: expectedStatus, employerArchivedAt: null },
      {
        $set: {
          status,
          ...(intent ? { notificationNextAttemptAt: intent.occurredAt } : {}),
        },
        ...(intent ? { $push: { notificationOutbox: intent } } : {}),
      },
      { new: true, runValidators: true },
    );
    if (saved)
      return res.json({ success: true, application: savedStatus(saved) });
    const latest = await JobApplication.findOne(filter);
    if (!latest)
      return res.status(404).json({ message: "Application not found." });
    if (latest.employerArchivedAt)
      return res
        .status(409)
        .json({ message: "Application is archived. Refresh your list." });
    if (latest.status === status)
      return res.json({ success: true, application: savedStatus(latest) });
    return res.status(409).json({
      message: "This application changed. Refresh before trying again.",
      application: savedStatus(latest),
    });
  } catch {
    return res.status(500).json({
      message: "Unable to update application status. Please try again.",
    });
  }
};

export const archiveApplication = async (req, res) => {
  try {
    const { applicationId } = req.params;
    if (!/^[a-f\d]{24}$/i.test(applicationId))
      return res.status(400).json({ message: "Invalid application ID." });
    const owner = { _id: applicationId, employerId: req.user._id };
    // Missing metadata is legacy active data. Set the first archive timestamp once.
    const saved = await JobApplication.findOneAndUpdate(
      { ...owner, employerArchivedAt: null },
      {
        $set: {
          employerArchivedAt: new Date(),
          employerArchivedBy: req.user._id,
        },
      },
      { new: true, runValidators: true, timestamps: false },
    );
    const application = saved || (await JobApplication.findOne(owner));
    if (!application)
      return res.status(404).json({ message: "Application not found." });
    res.json({
      success: true,
      application: {
        applicationId: String(application._id),
        status: application.status,
        employerArchivedAt: application.employerArchivedAt,
      },
    });
  } catch {
    res
      .status(500)
      .json({ message: "Unable to archive application. Please try again." });
  }
};

// Get CV options and applicant details for the job application form.
export const getApplicationCvOptions = async (req, res) => {
  res.set("Cache-Control", "private, no-store");

  try {
    const talentId = req.user._id;

    const [talent, resumeDocs, rewrites] = await Promise.all([
      Talent.findById(talentId)
        .select("fullName firstName lastName email phone resume")
        .lean(),

      Resume.find({ talent: talentId })
        .select("talent cvFiles")
        .lean(),

      CvRewrite.find({ talent: talentId })
        .select(
          "_id sourceCv.fileName sourceCv.format job.title job.company revision createdAt updatedAt"
        )
        .sort({ createdAt: -1, _id: -1 })
        .lean(),
    ]);

    if (!talent) {
      return res.status(404).json({
        success: false,
        message: "Talent account not found.",
      });
    }

    const name =
      talent.fullName?.trim() ||
      [talent.firstName, talent.lastName]
        .filter(value => typeof value === "string" && value.trim())
        .map(value => value.trim())
        .join(" ");

    const cvOptions = [];

    const masterCv = selectActiveSavedCv(resumeDocs, talent.resume);
    const masterAsset = publicCvAsset(masterCv?.url);

    if (masterCv?._id && masterAsset?.url) {
      const format = String(masterCv.type || "").toUpperCase();

      cvOptions.push({
        type: "master",
        fileId: String(masterCv._id),
        label: "Master CV",
        fileName: masterCv.name || "Master CV",
        format: format === "DOCX" || format === "DOC"
          ? format
          : "PDF",
      });
    }

    for (const rewrite of rewrites) {
      const title = rewrite.job?.title?.trim();
      const company = rewrite.job?.company?.trim();

      cvOptions.push({
        type: "tailored",
        rewriteId: String(rewrite._id),
        revision: rewrite.revision,
        label: [
          title || "Tailored CV",
          company,
        ].filter(Boolean).join(" at "),
        fileName: rewrite.sourceCv?.fileName || "Tailored CV",
        format: "PDF",
        job: {
          title: title || "",
          company: company || "",
        },
        createdAt: rewrite.createdAt,
        updatedAt: rewrite.updatedAt,
      });
    }

    return res.json({
      success: true,
      applicant: {
        name: name || "Talent",
        email: talent.email || "",
        phone: talent.phone || "",
      },
      cvOptions,
    });
  } catch (error) {
    console.error("Get application CV options error:", error);

    return res.status(503).json({
      success: false,
      message: "Unable to load your application details. Please try again.",
    });
  }
};
