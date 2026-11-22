// Measure (stage 2): reads a v2 snapshot, measures every registered leaf, and writes the raw member
// scores file (scores.json, C2) plus its scores.sqlite mirror. Format: docs/measure.md.
//
// Measure never takes the crawl lock (D4 amended: only crawls lock), so it runs while a crawl holds
// it. This is the only module under src/measure that imports node:sqlite; src/read never imports it.
import { closeSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Graph } from '../model.ts';
import { openPrivateExclusive, PathEscapeError } from '../paths.ts';
import { parseGraphJson } from '../read/graph-json.ts';
import { NotFoundError, readBytesIn } from '../read/validate.ts';
import { GROUPINGS_LEAVES } from './leaves/groupings.ts';
import { ITEMS_LEAVES } from './leaves/items.ts';
import { REGISTRY, type StateLeafImpl } from './leaves/registry.ts';
import {
  graphHash, MEASURE_VERSION, measureConfigHash, resolvedMeasureConfig, SCORES_VERSION, stateCoverage, writeScoresJson,
  type LeafId, type LeafScope, type LeafValue, type ScoresFile,
} from './scores.ts';

/** The state leaf implementations, one per state-level registry entry. */
export const STATE_LEAVES: StateLeafImpl[] = [...ITEMS_LEAVES, ...GROUPINGS_LEAVES];

export interface MeasureOptions {
  /** State leaf implementations to run instead of STATE_LEAVES (tests inject a failing one). */
  leaves?: StateLeafImpl[];
  /** measuredAt; defaults to the current time. */
  now?: Date;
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

/** Measures every state leaf on every state of `graph`. `graphBytes` are the exact graph.json bytes it was parsed from. */
export function measureGraph(graph: Graph, graphBytes: Uint8Array, opts: MeasureOptions = {}): ScoresFile {
  const leaves = opts.leaves ?? STATE_LEAVES;
  const s = graph.snapshot;
  const measureConfig = resolvedMeasureConfig(s.target);
  const states: ScoresFile['states'] = {};
  for (const st of graph.states) {
    const values: Record<LeafId, Partial<Record<LeafScope, LeafValue>>> = {};
    for (const leaf of leaves) values[leaf.def.id] = runLeaf(leaf, st, graph);
    states[st.id] = { route: st.route, title: st.title, coverage: stateCoverage(st), leaves: values };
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
    app: { leaves: {}, completenessByFeature: {} },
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
  const scores = measureGraph(parseGraphJson(bytes.toString('utf8')), bytes, opts);
  const scoresPath = join(runDir, 'scores.json');
  const sqlitePath = join(runDir, 'scores.sqlite');
  writeScoresJson(scoresPath, scores);
  writeScoresSqlite(scores, sqlitePath);
  return { scores, scoresPath, sqlitePath };
}
