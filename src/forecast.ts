// `ariadne forecast` (docs/forecast.md): the scores a planned change should lead to, and later how the
// real run compares. The plan says how the counts on a screen change; the score of those counts is the
// digest's own (scoreTerms, heavyFor), so a forecast and a measurement are the same number.
import { SCREEN_MEASURE_KEYS, type DigestConfig, type ScreenMeasureKey } from './config.ts';
import { heavyFor, scoreTerms, type MeasuresReport, type ScreenMeasures } from './digest.ts';

/** Fewest and most we expect. */
export type Range = [number, number];
export type Counts = Partial<Record<ScreenMeasureKey, number | null>>;
/** counted: read off the design or the code. sample: measured on a prototype. estimate: a judgment. */
export const BASES = ['counted', 'sample', 'estimate'] as const;
export type Basis = (typeof BASES)[number];

export interface PlanChange {
  id: string;
  why: string;
  basis: Basis;
  /** Route patterns: `*` is any run of characters. */
  routes: string[];
  /** Viewport names the change applies to; every viewport when absent. */
  viewports?: string[];
  /** New value of a measure. */
  set?: Partial<Record<ScreenMeasureKey, number | Range>>;
  /** Change to a measure. */
  add?: Partial<Record<ScreenMeasureKey, number | Range>>;
}

export interface ForecastPlan {
  name: string;
  /** The screens to forecast. Others are left out of the totals. */
  scope: string[];
  changes: PlanChange[];
  /** Screens the plan changes but the baseline cannot speak for, and why. */
  unmeasured?: { screen: string; why: string }[];
}

/** looks empty: far fewer controls than the plan leaves, so the page probably did not load and its low score means nothing. */
export type Outcome = 'better' | 'as expected' | 'worse' | 'looks empty';
/** Below this share of the fewest expected controls a screen looks empty. */
const EMPTY_SHARE = 0.75;

export interface ScreenForecast {
  route: string;
  before: { score: number; heavy: boolean; values: Counts };
  expected: { score: Range; heavy: 'yes' | 'no' | 'maybe'; heavyReasons: string[]; values: Partial<Record<ScreenMeasureKey, Range>> };
  changes: string[];
  /** The weakest basis among the changes; null when nothing changes here. */
  basis: Basis | null;
  actual: { score: number; heavy: boolean; values: Counts; outcome: Outcome } | null;
}

export interface Forecast {
  forecastVersion: 1;
  plan: string;
  viewport: string;
  baseline: string;
  actual: string | null;
  screens: ScreenForecast[];
  totals: { screens: number; meanBefore: number; meanExpected: Range; heavyBefore: number; heavyExpected: Range; meanActual: number | null; heavyActual: number | null; measured: number };
  /** Changes whose routes are not in the baseline: nothing to forecast from. */
  noBaseline: { id: string; routes: string[] }[];
}

const isRange = (v: unknown): v is number | Range =>
  typeof v === 'number' ? Number.isFinite(v)
    : Array.isArray(v) && v.length === 2 && v.every((n) => typeof n === 'number' && Number.isFinite(n)) && v[0] <= v[1];
const range = (v: number | Range): Range => (typeof v === 'number' ? [v, v] : v);
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'string' && x);

/** Checks a plan read from a file. Throws with every problem found. */
export function validatePlan(raw: unknown): ForecastPlan {
  const p = (raw ?? {}) as Partial<ForecastPlan>;
  const bad: string[] = [];
  if (typeof p.name !== 'string' || !p.name) bad.push('name is missing');
  if (!strings(p.scope)) bad.push('scope must list at least one route');
  if (!Array.isArray(p.changes) || !p.changes.length) bad.push('changes must list at least one change');
  const ids = new Set<string>();
  for (const [i, c] of (Array.isArray(p.changes) ? p.changes : []).entries()) {
    const at = `changes[${i}]${typeof c?.id === 'string' ? ` (${c.id})` : ''}`;
    if (!c || typeof c.id !== 'string' || !c.id) { bad.push(`${at}: id is missing`); continue; }
    if (ids.has(c.id)) bad.push(`${at}: id is used twice`);
    ids.add(c.id);
    if (typeof c.why !== 'string' || !c.why) bad.push(`${at}: why is missing`);
    if (!BASES.includes(c.basis)) bad.push(`${at}: basis must be one of ${BASES.join(', ')}`);
    if (!strings(c.routes)) bad.push(`${at}: routes must list at least one route`);
    if (c.viewports !== undefined && !strings(c.viewports)) bad.push(`${at}: viewports must list names`);
    if (!Object.keys(c.set ?? {}).length && !Object.keys(c.add ?? {}).length) bad.push(`${at}: set or add a measure`);
    for (const [k, v] of [...Object.entries(c.set ?? {}), ...Object.entries(c.add ?? {})]) {
      if (!(SCREEN_MEASURE_KEYS as readonly string[]).includes(k)) bad.push(`${at}: unknown measure ${k}`);
      if (!isRange(v)) bad.push(`${at}: ${k} must be a number or [low, high]`);
    }
  }
  if (p.unmeasured !== undefined && !(Array.isArray(p.unmeasured) && p.unmeasured.every((u) => u && typeof u.screen === 'string' && typeof u.why === 'string'))) bad.push('unmeasured must list { screen, why }');
  if (bad.length) throw new Error(`forecast plan: ${bad.join('; ')}`);
  return p as ForecastPlan;
}

function matches(route: string, patterns: string[]): boolean {
  return patterns.some((p) => new RegExp(`^${p.split('*').map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`).test(route));
}

/** One screen per route: the plain one (no dialog open), the one closest to the start. */
function byRoute(r: MeasuresReport): Map<string, ScreenMeasures> {
  const out = new Map<string, ScreenMeasures>();
  for (const s of [...r.screens].sort((a, b) => a.dialogs.length - b.dialogs.length || a.depth - b.depth)) {
    if (!out.has(s.route)) out.set(s.route, s);
  }
  return out;
}

function counts(s: ScreenMeasures): Counts {
  return Object.fromEntries(SCREEN_MEASURE_KEYS.map((k) => [k, s[k]]));
}

const round = (n: number): number => Math.round(n * 10) / 10;
const mean = (v: number[]): number => (v.length ? round(v.reduce((a, b) => a + b, 0) / v.length) : 0);

function expect(before: Counts, changes: PlanChange[], cfg: DigestConfig): ScreenForecast['expected'] {
  const at = [{ ...before }, { ...before }] as [Counts, Counts];
  for (const c of changes) {
    for (const i of [0, 1] as const) {
      for (const [k, v] of Object.entries(c.set ?? {})) at[i][k as ScreenMeasureKey] = range(v)[i];
      for (const [k, v] of Object.entries(c.add ?? {})) {
        const now = at[i][k as ScreenMeasureKey];
        // A measure the baseline never took (contrast without an audit) stays unknown.
        if (now !== null && now !== undefined) at[i][k as ScreenMeasureKey] = Math.max(0, now + range(v)[i]);
      }
    }
  }
  for (const a of at) if (typeof a.controls === 'number' && typeof a.controlsAboveFold === 'number') a.controlsAboveFold = Math.min(a.controls, a.controlsAboveFold);
  const score = at.map((a) => scoreTerms(a, cfg).score) as Range;
  const reasons = at.map((a, i) => heavyFor(a, score[i]!, cfg));
  const values: ScreenForecast['expected']['values'] = {};
  for (const k of SCREEN_MEASURE_KEYS) if (typeof at[0][k] === 'number' && typeof at[1][k] === 'number') values[k] = [at[0][k], at[1][k]];
  return { score, heavy: reasons[0]!.length ? 'yes' : reasons[1]!.length ? 'maybe' : 'no', heavyReasons: reasons[1]!, values };
}

export function forecast(baseline: MeasuresReport, plan: ForecastPlan, actual: MeasuresReport | null = null): Forecast {
  const cfg = baseline.config;
  if (actual) {
    if (actual.viewport !== baseline.viewport) throw new Error(`forecast: the baseline is ${baseline.viewport}, the new run is ${actual.viewport}`);
    const rules = (r: MeasuresReport): string => JSON.stringify([r.config.weights, r.config.scales, r.config.thresholds.screen]);
    if (rules(actual) !== rules(baseline)) throw new Error('forecast: the two runs were scored with different weights; run `ariadne digest` on both with one config');
  }
  const here = plan.changes.filter((c) => !c.viewports || c.viewports.includes(baseline.viewport));
  const now = actual ? byRoute(actual) : null;
  const screens: ScreenForecast[] = [];
  const used = new Set<string>();
  for (const [route, s] of byRoute(baseline)) {
    if (!matches(route, plan.scope)) continue;
    const changes = here.filter((c) => matches(route, c.routes));
    for (const c of changes) used.add(c.id);
    const before = counts(s);
    const expected = expect(before, changes, cfg);
    const after = now?.get(route);
    const basis = changes.length ? BASES[Math.max(...changes.map((c) => BASES.indexOf(c.basis)))]! : null;
    let got: ScreenForecast['actual'] = null;
    if (after) {
      const outcome: Outcome = after.controls < EMPTY_SHARE * (expected.values.controls?.[0] ?? 0) ? 'looks empty'
        : after.score < expected.score[0] ? 'better'
        : after.score > expected.score[1] ? 'worse' : 'as expected';
      got = { score: after.score, heavy: after.heavy, values: counts(after), outcome };
    }
    screens.push({ route, before: { score: s.score, heavy: s.heavy, values: before }, expected, changes: changes.map((c) => c.id), basis, actual: got });
  }
  screens.sort((a, b) => b.before.score - a.before.score || a.route.localeCompare(b.route));
  const measured = screens.filter((s) => s.actual && s.actual.outcome !== 'looks empty');
  const n = (f: (s: ScreenForecast) => boolean): number => screens.filter(f).length;
  return {
    forecastVersion: 1,
    plan: plan.name,
    viewport: baseline.viewport,
    baseline: baseline.snapshotId,
    actual: actual?.snapshotId ?? null,
    screens,
    totals: {
      screens: screens.length,
      meanBefore: mean(screens.map((s) => s.before.score)),
      meanExpected: [mean(screens.map((s) => s.expected.score[0])), mean(screens.map((s) => s.expected.score[1]))],
      heavyBefore: n((s) => s.before.heavy),
      heavyExpected: [n((s) => s.expected.heavy === 'yes'), n((s) => s.expected.heavy !== 'no')],
      meanActual: measured.length ? mean(measured.map((s) => s.actual!.score)) : null,
      heavyActual: measured.length ? measured.filter((s) => s.actual!.heavy).length : null,
      measured: measured.length,
    },
    noBaseline: here.filter((c) => !used.has(c.id)).map((c) => ({ id: c.id, routes: c.routes })),
  };
}

const span = ([a, b]: Range): string => (a === b ? `${a}` : `${a} to ${b}`);
const cell = (s: string): string => s.replace(/\|/g, '\\|');

export function forecastMarkdown(f: Forecast, plan: ForecastPlan): string {
  const t = f.totals;
  const out = [
    `# Forecast: ${f.plan} (${f.viewport})`, '',
    'Complexity score, 0 to 100. Lower is simpler. Expected values run from the best case to the worst case of the plan.', '',
    `| | Today | Expected |${f.actual ? ' Measured |' : ''}`, `|---|---:|---:|${f.actual ? '---:|' : ''}`,
    `| Average score, ${t.screens} screens | ${t.meanBefore} | ${span(t.meanExpected)} |${f.actual ? ` ${t.meanActual ?? '-'} |` : ''}`,
    `| Heavy screens | ${t.heavyBefore} | ${span(t.heavyExpected)} |${f.actual ? ` ${t.heavyActual ?? '-'} |` : ''}`, '',
  ];
  if (f.actual && t.measured < t.screens) out.push(`The new run measured ${t.measured} of the ${t.screens} screens, so its average and count cover only those.`, '');
  out.push(`| Screen | Today | Expected |${f.actual ? ' Measured | Result |' : ''} Heavy today | Heavy expected | Basis |`, `|---|---:|---:|${f.actual ? '---:|---|' : ''}---|---|---|`);
  for (const s of f.screens) {
    const got = f.actual ? ` ${s.actual?.score ?? '-'} | ${s.actual?.outcome ?? 'not measured'} |` : '';
    out.push(`| \`${cell(s.route)}\` | ${s.before.score} | ${span(s.expected.score)} |${got} ${s.before.heavy ? 'yes' : 'no'} | ${s.expected.heavy} | ${s.basis ?? 'no change'} |`);
  }
  const still = f.screens.filter((s) => s.expected.heavy === 'yes');
  if (still.length) {
    out.push('', '## Still heavy if all goes to plan', '');
    for (const s of still) out.push(`- \`${s.route}\`: ${s.expected.heavyReasons.join(', ')}`);
  }
  out.push('', '## What the plan changes', '');
  for (const c of plan.changes) out.push(`- **${c.id}** (${c.basis}${c.viewports ? `, ${c.viewports.join(' and ')} only` : ''}): ${c.why}`);
  if (f.noBaseline.length || plan.unmeasured?.length) {
    out.push('', '## No forecast: the baseline run did not measure these', '');
    for (const c of f.noBaseline) out.push(`- **${c.id}**: ${c.routes.map((r) => `\`${r}\``).join(', ')}`);
    for (const u of plan.unmeasured ?? []) out.push(`- ${u.screen}: ${u.why}`);
  }
  return `${out.join('\n')}\n`;
}
