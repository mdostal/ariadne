// ui-graph-view: the App graph's view model (ui/lib/graph-view.ts) on hand-made graphs. It must draw
// exactly the traversable edges (isTraversable, planner decision A), list every other out-edge per
// state, mark the start and the measure's dead ends, and take coverage from scores.json only when given.
// Spec: .pHive/epics/ui-complexity-scoring/specs/ui-graph-view.feature
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Edge, Graph, State } from '../src/model.ts';
import { graphViewModel } from '../ui/lib/graph-view.ts';

function state(id: string, over: Partial<State> = {}): State {
  return {
    id, url: `https://app.example/${id}`, route: `/${id}`, title: `T ${id}`, headings: [], dialogs: [], selectedTabs: [], depth: 1,
    entryUrl: null, parent: 'a', via: null, textLength: 0, pageHeight: 800, controls: [], discoveredAt: '2026-11-23T00:00:00Z',
    explored: true, actionsCapped: 0, depthCapped: false, screenshot: null, landmarks: null, stepMarkers: null, styles: null,
    contrastSamples: null, audits: null, ...over,
  };
}
function edge(from: string, to: string | null, over: Partial<Edge> = {}): Edge {
  return { from, to, action: { type: 'click', controlKey: null, value: null }, label: `${from}->${to}`, activated: true, risk: null, targetUrl: null, note: null, ...over };
}
const graph = (states: State[], edges: Edge[], unreachable = 0) =>
  ({ snapshot: { stats: { unreachableStates: unreachable } } as unknown as Graph['snapshot'], states, edges });

test('draws exactly the traversable edges and lists every other out-edge on its state', () => {
  const g = graph(
    [state('a', { parent: null, depth: 0, route: '/' }), state('b', { route: '/x' }), state('c', { route: '/x' })],
    [
      edge('a', 'b'),
      edge('a', 'c', { note: 'inferred-from-href', activated: false }),
      edge('b', 'c', { note: 'new-tab' }),
      edge('c', 'c'),
      edge('a', 'b'), // parallel: kept
      edge('a', null, { risk: 'destructive', note: 'name matches destructive pattern /delete/', targetUrl: 'javascript:x' }),
      edge('a', null, { risk: 'robots', note: 'robots.txt disallows /p' }),
      edge('b', null, { note: 'budget:max-states' }),
      edge('b', 'a', { note: 'left-app' }),
      edge('b', 'zzzz'), // dangling
    ],
  );
  const m = graphViewModel(g, null);
  assert.deepEqual(m.routes, ['/', '/x']);
  assert.deepEqual(m.nodes.map((n) => n.routeId), [0, 1, 1]);
  assert.deepEqual(m.edges.map((e) => [e.from, e.to, e.kind]), [
    [0, 1, 'performed'], [0, 2, 'inferred'], [1, 2, 'performed'], [2, 2, 'performed'], [0, 1, 'performed'],
  ]);
  const [a, b] = m.nodes;
  assert.deepEqual(a.blocked.map((x) => [x.kind, x.reason, x.targetUrl]), [
    ['destructive', 'name matches destructive pattern /delete/', 'javascript:x'],
    ['robots', 'robots.txt disallows /p', null],
  ]);
  assert.deepEqual(b.blocked.map((x) => [x.kind, x.reason]), [['budget:max-states', null], ['left-app', null], ['target not in graph', null]]);
  assert.equal(a.start, true);
  assert.equal(b.start, false);
});

test('dead ends follow the Connectivity rule: complete only, explained exits count, t-034 guard', () => {
  const states = [
    state('a', { parent: null, depth: 0 }),
    state('dead'), // complete, no exit at all
    state('excl'), // only an excluded exit: explained, not a dead end
    state('risky'), // only a risky exit: still a dead end
    state('part', { actionsCapped: 1 }), // partial: never a dead end
    state('loop'), // only a self-loop: no exit to another state
  ];
  const edges = [
    edge('a', 'dead'), edge('a', 'excl'), edge('a', 'risky'), edge('a', 'part'), edge('a', 'loop'),
    edge('excl', null, { risk: 'excluded', note: 'excluded' }),
    edge('risky', null, { risk: 'form-submit', note: 'submit' }),
    edge('loop', 'loop'),
  ];
  const dead = (unreachable: number) => graphViewModel(graph(states, edges, unreachable), null).nodes.filter((n) => n.deadEnd).map((n) => n.id);
  assert.deepEqual(dead(0), ['dead', 'risky', 'loop']);
  // With unreachable states logged, an explored state with no edge recorded at all may be a failed reach().
  assert.deepEqual(dead(3), ['risky', 'loop']);
});

test('PANT-4394: an explored state with no edge that links to another page is not a dead end', () => {
  const nav = (href: string) => ({ href }) as unknown as State['controls'][number];
  const states = [
    state('a', { parent: null, depth: 0 }),
    state('lost', { url: 'https://app.example/#/timeline', controls: [nav('#/home')] }), // edges lost
    state('anchor', { controls: [nav('#top')] }), // only an in-page anchor: still a dead end
    state('capped', { depthCapped: true, controls: [nav('/x')] }), // never expanded: nothing was lost
  ];
  const m = graphViewModel(graph(states, [edge('a', 'lost'), edge('a', 'anchor'), edge('a', 'capped')]), null);
  assert.deepEqual(m.nodes.map((n) => [n.id, n.deadEnd]), [['a', false], ['lost', false], ['anchor', true], ['capped', false]]);
});

test('PANT-4394: damaged controls on an explored state with no edge are read safely', () => {
  for (const controls of ['x', 5, {}, [null], [5], [{ href: 5 }], [{ href: {} }], [{ href: null }]]) {
    const states = [state('a', { parent: null, depth: 0 }), state('b', { controls: controls as unknown as State['controls'] })];
    const m = graphViewModel(graph(states, [edge('a', 'b')]), null);
    assert.equal(m.nodes[1].deadEnd, true, JSON.stringify(controls));
  }
});

test('coverage: scores.json when given, else the graph facts; counts add up', () => {
  const states = [state('a', { parent: null, depth: 0 }), state('b', { explored: false }), state('c', { depthCapped: true })];
  const fromGraph = graphViewModel(graph(states, []), null);
  assert.deepEqual(fromGraph.nodes.map((n) => n.coverage), ['complete', 'unexplored', 'partial']);
  assert.deepEqual(fromGraph.coverage, { complete: 1, partial: 1, unexplored: 1 });
  const scored = graphViewModel(graph(states, []), { a: { coverage: 'partial' }, b: { coverage: 'unexplored' } });
  assert.deepEqual(scored.nodes.map((n) => n.coverage), ['partial', 'unexplored', 'partial']);
});

test('a damaged graph: duplicate ids keep the first, odd values are read safely', () => {
  const g = {
    snapshot: {} as Graph['snapshot'],
    states: [state('a', { parent: null, depth: 0 }), state('a', { title: 'dup' }), { nope: 1 }, state('b', { route: 7 as unknown as string, depth: 'x' as unknown as number })],
    edges: [edge('a', 'b'), { from: 'a' }, null],
  } as unknown as Graph;
  const m = graphViewModel(g, null);
  assert.deepEqual(m.nodes.map((n) => [n.id, n.title, n.route, n.depth]), [['a', 'T a', '/a', 0], ['b', 'T b', '', null]]);
  assert.deepEqual(m.edges.map((e) => [e.from, e.to]), [[0, 1]]);
});
