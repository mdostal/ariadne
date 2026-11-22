// ui-states-table: leafQuantiles (src/read/scores.ts, through createReadApi) and the display bins the
// States table maps quantiles and scores onto (ui/lib/scale.ts).
// Spec: .pHive/epics/ui-complexity-scoring/specs/ui-states-table.feature (read library scenarios).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs, { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createReadApi, familiesCounted, LEAF_REGISTRY, leavesCounted, NotFoundError } from '../src/read/index.ts';
import { REGISTRY } from '../src/measure/leaves/registry.ts';
import { familiesCounted as treeFamiliesCounted, leavesCounted as treeLeavesCounted } from '../src/measure/tree.ts';
import type { CurvesFile } from '../src/measure/curves.ts';
import { parsedCache, quantilesCache, quantilesOf } from '../src/read/scores.ts';
import type { LeafValue, ScoresFile } from '../src/measure/scores.ts';
import { quintileBin, scoreStep } from '../ui/lib/scale.ts';
import { scoreSnapshot } from '../src/measure/tree.ts';

const scoreSnapshotFor = (raw: ScoresFile, curves: CurvesFile) => scoreSnapshot(raw, curves, curves.name);

const made: string[] = [];
function tmp(prefix: string): string {
  const d = mkdtempSync(join(tmpdir(), `ariadne-quantiles-${prefix}-`));
  made.push(d);
  return d;
}
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

const hex = (n: number): string => n.toString(16).padStart(16, '0');
const ok = (value: number): LeafValue => ({ value, status: 'ok', coverage: null, error: null });
const na: LeafValue = { value: null, status: 'n/a', coverage: null, error: null };
const failed: LeafValue = { value: null, status: 'failed', coverage: null, error: 'boom' };
const SET = 'q-signed-out-set-20261121T000000Z';

type Leaves = ScoresFile['states'][string]['leaves'];
function scores(snapshotId: string, viewportClass: ScoresFile['viewportClass'], states: Leaves[], crawlSet: string | null = SET): string {
  return JSON.stringify({
    scoresVersion: 1, snapshotId, crawlSet, viewportClass, graphHash: 'x', measureConfigHash: 'x', measureConfig: {},
    measureVersion: 'measure@2', registryVersion: 3, measuredAt: '2026-11-21T00:00:00.000Z',
    states: Object.fromEntries(states.map((leaves, i) => [hex(i + 1), { route: `/s${i + 1}`, title: `S${i + 1}`, coverage: 'complete', leaves }])),
    flows: {}, app: { leaves: {}, completenessByFeature: {} },
  });
}

/** A runs root holding crawl set SET with members `desk` (desktop) and `mob` (mobile). */
function root(desk: string, mob: string): { root: string; api: ReturnType<typeof createReadApi> } {
  const base = tmp('root');
  const r = join(base, 'runs');
  for (const [id, text] of [['desk', desk], ['mob', mob]] as const) {
    mkdirSync(join(r, id), { recursive: true });
    writeFileSync(join(r, id, 'scores.json'), text);
  }
  mkdirSync(join(r, 'sets', SET), { recursive: true });
  const vp = (name: string, cls: string, width: number) => ({ name, class: cls, width, height: 900, isMobile: false, hasTouch: false, source: 'preset' });
  writeFileSync(join(r, 'sets', SET, 'set.json'), JSON.stringify({
    setVersion: 1, id: SET, target: 'q', role: 'signed-out', mode: 'bounded', configPath: 'c.json', configHash: 'x',
    createdAt: '2026-11-21T00:00:00Z', status: 'complete', breakpoints: null,
    viewports: [vp('desktop', 'desktop', 1440), vp('mobile', 'mobile', 390)],
    members: [
      { viewportName: 'desktop', snapshotId: 'desk', runDir: null, status: 'complete' },
      { viewportName: 'mobile', snapshotId: 'mob', runDir: null, status: 'complete' },
    ],
  }));
  return { root: r, api: createReadApi({ runsRoot: r, home: join(base, 'home'), curvesRepo: null }) };
}

const DESKTOP: Leaves[] = [
  { 'items.controls': { fold: ok(3), page: ok(4) }, 'items.links': { page: ok(1) } },
  { 'items.controls': { fold: ok(5), page: ok(9) }, 'items.links': { page: na } },
  { 'items.controls': { fold: ok(8), page: ok(9) }, 'items.links': { page: failed }, 'connectivity.outDegree': { whole: ok(2) } },
];
const MOBILE: Leaves[] = [
  { 'items.controls': { page: ok(1) } },
  { 'items.controls': { page: ok(50) } },
];

test('AC2: items.controls page values 4, 9 and 9 give mid-rank quantiles 1/6, 2/3 and 2/3 (hand-checked), bins Q1, Q4, Q4', () => {
  const { api } = root(scores('desk', 'desktop', DESKTOP), scores('mob', 'mobile', MOBILE));
  const q = api.leafQuantiles(SET, { viewportClass: 'desktop', scope: 'page' });
  // 4: 0 below, 1 equal -> 0.5 / 3 = 1/6.  9: 1 below, 2 equal -> (1 + 1) / 3 = 2/3.
  assert.deepEqual(q['items.controls@state'], { [`desk:${hex(1)}`]: 1 / 6, [`desk:${hex(2)}`]: 2 / 3, [`desk:${hex(3)}`]: 2 / 3 });
  assert.deepEqual([1, 2, 3].map((i) => quintileBin(q['items.controls@state'][`desk:${hex(i)}`])), [1, 4, 4]);
});

test('quantiles are per viewport class and per scope; n/a, failed and absent values are not counted; whole leaves count under both scopes', () => {
  const { api } = root(scores('desk', 'desktop', DESKTOP), scores('mob', 'mobile', MOBILE));
  const fold = api.leafQuantiles(SET, { viewportClass: 'desktop', scope: 'fold' });
  assert.deepEqual(fold['items.controls@state'], { [`desk:${hex(1)}`]: 1 / 6, [`desk:${hex(2)}`]: 0.5, [`desk:${hex(3)}`]: 5 / 6 });
  const page = api.leafQuantiles(SET, { viewportClass: 'desktop', scope: 'page' });
  // Only the ok value counts: n = 1.
  assert.deepEqual(page['items.links@state'], { [`desk:${hex(1)}`]: 0.5 });
  assert.equal(fold['items.links@state'], undefined, 'no fold value, no whole value: no quantile');
  for (const q of [fold, page]) assert.deepEqual(q['connectivity.outDegree@state'], { [`desk:${hex(3)}`]: 0.5 });
  const mobile = api.leafQuantiles(SET, { viewportClass: 'mobile', scope: 'page' });
  assert.deepEqual(mobile['items.controls@state'], { [`mob:${hex(1)}`]: 0.25, [`mob:${hex(2)}`]: 0.75 });
  assert.deepEqual(api.leafQuantiles(SET, { viewportClass: 'tablet', scope: 'page' }), {}, 'a class with no member has no quantiles');
});

test('quantilesOf pools every member of the class into one n', () => {
  const a = JSON.parse(scores('a', 'desktop', [{ 'items.controls': { page: ok(1) } }])) as ScoresFile;
  const b = JSON.parse(scores('b', 'desktop', [{ 'items.controls': { page: ok(2) } }, { 'items.controls': { page: ok(2) } }])) as ScoresFile;
  const q = quantilesOf([{ snapshotId: 'a', scores: a }, { snapshotId: 'b', scores: b }], 'page');
  assert.deepEqual(q['items.controls@state'], { [`a:${hex(1)}`]: 1 / 6, [`b:${hex(1)}`]: 2 / 3, [`b:${hex(2)}`]: 2 / 3 });
});

test('cached by content: the same frozen result, scores.json parsed once and shared with loadScores, recomputed when the bytes change', () => {
  const { root: r, api } = root(scores('desk', 'desktop', DESKTOP), scores('mob', 'mobile', MOBILE));
  const first = api.leafQuantiles(SET, { viewportClass: 'desktop', scope: 'page' });
  assert.ok(Object.isFrozen(first) && Object.isFrozen(first['items.controls@state']));
  assert.equal(api.leafQuantiles(SET, { viewportClass: 'desktop', scope: 'page' }), first, 'a cache hit returns the same object');
  // loadScores reuses the file leafQuantiles parsed: its raw is that very object.
  const parsed = parsedCache.get(createHash('sha256').update(readFileSync(join(r, 'desk', 'scores.json'))).digest('hex'));
  assert.ok(parsed, 'leafQuantiles cached the parsed scores.json by its content hash');
  assert.equal(api.loadScores('desk', { curves: 'none' }).raw, parsed);
  // A re-measure changes the bytes: the next call sees the new values.
  writeFileSync(join(r, 'desk', 'scores.json'), scores('desk', 'desktop', [{ 'items.controls': { page: ok(7) } }, { 'items.controls': { page: ok(2) } }]));
  const next = api.leafQuantiles(SET, { viewportClass: 'desktop', scope: 'page' });
  assert.notEqual(next, first);
  assert.deepEqual(next['items.controls@state'], { [`desk:${hex(1)}`]: 0.75, [`desk:${hex(2)}`]: 0.25 });
  assert.ok(quantilesCache.size <= 32);
});

test('a member whose scores.json is missing, corrupt, symlinked, of another set or another class is left out', () => {
  const base = tmp('outside');
  writeFileSync(join(base, 'scores.json'), scores('desk', 'desktop', DESKTOP));
  for (const [text, why] of [
    [null, 'missing'],
    ['{ not json', 'corrupt'],
    [scores('desk', 'desktop', DESKTOP, 'other-signed-out-set-20261121T000000Z'), 'another set'],
    [scores('desk', 'mobile', DESKTOP), 'another class'],
    ['link', 'a symlink out of the runs root'],
  ] as const) {
    const { root: r, api } = root(scores('desk', 'desktop', DESKTOP), scores('mob', 'mobile', MOBILE));
    rmSync(join(r, 'desk', 'scores.json'));
    if (text === 'link') symlinkSync(join(base, 'scores.json'), join(r, 'desk', 'scores.json'));
    else if (text !== null) writeFileSync(join(r, 'desk', 'scores.json'), text);
    assert.deepEqual(api.leafQuantiles(SET, { viewportClass: 'desktop', scope: 'page' }), {}, why);
  }
});

test('[SEC MOD-4] a malformed or unknown set id, or a bad class or scope, is not-found', () => {
  const { api } = root(scores('desk', 'desktop', DESKTOP), scores('mob', 'mobile', MOBILE));
  const notFound = (e: unknown): boolean => e instanceof NotFoundError;
  for (const id of ['../x', '/etc/passwd', 'none-signed-out-set-20990101T000000Z', `${SET}/..`]) {
    assert.throws(() => api.leafQuantiles(id, { viewportClass: 'desktop', scope: 'page' }), notFound, id);
    assert.throws(() => api.loadSetViewports(id), notFound, id);
  }
  assert.throws(() => api.leafQuantiles(SET, { viewportClass: 'wide' as 'desktop', scope: 'page' }), notFound);
  assert.throws(() => api.leafQuantiles(SET, { viewportClass: 'desktop', scope: 'whole' as 'page' }), notFound);
  assert.deepEqual(api.loadSetViewports(SET).viewports.map((v) => [v.name, v.class, v.snapshotId]), [['desktop', 'desktop', 'desk'], ['mobile', 'mobile', 'mob']]);
});

test('display bins: quintiles of a quantile (Q1..Q5) and steps of a 0-1 score (1..5)', () => {
  assert.deepEqual([0, 0.19, 0.2, 0.39, 0.4, 0.6, 0.79, 0.8, 0.99, 1].map(quintileBin), [1, 1, 2, 2, 3, 4, 4, 5, 5, 5]);
  assert.deepEqual([0, 0.1, 0.2, 0.5, 0.6, 0.8, 1].map(scoreStep), [1, 1, 2, 3, 4, 5, 5]);
});

test('a file-system error reading a member scores.json is thrown, not read as "no member" (the page says so)', () => {
  const { root: r, api } = root(scores('desk', 'desktop', DESKTOP), scores('mob', 'mobile', MOBILE));
  quantilesCache.clear();
  const real = fs.readFileSync;
  const target = join(r, 'desk', 'scores.json');
  (fs as { readFileSync: unknown }).readFileSync = ((file: unknown, ...rest: unknown[]) => {
    if (typeof file === 'number' && fs.readlinkSync(`/proc/self/fd/${file}`) === target) {
      throw Object.assign(new Error('EIO: i/o error, read'), { code: 'EIO' });
    }
    return (real as (...a: unknown[]) => unknown)(file, ...rest);
  }) as typeof fs.readFileSync;
  syncBuiltinESMExports();
  try {
    assert.throws(() => api.leafQuantiles(SET, { viewportClass: 'desktop', scope: 'page' }), (e: unknown) => (e as { code?: string }).code === 'EIO');
  } finally {
    fs.readFileSync = real;
    syncBuiltinESMExports();
  }
  assert.ok(api.leafQuantiles(SET, { viewportClass: 'desktop', scope: 'page' })['items.controls@state']);
});

test('LEAF_REGISTRY is a frozen copy of the leaf registry, not the registry itself', () => {
  assert.notEqual(LEAF_REGISTRY, REGISTRY);
  assert.notEqual(LEAF_REGISTRY.leaves, REGISTRY.leaves);
  assert.deepEqual(LEAF_REGISTRY, REGISTRY);
  assert.ok(Object.isFrozen(LEAF_REGISTRY) && Object.isFrozen(LEAF_REGISTRY.leaves));
  for (const l of LEAF_REGISTRY.leaves) assert.ok(Object.isFrozen(l) && Object.isFrozen(l.scopes), l.id);
  assert.throws(() => { (LEAF_REGISTRY.leaves as unknown[]).push({}); }, TypeError);
  assert.equal(Object.isFrozen(REGISTRY), false, 'the registry Measure reads is left as it is');
});

test('leavesCounted / familiesCounted: the front door re-exports the tree\'s own "k of n" rules', () => {
  assert.equal(leavesCounted, treeLeavesCounted);
  assert.equal(familiesCounted, treeFamiliesCounted);
  // Two calibrated leaves, one uncalibrated, one n/a, one failed calibrated: k = 2 averaged, n = 4 applicable.
  const curves = { name: 'scoring-curves@0-test', anchors: Object.fromEntries(['items.controls', 'items.actions', 'items.links'].map((id) => [
    `${id}@state|desktop|page`, { curve: 'log-normal', simple: 2, typical: 10 },
  ])) } as unknown as CurvesFile;
  const { api } = root(scores('desk', 'desktop', [{
    'items.controls': { page: ok(4) }, 'items.actions': { page: ok(6) }, 'items.inputs': { page: ok(1) },
    'items.navigation': { page: na }, 'items.links': { page: failed },
  }]), scores('mob', 'mobile', MOBILE));
  const raw = api.loadScores('desk', { curves: 'none' }).raw;
  const fam = scoreSnapshotFor(raw, curves).states[hex(1)].page.families.find((f) => f.family === 'items')!;
  assert.deepEqual(leavesCounted(fam), { k: 2, n: 4 });
  assert.deepEqual(fam.excludedLeaves, ['items.inputs@state']);
});
