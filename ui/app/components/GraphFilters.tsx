"use client";
// GraphFilters (ui-graph-color-filter, G1 brief view 18a): the App graph's three filters (coverage,
// route prefix, leaf quantile band) and "showing k of n". Filters hide (never dim: dimming already means
// "outside the focused neighbourhood") the states they drop and every edge that touches them; the canvas
// and the state list read the same kept set (ui/lib/graph-filter.ts keptNodes), so they always agree.
// Route prefixes are the graph's own (routePrefixes), so the prefix parameter is checked against a list
// and crawled routes reach the page only as option text. No inline style (CSP).
import { useId } from "react";
import { BAND_LABEL, BANDS, COVERAGE_FILTERS, isFiltered, type Band, type CoverageFilter, type GraphFilters as Filters } from "@/lib/graph-filter";

export interface GraphFiltersProps {
  filters: Filters;
  prefixes: string[];
  /** The band applies only while the colour is a raw leaf with within-set quantiles. */
  bandNote: string | null;
  kept: number;
  total: number;
  onChange: (patch: Partial<Filters>) => void;
}

const fmt = (n: number): string => n.toLocaleString("en-US");

export function GraphFilters({ filters, prefixes, bandNote, kept, total, onChange }: GraphFiltersProps) {
  const uid = useId();
  const bandOff = bandNote !== null;
  return (
    <fieldset className="graph-filters" data-graph-filters>
      <legend>Filters</legend>
      <label className="graph-field">
        <span className="graph-field-label">Coverage</span>
        <select value={filters.cov} onChange={(e) => onChange({ cov: e.target.value as CoverageFilter })} data-filter="cov">
          {COVERAGE_FILTERS.map((c) => (
            <option key={c} value={c}>
              {c === "all" ? "all" : c}
            </option>
          ))}
        </select>
      </label>
      <label className="graph-field">
        <span className="graph-field-label">Route prefix</span>
        <select value={filters.prefix} onChange={(e) => onChange({ prefix: e.target.value })} data-filter="prefix">
          <option value="">all routes</option>
          {prefixes.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
      </label>
      <label className="graph-field">
        <span className="graph-field-label">Band</span>
        <select
          value={bandOff ? "all" : filters.band}
          disabled={bandOff}
          onChange={(e) => onChange({ band: e.target.value as Band })}
          aria-describedby={bandOff ? `${uid}-band` : undefined}
          data-filter="band"
        >
          {BANDS.map((b) => (
            <option key={b} value={b}>
              {BAND_LABEL[b]}
            </option>
          ))}
        </select>
      </label>
      {bandOff && (
        <p id={`${uid}-band`} className="muted graph-note" data-band-note>
          {bandNote}
        </p>
      )}
      <p className="graph-count" role="status" data-filter-count>
        showing {fmt(kept)} of {fmt(total)}
      </p>
      {isFiltered(filters) && (
        <button type="button" className="btn" onClick={() => onChange({ cov: "all", prefix: "", band: "all" })} data-clear-filters>
          Clear filters
        </button>
      )}
    </fieldset>
  );
}
