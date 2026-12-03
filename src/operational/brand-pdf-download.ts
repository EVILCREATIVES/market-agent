import type { RGB } from "pdf-lib";
import { apiFetch } from "../auth";
import { brandPdfTitles, createBrandPdf, type BrandPdfInput, type PdfBrandFont } from "./brand-pdf";
import type { BrandLogoVariant, ProductWorkspace } from "./types";
import { figmaReferences } from "./brand-publication";
import { loadLibraryImage, type BrandArtwork } from "./brand-artwork";
import { publicationLogos } from "./brand-publication-logo.mjs";

const paletteFields = { primary: "primaryColor", secondary: "secondaryColor", accent: "accentColor", paper: "neutralLightColor", ink: "neutralDarkColor" } as const;
const logoUses: Record<BrandLogoVariant["usage"], string> = {
  primary: "Primary", email: "Email", light: "Light backgrounds", dark: "Dark backgrounds", icon: "Icon", other: "Additional mark",
};

function dataBytes(url: string) {
  const raw = atob(url.slice(url.indexOf(",") + 1));
  return Uint8Array.from(raw, (letter) => letter.charCodeAt(0));
}

function drawUnicode(text: string, size: number, bold: boolean, paint: RGB) {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!context) return;
  const font = `${bold ? 700 : 400} ${size * 3}px system-ui, sans-serif`;
  context.font = font;
  canvas.width = Math.ceil(context.measureText(text).width) + 6;
  canvas.height = Math.ceil(size * 4);
  context.font = font;
  context.textBaseline = "alphabetic";
  context.fillStyle = `rgb(${Math.round(paint.red * 255)}, ${Math.round(paint.green * 255)}, ${Math.round(paint.blue * 255)})`;
  context.fillText(text, 1, canvas.height * .8);
  return { bytes: dataBytes(canvas.toDataURL("image/png")), width: canvas.width / 3, height: canvas.height / 3 };
}

async function rasterImage(blob: Blob, transparent: boolean) {
  if (!blob.type.startsWith("image/") || blob.size > 18 * 1024 * 1024) return;
  const url = URL.createObjectURL(blob);
  try {
    const source = new Image();
    source.src = url;
    await source.decode();
    if (!source.naturalWidth || !source.naturalHeight) return;
    const scale = Math.min(1, 1150 / Math.max(source.naturalWidth, source.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(source.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(source.naturalHeight * scale));
    const graphics = canvas.getContext("2d");
    if (!graphics) return;
    if (!transparent) {
      graphics.fillStyle = "white";
      graphics.fillRect(0, 0, canvas.width, canvas.height);
    }
    graphics.drawImage(source, 0, 0, canvas.width, canvas.height);
    const format = transparent ? "png" as const : "jpg" as const;
    return { format, bytes: dataBytes(canvas.toDataURL(transparent ? "image/png" : "image/jpeg", .84)) };
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function loadBrandFonts(input: BrandPdfInput, workspace: ProductWorkspace) {
  const fonts = new Map<string, PdfBrandFont>();
  const sources = workspace.brand.fontSources || [];
  const rules = input.system.design?.typography || [];
  const cached = new Map<string, Promise<Uint8Array | undefined>>();
  const request = { credentials: "omit", referrerPolicy: "no-referrer" } as const;
  const read = async (response?: Response) => {
    if (!response?.ok || Number(response.headers.get("content-length")) > 3 * 1024 * 1024) return;
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength > 3 * 1024 * 1024) return;
    const bytes = new Uint8Array(buffer);
    const signature = String.fromCharCode(...bytes.subarray(0, 4));
    if (signature === "OTTO" || signature === "\u0000\u0001\u0000\u0000") return bytes;
  };
  const file = (asset: string, signal: AbortSignal) => apiFetch(`/api/brand-builder?projectId=${encodeURIComponent(workspace.id)}&mode=pdf-image&asset=${encodeURIComponent(asset)}`, { signal }).catch(() => undefined);
  await Promise.all(rules.map(async ({ family, role, weight }) => {
    if (!family || !weight) return;
    const index = sources.findIndex((source) => {
      const [min, max = min] = (source.weight || "400").split(/\s+/).map(Number);
      return source.family.toLowerCase() === family.toLowerCase() && /^https:\/\//i.test(source.url) && (!source.style || source.style === "normal") && min <= weight && weight <= max;
    });
    const key = `${family}:${weight}`;
    if (!cached.has(key)) cached.set(key, (async () => {
      const signal = AbortSignal.timeout(9000);
      if (index >= 0) {
        const response = await fetch(sources[index].url, { ...request, signal }).catch(() => undefined);
        const data = await read(response) || (!response?.ok ? await read(await file(`font:${index}`, signal)) : undefined);
        if (data) return data;
      }
      if (!/^[\p{L}\p{N} -]{1,100}$/u.test(family)) return;
      return read(await file(`catalog-font:${weight}:${family}`, signal));
    })().catch(() => undefined));
    const bytes = await cached.get(key);
    if (bytes) fonts.set(role, { bytes, family, weight });
  }));
  return fonts;
}

export async function downloadBrandPdf(input: BrandPdfInput, workspace: ProductWorkspace, artwork?: BrandArtwork, hiddenReferences: string[] = []) {
  const saved = publicationLogos(workspace.brand);
  const variants = saved.length || !artwork?.logo ? saved : [{ id: artwork.logo.id, name: artwork.logo.name, url: "", usage: "primary" as const }];
  const includeGuide = input.kind === "guidelines" || input.kind === "all";
  const selectedLogos = includeGuide ? variants : variants.slice(0, 1);
  const logos = selectedLogos.map(({ id, name, usage }) => ({ id, name, use: logoUses[usage], dark: usage === "dark" }));
  const sourceCover = workspace.sourceMedia.find((asset) => asset.kind === "image" && asset.recommendation === "reuse"
    && !/\b(?:logo|icon|favicon)\b/i.test(`${asset.name} ${asset.role}`) && /^https:\/\//i.test(asset.url));
  const coverImage = artwork?.cover || (sourceCover && { id: sourceCover.id, name: sourceCover.name, source: "connected" as const, observation: sourceCover.role, url: sourceCover.url });
  const references = includeGuide ? artwork?.references || input.system.design?.references || [] : [];
  const deckPreviews = includeGuide || !coverImage ? figmaReferences(workspace.sources || [], hiddenReferences) : [];
  const images: NonNullable<BrandPdfInput["images"]> = new Map();
  let omitted = 0;
  const requests = [
    ...selectedLogos.map(({ id, url }) => ({ key: `logo:${id}`, id, url, source: url ? "logo" : "library", transparent: true })),
    ...[...new Map([...references, ...(coverImage ? [coverImage] : [])].map((item) => [item.id, item])).values()].map((item) => ({
      key: `photo:${item.id}`, url: item.url || workspace.sourceMedia.find(({ id }) => id === item.id)?.url || "",
      source: item.source, id: item.id, transparent: false,
    })),
  ];
  const [fonts] = await Promise.all([loadBrandFonts(input, workspace), Promise.all(requests.map(async (item) => {
    try {
      const signal = AbortSignal.timeout(12000);
      let response: Response | undefined;
      if (item.source === "library") {
        response = await loadLibraryImage(item.id);
      } else if ((item.source === "generated" && item.url.startsWith("/api/media-asset?"))
        || (item.source === "logo" && item.url.startsWith("/api/brand-logo?"))) {
        response = await fetch(item.url, { signal });
      } else {
        if (/^(?:https?:\/\/|data:image\/)/i.test(item.url)) {
          response = await fetch(item.url, { signal, credentials: "omit", referrerPolicy: "no-referrer" }).catch(() => undefined);
        }
        if (!response?.ok && /^https:\/\//i.test(item.url)) {
          response = await apiFetch(`/api/brand-builder?projectId=${encodeURIComponent(workspace.id)}&mode=pdf-image&asset=${encodeURIComponent(item.key)}`, { signal });
        }
      }
      const image = response?.ok ? await rasterImage(await response.blob(), item.transparent || Boolean(response.headers.get("content-type")?.startsWith("image/svg+xml"))) : undefined;
      if (image) images.set(item.key, image);
      else omitted += 1;
    } catch {
      omitted += 1;
    }
  })), Promise.all(deckPreviews.map(async (source) => {
    try {
      const response = await apiFetch(`/api/brand-builder?projectId=${encodeURIComponent(workspace.id)}&mode=pdf-image&asset=${encodeURIComponent(source.id)}`, { signal: AbortSignal.timeout(11000) });
      const image = response.ok ? await rasterImage(await response.blob(), false) : undefined;
      if (image) images.set(source.id, image);
    } catch { /* An unavailable deck preview is still available as a source link. */ }
  }))]);
  const palette = Object.entries(paletteFields).flatMap(([role, key]) => {
    const value = workspace.brand[key];
    return /^#[\da-f]{6}$/i.test(value) ? [{ role: role as keyof typeof paletteFields, value }] : [];
  });
  const bytes = await createBrandPdf({ ...input, logos, images, palette, fonts, deckPreviews, coverImageId: coverImage?.id, artwork }, drawUnicode);
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: "application/pdf" }));
  const name = input.system.name.replace(/[\\/:*?"<>|\x00-\x1f]/g, "-").trim().slice(0, 90) || "Brand";
  const edition = input.version ? `v${input.version}` : "Draft";
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${name} - ${brandPdfTitles[input.kind]} - ${edition}.pdf`;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  return { omitted };
}
