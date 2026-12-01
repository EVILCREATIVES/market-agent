import { useEffect, useState, type CSSProperties } from "react";
import { ArrowUpRight, Download, RotateCcw } from "lucide-react";
import { apiFetch } from "../auth";
import type { BrandReference, BrandSystem, PaletteRole } from "./brand-builder-types";
import type { ProductWorkspace } from "./types";
import { colorDirection, contrastRatio, figmaReferences, paletteLabels, proposedSpec, publicationPalette } from "./brand-publication";
import type { ArtworkFormat, BrandArtwork, GeneratedArtwork } from "./brand-artwork";
import { publicationLogos } from "./brand-publication-logo.mjs";
import { LOGO_CONCEPTS, PHOTOGRAPHY_INDEX } from "./brand-study-artwork.mjs";

const paletteRoles: Record<PaletteRole, { label: string; key: keyof ProductWorkspace["brand"] }> = {
  primary: { label: "Primary", key: "primaryColor" },
  secondary: { label: "Secondary", key: "secondaryColor" },
  accent: { label: "Accent", key: "accentColor" },
  paper: { label: "Light neutral", key: "neutralLightColor" },
  ink: { label: "Dark neutral", key: "neutralDarkColor" },
};
const logoUse = { primary: "Primary mark", email: "Email", light: "Light backgrounds", dark: "Dark backgrounds", icon: "Icon", other: "Additional mark" };
const paletteStatus = { confirmed: "Confirmed", saved: "Source material", proposed: "Proposed" };
const artworkExtensions: Record<string, string> = { "image/jpeg": "jpg", "image/webp": "webp", "image/png": "png", "image/svg+xml": "svg" };

export function useSpecimenFonts(system: BrandSystem, brand: ProductWorkspace["brand"]) {
  const [families, setFamilies] = useState<Record<string, string>>({});
  const typography = system.design?.typography;
  useEffect(() => {
    setFamilies({});
    if (typeof FontFace === "undefined") return;
    let active = true;
    const loaded: FontFace[] = [];
    const styles: HTMLLinkElement[] = [];
    for (const [index, rule] of (typography || []).entries()) {
      const source = brand.fontSources?.find((font) => {
        const [min, max = min] = (font.weight || "400").split(/\s+/).map(Number);
        return font.family.toLowerCase() === rule.family.toLowerCase() && /^https:\/\//i.test(font.url)
          && (!font.style || font.style === "normal") && rule.weight >= min && rule.weight <= max;
      });
      const safeFamily = rule.family.replace(/["\\\n\r]/g, "");
      const alias = `MarketAgentGuide-${index}-${rule.weight}-${safeFamily}`;
      if (source) {
        const safeUrl = source.url.replace(/["\\\n\r]/g, "");
        try {
          const font = new FontFace(alias, `url("${safeUrl}")`, { weight: source.weight || "400", style: source.style || "normal" });
          void font.load().then((face) => {
            if (!active) return;
            loaded.push(face);
            document.fonts.add(face);
            setFamilies((current) => ({ ...current, [rule.role]: `"${alias}"` }));
          }).catch(() => undefined);
        } catch { /* Keep the system face when a saved font cannot load. */ }
      } else if (/^[\p{L}\p{N} -]{1,100}$/u.test(safeFamily)) {
        const sheet = document.createElement("link");
        sheet.rel = "stylesheet";
        sheet.href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(safeFamily)}:wght@${rule.weight}&display=swap`;
        sheet.onload = () => void document.fonts.load(`${rule.weight} 24px "${safeFamily}"`).then((faces) => {
          if (active && faces.length) setFamilies((current) => ({ ...current, [rule.role]: `"${safeFamily}"` }));
        }).catch(() => undefined);
        document.head.appendChild(sheet);
        styles.push(sheet);
      }
    }
    return () => {
      active = false;
      for (const font of loaded) document.fonts.delete(font);
      for (const sheet of styles) sheet.remove();
    };
  }, [typography, brand.fontSources]);
  return families;
}

function Rules({ entries }: { entries: [string, string][] }) {
  return <dl className="byb-spec-rules">{entries.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}

function DeckPreviews({ projectId, sources }: Pick<ProductWorkspace, "sources"> & { projectId: string }) {
  const [previews, setPreviews] = useState<{ label: string; url: string; image: string }[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    const urls: string[] = [];
    setPreviews([]);
    void Promise.all(figmaReferences(sources).map(async ({ id, label, url }) => {
      try {
        const path = `/api/brand-builder?projectId=${encodeURIComponent(projectId)}&mode=pdf-image&asset=${encodeURIComponent(id)}`;
        const response = await apiFetch(path, { signal: controller.signal });
        if (!response.ok) return;
        const blob = await response.blob();
        if (controller.signal.aborted || !blob.type.startsWith("image/")) return;
        const image = URL.createObjectURL(blob);
        urls.push(image);
        return { label, url, image };
      } catch { return; }
    })).then((found) => { if (!controller.signal.aborted) setPreviews(found.filter((item) => item !== undefined)); });
    return () => { controller.abort(); urls.forEach((url) => URL.revokeObjectURL(url)); };
  }, [projectId, sources]);
  return previews.length > 0 ? <section className="byb-guide-card"><h3>Figma references</h3><div className="byb-reference-grid">
    {previews.map(({ label, image, url }) => <figure key={url}><img src={image} alt={label} loading="lazy" />
      <figcaption><a href={url} target="_blank" rel="noreferrer">{label} <ArrowUpRight size={13} /></a></figcaption></figure>)}
  </div></section> : null;
}

export default function BrandVisualGuide({ system, workspace, onBrand, artwork, urlFor, generated, generating, artworkStatus, onGenerate, onAdoptLogo }: {
  system: BrandSystem; workspace: ProductWorkspace; onBrand: () => void; artwork?: BrandArtwork;
  urlFor: (reference: BrandReference) => string | undefined; generated: GeneratedArtwork[]; generating: boolean;
  artworkStatus: string;
  onGenerate: (index: number, format: ArtworkFormat) => Promise<void>;
  onAdoptLogo: (index: number, jobId: string) => Promise<void>;
}) {
  const { brand } = workspace;
  const design = system.design;
  const references = artwork?.references || design?.references || [];
  const fontFamilies = useSpecimenFonts(system, brand);
  const savedLogos = publicationLogos(brand);
  const libraryLogoUrl = artwork?.logo && urlFor(artwork.logo);
  const logos = savedLogos.length || !artwork?.logo || !libraryLogoUrl ? savedLogos : [
    { id: artwork.logo.id, name: artwork.logo.name, url: libraryLogoUrl, usage: "primary" as const },
  ];
  const mainLogo = logos[0];
  const lightLogo = logos.find((logo) => logo.usage === "light") || mainLogo;
  const darkLogo = logos.find((logo) => logo.usage === "dark");
  const photoJob = generated.find(({ index }) => index === PHOTOGRAPHY_INDEX)?.job;
  const savedPalette = (Object.entries(paletteRoles) as [PaletteRole, typeof paletteRoles[PaletteRole]][])
    .flatMap(([role, { key }]) => {
      const value = brand[key];
      return typeof value === "string" && /^#[\da-f]{6}$/i.test(value) ? [{ role, value, origin: "saved" as const, use: "" }] : [];
    });
  const { palette, paper, ink, accent } = publicationPalette(system, savedPalette);
  const colors = Object.fromEntries(palette.map(({ role, value }) => [role, value]));
  const display = design?.typography.find(({ role }) => role === "Display");
  const body = design?.typography.find(({ role }) => role === "Body");
  const columns = design?.composition.columns || 2;
  const titleColumns = Math.min(columns - 1, Math.ceil(columns * .57));
  const appearance = {
    "--byb-paper": paper, "--byb-ink": ink, "--byb-accent": accent,
    "--guide-primary": colors.primary || accent,
    "--guide-display": fontFamilies.Display || "var(--byb-display-font)",
    "--guide-body": fontFamilies.Body || "var(--byb-display-font)",
    "--guide-display-size": `${display?.size || 32}px`, "--guide-display-weight": display?.weight || 650,
    "--guide-display-leading": display?.lineHeight || 1.1,
    "--guide-body-size": `${body?.size || 15}px`, "--guide-body-weight": body?.weight || 400, "--guide-body-leading": body?.lineHeight || 1.45,
    "--guide-columns": columns, "--guide-copy-columns": titleColumns, "--guide-photo-columns": columns - titleColumns,
    "--guide-gutter": `${design?.composition.gutter || 12}px`, "--guide-margin": `${design?.composition.margin || 18}px`,
  } as CSSProperties;
  return <div className={`byb-guidelines byb-type-${system.theme.typeStyle}`} style={appearance}>
    <header className="byb-guide-hero">
      <div><h2>{design?.style || "Visual guidelines"}</h2><p>{design?.rationale || system.theme.direction}</p></div>
      {lightLogo && <img className="byb-guide-logo" src={lightLogo.url} alt={lightLogo.name} />}
    </header>
    {artworkStatus && <p className="byb-alert" role="status">{artworkStatus}</p>}
    {design && <nav className="byb-guide-index" aria-label="Visual guideline sections">
      <a href="#byb-guide-logo">Logo</a><a href="#byb-guide-palette">Color</a><a href="#byb-guide-type">Type</a>
      <a href="#byb-guide-photo">Photography</a><a href="#byb-guide-layout">Layout & motion</a><a href="#byb-guide-applications">Applications</a>
    </nav>}
    <section className="byb-guide-card" id="byb-guide-logo"><h3>Logo and variants</h3>
      {logos.length ? <div className="byb-logo-grid">{logos.map((logo) => <figure key={logo.id}>
        <div className={logo.usage === "dark" ? "on-dark" : ""}><img className={logo.usage === "primary" ? "byb-clear-space" : undefined} src={logo.url} alt={logoUse[logo.usage]} /></div>
        <figcaption><strong>{logoUse[logo.usage]}</strong>{logo.usage === "primary" && <span>Clear space illustration</span>}</figcaption>
      </figure>)}</div> : artwork?.logo ? <p>{artwork.logo.name} · Preview unavailable</p> : <>
        <h4>Logo concepts</h4>
        <p>Choose a primary logo or download a concept to refine as an SVG.</p>
        <div className="byb-logo-grid">{LOGO_CONCEPTS.map((concept) => {
          const job = generated.find(({ index }) => index === concept.index)?.job;
          const url = job?.status === "complete" && job.assetUrl.startsWith("/api/media-asset?") ? job.assetUrl : "";
          return <figure key={concept.index}>
            {url && <div><img src={url} alt={concept.name + " logo concept"} /></div>}
            <figcaption>
              <strong>{concept.name}</strong>
              {url && job ? <div className="byb-study-tools">
                <button type="button" className="byb-outline" disabled={generating} onClick={() => void onAdoptLogo(concept.index, job.id)}>Use as primary logo</button>
                <a className="byb-textlink" href={url} download={concept.name + ".svg"}><Download size={13} /> Download SVG</a>
              </div> : job?.status === "failed" ? <>
                <p>{job.error || "This concept could not be generated."}</p>
                <button type="button" className="byb-outline" disabled={generating} onClick={() => void onGenerate(concept.index, "svg")}>
                  <RotateCcw size={13} /> Retry
                </button>
              </> : <small>{job?.status === "approved" || job?.status === "running" ? "Generating SVG…" : "Preview pending"}</small>}
            </figcaption>
          </figure>;
        })}</div>
      </>}
      {design ? <Rules entries={[["Clear space", design.logo.clearSpace], [proposedSpec.test(design.logo.minimumSize) ? "Minimum size to test" : "Minimum size", design.logo.minimumSize], ["Placement", design.logo.placement], ["Backgrounds", design.logo.background], ["Misuse", design.logo.misuse]]} /> : <p>{system.guidelines.logo}</p>}
      <button className="byb-textlink" onClick={onBrand}>Open project Brand <ArrowUpRight size={14} /></button>
    </section>
    <section className="byb-guide-card" id="byb-guide-palette"><h3>Color</h3>
      <div className="byb-palette">{palette.map((entry) => <figure key={entry.role}>
        <div style={{ backgroundColor: entry.value }} /><figcaption><strong>{paletteLabels[entry.role]}</strong><code>{entry.value.toUpperCase()}</code><small>{paletteStatus[entry.origin]}</small>{entry.use && <p>{colorDirection(entry, paper, ink)}</p>}</figcaption>
      </figure>)}</div>
      {!design && <p>{system.guidelines.palette}</p>}
      <details className="byb-contrast"><summary>Text contrast</summary><p>Use foreground and background pairs with a ratio of 4.5:1 or higher for ordinary text.</p>
        <dl>{palette.flatMap((entry, index) => palette.slice(index + 1).map((other) => {
          const ratio = contrastRatio(entry.value, other.value);
          return <div key={`${entry.role}-${other.role}`}><dt>{paletteLabels[entry.role]} / {paletteLabels[other.role]}</dt><dd>{ratio.toFixed(2)}:1 · {ratio >= 4.5 ? "Text" : "Decorative use"}</dd></div>;
        }))}</dl>
      </details>
      {colors.ink !== ink && <p>Specimen text uses {ink.toUpperCase()} for readability on {paper.toUpperCase()}.</p>}
    </section>
    <section className="byb-guide-card" id="byb-guide-type"><h3>Typography</h3>
      {design ? <div className="byb-type-scale">{design.typography.map(({ role, family, origin, size, weight, lineHeight, use }) =>
        <figure key={role}><figcaption><strong>{role} · {family}</strong><span>{origin === "proposed" ? "Proposed typeface" : "Source typeface"}{size && weight && lineHeight ? ` · Sample settings ${size} px / ${weight} / ${lineHeight}` : ""}</span><p>{use}</p></figcaption>
          {fontFamilies[role] ? <p className="byb-type-sample" style={{ fontFamily: fontFamilies[role], fontSize: size, fontWeight: weight, lineHeight }}>{role === "Display" ? system.idea : system.name}</p>
            : <small>Exact font preview unavailable</small>}</figure>)}</div> : <p>{system.guidelines.type}</p>}
    </section>
    <section className="byb-guide-card" id="byb-guide-photo"><h3>Photography and imagery</h3>
      {design ? <>
        <Rules entries={[["Subject", design.photography.subject], ["Lighting", design.photography.lighting], ["Framing", design.photography.framing], ["Treatment", design.photography.treatment], ["Avoid", design.photography.avoid]]} />
      </> : <p>{system.guidelines.imagery}</p>}
      {photoJob && ["approved", "running"].includes(photoJob.status) && <p role="status">Generating a photography example…</p>}
      {photoJob?.status === "failed" && <div className="byb-study-tools">
        <p role="status">{photoJob.error || "The photography example could not be generated."}</p>
        <button type="button" className="byb-outline" disabled={generating} onClick={() => void onGenerate(PHOTOGRAPHY_INDEX, "png")}>
          <RotateCcw size={13} /> Retry photography example
        </button>
      </div>}
      {references.length ? <div className="byb-reference-grid">{references.map((reference) => {
          const url = urlFor(reference);
          return <figure key={reference.id} id={`byb-reference-${reference.id}`}>
            {url && <img src={url} alt={reference.name} loading="lazy" referrerPolicy="no-referrer" />}
            <figcaption><strong>{reference.name}</strong><p>{reference.observation}</p></figcaption>
          </figure>;
        })}</div> : null}
    </section>
    <DeckPreviews projectId={workspace.id} sources={workspace.sources} />
    {design && <>
      <section className="byb-guide-card" id="byb-guide-layout"><h3>Layout and motion</h3>
        <figure className="byb-grid-figure"><div className="byb-grid-specimen" aria-hidden="true">{Array.from({ length: columns }, (_, i) => <span key={i} />)}</div>
          <figcaption>{columns}-column layout study · prototype geometry</figcaption></figure>
        <Rules entries={[[proposedSpec.test(design.composition.grid) ? "Layout settings to test" : "Grid", design.composition.grid], ["Spacing", design.composition.spacing], ["Hierarchy", design.composition.hierarchy], ["Graphic elements", design.composition.graphics], [proposedSpec.test(design.motion.timing) ? "Motion timing to test" : "Motion timing", design.motion.timing], ["Transitions", design.motion.transition], ["Motion to avoid", design.motion.avoid]]} />
      </section>
      <section className="byb-guide-card" id="byb-guide-applications"><h3>Application studies</h3>
        <div className="byb-application-grid">{design.applications.map((application, index) => {
          const reference = artwork?.applicationImages[index] || references.find(({ id }) => id === application.referenceId);
          const url = reference && urlFor(reference);
          const dark = application.layout === "poster" && Boolean(darkLogo);
          const logo = dark ? darkLogo : lightLogo;
          return <figure key={application.format}>
            <div className={`byb-guide-study byb-guide-study--${application.layout}${dark ? " byb-guide-study--dark" : ""}`}>
              <div className="byb-guide-study-mark">{logo ? <img src={logo.url} alt={logo.name} /> : <span>{system.name}</span>}</div>
              <div className="byb-guide-study-copy"><strong>{application.headline}</strong><p>{application.copy}</p></div>
              {url ? <img className="byb-guide-study-photo" src={url} alt={reference?.name} loading="lazy" referrerPolicy="no-referrer" />
                : <div className="byb-guide-study-photo byb-guide-study-art" aria-hidden="true"><span /><span /></div>}
            </div>
            <figcaption><strong>{application.format}</strong>{!url && !reference && <small>Placeholder artwork</small>}
              <p>{application.rule}</p>{reference && <a href={`#byb-reference-${reference.id}`}>{reference.source === "generated" ? "Generated artwork" : "View the image reference"}</a>}
              {generated.some((item) => item.index === index) && <div className="byb-study-tools">{generated.filter((item) => item.index === index).map(({ format, job }) => {
                const label = format === "svg" ? "SVG" : "image";
                if (job.status === "complete" && job.assetUrl) return <a key={format} className="byb-outline" href={job.assetUrl} download={`${application.format}.${artworkExtensions[job.mimeType] || format}`}><Download size={13} /> Download {label}</a>;
                if (["approved", "running"].includes(job.status)) return <small key={format} role="status">Generating {label}…</small>;
                return job.status === "failed" && !reference ? <button type="button" key={format} className="byb-outline" disabled={generating} onClick={() => void onGenerate(index, format)}>
                  <RotateCcw size={13} /> Retry {label}
                </button> : null;
              })}</div>}
              {generated.filter((item) => item.index === index && item.job.status === "failed").map(({ format, job }) => <p key={format} role="status">{job.error || "Artwork generation failed. Try again."}</p>)}
            </figcaption>
          </figure>;
        })}</div>
      </section>
    </>}
    <section className="byb-guide-card"><h3>Before it goes out</h3><ul>{system.checks.map((check) => <li key={check}>{check}</li>)}</ul></section>
  </div>;
}
