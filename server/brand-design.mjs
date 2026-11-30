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
  for (const [role, value] of [["primary", theme.accent], ["paper", theme.paper], ["ink", theme.ink]]) {
    if (!palette.some((color) => color.role === role)) palette.push({ role, value, origin: "proposed" });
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
    photography: ruleSet(raw.photography, ["subject", "lighting", "framing", "treatment", "avoid"]),
    composition: {
      ...ruleSet(raw.composition, ["grid", "spacing", "hierarchy", "graphics"]),
      columns: numeric(raw.composition?.columns, 2, 12), gutter: numeric(raw.composition?.gutter, 4, 40), margin: numeric(raw.composition?.margin, 8, 72),
    },
    motion: ruleSet(raw.motion, ["timing", "transition", "avoid"]),
    applications: list(raw.applications).filter((entry) => text(entry?.format) && text(entry?.headline) && text(entry?.rule))
      .slice(0, 3).map((entry) => ({
        ...ruleSet(entry, ["format", "headline", "copy", "rule"]),
        layout: ["split", "poster", "editorial"].includes(entry.layout) ? entry.layout : theme.layout,
        artworkKind: ["photo", "illustration", "vector"].includes(entry.artworkKind) ? entry.artworkKind : undefined,
        referenceId: references.some(({ id }) => id === entry.referenceId) ? entry.referenceId : "",
      })),
  };
}

export function visualGuideIsComplete(guide, materials) {
  return Boolean(guide?.style && guide.rationale && guide.palette.every(({ use }) => use)
    && guide.typography.length === 3 && guide.typography.every(({ family, size, weight, lineHeight }) => family && size && weight && lineHeight)
    && [guide.logo, guide.photography, guide.composition, guide.motion].every((rules) => Object.values(rules).every(Boolean))
    && (!materials.references.length || guide.references.length)
    && new Set(guide.applications.map(({ format }) => format.toLowerCase())).size >= 2);
}
