import { withAiSettings } from "./ai-settings.mjs";
import { assembleSystemPrompt, instruction, securedInstructions } from "./ai-prompts.mjs";
import { behaviorEnabled, behaviorValue, modelFor, providerFor, taskEffort, tokenLimit } from "./ai-model-catalog.mjs";
import { createHash, randomUUID } from "node:crypto";
import questions from "../src/operational/brand-builder-questions.json" with { type: "json" };
import sections from "../src/operational/brand-builder-sections.json" with { type: "json" };
import relationships from "../src/operational/brand-relationships.json" with { type: "json" };
import { artworkSlot, brandStudyFormat, illustrationIndex, LOGO_CONCEPTS, PHOTOGRAPHY_INDEX, STORYBOARD_INDEX, selectPhotographyReference, selectStudyReferences } from "../src/operational/brand-study-artwork.mjs";
import { libraryBrandLogo, publicationLogos } from "../src/operational/brand-publication-logo.mjs";
import { readBrandBuilderSources, requestStructuredObject } from "./agent.mjs";
import { listProjectAssets } from "./assets.mjs";
import { brandContextKey, projectBrandProjection, relevantBrandLessons, repeatedBrandFeedback } from "./brand-canon.mjs";
import { put } from "@vercel/blob";
import { adoptGeneratedBrandLogo, createBrandLogoAccessUrl } from "./brand-logos.mjs";
import { brandArtworkCandidates, brandDesignMaterials, normalizeVisualGuide, openDecisions, paletteUpdates, useSavedBrandColors, visualGuideIsComplete, visualGuideProblems } from "./brand-design.mjs";
import { completeSemanticNetwork, nodeSemantics, normalizeSemanticDepth, semanticRelation, signForms, terms } from "./brand-semantics.mjs";
import { consumeAiUsage } from "./billing.mjs";
import { getPool, loadProjectForSectorResearch } from "./db.mjs";
import { brandArtworkJobs, generateBrandArtwork, rememberArtworkSlots, reusableBrandArtwork, runQueuedBrandArtworkJob } from "./media.mjs";
import { backgroundQueueEnabled, enqueueBackgroundWakes } from "./background-queue.mjs";
import { loadUserApiEnv } from "./user-api-credentials.mjs";

const faceIds = relationships.map(({ face }) => face);
const guidelineKeys = ["logo", "palette", "type", "imagery", "layout", "motion", "avoid"];
const groups = [...new Set(sections.map(({ group }) => group))];
const sectionFor = (id) => sections.find((section) => section.id === id);
const hasText = (value) => typeof value === "string" && value.trim().length > 0;
const clean = (value, max = 600) => typeof value === "string" ? value.trim().slice(0, max) : "";
const identifier = (value) => clean(value, 80).toLowerCase();
const array = (value) => Array.isArray(value) ? value : [];
// A public https link, normalized; empty when the value is not one.
function brandSourceUrl(value) {
  try {
    const url = new URL(String(value || "").trim());
    return url.protocol === "https:" && !url.username && !url.password ? url.href : "";
  } catch { return ""; }
}
const fail = (message, statusCode = 422) => Object.assign(new Error(message), { statusCode });
const incompleteDraft = (details) => Object.assign(
  fail("The draft came back incomplete. Your answers are saved. Try again to finish your brand.", 502),
  { brandIssue: "incomplete_draft", details },
);
const recoverableIssues = new Set(["incomplete_draft", "output_limit", "invalid_output", "model_timeout", "schema_rejected", "repeated_feedback"]);
const modelError = (brandIssue, message, statusCode = 502) => Object.assign(fail(message, statusCode), { brandIssue });
const schemaByDatabase = new WeakMap();

export function emptyBrandBuild() {
  return { draft: { brief: "", directionId: "", discovery: null, system: null, dirty: false, reviewed: [], corrections: {} }, guide: null, approved: null, history: [], focus: [], focusHistory: [], memory: [] };
}

const text = { type: "string" };
const object = (properties) => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
const list = (items) => ({ type: "array", items });
const strings = (...keys) => Object.fromEntries(keys.map((key) => [key, text]));
const choice = (...values) => ({ type: "string", enum: values });
const previewSchema = object(strings("line", "expression", "imagery"));
const meaningSchema = object({ face: choice(...faceIds), consequence: text });
const foundationSchema = object({
  ...strings("origin", "belief", "character", "commitment", "openQuestion"),
  axis: object(strings("domain", "first", "second", "notFirst", "notSecond")),
  readings: list(object({ face: choice(...faceIds), ...strings("interpretation", "consequence") })),
});
const themeSchema = object({ ...strings("paper", "ink", "accent", "direction"), layout: choice("split", "poster", "editorial"), typeStyle: choice("modern", "serif", "condensed", "mono") });
const guidedDraftSchema = object({
  ...strings("brandName", "reality", "unknown"),
  foundation: foundationSchema,
  direction: object({ ...strings("title", "thesis", "payoff", "tradeoff", "proof"), focus: choice("first", "second", "both"), preview: previewSchema, theme: themeSchema }),
  vocabulary: object({ ownedTerm: text, audienceTerms: list(text), internalTerms: list(text) }),
});
const decisionsSchema = list(object({ ...strings("question", "why"), options: list(text) }));
const bibleSchema = object({
  ...strings("name", "idea", "mission", "manifesto"),
  messaging: object({ ...strings("primary", "nameUse"), audiences: list(object({ ...strings("audience", "promise", "proof"), sourceIds: list(text) })) }),
  theme: themeSchema,
  review: list(object(strings("observation", "why", "proposal"))),
  checks: list(text),
  openDecisions: decisionsSchema,
  sections: list(object({ id: choice(...sections.map(({ id }) => id)), ...strings("text", "example"), sourceIds: list(text), meaning: meaningSchema })),
});
const expressionSchema = object({
  faces: list(object({ face: choice(...faceIds), ...strings("story", "boundary"), preview: previewSchema })),
  words: list(object({ ...strings("id", "word", "meaning", "application"), face: choice(...faceIds), links: list(object(strings("id", "reason"))) })),
  guidelines: object(strings(...guidelineKeys)),
  guidelineMeanings: list(object({ rule: choice(...guidelineKeys), meaning: meaningSchema })),
  checks: list(text),
});
const systemSchema = object({ ...bibleSchema.properties, ...expressionSchema.properties });
const semanticSchema = object({
  ...expressionSchema.properties,
  faces: list(object({ face: choice(...faceIds), ...strings("name", "story", "boundary"), preview: previewSchema })),
  words: list(object({
    ...strings("id", "word", "meaning", "application"), face: choice(...faceIds),
    kind: choice("word", "sign"), term: choice(...terms), form: choice("", ...signForms), links: list(object(strings("id", "reason"))),
  })),
  depth: object({ ...strings("first", "second"), vertices: list(object({ term: choice(...terms), depth: choice("first", "second"), ...strings("name", "expression") })) }),
});
const visualSchema = object({
  ...strings("style", "rationale"),
  logo: object(strings("clearSpace", "minimumSize", "placement", "background", "misuse")),
  colors: list(object({ role: choice("primary", "secondary", "accent", "paper", "ink"), use: text })),
  typography: list(object({ role: choice("Display", "Body", "Caption"), ...strings("family", "use"),
    size: { type: "integer" }, weight: { type: "integer" }, lineHeight: { type: "number" } })),
  photography: object(strings("subject", "lighting", "framing", "treatment", "avoid", "scene")),
  references: list(object(strings("id", "observation"))),
  composition: object({ ...strings("grid", "spacing", "hierarchy", "graphics"),
    columns: { type: "integer" }, gutter: { type: "integer" }, margin: { type: "integer" } }),
  motion: object(strings("timing", "transition", "avoid")),
  openDecisions: decisionsSchema,
  applications: list(object({ ...strings("format", "audience", "context", "headline", "copy", "rule", "scene", "avoidInScene", "referenceId"), layout: choice("split", "poster", "editorial"), artworkKind: choice("photo", "illustration", "vector") })),
});

export function ensureBuilderTables(database) {
  if (!schemaByDatabase.has(database)) {
    const promise = database.applySchema([
      `CREATE TABLE IF NOT EXISTS market_agent_brand_builds (
        user_id TEXT NOT NULL, project_id TEXT NOT NULL, revision INTEGER NOT NULL,
        data JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY (user_id, project_id))`,
      `CREATE TABLE IF NOT EXISTS market_agent_brand_methods (
        section TEXT NOT NULL, version INTEGER NOT NULL, data JSONB NOT NULL, updated_by TEXT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY (section, version))`,
      `CREATE TABLE IF NOT EXISTS market_agent_brand_layouts (
        user_id TEXT NOT NULL, project_id TEXT NOT NULL, slot INTEGER NOT NULL, frame TEXT NOT NULL, signature TEXT NOT NULL,
        html TEXT NOT NULL, round INTEGER NOT NULL DEFAULT 0, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY (user_id, project_id, slot))`,
    ]).catch((error) => { schemaByDatabase.delete(database); throw error; });
    schemaByDatabase.set(database, promise);
  }
  return schemaByDatabase.get(database);
}

export async function readMethods(database) {
  const { rows } = await database.query(`SELECT DISTINCT ON (section) section, version, data
    FROM market_agent_brand_methods ORDER BY section, version DESC`);
  return sections.map((section) => {
    const method = rows.find((row) => row.section === section.id);
    return { section: section.id, version: Number(method?.version || 0), instructions: section.method, good: "", bad: "", reject: "", ...method?.data };
  });
}

export async function readSavedBrand(database, userId, projectId, env = process.env) {
  const query = () => database.query(`SELECT builds.revision, builds.data
    FROM market_agent_states AS workspace
    LEFT JOIN market_agent_brand_builds AS builds ON builds.user_id = workspace.user_id AND builds.project_id = $2
    WHERE workspace.user_id = $1 AND EXISTS (
      SELECT 1 FROM jsonb_array_elements(workspace.state->'projects') AS entries(project)
      WHERE project->>'id' = $2
    )`, [userId, projectId]);
  const { rows } = await query().catch(async (error) => {
    if (error.code !== "42P01") throw error;
    await ensureBuilderTables(database);
    return query();
  });
  const row = rows[0];
  if (!row) throw fail("This project could not be found. Open a saved project and try again.", 404);
  const data = row.data || emptyBrandBuild();
  return {
    ...clientBuild(data, env),
    revision: Number(row.revision || 0),
  };
}

function clientBuild(data, env) {
  const guide = currentBrandGuide(data, env);
  const { pendingFoundation, ...saved } = data;
  return {
    ...saved,
    guide: guide ? { flow: guide.flow, status: guide.status, question: guide.question, answers: guide.answers.map(({ question, answer }) => ({ question, answer })) } : null,
  };
}

export async function saveMethod(database, account, body) {
  const section = sectionFor(body.section);
  const instructions = clean(body.instructions, 2500);
  if (!section || !instructions) throw fail("Choose a section and add its creative guidance.");
  const version = Number(body.version);
  if (!Number.isInteger(version) || version < 0) throw fail("Reload the current method before saving.", 409);
  const data = { instructions, good: clean(body.good, 1600), bad: clean(body.bad, 1600), reject: clean(body.reject, 1200) };
  const { rows } = await database.query(`INSERT INTO market_agent_brand_methods (section, version, data, updated_by)
    SELECT $1, $2::integer + 1, $3::jsonb, $4
    WHERE COALESCE((SELECT MAX(version) FROM market_agent_brand_methods WHERE section = $1), 0) = $2
    ON CONFLICT DO NOTHING RETURNING version`, [section.id, version, JSON.stringify(data), account.email]);
  if (!rows.length) throw fail("This method changed. Reload to edit the latest version.", 409);
  return { methods: await readMethods(database) };
}

async function saveBuild(database, account, projectId, revision, data, updateWorkspace) {
  const params = [account.userId, projectId, revision, JSON.stringify(data)];
  const statement = `INSERT INTO market_agent_brand_builds (user_id, project_id, revision, data)
    SELECT $1, $2, $3::integer + 1, $4::jsonb
    WHERE $3 = 0 OR EXISTS (SELECT 1 FROM market_agent_brand_builds WHERE user_id = $1 AND project_id = $2 AND revision = $3)
    ON CONFLICT (user_id, project_id) DO UPDATE
      SET revision = EXCLUDED.revision, data = EXCLUDED.data, updated_at = NOW()
      WHERE market_agent_brand_builds.revision = $3
    RETURNING revision`;
  if (!updateWorkspace) {
    const { rows } = await database.query(statement, params);
    if (!rows.length) throw fail("This draft changed in another tab. Reload to see the latest version.", 409);
    return { revision: Number(rows[0].revision), ...data };
  }
  const workspacePatch = { ...updateWorkspace, creativeBrand: projectBrandProjection(data.approved, data.focus, data.memory), updatedAt: new Date().toISOString() };
  const { rows } = await database.query(`WITH saved AS (${statement}), workspace AS (
    UPDATE market_agent_states SET state = jsonb_set(state, '{projects}', (
      SELECT jsonb_agg(CASE WHEN project->>'id' = $2 THEN
            project || $5::jsonb || jsonb_build_object('brand', COALESCE(project->'brand', '{}'::jsonb) || COALESCE($5::jsonb->'brand', '{}'::jsonb))
          ELSE project END ORDER BY ordinal)
      FROM jsonb_array_elements(state->'projects') WITH ORDINALITY AS projects(project, ordinal)
    )), revision = revision + 1, updated_at = NOW()
    WHERE user_id = $1 AND EXISTS (SELECT 1 FROM saved) RETURNING revision
  ) SELECT saved.revision, workspace.revision AS workspace_revision FROM saved LEFT JOIN workspace ON true`, [...params, JSON.stringify(workspacePatch)]);
  if (!rows.length) throw fail("This draft changed in another tab. Reload to see the latest version.", 409);
  return { revision: Number(rows[0].revision), ...data, workspaceRevision: Number(rows[0].workspace_revision), workspacePatch };
}

function validColor(value) {
  return /^#[\da-f]{6}$/i.test(value || "");
}

function luminance(color) {
  const linear = color.slice(1).match(/../g).map((part) => {
    const channel = parseInt(part, 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
}

export function normalizeBrandTheme(input, fallback) {
  const paper = validColor(input?.paper) ? input.paper.toLowerCase() : fallback.paper;
  const ink = validColor(input?.ink) ? input.ink.toLowerCase() : fallback.ink;
  const levels = [luminance(paper), luminance(ink)].sort((a, b) => b - a);
  const readable = (levels[0] + 0.05) / (levels[1] + 0.05) >= 4.5;
  return {
    paper, ink: readable ? ink : luminance(paper) > 0.179 ? "#000000" : "#ffffff",
    accent: validColor(input?.accent) ? input.accent.toLowerCase() : fallback.accent,
    layout: ["split", "poster", "editorial"].includes(input?.layout) ? input.layout : fallback.layout,
    typeStyle: ["modern", "serif", "condensed", "mono"].includes(input?.typeStyle) ? input.typeStyle : fallback.typeStyle,
    direction: clean(input?.direction) || fallback.direction,
  };
}

function cleanObject(input, keys, max = 600) {
  return Object.fromEntries(keys.map((key) => [key, clean(input?.[key], max)]));
}

function cleanPreview(preview) {
  return {
    headline: clean(preview?.line || preview?.headline),
    copy: clean(preview?.expression || preview?.copy),
    imagery: clean(preview?.imagery),
    action: "",
  };
}

const projectStatus = /\b(?:technical[ -](?:deck|proposal|roadmap)|engineering backlog|implementation status)\b|\b(?:partnerships?|pilots?|measured results)\b[^.!?\n]{0,110}\b(?:(?:do(?:es)? not|don['’]t) exist|(?:have|has) not (?:been |yet )?(?:launched|started|confirmed|measured)|(?:are|is) (?:not yet|still un)\w*)\b/i;
const salesCall = /(?:^|[.!?\n]\s*)(?:book|schedule|request) (?:a |your )?(?:demo|call|consultation)\b|(?:^|[.!?\n]\s*)(?:buy|subscribe|sign up) (?:now|today)\b/i;

function requireBrandEditorialScope(content, signature = []) {
  if ([...content, ...signature].some((entry) => typeof entry === "string" && projectStatus.test(entry.replace(/[‐‑–—]/g, "-")))) {
    throw incompleteDraft(["Remove project status, partnership and pilot reports, and technical proposals. Express enduring brand principles and how they show up in the experience."]);
  }
  if (signature.some((entry) => typeof entry === "string" && salesCall.test(entry.trim()))) {
    throw incompleteDraft(["Rewrite the mission, manifesto and central idea in the brand’s own voice. Keep purchase, demo and signup requests outside them."]);
  }
}

function previewLines(preview) {
  return [
    { section: "idea", text: preview.headline },
    { section: "narrative", text: preview.copy },
    { section: "art", text: preview.imagery },
  ];
}

export async function draftWithFeedback(request, accessEnv, feedback, lines, normalize) {
  const check = (draft) => {
    const result = normalize(draft);
    const repeated = repeatedBrandFeedback(feedback, lines(draft));
    if (repeated.length) throw Object.assign(modelError("repeated_feedback", "The draft repeated feedback you asked the assistant to apply. Your answers are saved."), { repeated });
    return result;
  };
  let previous;
  try {
    previous = await draftBrandWithModel(request, accessEnv);
    return check(previous);
  } catch (error) {
    if (!recoverableIssues.has(error.brandIssue)) throw error;
    return check(await draftBrandWithModel({
      ...request,
      effort: "low",
      strict: error.brandIssue !== "schema_rejected",
      system: instruction(accessEnv, "studio.retry", { request: request.system }),
      payload: { ...request.payload, previousAttempt: previous, problems: error.details || [error.brandIssue], rejectedExamples: error.repeated },
    }, accessEnv));
  }
}

function rememberRevision(data, previous, replacement, reason, at) {
  const scope = { section: previous.id, context: "", reason, at };
  data.memory = [
    { ...scope, id: randomUUID(), verdict: "avoid", example: previous.text !== replacement.text ? previous.text : previous.example },
    { ...scope, id: randomUUID(), verdict: "keep", example: previous.text !== replacement.text ? replacement.text : replacement.example },
    ...data.memory,
  ].slice(0, 150);
}

// The hand-editable entries of a brand system, addressed by a dotted path such as
// "design.photography.subject" or "design.motion.timing". Only existing written entries can be changed.
const ENTRY_PATHS = [
  [/^mission$/, "Brand Bible · Mission"], [/^manifesto$/, "Brand Bible · Manifesto"],
  [/^messaging\.(primary|nameUse)$/, "Brand Bible · Message"],
  [/^messaging\.audiences\.\d+\.(promise|proof)$/, "Brand Bible · Message by audience"],
  [/^design\.rationale$/, "Visual guidelines · Direction"],
  [/^design\.logo\.(clearSpace|minimumSize|placement|background|misuse)$/, "Visual guidelines · Logo"],
  [/^design\.palette\.\d+\.use$/, "Visual guidelines · Color"],
  [/^design\.typography\.\d+\.use$/, "Visual guidelines · Typography"],
  [/^design\.photography\.(subject|lighting|framing|treatment|avoid)$/, "Visual guidelines · Photography"],
  [/^design\.references\.\d+\.observation$/, "Visual guidelines · Image reference"],
  [/^design\.composition\.(grid|spacing|hierarchy|graphics)$/, "Visual guidelines · Layout"],
  [/^design\.motion\.(timing|transition|avoid)$/, "Visual guidelines · Motion"],
  [/^design\.applications\.\d+\.(headline|copy|rule)$/, "Visual guidelines · Application"],
];

export function brandEntry(system, path) {
  const label = typeof path === "string" && ENTRY_PATHS.find(([pattern]) => pattern.test(path))?.[1];
  if (!system || !label) return null;
  const keys = path.split(".");
  const last = keys.pop();
  let parent = system;
  for (const key of keys) parent = parent && typeof parent === "object" ? parent[key] : undefined;
  if (!parent || typeof parent !== "object") return null;
  const optional = path === "mission" || path === "manifesto";
  if (typeof parent[last] !== "string" && !(optional && parent[last] === undefined)) return null;
  return { label, read: () => parent[last] || "", write: (value) => { parent[last] = value; } };
}

export function brandChaptersAfterEdit(reviewed, sectionId) {
  const changedChapter = groups.indexOf(sectionFor(sectionId)?.group);
  return changedChapter < 0 ? reviewed : reviewed.filter((group) => groups.indexOf(group) < changedChapter);
}

export function normalizeBrandFoundation(raw) {
  const axis = cleanObject(raw?.axis, ["domain", "first", "second", "notFirst", "notSecond"], 180);
  const fields = cleanObject(raw, ["origin", "belief", "character", "commitment", "openQuestion"], 900);
  const readings = faceIds.map((face) => ({
    face,
    ...cleanObject(array(raw?.readings).find((entry) => identifier(entry?.face) === face), ["interpretation", "consequence"], 550),
  }));
  const comparable = (value) => brandContextKey(value).replace(/[^\p{L}\p{N}]/gu, "");
  if (Object.values(axis).some((value) => !value) || new Set(Object.values(axis).slice(1).map(comparable)).size < 4
    || !fields.origin || !fields.belief || !fields.character || !fields.commitment
    || readings.some((entry) => !entry.interpretation || !entry.consequence)
    || new Set(readings.map((entry) => comparable(entry.consequence))).size !== readings.length) {
    throw incompleteDraft(["Provide four distinct terms and a concrete, different consequence for each face."]);
  }
  return { ...fields, axis, readings };
}

// The brand's words as data: the one word for what it makes, the words its audience uses, and the
// working words that must stay out of audience-facing copy.
export function normalizeVocabulary(raw) {
  const terms = (value) => [...new Set(array(value).map((term) => clean(term, 40).toLowerCase()).filter((term) => term.length >= 4))].slice(0, 8);
  const audienceTerms = terms(raw?.audienceTerms);
  return { ownedTerm: clean(raw?.ownedTerm, 40), audienceTerms, internalTerms: terms(raw?.internalTerms).filter((term) => !audienceTerms.includes(term)) };
}

// Internal terms that appear in copy written for the audience.
export function internalTermsUsed(vocabulary, copy) {
  const text = copy.filter((entry) => typeof entry === "string").join("\n").toLowerCase();
  return array(vocabulary?.internalTerms).filter((term) => new RegExp(`(?<![\\p{L}\\p{N}])${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "u").test(text));
}

// Topics a section's title promises that its text never mentions.
export function uncoveredTopics(section, copy) {
  const text = copy.toLowerCase();
  return Object.entries(section.covers || {}).filter(([, words]) => !words.some((word) => text.includes(word))).map(([topic]) => topic);
}

export function normalizeGuidedDraft(raw, brief, sources, corrections = {}) {
  const foundation = normalizeBrandFoundation(raw.foundation);
  const direction = {
    id: randomUUID(),
    ...cleanObject(raw.direction, ["title", "thesis", "payoff", "tradeoff", "proof"]),
    focus: identifier(raw.direction?.focus),
    theme: normalizeBrandTheme(raw.direction?.theme, { paper: "#f3ede1", ink: "#1d211c", accent: "#c75031", layout: "split", typeStyle: "modern", direction: "" }),
    preview: cleanPreview(raw.direction?.preview),
  };
  if (!direction.title || !direction.thesis || !direction.payoff || !direction.tradeoff || !direction.proof
    || !direction.preview.headline || !direction.preview.copy || !direction.preview.imagery || !["first", "second", "both"].includes(direction.focus)) {
    throw incompleteDraft(["Complete the brand direction and its identity study."]);
  }
  requireBrandEditorialScope([raw.reality, ...foundation.readings.flatMap(({ interpretation, consequence }) => [interpretation, consequence]),
    foundation.commitment, direction.proof, direction.tradeoff], [foundation.belief, foundation.origin, foundation.character, direction.thesis, direction.preview.headline, direction.preview.copy]);
  const discovery = { ...cleanObject(raw, ["brandName", "reality", "unknown"]), audience: "", axis: foundation.axis, directions: [direction], sources };
  return { ...emptyBrandBuild().draft, brief, foundation, directionId: direction.id, discovery, corrections, dirty: true, vocabulary: normalizeVocabulary(raw.vocabulary) };
}

function interviewQuestion(index, env) {
  const entry = questions[index];
  return entry && { ...entry, question: instruction(env, "studio.question." + entry.topic) };
}

function startGuide(data, env) {
  const background = (data.guide && guideBrief(data.guide)) || data.pendingFoundation?.brief || data.draft.brief || "";
  return { flow: "interview", status: "question", ...interviewQuestion(0, env), answers: [], background, startIndex: 0 };
}

const finishedQuestions = { status: "ready", topic: "", question: "" };

export function currentBrandGuide(data, env) {
  const saved = data.guide;
  if (saved?.flow || ["done", "building"].includes(saved?.status)) return saved;
  if (saved?.topic === "change") return { ...saved, flow: "revision" };
  if (saved?.answers.slice(saved.startIndex).some(({ topic }) => topic === "change")) return { ...saved, flow: "revision", ...finishedQuestions };
  if (!saved && (data.draft.system || data.approved)) return null;
  return startGuide(data, env);
}

export function answerBrandQuestion(guide, displayedQuestion, rawAnswer, env) {
  if (guide?.status !== "question" || displayedQuestion !== guide.question) throw fail("Reload saved work to see the current question.", 409);
  const answer = clean(rawAnswer, 1600);
  if (!answer) throw fail("Add a short answer to the current question.");
  const answers = [...guide.answers, { topic: guide.topic, question: guide.question, answer }];
  const next = guide.flow === "interview" ? interviewQuestion(answers.length, env) : undefined;
  return { ...guide, answers, ...(next ? { status: "question", ...next } : finishedQuestions) };
}

function guideBrief(guide) {
  return [guide.background, ...guide.answers.map(({ question, answer }) => `${question}\n${answer}`)].filter(Boolean).join("\n\n");
}

function normalizeMeaning(input) {
  const consequence = clean(input?.consequence, 450);
  const face = identifier(input?.face);
  return faceIds.includes(face) && consequence.length >= 15 ? { face, consequence } : undefined;
}

function normalizeBrandBible(raw, draft, direction, { publication = false, checkManifesto = publication, env } = {}) {
  const mission = clean(raw?.mission, 300);
  const savedManifesto = draft.corrections?.purpose?.manifesto;
  const manifesto = typeof raw?.manifesto === "string" ? raw.manifesto.trim() : "";
  if (draft.foundation && (!mission || !manifesto)) throw incompleteDraft(["Write a distinct mission and a manifesto."]);
  if (checkManifesto && !savedManifesto) {
    const words = [...new Intl.Segmenter(undefined, { granularity: "word" }).segment(manifesto)].filter(({ isWordLike }) => isWordLike).length;
    const min = behaviorValue(env || {}, "manifesto.minWords");
    const max = behaviorValue(env || {}, "manifesto.maxWords");
    const single = behaviorEnabled(env || {}, "manifesto.oneParagraph");
    if (words < min || words > max || (single && /\r?\n[^\S\r\n]*\r?\n/.test(manifesto))) {
      throw incompleteDraft([`Write the manifesto ${single ? "as one paragraph " : ""}of ${min}–${max} words.`]);
    }
    if (behaviorEnabled(env || {}, "manifesto.directVoice") && /\bwe\s+(?:believe|think|aim)\b/i.test(manifesto)) {
      throw incompleteDraft(["State the brand's choices directly in the manifesto. Remove “we believe”, “we think” and “we aim”."]);
    }
  }
  requireBrandEditorialScope([
    raw?.theme?.direction,
    ...array(raw?.sections).flatMap((entry) => [entry?.text, entry?.example, entry?.meaning?.consequence]),
  ], [raw?.idea, mission, manifesto]);
  const sourceIds = new Set(draft.discovery.sources.map(({ id }) => id));
  const validSources = (ids) => [...new Set(array(ids).map(identifier))].filter((source) => sourceIds.has(source)).slice(0, 4);
  const chapters = sections.map(({ id }) => {
    const entry = array(raw?.sections).find((item) => identifier(item?.id) === id);
    const correction = draft.corrections?.[id];
    return { id, ...cleanObject(correction || entry, ["text", "example"], 2200), sourceIds: correction ? [] : validSources(entry?.sourceIds), meaning: normalizeMeaning(entry?.meaning) };
  });
  const missing = chapters.filter((chapter) => !chapter.text || !chapter.example || (draft.foundation && !chapter.meaning)).map(({ id }) => id);
  if (missing.length || !hasText(raw?.idea)) throw incompleteDraft(missing.length ? [`Complete the text, example and meaning link for: ${missing.join(", ")}.`] : ["Add the central brand idea."]);
  const review = array(raw?.review).map((entry) => cleanObject(entry, ["observation", "why", "proposal"], 480))
    .filter((entry) => Object.values(entry).every(Boolean)).slice(0, 2);
  requireBrandEditorialScope(review.flatMap((entry) => Object.values(entry)));
  const messaging = raw?.messaging && {
    ...cleanObject(raw.messaging, ["primary", "nameUse"], 520),
    audiences: [...new Map(array(raw.messaging.audiences).flatMap((entry) => {
      const { audience, promise, proof } = cleanObject(entry, ["audience", "promise", "proof"], 640);
      const refs = validSources(entry?.sourceIds);
      return audience && promise ? [[brandContextKey(audience), { audience, promise, proof: refs.length ? proof : "", sourceIds: proof ? refs : [] }]] : [];
    })).values()].slice(0, 4),
  };
  if (publication && (!messaging?.primary || !messaging.audiences.length || /\n/.test(messaging.primary))) {
    throw incompleteDraft(["Give the brand one primary line and a clear value proposition for each distinct audience."]);
  }
  const checks = array(raw?.checks).map((check) => clean(check, 220)).filter(Boolean).slice(0, 8);
  if (publication && checks.length < 3) throw incompleteDraft(["Return three to eight review questions in checks."]);
  if (publication && !savedManifesto) {
    const used = internalTermsUsed(draft.vocabulary, [manifesto, mission, messaging.primary, ...messaging.audiences.map(({ promise }) => promise)]);
    if (used.length) throw incompleteDraft([`The mission, manifesto, primary line and audience promises are read by the audience. Replace these internal terms with the audience's own words: ${used.join(", ")}.`]);
  }
  const drafted = chapters.filter(({ id }) => !draft.corrections?.[id]);
  if (publication) {
    const gaps = drafted.flatMap((chapter) => {
      const section = sections.find(({ id }) => id === chapter.id);
      const missing = uncoveredTopics(section, `${chapter.text} ${chapter.example}`);
      return missing.length ? [`In “${section.title}”, cover ${missing.join(" and ")}. If the brand does not use it, say so in one plain sentence.`] : [];
    });
    if (gaps.length) throw incompleteDraft(gaps);
  }
  if (publication && new Set(drafted.map(({ example }) => brandContextKey(example))).size !== drafted.length) {
    throw incompleteDraft(["Replace repeated examples with a concrete, distinct use case for each chapter."]);
  }
  if (messaging) requireBrandEditorialScope([messaging.nameUse, ...messaging.audiences.flatMap(({ promise, proof }) => [promise, proof])], [messaging.primary]);
  return {
    name: clean(raw.name, 120) || draft.discovery.brandName,
    idea: draft.corrections?.idea?.text || clean(raw.idea, 260),
    mission: draft.corrections?.purpose?.mission || mission,
    manifesto: savedManifesto || (checkManifesto && behaviorEnabled(env || {}, "manifesto.oneParagraph") ? manifesto.replace(/[ \t]*\r?\n[ \t]*/g, " ") : manifesto),
    messaging,
    theme: normalizeBrandTheme(raw.theme, direction.theme),
    sections: chapters,
    review,
    ...(checks.length ? { checks } : {}),
    openDecisions: openDecisions(raw?.openDecisions),
  };
}

function normalizeBrandExpression(raw, draft, rich = false) {
  const faces = faceIds.map((face) => {
    const item = array(raw?.faces).find((entry) => identifier(entry?.face) === face);
    return { face, name: clean(item?.name, 160) || undefined, ...cleanObject(item, ["story", "boundary"]), preview: cleanPreview(item?.preview) };
  });
  const words = [...new Map(array(raw?.words).slice(0, 36).filter((item) => faceIds.includes(identifier(item?.face)) && hasText(item.id) && hasText(item.word) && hasText(item.meaning) && hasText(item.application))
    .map((item) => [identifier(item.id), { ...cleanObject(item, ["word", "meaning", "application"]),
      id: identifier(item.id), face: identifier(item.face), ...nodeSemantics(item, identifier(item.face)), links: array(item.links).slice(0, 5) }])).values()];
  const wordsById = new Map(words.map((word) => [word.id, word]));
  for (const entry of words) {
    entry.links = [...new Map(entry.links.flatMap((link) => {
      const id = identifier(link?.id);
      const reason = clean(link?.reason);
      const target = wordsById.get(id);
      return id !== entry.id && reason && target ? [[id, { id, reason, relation: semanticRelation(entry.term, target.term) }]] : [];
    })).values()];
  }
  const guidelines = cleanObject(raw?.guidelines, guidelineKeys);
  const guidelineMeanings = guidelineKeys.flatMap((rule) => {
    const meaning = normalizeMeaning(array(raw?.guidelineMeanings).find((item) => identifier(item?.rule) === rule)?.meaning);
    return meaning ? [{ rule, meaning }] : [];
  });
  const checks = array(raw?.checks).map((check) => clean(check, 220)).filter(Boolean).slice(0, 8);
  requireBrandEditorialScope([
    ...Object.values(guidelines), ...guidelineMeanings.map(({ meaning }) => meaning.consequence),
    ...faces.flatMap(({ story, boundary, preview }) => [story, boundary, preview.headline, preview.copy, preview.imagery]),
    ...words.flatMap(({ meaning, application, links }) => [meaning, application, ...links.map(({ reason }) => reason)]),
    ...checks,
  ]);
  const neighboringFaces = new Map(faceIds.map((face) => [face, new Set()]));
  for (const word of words) for (const link of word.links) {
    const target = wordsById.get(link.id);
    if (target.face !== word.face) {
      neighboringFaces.get(word.face).add(target.face);
      neighboringFaces.get(target.face).add(word.face);
    }
  }
  const reachableFaces = new Set([faceIds[0]]);
  for (const face of reachableFaces) for (const neighbor of neighboringFaces.get(face)) reachableFaces.add(neighbor);
  const distinctStudies = new Set(faces.map(({ preview }) => brandContextKey(`${preview.headline} ${preview.copy} ${preview.imagery}`)));
  const problems = [];
  if (Object.values(guidelines).some((item) => !item) || (draft.foundation && guidelineMeanings.length !== guidelineKeys.length)) problems.push("Provide all seven guidelines with a meaning link for each.");
  if (faces.some((entry) => !entry.story || !entry.preview.headline || !words.some((word) => word.face === entry.face))
    || (draft.foundation && (distinctStudies.size !== faceIds.length || faces.some((entry) => !entry.boundary || !entry.preview.copy || !entry.preview.imagery)))) problems.push("Complete one distinct identity study and vocabulary for every face.");
  if ((draft.foundation && reachableFaces.size !== faceIds.length) || ![...neighboringFaces.values()].some((neighbors) => neighbors.size > 0)) problems.push("Connect the vocabulary across all six faces by referencing word IDs that are present in the response.");
  if (checks.length < 3) problems.push("Provide at least three review questions.");
  if (rich && !completeSemanticNetwork(words)) problems.push("Build one connected network with two words and two signs on each face. Cover both terms on every face and connect each node to the network.");
  if (rich && (faces.some(({ name }) => !name || name.split(/\s+/).length > 8) || new Set(faces.map(({ name }) => brandContextKey(name))).size !== faceIds.length)) {
    problems.push("Give the six faces distinct short names in the brand's own language.");
  }
  const depth = normalizeSemanticDepth(raw?.depth, draft.foundation?.axis);
  if (rich && !depth && (hasText(raw?.depth?.first) || hasText(raw?.depth?.second))) problems.push("Complete all eight intersections for the second tension or leave the optional tension blank.");
  if (problems.length) throw incompleteDraft(problems);
  return { faces, words, guidelines, guidelineMeanings, checks, depth };
}

export function normalizeBrandSystem(raw, draft, direction, options) {
  return { ...normalizeBrandBible(raw, draft, direction, options), ...normalizeBrandExpression(raw, draft) };
}

const STYLE_QUESTION = questions.find(({ topic }) => topic === "style")?.question || "How should it look?";
// The look the owner asked for: a description, or references such as an artist, a movement or an era.
const styleReference = (data) => clean(data?.styleReference, 600) || clean(array(data?.guide?.answers).findLast?.(({ topic }) => topic === "style")?.answer, 600);

// Everything the owner has told the writer: interview answers, then answers to open decisions.
function ownerAnswers(data, guide = data.guide) {
  const answers = array(guide?.answers);
  return [...(data.styleReference ? [...answers.filter(({ topic }) => topic !== "style"), { topic: "style", question: STYLE_QUESTION, answer: data.styleReference }] : answers),
    ...array(data.decisions).map(({ question, answer }) => ({ topic: "decision", question, answer }))];
}

// The finished Brand Bible, cut down to what the Semantic Cube and the visual guidelines must agree with.
function bibleBrief(bible, vocabulary) {
  const rules = ["boundaries", "naming", "voice", "visual", "art", "design", "audience", "test"];
  return {
    idea: bible.idea, mission: bible.mission, primaryLine: bible.messaging?.primary, nameUse: bible.messaging?.nameUse,
    audiences: array(bible.messaging?.audiences).map(({ audience, promise }) => ({ audience, promise })),
    rules: bible.sections.filter(({ id }) => rules.includes(id)).map(({ id, text, example }) => ({ section: sectionFor(id)?.title || id, text, example })),
    checks: bible.checks || [], vocabulary: vocabulary || null,
  };
}

function mergeDecisions(foundation, ...groups) {
  const all = [
    ...(hasText(foundation?.openQuestion) ? [{ area: "Foundation", question: clean(foundation.openQuestion, 300), why: "" }] : []),
    ...groups.flatMap(([area, entries]) => array(entries).map((entry) => ({ area, ...entry }))),
  ];
  return [...new Map(all.map((entry) => [brandContextKey(entry.question), { id: randomUUID(), ...entry }])).values()].slice(0, 6);
}

async function draftBrandWithModel({ task = "brand.foundation", system, payload, schema, maxTokens, effort = "medium", strict = true, images = [] }, accessEnv) {
  const provider = providerFor(accessEnv, task);
  if (!provider) throw fail("Connect a supported reasoning API in Integrations to draft your brand.", 402);
  maxTokens = tokenLimit(accessEnv, task, maxTokens);
  if (provider !== "anthropic") {
    try {
      return (await requestStructuredObject({
        env: accessEnv, provider, model: modelFor(accessEnv, task, provider), name: task.replace(".", "_"),
        system, prompt: JSON.stringify(payload), images, schema, maxOutputTokens: maxTokens, signal: AbortSignal.timeout(108_000),
      })).value;
    } catch (error) {
      if (error.name === "SyntaxError") throw modelError("invalid_output", "The assistant did not return a complete brand draft. Your answers are saved.");
      if (error.name === "TimeoutError") throw modelError("model_timeout", "Brand generation timed out. Your answers are saved.");
      throw modelError("provider_error", "The reasoning connection could not complete this request. Your answers are saved.");
    }
  }
  effort = taskEffort(accessEnv, task, effort);
  let response;
  let body;
  try {
    response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": accessEnv.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "Content-Type": "application/json" },
      body: JSON.stringify({
        model: modelFor(accessEnv, task, "anthropic"),
        system: securedInstructions(strict ? system : `${system}\nReturn only a JSON object with this structure: ${JSON.stringify(schema)}`),
        max_tokens: maxTokens,
        messages: [{ role: "user", content: images.length ? [
          ...images.map((image) => ({ type: "image", source: { type: "base64", media_type: image.slice(5, image.indexOf(";")), data: image.slice(image.indexOf(",") + 1) } })),
          { type: "text", text: JSON.stringify(payload) },
        ] : JSON.stringify(payload) }],
        output_config: strict ? { effort, format: { type: "json_schema", schema } } : { effort },
      }),
      signal: AbortSignal.timeout(108_000),
    });
    body = await response.json();
  } catch (error) {
    if (error instanceof SyntaxError) throw modelError("invalid_output", "Brand generation returned an unreadable response. Your answers are saved.");
    throw modelError("model_timeout", "Brand generation timed out or lost its connection. Your answers are saved.");
  }
  if (!response.ok) {
    if (strict && response.status === 400 && /schema.*(?:complex|compil|unsupported)/i.test(body?.error?.message || "")) {
      throw modelError("schema_rejected", "Brand generation could not prepare its output format. Your answers are saved.");
    }
    if (response.status === 429) throw modelError("provider_limit", "Brand reasoning reached its usage limit. Your answers are saved. Try again shortly.");
    throw modelError(`provider_${response.status}`, "The reasoning connection could not complete this request. Check your connection in Integrations. Your answers are saved.");
  }
  if (body?.stop_reason === "max_tokens") throw modelError("output_limit", "Brand generation ran out of room to finish. Your answers are saved.");
  if (body?.stop_reason === "refusal") throw modelError("model_refusal", "Brand generation could not complete these materials. Your answers are saved.");
  try {
    const output = array(body?.content).filter((item) => item.type === "text").map((item) => item.text).join("").trim();
    const draft = JSON.parse(output.replace(/^```(?:json)?\s*|\s*```$/gi, ""));
    if (!draft || Array.isArray(draft) || typeof draft !== "object") throw new Error("Missing draft");
    return draft;
  } catch {
    throw modelError("invalid_output", "The assistant did not return a complete brand draft. Your answers are saved.");
  }
}

// ---- Designed mock-ups ---------------------------------------------------------------------------
// Each mock-up in "The brand in use" is composed by the model as HTML and CSS, then shown back to
// it as a screenshot so it can correct what it sees. The page keeps the result per mock-up.
const MOCKUP_FRAMES = {
  post: ["a square social post", "1:1"], ad: ["a wide display ad", "1200:628"], web: ["the top of a web page, inside a browser window", "16:9.4"],
  slide: ["a presentation slide", "16:9"], print: ["a portrait poster", "297:420"], email: ["the top of an email", "3:4"],
  phone: ["a phone screen; keep the top 8% clear for the status bar", "9:18.5"],
};
const LAYOUT_ROUNDS = 2;
const layoutSchema = object(strings("html", "rationale"));
const layoutSignature = (frame, study) => createHash("sha256").update(JSON.stringify([frame, study.format, study.headline, study.copy])).digest("hex");
const layoutImage = (value) => typeof value === "string" && value.length < 1_600_000 && /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(value) ? value : "";
// Model-written markup is also sanitised in the browser before it is shown; this removes the obvious.
const cleanLayout = (html) => String(html || "").slice(0, 30_000).replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<\/?(?:script|iframe|object|embed|link|meta|base|form)\b[^>]*>/gi, "")
  .replace(/\son\w+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "").replace(/@import[^;]+;/gi, "").replace(/url\s*\((?!\s*['"]?#)[^)]*\)/gi, "none").trim();

const LAYOUT_RULES = `Return html: one <style> element followed by one root <div class="piece">. Nothing else: no <html>, <head>, <body>, scripts, links, external files, url() or @import.
- The root fills its box exactly: width:100%; height:100%; position:relative; overflow:hidden. The box has the proportions given in the brief.
- Size everything in cqw (100cqw is the width of the piece), so the piece scales. Use px only for hairlines.
- Colours: only var(--paper), var(--ink), var(--accent), var(--primary), and color-mix() of them. Fonts: var(--display-font) for headlines, var(--body-font) for the rest.
- The picture: <img data-slot="picture" alt=""> with no src; the page supplies it. You may use it more than once, crop it with object-fit and object-position, mask it or let type run over it. If the brief says there is no picture, design with type, colour and drawn shapes only.
- The logo: <img data-slot="logo" alt=""> with no src, exactly once, clearly visible, never stretched, recoloured or covered. The supplied logo is the version made for light backgrounds: set it on the paper colour or another light, calm area, and give it a height and width:auto.
- Use the exact headline and copy from the brief, every word. You choose the line breaks (<br>), the scale and which words to stress. Never break or hyphenate a word. Every word must be fully visible inside the piece and easy to read against what is behind it.
- Shapes, rules and patterns may be drawn with elements or inline SVG. No animation.`;

const LAYOUT_DESIGN = `You are the art director designing one finished piece for a brand. Compose it the way an excellent designer would for this exact brand, audience and format: one clear idea, strong hierarchy, real contrast of scale, deliberate use of space, and a composition that could not belong to any other brand. Do not produce the default arrangement of logo on top, picture in the middle and text underneath unless the brand's own rules demand it.
Follow the brand's written layout and type rules in the brief. When styleReferences is given, the piece must visibly follow it: take its principles of composition, proportion, rhythm and ornament, without copying a specific work. Attached images, when present, are the picture that will fill the picture slot (compose around its subject) followed by reference images that set the taste.
${LAYOUT_RULES}
Also return rationale: one sentence on the idea behind the composition.`;

const LAYOUT_REVISE = `You are the art director reviewing your own layout. The attached image is a screenshot of currentHtml exactly as it renders. Judge what you see, not what the code intends. Look for: words cut off, overflowing or overlapping; text that is hard to read over the picture; awkward line breaks; a logo that is lost, tiny or crowded; dead or cramped areas; a weak focal point; a result that looks generic or does not follow styleReferences. Fix every problem you see and push the composition further. If it is already excellent, return it unchanged.
${LAYOUT_RULES}
Also return rationale: one sentence on what you changed and why.`;

// headline and copy travel with the layout so the page can tell when the words have since changed.
const layoutOf = (row, study) => ({ index: Number(row.slot), frame: row.frame, html: row.html, round: Number(row.round), final: Number(row.round) >= LAYOUT_ROUNDS, headline: study.headline, copy: study.copy });

async function savedLayouts(database, userId, projectId, system) {
  await ensureBuilderTables(database);
  const { rows } = await database.query("SELECT slot, frame, signature, html, round FROM market_agent_brand_layouts WHERE user_id=$1 AND project_id=$2", [userId, projectId]);
  // A layout is kept only while the words it was designed for are still the words of the piece.
  return rows.filter((row) => {
    const study = system?.design?.applications?.[row.slot];
    return study && layoutSignature(row.frame, study) === row.signature;
  }).map((row) => layoutOf(row, system.design.applications[row.slot]));
}

async function designMockup(account, projectId, body, database, env) {
  await ensureBuilderTables(database);
  const saved = await readSavedBrand(database, account.userId, projectId, env);
  const system = publicationSystem(saved, Number(body.version));
  const index = Number(body.index);
  const study = Number.isInteger(index) && system?.design?.applications?.[index];
  const frame = Object.hasOwn(MOCKUP_FRAMES, body.frame) ? body.frame : "";
  if (!study || !frame) throw fail("Choose a mock-up from the saved brand.");
  const signature = layoutSignature(frame, study);
  const { rows: [row] } = await database.query("SELECT slot, frame, signature, html, round FROM market_agent_brand_layouts WHERE user_id=$1 AND project_id=$2 AND slot=$3", [account.userId, projectId, index]);
  const current = row?.signature === signature ? row : null;
  const fresh = body.fresh === true;
  const screenshot = layoutImage(body.screenshot);
  if (current && !fresh && (!screenshot || current.round >= LAYOUT_ROUNDS)) return { layout: layoutOf(current, study) };
  if (!current && !fresh && !behaviorEnabled(env, "brand.automaticArtwork")) return { layout: null };
  const accessEnv = await loadUserApiEnv(account.userId, env, { brandBuilder: true });
  if (!providerFor(accessEnv, "brand.guidelines")) throw fail("Connect a reasoning API in Integrations to design mock-ups.", 402);
  const revising = Boolean(current && screenshot && !fresh);
  const picture = layoutImage(body.picture);
  const design = system.design;
  const brief = {
    brand: system.name, idea: system.idea, piece: study.format, shownAs: MOCKUP_FRAMES[frame][0], proportions: MOCKUP_FRAMES[frame][1],
    audience: study.audience, whereTheySeeIt: study.context, headline: study.headline, copy: study.copy, ruleThisPieceShows: study.rule,
    styleReferences: styleReference(saved) || undefined, visualStyle: design.style, direction: design.rationale, composition: design.composition,
    typography: design.typography, palette: design.palette, colours: { paper: system.theme?.paper, ink: system.theme?.ink, accent: system.theme?.accent },
    picture: picture ? study.scene || "attached" : "none",
  };
  const result = await draftBrandWithModel({
    task: "brand.guidelines", system: revising ? LAYOUT_REVISE : LAYOUT_DESIGN, payload: revising ? { brief, currentHtml: current.html } : brief,
    schema: layoutSchema, maxTokens: 8000, effort: "medium",
    images: revising ? [screenshot] : [picture, ...array(body.references).map(layoutImage).slice(0, 2)].filter(Boolean),
  }, accessEnv);
  const html = cleanLayout(result.html);
  if (!/<div/i.test(html)) throw fail("The mock-up design came back empty. Try again.");
  const round = revising ? Number(current.round) + 1 : 0;
  const { rows: [stored] } = await database.query(
    `INSERT INTO market_agent_brand_layouts (user_id, project_id, slot, frame, signature, html, round) VALUES ($1,$2,$3,$4,$5,$6,$7)
      ON CONFLICT (user_id, project_id, slot) DO UPDATE SET frame=EXCLUDED.frame, signature=EXCLUDED.signature, html=EXCLUDED.html, round=EXCLUDED.round, updated_at=NOW()
      RETURNING slot, frame, signature, html, round`,
    [account.userId, projectId, index, frame, signature, html, round],
  );
  return { layout: layoutOf(stored, study), rationale: clean(result.rationale, 400) };
}

async function reason(action, account, workspace, data, body, database, env) {
  const accessEnv = await loadUserApiEnv(account.userId, env, { brandBuilder: true });
  if (!providerFor(accessEnv, "brand.foundation")) throw fail("Connect a reasoning API in Integrations to draft your brand.", 402);
  const methods = await readMethods(database);
  const project = {
    name: workspace.name,
    description: clean(workspace.description, 2000),
    creatorNotes: clean(workspace.notes, 1200),
    manifesto: clean(workspace.manifesto, 1200),
    constraints: clean(workspace.guardrails, 1400),
    visual: cleanObject(workspace.brand, ["primaryColor", "secondaryColor", "accentColor", "typography", "lookAndFeel", "logoName"]),
  };
  if (action === "draft-guided") {
    const guide = data.guide;
    const brief = guideBrief(guide);
    const sourceBrief = [guide.background, ...guide.answers.filter(({ topic }) => ["project", "change"].includes(topic)).map(({ answer }) => answer)].join("\n");
    await consumeAiUsage(account.userId, "agent", accessEnv, env);
    const sources = await readBrandBuilderSources(workspace, sourceBrief, accessEnv, { identityOnly: true });
    const feedback = relevantBrandLessons(data.memory, { context: "Brand Bible", direction: brief });
    const candidate = await draftWithFeedback({
      task: "brand.foundation",
      system: assembleSystemPrompt(accessEnv, "studio.composeFoundation"),
      payload: {
        creatorAnswers: ownerAnswers(data, guide), previousBrief: guide.background, project, sources, relationships, feedback,
        previous: data.draft.foundation || data.pendingFoundation?.foundation || null,
        previousDirection: data.draft.discovery?.directions.find((item) => item.id === data.draft.directionId) || null,
        corrections: data.draft.corrections,
        methods: methods.filter(({ section }) => ["reality", "purpose", "character", "idea", "boundaries", "narrative", "visual", "art"].includes(section)),
      },
      schema: guidedDraftSchema, maxTokens: 6600,
    }, accessEnv, feedback, (value) => [
      { section: "purpose", text: `${value.foundation?.origin} ${value.foundation?.belief} ${value.foundation?.commitment}` },
      { section: "character", text: value.foundation?.character },
      ...previewLines(cleanPreview(value.direction?.preview)),
    ], (value) => normalizeGuidedDraft(value, brief, sources, data.draft.corrections));
    data.guide = { ...guide, status: "building", candidate };
    return;
  }
  const candidate = body.section ? null : data.guide?.candidate;
  const draft = candidate || data.draft;
  const direction = draft.discovery?.directions.find((item) => item.id === draft.directionId);
  if (!draft.foundation || !direction) throw fail("Answer the questions in the Studio to build your brand.", 409);
  const note = clean(body.note, 2000);
  const editedSection = sectionFor(body.section);
  const previous = draft.system?.sections.find((entry) => entry.id === editedSection?.id);
  const pinnedArt = draft.discovery.directions.find((item) => item.id === draft.artDirectionId);
  const corrections = { ...draft.corrections };
  if (editedSection && note) delete corrections[editedSection.id];
  const feedback = relevantBrandLessons(data.memory, { section: editedSection?.id, context: clean(body.context, 80), direction: note });
  await consumeAiUsage(account.userId, "agent", accessEnv, env);
  const discovery = draft.foundation && !draft.discovery.marketSearched
    ? { ...draft.discovery, marketSearched: true, sources: await readBrandBuilderSources(workspace, "", accessEnv, {
      projectSources: draft.discovery.sources.filter((source) => source.kind === "project"),
      researchDirection: `${draft.discovery.reality} ${direction.thesis} ${direction.proof}`,
    }) }
    : draft.discovery;
  const payload = {
    project, brief: draft.brief, creatorAnswers: ownerAnswers(data), vocabulary: draft.vocabulary || null, foundation: draft.foundation, axis: discovery.axis, relationships, direction, sources: discovery.sources,
    previousAudience: clean(workspace.segmentation || workspace.audience, 1200), previousPositioning: clean(workspace.positioning, 1200),
    savedBrandVoice: clean(workspace.voice, 2000),
    corrections, feedback, pinnedArt: pinnedArt ? { theme: pinnedArt.theme, imageDirection: pinnedArt.preview.imagery } : null,
    ownerMethods: methods, note, previous: data.draft.system, requestedSection: editedSection?.id || "",
  };
  const draftForValidation = { ...draft, discovery, corrections };
  const chosenDirection = pinnedArt || direction;
  const visualEdit = ["visual", "art", "design"].includes(editedSection?.id);
  const materials = (candidate || visualEdit) && brandDesignMaterials(workspace, (await listProjectAssets(account.userId, workspace.id, env)
    .catch(() => ({ assets: [] }))).assets);
  const designTheme = materials && normalizeBrandTheme(useSavedBrandColors(chosenDirection.theme, materials.palette), chosenDirection.theme);
  // `bible` is the finished Brand Bible the guidelines must agree with: its rules, audiences and words.
  const prepareDesign = (bible = draft.system && bibleBrief(draft.system, draft.vocabulary)) => draftWithFeedback({
    task: "brand.guidelines",
    system: assembleSystemPrompt(accessEnv, "studio.composeGuidelines"),
    payload: { project, creatorAnswers: payload.creatorAnswers, foundation: draft.foundation, direction: chosenDirection, materials, theme: designTheme, note, bible: bible || null },
    schema: visualSchema, maxTokens: 6000, effort: "low",
  }, accessEnv, feedback, (value) => [
    { section: "visual", text: `${value.style} ${value.rationale}` },
    { section: "art", text: Object.values(value.photography || {}).join(" ") },
  ], (value) => {
    const design = normalizeVisualGuide(value, materials, designTheme);
    if (!visualGuideIsComplete(design, materials)) throw incompleteDraft(["Complete the visual rules, exact type scale, palette uses, two distinct visual applications, and at least one grounded reference if available."]);
    const problems = visualGuideProblems(design, array(bible?.audiences).map(({ audience }) => audience));
    if (problems.length) throw incompleteDraft(problems);
    requireBrandEditorialScope([
      design.style, design.rationale, ...Object.values(design.logo), ...Object.values(design.photography), ...Object.values(design.composition), ...Object.values(design.motion),
      ...design.palette.map(({ use }) => use), ...design.references.map(({ observation }) => observation), ...design.applications.map(({ rule }) => rule),
    ], design.applications.map(({ headline, copy }) => `${headline}\n${copy}`));
    return design;
  });
  const chapterLines = (value) => [
    { section: "purpose", text: value.mission || "" },
    { section: "narrative", text: value.manifesto || "" },
    ...array(value.sections)
    .filter((entry) => entry && identifier(entry.id))
    .filter(({ id }) => editedSection ? identifier(id) === editedSection.id : !["boundaries", "test", "governance"].includes(identifier(id)))
    .map(({ id, text, example }) => ({ section: identifier(id), text: `${text} ${example}` })),
  ];
  const expressionLines = (value) => array(value.faces).filter((entry) => ["first", "second", "both"].includes(identifier(entry?.face)))
    .flatMap(({ preview }) => previewLines(cleanPreview(preview)));
  let system;
  if (candidate) {
    // The Brand Bible is written first. The Semantic Cube and the visual guidelines are then written
    // against it, so a rule set in the Bible is never contradicted by the other two.
    const bible = await draftWithFeedback({
      task: "brand.bible",
      system: assembleSystemPrompt(accessEnv, "studio.composeBible"),
      payload: { ...payload, materials }, schema: bibleSchema, maxTokens: 8500, effort: "low",
    }, accessEnv, feedback, chapterLines, (value) => normalizeBrandBible(value, draftForValidation, chosenDirection, { publication: true, env: accessEnv }));
    const agreed = bibleBrief(bible, draft.vocabulary);
    const [expression, design] = await Promise.all([
      draftWithFeedback({
        task: "brand.cube",
        system: assembleSystemPrompt(accessEnv, "studio.composeCube"),
        payload: { project, creatorAnswers: payload.creatorAnswers, foundation: draft.foundation, relationships, direction: chosenDirection, bible: agreed },
        schema: semanticSchema, maxTokens: 6500, effort: "low",
      }, accessEnv, feedback, expressionLines, (value) => normalizeBrandExpression(value, draftForValidation, true)),
      prepareDesign(agreed),
    ]);
    // One checklist: the Bible's questions are the ones used everywhere.
    system = { ...bible, ...expression, checks: bible.checks || expression.checks, design, theme: { ...designTheme, direction: design.rationale },
      openDecisions: mergeDecisions(draft.foundation, ["Brand Bible", bible.openDecisions], ["Visual guidelines", design.openDecisions]) };
  } else {
    const [revised, design] = await Promise.all([
      draftWithFeedback({
        task: "brand.revision",
        system: assembleSystemPrompt(accessEnv, "studio.composeRevision"),
        payload, schema: systemSchema, maxTokens: 13_000,
      }, accessEnv, feedback, (value) => [...chapterLines(value), ...expressionLines(value)],
        (value) => normalizeBrandSystem(value, draftForValidation, chosenDirection, { checkManifesto: !editedSection || editedSection.id === "purpose", env: accessEnv })),
      visualEdit ? prepareDesign() : draft.system?.design,
    ]);
    system = { ...revised, design, checks: revised.checks?.length ? revised.checks : draft.system?.checks || [],
      openDecisions: editedSection ? draft.system?.openDecisions || [] : mergeDecisions(draft.foundation, ["Brand Bible", revised.openDecisions], ["Visual guidelines", design?.openDecisions]) };
  }
  if (editedSection && draft.system) {
    system.review = draft.system.review;
    if (visualEdit) system.theme = { ...designTheme, direction: system.design.rationale };
    system.sections = system.sections.map((entry) => entry.id === editedSection.id ? entry : draft.system.sections.find((item) => item.id === entry.id));
    if (editedSection.id !== "idea") system.idea = draft.system.idea;
    if (editedSection.id !== "naming") system.name = draft.system.name;
    if (draft.system.messaging && !["naming", "idea", "audience", "positioning", "narrative"].includes(editedSection.id)) system.messaging = draft.system.messaging;
    if (editedSection.id !== "purpose") {
      system.mission = draft.system.mission;
      system.manifesto = draft.system.manifesto;
    }
    if (!["visual", "art", "design"].includes(editedSection.id)) {
      system.theme = draft.system.theme;
      system.guidelines = draft.system.guidelines;
      system.guidelineMeanings = draft.system.guidelineMeanings;
    }
    if (draft.system.design || ["Strategy", "Practice"].includes(editedSection.group)) {
      system.faces = draft.system.faces;
      system.words = draft.system.words;
      system.depth = draft.system.depth;
    }
    const replacement = system.sections.find((entry) => entry.id === editedSection.id);
    if (previous && note && (previous.text !== replacement.text || previous.example !== replacement.example)) {
      rememberRevision(data, previous, replacement, note, new Date().toISOString());
    }
  }
  if (candidate) {
    const { candidate: built, ...guide } = data.guide;
    const correction = guide.answers.slice(guide.startIndex).find(({ topic }) => topic === "change")?.answer;
    const earlier = data.draft.foundation;
    if (correction && earlier && earlier.belief !== built.foundation.belief) {
      rememberRevision(data, { id: "purpose", text: earlier.belief }, { text: built.foundation.belief }, correction, new Date().toISOString());
    }
    data.guide = { ...guide, status: "done" };
    data.pendingFoundation = null;
  }
  data.draft = { ...draft, discovery, corrections, system, dirty: true, builtAt: new Date().toISOString(), reviewed: editedSection ? brandChaptersAfterEdit(draft.reviewed, editedSection.id) : [] };
}

function brandPatch(system, workspace) {
  const textFor = (id) => system.sections.find((chapter) => chapter.id === id)?.text || "";
  return {
    segmentation: textFor("audience"), audience: textFor("audience"),
    positioning: textFor("positioning"), valueProposition: textFor("positioning"),
    manifesto: system.manifesto || textFor("purpose"), voice: textFor("voice"),
    brand: {
      ...paletteUpdates(system, workspace),
      lookAndFeel: system.theme.direction, photographyStyle: system.guidelines.imagery,
    },
  };
}

function publicationSystem(data, version) {
  return version === 0 ? data?.draft?.system : data?.approved?.version === version ? data.approved.system : null;
}

function brandStudyArtwork(system, index) {
  if (!system) return null;
  const design = system?.design;
  const logo = LOGO_CONCEPTS.find((item) => item.index === index);
  const { base, style } = artworkSlot(index);
  const reference = base === PHOTOGRAPHY_INDEX;
  // What the picture must show, written for an image model, and what the product actually does.
  const product = system.sections?.find(({ id }) => id === "reality")?.text || "";
  const pictured = logo ? { format: logo.name, headline: system.name, rule: logo.direction, layout: "split", artworkKind: "vector" }
    : index === STORYBOARD_INDEX ? design?.motion?.transition ? {
      format: "Motion storyboard", headline: "A storyboard of four numbered frames, read left to right, showing one brand transition from its first moment to its last.",
      copy: [design.motion.transition, design.motion.timing].filter(Boolean).join(" "),
      rule: "Draw four equal frames in one row with thin borders and the numerals 1 to 4 beneath them. Each frame is one clean, complete picture of the same scene a moment later. Show the change through the picture itself (closer, brighter, more revealed). Do not draw wipe lines, seams, bands, panel edges, overlays or interface elements inside a frame. No other text. Avoid: " + (design.motion.avoid || "abrupt effects"),
      layout: "poster", artworkKind: "illustration",
    } : null
    : reference ? { format: "Imagery example", headline: system.idea, copy: system.guidelines?.imagery, rule: design?.photography?.subject, layout: "poster",
      scene: design?.photography?.scene, avoidInScene: design?.photography?.avoid }
      : design?.applications?.[base];
  if (!pictured) return null;
  const twoStyles = !logo && index !== STORYBOARD_INDEX && (reference || brandStudyFormat(pictured) === "png");
  if (style === "illustration" && !twoStyles) return null;
  const study = twoStyles ? { ...pictured, artworkKind: style, product } : pictured;
  const signature = createHash("sha256").update(JSON.stringify([index, system.name, system.idea, system.theme, design?.style, design?.palette, design?.photography, study])).digest("hex");
  return { study, signature, logo };
}

function publicationArtworkIndices(system) {
  return system ? [...(system.design?.applications || []).flatMap((_, index) => [index, illustrationIndex(index)]).filter((index) => brandStudyArtwork(system, index)), PHOTOGRAPHY_INDEX, illustrationIndex(PHOTOGRAPHY_INDEX), ...(system.design?.motion?.transition ? [STORYBOARD_INDEX] : []), ...LOGO_CONCEPTS.map(({ index }) => index)] : [];
}

// The pictures made for this brand book. A picture made for an earlier draft is kept for the same
// place in the rewritten draft, so rebuilding does not pay for new pictures; "Regenerate" replaces one.
async function savedArtwork(userId, projectId, system, env) {
  const entries = publicationArtworkIndices(system).map((slot) => ({ slot, signature: brandStudyArtwork(system, slot).signature }));
  await rememberArtworkSlots(userId, projectId, entries, env);
  const jobs = await brandArtworkJobs(userId, projectId, entries.map(({ signature }) => signature), env);
  const made = new Set(jobs.map(({ signature }) => signature));
  const kept = await reusableBrandArtwork(userId, projectId, entries.filter(({ signature }) => !made.has(signature)).map(({ slot }) => slot), env);
  const signatures = new Map(entries.map(({ slot, signature }) => [slot, signature]));
  return [...jobs.map((entry) => ({ ...entry, index: entries.find(({ signature }) => signature === entry.signature)?.slot })),
    ...kept.map(({ slot, format, job }) => ({ signature: signatures.get(slot), format, job, index: slot }))];
}

export function missingArtworkSlots(system, workspace, assets) {
  if (!system) return [];
  const candidates = brandArtworkCandidates(workspace, assets);
  const assigned = selectStudyReferences(system, candidates);
  const studies = system.design?.applications || [];
  // A picture study gets a realistic and an illustrated version, for the owner to choose between.
  const slots = studies.flatMap((study, index) => assigned[index] ? [] : brandStudyFormat(study) === "svg" ? [{ index, format: "svg" }]
    : [{ index, format: "png" }, { index: illustrationIndex(index), format: "png" }]);
  if (!selectPhotographyReference(system, candidates)) {
    slots.push({ index: PHOTOGRAPHY_INDEX, format: "png" }, { index: illustrationIndex(PHOTOGRAPHY_INDEX), format: "png" });
  }
  if (system.design?.motion?.transition) slots.push({ index: STORYBOARD_INDEX, format: "png" });
  if (!publicationLogos(workspace.brand).length && !libraryBrandLogo(workspace, assets)) {
    slots.push(...LOGO_CONCEPTS.map(({ index }) => ({ index, format: "svg" })));
  }
  return slots.map((slot) => ({ ...slot, signature: brandStudyArtwork(system, slot.index).signature }));
}

export function buildStudyArtworkPrompt(system, study, format, logo, env) {
  const vector = format === "svg";
  const art = system.design;
  return logo ? instruction(env, "studio.logoConcept", {
    conceptDirection: instruction(env, "studio.logoDirection." + logo.name.toLowerCase()),
    brandDetails: JSON.stringify({ name: system.name, idea: system.idea, visualDirection: system.theme.direction, colors: art?.palette, style: art?.style }),
  })
    : instruction(env, "studio.artwork", {
      mediaDirection: vector ? instruction(env, "studio.vectorDirection") : instruction(env, "studio.rasterDirection", {
        format: study.artworkKind === "illustration" ? "illustration, drawn or painted in one distinct hand" : "photorealistic image; an imagined scene is still rendered as if a camera had been there",
      }),
      brandDetails: JSON.stringify({ whatTheBrandDoes: study.product, scene: study.scene, mustNotShow: study.avoidInScene, brand: system.name, idea: system.idea, style: art?.style, direction: art?.rationale || system.theme.direction, colors: art?.palette, photography: art?.photography, composition: art?.composition, use: study.format, subject: [study.headline, study.copy].filter(Boolean).join(" "), rule: study.rule }),
    });
}

async function createStudyArtwork(account, workspace, data, body, accessEnv, { defer = false, automatic = false } = {}) {
  const system = publicationSystem(data, Number(body.version));
  const index = Number(body.index);
  const target = Number.isInteger(index) && brandStudyArtwork(system, index);
  if (!target || !["png", "svg"].includes(body.format)) throw fail("Choose a brand artwork slot and image format.");
  const { study, signature, logo } = target;
  if (logo && body.format !== "svg") throw fail("Logo concepts use the editable SVG format.");
  const vector = body.format === "svg";
  const prompt = buildStudyArtworkPrompt(system, study, body.format, logo, accessEnv);
  const job = await generateBrandArtwork(account.userId, { projectId: workspace.id, sourceAssetId: vector ? "" : body.sourceAssetId }, accessEnv, {
    signature, slot: index, format: body.format, prompt, title: logo ? `${logo.name} logo concept` : `${study.format} · ${vector ? "Vector study" : "Image study"}`, automatic,
    aspectRatio: study.layout === "poster" ? "3:2" : "1:1",
  }, { defer });
  return { index, format: body.format, job };
}

async function fillStudyArtwork(account, workspace, data, version, env, { inlineFallback = true } = {}) {
  const system = publicationSystem(data, version);
  if (!system || !behaviorEnabled(env, "brand.automaticArtwork")) return { generated: [], issue: "" };
  const { assets } = await listProjectAssets(account.userId, workspace.id, env);
  const slots = missingArtworkSlots(system, workspace, assets).map((slot) => ({ ...slot, version }));
  const previous = await savedArtwork(account.userId, workspace.id, system, env);
  const missing = slots.filter((slot) => !previous.some(({ signature, format, job }) => signature === slot.signature && format === slot.format
    && ["complete", "running", "failed"].includes(job.status)));
  if (!missing.length) return { generated: [], issue: "" };
  const accessEnv = await loadUserApiEnv(account.userId, env);
  const defer = backgroundQueueEnabled(env);
  const outcomes = await Promise.allSettled(missing.map((study) => createStudyArtwork(account, workspace, data, study, accessEnv, { defer, automatic: true })));
  const generated = outcomes.flatMap((entry) => entry.status === "fulfilled" ? [entry.value] : []);
  const wakes = generated.filter(({ job }) => job.status === "approved").map(({ job }) => ({
    type: "brand-artwork", userId: account.userId, projectId: workspace.id, jobId: job.id, scheduledAt: job.approvedAt,
  }));
  if (wakes.length) {
    try { await enqueueBackgroundWakes(wakes, env); }
    catch (error) {
      if (!inlineFallback) throw error;
      await Promise.all(wakes.map((wake) => runBrandArtworkWake(wake, env)));
    }
  }
  const rejected = outcomes.find((entry) => entry.status === "rejected");
  return { generated, issue: rejected ? rejected.reason?.message || "Some artwork could not be generated." : "" };
}

export async function runBrandArtworkWake(wake, env = process.env) {
  const { userId, projectId, jobId } = wake;
  if (!userId || !projectId || !jobId) return;
  const accessEnv = await loadUserApiEnv(userId, env);
  await runQueuedBrandArtworkJob(wake, accessEnv, async (signature) => {
    const workspace = await loadProjectForSectorResearch(userId, projectId, env).catch((error) => {
      if (error.statusCode === 404) return;
      throw error;
    });
    if (!workspace || !behaviorEnabled(accessEnv, "brand.automaticArtwork")) return false;
    const [saved, { assets }] = await Promise.all([
      readSavedBrand(getPool(env), userId, projectId, accessEnv), listProjectAssets(userId, projectId, env),
    ]);
    return [saved.draft?.system, saved.approved?.system].some((system) => missingArtworkSlots(system, workspace, assets).some((slot) => slot.signature === signature));
  });
}

export async function brandBuilderRequest(account, projectId, body = {}, env = process.env) {
  if (!projectId || projectId.length > 200) throw fail("Choose a saved project first.", 400);
  env = await withAiSettings(env);
  const database = getPool(env);
  const action = body.action || "read";
  if (action === "read") return readSavedBrand(database, account.userId, projectId, env);
  const workspace = await loadProjectForSectorResearch(account.userId, projectId, env);
  if (action === "read-artwork") {
    const [saved, { assets }] = await Promise.all([
      readSavedBrand(database, account.userId, projectId, env), listProjectAssets(account.userId, projectId, env),
    ]);
    const system = publicationSystem(saved, Number(body.version));
    const jobs = system ? await savedArtwork(account.userId, projectId, system, env) : [];
    return { candidates: brandArtworkCandidates(workspace, assets), suppliedLogo: libraryBrandLogo(workspace, assets), generated: jobs.map(({ index, format, job }) => ({ index, format, job })),
      layouts: await savedLayouts(database, account.userId, projectId, system) };
  }
  if (action === "design-mockup") {
    return designMockup(account, projectId, body, database, env);
  }
  await ensureBuilderTables(database);
  const { rows } = await database.query("SELECT revision, data FROM market_agent_brand_builds WHERE user_id = $1 AND project_id = $2", [account.userId, projectId]);
  const revision = Number(rows[0]?.revision || 0);
  const data = rows[0]?.data || emptyBrandBuild();
  const guide = currentBrandGuide(data, env);
  if (body.revision !== revision) throw fail("This draft changed in another tab. Reload the latest version.", 409);
  if (action === "adopt-logo") {
    const system = publicationSystem(data, Number(body.version));
    const option = brandStudyArtwork(system, Number(body.index));
    const jobId = clean(body.jobId, 100);
    if (!option?.logo || !jobId) throw fail("Choose a finished logo concept.");
    const { assets } = await listProjectAssets(account.userId, projectId, env);
    if (publicationLogos(workspace.brand).length || libraryBrandLogo(workspace, assets)) throw fail("A logo is already saved for this brand.", 409);
    return adoptGeneratedBrandLogo({ userId: account.userId, workspace, jobId, signature: option.signature, name: system.name + " " + option.logo.name }, env);
  }
  if (action === "fill-artwork") return fillStudyArtwork(account, workspace, data, Number(body.version), env);
  if (action === "generate-artwork") {
    if (LOGO_CONCEPTS.some(({ index }) => index === Number(body.index))) {
      const { assets } = await listProjectAssets(account.userId, projectId, env);
      if (publicationLogos(workspace.brand).length || libraryBrandLogo(workspace, assets)) throw fail("A logo is already saved for this brand.", 409);
    }
    return createStudyArtwork(account, workspace, data, body, await loadUserApiEnv(account.userId, env));
  }
  const draft = data.draft;
  const at = new Date().toISOString();
  let projectUpdate = null;
  if (action === "answer") {
    data.guide = answerBrandQuestion(guide, body.question, body.answer, env);
  } else if (action === "continue-guide" || action === "rewrite-brand") {
    if (!draft.system) throw fail("Build your first draft in the Studio.", 409);
    if (guide && guide.status !== "done") throw fail("Continue from your saved question.", 409);
    const previous = guide || startGuide(data, env);
    const revisionQuestion = instruction(env, "studio.question.revision");
    const next = action === "rewrite-brand" ? finishedQuestions : { status: "question", topic: "change", question: revisionQuestion };
    const proposal = action === "rewrite-brand" ? draft.system.review?.[body.reviewIndex]?.proposal : "";
    const answers = proposal ? [...previous.answers, { topic: "change", question: revisionQuestion, answer: proposal }] : previous.answers;
    data.guide = { ...previous, ...next, answers, flow: "revision", startIndex: previous.answers.length };
  } else if (action === "return-to-draft") {
    if (!draft.system || !guide) throw fail("There is no saved brand to return to.", 409);
    const { candidate, ...saved } = guide;
    data.guide = { ...saved, status: "done", topic: "", question: "", answers: saved.answers.slice(0, saved.startIndex) };
  } else if (action === "draft-guided" || action === "draft-system") {
    const memory = data.memory;
    if (action === "draft-guided") {
      if (guide?.status !== "ready") throw fail("Answer the current question before building your brand.", 409);
      data.guide = guide;
    }
    if (action === "draft-system" && !body.section && guide?.status !== "building") throw fail("Build your brand from the Studio first.", 409);
    if (action === "draft-system" && body.section && (!sectionFor(body.section) || !draft.system)) throw fail("Choose a section from the saved draft.", 409);
    await reason(action, account, workspace, data, body, database, env);
    if (data.approved && memory !== data.memory) projectUpdate = {};
  } else if (action === "edit-section") {
    const section = sectionFor(body.section);
    const previous = draft.system?.sections.find((item) => item.id === section?.id);
    const edit = cleanObject(body, ["text", "example"], 2200);
    if (!section || !previous || !edit.text || !edit.example) throw fail("Add the revised text and example.");
    const identity = section.id === "purpose" ? {
      ...(hasText(body.mission) ? { mission: clean(body.mission, 300) } : {}),
      ...(hasText(body.manifesto) ? { manifesto: clean(body.manifesto, 4000) } : {}),
    } : {};
    draft.corrections = { ...draft.corrections, [section.id]: { ...draft.corrections?.[section.id], ...edit, ...identity } };
    Object.assign(draft.system, identity);
    draft.system.sections = draft.system.sections.map((item) => item.id === section.id ? { ...item, ...edit, sourceIds: [] } : item);
    if (section.id === "idea") draft.system.idea = clean(edit.text, 260);
    draft.reviewed = brandChaptersAfterEdit(draft.reviewed, section.id);
    draft.dirty = true;
    const reasonText = clean(body.reason, 800);
    if (reasonText && (previous.text !== edit.text || previous.example !== edit.example)) rememberRevision(data, previous, edit, reasonText, at);
    if (data.approved && reasonText) projectUpdate = {};
  } else if (action === "edit-entry") {
    // One written entry of the Brand Bible or the visual guidelines, corrected by hand.
    const target = brandEntry(draft.system, body.path);
    const value = clean(body.value, 4000);
    if (!target || !value) throw fail("Choose an entry from the saved draft and add its new text.");
    const previous = target.read();
    if (previous !== value) {
      target.write(value);
      if (body.path === "mission" || body.path === "manifesto") {
        draft.corrections = { ...draft.corrections, purpose: { ...draft.corrections?.purpose, [body.path]: value } };
      }
      draft.dirty = true;
      // Every saved correction is remembered, so later drafts follow it.
      const scope = { section: "", context: clean(target.label, 80), reason: clean(body.reason, 800) || "Corrected by hand", at };
      data.memory = [
        { ...scope, id: randomUUID(), verdict: "keep", example: value.slice(0, 2200) },
        ...(previous ? [{ ...scope, id: randomUUID(), verdict: "avoid", example: previous.slice(0, 2200) }] : []),
        ...data.memory,
      ].slice(0, 150);
      if (data.approved) projectUpdate = {};
    }
  } else if (action === "add-logo-variant") {
    // A logo version the creative director proposed, drawn from the existing logo in the browser.
    const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(body.dataUrl || ""));
    const bytes = match && Buffer.from(match[1], "base64");
    const name = clean(body.name, 120);
    const existing = array(workspace.brand?.logoVariants);
    if (!bytes || bytes.length > 1024 * 1024 || !name || !["dark", "light", "email", "icon", "other"].includes(body.usage)) throw fail("This logo version could not be added.");
    if (existing.length >= 10) throw fail("This brand already has ten logo versions. Remove one in Sources & assets first.");
    const origin = existing.map(({ url }) => { try { return new URL(url).origin; } catch { return ""; } }).find((value) => /^https?:/.test(value));
    const pathname = `market-agent-assets/${encodeURIComponent(account.userId)}/${encodeURIComponent(projectId)}/brand-logos/${randomUUID()}.png`;
    const url = createBrandLogoAccessUrl({ userId: account.userId, projectId, pathname, origin }, env);
    await put(pathname, bytes, { access: "private", addRandomSuffix: false, contentType: "image/png" });
    projectUpdate = {
      brand: { logoVariants: [...existing, { id: randomUUID(), name, usage: body.usage, url, createdAt: at }] },
      protectedFields: [...new Set([...(workspace.protectedFields || []), "brand.logoVariants"])],
    };
  } else if (action === "set-study-picture") {
    // The owner puts a picture from the content library into a mock-up, or goes back to the generated one.
    const study = draft.system?.design?.applications?.[Number(body.index)];
    const id = clean(body.referenceId, 100);
    if (!study) throw fail("Choose a mock-up from the saved draft.");
    if (id) {
      const { assets } = await listProjectAssets(account.userId, projectId, env);
      const found = brandArtworkCandidates(workspace, assets).find((candidate) => candidate.id === id);
      if (!found) throw fail("That picture is no longer in the content library.");
      draft.system.design.references = [...array(draft.system.design.references).filter((entry) => entry.id !== id),
        { id, name: found.name, source: found.source, observation: found.role || "Chosen from the content library" }];
      study.referenceId = id;
    } else study.referenceId = "none";
    draft.dirty = true;
  } else if (action === "set-style") {
    // The look the owner wants, in words or as references. Used by the next draft, the pictures and the mock-up designs.
    data.styleReference = clean(body.value, 600);
  } else if (action === "choose-artwork") {
    // The owner picks the realistic or the illustrated version of one picture.
    const index = Number(body.index);
    if (!Number.isInteger(index) || index < PHOTOGRAPHY_INDEX || index >= 100 || !["photo", "illustration"].includes(body.style)) throw fail("Choose one of the two versions of a picture.");
    data.artChoices = { ...data.artChoices, [index]: body.style };
  } else if (action === "decide") {
    // The owner answers, or sets aside, a question the writer left open. Answers are used by every later draft.
    const open = array(draft.system?.openDecisions).find(({ id }) => id === body.id);
    if (!open) throw fail("This question is no longer open. Reload to see the current draft.", 409);
    const answer = clean(body.answer, 1200);
    draft.system.openDecisions = draft.system.openDecisions.filter(({ id }) => id !== open.id);
    if (answer) data.decisions = [{ question: open.question, answer, at }, ...array(data.decisions).filter(({ question }) => question !== open.question)].slice(0, 30);
  } else if (action === "add-reference") {
    const url = brandSourceUrl(clean(body.url, 600));
    if (!url || !/(^|\.)figma\.com$/i.test(new URL(url).hostname)) throw fail("Paste a link to a Figma file or frame.");
    data.hiddenReferences = array(data.hiddenReferences).filter((item) => item !== url);
    const sources = array(workspace.sources);
    if (!sources.some((source) => brandSourceUrl(source.url) === url)) {
      if (sources.length >= 40) throw fail("This project has reached its limit of sources. Remove one in Sources & assets first.");
      projectUpdate = { sources: [...sources, { id: randomUUID(), label: clean(body.label, 120) || "Figma reference", url }] };
    }
  } else if (action === "remove-reference") {
    const url = brandSourceUrl(clean(body.url, 600));
    if (!url) throw fail("Choose a reference to remove.");
    data.hiddenReferences = [...new Set([url, ...array(data.hiddenReferences)])].slice(0, 80);
  } else if (action === "remember") {
    const example = clean(body.example, 2200);
    const reasonText = clean(body.reason, 800);
    if (!example || !reasonText || !["keep", "avoid"].includes(body.verdict)) throw fail("Add an example and explain why it should be kept or avoided.");
    const existing = data.memory.find((item) => item.id === body.id);
    const lesson = { id: existing?.id || randomUUID(), section: sectionFor(body.section)?.id || "", context: clean(body.context, 80), verdict: body.verdict, example, reason: reasonText, at };
    data.memory = [lesson, ...data.memory.filter((item) => item.id !== lesson.id)].slice(0, 150);
    if (data.approved) projectUpdate = {};
  } else if (action === "forget") {
    data.memory = data.memory.filter((item) => item.id !== body.id);
    if (data.approved) projectUpdate = {};
  } else if (action === "approve") {
    if (!draft.foundation || !draft.system || !draft.dirty) throw fail("Build a complete brand draft before approving it.");
    const version = Number(data.approved?.version || 0) + 1;
    const by = account.email || "Project owner";
    const currentFocus = draft.discovery.directions.find((item) => item.id === draft.directionId).focus;
    // Answers to the "Before it goes out" questions, given when approving. Skipped questions are left out.
    const checks = array(body.checks).map((entry) => cleanObject(entry, ["question", "answer"], 1200))
      .filter(({ question, answer }) => question && answer).slice(0, 20);
    data.approved = { version, directionId: draft.directionId, by, at, system: draft.system, axis: draft.discovery.axis, sources: draft.discovery.sources, foundation: draft.foundation, checks };
    data.history = [{ version, by, at, idea: draft.system.idea }, ...data.history].slice(0, 40);
    const baseline = { face: currentFocus, context: "Default", reason: "Approved creative direction", author: by, at, version };
    data.focus = [baseline, ...data.focus].slice(0, 80);
    data.focusHistory = [baseline, ...(data.focusHistory || [])].slice(0, 150);
    draft.dirty = false;
    projectUpdate = brandPatch(draft.system, workspace);
    if (/^New project(?: \d+)?$/i.test(workspace.name)) projectUpdate.name = draft.system.name;
    projectUpdate.protectedFields = [...new Set([...(workspace.protectedFields || []), "segmentation", "audience", "positioning", "valueProposition", "manifesto", "voice", ...Object.keys(projectUpdate.brand).map((key) => `brand.${key}`)])];
  } else if (action === "focus") {
    const context = clean(body.context, 80);
    if (!data.approved || body.version !== data.approved.version || !context || !["first", "second", "both"].includes(body.face)) throw fail("Choose a usable face and context from the approved brand.");
    const focus = { face: body.face, context: brandContextKey(context) === "default" ? "Default" : context, reason: clean(body.reason, 360) || "Selected for this context", author: account.email || "Project owner", at, version: data.approved.version };
    data.focusHistory = [focus, ...(data.focusHistory || [])].slice(0, 150);
    data.focus = [focus, ...data.focus.filter((item) => item.version !== focus.version || brandContextKey(item.context) !== brandContextKey(context))].slice(0, 80);
    projectUpdate = {};
  } else {
    throw fail("Choose a valid brand action.", 400);
  }
  const saved = await saveBuild(database, account, projectId, revision, data, projectUpdate);
  if (action === "draft-system" && backgroundQueueEnabled(env)) {
    await fillStudyArtwork(account, workspace, saved, 0, env, { inlineFallback: false }).catch(() => undefined);
  }
  return clientBuild(saved, env);
}
