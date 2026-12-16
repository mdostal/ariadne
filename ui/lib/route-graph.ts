// The route-level App graph (pass 2 graft 1, option B's route structure), computed from the same
// GraphViewModel the state canvas draws: one node per route, merged edges with counts, BFS layers from
// the start state's route, and deterministic positions for a tall SVG (components/RouteGraph.tsx draws it).
// Pure and client-safe.
import type { GraphViewModel } from "./graph-view";

export const W = 360;
const ROW = 120;
const TOP = 56;

export interface RouteModel {
  routes: { name: string; states: number; start: boolean; hub: boolean; within: number; layer: number; x: number; y: number; r: number }[];
  edges: { from: number; to: number; performed: number; inferred: number }[];
  height: number;
}

/** The route-level graph of `model`: merged edges, BFS layers from the start route, and positions. */
export function routeModel(model: Pick<GraphViewModel, "nodes" | "routes" | "edges">, hub: number | null): RouteModel {
  const R = model.routes.length;
  const states = Array.from({ length: R }, () => 0);
  const within = Array.from({ length: R }, () => 0);
  let startRoute = -1;
  for (const n of model.nodes) {
    states[n.routeId] += 1;
    if (n.start && startRoute < 0) startRoute = n.routeId;
  }
  const merged = new Map<string, { from: number; to: number; performed: number; inferred: number }>();
  for (const e of model.edges) {
    const a = model.nodes[e.from]?.routeId;
    const b = model.nodes[e.to]?.routeId;
    if (a === undefined || b === undefined) continue;
    if (a === b) {
      within[a] += 1;
      continue;
    }
    const key = `${a}>${b}`;
    const m = merged.get(key) ?? { from: a, to: b, performed: 0, inferred: 0 };
    m[e.kind] += 1;
    merged.set(key, m);
  }
  const adj = Array.from({ length: R }, () => new Set<number>());
  for (const m of merged.values()) adj[m.from].add(m.to);
  const layer = Array.from({ length: R }, () => -1);
  const root = startRoute >= 0 ? startRoute : 0;
  if (R > 0) {
    layer[root] = 0;
    const queue = [root];
    while (queue.length > 0) {
      const v = queue.shift()!;
      for (const w of [...adj[v]].sort((x, y) => x - y)) {
        if (layer[w] >= 0) continue;
        layer[w] = layer[v] + 1;
        queue.push(w);
      }
    }
  }
  const deepest = Math.max(0, ...layer);
  for (let i = 0; i < R; i++) if (layer[i] < 0) layer[i] = deepest + 1;
  const layers = Math.max(0, ...layer) + 1;
  const byLayer = Array.from({ length: layers }, (_, k) => layer.flatMap((l, i) => (l === k ? [i] : [])));
  const hubRoute = hub !== null ? model.nodes[hub]?.routeId ?? -1 : -1;
  const routes = model.routes.map((name, i) => {
    const row = byLayer[layer[i]];
    const pos = row.indexOf(i);
    return {
      name,
      states: states[i],
      start: i === startRoute,
      hub: i === hubRoute,
      within: within[i],
      layer: layer[i],
      x: Math.round((W * (pos + 1)) / (row.length + 1)),
      y: TOP + layer[i] * ROW,
      r: 14 + Math.min(10, states[i] * 2),
    };
  });
  return { routes, edges: [...merged.values()], height: TOP + Math.max(0, layers - 1) * ROW + 64 };
}

