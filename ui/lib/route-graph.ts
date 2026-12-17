// The route-level App graph (pass 2 graft 1, option B's route structure), computed from the same
// GraphViewModel the state canvas draws: one node per route, merged edges with counts, BFS layers from
// the start state's route, and deterministic positions for a tall SVG (components/RouteGraph.tsx draws it).
// Pure and client-safe.
import type { GraphViewModel } from "./graph-view";

export const W = 360;
/** The advance of one 12 px monospace character (0.6 em), rounded up, for the label-collision pass. */
export const LABEL_CHAR_W = 7.3;
/** One label line: 12 px text and 2 px of air (graph.css draws labels, notes and counts at 12 px, text_min_rem). */
const LINE = 14;
const LABEL_GAP = 6;
const ROW = 120;
const TOP = 56;

export interface RouteModel {
  routes: {
    name: string; states: number; start: boolean; hub: boolean; within: number; layer: number; x: number; y: number; r: number;
    /** Pass 3 label-collision pass: the label as drawn (cut to its slot), its baseline and the note's. */
    label: string; labelY: number; noteY: number;
  }[];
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
    const r = radius(states[i]);
    // Labels hang under the layer's largest circle, so neighbours share their baselines.
    const rowR = Math.max(...row.map((k) => radius(states[k])));
    // Label-collision pass: neighbours in a crowded layer alternate between two label lines, so each
    // label may use two slots' width; it is cut to fit with "…" (the list under the graph has it whole).
    const slot = W / (row.length + 1);
    const stagger = row.length > 2 && pos % 2 === 1 ? 1 : 0;
    const room = Math.min(row.length > 2 ? 2 * slot : slot, 2 * Math.min(x0(pos, row.length), W - x0(pos, row.length))) - LABEL_GAP;
    const labelY = TOP + layer[i] * ROW + rowR + 18 + stagger * LINE;
    // In a staggered layer every note goes under both label lines, clear of the neighbour's label.
    const noteY = TOP + layer[i] * ROW + rowR + 18 + (row.length > 2 ? 2 * LINE : LINE);
    return {
      label: fit(name || "(no route)", Math.max(4, Math.floor(room / LABEL_CHAR_W))),
      labelY,
      noteY,
      name,
      states: states[i],
      start: i === startRoute,
      hub: i === hubRoute,
      within: within[i],
      layer: layer[i],
      x: x0(pos, row.length),
      y: TOP + layer[i] * ROW,
      r,
    };
  });
  return { routes, edges: [...merged.values()], height: TOP + Math.max(0, layers - 1) * ROW + 90 };
}


const radius = (states: number): number => 14 + Math.min(10, states * 2);
const x0 = (pos: number, n: number): number => Math.round((W * (pos + 1)) / (n + 1));

/** `s` cut to `max` characters with a trailing "…". */
const fit = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1)}…` : s);
