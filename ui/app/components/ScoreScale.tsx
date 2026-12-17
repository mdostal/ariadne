// ScoreScale (G1 brief, rule (a)): the two palettes, their marks and their legends.
// - relative: a within-set quantile (leafQuantiles), cut into quintile bins Q1..Q5; a square chip in
//   the blue ramp with its Q tag and the raw value. Always labelled "relative"; never a score.
// - score: a calibrated 0-1 score (loadScores under a curves version), cut into five steps; a round
//   pill in the orange ramp with the number to two decimals.
// - no value: no fill, a dotted outline and the words.
// The fills are the globals.css tokens --relative-q1..q5 and --score-1..5 (ui-scaffold-guards),
// referenced only from score-scale.css through the class names below: no colour value or palette
// array is defined here. Every mark prints its value or number, so colour is never the only carrier.
// Nothing here computes a quantile or a score; ui/lib/scale.ts only bins what the read library gave.
import { quintileBin, scoreStep, type Step } from "@/lib/scale";
import { EXPLAIN } from "@/lib/explain";
import { Explain } from "./Explain";
import "./score-scale.css";

/** Bin -> the class whose fill is var(--relative-q<bin>) (score-scale.css). */
const RELATIVE_CLASS: Record<Step, string> = { 1: "rel-q1", 2: "rel-q2", 3: "rel-q3", 4: "rel-q4", 5: "rel-q5" };
/** Step -> the class whose fill is var(--score-<step>) (score-scale.css). */
const SCORE_CLASS: Record<Step, string> = { 1: "score-1", 2: "score-2", 3: "score-3", 4: "score-4", 5: "score-5" };
const STEPS: readonly Step[] = [1, 2, 3, 4, 5];
const SCORE_RANGE: Record<Step, string> = { 1: "0–0.2", 2: "0.2–0.4", 3: "0.4–0.6", 4: "0.6–0.8", 5: "0.8–1" };

/** The legend's first line for the relative palette, exactly as rule (a) fixes it. */
export const RELATIVE_LEGEND_TITLE = "relative (within-set quantile, not a score)";
/** The first line on the compare view, where each column is ranked within its own viewport class (rule (a)). */
export const RELATIVE_EACH_VIEWPORT_TITLE = "relative within each viewport";
export const SCORE_LEGEND_TITLE = "score (basic average)";

/** A raw value in the relative palette: Q tag, value text; the accessible text names the quintile. */
export function RelativeMark({ quantile, children }: { quantile: number; children: React.ReactNode }) {
  const bin = quintileBin(quantile);
  return (
    <span className={`scale-chip ${RELATIVE_CLASS[bin]}`} data-palette="relative" data-bin={bin}>
      <span className="scale-tag" aria-hidden="true">
        Q{bin}
      </span>
      <span>{children}</span>
      <span className="sr-only">, relative quintile {bin} of 5</span>
    </span>
  );
}

/** A calibrated 0-1 score in the score palette: the number to two decimals in a round pill. */
export function ScorePill({ score }: { score: number }) {
  const step = scoreStep(score);
  return (
    <span className={`scale-pill ${SCORE_CLASS[step]}`} data-palette="score" data-step={step}>
      <span className="sr-only">score </span>
      {score.toFixed(2)}
    </span>
  );
}

/** A cell with no value: dotted outline and the designed words (n/a, failed, not measured, ...). */
export function NoValue({ children }: { children: React.ReactNode }) {
  return (
    <span className="scale-none" data-palette="none">
      {children}
    </span>
  );
}

/** A raw value with no colour: the snapshot is in no crawl set, so there is no within-set quantile. */
export function PlainValue({ children }: { children: React.ReactNode }) {
  return (
    <span className="scale-plain" data-palette="plain">
      {children}
    </span>
  );
}

/**
 * The legend(s) for what is on screen: the relative palette (with what it was computed over), the
 * score palette when a curves version grades the view, and the no-value sample.
 */
export function ScoreScale({ relativeOver, noRelative, curves, relativeTitle = RELATIVE_LEGEND_TITLE }: {
  relativeOver: string | null;
  /** Shown instead of the relative legend when `relativeOver` is null: why there is no relative colour. */
  noRelative: string;
  curves: string | null;
  /** The relative legend's first line: RELATIVE_LEGEND_TITLE, or RELATIVE_EACH_VIEWPORT_TITLE on the compare view. */
  relativeTitle?: string;
}) {
  return (
    <div className="scale-legend" data-legend>
      {relativeOver !== null ? (
        <div data-legend-relative>
          <p className="scale-legend-row">
            <span className="scale-legend-title">{relativeTitle}</span>
            {STEPS.map((b) => (
              <span key={b} className={`scale-chip ${RELATIVE_CLASS[b]}`}>
                Q{b}
              </span>
            ))}
          </p>
          <div className="scale-legend-note explain-row">
            <span>Q1 lowest fifth … Q5 highest fifth · {relativeOver}</span>
            <Explain e={EXPLAIN.quintile} />
          </div>
        </div>
      ) : (
        <p className="scale-legend-note" data-legend-relative data-no-relative>
          {noRelative}
        </p>
      )}
      {curves !== null && (
        <div data-legend-score>
          <p className="scale-legend-row">
            <span className="scale-legend-title">{SCORE_LEGEND_TITLE}</span>
            {STEPS.map((s) => (
              <span key={s} className={`scale-pill ${SCORE_CLASS[s]}`}>
                {SCORE_RANGE[s]}
              </span>
            ))}
          </p>
          <p className="scale-legend-note">
            0.1 = simple anchor · 0.5 = typical anchor · curves: <span className="mono">{curves}</span>
          </p>
        </div>
      )}
      <p className="scale-legend-row">
        <NoValue>no value</NoValue>
        <span className="scale-legend-note">n/a, failed or not measured</span>
      </p>
    </div>
  );
}
