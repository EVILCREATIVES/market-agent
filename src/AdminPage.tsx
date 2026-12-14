import { useEffect, useId, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowRight, Check, CircleAlert, History, LoaderCircle, LockKeyhole, RotateCcw, ShieldCheck, Zap } from "lucide-react";
import { apiFetch } from "./auth";
import AdminInsights from "./AdminInsights";
import BrandLogo from "./BrandLogo";
import sections from "./operational/brand-builder-sections.json";
import type { BrandMethod } from "./operational/brand-builder-types";
import { adminWorkflows, creativeInputs, type CreativePreviewKind, type WorkTask } from "./admin-workflows";
import "./admin.css";

type Provider = "openai" | "google" | "anthropic";
type ModelSettings = Partial<Record<Provider, string>> & { preferred?: Provider; maxTokens?: number; effort?: "low" | "medium" | "high"; quality?: string; resolution?: string; durationSeconds?: number };
type MediaControl = { label: string; default: string | number; options?: string[]; min?: number; max?: number };
type MediaControlKey = "quality" | "resolution" | "durationSeconds";
type OfferedModels = Partial<Record<Provider, string[]>>;
type Settings = { prompts?: Record<string, string>; models?: Record<string, ModelSettings>; behavior?: Record<string, boolean | number> };
type PromptEntry = { id: string; group: string; label: string; template: string; variables: string[]; assembled: boolean };
type ModelEntry = { id: string; group: string; label: string; defaults: Partial<Record<Provider, string>>; providerOrder: Provider[]; available: Provider[]; media: boolean; parallel: boolean; reasoning: boolean; controls?: Partial<Record<MediaControlKey, MediaControl>> };
type BehaviorEntry = { id: string; group: string; label: string; default: boolean | number; min?: number; max?: number };
type Revision = { revision: number; publishedAt: string; custom?: { prompts: number; models: number; rules: number } };
type Configuration = {
  revision: number; settings: Settings; history: Revision[]; methods: BrandMethod[];
  catalog: { prompts: PromptEntry[]; models: ModelEntry[]; behaviors: BehaviorEntry[]; accessMode: string };
};
const tabs = [{ id: "models", label: "Models" }, ...adminWorkflows, { id: "history", label: "History" }, { id: "people", label: "Users & activity" }];
// Fast, lower-cost tiers. The overview flags them so a quality-critical route is never on one by accident.
const fastTier = /flash|flare|lite|mini|luna|haiku/i;
const modelNotes: Record<string, string> = {
  "assistant.setup": "Used for setup help when an analysis connection is missing.",
  "assistant.utility": "Starts simple edits. The main workspace edit route handles a failed attempt.",
  "linkedin.extract": "Runs after a Gemini search. The OpenAI search returns the verified links in one request.",
  "sector.searchFallback": "Used when discovery needs another attempt and this model differs from the initial OpenAI model.",
  sector_expertise: "With automatic routing, analysis starts with the provider that found the evidence.",
  "media.vectorAuthor": "Used when native SVG generation is unavailable.",
  "panel.review": "Each available reviewer runs independently when balanced review is selected.",
};
const accessLabels: Record<string, string> = { byok: "Your connected API keys", managed: "Managed text plan", trial: "Demo access", expired: "Setup access" };

const providerNames: Record<Provider, string> = { openai: "OpenAI", google: "Gemini", anthropic: "Claude" };

async function adminFetch<T>(body?: object): Promise<T> {
  const response = await apiFetch("/api/admin", {
    method: body ? "POST" : "GET", body: body ? JSON.stringify(body) : undefined, cache: "no-store",
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(result.error || "Admin settings are currently unavailable."), { status: response.status });
  return result as T;
}

export default function AdminPage() {
  const [config, setConfig] = useState<Configuration>();
  const [draft, setDraft] = useState<Settings>({});
  const [tab, setTab] = useState(() => {
    const requested = new URLSearchParams(window.location.search).get("workflow");
    if (requested === "sections") return "brand-builder";
    return tabs.some(({ id }) => id === requested) ? requested! : "models";
  });
  const [taskId, setTaskId] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get("workflow") === "sections" ? "chapters" : params.get("task") || "";
  });
  const [offered, setOffered] = useState<OfferedModels>({});
  const [methodEdits, setMethodEdits] = useState<Record<string, BrandMethod>>({});
  const workflow = adminWorkflows.find(({ id }) => id === tab);
  const tasks = workflow?.tasks.filter(({ inactive }) => !inactive) || [];
  const task = tasks.find(({ id }) => id === taskId) || tasks[0];
  const [loading, setLoading] = useState(true);
  const [locked, setLocked] = useState(false);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [restore, setRestore] = useState<number>();
  const dirty = Boolean(config && JSON.stringify(config.settings) !== JSON.stringify(draft));
  const hasChapterEdits = Object.keys(methodEdits).length > 0;

  function selectWorkflow(id: string, task?: string) {
    setTab(id);
    setTaskId(task || "");
    setRestore(undefined);
    const url = new URL(window.location.href);
    url.searchParams.set("workflow", id);
    if (task) url.searchParams.set("task", task);
    else url.searchParams.delete("task");
    window.history.replaceState(null, "", url);
  }

  function receive(data: Configuration) {
    setConfig(data);
    setDraft(data.settings);
    setLocked(false);
  }

  function showError(cause: unknown) {
    if ((cause as { status?: number })?.status === 423) setLocked(true);
    else setError(cause instanceof Error ? cause.message : "The request could not be completed.");
  }

  useEffect(() => {
    let active = true;
    void adminFetch<Configuration>().then((data) => { if (active) receive(data); })
      .catch((cause) => { if (active) showError(cause); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  const unlocked = Boolean(config) && !locked;
  useEffect(() => {
    if (!unlocked) return;
    let active = true;
    // The provider listings only feed suggestions, so a failed lookup leaves the fields as free text.
    void adminFetch<{ models: OfferedModels }>({ action: "list-models" }).then(({ models }) => { if (active) setOffered(models); }).catch(() => undefined);
    return () => { active = false; };
  }, [unlocked]);

  useEffect(() => {
    if (!dirty && !hasChapterEdits) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, hasChapterEdits]);

  async function perform(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    setMessage("");
    try { await work(); } catch (cause) { showError(cause); } finally { setBusy(false); }
  }

  async function unlock(event: FormEvent) {
    event.preventDefault();
    await perform(async () => {
      try { await adminFetch({ action: "unlock", password }); } finally { setPassword(""); }
      const current = await adminFetch<Configuration>();
      if (dirty && current.revision === config?.revision) {
        setConfig(current);
        setLocked(false);
      } else receive(current);
    });
  }

  async function publish() {
    if (!config || !dirty) return;
    await perform(async () => {
      const next = await adminFetch<Pick<Configuration, "revision" | "settings" | "history">>({
        action: "publish", revision: config.revision, settings: draft,
      });
      receive({ ...config, ...next });
      setMessage("Published. New work uses this configuration.");
    });
  }

  async function restoreRevision(revision: number) {
    if (!config) return;
    await perform(async () => {
      const next = await adminFetch<Pick<Configuration, "revision" | "settings" | "history">>({
        action: "restore", revision: config.revision, restoreRevision: revision,
      });
      receive({ ...config, ...next });
      setRestore(undefined);
      setMessage(revision ? "Restored revision " + revision + "." : "Restored the built-in defaults.");
    });
  }

  return <main className="ma-admin">
    <header className="ma-admin-top">
      <a className="ma-admin-brand" href="/"><BrandLogo /><span>Market Agent</span></a>
      <a className="ma-admin-back" href="/"><ArrowLeft size={16} /> Workspace</a>
    </header>
    {loading ? <p className="ma-admin-loading" role="status"><LoaderCircle className="spin" size={20} /> Opening admin…</p>
      : locked ? <form className="ma-admin-lock" onSubmit={(event) => void unlock(event)}>
        <span className="ma-admin-lock-icon"><LockKeyhole size={22} /></span>
        <h1>Unlock admin</h1>
        <label>Admin password<input autoComplete="current-password" type="password" value={password} onChange={(event) => setPassword(event.target.value)} maxLength={128} required autoFocus /></label>
        {error && <p className="ma-admin-error" role="alert">{error}</p>}
        <button disabled={busy || !password}>{busy ? "Unlocking…" : "Unlock admin"}</button>
      </form>
      : !config ? <section className="ma-admin-lock"><ShieldCheck size={22} /><h1>Admin</h1><p role="alert">{error}</p><a href="/">Back to workspace</a></section>
      : <div className="ma-admin-main">
        <div className="ma-admin-title"><div><h1>AI Admin</h1><p>Models shows every route at a glance. Open a workflow to edit what each step is told to do.</p></div>
          <div className="ma-admin-actions">
            <button type="button" className="secondary" onClick={() => void perform(async () => { await adminFetch({ action: "lock" }); setLocked(true); })} disabled={busy}><LockKeyhole size={15} /> Lock</button>
            <button type="button" onClick={() => void publish()} disabled={!dirty || busy}>{busy ? "Working…" : "Publish changes"}</button>
          </div>
        </div>
        <nav className="ma-admin-tabs" aria-label="Workflows">{tabs.map(({ id, label }) => <button type="button" key={id} className={id === tab ? "active" : ""} aria-current={id === tab ? "page" : undefined} onClick={() => selectWorkflow(id)}>{label}</button>)}</nav>
        <div className="ma-admin-state"><span>{dirty ? "Unpublished workflow changes" : config.revision ? "Published revision " + config.revision : "Built-in configuration is active"}</span>{dirty && <button className="secondary" type="button" disabled={busy} onClick={() => setDraft(config.settings)}>Discard workflow edits</button>}</div>
        {error && <p className="ma-admin-error" role="alert"><CircleAlert size={17} /> {error}</p>}
        {message && <p className="ma-admin-success" role="status"><Check size={17} /> {message}</p>}
        {tab === "models" && <ModelsOverview catalog={config.catalog} published={config.settings} draft={draft} setDraft={setDraft} offered={offered} onOpen={selectWorkflow} />}
        {workflow && task && <>
          <TabRow label={workflow.label + " tasks"} items={tasks} selected={task.id} onSelect={(id) => selectWorkflow(workflow.id, id)} />
          {!task.view && <TaskEditor key={task.id} task={task} catalog={config.catalog} published={config.settings} draft={draft} setDraft={setDraft} requestUnlock={showError} offered={offered} />}
        </>}
        {task?.view === "chapters" && <MethodEditor methods={config.methods} busy={busy} edits={methodEdits} setEdits={setMethodEdits}
          published={config.settings} catalog={config.catalog}
          onEditPrompt={() => selectWorkflow("brand-builder", "bible")}
          onSave={(method) => perform(async () => {
            const result = await adminFetch<{ methods: BrandMethod[] }>({ action: "save-method", ...method });
            setConfig((current) => current && { ...current, methods: result.methods });
            setMethodEdits((current) => changed(current, method.section));
            setMessage("Chapter guidance published for future Brand Bible drafts.");
          })} />}
        {tab === "people" && <AdminInsights fetcher={adminFetch} onError={showError} />}
        {tab === "history" && <section className="ma-admin-card ma-admin-history">
          <h2><History size={20} /> Configuration history</h2>
          <p>Restoring a revision republishes its prompts, routing, and automatic rules. Chapter guidance keeps its own version per chapter.</p>
          {([...config.history, { revision: 0, publishedAt: "" }] as Revision[]).map(({ revision, publishedAt, custom }) => <div key={revision}>
            <span><strong>{revision ? `Revision ${revision}` : "Built-in defaults"}</strong>{publishedAt && <small>{new Date(publishedAt).toLocaleString()}</small>}
              {custom && <small>{[[custom.prompts, "edited prompt"], [custom.models, "custom model route"], [custom.rules, "changed rule"]].filter(([count]) => count).map(([count, label]) => `${count} ${label}${count === 1 ? "" : "s"}`).join(" · ") || "Same as the built-in defaults"}</small>}</span>
            {revision === config.revision ? <small>Current</small> : restore === revision
              ? <div className="ma-admin-actions"><button type="button" onClick={() => void restoreRevision(revision)} disabled={busy || dirty}>Confirm restore</button><button type="button" className="secondary" onClick={() => setRestore(undefined)}>Cancel</button></div>
              : <button type="button" className="secondary" onClick={() => setRestore(revision)} disabled={busy || dirty}>Restore</button>}
          </div>)}
        </section>}
      </div>}
  </main>;
}

function changed<T>(values: Record<string, T> | undefined, id: string, value?: T) {
  const result = { ...values };
  if (value === undefined) delete result[id];
  else result[id] = value;
  return result;
}

function TabRow({ label, items, selected, onSelect }: { label: string; items: { id: string; label: string }[]; selected: string; onSelect: (id: string) => void }) {
  return <nav className="ma-admin-task-tabs" aria-label={label}>{items.map(({ id, label }) => <button key={id} type="button"
    className={selected === id ? "active" : ""} aria-current={selected === id ? "page" : undefined} onClick={() => onSelect(id)}>{label}</button>)}</nav>;
}

type Catalog = Configuration["catalog"];
type SetDraft = React.Dispatch<React.SetStateAction<Settings>>;

function effectiveModels(entry: ModelEntry, settings: ModelSettings) {
  const order = settings.preferred ? [settings.preferred, ...entry.providerOrder.filter((provider) => provider !== settings.preferred)] : entry.providerOrder;
  const available = order.filter((provider) => entry.available.includes(provider));
  return (entry.parallel || entry.id === "sector_expertise" && !settings.preferred ? available : available.slice(0, 1))
    .map((provider) => ({ provider, name: settings[provider] || entry.defaults[provider] || "" }));
}

function ModelInUse({ entry, published, draft, inactive }: { entry: ModelEntry; published: ModelSettings; draft?: ModelSettings; inactive?: boolean }) {
  const models = inactive ? [] : effectiveModels(entry, published);
  const pending = draft && effectiveModels(entry, draft);
  const changed = !inactive && pending && JSON.stringify(models) !== JSON.stringify(pending);
  return <div className="ma-admin-route">
    <h4>{entry.label}</h4>
    {models.length ? <ul>{models.map(({ provider, name }) => <li key={provider}><span>{providerNames[provider]}</span><code>{name}</code></li>)}</ul>
      : <p>{inactive ? "Inactive in the current app." : "No available model for this account."}</p>}
    {!inactive && published.preferred && !entry.available.includes(published.preferred) && <small>{providerNames[published.preferred]} is the preferred provider and has no available connection for this task.</small>}
    {modelNotes[entry.id] && <small>{modelNotes[entry.id]}</small>}
    {changed && pending.length > 0 && <small className="ma-admin-pending">After publishing {pending.map(({ name }) => name).join(" · ")}</small>}
  </div>;
}

function TaskEditor({ task, catalog, published, draft, setDraft, requestUnlock, offered }: { task: WorkTask; catalog: Catalog; published: Settings; draft: Settings; setDraft: SetDraft; requestUnlock: (cause: unknown) => void; offered: OfferedModels }) {
  const prompts = task.prompts.flatMap((id) => catalog.prompts.find((entry) => entry.id === id) || []);
  const models = (task.models || []).flatMap((id) => catalog.models.find((entry) => entry.id === id) || []);
  const [promptId, setPromptId] = useState(prompts[0]?.id || "");
  const prompt = prompts.find(({ id }) => id === promptId) || prompts[0];
  const [modelId, setModelId] = useState(models[0]?.id || "");
  const model = models.find(({ id }) => id === modelId) || models[0];
  const rules = catalog.behaviors.filter(({ id }) => task.rules?.includes(id));
  return <div className="ma-admin-workflow">
    <header className="ma-admin-task-intro"><h2>{task.label}</h2><p>{task.purpose}</p></header>
    {models.length > 0 && <section className="ma-admin-card ma-admin-active">
      <div className="ma-admin-editor-header"><h3>Model in use</h3><small>{accessLabels[catalog.accessMode] || "Account routing"}</small></div>
      <div className="ma-admin-routes">{models.map((entry) => <ModelInUse key={entry.id} entry={entry} published={published.models?.[entry.id] || {}} draft={draft.models?.[entry.id] || {}} inactive={task.inactive} />)}</div>
      {model && <details className="ma-admin-disclosure" open={models.some(({ media }) => media) || undefined}>
        <summary>Change models and generation settings</summary>
        {models.length > 1 && <TabRow label="Model routes" items={models} selected={model.id} onSelect={setModelId} />}
        <ModelEditor key={model.id} entry={model} value={draft.models?.[model.id] || {}} requestUnlock={requestUnlock} offered={offered} onChange={(value) => setDraft((current) => ({
          ...current, models: changed(current.models, model.id, Object.keys(value).length ? value : undefined),
        }))} />
      </details>}
    </section>}
    {task.creative && <CreativePreview creative={task.creative} settings={draft} requestUnlock={requestUnlock} />}
    {prompt && <section className="ma-admin-card">
      <div className="ma-admin-editor-header"><div><h3>{models.length ? "Prompts" : "Interview text"}</h3>
        {models.length > 0 && <p>The system prompt defines the model’s role and behavior. Task prompts give it the brief and project inputs.</p>}</div></div>
      <TabRow label="Prompt tabs" items={prompts.map((entry) => ({ id: entry.id, label: promptTabLabel(entry) }))} selected={prompt.id} onSelect={setPromptId} />
      <PromptEditor key={prompt.id} entry={prompt} value={draft.prompts?.[prompt.id] ?? prompt.template} settings={draft} requestUnlock={requestUnlock} onChange={(value) => setDraft((current) => ({
        ...current, prompts: changed(current.prompts, prompt.id, value === prompt.template ? undefined : value),
      }))} />
    </section>}
    {rules.length > 0 && <RuleSettings entries={rules} draft={draft} setDraft={setDraft} />}
  </div>;
}

const systemLabels: Record<string, string> = {
  "assistant.replySystem": "System prompt", "assistant.editSystem": "System prompt", "assistant.setupSystem": "System prompt",
  "shared.operator": "Shared system prompt", "studio.identityPrinciples": "Shared brand principles",
  "studio.composeFoundation": "System prompt", "studio.composeBible": "System prompt", "studio.composeGuidelines": "System prompt",
  "studio.composeCube": "System prompt", "studio.composeRevision": "System prompt",
  "campaign.deliverySystem": "System prompt", "campaign.newsletterSystem": "System prompt",
  "campaign.invitationSystem": "Draft system prompt", "campaign.invitationEditSystem": "Revision system prompt",
  "media.campaignArtwork": "Image brief", "studio.artwork": "Visual study brief", "studio.logoConcept": "Logo brief",
};
function promptTabLabel(entry: PromptEntry) { return systemLabels[entry.id] || entry.label; }

function PromptEditor({ entry, value, settings, requestUnlock, onChange }: {
  entry: PromptEntry; value: string; settings: Settings; requestUnlock: (cause: unknown) => void; onChange: (value: string) => void;
}) {
  const label = promptTabLabel(entry);
  const isQuestion = entry.id.startsWith("studio.question.");
  return <div className="ma-admin-prompt-body">
    <div className="ma-admin-editor-header"><h4>{label}</h4>
      <button type="button" className="secondary" onClick={() => onChange(entry.template)} disabled={value === entry.template}><RotateCcw size={15} /> Reset to default</button>
    </div>
    <label className="ma-admin-field">{isQuestion ? "Question shown to the creator" : "Editable text"}
      <textarea rows={isQuestion ? 3 : Math.min(18, Math.max(8, value.split("\n").length + 2))} maxLength={24000} spellCheck={false} value={value} onChange={(event) => onChange(event.target.value)} />
    </label>
    {!!entry.variables.length && <details className="ma-admin-variables"><summary>Inputs the app fills in</summary>
      <p>Keep these placeholders while editing so Market Agent can fill them in.</p>
      <dl>{entry.variables.map((name) => <div key={name}><dt><code>{`[[${name}]]`}</code></dt><dd>{creativeInputs[name] || name.replace(/([a-z])([A-Z])/g, "$1 $2")}</dd></div>)}</dl>
    </details>}
    {entry.assembled && <SystemPromptPreview id={entry.id} settings={settings} requestUnlock={requestUnlock} />}
  </div>;
}

function SystemPromptPreview({ id, settings, requestUnlock }: { id: string; settings: Settings; requestUnlock: (cause: unknown) => void }) {
  const [text, setText] = useState("");
  const [previewSettings, setPreviewSettings] = useState<Settings>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function assemble() {
    setBusy(true);
    setError("");
    try {
      const result = await adminFetch<{ input: string }>({ action: "preview-system", id, prompts: settings.prompts, behavior: settings.behavior });
      setText(result.input);
      setPreviewSettings(settings);
    } catch (cause) {
      if ((cause as { status?: number }).status === 423) requestUnlock(cause);
      else setError(cause instanceof Error ? cause.message : "The system prompt could not be assembled.");
    } finally { setBusy(false); }
  }
  return <div className="ma-admin-prompt-body">
    <div className="ma-admin-actions"><button className="secondary" type="button" disabled={busy} onClick={() => void assemble()}>
      {busy ? "Assembling…" : text ? "Refresh full system prompt" : "Show full system prompt"}
    </button>{text && <button className="secondary" type="button" onClick={() => setText("")}>Hide</button>}</div>
    {error && <p className="ma-admin-error" role="alert">{error}</p>}
    {text && <>
      {previewSettings !== settings && <p>Refresh the preview to include your latest edits.</p>}
      <pre className="ma-admin-preview">{text}</pre>
    </>}
  </div>;
}

type SamplePrompt = { input: string; fallback?: Record<"openai" | "google", { input: string; instructions?: string }> };

function CreativePreview({ creative, settings, requestUnlock }: { creative: NonNullable<WorkTask["creative"]>; settings: Settings; requestUnlock: (cause: unknown) => void }) {
  const [kind, setKind] = useState<CreativePreviewKind>(creative.samples[0].id);
  const [preview, setPreview] = useState<{ kind: CreativePreviewKind; prompts: Settings["prompts"]; output: SamplePrompt }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function assemble() {
    setBusy(true);
    setError("");
    try {
      const output = await adminFetch<SamplePrompt>({ action: "preview-creative", kind, prompts: settings.prompts });
      setPreview({ kind, prompts: settings.prompts, output });
    } catch (cause) {
      if ((cause as { status?: number }).status === 423) requestUnlock(cause);
      else setError(cause instanceof Error ? cause.message : "The sample could not be assembled.");
    } finally { setBusy(false); }
  }
  const output = preview?.kind === kind && preview.output;
  return <section className="ma-admin-card">
    <h3>How the prompt is built</h3>
    <ol className="ma-admin-process">{creative.steps.map((step) => <li key={step}>{step}</li>)}</ol>
    {creative.samples.length > 1 && <TabRow label="Creative examples" items={creative.samples} selected={kind} onSelect={(id) => setKind(id as CreativePreviewKind)} />}
    <div className="ma-admin-actions"><button className="secondary" type="button" disabled={busy} onClick={() => void assemble()}>{busy ? "Assembling…" : output ? "Refresh sample prompt" : "Show assembled sample prompt"}</button>
      <small>Uses sample brand data and your current edits. No generation charges.</small></div>
    {error && <p className="ma-admin-error" role="alert">{error}</p>}
    {output && <>
      {preview.prompts !== settings.prompts && <p>Refresh the preview to include your latest edits.</p>}
      <pre className="ma-admin-preview">{output.input}</pre>
      {output.fallback && <details className="ma-admin-disclosure"><summary>Show SVG fallback instructions</summary>
        <h4>OpenAI system instruction</h4><pre className="ma-admin-preview">{output.fallback.openai.instructions}</pre>
        <h4>Gemini combined prompt</h4><pre className="ma-admin-preview">{output.fallback.google.input}</pre>
      </details>}
    </>}
  </section>;
}

function ModelsOverview({ catalog, published, draft, setDraft, offered, onOpen }: {
  catalog: Catalog; published: Settings; draft: Settings; setDraft: SetDraft; offered: OfferedModels; onOpen: (workflow: string, task?: string) => void;
}) {
  const [provider, setProvider] = useState<Provider>("openai");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const listId = useId();
  const current = (entry: ModelEntry, name: Provider) => draft.models?.[entry.id]?.[name] || entry.defaults[name] || "";
  const inUse = [...new Set(catalog.models.map((entry) => current(entry, provider)).filter(Boolean))].sort();
  const source = inUse.includes(from) ? from : inUse[0] || "";
  const affected = catalog.models.filter((entry) => current(entry, provider) === source);
  const groups = adminWorkflows.map((workflow) => {
    const seen = new Set<string>();
    const rows = workflow.tasks.filter(({ inactive }) => !inactive).flatMap((task) => (task.models || []).flatMap((id) => {
      const entry = catalog.models.find((model) => model.id === id);
      if (!entry || seen.has(id)) return [];
      seen.add(id);
      return [{ entry, task }];
    }));
    return { workflow, rows };
  }).filter(({ rows }) => rows.length);

  function replaceAll() {
    const next = to.trim();
    if (!next || !source) return;
    setDraft((settings) => {
      const models = { ...settings.models };
      for (const entry of affected) {
        const route = { ...models[entry.id] };
        if (next === entry.defaults[provider]) delete route[provider];
        else route[provider] = next;
        if (Object.keys(route).length) models[entry.id] = route;
        else delete models[entry.id];
      }
      return { ...settings, models };
    });
    setFrom(next);
    setTo("");
  }

  return <div className="ma-admin-workflow">
    <header className="ma-admin-task-intro"><h2>Models in use</h2><p>Every step of the app and the model that runs it for your account. Changes here stay in your draft until you publish.</p></header>
    <section className="ma-admin-card">
      <h3>Replace a model everywhere</h3>
      <div className="ma-admin-bulk">
        <label className="ma-admin-field">Provider<select value={provider} onChange={(event) => { setProvider(event.target.value as Provider); setFrom(""); }}>
          {(Object.keys(providerNames) as Provider[]).map((name) => <option key={name} value={name}>{providerNames[name]}</option>)}
        </select></label>
        <label className="ma-admin-field">Currently using<select value={source} onChange={(event) => setFrom(event.target.value)}>
          {inUse.map((id) => <option key={id} value={id}>{id}</option>)}
        </select></label>
        <label className="ma-admin-field">Replace with<input spellCheck={false} autoCapitalize="none" autoComplete="off" maxLength={207} list={offered[provider]?.length ? listId : undefined}
          placeholder="API model ID" value={to} onChange={(event) => setTo(event.target.value)} /></label>
        {!!offered[provider]?.length && <datalist id={listId}>{offered[provider]!.map((id) => <option key={id} value={id} />)}</datalist>}
        <button type="button" disabled={!to.trim() || !source || to.trim() === source} onClick={replaceAll}>Apply to {affected.length} route{affected.length === 1 ? "" : "s"}</button>
      </div>
      <small>Publishing checks the new ID against your connection before it goes live.</small>
    </section>
    {groups.map(({ workflow, rows }) => <section className="ma-admin-card" key={workflow.id}>
      <h3>{workflow.label}</h3>
      <div className="ma-admin-overview">{rows.map(({ entry, task }) => {
        const before = effectiveModels(entry, published.models?.[entry.id] || {});
        const active = effectiveModels(entry, draft.models?.[entry.id] || {});
        const pending = JSON.stringify(before) !== JSON.stringify(active) || JSON.stringify(published.models?.[entry.id] || {}) !== JSON.stringify(draft.models?.[entry.id] || {});
        const settings = draft.models?.[entry.id] || {};
        const output = (Object.entries(entry.controls || {}) as [MediaControlKey, MediaControl][]).map(([key, control]) => String(settings[key] ?? control.default) + (key === "durationSeconds" ? " s" : ""));
        return <div key={entry.id} className="ma-admin-overview-row">
          <div><strong>{entry.label}</strong><small>{task.label}</small></div>
          <div>{active.length ? active.map(({ provider: name, name: id }) => <span key={name} className="ma-admin-model-chip"><span>{providerNames[name]}</span><code>{id}</code>
            {fastTier.test(id) && <em title="A fast, lower-cost tier"><Zap size={11} /> Fast tier</em>}</span>)
            : <small>No connected provider for this route</small>}
            {output.length > 0 && <small>{output.join(" · ")}</small>}
            {pending && <small className="ma-admin-pending">Unpublished change</small>}</div>
          <button type="button" className="secondary" onClick={() => onOpen(workflow.id, task.id)}>Edit <ArrowRight size={14} /></button>
        </div>;
      })}</div>
    </section>)}
  </div>;
}

function RuleSettings({ entries, draft, setDraft }: { entries: BehaviorEntry[]; draft: Settings; setDraft: SetDraft }) {
  const update = (entry: BehaviorEntry, value: boolean | number) => setDraft((current) => ({
    ...current, behavior: changed(current.behavior, entry.id, value === entry.default ? undefined : value),
  }));
  return <section className="ma-admin-card ma-admin-behavior"><h3>Automatic rules</h3>
    {entries.map((entry) => <label key={entry.id}><span>{entry.label}</span>
      {typeof entry.default === "number" ? <input type="number" min={entry.min} max={entry.max} step={1} value={Number(draft.behavior?.[entry.id] ?? entry.default)}
        onChange={(event) => update(entry, event.target.value ? event.target.valueAsNumber : entry.default)} />
        : <input type="checkbox" checked={Boolean(draft.behavior?.[entry.id] ?? entry.default)} onChange={(event) => update(entry, event.target.checked)} />}
    </label>)}
  </section>;
}

function ModelEditor({ entry, value, onChange, requestUnlock, offered }: {
  entry: ModelEntry; value: ModelSettings; onChange: (value: ModelSettings) => void; requestUnlock: (cause: unknown) => void; offered: OfferedModels;
}) {
  const providers = Object.keys(entry.defaults) as Provider[];
  function change<K extends keyof ModelSettings>(key: K, next: ModelSettings[K]) {
    const updated = { ...value };
    if (next === undefined || next === "") delete updated[key];
    else updated[key] = next;
    onChange(updated);
  }
  return <div className="ma-admin-model">
    <div className="ma-admin-editor-header"><h4>{entry.label}</h4>
      <button type="button" className="secondary" onClick={() => onChange({})} disabled={!Object.keys(value).length}><RotateCcw size={15} /> Reset</button>
    </div>
    {entry.parallel ? <p>Each connected reviewer runs independently.</p> : providers.length > 1 && <label className="ma-admin-field">Preferred provider<select value={value.preferred || ""} onChange={(event) => change("preferred", (event.target.value || undefined) as Provider | undefined)}>
      <option value="">Choose automatically</option>{providers.map((provider) => <option value={provider} key={provider}>{providerNames[provider]}</option>)}
    </select></label>}
    <p>Pick a model your connection offers or enter its API model ID. You can verify it here, and publishing checks each changed ID before activating it.</p>
    {(Object.entries(entry.controls || {}) as [MediaControlKey, MediaControl][]).map(([key, control]) => <label className="ma-admin-field" key={key}>{control.label}
      {control.options ? <select value={String(value[key] ?? "")} onChange={(event) => change(key, event.target.value || undefined)}>
        <option value="">Default · {control.default}</option>{control.options.map((option) => <option key={option} value={option}>{option}</option>)}
      </select> : <input type="number" min={control.min} max={control.max} step={1} placeholder={`Default · ${control.default}`} value={value[key] ?? ""}
        onChange={(event) => change(key, event.target.value ? event.target.valueAsNumber : undefined)} />}
      <small>{key === "quality" ? "Higher settings cost more and take longer. The estimate shown to users follows this choice."
        : key === "resolution" ? "Larger output costs more. The estimate shown to users follows this choice." : "Between " + control.min + " and " + control.max + " seconds. Cost rises with each second."}</small>
    </label>)}
    {providers.map((provider) => <ModelIdField key={provider} entry={entry} provider={provider} value={value[provider] || ""} offered={offered[provider] || []}
      requestUnlock={requestUnlock} onChange={(model) => change(provider, model.trim())} />)}
    {!entry.media && <label className="ma-admin-field">Maximum output tokens<input type="number" min={256} max={24000} step={1} placeholder="Use the task default" value={value.maxTokens ?? ""} onChange={(event) => change("maxTokens", event.target.value ? event.target.valueAsNumber : undefined)} /></label>}
    {entry.reasoning && <label className="ma-admin-field">Claude reasoning effort<select value={value.effort || ""} onChange={(event) => change("effort", (event.target.value || undefined) as ModelSettings["effort"])}>
      <option value="">Use the task default</option><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option>
    </select></label>}
  </div>;
}

function ModelIdField({ entry, provider, value, onChange, requestUnlock, offered }: {
  entry: ModelEntry; provider: Provider; value: string; onChange: (model: string) => void; requestUnlock: (cause: unknown) => void; offered: string[];
}) {
  const labelId = useId();
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<{ value: string; resolvedId?: string; error?: string }>();
  const currentResult = result?.value === value ? result : undefined;
  const connected = entry.available.includes(provider);

  async function verify() {
    const entered = value;
    setChecking(true);
    setResult(undefined);
    try {
      const data = await adminFetch<{ model: string; resolvedId: string }>({ action: "verify-model", task: entry.id, provider, model: entered });
      setResult({ value: entered, resolvedId: data.resolvedId });
    } catch (cause) {
      if ((cause as { status?: number }).status === 423) requestUnlock(cause);
      else setResult({ value: entered, error: cause instanceof Error ? cause.message : "The model could not be verified. Try again." });
    } finally { setChecking(false); }
  }

  return <div className="ma-admin-model-id">
    <label htmlFor={labelId}>{providerNames[provider]} model ID</label>
    <div>
      <input id={labelId} spellCheck={false} autoCapitalize="none" autoComplete="off" maxLength={207} placeholder={entry.defaults[provider]} list={offered.length ? labelId + "-offered" : undefined}
        value={value} onChange={(event) => { setResult(undefined); onChange(event.target.value); }} aria-describedby={labelId + "-connection"} />
      {offered.length > 0 && <datalist id={labelId + "-offered"}>{offered.map((id) => <option key={id} value={id} />)}</datalist>}
      <button type="button" className="secondary" disabled={!value || checking || !connected} onClick={() => void verify()}>
        {checking ? "Verifying…" : "Verify model"}
      </button>
    </div>
    <small id={labelId + "-connection"}>{connected ? "Built-in model " + entry.defaults[provider] : "Connect this provider in Connections to verify a model."}</small>
    {currentResult?.resolvedId && <p className="ma-admin-model-result" role="status"><Check size={15} /> Confirmed on this connection as <code>{currentResult.resolvedId}</code></p>}
    {currentResult?.error && <p className="ma-admin-error" role="alert">{currentResult.error}</p>}
  </div>;
}

function MethodEditor({ methods, busy, edits, setEdits, catalog, published, onEditPrompt, onSave }: {
  methods: BrandMethod[]; busy: boolean; edits: Record<string, BrandMethod>; setEdits: React.Dispatch<React.SetStateAction<Record<string, BrandMethod>>>;
  catalog: Catalog; published: Settings; onEditPrompt: () => void; onSave: (value: BrandMethod) => Promise<void>;
}) {
  const [selected, setSelected] = useState(methods[0]?.section || "");
  const saved = methods.find((item) => item.section === selected);
  const method = (saved && edits[selected]?.version === saved.version && edits[selected]) || saved;
  if (!method) return null;
  const heading = sections.find(({ id }) => id === selected);
  const bible = catalog.models.find(({ id }) => id === "brand.bible");
  return <div className="ma-admin-sections ma-admin-workflow">
    <header className="ma-admin-task-intro"><h2>Brand chapter guidance</h2><p>Choose a chapter to set what it must cover, give the model an example, or tell it what to reject. The Brand Bible writer reads this guidance alongside its system prompt.</p></header>
    <div className="ma-admin-chapter-tabs">{["Foundation", "Identity", "Strategy", "Practice"].map((group) => <div key={group}>
      <small>{group}</small>
      <TabRow label={group + " chapters"} items={sections.filter((item) => item.group === group).map(({ id, title }) => ({ id, label: title }))} selected={selected} onSelect={setSelected} />
    </div>)}</div>
    <section className="ma-admin-card ma-admin-model">
      <div className="ma-admin-editor-header"><div><h3>{heading?.title}</h3><small>{method.version ? "Chapter version " + method.version : "Built-in guidance"}</small></div>
        <button type="button" className="secondary" onClick={onEditPrompt}>Open Brand Bible system prompt</button></div>
      {bible && <ModelInUse entry={bible} published={published.models?.[bible.id] || {}} />}
      {([["instructions", "What this chapter should do", 2500], ["good", "Example to follow", 1600], ["bad", "Example to avoid", 1600], ["reject", "Reject a draft if…", 1200]] as const).map(([key, label, maxLength]) =>
        <label className="ma-admin-field" key={key}>{label}<textarea rows={3} maxLength={maxLength} value={method[key]} onChange={(event) => setEdits((current) => ({ ...current, [selected]: { ...method, [key]: event.target.value } }))} /></label>)}
      <div className="ma-admin-actions"><button type="button" onClick={() => void onSave(method)} disabled={busy || method === saved || !method.instructions.trim()}>Publish this chapter</button>
        {method !== saved && <button type="button" className="secondary" onClick={() => setEdits((current) => changed(current, selected))}>Discard chapter edit</button>}
      </div>
    </section>
  </div>;
}
