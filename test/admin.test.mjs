import assert from "node:assert/strict";
import { scryptSync } from "node:crypto";
import test from "node:test";
import { createAdminSession, validAdminSession, verifyAdminPassword } from "../server/admin.mjs";
import { isAdminOwner } from "../server/auth.mjs";
import { describeAiSettings, normalizeAiSettings, saveAiSettings } from "../server/ai-settings.mjs";
import { assembleSystemPrompt, instruction, promptCatalog } from "../server/ai-prompts.mjs";
import { runMarketingAgent, runProjectConversation } from "../server/agent.mjs";
import { answerBrandQuestion, currentBrandGuide, emptyBrandBuild } from "../server/brand-builder.mjs";

const owner = { userId: "owner-1", email: "owner@example.test" };
const env = { OWNER_EMAIL: owner.email, OWNER_USER_ID: owner.userId, CONNECTION_ENCRYPTION_KEY: "test-secret-for-mocked-admin-session" };

test("admin sessions require the owner, a verified password, and an unexpired account-bound token", async () => {
  const salt = Buffer.alloc(16, 72);
  const record = salt.toString("hex") + ":" + scryptSync("sample-test-password", salt, 64).toString("hex");
  assert.equal(await verifyAdminPassword("sample-test-password", record), true);
  assert.equal(await verifyAdminPassword("wrong-password", record), false);
  assert.equal(isAdminOwner(owner, env), true);
  assert.equal(isAdminOwner({ ...owner, userId: "another-account" }, env), false);
  assert.equal(isAdminOwner({ ...owner, email: "other@example.test" }, env), false);
  const configured = { ...env, ADMIN_PASSWORD_HASH: record };
  const now = Date.UTC(2026, 10, 30);
  const token = createAdminSession(owner.userId, configured, now);
  assert.equal(validAdminSession(token, owner.userId, configured, now + 60_000), true);
  assert.equal(validAdminSession(token, "another-account", configured, now), false);
  assert.equal(validAdminSession(token + "x", owner.userId, configured, now), false);
  assert.equal(validAdminSession(token, owner.userId, configured, now + 30 * 60_000), false);
});

test("draft settings preserve required variables, use data once, and reject unknown model slots", () => {
  assert.throws(() => normalizeAiSettings({ prompts: { "assistant.setup": "Missing variable" } }), /placeholders/);
  assert.throws(() => normalizeAiSettings({ models: { "media.video": { openai: "disabled" } } }), /Video generation/);
  assert.throws(() => normalizeAiSettings({ behavior: { "manifesto.minWords": 180 } }), /minimum manifesto/);
  const settings = normalizeAiSettings({ prompts: { "assistant.setup": "Question: [[message]]" } });
  assert.equal(instruction({ MARKET_AGENT_AI_SETTINGS: settings }, "assistant.setup", { message: "[[anything]]" }), "Question: [[anything]]");
});

test("published conversation instructions and models reach the actual provider request", async (t) => {
  let actual;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(String(url), "https://api.openai.com/v1/responses");
    actual = JSON.parse(options.body);
    return Response.json({ output_text: "A sample answer." });
  });
  const result = await runProjectConversation({ workspace: { name: "Test Studio" }, message: "Draft a short greeting" }, {
    OPENAI_API_KEY: "test-key",
    MARKET_AGENT_AI_SETTINGS: normalizeAiSettings({
      models: { "assistant.reply": { openai: "test-custom-model", maxTokens: 321 } },
      prompts: { "assistant.replySystem": "[[operatorSystem]] Write in short sentences." },
    }),
  });
  assert.equal(actual.model, "test-custom-model");
  assert.equal(actual.max_output_tokens, 321);
  assert.match(actual.instructions, /Write in short sentences/);
  assert.match(actual.instructions, /External actions and approvals are enforced/);
  assert.match(actual.input, /Draft a short greeting/);
  assert.equal(result.reply, "A sample answer.");
});

test("editing future interview questions preserves the question and answer already saved", () => {
  const data = emptyBrandBuild();
  const pending = currentBrandGuide(data);
  const settings = normalizeAiSettings({ prompts: { "studio.question.audience": "Who uses it first, and why?" } });
  const next = answerBrandQuestion(pending, pending.question, "A small service for photographers", { MARKET_AGENT_AI_SETTINGS: settings });
  assert.equal(next.question, "Who uses it first, and why?");
  assert.equal(next.answers[0].question, pending.question);
  assert.equal(next.answers[0].answer, "A small service for photographers");
});

test("publishing uses an atomic expected revision check", async () => {
  let submitted;
  const database = { query: async (sql, args) => {
    assert.match(sql, /WHERE COALESCE\(\(SELECT MAX\(revision\)/);
    assert.match(sql, /ON CONFLICT DO NOTHING/);
    submitted = args;
    return { rows: args[0] === 2 ? [{ revision: 3 }] : [] };
  } };
  assert.equal((await saveAiSettings(database, owner, 2, {})).revision, 3);
  assert.equal(submitted[2], owner.userId);
  await assert.rejects(saveAiSettings(database, owner, 1, {}), { statusCode: 409 });
});


test("visible workflow tabs cover each editable prompt, model route, and automatic rule", async () => {
  const { adminWorkflows } = await import("../src/admin-workflows.ts");
  const tasks = adminWorkflows.flatMap(({ tasks }) => tasks);
  const catalog = describeAiSettings({});
  assert.deepEqual([...new Set(tasks.flatMap(({ prompts }) => prompts))].sort(), Object.keys(promptCatalog).sort());
  assert.deepEqual([...new Set(tasks.flatMap(({ models }) => models || []))].sort(), catalog.models.map(({ id }) => id).sort());
  assert.deepEqual([...new Set(tasks.flatMap(({ rules }) => rules || []))].sort(), catalog.behaviors.map(({ id }) => id).sort());
});

test("admin model routes distinguish brand access, setup access, and private media", () => {
  const catalog = describeAiSettings({}, { STARTER_OPENAI_API_KEY: "setup", MARKET_AGENT_TEXT_ONLY: "true", OPENAI_API_KEY: "managed", MARKET_AGENT_ACCESS_MODE: "managed" }, { ANTHROPIC_API_KEY: "private" });
  const route = (id) => catalog.models.find((entry) => entry.id === id).available;
  assert.deepEqual(route("brand.bible"), ["anthropic"]);
  assert.deepEqual(route("media.image"), []);
  assert.deepEqual(route("assistant.setup"), ["openai"]);
  assert.deepEqual(route("assistant.reply"), ["openai"]);
  assert.doesNotMatch(JSON.stringify(catalog), /API_KEY|:"private"|:"setup"/);
});

test("sample prompts use the same composed rules as production", async () => {
  const { previewCreativePrompt } = await import("../server/admin-prompt-preview.mjs");
  const settings = normalizeAiSettings({
    prompts: { "studio.logoDirection.symbol": "Draft a mark inspired by a ceramic handle." },
    behavior: { "manifesto.minWords": 95, "manifesto.maxWords": 120 },
  });
  const sampleEnv = { MARKET_AGENT_AI_SETTINGS: settings };
  assert.match(assembleSystemPrompt(sampleEnv, "studio.composeBible"), /95–120 words/);
  const logo = previewCreativePrompt("symbol", sampleEnv);
  assert.match(logo.input, /Draft a mark inspired by a ceramic handle/);
  assert.match(logo.input, /Field Notes Café/);
  assert.match(logo.fallback.openai.instructions, /standalone SVG/);
  assert.ok(logo.fallback.google.input.startsWith(logo.input));
  const video = previewCreativePrompt("video", sampleEnv);
  assert.match(video.input, /APPROVED BRAND BIBLE/);
  assert.match(video.input, /six|6-second/);
});

test("a custom marketing run sends the chosen behavior and task brief", async (t) => {
  let request;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(String(url), "https://api.openai.com/v1/responses");
    request = JSON.parse(options.body);
    return Response.json({ output_text: "A draft reply.", id: "test-result" });
  });
  const overrideEnv = {
    OPENAI_API_KEY: "test-key",
    MARKET_AGENT_AI_SETTINGS: normalizeAiSettings({
      prompts: { "agent.custom": "Create a concrete, usable draft.", "agent.careful": "Focus on one checked example." },
      models: { "agent.run": { openai: "private-model-123" } },
      behavior: { "agent.issueAudit": false },
    }),
  };
  await runMarketingAgent({ action: "chat", prompt: "Explain how to name a service.", intensity: "careful", useWeb: false }, overrideEnv);
  assert.equal(request.model, "private-model-123");
  assert.match(request.input, /Create a concrete, usable draft/);
  assert.match(request.input, /Focus on one checked example/);
  assert.doesNotMatch(request.input, /function instruction|agent.careful/);
});
