// /graph/[id]: the App graph view (G1 brief view 18a, wireframe frame v18a; ui-graph-view).
//
// One snapshot's states and traversable edges, drawn by AppGraph (client) on a Cytoscape canvas laid
// out by elkjs in a Web Worker, with a searchable state list and a details panel that mirror it. This
// server page only reads and shapes data:
// - the id is checked (isSnapshotId) before any read; a malformed or unknown id is the 404 page, never a
//   500, and the id is never echoed into an error;
// - loadGraph (C11) gives the states and edges; graphViewModel (ui/lib/graph-view.ts) keeps the
//   traversable edges (isTraversable, src/measure/graph.ts) and lists the others per state;
// - loadScores (C11, curves 'none': no grading is shown here) gives per-state coverage when the snapshot
//   was measured on this very graph, and the stale badge; without scores, coverage comes from the
//   graph's own facts through the same rule (stateCoverage).
// Read-only: nothing here writes, and the page has no form. Crawled text reaches the client as data and
// is drawn on the canvas or rendered as React text; crawled URLs go through CrawledLink (SEC MOD-1).
//
// Not here (ui-graph-color-filter): colour by leaf / family, scope, curves and the filters.
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isSetId, isSnapshotId, loadGraph, loadSetViewports, NotFoundError, type SetViewports, type SnapshotGraph } from "@/lib/read";
import { text } from "@/lib/format";
import { graphViewModel, type Coverage } from "@/lib/graph-view";
import { readScores } from "@/lib/scores-view";
import { AppGraph } from "../../components/AppGraph";
import { StaleBadge } from "../../components/Badges";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "App graph · Ariadne" };

type Loaded = { kind: "ok"; graph: SnapshotGraph } | { kind: "unreadable" };

function load(id: string): Loaded | null {
  try {
    return { kind: "ok", graph: loadGraph(id) };
  } catch (e) {
    return e instanceof NotFoundError ? null : { kind: "unreadable" };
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

const fmt = (n: number): string => n.toLocaleString("en-US");
const count = (n: number, one: string, many = `${one}s`): string => `${fmt(n)} ${n === 1 ? one : many}`;
const enc = encodeURIComponent;

function Crumbs({ here, set }: { here: string; set?: { href: string; label: string } }) {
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

function SnapshotTabs({ id }: { id: string }) {
  return (
    <nav className="section-tabs" aria-label="Snapshot sections">
      <ul>
        <li>
          <a className="tab" href={`/snapshots/${enc(id)}/states`}>
            States
          </a>
        </li>
        <li>
          <a className="tab" href={`/snapshots/${enc(id)}/overview`}>
            App overview
          </a>
        </li>
        <li>
          <a className="tab" href={`/graph/${enc(id)}`} aria-current="page">
            Graph
          </a>
        </li>
      </ul>
    </nav>
  );
}

export default async function GraphPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isSnapshotId(id)) notFound();
  const loaded = load(id);
  if (loaded === null) notFound();
  if (loaded.kind === "unreadable") {
    return (
      <>
        <Crumbs here="App graph" />
        <h1>Could not read this snapshot</h1>
        <section className="panel" aria-label="Error">
          <p className="job-message">Its graph file is from another schema version or is damaged, so its graph cannot be drawn. Nothing was changed.</p>
          <div className="job-actions">
            <a className="btn" href={`/graph/${enc(id)}`}>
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

  // Coverage from scores.json only when it was measured on this graph (a "graph changed" scores file
  // may name other states); the stale badge either way.
  const scores = readScores(id, "none");
  const scored = scores.kind === "ok" ? scores.scored : null;
  const scoredCoverage = scored && scored.stale !== "graph-changed" ? (scored.states as Record<string, { coverage: Coverage }>) : null;
  const model = graphViewModel(g, scoredCoverage);

  const set = readSet(snap?.crawlSet);
  const member = set?.viewports.find((v) => v.snapshotId === id) ?? null;
  const vp = snap?.viewport;
  const viewportLabel = member
    ? `${member.name} ${member.width}×${member.height}`
    : `${text(vp?.name)}${typeof vp?.width === "number" && typeof vp?.height === "number" ? ` ${vp.width}×${vp.height}` : ""}`;
  const setCrumb = set ? { href: `/sets/${enc(set.id)}`, label: `${set.target} · ${set.role}` } : undefined;
  const { complete, partial, unexplored } = model.coverage;
  const n = model.nodes.length;

  return (
    <>
      <Crumbs here={`${viewportLabel} · Graph`} set={setCrumb} />
      <div className="title-row">
        <h1>App graph</h1>
        <span className="mono" data-graph-summary>
          {count(n, "state")}, {count(model.edges.length, "edge")}
        </span>
        {scored?.stale && <StaleBadge reason={scored.stale} remeasure />}
      </div>
      <SnapshotTabs id={id} />
      <p className="muted">
        {set ? `${set.target} · ${set.role}` : `${text(snap?.target)} · ${text(snap?.role)}`} · {viewportLabel} · <span className="mono">{id}</span>
      </p>
      {n > 0 && partial + unexplored > 0 && (
        <p className="notice" role="note" data-partial>
          Partial crawl. {fmt(complete)} complete · {fmt(partial)} partial · {fmt(unexplored)} unexplored. Dead ends are only marked on complete states,
          and links from partial or unexplored states may be missing.
        </p>
      )}
      {n === 0 ? (
        <section className="panel" aria-label="Empty graph">
          <p className="empty" data-graph-empty>
            This snapshot has no states.
          </p>
        </section>
      ) : (
        <AppGraph snapshotId={id} model={model} />
      )}
    </>
  );
}
