// The read-time metric tree (C3, src/measure/tree.ts) and loadScores (C11, src/read/scores.ts):
// the D2 roll-up, scope joining, no curves, a curves switch with no re-measure, staleness and the
// scored cache. Specs: .pHive/epics/ui-complexity-scoring/specs/metric-tree-rollup.feature.
// Hostile-input rows for loadScores/loadCurves are in test/read.test.ts (READ_INPUT_CASES).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { complexityScore, type Anchor, type CurvesFile } from '../src/measure/curves.ts';
import { contentHashOf, curvesStoreAt } from '../src/measure/curves-store.ts';
import { REGISTRY } from '../src/measure/leaves/registry.ts';
import {
  graphHash, MEASURE_VERSION, measureConfigHash, resolvedMeasureConfig, type LeafRegistry, type LeafScope, type LeafValue,
  type QualifiedLeafId, type ScoresFile,
} from '../src/measure/scores.ts';
import {
  FAMILY_ORDER, familiesCounted, scoreSnapshot, scoreSubject, type ScoredInput, type ScoredSnapshot, type ScoredSubject,
} from '../src/measure/tree.ts';
import { LruCache, SCORED_CACHE_MAX, scoredCache, UnsupportedScoresError } from '../src/read/scores.ts';
import { createReadApi, NotFoundError, type AvailableReadApi } from '../src/read/index.ts';
import { writeGraphJson } from '../src/store.ts';
import { uiServerEnv } from '../src/cli/ui-env.ts';
import { sampleGraph } from './helpers.ts';
import { bareSpecifiers, buildTimePaths, buildTimePathUses, importsOf, walkImports } from './import-walk.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = (...parts: string[]): string => join(REPO, 'src', ...parts);
const FIXTURE_NAME = 'scoring-curves@0-test';
const FIXTURE_PATH = join(REPO, 'test', 'fixtures', 'curves', `${FIXTURE_NAME}.json`);
const fixture = (): CurvesFile => JSON.parse(readFileSync(FIXTURE_PATH, 'utf8')) as CurvesFile;

const made: string[] = [];
function tmp(prefix: string): string {
  const d = mkdtempSync(join(tmpdir(), `ariadne-tree-${prefix}-`));
  made.push(d);
  return d;
}
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

const close = (actual: number | null, expected: number, msg = ''): void => {
  assert.ok(actual !== null && Math.abs(actual - expected) < 1e-12, `${msg} expected ${actual} to be ${expected}`);
};
const isNotFound = (e: unknown): boolean => e instanceof NotFoundError && e.code === 'not-found';

// ---------- synthetic leaves, curves and registry ----------

const ok = (value: number): LeafValue => ({ value, status: 'ok', coverage: null, error: null });
const na = (): LeafValue => ({ value: null, status: 'n/a', coverage: null, error: null });
const failed = (): LeafValue => ({ value: null, status: 'failed', coverage: null, error: 'boom' });

/**
 * A linear-clamped anchor through (0, 0.1) and (4, 0.5): raw x scores 0.1 + 0.1x, so raw 1 -> 0.2,
 * 2 -> 0.3, 4 -> 0.5, 5 -> 0.6.
 */
const LIN: Anchor = {
  curve: 'linear-clamped', simple: 0, typical: 4, sources: { simple: ['t'], typical: ['t'] }, n: { simple: 1, typical: 1 },
  statistic: { simple: 'median', typical: 'median' }, flags: [],
};

/** A curves file (unvalidated: scoreSubject takes any CurvesFile) anchoring `keys` with LIN. */
function curvesWith(keys: string[], name = 'scoring-curves@1-unit'): CurvesFile {
  const f = {
    name, version: 1, basedOn: null, treeVersion: 'basic-average@1', createdAt: '2026-11-21T00:00:00Z', createdBy: 'test',
    derivation: null, anchors: Object.fromEntries(keys.map((k) => [k, LIN])), contentHash: '',
  } as CurvesFile;
  f.contentHash = contentHashOf(f);
  return f;
}

/** A registry with levels.discoveryDepth informational (the real one registers it too since registry 4). */
const TEST_REGISTRY: LeafRegistry = {
  registryVersion: 99,
  leaves: [
    ...REGISTRY.leaves,
    { id: 'levels.discoveryDepth', family: 'levels', level: 'state', unit: 'count', scopes: ['whole'], curve: 'log-normal', informational: true, since: 2 },
  ],
};

/** A state fold subject at desktop from [qualified id, value, scope?] rows. */
function input(rows: [string, LeafValue, LeafScope?][], scope: LeafScope = 'fold'): ScoredInput {
  return {
    level: 'state', subjectId: '0000000000000001', viewportClass: 'desktop', scope,
    leaves: rows.map(([id, value, s]) => ({ id: id as QualifiedLeafId, scope: s ?? scope, value })),
  };
}
const key = (id: string, scope: LeafScope = 'fold', vc = 'desktop'): string => `${id}|${vc}|${scope}`;
const family = (s: ScoredSubject, f: string) => {
  const found = s.families.find((x) => x.family === f);
  assert.ok(found, `family ${f} is present`);
  return found;
};

// ---------- AC1: unweighted mean, n/a weight 0 ----------

test('AC1: two calibrated leaves at 0.2 and 0.6 and an n/a leaf give 0.4, basic-average, reason null', () => {
  const curves = curvesWith([key('items.a@state'), key('items.b@state'), key('items.c@state')]);
  const s = scoreSubject(input([['items.a@state', ok(1)], ['items.b@state', ok(5)], ['items.c@state', na()]]), curves);
  const items = family(s, 'items');
  close(items.leaves[0].score, 0.2);
  close(items.leaves[1].score, 0.6);
  close(items.score, 0.4);
  assert.equal(items.label, 'basic-average');
  assert.equal(items.reason, null);
  assert.deepEqual(items.leaves[2], {
    id: 'items.c@state', scope: 'fold', raw: na(), score: null, calibration: 'n/a', anchor: LIN,
  });
  assert.deepEqual(items.excludedLeaves, []);
  assert.deepEqual(items.leaves.map((l) => l.calibration), ['calibrated', 'calibrated', 'n/a']);
});

// ---------- AC2: a missing anchor excludes, never nulls ----------

test('AC2: an ok leaf with no anchor is uncalibrated, listed in excludedLeaves, and the family is the mean of the rest', () => {
  const curves = curvesWith([key('items.a@state'), key('items.b@state')]);
  const s = scoreSubject(input([['items.a@state', ok(1)], ['items.b@state', ok(5)], ['items.c@state', ok(40)]]), curves);
  const items = family(s, 'items');
  const c = items.leaves.find((l) => l.id === 'items.c@state')!;
  assert.deepEqual([c.calibration, c.score, c.anchor], ['uncalibrated', null, null]);
  assert.deepEqual(c.raw, ok(40), 'the raw value is still shown');
  assert.deepEqual(items.excludedLeaves, ['items.c@state']);
  close(items.score, 0.4, 'not null');
  assert.equal(items.reason, null);
  assert.deepEqual(s.included, ['items']);
});

test('AC2: an anchor for another viewport class or scope does not calibrate a leaf', () => {
  const curves = curvesWith([key('items.a@state', 'page'), key('items.a@state', 'fold', 'mobile'), key('items.b@state')]);
  const s = scoreSubject(input([['items.a@state', ok(1)], ['items.b@state', ok(5)]]), curves);
  assert.deepEqual(family(s, 'items').excludedLeaves, ['items.a@state']);
  close(family(s, 'items').score, 0.6);
});

// ---------- AC3: failed, uncalibrated, no applicable leaves ----------

test('AC3: a failed leaf nulls its family with failed-leaf, anchored or not', () => {
  const curves = curvesWith([key('items.a@state'), key('items.f@state')]);
  for (const failedId of ['items.f@state', 'items.unanchored@state']) {
    const s = scoreSubject(input([['items.a@state', ok(1)], [failedId, failed()]]), curves);
    const items = family(s, 'items');
    assert.deepEqual([items.score, items.reason], [null, 'failed-leaf'], failedId);
    assert.equal(items.leaves[1].score, null);
    assert.equal(items.leaves[1].calibration, failedId === 'items.f@state' ? 'calibrated' : 'uncalibrated');
    assert.equal(s.complexity, null);
    assert.deepEqual(s.excluded, [{ family: 'items', reason: 'failed-leaf' }]);
  }
});

test('AC3: failed-leaf takes precedence over uncalibrated and no-applicable-leaves', () => {
  const s = scoreSubject(input([['items.x@state', na()], ['items.y@state', ok(3)], ['items.z@state', failed()]]), null);
  assert.equal(family(s, 'items').reason, 'failed-leaf');
  const onlyNa = scoreSubject(input([['items.x@state', na()], ['items.z@state', failed()]]), null);
  assert.equal(family(onlyNa, 'items').reason, 'failed-leaf');
});

test('AC3: applicable leaves all unanchored give uncalibrated; only n/a leaves give no-applicable-leaves', () => {
  const curves = curvesWith([key('items.other@state')]);
  const unc = family(scoreSubject(input([['items.a@state', ok(1)], ['items.b@state', ok(2)], ['items.c@state', na()]]), curves), 'items');
  assert.deepEqual([unc.score, unc.reason], [null, 'uncalibrated']);
  assert.deepEqual(unc.excludedLeaves, ['items.a@state', 'items.b@state']);
  const none = family(scoreSubject(input([['items.a@state', na()], ['items.b@state', na()]]), curves), 'items');
  assert.deepEqual([none.score, none.reason, none.excludedLeaves], [null, 'no-applicable-leaves', []]);
});

// ---------- AC4: informational leaves ----------

test('AC4: an informational leaf is listed with its raw value and never enters a mean', () => {
  const curves = curvesWith([key('levels.discoveryDepth@state', 'whole'), key('levels.k@state')]);
  const rows: [string, LeafValue, LeafScope?][] = [['levels.discoveryDepth@state', ok(4), 'whole'], ['levels.k@state', ok(2)]];
  const s = scoreSubject(input(rows), curves, TEST_REGISTRY);
  const levels = family(s, 'levels');
  const depth = levels.leaves.find((l) => l.id === 'levels.discoveryDepth@state')!;
  assert.deepEqual(depth.raw, ok(4));
  close(levels.score, 0.3, 'only levels.k (0.3) is averaged, not the depth leaf (0.5)');
  close(s.complexity, 0.3);
  // Uncalibrated informational leaves are not "excluded": they were never in the mean.
  const noAnchor = family(scoreSubject(input(rows), curvesWith([key('levels.k@state')]), TEST_REGISTRY), 'levels');
  assert.deepEqual(noAnchor.excludedLeaves, []);
  close(noAnchor.score, 0.3);
  // A failed informational leaf does not null its family.
  const failedDepth = family(scoreSubject(input([['levels.discoveryDepth@state', failed(), 'whole'], ['levels.k@state', ok(2)]]), curves, TEST_REGISTRY), 'levels');
  assert.deepEqual([failedDepth.reason], [null]);
  close(failedDepth.score, 0.3);
  // A family with only informational leaves has no applicable leaf.
  const only = family(scoreSubject(input([['levels.discoveryDepth@state', ok(4), 'whole']]), curves, TEST_REGISTRY), 'levels');
  assert.deepEqual([only.score, only.reason, only.leaves.length], [null, 'no-applicable-leaves', 1]);
  // The default registry registers it informational since leaves-levels-connectivity (registry 4).
  close(family(scoreSubject(input(rows), curves), 'levels').score, 0.3);
  // Without the informational flag it is averaged.
  const notInformational: LeafRegistry = {
    registryVersion: 99,
    leaves: REGISTRY.leaves.map((l) => (l.id === 'levels.discoveryDepth' ? { ...l, informational: false } : l)),
  };
  close(family(scoreSubject(input(rows), curves, notInformational), 'levels').score, 0.4);
});

// ---------- AC5: complexity, k of n ----------

test('AC5: items 0.3 and groupings 0.5 scored, levels null: complexity 0.4, 2 of 3 families', () => {
  const curves = curvesWith([key('items.a@state'), key('groupings.g@state'), key('levels.k@state')]);
  const s = scoreSubject(input([
    ['levels.k@state', failed()], ['groupings.g@state', ok(4)], ['items.a@state', ok(2)],
  ]), curves);
  close(family(s, 'items').score, 0.3);
  close(family(s, 'groupings').score, 0.5);
  close(s.complexity, 0.4);
  assert.equal(s.label, 'basic-average');
  assert.deepEqual(s.included, ['items', 'groupings']);
  assert.deepEqual(s.excluded, [{ family: 'levels', reason: 'failed-leaf' }]);
  assert.deepEqual(familiesCounted(s), { k: 2, n: 3 });
  assert.deepEqual(s.families.map((f) => f.family), ['items', 'groupings', 'levels'], 'families in FAMILY_ORDER');
  assert.equal(s.curves, 'scoring-curves@1-unit');
  assert.equal(s.treeVersion, 'basic-average@1');
});

test('AC5: no scoring family gives complexity null and 0 of n; no leaf at all gives 0 of 0', () => {
  const s = scoreSubject(input([['items.a@state', ok(1)], ['groupings.g@state', na()]]), null);
  assert.equal(s.complexity, null);
  assert.deepEqual(s.included, []);
  assert.deepEqual(s.excluded, [{ family: 'items', reason: 'uncalibrated' }, { family: 'groupings', reason: 'no-applicable-leaves' }]);
  assert.deepEqual(familiesCounted(s), { k: 0, n: 2 });
  const empty = scoreSubject(input([]), null);
  assert.deepEqual([empty.complexity, empty.families, familiesCounted(empty)], [null, [], { k: 0, n: 0 }]);
  assert.deepEqual(FAMILY_ORDER, ['items', 'groupings', 'levels', 'connectivity', 'path', 'accessibility', 'consistency', 'visual']);
});

// ---------- fixture snapshots ----------

const SNAP = 'snap-tree';
const sA = '00000000000000a1';
const sB = '00000000000000b2';

/** A raw ScoresFile matching graph bytes `gBytes`; `edit` changes it after. */
function scoresFile(gBytes: Uint8Array, viewportClass: ScoresFile['viewportClass'] = 'desktop'): ScoresFile {
  const rmc = resolvedMeasureConfig('fixture');
  return {
    scoresVersion: 1, snapshotId: SNAP, crawlSet: null, viewportClass,
    graphHash: graphHash(gBytes), measureConfigHash: measureConfigHash(rmc), measureConfig: rmc,
    measureVersion: MEASURE_VERSION, registryVersion: REGISTRY.registryVersion, measuredAt: '2026-11-21T00:00:00.000Z',
    states: {
      [sA]: {
        route: '/a', title: 'A', coverage: 'complete',
        leaves: {
          'items.controls': { fold: ok(12), page: ok(40) },
          'items.inputs': { fold: ok(3), page: ok(5) },
          'items.actions': { fold: na(), page: ok(6) },
          'connectivity.outDegree': { whole: ok(7) },
        },
      },
      [sB]: {
        route: '/b', title: 'B', coverage: 'partial',
        leaves: { 'items.controls': { fold: failed(), page: ok(2) } },
      },
    },
    flows: {
      'f-1': {
        id: 'f-1', name: 'Flow', kind: 'config', status: 'resolved', path: null, fewestHops: 2,
        leaves: { 'path.steps': ok(2) }, timings: {},
      },
    },
    app: { leaves: { 'connectivity.compactness': ok(1) }, completenessByFeature: {} },
  };
}

interface Fixture { base: string; runs: string; home: string; dir: string; api: AvailableReadApi }

/** <base>/runs/<SNAP>/{graph.json, scores.json}, <base>/home/curves/<fixture> (unless noCurves); no repo curves. */
function snapshot(edit: (s: ScoresFile) => void = () => {}, opts: { noCurves?: boolean } = {}): Fixture {
  const base = tmp('snap');
  const runs = join(base, 'runs');
  const home = join(base, 'home');
  const dir = join(runs, SNAP);
  mkdirSync(dir, { recursive: true });
  // The snapshot's target is the one its scores.json was measured for: staleness reads it from graph.json.
  const g = sampleGraph();
  g.snapshot.target = 'fixture';
  writeGraphJson(g, join(dir, 'graph.json'));
  const s = scoresFile(readFileSync(join(dir, 'graph.json')));
  edit(s);
  writeFileSync(join(dir, 'scores.json'), JSON.stringify(s, null, 2));
  if (!opts.noCurves) {
    mkdirSync(join(home, 'curves'), { recursive: true });
    copyFileSync(FIXTURE_PATH, join(home, 'curves', `${FIXTURE_NAME}.json`));
  }
  return { base, runs, home, dir, api: createReadApi({ runsRoot: runs, home, curvesRepo: null }) };
}
const setCurrentIn = (home: string, name: string): void => {
  curvesStoreAt({ home: join(home, 'curves'), repo: null }).setCurrent(name, 'test');
};

/** Every subject of a scored snapshot. */
function subjects(s: ScoredSnapshot): ScoredSubject[] {
  return [...Object.values(s.states).flatMap((x) => [x.fold, x.page]), ...Object.values(s.flows), s.app];
}

// ---------- AC6: scope joining ----------

test('AC6: fold holds fold + whole leaves, page holds page + whole leaves, and whole anchors use scope whole', () => {
  const gBytes = Buffer.from('g');
  for (const vc of ['desktop', 'mobile'] as const) {
    const raw = scoresFile(gBytes, vc);
    const scored = scoreSnapshot(raw, fixture(), FIXTURE_NAME);
    const st = scored.states[sA];
    const ids = (sub: ScoredSubject): string[] => sub.families.flatMap((f) => f.leaves.map((l) => `${l.id}:${l.scope}`)).sort();
    assert.deepEqual(ids(st.fold), ['connectivity.outDegree@state:whole', 'items.actions@state:fold', 'items.controls@state:fold', 'items.inputs@state:fold']);
    assert.deepEqual(ids(st.page), ['connectivity.outDegree@state:whole', 'items.actions@state:page', 'items.controls@state:page', 'items.inputs@state:page']);
    const wholeAnchor = fixture().anchors[`connectivity.outDegree@state|${vc}|whole`]!;
    for (const sub of [st.fold, st.page]) {
      const leaf = family(sub, 'connectivity').leaves[0];
      assert.deepEqual(leaf.anchor, wholeAnchor, `${vc}: the whole leaf is looked up at connectivity.outDegree@state|${vc}|whole`);
      assert.equal(leaf.score, complexityScore(wholeAnchor, 7));
    }
    assert.equal(family(st.fold, 'items').leaves.find((l) => l.id === 'items.controls@state')!.score,
      complexityScore(fixture().anchors[`items.controls@state|${vc}|fold`]!, 12));
    assert.equal(family(st.page, 'items').leaves.find((l) => l.id === 'items.controls@state')!.score,
      complexityScore(fixture().anchors[`items.controls@state|${vc}|page`]!, 40));
    assert.deepEqual([st.route, st.title, st.coverage], ['/a', 'A', 'complete']);
    assert.equal(scored.viewportClass, vc);
  }
});

test('AC6: flow subjects are level flow and app subjects level app, both at scope whole', () => {
  const raw = scoresFile(Buffer.from('g'));
  const curves = curvesWith([key('path.steps@flow', 'whole'), key('connectivity.compactness@app', 'whole')]);
  const scored = scoreSnapshot(raw, curves, 'scoring-curves@1-unit');
  const flowLeaf = family(scored.flows['f-1'], 'path').leaves[0];
  assert.deepEqual([flowLeaf.id, flowLeaf.scope, flowLeaf.anchor], ['path.steps@flow', 'whole', LIN]);
  close(scored.flows['f-1'].complexity, 0.3);
  const appLeaf = family(scored.app, 'connectivity').leaves[0];
  assert.deepEqual([appLeaf.id, appLeaf.scope, appLeaf.anchor], ['connectivity.compactness@app', 'whole', LIN]);
  close(scored.app.complexity, 0.2);
  // A state leaf and a flow leaf with the same LeafId do not share anchors.
  const stateOnly = scoreSnapshot(raw, curvesWith([key('path.steps@state', 'whole')]), 'x');
  assert.equal(family(stateOnly.flows['f-1'], 'path').leaves[0].calibration, 'uncalibrated');
});

test('purity: scoreSnapshot is deterministic and does not change its input', () => {
  const raw = scoresFile(Buffer.from('g'));
  const before = structuredClone(raw);
  const a = scoreSnapshot(raw, fixture(), FIXTURE_NAME);
  const b = scoreSnapshot(raw, fixture(), FIXTURE_NAME);
  assert.deepEqual(a, b);
  assert.deepEqual(raw, before);
  assert.equal(a.raw, raw);
  assert.deepEqual([a.snapshotId, a.curves, a.selection, a.treeVersion], [SNAP, FIXTURE_NAME, FIXTURE_NAME, 'basic-average@1']);
});

test('purity: tree.ts has no fs, clock or randomness, and its runtime imports are maths and data only', () => {
  const text = readFileSync(src('measure', 'tree.ts'), 'utf8');
  const code = text.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const banned of [/\bDate\b/, /Math\.random/, /\bprocess\b/, /\bperformance\b/, /\brequire\(/, /\bimport\(/]) {
    assert.doesNotMatch(code, banned, `tree.ts uses ${banned}`);
  }
  const runtimeImports = (file: string): string[] => {
    const t = readFileSync(file, 'utf8');
    return [...t.matchAll(/^import\s+(?!type\s)[^;]*?from\s+'([^']+)'/gms)].map((m) => m[1]);
  };
  assert.deepEqual(runtimeImports(src('measure', 'tree.ts')).sort(), ['./curves.ts', './leaves/registry.ts']);
  for (const dep of [src('measure', 'curves.ts'), src('measure', 'leaves', 'registry.ts')]) {
    assert.deepEqual(runtimeImports(dep), [], `${dep} has type-only imports`);
  }
});

// ---------- AC7: no curves ----------

function assertUncalibrated(s: ScoredSnapshot, label: string): void {
  assert.equal(s.curves, null, label);
  for (const sub of subjects(s)) {
    assert.equal(sub.complexity, null, label);
    assert.equal(sub.curves, null, label);
    assert.deepEqual(sub.included, [], label);
    for (const f of sub.families) {
      assert.equal(f.score, null, label);
      for (const l of f.leaves) {
        assert.ok(['uncalibrated', 'n/a'].includes(l.calibration), `${label}: ${l.id} is ${l.calibration}`);
        assert.deepEqual([l.score, l.anchor], [null, null], label);
      }
    }
  }
}

test("AC7: 'none', or 'current' with no current.json or a null pointer: every leaf uncalibrated, every family null, raw unchanged", () => {
  const f = snapshot();
  const parsed = JSON.parse(readFileSync(join(f.dir, 'scores.json'), 'utf8'));
  const absent = f.api.loadScores(SNAP, { curves: 'current' });
  assertUncalibrated(absent, 'current, no current.json');
  assert.equal(absent.selection, 'current');
  assert.deepEqual(absent.raw, parsed);
  assertUncalibrated(f.api.loadScores(SNAP), 'default selection, no current.json');
  assertUncalibrated(f.api.loadScores(SNAP, { curves: 'none' }), 'none');
  writeFileSync(join(f.home, 'curves', 'current.json'), JSON.stringify({ current: null, history: [] }));
  assertUncalibrated(f.api.loadScores(SNAP, { curves: 'current' }), 'current, null pointer');
  // Even with the test curves current, 'none' is no curves.
  setCurrentIn(f.home, FIXTURE_NAME);
  const none = f.api.loadScores(SNAP, { curves: 'none' });
  assertUncalibrated(none, 'none with a current pointer');
  assert.equal(none.selection, 'none');
  assert.deepEqual(none.raw, parsed);
  // No curves directory at all is the same as no pointer.
  assertUncalibrated(snapshot(undefined, { noCurves: true }).api.loadScores(SNAP), 'no ARIADNE_HOME/curves');
});

test("AC7: the default selection is 'current', so the moment a version is current every view is calibrated", () => {
  const f = snapshot();
  setCurrentIn(f.home, FIXTURE_NAME);
  const s = f.api.loadScores(SNAP);
  assert.deepEqual([s.curves, s.selection], [FIXTURE_NAME, 'current']);
  assert.notEqual(s.states[sA].fold.complexity, null);
});

// ---------- AC8: curves switch without re-measure ----------

test('AC8: none then scoring-curves@0-test re-grades items.controls with scores.json untouched; items.inputs stays excluded', () => {
  const f = snapshot();
  const file = join(f.dir, 'scores.json');
  const bytesBefore = readFileSync(file);
  const mtimeBefore = statSync(file).mtimeMs;

  const none = f.api.loadScores(SNAP, { curves: 'none' });
  const controlsIn = (s: ScoredSnapshot, scope: 'fold' | 'page') =>
    family(s.states[sA][scope], 'items').leaves.find((l) => l.id === 'items.controls@state')!;
  assert.equal(controlsIn(none, 'fold').score, null);

  const test0 = f.api.loadScores(SNAP, { curves: FIXTURE_NAME });
  const anchor = fixture().anchors['items.controls@state|desktop|fold']!;
  assert.equal(controlsIn(test0, 'fold').score, complexityScore(anchor, 12));
  assert.equal(controlsIn(test0, 'fold').calibration, 'calibrated');
  assert.deepEqual(controlsIn(test0, 'fold').anchor, anchor);
  assert.deepEqual([test0.curves, test0.selection], [FIXTURE_NAME, FIXTURE_NAME]);

  for (const scope of ['fold', 'page'] as const) {
    const items = family(test0.states[sA][scope], 'items');
    const inputs = items.leaves.find((l) => l.id === 'items.inputs@state')!;
    assert.deepEqual([inputs.calibration, inputs.score], ['uncalibrated', null], scope);
    assert.ok(items.excludedLeaves.includes('items.inputs@state'), scope);
    assert.notEqual(items.score, null, `${scope}: items.inputs does not null the family`);
  }
  // fold: items.controls (12) only (items.actions is n/a); page: items.controls (40) and items.actions (6).
  const fx = fixture().anchors;
  close(family(test0.states[sA].fold, 'items').score, complexityScore(fx['items.controls@state|desktop|fold']!, 12));
  close(family(test0.states[sA].page, 'items').score,
    (complexityScore(fx['items.controls@state|desktop|page']!, 40) + complexityScore(fx['items.actions@state|desktop|page']!, 6)) / 2);
  // State B: a failed fold leaf nulls its fold items family; the page one scores.
  assert.equal(family(test0.states[sB].fold, 'items').reason, 'failed-leaf');
  assert.notEqual(family(test0.states[sB].page, 'items').score, null);

  assert.deepEqual(readFileSync(file), bytesBefore, 'scores.json bytes unchanged');
  assert.equal(statSync(file).mtimeMs, mtimeBefore, 'scores.json mtime unchanged');
  assert.deepEqual(test0.raw, none.raw);
});

// ---------- AC9: errors and staleness ----------

test('AC9: an unknown curves name is not-found and names the selection', () => {
  const f = snapshot();
  for (const sel of ['scoring-curves@7', 'scoring-curves@7-nope', 'nonsense', '../x']) {
    assert.throws(() => f.api.loadScores(SNAP, { curves: sel }), (e: unknown) => isNotFound(e) && (e as Error).message.includes(sel), sel);
  }
  assert.throws(() => f.api.loadScores(SNAP, { curves: 7 as unknown as string }), isNotFound);
  assert.throws(() => f.api.loadCurves('scoring-curves@7'), (e: unknown) => isNotFound(e) && /scoring-curves@7/.test((e as Error).message));
  // A current pointer naming a missing file is not-found too.
  writeFileSync(join(f.home, 'curves', 'current.json'), JSON.stringify({ current: 'scoring-curves@8', history: [] }));
  assert.throws(() => f.api.loadScores(SNAP), (e: unknown) => isNotFound(e) && /scoring-curves@8/.test((e as Error).message));
});

test('AC9: stale graph-changed when graph.json changed (also on a cache hit), leaves-added for an older registryVersion', () => {
  const f = snapshot();
  const fresh = f.api.loadScores(SNAP, { curves: FIXTURE_NAME });
  assert.equal(fresh.stale, null);
  appendFileSync(join(f.dir, 'graph.json'), '\n');
  const changed = f.api.loadScores(SNAP, { curves: FIXTURE_NAME });
  assert.equal(changed.stale, 'graph-changed');
  assert.equal(changed.states, fresh.states, 'the scored result came from the cache; staleness did not');
  rmSync(join(f.dir, 'graph.json'));
  assert.equal(f.api.loadScores(SNAP, { curves: 'none' }).stale, 'graph-changed', 'no graph.json reads as graph-changed');

  const older = snapshot((s) => { s.registryVersion = REGISTRY.registryVersion - 1; });
  assert.equal(older.api.loadScores(SNAP).stale, 'leaves-added');
  const config = snapshot((s) => { s.measureConfigHash = 'x'; });
  assert.equal(config.api.loadScores(SNAP).stale, 'measure-config-changed');
  const version = snapshot((s) => { s.measureVersion = 'measure@0'; });
  assert.equal(version.api.loadScores(SNAP).stale, 'measure-version-changed');
});

test('loadScores: a snapshot with no scores.json is not-found; another scoresVersion is UnsupportedScoresError', () => {
  const f = snapshot();
  rmSync(join(f.dir, 'scores.json'));
  assert.throws(() => f.api.loadScores(SNAP), isNotFound);
  assert.throws(() => f.api.loadScores('snap-missing'), isNotFound);
  const v2 = snapshot((s) => { (s as { scoresVersion: number }).scoresVersion = 2; });
  assert.throws(() => v2.api.loadScores(SNAP), UnsupportedScoresError);
});

test('listCurves and loadCurves read ARIADNE_HOME/curves through the read API', () => {
  const f = snapshot();
  assert.deepEqual(f.api.listCurves(), [{ name: FIXTURE_NAME, current: false }]);
  setCurrentIn(f.home, FIXTURE_NAME);
  assert.deepEqual(f.api.listCurves(), [{ name: FIXTURE_NAME, current: true }]);
  assert.deepEqual(f.api.loadCurves(FIXTURE_NAME), fixture());
  assert.deepEqual(snapshot(undefined, { noCurves: true }).api.listCurves(), []);
});

// ---------- cache ----------

test('cache: a hit reuses the scored result; a new curves version or new scores.json bytes is a miss', () => {
  const f = snapshot();
  const a = f.api.loadScores(SNAP, { curves: FIXTURE_NAME });
  const b = f.api.loadScores(SNAP, { curves: FIXTURE_NAME });
  assert.equal(b.states, a.states, 'hit');
  assert.notEqual(b, a, 'each call gets its own top-level object (selection and stale are per call)');
  const none = f.api.loadScores(SNAP, { curves: 'none' });
  assert.notEqual(none.states, a.states, 'another curves version is a miss');
  // 'current' pointing at the fixture shares the fixture's entry but reports its own selection.
  setCurrentIn(f.home, FIXTURE_NAME);
  const cur = f.api.loadScores(SNAP, { curves: 'current' });
  assert.equal(cur.states, a.states);
  assert.deepEqual([cur.selection, a.selection, cur.curves], ['current', FIXTURE_NAME, FIXTURE_NAME]);
  // The key is the content hash of scores.json plus the curves name and contentHash.
  const bytes = readFileSync(join(f.dir, 'scores.json'));
  const scoresHash = createHash('sha256').update(bytes).digest('hex');
  const keys = scoredCache.keys();
  assert.ok(keys.includes(`${scoresHash}|${FIXTURE_NAME}|${fixture().contentHash}`), keys.join('\n'));
  assert.ok(keys.includes(`${scoresHash}|none`));
  // New bytes (a re-measure) are a miss.
  const s = JSON.parse(bytes.toString('utf8')) as ScoresFile;
  s.measuredAt = '2026-11-22T00:00:00.000Z';
  writeFileSync(join(f.dir, 'scores.json'), JSON.stringify(s));
  const c = f.api.loadScores(SNAP, { curves: FIXTURE_NAME });
  assert.notEqual(c.states, a.states);
  assert.equal(c.raw.measuredAt, '2026-11-22T00:00:00.000Z');
});

test('cache: shared results are frozen, so one caller cannot change what another reads', () => {
  const f = snapshot();
  const a = f.api.loadScores(SNAP, { curves: FIXTURE_NAME });
  assert.throws(() => { (a.raw as { snapshotId: string }).snapshotId = 'x'; }, TypeError);
  assert.throws(() => { (a.states[sA].fold as { complexity: number }).complexity = 1; }, TypeError);
  assert.equal(f.api.loadScores(SNAP, { curves: FIXTURE_NAME }).raw.snapshotId, SNAP);
});

test('cache: LRU of 32, the least recently used entry is evicted', () => {
  assert.equal(SCORED_CACHE_MAX, 32);
  assert.equal(scoredCache.max, 32);
  const lru = new LruCache<string, number>(2);
  lru.set('a', 1);
  lru.set('b', 2);
  assert.equal(lru.get('a'), 1, 'refreshes a');
  lru.set('c', 3);
  assert.deepEqual(lru.keys(), ['a', 'c'], 'b was least recently used');
  assert.equal(lru.get('b'), undefined);
  lru.set('a', 9);
  assert.deepEqual([lru.keys(), lru.get('a'), lru.size], [['c', 'a'], 9, 2]);
  // The real cache never grows past its bound.
  for (let i = 0; i < 40; i++) scoredCache.set(`k${i}`, {} as ScoredSnapshot);
  assert.equal(scoredCache.size, 32);
  assert.ok(!scoredCache.keys().includes('k7') && scoredCache.keys().includes('k39'));
});

test('R10: a synthetic 500-state scores.json scores cold in reasonable time (logged, not gated)', (t) => {
  const f = snapshot((s) => {
    const proto = s.states[sA];
    s.states = {};
    for (let i = 0; i < 500; i++) s.states[i.toString(16).padStart(16, '0')] = structuredClone(proto);
  });
  const t0 = process.hrtime.bigint();
  const r = f.api.loadScores(SNAP, { curves: FIXTURE_NAME });
  const coldMs = Number(process.hrtime.bigint() - t0) / 1e6;
  const t1 = process.hrtime.bigint();
  f.api.loadScores(SNAP, { curves: FIXTURE_NAME });
  const warmMs = Number(process.hrtime.bigint() - t1) / 1e6;
  t.diagnostic(`500 states: cold ${coldMs.toFixed(1)} ms, warm ${warmMs.toFixed(1)} ms (target < 2000 ms cold)`);
  assert.equal(Object.keys(r.states).length, 500);
});

// ---------- AC10: the import graph ----------

test('AC10: nothing reachable from src/read/scores.ts imports node:sqlite or src/store.ts', () => {
  for (const entry of [src('read', 'scores.ts'), src('read', 'index.ts'), src('measure', 'tree.ts')]) {
    const mods = walkImports(entry);
    const files = [...mods.keys()];
    assert.ok(!files.includes(src('store.ts')), `${entry}: src/store.ts is not reachable`);
    assert.ok(!files.includes(src('measure', 'index.ts')), `${entry}: src/measure/index.ts is not reachable`);
    assert.deepEqual(bareSpecifiers(mods).filter((s) => /sqlite|playwright/i.test(s)), [], entry);
    assert.deepEqual([...mods.values()].flatMap((m) => m.opaque), [], entry);
  }
  const fromScores = walkImports(src('read', 'scores.ts'));
  assert.ok(fromScores.has(src('measure', 'tree.ts')) && fromScores.has(src('measure', 'curves-store.ts')));
  assert.ok(!importsOf(src('measure', 'tree.ts')).specifiers.some((s) => s.startsWith('node:')), 'tree.ts imports no node: module');
});

// ---------- the repo curves source is a runtime root (fix-loop 1) ----------

function withEnv<T>(vars: Record<string, string | undefined>, fn: () => T): T {
  const saved = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  const set = (all: Record<string, string | undefined>): void => {
    for (const [k, v] of Object.entries(all)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
  try {
    set(vars);
    return fn();
  } finally {
    set(saved);
  }
}

test('repo curves: createReadApi() takes the repo source from ARIADNE_CURVES_REPO at run time; unset, relative or missing is none', () => {
  const f = snapshot(undefined, { noCurves: true });
  const repo = join(f.base, 'repo-curves');
  mkdirSync(repo);
  copyFileSync(FIXTURE_PATH, join(repo, `${FIXTURE_NAME}.json`));
  const env = (curvesRepo: string | undefined) => ({ ARIADNE_HOME: f.home, ARIADNE_RUNS: f.runs, ARIADNE_CURVES_REPO: curvesRepo });
  withEnv(env(repo), () => {
    const api = createReadApi();
    assert.deepEqual(api.listCurves(), [{ name: FIXTURE_NAME, current: false }]);
    assert.equal(api.loadScores(SNAP, { curves: FIXTURE_NAME }).curves, FIXTURE_NAME);
  });
  for (const v of [undefined, '', 'repo-curves', join(f.base, 'missing')]) {
    withEnv(env(v), () => {
      const api = createReadApi();
      assert.deepEqual(api.listCurves(), [], `ARIADNE_CURVES_REPO=${v}: no repo source`);
      assert.throws(() => api.loadScores(SNAP, { curves: FIXTURE_NAME }), isNotFound, String(v));
      assert.equal(api.loadScores(SNAP).curves, null, `${v}: fail closed, no crash`);
    });
  }
  // Roots given explicitly without curvesRepo mean no repo source, whatever the environment says.
  withEnv(env(repo), () => assert.deepEqual(createReadApi({ runsRoot: f.runs, home: f.home }).listCurves(), []));
  // No module reachable from src/read derives a path at build time (the UI bundles them).
  assert.deepEqual(buildTimePathUses(src('read', 'index.ts')), []);
});

test('build-path guard: import.meta and __dirname are found as syntax nodes; comments and strings never match', () => {
  const uses = (code: string): string[] => buildTimePaths('x.ts', code);
  // Every form is caught, including after a '//' inside a string on the same line.
  assert.deepEqual(uses("const u = 'http://x'; const d = import.meta.dirname;"), ['import.meta']);
  assert.deepEqual(uses('const u = `http://x/${a}`; const f = __dirname;'), ['__dirname']);
  assert.deepEqual(uses('const r = /\\/\\//; const p = new URL(".", import.meta.url);'), ['import.meta']);
  assert.deepEqual(uses('const m = import.meta;'), ['import.meta']);
  assert.deepEqual(uses('const m = import . meta . resolve("x");'), ['import.meta']);
  // Comments, strings and templates that only mention them, and look-alike names, do not match.
  assert.deepEqual(uses("const u = 'http://x'; // import.meta.url\n/* __dirname */ const y = 1;"), []);
  assert.deepEqual(uses('/** Never use import.meta.url here. */\nexport const z = 2;'), []);
  assert.deepEqual(uses("const s = 'import.meta.url and __dirname'; const t = `import.meta ${'__dirname'}`;"), []);
  assert.deepEqual(uses('const importMetaUrl = 1; const dirnameOf = 2;'), []);
  // The guard walks every module reachable from src/read/index.ts, and it sees a real use.
  const reached = [...walkImports(src('read', 'index.ts')).keys()];
  for (const f of [src('read', 'scores.ts'), src('measure', 'tree.ts'), src('measure', 'curves-store.ts'), src('measure', 'leaves', 'registry.ts'), src('paths.ts'), src('config.ts')]) {
    assert.ok(reached.includes(f), `${f} is reachable from src/read/index.ts`);
  }
  assert.ok(buildTimePaths(join(REPO, 'test', 'tree.test.ts')).includes('import.meta'), 'this test file itself uses import.meta.url');
});

test('repo curves: `ariadne ui` hands the server ARIADNE_CURVES_REPO (<repo>/curves unless an absolute path is given)', () => {
  const o = { port: 3200, repoRoot: '/r', cliEntry: '/r/bin/ariadne.js' };
  assert.equal(uiServerEnv({}, o).ARIADNE_CURVES_REPO, '/r/curves');
  assert.equal(uiServerEnv({ ARIADNE_CURVES_REPO: 'relative' }, o).ARIADNE_CURVES_REPO, '/r/curves');
  assert.equal(uiServerEnv({ ARIADNE_CURVES_REPO: '/elsewhere/curves' }, o).ARIADNE_CURVES_REPO, '/elsewhere/curves');
  const env = uiServerEnv({ HOST: '0.0.0.0', HOSTNAME: '0.0.0.0', ARIADNE_UI_HOST: '0.0.0.0' }, o);
  assert.deepEqual([env.HOSTNAME, env.HOST, env.ARIADNE_UI_HOST, env.PORT, env.ARIADNE_BIN], ['127.0.0.1', undefined, undefined, '3200', '/r/bin/ariadne.js']);
});

test('curves errors reaching the read API carry a stable code and no directory in the message', () => {
  const f = snapshot();
  writeFileSync(join(f.home, 'curves', 'scoring-curves@3.json'), '{nope');
  assert.throws(() => f.api.loadCurves('scoring-curves@3'), (e: unknown) => {
    const err = e as Error & { code?: string; path?: string };
    assert.equal(err.code, 'corrupt-curves');
    assert.equal(err.path, join(f.home, 'curves', 'scoring-curves@3.json'));
    assert.ok(err.message.startsWith('scoring-curves@3.json: not valid JSON'), err.message);
    assert.ok(!err.message.includes(f.home), err.message);
    return true;
  });
  assert.throws(() => f.api.listCurves(), (e: unknown) => (e as { code?: string }).code === 'corrupt-curves' && !(e as Error).message.includes(f.base));
  assert.throws(() => f.api.loadScores(SNAP, { curves: 'scoring-curves@3' }), (e: unknown) => (e as { code?: string }).code === 'corrupt-curves');
});
