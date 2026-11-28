
import mongoose from "mongoose";

const talentTestimonialRequestSchema = new mongoose.Schema(
  {
    talent: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Talent",
      required: true,
      index: true,
    },

    tokenHash: {
      type: String,
      required: true,
      unique: true,
      select: false,
    },

    expiresAt: {
      type: Date,
      required: true,
      index: true,
    },

    usedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

talentTestimonialRequestSchema.index({
  talent: 1,
  createdAt: -1,
});

export default mongoose.models.TalentTestimonialRequest ||
  mongoose.model("TalentTestimonialRequest", talentTestimonialRequestSchema);
