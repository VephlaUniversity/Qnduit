
import mongoose from "mongoose";

const talentTestimonialSchema = new mongoose.Schema(
  {
    talent: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Talent",
      required: true,
      index: true,
    },

    // Person submitting the testimonial
    authorName: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 100,
    },

    authorRole: {
      type: String,
      trim: true,
      maxlength: 100,
      default: "",
    },

    authorCompany: {
      type: String,
      trim: true,
      maxlength: 120,
      default: "",
    },

    authorEmail: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: 254,
    },

    relationship: {
      type: String,
      enum: [
        "client",
        "employer",
        "collaborator",
        "manager",
        "colleague",
        "other",
      ],
      required: true,
    },

    relationshipOther: {
      type: String,
      trim: true,
      maxlength: 100,
      default: "",
    },

    testimonial: {
      type: String,
      required: true,
      trim: true,
      minlength: 20,
      maxlength: 2000,
    },

    status: {
      type: String,
      enum: ["pending", "approved", "rejected"],
      default: "pending",
      index: true,
    },

    approvedAt: {
      type: Date,
      default: null,
    },

    rejectedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

// Efficient owner dashboard queries
talentTestimonialSchema.index({
  talent: 1,
  status: 1,
  createdAt: -1,
});

export default mongoose.models.TalentTestimonial ||
  mongoose.model("TalentTestimonial", talentTestimonialSchema);
