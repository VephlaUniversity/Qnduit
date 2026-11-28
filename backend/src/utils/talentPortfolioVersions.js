
import { normalizePortfolioImages } from "./resumePortfolio.js";
import { publicImageUrl } from "./publicTalentProfile.js";
import { createHash } from "node:crypto";

export const MAX_VERSION_PROJECTS = 20;
export const MAX_VERSION_SKILLS = 60;
export const MAX_VERSION_EXPERIENCE = 50;
export const MAX_VERSION_EDUCATION = 50;

export const PORTFOLIO_VERSION_LIMITS = {
  title: 100,
  slug: 64,
  targetRole: 100,
  introduction: 5000,
};

const own = (value, key) => Object.hasOwn(value, key);

const fail = message => ({ error: message });

const cleanText = (value, limit = 20000) =>
  typeof value === "string" ? value.trim().slice(0, limit) : "";

const validSubdocumentId = value =>
  typeof value === "string" && /^[a-f\d]{24}$/i.test(value);

const validPortfolioItemId = value =>
  typeof value === "string" &&
  /^[A-Za-z0-9_-]{1,100}$/.test(value);

export function portfolioVersionSlug(value) {
  return String(value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, PORTFOLIO_VERSION_LIMITS.slug)
    .replace(/-+$/g, "");
}


function publicProjectIdentity(reference) {
  return createHash("sha256")
    .update(JSON.stringify([
      reference.source,
      reference.identityType,
      reference.projectId,
    ]))
    .digest("hex");
}

function findProjectRows(rows, reference) {
  return rows.filter(row => {
    if (!row || typeof row !== "object" || Array.isArray(row)) {
      return false;
    }

    if (reference.identityType === "portfolioItemId") {
      return row.portfolioItemId === reference.projectId;
    }

    return reference.identityType === "subdocumentId" &&
      stableId(row) === reference.projectId.toLowerCase();
  });
}

function findSubdocumentRows(rows, reference) {
  return rows.filter(row =>
    stableId(row) === reference.projectId.toLowerCase()
  );
}

export function resolvePortfolioProjectSelection(
  talent,
  resume,
  selectedProjects = [],
  ownerId
) {
  const talentRows = Array.isArray(talent?.portfolio)
    ? talent.portfolio
    : [];

  const resumeRows = normalizePortfolioImages(
    resume?.portfolioImages || [],
    ownerId
  );

  const selectedTalentProjects = [];
  const selectedResumeProjects = [];
  const projectKeys = [];
  const projectKeyByRow = new WeakMap();
  let unavailable = 0;

  for (const reference of selectedProjects) {
    const sourceRows = reference.source === "talent"
      ? talentRows
      : resumeRows;

    const matches = findProjectRows(sourceRows, reference);

    if (matches.length !== 1) {
      unavailable++;
      continue;
    }

    const row = matches[0];
    const key = publicProjectIdentity(reference);

    projectKeyByRow.set(row, key);
    projectKeys.push(`${reference.source}:${key}`);

    if (reference.source === "talent") {
      selectedTalentProjects.push(row);
    } else {
      selectedResumeProjects.push(row);
    }
  }

  return {
    talentProjects: selectedTalentProjects,
    resumeProjects: selectedResumeProjects,
    projectKeys,
    projectKeyByRow,
    unavailable,
  };
}

function resolveSubdocumentRows(rows, references, source) {
  const selected = [];
  let unavailable = 0;

  for (const reference of references || []) {
    if (reference.source !== source) continue;

    const matches = findSubdocumentRows(rows, reference);

    if (matches.length !== 1) {
      unavailable++;
      continue;
    }

    selected.push(matches[0]);
  }

  return { selected, unavailable };
}

export function resolvePortfolioVersionContent({
  talent,
  resume,
  selectedProjects = [],
  selectedSkills = [],
  selectedExperience = [],
  selectedEducation = [],
  ownerId,
}) {
  const projectSelection = resolvePortfolioProjectSelection(
    talent,
    resume,
    selectedProjects,
    ownerId
  );

  const resumeSkills = resolveSubdocumentRows(
    resume?.skills || [],
    selectedSkills,
    "resumeSkill"
  );

  const selectedTags = [];
  let unavailableSkills = resumeSkills.unavailable;

  for (const reference of selectedSkills) {
    if (reference.source !== "talentTag") continue;

    const matches = (talent.tags || []).filter(
      tag => cleanText(tag, 200) === reference.projectId
    );

    if (matches.length !== 1) {
      unavailableSkills++;
      continue;
    }

    selectedTags.push(matches[0]);
  }

  const experienceSource =
    resume && own(resume, "experience")
      ? "resume"
      : "talent";

  const experienceRows = experienceSource === "resume"
    ? resume?.experience || []
    : talent?.experience || [];

  const experienceSelection = resolveSubdocumentRows(
    experienceRows,
    selectedExperience,
    experienceSource
  );

  const educationSelection = resolveSubdocumentRows(
    resume?.education || [],
    selectedEducation,
    "resume"
  );

  const versionTalent = {
    ...talent,
    portfolio: projectSelection.talentProjects,
    tags: selectedTags,
    ...(experienceSource === "talent"
      ? { experience: experienceSelection.selected }
      : {}),
  };

  let versionResume = null;

  if (resume) {
    versionResume = {
      ...resume,
      portfolioImages: projectSelection.resumeProjects,
      skills: resumeSkills.selected,
      education: educationSelection.selected,
      ...(own(resume, "experience")
        ? { experience: experienceSelection.selected }
        : {}),
    };
  }

  return {
    talent: versionTalent,
    resume: versionResume,
    projectKeys: projectSelection.projectKeys,
    projectKeyByRow: projectSelection.projectKeyByRow,
    unavailable: {
      projects: projectSelection.unavailable,
      skills: unavailableSkills,
      experience: experienceSelection.unavailable,
      education: educationSelection.unavailable,
    },
  };
}


function referenceKey(reference) {
  return JSON.stringify([
    reference.source,
    reference.identityType,
    reference.projectId,
  ]);
}

function normalizeReferences(value, type) {
  const limits = {
    projects: MAX_VERSION_PROJECTS,
    skills: MAX_VERSION_SKILLS,
    experience: MAX_VERSION_EXPERIENCE,
    education: MAX_VERSION_EDUCATION,
  };

  if (!Array.isArray(value) || value.length > limits[type]) {
    return fail(`Invalid ${type} selections or selection limit exceeded.`);
  }

  const seen = new Set();
  const references = [];

  for (const item of value) {
    if (
      !item ||
      typeof item !== "object" ||
      Array.isArray(item) ||
      Object.keys(item).some(key =>
        !["source", "identityType", "projectId"].includes(key)
      )
    ) {
      return fail(`Invalid ${type} reference.`);
    }

    const { source, identityType, projectId } = item;

    if (typeof projectId !== "string") {
      return fail(`Invalid ${type} identifier.`);
    }

    if (type === "projects") {
      if (
        !(
          source === "talent" &&
          (
            identityType === "subdocumentId" &&
            validSubdocumentId(projectId) ||
            identityType === "portfolioItemId" &&
            validPortfolioItemId(projectId)
          )
        ) &&
        !(
          source === "resume" &&
          identityType === "subdocumentId" &&
          validSubdocumentId(projectId)
        )
      ) {
        return fail("Invalid project reference.");
      }
    }

    if (type === "skills") {
      const validResumeSkill =
        source === "resumeSkill" &&
        identityType === "subdocumentId" &&
        validSubdocumentId(projectId);

      const validTalentTag =
        source === "talentTag" &&
        identityType === "value" &&
        projectId.length > 0 &&
        projectId.length <= 200 &&
        !/[\u0000-\u001F\u007F]/.test(projectId);

      if (!validResumeSkill && !validTalentTag) {
        return fail("Invalid skill reference.");
      }
    }

    if (
      type === "experience" &&
      (
        !["talent", "resume"].includes(source) ||
        identityType !== "subdocumentId" ||
        !validSubdocumentId(projectId)
      )
    ) {
      return fail("Invalid experience reference.");
    }

    if (
      type === "education" &&
      (
        source !== "resume" ||
        identityType !== "subdocumentId" ||
        !validSubdocumentId(projectId)
      )
    ) {
      return fail("Invalid education reference.");
    }

    const key = referenceKey(item);

    if (seen.has(key)) {
      return fail(`Duplicate ${type} selection.`);
    }

    seen.add(key);

    references.push({
      source,
      identityType,
      projectId,
    });
  }

  return { value: references };
}

export function normalizePortfolioVersionInput(input, { partial = false } = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return fail("Invalid portfolio version details.");
  }

  const allowed = new Set([
    "title",
    "slug",
    "targetRole",
    "introduction",
    "selectedProjects",
    "selectedSkills",
    "selectedExperience",
    "selectedEducation",
  ]);

  if (Object.keys(input).some(key => !allowed.has(key))) {
    return fail("The request contains unsupported portfolio version fields.");
  }

  if (!partial && !own(input, "title")) {
    return fail("Enter a portfolio version title.");
  }

  if (partial && Object.keys(input).length === 0) {
    return fail("Provide at least one field to update.");
  }

  const value = {};

  if (own(input, "title")) {
    if (typeof input.title !== "string") {
      return fail("Enter a valid portfolio version title.");
    }

    value.title = input.title.trim().replace(/\s+/g, " ");

    if (
      value.title.length < 2 ||
      value.title.length > PORTFOLIO_VERSION_LIMITS.title
    ) {
      return fail("The version title must contain between 2 and 100 characters.");
    }
  }

  if (own(input, "slug")) {
    if (
      typeof input.slug !== "string" ||
      input.slug.length > PORTFOLIO_VERSION_LIMITS.slug
    ) {
      return fail("Enter a valid portfolio URL slug.");
    }

    value.slug = input.slug.trim().toLowerCase();

    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value.slug) || value.slug.length < 2) {
      return fail("Use lowercase letters, numbers and hyphens for the URL slug.");
    }
  }

  if (own(input, "targetRole")) {
    if (typeof input.targetRole !== "string") {
      return fail("Enter a valid target role.");
    }

    value.targetRole = input.targetRole.trim().replace(/\s+/g, " ");

    if (value.targetRole.length > PORTFOLIO_VERSION_LIMITS.targetRole) {
      return fail("The target role cannot exceed 100 characters.");
    }
  }

  if (own(input, "introduction")) {
    if (typeof input.introduction !== "string") {
      return fail("Enter a valid portfolio introduction.");
    }

    value.introduction = input.introduction.trim();

    if (value.introduction.length > PORTFOLIO_VERSION_LIMITS.introduction) {
      return fail("The introduction cannot exceed 5,000 characters.");
    }
  }

  const fields = {
    selectedProjects: "projects",
    selectedSkills: "skills",
    selectedExperience: "experience",
    selectedEducation: "education",
  };

  for (const [field, type] of Object.entries(fields)) {
    if (!own(input, field)) continue;

    const normalized = normalizeReferences(input[field], type);

    if (normalized.error) return normalized;

    value[field] = normalized.value;
  }

  return { value };
}

function stableId(row) {
  const id = row?._id ? String(row._id) : "";
  return validSubdocumentId(id) ? id.toLowerCase() : "";
}

function projectDescription(row) {
  return cleanText(row?.description || row?.overview || "");
}

function projectImage(row, source) {
  const candidate = source === "resume"
    ? row?.url || row?.images?.[0]?.url
    : row?.imageUrl || row?.images?.[0]?.url;

  return publicImageUrl(candidate);
}

function addSubdocumentRows({
  rows,
  source,
  target,
  unavailable,
  mapRow,
}) {
  const counts = new Map();

  for (const row of rows) {
    const id = stableId(row);
    if (id) counts.set(id, (counts.get(id) || 0) + 1);
  }

  for (const row of rows) {
    const projectId = stableId(row);

    if (!projectId || counts.get(projectId) !== 1) {
      unavailable();
      continue;
    }

    target.push({
      source,
      identityType: "subdocumentId",
      projectId,
      ...mapRow(row),
    });
  }
}

// Returns the existing projects and profile records available for selection.
// All selections are references. No source document is modified.
export function buildPortfolioProjectCatalog(talent, resume, ownerId) {
  const projects = [];
  const skills = [];
  const experience = [];
  const education = [];

  const unavailable = {
    projects: 0,
    skills: 0,
    experience: 0,
    education: 0,
  };

  const talentRows = Array.isArray(talent?.portfolio)
    ? talent.portfolio
    : [];

  const portfolioIdCounts = new Map();

  for (const row of talentRows) {
    const id = cleanText(row?.portfolioItemId);

    if (id) {
      portfolioIdCounts.set(id, (portfolioIdCounts.get(id) || 0) + 1);
    }
  }

  const talentIdCounts = new Map();

  for (const row of talentRows) {
    const id = stableId(row);

    if (id) talentIdCounts.set(id, (talentIdCounts.get(id) || 0) + 1);
  }

  for (const row of talentRows) {
    if (!row || typeof row !== "object" || Array.isArray(row)) {
      unavailable.projects++;
      continue;
    }

    const portfolioId = cleanText(row.portfolioItemId);
    const documentId = stableId(row);

    let identityType = "";
    let projectId = "";

    // Keep the same identity preference used by the Talent project editor.
    if (
      portfolioId &&
      validPortfolioItemId(portfolioId) &&
      portfolioIdCounts.get(portfolioId) === 1
    ) {
      identityType = "portfolioItemId";
      projectId = portfolioId;
    } else if (
      documentId &&
      talentIdCounts.get(documentId) === 1
    ) {
      identityType = "subdocumentId";
      projectId = documentId;
    }

    if (!projectId) {
      unavailable.projects++;
      continue;
    }

    projects.push({
      source: "talent",
      identityType,
      projectId,
      title: cleanText(row.title, 160) || "Untitled project",
      description: projectDescription(row),
      imageUrl: projectImage(row, "talent"),
      featured: row.featured === true,
    });
  }

  const resumeRows = normalizePortfolioImages(
    resume?.portfolioImages || [],
    ownerId
  );

  addSubdocumentRows({
    rows: resumeRows,
    source: "resume",
    target: projects,
    unavailable: () => unavailable.projects++,
    mapRow: row => ({
      title: cleanText(row.title, 160) || "Untitled project",
      description: projectDescription(row),
      imageUrl: projectImage(row, "resume"),
      featured: row.featured === true,
    }),
  });

  // Resume skills are editable records with subdocument identities.
  addSubdocumentRows({
    rows: Array.isArray(resume?.skills) ? resume.skills : [],
    source: "resumeSkill",
    target: skills,
    unavailable: () => unavailable.skills++,
    mapRow: row => ({
      title: cleanText(row.title, 120),
      percent: row.percent,
    }),
  });

  // Talent tags are simple strings, so their saved value is their identity.
  const tags = Array.isArray(talent?.tags) ? talent.tags : [];
  const seenTags = new Set();

  for (const raw of tags) {
    const title = cleanText(raw, 200);

    if (!title || /[\u0000-\u001F\u007F]/.test(title)) {
      unavailable.skills++;
      continue;
    }

    const canonical = title.toLowerCase();

    if (seenTags.has(canonical)) continue;
    seenTags.add(canonical);

    skills.push({
      source: "talentTag",
      identityType: "value",
      projectId: title,
      title,
      percent: null,
    });
  }

  // Match the same source precedence used by publicTalentProfileDto().
  const experienceSource =
    resume && own(resume, "experience")
      ? "resume"
      : "talent";

  const experienceRows = experienceSource === "resume"
    ? Array.isArray(resume?.experience) ? resume.experience : []
    : Array.isArray(talent?.experience) ? talent.experience : [];

  addSubdocumentRows({
    rows: experienceRows,
    source: experienceSource,
    target: experience,
    unavailable: () => unavailable.experience++,
    mapRow: row => ({
      title: cleanText(row.title, 160),
      company: cleanText(row.company, 160),
      startDate: cleanText(row.startDate, 40),
      endDate: cleanText(row.endDate, 40),
      description: cleanText(row.description),
    }),
  });

  addSubdocumentRows({
    rows: Array.isArray(resume?.education) ? resume.education : [],
    source: "resume",
    target: education,
    unavailable: () => unavailable.education++,
    mapRow: row => ({
      title: cleanText(row.title, 160),
      academy: cleanText(row.academy, 160),
      startDate: cleanText(row.startDate, 40),
      endDate: cleanText(row.endDate, 40),
      description: cleanText(row.description),
    }),
  });

  return {
    projects,
    skills,
    experience,
    education,
    unavailableProjects: unavailable.projects,
    unavailable,
  };
}

export function validatePortfolioVersionProjects(selectedProjects, catalog) {
  const available = new Set(
    (catalog.projects || []).map(referenceKey)
  );

  for (const project of selectedProjects || []) {
    if (!available.has(referenceKey(project))) {
      return "One or more selected projects are no longer available. Refresh your project list and review the selections.";
    }
  }

  return "";
}

export function validatePortfolioVersionSelections(value, catalog) {
  const checks = [
    ["selectedProjects", "projects", "project"],
    ["selectedSkills", "skills", "skill"],
    ["selectedExperience", "experience", "experience record"],
    ["selectedEducation", "education", "education record"],
  ];

  for (const [field, collection, label] of checks) {
    const available = new Set(
      (catalog[collection] || []).map(referenceKey)
    );

    for (const reference of value[field] || []) {
      if (!available.has(referenceKey(reference))) {
        return `One or more selected ${label}s are no longer available. Refresh the selection list and review your version.`;
      }
    }
  }

  return "";
}
