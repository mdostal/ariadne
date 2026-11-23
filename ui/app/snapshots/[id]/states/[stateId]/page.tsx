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
// leaves the slot empty.
//
// Not here yet: the metric tree and scores (3a/3b), and Epic 2's accessibility and contrast layers.
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isSetId, isSnapshotId, isStateId, loadGraph, NotFoundError, stateCoverage, type SnapshotGraph } from "@/lib/read";
import { text } from "@/lib/format";
import { controlCounts, controlsLayer } from "@/lib/overlay-layers";
import { loadSwitcher } from "@/lib/same-route";
import { CoverageLabel } from "../../../../components/Badges";
import { CrawledLink } from "../../../../components/CrawledLink";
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

export default async function StateDetail({ params }: { params: Promise<{ id: string; stateId: string }> }) {
  const { id, stateId } = await params;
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
      </div>
      <ScreenshotOverlay
        src={src}
        width={shotW}
        height={shotH}
        foldY={vpH}
        foldX={vpW ?? undefined}
        alt={`${viewportLabel} screenshot of “${title || route}”`}
        layers={[controlsLayer(s)]}
        before={
          <div className="viewport-switcher-slot" data-slot="viewport-switcher">
            {switcher.kind === "ok" && <ViewportSwitcher current={switcher.current} entries={switcher.entries} />}
            {switcher.kind === "error" && <ViewportSwitcherError retryHref={`${statesHref}/${encodeURIComponent(stateId)}`} />}
          </div>
        }
        after={<Facts g={g} s={s} />}
      />
    </>
  );
}
