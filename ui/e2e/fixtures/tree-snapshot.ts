// The Metric tree panel's e2e data (ui-metric-tree-panel): one synthetic desktop snapshot, in no crawl
// set, with a hand-written scores.json, so every leaf status the panel shows (ok, n/a, failed,
// informational, whole with coverage) is known in advance. This module holds ids and raw values only
// (no runtime imports beyond hostile.ts), so the spec can import it; make-tree-snapshot.ts writes the
// files. Values are raw leaf values (C2); nothing here is a score.
import { HOSTILE_TEXT, HTML_PAYLOAD, SCRIPT_PAYLOAD } from "./hostile";

export const TREE_SNAPSHOT_ID = "tree-signed-out-desktop-20261122T000000Z";
export const TREE_CLEAN_ID = "f000000000000001";
export const TREE_FAILED_ID = "f000000000000002";
export const TREE_HOSTILE_ID = "f000000000000003";

/** The raw error text scores.json holds for the failed leaf; the UI must never show it. */
export const RAW_ERROR = "fixture: RAW-ERROR-TEXT groupings.clusters threw";

/** A raw value: a number (ok), 'n/a' or 'failed'. */
export type TreeRaw = number | "n/a" | "failed";
export type TreeCoverage = "complete" | "partial" | "unexplored";

export interface TreeState {
  id: string;
  route: string;
  title: string;
  /** Hand-set values for fold/page leaves: [fold, page]. Every other fold/page leaf: ok 2 (fold) and 3 (page). */
  values: Record<string, [TreeRaw, TreeRaw]>;
  /** Hand-set values for whole-scope leaves, with coverage. Every other whole leaf: ok 1, complete. */
  whole: Record<string, [TreeRaw, TreeCoverage]>;
  /** Leaves not in the registry (ids from the file), each ok 1 at fold and page. */
  extra: string[];
}

const CLEAN_VALUES: TreeState["values"] = {
  "items.controls": [22, 40], "items.actions": [9, 15], "items.inputs": [5, 6], "items.openDialogs": ["n/a", "n/a"],
  "items.textDensity": [12.346, 12.346], "groupings.landmarks": [3, 4],
};
const CLEAN_WHOLE: TreeState["whole"] = {
  "levels.minSteps": [2, "partial"], "levels.discoveryDepth": [2, "complete"],
  "connectivity.outDegree": [4, "complete"], "connectivity.deadEnd": [0, "complete"], "connectivity.betweenness": [0.25, "partial"],
};

export const TREE_STATES: TreeState[] = [
  { id: TREE_CLEAN_ID, route: "/tree", title: "Tree", values: CLEAN_VALUES, whole: CLEAN_WHOLE, extra: [] },
  {
    id: TREE_FAILED_ID, route: "/tree/failed", title: "Tree failed",
    values: { ...CLEAN_VALUES, "groupings.clusters": ["failed", "failed"] }, whole: CLEAN_WHOLE, extra: [],
  },
  {
    id: TREE_HOSTILE_ID, route: `/xss/${HTML_PAYLOAD}${SCRIPT_PAYLOAD}`, title: HOSTILE_TEXT,
    values: CLEAN_VALUES, whole: CLEAN_WHOLE, extra: [`items.${HTML_PAYLOAD}`, `items.${SCRIPT_PAYLOAD}`],
  },
];
