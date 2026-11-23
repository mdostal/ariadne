// OperatorBreakdown (G1 brief view 10b, rule (c); ui-flows): engine A's operators for one step, the
// step's subtotal, and the flow's total tile, every seconds figure with the relative/predicted label.
// Seconds are relative predictions from borrowed constants, never measured time: no figure here carries
// a bare "s". The label comes from the read library (flowTimingLabel); the operators and seconds come
// from scores.json (PathTiming). Nothing here times anything. Server component, no state.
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

/** A step's subtotal: the sum of its operators to 0.1, then the label. */
export function Subtotal({ seconds, label }: { seconds: number; label: string }) {
  return (
    <span className="seconds" data-seconds={seconds}>
      <span className="seconds-value">{totalText(seconds)}</span> <span className="seconds-label">{label}</span>
    </span>
  );
}

/** The flow's total tile (view 10b): the total to 0.1 in rule (c)'s format, or the designed words when engine A has no timing. */
export function TotalTile({ seconds, label, failed }: { seconds: number | null; label: string | null; failed: string | null }) {
  return (
    <div className="fact-tile flow-total" data-total>
      <dt>Total</dt>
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
        </dd>
      )}
    </div>
  );
}
