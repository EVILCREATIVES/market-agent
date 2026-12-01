import assert from "node:assert/strict";
import test from "node:test";
import { normalizeAiSettings } from "../server/ai-settings.mjs";
import { createModelVerifier, verifyModelChanges } from "../server/model-verification.mjs";

test("verification uses the task's connected provider and returns only model information", async () => {
  let requests = 0;
  const verify = createModelVerifier("owner", {}, {
    loadAccess: async (id) => {
      assert.equal(id, "owner");
      return { OPENAI_API_KEY: "owner-test-key", MARKET_AGENT_ACCESS_MODE: "byok" };
    },
    request: async (url, options) => {
      requests += 1;
      assert.equal(url, "https://api.openai.com/v1/models/ft%3Acustom-model");
      assert.equal(options.method, "GET");
      assert.equal(options.headers.Authorization, "Bearer owner-test-key");
      assert.equal(options.redirect, "error");
      assert.equal(options.body, undefined);
      return Response.json({ id: "ft:custom-model-1", object: "model" });
    },
  });
  const model = await verify({ task: "assistant.reply", provider: "openai", model: " ft:custom-model " });
  assert.deepEqual(model, { task: "assistant.reply", provider: "openai", model: "ft:custom-model", resolvedId: "ft:custom-model-1" });
  await verify({ task: "agent.run", provider: "openai", model: "ft:custom-model" });
  assert.equal(requests, 1);
});

test("Gemini accepts a copied resource name and rejects models with only embedding capability", async () => {
  const verify = createModelVerifier("owner", {}, {
    loadAccess: async () => ({ GOOGLE_GENERATIVE_AI_API_KEY: "gemini-test-key" }),
    request: async (url, options) => {
      assert.equal(options.headers["x-goog-api-key"], "gemini-test-key");
      const id = url.split("/").at(-1);
      return Response.json({ name: "models/" + id, supportedGenerationMethods: id === "embedding" ? ["embedContent"] : ["generateContent"] });
    },
  });
  const checked = await verify({ task: "assistant.reply", provider: "google", model: "models/example-text" });
  assert.equal(checked.model, "example-text");
  assert.equal(checked.resolvedId, "example-text");
  assert.equal(normalizeAiSettings({ models: { "assistant.reply": { google: "models/example-text" } } }).models["assistant.reply"].google, "example-text");
  await assert.rejects(verify({ task: "assistant.reply", provider: "google", model: "embedding" }), /lacks the generation method/);
  await assert.rejects(verify({ task: "assistant.reply", provider: "google", model: "https://example.test/model" }), /exact API model ID/);
});

test("verification uses the Brand Builder connection and its required Claude capabilities", async () => {
  const verify = createModelVerifier("owner", {}, {
    loadAccess: async (_id, _env, options) => options?.brandBuilder
      ? { ANTHROPIC_API_KEY: "brand-test-key" } : { MARKET_AGENT_ACCESS_MODE: "expired" },
    request: async (url, options) => {
      assert.equal(options.headers["x-api-key"], "brand-test-key");
      assert.equal(url, "https://api.anthropic.com/v1/models/claude-sample");
      return Response.json({ id: "claude-sample", capabilities: { structured_outputs: { supported: false } } });
    },
  });
  await assert.rejects(verify({ task: "brand.bible", provider: "anthropic", model: "claude-sample" }), /lacks the structured output/);
});

test("unavailable model and permission failures show safe actionable messages", async () => {
  const verify = createModelVerifier("owner", {}, {
    loadAccess: async () => ({ OPENAI_API_KEY: "test-credential", MARKET_AGENT_ACCESS_MODE: "byok" }),
    request: async (url) => Response.json({ error: { message: "test-credential" } }, { status: url.endsWith("/missing") ? 404 : 403 }),
  });
  await assert.rejects(verify({ task: "assistant.reply", provider: "openai", model: "missing" }), /could not find this API model ID/);
  await assert.rejects(verify({ task: "assistant.reply", provider: "openai", model: "denied" }), (error) => {
    assert.match(error.message, /denied the model lookup/);
    assert.doesNotMatch(error.message, /test-credential/);
    return true;
  });
  await assert.rejects(verify({ task: "media.image", provider: "openai", model: "denied" }), /Connect OpenAI for this task in Connections/);
});

test("publishing checks each activated override and blocks when one fails", async () => {
  const current = { models: { "assistant.reply": { openai: "original" }, "agent.run": { openai: "existing" }, "newsletter_draft": { openai: "removed" } } };
  const next = { models: { "assistant.reply": { openai: "candidate" }, "agent.run": { openai: "existing", maxTokens: 1200 } } };
  const checked = [];
  await assert.rejects(verifyModelChanges(current, next, async (choice) => {
    checked.push(choice);
    throw Object.assign(new Error("The account cannot access the model."), { statusCode: 422 });
  }), { statusCode: 422, message: "Could not publish candidate for Project conversation. The account cannot access the model." });
  assert.deepEqual(checked, [{ task: "assistant.reply", provider: "openai", model: "candidate" }]);
});

test("the admin model list covers connected providers and survives a failed lookup", async () => {
  const { listProviderModels } = await import("../server/model-verification.mjs");
  const calls = [];
  const models = await listProviderModels("owner", {}, {
    loadAccess: async () => ({ MARKET_AGENT_ACCESS_MODE: "byok", OPENAI_API_KEY: "openai-key", GOOGLE_GENERATIVE_AI_API_KEY: "google-key" }),
    request: async (url, options) => {
      calls.push({ url: String(url), headers: options.headers });
      if (String(url).includes("openai")) return Response.json({ data: [{ id: "gpt-image-2.5-sunburst" }, { id: "gpt-6.1-terra" }, { id: "gpt-6.1-terra" }] });
      return new Response("unavailable", { status: 503 });
    },
  });
  assert.deepEqual(models, { openai: ["gpt-6.1-terra", "gpt-image-2.5-sunburst"], google: [], anthropic: [] });
  assert.equal(calls.length, 2);
  assert.doesNotMatch(JSON.stringify(models), /key/);
});

test("a Gemini connection on Google Cloud sends every request to the Cloud service", async (t) => {
  const { googleInteractionsUrl, googleModelLookupUrl, googleModelUrl, googleSdkBaseUrl, imageStepsFromContent, verifyGoogleCloudKey } = await import("../server/google-api.mjs");
  const { createImage } = await import("../server/media.mjs");
  const prepaid = { GOOGLE_GENERATIVE_AI_API_KEY: "key" };
  const cloud = { ...prepaid, GOOGLE_API_SERVICE: "cloud", GOOGLE_CLOUD_PROJECT: "brand-studio-123" };
  assert.equal(googleModelUrl(prepaid, "gemini-3.8-flash"), "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent");
  assert.equal(googleSdkBaseUrl(prepaid), undefined);
  assert.equal(googleModelUrl(cloud, "gemini-3.8-flash"), "https://aiplatform.googleapis.com/v1/projects/brand-studio-123/locations/global/publishers/google/models/gemini-3.8-flash:generateContent");
  assert.equal(googleModelUrl({ ...cloud, GOOGLE_CLOUD_PROJECT: "" }, "gemini-3.8-flash"), "https://aiplatform.googleapis.com/v1/publishers/google/models/gemini-3.8-flash:generateContent");
  assert.equal(googleSdkBaseUrl(cloud), "https://aiplatform.googleapis.com/v1/projects/brand-studio-123/locations/global/publishers/google");
  assert.equal(googleInteractionsUrl(cloud, "abc"), "https://aiplatform.googleapis.com/v1beta1/projects/brand-studio-123/locations/global/interactions/abc");
  assert.throws(() => googleInteractionsUrl({ ...cloud, GOOGLE_CLOUD_PROJECT: "Not A Project" }), /project ID/);
  assert.match(googleModelLookupUrl(cloud, "gemini-3.8-flash"), /aiplatform\.googleapis\.com\/v1beta1\/publishers\/google\/models\/gemini-3\.8-flash$/);

  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    requests.push({ url: String(url), body: JSON.parse(options.body), key: options.headers["x-goog-api-key"] });
    return Response.json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: "aW1hZ2U=" } }] } }],
      usageMetadata: { promptTokenCount: 40, candidatesTokensDetails: [{ modality: "IMAGE", tokenCount: 1680 }] } });
  });
  const image = await createImage({ prompt: "A ceramic mug", aspect_ratio: "4:5", resolution: "2K" }, cloud);
  assert.match(requests[0].url, /aiplatform\.googleapis\.com\/v1\/projects\/brand-studio-123\/.*gemini-nano-banana-2\.1:generateContent$/);
  assert.deepEqual(requests[0].body.generationConfig, { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "4:5", imageSize: "2K" } });
  assert.equal(requests[0].key, "key");
  assert.deepEqual(image.steps[0].content[0], { type: "image", data: "aW1hZ2U=", mime_type: "image/png" });
  assert.deepEqual(image.usage, { total_input_tokens: 40, output_tokens_by_modality: [{ modality: "IMAGE", tokens: 1680 }] });
  assert.deepEqual(imageStepsFromContent({}).steps[0].content, []);

  await verifyGoogleCloudKey("key", "brand-studio-123", "gemini-3.8-flash", async (url) => {
    assert.match(String(url), /:countTokens$/);
    return Response.json({ totalTokens: 1 });
  });
  await assert.rejects(verifyGoogleCloudKey("key", "", "gemini-3.8-flash", async () => Response.json({ error: { message: "API not enabled" } }, { status: 403 })),
    /Agent Platform API.*API not enabled/);
});

test("a Gemini key with no billing route chosen moves to Google Cloud only when Google accepts it there", async () => {
  const { resolveGoogleService } = await import("../server/user-api-credentials.mjs");
  const { googleCreditMessage } = await import("../server/google-api.mjs");
  const env = {};
  const refused = async () => new Response(JSON.stringify({ error: { message: "Agent Platform API has not been used in project 1 before or it is disabled." } }), { status: 403 });
  let calls = 0;
  const counted = async (...args) => { calls += 1; return refused(...args); };

  assert.deepEqual(await resolveGoogleService("u1", { service: "gemini" }, "k".repeat(30), env, { request: counted }), { service: "gemini", reason: "" });
  assert.deepEqual(await resolveGoogleService("u1", { service: "cloud" }, "k".repeat(30), env, { request: counted }), { service: "cloud", reason: "" });
  assert.equal(calls, 0);

  const first = await resolveGoogleService("u1", { service: "" }, "k".repeat(30), env, { request: counted, now: 1_000 });
  assert.equal(first.service, "gemini");
  assert.match(first.reason, /has not been used in project/);
  assert.match(googleCreditMessage({ GOOGLE_CLOUD_CHECK: first.reason }), /could not be moved to your Google Cloud billing automatically.*has not been used/);
  await resolveGoogleService("u1", { service: "" }, "k".repeat(30), env, { request: counted, now: 2_000 });
  assert.equal(calls, 1);
  await resolveGoogleService("u1", { service: "" }, "k".repeat(30), env, { request: counted, now: 10 * 60_000 });
  assert.equal(calls, 2);
});
