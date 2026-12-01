// ariadne diff (PANT-1574).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffGraphs, diffIsNotable, diffMarkdown, routeCoverage } from '../src/diff.ts';
import type { Graph, State } from '../src/model.ts';
import type { MeasuresReport } from '../src/measure.ts';

const st = (id: string, route: string): State => ({
  id, url: `https://x${route}`, route, title: route, headings: [], dialogs: [], selectedTabs: [], depth: 0, entryUrl: null,
  parent: null, via: null, textLength: 0, pageHeight: 0, controls: [], discoveredAt: '', explored: true, actionsCapped: 0,
});
const graph = (id: string, states: State[], edges: Graph['edges'] = [], viewport = 'desktop'): Graph => ({
  snapshot: { id, target: 'flayr', role: 'test-user', viewport: { name: viewport, width: 1, height: 1 }, appVersion: id, status: 'complete' } as Graph['snapshot'],
  states, edges,
});
const risky = (from: string, label: string): Graph['edges'][number] => ({ from, to: null, action: { type: 'click', controlKey: null, value: null }, label, activated: false, risk: 'destructive', targetUrl: null, note: null });
const measures = (screens: [string, number][], flows: [string, boolean, number][]) => ({
  screens: screens.map(([stateId, score]) => ({ stateId, route: '/r', title: 't', score })),
  flows: flows.map(([name, found, steps]) => ({ name, found, steps })),
}) as unknown as MeasuresReport;

test('diffGraphs: routes, screens, new risky controls, measures and coverage', () => {
  const a = graph('a', [st('s1', '/home'), st('s2', '/chat'), st('s3', '/old')], [risky('s1', 'Delete brand')]);
  const b = graph('b', [st('s1', '/home'), st('s2', '/chat'), st('s4', '/ads')], [risky('s1', 'Delete brand'), risky('s4', 'Publish now')]);
  const d = diffGraphs(a, b, {
    measuresOld: measures([['s1', 10], ['s2', 5]], [['approve', true, 4], ['lead', true, 2]]),
    measuresNew: measures([['s1', 12], ['s2', 5.2]], [['approve', true, 4], ['lead', false, 0]]),
    expectRoutes: ['^/home$', '^/ads', '^/library'],
  });
  assert.equal(d.mismatch, null);
  assert.deepEqual(d.routesAdded, ['/ads']);
  assert.deepEqual(d.routesRemoved, ['/old']);
  assert.deepEqual(d.statesAdded.map((s) => s.id), ['s4']);
  assert.deepEqual(d.statesRemoved.map((s) => s.id), ['s3']);
  assert.deepEqual(d.riskyAdded, [{ route: '/ads', label: 'Publish now', risk: 'destructive' }]);
  assert.deepEqual(d.screens.map((s) => [s.id, s.delta]), [['s1', 2]]);
  assert.deepEqual(d.flows, [{ name: 'lead', old: { found: true, steps: 2 }, new: { found: false, steps: 0 } }]);
  assert.deepEqual(d.coverage.map((c) => c.reached), [true, true, false]);
  assert.ok(diffIsNotable(d));
  const text = diffMarkdown(d, 'flayr test-user desktop');
  assert.match(text, /Expected routes: 2\/3 reached/);
  assert.match(text, /✗ \*\*missing\*\* `\^\/library`/);
  assert.match(text, /Publish now/);
});

test('diffGraphs: identical snapshots are not notable; other viewport is not comparable', () => {
  const a = graph('a', [st('s1', '/home')]);
  const d = diffGraphs(a, graph('b', [st('s1', '/home')]));
  assert.equal(diffIsNotable(d), false);
  assert.match(diffMarkdown(d), /No changes\./);
  assert.match(diffGraphs(a, graph('b', [st('s1', '/home')], [], 'mobile')).mismatch!, /viewport desktop vs mobile/);
});

test('routeCoverage ignores query strings', () => {
  assert.deepEqual(routeCoverage(graph('a', [st('s', '/library?tab=2')]), ['^/library$']), [{ pattern: '^/library$', reached: true, routes: ['/library'] }]);
});
