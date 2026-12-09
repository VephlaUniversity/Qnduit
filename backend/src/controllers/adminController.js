import mongoose from "mongoose";
import { resolveSubscriptionStatus } from "../services/subscriptionStatus.js";
import { ADMIN_PROFILE_FIELDS, adminProfileDTO } from "../services/adminProfile.js";
import { verificationBadgeDTO, withVerificationBadge } from "../services/verificationBadge.js";
import Talent from "../models/Talent.js";
import Employer from "../models/Employer.js";
import Job from "../models/Job.js";
import Meeting from "../models/Meeting.js";
import TalentSubscription from "../models/TalentSubscription.js";
import EmployerSubscription from "../models/EmployerSubscription.js";
import TalentPayment from "../models/TalentPayment.js";
import EmployerPayment from "../models/EmployerPayment.js";

const adminProfileDetail = (Model, type) => async (req, res) => {
  res.set("Cache-Control", "private, no-store");
  if (req.user?.role !== "admin" || !/^[a-f\d]{24}$/i.test(String(req.user?._id || ""))) {
    return res.status(403).json({ success: false, code: "ADMIN_REQUIRED", message: "Admin access is required." });
  }
  if (!/^[a-f\d]{24}$/i.test(req.params.id || "")) {
    return res.status(400).json({ success: false, code: "INVALID_PROFILE_ID", message: "Invalid profile ID." });
  }
  try {
    const account = await Model.findById(req.params.id).select(ADMIN_PROFILE_FIELDS[type]).lean();
    if (!account) return res.status(404).json({ success: false, code: "PROFILE_NOT_FOUND", message: "Account not found." });
    return res.json({ success: true, profile: adminProfileDTO(type, account) });
  } catch {
    return res.status(500).json({ success: false, code: "PROFILE_SERVICE_ERROR", message: "Unable to load account details. Please try again." });
  }
};
export const getAdminTalentProfile = adminProfileDetail(Talent, "talent");
export const getAdminEmployerProfile = adminProfileDetail(Employer, "employer");

// ADMIN DASHBOARD

export const getAdminDashboard = async (req, res) => {
  try {
    const [
      jobs,
      employers,
      talents,
      savedCandidates,
      meetings,
      recentTalents,
      recentEmployers,
      recentJobs,
      chartData,
    ] = await Promise.all([
      Job.countDocuments({ isDeleted: false }),

      Employer.countDocuments(),

      Talent.countDocuments(),

      Employer.aggregate([
        {
          $project: {
            savedCount: {
              $size: {
                $ifNull: ["$savedCandidates", []],
              },
            },
          },
        },
        {
          $group: {
            _id: null,
            total: {
              $sum: "$savedCount",
            },
          },
        },
      ]),

      Meeting.countDocuments({
        isDeleted: false,
      }),

      Talent.find()
        .select(
          "firstName lastName fullName email jobTitle location isVerified verificationBadgeOverride accountStatus createdAt avatar"
        )
        .sort({ createdAt: -1 })
        .limit(5)
        .lean(),

      Employer.find()
        .select(
          "firstName lastName companyName displayName email location isVerified verificationBadgeOverride accountStatus createdAt logo paymentStatus"
        )
        .sort({ createdAt: -1 })
        .limit(5)
        .lean(),

      Job.find({ isDeleted: false })
        .populate(
          "employer",
          "companyName displayName firstName lastName"
        )
        .select(
          "jobTitle location workType applicantsCount status deadlineDate createdAt flagged"
        )
        .sort({ createdAt: -1 })
        .limit(10)
        .lean(),

      getJobChartData(),
    ]);

    const wishlistCount = savedCandidates[0]?.total || 0;

    res.json({
      success: true,

      stats: {
        jobs,
        employers,
        candidates: talents,
        reviews: meetings,
        wishlist: wishlistCount,
      },

      chartData,

      recentCandidates: recentTalents.map(withVerificationBadge),
      recentEmployers: recentEmployers.map(withVerificationBadge),
      recentJobs,
    });
  } catch (error) {
    console.error("Admin dashboard error:", error);

    res.status(500).json({
      success: false,
      message: "Failed to load admin dashboard",
    });
  }
};

// TALENTS 
export const getAdminTalents = async (req, res) => {
  try {
    const {
      page = 1,
      limit = 10,
      search = "",
      sort = "-createdAt",
    } = req.query;

    const pageNumber = Math.max(Number(page), 1);
    const limitNumber = Math.min(Math.max(Number(limit), 1), 100);

    const filter = {};

    if (search.trim()) {
      const regex = new RegExp(search.trim(), "i");

      filter.$or = [
        { firstName: regex },
        { lastName: regex },
        { fullName: regex },
        { email: regex },
        { jobTitle: regex },
        { location: regex },
      ];
    }

    const [talents, total] = await Promise.all([
      Talent.find(filter)
        .select(
          "firstName lastName fullName email jobTitle location isVerified verificationBadgeOverride accountStatus createdAt avatar"
        )
        .sort(sort)
        .skip((pageNumber - 1) * limitNumber)
        .limit(limitNumber)
        .lean(),

      Talent.countDocuments(filter),
    ]);

    res.json({
      success: true,
      data: talents.map(withVerificationBadge),
      pagination: {
        page: pageNumber,
        limit: limitNumber,
        total,
        totalPages: Math.ceil(total / limitNumber),
      },
    });
  } catch (error) {
    console.error("Get admin talents error:", error);

    res.status(500).json({
      success: false,
      message: "Failed to load candidates",
    });
  }
};

// UPDATE TALENT STATUS
export const updateTalentStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    if (!["active", "suspended"].includes(status)) {
      return res.status(400).json({
        success: false,
        message: "Invalid account status",
      });
    }

    const talent = await Talent.findByIdAndUpdate(
      id,
      {
        $set: { accountStatus: status },
        $inc: { portfolioShareRevision: 1 },
      },
      {
        new: true,
      }
    ).select("-password");

    if (!talent) {
      return res.status(404).json({
        success: false,
        message: "Candidate not found",
      });
    }

    res.json({
      success: true,
      message: `Candidate ${status === "active" ? "reactivated" : "suspended"}`,
      data: talent,
    });
  } catch (error) {
    console.error("Update talent status error:", error);

    res.status(500).json({
      success: false,
      message: "Failed to update candidate status",
    });
  }
};

// DELETE TALENT
export const deleteTalent = async (req, res) => {
  try {
    const { id } = req.params;

    const talent = await Talent.findByIdAndDelete(id);

    if (!talent) {
      return res.status(404).json({
        success: false,
        message: "Candidate not found",
      });
    }

    res.json({
      success: true,
      message: "Candidate deleted successfully",
    });
  } catch (error) {
    console.error("Delete talent error:", error);

    res.status(500).json({
      success: false,
      message: "Failed to delete candidate",
    });
  }
};

// Both canonical and compatibility routes use this same badge-only action.
const updateVerificationBadge = (Model, responseKey, label) => async (req, res) => {
  // Defense in depth: route guards are mandatory too.
  if (!req.user || req.user.role !== "admin" || !mongoose.isValidObjectId(req.user._id)) {
    return res.status(403).json({ success: false, message: "Admin authorization is required." });
  }
  const { id } = req.params;
  const verified = req.body?.verified;
  if (!mongoose.isValidObjectId(id) || typeof verified !== "boolean") {
    return res.status(400).json({ success: false, message: "A valid account ID and boolean verified value are required." });
  }
  try {
    const account = await Model.findByIdAndUpdate(id, { $set: {
      verificationBadgeOverride: verified,
      verificationBadgeDecidedBy: req.user._id,
      verificationBadgeDecidedAt: new Date(),
    } }, { new: true, runValidators: true }).select("_id verificationBadgeOverride").lean();
    if (!account) return res.status(404).json({ success: false, message: `${label} not found.` });
    return res.json({
      success: true,
      message: `${label} badge ${verified ? "granted" : "removed"}.`,
      [responseKey]: { _id: String(account._id), ...verificationBadgeDTO(account) },
    });
  } catch (error) {
    console.error("Update verification badge error:", error);
    return res.status(500).json({ success: false, message: "Unable to update verification badge." });
  }
};

export const updateTalentVerification = updateVerificationBadge(Talent, "talent", "Candidate");

// EMPLOYERS
export const getAdminEmployers = async (req, res) => {
  try {
    const {
      page = 1,
      limit = 10,
      search = "",
      sort = "-createdAt",
    } = req.query;

    const pageNumber = Math.max(Number(page), 1);
    const limitNumber = Math.min(Math.max(Number(limit), 1), 100);

    const filter = {};

    if (search.trim()) {
      const regex = new RegExp(search.trim(), "i");

      filter.$or = [
        { firstName: regex },
        { lastName: regex },
        { companyName: regex },
        { displayName: regex },
        { email: regex },
        { companyIndustry: regex },
        { location: regex },
      ];
    }

    const [employers, total] = await Promise.all([
      Employer.find(filter)
        .select(
          "firstName lastName companyName displayName email companyIndustry location address isVerified verificationBadgeOverride accountStatus createdAt logo paymentStatus selectedPlan"
        )
        .sort(sort)
        .skip((pageNumber - 1) * limitNumber)
        .limit(limitNumber)
        .lean(),

      Employer.countDocuments(filter),
    ]);

    res.json({
      success: true,
      data: employers.map(withVerificationBadge),
      pagination: {
        page: pageNumber,
        limit: limitNumber,
        total,
        totalPages: Math.ceil(total / limitNumber),
      },
    });
  } catch (error) {
    console.error("Get admin employers error:", error);

    res.status(500).json({
      success: false,
      message: "Failed to load employers",
    });
  }
};

// EMPLOYER STATUS
export const updateEmployerStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    if (!["active", "suspended"].includes(status)) {
      return res.status(400).json({
        success: false,
        message: "Invalid account status",
      });
    }

    const employer = await Employer.findByIdAndUpdate(
      id,
      {
        accountStatus: status,
      },
      {
        new: true,
      }
    ).select("-password");

    if (!employer) {
      return res.status(404).json({
        success: false,
        message: "Employer not found",
      });
    }

    res.json({
      success: true,
      message: `Employer ${
        status === "active" ? "reactivated" : "suspended"
      }`,
      data: employer,
    });
  } catch (error) {
    console.error("Update employer status error:", error);

    res.status(500).json({
      success: false,
      message: "Failed to update employer status",
    });
  }
};

export const updateEmployerVerification = updateVerificationBadge(Employer, "employer", "Employer");

// DELETE EMPLOYER
export const deleteEmployer = async (req, res) => {
  try {
    const { id } = req.params;

    const employer = await Employer.findByIdAndDelete(id);

    if (!employer) {
      return res.status(404).json({
        success: false,
        message: "Employer not found",
      });
    }

    res.json({
      success: true,
      message: "Employer deleted successfully",
    });
  } catch (error) {
    console.error("Delete employer error:", error);

    res.status(500).json({
      success: false,
      message: "Failed to delete employer",
    });
  }
};

// JOBS
export const getAdminJobs = async (req, res) => {
  try {
    const {
      page = 1,
      limit = 10,
      search = "",
      sort = "newest",
    } = req.query;

    const pageNumber = Math.max(Number(page) || 1, 1);
    const limitNumber = Math.min(
      Math.max(Number(limit) || 10, 1),
      100
    );

    const filter = {
      isDeleted: false,
    };

    const searchTerm = search.trim();

    if (searchTerm) {
      const regex = new RegExp(
        searchTerm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
        "i"
      );

      filter.$or = [
        { jobTitle: regex },
        { location: regex },
        { category: regex },
        { workType: regex },
      ];
    }

    const sortOptions = {
      newest: { createdAt: -1 },
      oldest: { createdAt: 1 },
      "applicants-desc": { applicantsCount: -1 },
      "title-asc": { jobTitle: 1 },
    };

    const sortOrder = sortOptions[sort] || sortOptions.newest;

    const [jobs, total] = await Promise.all([
      Job.find(filter)
        .populate(
          "employer",
          "companyName displayName firstName lastName email"
        )
        .sort(sortOrder)
        .skip((pageNumber - 1) * limitNumber)
        .limit(limitNumber)
        .lean(),

      Job.countDocuments(filter),
    ]);

    res.json({
      success: true,
      data: jobs,
      pagination: {
        page: pageNumber,
        limit: limitNumber,
        total,
        totalPages: Math.ceil(total / limitNumber),
      },
    });
  } catch (error) {
    console.error("Get admin jobs error:", error);

    res.status(500).json({
      success: false,
      message: "Failed to load jobs",
    });
  }
};

// GET JOBS
export const getAdminJob = async (req, res) => {
  try {
    const { id } = req.params;

    const job = await Job.findOne({
      _id: id,
      isDeleted: false,
    })
      .populate(
        "employer",
        "companyName displayName firstName lastName email location"
      )
      .lean();

    if (!job) {
      return res.status(404).json({
        success: false,
        message: "Job not found",
      });
    }

    res.json({
      success: true,
      data: job,
    });
  } catch (error) {
    console.error("Get admin job error:", error);

    res.status(500).json({
      success: false,
      message: "Failed to load job",
    });
  }
};

// JOB FLAG
export const toggleJobFlag = async (req, res) => {
  try {
    const { id } = req.params;

    const job = await Job.findOne({
      _id: id,
      isDeleted: false,
    });

    if (!job) {
      return res.status(404).json({
        success: false,
        message: "Job not found",
      });
    }

    job.flagged = !job.flagged;

    await job.save();

    res.json({
      success: true,
      message: job.flagged
        ? "Job flagged successfully"
        : "Job unflagged successfully",
      data: job,
    });
  } catch (error) {
    console.error("Toggle job flag error:", error);

    res.status(500).json({
      success: false,
      message: "Failed to update job flag",
    });
  }
};

// DELETE JOB
export const deleteAdminJob = async (req, res) => {
  try {
    const { id } = req.params;

    const job = await Job.findOneAndUpdate(
      {
        _id: id,
        isDeleted: false,
      },
      {
        isDeleted: true,
      },
      {
        new: true,
      }
    );

    if (!job) {
      return res.status(404).json({
        success: false,
        message: "Job not found",
      });
    }

    res.json({
      success: true,
      message: "Job deleted successfully",
    });
  } catch (error) {
    console.error("Delete admin job error:", error);

    res.status(500).json({
      success: false,
      message: "Failed to delete job",
    });
  }
};

//JOB CHART
const getJobChartData = async () => {
  const now = new Date();

  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);

  const startOfWeek = new Date(now);
  startOfWeek.setHours(0, 0, 0, 0);
  startOfWeek.setDate(startOfWeek.getDate() - 6);

  const startOfYear = new Date(now.getFullYear(), 0, 1);

  const [day, week, month, year] = await Promise.all([

    Job.aggregate([
      {
        $match: {
          isDeleted: false,
          createdAt: {
            $gte: new Date(now.getTime() - 24 * 60 * 60 * 1000),
            $lte: now,
          },
        },
      },
      {
        $group: {
          _id: {
            hour: { $hour: "$createdAt" },
          },
          value: {
            $sum: 1,
          },
        },
      },
      {
        $sort: {
          "_id.hour": 1,
        },
      },
    ]),

    Job.aggregate([
      {
        $match: {
          isDeleted: false,
          createdAt: {
            $gte: startOfWeek,
            $lte: now,
          },
        },
      },
      {
        $group: {
          _id: {
            year: { $year: "$createdAt" },
            dayOfYear: { $dayOfYear: "$createdAt" },
          },
          value: {
            $sum: 1,
          },
        },
      },
      {
        $sort: {
          "_id.year": 1,
          "_id.dayOfYear": 1,
        },
      },
    ]),

    Job.aggregate([
      {
        $match: {
          isDeleted: false,
          createdAt: {
            $gte: startOfYear,
            $lte: now,
          },
        },
      },
      {
        $group: {
          _id: {
            year: { $year: "$createdAt" },
            monthNumber: { $month: "$createdAt" },
          },
          value: {
            $sum: 1,
          },
        },
      },
      {
        $sort: {
          "_id.year": 1,
          "_id.monthNumber": 1,
        },
      },
    ]),

    Job.aggregate([
      {
        $match: {
          isDeleted: false,
        },
      },
      {
        $group: {
          _id: {
            year: { $year: "$createdAt" },
          },
          value: {
            $sum: 1,
          },
        },
      },
      {
        $sort: {
          "_id.year": 1,
        },
      },
    ]),
  ]);

  const formatDate = (date) =>
    date.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
    });

  const dayData = Array.from({ length: 24 }, (_, hour) => {
    const found = day.find(
      (item) => item?._id?.hour === hour
    );

    return {
      name: `${hour}:00`,
      value: found?.value || 0,
    };
  });

  const weekData = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(startOfWeek);
    date.setDate(startOfWeek.getDate() + index);

    const yearNumber = date.getFullYear();

    const startOfYearForDate = new Date(
      yearNumber,
      0,
      1
    );

    const dayOfYear =
      Math.floor(
        (date - startOfYearForDate) /
          (1000 * 60 * 60 * 24)
      ) + 1;

    const found = week.find(
      (item) =>
        item?._id?.year === yearNumber &&
        item?._id?.dayOfYear === dayOfYear
    );

    return {
      name: formatDate(date),
      value: found?.value || 0,
    };
  });

  const monthData = Array.from(
    { length: 12 },
    (_, index) => {
      const monthNumber = index + 1;

      const found = month.find(
        (item) =>
          item?._id?.year === now.getFullYear() &&
          item?._id?.monthNumber === monthNumber
      );

      return {
        name: new Date(
          now.getFullYear(),
          index,
          1
        ).toLocaleDateString("en-US", {
          month: "short",
        }),
        value: found?.value || 0,
      };
    }
  );

  const yearData = year.map((item) => ({
    name: String(item?._id?.year),
    value: item?.value || 0,
  }));

  return {
    day: dayData,
    week: weekData,
    month: monthData,
    year: yearData,
  };
};

// ADMIN SUBSCRIPTION STATS

export const getAdminSubscriptionStats = async (req, res) => {
  try {
    const [
      talentSubscribers,
      employerSubscribers,
      talentRevenue,
      employerRevenue,
    ] = await Promise.all([
      TalentSubscription.countDocuments({
        status: "active",
      }),

      EmployerSubscription.countDocuments({
        status: "active",
      }),

      TalentPayment.aggregate([
        {
          $match: {
            status: "successful",
          },
        },
        {
          $group: {
            _id: null,
            total: { $sum: "$amount" },
          },
        },
      ]),

      EmployerPayment.aggregate([
        {
          $match: {
            status: "successful",
          },
        },
        {
          $group: {
            _id: null,
            total: { $sum: "$amount" },
          },
        },
      ]),
    ]);

    const revenue =
      (talentRevenue[0]?.total || 0) +
      (employerRevenue[0]?.total || 0);

    res.json({
      success: true,
      stats: {
        revenue,
        talentSubscribers,
        employerSubscribers,
      },
    });
  } catch (error) {
    console.error(
      "Get admin subscription stats error:",
      error
    );

    res.status(500).json({
      success: false,
      message: "Failed to load subscription statistics",
    });
  }
};

// ADMIN SUBSCRIPTIONS
export const getAdminSubscriptions = async (req, res) => {
  try {
    const {
      type,
      page = 1,
      limit = 10,
      search = "",
      sort = "newest",
    } = req.query;

    if (!["talent", "employer"].includes(type)) {
      return res.status(400).json({
        success: false,
        message: "Invalid subscription type",
      });
    }

    const pageNumber = Math.max(Number(page) || 1, 1);
    const limitNumber = Math.min(
      Math.max(Number(limit) || 10, 1),
      100
    );

    const skip = (pageNumber - 1) * limitNumber;
    const searchTerm = search.trim();

    const sortDirection =
      sort === "oldest" ? 1 : -1;

    if (type === "talent") {
      const match = {};

      if (searchTerm) {
        match.$or = [
          {
            "talent.firstName": {
              $regex: searchTerm,
              $options: "i",
            },
          },
          {
            "talent.lastName": {
              $regex: searchTerm,
              $options: "i",
            },
          },
          {
            "talent.fullName": {
              $regex: searchTerm,
              $options: "i",
            },
          },
          {
            "talent.email": {
              $regex: searchTerm,
              $options: "i",
            },
          },
          {
            plan: {
              $regex: searchTerm,
              $options: "i",
            },
          },
        ];
      }

      const pipeline = [
        {
          $lookup: {
            from: "talents",
            localField: "talent",
            foreignField: "_id",
            as: "talent",
          },
        },

        {
          $unwind: {
            path: "$talent",
            preserveNullAndEmptyArrays: false,
          },
        },

        ...(searchTerm
          ? [{ $match: match }]
          : []),

        {
          $sort: {
            createdAt: sortDirection,
          },
        },

        {
          $facet: {
            data: [
              {
                $skip: skip,
              },
              {
                $limit: limitNumber,
              },
            ],

            total: [
              {
                $count: "count",
              },
            ],
          },
        },
      ];

      const result =
        await TalentSubscription.aggregate(
          pipeline
        );

      const data = result[0]?.data || [];

      const total =
        result[0]?.total?.[0]?.count || 0;

      const rows = await Promise.all(
        data.map(async (subscription) => {
          const latestPayment =
            await TalentPayment.findOne({
              talent: subscription.talent._id,
              status: "successful",
            })
              .sort({ createdAt: -1 })
              .lean();

          return {
            id: subscription._id,
            type: "talent",
            accountId: String(subscription.talent._id),

            name:
              subscription.talent.fullName ||
              `${subscription.talent.firstName || ""} ${
                subscription.talent.lastName || ""
              }`.trim(),

            email: subscription.talent.email || "",

            plan: subscription.plan,

            status: subscription.status,

            startDate:
              subscription.currentPeriodStart ||
              subscription.createdAt,

            endDate:
              subscription.currentPeriodEnd || null,

            avatar:
              subscription.talent.avatar || null,

            lastPayment:
              latestPayment?.paidAt ||
              latestPayment?.createdAt ||
              null,

            amount:
              latestPayment?.amount != null
                ? `${latestPayment.currency || "USD"} ${Number(
                    latestPayment.amount
                  ).toFixed(2)}`
                : null,

            currency:
              latestPayment?.currency || null,

            transactionId:
              latestPayment?.transactionId || null,
          };
        })
      );

      return res.json({
        success: true,
        data: rows,
        pagination: {
          page: pageNumber,
          limit: limitNumber,
          total,
          totalPages: Math.ceil(
            total / limitNumber
          ),
        },
      });
    }

    // Plan search must use the same validated effective access as the displayed row.
    const effectiveSearch = searchTerm ? new RegExp(searchTerm, "i") : null;
    const effectiveAccess = new Map();

    const employerPipeline = [
      {
        $lookup: {
          from: "employers",
          localField: "employer",
          foreignField: "_id",
          as: "employer",
        },
      },

      {
        $unwind: {
          path: "$employer",
          preserveNullAndEmptyArrays: false,
        },
      },

      {
        $sort: {
          createdAt: sortDirection,
        },
      },

      ...(!effectiveSearch ? [{
        $facet: {
          data: [
            {
              $skip: skip,
            },
            {
              $limit: limitNumber,
            },
          ],

          total: [
            {
              $count: "count",
            },
          ],
        },
      }] : []),
    ];

    const result =
      await EmployerSubscription.aggregate(
        employerPipeline
      );

    let data = result[0]?.data || [];
    let total = result[0]?.total?.[0]?.count || 0;
    if (effectiveSearch) {
      // Resolve before filtering/pagination so invalid or expired paid evidence
      // cannot be matched as a paid plan, and totals describe the displayed rows.
      const matches = await Promise.all(result.map(async subscription => {
        const accountId = String(subscription.employer._id);
        const access = await resolveSubscriptionStatus({ role: "employer", accountId });
        effectiveAccess.set(accountId, access);
        const employer = subscription.employer;
        return [employer.firstName, employer.lastName, employer.companyName,
          employer.displayName, employer.email, access.effectivePlan]
          .some(value => effectiveSearch.test(value || ""));
      }));
      const filtered = result.filter((_subscription, index) => matches[index]);
      total = filtered.length;
      data = filtered.slice(skip, skip + limitNumber);
    }

    const rows = await Promise.all(
      data.map(async (subscription) => {
        const latestPayment =
          await EmployerPayment.findOne({
            employer: subscription.employer._id,
            status: "successful",
          })
            .sort({ createdAt: -1 })
            .lean();

        const access = effectiveAccess.get(String(subscription.employer._id))
          || await resolveSubscriptionStatus({ role: "employer", accountId: subscription.employer._id });
        return {
          id: subscription._id,
          type: "employer",
          accountId: String(subscription.employer._id),

          name:
            subscription.employer.companyName ||
            subscription.employer.displayName ||
            `${subscription.employer.firstName || ""} ${
              subscription.employer.lastName || ""
            }`.trim(),

          email:
            subscription.employer.email || "",

          plan: access.effectivePlan,
          fundedPlan: subscription.plan,

          status: subscription.status,

          startDate:
            subscription.currentPeriodStart ||
            subscription.createdAt,

          endDate:
            subscription.currentPeriodEnd || null,

          logo:
            subscription.employer.logo || null,

          lastPayment:
            latestPayment?.paidAt ||
            latestPayment?.createdAt ||
            null,

          amount:
            latestPayment?.amount != null
              ? `${latestPayment.currency || "USD"} ${Number(
                  latestPayment.amount
                ).toFixed(2)}`
              : null,

          currency:
            latestPayment?.currency || null,

          transactionId:
            latestPayment?.transactionId || null,
        };
      })
    );

    return res.json({
      success: true,
      data: rows,
      pagination: {
        page: pageNumber,
        limit: limitNumber,
        total,
        totalPages: Math.ceil(
          total / limitNumber
        ),
      },
    });
  } catch (error) {
    console.error(
      "Get admin subscriptions error:",
      error
    );

    return res.status(500).json({
      success: false,
      message: "Failed to load subscriptions",
      error: error.message,
    });
  }
};

// ADMIN SUBSCRIPTION DETAILS
export const getAdminSubscription = async (
  req,
  res
) => {
  try {
    const { type, id } = req.params;

    if (!["talent", "employer"].includes(type)) {
      return res.status(400).json({
        success: false,
        message:
          "Invalid subscription type",
      });
    }

    let subscription;

    if (type === "talent") {
      subscription =
        await TalentSubscription.findById(id)
          .populate(
            "talent",
            "firstName lastName fullName email phone location jobTitle experienceTime avatar resume"
          )
          .lean();
    } else {
      subscription =
        await EmployerSubscription.findById(id)
          .populate(
            "employer",
            "firstName lastName companyName displayName email phone location accountType logo"
          )
          .lean();
    }

    if (!subscription) {
      return res.status(404).json({
        success: false,
        message: "Subscription not found",
      });
    }

    const payments =
      type === "talent"
        ? await TalentPayment.find({
          talent: subscription.talent?._id,
        })
          .sort({ createdAt: -1 })
          .lean()
        : await EmployerPayment.find({
          employer: subscription.employer?._id,
        })
          .sort({ createdAt: -1 })
          .lean();

    res.json({
      success: true,
      subscription: {
        ...subscription,
        displayStatus:
          getSubscriptionDisplayStatus(
            subscription
          ),
      },
      payments,
    });
  } catch (error) {
    console.error(
      "Get admin subscription error:",
      error
    );

    res.status(500).json({
      success: false,
      message:
        "Failed to load subscription",
    });
  }
};
