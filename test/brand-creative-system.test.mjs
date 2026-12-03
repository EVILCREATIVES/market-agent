import assert from "node:assert/strict";
import test from "node:test";
import relationships from "../src/operational/brand-relationships.json" with { type: "json" };
import { brandDesignMaterials, normalizeVisualGuide, paletteUpdates, useSavedBrandColors, visualGuideIsComplete } from "../server/brand-design.mjs";
import { completeSemanticNetwork, nodeSemantics, normalizeSemanticDepth, semanticRelation, terms } from "../server/brand-semantics.mjs";
import { brandStudyFormat, selectStudyReferences } from "../src/operational/brand-study-artwork.mjs";
import { publicationLogos } from "../src/operational/brand-publication-logo.mjs";
import { missingArtworkSlots } from "../server/brand-builder.mjs";
import { createImage, generateBrandArtwork } from "../server/media.mjs";

const workspace = {
  brand: {
    primaryColor: "#6C513A", accentColor: "#CAAD76", neutralLightColor: "#FAF4E9", neutralDarkColor: "#20251C",
    logoVariants: [{ name: "Round mark", usage: "primary" }],
    typographySystems: [
      { source: "website", verified: true, families: ["Literata"] },
      { source: "deck", verified: false, families: ["Made Up Font"] },
    ],
  },
  protectedFields: ["brand.primaryColor"],
  sourceMedia: [
    { kind: "image", id: "hero", url: "https://example.com/hero.jpg", recommendation: "reuse", name: "In the field", role: "Portrait with low sunlight" },
    { kind: "image", id: "logo", url: "https://example.com/logo.svg", recommendation: "reuse", name: "Member logo" },
  ],
};

test("the guide applies saved materials and never substitutes a guessed palette or foreign reference", () => {
  const materials = brandDesignMaterials(workspace, [
    { id: "library", name: "Hands on paper", kind: "image", status: "ready", downloadable: true, recommendation: "adapt", summary: "Close crop" },
    { id: "removed", kind: "image", status: "failed", downloadable: true, recommendation: "reuse" },
  ]);
  assert.deepEqual(materials.references.map(({ id }) => id), ["library", "hero"]);
  assert.deepEqual(materials.fonts, ["Literata"]);
  assert.deepEqual(materials.logos, [{ name: "Round mark", usage: "primary" }]);
  const theme = useSavedBrandColors({ paper: "#ffffff", ink: "#000000", accent: "#dddddd", layout: "split" }, materials.palette);
  assert.deepEqual([theme.paper, theme.ink, theme.accent], ["#faf4e9", "#20251c", "#caad76"]);
  const raw = {
    style: "Field journal", rationale: "Make room for the tactile details.",
    logo: { clearSpace: "Half the mark's height", minimumSize: "32 px or 12 mm", placement: "Upper left", background: "On paper", misuse: "Stretching" },
    colors: materials.palette.map(({ role }) => ({ role, use: "Use consistently in its role" })),
    typography: ["Display", "Body", "Caption"].map((role) => ({ role, family: "Literata", size: 24, weight: 400, lineHeight: 1.4, use: "Field notes" })),
    photography: { subject: "Hands", lighting: "Low side light", framing: "Close and eye-level", treatment: "Muted", avoid: "Glossy stage lighting" },
    references: [{ id: "library", observation: "Crop closely into the paper." }, { id: "invented", observation: "Unavailable" }],
    composition: { grid: "Keep a repeating rhythm", spacing: "Use measured margins", hierarchy: "Lead with one title", graphics: "One line per rule", columns: 6, gutter: 16, margin: 32 },
    motion: { timing: "200 ms", transition: "Fade along the edge", avoid: "Bouncing" },
    applications: [
      { format: "Poster", headline: "From the field", layout: "poster", referenceId: "library", rule: "One image per poster." },
      { format: "Title page", headline: "Field notes", layout: "split", referenceId: "invented", rule: "Keep a wide margin." },
    ],
  };
  const design = normalizeVisualGuide(raw, materials, theme);
  assert.ok(visualGuideIsComplete(design, materials));
  assert.deepEqual(design.palette.find(({ role }) => role === "primary"), { role: "primary", value: "#6c513a", origin: "confirmed", use: "Use consistently in its role" });
  assert.deepEqual(design.references.map(({ id }) => id), ["library"]);
  assert.equal(design.applications[1].referenceId, "");
  assert.equal(design.composition.columns, 6);
  const badFont = { ...raw, typography: raw.typography.map((rule) => ({ ...rule, family: "An invented typeface" })) };
  assert.equal(visualGuideIsComplete(normalizeVisualGuide(badFont, materials, theme), materials), false);
  assert.deepEqual(paletteUpdates({ design: { palette: [...design.palette, { role: "secondary", value: "#867658" }] } }, workspace), { secondaryColor: "#867658" });
});

test("a study reuses suitable uploads and leaves genuinely missing formats for generation", () => {
  const applications = [
    { format: "Editorial cover", headline: "A quiet woodland", copy: "Early morning in the woodland", artworkKind: "photo" },
    { format: "Woodland trail icons", headline: "Trail marker set", copy: "Woodland wayfinding", artworkKind: "vector", referenceId: "photo" },
    { format: "Portrait card", headline: "The first visitor", copy: "A hand at the desk", artworkKind: "illustration" },
  ];
  const system = { design: { applications, references: [{ id: "photo", name: "Woodland photo", source: "library" }] } };
  const candidates = [
    { id: "photo", name: "Woodland photo", source: "library", role: "Woodland in the morning", mimeType: "image/png" },
    { id: "web", name: "Woodland website image", source: "connected", role: "A woodland path", mimeType: "image/png" },
  ];
  assert.deepEqual(applications.map(brandStudyFormat), ["png", "svg", "png"]);
  assert.deepEqual(selectStudyReferences(system, candidates).map((item) => item?.id), ["photo", undefined, undefined]);
  const vector = { id: "icons", name: "Woodland trail icons", source: "library", role: "Wayfinding", mimeType: "image/svg+xml" };
  assert.deepEqual(selectStudyReferences(system, [...candidates, vector]).map((item) => item?.id), ["photo", "icons", undefined]);
});

test("older guides get photo and logo slots only when the project has no suitable assets", () => {
  const system = { name: "North Studio", idea: "Document the process", theme: { direction: "Editorial" }, guidelines: { imagery: "Close portraits" } };
  const project = { name: system.name, brand: {} };
  const photo = { id: "photo", name: "Studio portrait.jpg", kind: "image", mimeType: "image/jpeg", status: "failed", sourceKind: "upload", downloadable: true };
  const logo = { ...photo, id: "logo", name: "North_Studio_Wordmark.svg", mimeType: "image/svg+xml" };
  const favicon = { ...logo, id: "icon", name: "North_Studio_Logo_Favicon.svg" };
  const missing = missingArtworkSlots(system, project, [favicon]);
  // The imagery example is made twice: once realistic, once illustrated.
  assert.equal(missing.filter(({ format }) => format === "png").length, 2);
  assert.equal(new Set(missing.filter(({ format }) => format === "svg").map(({ signature }) => signature)).size, 3);
  assert.deepEqual(missingArtworkSlots(system, project, [photo, logo]), []);
  assert.deepEqual(missingArtworkSlots(system, project, [logo]).map(({ format }) => format), ["png", "png"]);
  const brand = { logoDataUrl: "https://example.test/legacy.png", logoVariants: [
    { id: "email", usage: "email", url: "https://example.test/email.png" },
    { id: "primary", usage: "primary", url: "/api/brand-logo?token=example" },
  ] };
  assert.equal(publicationLogos(brand)[0].id, "primary");
  assert.equal(publicationLogos({ ...brand, logoVariants: brand.logoVariants.slice(0, 1) })[0].url, brand.logoDataUrl);
  assert.deepEqual(missingArtworkSlots(system, { ...project, brand }, [photo]), []);
});

test("an existing artwork job is reused without another charge or generation", async (t) => {
  const snapshot = { id: "ready-1", project_id: "project-1", status: "complete", kind: "image", created_at: "2026-11-30T15:00:00Z", updated_at: "2026-11-30T15:01:00Z" };
  const fetch = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(String(url), "https://api.example.test/sql");
    const { query, params } = JSON.parse(options.body);
    assert.match(query, /usage->'brandArtwork'->>'signature'/);
    assert.deepEqual(params, ["person-1", "project-1", "same-study", "svg"]);
    return Response.json({ fields: Object.keys(snapshot).map((name) => ({ name, dataTypeID: 25 })), rows: [Object.values(snapshot)], rowCount: 1 });
  });
  const job = await generateBrandArtwork("person-1", { projectId: "project-1" }, {
    DATABASE_URL: "postgresql://test:test@artwork-test.example.test/test",
    MARKET_AGENT_MEDIA_BILLING_OWNER: "user", OPENAI_API_KEY: "mock",
  }, { signature: "same-study", format: "svg", prompt: "draw the heading ornament", automatic: true });
  assert.equal(job.id, "ready-1");
  assert.equal(fetch.mock.callCount(), 1);
});

test("Nano Banana 2.1 can return native PNG and OpenAI requests PNG", async (t) => {
  const requests = [];
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jHioAAAAASUVORK5CYII=";
  t.mock.method(globalThis, "fetch", async (url, options) => {
    requests.push({ url: String(url), payload: JSON.parse(options.body) });
    if (String(url).endsWith("/interactions")) {
      return Response.json({ steps: [{ type: "model_output", content: [{ type: "image", mime_type: "image/png", data: png }] }] });
    }
    return Response.json({ data: [{ b64_json: png }] });
  });
  const job = { prompt: "A quiet study of a ceramic mug", aspect_ratio: "3:2", resolution: "1K" };
  const gemini = await createImage(job, { GOOGLE_GENERATIVE_AI_API_KEY: "mock-gemini" });
  await createImage({ ...job, resolution: "2K" }, { GOOGLE_GENERATIVE_AI_API_KEY: "mock-gemini", OPENAI_API_KEY: "mock-openai" });
  assert.equal(requests[0].url, "https://generativelanguage.googleapis.com/v1beta/interactions");
  assert.equal(requests[0].payload.model, "gemini-nano-banana-2.1");
  assert.deepEqual(requests[0].payload.response_format, { type: "image", aspect_ratio: "3:2", image_size: "1K" });
  assert.deepEqual(gemini.steps[0].content[0], { type: "image", mime_type: "image/png", data: png });
  assert.equal(requests[1].url, "https://api.openai.com/v1/images/generations");
  assert.equal(requests[1].payload.output_format, "png");
  // With both providers connected, the best-ranked image model leads at final-asset quality.
  assert.equal(requests[1].payload.model, "gpt-image-2.5-sunburst");
  assert.equal(requests[1].payload.quality, "high");
  assert.equal(requests[1].payload.size, "2304x1536");
});

test("media output settings are validated and actual cost follows reported usage", async () => {
  const { normalizeAiSettings } = await import("../server/ai-settings.mjs");
  const { mediaSetting } = await import("../server/ai-model-catalog.mjs");
  const { calculateActualCost, imageSize } = await import("../server/media.mjs");
  const settings = normalizeAiSettings({ models: { "media.image": { quality: "max", resolution: "4K" }, "media.video": { durationSeconds: 15, resolution: "720p" } } });
  const env = { MARKET_AGENT_AI_SETTINGS: settings };
  assert.equal(mediaSetting(env, "media.image", "quality"), "max");
  assert.equal(mediaSetting({}, "media.image", "quality"), "high");
  assert.equal(mediaSetting(env, "media.video", "durationSeconds"), 15);
  assert.throws(() => normalizeAiSettings({ models: { "media.video": { durationSeconds: 40 } } }), /Video generation/);
  assert.throws(() => normalizeAiSettings({ models: { "media.image": { quality: "ultra" } } }), /Image generation/);
  assert.equal(imageSize("4:5"), "1024x1536");
  assert.equal(imageSize("9:16", "4K"), "2160x3840");
  for (const size of ["2K", "4K"].flatMap((resolution) => ["1:1", "4:5", "2:3", "9:16", "3:2", "16:9"].map((aspect) => imageSize(aspect, resolution)))) {
    const [width, height] = size.split("x").map(Number);
    assert.ok(width % 16 === 0 && height % 16 === 0 && width <= 3840 && height <= 3840 && width * height <= 8_294_400, size);
  }
  assert.equal(calculateActualCost("image", { input_tokens: 200, output_tokens: 6000, input_tokens_details: { text_tokens: 200, image_tokens: 0 } }, 20), 19);
  assert.equal(calculateActualCost("image", { total_input_tokens: 300, output_tokens_by_modality: [{ modality: "IMAGE", tokens: 1680 }] }, 7), 6);
  assert.equal(calculateActualCost("video", { output_tokens_by_modality: [{ modality: "video", tokens: 8688 * 8 }] }, 96), 84);
  assert.equal(calculateActualCost("image", {}, 7), 7);
});

test("the six faces require a single connected network of words and signs", () => {
  const nodes = relationships.flatMap(({ face, terms: pair }) => [0, 1, 2, 3].map((index) => {
    const kind = index < 2 ? "word" : "sign";
    const term = pair[index % 2];
    return { id: `${face}-${index}`, face, word: `${face} ${index}`,
      ...nodeSemantics({ kind, term, form: kind === "sign" ? "frame" : "" }, face), links: [] };
  }));
  nodes.forEach((node, index) => {
    const next = nodes[(index + 1) % nodes.length];
    node.links = [{ id: next.id, relation: semanticRelation(node.term, next.term) }];
  });
  assert.ok(completeSemanticNetwork(nodes));
  assert.equal(semanticRelation("first", "notFirst"), "Contradiction");
  assert.equal(semanticRelation("first", "second"), "Contrary");
  assert.equal(semanticRelation("notFirst", "notSecond"), "Subcontrary");
  assert.equal(semanticRelation("first", "notSecond"), "Implication");
  assert.equal(nodeSemantics({ term: "notFirst" }, "both").term, undefined);
  assert.equal(completeSemanticNetwork(nodes.slice(1)), false);
  nodes[0].links = [];
  nodes.at(-1).links = [];
  assert.equal(completeSemanticNetwork(nodes), false);
});

test("a second tension is stored only when all eight intersections are distinct and complete", () => {
  const axis = { first: "Ritual", second: "Spontaneity", notFirst: "Unmarked", notSecond: "Scripted" };
  const vertices = ["first", "second"].flatMap((depth) => terms.map((term) => ({
    depth, term, name: `${term} ${depth}`, expression: "A concrete application",
  })));
  const depth = { first: "Public", second: "Private", vertices };
  assert.equal(normalizeSemanticDepth(depth, axis).vertices.length, 8);
  assert.equal(normalizeSemanticDepth({ ...depth, first: "Ritual" }, axis), undefined);
  assert.equal(normalizeSemanticDepth({ ...depth, vertices: vertices.slice(0, 7) }, axis), undefined);
});

test("only written entries of a brand system can be corrected by path", async () => {
  const { brandEntry } = await import("../server/brand-builder.mjs");
  const system = {
    name: "LUMEN", checks: ["Is the scene captioned as imagined?"],
    messaging: { primary: "Step inside.", nameUse: "Write LUMEN.", audiences: [{ audience: "Visitors", promise: "Step in.", proof: "Demo.", sourceIds: [] }] },
    design: { rationale: "Quiet frame.", photography: { subject: "Venue worlds." }, motion: { transition: "Canon first, then the visitor." }, composition: { grid: "Two halves.", columns: 12 }, palette: [{ role: "primary", value: "#8B9E8A", use: "Rules only." }] },
  };
  const subject = brandEntry(system, "design.photography.subject");
  assert.equal(subject.label, "Visual guidelines · Photography");
  subject.write("Only venue worlds.");
  assert.equal(system.design.photography.subject, "Only venue worlds.");
  assert.equal(brandEntry(system, "messaging.audiences.0.promise").read(), "Step in.");
  brandEntry(system, "mission").write("A visit that lives on.");
  assert.equal(system.mission, "A visit that lives on.");
  for (const path of ["name", "design.palette.0.value", "design.composition.columns", "checks.0", "design.photography.missing", "__proto__.polluted", "design.palette.constructor.use"]) {
    assert.equal(brandEntry(system, path), null, path);
  }
});

test("brand writing checks: vocabulary, section coverage, typeface consolidation and audiences", async () => {
  const { internalTermsUsed, normalizeVocabulary, uncoveredTopics } = await import("../server/brand-builder.mjs");
  const { visualGuideProblems } = await import("../server/brand-design.mjs");
  const vocabulary = normalizeVocabulary({ ownedTerm: "story", audienceTerms: ["Visit", "story"], internalTerms: ["Canon", "story", "IP"] });
  assert.deepEqual(vocabulary, { ownedTerm: "story", audienceTerms: ["visit", "story"], internalTerms: ["canon"] });
  assert.deepEqual(internalTermsUsed(vocabulary, ["Step inside the Canon.", undefined]), ["canon"]);
  assert.deepEqual(internalTermsUsed(vocabulary, ["A canonical visit to the venue."]), []);
  const art = { covers: { images: ["photo"], motion: ["motion"], sound: ["sound", "silent"] } };
  assert.deepEqual(uncoveredTopics(art, "Warm photography and slow motion."), ["sound"]);
  assert.deepEqual(uncoveredTopics(art, "Warm photography, slow motion, and films stay silent."), []);
  const guide = {
    logo: { misuse: "Never stretch it." }, photography: { subject: "Venue worlds." }, motion: { timing: "Calm and unhurried." },
    palette: [{ use: "Rules only." }], composition: { grid: "Two halves.", spacing: "Generous." },
    typography: [{ family: "Inter", use: "Headlines" }, { family: "Inter", use: "Body" }],
    applications: [{ audience: "Visitors", context: "At the exit", scene: "A child rides a dinosaur." }, { audience: "Venues", context: "Sales deck", scene: "A curator at a desk." }],
  };
  assert.deepEqual(visualGuideProblems(guide, ["Visitors", "Venues"]), []);
  const three = [...guide.typography, { family: "DM Sans", use: "Captions" }, { family: "Instrument Sans", use: "Display" }];
  assert.match(visualGuideProblems({ ...guide, typography: three }, [])[0], /one typeface family/);
  assert.match(visualGuideProblems({ ...guide, applications: guide.applications.map((entry) => ({ ...entry, audience: "Visitors" })) }, ["Visitors", "Venues"])[0], /different audiences/);
  assert.match(visualGuideProblems({ ...guide, applications: [{ audience: "", context: "", scene: "A scene." }] }, ["Visitors"])[0], /Name the audience/);
  assert.match(visualGuideProblems({ ...guide, motion: { timing: "Decide by feel once tested." } }, [])[0], /openDecisions/);
});

test("a saved colour is never shown twice under two roles", () => {
  const materials = { palette: [{ role: "accent", value: "#8B9E8A", origin: "saved" }], fonts: [], references: [] };
  const design = normalizeVisualGuide({ colors: [] }, materials, { accent: "#8b9e8a", paper: "#ffffff", ink: "#111111", layout: "split" });
  assert.deepEqual(design.palette.map(({ role }) => role), ["accent", "paper", "ink"]);
});

test("each picture study is produced as a realistic image and as an illustration", async () => {
  const { missingArtworkSlots } = await import("../server/brand-builder.mjs");
  const { artworkSlot, illustrationIndex } = await import("../src/operational/brand-study-artwork.mjs");
  assert.deepEqual([artworkSlot(1), artworkSlot(101), artworkSlot(-6)], [{ base: 1, style: "photo" }, { base: 1, style: "illustration" }, { base: -1, style: "illustration" }]);
  const system = { name: "LUMEN", idea: "Step inside.", theme: {}, sections: [{ id: "reality", text: "A visitor adds a selfie." }], guidelines: {},
    design: { photography: { subject: "Venue worlds", scene: "A child rides a living brachiosaurus." }, motion: {},
      applications: [{ format: "Poster", headline: "Ride it", rule: "One image", scene: "A child on a dinosaur", artworkKind: "photo" }, { format: "Icon set", headline: "Icons", rule: "Line icons", artworkKind: "vector" }] } };
  const slots = missingArtworkSlots(system, { brand: { logoDataUrl: "data:image/png;base64,AA" }, sourceMedia: [] }, []);
  assert.deepEqual(slots.map(({ index, format }) => [index, format]), [[0, "png"], [100, "png"], [1, "svg"], [-1, "png"], [illustrationIndex(-1), "png"]]);
  assert.equal(new Set(slots.map(({ signature }) => signature)).size, slots.length);
});
