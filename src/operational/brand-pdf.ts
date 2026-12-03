import fontkit, { type Font } from "@pdf-lib/fontkit";
import { PDFDocument, PDFString, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage, type RGB } from "pdf-lib";
import sections from "./brand-builder-sections.json" with { type: "json" };
import type { BrandFoundation, BrandSourceRecord, BrandSystem, BrandVisualSystem, PaletteRole } from "./brand-builder-types";
import type { BrandArtwork } from "./brand-artwork";
import { bibleChapterCopy, brandSourceUrl, colorDirection, contrastRatio, paletteLabels, proposedSpec, publicationCopy, publicationEditor, publicationPalette, typeSpecimen } from "./brand-publication.ts";

export const brandPdfTitles = { bible: "Brand Bible", guidelines: "Visual Guidelines", all: "Brand Book" } as const;
export type BrandPdfKind = keyof typeof brandPdfTitles;
export type PdfBrandFont = { bytes: Uint8Array; family: string; weight: number };
type ImageBytes = { bytes: Uint8Array; format: "png" | "jpg" };

export interface BrandPdfInput {
  kind: BrandPdfKind;
  system: BrandSystem;
  version: number;
  sources: BrandSourceRecord[];
  foundation?: BrandFoundation;
  logos?: { id: string; name: string; use: string; dark: boolean }[];
  palette?: { role: PaletteRole; value: string }[];
  images?: Map<string, ImageBytes>;
  fonts?: Map<string, PdfBrandFont>;
  coverImageId?: string;
  deckPreviews?: { id: string; label: string; url: string }[];
  artwork?: BrandArtwork;
  landscape?: boolean;
}

// Letter paper, upright by default. `landscape` turns the page on its side.
let width = 612;
let height = 792;
const margin = 52;
let measure = width - margin * 2;
// Running text stays at a readable line length on a wide page.
const readable = 540;
const bottom = 49;
const chapters = { Foundation: "Foundation", Identity: "Identity and voice", Strategy: "Audience and positioning", Practice: "Putting it to work" };
const rgbHex = (hex: string) => rgb(...([1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16) / 255) as [number, number, number]));
const tint = (base: RGB, shade: RGB, strength: number) => rgb(
  base.red * (1 - strength) + shade.red * strength, base.green * (1 - strength) + shade.green * strength, base.blue * (1 - strength) + shade.blue * strength,
);
const comparable = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const editorial = publicationCopy;

type RasterText = (text: string, size: number, bold: boolean, paint: RGB) => { bytes: Uint8Array; width: number; height: number } | undefined;
type FontRole = "Display" | "Body" | "Caption";
type TextOptions = { size?: number; role?: FontRole; paint?: RGB; indent?: number; after?: number; url?: string };

export async function createBrandPdf(input: BrandPdfInput, rasterText?: RasterText) {
  const { system, version } = input;
  [width, height] = input.landscape ? [792, 612] : [612, 792];
  measure = width - margin * 2;
  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const heavy = await doc.embedFont(StandardFonts.HelveticaBold);
  const fonts = new Map<string, PDFFont>();
  const fontWeights = new Map<string, number>();
  const sets = new Map<PDFFont, Set<number>>();
  for (const [role, source] of input.fonts || []) {
    try {
      type OpenFont = Font & { variationAxes?: { wght?: { default: number } } };
      const opened = fontkit.create(source.bytes) as OpenFont;
      const table = opened["OS/2"] as { usWeightClass?: number; fsType?: { noEmbedding?: boolean; bitmapOnly?: boolean; noSubsetting?: boolean } } | undefined;
      const flags = table?.fsType;
      if (flags?.noEmbedding || flags?.bitmapOnly) continue;
      const variable = opened.variationAxes?.wght;
      const family = comparable(opened.familyName || "");
      if (!family || !family.startsWith(comparable(source.family))) continue;
      // Embed the whole font. pdf-lib's subsetting drops glyphs from many brand fonts (website builds and
      // variable files especially), which leaves body text with most of its letters missing.
      doc.registerFontkit({ create: () => opened });
      fonts.set(role, await doc.embedFont(source.bytes, { subset: false }));
      if (variable || table?.usWeightClass) fontWeights.set(role, variable?.default || table!.usWeightClass!);
    } catch { /* The guide identifies any typeface that could not be embedded. */ }
  }
  const fontFor = (role: FontRole) => fonts.get(role) || (role === "Display" ? heavy : fonts.get("Body") || regular);
  const supports = (font: PDFFont, text: string) => {
    if (!sets.has(font)) sets.set(font, new Set(font.getCharacterSet()));
    return Array.from(text).every((letter) => sets.get(font)!.has(letter.codePointAt(0)!));
  };
  const basic = (font: PDFFont, text: string) => Array.from(text, (letter) => supports(font, letter) ? letter : "?").join("");
  const drawFont = (font: PDFFont, text: string) => supports(font, text) ? font : supports(regular, text) ? regular : font;
  const textWidth = (font: PDFFont, text: string, size: number) => {
    const face = drawFont(font, text);
    return face.widthOfTextAtSize(basic(face, text), size);
  };
  const palette = publicationPalette(system, input.palette);
  const paper = rgbHex(palette.paper);
  const ink = rgbHex(palette.ink);
  const accent = rgbHex(palette.accent);
  const mat = tint(paper, ink, .055);
  const rule = tint(paper, ink, .19);
  const embedded = new Map<string, PDFImage>();
  for (const [key, source] of input.images || []) {
    try {
      embedded.set(key, source.format === "png" ? await doc.embedPng(source.bytes) : await doc.embedJpg(source.bytes));
    } catch { /* A reference can still be cited when its image is unavailable. */ }
  }

  const edition = version ? "Approved version " + version : "Draft";
  const primaryLogo = input.logos?.find((item) => item.use === "Primary") || input.logos?.[0];
  const photography = input.artwork?.references || system.design?.references || [];
  const photoAt = (id?: string) => id ? embedded.get("photo:" + id) : undefined;
  const coverPhoto = photoAt(input.coverImageId) || photography.map(({ id }) => photoAt(id)).find(Boolean);
  const coverDeck = input.deckPreviews?.find(({ id }) => embedded.has(id));
  let page: PDFPage;
  let cursor = 0;
  let runningTitle: string = brandPdfTitles[input.kind];
  const firstUse = publicationEditor();
  const sources = new Map(input.sources.map((source) => [source.id, source]));
  const cited = new Map<string, BrandSourceRecord>();

  function wrap(value: string, font: PDFFont, size: number, max: number) {
    return value.replace(/[\t\r]/g, " ").split("\n").flatMap((paragraph) => {
      const result: string[] = [];
      let current = "";
      for (const word of paragraph.trim().split(/ +/)) {
        const candidate = current ? current + " " + word : word;
        if (textWidth(font, candidate, size) <= max) { current = candidate; continue; }
        if (current) result.push(current);
        current = "";
        for (const character of word) {
          if (current && textWidth(font, current + character, size) > max) { result.push(current); current = ""; }
          current += character;
        }
      }
      return [...result, current];
    });
  }

  async function draw(text: string, x: number, y: number, size: number, role: FontRole, paint: RGB, limit: number) {
    if (!text) return;
    const font = drawFont(fontFor(role), text);
    const encoded = basic(font, text);
    const rendered = encoded !== text ? rasterText?.(text, size, role === "Display", paint) : undefined;
    if (rendered) {
      const asset = await doc.embedPng(rendered.bytes);
      const factor = Math.min(1, limit / rendered.width);
      page.drawImage(asset, { x, y: y - rendered.height * factor * .19, width: rendered.width * factor, height: rendered.height * factor });
    } else page.drawText(encoded, { x, y, font, size, color: paint });
  }

  function pageBreak() {
    page = doc.addPage([width, height]);
    page.drawRectangle({ x: 0, y: 0, width, height, color: paper });
    page.drawRectangle({ x: margin, y: height - 36, width: 28, height: 3, color: accent });
    page.drawText(runningTitle, { x: margin + 37, y: height - 37, font: regular, size: 8.5, color: ink });
    cursor = height - 64;
  }

  function reserve(space: number) {
    if (cursor - Math.min(space, height - 64 - bottom) < bottom) pageBreak();
  }

  function addLink(url: string, x: number, y: number, w: number, size: number) {
    const context = doc.context;
    const link = context.register(context.obj({
      Type: "Annot", Subtype: "Link", Rect: [x, y - 2, x + w, y + size], Border: [0, 0, 0],
      A: { S: "URI", URI: PDFString.of(url) },
    }));
    page.node.addAnnot(link);
  }

  async function copy(value?: string, opts: TextOptions = {}) {
    const text = editorial(value);
    if (!text) return;
    const { role = "Body", size = 10.8, paint = ink, indent = 0, after = 7, url } = opts;
    const leading = size * 1.33;
    const max = role === "Display" ? measure - indent : Math.min(measure - indent, readable);
    const lines = wrap(text, fontFor(role), size, max);
    for (let index = 0; index < lines.length;) {
      const remaining = lines.length - index;
      reserve(leading * Math.min(remaining, 2));
      let available = Math.min(remaining, Math.floor((cursor - bottom + .01) / leading));
      if (remaining - available === 1) {
        if (available === 2) { pageBreak(); continue; }
        if (available > 2) available--;
      }
      for (let count = 0; count < available; count++, index++) {
        const line = lines[index];
        const y = cursor - size;
        await draw(line, margin + indent, y, size, role, paint, max);
        if (url && line.trim()) addLink(url, margin + indent, y, textWidth(fontFor(role), line, size), size);
        cursor -= leading;
      }
    }
    cursor -= after;
  }

  async function heading(value: string, size = 17, following = 37) {
    reserve(wrap(value, fontFor("Display"), size, measure).length * size * 1.33 + following + 12);
    cursor -= 4;
    await copy(value, { size, role: "Display", after: 8 });
  }

  async function point(label: string, value?: string) {
    if (!value?.trim()) return;
    reserve(47);
    await copy(label, { size: 9, role: "Caption", after: 3 });
    await copy(value);
  }

  const cite = (ids: string[]) => ids.flatMap((id) => {
    const source = sources.get(id);
    if (!source) return [];
    const key = brandSourceUrl(source.url) || source.label || source.id;
    if (!cited.has(key)) cited.set(key, source);
    return [...cited.keys()].indexOf(key) + 1;
  });

  function fittedImage(asset: PDFImage, x: number, y: number, w: number, h: number) {
    const fit = asset.scaleToFit(w, h);
    page.drawImage(asset, { x: x + (w - fit.width) / 2, y: y + (h - fit.height) / 2, ...fit });
  }

  function graphic(x: number, y: number, w: number, h: number, layout: BrandSystem["theme"]["layout"], background = mat) {
    const inset = Math.min(w, h) * .16;
    page.drawRectangle({ x, y, width: w, height: h, color: background });
    if (layout === "poster") {
      page.drawCircle({ x: x + w * .62, y: y + h * .55, size: Math.min(w, h) * .26, color: accent });
      page.drawCircle({ x: x + w * .39, y: y + h * .43, size: Math.min(w, h) * .23, borderWidth: 1, borderColor: ink });
    } else {
      page.drawRectangle({ x: x + inset, y: y + inset, width: w * .52, height: h - inset * 2, borderWidth: 1, borderColor: ink });
      page.drawRectangle({ x: x + w * .47, y: y + h * .27, width: w * .37, height: h * .51, color: accent });
    }
  }

  async function cover() {
    pageBreak();
    cursor -= 16;
    await copy(system.name, { size: 13, role: "Caption", after: 9 });
    await heading(brandPdfTitles[input.kind], 40, 51);
    await copy(edition, { size: 9, role: "Caption", after: 20 });
    await copy(firstUse(system.messaging?.primary || system.idea), { size: 23, role: "Display", after: 13 });
    const headline = input.kind === "guidelines" ? system.design?.style : system.mission || input.foundation?.belief;
    await copy(firstUse(headline), { size: 13, after: 15 });
    reserve(175);
    const logo = primaryLogo && embedded.get("logo:" + primaryLogo.id);
    const imageWidth = logo ? measure * .67 : measure;
    const floor = cursor - 155;
    page.drawRectangle({ x: margin, y: floor, width: measure, height: 155, color: mat });
    const hero = coverPhoto || (coverDeck && embedded.get(coverDeck.id));
    if (hero) fittedImage(hero, margin + 10, floor + 10, imageWidth - 20, 135);
    else graphic(margin, floor, imageWidth, 155, system.theme.layout);
    if (logo) {
      const x = margin + imageWidth;
      const background = primaryLogo?.dark ? ink : paper;
      page.drawRectangle({ x, y: floor, width: measure - imageWidth, height: 155, color: background });
      fittedImage(logo, x + 12, floor + 12, measure - imageWidth - 24, 131);
    }
    cursor = floor - 17;
    if (!hero || !coverPhoto && coverDeck) {
      await copy(coverDeck ? "Figma preview · " + coverDeck.label : "Graphic study", { size: 8, role: "Caption", after: 8, url: coverDeck?.url });
    }
    if (input.kind !== "guidelines" && system.manifesto) {
      await heading("Manifesto", 14);
      await copy(system.manifesto, { size: 12, after: 10 });
      firstUse(system.manifesto);
    }
  }

  async function bible() {
    runningTitle = "Brand Bible";
    for (const [group, label] of Object.entries(chapters)) {
      await heading(label, 24, 83);
      if (group === "Foundation") {
        await point("Organizing idea", firstUse(system.idea));
      }
      if (group === "Identity") await point("Written name and wordmark", firstUse(system.messaging?.nameUse));
      if (group === "Strategy" && system.messaging?.audiences.length) {
        await heading("Message by audience", 14, 52);
        for (const audience of system.messaging.audiences) {
          const proofRefs = cite(audience.proof ? audience.sourceIds : []);
          await point(audience.audience, firstUse(audience.promise));
          if (audience.proof && proofRefs.length) await point("Supporting evidence [" + proofRefs.join(", ") + "]", firstUse(audience.proof));
        }
      }
      for (const chapter of sections.filter((item) => item.group === group)) {
        const item = system.sections.find(({ id }) => id === chapter.id);
        if (!item) continue;
        const text = firstUse(bibleChapterCopy(item.id, item.text, palette.palette));
        const example = firstUse(bibleChapterCopy(item.id, item.example, palette.palette));
        if (!text && !example) continue;
        await heading(chapter.title, 14, example && !text ? 42 : 26);
        await copy(text);
        await point("In practice", example);
        const ids = cite(item.sourceIds);
        if (ids.length) await copy("Sources " + ids.map((id) => "[" + id + "]").join(" "), { size: 8.5, role: "Caption" });
        cursor -= 4;
      }
    }
  }

  async function sourceNotes() {
    if (!cited.size) return;
    await heading("Source notes", 14);
    for (const [index, [key, source]] of [...cited].entries()) {
      const url = brandSourceUrl(source.url);
      const label = source.label === source.url ? new URL(url || "https://source.invalid").hostname : source.label;
      await copy("[" + (index + 1) + "] " + (label || (url ? new URL(url).hostname : key)), { size: 9, role: "Caption", url, after: 5 });
    }
  }

  async function sourcePreviews() {
    const references = input.deckPreviews?.filter(({ id }) => embedded.has(id) && (coverPhoto || id !== coverDeck?.id));
    if (!references?.length) return;
    await heading("Figma references", 15, 120);
    const column = (measure - 12) / 2;
    reserve(140);
    for (const [index, { id, url }] of references.entries()) {
      const x = margin + index * (column + 12);
      const y = cursor - 112;
      page.drawRectangle({ x, y, width: column, height: 112, color: mat });
      fittedImage(embedded.get(id)!, x + 7, y + 7, column - 14, 98);
      addLink(url, x, y + 1, column, 110);
    }
    cursor -= 120;
    for (const { label, url } of references) await copy(label, { role: "Caption", size: 9, url, after: 4 });
  }

  async function logomarks() {
    await heading("Logo and clear space", 19, 55);
    for (const logo of input.logos || []) {
      const asset = embedded.get("logo:" + logo.id);
      if (!asset) continue;
      reserve(125);
      const background = logo.dark ? ink : paper;
      const foreground = logo.dark ? paper : ink;
      const h = logo.use === "Primary" ? 93 : 57;
      const y = cursor - h;
      page.drawRectangle({ x: margin, y, width: measure, height: h, color: background, borderWidth: .7, borderColor: rule });
      if (logo.use === "Primary") {
        page.drawRectangle({ x: margin + 100, y: y + 10, width: measure - 200, height: h - 20, borderWidth: .6, borderColor: foreground, borderDashArray: [3, 3] });
      }
      fittedImage(asset, margin + 123, y + 17, measure - 246, h - 34);
      cursor = y - 3;
      await copy(logo.use === "Primary" ? "Primary mark · clear space illustration" : logo.use + " variant", { role: "Caption", size: 8.5 });
    }
    const spec = system.design?.logo;
    if (spec) {
      await point("Clear space", firstUse(spec.clearSpace));
      await point(proposedSpec.test(spec.minimumSize) ? "Minimum size to test" : "Minimum size", firstUse(spec.minimumSize));
      await point("Placement", firstUse(spec.placement));
      await point("Backgrounds", firstUse(spec.background));
      await point("Avoid", firstUse(spec.misuse));
    } else await copy(firstUse(system.guidelines.logo));
  }

  async function colorTable() {
    await heading("Color", 19, 79);
    for (const entry of palette.palette) {
      reserve(54);
      const name = paletteLabels[entry.role];
      page.drawRectangle({ x: margin, y: cursor - 30, width: 40, height: 30, color: rgbHex(entry.value), borderWidth: .7, borderColor: rule });
      await copy(name + "  " + entry.value.toUpperCase(), { role: "Display", indent: 52, after: 2 });
      await copy(entry.origin === "confirmed" ? "Confirmed" : entry.origin === "proposed" ? "Proposed" : "Source material", { role: "Caption", indent: 52, size: 8.5, after: 9 });
      await copy(firstUse(colorDirection(entry, palette.paper, palette.ink)), { indent: 52, after: 9 });
    }
    const pairings = palette.palette;
    reserve(54 + pairings.length * 17);
    await heading("Text contrast", 13, pairings.length * 17 + 32);
    await copy("Use pairings of 4.5:1 or higher for ordinary text. Lower-contrast combinations can be used in decorative graphics.", { size: 9, role: "Caption" });
    const cell = (measure - 67) / pairings.length;
    for (const [index, entry] of pairings.entries()) {
      await draw(paletteLabels[entry.role], margin + 69 + index * cell, cursor - 9, 9, "Caption", ink, cell - 5);
    }
    cursor -= 15;
    for (const [row, entry] of pairings.entries()) {
      page.drawRectangle({ x: margin, y: cursor - 15, width: measure, height: 15, color: row % 2 ? paper : mat });
      await draw(paletteLabels[entry.role], margin + 4, cursor - 10, 9, "Caption", ink, 60);
      for (const [column, other] of pairings.entries()) {
        if (column <= row) continue;
        const ratio = contrastRatio(entry.value, other.value);
        await draw(ratio.toFixed(2) + (ratio < 4.5 ? "*" : ""), margin + 69 + column * cell, cursor - 10, 9, "Body", ink, cell - 5);
      }
      cursor -= 15;
    }
    await copy("* Below 4.5:1", { role: "Caption", size: 8.5, after: 9 });
    if (pairings.find(({ role }) => role === "ink")?.value !== palette.ink) {
      await copy("Specimen text uses " + palette.ink.toUpperCase() + " for readability on the selected paper.", { size: 9 });
    }
  }

  function geometry() {
    const design = system.design?.composition;
    const count = Math.max(2, Math.min(12, design?.columns || 6));
    const outer = Math.max(14, Math.min(45, (design?.margin || 28) * .65));
    const gutter = Math.max(4, Math.min(23, (design?.gutter || 16) * .65));
    const column = (measure - 2 * outer - (count - 1) * gutter) / count;
    return { count, outer, gutter, column };
  }

  async function applicationStudy(study: BrandVisualSystem["applications"][number], index: number) {
    const { count, outer, gutter, column } = geometry();
    const poster = study.layout === "poster";
    const darkMark = poster && input.logos?.find((item) => item.dark && embedded.has("logo:" + item.id));
    const lightMark = input.logos?.find((item) => item.use === "Light backgrounds") || primaryLogo;
    const mark = darkMark || lightMark;
    const logo = mark && embedded.get("logo:" + mark.id);
    const background = darkMark ? ink : paper;
    const foreground = darkMark ? paper : ink;
    const selected = input.artwork?.applicationImages[index];
    const artwork = input.artwork ? photoAt(selected?.id) : photoAt(study.referenceId) || (!study.referenceId ? coverPhoto : undefined);
    const contentWidth = measure - outer * 2;
    const textColumns = Math.min(count - 1, Math.ceil(count * .57));
    const textWidthOnGrid = poster ? contentWidth : textColumns * column + (textColumns - 1) * gutter;
    const imageWidth = poster ? contentWidth : contentWidth - textWidthOnGrid - gutter;
    const layout = study.layout === "editorial";
    const textX = margin + outer + (layout ? imageWidth + gutter : 0);
    const imageX = margin + outer + (layout || poster ? 0 : textWidthOnGrid + gutter);
    const display = system.design?.typography.find(({ role }) => role === "Display");
    const size = Math.min(32, Math.max(18, (display?.size || 30) * .66));
    const headline = wrap(editorial(study.headline), fontFor("Display"), size, textWidthOnGrid);
    const body = wrap(editorial(study.copy), fontFor("Body"), 11, textWidthOnGrid);
    const bodyInside = (headline.length * size * 1.14 + body.length * 14) < 202;
    const textHeight = headline.length * size * 1.14 + (bodyInside ? body.length * 14 : 0) + 12;
    const imageHeight = poster ? 100 : 128;
    const panelHeight = outer * 2 + 37 + (poster ? textHeight + imageHeight + 9 : Math.max(textHeight, imageHeight));
    await heading(study.format, 14, Math.min(panelHeight + 45, 450));
    if (panelHeight > height - 64 - bottom - 42) {
      await copy(study.headline, { role: "Display", size: 21 });
      await copy(study.copy);
    }
    const showText = panelHeight <= height - 64 - bottom - 42;
    const panel = showText ? panelHeight : imageHeight + outer * 2 + 37;
    reserve(panel + 29);
    const floor = cursor - panel;
    page.drawRectangle({ x: margin, y: floor, width: measure, height: panel, color: background, borderWidth: .8, borderColor: rule });
    page.drawRectangle({ x: margin, y: cursor - 3, width: measure, height: 3, color: accent });
    const infoY = cursor - outer;
    if (logo) {
      const fit = logo.scaleToFit(100, 22);
      page.drawImage(logo, { x: margin + outer, y: infoY - fit.height, ...fit });
    } else await draw(system.name, margin + outer, infoY - 11, 10.5, "Display", foreground, contentWidth);
    const imageY = floor + outer;
    if (artwork) {
      page.drawRectangle({ x: imageX, y: imageY, width: imageWidth, height: imageHeight, color: tint(background, foreground, .055) });
      fittedImage(artwork, imageX + 7, imageY + 7, imageWidth - 14, imageHeight - 14);
    } else graphic(imageX, imageY, imageWidth, imageHeight, index % 2 ? "poster" : study.layout);
    if (showText) {
      let y = infoY - 31;
      for (const line of headline) {
        await draw(line, textX, y - size, size, "Display", foreground, textWidthOnGrid);
        y -= size * 1.14;
      }
      if (bodyInside) {
        y -= 8;
        for (const line of body) {
          await draw(line, textX, y - 11, 11, "Body", foreground, textWidthOnGrid);
          y -= 14;
        }
      }
    }
    cursor = floor - 6;
    await copy(artwork ? selected?.source === "generated" ? "Application study · generated artwork" : "Application study · project imagery" : "Application study · placeholder artwork", { size: 8.5, role: "Caption" });
    if (showText && !bodyInside) await copy(study.copy);
    await copy(firstUse(study.rule), { after: 15 });
  }

  async function guidelines() {
    runningTitle = "Visual Guidelines";
    if (input.kind === "all") {
      pageBreak();
      await heading("Visual Guidelines", 28, 85);
    }
    const design = system.design;
    await copy(firstUse(design?.rationale || system.theme.direction), { size: 12, after: 15 });
    await logomarks();
    await colorTable();
    await heading("Typography", 19, 70);
    if (design) for (const type of design.typography) {
      const role = (["Display", "Caption"].includes(type.role) ? type.role : "Body") as FontRole;
      const confirmed = type.origin !== "proposed";
      await heading(type.role + " · " + type.family, 14, 47);
      const weight = fontWeights.get(role);
      const fontStatus = fonts.has(role) ? weight && weight !== type.weight ? "Embedded at available weight " + weight : "Embedded" : "Sample uses a fallback";
      await copy((confirmed ? "Source typeface" : "Proposed typeface") + " · " + fontStatus, { size: 8.5, role: "Caption" });
      await copy(typeSpecimen(type.role, system), { size: type.role === "Display" ? 21 : type.role === "Caption" ? 10 : 13, role });
      await copy(firstUse(type.use));
      if (type.size && type.weight && type.lineHeight) {
        await copy("Sample settings · " + type.size + " px · " + type.weight + " weight · " + type.lineHeight + " line height", { role: "Caption", size: 8.5 });
      }
    } else await copy(firstUse(system.guidelines.type));
    await heading("Photography and imagery", 19, 54);
    if (design) for (const [label, value] of [
      ["Subject", design.photography.subject], ["Light", design.photography.lighting], ["Framing", design.photography.framing],
      ["Treatment", design.photography.treatment], ["Avoid", design.photography.avoid],
    ]) await point(label, firstUse(value));
    else await point("Photography", firstUse(system.guidelines.imagery));
    for (const reference of photography) {
      const asset = photoAt(reference.id);
      if (asset) {
        const fit = asset.scaleToFit(measure - 24, 178);
        reserve(fit.height + 68);
        const y = cursor - fit.height - 14;
        page.drawRectangle({ x: margin, y: y - 8, width: measure, height: fit.height + 22, color: mat });
        page.drawImage(asset, { x: margin + (measure - fit.width) / 2, y, ...fit });
        cursor = y - 15;
      }
      await point(reference.name, firstUse(reference.observation));
    }
    if (design) {
      await heading("Layout and motion", 19, 122);
      const { count, outer, gutter, column } = geometry();
      reserve(91);
      const y = cursor - 50;
      page.drawRectangle({ x: margin, y, width: measure, height: 50, color: mat, borderColor: rule, borderWidth: 1 });
      for (let i = 0; i < count; i++) {
        page.drawRectangle({ x: margin + outer + i * (column + gutter), y: y + 9, width: column, height: 32, color: tint(paper, ink, .15) });
      }
      cursor = y - 6;
      await copy(count + "-column layout study · prototype geometry", { role: "Caption", size: 9 });
      await point(proposedSpec.test(design.composition.grid) ? "Layout settings to test" : "Grid", firstUse(design.composition.grid));
      for (const [label, value] of [
        ["Spacing", design.composition.spacing], ["Hierarchy", design.composition.hierarchy], ["Graphic elements", design.composition.graphics],
        [proposedSpec.test(design.motion.timing) ? "Motion timing to test" : "Motion timing", design.motion.timing],
        ["Transition", design.motion.transition], ["Motion to avoid", design.motion.avoid],
      ]) await point(label, firstUse(value));
    } else {
      for (const [label, value] of [["Layout", system.guidelines.layout], ["Motion", system.guidelines.motion], ["Avoid", system.guidelines.avoid]]) await point(label, firstUse(value));
    }
    await sourcePreviews();
    const checks = system.checks.map(firstUse).filter(Boolean);
    if (checks.length) {
      await heading("Before it goes out", 16);
      for (const check of checks) await copy(check);
    }
    if (design?.applications.length) {
      await heading("Applications", 21, 251);
      for (const [index, study] of design.applications.entries()) await applicationStudy(study, index);
    }
  }

  await cover();
  if (input.kind !== "guidelines") { await bible(); await sourceNotes(); }
  if (input.kind !== "bible") await guidelines();
  for (const [index, item] of doc.getPages().entries()) {
    const counter = String(index + 1) + " / " + doc.getPageCount();
    item.drawLine({ start: { x: margin, y: 37 }, end: { x: width - margin, y: 37 }, thickness: .65, color: rule });
    item.drawText(edition, { x: margin, y: 23, font: regular, size: 8.5, color: ink });
    item.drawText(counter, { x: width - margin - regular.widthOfTextAtSize(counter, 8.5), y: 23, font: regular, size: 8.5, color: ink });
  }
  doc.setTitle(system.name + " - " + brandPdfTitles[input.kind]);
  doc.setCreator("Market Agent");
  return doc.save();
}
