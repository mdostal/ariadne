// The priority frontier (C8, D10) as a unit: ordering by (priority desc, seq asc), push-once, rekey,
// rescore, keepAtHead, JSON round-trip, effective weights, the user part, --priority parsing and the
// checkpoint version check; and depth relaxation with re-keying (src/crawl/depth.ts, D10 part 2,
// depth-semantics-best-first) and budget.replayChainLimit. The crawler side is in test/crawler.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildConfig, ConfigError, configHash } from '../src/config.ts';
import { MAX_PRIORITY_WEIGHT, validatePriorities } from '../src/measure/config.ts';
import {
  assertResumableCheckpoint, CHECKPOINT_V1_MESSAGE, effectiveWeights, Frontier, parsePriorityFlag, priorityOf, userPart,
  type FrontierWeights, type PriorityRule,
} from '../src/crawl/frontier.ts';
import { addTraversable, effectiveReplayChainLimit, isTraversable, relaxDepths } from '../src/crawl/depth.ts';
import { isTraversable as measureIsTraversable } from '../src/measure/graph.ts';

const BOUNDED: FrontierWeights = effectiveWeights('bounded', { goal: 1, novelty: 0.5, depthPenalty: 0.1 });
const ids = (f: Frontier): string[] => f.list().map((e) => e.stateId);
const drain = (f: Frontier): string[] => {
  const out: string[] = [];
  for (let e = f.pop(); e; e = f.pop()) out.push(e.stateId);
  return out;
};

test('entries order by priority descending, then seq ascending; seq is the push index', () => {
  const rules: PriorityRule[] = [{ match: { route: '/hot' }, weight: 5 }];
  const f = new Frontier({ weights: BOUNDED, rules });
  for (const [id, route] of [['a', '/'], ['b', '/hot'], ['c', '/x'], ['d', '/hot']]) f.push(id, 1, route);
  assert.deepEqual(f.list().map((e) => [e.stateId, e.priority, e.seq]), [['b', 5, 1], ['d', 5, 3], ['a', 0, 0], ['c', 0, 2]]);
  assert.equal(f.toJSON().nextSeq, 4);
  assert.equal(f.size, 4);
  assert.equal(f.peek()?.stateId, 'b');
  assert.deepEqual(drain(f), ['b', 'd', 'a', 'c']);
  assert.equal(f.size, 0);
  assert.equal(f.peek(), undefined);
});

test('bounded with no rules is pure FIFO: priority 0 and every part 0', () => {
  const f = new Frontier({ weights: BOUNDED });
  const want = Array.from({ length: 50 }, (_, i) => `s${i}`);
  want.forEach((id, i) => f.push(id, i % 7, `/r${i % 3}`));
  assert.ok(f.list().every((e) => e.priority === 0 && e.parts.user === 0 && e.parts.goal === 0 && e.parts.novelty === 0 && e.parts.depthPenalty === 0));
  assert.deepEqual(drain(f), want);
});

test('a state is pushed once; remove takes it out wherever it is', () => {
  const f = new Frontier({ weights: BOUNDED });
  f.push('a', 0, '/');
  f.push('b', 1, '/b');
  const again = f.push('a', 3, '/z');
  assert.equal(again.seq, 0);
  assert.equal(f.size, 2);
  assert.equal(f.toJSON().nextSeq, 2);
  assert.deepEqual(f.toJSON().seenRouteTemplates, ['/', '/b'], 'a refused push sees no route');
  assert.ok(f.has('b') && !f.has('z'));
  assert.equal(f.remove('b')?.stateId, 'b');
  assert.equal(f.remove('b'), undefined);
  assert.deepEqual(ids(f), ['a']);
});

test('parts follow D10: user from rules, goal x weights.goal, novelty once per route template, depthPenalty x depth', () => {
  const w = { goal: 2, novelty: 0.5, depthPenalty: 0.25 };
  const rules: PriorityRule[] = [{ match: { route: '/about*' }, weight: 10 }];
  const f = new Frontier({ weights: w, rules, goal: ({ route }) => (route === '/goal' ? 3 : 0) });
  const a = f.push('a', 2, '/about');
  assert.deepEqual(a.parts, { user: 10, goal: 0, novelty: 0.5, depthPenalty: 0.5 });
  assert.equal(a.priority, 10);
  const b = f.push('b', 0, '/about');
  assert.equal(b.parts.novelty, 0, 'the template was seen');
  const g = f.push('g', 4, '/goal');
  assert.deepEqual(g.parts, { user: 0, goal: 6, novelty: 0.5, depthPenalty: 1 });
  assert.equal(g.priority, priorityOf(g.parts));
  assert.equal(g.priority, 5.5);
  assert.deepEqual(f.toJSON().seenRouteTemplates, ['/about', '/goal']);
});

test('effectiveWeights: bounded zeroes novelty and depthPenalty, flows zeroes novelty (its soft maxDepth is depthPenalty), full keeps the weights', () => {
  const w = { goal: 1, novelty: 0.5, depthPenalty: 0.1 };
  assert.deepEqual(effectiveWeights('bounded', w), { goal: 1, novelty: 0, depthPenalty: 0 });
  assert.deepEqual(effectiveWeights('full', w), w);
  assert.deepEqual(effectiveWeights('flows', w), { goal: 1, novelty: 0, depthPenalty: 0.1 });
  assert.deepEqual(effectiveWeights('full', { ...w, plateau: 3 } as typeof w), w, 'only the three weights');
  assert.notEqual(effectiveWeights('full', w), w, 'a copy');
});

test('userPart sums every matching route rule, and a feature rule when the live feature is its id; { re } runs through the linear engine', () => {
  const rules: PriorityRule[] = [
    { match: { route: '/about*' }, weight: 10 },
    { match: { route: '/about' }, weight: -3 },
    { match: { feature: 'billing' }, weight: 99 },
    { match: { route: { re: '^/v2/.*/step-[23]$' } }, weight: 4 },
  ];
  assert.equal(userPart(rules, '/about'), 7);
  assert.equal(userPart(rules, '/about?from=menu'), 10);
  assert.equal(userPart(rules, '/'), 0);
  assert.equal(userPart(rules, '/v2/campaigns/new/step-3'), 4);
  assert.equal(userPart(rules, '/v2/campaigns/new/step-1'), 0);
  // A feature rule scores only with the state's live feature (crawl-mode-flows), and only when it is its id.
  assert.equal(userPart(rules, '/about', 'billing'), 7 + 99);
  assert.equal(userPart(rules, '/about', 'other'), 7);
  assert.equal(userPart(rules, '/', null), 0);
  const f = new Frontier({ weights: { goal: 0, novelty: 0, depthPenalty: 0 }, rules, featureOf: (ctx) => (ctx.route.startsWith('/bill') ? 'billing' : null) });
  assert.equal(f.push('b', 1, '/billing').parts.user, 99);
  assert.equal(f.push('c', 1, '/c').parts.user, 0);
});

test('rekey moves an entry by its new depth and keeps its seq', () => {
  const f = new Frontier({ weights: { goal: 1, novelty: 0, depthPenalty: 1 } });
  f.push('a', 3, '/a');
  f.push('b', 1, '/b');
  assert.deepEqual(ids(f), ['b', 'a']);
  f.rekey('a', 0);
  const a = f.list()[0];
  assert.deepEqual([a.stateId, a.seq, a.depth, a.parts.depthPenalty, a.priority], ['a', 0, 0, 0, 0]);
  f.rekey('nope', 1);
  assert.deepEqual(ids(f), ['a', 'b']);
});

test('rescore recomputes every entry and re-sorts; seq never changes', () => {
  const f = new Frontier({ weights: BOUNDED });
  f.push('a', 0, '/a');
  f.push('b', 0, '/b');
  f.rescore((e) => ({ ...e.parts, user: e.stateId === 'b' ? 2 : 0 }));
  assert.deepEqual(f.list().map((e) => [e.stateId, e.seq, e.priority]), [['b', 1, 2], ['a', 0, 0]]);
});

test('keepAtHead keeps an interrupted head ahead of the entries it queued', () => {
  const f = new Frontier({ weights: BOUNDED, rules: [{ match: { route: '/hot*' }, weight: 9 }] });
  f.push('x', 0, '/');
  f.push('y', 1, '/y');
  f.push('h1', 1, '/hot');
  f.push('h2', 1, '/hot2');
  assert.equal(f.peek()?.stateId, 'h1');
  f.keepAtHead('x');
  assert.deepEqual(ids(f), ['x', 'h1', 'h2', 'y']);
  assert.deepEqual(f.list()[0].parts.user, 0, 'parts stay as scored');
  f.keepAtHead('x');
  assert.deepEqual(ids(f), ['x', 'h1', 'h2', 'y'], 'no-op at the head');
});

test('toJSON/fromJSON round-trips exactly and pops in the same order', () => {
  const rules: PriorityRule[] = [{ match: { route: '/p*' }, weight: -1.5 }];
  const w = { goal: 1, novelty: 0.5, depthPenalty: 0.1 };
  const f = new Frontier({ weights: w, rules });
  ['/', '/p', '/q', '/p', '/r'].forEach((r, i) => f.push(`s${i}`, i, r));
  f.pop();
  const json = JSON.parse(JSON.stringify(f.toJSON()));
  const order = ids(f);
  const g = Frontier.fromJSON(json, { weights: w, rules });
  assert.equal(JSON.stringify(g.toJSON()), JSON.stringify(f.toJSON()));
  // A new push continues the counter and the seen set.
  assert.deepEqual([g.push('t', 0, '/q').seq, g.push('u', 0, '/new').parts.novelty], [5, 0.5]);
  assert.equal(f.push('t', 0, '/q').parts.novelty, 0);
  // A shuffled (hand-edited) entry list restores in (priority, seq) order.
  const shuffled = { ...json, entries: [...json.entries].reverse() };
  assert.deepEqual(ids(Frontier.fromJSON(shuffled, { weights: w, rules })), ids(Frontier.fromJSON(json, { weights: w, rules })));
  assert.deepEqual(drain(Frontier.fromJSON(json, { weights: w, rules })), order);
});

test('ordering uses no clock and no Map order: the same pushes give the same JSON', () => {
  const run = (): string => {
    const f = new Frontier({ weights: { goal: 1, novelty: 0.5, depthPenalty: 0.1 }, rules: [{ match: { route: '/a*' }, weight: 1 }] });
    for (let i = 0; i < 200; i++) f.push(`s${(i * 37) % 211}`, i % 5, `/${'abc'[i % 3]}${i % 4}`);
    return JSON.stringify(f.toJSON());
  };
  assert.equal(run(), run());
});

test('--priority <pattern=weight> splits at the last "=", takes plain patterns only and a finite weight', () => {
  assert.deepEqual(parsePriorityFlag('/about*=10'), { match: { route: '/about*' }, weight: 10 });
  assert.deepEqual(parsePriorityFlag('/search?q=*=-2.5'), { match: { route: '/search?q=*' }, weight: -2.5 });
  assert.deepEqual(parsePriorityFlag('/x=1e2'), { match: { route: '/x' }, weight: 100 });
  for (const bad of ['/about', '=5', '/a=', '/a=ten', '/a=Infinity', '/a=NaN', '/a=0x10', '/a=1e999', `${'/*'.repeat(9)}=1`]) {
    assert.throws(() => parsePriorityFlag(bad), ConfigError, bad);
  }
});

test('config: frontier weights default and must be finite; priorityRules validate as PrioritiesFile rules and count in configHash', () => {
  const base = { target: 'fixture', startUrl: 'http://127.0.0.1:1/' };
  const cfg = buildConfig(base);
  // frontier.plateau (crawl-mode-flows, config only): the walkthrough plateau, default 25.
  assert.deepEqual(cfg.frontier, { goal: 1, novelty: 0.5, depthPenalty: 0.1, plateau: 25 });
  assert.deepEqual(cfg.priorityRules, []);
  assert.equal(buildConfig({ ...base, frontier: { plateau: 3 } }).frontier.plateau, 3);
  for (const frontier of [{ goal: Number.NaN }, { novelty: Infinity }, { depthPenalty: '1' }, { bonus: 1 }, { plateau: 0 }, { plateau: 2.5 }, { plateau: 2_000_000 }, { plateau: '3' }]) {
    assert.throws(() => buildConfig({ ...base, frontier } as never), ConfigError, JSON.stringify(frontier));
  }
  const feature = buildConfig({ ...base, priorityRules: [{ match: { feature: 'billing' }, weight: 3 }] });
  assert.equal(feature.priorityRules.length, 1);
  assert.throws(() => buildConfig({ ...base, priorityRules: [{ match: { route: '/a' }, weight: Number.NaN }] } as never), /priorityRules\[0\]\.weight must be a finite number/);
  assert.throws(() => buildConfig({ ...base, priorityRules: [{ match: {}, weight: 1 }] } as never), /priorityRules\[0\]\.match/);
  const one = buildConfig({ ...base, priorityRules: [{ match: { route: '/a' }, weight: 1 }] });
  const two = buildConfig({ ...base, priorityRules: [{ match: { route: '/a' }, weight: 2 }] });
  assert.notEqual(configHash(one), configHash(cfg));
  assert.notEqual(configHash(one), configHash(two));
  assert.notEqual(configHash(buildConfig({ ...base, frontier: { goal: 2 } })), configHash(cfg));
});

test('assertResumableCheckpoint refuses v1, unknown versions and a v2 without a frontier', () => {
  const v1 = { graph: {}, queue: [], sigParts: {} };
  assert.throws(() => assertResumableCheckpoint(v1, 'cp.json'), (e: unknown) => e instanceof ConfigError && e.message.startsWith(CHECKPOINT_V1_MESSAGE));
  assert.equal(CHECKPOINT_V1_MESSAGE, 'checkpoint v1 is not resumable; re-crawl');
  assert.throws(() => assertResumableCheckpoint({ checkpointVersion: 3 }, 'cp.json'), /checkpoint version 3 is not supported/);
  assert.throws(() => assertResumableCheckpoint({ checkpointVersion: 2, frontier: { entries: [] } }, 'cp.json'), /damaged checkpoint/);
  assert.doesNotThrow(() => assertResumableCheckpoint({ checkpointVersion: 2, frontier: { entries: [], nextSeq: 0, seenRouteTemplates: [] } }, 'cp.json'));
});

test('configHash: a default config keeps the hash it had before the frontier (fixed values computed at 31f9794)', () => {
  // Pin the historical load ceiling so these hashes do not depend on this machine.
  // Empty priorityRules and default frontier weights are left out, as a null measureConfig is.
  assert.equal(configHash(buildConfig({ target: 'fixture', startUrl: 'http://127.0.0.1:1/', politeness: { maxLoadAvg: 30 } })), '888a02c1e51b762436501771debdc13722ba9c9404d016971b44520c3995dbe1');
  assert.equal(configHash(buildConfig({ target: 'fixture', startUrl: 'https://x.test/', outDir: 'runs', budget: { maxStates: 30 }, politeness: { maxLoadAvg: 30 } })), 'db13364ca03d54f297c315bd3ad8aed47318947b6b223df0a1cf4a44d085568b');
  // Explicit defaults are the defaults: still left out.
  assert.equal(configHash(buildConfig({ target: 'fixture', startUrl: 'http://127.0.0.1:1/', politeness: { maxLoadAvg: 30 }, frontier: { goal: 1, novelty: 0.5, depthPenalty: 0.1 }, priorityRules: [] })), '888a02c1e51b762436501771debdc13722ba9c9404d016971b44520c3995dbe1');
});

test('weights are capped at |w| <= 1e6 in --priority flags, priorities files, inline rules and frontier weights', () => {
  assert.equal(MAX_PRIORITY_WEIGHT, 1e6);
  assert.deepEqual(parsePriorityFlag('/a=1000000').weight, 1e6);
  assert.deepEqual(parsePriorityFlag('/a=-1e6').weight, -1e6);
  for (const bad of ['/a=1000001', '/a=-1e7', '/a=1e300']) {
    assert.throws(() => parsePriorityFlag(bad), (e: unknown) => e instanceof ConfigError && e.code === 'invalid-config' && /the weight must be between -1000000 and 1000000/.test(e.message), bad);
  }
  const pf = (weight: number): unknown => ({ prioritiesVersion: 1, target: 'fixture', rules: [{ match: { route: '/a' }, weight }] });
  assert.doesNotThrow(() => validatePriorities(pf(-1e6)));
  assert.throws(() => validatePriorities(pf(1e6 + 1)), (e: unknown) => e instanceof ConfigError && /rules\[0\]\.weight must be between/.test(e.message));
  const base = { target: 'fixture', startUrl: 'http://127.0.0.1:1/' };
  assert.throws(() => buildConfig({ ...base, priorityRules: [{ match: { route: '/a' }, weight: -2e6 }] }), (e: unknown) => e instanceof ConfigError && /priorityRules\[0\]\.weight must be between/.test(e.message));
  for (const k of ['goal', 'novelty', 'depthPenalty']) {
    assert.throws(() => buildConfig({ ...base, frontier: { [k]: 1e6 + 1 } }), (e: unknown) => e instanceof ConfigError && new RegExp(`frontier\\.${k} must be between`).test(e.message), k);
  }
  assert.doesNotThrow(() => buildConfig({ ...base, frontier: { goal: 1e6, novelty: -1e6, depthPenalty: 0 } }));
});

test('a non-finite priority is refused at push, rekey and rescore', () => {
  for (const v of [Number.NaN, Infinity, -Infinity]) {
    const f = new Frontier({ weights: BOUNDED, goal: () => v });
    assert.throws(() => f.push('a', 0, '/'), RangeError, String(v));
    assert.equal(f.size, 0, 'nothing was queued');
    assert.equal(f.toJSON().nextSeq, 0);
  }
  const f = new Frontier({ weights: { goal: 1, novelty: 0, depthPenalty: 1 } });
  f.push('a', 0, '/');
  assert.throws(() => f.rekey('a', Infinity), RangeError);
  assert.deepEqual(f.list().map((e) => [e.stateId, e.depth]), [['a', 0]], 'a refused rekey changes nothing');
  assert.throws(() => f.rescore((e) => ({ ...e.parts, user: Number.NaN })), RangeError);
  assert.equal(f.list()[0].priority, 0, 'a refused rescore changes nothing');
});

test('200k entries: fromJSON, keepAtHead and toJSON use loops and one sort (no Math.max spread, no stack overflow)', () => {
  const N = 200_000;
  const entries = Array.from({ length: N }, (_, i) => ({ stateId: `s${i}`, priority: i % 3, seq: i, depth: 0, parts: { user: i % 3, goal: 0, novelty: 0, depthPenalty: 0 } }));
  const f = Frontier.fromJSON({ entries, nextSeq: 5, seenRouteTemplates: ['/'] }, { weights: BOUNDED });
  assert.equal(f.size, N);
  assert.equal(f.toJSON().nextSeq, N, 'nextSeq is past every stored seq');
  assert.deepEqual([f.peek()?.stateId, f.list()[1].stateId], ['s2', 's5']);
  f.keepAtHead('s0');
  assert.deepEqual([f.peek()?.stateId, f.peek()?.priority], ['s0', 2]);
  assert.equal(f.toJSON().entries.length, N);
});

// ---------- depth-semantics-best-first: relaxDepths, re-keying, replayChainLimit (D10 part 2) ----------
// Spec: .pHive/epics/ui-complexity-scoring/specs/depth-semantics-best-first.feature

/** States with the given depths, and an adjacency built from `edges` in order. */
function handGraph(depths: Record<string, number>, edges: [string, string][]): { states: Map<string, { depth: number }>; adj: Map<string, string[]> } {
  const states = new Map(Object.entries(depths).map(([id, depth]) => [id, { depth }]));
  const adj = new Map<string, string[]>();
  for (const [from, to] of edges) addTraversable(adj, from, to);
  return { states, adj };
}
const depthsOf = (states: Map<string, { depth: number }>): Record<string, number> => Object.fromEntries([...states].map(([id, s]) => [id, s.depth]));

test('relaxDepths: x->c after start, a, b, x were explored lowers c from 3 to 2 and its child from 4 to 3', () => {
  // start->a->b->c, start->x, and c's child d recorded at depth 4.
  const { states, adj } = handGraph({ start: 0, a: 1, b: 2, c: 3, x: 1, d: 4 }, [['start', 'a'], ['start', 'x'], ['a', 'b'], ['b', 'c'], ['c', 'd']]);
  addTraversable(adj, 'x', 'c');
  assert.deepEqual(relaxDepths(states, adj, 'x', 'c'), ['c', 'd']);
  assert.deepEqual(depthsOf(states), { start: 0, a: 1, b: 2, c: 2, x: 1, d: 3 });
  // Recording the same edge again finds nothing shorter.
  assert.deepEqual(relaxDepths(states, adj, 'x', 'c'), []);
});

test('relaxDepths: an edge that is no shorter, or an unknown end, changes nothing', () => {
  const { states, adj } = handGraph({ start: 0, a: 1, b: 2 }, [['start', 'a'], ['a', 'b']]);
  addTraversable(adj, 'b', 'a');
  assert.deepEqual(relaxDepths(states, adj, 'a', 'b'), [], 'equal: d(a) + 1 == d(b)');
  assert.deepEqual(relaxDepths(states, adj, 'b', 'a'), [], 'longer');
  assert.deepEqual(relaxDepths(states, adj, 'nope', 'a'), []);
  assert.deepEqual(relaxDepths(states, adj, 'start', 'nope'), []);
  assert.deepEqual(depthsOf(states), { start: 0, a: 1, b: 2 });
});

test('relaxDepths propagates breadth-first, skips states already as short, survives a cycle and is deterministic', () => {
  // c (5) -> d (3) and c -> e (7); d -> e; e -> f (8); e -> c closes a cycle. y -> d gives d its 3.
  const build = () => handGraph(
    { start: 0, y: 1, c: 5, d: 3, e: 7, f: 8 },
    [['start', 'y'], ['y', 'd'], ['c', 'd'], ['c', 'e'], ['e', 'f'], ['e', 'c'], ['d', 'e']],
  );
  const one = build();
  addTraversable(one.adj, 'start', 'c');
  assert.deepEqual(relaxDepths(one.states, one.adj, 'start', 'c'), ['c', 'd', 'e', 'f'], 'in the order they fell');
  assert.deepEqual(depthsOf(one.states), { start: 0, y: 1, c: 1, d: 2, e: 2, f: 3 });
  // y is never touched (no edge leads into it); the same input gives the same result.
  const two = build();
  addTraversable(two.adj, 'start', 'c');
  assert.deepEqual(relaxDepths(two.states, two.adj, 'start', 'c'), ['c', 'd', 'e', 'f']);
  assert.deepEqual(depthsOf(two.states), depthsOf(one.states));
});

test('isTraversable: to set and note null, inferred-from-href or new-tab; activated is not required', () => {
  // One definition: the crawler's is src/measure/graph.ts's, re-exported.
  assert.equal(isTraversable, measureIsTraversable);
  assert.equal(isTraversable({ to: 's', note: null }), true);
  assert.equal(isTraversable({ to: 's', note: 'inferred-from-href' }), true);
  assert.equal(isTraversable({ to: 's', note: 'new-tab' }), true);
  for (const note of [null, 'new-tab', 'left-app', 'budget:max-states', 'robots:href', 'blocked:redirect', 'excluded: matches excludeRoutes /x/']) {
    assert.equal(isTraversable({ to: null, note }), false, `to null, note ${note}`);
  }
  for (const note of ['left-app', 'budget:max-states', 'budget:per-route', 'robots:href', 'excluded: matches excludeRoutes /x/']) {
    assert.equal(isTraversable({ to: 's', note }), false, note);
  }
});

test('a queued entry whose depth fell is re-keyed: the next pop carries the new depth and depthPenalty, and its seq', () => {
  const f = new Frontier({ weights: { goal: 1, novelty: 0, depthPenalty: 0.1 } });
  const { states, adj } = handGraph({ start: 0, a: 1, b: 2, x: 1, c: 3 }, [['start', 'a'], ['start', 'x'], ['a', 'b'], ['b', 'c']]);
  f.push('x', 1, '/x');
  f.push('c', 3, '/c');
  f.remove('x'); // x is being explored: it records x -> c
  const before = f.list().find((e) => e.stateId === 'c')!;
  assert.deepEqual([before.depth, before.parts.depthPenalty], [3, 0.30000000000000004]);
  addTraversable(adj, 'x', 'c');
  for (const id of relaxDepths(states, adj, 'x', 'c')) f.rekey(id, states.get(id)!.depth);
  const e = f.pop()!;
  assert.deepEqual([e.stateId, e.seq, e.depth, e.parts.depthPenalty, e.priority], ['c', before.seq, 2, 0.2, -0.2]);
});

test('an explored state whose depth fell is never queued again by a re-key', () => {
  const f = new Frontier({ weights: { goal: 1, novelty: 0, depthPenalty: 0.1 } });
  const { states, adj } = handGraph({ start: 0, x: 1, c: 3, q: 4 }, [['start', 'x'], ['c', 'q']]);
  f.push('q', 4, '/q');
  addTraversable(adj, 'x', 'c');
  const changed = relaxDepths(states, adj, 'x', 'c');
  assert.deepEqual(changed, ['c', 'q']);
  for (const id of changed) f.rekey(id, states.get(id)!.depth);
  assert.deepEqual(f.list().map((e) => [e.stateId, e.depth, e.seq]), [['q', 3, 0]], 'c (explored, not queued) is not pushed; q is re-keyed');
  assert.equal(f.toJSON().nextSeq, 1);
});

test('config: budget.replayChainLimit defaults to 10, must be a non-negative number, and only a non-default value counts in configHash', () => {
  const base = { target: 'fixture', startUrl: 'http://127.0.0.1:1/', politeness: { maxLoadAvg: 30 } };
  const cfg = buildConfig(base);
  assert.equal(cfg.budget.replayChainLimit, 10);
  for (const replayChainLimit of [-1, Number.NaN, Infinity, '3']) {
    assert.throws(() => buildConfig({ ...base, budget: { replayChainLimit } } as never), /budget\.replayChainLimit must be a non-negative number/, String(replayChainLimit));
  }
  assert.equal(buildConfig({ ...base, budget: { replayChainLimit: 0 } }).budget.replayChainLimit, 0);
  // The default (explicit or implied) is left out: the hash pinned at 31f9794 holds.
  assert.equal(configHash(buildConfig({ ...base, budget: { replayChainLimit: 10 } })), '888a02c1e51b762436501771debdc13722ba9c9404d016971b44520c3995dbe1');
  const { replayChainLimit: _r, ...legacyBudget } = cfg.budget;
  assert.equal(configHash({ ...cfg, budget: legacyBudget } as never), configHash(cfg), 'a budget without the field hashes as the default');
  assert.notEqual(configHash(buildConfig({ ...base, budget: { replayChainLimit: 2 } })), configHash(cfg));
});

test('effectiveReplayChainLimit: bounded floors replayChainLimit at maxDepth + 2; other modes use it alone', () => {
  assert.equal(effectiveReplayChainLimit('bounded', { replayChainLimit: 10, maxDepth: 6 }), 10);
  assert.equal(effectiveReplayChainLimit('bounded', { replayChainLimit: 10, maxDepth: 9 }), 11, 'the old guard, so a deep bounded crawl is unchanged');
  assert.equal(effectiveReplayChainLimit('bounded', { replayChainLimit: 2, maxDepth: 6 }), 8);
  assert.equal(effectiveReplayChainLimit('bounded', { replayChainLimit: 2, maxDepth: 0 }), 2);
  for (const maxDepth of [0, 6, 9, 50]) {
    assert.equal(effectiveReplayChainLimit('full', { replayChainLimit: 2, maxDepth }), 2, `full, maxDepth ${maxDepth}`);
    assert.equal(effectiveReplayChainLimit('flows', { replayChainLimit: 10, maxDepth }), 10);
  }
});
