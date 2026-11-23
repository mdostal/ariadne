// Measure (stage 2): reads a v2 snapshot, measures every registered leaf, and writes the raw member
// scores file (scores.json, C2) plus its scores.sqlite mirror. measureSet() does that for every
// crawled member of a crawl set and writes the set file (scores-set.json, C2). Format: docs/measure.md.
//
// Measure never takes the crawl lock (D4 amended: only crawls lock), so it runs while a crawl holds
// it. This is the only module under src/measure that imports node:sqlite; src/read never imports it.
import { closeSync, lstatSync, renameSync, rmSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ConfigError } from '../config.ts';
import { isSetId } from '../crawl/crawl-set-types.ts';
import type { Graph } from '../model.ts';
import { openPrivateExclusive, PathEscapeError, runsRoot } from '../paths.ts';
import { parseGraphJson } from '../read/graph-json.ts';
import { readCrawlSetManifest, setDirFor } from '../read/sets.ts';
import { isFileIn, NotFoundError, readBytesIn, readTextIn, resolveIn } from '../read/validate.ts';
import { completenessByFeature, stateCoverage } from './coverage.ts';
import { FEATURES_VERSION, type FeaturesFile } from './features.ts';
import { structuralContext, type StructuralContext, type StructuralValues } from './graph.ts';
import { measureConnectivity } from './leaves/connectivity.ts';
import { GROUPINGS_LEAVES } from './leaves/groupings.ts';
import { ITEMS_LEAVES } from './leaves/items.ts';
import { measureLevels } from './leaves/levels.ts';
import { isStructural, leavesAt, REGISTRY, type StateLeafImpl } from './leaves/registry.ts';
import { buildSameRoute, type SameRouteMember } from './same-route.ts';
import {
  graphHash, MEASURE_VERSION, measureConfigHash, resolvedMeasureConfig, SCORES_VERSION, scoresHash, scoresJsonText,
  writeScoresJson, writeSetScores,
  type LeafId, type LeafScope, type LeafValue, type ScoresFile, type SetScoresFile,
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
}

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
function runStructural(graph: Graph, levelsK: number): StructuralValues {
  const out: StructuralValues = { states: Object.fromEntries(graph.states.map((st) => [st.id, {}])), app: {} };
  let ctx: StructuralContext | null = null;
  let ctxError: unknown = null;
  try {
    ctx = structuralContext(graph, levelsK);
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
 * structural leaves (scope 'whole', state and app level). `graphBytes` are the exact graph.json bytes
 * it was parsed from.
 */
export function measureGraph(graph: Graph, graphBytes: Uint8Array, opts: MeasureOptions = {}): ScoresFile {
  const leaves = opts.leaves ?? STATE_LEAVES;
  const s = graph.snapshot;
  const measureConfig = resolvedMeasureConfig(s.target);
  const structure = runStructural(graph, measureConfig.levelsK);
  const states: ScoresFile['states'] = {};
  for (const st of graph.states) {
    const values: Record<LeafId, Partial<Record<LeafScope, LeafValue>>> = {};
    for (const leaf of leaves) values[leaf.def.id] = runLeaf(leaf, st, graph);
    for (const def of STRUCTURAL_STATE_DEFS) {
      const v = structure.states[st.id][def.id];
      if (v) values[def.id] = { whole: v };
    }
    states[st.id] = { route: st.route, title: st.title, coverage: stateCoverage(st), leaves: values };
  }
  const appLeaves: Record<LeafId, LeafValue> = {};
  for (const def of STRUCTURAL_APP_DEFS) {
    const v = structure.app[def.id];
    if (v) appLeaves[def.id] = v;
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
    flows: {},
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
 * Writes `scores` to a fresh SQLite file at `path`: built under a temp name next to it, then renamed
 * over any previous file (D2), so a reader never sees a half-built mirror.
 */
export function writeScoresSqlite(scores: ScoresFile, path: string): void {
  const tmp = `${path}.tmp-${process.pid}`;
  rmSync(tmp, { force: true });
  // Created 0600 before SQLite opens it, so it is never readable by anyone else.
  closeSync(openPrivateExclusive(tmp));
  try {
    const db = new DatabaseSync(tmp);
    try {
      db.exec(SCORES_SQL_SCHEMA);
      db.exec('BEGIN');
      const insValue = db.prepare('INSERT INTO leaf_values VALUES (?,?,?,?,?,?,?,?,?)');
      const put = (level: string, subject: string, leaf: string, scope: string, v: LeafValue): void => {
        insValue.run(scores.snapshotId, level, subject, leaf, scope, v.value, v.status, v.coverage, v.error);
      };
      for (const [stateId, st] of Object.entries(scores.states)) {
        for (const [leaf, scopes] of Object.entries(st.leaves)) {
          for (const [scope, v] of Object.entries(scopes)) if (v) put('state', stateId, leaf, scope, v);
        }
      }
      const insFlow = db.prepare('INSERT INTO flows VALUES (?,?,?,?,?,?,?,?)');
      for (const f of Object.values(scores.flows)) {
        insFlow.run(scores.snapshotId, f.id, f.name, f.kind, f.status, f.fewestHops,
          f.path === null ? null : JSON.stringify(f.path), JSON.stringify(f.timings));
        for (const [leaf, v] of Object.entries(f.leaves)) put('flow', f.id, leaf, 'whole', v);
      }
      for (const [leaf, v] of Object.entries(scores.app.leaves)) put('app', scores.snapshotId, leaf, 'whole', v);
      db.exec('COMMIT');
    } finally {
      db.close();
    }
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
  return measureAndWrite(runDir, parseGraphJson(bytes.toString('utf8')), bytes, opts);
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

/** Measures `graph` (parsed from `bytes`) and writes `runDir`/scores.json and scores.sqlite. */
function measureAndWrite(runDir: string, graph: Graph, bytes: Uint8Array, opts: MeasureOptions): MeasureRunResult {
  let features = opts.features;
  if (features === undefined) {
    const { file, why } = featuresFor(runDir, graph, bytes);
    if (why !== null) {
      opts.log?.(`${runDir}: app.completenessByFeature left empty (${why}); run \`ariadne features ${runDir}\`, then re-measure`);
    }
    features = file;
  }
  const scores = measureGraph(graph, bytes, { ...opts, features });
  const scoresPath = join(runDir, 'scores.json');
  const sqlitePath = join(runDir, 'scores.sqlite');
  writeScoresJson(scoresPath, scores);
  writeScoresSqlite(scores, sqlitePath);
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
  // Each member's features come from its own features.json, never from opts.
  const memberOpts: MeasureOptions = { leaves: opts.leaves, now: opts.now ?? new Date(), log: opts.log };
  const runs: MeasureRunResult[] = [];
  const members: SetScoresFile['members'] = [];
  const sameRouteMembers: SameRouteMember[] = [];
  const skipped: MeasureSetResult['skipped'] = [];
  const skip = (viewportName: string, reason: string): void => {
    skipped.push({ viewportName, reason });
    opts.log?.(`skipped ${viewportName}: ${reason}`);
  };
  for (const m of manifest.members) {
    if (m.snapshotId === null) {
      skip(m.viewportName, 'not crawled');
      continue;
    }
    if (members.some((x) => x.snapshotId === m.snapshotId)) {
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
    const graph = parseGraphJson(bytes.toString('utf8'));
    if (graph.snapshot.id !== m.snapshotId) {
      skip(m.viewportName, `graph.json in ${m.snapshotId} is snapshot ${JSON.stringify(graph.snapshot.id)}`);
      continue;
    }
    if (graph.snapshot.crawlSet != null && graph.snapshot.crawlSet !== setId) {
      skip(m.viewportName, `snapshot ${m.snapshotId} belongs to crawl set ${JSON.stringify(graph.snapshot.crawlSet)}`);
      continue;
    }
    const run = measureAndWrite(runDir, graph, bytes, memberOpts);
    runs.push(run);
    members.push({
      snapshotId: m.snapshotId,
      viewportName: m.viewportName,
      viewportClass: run.scores.viewportClass,
      scoresHash: scoresHash(scoresJsonText(run.scores)),
      graphHash: run.scores.graphHash,
    });
    // Only the fields the index needs; the graph itself is dropped after each member.
    sameRouteMembers.push({
      snapshotId: m.snapshotId,
      states: graph.states.map(({ id, route, dialogs, selectedTabs }) => ({ id, route, dialogs, selectedTabs })),
    });
  }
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
  writeSetScores(path, file);
  return { file, path, runs, skipped };
}
