import { useEffect, useState } from "react";
import type { BrandLogoVariant } from "./types";

// Logo files often carry empty margins of different sizes, so two colour versions of one mark look
// different in size. These helpers read a logo's pixels, cut the margins off, and derive other versions.

type Mark = { canvas: HTMLCanvasElement; width: number; height: number };

async function readMark(url: string): Promise<Mark | undefined> {
  const picture = new Image();
  picture.crossOrigin = "anonymous";
  picture.src = url;
  await picture.decode();
  const scale = Math.min(1, 1200 / Math.max(picture.naturalWidth, picture.naturalHeight)) || 1;
  const width = Math.max(1, Math.round(picture.naturalWidth * scale));
  const height = Math.max(1, Math.round(picture.naturalHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width; canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return;
  context.drawImage(picture, 0, 0, width, height);
  const image = context.getImageData(0, 0, width, height);
  const data = image.data;
  // A logo saved on a solid background has no transparency: its corner colour is treated as background.
  let transparent = false;
  for (let index = 3; index < data.length; index += 4) if (data[index] < 250) { transparent = true; break; }
  if (!transparent) {
    const [r, g, b] = data;
    for (let index = 0; index < data.length; index += 4) {
      const distance = Math.max(Math.abs(data[index] - r), Math.abs(data[index + 1] - g), Math.abs(data[index + 2] - b));
      data[index + 3] = Math.min(255, distance * 3);
    }
    context.putImageData(image, 0, 0);
  }
  let left = width, top = height, right = -1, bottom = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (data[(y * width + x) * 4 + 3] > 12) { if (x < left) left = x; if (x > right) right = x; if (y < top) top = y; if (y > bottom) bottom = y; }
  }
  if (right < left) return;
  const trimmed = document.createElement("canvas");
  trimmed.width = right - left + 1; trimmed.height = bottom - top + 1;
  trimmed.getContext("2d")!.drawImage(canvas, left, top, trimmed.width, trimmed.height, 0, 0, trimmed.width, trimmed.height);
  return { canvas: trimmed, width: trimmed.width, height: trimmed.height };
}

/** Each logo with its empty margins removed, keyed by the original address. A logo that cannot be read keeps its own file. */
export function useTrimmedLogos(urls: string[]) {
  const [trimmed, setTrimmed] = useState<Record<string, string>>({});
  const key = urls.join("\n");
  useEffect(() => {
    let active = true;
    for (const url of urls) void readMark(url).then((mark) => {
      if (active && mark) setTrimmed((current) => ({ ...current, [url]: mark.canvas.toDataURL("image/png") }));
    }).catch(() => undefined);
    return () => { active = false; };
  }, [key]);
  return (url: string) => trimmed[url] || url;
}

export interface LogoSuggestion { id: string; name: string; usage: BrandLogoVariant["usage"]; why: string; dark: boolean; dataUrl: string }

function compose(mark: Mark, { color, background, padding = 0, square = false, width = 900 }: { color?: string; background?: string; padding?: number; square?: boolean; width?: number }) {
  const scale = Math.min(width / mark.width, 4);
  const inner = { width: Math.round(mark.width * scale), height: Math.round(mark.height * scale) };
  const pad = Math.round(Math.max(inner.width, inner.height) * padding);
  const side = Math.max(inner.width, inner.height) + pad * 2;
  const canvas = document.createElement("canvas");
  canvas.width = square ? side : inner.width + pad * 2;
  canvas.height = square ? side : inner.height + pad * 2;
  const context = canvas.getContext("2d")!;
  const layer = document.createElement("canvas");
  layer.width = inner.width; layer.height = inner.height;
  const paint = layer.getContext("2d")!;
  paint.drawImage(mark.canvas, 0, 0, inner.width, inner.height);
  if (color) { paint.globalCompositeOperation = "source-in"; paint.fillStyle = color; paint.fillRect(0, 0, inner.width, inner.height); }
  if (background) { context.fillStyle = background; context.fillRect(0, 0, canvas.width, canvas.height); }
  context.drawImage(layer, Math.round((canvas.width - inner.width) / 2), Math.round((canvas.height - inner.height) / 2));
  return canvas.toDataURL("image/png");
}

/**
 * The logo versions a brand normally needs that this one does not have yet, each drawn from the
 * existing files. A version is only proposed when it can be made without redesigning the mark.
 */
export async function suggestLogoVariants(logos: BrandLogoVariant[], ink: string, paper: string): Promise<LogoSuggestion[]> {
  const has = (usage: BrandLogoVariant["usage"]) => logos.some((logo) => logo.usage === usage);
  const named = (pattern: RegExp) => logos.some(({ name }) => pattern.test(name));
  const primary = logos.find(({ usage }) => usage === "primary") || logos.find(({ usage }) => usage === "light") || logos[0];
  const icon = logos.find(({ usage }) => usage === "icon");
  const mark = primary && await readMark(primary.url).catch(() => undefined);
  const small = icon && await readMark(icon.url).catch(() => undefined);
  const suggestions: LogoSuggestion[] = [];
  if (mark) {
    if (!has("dark")) suggestions.push({ id: "dark", name: "Logo for dark backgrounds", usage: "dark", dark: true, dataUrl: compose(mark, { color: paper }),
      why: "The primary logo disappears on dark photos and dark slides. This is the same mark in the paper colour." });
    if (!has("light") && primary.usage !== "light" && !named(/one.colou?r|mono/i)) suggestions.push({ id: "mono", name: "One-colour logo (ink)", usage: "light", dark: false, dataUrl: compose(mark, { color: ink }),
      why: "For stamps, engraving, fax-quality print and anywhere only one ink is available." });
    if (!has("email")) suggestions.push({ id: "email", name: "Email logo", usage: "email", dark: false, dataUrl: compose(mark, { background: "#ffffff", padding: .12, width: 600 }),
      why: "Email clients often show transparent logos on a dark or coloured background. This one sits on its own white plate, at a size email handles well." });
  }
  const badge = small || mark;
  if (badge && !named(/profile|avatar/i)) suggestions.push({ id: "avatar", name: "Social profile picture", usage: "other", dark: true, dataUrl: compose(badge, { color: paper, background: ink, padding: small ? .28 : .16, square: true, width: 640 }),
    why: "Social networks crop profile pictures to a square or a circle. This centres the mark with enough room to survive the crop." });
  if (small && !named(/favicon/i)) suggestions.push({ id: "favicon", name: "Favicon", usage: "other", dark: false, dataUrl: compose(small, { padding: .06, square: true, width: 128 }),
    why: "The small icon shown in a browser tab and in bookmarks, cut tight so it stays readable at 16 pixels." });
  return suggestions;
}
