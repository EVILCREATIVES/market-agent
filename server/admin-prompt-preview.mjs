import { buildStudyArtworkPrompt } from "./brand-builder.mjs";
import { buildMediaPrompt, buildVideoPrompt, vectorAuthorPrompt } from "./media.mjs";
import { LOGO_CONCEPTS } from "../src/operational/brand-study-artwork.mjs";
import { settingsError } from "./ai-settings.mjs";

const exampleWorkspace = {
  name: "Field Notes Café",
  description: "A neighborhood café where people can start the day with a small, familiar ritual.",
  segmentation: "Local regulars who stop in before work.",
  positioning: "A quiet first cup, made with care at the counter.",
  manifesto: "We give the first cup a moment of its own.",
  voice: "Plain, attentive and warm.",
  brand: {
    primaryColor: "#536849", secondaryColor: "#A56843", accentColor: "#DBA45B", neutralLightColor: "#FBF7EB", neutralDarkColor: "#27251F",
    typography: "A quietly expressive serif for headlines and a clear sans serif for details.",
    fontFamilies: ["Literata", "Inter"],
    lookAndFeel: "Warm paper, natural materials, unhurried framing.",
    photographyStyle: "Window light, eye-level views and close-ups of hands in motion.",
    notes: "Use only the approved brand mark. Avoid patterned mugs and staged smiles.",
  },
  creativeBrand: {
    version: 1, name: "Field Notes Café", idea: "The first cup is a ritual.", mission: "Make room for a calm start to the day.",
    checks: ["Would this feel at home at the café counter?"],
    focuses: [{ context: "Default", face: "first", reason: "Familiar gestures matter." }],
  },
};
const examplePalette = [
  { role: "primary", value: "#536849" }, { role: "accent", value: "#DBA45B" }, { role: "paper", value: "#FBF7EB" },
];
const exampleSystem = {
  name: exampleWorkspace.name, idea: exampleWorkspace.creativeBrand.idea,
  theme: { direction: exampleWorkspace.brand.lookAndFeel },
  design: {
    style: "Editorial field notes", rationale: exampleWorkspace.brand.lookAndFeel, palette: examplePalette,
    photography: { subject: "Hands preparing the first cup", lighting: "Soft side light", framing: "Close and eye-level" },
    composition: { hierarchy: "One clear focal point", spacing: "Room around the subject" },
  },
};
const exampleCampaign = [{ output: "Opening-week posts follow three gestures: grinding, pouring and setting the cup down." }];
const photo = { format: "Photography reference", headline: "First cup", copy: "Hands pour coffee into a ceramic cup.", artworkKind: "photo", rule: "Show the real ritual in a quiet frame." };
const illustration = { ...photo, format: "Editorial illustration", artworkKind: "illustration" };
const directions = {
  image: "Make a vertical editorial image for the opening-week campaign.",
  edit: "Reframe the supplied image for a vertical story. Preserve the original subject and natural light.",
  video: "Show the pour and the moment the cup is set down.",
};

export function previewCreativePrompt(kind, env) {
  const providerPrompt = (input, vector = false) => ({
    input,
    ...(vector && { fallback: { openai: vectorAuthorPrompt(input, "openai", env), google: vectorAuthorPrompt(input, "google", env) } }),
  });
  if (kind === "photo" || kind === "illustration") {
    return providerPrompt(buildStudyArtworkPrompt(exampleSystem, kind === "photo" ? photo : illustration, "png", undefined, env));
  }
  if (kind === "vector") {
    return providerPrompt(buildStudyArtworkPrompt(exampleSystem, { ...photo, format: "Wayfinding icons", artworkKind: "vector" }, "svg", undefined, env), true);
  }
  const logo = LOGO_CONCEPTS.find(({ name }) => name.toLowerCase() === kind);
  if (logo) return providerPrompt(buildStudyArtworkPrompt(exampleSystem, photo, "svg", logo, env), true);
  if (Object.hasOwn(directions, kind)) {
    const brief = buildMediaPrompt(kind === "video" ? "video" : "image", exampleWorkspace, exampleCampaign, directions[kind], env);
    return providerPrompt(kind === "video" ? buildVideoPrompt(brief, 6, env) : brief);
  }
  throw settingsError(400, "Choose a sample creative task.");
}
