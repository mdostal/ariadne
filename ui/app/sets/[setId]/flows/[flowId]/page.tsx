// /sets/[setId]/flows/[flowId]: Flow detail (G1 brief, view 10b; ui-flows). One flow of a crawl set at
// one member (member tabs; a member where the flow was not found says so on its tab): the title (name,
// kind tag, status badge, id), the summary tiles (the total in rule (c)'s format; steps, clicks, typing;
// screens, branches, fewest hops) and the steps table (FlowSteps): a thumbnail of each step's from-state
// with the pressed control outlined, the action in words, engine A's operators in relative/predicted
// seconds and the subtotal. A joined flow's steps are grouped by segment with the seam band between;
// a blocked control is drawn in the risky style with "Blocked: never pressed (<risk kind>)".
// ui-engine-ab (view 10c): the total tile is three (Engine A, Engine B, Difference, EngineAB.tsx) with
// the D12 caveat under them, and each step row carries engine B's operators and subtotal beside A's,
// aligned by step. No timings.B reads "engine B not measured"; a failure recorded in timingErrors adds
// the designed reason, never the raw one.
//
// The flow id is checked with isFlowId (a declared slug or auto:<state id>) and the member against the
// set's viewport names; anything else, and an id no member has, is the 404 page. Nothing is echoed.
// Reads only through @/lib/read: loadSetViewports, loadScores per member (the tabs' statuses; cached
// by content), flowTimingLabel, and loadGraph for the shown member (state titles, screenshot sizes).
// Screenshots are served by /api/screenshot, which resolves files only through the read library.
// Read-only; nothing here computes a timing.
//
// Flow names, state titles, routes and control names are rendered as React text nodes or attribute
// values; a navigate step's URL goes through CrawledLink (SEC MOD-1).
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import {
  flowTimingLabel, isFlowId, isSetId, isSnapshotId, isStateId, loadGraph, loadSetViewports,
  type CurvesSelection, type FlowRecord, type LoadedScores, type SetViewports, type SnapshotGraph,
} from "@/lib/read";
import { text } from "@/lib/format";
import {
  actionWords, blockedText, controlLabel, declaredSegments, decodeFlowParam, ENGINE_B_FAILED_TEXT, ENGINE_B_MISSING_TEXT, engineTiming, flowHref,
  flowsPath, flowValue, kindTag, navigateUrl, PARTIAL_PATH_TEXT, segmentRole, segmentView, stepOperators, subtotalOf, TIMING_FAILED_TEXT,
} from "@/lib/flows-view";
import { cleanBox } from "@/lib/overlay-layers";
import { curvesParam, readCurves, readScores, type ScoresRead } from "@/lib/scores-view";
import { FlowKindTag, FlowStatusBadge, StaleBadge } from "../../../../components/Badges";
import { EngineCaveat, EngineTiles, type EngineTotal } from "../../../../components/EngineAB";
import { FlowSteps, type StepView } from "../../../../components/FlowSteps";
import { SetTabs } from "../../../../components/SetTabs";
import "../../../../components/ScreenshotOverlay.css";
import "../../../../snapshots/[id]/states/states-table.css";
import "../flows.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Flow · Ariadne" };

type SearchParams = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined): string | undefined => (typeof v === "string" ? v : Array.isArray(v) ? v[0] : undefined);

interface Member {
  name: string;
  size: string;
  snapshotId: string | null;
  scores: ScoresRead | null;
  record: FlowRecord | null;
}

function readSet(setId: string): SetViewports | null {
  if (!isSetId(setId)) return null;
  try {
    return loadSetViewports(setId);
  } catch {
    return null; // a refused, unknown or unreadable set.json: the 404 page, never a 500
  }
}

function recordOf(scores: ScoresRead | null, flowId: string): FlowRecord | null {
  if (scores?.kind !== "ok") return null;
  const flows = scores.scored.raw.flows;
  if (typeof flows !== "object" || flows === null || !Object.hasOwn(flows, flowId)) return null;
  const f = flows[flowId];
  return typeof f === "object" && f !== null ? f : null;
}

function graphOf(snapshotId: string): SnapshotGraph | null {
  try {
    return loadGraph(snapshotId);
  } catch {
    return null;
  }
}

type GraphState = SnapshotGraph["states"][number];

/** The step rows of `rec` at `m`: from-state facts from the member graph, operators from engine A's and engine B's timings. */
function stepViews(rec: FlowRecord, m: Member, graph: SnapshotGraph | null, curvesQuery: string): StepView[] {
  const steps = Array.isArray(rec.path?.steps) ? rec.path.steps : [];
  const states = new Map<string, GraphState>();
  for (const s of Array.isArray(graph?.states) ? graph.states : []) if (s && typeof s.id === "string") states.set(s.id, s);
  const ops = Array.isArray(rec.timings?.A?.operators) ? rec.timings.A.operators : null;
  const b = engineTiming(rec, "B");
  return steps.map((step, i) => {
    const st = typeof step.from === "string" ? states.get(step.from) : undefined;
    const shot = st?.screenshot;
    const w = typeof shot?.width === "number" ? shot.width : 0;
    const h = typeof shot?.height === "number" ? shot.height : 0;
    const okIds = m.snapshotId !== null && isStateId(step.from);
    const mine = ops ? ops.filter((o) => o?.step === i && typeof o.seconds === "number" && Number.isFinite(o.seconds)) : null;
    const bOps = stepOperators(b, i);
    const label = controlLabel(step);
    return {
      n: i + 1,
      segment: typeof step.segment === "number" ? step.segment : 0,
      title: text(st?.title),
      route: text(st?.route),
      stateHref: st && okIds ? `/snapshots/${encodeURIComponent(m.snapshotId as string)}/states/${encodeURIComponent(step.from)}${curvesQuery}` : null,
      inGraph: st !== undefined,
      thumb: st && okIds && shot && w > 0 && h > 0
        ? { src: `/api/screenshot/${encodeURIComponent(m.snapshotId as string)}/${encodeURIComponent(step.from)}`, width: w, height: h }
        : null,
      action: actionWords(step),
      navigateUrl: navigateUrl(step),
      blocked: step.blocked ? blockedText(step) : null,
      control: step.control && label ? { box: cleanBox(step.control.box), label } : null,
      operators: mine,
      subtotal: mine ? mine.reduce((n, o) => n + o.seconds, 0) : null,
      bOperators: bOps,
      bSubtotal: subtotalOf(bOps),
    };
  });
}

function Tiles({ rec, a, b }: { rec: FlowRecord; a: EngineTotal; b: EngineTotal }) {
  const v = (id: string): string => {
    const x = flowValue(rec, id);
    return x === null ? "—" : String(x);
  };
  return (
    <dl className="fact-tiles flow-tiles">
      <EngineTiles a={a} b={b} />
      <div className="fact-tile">
        <dt>Steps · clicks · typing</dt>
        <dd data-counts>
          {v("path.steps")} · {v("path.clicks")} · {v("path.typing")}
          <span className="cell-note"> (typing in characters)</span>
        </dd>
      </div>
      <div className="fact-tile">
        <dt>Screens · branches · fewest hops</dt>
        <dd>
          {v("path.screens")} · {v("path.branches")} · {rec.fewestHops ?? v("path.fewestHops")}
        </dd>
      </div>
    </dl>
  );
}

export default async function FlowDetail({ params, searchParams }: {
  params: Promise<{ setId: string; flowId: string }>; searchParams: Promise<SearchParams>;
}) {
  const { setId, flowId: rawFlowId } = await params;
  const sp = await searchParams;
  const flowId = decodeFlowParam(rawFlowId);
  if (!isFlowId(flowId)) notFound();
  const set = readSet(setId);
  if (!set) notFound();

  const curvesList = readCurves();
  const curves = curvesParam(first(sp.curves), curvesList);
  const curvesQuery = curves !== "current" ? `?curves=${encodeURIComponent(curves)}` : "";

  const members: Member[] = set.viewports.map((v) => {
    const snapshotId = v.snapshotId && isSnapshotId(v.snapshotId) ? v.snapshotId : null;
    const scores = snapshotId ? readScores(snapshotId, curves as CurvesSelection) : null;
    return { name: v.name, size: `${v.width}×${v.height}`, snapshotId, scores, record: recordOf(scores, flowId) };
  });
  if (!members.some((m) => m.record)) notFound();

  const asked = first(sp.member);
  const m = members.find((x) => x.name === asked && x.record)
    ?? members.find((x) => x.record?.status === "resolved")
    ?? (members.find((x) => x.record) as Member);
  const rec = m.record as FlowRecord;
  const scored = (m.scores as { scored: LoadedScores }).scored;
  const resolved = rec.status === "resolved" && rec.path !== null && typeof rec.path === "object";
  const name = text(rec.name) || flowId;
  const kind = kindTag(rec.kind, flowId);
  const timingA = rec.timings?.A;
  const label = resolved && timingA ? flowTimingLabel(scored.raw, timingA) : null;
  const timingB = resolved ? engineTiming(rec, "B") : null;
  const bLabel = timingB ? flowTimingLabel(scored.raw, timingB) : null;
  const bFailed = typeof scored.raw.timingErrors === "object" && scored.raw.timingErrors !== null
    && Object.hasOwn(scored.raw.timingErrors, flowId) && typeof scored.raw.timingErrors[flowId]?.B === "string";
  const totalA: EngineTotal = {
    seconds: typeof timingA?.seconds === "number" && Number.isFinite(timingA.seconds) ? timingA.seconds : null, label, missing: TIMING_FAILED_TEXT,
  };
  const totalB: EngineTotal = { seconds: timingB?.seconds ?? null, label: bLabel, missing: ENGINE_B_MISSING_TEXT, reason: bFailed ? ENGINE_B_FAILED_TEXT : null };
  const coverage = (rec.leaves as Record<string, { coverage?: unknown } | undefined>)?.["path.steps"]?.coverage;
  const notFoundWhy = Object.values(rec.leaves ?? {}).find((v) => typeof v?.error === "string")?.error;
  const graph = resolved && m.snapshotId ? graphOf(m.snapshotId) : null;
  // Segments are bounded by the declaration (or the seams) and the steps, never by a stored number.
  const rawSteps = resolved ? stepViews(rec, m, graph, curvesQuery) : [];
  const declared = declaredSegments(scored.raw.measureConfig?.flows, flowId);
  const seg = segmentView(rawSteps.map((s) => s.segment), rec.path?.seams, declared);
  const steps = rawSteps.map((s, i) => ({ ...s, segment: seg.segments[i] }));
  const roles = Array.from({ length: seg.count }, (_, i) => segmentRole(scored.raw.measureConfig?.flows, flowId, i));
  const memberHref = (x: Member): string => {
    const q = new URLSearchParams();
    q.set("member", x.name);
    if (curves !== "current") q.set("curves", curves);
    return `${flowHref(set.id, flowId)}?${q.toString()}`;
  };

  return (
    <>
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <ol>
          <li>
            <a href="/">Crawl sets</a>
          </li>
          <li>
            <a href={`/sets/${encodeURIComponent(set.id)}`}>
              {set.target} · {set.role}
            </a>
          </li>
          <li>
            <a href={`${flowsPath(set.id)}${curvesQuery}`}>Flows</a>
          </li>
          <li aria-current="page">{name}</li>
        </ol>
      </nav>
      <div className="title-row flow-title">
        <h1>{name}</h1>
        <FlowKindTag kind={kind} />
        <FlowStatusBadge status={rec.status === "resolved" ? "resolved" : "not-found"} />
        <span className="mono" data-flow-id>
          {flowId}
        </span>
        {scored.stale && <StaleBadge reason={scored.stale} remeasure />}
      </div>
      <SetTabs setId={set.id} target={set.target} here="flows" />

      <nav className="member-tabs flow-member-tabs" aria-label="Members">
        <ul>
          {members.map((x) => {
            const status = x.record ? (x.record.status === "resolved" ? null : "not found") : x.snapshotId ? "not measured" : "not crawled";
            const words = `${x.name} ${x.size}${status ? ` · ${status}` : ""}`;
            return (
              <li key={x.name}>
                {x.record ? (
                  <a className="tab" href={memberHref(x)} aria-current={x === m ? "page" : undefined} data-member={x.name} data-member-status={status ?? "resolved"}>
                    {words}
                  </a>
                ) : (
                  <span className="tab tab-off" data-member={x.name} data-member-status={status ?? ""}>
                    {words}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      </nav>

      {!resolved ? (
        <section className="panel flow-not-found" aria-labelledby="not-found-heading" data-not-found>
          <h2 id="not-found-heading" className="section-heading">
            <FlowStatusBadge status="not-found" />
          </h2>
          <p>No path matched this flow at {m.name}.</p>
          {typeof notFoundWhy === "string" && notFoundWhy !== "" && (
            <p className="muted">
              Reason recorded by measure: <span className="flow-error" data-not-found-reason>{notFoundWhy.slice(0, 400)}</span>
            </p>
          )}
        </section>
      ) : (
        <>
          <Tiles rec={rec} a={totalA} b={totalB} />
          <EngineCaveat />
          {coverage !== undefined && coverage !== "complete" && (
            <p className="notice" role="note" data-partial-path>
              {PARTIAL_PATH_TEXT}
            </p>
          )}
          {!graph && (
            <p className="notice" role="note">
              Could not read this member&apos;s graph, so the steps show no thumbnails.
            </p>
          )}
          <section aria-labelledby="steps-heading" className="flow-steps-section">
            <h2 id="steps-heading" className="section-heading">
              Steps<span className="count"> {steps.length}</span>
            </h2>
            <FlowSteps
              steps={steps}
              seams={Array.isArray(rec.path?.seams) ? rec.path.seams : []}
              roles={roles}
              joined={kind === "joined" || seg.count > 1}
              label={label}
              bLabel={bLabel}
              caption={`${name} · ${m.name} ${m.size} · ${steps.length} ${steps.length === 1 ? "step" : "steps"}`}
            />
          </section>
        </>
      )}
    </>
  );
}
