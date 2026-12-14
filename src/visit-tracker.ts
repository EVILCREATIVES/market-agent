import { getAccessToken } from "./auth";

// Reports each page load to the app's own server so the owner can see visits,
// how long they lasted, and where they came from. The visit id lives only in
// memory: nothing is written to the visitor's browser, and no failure here can
// affect the page.
//
// Time counts only while the tab is visible and the visitor is doing something,
// so an abandoned tab neither inflates the duration nor keeps calling the server.
const IDLE_AFTER_MS = 60_000;
// Report early so short visits are measured, then rarely; leaving always reports.
const shouldReport = (elapsed: number) => elapsed === 15 || elapsed === 60 || elapsed % 300 === 0;

let visitId = "";
let seconds = 0;
let pageviews = 1;
let lastPath = "";
let reportedSeconds = -1;
let reportedPageviews = 0;
let linkAccount = false;
let accountLinked = false;

function newId() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

async function report(leaving = false) {
  if (!visitId || (seconds === reportedSeconds && pageviews === reportedPageviews && !(linkAccount && !accountLinked))) return;
  reportedSeconds = seconds;
  reportedPageviews = pageviews;
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const linking = linkAccount && !accountLinked && !leaving;
  if (linking) {
    try { headers.Authorization = `Bearer ${await getAccessToken()}`; } catch { /* Stay anonymous until a session exists. */ }
  }
  const params = new URLSearchParams(landing.search);
  try {
    const response = await fetch("/api/visit", {
      method: "POST", headers, keepalive: true,
      body: JSON.stringify({
        id: visitId, path: window.location.pathname, landingPath: landing.path, referrer: landing.referrer,
        utmSource: params.get("utm_source") || "", utmMedium: params.get("utm_medium") || "", utmCampaign: params.get("utm_campaign") || "",
        seconds, pageviews,
      }),
    });
    if (linking && headers.Authorization && response.ok) accountLinked = true;
  } catch { /* Visit reports are best-effort. */ }
}

const landing = { path: "/", search: "", referrer: "" };

/** Ties the current visit to the signed-in account. */
export function linkVisitToAccount() {
  linkAccount = true;
  void report();
}

export function startVisitTracking() {
  if (visitId || typeof window === "undefined") return;
  try {
    visitId = newId();
    Object.assign(landing, { path: window.location.pathname, search: window.location.search, referrer: document.referrer });
    lastPath = window.location.pathname;
    void report();
    let lastInteraction = Date.now();
    const interacted = () => { lastInteraction = Date.now(); };
    for (const name of ["pointerdown", "pointermove", "keydown", "scroll", "touchstart"]) window.addEventListener(name, interacted, { passive: true, capture: true });
    window.setInterval(() => {
      if (document.visibilityState !== "visible" || Date.now() - lastInteraction > IDLE_AFTER_MS) return;
      seconds += 1;
      if (window.location.pathname !== lastPath) { lastPath = window.location.pathname; pageviews += 1; }
      if (shouldReport(seconds)) void report();
    }, 1000);
    const leave = () => { if (document.visibilityState === "hidden") void report(true); };
    document.addEventListener("visibilitychange", leave);
    window.addEventListener("pagehide", () => void report(true));
  } catch { visitId = ""; }
}
