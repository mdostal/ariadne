// Measure (stage 2): reads a v2 snapshot, measures every registered leaf, and writes the raw member
// scores file (scores.json, C2) plus its scores.sqlite mirror. measureSet() does that for every
// crawled member of a crawl set and writes the set file (scores-set.json, C2). Format: docs/measure.md.
//
// Measure never takes the crawl lock (D4 amended: only crawls lock), so it runs while a crawl holds
// it. This is the only module under src/measure that imports node:sqlite; src/read never imports it.
import { closeSync, existsSync, lstatSync, renameSync, rmSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ConfigError } from '../config.ts';
import { isSetId } from '../crawl/crawl-set-types.ts';
import { overlayFlows, readOverlay } from '../crawl/overlay-format.ts';
import type { Graph } from '../model.ts';
import { isSlug, openPrivateExclusive, PathEscapeError, runsRoot } from '../paths.ts';
import { parseGraphJson } from '../read/graph-json.ts';
import { readResults } from '../result-goal.ts';
import { readCrawlSetManifest, setDirFor } from '../read/sets.ts';
import { isFileIn, NotFoundError, readBytesIn, readTextIn, resolveIn } from '../read/validate.ts';
import { loadMeasureConfig, measureConfigCandidates, withAcceptedFlows } from './config.ts';
import { completenessByFeature, stateCoverage } from './coverage.ts';
import type { KlmContext } from './engines/klm.ts';
import { FEATURES_VERSION, type FeaturesFile } from './features.ts';
import { segmentGraphLookup, segmentReadIn } from './flows.ts';
import { structuralContext, type StructuralContext, type StructuralValues } from './graph.ts';
import { measureConnectivity } from './leaves/connectivity.ts';
import { GROUPINGS_LEAVES } from './leaves/groupings.ts';
import { ITEMS_LEAVES } from './leaves/items.ts';
import { measureLevels } from './leaves/levels.ts';
import { buildFlowRecords, type FlowEngine, type FlowRecordsOptions } from './leaves/path-cost.ts';
import { isStructural, leavesAt, REGISTRY, type StateLeafImpl } from './leaves/registry.ts';
import { buildSameRoute, type SameRouteMember } from './same-route.ts';
import {
  graphHash, MEASURE_VERSION, measureConfigHash, resolvedMeasureConfig, SCORES_VERSION, scoresHash, scoresJsonText,
  writeScoresJson, writeSetScores,
  type LeafId, type LeafScope, type LeafValue, type ResolvedMeasureConfig, type ScoresFile, type SetScoresFile,
} from './scores.ts';

/** The per-state leaf implementations, one per non-structural state-level registry entry. */
export const STATE_LEAVES: StateLeafImpl[] = [...ITEMS_LEAVES, ...GROUPINGS_LEAVES];

/** The structural families (scope 'whole'), each measured over the whole traversable graph at once. */
export const STRUCTURAL_FAMILIES: { family: 'levels' | 'connectivity'; measure: (ctx: StructuralContext) => StructuralValues }[] = [
  { family: 'levels', measure: measureLevels },
  { family: 'connectivity', measure: measureConnectivity },
];

export interface MeasureOptions {
  /** State leaf implementations to run instead of STATE_LEAVES (tests inject a failing one). */
  leaves?: StateLeafImpl[];
  /** measuredAt; defaults to the current time. */
  now?: Date;
  /**
   * The features of the measured graph, for app.completenessByFeature; null or absent: none ({}).
   * measureRun and measureSet read the run directory's features.json when this is undefined.
   */
  features?: FeaturesFile | null;
  /**
   * One line per notice: a run directory whose features.json cannot fill app.completenessByFeature
   * (why, and the fix); measureSet also logs skipped members. Default: none.
   */
  log?: (line: string) => void;
  /**
   * The measure config file (C4) whose flows, presets and levelsK are measured. null: none (no
   * declared flows, the built-in presets). Absent: looked up by measureConfigFor().
   */
  measureConfigPath?: string | null;
  /**
   * A directory to look for `<target>.measure.json` in when no path is given and the snapshot's crawl
   * set has none next to its crawl config. The CLI passes the `configs` directory of its checkout.
   */
  configsDir?: string | null;
  /** The engines that time each flow instead of ENGINES in ./leaves/path-cost.ts (tests inject one that throws). */
  engines?: FlowRecordsOptions['engines'];
  /**
   * The measure job's cancel check (ui-measure-action): asked before the structural pass, before each
   * state, each flow and each crawl-set member, and once more before anything is written. True stops
   * the run with MeasureCancelledError and nothing is written (the previous scores files stay).
   */
  shouldStop?: () => boolean;
  /** Called once with the number of states the run will measure (a crawl set: over every member it measures). */
  onTotal?: (states: number) => void;
  /** Called after each state is measured. */
  onState?: () => void;
  /**
   * Called often while the run works, for a measure job's heartbeat: after reading and parsing
   * graph.json, once per source node of the structural pass (betweenness, Botafogo), after each
   * state, per flow of the flows pass, before each file write, per state and per flow while
   * scores.json is serialized (and, for a crawl set, hashed), and per state and per flow while
   * scores.sqlite is filled, plus around its schema and COMMIT (writeScoresSqlite). So no step
   * between two ticks is bigger than one state, one flow, one BFS or one native call (the graph
   * parse, a 1 MiB write). Not throttled here; the caller throttles.
   */
  onTick?: () => void;
}

/** A run stopped by MeasureOptions.shouldStop(); nothing was written. */
export class MeasureCancelledError extends Error {
  constructor() {
    super('measure cancelled; nothing was written');
  }
}

function stopIfAsked(opts: MeasureOptions): void {
  if (opts.shouldStop?.()) throw new MeasureCancelledError();
}

/** The graph in graph.json `bytes` of `runDir`; unparseable JSON or another schemaVersion is a ConfigError. */
function graphOf(runDir: string, bytes: Uint8Array): Graph {
  try {
    return parseGraphJson(Buffer.from(bytes).toString('utf8'));
  } catch (e) {
    throw new ConfigError(`${join(runDir, 'graph.json')} is not a readable graph: ${(e as Error).message}`);
  }
}

/** What measureGraph needs beyond the graph to measure flows; measureRun and measureSet fill it in. */
export interface MeasureGraphOptions extends MeasureOptions {
  /** The measure config in force. Default: resolvedMeasureConfig(target), the one with no file. */
  measureConfig?: ResolvedMeasureConfig;
  /** Where joined flows find their crawl sets (FlowRecordsOptions). Absent: joined flows are left out. */
  joined?: Pick<FlowRecordsOptions, 'memberConfigPath' | 'segmentGraph'>;
}

export type { FlowEngine, KlmContext };

const failed = (error: string): LeafValue => ({ value: null, status: 'failed', coverage: null, error });

/**
 * Runs one leaf on one state. A throw, or a value that is not a finite number or null, makes every
 * scope of the leaf 'failed' with the error; it never stops the run.
 */
function runLeaf(leaf: StateLeafImpl, state: Graph['states'][number], graph: Graph): Partial<Record<LeafScope, LeafValue>> {
  const out: Partial<Record<LeafScope, LeafValue>> = {};
  try {
    const raw = leaf.measure(state, { viewport: graph.snapshot.viewport });
    for (const scope of leaf.def.scopes) {
      const v = raw[scope];
      if (v === null || v === undefined) out[scope] = { value: null, status: 'n/a', coverage: null, error: null };
      else if (typeof v === 'number' && Number.isFinite(v)) out[scope] = { value: v, status: 'ok', coverage: null, error: null };
      else throw new Error(`${leaf.def.id} returned a non-numeric ${scope} value`);
    }
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    for (const scope of leaf.def.scopes) out[scope] = failed(error);
  }
  return out;
}

/**
 * Runs the structural families on `graph`: per state id, the whole-scope values of every structural
 * state leaf; and the structural app leaves. A family that throws makes each of its leaves 'failed'
 * (every state, and the app) with the error; the other family and the run go on.
 */
function runStructural(graph: Graph, levelsK: number, tick?: () => void): StructuralValues {
  const out: StructuralValues = { states: Object.fromEntries(graph.states.map((st) => [st.id, {}])), app: {} };
  let ctx: StructuralContext | null = null;
  let ctxError: unknown = null;
  try {
    ctx = structuralContext(graph, levelsK, tick);
  } catch (e) {
    ctxError = e;
  }
  for (const { family, measure } of STRUCTURAL_FAMILIES) {
    try {
      if (ctx === null) throw ctxError;
      const v = measure(ctx);
      for (const st of graph.states) Object.assign(out.states[st.id], v.states[st.id]);
      Object.assign(out.app, v.app);
    } catch (e) {
      const f = failed(e instanceof Error ? e.message : String(e));
      for (const def of REGISTRY.leaves.filter((d) => d.family === family)) {
        if (def.level === 'state') for (const st of graph.states) out.states[st.id][def.id] = f;
        else if (def.level === 'app') out.app[def.id] = f;
      }
    }
  }
  return out;
}

/** The structural state leaves, in registry order: each lands in scores.json under scope 'whole'. */
const STRUCTURAL_STATE_DEFS = leavesAt('state').filter(isStructural);
const STRUCTURAL_APP_DEFS = leavesAt('app').filter(isStructural);

/**
 * Measures every leaf of `graph`: the per-state leaves (fold/page) on every state, then the
 * structural leaves (scope 'whole', state and app level), then the flows: one FlowRecord per resolved
 * flow, with its timings and path.* leaves (buildFlowRecords). `graphBytes` are the exact graph.json
 * bytes it was parsed from.
 *
 * A declared preset that no engine can use is a ConfigError. Any other failure of the flows pass as
 * a whole is logged (opts.log), leaves `flows` empty and is recorded in `flowsError`; the state and
 * app leaves are still written. An engine that fails on one flow is logged and recorded in
 * `timingErrors`, whichever engine it is; that flow keeps its other timings and its leaves.
 */
export function measureGraph(graph: Graph, graphBytes: Uint8Array, opts: MeasureGraphOptions = {}): ScoresFile {
  const leaves = opts.leaves ?? STATE_LEAVES;
  const s = graph.snapshot;
  const measureConfig = opts.measureConfig ?? resolvedMeasureConfig(s.target);
  stopIfAsked(opts);
  const structure = runStructural(graph, measureConfig.levelsK, opts.onTick);
  const states: ScoresFile['states'] = {};
  for (const st of graph.states) {
    stopIfAsked(opts);
    const values: Record<LeafId, Partial<Record<LeafScope, LeafValue>>> = {};
    for (const leaf of leaves) values[leaf.def.id] = runLeaf(leaf, st, graph);
    for (const def of STRUCTURAL_STATE_DEFS) {
      const v = structure.states[st.id][def.id];
      if (v) values[def.id] = { whole: v };
    }
    states[st.id] = { route: st.route, title: st.title, coverage: stateCoverage(st), leaves: values };
    opts.onState?.();
    opts.onTick?.();
  }
  const appLeaves: Record<LeafId, LeafValue> = {};
  for (const def of STRUCTURAL_APP_DEFS) {
    const v = structure.app[def.id];
    if (v) appLeaves[def.id] = v;
  }
  let flows: ScoresFile['flows'] = {};
  let flowsError: string | null = null;
  const timingErrors: Record<string, Record<string, string>> = {};
  try {
    // The flows pass heartbeats and honours a cancel per flow (ui-measure-action).
    const tick = opts.onTick || opts.shouldStop ? () => {
      opts.onTick?.();
      stopIfAsked(opts);
    } : undefined;
    flows = buildFlowRecords(graph, states, measureConfig, {
      ...opts.joined, engines: opts.engines, tick,
      onTimingError: (flowId, engineId, error) => {
        (timingErrors[flowId] ??= {})[engineId] = error;
        opts.log?.(`${s.id}: flow ${flowId}: engine ${engineId} gave no timing (${error})`);
      },
    });
  } catch (e) {
    if (e instanceof ConfigError || e instanceof MeasureCancelledError) throw e;
    flowsError = e instanceof Error ? e.message : String(e);
    opts.log?.(`${s.id}: flows not measured (${flowsError})`);
  }
  return {
    scoresVersion: SCORES_VERSION,
    snapshotId: s.id,
    crawlSet: s.crawlSet,
    viewportClass: s.viewport.class,
    graphHash: graphHash(graphBytes),
    measureConfigHash: measureConfigHash(measureConfig),
    measureConfig,
    measureVersion: MEASURE_VERSION,
    registryVersion: REGISTRY.registryVersion,
    measuredAt: (opts.now ?? new Date()).toISOString(),
    states,
    flows,
    ...(flowsError !== null ? { flowsError } : {}),
    ...(flowsError === null && Object.keys(timingErrors).length > 0 ? { timingErrors } : {}),
    app: { leaves: appLeaves, completenessByFeature: opts.features ? completenessByFeature(opts.features, graph.states) : {} },
  };
}

export const SCORES_SQL_SCHEMA = `
CREATE TABLE leaf_values (
  snapshot_id TEXT NOT NULL,
  level TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  leaf_id TEXT NOT NULL,
  scope TEXT NOT NULL,
  value REAL,
  status TEXT NOT NULL,
  coverage TEXT,
  error TEXT,
  PRIMARY KEY (snapshot_id, level, subject_id, leaf_id, scope)
);
CREATE TABLE flows (
  snapshot_id TEXT NOT NULL,
  flow_id TEXT NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  status TEXT NOT NULL,
  fewest_hops INTEGER,
  path_json TEXT,
  timings_json TEXT NOT NULL,
  PRIMARY KEY (snapshot_id, flow_id)
);
CREATE INDEX idx_leaf_values_leaf ON leaf_values(snapshot_id, level, leaf_id, scope);
`;

/**
 * Opens the temp file a scores.sqlite is built in, with synchronous OFF: SQLite then never calls
 * fsync on it (t-041). Defensive mode stays on (the node:sqlite default), so journal_mode cannot be
 * turned OFF; the rollback journal of a fresh file costs next to nothing without fsync.
 */
export function openScoresSqliteBuild(path: string): DatabaseSync {
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA synchronous = OFF;');
  } catch (e) {
    db.close();
    throw e;
  }
  return db;
}

/**
 * Writes `scores` to a fresh SQLite file at `path`: built under a temp name next to it, then moved to
 * `path` (D2), so a reader never sees a half-built mirror.
 *
 * The move is not an atomic replace: any previous file is deleted first, then the temp file is renamed
 * to `path`, so for a moment there is no scores.sqlite (and a crash in that window leaves none; the
 * next measure rebuilds it). On btrfs a rename that replaces a non-empty file starts writeback of the
 * new one inside rename(): 8 to 15 s for a 118 MB mirror under heavy disk load, with no way to
 * heartbeat (t-041). A rename to a free name does not. scores.sqlite has no reader in Epic 1;
 * scores.json, which the UI reads, keeps its atomic replace.
 *
 * The temp file is built with synchronous OFF (openScoresSqliteBuild), so SQLite never calls fsync:
 * nobody reads it before the rename, and a build that fails is deleted. Durability is then that of
 * scores.json (writePrivateAtomicPieces, no fsync either). With the default (synchronous FULL), the
 * schema transaction, each cache spill and the COMMIT each waited on fsync, which took 8 to 20 s on a
 * loaded btrfs host with no way to heartbeat in between (t-041).
 *
 * `tick` (a measure job's heartbeat) is called after the schema, per state and per flow while the
 * rows go in, before the COMMIT, after the file is closed (before the old file is deleted) and
 * between that delete and the rename.
 */
export function writeScoresSqlite(scores: ScoresFile, path: string, tick?: () => void): void {
  const tmp = `${path}.tmp-${process.pid}`;
  rmSync(tmp, { force: true });
  // Created 0600 before SQLite opens it, so it is never readable by anyone else.
  closeSync(openPrivateExclusive(tmp));
  try {
    const db = openScoresSqliteBuild(tmp);
    try {
      db.exec(SCORES_SQL_SCHEMA);
      tick?.();
      db.exec('BEGIN');
      const insValue = db.prepare('INSERT INTO leaf_values VALUES (?,?,?,?,?,?,?,?,?)');
      const put = (level: string, subject: string, leaf: string, scope: string, v: LeafValue): void => {
        insValue.run(scores.snapshotId, level, subject, leaf, scope, v.value, v.status, v.coverage, v.error);
      };
      for (const [stateId, st] of Object.entries(scores.states)) {
        tick?.();
        for (const [leaf, scopes] of Object.entries(st.leaves)) {
          for (const [scope, v] of Object.entries(scopes)) if (v) put('state', stateId, leaf, scope, v);
        }
      }
      const insFlow = db.prepare('INSERT INTO flows VALUES (?,?,?,?,?,?,?,?)');
      for (const f of Object.values(scores.flows)) {
        tick?.();
        insFlow.run(scores.snapshotId, f.id, f.name, f.kind, f.status, f.fewestHops,
          f.path === null ? null : JSON.stringify(f.path), JSON.stringify(f.timings));
        for (const [leaf, v] of Object.entries(f.leaves)) put('flow', f.id, leaf, 'whole', v);
      }
      for (const [leaf, v] of Object.entries(scores.app.leaves)) put('app', scores.snapshotId, leaf, 'whole', v);
      tick?.();
      db.exec('COMMIT');
    } finally {
      db.close();
    }
    tick?.();
    rmSync(path, { force: true });
    tick?.();
    renameSync(tmp, path);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

export interface MeasureRunResult {
  scores: ScoresFile;
  scoresPath: string;
  sqlitePath: string;
}

/**
 * Measures the snapshot in `runDir` (its graph.json) and writes `runDir`/scores.json and
 * scores.sqlite, replacing any earlier ones. Always re-measures. Throws NotFoundError when `runDir`
 * has no graph.json (or it is a symlink); a running crawl's checkpoint is not measured.
 */
export function measureRun(runDir: string, opts: MeasureOptions = {}): MeasureRunResult {
  let bytes: Buffer | null;
  try {
    bytes = readBytesIn(runDir, 'graph.json');
  } catch (e) {
    if (e instanceof PathEscapeError) throw new NotFoundError(`No graph.json in ${runDir}`);
    throw e;
  }
  if (bytes === null) throw new NotFoundError(`No graph.json in ${runDir}`);
  opts.onTick?.();
  const graph = graphOf(runDir, bytes);
  opts.onTick?.();
  opts.onTotal?.(graph.states.length);
  const scores = measureMember(runDir, graph, bytes, opts, memberOf(dirname(resolve(runDir)), graph));
  stopIfAsked(opts);
  return writeMember(runDir, scores, opts.onTick);
}

// ---------- the measure config and the crawl set of a member ----------

/** What measure knows of the crawl set a snapshot is a member of. */
interface MemberContext {
  /** The runs root the set lives under. */
  root: string;
  /** set.json `configPath`: the crawl config the set was crawled with; null when the snapshot is in no readable set. */
  configPath: string | null;
  /** The member's viewport name in the set, when known. */
  viewportName?: string;
}

/**
 * The crawl set of the snapshot in `<root>/<snapshot id>`, read from `<root>/sets/<crawlSet>/set.json`.
 * A snapshot in no set, or whose set.json is missing or malformed, has configPath null.
 */
function memberOf(root: string, graph: Graph): MemberContext {
  const setId = graph.snapshot.crawlSet;
  if (setId == null || !isSetId(setId)) return { root, configPath: null };
  try {
    const manifest = readCrawlSetManifest(root, setId);
    const member = manifest.members.find((m) => m.snapshotId === graph.snapshot.id);
    return { root, configPath: manifest.configPath, viewportName: member?.viewportName };
  } catch (e) {
    if (e instanceof ConfigError || e instanceof PathEscapeError || e instanceof NotFoundError) return { root, configPath: null };
    throw e;
  }
}

/**
 * The measure config in force for a snapshot of `target`:
 *   1. `opts.measureConfigPath` when given (null: none);
 *   2. else `<dir of the crawl set's crawl config>/<target>.measure.json` when that file exists (the
 *      file a crawl with that config loads, src/config.ts);
 *   3. else `<opts.configsDir>/<target>.measure.json` when that file exists (the CLI passes the
 *      checkout's `configs` directory, whatever the working directory is);
 *   4. else none: resolvedMeasureConfig(target), with no declared flow and the built-in presets.
 * A file is validated (loadMeasureConfig) and must name the same target: ConfigError otherwise.
 * Then the target overlay's accepted flows (ARIADNE_HOME/targets/<target>/overlay.json, C6; the
 * FlowDecl fields only) are appended to `flows`; a file flow wins on an equal id (withAcceptedFlows,
 * flows-accept-cli). An overlay that fails validation is a ConfigError (OverlayError): measuring
 * without flows the person accepted would give scores that silently miss them.
 */
export function measureConfigFor(target: string, opts: Pick<MeasureOptions, 'measureConfigPath' | 'configsDir'>, crawlConfigPath: string | null): ResolvedMeasureConfig {
  let path: string | null = null;
  if (opts.measureConfigPath !== undefined) {
    path = opts.measureConfigPath === null ? null : resolve(opts.measureConfigPath);
  } else {
    path = measureConfigCandidates(target, opts.configsDir, crawlConfigPath).find((p) => existsSync(p)) ?? null;
  }
  let rmc: ResolvedMeasureConfig;
  if (path === null) rmc = resolvedMeasureConfig(target);
  else {
    const config = loadMeasureConfig(path);
    if (config.target !== target) {
      throw new ConfigError(`Invalid measure config ${path}: its target is ${JSON.stringify(config.target)}, but the snapshot's target is ${JSON.stringify(target)}`);
    }
    rmc = resolvedMeasureConfig(target, { config, sourcePath: path });
  }
  return withOverlayFlows(rmc);
}

/** `rmc` with the accepted flows of its target's overlay merged into `flows` (measureConfigFor). A target that is not a slug has no overlay. */
function withOverlayFlows(rmc: ResolvedMeasureConfig): ResolvedMeasureConfig {
  if (!isSlug(rmc.target)) return rmc;
  let accepted: ReturnType<typeof overlayFlows>;
  try {
    accepted = overlayFlows(readOverlay(rmc.target));
  } catch (e) {
    if (e instanceof ConfigError) throw new ConfigError(`Invalid overlay of target ${rmc.target} (its accepted flows feed measure): ${e.message}`);
    if (e instanceof PathEscapeError) throw new ConfigError(`The overlay of target ${rmc.target} is refused: ${e.message}`);
    throw e;
  }
  return accepted.length === 0 ? rmc : { ...rmc, flows: withAcceptedFlows(rmc.flows, accepted) };
}

/** The largest measure config file measureConfigChanged() re-reads from a path embedded in scores.json. */
export const MAX_EMBEDDED_CONFIG_BYTES = 1024 * 1024;

/**
 * Whether `path` (scores.json `measureConfig.sourcePath`) may be re-read: absolute, named
 * `<target>.measure.json`, and by lstat a regular file (never a symlink, FIFO, device or directory)
 * of at most MAX_EMBEDDED_CONFIG_BYTES. A missing file is not.
 */
function isEmbeddedConfigPath(path: string, target: string): boolean {
  if (!isAbsolute(path) || !isSlug(target) || basename(path) !== `${target}.measure.json`) return false;
  try {
    const st = lstatSync(path);
    return st.isFile() && st.size <= MAX_EMBEDDED_CONFIG_BYTES;
  } catch {
    return false;
  }
}

/**
 * Whether the measure config in force for the snapshot in `runDir` no longer hashes to
 * `scores.measureConfigHash`: the file was edited, added, removed, or is now unusable. The config is
 * found as measure would find it (measureConfigFor), except that with no `opts.measureConfigPath` a
 * scores file measured with a file is checked against that same file (`measureConfig.sourcePath`),
 * and only when that path passes isEmbeddedConfigPath(); a path that does not reads as changed
 * without being opened.
 * `measure --show` calls this; the read library does not, since it opens no file outside its roots.
 * Throws NotFoundError when `runDir` has no graph.json.
 */
export function measureConfigChanged(runDir: string, scores: Pick<ScoresFile, 'measureConfigHash' | 'measureConfig'>, opts: Pick<MeasureOptions, 'measureConfigPath' | 'configsDir'> = {}): boolean {
  let bytes: Buffer | null;
  try {
    bytes = readBytesIn(runDir, 'graph.json');
  } catch (e) {
    if (e instanceof PathEscapeError) throw new NotFoundError(`No graph.json in ${runDir}`);
    throw e;
  }
  if (bytes === null) throw new NotFoundError(`No graph.json in ${runDir}`);
  const graph = parseGraphJson(bytes.toString('utf8'));
  const embedded: unknown = scores.measureConfig?.sourcePath;
  let where = opts;
  if (opts.measureConfigPath === undefined && typeof embedded === 'string') {
    // The path comes from scores.json, a data file: it is opened only when it looks like a measure
    // config of this target and is a small regular file. Anything else reads as changed, unopened.
    if (!isEmbeddedConfigPath(embedded, graph.snapshot.target)) return true;
    where = { ...opts, measureConfigPath: embedded };
  }
  try {
    const current = measureConfigFor(graph.snapshot.target, where, memberOf(dirname(resolve(runDir)), graph).configPath);
    return measureConfigHash(current) !== scores.measureConfigHash;
  } catch (e) {
    if (e instanceof ConfigError) return true;   // the file is gone or no longer valid: not what was measured
    throw e;
  }
}

/** Parses features.json text; a corrupt file is a ConfigError naming its path and the fix. */
function parseFeaturesJson(runDir: string, text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new ConfigError(`${join(runDir, 'features.json')} is not valid JSON (${(e as Error).message}); `
      + `re-derive it with \`ariadne features ${runDir}\`, then re-measure`);
  }
}

/**
 * `runDir`/features.json when it describes `graph` (parsed from `bytes`), else null and why: a
 * features.json that is absent, is a symlink, has another featuresVersion, names another snapshot or
 * graph hash (stale after a resumed crawl), or has malformed feature entries is not used. A corrupt
 * file throws ConfigError (parseFeaturesJson). Features are never derived here.
 */
function featuresFor(runDir: string, graph: Graph, bytes: Uint8Array): { file: FeaturesFile | null; why: string | null } {
  const none = (why: string): { file: null; why: string } => ({ file: null, why });
  let text: string | null;
  try {
    text = readTextIn(runDir, 'features.json');
  } catch (e) {
    if (e instanceof PathEscapeError) return none('features.json is a symlink');
    throw e;
  }
  if (text === null) return none('no features.json');
  const f = parseFeaturesJson(runDir, text) as Partial<FeaturesFile> | null;
  if (f?.featuresVersion !== FEATURES_VERSION) return none(`features.json has featuresVersion ${JSON.stringify(f?.featuresVersion ?? null)}, not ${FEATURES_VERSION}`);
  if (f.snapshotId !== graph.snapshot.id) return none(`features.json is for snapshot ${JSON.stringify(f.snapshotId ?? null)}`);
  if (f.graphHash !== graphHash(bytes)) return none('features.json is stale: its graphHash is not the sha256 of graph.json');
  // Feature ids always hold '|' (featureIdFor), so no id can be '__proto__' or another bare key.
  const ok = Array.isArray(f.features) && f.features.every((x) => typeof x?.id === 'string' && x.id.includes('|')
    && Array.isArray(x.states) && x.states.every((id) => typeof id === 'string'));
  return ok ? { file: f as FeaturesFile, why: null } : none('features.json has malformed feature entries');
}

/**
 * Measures `graph` (parsed from `bytes`, read from `runDir`); writes nothing (writeMember does).
 * `member` says where the measure config and the crawl sets of joined flows are found.
 */
function measureMember(runDir: string, graph: Graph, bytes: Uint8Array, opts: MeasureOptions & Pick<MeasureGraphOptions, 'measureConfig'>, member: MemberContext): ScoresFile {
  let features = opts.features;
  if (features === undefined) {
    const { file, why } = featuresFor(runDir, graph, bytes);
    if (why !== null) {
      opts.log?.(`${runDir}: app.completenessByFeature left empty (${why}); run \`ariadne features ${runDir}\`, then re-measure`);
    }
    features = file;
  }
  // A set measure resolves the config once and hands it to every member (measureSet).
  const measureConfig = opts.measureConfig ?? measureConfigFor(graph.snapshot.target, opts, member.configPath);
  // Joined segments are looked up among the crawl sets of the member's runs root, on first use.
  let lookup: ((configPath: string) => Graph | null) | null = null;
  const joined: MeasureGraphOptions['joined'] = {
    memberConfigPath: member.configPath,
    segmentGraph: (configPath) => {
      lookup ??= segmentGraphLookup(segmentReadIn(member.root), graph.snapshot.viewport.class, member.viewportName);
      return lookup(configPath);
    },
  };
  const scores = measureGraph(graph, bytes, { ...opts, features, measureConfig, joined });
  // flow-result-goal: the crawler's result probe, as raw values (additive to C2).
  const probed = readResults(runDir, graph.snapshot.id);
  if (probed === null) return scores;
  const results: NonNullable<ScoresFile['results']> = {};
  for (const o of probed.flows) {
    results[o.name] = { status: o.status, signal: o.signal, steps: o.steps, routeSteps: o.routeSteps, resultMs: o.resultMs, timeToResultMs: o.timeToResultMs, reason: o.reason };
  }
  return { ...scores, results };
}

/** Writes `scores` to `runDir`/scores.json and scores.sqlite, each replaced atomically. */
function writeMember(runDir: string, scores: ScoresFile, tick?: () => void): MeasureRunResult {
  const scoresPath = join(runDir, 'scores.json');
  const sqlitePath = join(runDir, 'scores.sqlite');
  tick?.();
  writeScoresJson(scoresPath, scores, tick);
  tick?.();
  writeScoresSqlite(scores, sqlitePath, tick);
  return { scores, scoresPath, sqlitePath };
}

// ---------- crawl sets ----------

/** A crawl set on disk: its runs root and id. The set directory is <root>/sets/<setId>. */
export interface CrawlSetRef {
  root: string;
  setId: string;
}

function isSymlink(p: string): boolean {
  try {
    return lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
}

function isDirectory(p: string): boolean {
  try {
    return lstatSync(p).isDirectory();
  } catch {
    return false;
  }
}

/**
 * What `measure <arg>` names when it names a crawl set, or null when `arg` is a run directory:
 * - a directory that holds set.json is a set directory, <runs root>/sets/<setId>; its runs root is
 *   the directory two levels up (ConfigError when it is not laid out that way);
 * - otherwise, an argument that is not an existing directory and is a set id (SET_ID_RE) is a set id
 *   under `root` (default: the runs root from src/paths.ts). It need not exist: measureSet reports
 *   a missing set as NotFoundError.
 */
export function crawlSetRefFor(arg: string, root: string = runsRoot()): CrawlSetRef | null {
  const abs = resolve(arg);
  if (isDirectory(abs)) {
    let hasManifest: boolean;
    try {
      hasManifest = isFileIn(abs, 'set.json');
    } catch (e) {
      if (e instanceof PathEscapeError) throw new ConfigError(`${join(abs, 'set.json')} is a symlink; refusing it`);
      throw e;
    }
    if (!hasManifest) return null;
    const setId = basename(abs);
    if (basename(dirname(abs)) !== 'sets' || !isSetId(setId)) {
      throw new ConfigError(`${abs} holds a set.json but is not a crawl set directory (<runs root>/sets/<set id>)`);
    }
    return { root: dirname(dirname(abs)), setId };
  }
  return isSetId(arg) ? { root, setId: arg } : null;
}

type ManifestMember = ReturnType<typeof readCrawlSetManifest>['members'][number];

/**
 * The members of crawl set `setId` (under `root`) that can be measured, in manifest order, each with
 * its run directory and graph; `skip(viewportName, reason)` is called for every other one (see
 * measureSet for the rules).
 */
function* crawledMembers(
  root: string, setId: string, manifestMembers: readonly ManifestMember[], skip: (viewportName: string, reason: string) => void,
): Generator<{ m: ManifestMember & { snapshotId: string }; runDir: string; graph: Graph; bytes: Buffer }> {
  const seen = new Set<string>();
  for (const m of manifestMembers) {
    if (m.snapshotId === null) {
      skip(m.viewportName, 'not crawled');
      continue;
    }
    if (seen.has(m.snapshotId)) {
      skip(m.viewportName, `snapshot ${m.snapshotId} is already listed for another viewport`);
      continue;
    }
    let runDir: string;
    try {
      runDir = resolveIn(root, m.snapshotId);
    } catch (e) {
      if (!(e instanceof PathEscapeError)) throw e;
      skip(m.viewportName, `snapshot ${m.snapshotId} resolves outside the runs root`);
      continue;
    }
    if (isSymlink(runDir)) {
      skip(m.viewportName, `snapshot ${m.snapshotId}: its run directory is a symlink`);
      continue;
    }
    let bytes: Buffer | null;
    try {
      bytes = readBytesIn(root, m.snapshotId, 'graph.json');
    } catch (e) {
      if (!(e instanceof PathEscapeError)) throw e;
      skip(m.viewportName, `snapshot ${m.snapshotId}: graph.json is reached through a symlink`);
      continue;
    }
    if (bytes === null) {
      skip(m.viewportName, `no graph.json yet (${m.status})`);
      continue;
    }
    const graph = graphOf(runDir, bytes);
    if (graph.snapshot.id !== m.snapshotId) {
      skip(m.viewportName, `graph.json in ${m.snapshotId} is snapshot ${JSON.stringify(graph.snapshot.id)}`);
      continue;
    }
    if (graph.snapshot.crawlSet != null && graph.snapshot.crawlSet !== setId) {
      skip(m.viewportName, `snapshot ${m.snapshotId} belongs to crawl set ${JSON.stringify(graph.snapshot.crawlSet)}`);
      continue;
    }
    seen.add(m.snapshotId);
    yield { m: m as ManifestMember & { snapshotId: string }, runDir, graph, bytes };
  }
}

/** MeasureOptions.log also gets one line per skipped member, `skipped <viewportName>: <why>`. */
export type MeasureSetOptions = MeasureOptions;

export interface MeasureSetResult {
  file: SetScoresFile;
  /** <set dir>/scores-set.json. */
  path: string;
  /** The member measures, in manifest order (measured members only). */
  runs: MeasureRunResult[];
  /** Members that were not measured, in manifest order. */
  skipped: { viewportName: string; reason: string }[];
}

/**
 * Measures every crawled member of the crawl set `ref` like measureRun (scores.json + scores.sqlite
 * in each member's run directory, always re-measured), then writes <set dir>/scores-set.json (C2
 * SetScoresFile) atomically; its featureCompleteness holds each member's app.completenessByFeature
 * (from that member's features.json) under its snapshot id. One measuredAt for the whole run. A
 * member's run directory is <runs root>/<snapshotId>; the manifest's runDir string is not trusted,
 * and graph.json is read through the descriptor-checked reader anchored at the runs root, by the
 * read library's rule (no symlink below the root). Members are skipped (and left out of the set
 * file) when they have no snapshot yet ('not crawled'); repeat an earlier member's snapshot id; have
 * a run directory that is a symlink, resolves outside the runs root, or reaches graph.json through a
 * symlink; have no graph.json yet; or hold a graph.json of another snapshot id or another crawl set.
 *
 * Takes no lock (D4 amended: only crawls lock). Throws NotFoundError when the set has no set.json
 * (or its directory resolves outside the runs root), ConfigError when set.json is malformed.
 */
export function measureSet(ref: CrawlSetRef, opts: MeasureSetOptions = {}): MeasureSetResult {
  const { root, setId } = ref;
  let setDir: string;
  let present: boolean;
  try {
    setDir = setDirFor(root, setId);
    present = isFileIn(root, 'sets', setId, 'set.json');
  } catch (e) {
    if (e instanceof PathEscapeError) throw new NotFoundError(`No crawl set ${setId} under ${root}`);
    throw e;
  }
  if (!present) throw new NotFoundError(`No crawl set ${setId} under ${root}`);
  const manifest = readCrawlSetManifest(root, setId);
  // A corrupt features.json fails the whole set before any member's scores are rewritten, so the
  // set is never left half re-measured. Unreadable paths are left to the member loop below.
  for (const m of manifest.members) {
    if (m.snapshotId === null) continue;
    let text: string | null;
    try {
      text = readTextIn(root, m.snapshotId, 'features.json');
    } catch (e) {
      if (e instanceof PathEscapeError) continue;
      throw e;
    }
    if (text !== null) parseFeaturesJson(join(root, m.snapshotId), text);
  }
  // Like features.json: a measure config that cannot be used fails the set before any member is
  // rewritten. It is resolved once, here, and every member is measured with it: an accept (or an edit
  // of the file) while the set is measured never gives its members different flows.
  const measureConfig = measureConfigFor(manifest.target, opts, manifest.configPath);
  // Each member's features come from its own features.json, never from opts.
  const memberOpts: MeasureOptions & Pick<MeasureGraphOptions, 'measureConfig'> = {
    leaves: opts.leaves, now: opts.now ?? new Date(), log: opts.log, measureConfig,
    measureConfigPath: opts.measureConfigPath, configsDir: opts.configsDir, engines: opts.engines,
    shouldStop: opts.shouldStop, onState: opts.onState, onTick: opts.onTick,
  };
  if (opts.onTotal) {
    // The job's progress total (members x states): one extra read of each member graph, only when asked.
    let total = 0;
    for (const { graph } of crawledMembers(root, setId, manifest.members, () => {})) {
      total += graph.states.length;
      opts.onTick?.();
    }
    opts.onTotal(total);
  }
  const measured: { runDir: string; scores: ScoresFile }[] = [];
  const members: SetScoresFile['members'] = [];
  const sameRouteMembers: SameRouteMember[] = [];
  const skipped: MeasureSetResult['skipped'] = [];
  const skip = (viewportName: string, reason: string): void => {
    skipped.push({ viewportName, reason });
    opts.log?.(`skipped ${viewportName}: ${reason}`);
  };
  for (const { m, runDir, graph, bytes } of crawledMembers(root, setId, manifest.members, skip)) {
    stopIfAsked(opts);
    const scores = measureMember(runDir, graph, bytes, memberOpts, { root, configPath: manifest.configPath, viewportName: m.viewportName });
    measured.push({ runDir, scores });
    members.push({
      snapshotId: m.snapshotId,
      viewportName: m.viewportName,
      viewportClass: scores.viewportClass,
      scoresHash: scoresHash(scoresJsonText(scores, opts.onTick)),
      graphHash: scores.graphHash,
    });
    // Only the fields the index needs; the graph itself is dropped after each member.
    sameRouteMembers.push({
      snapshotId: m.snapshotId,
      states: graph.states.map(({ id, route, dialogs, selectedTabs }) => ({ id, route, dialogs, selectedTabs })),
    });
  }
  // Every member is measured before any file is written, so a cancelled or failed run leaves the
  // previous scores files of every member in place.
  stopIfAsked(opts);
  const runs = measured.map(({ runDir, scores }) => writeMember(runDir, scores, opts.onTick));
  // FeatureId -> member snapshot id -> that member's app.completenessByFeature entry. A member with
  // no usable features.json adds nothing.
  const featureCompleteness: SetScoresFile['featureCompleteness'] = {};
  for (const run of runs) {
    for (const [feature, counts] of Object.entries(run.scores.app.completenessByFeature)) {
      (featureCompleteness[feature] ??= {})[run.scores.snapshotId] = counts;
    }
  }
  const file: SetScoresFile = {
    scoresVersion: SCORES_VERSION,
    setId,
    measuredAt: memberOpts.now!.toISOString(),
    members,
    sameRoute: buildSameRoute(sameRouteMembers),
    featureCompleteness,
  };
  const path = join(setDir, 'scores-set.json');
  opts.onTick?.();
  writeSetScores(path, file);
  return { file, path, runs, skipped };
}
