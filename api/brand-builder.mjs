import { requireUser } from "../server/auth.mjs";
import { brandBuilderRequest } from "../server/brand-builder.mjs";
import { serveBrandPdfImage } from "../server/brand-pdf-image.mjs";

export const config = { maxDuration: 300 };

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (!["GET", "POST"].includes(req.method)) return res.status(405).json({ error: "Method not allowed" });
  try {
    const account = await requireUser(req);
    const projectId = String((req.method === "GET" ? req.query?.projectId : req.body?.projectId) || "").trim();
    if (req.method === "GET" && req.query?.mode === "pdf-image") return await serveBrandPdfImage(account, res, projectId, String(req.query?.asset || ""));
    const body = req.method === "POST" ? req.body : req.query?.mode === "artwork" ? { action: "read-artwork", version: req.query?.version } : {};
    return res.status(200).json(await brandBuilderRequest(account, projectId, body));
  } catch (error) {
    const action = req.body?.action;
    if ((req.method === "GET" || ["draft-guided", "draft-system"].includes(action)) && (error.statusCode || 500) >= 500) {
      console.warn("[brand-builder]", req.method === "GET" ? "read" : action, error.brandIssue || error.code || "unexpected_failure");
    }
    return res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : "Build Your Brand could not finish that action. Your current work is saved." });
  }
}
