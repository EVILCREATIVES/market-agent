const words = (value) => new Set((value || "").toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) || []);
const filler = new Set(["brand", "design", "layout", "artwork", "image", "visual", "style", "with", "from", "your", "this", "that", "study"]);

export const PHOTOGRAPHY_INDEX = -1;
// A generated four-frame storyboard of the brand transition, shown under Layout and motion.
export const STORYBOARD_INDEX = -5;
// Every picture is made twice, as a realistic image and as an illustration, and the owner picks one.
// The illustrated version of a slot has its own index: studies 0, 1, 2 become 100, 101, 102.
export const PHOTOGRAPHY_ILLUSTRATION_INDEX = -6;
export const illustrationIndex = (index) => index === PHOTOGRAPHY_INDEX ? PHOTOGRAPHY_ILLUSTRATION_INDEX : index + 100;
export const artworkSlot = (index) => index === PHOTOGRAPHY_ILLUSTRATION_INDEX ? { base: PHOTOGRAPHY_INDEX, style: "illustration" }
  : index >= 100 ? { base: index - 100, style: "illustration" } : { base: index, style: "photo" };
export const LOGO_CONCEPTS = [
  { index: -2, name: "Wordmark", direction: "Create a distinctive lettering treatment of the exact brand name. Use editable vector outlines for the letters." },
  { index: -3, name: "Lettermark", direction: "Build a compact mark from the meaningful initial or initials of the exact brand name. Draw the letters as vector outlines." },
  { index: -4, name: "Symbol", direction: "Develop a memorable, standalone symbol based on a concrete image or gesture in the brand idea. Keep the silhouette recognizable at small sizes." },
];

export function brandStudyFormat(study) {
  if (study.artworkKind) return study.artworkKind === "vector" ? "svg" : "png";
  return /\b(?:icon set|pictograms?|diagram|graphic motif|vector|pattern library)\b/i.test(study.format) ? "svg" : "png";
}

export function selectPhotographyReference(system, candidates = []) {
  const photoStudy = (system.design?.applications || []).findIndex(({ artworkKind }) => artworkKind === "photo");
  const assigned = selectStudyReferences(system, candidates);
  if (photoStudy >= 0 && assigned[photoStudy]) return assigned[photoStudy];
  const refs = system.design?.references || [];
  const match = candidates.find((item) => !isVector(item) &&
    /\b(?:photo(?:graph|graphy)?|portrait|camera|photographic|snapshot|headshot|shot|lighting)\b/i.test([item.name, item.role, ...(item.tags || [])].join(" ")));
  return match && (refs.find(({ id }) => id === match.id) || { id: match.id, name: match.name, source: match.source, observation: match.role });
}

function isVector(entry) {
  return String(entry?.mimeType || "").toLowerCase().startsWith("image/svg+xml") || /\.svg$/i.test(entry?.name || "");
}

export function selectStudyReferences(system, candidates) {
  const saved = system.design?.references || [];
  const catalog = candidates && new Map(candidates.map((entry) => [entry.id, entry]));
  const known = new Map(saved.filter(({ id }) => !catalog || catalog.has(id)).map((entry) => [entry.id, entry]));
  const used = new Set();
  return (system.design?.applications || []).map((study) => {
    // "none": the owner chose the generated picture over any library image for this piece.
    if (study.referenceId === "none") return undefined;
    const vector = brandStudyFormat(study) === "svg";
    const eligible = (entry) => vector ? isVector(entry) : study.artworkKind !== "photo" || !isVector(entry);
    const explicit = known.get(study.referenceId);
    if (explicit && eligible(catalog?.get(explicit.id) || explicit)) {
      used.add(explicit.id);
      return explicit;
    }
    const query = words([study.format, study.headline, study.copy, system.design.photography?.subject].join(" "));
    const ranked = (candidates || []).filter(eligible).map((candidate) => {
      const match = [...words([candidate.name, candidate.role, ...(candidate.tags || [])].join(" "))].filter((word) => !filler.has(word) && query.has(word)).length;
      return { candidate, fit: match };
    }).filter(({ fit }) => fit > 0)
      .sort((a, b) => Number(used.has(a.candidate.id)) - Number(used.has(b.candidate.id))
        || Number(b.candidate.source === "library") - Number(a.candidate.source === "library") || b.fit - a.fit);
    const found = ranked[0]?.candidate;
    if (!found) return undefined;
    used.add(found.id);
    return known.get(found.id) || { id: found.id, name: found.name, source: found.source, observation: found.role };
  });
}
