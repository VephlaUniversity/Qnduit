
import { renderCvExport } from "../services/cvRewriteExport.js";

const content = {
  contact: {
    fullName: "Test Candidate",
    professionalTitle: "Backend Developer",
    email: "candidate@example.com",
    phone: null,
    location: "Lagos, Nigeria",
    linkedin: null,
    website: null,
  },
  professionalSummary: "Backend developer experienced in building REST APIs.",
  skills: ["Node.js", "Express.js", "MongoDB"],
  experience: [
    {
      title: "Backend Developer",
      company: "Test Company",
      location: "Lagos",
      startDate: "2024",
      endDate: "Present",
      description: "Developed backend services and REST APIs.",
      achievements: ["Implemented API authentication."],
    },
  ],
  education: [],
  projects: [],
  certifications: [],
  languages: [],
  additionalSections: [],
};

for (const format of ["pdf", "docx"]) {
  const result = await renderCvExport(content, format);

  const expectedSignature =
    format === "pdf"
      ? result.buffer.subarray(0, 5).toString() === "%PDF-"
      : result.buffer.subarray(0, 2).toString() === "PK";

  if (!expectedSignature) {
    throw new Error(`${format.toUpperCase()} signature validation failed`);
  }

  console.log(
    `${format.toUpperCase()} service test passed:`,
    result.buffer.length,
    "bytes"
  );
}
