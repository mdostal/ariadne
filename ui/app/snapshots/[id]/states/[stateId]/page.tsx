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
//
// Pass 2, option C "Verdict first": the page opens on one sentence (ui/lib/verdicts.ts stateVerdict:
// controls, how many above the fold and their within-set quintile, risky controls never pressed), then
// tabs for the other states on the same route in this member (option B's sibling tabs). The overlay
// opens on the Risky layer (the risky controls, tagged as in the Controls layer) with Controls one tick
// away (CHANGED default); the side column leads with a Findings card (each risky control and each
// quality finding with "Copy finding", the quality and judgement lines, and the same route in the other
// viewports). Facts and the Metric tree fold; the Metric tree opens by itself when the URL carries its
// scope or curves.
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  isSetId, isSnapshotId, isStateId, LEAF_REGISTRY, leafQuantiles, loadGraph, loadRunQuality, loadSetViewports, NotFoundError, stateCoverage,
  type CurvesSelection, type LeafDef, type LeafQuantiles, type ScoredSubject, type SnapshotGraph,
} from "@/lib/read";
import { text } from "@/lib/format";
import { controlCounts, controlsLayer, findingsLayer, inFold, judgementLayer, riskyLayer, stateControls, cleanBox } from "@/lib/overlay-layers";
import { leavesOf } from "@/lib/leaf-cells";
import { howReached, reachedFrom } from "@/lib/how-reached";
import { quintileBin } from "@/lib/scale";
import { stateVerdict } from "@/lib/verdicts";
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
import { BackLink } from "@/app/components/BackLink";
import { Verdict } from "@/app/components/Verdict";
import { RouteText } from "@/app/components/RouteText";
import { CopyButton, CopyLink } from "@/app/components/ExportBar";
import { MeasureButton } from "@/app/components/MeasureButton";
import { activeMeasureJobFor } from "@/lib/measure";

export const dynamic = "force-dynamic";
// The page's own title (polish-non-motion): the view and the ids it shows, checked, never the query string;
// 'Not found · Ariadne' when the page is the 404, decided by the page's own first read.
export async function generateMetadata({ params }: { params: Promise<{ id: string; stateId: string }> }): Promise<Metadata> {
  const { id, stateId } = await params;
  return { title: load(id, stateId) !== null ? `State ${stateId} · ${id} · Ariadne` : "Not found · Ariadne" };
}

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
    <details className="fold-panel" data-facts>
      <summary>
        <h2 id="facts-heading" className="section-heading fold-heading">
          Facts
        </h2>
        <span className="muted">
          route, URL, headings, depth, page height, controls, coverage, fold{targets.length > 0 ? `, ${targets.length} edge targets` : ""}
        </span>
      </summary>
      <dl className="state-facts fold-body">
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
    </details>
  );
}

// ---------- Metric tree panel (ui-metric-tree-panel) ----------

type SearchParams = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined): string | undefined => (typeof v === "string" ? v : Array.isArray(v) ? v[0] : undefined);
/** The leaf registry by qualified id (`${leafId}@${level}`): units and the informational flag for MetricTree. */
const DEFS: Readonly<Record<string, LeafDef>> = Object.fromEntries(LEAF_REGISTRY.leaves.map((d) => [`${d.id}@${d.level}`, d]));

function MetricTreePanel({ id, stateId, scope, curves, curvesList, scores, open }: {
  id: string; stateId: string; scope: Scope; curves: string; curvesList: CurvesList; scores: ScoresRead;
  /** Open on load: the URL carries the panel's scope or curves (its own form was just applied). */
  open: boolean;
}) {
  const here = `/snapshots/${encodeURIComponent(id)}/states/${encodeURIComponent(stateId)}`;
  const scored = scores.kind === "ok" ? scores.scored : null;
  const entry = scored && Object.hasOwn(scored.states, stateId) ? scored.states[stateId] : null;
  const subject = (entry?.[scope] ?? null) as ScoredSubject | null;
  return (
    <details className="fold-panel metric-tree-panel" open={open || undefined} data-metric-tree>
      <summary>
        <h2 id="metric-tree-heading" className="section-heading fold-heading">
          Metric tree
        </h2>
        <span className="muted">
          {subject ? `${subject.families.length} families · ${SCOPE_LABEL[scope]} · ${scoresLabel(scores)}` : "scope, curves, families and leaves"}
        </span>
      </summary>
      <div className="fold-body">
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
        // drift-measure-action: the Measure action in place of the CLI sentence (brief rule (f)).
        <div className="notice" role="note" data-not-measured>
          <p className="job-message">Not measured yet.</p>
          <MeasureButton id={id} kind="snapshot" measured={false} label="Measure this snapshot" initialJob={activeMeasureJobFor(id)} />
        </div>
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
      </div>
    </details>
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
        <BackLink href={statesHref} label="States" />
        <h1 id="page-title">Could not read this snapshot</h1>
        <section className="panel" aria-label="Error">
          <p className="job-message">
            Its graph file is from another schema version or is damaged, so this state cannot be shown. Nothing was changed.
          </p>
          <div className="job-actions">
            <a className="btn" href={`${statesHref}/${encodeURIComponent(stateId)}`}>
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
  const risky = riskyLayer(s);
  const layers = [risky, controlsLayer(s)];
  const stateFindings = findings.status === "available" ? findings.data.findings.filter((entry) => entry.state === stateId) : [];
  const qualityLayer = findings.status === "available" ? findingsLayer(stateFindings) : null;
  if (qualityLayer) layers.push(qualityLayer);
  if (judged) layers.unshift(judgementLayer(judged.tiles, shotW, vpH));

  // ---- the verdict (pass 2): controls, above the fold, the quintile, risky never pressed ----
  const counts = controlCounts(s);
  const visibleControls = stateControls(s).filter((c) => c.visibility !== "hidden");
  const scoredEntry = scores.kind === "ok" && Object.hasOwn(scores.scored.states, stateId) ? scores.scored.states[stateId] : null;
  const leafValue = (sc: "fold" | "page"): number | null => {
    const l = leavesOf((scoredEntry?.[sc] ?? null) as ScoredSubject | null, sc).get("items.controls");
    return l?.raw?.status === "ok" && typeof l.raw.value === "number" ? l.raw.value : null;
  };
  const measuredFold = leafValue("fold");
  const measuredPage = leafValue("page");
  const setId = isSetId(snap?.crawlSet) ? snap.crawlSet : null;
  let quintile: number | null = null;
  if (measuredFold !== null && setId) {
    try {
      const sv = loadSetViewports(setId);
      const member = sv.viewports.find((v) => v.snapshotId === id);
      if (member) {
        const q = (leafQuantiles(setId, { viewportClass: member.class, scope: "fold" }) as LeafQuantiles)["items.controls@state" as keyof LeafQuantiles]?.[`${id}:${stateId}`];
        if (typeof q === "number") quintile = quintileBin(q);
      }
    } catch {
      quintile = null; // no set or unreadable scores: the sentence leaves the quintile out
    }
  }
  const aboveFold = measuredFold ?? (vpH !== null ? visibleControls.filter((c) => inFold(cleanBox(c.box), vpH, vpW ?? Number.POSITIVE_INFINITY)).length : 0);
  const verdict = stateVerdict({
    controls: measuredPage ?? visibleControls.length,
    aboveFold,
    quintile,
    risky: counts.risky,
    byKind: { link: counts.link, action: counts.action, input: counts.input },
    reachedFrom: reachedFrom(g, stateId),
    screens: shotH > 0 && vpH ? shotH / vpH : null,
  });

  // ---- sibling states: the other states on this route in this member (option B's tabs) ----
  const how = howReached(g);
  const siblings = (Array.isArray(g.states) ? g.states : []).filter(
    (st): st is GraphState => typeof st === "object" && st !== null && typeof st.id === "string" && isStateId(st.id) && text(st.route) === route,
  );
  const siblingControls = (sid: string): number | null => {
    if (scores.kind !== "ok" || !Object.hasOwn(scores.scored.states, sid)) return null;
    const l = leavesOf((scores.scored.states[sid]?.fold ?? null) as ScoredSubject | null, "fold").get("items.controls");
    return l?.raw?.status === "ok" && typeof l.raw.value === "number" ? l.raw.value : null;
  };
  /** A tab's name: how the state was reached ("after click …", the crawler's words), else its title, else its id. */
  const tabName = (st: GraphState): string => {
    const h = how.get(st.id) ?? "";
    if (h.startsWith("after ")) return h;
    const t = text(st.title);
    return t ? `“${t}”` : h === "start" ? "(start)" : st.id;
  };
  const metricOpen = first(sp.scope) !== undefined || first(sp.curves) !== undefined;
  const findingText = (label: string): string => `${route || "(no route)"} · ${viewportLabel} · ${label} · state ${stateId} of ${id}`;
  const riskyItems = risky.items;
  return (
    <>
      <BackLink href={statesHref} label={`${viewportLabel} · States`} />
      <div className="title-row">
        {/* One text in every layout ("route · “title”"); the phone layout shows the title first and the
            route on its own line (mobile addendum 4.1, ScreenshotOverlay.css), without moving the DOM. */}
        <h1 id="page-title" className="state-title" data-state-title>
          <span className="state-title-route">{route ? <RouteText route={route} /> : "(no route)"}</span>
          <span className="state-title-sep"> · </span>
          <span className="state-title-text">“{title}”</span>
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
      <Verdict v={verdict} label="State verdict" actions={<CopyLink />} />
      {siblings.length > 1 && (
        <nav className="sibling-tabs" aria-label={`${siblings.length} states on ${route || "(no route)"}`} data-sibling-tabs>
          <span className="eyebrow" aria-hidden="true">
            {siblings.length} states on <span className="mono">{route || "(no route)"}</span>
          </span>
          <ul>
            {siblings.map((st) => {
              const n = siblingControls(st.id);
              return (
                <li key={st.id}>
                  <a
                    className="tab"
                    href={`${statesHref}/${encodeURIComponent(st.id)}${viewQuery(scope, curves)}`}
                    aria-current={st.id === stateId ? "page" : undefined}
                    data-sibling={st.id}
                  >
                    {tabName(st)}
                    {n !== null && <span className="sibling-count"> · {n} above the fold</span>}
                  </a>
                </li>
              );
            })}
          </ul>
        </nav>
      )}
      {/* Pass 3: a bypass past the layer toggles and the screenshot's boxes to the findings. */}
      <a className="skip-local" href="#findings" data-skip-findings>
        Skip to findings
      </a>
      <ScreenshotOverlay
        src={src}
        width={shotW}
        height={shotH}
        foldY={vpH}
        foldX={vpW ?? undefined}
        alt={`${viewportLabel} screenshot of “${title || route}”`}
        layers={layers}
        initiallyHidden={riskyItems.length > 0 ? ["controls"] : []}
        before={
          <>
            <section id="findings" tabIndex={-1} className="panel findings-card" aria-labelledby="findings-heading" data-findings-card>
              <h2 id="findings-heading" className="section-heading">
                Findings <span className="count">{riskyItems.length + stateFindings.length}</span>
              </h2>
              {riskyItems.length + stateFindings.length === 0 ? (
                <p className="muted">No risky control and no quality finding on this state.</p>
              ) : (
                <ul className="finding-list">
                  {riskyItems.map((it, i) => {
                    const where = it.hidden ? "hidden" : vpH !== null && inFold(it.box, vpH, vpW ?? Number.POSITIVE_INFINITY) ? "above the fold" : "below the fold";
                    const words = `${it.label.replace(/^risky: /, "")} ${where}, risky, never pressed${it.url ? ` · leaves to ${it.url}` : ""}`;
                    return (
                      <li key={`r${i}`} data-finding="risky">
                        <span className="finding-tag mono">{it.tag ?? "—"}</span>
                        <span className="finding-text">{words}</span>
                        <CopyButton text={findingText(words)} label="Copy finding" name={it.tag ?? it.label} className="btn btn-quiet" />
                      </li>
                    );
                  })}
                  {(qualityLayer?.items ?? []).map((it, i) => (
                    <li key={`f${i}`} data-finding="quality">
                      <span className="finding-tag mono">F{i + 1}</span>
                      <span className="finding-text">{it.label}</span>
                      <CopyButton text={findingText(it.label)} label="Copy finding" name={`F${i + 1}`} className="btn btn-quiet" />
                    </li>
                  ))}
                </ul>
              )}
              <dl className="finding-facts">
                <dt>Quality</dt>
                <dd>
                  {findings.status === "available" ? `${stateFindings.length} ${stateFindings.length === 1 ? "finding" : "findings"} from ariadne check` : findings.status === "missing" ? NOT_CHECKED : findings.message}
                </dd>
              </dl>
              <section aria-label="Model judgement" className="state-judgement">
                <h3 className="section-heading">Model judgement</h3>
                <p>
                  {judged ? judgedReason(judged) : judgement.status === "available" ? `Not judged · ${skippedReason(judgement.data, stateId)}`
                    : judgementNotice(judgement)}
                </p>
              </section>
              <div className="viewport-switcher-slot" data-slot="viewport-switcher">
                {switcher.kind === "ok" && <ViewportSwitcher current={switcher.current} entries={switcher.entries} query={viewQuery(scope, curves)} />}
                {switcher.kind === "error" && <ViewportSwitcherError retryHref={`${statesHref}/${encodeURIComponent(stateId)}`} />}
              </div>
            </section>
          </>
        }
        after={
          <>
            <Facts g={g} s={s} />
            <MetricTreePanel
              id={id}
              stateId={stateId}
              scope={scope}
              curves={curves}
              curvesList={curvesList}
              scores={scores}
              open={metricOpen}
            />
          </>
        }
      />
    </>
  );
}
