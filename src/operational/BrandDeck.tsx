import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, Download, Maximize2, X } from "lucide-react";
import type { BrandReference, BrandSystem } from "./brand-builder-types";
import type { ProductWorkspace } from "./types";
import type { BrandArtwork, GeneratedArtwork } from "./brand-artwork";
import { Study, guidePalette, useSpecimenFonts } from "./BrandVisualGuide";
import { paletteLabels, readableInk, typeSpecimen } from "./brand-publication";
import { publicationLogos } from "./brand-publication-logo.mjs";
import { STORYBOARD_INDEX } from "./brand-study-artwork.mjs";
import sectionList from "./brand-builder-sections.json";
import "./brand-deck.css";

const chapterTitles: Record<string, string> = { Foundation: "Foundation", Identity: "Identity and voice", Strategy: "Audience and market", Practice: "Putting it to work" };

// Long copy is set smaller so a slide never overflows.
const fit = (text: string) => text.length > 620 ? "xs" : text.length > 380 ? "s" : text.length > 180 ? "m" : "l";
const sentences = (text: string) => text.split(/(?<=[.!?])\s+/).filter(Boolean);

// A picture shown whole, over a soft blurred copy of itself that fills the panel.
function Picture({ src, alt }: { src: string; alt?: string }) {
  return <div className="deck-picture"><img className="deck-picture-glow" src={src} alt="" aria-hidden="true" /><img src={src} alt={alt || ""} referrerPolicy="no-referrer" /></div>;
}

/**
 * The brand as a 16:9 presentation: Brand Bible first, then the visual guidelines.
 * Present it full screen, or save it as a PDF with one slide per page.
 */
export default function BrandDeck({ system, workspace, belief, version, artwork, urlFor, generated, answers = [], onClose, notify }: {
  system: BrandSystem; workspace: ProductWorkspace; belief?: string; version: number; artwork?: BrandArtwork;
  urlFor: (reference: BrandReference) => string | undefined; generated: GeneratedArtwork[];
  answers?: { question: string; answer: string }[]; onClose: () => void; notify: (text: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const slidesBox = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(0);
  const fonts = useSpecimenFonts(system, workspace.brand);
  const design = system.design;
  const { palette, paper, ink, accent } = guidePalette(system, workspace.brand);
  const logos = publicationLogos(workspace.brand);
  const lightLogo = logos.find(({ usage }) => usage === "light") || logos[0];
  const darkLogo = logos.find(({ usage }) => usage === "dark");
  const references = artwork?.references || design?.references || [];
  const cover = artwork?.cover && urlFor(artwork.cover);
  const storyboard = generated.filter(({ index, job }) => index === STORYBOARD_INDEX && job.status === "complete" && job.assetUrl.startsWith("/api/media-asset?"))
    .sort((a, b) => b.job.updatedAt.localeCompare(a.job.updatedAt))[0]?.job.assetUrl;
  const studies = (design?.applications || []).map((application, index) => {
    const reference = artwork?.applicationImages[index] || references.find(({ id }) => id === application.referenceId);
    return { application, url: reference && urlFor(reference), name: reference?.name };
  });
  const example = studies.find(({ url }) => url) || studies[0];
  const columns = design?.composition.columns || 2;
  const edition = version ? `Version ${version}` : "Draft";
  const mark = (dark: boolean) => {
    const logo = dark ? darkLogo : lightLogo;
    return logo && (dark || logo.usage !== "dark") ? <img className="deck-mark" src={logo.url} alt={system.name} /> : <span className="deck-mark deck-mark--text">{system.name}</span>;
  };

  const slides: { tone?: "dark" | "accent"; kind: string; body: ReactNode }[] = [];
  const add = (kind: string, body: ReactNode, tone?: "dark" | "accent") => slides.push({ kind, body, tone });
  const rules = (entries: [string, string | undefined][]) => <dl className="deck-rules">{entries.filter(([, value]) => value).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
  const divider = (number: string, title: string, line: string) => add("divider", <><span className="deck-number">{number}</span><h2>{title}</h2><p>{line}</p></>, "dark");

  add("cover", <>
    <div className="deck-cover-copy"><span className="deck-kicker">Brand book · {edition}</span><h1>{system.messaging?.primary || system.idea}</h1>{mark(false)}</div>
    {cover ? <Picture src={cover} alt="Brand cover artwork" /> : <div className="deck-initial" aria-hidden="true">{system.name.slice(0, 1)}</div>}
  </>);
  if (system.mission || belief) add("statement", <><span className="deck-kicker">Mission</span><p className={`deck-big deck-fit-${fit(system.mission || belief || "")}`}>{system.mission || belief}</p></>, "accent");
  if (system.manifesto) {
    const lines = sentences(system.manifesto);
    const half = Math.ceil(lines.length / 2);
    add("manifesto", <><span className="deck-kicker">Manifesto</span><div className={`deck-columns deck-fit-${fit(system.manifesto)}`}><p>{lines.slice(0, half).join(" ")}</p><p>{lines.slice(half).join(" ")}</p></div></>);
  }
  if (system.messaging?.audiences.length) add("cards", <><span className="deck-kicker">Message by audience</span>
    <div className="deck-cards">{system.messaging.audiences.slice(0, 4).map(({ audience, promise, proof }) => <article key={audience}><h3>{audience}</h3><p>{promise}</p>{proof && <small>{proof}</small>}</article>)}</div></>);
  Object.keys(chapterTitles).forEach((group, chapterIndex) => {
    const entries = sectionList.filter((item) => item.group === group).flatMap((item) => {
      const section = system.sections.find(({ id }) => id === item.id);
      return section?.text ? [{ title: item.title, ...section }] : [];
    });
    if (!entries.length) return;
    divider(String(chapterIndex + 1).padStart(2, "0"), chapterTitles[group], entries.map(({ title }) => title).join(" · "));
    for (const { title, text, example: sample, id } of entries) add("section", <>
      <div className="deck-section-title"><span className="deck-kicker">{chapterTitles[group]}</span><h2>{title}</h2></div>
      <div className={`deck-section-copy deck-fit-${fit(text + (sample || ""))}`}><p>{text}</p>{sample && sample !== text && <blockquote>{sample}</blockquote>}</div>
    </>, id === "idea" ? "accent" : undefined);
  });

  divider("05", "Visual guidelines", design?.style || "How the brand looks and moves");
  if (design?.rationale) add("statement", <><span className="deck-kicker">Visual direction</span><p className={`deck-big deck-fit-${fit(design.rationale)}`}>{design.rationale}</p></>);
  if (logos.length) add("logos", <><span className="deck-kicker">Logo</span>
    <div className="deck-logos">{logos.slice(0, 4).map((logo) => <figure key={logo.id} className={logo.usage === "dark" ? "on-dark" : ""}><img src={logo.url} alt={logo.name} /><figcaption>{logo.name}</figcaption></figure>)}</div>
    {design && rules([["Clear space", design.logo.clearSpace], ["Minimum size", design.logo.minimumSize], ["Misuse", design.logo.misuse]])}</>);
  add("palette", <><span className="deck-kicker">Color</span><div className="deck-palette">{palette.map((entry) =>
    <div key={entry.role} style={{ background: entry.value, color: readableInk(ink, entry.value) }}><strong>{paletteLabels[entry.role]}</strong><code>{entry.value.toUpperCase()}</code>{entry.use && <small>{entry.use}</small>}</div>)}</div></>);
  if (design?.typography.length) add("type", <><span className="deck-kicker">Typography</span><div className="deck-type">{design.typography.slice(0, 3).map(({ role, family, weight, use }) =>
    <div key={role}><small>{role} · {family}</small><p style={{ fontFamily: fonts[role], fontWeight: weight }} className={`deck-type-${role.toLowerCase()}`}>{typeSpecimen(role, system)}</p><span>{use}</span></div>)}</div></>);
  if (design) add("rules", <><div className="deck-section-title"><span className="deck-kicker">Photography and imagery</span><h2>What our pictures show</h2></div>
    {rules([["Subject", design.photography.subject], ["Lighting", design.photography.lighting], ["Framing", design.photography.framing], ["Treatment", design.photography.treatment], ["Avoid", design.photography.avoid]])}</>);
  for (const reference of references.slice(0, 6)) {
    const url = urlFor(reference);
    if (url) add("image", <><Picture src={url} alt={reference.name} /><div className="deck-caption"><strong>{reference.name}</strong><span>{reference.observation}</span></div></>, "dark");
  }
  if (design && example) add("split", <><div className="deck-split-copy"><span className="deck-kicker">Layout</span><h2>{columns} columns, one shared grid</h2>
    {rules([["Grid", design.composition.grid], ["Hierarchy", design.composition.hierarchy], ["Spacing", design.composition.spacing]])}</div>
    <div className="deck-study"><Study layout={example.application.layout} dark={false} logo={lightLogo} name={system.name} headline={example.application.headline} copy={example.application.copy} image={example.url} alt={example.name} grid={columns} /></div></>);
  if (design) add("split", <><div className="deck-split-copy"><span className="deck-kicker">Motion</span><h2>How the brand moves</h2>
    {rules([["Transition", design.motion.transition], ["Timing", design.motion.timing], ["Avoid", design.motion.avoid]])}</div>
    {storyboard ? <Picture src={storyboard} alt="Storyboard of the brand transition" /> : example && <div className="deck-study"><Study layout={example.application.layout} dark={false} logo={lightLogo} name={system.name} headline={example.application.headline} copy={example.application.copy} image={example.url} alt={example.name} /></div>}</>);
  for (const { application, url, name } of studies) add("split", <><div className="deck-split-copy"><span className="deck-kicker">Application · {application.format}{application.audience ? ` · for ${application.audience}` : ""}</span><h2>{application.headline}</h2><p>{application.copy}</p>
    {rules([["Rule", application.rule]])}</div>{url ? <Picture src={url} alt={name} /> : <div className="deck-initial" aria-hidden="true">{system.name.slice(0, 1)}</div>}</>);
  if (system.checks.length) add("checks", <><span className="deck-kicker">Before it goes out</span><ol className={`deck-checks deck-fit-${system.checks.length > 5 ? "s" : "m"}`}>{system.checks.map((check) => {
    const answer = answers.find(({ question }) => question === check)?.answer;
    return <li key={check}>{check}{answer && <small>{answer}</small>}</li>;
  })}</ol></>);
  add("end", <>{mark(true)}<p>{system.idea}</p></>, "dark");

  const last = slides.length - 1;
  const go = (index: number) => setCurrent(Math.max(0, Math.min(last, index)));
  useEffect(() => { dialog.current?.showModal(); }, []);

  async function download() {
    if (!slidesBox.current) return;
    const { printPublication } = await import("./brand-print");
    notify("In the print window, choose “Save as PDF”. Each slide becomes one page.");
    await printPublication(slidesBox.current, "1280px 720px", `${system.name} - Brand Deck - ${edition}`, "deck-print");
  }

  const appearance = {
    "--byb-paper": paper, "--byb-ink": ink, "--byb-accent": accent, "--guide-primary": palette.find(({ role }) => role === "primary")?.value || accent,
    "--deck-on-accent": readableInk(ink, accent),
    "--deck-display": fonts.Display || "Inter, Arial, sans-serif", "--deck-body": fonts.Body || "Inter, Arial, sans-serif",
    "--guide-display": fonts.Display || "Inter, Arial, sans-serif", "--guide-body": fonts.Body || "Inter, Arial, sans-serif",
    "--guide-columns": columns, "--guide-copy-columns": Math.min(columns - 1, Math.ceil(columns * .57)), "--guide-photo-columns": columns - Math.min(columns - 1, Math.ceil(columns * .57)),
    "--guide-gutter": `${design?.composition.gutter || 12}px`, "--guide-margin": `${design?.composition.margin || 18}px`,
    "--guide-display-size": "30px", "--guide-display-weight": 650, "--guide-display-leading": 1.1, "--guide-body-size": "14px", "--guide-body-weight": 400, "--guide-body-leading": 1.45,
  } as CSSProperties;

  return <dialog ref={dialog} className="deck" aria-label={`${system.name} brand deck`} onClose={onClose} onKeyDown={(event) => {
    if (["ArrowRight", "PageDown", " "].includes(event.key)) { event.preventDefault(); go(current + 1); }
    else if (["ArrowLeft", "PageUp"].includes(event.key)) { event.preventDefault(); go(current - 1); }
    else if (event.key === "Home") go(0); else if (event.key === "End") go(last);
  }}>
    <header className="deck-bar">
      <strong>{system.name} · Brand deck</strong>
      <span aria-live="polite">{current + 1} / {slides.length}</span>
      <div><button type="button" onClick={() => void download()}><Download size={15} /> Download PDF</button>
        <button type="button" aria-label="Full screen" onClick={() => void (document.fullscreenElement ? document.exitFullscreen() : dialog.current?.requestFullscreen?.())}><Maximize2 size={15} /></button>
        <button type="button" aria-label="Close deck" onClick={() => dialog.current?.close()}><X size={16} /></button></div>
    </header>
    <div className="deck-stage">
      <button type="button" className="deck-arrow" aria-label="Previous slide" disabled={current === 0} onClick={() => go(current - 1)}><ChevronLeft size={22} /></button>
      <div className="deck-frame"><div className="deck-slides" ref={slidesBox} style={appearance}>
        {slides.map(({ kind, body, tone }, index) => <section key={index} className={`deck-slide deck-slide--${kind}${tone ? ` deck-slide--${tone}` : ""}`} hidden={index !== current} aria-label={`Slide ${index + 1} of ${slides.length}`}>
          <div className="deck-slide-body">{body}</div>
          {kind !== "cover" && kind !== "end" && <footer><span>{system.name}</span><span>{index + 1}</span></footer>}
        </section>)}
      </div></div>
      <button type="button" className="deck-arrow" aria-label="Next slide" disabled={current === last} onClick={() => go(current + 1)}><ChevronRight size={22} /></button>
    </div>
    <div className="deck-progress" aria-hidden="true"><span style={{ width: `${((current + 1) / slides.length) * 100}%` }} /></div>
  </dialog>;
}
