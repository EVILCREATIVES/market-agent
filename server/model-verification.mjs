import { credentialKeys, isBrandModelTask, modelAccessKey, modelTasks, normalizeModelId } from "./ai-model-catalog.mjs";
import { settingsError } from "./ai-settings.mjs";
import { loadUserApiEnv } from "./user-api-credentials.mjs";
import { googleModelId, googleModelLookupUrl } from "./google-api.mjs";

const providers = {
  openai: { name: "OpenAI", url: "https://api.openai.com/v1/models/", headers: (key) => ({ Authorization: "Bearer " + key }) },
  google: { name: "Gemini", url: "https://generativelanguage.googleapis.com/v1beta/models/", headers: (key) => ({ "x-goog-api-key": key }) },
  anthropic: { name: "Claude", url: "https://api.anthropic.com/v1/models/", headers: (key) => ({ "x-api-key": key, "anthropic-version": "2026-10-21" }) },
};

const googleInteractionTasks = new Set(["sector.search", "brand.research", "media.image", "media.edit", "media.video", "media.vectorAuthor"]);

function validateCapabilities(data, provider, task) {
  if (provider === "google" && Array.isArray(data.supportedGenerationMethods) && data.supportedGenerationMethods.length) {
    const methods = data.supportedGenerationMethods;
    const embeddingOnly = methods.every((method) => ["embedContent", "batchEmbedContents", "countTokens", "countTextTokens"].includes(method));
    if (embeddingOnly || (!googleInteractionTasks.has(task) && !methods.includes("generateContent"))) {
      throw settingsError(422, "Gemini reports that this model lacks the generation method this task uses. Choose another model ID.");
    }
  }
  if (provider === "anthropic" && isBrandModelTask(task)) {
    const capabilities = data.capabilities;
    if (capabilities?.structured_outputs?.supported === false || capabilities?.effort?.supported === false) {
      throw settingsError(422, "Claude reports that this model lacks the structured output or reasoning controls this Brand Builder task uses.");
    }
  }
}

async function readModelMetadata(provider, model, key, request, access = {}) {
  const service = providers[provider];
  let response;
  try {
    response = await request(provider === "google" ? googleModelLookupUrl(access, model) : service.url + encodeURIComponent(model), {
      method: "GET", headers: service.headers(key), redirect: "error", signal: AbortSignal.timeout(8000), cache: "no-store",
    });
  } catch {
    throw settingsError(502, `${service.name} did not respond to the model check. Try again.`);
  }
  if (response.status === 404) throw settingsError(422, `${service.name} could not find this API model ID for the connected account. Check the ID and the account’s model access.`);
  if (response.status === 401 || response.status === 403) throw settingsError(422, `${service.name} denied the model lookup. Check the API connection and its permissions.`);
  if (response.status === 429) throw settingsError(429, `${service.name} paused model lookups. Try again shortly.`);
  if (!response.ok) throw settingsError(502, `${service.name} could not verify the model right now. Try again.`);

  const data = await response.json().catch(() => null);
  const resolvedId = normalizeModelId(provider, provider === "google" ? googleModelId(data?.name) : data?.id);
  if (!resolvedId) throw settingsError(502, `${service.name} did not return a model ID to verify.`);
  const retired = data.lifecycle === "retired" || [data.shutdown_date, data.retires_at].some((value) => typeof value === "string" && Date.parse(value) <= Date.now());
  if (retired) throw settingsError(422, `${service.name} has retired this model. Choose a current model ID.`);
  return { data, resolvedId };
}

export function createModelVerifier(userId, env, { loadAccess = loadUserApiEnv, request = fetch } = {}) {
  let account;
  let brandAccount;
  const lookups = new Map();
  return async ({ task, provider, model: value }) => {
    if (typeof task !== "string" || typeof provider !== "string" || !Object.hasOwn(modelTasks, task) || !Object.hasOwn(modelTasks[task].models, provider)) {
      throw settingsError(400, "Choose a provider supported by this task.");
    }
    const model = normalizeModelId(provider, value);
    if (!model) throw settingsError(400, "Enter the exact API model ID.");
    account ??= loadAccess(userId, env);
    const access = isBrandModelTask(task)
      ? await (brandAccount ??= account.then((regular) => regular.MARKET_AGENT_ACCESS_MODE === "byok" ? regular : loadAccess(userId, env, { brandBuilder: true })))
      : await account;
    const key = modelAccessKey(access, task, provider);
    if (!key) throw settingsError(422, `Connect ${providers[provider].name} for this task in Connections, then verify the model.`);
    // A bulk amendment may select the same model on several tasks. Reuse the lookup
    // only inside this admin request, and only for the same connection.
    const lookupKey = JSON.stringify([provider, model, key]);
    if (!lookups.has(lookupKey)) lookups.set(lookupKey, readModelMetadata(provider, model, key, request, access));
    const { data, resolvedId } = await lookups.get(lookupKey);
    validateCapabilities(data, provider, task);
    return { task, provider, model, resolvedId };
  };
}

export async function verifyModelChanges(current, next, verify) {
  const changes = Object.entries(next.models || {}).flatMap(([task, settings]) =>
    Object.keys(modelTasks[task].models).flatMap((provider) => {
      const model = settings[provider];
      return model && current.models?.[task]?.[provider] !== model ? [{ task, provider, model }] : [];
    }));
  await Promise.all(changes.map(async (choice) => {
    try {
      await verify(choice);
    } catch (error) {
      throw settingsError(error.statusCode || 502, `Could not publish ${choice.model} for ${modelTasks[choice.task].label}. ${error.statusCode ? error.message : "The model check could not finish. Try again."}`);
    }
  }));
}

const listings = {
  openai: { url: "https://api.openai.com/v1/models", read: (data) => (data?.data || []).map(({ id }) => id) },
  google: { read: (data) => (data?.models || data?.publisherModels || []).map(({ name }) => googleModelId(name)) },
  anthropic: { url: "https://api.anthropic.com/v1/models?limit=1000", read: (data) => (data?.data || []).map(({ id }) => id) },
};

// Lists the model IDs each connected provider offers this account, so the owner can pick from real
// options. A provider that is not connected or does not answer returns an empty list.
export async function listProviderModels(userId, env, { loadAccess = loadUserApiEnv, request = fetch } = {}) {
  const regular = await loadAccess(userId, env);
  const brand = regular.MARKET_AGENT_ACCESS_MODE === "byok" ? regular : await loadAccess(userId, env, { brandBuilder: true });
  const entries = await Promise.all(Object.entries(listings).map(async ([provider, { url, read }]) => {
    const key = regular[credentialKeys[provider]] || brand[credentialKeys[provider]];
    if (!key) return [provider, []];
    try {
      const response = await request(provider === "google" ? googleModelLookupUrl(regular) : url, { headers: providers[provider].headers(key), redirect: "error", signal: AbortSignal.timeout(8000), cache: "no-store" });
      if (!response.ok) return [provider, []];
      const ids = read(await response.json()).map((id) => normalizeModelId(provider, id)).filter(Boolean);
      return [provider, [...new Set(ids)].sort().slice(0, 400)];
    } catch { return [provider, []]; }
  }));
  return Object.fromEntries(entries);
}
