// /graph/[id]: the App graph view (G1 brief view 18a, wireframe frame v18a; ui-graph-view).
//
// One snapshot's states and traversable edges, drawn by AppGraph (client) on a Cytoscape canvas laid
// out by elkjs in a Web Worker, with a searchable state list and a details panel that mirror it. This
// server page only reads and shapes data:
// - the id is checked (isSnapshotId) before any read; a malformed or unknown id is the 404 page, never a
//   500, and the id is never echoed into an error;
// - loadGraph (C11) gives the states and edges; graphViewModel (ui/lib/graph-view.ts) keeps the
//   traversable edges (isTraversable, src/measure/graph.ts) and lists the others per state;
// - loadScores (C11, under the `curves` parameter, readScores) gives per-state coverage when the snapshot
//   was measured on this very graph, and the stale badge; without scores, coverage comes from the
//   graph's own facts through the same rule (stateCoverage).
// Read-only: nothing here writes, and the page has no form. Crawled text reaches the client as data and
// is drawn on the canvas or rendered as React text; crawled URLs go through CrawledLink (SEC MOD-1).
//
// Colour by and filters (ui-graph-color-filter). URL parameters, each checked against a fixed list and
// never echoed: `color` (none, a state-level leaf of the registry, `family:<id>` or `complexity`; the
// last two only when the curves resolve to a version), `scope` (fold / page), `curves` (curvesParam,
// as on the States table), `cov` (all / complete / partial / unexplored), `prefix` (one of the graph's
// own route prefixes) and `band` (all / 25 / 10; only with a leaf colour). For a leaf, leafQuantiles
// gives the within-set quantile of the member's viewport class at the scope ("relative"); loadScores
// gives the raw values, calibration and scores. ui/lib/graph-color.ts turns them into one mark per node
// for the chosen colour only (not every leaf), so the client gets a small payload and computes nothing.
//
// Pass 2, option C "Verdict first": the page opens on one sentence (ui/lib/verdicts.ts graphVerdict: dead
// ends, the hub, the most reached state, the states not fully explored, with the edge counts and the
// change since the previous crawl of this member as facts), built from the same view model the canvas
// draws. The "Partial crawl" notice merged into it. The hub and the most reached state go to AppGraph as
// node indexes for its hotspot chips and the hub's double ring.
//
// Phone layout (mobile-app-graph; mobile addendum 3.1 and 3.2). One more URL parameter, checked against a
// fixed list and never echoed: `pane` (list / map; absent or anything else is list, ui/lib/graph-view.ts
// asPane). It changes the phone layout only (720 px and narrower), where the List / Map switch shows one
// pane at a time; wider, the list and the map both show and `pane` changes nothing. The identity line and
// the graph's controls sit in AppGraph's "View options" (addendum 1.7). The verdict is drawn twice from
// the same data: above the graph from 721 px, and at the top of the List pane on a phone, so the list
// starts on the first screen; CSS shows one of the two.
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  isSetId, isSnapshotId, LEAF_REGISTRY, leafQuantiles, loadGraph, loadSetViewports, NotFoundError, type CurvesSelection, type LeafDef,
  type LeafQuantiles, type SetViewports, type SnapshotGraph,
} from "@/lib/read";
import { plural, text } from "@/lib/format";
import { familiesOf } from "@/lib/columns";
import { colorGroups, colorParam, graphColoring, type ColorFamily } from "@/lib/graph-color";
import { asBand, asCoverageFilter, asNodes, asPrefix, asScope, routePrefixes, type GraphView } from "@/lib/graph-filter";
import { asPane, graphViewModel, type Coverage } from "@/lib/graph-view";
import { SCOPE_LABEL } from "@/lib/score-words";
import { curvesParam, readCurves, readScores, selectedCurves as selectedCurvesOf, type ScoresRead } from "@/lib/scores-view";
import { AppGraph } from "../../components/AppGraph";
import { StaleBadge } from "../../components/Badges";
import { BackLink } from "@/app/components/BackLink";
import { Verdict } from "@/app/components/Verdict";
import { CopyLink } from "@/app/components/ExportBar";
import { graphVerdict, hotspots } from "@/lib/verdicts";
import { previousMember } from "@/lib/previous-crawl";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "App graph · Ariadne" };

type SearchParams = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined): string | undefined => (typeof v === "string" ? v : Array.isArray(v) ? v[0] : undefined);

const FAMILIES: ColorFamily[] = familiesOf(LEAF_REGISTRY.leaves).map((f) => ({ id: f.id, label: f.label, leaves: f.leaves.map((l) => ({ id: l.id, unit: l.unit })) }));
const DEFS = new Map<string, LeafDef>(LEAF_REGISTRY.leaves.filter((d) => d.level === "state").map((d) => [d.id, d]));

/** Why "Colour by" is off, in the words of the cause; null when the scores can colour this graph. */
function colorOffNote(scores: ScoresRead, graphChanged: boolean, setId: string | null): string | null {
  if (scores.kind === "not-measured") return `Not measured yet. Run ariadne measure ${setId ?? "<run-dir>"}, then reload.`;
  if (scores.kind === "unsupported") return "Re-measure needed: this snapshot's scores file is from another version of Ariadne.";
  if (scores.kind !== "ok") return "Could not read the scores of this snapshot, so the graph is not coloured.";
  if (graphChanged) return "The scores were measured on an older graph of this snapshot: re-measure to colour by them.";
  return null;
}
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

/** The page's back link (pass 1: one back link replaces the breadcrumb): the member's set, else Sets. `here` is kept for the callers. */
function Crumbs({ set }: { here: string; set?: { href: string; label: string } }) {
  return set ? <BackLink href={set.href} label={set.label} /> : <BackLink href="/sets" label="Sets" />;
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

export default async function GraphPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }) {
  const { id } = await params;
  const sp = await searchParams;
  if (!isSnapshotId(id)) notFound();
  const loaded = load(id);
  if (loaded === null) notFound();
  if (loaded.kind === "unreadable") {
    return (
      <>
        <Crumbs here="App graph" />
        <h1 id="page-title">Could not read this snapshot</h1>
        <section className="panel" aria-label="Error">
          <p className="job-message">Its graph file is from another schema version or is damaged, so its graph cannot be drawn. Nothing was changed.</p>
          <div className="job-actions">
            <a className="btn" href={`/graph/${enc(id)}`}>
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
  const g = loaded.graph;
  const snap = g.snapshot;

  // Coverage from scores.json only when it was measured on this graph (a "graph changed" scores file
  // may name other states); the stale badge either way.
  const curvesList = readCurves();
  const curves = curvesParam(first(sp.curves), curvesList);
  const scope = asScope(first(sp.scope));
  const scores = readScores(id, curves as CurvesSelection);
  const scored = scores.kind === "ok" ? scores.scored : null;
  const graphChanged = scored?.stale === "graph-changed";
  const scoredCoverage = scored && !graphChanged ? (scored.states as Record<string, { coverage: Coverage }>) : null;
  const model = graphViewModel(g, scoredCoverage);

  const set = readSet(snap?.crawlSet);
  const member = set?.viewports.find((v) => v.snapshotId === id) ?? null;

  // Colour by: the menu, the checked choice, then (for a leaf) the within-set quantiles.
  const calibrated = scores.kind === "ok" && !scores.curvesFailed && scores.scored.curves !== null;
  const groups = colorGroups(FAMILIES, calibrated);
  const disabledNote = colorOffNote(scores, graphChanged, set?.id ?? null);
  const color = disabledNote === null ? colorParam(first(sp.color), groups) : "";
  const isLeaf = color !== "" && DEFS.has(color);
  let quantiles: LeafQuantiles | null = null;
  let quantilesFailed = false;
  if (isLeaf && scored && set && member) {
    try {
      quantiles = leafQuantiles(set.id, { viewportClass: member.class, scope });
    } catch {
      quantilesFailed = true;
    }
  }
  const leafDef = isLeaf ? DEFS.get(color) : undefined;
  const wholeOnly = !!leafDef && !leafDef.scopes.includes("fold") && !leafDef.scopes.includes("page");
  const ranked = quantiles && isLeaf ? Object.keys(quantiles[`${color}@state` as keyof LeafQuantiles] ?? {}).length : 0;
  const noRelative = quantilesFailed
    ? "No relative colour: the scores of this crawl set's members could not be read, so there is no within-set quantile. Reload to try again."
    : isSetId(snap?.crawlSet) && !set
      ? "No relative colour: this snapshot's crawl set file (set.json) could not be read, so there is no set to rank within."
      : set && !member
        ? "No relative colour: this snapshot is not listed as a member of its crawl set, so there is no set to rank within."
        : "No relative colour: this snapshot is not a member of a crawl set, so there is no set to rank within.";
  const coloring = graphColoring({
    color, scope, stateIds: model.nodes.map((n) => n.id),
    states: scored && !graphChanged ? (scored.states as Parameters<typeof graphColoring>[0]["states"]) : null,
    curves: scored?.curves ?? null, defs: DEFS, families: FAMILIES, quantiles, snapshotId: id,
    relativeOver: member ? `${member.class} class · ${wholeOnly ? "whole" : SCOPE_LABEL[scope]} · ${plural(ranked, "state")}` : null,
    noRelative,
  });
  const prefixes = routePrefixes(model.routes);
  const view: GraphView = {
    color, scope, curves,
    cov: asCoverageFilter(first(sp.cov)),
    prefix: asPrefix(first(sp.prefix), prefixes),
    band: coloring.quantiles ? asBand(first(sp.band)) : "all",
    nodes: asNodes(first(sp.nodes)),
  };
  const vp = snap?.viewport;
  const viewportLabel = member
    ? `${member.name} ${member.width}×${member.height}`
    : `${text(vp?.name)}${typeof vp?.width === "number" && typeof vp?.height === "number" ? ` ${vp.width}×${vp.height}` : ""}`;
  const setCrumb = set ? { href: `/sets/${enc(set.id)}`, label: `${set.target} · ${set.role}` } : undefined;
  const { complete, partial, unexplored } = model.coverage;
  const n = model.nodes.length;
  const prev = set && member ? previousMember(set.id, member.name) : null;
  const verdict = graphVerdict(model.nodes, model.edges, prev?.edges ?? null);
  const spots = hotspots(model.nodes, model.edges);

  const identity = (
    <>
      {set ? `${set.target} · ${set.role}` : `${text(snap?.target)} · ${text(snap?.role)}`} · {viewportLabel} · <span className="mono">{id}</span>
    </>
  );
  const verdictOf = () => (
    <Verdict
      v={verdict}
      label="Graph verdict"
      extra={
        n > 0 && partial + unexplored > 0 ? (
          <span data-partial>
            Partial crawl. {fmt(complete)} complete · {fmt(partial)} partial · {fmt(unexplored)} unexplored; dead ends are only marked on complete states
          </span>
        ) : undefined
      }
      actions={<CopyLink />}
    />
  );

  return (
    <>
      <Crumbs here={`${viewportLabel} · Graph`} set={setCrumb} />
      <div className="title-row graph-title-row">
        <h1 id="page-title">App graph</h1>
        <span className="mono" data-graph-summary>
          {count(n, "state")}, {count(model.edges.length, "edge")}
        </span>
        {scored?.stale && <StaleBadge reason={scored.stale} remeasure />}
      </div>
      <SnapshotTabs id={id} />
      {n === 0 ? (
        <>
          <section className="panel" aria-label="Empty graph">
            <p className="empty" data-graph-empty>
              This snapshot has no states.
            </p>
          </section>
          <p className="muted">{identity}</p>
          {verdictOf()}
        </>
      ) : (
        <>
          <div className="graph-verdict-wide">{verdictOf()}</div>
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
          <AppGraph
            snapshotId={id}
            model={model}
            coloring={coloring}
            colorProps={{ groups, selectedCurves: selectedCurvesOf(scores, curves, curvesList), curvesOptions: curvesList.names, disabledNote }}
            view={view}
            prefixes={prefixes}
            hub={spots.hub?.index ?? null}
            reached={spots.reached?.index ?? null}
            pane={asPane(first(sp.pane))}
            identity={identity}
            phoneVerdict={verdictOf()}
          />
        </>
      )}
    </>
  );
}
