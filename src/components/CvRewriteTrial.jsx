import React, {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  Download,
  FileText,
  LoaderCircle,
  Pencil,
  Save,
  ShieldCheck,
  Sparkles,
  Upload,
  X,
} from "lucide-react";

import {
  CV_TRIAL_API,
  cvTrialRequest,
  ensureCvRewriteTrialSession,
  getCvTrialCsrfToken,
  getCvTrialTurnstileToken,
  readSavedCvTrialRewriteIds,
  refreshCvRewriteTrialSession,
  saveCvTrialRewriteIds,
} from "./utils/cvRewriteTrialApi";

const MAX_FILE_SIZE = 10 * 1024 * 1024;
const MAX_JOB_DESCRIPTION = 30000;

function createIdempotencyKey() {
  if (typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }

  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);

  return Array.from(bytes, value =>
    value.toString(16).padStart(2, "0")
  ).join("");
}

function ErrorMessage({ children }) {
  if (!children) return null;

  return (
    <div
      role="alert"
      className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700"
    >
      <AlertCircle
        size={17}
        className="mt-0.5 shrink-0"
      />

      <span>{children}</span>
    </div>
  );
}

function CVPreview({ content = {} }) {
  const contact = content.contact || {};

  const experiences = Array.isArray(content.experience)
    ? content.experience
    : [];

  const education = Array.isArray(content.education)
    ? content.education
    : [];

  const projects = Array.isArray(content.projects)
    ? content.projects
    : [];

  const certifications = Array.isArray(content.certifications)
    ? content.certifications
    : [];

  const languages = Array.isArray(content.languages)
    ? content.languages
    : [];

  const additionalSections = Array.isArray(content.additionalSections)
    ? content.additionalSections
    : [];

  const skills = Array.isArray(content.skills)
    ? content.skills
    : [];

  return (
    <article className="min-w-0 rounded-xl border border-[#DCE2E8] bg-white p-5 text-[#202938] sm:p-7">
      {/* CV heading */}
      <header className="border-b border-[#DCE2E8] pb-5">
        <p className="text-[10px] font-bold uppercase tracking-[.16em] text-[#45566F]">
          {contact.professionalTitle || "Curriculum Vitae"}
        </p>

        <h3 className="mt-2 break-words text-2xl font-bold tracking-tight sm:text-[28px]">
          {contact.fullName || "Your name"}
        </h3>

        <p className="mt-2 break-words text-sm leading-6 text-[#526174]">
          {[
            contact.email,
            contact.phone,
            contact.location,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>

        {(contact.linkedin || contact.website) && (
          <p className="mt-1 break-all text-xs text-[#526174]">
            {[contact.linkedin, contact.website]
              .filter(Boolean)
              .join(" · ")}
          </p>
        )}
      </header>

      {/* Professional summary */}
      {content.professionalSummary && (
        <section className="mt-5">
          <h4 className="text-[11px] font-bold uppercase tracking-widest text-[#26364D]">
            Professional Summary
          </h4>

          <p className="mt-2 whitespace-pre-wrap text-[13px] leading-6 text-[#526174]">
            {content.professionalSummary}
          </p>
        </section>
      )}

      {/* Skills */}
      {skills.length > 0 && (
        <section className="mt-5">
          <h4 className="text-[11px] font-bold uppercase tracking-widest text-[#26364D]">
            Skills
          </h4>

          <p className="mt-2 text-[13px] leading-6 text-[#526174]">
            {skills.join(" · ")}
          </p>
        </section>
      )}

      {/* Experience */}
      {experiences.length > 0 && (
        <section className="mt-5">
          <h4 className="text-[11px] font-bold uppercase tracking-widest text-[#26364D]">
            Professional Experience
          </h4>

          <div className="mt-3 space-y-5">
            {experiences.map((item, index) => (
              <div key={`${item.title || "experience"}-${index}`}>
                {item.title && (
                  <p className="text-sm font-bold text-[#202938]">
                    {item.title}
                  </p>
                )}

                <p className="mt-1 text-xs leading-5 text-[#526174]">
                  {[
                    item.company,
                    item.location,
                    item.startDate,
                    item.endDate,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>

                {item.description && (
                  <p className="mt-2 whitespace-pre-wrap text-[13px] leading-6 text-[#526174]">
                    {item.description}
                  </p>
                )}

                {item.achievements?.length > 0 && (
                  <ul className="mt-2 list-disc space-y-1 pl-5 text-[13px] leading-6 text-[#526174]">
                    {item.achievements.map((value, i) => (
                      <li key={i}>{value}</li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Education */}
      {education.length > 0 && (
        <section className="mt-5">
          <h4 className="text-[11px] font-bold uppercase tracking-widest text-[#26364D]">
            Education
          </h4>

          <div className="mt-3 space-y-3">
            {education.map((item, index) => (
              <div key={`${item.institution || "education"}-${index}`}>
                <p className="text-sm font-bold">
                  {item.qualification || item.fieldOfStudy}
                </p>

                <p className="mt-1 text-xs leading-5 text-[#526174]">
                  {[
                    item.institution,
                    item.location,
                    item.startDate,
                    item.endDate,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>

                {item.details && (
                  <p className="mt-2 whitespace-pre-wrap text-[13px] leading-6 text-[#526174]">
                    {item.details}
                  </p>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Projects */}
      {projects.length > 0 && (
        <section className="mt-5">
          <h4 className="text-[11px] font-bold uppercase tracking-widest text-[#26364D]">
            Projects
          </h4>

          <div className="mt-3 space-y-4">
            {projects.map((item, index) => (
              <div key={`${item.name || "project"}-${index}`}>
                {item.name && (
                  <p className="text-sm font-bold">
                    {item.name}
                  </p>
                )}

                <p className="mt-1 text-xs text-[#526174]">
                  {[item.role, item.dates]
                    .filter(Boolean)
                    .join(" · ")}
                </p>

                {item.description && (
                  <p className="mt-2 whitespace-pre-wrap text-[13px] leading-6 text-[#526174]">
                    {item.description}
                  </p>
                )}

                {item.technologies?.length > 0 && (
                  <p className="mt-2 text-xs text-[#526174]">
                    Technologies: {item.technologies.join(", ")}
                  </p>
                )}

                {item.achievements?.length > 0 && (
                  <ul className="mt-2 list-disc space-y-1 pl-5 text-[13px] leading-6 text-[#526174]">
                    {item.achievements.map((value, i) => (
                      <li key={i}>{value}</li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Certifications */}
      {certifications.length > 0 && (
        <section className="mt-5">
          <h4 className="text-[11px] font-bold uppercase tracking-widest text-[#26364D]">
            Certifications
          </h4>

          <ul className="mt-2 space-y-2 text-[13px] text-[#526174]">
            {certifications.map((item, index) => (
              <li key={`${item.name || "certification"}-${index}`}>
                <strong className="text-[#202938]">
                  {item.name}
                </strong>

                <p className="text-xs text-[#526174]">
                  {[item.issuer, item.date]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Languages */}
      {languages.length > 0 && (
        <section className="mt-5">
          <h4 className="text-[11px] font-bold uppercase tracking-widest text-[#26364D]">
            Languages
          </h4>

          <p className="mt-2 text-[13px] text-[#526174]">
            {languages
              .map(item =>
                [item.name, item.proficiency]
                  .filter(Boolean)
                  .join(" · ")
              )
              .join(", ")}
          </p>
        </section>
      )}

      {/* Additional sections */}
      {additionalSections.map((section, index) => (
        <section
          key={`${section.heading || "additional"}-${index}`}
          className="mt-5"
        >
          <h4 className="text-[11px] font-bold uppercase tracking-widest text-[#26364D]">
            {section.heading}
          </h4>

          <ul className="mt-2 list-disc space-y-1 pl-5 text-[13px] text-[#526174]">
            {(section.items || []).map((item, i) => (
              <li key={i}>{item}</li>
            ))}
          </ul>
        </section>
      ))}
    </article>
  );
}


function EditorInput({ label, value, onChange, placeholder }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-xs font-semibold text-[#536174]">
        {label}
      </span>
      <input
        type="text"
        value={value ?? ""}
        placeholder={placeholder || ""}
        onChange={event => onChange(event.target.value)}
        className="h-10 w-full rounded-lg border border-[#DCE2E8] bg-white px-3 text-sm text-[#273246] outline-none focus:border-[#4285EB] focus:ring-2 focus:ring-[#4285EB]/10"
      />
    </label>
  );
}

function EditorTextarea({ label, value, onChange, rows = 3 }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-xs font-semibold text-[#536174]">
        {label}
      </span>
      <textarea
        value={value ?? ""}
        rows={rows}
        onChange={event => onChange(event.target.value)}
        className="w-full resize-y rounded-lg border border-[#DCE2E8] bg-white px-3 py-2.5 text-sm leading-6 text-[#273246] outline-none focus:border-[#4285EB] focus:ring-2 focus:ring-[#4285EB]/10"
      />
    </label>
  );
}

function EditorLines({ label, values, onChange }) {
  return (
    <EditorTextarea
      label={`${label} (one item per line)`}
      value={Array.isArray(values) ? values.join("\n") : ""}
      onChange={value =>
        onChange(
          value
            .split("\n")
            .map(item => item.trim())
            .filter(Boolean)
        )
      }
      rows={3}
    />
  );
}

function CVEditor({ content = {}, onChange }) {
  const contact = content.contact || {};

  const list = section =>
    Array.isArray(content[section]) ? content[section] : [];

  const updateField = (field, value) => {
    onChange({
      ...content,
      [field]: value,
    });
  };

  const updateContact = (field, value) => {
    onChange({
      ...content,
      contact: {
        ...contact,
        [field]: value,
      },
    });
  };

  const updateItem = (section, index, field, value) => {
    const items = [...list(section)];

    items[index] = {
      ...items[index],
      [field]: value,
    };

    updateField(section, items);
  };

  const addItem = (section, value) => {
    updateField(section, [...list(section), value]);
  };

  const removeItem = (section, index) => {
    updateField(
      section,
      list(section).filter((_, i) => i !== index)
    );
  };

  const sectionClass =
    "mt-5 border-t border-[#E8EDF2] pt-5";

  const headingClass =
    "text-[11px] font-bold uppercase tracking-widest text-[#26364D]";

  const cardClass =
    "mt-3 rounded-xl border border-[#E1E6EC] bg-[#FCFDFE] p-4";

  const addButtonClass =
    "mt-3 text-xs font-semibold text-[#3478D4] hover:text-[#2563A6]";

  const removeButtonClass =
    "text-xs font-medium text-red-600 hover:text-red-700";

  return (
    <article className="min-w-0 rounded-xl border border-[#DCE2E8] bg-white p-5 text-[#202938] sm:p-7">

      {/* CV heading and contact details */}
      <header className="border-b border-[#DCE2E8] pb-5">
        <p className={headingClass}>
          Personal Information
        </p>

        <div className="mt-3 space-y-3">
          <EditorInput
            label="Professional Title"
            value={contact.professionalTitle}
            onChange={value =>
              updateContact("professionalTitle", value)
            }
          />

          <EditorInput
            label="Full Name"
            value={contact.fullName}
            onChange={value =>
              updateContact("fullName", value)
            }
          />

          <div className="grid gap-3 sm:grid-cols-2">
            <EditorInput
              label="Email"
              value={contact.email}
              onChange={value =>
                updateContact("email", value)
              }
            />

            <EditorInput
              label="Phone"
              value={contact.phone}
              onChange={value =>
                updateContact("phone", value)
              }
            />
          </div>

          <EditorInput
            label="Location"
            value={contact.location}
            onChange={value =>
              updateContact("location", value)
            }
          />

          <div className="grid gap-3 sm:grid-cols-2">
            <EditorInput
              label="LinkedIn"
              value={contact.linkedin}
              onChange={value =>
                updateContact("linkedin", value)
              }
            />

            <EditorInput
              label="Website"
              value={contact.website}
              onChange={value =>
                updateContact("website", value)
              }
            />
          </div>
        </div>
      </header>

      {/* Professional summary */}
      <section className={sectionClass}>
        <h4 className={headingClass}>
          Professional Summary
        </h4>

        <div className="mt-3">
          <EditorTextarea
            label="Summary"
            value={content.professionalSummary}
            onChange={value =>
              updateField("professionalSummary", value)
            }
            rows={5}
          />
        </div>
      </section>

      {/* Skills */}
      <section className={sectionClass}>
        <h4 className={headingClass}>Skills</h4>

        <div className="mt-3">
          <EditorLines
            label="Skills"
            values={content.skills}
            onChange={value => updateField("skills", value)}
          />
        </div>
      </section>

      {/* Professional Experience */}
      <section className={sectionClass}>
        <h4 className={headingClass}>
          Professional Experience
        </h4>

        {list("experience").map((item, index) => (
          <div key={index} className={cardClass}>
            <div className="mb-3 flex items-center justify-between">
              <p className="text-sm font-semibold text-[#273246]">
                Experience {index + 1}
              </p>

              <button
                type="button"
                onClick={() => removeItem("experience", index)}
                className={removeButtonClass}
              >
                Remove
              </button>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <EditorInput
                label="Job Title"
                value={item.title}
                onChange={value =>
                  updateItem("experience", index, "title", value)
                }
              />

              <EditorInput
                label="Company"
                value={item.company}
                onChange={value =>
                  updateItem("experience", index, "company", value)
                }
              />

              <EditorInput
                label="Location"
                value={item.location}
                onChange={value =>
                  updateItem("experience", index, "location", value)
                }
              />

              <EditorInput
                label="Start Date"
                value={item.startDate}
                onChange={value =>
                  updateItem("experience", index, "startDate", value)
                }
              />

              <EditorInput
                label="End Date"
                value={item.endDate}
                onChange={value =>
                  updateItem("experience", index, "endDate", value)
                }
              />
            </div>

            <div className="mt-3 space-y-3">
              <EditorTextarea
                label="Description"
                value={item.description}
                onChange={value =>
                  updateItem("experience", index, "description", value)
                }
              />

              <EditorLines
                label="Achievements"
                values={item.achievements}
                onChange={value =>
                  updateItem("experience", index, "achievements", value)
                }
              />
            </div>
          </div>
        ))}

        <button
          type="button"
          onClick={() =>
            addItem("experience", {
              title: "",
              company: "",
              location: "",
              startDate: "",
              endDate: "",
              description: "",
              achievements: [],
            })
          }
          className={addButtonClass}
        >
          + Add Experience
        </button>
      </section>

      {/* Education */}
      <section className={sectionClass}>
        <h4 className={headingClass}>Education</h4>

        {list("education").map((item, index) => (
          <div key={index} className={cardClass}>
            <div className="mb-3 flex items-center justify-between">
              <p className="text-sm font-semibold text-[#273246]">
                Education {index + 1}
              </p>

              <button
                type="button"
                onClick={() => removeItem("education", index)}
                className={removeButtonClass}
              >
                Remove
              </button>
            </div>

            <div className="space-y-3">
              <EditorInput
                label="Qualification"
                value={item.qualification}
                onChange={value =>
                  updateItem("education", index, "qualification", value)
                }
              />

              <EditorInput
                label="Field of Study"
                value={item.fieldOfStudy}
                onChange={value =>
                  updateItem("education", index, "fieldOfStudy", value)
                }
              />

              <EditorInput
                label="Institution"
                value={item.institution}
                onChange={value =>
                  updateItem("education", index, "institution", value)
                }
              />

              <div className="grid gap-3 sm:grid-cols-3">
                <EditorInput
                  label="Location"
                  value={item.location}
                  onChange={value =>
                    updateItem("education", index, "location", value)
                  }
                />

                <EditorInput
                  label="Start Date"
                  value={item.startDate}
                  onChange={value =>
                    updateItem("education", index, "startDate", value)
                  }
                />

                <EditorInput
                  label="End Date"
                  value={item.endDate}
                  onChange={value =>
                    updateItem("education", index, "endDate", value)
                  }
                />
              </div>

              <EditorTextarea
                label="Additional Details"
                value={item.details}
                onChange={value =>
                  updateItem("education", index, "details", value)
                }
              />
            </div>
          </div>
        ))}

        <button
          type="button"
          onClick={() =>
            addItem("education", {
              qualification: "",
              fieldOfStudy: "",
              institution: "",
              location: "",
              startDate: "",
              endDate: "",
              details: "",
            })
          }
          className={addButtonClass}
        >
          + Add Education
        </button>
      </section>

      {/* Projects */}
      <section className={sectionClass}>
        <h4 className={headingClass}>Projects</h4>

        {list("projects").map((item, index) => (
          <div key={index} className={cardClass}>
            <div className="mb-3 flex items-center justify-between">
              <p className="text-sm font-semibold text-[#273246]">
                Project {index + 1}
              </p>

              <button
                type="button"
                onClick={() => removeItem("projects", index)}
                className={removeButtonClass}
              >
                Remove
              </button>
            </div>

            <div className="space-y-3">
              <EditorInput
                label="Project Name"
                value={item.name}
                onChange={value =>
                  updateItem("projects", index, "name", value)
                }
              />

              <EditorInput
                label="Role"
                value={item.role}
                onChange={value =>
                  updateItem("projects", index, "role", value)
                }
              />

              <EditorInput
                label="Dates"
                value={item.dates}
                onChange={value =>
                  updateItem("projects", index, "dates", value)
                }
              />

              <EditorTextarea
                label="Description"
                value={item.description}
                onChange={value =>
                  updateItem("projects", index, "description", value)
                }
              />

              <EditorLines
                label="Technologies"
                values={item.technologies}
                onChange={value =>
                  updateItem("projects", index, "technologies", value)
                }
              />

              <EditorLines
                label="Achievements"
                values={item.achievements}
                onChange={value =>
                  updateItem("projects", index, "achievements", value)
                }
              />
            </div>
          </div>
        ))}

        <button
          type="button"
          onClick={() =>
            addItem("projects", {
              name: "",
              role: "",
              dates: "",
              description: "",
              technologies: [],
              achievements: [],
            })
          }
          className={addButtonClass}
        >
          + Add Project
        </button>
      </section>

      {/* Certifications */}
      <section className={sectionClass}>
        <h4 className={headingClass}>Certifications</h4>

        {list("certifications").map((item, index) => (
          <div key={index} className={cardClass}>
            <div className="mb-3 flex items-center justify-between">
              <p className="text-sm font-semibold text-[#273246]">
                Certification {index + 1}
              </p>

              <button
                type="button"
                onClick={() =>
                  removeItem("certifications", index)
                }
                className={removeButtonClass}
              >
                Remove
              </button>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <EditorInput
                label="Certification Name"
                value={item.name}
                onChange={value =>
                  updateItem("certifications", index, "name", value)
                }
              />

              <EditorInput
                label="Issuer"
                value={item.issuer}
                onChange={value =>
                  updateItem("certifications", index, "issuer", value)
                }
              />

              <EditorInput
                label="Date"
                value={item.date}
                onChange={value =>
                  updateItem("certifications", index, "date", value)
                }
              />
            </div>
          </div>
        ))}

        <button
          type="button"
          onClick={() =>
            addItem("certifications", {
              name: "",
              issuer: "",
              date: "",
            })
          }
          className={addButtonClass}
        >
          + Add Certification
        </button>
      </section>

      {/* Languages */}
      <section className={sectionClass}>
        <h4 className={headingClass}>Languages</h4>

        {list("languages").map((item, index) => (
          <div key={index} className={cardClass}>
            <div className="mb-3 flex items-center justify-between">
              <p className="text-sm font-semibold text-[#273246]">
                Language {index + 1}
              </p>

              <button
                type="button"
                onClick={() => removeItem("languages", index)}
                className={removeButtonClass}
              >
                Remove
              </button>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <EditorInput
                label="Language"
                value={item.name}
                onChange={value =>
                  updateItem("languages", index, "name", value)
                }
              />

              <EditorInput
                label="Proficiency"
                value={item.proficiency}
                onChange={value =>
                  updateItem("languages", index, "proficiency", value)
                }
              />
            </div>
          </div>
        ))}

        <button
          type="button"
          onClick={() =>
            addItem("languages", {
              name: "",
              proficiency: "",
            })
          }
          className={addButtonClass}
        >
          + Add Language
        </button>
      </section>

      {/* Additional sections */}
      <section className={sectionClass}>
        <h4 className={headingClass}>Additional Sections</h4>

        {list("additionalSections").map((item, index) => (
          <div key={index} className={cardClass}>
            <div className="mb-3 flex items-center justify-between">
              <p className="text-sm font-semibold text-[#273246]">
                Additional Section {index + 1}
              </p>

              <button
                type="button"
                onClick={() =>
                  removeItem("additionalSections", index)
                }
                className={removeButtonClass}
              >
                Remove
              </button>
            </div>

            <div className="space-y-3">
              <EditorInput
                label="Section Heading"
                value={item.heading}
                onChange={value =>
                  updateItem("additionalSections", index, "heading", value)
                }
              />

              <EditorLines
                label="Items"
                values={item.items}
                onChange={value =>
                  updateItem("additionalSections", index, "items", value)
                }
              />
            </div>
          </div>
        ))}

        <button
          type="button"
          onClick={() =>
            addItem("additionalSections", {
              heading: "",
              items: [],
            })
          }
          className={addButtonClass}
        >
          + Add Additional Section
        </button>
      </section>
    </article>
  );
}


async function requestWithSessionRecovery(
  path,
  options = {},
  {
    retryOnCsrf = false,
    refreshSession,
  } = {}
) {
  try {
    return await cvTrialRequest(path, options);
  } catch (error) {
    const canRecover =
      error.status === 401 ||
      (
        retryOnCsrf &&
        error.code === "CV_TRIAL_CSRF_INVALID"
      );

    if (!canRecover || typeof refreshSession !== "function") {
      throw error;
    }

    await refreshSession();

    const headers = new Headers(options.headers || {});

    if (retryOnCsrf) {
      headers.set(
        "X-CSRF-Token",
        getCvTrialCsrfToken()
      );
    }

    return cvTrialRequest(path, {
      ...options,
      headers,
    });
  }
}

export default function CvRewriteTrial() {
  const [phase, setPhase] = useState("initializing");
  const [trial, setTrial] = useState(null);

  const [file, setFile] = useState(null);
  const [jobTitle, setJobTitle] = useState("");
  const [company, setCompany] = useState("");
  const [description, setDescription] = useState("");

  const [rewrite, setRewrite] = useState(null);
  const [rewriteHistory, setRewriteHistory] = useState([]);
  const [editing, setEditing] = useState(false);
  const [contentDraft, setContentDraft] = useState({});

  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState("");
  const [retryPending, setRetryPending] = useState(false);

  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [securityMessage, setSecurityMessage] = useState("");
  const [verificationOpen, setVerificationOpen] = useState(false);

  const fileInputRef = useRef(null);
  const pendingRequestRef = useRef(null);
  const mountedRef = useRef(true);
  const turnstileContainerRef = useRef(null);

  /*
   * All Turnstile checks use the same modal.
   * The modal is opened before the widget is rendered
   * and closed when verification finishes.
   */
  const runWithVerification = useCallback(async operation => {
    setSecurityMessage("");
    setVerificationOpen(true);

    await new Promise(resolve => {
      window.requestAnimationFrame(resolve);
    });

    try {
      return await operation();
    } finally {
      setVerificationOpen(false);
    }
  }, []);

  const ensureTrialSession = useCallback(
    () =>
      runWithVerification(() =>
        ensureCvRewriteTrialSession(
          turnstileContainerRef.current,
          setSecurityMessage
        )
      ),
    [runWithVerification]
  );

  const refreshTrialSession = useCallback(
    () =>
      runWithVerification(() =>
        refreshCvRewriteTrialSession(
          turnstileContainerRef.current,
          setSecurityMessage
        )
      ),
    [runWithVerification]
  );

  const getGenerationToken = useCallback(
    () =>
      runWithVerification(() =>
        getCvTrialTurnstileToken(
          "cv_trial_generate",
          turnstileContainerRef.current,
          setSecurityMessage
        )
      ),
    [runWithVerification]
  );

  const canGenerate =
    phase === "ready" &&
    Boolean(trial?.canGenerate || retryPending) &&
    !generating &&
    !saving;

  const showTrialForm =
    phase !== "ready" ||
    Boolean(trial?.canGenerate || retryPending);

  const rememberRewrite = useCallback(nextRewrite => {
    setRewrite(nextRewrite);

    setContentDraft(nextRewrite.content || {});

    setEditing(false);

    const updated = [
      nextRewrite,
      ...rewriteHistory.filter(
        item => item.id !== nextRewrite.id
      ),
    ].slice(0, 2);

    setRewriteHistory(updated);

    saveCvTrialRewriteIds(
      updated.map(item => item.id)
    );
  }, [rewriteHistory]);

  const refreshStatus = useCallback(async () => {
    try {
      const latest = await requestWithSessionRecovery(
        "/status",
        {},
        {
          refreshSession: refreshTrialSession,
        }
      );

      if (mountedRef.current) {
        setTrial(latest.data.trial);
      }

      return latest.data.trial;
    } catch {
      return null;
    }
  }, [refreshTrialSession]);

  const initialise = useCallback(async () => {
    setPhase("initializing");
    setError("");
    setNotice("");
    setSecurityMessage("");

    try {
      const session = await ensureTrialSession();

      if (!mountedRef.current) return;

      setTrial(session.trial);

      const savedIds = readSavedCvTrialRewriteIds();

      const restoredResults = await Promise.all(
        savedIds.map(async id => {
          try {
            const { data } = await requestWithSessionRecovery(
              `/rewrites/${id}`,
              {},
              {
                refreshSession: refreshTrialSession,
              }
            );

            return data.rewrite || null;
          } catch {
            return null;
          }
        })
      );

      if (!mountedRef.current) return;

      const validResults = restoredResults.filter(Boolean);

      setRewriteHistory(validResults);

      saveCvTrialRewriteIds(
        validResults.map(item => item.id)
      );

      if (validResults.length > 0) {
        setRewrite(validResults[0]);

        setContentDraft(validResults[0].content || {});

        setJobTitle(validResults[0].job?.title || "");
        setCompany(validResults[0].job?.company || "");
        setDescription(
          validResults[0].job?.description || ""
        );
      }

      await refreshStatus();

      if (mountedRef.current) {
        setPhase("ready");
      }
    } catch (err) {
      if (!mountedRef.current) return;

      setError(
        err.message || "Unable to establish your free trial."
      );

      setPhase("error");
    }
  }, [
    refreshStatus,
    ensureTrialSession,
    refreshTrialSession,
  ]);

  useEffect(() => {
    mountedRef.current = true;
    initialise();

    return () => {
      mountedRef.current = false;
    };
  }, [initialise]);

  const pollAttempt = useCallback(async attemptId => {
    for (let index = 0; index < 40; index++) {
      await new Promise(resolve =>
        window.setTimeout(resolve, 3000)
      );

      const { data, status } = await requestWithSessionRecovery(
        `/attempts/${attemptId}`,
        {},
        {
          refreshSession: refreshTrialSession,
        }
      );

      if (status === 202) {
        continue;
      }

      if (!data?.success || !data?.rewrite) {
        throw new Error(
          data?.message ||
          "CV generation could not be completed."
        );
      }

      return data.rewrite;
    }

    const timeoutError = new Error(
      "Your CV is taking longer than expected. Retry the same request to check its result."
    );

    timeoutError.pending = true;

    throw timeoutError;
  }, [refreshTrialSession]);

  const validateForm = () => {
    if (!file) {
      return "Choose your CV before continuing.";
    }

    const extension = file.name
      .split(".")
      .pop()
      ?.toLowerCase();

    if (!["pdf", "docx"].includes(extension)) {
      return "Only PDF and DOCX files are supported.";
    }

    if (file.size > MAX_FILE_SIZE) {
      return "Your CV must not exceed 10 MB.";
    }

    if (!jobTitle.trim()) {
      return "Enter the job title you are targeting.";
    }

    if (jobTitle.trim().length > 300) {
      return "The job title must not exceed 300 characters.";
    }

    if (company.trim().length > 300) {
      return "The company name must not exceed 300 characters.";
    }

    if (!description.trim()) {
      return "Enter the job description.";
    }

    if (description.trim().length > MAX_JOB_DESCRIPTION) {
      return "The job description must not exceed 30,000 characters.";
    }

    return "";
  };

  const dispatchGeneration = async ({
    idempotencyKey,
    job,
    selectedFile,
  }) => {
    const send = async () => {
      const turnstileToken = await getGenerationToken();

      const form = new FormData();

        form.append("cvFile", selectedFile);
        form.append("job", JSON.stringify(job));

        // TEMPORARY DIAGNOSTIC: inspect the actual multipart fields.
        const formEntries = [...form.entries()];

        console.log(
        "[CV TRIAL MULTIPART COUNT]",
        formEntries.map(([key, value]) => ({
            field: key,
            type: value instanceof File ? "file" : "text",
            name: value instanceof File ? value.name : undefined,
        }))
        );

        console.log(
        "[CV TRIAL MULTIPART TOTAL]",
        formEntries.length
        );

        return cvTrialRequest("/generate", {
        method: "POST",

        headers: {
          "Idempotency-Key": idempotencyKey,
          "X-CSRF-Token": getCvTrialCsrfToken(),
          "X-Turnstile-Token": turnstileToken,
        },

        body: form,
      });
    };

    try {
      return await send();
    } catch (error) {
      if (
        error.status !== 401 &&
        error.code !== "CV_TRIAL_CSRF_INVALID"
      ) {
        throw error;
      }

      await refreshTrialSession();

      return send();
    }
  };

  const handleGenerate = async event => {
    event.preventDefault();

    setError("");
    setNotice("");

    if (!canGenerate) {
      setError(
        "Your secure trial session is not ready. Complete verification before generating your CV."
      );
      return;
    }

    if (!retryPending) {
      const validationMessage = validateForm();

      if (validationMessage) {
        setError(validationMessage);
        return;
      }
    } else if (!file || !pendingRequestRef.current) {
      setError(
        "The previous request cannot be resumed because its CV file is no longer available. Select your CV and submit a new request."
      );
      return;
    }

    const job = {
      title: jobTitle.trim(),
      company: company.trim(),
      description: description.trim(),
    };

    const jobValue = JSON.stringify(job);
    const previous = pendingRequestRef.current;

    const sameRequest =
      previous &&
      previous.file === file &&
      previous.jobValue === jobValue;

    const idempotencyKey = sameRequest
      ? previous.key
      : createIdempotencyKey();

    pendingRequestRef.current = {
      file,
      jobValue,
      key: idempotencyKey,
    };

    setGenerating(true);
    setRetryPending(false);

    try {
      const { data, status } = await dispatchGeneration({
        idempotencyKey,
        job,
        selectedFile: file,
      });

      let generatedRewrite;

      if (status === 202) {
        setNotice("Your CV is being generated. Please wait.");

        generatedRewrite = await pollAttempt(data.attemptId);
      } else {
        generatedRewrite = data?.rewrite;

        if (data?.trial) {
          setTrial(data.trial);
        }
      }

      if (
        !generatedRewrite?.id ||
        !generatedRewrite?.content
      ) {
        const incompleteError = new Error(
          "The generated CV response was incomplete."
        );

        incompleteError.pending = true;
        throw incompleteError;
      }

      generatedRewrite.revision =
        generatedRewrite.revision || 1;

      rememberRewrite(generatedRewrite);

      pendingRequestRef.current = null;
      setRetryPending(false);

      setNotice(
        "Your tailored CV has been generated successfully."
      );

      await refreshStatus();
    } catch (err) {
      const uncertain =
        err.responseReceived === false ||
        err.pending ||
        (err.status >= 500 && err.status <= 599);

      if (uncertain) {
        setRetryPending(true);
      } else {
        pendingRequestRef.current = null;
        setRetryPending(false);
      }

      setError(
        err.message ||
        "Unable to generate your tailored CV. Please try again."
      );

      await refreshStatus();
    } finally {
      if (mountedRef.current) {
        setGenerating(false);
      }
    }
  };

  const saveChanges = async () => {
    setError("");
    setNotice("");

    const content = JSON.parse(
        JSON.stringify(contentDraft)
    );

    if (
        !content ||
        typeof content !== "object" ||
        Array.isArray(content)
    ) {
        setError("Provide a valid CV content object.");
        return;
    }

    setSaving(true);

    try {
      const { data } = await requestWithSessionRecovery(
        `/rewrites/${rewrite.id}`,
        {
          method: "PATCH",

          headers: {
            "Content-Type": "application/json",
            "X-CSRF-Token": getCvTrialCsrfToken(),
          },

          body: JSON.stringify({
            expectedRevision: rewrite.revision || 1,
            content,
          }),
        },
        {
          retryOnCsrf: true,
          refreshSession: refreshTrialSession,
        }
      );

      const updated = {
        ...rewrite,
        content: data.rewrite.content,
        evidence: data.rewrite.evidence,
        warnings: data.rewrite.warnings,
        revision: data.rewrite.revision,
        updatedAt: data.rewrite.updatedAt,
        expiresAt: data.rewrite.expiresAt || rewrite.expiresAt,
      };

      setRewrite(updated);

      setRewriteHistory(current =>
        current.map(item =>
          item.id === updated.id ? updated : item
        )
      );

      setContentDraft(updated.content || {});

      setEditing(false);
      setNotice("Your CV changes have been saved.");
    } catch (err) {
      setError(
        err.message || "Unable to save your CV changes."
      );
    } finally {
      setSaving(false);
    }
  };

  const downloadCv = async format => {
    if (
      !rewrite?.id ||
      !["pdf", "docx"].includes(format)
    ) {
      return;
    }

    setExporting(format);
    setError("");

    try {
      const download = async () =>
        fetch(
          `${CV_TRIAL_API}/rewrites/${rewrite.id}/export/${format}`,
          {
            credentials: "include",
            cache: "no-store",
          }
        );

      let response = await download();

      if (response.status === 401) {
        await refreshTrialSession();

        response = await download();
      }

      if (!response.ok) {
        const result = await response.json().catch(() => null);

        throw new Error(
          result?.message || "Unable to export your CV."
        );
      }

      const blob = await response.blob();
      const url = URL.createObjectURL(blob);

      const safeName = String(
        rewrite.content?.contact?.fullName || "Candidate"
      )
        .normalize("NFKC")
        .replace(/[^A-Za-z0-9_-]/g, "_")
        .slice(0, 80) || "Candidate";

      const anchor = document.createElement("a");

      anchor.href = url;
      anchor.download = `${safeName}_Tailored_CV.${format}`;

      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();

      window.setTimeout(() => {
        URL.revokeObjectURL(url);
      }, 1000);
    } catch (err) {
      setError(
        err.message || "Unable to download your CV."
      );
    } finally {
      setExporting("");
    }
  };

  const selectRewrite = item => {
    setRewrite(item);

    setContentDraft(item.content || {});

    setJobTitle(item.job?.title || "");
    setCompany(item.job?.company || "");
    setDescription(item.job?.description || "");

    setEditing(false);
    setError("");
    setNotice("");
  };

  return (
    <>
      <section className="w-full overflow-hidden rounded-[22px] border border-[#DCE5EF] bg-white text-left text-[#202938] shadow-[0_14px_50px_rgba(0,0,0,.10)]">

        {/* Header */}
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E8EDF2] px-5 py-5 sm:px-7">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#EAF2FF] text-[#3478D4]">
              <Sparkles size={19} />
            </div>

            <div>
              <h2 className="text-lg font-bold tracking-tight text-[#202938]">
                AI CV Rewrite
              </h2>

              <p className="mt-0.5 text-xs text-[#718096]">
                Tailor your CV to your next opportunity.
              </p>
            </div>
          </div>

          <span className="rounded-full border border-[#DCE5DF] bg-[#F8FBF8] px-3 py-1.5 text-xs font-semibold text-[#344A3B]">
            {trial
              ? `${trial.remaining} free ${
                  trial.remaining === 1 ? "rewrite" : "rewrites"
                } remaining`
              : "2 free rewrites"}
          </span>
        </header>

        {/* Session initialization */}
        {phase === "initializing" && (
          <div className="flex items-center gap-2 border-b border-[#E8EDF2] px-5 py-3 text-xs text-[#536174] sm:px-7">
            <LoaderCircle
              size={15}
              className="animate-spin text-[#4285EB]"
            />

            Preparing your secure trial session. You can complete the form while this finishes.
          </div>
        )}

        {/* Session error */}
        {phase === "error" && (
          <div className="space-y-3 border-b border-[#E8EDF2] px-5 py-4 sm:px-7">
            <ErrorMessage>{error}</ErrorMessage>

            <button
              type="button"
              onClick={initialise}
              className="inline-flex min-h-10 items-center gap-2 rounded-full bg-[#4285EB] px-5 text-xs font-semibold text-white transition hover:bg-[#3075DB]"
            >
              <ArrowRight size={15} />
              Retry secure session
            </button>
          </div>
        )}

        {/* Trial form */}
        {showTrialForm && (
          <form
            onSubmit={handleGenerate}
            className="px-5 py-6 sm:px-7"
          >
            <div className="mb-5">
              <h3 className="text-base font-semibold text-[#202938]">
                Tailor your CV
              </h3>

              <p className="mt-1 text-xs leading-5 text-[#718096]">
                Upload your current CV and provide the details of the role you are targeting.
              </p>
            </div>

            <div className="space-y-5">

              {/* CV upload */}
              <div>
                <label
                  htmlFor="trial-cv-file"
                  className="mb-2 block text-sm font-semibold text-[#273246]"
                >
                  Your CV
                </label>

                <label
                  htmlFor="trial-cv-file"
                  className="flex min-h-[76px] cursor-pointer items-center gap-3 rounded-xl border border-dashed border-[#C9D4E1] bg-[#FAFBFD] px-4 py-3 transition hover:border-[#4285EB] hover:bg-[#F5F8FE]"
                >
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-white text-[#536A86] shadow-sm ring-1 ring-[#E3E8EF]">
                    <Upload size={19} />
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-[#273246]">
                      {file
                        ? file.name
                        : "Choose a CV to upload"}
                    </p>

                    <p className="mt-1 text-xs text-[#8793A4]">
                      PDF or DOCX · Maximum file size 10 MB
                    </p>
                  </div>

                  {file && (
                    <CheckCircle2
                      size={19}
                      className="shrink-0 text-green-600"
                    />
                  )}

                  <input
                    ref={fileInputRef}
                    id="trial-cv-file"
                    type="file"
                    accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                    className="sr-only"
                    disabled={retryPending || generating}
                    onChange={event => {
                      const selected =
                        event.target.files?.[0] || null;

                      if (
                        selected &&
                        selected.size > MAX_FILE_SIZE
                      ) {
                        setError(
                          "Your CV must not exceed 10 MB."
                        );

                        event.target.value = "";
                        setFile(null);
                        return;
                      }

                      setFile(selected);
                      setError("");
                    }}
                  />
                </label>

                {file && !retryPending && (
                  <button
                    type="button"
                    onClick={() => {
                      setFile(null);

                      if (fileInputRef.current) {
                        fileInputRef.current.value = "";
                      }
                    }}
                    className="mt-2 text-xs font-medium text-red-600 hover:text-red-700"
                  >
                    Remove selected CV
                  </button>
                )}
              </div>

              {/* Job title and company */}
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="trial-job-title"
                    className="mb-2 block text-sm font-semibold text-[#273246]"
                  >
                    Job title
                  </label>

                  <input
                    id="trial-job-title"
                    value={jobTitle}
                    onChange={event =>
                      setJobTitle(event.target.value)
                    }
                    maxLength={300}
                    disabled={retryPending || generating}
                    placeholder="e.g. Product Designer"
                    className="h-12 w-full rounded-xl border border-[#DCE2E8] bg-white px-3.5 text-sm text-[#273246] outline-none transition placeholder:text-[#9AA5B3] focus:border-[#4285EB] focus:ring-2 focus:ring-[#4285EB]/10 disabled:bg-[#F1F3F5]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="trial-company"
                    className="mb-2 block text-sm font-semibold text-[#273246]"
                  >
                    Company{" "}
                    <span className="font-normal text-[#8793A4]">
                      (optional)
                    </span>
                  </label>

                  <input
                    id="trial-company"
                    value={company}
                    onChange={event =>
                      setCompany(event.target.value)
                    }
                    maxLength={300}
                    disabled={retryPending || generating}
                    placeholder="Company name"
                    className="h-12 w-full rounded-xl border border-[#DCE2E8] bg-white px-3.5 text-sm text-[#273246] outline-none transition placeholder:text-[#9AA5B3] focus:border-[#4285EB] focus:ring-2 focus:ring-[#4285EB]/10 disabled:bg-[#F1F3F5]"
                  />
                </div>
              </div>

              {/* Job description */}
              <div>
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor="trial-job-description"
                    className="block text-sm font-semibold text-[#273246]"
                  >
                    Job description
                  </label>

                  <span className="text-[11px] tabular-nums text-[#8793A4]">
                    {description.length.toLocaleString()} / 30,000
                  </span>
                </div>

                <textarea
                  id="trial-job-description"
                  value={description}
                  onChange={event =>
                    setDescription(event.target.value)
                  }
                  maxLength={MAX_JOB_DESCRIPTION}
                  rows={5}
                  disabled={retryPending || generating}
                  placeholder="Paste the job requirements, responsibilities and qualifications here..."
                  className="w-full resize-y rounded-xl border border-[#DCE2E8] bg-white px-3.5 py-3 text-sm leading-6 text-[#273246] outline-none transition placeholder:text-[#9AA5B3] focus:border-[#4285EB] focus:ring-2 focus:ring-[#4285EB]/10 disabled:bg-[#F1F3F5]"
                />
              </div>
            </div>

            {/* Form errors */}
            {phase === "ready" && error && (
              <div className="mt-5">
                <ErrorMessage>{error}</ErrorMessage>
              </div>
            )}

            {/* Success / progress notice */}
            {notice && !error && (
              <p
                role="status"
                className="mt-4 flex items-center gap-2 text-xs text-green-700"
              >
                <CheckCircle2 size={15} />
                {notice}
              </p>
            )}

            {/* Generate action */}
            <div className="mt-6 flex flex-col gap-3 border-t border-[#E8EDF2] pt-5 sm:flex-row sm:items-center sm:justify-between">
              <p className="max-w-sm text-xs leading-5 text-[#8793A4]">
                Your CV is processed securely. Review your generated CV before downloading it.
              </p>

              <button
                type="submit"
                disabled={
                  !canGenerate ||
                  (
                    !retryPending &&
                    (
                      !file ||
                      !jobTitle.trim() ||
                      !description.trim()
                    )
                  )
                }
                className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#4285EB] px-6 text-sm font-semibold text-white transition hover:bg-[#3075DB] disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
              >
                {generating ? (
                  <LoaderCircle
                    size={17}
                    className="animate-spin"
                  />
                ) : (
                  <Sparkles size={17} />
                )}

                {generating
                  ? "Generating your CV..."
                  : retryPending
                    ? "Check previous request"
                    : "Generate tailored CV"}
              </button>
            </div>
          </form>
        )}

        {/* Exhausted trial allowance */}
        {phase === "ready" &&
          trial &&
          !trial.canGenerate &&
          !retryPending && (
            <div className="flex flex-col justify-between gap-3 border-t border-[#E8EDF2] bg-[#F8FAFC] px-5 py-5 sm:flex-row sm:items-center sm:px-7">
              <div>
                <p className="font-semibold text-[#202938]">
                  You have used both free generations.
                </p>

                <p className="mt-1 text-xs text-[#64748B]">
                  Subscribe to continue using AI CV Rewrite.
                </p>
              </div>

              <a
                href="#ai-pricing"
                className="inline-flex min-h-10 items-center justify-center rounded-full bg-[#4285EB] px-5 text-xs font-semibold text-white transition hover:bg-[#3075DB]"
              >
                Explore Premium
                <ArrowRight size={14} className="ml-2" />
              </a>
            </div>
          )}

        {/* Generated CV result */}
        <div className="border-t border-[#E8EDF2] bg-[#F8FAFC] p-5 sm:p-7">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-[#202938]">
                Your tailored CV
              </h3>

              <p className="mt-1 text-xs text-[#718096]">
                Your generated document and saved rewrites appear here.
              </p>
            </div>

            {rewrite && (
              <span className="rounded-full border border-[#DCE5DF] bg-white px-3 py-1.5 text-[11px] font-medium text-[#526174]">
                Available for 24 hours
              </span>
            )}
          </div>

          {rewrite ? (
            <div className="grid min-w-0 gap-4 lg:grid-cols-[210px_minmax(0,1fr)]">

              {/* Result actions */}
              <aside className="rounded-xl border border-[#E1E6EC] bg-white p-4">
                <p className="text-sm font-semibold text-[#273246]">
                  Document actions
                </p>

                {rewriteHistory.length > 1 && (
                  <div className="mt-4 border-b border-[#E8EDF2] pb-4">
                    <p className="mb-2 text-xs font-semibold text-[#718096]">
                      Previous rewrites
                    </p>

                    <div className="space-y-1">
                      {rewriteHistory.map((item, index) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => selectRewrite(item)}
                          className={
                            "block w-full truncate rounded-lg px-2.5 py-2 text-left text-xs transition " +
                            (
                              rewrite.id === item.id
                                ? "bg-[#EAF2FF] font-semibold text-[#2563A6]"
                                : "text-[#536174] hover:bg-[#F0F3F7]"
                            )
                          }
                        >
                          CV {rewriteHistory.length - index}:{" "}
                          {item.job?.title || "Tailored CV"}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="mt-4 space-y-3">
                  <button
                    type="button"
                    disabled={editing || saving}
                    onClick={() => {
                      setContentDraft(rewrite.content || {});

                      setEditing(true);
                      setError("");
                      setNotice("");
                    }}
                    className="flex w-full items-center gap-2 text-left text-xs font-medium text-[#273246] transition hover:text-[#4285EB] disabled:opacity-40"
                  >
                    <Pencil size={15} />
                    Review and edit
                  </button>

                  <button
                    type="button"
                    disabled={Boolean(exporting)}
                    onClick={() => downloadCv("pdf")}
                    className="flex w-full items-center gap-2 text-left text-xs font-medium text-[#273246] transition hover:text-[#4285EB] disabled:opacity-40"
                  >
                    {exporting === "pdf" ? (
                      <LoaderCircle
                        size={15}
                        className="animate-spin"
                      />
                    ) : (
                      <Download size={15} />
                    )}

                    Download PDF
                  </button>

                  <button
                    type="button"
                    disabled={Boolean(exporting)}
                    onClick={() => downloadCv("docx")}
                    className="flex w-full items-center gap-2 text-left text-xs font-medium text-[#273246] transition hover:text-[#4285EB] disabled:opacity-40"
                  >
                    {exporting === "docx" ? (
                      <LoaderCircle
                        size={15}
                        className="animate-spin"
                      />
                    ) : (
                      <Download size={15} />
                    )}

                    Download DOCX
                  </button>
                </div>
              </aside>

              {/* CV preview / editor */}
              <div className="min-w-0">
                {editing ? (
                  <div className="rounded-xl border border-[#E1E6EC] bg-white p-4 sm:p-5">
                    <div className="flex items-center justify-between gap-3">
                      <h4 className="font-semibold text-[#273246]">
                        Edit your CV
                      </h4>

                      <button
                        type="button"
                        onClick={() => setEditing(false)}
                        aria-label="Cancel editing"
                        className="text-[#64748B] transition hover:text-red-500"
                      >
                        <X size={18} />
                      </button>
                    </div>

                    <p className="mt-2 text-xs leading-5 text-[#64748B]">
                        Edit your CV using the fields below. Your changes will be reflected in the document preview after saving.
                    </p>

                    <CVEditor
                        content={contentDraft || {}}
                        onChange={setContentDraft}
                    />

                    <div className="mt-4 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={saveChanges}
                        disabled={saving}
                        className="inline-flex min-h-10 items-center gap-2 rounded-full bg-[#4285EB] px-5 text-xs font-semibold text-white hover:bg-[#3075DB] disabled:opacity-50"
                      >
                        {saving ? (
                          <LoaderCircle
                            size={15}
                            className="animate-spin"
                          />
                        ) : (
                          <Save size={15} />
                        )}

                        Save changes
                      </button>

                      <button
                        type="button"
                        onClick={() => setEditing(false)}
                        disabled={saving}
                        className="min-h-10 rounded-full border border-[#DCE2E8] px-5 text-xs text-[#475569]"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <CVPreview content={rewrite.content} />

                    {rewrite.warnings?.length > 0 && (
                      <div className="mt-3 rounded-xl border border-[#F0D99A] bg-[#FFF9E9] p-4">
                        <p className="text-xs font-semibold text-[#805D10]">
                          Review notes
                        </p>

                        <ul className="mt-2 list-disc space-y-1 pl-5 text-xs leading-5 text-[#805D10]">
                          {rewrite.warnings.map((warning, index) => (
                            <li key={index}>{warning}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          ) : (
            /* Empty state — no fabricated CV data */
            <div className="flex min-h-[250px] flex-col items-center justify-center rounded-xl border border-dashed border-[#CCD6E2] bg-white px-5 py-10 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#F0F5FC] text-[#6B83A2]">
                <FileText size={25} />
              </div>

              <h4 className="mt-4 text-sm font-semibold text-[#273246]">
                Your tailored CV will appear here
              </h4>

              <p className="mt-2 max-w-sm text-xs leading-5 text-[#8793A4]">
                Upload your CV and enter the job details above. Once your CV is generated, you can review, edit and download it here.
              </p>
            </div>
          )}
        </div>

        {/* Errors when the trial form is not displayed */}
        {phase === "ready" && error && !showTrialForm && (
          <div className="px-5 pb-5 sm:px-7">
            <ErrorMessage>{error}</ErrorMessage>
          </div>
        )}
      </section>

      {/* Centred Turnstile verification modal */}
      {typeof document !== "undefined" &&
        createPortal(
          <div
            className={[
              "fixed inset-0 z-[10000] flex items-center justify-center bg-slate-950/60 px-4 py-6 transition-opacity duration-200",
              verificationOpen
                ? "visible opacity-100"
                : "invisible pointer-events-none opacity-0",
            ].join(" ")}
            aria-hidden={!verificationOpen}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="cv-trial-security-title"
              className="w-full max-w-md rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-2xl"
            >
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#EAF2FF] text-[#3478D4]">
                  <ShieldCheck size={22} />
                </div>

                <div>
                  <h3
                    id="cv-trial-security-title"
                    className="text-base font-bold text-[#202938]"
                  >
                    Security verification
                  </h3>

                  <p className="mt-1 text-xs text-[#718096]">
                    Complete this quick check to continue.
                  </p>
                </div>
              </div>

              <div
                ref={turnstileContainerRef}
                className="mt-6 flex min-h-[75px] w-full items-center justify-center"
                aria-live="polite"
              />

              {securityMessage && (
                <p
                  role="status"
                  className="mt-3 text-center text-xs leading-5 text-amber-700"
                >
                  {securityMessage}
                </p>
              )}

              <p className="mt-4 text-center text-xs leading-5 text-[#8793A4]">
                Your verification is used to protect the free AI CV Rewrite trial.
              </p>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}