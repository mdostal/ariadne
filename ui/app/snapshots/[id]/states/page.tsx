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
// Route and title are crawled text: rendered as React text nodes only; a value that is not a string is
// shown as nothing. No crawled URL is rendered: the row link is built from validated ids.
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  familiesCounted, isSetId, isSnapshotId, isStateId, LEAF_REGISTRY, leafQuantiles, leavesCounted, listCurves, loadGraph, loadScores, loadSetViewports,
  NoScoresError, NotFoundError, stateCoverage, UnsupportedScoresError,
  type CurvesSelection, type LeafDef, type LeafQuantiles, type LoadedScores, type ScoredFamily, type ScoredLeaf,
  type ScoredSubject, type SetViewports, type SnapshotGraph, type StaleReason,
} from "@/lib/read";
import { plural, text } from "@/lib/format";
import { familiesOf, parseCols, presetsFor, serializeCols, type ColumnFamily, type Selection } from "@/lib/columns";
import { CoverageLabel, StaleBadge } from "../../../components/Badges";
import { ColumnPicker } from "../../../components/ColumnPicker";
import { NoValue, PlainValue, RelativeMark, ScorePill, ScoreScale } from "../../../components/ScoreScale";
import "./states-table.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "States · Ariadne" };

type Coverage = "complete" | "partial" | "unexplored";
type Scope = "fold" | "page";
type SearchParams = Record<string, string | string[] | undefined>;

const FAMILIES: ColumnFamily[] = familiesOf(LEAF_REGISTRY.leaves);
const PRESETS = presetsFor(FAMILIES);
const DEFAULT_SELECTION = PRESETS[0].selection as Selection;
const DEFAULT_COLS = serializeCols(DEFAULT_SELECTION);
const DEFS = new Map<string, LeafDef>(LEAF_REGISTRY.leaves.filter((d) => d.level === "state").map((d) => [d.id, d]));
const SCOPE_LABEL: Record<Scope, string> = { fold: "Above the fold", page: "Whole page" };
const REASON_TEXT: Record<string, string> = {
  uncalibrated: "not yet calibrated",
  "failed-leaf": "failed leaf",
  "no-applicable-leaves": "no applicable leaves",
};

// ---------- URL state ----------

interface View {
  scope: Scope;
  /** 'current', 'none' or a listed curves name (validated). */
  curves: string;
  cols: Selection;
  sort: { col: string; dir: "asc" | "desc" } | null;
  group: boolean;
}

const first = (v: string | string[] | undefined): string | undefined => (typeof v === "string" ? v : Array.isArray(v) ? v[0] : undefined);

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

type ScoresRead =
  | { kind: "ok"; scored: LoadedScores; curvesFailed: boolean }
  | { kind: "not-measured" }
  | { kind: "unsupported" }
  | { kind: "unavailable" }
  /** loadScores refused the id itself: the graph decides between 404 and "unavailable". */
  | { kind: "refused" };

/**
 * loadScores under the selected curves. When that fails for any reason other than "not measured" or
 * "unsupported" (a missing, corrupt or refused curves file or current.json, or anything else) and the
 * selection is not 'none', it is tried again with no curves: if that works, the raw values show
 * uncalibrated with a notice. NoScoresError is "not measured" only.
 */
function readScores(id: string, curves: CurvesSelection): ScoresRead {
  const attempt = (sel: CurvesSelection, curvesFailed: boolean): ScoresRead => {
    try {
      return { kind: "ok", scored: loadScores(id, { curves: sel }), curvesFailed };
    } catch (e) {
      if (e instanceof NoScoresError) return { kind: "not-measured" };
      if (e instanceof UnsupportedScoresError) return { kind: "unsupported" };
      return { kind: e instanceof NotFoundError ? "refused" : "unavailable" };
    }
  };
  const first = attempt(curves, false);
  if (curves === "none" || first.kind === "ok" || first.kind === "not-measured" || first.kind === "unsupported") return first;
  return attempt("none", true);
}

type GraphRead = { kind: "ok"; graph: SnapshotGraph } | { kind: "unreadable" } | null;

function readGraph(id: string): GraphRead {
  try {
    return { kind: "ok", graph: loadGraph(id) };
  } catch (e) {
    if (e instanceof NotFoundError) return null;
    return { kind: "unreadable" };
  }
}

function readCurves(): { names: { name: string; current: boolean }[]; unavailable: boolean } {
  try {
    return { names: listCurves(), unavailable: false };
  } catch {
    return { names: [], unavailable: true };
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

function leavesOf(subject: ScoredSubject | null, scope: Scope): Map<string, ScoredLeaf> {
  const m = new Map<string, ScoredLeaf>();
  for (const f of subject?.families ?? []) {
    for (const l of f.leaves) {
      if (typeof l.id !== "string" || !l.id.endsWith("@state")) continue;
      const id = l.id.slice(0, -"@state".length);
      const prev = m.get(id);
      if (!prev || (prev.scope === "whole" && l.scope === scope)) m.set(id, l);
    }
  }
  return m;
}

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

type LeafCell = { kind: "value"; value: number; leaf: ScoredLeaf } | { kind: "none"; words: string };

function leafCell(row: Row, leafId: string, scope: Scope): LeafCell {
  const def = DEFS.get(leafId);
  if (def && !def.scopes.includes(scope) && !def.scopes.includes("whole")) return { kind: "none", words: "whole page only" };
  const l = row.leaves.get(leafId);
  if (!l) return { kind: "none", words: "not measured" };
  if (l.raw?.status === "n/a") return { kind: "none", words: "n/a (not counted)" };
  if (l.raw?.status !== "ok" || typeof l.raw.value !== "number" || !Number.isFinite(l.raw.value)) return { kind: "none", words: "failed" };
  return { kind: "value", value: l.raw.value, leaf: l };
}

const formatValue = (v: number): string => (Number.isInteger(v) ? String(v) : String(Math.round(v * 100) / 100));
const shortName = (leafId: string): string => leafId.slice(leafId.indexOf(".") + 1);
/** The unit as a cell shows it: a count reads as the leaf's name ("9 controls"), anything else as its unit. */
const unitWord = (leafId: string): string => {
  const unit = DEFS.get(leafId)?.unit ?? "";
  return unit === "count" ? shortName(leafId) : unit;
};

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

function LeafTd({ row, leafId, scope, quantiles, quantileKey }: {
  row: Row; leafId: string; scope: Scope; quantiles: LeafQuantiles | null; quantileKey: string | null;
}) {
  const c = leafCell(row, leafId, scope);
  if (c.kind === "none") {
    return (
      <td data-col={leafId} data-raw={c.words}>
        <NoValue>{c.words}</NoValue>
      </td>
    );
  }
  const valueText = `${formatValue(c.value)} ${unitWord(leafId)}`;
  const whole = c.leaf.scope === "whole" ? <span className="tag">whole</span> : null;
  const q = quantileKey !== null ? quantiles?.[`${leafId}@state` as keyof LeafQuantiles]?.[quantileKey] : undefined;
  if (c.leaf.calibration === "calibrated" && typeof c.leaf.score === "number") {
    return (
      <td data-col={leafId} data-raw={c.value}>
        <span className="cell-line">
          <PlainValue>{valueText}</PlainValue> <ScorePill score={c.leaf.score} /> {whole}
        </span>
      </td>
    );
  }
  return (
    <td data-col={leafId} data-raw={c.value}>
      <span className="cell-line">
        {typeof q === "number" ? <RelativeMark quantile={q}>{valueText}</RelativeMark> : <PlainValue>{valueText}</PlainValue>} {whole}
      </span>
    </td>
  );
}

function FamilyTd({ fam, familyId }: { fam: ScoredFamily | undefined; familyId: string }) {
  if (!fam) {
    return (
      <td data-col={`family:${familyId}`}>
        <NoValue>not measured</NoValue>
      </td>
    );
  }
  if (fam.score !== null) {
    const { k, n } = leavesCounted(fam);
    return (
      <td data-col={`family:${familyId}`}>
        <span className="cell-line">
          <ScorePill score={fam.score} /> <span className="tag">basic average</span> <span className="cell-note">{k} of {n} leaves</span>
        </span>
      </td>
    );
  }
  return (
    <td data-col={`family:${familyId}`}>
      <NoValue>{REASON_TEXT[fam.reason ?? ""] ?? "not yet calibrated"}</NoValue>
    </td>
  );
}

function ComplexityTd({ subject }: { subject: ScoredSubject | null }) {
  if (!subject) {
    return (
      <td data-col="complexity">
        <NoValue>not measured</NoValue>
      </td>
    );
  }
  if (subject.complexity !== null) {
    const { k, n } = familiesCounted(subject);
    return (
      <td data-col="complexity">
        <span className="cell-line">
          <ScorePill score={subject.complexity} /> <span className="tag">basic average</span>{" "}
          <span className="cell-note">
            {k} of {n} families
            {subject.excluded.length > 0 && ` (left out: ${subject.excluded.map((e) => e.family).join(", ")})`}
          </span>
        </span>
      </td>
    );
  }
  const reasons = [...new Set(subject.excluded.map((e) => e.reason))];
  const words = reasons.length === 1 && reasons[0] !== "uncalibrated" ? REASON_TEXT[reasons[0]] ?? "not yet calibrated" : "not yet calibrated";
  return (
    <td data-col="complexity">
      <NoValue>{words}</NoValue>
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

// ---------- the page ----------

function Crumbs({ here, set }: { here: React.ReactNode; set?: { href: string; label: string } }) {
  return (
    <nav className="breadcrumb" aria-label="Breadcrumb">
      <ol>
        <li>
          <a href="/">Crawl sets</a>
        </li>
        {set && (
          <li>
            <a href={set.href}>{set.label}</a>
          </li>
        )}
        <li aria-current="page">{here}</li>
      </ol>
    </nav>
  );
}

function scoresLabel(s: ScoresRead): string {
  if (s.kind === "ok") {
    const base = s.curvesFailed ? "uncalibrated (curves unavailable)" : s.scored.curves ?? "uncalibrated";
    return `${base}${s.scored.stale ? " · stale" : ""}`;
  }
  return s.kind === "not-measured" ? "not measured" : "unavailable";
}

export default async function StatesTable({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }) {
  const { id } = await params;
  const sp = await searchParams;
  if (!isSnapshotId(id)) notFound();

  // URL state, each value checked before use.
  const curvesList = readCurves();
  const rawCurves = first(sp.curves);
  const curves = rawCurves === "none" || rawCurves === "current" || curvesList.names.some((c) => c.name === rawCurves) ? (rawCurves as string) : "current";
  const cols = parseCols(first(sp.cols), FAMILIES) ?? DEFAULT_SELECTION;
  const view: View = {
    scope: first(sp.scope) === "page" ? "page" : "fold",
    curves,
    cols,
    sort: parseSort(first(sp.sort), cols),
    group: first(sp.group) === "route",
  };

  // Scores first; the graph only when there are no scores to list the states from.
  const scores = readScores(id, curves as CurvesSelection);
  let graph: SnapshotGraph | null = null;
  if (scores.kind !== "ok") {
    const g = readGraph(id);
    if (g === null) notFound();
    if (g.kind === "unreadable") {
      return (
        <>
          <Crumbs here="States" />
          <h1>Could not read this snapshot</h1>
          <section className="panel" aria-label="Error">
            <p className="job-message">
              Its graph file is from another schema version or is damaged, so its states cannot be listed. Nothing was changed.
            </p>
            <div className="job-actions">
              <a className="btn" href={pathOf(id)}>
                Retry
              </a>
              <a className="btn" href="/">
                Back to Crawl sets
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

  const rows = sortRows(scored ? scoredRows(scored, view.scope) : graph ? graphRows(graph) : [], view.sort, view.scope);
  const counts = { complete: 0, partial: 0, unexplored: 0 };
  for (const r of rows) if (r.coverage) counts[r.coverage]++;

  const measured = scored !== null;
  const shownFamilies = measured ? FAMILIES.filter((f) => f.leaves.some((l) => view.cols.leaves.includes(l.id))) : [];
  const leafCols = (f: ColumnFamily): string[] => f.leaves.filter((l) => view.cols.leaves.includes(l.id)).map((l) => l.id);
  const scoreCols = measured ? (view.cols.families ? FAMILIES.length : 0) + (view.cols.complexity ? 1 : 0) : 0;
  const totalCols = 3 + shownFamilies.reduce((n, f) => n + leafCols(f).length, 0) + scoreCols;
  /** A leaf column is "score" when the selected curves calibrate it here, "relative" when it is coloured by quantile. */
  const columnTag = (leafId: string): "score" | "relative" | null =>
    rows.some((r) => r.leaves.get(leafId)?.calibration === "calibrated") ? "score" : quantiles ? "relative" : null;

  const stale: StaleReason | null = scored?.stale ?? null;
  const setCrumb = set ? { href: `/sets/${encodeURIComponent(set.id)}`, label: `${set.target} · ${set.role}` } : undefined;
  const selectedCurves = scored ? (scores.kind === "ok" && scores.curvesFailed ? "none" : scored.curves ?? "none")
    : curves === "current" ? curvesList.names.find((c) => c.current)?.name ?? "none" : curves;
  const quantileKey = (r: Row): string | null => (r.stateId ? `${id}:${r.stateId}` : null);
  const groups: { route: string; rows: Row[] }[] = [];
  if (view.group) {
    for (const r of rows) {
      const g = groups.find((x) => x.route === r.route);
      if (g) g.rows.push(r);
      else groups.push({ route: r.route, rows: [r] });
    }
  }
  const keep = Object.fromEntries([...queryOf(view).entries()].filter(([k]) => k !== "cols"));

  const renderRow = (r: Row) => (
    <tr key={r.key} data-state-id={r.stateId ?? undefined}>
      <th scope="row" className="route-cell">
        {r.stateId ? <a href={`${pathOf(id)}/${encodeURIComponent(r.stateId)}`}>{r.route || "(no route)"}</a> : r.route}
      </th>
      <td data-col="title">{r.title}</td>
      <td data-col="coverage">{r.coverage ? <CoverageLabel coverage={r.coverage} /> : "—"}</td>
      {shownFamilies.flatMap((f) =>
        leafCols(f).map((leafId) => (
          <LeafTd key={leafId} row={r} leafId={leafId} scope={view.scope} quantiles={quantiles} quantileKey={quantileKey(r)} />
        )),
      )}
      {measured && view.cols.families && FAMILIES.map((f) => <FamilyTd key={f.id} fam={familyOf(r, f.id)} familyId={f.id} />)}
      {measured && view.cols.complexity && <ComplexityTd subject={r.subject} />}
    </tr>
  );

  return (
    <>
      <Crumbs here={`${viewportLabel} · States`} set={setCrumb} />
      <div className="title-row">
        <h1>States · {rows.length}</h1>
        {stale && <StaleBadge reason={stale} remeasure />}
      </div>
      <nav className="section-tabs" aria-label="Snapshot sections">
        <ul>
          <li>
            <a className="tab" href={pathOf(id)} aria-current="page">
              States
            </a>
          </li>
          <li>
            <a className="tab" href={`/snapshots/${encodeURIComponent(id)}/overview${view.curves !== "current" ? `?curves=${encodeURIComponent(view.curves)}` : ""}`}>
              App overview
            </a>
          </li>
        </ul>
      </nav>
      <p className="muted">
        {set ? `${set.target} · ${set.role}` : `${text(snap?.target)} · ${text(snap?.role)}`} · {viewportLabel} ·{" "}
        <span className="mono">{id}</span> · Scores: <span data-scores>{scoresLabel(scores)}</span>
      </p>

      <section className="context-bar panel" aria-label="View options">
        {set && (
          <nav className="member-tabs" aria-label="Members">
            <ul>
              {set.viewports.map((v) => (
                <li key={v.name}>
                  {v.snapshotId && isSnapshotId(v.snapshotId) ? (
                    <a className="tab" href={hrefOf(v.snapshotId, view)} aria-current={v.snapshotId === id ? "page" : undefined} data-member={v.name}>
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
        )}
        <form method="get" action={pathOf(id)} className="view-form">
          <Hidden v={view} omit={["scope", "curves", "group"]} />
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
          <button type="submit" className="btn">
            Apply
          </button>
        </form>
        {measured && (
          // Keyed by the selection, so a new choice remounts the picker closed with a fresh draft.
          <ColumnPicker key={serializeCols(view.cols)} families={FAMILIES} presets={PRESETS} selection={view.cols} action={pathOf(id)} keep={keep} />
        )}
        {measured && (
          <ScoreScale
            relativeOver={quantiles ? `${viewportClass} class · ${SCOPE_LABEL[view.scope]} · ${plural(quantileN, "state")}` : null}
            noRelative={noRelative}
            curves={scored?.curves ?? null}
          />
        )}
      </section>

      {(counts.partial > 0 || counts.unexplored > 0) && (
        <p className="notice" role="note">
          Partial crawl. {counts.complete} complete · {counts.partial} partial · {counts.unexplored} unexplored. Values for
          partial and unexplored states are provisional until every state is explored.
        </p>
      )}
      {scores.kind === "not-measured" && (
        <p className="notice" role="note" data-not-measured>
          Not measured yet. Run <code>ariadne measure {set ? set.id : "<run-dir>"}</code>, then reload.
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
        <p className="notice" role="note" data-curves-failed>
          Could not read the selected scoring curves, so every value is shown uncalibrated.
        </p>
      )}
      {curvesList.unavailable && (
        <p className="notice" role="note">
          Could not list the scoring curves.
        </p>
      )}

      {/* The sort buttons in the headers submit this form (form="sort-form"), keeping the other parameters. */}
      <form id="sort-form" method="get" action={pathOf(id)}>
        <Hidden v={view} omit={["sort"]} />
      </form>

      {rows.length === 0 ? (
        <p className="empty panel">This snapshot has no states.</p>
      ) : (
        <div className="table-scroll states-scroll" role="region" aria-labelledby="states-caption" tabIndex={0}>
          <table className="facts states-table">
            <caption id="states-caption">
              {plural(rows.length, "state")} · {viewportLabel} · {SCOPE_LABEL[view.scope]}
            </caption>
            <colgroup span={3} />
            {shownFamilies.map((f) => (
              <colgroup key={f.id} span={leafCols(f).length} />
            ))}
            {scoreCols > 0 && <colgroup span={scoreCols} />}
            <thead>
              <tr className="group-head">
                <th scope="colgroup" colSpan={3}>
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
              </tr>
              <tr>
                <SortTh col="route" sort={view.sort} form="sort-form">
                  Route
                </SortTh>
                <SortTh col="title" sort={view.sort} form="sort-form">
                  Title
                </SortTh>
                <th scope="col">Coverage</th>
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
                  <tr className="group-row">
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
      )}
    </>
  );
}
