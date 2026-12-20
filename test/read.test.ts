// The read library (src/read): no path to node:sqlite, and every caller-supplied id validated and
// confined to the runs root. Specs: .pHive/epics/ui-complexity-scoring/specs/read-lib-core.feature.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs, {
  closeSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync,
  utimesSync, writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { SCHEMA_VERSION, type Graph, type Screenshot, type SnapshotMeta, type State } from '../src/model.ts';
import { ariadneHome, PathEscapeError, runsRoot } from '../src/paths.ts';
import { contentHashOf, isCurvesName as isCurvesNameFromStore } from '../src/measure/curves-store.ts';
import { readGraphJson as readGraphJsonFromStore, writeGraphJson } from '../src/store.ts';
import { readGraphJson } from '../src/read/graph-json.ts';
import * as readLib from '../src/read/index.ts';
import {
  createReadApi, isSnapshotId as isSnapshotIdFromIndex, NoScoresError, NotFoundError, UnsupportedFeaturesError, UnsupportedWalkthroughsError, type AvailableReadApi,
  type FeaturesFile, type ReadApi, type SnapshotSummary, type WalkthroughsFile,
} from '../src/read/index.ts';
import {
  assertOpenedIn, isFileIn, isScreenshotPath, isSnapshotId, isStateId, isTargetSlug, openIn, readTextIn, resolveIn,
} from '../src/read/validate.ts';
import { priorityId, UnsupportedOverlayError, type Overlay } from '../src/crawl/overlay.ts';
import { suggestionId } from '../src/measure/suggest.ts';
import { measureRun } from '../src/measure/index.ts';
import { hashCounter, openFileIn, recordedHashes } from '../src/read/scores.ts';
import { sampleGraph } from './helpers.ts';
import { bareSpecifiers, importsOf, walkImports } from './import-walk.ts';
import { HOST_ROOT, underRoot } from './helpers/host-root.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = (...parts: string[]): string => join(REPO, 'src', ...parts);

/** A fresh temp directory under TMPDIR, removed when this file's tests are done. */
const made: string[] = [];
function tmp(prefix: string): string {
  const d = mkdtempSync(join(tmpdir(), `ariadne-read-${prefix}-`));
  made.push(d);
  return d;
}
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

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

// ---------- fixtures ----------

/** State ids are signatures: 16 lower-case hex characters. */
const hex = (n: number): string => n.toString(16).padStart(16, '0');

function state(id: string, over: Partial<State> = {}): State {
  return { ...sampleGraph().states[0], id, ...over };
}

/** A v2 graph with the given snapshot id; `over` replaces snapshot fields. */
function graph(id: string, over: Partial<SnapshotMeta> = {}, states?: State[]): Graph {
  const g = sampleGraph();
  return { ...g, snapshot: { ...g.snapshot, id, ...over }, states: states ?? g.states };
}

/** A finished snapshot: <root>/<dir>/graph.json. */
function finished(root: string, g: Graph, dir = g.snapshot.id): string {
  mkdirSync(join(root, dir), { recursive: true });
  writeGraphJson(g, join(root, dir, 'graph.json'));
  return join(root, dir);
}

/** A running snapshot: only <root>/<dir>/checkpoint.json, in the crawler's Checkpoint shape. */
function running(root: string, g: Graph, dir = g.snapshot.id): string {
  mkdirSync(join(root, dir), { recursive: true });
  writeFileSync(join(root, dir, 'checkpoint.json'), JSON.stringify({ graph: g, queue: [], sigParts: {} }));
  return join(root, dir);
}

const api = (root: string): AvailableReadApi => createReadApi({ runsRoot: root, home: join(root, '..', 'home') });
const isNotFound = (e: unknown): boolean => e instanceof NotFoundError && e.code === 'not-found';

function shot(stateId: string, path = `screens/${stateId}.webp`): Screenshot {
  return { path, kind: 'full-page', format: 'webp', width: 1280, height: 900, scrollX: 0, scrollY: 0 };
}

// ---------- AC1: the import graph ----------

test('import graph: nothing reachable from src/read/index.ts imports node:sqlite or src/store.ts', () => {
  const mods = walkImports(src('read', 'index.ts'));
  const files = [...mods.keys()];
  for (const expected of [src('read', 'graph-json.ts'), src('read', 'validate.ts'), src('model.ts'), src('paths.ts')]) {
    assert.ok(files.includes(expected), `the walk reaches ${expected}`);
  }
  assert.ok(!files.includes(src('store.ts')), 'src/store.ts is not reachable');
  const bare = bareSpecifiers(mods);
  assert.deepEqual(bare.filter((s) => /sqlite/i.test(s)), [], 'no sqlite module is imported');
  // Every other specifier is a node: builtin, so no package is left unwalked.
  assert.deepEqual(bare.filter((s) => !s.startsWith('node:')), [], 'only node: builtins besides relative modules');
  assert.deepEqual([...mods.values()].flatMap((m) => m.opaque), [], 'no import() or require() that the walk cannot read');
});

test('import graph: the walk sees node:sqlite in src/store.ts and reaches src/store.ts from src/cli.ts', () => {
  assert.ok(importsOf(src('store.ts')).specifiers.includes('node:sqlite'));
  assert.ok([...walkImports(src('cli.ts')).keys()].includes(src('store.ts')));
  // It also reads the forms the modules under src/read do not use today.
  const d = tmp('imports');
  writeFileSync(join(d, 'a.ts'), [
    "export * from './b.ts';",
    "const c = await import('./c.ts');",
    "const d = require('node:sqlite');",
    "type E = import('./e.ts').E;",
    'const f = await import(name);',
  ].join('\n'));
  for (const f of ['b.ts', 'c.ts', 'e.ts']) writeFileSync(join(d, f), 'export {};\n');
  const mods = walkImports(join(d, 'a.ts'));
  assert.deepEqual([...mods.keys()].sort(), ['a.ts', 'b.ts', 'c.ts', 'e.ts'].map((f) => join(d, f)));
  assert.deepEqual(bareSpecifiers(mods), ['node:sqlite']);
  assert.equal(mods.get(join(d, 'a.ts'))?.opaque.length, 1);
});

test('[SEC MOD-4] only validate.ts builds paths: no other module under src/read imports join or resolve', () => {
  const files = readdirSync(src('read'), { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'));
  assert.ok(files.includes('index.ts') && files.includes('validate.ts'));
  for (const f of files.filter((x) => x !== 'validate.ts')) {
    const names = importsOf(src('read', f)).fromNodePath;
    assert.deepEqual(names.filter((n) => ['join', 'resolve', '*'].includes(n)), [], `src/read/${f}`);
  }
});

/**
 * Every runtime value src/read/index.ts exports, and why it cannot select a file. The UI server
 * imports only that file, so a path- or root-taking function there would let request input pick a
 * file. Adding an export means adding it here with its reason; a path-taking reader (readGraphJson,
 * readScoresFileAtPath, resolveIn, openIn, ...) belongs in its own module, not in this list.
 */
const FRONT_DOOR: Record<string, string> = {
  createReadApi: 'factory: roots come from src/paths.ts or the trusted caller; every method takes ids',
  isSnapshotId: 'validator: takes a value, reads nothing',
  isStateId: 'validator: takes a value, reads nothing',
  isTargetSlug: 'validator: takes a value, reads nothing',
  isScreenshotPath: 'validator: takes a value, reads nothing',
  isJobId: 'validator: takes a value, reads nothing',
  isCurvesName: 'validator: takes a value, reads nothing (curves names, SEC MOD-4)',
  JOB_ID_RE: 'constant: the job id pattern isJobId tests with, not a function',
  READ_API_VERSION: 'constant: the trace sentinel check-trace.mjs looks for (ui-read-lib-bridge), not a function',
  rankStates: 'pure: takes a ScoresFile already read, reads nothing',
  stateCoverage: 'pure: takes a state\'s explored/actionsCapped/depthCapped, reads nothing (the one coverage rule, ui-crawl-sets-list)',
  NotFoundError: 'error class',
  NoScoresError: 'error class (a NotFoundError for a truly absent scores.json, ui-crawl-sets-list)',
  isSetId: 'validator: takes a value, reads nothing (crawl set ids, SET_ID_RE; ui-crawl-sets-list)',
  UnsupportedScoresError: 'error class',
  CorruptJobError: 'error class',
  CheckpointTooLargeError: 'error class (a member checkpoint over the 64 MiB loadProgress cap, ui-crawl-progress)',
  UnsupportedFeaturesError: 'error class (features.json of another featuresVersion, feature-inventory)',
  UnsupportedWalkthroughsError: 'error class (walkthroughs.json of another walkthroughsVersion, crawl-mode-flows)',
  OverlayError: 'error class (an overlay.json that fails validation, target-overlay-cli)',
  UnsupportedOverlayError: 'error class (overlay.json of another overlayVersion, target-overlay-cli)',
  LEAF_REGISTRY: 'constant: a frozen copy of the leaf registry (families, units, scopes), not a function; reads nothing (ui-states-table)',
  familiesCounted: 'pure: takes a scored subject already read, reads nothing (the tree\'s "k of n families", ui-states-table)',
  leavesCounted: 'pure: takes a scored family already read, reads nothing (the tree\'s "k of n leaves", ui-states-table)',
  isFlowId: 'validator: takes a value, reads nothing (a declared flow slug or auto:<state id>; ui-flows)',
  flowTimingLabel: 'pure: takes a ScoresFile and a PathTiming already read, reads nothing (the relative/predicted seconds label, ui-flows)',
  ENGINE_B_SECONDS_KEY: 'constant: the key flowQuantiles ranks engine B\'s stored seconds under, not a function; reads nothing (ui-engine-ab)',
  isSuggestionId: 'validator: takes a value, reads nothing (a suggestion id, 16 lower-case hex; flows-accept-cli)',
};
/** The createReadApi() methods and the ids they take. */
const READ_API_METHODS: Record<string, string> = {
  listCrawlSets: 'no arguments (ui-crawl-sets-list; sets/ entries checked with isSetId, members with isSnapshotId)',
  listRuns: 'no arguments (ui-crawl-sets-list; listCrawlSets plus the snapshots outside them, one pass)',
  listSnapshots: 'no arguments',
  loadGraph: 'snapshot id',
  screenshotPath: 'snapshot id, state id',
  loadScreenshot: 'snapshot id, state id (resolved by screenshotPath, read through openIn; ui-state-detail)',
  loadJob: 'job id',
  listJobs: 'only { active?: boolean }',
  loadScores: 'snapshot id, { curves: a validated curves name | current | none }',
  listCurves: 'no arguments',
  loadCurves: 'curves name (isCurvesName)',
  loadFeatures: 'snapshot id (isSnapshotId; features.json read through openIn, feature-inventory)',
  loadWalkthroughs: 'snapshot id (isSnapshotId; walkthroughs.json read through openIn, crawl-mode-flows)',
  loadOverlay: 'target (isTargetSlug before any path is built; ARIADNE_HOME/targets/<target>/overlay.json read through openIn, target-overlay-cli)',
  leafQuantiles: 'crawl set id (isSetId; set.json and member scores.json read through openIn), { viewportClass, scope } checked against fixed lists (ui-states-table)',
  flowQuantiles: 'crawl set id (isSetId; set.json and member scores.json read through openIn), { viewportClass } checked against a fixed list (ui-flows; engine B seconds added by ui-engine-ab)',
  loadSetViewports: 'crawl set id (isSetId; set.json read through openIn), no member graph read (ui-states-table)',
  sameRoute: 'crawl set id, snapshot id, state id (isSetId, isSnapshotId, isStateId before any read; set.json, member graphs and scores-set.json read through openIn; ui-viewport-switcher)',
  loadSetScores: 'crawl set id (isSetId; set.json, then scores-set.json read through openIn and validated; ui-app-overview)',
  loadQueue: 'no arguments (ui-crawl-progress; queue and status files under ARIADNE_HOME checked with isJobId, read through openIn)',
  loadProgress: 'run directory id (isSnapshotId; checkpoint.json read through openIn, bounded; ui-crawl-progress)',
  loadSuggestions: 'crawl set id only (isSetId before any path is built; set.json and each member\'s suggestions.json read through openIn, an escaping member skipped; the overlay by the manifest\'s target slug; flows-accept-cli)',
  loadRunQuality: 'snapshot id (isSnapshotId before any path is built; findings.json and judged.json read through openIn; viewer-findings)',
};

test('[SEC MOD-4] src/read/index.ts exports nothing that takes a path or a root: its exports are exactly the allowlist', () => {
  assert.deepEqual(Object.keys(readLib).sort(), Object.keys(FRONT_DOOR).sort());
  for (const name of ['readGraphJson', 'readScoresFileAtPath', 'scoresStalenessAtPath', 'resolveIn', 'openIn', 'readTextIn', 'readBytesIn']) {
    assert.ok(!(name in readLib), `${name} is not exported from src/read/index.ts`);
  }
  const root = join(tmp('front-door'), 'runs');
  const methods = createReadApi({ runsRoot: root, home: join(root, '..', 'home') });
  assert.deepEqual(Object.keys(methods).sort(), Object.keys(READ_API_METHODS).sort());
  // The id-taking methods refuse a path where an id goes.
  for (const p of ['/etc/passwd', '../x', REPO]) {
    assert.throws(() => methods.loadGraph(p), isNotFound, p);
    assert.throws(() => methods.screenshotPath(p, hex(1)), isNotFound, p);
    assert.equal(methods.loadJob(p), null, p);
    assert.throws(() => methods.loadFeatures(p), isNotFound, p);
    assert.throws(() => methods.loadWalkthroughs(p), isNotFound, p);
    assert.throws(() => methods.loadOverlay(p), isNotFound, p);
    assert.throws(() => methods.sameRoute(p, 'snap-a', hex(1)), isNotFound, p);
    assert.throws(() => methods.sameRoute('x-signed-out-set-20261121T000000Z', p, hex(1)), isNotFound, p);
    assert.throws(() => methods.loadSuggestions(p), isNotFound, p);
    assert.throws(() => methods.loadRunQuality(p), isNotFound, p);
  }
  // The validators accept no path, and rankStates is given a value, not a file.
  for (const p of ['/etc/passwd', '../x', 'a/b']) {
    assert.equal(readLib.isSnapshotId(p) || readLib.isStateId(p) || readLib.isTargetSlug(p) || readLib.isJobId(p) || readLib.isCurvesName(p) || readLib.isSetId(p) || readLib.isSuggestionId(p), false, p);
  }
  assert.equal(readLib.isScreenshotPath('/etc/passwd'), false);
});

// ---------- AC2: the function moved ----------

test('src/store.ts re-exports the same readGraphJson, and graph-json.ts imports only node:fs and ../model.ts', () => {
  assert.equal(readGraphJsonFromStore, readGraphJson);
  assert.deepEqual([...new Set(importsOf(src('read', 'graph-json.ts')).specifiers)].sort(), ['../model.ts', 'node:fs']);
  assert.doesNotMatch(readFileSync(src('store.ts'), 'utf8'), /function readGraphJson/);
});

test('readGraphJson from src/store.ts still rejects every schemaVersion other than 2', () => {
  const d = tmp('version');
  const g = sampleGraph();
  writeGraphJson(g, join(d, 'ok.json'));
  assert.deepEqual(readGraphJsonFromStore(join(d, 'ok.json')), g);
  assert.equal(SCHEMA_VERSION, 2);
  for (const v of [1, 999]) {
    writeGraphJson(graph('x', { schemaVersion: v }), join(d, `v${v}.json`));
    assert.throws(() => readGraphJsonFromStore(join(d, `v${v}.json`)), /schemaVersion/, `version ${v}`);
  }
});

// ---------- AC3: listSnapshots ----------

test('listSnapshots returns exactly the v2 snapshots, newest first', () => {
  const root = join(tmp('list'), 'runs');
  finished(root, graph('snap-old', { startedAt: '2026-11-10T00:00:00Z' }));
  finished(root, graph('snap-new', { startedAt: '2026-11-18T00:00:00Z' }));
  running(root, graph('snap-run', { startedAt: '2026-11-15T00:00:00Z', status: 'running', finishedAt: null }));
  finished(root, graph('snap-v1', { schemaVersion: 1, startedAt: '2026-11-19T00:00:00Z' }));
  mkdirSync(join(root, 'snap-empty'));
  mkdirSync(join(root, 'sets', 'set-1'), { recursive: true });
  writeFileSync(join(root, 'sets', 'set-1', 'set.json'), '{}');
  writeFileSync(join(root, 'notes.txt'), 'a file, not a run directory');
  mkdirSync(join(root, 'snap-corrupt'));
  writeFileSync(join(root, 'snap-corrupt', 'graph.json'), '{ not json');

  const list = api(root).listSnapshots();
  assert.deepEqual(list.map((s) => s.id), ['snap-new', 'snap-run', 'snap-old']);
  assert.deepEqual(list.map((s) => s.status), ['complete', 'running', 'complete']);
  // Corruption is skipped by the list and thrown, as itself, by loadGraph.
  assert.throws(() => api(root).loadGraph('snap-corrupt'), (e: unknown) => e instanceof SyntaxError);
});

/** Compile-time: SnapshotSummary has exactly the C11 keys (a missing or extra key fails the typecheck). */
const SNAPSHOT_SUMMARY_KEYS: Record<keyof SnapshotSummary, true> = {
  id: true, target: true, role: true, viewportName: true, viewportClass: true, crawlSet: true, status: true,
  states: true, edges: true, coverage: true, chunksCompleted: true, scores: true,
};
/** Compile-time: what createReadApi() returns is part of ReadApi, with ReadApi's signatures. */
const FACTORY_RETURNS_READ_API: () => Pick<ReadApi, 'listSnapshots' | 'loadGraph' | 'screenshotPath'> = createReadApi;

test('a SnapshotSummary has the C11 shape, with the one coverage rule', () => {
  const root = join(tmp('shape'), 'runs');
  const states = [
    state(hex(1), { explored: false }),
    state(hex(2), { explored: true, actionsCapped: 3 }),
    state(hex(3), { explored: true, depthCapped: true }),
    state(hex(4), { explored: true }),
    state(hex(5), { explored: true }),
    // Not explored wins over the caps: unexplored, not partial.
    state(hex(6), { explored: false, actionsCapped: 2, depthCapped: true }),
  ];
  const g = graph('snap-shape', {
    target: 'flayr', role: 'trial', crawlSet: 'set-1', status: 'budget-exhausted',
    viewport: { name: 'phone', width: 390, height: 844, isMobile: true, hasTouch: true, class: 'mobile' },
  }, states);
  finished(root, g);

  const expected: SnapshotSummary = {
    id: 'snap-shape', target: 'flayr', role: 'trial', viewportName: 'phone', viewportClass: 'mobile', crawlSet: 'set-1',
    status: 'budget-exhausted', states: 6, edges: 2, coverage: { complete: 2, partial: 2, unexplored: 2 },
    chunksCompleted: 0, scores: { present: false, stale: null },
  };
  const [summary] = api(root).listSnapshots();
  assert.deepEqual(summary, expected);
  assert.deepEqual(Object.keys(summary).sort(), Object.keys(SNAPSHOT_SUMMARY_KEYS).sort());
  assert.equal(FACTORY_RETURNS_READ_API, createReadApi);
});

test('scores.present follows scores.json, and a running snapshot is summarised from its checkpoint', () => {
  const root = join(tmp('scores'), 'runs');
  const done = finished(root, graph('snap-scored', { startedAt: '2026-11-18T00:00:00Z' }));
  writeFileSync(join(done, 'scores.json'), '{}');
  running(root, graph('snap-run', { startedAt: '2026-11-17T00:00:00Z', status: 'running', finishedAt: null, crawlSet: null }));

  const [scored, run] = api(root).listSnapshots();
  assert.deepEqual(scored.scores, { present: true, stale: null });
  assert.deepEqual(
    { id: run.id, status: run.status, states: run.states, edges: run.edges, crawlSet: run.crawlSet, scores: run.scores },
    { id: 'snap-run', status: 'running', states: 2, edges: 2, crawlSet: null, scores: { present: false, stale: null } },
  );
});

test('a runs root that does not exist lists nothing', () => {
  assert.deepEqual(api(join(tmp('none'), 'runs')).listSnapshots(), []);
});

// ---------- AC4: loadGraph ----------

test('loadGraph returns graph.json for a finished snapshot and the checkpoint graph for a running one', () => {
  const root = join(tmp('load'), 'runs');
  const done = graph('snap-a');
  const run = graph('snap-run', { status: 'running', finishedAt: null });
  finished(root, done);
  running(root, run);
  assert.deepEqual(api(root).loadGraph('snap-a'), done);
  assert.deepEqual(api(root).loadGraph('snap-run'), run);
});

test('graph.json wins over checkpoint.json: a resumed crawl shows its last finished graph until it stops again', () => {
  // A crawl writes graph.json only when it finishes or stops. After --resume the checkpoint moves
  // ahead of it, and the read library keeps serving graph.json: the graph of a snapshot is its last
  // finished one. The live state of a running crawl is the job and checkpoint view, which a later
  // story owns (loadProgress and loadJob in C11, filled by ui-crawl-sets-list); it is not loadGraph.
  const root = join(tmp('precedence'), 'runs');
  const stopped = graph('snap-resumed', { status: 'interrupted', stopReason: 'session-limit' });
  const dir = finished(root, stopped);
  const ahead = graph('snap-resumed', { status: 'running', finishedAt: null }, [state(hex(1)), state(hex(2)), state(hex(3))]);
  running(root, ahead);
  assert.deepEqual(readdirSync(dir).sort(), ['checkpoint.json', 'graph.json']);

  assert.deepEqual(api(root).loadGraph('snap-resumed'), stopped);
  const [summary] = api(root).listSnapshots();
  assert.deepEqual({ status: summary.status, states: summary.states }, { status: 'interrupted', states: 2 });
});

test('loadGraph on another schema version throws the version error, from graph.json or from a checkpoint', () => {
  const root = join(tmp('load-v1'), 'runs');
  finished(root, graph('snap-v1', { schemaVersion: 1 }));
  running(root, graph('snap-run-v1', { schemaVersion: 1 }));
  for (const id of ['snap-v1', 'snap-run-v1']) {
    assert.throws(() => api(root).loadGraph(id), (e: unknown) => e instanceof Error && !isNotFound(e) && /schemaVersion/.test(e.message), id);
  }
});

test('loadGraph throws not-found for an unknown or malformed id and never reads outside the runs root', () => {
  const base = tmp('load-bad');
  const root = join(base, 'runs');
  finished(root, graph('snap-a'));
  mkdirSync(join(root, 'snap-empty'));
  // A valid graph beside the runs root: reachable only if an id is joined blindly.
  const planted = finished(base, graph('outside'));
  const ids: unknown[] = [
    'nope', 'snap-empty', '../outside', 'snap-a/../../outside', 'a/b', '..', '.', 'a..b', 'snap a', 'snap%2Fa', 'snap-a\0',
    'snap-a/graph.json', planted, '/etc', '', 'x'.repeat(202), undefined, null, 7, ['snap-a'],
    // Values that cannot be turned into a string still get not-found, not a TypeError.
    Object.create(null), Symbol('snap-a'), { toString() { throw new Error('toString was called'); } },
  ];
  ids.forEach((id, i) => {
    assert.throws(() => api(root).loadGraph(id as string), isNotFound, `id #${i}`);
  });
  assert.equal(api(root).loadGraph('snap-a').snapshot.id, 'snap-a');
});

// ---------- AC5: screenshotPath ----------

test('screenshotPath returns the absolute path of a stored screenshot under the snapshot directory', () => {
  const root = join(tmp('shot-ok'), 'runs');
  const dir = finished(root, graph('snap-a', {}, [state(hex(1), { screenshot: shot(hex(1)) }), state(hex(2), { screenshot: { ...shot(hex(2), `screens/${hex(2)}.png`), format: 'png' } })]));
  mkdirSync(join(dir, 'screens'));
  writeFileSync(join(dir, 'screens', `${hex(1)}.webp`), 'webp');
  writeFileSync(join(dir, 'screens', `${hex(2)}.png`), 'png');

  const p = api(root).screenshotPath('snap-a', hex(1));
  assert.equal(p, join(root, 'snap-a', 'screens', `${hex(1)}.webp`));
  assert.ok(isAbsolute(p));
  assert.equal(api(root).screenshotPath('snap-a', hex(2)), join(root, 'snap-a', 'screens', `${hex(2)}.png`));
});

test('screenshotPath throws for a stored path, a symlink or a state it cannot confine', () => {
  const base = tmp('shot-bad');
  const root = join(base, 'runs');
  const secret = join(base, 'outside.webp');
  writeFileSync(secret, 'outside the runs root');
  mkdirSync(join(base, 'outside-screens'));
  writeFileSync(join(base, 'outside-screens', `${hex(1)}.webp`), 'outside the runs root');

  const other = finished(root, graph('snap-b', {}, [state(hex(1), { screenshot: shot(hex(1)) })]));
  mkdirSync(join(other, 'screens'));
  writeFileSync(join(other, 'screens', `${hex(1)}.webp`), 'another snapshot');

  const cases: [string, Screenshot | null][] = [
    ["'../' into another snapshot of the same runs root", shot(hex(1), `../snap-b/screens/${hex(1)}.webp`)],
    ["'..' segments that leave the runs root", shot(hex(2), 'screens/../../../outside.webp')],
    ['an absolute path outside the runs root', shot(hex(3), secret)],
    ['an absolute path inside the runs root', shot(hex(4), join(other, 'screens', `${hex(1)}.webp`))],
    ['a screens entry that is a symlink to a file outside the runs root', shot(hex(5))],
    ['a screens entry that is a symlink into another snapshot', shot(hex(6))],
    ['no screenshot', null],
    ['a stored file that does not exist', shot(hex(8))],
    ['a stored path that is a directory', shot(hex(9), 'screens')],
    ['an empty stored path', shot(hex(10), '')],
    ["a '..' segment that stays inside the snapshot, to a file that exists", shot(hex(11), `screens/../screens/${hex(100)}.webp`)],
    // Files of the snapshot that exist but are not screenshots.
    ['graph.json', shot(hex(12), 'graph.json')],
    ['checkpoint.json', shot(hex(13), 'checkpoint.json')],
    ['a file in screens/ that is not an image', shot(hex(14), 'screens/notes.txt')],
    ['an image outside screens/', shot(hex(15), 'other/shot.webp')],
    ['an image in a directory below screens/', shot(hex(16), 'screens/deep/shot.webp')],
    ['an image at the top of the snapshot', shot(hex(17), 'shot.png')],
  ];
  const states = cases.map(([, screenshot], i) => state(hex(i + 1), { screenshot }));
  const dir = finished(root, graph('snap-a', {}, [...states, state(hex(100), { screenshot: shot(hex(100)) })]));
  mkdirSync(join(dir, 'screens'));
  symlinkSync(secret, join(dir, 'screens', `${hex(5)}.webp`));
  symlinkSync(join(other, 'screens', `${hex(1)}.webp`), join(dir, 'screens', `${hex(6)}.webp`));
  writeFileSync(join(dir, 'screens', `${hex(100)}.webp`), 'webp');
  writeFileSync(join(dir, 'checkpoint.json'), JSON.stringify({ graph: graph('snap-a'), queue: [], sigParts: {} }));
  for (const f of ['screens/notes.txt', 'other/shot.webp', 'screens/deep/shot.webp', 'shot.png']) {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    writeFileSync(join(dir, f), 'exists');
  }

  cases.forEach(([name], i) => {
    assert.throws(() => api(root).screenshotPath('snap-a', hex(i + 1)), isNotFound, name);
  });
  // The control: the same snapshot serves a well-formed one.
  assert.equal(api(root).screenshotPath('snap-a', hex(100)), join(dir, 'screens', `${hex(100)}.webp`));

  // The whole screens directory is a symlink that leaves the runs root.
  const linked = finished(root, graph('snap-linkdir', {}, [state(hex(1), { screenshot: shot(hex(1)) })]));
  symlinkSync(join(base, 'outside-screens'), join(linked, 'screens'));
  assert.throws(() => api(root).screenshotPath('snap-linkdir', hex(1)), isNotFound, 'symlinked screens directory');
});

test('screenshotPath validates both ids', () => {
  const base = tmp('shot-ids');
  const root = join(base, 'runs');
  // 'home' and the upper-case id are states of the graph with a screenshot file that exists: only
  // the state-id rule refuses them.
  const notHex = ['home', 'ABCDEF0123456789'];
  const dir = finished(root, graph('snap-a', {}, [hex(1), ...notHex].map((id) => state(id, { screenshot: shot(id) }))));
  mkdirSync(join(dir, 'screens'));
  for (const id of [hex(1), ...notHex]) writeFileSync(join(dir, 'screens', `${id}.webp`), 'webp');
  assert.equal(api(root).screenshotPath('snap-a', hex(1)), join(dir, 'screens', `${hex(1)}.webp`));
  const outside = finished(base, graph('outside', {}, [state(hex(1), { screenshot: shot(hex(1)) })]));
  mkdirSync(join(outside, 'screens'));
  writeFileSync(join(outside, 'screens', `${hex(1)}.webp`), 'outside');

  const bad: [unknown, unknown][] = [
    ['../outside', hex(1)], [outside, hex(1)], ['nope', hex(1)], ['', hex(1)],
    ['snap-a', '../../outside/screens/x'], ['snap-a', 'home'], ['snap-a', 'ABCDEF0123456789'], ['snap-a', hex(2)], ['snap-a', ''],
    ['snap-a', undefined], ['snap-a', Object.create(null)], [Object.create(null), hex(1)],
  ];
  bad.forEach(([snapshotId, stateId], i) => {
    assert.throws(() => api(root).screenshotPath(snapshotId as string, stateId as string), isNotFound, `pair #${i}`);
  });
});

// ---------- AC6: roots ----------

test('createReadApi() with no arguments reads ARIADNE_RUNS', () => {
  const root = join(tmp('env'), 'runs');
  finished(root, graph('snap-env'));
  withEnv({ ARIADNE_RUNS: root }, () => {
    assert.deepEqual(createReadApi().listSnapshots().map((s) => s.id), ['snap-env']);
    assert.equal(createReadApi().loadGraph('snap-env').snapshot.id, 'snap-env');
  });
});

test('without ARIADNE_RUNS, createReadApi() uses runsRoot(): ./runs', () => {
  const cwd = tmp('cwd');
  finished(join(cwd, 'runs'), graph('snap-cwd'));
  const before = process.cwd();
  try {
    process.chdir(cwd);
    withEnv({ ARIADNE_RUNS: undefined }, () => {
      assert.equal(runsRoot(), join(process.cwd(), 'runs'));
      assert.deepEqual(createReadApi().listSnapshots().map((s) => s.id), ['snap-cwd']);
      assert.deepEqual(
        createReadApi({ runsRoot: runsRoot(), home: ariadneHome() }).listSnapshots(),
        createReadApi().listSnapshots(),
      );
      // A relative root given from code resolves against the working directory.
      assert.deepEqual(createReadApi({ runsRoot: 'runs', home: 'home' }).listSnapshots().map((s) => s.id), ['snap-cwd']);
    });
  } finally {
    process.chdir(before);
  }
});

test('request input never selects the root: no function takes one, and a path passed as an id is refused', () => {
  const base = tmp('root-input');
  const root = join(base, 'runs');
  finished(root, graph('snap-a'));
  const elsewhere = join(base, 'elsewhere');
  finished(elsewhere, graph('snap-b'));
  const a = api(root);
  assert.deepEqual(Object.keys(a).sort(), [
    'flowQuantiles', 'leafQuantiles', 'listCrawlSets', 'listCurves', 'listJobs', 'listRuns', 'listSnapshots', 'loadCurves', 'loadFeatures', 'loadGraph', 'loadJob',
    'loadOverlay', 'loadProgress', 'loadQueue', 'loadRunQuality', 'loadScores', 'loadScreenshot', 'loadSetScores', 'loadSetViewports', 'loadSuggestions', 'loadWalkthroughs', 'sameRoute',
    'screenshotPath',
  ]);
  assert.equal(a.listSnapshots.length, 0);
  assert.equal(a.listCrawlSets.length, 0);
  assert.equal(a.listRuns.length, 0);
  // listCrawlSets ignores extra arguments too: a root slipped in still lists this runs root's sets/.
  assert.deepEqual((a.listCrawlSets as (...x: unknown[]) => unknown[])(elsewhere), []);
  // The curves functions take a name or nothing; ARIADNE_HOME/curves comes from createReadApi().
  assert.deepEqual([a.listCurves.length, a.loadCurves.length, a.loadScores.length], [0, 1, 2]);
  // The jobs functions take an id or options, never a root: ARIADNE_HOME comes from createReadApi().
  assert.equal(a.loadJob.length, 1);
  assert.equal(a.listJobs.length, 1);
  // Arguments beyond the declared ones are ignored, so a root cannot be slipped in.
  assert.deepEqual((a.listSnapshots as (...x: unknown[]) => SnapshotSummary[])(elsewhere).map((s) => s.id), ['snap-a']);
  for (const id of [join(elsewhere, 'snap-b'), '../elsewhere/snap-b', 'elsewhere/snap-b']) {
    assert.throws(() => a.loadGraph(id), isNotFound, id);
    assert.throws(() => a.loadFeatures(id), isNotFound, id);
    assert.throws(() => a.loadWalkthroughs(id), isNotFound, id);
  }
  // loadFeatures and loadWalkthroughs take a snapshot id only.
  assert.equal(a.loadFeatures.length, 1);
  assert.equal(a.loadWalkthroughs.length, 1);
  // The crawl set functions take a set id (and options), never a root or a path (ui-states-table).
  assert.deepEqual([a.leafQuantiles.length, a.loadSetViewports.length, a.flowQuantiles.length, a.loadSuggestions.length], [2, 1, 2, 1]);
  for (const id of [join(elsewhere, 'sets', 'x-signed-out-set-20261121T000000Z'), '../elsewhere/sets/x-signed-out-set-20261121T000000Z']) {
    assert.throws(() => a.leafQuantiles(id, { viewportClass: 'desktop', scope: 'page' }), isNotFound, id);
    assert.throws(() => a.loadSetViewports(id), isNotFound, id);
    assert.throws(() => a.flowQuantiles(id, { viewportClass: 'desktop' }), isNotFound, id);
    assert.throws(() => a.loadSuggestions(id), isNotFound, id);
  }
});

// ---------- AC8 [SEC MOD-4]: one validation and confinement mechanism ----------

test('[SEC MOD-4] one validator per kind: isSnapshotId, isStateId, isScreenshotPath, isTargetSlug', () => {
  assert.equal(isSnapshotIdFromIndex, isSnapshotId, 'index.ts re-exports the validator');
  for (const ok of ['flayr-signed-out-desktop-20261116T000000Z', 'a', 'A.b_c-1', '0', 'x'.repeat(201)]) assert.ok(isSnapshotId(ok), ok);
  for (const bad of ['.hidden', '-x', '_x', '..', '.', 'a..b', 'a/b', 'a\\b', 'a b', 'a\n', 'a\0', 'é', '', 'x'.repeat(202), undefined, null, 1, ['a'], {}]) {
    assert.ok(!isSnapshotId(bad), JSON.stringify(bad));
  }
  assert.ok(isStateId('0123456789abcdef'));
  for (const bad of ['a', '0123456789abcde', '0123456789abcdef0', '0123456789ABCDEF', '0123456789abcdeg', '../0123456789abc', '0123456789abcdef\n', '', undefined, 1]) {
    assert.ok(!isStateId(bad), JSON.stringify(bad));
  }
  for (const ok of [`screens/${hex(1)}.webp`, `screens/${hex(1)}.png`, 'screens/a.b-c_d.png']) assert.ok(isScreenshotPath(ok), ok);
  for (const bad of [
    'graph.json', 'checkpoint.json', 'screens', 'screens/', 'screens/x', 'screens/x.txt', 'screens/x.webp.txt', 'screens/x.WEBP', 'screens/x.jpg',
    'screens/.webp', 'screens/.x.webp', 'screens/a/b.webp', 'screens/../x.webp', 'screens\\x.webp', '/screens/x.webp', './screens/x.webp',
    'Screens/x.webp', 'other/x.webp', 'x.webp', 'screens/x.webp\n', 'screens/x.webp\0', '', undefined, null, 1,
  ]) {
    assert.ok(!isScreenshotPath(bad), JSON.stringify(bad));
  }
  for (const ok of ['flayr', 'my-app-2', '0']) assert.ok(isTargetSlug(ok), ok);
  for (const bad of ['Flayr', '-x', 'a_b', 'a/b', 'a.b', '..', '', 'x'.repeat(65), undefined, 1]) assert.ok(!isTargetSlug(bad), JSON.stringify(bad));
  // Curves names (metric-tree-rollup): one validator, shared by the read library and the curves store.
  assert.equal(readLib.isCurvesName, isCurvesNameFromStore, 'curves-store re-exports the same validator');
  for (const ok of ['scoring-curves@0', 'scoring-curves@12', 'scoring-curves@0-test']) assert.ok(readLib.isCurvesName(ok), ok);
  for (const bad of ['../x', 'scoring-curves@', 'scoring-curves@1-', 'scoring-curves@1-Test', 'scoring-curves@1/x', '/etc/passwd', 'current', 'none', 'scoring-curves@1\n', '', undefined, 1]) {
    assert.ok(!readLib.isCurvesName(bad), JSON.stringify(bad));
  }
});

test('[SEC MOD-4] resolveIn confines what it joins', () => {
  const base = tmp('resolve-in');
  const root = join(base, 'root');
  mkdirSync(join(root, 'a'), { recursive: true });
  mkdirSync(join(base, 'outside'));
  symlinkSync(join(base, 'outside'), join(root, 'link'));
  assert.equal(resolveIn(root), root);
  assert.equal(resolveIn(root, 'a', 'b.json'), join(root, 'a', 'b.json'));
  assert.equal(resolveIn(root, 'not-there-yet', 'x'), join(root, 'not-there-yet', 'x'));
  for (const parts of [['..', 'x'], ['a', '..', '..', 'outside'], ['link', 'x'], ['link']]) {
    assert.throws(() => resolveIn(root, ...parts), PathEscapeError, parts.join('/'));
  }
});

test('[SEC MOD-4] a symlinked snapshot directory, sets directory, graph.json or checkpoint.json that leaves the runs root is skipped and not found', () => {
  const base = tmp('symlinks');
  const root = join(base, 'runs');
  const outside = join(base, 'outside');
  finished(root, graph('snap-ok'));
  // Each target is a valid v2 snapshot, so only confinement keeps it out.
  const extDir = finished(outside, graph('snap-ext'));
  const extSets = finished(outside, graph('sets'), 'sets-ext');
  const extCheckpointDir = running(outside, graph('snap-cp', { status: 'running', finishedAt: null }), 'cp-ext');

  symlinkSync(extDir, join(root, 'snap-linkdir'));
  symlinkSync(extSets, join(root, 'sets'));
  mkdirSync(join(root, 'snap-gj'));
  symlinkSync(join(extDir, 'graph.json'), join(root, 'snap-gj', 'graph.json'));
  // A real checkpoint beside the planted graph.json does not rescue the directory.
  writeFileSync(join(root, 'snap-gj', 'checkpoint.json'), JSON.stringify({ graph: graph('snap-gj'), queue: [], sigParts: {} }));
  mkdirSync(join(root, 'snap-cp'));
  symlinkSync(join(extCheckpointDir, 'checkpoint.json'), join(root, 'snap-cp', 'checkpoint.json'));
  // A link whose target does not exist.
  symlinkSync(join(outside, 'gone'), join(root, 'snap-dangling'));

  const a = api(root);
  assert.deepEqual(a.listSnapshots().map((s) => s.id), ['snap-ok']);
  for (const id of ['snap-linkdir', 'sets', 'snap-gj', 'snap-cp', 'snap-dangling']) {
    assert.throws(() => a.loadGraph(id), isNotFound, id);
  }
  // The same files are readable when they are really inside the runs root.
  assert.equal(readGraphJson(join(extDir, 'graph.json')).snapshot.id, 'snap-ext');
});

test('[SEC MOD-4] a symlinked run directory inside the runs root is refused: no alias is listed, and a link to "." is not a snapshot', () => {
  const root = join(tmp('alias'), 'runs');
  const real = finished(root, graph('snap-ok'));
  symlinkSync(real, join(root, 'snap-alias'));
  symlinkSync('snap-ok', join(root, 'snap-relative-alias'));
  // A graph.json at the top of the runs root, so a link to "." would find a graph if it were followed.
  writeGraphJson(graph('dot'), join(root, 'graph.json'));
  symlinkSync('.', join(root, 'dot'));
  // A graph.json that is a link to a real one in the same runs root.
  mkdirSync(join(root, 'snap-filelink'));
  symlinkSync(join(real, 'graph.json'), join(root, 'snap-filelink', 'graph.json'));

  const a = api(root);
  assert.deepEqual(a.listSnapshots().map((s) => s.id), ['snap-ok'], 'listed once, under its own name');
  for (const id of ['snap-alias', 'snap-relative-alias', 'dot', 'snap-filelink']) assert.throws(() => a.loadGraph(id), isNotFound, id);
  assert.equal(a.loadGraph('snap-ok').snapshot.id, 'snap-ok');
});

test('[SEC MOD-4] the runs root itself may be reached through a symlink', () => {
  const base = tmp('root-link');
  finished(join(base, 'real-runs'), graph('snap-a'));
  symlinkSync(join(base, 'real-runs'), join(base, 'runs'));
  const a = api(join(base, 'runs'));
  assert.deepEqual(a.listSnapshots().map((s) => s.id), ['snap-a']);
  assert.equal(a.loadGraph('snap-a').snapshot.id, 'snap-a');
});

/**
 * Runs `fn` with fs.openSync wrapped, so a test can change the file system at the one moment a
 * check-then-open race needs: after the library has checked a path and before (or after) it opens
 * it. The modules under src/read see the wrapper through their own `import { openSync }`.
 */
function withOpenHook<T>(hook: { before?: (path: string) => void; after?: (path: string) => void }, fn: () => T): T {
  const real = fs.openSync;
  fs.openSync = (...args: Parameters<typeof fs.openSync>): number => {
    hook.before?.(String(args[0]));
    const fd = real(...args);
    hook.after?.(String(args[0]));
    return fd;
  };
  syncBuiltinESMExports();
  try {
    return fn();
  } finally {
    fs.openSync = real;
    syncBuiltinESMExports();
  }
}

test('[SEC MOD-4] a symlink swapped in between the path check and the open is refused: the descriptor is verified', () => {
  const base = tmp('swap');
  const root = join(base, 'runs');
  const outside = finished(base, graph('outside', {}, [state(hex(1), { screenshot: shot(hex(1)) })]));
  mkdirSync(join(outside, 'screens'));
  writeFileSync(join(outside, 'screens', `${hex(1)}.webp`), 'outside');
  let n = 0;
  const fresh = (): string => {
    const id = `snap-${++n}`;
    const dir = finished(root, graph(id, {}, [state(hex(1), { screenshot: shot(hex(1)) })]));
    mkdirSync(join(dir, 'screens'));
    writeFileSync(join(dir, 'screens', `${hex(1)}.webp`), 'inside');
    return id;
  };
  /** Replaces `path` (a file or a directory under the runs root) by a link to `target`; returns the undo. */
  const swap = (path: string, target: string): (() => void) => {
    const kept = `${path}.kept`;
    renameSync(path, kept);
    symlinkSync(target, path);
    return () => {
      rmSync(path);
      renameSync(kept, path);
    };
  };
  let fired = 0;
  const once = (suffix: string, act: () => void) => (path: string): void => {
    if (path.endsWith(suffix) && fired === 0) {
      fired++;
      act();
    }
  };

  // 1. The run directory becomes a link to a directory outside, just before graph.json is opened.
  let id = fresh();
  let opened = withOpenHook({ before: once('graph.json', () => swap(join(root, id), outside)) }, () => {
    assert.throws(() => api(root).loadGraph(id), isNotFound, 'run directory swapped');
    return fired;
  });
  assert.equal(opened, 1, 'the swap happened inside loadGraph, after its path check');

  // 2. graph.json itself becomes a link to a graph outside.
  id = fresh();
  fired = 0;
  withOpenHook({ before: once('graph.json', () => swap(join(root, id, 'graph.json'), join(outside, 'graph.json'))) }, () => {
    assert.throws(() => api(root).loadGraph(id), isNotFound, 'graph.json swapped');
  });
  assert.equal(fired, 1);

  // 3. Flip and flip back: the link is there only while the file is opened, so the path looks
  //    clean again afterwards. Only the descriptor shows that another file was opened.
  id = fresh();
  fired = 0;
  let undo = (): void => {};
  withOpenHook({
    before: once('graph.json', () => { undo = swap(join(root, id), outside); }),
    after: (path) => {
      if (path.endsWith('graph.json') && fired === 1) {
        fired++;
        undo();
      }
    },
  }, () => {
    assert.throws(() => api(root).loadGraph(id), isNotFound, 'flip and flip back');
  });
  assert.equal(fired, 2);
  assert.equal(api(root).loadGraph(id).snapshot.id, id, 'the snapshot is intact and readable afterwards');

  // 4. The same for listSnapshots (the swapped snapshot is skipped) and for screenshotPath (screens/ swapped).
  id = fresh();
  fired = 0;
  withOpenHook({ before: once(join(id, 'graph.json'), () => swap(join(root, id), outside)) }, () => {
    assert.ok(!api(root).listSnapshots().some((s) => s.id === id || s.id === 'outside'), 'skipped by the list');
  });
  assert.equal(fired, 1);
  id = fresh();
  fired = 0;
  withOpenHook({ before: once('.webp', () => swap(join(root, id, 'screens'), join(outside, 'screens'))) }, () => {
    assert.throws(() => api(root).screenshotPath(id, hex(1)), isNotFound, 'screens directory swapped');
  });
  assert.equal(fired, 1);

  // Without a swap the hook changes nothing.
  id = fresh();
  withOpenHook({}, () => assert.equal(api(root).loadGraph(id).snapshot.id, id));
});

test('[SEC MOD-4] assertOpenedIn and openIn refuse a descriptor that is not the file at that place under the root', () => {
  const base = tmp('opened');
  const root = join(base, 'root');
  mkdirSync(join(root, 'a'), { recursive: true });
  mkdirSync(join(base, 'outside'));
  writeFileSync(join(root, 'a', 'f.json'), 'inside');
  writeFileSync(join(root, 'a', 'g.json'), 'inside too');
  writeFileSync(join(base, 'outside', 'f.json'), 'outside');
  symlinkSync(join(root, 'a'), join(root, 'alias'));

  const withFd = (path: string, check: (fd: number) => void): void => {
    const fd = openSync(path, 'r');
    try {
      check(fd);
    } finally {
      closeSync(fd);
    }
  };
  withFd(join(root, 'a', 'f.json'), (fd) => assertOpenedIn(fd, root, 'a', 'f.json'));
  // The descriptor of an outside file, of another inside file, and of the right file reached through an alias.
  withFd(join(base, 'outside', 'f.json'), (fd) => assert.throws(() => assertOpenedIn(fd, root, 'a', 'f.json'), PathEscapeError));
  withFd(join(root, 'a', 'g.json'), (fd) => assert.throws(() => assertOpenedIn(fd, root, 'a', 'f.json'), PathEscapeError));
  withFd(join(root, 'alias', 'f.json'), (fd) => assert.throws(() => assertOpenedIn(fd, root, 'alias', 'f.json'), PathEscapeError));
  withFd(join(root, 'a', 'f.json'), (fd) => assert.throws(() => assertOpenedIn(fd, root, 'a', 'missing.json'), PathEscapeError));

  assert.equal(readTextIn(root, 'a', 'f.json'), 'inside');
  assert.equal(readTextIn(root, 'a', 'missing.json'), null);
  assert.equal(readTextIn(root, 'missing', 'f.json'), null);
  assert.equal(readTextIn(root, 'a'), null, 'a directory is not a file');
  assert.throws(() => readTextIn(root, 'alias', 'f.json'), PathEscapeError);
  assert.throws(() => readTextIn(root, '..', 'outside', 'f.json'), PathEscapeError);
  assert.ok(isFileIn(root, 'a', 'f.json') && !isFileIn(root, 'a') && !isFileIn(root, 'a', 'missing.json'));
  // A FIFO is not a file, and opening it does not wait for a writer.
  assert.equal(spawnSync('mkfifo', [join(root, 'a', 'pipe.json')]).status, 0);
  assert.equal(openIn(root, 'a', 'pipe.json'), null);
});

test('[SEC MOD-4] scores.json that is a symlink out of the runs root does not count as present', () => {
  const base = tmp('scores-link');
  const root = join(base, 'runs');
  const dir = finished(root, graph('snap-a'));
  writeFileSync(join(base, 'scores.json'), '{}');
  symlinkSync(join(base, 'scores.json'), join(dir, 'scores.json'));
  assert.deepEqual(api(root).listSnapshots().map((s) => [s.id, s.scores.present]), [['snap-a', false]]);
});

test("[SEC MOD-4] snapshot ids start with an alphanumeric character: '.hidden', '-x' and '..' are rejected", () => {
  const root = join(tmp('leading'), 'runs');
  finished(root, graph('snap-ok'));
  finished(root, graph('.hidden'));
  finished(root, graph('-x'));
  const a = api(root);
  assert.deepEqual(a.listSnapshots().map((s) => s.id), ['snap-ok']);
  for (const id of ['.hidden', '-x', '..']) assert.throws(() => a.loadGraph(id), isNotFound, id);
});

/**
 * One hostile-input row (at least) per ReadApi function that takes an id, a name or a path. Each
 * row runs against HOSTILE_ROOT below and must throw not-found, or return null when the row says
 * `refusal: 'null'` (loaders whose contract returns null for a missing item, such as loadJob). A
 * story that adds a loader adds its rows here; the guard test fails until it does.
 */
const JOB_LINK_ID = '20261120T000000Z-link';
const JOB_OK_ID = '20261120T000000Z-ok01';
const CURVES_LINK = 'scoring-curves@9-link';
/** A well-formed crawl set holding snap-a, and one whose directory is a symlink out of the runs root. */
const SET_OK_ID = 'hostile-signed-out-set-20261121T000000Z';
const SET_LINK_ID = 'linked-signed-out-set-20261121T000000Z';
/** A crawl set in the runs root whose member, snap-link, is a run directory symlinked out of it (ui-viewport-switcher). */
const SET_MEMBER_LINK_ID = 'mlink-signed-out-set-20261121T000000Z';
const Q_OPTS = { viewportClass: 'desktop', scope: 'page' };

/** A valid set.json (C10) for `id` with one desktop member `snapshotId`. */
function setManifest(id: string, snapshotId: string): string {
  return JSON.stringify({
    setVersion: 1, id, target: id.split('-')[0], role: 'signed-out', mode: 'bounded', configPath: 'c.json', configHash: 'x',
    createdAt: '2026-11-21T00:00:00Z', status: 'complete', breakpoints: null,
    viewports: [{ name: 'desktop', class: 'desktop', width: 1440, height: 900, isMobile: false, hasTouch: false, source: 'preset' }],
    members: [{ viewportName: 'desktop', snapshotId, runDir: null, status: 'complete' }],
  });
}
const CURVES_FIXTURE = join(REPO, 'test', 'fixtures', 'curves', 'scoring-curves@0-test.json');

/** A minimal valid scores.json for `snapshotId` (one state, one items.controls value). */
function minimalScores(snapshotId: string): string {
  return JSON.stringify({
    scoresVersion: 1, snapshotId, crawlSet: null, viewportClass: 'desktop', graphHash: 'x', measureConfigHash: 'x',
    measureConfig: {}, measureVersion: 'measure@1', registryVersion: 1, measuredAt: '2026-11-21T00:00:00.000Z',
    states: { [hex(1)]: { route: '/', title: snapshotId, coverage: 'complete', leaves: { 'items.controls': { fold: { value: 9, status: 'ok', coverage: null, error: null } } } } },
    flows: {}, app: { leaves: {}, completenessByFeature: {} },
  });
}

/** A minimal valid walkthroughs.json for `snapshotId` (one reached, one not-found walkthrough). */
function minimalWalkthroughs(snapshotId: string, walkthroughsVersion: number = 1): string {
  return JSON.stringify({
    walkthroughsVersion, snapshotId,
    walkthroughs: [
      { flowId: 'publish-post', status: 'reached', reachedState: hex(1), path: [{ type: 'click', controlKey: 'link|Next|0', value: 'https://app.test/next' }], statesExplored: 3, fallbackUsed: false, featureId: '/a|a' },
      { flowId: 'lost', status: 'not-found', reachedState: null, path: [], statesExplored: 9, fallbackUsed: true, featureId: null },
    ],
  });
}

/** A minimal valid features.json for `snapshotId` (one feature, one unassigned state). */
function minimalFeatures(snapshotId: string, featuresVersion: number = 1): string {
  return JSON.stringify({
    featuresVersion, snapshotId, graphHash: 'x', derivedAt: '2026-11-21T00:00:00.000Z',
    features: [{ id: '/a|a', name: 'A', routePrefix: '/a', navLabel: 'A', states: [hex(1)], flows: [], coverage: { complete: 1, partial: 0, unexplored: 0, ratio: 1 } }],
    unassigned: [hex(2)],
  });
}

/** The test curves fixture renamed to `name` (rehashed), so that a refusal is never about the content. */
function curvesNamed(name: string): string {
  const f = JSON.parse(readFileSync(CURVES_FIXTURE, 'utf8'));
  f.name = name;
  f.version = Number(/@(\d+)/.exec(name)![1]);
  f.contentHash = contentHashOf(f);
  return JSON.stringify(f);
}
/** A valid overlay.json (C6) of `target` with one priority. */
function minimalOverlay(target: string): string {
  const o: Overlay = {
    overlayVersion: 1, target, updatedAt: '2026-11-23T00:00:00.000Z',
    priorities: [{ id: priorityId({ route: '/about*' }), match: { route: '/about*' }, weight: 10, source: 'cli', at: '2026-11-23T00:00:00.000Z' }],
    acceptedFlows: [], suggestionStatus: {},
  };
  return JSON.stringify(o);
}
/** The id of the one suggestion minimalSuggestions writes. */
const SUGG_ID = suggestionId({ route: '/a' }, '/a');
/** A valid suggestions.json (C6) of `snapshotId` with one suggestion. */
function minimalSuggestions(snapshotId: string): string {
  return JSON.stringify({
    suggestionsVersion: 1, snapshotId, crawlSet: null,
    suggestions: [{
      id: SUGG_ID, routePrefix: '/a', name: 'A', from: { route: '/' }, to: { route: '/a' },
      evidence: [{ rule: 'verb', stateId: hex(1), detail: 'x' }], featureId: null, score: 3, firstSeenAt: '2026-11-21T00:00:00.000Z', snapshotId,
    }],
  });
}
const READ_INPUT_CASES: { fn: string; why: string; args: unknown[]; refusal?: 'null' }[] = [
  { fn: 'loadJob', why: "'..' out of ARIADNE_HOME/jobs", args: ['../x'], refusal: 'null' },
  { fn: 'loadJob', why: "an encoded '..'", args: ['..%2Fx'], refusal: 'null' },
  { fn: 'loadJob', why: 'an absolute path to a valid status file', args: ['<outside-job>'], refusal: 'null' },
  { fn: 'loadJob', why: 'a status file that is a symlink resolving outside ARIADNE_HOME', args: [JOB_LINK_ID], refusal: 'null' },
  { fn: 'loadJob', why: 'a 300-character id', args: ['a'.repeat(300)], refusal: 'null' },
  { fn: 'loadGraph', why: "'..' out of the runs root, to a valid graph", args: ['../outside'] },
  { fn: 'loadGraph', why: 'an absolute path to a valid graph', args: ['<outside>'] },
  { fn: 'loadGraph', why: 'a symlinked directory that leaves the runs root', args: ['snap-link'] },
  { fn: 'loadGraph', why: 'a leading dot', args: ['.hidden'] },
  { fn: 'screenshotPath', why: "a snapshot id with '..'", args: ['../outside', hex(1)] },
  { fn: 'screenshotPath', why: 'a symlinked snapshot directory', args: ['snap-link', hex(1)] },
  { fn: 'screenshotPath', why: 'a state id that is a path', args: ['snap-a', `../../outside/screens/${hex(1)}.webp`] },
  { fn: 'screenshotPath', why: 'a state whose stored path leaves the snapshot', args: ['snap-a', hex(2)] },
  { fn: 'loadScreenshot', why: "a snapshot id with '..'", args: ['../outside', hex(1)] },
  { fn: 'loadScreenshot', why: 'a symlinked snapshot directory', args: ['snap-link', hex(1)] },
  { fn: 'loadScreenshot', why: 'a state id that is a path', args: ['snap-a', `../../outside/screens/${hex(1)}.webp`] },
  { fn: 'loadScreenshot', why: 'a state whose stored path leaves the snapshot', args: ['snap-a', hex(2)] },
  { fn: 'loadScores', why: "'..' out of the runs root, to a valid scores.json", args: ['../outside'] },
  { fn: 'loadScores', why: 'an absolute path to a valid scores.json', args: ['<outside>'] },
  { fn: 'loadScores', why: 'a symlinked directory that leaves the runs root', args: ['snap-link'] },
  { fn: 'loadScores', why: 'a scores.json that is a symlink out of the runs root', args: ['snap-scores-link'] },
  { fn: 'loadScores', why: "a curves name with '..'", args: ['snap-a', { curves: '../x' }] },
  { fn: 'loadScores', why: 'an absolute path as the curves name', args: ['snap-a', { curves: '<outside-curves>' }] },
  { fn: 'loadScores', why: 'a curves file that is a symlink out of ARIADNE_HOME/curves', args: ['snap-a', { curves: CURVES_LINK }] },
  { fn: 'loadCurves', why: "'..' out of ARIADNE_HOME/curves", args: ['../x'] },
  { fn: 'loadCurves', why: 'an absolute path to a valid curves file', args: ['<outside-curves>'] },
  { fn: 'loadCurves', why: 'a curves file that is a symlink out of ARIADNE_HOME/curves', args: [CURVES_LINK] },
  { fn: 'loadCurves', why: 'a 300-character name', args: ['scoring-curves@1-' + 'a'.repeat(300)] },
  { fn: 'loadFeatures', why: "'..' out of the runs root, to a valid features.json", args: ['../x'] },
  { fn: 'loadFeatures', why: "'..' out of the runs root, to a valid snapshot", args: ['../outside'] },
  { fn: 'loadFeatures', why: 'an absolute path to a valid features.json', args: ['<outside>'] },
  { fn: 'loadFeatures', why: 'a symlinked snapshot directory that leaves the runs root', args: ['snap-link'] },
  { fn: 'loadFeatures', why: 'a features.json that is a symlink out of the runs root', args: ['snap-features-link'] },
  { fn: 'loadFeatures', why: 'a leading dot', args: ['.hidden'] },
  { fn: 'loadFeatures', why: 'a 300-character id', args: ['a'.repeat(300)] },
  { fn: 'loadWalkthroughs', why: "'..' out of the runs root, to a valid walkthroughs.json", args: ['../x'] },
  { fn: 'loadWalkthroughs', why: "'..' out of the runs root, to a valid snapshot", args: ['../outside'] },
  { fn: 'loadWalkthroughs', why: 'an absolute path to a valid walkthroughs.json', args: ['<outside>'] },
  { fn: 'loadWalkthroughs', why: 'a symlinked snapshot directory that leaves the runs root', args: ['snap-link'] },
  { fn: 'loadWalkthroughs', why: 'a walkthroughs.json that is a symlink out of the runs root', args: ['snap-walkthroughs-link'] },
  { fn: 'loadWalkthroughs', why: 'a leading dot', args: ['.hidden'] },
  { fn: 'loadWalkthroughs', why: 'a 300-character id', args: ['a'.repeat(300)] },
  { fn: 'leafQuantiles', why: "'..' out of the runs root", args: ['../x', Q_OPTS] },
  { fn: 'leafQuantiles', why: 'an absolute path to a valid set directory', args: ['<outside-set>', Q_OPTS] },
  { fn: 'leafQuantiles', why: 'a valid set id whose directory is a symlink resolving outside the runs root', args: [SET_LINK_ID, Q_OPTS] },
  { fn: 'leafQuantiles', why: 'a 300-character id', args: ['a'.repeat(290) + '-set-20261121T000000Z', Q_OPTS] },
  { fn: 'leafQuantiles', why: 'a viewport class that is a path', args: [SET_OK_ID, { viewportClass: '../x', scope: 'page' }] },
  { fn: 'leafQuantiles', why: 'a scope that is not fold or page', args: [SET_OK_ID, { viewportClass: 'desktop', scope: '../x' }] },
  { fn: 'flowQuantiles', why: "'..' out of the runs root", args: ['../x', { viewportClass: 'desktop' }] },
  { fn: 'flowQuantiles', why: 'an absolute path to a valid set directory', args: ['<outside-set>', { viewportClass: 'desktop' }] },
  { fn: 'flowQuantiles', why: 'a valid set id whose directory is a symlink resolving outside the runs root', args: [SET_LINK_ID, { viewportClass: 'desktop' }] },
  { fn: 'flowQuantiles', why: 'a 300-character id', args: ['a'.repeat(290) + '-set-20261121T000000Z', { viewportClass: 'desktop' }] },
  { fn: 'flowQuantiles', why: 'a viewport class that is a path', args: [SET_OK_ID, { viewportClass: '../x' }] },
  { fn: 'loadSetViewports', why: "'..' out of the runs root", args: ['../x'] },
  { fn: 'loadSetViewports', why: 'an absolute path to a valid set directory', args: ['<outside-set>'] },
  { fn: 'loadSetViewports', why: 'a valid set id whose directory is a symlink resolving outside the runs root', args: [SET_LINK_ID] },
  { fn: 'sameRoute', why: "'..' as the set id", args: ['../x', 'snap-a', hex(1)] },
  { fn: 'sameRoute', why: 'an absolute path to a valid set directory', args: ['<outside-set>', 'snap-a', hex(1)] },
  { fn: 'sameRoute', why: 'a valid set id whose directory is a symlink resolving outside the runs root', args: [SET_LINK_ID, 'snap-a', hex(1)] },
  { fn: 'sameRoute', why: "'..' as the snapshot id", args: [SET_OK_ID, '../x', hex(1)] },
  { fn: 'sameRoute', why: "'..' out of the runs root, to a valid snapshot", args: [SET_OK_ID, '../outside', hex(1)] },
  { fn: 'sameRoute', why: 'a member whose run directory is a symlink resolving outside the runs root', args: [SET_MEMBER_LINK_ID, 'snap-link', hex(1)] },
  { fn: 'sameRoute', why: 'a snapshot that is not a member of the set', args: [SET_OK_ID, 'snap-scores-link', hex(1)] },
  { fn: 'sameRoute', why: "'..' as the state id", args: [SET_OK_ID, 'snap-a', '../x'] },
  { fn: 'sameRoute', why: 'a state id that is a path', args: [SET_OK_ID, 'snap-a', `../../outside/screens/${hex(1)}.webp`] },
  { fn: 'sameRoute', why: 'an unknown state', args: [SET_OK_ID, 'snap-a', hex(9)] },
  { fn: 'loadSetScores', why: "'..' out of the runs root", args: ['../x'] },
  { fn: 'loadSetScores', why: 'an absolute path to a valid set directory', args: ['<outside-set>'] },
  { fn: 'loadSetScores', why: 'a valid set id whose directory is a symlink resolving outside the runs root', args: [SET_LINK_ID] },
  { fn: 'loadSetScores', why: 'a 300-character id', args: ['a'.repeat(290) + '-set-20261121T000000Z'] },
  { fn: 'loadOverlay', why: "'..' out of ARIADNE_HOME/targets, to a valid overlay", args: ['../x'] },
  { fn: 'loadOverlay', why: 'an absolute path to a valid target directory', args: ['<outside-target>'] },
  { fn: 'loadOverlay', why: 'an overlay.json that is a symlink resolving outside ARIADNE_HOME', args: ['ov-file-link'] },
  { fn: 'loadOverlay', why: 'a target directory that is a symlink resolving outside ARIADNE_HOME', args: ['ov-dir-link'] },
  { fn: 'loadOverlay', why: 'an upper-case target (not a slug)', args: ['Fixture'] },
  { fn: 'loadOverlay', why: 'a 300-character target', args: ['a'.repeat(300)] },
  { fn: 'loadProgress', why: "'..' out of the runs root, to a valid checkpoint", args: ['../outside'], refusal: 'null' },
  { fn: 'loadProgress', why: 'an absolute path to a valid checkpoint', args: ['<outside>'], refusal: 'null' },
  { fn: 'loadProgress', why: 'a run directory that is a symlink resolving outside the runs root', args: ['snap-link'], refusal: 'null' },
  { fn: 'loadProgress', why: 'a checkpoint.json that is a symlink out of the runs root', args: ['snap-cp-link'], refusal: 'null' },
  { fn: 'loadProgress', why: 'a 300-character id', args: ['a'.repeat(300)], refusal: 'null' },
  { fn: 'loadSuggestions', why: "'..' out of the runs root", args: ['../x'] },
  { fn: 'loadSuggestions', why: 'an absolute path to a valid set directory', args: ['<outside-set>'] },
  { fn: 'loadSuggestions', why: 'a valid set id whose directory is a symlink resolving outside the runs root', args: [SET_LINK_ID] },
  { fn: 'loadSuggestions', why: 'a 300-character id', args: ['a'.repeat(290) + '-set-20261121T000000Z'] },
  { fn: 'loadSuggestions', why: 'a well-formed id of no set', args: ['nothing-signed-out-set-20261121T000000Z'] },
  { fn: 'loadRunQuality', why: "'..' out of the runs root, to a valid snapshot", args: ['../outside'] },
  { fn: 'loadRunQuality', why: 'an absolute path to a valid snapshot', args: ['<outside>'] },
  { fn: 'loadRunQuality', why: 'a symlinked directory that leaves the runs root', args: ['snap-link'] },
  { fn: 'loadRunQuality', why: 'a leading dot', args: ['.hidden'] },
  { fn: 'loadRunQuality', why: 'a 300-character id', args: ['a'.repeat(300)] },
];
/** ReadApi functions that take a parameter which is not an id, a name or a path (an options object). Each entry says why. */
const NO_ID_INPUT: Record<string, string> = { listJobs: 'takes only { active?: boolean }; every file it reads is a jobs directory entry checked with isJobId' };

/**
 * How many parameters each member of `interface <name>` declares in `source`: optional and rest
 * parameters count. The guard reads the declared contract, not Function.length, which stops at the
 * first default or rest parameter of an implementation.
 */
function declaredParameters(source: string, name: string): Map<string, number> {
  const sf = ts.createSourceFile('contract.ts', source, ts.ScriptTarget.Latest, true);
  const out = new Map<string, number>();
  const visit = (n: ts.Node): void => {
    if (ts.isInterfaceDeclaration(n) && n.name.text === name) {
      for (const m of n.members) {
        const key = m.name && (ts.isIdentifier(m.name) || ts.isStringLiteral(m.name)) ? m.name.text : null;
        assert.ok(key, `a member of ${name} has a name the guard cannot read: ${m.getText(sf)}`);
        if (ts.isMethodSignature(m)) out.set(key, m.parameters.length);
        else if (ts.isPropertySignature(m) && m.type && ts.isFunctionTypeNode(m.type)) out.set(key, m.type.parameters.length);
        else assert.fail(`${name}.${key} is not declared as a function with a parameter list the guard can read`);
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

/**
 * The exposed functions that are not covered: declared with at least one parameter and with neither
 * a row nor an exemption, or not declared in the contract at all.
 */
function functionsWithoutRow(exposed: string[], declared: Map<string, number>, rows: { fn: string }[], exempt: Record<string, string>): string[] {
  return exposed.filter((name) => {
    const params = declared.get(name);
    if (params === undefined) return true;
    return params > 0 && !(name in exempt) && !rows.some((r) => r.fn === name);
  });
}

test('[SEC MOD-4] READ_INPUT_CASES: every ReadApi function refuses its hostile inputs with not-found', () => {
  const base = tmp('hostile');
  const root = join(base, 'runs');
  const withShot = (id: string): Graph => graph(id, {}, [
    state(hex(1), { screenshot: shot(hex(1)) }),
    state(hex(2), { screenshot: shot(hex(2), `../../outside/screens/${hex(1)}.webp`) }),
  ]);
  for (const [parent, id] of [[root, 'snap-a'], [base, 'outside'], [root, '.hidden']] as const) {
    const dir = finished(parent, withShot(id));
    mkdirSync(join(dir, 'screens'));
    writeFileSync(join(dir, 'screens', `${hex(1)}.webp`), id);
  }
  symlinkSync(join(base, 'outside'), join(root, 'snap-link'));
  // Jobs: ARIADNE_HOME is <base>/home (api()). A valid status outside it, reached through a symlink.
  const jobJson = (id: string): string => JSON.stringify({ id, kind: 'measure', state: 'queued', queuedAt: '2026-11-20T00:00:00Z' });
  mkdirSync(join(base, 'home', 'jobs'), { recursive: true });
  mkdirSync(join(base, 'outside-jobs'));
  writeFileSync(join(base, 'outside-jobs', `${JOB_LINK_ID}.json`), jobJson(JOB_LINK_ID));
  symlinkSync(join(base, 'outside-jobs', `${JOB_LINK_ID}.json`), join(base, 'home', 'jobs', `${JOB_LINK_ID}.json`));
  writeFileSync(join(base, 'home', 'jobs', `${JOB_OK_ID}.json`), jobJson(JOB_OK_ID));
  // Scores: valid files in snap-a and outside (reached by '..', an absolute path and snap-link), and a
  // snapshot whose scores.json is a symlink to the outside one.
  writeFileSync(join(root, 'snap-a', 'scores.json'), minimalScores('snap-a'));
  writeFileSync(join(base, 'outside', 'scores.json'), minimalScores('outside'));
  finished(root, graph('snap-scores-link'));
  symlinkSync(join(base, 'outside', 'scores.json'), join(root, 'snap-scores-link', 'scores.json'));
  // Features: valid files in snap-a, outside and <base>/x (reached by '..'), and a snapshot whose
  // features.json is a symlink to the outside one.
  for (const dir of [join(root, 'snap-a'), join(base, 'outside'), join(base, 'x')]) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'features.json'), minimalFeatures(dir.split(sep).pop()!));
  }
  finished(root, graph('snap-features-link'));
  symlinkSync(join(base, 'outside', 'features.json'), join(root, 'snap-features-link', 'features.json'));
  // Walkthroughs: the same layout as features (crawl-mode-flows).
  for (const dir of [join(root, 'snap-a'), join(base, 'outside'), join(base, 'x')]) writeFileSync(join(dir, 'walkthroughs.json'), minimalWalkthroughs(dir.split(sep).pop()!));
  finished(root, graph('snap-walkthroughs-link'));
  symlinkSync(join(base, 'outside', 'walkthroughs.json'), join(root, 'snap-walkthroughs-link', 'walkthroughs.json'));
  // Checkpoints (ui-crawl-progress): a CheckpointV2 in snap-a and outside, and a run directory whose
  // checkpoint.json is a symlink to the outside one.
  const checkpointV2 = JSON.stringify({ checkpointVersion: 2, graph: graph('cp'), frontier: { entries: [], nextSeq: 0, seenRouteTemplates: [] }, mode: 'full', phase: null });
  writeFileSync(join(root, 'snap-a', 'checkpoint.json'), checkpointV2);
  writeFileSync(join(base, 'outside', 'checkpoint.json'), checkpointV2);
  finished(root, graph('snap-cp-link'));
  symlinkSync(join(base, 'outside', 'checkpoint.json'), join(root, 'snap-cp-link', 'checkpoint.json'));
  // Curves: the fixture in ARIADNE_HOME/curves, and a valid file outside it reached through a symlink.
  mkdirSync(join(base, 'home', 'curves'));
  writeFileSync(join(base, 'home', 'curves', 'scoring-curves@0-test.json'), readFileSync(CURVES_FIXTURE));
  mkdirSync(join(base, 'outside-curves'));
  writeFileSync(join(base, 'outside-curves', `${CURVES_LINK}.json`), curvesNamed(CURVES_LINK));
  symlinkSync(join(base, 'outside-curves', `${CURVES_LINK}.json`), join(base, 'home', 'curves', `${CURVES_LINK}.json`));
  // Overlays (target-overlay-cli): a valid one in ARIADNE_HOME/targets/fixture; valid ones outside
  // ARIADNE_HOME (<base>/home/x reached by '..' is inside home, so <base>/x holds one too), reached
  // through an overlay.json symlink and a target directory symlink.
  for (const [dir, t] of [[join(base, 'home', 'targets', 'fixture'), 'fixture'], [join(base, 'outside-targets', 'x'), 'x'],
    [join(base, 'home', 'x'), 'x'], [join(base, 'outside-targets', 'ov-file-link'), 'ov-file-link'], [join(base, 'outside-targets', 'ov-dir-link'), 'ov-dir-link']] as const) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'overlay.json'), minimalOverlay(t));
  }
  mkdirSync(join(base, 'home', 'targets', 'ov-file-link'), { recursive: true });
  symlinkSync(join(base, 'outside-targets', 'ov-file-link', 'overlay.json'), join(base, 'home', 'targets', 'ov-file-link', 'overlay.json'));
  symlinkSync(join(base, 'outside-targets', 'ov-dir-link'), join(base, 'home', 'targets', 'ov-dir-link'));

  // Suggestions (flows-accept-cli): a valid suggestions.json in snap-a, and one for snap-link in the
  // outside snapshot that snap-link points to.
  writeFileSync(join(root, 'snap-a', 'suggestions.json'), minimalSuggestions('snap-a'));
  writeFileSync(join(base, 'outside', 'suggestions.json'), minimalSuggestions('snap-link'));

  // Crawl sets: SET_OK_ID in the runs root (member snap-a); SET_LINK_ID a symlink to a valid set
  // directory outside it, whose member is the outside snapshot (reached through it, it would be read).
  mkdirSync(join(root, 'sets', SET_OK_ID), { recursive: true });
  writeFileSync(join(root, 'sets', SET_OK_ID, 'set.json'), setManifest(SET_OK_ID, 'snap-a'));
  const outsideSet = join(base, 'outside-sets', SET_LINK_ID);
  mkdirSync(outsideSet, { recursive: true });
  writeFileSync(join(outsideSet, 'set.json'), setManifest(SET_LINK_ID, 'snap-a'));
  symlinkSync(outsideSet, join(root, 'sets', SET_LINK_ID));
  mkdirSync(join(root, 'sets', SET_MEMBER_LINK_ID));
  writeFileSync(join(root, 'sets', SET_MEMBER_LINK_ID, 'set.json'), setManifest(SET_MEMBER_LINK_ID, 'snap-link'));

  const a = api(root) as unknown as Record<string, (...args: unknown[]) => unknown>;
  const outsideCurves = join(base, 'outside-curves', CURVES_LINK);
  for (const row of READ_INPUT_CASES) {
    const token = (x: unknown): unknown =>
      x === '<outside>' ? join(base, 'outside') : x === '<outside-job>' ? join(base, 'outside-jobs', JOB_LINK_ID)
        : x === '<outside-target>' ? join(base, 'outside-targets', 'x')
        : x === '<outside-curves>' ? outsideCurves : x === '<outside-set>' ? outsideSet : x;
    const args = row.args.map((x) =>
      typeof x === 'object' && x !== null ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, token(v)])) : token(x));
    assert.equal(typeof a[row.fn], 'function', `${row.fn} is a function of createReadApi()`);
    if (row.refusal === 'null') assert.equal(a[row.fn](...args), null, `${row.fn}: ${row.why}`);
    else assert.throws(() => a[row.fn](...args), isNotFound, `${row.fn}: ${row.why}`);
  }
  // listJobs skips the symlinked status file and lists the real one.
  assert.deepEqual((a.listJobs() as { id: string }[]).map((j) => j.id), [JOB_OK_ID]);
  assert.equal((a.loadJob(JOB_OK_ID) as { id: string }).id, JOB_OK_ID);
  // The control: the well-formed call of each function works on the same root.
  assert.equal((a.loadGraph('snap-a') as Graph).snapshot.id, 'snap-a');
  assert.equal(a.screenshotPath('snap-a', hex(1)), join(root, 'snap-a', 'screens', `${hex(1)}.webp`));
  assert.equal((a.loadScores('snap-a', { curves: 'none' }) as { raw: { snapshotId: string } }).raw.snapshotId, 'snap-a');
  assert.equal((a.loadScores('snap-a', { curves: 'scoring-curves@0-test' }) as { curves: string }).curves, 'scoring-curves@0-test');
  assert.equal((a.loadCurves('scoring-curves@0-test') as { name: string }).name, 'scoring-curves@0-test');
  assert.equal((a.loadFeatures('snap-a') as FeaturesFile).snapshotId, 'snap-a');
  assert.equal((a.loadWalkthroughs('snap-a') as WalkthroughsFile).snapshotId, 'snap-a');
  assert.equal((a.loadOverlay('fixture') as Overlay).target, 'fixture');
  assert.equal(a.loadOverlay('nothing-here'), null, 'a target without an overlay');
  // minimalScores has items.controls at fold only, so it is the one value at scope fold.
  assert.deepEqual(a.leafQuantiles(SET_OK_ID, { viewportClass: 'desktop', scope: 'fold' }), { 'items.controls@state': { [`snap-a:${hex(1)}`]: 0.5 } });
  assert.deepEqual(a.flowQuantiles(SET_OK_ID, { viewportClass: 'desktop' }), {}, 'minimalScores has no flows');
  assert.deepEqual((a.loadSetViewports(SET_OK_ID) as { viewports: { snapshotId: string }[] }).viewports.map((v) => v.snapshotId), ['snap-a']);
  assert.deepEqual(a.sameRoute(SET_OK_ID, 'snap-a', hex(1)), {}, 'a one-member set: no other member, so no key');
  assert.deepEqual(a.loadRunQuality('snap-a'), { findings: { status: 'missing' }, judgement: { status: 'missing' } });
  // SET_OK_ID passes validation; it was never measured as a set (test/read-set-scores.test.ts reads a real file).
  assert.throws(() => a.loadSetScores(SET_OK_ID), (e) => e instanceof NoScoresError);
  assert.equal((a.loadProgress('snap-a') as { phase: string }).phase, 'full');
  // loadSuggestions (flows-accept-cli): the member's suggestions.json is read; a member whose run
  // directory is a symlink out of the runs root (SET_MEMBER_LINK_ID's snap-link, whose target holds a
  // valid suggestions.json for snap-link) is skipped, so nothing outside the root is read.
  assert.deepEqual((a.loadSuggestions(SET_OK_ID) as { id: string; status: string; viewports: string[] }[]).map((x) => [x.id, x.status, x.viewports]), [[SUGG_ID, 'new', ['desktop']]]);
  assert.deepEqual(a.loadSuggestions(SET_MEMBER_LINK_ID), []);
  // listCurves does not list the symlinked file.
  assert.deepEqual((a.listCurves() as { name: string }[]).map((c) => c.name), ['scoring-curves@0-test']);
});

test('[SEC MOD-4] a symlinked ARIADNE_HOME/curves leaving ARIADNE_HOME, or a symlinked file in the repo curves/, is not found', () => {
  const base = tmp('curves-links');
  const root = join(base, 'runs');
  const dir = finished(root, graph('snap-a'));
  writeFileSync(join(dir, 'scores.json'), minimalScores('snap-a'));
  // ARIADNE_HOME/curves -> <base>/elsewhere, which holds a valid curves file and a pointer to it.
  mkdirSync(join(base, 'elsewhere'));
  writeFileSync(join(base, 'elsewhere', 'scoring-curves@0-test.json'), readFileSync(CURVES_FIXTURE));
  writeFileSync(join(base, 'elsewhere', 'current.json'), JSON.stringify({ current: 'scoring-curves@0-test', history: [] }));
  mkdirSync(join(base, 'home'));
  symlinkSync(join(base, 'elsewhere'), join(base, 'home', 'curves'));
  const linked = createReadApi({ runsRoot: root, home: join(base, 'home'), curvesRepo: null });
  assert.throws(() => linked.listCurves(), isNotFound);
  assert.throws(() => linked.loadCurves('scoring-curves@0-test'), isNotFound);
  assert.throws(() => linked.loadScores('snap-a', { curves: 'scoring-curves@0-test' }), isNotFound);
  assert.throws(() => linked.loadScores('snap-a'), isNotFound, "'current' reads current.json, which is outside");
  assert.equal(linked.loadScores('snap-a', { curves: 'none' }).curves, null, "'none' reads no curves");
  // The repo curves/ (read-only second source): a symlinked file in it is neither listed nor loaded.
  const repo = join(base, 'repo-curves');
  mkdirSync(repo);
  writeFileSync(join(base, 'outside-repo.json'), curvesNamed('scoring-curves@5'));
  symlinkSync(join(base, 'outside-repo.json'), join(repo, 'scoring-curves@5.json'));
  writeFileSync(join(repo, 'scoring-curves@0-test.json'), readFileSync(CURVES_FIXTURE));
  const withRepo = createReadApi({ runsRoot: root, home: join(base, 'home2'), curvesRepo: repo });
  assert.deepEqual(withRepo.listCurves(), [{ name: 'scoring-curves@0-test', current: false }]);
  assert.throws(() => withRepo.loadCurves('scoring-curves@5'), isNotFound);
  assert.throws(() => withRepo.loadScores('snap-a', { curves: 'scoring-curves@5' }), isNotFound);
  assert.equal(withRepo.loadScores('snap-a', { curves: 'scoring-curves@0-test' }).curves, 'scoring-curves@0-test');
});

test('[SEC MOD-4] guard: a ReadApi function that declares a parameter and has no READ_INPUT_CASES row fails here', () => {
  const a = createReadApi({ runsRoot: join(tmp('guard'), 'runs'), home: tmp('guard-home') });
  const exposed = Object.entries(a).map(([name, f]) => {
    assert.equal(typeof f, 'function', `${name} is a function`);
    return name;
  });
  const declared = declaredParameters(readFileSync(src('read', 'index.ts'), 'utf8'), 'ReadApi');
  assert.deepEqual(
    [declared.get('listSnapshots'), declared.get('loadGraph'), declared.get('screenshotPath'), declared.get('loadScores'), declared.get('listJobs')],
    [0, 1, 2, 2, 1],
    'the guard reads the ReadApi declaration',
  );
  assert.deepEqual(functionsWithoutRow(exposed, declared, READ_INPUT_CASES, NO_ID_INPUT), [], 'add a hostile-input row for each new function');
  for (const name of [...READ_INPUT_CASES.map((r) => r.fn), ...Object.keys(NO_ID_INPUT)]) {
    assert.ok(exposed.includes(name), `${name} has a row or an exemption but createReadApi() does not expose it`);
  }

  // The guard itself. Implementations with a default or a rest parameter have Function.length 0,
  // and are still caught, because the count comes from the declaration.
  const contract = `interface Fake {
    listThings(): string[];
    loadThing(id: string): string;
    loadOther(id: string, o?: { deep?: boolean }): string;
    loadDefaulted(id?: string): string;
    loadMany(...ids: string[]): string[];
    loadArrow: (name: string) => string;
    listJobs(o?: { active?: boolean }): string[];
  }`;
  const fake = {
    listThings: () => [], loadThing: (id: string) => id, loadOther: (id: string, o?: object) => [id, o],
    loadDefaulted: (id = 'x') => id, loadMany: (...ids: string[]) => ids, loadArrow: (name = 'x') => name,
    listJobs: (o?: object) => o, loadUndeclared: () => 1,
  };
  assert.deepEqual([fake.loadDefaulted.length, fake.loadMany.length, fake.loadArrow.length], [0, 0, 0]);
  const fakeDeclared = declaredParameters(contract, 'Fake');
  assert.deepEqual(Object.fromEntries(fakeDeclared), { listThings: 0, loadThing: 1, loadOther: 2, loadDefaulted: 1, loadMany: 1, loadArrow: 1, listJobs: 1 });
  assert.deepEqual(
    functionsWithoutRow(Object.keys(fake), fakeDeclared, [{ fn: 'loadThing' }], { listJobs: 'options only' }),
    ['loadOther', 'loadDefaulted', 'loadMany', 'loadArrow', 'loadUndeclared'],
  );
});

// ---------- feature-inventory: loadFeatures ----------

test('loadFeatures: null when features.json is absent, the parsed file when present, a version error otherwise', () => {
  const root = join(tmp('features'), 'runs');
  const dir = finished(root, graph('snap-f'));
  const a = api(root);
  assert.equal(a.loadFeatures('snap-f'), null, 'absent: null');
  assert.equal(a.loadFeatures(running(root, graph('snap-running')).split(sep).pop()!), null, 'a running snapshot has none yet');
  writeFileSync(join(dir, 'features.json'), minimalFeatures('snap-f'));
  assert.deepEqual(a.loadFeatures('snap-f'), JSON.parse(minimalFeatures('snap-f')));
  writeFileSync(join(dir, 'features.json'), minimalFeatures('snap-f', 2));
  assert.throws(() => a.loadFeatures('snap-f'), (e) => e instanceof UnsupportedFeaturesError && /featuresVersion 2/.test(e.message));
  writeFileSync(join(dir, 'features.json'), '{"no version": true}');
  assert.throws(() => a.loadFeatures('snap-f'), UnsupportedFeaturesError);
  writeFileSync(join(dir, 'features.json'), '{corrupt');
  assert.throws(() => a.loadFeatures('snap-f'), SyntaxError, 'corruption throws the parser error');
  // An unknown snapshot is not-found, not null; and nothing is written.
  assert.throws(() => a.loadFeatures('snap-unknown'), isNotFound);
  assert.ok(!fs.existsSync(join(root, 'snap-unknown')));
});

// ---------- crawl-mode-flows: loadWalkthroughs ----------

test('loadWalkthroughs: null when walkthroughs.json is absent, the parsed file when present, a version error otherwise', () => {
  const root = join(tmp('walkthroughs'), 'runs');
  const dir = finished(root, graph('snap-w'));
  const a = api(root);
  assert.equal(a.loadWalkthroughs('snap-w'), null, 'absent: null (only flows crawls write one)');
  assert.equal(a.loadWalkthroughs(running(root, graph('snap-running')).split(sep).pop()!), null);
  writeFileSync(join(dir, 'walkthroughs.json'), minimalWalkthroughs('snap-w'));
  assert.deepEqual(a.loadWalkthroughs('snap-w'), JSON.parse(minimalWalkthroughs('snap-w')));
  writeFileSync(join(dir, 'walkthroughs.json'), minimalWalkthroughs('snap-w', 2));
  assert.throws(() => a.loadWalkthroughs('snap-w'), (e) => e instanceof UnsupportedWalkthroughsError && /walkthroughsVersion 2/.test(e.message));
  writeFileSync(join(dir, 'walkthroughs.json'), '{"walkthroughsVersion": 1, "snapshotId": "snap-w"}');
  assert.throws(() => a.loadWalkthroughs('snap-w'), (e) => e instanceof UnsupportedWalkthroughsError && /not a WalkthroughsFile/.test(e.message));
  writeFileSync(join(dir, 'walkthroughs.json'), 'null');
  assert.throws(() => a.loadWalkthroughs('snap-w'), UnsupportedWalkthroughsError);
  writeFileSync(join(dir, 'walkthroughs.json'), '{corrupt');
  assert.throws(() => a.loadWalkthroughs('snap-w'), SyntaxError, 'corruption throws the parser error');
  assert.throws(() => a.loadWalkthroughs('snap-unknown'), isNotFound);
  assert.ok(!fs.existsSync(join(root, 'snap-unknown')));
});

test('loadOverlay (target-overlay-cli): null when overlay.json is absent, the parsed Overlay when present, a version error otherwise', () => {
  const base = tmp('overlay');
  const root = join(base, 'runs');
  mkdirSync(root);
  const a = api(root);
  assert.equal(a.loadOverlay('fixture'), null, 'absent: null');
  assert.ok(!fs.existsSync(join(base, 'home')), 'reading creates nothing');
  const dir = join(base, 'home', 'targets', 'fixture');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'overlay.json'), minimalOverlay('fixture'));
  assert.deepEqual(a.loadOverlay('fixture'), JSON.parse(minimalOverlay('fixture')));
  const v2 = { ...JSON.parse(minimalOverlay('fixture')), overlayVersion: 2 };
  writeFileSync(join(dir, 'overlay.json'), JSON.stringify(v2));
  assert.throws(() => a.loadOverlay('fixture'), (e) => e instanceof UnsupportedOverlayError && /overlayVersion 2/.test(e.message));
  // Validated, not just parsed: another target's overlay, a { re } pattern, an unknown key.
  writeFileSync(join(dir, 'overlay.json'), minimalOverlay('other'));
  assert.throws(() => a.loadOverlay('fixture'), readLib.OverlayError);
  writeFileSync(join(dir, 'overlay.json'), JSON.stringify({ ...JSON.parse(minimalOverlay('fixture')), safety: { respectRobots: false } }));
  assert.throws(() => a.loadOverlay('fixture'), readLib.OverlayError);
  writeFileSync(join(dir, 'overlay.json'), '{corrupt');
  assert.throws(() => a.loadOverlay('fixture'), readLib.OverlayError);
});

// ---------- AC7: host rule ----------

test('every fixture of this file was written under os.tmpdir(), which is under the host root', () => {
  assert.ok(underRoot(tmpdir()), `TMPDIR is ${tmpdir()}, outside ${HOST_ROOT}: run tests via scripts/env.sh`);
  assert.ok(made.length > 0);
  for (const d of made) assert.ok(d.startsWith(resolve(tmpdir()) + sep), d);
});

test('loadSuggestions (flows-accept-cli): ordered by score, then the earliest firstSeenAt across members, then id', () => {
  const root = join(tmp('sugg-order'), 'runs');
  const setId = 'order-signed-out-set-20261124T000000Z';
  /** A valid suggestion to `route` (score 3: one verb evidence) first seen at `at` in `snapshotId`. */
  const sg = (route: string, at: string, snapshotId: string, rules: string[] = ['verb']) => ({
    id: suggestionId({ route }, route), routePrefix: route, name: route, from: { route: '/' }, to: { route },
    evidence: rules.map((rule, i) => ({ rule, stateId: hex(i + 1), detail: 'x' })), featureId: null,
    score: rules.length === 1 ? 3 : 3 + 5 + 1, firstSeenAt: at, snapshotId,
  });
  const write = (snap: string, list: ReturnType<typeof sg>[]): void => {
    mkdirSync(join(root, snap), { recursive: true });
    writeFileSync(join(root, snap, 'suggestions.json'), JSON.stringify({ suggestionsVersion: 1, snapshotId: snap, crawlSet: setId, suggestions: list }));
  };
  // Three score-3 suggestions whose ids sort /c < /a < /b or otherwise; their order must come from
  // firstSeenAt. /late is first seen at desktop late, but at mobile earliest of all.
  write('snap-d', [sg('/b', '2026-11-24T00:00:02.000Z', 'snap-d'), sg('/a', '2026-11-24T00:00:03.000Z', 'snap-d'), sg('/late', '2026-11-24T00:00:09.000Z', 'snap-d'),
    sg('/top', '2026-11-24T00:00:08.000Z', 'snap-d', ['verb', 'wizard'])]);
  write('snap-m', [sg('/late', '2026-11-24T00:00:01.000Z', 'snap-m'), sg('/tie-1', '2026-11-24T00:00:05.000Z', 'snap-m'), sg('/tie-2', '2026-11-24T00:00:05.000Z', 'snap-m')]);
  mkdirSync(join(root, 'sets', setId), { recursive: true });
  writeFileSync(join(root, 'sets', setId, 'set.json'), JSON.stringify({
    setVersion: 1, id: setId, target: 'order', role: 'signed-out', mode: 'bounded', configPath: 'c.json', configHash: 'x',
    createdAt: '2026-11-24T00:00:00Z', status: 'complete', breakpoints: null,
    viewports: [{ name: 'desktop', class: 'desktop', width: 1440, height: 900, source: 'preset' }, { name: 'mobile', class: 'mobile', width: 390, height: 844, source: 'preset' }],
    members: [{ viewportName: 'desktop', snapshotId: 'snap-d', runDir: null, status: 'complete' }, { viewportName: 'mobile', snapshotId: 'snap-m', runDir: null, status: 'complete' }],
  }));
  const list = api(root).loadSuggestions(setId);
  const tie = [suggestionId({ route: '/tie-1' }, '/tie-1'), suggestionId({ route: '/tie-2' }, '/tie-2')].sort();
  const byId = new Map(list.map((x) => [x.id, x.name]));
  assert.deepEqual(list.map((x) => x.name), ['/top', '/late', '/b', '/a', byId.get(tie[0]), byId.get(tie[1])],
    'score first; then the earliest firstSeenAt of any member (/late at mobile); then id for an equal firstSeenAt');
  assert.deepEqual(list.find((x) => x.name === '/late')!.viewports, ['desktop', 'mobile']);
});

// ---------- t-048 (perf-read-caches): a file's stamp before its hash ----------
// Spec: .pHive/epics/ui-quality-passes/specs/perf-read-caches.feature

const T048_SET = 'tc-signed-out-set-20261220T000000Z';
const T048_ID = 'tc-signed-out-desktop-20261220T000000Z';
/** A whole second an hour back: utimes keeps it exactly, so a test can put a modification time back. */
const HOUR_AGO = new Date(Math.floor(Date.now() / 1000) * 1000 - 3_600_000);

/** Puts files' modification time an hour back, so their stamps are settled (src/read/scores.ts SETTLED_NS). */
const settle = (...paths: string[]): void => {
  for (const p of paths) utimesSync(p, HOUR_AGO, HOUR_AGO);
};

/** A measured crawl set of one desktop member under a fresh runs root, its files settled. */
function measuredSet(prefix: string): { root: string; dir: string; a: AvailableReadApi; scoresFile: string; graphFile: string } {
  const root = join(tmp(prefix), 'runs');
  const dir = finished(root, graph(T048_ID, { target: 'tc', crawlSet: T048_SET, viewport: { name: 'desktop', width: 1440, height: 900, class: 'desktop' } }));
  measureRun(dir);
  mkdirSync(join(root, 'sets', T048_SET), { recursive: true });
  writeFileSync(join(root, 'sets', T048_SET, 'set.json'), JSON.stringify({
    setVersion: 1, id: T048_SET, target: 'tc', role: 'signed-out', mode: 'bounded', configPath: 'c.json', configHash: 'x',
    createdAt: '2026-12-20T00:00:00Z', status: 'complete', breakpoints: null,
    viewports: [{ name: 'desktop', class: 'desktop', width: 1440, height: 900, source: 'preset' }],
    members: [{ viewportName: 'desktop', snapshotId: T048_ID, runDir: null, status: 'complete' }],
  }));
  const scoresFile = join(dir, 'scores.json');
  const graphFile = join(dir, 'graph.json');
  settle(scoresFile, graphFile);
  return { root, dir, a: api(root), scoresFile, graphFile };
}

/** The reads one states-table request makes: loadScores, then leafQuantiles for the member's class. */
const statesRequest = (a: AvailableReadApi) => ({
  scores: a.loadScores(T048_ID, { curves: 'none' }),
  quantiles: a.leafQuantiles(T048_SET, { viewportClass: 'desktop', scope: 'page' }),
});

/** Bytes hashed by the read library while `fn` runs (src/read/scores.ts hashCounter). */
function hashedBy<T>(fn: () => T): { result: T; bytes: number } {
  const before = hashCounter.bytes;
  const result = fn();
  return { result, bytes: hashCounter.bytes - before };
}

/** `text` with scores.json's measuredAt replaced by another time of the same length. */
function sameSizeEdit(text: string, at: string): string {
  const next = text.replace(/"measuredAt": "[^"]+"/, `"measuredAt": "${at}"`);
  assert.notEqual(next, text);
  assert.equal(Buffer.byteLength(next), Buffer.byteLength(text), 'the rewrite keeps the size');
  return next;
}

test('t-048: a warm states-table read (loadScores, then leafQuantiles) with unchanged files hashes 0 bytes', () => {
  const { a, scoresFile, graphFile } = measuredSet('t048-warm');
  const cold = hashedBy(() => statesRequest(a));
  assert.ok(cold.bytes >= statSync(scoresFile).size + statSync(graphFile).size, 'the cold read hashes scores.json and graph.json');
  const warm = hashedBy(() => statesRequest(a));
  assert.equal(warm.bytes, 0, 'the warm read hashes nothing');
  assert.equal(warm.result.scores.raw, cold.result.scores.raw, 'and serves the same cached content');
  assert.equal(warm.result.quantiles, cold.result.quantiles);
  assert.equal(warm.result.scores.stale, null);
  // Each read on its own.
  assert.equal(hashedBy(() => a.loadScores(T048_ID, { curves: 'none' })).bytes, 0, 'loadScores');
  assert.equal(hashedBy(() => a.leafQuantiles(T048_SET, { viewportClass: 'desktop', scope: 'page' })).bytes, 0, 'leafQuantiles');
  // A curves switch scores the same parsed content again: still nothing hashed.
  assert.equal(hashedBy(() => a.loadScores(T048_ID)).bytes, 0, 'another curves selection');
  assert.ok(recordedHashes.size <= recordedHashes.max, 'the recorded hashes are bounded');
});

test('t-048: the stamp is read with fstat on the descriptor openIn() returned, never by path', () => {
  const text = readFileSync(join(REPO, 'src', 'read', 'scores.ts'), 'utf8');
  assert.match(text, /fstatSync\(fd, \{ bigint: true \}\)/);
  for (const file of ['scores.ts', 'sets.ts']) {
    const t = readFileSync(join(REPO, 'src', 'read', file), 'utf8');
    assert.doesNotMatch(t, /\b(statSync|lstatSync)\(/, `${file} stats no path`);
  }
});

test('t-048: scores.json rewritten at the same size in place (same inode, modification time put back) is hashed again and served', () => {
  const { a, scoresFile } = measuredSet('t048-inplace');
  statesRequest(a);
  const before = statSync(scoresFile, { bigint: true });
  writeFileSync(scoresFile, sameSizeEdit(readFileSync(scoresFile, 'utf8'), '1999-01-01T00:00:00.000Z'));
  settle(scoresFile);
  const after = statSync(scoresFile, { bigint: true });
  assert.deepEqual([after.ino, after.size, after.mtimeNs], [before.ino, before.size, before.mtimeNs], 'same inode, size and modification time');
  const read = hashedBy(() => statesRequest(a));
  assert.ok(read.bytes > 0, 'the changed file is hashed again');
  assert.equal(read.result.scores.raw.measuredAt, '1999-01-01T00:00:00.000Z', 'and its new content is served');
  assert.equal(hashedBy(() => statesRequest(a)).bytes, 0, 'then the new stamp stands');
});

test('t-048: scores.json replaced at the same size by an atomic rename is hashed again and served', () => {
  const { a, dir, scoresFile } = measuredSet('t048-rename');
  statesRequest(a);
  const before = statSync(scoresFile, { bigint: true });
  const next = join(dir, 'scores.json.tmp');
  writeFileSync(next, sameSizeEdit(readFileSync(scoresFile, 'utf8'), '1998-01-01T00:00:00.000Z'));
  settle(next);
  renameSync(next, scoresFile);
  const after = statSync(scoresFile, { bigint: true });
  assert.notEqual(after.ino, before.ino, 'a new inode');
  assert.deepEqual([after.size, after.mtimeNs], [before.size, before.mtimeNs]);
  const read = hashedBy(() => statesRequest(a));
  assert.ok(read.bytes > 0);
  assert.equal(read.result.scores.raw.measuredAt, '1998-01-01T00:00:00.000Z');
});

test('t-048: a file changed less than a second before it was read is hashed again on its next read (same-tick rewrite)', () => {
  const { a, scoresFile } = measuredSet('t048-racy');
  // Fresh bytes: changed just now, so the stamp recorded by this read is not trusted.
  writeFileSync(scoresFile, readFileSync(scoresFile));
  statesRequest(a);
  const st = statSync(scoresFile);
  writeFileSync(scoresFile, sameSizeEdit(readFileSync(scoresFile, 'utf8'), '1997-01-01T00:00:00.000Z'));
  utimesSync(scoresFile, st.atime, st.mtime);
  const read = hashedBy(() => a.loadScores(T048_ID, { curves: 'none' }));
  assert.ok(read.bytes > 0, 'an unsettled stamp is never trusted');
  assert.equal(read.result.raw.measuredAt, '1997-01-01T00:00:00.000Z');
  // The rule itself, whatever this file system's timestamps do: a stamp recorded less than a second
  // after the file's last change is hashed again; a settled one is not.
  const hashOnce = (): number => hashedBy(() => {
    const f = openFileIn(resolveIn(dirname(scoresFile)), 'scores.json');
    try {
      return f!.hash();
    } finally {
      f!.close();
    }
  }).bytes;
  writeFileSync(scoresFile, readFileSync(scoresFile));
  assert.ok(hashOnce() > 0);
  assert.ok(hashOnce() > 0, 'unsettled: hashed again');
  settle(scoresFile);
  assert.ok(hashOnce() > 0, 'a new stamp');
  assert.equal(hashOnce(), 0, 'settled: the recorded hash stands');
});

test('t-048: staleness (C2) follows graph.json: a changed graph reads as graph-changed in loadScores and in the listing, the old bytes as current again', () => {
  const { a, dir, graphFile } = measuredSet('t048-stale');
  const listed = (): SnapshotSummary => a.listSnapshots().find((x) => x.id === T048_ID)!;
  assert.equal(a.loadScores(T048_ID, { curves: 'none' }).stale, null);
  assert.equal(listed().scores.stale, null);
  const original = readFileSync(graphFile);
  const g = JSON.parse(original.toString('utf8')) as Graph;
  g.states[0].title = 'Changed';
  writeGraphJson(g, join(dir, 'graph.next.json'));
  settle(join(dir, 'graph.next.json'));
  renameSync(join(dir, 'graph.next.json'), graphFile);
  assert.equal(a.loadScores(T048_ID, { curves: 'none' }).stale, 'graph-changed');
  assert.equal(listed().scores.stale, 'graph-changed');
  assert.equal(a.loadScores(T048_ID, { curves: 'none' }).stale, 'graph-changed', 'and again on a warm read');
  writeFileSync(graphFile, original);
  settle(graphFile);
  assert.equal(a.loadScores(T048_ID, { curves: 'none' }).stale, null, 'the measured bytes are current again');
  assert.equal(listed().scores.stale, null);
});

test('[SEC MOD-4] t-048: a scores.json or graph.json swapped for a symlink after a warm read is refused, as before', () => {
  const { a, root, scoresFile, graphFile } = measuredSet('t048-link');
  statesRequest(a);
  statesRequest(a);
  const outside = join(root, '..', 'outside');
  mkdirSync(outside);
  renameSync(scoresFile, join(outside, 'scores.json'));
  symlinkSync(join(outside, 'scores.json'), scoresFile);
  assert.throws(() => a.loadScores(T048_ID, { curves: 'none' }), isNotFound);
  assert.deepEqual(a.leafQuantiles(T048_SET, { viewportClass: 'desktop', scope: 'page' }), {}, 'the member is left out');
  assert.equal(a.listSnapshots().find((x) => x.id === T048_ID)?.scores.present, false);
  rmSync(scoresFile);
  renameSync(join(outside, 'scores.json'), scoresFile);
  assert.equal(a.loadScores(T048_ID, { curves: 'none' }).stale, null);
  renameSync(graphFile, join(outside, 'graph.json'));
  symlinkSync(join(outside, 'graph.json'), graphFile);
  assert.throws(() => a.loadScores(T048_ID, { curves: 'none' }), isNotFound);
  assert.equal(a.listSnapshots().some((x) => x.id === T048_ID), false, 'a symlinked graph.json is not listed');
});
