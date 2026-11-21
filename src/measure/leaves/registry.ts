// The leaf registry (C2 LeafRegistry): every leaf Measure knows, as data. Implementations live
// next to this file (items.ts, ...) and are wired up in src/measure/index.ts.
//
// Adding a leaf bumps registryVersion (older scores files then read as 'leaves-added', still
// valid); changing how an existing leaf is extracted bumps MEASURE_VERSION in ../scores.ts instead.
// This module is reachable from src/read, so it holds data and types only.
import type { State, Viewport, ViewportClass } from '../../model.ts';
import type { LeafDef, LeafId, LeafLevel, LeafRegistry, LeafScope } from '../scores.ts';

export const REGISTRY: LeafRegistry = {
  registryVersion: 1,
  leaves: [
    {
      id: 'items.controls', family: 'items', level: 'state', unit: 'count', scopes: ['fold', 'page'],
      curve: 'log-normal', informational: false, since: 1,
    },
  ],
};

/** The registry entry for `id` at `level` (state level by default), or undefined. */
export function leafDef(id: LeafId, level: LeafLevel = 'state'): LeafDef | undefined {
  return REGISTRY.leaves.find((l) => l.id === id && l.level === level);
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

