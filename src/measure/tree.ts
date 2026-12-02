// Contract C3, the read-time metric tree: raw leaf values (scores.json, C2) plus a selected curves
// version become leaf, family and complexity scores. Roll-up rules: decision D2, recorded in D7;
// format: docs/measure.md "Metric tree".
//
// Pure: no fs, no clock, no randomness, no module state. The same (raw, curves) always gives the same
// result, so Epic 2's re-grade diff can call scoreSnapshot() under two curves versions and compare.
// Runtime imports are curves.ts (maths) and leaves/registry.ts (data) only; everything from
// scores.ts is a type. This module is reachable from src/read, so it never reaches node:sqlite.
import type { ViewportClass } from '../model.ts';
import { complexityScore, type Anchor, type AnchorKey, type CurvesFile, type CurvesSelection } from './curves.ts';
import { REGISTRY } from './leaves/registry.ts';
import type {
  Coverage, FamilyId, FlowId, LeafDef, LeafId, LeafLevel, LeafRegistry, LeafScope, LeafValue, QualifiedLeafId, ScoresFile,
} from './scores.ts';

// ---------- C3 types ----------

export type TreeVersion = 'basic-average@1';
export type FamilyReason = 'uncalibrated' | 'failed-leaf' | 'no-applicable-leaves';

export interface ScoredInput {             // one subject's raw leaves, as read from scores.json
  level: LeafLevel; subjectId: string;     // state id | flow id | 'app'
  viewportClass: ViewportClass; scope: LeafScope;          // 'whole' for flow and app subjects
  leaves: { id: QualifiedLeafId; scope: LeafScope; value: LeafValue }[];  // fold/page + the state's whole leaves
}
export interface ScoredLeaf {
  id: QualifiedLeafId; scope: LeafScope; raw: LeafValue; score: number | null;
  calibration: 'calibrated' | 'uncalibrated' | 'n/a'; anchor: Anchor | null;
}
export interface ScoredFamily {
  family: FamilyId; score: number | null; label: 'basic-average';
  reason: null | FamilyReason;
  leaves: ScoredLeaf[]; excludedLeaves: QualifiedLeafId[];  // applicable but uncalibrated
}
export interface ScoredSubject {           // one state x scope, one flow, or the app
  complexity: number | null; label: 'basic-average';
  families: ScoredFamily[];
  included: FamilyId[]; excluded: { family: FamilyId; reason: string }[];
  curves: string | null; treeVersion: TreeVersion;
}
export interface ScoredSnapshot {          // what loadScores returns; Epic 2's re-grade diff compares two of these
  snapshotId: string; viewportClass: ViewportClass;
  curves: string | null; selection: CurvesSelection; treeVersion: TreeVersion;
  states: Record<string, { route: string; title: string; coverage: Coverage;
                           fold: ScoredSubject; page: ScoredSubject }>;
  flows: Record<FlowId, ScoredSubject>;
  app: ScoredSubject;
  raw: ScoresFile;                         // unchanged raw values, for drill-down
}

const TREE: TreeVersion = 'basic-average@1';
const LABEL = 'basic-average' as const;

/** Display order of the families (the FamilyId declaration order). A family not listed sorts last. */
export const FAMILY_ORDER: readonly FamilyId[] = [
  'items', 'groupings', 'levels', 'connectivity', 'path', 'accessibility', 'consistency', 'visual',
];

// ---------- helpers ----------

type Defs = Map<string, LeafDef>;
const defKey = (id: string, level: string): string => `${id}@${level}`;
const defsOf = (registry: LeafRegistry): Defs => new Map(registry.leaves.map((d) => [defKey(d.id, d.level), d]));

/** 'items.controls@state' -> ['items.controls', 'state']. */
function splitQualified(id: QualifiedLeafId): [LeafId, LeafLevel] {
  const at = id.lastIndexOf('@');
  return [id.slice(0, at) as LeafId, id.slice(at + 1) as LeafLevel];
}

const familyOf = (leafId: LeafId): FamilyId => leafId.slice(0, leafId.indexOf('.')) as FamilyId;
const mean = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;
const orderOf = (f: FamilyId): number => {
  const i = FAMILY_ORDER.indexOf(f);
  return i === -1 ? FAMILY_ORDER.length : i;
};

/** A leaf that counts as failed: status 'failed', or 'ok' without a usable number (a malformed file). */
const isFailed = (v: LeafValue): boolean =>
  v.status === 'failed' || (v.status === 'ok' && (typeof v.value !== 'number' || Number.isNaN(v.value)));

function scoreLeaf(
  leaf: ScoredInput['leaves'][number], viewportClass: ViewportClass, curves: CurvesFile | null, def: LeafDef | undefined,
): ScoredLeaf {
  const key = `${leaf.id}|${viewportClass}|${leaf.scope}` as AnchorKey;
  const anchor = curves?.anchors[key] ?? null;
  const base = { id: leaf.id, scope: leaf.scope, raw: leaf.value, anchor };
  if (leaf.value.status === 'n/a') return { ...base, score: null, calibration: 'n/a' };
  const calibration = anchor ? 'calibrated' : 'uncalibrated';
  const score = anchor && !isFailed(leaf.value) ? complexityScore(anchor, leaf.value.value as number, def) : null;
  return { ...base, score, calibration };
}

function scoreWith(input: ScoredInput, curves: CurvesFile | null, defs: Defs): ScoredSubject {
  // Group by family, keeping each family's leaves in input order.
  const groups = new Map<FamilyId, { leaf: ScoredLeaf; informational: boolean }[]>();
  for (const l of input.leaves) {
    const [leafId, level] = splitQualified(l.id);
    const def = defs.get(defKey(leafId, level));
    const family = def?.family ?? familyOf(leafId);
    if (!groups.has(family)) groups.set(family, []);
    groups.get(family)!.push({ leaf: scoreLeaf(l, input.viewportClass, curves, def), informational: def?.informational ?? false });
  }

  const families: ScoredFamily[] = [...groups.entries()]
    .sort(([a], [b]) => orderOf(a) - orderOf(b))
    .map(([family, entries]) => {
      // Informational leaves are listed, never averaged, and never null their family.
      const counted = entries.filter((e) => !e.informational).map((e) => e.leaf);
      const applicable = counted.filter((l) => l.calibration !== 'n/a');
      const excludedLeaves = [...new Set(applicable.filter((l) => l.calibration === 'uncalibrated').map((l) => l.id))];
      const scores = applicable.filter((l) => l.calibration === 'calibrated' && l.score !== null).map((l) => l.score as number);
      // Precedence (story design decision): failed-leaf > no-applicable-leaves > uncalibrated.
      const reason: FamilyReason | null = applicable.some((l) => isFailed(l.raw)) ? 'failed-leaf'
        : applicable.length === 0 ? 'no-applicable-leaves'
          : scores.length === 0 ? 'uncalibrated'
            : null;
      return {
        family, score: reason === null ? mean(scores) : null, label: LABEL, reason,
        leaves: entries.map((e) => e.leaf), excludedLeaves,
      };
    });

  const scored = families.filter((f) => f.score !== null);
  return {
    complexity: scored.length > 0 ? mean(scored.map((f) => f.score as number)) : null,
    label: LABEL,
    families,
    included: scored.map((f) => f.family),
    excluded: families.filter((f) => f.score === null).map((f) => ({ family: f.family, reason: f.reason as string })),
    curves: curves?.name ?? null,
    treeVersion: TREE,
  };
}

// ---------- C3 functions ----------

/**
 * Scores one subject (a state at one scope, a flow, or the app) under `curves` (null: no curves, so
 * every leaf is uncalibrated). Decision D2:
 * - a leaf is 'n/a' (status n/a), 'calibrated' (its AnchorKey `${id}|${viewportClass}|${scope}` is in
 *   `curves`) or 'uncalibrated'; only an ok calibrated leaf has a score;
 * - a family's score is the unweighted mean of its applicable, non-informational, calibrated leaves;
 *   an uncalibrated leaf is excluded (excludedLeaves) and does not null the family;
 * - a family is null when a non-informational leaf failed ('failed-leaf', anchored or not), when it
 *   has no applicable leaf ('no-applicable-leaves'), or when no leaf is calibrated ('uncalibrated');
 * - complexity is the unweighted mean of the families that score; the rest are in `excluded`.
 * `registry` says which leaves are informational and supplies LeafDef.bounds; tests pass their own.
 */
export function scoreSubject(input: ScoredInput, curves: CurvesFile | null, registry: LeafRegistry = REGISTRY): ScoredSubject {
  return scoreWith(input, curves, defsOf(registry));
}

/** The "k of n families" figures of a subject: k families score, n families have a leaf here. */
export function familiesCounted(s: Pick<ScoredSubject, 'included' | 'excluded'>): { k: number; n: number } {
  return { k: s.included.length, n: s.included.length + s.excluded.length };
}

/**
 * The "k of n leaves" figures of a scored family, by the roll-up rule above: n leaves are applicable
 * and not informational, and k of them are calibrated with a score (the leaves averaged into the
 * family score). The rest of n are `excludedLeaves` (uncalibrated) or failed. Pure (ui-states-table).
 */
export function leavesCounted(f: Pick<ScoredFamily, 'leaves'>, registry: LeafRegistry = REGISTRY): { k: number; n: number } {
  const defs = defsOf(registry);
  const applicable = f.leaves.filter((l) => {
    const [leafId, level] = splitQualified(l.id);
    return !(defs.get(defKey(leafId, level))?.informational ?? false) && l.calibration !== 'n/a';
  });
  return { k: applicable.filter((l) => l.calibration === 'calibrated' && l.score !== null).length, n: applicable.length };
}

const SCOPE_ORDER: readonly LeafScope[] = ['fold', 'page', 'whole'];

/**
 * Scores every subject of `raw` under `curves`. A state has a fold and a page subject; its whole
 * leaves join both (decision D5), looked up at scope 'whole'. Flows and the app are one subject each,
 * at scope 'whole'. `sel` is only recorded: the caller resolved it to `curves`.
 */
export function scoreSnapshot(
  raw: ScoresFile, curves: CurvesFile | null, sel: CurvesSelection, registry: LeafRegistry = REGISTRY,
): ScoredSnapshot {
  const defs = defsOf(registry);
  const viewportClass = raw.viewportClass;
  const subject = (level: LeafLevel, subjectId: string, scope: LeafScope, leaves: ScoredInput['leaves']): ScoredSubject =>
    scoreWith({ level, subjectId, viewportClass, scope, leaves }, curves, defs);
  const whole = (level: LeafLevel, leaves: Record<string, LeafValue>): ScoredInput['leaves'] =>
    Object.entries(leaves).map(([id, value]) => ({ id: `${id}@${level}` as QualifiedLeafId, scope: 'whole' as const, value }));

  const states: ScoredSnapshot['states'] = {};
  for (const [stateId, s] of Object.entries(raw.states)) {
    const fold: ScoredInput['leaves'] = [];
    const page: ScoredInput['leaves'] = [];
    for (const [leafId, byScope] of Object.entries(s.leaves)) {
      const id = `${leafId}@state` as QualifiedLeafId;
      for (const scope of SCOPE_ORDER) {
        const value = byScope?.[scope];
        if (!value) continue;
        if (scope !== 'page') fold.push({ id, scope, value });
        if (scope !== 'fold') page.push({ id, scope, value });
      }
    }
    states[stateId] = {
      route: s.route, title: s.title, coverage: s.coverage,
      fold: subject('state', stateId, 'fold', fold),
      page: subject('state', stateId, 'page', page),
    };
  }
  const flows: ScoredSnapshot['flows'] = {};
  for (const [flowId, f] of Object.entries(raw.flows)) flows[flowId] = subject('flow', flowId, 'whole', whole('flow', f.leaves));

  return {
    snapshotId: raw.snapshotId,
    viewportClass,
    curves: curves?.name ?? null,
    selection: sel,
    treeVersion: TREE,
    states,
    flows,
    app: subject('app', 'app', 'whole', whole('app', raw.app.leaves)),
    raw,
  };
}
