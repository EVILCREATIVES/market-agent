const words = (value) => new Set((value || "").toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) || []);
const filler = new Set(["brand", "design", "layout", "artwork", "image", "visual", "style", "with", "from", "your", "this", "that", "study"]);

export function brandStudyFormat(study) {
  if (study.artworkKind) return study.artworkKind === "vector" ? "svg" : "png";
  return /\b(?:icon set|pictograms?|diagram|graphic motif|vector|pattern library)\b/i.test(study.format) ? "svg" : "png";
}

export function selectStudyReferences(system, candidates) {
  const saved = system.design?.references || [];
  const catalog = candidates && new Map(candidates.map((entry) => [entry.id, entry]));
  const known = new Map(saved.filter(({ id }) => !catalog || catalog.has(id)).map((entry) => [entry.id, entry]));
  const used = new Set();
  return (system.design?.applications || []).map((study) => {
    const vector = brandStudyFormat(study) === "svg";
    const eligible = (entry) => !vector || entry?.mimeType === "image/svg+xml" || /\.svg$/i.test(entry?.name || "");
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
