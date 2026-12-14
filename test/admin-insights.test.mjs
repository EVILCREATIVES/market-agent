import test from "node:test";
import assert from "node:assert/strict";
import { adminInsights, normalizeVisit, visitSource, visitorAddress } from "../server/admin-insights.mjs";

const id = "3f2b8c1e-9a4d-4e7b-8c21-5d6f7a8b9c0d";
const request = (headers = {}) => ({ headers: { "user-agent": "Mozilla/5.0 (Macintosh) Safari/605", host: "www.marketagent.shop", ...headers } });

test("a visit records the visitor's address, location, and origin", () => {
  const visit = normalizeVisit(request({
    "x-forwarded-for": "203.0.113.7, 10.0.0.1", "x-vercel-ip-country": "pt", "x-vercel-ip-city": "S%C3%A3o%20Paulo",
  }), { id, path: "/pricing", landingPath: "/", referrer: "https://www.google.com/search?q=x", seconds: 42.9, pageviews: 3 });
  assert.equal(visit.ip, "203.0.113.7");
  assert.equal(visit.country, "PT");
  assert.equal(visit.city, "São Paulo");
  assert.equal(visit.source, "google.com");
  assert.equal(visit.activeSeconds, 42);
  assert.equal(visit.pageviews, 3);
  assert.equal(visit.exitPath, "/pricing");
});

test("a campaign tag names the source, and the app's own pages count as direct", () => {
  assert.equal(visitSource({ referrer: "https://t.co/abc", utmSource: "Newsletter", ownHost: "" }), "newsletter");
  assert.equal(visitSource({ referrer: "https://www.marketagent.shop/about", utmSource: "", ownHost: "marketagent.shop" }), "direct");
  assert.equal(visitSource({ referrer: "", utmSource: "", ownHost: "marketagent.shop" }), "direct");
});

test("automated clients and malformed reports are not recorded", () => {
  assert.equal(normalizeVisit(request({ "user-agent": "Googlebot/2.1" }), { id }), null);
  assert.equal(normalizeVisit(request(), { id: "not-an-id" }), null);
  assert.equal(normalizeVisit(request({ "user-agent": "" }), { id }), null);
});

test("reported values are bounded", () => {
  const visit = normalizeVisit(request(), { id, path: "javascript:alert(1)", seconds: 9e9, pageviews: -4, utmSource: "x".repeat(500) });
  assert.equal(visit.exitPath, "/");
  assert.equal(visit.activeSeconds, 86_400);
  assert.equal(visit.pageviews, 1);
  assert.equal(visit.utmSource.length, 120);
  assert.equal(visitorAddress({ headers: {}, socket: { remoteAddress: "::ffff:127.0.0.1" } }), "127.0.0.1");
});

function fakeDatabase(tables) {
  return { query: async (sql, values = []) => {
    if (/^CREATE /.test(sql)) return { rows: [] };
    const missing = Object.keys(tables).find((name) => tables[name] === null && sql.includes(name));
    if (missing) throw Object.assign(new Error(`relation "${missing}" does not exist`), { code: "42P01" });
    const name = Object.keys(tables).filter((key) => tables[key] && sql.includes(key)).sort((a, b) => sql.indexOf(a) - sql.indexOf(b))[0];
    return { rows: name ? tables[name](sql, values) : [] };
  } };
}

test("the user list merges accounts, subscriptions, and activity, and tolerates unused features", async () => {
  const database = fakeDatabase({
    'neon_auth."user"': () => [{ id: "u1", email: "a@example.com", name: "A", created_at: "2026-01-02T00:00:00Z" }, { id: "u2", email: "b@example.com", name: "", created_at: "2026-03-01T00:00:00Z" }],
    'neon_auth."session"': null,
    market_agent_subscriptions: () => [{ user_id: "u1", plan_id: "P-1", status: "active", payer_email: "pay@example.com", subscription_id: "I-1", created_at: "2026-02-01T00:00:00Z", updated_at: "2026-02-01T00:05:00Z" }],
    market_agent_access_periods: () => [{ user_id: "u2", trial_started_at: "2026-03-01T00:00:00Z" }],
    market_agent_states: () => [{ user_id: "u1", created_at: "2026-01-02T00:00:00Z", updated_at: "2026-12-01T00:00:00Z", projects: 2 }],
    market_agent_runs: () => [{ user_id: "u1", total: "5", latest: "2026-11-01T00:00:00Z" }],
    market_agent_ai_usage_events: null,
    market_agent_visits: () => [{ user_id: "u1", ip: "203.0.113.7", country: "PT", city: "Lisbon", last_seen_at: "2026-12-10T00:00:00Z", total: "4", seconds: "300" }],
  });
  const { users, totals } = await adminInsights(database, { view: "users" });
  assert.deepEqual(totals.accounts, 2);
  assert.equal(totals.activeSubscriptions, 1);
  assert.equal(users[0].email, "a@example.com");
  assert.equal(users[0].subscription.status, "active");
  assert.equal(users[0].lastActiveAt, "2026-12-10T00:00:00.000Z");
  assert.equal(users[0].lastLocation, "Lisbon, PT");
  assert.equal(users[0].runs, 5);
  assert.equal(users[1].subscription, null);
  assert.equal(users[1].trialStartedAt, "2026-03-01T00:00:00.000Z");
});

test("the activity timeline merges every source newest first", async () => {
  const database = fakeDatabase({
    market_agent_runs: () => [{ at: "2026-05-02T00:00:00Z", user_id: "u1", summary: "Ran: Campaign", detail: "complete" }],
    market_agent_visits: () => [{ at: "2026-05-03T00:00:00Z", user_id: "", summary: "Visited /", detail: "203.0.113.7" }],
    'neon_auth."user"': (sql) => /SELECT id, email/.test(sql) ? [{ id: "u1", email: "a@example.com" }] : [{ at: "2026-05-01T00:00:00Z", user_id: "u1", summary: "Created an account", detail: "" }],
  });
  const { events, next, kinds } = await adminInsights(database, { view: "activity" });
  assert.deepEqual(events.map((event) => event.kind), ["visit", "run", "signup"]);
  assert.equal(events[1].email, "a@example.com");
  assert.equal(next, "");
  assert.ok(kinds.includes("subscription"));
});
