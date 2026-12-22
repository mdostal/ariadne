// Pass 2 (option C "Verdict first"): the verdict sentences are fixed templates over measured numbers, so
// the same data always reads the same (the panel's trust concern), and the CSV export quotes fields and
// neutralises formula cells. Pure functions only: ui/lib/verdicts.ts, ui/lib/csv.ts, ui/lib/how-reached.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  deltaWords, flowsVerdict, graphVerdict, hotspots, jobsVerdict, listWords, memberLine, setVerdict, stateVerdict, statesVerdict,
  type GraphVerdictEdge, type GraphVerdictNode,
} from '../ui/lib/verdicts.ts';
import { csvField, csvName, toCsv } from '../ui/lib/csv.ts';
import { howReached, reachedFrom } from '../ui/lib/how-reached.ts';
import { LABEL_CHAR_W, routeModel, W } from '../ui/lib/route-graph.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const node = (route: string, over: Partial<GraphVerdictNode> = {}): GraphVerdictNode => ({
  route, title: route, start: false, deadEnd: false, coverage: 'complete', depth: 1, ...over,
});

test('listWords and deltaWords read as plain English', () => {
  assert.equal(listWords([]), '');
  assert.equal(listWords(['a']), 'a');
  assert.equal(listWords(['a', 'b']), 'a and b');
  assert.equal(listWords(['a', 'b', 'c']), 'a, b and c');
  const when = '2026-12-01 00:09 UTC';
  assert.equal(deltaWords(20, { when, value: 17 }, 'state'), '20 states, 3 more than the previous crawl (2026-12-01 00:09 UTC)');
  assert.equal(deltaWords(1, { when, value: 3 }, 'state'), '1 state, 2 fewer than the previous crawl (2026-12-01 00:09 UTC)');
  assert.equal(deltaWords(5, { when, value: 5 }, 'edge'), '5 edges, the same as the previous crawl (2026-12-01 00:09 UTC)');
});

test('statesVerdict: the busiest screen, ties, open states, not measured and empty', () => {
  const base = { total: 20, routes: 8, coverage: { complete: 16, partial: 4, unexplored: 0 }, measured: true, previous: null };
  const v = statesVerdict({ ...base, busiest: { route: '/', label: 'after click button "Open menu"', controls: 14, ties: 1 } });
  assert.equal(v.sentence, 'The busiest screen is / after click button "Open menu": 14 controls above the fold, the most of 20 states. 4 states are not fully explored, so their values may change.');
  assert.deepEqual(v.facts, ['8 routes', '16 complete', '4 partial, provisional']);
  assert.equal(v.tone, 'ok');
  assert.deepEqual(v.parts.filter((p) => p.mono).map((p) => p.text), ['/']);
  const tie = statesVerdict({ ...base, coverage: { complete: 20, partial: 0, unexplored: 0 }, busiest: { route: '/a', label: '', controls: 1, ties: 3 } });
  assert.equal(tie.sentence, 'The busiest screen is /a: 1 control above the fold, shared by 3 of 20 states.');
  const nm = statesVerdict({ ...base, measured: false, busiest: null, previous: { when: 'then', value: 18 } });
  assert.equal(nm.sentence, '20 states on 8 routes. Not measured yet, so nothing is ranked: measure this snapshot to find the busiest screen.');
  assert.equal(nm.tone, 'attention');
  assert.equal(nm.facts.at(-1), '20 states, 2 more than the previous crawl (then)');
  assert.equal(statesVerdict({ ...base, total: 0, busiest: null }).sentence, 'This snapshot has no states.');
});

test('hotspots: hub by distinct states one click away, most reached by distinct sources, first on a tie, self-loops ignored', () => {
  const nodes = [node('/', { start: true, depth: 0 }), node('/a'), node('/b'), node('/c', { coverage: 'partial', depth: 2 })];
  const edges: GraphVerdictEdge[] = [
    { from: 0, to: 1, kind: 'performed' }, { from: 0, to: 2, kind: 'performed' }, { from: 0, to: 2, kind: 'inferred' },
    { from: 1, to: 2, kind: 'inferred' }, { from: 2, to: 3, kind: 'performed' }, { from: 3, to: 3, kind: 'performed' },
  ];
  const h = hotspots(nodes, edges);
  assert.deepEqual(h.hub, { index: 0, out: 2 });
  assert.deepEqual(h.reached, { index: 2, from: 2 });
  assert.deepEqual(h.open, [3]);
  assert.deepEqual(h.deadEnds, []);
  assert.deepEqual(hotspots(nodes, []), { hub: null, reached: null, open: [3], deadEnds: [] });
});

test('graphVerdict: dead ends, hub, most reached, open states; facts; same data, same sentence', () => {
  const nodes = [node('/', { start: true, depth: 0 }), node('/a'), node('/b', { deadEnd: true }), node('/c', { coverage: 'partial', depth: 3 })];
  const edges: GraphVerdictEdge[] = [
    { from: 0, to: 1, kind: 'performed' }, { from: 0, to: 2, kind: 'performed' }, { from: 0, to: 3, kind: 'inferred' }, { from: 1, to: 2, kind: 'performed' },
  ];
  const v = graphVerdict(nodes, edges, { when: 'then', value: 3 });
  assert.equal(v.sentence, '1 dead end: /b. / (start) is the hub: 3 of 4 states are one click from it. /b is reached from the most states, 2. The 1 state not fully explored, on /c, may hide links.');
  assert.deepEqual(v.facts, ['3 performed · 1 inferred edges', 'deepest: 3 clicks', '4 edges, 1 more than the previous crawl (then)']);
  assert.equal(v.tone, 'attention');
  assert.equal(graphVerdict(nodes, edges, { when: 'then', value: 3 }).sentence, v.sentence);
  const calm = graphVerdict([node('/', { start: true, depth: 0 }), node('/a')], [{ from: 0, to: 1, kind: 'performed' }]);
  assert.equal(calm.sentence, 'No dead ends. / (start) is the hub: 1 of 2 states is one click from it. /a is reached from the most states, 1.');
  assert.equal(graphVerdict([], []).sentence, 'This snapshot has no states.');
});

test('graphVerdict: route lists are parts of their own with every route, the sentence unchanged (fix-round-2-judged)', () => {
  const routes = ['/a', '/b', '/c', '/d', '/e'];
  const nodes = [node('/', { start: true, depth: 0 }), ...routes.map((r) => node(r, { deadEnd: true })), node('/p', { coverage: 'partial' })];
  const edges: GraphVerdictEdge[] = routes.map((_, i) => ({ from: 0, to: i + 1, kind: 'performed' as const }));
  const v = graphVerdict(nodes, edges);
  assert.equal(v.sentence, '5 dead ends: /a, /b, /c and 2 more. / (start) is the hub: 5 of 7 states are one click from it. /a is reached from the most states, 1. The 1 state not fully explored, on /p, may hide links.');
  const lists = v.parts.filter((p) => p.list);
  assert.deepEqual(lists.map((p) => p.text), ['/a, /b, /c and 2 more', '/p']);
  assert.deepEqual(lists.map((p) => p.list), [{ name: 'Dead-end routes', routes }, { name: 'Routes not fully explored', routes: ['/p'] }]);
  assert.equal(v.parts.map((p) => p.text).join(''), v.sentence);
});

test('stateVerdict: controls, fold, quintile, risky', () => {
  const v = stateVerdict({ controls: 15, aboveFold: 11, quintile: 5, risky: 3, byKind: { link: 5, action: 6, input: 1 }, reachedFrom: 14, screens: 2.43 });
  assert.equal(v.sentence, "15 controls, 11 above the fold: quintile Q5 of this set's states. 3 risky controls were never pressed.");
  assert.deepEqual(v.facts, ['link 5 · action 6 · input 1', 'reached from 14 states', 'page 2.4 screens tall']);
  assert.equal(v.tone, 'attention');
  const calm = stateVerdict({ controls: 1, aboveFold: 0, quintile: null, risky: 0, byKind: { link: 1, action: 0, input: 0 }, reachedFrom: 1, screens: null });
  assert.equal(calm.sentence, '1 control, 0 above the fold. No risky control was left unpressed.');
  assert.equal(calm.facts.length, 2);
});

test('flowsVerdict: reached on every viewport, never reached, fails where, the costliest', () => {
  const rows = [
    { name: 'Invite', statuses: [{ member: 'desktop', resolved: true }, { member: 'mobile', resolved: true }], seconds: 17.66, quintile: 5 },
    { name: 'Report', statuses: [{ member: 'desktop', resolved: true }, { member: 'mobile', resolved: false }], seconds: 5.6, quintile: 3 },
    { name: 'Export', statuses: [{ member: 'desktop', resolved: false }, { member: 'mobile', resolved: false }], seconds: null, quintile: null },
  ];
  const v = flowsVerdict(rows, 'desktop', 2);
  assert.equal(v.sentence, '1 of 3 flows reaches its goal on every viewport. Export is never reached; Report fails on mobile. The costliest is Invite: 17.7 s on desktop (Q5).');
  assert.deepEqual(v.facts, ['costs at desktop, engine A seconds', '2 auto flows not shown']);
  assert.equal(v.tone, 'attention');
  assert.equal(flowsVerdict([], null, 0).sentence, 'No flows to rank.');
  const ok = flowsVerdict([rows[0]], 'desktop', 0);
  assert.equal(ok.sentence, '1 of 1 flow reaches its goal on every viewport. The costliest is Invite: 17.7 s on desktop (Q5).');
  assert.equal(ok.tone, 'ok');
});

test('setVerdict and memberLine: crawled members, budget stops, flows, suggestions, measure state', () => {
  const members = [
    { name: 'desktop', status: 'complete', states: 14, partial: 0, unexplored: 0 },
    { name: 'tablet', status: 'budget-exhausted', states: 9, partial: 2, unexplored: 2 },
    { name: 'mobile', status: 'pending', states: null, partial: 0, unexplored: 0 },
  ];
  const v = setVerdict({ members, notFound: 1, suggestions: 4, measured: 'some', stale: false, previous: null, totalStates: 23 });
  assert.equal(v.sentence, '2 of 3 members crawled; tablet stopped at its budget with 4 states not fully explored. 1 flow is not found, 4 suggested flows wait for review and some members are not measured.');
  assert.deepEqual(v.facts, ['23 states', 'some members measured']);
  const calm = setVerdict({ members: [members[0]], notFound: 0, suggestions: 0, measured: 'all', stale: false, previous: { when: 'then', value: 14 }, totalStates: 14 });
  assert.equal(calm.sentence, '1 of 1 member crawled.');
  assert.equal(calm.tone, 'ok');
  assert.equal(calm.facts[2], '14 states, the same as the previous crawl (then)');
  assert.equal(memberLine(members[0]), '14 states, all complete');
  assert.equal(memberLine(members[1]), '9 states, stopped at its budget: 2 unexplored, 2 partial');
  assert.equal(memberLine(members[2]), 'not crawled yet');
  assert.equal(memberLine({ name: 'x', status: 'interrupted', states: 3, partial: 0, unexplored: 1 }), '3 states so far (interrupted)');
});

test('jobsVerdict: the job that needs you, running, waiting, idle', () => {
  const facts = { queued: 1, lastFinished: { state: 'Done', when: '00:24 UTC' }, failedRecent: 0 };
  const stalled = jobsVerdict({ ...facts, running: { label: 'Crawl chunk · worstcase · queue', stalled: true } });
  assert.equal(stalled.sentence, '1 job needs you. Crawl chunk · worstcase · queue has sent no heartbeat for over 2 minutes; its process may have stopped. Cancel it, or wait for the worker to mark it crashed, then resume the set.');
  assert.deepEqual(stalled.facts, ['1 running', '1 queued', 'last finished 00:24 UTC · Done']);
  assert.equal(jobsVerdict({ ...facts, running: { label: 'Measure', stalled: false } }).sentence, '1 job is running: Measure. 1 job waits behind it.');
  assert.equal(jobsVerdict({ ...facts, running: null }).sentence, '1 job waits for the worker. Start it with ariadne queue run --watch.');
  assert.equal(jobsVerdict({ running: null, queued: 0, lastFinished: null, failedRecent: 2 }).sentence,
    'Nothing is running and the queue is empty. 2 recent jobs did not finish; open them below for the reason.');
});

test('jobsVerdict with every running job (pass 3): stalled ones are counted apart, never as running', () => {
  const facts = { queued: 0, lastFinished: null, failedRecent: 0 };
  const two = jobsVerdict({ ...facts, running: null, stalled: ['Crawl A', 'Crawl B'], answering: 1 });
  assert.equal(two.sentence, '2 jobs need you. Crawl A and Crawl B have sent no heartbeat for over 2 minutes; their processes may have stopped. Cancel them, or wait for the worker to mark them crashed, then resume the set.');
  assert.deepEqual(two.facts, ['1 running', '2 not responding', '0 queued']);
  assert.equal(two.tone, 'attention');
  // Identical labels are named once, with their number.
  assert.equal(jobsVerdict({ ...facts, running: null, stalled: ['Crawl A', 'Crawl B', 'Crawl B', 'Crawl B'], answering: 0 }).sentence,
    '4 jobs need you. Crawl A and Crawl B (3 jobs) have sent no heartbeat for over 2 minutes; their processes may have stopped. Cancel them, or wait for the worker to mark them crashed, then resume the set.');
  const none = jobsVerdict({ ...facts, running: { label: 'Measure', stalled: false }, stalled: [], answering: 1 });
  assert.equal(none.sentence, '1 job is running: Measure.');
  assert.equal(jobsVerdict({ ...facts, running: { label: 'Measure', stalled: false }, stalled: [], answering: 0 }).sentence, 'Nothing is running and the queue is empty.');
});

test('the verdict templates use no clock, no randomness and no model', () => {
  const src = readFileSync(join(REPO, 'ui', 'lib', 'verdicts.ts'), 'utf8');
  assert.doesNotMatch(src, /Math\.random|Date\.now|new Date\(|fetch\(|import .*read/);
});

test('CSV: quoting, CRLF rows, formula cells neutralised, numbers left alone, file names', () => {
  assert.equal(csvField('plain'), 'plain');
  assert.equal(csvField('a,b'), '"a,b"');
  assert.equal(csvField('say "hi"'), '"say ""hi"""');
  assert.equal(csvField('two\nlines'), '"two\nlines"');
  assert.equal(csvField('=HYPERLINK("http://x")'), `"'=HYPERLINK(""http://x"")"`);
  assert.equal(csvField('+1'), "'+1");
  assert.equal(csvField('@SUM(A1)'), "'@SUM(A1)");
  assert.equal(csvField('-3'), '-3');
  assert.equal(csvField('-0.5'), '-0.5');
  assert.equal(csvField('-x'), "'-x");
  assert.equal(toCsv([['Route', 'Title'], ['/', 'Home, page']]), 'Route,Title\r\n/,"Home, page"\r\n');
  assert.equal(csvName('seedapp-signed-out', 'desktop 1440×900', 'states'), 'seedapp-signed-out-desktop-1440-900-states.csv');
  assert.equal(csvName('', '../../etc'), 'etc.csv');
  assert.equal(csvName(''), 'table.csv');
});

test('howReached and reachedFrom: the start, the parent edge label, unknown stays empty', () => {
  const graph = {
    states: [{ id: 's0', parent: null, depth: 0 }, { id: 's1', parent: 's0', depth: 1 }, { id: 's2', parent: 's9', depth: 2 }, { id: 's3', parent: null, depth: 2 }],
    edges: [{ from: 's0', to: 's1', label: 'click button "Open menu"' }, { from: 's1', to: 's1', label: 'self' }, { from: 's2', to: 's1', label: 'x' }, { from: 's0', to: null, label: 'blocked' }],
  };
  const h = howReached(graph);
  assert.equal(h.get('s0'), 'start');
  assert.equal(h.get('s1'), 'after click button "Open menu"');
  assert.equal(h.get('s2'), '');
  assert.equal(h.get('s3'), '');
  assert.equal(reachedFrom(graph, 's1'), 2);
  assert.equal(howReached(null).size, 0);
});

test('routeModel: one node per route, merged edges with counts, BFS layers from the start route, the hub route', () => {
  const m = routeModel({
    routes: ['/', '/a', '/b', '/z'],
    nodes: [
      { id: 'n0', route: '/', title: '', url: '', depth: 0, coverage: 'complete', start: true, deadEnd: false, routeId: 0, blocked: [] },
      { id: 'n1', route: '/', title: '', url: '', depth: 1, coverage: 'complete', start: false, deadEnd: false, routeId: 0, blocked: [] },
      { id: 'n2', route: '/a', title: '', url: '', depth: 1, coverage: 'complete', start: false, deadEnd: false, routeId: 1, blocked: [] },
      { id: 'n3', route: '/b', title: '', url: '', depth: 2, coverage: 'complete', start: false, deadEnd: false, routeId: 2, blocked: [] },
      { id: 'n4', route: '/z', title: '', url: '', depth: null, coverage: 'complete', start: false, deadEnd: false, routeId: 3, blocked: [] },
    ],
    edges: [
      { from: 0, to: 1, kind: 'performed' }, { from: 0, to: 2, kind: 'performed' }, { from: 1, to: 2, kind: 'inferred' }, { from: 2, to: 3, kind: 'performed' },
    ],
  }, 1);
  assert.deepEqual(m.routes.map((r) => [r.name, r.states, r.layer, r.start, r.hub, r.within]), [
    ['/', 2, 0, true, true, 1], ['/a', 1, 1, false, false, 0], ['/b', 1, 2, false, false, 0], ['/z', 1, 3, false, false, 0],
  ]);
  assert.deepEqual(m.edges, [{ from: 0, to: 1, performed: 1, inferred: 1 }, { from: 1, to: 2, performed: 1, inferred: 0 }]);
  assert.ok(m.height > 3 * 100);
});

test('routeModel label-collision pass (pass 3): labels in a crowded layer never overlap and stay inside the drawing', () => {
  // The scorecard's case: "/about?region=eu" and "/about?region=us" side by side, with more siblings.
  const names = ['/', '/about?region=eu', '/about?region=us', '/pricing/enterprise', '/x', '/contact-sales-team'];
  const m = routeModel({
    routes: names,
    nodes: names.map((route, i) => ({
      id: `n${i}`, route, title: '', url: '', depth: i ? 1 : 0, coverage: 'complete', start: i === 0, deadEnd: false, routeId: i, blocked: [],
    })),
    edges: names.slice(1).map((_, i) => ({ from: 0, to: i + 1, kind: 'performed' as const })),
  }, 0);
  const box = (r: (typeof m.routes)[number]) => ({ y: r.labelY, a: r.x - (r.label.length * LABEL_CHAR_W) / 2, b: r.x + (r.label.length * LABEL_CHAR_W) / 2 });
  const boxes = m.routes.map(box);
  for (const b of boxes) assert.ok(b.a >= 0 && b.b <= W, `label inside the drawing: ${JSON.stringify(b)}`);
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      if (boxes[i].y !== boxes[j].y) continue;
      assert.ok(boxes[i].b <= boxes[j].a || boxes[j].b <= boxes[i].a, `${m.routes[i].label} and ${m.routes[j].label} overlap`);
    }
  }
  assert.ok(m.routes.some((r) => r.label.endsWith('…')), 'long labels are cut, the list holds them whole');
  for (const r of m.routes) assert.ok(r.noteY > r.labelY);
  // No note shares a line with a label in the same layer.
  for (const r of m.routes) for (const o of m.routes) if (o.layer === r.layer) assert.notEqual(r.noteY, o.labelY);
});
