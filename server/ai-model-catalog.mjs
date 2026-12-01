const openai = ["OPENAI_MODEL", "AI_MODEL", "gpt-6.1-terra"];
const google = ["GOOGLE_MODEL", "gemini-3.8-flash"];
const anthropic = ["ANTHROPIC_MODEL", "claude-sonnet-5-5"];
const structured = { openai, google };
const text = { ...structured, anthropic };
const web = { openai: ["OPENAI_SECTOR_SEARCH_MODEL", "gpt-6-luna"], google };
const brand = { anthropic: ["ANTHROPIC_BRAND_MODEL", "claude-opus-5-5"], ...structured };

export const modelTasks = Object.fromEntries([
  ["agent.run", "Agent", "Standard agent run", text],
  ["assistant.reply", "Assistant", "Project conversation", text],
  ["assistant.setup", "Assistant", "Guided setup", { openai: ["STARTER_OPENAI_MODEL", "gpt-6-luna"] }],
  ["project_interface_actions", "Assistant", "Workspace edits", structured],
  ["assistant.utility", "Assistant", "Low-cost workspace edits", { openai: ["OPENAI_UTILITY_MODEL", "gpt-6-luna"], google: ["GOOGLE_UTILITY_MODEL", ...google] }],
  ["linkedin.search", "Research", "LinkedIn profile search", structured],
  ["linkedin.extract", "Research", "LinkedIn profile verification", { google }],
  ["sector.search", "Research", "Sector source search", web],
  ["sector.searchFallback", "Research", "Sector source search fallback", { openai }],
  ["sector_expertise", "Research", "Sector evidence analysis", structured],
  ["market_opportunity_plan", "Research", "Market opportunity plan", structured],
  ["strategy.research", "Strategy", "Sector researcher", text],
  ["strategy.creative", "Strategy", "Creative strategist", { google, openai, anthropic }],
  ["strategy.critic", "Strategy", "Commercial critic", { anthropic, openai, google }],
  ["sector_campaign_territories", "Strategy", "Campaign territories", structured],
  ["regenerated_sector_campaign_territories", "Strategy", "Campaign critique and regeneration", structured],
  ["campaign_experiment", "Strategy", "Campaign experiment", structured],
  ["panel.review", "Strategy", "Independent panel reviews", { openai: ["OPENAI_PANEL_MODEL", ...openai], google, anthropic }, true],
  ["panel.synthesis", "Strategy", "Panel synthesis", { openai: ["OPENAI_SYNTHESIS_MODEL", "OPENAI_PANEL_MODEL", ...openai], google, anthropic }],
  ["approved_delivery_queue", "Campaigns", "Delivery queue", structured],
  ["newsletter_draft", "Campaigns", "Newsletter draft", structured],
  ["prospect_conversion_campaign", "Campaigns", "Prospect invitation draft", structured],
  ["prospect_invitation_revision", "Campaigns", "Prospect invitation edit", structured],
  ["brain.build", "Brand", "Source analysis and brand extraction", structured],
  ["brain.refine", "Brand", "Brand corrections", structured],
  ["brand.research", "Brand", "Brand Builder market research", web],
  ["brand.foundation", "Brand Builder", "Foundation and creative direction", brand],
  ["brand.bible", "Brand Builder", "Brand Bible and manifesto", brand],
  ["brand.guidelines", "Brand Builder", "Visual guidelines", brand],
  ["brand.cube", "Brand Builder", "Semantic Cube", brand],
  ["brand.revision", "Brand Builder", "Brand section revision", brand],
  ["asset_decision", "Assets", "Asset analysis and routing", structured],
  ["project_issue_audit", "Assets", "Project issue audit", structured],
  ["approved_project_document", "Assets", "PDF and presentation content", structured],
  ["media.image", "Media", "Image generation", { openai: ["OPENAI_IMAGE_MODEL", "gpt-image-2.5-sunburst"], google: ["GOOGLE_IMAGE_MODEL", "gemini-nano-banana-2.1"] }, false, true],
  ["media.edit", "Media", "Image adaptation", { openai: ["OPENAI_IMAGE_EDIT_MODEL", "OPENAI_IMAGE_MODEL", "gpt-image-2.5-sunburst"], google: ["GOOGLE_IMAGE_EDIT_MODEL", "GOOGLE_IMAGE_MODEL", "gemini-nano-banana-2.1"] }, false, true],
  ["media.vector", "Media", "Native SVG generation", { openai: ["OPENAI_VECTOR_MODEL", "gpt-image-2.6-sunburst"] }, false, true],
  ["media.vectorAuthor", "Media", "SVG vector authoring", { anthropic: ["ANTHROPIC_VECTOR_MODEL", "claude-opus-5-5"], openai: ["OPENAI_VECTOR_AUTHOR_MODEL", ...openai], google: ["GOOGLE_VECTOR_MODEL", ...google] }],
  ["media.video", "Media", "Video generation", { google: ["GOOGLE_VIDEO_MODEL", "gemini-omni-1.2-flash"] }, false, true],
].map(([id, group, label, models, parallel = false, media = false]) => [id, { group, label, models, parallel, media }]));

// Output controls the owner can change per media route in Admin.
const imageQuality = { label: "Rendering quality", options: ["low", "medium", "high", "xhigh", "max"], default: "high" };
const imageResolution = { label: "Resolution", options: ["1K", "2K", "4K"], default: "2K" };
export const mediaControls = {
  "media.image": { quality: imageQuality, resolution: imageResolution },
  "media.edit": { quality: imageQuality, resolution: imageResolution },
  "media.vector": { quality: { ...imageQuality, default: "high" } },
  "media.video": {
    resolution: { label: "Resolution", options: ["360p", "720p", "1080p", "4k"], default: "1080p" },
    durationSeconds: { label: "Clip length in seconds", min: 3, max: 15, default: 8 },
  },
};

export function mediaSetting(env, task, key) {
  const control = mediaControls[task]?.[key];
  if (!control) return undefined;
  const value = env.MARKET_AGENT_AI_SETTINGS?.models?.[task]?.[key];
  const valid = control.options ? control.options.includes(value) : Number.isInteger(value) && value >= control.min && value <= control.max;
  return valid ? value : control.default;
}

export const behaviorDefaults = {
  "agent.issueAudit": { group: "Agent", label: "Audit generated work for new project issues", default: true },
  "brand.marketResearch": { group: "Brand Builder", label: "Research external evidence during brand development", default: true },
  "manifesto.minWords": { group: "Brand Builder", label: "Minimum manifesto words", default: 110, min: 30, max: 500 },
  "manifesto.maxWords": { group: "Brand Builder", label: "Maximum manifesto words", default: 140, min: 30, max: 500 },
  "manifesto.oneParagraph": { group: "Brand Builder", label: "Require a single manifesto paragraph", default: true },
  "manifesto.directVoice": { group: "Brand Builder", label: "Reject “we believe”, “we think”, and “we aim” in the manifesto", default: true },
  "brand.automaticArtwork": { group: "Brand Builder", label: "Automatically create missing visual studies and SVG concepts", default: true },
};

export const credentialKeys = { openai: "OPENAI_API_KEY", google: "GOOGLE_GENERATIVE_AI_API_KEY", anthropic: "ANTHROPIC_API_KEY" };

export const modelIdLimit = 200;

export function normalizeModelId(provider, value) {
  if (typeof value !== "string") return "";
  const model = provider === "google" ? value.trim().replace(/^models\//, "") : value.trim();
  return model.length <= modelIdLimit && /^[\w.:-]+$/.test(model) && ![".", ".."].includes(model) ? model : "";
}

export function isBrandModelTask(task) {
  return modelTasks[task]?.group === "Brand Builder" || task === "brand.research";
}

export function modelAccessKey(env, task, provider) {
  if (!Object.hasOwn(modelTasks, task) || !Object.hasOwn(modelTasks[task].models, provider)) return "";
  if (task === "assistant.setup") return env.STARTER_OPENAI_API_KEY || "";
  if (modelTasks[task].group === "Media" && (env.MARKET_AGENT_MEDIA_BILLING_OWNER !== "user" || env.MARKET_AGENT_TEXT_ONLY === "true")) return "";
  if (task === "agent.run" && !env.OPENAI_API_KEY && !env.GOOGLE_GENERATIVE_AI_API_KEY) return "";
  return env[credentialKeys[provider]] || "";
}

export function modelFor(env, task, provider) {
  const list = modelTasks[task]?.models[provider];
  if (!list) throw new Error(`Unknown model slot: ${task}/${provider}`);
  return env.MARKET_AGENT_AI_SETTINGS?.models?.[task]?.[provider] || list.slice(0, -1).map((key) => env[key]).find(Boolean) || list.at(-1);
}

export function preferredOrder(env, task, fallback = Object.keys(modelTasks[task]?.models || {})) {
  const preferred = env.MARKET_AGENT_AI_SETTINGS?.models?.[task]?.preferred;
  return preferred && fallback.includes(preferred) ? [preferred, ...fallback.filter((item) => item !== preferred)] : fallback;
}

export function providerFor(env, task, fallback) {
  return connectedProviders(env, task, fallback)[0];
}

export function connectedProviders(env, task, fallback) {
  return preferredOrder(env, task, fallback).filter((provider) => env[credentialKeys[provider]]);
}

export function tokenLimit(env, task, fallback) {
  const configured = env.MARKET_AGENT_AI_SETTINGS?.models?.[task]?.maxTokens;
  return Number.isInteger(configured) ? configured : fallback;
}

export function taskEffort(env, task, fallback) {
  return env.MARKET_AGENT_AI_SETTINGS?.models?.[task]?.effort || fallback;
}

export function behaviorValue(env, key) {
  return env.MARKET_AGENT_AI_SETTINGS?.behavior?.[key] ?? behaviorDefaults[key]?.default ?? false;
}

export const behaviorEnabled = (env, key) => behaviorValue(env, key) === true;
