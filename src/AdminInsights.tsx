import { useEffect, useState } from "react";
import { LoaderCircle, RefreshCw } from "lucide-react";

type Fetcher = <T>(body?: object) => Promise<T>;
type Subscription = { plan: string; status: string; payerEmail: string; subscriptionId: string; startedAt: string; updatedAt: string };
type User = {
  userId: string; email: string; name: string; signedUpAt: string; subscription: Subscription | null; trialStartedAt: string;
  projects: number; runs: number; aiRequests: number; aiCostCents: number; visits: number; visitSeconds: number; signIns: number;
  lastIp: string; lastLocation: string; lastActiveAt: string;
};
type Users = { users: User[]; totals: { accounts: number; activeSubscriptions: number; activeLast7Days: number } };
type Visit = {
  id: string; userId: string; email: string; ip: string; country: string; region: string; city: string; source: string; referrer: string;
  utmSource: string; utmMedium: string; utmCampaign: string; landingPath: string; exitPath: string; userAgent: string;
  pageviews: number; seconds: number; startedAt: string; lastSeenAt: string;
};
type Ranked = { label: string; visits: number; visitors: number };
type Visits = { visits: Visit[]; next: string; totals: { visits: number; visitors: number; averageSeconds: number; totalSeconds: number; since: string }; sources: Ranked[]; countries: Ranked[] };
type Event = { kind: string; at: string; userId: string; email: string; summary: string; detail: string };
type Activity = { events: Event[]; next: string; kinds: string[] };

const views = [{ id: "users", label: "Users" }, { id: "visits", label: "Visits" }, { id: "activity", label: "Activity" }] as const;
type View = typeof views[number]["id"];
const kindLabels: Record<string, string> = {
  signup: "Sign-ups", signin: "Sign-ins", trial: "Demo starts", subscription: "Subscriptions", payment: "Payments", run: "Agent runs", brand: "Brand builds",
  media: "Media", newsletter: "Newsletters", delivery: "Deliveries", connection: "Connections", ai: "AI requests", visit: "Visits",
};

const when = (value: string) => value ? new Date(value).toLocaleString() : "—";
export function duration(seconds: number) {
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes}m ${seconds % 60}s` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}
const place = (visit: Visit) => [visit.city, visit.region, visit.country].filter(Boolean).join(", ") || "—";

export default function AdminInsights({ fetcher, onError }: { fetcher: Fetcher; onError: (cause: unknown) => void }) {
  const [view, setView] = useState<View>("users");
  const [kind, setKind] = useState("");
  const [users, setUsers] = useState<Users>();
  const [visits, setVisits] = useState<Visits>();
  const [activity, setActivity] = useState<Activity>();
  const [loading, setLoading] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void fetcher<Users | Visits | Activity>({ action: "insights", view, kind }).then((data) => {
      if (!active) return;
      if (view === "users") setUsers(data as Users);
      else if (view === "visits") setVisits(data as Visits);
      else setActivity(data as Activity);
    }).catch((cause) => { if (active) onError(cause); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
    // The fetcher and error handler are stable for the life of the page.
  }, [view, kind, reload]);

  async function older() {
    const before = view === "visits" ? visits?.next : activity?.next;
    if (!before) return;
    setLoading(true);
    try {
      if (view === "visits") {
        const more = await fetcher<Visits>({ action: "insights", view, before });
        setVisits((current) => current && { ...current, visits: [...current.visits, ...more.visits], next: more.next });
      } else {
        const more = await fetcher<Activity>({ action: "insights", view, kind, before });
        setActivity((current) => current && { ...current, events: [...current.events, ...more.events], next: more.next });
      }
    } catch (cause) { onError(cause); } finally { setLoading(false); }
  }

  return <section className="ma-admin-card ma-admin-insights">
    <header className="ma-admin-editor-header">
      <div><h2>Users and activity</h2><p>Who has an account, who subscribed, every visit, and everything recorded since the app started.</p></div>
      <button type="button" className="secondary" disabled={loading} onClick={() => setReload((value) => value + 1)}>
        {loading ? <LoaderCircle className="spin" size={15} /> : <RefreshCw size={15} />} Refresh</button>
    </header>
    <nav className="ma-admin-task-tabs" aria-label="Users and activity views">{views.map(({ id, label }) => <button key={id} type="button"
      className={view === id ? "active" : ""} aria-current={view === id ? "page" : undefined} onClick={() => setView(id)}>{label}</button>)}</nav>

    {view === "users" && users && <>
      <Stats items={[["Accounts", users.totals.accounts], ["Active subscriptions", users.totals.activeSubscriptions], ["Active in the last 7 days", users.totals.activeLast7Days]]} />
      <Table empty="No accounts yet." head={["Account", "Signed up", "Subscription", "Last active", "Usage", "Visits", "Last seen from"]}
        rows={users.users.map((user) => [
          <><strong>{user.email || user.userId}</strong>{user.name && <small>{user.name}</small>}</>,
          when(user.signedUpAt),
          user.subscription
            ? <><strong className={user.subscription.status === "active" ? "ma-admin-good" : ""}>{user.subscription.status}</strong><small>{[user.subscription.plan, user.subscription.payerEmail].filter(Boolean).join(" · ")}</small><small>Since {when(user.subscription.startedAt)}</small></>
            : user.trialStartedAt ? <><span>Demo</span><small>Started {when(user.trialStartedAt)}</small></> : "None",
          when(user.lastActiveAt),
          <><span>{user.projects} project{user.projects === 1 ? "" : "s"} · {user.runs} run{user.runs === 1 ? "" : "s"}</span><small>{user.aiRequests} AI requests · ${(user.aiCostCents / 100).toFixed(2)} est.</small></>,
          <><span>{user.visits}</span><small>{duration(user.visitSeconds)} total · {user.signIns} sign-in{user.signIns === 1 ? "" : "s"}</small></>,
          <><span>{user.lastIp || "—"}</span>{user.lastLocation && <small>{user.lastLocation}</small>}</>,
        ])} />
    </>}

    {view === "visits" && visits && <>
      <Stats items={[["Visits", visits.totals.visits], ["Unique IP addresses", visits.totals.visitors], ["Average time on site", duration(visits.totals.averageSeconds)], ["Recording since", visits.totals.since ? new Date(visits.totals.since).toLocaleDateString() : "Not yet"]]} />
      <div className="ma-admin-insight-ranks">
        <Rank title="Where visits come from" items={visits.sources} />
        <Rank title="Countries" items={visits.countries} />
      </div>
      <Table empty="No visits recorded yet. Visits appear here from the moment this version is live." head={["Started", "IP address", "Location", "Came from", "Time on site", "Pages", "Account"]}
        rows={visits.visits.map((visit) => [
          when(visit.startedAt),
          visit.ip || "—",
          place(visit),
          <><strong>{visit.source || "direct"}</strong>{visit.referrer && <small title={visit.referrer}>{visit.referrer}</small>}
            {(visit.utmMedium || visit.utmCampaign) && <small>{[visit.utmMedium, visit.utmCampaign].filter(Boolean).join(" · ")}</small>}</>,
          <><span>{duration(visit.seconds)}</span><small>{visit.seconds} seconds</small></>,
          <><span>{visit.pageviews}</span><small>{visit.landingPath}{visit.exitPath && visit.exitPath !== visit.landingPath ? ` → ${visit.exitPath}` : ""}</small></>,
          <><span>{visit.email || (visit.userId ? visit.userId : "Anonymous")}</span><small title={visit.userAgent}>{visit.userAgent}</small></>,
        ])} />
      {visits.next && <button type="button" className="secondary" disabled={loading} onClick={() => void older()}>Show older visits</button>}
    </>}

    {view === "activity" && activity && <>
      <label className="ma-admin-insight-filter">Show<select value={kind} onChange={(event) => setKind(event.target.value)}>
        <option value="">Everything</option>{activity.kinds.map((id) => <option key={id} value={id}>{kindLabels[id] || id}</option>)}</select></label>
      <Table empty="Nothing recorded yet." head={["When", "Account", "What happened", "Details"]}
        rows={activity.events.map((event) => [when(event.at), event.email || event.userId || "—", <><strong>{event.summary}</strong><small>{kindLabels[event.kind] || event.kind}</small></>, event.detail || "—"])} />
      {activity.next && <button type="button" className="secondary" disabled={loading} onClick={() => void older()}>Show older activity</button>}
    </>}
    {loading && !(view === "users" ? users : view === "visits" ? visits : activity) && <p role="status"><LoaderCircle className="spin" size={16} /> Loading…</p>}
  </section>;
}

function Stats({ items }: { items: [string, string | number][] }) {
  return <dl className="ma-admin-insight-stats">{items.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}

function Rank({ title, items }: { title: string; items: Ranked[] }) {
  return <div><h3>{title}</h3>{items.length ? <ol>{items.map(({ label, visits, visitors }) => <li key={label}><span>{label}</span><small>{visits} visit{visits === 1 ? "" : "s"} · {visitors} IP{visitors === 1 ? "" : "s"}</small></li>)}</ol> : <small>No data yet.</small>}</div>;
}

function Table({ head, rows, empty }: { head: string[]; rows: React.ReactNode[][]; empty: string }) {
  if (!rows.length) return <p>{empty}</p>;
  return <div className="ma-admin-insight-table"><table>
    <thead><tr>{head.map((label) => <th key={label} scope="col">{label}</th>)}</tr></thead>
    <tbody>{rows.map((cells, row) => <tr key={row}>{cells.map((cell, index) => <td key={index}>{cell}</td>)}</tr>)}</tbody>
  </table></div>;
}
