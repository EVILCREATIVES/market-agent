import { getPool } from "./db.mjs";
import { behaviorDefaults, connectedProviders, modelFor, modelTasks } from "./ai-model-catalog.mjs";
import { canAssembleSystemPrompt, promptCatalog, promptVariables } from "./ai-prompts.mjs";

export const settingsError = (statusCode, message) => Object.assign(new Error(message), { statusCode });

export async function readAiSettings(database) {
  const { rows: [row] } = await database.query("SELECT revision, settings FROM market_agent_ai_config_versions ORDER BY revision DESC LIMIT 1");
  return { revision: Number(row?.revision || 0), settings: row?.settings || {} };
}

export async function withAiSettings(env = process.env) {
  if (env.MARKET_AGENT_AI_SETTINGS || !env.DATABASE_URL) return env;
  const { settings } = await readAiSettings(getPool(env)).catch((error) => {
    if (error.code === "42P01") return { settings: {} };
    throw error;
  });
  return { ...env, MARKET_AGENT_AI_SETTINGS: settings };
}

export function describeAiSettings(env, accountEnv = {}, brandEnv = accountEnv) {
  const defaultsEnv = { ...env, MARKET_AGENT_AI_SETTINGS: {} };
  return {
    prompts: Object.entries(promptCatalog).map(([id, { group, label, template }]) => ({ id, group, label, template, variables: promptVariables(template), assembled: canAssembleSystemPrompt(id) })),
    accessMode: accountEnv.MARKET_AGENT_ACCESS_MODE || "expired",
    models: Object.entries(modelTasks).map(([id, { group, label, models, media, parallel }]) => {
      const isBrandBuilder = group === "Brand Builder" || id === "brand.research";
      const access = isBrandBuilder ? brandEnv : accountEnv;
      const providerOrder = Object.keys(models);
      const needsPrivateMedia = group === "Media";
      const mediaEnabled = access.MARKET_AGENT_MEDIA_BILLING_OWNER === "user" && access.MARKET_AGENT_TEXT_ONLY !== "true";
      const hasCore = Boolean(access.OPENAI_API_KEY || access.GOOGLE_GENERATIVE_AI_API_KEY);
      // The setup guide uses the platform setup key. The standard run requires a core connection.
      const available = id === "assistant.setup" ? access.STARTER_OPENAI_API_KEY ? ["openai"] : []
        : (needsPrivateMedia && !mediaEnabled) || (id === "agent.run" && !hasCore) ? []
          : connectedProviders(access, id, providerOrder);
      return {
        id, group, label, media, parallel, available, providerOrder,
        reasoning: isBrandBuilder && id !== "brand.research",
        defaults: Object.fromEntries(providerOrder.map((provider) => [provider, modelFor(defaultsEnv, id, provider)])),
      };
    }),
    behaviors: Object.entries(behaviorDefaults).map(([id, behavior]) => ({ id, ...behavior })),
  };
}

export function normalizeAiSettings(input) {
  const prompts = {};
  for (const [id, value] of Object.entries(input?.prompts || {})) {
    if (!Object.hasOwn(promptCatalog, id) || typeof value !== "string" || !value.trim() || value.length > 24_000) {
      throw settingsError(400, "Choose an available instruction and enter between 1 and 24,000 characters.");
    }
    const baseline = promptCatalog[id].template;
    const expected = promptVariables(baseline);
    const actual = promptVariables(value);
    if (expected.some((name) => !actual.includes(name)) || actual.some((name) => !expected.includes(name))) {
      throw settingsError(400, `Keep the original placeholders in ${promptCatalog[id].label}. Expected: ${expected.join(", ") || "none"}.`);
    }
    if (value !== baseline) prompts[id] = value;
  }
  const models = {};
  for (const [id, config] of Object.entries(input?.models || {})) {
    if (!Object.hasOwn(modelTasks, id) || !config || typeof config !== "object" || Array.isArray(config)) throw settingsError(400, "Choose a supported model task.");
    const task = modelTasks[id];
    const entry = {};
    for (const [key, value] of Object.entries(config)) {
      if (Object.hasOwn(task.models, key) && typeof value === "string" && /^[\w.:-]{1,100}$/.test(value)) entry[key] = value;
      else if (key === "preferred" && !task.parallel && Object.hasOwn(task.models, value)) entry[key] = value;
      else if (key === "maxTokens" && !task.media && Number.isInteger(value) && value >= 256 && value <= 24_000) entry[key] = value;
      else if (key === "effort" && id.startsWith("brand.") && id !== "brand.research" && ["low", "medium", "high"].includes(value)) entry[key] = value;
      else throw settingsError(400, `Check the model and limits for ${task.label}.`);
    }
    if (Object.keys(entry).length) models[id] = entry;
  }
  const behavior = {};
  for (const [id, value] of Object.entries(input?.behavior || {})) {
    if (!Object.hasOwn(behaviorDefaults, id)) throw settingsError(400, "Choose a supported behavior.");
    const entry = behaviorDefaults[id];
    if (typeof entry.default === "number") {
      if (!Number.isInteger(value) || value < entry.min || value > entry.max) throw settingsError(400, `Enter a valid number for ${entry.label}.`);
    } else if (typeof value !== "boolean") throw settingsError(400, "Choose a supported behavior.");
    if (value !== behaviorDefaults[id].default) behavior[id] = value;
  }
  const minWords = behavior["manifesto.minWords"] ?? behaviorDefaults["manifesto.minWords"].default;
  const maxWords = behavior["manifesto.maxWords"] ?? behaviorDefaults["manifesto.maxWords"].default;
  if (minWords > maxWords) throw settingsError(400, "The minimum manifesto length must be at or below its maximum.");
  return { prompts, models, behavior };
}

export async function saveAiSettings(database, account, revision, settings) {
  if (!Number.isSafeInteger(revision) || revision < 0) throw settingsError(400, "Reload the current configuration before publishing.");
  const normalized = normalizeAiSettings(settings);
  const { rows } = await database.query(
    `INSERT INTO market_agent_ai_config_versions (revision, settings, updated_by)
      SELECT $1::integer + 1, $2::jsonb, $3 WHERE COALESCE((SELECT MAX(revision) FROM market_agent_ai_config_versions), 0) = $1
      ON CONFLICT DO NOTHING RETURNING revision`, [revision, JSON.stringify(normalized), account.userId],
  );
  if (!rows.length) throw settingsError(409, "Configuration changed in another tab. Reload before publishing.");
  return { revision: Number(rows[0].revision), settings: normalized };
}
