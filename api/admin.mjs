import { adminRequest } from "../server/admin.mjs";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    if (!["GET", "POST"].includes(req.method)) return res.status(405).json({ error: "Method not allowed." });
    const result = await adminRequest(req, req.body);
    if (result.cookie) res.setHeader("Set-Cookie", result.cookie);
    return res.status(200).json(result.body);
  } catch (error) {
    return res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : "Admin settings could not be loaded or saved." });
  }
}
