// Contract C2: the member scores file (scores.json), its staleness check, and the types every leaf,
// the read-time tree (C3) and calibration build on. Format: docs/measure.md.
//
// scores.json holds raw leaf values only: no curves name, no leaf scores, no family or complexity
// values. Scores are applied at read time, so a new curves version never makes this file stale.
//
// This module is reachable from src/read (src/read/scores.ts imports it), so it must never reach
// node:sqlite or src/store.ts. The SQLite mirror is written by src/measure/index.ts.
import { createHash } from 'node:crypto';
import { canonicalJson } from '../config.ts';
import type { ViewportClass } from '../model.ts';
import type { FeatureId } from './features.ts';            // C7, declared once in features.ts (feature-inventory)
import type { FlowDecl, FlowId, JoinedFlowDecl, MeasureConfig } from './config.ts';   // C4, declared once in config.ts (statematcher-flow-config)
import type { EnginePreset, FlowPath, PathTiming } from './engines/types.ts';   // C5, declared once in engines/types.ts (flows-resolve)
import { writePrivateAtomic, writePrivateAtomicPieces } from '../paths.ts';

// FlowId is re-exported for the modules that already import it from here (features.ts, tree.ts).
export type { FlowId } from './config.ts';

// ---------- C2 ----------

export type FamilyId = 'items' | 'groupings' | 'levels' | 'connectivity' | 'path'
  | 'accessibility' | 'consistency' | 'visual';              // last three registered by Epic 2
export type LeafLevel = 'state' | 'flow' | 'app';
export type LeafId = `${FamilyId}.${string}`;                // e.g. 'items.controls'; always a real family
export type QualifiedLeafId = `${LeafId}@${LeafLevel}`;      // e.g. 'connectivity.compactness@app'
export type LeafScope = 'fold' | 'page' | 'whole';           // 'whole' = graph, flow and app leaves
export type Coverage = 'complete' | 'partial' | 'unexplored';
export interface CoverageCounts { complete: number; partial: number; unexplored: number }

export interface LeafValue {               // value: raw, in the leaf's unit; null unless status 'ok'
  value: number | null; status: 'ok' | 'n/a' | 'failed';
  coverage: Coverage | null; error: string | null;          // coverage: structural leaves only
}
export interface LeafDef {                 // registry entry (src/measure/leaves/registry.ts)
  id: LeafId; family: FamilyId; level: LeafLevel; unit: string;
  scopes: LeafScope[]; curve: 'log-normal' | 'linear-clamped'; bounds?: [number, number];
  informational: boolean;                  // shown, never averaged (e.g. levels.discoveryDepth)
  since: number;                           // registry version that introduced the leaf
}
export interface LeafRegistry { registryVersion: number; leaves: LeafDef[] }  // bumped when a leaf is added
export interface ResolvedMeasureConfig {   // what measure actually used, embedded in scores.json
  measureConfigVersion: 1; target: string; sourcePath: string | null;
  flows: (FlowDecl | JoinedFlowDecl)[];    // file flows + overlay-accepted flows at measure time
  presets: Record<string, EnginePreset>; presetFor: Record<ViewportClass, string>; levelsK: number;
}
export interface ScoresFile {
  scoresVersion: 1; snapshotId: string; crawlSet: string | null; viewportClass: ViewportClass;
  graphHash: string;                       // sha256 of graph.json bytes
  measureConfigHash: string; measureConfig: ResolvedMeasureConfig;   // as used (grill H4)
  measureVersion: string;                  // leaf-extraction code version only
  registryVersion: number;                 // leaf registry version at measure time
  measuredAt: string;
  states: Record<string, {                 // key: state id (signature)
    route: string; title: string; coverage: Coverage;
    leaves: Record<LeafId, Partial<Record<LeafScope, LeafValue>>>;
  }>;
  flows: Record<FlowId, FlowRecord>;
  /**
   * Additive to C2 (path-selection-leaves): present only when the flows pass failed as a whole, with
   * the reason. `flows` is then {} and means "not measured", not "no flows". Not a score or a curve.
   */
  flowsError?: string;
  /**
   * Additive to C2 (cogulator-engine-b-spike): present only when an engine failed to time a resolved
   * flow. Flow id -> engine id -> the reason. That engine is then missing from the flow's `timings`.
   * Engine A's reason is also the error of the flow's path.seconds leaf; engine B's is only here.
   */
  timingErrors?: Record<FlowId, Record<string, string>>;
  /**
   * Additive to C2 (flow-result-goal): the crawler's result probe (<runDir>/results.json) of each
   * digest flow with a result goal (`measure.flows[].goal.result`), keyed by the flow's name, as raw
   * values. Present only when the run has a results.json for this snapshot. Not scored by a curve: the
   * digest flags slow results (thresholds.flow.resultMs) and the chart shows them.
   */
  results?: Record<string, ResultRecord>;
  app: { leaves: Record<LeafId, LeafValue>; completenessByFeature: Record<FeatureId, CoverageCounts> };
}
/** One result-goal flow in scores.json (`results`): its status, steps (the final press included) and times in ms. */
export interface ResultRecord {
  status: string; signal: string | null; steps: number; routeSteps: number;
  resultMs: number | null; timeToResultMs: number | null; reason: string | null;
}
export interface FlowRecord {
  id: FlowId; name: string; kind: 'auto' | 'config' | 'joined'; status: 'resolved' | 'not-found';
  path: FlowPath | null; fewestHops: number | null;
  leaves: Record<LeafId, LeafValue>;       // path.* leaves (scope 'whole')
  timings: Record<string, PathTiming>;     // engine id -> timing ('A' and 'B'; an engine that failed is absent)
}
export interface SetScoresFile {
  scoresVersion: 1; setId: string; measuredAt: string;
  members: { snapshotId: string; viewportName: string; viewportClass: ViewportClass;
             scoresHash: string; graphHash: string }[];
  sameRoute: Record<string, Record<string, string[]>>;      // route+dialogs+tabs key -> snapshotId -> state ids
  featureCompleteness: Record<FeatureId, Record<string, CoverageCounts>>;
}

export type StaleReason =
  | 'graph-changed'                        // graph.json hash differs: re-measure required
  | 'measure-config-changed'               // flows/presets differ: re-measure required
  | 'measure-version-changed'              // extraction code changed: re-measure required
  | 'leaves-added';                        // registryVersion is older: still valid, new leaves absent

// ---------- versions, config, coverage ----------

/**
 * The leaf-extraction code version. Change it only when extraction code changes; adding a leaf bumps
 * registryVersion instead. measure@2 (coverage-flags): coverage extraction moved to ./coverage.ts and
 * app.completenessByFeature is filled from features.json.
 */
export const MEASURE_VERSION = 'measure@2';

/** The one scores.json format version this code reads and writes. */
export const SCORES_VERSION = 1;

/**
 * The measure config measure embeds in scores.json for `target`. With a measure config file (`file`:
 * the validated config and the path it was read from) it is that file's six C4 fields plus
 * `sourcePath`. With none it is the pinned default below: no declared flows and no declared preset,
 * so flows are chosen and timed with the built-in preset of the viewport class (presetInForce in
 * ./engines/in-force.ts). The default has not changed since measure-skeleton, so its hash is stable.
 */
export function resolvedMeasureConfig(target: string, file?: { config: MeasureConfig; sourcePath: string }): ResolvedMeasureConfig {
  if (file) {
    const { flows, presets, presetFor, levelsK } = file.config;
    return { measureConfigVersion: 1, target, sourcePath: file.sourcePath, flows, presets, presetFor, levelsK };
  }
  return {
    measureConfigVersion: 1,
    target,
    sourcePath: null,
    flows: [],
    presets: {},
    presetFor: { desktop: 'none', tablet: 'none', mobile: 'none', custom: 'none' },
    levelsK: 3,
  };
}

const sha256 = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex');

/** sha256 of the canonical resolved measure config, minus sourcePath (where the file sat says nothing about what was measured). */
export function measureConfigHash(rmc: ResolvedMeasureConfig): string {
  const { sourcePath: _sourcePath, ...rest } = rmc;
  return sha256(canonicalJson(rest));
}

/** ScoresFile.graphHash: sha256 of the raw graph.json bytes, never of the parsed graph. */
export function graphHash(graphBytes: Uint8Array): string {
  return sha256(graphBytes);
}

// The one coverage rule (stateCoverage) lives in ./coverage.ts.

/**
 * Why `scores` no longer matches its snapshot, or null when it does. The first reason that applies
 * wins: graph-changed > measure-config-changed > measure-version-changed > leaves-added. The first
 * three mean a re-measure is required; leaves-added means the values are still valid and the newer
 * leaves are absent.
 */
export function staleness(
  scores: Pick<ScoresFile, 'graphHash' | 'measureConfigHash' | 'measureVersion' | 'registryVersion'>,
  graphBytes: Uint8Array,
  currentConfigHash: string,
  measureVersion: string,
  registryVersion: number,
): StaleReason | null {
  if (graphHash(graphBytes) !== scores.graphHash) return 'graph-changed';
  if (currentConfigHash !== scores.measureConfigHash) return 'measure-config-changed';
  if (measureVersion !== scores.measureVersion) return 'measure-version-changed';
  if (scores.registryVersion < registryVersion) return 'leaves-added';
  return null;
}

/** Whether a stale reason requires a re-measure before the values may be shown. */
export function requiresRemeasure(reason: StaleReason | null): boolean {
  return reason !== null && reason !== 'leaves-added';
}

/**
 * The text JSON.stringify(parent, null, 2) gives the member `key` = `value` of `parent` when `parent`
 * sits `depth` levels deep (1 for a member of scores.json itself), or undefined when that member is
 * left out. The member is serialized as the one member of a wrapper object, so a toJSON is called
 * with its real key and an undefined value is left out, exactly as in the whole-value call.
 */
function memberJson(key: string, value: unknown, depth: number): string | undefined {
  const text = JSON.stringify({ [key]: value }, null, 2);
  if (text === '{}') return undefined;
  // '{\n  "<key>": <body>\n}'; a raw newline in a pretty-printed text is only ever between tokens.
  const body = text.slice(4 + JSON.stringify(key).length + 2, -2);
  return depth === 1 ? body : body.replace(/\n/g, `\n${'  '.repeat(depth - 1)}`);
}

/** The keys of scores.json whose entries are serialized one by one (one per state, one per flow). */
const PIECEWISE_KEYS: ReadonlySet<string> = new Set(['states', 'flows']);

const hasToJson = (v: unknown): boolean =>
  typeof v === 'object' && v !== null && typeof (v as { toJSON?: unknown }).toJSON === 'function';

/**
 * The text of scores.json in pieces: their concatenation is exactly JSON.stringify(scores, null, 2),
 * with one piece (and one `tick`) per entry of `states` and of `flows`, so a measure job heartbeats
 * while a large file is serialized (t-041) instead of in one synchronous call. A scores object or a
 * map with a toJSON is serialized as a whole value (memberJson keeps an entry's toJSON exact too).
 */
export function* scoresJsonPieces(scores: ScoresFile, tick?: () => void): Generator<string> {
  if (hasToJson(scores)) {
    yield JSON.stringify(scores, null, 2);
    return;
  }
  let first = true;
  yield '{';
  for (const [key, value] of Object.entries(scores)) {
    const sep = first ? '' : ',';
    if (PIECEWISE_KEYS.has(key) && typeof value === 'object' && value !== null && !Array.isArray(value) && !hasToJson(value)) {
      let firstEntry = true;
      for (const [id, entry] of Object.entries(value as Record<string, unknown>)) {
        tick?.();
        const text = memberJson(id, entry, 2);
        if (text === undefined) continue; // JSON.stringify leaves out undefined members
        yield `${firstEntry ? `${sep}\n  ${JSON.stringify(key)}: {` : ','}\n    ${JSON.stringify(id)}: ${text}`;
        first = false;
        firstEntry = false;
      }
      if (!firstEntry) {
        yield '\n  }';
        continue;
      }
    }
    const text = memberJson(key, value, 1);
    if (text === undefined) continue;
    yield `${sep}\n  ${JSON.stringify(key)}: ${text}`;
    first = false;
  }
  yield first ? '}' : '\n}';
}

/**
 * The exact text writeScoresJson writes for `scores` (JSON.stringify(scores, null, 2)), built per state
 * and per flow with a `tick` each (scoresJsonPieces). SetScoresFile.scoresHash is the sha256 of these bytes.
 */
export function scoresJsonText(scores: ScoresFile, tick?: () => void): string {
  return [...scoresJsonPieces(scores, tick)].join('');
}

/**
 * Atomic private write of scores.json (writePrivateAtomicPieces: 0600, temp file renamed into place,
 * no node:sqlite import), serialized and written piece by piece with a `tick` per state and per flow,
 * and one more before the rename.
 */
export function writeScoresJson(path: string, scores: ScoresFile, tick?: () => void): void {
  writePrivateAtomicPieces(path, scoresJsonPieces(scores, tick), tick);
}

/** SetScoresFile.scoresHash: sha256 hex of the member scores.json bytes as written. */
export function scoresHash(scoresText: string | Uint8Array): string {
  return sha256(scoresText);
}

// ---------- scores-set.json (C2 SetScoresFile) ----------

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const SHA256_RE = /^[0-9a-f]{64}$/;
const SET_SCORES_KEYS = ['scoresVersion', 'setId', 'measuredAt', 'members', 'sameRoute', 'featureCompleteness'];
const SET_MEMBER_KEYS = ['snapshotId', 'viewportName', 'viewportClass', 'scoresHash', 'graphHash'];
const VIEWPORT_CLASSES: readonly ViewportClass[] = ['desktop', 'tablet', 'mobile', 'custom'];
const sameKeys = (o: Record<string, unknown>, keys: string[]): boolean =>
  Object.keys(o).length === keys.length && keys.every((k) => Object.hasOwn(o, k));
const isCounts = (v: unknown): boolean => isObj(v) && sameKeys(v, ['complete', 'partial', 'unexplored'])
  && Object.values(v).every((n) => Number.isInteger(n) && (n as number) >= 0);

/**
 * Why `v` is not a SetScoresFile, or null when it is one: exactly the C2 fields, scoresVersion 1,
 * member hashes as sha256 hex, sameRoute as key -> member snapshot id -> sorted state ids, and
 * featureCompleteness as FeatureId -> member snapshot id -> CoverageCounts.
 */
export function setScoresFileError(v: unknown): string | null {
  if (!isObj(v)) return 'not an object';
  if (!sameKeys(v, SET_SCORES_KEYS)) return `keys must be ${SET_SCORES_KEYS.join(', ')}`;
  if (v.scoresVersion !== SCORES_VERSION) return `scoresVersion ${JSON.stringify(v.scoresVersion)}`;
  if (typeof v.setId !== 'string' || v.setId === '') return 'setId must be a non-empty string';
  if (typeof v.measuredAt !== 'string' || Number.isNaN(Date.parse(v.measuredAt))) return 'measuredAt must be an ISO 8601 time';
  if (!Array.isArray(v.members)) return 'members must be a list';
  const snaps = new Set<string>();
  for (const [i, m] of (v.members as unknown[]).entries()) {
    if (!isObj(m) || !sameKeys(m, SET_MEMBER_KEYS)) return `member ${i} must have exactly ${SET_MEMBER_KEYS.join(', ')}`;
    if (typeof m.snapshotId !== 'string' || m.snapshotId === '' || snaps.has(m.snapshotId)) return `member ${i} has a missing or repeated snapshotId`;
    snaps.add(m.snapshotId);
    if (typeof m.viewportName !== 'string') return `member ${i} has no viewportName`;
    if (!VIEWPORT_CLASSES.includes(m.viewportClass as ViewportClass)) return `member ${i} has viewportClass ${JSON.stringify(m.viewportClass)}`;
    if (typeof m.scoresHash !== 'string' || !SHA256_RE.test(m.scoresHash)) return `member ${i} scoresHash is not sha256 hex`;
    if (typeof m.graphHash !== 'string' || !SHA256_RE.test(m.graphHash)) return `member ${i} graphHash is not sha256 hex`;
  }
  if (!isObj(v.sameRoute)) return 'sameRoute must be an object';
  for (const [key, bySnap] of Object.entries(v.sameRoute)) {
    if (!isObj(bySnap)) return `sameRoute[${JSON.stringify(key)}] must be an object`;
    for (const [snap, ids] of Object.entries(bySnap)) {
      if (!snaps.has(snap)) return `sameRoute[${JSON.stringify(key)}] names ${JSON.stringify(snap)}, which is not a member`;
      if (!Array.isArray(ids) || ids.length === 0 || !ids.every((x) => typeof x === 'string')) return `sameRoute[${JSON.stringify(key)}][${JSON.stringify(snap)}] must be a non-empty list of state ids`;
      if (ids.some((x, i) => i > 0 && !(ids[i - 1] < x))) return `sameRoute[${JSON.stringify(key)}][${JSON.stringify(snap)}] must be sorted with no repeats`;
    }
  }
  if (!isObj(v.featureCompleteness)) return 'featureCompleteness must be an object';
  for (const [feature, bySnap] of Object.entries(v.featureCompleteness)) {
    if (!isObj(bySnap)) return `featureCompleteness[${JSON.stringify(feature)}] must be an object`;
    for (const [snap, counts] of Object.entries(bySnap)) {
      if (!snaps.has(snap)) return `featureCompleteness[${JSON.stringify(feature)}] names ${JSON.stringify(snap)}, which is not a member`;
      if (!isCounts(counts)) return `featureCompleteness[${JSON.stringify(feature)}][${JSON.stringify(snap)}] is not coverage counts`;
    }
  }
  return null;
}

/** Atomic private write of runs/sets/<setId>/scores-set.json (mode 0600, temp file + rename). */
export function writeSetScores(path: string, file: SetScoresFile): void {
  writePrivateAtomic(path, JSON.stringify(file, null, 2));
}
