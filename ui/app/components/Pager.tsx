// The pager of a long table (t-049, story perf-states-pagination): the range shown and the Previous page
// and Next page links. Shared: the States table renders it first; other views pass their own words and
// hrefs. A server component of plain links, no client code: the page is a URL parameter, so a view stays
// shareable, and each link is a full page load. The caller builds both hrefs from validated values (it
// keeps every other view parameter and changes only `page`); a missing href means there is no such page,
// and that link is left out. The caller renders the pager only when there is more than one page.
//
// Keyboard: Previous then Next in reading order after the range, each activated by Enter; the focus ring
// is globals.css `a:focus-visible`. rel="prev" and rel="next" name the links for scripts and crawlers
// (scripts/perf/task-measure.mjs follows `nav.pager a[rel="next"]`). Layout only in pager.css.
import "./pager.css";

export interface PagerProps {
  /** The nav's accessible name, e.g. "States pages". */
  label: string;
  /** What the rows are, as the range text starts: "States" reads "States 201–400 of 5,000". */
  noun: string;
  /** The first and last row shown (1-based) and the row count over all pages. */
  from: number;
  to: number;
  total: number;
  prevHref: string | null;
  nextHref: string | null;
}

const count = (n: number): string => n.toLocaleString("en-US");

export function Pager({ label, noun, from, to, total, prevHref, nextHref }: PagerProps) {
  return (
    <nav className="pager" aria-label={label} data-pager>
      <span className="pager-range" data-pager-range>
        {noun} {count(from)}–{count(to)} of {count(total)}
      </span>
      {prevHref && (
        <a className="btn" rel="prev" href={prevHref} data-pager-prev>
          Previous page
        </a>
      )}
      {nextHref && (
        <a className="btn" rel="next" href={nextHref} data-pager-next>
          Next page
        </a>
      )}
    </nav>
  );
}
