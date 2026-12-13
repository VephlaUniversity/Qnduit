import mongoose from "mongoose";

export const applicantSnapshotSchema = new mongoose.Schema({
  name: {
    type: String,
    trim: true,
    maxlength: 120,
  },
  email: {
    type: String,
    trim: true,
    lowercase: true,
    maxlength: 254,
  },
  phone: {
    type: String,
    trim: true,
    maxlength: 40,
  },
}, { _id: false, strict: true });

export const applicationResumeSnapshotSchema = new mongoose.Schema({
  source: {
    type: String,
    enum: ["master", "tailored"],
    required: true,
  },
  fileId: {
    type: String,
    default: null,
  },
  rewriteId: {
    type: String,
    default: null,
  },
  revision: {
    type: Number,
    default: null,
  },
  fileName: {
    type: String,
    required: true,
    maxlength: 255,
  },
  format: {
    type: String,
    enum: ["PDF", "DOC", "DOCX"],
    required: true,
  },
  url: {
    type: String,
    required: true,
    maxlength: 2048,
  },
  publicId: {
    type: String,
    default: null,
  },
  contentHash: {
    type: String,
    default: null,
  },
}, { _id: false, strict: true });