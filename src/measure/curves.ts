/**
 * @license
 * Copyright 2017 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

// Contract C3, scoring curves: the curve types and the two curves that turn a raw leaf value into a
// leaf score. A higher score means more complex. Format and semantics: docs/measure.md "Scoring
// curves"; decision D7.
//
// The block between "BEGIN Lighthouse" and "END Lighthouse" is ported from Lighthouse v13.6.0,
// shared/statistics.js (https://github.com/GoogleChrome/lighthouse/blob/v13.6.0/shared/statistics.js),
// Copyright 2017 Google LLC, licensed under the Apache License, Version 2.0
// (http://www.apache.org/licenses/LICENSE-2.0). It is distributed on an "AS IS" BASIS, WITHOUT
// WARRANTIES OR CONDITIONS OF ANY KIND.
//
// Modified: inverted for Ariadne. The ported block itself is unchanged apart from TypeScript
// parameter and return types, an `export` on getLogNormalScore, and leaving out linearInterpolation
// (unused here). The inversion is applied outside the block, in complexityScore():
// 1 - getLogNormalScore({ median: typical, p10: simple }, value), so an anchor's `simple` value
// scores 0.1 and its `typical` value 0.5, and Lighthouse's clamping bands are kept.
//
// This module is reachable from src/read (through the read-time tree), so it holds data, types and
// maths only: no fs, and never node:sqlite or src/store.ts.
import type { ViewportClass } from '../model.ts';
import type { LeafDef, LeafScope, QualifiedLeafId } from './scores.ts';

// ---------- C3 types ----------

export type AnchorKey = `${QualifiedLeafId}|${ViewportClass}|${LeafScope}`;
export interface Anchor {
  curve: 'log-normal' | 'linear-clamped';
  simple: number; typical: number;         // leaf units; simple -> 0.1, typical -> 0.5 (inverted Lighthouse)
  sources: { simple: string[]; typical: string[] };          // crawl-set ids
  n: { simple: number; typical: number };
  statistic: { simple: 'median' | 'p10'; typical: 'median' };
  flags: ('exemplar-thin')[];
}
export interface CurvesFile {              // immutable once written; name is the identity
  name: string;                            // 'scoring-curves@N'
  version: number; basedOn: string | null;
  treeVersion: 'basic-average@1';
  createdAt: string; createdBy: 'ariadne curves derive' | 'test';
  derivation: { from: string[]; rule: string; fixtureExcluded: boolean } | null;
  anchors: Partial<Record<AnchorKey, Anchor>>;
  contentHash: string;
}
export interface CurrentPointer {          // curves store: current.json
  current: string | null;                  // null until Epic 2 accepts a version
  history: { name: string; acceptedAt: string; acceptedBy: string }[];
}
export type CurvesSelection = 'current' | 'none' | string;   // a version name

// ---------- BEGIN Lighthouse (v13.6.0 shared/statistics.js) ----------

// The exact double values for the max and min scores possible in each range.
const MIN_PASSING_SCORE = 0.90000000000000002220446049250313080847263336181640625;
const MAX_AVERAGE_SCORE = 0.899999999999999911182158029987476766109466552734375;
const MIN_AVERAGE_SCORE = 0.5;
const MAX_FAILING_SCORE = 0.499999999999999944488848768742172978818416595458984375;

/**
 * Approximates the Gauss error function, the probability that a random variable
 * from the standard normal distribution lies within [-x, x]. Moved from
 * traceviewer.b.math.erf, based on Abramowitz and Stegun, formula 7.1.26.
 * @param {number} x
 * @return {number}
 */
function erf(x: number): number {
  // erf(-x) = -erf(x);
  const sign = Math.sign(x);
  x = Math.abs(x);

  const a1 = 0.254829592;
  const a2 = -0.284496736;
  const a3 = 1.421413741;
  const a4 = -1.453152027;
  const a5 = 1.061405429;
  const p = 0.3275911;
  const t = 1 / (1 + p * x);
  const y = t * (a1 + t * (a2 + t * (a3 + t * (a4 + t * a5))));
  return sign * (1 - y * Math.exp(-x * x));
}

/**
 * Returns the score (1 - percentile) of `value` in a log-normal distribution
 * specified by the `median` value, at which the score will be 0.5, and a 10th
 * percentile value, at which the score will be 0.9. The score represents the
 * amount of the distribution greater than `value`. All values should be in the
 * same units (e.g. milliseconds). See
 *   https://www.desmos.com/calculator/o98tbeyt1t
 * for an interactive view of the relationship between these parameters and the
 * typical parameterization (location and shape) of the log-normal distribution.
 * @param {{median: number, p10: number}} parameters
 * @param {number} value
 * @return {number}
 */
export function getLogNormalScore({median, p10}: {median: number, p10: number}, value: number): number {
  // Required for the log-normal distribution.
  if (median <= 0) throw new Error('median must be greater than zero');
  if (p10 <= 0) throw new Error('p10 must be greater than zero');
  // Not strictly required, but if p10 > median, it flips around and becomes the p90 point.
  if (p10 >= median) throw new Error('p10 must be less than the median');

  // Non-positive values aren't in the distribution, so always 1.
  if (value <= 0) return 1;

  // Closest double to `erfc-1(1/5)`.
  const INVERSE_ERFC_ONE_FIFTH = 0.9061938024368232;

  // Shape (σ) is `|log(p10/median) / (sqrt(2)*erfc^-1(1/5))|` and
  // standardizedX is `1/2 erfc(log(value/median) / (sqrt(2)*σ))`, so simplify a bit.
  const xRatio = Math.max(Number.MIN_VALUE, value / median); // value and median are > 0, so is ratio.
  const xLogRatio = Math.log(xRatio);
  const p10Ratio = Math.max(Number.MIN_VALUE, p10 / median); // p10 and median are > 0, so is ratio.
  const p10LogRatio = -Math.log(p10Ratio); // negate to keep σ positive.
  const standardizedX = xLogRatio * INVERSE_ERFC_ONE_FIFTH / p10LogRatio;
  const complementaryPercentile = (1 - erf(standardizedX)) / 2;

  // Clamp to avoid floating-point out-of-bounds issues and keep score in expected range.
  let score;
  if (value <= p10) {
    // Passing. Clamp to [0.9, 1].
    score = Math.max(MIN_PASSING_SCORE, Math.min(1, complementaryPercentile));
  } else if (value <= median) {
    // Average. Clamp to [0.5, 0.9).
    score = Math.max(MIN_AVERAGE_SCORE, Math.min(MAX_AVERAGE_SCORE, complementaryPercentile));
  } else {
    // Failing. Clamp to [0, 0.5).
    score = Math.max(0, Math.min(MAX_FAILING_SCORE, complementaryPercentile));
  }
  return score;
}

// ---------- END Lighthouse ----------

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/**
 * The 'linear-clamped' curve, for bounded ratios: the line through (simple, 0.1) and (typical, 0.5).
 * `value` is first clamped to `bounds` when given, and the result is clamped to [0, 1]. A
 * descending anchor (simple > typical) maps in reverse. Throws when simple === typical.
 */
export function linearClampedScore(anchor: Pick<Anchor, 'simple' | 'typical'>, value: number, bounds?: [number, number]): number {
  const { simple, typical } = anchor;
  if (simple === typical) throw new RangeError('linear-clamped anchor needs simple !== typical');
  const x = bounds ? clamp(value, bounds[0], bounds[1]) : value;
  return clamp(0.1 + 0.4 * (x - simple) / (typical - simple), 0, 1);
}

/**
 * The leaf score of raw `value` under `anchor`, in [0, 1], higher = more complex. 'log-normal' is
 * the inverted Lighthouse curve (value <= 0 scores 0); 'linear-clamped' uses `def.bounds`. Throws on
 * a NaN value or an anchor the curve cannot express (loadCurves refuses those files first).
 */
export function complexityScore(anchor: Pick<Anchor, 'curve' | 'simple' | 'typical'>, value: number, def?: Pick<LeafDef, 'bounds'>): number {
  if (Number.isNaN(value)) throw new RangeError('cannot score a NaN value');
  if (anchor.curve === 'log-normal') return 1 - getLogNormalScore({ median: anchor.typical, p10: anchor.simple }, value);
  if (anchor.curve === 'linear-clamped') return linearClampedScore(anchor, value, def?.bounds);
  throw new RangeError(`unknown curve ${JSON.stringify((anchor as { curve: unknown }).curve)}`);
}
