// `ariadne diff` (PANT-1392): the release diff of two snapshots (src/diff.ts, src/cli/diff.ts, docs/diff.md).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildConfig, configHash, DEFAULTS, type DiffConfig } from '../src/config.ts';
import type { ContrastReport, ContrastResult } from '../src/contrast.ts';
import { measure, type FlowMeasures, type MeasuresReport } from '../src/digest.ts';
import { diffHeadline, diffIsNotable, diffMarkdown, diffSnapshots, edgeKey, routeCoverage, type DiffSide, type GraphDiff } from '../src/diff.ts';
import { diffCommand, previousRun } from '../src/cli/diff.ts';
import type { Graph, State } from '../src/model.ts';
import { sampleGraph } from './helpers.ts';

const CFG: DiffConfig = { ...DEFAULTS.diff };
const tmp = mkdtempSync(join(tmpdir(), 'ariadne-diff-'));
after(() => rmSync(tmp, { recursive: true, force: true }));

function snap(id: string, over: Partial<Graph['snapshot']> = {}): Graph {
  const g = sampleGraph();
  g.snapshot = { ...g.snapshot, id, ...over };
  return g;
}

function control(key: string): State['controls'][number] {
  return { ...structuredClone(sampleGraph().states[0].controls[0]), key, name: key };
}

/** A copy of state `from` of `g` under a new id and route. */
function addState(g: Graph, id: string, route: string, from = 'b'): State {
  const s = { ...structuredClone(g.states.find((x) => x.id === from)!), id, route, url: `https://x.test${route}`, title: id };
  g.states.push(s);
  return s;
}

const sides = (a: Graph, b: Graph, extra: { a?: Partial<DiffSide>; b?: Partial<DiffSide> } = {}): [DiffSide, DiffSide] =>
  [{ graph: a, ...extra.a }, { graph: b, ...extra.b }];

function flow(name: string, steps: number, found = true): FlowMeasures {
  return { name, found, steps, clicks: steps, typingFields: 0, screens: steps } as FlowMeasures;
}

function measures(g: Graph, flows: FlowMeasures[] = [], deadEnds: string[] = []): MeasuresReport {
  const m = measure(g, DEFAULTS.measure, null, ['https://x.test']);
  return { ...m, flows, deadEnds };
}

function contrastOf(snapshotId: string, states: Record<string, { failures: number; targets?: string[] }>): ContrastReport {
  const out: ContrastReport['states'] = {};
  for (const [id, r] of Object.entries(states)) {
    const res = { status: 'ok', skip: null, match: 'exact', failures: r.failures, needsReview: 0, nodes: (r.targets ?? []).map((target) => ({ target })) };
    out[id] = { default: res as unknown as ContrastResult };
  }
  return { contrastVersion: 1, snapshotId, themes: ['default'], states: out } as unknown as ContrastReport;
}

// ---------- diffSnapshots ----------

test('identical snapshots: nothing changed, not notable, all-zero headline', () => {
  const d = diffSnapshots(...sides(snap('old'), snap('new')), CFG);
  assert.equal(d.mismatch, null);
  assert.deepEqual(d.caveats, []);
  assert.deepEqual([d.screensAdded, d.screensRemoved, d.edgesAdded, d.edgesRemoved, d.complexityUp, d.complexityDown], [[], [], [], [], [], []]);
  assert.equal(diffIsNotable(d), false);
  assert.equal(diffHeadline(d), 'screens +0 −0; complexity 0 up, 0 down; main flows 0 longer, 0 shorter; new contrast failures 0 on 0 screens');
  assert.match(diffMarkdown(d), /No changes\./);
});

test('screens, routes and edges added and removed; edges are compared only from screens on both sides', () => {
  const a = snap('old');
  addState(a, 'gone', '/old-page');
  a.edges.push({ ...a.edges[0], from: 'b', to: 'gone', label: 'click Old', action: { type: 'click', controlKey: 'Old', value: null } });
  const b = snap('new');
  addState(b, 'pricing', '/pricing');
  b.edges.push({ ...b.edges[0], from: 'b', to: 'pricing', label: 'click Pricing', action: { type: 'click', controlKey: 'Pricing', value: null } });
  b.edges.push({ ...b.edges[0], from: 'pricing', to: 'b', label: 'click Back', action: { type: 'click', controlKey: 'Back', value: null } });
  const d = diffSnapshots(...sides(a, b), CFG);
  assert.deepEqual(d.screensAdded.map((s) => s.id), ['pricing']);
  assert.deepEqual(d.screensRemoved.map((s) => s.id), ['gone']);
  assert.deepEqual(d.routesAdded, ['/pricing']);
  assert.deepEqual(d.routesRemoved, ['/old-page']);
  assert.deepEqual(d.edgesAdded.map((e) => e.label), ['click Pricing'], 'the edge from the new screen is not listed: the screen is');
  assert.deepEqual(d.edgesRemoved.map((e) => e.label), ['click Old']);
  assert.equal(diffIsNotable(d), true, 'a removed screen is notable');
  assert.match(diffHeadline(d), /^screens \+1 −1;/);
});

test('an edge whose target changed is retargeted, not added and removed', () => {
  const a = snap('old');
  const b = snap('new');
  addState(b, 'c', '/c');
  b.edges[0] = { ...b.edges[0], to: 'c' };
  const d = diffSnapshots(...sides(a, b), CFG);
  assert.deepEqual(d.edgesRetargeted.map((e) => [e.label, e.oldTo, e.to]), [['click Open', 'b', 'c']]);
  assert.deepEqual(d.edgesAdded, []);
  assert.deepEqual(d.edgesRemoved, []);
  assert.equal(edgeKey(a.edges[0]), edgeKey(b.edges[0]));
});

test('a new risky control (recorded, never activated) is listed once per route and label', () => {
  const a = snap('old');
  const b = snap('new');
  b.edges.push({ ...b.edges[1], from: 'b', label: 'click Publish', risk: 'form-submit', action: { type: 'click', controlKey: 'Publish', value: null } });
  const d = diffSnapshots(...sides(a, b), CFG);
  assert.deepEqual(d.riskyAdded.map((e) => e.label), ['click Publish'], 'Delete was risky before too');
  assert.equal(diffIsNotable(d), true);
});

test('complexity: controls decide without measures; the score decides with them', () => {
  const a = snap('old');
  const b = snap('new');
  b.states[1].controls.push(...['x1', 'x2', 'x3', 'x4', 'x5'].map(control));
  const byControls = diffSnapshots(...sides(a, b), CFG);
  assert.deepEqual(byControls.complexityUp.map((c) => [c.id, c.controls.delta, c.score]), [['b', 5, null]]);
  assert.deepEqual(byControls.complexityDown, []);
  const reverse = diffSnapshots(...sides(b, a), CFG);
  assert.deepEqual(reverse.complexityDown.map((c) => c.id), ['b']);
  assert.equal(diffIsNotable(reverse), false, 'simpler is good news, not notable');

  const four = snap('new');
  four.states[1].controls.push(...['x1', 'x2', 'x3', 'x4'].map(control));
  assert.deepEqual(diffSnapshots(...sides(a, four), CFG).complexityUp, [], 'below minControlsDelta');

  const ma = measures(a);
  const mb = measures(b);
  const withScores = diffSnapshots(...sides(a, b, { a: { measures: ma }, b: { measures: mb } }), CFG);
  const sa = ma.screens.find((s) => s.stateId === 'b')!.score;
  const sb = mb.screens.find((s) => s.stateId === 'b')!.score;
  const moved = Math.abs(sb - sa) >= CFG.minScoreDelta;
  const up = withScores.complexityUp.find((c) => c.id === 'b');
  if (moved) assert.equal(up?.score?.delta, Math.round((sb - sa) * 10) / 10);
  else assert.ok(up, 'a score that did not move enough falls back to controls');
});

test('main flows: longer, shorter, lost, found, added, removed', () => {
  const a = snap('old');
  const b = snap('new');
  const ma = measures(a, [flow('signup', 3), flow('pricing', 4), flow('studio', 2), flow('help', 2, false), flow('old', 1)]);
  const mb = measures(b, [flow('signup', 5), flow('pricing', 3), flow('studio', 2, false), flow('help', 2), flow('new', 1)]);
  const d = diffSnapshots(...sides(a, b, { a: { measures: ma }, b: { measures: mb } }), CFG);
  const byName = Object.fromEntries(d.flows.map((f) => [f.name, [f.change, f.stepsDelta]]));
  assert.deepEqual(byName, {
    signup: ['longer', 2], pricing: ['shorter', -1], studio: ['lost', null], help: ['found', null], old: ['removed', null], new: ['added', null],
  });
  assert.match(diffHeadline(d), /main flows 2 longer, 2 shorter/);
  assert.equal(diffIsNotable(d), true);
});

test('only one side measured: flows and dead ends are not compared, and a caveat says so', () => {
  const a = snap('old');
  const b = snap('new');
  const d = diffSnapshots(...sides(a, b, { b: { measures: measures(b, [flow('signup', 3)], ['b']) } }), CFG);
  assert.deepEqual(d.flows, []);
  assert.deepEqual(d.deadEndsAdded, []);
  assert.ok(d.caveats.some((c) => c.includes('measures')));
});

test('dead ends added and removed carry their route', () => {
  const a = snap('old');
  const b = snap('new');
  const d = diffSnapshots(...sides(a, b, { a: { measures: measures(a, [], ['a']) }, b: { measures: measures(b, [], ['b']) } }), CFG);
  assert.deepEqual(d.deadEndsAdded, [{ id: 'b', route: '/', title: 'Home' }]);
  assert.deepEqual(d.deadEndsRemoved, [{ id: 'a', route: '/', title: 'Home' }]);
});

test('contrast: more failures on a screen audited on both sides, failures on a new screen, and fixes', () => {
  const a = snap('old');
  const b = snap('new');
  addState(b, 'n', '/new');
  const ca = contrastOf('old', { a: { failures: 1, targets: ['.x'] }, b: { failures: 3, targets: ['.p', '.q', '.r'] } });
  const cb = contrastOf('new', { a: { failures: 3, targets: ['.x', '.y', '.z'] }, b: { failures: 1, targets: ['.p'] }, n: { failures: 2, targets: ['.n'] } });
  const d = diffSnapshots(...sides(a, b, { a: { contrast: ca }, b: { contrast: cb } }), CFG);
  assert.deepEqual(d.contrastNew.map((c) => [c.stateId, c.old, c.new, c.newTargets]), [['a', 1, 3, ['.y', '.z']], ['n', null, 2, ['.n']]]);
  assert.deepEqual(d.contrastFixed.map((c) => [c.stateId, c.delta]), [['b', -2]]);
  assert.match(diffHeadline(d), /new contrast failures 4 on 2 screens/);
  assert.equal(diffIsNotable(d), true);
  assert.equal(d.new.contrastFailures, 6);
  // Every screen audited on both sides: no coverage caveat, and the table shows what was audited.
  assert.deepEqual(d.caveats, []);
  assert.deepEqual(d.new.contrastCoverage, { states: 3, themes: { default: { audited: 3, failures: 6 } } });
  assert.match(diffMarkdown(d), /\| contrast failures \| 4 \(audited default 2\/2\) \| 6 \(audited default 3\/3\) \|/);
});

test('a skipped contrast result is not compared', () => {
  const a = snap('old');
  const b = snap('new');
  const cb = contrastOf('new', { a: { failures: 5 } });
  (cb.states.a.default as { status: string }).status = 'skipped';
  const d = diffSnapshots(...sides(a, b, { a: { contrast: contrastOf('old', { a: { failures: 0 } }) }, b: { contrast: cb } }), CFG);
  assert.deepEqual(d.contrastNew, []);
  // PANT-4396: zero failures on the new side covers no screen, and the diff says so.
  assert.equal(d.new.contrastFailures, 0);
  assert.deepEqual(d.caveats, [
    'contrast on the old side covers only part of the snapshot (default: 0 failing elements on 1 of 2 states (1 not audited)): screens it did not audit are not compared',
    'contrast on the new side covers only part of the snapshot (default: 0 failing elements on 0 of 2 states (2 not audited)): screens it did not audit are not compared',
  ]);
  assert.match(diffMarkdown(d), /\| contrast failures \| 0 \(audited default 1\/2\) \| 0 \(audited default 0\/2\) \|/);
});

test('caveats and mismatch: an unfinished side, another crawl config, another viewport', () => {
  const a = snap('old', { status: 'interrupted' as never });
  const b = snap('new', { configHash: 'd'.repeat(64) });
  const d = diffSnapshots(...sides(a, b), CFG);
  assert.ok(d.caveats.some((c) => c.includes('old snapshot is interrupted')));
  assert.ok(d.caveats.some((c) => c.includes('configHash')));
  const m = diffSnapshots(...sides(snap('old'), snap('new', { viewport: { name: 'mobile', width: 390, height: 844, class: 'mobile' } as never })), CFG);
  assert.equal(m.mismatch, 'viewport desktop vs mobile');
  assert.equal(diffIsNotable(m), true);
  assert.match(diffMarkdown(m), /Not comparable/);
});

test('expected routes: a pattern no screen reaches is notable', () => {
  const g = snap('new');
  assert.deepEqual(routeCoverage(g, ['^/$', '^/pricing']), [
    { pattern: '^/$', reached: true, routes: ['/'] },
    { pattern: '^/pricing', reached: false, routes: [] },
  ]);
  const d = diffSnapshots(...sides(snap('old'), g), { ...CFG, expectRoutes: ['^/pricing'] });
  assert.equal(diffIsNotable(d), true);
});

test('markdown: headline, table, sections, escaping, and the maxListed cap', () => {
  const a = snap('old');
  const b = snap('new');
  for (let i = 0; i < 4; i++) addState(b, `s_${i}`, `/p${i}`);
  const d = diffSnapshots(...sides(a, b), { ...CFG, maxListed: 2 });
  const text = diffMarkdown(d, 'flayr 1.2.3');
  assert.match(text, /^## flayr 1\.2\.3\n/);
  assert.ok(text.includes(`**${diffHeadline(d)}**`));
  assert.match(text, /\| \| last \| this release \|/);
  assert.match(text, /s\\_0/, 'markdown specials in titles are escaped');
  assert.match(text, /… 2 more \(see diff\.json\)/);
  assert.equal(text.includes('s\\_3'), false);
});

// ---------- config ----------

test('diff config: defaults, validation, and left out of configHash', () => {
  const base = { target: 't', startUrl: 'https://x.test/' };
  assert.deepEqual(buildConfig(base).diff, { minScoreDelta: 2, minControlsDelta: 5, minStepsDelta: 1, maxListed: 50, expectRoutes: [], pixels: { enabled: true, scope: 'changed', threshold: 0.1, minPercent: 0.05 } });
  assert.equal(buildConfig({ ...base, diff: { minStepsDelta: 2 } }).diff.minStepsDelta, 2);
  assert.throws(() => buildConfig({ ...base, diff: { minScoreDelta: 0 } }), /diff\.minScoreDelta/);
  assert.throws(() => buildConfig({ ...base, diff: { maxListed: 1.5 } }), /diff\.maxListed/);
  assert.throws(() => buildConfig({ ...base, diff: { expectRoutes: ['('] } }), /diff\.expectRoutes/);
  assert.throws(() => buildConfig({ ...base, diff: { nope: 1 } as never }), /diff/);
  assert.equal(configHash(buildConfig({ ...base, diff: { minStepsDelta: 3, expectRoutes: ['^/x'], pixels: { scope: 'all' } } })), configHash(buildConfig(base)));
});

// ---------- CLI ----------

function writeRun(root: string, g: Graph, contrast?: ContrastReport): string {
  const dir = join(root, g.snapshot.id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'graph.json'), JSON.stringify(g));
  if (contrast) writeFileSync(join(dir, 'contrast.json'), JSON.stringify(contrast));
  return dir;
}

const runId = (stamp: string, viewport = 'desktop'): string => `t-signed-out-${viewport}-${stamp}`;

test('previousRun: the latest earlier snapshot of the same target, role and viewport that is not running', () => {
  const root = join(tmp, 'prev');
  writeRun(root, snap(runId('20261101T000000Z')));
  const wanted = writeRun(root, snap(runId('20261110T000000Z')));
  writeRun(root, snap(runId('20261115T000000Z'), { status: 'running' as never }));
  writeRun(root, snap(runId('20261116T000000Z', 'mobile'), { viewport: { name: 'mobile', width: 390, height: 844, class: 'mobile' } as never }));
  const next = snap(runId('20261120T000000Z'));
  writeRun(root, next);
  writeRun(root, snap(runId('20261125T000000Z')));
  assert.equal(previousRun(next, root), wanted);
  assert.equal(previousRun(snap(runId('20261101T000000Z')), root), null, 'the first snapshot is the baseline');
});

test('diffCommand: --previous writes diff.json next to the new graph and markdown to --md; usage errors exit 2', async () => {
  const root = join(tmp, 'cli');
  const cfgFile = join(tmp, 'cli.json');
  writeFileSync(cfgFile, JSON.stringify({ target: 't', startUrl: 'https://x.test/', safety: { allowedOrigins: ['https://x.test'] }, diff: { expectRoutes: ['^/'] } }));
  const old = snap(runId('20261101T000000Z'));
  writeRun(root, old, contrastOf(old.snapshot.id, { a: { failures: 0 } }));
  const next = snap(runId('20261102T000000Z'));
  addState(next, 'pricing', '/pricing');
  const nextDir = writeRun(root, next, contrastOf(next.snapshot.id, { a: { failures: 2, targets: ['.a', '.b'] } }));
  const md = join(tmp, 'out', 'diff.md');
  const errs: string[] = [];
  const origErr = console.error;
  console.error = (...a: unknown[]) => void errs.push(a.join(' '));
  try {
    assert.equal(await diffCommand(['--config', cfgFile, '--runs', root, '--previous', nextDir, '--md', md, '--title', 'flayr v9']), 0);
    assert.equal(await diffCommand(['--config', cfgFile, '--runs', root, '--previous', nextDir, '--md', md, '--fail-on-notable']), 3);
    assert.equal(await diffCommand(['--config', cfgFile, nextDir]), 2);
    assert.equal(await diffCommand(['--config', cfgFile, '--previous', nextDir, '--out', 'x.json']), 2);
    assert.equal(await diffCommand(['--config', cfgFile, '--runs', root, '--previous', join(root, old.snapshot.id), '--md', join(tmp, 'none.md')]), 4);
  } finally {
    console.error = origErr;
  }
  const d = JSON.parse(readFileSync(join(nextDir, 'diff.json'), 'utf8')) as GraphDiff;
  assert.equal(d.old.id, old.snapshot.id);
  assert.deepEqual(d.screensAdded.map((s) => s.id), ['pricing']);
  assert.deepEqual(d.contrastNew.map((c) => c.newTargets), [['.a', '.b']]);
  assert.equal(d.new.measures, true, 'both sides are scored with the one config');
  assert.ok(existsSync(md));
  assert.match(readFileSync(md, 'utf8'), /contrast/i);
  assert.ok(errs.some((e) => e.includes('is the baseline')));
});

test('diffCommand: an explicit pair, and --out', async () => {
  const root = join(tmp, 'pair');
  const cfgFile = join(tmp, 'pair.json');
  writeFileSync(cfgFile, JSON.stringify({ target: 't', startUrl: 'https://x.test/' }));
  const a = writeRun(root, snap(runId('20261101T000000Z')));
  const b = writeRun(root, snap(runId('20261201T000000Z')));
  const out = join(tmp, 'pair-diff.json');
  const origOut = process.stdout.write.bind(process.stdout);
  const origErr = console.error;
  let printed = '';
  process.stdout.write = ((s: string) => ((printed += s), true)) as typeof process.stdout.write;
  console.error = () => {};
  try {
    assert.equal(await diffCommand(['--config', cfgFile, join(a, 'graph.json'), b, '--out', out]), 0);
  } finally {
    process.stdout.write = origOut;
    console.error = origErr;
  }
  assert.equal((JSON.parse(readFileSync(out, 'utf8')) as GraphDiff).diffVersion, 1);
  assert.match(printed, /^## Release diff: t signed-out desktop/);
});
