import { useCallback, useEffect, useState } from "react";
import axios from "axios";
import {
  AlertCircle,
  Award,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Loader2,
  Plus,
  RefreshCw,
  Send,
  Trash2,
  X,
  Edit3,
} from "lucide-react";

import { useAuth } from "../hooks/useAuth";
import { browserSessions } from "../utils/requestSafety";
import { API_BASE_URL } from "../utils/api";

const button =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-xs text-gray-300 transition-colors hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-50";

const primaryButton =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50";

const inputClass =
  "min-h-11 w-full rounded-lg border border-white/10 bg-[#0E0E10] px-4 py-3 text-sm text-white placeholder-gray-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500";

const FILTERS = [
  { value: "all", label: "All" },
  { value: "pending", label: "Pending" },
  { value: "approved", label: "Approved" },
  { value: "rejected", label: "Rejected" },
];

const CREDENTIAL_FILTERS = [
  { value: "all", label: "All" },
  { value: "draft", label: "Draft" },
  { value: "published", label: "Published" },
];

const EMPTY_CREDENTIAL = {
  type: "certification",
  title: "",
  issuingOrganization: "",
  description: "",
  issueDate: "",
  expiryDate: "",
  credentialId: "",
  verificationUrl: "",
  status: "draft",
};

const getErrorMessage = (error, fallback) =>
  error?.response?.data?.message ||
  error?.message ||
  fallback;

const formatDate = value => {
  if (!value) return "Date unavailable";

  const date = new Date(value);

  if (!Number.isFinite(date.getTime())) return "Date unavailable";

  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
};

const dateInputValue = value => {
  if (!value) return "";

  const date = new Date(value);

  return Number.isFinite(date.getTime())
    ? date.toISOString().slice(0, 10)
    : "";
};

const relationshipLabel = value => ({
  client: "Client",
  employer: "Employer",
  collaborator: "Collaborator",
  manager: "Manager",
  colleague: "Colleague",
  other: "Other",
}[value] || "Professional Reference");

const credentialTypeLabel = value => ({
  certification: "Certification",
  award: "Award",
  achievement: "Professional Achievement",
}[value] || "Credential");

const TalentPortfolioCredibility = () => {
  const { user } = useAuth();

  const actor =
    user?.userType === "talent"
      ? `talent:${user.id || user._id}`
      : null;

  const token = actor
    ? browserSessions().find(
        session => session.actor === actor
      )?.token
    : null;

  const [activeTab, setActiveTab] = useState("testimonials");

  const [testimonials, setTestimonials] = useState([]);
  const [credentials, setCredentials] = useState([]);

  const [testimonialFilter, setTestimonialFilter] = useState("all");
  const [credentialFilter, setCredentialFilter] = useState("all");

  const [testimonialPage, setTestimonialPage] = useState(1);
  const [testimonialPagination, setTestimonialPagination] = useState({
    page: 1,
    total: 0,
    totalPages: 1,
  });

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [accessDenied, setAccessDenied] = useState(false);
  const [refreshVersion, setRefreshVersion] = useState(0);

  const [requestLoading, setRequestLoading] = useState(false);
  const [requestUrl, setRequestUrl] = useState("");
  const [requestExpiresAt, setRequestExpiresAt] = useState(null);
  const [copying, setCopying] = useState(false);

  const [actionId, setActionId] = useState("");

  const [credentialForm, setCredentialForm] = useState(EMPTY_CREDENTIAL);
  const [editingCredentialId, setEditingCredentialId] = useState("");
  const [credentialSaving, setCredentialSaving] = useState(false);

  const sessionIsCurrent = useCallback(
    () =>
      Boolean(token) &&
      browserSessions().some(
        session =>
          session.actor === actor &&
          session.token === token
      ),
    [actor, token]
  );

  const loadData = useCallback(
    async signal => {
      if (!token || !sessionIsCurrent()) return;

      const headers = {
        Authorization: `Bearer ${token}`,
      };

      const [testimonialResponse, credentialResponse] =
        await Promise.all([
          axios.get(
            `${API_BASE_URL}/api/talents/portfolio-testimonials`,
            {
              params: {
                page: testimonialPage,
                limit: 20,
                status: testimonialFilter,
              },
              headers,
              signal,
              timeout: 20000,
            }
          ),

          axios.get(
            `${API_BASE_URL}/api/talents/portfolio-credentials`,
            {
              params: {
                status: credentialFilter,
              },
              headers,
              signal,
              timeout: 20000,
            }
          ),
        ]);

      if (signal.aborted || !sessionIsCurrent()) return;

      const testimonialData = testimonialResponse.data;
      const credentialData = credentialResponse.data;

      if (
        testimonialData?.success !== true ||
        !Array.isArray(testimonialData.testimonials) ||
        !testimonialData.pagination
      ) {
        throw new Error("Invalid testimonial response.");
      }

      if (
        credentialData?.success !== true ||
        !Array.isArray(credentialData.credentials)
      ) {
        throw new Error("Invalid credential response.");
      }

      setTestimonials(testimonialData.testimonials);
      setTestimonialPagination(testimonialData.pagination);
      setCredentials(credentialData.credentials);
    },
    [
      token,
      testimonialPage,
      testimonialFilter,
      credentialFilter,
      sessionIsCurrent,
    ]
  );

  useEffect(() => {
    if (!actor) {
      setLoading(false);
      setError(
        "Please sign in with your Talent account to manage testimonials and credentials."
      );
      return;
    }

    if (!token || !sessionIsCurrent()) {
      setLoading(false);
      setError("Your Talent session could not be confirmed. Please sign in again.");
      return;
    }

    const controller = new AbortController();
    let cancelled = false;

    const run = async () => {
      setLoading(true);
      setError("");

      try {
        await loadData(controller.signal);

        if (!cancelled && sessionIsCurrent()) {
          setAccessDenied(false);
        }
      } catch (err) {
        if (
          cancelled ||
          err.code === "ERR_CANCELED" ||
          controller.signal.aborted
        ) {
          return;
        }

        if (
          err.response?.status === 403 &&
          err.response?.data?.code === "PAID_SUBSCRIPTION_REQUIRED"
        ) {
          setAccessDenied(true);
          setTestimonials([]);
          setCredentials([]);
          setError("");
        } else if (sessionIsCurrent()) {
          setError(
            getErrorMessage(
              err,
              "Unable to load your portfolio credibility details."
            )
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    run();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [
    actor,
    token,
    loadData,
    refreshVersion,
    sessionIsCurrent,
  ]);

  const refresh = () => {
    setError("");
    setNotice("");
    setRefreshVersion(value => value + 1);
  };

  const generateRequestLink = async () => {
    if (
      requestLoading ||
      !token ||
      !sessionIsCurrent()
    ) return;

    setRequestLoading(true);
    setError("");
    setNotice("");

    try {
      const { data } = await axios.post(
        `${API_BASE_URL}/api/talents/portfolio-testimonial-requests`,
        {},
        {
          timeout: 15000,
          withCredentials: false,
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
        }
      );

      if (
        !sessionIsCurrent() ||
        data?.success !== true ||
        typeof data.request?.submissionPath !== "string" ||
        !data.request.submissionPath.startsWith("/")
      ) {
        throw new Error("The testimonial request link could not be confirmed.");
      }

      setRequestUrl(
        `${window.location.origin}${data.request.submissionPath}`
      );
      setRequestExpiresAt(data.request.expiresAt || null);
      setNotice("A new testimonial request link has been created.");
    } catch (err) {
      setError(
        getErrorMessage(
          err,
          "Unable to generate a testimonial request link."
        )
      );
    } finally {
      if (sessionIsCurrent()) setRequestLoading(false);
    }
  };

  const copyRequestLink = async () => {
    if (!requestUrl || copying) return;

    setCopying(true);
    setError("");
    setNotice("");

    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error(
          "Clipboard access is unavailable in this browser. Select and copy the link manually."
        );
      }

      await navigator.clipboard.writeText(requestUrl);
      setNotice("Testimonial request link copied.");
    } catch (err) {
      setError(
        getErrorMessage(err, "Unable to copy the request link.")
      );
    } finally {
      setCopying(false);
    }
  };

  const updateTestimonial = async (testimonial, action) => {
    if (
      actionId ||
      !token ||
      !sessionIsCurrent()
    ) return;

    if (
      action === "delete" &&
      !window.confirm("Delete this testimonial permanently?")
    ) {
      return;
    }

    setActionId(`${testimonial._id}:${action}`);
    setError("");
    setNotice("");

    try {
      const url =
        `${API_BASE_URL}/api/talents/portfolio-testimonials/${testimonial._id}`;

      const response = action === "delete"
        ? await axios.delete(url, {
            timeout: 15000,
            headers: {
              Authorization: `Bearer ${token}`,
            },
          })
        : await axios.patch(
            `${url}/${action}`,
            {},
            {
              timeout: 15000,
              headers: {
                Authorization: `Bearer ${token}`,
              },
            }
          );

      if (!sessionIsCurrent() || response.data?.success !== true) {
        throw new Error("The testimonial update could not be confirmed.");
      }

      setNotice(
        action === "approve"
          ? "Testimonial approved."
          : action === "reject"
            ? "Testimonial rejected."
            : "Testimonial deleted."
      );

      setRefreshVersion(value => value + 1);
    } catch (err) {
      setError(
        getErrorMessage(
          err,
          "Unable to update this testimonial. Please try again."
        )
      );
    } finally {
      if (sessionIsCurrent()) setActionId("");
    }
  };

  const updateCredentialForm = (field, value) => {
    setCredentialForm(previous => ({
      ...previous,
      [field]: value,
    }));

    setError("");
    setNotice("");
  };

  const editCredential = credential => {
    setEditingCredentialId(credential._id);
    setCredentialForm({
      type: credential.type || "certification",
      title: credential.title || "",
      issuingOrganization: credential.issuingOrganization || "",
      description: credential.description || "",
      issueDate: dateInputValue(credential.issueDate),
      expiryDate: dateInputValue(credential.expiryDate),
      credentialId: credential.credentialId || "",
      verificationUrl: credential.verificationUrl || "",
      status: credential.status || "draft",
    });

    setError("");
    setNotice("");

    window.scrollTo({
      top: 0,
      behavior: "smooth",
    });
  };

  const cancelCredentialEdit = () => {
    setEditingCredentialId("");
    setCredentialForm(EMPTY_CREDENTIAL);
    setError("");
    setNotice("");
  };

  const saveCredential = async event => {
    event.preventDefault();

    if (
      credentialSaving ||
      !token ||
      !sessionIsCurrent()
    ) return;

    setCredentialSaving(true);
    setError("");
    setNotice("");

    try {
      const url = editingCredentialId
        ? `${API_BASE_URL}/api/talents/portfolio-credentials/${editingCredentialId}`
        : `${API_BASE_URL}/api/talents/portfolio-credentials`;

      const response = editingCredentialId
        ? await axios.patch(url, credentialForm, {
            timeout: 15000,
            headers: {
              Authorization: `Bearer ${token}`,
            },
          })
        : await axios.post(url, credentialForm, {
            timeout: 15000,
            headers: {
              Authorization: `Bearer ${token}`,
            },
          });

      if (
        !sessionIsCurrent() ||
        response.data?.success !== true ||
        !response.data.credential
      ) {
        throw new Error("The credential save could not be confirmed.");
      }

      setNotice(
        editingCredentialId
          ? "Credential updated successfully."
          : "Credential created successfully."
      );

      setEditingCredentialId("");
      setCredentialForm(EMPTY_CREDENTIAL);
      setRefreshVersion(value => value + 1);
    } catch (err) {
      setError(
        getErrorMessage(
          err,
          "Unable to save this credential. Please check the details and try again."
        )
      );
    } finally {
      if (sessionIsCurrent()) setCredentialSaving(false);
    }
  };

  const deleteCredential = async credential => {
    if (
      actionId ||
      !token ||
      !sessionIsCurrent()
    ) return;

    if (
      !window.confirm(
        `Delete "${credential.title}" permanently?`
      )
    ) {
      return;
    }

    setActionId(credential._id);
    setError("");
    setNotice("");

    try {
      const { data } = await axios.delete(
        `${API_BASE_URL}/api/talents/portfolio-credentials/${credential._id}`,
        {
          timeout: 15000,
          headers: {
            Authorization: `Bearer ${token}`,
          },
        }
      );

      if (!sessionIsCurrent() || data?.success !== true) {
        throw new Error("The credential deletion could not be confirmed.");
      }

      if (editingCredentialId === credential._id) {
        cancelCredentialEdit();
      }

      setNotice("Credential deleted.");
      setRefreshVersion(value => value + 1);
    } catch (err) {
      setError(
        getErrorMessage(
          err,
          "Unable to delete this credential."
        )
      );
    } finally {
      if (sessionIsCurrent()) setActionId("");
    }
  };

  if (loading) {
    return (
      <div className="p-4 md:p-6 lg:p-8">
        <header className="mb-8">
          <div className="flex items-center gap-3">
            <div className="h-8 w-1 rounded-full bg-blue-600" />
            <h1 className="text-2xl font-semibold text-white md:text-3xl">
              Testimonials &amp; Credentials
            </h1>
          </div>
          <p className="mt-3 text-sm leading-6 text-gray-400">
            Manage professional testimonials, certifications, awards, and achievements.
          </p>
        </header>

        <div
          role="status"
          className="flex items-center justify-center gap-3 py-16 text-gray-400"
        >
          <Loader2 className="h-5 w-5 animate-spin" />
          Loading your portfolio credibility...
        </div>
      </div>
    );
  }

  if (accessDenied) {
    return (
      <div className="p-4 md:p-6 lg:p-8">
        <div className="rounded-xl border border-white/5 bg-[#1A1A1E] p-6">
          <Award className="mb-4 h-9 w-9 text-blue-400" />

          <h2 className="font-semibold text-white">
            Testimonials &amp; Professional Credentials
          </h2>

          <p className="mt-2 text-sm leading-6 text-gray-400">
            An active paid Talent subscription is required to manage
            testimonials and professional credentials on your public portfolio.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="p-4 md:p-6 lg:p-8">
      <header className="mb-8">
        <div className="flex items-center gap-3">
          <div className="h-8 w-1 rounded-full bg-blue-600" />
          <h1 className="text-2xl font-semibold text-white md:text-3xl">
            Testimonials &amp; Credentials
          </h1>
        </div>

        <p className="mt-3 text-sm leading-6 text-gray-400">
          Build professional credibility by collecting testimonials and
          displaying verified qualifications, awards, and achievements.
        </p>

        <button
          type="button"
          onClick={refresh}
          className={`${button} mt-5`}
        >
          <RefreshCw className="h-4 w-4" />
          Refresh
        </button>
      </header>

      {error && (
        <div
          role="alert"
          className="mb-5 flex items-start gap-3 rounded-lg border border-red-500/20 bg-red-500/5 p-4 text-sm text-red-300"
        >
          <AlertCircle className="h-5 w-5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div
          role="status"
          aria-live="polite"
          className="mb-5 flex items-start gap-3 rounded-lg border border-green-500/20 bg-green-500/5 p-4 text-sm text-green-300"
        >
          <CheckCircle2 className="h-5 w-5 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      <div className="mb-7 flex flex-wrap gap-2 border-b border-white/10 pb-4">
        <button
          type="button"
          onClick={() => setActiveTab("testimonials")}
          aria-pressed={activeTab === "testimonials"}
          className={`min-h-11 rounded-lg border px-4 py-2 text-sm transition-colors ${
            activeTab === "testimonials"
              ? "border-blue-500 bg-blue-500/10 text-blue-300"
              : "border-white/10 text-gray-400 hover:bg-white/5"
          }`}
        >
          Testimonials
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("credentials")}
          aria-pressed={activeTab === "credentials"}
          className={`min-h-11 rounded-lg border px-4 py-2 text-sm transition-colors ${
            activeTab === "credentials"
              ? "border-blue-500 bg-blue-500/10 text-blue-300"
              : "border-white/10 text-gray-400 hover:bg-white/5"
          }`}
        >
          Credentials &amp; Achievements
        </button>
      </div>

      {activeTab === "testimonials" && (
        <div className="space-y-6">
          <section className="rounded-xl border border-white/5 bg-[#1A1A1E] p-5 md:p-6">
            <div className="flex items-start gap-3">
              <Send className="mt-1 h-5 w-5 shrink-0 text-blue-400" />

              <div className="min-w-0 flex-1">
                <h2 className="font-semibold text-white">
                  Request a Testimonial
                </h2>

                <p className="mt-2 text-sm leading-6 text-gray-400">
                  Generate a shareable link and send it to a client,
                  employer, colleague, or collaborator. Submitted testimonials
                  remain private until you approve them.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={generateRequestLink}
              disabled={requestLoading}
              className={`${primaryButton} mt-5`}
            >
              {requestLoading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Plus className="h-4 w-4" />
              )}
              {requestLoading
                ? "Generating Link..."
                : "Generate Request Link"}
            </button>

            {requestUrl && (
              <div className="mt-5 rounded-lg border border-white/10 bg-[#0E0E10] p-4">
                <label
                  htmlFor="testimonial-request-link"
                  className="mb-2 block text-xs font-medium text-gray-400"
                >
                  Shareable testimonial link
                </label>

                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    id="testimonial-request-link"
                    type="url"
                    readOnly
                    value={requestUrl}
                    onFocus={event => event.target.select()}
                    className={inputClass}
                  />

                  <button
                    type="button"
                    onClick={copyRequestLink}
                    disabled={copying}
                    className={button}
                  >
                    {copying ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Copy className="h-4 w-4" />
                    )}
                    Copy Link
                  </button>

                  <a
                    href={requestUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={button}
                  >
                    <ExternalLink className="h-4 w-4" />
                    Open
                  </a>
                </div>

                {requestExpiresAt && (
                  <p className="mt-3 text-xs text-gray-500">
                    Expires: {formatDate(requestExpiresAt)}
                  </p>
                )}

                <p className="mt-2 text-xs leading-5 text-gray-500">
                  Each link can be used once. Generate a new link for another
                  person.
                </p>
              </div>
            )}
          </section>

          <section>
            <div className="mb-5 flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
              <div>
                <h2 className="text-lg font-semibold text-white">
                  Submitted Testimonials
                </h2>
                <p className="mt-1 text-sm text-gray-400">
                  {testimonialPagination.total || 0} testimonial
                  {testimonialPagination.total === 1 ? "" : "s"} in this filter.
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                {FILTERS.map(item => (
                  <button
                    key={item.value}
                    type="button"
                    onClick={() => {
                      setTestimonialFilter(item.value);
                      setTestimonialPage(1);
                    }}
                    aria-pressed={testimonialFilter === item.value}
                    className={`min-h-9 rounded-lg border px-3 py-2 text-xs transition-colors ${
                      testimonialFilter === item.value
                        ? "border-blue-500 bg-blue-500/10 text-blue-300"
                        : "border-white/10 text-gray-400 hover:bg-white/5"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-4">
              {testimonials.length === 0 ? (
                <div className="rounded-xl border border-white/5 bg-[#1A1A1E] px-5 py-14 text-center">
                  <Award className="mx-auto mb-4 h-9 w-9 text-gray-500" />

                  <h3 className="font-medium text-white">
                    No testimonials found
                  </h3>

                  <p className="mt-2 text-sm text-gray-400">
                    Generate a request link and share it with someone
                    you have worked with.
                  </p>
                </div>
              ) : (
                testimonials.map(testimonial => (
                  <article
                    key={testimonial._id}
                    className="rounded-xl border border-white/5 bg-[#1A1A1E] p-5 md:p-6"
                  >
                    <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="break-words font-semibold text-white">
                            {testimonial.authorName}
                          </h3>

                          <span
                            className={`rounded-full px-3 py-1 text-xs ${
                              testimonial.status === "approved"
                                ? "bg-green-500/10 text-green-300"
                                : testimonial.status === "rejected"
                                  ? "bg-red-500/10 text-red-300"
                                  : "bg-yellow-500/10 text-yellow-300"
                            }`}
                          >
                            {testimonial.status}
                          </span>
                        </div>

                        {(testimonial.authorRole ||
                          testimonial.authorCompany) && (
                          <p className="mt-1 break-words text-sm text-gray-400">
                            {[
                              testimonial.authorRole,
                              testimonial.authorCompany,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                        )}

                        <p className="mt-2 text-xs text-gray-500">
                          {relationshipLabel(testimonial.relationship)}
                          {testimonial.relationship === "other" &&
                          testimonial.relationshipOther
                            ? `: ${testimonial.relationshipOther}`
                            : ""}
                          {" · "}
                          {formatDate(testimonial.createdAt)}
                        </p>

                        {testimonial.authorEmail && (
                          <a
                            href={`mailto:${testimonial.authorEmail}`}
                            className="mt-2 inline-flex min-h-8 items-center break-all text-xs text-blue-400 hover:underline"
                          >
                            {testimonial.authorEmail}
                          </a>
                        )}
                      </div>

                      <div className="flex flex-wrap gap-2">
                        {testimonial.status !== "approved" && (
                          <button
                            type="button"
                            disabled={Boolean(actionId)}
                            onClick={() =>
                              updateTestimonial(testimonial, "approve")
                            }
                            className={button}
                          >
                            {actionId === `${testimonial._id}:approve` ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <Check className="h-4 w-4" />
                            )}
                            Approve
                          </button>
                        )}

                        {testimonial.status !== "rejected" && (
                          <button
                            type="button"
                            disabled={Boolean(actionId)}
                            onClick={() =>
                              updateTestimonial(testimonial, "reject")
                            }
                            className={button}
                          >
                            <X className="h-4 w-4" />
                            Reject
                          </button>
                        )}

                        <button
                          type="button"
                          disabled={Boolean(actionId)}
                          onClick={() =>
                            updateTestimonial(testimonial, "delete")
                          }
                          className={`${button} text-red-300 hover:bg-red-500/10`}
                        >
                          {actionId === `${testimonial._id}:delete` ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <Trash2 className="h-4 w-4" />
                          )}
                          Delete
                        </button>
                      </div>
                    </div>

                    <blockquote className="mt-5 whitespace-pre-wrap break-words rounded-lg border border-white/5 bg-[#202024] p-4 text-sm leading-7 text-gray-300">
                      “{testimonial.testimonial}”
                    </blockquote>
                  </article>
                ))
              )}
            </div>

            {testimonialPagination.totalPages > 1 && (
              <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  disabled={testimonialPage <= 1}
                  onClick={() => setTestimonialPage(value => value - 1)}
                  className={button}
                >
                  Previous
                </button>

                <p className="text-sm text-gray-400">
                  Page {testimonialPagination.page} of{" "}
                  {testimonialPagination.totalPages}
                </p>

                <button
                  type="button"
                  disabled={
                    testimonialPage >= testimonialPagination.totalPages
                  }
                  onClick={() => setTestimonialPage(value => value + 1)}
                  className={button}
                >
                  Next
                </button>
              </div>
            )}
          </section>
        </div>
      )}

      {activeTab === "credentials" && (
        <div className="space-y-7">
          <section className="rounded-xl border border-white/5 bg-[#1A1A1E] p-5 md:p-6">
            <div className="mb-6 flex items-center gap-3">
              <Award className="h-6 w-6 text-blue-400" />
              <div>
                <h2 className="font-semibold text-white">
                  {editingCredentialId
                    ? "Edit Credential"
                    : "Add Professional Credential"}
                </h2>

                <p className="mt-1 text-sm text-gray-400">
                  Add certifications, awards, and professional achievements.
                </p>
              </div>
            </div>

            <form onSubmit={saveCredential} className="space-y-5">
              <div>
                <label
                  htmlFor="credential-type"
                  className="mb-2 block text-sm font-medium text-gray-300"
                >
                  Credential Type
                </label>

                <select
                  id="credential-type"
                  required
                  value={credentialForm.type}
                  onChange={event =>
                    updateCredentialForm("type", event.target.value)
                  }
                  className={inputClass}
                >
                  <option value="certification">Certification</option>
                  <option value="award">Award</option>
                  <option value="achievement">Professional Achievement</option>
                </select>
              </div>

              <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                <div>
                  <label
                    htmlFor="credential-title"
                    className="mb-2 block text-sm font-medium text-gray-300"
                  >
                    Title
                  </label>

                  <input
                    id="credential-title"
                    required
                    minLength={2}
                    maxLength={150}
                    value={credentialForm.title}
                    onChange={event =>
                      updateCredentialForm("title", event.target.value)
                    }
                    placeholder="e.g. AWS Certified Developer"
                    className={inputClass}
                  />
                </div>

                <div>
                  <label
                    htmlFor="credential-organization"
                    className="mb-2 block text-sm font-medium text-gray-300"
                  >
                    Issuing Organization
                  </label>

                  <input
                    id="credential-organization"
                    required
                    minLength={2}
                    maxLength={150}
                    value={credentialForm.issuingOrganization}
                    onChange={event =>
                      updateCredentialForm(
                        "issuingOrganization",
                        event.target.value
                      )
                    }
                    placeholder="e.g. Amazon Web Services"
                    className={inputClass}
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="credential-description"
                  className="mb-2 block text-sm font-medium text-gray-300"
                >
                  Description
                </label>

                <textarea
                  id="credential-description"
                  rows={4}
                  maxLength={1500}
                  value={credentialForm.description}
                  onChange={event =>
                    updateCredentialForm("description", event.target.value)
                  }
                  placeholder="Briefly describe this credential..."
                  className={`${inputClass} resize-y`}
                />

                <p className="mt-1 text-right text-xs text-gray-500">
                  {credentialForm.description.length}/1500
                </p>
              </div>

              <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                <div>
                  <label
                    htmlFor="credential-issue-date"
                    className="mb-2 block text-sm font-medium text-gray-300"
                  >
                    Issue Date
                  </label>

                  <input
                    id="credential-issue-date"
                    type="date"
                    value={credentialForm.issueDate}
                    onChange={event =>
                      updateCredentialForm("issueDate", event.target.value)
                    }
                    className={inputClass}
                  />
                </div>

                <div>
                  <label
                    htmlFor="credential-expiry-date"
                    className="mb-2 block text-sm font-medium text-gray-300"
                  >
                    Expiry Date
                  </label>

                  <input
                    id="credential-expiry-date"
                    type="date"
                    value={credentialForm.expiryDate}
                    onChange={event =>
                      updateCredentialForm("expiryDate", event.target.value)
                    }
                    className={inputClass}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                <div>
                  <label
                    htmlFor="credential-id"
                    className="mb-2 block text-sm font-medium text-gray-300"
                  >
                    Credential ID
                  </label>

                  <input
                    id="credential-id"
                    maxLength={150}
                    value={credentialForm.credentialId}
                    onChange={event =>
                      updateCredentialForm("credentialId", event.target.value)
                    }
                    placeholder="Optional credential reference"
                    className={inputClass}
                  />
                </div>

                <div>
                  <label
                    htmlFor="credential-verification-url"
                    className="mb-2 block text-sm font-medium text-gray-300"
                  >
                    Verification URL
                  </label>

                  <input
                    id="credential-verification-url"
                    type="url"
                    maxLength={2048}
                    value={credentialForm.verificationUrl}
                    onChange={event =>
                      updateCredentialForm(
                        "verificationUrl",
                        event.target.value
                      )
                    }
                    placeholder="https://example.com/verify"
                    className={inputClass}
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="credential-status"
                  className="mb-2 block text-sm font-medium text-gray-300"
                >
                  Publication Status
                </label>

                <select
                  id="credential-status"
                  value={credentialForm.status}
                  onChange={event =>
                    updateCredentialForm("status", event.target.value)
                  }
                  className={inputClass}
                >
                  <option value="draft">Save as Draft</option>
                  <option value="published">Publish on Portfolio</option>
                </select>

                <p className="mt-2 text-xs leading-5 text-gray-500">
                  Published credentials appear on your main portfolio and
                  all published targeted portfolio versions.
                </p>
              </div>

              <div className="flex flex-wrap gap-3">
                <button
                  type="submit"
                  disabled={credentialSaving}
                  className={primaryButton}
                >
                  {credentialSaving ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Check className="h-4 w-4" />
                  )}
                  {credentialSaving
                    ? "Saving..."
                    : editingCredentialId
                      ? "Save Changes"
                      : "Add Credential"}
                </button>

                {editingCredentialId && (
                  <button
                    type="button"
                    onClick={cancelCredentialEdit}
                    disabled={credentialSaving}
                    className={button}
                  >
                    Cancel
                  </button>
                )}
              </div>
            </form>
          </section>

          <section>
            <div className="mb-5 flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
              <div>
                <h2 className="text-lg font-semibold text-white">
                  Your Credentials
                </h2>
                <p className="mt-1 text-sm text-gray-400">
                  Manage the credentials saved to your portfolio.
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                {CREDENTIAL_FILTERS.map(item => (
                  <button
                    key={item.value}
                    type="button"
                    onClick={() => setCredentialFilter(item.value)}
                    aria-pressed={credentialFilter === item.value}
                    className={`min-h-9 rounded-lg border px-3 py-2 text-xs transition-colors ${
                      credentialFilter === item.value
                        ? "border-blue-500 bg-blue-500/10 text-blue-300"
                        : "border-white/10 text-gray-400 hover:bg-white/5"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {credentials.length === 0 ? (
              <div className="rounded-xl border border-white/5 bg-[#1A1A1E] px-5 py-14 text-center">
                <Award className="mx-auto mb-4 h-9 w-9 text-gray-500" />

                <h3 className="font-medium text-white">
                  No credentials found
                </h3>

                <p className="mt-2 text-sm text-gray-400">
                  Add your certifications, awards, or professional achievements.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                {credentials.map(credential => (
                  <article
                    key={credential._id}
                    className="min-w-0 rounded-xl border border-white/5 bg-[#1A1A1E] p-5"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <span className="inline-flex rounded-full bg-blue-500/10 px-3 py-1 text-xs text-blue-300">
                          {credentialTypeLabel(credential.type)}
                        </span>

                        <h3 className="mt-3 break-words font-semibold text-white">
                          {credential.title}
                        </h3>

                        <p className="mt-1 break-words text-sm text-blue-400">
                          {credential.issuingOrganization}
                        </p>
                      </div>

                      <span
                        className={`shrink-0 rounded-full px-3 py-1 text-xs ${
                          credential.status === "published"
                            ? "bg-green-500/10 text-green-300"
                            : "bg-yellow-500/10 text-yellow-300"
                        }`}
                      >
                        {credential.status}
                      </span>
                    </div>

                    {credential.description && (
                      <p className="mt-4 whitespace-pre-line break-words text-sm leading-6 text-gray-400">
                        {credential.description}
                      </p>
                    )}

                    <div className="mt-4 space-y-1 text-xs text-gray-500">
                      {credential.issueDate && (
                        <p>
                          Issued: {formatDate(credential.issueDate)}
                        </p>
                      )}

                      {credential.expiryDate && (
                        <p>
                          Expires: {formatDate(credential.expiryDate)}
                        </p>
                      )}

                      {credential.credentialId && (
                        <p className="break-all">
                          Credential ID: {credential.credentialId}
                        </p>
                      )}

                      {credential.verificationUrl && (
                        <a
                          href={credential.verificationUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex min-h-8 items-center gap-1 text-blue-400 hover:underline"
                        >
                          Verification page
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      )}
                    </div>

                    <div className="mt-5 flex flex-wrap gap-2 border-t border-white/10 pt-4">
                      <button
                        type="button"
                        disabled={Boolean(actionId)}
                        onClick={() => editCredential(credential)}
                        className={button}
                      >
                        <Edit3 className="h-4 w-4" />
                        Edit
                      </button>

                      <button
                        type="button"
                        disabled={Boolean(actionId)}
                        onClick={() => deleteCredential(credential)}
                        className={`${button} text-red-300 hover:bg-red-500/10`}
                      >
                        {actionId === credential._id ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Trash2 className="h-4 w-4" />
                        )}
                        Delete
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
};

export default TalentPortfolioCredibility;