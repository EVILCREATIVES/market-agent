import { safeFetchPublic } from "./agent.mjs";
import { loadProjectForSectorResearch } from "./db.mjs";
import { assertSafeSvgMarkup } from "./svg-safety.mjs";

const maxBytes = 3 * 1024 * 1024;
const allowed = new Set(["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif", "image/svg+xml"]);
const unavailable = () => Object.assign(new Error("This reference image could not be loaded for the PDF."), { statusCode: 404 });

export async function serveBrandPdfImage(account, res, projectId, asset) {
  if (!projectId || !asset || asset.length > 160) throw unavailable();
  const workspace = await loadProjectForSectorResearch(account.userId, projectId);
  const key = asset.slice(asset.indexOf(":") + 1);
  const url = asset.startsWith("logo:")
    ? workspace.brand?.logoVariants?.find((entry) => entry.id === key)?.url
      || (key === "saved-logo" ? workspace.brand?.logoDataUrl : "")
    : asset.startsWith("photo:") ? workspace.sourceMedia?.find((item) => item.id === key && item.kind === "image")?.url : "";
  if (!/^https:\/\//i.test(url || "")) throw unavailable();
  let upstream;
  try {
    upstream = await safeFetchPublic(url, { signal: AbortSignal.timeout(9000), headers: { Accept: "image/*" } });
  } catch {
    throw unavailable();
  }
  const contentType = upstream.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (!upstream.ok || !upstream.body || !allowed.has(contentType) || Number(upstream.headers.get("content-length")) > maxBytes) {
    await upstream.body?.cancel().catch(() => undefined);
    throw unavailable();
  }
  const reader = upstream.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw unavailable();
      chunks.push(value);
    }
  } catch {
    await reader.cancel().catch(() => undefined);
    throw unavailable();
  } finally {
    reader.releaseLock();
  }
  const bytes = Buffer.concat(chunks, size);
  if (contentType === "image/svg+xml") {
    assertSafeSvgMarkup(bytes.toString("utf8"));
    res.setHeader("Content-Security-Policy", "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox");
  }
  res.setHeader("Content-Type", contentType);
  res.setHeader("Content-Length", bytes.length);
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.statusCode = 200;
  return res.end(bytes);
}
