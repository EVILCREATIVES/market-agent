import assert from "node:assert/strict";
import { scryptSync } from "node:crypto";
import test from "node:test";
import { createAdminSession, validAdminSession, verifyAdminPassword } from "../server/admin.mjs";
import { isAdminOwner } from "../server/auth.mjs";
import { normalizeAiSettings, saveAiSettings } from "../server/ai-settings.mjs";
import { instruction } from "../server/ai-prompts.mjs";
import { runProjectConversation } from "../server/agent.mjs";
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
