const roles = { primary: "primaryColor", secondary: "secondaryColor", accent: "accentColor", paper: "neutralLightColor", ink: "neutralDarkColor" };
const text = (value, max = Infinity) => typeof value === "string" ? value.trim().slice(0, max) : "";
const hex = (value) => /^#[\da-f]{6}$/i.test(value || "") ? value.toLowerCase() : "";
const list = (value) => Array.isArray(value) ? value : [];
const ruleSet = (value, keys) => Object.fromEntries(keys.map((key) => [key, text(value?.[key])]));
const numeric = (value, min, max) => Number.isFinite(value) && value >= min && value <= max ? value : 0;

export function brandArtworkCandidates(workspace, library = []) {
  const connected = list(workspace.sourceMedia).filter((asset) => /^https:\/\//i.test(asset.url || "") && ["reuse", "adapt"].includes(asset.recommendation));
  const uploaded = list(library).filter((asset) => (asset.status === "ready" || asset.status === "failed" && asset.sourceKind === "upload")
    && asset.downloadable && !["replace", "archive"].includes(asset.recommendation));
  const rank = { reuse: 0, adapt: 1, review: 2 };
  return [
    ...uploaded.map((asset) => ({ ...asset, source: "library", role: asset.summary })),
    ...connected.map((asset) => ({ ...asset, source: "connected" })),
  ].filter((asset) => asset.kind === "image" && asset.id && !/\b(?:favicon|wordmark|logo|app icon|browser icon)\b/i.test(String(asset.name).replace(/[_-]/g, " "))
    && !/^(?:the |a |an )?(?:primary |small |brand |site )?(?:logo|favicon|app icon|wordmark)\b/i.test(asset.role || ""))
    .sort((a, b) => Number(a.source !== "library") - Number(b.source !== "library") || (rank[a.recommendation] ?? 3) - (rank[b.recommendation] ?? 3))
    .slice(0, 40).map(({ id, name, role, source, tags, mimeType, url }) => ({
      id: text(id, 100), name: text(name, 160), role: text(role, 280), source, tags: list(tags).slice(0, 12),
      mimeType: mimeType || (/\.svg(?:[?#]|$)/i.test(url || "") ? "image/svg+xml" : ""),
    }));
}

export function brandDesignMaterials(workspace, library = []) {
  const brand = workspace.brand || {};
  const protectedFields = workspace.protectedFields || [];
  const palette = Object.entries(roles).flatMap(([role, key]) => {
    const value = hex(brand[key]);
    return value ? [{ role, value, origin: protectedFields.includes(`brand.${key}`) ? "confirmed" : "saved" }] : [];
  });
  const typography = list(brand.typographySystems).filter((system) => system.verified || system.source === "manual");
  const fonts = [...new Set([
    ...typography.flatMap(({ families }) => list(families)),
    ...(protectedFields.includes("brand.fontFamilies") ? list(brand.fontFamilies) : []),
    ...list(brand.fontSources).map(({ family }) => family),
  ].map((family) => text(family, 100)).filter(Boolean))].slice(0, 12);
  const references = brandArtworkCandidates(workspace, library).slice(0, 16);
  const logos = list(brand.logoVariants).map(({ name, usage }) => ({ name: text(name, 120), usage }));
  if (!logos.length && brand.logoDataUrl) logos.push({ name: text(brand.logoName, 120) || "Saved brand logo", usage: "primary" });
  return { palette, fonts, typography, logos, references };
}

export function useSavedBrandColors(theme, palette) {
  const colors = Object.fromEntries(palette.map(({ role, value }) => [role, value]));
  return { ...theme, paper: colors.paper || theme.paper, ink: colors.ink || theme.ink, accent: colors.accent || colors.primary || theme.accent };
}

export function paletteUpdates(system, workspace) {
  const saved = workspace.brand || {};
  const proposed = Object.fromEntries(list(system.design?.palette).map(({ role, value }) => [role, hex(value)]));
  return Object.fromEntries(Object.entries(roles).flatMap(([role, key]) => {
    const value = proposed[role];
    return value && !hex(saved[key]) && !workspace.protectedFields?.includes(`brand.${key}`) ? [[key, value]] : [];
  }));
}

export function normalizeVisualGuide(raw, materials, theme) {
  if (!raw) return null;
  const colorRules = new Map(list(raw.colors).map((entry) => [entry?.role, text(entry?.use)]));
  const palette = [...materials.palette];
  // A role is filled from the theme only when the palette lacks it and no other role already holds that
  // colour: one saved colour must not appear twice under two names.
  for (const [role, value] of [["primary", theme.accent], ["paper", theme.paper], ["ink", theme.ink]]) {
    if (!palette.some((color) => color.role === role || color.value.toLowerCase() === String(value).toLowerCase())) palette.push({ role, value, origin: "proposed" });
  }
  const refs = new Map(materials.references.map((reference) => [reference.id, reference]));
  const references = [...new Map(list(raw.references).flatMap((entry) => {
    const match = refs.get(entry?.id);
    const observation = text(entry?.observation);
    return match && observation ? [[match.id, { ...match, observation }]] : [];
  })).values()].slice(0, 5);
  const typography = ["Display", "Body", "Caption"].flatMap((role) => {
    const setting = list(raw.typography).find((entry) => entry?.role === role);
    const usage = text(setting?.use);
    if (!usage) return [];
    const requested = text(setting.family, 100);
    const saved = materials.fonts.find((family) => family.toLowerCase() === requested.toLowerCase());
    const family = saved || (materials.fonts.length ? "" : requested);
    return [{ role, family, origin: saved ? "saved" : "proposed", use: usage,
      size: numeric(setting.size, 10, 100), lineHeight: numeric(setting.lineHeight, 1, 2), weight: numeric(setting.weight, 100, 900) }];
  });
  return {
    style: text(raw.style), rationale: text(raw.rationale),
    logo: ruleSet(raw.logo, ["clearSpace", "minimumSize", "placement", "background", "misuse"]),
    palette: palette.map((color) => ({ ...color, use: colorRules.get(color.role) || "" })),
    typography, references,
    photography: { ...ruleSet(raw.photography, ["subject", "lighting", "framing", "treatment", "avoid"]), ...(text(raw.photography?.scene) ? { scene: text(raw.photography.scene) } : {}) },
    composition: {
      ...ruleSet(raw.composition, ["grid", "spacing", "hierarchy", "graphics"]),
      columns: numeric(raw.composition?.columns, 2, 12), gutter: numeric(raw.composition?.gutter, 4, 40), margin: numeric(raw.composition?.margin, 8, 72),
    },
    motion: ruleSet(raw.motion, ["timing", "transition", "avoid"]),
    openDecisions: openDecisions(raw.openDecisions),
    applications: list(raw.applications).filter((entry) => text(entry?.format) && text(entry?.headline) && text(entry?.rule))
      .slice(0, 3).map((entry) => ({
        ...ruleSet(entry, ["format", "headline", "copy", "rule", "audience", "context", "scene", "avoidInScene"]),
        layout: ["split", "poster", "editorial"].includes(entry.layout) ? entry.layout : theme.layout,
        artworkKind: ["photo", "illustration", "vector"].includes(entry.artworkKind) ? entry.artworkKind : undefined,
        referenceId: references.some(({ id }) => id === entry.referenceId) ? entry.referenceId : "",
      })),
  };
}

// Choices the writer could not settle from the sources, phrased as questions for the owner.
// Asset housekeeping (file names, locations, owners) is not a brand decision and is never asked.
const housekeeping = /\b(?:file (?:name|location|path)|where (?:is|are|does|do)\b.*\b(?:stored|live|kept|saved)|who owns|folder|naming convention)\b/i;
export function openDecisions(value) {
  return list(value).map((entry) => ({
    question: text(entry?.question, 300), why: text(entry?.why, 300),
    options: list(entry?.options).map((option) => text(option, 90)).filter(Boolean).slice(0, 4),
  })).filter(({ question, options }) => question && !housekeeping.test(question) && !sameLookingColors(`${question} ${options.join(" ")}`)).slice(0, 4);
}

// True when a text offers a choice between colours nobody could tell apart (each channel within 12 of 255).
export function sameLookingColors(value) {
  const colors = [...new Set(String(value).toLowerCase().match(/#[\da-f]{6}\b/g) || [])].map((color) => [1, 3, 5].map((index) => parseInt(color.slice(index, index + 2), 16)));
  return colors.length > 1 && colors.every((color) => color.every((channel, index) => Math.abs(channel - colors[0][index]) <= 12));
}

// Display and Body are required; Caption is optional. One family may serve every role.
export function visualGuideIsComplete(guide, materials) {
  return Boolean(guide?.style && guide.rationale && guide.palette.every(({ use }) => use)
    && ["Display", "Body"].every((role) => guide.typography.some((rule) => rule.role === role))
    && guide.typography.every(({ family, size, weight, lineHeight }) => family && size && weight && lineHeight)
    && [guide.logo, guide.photography, guide.composition, guide.motion].every((rules) => Object.values(rules).every(Boolean))
    && (!materials.references.length || guide.references.length)
    && new Set(guide.applications.map(({ format }) => format.toLowerCase())).size >= 2);
}

// Problems a complete guide can still have, as instructions for a second attempt.
export function visualGuideProblems(guide, audiences = []) {
  const problems = [];
  const families = new Set(guide.typography.map(({ family }) => family.toLowerCase()));
  if (families.size > 2) problems.push("Use one typeface family for every role, or two when the sources show a clearly separate display face. Do not give a role to a font just because it was detected.");
  if (audiences.length) {
    const known = (value) => audiences.some((audience) => audience.toLowerCase() === value.toLowerCase());
    if (guide.applications.some(({ audience, context }) => !known(audience) || !context)) {
      problems.push(`Name the audience and the context of every application study. Use one of these audiences exactly: ${audiences.join("; ")}.`);
    } else if (audiences.length > 1 && new Set(guide.applications.map(({ audience }) => audience.toLowerCase())).size < 2) {
      problems.push("Give different audiences their own application study, each with a headline and layout that suit that audience.");
    }
  }
  if (guide.applications.some(({ scene, artworkKind }) => artworkKind !== "vector" && !scene)) {
    problems.push("Give every application study a scene: the picture described in concrete, visible terms for an image model.");
  }
  const vague = /\b(?:decide by feel|not (?:yet )?verified|to be (?:decided|confirmed|defined)|tbd)\b/i;
  if ([...Object.values(guide.logo), ...Object.values(guide.photography), ...Object.values(guide.motion), ...guide.typography.map(({ use }) => use),
    ...guide.palette.map(({ use }) => use), guide.composition.grid, guide.composition.spacing].some((rule) => vague.test(rule))) {
    problems.push("State each rule as a recommendation. Move every unresolved choice out of the rules and into openDecisions as a question the owner can answer.");
  }
  return problems;
}
