// The traversable graph (leaves-levels-connectivity): the one traversability rule and the graph views
// the structural leaves (Levels, Connectivity) read. Format and formulas: docs/measure.md
// "Levels and Connectivity".
//
// An edge is traversable when `to !== null` and its note is null, 'inferred-from-href' or 'new-tab'.
// `activated` is not required: an inferred-from-href edge is a link to a known state that a user can
// click (planner decision A). Blocked edges (to: null: risky, robots, excluded), `budget:*` and
// `left-app` edges are never traversable. isTraversable() is the only definition; flows-resolve,
// path-selection-leaves and the graph view reuse it.
//
// Pure, with no dependency: it imports types only, so it stays safe to reach from src/read (the UI
// bundle). Every algorithm here is linear in the graph (O(V + E)) per call.
import type { Edge, Graph, State } from '../model.ts';
import { graphCoverage } from './coverage.ts';
import type { Coverage, LeafId, LeafValue } from './scores.ts';

/** Notes a traversable edge may carry; any other note (budget:*, left-app, blocked:*, robots:*, ...) is not traversable. */
const TRAVERSABLE_NOTES: ReadonlySet<string> = new Set(['inferred-from-href', 'new-tab']);

/** The traversability rule: `to !== null` and the note is null, 'inferred-from-href' or 'new-tab'. */
export function isTraversable(edge: Pick<Edge, 'to' | 'note'>): boolean {
  return edge.to !== null && (edge.note === null || TRAVERSABLE_NOTES.has(edge.note));
}

/**
 * The traversable multigraph of a snapshot: every state is a node (graph.states order) and every
 * traversable edge between two known states is kept, parallel edges and self-loops included (like a
 * graphology MultiDirectedGraph). `outNeighbors` / `inNeighbors` are the distinct neighbour indexes
 * of each node in first-seen edge order; a self-loop makes a node its own neighbour once.
 */
export interface TraversableGraph {
  /** State ids, in graph.states order; a node is its index here. */
  nodes: string[];
  index: ReadonlyMap<string, number>;
  /** Traversable edges as node indexes, in graph.edges order. */
  edges: { from: number; to: number; edge: Edge }[];
  outNeighbors: number[][];
  inNeighbors: number[][];
}

/**
 * The simple directed view of a TraversableGraph: no self-loops and no parallel edges (like a
 * graphology DirectedGraph). Distances, betweenness, compactness and stratum read it.
 */
export interface SimpleGraph {
  /** Number of nodes. */
  n: number;
  /** Distinct out-neighbours of each node, never the node itself. */
  out: number[][];
  /** Distinct in-neighbours of each node, never the node itself. */
  in: number[][];
}

/** Builds the traversable multigraph of `graph`. An edge to or from an unknown state id is dropped. */
export function buildTraversableGraph(graph: Pick<Graph, 'states' | 'edges'>): TraversableGraph {
  const nodes = graph.states.map((s) => s.id);
  const index = new Map<string, number>();
  nodes.forEach((id, i) => { if (!index.has(id)) index.set(id, i); });
  const edges: TraversableGraph['edges'] = [];
  const outSets = nodes.map(() => new Set<number>());
  const inSets = nodes.map(() => new Set<number>());
  for (const e of graph.edges) {
    if (!isTraversable(e)) continue;
    const from = index.get(e.from);
    const to = index.get(e.to as string);
    if (from === undefined || to === undefined) continue;
    edges.push({ from, to, edge: e });
    outSets[from].add(to);
    inSets[to].add(from);
  }
  return { nodes, index, edges, outNeighbors: outSets.map((s) => [...s]), inNeighbors: inSets.map((s) => [...s]) };
}

/** The simple view: the neighbour lists without self-loops (parallel edges are already merged). */
export function simpleView(tg: Pick<TraversableGraph, 'nodes' | 'outNeighbors' | 'inNeighbors'>): SimpleGraph {
  return {
    n: tg.nodes.length,
    out: tg.outNeighbors.map((ns, i) => ns.filter((j) => j !== i)),
    in: tg.inNeighbors.map((ns, i) => ns.filter((j) => j !== i)),
  };
}

/**
 * The snapshot's start state: the first state with `parent === null` and `depth === 0`, or null when
 * there is none (an empty crawl).
 */
export function startState(graph: Pick<Graph, 'states'>): State | null {
  return graph.states.find((s) => s.parent === null && s.depth === 0) ?? null;
}

/**
 * Breadth-first hop counts from `source` over `g` (the simple view): dist[j] is the fewest traversable
 * steps from source to j, -1 when j is unreachable; dist[source] is 0. O(V + E).
 */
export function bfs(g: SimpleGraph, source: number): Int32Array {
  const dist = new Int32Array(g.n).fill(-1);
  const queue = new Int32Array(g.n);
  let head = 0;
  let tail = 0;
  dist[source] = 0;
  queue[tail++] = source;
  while (head < tail) {
    const v = queue[head++];
    for (const w of g.out[v]) {
      if (dist[w] !== -1) continue;
      dist[w] = dist[v] + 1;
      queue[tail++] = w;
    }
  }
  return dist;
}

// ---------- what the structural leaves share ----------

/** Everything a structural family reads, built once per measured snapshot. */
export interface StructuralContext {
  graph: Pick<Graph, 'snapshot' | 'states' | 'edges'>;
  tg: TraversableGraph;
  simple: SimpleGraph;
  /** Every edge of the snapshot (traversable or not) by its source state id. */
  outEdges: ReadonlyMap<string, Edge[]>;
  /** graphCoverage of all states: the coverage of every whole-graph and app leaf. */
  graphCov: Coverage;
  /** ResolvedMeasureConfig.levelsK. */
  levelsK: number;
  /**
   * Called once per source node by the whole-graph passes (betweenness, Botafogo), so a measure job
   * can heartbeat during them (ui-measure-action). Optional; it never changes a value.
   */
  tick?: () => void;
}

/** The structural leaves of one family: per state id, whole-scope values; and the app values. */
export interface StructuralValues {
  states: Record<string, Partial<Record<LeafId, LeafValue>>>;
  app: Partial<Record<LeafId, LeafValue>>;
}

/** Builds the StructuralContext of `graph`. O(V + E). */
export function structuralContext(graph: StructuralContext['graph'], levelsK: number, tick?: () => void): StructuralContext {
  const tg = buildTraversableGraph(graph);
  const outEdges = new Map<string, Edge[]>();
  for (const e of graph.edges) {
    const list = outEdges.get(e.from);
    if (list) list.push(e);
    else outEdges.set(e.from, [e]);
  }
  return { graph, tg, simple: simpleView(tg), outEdges, graphCov: graphCoverage(graph.states), levelsK, tick };
}

/** An 'ok' structural value. */
export const okValue = (value: number, coverage: Coverage): LeafValue => ({ value, status: 'ok', coverage, error: null });
/** An 'n/a' structural value; `note` says why when the reason is not the coverage itself. */
export const naValue = (coverage: Coverage, note: string | null = null): LeafValue => ({ value: null, status: 'n/a', coverage, error: note });
