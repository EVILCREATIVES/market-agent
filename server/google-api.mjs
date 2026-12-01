// Google serves the same Gemini models from two services, billed differently:
//   "gemini" — the Gemini Developer API (generativelanguage.googleapis.com), billed from a prepaid balance.
//   "cloud"  — Google Cloud's Agent Platform, formerly Vertex AI (aiplatform.googleapis.com), billed to the
//              project's normal Cloud Billing account.
// Each Gemini connection chooses one. Every Google request in the app builds its URL here.

const GEMINI = "https://generativelanguage.googleapis.com/v1beta";
const CLOUD = "https://aiplatform.googleapis.com";

export const GOOGLE_SERVICES = ["gemini", "cloud"];

export function normalizeGoogleProject(value) {
  const project = String(value || "").trim().toLowerCase();
  return /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project) ? project : "";
}

export const usesGoogleCloud = (env) => env.GOOGLE_API_SERVICE === "cloud";

function cloudBase(env, version) {
  const project = normalizeGoogleProject(env.GOOGLE_CLOUD_PROJECT);
  return project ? `${CLOUD}/${version}/projects/${project}/locations/global` : `${CLOUD}/${version}`;
}

export function googleHeaders(env, extra = {}) {
  return { "x-goog-api-key": env.GOOGLE_GENERATIVE_AI_API_KEY, "Content-Type": "application/json", ...extra };
}

export function googleModelUrl(env, model, method = "generateContent") {
  const id = encodeURIComponent(model);
  return usesGoogleCloud(env) ? `${cloudBase(env, "v1")}/publishers/google/models/${id}:${method}` : `${GEMINI}/models/${id}:${method}`;
}

// Base URL for the AI SDK client, which appends `/models/{id}:generateContent`. Undefined keeps its default.
export function googleSdkBaseUrl(env) {
  return usesGoogleCloud(env) ? `${cloudBase(env, "v1")}/publishers/google` : undefined;
}

// Interactions on Google Cloud are project resources, so that service needs the project ID.
export function googleInteractionsUrl(env, id = "") {
  const suffix = id ? `/${encodeURIComponent(id)}` : "";
  if (!usesGoogleCloud(env)) return `${GEMINI}/interactions${suffix}`;
  if (!normalizeGoogleProject(env.GOOGLE_CLOUD_PROJECT)) {
    throw Object.assign(new Error("Add your Google Cloud project ID to the Gemini connection in Integrations to use this feature."), { statusCode: 400 });
  }
  return `${cloudBase(env, "v1beta1")}/interactions${suffix}`;
}

export function googleModelLookupUrl(env, model = "") {
  if (usesGoogleCloud(env)) return `${CLOUD}/v1beta1/publishers/google/models${model ? `/${encodeURIComponent(model)}` : "?pageSize=1000"}`;
  return `${GEMINI}/models${model ? `/${encodeURIComponent(model)}` : "?pageSize=1000"}`;
}

// Both services name a model by a path that ends in its ID.
export const googleModelId = (name) => String(name || "").split("/").pop();

// Checks a Google Cloud key against the service it will be used on, with a free token count.
export async function verifyGoogleCloudKey(apiKey, projectId, model, request = fetch) {
  const env = { GOOGLE_API_SERVICE: "cloud", GOOGLE_CLOUD_PROJECT: projectId, GOOGLE_GENERATIVE_AI_API_KEY: apiKey };
  let response;
  try {
    response = await request(googleModelUrl(env, model, "countTokens"), {
      method: "POST", headers: googleHeaders(env), signal: AbortSignal.timeout(12_000),
      body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: "ping" }] }] }),
    });
  } catch {
    throw Object.assign(new Error("Google Cloud did not answer the connection check. Try again."), { statusCode: 502 });
  }
  if (response.ok) return;
  const detail = String((await response.json().catch(() => ({})))?.error?.message || "").slice(0, 300);
  throw Object.assign(new Error(
    `Google Cloud rejected this key for the Agent Platform API (${response.status}). Enable “Agent Platform API” (aiplatform.googleapis.com) in the project, make sure billing is on, and check that the key is allowed to call it.${detail ? ` Google said: ${detail}` : ""}`,
  ), { statusCode: 400 });
}

// Google's generateContent reply, reshaped to the interaction format the media pipeline reads.
export function imageStepsFromContent(data) {
  const parts = (data?.candidates || []).flatMap((candidate) => candidate.content?.parts || []);
  const content = parts.flatMap((part) => {
    const inline = part.inlineData || part.inline_data;
    return inline?.data ? [{ type: "image", data: inline.data, mime_type: inline.mimeType || inline.mime_type || "image/png" }] : [];
  });
  const usage = data?.usageMetadata || {};
  const byModality = (usage.candidatesTokensDetails || []).map(({ modality, tokenCount }) => ({ modality, tokens: Number(tokenCount || 0) }));
  return { steps: [{ type: "model_output", content }], usage: { total_input_tokens: Number(usage.promptTokenCount || 0), output_tokens_by_modality: byModality } };
}

// Shown when the prepaid Gemini API answers 402. GOOGLE_CLOUD_CHECK holds Google's reason when the
// automatic move to Google Cloud billing was refused for this key.
export function googleCreditMessage(env = {}) {
  return env.GOOGLE_CLOUD_CHECK
    ? `Google has no prepaid Gemini API credit left for this key, and it could not be moved to your Google Cloud billing automatically. ${env.GOOGLE_CLOUD_CHECK}`
    : "Google has no prepaid Gemini API credit left for this key. In Integrations → Gemini, set billing to Automatic or Google Cloud and paste the key again, or add credit at aistudio.google.com/billing.";
}
