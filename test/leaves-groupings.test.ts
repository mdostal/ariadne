// Story leaves-groupings: the Groupings family leaves (raw values, fold and page), checked against a
// table written by hand from test/fixtures/pages/*.ts, plus synthetic states for the clustering
// (gap rule, order independence), the landmark fold, list/table groups, headings per section,
// missing structure facts, leaves-added staleness and crawl safety.
// Specs: .pHive/epics/ui-complexity-scoring/specs/leaves-groupings.feature.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { buildConfig } from '../src/config.ts';
import { crawl } from '../src/crawler.ts';
import { measureGraph, measureRun, STATE_LEAVES } from '../src/measure/index.ts';
import { boxGap, CLUSTER_GAP_PX, clusterBoxes, GROUPINGS_LEAVES, stateClusters } from '../src/measure/leaves/groupings.ts';
import { ITEMS_LEAVES, MISSING_FACTS, requireStructureFacts } from '../src/measure/leaves/items.ts';
import { isStructural, leavesAt, REGISTRY, type StateLeafContext, type StateLeafImpl } from '../src/measure/leaves/registry.ts';
import type { LeafId, LeafScope, LeafValue, ScoresFile } from '../src/measure/scores.ts';
import type { Box, Control, Graph, Landmark, State } from '../src/model.ts';
import { createReadApi } from '../src/read/index.ts';
import { startFixture, type Fixture } from './fixtures/server.ts';
import { sampleGraph } from './helpers.ts';
import { HOST_ROOT, underRoot } from './helpers/host-root.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CURVES_DIR = join(REPO, 'test', 'fixtures', 'curves');
const CURVES = 'scoring-curves@0-test';

const made: string[] = [];
function tmp(prefix: string): string {
  const d = mkdtempSync(join(tmpdir(), `ariadne-groupings-${prefix}-`));
  made.push(d);
  return d;
}

const GROUPINGS: LeafId[] = [
  'groupings.landmarks', 'groupings.clusters', 'groupings.headingsPerSection', 'groupings.listTableGroups', 'groupings.maxGroupSize',
];
const FACT_LEAVES: LeafId[] = ['groupings.landmarks', 'groupings.headingsPerSection', 'groupings.listTableGroups'];
const ITEMS_IDS = ITEMS_LEAVES.map((l) => l.def.id);

// ---------- synthetic states ----------

const VIEW: StateLeafContext['viewport'] = { name: 'test', width: 1000, height: 600, class: 'desktop' };
const ctx: StateLeafContext = { viewport: VIEW };

let keyN = 0;
function control(box: Box, over: Partial<Control> = {}): Control {
  const name = over.name ?? `c${keyN++}`;
  return {
    key: `button|${name}|0`, role: 'button', name, tag: 'button',
    selector: { role: 'button', name, nth: 0, testId: null, css: 'x' },
    box, visibility: 'visible', disabled: false, inDialog: false,
    href: null, risk: null, riskReason: null, required: null, groupId: null, landmark: null, navLandmark: null,
    ...over,
  };
}
const b = (x: number, y: number, width = 10, height = 10): Box => ({ x, y, width, height });
const lm = (role: Landmark['role'], box: Box): Landmark => ({ role, name: null, box });

function state(over: Partial<State> = {}): State {
  return {
    id: 'bbbbbbbbbbbbbbbb', url: 'https://x.test/', route: '/', title: 'T', headings: [], dialogs: [], selectedTabs: [],
    depth: 0, entryUrl: 'https://x.test/', parent: null, via: null, textLength: 0, pageHeight: 600, controls: [],
    discoveredAt: 'x', explored: true, actionsCapped: 0, depthCapped: false, screenshot: null,
    landmarks: [], stepMarkers: null, styles: null, contrastSamples: null, audits: null,
    ...over,
  };
}

const leaf = (id: LeafId): StateLeafImpl => {
  const l = GROUPINGS_LEAVES.find((x) => x.def.id === id);
  assert.ok(l, `${id} is implemented`);
  return l;
};
const run = (id: LeafId, s: State): Partial<Record<LeafScope, number | null>> => leaf(id).measure(s, ctx);

/** A one-state graph around `s`, measured with the real STATE_LEAVES. */
function measureOne(s: State): ScoresFile['states'][string]['leaves'] {
  const g = sampleGraph();
  g.snapshot.viewport = { ...VIEW };
  g.states = [s];
  g.edges = [];
  return measureGraph(g, Buffer.from(JSON.stringify(g))).states[s.id].leaves;
}

const ok = (value: number): LeafValue => ({ value, status: 'ok', coverage: null, error: null });

// ---------- the registry: every entry pinned ----------

test('registry: the 13 Items entries unchanged and the 5 Groupings entries, every field, by hand', () => {
  const d = (id: string, family: string, unit: string, scopes: LeafScope[], curve: 'log-normal' | 'linear-clamped', since: number) =>
    ({ id, family, level: 'state', unit, scopes, curve, informational: false, since });
  const FP: LeafScope[] = ['fold', 'page'];
  const P: LeafScope[] = ['page'];
  // No entry has bounds: deepEqual fails if one gains the key. Registry 3 added the Groupings
  // entries; later families (registry 4 on) are pinned by their own tests (test/leaves-structure.test.ts).
  assert.ok(REGISTRY.registryVersion >= 3);
  assert.deepEqual({
    registryVersion: 3,
    leaves: REGISTRY.leaves.filter((l) => l.family === 'items' || l.family === 'groupings'),
  }, {
    registryVersion: 3,
    leaves: [
      d('items.controls', 'items', 'count', FP, 'log-normal', 1),
      d('items.actions', 'items', 'count', FP, 'log-normal', 2),
      d('items.inputs', 'items', 'count', FP, 'log-normal', 2),
      d('items.links', 'items', 'count', FP, 'log-normal', 2),
      d('items.navigation', 'items', 'count', FP, 'log-normal', 2),
      d('items.requiredInputs', 'items', 'count', FP, 'log-normal', 2),
      d('items.riskyActions', 'items', 'count', FP, 'log-normal', 2),
      d('items.hiddenControls', 'items', 'count', P, 'log-normal', 2),
      d('items.headings', 'items', 'count', P, 'log-normal', 2),
      d('items.textLength', 'items', 'chars', P, 'log-normal', 2),
      d('items.textDensity', 'items', 'chars per 10k css px2', P, 'log-normal', 2),
      d('items.openDialogs', 'items', 'count', FP, 'linear-clamped', 2),
      d('items.choiceCostSec', 'items', 's', FP, 'log-normal', 2),
      d('groupings.landmarks', 'groupings', 'count', FP, 'log-normal', 3),
      d('groupings.clusters', 'groupings', 'count', FP, 'log-normal', 3),
      d('groupings.headingsPerSection', 'groupings', 'ratio', P, 'log-normal', 3),
      d('groupings.listTableGroups', 'groupings', 'count', FP, 'log-normal', 3),
      d('groupings.maxGroupSize', 'groupings', 'count', FP, 'log-normal', 3),
    ],
  });
  // Each implementation carries exactly its registry entry, and STATE_LEAVES is the per-state
  // (fold/page) part of the registry, in order.
  assert.deepEqual(GROUPINGS_LEAVES.map((l) => l.def.id), GROUPINGS);
  assert.ok(GROUPINGS_LEAVES.every((l, i) => l.def === REGISTRY.leaves[ITEMS_IDS.length + i]));
  assert.deepEqual(STATE_LEAVES.map((l) => l.def), REGISTRY.leaves.filter((l) => l.level === 'state' && !isStructural(l)));
});

// ---------- AC2: clustering ----------

test('AC2: A(0,0,10,10) and B(30,0,10,10) are one cluster (gap 20), C(100,0,10,10) another; reversing gives identical results', () => {
  assert.equal(CLUSTER_GAP_PX, 24);
  const A = b(0, 0), B = b(30, 0), C = b(100, 0);
  assert.equal(boxGap(A, B), 20);
  assert.equal(boxGap(B, C), 60);
  assert.deepEqual(clusterBoxes([A, B, C]), [[A, B], [C]]);
  assert.deepEqual(clusterBoxes([C, B, A]), [[A, B], [C]]);
  const forward = state({ controls: [control(A), control(B), control(C)] });
  const reversed = state({ controls: [...forward.controls].reverse() });
  for (const s of [forward, reversed]) {
    assert.deepEqual(run('groupings.clusters', s), { page: 2, fold: 2 });
    assert.deepEqual(run('groupings.maxGroupSize', s), { page: 2, fold: 2 });
  }
});

test('AC2: the gap rule: 24 links, 25 does not; max(dx, dy), not the distance; overlap is 0; single linkage chains', () => {
  assert.equal(boxGap(b(0, 0), b(34, 0)), 24);
  assert.equal(clusterBoxes([b(0, 0), b(34, 0)]).length, 1, 'gap exactly 24 links');
  assert.equal(clusterBoxes([b(0, 0), b(35, 0)]).length, 2, 'gap 25 does not');
  assert.equal(clusterBoxes([b(0, 0), b(0, 34)]).length, 1, 'vertical gap 24 links');
  assert.equal(boxGap(b(0, 0), b(30, 40)), 30, 'diagonal: dx 20, dy 30 -> 30');
  assert.equal(clusterBoxes([b(0, 0), b(30, 40)]).length, 2);
  assert.equal(boxGap(b(0, 0), b(20, 20)), 10, 'dx 10, dy 10 -> 10 (max, not the 14.1 distance)');
  assert.equal(boxGap(b(0, 0, 50, 50), b(10, 10)), 0, 'contained');
  assert.equal(boxGap(b(0, 0, 50, 20), b(40, 10, 50, 20)), 0, 'overlapping');
  assert.equal(boxGap(b(10, 0), b(0, 0)), boxGap(b(0, 0), b(10, 0)), 'symmetric');
  // A chain of five boxes 20 px apart is one cluster although its ends are 120 px apart.
  const chain = [0, 1, 2, 3, 4].map((i) => b(i * 30, 0));
  assert.deepEqual(clusterBoxes(chain), [chain]);
});

test('AC2: clustering never depends on control order (every rotation and a shuffle of a mixed layout)', () => {
  // Three groups: a 2x3 grid of tight boxes, a vertical pair, a lone box; plus duplicates of one box.
  const boxes = [
    b(0, 0), b(14, 0), b(28, 0), b(0, 14), b(14, 14), b(28, 14),
    b(200, 0, 40, 18), b(200, 30, 40, 18),
    b(500, 500), b(500, 500),
    b(80, 300),
  ];
  const want = clusterBoxes(boxes);
  assert.equal(want.length, 4);
  assert.deepEqual(want.map((c) => c.length), [6, 2, 1, 2], 'clusters in position order of their first box');
  const states: State[] = [];
  for (let r = 0; r < boxes.length; r++) {
    const rotated = [...boxes.slice(r), ...boxes.slice(0, r)];
    assert.deepEqual(clusterBoxes(rotated), want, `rotation ${r}`);
    states.push(state({ controls: rotated.map((x) => control(x)) }));
  }
  const shuffled = [7, 2, 10, 0, 9, 4, 1, 8, 3, 6, 5].map((i) => boxes[i]);
  assert.deepEqual(clusterBoxes(shuffled), want);
  assert.deepEqual(clusterBoxes([...boxes].reverse()), want);
  states.push(state({ controls: shuffled.map((x) => control(x)) }));
  for (const s of states) {
    assert.deepEqual(run('groupings.clusters', s), { page: 4, fold: 4 });
    assert.deepEqual(run('groupings.maxGroupSize', s), { page: 6, fold: 6 });
  }
  // Pure: the input array is not reordered.
  const copy = [...shuffled];
  clusterBoxes(shuffled);
  assert.deepEqual(shuffled, copy);
});

test('AC2: no controls gives 0 clusters and maxGroupSize 0; fold clusters use fold controls only; hidden controls never bridge', () => {
  assert.deepEqual(clusterBoxes([]), []);
  assert.deepEqual(run('groupings.clusters', state()), { page: 0, fold: 0 });
  assert.deepEqual(run('groupings.maxGroupSize', state()), { page: 0, fold: 0 });
  const s = state({
    controls: [
      control(b(0, 0)), control(b(20, 0)), control(b(40, 0)),               // one cluster of 3 in the fold
      control(b(0, VIEW.height)), control(b(0, VIEW.height + 20)),          // a pair just below the fold
      control(b(200, 0)), control(b(240, 0)), control(b(220, 0), { visibility: 'hidden' }), // a hidden bridge
      control(b(0, VIEW.height - 15)),                                      // in the fold, links to the pair below
      control(b(VIEW.width, 0)),                                            // x = width: not in the fold
    ],
  });
  // Page: {3 top}, {fold-edge box + pair below = 3}, {200}, {240}, {x = width} = 5; largest 3.
  // Fold: {3 top}, {fold-edge box alone}, {200}, {240} = 4; largest 3.
  assert.deepEqual(run('groupings.clusters', s), { page: 5, fold: 4 });
  assert.deepEqual(run('groupings.maxGroupSize', s), { page: 3, fold: 3 });
  // The fold rule is geometry: a 'folded' control above the fold height counts in the fold.
  const t = state({ controls: [control(b(0, 0)), control(b(500, 10), { visibility: 'folded' })] });
  assert.deepEqual(run('groupings.clusters', t), { page: 2, fold: 2 });
  assert.doesNotMatch(readFileSync(join(REPO, 'src', 'measure', 'leaves', 'groupings.ts'), 'utf8'), /'folded'/);
});

/** The plain O(n^2) single-linkage reference (no early exit), as connected-component sizes. */
function referenceSizes(boxes: Box[]): number[] {
  const parent = boxes.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) if (boxGap(boxes[i], boxes[j]) <= CLUSTER_GAP_PX) parent[find(i)] = find(j);
  }
  const sizes = new Map<number, number>();
  boxes.forEach((_, i) => sizes.set(find(i), (sizes.get(find(i)) ?? 0) + 1));
  return [...sizes.values()].sort((x, y) => x - y);
}

/** A seeded pseudo-random generator (mulberry32), so the layouts are the same on every run. */
function rng(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('AC2: the early-exit scan gives the same clusters as the plain all-pairs reference on random layouts', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const r = rng(seed);
    const n = 5 + Math.floor(r() * 150);
    // Tall boxes and dense columns, so long boxes started far above still link (the scan must not stop early on them).
    const boxes = Array.from({ length: n }, () => b(Math.floor(r() * 600), Math.floor(r() * 3000), 1 + Math.floor(r() * 120), 1 + Math.floor(r() * (r() < 0.1 ? 400 : 40))));
    const got = clusterBoxes(boxes);
    assert.deepEqual(got.map((c) => c.length).sort((x, y) => x - y), referenceSizes(boxes), `seed ${seed}`);
    assert.equal(got.flat().length, n, `seed ${seed}: every box in exactly one cluster`);
  }
});

test('AC2: clusters and maxGroupSize share one clustering per state; timing for 2,500 boxes (logged, not asserted)', (t) => {
  // A 50 x 50 grid of 20 x 10 controls, 30 px apart horizontally (gap 10) and 40 px vertically (gap 30):
  // each row is one cluster of 50.
  const boxes: Box[] = [];
  for (let row = 0; row < 50; row++) for (let col = 0; col < 50; col++) boxes.push(b(col * 30, row * 40, 20, 10));
  const s = state({ controls: boxes.map((x) => control(x)) });
  const t0 = performance.now();
  const first = stateClusters(s, ctx);
  const t1 = performance.now();
  assert.equal(stateClusters(s, ctx), first, 'the second call reuses the first result');
  assert.deepEqual(run('groupings.clusters', s), { page: 50, fold: 15 });
  assert.deepEqual(run('groupings.maxGroupSize', s), { page: 50, fold: 34 });
  assert.equal(stateClusters(s, ctx), first, 'both leaves read the shared result');
  // A new controls array or another viewport is clustered afresh.
  const fewer = { ...s, controls: s.controls.slice(0, 50) };
  assert.deepEqual(run('groupings.clusters', fewer), { page: 1, fold: 1 });
  assert.notEqual(stateClusters(s, { viewport: { ...VIEW, height: 100 } }), first);
  assert.deepEqual(stateClusters(s, { viewport: { ...VIEW, height: 100 } }).fold.length, 3);
  const raw0 = performance.now();
  clusterBoxes(boxes);
  const raw1 = performance.now();
  t.diagnostic(`2,500 boxes: stateClusters (page + fold) ${(t1 - t0).toFixed(1)} ms; clusterBoxes (page) ${(raw1 - raw0).toFixed(1)} ms`);
});

// ---------- AC3: landmarks ----------

test('AC3: 3 landmarks, one at box.y >= viewport.height: fold 2, page 3; box.x >= width is out of the fold too', () => {
  const s = state({
    landmarks: [lm('banner', b(0, 0, 1000, 40)), lm('main', b(0, 40, 1000, 2000)), lm('contentinfo', b(0, VIEW.height, 1000, 40))],
  });
  assert.deepEqual(run('groupings.landmarks', s), { page: 3, fold: 2 });
  const edge = state({
    landmarks: [lm('main', b(0, VIEW.height - 1, 10, 10)), lm('complementary', b(VIEW.width, 0, 10, 10)), lm('navigation', b(VIEW.width - 1, 0, 10, 10))],
  });
  assert.deepEqual(run('groupings.landmarks', edge), { page: 3, fold: 2 });
  assert.deepEqual(run('groupings.landmarks', state({ landmarks: [] })), { page: 0, fold: 0 });
});

// ---------- AC4: list/table groups ----------

test("AC4: groupIds ['list:0','list:0','table:1', null] in scope give 2; hidden controls never count, below-the-fold ones at page only", () => {
  const s = state({ controls: ['list:0', 'list:0', 'table:1', null].map((groupId, i) => control(b(i * 100, 0), { groupId })) });
  assert.deepEqual(run('groupings.listTableGroups', s), { page: 2, fold: 2 });
  const t = state({
    controls: [
      ...s.controls,
      control(b(0, 0), { groupId: 'grid:0', visibility: 'hidden' }),
      control(b(0, VIEW.height), { groupId: 'list:3' }),
      control(b(0, VIEW.height), { groupId: 'list:0' }),
    ],
  });
  assert.deepEqual(run('groupings.listTableGroups', t), { page: 3, fold: 2 });
  // A page with no list or table: every groupId null is a value (0), not missing facts.
  assert.deepEqual(run('groupings.listTableGroups', state({ controls: [control(b(0, 0))] })), { page: 0, fold: 0 });
});

// ---------- AC5: headings per section ----------

test('AC5: 4 headings and 2 landmarks give page 2.0; 0 landmarks divide by 1; no fold key', () => {
  const two = [lm('banner', b(0, 0)), lm('main', b(0, 20))];
  assert.deepEqual(run('groupings.headingsPerSection', state({ headings: ['a', 'b', 'c', 'd'], landmarks: two })), { page: 2 });
  assert.deepEqual(run('groupings.headingsPerSection', state({ headings: ['a', 'b', 'c', 'd'], landmarks: [] })), { page: 4 });
  assert.deepEqual(run('groupings.headingsPerSection', state({ headings: [], landmarks: two })), { page: 0 });
  const leaves = measureOne(state({ headings: ['a', 'b', 'c', 'd'], landmarks: two }));
  assert.deepEqual(leaves['groupings.headingsPerSection'], { page: ok(2) });
  for (const id of GROUPINGS.filter((l) => l !== 'groupings.headingsPerSection')) {
    assert.deepEqual(Object.keys(leaves[id]).sort(), ['fold', 'page'], id);
  }
  assert.deepEqual(Object.keys(leaves), leavesAt('state').map((l) => l.id), 'Groupings leaves follow the Items leaves');
});

// ---------- AC6: missing structure facts ----------

test('AC6: State.landmarks null fails landmarks, headingsPerSection and listTableGroups; clusters and maxGroupSize keep values', () => {
  const s = state({
    landmarks: null, headings: ['H'],
    controls: [control(b(0, 0)), control(b(20, 0)), control(b(300, 0)), control(b(0, VIEW.height + 100))],
  });
  const leaves = measureOne(s);
  const failed: LeafValue = { value: null, status: 'failed', coverage: null, error: MISSING_FACTS };
  assert.equal(MISSING_FACTS, 'missing structure facts: re-crawl');
  assert.throws(() => requireStructureFacts(s), { message: MISSING_FACTS }, 'one shared helper for Items and Groupings');
  assert.deepEqual(requireStructureFacts(state({ landmarks: [] })), []);
  assert.deepEqual(leaves['groupings.landmarks'], { fold: failed, page: failed });
  assert.deepEqual(leaves['groupings.listTableGroups'], { fold: failed, page: failed });
  assert.deepEqual(leaves['groupings.headingsPerSection'], { page: failed });
  assert.deepEqual(leaves['groupings.clusters'], { fold: ok(2), page: ok(3) });
  assert.deepEqual(leaves['groupings.maxGroupSize'], { fold: ok(2), page: ok(2) });
  // landmarks [] with every groupId null is a page without landmarks or lists, not missing facts.
  const none = measureOne(state({ landmarks: [], headings: ['H'], controls: [control(b(0, 0))] }));
  assert.deepEqual(none['groupings.landmarks'], { fold: ok(0), page: ok(0) });
  assert.deepEqual(none['groupings.listTableGroups'], { fold: ok(0), page: ok(0) });
  assert.deepEqual(none['groupings.headingsPerSection'], { page: ok(1) });
});

// ---------- the fixture crawl ----------

let fx: Fixture;
let runDir: string;
let graph: Graph;
let scores: ScoresFile;
let hits: Fixture['hits'];

before(async () => {
  fx = await startFixture();
  const out = tmp('crawl');
  const config = buildConfig({
    target: 'fixture-groupings',
    startUrl: fx.v2Url,
    budget: { maxStates: 40, maxDepth: 6, timeLimitSec: 300, perRouteCap: 6, maxActionsPerState: 40, maxSelectOptions: 2 },
    politeness: { actionDelayMs: 250, settleTimeoutMs: 1500, navigationTimeoutMs: 10000, maxLoadAvg: 0, loadWaitSec: 1 },
    screenshots: false,
    // Only the pages the hand table covers (and the way from the hub to '/': /v2 -> /tall -> Home).
    // Scope only, not safety: the default safety config is untouched.
    excludeRoutes: ['^/(pricing|about)', '^/private/', '^/v2/(robots-links|search|legacy|admin|help)', '^/v2/campaigns/\\d'],
    // The hand-written values are for a 1280x800 desktop (the preset is 1440x900 since D9); a config entry keeps class desktop.
    viewports: { desktop: { name: 'desktop', width: 1280, height: 800 } },
    outDir: out,
  });
  fx.hits.length = 0;
  const r = await crawl({ config, viewport: 'desktop', log: () => {} });
  hits = fx.hits.slice();
  runDir = r.runDir;
  graph = r.graph;
  scores = measureRun(runDir).scores;
});
after(async () => {
  await fx?.close();
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

// ---------- AC1: the hand-written table ----------

type PF = [page: number, fold: number];
interface Row { landmarks: PF; clusters: PF; listTableGroups: PF; maxGroupSize: PF; headingsPerSection: number }
const z: PF = [0, 0];
const same = (n: number): PF => [n, n];

/**
 * Written by hand from test/fixtures/pages/v1.ts, v2-app.ts and v2-policy.ts, desktop 1280x800. The
 * fixture has no CSS, so the layout is the browser default (16 px serif, list padding 40 px, block
 * margins 16 px, h1/h2 margins about 21 px / 20 px). Clusters at CLUSTER_GAP_PX = 24:
 * - lines of one list, and a block 16 px below the previous one, link (gap <= 17 px);
 * - a heading (h1 is 37 px tall) or a table caption + header row between two controls separates them;
 * - two inputs on one line separated by a label word ("Email", "Bio": >= 31 px) do not link;
 *   a button 4 px (one space) after an input does.
 * The v2 nav: outer ul list:0 and four nested uls list:1-4, 9 links on 9 lines, linked to the
 * header link 16 px above (ul margin). Every v2 page with the nav therefore has one cluster of 10
 * (header link + 9 nav links), and its nav links hold groups list:0-4.
 */
const TABLE: { name: string; pick: (s: State) => boolean; row: Row }[] = [
  {
    // nav landmark only (the dialog and the unnamed form are not landmarks); no list or table.
    // Line 1 nav Home/Pricing/About; line 2 right below: Open menu, Show details, Delete everything,
    // Refresh data, Partner site; the form line: Email + Get started (input under Open menu); Tall page
    // under it: one cluster of 11. Footer about after a 2000 px spacer: a cluster of 1, below the fold.
    name: "home '/' (menu closed, no dialog)",
    pick: (s) => s.route === '/' && s.dialogs.length === 0 && s.controls.some((c) => c.name === 'Team' && c.visibility === 'hidden'),
    row: { landmarks: same(1), clusters: [2, 1], listTableGroups: z, maxGroupSize: same(11), headingsPerSection: 1 },
  },
  {
    // nav Home/Pricing/About on one line (one cluster of 3); Bottom link after a 20,000 px spacer.
    name: 'tall page /tall',
    pick: (s) => s.route === '/tall',
    row: { landmarks: same(1), clusters: [2, 1], listTableGroups: z, maxGroupSize: same(3), headingsPerSection: 1 },
  },
  {
    // Landmarks: banner, navigation Main, search, main, region Highlights, complementary Tips,
    // contentinfo, all in the first 800 px. The search form sits 16 px under the nav list, so its
    // searchbox + Search join the nav cluster (12); h1, Highlights and the "More places" h2 separate
    // the 4 More places links (list:6; Highlights' list:5 holds no control). Headings: h1 + 3 h2.
    name: 'hub /v2',
    pick: (s) => s.route === '/v2',
    row: { landmarks: same(7), clusters: same(2), listTableGroups: same(6), maxGroupSize: same(12), headingsPerSection: 4 / 7 },
  },
  {
    // Landmarks: banner, navigation, main. Clusters: header + nav (10); the 3 campaign links (list:5)
    // under the h1; the 3 stats-table row-header links (table:0) under the caption and header row,
    // with "New campaign" right under the table (4). The closed dialog's controls are hidden.
    // Groups: list:0-4, list:5, table:0. One h1.
    name: 'landmarks/lists/tables page /v2/campaigns (no dialog)',
    pick: (s) => s.route === '/v2/campaigns' && s.dialogs.length === 0,
    row: { landmarks: same(3), clusters: same(3), listTableGroups: same(7), maxGroupSize: same(10), headingsPerSection: 1 / 3 },
  },
  {
    // The page above plus the modal dialog centred in the viewport (x > 400, far from the page's
    // left column): Campaign name input + Create on one line (one cluster), Close on the next line at
    // the dialog's left edge, ~55 px left of the input ("Campaign name " label): its own cluster.
    // The dialog's controls are in no group, and the dialog is not a landmark.
    name: 'Create dialog (/v2/campaigns, "Create campaign" open)',
    pick: (s) => s.route === '/v2/campaigns' && s.dialogs.includes('Create campaign'),
    row: { landmarks: same(3), clusters: same(5), listTableGroups: same(7), maxGroupSize: same(10), headingsPerSection: 1 / 3 },
  },
  {
    // banner + main; h1 + h2. Header link alone (h1, step text, progress list, h2 below it); the
    // Campaign name input after its label (x ~116); Next under the label line, Exit wizard under Next
    // (x 8 to ~82, so ~34 px left of the input): {header}, {input}, {Next, Exit wizard}. The progress
    // ol (list:0) holds no control.
    name: 'wizard step 1',
    pick: (s) => s.route === '/v2/campaigns/new/step-1',
    row: { landmarks: same(2), clusters: same(3), listTableGroups: z, maxGroupSize: same(2), headingsPerSection: 1 },
  },
  {
    // {header}, {Back, Next (one space apart), Exit wizard under them}. Lists hold no control.
    name: 'wizard step 2',
    pick: (s) => s.route === '/v2/campaigns/new/step-2',
    row: { landmarks: same(2), clusters: same(2), listTableGroups: z, maxGroupSize: same(3), headingsPerSection: 1 },
  },
  {
    // {header}, {Back, Publish (one space apart), Exit wizard}.
    name: 'wizard step 3',
    pick: (s) => s.route === '/v2/campaigns/new/step-3',
    row: { landmarks: same(2), clusters: same(2), listTableGroups: z, maxGroupSize: same(3), headingsPerSection: 1 },
  },
  {
    // Landmarks: banner, navigation, main, form "Profile". The form is one line: Display name input,
    // " Email " (46 px) email input, " Bio " (31 px) textarea, one space, Save settings:
    // {header + nav}, {name}, {email}, {bio, Save settings}. Form fields are in no group. One h1.
    name: 'required-field form /v2/settings',
    pick: (s) => s.route === '/v2/settings',
    row: { landmarks: same(4), clusters: same(4), listTableGroups: same(5), maxGroupSize: same(10), headingsPerSection: 1 / 4 },
  },
  {
    // banner, navigation, main. The People table and the Tags list hold no control; Refresh list and
    // View segments share one line after them. h1 + h2 Tags.
    name: 'audience /v2/audience',
    pick: (s) => s.route === '/v2/audience',
    row: { landmarks: same(3), clusters: same(2), listTableGroups: same(5), maxGroupSize: same(10), headingsPerSection: 2 / 3 },
  },
  {
    // banner, navigation, main (a grid is not a landmark). Active and Dormant, one per grid row
    // (grid:0), stacked under the h1: one cluster of 2. Groups: list:0-4 + grid:0. One h1.
    name: 'grid page /v2/audience/segments',
    pick: (s) => s.route === '/v2/audience/segments',
    row: { landmarks: same(3), clusters: same(2), listTableGroups: same(6), maxGroupSize: same(10), headingsPerSection: 1 / 3 },
  },
  {
    // No landmark (landmarks: [], facts present), no control, one h1: 1 / max(1, 0).
    name: 'dead end /v2/dead-end',
    pick: (s) => s.route === '/v2/dead-end',
    row: { landmarks: z, clusters: z, listTableGroups: z, maxGroupSize: z, headingsPerSection: 1 },
  },
];

test('AC1: every Groupings leaf equals the hand-written table on each fixture page, fold and page', () => {
  assert.equal(graph.snapshot.status, 'complete');
  assert.equal(scores.viewportClass, 'desktop');
  assert.deepEqual([graph.snapshot.viewport.width, graph.snapshot.viewport.height], [1280, 800]);
  const dead = graph.states.find((s) => s.route === '/v2/dead-end');
  assert.deepEqual(dead?.landmarks, [], 'the dead end has structure facts and no landmark');
  const hub = graph.states.find((s) => s.route === '/v2');
  assert.deepEqual(hub?.landmarks?.map((l) => [l.role, l.name]), [
    ['banner', null], ['navigation', 'Main'], ['search', 'Site search'], ['main', null],
    ['region', 'Highlights'], ['complementary', 'Tips'], ['contentinfo', null],
  ]);
  const failures: string[] = [];
  for (const { name, pick, row } of TABLE) {
    const states = graph.states.filter(pick);
    assert.ok(states.length >= 1, `${name}: in the crawl (routes: ${[...new Set(graph.states.map((s) => s.route))].join(', ')})`);
    for (const st of states) {
      const got = Object.fromEntries(GROUPINGS.map((id) => [id, scores.states[st.id].leaves[id]]));
      const pf = ([page, fold]: PF): Partial<Record<LeafScope, LeafValue>> => ({ fold: ok(fold), page: ok(page) });
      const want = {
        'groupings.landmarks': pf(row.landmarks),
        'groupings.clusters': pf(row.clusters),
        'groupings.headingsPerSection': { page: ok(row.headingsPerSection) },
        'groupings.listTableGroups': pf(row.listTableGroups),
        'groupings.maxGroupSize': pf(row.maxGroupSize),
      };
      try {
        assert.deepEqual(got, want);
      } catch {
        failures.push(`${name} (${st.id}): got ${JSON.stringify(got)}`);
      }
    }
  }
  assert.deepEqual(failures, []);
});

test('AC1: every state has every Groupings leaf ok after the Items leaves, and scores.sqlite holds the same rows', () => {
  for (const st of graph.states) {
    const leaves = scores.states[st.id].leaves;
    assert.deepEqual(Object.keys(leaves).filter((k) => k.startsWith('items.') || k.startsWith('groupings.')), [...ITEMS_IDS, ...GROUPINGS], st.route);
    for (const id of GROUPINGS) {
      assert.deepEqual(Object.keys(leaves[id]).sort(), id === 'groupings.headingsPerSection' ? ['page'] : ['fold', 'page'], `${st.route} ${id}`);
      for (const v of Object.values(leaves[id])) assert.equal(v!.status, 'ok', `${st.route} ${id}`);
    }
  }
  const db = new DatabaseSync(join(runDir, 'scores.sqlite'), { readOnly: true });
  try {
    const rows = db.prepare("SELECT subject_id, leaf_id, scope, value, status, error FROM leaf_values WHERE leaf_id LIKE 'groupings.%'").all() as { subject_id: string; leaf_id: string; scope: LeafScope; value: number; status: string; error: string | null }[];
    assert.equal(rows.length, graph.states.length * 9, 'four fold + page leaves and one page leaf per state');
    for (const r of rows) {
      const v = scores.states[r.subject_id].leaves[r.leaf_id as LeafId][r.scope]!;
      assert.deepEqual([r.value, r.status, r.error], [v.value, v.status, v.error], `${r.subject_id} ${r.leaf_id}@${r.scope}`);
    }
  } finally {
    db.close();
  }
});

// ---------- AC6: measure exits 0 on a pre-facts state ----------

/** A copy of the fixture run directory with only its graph files. */
function runCopy(): string {
  const d = join(tmp('run'), 'run');
  cpSync(runDir, d, { recursive: true, filter: (f) => !/scores\./.test(f) });
  return d;
}

test('AC6: `ariadne measure` exits 0 on a graph with a pre-facts state; its fact leaves fail, clusters and maxGroupSize keep values', () => {
  const copy = runCopy();
  const g = JSON.parse(readFileSync(join(copy, 'graph.json'), 'utf8')) as Graph;
  const old = g.states.find((s) => s.route === '/v2/settings')!;
  old.landmarks = null;
  old.stepMarkers = null;
  old.controls = old.controls.map((c) => ({ ...c, required: null, groupId: null, landmark: null, navLandmark: null }));
  writeFileSync(join(copy, 'graph.json'), JSON.stringify(g, null, 2));
  const r = spawnSync(process.execPath, ['--import', 'tsx', join(REPO, 'src', 'cli.ts'), 'measure', copy, '--json'], {
    cwd: REPO, env: process.env, encoding: 'utf8', timeout: 60_000,
  });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).ok, true);
  const s = JSON.parse(readFileSync(join(copy, 'scores.json'), 'utf8')) as ScoresFile;
  const f: LeafValue = { value: null, status: 'failed', coverage: null, error: MISSING_FACTS };
  const leaves = s.states[old.id].leaves;
  assert.deepEqual(leaves['groupings.landmarks'], { fold: f, page: f });
  assert.deepEqual(leaves['groupings.listTableGroups'], { fold: f, page: f });
  assert.deepEqual(leaves['groupings.headingsPerSection'], { page: f });
  // The settings row of the hand table: 4 clusters, the largest 10.
  assert.deepEqual(leaves['groupings.clusters'], { fold: ok(4), page: ok(4) });
  assert.deepEqual(leaves['groupings.maxGroupSize'], { fold: ok(10), page: ok(10) });
  for (const st of g.states.filter((x) => x.id !== old.id)) assert.deepEqual(s.states[st.id].leaves, scores.states[st.id].leaves, st.route);
});

// ---------- AC7: crawl safety of the test crawl ----------

test('AC7: risky controls were never pressed (activated: false) and every mutating request was aborted', () => {
  const step3 = graph.states.find((s) => s.route === '/v2/campaigns/new/step-3')!;
  const publish = graph.edges.filter((e) => e.from === step3.id && /"Publish"$/.test(e.label));
  assert.equal(publish.length, 1, 'one blocked edge for Publish');
  assert.deepEqual([publish[0].activated, publish[0].to, publish[0].risk], [false, null, 'destructive']);
  for (const e of graph.edges.filter((x) => x.risk !== null)) assert.equal(e.activated, false, `risky edge ${e.label} was not activated`);
  assert.ok(hits.length > 0, 'the request log saw the crawl');
  assert.deepEqual(hits.filter((h) => !['GET', 'HEAD', 'OPTIONS'].includes(h.method)), [], 'no non-GET/HEAD/OPTIONS request reached the fixture');
  for (const p of ['/v2/api/publish', '/v2/api/mutate', '/v2/campaigns/create', '/v2/settings/save', '/api/mutate', '/deleted', '/signup-done']) {
    assert.ok(!hits.some((h) => h.path === p), `${p} was never requested`);
  }
  // /v2/audience's "Refresh list" is not risky, so it was pressed; its POST was aborted.
  assert.equal(graph.states.find((s) => s.route === '/v2/audience')?.controls.find((c) => c.name === 'Refresh list')?.risk, null);
  assert.ok(graph.snapshot.stats.blockedRequests >= 1, 'a mutating request was aborted');
});

// ---------- AC8: leaves-added ----------

test('AC8: an older scores.json (registry 2, Items leaves only) reads as leaves-added, the Groupings family absent, not failed', () => {
  const runs = tmp('runs');
  const home = tmp('home');
  const id = graph.snapshot.id;
  const dir = join(runs, id);
  mkdirSync(dir);
  cpSync(join(runDir, 'graph.json'), join(dir, 'graph.json'));
  const older: ScoresFile = { ...structuredClone(scores), registryVersion: 2 };
  for (const st of Object.values(older.states)) {
    st.leaves = Object.fromEntries(Object.entries(st.leaves).filter(([l]) => l.startsWith('items.')));
  }
  writeFileSync(join(dir, 'scores.json'), JSON.stringify(older, null, 2));

  const api = createReadApi({ runsRoot: runs, home, curvesRepo: CURVES_DIR });
  const loaded = api.loadScores(id, { curves: CURVES });
  assert.equal(loaded.stale, 'leaves-added');
  for (const [sid, st] of Object.entries(loaded.states)) {
    for (const subject of [st.fold, st.page]) {
      assert.equal(subject.families.find((x) => x.family === 'groupings'), undefined, sid);
      assert.ok(subject.families.some((x) => x.family === 'items'), sid);
    }
  }

  // Re-measured: current; the Groupings family is present and scored by groupings.landmarks, the one
  // Groupings leaf the test curves anchor (linear-clamped 2 -> 6); the others are uncalibrated.
  writeFileSync(join(dir, 'scores.json'), JSON.stringify(scores, null, 2));
  const fresh = api.loadScores(id, { curves: CURVES });
  assert.equal(fresh.stale, null);
  const settings = graph.states.find((s) => s.route === '/v2/settings')!;
  for (const scope of ['fold', 'page'] as const) {
    const g = fresh.states[settings.id][scope].families.find((x) => x.family === 'groupings')!;
    const ids = GROUPINGS.filter((l) => scope === 'page' || l !== 'groupings.headingsPerSection').map((l) => `${l}@state`);
    assert.deepEqual(g.leaves.map((l) => l.id), ids, scope);
    assert.equal(g.reason, null, scope);
    assert.deepEqual(g.leaves.filter((l) => l.calibration === 'calibrated').map((l) => l.id), ['groupings.landmarks@state']);
    // 4 landmarks on the linear-clamped anchor (simple 2 -> 0.1, typical 6 -> 0.5): 0.1 + 0.4 * 2 / 4 = 0.3.
    assert.ok(Math.abs(g.score! - 0.3) < 1e-9, `${scope}: ${g.score}`);
  }
});

// ---------- AC9: host rule ----------

test('AC9: every directory this test made is under TMPDIR, which is under the host root', () => {
  assert.ok(underRoot(tmpdir()), `TMPDIR ${tmpdir()} is under ${HOST_ROOT}`);
  assert.ok(made.length >= 1);
  for (const d of made) assert.ok(d.startsWith(resolve(tmpdir())), d);
  assert.ok(runDir.startsWith(resolve(tmpdir())), runDir);
});
