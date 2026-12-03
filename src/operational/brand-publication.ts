import type { BrandDiscovery, BrandFace, BrandSystem, BrandVisualSystem, PaletteRole } from "./brand-builder-types";
import type { ProductSource } from "./types";

export function brandSourceUrl(value: string) {
  try {
    const url = new URL(value);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) return "";
    for (const [key, entry] of [...url.searchParams]) {
      if (/^(?:utm_\w+|gclid|fbclid|msclkid|mc_[ce]id)$/i.test(key) || key === "error" && entry === "cookies_not_supported") url.searchParams.delete(key);
    }
    return url.href;
  } catch { return ""; }
}

export function publicationCopy(value?: string) {
  return (value || "").trim()
    .replace(/\$(\d+\s*[+×x-]\s*\d+)\$/g, "$1")
    .replace(/(^|[.!?]\s+)(?:the) (?:creator|founder|owner) (?:says|said|explains|explained|notes|noted)\s+(?:that\s+)?(\p{L}+)/giu,
      (_, opening, word: string) => opening + (word === word.toLowerCase() ? word.charAt(0).toUpperCase() + word.slice(1) : word));
}

// Removes a sentence the page has already printed. Copy that quotes exact words is returned whole:
// a quoted headline or example is a specimen, and cutting a sentence out of it changes what it shows.
export function publicationEditor() {
  const printed = new Set<string>();
  return (value?: string) => /["“”‘]|(?:^|[\s(:])'\p{L}/u.test(value || "") ? publicationCopy(value) : publicationCopy(value).split(/(?<=[.!?]) +(?=[\p{Lu}“"(])/u).filter((sentence) => {
    const key = sentence.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    if (!key || printed.has(key)) return false;
    printed.add(key);
    return true;
  }).join(" ");
}

export function contrastRatio(left: string, right: string) {
  const light = (hex: string) => [1, 3, 5].map((offset) => {
    const channel = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
  }).reduce((total, channel, index) => total + channel * [.2126, .7152, .0722][index], 0);
  const [a, b] = [light(left), light(right)];
  return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
}

export function readableInk(ink: string, paper: string) {
  if (contrastRatio(ink, paper) >= 4.5) return ink;
  return contrastRatio("#000000", paper) >= 4.5 ? "#000000" : "#ffffff";
}

export function shortPole(value: string) {
  return value.trim().split(/\s*[:—–|]\s*/)[0];
}

export function faceTitle(face: BrandFace, axis: BrandDiscovery["axis"], system: BrandSystem) {
  const saved = system.faces.find((item) => item.face === face)?.name?.trim();
  if (saved) return saved;
  const first = shortPole(axis.first);
  const second = shortPole(axis.second);
  return {
    both: `${first} meets ${second}`,
    neither: "When neither leads",
    first: `${first} in practice`,
    second: `${second} in practice`,
    "first-contradiction": `Testing ${first}`,
    "second-contradiction": `Testing ${second}`,
  }[face];
}

export const proposedSpec = /\b(?:\d+(?:\.\d+)?\s*(?:px|pt|mm|cm|ms|sec(?:onds?)?|rem|em|in(?:ches)?)\b|\d+\s*(?:[-–]\s*)?columns?\b)/i;

// Figma links among the project's sources, minus the ones removed from the guidelines.
export function figmaReferences(sources: ProductSource[], hidden: string[] = []) {
  return sources.flatMap((source, index) => {
    const url = brandSourceUrl(source.url);
    if (!url || hidden.includes(url) || !/(^|\.)figma\.com$/i.test(new URL(url).hostname)) return [];
    return [{ id: "source:" + index, label: source.label || "Figma preview", url }];
  }).slice(0, 6);
}

type PaletteEntry = BrandVisualSystem["palette"][number];
export const paletteLabels = { primary: "Primary", secondary: "Secondary", accent: "Accent", paper: "Paper", ink: "Ink" };
export function publicationPalette(system: BrandSystem, saved: { role: PaletteRole; value: string }[] = []) {
  const entries = system.design?.palette?.length ? system.design.palette : saved.map((entry) => ({ ...entry, origin: "saved" as const, use: "" }));
  const palette = new Map<PaletteRole, PaletteEntry>(entries.filter(({ value }) => /^#[\da-f]{6}$/i.test(value)).map((entry) => [entry.role, entry]));
  // A missing role is filled from the theme for drawing, but it only becomes a swatch when no other
  // role already holds that colour. A proposed role that repeats another role's colour is dropped too.
  const same = (left: string, right: string) => left.toLowerCase() === right.toLowerCase();
  for (const [role, entry] of [...palette]) {
    if (entry.origin === "proposed" && [...palette.values()].some((other) => other !== entry && other.origin !== "proposed" && same(other.value, entry.value))) palette.delete(role);
  }
  const value = (role: "paper" | "ink" | "accent") => palette.get(role)?.value || system.theme[role];
  for (const role of ["paper", "ink", "accent"] as const) {
    if (!palette.has(role) && ![...palette.values()].some((entry) => same(entry.value, system.theme[role]))) palette.set(role, { role, value: system.theme[role], origin: "proposed", use: "" });
  }
  const paper = value("paper");
  return { palette: [...palette.values()], ink: readableInk(value("ink"), paper), paper, accent: value("accent") };
}

export function colorDirection(entry: PaletteEntry, paper: string, ink: string) {
  const use = publicationCopy(entry.use);
  // Only a rule that asks for text in this colour is corrected. "Never text" already says the right thing,
  // so clauses that forbid a use are set aside before looking.
  const asked = use.replace(/\b(?:never|not|no|without|avoid|except|rather than|instead of|don['’]t|do not|isn['’]t|aren['’]t)\b[^.;]*/gi, "");
  if (!["paper", "ink"].includes(entry.role) && /\b(?:texts?|type|labels?|links?|captions?|headlines?|body copy|headings?)\b/i.test(asked)) {
    const onInk = /\bon (?:a )?(?:dark|ink)\b/i.test(use);
    if (contrastRatio(entry.value, onInk ? ink : paper) < 4.5) return `Use ${paletteLabels[entry.role].toLowerCase()} for graphics or surfaces. Set small text, labels, and links in a pairing that reaches 4.5:1.`;
  }
  return use;
}

export function bibleChapterCopy(id: string, value: string, palette: PaletteEntry[]) {
  let copy = publicationCopy(value);
  if (id === "governance") {
    copy = copy.split(/(?<=[.!?])\s+/).filter((sentence) => !/\b(?:unconfirmed|unknown|not yet|pending|does not exist)\b/i.test(sentence)
      || !/\b(?:owner(ship)?|location|files?|assets?|folders?)\b/i.test(sentence)).join(" ");
  }
  const colors = Object.fromEntries(palette.map(({ role, value }) => [role, value]));
  return copy.replace(/\b(ink|paper|accent|primary|secondary)(\s+(?:is\s+)?|\s*:\s*|\s*\()#([\da-f]{6})\b/gi,
    (match, role: string, separator: string) => colors[role.toLowerCase()] ? role + separator + colors[role.toLowerCase()].toUpperCase() : match);
}

// Sample text for a type specimen: real brand copy in sentence case, so each role is shown doing its job.
// The brand name alone reads as a second logo and hides the lowercase letters.
export function typeSpecimen(role: string, system: BrandSystem) {
  const sentence = (value?: string) => value?.trim().match(/^.+?[.!?](?=\s|$)/)?.[0] || value?.trim() || "";
  const headline = system.messaging?.primary || system.idea;
  if (role === "Display") return headline;
  if (role === "Caption") return sentence(system.manifesto) || sentence(system.mission) || headline;
  return system.mission?.trim() || sentence(system.manifesto) || headline;
}
