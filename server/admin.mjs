import { assembleSystemPrompt, canAssembleSystemPrompt, securedInstructions } from "./ai-prompts.mjs";
import { createHmac, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { isAdminOwner, requireUser } from "./auth.mjs";
import { getPool } from "./db.mjs";
import { describeAiSettings, normalizeAiSettings, readAiSettings, saveAiSettings, settingsError } from "./ai-settings.mjs";
import { ensureBuilderTables, readMethods, saveMethod } from "./brand-builder.mjs";
import { previewCreativePrompt } from "./admin-prompt-preview.mjs";
import { adminInsights } from "./admin-insights.mjs";
import { createModelVerifier, listProviderModels, verifyModelChanges } from "./model-verification.mjs";
import { loadUserApiEnv } from "./user-api-credentials.mjs";

const derive = promisify(scrypt);
const cookieName = "ma_admin";
const sessionLifetime = 30 * 60;
const attemptsAllowed = 5;

export async function verifyAdminPassword(password, record) {
  if (typeof password !== "string" || !password || password.length > 128 || !/^[\da-f]{32}:[\da-f]{128}$/i.test(record || "")) return false;
  const [salt, hash] = record.split(":");
  const derived = await derive(password, Buffer.from(salt, "hex"), 64);
  return timingSafeEqual(derived, Buffer.from(hash, "hex"));
}

function sessionKey(env) {
  const secret = env.CONNECTION_ENCRYPTION_KEY || env.CRON_SECRET;
  if (!secret || !/^[\da-f]{32}:[\da-f]{128}$/i.test(env.ADMIN_PASSWORD_HASH || "")) return null;
  return createHmac("sha256", secret).update("market-agent-admin:" + env.ADMIN_PASSWORD_HASH).digest();
}

export function createAdminSession(userId, env, now = Date.now()) {
  const key = sessionKey(env);
  if (!key) throw settingsError(503, "Admin access is awaiting server configuration.");
  const claims = Buffer.from(JSON.stringify({ sub: userId, exp: Math.floor(now / 1000) + sessionLifetime })).toString("base64url");
  return claims + "." + createHmac("sha256", key).update(claims).digest("base64url");
}

export function validAdminSession(token, userId, env, now = Date.now()) {
  const key = sessionKey(env);
  const parts = String(token || "").split(".");
  if (!key || parts.length !== 2 || parts[0].length > 700) return false;
  const [claims, signature] = parts;
  const expected = createHmac("sha256", key).update(claims).digest("base64url");
  const candidate = Buffer.from(signature);
  if (candidate.length !== expected.length || !timingSafeEqual(Buffer.from(expected), candidate)) return false;
  try {
    const { sub, exp } = JSON.parse(Buffer.from(claims, "base64url").toString("utf8"));
    return sub === userId && Number.isInteger(exp) && exp > Math.floor(now / 1000);
  } catch { return false; }
}

function sessionCookie(value, maxAge, env) {
  const secure = env.VERCEL || env.NODE_ENV === "production" ? "; Secure" : "";
  return `${cookieName}=${value}; Path=/api/admin; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`;
}

async function ensureAdminTables(database) {
  await database.query(`CREATE TABLE IF NOT EXISTS market_agent_ai_config_versions (
    revision INTEGER PRIMARY KEY, settings JSONB NOT NULL, updated_by TEXT NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await database.query(`CREATE TABLE IF NOT EXISTS market_agent_admin_attempts (
    user_id TEXT PRIMARY KEY, attempts INTEGER NOT NULL, started_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
}

async function recordUnlockAttempt(database, userId) {
  const { rows: [row] } = await database.query(
    `INSERT INTO market_agent_admin_attempts (user_id, attempts) VALUES ($1, 1)
      ON CONFLICT (user_id) DO UPDATE SET
        attempts = CASE WHEN market_agent_admin_attempts.started_at < NOW() - INTERVAL '10 minutes' THEN 1 ELSE LEAST(market_agent_admin_attempts.attempts + 1, 6) END,
        started_at = CASE WHEN market_agent_admin_attempts.started_at < NOW() - INTERVAL '10 minutes' THEN NOW() ELSE market_agent_admin_attempts.started_at END
      RETURNING attempts`, [userId],
  );
  if (Number(row.attempts) > attemptsAllowed) throw settingsError(429, "Too many attempts. Try again in ten minutes.");
}

async function history(database) {
  const { rows } = await database.query("SELECT revision, updated_at, settings FROM market_agent_ai_config_versions ORDER BY revision DESC LIMIT 20");
  const count = (value) => Object.keys(value || {}).length;
  return rows.map(({ revision, updated_at, settings }) => ({
    revision: Number(revision), publishedAt: new Date(updated_at).toISOString(),
    // How far this revision departs from the built-in defaults.
    custom: { prompts: count(settings?.prompts), models: count(settings?.models), rules: count(settings?.behavior) },
  }));
}

export async function adminRequest(req, body, env = process.env) {
  const account = await requireUser(req, env);
  if (!isAdminOwner(account, env)) throw settingsError(403, "This page is available to the app owner.");
  if (req.method === "GET" && req.query?.mode === "access") return { body: { owner: true } };
  if (!sessionKey(env)) throw settingsError(503, "Admin access is awaiting server configuration.");
  const database = getPool(env);
  if (req.method === "POST" && body?.action === "unlock") {
    await ensureAdminTables(database);
    await recordUnlockAttempt(database, account.userId);
    if (!await verifyAdminPassword(body.password, env.ADMIN_PASSWORD_HASH)) throw settingsError(403, "Incorrect admin password.");
    await database.query("DELETE FROM market_agent_admin_attempts WHERE user_id=$1", [account.userId]);
    return { cookie: sessionCookie(createAdminSession(account.userId, env), sessionLifetime, env), body: { unlocked: true } };
  }
  if (req.method === "POST" && body?.action === "lock") return { cookie: sessionCookie("", 0, env), body: { unlocked: false } };
  const token = String(req.headers.cookie || "").split(/;\s*/).find((entry) => entry.startsWith(cookieName + "="))?.slice(cookieName.length + 1);
  if (!validAdminSession(token, account.userId, env)) throw settingsError(423, "Unlock the admin page.");
  if (req.method === "GET") {
    await ensureBuilderTables(database);
    const [current, revisions, methods] = await Promise.all([readAiSettings(database), history(database), readMethods(database)]);
    const context = { ...env, MARKET_AGENT_AI_SETTINGS: current.settings };
    const accountEnv = await loadUserApiEnv(account.userId, context);
    const brandEnv = accountEnv.MARKET_AGENT_ACCESS_MODE === "byok"
      ? accountEnv : await loadUserApiEnv(account.userId, context, { brandBuilder: true });
    return { body: { ...current, history: revisions, methods, catalog: describeAiSettings(env, accountEnv, brandEnv) } };
  }
  if (req.method !== "POST") throw settingsError(405, "Method not allowed.");
  if (body?.action === "verify-model") {
    return { body: await createModelVerifier(account.userId, env)(body) };
  }
  if (body?.action === "insights") return { body: await adminInsights(database, body) };
  if (body?.action === "list-models") return { body: { models: await listProviderModels(account.userId, env) } };
  if (body?.action === "preview-system") {
    if (typeof body.id !== "string" || !canAssembleSystemPrompt(body.id)) throw settingsError(400, "Choose a system prompt.");
    const settings = normalizeAiSettings({ prompts: body.prompts, behavior: body.behavior });
    return { body: { input: securedInstructions(assembleSystemPrompt({ ...env, MARKET_AGENT_AI_SETTINGS: settings }, body.id)) } };
  }
  if (body?.action === "preview-creative") {
    const settings = normalizeAiSettings({ prompts: body.prompts });
    return { body: previewCreativePrompt(body.kind, { ...env, MARKET_AGENT_AI_SETTINGS: settings }) };
  }
  if (body?.action === "save-method") return { body: await saveMethod(database, account, body) };
  if (body?.action === "publish" || body?.action === "restore") {
    const current = await readAiSettings(database);
    if (current.revision !== body.revision) throw settingsError(409, "Configuration changed in another tab. Reload before publishing.");
    let settings = body.settings;
    if (body.action === "restore") {
      if (body.restoreRevision === 0) settings = {};
      else {
        const { rows: [row] } = await database.query("SELECT settings FROM market_agent_ai_config_versions WHERE revision=$1", [body.restoreRevision]);
        if (!row) throw settingsError(404, "That configuration revision was not found.");
        settings = row.settings;
      }
    }
    const normalized = normalizeAiSettings(settings);
    const modelEnv = { ...env, MARKET_AGENT_AI_SETTINGS: current.settings };
    await verifyModelChanges(current.settings, normalized, createModelVerifier(account.userId, modelEnv));
    const saved = await saveAiSettings(database, account, body.revision, normalized);
    return { body: { ...saved, history: await history(database) } };
  }
  throw settingsError(400, "Choose an admin action.");
}
