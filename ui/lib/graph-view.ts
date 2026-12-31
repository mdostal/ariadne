// The App graph view's data (ui-graph-view, G1 brief view 18a): one snapshot's graph turned into plain
// JSON for the client canvas (ui/app/components/AppGraph.tsx). Server side only in practice: the page
// calls it with what loadGraph (and, when present, loadScores) returned; it reads no file itself.
//
// Nothing here restates a rule. Which edges are drawn is isTraversable() and the neighbourhood graph is
// buildTraversableGraph() (src/measure/graph.ts, planner decision A: `to != null` and note null,
// 'inferred-from-href' or 'new-tab'; `activated` is not required). The dead-end shape is the measure's
// deadEnd() (src/measure/leaves/connectivity.ts) over that graph, with the same edges-not-recorded guard
// the Connectivity family applies. Coverage is scores.json's per-state coverage when the scores match this
// graph, else stateCoverage() on the graph's facts (the one rule, src/measure/coverage.ts). Both modules
// are pure and import types only, so they are safe in the UI server bundle.
//
// Everything crawled (routes, titles, labels, notes, URLs) is passed through as data. The client draws
// labels on the canvas and shows the rest as React text; URLs go through CrawledLink (SEC MOD-1).
import { buildTraversableGraph, isTraversable, simpleView } from "../../src/measure/graph.ts";
import { deadEnd, edgesNotRecorded } from "../../src/measure/leaves/connectivity.ts";
import type { Edge, Graph, State } from "../../src/model.ts";
import { stateCoverage } from "../../src/measure/coverage.ts";

export type Coverage = "complete" | "partial" | "unexplored";

/**
 * The phone layout's pane (mobile addendum 3.1, `app-graph.phone.pane-param`): the URL parameter `pane`,
 * `list` (the default) or `map`. It changes the phone layout only (720 px and narrower); wider, the list
 * and the map both show.
 */
export type GraphPane = "list" | "map";
export const GRAPH_PANES: readonly GraphPane[] = ["list", "map"];
/** The checked `pane` value: `map` when the URL says so, else `list` (absent or unknown). Never echoed. */
export const asPane = (v: unknown): GraphPane => (v === "map" ? "map" : "list");

/** How many rows the phone layout's list shows at first, and adds per "Show more" (addendum 3.1). */
export const LIST_STEP = 50;
/** The "Show more" button's words for `left` matches not shown yet, or null when every match shows. */
export function showMoreLabel(left: number): string | null {
  if (left <= 0) return null;
  const f = (n: number) => n.toLocaleString("en-US");
  return left > LIST_STEP ? `Show ${f(LIST_STEP)} more · ${f(left)} left` : `Show ${f(left)} more`;
}

/** An edge that is not drawn: blocked (risky, robots, excluded), budget:*, left-app, or to a state not in the graph. */
export interface BlockedEdgeView {
  /** The RiskKind when the edge has one, else its note ('budget:max-states', 'left-app', ...), else 'blocked'. */
  kind: string;
  /** The crawler's note when `kind` is a risk kind (why it was blocked), else null. */
  reason: string | null;
  /** The edge's label, e.g. 'click button "Publish"'. */
  label: string;
  /** Where it would have gone, when known (crawled: shown through CrawledLink). */
  targetUrl: string | null;
}

export interface GraphNodeView {
  /** State id. */
  id: string;
  route: string;
  title: string;
  url: string;
  /** Discovery depth (State.depth); null when the file holds no number. */
  depth: number | null;
  coverage: Coverage;
  /** The snapshot's start state (src/measure/graph.ts startState: first with parent null and depth 0). */
  start: boolean;
  /** connectivity.deadEnd = 1 (a complete state with no traversable or explained exit). */
  deadEnd: boolean;
  /** Index into GraphViewModel.routes: the compound parent. */
  routeId: number;
  blocked: BlockedEdgeView[];
}

export interface GraphEdgeView {
  /** Node indexes into GraphViewModel.nodes. */
  from: number;
  to: number;
  /** 'inferred' for note 'inferred-from-href' (drawn dashed); 'performed' otherwise (note null or 'new-tab'). */
  kind: "performed" | "inferred";
}

export interface GraphViewModel {
  nodes: GraphNodeView[];
  /** Distinct State.route values, in first-seen order: one compound parent each. */
  routes: string[];
  /** Every traversable edge between two known states, in graph.edges order (parallel edges and self-loops kept). */
  edges: GraphEdgeView[];
  coverage: { complete: number; partial: number; unexplored: number };
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The parts of an edge the view reads, with the file's values checked. */
function cleanEdge(e: Record<string, unknown>): Edge {
  return {
    from: str(e.from),
    to: typeof e.to === "string" ? e.to : null,
    action: (isObj(e.action) ? e.action : { type: "click", controlKey: null, value: null }) as unknown as Edge["action"],
    label: str(e.label),
    activated: e.activated === true,
    risk: typeof e.risk === "string" ? (e.risk as Edge["risk"]) : null,
    targetUrl: typeof e.targetUrl === "string" ? e.targetUrl : null,
    note: typeof e.note === "string" ? e.note : null,
  };
}

function blockedOf(e: Edge, known: boolean): BlockedEdgeView {
  const kind = e.risk ?? (isTraversable(e) && !known ? "target not in graph" : e.note ?? "blocked");
  return { kind, reason: e.risk ? e.note : null, label: e.label, targetUrl: e.targetUrl };
}

/**
 * The view model of `graph`. `scoredCoverage` is scores.json's per-state coverage (ScoredSnapshot.states)
 * when the scores were measured on this very graph; pass null otherwise.
 */
export function graphViewModel(
  graph: Pick<Graph, "states" | "edges"> & { snapshot?: Partial<Graph["snapshot"]> },
  scoredCoverage: Readonly<Record<string, { coverage: Coverage }>> | null,
): GraphViewModel {
  // States with an id, first occurrence of an id only (the canvas needs unique ids).
  const seen = new Set<string>();
  const states: State[] = [];
  for (const s of Array.isArray(graph.states) ? (graph.states as unknown[]) : []) {
    if (!isObj(s) || typeof s.id !== "string" || seen.has(s.id)) continue;
    seen.add(s.id);
    states.push({
      ...(s as unknown as State),
      route: str(s.route),
      title: str(s.title),
      explored: s.explored === true,
      actionsCapped: num(s.actionsCapped) ?? 0,
      depthCapped: s.depthCapped === true,
      parent: typeof s.parent === "string" ? s.parent : null,
      depth: num(s.depth) as number,
    });
  }
  const edges: Edge[] = (Array.isArray(graph.edges) ? (graph.edges as unknown[]) : []).filter(isObj).map(cleanEdge);

  const tg = buildTraversableGraph({ states, edges });
  const simple = simpleView(tg);
  const outEdges = new Map<string, Edge[]>();
  for (const e of edges) {
    const list = outEdges.get(e.from);
    if (list) list.push(e);
    else outEdges.set(e.from, [e]);
  }
  const reachFailures = (num(graph.snapshot?.stats?.unreachableStates) ?? 0) > 0;
  const startId = states.find((s) => s.parent === null && s.depth === 0)?.id ?? null;

  const routes: string[] = [];
  const routeIdx = new Map<string, number>();
  const coverage = { complete: 0, partial: 0, unexplored: 0 };
  const nodes: GraphNodeView[] = states.map((s, i) => {
    let r = routeIdx.get(s.route);
    if (r === undefined) {
      r = routes.length;
      routes.push(s.route);
      routeIdx.set(s.route, r);
    }
    const scored = scoredCoverage && Object.hasOwn(scoredCoverage, s.id) ? scoredCoverage[s.id].coverage : null;
    const cov: Coverage = scored === "complete" || scored === "partial" || scored === "unexplored" ? scored : stateCoverage(s);
    coverage[cov] += 1;
    const out = outEdges.get(s.id) ?? [];
    // The Connectivity family's guard: an explored state with no edge at all while the crawl logged
    // unreachable states (t-034) or that links to other pages (PANT-4394) lost its edges, so it is not
    // called a dead end (edgesNotRecorded in connectivity.ts).
    const suspect = edgesNotRecorded(s, out.length, reachFailures) !== null;
    return {
      id: s.id,
      route: s.route,
      title: s.title,
      url: str(s.url),
      depth: num(s.depth),
      coverage: cov,
      start: s.id === startId,
      deadEnd: !suspect && deadEnd(s, simple.out[i].length, out) === 1,
      routeId: r,
      blocked: out.filter((e) => !isTraversable(e) || !tg.index.has(e.to as string)).map((e) => blockedOf(e, e.to !== null && tg.index.has(e.to))),
    };
  });
  const drawn: GraphEdgeView[] = tg.edges.map((e) => ({ from: e.from, to: e.to, kind: e.edge.note === "inferred-from-href" ? "inferred" : "performed" }));
  return { nodes, routes, edges: drawn, coverage };
}
