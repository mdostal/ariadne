// The App graph's layout (ui-graph-view): elkjs 'layered', direction DOWN, hierarchyHandling
// INCLUDE_CHILDREN, computed in a Web Worker through ELK's workerFactory (R20: the layout never runs on
// the main thread). The result is a centre point per state node, which AppGraph applies with
// Cytoscape's 'preset' layout. No cytoscape-elk plugin.
//
// Browser only: it is imported by the client component AppGraph, never by src/read or a server module.
// The worker is ui/lib/elk-layout.worker.ts (elkjs's own worker script), bundled by Next as a worker
// chunk served from /_next/static and started from a same-origin URL, hence the CSP's one extra
// directive `worker-src 'self'` (ui/lib/security-headers.ts, docs/decisions.md D8).
//
// Cost: ELK only needs the shape of the graph, so parallel edges are merged and self-loops dropped
// before the layout (a flayr member's ~1,100 edges are mostly parallel links). Each layout gets its own
// worker, terminated when it ends, fails, times out or is cancelled.
import ELK from "elkjs/lib/elk-api.js";
import type { ElkExtendedEdge, ElkNode } from "elkjs/lib/elk-api";

export interface LayoutInput {
  /** Per state node, the index of its compound parent (its route). */
  nodeRoute: readonly number[];
  /** Number of route compounds. */
  routes: number;
  /** Traversable edges as [from, to] node indexes; parallel edges and self-loops are fine. */
  edges: readonly (readonly [number, number])[];
}

export interface LayoutResult {
  /** Centre of each state node, in model coordinates (index = node index). */
  positions: { x: number; y: number }[];
  /** Wall time of the worker layout, in ms. */
  ms: number;
}

/** Node box ELK lays out: the drawn node (28 px) plus room for its label below. */
export const NODE_W = 120;
export const NODE_H = 56;

const LAYOUT_OPTIONS: Record<string, string> = {
  "elk.algorithm": "layered",
  "elk.direction": "DOWN",
  "elk.hierarchyHandling": "INCLUDE_CHILDREN",
  "elk.spacing.nodeNode": "24",
  "elk.layered.spacing.nodeNodeBetweenLayers": "40",
  "elk.spacing.componentComponent": "40",
  "elk.padding": "[top=28,left=12,bottom=12,right=12]",
  "elk.edgeRouting": "POLYLINE",
};

/** Builds the ELK graph: one compound per route holding its states; each merged edge in the lowest common container. */
export function elkGraph(input: LayoutInput): ElkNode {
  const compounds: ElkNode[] = Array.from({ length: input.routes }, (_, r) => ({ id: `r${r}`, children: [], edges: [] }));
  input.nodeRoute.forEach((r, i) => compounds[r].children!.push({ id: `n${i}`, width: NODE_W, height: NODE_H }));
  const rootEdges: ElkExtendedEdge[] = [];
  const seen = new Set<string>();
  for (const [from, to] of input.edges) {
    if (from === to) continue;
    const key = `${from}>${to}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const edge: ElkExtendedEdge = { id: `e${seen.size}`, sources: [`n${from}`], targets: [`n${to}`] };
    const rf = input.nodeRoute[from];
    if (rf === input.nodeRoute[to]) compounds[rf].edges!.push(edge);
    else rootEdges.push(edge);
  }
  return { id: "root", layoutOptions: LAYOUT_OPTIONS, children: compounds, edges: rootEdges };
}

/**
 * Lays out `input` in a fresh Web Worker. Rejects on a layout error, after `timeoutMs`, or when `signal`
 * aborts; the worker is terminated in every case.
 */
export function layoutInWorker(input: LayoutInput, opts: { timeoutMs: number; signal: AbortSignal }): Promise<LayoutResult> {
  const elk = new ELK({
    algorithms: ["layered"],
    workerFactory: () => new Worker(new URL("./elk-layout.worker.ts", import.meta.url), { name: "elk-layout" }),
  });
  const started = performance.now();
  return new Promise<LayoutResult>((resolve, reject) => {
    let done = false;
    const finish = (fn: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      opts.signal.removeEventListener("abort", onAbort);
      elk.terminateWorker();
      fn();
    };
    const onAbort = () => finish(() => reject(new DOMException("layout cancelled", "AbortError")));
    const timer = setTimeout(() => finish(() => reject(new DOMException("layout timed out", "TimeoutError"))), opts.timeoutMs);
    if (opts.signal.aborted) return onAbort();
    opts.signal.addEventListener("abort", onAbort);
    elk.layout(elkGraph(input)).then(
      (laid) => finish(() => resolve({ positions: positionsOf(laid, input.nodeRoute.length), ms: performance.now() - started })),
      (err: unknown) => finish(() => reject(err instanceof Error ? err : new Error("layout failed"))),
    );
  });
}

/** Absolute centres of the state nodes: ELK gives each child's top-left relative to its compound. */
function positionsOf(laid: ElkNode, n: number): { x: number; y: number }[] {
  const out = Array.from({ length: n }, () => ({ x: 0, y: 0 }));
  for (const c of laid.children ?? []) {
    const cx = c.x ?? 0;
    const cy = c.y ?? 0;
    for (const s of c.children ?? []) {
      const i = Number(s.id.slice(1));
      if (Number.isInteger(i) && i >= 0 && i < n) out[i] = { x: cx + (s.x ?? 0) + (s.width ?? NODE_W) / 2, y: cy + (s.y ?? 0) + (s.height ?? NODE_H) / 2 };
    }
  }
  return out;
}
