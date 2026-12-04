import { useRef, type CSSProperties } from "react";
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

/**
 * One finished piece in the brand's layout: logo, headline, copy and picture arranged for a real
 * format. `grid` draws the layout columns over it; `playing` brings its parts in one after another.
 */
export function Mockup({ frame, headline, copy, image, alt, logo, name, dark, grid = 0, playing, action = "Start" }: {
  frame: MockupFrame; headline: string; copy: string; image?: string; alt?: string; logo?: string; name: string;
  dark?: boolean; grid?: number; playing?: boolean; action?: string;
}) {
  const mark = logo ? <img className="mock-logo" src={logo} alt={name} /> : <span className="mock-logo mock-logo--text">{name}</span>;
  const picture = <div className="mock-picture">{image ? <><img className="mock-picture-glow" src={image} alt="" aria-hidden="true" /><img src={image} alt={alt || ""} referrerPolicy="no-referrer" /></>
    : <div className="mock-picture-empty" aria-hidden="true"><span /><span /></div>}</div>;
  const words = <div className="mock-words"><strong className={`mock-headline mock-headline--${headlineSize(headline)}`}>{headline}</strong>{copy && <p>{copy}</p>}
    {["web", "phone", "email"].includes(frame) && <span className="mock-button">{action}</span>}</div>;
  return <div className={`mock mock--${frame}${dark ? " mock--dark" : ""}${playing ? " mock--playing" : ""}`} style={{ "--mock-columns": grid || 12 } as CSSProperties}>
    {frame === "web" && <div className="mock-chrome" aria-hidden="true"><i /><i /><i /><span /></div>}
    {frame === "phone" && <div className="mock-notch" aria-hidden="true" />}
    <div className="mock-canvas">
      {grid > 0 && <div className="mock-grid" aria-hidden="true">{Array.from({ length: grid }, (_, index) => <span key={index} />)}</div>}
      <div className="mock-mark">{mark}{frame === "web" && <span className="mock-nav" aria-hidden="true"><i /><i /><i /></span>}</div>
      {picture}{words}
    </div>
  </div>;
}

/** A mock-up with a button that saves the whole composed piece, not just its picture, as a PNG. */
export function DownloadableMockup({ fileName, notify, ...props }: Parameters<typeof Mockup>[0] & { fileName: string; notify?: (text: string) => void }) {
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
  return <div className="mock-download"><div ref={box}><Mockup {...props} /></div>
    <button type="button" className="byb-outline" onClick={() => void save()}><Download size={13} /> Download mock-up</button></div>;
}
