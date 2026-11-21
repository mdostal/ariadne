// Reading a run directory's scores.json (C2) and checking it against its snapshot (staleness).
//
// Like everything under src/read, this has no path to node:sqlite: from src/measure it imports only
// scores.ts (types, versions, staleness) and leaves/registry.ts (registryVersion), never
// src/measure/index.ts, which writes scores.sqlite.
//
// The *AtPath functions take a run directory, not a snapshot id: their caller is the CLI, whose
// run-dir argument comes from the person running it. They are deliberately NOT re-exported from
// src/read/index.ts (the read library's front door takes ids only). Files inside the directory are
// still read through openIn(), so a symlinked scores.json or graph.json is refused (NotFoundError).
// The UI's loadScores (C3) will reach the same files by validated id under the runs root.
import { MEASURE_VERSION, measureConfigHash, resolvedMeasureConfig, SCORES_VERSION, staleness } from '../measure/scores.ts';
import type { LeafId, LeafScope, ScoresFile, StaleReason } from '../measure/scores.ts';
import { REGISTRY } from '../measure/leaves/registry.ts';
import { PathEscapeError } from '../paths.ts';
import { NotFoundError, readBytesIn, readTextIn } from './validate.ts';

/** scores.json has a scoresVersion this code does not read: a re-measure rewrites it. */
export class UnsupportedScoresError extends Error {}

function inRunDir<T>(runDir: string, file: string, read: (dir: string, f: string) => T): T {
  try {
    return read(runDir, file);
  } catch (e) {
    if (e instanceof PathEscapeError) throw new NotFoundError(`No ${file} in ${runDir}`);
    throw e;
  }
}

/**
 * The scores.json of `runDir`, or null when there is none. Throws UnsupportedScoresError for another
 * scoresVersion, NotFoundError when scores.json is a symlink, and the parser's error for a corrupt file.
 */
export function readScoresFileAtPath(runDir: string): ScoresFile | null {
  const text = inRunDir(runDir, 'scores.json', readTextIn);
  if (text === null) return null;
  const scores = JSON.parse(text) as ScoresFile | null;
  if (scores?.scoresVersion !== SCORES_VERSION) {
    throw new UnsupportedScoresError(`Unsupported scoresVersion ${scores?.scoresVersion} (expected ${SCORES_VERSION}); re-measure needed`);
  }
  return scores;
}

/**
 * Why the scores.json of `runDir` no longer matches the snapshot, or null when it does (precedence:
 * graph-changed > measure-config-changed > measure-version-changed > leaves-added). The current
 * measure config is the one in force for the scores' target. Throws NotFoundError when the run
 * directory has no graph.json or no scores.json.
 */
export function scoresStalenessAtPath(runDir: string, scores: ScoresFile | null = readScoresFileAtPath(runDir)): StaleReason | null {
  if (scores === null) throw new NotFoundError(`No scores.json in ${runDir}`);
  const graphBytes = inRunDir(runDir, 'graph.json', readBytesIn);
  if (graphBytes === null) throw new NotFoundError(`No graph.json in ${runDir}`);
  const current = measureConfigHash(resolvedMeasureConfig(scores.measureConfig.target));
  return staleness(scores, graphBytes, current, MEASURE_VERSION, REGISTRY.registryVersion);
}

export interface RankedState {
  stateId: string;
  route: string;
  title: string;
  /** The leaf's raw value at each scope; null when the leaf was not measured, not applicable or failed. */
  page: number | null;
  fold: number | null;
}

/**
 * Every state of `scores`, ranked by `leaf` at `scope` descending (states with no value last), then
 * route ascending, then state id ascending. Strings compare by code unit, so the order is the same
 * on every machine.
 */
export function rankStates(scores: ScoresFile, leaf: LeafId = 'items.controls', scope: LeafScope = 'page'): RankedState[] {
  const valueOf = (v: { value: number | null; status: string } | undefined): number | null =>
    v?.status === 'ok' ? v.value : null;
  const rows = Object.entries(scores.states).map(([stateId, s]) => ({
    row: {
      stateId,
      route: s.route,
      title: s.title,
      page: valueOf(s.leaves[leaf]?.page),
      fold: valueOf(s.leaves[leaf]?.fold),
    },
    key: valueOf(s.leaves[leaf]?.[scope]),
  }));
  const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
  const byValue = (a: number | null, b: number | null): number =>
    a === b ? 0 : a === null ? 1 : b === null ? -1 : b - a;
  rows.sort((a, b) => byValue(a.key, b.key) || cmp(a.row.route, b.row.route) || cmp(a.row.stateId, b.row.stateId));
  return rows.map((r) => r.row);
}
