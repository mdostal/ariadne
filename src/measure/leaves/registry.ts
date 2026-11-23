// The leaf registry (C2 LeafRegistry): every leaf Measure knows, as data. Implementations live
// next to this file (items.ts, groupings.ts, levels.ts, connectivity.ts, path-cost.ts) and are wired
// up in src/measure/index.ts.
//
// Adding a leaf bumps registryVersion (older scores files then read as 'leaves-added', still
// valid); changing how an existing leaf is extracted bumps MEASURE_VERSION in ../scores.ts instead.
// This module is reachable from src/read, so it holds data and types only.
import type { State, Viewport, ViewportClass } from '../../model.ts';
import type { LeafDef, LeafId, LeafLevel, LeafRegistry, LeafScope } from '../scores.ts';

/** A state-level, non-informational Items leaf. */
const items = (id: LeafId, unit: string, scopes: LeafScope[], since: number, curve: LeafDef['curve'] = 'log-normal'): LeafDef => ({
  id, family: 'items', level: 'state', unit, scopes, curve, informational: false, since,
});
/** A state-level, non-informational Groupings leaf. */
const groupings = (id: LeafId, unit: string, scopes: LeafScope[], since: number, curve: LeafDef['curve'] = 'log-normal'): LeafDef => ({
  id, family: 'groupings', level: 'state', unit, scopes, curve, informational: false, since,
});
/**
 * A structural leaf (Levels, Connectivity; leaves-levels-connectivity, registry 4): scope 'whole'
 * only (Decision D5), measured over the traversable graph, with LeafValue.coverage set. Bounded
 * ratios use the linear-clamped curve with bounds [0, 1].
 */
const structural = (
  id: LeafId, level: LeafLevel, unit: string, curve: LeafDef['curve'], since: number,
  opts: { bounds?: [number, number]; informational?: boolean } = {},
): LeafDef => ({
  id, family: id.slice(0, id.indexOf('.')) as LeafDef['family'], level, unit, scopes: ['whole'], curve,
  ...(opts.bounds ? { bounds: opts.bounds } : {}), informational: opts.informational ?? false, since,
});
/**
 * A Path cost leaf (path-selection-leaves, registry 5): level 'flow', scope 'whole', one value per
 * FlowRecord, read off the flow's resolved FlowPath. Rules: docs/measure.md "Path cost".
 */
const path = (id: LeafId, unit: string, since: number, informational = false): LeafDef => ({
  id, family: 'path', level: 'flow', unit, scopes: ['whole'], curve: 'log-normal', informational, since,
});
const FOLD_PAGE: LeafScope[] = ['fold', 'page'];
const PAGE: LeafScope[] = ['page'];

export const REGISTRY: LeafRegistry = {
  registryVersion: 5,
  leaves: [
    items('items.controls', 'count', FOLD_PAGE, 1),
    // leaves-items (registry 2). Catalogue: docs/measure.md "Items".
    items('items.actions', 'count', FOLD_PAGE, 2),
    items('items.inputs', 'count', FOLD_PAGE, 2),
    items('items.links', 'count', FOLD_PAGE, 2),
    items('items.navigation', 'count', FOLD_PAGE, 2),
    items('items.requiredInputs', 'count', FOLD_PAGE, 2),
    items('items.riskyActions', 'count', FOLD_PAGE, 2),
    items('items.hiddenControls', 'count', PAGE, 2),
    items('items.headings', 'count', PAGE, 2),
    items('items.textLength', 'chars', PAGE, 2),
    items('items.textDensity', 'chars per 10k css px2', PAGE, 2),
    items('items.openDialogs', 'count', FOLD_PAGE, 2, 'linear-clamped'),
    items('items.choiceCostSec', 's', FOLD_PAGE, 2),
    // leaves-groupings (registry 3). Catalogue: docs/measure.md "Groupings".
    groupings('groupings.landmarks', 'count', FOLD_PAGE, 3),
    groupings('groupings.clusters', 'count', FOLD_PAGE, 3),
    groupings('groupings.headingsPerSection', 'ratio', PAGE, 3),
    groupings('groupings.listTableGroups', 'count', FOLD_PAGE, 3),
    groupings('groupings.maxGroupSize', 'count', FOLD_PAGE, 3),
    // leaves-levels-connectivity (registry 4), scope 'whole'. Catalogue: docs/measure.md "Levels"
    // and "Connectivity".
    structural('levels.minSteps', 'state', 'hops', 'log-normal', 4),
    structural('levels.discoveryDepth', 'state', 'hops', 'log-normal', 4, { informational: true }),
    structural('levels.shareAtLevelK', 'app', 'ratio', 'linear-clamped', 4, { bounds: [0, 1] }),
    structural('connectivity.outDegree', 'state', 'count', 'log-normal', 4),
    structural('connectivity.inDegree', 'state', 'count', 'log-normal', 4),
    structural('connectivity.deadEnd', 'state', 'boolean', 'linear-clamped', 4, { bounds: [0, 1] }),
    structural('connectivity.betweenness', 'state', 'ratio', 'linear-clamped', 4, { bounds: [0, 1] }),
    structural('connectivity.compactness', 'app', 'ratio', 'linear-clamped', 4, { bounds: [0, 1] }),
    structural('connectivity.stratum', 'app', 'ratio', 'linear-clamped', 4, { bounds: [0, 1] }),
    // path-selection-leaves (registry 5), level 'flow', scope 'whole'. Catalogue: docs/measure.md "Path cost".
    path('path.steps', 'steps', 5),
    path('path.clicks', 'clicks', 5),
    path('path.typing', 'chars', 5),
    path('path.selects', 'selects', 5),
    path('path.scrolls', 'scrolls', 5),
    path('path.screens', 'screens', 5),
    path('path.branches', 'alternatives', 5),
    path('path.seconds', 's-relative', 5),
    path('path.fewestHops', 'steps', 5, true),
  ],
};

/** The registry entry for `id` at `level` (state level by default), or undefined. */
export function leafDef(id: LeafId, level: LeafLevel = 'state'): LeafDef | undefined {
  return REGISTRY.leaves.find((l) => l.id === id && l.level === level);
}

/** Whether `def` is a structural leaf (Levels or Connectivity): measured over the graph, not per state. */
export function isStructural(def: Pick<LeafDef, 'family'>): boolean {
  return def.family === 'levels' || def.family === 'connectivity';
}

/** The registry entries of one level, in registry order. */
export function leavesAt(level: LeafLevel): LeafDef[] {
  return REGISTRY.leaves.filter((l) => l.level === level);
}

/** What a state leaf sees besides the state: the snapshot's viewport. */
export interface StateLeafContext {
  viewport: Viewport & { class: ViewportClass };
}

/**
 * A state-level leaf implementation. `measure` returns the raw value for each of `def.scopes`
 * (null: not applicable to this state); a throw marks every scope of the leaf 'failed' for that
 * state, and the run continues.
 */
export interface StateLeafImpl {
  def: LeafDef;
  measure(state: State, ctx: StateLeafContext): Partial<Record<LeafScope, number | null>>;
}
