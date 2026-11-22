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
import type { ActionRef, Control, State, Viewport, ViewportClass } from '../model.ts';
import type { FeatureId } from './features.ts';            // C7, declared once in features.ts (feature-inventory)
import { writePrivateAtomic } from '../paths.ts';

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
  app: { leaves: Record<LeafId, LeafValue>; completenessByFeature: Record<FeatureId, CoverageCounts> };
}
export interface FlowRecord {
  id: FlowId; name: string; kind: 'auto' | 'config' | 'joined'; status: 'resolved' | 'not-found';
  path: FlowPath | null; fewestHops: number | null;
  leaves: Record<LeafId, LeafValue>;       // path.* leaves (scope 'whole')
  timings: Record<string, PathTiming>;     // engine id -> timing (A always; B when S1 lands)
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

// ---------- C4 / C5 placeholders ----------
// Verbatim copies of the types C2 references. Each owning story replaces its copy with an import,
// with no shape change. FeatureId (C7) is imported from ./features.ts above.

/** placeholder: statematcher-flow-config / feature-inventory replace with an import (C4, src/measure/config.ts). */
export type FlowId = string;               // config: declared id; auto: `auto:${stateId}`
/** placeholder: statematcher-flow-config / feature-inventory replace with an import (C4, src/measure/matcher.ts). */
export type TextPattern =
  | string                                 // exact, or glob when it contains '*' (any run of characters);
                                           // case-insensitive after normalizeName (src/signature.ts:40)
  | { re: string; flags?: string };        // explicit regex; no '/.../' string convention
/** placeholder: statematcher-flow-config / feature-inventory replace with an import (C4, src/measure/matcher.ts). */
export interface StateMatcher {            // all present fields must match (AND); at least one field
  route?: TextPattern;                     // against normalizeRoute output (src/signature.ts:22)
  title?: TextPattern;
  heading?: TextPattern;                   // any heading
  dialog?: TextPattern;                    // any open dialog name
  control?: { role?: string; name: TextPattern };   // in `to`: the last step presses it (may be blocked)
}
/** placeholder: statematcher-flow-config / feature-inventory replace with an import (C4, src/measure/config.ts). */
export interface FlowDecl {
  id: FlowId;                              // slug, unique per target, never reused (ratings key on it)
  name: string;
  from?: StateMatcher;                     // default: the start state
  to: StateMatcher; via?: StateMatcher[];
}
/** placeholder: statematcher-flow-config / feature-inventory replace with an import (C4, src/measure/config.ts). */
export interface JoinedFlowDecl {
  id: FlowId; name: string;
  segments: { role: string; config: string; from?: StateMatcher; to: StateMatcher; via?: StateMatcher[] }[];
  seam: 'role-switch';                     // declared, shown, never crawled (§3b #4)
}
/** placeholder: statematcher-flow-config / feature-inventory replace with an import (C5, src/measure/engines/types.ts). */
export interface PathStep {
  from: string; to: string | null;         // to null = blocked last step
  action: ActionRef; control: Control | null; blocked: boolean; segment: number;
}
/** placeholder: statematcher-flow-config / feature-inventory replace with an import (C5, src/measure/engines/types.ts). */
export interface FlowPath { flowId: FlowId; steps: PathStep[]; seams: number[];
  viewport: Viewport & { class: ViewportClass } }
/** placeholder: statematcher-flow-config / feature-inventory replace with an import (C5, src/measure/engines/types.ts). */
export interface Operator { op: 'K' | 'P' | 'B' | 'H' | 'M' | 'TAP' | 'SCROLL' | 'CHOICE' | 'R';
  seconds: number; step: number; note: string | null }
/** placeholder: statematcher-flow-config / feature-inventory replace with an import (C5, src/measure/engines/types.ts). */
export interface EnginePreset {
  name: string; touch: boolean; klm: { K: number; B: number; H: number; M: number; R: number };
  fitts: { a: number; b: number }; tap: { a: number; b: number };
  scroll: { perViewportSec: number }; choice: { model: 'cockburn-2007' };
}
/** placeholder: statematcher-flow-config / feature-inventory replace with an import (C5, src/measure/engines/types.ts). */
export interface PathTiming { seconds: number; operators: Operator[]; engine: string; version: string }

// ---------- versions, config, coverage ----------

/** The leaf-extraction code version. Change it only when extraction code changes; adding a leaf bumps registryVersion instead. */
export const MEASURE_VERSION = 'measure@1';

/** The one scores.json format version this code reads and writes. */
export const SCORES_VERSION = 1;

/**
 * The measure config in force for `target`. No measure config file exists yet (it arrives with
 * statematcher-flow-config / path-cost-engine-a), so the shape is pinned and the hash is stable.
 */
export function resolvedMeasureConfig(target: string): ResolvedMeasureConfig {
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

/**
 * The one coverage rule: unexplored = !explored; partial = explored && (actionsCapped > 0 ||
 * depthCapped); complete otherwise. coverage-flags moves it, unchanged, to src/measure/coverage.ts.
 */
export function stateCoverage(s: Pick<State, 'explored' | 'actionsCapped' | 'depthCapped'>): Coverage {
  if (!s.explored) return 'unexplored';
  return s.actionsCapped > 0 || s.depthCapped ? 'partial' : 'complete';
}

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

/** The exact text writeScoresJson writes for `scores`. SetScoresFile.scoresHash is the sha256 of these bytes. */
export function scoresJsonText(scores: ScoresFile): string {
  return JSON.stringify(scores, null, 2);
}

/** Atomic private write of scores.json (the same helper as src/store.ts writeFileAtomic, without its node:sqlite import). */
export function writeScoresJson(path: string, scores: ScoresFile): void {
  writePrivateAtomic(path, scoresJsonText(scores));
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
