import { useState } from "react";
import { useParams } from "react-router-dom";
import axios from "axios";
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Send,
} from "lucide-react";

import { API_BASE_URL } from "../utils/api";

const inputClass =
  "min-h-11 w-full rounded-lg border border-white/10 bg-[#0E0E10] px-4 py-3 text-sm text-white placeholder-gray-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-500";

const INITIAL_FORM = {
  authorName: "",
  authorRole: "",
  authorCompany: "",
  authorEmail: "",
  relationship: "",
  relationshipOther: "",
  testimonial: "",
  website: "",
};

const PublicTalentTestimonialRequest = () => {
  const { username, token } = useParams();

  const [form, setForm] = useState(INITIAL_FORM);
  const [sending, setSending] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState("");

  const validRequestPath =
    typeof username === "string" &&
    username.length > 0 &&
    username.length <= 160 &&
    typeof token === "string" &&
    /^[A-Za-z0-9_-]{43}$/.test(token);

  const updateField = (field, value) => {
    setForm(previous => ({
      ...previous,
      [field]: value,
    }));

    setError("");
  };

  const submitTestimonial = async event => {
    event.preventDefault();

    if (sending || !validRequestPath) return;

    if (
      form.authorName.trim().length < 2 ||
      form.testimonial.trim().length < 20 ||
      (form.relationship === "other" &&
        form.relationshipOther.trim().length < 2)
    ) {
      setError("Please complete all required fields correctly.");
      return;
    }

    setSending(true);
    setError("");

    try {
      const { data } = await axios.post(
        `${API_BASE_URL}/api/talents/public/${encodeURIComponent(username)}/testimonials/${encodeURIComponent(token)}`,
        {
          authorName: form.authorName,
          authorRole: form.authorRole,
          authorCompany: form.authorCompany,
          authorEmail: form.authorEmail,
          relationship: form.relationship,
          relationshipOther: form.relationship === "other"
            ? form.relationshipOther
            : "",
          testimonial: form.testimonial,
          website: form.website,
        },
        {
          timeout: 20000,
          withCredentials: false,
          headers: {
            "Content-Type": "application/json",
          },
        }
      );

      if (data?.success !== true) {
        throw new Error(
          "Your testimonial submission could not be confirmed."
        );
      }

      setForm(INITIAL_FORM);
      setSuccess(true);
    } catch (err) {
      const status = err.response?.status;

      setError(
        status === 404
          ? "This testimonial request link is invalid, expired, or has already been used. Please contact the person who shared it with you for a new link."
          : status === 429
            ? "Too many submission attempts. Please try again later."
            : err.response?.data?.message ||
              "We couldn't submit your testimonial. Please check your details and try again."
      );
    } finally {
      setSending(false);
    }
  };

  if (!validRequestPath) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#0E0E10] px-4 py-12 text-white">
        <section className="w-full max-w-lg rounded-2xl border border-white/10 bg-[#1A1A1E] p-6 text-center md:p-8">
          <AlertCircle className="mx-auto mb-4 h-10 w-10 text-red-400" />

          <h1 className="text-xl font-semibold">
            Invalid Testimonial Link
          </h1>

          <p className="mt-3 text-sm leading-6 text-gray-400">
            This testimonial request link is not valid. Please contact
            the person who shared it with you.
          </p>
        </section>
      </main>
    );
  }

  if (success) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#0E0E10] px-4 py-12 text-white">
        <section className="w-full max-w-lg rounded-2xl border border-white/10 bg-[#1A1A1E] p-6 text-center md:p-8">
          <CheckCircle2 className="mx-auto mb-5 h-12 w-12 text-green-400" />

          <h1 className="text-2xl font-semibold">
            Thank You!
          </h1>

          <p className="mt-4 text-sm leading-7 text-gray-400">
            Your testimonial has been submitted successfully.
            It will be reviewed by the recipient before it appears
            on their public portfolio.
          </p>
        </section>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#0E0E10] px-4 py-10 text-white md:py-16">
      <div className="mx-auto max-w-2xl">
        <header className="mb-8 text-center">
          <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl border border-blue-500/20 bg-blue-500/10">
            <Send className="h-7 w-7 text-blue-400" />
          </div>

          <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-blue-400">
            Professional Recommendation
          </p>

          <h1 className="text-2xl font-semibold md:text-3xl">
            Share Your Experience
          </h1>

          <p className="mx-auto mt-3 max-w-xl text-sm leading-7 text-gray-400">
            You've been invited to provide a professional testimonial.
            Your feedback can help others understand what it is like
            to work with this professional.
          </p>
        </header>

        <section className="rounded-2xl border border-white/10 bg-[#1A1A1E] p-5 md:p-8">
          {error && (
            <div
              role="alert"
              className="mb-6 flex items-start gap-3 rounded-lg border border-red-500/20 bg-red-500/5 p-4 text-sm text-red-300"
            >
              <AlertCircle className="h-5 w-5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <form
            onSubmit={submitTestimonial}
            className="space-y-5"
          >
            {/* Honeypot field for basic automated spam filtering. */}
            <div
              className="absolute -left-[10000px] h-px w-px overflow-hidden"
              aria-hidden="true"
            >
              <label htmlFor="testimonial-website">
                Website
              </label>

              <input
                id="testimonial-website"
                type="text"
                name="website"
                tabIndex={-1}
                autoComplete="off"
                value={form.website}
                onChange={event =>
                  updateField("website", event.target.value)
                }
              />
            </div>

            <div>
              <label
                htmlFor="testimonial-author-name"
                className="mb-2 block text-sm font-medium text-gray-300"
              >
                Your Name *
              </label>

              <input
                id="testimonial-author-name"
                type="text"
                autoComplete="name"
                required
                minLength={2}
                maxLength={100}
                value={form.authorName}
                onChange={event =>
                  updateField("authorName", event.target.value)
                }
                placeholder="Enter your full name"
                className={inputClass}
              />
            </div>

            <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
              <div>
                <label
                  htmlFor="testimonial-author-role"
                  className="mb-2 block text-sm font-medium text-gray-300"
                >
                  Your Professional Role
                </label>

                <input
                  id="testimonial-author-role"
                  type="text"
                  maxLength={100}
                  value={form.authorRole}
                  onChange={event =>
                    updateField("authorRole", event.target.value)
                  }
                  placeholder="e.g. Project Manager"
                  className={inputClass}
                />
              </div>

              <div>
                <label
                  htmlFor="testimonial-author-company"
                  className="mb-2 block text-sm font-medium text-gray-300"
                >
                  Organization
                </label>

                <input
                  id="testimonial-author-company"
                  type="text"
                  maxLength={120}
                  value={form.authorCompany}
                  onChange={event =>
                    updateField("authorCompany", event.target.value)
                  }
                  placeholder="Company or organization"
                  className={inputClass}
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="testimonial-author-email"
                className="mb-2 block text-sm font-medium text-gray-300"
              >
                Email Address *
              </label>

              <input
                id="testimonial-author-email"
                type="email"
                autoComplete="email"
                required
                maxLength={254}
                value={form.authorEmail}
                onChange={event =>
                  updateField("authorEmail", event.target.value)
                }
                placeholder="you@example.com"
                className={inputClass}
              />

              <p className="mt-2 text-xs text-gray-500">
                Your email is collected for submission records and
                will not be displayed on the public portfolio.
              </p>
            </div>

            <div>
              <label
                htmlFor="testimonial-relationship"
                className="mb-2 block text-sm font-medium text-gray-300"
              >
                Your Professional Relationship *
              </label>

              <select
                id="testimonial-relationship"
                required
                value={form.relationship}
                onChange={event =>
                  updateField("relationship", event.target.value)
                }
                className={inputClass}
              >
                <option value="" disabled>
                  Select your relationship
                </option>
                <option value="client">Client</option>
                <option value="employer">Employer</option>
                <option value="collaborator">Collaborator</option>
                <option value="manager">Manager</option>
                <option value="colleague">Colleague</option>
                <option value="other">Other</option>
              </select>
            </div>

            {form.relationship === "other" && (
              <div>
                <label
                  htmlFor="testimonial-relationship-other"
                  className="mb-2 block text-sm font-medium text-gray-300"
                >
                  Please describe your relationship *
                </label>

                <input
                  id="testimonial-relationship-other"
                  type="text"
                  required
                  minLength={2}
                  maxLength={100}
                  value={form.relationshipOther}
                  onChange={event =>
                    updateField("relationshipOther", event.target.value)
                  }
                  placeholder="Describe your professional relationship"
                  className={inputClass}
                />
              </div>
            )}

            <div>
              <label
                htmlFor="testimonial-content"
                className="mb-2 block text-sm font-medium text-gray-300"
              >
                Your Testimonial *
              </label>

              <textarea
                id="testimonial-content"
                required
                minLength={20}
                maxLength={2000}
                rows={7}
                value={form.testimonial}
                onChange={event =>
                  updateField("testimonial", event.target.value)
                }
                placeholder="Describe your experience working with this professional..."
                className={`${inputClass} resize-y`}
              />

              <p className="mt-2 text-right text-xs text-gray-500">
                {form.testimonial.length}/2000 characters
                (minimum 20)
              </p>
            </div>

            <div className="border-t border-white/10 pt-5">
              <p className="mb-4 text-xs leading-5 text-gray-500">
                By submitting, you confirm that this testimonial
                reflects your genuine professional experience.
                The recipient must approve it before it appears
                on their public portfolio.
              </p>

              <button
                type="submit"
                disabled={sending}
                className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {sending ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Submitting...
                  </>
                ) : (
                  <>
                    <Send className="h-4 w-4" />
                    Submit Testimonial
                  </>
                )}
              </button>
            </div>
          </form>
        </section>

        <p className="mt-6 text-center text-xs text-gray-500">
          Powered by QNDUIT
        </p>
      </div>
    </main>
  );
};

export default PublicTalentTestimonialRequest;