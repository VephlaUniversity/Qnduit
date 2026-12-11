import React, { useCallback, useEffect, useRef, useState } from "react";
import PremiumOfferPrompt from "./subscriptions/PremiumOfferPrompt";
import axios from "axios";
import {
  Sparkles,
  Loader2,
  FileText,
  History,
  Download,
  Save,
  Plus,
  Trash2,
  RefreshCw,
  AlertCircle,
  ChevronDown,
} from "lucide-react";

import { API_BASE_URL } from "./utils/api";
import { browserSessions } from "./utils/requestSafety";
import { useToast } from "./hooks/useToast";

const basePath = `${API_BASE_URL}/api/cv-rewrite`;

const inputClass =
  "w-full rounded-lg border border-white/10 bg-[#0E0E10] px-3 py-2.5 text-sm text-white placeholder:text-gray-500 outline-none focus:border-blue-500";

const buttonClass =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-white/10 px-4 py-2 text-sm text-gray-200 transition hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-50";

const primaryButtonClass =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50";

const blankContact = () => ({
  fullName: "",
  professionalTitle: "",
  email: "",
  phone: "",
  location: "",
  linkedin: "",
  website: "",
});

const blankContent = () => ({
  contact: blankContact(),
  professionalSummary: "",
  skills: [],
  experience: [],
  education: [],
  projects: [],
  certifications: [],
  languages: [],
  additionalSections: [],
});

const blankRecords = {
  experience: () => ({
    title: "",
    company: "",
    location: "",
    startDate: "",
    endDate: "",
    description: "",
    achievements: [],
  }),
  education: () => ({
    institution: "",
    qualification: "",
    fieldOfStudy: "",
    location: "",
    startDate: "",
    endDate: "",
    details: "",
  }),
  projects: () => ({
    name: "",
    role: "",
    dates: "",
    description: "",
    technologies: [],
    achievements: [],
  }),
  certifications: () => ({
    name: "",
    issuer: "",
    date: "",
    credentialId: "",
    credentialUrl: "",
  }),
  languages: () => ({
    name: "",
    proficiency: "",
  }),
  additionalSections: () => ({
    heading: "",
    items: [],
  }),
};

const recordConfigurations = [
  {
    key: "experience",
    title: "Professional Experience",
    fields: [
      { key: "title", label: "Job Title" },
      { key: "company", label: "Company" },
      { key: "location", label: "Location" },
      { key: "startDate", label: "Start Date" },
      { key: "endDate", label: "End Date" },
      { key: "description", label: "Description", multiline: true },
      { key: "achievements", label: "Achievements", lines: true },
    ],
  },
  {
    key: "education",
    title: "Education",
    fields: [
      { key: "institution", label: "Institution" },
      { key: "qualification", label: "Qualification" },
      { key: "fieldOfStudy", label: "Field of Study" },
      { key: "location", label: "Location" },
      { key: "startDate", label: "Start Date" },
      { key: "endDate", label: "End Date" },
      { key: "details", label: "Details", multiline: true },
    ],
  },
  {
    key: "projects",
    title: "Projects",
    fields: [
      { key: "name", label: "Project Name" },
      { key: "role", label: "Your Role" },
      { key: "dates", label: "Dates" },
      { key: "description", label: "Description", multiline: true },
      { key: "technologies", label: "Technologies", lines: true },
      { key: "achievements", label: "Achievements", lines: true },
    ],
  },
  {
    key: "certifications",
    title: "Certifications",
    fields: [
      { key: "name", label: "Certification" },
      { key: "issuer", label: "Issuing Organisation" },
      { key: "date", label: "Date" },
      { key: "credentialId", label: "Credential ID" },
      { key: "credentialUrl", label: "Credential URL" },
    ],
  },
  {
    key: "languages",
    title: "Languages",
    fields: [
      { key: "name", label: "Language" },
      { key: "proficiency", label: "Proficiency" },
    ],
  },
  {
    key: "additionalSections",
    title: "Additional Sections",
    fields: [
      { key: "heading", label: "Section Heading" },
      { key: "items", label: "Items", lines: true },
    ],
  },
];

function safeFilename(value) {
  return (value || "Candidate")
    .normalize("NFKC")
    .replace(/[\r\n\\/"<>:*?|]/g, "")
    .trim()
    .slice(0, 80) || "Candidate";
}

function formatDate(value) {
  if (!value) return "Date unavailable";

  const date = new Date(value);

  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
      }).format(date)
    : "Date unavailable";
}

function RecordListEditor({
  configuration,
  records,
  onChange,
  onAdd,
  onRemove,
  disabled,
}) {
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-semibold text-white">
            {configuration.title}
          </h3>
          <p className="mt-1 text-xs text-gray-500">
            {records.length} entries
          </p>
        </div>

        <button
          type="button"
          className={buttonClass}
          onClick={onAdd}
          disabled={disabled}
        >
          <Plus className="h-4 w-4" />
          Add entry
        </button>
      </div>

      {records.length === 0 ? (
        <p className="rounded-lg border border-dashed border-white/15 p-4 text-sm text-gray-500">
          No {configuration.title.toLowerCase()} entries.
        </p>
      ) : (
        <div className="space-y-4">
          {records.map((record, index) => (
            <div
              key={`${configuration.key}-${index}`}
              className="space-y-4 rounded-xl border border-white/10 bg-[#0E0E10] p-4"
            >
              <div className="flex items-center justify-between gap-3">
                <h4 className="text-sm font-medium text-gray-200">
                  {configuration.title} {index + 1}
                </h4>

                <button
                  type="button"
                  onClick={() => onRemove(index)}
                  disabled={disabled}
                  aria-label={`Remove ${configuration.title} ${index + 1}`}
                  className="rounded-lg p-2 text-red-400 hover:bg-red-500/10 disabled:opacity-50"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                {configuration.fields.map(field => {
                  const value = record[field.key];

                  return (
                    <label
                      key={field.key}
                      className={`block space-y-1.5 ${
                        field.multiline || field.lines
                          ? "sm:col-span-2"
                          : ""
                      }`}
                    >
                      <span className="text-xs text-gray-400">
                        {field.label}
                        {field.lines && (
                          <span className="ml-1 text-gray-500">
                            (one per line)
                          </span>
                        )}
                      </span>

                      {field.multiline || field.lines ? (
                        <textarea
                          rows={field.lines ? 4 : 3}
                          disabled={disabled}
                          value={
                            field.lines
                              ? (Array.isArray(value) ? value : []).join("\n")
                              : value || ""
                          }
                          onChange={event =>
                            onChange(
                              index,
                              field.key,
                              field.lines
                                ? event.target.value
                                    .split("\n")
                                    .map(item => item.trim())
                                    .filter(Boolean)
                                : event.target.value
                            )
                          }
                          className={inputClass}
                        />
                      ) : (
                        <input
                          type="text"
                          disabled={disabled}
                          value={value || ""}
                          maxLength={field.key === "credentialUrl" ? 500 : 200}
                          onChange={event =>
                            onChange(
                              index,
                              field.key,
                              event.target.value
                            )
                          }
                          className={inputClass}
                        />
                      )}
                    </label>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

export default function CvRewriteSection({ owner }) {
  const { toast } = useToast();

  const [job, setJob] = useState({
    title: "",
    company: "",
    description: "",
  });

  const [history, setHistory] = useState([]);
  const [historyCursor, setHistoryCursor] = useState(null);
  const [historyHasMore, setHistoryHasMore] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState("");

  const [selected, setSelected] = useState(null);
  const [content, setContent] = useState(blankContent);
  const [unverifiedFields, setUnverifiedFields] = useState([]);

  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState("");

  const [accessDenied, setAccessDenied] = useState(false);

  const activeRequest = useRef(null);

  const isCurrentOwner = useCallback(
    () =>
      Boolean(
        owner?.actor &&
        owner?.token &&
        browserSessions().some(
          session =>
            session.actor === owner.actor &&
            session.token === owner.token
        )
      ),
    [owner?.actor, owner?.token]
  );

  const requestConfig = useCallback(
    signal => ({
      headers: {
        Authorization: `Bearer ${owner?.token}`,
      },
      ...(signal ? { signal } : {}),
    }),
    [owner?.token]
  );

  const handleAccessError = error => {
    if (
      error.response?.status === 403 &&
      error.response?.data?.code === "PAID_SUBSCRIPTION_REQUIRED"
    ) {
      setAccessDenied(true);
      return true;
    }

    return false;
  };

  const requestMessage = (
    error,
    fallback = "Something went wrong. Please try again."
  ) =>
    error.response?.data?.message || fallback;

  const fetchHistory = useCallback(
    async ({ before = null, append = false, signal } = {}) => {
      if (!isCurrentOwner()) return;

      setHistoryLoading(true);
      setHistoryError("");

      try {
        const { data } = await axios.get(basePath, {
          ...requestConfig(signal),
          params: {
            limit: 10,
            ...(before ? { before } : {}),
          },
        });

        if (signal?.aborted || !isCurrentOwner()) return;

        setAccessDenied(false);

        setHistory(previous =>
          append
            ? [
                ...previous,
                ...(data.rewrites || []).filter(
                  row => !previous.some(item => item.id === row.id)
                ),
              ]
            : data.rewrites || []
        );

        setHistoryCursor(data.pagination?.nextCursor || null);
        setHistoryHasMore(data.pagination?.hasMore === true);
      } catch (error) {
        if (signal?.aborted) return;

        if (!handleAccessError(error)) {
          setHistoryError(
            requestMessage(error, "Unable to load CV Rewrite history.")
          );
        }
      } finally {
        if (!signal?.aborted) setHistoryLoading(false);
      }
    },
    [isCurrentOwner, requestConfig]
  );

  useEffect(() => {
    const controller = new AbortController();

    fetchHistory({ signal: controller.signal });

    return () => {
      controller.abort();
      activeRequest.current?.abort();
    };
  }, [fetchHistory]);

  const openRewrite = async rewriteId => {
    if (!isCurrentOwner()) return;

    const controller = new AbortController();
    activeRequest.current?.abort();
    activeRequest.current = controller;

    try {
      const { data } = await axios.get(
        `${basePath}/${encodeURIComponent(rewriteId)}`,
        requestConfig(controller.signal)
      );

      if (controller.signal.aborted || !isCurrentOwner()) return;

      setSelected(data.rewrite);
      setContent({
        ...blankContent(),
        ...data.rewrite.content,
        contact: {
          ...blankContact(),
          ...(data.rewrite.content?.contact || {}),
        },
      });
      setUnverifiedFields([]);
    } catch (error) {
      if (controller.signal.aborted) return;

      if (!handleAccessError(error)) {
        toast({
          title: "Unable to open CV",
          description: requestMessage(error),
          variant: "destructive",
        });
      }
    } finally {
      if (activeRequest.current === controller) {
        activeRequest.current = null;
      }
    }
  };

  const updateContact = (field, value) => {
    setContent(previous => ({
      ...previous,
      contact: {
        ...previous.contact,
        [field]: value,
      },
    }));
  };

  const updateRecord = (section, index, field, value) => {
    setContent(previous => ({
      ...previous,
      [section]: previous[section].map((item, itemIndex) =>
        itemIndex === index
          ? { ...item, [field]: value }
          : item
      ),
    }));
  };

  const addRecord = section => {
    setContent(previous => ({
      ...previous,
      [section]: [
        ...previous[section],
        blankRecords[section](),
      ],
    }));
  };

  const removeRecord = (section, index) => {
    setContent(previous => ({
      ...previous,
      [section]: previous[section].filter(
        (_, itemIndex) => itemIndex !== index
      ),
    }));
  };

  const generate = async event => {
    event.preventDefault();

    if (!isCurrentOwner() || generating || saving) return;

    if (!job.description.trim()) {
      toast({
        title: "Job description required",
        description: "Paste the job description before generating your CV.",
        variant: "destructive",
      });
      return;
    }

    const controller = new AbortController();
    activeRequest.current?.abort();
    activeRequest.current = controller;

    setGenerating(true);

    try {
      const { data } = await axios.post(
        `${basePath}/generate`,
        {
          job: {
            title: job.title.trim(),
            company: job.company.trim(),
            description: job.description.trim(),
          },
        },
        requestConfig(controller.signal)
      );

      if (controller.signal.aborted || !isCurrentOwner()) return;

      const rewrite = data.rewrite;

      setSelected(rewrite);
      setContent({
        ...blankContent(),
        ...rewrite.content,
        contact: {
          ...blankContact(),
          ...(rewrite.content?.contact || {}),
        },
      });
      setUnverifiedFields([]);

      setHistory(previous => [
        {
          id: rewrite.id,
          sourceCv: rewrite.sourceCv,
          job: rewrite.job,
          warnings: rewrite.warnings,
          revision: rewrite.revision,
          createdAt: rewrite.createdAt,
          updatedAt: rewrite.updatedAt,
        },
        ...previous.filter(row => row.id !== rewrite.id),
      ]);

      toast({
        title: "Tailored CV generated",
        description: "Review the generated content before downloading it.",
      });
    } catch (error) {
      if (controller.signal.aborted) return;

      if (!handleAccessError(error)) {
        toast({
          title: "CV generation failed",
          description: requestMessage(error),
          variant: "destructive",
        });
      }
    } finally {
      if (activeRequest.current === controller) {
        activeRequest.current = null;
      }
      setGenerating(false);
    }
  };

  const saveChanges = async () => {
    if (!selected || !isCurrentOwner() || saving) return;

    setSaving(true);

    try {
      const { data } = await axios.patch(
        `${basePath}/${encodeURIComponent(selected.id)}`,
        {
          expectedRevision: selected.revision,
          content,
        },
        requestConfig()
      );

      if (!isCurrentOwner()) return;

      const updated = {
        ...selected,
        content: data.rewrite.content,
        evidence: data.rewrite.evidence,
        warnings: data.rewrite.warnings,
        revision: data.rewrite.revision,
        updatedAt: data.rewrite.updatedAt,
      };

      setSelected(updated);
      setContent(updated.content);
      setUnverifiedFields(data.rewrite.unverifiedFields || []);

      setHistory(previous =>
        previous.map(row =>
          row.id === selected.id
            ? {
                ...row,
                revision: updated.revision,
                updatedAt: updated.updatedAt,
                warnings: updated.warnings,
              }
            : row
        )
      );

      toast({
        title: "CV changes saved",
        description: `Revision ${updated.revision} has been saved.`,
      });
    } catch (error) {
      if (
        error.response?.status === 409 &&
        error.response?.data?.code === "CV_REWRITE_VERSION_CONFLICT"
      ) {
        toast({
          title: "CV changed elsewhere",
          description: "Reload the latest version before saving your changes.",
          variant: "destructive",
        });
      } else if (!handleAccessError(error)) {
        toast({
          title: "Unable to save changes",
          description: requestMessage(error),
          variant: "destructive",
        });
      }
    } finally {
      setSaving(false);
    }
  };

  const downloadExport = async format => {
    if (!selected || !isCurrentOwner() || exporting) return;

    setExporting(format);

    let blobUrl;

    try {
      const response = await axios.get(
        `${basePath}/${encodeURIComponent(selected.id)}/export/${format}`,
        {
          ...requestConfig(),
          responseType: "blob",
        }
      );

      if (!isCurrentOwner()) return;

      const blob = new Blob([response.data], {
        type:
          format === "pdf"
            ? "application/pdf"
            : "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      });

      if (!blob.size) throw new Error("Empty export");

      blobUrl = URL.createObjectURL(blob);

      const name = safeFilename(content.contact?.fullName);
      const link = document.createElement("a");

      link.href = blobUrl;
      link.download = `${name}_Tailored_CV.${format}`;

      document.body.appendChild(link);
      link.click();
      link.remove();

      setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);

      toast({
        title: "Download started",
        description: `Your ${format.toUpperCase()} CV is ready.`,
      });
    } catch (error) {
      if (blobUrl) URL.revokeObjectURL(blobUrl);

      if (!handleAccessError(error)) {
        toast({
          title: "Unable to download CV",
          description: "Please try again.",
          variant: "destructive",
        });
      }
    } finally {
      setExporting("");
    }
  };

  const updateSkill = (index, value) => {
    setContent(previous => ({
      ...previous,
      skills: previous.skills.map((skill, skillIndex) =>
        skillIndex === index ? value : skill
      ),
    }));
  };

  const removeSkill = index => {
    setContent(previous => ({
      ...previous,
      skills: previous.skills.filter(
        (_, skillIndex) => skillIndex !== index
      ),
    }));
  };

  const addSkill = () => {
    setContent(previous => ({
      ...previous,
      skills: [...previous.skills, ""],
    }));
  };

  if (accessDenied) {
    return (
      <section className="mt-8 rounded-xl border border-white/10 bg-[#1A1A1E] p-6">
        <div className="flex items-center gap-3">
          <Sparkles className="h-6 w-6 text-blue-400" />
          <h2 className="text-xl font-semibold text-white">
            AI CV Rewrite
          </h2>
        </div>

        <p className="mt-3 text-sm leading-6 text-gray-400">
          CV Rewrite is available to talents with an active Public subscription.
          Your existing master CV remains available.
        </p>

        <PremiumOfferPrompt feature="cv_rewrite" />
        <a
          href="/talent-dashboard/my-plan"
          className={`${primaryButtonClass} mt-4`}
        >
          View subscription
        </a>
      </section>
    );
  }

  return (
    <section className="mt-8 space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Sparkles className="h-6 w-6 text-blue-400" />
            <h2 className="text-2xl font-semibold text-white">
              AI CV Rewrite
            </h2>
          </div>

          <p className="mt-2 max-w-3xl text-sm leading-6 text-gray-400">
            Tailor your saved master CV to a specific job. Your original
            CV stays unchanged, and every generated version is saved
            separately.
          </p>
        </div>

        {selected && (
          <button
            type="button"
            className={buttonClass}
            onClick={() => {
              setSelected(null);
              setContent(blankContent());
              setUnverifiedFields([]);
            }}
          >
            <Plus className="h-4 w-4" />
            New rewrite
          </button>
        )}
      </header>

      <div className="rounded-xl border border-white/10 bg-[#1A1A1E] p-5 md:p-6">
        <div className="mb-5 flex items-center gap-2">
          <FileText className="h-5 w-5 text-blue-400" />
          <h3 className="text-lg font-semibold text-white">
            Create a tailored CV
          </h3>
        </div>

        <form onSubmit={generate} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block space-y-1.5">
              <span className="text-sm text-gray-300">Job title</span>
              <input
                value={job.title}
                maxLength={300}
                onChange={event =>
                  setJob(previous => ({
                    ...previous,
                    title: event.target.value,
                  }))
                }
                placeholder="e.g. Backend Developer"
                className={inputClass}
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-sm text-gray-300">Company</span>
              <input
                value={job.company}
                maxLength={300}
                onChange={event =>
                  setJob(previous => ({
                    ...previous,
                    company: event.target.value,
                  }))
                }
                placeholder="Company name"
                className={inputClass}
              />
            </label>
          </div>

          <label className="block space-y-1.5">
            <span className="text-sm text-gray-300">
              Job description
            </span>
            <textarea
              required
              rows={9}
              maxLength={30000}
              value={job.description}
              onChange={event =>
                setJob(previous => ({
                  ...previous,
                  description: event.target.value,
                }))
              }
              placeholder="Paste the complete job description here..."
              className={inputClass}
            />
            <span className="block text-right text-xs text-gray-500">
              {job.description.length.toLocaleString()}/30,000 characters
            </span>
          </label>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-4">
            <p className="text-xs leading-5 text-gray-500">
              Uses your currently selected master CV. No new upload is required.
            </p>

            <button
              type="submit"
              disabled={
                generating ||
                saving ||
                !job.description.trim()
              }
              className={primaryButtonClass}
            >
              {generating ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Generating CV...
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4" />
                  Generate tailored CV
                </>
              )}
            </button>
          </div>
        </form>
      </div>

      {selected && (
        <div className="space-y-5 rounded-xl border border-white/10 bg-[#1A1A1E] p-5 md:p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h3 className="text-xl font-semibold text-white">
                Review your tailored CV
              </h3>
              <p className="mt-1 text-xs text-gray-400">
                {selected.job?.title || "Tailored CV"}
                {selected.job?.company
                  ? ` · ${selected.job.company}`
                  : ""}
                {" · "}Revision {selected.revision}
              </p>
              <p className="mt-1 text-xs text-gray-500">
                Based on {selected.sourceCv?.fileName || "your master CV"}
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => downloadExport("pdf")}
                disabled={Boolean(exporting) || saving}
                className={buttonClass}
              >
                {exporting === "pdf"
                  ? <Loader2 className="h-4 w-4 animate-spin" />
                  : <Download className="h-4 w-4" />}
                PDF
              </button>

              <button
                type="button"
                onClick={() => downloadExport("docx")}
                disabled={Boolean(exporting) || saving}
                className={buttonClass}
              >
                {exporting === "docx"
                  ? <Loader2 className="h-4 w-4 animate-spin" />
                  : <Download className="h-4 w-4" />}
                DOCX
              </button>
            </div>
          </div>

          {selected.warnings?.length > 0 && (
            <div className="space-y-2 rounded-lg border border-amber-500/20 bg-amber-500/5 p-4">
              <div className="flex items-center gap-2 text-sm font-medium text-amber-300">
                <AlertCircle className="h-4 w-4" />
                Review notes
              </div>
              {selected.warnings.map((warning, index) => (
                <p key={index} className="text-xs leading-5 text-amber-200/80">
                  {warning}
                </p>
              ))}
            </div>
          )}

          {unverifiedFields.length > 0 && (
            <div
              role="status"
              className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-4 text-sm text-amber-200"
            >
              You changed or added {unverifiedFields.length} field(s).
              Review these against your original CV before using this version.
            </div>
          )}

          <div className="space-y-5">
            <section className="space-y-4">
              <h4 className="font-semibold text-white">Contact Information</h4>

              <div className="grid gap-3 sm:grid-cols-2">
                {[
                  ["fullName", "Full name"],
                  ["professionalTitle", "Professional title"],
                  ["email", "Email"],
                  ["phone", "Phone"],
                  ["location", "Location"],
                  ["linkedin", "LinkedIn"],
                  ["website", "Website"],
                ].map(([field, label]) => (
                  <label key={field} className="block space-y-1.5">
                    <span className="text-xs text-gray-400">{label}</span>
                    <input
                      value={content.contact?.[field] || ""}
                      maxLength={field === "email" ? 254 : 500}
                      disabled={saving}
                      onChange={event =>
                        updateContact(field, event.target.value)
                      }
                      className={inputClass}
                    />
                  </label>
                ))}
              </div>
            </section>

            <section className="space-y-2">
              <h4 className="font-semibold text-white">
                Professional Summary
              </h4>
              <textarea
                rows={5}
                maxLength={5000}
                disabled={saving}
                value={content.professionalSummary || ""}
                onChange={event =>
                  setContent(previous => ({
                    ...previous,
                    professionalSummary: event.target.value,
                  }))
                }
                className={inputClass}
              />
            </section>

            <section className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <h4 className="font-semibold text-white">Skills</h4>
                <button
                  type="button"
                  onClick={addSkill}
                  disabled={saving}
                  className={buttonClass}
                >
                  <Plus className="h-4 w-4" />
                  Add skill
                </button>
              </div>

              {content.skills.map((skill, index) => (
                <div key={index} className="flex gap-2">
                  <input
                    value={skill}
                    maxLength={120}
                    disabled={saving}
                    onChange={event =>
                      updateSkill(index, event.target.value)
                    }
                    className={inputClass}
                    aria-label={`Skill ${index + 1}`}
                  />
                  <button
                    type="button"
                    onClick={() => removeSkill(index)}
                    disabled={saving}
                    className="rounded-lg border border-white/10 px-3 text-red-400 hover:bg-red-500/10"
                    aria-label={`Remove skill ${index + 1}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}

              {content.skills.length === 0 && (
                <p className="text-sm text-gray-500">No skills added.</p>
              )}
            </section>

            {recordConfigurations.map(configuration => (
              <RecordListEditor
                key={configuration.key}
                configuration={configuration}
                records={content[configuration.key] || []}
                disabled={saving}
                onChange={(index, field, value) =>
                  updateRecord(configuration.key, index, field, value)
                }
                onAdd={() => addRecord(configuration.key)}
                onRemove={index =>
                  removeRecord(configuration.key, index)
                }
              />
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-5">
            <p className="text-xs text-gray-500">
              Save your edits before downloading the latest version.
            </p>

            <button
              type="button"
              onClick={saveChanges}
              disabled={saving || Boolean(exporting)}
              className={primaryButtonClass}
            >
              {saving ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Save className="h-4 w-4" />
              )}
              {saving ? "Saving changes..." : "Save CV changes"}
            </button>
          </div>
        </div>
      )}

      <div className="rounded-xl border border-white/10 bg-[#1A1A1E] p-5 md:p-6">
        <div className="mb-5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <History className="h-5 w-5 text-blue-400" />
            <h3 className="text-lg font-semibold text-white">
              Rewrite History
            </h3>
          </div>

          <button
            type="button"
            onClick={() => fetchHistory()}
            disabled={historyLoading}
            className={buttonClass}
          >
            <RefreshCw className={`h-4 w-4 ${historyLoading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>

        {historyError && (
          <div className="space-y-3">
            <p role="alert" className="text-sm text-red-300">
              {historyError}
            </p>
            <button
              type="button"
              className={buttonClass}
              onClick={() => fetchHistory()}
            >
              Try again
            </button>
          </div>
        )}

        {historyLoading && history.length === 0 ? (
          <p role="status" className="flex items-center gap-2 text-sm text-gray-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading rewrite history...
          </p>
        ) : !history.length && !historyError ? (
          <div className="rounded-lg border border-dashed border-white/15 p-6 text-center">
            <FileText className="mx-auto mb-3 h-8 w-8 text-gray-500" />
            <p className="text-sm font-medium text-gray-300">
              No tailored CVs yet
            </p>
            <p className="mt-1 text-xs text-gray-500">
              Your generated CVs will appear here.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {history.map(item => (
              <article
                key={item.id}
                className={`rounded-lg border p-4 transition ${
                  selected?.id === item.id
                    ? "border-blue-500/60 bg-blue-500/5"
                    : "border-white/10 bg-[#0E0E10]"
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h4 className="break-words text-sm font-medium text-white">
                      {item.job?.title || "Untitled job"}
                    </h4>
                    <p className="mt-1 text-xs text-gray-400">
                      {item.job?.company || "Company not provided"}
                    </p>
                    <p className="mt-1 text-xs text-gray-500">
                      {formatDate(item.createdAt)}
                      {" · "}Revision {item.revision}
                    </p>
                    <p className="mt-1 truncate text-xs text-gray-500">
                      Source: {item.sourceCv?.fileName || "Master CV"}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => openRewrite(item.id)}
                    disabled={saving || generating}
                    className={buttonClass}
                  >
                    <ChevronDown className="h-4 w-4" />
                    {selected?.id === item.id ? "Reload CV" : "Open CV"}
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}

        {historyHasMore && (
          <div className="mt-4 flex justify-center">
            <button
              type="button"
              className={buttonClass}
              disabled={historyLoading}
              onClick={() =>
                fetchHistory({
                  before: historyCursor,
                  append: true,
                })
              }
            >
              {historyLoading && (
                <Loader2 className="h-4 w-4 animate-spin" />
              )}
              Load more history
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
