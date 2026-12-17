// The contents of a raw-leaf, family-score and complexity cell (G1 brief rules (a) and (c)), shared by
// the States table and Viewport compare so both draw a value the same way. The page owns the <td> (its
// data attributes and position); these render what goes inside it. Server components: no state.
import { familiesCounted, leavesCounted, type ScoredFamily, type ScoredSubject } from "@/lib/read";
import type { LeafCell } from "@/lib/leaf-cells";
import { complexityReasonText, formatValue, reasonText } from "@/lib/score-words";
import { NoValue, PlainValue, RelativeMark, ScorePill } from "./ScoreScale";

/**
 * A raw leaf: the designed words when it has no value; the value and unit with its score pill when the
 * selected curves calibrate it; else the value in the relative palette when `quantile` (leafQuantiles,
 * for this member's viewport class) is given, or as plain text. A 'whole' value carries the tag.
 */
export function LeafValue({ cell, unit, quantile, value, wholeTag = true }: {
  cell: LeafCell; unit: string; quantile: number | undefined;
  /** The value as shown, when it is not formatValue's (flow seconds: one decimal, ui-flows). */
  value?: string;
  /** Tag a 'whole' value "whole" (rule (c)); off on the Flows table, where every value is whole-flow. */
  wholeTag?: boolean;
}) {
  if (cell.kind === "none") return <NoValue>{cell.words}</NoValue>;
  const valueText = `${value ?? formatValue(cell.value)} ${unit}`;
  const whole = wholeTag && cell.leaf.scope === "whole" ? <span className="tag">whole</span> : null;
  if (cell.leaf.calibration === "calibrated" && typeof cell.leaf.score === "number") {
    return (
      <span className="cell-line">
        <PlainValue>{valueText}</PlainValue> <ScorePill score={cell.leaf.score} /> {whole}
      </span>
    );
  }
  return (
    <span className="cell-line">
      {typeof quantile === "number" ? <RelativeMark quantile={quantile}>{valueText}</RelativeMark> : <PlainValue>{valueText}</PlainValue>} {whole}
    </span>
  );
}

/** A family score with "basic average" and "k of n leaves", or its rule (c) reason; "not measured" with no family. */
export function FamilyValue({ fam }: { fam: ScoredFamily | undefined }) {
  if (!fam) return <NoValue>not measured</NoValue>;
  if (fam.score !== null) {
    const { k, n } = leavesCounted(fam);
    return (
      <span className="cell-line">
        <ScorePill score={fam.score} /> <span className="tag">basic average</span> <span className="cell-note">{k} of {n} leaves</span>
      </span>
    );
  }
  return <NoValue>{reasonText(fam.reason)}</NoValue>;
}

/** Complexity with "basic average" and "k of n families" (left-out families named), or its reason. */
export function ComplexityValue({ subject }: { subject: ScoredSubject | null }) {
  if (!subject) return <NoValue>not measured</NoValue>;
  if (subject.complexity !== null) {
    const { k, n } = familiesCounted(subject);
    return (
      <span className="cell-line">
        <ScorePill score={subject.complexity} /> <span className="tag">basic average</span>{" "}
        <span className="cell-note">
          {k} of {n} families
          {subject.excluded.length > 0 && ` (left out: ${subject.excluded.map((e) => e.family).join(", ")})`}
        </span>
      </span>
    );
  }
  return <NoValue>{complexityReasonText(subject.excluded)}</NoValue>;
}
