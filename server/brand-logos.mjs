import { createHmac, timingSafeEqual } from "node:crypto";
import { get, put } from "@vercel/blob";
import { getPool } from "./db.mjs";
import { assertSafeSvgMarkup } from "./svg-safety.mjs";

export function createBrandLogoAccessUrl({ userId, projectId, pathname, origin }, env = process.env) {
  const expectedPrefix = `market-agent-assets/${encodeURIComponent(userId)}/${encodeURIComponent(projectId)}/brand-logos/`;
  const safePathname = String(pathname || "");
  if (!safePathname.startsWith(expectedPrefix)) throw brandLogoError("The logo upload destination is invalid.", 400);
  const payload = Buffer.from(JSON.stringify({ p: safePathname }), "utf8").toString("base64url");
  const signature = createHmac("sha256", signingKey(env)).update(payload).digest("base64url");
  return `${brandLogoOrigin(origin, env)}/api/brand-logo?token=${encodeURIComponent(`${payload}.${signature}`)}`;
}

export async function getBrandLogo(token, ifNoneMatch = "", env = process.env) {
  const [payload, signature] = String(token || "").split(".");
  if (!payload || !signature) throw brandLogoError("Invalid logo link.", 401);
  const expected = createHmac("sha256", signingKey(env)).update(payload).digest("base64url");
  const actualBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  if (actualBuffer.length !== expectedBuffer.length || !timingSafeEqual(actualBuffer, expectedBuffer)) throw brandLogoError("Invalid logo link.", 401);
  let pathname = "";
  try { pathname = String(JSON.parse(Buffer.from(payload, "base64url").toString("utf8"))?.p || ""); } catch { throw brandLogoError("Invalid logo link.", 401); }
  if (!pathname.startsWith("market-agent-assets/") || !pathname.includes("/brand-logos/")) throw brandLogoError("Invalid logo link.", 401);
  const result = await get(pathname, { access: "private", ifNoneMatch: ifNoneMatch || undefined });
  if (!result) throw brandLogoError("Logo not found.", 404);
  if (result.statusCode === 304) return result;
  if (result.statusCode !== 200 || !String(result.blob?.contentType || "").startsWith("image/")) throw brandLogoError("Logo not found.", 404);
  return result;
}

export async function adoptGeneratedBrandLogo({ userId, workspace, jobId, signature, name }, env = process.env) {
  const database = getPool(env);
  const { rows: [record] } = await database.query(
    `SELECT asset_url FROM market_agent_media_jobs WHERE id=$1 AND user_id=$2 AND project_id=$3
      AND status='complete' AND mime_type='image/svg+xml' AND usage->'brandArtwork'->>'signature'=$4`,
    [jobId, userId, workspace.id, signature],
  );
  if (!record?.asset_url) throw brandLogoError("This logo concept could not be found. Reload the guide and try again.", 404);
  const file = await get(record.asset_url, { access: "private" });
  if (file?.statusCode !== 200 || !file.stream) throw brandLogoError("This logo concept could not be opened.", 404);
  if (file.blob.size > 1024 * 1024) {
    await file.stream.cancel().catch(() => undefined);
    throw brandLogoError("This logo concept exceeds the supported file size.", 400);
  }
  const svg = await new Response(file.stream).text();
  assertSafeSvgMarkup(svg);
  const pathname = `market-agent-assets/${encodeURIComponent(userId)}/${encodeURIComponent(workspace.id)}/brand-logos/${encodeURIComponent(jobId)}.svg`;
  const url = createBrandLogoAccessUrl({ userId, projectId: workspace.id, pathname }, env);
  await put(pathname, svg, { access: "private", addRandomSuffix: false, allowOverwrite: true, contentType: "image/svg+xml" });
  const updatedAt = new Date().toISOString();
  const original = workspace.brand || {};
  const protectedFields = [...new Set([...(workspace.protectedFields || []), "brand.logoVariants", "brand.logoDataUrl", "brand.logoName"])];
  const variant = { id: jobId, name, usage: "primary", url, createdAt: updatedAt };
  const workspacePatch = { brand: { logoVariants: [...(original.logoVariants || []), variant], logoDataUrl: url, logoName: name }, protectedFields, updatedAt };
  const { rows: [saved] } = await database.query(
    `UPDATE market_agent_states AS workspace SET revision=revision+1, updated_at=NOW(), state=jsonb_set(state, '{projects}', (
      SELECT jsonb_agg(CASE WHEN project->>'id'=$2
        THEN project || $3::jsonb || jsonb_build_object('brand', COALESCE(project->'brand','{}'::jsonb) || ($3::jsonb->'brand'))
        ELSE project END ORDER BY position)
      FROM jsonb_array_elements(state->'projects') WITH ORDINALITY AS entries(project, position)
    )) WHERE user_id=$1 AND EXISTS (
      SELECT 1 FROM jsonb_array_elements(state->'projects') AS existing(project) WHERE project->>'id'=$2
        AND COALESCE(project->'brand'->>'logoDataUrl','')=$4
        AND COALESCE(project->'brand'->'logoVariants','[]'::jsonb)=$5::jsonb
        AND COALESCE(project->'protectedFields','[]'::jsonb)=$6::jsonb
    ) RETURNING revision`,
    [userId, workspace.id, JSON.stringify(workspacePatch), original.logoDataUrl || "", JSON.stringify(original.logoVariants || []), JSON.stringify(workspace.protectedFields || [])],
  );
  if (!saved) throw brandLogoError("The project's assets changed. Reload the guide before choosing a logo.", 409);
  return { workspacePatch, workspaceRevision: Number(saved.revision) };
}

function brandLogoOrigin(requestOrigin, env) {
  const value = String(env.APP_BASE_URL || env.MAILCHIMP_REDIRECT_BASE_URL || requestOrigin || "").trim().replace(/\/$/, "");
  if (!/^https?:\/\//i.test(value)) throw brandLogoError("The application URL is not configured.", 503);
  return value;
}

function signingKey(env) {
  const value = String(env.BRAND_ASSET_SIGNING_SECRET || env.CONNECTION_ENCRYPTION_KEY || "");
  if (value.length < 24) throw brandLogoError("Secure logo links are not configured.", 503);
  return value;
}

function brandLogoError(message, statusCode) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}
