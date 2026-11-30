import { useEffect, useState, type FormEvent } from "react";
import { ArrowLeft, Check, CircleAlert, History, LoaderCircle, LockKeyhole, RotateCcw, Search, ShieldCheck } from "lucide-react";
import { apiFetch } from "./auth";
import BrandLogo from "./BrandLogo";
import sections from "./operational/brand-builder-sections.json";
import type { BrandMethod } from "./operational/brand-builder-types";
import "./admin.css";

type Tab = "Instructions" | "Models" | "Behavior" | "Brand sections" | "History";
type Provider = "openai" | "google" | "anthropic";
type ModelSettings = Partial<Record<Provider, string>> & { preferred?: Provider; maxTokens?: number; effort?: "low" | "medium" | "high" };
type Settings = { prompts?: Record<string, string>; models?: Record<string, ModelSettings>; behavior?: Record<string, boolean | number> };
type PromptEntry = { id: string; group: string; label: string; template: string; variables: string[] };
type ModelEntry = { id: string; group: string; label: string; defaults: Partial<Record<Provider, string>>; media: boolean; parallel: boolean; reasoning: boolean };
type BehaviorEntry = { id: string; group: string; label: string; default: boolean | number; min?: number; max?: number };
type Revision = { revision: number; publishedAt: string };
type Configuration = {
  revision: number; settings: Settings; history: Revision[]; methods: BrandMethod[];
  catalog: { prompts: PromptEntry[]; models: ModelEntry[]; behaviors: BehaviorEntry[] };
};
const tabs: Tab[] = ["Instructions", "Models", "Behavior", "Brand sections", "History"];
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
  const [tab, setTab] = useState<Tab>("Instructions");
  const [loading, setLoading] = useState(true);
  const [locked, setLocked] = useState(false);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [restore, setRestore] = useState<number>();
  const dirty = Boolean(config && JSON.stringify(config.settings) !== JSON.stringify(draft));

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

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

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
        <div className="ma-admin-title"><div><h1>AI administration</h1><p>Configure how Market Agent works across projects.</p></div>
          <div className="ma-admin-actions">
            <button type="button" className="secondary" onClick={() => void perform(async () => { await adminFetch({ action: "lock" }); setLocked(true); })} disabled={busy}><LockKeyhole size={15} /> Lock</button>
            <button type="button" onClick={() => void publish()} disabled={!dirty || busy}>{busy ? "Working…" : "Publish changes"}</button>
          </div>
        </div>
        <nav className="ma-admin-tabs" aria-label="Admin sections">{tabs.map((item) => <button type="button" key={item} className={item === tab ? "active" : ""} aria-current={item === tab ? "page" : undefined} onClick={() => { setTab(item); setRestore(undefined); }}>{item}</button>)}</nav>
        <div className="ma-admin-state"><span>{dirty ? "Unpublished changes" : config.revision ? "Published revision " + config.revision : "Built-in defaults active"}</span>{dirty && <button className="secondary" type="button" disabled={busy} onClick={() => setDraft(config.settings)}>Discard edits</button>}</div>
        {error && <p className="ma-admin-error" role="alert"><CircleAlert size={17} /> {error}</p>}
        {message && <p className="ma-admin-success" role="status"><Check size={17} /> {message}</p>}
        {tab === "Instructions" && <Catalog items={config.catalog.prompts} status={(item) => draft.prompts?.[item.id] !== undefined} render={(entry) => <PromptEditor
          key={entry.id} entry={entry} value={draft.prompts?.[entry.id] ?? entry.template}
          onChange={(value) => setDraft((current) => ({ ...current, prompts: changed(current.prompts, entry.id, value === entry.template ? undefined : value) }))} />} />}
        {tab === "Models" && <Catalog items={config.catalog.models} status={(item) => Boolean(draft.models?.[item.id])} render={(entry) => <ModelEditor
          key={entry.id} entry={entry} value={draft.models?.[entry.id] || {}}
          onChange={(value) => setDraft((current) => ({ ...current, models: changed(current.models, entry.id, Object.keys(value).length ? value : undefined) }))} />} />}
        {tab === "Behavior" && <section className="ma-admin-card ma-admin-behavior">
          <h2>Automatic behavior</h2>
          {config.catalog.behaviors.map((entry) => <label key={entry.id}>
            <span><small>{entry.group}</small>{entry.label}</span>
            {typeof entry.default === "number" ? <input type="number" min={entry.min} max={entry.max} step={1}
              value={Number(draft.behavior?.[entry.id] ?? entry.default)} onChange={(event) => setDraft((current) => ({
                ...current, behavior: changed(current.behavior, entry.id, !event.target.value || event.target.valueAsNumber === entry.default ? undefined : event.target.valueAsNumber),
              }))} /> : <input type="checkbox" checked={Boolean(draft.behavior?.[entry.id] ?? entry.default)} onChange={(event) => setDraft((current) => ({
                ...current, behavior: changed(current.behavior, entry.id, event.target.checked === entry.default ? undefined : event.target.checked),
              }))} />}
          </label>)}
        </section>}
        {tab === "Brand sections" && <MethodEditor methods={config.methods} busy={busy} onSave={(method) => perform(async () => {
          const result = await adminFetch<{ methods: BrandMethod[] }>({ action: "save-method", ...method });
          setConfig((current) => current && { ...current, methods: result.methods });
          setMessage("Brand section guidance published.");
        })} />}
        {tab === "History" && <section className="ma-admin-card ma-admin-history">
          <h2><History size={20} /> Configuration history</h2>
          <p>Restoring a revision publishes its instructions, models, and behavior as a new revision.</p>
          {[...config.history, { revision: 0, publishedAt: "" }].map(({ revision, publishedAt }) => <div key={revision}>
            <span><strong>{revision ? `Revision ${revision}` : "Built-in defaults"}</strong>{publishedAt && <small>{new Date(publishedAt).toLocaleString()}</small>}</span>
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

function Catalog<T extends { id: string; group: string; label: string }>({ items, status, render }: { items: T[]; status: (item: T) => boolean; render: (item: T) => React.ReactNode }) {
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState("");
  const [selected, setSelected] = useState(items[0]?.id || "");
  const groups = [...new Set(items.map((item) => item.group))];
  const matches = items.filter((item) => (!group || item.group === group) && `${item.label} ${item.group} ${item.id}`.toLowerCase().includes(query.trim().toLowerCase()));
  const active = matches.find(({ id }) => id === selected) || matches[0];
  return <div className="ma-admin-catalog">
    <aside className="ma-admin-list">
      <label className="ma-admin-search"><Search size={16} /><input aria-label="Find a task" placeholder="Find a task" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
      <label className="ma-admin-category"><span>Group</span><select value={group} onChange={(event) => setGroup(event.target.value)}><option value="">All groups</option>{groups.map((item) => <option key={item}>{item}</option>)}</select></label>
      <div className="ma-admin-task-list">{matches.map((item) => <button type="button" key={item.id} onClick={() => setSelected(item.id)} className={active?.id === item.id ? "active" : ""} aria-current={active?.id === item.id ? "true" : undefined}>
        <span>{item.label}<small>{item.group}</small></span>{status(item) && <span className="ma-admin-dot" aria-label="Customized" />}
      </button>)}{!matches.length && <p>No matching tasks.</p>}</div>
    </aside>
    {active && render(active)}
  </div>;
}

function PromptEditor({ entry, value, onChange }: { entry: PromptEntry; value: string; onChange: (value: string) => void }) {
  const [sample, setSample] = useState(false);
  const preview = value.replace(/\[\[([a-zA-Z][a-zA-Z0-9]*)\]\]/g, (_match, name: string) => `[Sample ${name.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase()}]`);
  return <section className="ma-admin-card">
    <div className="ma-admin-editor-header"><div><small>{entry.group}</small><h2>{entry.label}</h2></div>
      <button type="button" className="secondary" onClick={() => onChange(entry.template)} disabled={value === entry.template}><RotateCcw size={15} /> Reset</button>
    </div>
    <label className="ma-admin-field">Instruction<textarea rows={18} maxLength={24000} spellCheck={false} value={value} onChange={(event) => onChange(event.target.value)} /></label>
    {!!entry.variables.length && <div className="ma-admin-variables"><p>Keep these placeholders in the instruction.</p><div>{entry.variables.map((name) => <code key={name}>{`[[${name}]]`}</code>)}</div></div>}
    <button type="button" className="secondary" onClick={() => setSample((value) => !value)} aria-expanded={sample}>{sample ? "Hide preview" : "Preview with sample inputs"}</button>
    {sample && <pre className="ma-admin-preview">{preview}</pre>}
  </section>;
}

function ModelEditor({ entry, value, onChange }: { entry: ModelEntry; value: ModelSettings; onChange: (value: ModelSettings) => void }) {
  const providers = Object.keys(entry.defaults) as Provider[];
  function change<K extends keyof ModelSettings>(key: K, next: ModelSettings[K]) {
    const updated = { ...value };
    if (next === undefined || next === "") delete updated[key];
    else updated[key] = next;
    onChange(updated);
  }
  return <section className="ma-admin-card ma-admin-model">
    <div className="ma-admin-editor-header"><div><small>{entry.group}</small><h2>{entry.label}</h2></div>
      <button type="button" className="secondary" onClick={() => onChange({})} disabled={!Object.keys(value).length}><RotateCcw size={15} /> Reset</button>
    </div>
    {entry.parallel ? <p>Each connected reviewer runs independently.</p> : providers.length > 1 && <label className="ma-admin-field">Preferred provider<select value={value.preferred || ""} onChange={(event) => change("preferred", (event.target.value || undefined) as Provider | undefined)}>
      <option value="">Use the default routing</option>{providers.map((provider) => <option value={provider} key={provider}>{providerNames[provider]}</option>)}
    </select></label>}
    {providers.map((provider) => <label className="ma-admin-field" key={provider}>{providerNames[provider]} model
      <input spellCheck={false} maxLength={100} placeholder={entry.defaults[provider]} value={value[provider] || ""} onChange={(event) => change(provider, event.target.value.trim())} />
      <small>Default {entry.defaults[provider]}</small>
    </label>)}
    {!entry.media && <label className="ma-admin-field">Maximum output tokens<input type="number" min={256} max={24000} step={1} placeholder="Use the task default" value={value.maxTokens ?? ""} onChange={(event) => change("maxTokens", event.target.value ? event.target.valueAsNumber : undefined)} /></label>}
    {entry.reasoning && <label className="ma-admin-field">Claude reasoning effort<select value={value.effort || ""} onChange={(event) => change("effort", (event.target.value || undefined) as ModelSettings["effort"])}>
      <option value="">Use the task default</option><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option>
    </select></label>}
  </section>;
}

function MethodEditor({ methods, busy, onSave }: { methods: BrandMethod[]; busy: boolean; onSave: (value: BrandMethod) => Promise<void> }) {
  const [selected, setSelected] = useState(methods[0]?.section || "");
  const [edits, setEdits] = useState<Record<string, BrandMethod>>({});
  const saved = methods.find((item) => item.section === selected);
  const method = (saved && edits[selected]?.version === saved.version && edits[selected]) || saved;
  if (!method) return null;
  return <section className="ma-admin-card ma-admin-model">
    <h2>Brand chapter guidance</h2>
    <label className="ma-admin-field">Chapter<select value={selected} onChange={(event) => setSelected(event.target.value)}>{sections.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>
    {([["instructions", "Guidance", 2500], ["good", "Strong example", 1600], ["bad", "Example to avoid", 1600], ["reject", "Rejection criteria", 1200]] as const).map(([key, label, maxLength]) =>
      <label className="ma-admin-field" key={key}>{label}<textarea rows={4} maxLength={maxLength} value={method[key]} onChange={(event) => setEdits((current) => ({ ...current, [selected]: { ...method, [key]: event.target.value } }))} /></label>)}
    <div className="ma-admin-actions"><button type="button" onClick={() => void onSave(method)} disabled={busy || method === saved || !method.instructions.trim()}>Publish chapter guidance</button><small>{method.version ? "Chapter version " + method.version : "Built-in guidance"}</small></div>
  </section>;
}
