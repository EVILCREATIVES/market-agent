import { useEffect, useRef, type CSSProperties } from "react";
import DOMPurify from "dompurify";
import { Download } from "lucide-react";
import "./brand-mockup.css";

/** The kinds of piece a brand layout is shown on. */
export type MockupFrame = "post" | "ad" | "web" | "slide" | "print" | "phone" | "email";

export const mockupFrames: Record<MockupFrame, { label: string; size: string }> = {
  post: { label: "Social post", size: "1080 × 1080" },
  ad: { label: "Display ad", size: "1200 × 628" },
  web: { label: "Web page", size: "1440 × 900" },
  slide: { label: "Slide", size: "1920 × 1080" },
  print: { label: "Print poster", size: "A3 portrait" },
  phone: { label: "Phone screen", size: "390 × 844" },
  email: { label: "Email", size: "600 wide" },
};

/** The frame that best matches a study's own name, such as "Mobile story-choice screen". */
export function mockupFrameFor(format: string): MockupFrame {
  const name = format.toLowerCase();
  if (/\b(?:mobile|phone|app|story|stories|reel|screen)\b/.test(name) && !/\bpage\b/.test(name)) return "phone";
  if (/\b(?:email|newsletter|mailing)\b/.test(name)) return "email";
  if (/\b(?:slide|deck|presentation|keynote|pitch)\b/.test(name)) return "slide";
  if (/\b(?:web|site|landing|page|homepage|hero)\b/.test(name)) return "web";
  if (/\b(?:poster|print|flyer|leaflet|brochure|signage|billboard|card)\b/.test(name)) return "print";
  if (/\b(?:ad|advert|banner|display)\b/.test(name)) return "ad";
  return "post";
}

// Long headlines are set smaller so no word is ever broken across lines.
const headlineSize = (text: string) => text.length > 60 ? "s" : text.length > 32 ? "m" : "l";

// A layout written by the model is untrusted: scripts, links, forms and every address it wrote are
// removed, and it is drawn inside a shadow root so its styles cannot reach the page (or the reverse).
const safeLayout = (html: string) => DOMPurify.sanitize(html.replace(/@import[^;]+;/gi, "").replace(/url\s*\((?!\s*['"]?#)[^)]*\)/gi, "none"), {
  FORCE_BODY: true, ADD_TAGS: ["style"], ALLOW_DATA_ATTR: true,
  FORBID_TAGS: ["a", "form", "input", "button", "textarea", "select", "iframe", "video", "audio", "link", "meta", "base", "script", "object", "embed"],
  FORBID_ATTR: ["src", "srcset", "href", "xlink:href", "action", "formaction", "poster"],
});

function DesignedPiece({ html, image, logo, onReady }: { html: string; image?: string; logo?: string; onReady?: (piece: HTMLElement) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const ready = useRef(onReady);
  ready.current = onReady;
  useEffect(() => {
    const node = host.current;
    if (!node) return;
    const root = node.shadowRoot || node.attachShadow({ mode: "open" });
    root.innerHTML = `<style>:host{display:block}.piece{width:100%;height:100%;position:relative;overflow:hidden}img{display:block;max-width:none}*{box-sizing:border-box;overflow-wrap:normal;hyphens:none}</style>${safeLayout(html)}`;
    const pictures = [...root.querySelectorAll("img")].filter((picture) => {
      const source = picture.dataset.slot === "picture" ? image : picture.dataset.slot === "logo" ? logo : "";
      if (!source) { picture.remove(); return false; }
      picture.referrerPolicy = "no-referrer";
      picture.src = source;
      return true;
    });
    let active = true;
    void Promise.all([document.fonts.ready, ...pictures.map((picture) => picture.decode().catch(() => undefined))])
      .then(() => new Promise((done) => setTimeout(done, 150)))
      .then(() => { if (active && node.parentElement) ready.current?.(node.parentElement); });
    return () => { active = false; };
  }, [html, image, logo]);
  return <div ref={host} className="mock-design" />;
}

/**
 * One finished piece in the brand's layout: logo, headline, copy and picture arranged for a real
 * format. `grid` draws the layout columns over it; `playing` brings its parts in one after another.
 */
export function Mockup({ frame, headline, copy, image, alt, logo, name, dark, grid = 0, playing, action = "Start", design, onReady }: {
  frame: MockupFrame; headline: string; copy: string; image?: string; alt?: string; logo?: string; name: string;
  dark?: boolean; grid?: number; playing?: boolean; action?: string;
  /** A composition designed for this piece; without one the standard arrangement is used. */
  design?: string; onReady?: (piece: HTMLElement) => void;
}) {
  const mark = logo ? <img className="mock-logo" src={logo} alt={name} /> : <span className="mock-logo mock-logo--text">{name}</span>;
  const picture = <div className="mock-picture">{image ? <><img className="mock-picture-glow" src={image} alt="" aria-hidden="true" /><img src={image} alt={alt || ""} referrerPolicy="no-referrer" /></>
    : <div className="mock-picture-empty" aria-hidden="true"><span /><span /></div>}</div>;
  const words = <div className="mock-words"><strong className={`mock-headline mock-headline--${headlineSize(headline)}`}>{headline}</strong>{copy && <p>{copy}</p>}
    {["web", "phone", "email"].includes(frame) && <span className="mock-button">{action}</span>}</div>;
  return <div className={`mock mock--${frame}${dark ? " mock--dark" : ""}${playing ? " mock--playing" : ""}`} style={{ "--mock-columns": grid || 12 } as CSSProperties}>
    {frame === "web" && <div className="mock-chrome" aria-hidden="true"><i /><i /><i /><span /></div>}
    {frame === "phone" && <div className="mock-notch" aria-hidden="true" />}
    {design ? <DesignedPiece html={design} image={image} logo={logo} onReady={onReady} /> : <div className="mock-canvas">
      {grid > 0 && <div className="mock-grid" aria-hidden="true">{Array.from({ length: grid }, (_, index) => <span key={index} />)}</div>}
      <div className="mock-mark">{mark}{frame === "web" && <span className="mock-nav" aria-hidden="true"><i /><i /><i /></span>}</div>
      {picture}{words}
    </div>}
  </div>;
}

const sceneNote: Record<MockupFrame, string> = {
  post: "Shown as a post in a social feed", ad: "Shown as an ad on a news page", web: "Shown in a browser window", slide: "Shown on a presentation screen",
  print: "Shown as a poster on a wall", phone: "Shown on a phone", email: "Shown as an opened email",
};

/**
 * The piece where people actually meet it: the post in a feed, the poster on a wall, the page in a
 * browser. This is what makes it a mock-up instead of a flat layout.
 */
export function MockupScene({ context, ...props }: Parameters<typeof Mockup>[0] & { context?: string }) {
  const { frame, name } = props;
  const piece = <Mockup {...props} />;
  const initial = name.trim().charAt(0).toUpperCase();
  return <div className={`mock-scene mock-scene--${frame}`}>
    {frame === "post" && <div className="mock-feed">
      <div className="mock-feed-head"><b>{initial}</b><span><strong>{name.toLowerCase().replace(/\s+/g, "")}</strong><small>Sponsored</small></span><i>···</i></div>
      {piece}
      <div className="mock-feed-foot" aria-hidden="true"><i /><i /><i /><span /></div>
    </div>}
    {frame === "ad" && <div className="mock-page" aria-hidden={false}>
      <div className="mock-page-bar" aria-hidden="true"><b /><span /><span /><span /></div>
      <div className="mock-page-lines" aria-hidden="true"><b /><span /><span /><span /></div>
      <div className="mock-page-ad"><small>Advertisement</small>{piece}</div>
      <div className="mock-page-lines" aria-hidden="true"><span /><span /><span /></div>
    </div>}
    {frame === "email" && <div className="mock-mail">
      <div className="mock-mail-head"><b>{initial}</b><span><strong>{name}</strong><small>to me</small></span></div>
      <p className="mock-mail-subject">{props.headline}</p>
      {piece}
    </div>}
    {frame === "slide" && <div className="mock-screen">{piece}<i aria-hidden="true" /></div>}
    {frame === "print" && <div className="mock-wall">{piece}</div>}
    {(frame === "web" || frame === "phone") && piece}
    <small className="mock-scene-note">{sceneNote[frame]}{context ? ` · ${context}` : ""}</small>
  </div>;
}

/** A mock-up with a button that saves the whole scene, not just its picture, as a PNG. */
export function DownloadableMockup({ fileName, notify, ...props }: Parameters<typeof MockupScene>[0] & { fileName: string; notify?: (text: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  async function save() {
    if (!box.current) return;
    try {
      const { toPng } = await import("html-to-image");
      const link = document.createElement("a");
      link.href = await toPng(box.current, { pixelRatio: 3, cacheBust: true });
      link.download = `${fileName}.png`;
      link.click();
    } catch {
      notify?.("The mock-up could not be saved as an image. One of its pictures may not allow copying.");
    }
  }
  return <div className="mock-download"><div ref={box}><MockupScene {...props} /></div>
    <button type="button" className="byb-outline" onClick={() => void save()}><Download size={13} /> Download mock-up</button></div>;
}
