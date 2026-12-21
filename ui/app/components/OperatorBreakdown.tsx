// OperatorBreakdown (G1 brief view 10b, rule (c); ui-flows): one engine's operators for one step, the
// step's subtotal, and an engine's total tile, every seconds figure with the relative/predicted label
// (engine A's, and since ui-engine-ab engine B's beside it, view 10c: components/EngineAB.tsx).
// Seconds are relative predictions from borrowed constants, never measured time: no figure here carries
// a bare "s". The label comes from the read library (flowTimingLabel); the operators and seconds come
// from scores.json (PathTiming). Nothing here times anything. Server component, no state.
//
// Phone layout (mobile-flow-detail): a step's operators and subtotal are cells of the steps table, which
// the shared .card-table classes turn into a card; each cell starts with a CardLabel naming its column,
// so the operators and the subtotal sit below the action with their names. Wording and labels unchanged.
import type { ReactNode } from "react";
import type { Operator } from "@/lib/read";
import { operatorText, totalText } from "@/lib/flows-view";

/** What the operator codes mean (docs/flows.md "Operators"), shown once under the steps table. */
export const OPERATOR_KEY: readonly [string, string][] = [
  ["M", "mental preparation"],
  ["CHOICE", "choosing among the screen's options"],
  ["P", "pointing"],
  ["B", "button press or release"],
  ["TAP", "touch tap"],
  ["H", "hand moves between mouse and keyboard"],
  ["K", "keystroke"],
  ["SCROLL", "scrolling"],
  ["R", "system response"],
];

/**
 * A value cell's column name on a card: the shared .card-label (globals.css shows it at 720 px and under
 * only, where the table's header row is out of the tree), first in its cell.
 */
export function CardLabel({ children }: { children: ReactNode }) {
  return <span className="card-label">{children}</span>;
}

/** One step's operators, in order: "M 1.35 · P 1.10 · B 0.10 …", with each operator's note when it has one. */
export function OperatorList({ operators }: { operators: readonly Operator[] }) {
  if (operators.length === 0) return <span className="muted">no operators</span>;
  return (
    <ul className="op-list" data-operators>
      {operators.map((o, i) => (
        <li key={i} data-op={o.op}>
          <span className="op-code">{o.op}</span> {operatorText(o.seconds)}
          {typeof o.note === "string" && o.note !== "" && <span className="op-note"> ({o.note})</span>}
        </li>
      ))}
    </ul>
  );
}

/** A step's subtotal: the sum of its operators to 0.1, then the label of the engine (`engine`, 'A' or 'B') that timed it. */
export function Subtotal({ seconds, label, engine = "A" }: { seconds: number; label: string; engine?: string }) {
  return (
    <span className="seconds" data-seconds={seconds} data-engine={engine}>
      <span className="seconds-value">{totalText(seconds)}</span> <span className="seconds-label">{label}</span>
    </span>
  );
}

/**
 * One engine's total tile (view 10b; view 10c has one per engine, "Engine A" and "Engine B"): the total
 * to 0.1 in rule (c)'s format, or the designed words when that engine has no timing (`failed`), with an
 * optional designed reason under them.
 */
export function TotalTile({ seconds, label, failed, engine = "A", reason = null }: {
  seconds: number | null; label: string | null; failed: string | null; engine?: string; reason?: string | null;
}) {
  return (
    <div className="fact-tile flow-total" data-total data-engine={engine}>
      <dt>Engine {engine}</dt>
      {seconds !== null && label !== null ? (
        <dd>
          <span className="flow-total-value" data-total-seconds={seconds}>
            {totalText(seconds)}
          </span>{" "}
          <span className="seconds-label" data-timing-label>
            {label}
          </span>
        </dd>
      ) : (
        <dd className="muted" data-timing-failed>
          {failed}
          {reason && (
            <span className="cell-note flow-total-reason" data-timing-reason>
              {" "}
              {reason}
            </span>
          )}
        </dd>
      )}
    </div>
  );
}
