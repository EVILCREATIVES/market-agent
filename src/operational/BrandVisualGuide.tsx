import { useEffect, useState, type CSSProperties } from "react";
import { ArrowUpRight } from "lucide-react";
import { apiFetch } from "../auth";
import type { BrandReference, BrandSystem, PaletteRole } from "./brand-builder-types";
import type { ProductWorkspace } from "./types";

const paletteRoles: Record<PaletteRole, { label: string; key: keyof ProductWorkspace["brand"] }> = {
  primary: { label: "Primary", key: "primaryColor" },
  secondary: { label: "Secondary", key: "secondaryColor" },
  accent: { label: "Accent", key: "accentColor" },
  paper: { label: "Light neutral", key: "neutralLightColor" },
  ink: { label: "Dark neutral", key: "neutralDarkColor" },
};
const logoUse = { primary: "Primary mark", email: "Email", light: "Light backgrounds", dark: "Dark backgrounds", icon: "Icon", other: "Additional mark" };
const paletteStatus = { confirmed: "Confirmed in Brand", saved: "Saved in Brand", proposed: "Proposed" };

function useReferenceUrls(references: BrandReference[] | undefined, workspace: ProductWorkspace) {
  const [libraryUrls, setLibraryUrls] = useState<Record<string, string>>({});
  useEffect(() => {
    const controller = new AbortController();
    setLibraryUrls({});
    for (const reference of references || []) {
      if (reference.source !== "library") continue;
      void apiFetch(`/api/project-asset?id=${encodeURIComponent(reference.id)}&mode=preview-url`, { signal: controller.signal })
        .then(async (response) => {
          if (!response.ok) return;
          const { url } = await response.json();
          if (!controller.signal.aborted && /^https?:\/\//i.test(url)) setLibraryUrls((current) => ({ ...current, [reference.id]: url }));
        }).catch(() => undefined);
    }
    return () => controller.abort();
  }, [references, workspace.id]);
  return (reference: BrandReference) => reference.source === "library" ? libraryUrls[reference.id]
    : workspace.sourceMedia.find(({ id, url }) => id === reference.id && /^https:\/\//i.test(url))?.url;
}

function useSpecimenFonts(system: BrandSystem, brand: ProductWorkspace["brand"]) {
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
      const alias = `MarketAgentGuide-${index}`;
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

export default function BrandVisualGuide({ system, workspace, approved, onBrand }: { system: BrandSystem; workspace: ProductWorkspace; approved: boolean; onBrand: () => void }) {
  const { brand } = workspace;
  const design = system.design;
  const references = design?.references || [];
  const urlFor = useReferenceUrls(design?.references, workspace);
  const fontFamilies = useSpecimenFonts(system, brand);
  const logos = brand.logoVariants.length ? brand.logoVariants : brand.logoDataUrl
    ? [{ id: "legacy", url: brand.logoDataUrl, name: brand.logoName || system.name, usage: "primary" as const }] : [];
  const mainLogo = logos.find((logo) => logo.usage === "primary");
  const lightLogo = logos.find((logo) => logo.usage === "light") || mainLogo;
  const darkLogo = logos.find((logo) => logo.usage === "dark");
  const palette = design?.palette || (Object.entries(paletteRoles) as [PaletteRole, typeof paletteRoles[PaletteRole]][])
    .flatMap(([role, { key }]) => {
      const value = brand[key];
      return typeof value === "string" && /^#[\da-f]{6}$/i.test(value) ? [{ role, value, origin: "saved" as const, use: "" }] : [];
    });
  const colors = Object.fromEntries(palette.map(({ role, value }) => [role, value]));
  const display = design?.typography.find(({ role }) => role === "Display");
  const body = design?.typography.find(({ role }) => role === "Body");
  const columns = design?.composition.columns || 2;
  const titleColumns = Math.min(columns - 1, Math.ceil(columns * .57));
  const appearance = {
    "--byb-paper": system.theme.paper, "--byb-ink": system.theme.ink, "--byb-accent": system.theme.accent,
    "--guide-primary": colors.primary || system.theme.accent,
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
    {design && <nav className="byb-guide-index" aria-label="Visual guideline sections">
      <a href="#byb-guide-logo">Logo</a><a href="#byb-guide-palette">Color</a><a href="#byb-guide-type">Type</a>
      <a href="#byb-guide-photo">Photography</a><a href="#byb-guide-layout">Layout & motion</a><a href="#byb-guide-applications">Applications</a>
    </nav>}
    <section className="byb-guide-card" id="byb-guide-logo"><h3>Logo and variants</h3>
      {logos.length ? <div className="byb-logo-grid">{logos.map((logo) => <figure key={logo.id}>
        <div className={logo.usage === "dark" ? "on-dark" : ""}><img src={logo.url} alt={logo.name} /></div>
        <figcaption><strong>{logoUse[logo.usage]}</strong><span>{logo.name}</span></figcaption>
      </figure>)}</div> : <p>Add the logo in Brand to see it applied here.</p>}
      {design ? <Rules entries={[["Clear space", design.logo.clearSpace], ["Minimum size", design.logo.minimumSize], ["Placement", design.logo.placement], ["Backgrounds", design.logo.background], ["Misuse", design.logo.misuse]]} /> : <p>{system.guidelines.logo}</p>}
      <button className="byb-textlink" onClick={onBrand}>Open project Brand <ArrowUpRight size={14} /></button>
    </section>
    <section className="byb-guide-card" id="byb-guide-palette"><h3>Color</h3>
      <div className="byb-palette">{palette.map(({ role, value, use, origin }) => <figure key={role}>
        <div style={{ backgroundColor: value }} /><figcaption><strong>{paletteRoles[role].label}</strong><code>{value.toUpperCase()}</code><small>{approved && origin === "proposed" ? "Approved with this guide" : paletteStatus[origin]}</small>{use && <p>{use}</p>}</figcaption>
      </figure>)}</div>
      {!design && <p>{system.guidelines.palette}</p>}
      {design && colors.ink && colors.ink !== system.theme.ink && <p>The specimens use {system.theme.ink.toUpperCase()} text for contrast on {system.theme.paper.toUpperCase()}.</p>}
    </section>
    <section className="byb-guide-card" id="byb-guide-type"><h3>Typography</h3>
      {design ? <div className="byb-type-scale">{design.typography.map(({ role, family, origin, size, weight, lineHeight, use }) =>
        <figure key={role}><figcaption><strong>{role} · {family}</strong><span>{size} px · {weight} weight · {lineHeight} line height{origin === "proposed" && " · Proposed"}</span><p>{use}</p></figcaption>
          {fontFamilies[role] ? <p className="byb-type-sample" style={{ fontFamily: fontFamilies[role], fontSize: size, fontWeight: weight, lineHeight }}>{role === "Display" ? system.idea : system.name}</p>
            : <small>Exact font preview unavailable</small>}</figure>)}</div> : <p>{system.guidelines.type}</p>}
    </section>
    <section className="byb-guide-card" id="byb-guide-photo"><h3>Photography and imagery</h3>
      {design ? <>
        <Rules entries={[["Subject", design.photography.subject], ["Lighting", design.photography.lighting], ["Framing", design.photography.framing], ["Treatment", design.photography.treatment], ["Avoid", design.photography.avoid]]} />
        {references.length ? <div className="byb-reference-grid">{references.map((reference) => {
          const url = urlFor(reference);
          return <figure key={reference.id} id={`byb-reference-${reference.id}`}>
            {url && <img src={url} alt={reference.name} loading="lazy" referrerPolicy="no-referrer" />}
            <figcaption><strong>{reference.name}</strong><p>{reference.observation}</p></figcaption>
          </figure>;
        })}</div> : <p>Use these rules as a shooting brief. Add a reference image to Brand or the Content Library to include it in the guide.</p>}
      </> : <p>{system.guidelines.imagery}</p>}
    </section>
    {design && <>
      <section className="byb-guide-card" id="byb-guide-layout"><h3>Layout and motion</h3>
        <Rules entries={[["Grid", `${columns} columns · ${design.composition.gutter} px gutter · ${design.composition.margin} px margin. ${design.composition.grid}`], ["Spacing", design.composition.spacing], ["Hierarchy", design.composition.hierarchy], ["Graphic elements", design.composition.graphics], ["Motion timing", design.motion.timing], ["Transitions", design.motion.transition], ["Motion to avoid", design.motion.avoid]]} />
      </section>
      <section className="byb-guide-card" id="byb-guide-applications"><h3>Application studies</h3>
        <div className="byb-application-grid">{design.applications.map((application) => {
          const reference = references.find(({ id }) => id === application.referenceId);
          const url = reference && urlFor(reference);
          const dark = application.layout === "poster" && Boolean(darkLogo);
          const logo = dark ? darkLogo : lightLogo;
          return <figure key={application.format}>
            <div className={`byb-guide-study byb-guide-study--${application.layout}${dark ? " byb-guide-study--dark" : ""}${url ? "" : " byb-guide-study--text"}`}>
              <div className="byb-guide-study-mark">{logo ? <img src={logo.url} alt={logo.name} /> : <span>{system.name}</span>}</div>
              <div className="byb-guide-study-copy"><strong>{application.headline}</strong><p>{application.copy}</p></div>
              {url && <img className="byb-guide-study-photo" src={url} alt={reference?.name} loading="lazy" referrerPolicy="no-referrer" />}
            </div>
            <figcaption><strong>{application.format}</strong><p>{application.rule}</p>{reference && <a href={`#byb-reference-${reference.id}`}>View the image reference</a>}</figcaption>
          </figure>;
        })}</div>
      </section>
    </>}
    <section className="byb-guide-card"><h3>Before it goes out</h3><ul>{system.checks.map((check) => <li key={check}>{check}</li>)}</ul></section>
  </div>;
}
