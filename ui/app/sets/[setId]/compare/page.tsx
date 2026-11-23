// /sets/[setId]/compare: Viewport compare (G1 brief view 3b; ui-viewport-compare). The same route side
// by side at every member of a crawl set: one column per member in set order, rows are leaves.
//
//   ?snapshot=<snapshotId>&state=<stateId>   the state this view starts from (its member is "from here")
//   &scope=page  &curves=<name>  &cols=...   shared with the States table and State detail
//   &pick.<snapshotId>=<stateId>             a several-matches column's chosen state (shareable)
//
// "Same route" is route + sorted dialogs + sorted selected tabs (src/measure/same-route.ts), answered
// by the read library's sameRoute through loadSwitcher (ui/lib/same-route.ts), the ViewportSwitcher's
// own data: each column is one switcher entry, and its no-match, not-crawled, unreadable and chooser
// states are the switcher's components (SwitcherEntryView). A route can render differently per
// viewport, so the view says "same route", never "same state".
//
// No cross-viewport arithmetic: no deltas, no combined scale. Relative colour is leafQuantiles for each
// column's own viewport class (quantiles are within class), and the legend says "relative within each
// viewport"; calibrated leaves under the selected curves show the score pill. Nothing here computes a
// score or a quantile, and nothing is written.
//
// Every id and parameter is checked before use and never echoed: the set, snapshot and state ids by
// their validators and then by sameRoute (an unknown set, a snapshot outside the set, or a state not
// in it is the 404 page); scope and curves against fixed lists; cols by parseCols; a pick only when it
// is one of that column's same-route states. Crawled text (routes, titles, dialog and tab names) is
// rendered as React text nodes; no crawled URL is shown.
//
// Per request: set.json (loadSetViewports, inside loadSwitcher), each member's graph.json bytes once
// for sameRoute (parsed states cached by content hash), a member graph parse only for a chooser's labels
// (several matches) or a state title when its member has no scores, then per shown column loadScores
// (scored result cached by scores.json hash and curves) and leafQuantiles once per viewport class
// (cached by the class members' scores.json hashes).
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  isSetId, isSnapshotId, isStateId, LEAF_REGISTRY, leafQuantiles, loadGraph, stateCoverage,
  type CurvesSelection, type LeafDef, type LeafQuantiles, type ScoredSubject, type StaleReason, type ViewportClass,
} from "@/lib/read";
import { familiesOf, parseCols, presetsFor, serializeCols, type ColumnFamily, type Selection } from "@/lib/columns";
import { compareHref, compareParams, comparePath } from "@/lib/compare-url";
import { text } from "@/lib/format";
import { leafCell, leavesOf, type LeafCell } from "@/lib/leaf-cells";
import { loadSwitcher } from "@/lib/same-route";
import { SCOPE_LABEL, shortName, unitWord, viewQuery, type Scope } from "@/lib/score-words";
import { curvesParam, readCurves, readScores, selectedCurves, type ScoresRead } from "@/lib/scores-view";
import { entryKind, HELPER_TEXT, stateHref, type EntryKind } from "@/lib/switcher";
import { CoverageLabel, NotMeasuredBadge, StaleBadge } from "../../../components/Badges";
import { ColumnPicker } from "../../../components/ColumnPicker";
import { ComplexityValue, FamilyValue, LeafValue } from "../../../components/LeafCells";
import { RELATIVE_EACH_VIEWPORT_TITLE, ScoreScale } from "../../../components/ScoreScale";
import { ScreenshotThumb } from "../../../components/ScreenshotThumb";
import { SwitcherEntryView, type SwitcherEntry, type SwitcherMatch } from "../../../components/ViewportSwitcher";
import "../../../components/ViewportSwitcher.css";
import "../../../snapshots/[id]/states/states-table.css";
import "./compare.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Viewport compare · Ariadne" };

type SearchParams = Record<string, string | string[] | undefined>;
type Coverage = "complete" | "partial" | "unexplored";

const FAMILIES: ColumnFamily[] = familiesOf(LEAF_REGISTRY.leaves);
const PRESETS = presetsFor(FAMILIES);
const DEFAULT_SELECTION = PRESETS[0].selection as Selection;
const DEFAULT_COLS = serializeCols(DEFAULT_SELECTION);
const DEFS = new Map<string, LeafDef>(LEAF_REGISTRY.leaves.filter((d) => d.level === "state").map((d) => [d.id, d]));
const COVERAGES: readonly Coverage[] = ["complete", "partial", "unexplored"];

const first = (v: string | string[] | undefined): string | undefined => (typeof v === "string" ? v : Array.isArray(v) ? v[0] : undefined);
const asCoverage = (v: unknown): Coverage | null => (COVERAGES.includes(v as Coverage) ? (v as Coverage) : null);

// ---------- columns ----------

/** What a column shows about its state, from its scores (or its graph when the member has none). */
interface Shown {
  stateId: string;
  route: string;
  title: string;
  coverage: Coverage | null;
  scores: ScoresRead;
  /** The scored subject at the selected scope; null when the member (or this state) is not measured. */
  subject: ScoredSubject | null;
  leaves: ReturnType<typeof leavesOf>;
  stale: StaleReason | null;
}

interface Column {
  entry: SwitcherEntry;
  kind: EntryKind;
  /** The state the column shows: the origin, the one match, or the pick among several; null otherwise. */
  shown: Shown | null;
  /** Several matches: the chooser's options, each linking to this view with that state picked. */
  options: SwitcherMatch[];
}

/** A state's route, title and coverage from its member's graph, for a member with no scores (one parse). */
function fromGraph(snapshotId: string, stateId: string): { route: string; title: string; coverage: Coverage | null } {
  try {
    const states = loadGraph(snapshotId).states;
    const s = Array.isArray(states) ? states.find((x) => typeof x === "object" && x !== null && x.id === stateId) : undefined;
    if (!s) return { route: "", title: "", coverage: null };
    return {
      route: text(s.route),
      title: text(s.title),
      coverage: stateCoverage({ explored: s.explored === true, actionsCapped: Number(s.actionsCapped) || 0, depthCapped: s.depthCapped === true }),
    };
  } catch {
    return { route: "", title: "", coverage: null };
  }
}

function shownState(snapshotId: string, stateId: string, scope: Scope, curves: string, fallbackTitle: string): Shown {
  const scores = readScores(snapshotId, curves as CurvesSelection);
  const scored = scores.kind === "ok" ? scores.scored : null;
  const entry = scored && Object.hasOwn(scored.states, stateId) ? scored.states[stateId] : null;
  const subject = (entry?.[scope] ?? null) as ScoredSubject | null;
  const facts = entry
    ? { route: text(entry.route), title: text(entry.title), coverage: asCoverage(entry.coverage) }
    : fromGraph(snapshotId, stateId);
  return {
    stateId,
    route: facts.route,
    title: facts.title || fallbackTitle,
    coverage: facts.coverage,
    scores,
    subject,
    leaves: leavesOf(subject, scope),
    stale: scored?.stale ?? null,
  };
}

const sizeOf = (e: SwitcherEntry): string => `${e.viewportName} ${e.width}×${e.height}`;

// ---------- the page ----------

function Crumbs({ set, here }: { set: { id: string; target: string; role: string } | null; here: string }) {
  return (
    <nav className="breadcrumb" aria-label="Breadcrumb">
      <ol>
        <li>
          <a href="/">Crawl sets</a>
        </li>
        {set && (
          <li>
            <a href={`/sets/${encodeURIComponent(set.id)}`}>
              {set.target} · {set.role}
            </a>
          </li>
        )}
        <li aria-current="page">{here}</li>
      </ol>
    </nav>
  );
}

/** A cell of a column that shows no state: a dash, no value (brief: "dashes for values"). */
function DashTd({ member }: { member: string }) {
  return (
    <td data-member={member} data-empty>
      <span aria-hidden="true">—</span>
      <span className="sr-only">no value</span>
    </td>
  );
}

export default async function ViewportCompare({ params, searchParams }: {
  params: Promise<{ setId: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const { setId } = await params;
  const sp = await searchParams;
  const snapshot = first(sp.snapshot);
  const state = first(sp.state);
  if (!isSetId(setId) || !isSnapshotId(snapshot) || !isStateId(state)) notFound();

  // URL state, each value checked before use.
  const curvesList = readCurves();
  const curves = curvesParam(first(sp.curves), curvesList);
  const scope: Scope = first(sp.scope) === "page" ? "page" : "fold";
  const cols = parseCols(first(sp.cols), FAMILIES) ?? DEFAULT_SELECTION;
  const colsParam = serializeCols(cols) === DEFAULT_COLS ? null : serializeCols(cols);

  // Same route, through the switcher's data: an unknown set, a snapshot outside it or a state not in it is a 404.
  const switcher = loadSwitcher(setId, snapshot, state);
  if (switcher.kind === "none") notFound();
  const here = comparePath(setId);
  const selfHref = compareHref(setId, { snapshot, state, scope, curves, cols: colsParam });
  if (switcher.kind === "error") {
    return (
      <>
        <Crumbs set={null} here="Viewport compare" />
        <h1>Same route</h1>
        <section className="panel" aria-label="Error">
          <p className="job-message">Could not work out same-route states. A member&apos;s files could not be read; nothing was changed.</p>
          <div className="job-actions">
            <a className="btn" href={selfHref}>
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

  // Picks: only for a several-matches column, and only one of its same-route states.
  const picks: Record<string, string> = {};
  for (const e of switcher.entries) {
    if (entryKind(e, snapshot) !== "several" || e.snapshotId === null) continue;
    const raw = first(sp[`pick.${e.snapshotId}`]);
    const hit = e.matches?.find((m) => m.id === raw);
    if (hit) picks[e.snapshotId] = hit.id;
  }
  const view = { snapshot, state, scope, curves, cols: colsParam, picks };
  const stateQuery = viewQuery(scope, curves);

  const columns: Column[] = switcher.entries.map((entry) => {
    const kind = entryKind(entry, snapshot);
    const snap = entry.snapshotId;
    if (kind === "current" && snap) return { entry, kind, shown: shownState(snap, state, scope, curves, ""), options: [] };
    if (kind === "match" && snap && entry.matches) {
      return { entry, kind, shown: shownState(snap, entry.matches[0].id, scope, curves, entry.matches[0].title), options: [] };
    }
    if (kind === "several" && snap && entry.matches) {
      const pick = picks[snap] ?? null;
      const options = entry.matches.map((m) => ({
        ...m,
        href: compareHref(setId, { ...view, picks: { ...picks, [snap]: m.id } }),
        picked: m.id === pick,
      }));
      const picked = entry.matches.find((m) => m.id === pick);
      return { entry, kind, shown: picked ? shownState(snap, picked.id, scope, curves, picked.title) : null, options };
    }
    return { entry, kind, shown: null, options: [] };
  });
  const origin = columns.find((c) => c.kind === "current")?.shown ?? null;

  // Relative colour: leafQuantiles per viewport class (one read per class), never across classes.
  const quantilesByClass = new Map<string, LeafQuantiles | null>();
  let quantilesFailed = false;
  for (const c of columns) {
    if (c.shown?.scores.kind !== "ok" || quantilesByClass.has(c.entry.viewportClass)) continue;
    try {
      quantilesByClass.set(c.entry.viewportClass, leafQuantiles(setId, { viewportClass: c.entry.viewportClass as ViewportClass, scope }));
    } catch {
      quantilesByClass.set(c.entry.viewportClass, null);
      quantilesFailed = true;
    }
  }
  const quantilesOf = (c: Column): LeafQuantiles | null => quantilesByClass.get(c.entry.viewportClass) ?? null;
  const quantileOf = (c: Column, leafId: string, cell: LeafCell): number | undefined =>
    cell.kind === "value" && c.shown ? quantilesOf(c)?.[`${leafId}@state` as keyof LeafQuantiles]?.[`${c.entry.snapshotId}:${c.shown.stateId}`] : undefined;
  const anyQuantiles = [...quantilesByClass.values()].some((q) => q !== null);
  const classes = [...new Set(columns.filter((c) => quantilesOf(c) !== null).map((c) => c.entry.viewportClass))];

  const okScores = columns.flatMap((c) => (c.shown?.scores.kind === "ok" ? [c.shown.scores] : []));
  const measured = okScores.length > 0;
  const curvesFailed = okScores.some((s) => s.curvesFailed);
  const legendCurves = okScores.find((s) => !s.curvesFailed)?.scored.curves ?? null;
  const curvesShown = origin ? selectedCurves(origin.scores, curves, curvesList) : curves;

  const shownFamilies = FAMILIES.filter((f) => f.leaves.some((l) => cols.leaves.includes(l.id)));
  const leafIds = (f: ColumnFamily): string[] => f.leaves.filter((l) => cols.leaves.includes(l.id)).map((l) => l.id);
  const nothingChosen = cols.leaves.length === 0 && !cols.families && !cols.complexity;
  const width = 1 + columns.length;
  const cellOf = (c: Column, leafId: string): LeafCell | null => (c.shown ? leafCell(c.shown.leaves, DEFS.get(leafId), leafId, scope) : null);
  /** A row's tag: "score" when the selected curves calibrate the leaf in any column, else "relative" when any column is coloured. */
  const rowTag = (leafId: string): "score" | "relative" | null =>
    columns.some((c) => c.shown?.leaves.get(leafId)?.calibration === "calibrated") ? "score" : anyQuantiles ? "relative" : null;

  const keep = Object.fromEntries([...compareParams(view).entries()].filter(([k]) => k !== "cols"));
  const route = origin?.route ?? "";
  const thumbOf = (c: Column) => {
    const s = c.shown;
    if (!s || !c.entry.snapshotId) return null;
    const href = stateHref(c.entry.snapshotId, s.stateId, stateQuery);
    return (
      <>
        <ScreenshotThumb
          src={`/api/screenshot/${encodeURIComponent(c.entry.snapshotId)}/${encodeURIComponent(s.stateId)}`}
          href={href}
          alt={`${sizeOf(c.entry)} screenshot of “${s.title || s.route || "(no title)"}”`}
          foldWidth={c.entry.width}
          foldHeight={c.entry.height}
        />
        <p className="compare-caption">
          <span className="compare-title">“{s.title || "(no title)"}”</span> · <span className="mono">{s.stateId.slice(0, 8)}</span> ·{" "}
          <a href={href}>full page</a>
        </p>
      </>
    );
  };

  return (
    <>
      <Crumbs set={switcher.set} here="Viewport compare" />
      <section className="compare-head" aria-label="Title and context" data-info-group="title">
        <h1 data-compare-title>
          Same route · <span className="compare-route">{route || "(no route)"}</span>
        </h1>
        <p className="switcher-help">{HELPER_TEXT}</p>
        <div className="context-bar panel">
          <form method="get" action={here} className="view-form" aria-label="View options">
            <input type="hidden" name="snapshot" value={snapshot} />
            <input type="hidden" name="state" value={state} />
            {colsParam && <input type="hidden" name="cols" value={colsParam} />}
            {Object.keys(picks)
              .sort()
              .map((k) => (
                <input key={k} type="hidden" name={`pick.${k}`} value={picks[k]} />
              ))}
            <fieldset className="scope-field">
              <legend>Scope</legend>
              {(["fold", "page"] as const).map((s) => (
                <label key={s} className="radio">
                  <input type="radio" name="scope" value={s} defaultChecked={scope === s} />
                  {SCOPE_LABEL[s]}
                </label>
              ))}
            </fieldset>
            <label className="field">
              <span className="field-label">Curves</span>
              <select name="curves" defaultValue={curvesShown} data-curves-select>
                {curvesList.names.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.current ? `${c.name} (current)` : c.name}
                  </option>
                ))}
                <option value="none">none (uncalibrated)</option>
              </select>
            </label>
            <button type="submit" className="btn">
              Apply
            </button>
          </form>
          {/* Keyed by the selection, so a new choice remounts the picker closed with a fresh draft. */}
          <ColumnPicker key={serializeCols(cols)} families={FAMILIES} presets={PRESETS} selection={cols} action={here} keep={keep} />
        </div>
      </section>

      {curvesFailed && (
        <p className="notice" role="note" data-curves-failed>
          Could not read the selected scoring curves, so every value is shown uncalibrated.
        </p>
      )}
      {curvesList.unavailable && (
        <p className="notice" role="note">
          Could not list the scoring curves.
        </p>
      )}

      <div className="table-scroll compare-scroll" role="region" aria-labelledby="compare-caption" tabIndex={0}>
        <table className="facts compare-table">
          <caption id="compare-caption">
            Same route at {columns.length} viewports · {SCOPE_LABEL[scope]}
          </caption>
          <thead>
            <tr>
              <th scope="col" className="compare-corner">
                Leaf
              </th>
              {columns.map((c, i) => (
                <th key={`${c.entry.viewportName}-${i}`} scope="col" data-member={c.entry.viewportName} data-info-group="member">
                  <span className="th-line">
                    {sizeOf(c.entry)}
                    {c.kind === "current" && (
                      <span className="tag" data-from-here>
                        from here
                      </span>
                    )}
                    {c.shown?.stale && <StaleBadge reason={c.shown.stale} remeasure />}
                    {c.shown?.scores.kind === "not-measured" && <NotMeasuredBadge />}
                    {c.shown?.coverage && c.shown.coverage !== "complete" && <CoverageLabel coverage={c.shown.coverage} />}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr className="compare-shots">
              <th scope="row">Screen</th>
              {columns.map((c, i) => (
                <td key={`${c.entry.viewportName}-${i}`} data-member={c.entry.viewportName} data-column={c.kind} data-state-id={c.shown?.stateId}>
                  <div className="compare-shot">
                    {c.kind === "several" && (
                      <SwitcherEntryView entry={{ ...c.entry, matches: c.options }} current={snapshot} query={stateQuery} />
                    )}
                    {c.kind !== "several" && c.kind !== "current" && c.kind !== "match" && (
                      <SwitcherEntryView entry={c.entry} current={snapshot} query={stateQuery} />
                    )}
                    {c.kind === "several" && !c.shown && (
                      <p className="compare-hint">Pick one of the {c.options.length} same-route states to fill this column.</p>
                    )}
                    {thumbOf(c)}
                  </div>
                </td>
              ))}
            </tr>
          </tbody>
          {nothingChosen ? (
            <tbody>
              <tr>
                <td colSpan={width} className="empty" data-empty-cols>
                  Choose columns to compare.
                </td>
              </tr>
            </tbody>
          ) : (
            <>
              {shownFamilies.map((f) => (
                <tbody key={f.id} data-family={f.id}>
                  <tr className="group-row">
                    <th scope="rowgroup" colSpan={width}>
                      {f.label}
                    </th>
                  </tr>
                  {leafIds(f).map((leafId) => {
                    const tag = rowTag(leafId);
                    return (
                      <tr key={leafId} data-leaf={leafId}>
                        <th scope="row">
                          <span className="th-line">
                            {shortName(leafId)}
                            <span className="unit">{DEFS.get(leafId)?.unit}</span>
                            {tag && (
                              <span className={`tag tag-${tag}`} data-tag={tag}>
                                {tag}
                              </span>
                            )}
                          </span>
                        </th>
                        {columns.map((c, i) => {
                          const cell = cellOf(c, leafId);
                          if (!cell) return <DashTd key={i} member={c.entry.viewportName} />;
                          return (
                            <td key={i} data-member={c.entry.viewportName} data-raw={cell.kind === "none" ? cell.words : cell.value}>
                              <LeafValue cell={cell} unit={unitWord(leafId, DEFS.get(leafId)?.unit)} quantile={quantileOf(c, leafId, cell)} />
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              ))}
              {(cols.families || cols.complexity) && (
                <tbody data-family="scores">
                  <tr className="group-row">
                    <th scope="rowgroup" colSpan={width}>
                      Scores
                    </th>
                  </tr>
                  {cols.families &&
                    FAMILIES.map((f) => (
                      <tr key={f.id} data-score-row={`family:${f.id}`}>
                        <th scope="row">{f.label}</th>
                        {columns.map((c, i) =>
                          c.shown ? (
                            <td key={i} data-member={c.entry.viewportName}>
                              <FamilyValue fam={c.shown.subject?.families.find((x) => x.family === f.id)} />
                            </td>
                          ) : (
                            <DashTd key={i} member={c.entry.viewportName} />
                          ),
                        )}
                      </tr>
                    ))}
                  {cols.complexity && (
                    <tr data-score-row="complexity">
                      <th scope="row">Complexity</th>
                      {columns.map((c, i) =>
                        c.shown ? (
                          <td key={i} data-member={c.entry.viewportName}>
                            <ComplexityValue subject={c.shown.subject} />
                          </td>
                        ) : (
                          <DashTd key={i} member={c.entry.viewportName} />
                        ),
                      )}
                    </tr>
                  )}
                </tbody>
              )}
            </>
          )}
        </table>
      </div>

      {measured && (
        <section className="panel compare-legend" aria-label="Legend" data-info-group="legend">
          <ScoreScale
            relativeTitle={RELATIVE_EACH_VIEWPORT_TITLE}
            relativeOver={
              anyQuantiles
                ? `each column against the other states of its own viewport class (${classes.join(", ")}) · ${SCOPE_LABEL[scope]}. Do not read across columns as a difference.`
                : null
            }
            noRelative={
              quantilesFailed
                ? "No relative colour: the scores of this crawl set's members could not be read, so there is no within-viewport quantile. Reload to try again."
                : "No relative colour: no shown member has scores to rank within its viewport class."
            }
            curves={legendCurves}
          />
          <p className="compare-note">No deltas and no cross-viewport colour scale: each viewport is ranked only against itself.</p>
        </section>
      )}
    </>
  );
}
