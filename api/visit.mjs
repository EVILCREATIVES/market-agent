import { recordVisit } from "../server/admin-insights.mjs";

// Visit reports are best-effort: a visitor never sees or waits on a failure here.
export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed." });
  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body;
    await recordVisit(req, body);
  } catch (error) {
    console.warn("[visit] Could not record a visit:", error?.message || error);
  }
  return res.status(204).end();
}
