import assert from "node:assert/strict";
import test from "node:test";
import { PDFDocument, PDFName } from "pdf-lib";
import sections from "../src/operational/brand-builder-sections.json" with { type: "json" };
import relationships from "../src/operational/brand-relationships.json" with { type: "json" };
import { brandPdfTitles, createBrandPdf } from "../src/operational/brand-pdf.ts";
import { bibleChapterCopy, brandSourceUrl, colorDirection, contrastRatio, publicationEditor, publicationPalette } from "../src/operational/brand-publication.ts";

const input = {
  version: 3,
  axis: { domain: "Tempo", first: "Ritual", second: "Surprise", notFirst: "Unmarked", notSecond: "Scripted" },
  sources: [],
  system: {
    name: "The Morning Table",
    idea: "A quiet, repeated gesture",
    mission: "Give the first cup a moment of its own.",
    manifesto: "We believe a morning can be made by hand.",
    theme: { paper: "#f8f4e8", ink: "#252719", accent: "#a64a35", direction: "Let the grain show." },
    sections: sections.map(({ id }) => ({ id, text: `Section ${id}`, example: "Keep the gesture deliberate.", sourceIds: [] })),
    faces: relationships.map(({ face }) => ({ face, story: `The ${face} reading.`, boundary: "Keep one small moment open." })),
    words: relationships.map(({ face }, index) => ({
      id: face, face, word: `Word ${index + 1}`, kind: "word", meaning: "Makes space for the daily gesture.",
      application: "Repeat the pace.", links: [{ id: relationships[(index + 1) % 6].face, reason: "One makes room for the other.", relation: "Shared term" }],
    })),
    guidelines: { logo: "Place above the title.", palette: "Use the saved palette.", type: "Keep a clear hierarchy.", imagery: "Photograph at hand level.", layout: "Give the subject room.", motion: "Move slowly.", avoid: "Oversized marks." },
    checks: ["Is the gesture recognizable?"],
  },
};

test("the PDFs export the Bible and guide without a separate methodology document", async () => {
  const pageCounts = {};
  assert.deepEqual(Object.keys(brandPdfTitles), ["bible", "guidelines", "all"]);
  for (const kind of Object.keys(brandPdfTitles)) {
    const bytes = await createBrandPdf({ ...input, kind });
    const doc = await PDFDocument.load(bytes);
    assert.equal(doc.getTitle(), `${input.system.name} - ${brandPdfTitles[kind]}`);
    pageCounts[kind] = doc.getPageCount();
  }
  assert.ok(pageCounts.bible >= 2);
  assert.ok(pageCounts.guidelines >= 2);
  assert.ok(pageCounts.all >= pageCounts.bible);
  assert.ok(pageCounts.all < pageCounts.bible + pageCounts.guidelines + 2);
});

test("an older guide embeds its supplied logo and photography even without structured design rules", async () => {
  const pixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1yoAAAAASUVORK5CYII=", "base64");
  const reference = { id: "portrait", name: "Studio portrait", source: "library", observation: "Use natural light." };
  const bytes = await createBrandPdf({
    ...input,
    kind: "guidelines",
    logos: [{ id: "logo", name: "Supplied mark", use: "Primary" }],
    images: new Map([["logo:logo", { format: "png", bytes: pixel }], ["photo:portrait", { format: "png", bytes: pixel }]]),
    artwork: { cover: reference, references: [reference], applicationImages: [] },
    coverImageId: reference.id,
  });
  const doc = await PDFDocument.load(bytes);
  const imageCount = (page) => page.node.Resources()?.lookup(PDFName.of("XObject"))?.keys().length || 0;
  assert.ok(imageCount(doc.getPages()[0]) >= 2);
  assert.equal(doc.getPages().reduce((count, page) => count + imageCount(page), 0), 4);
});

test("publication uses one palette, checks small-text contrast, and keeps useful source parameters", () => {
  const system = { ...input.system, design: { palette: [
    { role: "paper", value: "#faf9f7", origin: "confirmed", use: "Use as the field." },
    { role: "ink", value: "#1a1a1a", origin: "confirmed", use: "Set body copy in ink." },
    { role: "primary", value: "#8b9e8a", origin: "confirmed", use: "Apply to small labels and links on paper." },
  ] } };
  const check = publicationPalette(system);
  assert.equal(check.ink, "#1a1a1a");
  assert.ok(contrastRatio(check.ink, check.paper) >= 4.5);
  assert.match(colorDirection(check.palette[2], check.paper, check.ink), /graphics or surfaces/);
  assert.equal(bibleChapterCopy("art", "Ink is #1D1C19.", check.palette), "Ink is #1A1A1A.");
  assert.equal(brandSourceUrl("https://example.com/design?node-id=3&utm_source=openai&error=cookies_not_supported"), "https://example.com/design?node-id=3");
});

test("an older brand and long text can be exported without cutting off a chapter", async () => {
  const system = { ...input.system, manifesto: undefined, sections: input.system.sections.map((entry, index) => ({
    ...entry, text: index === 0 ? Array.from({ length: 450 }, (_, number) => `Visual standard ${number + 1} defines a different context.`).join(" ") : entry.text,
  })) };
  const regular = await PDFDocument.load(await createBrandPdf({ ...input, kind: "bible" }));
  const expanded = await PDFDocument.load(await createBrandPdf({ ...input, kind: "bible", version: 0, system }));
  assert.ok(expanded.getPageCount() > regular.getPageCount());
});

test("the reader removes repeated passages while retaining new decisions and examples", () => {
  const read = publicationEditor();
  assert.equal(read("The creator says that the work should feel inviting. Keep the first line brief."), "The work should feel inviting. Keep the first line brief.");
  assert.equal(read("Keep the first line brief. Follow it with a concrete action."), "Follow it with a concrete action.");
});

export { input as sampleBrandPdf };
