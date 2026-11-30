import type { RGB } from "pdf-lib";
import { apiFetch } from "../auth";
import { brandPdfTitles, createBrandPdf, type BrandPdfInput } from "./brand-pdf";
import type { BrandLogoVariant, ProductWorkspace } from "./types";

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

export async function downloadBrandPdf(input: BrandPdfInput, workspace: ProductWorkspace) {
  const variants = workspace.brand.logoVariants.length ? workspace.brand.logoVariants : workspace.brand.logoDataUrl
    ? [{ id: "saved-logo", name: workspace.brand.logoName || input.system.name, url: workspace.brand.logoDataUrl, usage: "primary" as const }] : [];
  const includeGuide = input.kind === "guidelines" || input.kind === "all";
  const selectedLogos = includeGuide ? variants : [variants.find(({ usage }) => usage === "primary") || variants[0]].filter(Boolean);
  const logos = selectedLogos.map(({ id, name, usage }) => ({ id, name, use: logoUses[usage], dark: usage === "dark" }));
  const references = includeGuide ? input.system.design?.references || [] : [];
  const images = new Map();
  let omitted = 0;
  const requests = [
    ...selectedLogos.map(({ id, url }) => ({ key: `logo:${id}`, id, url, library: false, transparent: true })),
    ...references.map((item) => ({
      key: `photo:${item.id}`, url: workspace.sourceMedia.find(({ id }) => id === item.id)?.url || "",
      library: item.source === "library", id: item.id, transparent: false,
    })),
  ];
  await Promise.all(requests.map(async (item) => {
    try {
      const signal = AbortSignal.timeout(12000);
      let response: Response | undefined;
      if (item.library) {
        response = await apiFetch(`/api/project-asset?id=${encodeURIComponent(item.id)}&type=asset`, { signal });
      } else {
        if (/^(?:https:\/\/|data:image\/)/i.test(item.url)) {
          response = await fetch(item.url, { signal, credentials: "omit", referrerPolicy: "no-referrer" }).catch(() => undefined);
        }
        if (!response?.ok && /^https:\/\//i.test(item.url)) {
          response = await apiFetch(`/api/brand-builder?projectId=${encodeURIComponent(workspace.id)}&mode=pdf-image&asset=${encodeURIComponent(item.key)}`, { signal });
        }
      }
      const image = response?.ok ? await rasterImage(await response.blob(), item.transparent) : undefined;
      if (image) images.set(item.key, image);
      else omitted += 1;
    } catch {
      omitted += 1;
    }
  }));
  const palette = Object.entries(paletteFields).flatMap(([role, key]) => {
    const value = workspace.brand[key];
    return /^#[\da-f]{6}$/i.test(value) ? [{ role: role as keyof typeof paletteFields, value }] : [];
  });
  const bytes = await createBrandPdf({ ...input, logos, images, palette }, drawUnicode);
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
