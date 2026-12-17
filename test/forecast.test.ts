// `ariadne forecast` (docs/forecast.md): the digest's own score on planned counts, and the new run against it.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { forecastCommand } from '../src/cli/forecast.ts';
import { DEFAULTS } from '../src/config.ts';
import { measure, scoreTerms, type MeasuresReport, type ScreenMeasures } from '../src/digest.ts';
import { forecast, forecastMarkdown, validatePlan, type ForecastPlan } from '../src/forecast.ts';
import { sampleGraph } from './helpers.ts';

const tmp = mkdtempSync(join(tmpdir(), 'ariadne-forecast-'));
after(() => rmSync(tmp, { recursive: true, force: true }));

const base: MeasuresReport = measure(sampleGraph(), DEFAULTS.measure);
const cfg = base.config;

function screen(route: string, over: Partial<ScreenMeasures> = {}): ScreenMeasures {
  const v = { controls: 120, controlsAboveFold: 50, words: 1800, sections: 20, fields: 6, requiredFields: 0, depth: 1, modals: 0, linksOut: 0, contrastFailures: null, ...over };
  const { score, terms } = scoreTerms(v, cfg);
  return { ...base.screens[0]!, dialogs: [], ...v, route, score, terms, heavy: true, heavyReasons: [], ...over };
}
const report = (...screens: ScreenMeasures[]): MeasuresReport => ({ ...base, screens });
const plan = (over: Partial<ForecastPlan> = {}): ForecastPlan => validatePlan({
  name: 'calmer pages',
  scope: ['/*'],
  changes: [{ id: 'cut', why: 'tabs', basis: 'estimate', routes: ['/busy'], set: { words: [400, 700], controlsAboveFold: 30 }, add: { controls: [-70, -50] } }],
  ...over,
});

test('the expected score is the digest score of the planned counts, best case to worst case', () => {
  const f = forecast(report(screen('/busy')), plan());
  const at = (controls: number, words: number): number => scoreTerms({ controls, words, controlsAboveFold: 30, sections: 20, fields: 6, requiredFields: 0, depth: 1, modals: 0, linksOut: 0, contrastFailures: null }, cfg).score;
  assert.deepEqual(f.screens[0]!.expected.score, [at(50, 400), at(70, 700)]);
  assert.deepEqual(f.screens[0]!.expected.values.controls, [50, 70]);
  assert.equal(f.screens[0]!.expected.heavy, 'no');
  assert.deepEqual([f.totals.heavyBefore, f.totals.heavyExpected], [1, [0, 0]]);
});

test('a screen no change names keeps its score; one out of scope is left out', () => {
  const f = forecast(report(screen('/busy'), screen('/other'), screen('/pricing')), plan({ scope: ['/busy', '/other'] }));
  assert.deepEqual(f.screens.map((s) => s.route).sort(), ['/busy', '/other']);
  const other = f.screens.find((s) => s.route === '/other')!;
  assert.deepEqual(other.expected.score, [other.before.score, other.before.score]);
  assert.equal(other.basis, null);
});

test('changes add up in order, counts never go below zero, and the first view never holds more than the page', () => {
  const f = forecast(report(screen('/busy', { controls: 20, controlsAboveFold: 18 })), plan({
    changes: [
      { id: 'menu', why: 'fewer entries', basis: 'counted', routes: ['*'], add: { controls: -12, linksOut: -3 } },
      { id: 'page', why: 'one panel', basis: 'estimate', routes: ['/busy'], add: { controls: 2 } },
    ],
  }));
  const v = f.screens[0]!.expected.values;
  assert.deepEqual([v.controls, v.controlsAboveFold, v.linksOut], [[10, 10], [10, 10], [0, 0]]);
  assert.equal(f.screens[0]!.basis, 'estimate', 'the weakest basis is the one shown');
});

test('a measure the baseline never took stays unknown', () => {
  const f = forecast(report(screen('/busy')), plan({ changes: [{ id: 'c', why: 'colors', basis: 'estimate', routes: ['/busy'], add: { contrastFailures: -5 } }] }));
  assert.equal(f.screens[0]!.expected.values.contrastFailures, undefined);
  assert.deepEqual(f.screens[0]!.expected.score, [f.screens[0]!.before.score, f.screens[0]!.before.score]);
});

test('a change for another viewport does not apply, and a route the baseline lacks is listed', () => {
  const f = forecast(report(screen('/busy')), plan({
    changes: [
      { id: 'phone', why: 'sheet', basis: 'estimate', routes: ['/busy'], viewports: ['some-phone'], add: { controls: -50 } },
      { id: 'new', why: 'new page', basis: 'estimate', routes: ['/rules'], add: { controls: -1 } },
    ],
    unmeasured: [{ screen: 'Referrals tab', why: 'not opened' }],
  }));
  assert.deepEqual(f.screens[0]!.changes, []);
  assert.deepEqual(f.noBaseline, [{ id: 'new', routes: ['/rules'] }]);
});

test('the plain screen of a route is used, not the one with a dialog open', () => {
  const f = forecast(report(screen('/busy', { dialogs: ['Filters'], controls: 300 }), screen('/busy')), plan());
  assert.equal(f.screens.length, 1);
  assert.equal(f.screens[0]!.before.values.controls, 120);
});

test('the new run is better, as expected or worse; an empty page is never called better', () => {
  const before = report(screen('/a'), screen('/b'), screen('/c'), screen('/d'), screen('/e'));
  const p = plan({ changes: [{ id: 'cut', why: 'x', basis: 'estimate', routes: ['/*'], set: { controls: [50, 70], words: [400, 700] } }] });
  const f = forecast(before, p, report(
    screen('/a', { controls: 60, words: 500 }), screen('/b', { controls: 110, words: 1700 }),
    screen('/c', { controls: 45, words: 100 }), screen('/d', { controls: 8, words: 5 }),
  ));
  assert.deepEqual(Object.fromEntries(f.screens.map((s) => [s.route, s.actual?.outcome ?? null])), { '/a': 'as expected', '/b': 'worse', '/c': 'better', '/d': 'looks empty', '/e': null });
  assert.equal(f.totals.measured, 3);
});

test('runs that cannot be compared are refused', () => {
  const b = report(screen('/busy'));
  assert.throws(() => forecast(b, plan(), { ...b, viewport: 'elsewhere' }), /baseline is/);
  assert.throws(() => forecast(b, plan(), { ...b, config: { ...b.config, weights: { ...b.config.weights, words: 9 } } }), /different weights/);
});

test('a bad plan names every problem', () => {
  assert.throws(() => validatePlan({ name: 'x', scope: [], changes: [{ id: 'a', basis: 'guess', routes: ['/'], add: { clicks: 1, words: [5, 1] } }] }), (e: Error) => {
    for (const part of ['scope must', 'why is missing', 'basis must', 'unknown measure clicks', 'words must be']) assert.ok(e.message.includes(part), part);
    return true;
  });
});

test('the report shows expected next to measured, and what stays heavy', () => {
  const b = report(screen('/busy'), screen('/other'));
  const p = plan();
  const md = forecastMarkdown(forecast(b, p, report(screen('/busy', { controls: 60, words: 500, controlsAboveFold: 30 }))), p);
  assert.match(md, /\| `\/busy` \|.*as expected/);
  assert.match(md, /Still heavy[\s\S]*`\/other`/);
  assert.match(md, /measured 1 of the 2 screens/);
});

test('the command writes both files, and exits 1 when a screen came out worse than expected', () => {
  const file = (name: string, v: unknown): string => { const p = join(tmp, name); writeFileSync(p, JSON.stringify(v)); return p; };
  const b = file('b.json', report(screen('/busy')));
  const p = file('p.json', plan());
  const md = join(tmp, 'out', 'f.md');
  assert.equal(forecastCommand(['--baseline', b, '--plan', p, '--out', join(tmp, 'out', 'f.json'), '--md', md]), 0);
  assert.match(readFileSync(md, 'utf8'), /# Forecast: calmer pages/);
  assert.equal(forecastCommand(['--baseline', b, '--plan', p, '--actual', b, '--md', md]), 1);
  assert.equal(forecastCommand(['--baseline', b]), 2);
});
