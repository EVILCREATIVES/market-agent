import { Children, useEffect, useRef, useState, type FormEvent, type CSSProperties, type ReactNode } from "react";
import { ArrowUpRight, ChevronLeft, ChevronRight, Download, Plus, RotateCcw, Trash2 } from "lucide-react";
import { Editable, type SaveEntry } from "./BrandEditable";
import { DownloadableMockup, Mockup, mockupFrameFor, mockupFrames, type MockupFrame } from "./BrandMockup";
import { suggestLogoVariants, useTrimmedLogos, type LogoSuggestion } from "./brand-logo-tools";
import { apiFetch } from "../auth";
import type { BrandReference, BrandSystem, PaletteRole } from "./brand-builder-types";
import type { ProductWorkspace } from "./types";
import { colorDirection, contrastRatio, figmaReferences, paletteLabels, proposedSpec, publicationPalette, typeSpecimen } from "./brand-publication";
import type { ArtworkChoices, ArtworkFormat, ArtworkOptions, BrandArtwork, GeneratedArtwork, MockupLayout } from "./brand-artwork";
import { publicationLogos } from "./brand-publication-logo.mjs";
import { LOGO_CONCEPTS, PHOTOGRAPHY_INDEX, STORYBOARD_INDEX, illustrationIndex, type ArtworkStyle } from "./brand-study-artwork.mjs";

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

// The brand's colours as published: the system's palette, with colours saved in Brand taking priority.
export function guidePalette(system: BrandSystem, brand: ProductWorkspace["brand"]) {
  const saved = (Object.entries(paletteRoles) as [PaletteRole, typeof paletteRoles[PaletteRole]][]).flatMap(([role, { key }]) => {
    const value = brand[key];
    return typeof value === "string" && /^#[\da-f]{6}$/i.test(value) ? [{ role, value, origin: "saved" as const, use: "" }] : [];
  });
  return publicationPalette(system, saved);
}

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

// Opens every section: what it is, why it exists, and how to use it.
function About({ what, why, how }: { what: string; why: string; how: string }) {
  return <dl className="byb-about"><div><dt>What it is</dt><dd>{what}</dd></div><div><dt>Why it matters</dt><dd>{why}</dd></div><div><dt>How to use it</dt><dd>{how}</dd></div></dl>;
}

// Design requests run one at a time, so several mock-ups do not call the model at once.
let designQueue: Promise<unknown> = Promise.resolve();
const queued = <T,>(work: () => Promise<T>) => { const next = designQueue.then(work, work); designQueue = next.catch(() => undefined); return next; };

// A small JPEG copy of a picture, to show the model. Empty when the browser may not read the picture.
async function smallPicture(url: string | undefined, size = 768) {
  if (!url) return "";
  try {
    const picture = new Image();
    picture.crossOrigin = "anonymous";
    picture.src = url;
    await picture.decode();
    const scale = Math.min(1, size / Math.max(picture.naturalWidth, picture.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(picture.naturalWidth * scale);
    canvas.height = Math.round(picture.naturalHeight * scale);
    canvas.getContext("2d")!.drawImage(picture, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", .82);
  } catch { return ""; }
}

export type DesignRequest = { frame: string; picture?: string; references?: string[]; screenshot?: string; fresh?: boolean };

type Editing = { onEdit?: SaveEntry; busy?: boolean };

// Each rule is [label, text, path]. With a path and `onEdit`, the rule can be corrected in place.
function Rules({ entries, onEdit, busy }: { entries: [string, string, string?][] } & Editing) {
  return <dl className="byb-spec-rules">{entries.map(([label, value, path]) => <div key={label}><dt>{label}</dt>
    <dd>{path ? <Editable path={path} value={value} label={label} onSave={onEdit} busy={busy}>{value}</Editable> : value}</dd></div>)}</dl>;
}

// The motion rule as numbered storyboard frames: one frame per step of the transition.
function storyboardFrames(transition: string) {
  const steps = transition.split(/(?<=[.;!?])\s+|,\s*(?:and\s+)?then\s+|\s+then\s+|\s*→\s*/i)
    .map((step) => step.trim().replace(/[.;,]+$/, "")).filter((step) => step.length > 3);
  return steps.slice(0, 5).map((step) => step[0].toUpperCase() + step.slice(1));
}

// One image at a time, moved with the buttons, a swipe or the arrow keys. The track is a native
// scroller, so links to a single image (#byb-reference-…) still land on it.
function Slideshow({ label, children }: { label: string; children: ReactNode }) {
  const track = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(0);
  const count = Children.count(children);
  const go = (index: number) => {
    const element = track.current;
    if (element) element.scrollTo({ left: Math.max(0, Math.min(count - 1, index)) * element.clientWidth, behavior: "smooth" });
  };
  return <div className="byb-slides" role="group" aria-roledescription="carousel" aria-label={label}>
    <div className="byb-slides-track" ref={track} tabIndex={0}
      onScroll={(event) => setCurrent(Math.round(event.currentTarget.scrollLeft / Math.max(1, event.currentTarget.clientWidth)))}
      onKeyDown={(event) => { if (event.key === "ArrowRight") { event.preventDefault(); go(current + 1); } else if (event.key === "ArrowLeft") { event.preventDefault(); go(current - 1); } }}>
      {children}
    </div>
    {count > 1 && <div className="byb-slides-nav">
      <button type="button" className="byb-outline" aria-label="Previous image" disabled={current === 0} onClick={() => go(current - 1)}><ChevronLeft size={15} /></button>
      <span aria-live="polite">{current + 1} / {count}</span>
      <button type="button" className="byb-outline" aria-label="Next image" disabled={current >= count - 1} onClick={() => go(current + 1)}><ChevronRight size={15} /></button>
    </div>}
  </div>;
}

// One application study, set on the brand's own grid with its real type, logo and image.
// `grid` draws the columns over it; `playing` reveals its parts in order, as a motion example.
export function Study({ layout, dark, logo, name, headline, copy, image, alt, grid, playing }: {
  layout: string; dark: boolean; logo?: { url: string; name: string }; name: string; headline: string; copy: string;
  image?: string; alt?: string; grid?: number; playing?: boolean;
}) {
  return <div className={`byb-guide-study byb-guide-study--${layout}${dark ? " byb-guide-study--dark" : ""}${playing ? " byb-guide-study--playing" : ""}`}>
    {grid ? <div className="byb-guide-study-grid" aria-hidden="true">{Array.from({ length: grid }, (_, i) => <span key={i} />)}</div> : null}
    <div className="byb-guide-study-mark">{logo ? <img src={logo.url} alt={logo.name} /> : <span>{name}</span>}</div>
    <div className="byb-guide-study-copy"><strong>{headline}</strong><p>{copy}</p></div>
    {image ? <img className="byb-guide-study-photo" src={image} alt={alt || ""} loading="lazy" referrerPolicy="no-referrer" />
      : <div className="byb-guide-study-photo byb-guide-study-art" aria-hidden="true"><span /><span /></div>}
  </div>;
}

// Click any picture inside to see it large. Small marks inside buttons and links are left alone.
export function Lightbox({ children, className, style }: { children: ReactNode; className?: string; style?: CSSProperties }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [picture, setPicture] = useState<{ src: string; alt: string }>();
  useEffect(() => { if (picture && !dialog.current?.open) dialog.current?.showModal(); }, [picture]);
  return <div className={`byb-zoomable ${className || ""}`} style={style} onClick={(event) => {
    const target = event.target as HTMLElement;
    if (target instanceof HTMLImageElement && !target.closest("button, a, dialog") && target.naturalWidth > 0) setPicture({ src: target.currentSrc || target.src, alt: target.alt });
  }}>
    {children}
    {picture && <dialog ref={dialog} className="byb-lightbox" aria-label={picture.alt || "Image"} onClose={() => setPicture(undefined)} onClick={() => dialog.current?.close()}>
      <img src={picture.src} alt={picture.alt} /><button type="button" className="byb-outline" autoFocus>Close</button>
    </dialog>}
  </div>;
}

function FigmaReferences({ projectId, sources, hidden, busy, onAdd, onRemove }: Pick<ProductWorkspace, "sources"> & {
  projectId: string; hidden: string[]; busy?: boolean;
  onAdd?: (url: string, label: string) => Promise<unknown>; onRemove?: (url: string) => Promise<unknown>;
}) {
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [adding, setAdding] = useState(false);
  const [link, setLink] = useState("");
  const [name, setName] = useState("");
  const shown = figmaReferences(sources, hidden);
  const key = shown.map(({ id, url }) => id + url).join("|");
  useEffect(() => {
    const controller = new AbortController();
    const urls: string[] = [];
    setPreviews({});
    for (const { id, url } of shown) {
      const path = `/api/brand-builder?projectId=${encodeURIComponent(projectId)}&mode=pdf-image&asset=${encodeURIComponent(id)}`;
      void apiFetch(path, { signal: controller.signal }).then(async (response) => {
        if (!response.ok) return;
        const blob = await response.blob();
        if (controller.signal.aborted || !blob.type.startsWith("image/")) return;
        const image = URL.createObjectURL(blob);
        urls.push(image);
        setPreviews((current) => ({ ...current, [url]: image }));
      }).catch(() => undefined);
    }
    return () => { controller.abort(); urls.forEach((url) => URL.revokeObjectURL(url)); };
  }, [projectId, key]);
  const add = async (event: FormEvent) => {
    event.preventDefault();
    if (onAdd && await onAdd(link.trim(), name.trim())) { setLink(""); setName(""); setAdding(false); }
  };
  if (!shown.length && !onAdd) return null;
  return <section className="byb-guide-card" id="byb-guide-figma"><h3>Figma references</h3>
    <About what="Design files the brand's look was taken from, or should follow." why="They are the source of truth a designer can open, measure and copy from."
      how="Open a file from its link before starting new work. Add files that set the standard; remove ones that are out of date." />
    {shown.length ? <div className="byb-reference-grid">
      {shown.map(({ label, url }) => <figure key={url}>
        {previews[url] ? <img src={previews[url]} alt={label} loading="lazy" /> : <div className="byb-reference-empty">Preview unavailable</div>}
        <figcaption><a href={url} target="_blank" rel="noreferrer">{label} <ArrowUpRight size={13} /></a>
          {onRemove && <button type="button" className="byb-textlink" disabled={busy} onClick={() => void onRemove(url)}><Trash2 size={12} /> Remove</button>}</figcaption></figure>)}
    </div> : <p>No Figma references yet. Add a file or frame the brand should follow.</p>}
    {onAdd && (adding ? <form className="byb-entry-edit" onSubmit={(event) => void add(event)}>
      <label className="byb-field"><span>Figma link</span><input type="url" autoFocus required value={link} onChange={(event) => setLink(event.target.value)} placeholder="https://www.figma.com/design/…" /></label>
      <label className="byb-field"><span>Name · optional</span><input value={name} maxLength={120} onChange={(event) => setName(event.target.value)} /></label>
      <div className="byb-actions"><button className="byb-primary" disabled={busy}>Add reference</button><button type="button" className="byb-outline" onClick={() => setAdding(false)}>Cancel</button></div>
    </form> : <button type="button" className="byb-outline byb-reference-add" disabled={busy} onClick={() => setAdding(true)}><Plus size={14} /> Add a Figma reference</button>)}
  </section>;
}

export default function BrandVisualGuide({ system, workspace, onBrand, artwork, urlFor, generated, generating, artworkStatus, onGenerate, onAdoptLogo, onEdit, hiddenReferences = [], onAddReference, onRemoveReference, answers = [], choices = {}, onChoose, onAddLogo, notify, library = [], onPickPicture, layouts, onDesign, styleReference = "", onStyle }: {
  /** Saves a corrected entry. Left out, the guide is read-only. */
  onEdit?: SaveEntry; hiddenReferences?: string[];
  onAddReference?: (url: string, label: string) => Promise<unknown>; onRemoveReference?: (url: string) => Promise<unknown>;
  /** Which version of each picture the owner chose, and the action that saves a choice. */
  /** Adds a logo version the creative director proposed. */
  onAddLogo?: (suggestion: LogoSuggestion) => Promise<unknown>; notify?: (text: string) => void;
  /** Mock-ups composed by the model, and the call that designs or revises one. */
  layouts?: MockupLayout[]; onDesign?: (index: number, request: DesignRequest) => Promise<MockupLayout | null>;
  /** The look the owner asked for, in words or as references. */
  styleReference?: string; onStyle?: (value: string) => Promise<unknown>;
  /** Pictures from the content library that can be put into a mock-up. An empty id goes back to the generated picture. */
  library?: BrandReference[]; onPickPicture?: (index: number, referenceId: string) => Promise<unknown>;
  choices?: ArtworkChoices; onChoose?: (index: number, style: ArtworkStyle) => Promise<unknown>;
  /** Answers given to the "Before it goes out" questions when this version was approved. */
  answers?: { question: string; answer: string }[];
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
  const storyboardJob = generated.filter(({ index }) => index === STORYBOARD_INDEX).sort((a, b) => b.job.updatedAt.localeCompare(a.job.updatedAt))[0]?.job;
  const storyboardImage = storyboardJob?.status === "complete" && storyboardJob.assetUrl.startsWith("/api/media-asset?") ? storyboardJob.assetUrl : "";
  const editing = { onEdit, busy: generating };
  const { palette, paper, ink, accent } = guidePalette(system, brand);
  // Logos are shown with their empty margins cut off, so colour versions of one mark appear the same size.
  const trimmed = useTrimmedLogos(logos.map(({ url }) => url));
  const [suggestions, setSuggestions] = useState<LogoSuggestion[]>([]);
  const logoKey = logos.map(({ id, usage }) => id + usage).join("|");
  useEffect(() => {
    let active = true;
    setSuggestions([]);
    if (savedLogos.length) void suggestLogoVariants(savedLogos, ink, paper).then((found) => { if (active) setSuggestions(found); }).catch(() => undefined);
    return () => { active = false; };
  }, [logoKey, ink, paper]);
  const [showGrid, setShowGrid] = useState(true);
  const [plays, setPlays] = useState(0);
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
  // The first study that has a real image is the worked example for Layout and Motion.
  const studies = (design?.applications || []).map((application, index) => {
    const reference = artwork?.applicationImages[index] || references.find(({ id }) => id === application.referenceId);
    const dark = application.layout === "poster" && Boolean(darkLogo);
    return { application, index, reference, url: reference && urlFor(reference), dark, logo: dark ? darkLogo : lightLogo };
  });
  const example = studies.find(({ url }) => url) || studies[0];
  // ---- Mock-ups designed by the model: composed once, then shown back to it twice to correct what it sees.
  const [designs, setDesigns] = useState<Record<number, MockupLayout>>({});
  const [designing, setDesigning] = useState<Record<number, string>>({});
  const asked = useRef(new Set<string>());
  useEffect(() => { if (layouts) setDesigns((current) => ({ ...Object.fromEntries(layouts.map((layout) => [layout.index, layout])), ...current })); }, [layouts]);
  const designFor = (index: number) => {
    const found = designs[index];
    const application = design?.applications[index];
    return found && application && found.frame === mockupFrameFor(application.format) && found.headline === application.headline && found.copy === application.copy ? found : undefined;
  };
  const requestDesign = (index: number, label: string, details: () => Promise<Omit<DesignRequest, "frame">>) => {
    const application = design?.applications[index];
    if (!onDesign || !application) return;
    setDesigning((current) => ({ ...current, [index]: label }));
    void queued(async () => {
      try {
        const layout = await onDesign(index, { frame: mockupFrameFor(application.format), ...await details() });
        if (layout) setDesigns((current) => ({ ...current, [index]: layout }));
      } catch (cause) {
        notify?.(cause instanceof Error ? cause.message : "This mock-up could not be designed.");
      } finally {
        setDesigning((current) => Object.fromEntries(Object.entries(current).filter(([key]) => Number(key) !== index)));
      }
    });
  };
  const firstDesign = (index: number, fresh = false) => requestDesign(index, "Designing this mock-up…", async () => ({
    fresh, picture: await smallPicture(studies[index]?.url),
    references: (await Promise.all((artwork?.references || []).filter(({ source }) => source !== "generated").slice(0, 2).map((reference) => smallPicture(urlFor(reference), 512)))).filter(Boolean),
  }));
  const designKeys = studies.map(({ application, index, url }) => `${index}|${application.headline}|${application.copy}|${url ? 1 : 0}|${designFor(index) ? 1 : 0}`).join("\n");
  useEffect(() => {
    if (!onDesign || !layouts) return;
    for (const { application, index, url } of studies) {
      const key = `${index}|${mockupFrameFor(application.format)}|${application.headline}|${application.copy}`;
      if (!url || designFor(index) || asked.current.has(key)) continue;
      asked.current.add(key);
      firstDesign(index);
    }
  }, [designKeys, Boolean(layouts), Boolean(onDesign)]);
  // Once a design is on screen, it is photographed and sent back for review, up to the final round.
  const review = (index: number, piece: HTMLElement) => {
    const current = designFor(index);
    const key = current && `review|${index}|${current.round}|${current.html.length}`;
    if (!onDesign || !current || current.final || !key || asked.current.has(key)) return;
    asked.current.add(key);
    requestDesign(index, `Reviewing the design (${current.round + 1} of 2)…`, async () => {
      const { toJpeg } = await import("html-to-image");
      return { screenshot: await toJpeg(piece, { pixelRatio: Math.min(2, 900 / Math.max(1, piece.clientWidth)), quality: .85, backgroundColor: "#ffffff" }) };
    });
  };
  const [styleDraft, setStyleDraft] = useState(styleReference);
  useEffect(() => setStyleDraft(styleReference), [styleReference]);
  // The realistic and the illustrated version of one picture, side by side, for the owner to pick.
  const versions = (index: number, offered: ArtworkOptions | undefined) => {
    const styles = (["photo", "illustration"] as const).map((style) => {
      const slot = style === "photo" ? index : illustrationIndex(index);
      const job = generated.filter((item) => item.index === slot).sort((a, b) => b.job.updatedAt.localeCompare(a.job.updatedAt))[0]?.job;
      return { style, slot, job, reference: offered?.[style], label: style === "photo" ? "Realistic" : "Illustration" };
    }).filter(({ job, reference }) => job || reference);
    if (styles.length < 2 && !styles.some(({ style }) => style === "illustration")) return null;
    const current = choices[index] || (offered?.photo ? "photo" : "illustration");
    return <div className="byb-versions"><strong>{choices[index] ? "Your choice" : "Choose a version"}</strong><div>{styles.map(({ style, slot, job, reference, label }) => {
      const url = reference && urlFor(reference);
      return <figure key={style} className={current === style && url ? "chosen" : ""}>
        {url ? <img src={url} alt={`${label} version`} loading="lazy" /> : <div className="byb-reference-empty">{job?.status === "failed" ? "Could not be made" : "Being made…"}</div>}
        <figcaption><b>{label}</b>
          {url && onChoose && (current === style && choices[index] ? <small>Selected</small> : <button type="button" className="byb-outline" disabled={generating} onClick={() => void onChoose(index, style)}>Use this one</button>)}
          {(url || job?.status === "failed") && <button type="button" className="byb-textlink byb-regenerate" disabled={generating} onClick={() => void onGenerate(slot, "png")}><RotateCcw size={12} /> {url ? "Regenerate" : "Retry"}</button>}
        </figcaption></figure>;
    })}</div></div>;
  };
  const regenerate = (index: number, label: string) => <button type="button" className="byb-textlink byb-regenerate" disabled={generating} onClick={() => void onGenerate(index, "png")}>
    <RotateCcw size={12} /> Regenerate {label}</button>;
  return <Lightbox className={`byb-guidelines byb-type-${system.theme.typeStyle}`} style={appearance}>
    <header className="byb-guide-hero">
      <div><h2>{design?.style || "Visual guidelines"}</h2>{design?.rationale ? <Editable path="design.rationale" value={design.rationale} label="Direction" {...{ onSave: onEdit, busy: generating }} /> : <p>{system.theme.direction}</p>}</div>
      {lightLogo && <img className="byb-guide-logo" src={lightLogo.url} alt={lightLogo.name} />}
      {onStyle && <form className="byb-style-reference" onSubmit={(event) => { event.preventDefault(); void onStyle(styleDraft.trim()); }}>
        <label htmlFor="byb-style-reference"><strong>Style references</strong> Describe the look, or name what it should learn from: an artist, a movement, an era, a film. Used for the mock-up designs now, and for the whole visual direction the next time the draft is rebuilt.</label>
        <div><input id="byb-style-reference" value={styleDraft} maxLength={600} onChange={(event) => setStyleDraft(event.target.value)} placeholder="For example: minimal and quiet, or Bauhaus posters, or Leonardo's notebooks" />
          <button className="byb-outline" disabled={generating || styleDraft.trim() === styleReference}>Save</button></div>
      </form>}
    </header>
    {artworkStatus && <p className="byb-alert" role="status">{artworkStatus}</p>}
    {design && <nav className="byb-guide-index" aria-label="Visual guideline sections">
      <a href="#byb-guide-logo">Logo</a><a href="#byb-guide-palette">Color</a><a href="#byb-guide-type">Type</a>
      <a href="#byb-guide-photo">Photography</a><a href="#byb-guide-layout">Layout</a><a href="#byb-guide-motion">Motion</a><a href="#byb-guide-applications">In use</a>
    </nav>}
    <section className="byb-guide-card" id="byb-guide-logo"><h3>Logo and variants</h3>
      <About what="The brand's mark and the versions of it made for different backgrounds and sizes."
        why="One mark that always looks the same is how people recognise the brand before they read a word."
        how="Pick the version named for your background or size. Keep the dotted clear space empty, and never recolour, stretch or redraw it." />
      {logos.length ? <div className="byb-logo-grid">{logos.map((logo) => <figure key={logo.id}>
        <div className={logo.usage === "dark" ? "on-dark" : ""}><img className={logo.usage === "primary" ? "byb-clear-space" : undefined} src={trimmed(logo.url)} alt={logoUse[logo.usage]} /></div>
        <figcaption><strong>{logo.usage === "other" ? logo.name : logoUse[logo.usage]}</strong>{logo.usage === "primary" && <span>The dotted line shows the clear space to keep empty</span>}</figcaption>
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
      {suggestions.length > 0 && <div className="byb-logo-suggestions">
        <h4>Versions this brand still needs</h4>
        <p>Your creative director drew these from the existing logo. Add the ones you want; each is saved with the brand's other logos.</p>
        <div className="byb-logo-grid">{suggestions.map((suggestion) => <figure key={suggestion.id}>
          <div className={suggestion.dark ? "on-dark" : ""}><img src={suggestion.dataUrl} alt={suggestion.name} /></div>
          <figcaption><strong>{suggestion.name}</strong><p>{suggestion.why}</p>
            {onAddLogo && <button type="button" className="byb-outline" disabled={generating} onClick={() => void onAddLogo(suggestion)}><Plus size={13} /> Add to the brand</button>}</figcaption>
        </figure>)}</div>
        {!savedLogos.some(({ usage }) => usage === "icon") && <small>An icon for small spaces has to be designed, not derived. Upload one in Sources &amp; assets.</small>}
      </div>}
      {design ? <Rules {...editing} entries={[["Clear space", design.logo.clearSpace, "design.logo.clearSpace"], [proposedSpec.test(design.logo.minimumSize) ? "Minimum size to test" : "Minimum size", design.logo.minimumSize, "design.logo.minimumSize"], ["Placement", design.logo.placement, "design.logo.placement"], ["Backgrounds", design.logo.background, "design.logo.background"], ["Misuse", design.logo.misuse, "design.logo.misuse"]]} /> : <p>{system.guidelines.logo}</p>}
      <button className="byb-textlink" onClick={onBrand}>Open project Brand <ArrowUpRight size={14} /></button>
    </section>
    <section className="byb-guide-card" id="byb-guide-palette"><h3>Color</h3>
      <About what="The brand's colours, each with one job." why="Using a colour for the same job every time makes pieces recognisable and keeps text readable."
        how="Take the hex value from the swatch and use the colour only for the job written under it. Check the contrast table before setting text in a colour." />
      <div className="byb-palette">{palette.map((entry) => <figure key={entry.role}>
        <div style={{ backgroundColor: entry.value }} /><figcaption><strong>{paletteLabels[entry.role]}</strong><code>{entry.value.toUpperCase()}</code><small>{paletteStatus[entry.origin]}</small>{entry.use && (() => {
          const index = design?.palette.findIndex(({ role, use }) => role === entry.role && use === entry.use) ?? -1;
          return index < 0 ? <p>{colorDirection(entry, paper, ink)}</p>
            : <Editable path={`design.palette.${index}.use`} value={entry.use} label={`${paletteLabels[entry.role]} use`} onSave={onEdit} busy={generating}><p>{colorDirection(entry, paper, ink)}</p></Editable>;
        })()}</figcaption>
      </figure>)}</div>
      {!design && <p>{system.guidelines.palette}</p>}
      <details className="byb-contrast"><summary>Text contrast</summary><p>Use foreground and background pairs with a ratio of 4.5:1 or higher for ordinary text.</p>
        <dl>{palette.flatMap((entry, index) => palette.slice(index + 1).flatMap((other) => {
          if (entry.value.toLowerCase() === other.value.toLowerCase()) return [];
          const ratio = contrastRatio(entry.value, other.value);
          return <div key={`${entry.role}-${other.role}`}><dt>{paletteLabels[entry.role]} / {paletteLabels[other.role]}</dt><dd>{ratio.toFixed(2)}:1 · {ratio >= 4.5 ? "Text" : "Decorative use"}</dd></div>;
        }))}</dl>
      </details>
      {colors.ink !== ink && <p>Specimen text uses {ink.toUpperCase()} for readability on {paper.toUpperCase()}.</p>}
    </section>
    <section className="byb-guide-card" id="byb-guide-type"><h3>Typography</h3>
      <About what="The typefaces and the size, weight and line spacing for each kind of text." why="Consistent type is the brand's voice on the page: it tells readers what to read first."
        how="Use Display for headlines, Body for running text and Caption for small labels, at the settings shown in each sample." />
      {design ? <div className="byb-type-scale">{design.typography.map(({ role, family, origin, size, weight, lineHeight, use }, typeIndex) =>
        <figure key={role}><figcaption><strong>{role} · {family}</strong><span>{origin === "proposed" ? "Proposed typeface" : "Source typeface"}{size && weight && lineHeight ? ` · Sample settings ${size} px / ${weight} / ${lineHeight}` : ""}</span><Editable path={`design.typography.${typeIndex}.use`} value={use} label={`${role} use`} onSave={onEdit} busy={generating} /></figcaption>
          {fontFamilies[role] ? <p className="byb-type-sample" style={{ fontFamily: fontFamilies[role], fontSize: size, fontWeight: weight, lineHeight }}>{typeSpecimen(role, system)}</p>
            : <small>Exact font preview unavailable</small>}</figure>)}</div> : <p>{system.guidelines.type}</p>}
    </section>
    <section className="byb-guide-card" id="byb-guide-photo"><h3>Photography and imagery</h3>
      <About what="What the brand's pictures show and how they are lit, framed and treated." why="Pictures are noticed before words, so a wrong picture misstates the brand faster than any headline."
        how="Brief a photographer, an illustrator or an image model with the five rules below, and compare the result with the examples before using it." />
      {design ? <>
        <Rules {...editing} entries={[["Subject", design.photography.subject, "design.photography.subject"], ["Lighting", design.photography.lighting, "design.photography.lighting"], ["Framing", design.photography.framing, "design.photography.framing"], ["Treatment", design.photography.treatment, "design.photography.treatment"], ["Avoid", design.photography.avoid, "design.photography.avoid"]]} />
      </> : <p>{system.guidelines.imagery}</p>}
      {photoJob && ["approved", "running"].includes(photoJob.status) && <p role="status">Generating a photography example…</p>}
      {photoJob?.status === "failed" && <div className="byb-study-tools">
        <p role="status">{photoJob.error || "The photography example could not be generated."}</p>
        <button type="button" className="byb-outline" disabled={generating} onClick={() => void onGenerate(PHOTOGRAPHY_INDEX, "png")}>
          <RotateCcw size={13} /> Retry photography example
        </button>
      </div>}
      {versions(PHOTOGRAPHY_INDEX, artwork?.photographyOptions)}
      {references.length ? <Slideshow label="Photography examples">{references.map((reference) => {
          const url = urlFor(reference);
          return <figure key={reference.id} id={`byb-reference-${reference.id}`}>
            {url && <img src={url} alt={reference.name} loading="lazy" referrerPolicy="no-referrer" />}
            <figcaption><strong>{reference.name}</strong>{(() => {
              const index = design?.references.findIndex(({ id }) => id === reference.id) ?? -1;
              return index < 0 ? <p>{reference.observation}</p>
                : <Editable path={`design.references.${index}.observation`} value={reference.observation} label="Image note" onSave={onEdit} busy={generating} />;
            })()}</figcaption>
          </figure>;
        })}</Slideshow> : null}
    </section>
    <FigmaReferences projectId={workspace.id} sources={workspace.sources} hidden={hiddenReferences} busy={generating} onAdd={onAddReference} onRemove={onRemoveReference} />
    {design && <>
      <section className="byb-guide-card" id="byb-guide-layout"><h3>Layout</h3>
        <About what={`The shared grid of ${columns} columns that every piece is built on, with fixed margins and gaps.`}
          why="When the logo, headline and picture always sit on the same columns, a post, a slide and a poster look like they come from one brand."
          how="Set up the columns first, then place the logo, the headline and the picture so their edges land on column edges. The examples below show the same content on five formats." />
        {example && <>
          <div className="byb-format-head"><strong>The same content on each format</strong>
            <button type="button" className="byb-outline" aria-pressed={showGrid} onClick={() => setShowGrid(!showGrid)}>{showGrid ? "Hide the grid" : "Show the grid"}</button></div>
          <div className="byb-format-grid">{(["post", "ad", "web", "slide", "print"] as MockupFrame[]).map((frame) => <figure key={frame} className={`byb-format byb-format--${frame}`}>
            <Mockup frame={frame} headline={example.application.headline} copy={example.application.copy} image={example.url} alt={example.reference?.name}
              logo={example.logo && trimmed(example.logo.url)} name={system.name} dark={example.dark} grid={showGrid ? columns : 0} />
            <figcaption><strong>{mockupFrames[frame].label}</strong><span>{mockupFrames[frame].size}</span></figcaption>
          </figure>)}</div>
          {showGrid && <p className="byb-guide-lead">The tinted bands are the {columns} columns. Click any example to see it large.</p>}
        </>}
        <figure className="byb-layout-figure">
          <div className="byb-layout-page" aria-hidden="true">
            <div className="byb-layout-columns">{Array.from({ length: columns }, (_, i) => <span key={i}>{columns <= 12 ? i + 1 : ""}</span>)}</div>
            <div className="byb-layout-blocks">
              <div className="byb-layout-copy"><b>Headline</b><i /><i /><i /><small>{titleColumns} of {columns} columns</small></div>
              <div className="byb-layout-image"><small>Image · {columns - titleColumns} of {columns} columns</small></div>
            </div>
          </div>
          <figcaption><span><b>Margin</b> {design.composition.margin || 18} px each side</span><span><b>Gutter</b> {design.composition.gutter || 12} px between columns</span><span><b>Columns</b> {columns}</span><small>Prototype measurements. Test them on real layouts before fixing them.</small></figcaption>
        </figure>
        <Rules {...editing} entries={[[proposedSpec.test(design.composition.grid) ? "Layout settings to test" : "Grid", design.composition.grid, "design.composition.grid"], ["Spacing", design.composition.spacing, "design.composition.spacing"], ["Hierarchy", design.composition.hierarchy, "design.composition.hierarchy"], ["Graphic elements", design.composition.graphics, "design.composition.graphics"]]} />
      </section>
      <section className="byb-guide-card" id="byb-guide-motion"><h3>Motion</h3>
        <About what="How things appear, change and leave the screen in video, animated ads and on the web." why="The order and speed of movement tell viewers what matters, and careless effects make a brand look cheap."
          how="Follow the storyboard: each numbered frame is the same screen a moment later. Give it, with the timing and the list of effects to avoid, to whoever edits the video or builds the page." />
        {example && <figure className="byb-layout-example byb-motion-example">
          <Mockup key={plays} playing frame="slide" headline={example.application.headline} copy={example.application.copy} image={example.url} alt={example.reference?.name}
            logo={example.logo && trimmed(example.logo.url)} name={system.name} dark={example.dark} />
          <figcaption><span><b>Example</b> A slide coming in: picture first, then the words, then the logo · illustrative animation</span>
            <button type="button" className="byb-outline" onClick={() => setPlays(plays + 1)}><RotateCcw size={13} /> Play again</button></figcaption>
        </figure>}
        {storyboardImage && <figure className="byb-storyboard-image"><img src={storyboardImage} alt="Generated storyboard of the brand transition" loading="lazy" /><figcaption>Storyboard of the brand transition · read the frames in number order · illustrative {regenerate(STORYBOARD_INDEX, "storyboard")}</figcaption></figure>}
        {storyboardJob && ["approved", "running"].includes(storyboardJob.status) && <p role="status">Drawing the storyboard…</p>}
        {storyboardJob?.status === "failed" && <div className="byb-study-tools"><p role="status">{storyboardJob.error || "The storyboard could not be drawn."}</p>
          <button type="button" className="byb-outline" disabled={generating} onClick={() => void onGenerate(STORYBOARD_INDEX, "png")}><RotateCcw size={13} /> Retry storyboard</button></div>}
<div className="byb-storyboard-steps"><strong>{storyboardImage ? "What the frames show" : "The transition, step by step"}</strong>
          <ol>{storyboardFrames(design.motion.transition).map((step, index) => <li key={index}>{step}</li>)}</ol></div>
        <Rules {...editing} entries={[[proposedSpec.test(design.motion.timing) ? "Timing to test" : "Timing", design.motion.timing, "design.motion.timing"], ["Transition", design.motion.transition, "design.motion.transition"], ["Avoid", design.motion.avoid, "design.motion.avoid"]]} />
      </section>
      <section className="byb-guide-card" id="byb-guide-applications"><h3>The brand in use</h3>
        <About what="Mock-ups: the brand shown as finished pieces in the place people meet them, each for one audience in one real situation."
          why="Rules are easier to follow when you can see them applied. These show what a correct piece looks like."
          how="Use a mock-up as the starting point for a similar piece: keep the arrangement, change the words and the picture. Download saves the whole mock-up, ready to share or to brief a designer." />
        <div className="byb-application-list">{design.applications.map((application, index) => {
          const { reference, url, dark, logo } = studies[index];
          return <figure key={application.format}>
            <DownloadableMockup fileName={`${system.name} - ${application.format}`} notify={notify} frame={mockupFrameFor(application.format)} headline={application.headline} copy={application.copy}
              image={url} alt={reference?.name} logo={designFor(index) ? lightLogo && trimmed(lightLogo.url) : logo && trimmed(logo.url)} name={system.name} dark={dark}
              design={designFor(index)?.html} onReady={(piece) => review(index, piece)} />
            <figcaption><strong>{application.format}</strong>
              {designing[index] ? <small role="status">{designing[index]}</small> : onDesign && url && <button type="button" className="byb-textlink byb-regenerate" disabled={generating} onClick={() => firstDesign(index, true)}><RotateCcw size={12} /> Redesign this mock-up</button>}
              {application.audience && <p><b>Who it is for</b> {application.audience}</p>}
              {application.context && <p><b>Where they see it</b> {application.context}</p>}
              <p><b>The rule it shows</b> {application.rule}</p>
              {!url && !reference && <small>The picture for this mock-up is still being made.</small>}
              {versions(index, artwork?.applicationOptions[index])}
              {onPickPicture && library.length > 0 && <details className="byb-library-pick"><summary>Use a picture from your content library</summary>
                <div>{library.map((picture) => {
                  const preview = urlFor(picture);
                  return <button type="button" key={picture.id} className={reference?.id === picture.id ? "chosen" : ""} disabled={generating} title={picture.name}
                    onClick={(event) => { event.stopPropagation(); void onPickPicture(index, picture.id); }}>
                    {preview ? <img src={preview} alt={picture.name} loading="lazy" /> : <span>{picture.name}</span>}</button>;
                })}</div>
                {reference && reference.source !== "generated" && <button type="button" className="byb-textlink" disabled={generating} onClick={() => void onPickPicture(index, "")}>Use a generated picture instead</button>}
              </details>}
              {generated.filter((item) => item.index === index && item.job.status === "failed").map(({ format, job }) => <p key={format} role="status">{job.error || "Artwork generation failed. Try again."}</p>)}
            </figcaption>
          </figure>;
        })}</div>
      </section>
    </>}
    <section className="byb-guide-card" id="byb-guide-checks"><h3>Before it goes out</h3>
      <About what="A short list of questions to ask of any finished piece." why="They catch the mistakes that most often make a piece off-brand, before anyone outside sees it."
        how="Read the piece, then answer each question honestly. If any answer is no, fix the piece before it is published." />
      <ul className="byb-checks">{system.checks.map((check) => {
        const answer = answers.find(({ question }) => question === check)?.answer;
        return <li key={check}><span>{check}</span>
          {answer && <p className="byb-check-answer"><b>Answered at approval</b> {answer}</p>}</li>;
      })}</ul></section>
  </Lightbox>;
}
