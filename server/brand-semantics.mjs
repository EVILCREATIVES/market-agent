import relationships from "../src/operational/brand-relationships.json" with { type: "json" };

export const terms = ["first", "second", "notFirst", "notSecond"];
export const signForms = ["frame", "repeat", "line", "field", "cluster", "gesture"];
const text = (value, max = 320) => typeof value === "string" ? value.trim().slice(0, max) : "";

export function nodeSemantics(raw, face) {
  const relation = relationships.find((item) => item.face === face);
  const kind = ["word", "sign"].includes(raw?.kind) ? raw.kind : undefined;
  const term = relation?.terms.includes(raw?.term) ? raw.term : undefined;
  const form = kind === "sign" && signForms.includes(raw?.form) ? raw.form : undefined;
  return { kind, term, form };
}

export function semanticRelation(left, right) {
  if (!terms.includes(left) || !terms.includes(right)) return undefined;
  if (left === right) return "Shared term";
  const relation = relationships.find(({ terms: pair }) => pair.includes(left) && pair.includes(right));
  return {
    both: "Contrary", neither: "Subcontrary", first: "Implication", second: "Implication",
    "first-contradiction": "Contradiction", "second-contradiction": "Contradiction",
  }[relation?.face];
}

export function completeSemanticNetwork(nodes) {
  if (new Set(nodes.map(({ word }) => word.toLowerCase())).size !== nodes.length) return false;
  if (!relationships.every(({ face }) => {
    const here = nodes.filter((node) => node.face === face);
    return here.filter((node) => node.kind === "word" && node.term).length >= 2
      && here.filter((node) => node.kind === "sign" && node.term && node.form).length >= 2
      && new Set(here.map((node) => node.term)).size === 2;
  })) return false;
  const neighbors = new Map(nodes.map(({ id }) => [id, new Set()]));
  for (const node of nodes) for (const link of node.links) {
    if (!link.relation || !neighbors.has(link.id)) continue;
    neighbors.get(node.id).add(link.id);
    neighbors.get(link.id).add(node.id);
  }
  const reachable = new Set([nodes[0].id]);
  for (const id of reachable) for (const neighbor of neighbors.get(id)) reachable.add(neighbor);
  return reachable.size === nodes.length;
}

export function normalizeSemanticDepth(raw, axis) {
  const first = text(raw?.first, 100);
  const second = text(raw?.second, 100);
  const allTerms = [...terms.map((term) => axis?.[term]), first, second].filter(Boolean).map((term) => term.toLowerCase());
  if (!first || !second || new Set(allTerms).size !== allTerms.length) return undefined;
  const vertices = [];
  for (const depth of ["first", "second"]) for (const term of terms) {
    const item = Array.isArray(raw.vertices) && raw.vertices.find((vertex) => vertex?.depth === depth && vertex.term === term);
    const name = text(item?.name, 100);
    const expression = text(item?.expression);
    if (!name || !expression) return undefined;
    vertices.push({ depth, term, name, expression });
  }
  return { first, second, vertices };
}
