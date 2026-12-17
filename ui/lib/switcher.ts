// The ViewportSwitcher's plain values (G1 brief rule (e)): what an entry shows, the helper sentence and
// the state link. Shared by the switcher component (a client module) and the compare view's server page,
// which cannot call a function or read a value exported from a client module. Pure: no reads, no React.

export const HELPER_TEXT = "Same route, not the same state: a route can render differently per viewport.";

/** A state's page, with the view's query ("" or "?scope=...&curves=..."); ids are checked by the caller. */
export function stateHref(snapshotId: string, stateId: string, query = ""): string {
  return `/snapshots/${encodeURIComponent(snapshotId)}/states/${encodeURIComponent(stateId)}${query}`;
}

export type EntryKind = "current" | "not-crawled" | "unreadable" | "no-match" | "match" | "several";

/**
 * The entry's state: the member `current` names, a pending member (no snapshot), a member whose graph
 * could not be read (matches null), or by its number of same-route states: none, one or several.
 */
export function entryKind(entry: { snapshotId: string | null; matches: readonly unknown[] | null }, current: string): EntryKind {
  if (entry.snapshotId === current) return "current";
  if (entry.snapshotId === null) return "not-crawled";
  if (entry.matches === null) return "unreadable";
  return entry.matches.length === 0 ? "no-match" : entry.matches.length === 1 ? "match" : "several";
}
