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
