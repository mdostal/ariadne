// The Features view's plain values (ui-features-view, G1 brief item 9): URL parameter checks, the member
// choice and how walkthroughs are placed on the page. Pure: no reads, no React, no scoring. The server page
// (ui/app/sets/[setId]/features/page.tsx) calls these; the client table (FeaturesTable) only re-orders rows.

export type SortCol = "states" | "ratio";
export type SortDir = "asc" | "desc";
export interface FeatureSort {
  col: SortCol;
  dir: SortDir;
}

/** The order the view opens in: most states first (the wireframe's "States v"). */
export const DEFAULT_SORT: FeatureSort = { col: "states", dir: "desc" };

const SORT_RE = /^(states|ratio):(asc|desc)$/;

/** ?sort= as `<col>:<dir>`; anything else (missing, repeated, malformed) is the default. Never echoed. */
export function parseSort(v: unknown): FeatureSort {
  if (typeof v !== "string") return DEFAULT_SORT;
  const m = v.match(SORT_RE);
  return m ? { col: m[1] as SortCol, dir: m[2] as SortDir } : DEFAULT_SORT;
}

/**
 * Which member the page shows. `requested` is ?member=; members are the set's viewports from listCrawlSets()
 * in manifest order. No ?member= picks the first crawled member (the first viewport when none is crawled).
 * A value that names no member, or is not a single string, is 'unknown'; the page never echoes it.
 */
export function pickMember<M extends { name: string; snapshotId: string | null }>(
  members: readonly M[],
  requested: unknown,
): { kind: "member"; member: M } | { kind: "unknown" } | { kind: "none" } {
  if (requested === undefined) {
    const m = members.find((x) => x.snapshotId !== null) ?? members[0];
    return m ? { kind: "member", member: m } : { kind: "none" };
  }
  if (typeof requested !== "string") return { kind: "unknown" };
  const m = members.find((x) => x.name === requested);
  return m ? { kind: "member", member: m } : { kind: "unknown" };
}

/**
 * Places each walkthrough of walkthroughs.json exactly once: on the feature whose id equals its featureId,
 * otherwise (featureId null, an id no feature has, or no feature inventory at all) in `untied`. An entry
 * that is not an object cannot be shown; it is counted in `malformed` so the page can say so. Order within
 * each place is the file's order; `index` is the entry's position in the file (malformed ones included).
 */
export function placeWalkthroughs<W extends { featureId?: unknown }>(
  entries: readonly unknown[],
  featureIds: ReadonlySet<string>,
): { byFeature: Map<string, { w: W; index: number }[]>; untied: { w: W; index: number }[]; malformed: number } {
  const byFeature = new Map<string, { w: W; index: number }[]>();
  const untied: { w: W; index: number }[] = [];
  let malformed = 0;
  entries.forEach((e, index) => {
    if (typeof e !== "object" || e === null || Array.isArray(e)) {
      malformed += 1;
      return;
    }
    const w = e as W;
    const id = typeof w.featureId === "string" && featureIds.has(w.featureId) ? w.featureId : null;
    if (id === null) untied.push({ w, index });
    else {
      const list = byFeature.get(id) ?? [];
      list.push({ w, index });
      byFeature.set(id, list);
    }
  });
  return { byFeature, untied, malformed };
}

/** Rows in `sort` order; ties by feature id ascending in both directions. */
export function sortRows<T extends { id: string; states: number; ratio: number }>(rows: readonly T[], sort: FeatureSort): T[] {
  const sign = sort.dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const d = (a[sort.col] - b[sort.col]) * sign;
    if (d !== 0) return d;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

/** A member's Features URL query, keeping a non-default sort. */
export function featuresQuery(member: string, sort: FeatureSort): string {
  const q = new URLSearchParams({ member });
  if (sort.col !== DEFAULT_SORT.col || sort.dir !== DEFAULT_SORT.dir) q.set("sort", `${sort.col}:${sort.dir}`);
  return `?${q.toString()}`;
}
