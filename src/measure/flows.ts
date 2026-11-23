// Flow resolution (flows-resolve): every flow of a measured snapshot becomes one deterministic C5
// FlowPath, or 'not-found'. Three kinds: one `auto:<stateId>` flow per non-start state, the config
// flows (from / via / to matchers; the last step may press a blocked control) and the joined flows
// (segments resolved in their own crawl sets and concatenated at declared seams). Rules: docs/flows.md
// "Flow resolution".
//
// Paths are chosen here, never by an engine (grill H5): Dijkstra over traversable edges only
// (isTraversable in ./graph.ts) on an engine-independent approximate step cost, plus an unweighted
// fewest-hops count. Engines re-time the chosen path; path-selection-leaves writes scores.json.
//
// Bounds. A config flow or joined segment runs one Dijkstra and one BFS over (state, via stops
// passed): O((via + 1) * (V + E)) search nodes and edges each. All auto flows share one Dijkstra and
// one BFS, and their paths together hold at most MAX_AUTO_FLOW_STEPS steps. The caps below refuse
// anything larger, and a refused flow is 'not-found' with an error that names the cap.
//
// The search itself is pure. The only file access is segmentReadIn(), which lists crawl sets through
// the descriptor-checked readers of src/read; nothing here reaches node:sqlite, src/store.ts,
// playwright or the crawler, and no path is resolved from this module's own location.
import { readdirSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { ConfigError } from '../config.ts';
import { isSetId } from '../crawl/crawl-set-types.ts';
import type { ActionRef, Control, Edge, Graph, ViewportClass } from '../model.ts';
import { PathEscapeError } from '../paths.ts';
import { readCrawlSetManifest, readRun } from '../read/sets.ts';
import { NotFoundError, resolveIn } from '../read/validate.ts';
import { isJoinedFlow, MAX_JOINED_SEGMENTS, MAX_VIA_STOPS, type FlowDecl, type JoinedFlowDecl } from './config.ts';
import { coverageCounts, graphCoverage } from './coverage.ts';
import type { EnginePreset, FlowPath, PathStep } from './engines/types.ts';
import { bfs, buildTraversableGraph, isTraversable, simpleView, startState, type SimpleGraph, type TraversableGraph } from './graph.ts';
import { matchablePageFromState, matches, matchText, type MatchablePage, type StateMatcher } from './matcher.ts';
import type { Coverage, FlowRecord, ResolvedMeasureConfig } from './scores.ts';

// ---------- caps ----------

// MAX_VIA_STOPS (16) and MAX_JOINED_SEGMENTS (8) are declared in ./config.ts, where
// validateMeasureConfig refuses a config past them; resolution checks them again for a config that
// skipped validation.
export { MAX_JOINED_SEGMENTS, MAX_VIA_STOPS };
/** The largest graph a path is searched in. A larger one resolves no flow. */
export const MAX_SEARCH_STATES = 20_000;
export const MAX_SEARCH_EDGES = 400_000;
/**
 * The most steps all auto-flow paths of one snapshot may hold together. Auto flows are built in
 * discovery order; one whose path would pass the total is 'not-found' with an error naming this cap,
 * so the paths of a deep graph (V states x path length) stay bounded.
 */
export const MAX_AUTO_FLOW_STEPS = 200_000;

// ---------- result ----------

/**
 * One flow as flow resolution leaves it: the C2 FlowRecord fields this story owns, plus why a flow
 * was not found and how much of the graph the answer rests on. path-selection-leaves adds `leaves`
 * and `timings`. A step's `action` and `control` are the graph's own objects: read, never change.
 */
export interface ResolvedFlow extends Pick<FlowRecord, 'id' | 'name' | 'kind' | 'status' | 'path' | 'fewestHops'> {
  /** Why the flow is 'not-found' (names the matcher, the control or the segment config); null when resolved. */
  error: string | null;
  /**
   * graphCoverage of the graph searched (for a joined flow, of all its segments' graphs). On anything
   * but 'complete' a resolved path is the cheapest found so far, and a 'not-found' goal may still exist.
   */
  coverage: Coverage;
}

export interface ResolveFlowsOptions {
  /**
   * The crawl config path of the crawl set `graph` is a member of (set.json `configPath`). A joined
   * flow is resolved only on members whose config is its segments[0].config; with null or no value,
   * joined flows are left out.
   */
  memberConfigPath?: string | null;
  /** The graph a joined segment resolves in, by absolute crawl config path (segmentGraphLookup); null when there is none. */
  segmentGraph?: (configPath: string) => Graph | null;
  /** What a relative `segment.config` or `memberConfigPath` resolves against. Default: the measure config file's directory (cfg.sourcePath), else the working directory. */
  configDir?: string;
}

// ---------- approximate step cost ----------

/**
 * The preset path selection uses for `viewportClass`: cfg.presets[cfg.presetFor[viewportClass]], or
 * null when that preset is not declared. Throws ConfigError when it is declared but one of the
 * constants the step cost reads is missing or not finite, or a step would cost less than zero.
 */
export function stepPreset(cfg: Pick<ResolvedMeasureConfig, 'presets' | 'presetFor'>, viewportClass: ViewportClass): EnginePreset | null {
  const name = cfg.presetFor[viewportClass];
  if (typeof name !== 'string' || !Object.hasOwn(cfg.presets, name)) return null;
  const p = cfg.presets[name] as Partial<EnginePreset> | null;
  const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  const bad = (what: string): ConfigError => new ConfigError(`presets.${name}: ${what}`);
  if (typeof p !== 'object' || p === null) throw bad('must be an object');
  if (typeof p.touch !== 'boolean') throw bad('touch must be true or false');
  for (const k of ['K', 'B', 'M'] as const) if (!num(p.klm?.[k]) || p.klm[k] < 0) throw bad(`klm.${k} must be a finite number >= 0`);
  const pointing = p.touch ? p.tap : p.fitts;
  const field = p.touch ? 'tap' : 'fitts';
  if (!num(pointing?.a) || !num(pointing.b)) throw bad(`${field}.a and ${field}.b must be finite numbers`);
  if (pointing.a + 2 * pointing.b < 0) throw bad(`${field}.a + 2 * ${field}.b must be >= 0`);
  return p as EnginePreset;
}

/**
 * The approximate cost of one step, in seconds, from the preset's constants only: no control box and
 * no engine, so every engine re-times the same path. Pbar is a fixed 2-bit pointing estimate:
 * fitts.a + 2 * fitts.b (touch: tap.a + 2 * tap.b).
 *   click, or a blocked press:  M + Pbar + 2B     (touch: M + Pbar)
 *   type:                       click + K * length(action.value ?? '')
 *   select:                     M + 2 * (Pbar + 2B)   (touch: M + 2 * Pbar): open the list, pick the option
 *   navigate:                   M
 * With no preset (null) every step costs 1, so the cheapest path is a fewest-hops path.
 */
export function approxStepCost(action: Pick<ActionRef, 'type' | 'value'>, preset: EnginePreset | null): number {
  if (preset === null) return 1;
  const { K, B, M } = preset.klm;
  const press = preset.touch ? preset.tap.a + 2 * preset.tap.b : preset.fitts.a + 2 * preset.fitts.b + 2 * B;
  switch (action.type) {
    case 'type': return M + press + K * (action.value ?? '').length;
    case 'select': return M + 2 * press;
    case 'navigate': return M;
    default: return M + press;
  }
}

/** Whole micro-units of approxStepCost, so equal costs compare equal however the steps are summed. */
function costUnits(action: Pick<ActionRef, 'type' | 'value'>, preset: EnginePreset | null): number {
  return Math.round(approxStepCost(action, preset) * 1e6);
}

// ---------- the search context ----------

/** A path step before its flow assigns a segment. */
type Step = Omit<PathStep, 'segment'>;

/** Everything path search reads of one snapshot, built once per graph (flowSearch). */
export interface FlowSearch {
  graph: Pick<Graph, 'snapshot' | 'states' | 'edges'>;
  preset: EnginePreset | null;
  tg: TraversableGraph;
  simple: SimpleGraph;
  /** Per node: its traversable out-edges as indexes into tg.edges, in graph.edges order. */
  out: number[][];
  /** Per tg edge: its approximate cost in whole micro-units. */
  cost: number[];
  /** Per node: every recorded edge from it (traversable or not), in graph.edges order. */
  edgesFrom: Edge[][];
  /** Per node: its MatchablePage (matchablePageFromState). */
  pages: MatchablePage[];
  /** The start state's node (startState in ./graph.ts), or -1. */
  start: number;
  coverage: Coverage;
  /** Why no path is searched in this graph (a cap), or null. */
  refused: string | null;
}

/** Builds the search context of `graph` for `preset` (stepPreset). O(V + E), plus the controls of every state. */
export function flowSearch(graph: FlowSearch['graph'], preset: EnginePreset | null): FlowSearch {
  const coverage = graphCoverage(graph.states);
  const tooLarge = graph.states.length > MAX_SEARCH_STATES || graph.edges.length > MAX_SEARCH_EDGES;
  if (tooLarge) {
    const refused = `the graph has ${graph.states.length} states and ${graph.edges.length} edges; paths are searched in at most ${MAX_SEARCH_STATES} states and ${MAX_SEARCH_EDGES} edges`;
    const tg: TraversableGraph = { nodes: [], index: new Map(), edges: [], outNeighbors: [], inNeighbors: [] };
    return { graph, preset, tg, simple: simpleView(tg), out: [], cost: [], edgesFrom: [], pages: [], start: -1, coverage, refused };
  }
  const tg = buildTraversableGraph(graph);
  const out: number[][] = tg.nodes.map(() => []);
  const cost: number[] = [];
  tg.edges.forEach((e, i) => {
    out[e.from].push(i);
    cost.push(costUnits(e.edge.action, preset));
  });
  const edgesFrom: Edge[][] = tg.nodes.map(() => []);
  for (const e of graph.edges) {
    const from = tg.index.get(e.from);
    if (from !== undefined) edgesFrom[from].push(e);
  }
  const start = startState(graph);
  return {
    graph, preset, tg, simple: simpleView(tg), out, cost, edgesFrom,
    pages: graph.states.map((st) => matchablePageFromState(st)),
    start: start ? (tg.index.get(start.id) ?? -1) : -1,
    coverage, refused: null,
  };
}

/** The nodes whose state satisfies `m`, in discovery order (matches() over matchablePageFromState). */
function matching(s: FlowSearch, m: StateMatcher): number[] {
  const hit: number[] = [];
  for (let i = 0; i < s.pages.length; i++) if (matches(m, s.pages[i])) hit.push(i);
  return hit;
}

/** The control of node `v` with `key`, or null (a navigate step has none). */
function controlOf(s: FlowSearch, v: number, key: string | null): Control | null {
  if (key === null) return null;
  return s.graph.states[v].controls.find((c) => c.key === key) ?? null;
}

// ---------- Dijkstra ----------

type HeapItem = [cost: number, hops: number, origin: number, id: number];

/** A binary min-heap of (cost, hops, origin, id), ordered in that order. */
class Heap {
  private readonly items: HeapItem[] = [];
  get size(): number { return this.items.length; }
  private static less(a: HeapItem, b: HeapItem): boolean {
    for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i];
    return a[3] < b[3];
  }
  push(item: HeapItem): void {
    const h = this.items;
    let i = h.push(item) - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!Heap.less(h[i], h[parent])) break;
      [h[i], h[parent]] = [h[parent], h[i]];
      i = parent;
    }
  }
  pop(): HeapItem {
    const h = this.items;
    const top = h[0];
    const last = h.pop()!;
    if (h.length > 0) {
      h[0] = last;
      for (let i = 0; ;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < h.length && Heap.less(h[l], h[m])) m = l;
        if (r < h.length && Heap.less(h[r], h[m])) m = r;
        if (m === i) break;
        [h[i], h[m]] = [h[m], h[i]];
        i = m;
      }
    }
    return top;
  }
}

/** Per stop set: 1 for each node in it. */
function masksOf(n: number, sets: readonly (readonly number[])[]): Uint8Array[] {
  return sets.map((set) => {
    const mask = new Uint8Array(n);
    for (const v of set) mask[v] = 1;
    return mask;
  });
}

/** The layer reached on arriving at node `v` in layer `k`: every stop `v` satisfies next is passed. */
function advance(stops: readonly Uint8Array[], v: number, k: number): number {
  while (k < stops.length && stops[k][v] === 1) k++;
  return k;
}

/**
 * Labels of the layered search. A search node is (stops passed k, node v), with id k * n + v. For
 * each: the lowest (cost, hops, origin) from the sources, the tg edge it arrives by (-1 at a source)
 * and the search node that edge leaves.
 */
interface Labels { n: number; cost: Float64Array; hops: Int32Array; origin: Int32Array; prevEdge: Int32Array; prevId: Int32Array }

/**
 * Multi-source Dijkstra over the traversable edges, layered by how many `stops` (via sets, in order)
 * the walk has passed: arriving at a node passes every next stop it satisfies. The label is
 * (cost, hops, origin), compared in that order: the lowest approximate cost, then the fewest steps,
 * then the lower discovery order of the source the path starts at. So the label of (all stops passed,
 * v) is the best walk to v through the stops in order, whatever the stops each prefix would have
 * preferred, and a tie between two `from` states never depends on the states in between.
 * Deterministic: search nodes leave the heap by label, then id; edges are relaxed in graph.edges
 * order; a label changes only when strictly better. O((stops + 1) * (V + E) * log).
 */
function dijkstra(s: FlowSearch, sources: readonly number[], stops: readonly Uint8Array[] = []): Labels {
  const n = s.tg.nodes.length;
  const size = n * (stops.length + 1);
  const cost = new Float64Array(size).fill(Infinity);
  const hops = new Int32Array(size).fill(-1);
  const origin = new Int32Array(size).fill(-1);
  const prevEdge = new Int32Array(size).fill(-1);
  const prevId = new Int32Array(size).fill(-1);
  const heap = new Heap();
  for (const v of sources) {
    const id = advance(stops, v, 0) * n + v;
    if (cost[id] === 0) continue; // a node is its own origin, so it is queued once
    cost[id] = 0;
    hops[id] = 0;
    origin[id] = v;
    heap.push([0, 0, v, id]);
  }
  while (heap.size > 0) {
    const [c, h, o, id] = heap.pop();
    if (c !== cost[id] || h !== hops[id] || o !== origin[id]) continue; // a label that was improved after it was queued
    const v = id % n;
    const k = (id - v) / n;
    for (const ei of s.out[v]) {
      const w = s.tg.edges[ei].to;
      const next = advance(stops, w, k) * n + w;
      const nc = c + s.cost[ei];
      if (nc < cost[next] || (nc === cost[next] && (h + 1 < hops[next] || (h + 1 === hops[next] && o < origin[next])))) {
        cost[next] = nc;
        hops[next] = h + 1;
        origin[next] = o;
        prevEdge[next] = ei;
        prevId[next] = id;
        heap.push([nc, h + 1, o, next]);
      }
    }
  }
  return { n, cost, hops, origin, prevEdge, prevId };
}

/** The steps of the labelled path that ends at search node `id`, in order. */
function pathTo(s: FlowSearch, lab: Labels, id: number): Step[] {
  const steps: Step[] = [];
  while (lab.prevEdge[id] !== -1) {
    const e = s.tg.edges[lab.prevEdge[id]];
    steps.push({ from: e.edge.from, to: e.edge.to, action: e.edge.action, control: controlOf(s, e.from, e.edge.action.controlKey), blocked: false });
    id = lab.prevId[id];
  }
  return steps.reverse();
}

/**
 * C4 match precedence over the candidates reached in `layer`: lowest cost, then fewer hops, then
 * lower discovery order. -1 when none is reachable.
 */
function bestOf(lab: Labels, layer: number, candidates: readonly number[]): number {
  const at = layer * lab.n;
  let best = -1;
  for (const v of candidates) {
    const c = lab.cost[at + v];
    if (c === Infinity) continue;
    if (best === -1 || c < lab.cost[at + best] || (c === lab.cost[at + best]
      && (lab.hops[at + v] < lab.hops[at + best] || (lab.hops[at + v] === lab.hops[at + best] && v < best)))) best = v;
  }
  return best;
}

/** One cheapest path: where it starts and ends (state ids), its steps, and its approximate cost in seconds. */
export interface CheapestPath { from: string; to: string; steps: Step[]; cost: number }

/**
 * The cheapest path from any of `sources` to any of `targets` (node indexes of `s.tg`) that passes a
 * node of each `via` set in order, by the C4 precedence: the target with the lowest approximate cost,
 * then fewer hops, then the lower discovery order; an equal path from two sources starts at the one
 * discovered first. Null when no target is reachable over traversable edges. A source that is itself
 * a target (and every stop) gives a path of no steps.
 */
export function cheapestPath(s: FlowSearch, sources: readonly number[], targets: readonly number[], via: readonly (readonly number[])[] = []): CheapestPath | null {
  const lab = dijkstra(s, sources, masksOf(s.tg.nodes.length, via));
  const target = bestOf(lab, via.length, targets);
  if (target === -1) return null;
  const id = via.length * lab.n + target;
  return { from: s.tg.nodes[lab.origin[id]], to: s.tg.nodes[target], steps: pathTo(s, lab, id), cost: lab.cost[id] / 1e6 };
}

// ---------- fewest hops ----------

/**
 * The fewest traversable steps from any of `sources` to any of `targets` that pass, in order, a node
 * of each `via` set on the way (a node may satisfy several stops at once, and a source or target may
 * be a stop). Unweighted BFS over (node, stops passed): O((via + 1) * (V + E)). Null when there is no
 * such walk. Same unit as FlowPath.steps, so fewestHops <= steps for the path the same ends resolve to.
 */
export function fewestHops(s: FlowSearch, sources: readonly number[], targets: readonly number[], via: readonly (readonly number[])[] = []): number | null {
  const n = s.simple.n;
  const layers = via.length + 1;
  const stops = masksOf(n, via);
  const isTarget = new Uint8Array(n);
  for (const v of targets) isTarget[v] = 1;
  const dist = new Int32Array(n * layers).fill(-1);
  const queue = new Int32Array(n * layers);
  let head = 0;
  let tail = 0;
  for (const v of sources) {
    const id = advance(stops, v, 0) * n + v;
    if (dist[id] !== -1) continue;
    dist[id] = 0;
    queue[tail++] = id;
  }
  while (head < tail) {
    const id = queue[head++];
    const v = id % n;
    const k = (id - v) / n;
    if (k === via.length && isTarget[v] === 1) return dist[id];
    for (const w of s.simple.out[v]) {
      const next = advance(stops, w, k) * n + w;
      if (dist[next] !== -1) continue;
      dist[next] = dist[id] + 1;
      queue[tail++] = next;
    }
  }
  return null;
}

// ---------- the last step of a `to.control` flow ----------

/** One way to press the `to.control` control on a state: the step it adds and its cost in micro-units. */
interface Press { step: Step; cost: number }

/**
 * How the control `to.control` names can be pressed on node `v`, in State.controls order, then
 * graph.edges order. For each non-hidden control with the role (when given) and a matching name:
 *   - a traversable edge the crawler recorded for it is a normal last step (blocked false);
 *   - an edge that maps the control without pressing it (to null, a risk, activated false: risky,
 *     robots, excluded, a blocked redirect) is the blocked last step (to null, blocked true);
 *   - with neither, a control whose own `risk` is set still gives the blocked last step.
 * A control that was pressed with a result outside the graph (budget:*, left-app, a new tab with no
 * state) gives no press: the notes of those edges are returned in `outside`. A control never pressed
 * and not risky gives nothing. No outcome is made up.
 */
function pressesAt(s: FlowSearch, v: number, m: NonNullable<StateMatcher['control']>): { presses: Press[]; outside: string[] } {
  const st = s.graph.states[v];
  const role = m.role?.toLowerCase();
  const presses: Press[] = [];
  const outside: string[] = [];
  for (const c of st.controls) {
    if (c.visibility === 'hidden') continue;
    if (role !== undefined && c.role.toLowerCase() !== role) continue;
    if (!matchText(m.name, c.name, 'name')) continue;
    const before = presses.length;
    const exits: string[] = [];
    for (const e of s.edgesFrom[v]) {
      if (e.action.controlKey !== c.key) continue;
      if (isTraversable(e) && s.tg.index.has(e.to as string)) {
        presses.push({ step: { from: st.id, to: e.to, action: e.action, control: c, blocked: false }, cost: costUnits(e.action, s.preset) });
      } else if (e.to === null && e.risk !== null && !e.activated) {
        presses.push({ step: { from: st.id, to: null, action: e.action, control: c, blocked: true }, cost: costUnits(e.action, s.preset) });
      } else {
        exits.push(e.note ?? 'an edge to a state that is not in the graph');
      }
    }
    if (presses.length === before && c.risk !== null) {
      const action: ActionRef = { type: 'click', controlKey: c.key, value: c.href };
      presses.push({ step: { from: st.id, to: null, action, control: c, blocked: true }, cost: costUnits(action, s.preset) });
    } else if (presses.length === before) {
      outside.push(...exits);
    }
  }
  return { presses, outside };
}

// ---------- config flows and joined segments ----------

/** The ends of a config flow or of one joined segment. */
export interface FlowEnds { from?: StateMatcher; to: StateMatcher; via?: StateMatcher[] }

type EndsResult = { ok: true; steps: Step[]; fewestHops: number } | { ok: false; error: string };

const shownMatcher = (m: StateMatcher): string => JSON.stringify(m);

/** What a 'not-found' error adds on a graph that is not fully explored, or after logged reach failures (t-034). */
function coverageNote(s: FlowSearch): string {
  const notes: string[] = [];
  if (s.coverage !== 'complete') {
    const c = coverageCounts(s.graph.states);
    notes.push(`the crawl is ${s.coverage}: ${c.partial + c.unexplored} of ${s.graph.states.length} states are not fully explored, so a fuller crawl may find it`);
  }
  const unreachable = s.graph.snapshot.stats.unreachableStates;
  if (unreachable > 0) notes.push(`the crawl logged ${unreachable} unreachable state${unreachable === 1 ? '' : 's'}: reach() may have failed and left edges out (t-034)`);
  return notes.length > 0 ? ` (${notes.join('; ')})` : '';
}

/**
 * Resolves `from` / `via` / `to` in one graph. `from` defaults to the start state. One layered search
 * (dijkstra) covers the whole flow, so the path is the best by the C4 precedence over all of it: the
 * lowest total approximate cost through the `via` stops in order, then fewer hops, then the `to`
 * state discovered first, then the `from` state discovered first. A stop is never chosen for being
 * near when the rest of the flow cannot be reached from it. A `to.control` adds the last step that
 * presses the control (pressesAt), chosen with the path by total cost, then hops, then discovery
 * order, then control and edge order.
 */
export function resolveEnds(s: FlowSearch, ends: FlowEnds): EndsResult {
  const fail = (error: string): EndsResult => ({ ok: false, error: `${error}${coverageNote(s)}` });
  if (s.refused !== null) return { ok: false, error: s.refused };
  const via = ends.via ?? [];
  if (via.length > MAX_VIA_STOPS) return { ok: false, error: `via lists ${via.length} stops; at most ${MAX_VIA_STOPS} are resolved` };
  try {
    let sources: number[];
    if (ends.from === undefined) {
      if (s.start === -1) return fail('the snapshot has no start state');
      sources = [s.start];
    } else {
      sources = matching(s, ends.from);
      if (sources.length === 0) return fail(`from matches no state: ${shownMatcher(ends.from)}`);
    }
    const stops: number[][] = [];
    for (const [i, m] of via.entries()) {
      const set = matching(s, m);
      if (set.length === 0) return fail(`via[${i}] matches no state: ${shownMatcher(m)}`);
      stops.push(set);
    }
    let targets = matching(s, ends.to);
    if (targets.length === 0) return fail(`to matches no state: ${shownMatcher(ends.to)}`);
    const presses = new Map<number, Press[]>();
    const control = ends.to.control;
    if (control !== undefined) {
      const outside = new Set<string>();
      for (const v of targets) {
        const found = pressesAt(s, v, control);
        if (found.presses.length > 0) presses.set(v, found.presses);
        for (const note of found.outside) outside.add(note);
      }
      if (presses.size === 0 && outside.size > 0) {
        return fail(`control pressed, but its result is outside the graph (${[...outside].join(', ')}): no state matching to ${shownMatcher(ends.to)} has that control with a result in the graph or a risk`);
      }
      if (presses.size === 0) {
        return fail(`control never pressed: no state matching to ${shownMatcher(ends.to)} has that control with a recorded result or a risk`);
      }
      targets = targets.filter((v) => presses.has(v));
    }

    const n = s.tg.nodes.length;
    const last = via.length;
    const lab = dijkstra(s, sources, masksOf(n, stops));
    const fromLabel = ends.from === undefined ? 'the start state' : `a state matching from ${shownMatcher(ends.from)}`;
    /** Names the first stop, or `to`, that no walk reaches after passing the stops before it. */
    const unreachable = (): EndsResult => {
      let deepest = 0;
      for (let id = 0; id < lab.cost.length; id++) if (lab.cost[id] !== Infinity) deepest = Math.max(deepest, Math.floor(id / n));
      const past = deepest > 0 ? `, past via[${deepest - 1}],` : '';
      const goal = deepest < last ? `via[${deepest}] ${shownMatcher(via[deepest])}` : `to ${shownMatcher(ends.to)}`;
      return fail(`no traversable path from ${fromLabel}${past} to a state matching ${goal}`);
    };
    let steps: Step[];
    if (control === undefined) {
      const target = bestOf(lab, last, targets);
      if (target === -1) return unreachable();
      steps = pathTo(s, lab, last * n + target);
    } else {
      // Total (cost, hops) with the press; a strict comparison keeps the first of equals, so ties go to
      // the lower discovery order, then the earlier control, then the earlier edge.
      let best: { id: number; press: Press; cost: number } | null = null;
      for (const v of targets) {
        const id = last * n + v;
        if (lab.cost[id] === Infinity) continue;
        for (const press of presses.get(v)!) {
          const cost = lab.cost[id] + press.cost;
          if (best === null || cost < best.cost || (cost === best.cost && lab.hops[id] < lab.hops[best.id])) best = { id, press, cost };
        }
      }
      if (best === null) return unreachable();
      steps = [...pathTo(s, lab, best.id), best.press.step];
    }
    const hops = fewestHops(s, sources, targets, stops);
    // A path was found, so the same walk exists for the BFS; null here would be a bug, not a result.
    if (hops === null) throw new Error('flows: a path was found but fewestHops found none');
    return { ok: true, steps, fewestHops: hops + (control === undefined ? 0 : 1) };
  } catch (e) {
    // A pattern that skipped validation is refused by the matcher, never run (SEC MOD-9).
    if (e instanceof ConfigError) return { ok: false, error: e.message };
    throw e;
  }
}

const viewportOf = (s: FlowSearch): FlowPath['viewport'] => ({ ...s.graph.snapshot.viewport });

function notFound(id: string, name: string, kind: ResolvedFlow['kind'], error: string, coverage: Coverage): ResolvedFlow {
  return { id, name, kind, status: 'not-found', path: null, fewestHops: null, error, coverage };
}

/** One config flow in `s`: every step is segment 0 and there is no seam. */
export function resolveConfigFlow(decl: FlowDecl, s: FlowSearch): ResolvedFlow {
  const r = resolveEnds(s, decl);
  if (!r.ok) return notFound(decl.id, decl.name, 'config', r.error, s.coverage);
  const path: FlowPath = { flowId: decl.id, steps: r.steps.map((st) => ({ ...st, segment: 0 })), seams: [], viewport: viewportOf(s) };
  return { id: decl.id, name: decl.name, kind: 'config', status: 'resolved', path, fewestHops: r.fewestHops, error: null, coverage: s.coverage };
}

// ---------- auto flows ----------

/**
 * One flow per non-start state, in discovery order: id `auto:<stateId>`, name `Reach <title or
 * route>`, the cheapest path from the start state to that state (matched by id, not by a matcher).
 * fewestHops is the BFS hop count from the start, the same value as levels.minSteps. A state with no
 * traversable path from the start is 'not-found'. One Dijkstra and one BFS for all of them. A
 * snapshot with no start state has no auto flow.
 *
 * Memory: the paths together hold at most MAX_AUTO_FLOW_STEPS steps. A path's length is known from
 * its label before it is built; a flow whose path would pass the total is 'not-found' with an error
 * naming the cap, and later, shorter flows are still built.
 */
export function autoFlows(s: FlowSearch): ResolvedFlow[] {
  if (s.start === -1 || s.refused !== null) return [];
  const lab = dijkstra(s, [s.start]);
  const hops = bfs(s.simple, s.start);
  const flows: ResolvedFlow[] = [];
  let total = 0;
  s.graph.states.forEach((st, v) => {
    if (v === s.start) return;
    const id = `auto:${st.id}`;
    const name = `Reach ${st.title || st.route}`;
    if (lab.cost[v] === Infinity || s.tg.index.get(st.id) !== v) {
      flows.push(notFound(id, name, 'auto', `no traversable path from the start state to state ${st.id}${coverageNote(s)}`, s.coverage));
      return;
    }
    if (total + lab.hops[v] > MAX_AUTO_FLOW_STEPS) {
      flows.push(notFound(id, name, 'auto', `auto-flow step cap: this path has ${lab.hops[v]} steps and the snapshot's auto flows already hold ${total}; together they hold at most ${MAX_AUTO_FLOW_STEPS}`, s.coverage));
      return;
    }
    total += lab.hops[v];
    const path: FlowPath = { flowId: id, steps: pathTo(s, lab, v).map((step) => ({ ...step, segment: 0 })), seams: [], viewport: viewportOf(s) };
    flows.push({ id, name, kind: 'auto', status: 'resolved', path, fewestHops: hops[v], error: null, coverage: s.coverage });
  });
  return flows;
}

// ---------- joined flows ----------

/** The absolute form of a crawl config path: as written when absolute, else under `baseDir`. */
function absConfig(path: string, baseDir: string): string {
  return isAbsolute(path) ? resolve(/*turbopackIgnore: true*/ path) : resolve(/*turbopackIgnore: true*/ baseDir, path);
}

/** What resolveJoined needs beyond the declaration. */
export interface JoinedContext {
  /** The search context of the member being measured: segment 0 resolves in it. */
  search: FlowSearch;
  /** The absolute crawl config path of that member's crawl set, or null when it is in none. */
  memberConfigPath: string | null;
  /** What a relative segment.config resolves against. */
  configDir: string;
  /** The search context of a later segment's graph by absolute config path; null when no crawl set matches. */
  segmentSearch: (configPath: string) => FlowSearch | null;
}

/** The coverage of several graphs taken together. */
function joinCoverage(parts: readonly Coverage[]): Coverage {
  if (parts.every((c) => c === 'complete')) return 'complete';
  if (parts.every((c) => c === 'unexplored')) return 'unexplored';
  return 'partial';
}

/**
 * One joined flow, or null when this member is not one it is resolved on. The record belongs to the
 * members crawled with segments[0].config: segment 0 resolves in the member's own graph, and every
 * later segment in the graph `segmentSearch` gives for its config (the most recent crawl-set member of
 * the same viewport class). The segments' steps are concatenated, each carrying its segment index, and
 * `seams` holds the index of the first step of each segment after the first. The role switch at a
 * seam is declared and shown, never crawled. A segment whose crawl set is missing, or that does not
 * resolve, makes the whole flow 'not-found', and the error names the segment and its config.
 */
export function resolveJoined(decl: JoinedFlowDecl, ctx: JoinedContext): ResolvedFlow | null {
  const first = decl.segments[0];
  if (first === undefined || ctx.memberConfigPath === null || absConfig(first.config, ctx.configDir) !== ctx.memberConfigPath) return null;
  const cls = ctx.search.graph.snapshot.viewport.class;
  if (decl.segments.length > MAX_JOINED_SEGMENTS) {
    return notFound(decl.id, decl.name, 'joined', `the flow lists ${decl.segments.length} segments; at most ${MAX_JOINED_SEGMENTS} are resolved`, ctx.search.coverage);
  }
  const steps: PathStep[] = [];
  const seams: number[] = [];
  const coverages: Coverage[] = [];
  let hops = 0;
  for (const [i, seg] of decl.segments.entries()) {
    const config = absConfig(seg.config, ctx.configDir);
    const where = `segment ${i} (role ${seg.role}, config ${config})`;
    let s: FlowSearch | null;
    try {
      s = i === 0 ? ctx.search : ctx.segmentSearch(config);
    } catch (e) {
      return notFound(decl.id, decl.name, 'joined', `${where}: its crawl set cannot be read: ${(e as Error).message}`, joinCoverage([...coverages, 'unexplored']));
    }
    if (s === null || s.graph.snapshot.viewport.class !== cls) {
      return notFound(decl.id, decl.name, 'joined', `${where}: no crawl set with a crawled ${cls} member was crawled with this config`, joinCoverage([...coverages, 'unexplored']));
    }
    coverages.push(s.coverage);
    const r = resolveEnds(s, seg);
    if (!r.ok) return notFound(decl.id, decl.name, 'joined', `${where}: ${r.error}`, joinCoverage(coverages));
    if (i > 0) seams.push(steps.length);
    for (const st of r.steps) steps.push({ ...st, segment: i });
    hops += r.fewestHops;
  }
  const path: FlowPath = { flowId: decl.id, steps, seams, viewport: viewportOf(ctx.search) };
  return { id: decl.id, name: decl.name, kind: 'joined', status: 'resolved', path, fewestHops: hops, error: null, coverage: joinCoverage(coverages) };
}

// ---------- joined segments: finding the crawl set ----------

/** What segmentGraphLookup reads: the crawl sets with their config path and members, and a member's graph. */
export interface SegmentRead {
  crawlSets(): { id: string; createdAt: string; configPath: string;
    members: { viewportName: string; viewportClass: ViewportClass; snapshotId: string | null }[] }[];
  /** The graph of a snapshot (ReadApi.loadGraph); throws NotFoundError when there is none. */
  loadGraph(snapshotId: string): Graph;
}

/**
 * The SegmentRead of a runs root: every readable <root>/sets/<setId>/set.json (readCrawlSetManifest)
 * and each member's graph (readRun), through the descriptor-checked readers of src/read. A directory
 * that is not a set id, a symlink, or a malformed manifest is skipped. Reads on every call.
 */
export function segmentReadIn(runsRootDir: string): SegmentRead {
  const root = resolveIn(runsRootDir);
  return {
    crawlSets() {
      let names: string[];
      try {
        names = readdirSync(resolveIn(root, 'sets'));
      } catch {
        return []; // no sets directory, or it resolves outside the runs root
      }
      const sets: ReturnType<SegmentRead['crawlSets']> = [];
      for (const name of names.sort()) {
        if (!isSetId(name)) continue;
        try {
          const m = readCrawlSetManifest(root, name);
          sets.push({
            id: m.id, createdAt: m.createdAt, configPath: m.configPath,
            members: m.members.map((mem, i) => ({ viewportName: mem.viewportName, viewportClass: m.viewports[i].class, snapshotId: mem.snapshotId })),
          });
        } catch (e) {
          if (!(e instanceof ConfigError) && !(e instanceof PathEscapeError)) throw e;
        }
      }
      return sets;
    },
    loadGraph: (snapshotId) => readRun(root, snapshotId).graph,
  };
}

/**
 * The lookup resolveFlows uses for joined segments: the graph of the most recent crawl-set member
 * crawled with a config, at `viewportClass`. Sets are tried newest first (createdAt, then id); a set
 * counts when its set.json `configPath` is the same absolute path as the one asked for; in it, the
 * member named `viewportName` is preferred, else the first member of the class in manifest order. A
 * member with no snapshot, no readable graph, a graph of another crawl set or of another class is
 * passed over. Null when nothing matches. Answers are kept per path for the life of the lookup.
 */
export function segmentGraphLookup(read: SegmentRead, viewportClass: ViewportClass, viewportName?: string): (configPath: string) => Graph | null {
  let sets: ReturnType<SegmentRead['crawlSets']> | null = null;
  const answers = new Map<string, Graph | null>();
  const time = (iso: string): number => Date.parse(iso) || 0;
  const find = (configPath: string): Graph | null => {
    sets ??= read.crawlSets().slice().sort((a, b) => time(b.createdAt) - time(a.createdAt) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
    for (const set of sets) {
      if (!isAbsolute(set.configPath) || resolve(/*turbopackIgnore: true*/ set.configPath) !== configPath) continue;
      const ofClass = set.members.filter((m) => m.viewportClass === viewportClass && m.snapshotId !== null);
      const ordered = [...ofClass.filter((m) => m.viewportName === viewportName), ...ofClass.filter((m) => m.viewportName !== viewportName)];
      for (const m of ordered) {
        let g: Graph;
        try {
          g = read.loadGraph(m.snapshotId as string);
        } catch (e) {
          if (e instanceof NotFoundError) continue;
          throw e;
        }
        if (g.snapshot.viewport.class !== viewportClass) continue;
        if (g.snapshot.crawlSet !== null && g.snapshot.crawlSet !== set.id) continue;
        return g;
      }
    }
    return null;
  };
  return (configPath) => {
    const key = resolve(/*turbopackIgnore: true*/ configPath);
    if (!answers.has(key)) answers.set(key, find(key));
    return answers.get(key) as Graph | null;
  };
}

// ---------- resolveFlows ----------

/**
 * Every flow of one measured snapshot: the declared flows in config order (config and joined), then
 * one auto flow per non-start state in discovery order. Each is 'resolved' with one FlowPath and its
 * fewestHops, or 'not-found' with an error. Deterministic: the same graph, config and options give a
 * deepStrictEqual result, and nothing passed in is changed. Throws ConfigError only for a declared
 * preset that cannot price a step (stepPreset).
 */
export function resolveFlows(
  graph: Pick<Graph, 'snapshot' | 'states' | 'edges'>,
  cfg: Pick<ResolvedMeasureConfig, 'flows' | 'presets' | 'presetFor' | 'sourcePath'>,
  opts: ResolveFlowsOptions = {},
): ResolvedFlow[] {
  const preset = stepPreset(cfg, graph.snapshot.viewport.class);
  const search = flowSearch(graph, preset);
  const configDir = opts.configDir ?? (cfg.sourcePath !== null ? dirname(resolve(/*turbopackIgnore: true*/ cfg.sourcePath)) : process.cwd());
  const segmentSearches = new Map<Graph, FlowSearch>();
  const ctx: JoinedContext = {
    search,
    memberConfigPath: opts.memberConfigPath == null ? null : absConfig(opts.memberConfigPath, configDir),
    configDir,
    segmentSearch: (configPath) => {
      const g = opts.segmentGraph ? opts.segmentGraph(configPath) : null;
      if (g === null) return null;
      let s = segmentSearches.get(g);
      if (s === undefined) segmentSearches.set(g, s = flowSearch(g, preset));
      return s;
    },
  };
  const flows: ResolvedFlow[] = [];
  for (const decl of cfg.flows) {
    if (isJoinedFlow(decl)) {
      const joined = resolveJoined(decl, ctx);
      if (joined !== null) flows.push(joined);
    } else {
      flows.push(resolveConfigFlow(decl, search));
    }
  }
  if (search.refused !== null) return flows;
  flows.push(...autoFlows(search));
  return flows;
}
