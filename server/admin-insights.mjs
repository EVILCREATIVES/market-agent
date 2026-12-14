import { requireUser } from "./auth.mjs";
import { getPool } from "./db.mjs";

// Owner-facing record of who uses the app: accounts, visits, and a single
// timeline assembled from the tables the app already writes. Visits are kept
// permanently so the owner can always look back over the full history.

const schemaByDatabase = new WeakMap();
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-9][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const botPattern = /bot|crawl|spider|slurp|preview|monitor|headless|lighthouse|pingdom|uptime|facebookexternalhit|curl\/|wget\/|python-requests|vercel-screenshot/i;
const pageSize = 200;

export function ensureVisitTables(database) {
  if (!schemaByDatabase.has(database)) {
    const promise = (async () => {
      await database.query(`CREATE TABLE IF NOT EXISTS market_agent_visits (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL DEFAULT '',
        ip TEXT NOT NULL DEFAULT '',
        country TEXT NOT NULL DEFAULT '',
        region TEXT NOT NULL DEFAULT '',
        city TEXT NOT NULL DEFAULT '',
        referrer TEXT NOT NULL DEFAULT '',
        source TEXT NOT NULL DEFAULT '',
        utm_source TEXT NOT NULL DEFAULT '',
        utm_medium TEXT NOT NULL DEFAULT '',
        utm_campaign TEXT NOT NULL DEFAULT '',
        landing_path TEXT NOT NULL DEFAULT '',
        exit_path TEXT NOT NULL DEFAULT '',
        user_agent TEXT NOT NULL DEFAULT '',
        pageviews INTEGER NOT NULL DEFAULT 1,
        active_seconds INTEGER NOT NULL DEFAULT 0,
        started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
      await database.query("CREATE INDEX IF NOT EXISTS market_agent_visits_started_idx ON market_agent_visits (started_at DESC)");
      await database.query("CREATE INDEX IF NOT EXISTS market_agent_visits_user_idx ON market_agent_visits (user_id, started_at DESC)");
    })().catch((error) => { schemaByDatabase.delete(database); throw error; });
    schemaByDatabase.set(database, promise);
  }
  return schemaByDatabase.get(database);
}

const text = (value, max) => (typeof value === "string" ? value : "").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, max);
const header = (req, name) => {
  const value = req.headers?.[name];
  return String(Array.isArray(value) ? value[0] : value || "");
};

export function visitorAddress(req) {
  const forwarded = header(req, "x-forwarded-for").split(",")[0].trim();
  const address = forwarded || header(req, "x-real-ip").trim() || String(req.socket?.remoteAddress || "");
  return address.replace(/^::ffff:/, "").slice(0, 64);
}

function decoded(value) {
  try { return decodeURIComponent(value); } catch { return value; }
}

function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, "").toLowerCase(); } catch { return ""; }
}

/** A short label for where the visitor came from. A campaign tag wins over the referring site. */
export function visitSource({ referrer, utmSource, ownHost }) {
  if (utmSource) return utmSource.toLowerCase();
  const host = hostOf(referrer);
  if (!host || (ownHost && host === ownHost.replace(/^www\./, "").toLowerCase())) return "direct";
  return host;
}

export function normalizeVisit(req, body) {
  const id = text(body?.id, 40);
  const userAgent = text(header(req, "user-agent"), 400);
  if (!uuidPattern.test(id) || !userAgent || botPattern.test(userAgent)) return null;
  const path = (value) => { const cleaned = text(value, 300); return cleaned.startsWith("/") ? cleaned : "/"; };
  const count = (value, max) => Math.min(max, Math.max(0, Math.floor(Number(value) || 0)));
  const referrer = text(body?.referrer, 500);
  const utmSource = text(body?.utmSource, 120);
  return {
    id,
    ip: visitorAddress(req),
    country: text(header(req, "x-vercel-ip-country"), 8).toUpperCase(),
    region: text(header(req, "x-vercel-ip-country-region"), 16),
    city: text(decoded(header(req, "x-vercel-ip-city")), 120),
    referrer,
    source: visitSource({ referrer, utmSource, ownHost: header(req, "x-forwarded-host") || header(req, "host") }),
    utmSource,
    utmMedium: text(body?.utmMedium, 120),
    utmCampaign: text(body?.utmCampaign, 160),
    landingPath: path(body?.landingPath),
    exitPath: path(body?.path),
    userAgent,
    pageviews: Math.max(1, count(body?.pageviews, 10_000)),
    activeSeconds: count(body?.seconds, 86_400),
  };
}

/** Public endpoint: every page load reports itself, then keeps its duration up to date. */
export async function recordVisit(req, body, env = process.env) {
  const visit = normalizeVisit(req, body);
  if (!visit) return { recorded: false };
  let userId = "";
  if (header(req, "authorization")) {
    try { ({ userId } = await requireUser(req, env)); } catch { /* An anonymous visit is still a visit. */ }
  }
  const database = getPool(env);
  await ensureVisitTables(database);
  // The first report fixes where the visit came from; later reports only extend it.
  await database.query(
    `INSERT INTO market_agent_visits
       (id, user_id, ip, country, region, city, referrer, source, utm_source, utm_medium, utm_campaign,
        landing_path, exit_path, user_agent, pageviews, active_seconds)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
     ON CONFLICT (id) DO UPDATE SET
       user_id = CASE WHEN EXCLUDED.user_id <> '' THEN EXCLUDED.user_id ELSE market_agent_visits.user_id END,
       exit_path = EXCLUDED.exit_path,
       pageviews = GREATEST(market_agent_visits.pageviews, EXCLUDED.pageviews),
       active_seconds = GREATEST(market_agent_visits.active_seconds, EXCLUDED.active_seconds),
       last_seen_at = NOW()`,
    [visit.id, userId, visit.ip, visit.country, visit.region, visit.city, visit.referrer, visit.source, visit.utmSource,
      visit.utmMedium, visit.utmCampaign, visit.landingPath, visit.exitPath, visit.userAgent, visit.pageviews, visit.activeSeconds],
  );
  return { recorded: true };
}

// Some tables are created the first time their feature is used, so a missing
// table means "nothing happened yet" rather than a failure.
async function rowsOrNone(database, sql, values = []) {
  try { return (await database.query(sql, values)).rows; } catch (error) {
    if (["42P01", "42703", "3F000"].includes(String(error?.code || error?.cause?.code || ""))) return [];
    if (/does not exist/i.test(String(error?.message || ""))) return [];
    throw error;
  }
}

const iso = (value) => { const date = value ? new Date(value) : null; return date && !Number.isNaN(date.getTime()) ? date.toISOString() : ""; };
// Neon Auth owns these tables, so read them as JSON and accept either naming style.
const authTime = (alias, camel, snake) => `COALESCE(to_jsonb(${alias})->>'${camel}', to_jsonb(${alias})->>'${snake}')::timestamptz`;

function visitRow(row) {
  return {
    id: row.id, userId: row.user_id, email: row.email || "", ip: row.ip, country: row.country, region: row.region, city: row.city,
    source: row.source, referrer: row.referrer, utmSource: row.utm_source, utmMedium: row.utm_medium, utmCampaign: row.utm_campaign,
    landingPath: row.landing_path, exitPath: row.exit_path, userAgent: row.user_agent,
    pageviews: Number(row.pageviews), seconds: Number(row.active_seconds), startedAt: iso(row.started_at), lastSeenAt: iso(row.last_seen_at),
  };
}

async function emailsById(database) {
  const rows = await rowsOrNone(database, 'SELECT id, email FROM neon_auth."user"');
  return new Map(rows.map((row) => [String(row.id), String(row.email || "")]));
}

async function listUsers(database) {
  const [accounts, subscriptions, trials, states, runs, usage, visits, sessions] = await Promise.all([
    rowsOrNone(database, `SELECT id, email, to_jsonb(u)->>'name' AS name, ${authTime("u", "createdAt", "created_at")} AS created_at FROM neon_auth."user" u`),
    rowsOrNone(database, "SELECT user_id, plan_id, status, payer_email, subscription_id, created_at, updated_at FROM market_agent_subscriptions"),
    rowsOrNone(database, "SELECT user_id, trial_started_at FROM market_agent_access_periods"),
    rowsOrNone(database, "SELECT user_id, created_at, updated_at, jsonb_array_length(COALESCE(state->'projects', '[]'::jsonb)) AS projects FROM market_agent_states"),
    rowsOrNone(database, "SELECT user_id, COUNT(*) AS total, MAX(created_at) AS latest FROM market_agent_runs GROUP BY user_id"),
    rowsOrNone(database, "SELECT user_id, COUNT(*) AS total, COALESCE(SUM(estimated_cost_cents), 0) AS cents, MAX(created_at) AS latest FROM market_agent_ai_usage_events GROUP BY user_id"),
    rowsOrNone(database, `SELECT DISTINCT ON (user_id) user_id, ip, country, city, last_seen_at,
        COUNT(*) OVER (PARTITION BY user_id) AS total, SUM(active_seconds) OVER (PARTITION BY user_id) AS seconds
      FROM market_agent_visits WHERE user_id <> '' ORDER BY user_id, last_seen_at DESC`),
    rowsOrNone(database, `SELECT COALESCE(to_jsonb(s)->>'userId', to_jsonb(s)->>'user_id') AS user_id, COUNT(*) AS total,
        MAX(${authTime("s", "createdAt", "created_at")}) AS latest FROM neon_auth."session" s GROUP BY 1`),
  ]);
  const users = new Map();
  const entry = (id) => {
    const key = String(id || "");
    if (!users.has(key)) users.set(key, { userId: key, email: "", name: "", signedUpAt: "", subscription: null, trialStartedAt: "", projects: 0, workspaceUpdatedAt: "", runs: 0, aiRequests: 0, aiCostCents: 0, visits: 0, visitSeconds: 0, signIns: 0, lastIp: "", lastLocation: "", lastActiveAt: "" });
    return users.get(key);
  };
  const touch = (user, value) => { const time = iso(value); if (time > user.lastActiveAt) user.lastActiveAt = time; };
  for (const row of accounts) Object.assign(entry(row.id), { email: String(row.email || ""), name: String(row.name || ""), signedUpAt: iso(row.created_at) });
  for (const row of subscriptions) {
    entry(row.user_id).subscription = { plan: row.plan_id, status: row.status, payerEmail: row.payer_email, subscriptionId: row.subscription_id, startedAt: iso(row.created_at), updatedAt: iso(row.updated_at) };
  }
  for (const row of trials) entry(row.user_id).trialStartedAt = iso(row.trial_started_at);
  for (const row of states) { const user = entry(row.user_id); user.projects = Number(row.projects); user.workspaceUpdatedAt = iso(row.updated_at); touch(user, row.updated_at); }
  for (const row of runs) { const user = entry(row.user_id); user.runs = Number(row.total); touch(user, row.latest); }
  for (const row of usage) { const user = entry(row.user_id); user.aiRequests = Number(row.total); user.aiCostCents = Number(row.cents); touch(user, row.latest); }
  for (const row of sessions) { const user = entry(row.user_id); user.signIns = Number(row.total); touch(user, row.latest); }
  for (const row of visits) {
    const user = entry(row.user_id);
    Object.assign(user, { visits: Number(row.total), visitSeconds: Number(row.seconds), lastIp: row.ip, lastLocation: [row.city, row.country].filter(Boolean).join(", ") });
    touch(user, row.last_seen_at);
  }
  const list = [...users.values()].filter((user) => user.userId);
  list.sort((a, b) => (b.lastActiveAt || b.signedUpAt).localeCompare(a.lastActiveAt || a.signedUpAt));
  return {
    users: list,
    totals: {
      accounts: list.length,
      activeSubscriptions: list.filter((user) => user.subscription?.status === "active").length,
      activeLast7Days: list.filter((user) => user.lastActiveAt && Date.parse(user.lastActiveAt) > Date.now() - 7 * 86_400_000).length,
    },
  };
}

function cursor(value) {
  const date = new Date(typeof value === "string" && value ? value : Date.now() + 60_000);
  return Number.isNaN(date.getTime()) ? new Date(Date.now() + 60_000).toISOString() : date.toISOString();
}

async function listVisits(database, before) {
  const top = (column) => rowsOrNone(database,
    `SELECT ${column} AS label, COUNT(*) AS visits, COUNT(DISTINCT ip) AS visitors FROM market_agent_visits
      WHERE ${column} <> '' GROUP BY 1 ORDER BY visits DESC LIMIT 12`);
  const [rows, [totals], sources, countries, emails] = await Promise.all([
    rowsOrNone(database, "SELECT * FROM market_agent_visits WHERE started_at < $1 ORDER BY started_at DESC LIMIT $2", [cursor(before), pageSize]),
    rowsOrNone(database, `SELECT COUNT(*) AS visits, COUNT(DISTINCT ip) AS visitors, COALESCE(ROUND(AVG(active_seconds)), 0) AS average_seconds,
        COALESCE(SUM(active_seconds), 0) AS total_seconds, MIN(started_at) AS since FROM market_agent_visits`),
    top("source"), top("country"), emailsById(database),
  ]);
  const ranked = (list) => list.map((row) => ({ label: row.label, visits: Number(row.visits), visitors: Number(row.visitors) }));
  return {
    visits: rows.map((row) => visitRow({ ...row, email: emails.get(row.user_id) })),
    next: rows.length === pageSize ? iso(rows.at(-1).started_at) : "",
    totals: { visits: Number(totals?.visits || 0), visitors: Number(totals?.visitors || 0), averageSeconds: Number(totals?.average_seconds || 0), totalSeconds: Number(totals?.total_seconds || 0), since: iso(totals?.since) },
    sources: ranked(sources), countries: ranked(countries),
  };
}

// Every source answers the same question: what happened before this moment?
const activitySources = [
  { kind: "signup", sql: `SELECT ${authTime("u", "createdAt", "created_at")} AS at, id AS user_id, 'Created an account' AS summary, '' AS detail FROM neon_auth."user" u` },
  { kind: "signin", sql: `SELECT ${authTime("s", "createdAt", "created_at")} AS at, COALESCE(to_jsonb(s)->>'userId', to_jsonb(s)->>'user_id') AS user_id, 'Signed in' AS summary,
      COALESCE(to_jsonb(s)->>'ipAddress', to_jsonb(s)->>'ip_address', '') AS detail FROM neon_auth."session" s` },
  { kind: "trial", sql: "SELECT trial_started_at AS at, user_id, 'Started the demo period' AS summary, '' AS detail FROM market_agent_access_periods" },
  { kind: "subscription", sql: "SELECT created_at AS at, user_id, 'Started a subscription checkout' AS summary, plan_id AS detail FROM market_agent_subscriptions" },
  { kind: "subscription", sql: "SELECT updated_at AS at, user_id, 'Subscription is now ' || status AS summary, plan_id || CASE WHEN payer_email <> '' THEN ' · ' || payer_email ELSE '' END AS detail FROM market_agent_subscriptions WHERE updated_at > created_at" },
  { kind: "payment", sql: "SELECT received_at AS at, '' AS user_id, 'PayPal event' AS summary, event_type AS detail FROM market_agent_paypal_events" },
  { kind: "run", sql: "SELECT created_at AS at, user_id, 'Ran: ' || COALESCE(NULLIF(data->>'title', ''), data->>'action', 'agent task') AS summary, COALESCE(data->>'status', '') AS detail FROM market_agent_runs" },
  { kind: "brand", sql: "SELECT updated_at AS at, user_id, 'Updated a brand build' AS summary, 'Revision ' || revision AS detail FROM market_agent_brand_builds" },
  { kind: "media", sql: "SELECT created_at AS at, user_id, 'Requested ' || kind || ': ' || title AS summary, status AS detail FROM market_agent_media_jobs" },
  { kind: "newsletter", sql: "SELECT created_at AS at, user_id, 'Created a newsletter' AS summary, status AS detail FROM market_agent_newsletters" },
  { kind: "delivery", sql: "SELECT created_at AS at, user_id, 'Prepared a ' || channel || ' delivery' AS summary, status AS detail FROM market_agent_delivery_jobs" },
  { kind: "connection", sql: "SELECT connected_at AS at, user_id, 'Connected ' || provider AS summary, account_email AS detail FROM market_agent_connections" },
  { kind: "ai", sql: "SELECT created_at AS at, user_id, 'AI request: ' || purpose AS summary, access_mode || ' · ' || ROUND(estimated_cost_cents / 100.0, 2) || ' USD est.' AS detail FROM market_agent_ai_usage_events" },
  { kind: "visit", sql: `SELECT started_at AS at, user_id, 'Visited ' || landing_path AS summary,
      CONCAT_WS(' · ', NULLIF(ip, ''), NULLIF(CONCAT_WS(', ', NULLIF(city, ''), NULLIF(country, '')), ''), 'from ' || source, active_seconds || 's') AS detail FROM market_agent_visits` },
];
export const activityKinds = [...new Set(activitySources.map(({ kind }) => kind))];

async function listActivity(database, before, kind) {
  const sources = activitySources.filter((source) => !kind || source.kind === kind);
  const [groups, emails] = await Promise.all([
    Promise.all(sources.map(async (source) => (await rowsOrNone(database,
      `SELECT * FROM (${source.sql}) events WHERE at IS NOT NULL AND at < $1 ORDER BY at DESC LIMIT $2`, [cursor(before), pageSize]))
      .map((row) => ({ kind: source.kind, at: iso(row.at), userId: String(row.user_id || ""), summary: String(row.summary || ""), detail: String(row.detail || "") })))),
    emailsById(database),
  ]);
  const events = groups.flat().filter((event) => event.at).sort((a, b) => b.at.localeCompare(a.at)).slice(0, pageSize)
    .map((event) => ({ ...event, email: emails.get(event.userId) || "" }));
  // A full page means at least one source may hold older events.
  return { events, next: groups.some((group) => group.length === pageSize) && events.length ? events.at(-1).at : "", kinds: activityKinds };
}

export async function adminInsights(database, body) {
  await ensureVisitTables(database);
  const before = typeof body?.before === "string" ? body.before : "";
  if (body?.view === "visits") return listVisits(database, before);
  if (body?.view === "activity") return listActivity(database, before, activityKinds.includes(body?.kind) ? body.kind : "");
  return listUsers(database);
}
