// Groupings family leaves: how a state's controls are organised into regions and groups. Raw counts
// and ratios only; scoring happens at read time (src/measure/tree.ts). Catalogue: docs/measure.md "Groupings".
//
// In-scope sets are the Items ones (inScope): page = controls whose visibility is not 'hidden'; fold =
// the page set filtered by the pinned fold rule. A landmark is in the fold by the same box test.
// Landmark and group leaves need the structure facts (State.landmarks === null only before them);
// the geometric cluster leaves read boxes only, so they keep values on older snapshots.
import type { Box, Control, State } from '../../model.ts';
import { inFold } from './fold.ts';
import { inScope, requireStructureFacts } from './items.ts';
import { leafDef, type StateLeafContext, type StateLeafImpl } from './registry.ts';

/**
 * Two control boxes belong to the same geometric cluster when the gap between them is at most this
 * many CSS px. An algorithm constant, not target config: changing it changes extracted values and
 * bumps MEASURE_VERSION.
 */
export const CLUSTER_GAP_PX = 24;

/**
 * The gap between two boxes: max(dx, dy), where dx is the horizontal space between them (0 when
 * their x ranges overlap) and dy the vertical one. Overlapping boxes have gap 0.
 */
export function boxGap(a: Box, b: Box): number {
  const dx = Math.max(0, b.x - (a.x + a.width), a.x - (b.x + b.width));
  const dy = Math.max(0, b.y - (a.y + a.height), a.y - (b.y + b.height));
  return Math.max(dx, dy);
}

/** Sort key for a canonical box order: y, then x, then width, then height. */
function byPosition(a: Box, b: Box): number {
  return a.y - b.y || a.x - b.x || a.width - b.width || a.height - b.height;
}

/**
 * Single-linkage clustering: two boxes link when boxGap <= CLUSTER_GAP_PX, and the clusters are the
 * connected components (union-find; O(n^2) pairs at worst, but the y-sorted scan stops at the first
 * box too far below, so it is near-linear for boxes spread down a page). The result is canonical, so it never depends on
 * the input order: boxes inside a cluster in position order (y, x, width, height), clusters ordered
 * by their first box. Pure: the input is not modified.
 */
export function clusterBoxes(boxes: readonly Box[]): Box[][] {
  const sorted = [...boxes].sort(byPosition);
  const parent = sorted.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  for (let i = 0; i < sorted.length; i++) {
    const bottom = sorted[i].y + sorted[i].height;
    for (let j = i + 1; j < sorted.length; j++) {
      // Sorted by y: once a box starts more than the gap below this box's bottom, every later box
      // does too (its dy, hence its gap, is larger), so nothing further can link.
      if (sorted[j].y - bottom > CLUSTER_GAP_PX) break;
      if (boxGap(sorted[i], sorted[j]) > CLUSTER_GAP_PX) continue;
      const a = find(i), b = find(j);
      // The smaller root wins, so the root of a component is its first box in position order.
      if (a !== b) parent[Math.max(a, b)] = Math.min(a, b);
    }
  }
  const byRoot = new Map<number, Box[]>();
  sorted.forEach((box, i) => {
    const r = find(i);
    const c = byRoot.get(r);
    if (c) c.push(box);
    else byRoot.set(r, [box]);
  });
  // Map insertion order is the order of each component's first (lowest-index) box.
  return [...byRoot.values()];
}

/** The geometric clusters of a state's in-scope control boxes, per scope. */
export interface ScopeClusters { page: Box[][]; fold: Box[][] }

// One clustering per state and viewport, shared by groupings.clusters and groupings.maxGroupSize.
// Keyed weakly by the state; an entry is reused only for the same controls array (and length) and
// viewport, so a state rebuilt or re-measured under another viewport is clustered afresh.
const clusterCache = new WeakMap<object, { controls: Control[]; n: number; width: number; height: number; result: ScopeClusters }>();

/** The page and fold clusters of `state` (computed once per state and viewport, then reused). */
export function stateClusters(state: Pick<State, 'controls'>, ctx: StateLeafContext): ScopeClusters {
  const { width, height } = ctx.viewport;
  const hit = clusterCache.get(state);
  if (hit && hit.controls === state.controls && hit.n === state.controls.length && hit.width === width && hit.height === height) return hit.result;
  const { page, fold } = inScope(state, ctx);
  const result: ScopeClusters = { page: clusterBoxes(page.map((c) => c.box)), fold: clusterBoxes(fold.map((c) => c.box)) };
  clusterCache.set(state, { controls: state.controls, n: state.controls.length, width, height, result });
  return result;
}

const largest = (clusters: Box[][]): number => clusters.reduce((m, c) => Math.max(m, c.length), 0);

/** Landmark regions: State.landmarks (hidden and zero-size landmarks are never recorded); fold by the box test. */
export const groupingsLandmarks: StateLeafImpl = {
  def: leafDef('groupings.landmarks')!,
  measure(state, { viewport }) {
    const landmarks = requireStructureFacts(state);
    return { page: landmarks.length, fold: landmarks.filter((l) => inFold({ visibility: 'visible', box: l.box }, viewport)).length };
  },
};

/** Distinct geometric clusters of in-scope control boxes. */
export const groupingsClusters: StateLeafImpl = {
  def: leafDef('groupings.clusters')!,
  measure(state, ctx) {
    const { page, fold } = stateClusters(state, ctx);
    return { page: page.length, fold: fold.length };
  },
};

/** Headings per landmark region: headings.length / max(1, landmarks.length). Headings have no boxes: page only. */
export const groupingsHeadingsPerSection: StateLeafImpl = {
  def: leafDef('groupings.headingsPerSection')!,
  measure(state) {
    const landmarks = requireStructureFacts(state);
    return { page: state.headings.length / Math.max(1, landmarks.length) };
  },
};

/** Distinct repeating groups (list, table, grid) holding an in-scope control: distinct non-null groupId. */
export const groupingsListTableGroups: StateLeafImpl = {
  def: leafDef('groupings.listTableGroups')!,
  measure(state, ctx) {
    // A page with no lists has every groupId null legitimately; only State.landmarks tells facts absent.
    requireStructureFacts(state);
    const { page, fold } = inScope(state, ctx);
    const n = (cs: Control[]): number => new Set(cs.map((c) => c.groupId).filter((g) => g !== null)).size;
    return { page: n(page), fold: n(fold) };
  },
};

/** Controls in the largest geometric cluster; 0 with no in-scope control. */
export const groupingsMaxGroupSize: StateLeafImpl = {
  def: leafDef('groupings.maxGroupSize')!,
  measure(state, ctx) {
    const { page, fold } = stateClusters(state, ctx);
    return { page: largest(page), fold: largest(fold) };
  },
};

/** Every Groupings leaf, in registry order. */
export const GROUPINGS_LEAVES: StateLeafImpl[] = [
  groupingsLandmarks, groupingsClusters, groupingsHeadingsPerSection, groupingsListTableGroups, groupingsMaxGroupSize,
];
