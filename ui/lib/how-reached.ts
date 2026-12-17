// How a state was first reached (pass 2, option C cards: "after click button “Open menu”"). Pure and
// client-safe: the caller passes what loadGraph returned. A state's `parent` and `via` keep its first
// discovery path (docs/graph-schema.md); the label is the edge from the parent that reached it, the
// crawler's own words (crawled text: rendered as a React text node only). The start state reads
// "start"; a state whose reaching edge is not in the file reads "" (nothing is made up).

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** State id -> "start", "after <edge label>", or "" when unknown. */
export function howReached(graph: { states?: unknown; edges?: unknown } | null): Map<string, string> {
  const out = new Map<string, string>();
  if (!graph) return out;
  const states = Array.isArray(graph.states) ? graph.states.filter(isObj) : [];
  const edges = Array.isArray(graph.edges) ? graph.edges.filter(isObj) : [];
  const firstEdge = new Map<string, string>();
  for (const e of edges) {
    const key = `${str(e.from)}>${str(e.to)}`;
    if (typeof e.to === "string" && !firstEdge.has(key) && str(e.label)) firstEdge.set(key, str(e.label));
  }
  for (const s of states) {
    const id = str(s.id);
    if (!id || out.has(id)) continue;
    if (s.parent === null || s.parent === undefined) {
      out.set(id, s.depth === 0 ? "start" : "");
      continue;
    }
    const label = firstEdge.get(`${str(s.parent)}>${id}`);
    out.set(id, label ? `after ${label}` : "");
  }
  return out;
}

/** In-edges per state over edges with a target (performed and inferred alike, from other states). */
export function reachedFrom(graph: { edges?: unknown } | null, stateId: string): number {
  if (!graph || !Array.isArray(graph.edges)) return 0;
  const from = new Set<string>();
  for (const e of graph.edges) if (isObj(e) && e.to === stateId && typeof e.from === "string" && e.from !== stateId) from.add(e.from);
  return from.size;
}
