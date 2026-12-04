import { Fragment, Suspense, lazy, useEffect, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { ArrowDown, ArrowRight, ArrowUpRight, Check, CircleAlert, Compass, Download, Eye, Presentation, LoaderCircle, Maximize2, Pencil, Plus, ScrollText, Sparkles, Trash2, X } from "lucide-react";
import { apiFetch } from "../auth";
import { readBrandDraft } from "./brand-draft-read";
import BrandVisualGuide, { Lightbox, useSpecimenFonts } from "./BrandVisualGuide";
import { Editable, type SaveEntry } from "./BrandEditable";
import SemanticNetwork from "./SemanticNetwork";
import questions from "./brand-builder-questions.json";
import sectionList from "./brand-builder-sections.json";
import relationships from "./brand-relationships.json";
import type { BrandBuilderData, BrandDiscovery, BrandFace, BrandFoundation, BrandLesson, BrandMeaning, BrandPreview, BrandSourceRecord, BrandSystem, BrandTheme } from "./brand-builder-types";
import type { ProductWorkspace } from "./types";
import { bibleChapterCopy, brandSourceUrl, faceTitle, publicationEditor, publicationPalette, readableInk } from "./brand-publication";
import { useBrandArtwork, type ArtworkFormat } from "./brand-artwork";
import { publicationLogos } from "./brand-publication-logo.mjs";
import "./build-your-brand.css";

const SOURCES = "Sources & assets";
const BrandDeck = lazy(() => import("./BrandDeck"));
const views = ["Studio", "Brand Bible", "Visual guidelines", "Semantic Cube", SOURCES, "Memory"] as const;
type View = typeof views[number];
const viewSlug = (view: string) => view.toLowerCase().replace(/[^a-z]+/g, "-");
const chapters = ["Foundation", "Identity", "Strategy", "Practice"] as const;
const chapterLabel: Record<typeof chapters[number], string> = { Foundation: "Foundation", Identity: "Identity", Strategy: "Audience & market", Practice: "Practice" };
const faceOrder: BrandFace[] = ["first-contradiction", "second", "second-contradiction", "first", "both", "neither"];
const rotations: Record<BrandFace, string> = {
  "first-contradiction": "rotateX(-14deg) rotateY(-18deg)",
  second: "rotateX(-10deg) rotateY(-72deg)",
  "second-contradiction": "rotateX(-14deg) rotateY(-162deg)",
  first: "rotateX(-10deg) rotateY(72deg)",
  both: "rotateX(-68deg) rotateY(-18deg)",
  neither: "rotateX(68deg) rotateY(-18deg)",
};

function themeStyle(theme: BrandTheme) {
  return { "--byb-paper": theme.paper, "--byb-ink": theme.ink, "--byb-accent": theme.accent, "--byb-on-accent": readableInk(theme.ink, theme.accent) } as CSSProperties;
}

function relationshipTerms(face: BrandFace, axis: BrandDiscovery["axis"]) {
  return relationships.find((entry) => entry.face === face)?.terms.map((term) => axis[term as keyof typeof axis]).join(" + ") || "";
}

function MeaningNote({ meaning, axis }: { meaning?: BrandMeaning; axis: BrandDiscovery["axis"] }) {
  return meaning ? <details className="byb-meaning-note">
    <summary>Why this fits</summary>
    <p><strong>{relationshipTerms(meaning.face, axis)}</strong> {meaning.consequence}</p>
  </details> : null;
}

function Artwork({ theme, preview, name, image, compose = false }: { theme: BrandTheme; preview: BrandPreview; name: string; image?: string; compose?: boolean }) {
  return <div className={`byb-artwork byb-layout-${theme.layout} byb-type-${theme.typeStyle} ${compose ? "byb-artwork--compact" : ""}`} style={themeStyle(theme)}>
    <div className="byb-artwork-mark"><span>{name}</span></div>
    <div className="byb-artwork-copy"><strong>{preview.headline}</strong><p>{preview.copy}</p></div>
    <div className="byb-artwork-image" aria-hidden="true">{image && <img src={image} alt="" loading="lazy" />}</div>
  </div>;
}

interface Props {
  workspace: ProductWorkspace;
  onWorkspaceUpdate: (patch: Partial<ProductWorkspace>, revision: number) => void;
  /** The project's links, files, logos, fonts and colours, shown as the Sources & assets tab. */
  sources: (openBible: () => void) => ReactNode;
  /** Continues to campaign strategy once a Brand Bible is approved. */
  onStrategy: () => void;
  onConnect: () => void;
  notify: (text: string) => void;
}

export default function BuildYourBrand({ workspace, onWorkspaceUpdate, sources, onStrategy, onConnect, notify }: Props) {
  const [data, setData] = useState<BrandBuilderData | null>(null);
  const [view, setView] = useState<View>(() => {
    const value = new URLSearchParams(window.location.search).get("brand-view");
    if (value === "vocabulary-cube") return "Semantic Cube";
    return views.find((item) => viewSlug(item) === value) || "Studio";
  });
  const [answer, setAnswer] = useState("");
  const answerField = useRef<HTMLTextAreaElement>(null);
  const [busy, setBusy] = useState("");
  const [artworkStatus, setArtworkStatus] = useState("");
  const fillingArtwork = useRef<Promise<unknown> | null>(null);
  const [error, setError] = useState("");
  const [connectionNeeded, setConnectionNeeded] = useState(false);
  const [chapter, setChapter] = useState<typeof chapters[number]>("Foundation");
  const [selectedDraft, setSelectedDraft] = useState<boolean>();
  const [approving, setApproving] = useState(false);
  const [presenting, setPresenting] = useState(false);

  async function read(signal?: AbortSignal) {
    const url = `/api/brand-builder?projectId=${encodeURIComponent(workspace.id)}`;
    const result = await readBrandDraft(() => apiFetch(url, { signal, cache: "no-store" }), signal);
    if (!signal?.aborted) {
      setData((current) => current && current.revision > result.revision ? current : result);
      setError("");
      setConnectionNeeded(false);
    }
  }

  async function reload() {
    setBusy("Opening your saved brand…");
    try {
      await read();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn’t reopen your saved brand.");
    } finally {
      setBusy("");
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    void read(controller.signal).catch((cause) => { if (!controller.signal.aborted) setError(cause.message); });
    return () => controller.abort();
  }, [workspace.id]);

  async function command(action: string, details: Record<string, unknown> = {}, revision = data?.revision, status = "Saving…") {
    setBusy(status);
    setError("");
    setConnectionNeeded(false);
    try {
      const response = await apiFetch("/api/brand-builder", { method: "POST", body: JSON.stringify({ projectId: workspace.id, revision, action, ...details }) });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result) {
        if (response.status === 402) setConnectionNeeded(true);
        throw new Error(result?.error || (action === "draft-guided" || action === "draft-system"
          ? "Brand generation was interrupted. Your answers are saved. Try again to finish your brand."
          : "This change could not be saved."));
      }
      setData((current) => current ? { ...current, ...result } : result);
      if (result.workspacePatch && result.workspaceRevision) onWorkspaceUpdate(result.workspacePatch, result.workspaceRevision);
      return result as BrandBuilderData;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "This change could not be saved.");
      return null;
    } finally { setBusy(""); }
  }

  const discovery = data?.draft.discovery;
  const foundation = data?.draft.foundation;
  const guide = data?.guide;
  const savedAnswers = guide && guide.answers.length > 0 && <details className="byb-answers">
    <summary>Your saved answers</summary>
    <dl>{guide.answers.map(({ question, answer }, index) =>
      <div key={index}><dt>{question}</dt><dd>{answer}</dd></div>)}</dl>
  </details>;
  const guiding = Boolean(guide && guide.status !== "done");
  const questionNumber = guide?.flow === "interview" ? guide.answers.length + 1 : 0;
  const direction = discovery?.directions.find((item) => item.id === data?.draft.directionId);
  const system = data?.draft.system;
  const approved = data?.approved;
  const showDraft = !approved || (selectedDraft ?? Boolean(system && data?.draft.dirty));
  const readingSystem = showDraft ? system : approved.system;
  const readingAxis = showDraft ? discovery?.axis : approved.axis;
  const readingSources = showDraft ? discovery?.sources : approved.sources;
  const readingFoundation = showDraft ? foundation : approved.foundation;
  const readingVersion = showDraft ? 0 : approved.version;
  const { artwork, urlFor, generated, layouts, library, refreshArtwork } = useBrandArtwork(readingSystem, workspace, readingVersion, data?.artChoices);
  const savedLogo = publicationLogos(workspace.brand)[0];
  const logo = savedLogo ? { url: savedLogo.url, dark: savedLogo.usage === "dark" }
    : artwork?.logo ? { url: urlFor(artwork.logo), dark: false } : undefined;
  const draftReady = Boolean(system && data?.draft.dirty);
  const canApprove = draftReady && showDraft && Boolean(foundation);
  // Housekeeping questions (file names, locations, owners) from older drafts are not shown.
  // So is a choice between colours that look the same (each channel within 12 of 255).
  const lookAlike = (text: string) => {
    const colors = [...new Set(text.toLowerCase().match(/#[\da-f]{6}\b/g) || [])].map((color) => [1, 3, 5].map((index) => parseInt(color.slice(index, index + 2), 16)));
    return colors.length > 1 && colors.every((color) => color.every((channel, index) => Math.abs(channel - colors[0][index]) <= 12));
  };
  const openDecisions = (system?.openDecisions || []).filter(({ question, options = [] }) => !/\b(?:file (?:name|location|path)|who owns|folder)\b/i.test(question) && !lookAlike(`${question} ${options.join(" ")}`));
  // Corrections are written to the draft, so they are offered only when the page shows what the draft holds.
  const canEdit = Boolean(system) && !guiding && (showDraft || !data?.draft.dirty);
  const image = artwork?.cover ? urlFor(artwork.cover) : workspace.sourceMedia.find((item) => item.kind === "image" && item.recommendation === "reuse" && !/logo|icon|favicon/i.test(`${item.name} ${item.role}`) && /^https?:\/\//i.test(item.url))?.url;
  const availableViews = views.filter((item) => item === "Studio" || item === SOURCES || (system || approved));
  const currentView = availableViews.includes(view) ? view : "Studio";
  const isPublication = currentView === "Brand Bible" || currentView === "Visual guidelines";
  const hasPublication = Boolean(readingSystem);

  useEffect(() => {
    if (!isPublication || !hasPublication || data?.revision === undefined) return;
    const controller = new AbortController();
    setArtworkStatus("");
    const scheduled = apiFetch("/api/brand-builder", { method: "POST", signal: controller.signal, body: JSON.stringify({
      action: "fill-artwork", projectId: workspace.id, revision: data.revision, version: readingVersion,
    }) }).then(async (response) => {
      const result = await response.json();
      if (!controller.signal.aborted) {
        setArtworkStatus(response.ok ? result.issue || "" : result.error || "Could not start artwork generation.");
        await refreshArtwork(controller.signal);
      }
    }).catch(() => { if (!controller.signal.aborted) setArtworkStatus("Artwork status could not be refreshed."); });
    fillingArtwork.current = scheduled;
    return () => { controller.abort(); if (fillingArtwork.current === scheduled) fillingArtwork.current = null; };
  }, [isPublication, data?.revision, hasPublication, readingVersion, refreshArtwork, workspace.id, workspace.updatedAt]);

  function selectView(next: View) {
    setView(next);
    const params = new URLSearchParams(window.location.search);
    params.set("brand-view", viewSlug(next));
    window.history.replaceState(null, "", `${window.location.pathname}?${params}`);
  }

  async function build(result: BrandBuilderData) {
    const prepared = result.guide?.status === "building"
      ? result
      : await command("draft-guided", {}, result.revision, "Finding the idea behind your brand…");
    if (!prepared) return;
    const completed = await command("draft-system", {}, prepared.revision, "Putting together your Brand Bible, visual guidelines and Semantic Cube…");
    if (completed) {
      setChapter("Foundation");
      setSelectedDraft(true);
      selectView("Brand Bible");
    }
  }

  async function submitAnswer(event: FormEvent) {
    event.preventDefault();
    if (busy || !guide?.question || !answer.trim()) return;
    const result = await command("answer", { question: guide.question, answer });
    if (!result) return;
    setAnswer("");
    if (result.guide?.status === "ready") await build(result);
    else window.requestAnimationFrame(() => answerField.current?.focus());
  }

  async function rewriteFromAnswers(reviewIndex?: number) {
    const ready = await command("rewrite-brand", { reviewIndex });
    if (!ready) return;
    selectView("Studio");
    await build(ready);
  }

  async function approve(checks: { question: string; answer: string }[] = []) {
    const result = await command("approve", { checks });
    if (result) { setApproving(false); setSelectedDraft(false); selectView("Brand Bible"); notify(`Brand Bible approved · Version ${result.approved?.version}`); }
  }

  // Saves a correction made in the Brand Bible or the visual guidelines. Corrections go to the draft,
  // so the page switches to it. Chapter text uses the chapter action, which also keeps it across rebuilds.
  const editEntry: SaveEntry = async (path, value, reason) => {
    const [kind, id, field] = path.split(".");
    const section = kind === "sections" ? system?.sections.find((item) => item.id === id) : undefined;
    const result = section
      ? await command("edit-section", { section: id, text: section.text, example: section.example, [field]: value, reason })
      : await command("edit-entry", { path, value, reason });
    if (result) { setSelectedDraft(true); notify("Saved to the draft and remembered for this brand."); }
    return result;
  };

  async function createArtwork(index: number, format: ArtworkFormat) {
    if (!data || busy) return;
    setBusy(format === "svg" ? "Generating vector artwork…" : "Generating study artwork…");
    const source = artwork?.applicationImages[index];
    try {
      const response = await apiFetch("/api/brand-builder", { method: "POST", body: JSON.stringify({
        action: "generate-artwork", projectId: workspace.id, revision: data.revision, version: readingVersion,
        index, format, sourceAssetId: source?.source === "library" ? source.id : "",
      }) });
      const result = await response.json();
      if (!response.ok || result.job?.status === "failed") throw new Error(result.job?.error || result.error || "The artwork could not be generated.");
      notify(result.job?.status === "complete" ? "Artwork is ready to review." : "Artwork is being created.");
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : "The artwork could not be generated.");
    } finally {
      await refreshArtwork(AbortSignal.timeout(6000)).catch(() => undefined);
      setBusy("");
    }
  }

  return <div className="byb">
    <header className="byb-header"><div><h1>Brand</h1><p>{workspace.name}</p></div>
      {approved && <div className="byb-actions"><span className="byb-status"><Check size={14} /> Approved version {approved.version}</span>
        <button className="byb-primary" onClick={onStrategy}>Plan the campaign strategy <ArrowRight size={15} /></button></div>}
    </header>
    {availableViews.length > 1 && <nav className="byb-tabs" aria-label="Brand">
      {availableViews.map((item) =>
        <button key={item} type="button" aria-current={item === currentView ? "page" : undefined} onClick={() => selectView(item)}>{item}</button>)}
    </nav>}
    <div hidden={currentView !== SOURCES}>{sources(() => selectView(system || approved ? "Brand Bible" : "Studio"))}</div>
    {currentView !== SOURCES && error && <div className="byb-alert" role="alert"><CircleAlert size={17} /><span>{error}</span>
      {connectionNeeded ? <button className="byb-outline" onClick={onConnect}>Open Integrations</button> :
        <button className="byb-outline" disabled={Boolean(busy)} onClick={() => void reload()}>Reload saved work</button>}</div>}
    {busy && <p className="byb-progress" role="status"><LoaderCircle className="spin" size={17} />{busy}</p>}
    {currentView !== SOURCES && !data && !error && <p className="byb-progress" role="status"><LoaderCircle className="spin" size={17} /> Opening your studio…</p>}
    {data && <div aria-busy={Boolean(busy)}>
      {!guiding && system?.review?.length && (currentView === "Studio" || (currentView === "Brand Bible" && showDraft)) ? <details className="byb-creative-review" open={currentView === "Studio" || undefined}>
        <summary>Creative review</summary>
        <div className="byb-review-grid">{system.review.map((review, index) => <article key={review.observation}>
          <h3>{review.observation}</h3><p>{review.why}</p><strong>Try this</strong><p>{review.proposal}</p>
          <button className="byb-outline" disabled={Boolean(busy)} onClick={() => void rewriteFromAnswers(index)}>Develop this idea <ArrowRight size={14} /></button>
        </article>)}</div>
      </details> : null}
      {!guiding && showDraft && openDecisions.length > 0 && (currentView === "Studio"
        ? <OpenDecisions decisions={openDecisions} logos={publicationLogos(workspace.brand)} busy={Boolean(busy)} onAnswer={(id, answer) => command("decide", { id, answer })} />
        : isPublication && <div className="byb-alert" role="status"><span>{openDecisions.length === 1 ? "One decision is" : `${openDecisions.length} decisions are`} waiting for you in the Studio.</span>
          <button className="byb-outline" onClick={() => selectView("Studio")}>Open the Studio</button></div>)}
      {!guiding && showDraft && system && !openDecisions.length && data.decisions?.some(({ at }) => at > (data.draft.builtAt || "")) && currentView !== "Semantic Cube" && currentView !== "Memory" ? <div className="byb-alert" role="status">
        <span>Your answers are saved. Rebuild the draft to apply them.</span>
        <button className="byb-primary" disabled={Boolean(busy)} onClick={() => void rewriteFromAnswers()}><Sparkles size={15} /> Rebuild draft with my answers</button></div> : null}
      {currentView === "Studio" && <>
        {guiding && guide?.status === "question" && <section className="byb-question">
          <form onSubmit={(event) => void submitAnswer(event)}>
            {questionNumber > 0 && <p className="byb-question-count">Question {questionNumber} of {questions.length}</p>}
            <h2><label htmlFor="byb-answer">{guide.question}</label></h2>
            <p id="byb-answer-hint">A sentence or two is enough. Starting from an idea is fine: your creative director turns the answers into a Brand Bible, visual guidelines and a first campaign direction.</p>
            <textarea id="byb-answer" ref={answerField} aria-describedby="byb-answer-hint" value={answer} rows={3}
              maxLength={1600} onChange={(event) => setAnswer(event.target.value)} disabled={Boolean(busy)} />
            <div className="byb-actions">
              <button className="byb-primary" disabled={Boolean(busy) || !answer.trim()}>{questionNumber === questions.length ? "Build my brand" : "Continue"} <ArrowRight size={16} /></button>
              {system && <button type="button" className="byb-textlink" disabled={Boolean(busy)}
                onClick={async () => { if (await command("return-to-draft")) setAnswer(""); }}>Cancel change</button>}
            </div>
          </form>
          {savedAnswers}
        </section>}
        {guiding && guide && guide.status !== "question" && <section className="byb-question byb-question--resume">
          <h2>{busy ? "Putting your brand together" : "Your answers are saved"}</h2>
          {!busy && <div className="byb-actions">
            <button className="byb-primary" onClick={() => void build(data)}>{error ? "Retry brand draft" : "Finish my brand"} <ArrowRight size={16} /></button>
            {system && <button className="byb-textlink" onClick={() => void command("return-to-draft")}>Cancel change</button>}
          </div>}
          {savedAnswers}
        </section>}
        {!guiding && system && discovery && <>
          <div className="byb-chapter-header"><div><h2>Edit your brand</h2><p>{system.idea}</p></div>
            <div className="byb-actions">
              <button className="byb-outline" onClick={() => { setSelectedDraft(true); selectView("Brand Bible"); }}><Eye size={15} /> Read the Brand Bible</button>
              <button className="byb-textlink" disabled={Boolean(busy)} onClick={() => void command("continue-guide")}>Tell us what to change</button>
            </div>
          </div>
            <nav className="byb-chapters" aria-label="Draft chapters">{chapters.map((item) =>
              <button type="button" key={item} aria-pressed={chapter === item} onClick={() => setChapter(item)}>{chapterLabel[item]}</button>)}
            </nav>
            <div className="byb-chapter"><section>
              {sectionList.filter((item) => item.group === chapter).map((item, index) => {
                const entry = system.sections.find((part) => part.id === item.id);
                if (!entry) return null;
                return <details key={item.id} className="byb-section" open={index === 0 || undefined}>
                  <summary>{item.title}</summary><p>{entry.text}</p><blockquote>{entry.example}</blockquote>
                  <MeaningNote meaning={entry.meaning} axis={discovery.axis} />
                  <Sources records={discovery.sources.filter(({ id }) => entry.sourceIds.includes(id))} />
                  {foundation && <SectionEdit section={item.id} text={entry.text} example={entry.example} purpose={item.id === "purpose" ? system : undefined} busy={Boolean(busy)} onSave={(details) => command("edit-section", details)} onRevise={(note) => command("draft-system", { section: item.id, note }, data.revision, "Revising this section…")} />}
                </details>;
              })}
            </section><aside className="byb-chapter-aside">
              <Artwork theme={system.theme} name={system.name} preview={system.faces.find((item) => item.face === direction?.focus)?.preview || system.faces[0].preview} image={image} compose />
              <div><strong>{chapter === "Identity" ? "Visual direction" : "Creative direction"}</strong><p>{system.theme.direction}</p></div>
            </aside></div>
        </>}
      </>}

      {["Brand Bible", "Visual guidelines", "Semantic Cube"].includes(currentView) && <>
        {system && currentView === "Brand Bible" && <div className="byb-result-actions">
          <button className="byb-outline" disabled={guiding || Boolean(busy)} onClick={() => void rewriteFromAnswers()}><Sparkles size={15} /> Rebuild draft from saved answers</button>
        </div>}
        {draftReady && (approved || canApprove) && <div className="byb-result-actions">
          {approved && <div className="byb-version-toggle" aria-label="Brand version">
            <button aria-pressed={!showDraft} onClick={() => setSelectedDraft(false)}>Approved v{approved.version}</button>
            <button aria-pressed={showDraft} onClick={() => setSelectedDraft(true)}>Draft</button>
          </div>}
          {canApprove && <div className="byb-actions">
            <button className="byb-outline" onClick={() => selectView("Studio")} disabled={guiding || Boolean(busy)}>Edit draft</button>
            <button className="byb-primary" disabled={guiding || Boolean(busy)} onClick={() => system?.checks.length ? setApproving(true) : void approve()}><Check size={16} /> Approve brand</button>
          </div>}
        </div>}
        {readingSystem && readingAxis ? <>
          {currentView !== "Semantic Cube" && <div className="byb-export-row">
            <button type="button" className="byb-primary" disabled={Boolean(busy)} onClick={() => setPresenting(true)}><Presentation size={15} /> Open the brand deck</button>
          </div>}
          {presenting && <Suspense fallback={null}><BrandDeck system={readingSystem} workspace={workspace} belief={readingFoundation?.belief} version={readingVersion}
            artwork={artwork || undefined} urlFor={urlFor} generated={generated} answers={showDraft ? [] : approved?.checks} onClose={() => setPresenting(false)} notify={notify} /></Suspense>}
          {approving && system && <ApprovalChecks questions={system.checks} busy={Boolean(busy)} onCancel={() => setApproving(false)} onApprove={(answers) => void approve(answers)} />}
          {currentView === "Brand Bible" && <BibleReader onEdit={canEdit ? editEntry : undefined} busy={Boolean(busy)} system={readingSystem} workspace={workspace} belief={readingFoundation?.belief} sources={readingSources || []} image={image} logo={logo} version={readingVersion} onGuidelines={() => selectView("Visual guidelines")} />}
          {currentView === "Visual guidelines" && <BrandVisualGuide system={readingSystem} workspace={workspace} onBrand={() => selectView(SOURCES)}
            artwork={artwork || undefined} urlFor={urlFor} generated={generated} generating={Boolean(busy)} artworkStatus={artworkStatus} onGenerate={createArtwork}
            notify={notify} onAddLogo={async (suggestion) => {
              const result = await command("add-logo-variant", { name: suggestion.name, usage: suggestion.usage, dataUrl: suggestion.dataUrl }, data.revision, "Adding the logo…");
              if (result) notify(`${suggestion.name} added to the brand.`);
              return result;
            }}
            layouts={layouts} onDesign={async (index, request) => {
              const response = await apiFetch("/api/brand-builder", { method: "POST", body: JSON.stringify({ projectId: workspace.id, action: "design-mockup", version: readingVersion, index, ...request }) });
              const result = await response.json().catch(() => null);
              if (!response.ok) throw new Error(result?.error || "This mock-up could not be designed.");
              return result?.layout || null;
            }}
            styleReference={data.styleReference || ""} onStyle={(value) => command("set-style", { value }, data.revision, "Saving the style…")}
            library={showDraft ? library : []} onPickPicture={(index, referenceId) => command("set-study-picture", { index, referenceId }, data.revision, "Changing the picture…")}
            choices={data.artChoices} onChoose={(index, style) => command("choose-artwork", { index, style })}
            onEdit={canEdit ? editEntry : undefined} hiddenReferences={data.hiddenReferences} answers={showDraft ? [] : approved?.checks}
            onAddReference={(url, label) => command("add-reference", { url, label })} onRemoveReference={(url) => command("remove-reference", { url })}
            onAdoptLogo={async (index, jobId) => {
              if (await command("adopt-logo", { version: readingVersion, index, jobId }, data.revision, "Saving primary logo…")) notify("Primary logo saved in Brand.");
            }} />}
          {currentView === "Semantic Cube" && <Cube key={`${showDraft ? "draft" : approved.version}-${readingSystem.idea}`} system={readingSystem} axis={readingAxis} foundation={readingFoundation} image={image} initialFace={showDraft ? direction?.focus : data.focus.find((item) => item.version === approved.version && item.context === "Default")?.face}
            applied={showDraft ? [] : data.focus.filter((item) => item.version === approved.version)}
            editable={!showDraft} busy={Boolean(busy)} onApply={(face, context, reason) => command("focus", { face, context, reason, version: approved?.version })} />}
        </> : <EmptyState title={currentView} action={() => selectView("Studio")}>Finish the questions in Studio to build your brand.</EmptyState>}
      </>}
      {currentView === "Memory" && <MemoryPanel lessons={data.memory} history={data.history} focusHistory={data.focusHistory || []} busy={Boolean(busy)} onSave={(details) => command("remember", details)} onForget={(id) => command("forget", { id })} />}
    </div>}
  </div>;
}

function EmptyState({ title, children, action }: { title: string; children: ReactNode; action: () => void }) {
  return <section className="byb-empty"><ScrollText size={28} aria-hidden="true" /><h2>{title}</h2><p>{children}</p><button className="byb-primary" onClick={action}>Open Studio <ArrowRight size={15} /></button></section>;
}

function Sources({ records }: { records: BrandSourceRecord[] }) {
  return records.length ? <ul className="byb-sources">{records.map((record) => {
    const url = brandSourceUrl(record.url);
    return <li key={record.id}>{url ? <a href={url} target="_blank" rel="noreferrer">{record.label || "Open source"} <ArrowUpRight size={12} /></a> : <span>{record.label}</span>}</li>;
  })}</ul> : null;
}

function SectionEdit({ section, text, example, purpose, busy, onSave, onRevise }: { section: string; text: string; example: string; purpose?: Pick<BrandSystem, "mission" | "manifesto">; busy: boolean; onSave: (details: Record<string, unknown>) => Promise<unknown>; onRevise: (note: string) => Promise<unknown> }) {
  const [mode, setMode] = useState<"revise" | "edit" | "">("");
  const [content, setContent] = useState(text);
  const [sample, setSample] = useState(example);
  const [note, setNote] = useState("");
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const result = mode === "edit" ? await onSave({ section, text: content, example: sample, reason: note, mission: fields.get("mission"), manifesto: fields.get("manifesto") }) : await onRevise(note);
    if (result) { setMode(""); setNote(""); }
  };
  return <div className="byb-inline-edit">
    {mode ? <form onSubmit={(event) => void save(event)}>
      {mode === "edit" && <>
        {purpose && <>
          <label className="byb-field"><span>Mission</span><textarea name="mission" rows={2} maxLength={300} defaultValue={purpose.mission || ""} /></label>
          <label className="byb-field"><span>Manifesto</span><textarea name="manifesto" rows={5} maxLength={4000} defaultValue={purpose.manifesto || ""} /></label>
        </>}
        <label className="byb-field"><span>Text</span><textarea rows={4} value={content} onChange={(event) => setContent(event.target.value)} required /></label>
        <label className="byb-field"><span>Example</span><textarea rows={2} value={sample} onChange={(event) => setSample(event.target.value)} required /></label>
      </>}
      <label className="byb-field"><span>{mode === "edit" ? "Why this works · optional, remembered for this brand" : "What should change?"}</span><textarea rows={2} value={note} onChange={(event) => setNote(event.target.value)} required={mode === "revise"} /></label>
      <div className="byb-actions"><button disabled={busy} className="byb-primary">{mode === "edit" ? "Save correction" : "Revise section"}</button><button className="byb-outline" type="button" onClick={() => setMode("")}>Cancel</button></div>
    </form> : <div className="byb-actions"><button className="byb-textlink" disabled={busy} onClick={() => setMode("revise")}><Sparkles size={14} /> Ask for a change</button>
      <button className="byb-textlink" disabled={busy} onClick={() => { setContent(text); setSample(example); setMode("edit"); }}><Pencil size={13} /> Edit</button></div>}
  </div>;
}

// Choices the writer could not settle from the sources. The owner answers in a sentence or sets the
// question aside; answers are used by the next draft.
function OpenDecisions({ decisions, logos, busy, onAnswer }: { decisions: NonNullable<BrandSystem["openDecisions"]>; logos: { id: string; name: string; url: string; usage: string }[]; busy: boolean; onAnswer: (id: string, answer: string) => Promise<unknown> }) {
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const colors = (text: string) => [...new Set(text.match(/#[\da-f]{6}\b/gi) || [])];
  return <section className="byb-decisions" aria-label="Open decisions">
    <h2>Decisions only you can make</h2>
    <p>Your creative director left these open instead of guessing. Pick an option or answer in a sentence, or set a question aside.</p>
    {decisions.map(({ id, area, question, why, options = [] }) => {
      // What the question is about is shown beside it: colours as swatches, logos as pictures.
      const swatches = colors(`${question} ${why} ${options.join(" ")}`);
      const choices = options.length ? options : swatches;
      return <form key={id} onSubmit={(event) => { event.preventDefault(); void onAnswer(id, answers[id] || ""); }}>
        <strong><small>{area}</small> {question}</strong>
        {why && <p><b>Why it matters</b> {why}</p>}
        {swatches.length > 0 && <div className="byb-decision-refs">{swatches.map((value) => <figure key={value}><span style={{ background: value }} /><figcaption>{value.toUpperCase()}</figcaption></figure>)}
          {swatches.length > 1 && <figure className="byb-decision-sample">{swatches.map((value) => <span key={value} style={{ color: value }}>Sample text Aa</span>)}<figcaption>As text</figcaption></figure>}</div>}
        {/\blogo|wordmark\b/i.test(question) && logos.length > 0 && <div className="byb-decision-refs">{logos.map((logo) =>
          <figure key={logo.id}><img className={logo.usage === "dark" ? "on-dark" : ""} src={logo.url} alt={logo.name} /><figcaption>{logo.name}</figcaption></figure>)}</div>}
        {choices.length > 0 && <div className="byb-decision-options">{choices.map((option) => <button type="button" key={option} aria-pressed={answers[id] === option}
          onClick={() => setAnswers((current) => ({ ...current, [id]: option }))}>{colors(option).map((value) => <i key={value} style={{ background: value }} />)}{option}</button>)}</div>}
        <label className="byb-field"><span>Your answer</span>
          <input value={answers[id] || ""} maxLength={1200} placeholder={choices.length ? "Pick an option above or write your own" : "Your answer"} onChange={(event) => setAnswers((current) => ({ ...current, [id]: event.target.value }))} /></label>
        <div className="byb-actions"><button className="byb-primary" disabled={busy || !answers[id]?.trim()}>Save answer</button>
          <button type="button" className="byb-textlink" disabled={busy} onClick={() => void onAnswer(id, "")}>Set aside</button></div>
      </form>;
    })}
  </section>;
}

// The "Before it goes out" questions, asked one at a time before a draft is approved. Each can be
// answered or skipped; the answers are saved with the approved version.
function ApprovalChecks({ questions, busy, onCancel, onApprove }: { questions: string[]; busy: boolean; onCancel: () => void; onApprove: (answers: { question: string; answer: string }[]) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<string[]>(() => questions.map(() => ""));
  useEffect(() => { dialog.current?.showModal(); }, []);
  const done = step >= questions.length;
  const given = questions.map((question, index) => ({ question, answer: answers[index].trim() })).filter(({ answer }) => answer);
  const next = (keep: boolean) => {
    if (!keep) setAnswers((current) => current.map((answer, index) => index === step ? "" : answer));
    setStep(step + 1);
  };
  return <dialog ref={dialog} className="byb-approval" aria-label="Before it goes out" onClose={onCancel}>
    {done ? <>
      <h2>Ready to approve</h2>
      <p>{given.length ? `${given.length} of ${questions.length} questions answered. Your answers are saved with this version.` : "You skipped every question. You can still approve."}</p>
      {given.length > 0 && <dl>{given.map(({ question, answer }) => <div key={question}><dt>{question}</dt><dd>{answer}</dd></div>)}</dl>}
      <div className="byb-actions"><button className="byb-primary" disabled={busy} onClick={() => onApprove(given)}><Check size={16} /> Approve brand</button>
        <button className="byb-outline" type="button" onClick={() => setStep(0)}>Review answers</button>
        <button className="byb-outline" type="button" onClick={() => dialog.current?.close()}>Cancel</button></div>
    </> : <form onSubmit={(event) => { event.preventDefault(); next(true); }}>
      <p className="byb-question-count">Before it goes out · Question {step + 1} of {questions.length}</p>
      <h2><label htmlFor="byb-approval-answer">{questions[step]}</label></h2>
      <textarea id="byb-approval-answer" key={step} autoFocus rows={3} maxLength={1200} value={answers[step]} placeholder="Your answer"
        onChange={(event) => setAnswers((current) => current.map((answer, index) => index === step ? event.target.value : answer))} />
      <div className="byb-actions"><button className="byb-primary" disabled={!answers[step].trim()}>Save answer <ArrowRight size={15} /></button>
        <button className="byb-outline" type="button" onClick={() => next(false)}>Skip</button>
        {step > 0 && <button className="byb-outline" type="button" onClick={() => setStep(step - 1)}>Back</button>}
        <button className="byb-textlink" type="button" onClick={() => dialog.current?.close()}>Cancel</button></div>
    </form>}
  </dialog>;
}

interface BibleProps { onEdit?: SaveEntry; busy?: boolean; /** Lays out every chapter one after another, for print. */ allChapters?: boolean; system: BrandSystem; workspace: ProductWorkspace; belief?: string; sources: BrandSourceRecord[]; image?: string; logo?: { url?: string; dark: boolean }; version: number; onGuidelines: () => void }

function BibleReader(props: BibleProps) {
  const [reading, setReading] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (reading) dialog.current?.showModal(); }, [reading]);
  return <>
    <button className="byb-outline byb-read-button" onClick={() => setReading(true)}><Maximize2 size={14} /> Reading view</button>
    {reading ? <dialog ref={dialog} className="byb-reading-mode" aria-label="Brand Bible reading view" onClose={() => setReading(false)}>
      <button className="byb-outline" onClick={() => dialog.current?.close()}><X size={15} /> Close reading view</button>
      <BrandBible {...props} onGuidelines={() => { dialog.current?.close(); props.onGuidelines(); }} />
    </dialog> : <BrandBible {...props} />}
  </>;
}

function BrandBible({ system, workspace, belief, sources, image, logo, version, onGuidelines, onEdit, busy, allChapters }: BibleProps) {
  const edit = { onSave: onEdit, busy };
  const [chapter, setChapter] = useState<typeof chapters[number]>("Foundation");
  const [brokenLogo, setBrokenLogo] = useState<string>();
  const fonts = useSpecimenFonts(system, workspace.brand);
  const palette = publicationPalette(system);
  const style = { ...themeStyle({ ...system.theme, ...palette }), ...(fonts.Display ? { "--byb-display-font": fonts.Display } : {}), ...(fonts.Body ? { fontFamily: fonts.Body } : {}) } as CSSProperties;
  const uniqueCopy = publicationEditor();
  const manifesto = system.manifesto?.trim();
  const headline = uniqueCopy(system.messaging?.primary || system.idea);
  const mission = uniqueCopy(system.mission || belief);
  uniqueCopy(manifesto);
  const nameUse = uniqueCopy(system.messaging?.nameUse);
  const audienceMessages = system.messaging?.audiences.map((message) => ({ ...message, promise: uniqueCopy(message.promise), proof: uniqueCopy(message.proof) }));
  const chapterCopy = new Map(sectionList.map(({ id }) => {
    const section = system.sections.find((item) => item.id === id);
    return [id, section && { ...section, text: uniqueCopy(bibleChapterCopy(id, section.text, palette.palette)), example: bibleChapterCopy(id, section.example, palette.palette) }] as const;
  }));
  return <article className={`byb-bible byb-type-${system.theme.typeStyle} byb-bible-${system.theme.layout} tw:overflow-hidden tw:rounded-2xl`} style={style}>
    <header className="byb-bible-header tw:flex tw:flex-wrap tw:items-center tw:justify-between tw:gap-3">
      {logo?.url && brokenLogo !== logo.url ? <span className={`byb-bible-mark${logo.dark ? " byb-bible-mark--dark" : ""}`}>
        <img src={logo.url} alt={system.name} onError={() => setBrokenLogo(logo.url)} referrerPolicy="no-referrer" />
      </span> : <span>{system.name}</span>}
      <span>Brand Bible · {version ? `Version ${version}` : "Draft"}</span>
    </header>
    <section className="byb-bible-cover">
      <div className="byb-bible-title">
        <h2>{headline}</h2>
        {mission && <div className="byb-bible-mission"><h3>Mission</h3><Editable {...edit} path="mission" value={system.mission || mission} label="Mission"><p>{mission}</p></Editable></div>}
        <a className="byb-bible-link" href={system.manifesto ? "#brand-bible-manifesto" : "#brand-bible-chapters"}>Read the brand <ArrowDown size={16} /></a>
      </div>
      {image ? <Lightbox className="byb-bible-image-box"><img loading="lazy" src={image} alt="Brand cover artwork" className="byb-bible-image" /></Lightbox> : <div className="byb-bible-graphic" aria-hidden="true"><span>{system.name.slice(0, 1)}</span></div>}
    </section>
    {manifesto && <section className="byb-bible-inner byb-bible-manifesto" id="brand-bible-manifesto">
      <h3>Manifesto</h3><Editable {...edit} path="manifesto" value={manifesto} label="Manifesto" />
    </section>}
    {!!audienceMessages?.length && <section className="byb-bible-inner byb-bible-section byb-bible-audience">
      <h3>Message by audience</h3><div className="byb-audience-messages">
        {audienceMessages.map(({ audience, promise, proof, sourceIds }, index) => <article key={audience}><h4>{audience}</h4>
          {promise && <Editable {...edit} path={`messaging.audiences.${index}.promise`} value={system.messaging!.audiences[index].promise} label="Promise"><p>{promise}</p></Editable>}
          {proof && sourceIds.length > 0 && <><Editable {...edit} path={`messaging.audiences.${index}.proof`} value={system.messaging!.audiences[index].proof} label="Proof"><p>{proof}</p></Editable><Sources records={sources.filter(({ id }) => sourceIds.includes(id))} /></>}</article>)}
      </div>
    </section>}
    <div className="byb-bible-inner tw:mx-auto tw:w-full" id="brand-bible-chapters">
      {!allChapters && <nav aria-label="Brand Bible chapters" className="byb-bible-chapters tw:flex tw:flex-wrap tw:gap-3">{chapters.map((item) => <button key={item} aria-pressed={chapter === item} onClick={() => setChapter(item)}>{chapterLabel[item]}</button>)}</nav>}
      <div className="byb-bible-sections tw:grid tw:gap-8">
        {(allChapters ? chapters : [chapter]).map((current) => <Fragment key={current}>
        {allChapters && <h2 className="byb-bible-chapter-title">{chapterLabel[current]}</h2>}
        {current === "Identity" && nameUse && <section className="byb-bible-section"><h3>Written name and wordmark</h3><Editable {...edit} path="messaging.nameUse" value={system.messaging!.nameUse} label="Written name"><p>{nameUse}</p></Editable></section>}
        {sectionList.filter((item) => item.group === current).map((item) => {
        const section = chapterCopy.get(item.id);
        if (!section) return null;
        const { text, example } = section;
        if (!text && !example) return null;
        return <section key={item.id} className="byb-bible-section"><h3>{item.title}</h3><div>
          {text && <Editable {...edit} path={`sections.${item.id}.text`} value={system.sections.find(({ id }) => id === item.id)!.text} label={item.title}><p>{text}</p></Editable>}
          {example && <Editable {...edit} path={`sections.${item.id}.example`} value={system.sections.find(({ id }) => id === item.id)!.example} label="Example"><blockquote>{example}</blockquote></Editable>}
          {item.id === "test" && system.checks.length > 0 && <ol className="byb-bible-checks">{system.checks.map((check) => <li key={check}>{check}</li>)}</ol>}
          <Sources records={sources.filter(({ id }) => section.sourceIds.includes(id))} /></div></section>;
      })}
        </Fragment>)}</div>
      <button className="byb-bible-link" onClick={onGuidelines}>Open visual guidelines <ArrowUpRight size={16} /></button>
    </div>
  </article>;
}

function Cube({ system, axis, foundation, initialFace, applied, image, editable, busy, onApply }: {
  system: BrandSystem; axis: BrandDiscovery["axis"]; foundation?: BrandFoundation; initialFace?: BrandFace; applied: BrandBuilderData["focus"]; image?: string;
  editable: boolean; busy: boolean; onApply: (face: BrandFace, context: string, reason: string) => Promise<unknown>;
}) {
  const [face, setFace] = useState<BrandFace>(initialFace || "both");
  const [word, setWord] = useState("");
  const [context, setContext] = useState("Homepage");
  const [reason, setReason] = useState("");
  const [detail, setDetail] = useState(false);
  const selected = system.faces.find((item) => item.face === face) || system.faces[0];
  const labelFace = (item: BrandFace) => faceTitle(item, axis, system);
  const hypothetical = face === "neither" || face.endsWith("contradiction");
  const contextNames = [...new Set(["Default", "Homepage", "Limited release", ...applied.map((item) => item.context)])];
  const active = applied.find((item) => item.context.trim().toLowerCase() === context.trim().toLowerCase());
  const reading = foundation?.readings.find((entry) => entry.face === face);
  const linkedSections = sectionList.filter((section) => system.sections.some((item) => item.id === section.id && item.meaning?.face === face));
  return <section className="byb-cube-page">
    <div className="byb-cube-header"><h2>Semantic Cube</h2><p>{axis.domain} <span>·</span> {axis.first} ↔ {axis.second}</p></div>
    <div className="byb-cube-grid">
      <div className="byb-cube-stage" style={themeStyle(system.theme)}>
        <div className="byb-cube-perspective" aria-hidden="true"><div className="byb-cube" style={{ transform: rotations[face] }}>
          {faceOrder.map((item, index) => <div key={item} className={`byb-cube-face byb-cube-face-${index} ${item === face ? "chosen" : ""}`}><span>{labelFace(item)}</span></div>)}
        </div></div>
        <div className="byb-face-buttons" aria-label="Cube faces">{faceOrder.map((item) => <button key={item} aria-pressed={item === face} onClick={() => { setFace(item); setWord(""); }}>{labelFace(item)}</button>)}</div>
      </div>
      <div className="byb-cube-reading">
        <small>{relationshipTerms(face, axis)}</small><h3>{labelFace(face)}</h3><p>{selected.story}</p>
        {reading && <details className="byb-meaning-note"><summary>What this means for the product</summary><p>{reading.interpretation}</p><p>{reading.consequence}</p></details>}
        <p className="byb-boundary"><b>{hypothetical ? "What to watch for" : "Boundary"}</b> {selected.boundary}</p>
        {linkedSections.length > 0 && <details className="byb-meaning-note"><summary>Decisions shaped by this reading</summary>
          <ul>{linkedSections.map((section) => <li key={section.id}>{section.title}</li>)}</ul>
        </details>}
      </div>
    </div>
    <SemanticNetwork system={system} axis={axis} face={face} selectedId={word} onSelect={(node) => { setFace(node.face); setWord(node.id); }} />
    <section className="byb-cube-preview"><header><h3>{hypothetical ? "Identity counterexample" : "Identity study with this focus"}</h3>{active && <span className="byb-status"><Check size={14} /> {active.context} uses {labelFace(active.face)}</span>}</header>
      <Artwork theme={system.theme} preview={selected.preview} name={system.name} image={image} />
      {editable && !hypothetical && <div className="byb-apply-focus">
        {detail ? <form onSubmit={async (event) => { event.preventDefault(); if (await onApply(face, context, reason)) { setDetail(false); setReason(""); } }}>
          <div className="byb-actions"><label className="byb-field"><span>Context</span><input list="byb-context-options" required maxLength={80} value={context} onChange={(event) => setContext(event.target.value)} /><datalist id="byb-context-options">{contextNames.map((name) => <option key={name} value={name} />)}</datalist></label>
            <label className="byb-field"><span>Why this focus · optional</span><input value={reason} maxLength={360} onChange={(event) => setReason(event.target.value)} /></label></div>
          <div className="byb-actions"><button className="byb-primary" disabled={busy || !context.trim()}>Save focus</button><button className="byb-outline" type="button" onClick={() => setDetail(false)}>Cancel</button></div>
        </form> : <button className="byb-primary" onClick={() => setDetail(true)} disabled={busy}><Compass size={16} /> Use this focus</button>}
      </div>}
    </section>
    {!!applied.length && <section className="byb-focus-history"><h3>Approved contexts</h3>{applied.map((item) => <button key={item.context} className={context === item.context ? "active" : ""} onClick={() => { setFace(item.face); setWord(""); setContext(item.context); }}>
      <strong>{item.context}</strong><span>{labelFace(item.face)} · {item.reason}</span><small>{item.author} · {new Date(item.at).toLocaleDateString()}</small>
    </button>)}</section>}
  </section>;
}

function MemoryPanel({ lessons, history, focusHistory, busy, onSave, onForget }: { lessons: BrandLesson[]; history: BrandBuilderData["history"]; focusHistory: BrandBuilderData["focus"]; busy: boolean; onSave: (input: Record<string, unknown>) => Promise<unknown>; onForget: (id: string) => Promise<unknown> }) {
  const [edit, setEdit] = useState<Partial<BrandLesson> | null>(null);
  return <section className="byb-admin"><div className="byb-chapter-header"><div><h2>Editorial memory</h2><p>Examples and judgments the assistant can reuse for this project.</p></div>
    <button className="byb-primary" disabled={busy} onClick={() => setEdit({ verdict: "avoid" })}><Plus size={16} /> Add an example</button></div>
    {edit && <form className="byb-edit-panel" onSubmit={async (event) => { event.preventDefault(); if (await onSave({ ...edit })) setEdit(null); }}>
      <div className="byb-actions"><label className="byb-field"><span>Judgment</span><select value={edit.verdict || "avoid"} onChange={(event) => setEdit({ ...edit, verdict: event.target.value as BrandLesson["verdict"] })}><option value="avoid">Avoid</option><option value="keep">Keep</option></select></label>
        <label className="byb-field"><span>Section</span><select value={edit.section || ""} onChange={(event) => setEdit({ ...edit, section: event.target.value })}><option value="">Whole brand</option>{sectionList.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>
        <label className="byb-field"><span>Context · optional</span><input value={edit.context || ""} maxLength={80} onChange={(event) => setEdit({ ...edit, context: event.target.value })} placeholder="For example, Homepage" /></label>
      </div>
      <label className="byb-field"><span>Example</span><textarea rows={3} required maxLength={2200} value={edit.example || ""} onChange={(event) => setEdit({ ...edit, example: event.target.value })} /></label>
      <label className="byb-field"><span>Why</span><textarea rows={2} required maxLength={800} value={edit.reason || ""} onChange={(event) => setEdit({ ...edit, reason: event.target.value })} /></label>
      <div className="byb-actions"><button className="byb-primary" disabled={busy}>Save feedback</button><button className="byb-outline" type="button" onClick={() => setEdit(null)}>Cancel</button></div>
    </form>}
    {lessons.length ? <div className="byb-lesson-list">{lessons.map((lesson) => <article key={lesson.id}>
      <span className={`byb-lesson-${lesson.verdict}`}>{lesson.verdict === "keep" ? "Keep" : "Avoid"}</span>
      <div><small>{sectionList.find((item) => item.id === lesson.section)?.title || "Whole brand"}{lesson.context && ` · ${lesson.context}`}</small><blockquote>{lesson.example}</blockquote><p>{lesson.reason}</p></div>
      <div className="byb-actions"><button className="byb-outline" aria-label="Edit feedback" disabled={busy} onClick={() => setEdit(lesson)}><Pencil size={15} /></button><button className="byb-outline" aria-label="Remove feedback" disabled={busy} onClick={() => { if (window.confirm("Remove this example from the brand’s memory?")) void onForget(lesson.id); }}><Trash2 size={15} /></button></div>
    </article>)}</div> : <p className="byb-empty-memory">When you explain why a correction works, the assistant saves that judgment here.</p>}
    {!!history.length && <section className="byb-focus-history"><h3>Brand approvals</h3>{history.map((item) => <div key={item.version}><strong>Version {item.version}</strong><span>{item.idea}</span><small>{item.by} · {new Date(item.at).toLocaleDateString()}</small></div>)}</section>}
    {!!focusHistory.length && <section className="byb-focus-history"><h3>Focus decisions</h3>{focusHistory.map((item) => <div key={`${item.context}-${item.at}`}><strong>{item.context} · v{item.version}</strong><span>{item.reason}</span><small>{item.author} · {new Date(item.at).toLocaleDateString()}</small></div>)}</section>}
  </section>;
}
