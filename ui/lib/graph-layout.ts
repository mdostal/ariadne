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
// worker, terminated when it ends, fails, times out or is cancelled. AppGraph leaves inferred-from-href
// edges out of the input (t-047): they are drawn, hidden by default, but do not shape the layout.
//
// Positions are cached in the browser by the graph's hash (the position cache at the end of this file),
// so a second visit to an unchanged graph starts no worker.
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

// ---- the position cache (perf-graph-layout-cache, t-047) ----
//
// A laid-out graph's positions are kept in this browser's IndexedDB, keyed by a SHA-256 of the graph's
// structure (state ids with their routes, the routes, the drawn edges with their kind) and LAYOUT_VERSION.
// A second visit to an unchanged graph reads them back and starts no worker. Nothing is sent to the
// server: no route, no cookie. Every step fails soft: no IndexedDB, no crypto.subtle, a blocked or slow
// open, a quota error or a malformed entry all mean "no cached positions", and the layout runs as before.
// A stored entry is only ever numbers handed to Cytoscape as positions; it never reaches the DOM as text.

/** The IndexedDB database and object store that hold the positions. */
export const LAYOUT_CACHE_DB = "ariadne-graph-layout";
export const LAYOUT_CACHE_STORE = "positions";
/** Part of every key: bump it when the ELK input or options change, so older positions are not reused. */
const LAYOUT_VERSION = "1";
/** Entries kept; the oldest are dropped past this. */
const MAX_ENTRIES = 64;
/** A store that has not answered after this is treated as unavailable. */
const STORE_TIMEOUT_MS = 2_000;

export interface CachedEntry {
  key: string;
  /** Number of state nodes. */
  n: number;
  /** x0, y0, x1, y1, ... in model coordinates. */
  xy: number[];
  /** Date.now() at the write, for pruning. */
  at: number;
}

/** The cache key of a graph structure: "graph-<sha256 hex>", or null when the browser cannot hash. */
export async function layoutCacheKey(structure: string): Promise<string | null> {
  try {
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) return null;
    const digest = await subtle.digest("SHA-256", new TextEncoder().encode(`v${LAYOUT_VERSION}\n${structure}`));
    return `graph-${Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("")}`;
  } catch {
    return null;
  }
}

/** Resolves `p`, or `fallback` after `ms`. */
function within<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(fallback), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      () => {
        clearTimeout(t);
        resolve(fallback);
      },
    );
  });
}

function openStore(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      const idb = globalThis.indexedDB;
      if (!idb) return resolve(null);
      const req = idb.open(LAYOUT_CACHE_DB, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(LAYOUT_CACHE_STORE)) db.createObjectStore(LAYOUT_CACHE_STORE, { keyPath: "key" }).createIndex("at", "at");
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/** Checks a stored value: exactly `n` finite x, y pairs. Anything else is unusable. */
export function positionsFromEntry(v: unknown, n: number): { x: number; y: number }[] | null {
  if (typeof v !== "object" || v === null) return null;
  const xy = (v as { xy?: unknown }).xy;
  if ((v as { n?: unknown }).n !== n || !Array.isArray(xy) || xy.length !== 2 * n) return null;
  const out: { x: number; y: number }[] = [];
  for (let i = 0; i < n; i++) {
    const x = xy[2 * i];
    const y = xy[2 * i + 1];
    if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y)) return null;
    out.push({ x, y });
  }
  return out;
}

/** The stored positions for `key` when there are exactly `n` of them; null otherwise (never throws). */
export async function readCachedPositions(key: string, n: number): Promise<{ x: number; y: number }[] | null> {
  const read = async () => {
    const db = await openStore();
    if (!db) return null;
    try {
      const value = await new Promise<unknown>((resolve, reject) => {
        const req = db.transaction(LAYOUT_CACHE_STORE, "readonly").objectStore(LAYOUT_CACHE_STORE).get(key);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      return positionsFromEntry(value, n);
    } finally {
      db.close();
    }
  };
  return within(read(), STORE_TIMEOUT_MS, null);
}

/** Stores `positions` under `key` and drops the oldest entries past MAX_ENTRIES. True when written (never throws). */
export async function writeCachedPositions(key: string, positions: readonly { x: number; y: number }[]): Promise<boolean> {
  const write = async () => {
    const db = await openStore();
    if (!db) return false;
    try {
      const entry: CachedEntry = { key, n: positions.length, xy: positions.flatMap((p) => [p.x, p.y]), at: Date.now() };
      return await new Promise<boolean>((resolve) => {
        const tx = db.transaction(LAYOUT_CACHE_STORE, "readwrite");
        const store = tx.objectStore(LAYOUT_CACHE_STORE);
        store.put(entry);
        const counted = store.count();
        counted.onsuccess = () => {
          let extra = counted.result - MAX_ENTRIES;
          if (extra <= 0) return;
          const cursor = store.index("at").openCursor();
          cursor.onsuccess = () => {
            const c = cursor.result;
            if (!c || extra <= 0) return;
            if (c.primaryKey !== key) {
              c.delete();
              extra -= 1;
            }
            c.continue();
          };
        };
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      });
    } catch {
      return false;
    } finally {
      db.close();
    }
  };
  return within(write(), STORE_TIMEOUT_MS, false);
}
