// /snapshots/[id]/states: the States table (G1 brief, view 5a; ui-states-table). It replaced the
// minimal states index that ui-crawl-sets-list put on this route (view 1c): same route, same per-state
// links (/snapshots/<id>/states/<stateId>), same 404 for a malformed or unknown id.
//
// It ranks one crawl-set member's states by any raw leaf. Context bar: member tabs (the set's other
// viewports, from set.json), scope ("Above the fold" / "Whole page"), the curves selector, Columns
// (ColumnPicker) and "Group by route", then the legend (ScoreScale). Every choice is a URL parameter
// (scope, curves, cols, sort, group), so a view can be shared; each value is checked against a fixed
// list or the registry before use and is never echoed as markup.
//
// Reads only through @/lib/read: loadScores (values, calibration, family and complexity scores,
// staleness), leafQuantiles (the within-set "relative" colour), loadSetViewports (member tabs),
// listCurves (the selector) and, only when there are no scores to list the states from, loadGraph.
// Nothing here computes a score or a quantile, and nothing is written.
//
// Per request: scores.json and graph.json are read once by loadScores, each member of this class's
// scores.json once by leafQuantiles, set.json twice (small); parsing, scoring and quantiles are cached
// by content in the read library, so a flayr-sized table costs a read and a hash per file, not a parse.
//
// The last column, for a member of a crawl set, is "Compare viewports" (ui-viewport-compare): it opens
// /sets/<set>/compare for that state, keeping scope, curves and columns. The raw-leaf, family and
// complexity cells are drawn by components/LeafCells.tsx, shared with the compare view.
//
// Route and title are crawled text: rendered as React text nodes only; a value that is not a string is
// shown as nothing. No crawled URL is rendered: the row link is built from validated ids.
//
// Pass 2, option C "Verdict first": the page opens on one sentence (ui/lib/verdicts.ts statesVerdict,
// a fixed template over the page's numbers) and the 5 busiest states by controls above the fold, as
// cards with a thumbnail, how the state was reached and three chips. The table above, with every control,
// is "All N states" at the same URL with `view=all`; a URL that carries any table parameter (scope, cols,
// sort, group, findings) opens the table too, so older links still land on it. The table view adds
// "Download CSV" and "Copy link" (components/ExportBar.tsx, client side from the rendered table).
//
// Pages (t-049, story perf-states-pagination): the table renders one page of STATES_PAGE_SIZE rows
// (ui/lib/columns.ts), chosen by the `page` URL parameter (left out on page 1, so an old URL opens page
// one; a bad value opens page one, one past the end opens the last page; never echoed). Rows are
// filtered and sorted over all states first and sliced after, so page 2 continues page 1's order; group
// by route groups the rows of the page. The h1, the caption and the partial-crawl counts count all
// states. A page change keeps every other parameter (components/Pager.tsx, plain links); a new sort,
// column choice, scope, curves, group or findings filter, or another member, opens page one.
//
// Phone layout (story mobile-states-table; mobile addendum sections 1.7, 1.8 and 5). Under 721 px the
// same markup is restyled, never rendered twice:
// - View options: the identity line, member tabs and (table view) the form and Columns sit in one
//   <details class="view-options">, closed on load; at 721 px and wider it lays out inline as before
//   (globals.css). The legend stays outside it. The verdict comes right after the snapshot tabs.
// - Cards: the table (`card-table`) becomes one card per state: the route (the row link), title,
//   coverage, then one prominent value (the sorted-by value column; with no such sort, the first raw
//   leaf in column order, else Complexity), "n more values" (a native <details> in its own cell), then
//   "Compare viewports". Each value is named on the card by its column label, drawn from the
//   stylesheet this page writes (cardLabelCss): one rule per shown column, not one element per cell,
//   so the 5,000-state page stays inside its C11 byte and node budgets.
// - Sort: a `sort-select` GET form (one option per sortable column and direction) writes `sort` and
//   resets `page`, as the header sort buttons do.
// - A sort by Enter or click lands focus back on the control that sorted (SortFocus).
//
// fix-round-2-judged: on the all-states view, View options is a closed disclosure on a phone and at desktop
// (1101 px and wider; .view-options-disclosure: inline at desktop, its rows filled the first screen and
// pushed the table below it), inline on a tablet as before (addendum 5.2); the "Not checked" notice and
// the export buttons share one line (.table-lead). Apply reopens it with Apply focused (ReturnFocus). The
// first view keeps its inline bar at 721 px and wider.
import type { Metadata } from "next";
import { cache } from "react";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import {
  isSetId, isSnapshotId, isStateId, LEAF_REGISTRY, leafQuantiles, loadGraph, loadRunQuality, loadSetViewports, NotFoundError, stateCoverage,
  type CurvesSelection, type LeafDef, type LeafQuantiles, type LoadedScores, type ScoredFamily, type ScoredLeaf,
  type ScoredSubject, type SetViewports, type SnapshotGraph, type StaleReason,
} from "@/lib/read";
import { FINDING_CHECKS, FINDING_CLASSES } from "@/lib/overlay-layers";
import { emptyFindingCounts, findingsByState, judgementNotice, NOT_CHECKED } from "@/lib/quality";
import { plural, text } from "@/lib/format";
import { compareHref } from "@/lib/compare-url";
import { leafCell as leafCellOf, leavesOf, type LeafCell } from "@/lib/leaf-cells";
import { SCOPE_LABEL, shortName, unitWord as unitWordOf, viewQuery, type Scope } from "@/lib/score-words";
import { curvesParam, readCurves, readScores, scoresLabel, selectedCurves as selectedCurvesOf, type ScoresRead } from "@/lib/scores-view";
import { familiesOf, pageSlice, parseCols, parsePage, presetsFor, serializeCols, STATES_PAGE_SIZE, type ColumnFamily, type Selection } from "@/lib/columns";
import { CoverageLabel, StaleBadge } from "../../../components/Badges";
import { ColumnPicker } from "../../../components/ColumnPicker";
import { ComplexityValue, FamilyValue, LeafValue } from "../../../components/LeafCells";
import { MeasureButton } from "../../../components/MeasureButton";
import { activeMeasureJobFor } from "@/lib/measure";
import { ScoreScale } from "../../../components/ScoreScale";
import "./states-table.css";
import { BackLink } from "@/app/components/BackLink";
import { Icon } from "@/app/components/Icon";
import { Verdict } from "@/app/components/Verdict";
import { ExportBar, CopyLink } from "@/app/components/ExportBar";
import { ScreenshotThumb } from "@/app/components/ScreenshotThumb";
import { Explain } from "@/app/components/Explain";
import { Pager } from "@/app/components/Pager";
import { EXPLAIN } from "@/lib/explain";
import { howReached } from "@/lib/how-reached";
import { previousMember } from "@/lib/previous-crawl";
import { quintileBin } from "@/lib/scale";
import { statesVerdict } from "@/lib/verdicts";
import { SortFocus } from "./SortFocus";
import { ReturnFocus } from "@/app/components/ReturnFocus";
import { SnapshotTabs } from "@/app/components/SnapshotTabs";

export const dynamic = "force-dynamic";
// The page's own title (polish-non-motion): the view and the ids it shows, checked, never the query string;
// 'Not found · Ariadne' when the page is the 404, decided by the page's own first read.
export async function generateMetadata({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }): Promise<Metadata> {
  const { id } = await params;
  if (!isSnapshotId(id)) return { title: "Not found · Ariadne" };
  // The page's own reads, in its order: the scores (shared through React cache), the graph only without them.
  const curves = curvesParam(first((await searchParams).curves), readCurves());
  const found = scoresOf(id, curves as CurvesSelection).kind === "ok" || readGraph(id) !== null;
  return { title: found ? `States · ${id} · Ariadne` : "Not found · Ariadne" };
}

type Coverage = "complete" | "partial" | "unexplored";
type SearchParams = Record<string, string | string[] | undefined>;

const FAMILIES: ColumnFamily[] = familiesOf(LEAF_REGISTRY.leaves);
const PRESETS = presetsFor(FAMILIES);
const DEFAULT_SELECTION = PRESETS[0].selection as Selection;
const DEFAULT_COLS = serializeCols(DEFAULT_SELECTION);
const DEFS = new Map<string, LeafDef>(LEAF_REGISTRY.leaves.filter((d) => d.level === "state").map((d) => [d.id, d]));

// ---------- URL state ----------

interface View {
  scope: Scope;
  /** 'current', 'none' or a listed curves name (validated). */
  curves: string;
  cols: Selection;
  sort: { col: string; dir: "asc" | "desc" } | null;
  group: boolean;
  findings: string;
  /** The "All N states" table (view=all), else the verdict and the busiest 5. */
  all: boolean;
  /** The table page, 1-based (clamped to the last page once the rows are known). */
  page: number;
}

/** The table parameters: a URL with any of them opens the table view. */
const TABLE_PARAMS = ["scope", "cols", "sort", "group", "findings", "page"] as const;
/** How many busiest states the first view shows. */
const BUSIEST = 5;
/** The three chips of a busiest card (state leaves, above the fold). */
const CARD_LEAVES = ["items.controls", "items.actions", "items.links"] as const;

const first = (v: string | string[] | undefined): string | undefined => (typeof v === "string" ? v : Array.isArray(v) ? v[0] : undefined);
/** The scores of a snapshot, read once per request: the title and the page share them (React cache). */
const scoresOf = cache(readScores);

/** The query string of `v` (defaults left out), for links and the picker. */
function queryOf(v: View, over: Partial<View> = {}): URLSearchParams {
  const p = { ...v, ...over };
  const q = new URLSearchParams();
  if (p.scope !== "fold") q.set("scope", p.scope);
  if (p.curves !== "current") q.set("curves", p.curves);
  const cols = serializeCols(p.cols);
  if (cols !== DEFAULT_COLS) q.set("cols", cols);
  if (p.sort) q.set("sort", `${p.sort.col}:${p.sort.dir}`);
  if (p.group) q.set("group", "route");
  if (p.findings) q.set("findings", p.findings);
  if (p.all) q.set("view", "all");
  if (p.page > 1) q.set("page", String(p.page));
  return q;
}

const pathOf = (id: string): string => `/snapshots/${encodeURIComponent(id)}/states`;
function hrefOf(id: string, v: View, over: Partial<View> = {}): string {
  const q = queryOf(v, over).toString();
  return q ? `${pathOf(id)}?${q}` : pathOf(id);
}

/** The hidden inputs that carry `v` through a GET form, minus the fields the form itself sets. */
function Hidden({ v, omit }: { v: View; omit: string[] }) {
  return (
    <>
      {[...queryOf(v).entries()]
        .filter(([k]) => !omit.includes(k))
        .map(([k, val]) => (
          <input key={k} type="hidden" name={k} value={val} />
        ))}
    </>
  );
}

/** The sortable columns of `cols`: route, title, each visible leaf, each family score and complexity. */
function sortableCols(cols: Selection): Set<string> {
  const s = new Set<string>(["route", "title", ...cols.leaves]);
  if (cols.families) for (const f of FAMILIES) s.add(`family:${f.id}`);
  if (cols.complexity) s.add("complexity");
  return s;
}

function parseSort(raw: string | undefined, cols: Selection): View["sort"] {
  if (typeof raw !== "string") return null;
  const i = raw.lastIndexOf(":");
  const col = raw.slice(0, i);
  const dir = raw.slice(i + 1);
  if (i < 1 || (dir !== "asc" && dir !== "desc") || !sortableCols(cols).has(col)) return null;
  return { col, dir };
}

// ---------- reading ----------

type GraphRead = { kind: "ok"; graph: SnapshotGraph } | { kind: "unreadable" } | null;

function readGraph(id: string): GraphRead {
  try {
    return { kind: "ok", graph: loadGraph(id) };
  } catch (e) {
    if (e instanceof NotFoundError) return null;
    return { kind: "unreadable" };
  }
}

function readSet(setId: unknown): SetViewports | null {
  if (!isSetId(setId)) return null;
  try {
    return loadSetViewports(setId);
  } catch {
    return null;
  }
}

// ---------- rows ----------

interface Row {
  /** A validated state id (the row link), or null when the stored id is not one. */
  stateId: string | null;
  key: string;
  route: string;
  title: string;
  coverage: Coverage | null;
  /** The scored subject at the selected scope; null when the snapshot is not measured. */
  subject: ScoredSubject | null;
  /** The subject's leaves by leaf id (the exact scope preferred over a 'whole' value). */
  leaves: Map<string, ScoredLeaf>;
}

const COVERAGES: readonly Coverage[] = ["complete", "partial", "unexplored"];
const asCoverage = (v: unknown): Coverage | null => (COVERAGES.includes(v as Coverage) ? (v as Coverage) : null);

function scoredRows(scored: LoadedScores, scope: Scope): Row[] {
  return Object.entries(scored.states).map(([sid, s], i) => {
    const subject = (s?.[scope] ?? null) as ScoredSubject | null;
    return {
      stateId: isStateId(sid) ? sid : null,
      key: `${i}-${sid}`,
      route: text(s?.route),
      title: text(s?.title),
      coverage: asCoverage(s?.coverage),
      subject,
      leaves: leavesOf(subject, scope),
    };
  });
}

type GraphState = SnapshotGraph["states"][number];

/** The states of a graph that are objects: a null or primitive entry (a damaged file) is left out, never rendered. */
function graphRows(graph: SnapshotGraph): Row[] {
  const states = Array.isArray(graph.states)
    ? graph.states.filter((s): s is GraphState => typeof s === "object" && s !== null && !Array.isArray(s))
    : [];
  return states.map((s, i) => ({
    stateId: isStateId(s.id) ? s.id : null,
    key: `${i}-${text(s.id)}`,
    route: text(s.route),
    title: text(s.title),
    coverage: stateCoverage({ explored: s.explored === true, actionsCapped: Number(s.actionsCapped) || 0, depthCapped: s.depthCapped === true }),
    subject: null,
    leaves: new Map(),
  }));
}

// ---------- cells ----------

const leafCell = (row: Row, leafId: string, scope: Scope): LeafCell => leafCellOf(row.leaves, DEFS.get(leafId), leafId, scope);

/** The unit as a cell shows it: a count reads as the leaf's name ("9 controls"), anything else as its unit. */
const unitWord = (leafId: string): string => unitWordOf(leafId, DEFS.get(leafId)?.unit);

function familyOf(row: Row, familyId: string): ScoredFamily | undefined {
  return row.subject?.families.find((f) => f.family === familyId);
}

function sortValue(row: Row, col: string, scope: Scope): number | string | null {
  if (col === "route") return row.route;
  if (col === "title") return row.title;
  if (col === "complexity") return row.subject?.complexity ?? null;
  if (col.startsWith("family:")) return familyOf(row, col.slice("family:".length))?.score ?? null;
  const c = leafCell(row, col, scope);
  return c.kind === "value" ? c.value : null;
}

const cmpText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Rows ordered by `sort`; rows with no value ('n/a', 'failed', 'not measured') last in both directions. */
function sortRows(rows: Row[], sort: View["sort"], scope: Scope): Row[] {
  if (!sort) return rows;
  const keyed = rows.map((r) => ({ r, v: sortValue(r, sort.col, scope) }));
  keyed.sort((a, b) => {
    const tie = cmpText(a.r.route, b.r.route) || cmpText(a.r.stateId ?? a.r.key, b.r.stateId ?? b.r.key);
    if (a.v === null || b.v === null) return a.v === b.v ? tie : a.v === null ? 1 : -1;
    const c = typeof a.v === "number" && typeof b.v === "number" ? a.v - b.v : cmpText(String(a.v), String(b.v));
    return (sort.dir === "desc" ? -c : c) || tie;
  });
  return keyed.map((k) => k.r);
}

/**
 * The one value a card leads with (globals.css .card-prominent); a plain cell at 721 px and wider. Spread
 * as a prop only when set: an undefined className is still written into the page's RSC payload, once per
 * cell, which the C11 byte budget feels at 200 rows.
 */
const prominentClass = (on: boolean | undefined): { className?: string } => (on ? { className: "card-prominent" } : {});

function LeafTd({ row, leafId, scope, quantiles, quantileKey, prominent }: {
  row: Row; leafId: string; scope: Scope; quantiles: LeafQuantiles | null; quantileKey: string | null; prominent?: boolean;
}) {
  const c = leafCell(row, leafId, scope);
  const q = c.kind === "value" && quantileKey !== null ? quantiles?.[`${leafId}@state` as keyof LeafQuantiles]?.[quantileKey] : undefined;
  return (
    <td data-col={leafId} data-raw={c.kind === "none" ? c.words : c.value} {...prominentClass(prominent)}>
      <LeafValue cell={c} unit={unitWord(leafId)} quantile={q} />
    </td>
  );
}

function FamilyTd({ fam, familyId, prominent }: { fam: ScoredFamily | undefined; familyId: string; prominent?: boolean }) {
  return (
    <td data-col={`family:${familyId}`} {...prominentClass(prominent)}>
      <FamilyValue fam={fam} />
    </td>
  );
}

function ComplexityTd({ subject, prominent }: { subject: ScoredSubject | null; prominent?: boolean }) {
  return (
    <td data-col="complexity" {...prominentClass(prominent)}>
      <ComplexityValue subject={subject} />
    </td>
  );
}

function SortTh({ col, sort, children, extra, form }: {
  col: string; sort: View["sort"]; children: React.ReactNode; extra?: React.ReactNode; form: string;
}) {
  const active = sort?.col === col;
  const next = active && sort?.dir === "asc" ? "desc" : "asc";
  return (
    <th scope="col" aria-sort={active ? (sort?.dir === "asc" ? "ascending" : "descending") : "none"} data-sort-col={col}>
      <span className="th-line">
        <button type="submit" form={form} name="sort" value={`${col}:${next}`} className="sort-btn">
          {children}
          <span className="sr-only">, sort {next === "asc" ? "ascending" : "descending"}</span>
        </button>
        {extra}
      </span>
    </th>
  );
}

// ---------- cards (phone layout) ----------

/** The cells of a row that are not value columns: they carry no card label and never go behind "n more values". */
const STATE_CELL_COLS = ["title", "coverage", "findings", "compare", "no-values"] as const;

const capitalised = (s: string): string => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** A CSS string: only the characters a column label holds; anything else is dropped, so the text cannot end the rule or the element. */
const cssString = (s: string): string => `"${s.replace(/[^\p{L}\p{N} ·.,()_-]/gu, "")}"`;

/**
 * The card labels of the shown value columns, as one stylesheet for this page: a column's name on each of
 * its cells in the phone layout (`::before`, under 721 px). One rule per column, so the label costs no
 * element and no byte per row; the look of a label is in states-table.css. Column ids are registry ids
 * (checked by parseCols) and are dropped here too if they hold anything but [a-z.:-].
 */
function cardLabelCss(labels: [col: string, label: string][]): string {
  const rules = labels
    .filter(([col]) => /^[a-zA-Z0-9.:-]+$/.test(col))
    .map(([col, label]) => `#states-table td[data-col="${col}"]::before{content:${cssString(label)}}`);
  return rules.length ? `@media (max-width: 720px){${rules.join("")}}` : "";
}

/** The words of one direction of a sort option: text columns read A to Z, value columns low to high. */
const dirWords = (col: string, dir: "asc" | "desc"): string =>
  col === "route" || col === "title" ? (dir === "asc" ? "A to Z" : "Z to A") : dir === "asc" ? "low to high" : "high to low";

// ---------- the page ----------

/** The page's back link (pass 1: one back link replaces the breadcrumb): the member's set, else Sets. `here` is kept for the callers. */
function Crumbs({ set }: { here: React.ReactNode; set?: { href: string; label: string } }) {
  return set ? <BackLink href={set.href} label={set.label} /> : <BackLink href="/sets" label="Sets" />;
}

export default async function StatesTable({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }) {
  const { id } = await params;
  const sp = await searchParams;
  /** The request's CSP nonce (proxy.ts), for the card-label stylesheet this page writes. */
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  if (!isSnapshotId(id)) notFound();

  // URL state, each value checked before use.
  const curvesList = readCurves();
  const curves = curvesParam(first(sp.curves), curvesList);
  const cols = parseCols(first(sp.cols), FAMILIES) ?? DEFAULT_SELECTION;
  const view: View = {
    scope: first(sp.scope) === "page" ? "page" : "fold",
    curves,
    cols,
    sort: parseSort(first(sp.sort), cols),
    group: first(sp.group) === "route",
    findings: "",
    all: first(sp.view) === "all" || TABLE_PARAMS.some((k) => first(sp[k]) !== undefined),
    page: parsePage(first(sp.page)),
  };

  // Scores first; the graph only when there are no scores to list the states from.
  const scores = scoresOf(id, curves as CurvesSelection);
  let graph: SnapshotGraph | null = null;
  if (scores.kind !== "ok") {
    const g = readGraph(id);
    if (g === null) notFound();
    if (g.kind === "unreadable") {
      return (
        <>
          <Crumbs here="States" />
          <h1 id="page-title">Could not read this snapshot</h1>
          <section className="panel" aria-label="Error">
            <p className="job-message">
              Its graph file is from another schema version or is damaged, so its states cannot be listed. Nothing was changed.
            </p>
            <div className="job-actions">
              <a className="btn" href={pathOf(id)}>
                Retry
              </a>
              <a className="btn" href="/sets">
                Back to Sets
              </a>
            </div>
          </section>
        </>
      );
    }
    graph = g.graph;
  }
  const scored = scores.kind === "ok" ? scores.scored : null;
  const snap = graph?.snapshot;

  // The crawl set and this snapshot's member row in it (set.json; no member graph is read).
  const setRef = scored ? scored.raw.crawlSet : snap?.crawlSet;
  const set = readSet(setRef);
  const member = set?.viewports.find((v) => v.snapshotId === id) ?? null;
  const viewportClass = member?.class ?? scored?.viewportClass ?? (typeof snap?.viewport?.class === "string" ? snap.viewport.class : null);
  const viewportLabel = member ? `${member.name} ${member.width}×${member.height}` : text(snap?.viewport?.name) || text(viewportClass);

  let quantiles: LeafQuantiles | null = null;
  let quantilesFailed = false;
  if (scored && set && member) {
    try {
      quantiles = leafQuantiles(set.id, { viewportClass: member.class, scope: view.scope });
    } catch {
      quantilesFailed = true; // a member's scores.json (or set.json) could not be read: say so, not "no set"
    }
  }
  /** Why there is no relative colour, in words that match the cause. */
  const noRelative = quantilesFailed
    ? "No relative colour: the scores of this crawl set's members could not be read, so there is no within-set quantile. Reload to try again."
    : isSetId(setRef) && !set
      ? "No relative colour: this snapshot's crawl set file (set.json) could not be read, so there is no set to rank within."
      : set && !member
        ? "No relative colour: this snapshot is not listed as a member of its crawl set, so there is no set to rank within."
        : "No relative colour: this snapshot is not a member of a crawl set, so there is no set to rank within.";
  const quantileN = quantiles ? new Set(Object.values(quantiles).flatMap((q) => Object.keys(q))).size : 0;

  const { findings, judgement } = loadRunQuality(id);
  const checked = findings.status === "available";
  const allFindings = checked ? findings.data.findings : [];
  const findingChecks = [...new Set([...FINDING_CHECKS, ...allFindings.map((finding) => finding.check)])].sort();
  const byState = findingsByState(allFindings);
  const filterOptions = new Map<string, string>([
    ["", "All states"], ["any", "Any finding"], ...Object.entries(FINDING_CLASSES),
    ...findingChecks.map((check) => [`check:${check}`, check] as const),
  ]);
  const requested = first(sp.findings);
  if (checked && requested && filterOptions.has(requested)) view.findings = requested;

  const allRows = scored ? scoredRows(scored, view.scope) : graph ? graphRows(graph) : [];
  const filtered = view.findings ? allRows.filter((row) => {
    const entry = row.stateId ? byState.get(row.stateId) : undefined;
    if (!entry) return false;
    const filter = view.findings;
    if (filter === "any") return true;
    if (filter === "decisive" || filter === "judge-confirms") return entry.counts[filter] > 0;
    return entry.checks.has(filter.slice("check:".length));
  }) : allRows;
  // Sort every state, then slice one page: page 2 continues page 1's order (t-049).
  const listed = sortRows(filtered, view.sort, view.scope);
  const slice = pageSlice(view.page, listed.length, STATES_PAGE_SIZE);
  view.page = slice.page;
  const rows = listed.slice(slice.start, slice.end);
  const counts = { complete: 0, partial: 0, unexplored: 0 };
  // Coverage describes the crawl, so it is counted over every state, whatever the findings filter shows.
  for (const r of allRows) if (r.coverage) counts[r.coverage]++;
  const shown = view.findings ? `${listed.length} of ${allRows.length}` : `${listed.length}`;

  const measured = scored !== null;
  const shownFamilies = measured ? FAMILIES.filter((f) => f.leaves.some((l) => view.cols.leaves.includes(l.id))) : [];
  const leafCols = (f: ColumnFamily): string[] => f.leaves.filter((l) => view.cols.leaves.includes(l.id)).map((l) => l.id);
  const scoreCols = measured ? (view.cols.families ? FAMILIES.length : 0) + (view.cols.complexity ? 1 : 0) : 0;
  /** The crawl set the "Compare viewports" links open (ui-viewport-compare): only for a member of a set. */
  const compareSet = set && member ? set.id : null;
  const compareCols = serializeCols(view.cols) === DEFAULT_COLS ? null : serializeCols(view.cols);
  const stateCols = checked ? 4 : 3;
  const totalCols = stateCols + shownFamilies.reduce((n, f) => n + leafCols(f).length, 0) + scoreCols + (compareSet ? 1 : 0);
  /** A leaf column is "score" when the selected curves calibrate it here, "relative" when it is coloured by quantile. */
  const columnTag = (leafId: string): "score" | "relative" | null =>
    listed.some((r) => r.leaves.get(leafId)?.calibration === "calibrated") ? "score" : quantiles ? "relative" : null;

  const stale: StaleReason | null = scored?.stale ?? null;
  const setCrumb = set ? { href: `/sets/${encodeURIComponent(set.id)}`, label: `${set.target} · ${set.role}` } : undefined;
  const selectedCurves = selectedCurvesOf(scores, curves, curvesList);
  const quantileKey = (r: Row): string | null => (r.stateId ? `${id}:${r.stateId}` : null);
  const groups: { route: string; rows: Row[] }[] = [];
  if (view.group) {
    for (const r of rows) {
      const g = groups.find((x) => x.route === r.route);
      if (g) g.rows.push(r);
      else groups.push({ route: r.route, rows: [r] });
    }
  }
  // A new column choice opens page one.
  const keep = Object.fromEntries([...queryOf(view, { page: 1 }).entries()].filter(([k]) => k !== "cols"));

  // ---- the first view (option C): the verdict and the busiest 5, by controls above the fold ----
  const g = graph ?? (() => {
    const r = readGraph(id);
    return r?.kind === "ok" ? r.graph : null;
  })();
  const how = howReached(g);
  const shots = new Map<string, { w: number; h: number }>();
  for (const st of Array.isArray(g?.states) ? g.states : []) {
    const sh = (st as { screenshot?: { width?: unknown; height?: unknown } | null })?.screenshot;
    if (st && typeof st.id === "string" && sh && typeof sh.width === "number" && typeof sh.height === "number" && sh.width > 0 && sh.height > 0) {
      shots.set(st.id, { w: sh.width, h: sh.height });
    }
  }
  const vpW = member?.width ?? (typeof snap?.viewport?.width === "number" ? snap.viewport.width : 0);
  const vpH = member?.height ?? (typeof snap?.viewport?.height === "number" ? snap.viewport.height : 0);
  // Stable sort: on equal counts the read library's state order stands, so the same data ranks the same.
  const ranked = allRows
    .map((r) => ({ r, c: leafCell(r, "items.controls", "fold") }))
    .filter((x): x is { r: Row; c: Extract<LeafCell, { kind: "value" }> } => x.c.kind === "value")
    .sort((a, b) => b.c.value - a.c.value);
  const busiest = ranked.slice(0, BUSIEST);
  const top = ranked[0];
  const label = (r: Row): string => {
    const h = r.stateId ? how.get(r.stateId) : undefined;
    return h === "start" ? "(start)" : h || (r.title ? `“${r.title}”` : "");
  };
  const prev = set && member ? previousMember(set.id, member.name) : null;
  const verdict = statesVerdict({
    total: allRows.length,
    routes: new Set(allRows.map((r) => r.route)).size,
    coverage: counts,
    busiest: top ? { route: top.r.route, label: label(top.r), controls: top.c.value, ties: ranked.filter((x) => x.c.value === top.c.value).length } : null,
    measured,
    previous: prev?.states ?? null,
  });
  const quintileOf = (r: Row, leafId: string): number | null => {
    const key = quantileKey(r);
    const q = key !== null && view.scope === "fold" ? quantiles?.[`${leafId}@state` as keyof LeafQuantiles]?.[key] : undefined;
    return typeof q === "number" ? quintileBin(q) : null;
  };
  const stateHref = (r: Row): string => `${pathOf(id)}/${encodeURIComponent(r.stateId ?? "")}${viewQuery(view.scope, view.curves)}`;
  const firstViewHref = `${pathOf(id)}${view.curves !== "current" ? `?curves=${encodeURIComponent(view.curves)}` : ""}`;
  const viewSwitch = (
    <nav className="view-switch" aria-label="States view">
      <a href={firstViewHref} aria-current={view.all ? undefined : "page"} data-view="busiest">
        Busiest {Math.min(BUSIEST, ranked.length) || BUSIEST}
      </a>
      <a href={hrefOf(id, view, { all: true, page: 1 })} aria-current={view.all ? "page" : undefined} data-view="all">
        All {plural(allRows.length, "state")}
      </a>
    </nav>
  );

  /** The page's identity line: first row of View options at every width (addendum 1.7). */
  const identity = (
    <p className="muted" id="states-identity" data-identity>
      {set ? `${set.target} · ${set.role}` : `${text(snap?.target)} · ${text(snap?.role)}`} · {viewportLabel} ·{" "}
      <span className="mono">{id}</span> · Scores: <span data-scores>{scoresLabel(scores)}</span>
    </p>
  );
  const presetLabel = PRESETS.find((p) => p.selection && serializeCols(p.selection) === serializeCols(view.cols))?.label ?? "Custom";
  /** The current choices after "View options", plain text from the same values as the form (addendum 1.7). */
  const optionsSummary = [
    viewportLabel,
    SCOPE_LABEL[view.scope],
    selectedCurves === "none" ? "none (uncalibrated)" : selectedCurves,
    ...(measured ? [presetLabel] : []),
    ...(view.group ? ["grouped by route"] : []),
    ...(view.findings ? [filterOptions.get(view.findings) ?? ""] : []),
  ].filter(Boolean).join(" · ");

  // ---- cards (phone layout): the value columns in table order, the prominent one, the labels ----
  const shownLeaves = shownFamilies.flatMap(leafCols);
  const valueCols: string[] = measured
    ? [...shownLeaves, ...(view.cols.families ? FAMILIES.map((f) => `family:${f.id}`) : []), ...(view.cols.complexity ? ["complexity"] : [])]
    : [];
  /** The sorted-by value column; with no sort, or a sort by route or title, the first raw leaf, else Complexity (addendum 5.1). */
  const prominent: string | null =
    view.sort && valueCols.includes(view.sort.col)
      ? view.sort.col
      : shownLeaves[0] ?? (valueCols.includes("complexity") ? "complexity" : valueCols[0] ?? null);
  const moreCount = prominent ? valueCols.length - 1 : 0;
  const familyLabel = new Map(FAMILIES.map((f) => [`family:${f.id}`, f.label]));
  /** A value column's name as a card shows it: short name, unit and its relative/score tag. */
  const colLabel = (col: string): string => {
    if (col === "complexity") return "Complexity";
    const fam = familyLabel.get(col);
    if (fam) return `${fam} · score`;
    const tag = columnTag(col);
    return [capitalised(shortName(col)), DEFS.get(col)?.unit, tag].filter(Boolean).join(" · ");
  };
  const labelCss = cardLabelCss(valueCols.map((c) => [c, colLabel(c)]));
  /** The sort select's entries: the columns the headers sort, in their order, each way. */
  const sortOptions = [
    "route", "title", ...valueCols,
  ].flatMap((col) => {
    const name = col === "route" ? "Route" : col === "title" ? "Title" : col === "complexity" ? "Complexity" : familyLabel.get(col) ?? capitalised(shortName(col));
    const dirs: ("asc" | "desc")[] = col === "route" || col === "title" ? ["asc", "desc"] : ["desc", "asc"];
    return dirs.map((dir) => ({ value: `${col}:${dir}`, label: `${name} · ${dirWords(col, dir)}` }));
  });
  /** On a card of a state with no values, the words in place of the prominent value (addendum 5.1, "Not measured"). */
  const noValuesWords =
    scores.kind === "not-measured" ? "Not measured yet"
      : scores.kind === "unsupported" ? "Re-measure needed"
        : "Scores could not be read";

  const renderRow = (r: Row) => {
    const findingCounts = (r.stateId ? byState.get(r.stateId)?.counts : undefined) ?? emptyFindingCounts();
    return (
      <tr key={r.key} data-state-id={r.stateId ?? undefined}>
        <th scope="row" className="route-cell card-head">
          {r.stateId ? <a href={`${pathOf(id)}/${encodeURIComponent(r.stateId)}${viewQuery(view.scope, view.curves)}`}>{r.route || "(no route)"}</a> : r.route}
        </th>
        <td data-col="title">{r.title}</td>
        <td data-col="coverage">{r.coverage ? <CoverageLabel coverage={r.coverage} /> : "—"}</td>
        {checked && <td data-col="findings">
          <div>{findingCounts.decisive} decided by code</div>
          <div>{findingCounts["judge-confirms"]} sent to the judge</div>
        </td>}
        {!measured && (
          // Cards only (hidden at 721 px and wider, left out of the CSV): the words in place of a value.
          <td data-col="no-values" className="card-prominent" data-csv-skip>
            {noValuesWords}
          </td>
        )}
        {shownLeaves.map((leafId) => (
          <LeafTd key={leafId} row={r} leafId={leafId} scope={view.scope} quantiles={quantiles} quantileKey={quantileKey(r)} prominent={prominent === leafId} />
        ))}
        {measured && view.cols.families && FAMILIES.map((f) => <FamilyTd key={f.id} fam={familyOf(r, f.id)} familyId={f.id} prominent={prominent === `family:${f.id}`} />)}
        {measured && view.cols.complexity && <ComplexityTd subject={r.subject} prominent={prominent === "complexity"} />}
        {compareSet && (
          <td data-col="compare">
            {r.stateId && (
              <a
                href={compareHref(compareSet, { snapshot: id, state: r.stateId, scope: view.scope, curves: view.curves, cols: compareCols })}
                data-compare-link
              >
                Compare viewports<span className="sr-only"> for {r.route || "(no route)"}</span>
              </a>
            )}
          </td>
        )}
        {moreCount > 0 && (
          <td className="card-more">
            <details>
              <summary>{plural(moreCount, "more value")}</summary>
            </details>
          </td>
        )}
      </tr>
    );
  };

  return (
    <>
      <Crumbs here={`${viewportLabel} · States`} set={setCrumb} />
      <div className="title-row">
        <h1 id="page-title">States · {shown}</h1>
        {stale && <StaleBadge reason={stale} remeasure />}
        {/* ui-measure-action: Measure / Re-measure and its inline JobProgress (view 5b). */}
        <MeasureButton id={id} kind="snapshot" measured={scores.kind !== "not-measured"} initialJob={activeMeasureJobFor(id)} />
      </div>
      <SnapshotTabs id={id} here="states" overviewQuery={view.curves !== "current" ? `?curves=${encodeURIComponent(view.curves)}` : ""} />
      <Verdict
        v={verdict}
        label="States verdict"
        extra={
          // The table view keeps its own notice with the full words; the first view says it here, once.
          !checked && !view.all ? <span>{findings.status === "missing" ? NOT_CHECKED : "Quality findings could not be read"}</span> : undefined
        }
      />
      {!view.all && (
        // The first view's options: the identity line and the member tabs, behind View options on a phone.
        <div className="view-bar" id="states-first-options">
          <details className="view-options">
            <summary>
              <span className="view-options-label">View options</span> <span className="view-options-summary">{viewportLabel}</span>
            </summary>
            <div className="view-options-body">
              {identity}
              {set && <MemberNav set={set} id={id} view={view} />}
            </div>
          </details>
          {viewSwitch}
        </div>
      )}
      {view.all && <div className="view-bar" id="states-view-bar">{viewSwitch}</div>}
      {!view.all && (
        <>
          {scores.kind === "not-measured" && (
            <p className="notice" role="note" data-not-measured data-page-state="not-measured">
              Not measured yet. Measure this snapshot to fill the table.
            </p>
          )}
          {scores.kind === "unsupported" && (
            <p className="notice" role="note">
              Re-measure needed: this snapshot&apos;s scores file is from another version of Ariadne.
            </p>
          )}
          {(scores.kind === "unavailable" || scores.kind === "refused") && (
            <p className="notice" role="note">
              Could not read the scores of this snapshot, so only its states are listed.
            </p>
          )}
          {busiest.length > 0 && (
            <section aria-labelledby="busiest-heading" data-busiest-list>
              <h2 id="busiest-heading" className="section-head">
                Busiest {busiest.length} <span className="muted">by controls above the fold</span>
                {quantiles && <Explain e={EXPLAIN.quintile} />}
              </h2>
              <ol className="cards cards-5">
                {busiest.map(({ r }, i) => {
                  const shot = r.stateId ? shots.get(r.stateId) : undefined;
                  return (
                    <li key={r.key} className="card" data-busiest={i + 1} data-state-id={r.stateId ?? undefined}>
                      {shot && r.stateId && (
                        <ScreenshotThumb
                          src={`/api/screenshot/${encodeURIComponent(id)}/${encodeURIComponent(r.stateId)}`}
                          href={stateHref(r)}
                          alt={`${viewportLabel} screenshot of “${r.title || r.route}”`}
                          foldWidth={vpW || shot.w}
                          foldHeight={vpH || shot.h}
                        />
                      )}
                      <span className="card-rank">#{i + 1}</span>
                      <h3 className="card-title">
                        {r.stateId ? (
                          <a className="mono" href={stateHref(r)}>
                            {r.route || "(no route)"}
                          </a>
                        ) : (
                          <span className="mono">{r.route || "(no route)"}</span>
                        )}
                      </h3>
                      <p className="card-sub" data-how>
                        {label(r) || "—"}
                      </p>
                      <p className="chip-row">
                        {CARD_LEAVES.map((leafId) => {
                          const c = leafCell(r, leafId, "fold");
                          const q = quintileOf(r, leafId);
                          return c.kind === "value" ? (
                            <span key={leafId} className="q-chip" data-leaf={leafId}>
                              {q !== null && <span className="q-tag">Q{q}</span>}
                              <span>
                                {c.value} {unitWord(leafId)}
                              </span>
                              {q !== null && <span className="sr-only">, quintile {q} of 5</span>}
                            </span>
                          ) : (
                            <span key={leafId} className="q-chip" data-leaf={leafId} data-none>
                              {c.words}
                            </span>
                          );
                        })}
                      </p>
                    </li>
                  );
                })}
              </ol>
            </section>
          )}
          <p className="more-link">
            <a className="btn" href={hrefOf(id, view, { all: true, page: 1 })} data-all-states>
              <Icon name="table" />
              All {plural(allRows.length, "state")}
            </a>{" "}
            <span className="muted">table, scope, curves, group by route, columns</span>
          </p>
          <div className="export-bar">
            <CopyLink />
          </div>
        </>
      )}

      {view.all && (<>
      <section className="context-bar panel" id="states-options" aria-label="View options and legend">
        {/* Closed on load on a phone and at desktop (fix-round-2-judged): inline, its rows filled the first desktop screen. */}
        <details className="view-options view-options-disclosure">
          <summary>
            <span className="view-options-label">View options</span> <span className="view-options-summary">{optionsSummary}</span>
          </summary>
          <div className="view-options-body">
        {identity}
        {set && <MemberNav set={set} id={id} view={view} />}
        <form method="get" action={pathOf(id)} className="view-form" data-return-focus="view-options">
          <Hidden v={view} omit={["scope", "curves", "group", "findings", "page"]} />
          <fieldset className="scope-field">
            <legend>Scope</legend>
            {(["fold", "page"] as const).map((s) => (
              <label key={s} className="radio">
                <input type="radio" name="scope" value={s} defaultChecked={view.scope === s} />
                {SCOPE_LABEL[s]}
              </label>
            ))}
          </fieldset>
          <label className="field">
            <span className="field-label">Curves</span>
            <select name="curves" defaultValue={selectedCurves} data-curves-select>
              {curvesList.names.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.current ? `${c.name} (current)` : c.name}
                </option>
              ))}
              <option value="none">none (uncalibrated)</option>
            </select>
          </label>
          <label className="radio">
            <input type="checkbox" name="group" value="route" defaultChecked={view.group} />
            Group by route
          </label>
          {checked && <label className="field">
            <span className="field-label">Findings</span>
            <select name="findings" defaultValue={view.findings}>
              {[...filterOptions].map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>}
          <button type="submit" className="btn">
            Apply
          </button>
        </form>
        {measured && (
          // Keyed by the selection, so a new choice remounts the picker closed with a fresh draft.
          <ColumnPicker
            key={serializeCols(view.cols)} families={FAMILIES} presets={PRESETS} selection={view.cols}
            action={pathOf(id)} keep={keep} identity={checked ? { label: "State", columns: "route, title, coverage, findings" } : undefined}
          />
        )}
          </div>
        </details>
        {measured && (
          <ScoreScale
            relativeOver={quantiles ? `${viewportClass} class · ${SCOPE_LABEL[view.scope]} · ${plural(quantileN, "state")}` : null}
            noRelative={noRelative}
            curves={scored?.curves ?? null}
          />
        )}
      </section>

      {(counts.partial > 0 || counts.unexplored > 0) && (
        <p className="notice" role="note" data-page-state="partial">
          Partial crawl. {counts.complete} complete · {counts.partial} partial · {counts.unexplored} unexplored. Values for
          partial and unexplored states are provisional until every state is explored.
        </p>
      )}
      {scores.kind === "not-measured" && (
        <p className="notice" role="note" data-not-measured data-page-state="not-measured">
          Not measured yet. Measure this snapshot to fill the table.
        </p>
      )}
      {scores.kind === "unsupported" && (
        <p className="notice" role="note">
          Re-measure needed: this snapshot&apos;s scores file is from another version of Ariadne.
        </p>
      )}
      {(scores.kind === "unavailable" || scores.kind === "refused") && (
        <p className="notice" role="note">
          Could not read the scores of this snapshot, so only its states are listed.
        </p>
      )}
      {scores.kind === "ok" && scores.curvesFailed && (
        <p className="notice" role="note" data-curves-failed data-page-state="curves-failed">
          Could not read the selected scoring curves, so every value is shown uncalibrated.
        </p>
      )}
      {curvesList.unavailable && (
        <p className="notice" role="note">
          Could not list the scoring curves.
        </p>
      )}

      {(judgement.status === "refused" || judgement.status === "pending") && <p className="notice">{judgementNotice(judgement)}</p>}
      {/* The "Not checked" notice and the export buttons share one line above the table (fix-round-2-judged). */}
      {(!checked || listed.length > 0) && (
        <div className="table-lead" data-table-lead>
          {!checked && <p className="notice">{findings.status === "missing" ? NOT_CHECKED : findings.message}</p>}
          {listed.length > 0 && (
            <ExportBar tableId="states-table" name={[set ? `${set.target}-${set.role}` : "", viewportLabel, "states"]} what="states table" pages={slice.pages} page={slice.page} />
          )}
        </div>
      )}

      {/* The sort buttons in the headers submit this form (form="sort-form"), keeping the other parameters.
          Hidden: it holds only hidden inputs, and a box here would add a gap to the page's column. */}
      <form id="sort-form" method="get" action={pathOf(id)} hidden>
        <Hidden v={view} omit={["sort", "page"]} />
      </form>
      {listed.length > 0 && (
        // The phone layout's sort (cards have no header buttons): the same `sort` values, page reset to 1.
        <form className="sort-select" method="get" action={pathOf(id)} data-sort-select>
          <Hidden v={view} omit={["sort", "page"]} />
          <label>
            Sort by
            <select name="sort" defaultValue={view.sort ? `${view.sort.col}:${view.sort.dir}` : ""}>
              {!view.sort && <option value="">Crawl order</option>}
              {sortOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="btn">
            Sort
          </button>
        </form>
      )}
      <SortFocus />
      {/* After Apply the page reloads with View options open again and Apply focused (fix-round-2-judged). */}
      <ReturnFocus />

      {listed.length === 0 ? (
        <p className="empty panel">{view.findings ? "No states match this findings filter." : "This snapshot has no states."}</p>
      ) : (
        <>
        {/* The card labels: one rule per shown value column (cardLabelCss), under 721 px only. */}
        {labelCss && <style nonce={nonce}>{labelCss}</style>}
        <div className="table-scroll states-scroll" role="region" aria-labelledby="states-caption" tabIndex={0}>
          <table className="facts states-table card-table" id="states-table">
            <caption id="states-caption">
              {view.findings ? `${shown} states` : plural(listed.length, "state")} · {viewportLabel} · {SCOPE_LABEL[view.scope]}
              {slice.pages > 1 && ` · page ${slice.page} of ${slice.pages}`}
            </caption>
            <colgroup span={stateCols} />
            {shownFamilies.map((f) => (
              <colgroup key={f.id} span={leafCols(f).length} />
            ))}
            {scoreCols > 0 && <colgroup span={scoreCols} />}
            {compareSet && <colgroup span={1} />}
            <thead>
              <tr className="group-head">
                <th scope="colgroup" colSpan={stateCols}>
                  State
                </th>
                {shownFamilies.map((f) => (
                  <th key={f.id} scope="colgroup" colSpan={leafCols(f).length}>
                    {f.label}
                  </th>
                ))}
                {scoreCols > 0 && (
                  <th scope="colgroup" colSpan={scoreCols}>
                    Scores
                  </th>
                )}
                {compareSet && (
                  <th scope="col" rowSpan={2}>
                    Compare viewports
                  </th>
                )}
              </tr>
              <tr>
                <SortTh col="route" sort={view.sort} form="sort-form">
                  Route
                </SortTh>
                <SortTh col="title" sort={view.sort} form="sort-form">
                  Title
                </SortTh>
                <th scope="col">Coverage</th>
                {checked && <th scope="col">Findings</th>}
                {shownFamilies.flatMap((f) =>
                  leafCols(f).map((leafId) => {
                    const tag = columnTag(leafId);
                    return (
                      <SortTh
                        key={leafId}
                        col={leafId}
                        sort={view.sort}
                        form="sort-form"
                        extra={
                          <>
                            <span className="unit">{DEFS.get(leafId)?.unit}</span>
                            {tag && (
                              <span className={`tag tag-${tag}`} data-tag={tag}>
                                {tag}
                              </span>
                            )}
                          </>
                        }
                      >
                        {shortName(leafId)}
                      </SortTh>
                    );
                  }),
                )}
                {measured &&
                  view.cols.families &&
                  FAMILIES.map((f) => (
                    <SortTh key={f.id} col={`family:${f.id}`} sort={view.sort} form="sort-form">
                      {f.label}
                    </SortTh>
                  ))}
                {measured && view.cols.complexity && (
                  <SortTh col="complexity" sort={view.sort} form="sort-form">
                    Complexity
                  </SortTh>
                )}
              </tr>
            </thead>
            {view.group ? (
              groups.map((g, i) => (
                <tbody key={`${i}-${g.route}`} data-route-group>
                  <tr className="group-row card-band">
                    <th scope="rowgroup" colSpan={totalCols}>
                      {g.route || "(no route)"} <span className="count">· {plural(g.rows.length, "state")}</span>
                    </th>
                  </tr>
                  {g.rows.map(renderRow)}
                </tbody>
              ))
            ) : (
              <tbody>{rows.map(renderRow)}</tbody>
            )}
          </table>
        </div>
        {slice.pages > 1 && (
          <Pager
            label="States pages"
            noun="States"
            from={slice.start + 1}
            to={slice.end}
            total={listed.length}
            prevHref={slice.page > 1 ? hrefOf(id, view, { page: slice.page - 1 }) : null}
            nextHref={slice.page < slice.pages ? hrefOf(id, view, { page: slice.page + 1 }) : null}
          />
        )}
        </>
      )}
      </>)}
    </>
  );
}

/** The member switcher: the set's other viewports, keeping this view's parameters. */
function MemberNav({ set, id, view }: { set: SetViewports; id: string; view: View }) {
  return (
    <nav className="member-tabs" aria-label="Members">
      <ul>
        {set.viewports.map((v) => (
          <li key={v.name}>
            {v.snapshotId && isSnapshotId(v.snapshotId) ? (
              <a className="tab" href={hrefOf(v.snapshotId, view, { page: 1 })} aria-current={v.snapshotId === id ? "page" : undefined} data-member={v.name}>
                {v.name} {v.width}×{v.height}
              </a>
            ) : (
              <span className="tab tab-off" data-member={v.name}>
                {v.name}: not crawled
              </span>
            )}
          </li>
        ))}
      </ul>
    </nav>
  );
}
