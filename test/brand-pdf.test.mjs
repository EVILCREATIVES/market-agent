import assert from "node:assert/strict";
import test from "node:test";
import { PDFDocument } from "pdf-lib";
import sections from "../src/operational/brand-builder-sections.json" with { type: "json" };
import relationships from "../src/operational/brand-relationships.json" with { type: "json" };
import { brandPdfTitles, createBrandPdf } from "../src/operational/brand-pdf.ts";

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

test("each export produces an independently readable PDF and the full book includes all three", async () => {
  const pageCounts = {};
  for (const kind of ["bible", "guidelines", "cube", "all"]) {
    const bytes = await createBrandPdf({ ...input, kind });
    const doc = await PDFDocument.load(bytes);
    assert.equal(doc.getTitle(), `${input.system.name} - ${brandPdfTitles[kind]}`);
    pageCounts[kind] = doc.getPageCount();
  }
  assert.ok(pageCounts.bible >= 5);
  assert.ok(pageCounts.guidelines >= 2);
  assert.ok(pageCounts.cube >= 8);
  assert.equal(pageCounts.all, pageCounts.bible + pageCounts.guidelines + pageCounts.cube);
});

test("an older brand and long text can be exported without cutting off a chapter", async () => {
  const system = { ...input.system, manifesto: undefined, sections: input.system.sections.map((entry, index) => ({
    ...entry, text: index === 0 ? "Long visual standard. ".repeat(650) : entry.text,
  })) };
  const regular = await PDFDocument.load(await createBrandPdf({ ...input, kind: "bible" }));
  const expanded = await PDFDocument.load(await createBrandPdf({ ...input, kind: "bible", version: 0, system }));
  assert.ok(expanded.getPageCount() > regular.getPageCount());
});

export { input as sampleBrandPdf };
