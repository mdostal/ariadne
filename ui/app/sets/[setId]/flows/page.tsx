// /sets/[setId]/flows: the Flows table (G1 brief, view 10a; ui-flows). One row per flow of the crawl
// set (config flows, accepted suggestions and joined flows; auto flows behind "Include auto flows"),
// one column group per viewport member holding the same columns (status, then the chosen path.*
// leaves), then the Scores group (the Path cost family and complexity, per member). With more than
// five members, member tabs replace the side-by-side groups (rule (b): 7 groups at most).
//
// Context bar: one <details class="view-options"> (mobile addendum 1.7) holding the identity line, the
// member tabs, curves, "Include auto flows (n)", "Group by kind", Apply and Columns (ColumnPicker, preset
// Flows), then the legend ("relative within each viewport") outside it. At 721 px and wider the
// disclosure is not drawn and its controls sit inline (globals.css); at 720 px and under it is closed on
// load and its summary reads the set, the shown member, the curves and the column preset. Every choice
// is a URL parameter (curves, cols, sort, group, auto, member, page), each checked against a fixed list
// or the registry before use and never echoed as markup.
//
// Phone layout (720 px and under; mobile-flows-table, mobile addendum 6.1). The same <table> is restyled
// as one card per flow (the shared .card-table classes of globals.css), never rendered twice. One member
// shows at a time: with five members or fewer the server still renders every member's cells, each
// carrying data-mi="<i>", and the table carries data-phone-member="<i>" (the `member` parameter, now read
// at every member count, else 0, the first member in set order); flows.css hides the other members' cells
// at 720 px and under. The member tabs, inside View options, choose it; at 721 px and wider they are
// hidden and `member` changes nothing below six members. Each value cell starts with its column name
// (.card-label, shown on cards only). The headers' sort buttons are out of the phone layout, so a
// .sort-select GET form (the name, the kind and the shown member's columns) writes `sort` and resets
// `page`. After a sort the active sort control takes focus on load (autofocus), so a keyboard user stays
// where they were.
//
// Reads only through @/lib/read: loadSetViewports (the members, from set.json), loadScores per shown
// member (values, calibration, family and complexity scores, staleness, flowsError), flowQuantiles per
// viewport class (the within-set "relative" colour), flowTimingLabel (the seconds label) and
// listCurves. Nothing here computes a score, a quantile or a timing, and nothing is written. Per
// request: set.json once, each shown member's scores.json once through loadScores and once through
// flowQuantiles (parsing, scoring and quantiles are cached by content in the read library), and at
// most FLOWS_PAGE_SIZE rows are rendered.
//
// ui-engine-ab (view 10c): an optional "B seconds" column in each member's group, picked from the Path
// group as "B seconds (relative)" (in no preset's default). It shows engine B's stored total
// (timings.B.seconds) with "relative/predicted" and engine B's label, coloured in the relative palette
// by flowQuantiles' ENGINE_B_SECONDS_KEY rank; it is not a leaf, so it never takes the score palette.
// A flow without timings.B reads "engine B not measured", with no colour and no error.
//
// Flow names come from the measure config or from crawled titles (auto flows): rendered as React text
// nodes only. Row links are built from ids checked with isFlowId and encodeURIComponent'd.
//
// Pass 2, option C "Verdict first": the page opens on one sentence (ui/lib/verdicts.ts flowsVerdict: how
// many flows reach their goal on every viewport, which are never reached or fail where, and the
// costliest at the first measured member) and the declared flows as cards, costliest first, each with
// its route path (option B), a ✓/✗ per viewport, four chips at the first member and the not-found reason.
// The table, with every control, is "Full table" at the same URL with `view=all` (a URL with any table
// parameter opens it too); it adds "Download CSV" and "Copy link".
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  ENGINE_B_SECONDS_KEY, flowQuantiles, flowTimingLabel, isFlowId, isSetId, isSnapshotId, LEAF_REGISTRY, loadSetViewports, NotFoundError,
  type CurvesSelection, type FlowQuantiles, type FlowRecord, type LeafDef, type ScoredFamily, type ScoredSubject, type SetViewports,
  type StaleReason, type ViewportClass,
} from "@/lib/read";
import { plural, text } from "@/lib/format";
import { familiesOf, flowPresetsFor, parseCols, presetOf, serializeCols, withEngineBColumn, type ColumnFamily, type Selection } from "@/lib/columns";
import { flowLeavesOf, leafCell } from "@/lib/leaf-cells";
import {
  ENGINE_B_COLUMN, ENGINE_B_MISSING_TEXT, engineTiming, flowCardLabel, flowColumnLabel, flowHref, flowsErrorClass, flowsPath, flowUnit,
  FLOWS_PAGE_SIZE, KIND_ORDER, kindTag, MAX_SIDE_BY_SIDE, phoneMember, SCORE_CARD_LABELS, SORT_NONE_LABEL, sortOptionLabel, statusCardLabel,
  totalText, viewOptionsSummary, type KindTag,
} from "@/lib/flows-view";
import { curvesParam, readCurves, readScores, selectedCurves as selectedCurvesOf, type ScoresRead } from "@/lib/scores-view";
import { FlowKindTag, FlowStatusBadge, StaleBadge } from "../../../components/Badges";
import { ColumnPicker } from "../../../components/ColumnPicker";
import { ComplexityValue, FamilyValue, LeafValue } from "../../../components/LeafCells";
import { NoValue, PlainValue, RELATIVE_EACH_VIEWPORT_TITLE, RelativeMark, ScoreScale } from "../../../components/ScoreScale";
import { SetTabs } from "../../../components/SetTabs";
import "../../../snapshots/[id]/states/states-table.css";
import "./flows.css";
import { BackLink } from "@/app/components/BackLink";
import { Verdict } from "@/app/components/Verdict";
import { CopyLink, ExportBar } from "@/app/components/ExportBar";
import { Icon } from "@/app/components/Icon";
import { quintileBin } from "@/lib/scale";
import { flowsVerdict, listWords, type FlowVerdictRow } from "@/lib/verdicts";
import { Sheet, SheetLink } from "@/app/components/Sheet";

export const dynamic = "force-dynamic";
// The page's own title (polish-non-motion): the view and the ids it shows, checked, never the query string;
// 'Not found · Ariadne' when the page is the 404, decided by the page's own first read.
export async function generateMetadata({ params }: { params: Promise<{ setId: string }> }): Promise<Metadata> {
  const { setId } = await params;
  return { title: readSet(setId) !== null ? `Flows · ${setId} · Ariadne` : "Not found · Ariadne" };
}

type SearchParams = Record<string, string | string[] | undefined>;

/** The flow-level families, with engine B's optional column appended to the Path family (ui-engine-ab). */
const FAMILIES: ColumnFamily[] = withEngineBColumn(familiesOf(LEAF_REGISTRY.leaves, "flow"));
const PRESETS = flowPresetsFor(FAMILIES);
const DEFAULT_SELECTION = PRESETS[0].selection as Selection;
const DEFAULT_COLS = serializeCols(DEFAULT_SELECTION);
const DEFS = new Map<string, LeafDef>(LEAF_REGISTRY.leaves.filter((d) => d.level === "flow").map((d) => [d.id, d]));
const PATH_FAMILY = "path";
const MEMBER_COL_RE = /^m(\d+):(.+)$/;

// ---------- URL state ----------

interface View {
  curves: string;
  cols: Selection;
  sort: { col: string; dir: "asc" | "desc" } | null;
  group: boolean;
  auto: boolean;
  /**
   * The member tab (index into the set's viewports): the one member shown with more than MAX_SIDE_BY_SIDE
   * members, and the one member the phone layout shows at five or fewer (mobile addendum 6.1).
   */
  member: number;
  page: number;
  /** The full table (view=all), else the verdict and the ranked cards. */
  all: boolean;
}

/** The table parameters: a URL with any of them opens the full table. */
const TABLE_PARAMS = ["cols", "sort", "group", "auto", "member", "page"] as const;
/** The four chips of a ranked card, at the first measured member. */
const CARD_LEAVES = ["path.seconds", "path.steps", "path.clicks", "path.typing"] as const;

const first = (v: string | string[] | undefined): string | undefined => (typeof v === "string" ? v : Array.isArray(v) ? v[0] : undefined);

function queryOf(v: View, over: Partial<View> = {}): URLSearchParams {
  const p = { ...v, ...over };
  const q = new URLSearchParams();
  if (p.curves !== "current") q.set("curves", p.curves);
  const cols = serializeCols(p.cols);
  if (cols !== DEFAULT_COLS) q.set("cols", cols);
  if (p.sort) q.set("sort", `${p.sort.col}:${p.sort.dir}`);
  if (p.group) q.set("group", "kind");
  if (p.auto) q.set("auto", "1");
  if (p.member > 0) q.set("member", String(p.member));
  if (p.page > 1) q.set("page", String(p.page));
  if (p.all) q.set("view", "all");
  return q;
}

function hrefOf(setId: string, v: View, over: Partial<View> = {}): string {
  const q = queryOf(v, over).toString();
  return q ? `${flowsPath(setId)}?${q}` : flowsPath(setId);
}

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

/** A small non-negative integer from the URL, or `fallback`. */
function intParam(raw: string | undefined, max: number, fallback: number): number {
  if (typeof raw !== "string" || !/^\d{1,6}$/.test(raw)) return fallback;
  const n = Number(raw);
  return n <= max ? n : fallback;
}

// ---------- members and rows ----------

interface Member {
  /** Index in set.json's viewports (the sort-key prefix m<i>). */
  i: number;
  name: string;
  viewportClass: ViewportClass;
  size: string;
  snapshotId: string | null;
  scores: ScoresRead | null;
}

interface Row {
  id: string;
  /** The id is a flow id (isFlowId): the row links to Flow detail. */
  linkable: boolean;
  name: string;
  kind: KindTag;
  records: Map<number, FlowRecord>;
  subjects: Map<number, ScoredSubject>;
}

const flowsOf = (m: Member): Record<string, FlowRecord> | null =>
  m.scores?.kind === "ok" && typeof m.scores.scored.raw.flows === "object" && m.scores.scored.raw.flows !== null ? m.scores.scored.raw.flows : null;
const flowsErrorOf = (m: Member): string | null =>
  m.scores?.kind === "ok" && typeof m.scores.scored.raw.flowsError === "string" ? m.scores.scored.raw.flowsError : null;

function rowsOf(members: Member[]): Row[] {
  const byId = new Map<string, Row>();
  for (const m of members) {
    const flows = flowsOf(m);
    if (!flows || m.scores?.kind !== "ok") continue;
    const scored = m.scores.scored;
    for (const [id, f] of Object.entries(flows)) {
      if (typeof f !== "object" || f === null) continue;
      let row = byId.get(id);
      if (!row) {
        row = { id, linkable: isFlowId(id), name: text(f.name) || id, kind: kindTag(f.kind, id), records: new Map(), subjects: new Map() };
        byId.set(id, row);
      }
      row.records.set(m.i, f);
      const subject = scored.flows?.[id];
      if (subject) row.subjects.set(m.i, subject);
    }
  }
  return [...byId.values()];
}

const pathFamily = (s: ScoredSubject | undefined): ScoredFamily | undefined => s?.families.find((f) => f.family === PATH_FAMILY);

function sortValue(row: Row, col: string): number | string | null {
  if (col === "name") return row.name;
  if (col === "kind") return KIND_ORDER.indexOf(row.kind);
  const m = col.match(MEMBER_COL_RE);
  if (!m) return null;
  const i = Number(m[1]);
  const what = m[2];
  const rec = row.records.get(i);
  if (what === "status") return rec ? (rec.status === "resolved" ? 0 : 1) : null;
  const subject = row.subjects.get(i);
  if (what === "family") return pathFamily(subject)?.score ?? null;
  if (what === "complexity") return subject?.complexity ?? null;
  if (what === ENGINE_B_COLUMN) return rec?.status === "resolved" ? engineTiming(rec, "B")?.seconds ?? null : null;
  const c = leafCell(flowLeavesOf(subject), DEFS.get(what), what, "page");
  return c.kind === "value" ? c.value : null;
}

const cmpText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Rows ordered by `sort`; rows with no value ('n/a', 'failed', not found, not measured) last in both directions. */
function sortRows(rows: Row[], sort: View["sort"]): Row[] {
  if (!sort) return rows;
  const keyed = rows.map((r) => ({ r, v: sortValue(r, sort.col) }));
  keyed.sort((a, b) => {
    const tie = cmpText(a.r.name, b.r.name) || cmpText(a.r.id, b.r.id);
    if (a.v === null || b.v === null) return a.v === b.v ? tie : a.v === null ? 1 : -1;
    const c = typeof a.v === "number" && typeof b.v === "number" ? a.v - b.v : cmpText(String(a.v), String(b.v));
    return (sort.dir === "desc" ? -c : c) || tie;
  });
  return keyed.map((k) => k.r);
}

function sortableCols(cols: Selection, members: Member[]): Set<string> {
  const s = new Set<string>(["name", "kind"]);
  for (const m of members) {
    s.add(`m${m.i}:status`);
    for (const l of cols.leaves) s.add(`m${m.i}:${l}`);
    if (cols.families) s.add(`m${m.i}:family`);
    if (cols.complexity) s.add(`m${m.i}:complexity`);
  }
  return s;
}

function parseSort(raw: string | undefined, allowed: Set<string>): View["sort"] {
  if (typeof raw !== "string") return null;
  const i = raw.lastIndexOf(":");
  const col = raw.slice(0, i);
  const dir = raw.slice(i + 1);
  if (i < 1 || (dir !== "asc" && dir !== "desc") || !allowed.has(col)) return null;
  return { col, dir };
}

// ---------- cells ----------

function SortTh({ col, sort, children, extra, form, className }: {
  col: string; sort: View["sort"]; children: React.ReactNode; extra?: React.ReactNode; form: string; className?: string;
}) {
  const active = sort?.col === col;
  const next = active && sort?.dir === "asc" ? "desc" : "asc";
  return (
    <th scope="col" aria-sort={active ? (sort?.dir === "asc" ? "ascending" : "descending") : "none"} data-sort-col={col} className={className}>
      <span className="th-line">
        <button type="submit" form={form} name="sort" value={`${col}:${next}`} className="sort-btn" autoFocus={active}>
          {children}
          <span className="sr-only">, sort {next === "asc" ? "ascending" : "descending"}</span>
        </button>
        {extra}
      </span>
    </th>
  );
}

/**
 * A value's card label: the shared .card-label (globals.css shows it on a card only), first in its cell.
 * Kept out of the "Download CSV" export (data-csv-skip), whose columns already carry the header's name.
 */
function CardLabel({ children }: { children: string }) {
  return (
    <span className="card-label" data-csv-skip>
      {children}
    </span>
  );
}

/** Why a member has no values in its group: the designed words, or null when it has scores with flows. */
function memberGap(m: Member): string | null {
  if (!m.snapshotId || m.scores === null) return "not crawled";
  if (m.scores.kind === "not-measured") return "not measured";
  if (m.scores.kind === "unsupported") return "re-measure needed";
  if (m.scores.kind !== "ok") return "unavailable";
  if (flowsErrorOf(m) !== null) return "flows not measured";
  return null;
}

/** Engine B's seconds at `m` (view 10c): the stored total to 0.1, relative-coloured by its within-set rank, or "engine B not measured". */
function EngineBCell({ rec, m, rowId, quantiles, label }: { rec: FlowRecord; m: Member; rowId: string; quantiles: FlowQuantiles | null; label: string }) {
  const t = engineTiming(rec, "B");
  if (!t) {
    return (
      <td data-member={m.name} data-mi={m.i} data-col={ENGINE_B_COLUMN} data-raw={ENGINE_B_MISSING_TEXT}>
        <CardLabel>{label}</CardLabel>
        <NoValue>{ENGINE_B_MISSING_TEXT}</NoValue>
      </td>
    );
  }
  const q = quantiles?.[ENGINE_B_SECONDS_KEY]?.[`${m.snapshotId}:${rowId}`];
  const valueText = `${totalText(t.seconds)} ${flowUnit(ENGINE_B_COLUMN, undefined)}`;
  return (
    <td data-member={m.name} data-mi={m.i} data-col={ENGINE_B_COLUMN} data-raw={t.seconds}>
      <CardLabel>{label}</CardLabel>
      <span className="cell-line">{typeof q === "number" ? <RelativeMark quantile={q}>{valueText}</RelativeMark> : <PlainValue>{valueText}</PlainValue>}</span>
    </td>
  );
}

/**
 * One member's cells of a row: status, then the chosen leaves. Each cell carries data-mi (the member's
 * index; flows.css shows one member at a time on a card) and starts with its card label, the column's
 * name (`labelOf`), which only a card shows.
 */
function MemberCells({ row, m, leaves, quantiles, labelOf }: {
  row: Row; m: Member; leaves: string[]; quantiles: FlowQuantiles | null; labelOf: (leafId: string) => string;
}) {
  const span = 1 + leaves.length;
  const gap = memberGap(m);
  const status = <CardLabel>{statusCardLabel(m.name)}</CardLabel>;
  if (gap !== null) {
    return (
      <td colSpan={span} data-member={m.name} data-mi={m.i} data-col="status" className="member-start">
        {status}
        <NoValue>{gap}</NoValue>
      </td>
    );
  }
  const rec = row.records.get(m.i);
  if (!rec) {
    return (
      <td colSpan={span} data-member={m.name} data-mi={m.i} data-col="status" className="member-start">
        {status}
        <NoValue>no record at this member</NoValue>
      </td>
    );
  }
  if (rec.status !== "resolved") {
    const why = Object.values(rec.leaves ?? {}).find((v) => typeof v?.error === "string")?.error;
    return (
      <td colSpan={span} data-member={m.name} data-mi={m.i} data-col="status" data-status="not-found" className="member-start">
        {status}
        <span className="cell-line">
          <FlowStatusBadge status="not-found" />
          {typeof why === "string" && <span className="cell-note flow-error">{why.slice(0, 160)}</span>}
        </span>
      </td>
    );
  }
  const scoredLeaves = flowLeavesOf(row.subjects.get(m.i));
  return (
    <>
      <td data-member={m.name} data-mi={m.i} data-col="status" data-status="resolved" className="member-start">
        {status}
        <FlowStatusBadge status="resolved" />
      </td>
      {leaves.map((leafId) => {
        if (leafId === ENGINE_B_COLUMN) {
          return <EngineBCell key={leafId} rec={rec} m={m} rowId={row.id} quantiles={quantiles} label={labelOf(leafId)} />;
        }
        const c = leafCell(scoredLeaves, DEFS.get(leafId), leafId, "page");
        const q = c.kind === "value" ? quantiles?.[`${leafId}@flow` as keyof FlowQuantiles]?.[`${m.snapshotId}:${row.id}`] : undefined;
        return (
          <td key={leafId} data-member={m.name} data-mi={m.i} data-col={leafId} data-raw={c.kind === "none" ? c.words : c.value}>
            <CardLabel>{labelOf(leafId)}</CardLabel>
            <LeafValue
              cell={c}
              unit={flowUnit(leafId, DEFS.get(leafId)?.unit)}
              quantile={q}
              value={c.kind === "value" && leafId === "path.seconds" ? totalText(c.value) : undefined}
              wholeTag={false}
            />
          </td>
        );
      })}
    </>
  );
}

function ScoreCells({ row, members, cols }: { row: Row; members: Member[]; cols: Selection }) {
  return (
    <>
      {members.flatMap((m) => {
        const gap = memberGap(m);
        const subject = row.subjects.get(m.i);
        const cells = [];
        if (cols.families) {
          cells.push(
            <td key={`f${m.i}`} data-member={m.name} data-mi={m.i} data-col="family:path" className="member-start">
              <CardLabel>{SCORE_CARD_LABELS.family}</CardLabel>
              {gap !== null ? <NoValue>{gap}</NoValue> : <FamilyValue fam={pathFamily(subject)} />}
            </td>,
          );
        }
        if (cols.complexity) {
          cells.push(
            <td key={`c${m.i}`} data-member={m.name} data-mi={m.i} data-col="complexity" className={cols.families ? undefined : "member-start"}>
              <CardLabel>{SCORE_CARD_LABELS.complexity}</CardLabel>
              {gap !== null ? <NoValue>{gap}</NoValue> : <ComplexityValue subject={subject ?? null} />}
            </td>,
          );
        }
        return cells;
      })}
    </>
  );
}

// ---------- the page ----------

/** The page's back link (pass 1: one back link replaces the breadcrumb): the set. */
function Crumbs({ set }: { set: SetViewports }) {
  return <BackLink href={`/sets/${encodeURIComponent(set.id)}`} label={`${set.target} · ${set.role}`} />;
}

function readSet(setId: string): SetViewports | "unreadable" | null {
  if (!isSetId(setId)) return null;
  try {
    return loadSetViewports(setId);
  } catch (e) {
    if (e instanceof NotFoundError) return null;
    return "unreadable";
  }
}

export default async function FlowsTable({ params, searchParams }: { params: Promise<{ setId: string }>; searchParams: Promise<SearchParams> }) {
  const { setId } = await params;
  const sp = await searchParams;
  const set = readSet(setId);
  if (set === null) notFound();
  if (set === "unreadable") {
    return (
      <>
        <h1 id="page-title">Could not read this crawl set</h1>
        <section className="panel" aria-label="Error">
          <p className="job-message">Its set file (set.json) could not be read, so its flows cannot be listed. Nothing was changed.</p>
          <div className="job-actions">
            <a className="btn" href={flowsPath(setId)}>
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

  // URL state, each value checked before use.
  const curvesList = readCurves();
  const curves = curvesParam(first(sp.curves), curvesList);
  const cols = parseCols(first(sp.cols), FAMILIES) ?? DEFAULT_SELECTION;
  const tabs = set.viewports.length > MAX_SIDE_BY_SIDE;
  // Read at every member count: above five it picks the one member rendered; at five or fewer it picks the
  // member the phone layout shows (mobile addendum 6.1), the first in set order when the URL names none.
  const memberIndex = phoneMember(first(sp.member), set.viewports.length);

  // Members: every viewport side by side, or only the selected tab. Scores are read for shown members only.
  const all: Member[] = set.viewports.map((v, i) => ({
    i, name: v.name, viewportClass: v.class, size: `${v.width}×${v.height}`,
    snapshotId: v.snapshotId && isSnapshotId(v.snapshotId) ? v.snapshotId : null, scores: null,
  }));
  const members = tabs ? all.filter((m) => m.i === memberIndex) : all;
  for (const m of members) if (m.snapshotId) m.scores = readScores(m.snapshotId, curves as CurvesSelection);

  const view: View = {
    curves, cols, sort: parseSort(first(sp.sort), sortableCols(cols, members)), group: first(sp.group) === "kind", auto: first(sp.auto) === "1",
    member: memberIndex, page: Math.max(1, intParam(first(sp.page), 100_000, 1)),
    all: first(sp.view) === "all" || TABLE_PARAMS.some((k) => first(sp[k]) !== undefined),
  };

  // Within-set quantiles, once per viewport class shown.
  const quantiles = new Map<ViewportClass, FlowQuantiles | null>();
  let quantilesFailed = false;
  for (const m of members) {
    if (m.scores?.kind !== "ok" || quantiles.has(m.viewportClass)) continue;
    try {
      quantiles.set(m.viewportClass, flowQuantiles(set.id, { viewportClass: m.viewportClass }));
    } catch {
      quantiles.set(m.viewportClass, null);
      quantilesFailed = true;
    }
  }

  const allRows = rowsOf(members);
  const autoCount = allRows.filter((r) => r.kind === "auto").length;
  const declaredCount = allRows.length - autoCount;
  const listed = sortRows(view.auto ? allRows : allRows.filter((r) => r.kind !== "auto"), view.sort);
  const pages = Math.max(1, Math.ceil(listed.length / FLOWS_PAGE_SIZE));
  const page = Math.min(view.page, pages);
  const rows = listed.slice((page - 1) * FLOWS_PAGE_SIZE, page * FLOWS_PAGE_SIZE);

  const measured = members.filter((m) => m.scores?.kind === "ok");
  const notMeasured = members.filter((m) => m.scores?.kind === "not-measured");
  const failedFlows = measured.filter((m) => flowsErrorOf(m) !== null);
  const flowsMeasured = measured.filter((m) => flowsErrorOf(m) === null);
  const stale: StaleReason | null = measured.map((m) => (m.scores?.kind === "ok" ? m.scores.scored.stale : null)).find((s) => s) ?? null;
  const firstOk = measured[0]?.scores;
  const selectedCurves = firstOk
    ? selectedCurvesOf(firstOk, curves, curvesList)
    : curves === "current"
      ? curvesList.names.find((c) => c.current)?.name ?? "none"
      : curves;
  const scoredCurves = firstOk?.kind === "ok" && !firstOk.curvesFailed ? firstOk.scored.curves : null;
  const curvesFailed = measured.some((m) => m.scores?.kind === "ok" && m.scores.curvesFailed);

  const leafCols = FAMILIES.flatMap((f) => f.leaves.filter((l) => view.cols.leaves.includes(l.id)).map((l) => l.id));
  const scorePerMember = (view.cols.families ? 1 : 0) + (view.cols.complexity ? 1 : 0);
  const totalCols = 2 + members.length * (1 + leafCols.length) + members.length * scorePerMember;
  /**
   * A member's leaf column is "score" when the selected curves calibrate it there, else "relative" when it
   * is coloured by quantile. Engine B's column is never "score" (it is not a leaf and has no curve), and
   * is "relative" only when its class has engine B ranks (an older measure has none, so nothing is coloured).
   */
  const columnTag = (m: Member, leafId: string): "score" | "relative" | null => {
    if (leafId === ENGINE_B_COLUMN) return quantiles.get(m.viewportClass)?.[ENGINE_B_SECONDS_KEY] ? "relative" : null;
    return rows.some((r) => flowLeavesOf(r.subjects.get(m.i)).get(leafId)?.calibration === "calibrated")
      ? "score"
      : quantiles.get(m.viewportClass)
        ? "relative"
        : null;
  };
  /** A member's seconds label for `engine` (flowTimingLabel over its first timing by that engine), or null when it has none. */
  const secondsLabel = (m: Member, engine: "A" | "B"): string | null => {
    if (m.scores?.kind !== "ok") return null;
    const raw = m.scores.scored.raw;
    for (const f of Object.values(flowsOf(m) ?? {})) {
      const t = engineTiming(f, engine);
      if (t) return flowTimingLabel(raw, t);
    }
    return null;
  };
  const quantileN = new Set([...quantiles.values()].flatMap((q) => (q ? Object.values(q).flatMap((byKey) => Object.keys(byKey)) : []))).size;
  const keep = Object.fromEntries([...queryOf(view, { page: 1 }).entries()].filter(([k]) => k !== "cols"));
  const detailQuery = view.curves !== "current" ? `?curves=${encodeURIComponent(view.curves)}` : "";

  // ---- the phone layout's parts (mobile addendum 1.7 and 6.1) ----
  const shown = all[memberIndex] ?? null;
  /** The set's identity line: in the View options body on the full table, under the ranked rows on the first view. */
  const identity = (
    <p className="muted flows-identity" data-identity>
      {set.target} · {set.role} · <span className="mono">{set.id}</span>
    </p>
  );
  const optionsSummary = viewOptionsSummary([
    `${set.target} · ${set.role}`,
    shown ? `${shown.name} ${shown.size}` : "",
    selectedCurves === "none" ? "none (uncalibrated)" : selectedCurves,
    PRESETS.find((p) => p.id === presetOf(view.cols, PRESETS))?.label ?? "Custom",
  ]);
  /** The sort carried to member `i`'s tab: the same column at that member (name and kind unchanged). */
  const sortAt = (i: number): View["sort"] => {
    const mc = view.sort?.col.match(MEMBER_COL_RE);
    return view.sort && mc ? { col: `m${i}:${mc[2]}`, dir: view.sort.dir } : view.sort;
  };
  /** The sort select's entries: the name, the kind, then the shown member's columns, each both ways. */
  const sortOptions = (
    [
      ["name", "Flow", "name"],
      ["kind", "Kind", "kind"],
      ...(shown && members.some((m) => m.i === shown.i)
        ? ([
            [`m${shown.i}:status`, "Status", "status"],
            ...leafCols.map((l) => [`m${shown.i}:${l}`, flowColumnLabel(l), "value"]),
            ...(view.cols.families ? [[`m${shown.i}:family`, "Path cost", "value"]] : []),
            ...(view.cols.complexity ? [[`m${shown.i}:complexity`, "Complexity", "value"]] : []),
          ] as const)
        : []),
    ] as ReadonlyArray<readonly [string, string, "name" | "kind" | "status" | "value"]>
  ).flatMap(([col, name, kind]) =>
    (["asc", "desc"] as const).map((dir) => ({ value: `${col}:${dir}`, label: sortOptionLabel(kind, name, dir) })),
  );

  const groups: { kind: KindTag; rows: Row[] }[] = view.group
    ? KIND_ORDER.map((k) => ({ kind: k, rows: rows.filter((r) => r.kind === k) })).filter((g) => g.rows.length > 0)
    : [];

  /** Each shown member's card labels, one per chosen column (the header's name, unit and tag). */
  const cardLabels = new Map(
    members.map((m) => [m.i, new Map(leafCols.map((leafId) => [leafId, flowCardLabel(leafId, DEFS.get(leafId)?.unit, columnTag(m, leafId))]))]),
  );

  // One render of the rows: a table row at 721 px and wider, a card at 720 px and under (.card-table). On a
  // card the name and the kind tag share line 1 (the tag in the name cell is shown on cards only; the Kind
  // cell only in the table), the id is line 2, then the shown member's status, its values, then Scores.
  const renderRow = (r: Row) => (
    <tr key={r.id} data-flow-id={r.id} data-kind={r.kind}>
      <th scope="row" className="route-cell flow-name card-head">
        {r.linkable ? <a href={flowHref(set.id, r.id, detailQuery)}>{r.name}</a> : r.name}{" "}
        <span className="flow-kind-card" data-csv-skip>
          <FlowKindTag kind={r.kind} />
        </span>
        <span className="flow-id mono">{r.id}</span>
      </th>
      <td data-col="kind">
        <FlowKindTag kind={r.kind} />
      </td>
      {members.map((m) => (
        <MemberCells
          key={m.i}
          row={r}
          m={m}
          leaves={leafCols}
          quantiles={quantiles.get(m.viewportClass) ?? null}
          labelOf={(leafId) => cardLabels.get(m.i)?.get(leafId) ?? flowColumnLabel(leafId)}
        />
      ))}
      {scorePerMember > 0 && <ScoreCells row={r} members={members} cols={view.cols} />}
    </tr>
  );

  const noRelative = quantilesFailed
    ? "No relative colour: the scores of this crawl set's members could not be read, so there is no within-set quantile. Reload to try again."
    : "No relative colour: no flow of this crawl set has a value to rank yet.";

  // ---- the first view (option C): the verdict and the ranked cards, over every member ----
  for (const m of all) if (m.snapshotId && m.scores === null) m.scores = readScores(m.snapshotId, curves as CurvesSelection);
  const rankedMembers = all.filter((m) => memberGap(m) === null);
  const firstMember = rankedMembers[0] ?? null;
  const firstQuantiles = (() => {
    if (!firstMember) return null;
    if (quantiles.has(firstMember.viewportClass)) return quantiles.get(firstMember.viewportClass) ?? null;
    try {
      return flowQuantiles(set.id, { viewportClass: firstMember.viewportClass });
    } catch {
      return null;
    }
  })();
  const declared = rowsOf(all).filter((r) => r.kind !== "auto");
  const autoAll = rowsOf(all).length - declared.length;
  const secondsAt = (r: Row, m: Member | null): number | null => {
    const rec = m ? r.records.get(m.i) : undefined;
    if (!m || !rec || rec.status !== "resolved") return null;
    const c = leafCell(flowLeavesOf(r.subjects.get(m.i)), DEFS.get("path.seconds"), "path.seconds", "page");
    return c.kind === "value" ? c.value : null;
  };
  const quintileAt = (r: Row, leafId: string): number | null => {
    if (!firstMember) return null;
    const q = firstQuantiles?.[`${leafId}@flow` as keyof FlowQuantiles]?.[`${firstMember.snapshotId}:${r.id}`];
    return typeof q === "number" ? quintileBin(q) : null;
  };
  // Costliest first by engine A seconds at the first member; flows with no seconds there keep their order after them.
  const ranked = declared
    .map((r) => ({ r, sec: secondsAt(r, firstMember) }))
    .sort((a, b) => (a.sec === null ? (b.sec === null ? 0 : 1) : b.sec === null ? -1 : b.sec - a.sec))
    .map((x) => x.r);
  const statusAt = (r: Row, m: Member): "resolved" | "not-found" | "gap" => {
    if (memberGap(m) !== null) return "gap";
    const rec = r.records.get(m.i);
    return !rec ? "gap" : rec.status === "resolved" ? "resolved" : "not-found";
  };
  const verdictRows: FlowVerdictRow[] = ranked.map((r) => ({
    name: r.name,
    statuses: rankedMembers.filter((m) => r.records.has(m.i)).map((m) => ({ member: m.name, resolved: r.records.get(m.i)?.status === "resolved" })),
    seconds: secondsAt(r, firstMember),
    quintile: quintileAt(r, "path.seconds"),
  }));
  const verdict = flowsVerdict(verdictRows, firstMember?.name ?? null, autoAll);
  /** The route path of a flow: the routes its steps pass through at the first member that reached it. */
  const routePath = (r: Row): string[] => {
    for (const m of rankedMembers) {
      const rec = r.records.get(m.i);
      const states = m.scores?.kind === "ok" ? (m.scores.scored.states as Record<string, { route?: unknown } | undefined>) : null;
      const steps = rec?.status === "resolved" && Array.isArray(rec.path?.steps) ? rec.path.steps : null;
      if (!states || !steps || steps.length === 0) continue;
      const ids = [steps[0].from, ...steps.map((st) => st.to)].filter((x): x is string => typeof x === "string");
      const routes = ids.map((sid) => text(states[sid]?.route) || "?");
      return routes.filter((x, k) => k === 0 || x !== routes[k - 1]);
    }
    return [];
  };
  const whyNot = (r: Row): string | null => {
    for (const m of rankedMembers) {
      const rec = r.records.get(m.i);
      if (rec && rec.status !== "resolved") {
        const why = Object.values(rec.leaves ?? {}).find((v) => typeof v?.error === "string")?.error;
        if (typeof why === "string") return `${m.name}: ${why.slice(0, 160)}`;
      }
    }
    return null;
  };
  // A member whose whole flows pass failed: the same panel on both views.
  const failedPanels = failedFlows.map((m) => {
    const c = flowsErrorClass(flowsErrorOf(m));
    return (
      <section key={m.i} className="panel flows-error" aria-labelledby={`flows-error-${m.i}`} data-flows-error={c.cls} data-member={m.name}>
        <h2 id={`flows-error-${m.i}`} className="section-heading">
          Flows not measured · {m.name}
        </h2>
        <p>
          <strong>{c.title}.</strong> {c.text}
        </p>
        <p className="muted">
          Re-measure with <code>ariadne measure {set.id}</code>; if it repeats, the measure log has the details.
        </p>
      </section>
    );
  });
  const tableHref = hrefOf(set.id, view, { all: true });
  const firstViewHref = `${flowsPath(set.id)}${view.curves !== "current" ? `?curves=${encodeURIComponent(view.curves)}` : ""}`;

  return (
    <>
      <Crumbs set={set} />
      <div className="title-row">
        <h1 id="page-title">Flows · {listed.length}</h1>
        {stale && <StaleBadge reason={stale} remeasure />}
      </div>
      <SetTabs setId={set.id} target={set.target} here="flows" />

      <div className="view-bar flows-view-bar">
        <span />
        <nav className="view-switch" aria-label="Flows view">
          <a href={firstViewHref} aria-current={view.all ? undefined : "page"} data-view="ranked">
            Ranked
          </a>
          <a href={tableHref} aria-current={view.all ? "page" : undefined} data-view="all">
            Full table
          </a>
        </nav>
      </div>
      {flowsMeasured.length > 0 || view.all ? <Verdict v={verdict} label="Flows verdict" /> : null}

      {!view.all && (
        <>
          {notMeasured.length > 0 && (
            <p className="notice" role="note" data-not-measured data-page-state="not-measured">
              Not measured yet: {notMeasured.map((m) => m.name).join(", ")}. Run <code>ariadne measure {set.id}</code>, then reload.
            </p>
          )}
          {failedPanels}
          {rankedMembers.length === 0 ? (
            failedFlows.length === 0 && (
              <p className="empty panel" data-no-flows>
                No flows to list: no member of this crawl set has been measured.
              </p>
            )
          ) : ranked.length === 0 ? (
            <p className="empty panel" data-no-flows>
              No declared flows to rank. Accept a suggestion or add one to the measure config; the full table lists the auto flows.
            </p>
          ) : (
            <div className="md flows-md">
            <section className="list" aria-labelledby="ranked-heading" data-ranked-flows>
              <h2 id="ranked-heading" className="section-head">
                Costliest first <span className="muted">engine A seconds at {firstMember?.name} · ✓ reached, ✗ not found, per viewport</span>
              </h2>
              <ol className="rows flow-rows">
                {ranked.map((r) => {
                  const fails = all.filter((m) => statusAt(r, m) === "not-found").map((m) => m.name);
                  const reached = all.filter((m) => statusAt(r, m) === "resolved").length;
                  const sec = secondsAt(r, firstMember);
                  const steps = (() => {
                    const leaves = flowLeavesOf(firstMember ? r.subjects.get(firstMember.i) : undefined);
                    const c = leafCell(leaves, DEFS.get("path.steps"), "path.steps", "page");
                    return c.kind === "value" ? c.value : null;
                  })();
                  const sub = [
                    reached === 0 ? "never reached" : fails.length > 0 ? `fails on ${listWords(fails)}` : "reached on every viewport",
                    steps !== null ? `${steps} ${steps === 1 ? "step" : "steps"}` : null,
                    sec !== null ? `${totalText(sec)} s` : null,
                  ].filter(Boolean);
                  return (
                    <li key={r.id} className="flow-row" data-flow-row={r.id}>
                      <SheetLink name="flow" k={r.id} className="row">
                        <span className="row-text">
                          <span className="row-title">{r.name}</span>
                          {" "}
                          <span className="vp-strip" data-vp-strip>
                            {all.map((m) => {
                              const st = statusAt(r, m);
                              return (
                                <span key={m.i} className="vp-check" data-status={st} data-member={m.name}>
                                  {st !== "gap" && <Icon name={st === "resolved" ? "check" : "x"} />}
                                  {m.name}
                                  <span className="sr-only">: {st === "resolved" ? "reached" : st === "not-found" ? "not found" : memberGap(m) ?? "no record"};</span>{" "}
                                </span>
                              );
                            })}
                          </span>
                          {" "}
                          <span className="row-sub">{sub.join(" · ")}</span>
                        </span>
                        <span className="row-trail" aria-hidden="true">
                          <Icon name="chevron-right" size={18} />
                        </span>
                      </SheetLink>
                    </li>
                  );
                })}
              </ol>
            </section>
            <Sheet
              name="flow"
              label="Flow"
              dock
              entries={ranked.map((r) => {
                  const path = routePath(r);
                  const why = whyNot(r);
                  const rec = firstMember ? r.records.get(firstMember.i) : undefined;
                  const leaves = flowLeavesOf(firstMember ? r.subjects.get(firstMember.i) : undefined);
                  return { key: r.id, title: r.name, body: (
                    <article className="flow-sheet" data-flow-card={r.id}>
                      <p className="card-sub mono">
                        {r.id} · {r.kind}
                      </p>
                      {path.length > 0 && (
                        <p className="route-path" data-route-path>
                          <span className="sr-only">Route path: </span>
                          {path.join(" → ")}
                        </p>
                      )}
                      <ul className="vp-checks" aria-label="Status per viewport">
                        {all.map((m) => {
                          const st = statusAt(r, m);
                          return (
                            <li key={m.i} className="vp-check" data-status={st} data-member={m.name}>
                              {st !== "gap" && <Icon name={st === "resolved" ? "check" : "x"} />}
                              {m.name}
                              <span className="sr-only">: {st === "resolved" ? "reached" : st === "not-found" ? "not found" : memberGap(m) ?? "no record"}</span>
                            </li>
                          );
                        })}
                      </ul>
                      {firstMember && rec?.status === "resolved" && (
                        <p className="chip-row">
                          <span className="muted">{firstMember.name}</span>
                          {CARD_LEAVES.map((leafId) => {
                            const c = leafCell(leaves, DEFS.get(leafId), leafId, "page");
                            const q = quintileAt(r, leafId);
                            return c.kind === "value" ? (
                              <span key={leafId} className="q-chip" data-leaf={leafId}>
                                {q !== null && <span className="q-tag">Q{q}</span>}
                                <span>
                                  {leafId === "path.seconds" ? totalText(c.value) : c.value} {flowUnit(leafId, DEFS.get(leafId)?.unit)}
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
                      )}
                      {why && (
                        <p className="flow-why" data-flow-why>
                          <Icon name="x" /> Not found at {why}
                        </p>
                      )}
                      {r.linkable && (
                        <p className="item-action">
                          <a className="btn btn-solid" href={flowHref(set.id, r.id, detailQuery)} data-open-flow={r.id}>
                            Open flow<span className="sr-only"> {r.name}</span>
                          </a>
                        </p>
                      )}
                    </article>
                  ) };
                })}
            />
            </div>
          )}
          {identity}
          <p className="more-link">
            <a className="btn" href={tableHref} data-full-table>
              <Icon name="table" />
              Full table
            </a>{" "}
            <span className="muted">curves, auto flows, group by kind, columns</span>
          </p>
          <div className="export-bar">
            <CopyLink />
          </div>
        </>
      )}

      {view.all && (<>
      <section className="context-bar panel" aria-label="View options and legend">
        <details className="view-options">
          <summary>
            <span className="view-options-label">View options</span>{" "}
            <span className="view-options-summary">{optionsSummary}</span>
          </summary>
          <div className="view-options-body">
        {identity}
        {/* Member tabs: above five members at every width (one member rendered), as before; at five or
            fewer in the phone layout only (data-phone-only), choosing the member a card shows. */}
        <nav className="member-tabs" aria-label="Members" data-phone-only={tabs ? undefined : ""}>
          <ul>
            {all.map((m) => (
              <li key={m.i}>
                <a
                  className="tab"
                  href={hrefOf(set.id, view, { member: m.i, page: 1, sort: tabs ? null : sortAt(m.i) })}
                  aria-current={m.i === memberIndex ? "page" : undefined}
                  data-member={m.name}
                >
                  {m.name} {m.size}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <form method="get" action={flowsPath(set.id)} className="view-form">
          <Hidden v={view} omit={["curves", "group", "auto", "page"]} />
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
            <input type="checkbox" name="auto" value="1" defaultChecked={view.auto} data-auto-toggle />
            Include auto flows ({autoCount})
          </label>
          <label className="radio">
            <input type="checkbox" name="group" value="kind" defaultChecked={view.group} />
            Group by kind
          </label>
          <button type="submit" className="btn">
            Apply
          </button>
        </form>
        {flowsMeasured.length > 0 && (
          // Keyed by the selection, so a new choice remounts the picker closed with a fresh draft.
          <ColumnPicker
            key={serializeCols(view.cols)}
            families={FAMILIES}
            presets={PRESETS}
            selection={view.cols}
            action={flowsPath(set.id)}
            keep={keep}
            identity={{ label: "Flow", columns: "name, id, kind; and each member's status" }}
            memberGroups={members.length}
          />
        )}
          </div>
        </details>
        {flowsMeasured.length > 0 && (
          <ScoreScale
            relativeTitle={RELATIVE_EACH_VIEWPORT_TITLE}
            relativeOver={quantileN > 0 ? `each member's viewport class · whole flow · ${plural(quantileN, "flow")} ranked` : null}
            noRelative={noRelative}
            curves={scoredCurves}
          />
        )}
      </section>

      {notMeasured.length > 0 && (
        <p className="notice" role="note" data-not-measured data-page-state="not-measured">
          Not measured yet: {notMeasured.map((m) => m.name).join(", ")}. Run <code>ariadne measure {set.id}</code>, then reload.
        </p>
      )}
      {failedPanels}
      {curvesFailed && (
        <p className="notice" role="note" data-curves-failed data-page-state="curves-failed">
          Could not read the selected scoring curves, so every value is shown uncalibrated.
        </p>
      )}
      {curvesList.unavailable && (
        <p className="notice" role="note">
          Could not list the scoring curves.
        </p>
      )}
      {flowsMeasured.length > 0 && declaredCount === 0 && (
        <p className="notice" role="note" data-no-declared>
          No flows declared for this target yet. Accept a suggestion or add one to the measure config.
        </p>
      )}

      {/* The sort buttons in the headers submit this form (form="sort-form"), keeping the other parameters. */}
      <form id="sort-form" method="get" action={flowsPath(set.id)} hidden>
        <Hidden v={view} omit={["sort", "page"]} />
      </form>

      {flowsMeasured.length === 0 ? (
        failedFlows.length === 0 && (
          <p className="empty panel" data-no-flows>
            No flows to list: no member of this crawl set has been measured.
          </p>
        )
      ) : rows.length === 0 ? (
        <p className="empty panel" data-no-flows>
          {view.auto ? "This crawl set has no flows." : "No declared flows to list. Turn on “Include auto flows” to see the auto flows."}
        </p>
      ) : (
        <>
        {/* The phone layout's sort (the headers' sort buttons are out of it): the shown member's columns. */}
        <form method="get" action={flowsPath(set.id)} className="sort-select flows-sort" data-sort-select>
          <Hidden v={view} omit={["sort", "page"]} />
          <label>
            Sort by
            <select name="sort" defaultValue={view.sort ? `${view.sort.col}:${view.sort.dir}` : ""} autoFocus={view.sort !== null}>
              <option value="">{SORT_NONE_LABEL}</option>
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
        <ExportBar tableId="flows-table" name={[set.target, set.role, "flows"]} what="flows table" pages={pages} page={page} />
        <div className="table-scroll states-scroll" role="region" aria-labelledby="flows-caption" tabIndex={0}>
          <table className="facts states-table flows-table card-table" id="flows-table" data-phone-member={memberIndex}>
            <caption id="flows-caption">
              {plural(listed.length, "flow")}
              {members.map((m) => (
                <span key={m.i} data-mi={m.i}>
                  {" · "}
                  {m.name} {m.size}
                </span>
              ))}
              {pages > 1 && ` · page ${page} of ${pages}`}
            </caption>
            <colgroup span={2} />
            {members.map((m) => (
              <colgroup key={m.i} span={1 + leafCols.length} />
            ))}
            {scorePerMember > 0 && <colgroup span={members.length * scorePerMember} />}
            <thead>
              <tr className="group-head">
                <th scope="colgroup" colSpan={2}>
                  Flow
                </th>
                {members.map((m) => (
                  <th key={m.i} scope="colgroup" colSpan={1 + leafCols.length} data-member={m.name} className="member-start">
                    {m.name} {m.size}
                  </th>
                ))}
                {scorePerMember > 0 && (
                  <th scope="colgroup" colSpan={members.length * scorePerMember} className="member-start">
                    Scores
                  </th>
                )}
              </tr>
              <tr>
                <SortTh col="name" sort={view.sort} form="sort-form">
                  Flow
                </SortTh>
                <SortTh col="kind" sort={view.sort} form="sort-form">
                  Kind
                </SortTh>
                {members.flatMap((m) => [
                  <SortTh key={`${m.i}:status`} col={`m${m.i}:status`} sort={view.sort} form="sort-form" className="member-start">
                    Status<span className="sr-only"> at {m.name}</span>
                  </SortTh>,
                  ...leafCols.map((leafId) => {
                    const tag = columnTag(m, leafId);
                    const label = leafId === "path.seconds" ? secondsLabel(m, "A") : leafId === ENGINE_B_COLUMN ? secondsLabel(m, "B") : null;
                    return (
                      <SortTh
                        key={`${m.i}:${leafId}`}
                        col={`m${m.i}:${leafId}`}
                        sort={view.sort}
                        form="sort-form"
                        extra={
                          <>
                            {DEFS.has(leafId) && leafId !== "path.seconds" && <span className="unit">{DEFS.get(leafId)?.unit}</span>}
                            {tag && (
                              <span className={`tag tag-${tag}`} data-tag={tag}>
                                {tag}
                              </span>
                            )}
                            {label && (
                              <span className="th-note" data-seconds-label>
                                {label}
                              </span>
                            )}
                          </>
                        }
                      >
                        {flowColumnLabel(leafId)}
                        <span className="sr-only"> at {m.name}</span>
                      </SortTh>
                    );
                  }),
                ])}
                {scorePerMember > 0 &&
                  members.flatMap((m) => [
                    ...(view.cols.families
                      ? [
                          <SortTh key={`${m.i}:family`} col={`m${m.i}:family`} sort={view.sort} form="sort-form" className="member-start">
                            Path cost · {m.name}
                          </SortTh>,
                        ]
                      : []),
                    ...(view.cols.complexity
                      ? [
                          <SortTh key={`${m.i}:complexity`} col={`m${m.i}:complexity`} sort={view.sort} form="sort-form">
                            Complexity · {m.name}
                          </SortTh>,
                        ]
                      : []),
                  ])}
              </tr>
            </thead>
            {view.group ? (
              groups.map((g) => (
                <tbody key={g.kind} data-kind-group={g.kind}>
                  <tr className="group-row card-band">
                    <th scope="rowgroup" colSpan={totalCols}>
                      {g.kind} <span className="count">· {plural(g.rows.length, "flow")}</span>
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
        </>
      )}
      {pages > 1 && (
        <nav className="pager" aria-label="Pages">
          <span>
            Flows {(page - 1) * FLOWS_PAGE_SIZE + 1}–{Math.min(page * FLOWS_PAGE_SIZE, listed.length)} of {listed.length}
          </span>
          {page > 1 && (
            <a className="btn" href={hrefOf(set.id, view, { page: page - 1 })}>
              Previous page
            </a>
          )}
          {page < pages && (
            <a className="btn" href={hrefOf(set.id, view, { page: page + 1 })}>
              Next page
            </a>
          )}
        </nav>
      )}
      </>)}
    </>
  );
}
