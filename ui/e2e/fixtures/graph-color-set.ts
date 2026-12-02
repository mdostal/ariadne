// The App graph colour-by and filter e2e data (ui-graph-color-filter): one synthetic crawl set whose
// desktop member has 15 states, traversable edges and a hand-written scores.json, so every value,
// quantile, bin and filter count the graph shows is known in advance. This module holds the ids, values
// and the hand-computed expectations only (no runtime imports beyond hostile.ts), so the spec can import
// it; make-graph-color-set.ts writes the files. Values are raw leaf values (C2); nothing here is a score.
import { HOSTILE_TEXT, HTML_PAYLOAD, SCRIPT_PAYLOAD } from "./hostile";

export const GC_SET_ID = "graphcolor-signed-out-set-20261123T000000Z";
export const GC_DESKTOP_ID = "graphcolor-signed-out-desktop-20261123T000000Z";

/** A raw value: a number (ok), 'n/a', 'failed', or null (the leaf is absent: "not measured"). */
export type Raw = number | "n/a" | "failed" | null;

export interface GcState {
  id: string;
  route: string;
  title: string;
  coverage: "complete" | "partial" | "unexplored";
  /** Hand-set values by leaf id: [fold, page] ([whole, whole] for a whole-scope leaf). Every other registered leaf gets a generated ok value. */
  values: Record<string, [Raw, Raw]>;
}

const sid = (n: number): string => `c${n.toString(16).padStart(15, "0")}`;
export const HOSTILE_ROUTE = `/xss/${HTML_PAYLOAD}${SCRIPT_PAYLOAD}`;

/** s1..s15 (index 0..14). items.controls is [fold, page]; connectivity.betweenness is whole-scope only. */
export const GC_STATES: GcState[] = [
  { id: sid(1), route: "/", title: "Home", coverage: "complete", values: { "items.controls": [3, 10], "connectivity.betweenness": [0.5, 0.5] } },
  { id: sid(2), route: "/compose", title: "Compose", coverage: "complete", values: { "items.controls": [9, 80], "connectivity.betweenness": [0.25, 0.25] } },
  { id: sid(3), route: "/compose/review", title: "Review", coverage: "complete", values: { "items.controls": [4, 95], "connectivity.betweenness": [0.1, 0.1] } },
  { id: sid(4), route: "/compose", title: "Compose dialog", coverage: "partial", values: { "items.controls": [12, 120] } },
  { id: sid(5), route: "/settings", title: "Settings", coverage: "complete", values: { "items.controls": [7, 30] } },
  { id: sid(6), route: "/settings/profile", title: "Profile", coverage: "unexplored", values: { "items.controls": [2, 18] } },
  { id: sid(7), route: "/settings/billing", title: "Billing", coverage: "complete", values: { "items.controls": [11, 45] } },
  { id: sid(8), route: "/help", title: "Help", coverage: "complete", values: { "items.controls": [5, 22] } },
  { id: sid(9), route: "/help/faq", title: "FAQ", coverage: "complete", values: { "items.controls": [1, 60] } },
  { id: sid(10), route: "/about", title: "About", coverage: "complete", values: { "items.controls": [6, 12] } },
  { id: sid(11), route: "/blog", title: "Blog", coverage: "complete", values: { "items.controls": [10, 70] } },
  { id: sid(12), route: "/blog/post", title: "Post", coverage: "complete", values: { "items.controls": [8, 50] } },
  { id: sid(13), route: "/status", title: "Status", coverage: "complete", values: { "items.controls": ["n/a", "n/a"] } },
  // The hostile state: a failed items.controls (so its Items family reads "failed leaf").
  { id: sid(14), route: HOSTILE_ROUTE, title: HOSTILE_TEXT, coverage: "complete", values: { "items.controls": ["failed", "failed"] } },
  { id: sid(15), route: "/legal", title: "Legal", coverage: "complete", values: { "items.controls": [null, null] } },
];
export const S = GC_STATES.map((s) => s.id);

/** Edges as [from index, to index, note]: performed (null) or 'inferred-from-href'. s1 is the start state. */
export const GC_EDGES: [number, number, string | null][] = [
  [0, 1, null], [0, 4, null], [0, 7, null], [0, 9, null], [0, 10, null], [0, 12, null], [0, 13, null], [0, 14, null],
  [1, 2, null], [1, 3, null], [2, 1, "inferred-from-href"], [2, 0, null],
  [4, 5, null], [4, 6, null], [7, 8, null], [10, 11, null], [8, 0, "inferred-from-href"],
];

// ---------- hand-computed expectations (mid-rank: q = (below + 0.5 * equal) / n over ok values) ----------
//
// items.controls, Whole page: 12 ok values (s13 n/a, s14 failed, s15 absent are not counted), n = 12.
//   sorted: 10 s1, 12 s10, 18 s6, 22 s8, 30 s5, 45 s7, 50 s12, 60 s9, 70 s11, 80 s2, 95 s3, 120 s4
//   rank r -> q = (r - 0.5) / 12 -> quintile bin floor(5q) + 1:
//   s1 .0417 Q1 · s10 .125 Q1 · s6 .2083 Q2 · s8 .2917 Q2 · s5 .375 Q2 · s7 .4583 Q3 · s12 .5417 Q3 ·
//   s9 .625 Q4 · s11 .7083 Q4 · s2 .7917 Q4 · s3 .875 Q5 · s4 .9583 Q5
// items.controls, Above the fold: sorted 1 s9, 2 s6, 3 s1, 4 s3, 5 s8, 6 s10, 7 s5, 8 s12, 9 s2, 10 s11, 11 s7, 12 s4
//   s9 Q1 · s6 Q1 · s1 Q2 · s3 Q2 · s8 Q2 · s10 Q3 · s5 Q3 · s12 Q4 · s2 Q4 · s11 Q4 · s7 Q5 · s4 Q5

/** Quantiles by state index (null: no value), Whole page. */
export const Q_PAGE: (number | null)[] = [0.5, 9.5, 10.5, 11.5, 4.5, 2.5, 5.5, 3.5, 7.5, 1.5, 8.5, 6.5, null, null, null].map((x) => (x === null ? null : x / 12));
/** Quantiles by state index, Above the fold. */
export const Q_FOLD: (number | null)[] = [2.5, 8.5, 3.5, 11.5, 6.5, 1.5, 10.5, 4.5, 0.5, 5.5, 9.5, 7.5, null, null, null].map((x) => (x === null ? null : x / 12));
/** Quintile bins by state index, Whole page (hand-read from the table above). */
export const BIN_PAGE: (number | null)[] = [1, 4, 5, 5, 2, 2, 3, 2, 4, 1, 4, 3, null, null, null];
/** Quintile bins by state index, Above the fold. */
export const BIN_FOLD: (number | null)[] = [2, 4, 2, 5, 3, 1, 5, 2, 1, 3, 4, 4, null, null, null];
/** The words for the three states with no items.controls value. */
export const NO_VALUE_WORDS: Record<number, string> = { 12: "n/a (not counted)", 13: "failed", 14: "not measured" };

/** coverage complete + top 25 % (q >= 0.75) on items.controls, Whole page: s2 (.79) and s3 (.875); s4 (.96) is partial. */
export const TOP25_COMPLETE = [1, 2];
/** top 10 % (q >= 0.9), Whole page: s4 only, which is partial, so with coverage complete nothing matches. */
export const TOP10 = [3];
/** Route prefix "/settings": s5, s6, s7. */
export const SETTINGS = [4, 5, 6];
