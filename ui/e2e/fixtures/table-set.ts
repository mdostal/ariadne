// The States table's e2e data (ui-states-table): one synthetic crawl set with hand-written scores.json
// files, so every value, quantile and no-value case the table shows is known in advance. This module
// holds the ids and values only (no runtime imports beyond hostile.ts), so the spec can import it;
// make-table-set.ts writes the files. Values are raw leaf values (C2); nothing here is a score.
import { HOSTILE_TEXT, HTML_PAYLOAD, SCRIPT_PAYLOAD } from "./hostile";

export const TABLE_SET_ID = "table-signed-out-set-20261121T000000Z";
export const TABLE_DESKTOP_ID = "table-signed-out-desktop-20261121T000000Z";
export const TABLE_MOBILE_ID = "table-signed-out-mobile-20261121T000000Z";

/** A raw value: a number (ok), 'n/a', 'failed', or null (the leaf is absent: "not measured"). */
export type Raw = number | "n/a" | "failed" | null;

export interface TableState {
  id: string;
  route: string;
  title: string;
  coverage: "complete" | "partial" | "unexplored";
  /** Hand-set values by leaf id: [fold, page]. Every other registered leaf gets a generated ok value. */
  values: Record<string, [Raw, Raw]>;
}

/** Desktop: 3 states; items.controls page values 4, 9 and 9 (AC2: quantiles 1/6, 2/3, 2/3). */
export const DESKTOP_STATES: TableState[] = [
  {
    id: "d000000000000001", route: "/a", title: "Alpha", coverage: "complete",
    values: {
      "items.controls": [3, 4], "items.actions": [1, 2], "items.inputs": [0, 0], "items.links": [1, 2],
      "groupings.landmarks": [1, 1], "groupings.clusters": [1, 1],
    },
  },
  {
    id: "d000000000000002", route: "/b", title: "Beta", coverage: "partial",
    values: {
      "items.controls": [5, 9], "items.actions": [3, 6], "items.inputs": [1, 1], "items.links": [2, 3],
      "groupings.landmarks": [2, 3], "groupings.clusters": [1, 2],
    },
  },
  {
    id: "d000000000000003", route: "/b", title: "Beta dialog", coverage: "unexplored",
    values: {
      "items.controls": [8, 9], "items.actions": [5, 10], "items.inputs": [2, 3], "items.links": ["n/a", "n/a"],
      "groupings.landmarks": [4, 5], "groupings.clusters": [3, 4], "groupings.maxGroupSize": [null, null],
    },
  },
];

/** Mobile: 5 states; items.links has an ok, ok, n/a, failed and absent value; one state is hostile. */
export const MOBILE_STATES: TableState[] = [
  { id: "e000000000000001", route: "/a", title: "Alpha mobile", coverage: "complete", values: { "items.controls": [1, 1], "items.links": [3, 7] } },
  { id: "e000000000000002", route: "/b", title: "Beta mobile", coverage: "complete", values: { "items.controls": [1, 2], "items.links": [1, 2] } },
  {
    id: "e000000000000003", route: `/xss/${HTML_PAYLOAD}${SCRIPT_PAYLOAD}`, title: HOSTILE_TEXT, coverage: "complete",
    values: { "items.controls": [10, 30], "items.links": ["n/a", "n/a"] },
  },
  { id: "e000000000000004", route: "/c", title: "Gamma", coverage: "complete", values: { "items.controls": [12, 40], "items.links": ["failed", "failed"] } },
  { id: "e000000000000005", route: "/d", title: "Delta", coverage: "complete", values: { "items.controls": [20, 50], "items.links": [null, null] } },
];
