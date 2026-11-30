import { readFigmaSourcePreview, safeFetchPublic } from "./agent.mjs";
import { loadProjectForSectorResearch } from "./db.mjs";
import { assertSafeSvgMarkup } from "./svg-safety.mjs";

const maxBytes = 3 * 1024 * 1024;
const allowed = new Set(["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif", "image/svg+xml"]);
const fontTypes = new Set(["font/ttf", "font/otf", "font/woff", "font/woff2", "application/font-woff", "application/x-font-ttf", "application/octet-stream"]);
const unavailable = () => Object.assign(new Error("This asset could not be loaded for the PDF."), { statusCode: 404 });

export async function serveBrandPdfImage(account, res, projectId, asset) {
  if (!projectId || !asset || asset.length > 160) throw unavailable();
  const workspace = await loadProjectForSectorResearch(account.userId, projectId);
  const key = asset.slice(asset.indexOf(":") + 1);
  const catalog = asset.match(/^catalog-font:(\d{3}):([\p{L}\p{N} -]{1,100})$/u);
  const font = catalog || asset.startsWith("font:") && /^\d{1,3}$/.test(key);
  const figma = asset.startsWith("source:") && /^\d{1,3}$/.test(key);
  const signal = AbortSignal.timeout(9000);
  const url = asset.startsWith("logo:")
    ? workspace.brand?.logoVariants?.find((entry) => entry.id === key)?.url
      || (key === "saved-logo" ? workspace.brand?.logoDataUrl : "")
    : asset.startsWith("photo:") ? workspace.sourceMedia?.find((item) => item.id === key && item.kind === "image")?.url
      : catalog ? await catalogFont(catalog[2], Number(catalog[1]), signal).catch(() => "")
        : font ? workspace.brand?.fontSources?.[Number(key)]?.url
        : figma ? await readFigmaSourcePreview(workspace.sources?.[Number(key)]?.url || "", signal).catch(() => "") : "";
  if (!/^https:\/\//i.test(url || "")) throw unavailable();
  let upstream;
  try {
    upstream = await safeFetchPublic(url, { signal, headers: { Accept: font ? "font/*,application/octet-stream" : "image/*" } });
  } catch {
    throw unavailable();
  }
  const contentType = upstream.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (!upstream.ok || !upstream.body || !(font ? fontTypes : allowed).has(contentType) || Number(upstream.headers.get("content-length")) > maxBytes) {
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

async function catalogFont(family, weight, signal) {
  if (weight < 100 || weight > 900) return "";
  const css = new URL("https://fonts.googleapis.com/css2");
  css.searchParams.set("family", `${family}:wght@${weight}`);
  const response = await safeFetchPublic(css, { signal, headers: { "User-Agent": "Mozilla/5.0", Accept: "text/css" } });
  if (!response.ok) return "";
  return (await response.text()).match(/url\((https:\/\/fonts\.gstatic\.com\/[^\s)'"?]+\.(?:ttf|otf))\)/i)?.[1] || "";
}
