// Story leaves-levels-connectivity: the Levels and Connectivity leaves (scope 'whole', state and app)
// over the traversable graph, with coverage on every value. Hand-built graphs for each leaf, the
// Botafogo et al. (1992) figures, betweenness against graphology-metrics (a test-only oracle), and
// three small fixture crawls: a stopped, depth-capped partial crawl, a crawl whose start page's only
// exit is an excluded route, and a crawl of the dead-end page.
// Specs: .pHive/epics/ui-complexity-scoring/specs/leaves-levels-connectivity.feature.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { DirectedGraph } from 'graphology';
import betweennessModule from 'graphology-metrics/centrality/betweenness.js';
import { buildConfig } from '../src/config.ts';
import { crawl } from '../src/crawler.ts';
import { graphCoverage, stateCoverage } from '../src/measure/coverage.ts';
import { buildTraversableGraph, isTraversable, simpleView, startState, type SimpleGraph } from '../src/measure/graph.ts';
import { measureGraph, measureRun } from '../src/measure/index.ts';
import {
  betweenness, botafogo, deadEnd, EDGES_LOST_NOTE, edgesNotRecorded, linearAbsolutePrestige, linksElsewhere, REACH_FAILED_NOTE,
} from '../src/measure/leaves/connectivity.ts';
import { minStepsFromStart, shareAtLevelK } from '../src/measure/leaves/levels.ts';
import { leafDef, leavesAt, REGISTRY } from '../src/measure/leaves/registry.ts';
import type { LeafDef, LeafId, LeafValue, ScoresFile } from '../src/measure/scores.ts';
import type { Edge, Graph, RiskKind, State } from '../src/model.ts';
import { createReadApi } from '../src/read/index.ts';
import { startFixture, type Fixture, type Hit } from './fixtures/server.ts';
import { sampleGraph } from './helpers.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CURVES_DIR = join(REPO, 'test', 'fixtures', 'curves');
const CURVES = 'scoring-curves@0-test';
const EPS = 1e-9;
// graphology-metrics is CommonJS with an ESM-style .d.ts: under NodeNext the type of the default
// import is the module, while Node hands over module.exports (the function) itself. Accept both.
type Betweenness = typeof betweennessModule.default;
const betweennessCentrality: Betweenness =
  (betweennessModule as unknown as { default?: Betweenness }).default ?? (betweennessModule as unknown as Betweenness);

const made: string[] = [];
function tmp(prefix: string): string {
  const d = mkdtempSync(join(tmpdir(), `ariadne-structure-${prefix}-`));
  made.push(d);
  return d;
}

const STRUCTURAL_STATE: LeafId[] = [
  'levels.minSteps', 'levels.discoveryDepth',
  'connectivity.outDegree', 'connectivity.inDegree', 'connectivity.deadEnd', 'connectivity.betweenness',
];
const STRUCTURAL_APP: LeafId[] = ['levels.shareAtLevelK', 'connectivity.compactness', 'connectivity.stratum'];
/** The leaves that carry the state's own coverage; every other structural leaf carries graphCoverage. */
const STATE_COVERAGE_LEAVES: LeafId[] = ['connectivity.outDegree', 'connectivity.deadEnd'];

// ---------- hand-built graphs ----------

/** A state: complete unless `over` says otherwise. The first state of a graph is the start. */
function st(id: string, depth: number, over: Partial<State> = {}): State {
  const base = sampleGraph().states[0];
  return { ...base, id, depth, parent: depth === 0 ? null : 'start', controls: [], explored: true, actionsCapped: 0, depthCapped: false, ...over };
}
const action = (from: string, key: string): Edge['action'] => ({ type: 'click', controlKey: `${from}|${key}`, value: null });
/** A performed edge. */
const perf = (from: string, to: string): Edge => ({ from, to, action: action(from, to), label: `${from}>${to}`, activated: true, risk: null, targetUrl: null, note: null });
/** An inferred-from-href edge: a link to a known state, never pressed. */
const inferred = (from: string, to: string): Edge => ({ ...perf(from, to), activated: false, targetUrl: `https://x.test/${to}`, note: 'inferred-from-href' });
/** A blocked edge (to: null): risky, robots or excluded. */
const blocked = (from: string, risk: RiskKind, note: string): Edge => ({ from, to: null, action: action(from, note), label: note, activated: false, risk, targetUrl: 'https://x.test/blocked', note });
const budgetEdge = (from: string, note = 'budget:max-states'): Edge => ({ from, to: null, action: action(from, note), label: note, activated: true, risk: null, targetUrl: 'https://x.test/more', note });
const leftApp = (from: string): Edge => ({ from, to: null, action: action(from, 'left'), label: 'left', activated: true, risk: 'outbound', targetUrl: 'https://elsewhere.test/', note: 'left-app' });
const newTabOut = (from: string): Edge => ({ from, to: null, action: action(from, 'tab'), label: 'tab', activated: true, risk: 'outbound', targetUrl: 'https://elsewhere.test/', note: 'new-tab' });

function graphOf(states: State[], edges: Edge[], unreachableStates = 0): Graph {
  const g = sampleGraph();
  g.states = states;
  g.edges = edges;
  g.snapshot.stats = { ...g.snapshot.stats, unreachableStates };
  return g;
}

type StateLeaves = ScoresFile['states'][string]['leaves'];
function measured(g: Graph): ScoresFile {
  return measureGraph(g, Buffer.from(JSON.stringify(g)));
}
/** The whole-scope value of `leaf` on state `id`. */
const whole = (s: ScoresFile, id: string, leaf: LeafId): LeafValue => {
  const v = s.states[id].leaves[leaf]?.whole;
  assert.ok(v, `${leaf} on ${id} has a whole value`);
  return v;
};
const val = (s: ScoresFile, id: string, leaf: LeafId): number | null => whole(s, id, leaf).value;
const ok = (value: number, coverage: LeafValue['coverage']): LeafValue => ({ value, status: 'ok', coverage, error: null });
const na = (coverage: LeafValue['coverage'], error: string | null = null): LeafValue => ({ value: null, status: 'n/a', coverage, error });

/** AC1/AC2's graph: start->a, a->b, start->b, b->c, a robots edge a->null and a risky edge c->null. */
function baseGraph(startToB: Edge | null = perf('start', 'b')): Graph {
  return graphOf(
    [st('start', 0), st('a', 1), st('b', 1), st('c', 3, { parent: 'b' })],
    [perf('start', 'a'), perf('a', 'b'), ...(startToB ? [startToB] : []), perf('b', 'c'),
      blocked('a', 'robots', 'robots:href'), blocked('c', 'destructive', 'delete')],
  );
}

/** A graph from node names and directed pairs (performed edges); the first node is the start. */
function pairsGraph(nodes: string[], pairs: [string, string][]): Graph {
  return graphOf(nodes.map((n, i) => st(n, i === 0 ? 0 : 1)), pairs.map(([a, b]) => perf(a, b)));
}
const simpleOf = (g: Graph): SimpleGraph => simpleView(buildTraversableGraph(g));

/** The graphology DirectedGraph of a simple view (node ids = state ids). */
function graphologyOf(g: Graph): DirectedGraph {
  const tg = buildTraversableGraph(g);
  const sv = simpleView(tg);
  const dg = new DirectedGraph();
  for (const id of tg.nodes) dg.addNode(id);
  sv.out.forEach((outs, i) => { for (const j of outs) dg.addEdge(tg.nodes[i], tg.nodes[j]); });
  return dg;
}

// Botafogo et al. 1992, Fig. 15c (p. 162): 5 nodes, K = 5, CD = 60, Cp = 0.5.
const FIG15C: [string, string][] = [['a', 'b'], ['a', 'e'], ['b', 'c'], ['b', 'd'], ['c', 'e'], ['d', 'b'], ['d', 'e']];
// Fig. 17 (p. 166): 6 nodes, prestige 8, 6, 1, -2, -4, -9.
const FIG17: [string, string][] = [['a', 'b'], ['a', 'c'], ['b', 'a'], ['b', 'c'], ['b', 'd'], ['c', 'e'], ['d', 'f'], ['e', 'f']];
// AC6: bridge node c between {a, b} and {d, e}.
const BRIDGE: [string, string][] = [['a', 'b'], ['b', 'a'], ['a', 'c'], ['b', 'c'], ['c', 'd'], ['c', 'e'], ['d', 'e'], ['e', 'd']];

// ---------- registry ----------

test('registry: the nine structural entries (since 4) every field by hand; discoveryDepth informational', () => {
  assert.equal(REGISTRY.registryVersion, 5);   // path-selection-leaves added the Path cost family
  const d = (id: string, level: string, unit: string, curve: LeafDef['curve'], bounds: [number, number] | null, informational = false) => ({
    id, family: id.slice(0, id.indexOf('.')), level, unit, scopes: ['whole'], curve, ...(bounds ? { bounds } : {}), informational, since: 4,
  });
  assert.deepEqual(REGISTRY.leaves.filter((l) => l.family === 'levels' || l.family === 'connectivity'), [
    d('levels.minSteps', 'state', 'hops', 'log-normal', null),
    d('levels.discoveryDepth', 'state', 'hops', 'log-normal', null, true),
    d('levels.shareAtLevelK', 'app', 'ratio', 'linear-clamped', [0, 1]),
    d('connectivity.outDegree', 'state', 'count', 'log-normal', null),
    d('connectivity.inDegree', 'state', 'count', 'log-normal', null),
    d('connectivity.deadEnd', 'state', 'boolean', 'linear-clamped', [0, 1]),
    d('connectivity.betweenness', 'state', 'ratio', 'linear-clamped', [0, 1]),
    d('connectivity.compactness', 'app', 'ratio', 'linear-clamped', [0, 1]),
    d('connectivity.stratum', 'app', 'ratio', 'linear-clamped', [0, 1]),
  ]);
  // The Items and Groupings entries come first and are unchanged (pinned in their own tests).
  assert.deepEqual(REGISTRY.leaves.slice(0, 18).map((l) => l.family), [...Array(13).fill('items'), ...Array(5).fill('groupings')]);
  assert.equal(leafDef('levels.discoveryDepth')!.informational, true);
  assert.deepEqual(leavesAt('app').map((l) => l.id), STRUCTURAL_APP);
});

// ---------- the traversability rule ----------

test('isTraversable: to != null and note null, inferred-from-href or new-tab; activated not required', () => {
  assert.equal(isTraversable(perf('a', 'b')), true);
  assert.equal(isTraversable(inferred('a', 'b')), true);
  assert.equal(isTraversable({ to: 'b', note: 'new-tab' }), true);
  for (const e of [blocked('a', 'robots', 'robots:href'), blocked('a', 'excluded', 'excluded: matches excludeRoutes /x/'),
    blocked('a', 'destructive', 'delete'), budgetEdge('a'), budgetEdge('a', 'budget:per-route'), leftApp('a'), newTabOut('a')]) {
    assert.equal(isTraversable(e), false, `${e.note} (to: null)`);
  }
  // Even with a target, budget, left-app and blocked notes are never traversable.
  for (const note of ['budget:max-states', 'budget:per-route', 'left-app', 'blocked:redirect', 'robots:href']) {
    assert.equal(isTraversable({ to: 'b', note }), false, note);
  }
});

// ---------- AC1: minSteps and discoveryDepth ----------

test('AC1: minSteps is start 0, a 1, b 1, c 2; blocked robots and risky edges change nothing', () => {
  const g = baseGraph();
  const s = measured(g);
  const cov = graphCoverage(g.states);
  assert.equal(cov, 'complete');
  assert.deepEqual(['start', 'a', 'b', 'c'].map((id) => whole(s, id, 'levels.minSteps')), [ok(0, cov), ok(1, cov), ok(1, cov), ok(2, cov)]);
  assert.equal(startState(g)!.id, 'start');
});

test('AC1: start->b recorded only as inferred-from-href (activated false) still gives b 1', () => {
  const viaInferred = measured(baseGraph(inferred('start', 'b')));
  assert.equal(val(viaInferred, 'b', 'levels.minSteps'), 1);
  // Without that edge b is 2 (start->a->b), so the inferred edge is what made it 1.
  assert.equal(val(measured(baseGraph(null)), 'b', 'levels.minSteps'), 2);
});

test('AC1: a state with no traversable path from the start is n/a with graph coverage; discoveryDepth is State.depth, informational', () => {
  const g = baseGraph();
  // x is only reachable through a blocked or budget edge: never traversable.
  g.states.push(st('x', 2, { parent: 'c' }));
  g.edges.push(budgetEdge('c'), { ...blocked('c', 'excluded', 'excluded: matches excludeRoutes /x/'), targetUrl: 'https://x.test/x' });
  const s = measured(g);
  const cov = graphCoverage(g.states);
  assert.deepEqual(whole(s, 'x', 'levels.minSteps'), na(cov));
  for (const state of g.states) assert.deepEqual(whole(s, state.id, 'levels.discoveryDepth'), ok(state.depth, cov), state.id);
  // c was discovered at depth 3 but sits 2 steps from the start: Levels is recomputed.
  assert.equal(val(s, 'c', 'levels.discoveryDepth'), 3);
  assert.equal(val(s, 'c', 'levels.minSteps'), 2);
  assert.equal(REGISTRY.leaves.find((l) => l.id === 'levels.discoveryDepth')!.informational, true);
  // No start state at all: every minSteps is n/a and shareAtLevelK too.
  const noStart = baseGraph();
  noStart.states[0] = { ...noStart.states[0], depth: 1, parent: 'a' };
  const ns = measured(noStart);
  for (const state of noStart.states) assert.equal(whole(ns, state.id, 'levels.minSteps').status, 'n/a');
  assert.equal(ns.app.leaves['levels.shareAtLevelK'].status, 'n/a');
});

// ---------- AC2: degrees ----------

test('AC2: out/in degree count distinct traversable neighbours; parallel edges and self-loops once; blocked, budget and left-app never', () => {
  const g = baseGraph();
  g.edges.push(
    inferred('a', 'b'),                                       // parallel to the performed a->b
    perf('c', 'c'),                                           // a self-loop
    budgetEdge('b'), budgetEdge('b', 'budget:per-route'), leftApp('b'), newTabOut('b'),
    blocked('b', 'excluded', 'excluded: matches excludeRoutes /x/'), blocked('b', 'robots', 'robots:href'),
    blocked('start', 'form-submit', 'submit'),
  );
  const s = measured(g);
  const out = (id: string) => val(s, id, 'connectivity.outDegree');
  const inn = (id: string) => val(s, id, 'connectivity.inDegree');
  assert.deepEqual(['start', 'a', 'b', 'c'].map(out), [2, 1, 1, 1]);
  assert.deepEqual(['start', 'a', 'b', 'c'].map(inn), [0, 1, 2, 2]);
  // Inferred edges count like performed ones: replacing every performed edge by an inferred one changes nothing.
  const allInferred = baseGraph();
  allInferred.edges = allInferred.edges.map((e) => (e.to !== null ? inferred(e.from, e.to) : e));
  const si = measured(allInferred);
  const sb = measured(baseGraph());
  for (const id of ['start', 'a', 'b', 'c']) {
    for (const leaf of ['connectivity.outDegree', 'connectivity.inDegree', 'levels.minSteps'] as LeafId[]) {
      assert.deepEqual(whole(si, id, leaf), whole(sb, id, leaf), `${id} ${leaf}`);
    }
  }
  // The simple view drops the self-loop and keeps one edge per pair.
  const sv = simpleOf(g);
  assert.deepEqual(sv.out, [[1, 2], [2], [3], []]);
});

// ---------- AC3: dead ends ----------

test('AC3: dead ends count only on complete states; robots, excluded and budget exits explain one; risky and left-app are ignored', () => {
  const g = graphOf([
    st('start', 0),
    st('d1', 1),                                   // no edge at all
    st('d2', 1),                                   // only robots + excluded blocked exits
    st('d3', 1),                                   // only an inferred-from-href link
    st('d4', 1),                                   // risky, left-app and new-tab edges plus budget:* exits
    st('d5', 1),                                   // only budget:max-states
    st('d6', 1),                                   // only risky, left-app and new-tab edges
    st('p1', 1, { depthCapped: true }),            // depth-capped: partial
    st('p2', 1, { actionsCapped: 2 }),             // actions-capped: partial
    st('u1', 1, { explored: false }),              // unexplored
  ], [
    perf('start', 'd1'), perf('start', 'd2'), perf('start', 'd3'), perf('start', 'd4'), perf('start', 'd5'), perf('start', 'd6'),
    perf('start', 'p1'), perf('start', 'p2'), perf('start', 'u1'),
    blocked('d2', 'robots', 'robots:href'), blocked('d2', 'excluded', 'excluded: matches excludeRoutes /x/'),
    inferred('d3', 'start'),
    blocked('d4', 'destructive', 'delete'), blocked('d4', 'form-submit', 'submit'), budgetEdge('d4', 'budget:per-route'), budgetEdge('d4'), leftApp('d4'), newTabOut('d4'),
    budgetEdge('d5'),
    blocked('d6', 'destructive', 'delete'), blocked('d6', 'form-submit', 'submit'), leftApp('d6'), newTabOut('d6'),
    blocked('p1', 'destructive', 'delete'),
  ]);
  const s = measured(g);
  const dead = (id: string) => whole(s, id, 'connectivity.deadEnd');
  assert.deepEqual(dead('d1'), ok(1, 'complete'));
  assert.deepEqual(dead('d2'), ok(0, 'complete'));
  assert.deepEqual(dead('d3'), ok(0, 'complete'));
  // A budget:* exit reached a new state the budget kept out of the graph: an explained exit (AC3 amended).
  assert.deepEqual(dead('d4'), ok(0, 'complete'));
  assert.deepEqual(dead('d5'), ok(0, 'complete'));
  // Risky and left-app edges alone are not exits: still a dead end.
  assert.deepEqual(dead('d6'), ok(1, 'complete'));
  // Budget exits are not traversable: they never count toward outDegree.
  assert.deepEqual(whole(s, 'd4', 'connectivity.outDegree'), ok(0, 'complete'));
  assert.deepEqual(whole(s, 'd5', 'connectivity.outDegree'), ok(0, 'complete'));
  assert.deepEqual(dead('start'), ok(0, 'complete'));
  assert.deepEqual(dead('p1'), na('partial'));
  assert.deepEqual(dead('p2'), na('partial'));
  assert.deepEqual(dead('u1'), na('unexplored'));
  // outDegree keeps a value on partial states (flagged partial) and is n/a where nothing was explored.
  assert.deepEqual(whole(s, 'p1', 'connectivity.outDegree'), ok(0, 'partial'));
  assert.deepEqual(whole(s, 'u1', 'connectivity.outDegree'), na('unexplored'));
  assert.deepEqual(whole(s, 'd2', 'connectivity.outDegree'), ok(0, 'complete'));
  // The pure rule agrees.
  assert.equal(deadEnd({ explored: true, actionsCapped: 0, depthCapped: true }, 0, []), null);
  assert.equal(deadEnd({ explored: true, actionsCapped: 0, depthCapped: false }, 1, []), 0);
});

test('t-034: when the crawl logged unreachable states, an explored state with no edge at all is n/a and flagged, not a dead end', () => {
  const states = [st('start', 0), st('lost', 1), st('d4', 1)];
  const edges = [perf('start', 'lost'), perf('start', 'd4'), blocked('d4', 'destructive', 'delete')];
  const flagged = measured(graphOf(states, edges, 1));
  assert.deepEqual(whole(flagged, 'lost', 'connectivity.deadEnd'), na('complete', REACH_FAILED_NOTE));
  assert.deepEqual(whole(flagged, 'lost', 'connectivity.outDegree'), na('complete', REACH_FAILED_NOTE));
  // A state with any recorded edge is not suspected.
  assert.deepEqual(whole(flagged, 'd4', 'connectivity.deadEnd'), ok(1, 'complete'));
  // With no unreachable state logged, the same empty state is a real dead end.
  const clean = measured(graphOf(states, edges, 0));
  assert.deepEqual(whole(clean, 'lost', 'connectivity.deadEnd'), ok(1, 'complete'));
});

test('PANT-4394: an explored state with no edge at all that links to other pages is n/a and flagged, not a dead end', () => {
  const link = (href: string, over: Partial<State['controls'][number]> = {}) => ({ ...sampleGraph().states[0].controls[0], href, risk: null, disabled: false, visibility: 'visible' as const, ...over });
  const hashRoute = { url: 'https://x.test/#/timeline', controls: [link('https://x.test/#/home')] };
  const states = [st('start', 0), st('lost', 1, hashRoute), st('d4', 1, { url: 'https://x.test/d4', controls: [link('https://x.test/d4#top')] })];
  const g = measured(graphOf(states, [perf('start', 'lost'), perf('start', 'd4')], 0));
  assert.deepEqual(whole(g, 'lost', 'connectivity.deadEnd'), na('complete', EDGES_LOST_NOTE));
  assert.deepEqual(whole(g, 'lost', 'connectivity.outDegree'), na('complete', EDGES_LOST_NOTE));
  // An in-page anchor leads nowhere: still a dead end.
  assert.deepEqual(whole(g, 'd4', 'connectivity.deadEnd'), ok(1, 'complete'));
  // The rule itself.
  const facts = { explored: true, depthCapped: false, ...hashRoute };
  assert.equal(edgesNotRecorded(facts, 0, false), EDGES_LOST_NOTE);
  assert.equal(edgesNotRecorded(facts, 1, false), null);
  assert.equal(edgesNotRecorded({ ...facts, explored: false }, 0, true), null);
  // A depth-capped state was never expanded: no edge is expected.
  assert.equal(edgesNotRecorded({ ...facts, depthCapped: true }, 0, false), null);
  assert.equal(edgesNotRecorded({ ...facts, controls: [] }, 0, true), REACH_FAILED_NOTE);
  const here = 'https://x.test/a?q=1#s';
  const leads = (href: string, over = {}) => linksElsewhere({ url: here, controls: [link(href, over)] });
  assert.equal(leads('/b'), true);
  assert.equal(leads('/a?q=2'), true);
  assert.equal(leads('#/route'), true);
  assert.equal(leads('#other'), false);
  assert.equal(leads(here), false);
  assert.equal(leads('https://elsewhere.test/'), false);
  assert.equal(leads('javascript:void(0)'), false);
  assert.equal(leads('/b', { risk: 'destructive' }), false);
  assert.equal(leads('/b', { disabled: true }), false);
  assert.equal(leads('/b', { visibility: 'hidden' }), false);
});

// ---------- AC5: compactness and stratum ----------

test('AC5: 4-node chain, complete digraph and isolated nodes; Botafogo invariants', () => {
  const nodes = ['a', 'b', 'c', 'd'];
  const chain = botafogo(simpleOf(pairsGraph(nodes, [['a', 'b'], ['b', 'c'], ['c', 'd']])));
  const complete = botafogo(simpleOf(pairsGraph(nodes, nodes.flatMap((x) => nodes.filter((y) => y !== x).map((y): [string, string] => [x, y])))));
  const isolated = botafogo(simpleOf(pairsGraph(nodes, [])));
  assert.equal(chain.stratum, 1);
  assert.deepEqual(chain.prestige, [6, 2, -2, -6]);            // Fig. 18a, p. 166
  assert.equal(complete.compactness, 1);
  assert.equal(complete.stratum, 0);
  assert.equal(isolated.compactness, 0);
  assert.equal(isolated.stratum, 0);
  // The 4-node chain: converted distances 6 + 3 + 1 (reachable) and 6 unreachable pairs at K = 4: CD = 34, Max 48, Min 12.
  assert.ok(Math.abs(chain.compactness! - (48 - 34) / 36) < EPS);
  // A 4-node cycle (Fig. 18b): stratum 0.
  assert.equal(botafogo(simpleOf(pairsGraph(nodes, [['a', 'b'], ['b', 'c'], ['c', 'd'], ['d', 'a']]))).stratum, 0);
  assert.equal(linearAbsolutePrestige(4), 16);
  assert.equal(linearAbsolutePrestige(5), 30);
  // One state or none: n/a.
  assert.deepEqual(botafogo(simpleOf(pairsGraph(['a'], []))), { compactness: null, stratum: null, prestige: [0] });
  const one = measured(pairsGraph(['a'], []));
  assert.equal(one.app.leaves['connectivity.compactness'].status, 'n/a');
  assert.equal(one.app.leaves['connectivity.stratum'].status, 'n/a');
});

test('AC5: the 5-node mixed graph of Fig. 15c and the 6-node graph of Fig. 17 match the hand values to 1e-9', () => {
  // Fig. 15c (K = 5): CD = 60, Max = 100, Min = 20 -> Cp = 0.5. Hand: status 6, 4, 1, 4, 0;
  // contrastatus 0, 2, 5, 3, 5; prestige 6, 2, -4, 1, -5; absolute prestige 18; LAP(5) = 30 -> St = 0.6.
  const g15 = pairsGraph(['a', 'b', 'c', 'd', 'e'], FIG15C);
  const f15 = botafogo(simpleOf(g15));
  assert.ok(Math.abs(f15.compactness! - 0.5) < EPS, `${f15.compactness}`);
  assert.ok(Math.abs(f15.stratum! - 0.6) < EPS, `${f15.stratum}`);
  assert.deepEqual(f15.prestige, [6, 2, -4, 1, -5]);
  const s15 = measured(g15);
  const cov = graphCoverage(g15.states);
  assert.ok(Math.abs(s15.app.leaves['connectivity.compactness'].value! - 0.5) < EPS);
  assert.ok(Math.abs(s15.app.leaves['connectivity.stratum'].value! - 0.6) < EPS);
  assert.equal(s15.app.leaves['connectivity.stratum'].coverage, cov);
  // Fig. 17: the paper's prestige column; absolute prestige 30, LAP(6) = 54.
  const f17 = botafogo(simpleOf(pairsGraph(['a', 'b', 'c', 'd', 'e', 'f'], FIG17)));
  assert.deepEqual(f17.prestige, [8, 6, 1, -2, -4, -9]);
  assert.ok(Math.abs(f17.stratum! - 30 / 54) < EPS);
});

// ---------- AC6: betweenness ----------

test('AC6: betweenness equals graphology-metrics betweennessCentrality(simpleGraph, {normalized: true}); the bridge node by hand', () => {
  const g = pairsGraph(['a', 'b', 'c', 'd', 'e'], BRIDGE);
  // Noise the simple view drops or never sees: a parallel inferred edge, a self-loop, blocked and budget edges.
  g.edges.push(inferred('a', 'c'), perf('d', 'd'), blocked('c', 'robots', 'robots:href'), budgetEdge('e'));
  const s = measured(g);
  const oracle = betweennessCentrality(graphologyOf(g), { normalized: true });
  for (const id of ['a', 'b', 'c', 'd', 'e']) {
    assert.ok(Math.abs(val(s, id, 'connectivity.betweenness')! - oracle[id]) < EPS, `${id}: ${val(s, id, 'connectivity.betweenness')} vs ${oracle[id]}`);
  }
  // By hand: c is on the only shortest path of the 4 ordered pairs {a, b} x {d, e}; 4 / ((5 - 1) (5 - 2)) = 1/3.
  assert.ok(Math.abs(val(s, 'c', 'connectivity.betweenness')! - 1 / 3) < EPS);
  assert.equal(val(s, 'a', 'connectivity.betweenness'), 0);
  // Graphs with several shortest paths agree with the oracle too.
  for (const [nodes, pairs] of [[['a', 'b', 'c', 'd', 'e'], FIG15C], [['a', 'b', 'c', 'd', 'e', 'f'], FIG17]] as const) {
    const h = pairsGraph([...nodes], [...pairs]);
    const mine = betweenness(simpleOf(h));
    const theirs = betweennessCentrality(graphologyOf(h), { normalized: true });
    nodes.forEach((id, i) => assert.ok(Math.abs(mine[i] - theirs[id]) < EPS, `${id}: ${mine[i]} vs ${theirs[id]}`));
  }
});

// ---------- AC7: shareAtLevelK ----------

test('AC7: levelsK 3: shareAtLevelK = reachable states at minSteps >= 3 / reachable states', () => {
  const g = pairsGraph(['s', 'n1', 'n2', 'n3', 'n4', 'x'], [['s', 'n1'], ['n1', 'n2'], ['n2', 'n3'], ['n3', 'n4']]);
  const s = measured(g);
  assert.equal(s.measureConfig.levelsK, 3);
  // Reachable: s 0, n1 1, n2 2, n3 3, n4 4 (x is not); at >= 3: n3, n4 -> 2 / 5.
  assert.deepEqual(s.app.leaves['levels.shareAtLevelK'], ok(0.4, graphCoverage(g.states)));
  assert.equal(shareAtLevelK(minStepsFromStart({ graph: g, tg: buildTraversableGraph(g), simple: simpleOf(g) }), 1), 4 / 5);
  assert.equal(shareAtLevelK(Int32Array.from([0, -1]), 3), 0);
  assert.equal(shareAtLevelK(null, 3), null);
});

// ---------- fixture crawls ----------

const RISKY_PATHS = ['/v2/api/publish', '/v2/campaigns/create', '/v2/settings/save', '/v2/api/mutate', '/deleted', '/signup-done', '/checkout', '/api/mutate'];
const POLITENESS = { actionDelayMs: 250, settleTimeoutMs: 1500, navigationTimeoutMs: 10000, maxLoadAvg: 0, loadWaitSec: 1 };
/** How many depth-capped states the partial crawl explores before the test stops it. */
const STOP_AFTER_DEPTH_CAPS = 3;

interface Crawled { graph: Graph; runDir: string; scores: ScoresFile; hits: Hit[] }

let fx: Fixture;
let partial: Crawled;
let legacy: Crawled;
let deadEndRun: Crawled;

async function crawlAndMeasure(start: string, budget: Record<string, number>, extra: Record<string, unknown> = {},
  stopAfterDepthCaps = 0): Promise<Crawled> {
  fx.hits.length = 0;
  const config = buildConfig({
    target: 'fixture-structure',
    startUrl: start,
    budget: { maxStates: 40, maxDepth: 1, timeLimitSec: 600, perRouteCap: 6, maxActionsPerState: 40, maxSelectOptions: 2, ...budget },
    politeness: POLITENESS,
    viewports: { desktop: { name: 'desktop', width: 1280, height: 800 } },
    screenshots: false,
    outDir: tmp('run'),
    ...extra,
  });
  // A small maxStates alone never stops a crawl (carryover: every queued state is still explored), so
  // the partial crawl is stopped with the injectable clock, as test/coverage.test.ts does: after the
  // n-th depth-capped state, time jumps past timeLimitSec and the crawl ends with its queue not drained.
  let offset = 0;
  let caps = 0;
  const { graph, runDir } = await crawl({
    config, viewport: 'desktop', now: () => Date.now() + offset,
    log: (m) => { if (stopAfterDepthCaps > 0 && /depth cap \d+: not expanding/.test(m) && ++caps === stopAfterDepthCaps) offset = 3_600_000; },
  });
  const hits = fx.hits.slice();
  fx.hits.length = 0;
  return { graph, runDir, scores: measureRun(runDir).scores, hits };
}

before(async () => {
  fx = await startFixture();
  partial = await crawlAndMeasure(fx.v2Url, { maxStates: 8 }, {}, STOP_AFTER_DEPTH_CAPS);
  legacy = await crawlAndMeasure(`${fx.url}v2/legacy`, {}, { excludeRoutes: ['^/v2/admin/'] });
  deadEndRun = await crawlAndMeasure(`${fx.url}v2/dead-end`, {});
});
after(async () => {
  await fx?.close();
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

/** Every structural value of `c` carries the coverage.ts value: state coverage or graph coverage. */
function assertCoverage(label: string, c: Crawled): void {
  const gc = graphCoverage(c.graph.states);
  for (const s of c.graph.states) {
    const leaves: StateLeaves = c.scores.states[s.id].leaves;
    for (const leaf of STRUCTURAL_STATE) {
      const v = leaves[leaf]?.whole;
      assert.ok(v, `${label}: ${s.route} has ${leaf}`);
      assert.deepEqual(Object.keys(leaves[leaf]), ['whole'], `${label}: ${leaf} has scope whole only`);
      assert.equal(v.coverage, STATE_COVERAGE_LEAVES.includes(leaf) ? stateCoverage(s) : gc, `${label}: ${s.route} ${leaf}`);
    }
  }
  for (const leaf of STRUCTURAL_APP) assert.equal(c.scores.app.leaves[leaf]?.coverage, gc, `${label}: app ${leaf}`);
}

test('AC4: the stopped, depth-capped crawl: no unexplored or partial state has deadEnd 1; coverage is the coverage.ts value', () => {
  const { graph, scores } = partial;
  assert.match(graph.snapshot.stopReason ?? '', /time limit/);
  const unexplored = graph.states.filter((s) => !s.explored);
  const capped = graph.states.filter((s) => s.depthCapped);
  assert.ok(unexplored.length > 0, 'the stopped crawl left states unexplored');
  assert.equal(capped.length, STOP_AFTER_DEPTH_CAPS, 'the depth cap stopped the expected states');
  assert.ok(graph.states.length <= 8, 'maxStates held');
  for (const s of graph.states) {
    const cov = stateCoverage(s);
    const dead = scores.states[s.id].leaves['connectivity.deadEnd'].whole!;
    if (cov !== 'complete') {
      assert.notEqual(dead.value, 1, `${s.route} (${cov}) is never a dead end`);
      assert.deepEqual(dead, na(cov), s.route);
    }
  }
  for (const s of capped) assert.equal(scores.states[s.id].coverage, 'partial', `${s.route} is depth-capped`);
  assertCoverage('partial', partial);
  assert.equal(graphCoverage(graph.states), 'partial');
  // Every state the crawl discovered sits one step from the hub (maxDepth 1), and the levels agree.
  for (const s of graph.states) assert.equal(scores.states[s.id].leaves['levels.minSteps'].whole!.value, s.depth, s.route);
  // The real graph: betweenness agrees with the graphology-metrics oracle too.
  const oracle = betweennessCentrality(graphologyOf(graph), { normalized: true });
  for (const s of graph.states) assert.ok(Math.abs(scores.states[s.id].leaves['connectivity.betweenness'].whole!.value! - oracle[s.id]) < EPS, s.route);
});

test('AC8: /v2/legacy, whose only exit is the excluded /v2/admin/old, has deadEnd 0 and outDegree 0', () => {
  const { graph, scores } = legacy;
  const page = graph.states.find((s) => s.route === '/v2/legacy');
  assert.ok(page, 'the crawl started at /v2/legacy');
  assert.equal(stateCoverage(page), 'complete');
  assert.deepEqual(graph.edges.filter((e) => e.from === page.id).map((e) => [e.risk, e.to, e.activated]), [['excluded', null, false]]);
  assert.deepEqual(scores.states[page.id].leaves['connectivity.deadEnd'].whole, ok(0, 'complete'));
  assert.deepEqual(scores.states[page.id].leaves['connectivity.outDegree'].whole, ok(0, 'complete'));
  assertCoverage('legacy', legacy);
  // A real dead end (/v2/dead-end: no link at all) is 1.
  const dead = deadEndRun.graph.states.find((s) => s.route === '/v2/dead-end')!;
  assert.equal(deadEndRun.graph.snapshot.stats.unreachableStates, 0);
  assert.deepEqual(deadEndRun.scores.states[dead.id].leaves['connectivity.deadEnd'].whole, ok(1, 'complete'));
  assertCoverage('dead-end', deadEndRun);
});

test('AC9: the fixture crawls pressed no risky control and every mutating request was aborted', () => {
  for (const [label, c] of [['partial', partial], ['legacy', legacy], ['dead-end', deadEndRun]] as const) {
    assert.ok(c.hits.length > 0, `${label}: the fixture saw requests`);
    assert.deepEqual(c.hits.filter((h) => h.method !== 'GET'), [], `${label}: only GET requests reached the fixture`);
    const paths = c.hits.map((h) => h.path);
    for (const p of RISKY_PATHS) assert.ok(!paths.includes(p), `${label}: ${p} was requested`);
    assert.ok(!paths.some((p) => p.startsWith('/v2/admin/')), `${label}: an excluded route was requested`);
    for (const e of c.graph.edges.filter((x) => x.risk !== null && x.note !== 'left-app' && x.note !== 'new-tab')) {
      assert.equal(e.activated, false, `${label}: risky ${e.label} was pressed`);
    }
  }
});

// ---------- AC10: leaves-added, the app block, scores.sqlite ----------

test('AC10: an older scores.json (registry 3, no structural leaves) reads as leaves-added; re-measured, both families appear', () => {
  const runs = tmp('runs');
  const home = tmp('home');
  const { graph, runDir, scores } = partial;
  const id = graph.snapshot.id;
  const dir = join(runs, id);
  mkdirSync(dir);
  cpSync(join(runDir, 'graph.json'), join(dir, 'graph.json'));
  const structural = (k: string): boolean => k.startsWith('levels.') || k.startsWith('connectivity.');
  const older: ScoresFile = { ...structuredClone(scores), registryVersion: 3 };
  for (const s of Object.values(older.states)) s.leaves = Object.fromEntries(Object.entries(s.leaves).filter(([k]) => !structural(k)));
  older.app.leaves = {};
  writeFileSync(join(dir, 'scores.json'), JSON.stringify(older, null, 2));

  const api = createReadApi({ runsRoot: runs, home, curvesRepo: CURVES_DIR });
  const loaded = api.loadScores(id, { curves: CURVES });
  assert.equal(loaded.stale, 'leaves-added');
  for (const [sid, s] of Object.entries(loaded.states)) {
    for (const subject of [s.fold, s.page]) {
      for (const f of ['levels', 'connectivity']) assert.equal(subject.families.find((x) => x.family === f), undefined, `${sid} ${f}`);
      assert.ok(subject.families.some((x) => x.family === 'items'), sid);
    }
  }
  assert.deepEqual(loaded.app.families, []);

  writeFileSync(join(dir, 'scores.json'), JSON.stringify(scores, null, 2));
  const fresh = api.loadScores(id, { curves: CURVES });
  assert.equal(fresh.stale, null);
  // Whole leaves join both the fold and the page subject (D5); app leaves are the app subject.
  for (const s of Object.values(fresh.states)) {
    for (const subject of [s.fold, s.page]) {
      const ids = subject.families.flatMap((f) => f.leaves.map((l) => l.id));
      for (const leaf of STRUCTURAL_STATE) assert.ok(ids.includes(`${leaf}@state`), leaf);
      assert.ok(subject.families.every((f) => f.reason !== 'failed-leaf'), 'no structural leaf failed');
    }
  }
  assert.deepEqual(fresh.app.families.flatMap((f) => f.leaves.map((l) => l.id)).sort(), STRUCTURAL_APP.map((l) => `${l}@app`).sort());
});

test('AC10: scores.sqlite holds the structural rows: scope whole per state and level app with coverage', () => {
  const { runDir, scores } = partial;
  const db = new DatabaseSync(join(runDir, 'scores.sqlite'), { readOnly: true });
  try {
    const app = db.prepare("SELECT leaf_id, scope, value, status, coverage, error FROM leaf_values WHERE level = 'app' ORDER BY leaf_id").all() as Record<string, unknown>[];
    assert.deepEqual(app.map((r) => ({ ...r })), Object.entries(scores.app.leaves)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([leaf, v]) => ({ leaf_id: leaf, scope: 'whole', value: v.value, status: v.status, coverage: v.coverage, error: v.error })));
    const n = db.prepare("SELECT COUNT(*) AS n FROM leaf_values WHERE level = 'state' AND scope = 'whole' AND coverage IS NOT NULL").get() as { n: number };
    assert.equal(n.n, Object.keys(scores.states).length * STRUCTURAL_STATE.length);
  } finally {
    db.close();
  }
});
