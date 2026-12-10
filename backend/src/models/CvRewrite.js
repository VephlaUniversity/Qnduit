
import mongoose from "mongoose";

const { Schema } = mongoose;

const contactSchema = new Schema(
  {
    fullName: { type: String, trim: true, maxlength: 200 },
    professionalTitle: { type: String, trim: true, maxlength: 200 },
    email: { type: String, trim: true, maxlength: 254 },
    phone: { type: String, trim: true, maxlength: 50 },
    location: { type: String, trim: true, maxlength: 200 },
    linkedin: { type: String, trim: true, maxlength: 500 },
    website: { type: String, trim: true, maxlength: 500 },
  },
  { _id: false }
);

const experienceSchema = new Schema(
  {
    title: { type: String, trim: true, maxlength: 200 },
    company: { type: String, trim: true, maxlength: 200 },
    location: { type: String, trim: true, maxlength: 200 },
    startDate: { type: String, trim: true, maxlength: 50 },
    endDate: { type: String, trim: true, maxlength: 50 },
    description: { type: String, maxlength: 5000 },
    achievements: {
      type: [{ type: String, maxlength: 2000 }],
      default: [],
    },
  },
  { _id: false }
);

const educationSchema = new Schema(
  {
    institution: { type: String, trim: true, maxlength: 200 },
    qualification: { type: String, trim: true, maxlength: 200 },
    fieldOfStudy: { type: String, trim: true, maxlength: 200 },
    location: { type: String, trim: true, maxlength: 200 },
    startDate: { type: String, trim: true, maxlength: 50 },
    endDate: { type: String, trim: true, maxlength: 50 },
    details: { type: String, maxlength: 3000 },
  },
  { _id: false }
);

const projectSchema = new Schema(
  {
    name: { type: String, trim: true, maxlength: 200 },
    role: { type: String, trim: true, maxlength: 200 },
    dates: { type: String, trim: true, maxlength: 100 },
    description: { type: String, maxlength: 3000 },
    technologies: {
      type: [{ type: String, maxlength: 120 }],
      default: [],
    },
    achievements: {
      type: [{ type: String, maxlength: 2000 }],
      default: [],
    },
  },
  { _id: false }
);

const certificationSchema = new Schema(
  {
    name: { type: String, trim: true, maxlength: 200 },
    issuer: { type: String, trim: true, maxlength: 200 },
    date: { type: String, trim: true, maxlength: 100 },
    credentialId: { type: String, trim: true, maxlength: 200 },
    credentialUrl: { type: String, trim: true, maxlength: 500 },
  },
  { _id: false }
);

const languageSchema = new Schema(
  {
    name: { type: String, trim: true, maxlength: 100 },
    proficiency: { type: String, trim: true, maxlength: 100 },
  },
  { _id: false }
);

const additionalSectionSchema = new Schema(
  {
    heading: { type: String, trim: true, maxlength: 200 },
    items: {
      type: [{ type: String, maxlength: 3000 }],
      default: [],
    },
  },
  { _id: false }
);

const cvContentSchema = new Schema(
  {
    contact: {
      type: contactSchema,
      default: () => ({}),
    },
    professionalSummary: {
      type: String,
      maxlength: 5000,
      default: "",
    },
    skills: {
      type: [{ type: String, maxlength: 120 }],
      default: [],
    },
    experience: {
      type: [experienceSchema],
      default: [],
    },
    education: {
      type: [educationSchema],
      default: [],
    },
    projects: {
      type: [projectSchema],
      default: [],
    },
    certifications: {
      type: [certificationSchema],
      default: [],
    },
    languages: {
      type: [languageSchema],
      default: [],
    },
    additionalSections: {
      type: [additionalSectionSchema],
      default: [],
    },
  },
  { _id: false, strict: "throw" }
);


const claimEvidenceSchema = new Schema(
  {
    path: {
      type: String,
      required: true,
      trim: true,
      maxlength: 500,
    },
    segmentIds: {
      type: [{
        type: String,
        required: true,
        match: /^S\d{4}$/,
      }],
      required: true,
      validate: {
        validator: value =>
          Array.isArray(value) &&
          value.length >= 1 &&
          value.length <= 20,
        message: "Each CV claim must reference between 1 and 20 source segments.",
      },
    },
  },
  { _id: false, strict: "throw" }
);


const sourceCvSchema = new Schema(
  {
    fileId: { type: String, required: true, maxlength: 100 },
    fileName: { type: String, required: true, maxlength: 200 },
    format: {
      type: String,
      enum: ["PDF", "DOC", "DOCX"],
      required: true,
    },
    contentHash: {
      type: String,
      required: true,
      match: /^[a-f\d]{64}$/i,
    },
  },
  { _id: false }
);

const jobSchema = new Schema(
  {
    source: {
      type: String,
      enum: ["manual", "employer", "admin"],
      default: "manual",
      required: true,
    },
    jobId: { type: Schema.Types.ObjectId },
    title: { type: String, trim: true, maxlength: 300 },
    company: { type: String, trim: true, maxlength: 300 },
    description: {
      type: String,
      required: true,
      maxlength: 30000,
    },
  },
  { _id: false }
);

const applicationSchema = new Schema(
  {
    source: {
      type: String,
      enum: ["employer", "admin"],
      required: true,
    },
    applicationId: {
      type: Schema.Types.ObjectId,
      required: true,
    },
  },
  { _id: false }
);

const generationSchema = new Schema(
  {
    provider: {
      type: String,
      enum: ["openai"],
      required: true,
    },
    model: { type: String, required: true, maxlength: 100 },
    promptVersion: { type: String, required: true, maxlength: 50 },
    completedAt: { type: Date, required: true },
  },
  { _id: false }
);

const cvRewriteSchema = new Schema(
  {
    talent: {
      type: Schema.Types.ObjectId,
      ref: "Talent",
      required: true,
      index: true,
    },

    sourceCv: {
      type: sourceCvSchema,
      required: true,
    },

    job: {
      type: jobSchema,
      required: true,
    },

    application: {
      type: applicationSchema,
      default: undefined,
    },

    content: {
      type: cvContentSchema,
      required: true,
    },

    evidence: {
        type: [claimEvidenceSchema],
        required: true,
        default: undefined,
    },

    warnings: {
      type: [{ type: String, maxlength: 500 }],
      default: [],
    },

    generation: {
      type: generationSchema,
      required: true,
    },

    revision: {
      type: Number,
      default: 1,
      min: 1,
    },
  },
  {
    timestamps: true,
    strict: "throw",
  }
);

cvRewriteSchema.index({ talent: 1, createdAt: -1 });

cvRewriteSchema.index({
  talent: 1,
  "application.source": 1,
  "application.applicationId": 1,
});

export default mongoose.model("CvRewrite", cvRewriteSchema);
