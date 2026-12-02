// The Path cost family (path-selection-leaves): every flow of a measured snapshot becomes one C2
// FlowRecord. Flow resolution (../flows.ts) chooses the one FlowPath; every engine in ENGINES then
// times that same path (the exact re-time), and the raw path.* leaves are read off it. Nothing here
// chooses or changes a path (grill H5), and nothing here scores: values are raw, curves are applied
// at read time. Rules: docs/measure.md "Path cost" and docs/flows.md "Path selection and re-time".
//
// Not reachable from src/read: it imports ../flows.ts, which reads crawl sets from disk. Only
// src/measure/index.ts imports it.
import { dirname, isAbsolute, resolve } from 'node:path';
import type { Graph } from '../../model.ts';
import { isJoinedFlow, type FlowDecl, type FlowId, type JoinedFlowDecl } from '../config.ts';
import { ENGINE_B_ID, ENGINE_B_VERSION, timeCogulator } from '../engines/cogulator.ts';
import { presetInForce } from '../engines/in-force.ts';
import { ENGINE_A_ID, ENGINE_A_VERSION, scrollViewports, timeKlm, type KlmContext } from '../engines/klm.ts';
import type { EnginePreset, FlowPath, PathTiming } from '../engines/types.ts';
import { resolveFlows, type ResolvedFlow } from '../flows.ts';
import { buildTraversableGraph, type TraversableGraph } from '../graph.ts';
import type { Coverage, FlowRecord, LeafId, LeafValue, ResolvedMeasureConfig, ScoresFile } from '../scores.ts';
import { inFold } from './fold.ts';
import { itemsChoiceCostSec } from './items.ts';
import { leavesAt } from './registry.ts';

// ---------- engines ----------

/**
 * An engine as measure runs it: the C5 PathCostEngine's `id` and `version`, with a `time()` that
 * returns its PathTiming directly. This is a recorded deviation from C5, whose `time()` is async:
 * measure writes scores.json synchronously, so it cannot await. Engine A's FlowEngine (timeKlm) and
 * its C5 engine (createKlmEngine) both call the one timePath in ../engines/klm.ts, so their maths
 * cannot drift. Engine B does the same (timeCogulator and createCogulatorEngine): it sums a table
 * of constants, so no engine needs awaiting (docs/decisions.md D12). An engine that must be awaited
 * needs measure itself to become async first.
 */
export interface FlowEngine {
  readonly id: string;
  readonly version: string;
  time(path: FlowPath, preset: EnginePreset): PathTiming;
}

/**
 * Every engine that times a resolved flow, in order. FlowRecord.timings is keyed by engine id. Engine
 * A is always present; a later engine is added here and nowhere else. Engine B (Cogulator) gets the
 * same ctx as A, so both take a step's choice time from the same graph. path.seconds stays engine A's.
 */
export const ENGINES: readonly ((ctx: KlmContext) => FlowEngine)[] = [
  (ctx) => ({ id: ENGINE_A_ID, version: ENGINE_A_VERSION, time: (path, preset) => timeKlm(path, preset, ctx) }),
  (ctx) => ({ id: ENGINE_B_ID, version: ENGINE_B_VERSION, time: (path, preset) => timeCogulator(path, preset, ctx) }),
];

// ---------- the graphs a path walks ----------

/** What the leaves and the choice time read of one graph: built once per graph, lazily. */
class GraphView {
  private readonly graph: Pick<Graph, 'snapshot' | 'states' | 'edges'>;
  private tg: TraversableGraph | null = null;
  private byId: Map<string, number> | null = null;
  private readonly choices = new Map<string, number | null>();

  constructor(graph: Pick<Graph, 'snapshot' | 'states' | 'edges'>) {
    this.graph = graph;
  }

  /**
   * connectivity.outDegree's count for `stateId`: its distinct neighbour states over traversable edges
   * (isTraversable in ../graph.ts: inferred-from-href exits count; blocked, budget:* and left-app
   * exits do not). Undefined for a state that is not in this graph.
   */
  outDegree(stateId: string): number | undefined {
    this.tg ??= buildTraversableGraph(this.graph);
    const v = this.tg.index.get(stateId);
    return v === undefined ? undefined : this.tg.outNeighbors[v].length;
  }

  /**
   * items.choiceCostSec at page scope for `stateId`, computed by the leaf itself: a number, null
   * when the leaf has no value there, undefined for a state that is not in this graph.
   */
  choiceSec(stateId: string): number | null | undefined {
    if (this.choices.has(stateId)) return this.choices.get(stateId);
    if (this.byId === null) {
      this.byId = new Map();
      this.graph.states.forEach((st, i) => { if (!this.byId!.has(st.id)) this.byId!.set(st.id, i); });
    }
    const i = this.byId.get(stateId);
    if (i === undefined) return undefined;
    let value: number | null = null;
    try {
      const page = itemsChoiceCostSec.measure(this.graph.states[i], { viewport: this.graph.snapshot.viewport }).page;
      if (typeof page === 'number' && Number.isFinite(page)) value = page;
    } catch {
      value = null;
    }
    this.choices.set(stateId, value);
    return value;
  }
}

// ---------- leaves ----------

/** The Path cost leaf ids, in registry order. */
export const PATH_LEAF_IDS: LeafId[] = leavesAt('flow').filter((d) => d.family === 'path').map((d) => d.id);

const ok = (value: number, coverage: Coverage): LeafValue => ({ value, status: 'ok', coverage, error: null });
const failed = (error: string, coverage: Coverage): LeafValue => ({ value: null, status: 'failed', coverage, error });
const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * The engine-independent counts of one path. `outDegree(stateId, segment)` is connectivity.outDegree's
 * count for a state of the graph that segment was resolved in.
 *   path.steps     every step, a blocked last step included
 *   path.clicks    steps whose action is a click (an inferred-from-href step and a blocked press are clicks)
 *   path.typing    characters typed: the sum of length(action.value) over the type steps
 *   path.selects   steps whose action is a select
 *   path.scrolls   steps where engine A emits SCROLL: the control is outside the fold (inFold, ./fold.ts)
 *                  and its box starts at or below one viewport height (scrollViewports > 0)
 *   path.screens   distinct state ids among every step's `from` and non-null `to`
 *   path.branches  the sum over steps of max(outDegree(step.from) - 1, 0): the other ways out the
 *                  person passed over
 * Each count is a function, so one that throws fails its own leaf only.
 */
export const PATH_COUNTS: Record<string, (path: FlowPath, outDegree: (stateId: string, segment: number) => number) => number> = {
  'path.steps': (path) => path.steps.length,
  'path.clicks': (path) => path.steps.filter((s) => s.action.type === 'click').length,
  'path.typing': (path) => path.steps.reduce((n, s) => n + (s.action.type === 'type' ? (s.action.value ?? '').length : 0), 0),
  'path.selects': (path) => path.steps.filter((s) => s.action.type === 'select').length,
  'path.scrolls': (path) => path.steps.filter((s) => s.action.type !== 'navigate' && s.control !== null
    && !inFold(s.control, path.viewport) && scrollViewports(s.control.box, path.viewport) > 0).length,
  'path.screens': (path) => {
    const seen = new Set<string>();
    for (const s of path.steps) {
      seen.add(s.from);
      if (s.to !== null) seen.add(s.to);
    }
    return seen.size;
  },
  'path.branches': (path, outDegree) => path.steps.reduce((n, s) => n + Math.max(outDegree(s.from, s.segment) - 1, 0), 0),
};

// ---------- flow records ----------

export interface FlowRecordsOptions {
  /** As ResolveFlowsOptions: the crawl config path of the member's crawl set; null or absent leaves joined flows out. */
  memberConfigPath?: string | null;
  /** As ResolveFlowsOptions: the graph a joined segment resolves in, by absolute crawl config path. */
  segmentGraph?: (configPath: string) => Graph | null;
  /** As ResolveFlowsOptions: what a relative `segment.config` resolves against. */
  configDir?: string;
  /** The engines to run instead of ENGINES (tests inject one that throws). */
  engines?: readonly ((ctx: KlmContext) => FlowEngine)[];
  /**
   * Called once for each engine that threw, or returned no finite seconds, on a flow, with the
   * reason. Engine A's reason is also path.seconds' error; any other engine's reason has no leaf to
   * live in, so this is its only way out (measure logs it and writes it to scores.json timingErrors).
   */
  onTimingError?: (flowId: FlowId, engineId: string, error: string) => void;
  /**
   * Called per flow resolved and per flow timed (ui-measure-action: a measure job's heartbeat and
   * cancel check). Optional; it never changes a record. What it throws propagates.
   */
  tick?: () => void;
}

/** The key the preset in force goes by in the config handed to resolveFlows. */
const IN_FORCE = 'in-force';

/** As flows.ts absConfig: the absolute form of a crawl config path. */
const absConfig = (path: string, baseDir: string): string => (isAbsolute(path) ? resolve(path) : resolve(baseDir, path));

/**
 * One C2 FlowRecord per flow of `graph`, keyed by flow id, in resolveFlows order (declared flows, then
 * auto flows in discovery order).
 *
 * Paths are chosen by resolveFlows with the preset in force for the snapshot's viewport class
 * (presetInForce), and each engine times that path with the same preset. `states` is the scores.json
 * states block being written: the choice time of a step (KlmContext.choiceSec) is the `from` state's
 * items.choiceCostSec page value there, null unless that leaf is 'ok'. That holds for segment 0, the
 * member's own graph. A step of a joined flow's later segment takes the choice time of its `from`
 * state from that segment's graph, computed by the same leaf, also when the member's graph has a
 * state of the same id.
 *
 * Isolation:
 * - a 'not-found' flow has path null, timings {} and every path.* leaf 'n/a', with the reason in `error`;
 * - an engine that throws (or returns non-finite seconds) is left out of `timings` and reported to
 *   opts.onTimingError; when it is engine A, path.seconds is also 'failed' with the message. Other
 *   leaves, other engines and other flows are unaffected;
 * - a count that throws fails its own leaf.
 * Every leaf carries the flow's coverage (ResolvedFlow.coverage): on anything but 'complete' the path
 * is the cheapest found so far.
 *
 * Throws ConfigError only for a declared preset an engine cannot use (presetInForce).
 */
export function buildFlowRecords(
  graph: Pick<Graph, 'snapshot' | 'states' | 'edges'>,
  states: ScoresFile['states'],
  cfg: Pick<ResolvedMeasureConfig, 'flows' | 'presets' | 'presetFor' | 'sourcePath'>,
  opts: FlowRecordsOptions = {},
): Record<FlowId, FlowRecord> {
  const cls = graph.snapshot.viewport.class;
  const { preset } = presetInForce(cfg, cls);
  const configDir = opts.configDir ?? (cfg.sourcePath !== null ? dirname(resolve(cfg.sourcePath)) : process.cwd());

  // One answer per config path, so resolution and the leaves read the same graph of a segment.
  const segmentGraphs = new Map<string, Graph | null>();
  const segmentGraph = (configPath: string): Graph | null => {
    const key = resolve(configPath);
    if (!segmentGraphs.has(key)) segmentGraphs.set(key, opts.segmentGraph ? opts.segmentGraph(key) : null);
    return segmentGraphs.get(key) as Graph | null;
  };
  const views = new Map<object, GraphView>();
  const viewOf = (g: Pick<Graph, 'snapshot' | 'states' | 'edges'>): GraphView => {
    let v = views.get(g);
    if (v === undefined) views.set(g, v = new GraphView(g));
    return v;
  };
  const own = viewOf(graph);

  const resolved: ResolvedFlow[] = resolveFlows(graph, {
    flows: cfg.flows, sourcePath: cfg.sourcePath, presets: { [IN_FORCE]: preset },
    presetFor: { desktop: IN_FORCE, tablet: IN_FORCE, mobile: IN_FORCE, custom: IN_FORCE },
  }, { memberConfigPath: opts.memberConfigPath, segmentGraph, configDir, tick: opts.tick });

  const decls = new Map<FlowId, FlowDecl | JoinedFlowDecl>(cfg.flows.map((d) => [d.id, d]));
  /** The graph each segment of `f` was resolved in, by segment index; null when it cannot be found again. */
  const segmentsOf = (f: ResolvedFlow): (GraphView | null)[] => {
    const decl = decls.get(f.id);
    if (f.kind !== 'joined' || decl === undefined || !isJoinedFlow(decl)) return [own];
    return decl.segments.map((seg, i) => {
      if (i === 0) return own;
      const g = segmentGraph(absConfig(seg.config, configDir));
      return g === null ? null : viewOf(g);
    });
  };

  // The flow being timed. choiceSec has only a state id to go by, and the engine asks for the `from`
  // state of each step, so a state id answers from the graph of the segment whose steps leave it
  // (the first such segment, should two segments leave the same id).
  let timing: (GraphView | null)[] = [own];
  let segmentOfState = new Map<string, number>();
  const ctx: KlmContext = {
    choiceSec(stateId) {
      const segment = segmentOfState.get(stateId) ?? 0;
      if (segment === 0) {
        if (!Object.hasOwn(states, stateId)) return null;
        const v = states[stateId].leaves['items.choiceCostSec']?.page;
        return v !== undefined && v.status === 'ok' && typeof v.value === 'number' ? v.value : null;
      }
      return timing[segment]?.choiceSec(stateId) ?? null;
    },
  };
  const engines = (opts.engines ?? ENGINES).map((make) => make(ctx));

  const records: Record<FlowId, FlowRecord> = {};
  for (const f of resolved) {
    opts.tick?.();
    const leaves: Record<LeafId, LeafValue> = {};
    if (f.status !== 'resolved' || f.path === null) {
      for (const id of PATH_LEAF_IDS) leaves[id] = { value: null, status: 'n/a', coverage: f.coverage, error: f.error };
      records[f.id] = { id: f.id, name: f.name, kind: f.kind, status: 'not-found', path: null, fewestHops: null, leaves, timings: {} };
      continue;
    }
    const path = f.path;
    const segments = segmentsOf(f);
    const outDegree = (stateId: string, segment: number): number => {
      const d = segments[segment]?.outDegree(stateId);
      if (d === undefined) throw new Error(`state ${stateId} is not in the graph of segment ${segment}`);
      return d;
    };

    const timings: Record<string, PathTiming> = {};
    const timingErrors = new Map<string, string>();
    timing = segments;
    segmentOfState = new Map();
    for (const step of path.steps) if (!segmentOfState.has(step.from)) segmentOfState.set(step.from, step.segment);
    for (const engine of engines) {
      try {
        const t = engine.time(path, preset);
        if (typeof t?.seconds !== 'number' || !Number.isFinite(t.seconds)) throw new Error(`engine ${engine.id} returned no finite seconds`);
        timings[engine.id] = t;
      } catch (e) {
        timingErrors.set(engine.id, messageOf(e));
        opts.onTimingError?.(f.id, engine.id, messageOf(e));
      }
    }

    for (const id of PATH_LEAF_IDS) {
      try {
        if (id === 'path.seconds') {
          const a = timings[ENGINE_A_ID];
          leaves[id] = a !== undefined ? ok(a.seconds, f.coverage) : failed(timingErrors.get(ENGINE_A_ID) ?? `engine ${ENGINE_A_ID} did not run`, f.coverage);
        } else if (id === 'path.fewestHops') {
          leaves[id] = f.fewestHops === null ? { value: null, status: 'n/a', coverage: f.coverage, error: null } : ok(f.fewestHops, f.coverage);
        } else {
          const count = PATH_COUNTS[id];
          if (count === undefined) throw new Error(`${id} has no implementation`);
          const value = count(path, outDegree);
          if (!Number.isFinite(value)) throw new Error(`${id} returned a non-numeric value`);
          leaves[id] = ok(value, f.coverage);
        }
      } catch (e) {
        leaves[id] = failed(messageOf(e), f.coverage);
      }
    }
    records[f.id] = { id: f.id, name: f.name, kind: f.kind, status: 'resolved', path, fewestHops: f.fewestHops, leaves, timings };
  }
  return records;
}
