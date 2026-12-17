"use client";
// The Features table (G1 brief, item 9; ui-features-view): one row per feature of a crawl-set member's
// features.json, sortable by state count and by coverage ratio. Ties are always broken by feature id,
// ascending, so an order is fully determined by (column, direction). The sort is a client re-order of the
// rows the server page read (no read here: this module never imports ui/lib/read.ts), mirrored into the
// URL's ?sort= with history.replaceState so a shared or reloaded URL keeps it.
//
// Every figure comes from features.json as the page passed it: the state count is states.length, the
// counts and the ratio are Feature.coverage. Nothing here computes coverage. Counts and ratios are text
// (brief rule (a): no palette on this view). The Flows cell is server-rendered (badges, links) and passed
// in as a React node.
//
// Accessibility (rule (i)): each sortable header is a <button> inside <th aria-sort>; the new order is
// announced once through a polite live region, which is empty until the user sorts.
import { useState } from "react";
import { sortRows, type FeatureSort, type SortCol, type SortDir } from "@/lib/features-view";
import { CoverageCountsView } from "./Badges";

export interface FeatureRow {
  id: string;
  name: string;
  routePrefix: string;
  navLabel: string | null;
  states: number;
  coverage: { complete: number; partial: number; unexplored: number };
  ratio: number;
  flows: React.ReactNode;
}

const COL_WORDS: Record<SortCol, string> = { states: "state count", ratio: "coverage ratio" };
const DIR_WORDS: Record<SortDir, string> = { asc: "ascending", desc: "descending" };

function percent(ratio: number): string {
  return `${Math.round(ratio * 100)} %`;
}

function SortHeader({ col, sort, onSort, children }: { col: SortCol; sort: FeatureSort; onSort: (s: FeatureSort) => void; children: React.ReactNode }) {
  const active = sort.col === col;
  // The first press on a column sorts it descending (most states, highest ratio first); a press on the
  // sorted column flips it.
  const next: SortDir = active && sort.dir === "desc" ? "asc" : "desc";
  return (
    <th scope="col" className="num" aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"} data-sort-col={col}>
      <button type="button" className="sort-btn" onClick={() => onSort({ col, dir: next })} data-sort-button={col}>
        {children}
        <span className="sr-only">, sort {DIR_WORDS[next]}</span>
      </button>
    </th>
  );
}

export function FeaturesTable({ rows, initialSort, caption }: { rows: FeatureRow[]; initialSort: FeatureSort; caption: string }) {
  const [sort, setSort] = useState<FeatureSort>(initialSort);
  const [announce, setAnnounce] = useState("");
  const onSort = (s: FeatureSort): void => {
    setSort(s);
    setAnnounce(`Sorted by ${COL_WORDS[s.col]}, ${DIR_WORDS[s.dir]}.`);
    try {
      const u = new URL(window.location.href);
      u.searchParams.set("sort", `${s.col}:${s.dir}`);
      // null state: Next syncs a replaceState without its own state into useSearchParams (the member tabs).
      window.history.replaceState(null, "", u);
    } catch {
      // The order still changes; only the shareable URL is not updated.
    }
  };
  const sorted = sortRows(rows, sort);
  return (
    <>
      <div className="table-scroll" role="region" aria-labelledby="features-caption" tabIndex={0}>
        <table className="facts features-table" data-features-table>
          <caption id="features-caption">{caption}</caption>
          <thead>
            <tr>
              <th scope="col">Feature</th>
              <th scope="col">Route prefix</th>
              <th scope="col">Nav label</th>
              <SortHeader col="states" sort={sort} onSort={onSort}>
                States
              </SortHeader>
              <th scope="col">Coverage</th>
              <SortHeader col="ratio" sort={sort} onSort={onSort}>
                Ratio
              </SortHeader>
              <th scope="col">Flows</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((r) => (
              <tr key={r.id} data-feature-id={r.id}>
                <th scope="row" title={r.id} data-col="name">
                  {r.name}
                </th>
                <td className="mono route-cell" data-col="routePrefix">
                  {r.routePrefix}
                </td>
                <td data-col="navLabel">{r.navLabel ?? <span className="muted">none</span>}</td>
                <td className="num" data-col="states">
                  {r.states}
                </td>
                <td data-col="coverage">
                  <CoverageCountsView coverage={r.coverage} />
                </td>
                <td className="num" data-col="ratio" data-raw={r.ratio}>
                  {percent(r.ratio)}
                </td>
                <td data-col="flows">{r.flows}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="sr-only" aria-live="polite" data-sort-announce>
        {announce}
      </p>
    </>
  );
}
