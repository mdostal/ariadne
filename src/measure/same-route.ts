// The cross-viewport same-route index of scores-set.json (C2 SetScoresFile.sameRoute): which states of
// each crawl-set member show the same screen. One rule, used by measure (measureSet) and by the read
// library's sameRoute() (C11), so the two never drift apart. Format: docs/measure.md.
//
// Pure: type-only imports, no fs, no node:sqlite, no Playwright. Reachable from src/read.
import type { State } from '../model.ts';
import type { SetScoresFile } from './scores.ts';

/**
 * The same-route key of a state: `${route}|${dialogs sorted, comma-joined}|${selectedTabs sorted,
 * comma-joined}`, e.g. '/pricing||Yearly'. Sorting makes it independent of the order the collector
 * listed the dialogs and tabs in. Lists sort by code unit (Array.prototype.sort).
 */
export function sameRouteKey(s: Pick<State, 'route' | 'dialogs' | 'selectedTabs'>): string {
  return `${s.route}|${[...s.dialogs].sort().join(',')}|${[...s.selectedTabs].sort().join(',')}`;
}

export interface SameRouteMember {
  snapshotId: string;
  states: Pick<State, 'id' | 'route' | 'dialogs' | 'selectedTabs'>[];
}

/**
 * key -> snapshotId -> state ids. Every key a member has is listed, even when no other member has it;
 * a member with no state for a key has no entry under it. Keys, snapshot ids and state id lists are
 * in ascending code-unit order, so the same members always give the same bytes.
 */
export function buildSameRoute(members: SameRouteMember[]): SetScoresFile['sameRoute'] {
  const index = new Map<string, Map<string, Set<string>>>();
  for (const m of members) {
    for (const s of m.states) {
      const key = sameRouteKey(s);
      let bySnap = index.get(key);
      if (!bySnap) index.set(key, (bySnap = new Map()));
      let ids = bySnap.get(m.snapshotId);
      if (!ids) bySnap.set(m.snapshotId, (ids = new Set()));
      ids.add(s.id);
    }
  }
  const out: SetScoresFile['sameRoute'] = {};
  for (const key of [...index.keys()].sort()) {
    const bySnap = index.get(key)!;
    const entry: Record<string, string[]> = {};
    for (const snap of [...bySnap.keys()].sort()) entry[snap] = [...bySnap.get(snap)!].sort();
    out[key] = entry;
  }
  return out;
}
