// The App graph's colour and filter view state (ui-graph-color-filter, G1 brief view 18a): the URL
// parameters and their allowlists, the route-prefix options, and which nodes a filter keeps. Pure: no
// reads, no React, no server-only code, so the server page and the client graph share it, and
// test/ui-graph-color-filter.test.ts checks it directly.
//
// Nothing here computes a score or a quantile. The band filter compares the within-set quantile the read
// library gave (leafQuantiles, src/read/scores.ts) with a fixed threshold, as ui/lib/scale.ts bins it.

export type GraphCoverage = "complete" | "partial" | "unexplored";
export type CoverageFilter = "all" | GraphCoverage;
/** Leaf quantile band: every state, the top 25 % (quantile >= 0.75) or the top 10 % (>= 0.9). */
export type Band = "all" | "25" | "10";
export type GraphScope = "fold" | "page";

export const COVERAGE_FILTERS: readonly CoverageFilter[] = ["all", "complete", "partial", "unexplored"];
export const BANDS: readonly Band[] = ["all", "25", "10"];
export const BAND_LABEL: Record<Band, string> = { all: "all", "25": "top 25 %", "10": "top 10 %" };
/** The lowest within-set quantile inside each band. */
export const BAND_MIN: Record<Exclude<Band, "all">, number> = { "25": 0.75, "10": 0.9 };

/** The fixed words when the filters keep no state (G1 brief view 18a). */
export const NO_MATCH_TEXT = "No states match these filters.";

export interface GraphFilters {
  cov: CoverageFilter;
  /** "" for every route, else one of routePrefixes(). */
  prefix: string;
  band: Band;
}

export const NO_FILTERS: GraphFilters = { cov: "all", prefix: "", band: "all" };

/** The graph view's URL state: colour, scope, curves (already checked by curvesParam) and the filters. */
export interface GraphView extends GraphFilters {
  /** "" (no colour), a state-level leaf id, "family:<id>" or "complexity" (checked by the server page). */
  color: string;
  scope: GraphScope;
  curves: string;
  /** Pass 3: the Nodes choice (`?nodes=states|routes`), kept in the URL once chosen; absent means the width's default. */
  nodes?: "states" | "routes" | null;
}

export const asNodes = (v: unknown): "states" | "routes" | null => (v === "routes" ? "routes" : v === "states" ? "states" : null);

export const asCoverageFilter = (v: unknown): CoverageFilter => (COVERAGE_FILTERS.includes(v as CoverageFilter) ? (v as CoverageFilter) : "all");
export const asBand = (v: unknown): Band => (BANDS.includes(v as Band) ? (v as Band) : "all");
export const asScope = (v: unknown): GraphScope => (v === "page" ? "page" : "fold");

/** `v` when it is one of `prefixes`, else "" (every route). An unknown value is dropped, never echoed. */
export const asPrefix = (v: unknown, prefixes: readonly string[]): string => (typeof v === "string" && prefixes.includes(v) ? v : "");

/**
 * The route-prefix options of a graph: every leading path of every route ("/a/b" gives "/a" and "/a/b"),
 * sorted by code unit. A route that does not start with "/" is its own only prefix; "/" and "" are left
 * out (they would match every state, which "all routes" already does).
 */
export function routePrefixes(routes: readonly string[]): string[] {
  const out = new Set<string>();
  for (const r of routes) {
    if (typeof r !== "string" || r === "" || r === "/") continue;
    if (!r.startsWith("/")) {
      out.add(r);
      continue;
    }
    const segs = r.split("/").slice(1);
    let p = "";
    for (const s of segs) {
      p += `/${s}`;
      if (p !== "/") out.add(p);
    }
  }
  return [...out].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** Whether `route` is `prefix` or lies under it ("/a" keeps "/a" and "/a/b", not "/ab"). "" keeps every route. */
export function routeMatches(route: string, prefix: string): boolean {
  if (prefix === "") return true;
  return route === prefix || route.startsWith(prefix.endsWith("/") ? prefix : `${prefix}/`);
}

/** Whether a within-set quantile is inside `band`; a state with no quantile is inside "all" only. */
export function inBand(quantile: number | null | undefined, band: Band): boolean {
  if (band === "all") return true;
  return typeof quantile === "number" && quantile >= BAND_MIN[band];
}

/**
 * The indexes of the nodes every filter keeps. `quantiles` is the coloured leaf's quantile per node
 * (null when it has none), or null when the colour is not a leaf with quantiles: the band then keeps all.
 */
export function keptNodes(
  nodes: readonly { route: string; coverage: GraphCoverage }[], quantiles: readonly (number | null)[] | null, f: GraphFilters,
): number[] {
  const band = quantiles ? f.band : "all";
  const out: number[] = [];
  nodes.forEach((n, i) => {
    if (f.cov !== "all" && n.coverage !== f.cov) return;
    if (!routeMatches(n.route, f.prefix)) return;
    if (!inBand(quantiles?.[i] ?? null, band)) return;
    out.push(i);
  });
  return out;
}

/** Whether any filter narrows the graph. */
export const isFiltered = (f: GraphFilters): boolean => f.cov !== "all" || f.prefix !== "" || f.band !== "all";

/**
 * The query string ("" or "?...") of a graph view, defaults left out: `scope` and `curves` in the order
 * viewQuery (ui/lib/score-words.ts) writes them, then color, cov, prefix and band. Every value must
 * already be checked against its allowlist; URLSearchParams encodes them.
 */
export function graphQuery(v: GraphView, scopeCurves: string): string {
  const q = new URLSearchParams(scopeCurves.startsWith("?") ? scopeCurves.slice(1) : scopeCurves);
  if (v.color) q.set("color", v.color);
  if (v.cov !== "all") q.set("cov", v.cov);
  if (v.prefix) q.set("prefix", v.prefix);
  if (v.band !== "all") q.set("band", v.band);
  if (v.nodes) q.set("nodes", v.nodes);
  const s = q.toString();
  return s ? `?${s}` : "";
}
