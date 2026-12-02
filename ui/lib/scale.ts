// The display bins of the two palettes (G1 brief, rule (a)). Pure, no reads, no React: the States
// table and ScoreScale map a value onto one of five steps, and the steps onto the globals.css tokens
// (ScoreScale.tsx, score-scale.css). Nothing here computes a quantile or a score: both come from the
// read library (leafQuantiles, loadScores).

export type Step = 1 | 2 | 3 | 4 | 5;

const step = (x: number): Step => (Math.min(5, Math.max(1, Math.floor(x * 5) + 1)) as Step);

/** The quintile bin of a within-set quantile in [0, 1]: Q1 = lowest fifth (0-0.2) ... Q5 = highest fifth (0.8-1). */
export function quintileBin(q: number): Step {
  return step(q);
}

/** The step of a calibrated 0-1 score: 1 = 0-0.2, 2 = 0.2-0.4, 3 = 0.4-0.6, 4 = 0.6-0.8, 5 = 0.8-1. */
export function scoreStep(score: number): Step {
  return step(score);
}
