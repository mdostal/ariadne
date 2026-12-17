import "server-only";
// The ViewportSwitcher's data (ui-viewport-switcher): the crawl set's viewport rows from set.json
// (loadSetViewports) and, per other member, its same-route states (sameRoute, C11). The read library
// owns the same-route rule (src/measure/same-route.ts); nothing here restates it. A member's graph is
// read only when it has several matches, for the chooser's titles, dialogs and tabs. The compare view
// (ui-viewport-compare) uses the same data for its columns.
import type { SwitcherEntry, SwitcherMatch } from "@/app/components/ViewportSwitcher";
import { text } from "@/lib/format";
import { isSetId, loadGraph, loadSetViewports, NotFoundError, sameRoute } from "@/lib/read";

export type SwitcherData =
  /** No switcher: the snapshot is outside a crawl set, or its set (or its membership) is gone. */
  | { kind: "none" }
  /** "Could not work out same-route states" (a damaged set.json or member graph); the page still renders. */
  | { kind: "error" }
  /** `set`: the crawl set's identity from set.json, for the compare view's title and breadcrumb. */
  | { kind: "ok"; current: string; entries: SwitcherEntry[]; set: { id: string; target: string; role: string } };

const texts = (v: unknown): string[] => (Array.isArray(v) ? v.map(text).filter((t) => t !== "") : []);

/** The chooser's labels for `ids` in member `snapshotId`; ids only when its graph cannot be read. */
function described(snapshotId: string, ids: string[]): SwitcherMatch[] {
  let states: unknown[] = [];
  try {
    const g = loadGraph(snapshotId);
    states = Array.isArray(g.states) ? g.states : [];
  } catch {
    // The labels fall back to the state ids below.
  }
  const byId = new Map<string, Record<string, unknown>>();
  for (const s of states) {
    if (typeof s === "object" && s !== null && typeof (s as { id?: unknown }).id === "string") byId.set((s as { id: string }).id, s as Record<string, unknown>);
  }
  return ids.map((id) => {
    const s = byId.get(id);
    return { id, title: text(s?.title), dialogs: texts(s?.dialogs), selectedTabs: texts(s?.selectedTabs) };
  });
}

/** The switcher for state `stateId` of snapshot `snapshotId`, whose graph names crawl set `crawlSet`. */
export function loadSwitcher(crawlSet: unknown, snapshotId: string, stateId: string): SwitcherData {
  if (!isSetId(crawlSet)) return { kind: "none" };
  try {
    const set = loadSetViewports(crawlSet);
    const same = sameRoute(crawlSet, snapshotId, stateId);
    const entries: SwitcherEntry[] = set.viewports.map((v) => {
      const base = { viewportName: v.name, viewportClass: v.class, width: v.width, height: v.height, snapshotId: v.snapshotId };
      if (v.snapshotId === null || v.snapshotId === snapshotId) return { ...base, matches: [] };
      if (!Object.hasOwn(same, v.snapshotId)) return { ...base, matches: null };
      const ids = same[v.snapshotId];
      const matches = ids.length > 1 ? described(v.snapshotId, ids) : ids.map((id) => ({ id, title: "", dialogs: [], selectedTabs: [] }));
      return { ...base, matches };
    });
    return { kind: "ok", current: snapshotId, entries, set: { id: set.id, target: set.target, role: set.role } };
  } catch (e) {
    return e instanceof NotFoundError ? { kind: "none" } : { kind: "error" };
  }
}
