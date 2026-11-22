// /snapshots/[id]/states: the minimal states index (G1 brief, view 1c; ui-crawl-sets-list), until
// ui-states-table (3a) replaces it with the full States table. One plain table: route (a link to
// State detail), title, dialogs, discovery depth, control count and coverage (icon plus word). No
// colour, scores, sorting or column picker.
//
// The id is checked (isSnapshotId) before any read; a malformed id (one with '..' included) or one the
// runs root does not hold is the 404 page. Route, title and dialog names are crawled text: they are
// rendered as React text nodes only, and a value that is not a string is shown as nothing, never
// passed to React as an object (graph-json.ts checks only schemaVersion).
//
// The Scores and Scoring curves lines moved here from '/' (metric-tree-rollup's temporary Scores
// column and curves line): whether this snapshot is measured and which curves version grades it, never
// a score value.
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  isSetId, isSnapshotId, isStateId, listCurves, loadGraph, loadScores, NoScoresError, NotFoundError, stateCoverage, type SnapshotGraph,
} from "@/lib/read";
import { plural, text } from "@/lib/format";
import { CoverageLabel } from "../../../components/Badges";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "States · Ariadne" };

type Loaded = { kind: "ok"; graph: SnapshotGraph } | { kind: "unreadable" };

function load(id: string): Loaded | null {
  if (!isSnapshotId(id)) return null;
  try {
    return { kind: "ok", graph: loadGraph(id) };
  } catch (e) {
    if (e instanceof NotFoundError) return null;
    return { kind: "unreadable" };
  }
}

/**
 * Whether this snapshot is measured: "not measured", "uncalibrated" (no curves selected), or the
 * curves version that grades it, plus "stale" when scores.json no longer matches the graph. A
 * scores.json or curves file that cannot be read shows "unavailable", never an error page.
 */
function scoresLabel(id: string): string {
  try {
    const scored = loadScores(id);
    return `${scored.curves ?? "uncalibrated"}${scored.stale ? " · stale" : ""}`;
  } catch (e) {
    // NoScoresError only for a scores.json that is truly absent; any refusal reads "unavailable".
    return e instanceof NoScoresError ? "not measured" : "unavailable";
  }
}

/** The curves line: the versions there are, the current one marked; "none (uncalibrated)" without any. */
function curvesLabel(): string {
  try {
    const all = listCurves();
    if (all.length === 0) return "none (uncalibrated)";
    return all.map((c) => (c.current ? `${c.name} (current)` : c.name)).join(", ");
  } catch {
    return "unavailable";
  }
}

type GraphState = SnapshotGraph["states"][number];

/** The states of a graph that are objects: a null or primitive entry (a damaged file) is left out, never rendered. */
function objectStates(states: unknown): GraphState[] {
  return Array.isArray(states) ? states.filter((s): s is GraphState => typeof s === "object" && s !== null && !Array.isArray(s)) : [];
}

function coverageOf(s: GraphState): "complete" | "partial" | "unexplored" {
  return stateCoverage({ explored: s.explored === true, actionsCapped: Number(s.actionsCapped) || 0, depthCapped: s.depthCapped === true });
}

function StateRow({ id, s }: { id: string; s: GraphState }) {
  const route = text(s.route);
  const dialogs = Array.isArray(s.dialogs) ? s.dialogs.map(text).filter((d) => d !== "") : [];
  return (
    <tr data-state-id={isStateId(s.id) ? s.id : undefined}>
      <th scope="row" className="route-cell">
        {isStateId(s.id) ? (
          <a href={`/snapshots/${encodeURIComponent(id)}/states/${encodeURIComponent(s.id)}`}>{route || "(no route)"}</a>
        ) : (
          route
        )}
      </th>
      <td data-col="title">{text(s.title)}</td>
      <td data-col="dialogs">{dialogs.length > 0 ? dialogs.join(", ") : <span className="muted">none</span>}</td>
      <td className="num" data-col="depth">
        {Number.isFinite(s.depth) ? s.depth : "—"}
      </td>
      <td className="num" data-col="controls">
        {Array.isArray(s.controls) ? s.controls.length : 0}
      </td>
      <td data-col="coverage">
        <CoverageLabel coverage={coverageOf(s)} />
      </td>
    </tr>
  );
}

export default async function StatesIndex({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const loaded = load(id);
  if (loaded === null) notFound();
  const crumbs = (here: React.ReactNode, set?: { href: string; label: string }) => (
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
  if (loaded.kind === "unreadable") {
    return (
      <>
        {crumbs("States")}
        <h1>Could not read this snapshot</h1>
        <section className="panel" aria-label="Error">
          <p className="job-message">
            Its graph file is from another schema version or is damaged, so its states cannot be listed. Nothing was
            changed.
          </p>
          <div className="job-actions">
            <a className="btn" href={`/snapshots/${encodeURIComponent(id)}/states`}>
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
  const g = loaded.graph;
  const snap = g.snapshot;
  const states = objectStates(g.states);
  const viewportName = text(snap?.viewport?.name);
  const counts = { complete: 0, partial: 0, unexplored: 0 };
  for (const s of states) counts[coverageOf(s)]++;
  // Only a well-formed set id becomes a link; anything else in the graph's crawlSet shows no set crumb.
  const setCrumb = isSetId(snap?.crawlSet)
    ? { href: `/sets/${encodeURIComponent(snap.crawlSet)}`, label: `${text(snap.target)} · ${text(snap.role)}` }
    : undefined;
  return (
    <>
      {crumbs(`${viewportName} · States`, setCrumb)}
      <div className="title-row">
        <h1>States</h1>
        <span className="muted">
          {text(snap.target)} · {text(snap.role)} · {viewportName} · <span className="mono">{id}</span>
        </span>
      </div>
      {(counts.partial > 0 || counts.unexplored > 0) && (
        <p className="notice" role="note">
          Partial crawl. {counts.complete} complete · {counts.partial} partial · {counts.unexplored} unexplored. Counts
          from this snapshot are provisional until every state is explored.
        </p>
      )}
      <p className="muted">
        Scores: <span data-scores>{scoresLabel(id)}</span>
      </p>
      <p className="muted" data-curves>
        Scoring curves: {curvesLabel()}
      </p>
      <section className="panel" aria-labelledby="states-heading">
        <h2 id="states-heading" className="section-heading">
          States<span className="count"> {states.length}</span>
        </h2>
        {states.length === 0 ? (
          <p className="empty">This snapshot has no states.</p>
        ) : (
          <div className="table-scroll" role="region" aria-labelledby="states-caption" tabIndex={0}>
            <table className="facts states-index">
              <caption id="states-caption" className="sr-only">
                {plural(states.length, "state")} of snapshot {id}
              </caption>
              <thead>
                <tr>
                  <th scope="col">Route</th>
                  <th scope="col">Title</th>
                  <th scope="col">Dialogs</th>
                  <th scope="col" className="num">
                    Discovery depth
                  </th>
                  <th scope="col" className="num">
                    Controls
                  </th>
                  <th scope="col">Coverage</th>
                </tr>
              </thead>
              <tbody>
                {states.map((s, i) => (
                  <StateRow key={`${i}-${text(s.id)}`} id={id} s={s} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
