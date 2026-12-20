// FlowSteps (G1 brief view 10b; ui-flows): a flow's path at one member as an ordered table. Each row
// is one step: its number (the row header), a thumbnail of its from-state with the pressed control
// outlined (ScreenshotOverlay, 'thumb' variant, a one-item layer), the action in words, engine A's
// operators in relative/predicted seconds (OperatorBreakdown) and the subtotal, then engine B's
// operators and subtotal for the same step (EngineAB's EngineBCells, ui-engine-ab view 10c): the two
// engines are aligned by Operator.step, never operator by operator.
//
// - The thumbnail is a static 16:9 crop of the from-state's screenshot around the pressed control, loaded
//   lazily; it links to State detail of the from-state (pointer and touch only: the named state link under
//   it goes to the same page). No thumbnail scrolls (mobile-flow-detail, mobile addendum 7.1).
// - A blocked step (the last control of a `to.control` flow, or a joined segment's end) is drawn in the
//   'blocked' kind, the risky style (double outline, hatched), and its action adds
//   "Blocked: never pressed (<risk kind>)".
// - A joined flow's steps are grouped under "Segment n · role <role>", and between two segments a
//   full-width hatched row reads "role switch: declared seam, not crawled", so a screen reader meets
//   it between the two segments.
// - A step whose state is not in this member's graph (a joined flow's later segment comes from
//   another crawl set) or has no screenshot shows the "No screenshot" placeholder, the crop's size.
//
// Phone layout, (max-width: 720px) (mobile addendum 1.8 and 7.1): the same table, rendered once, is a list
// of cards through the shared .card-table classes of globals.css. Every value cell starts with its column's
// name in a .card-label span (shown on cards only); flows.css puts the number and the action first, then
// the thumbnail and the state link, then engine A's operators and subtotal, then engine B's. The segment
// rows are .card-band bands and the seam row a full-width hatched band.
//
// Every crawled string (titles, routes, control names, a navigate step's URL) is a React text node or
// attribute value; a URL goes through CrawledLink. The page prepares the rows from the read library;
// nothing here reads or computes. Server component.
import type { ReactNode } from "react";
import type { Box } from "../../../src/model.ts";
import type { Operator } from "@/lib/read";
import type { OverlayLayer, OverlayLegendEntry } from "@/lib/overlay-layers";
import { SEAM_TEXT } from "@/lib/flows-view";
import { CrawledLink } from "./CrawledLink";
import { Icon } from "./Icon";
import { EngineBCells } from "./EngineAB";
import { CardLabel, OPERATOR_KEY, OperatorList, Subtotal } from "./OperatorBreakdown";
import { NoValue } from "./ScoreScale";
import { ScreenshotOverlay } from "./ScreenshotOverlay";

/** The step layer's legend: the outline of the pressed control, and the risky style for a blocked one. */
export const STEP_LEGEND: OverlayLegendEntry[] = [
  { kind: "pressed", label: "pressed control", style: "solid" },
  { kind: "blocked", label: "blocked, never pressed", style: "hatched" },
];

export interface StepView {
  /** 1-based. */
  n: number;
  segment: number;
  /** The from-state's title (crawled), or its route when it has none. */
  title: string;
  route: string;
  /** State detail of the from-state, from checked ids; null when the state is not in this member's graph. */
  stateHref: string | null;
  inGraph: boolean;
  thumb: { src: string; width: number; height: number } | null;
  action: string;
  navigateUrl: string | null;
  blocked: string | null;
  control: { box: Box; label: string } | null;
  /** Engine A's operators for this step; null when engine A has no timing for the flow. */
  operators: Operator[] | null;
  subtotal: number | null;
  /** Engine B's operators for this step (empty: none for this step); null when the flow has no timings.B. */
  bOperators: Operator[] | null;
  bSubtotal: number | null;
}

/** The steps table's column count: #, from state, action, then each engine's operators and subtotal. */
const COLUMNS = 7;

function stepLayer(s: StepView): OverlayLayer {
  return {
    id: "step",
    name: "Step control",
    letter: "S",
    legend: STEP_LEGEND,
    items: s.control ? [{ box: s.control.box, kind: s.blocked ? "blocked" : "pressed", label: `${s.blocked ? "blocked" : "pressed"}: ${s.control.label}` }] : [],
  };
}

function StepRow({ s, label, bLabel }: { s: StepView; label: string | null; bLabel: string | null }) {
  const shown = s.title || s.route || "(untitled state)";
  const alt = `Step ${s.n}: ${shown}${s.control ? `, ${s.control.label} outlined` : ""}`;
  return (
    <tr data-step={s.n} data-segment={s.segment} data-blocked={s.blocked ? "" : undefined}>
      <th scope="row" className="step-n">
        <CardLabel>Step </CardLabel>
        {s.n}
      </th>
      <td className="step-from">
        <CardLabel>From state</CardLabel>
        {s.thumb ? (
          <ScreenshotOverlay
            variant="thumb"
            src={s.thumb.src}
            width={s.thumb.width}
            height={s.thumb.height}
            foldY={null}
            alt={alt}
            layers={[stepLayer(s)]}
            href={s.stateHref}
          />
        ) : (
          <p className="shot-missing ov-thumb-missing" data-no-screenshot>
            {s.inGraph ? "No screenshot" : "No screenshot: this state is in another crawl set"}
          </p>
        )}
        <span className="step-state">
          {s.stateHref ? (
            <a href={s.stateHref} data-state-link>
              {shown}
            </a>
          ) : (
            shown
          )}
          {s.route && s.route !== shown && <span className="step-route mono">{s.route}</span>}
        </span>
      </td>
      <td className="step-action">
        <CardLabel>Action</CardLabel>
        <span data-action>{s.action}</span>
        {s.navigateUrl !== null && (
          <>
            {" "}
            <span data-navigate>
              <CrawledLink url={s.navigateUrl} />
            </span>
          </>
        )}
        {s.blocked && (
          <strong className="step-blocked" data-blocked-text>
            {s.blocked}
          </strong>
        )}
      </td>
      <td className="step-ops" data-engine="A">
        <CardLabel>{label ? `A operators · ${label}` : "A operators"}</CardLabel>
        {s.operators ? <OperatorList operators={s.operators} /> : <NoValue>not timed</NoValue>}
      </td>
      <td className="step-subtotal" data-engine="A" data-subtotal={s.subtotal ?? undefined}>
        <CardLabel>A subtotal</CardLabel>
        {s.subtotal !== null && label !== null ? <Subtotal seconds={s.subtotal} label={label} engine="A" /> : "—"}
      </td>
      <EngineBCells operators={s.bOperators} subtotal={s.bSubtotal} label={bLabel} />
    </tr>
  );
}

export function FlowSteps({ steps, seams, roles, joined, label, bLabel, caption, note }: {
  steps: StepView[];
  /** Indices of the first step of every later segment (FlowPath.seams). */
  seams: readonly number[];
  /** Each segment's role from the measure config, or null. */
  roles: readonly (string | null)[];
  joined: boolean;
  /** flowTimingLabel for this member's engine A timing; null when there is none. */
  label: string | null;
  /** flowTimingLabel for this member's engine B timing; null when the flow has no timings.B. */
  bLabel: string | null;
  caption: string;
  /** What sits between the steps and the operator key (the page's engine note). */
  note?: ReactNode;
}) {
  const seamAt = new Set(seams.filter((i) => i > 0 && i < steps.length));
  // Contiguous runs of steps, cut at each seam (a joined flow) or nowhere (one segment).
  const groups: StepView[][] = [];
  steps.forEach((s, i) => {
    if (i === 0 || seamAt.has(i) || s.segment !== steps[i - 1].segment) groups.push([s]);
    else groups[groups.length - 1].push(s);
  });
  return (
    <>
      <div className="ov-legend flow-steps-legend" role="group" aria-labelledby="step-legend-title" data-legend="step">
        <span id="step-legend-title" className="eyebrow">
          Legend · thumbnails
        </span>
        <ul>
          {STEP_LEGEND.map((e) => (
            <li key={e.kind} data-legend-kind={e.kind}>
              <span className="ov-sample" data-style={e.style} aria-hidden="true" />
              {e.label}
              <span className="sr-only"> ({e.style === "hatched" ? "double outline, hatched fill" : `${e.style} outline`})</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="table-scroll" role="region" aria-labelledby="flow-steps-caption" tabIndex={0}>
        <table className="facts flow-steps card-table" data-steps>
          <caption id="flow-steps-caption">{caption}</caption>
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">From state</th>
              <th scope="col">Action</th>
              <th scope="col">
                A operators
                {label && (
                  <span className="th-note" data-engine="A">
                    {label}
                  </span>
                )}
              </th>
              <th scope="col">A subtotal</th>
              <th scope="col" className="engine-b-start">
                B operators
                {bLabel && (
                  <span className="th-note" data-engine="B">
                    {bLabel}
                  </span>
                )}
              </th>
              <th scope="col">B subtotal</th>
            </tr>
          </thead>
          {groups.map((g, gi) => (
            <tbody key={gi} data-segment-group={g[0].segment}>
              {gi > 0 && seamAt.has(g[0].n - 1) && (
                <tr className="seam-row" data-seam>
                  <td colSpan={COLUMNS}>
                    <span className="seam-band">
                      <Icon name="arrow-left-right" />
                      {SEAM_TEXT}
                    </span>
                  </td>
                </tr>
              )}
              {joined && (
                <tr className="segment-row card-band">
                  <th scope="rowgroup" colSpan={COLUMNS} data-segment-heading={g[0].segment}>
                    Segment {g[0].segment + 1}
                    {roles[g[0].segment] ? ` · role ${roles[g[0].segment]}` : ""}
                  </th>
                </tr>
              )}
              {g.map((s) => (
                <StepRow key={s.n} s={s} label={label} bLabel={bLabel} />
              ))}
            </tbody>
          ))}
        </table>
      </div>
      {note}
      <p className="muted op-key" data-operator-key>
        Operators: {OPERATOR_KEY.map(([k, v]) => `${k} ${v}`).join(" · ")}. Engine B&apos;s operators name the Cogulator operator in
        parentheses (Look and Cognitive_processor are both M). Every figure is relative/predicted, never measured time.
      </p>
    </>
  );
}
