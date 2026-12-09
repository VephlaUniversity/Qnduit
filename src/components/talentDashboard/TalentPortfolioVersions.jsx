
import React, {
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import axios from "axios";

import { useAuth } from "../hooks/useAuth";
import { useToast } from "../hooks/useToast";
import { browserSessions } from "../utils/requestSafety";
import { API_BASE_URL } from "../utils/api";
import PortfolioUnlistedLink from "./portfolio/PortfolioUnlistedLink";
import { friendlyError } from "../utils/userMessage";

import {
  ArrowDown,
  ArrowUp,
  Copy,
  ExternalLink,
  Globe,
  Loader2,
  Plus,
  Save,
  Trash2,
  X,
  BriefcaseBusiness
} from "lucide-react";

const emptyForm = () => ({
  title: "",
  slug: "",
  targetRole: "",
  introduction: "",
  selectedProjects: [],
  selectedSkills: [],
  selectedExperience: [],
  selectedEducation: [],
});

const referenceKey = item =>
  JSON.stringify([
    item.source,
    item.identityType,
    item.projectId,
  ]);

const limits = {
  selectedProjects: 20,
  selectedSkills: 60,
  selectedExperience: 50,
  selectedEducation: 50,
};

const inputClass =
  "w-full rounded-lg border border-white/10 bg-[#0E0E10] px-3 py-2.5 text-sm text-white outline-none focus:border-blue-500";

const actionClass =
  "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-sm text-gray-200 transition hover:bg-white/5 disabled:cursor-not-allowed disabled:opacity-40";

function SelectionGroup({
  title,
  description,
  items,
  selected,
  onToggle,
}) {
  const selectedKeys = new Set(selected.map(referenceKey));

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-semibold text-white">{title}</h3>
          {description && (
            <p className="mt-1 text-xs text-gray-400">
              {description}
            </p>
          )}
        </div>

        <span className="text-xs text-gray-400">
          {selected.length}/{limits[
            title === "Projects" ? "selectedProjects" :
            title === "Skills" ? "selectedSkills" :
            title === "Experience" ? "selectedExperience" :
            "selectedEducation"
          ]} selected
        </span>
      </div>

      {items.length === 0 ? (
        <p className="rounded-lg border border-dashed border-white/15 p-4 text-sm text-gray-500">
          No saved {title.toLowerCase()} are available yet.
        </p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {items.map(item => {
            const key = referenceKey(item);
            const checked = selectedKeys.has(key);

            const label = item.title ||
              item.company ||
              item.academy ||
              "Untitled";

            const detail =
              item.source === "talent"
                ? "Talent portfolio"
                : item.source === "resume"
                  ? "Resume"
                  : item.source === "resumeSkill"
                    ? "Resume skill"
                    : item.source === "talentTag"
                      ? "Profile skill"
                      : item.source === "experience"
                        ? "Experience"
                        : "";

            const secondary =
              item.source === "resumeSkill" || item.source === "talentTag"
                ? item.percent !== null && item.percent !== undefined
                  ? `${item.percent}% proficiency`
                  : "Skill"
                : item.source === "resume"
                  ? item.academy || item.company || item.startDate
                  : item.company || item.academy || item.startDate;

            return (
              <label
                key={key}
                className={`flex min-w-0 cursor-pointer gap-3 rounded-lg border p-3 transition ${
                  checked
                    ? "border-blue-500 bg-blue-500/10"
                    : "border-white/10 bg-[#0E0E10] hover:border-white/25"
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => onToggle(item)}
                  className="mt-1 h-4 w-4 shrink-0 accent-blue-500"
                />

                {item.imageUrl ? (
                  <img
                    src={item.imageUrl}
                    alt=""
                    loading="lazy"
                    className="h-14 w-16 shrink-0 rounded object-cover"
                  />
                ) : null}

                <span className="min-w-0">
                  <span className="block break-words text-sm font-medium text-white">
                    {label}
                    {item.company && item.title
                      ? ` · ${item.company}`
                      : item.academy && item.title
                        ? ` · ${item.academy}`
                        : ""}
                  </span>

                  {secondary && (
                    <span className="mt-1 block text-xs text-gray-400">
                      {secondary}
                    </span>
                  )}

                  {detail && (
                    <span className="mt-1 block text-xs text-gray-500">
                      {detail}
                    </span>
                  )}

                  {item.description && (
                    <span className="mt-1 line-clamp-2 block text-xs text-gray-500">
                      {item.description}
                    </span>
                  )}
                </span>
              </label>
            );
          })}
        </div>
      )}
    </section>
  );
}

function SelectedProjects({
  selected,
  items,
  onRemove,
  onMove,
}) {
  return (
    <section className="space-y-3">
      <div>
        <h3 className="font-semibold text-white">Project display order</h3>
        <p className="mt-1 text-xs text-gray-400">
          Use the arrows to control the order in which projects appear publicly.
        </p>
      </div>

      {selected.length === 0 ? (
        <p className="rounded-lg border border-dashed border-white/15 p-4 text-sm text-gray-500">
          No projects selected.
        </p>
      ) : (
        <div className="space-y-2">
          {selected.map((reference, index) => {
            const item = items.find(
              project => referenceKey(project) === referenceKey(reference)
            );

            return (
              <div
                key={referenceKey(reference)}
                className="flex min-w-0 flex-wrap items-center gap-3 rounded-lg border border-white/10 bg-[#0E0E10] p-3"
              >
                <span className="w-6 text-sm text-gray-500">
                  {index + 1}.
                </span>

                {item?.imageUrl && (
                  <img
                    src={item.imageUrl}
                    alt=""
                    className="h-10 w-14 rounded object-cover"
                  />
                )}

                <span className="min-w-0 flex-1 break-words text-sm text-white">
                  {item?.title || "Unavailable project"}
                </span>

                <button
                  type="button"
                  className={actionClass}
                  disabled={index === 0}
                  onClick={() => onMove(index, -1)}
                  aria-label="Move project up"
                >
                  <ArrowUp className="h-4 w-4" />
                </button>

                <button
                  type="button"
                  className={actionClass}
                  disabled={index === selected.length - 1}
                  onClick={() => onMove(index, 1)}
                  aria-label="Move project down"
                >
                  <ArrowDown className="h-4 w-4" />
                </button>

                <button
                  type="button"
                  className={actionClass}
                  onClick={() => onRemove(index)}
                >
                  <X className="h-4 w-4" />
                  Remove
                </button>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

export default function TalentPortfolioVersions() {
  const { user } = useAuth();
  const { toast } = useToast();

  const actor = user?.userType === "talent"
    ? `talent:${user.id || user._id}`
    : null;

  const token = browserSessions().find(
    owner => owner.actor === actor
  )?.token;

  const ownerKey = actor && token ? `${actor}:${token}` : null;

  const [versions, setVersions] = useState([]);
  const [catalog, setCatalog] = useState({
    projects: [],
    skills: [],
    experience: [],
    education: [],
  });

  const [mainSelectedProjects, setMainSelectedProjects] = useState([]);
  const [mainConfigured, setMainConfigured] = useState(false);

  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState(null);
  const [editorOpen, setEditorOpen] = useState(false);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [mainSaving, setMainSaving] = useState(false);
  const [actionId, setActionId] = useState(null);

  const [error, setError] = useState("");
  const [accessDenied, setAccessDenied] = useState(false);
  const [unavailable, setUnavailable] = useState({
    projects: 0,
    skills: 0,
    experience: 0,
    education: 0,
  });
  const [mainPortfolioOpen, setMainPortfolioOpen] = useState(false);

  const options = useMemo(
    () => ({
      headers: { Authorization: `Bearer ${token}` },
    }),
    [token]
  );

  const currentOwner = useCallback(
    () => Boolean(
      ownerKey &&
      browserSessions().some(
        owner => owner.actor === actor && owner.token === token
      )
    ),
    [ownerKey, actor, token]
  );

  const loadData = useCallback(async signal => {
    if (!ownerKey || !currentOwner()) {
      setError("Sign in with your Talent account to manage portfolio versions.");
      setLoading(false);
      return;
    }

    setLoading(true);
    setError("");
    setAccessDenied(false);

    try {
      const requestOptions = { ...options, signal };

      const [
        versionsResponse,
        projectsResponse,
        displayResponse,
      ] = await Promise.all([
        axios.get(
          `${API_BASE_URL}/api/talents/portfolio-versions`,
          requestOptions
        ),
        axios.get(
          `${API_BASE_URL}/api/talents/portfolio-versions/projects`,
          requestOptions
        ),
        axios.get(
          `${API_BASE_URL}/api/talents/portfolio-display`,
          requestOptions
        ),
      ]);

      if (signal?.aborted || !currentOwner()) return;

      setVersions(versionsResponse.data?.versions || []);

      const projectData = projectsResponse.data || {};

      setCatalog({
        projects: projectData.projects || [],
        skills: projectData.skills || [],
        experience: projectData.experience || [],
        education: projectData.education || [],
      });

      setUnavailable(projectData.unavailable || {
        projects: projectData.unavailableProjects || 0,
        skills: 0,
        experience: 0,
        education: 0,
      });

      setMainSelectedProjects(
        displayResponse.data?.selectedProjects || []
      );

      setMainConfigured(
        displayResponse.data?.configured === true
      );
    } catch (requestError) {
      if (signal?.aborted) return;

      if (
        requestError.response?.status === 403 &&
        requestError.response?.data?.code === "PAID_SUBSCRIPTION_REQUIRED"
      ) {
        setAccessDenied(true);
        setError(
          "An active paid Talent subscription is required for portfolio selections and targeted versions."
        );
      } else {
        setError(
          friendlyError(
            requestError,
            "We couldn't load your portfolio settings. Please try again."
          )
        );
      }
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [ownerKey, currentOwner, options]);

  useEffect(() => {
    const controller = new AbortController();
    loadData(controller.signal);
    return () => controller.abort();
  }, [loadData]);

  const closeEditor = () => {
    setEditorOpen(false);
    setEditingId(null);
    setForm(emptyForm());
  };

  const startCreate = () => {
    setEditingId(null);
    setForm(emptyForm());
    setEditorOpen(true);
    setError("");
  };

  const startEdit = version => {
    setEditingId(version.id);
    setForm({
      title: version.title || "",
      slug: version.slug || "",
      targetRole: version.targetRole || "",
      introduction: version.introduction || "",
      selectedProjects: version.selectedProjects || [],
      selectedSkills: version.selectedSkills || [],
      selectedExperience: version.selectedExperience || [],
      selectedEducation: version.selectedEducation || [],
    });
    setEditorOpen(true);
    setError("");
  };

  const toggleMainProject = project => {
    const key = referenceKey(project);

    setMainSelectedProjects(previous => {
      const exists = previous.some(
        item => referenceKey(item) === key
      );

      if (exists) {
        return previous.filter(
          item => referenceKey(item) !== key
        );
      }

      if (previous.length >= 20) {
        toast({
          title: "Project limit reached",
          description: "The main portfolio can display up to 20 selected projects.",
          variant: "destructive",
        });
        return previous;
      }

      return [
        ...previous,
        {
          source: project.source,
          identityType: project.identityType,
          projectId: project.projectId,
        },
      ];
    });
  };

  const moveMainProject = (index, direction) => {
    setMainSelectedProjects(previous => {
      const target = index + direction;

      if (target < 0 || target >= previous.length) return previous;

      const next = [...previous];

      [next[index], next[target]] = [next[target], next[index]];

      return next;
    });
  };

  const saveMainSelection = async () => {
    if (!currentOwner() || mainSaving) return;

    setMainSaving(true);
    setError("");

    try {
      await axios.put(
        `${API_BASE_URL}/api/talents/portfolio-display`,
        { selectedProjects: mainSelectedProjects },
        options
      );

      if (!currentOwner()) return;

      setMainConfigured(true);

      toast({
        title: "Main portfolio updated",
        description: "Your selected projects will appear on your main public profile.",
      });
    } catch (requestError) {
      const message = friendlyError(
        requestError,
        "Unable to save the main portfolio selection."
      );

      setError(message);

      toast({
        title: "Unable to save",
        description: message,
        variant: "destructive",
      });
    } finally {
      setMainSaving(false);
    }
  };

  const updateField = (field, value) => {
    setForm(previous => ({ ...previous, [field]: value }));
  };

  const toggleVersionSelection = (field, item) => {
    const key = referenceKey(item);

    setForm(previous => {
      const current = previous[field] || [];

      const exists = current.some(
        selected => referenceKey(selected) === key
      );

      if (exists) {
        return {
          ...previous,
          [field]: current.filter(
            selected => referenceKey(selected) !== key
          ),
        };
      }

      if (current.length >= limits[field]) {
        toast({
          title: "Selection limit reached",
          description: `You can select up to ${limits[field]} records in this section.`,
          variant: "destructive",
        });
        return previous;
      }

      return {
        ...previous,
        [field]: [
          ...current,
          {
            source: item.source,
            identityType: item.identityType,
            projectId: item.projectId,
          },
        ],
      };
    });
  };

  const moveVersionProject = (index, direction) => {
    setForm(previous => {
      const target = index + direction;

      if (
        target < 0 ||
        target >= previous.selectedProjects.length
      ) {
        return previous;
      }

      const selectedProjects = [...previous.selectedProjects];

      [
        selectedProjects[index],
        selectedProjects[target],
      ] = [
        selectedProjects[target],
        selectedProjects[index],
      ];

      return { ...previous, selectedProjects };
    });
  };

  const removeVersionProject = index => {
    updateField(
      "selectedProjects",
      form.selectedProjects.filter((_, i) => i !== index)
    );
  };

  const saveVersion = async event => {
    event.preventDefault();

    if (!currentOwner() || saving) return;

    const payload = {
      title: form.title.trim(),
      targetRole: form.targetRole.trim(),
      introduction: form.introduction.trim(),
      selectedProjects: form.selectedProjects,
      selectedSkills: form.selectedSkills,
      selectedExperience: form.selectedExperience,
      selectedEducation: form.selectedEducation,
    };

    if (payload.title.length < 2) {
      setError("Enter a portfolio version title.");
      return;
    }

    const slug = form.slug.trim().toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");

    if (slug) payload.slug = slug;

    setSaving(true);
    setError("");

    try {
      const response = editingId
        ? await axios.patch(
            `${API_BASE_URL}/api/talents/portfolio-versions/${editingId}`,
            payload,
            options
          )
        : await axios.post(
            `${API_BASE_URL}/api/talents/portfolio-versions`,
            payload,
            options
          );

      if (!currentOwner()) return;

      const saved = response.data.version;

      setVersions(previous => {
        const exists = previous.some(row => row.id === saved.id);

        return exists
          ? previous.map(row => row.id === saved.id ? saved : row)
          : [saved, ...previous];
      });

      closeEditor();

      toast({
        title: "Saved",
        description: editingId
          ? "Your targeted portfolio has been updated."
          : "Your targeted portfolio has been created as a draft.",
      });
    } catch (requestError) {
      const message = friendlyError(
        requestError,
        "Unable to save this portfolio version."
      );

      setError(message);

      toast({
        title: "Unable to save",
        description: message,
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };

  const runVersionAction = async (version, action) => {
    if (!currentOwner() || actionId) return;

    setActionId(version.id);
    setError("");

    try {
      if (action === "delete") {
        await axios.delete(
          `${API_BASE_URL}/api/talents/portfolio-versions/${version.id}`,
          options
        );

        setVersions(previous =>
          previous.filter(row => row.id !== version.id)
        );

        if (editingId === version.id) closeEditor();
      } else {
        const response = await axios.post(
          `${API_BASE_URL}/api/talents/portfolio-versions/${version.id}/${action}`,
          {},
          options
        );

        setVersions(previous =>
          previous.map(row =>
            row.id === version.id ? response.data.version : row
          )
        );
      }

      toast({
        title: "Updated",
        description: action === "publish"
          ? "Your targeted portfolio is now published."
          : action === "unpublish"
            ? "Your targeted portfolio is now a draft."
            : "Your portfolio version has been deleted.",
      });
    } catch (requestError) {
      const message = friendlyError(
        requestError,
        "We couldn't complete that action."
      );

      setError(message);

      toast({
        title: "Action failed",
        description: message,
        variant: "destructive",
      });
    } finally {
      setActionId(null);
    }
  };

  const copyLink = async version => {
    if (!version.sharePath) return;

    try {
      await navigator.clipboard.writeText(
        `${window.location.origin}${version.sharePath}`
      );

      toast({
        title: "Link copied",
        description: "Your targeted portfolio link is ready to share.",
      });
    } catch {
      toast({
        title: "Unable to copy link",
        description: "Open the portfolio and copy its URL from the browser.",
        variant: "destructive",
      });
    }
  };

  if (loading) {
    return (
        <div className="min-h-screen bg-[#0E0E10] p-4 md:p-8">
        <div className="mx-auto max-w-6xl space-y-8">
            <header>
                <div className="flex items-center gap-3">
                <div className="h-8 w-1 rounded-full bg-blue-600" />
                <h1 className="text-2xl font-semibold text-white md:text-3xl">
                    Portfolio Selections &amp; Targeted Versions
                </h1>
                </div>

                <p className="mt-2 max-w-3xl text-sm leading-6 text-gray-400">
                Choose what appears on your main portfolio, then create separate
                versions for different roles using the same saved content.
                </p>
            </header>

            <div
            role="status"
            className="flex min-h-64 items-center justify-center gap-3 text-gray-400"
            >
            <Loader2 className="h-5 w-5 animate-spin" />
            Loading portfolio settings...
            </div>
        </div>
        </div>
    );
 }

  if (accessDenied) {
    return (
      <div className="min-h-screen bg-[#0E0E10] p-4 md:p-8">
        <div className="mx-auto max-w-4xl space-y-4 rounded-xl border border-white/10 bg-[#1A1A1E] p-6">
          <h1 className="text-2xl font-semibold text-white">
            Portfolio Selections &amp; Targeted Versions
          </h1>
          <p className="text-sm leading-6 text-gray-300">{error}</p>
          <a
            href="/talent-dashboard/my-plan"
            className="inline-flex min-h-11 items-center rounded-lg bg-blue-600 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-500"
          >
            View subscription
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0E0E10] p-4 md:p-8">
      <div className="mx-auto max-w-6xl space-y-8">

        <header>
            <div className="flex items-center gap-3">
            <div className="h-8 w-1 rounded-full bg-blue-600" />
            <h1 className="text-2xl font-semibold text-white md:text-3xl">
                Portfolio Selections &amp; Targeted Versions
            </h1>
            </div>

            <p className="mt-2 max-w-3xl text-sm leading-6 text-gray-400">
            Choose what appears on your main portfolio, then create separate
            versions for different roles using the same saved content.
            </p>
        </header>

        {error && (
          <p
            role="alert"
            className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300"
          >
            {error}
          </p>
        )}

        {/* MAIN PORTFOLIO SELECTION */}

        <section className="rounded-xl border border-white/10 bg-[#1A1A1E] p-5 md:p-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                <div className="flex items-center gap-2">
                    <BriefcaseBusiness className="h-5 w-5 text-blue-400" />
                    <h2 className="text-xl font-semibold text-white">
                    Main Portfolio
                    </h2>
                </div>

                <p className="mt-2 text-sm leading-6 text-gray-400">
                    Select the projects displayed on your original public profile.
                    These projects remain independent from your targeted versions.
                </p>
                </div>

                <button
                type="button"
                onClick={() => setMainPortfolioOpen(previous => !previous)}
                aria-expanded={mainPortfolioOpen}
                className={actionClass}
                >
                {mainPortfolioOpen ? "Close main portfolio editor" : "Edit main portfolio"}
                </button>
            </div>

            {mainPortfolioOpen && (
                <div className="mt-6 space-y-5 border-t border-white/10 pt-5">
                {!mainConfigured && (
                    <p className="text-xs text-blue-300">
                    Your existing public display remains unchanged until you save
                    this selection. All available projects are selected initially.
                    </p>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm text-gray-300">
                    {mainSelectedProjects.length} of 20 projects selected
                    </p>
                    <span className="text-xs text-gray-500">
                    New projects must be selected explicitly.
                    </span>
                </div>

                <SelectedProjects
                    selected={mainSelectedProjects}
                    items={catalog.projects}
                    onRemove={index =>
                    setMainSelectedProjects(previous =>
                        previous.filter((_, i) => i !== index)
                    )
                    }
                    onMove={moveMainProject}
                />

                <SelectionGroup
                    title="Projects"
                    description="Choose the saved projects that should appear on your main profile."
                    items={catalog.projects}
                    selected={mainSelectedProjects}
                    onToggle={toggleMainProject}
                />

                <div className="flex flex-wrap items-center gap-3 border-t border-white/10 pt-5">
                    <button
                    type="button"
                    onClick={saveMainSelection}
                    disabled={mainSaving}
                    className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
                    >
                    {mainSaving
                        ? <Loader2 className="h-4 w-4 animate-spin" />
                        : <Save className="h-4 w-4" />}
                    Save Main Portfolio
                    </button>
                </div>
                </div>
            )}
        </section>

        {/* TARGETED VERSIONS */}

        <section className="space-y-5">
          <header className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-xl font-semibold text-white">
                Targeted Portfolio Versions
              </h2>
              <p className="mt-2 text-sm text-gray-400">
                Build separate presentations for different opportunities.
              </p>
            </div>

            {!editorOpen && (
              <button
                type="button"
                onClick={startCreate}
                className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-500"
              >
                <Plus className="h-4 w-4" />
                Create version
              </button>
            )}
          </header>

          {(Object.values(unavailable).some(Boolean)) && (
            <p className="text-sm text-amber-300">
              Some existing records do not have unique identifiers and cannot be selected.
              They have been left unchanged.
            </p>
          )}

          {editorOpen && (
            <form
              onSubmit={saveVersion}
              className="space-y-6 rounded-xl border border-white/10 bg-[#1A1A1E] p-5 md:p-6"
            >
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-lg font-semibold text-white">
                  {editingId ? "Edit portfolio version" : "Create portfolio version"}
                </h3>

                <button
                  type="button"
                  onClick={closeEditor}
                  className="rounded-lg p-2 text-gray-400 hover:bg-white/5 hover:text-white"
                  aria-label="Close editor"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <label className="space-y-2 text-sm text-gray-300">
                  Portfolio title
                  <input
                    className={inputClass}
                    value={form.title}
                    onChange={event => updateField("title", event.target.value)}
                    maxLength={100}
                    required
                    placeholder="Data Analyst Portfolio"
                  />
                </label>

                <label className="space-y-2 text-sm text-gray-300">
                  URL slug
                  <input
                    className={inputClass}
                    value={form.slug}
                    onChange={event => updateField("slug", event.target.value)}
                    maxLength={64}
                    placeholder="data-analyst"
                  />
                  <span className="block text-xs text-gray-500">
                    Leave blank when creating to generate the slug from the title.
                  </span>
                </label>

                <label className="space-y-2 text-sm text-gray-300 md:col-span-2">
                  Target role
                  <input
                    className={inputClass}
                    value={form.targetRole}
                    onChange={event => updateField("targetRole", event.target.value)}
                    maxLength={100}
                    placeholder="Data Analyst"
                  />
                </label>
              </div>

              <label className="block space-y-2 text-sm text-gray-300">
                Custom introduction
                <textarea
                  className={`${inputClass} min-h-32 resize-y`}
                  value={form.introduction}
                  onChange={event => updateField("introduction", event.target.value)}
                  maxLength={5000}
                  placeholder="Introduce yourself for this particular opportunity..."
                />
                <span className="block text-right text-xs text-gray-500">
                  {form.introduction.length}/5000
                </span>
              </label>

              <SelectedProjects
                selected={form.selectedProjects}
                items={catalog.projects}
                onRemove={removeVersionProject}
                onMove={moveVersionProject}
              />

              <SelectionGroup
                title="Projects"
                description="Choose existing projects for this version. This selection does not change your main portfolio."
                items={catalog.projects}
                selected={form.selectedProjects}
                onToggle={item => toggleVersionSelection("selectedProjects", item)}
              />

              <SelectionGroup
                title="Skills"
                description="Select the skills most relevant to this opportunity."
                items={catalog.skills}
                selected={form.selectedSkills}
                onToggle={item => toggleVersionSelection("selectedSkills", item)}
              />

              <SelectionGroup
                title="Experience"
                description="Choose the professional experience relevant to this role."
                items={catalog.experience}
                selected={form.selectedExperience}
                onToggle={item => toggleVersionSelection("selectedExperience", item)}
              />

              <SelectionGroup
                title="Education"
                description="Choose the qualifications most relevant to this opportunity."
                items={catalog.education}
                selected={form.selectedEducation}
                onToggle={item => toggleVersionSelection("selectedEducation", item)}
              />

              <div className="flex flex-wrap gap-3 border-t border-white/10 pt-5">
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
                >
                  {saving
                    ? <Loader2 className="h-4 w-4 animate-spin" />
                    : <Save className="h-4 w-4" />}
                  {editingId ? "Save changes" : "Create draft"}
                </button>

                <button
                  type="button"
                  onClick={closeEditor}
                  disabled={saving}
                  className={actionClass}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {versions.length === 0 ? (
            <div className="rounded-xl border border-white/10 bg-[#1A1A1E] p-8 text-center">
              <Globe className="mx-auto h-8 w-8 text-blue-400" />
              <p className="mt-3 font-medium text-white">
                No targeted versions yet
              </p>
              <p className="mt-2 text-sm text-gray-400">
                Create a version to tailor your portfolio to a specific opportunity.
              </p>
              {!editorOpen && (
                <button
                  type="button"
                  onClick={startCreate}
                  className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-500"
                >
                  <Plus className="h-4 w-4" />
                  Create your first version
                </button>
              )}
            </div>
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              {versions.map(version => (
                <article
                  key={version.id}
                  className="space-y-4 rounded-xl border border-white/10 bg-[#1A1A1E] p-5"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="break-words font-semibold text-white">
                        {version.title}
                      </h3>

                      {version.targetRole && (
                        <p className="mt-1 text-sm text-gray-400">
                          {version.targetRole}
                        </p>
                      )}

                      {version.sharePath && <p className="mt-2 break-all text-xs text-gray-500">
                        {window.location.origin}{version.sharePath}
                      </p>}
                    </div>

                    <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs ${
                      version.status === "published"
                        ? "bg-green-500/10 text-green-300"
                        : "bg-white/5 text-gray-400"
                    }`}>
                      {version.status === "published" ? "Published" : "Draft"}
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-3 text-xs text-gray-400">
                    <span>{version.selectedProjects?.length || 0} projects</span>
                    <span>{version.selectedSkills?.length || 0} skills</span>
                    <span>{version.selectedExperience?.length || 0} experience</span>
                    <span>{version.selectedEducation?.length || 0} education</span>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      className={actionClass}
                      onClick={() => startEdit(version)}
                    >
                      Edit
                    </button>

                    {version.status === "draft" ? (
                      <button
                        type="button"
                        className={actionClass}
                        disabled={actionId === version.id}
                        onClick={() => runVersionAction(version, "publish")}
                      >
                        Publish
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          className={actionClass}
                          onClick={() => window.open(version.sharePath, "_blank", "noopener,noreferrer")}
                        >
                          <ExternalLink className="h-4 w-4" />
                          Preview
                        </button>

                        <button
                          type="button"
                          className={actionClass}
                          onClick={async () => {
                            if (!version.sharePath) return;

                            try {
                              await navigator.clipboard.writeText(
                                `${window.location.origin}${version.sharePath}`
                              );
                              toast({
                                title: "Link copied",
                                description: "Your targeted portfolio link is ready to share.",
                              });
                            } catch {
                              toast({
                                title: "Unable to copy link",
                                description: "Copy the link from the browser address bar.",
                                variant: "destructive",
                              });
                            }
                          }}
                        >
                          <Copy className="h-4 w-4" />
                          Copy link
                        </button>

                        <button
                          type="button"
                          className={actionClass}
                          disabled={actionId === version.id}
                          onClick={() => runVersionAction(version, "unpublish")}
                        >
                          Unpublish
                        </button>
                      </>
                    )}

                    <button
                      type="button"
                      className={`${actionClass} text-red-300`}
                      disabled={actionId === version.id}
                      onClick={() => {
                        if (window.confirm(
                          `Delete "${version.title}"? Its original projects and profile records will not be deleted.`
                        )) {
                          runVersionAction(version, "delete");
                        }
                      }}
                    >
                      <Trash2 className="h-4 w-4" />
                      Delete
                    </button>
                  </div>
                  <PortfolioUnlistedLink key={`${ownerKey}:${version.id}:${version.updatedAt}`}
                    versionId={version.id} options={options} currentOwner={currentOwner} />
                </article>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
