import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../src/viewer/shared.js';
import { CHART_DEFAULTS, buildChartConfig, ChartConfigError } from '../src/chart-config.ts';
import { chartSnapshot, nodeSize, sectionOf, uniqueLabels } from '../src/chart.ts';
import { elkGraph, layoutSnapshot } from '../src/chart-layout.ts';
import { snapshotSvg } from '../src/chart-site.ts';
import { demoGraph } from './chart-helpers.ts';
import { measure } from '../src/measure.ts';
import { DEFAULTS } from '../src/config.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const S = (globalThis as any).AriadneShared;
const cfg = CHART_DEFAULTS;

test('sectionOf groups by leading segments and honours configured sections', () => {
  assert.equal(sectionOf('/', cfg), '/');
  assert.equal(sectionOf('/help/a?x=1', cfg), '/help');
  assert.equal(sectionOf('/help/a/b', { sectionDepth: 2, sections: [] }), '/help/a');
  assert.equal(sectionOf('/u/:id', { sectionDepth: 1, sections: [{ match: '^/u/', name: 'Profiles' }] }), 'Profiles');
});

test('chartSnapshot without measures.json computes them with measure() (D7 dead ends)', () => {
  const snap = chartSnapshot({ graph: demoGraph() }, cfg);
  assert.equal(snap.scoreSource, 'computed');
  assert.deepEqual(snap.nodes.filter((n) => n.deadEnd).map((n) => n.id), ['helpb']);
  const settings = snap.nodes.find((n) => n.id === 'settings')!;
  assert.ok(settings.score > 0 && settings.score < 100);
  assert.ok(settings.terms.length > 0);
});

test('uniqueLabels adds the query string, then a counter', () => {
  const ns = [
    { label: 'About', route: '/about' },
    { label: 'About', route: '/about?region=eu' },
    { label: 'About', route: '/about?region=eu' },
    { label: 'Home', route: '/' },
  ];
  uniqueLabels(ns);
  assert.deepEqual(ns.map((n) => n.label), ['About', 'About ?region=eu', 'About ?region=eu #2', 'Home']);
});

test('chartSnapshot: computed score, merged edges, blocked actions, sections', () => {
  const snap = chartSnapshot({ graph: demoGraph() }, cfg);
  assert.equal(snap.nodes.length, 4);
  const by = Object.fromEntries(snap.nodes.map((n) => [n.id, n]));
  assert.equal(by.settings!.heavy, true);
  assert.equal(by.settings!.m.controls, 120);
  assert.equal(by.settings!.m.blocked, 1);
  assert.equal(by.settings!.blocked[0]!.label, 'Delete account');
  assert.equal(by.helpb!.deadEnd, true);
  assert.equal(by.helpb!.label, 'Help ?x=1');
  assert.equal(by.helpa!.label, 'Help');
  // two home->helpa actions merge into one edge; the self loop and the blocked action are not edges
  const ha = snap.edges.find((e) => e.id === 'home>helpa')!;
  assert.equal(ha.count, 2);
  assert.equal(snap.edges.length, 4);
  assert.deepEqual(snap.sections.map((s) => [s.id, s.count]), [['/', 1], ['/help', 2], ['/settings', 1]]);
});

test('chartSnapshot uses measures.json when it matches, and refuses one for another snapshot', () => {
  const measures = {
    snapshotId: 'snap-1',
    screens: [
      { stateId: 'home', score: 77, heavy: true, heavyReasons: ['score 77 >= 55'], controls: 9 },
      ...['helpa', 'helpb', 'settings'].map((stateId) => ({ stateId, score: 10, heavy: false })),
    ],
    deadEnds: ['home'],
    flows: [{
      name: 'help', found: true, steps: 12, long: true,
      path: [{ from: 'home', to: 'helpa', label: 'Help', activated: true }, { from: 'helpa', to: 'helpb', label: 'More', activated: true }],
    }],
  };
  const snap = chartSnapshot({ graph: demoGraph(), measures }, cfg);
  assert.equal(snap.scoreSource, 'measures.json');
  const home = snap.nodes.find((n) => n.id === 'home')!;
  assert.equal(home.score, 77);
  assert.equal(home.deadEnd, true);
  assert.deepEqual(snap.flows[0]!.states, ['home', 'helpa', 'helpb']);
  assert.deepEqual(snap.flows[0]!.edges, ['home>helpa', 'helpa>helpb']);
  assert.throws(() => chartSnapshot({ graph: demoGraph(), measures: { ...measures, snapshotId: 'other' } }, cfg), /not snap-1/);
  // measures.json that misses a state is stale: computed instead
  const stale = chartSnapshot({ graph: demoGraph(), measures: { ...measures, screens: measures.screens.slice(0, 1) } }, cfg);
  assert.equal(stale.scoreSource, 'computed');
  assert.equal(stale.measuresStale, true);
  assert.notEqual(stale.nodes.find((n) => n.id === 'home')!.score, 77);
});

test('filter language: measures, flags, flows, text, negation, errors', () => {
  const snap = chartSnapshot({
    graph: demoGraph(),
    measures: {
      ...measure(demoGraph(), DEFAULTS.measure),
      flows: [{ name: 'f', found: true, steps: 12, path: [{ from: 'home', to: 'helpa', label: 'x', activated: true }] }],
    },
  }, cfg);
  const ctx = { flowsByNode: S.flowsByNode(snap.flows) };
  const ids = (q: string) => {
    const p = S.parseFilter(q);
    assert.deepEqual(p.errors, [], q);
    return snap.nodes.filter((n) => S.matchAll(p.terms, n, ctx)).map((n) => n.id).sort();
  };
  assert.deepEqual(ids('controls > 100'), ['settings']);
  assert.deepEqual(ids('flows > 10 steps'), ['helpa', 'home']);
  assert.deepEqual(ids('flow steps > 12'), []);
  assert.deepEqual(ids('dead ends'), ['helpb']);
  assert.deepEqual(ids('heavy'), ['settings']);
  assert.deepEqual(ids('blocked'), ['settings']);
  assert.deepEqual(ids('route ~ /help and depth >= 2'), ['helpb']);
  assert.deepEqual(ids('not dead end, depth < 2'), ['helpa', 'home', 'settings']);
  assert.deepEqual(ids(''), ['helpa', 'helpb', 'home', 'settings']);
  assert.match(S.parseFilter('colour > 3').errors[0], /unknown measure/);
  assert.match(S.parseFilter('what is this').errors[0], /cannot read/);
});

test('search ranks exact and prefix label matches first, then title and route', () => {
  const snap = chartSnapshot({ graph: demoGraph() }, cfg);
  assert.deepEqual(S.search(snap.nodes, 'help'), ['helpa', 'helpb']);
  assert.deepEqual(S.search(snap.nodes, 'settings'), ['settings']);
  assert.deepEqual(S.search(snap.nodes, '/help/b'), ['helpb']);
  assert.deepEqual(S.search(snap.nodes, ''), []);
});

test('colour bins and node size follow the config', () => {
  assert.equal(S.binIndex(0, cfg.scoreBins), 0);
  assert.equal(S.binIndex(20, cfg.scoreBins), 1);
  assert.equal(S.binIndex(99, cfg.scoreBins), 4);
  assert.equal(S.binColors(cfg.scoreBins, 'light').length, 5);
  assert.equal(nodeSize(0, cfg.nodeSize), cfg.nodeSize.min);
  assert.equal(nodeSize(10_000, cfg.nodeSize), cfg.nodeSize.max);
  assert.equal(nodeSize(77, cfg.nodeSize), S.nodeSize(77, cfg.nodeSize));
});

test('chart config validation rejects bad values', () => {
  assert.equal(buildChartConfig({ sectionDepth: 2 }).sectionDepth, 2);
  assert.throws(() => buildChartConfig({ scoreBins: [50, 20] }), ChartConfigError);
});

test('elkGraph groups by section; layoutSnapshot positions every node inside its section; SVG renders', async () => {
  const snap = chartSnapshot({ graph: demoGraph() }, cfg);
  const g = elkGraph(snap, cfg);
  assert.deepEqual(g.children!.map((c) => c.id), ['section:/', 'section:/help', 'section:/settings']);
  assert.equal(elkGraph(snap, cfg, new Set(['home', 'helpa'])).edges!.length, 1);
  await layoutSnapshot(snap, cfg);
  assert.equal(snap.laidOut, true);
  for (const n of snap.nodes) {
    const s = snap.sections.find((x) => x.id === n.section)!;
    assert.ok(n.x! >= s.x! && n.x! <= s.x! + s.w! && n.y! >= s.y! && n.y! <= s.y! + s.h!, `${n.id} inside ${s.id}`);
  }
  const svg = snapshotSvg(snap, cfg, 'Demo <chart>');
  assert.match(svg, /^<svg xmlns/);
  assert.match(svg, /Demo &lt;chart&gt;/);
  assert.equal((svg.match(/<circle /g) ?? []).length >= 4, true);
  assert.match(svg, /stroke-dasharray="3 2"/); // the dead end
  assert.match(svg, /score: computed/);
});

test('chartSnapshot reads a real measures report (src/measure.ts)', async () => {
  const { measure } = await import('../src/measure.ts');
  const { buildConfig } = await import('../src/config.ts');
  const c = buildConfig({ target: 'demo', startUrl: 'https://app.test/' });
  const g = demoGraph();
  const report = measure(g, c.measure, null, c.safety.allowedOrigins);
  const snap = chartSnapshot({ graph: g, measures: report }, cfg);
  assert.equal(snap.scoreSource, 'measures.json');
  for (const n of snap.nodes) {
    const s = report.screens.find((x) => x.stateId === n.id)!;
    assert.equal(n.score, s.score);
    assert.equal(n.heavy, s.heavy);
    assert.equal(n.deadEnd, s.deadEnd);
    assert.equal(n.m.controls, s.controls);
  }
  assert.equal(snap.flows.length, report.flows.length);
});
