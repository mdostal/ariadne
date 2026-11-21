// Scoring curves (C3): the Lighthouse getLogNormalScore port and its parity table, the inverted
// log-normal and clamped linear curves, curves file validation, the ARIADNE_HOME/curves store with the
// current pointer, duplicate names across the two sources, the test fixture and the import graph.
// Specs: .pHive/epics/ui-complexity-scoring/specs/curves-lognormal.feature.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve as resolvePath } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalJson } from '../src/config.ts';
import { complexityScore, getLogNormalScore, linearClampedScore, type CurvesFile } from '../src/measure/curves.ts';
import {
  contentHashOf, CurvesFileError, curvesStoreAt, defaultCurvesDirs, DuplicateCurvesError, listCurves, loadCurves,
  readCurrent, resolve, setCurrent,
} from '../src/measure/curves-store.ts';
import { leafDef } from '../src/measure/leaves/registry.ts';
import { NotFoundError } from '../src/read/validate.ts';
import { bareSpecifiers, importsOf, walkImports } from './import-walk.ts';

const REPO = resolvePath(dirname(fileURLToPath(import.meta.url)), '..');
const src = (...parts: string[]): string => join(REPO, 'src', ...parts);
const FIXTURE_DIR = join(REPO, 'test', 'fixtures', 'curves');
const FIXTURE_NAME = 'scoring-curves@0-test';
const FIXTURE_PATH = join(FIXTURE_DIR, `${FIXTURE_NAME}.json`);
const fixture = (): CurvesFile => JSON.parse(readFileSync(FIXTURE_PATH, 'utf8')) as CurvesFile;

const made: string[] = [];
function tmp(prefix: string): string {
  const d = mkdtempSync(join(tmpdir(), `ariadne-curves-${prefix}-`));
  made.push(d);
  return d;
}
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

function withHome<T>(home: string, fn: () => T): T {
  const saved = process.env.ARIADNE_HOME;
  process.env.ARIADNE_HOME = home;
  try {
    return fn();
  } finally {
    if (saved === undefined) delete process.env.ARIADNE_HOME;
    else process.env.ARIADNE_HOME = saved;
  }
}

/** Writes `file` as `${fileName}.json` in `dir` (created). */
function put(dir: string, file: unknown, fileName = (file as CurvesFile).name): string {
  mkdirSync(dir, { recursive: true });
  const p = join(dir, `${fileName}.json`);
  writeFileSync(p, JSON.stringify(file, null, 2));
  return p;
}

/** The fixture changed by `edit`, with its contentHash recomputed so that only the edit is at fault. */
function edited(edit: (f: CurvesFile) => void): CurvesFile {
  const f = fixture();
  edit(f);
  f.contentHash = contentHashOf(f);
  return f;
}

/** A CurvesFileError names the file by its base name, carries no directory in `message`, and keeps the full path in `path`. */
function assertNamesFile(e: CurvesFileError, path: string, label = ''): void {
  assert.equal(e.code, 'corrupt-curves', label);
  assert.equal(e.path, path, label);
  assert.ok(e.message.startsWith(`${basename(path)}: `), `${label}: names the file: ${e.message}`);
  assert.ok(!e.message.includes(dirname(path)), `${label}: no directory in the message: ${e.message}`);
}

/** Jest's toBeCloseTo(expected, digits): |expected - actual| < 10^-digits / 2. */
function closeTo(actual: number, expected: number, digits = 2, msg = ''): void {
  assert.ok(Math.abs(expected - actual) < 10 ** -digits / 2, `${msg} expected ${actual} to be close to ${expected}`);
}

// ---------- AC1: Lighthouse parity (v13.6.0 shared/test/statistics-test.js) ----------

test('AC1: parity with Lighthouse "creates a log normal distribution"', () => {
  const params = { median: 7300, p10: 3785 };
  // [value, toEqual | toBeCloseTo (2 digits, Jest's default), expected], in Lighthouse's order.
  const table: [number, 'equal' | 'close', number][] = [
    [7300, 'equal', 0.5],
    [3785, 'equal', 0.9],
    [0, 'equal', 1],
    [1000, 'close', 1.00],
    [2500, 'close', 0.98],
    [5000, 'close', 0.77],
    [7300, 'equal', 0.5],
    [7500, 'close', 0.48],
    [10000, 'close', 0.27],
    [30000, 'close', 0.00],
    [1000000, 'equal', 0],
  ];
  for (const [value, kind, expected] of table) {
    const got = getLogNormalScore(params, value);
    if (kind === 'equal') assert.equal(got, expected, `value ${value}`);
    else closeTo(got, expected, 2, `value ${value}:`);
  }
});

test('AC1: parity with Lighthouse "returns 1 for all non-positive values"', () => {
  const params = { median: 1000, p10: 500 };
  for (const v of [-100000, -1, 0]) assert.equal(getLogNormalScore(params, v), 1);
});

test('AC1: parity with Lighthouse parameter errors', () => {
  assert.throws(() => getLogNormalScore({ median: 0, p10: 500 }, 50), { message: 'median must be greater than zero' });
  // Lighthouse passes {median: -100, p90: 500}: p10 is undefined, and the median check fires first.
  assert.throws(() => getLogNormalScore({ median: -100, p90: 500 } as unknown as { median: number; p10: number }, 50),
    { message: 'median must be greater than zero' });
  assert.throws(() => getLogNormalScore({ median: 500, p10: 0 }, 50), { message: 'p10 must be greater than zero' });
  assert.throws(() => getLogNormalScore({ median: 500, p10: -100 }, 50), { message: 'p10 must be greater than zero' });
  assert.throws(() => getLogNormalScore({ median: 500, p10: 500 }, 50), { message: 'p10 must be less than the median' });
  assert.throws(() => getLogNormalScore({ median: 500, p10: 1000 }, 50), { message: 'p10 must be less than the median' });
});

/** The next larger representable double (Lighthouse's plusOneUlp). */
function plusOneUlp(value: number): number {
  const f64 = new Float64Array([value]);
  const big64 = new BigInt64Array(f64.buffer);
  big64[0] += 1n;
  return f64[0];
}
/** The next smaller representable double (Lighthouse's minusOneUlp). */
function minusOneUlp(value: number): number {
  if (value === 0) throw new Error(`yeah, can't do that`);
  const f64 = new Float64Array([value]);
  const big64 = new BigInt64Array(f64.buffer);
  big64[0] -= 1n;
  return f64[0];
}

test('AC1: parity with Lighthouse "score is in correct pass/average/fail range" (nine control points)', () => {
  const controlPoints = [
    { p10: 200, median: 600 },
    { p10: 3387, median: 5800 },
    { p10: 0.1, median: 0.25 },
    { p10: 28 * 1024, median: 128 * 1024 },
    { p10: Number.MIN_VALUE, median: plusOneUlp(Number.MIN_VALUE) },
    { p10: Number.MIN_VALUE, median: 21.239999999999977 },
    { p10: 99.56000000000073, median: 99.56000000000074 },
    { p10: minusOneUlp(Number.MAX_VALUE), median: Number.MAX_VALUE },
    { p10: Number.MIN_VALUE, median: Number.MAX_VALUE },
  ];
  for (const params of controlPoints) {
    const { p10, median } = params;
    const at = (v: number): number => getLogNormalScore(params, v);
    const where = `{p10: ${p10}, median: ${median}}`;
    assert.equal(at(0), 1, where);
    assert.ok(at(plusOneUlp(0)) <= 1, where);
    assert.ok(at(minusOneUlp(p10)) >= 0.9, where);
    assert.equal(at(p10), 0.9, where);
    assert.ok(at(plusOneUlp(p10)) < 0.9, where);
    assert.ok(at(minusOneUlp(median)) >= 0.5, where);
    assert.equal(at(median), 0.5, where);
    assert.ok(at(plusOneUlp(median)) < 0.5, where);
    assert.ok(at(1_000_000_000) >= 0, where);
    assert.ok(at(Number.MAX_SAFE_INTEGER) >= 0, where);
    assert.ok(at(Number.MAX_VALUE) >= 0, where);
  }
});

test('AC1: curves.ts keeps the Apache-2.0 header, the Lighthouse attribution and the modification notice', () => {
  const text = readFileSync(src('measure', 'curves.ts'), 'utf8');
  assert.ok(text.startsWith('/**\n * @license\n * Copyright 2017 Google LLC\n * SPDX-License-Identifier: Apache-2.0\n */\n'));
  assert.match(text, /Lighthouse v13\.6\.0/);
  assert.match(text, /shared\/statistics\.js/);
  assert.match(text, /Modified: inverted for Ariadne/);
  assert.match(text, /BEGIN Lighthouse[\s\S]*function erf[\s\S]*function getLogNormalScore[\s\S]*END Lighthouse/);
});

// ---------- AC2: inverted log-normal ----------

test('AC2: log-normal complexityScore: simple -> 0.1, typical -> 0.5, value <= 0 -> 0, non-decreasing', () => {
  for (const [simple, typical] of [[8, 25], [15, 60], [3, 10], [0.1, 0.25], [3785, 7300], [1, 1.0001]]) {
    const anchor = { curve: 'log-normal' as const, simple, typical };
    const where = `{simple: ${simple}, typical: ${typical}}`;
    assert.ok(Math.abs(complexityScore(anchor, simple) - 0.1) <= 1e-9, where);
    assert.ok(Math.abs(complexityScore(anchor, typical) - 0.5) <= 1e-9, where);
    for (const v of [0, -0, -1, -1e9]) assert.equal(complexityScore(anchor, v), 0, `${where} at ${v}`);
    let prev = -Infinity;
    for (let i = 0; i < 200; i++) {
      const v = (i * 20 * typical) / 199;
      const s = complexityScore(anchor, v);
      assert.ok(s >= prev, `${where}: score drops at ${v} (${prev} -> ${s})`);
      assert.ok(s >= 0 && s <= 1, `${where}: ${s} out of [0, 1] at ${v}`);
      prev = s;
    }
    // Lighthouse's clamping bands, inverted: at or below simple <= 0.1, between them [0.1, 0.5], above > 0.5.
    assert.ok(complexityScore(anchor, simple / 2) <= 0.1 + 1e-12, where);
    assert.ok(complexityScore(anchor, plusOneUlp(typical)) > 0.5, where);
  }
});

test('AC2: complexityScore refuses a NaN value and a log-normal anchor Lighthouse refuses', () => {
  assert.throws(() => complexityScore({ curve: 'log-normal', simple: 1, typical: 2 }, Number.NaN), RangeError);
  assert.throws(() => complexityScore({ curve: 'log-normal', simple: 2, typical: 2 }, 1), /p10 must be less than the median/);
  assert.throws(() => complexityScore({ curve: 'log-normal', simple: 0, typical: 2 }, 1), /p10 must be greater than zero/);
});

// ---------- AC3: linear-clamped ----------

test('AC3: ascending linear-clamped with bounds [0, 1]', () => {
  const anchor = { curve: 'linear-clamped' as const, simple: 0.2, typical: 0.6 };
  const def = { bounds: [0, 1] as [number, number] };
  closeTo(complexityScore(anchor, 0.2, def), 0.1, 12);
  closeTo(complexityScore(anchor, 0.6, def), 0.5, 12);
  closeTo(complexityScore(anchor, 0.4, def), 0.3, 12);
  // Clamped to the bounds before mapping: 1.5 reads as 1 and -3 as 0.
  assert.equal(complexityScore(anchor, 1.5, def), complexityScore(anchor, 1, def));
  assert.equal(complexityScore(anchor, -3, def), complexityScore(anchor, 0, def));
  closeTo(complexityScore(anchor, 1, def), 0.9, 12);
  closeTo(complexityScore(anchor, 0, def), 0, 12);
  // The result is clamped to [0, 1].
  const steep = { curve: 'linear-clamped' as const, simple: 0.4, typical: 0.5 };
  assert.equal(complexityScore(steep, 1, def), 1);
  assert.equal(complexityScore(steep, 0, def), 0);
  for (let i = 0; i <= 100; i++) {
    const s = complexityScore(steep, -1 + i * 0.03, def);
    assert.ok(s >= 0 && s <= 1);
  }
});

test('AC3: a descending linear-clamped anchor (simple > typical) maps in reverse', () => {
  const anchor = { curve: 'linear-clamped' as const, simple: 0.9, typical: 0.5 };
  const def = { bounds: [0, 1] as [number, number] };
  closeTo(complexityScore(anchor, 0.9, def), 0.1, 12);
  closeTo(complexityScore(anchor, 0.5, def), 0.5, 12);
  closeTo(complexityScore(anchor, 0.1, def), 0.9, 12);
  assert.equal(complexityScore(anchor, 0, def), 1);
  closeTo(complexityScore(anchor, 1, def), 0, 12);
  assert.equal(complexityScore(anchor, 7, def), complexityScore(anchor, 1, def));
  assert.equal(complexityScore(anchor, 3, { bounds: [0, 3] }), 0);
  let prev = Infinity;
  for (let i = 0; i <= 100; i++) {
    const s = complexityScore(anchor, i / 100, def);
    assert.ok(s <= prev, `non-increasing at ${i / 100}`);
    prev = s;
  }
});

test('AC3: without bounds only the result is clamped; simple === typical is refused', () => {
  const anchor = { curve: 'linear-clamped' as const, simple: 2, typical: 6 };
  closeTo(complexityScore(anchor, 4), 0.3, 12);
  closeTo(complexityScore(anchor, 10), 0.9, 12);
  assert.equal(complexityScore(anchor, 100), 1);
  assert.equal(complexityScore(anchor, -100), 0);
  // A registry LeafDef without bounds (items.controls) leaves the input alone too.
  closeTo(complexityScore(anchor, 4, leafDef('items.controls')), 0.3, 12);
  assert.equal(linearClampedScore(anchor, 4, [0, 3]), complexityScore(anchor, 3));
  assert.throws(() => linearClampedScore({ simple: 3, typical: 3 }, 1), RangeError);
});

// ---------- AC4: validation on load ----------

test('AC4: loadCurves refuses bad anchors, naming the file and the AnchorKey', () => {
  const key = 'items.controls@state|desktop|fold';
  const linKey = 'groupings.landmarks@state|tablet|page';
  const cases: [string, (f: CurvesFile) => void, string][] = [
    ['log-normal simple 0', (f) => { f.anchors[key]!.simple = 0; }, key],
    ['log-normal simple < 0', (f) => { f.anchors[key]!.simple = -2; }, key],
    ['log-normal simple == typical', (f) => { f.anchors[key]!.simple = 25; }, key],
    ['log-normal simple > typical', (f) => { f.anchors[key]!.simple = 30; }, key],
    ['linear simple == typical', (f) => { f.anchors[linKey]!.simple = 6; }, linKey],
    ['unknown curve', (f) => { (f.anchors[key] as { curve: string }).curve = 'cubic'; }, key],
    ['non-numeric typical', (f) => { (f.anchors[key] as unknown as { typical: string }).typical = '25'; }, key],
    ['bad statistic', (f) => { (f.anchors[key]!.statistic as { typical: string }).typical = 'p10'; }, key],
  ];
  for (const [label, edit, named] of cases) {
    const home = tmp('bad');
    const path = put(home, edited(edit));
    assert.throws(() => curvesStoreAt({ home, repo: null }).loadCurves(FIXTURE_NAME), (e: Error) => {
      assert.ok(e instanceof CurvesFileError, label);
      assertNamesFile(e, path, label);
      assert.ok(e.message.includes(named), `${label}: names ${named}: ${e.message}`);
      return true;
    });
  }
  // A key that is not an AnchorKey is named too.
  const home = tmp('badkey');
  const path = put(home, edited((f) => {
    (f.anchors as Record<string, unknown>)['items.controls@state|desktop|everything'] = f.anchors[key];
  }));
  assert.throws(() => curvesStoreAt({ home, repo: null }).loadCurves(FIXTURE_NAME),
    (e: Error) => e instanceof CurvesFileError && e.path === path && e.message.includes('items.controls@state|desktop|everything'));
});

test('AC4: loadCurves refuses a contentHash that is not the canonical hash, naming the file and both hashes', () => {
  const home = tmp('hash');
  const f = fixture();
  f.anchors['items.controls@state|mobile|page']!.typical = 61;   // edited after hashing
  const path = put(home, f);
  const expected = contentHashOf(f);
  assert.throws(() => curvesStoreAt({ home, repo: null }).loadCurves(FIXTURE_NAME), (e: Error) => {
    assert.ok(e instanceof CurvesFileError);
    assertNamesFile(e, path);
    assert.ok(e.message.includes(f.contentHash) && e.message.includes(expected), e.message);
    return true;
  });
});

test('AC4: loadCurves refuses a file whose name is not `${name}.json`', () => {
  const home = tmp('misnamed');
  const path = put(home, fixture(), 'scoring-curves@7');
  assert.throws(() => curvesStoreAt({ home, repo: null }).loadCurves('scoring-curves@7'), (e: Error) => {
    assert.ok(e instanceof CurvesFileError);
    assertNamesFile(e, path);
    assert.ok(e.message.includes(`"${FIXTURE_NAME}.json"`), e.message);
    return true;
  });
  // listCurves validates every file it lists, so it refuses it too.
  assert.throws(() => curvesStoreAt({ home, repo: null }).listCurves(), CurvesFileError);
  // version must match the name.
  const h2 = tmp('version');
  put(h2, edited((f) => { f.version = 1; }));
  assert.throws(() => curvesStoreAt({ home: h2, repo: null }).loadCurves(FIXTURE_NAME), /version 1 does not match/);
  // Not JSON.
  const h3 = tmp('json');
  mkdirSync(h3, { recursive: true });
  writeFileSync(join(h3, `${FIXTURE_NAME}.json`), '{nope');
  assert.throws(() => curvesStoreAt({ home: h3, repo: null }).loadCurves(FIXTURE_NAME), /not valid JSON/);
});

test('AC4: contentHashOf is sha256 of the canonical JSON without contentHash', () => {
  const f = fixture();
  const { contentHash, ...rest } = f;
  const want = createHash('sha256').update(canonicalJson(rest)).digest('hex');
  assert.equal(contentHashOf(f), want);
  assert.equal(contentHash, want, 'the fixture carries its canonical hash');
  // Key order and the contentHash field do not matter.
  const reordered = Object.fromEntries(Object.entries(rest).reverse()) as Omit<CurvesFile, 'contentHash'>;
  assert.equal(contentHashOf(reordered), want);
  assert.equal(contentHashOf({ ...f, contentHash: 'x' }), want);
  assert.notEqual(contentHashOf({ ...f, createdAt: '2026-11-21T00:00:00Z' }), want);
});

test('AC4: a malformed or unknown name is refused before any path is built', () => {
  const home = tmp('names');
  const s = curvesStoreAt({ home, repo: null });
  for (const bad of ['../x', 'scoring-curves@1/../../x', 'scoring-curves@', 'Scoring-curves@1', 'nope', '', 'scoring-curves@1.json']) {
    assert.throws(() => s.loadCurves(bad), NotFoundError, bad);
    assert.throws(() => s.resolve(bad), NotFoundError, bad);
  }
  assert.throws(() => s.loadCurves('scoring-curves@3'), NotFoundError);
  assert.throws(() => s.setCurrent('../../x', 'test'), NotFoundError);
});

test('AC4: a malformed current.json is refused', () => {
  const home = tmp('pointer');
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, 'current.json'), JSON.stringify({ current: '../etc', history: [] }));
  assert.throws(() => curvesStoreAt({ home, repo: null }).readCurrent(), (e: Error) => {
    assert.ok(e instanceof CurvesFileError);
    assertNamesFile(e, join(home, 'current.json'));
    return true;
  });
});

// ---------- AC5: store resolution and the current pointer ----------

test('AC5: an ARIADNE_HOME with no curves dir resolves to null and lists nothing, creating nothing', () => {
  const home = join(tmp('home'), 'ariadne-home');
  withHome(home, () => {
    assert.equal(defaultCurvesDirs().home, join(home, 'curves'));
    assert.equal(resolve('current'), null);
    assert.equal(resolve('none'), null);
    assert.deepEqual(listCurves(), []);
    assert.deepEqual(readCurrent(), { current: null, history: [] });
  });
  assert.ok(!existsSync(home), 'nothing was created');
});

test('AC5: the fixture copied into ARIADNE_HOME/curves and made current', () => {
  const home = join(tmp('home'), 'ariadne-home');
  const curvesDir = join(home, 'curves');
  mkdirSync(curvesDir, { recursive: true });
  copyFileSync(FIXTURE_PATH, join(curvesDir, `${FIXTURE_NAME}.json`));
  withHome(home, () => {
    assert.equal(resolve('current'), null, 'the pointer starts null');
    assert.deepEqual(listCurves(), [{ name: FIXTURE_NAME, current: false }]);
    const ptr = setCurrent(FIXTURE_NAME, 'test');
    assert.deepEqual(resolve('current'), fixture());
    assert.deepEqual(resolve(FIXTURE_NAME), fixture());
    assert.deepEqual(loadCurves(FIXTURE_NAME), fixture());
    assert.equal(resolve('none'), null);
    assert.deepEqual(listCurves(), [{ name: FIXTURE_NAME, current: true }]);
    const onDisk = JSON.parse(readFileSync(join(curvesDir, 'current.json'), 'utf8'));
    assert.deepEqual(onDisk, ptr);
    assert.deepEqual(readCurrent(), ptr);
    assert.equal(onDisk.current, FIXTURE_NAME);
    assert.equal(onDisk.history.length, 1);
    assert.equal(onDisk.history[0].name, FIXTURE_NAME);
    assert.equal(onDisk.history[0].acceptedBy, 'test');
    assert.ok(!Number.isNaN(Date.parse(onDisk.history[0].acceptedAt)));
  });
  assert.equal(statSync(join(curvesDir, 'current.json')).mode & 0o777, 0o600);
  assert.equal(statSync(curvesDir).mode & 0o777, 0o700);
});

test('AC5: setCurrent refuses a name that does not load and writes nothing', () => {
  const home = join(tmp('home'), 'ariadne-home');
  withHome(home, () => {
    assert.throws(() => setCurrent('scoring-curves@9', 'test'), NotFoundError);
  });
  assert.ok(!existsSync(join(home, 'curves', 'current.json')));
  const h2 = tmp('home2');
  copyFileSync(FIXTURE_PATH, join(h2, `${FIXTURE_NAME}.json`));
  assert.throws(() => curvesStoreAt({ home: h2, repo: null }).setCurrent(FIXTURE_NAME, ''), TypeError);
  assert.ok(!existsSync(join(h2, 'current.json')));
});

// ---------- AC6: duplicate names across the two sources ----------

test('AC6: the same name with a different contentHash in both sources is refused', () => {
  const home = tmp('dup-home');
  const repo = tmp('dup-repo');
  put(home, fixture());
  const other = edited((f) => { f.anchors['items.actions@state|desktop|page']!.typical = 30; });
  put(repo, other);
  const s = curvesStoreAt({ home, repo });
  for (const fn of [() => s.listCurves(), () => s.loadCurves(FIXTURE_NAME), () => s.resolve(FIXTURE_NAME)]) {
    assert.throws(fn, (e: Error) => {
      assert.ok(e instanceof DuplicateCurvesError);
      assert.ok(e.message.includes(FIXTURE_NAME) && e.message.includes(fixture().contentHash) && e.message.includes(other.contentHash), e.message);
      // metric-tree-rollup: a stable code and a message with no directory (UI-safe); the paths are kept apart.
      assert.equal(e.code, 'duplicate-curves');
      assert.ok(!e.message.includes(home) && !e.message.includes(repo) && !e.message.includes(tmpdir()), e.message);
      assert.deepEqual(e.paths, [join(home, `${FIXTURE_NAME}.json`), join(repo, `${FIXTURE_NAME}.json`)]);
      return true;
    });
  }
});

test('AC6: the same name with an identical contentHash is listed once; a repo-only file is readable', () => {
  const home = tmp('same-home');
  const repo = tmp('same-repo');
  put(home, fixture());
  put(repo, fixture());
  const other = edited((f) => { f.name = 'scoring-curves@1'; f.version = 1; f.basedOn = FIXTURE_NAME; f.createdBy = 'ariadne curves derive'; });
  put(repo, other);
  const s = curvesStoreAt({ home, repo });
  assert.deepEqual(s.listCurves(), [{ name: FIXTURE_NAME, current: false }, { name: 'scoring-curves@1', current: false }]);
  assert.deepEqual(s.loadCurves(FIXTURE_NAME), fixture());
  assert.deepEqual(s.loadCurves('scoring-curves@1'), other);
  // current.json is read from ARIADNE_HOME/curves only, and may point at a repo-only version.
  s.setCurrent('scoring-curves@1', 'test');
  assert.ok(existsSync(join(home, 'current.json')) && !existsSync(join(repo, 'current.json')));
  assert.deepEqual(s.resolve('current'), other);
  assert.deepEqual(s.listCurves().find((c) => c.current), { name: 'scoring-curves@1', current: true });
});

test('AC6: the default repo source is ARIADNE_CURVES_REPO, read at call time; unset, relative or missing is no repo source', () => {
  // metric-tree-rollup: never derived from import.meta.url (the UI bundles this module).
  const code = readFileSync(src('measure', 'curves-store.ts'), 'utf8').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(code, /import\.meta\.url/);
  const saved = process.env.ARIADNE_CURVES_REPO;
  const repoDir = tmp('env-repo');
  const file = join(tmp('env-file'), 'f');
  writeFileSync(file, '');
  try {
    const cases: [string | undefined, string | null][] = [
      [undefined, null], ['', null], ['curves', null], ['./curves', null], [join(repoDir, 'missing'), null], [file, null],
      [repoDir, repoDir], [join(REPO, 'test', 'fixtures', 'curves'), FIXTURE_DIR],
    ];
    for (const [v, want] of cases) {
      if (v === undefined) delete process.env.ARIADNE_CURVES_REPO;
      else process.env.ARIADNE_CURVES_REPO = v;
      assert.equal(defaultCurvesDirs().repo, want, String(v));
    }
    // The default store reads the repo source from it.
    process.env.ARIADNE_CURVES_REPO = FIXTURE_DIR;
    withHome(tmp('env-home'), () => assert.deepEqual(listCurves(), [{ name: FIXTURE_NAME, current: false }]));
    delete process.env.ARIADNE_CURVES_REPO;
    withHome(tmp('env-home2'), () => assert.deepEqual(listCurves(), []));
  } finally {
    if (saved === undefined) delete process.env.ARIADNE_CURVES_REPO;
    else process.env.ARIADNE_CURVES_REPO = saved;
  }
});

// ---------- AC7: the test fixture ----------

test('AC7: the test fixture validates and anchors exactly the 21 designed keys', () => {
  const f = curvesStoreAt({ home: FIXTURE_DIR, repo: null }).loadCurves(FIXTURE_NAME);
  assert.equal(f.contentHash, contentHashOf(f));
  assert.equal(f.name, FIXTURE_NAME);
  assert.equal(f.createdBy, 'test');
  assert.equal(f.version, 0);
  assert.equal(f.treeVersion, 'basic-average@1');
  assert.equal(f.createdAt, '2026-11-20T00:00:00Z');
  assert.equal(f.basedOn, null);
  const want: Record<string, [string, number, number]> = {};
  for (const c of ['desktop', 'tablet', 'mobile']) {
    want[`items.controls@state|${c}|fold`] = ['log-normal', 8, 25];
    want[`items.controls@state|${c}|page`] = ['log-normal', 15, 60];
    want[`items.actions@state|${c}|fold`] = ['log-normal', 3, 10];
    want[`items.actions@state|${c}|page`] = ['log-normal', 6, 25];
    want[`groupings.landmarks@state|${c}|fold`] = ['linear-clamped', 2, 6];
    want[`groupings.landmarks@state|${c}|page`] = ['linear-clamped', 2, 6];
    want[`connectivity.outDegree@state|${c}|whole`] = ['log-normal', 3, 10];
  }
  assert.equal(Object.keys(want).length, 21);
  assert.deepEqual(Object.keys(f.anchors).sort(), Object.keys(want).sort());
  assert.ok(!Object.keys(f.anchors).some((k) => k.startsWith('items.inputs@')), 'items.inputs has no anchor');
  for (const [k, [curve, simple, typical]] of Object.entries(want)) {
    assert.deepEqual(f.anchors[k as keyof typeof f.anchors], {
      curve, simple, typical,
      sources: { simple: ['test'], typical: ['test'] }, n: { simple: 1, typical: 1 },
      statistic: { simple: 'median', typical: 'median' }, flags: [],
    }, k);
    assert.ok(Math.abs(complexityScore({ curve: curve as 'log-normal', simple, typical }, simple) - 0.1) <= 1e-9, k);
  }
});

// ---------- AC8: no node:sqlite in the import graph ----------

test('AC8: neither curves.ts nor curves-store.ts reaches node:sqlite or src/store.ts', () => {
  for (const entry of [src('measure', 'curves.ts'), src('measure', 'curves-store.ts')]) {
    const mods = walkImports(entry);
    const files = [...mods.keys()];
    for (const f of [src('store.ts'), src('measure', 'index.ts')]) assert.ok(!files.includes(f), `${entry} does not reach ${f}`);
    const bare = bareSpecifiers(mods);
    assert.deepEqual(bare.filter((s) => /sqlite/i.test(s)), [], `${entry}: no sqlite module`);
    assert.deepEqual(bare.filter((s) => !s.startsWith('node:')), [], `${entry}: only node: builtins besides relative modules`);
    assert.deepEqual([...mods.values()].flatMap((m) => m.opaque), [], `${entry}: no import() or require() the walk cannot read`);
  }
  // The walk does see node:sqlite where it is.
  assert.ok(importsOf(src('measure', 'index.ts')).specifiers.includes('node:sqlite'));
  // curves.ts is maths and types only: no fs.
  assert.deepEqual(importsOf(src('measure', 'curves.ts')).specifiers.filter((s) => s.startsWith('node:')), []);
});

// ---------- AC9: host rule ----------

test('AC9: every curves test writes under TMPDIR, which is under /pantheon', () => {
  assert.ok(resolvePath(tmpdir()).startsWith('/pantheon/'), `TMPDIR ${tmpdir()} is under /pantheon`);
  for (const d of made) assert.ok(d.startsWith(resolvePath(tmpdir())), d);
});
