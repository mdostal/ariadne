// /snapshots/[id]/states/[stateId]: State detail (G1 brief item 2 and view 12a; ui-state-detail).
// One state's facts and its full-page screenshot with the Controls overlay layer and the fold line
// (ScreenshotOverlay). The fold line sits at Snapshot.viewport.height, the pinned fold rule; the
// collector's legacy Control.visibility 'folded' is never read. The image comes from
// /api/screenshot/<snapshot>/<state>, which resolves the file only through the read library.
//
// Both ids are checked before any read; a malformed or unknown snapshot or state is the 404 page.
// Every crawled string (route, title, headings, dialogs, tabs, landmark names, step text, control
// labels) is a React text node or attribute value, and every crawled URL goes through CrawledLink
// (SEC MOD-1). A damaged graph.json can hold anything, so values are read through text()/num guards.
//
// The viewport switcher (ui-viewport-switcher) fills the slot at the top of the right column: the
// "same route" in the set's other members (ui/lib/same-route.ts). A snapshot outside a crawl set
// leaves the slot empty. Its links carry the page's checked scope and curves (viewQuery).
//
// The Metric tree panel (ui-metric-tree-panel, G1 brief item 4) closes the right column: the state's
// ScoredSubject from loadScores at the selected scope and curves version, drawn by MetricTree. The
// panel's scope and curves are URL parameters (`scope`, `curves`), checked against fixed lists and
// read with the States table's helpers (ui/lib/scores-view.ts), so both views share the parameter,
// its fallback (unreadable curves: uncalibrated values with a notice) and the curves list. Nothing
// here scores anything; the panel never writes.
//
// "Compare viewports" in the title row (ui-viewport-compare) opens /sets/<set>/compare for this state,
// keeping scope and curves. It shows only when the switcher could place the state in its crawl set.
//
// Stored quality results add Findings and Model judgement layers when available.
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  isSetId, isSnapshotId, isStateId, LEAF_REGISTRY, loadGraph, loadRunQuality, NotFoundError, stateCoverage, type CurvesSelection, type LeafDef,
  type ScoredSubject, type SnapshotGraph,
} from "@/lib/read";
import { text } from "@/lib/format";
import { controlCounts, controlsLayer, findingsLayer, judgementLayer } from "@/lib/overlay-layers";
import { judgedReason, judgementNotice, NOT_CHECKED, skippedReason } from "@/lib/quality";
import { compareHref } from "@/lib/compare-url";
import { loadSwitcher } from "@/lib/same-route";
import { SCOPE_LABEL, viewQuery, type Scope } from "@/lib/score-words";
import { curvesParam, readCurves, readScores, scoresLabel, selectedCurves, type CurvesList, type ScoresRead } from "@/lib/scores-view";
import { CoverageLabel, StaleBadge } from "../../../../components/Badges";
import { CrawledLink } from "../../../../components/CrawledLink";
import { MetricTree } from "../../../../components/MetricTree";
import { ScoreScale } from "../../../../components/ScoreScale";
import { ScreenshotOverlay } from "../../../../components/ScreenshotOverlay";
import { ViewportSwitcher, ViewportSwitcherError } from "../../../../components/ViewportSwitcher";
import "../../../../components/ScreenshotOverlay.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "State · Ariadne" };

type GraphState = SnapshotGraph["states"][number];
type Loaded = { kind: "ok"; graph: SnapshotGraph; state: GraphState } | { kind: "unreadable" };

function load(id: string, stateId: string): Loaded | null {
  if (!isSnapshotId(id) || !isStateId(stateId)) return null;
  let graph: SnapshotGraph;
  try {
    graph = loadGraph(id);
  } catch (e) {
    if (e instanceof NotFoundError) return null;
    return { kind: "unreadable" };
  }
  const states = Array.isArray(graph.states) ? graph.states : [];
  const state = states.find((s): s is GraphState => typeof s === "object" && s !== null && s.id === stateId);
  return state ? { kind: "ok", graph, state } : null;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const texts = (v: unknown): string[] => (Array.isArray(v) ? v.map(text).filter((t) => t !== "") : []);
const obj = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

function List({ items, none = "none" }: { items: React.ReactNode[]; none?: string }) {
  if (items.length === 0) return <span className="muted">{none}</span>;
  return (
    <ul>
      {items.map((it, i) => (
        <li key={i}>{it}</li>
      ))}
    </ul>
  );
}

/** "Step 2 of 3", the marker's own text, or "aria-current=step" (step markers, when collected). */
function stepText(m: Record<string, unknown>): string {
  const t = text(m.text);
  if (t) return t;
  const cur = num(m.current);
  const total = num(m.total);
  if (cur !== null && total !== null) return `step ${cur} of ${total}`;
  if (cur !== null) return `step ${cur}`;
  return m.ariaCurrentStep === true ? 'aria-current="step" present' : "none";
}

function Facts({ g, s }: { g: SnapshotGraph; s: GraphState }) {
  const counts = controlCounts(s);
  const coverage = stateCoverage({ explored: s.explored === true, actionsCapped: Number(s.actionsCapped) || 0, depthCapped: s.depthCapped === true });
  const landmarks = Array.isArray(s.landmarks) ? s.landmarks.map(obj).filter((l) => l !== null) : null;
  const steps = obj(s.stepMarkers);
  const edges = Array.isArray(g.edges) ? g.edges.map(obj).filter((e) => e !== null) : [];
  const targets = [...new Set(edges.filter((e) => e.from === s.id).map((e) => text(e.targetUrl)).filter((u) => u !== ""))];
  const shot = obj(s.screenshot);
  const vp = obj(g.snapshot?.viewport);
  const foldY = num(vp?.height);
  return (
    <section className="panel" aria-labelledby="facts-heading" data-facts>
      <h2 id="facts-heading" className="section-heading">
        Facts
      </h2>
      <dl className="state-facts">
        <dt>Route</dt>
        <dd data-fact="route">{text(s.route)}</dd>
        <dt>Title</dt>
        <dd data-fact="title">{text(s.title)}</dd>
        <dt>URL</dt>
        <dd data-fact="url">
          <CrawledLink url={text(s.url)} />
        </dd>
        <dt>Headings</dt>
        <dd data-fact="headings">
          <List items={texts(s.headings)} />
        </dd>
        <dt>Dialogs</dt>
        <dd data-fact="dialogs">
          <List items={texts(s.dialogs)} />
        </dd>
        <dt>Selected tabs</dt>
        <dd data-fact="tabs">
          <List items={texts(s.selectedTabs)} />
        </dd>
        <dt>Discovery depth</dt>
        <dd data-fact="depth">{num(s.depth) ?? "—"}</dd>
        <dt>Page height</dt>
        <dd data-fact="page-height">{num(s.pageHeight) !== null ? `${num(s.pageHeight)} px` : "—"}</dd>
        <dt>Controls</dt>
        <dd data-fact="controls">
          {counts.total}: link {counts.link} · action {counts.action} · input {counts.input} · risky {counts.risky} · hidden {counts.hidden}
        </dd>
        <dt>Coverage</dt>
        <dd data-fact="coverage">
          <CoverageLabel coverage={coverage} />
        </dd>
        {landmarks !== null && (
          <>
            <dt>Landmarks</dt>
            <dd data-fact="landmarks">
              <List items={landmarks.map((l) => (text(l.name) ? `${text(l.role)} "${text(l.name)}"` : text(l.role)))} />
            </dd>
          </>
        )}
        {steps !== null && (
          <>
            <dt>Step markers</dt>
            <dd data-fact="steps">{stepText(steps)}</dd>
          </>
        )}
        <dt>Fold</dt>
        <dd data-fact="fold">{foldY !== null ? `${foldY} px (viewport height, ${text(vp?.name)} ${num(vp?.width) ?? "?"}×${foldY})` : "unknown"}</dd>
        <dt>Screenshot</dt>
        <dd data-fact="screenshot">
          {shot && num(shot.width) && num(shot.height) ? `${num(shot.width)} × ${num(shot.height)} px, ${text(shot.format)}` : "none"}
          {/* Why there is no image, or why it covers less than the page (State.screenshotNote, dead-page triage). */}
          {text((s as { screenshotNote?: unknown }).screenshotNote) !== "" && (
            <span className="screenshot-note" data-fact="screenshot-note">
              {`; ${text((s as { screenshotNote?: unknown }).screenshotNote)}`}
            </span>
          )}
        </dd>
        {targets.length > 0 && (
          <>
            <dt>Edge targets</dt>
            <dd data-fact="targets">
              <List items={targets.map((u) => <CrawledLink key={u} url={u} />)} />
            </dd>
          </>
        )}
      </dl>
    </section>
  );
}

// ---------- Metric tree panel (ui-metric-tree-panel) ----------

type SearchParams = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined): string | undefined => (typeof v === "string" ? v : Array.isArray(v) ? v[0] : undefined);
/** The leaf registry by qualified id (`${leafId}@${level}`): units and the informational flag for MetricTree. */
const DEFS: Readonly<Record<string, LeafDef>> = Object.fromEntries(LEAF_REGISTRY.leaves.map((d) => [`${d.id}@${d.level}`, d]));

function MetricTreePanel({ id, stateId, setId, scope, curves, curvesList, scores }: {
  id: string; stateId: string; setId: string | null; scope: Scope; curves: string; curvesList: CurvesList; scores: ScoresRead;
}) {
  const here = `/snapshots/${encodeURIComponent(id)}/states/${encodeURIComponent(stateId)}`;
  const scored = scores.kind === "ok" ? scores.scored : null;
  const entry = scored && Object.hasOwn(scored.states, stateId) ? scored.states[stateId] : null;
  const subject = (entry?.[scope] ?? null) as ScoredSubject | null;
  return (
    <section className="metric-tree-panel" aria-labelledby="metric-tree-heading" data-metric-tree>
      <h2 id="metric-tree-heading" className="section-heading">
        Metric tree
      </h2>
      <form method="get" action={here} className="mt-form" data-metric-tree-form>
        <fieldset className="mt-scope">
          <legend>Scope</legend>
          {(["fold", "page"] as const).map((s) => (
            <label key={s} className="mt-radio">
              <input type="radio" name="scope" value={s} defaultChecked={scope === s} />
              {SCOPE_LABEL[s]}
            </label>
          ))}
        </fieldset>
        <label className="mt-field">
          <span className="mt-field-label">Curves</span>
          <select name="curves" defaultValue={selectedCurves(scores, curves, curvesList)} data-curves-select>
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
      <p className="mt-in-use">
        {SCOPE_LABEL[scope]} · curves in use: <span data-scores>{scoresLabel(scores)}</span>
      </p>
      {scored?.stale && (
        <p className="notice" role="note" data-stale>
          <StaleBadge reason={scored.stale} remeasure /> The values below are from the last measure.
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
      {scores.kind === "not-measured" && (
        <p className="notice" role="note" data-not-measured>
          Not measured yet. Run <code>ariadne measure {setId ?? "<run-dir>"}</code>, then reload.
        </p>
      )}
      {scores.kind === "unsupported" && (
        <p className="notice" role="note">
          Re-measure needed: this snapshot&apos;s scores file is from another version of Ariadne.
        </p>
      )}
      {(scores.kind === "unavailable" || scores.kind === "refused") && (
        <div className="notice" role="note" data-scores-error>
          <p className="job-message">Could not read the scores of this snapshot. The file is damaged or could not be opened safely; nothing was changed.</p>
          <a className="btn" href={here}>
            Retry
          </a>
        </div>
      )}
      {scored && !entry && (
        <p className="notice" role="note" data-state-not-scored>
          Not measured yet: this state is not in the snapshot&apos;s scores file. Re-measure to score it.
        </p>
      )}
      {subject && (
        <>
          <MetricTree subject={subject} defs={DEFS} />
          <ScoreScale relativeOver={null} noRelative="Raw values are plain text here: no relative colour." curves={subject.curves} />
        </>
      )}
    </section>
  );
}

export default async function StateDetail({ params, searchParams }: {
  params: Promise<{ id: string; stateId: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const { id, stateId } = await params;
  const sp = await searchParams;
  const loaded = load(id, stateId);
  if (loaded === null) notFound();
  const statesHref = `/snapshots/${encodeURIComponent(id)}/states`;
  if (loaded.kind === "unreadable") {
    return (
      <>
        <nav className="breadcrumb" aria-label="Breadcrumb">
          <ol>
            <li>
              <a href="/">Crawl sets</a>
            </li>
            <li aria-current="page">State</li>
          </ol>
        </nav>
        <h1>Could not read this snapshot</h1>
        <section className="panel" aria-label="Error">
          <p className="job-message">
            Its graph file is from another schema version or is damaged, so this state cannot be shown. Nothing was changed.
          </p>
          <div className="job-actions">
            <a className="btn" href={`${statesHref}/${encodeURIComponent(stateId)}`}>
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
  const { graph: g, state: s } = loaded;
  const snap = g.snapshot;
  const vp = obj(snap?.viewport);
  const viewportName = text(vp?.name);
  const vpW = num(vp?.width);
  const vpH = num(vp?.height);
  const route = text(s.route);
  const title = text(s.title);
  const shot = obj(s.screenshot);
  const shotW = num(shot?.width) ?? 0;
  const shotH = num(shot?.height) ?? 0;
  const src = shot && shotW > 0 && shotH > 0 ? `/api/screenshot/${encodeURIComponent(id)}/${encodeURIComponent(stateId)}` : null;
  const coverage = stateCoverage({ explored: s.explored === true, actionsCapped: Number(s.actionsCapped) || 0, depthCapped: s.depthCapped === true });
  const setCrumb = isSetId(snap?.crawlSet) ? { href: `/sets/${encodeURIComponent(snap.crawlSet)}`, label: `${text(snap.target)} · ${text(snap.role)}` } : null;
  const viewportLabel = `${viewportName}${vpW !== null && vpH !== null ? ` ${vpW}×${vpH}` : ""}`;
  const switcher = loadSwitcher(snap?.crawlSet, id, stateId);
  // The panel's URL state, each value checked against a fixed list before use and never echoed.
  const scope: Scope = first(sp.scope) === "page" ? "page" : "fold";
  const curvesList = readCurves();
  const curves = curvesParam(first(sp.curves), curvesList);
  const scores = readScores(id, curves as CurvesSelection);
  const { findings, judgement } = loadRunQuality(id);
  const judged = judgement.status === "available" ? judgement.data.states.find((entry) => entry.state === stateId) : undefined;
  const layers = [controlsLayer(s)];
  if (findings.status === "available") layers.push(findingsLayer(findings.data.findings.filter((entry) => entry.state === stateId)));
  if (judged) layers.unshift(judgementLayer(judged.tiles, shotW, vpH));
  return (
    <>
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <ol>
          <li>
            <a href="/">Crawl sets</a>
          </li>
          {setCrumb && (
            <li>
              <a href={setCrumb.href}>{setCrumb.label}</a>
            </li>
          )}
          <li>
            <a href={statesHref}>{viewportLabel} · States</a>
          </li>
          <li aria-current="page">{route || "(no route)"}</li>
        </ol>
      </nav>
      <div className="title-row">
        <h1 className="state-title" data-state-title>
          {route || "(no route)"} · “{title}”
        </h1>
        <CoverageLabel coverage={coverage} />
        <span className="tag" data-state-id>
          {stateId}
        </span>
        {switcher.kind === "ok" && isSetId(snap?.crawlSet) && (
          <a className="btn" href={compareHref(snap.crawlSet, { snapshot: id, state: stateId, scope, curves })} data-compare-link>
            Compare viewports
          </a>
        )}
      </div>
      <ScreenshotOverlay
        src={src}
        width={shotW}
        height={shotH}
        foldY={vpH}
        foldX={vpW ?? undefined}
        alt={`${viewportLabel} screenshot of “${title || route}”`}
        layers={layers}
        before={
          <>
            <div className="viewport-switcher-slot" data-slot="viewport-switcher">
              {switcher.kind === "ok" && <ViewportSwitcher current={switcher.current} entries={switcher.entries} query={viewQuery(scope, curves)} />}
              {switcher.kind === "error" && <ViewportSwitcherError retryHref={`${statesHref}/${encodeURIComponent(stateId)}`} />}
            </div>
            {findings.status !== "available" && <p className="notice">{findings.status === "missing" ? NOT_CHECKED : findings.message}</p>}
            <section aria-label="Model judgement" className="state-judgement">
              <h2 className="section-heading">Model judgement</h2>
              <p>
                {judged ? judgedReason(judged) : judgement.status === "available" ? `Not judged · ${skippedReason(judgement.data, stateId)}`
                  : judgementNotice(judgement)}
              </p>
            </section>
          </>
        }
        after={
          <>
            <Facts g={g} s={s} />
            <MetricTreePanel
              id={id}
              stateId={stateId}
              setId={isSetId(snap?.crawlSet) ? snap.crawlSet : null}
              scope={scope}
              curves={curves}
              curvesList={curvesList}
              scores={scores}
            />
          </>
        }
      />
    </>
  );
}
