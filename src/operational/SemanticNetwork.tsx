import { ArrowRight } from "lucide-react";
import relationships from "./brand-relationships.json";
import type { BrandDiscovery, BrandFace, BrandSystem, BrandTerm, BrandWord } from "./brand-builder-types";

const termOrder: BrandTerm[] = ["first", "second", "notSecond", "notFirst"];

export default function SemanticNetwork({ system, axis, face, selectedId, onSelect }: {
  system: BrandSystem;
  axis: BrandDiscovery["axis"];
  face: BrandFace;
  selectedId: string;
  onSelect: (node: BrandWord) => void;
}) {
  const onFace = system.words.filter((word) => word.face === face);
  const selected = onFace.find(({ id }) => id === selectedId) || onFace[0];
  const activeTerms = relationships.find((entry) => entry.face === face)?.terms || [];
  const byId = new Map(system.words.map((word) => [word.id, word]));
  const connections = new Map(selected?.links.map((link) => [link.id, link]) || []);
  if (selected) {
    for (const node of system.words) {
      const returnLink = node.links.find((link) => link.id === selected.id);
      if (returnLink && !connections.has(node.id)) connections.set(node.id, { ...returnLink, id: node.id });
    }
  }
  return <section className="byb-semantic-network">
    <header><h3>Words and signs</h3>
      <div className="byb-axis-terms" aria-label="The four terms of the semiotic square">{termOrder.map((term) =>
        <span key={term} className={activeTerms.includes(term) ? "active" : ""}>{axis[term]}</span>)}</div>
    </header>
    <div className="byb-network-grid">
      <div className="byb-network-nodes">
        {(["word", "sign"] as const).map((kind) => {
          const nodes = onFace.filter((node) => (node.kind || "word") === kind);
          if (!nodes.length) return null;
          return <section key={kind} aria-label={kind === "sign" ? "Signs on this face" : "Words on this face"}>
            <h4>{kind === "sign" ? "Signs" : "Words"}</h4>
            {nodes.map((node) => <button key={node.id} aria-pressed={node.id === selected?.id} onClick={() => onSelect(node)}>
              {node.form && <span className={`byb-sign byb-sign--${node.form}`} aria-hidden="true" />}
              <span><strong>{node.word}</strong>{node.term && <small>{axis[node.term]}</small>}</span>
            </button>)}
          </section>;
        })}
      </div>
      {selected && <div className="byb-network-detail">
        <h4>{selected.word}</h4><p>{selected.meaning}</p><p className="byb-network-application">{selected.application}</p>
        {[...connections.values()].map((link) => {
          const target = byId.get(link.id);
          if (!target) return null;
          const pair = selected.term && target.term ? [axis[selected.term], axis[target.term]].join(" ↔ ") : "";
          return <article className="byb-network-link" key={target.id}>
            <button type="button" onClick={() => onSelect(target)}><span>{target.word}</span><ArrowRight size={15} /></button>
            {link.relation && <small>{link.relation} · {pair}</small>}
            <p>{link.reason}</p>
          </article>;
        })}
      </div>}
    </div>
    {system.depth && <details className="byb-depth-panel">
      <summary>Eight intersections · {system.depth.first} and {system.depth.second}</summary>
      <div className="byb-depth-grid">{(["first", "second"] as const).map((depth) => <section key={depth}>
        <h4>{system.depth?.[depth]}</h4>
        {system.depth?.vertices.filter((vertex) => vertex.depth === depth).map((vertex) => <article key={vertex.term}>
          <small>{axis[vertex.term]} + {system.depth?.[depth]}</small><strong>{vertex.name}</strong><p>{vertex.expression}</p>
        </article>)}
      </section>)}</div>
    </details>}
  </section>;
}
