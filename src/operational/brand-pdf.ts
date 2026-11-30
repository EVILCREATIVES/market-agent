import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage, type RGB } from "pdf-lib";
import sections from "./brand-builder-sections.json" with { type: "json" };
import relationships from "./brand-relationships.json" with { type: "json" };
import type { BrandDiscovery, BrandFocus, BrandFoundation, BrandSourceRecord, BrandSystem, BrandTerm, BrandVisualSystem, PaletteRole } from "./brand-builder-types";

export const brandPdfTitles = { bible: "Brand Bible", guidelines: "Visual Guidelines", cube: "Semantic Cube", all: "Brand Book" } as const;
export type BrandPdfKind = keyof typeof brandPdfTitles;
type ImageBytes = { bytes: Uint8Array; format: "png" | "jpg" };

export interface BrandPdfInput {
  kind: BrandPdfKind;
  system: BrandSystem;
  axis: BrandDiscovery["axis"];
  version: number;
  sources: BrandSourceRecord[];
  foundation?: BrandFoundation;
  focus?: BrandFocus[];
  logos?: { id: string; name: string; use: string; dark: boolean }[];
  palette?: { role: PaletteRole; value: string }[];
  images?: Map<string, ImageBytes>;
}

const paletteLabels = { primary: "Primary", secondary: "Secondary", accent: "Accent", paper: "Light neutral", ink: "Dark neutral" };
const chapterLabels = { Foundation: "Foundation", Identity: "Identity", Strategy: "Audience and market", Practice: "Practice" };
const faceLabels = { both: "Both", neither: "Neither", first: "First emphasis", second: "Second emphasis", "first-contradiction": "First contradiction", "second-contradiction": "Second contradiction" };
const pageWidth = 612;
const pageHeight = 792;
const margin = 52;
const bodyWidth = pageWidth - margin * 2;
const neutral = rgb(.15, .14, .16);
const muted = rgb(.33, .31, .36);
const rule = rgb(.86, .84, .88);
const white = rgb(1, 1, 1);
const backing = rgb(.97, .96, .98);

function color(value: string | undefined, fallback = neutral) {
  if (!value || !/^#[\da-f]{6}$/i.test(value)) return fallback;
  const packed = parseInt(value.slice(1), 16);
  return rgb((packed >> 16) / 255, ((packed >> 8) & 255) / 255, (packed & 255) / 255);
}

type RasterText = (text: string, size: number, bold: boolean, paint: RGB) => { bytes: Uint8Array; width: number; height: number } | undefined;
type TextOptions = { size?: number; bold?: boolean; paint?: RGB; indent?: number; after?: number };

export async function createBrandPdf(input: BrandPdfInput, rasterText?: RasterText) {
  const { system, axis, version } = input;
  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const charset = new Set(regular.getCharacterSet());
  const standard = (text: string) => Array.from(text).map((letter) => charset.has(letter.codePointAt(0)!) ? letter : "?").join("");
  const accent = color(system.theme.accent);
  const embedded = new Map<string, PDFImage>();
  await Promise.all([...(input.images || [])].map(async ([key, source]) => {
    try {
      embedded.set(key, source.format === "png" ? await doc.embedPng(source.bytes) : await doc.embedJpg(source.bytes));
    } catch { /* Keep the asset caption if a file cannot be embedded. */ }
  }));
  const edition = version ? `Approved version ${version}` : "Draft";
  let page: PDFPage;
  let cursor = 0;
  let sectionName: string = brandPdfTitles[input.kind];

  function pageBreak() {
    page = doc.addPage([pageWidth, pageHeight]);
    page.drawRectangle({ x: 0, y: pageHeight - 5, width: pageWidth, height: 5, color: accent });
    page.drawText(standard(sectionName), { x: margin, y: pageHeight - 31, font: bold, size: 9, color: muted });
    cursor = pageHeight - 61;
  }

  function reserve(height: number) {
    if (cursor - height < margin) pageBreak();
  }

  function lines(text: string, font: PDFFont, size: number, width: number) {
    return text.replace(/[‐‑‒–—]/g, "-").replace(/[\t\r]/g, " ").split("\n").flatMap((paragraph) => {
      const result: string[] = [];
      let line = "";
      for (const word of paragraph.trim().split(/ +/)) {
        const next = line ? `${line} ${word}` : word;
        if (font.widthOfTextAtSize(standard(next), size) <= width) { line = next; continue; }
        if (line) result.push(line);
        line = "";
        for (const letter of word) {
          if (line && font.widthOfTextAtSize(standard(line + letter), size) > width) { result.push(line); line = ""; }
          line += letter;
        }
      }
      return [...result, line];
    });
  }

  async function drawLine(text: string, x: number, y: number, width: number, size: number, strong: boolean, paint: RGB) {
    if (!text) return;
    const font = strong ? bold : regular;
    const encoded = standard(text);
    const rendered = encoded !== text ? rasterText?.(text, size, strong, paint) : undefined;
    if (rendered) {
      const image = await doc.embedPng(rendered.bytes);
      const scale = Math.min(1, width / rendered.width);
      page.drawImage(image, { x, y: y - rendered.height * scale * .19, width: rendered.width * scale, height: rendered.height * scale });
    } else {
      page.drawText(encoded, { x, y, font, size, color: paint });
    }
  }

  async function copy(text: string | undefined, options: TextOptions = {}) {
    if (!text?.trim()) return;
    const { size = 11, bold: strong = false, paint = neutral, indent = 0, after = 7 } = options;
    const leading = size * 1.43;
    const width = bodyWidth - indent;
    for (const line of lines(text, strong ? bold : regular, size, width)) {
      reserve(leading);
      await drawLine(line, margin + indent, cursor - size, width, size, strong, paint);
      cursor -= leading;
    }
    cursor -= after;
  }

  async function heading(text: string, major = false) {
    reserve(major ? 77 : 48);
    cursor -= major ? 8 : 5;
    await copy(text, { size: major ? 24 : 15, bold: true, after: 6 });
  }

  async function applicationStudy(application: BrandVisualSystem["applications"][number]) {
    const height = 165;
    reserve(height + 44);
    await heading(application.format);
    reserve(height + 18);
    const floor = cursor - height;
    const darkMark = application.layout === "poster" && input.logos?.find((item) => item.dark && embedded.has(`logo:${item.id}`));
    const paper = darkMark ? color(system.theme.ink) : color(system.theme.paper, white);
    const ink = darkMark ? color(system.theme.paper, white) : color(system.theme.ink);
    page.drawRectangle({ x: margin, y: floor, width: bodyWidth, height, color: paper, borderColor: rule, borderWidth: 1 });
    page.drawRectangle({ x: margin, y: cursor - 4, width: bodyWidth, height: 4, color: accent });
    const mark = darkMark || input.logos?.find((item) => item.use === "Light backgrounds" && embedded.has(`logo:${item.id}`))
      || input.logos?.find((item) => item.use === "Primary");
    const logo = mark && embedded.get(`logo:${mark.id}`);
    if (logo) {
      const size = logo.scaleToFit(87, 26);
      page.drawImage(logo, { x: margin + 18, y: cursor - 13 - size.height, ...size });
    }
    const photo = embedded.get(`photo:${application.referenceId}`);
    const imageFirst = application.layout === "editorial";
    const left = margin + 18 + (photo && imageFirst ? bodyWidth * .42 : 0);
    const headlineWidth = photo ? bodyWidth * .52 - 26 : bodyWidth - 36;
    const type = system.design?.typography.find((entry) => entry.role === "Display");
    const size = Math.min(26, Math.max(15, (type?.size || 30) * .72));
    for (const [index, line] of lines(application.headline, bold, size, headlineWidth).slice(0, 3).entries()) {
      await drawLine(line, left, cursor - 69 - index * size * 1.12, headlineWidth, size, true, ink);
    }
    if (photo) {
      const size = photo.scaleToFit(bodyWidth * .38, 116);
      const x = imageFirst ? margin + 18 : pageWidth - margin - 18 - size.width;
      page.drawImage(photo, { x, y: floor + 10, ...size });
    }
    cursor = floor - 11;
    await point("Rule demonstrated", application.rule);
    await copy(application.headline, { bold: true });
    await copy(application.copy);
  }

  async function point(label: string, value: string | undefined, indent = 0) {
    if (!value) return;
    reserve(34);
    await copy(label, { size: 9, bold: true, indent, after: 2, paint: muted });
    await copy(value, { indent, after: 10 });
  }

  function image(key: string, height: number, dark = false) {
    const asset = embedded.get(key);
    if (!asset) return;
    const size = asset.scaleToFit(bodyWidth - 30, height);
    reserve(size.height + 32);
    const y = cursor - size.height - 14;
    page.drawRectangle({ x: margin, y: y - 10, width: bodyWidth, height: size.height + 24, color: dark ? neutral : backing });
    page.drawImage(asset, { x: margin + 15, y, ...size });
    cursor = y - 18;
  }

  async function cover(kind: BrandPdfKind) {
    sectionName = brandPdfTitles[kind];
    pageBreak();
    cursor -= 83;
    await copy(system.name, { size: 13, bold: true, paint: muted, after: 20 });
    await copy(sectionName, { size: 46, bold: true, after: 9 });
    await copy(edition, { size: 12, paint: muted, after: 37 });
    await copy(system.idea, { size: 22, bold: true, after: 30 });
    const logo = input.logos?.find((item) => item.use === "Primary") || input.logos?.[0];
    if (logo) image(`logo:${logo.id}`, 85, logo.dark);
  }

  async function bible() {
    await cover(input.kind === "all" ? "all" : "bible");
    await point("Mission", system.mission || input.foundation?.belief);
    await point("Manifesto", system.manifesto);
    const sources = new Map(input.sources.map((source) => [source.id, source]));
    for (const [group, label] of Object.entries(chapterLabels)) {
      sectionName = `Brand Bible / ${label}`;
      pageBreak();
      await heading(label, true);
      for (const chapter of sections.filter((item) => item.group === group)) {
        const item = system.sections.find(({ id }) => id === chapter.id);
        if (!item) continue;
        await heading(chapter.title);
        await copy(item.text);
        await point("Example", item.example, 12);
        if (item.meaning) {
          const terms = relationships.find(({ face }) => face === item.meaning?.face)?.terms.map((term) => axis[term as BrandTerm]).join(" + ");
          await point(terms || "Why it fits", item.meaning.consequence, 12);
        }
        for (const id of item.sourceIds) {
          const source = sources.get(id);
          if (source) await copy([source.label, source.url].filter(Boolean).join("  |  "), { size: 8, paint: muted, indent: 12, after: 2 });
        }
        cursor -= 9;
      }
    }
  }

  async function guidelines() {
    await cover("guidelines");
    const design = system.design;
    sectionName = "Visual Guidelines";
    pageBreak();
    await heading(design?.style || "Visual direction", true);
    await copy(design?.rationale || system.theme.direction, { after: 16 });
    await heading("Logo and variants");
    for (const logo of input.logos || []) {
      reserve(74);
      image(`logo:${logo.id}`, 62, logo.dark);
      await copy(`${logo.name} - ${logo.use}`, { bold: true, after: 10 });
    }
    if (design) for (const [label, value] of [
      ["Clear space", design.logo.clearSpace], ["Minimum size", design.logo.minimumSize], ["Placement", design.logo.placement],
      ["Backgrounds", design.logo.background], ["Misuse", design.logo.misuse],
    ]) await point(label, value);
    else await copy(system.guidelines.logo);
    await heading("Color");
    for (const colorRule of design?.palette || (input.palette || []).map((entry) => ({ ...entry, origin: "saved", use: "" }))) {
      reserve(40);
      page.drawRectangle({ x: margin, y: cursor - 28, width: 35, height: 28, color: color(colorRule.value), borderColor: rule, borderWidth: .7 });
      const label = `${paletteLabels[colorRule.role]}  ${colorRule.value.toUpperCase()}`;
      await copy(label, { bold: true, indent: 48, after: 1 });
      const { origin } = colorRule;
      await copy(origin === "proposed" ? version ? "Approved with this guide" : "Proposed" : origin === "confirmed" ? "Confirmed in Brand" : "Saved in Brand", { size: 8, indent: 48, paint: muted });
      await copy(colorRule.use, { indent: 48 });
    }
    if (!design) await copy(system.guidelines.palette);
    await heading("Typography");
    if (design) for (const type of design.typography) await point(`${type.role} - ${type.family} - ${type.size} px, weight ${type.weight}, line height ${type.lineHeight}`, type.use);
    else await copy(system.guidelines.type);
    await heading("Photography and imagery", true);
    if (design) {
      for (const [label, value] of [
        ["Subject", design.photography.subject], ["Lighting", design.photography.lighting], ["Framing", design.photography.framing],
        ["Treatment", design.photography.treatment], ["Avoid", design.photography.avoid],
      ]) await point(label, value);
      for (const reference of design.references) {
        image(`photo:${reference.id}`, 210);
        await point(reference.name, reference.observation);
      }
      await heading("Layout and motion");
      for (const [label, value] of [
        ["Grid", `${design.composition.columns} columns, ${design.composition.gutter} px gutter, ${design.composition.margin} px margin. ${design.composition.grid}`],
        ["Spacing", design.composition.spacing], ["Hierarchy", design.composition.hierarchy], ["Graphic elements", design.composition.graphics],
        ["Motion timing", design.motion.timing], ["Transition", design.motion.transition], ["Motion to avoid", design.motion.avoid],
      ]) await point(label, value);
      await heading("Application studies");
      for (const application of design.applications) {
        await applicationStudy(application);
      }
    } else {
      await copy(system.guidelines.imagery);
      await point("Layout", system.guidelines.layout);
      await point("Motion", system.guidelines.motion);
      await point("Avoid", system.guidelines.avoid);
    }
    await heading("Review checks");
    for (const check of system.checks) await copy(check);
  }

  async function cube() {
    await cover("cube");
    sectionName = "Semantic Cube / The six relationships";
    pageBreak();
    await heading(axis.domain, true);
    const faceNet = [["both", 1, 0], ["first", 0, 1], ["first-contradiction", 1, 1], ["second", 2, 1], ["second-contradiction", 3, 1], ["neither", 1, 2]] as const;
    const width = bodyWidth / 4;
    const tileHeight = 100;
    reserve(tileHeight * 3 + 18);
    for (const [face, column, row] of faceNet) {
      const x = margin + width * column;
      const y = cursor - tileHeight * row;
      const pair = relationships.find((item) => item.face === face)?.terms.map((term) => axis[term as BrandTerm]).join(" + ") || "";
      page.drawRectangle({ x, y: y - tileHeight, width, height: tileHeight, color: backing, borderColor: white, borderWidth: 2 });
      await drawLine(faceLabels[face], x + 8, y - 18, width - 16, 9, true, neutral);
      const pairLines = lines(pair, regular, 8, width - 16).slice(0, 5);
      for (const [index, line] of pairLines.entries()) {
        await drawLine(line, x + 8, y - 35 - index * 9, width - 16, 8, false, muted);
      }
      const vocabulary = system.words.filter((node) => node.face === face).slice(0, 3).map((node) => node.word).join(" · ");
      const available = Math.max(0, 6 - pairLines.length);
      for (const [index, line] of lines(vocabulary, bold, 8, width - 16).slice(0, available).entries()) {
        await drawLine(line, x + 8, y - 43 - (pairLines.length + index) * 9, width - 16, 8, true, neutral);
      }
    }
    cursor -= tileHeight * 3 + 21;
    const nodes = new Map(system.words.map((node) => [node.id, node]));
    for (const item of relationships) {
      const face = system.faces.find((entry) => entry.face === item.face);
      sectionName = `Semantic Cube / ${faceLabels[item.face as keyof typeof faceLabels]}`;
      pageBreak();
      await heading(faceLabels[item.face as keyof typeof faceLabels], true);
      await copy(item.terms.map((term) => axis[term as BrandTerm]).join(" + "), { size: 16, bold: true });
      await copy(face?.story);
      await point("Boundary", face?.boundary);
      const reading = input.foundation?.readings.find((entry) => entry.face === item.face);
      await point("Interpretation", reading?.interpretation);
      await point("Consequence", reading?.consequence);
      for (const node of system.words.filter((entry) => entry.face === item.face)) {
        await heading(node.word);
        await copy([node.kind === "sign" ? "Sign" : "Word", node.term && axis[node.term], node.form].filter(Boolean).join(" / "), { size: 9, bold: true, paint: muted });
        await copy(node.meaning);
        await point("Use it for", node.application, 10);
        for (const link of node.links) {
          const target = nodes.get(link.id);
          if (target) await point([link.relation || "Related", target.word, faceLabels[target.face]].join(" / "), link.reason, 10);
        }
      }
      if (face?.preview) {
        await heading("Identity study");
        await copy(face.preview.headline, { size: 17, bold: true });
        await copy(face.preview.copy);
        await point("Visual expression", face.preview.imagery);
      }
    }
    if (system.depth || input.focus?.length) {
      sectionName = "Semantic Cube / Intersections and contexts";
      pageBreak();
      if (system.depth) {
        await heading("Eight intersections", true);
        await copy(`${system.depth.first} / ${system.depth.second}`, { bold: true });
        for (const vertex of system.depth.vertices) await point(`${vertex.name} - ${axis[vertex.term]} + ${system.depth[vertex.depth]}`, vertex.expression);
      }
      if (input.focus?.length) {
        await heading("Approved contexts");
        for (const focus of input.focus) await point(`${focus.context} / ${faceLabels[focus.face]}`, focus.reason);
      }
    }
  }

  if (input.kind === "all" || input.kind === "bible") await bible();
  if (input.kind === "all" || input.kind === "guidelines") await guidelines();
  if (input.kind === "all" || input.kind === "cube") await cube();

  const pages = doc.getPages();
  pages.forEach((item, index) => {
    const counter = `${index + 1} / ${pages.length}`;
    const label = lines(`${system.name}   /   ${edition}`, regular, 8, bodyWidth - 65)[0] || edition;
    item.drawLine({ start: { x: margin, y: 39 }, end: { x: pageWidth - margin, y: 39 }, thickness: .6, color: rule });
    item.drawText(standard(label), { x: margin, y: 25, font: regular, size: 8, color: muted });
    item.drawText(counter, { x: pageWidth - margin - regular.widthOfTextAtSize(counter, 8), y: 25, font: regular, size: 8, color: muted });
  });
  doc.setTitle(`${system.name} - ${brandPdfTitles[input.kind]}`);
  doc.setCreator("Market Agent");
  return doc.save();
}
