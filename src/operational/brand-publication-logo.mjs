const availableLogo = (value) => /^(?:https?:\/\/|data:image\/|\/api\/brand-logo\?)/i.test(String(value || ""));

export function publicationLogos(brand) {
  const variants = (Array.isArray(brand?.logoVariants) ? brand.logoVariants : []).filter(({ url }) => availableLogo(url));
  const primary = variants.find(({ usage }) => usage === "primary");
  if (primary) return [primary, ...variants.filter(({ id }) => id !== primary.id)];
  const legacy = availableLogo(brand?.logoDataUrl) && variants.find(({ url }) => url === brand.logoDataUrl);
  const fallback = legacy || (availableLogo(brand?.logoDataUrl) ? {
    id: "saved-logo", name: brand.logoName || "Primary logo", url: brand.logoDataUrl, usage: "primary", createdAt: "",
  } : variants.find(({ usage }) => usage === "light") || variants[0]);
  return fallback ? [fallback, ...variants.filter(({ id }) => id !== fallback.id)] : [];
}

export function libraryBrandLogo(workspace, assets) {
  if (publicationLogos(workspace.brand).length) return;
  const words = (value) => String(value || "").toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) || [];
  const name = words(workspace.brand?.name || workspace.name);
  const candidates = assets.filter((asset) => asset.kind === "image" && asset.downloadable && ["ready", "failed"].includes(asset.status)
    && !["archive", "replace"].includes(asset.recommendation) && /\b(?:logo|wordmark)\b/i.test(String(asset.name).replace(/[_-]/g, " "))
    && !/\b(?:favicon|reference|partner|client|moodboard|competitor)\b/i.test(String(asset.name).replace(/[_-]/g, " ")));
  const logo = candidates.find((asset) => name.length && name.every((word) => words(asset.name).includes(word)))
    || candidates.find((asset) => /^(?:primary|brand|main)[_\s-]+(?:logo|wordmark)\b/i.test(asset.name))
    || candidates.find((asset) => /^(?:logo|wordmark)(?:[._-](?:dark|light|white|black|primary))?\.[a-z0-9]+$/i.test(asset.name));
  return logo && { id: logo.id, name: logo.name, source: "library", observation: "" };
}
