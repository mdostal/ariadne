"use client";
// Export and share (pass 2 graft 4): "Download CSV" of the table on screen, "Copy link" to this view, and
// CopyButton for one finding or sentence. All client side, from what the page rendered: the CSV is read
// from the table's own cells (what the person sees, in the order they see it), so it needs no server
// route and writes nothing. ui/lib/csv.ts quotes the fields and neutralises cells a spreadsheet would run
// as formulas (crawled text reaches these tables).
//
// A paged table (the States and Flows tables render one page of rows) exports every row of the current
// sort and filter (integration-fixes-1): the page passes its page count, and the download reads the
// other pages of this same view (this URL with only `page` changed, plain GETs of the pages a person could
// open) and takes their tables' rows in page order. The page itself carries nothing more, so its byte
// budget (C11 states-html-bytes) is unchanged.
//
// Each button reports in a polite live region next to it ("Downloaded states.csv", "Link copied"). When
// the clipboard is refused, the text to copy is shown selected in a read-only field instead, so the
// person can copy it by hand; nothing is lost silently.
import { useId, useRef, useState } from "react";
import { cellText, csvName, toCsv } from "@/lib/csv";
import { Icon } from "./Icon";

/** A cell's text as read: screen-reader-only words and [data-csv-skip] parts left out, element boundaries spaced. */
function readable(cell: Element): string {
  const copy = cell.cloneNode(true) as Element;
  copy.querySelectorAll(".sr-only, [data-csv-skip], [aria-hidden='true'] svg").forEach((x) => x.remove());
  const parts: string[] = [];
  const walk = (copy.ownerDocument ?? document).createTreeWalker(copy, NodeFilter.SHOW_TEXT);
  for (let node = walk.nextNode(); node; node = walk.nextNode()) parts.push(node.textContent ?? "");
  return cellText(parts.join(" "));
}

/** Cells that are not columns of the table: a card's "n more values" (.card-more) and cards-only cells ([data-csv-skip]). */
const NOT_A_COLUMN = ".card-more, [data-csv-skip]";

/** The rows of `rows` as a grid, a cell's text repeated over its colspan and rowspan. */
function grid(rows: readonly HTMLTableRowElement[]): string[][] {
  const out: string[][] = [];
  rows.forEach((tr, r) => {
    out[r] ??= [];
    let c = 0;
    for (const cell of Array.from(tr.cells)) {
      if (cell.matches(NOT_A_COLUMN)) continue;
      while (out[r][c] !== undefined) c++;
      const text = readable(cell);
      for (let dr = 0; dr < Math.max(1, cell.rowSpan); dr++) {
        out[r + dr] ??= [];
        for (let dc = 0; dc < Math.max(1, cell.colSpan); dc++) out[r + dr][c + dc] = dr === 0 && dc === 0 ? text : cell.tagName === "TH" ? text : "";
      }
      c += Math.max(1, cell.colSpan);
    }
  });
  return out.map((row) => Array.from(row, (x) => x ?? ""));
}

/** The data rows of a table (group rows left out). */
const bodyRows = (table: HTMLTableElement): HTMLTableRowElement[] =>
  Array.from(table.tBodies).flatMap((tb) => Array.from(tb.rows).filter((tr) => !tr.classList.contains("group-row")));

/**
 * The table's CSV matrix: one header row (stacked header rows joined with " · "), then the data rows (group
 * rows left out). `more`: the same table on the view's other pages, whose rows follow in the order given.
 */
export function tableMatrix(table: HTMLTableElement, more: readonly HTMLTableElement[] = []): string[][] {
  const head = grid(Array.from(table.tHead?.rows ?? []));
  const width = Math.max(0, ...head.map((r) => r.length));
  const header = Array.from({ length: width }, (_, c) => {
    const words: string[] = [];
    for (const r of head) if (r[c] && !words.includes(r[c])) words.push(r[c]);
    return words.join(" · ");
  });
  return [header, ...[table, ...more].flatMap((t) => grid(bodyRows(t)))];
}

/** This view's URL with only `page` changed. */
function pageUrl(page: number): string {
  const url = new URL(window.location.href);
  url.hash = "";
  url.searchParams.set("page", String(page));
  return url.toString();
}

/** The table `tableId` of page `page` of this view, read from its HTML; null when it cannot be read. */
async function tableOfPage(tableId: string, page: number): Promise<HTMLTableElement | null> {
  const res = await fetch(pageUrl(page), { headers: { Accept: "text/html" }, cache: "no-store", credentials: "same-origin" });
  if (!res.ok) return null;
  const doc = new DOMParser().parseFromString(await res.text(), "text/html");
  const t = doc.getElementById(tableId);
  return t instanceof HTMLTableElement ? t : null;
}

function Fallback({ value, label }: { value: string; label: string }) {
  return (
    <input
      className="copy-fallback mono"
      readOnly
      value={value}
      aria-label={label}
      ref={(el) => {
        el?.focus();
        el?.select();
      }}
    />
  );
}

/** Copies `text` (else shows it selected), and says so in its live region. */
export function CopyButton({ text, label, done = "Copied", className = "btn", icon = "copy", name }: {
  /** The text to copy, or a function that gives it at the moment of the click (the current URL). */
  text: string | (() => string);
  label: string;
  done?: string;
  className?: string;
  icon?: "copy" | "link";
  /** The button's accessible name when the label alone is ambiguous ("Copy finding C6"). */
  name?: string;
}) {
  const [value, setValue] = useState("");
  const [said, setSaid] = useState("");
  const [manual, setManual] = useState(false);
  return (
    <span className="copy-wrap">
      <button
        type="button"
        className={className}
        onClick={() => {
          setManual(false);
          const v = typeof text === "function" ? text() : text;
          setValue(v);
          const p = navigator.clipboard?.writeText(v);
          if (!p) {
            setManual(true);
            setSaid("Copy it from the field");
            return;
          }
          p.then(
            () => setSaid(done),
            () => {
              setManual(true);
              setSaid("Copy it from the field");
            },
          );
        }}
        data-copy={label}
      >
        <Icon name={icon} />
        {label}
        {name && <span className="sr-only"> {name}</span>}
      </button>
      <span role="status" className="copy-said">
        {said}
      </span>
      {manual && <Fallback value={value} label={`${label}: text to copy`} />}
    </span>
  );
}

/**
 * "Download CSV" for the table with id `tableId`, and "Copy link" to this view. `pages` and `page`: a paged
 * table's page count and the page on screen; the CSV then holds every page's rows, in order.
 */
export function ExportBar({ tableId, name, what, pages = 1, page = 1 }: { tableId: string; name: string[]; what: string; pages?: number; page?: number }) {
  const [said, setSaid] = useState("");
  const [busy, setBusy] = useState(false);
  const uid = useId();
  const linkRef = useRef<HTMLAnchorElement>(null);
  const download = async () => {
    if (busy) return;
    const table = document.getElementById(tableId);
    if (!(table instanceof HTMLTableElement)) {
      setSaid("There is no table to download.");
      return;
    }
    const tables: HTMLTableElement[] = [];
    if (pages > 1) {
      setBusy(true);
      try {
        for (let p = 1; p <= pages; p++) {
          setSaid(`Reading page ${p} of ${pages}…`);
          const t = p === page ? table : await tableOfPage(tableId, p);
          if (!t) {
            setSaid(`Could not read page ${p} of ${pages}; nothing was downloaded. Try again.`);
            return;
          }
          tables.push(t);
        }
      } catch {
        setSaid("Could not read the other pages; nothing was downloaded. Try again.");
        return;
      } finally {
        setBusy(false);
      }
    } else tables.push(table);
    const file = csvName(...name);
    const matrix = tableMatrix(tables[0], tables.slice(1));
    const url = URL.createObjectURL(new Blob([toCsv(matrix)], { type: "text/csv;charset=utf-8" }));
    const a = linkRef.current;
    if (!a) return;
    a.href = url;
    a.download = file;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
    setSaid(pages > 1 ? `Downloaded ${file}: the ${what}, all ${matrix.length - 1} rows of its ${pages} pages.` : `Downloaded ${file}: the ${what} as shown.`);
  };
  return (
    <div className="export-bar" role="group" aria-label={`Export ${what}`} data-export-bar>
      <button
        type="button"
        className="btn btn-quiet"
        onClick={() => void download()}
        aria-describedby={`${uid}-said`}
        aria-disabled={busy ? "true" : undefined}
        data-download-csv
      >
        <Icon name="download" />
        Download CSV
      </button>
      {/* The download goes through this hidden link, so no new window and no navigation. */}
      <a ref={linkRef} hidden aria-hidden="true" tabIndex={-1} />
      <span id={`${uid}-said`} role="status" className="copy-said">
        {said}
      </span>
      <CopyButton text={() => window.location.href} label="Copy link" done="Link copied" className="btn btn-quiet" icon="link" />
    </div>
  );
}

/** "Copy link" alone, for a page with no table to export (the server pages cannot pass a function). */
export function CopyLink() {
  return <CopyButton text={() => window.location.href} label="Copy link" done="Link copied" className="btn btn-quiet" icon="link" />;
}
