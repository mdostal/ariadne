// coverage-flags: the one coverage rule (src/measure/coverage.ts) from explored, actionsCapped and
// depthCapped only; graph coverage and counts; per-state coverage in scores.json on a depth-capped,
// stopped fixture crawl; app.completenessByFeature from features.json; scores-set.json
// featureCompleteness across members; one definition repo-wide; the measureVersion bump.
// Specs: .pHive/epics/ui-complexity-scoring/specs/coverage-flags.feature.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildConfig, ConfigError } from '../src/config.ts';
import type { CrawlSetManifest } from '../src/crawl/crawl-set-types.ts';
import { crawl } from '../src/crawler.ts';
import { completenessByFeature, coverageCounts, graphCoverage, leafCoverage, stateCoverage, type CoverageFacts } from '../src/measure/coverage.ts';
import { writeFeatures, type FeaturesFile } from '../src/measure/features.ts';
import { measureGraph, measureRun } from '../src/measure/index.ts';
import {
  MEASURE_VERSION, requiresRemeasure, setScoresFileError, type Coverage, type ScoresFile, type SetScoresFile,
} from '../src/measure/scores.ts';
import type { Graph, State } from '../src/model.ts';
import { createReadApi } from '../src/read/index.ts';
import { scoresStalenessAtPath } from '../src/read/scores.ts';
import { writeGraphJson } from '../src/store.ts';
import { startFixture, type Fixture } from './fixtures/server.ts';
import { sampleGraph } from './helpers.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = (...parts: string[]): string => join(REPO, 'src', ...parts);

const made: string[] = [];
function tmp(prefix: string): string {
  const d = mkdtempSync(join(tmpdir(), `ariadne-coverage-${prefix}-`));
  made.push(d);
  return d;
}

const sha256 = (b: string | Uint8Array): string => createHash('sha256').update(b).digest('hex');
const readScores = (runDir: string): ScoresFile => JSON.parse(readFileSync(join(runDir, 'scores.json'), 'utf8'));
const hex = (n: number): string => n.toString(16).padStart(16, '0');
/** The rule, written from the AC, not from the implementation. */
const hand = (s: CoverageFacts): Coverage =>
  !s.explored ? 'unexplored' : s.actionsCapped > 0 || s.depthCapped ? 'partial' : 'complete';

const facts = (explored: boolean, actionsCapped: number, depthCapped: boolean): CoverageFacts => ({ explored, actionsCapped, depthCapped });
const UNEXPLORED = facts(false, 0, false);
const CAPPED = facts(true, 3, false);
const DEPTH_CAPPED = facts(true, 0, true);
const COMPLETE = facts(true, 0, false);

// ---------- AC1: the rule and the fields it reads ----------

const ALLOWED = new Set<PropertyKey>(['explored', 'actionsCapped', 'depthCapped']);
/** A full State whose every access other than explored/actionsCapped/depthCapped throws. */
function guarded(over: CoverageFacts): State {
  const full: State = { ...sampleGraph().states[0], ...over };
  const deny = (p: PropertyKey): never => { throw new Error(`coverage read State.${String(p)}`); };
  return new Proxy(full, {
    get: (t, p) => (ALLOWED.has(p) ? Reflect.get(t, p) : deny(p)),
    has: (t, p) => (ALLOWED.has(p) ? Reflect.has(t, p) : deny(p)),
    ownKeys: () => deny('(ownKeys)'),
    getOwnPropertyDescriptor: (t, p) => (ALLOWED.has(p) ? Reflect.getOwnPropertyDescriptor(t, p) : deny(p)),
  });
}

test('AC1: stateCoverage classes unexplored, partial (actions capped), partial (depth capped) and complete', () => {
  assert.equal(stateCoverage(UNEXPLORED), 'unexplored');
  assert.equal(stateCoverage(CAPPED), 'partial');
  assert.equal(stateCoverage(DEPTH_CAPPED), 'partial');
  assert.equal(stateCoverage(COMPLETE), 'complete');
  // Not explored wins over both caps.
  assert.equal(stateCoverage(facts(false, 2, true)), 'unexplored');
  assert.equal(stateCoverage(facts(true, 1, true)), 'partial');
});

test('AC1: stateCoverage reads no State field other than explored, actionsCapped and depthCapped', () => {
  // The guard itself works: any other field throws.
  assert.throws(() => guarded(COMPLETE).route, /coverage read State\.route/);
  assert.throws(() => Object.keys(guarded(COMPLETE)), /ownKeys/);
  const cases: [CoverageFacts, Coverage][] = [
    [UNEXPLORED, 'unexplored'], [CAPPED, 'partial'], [DEPTH_CAPPED, 'partial'], [COMPLETE, 'complete'], [facts(false, 2, true), 'unexplored'],
  ];
  for (const [f, want] of cases) assert.equal(stateCoverage(guarded(f)), want, JSON.stringify(f));
  // The helpers built on it read nothing more either.
  const all = cases.map(([f]) => guarded(f));
  assert.deepEqual(coverageCounts(all), { complete: 1, partial: 2, unexplored: 2 });
  assert.equal(graphCoverage(all), 'partial');
  assert.equal(leafCoverage(guarded(DEPTH_CAPPED)), 'partial');
});

// ---------- AC3: graph coverage and counts ----------

test('AC3: graphCoverage is complete iff every state is complete, unexplored iff none is explored, else partial', () => {
  const rows: [CoverageFacts[], Coverage][] = [
    [[COMPLETE, COMPLETE], 'complete'],
    [[COMPLETE], 'complete'],
    [[UNEXPLORED, UNEXPLORED], 'unexplored'],
    [[facts(false, 4, true)], 'unexplored'],
    [[COMPLETE, CAPPED], 'partial'],
    [[COMPLETE, UNEXPLORED], 'partial'],
    [[CAPPED, UNEXPLORED], 'partial'],
    [[DEPTH_CAPPED], 'partial'],
    [[DEPTH_CAPPED, DEPTH_CAPPED, COMPLETE], 'partial'],
  ];
  for (const [states, want] of rows) {
    assert.equal(graphCoverage(states), want, JSON.stringify(states));
    const c = coverageCounts(states);
    assert.equal(c.complete + c.partial + c.unexplored, states.length);
    assert.deepEqual(c, {
      complete: states.filter((s) => hand(s) === 'complete').length,
      partial: states.filter((s) => hand(s) === 'partial').length,
      unexplored: states.filter((s) => hand(s) === 'unexplored').length,
    });
    // leafCoverage: a list is graph coverage, one state is its own coverage.
    assert.equal(leafCoverage(states), want);
    for (const s of states) assert.equal(leafCoverage(s), hand(s));
  }
  // An empty list (no states, a flow that matched none) explored nothing: never complete (R8).
  assert.equal(graphCoverage([]), 'unexplored');
  assert.equal(leafCoverage([]), 'unexplored');
  assert.deepEqual(coverageCounts([]), { complete: 0, partial: 0, unexplored: 0 });
});

// ---------- AC5: completeness by feature ----------

const SNAP = 'fixture-signed-out-desktop-20261122T000000Z';
const [A, B, C, D] = [hex(0xa), hex(0xb), hex(0xc), hex(0xd)];

/** A graph whose states a (complete), b (partial), c (unexplored) and d (complete) are not in feature F unless listed. */
function abcGraph(snapshotId: string = SNAP): Graph {
  const g = sampleGraph();
  const tpl = g.states[0];
  const st = (id: string, f: CoverageFacts, route: string): State => ({ ...tpl, id, route, url: `https://x.test${route}`, ...f });
  g.snapshot = { ...g.snapshot, id: snapshotId, target: 'fixture' };
  g.states = [st(A, COMPLETE, '/f'), st(B, CAPPED, '/f/b'), st(C, UNEXPLORED, '/f/c'), st(D, COMPLETE, '/g')];
  g.edges = [];
  return g;
}

/** Writes graph.json for `g` under `runDir`; returns its bytes. */
function writeRun(runDir: string, g: Graph): Buffer {
  mkdirSync(runDir, { recursive: true });
  writeGraphJson(g, join(runDir, 'graph.json'));
  return readFileSync(join(runDir, 'graph.json'));
}

/** A features.json for the graph whose bytes are `bytes`: F covers [a, b, c], G covers [d]. */
function abcFeatures(bytes: Uint8Array, over: Partial<FeaturesFile> = {}): FeaturesFile {
  const feature = (id: string, states: string[]): FeaturesFile['features'][number] => ({
    id, name: id, routePrefix: id.split('|')[0], navLabel: null, states, flows: [],
    coverage: { complete: 0, partial: 0, unexplored: 0, ratio: 0 },   // measure recomputes; never copied
  });
  return {
    featuresVersion: 1, snapshotId: SNAP, graphHash: sha256(bytes), derivedAt: '2026-11-22T00:00:00.000Z',
    features: [feature('/f|f', [A, B, C]), feature('/g|g', [D])], unassigned: [], ...over,
  };
}
const writeFeaturesJson = (runDir: string, f: unknown): void => writeFileSync(join(runDir, 'features.json'), JSON.stringify(f, null, 2));

test('AC5: features.json present: app.completenessByFeature[F] counts its states by the one rule', () => {
  const run = join(tmp('feat'), 'run');
  const bytes = writeRun(run, abcGraph());
  writeFeaturesJson(run, abcFeatures(bytes));
  const s = measureRun(run).scores;
  assert.deepEqual(s.app.completenessByFeature, {
    '/f|f': { complete: 1, partial: 1, unexplored: 1 },
    '/g|g': { complete: 1, partial: 0, unexplored: 0 },
  });
  assert.deepEqual(readScores(run).app, { leaves: {}, completenessByFeature: s.app.completenessByFeature });
  assert.equal(s.measureVersion, MEASURE_VERSION);
  // The pure entry point gives the same counts, and the helper reads the features list only.
  assert.deepEqual(completenessByFeature(abcFeatures(bytes), abcGraph().states), s.app.completenessByFeature);
  assert.deepEqual(measureGraph(abcGraph(), bytes, { features: abcFeatures(bytes) }).app.completenessByFeature, s.app.completenessByFeature);
  // A listed id the graph does not hold is not counted.
  assert.deepEqual(completenessByFeature({ features: [{ ...abcFeatures(bytes).features[0], states: [A, hex(0xee)] }] }, abcGraph().states),
    { '/f|f': { complete: 1, partial: 0, unexplored: 0 } });
});

/** measureRun with a log; returns the scores and the logged lines. */
function measureLogged(run: string): { scores: ScoresFile; lines: string[] } {
  const lines: string[] = [];
  return { scores: measureRun(run, { log: (l) => lines.push(l) }).scores, lines };
}
/** The one notice measure logs when features.json cannot fill completenessByFeature. */
const notice = (run: string, why: RegExp): RegExp =>
  new RegExp(`^${run.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}: app\\.completenessByFeature left empty \\(${why.source}\\); run \`ariadne features .*\`, then re-measure$`);

test('AC5: features.json absent: app.completenessByFeature is {}, and one line says why and how to fix it', () => {
  const run = join(tmp('nofeat'), 'run');
  writeRun(run, abcGraph());
  const { scores, lines } = measureLogged(run);
  assert.deepEqual(scores.app, { leaves: {}, completenessByFeature: {} });
  assert.equal(lines.length, 1, lines.join('\n'));
  assert.match(lines[0], notice(run, /no features\.json/));
  assert.ok(lines[0].includes(`ariadne features ${run}`), lines[0]);
  assert.deepEqual(measureGraph(abcGraph(), Buffer.from('x')).app.completenessByFeature, {});
});

test('AC5: a features.json that does not describe this graph (stale, other version or snapshot, malformed entries, symlink) is not used', () => {
  const cases: [string, (bytes: Buffer) => unknown, RegExp][] = [
    ['stale graphHash', (b) => abcFeatures(b, { graphHash: sha256('another graph') }), /features\.json is stale: its graphHash is not the sha256 of graph\.json/],
    ['another featuresVersion', (b) => ({ ...abcFeatures(b), featuresVersion: 2 }), /features\.json has featuresVersion 2, not 1/],
    ['another snapshot', (b) => abcFeatures(b, { snapshotId: 'other-snapshot' }), /features\.json is for snapshot "other-snapshot"/],
    ['features not a list', (b) => ({ ...abcFeatures(b), features: {} }), /features\.json has malformed feature entries/],
    ['an entry without states', (b) => ({ ...abcFeatures(b), features: [{ id: '/f|f' }] }), /features\.json has malformed feature entries/],
    ['an id that is not a feature id', (b) => ({ ...abcFeatures(b), features: [{ ...abcFeatures(b).features[0], id: '__proto__' }] }), /features\.json has malformed feature entries/],
    ['null', () => null, /features\.json has featuresVersion null, not 1/],
  ];
  for (const [why, make, reason] of cases) {
    const run = join(tmp('stale'), 'run');
    writeFeaturesJson(run, make(writeRun(run, abcGraph())));
    const { scores, lines } = measureLogged(run);
    assert.deepEqual(scores.app.completenessByFeature, {}, why);
    assert.equal(lines.length, 1, `${why}: ${lines.join('\n')}`);
    assert.match(lines[0], notice(run, reason), why);
  }
  // A usable features.json logs nothing.
  const good = join(tmp('good'), 'run');
  writeFeaturesJson(good, abcFeatures(writeRun(good, abcGraph())));
  assert.deepEqual(measureLogged(good).lines, []);
  // A symlinked features.json (even to a valid file) is not ours.
  const run = join(tmp('link'), 'run');
  const bytes = writeRun(run, abcGraph());
  const elsewhere = join(tmp('elsewhere'), 'features.json');
  writeFileSync(elsewhere, JSON.stringify(abcFeatures(bytes)));
  symlinkSync(elsewhere, join(run, 'features.json'));
  const linked = measureLogged(run);
  assert.deepEqual(linked.scores.app.completenessByFeature, {});
  assert.match(linked.lines[0], notice(run, /features\.json is a symlink/));
});

test('AC5: a corrupt features.json is an invalid-config error naming the file and the fix; nothing is written', () => {
  const bad = join(tmp('corrupt'), 'run');
  writeRun(bad, abcGraph());
  writeFileSync(join(bad, 'features.json'), '{ not json');
  assert.throws(() => measureRun(bad), (e: unknown) => e instanceof ConfigError
    && e.message.startsWith(`${join(bad, 'features.json')} is not valid JSON (`)
    && e.message.includes(`ariadne features ${bad}`));
  assert.ok(!existsSync(join(bad, 'scores.json')), 'no scores.json was written');
  const r = spawnSync(process.execPath, ['--import', 'tsx', src('cli.ts'), 'measure', bad, '--json'], { cwd: REPO, encoding: 'utf8', timeout: 120_000 });
  assert.equal(r.status, 1, r.stderr);
  const env = JSON.parse(r.stdout) as { ok: boolean; error: { code: string; message: string } };
  assert.equal(env.ok, false);
  assert.equal(env.error.code, 'invalid-config');
  assert.ok(env.error.message.includes(join(bad, 'features.json')), env.error.message);
  // Without --json the CLI prints the notice for a missing features.json on stderr.
  rmSync(join(bad, 'features.json'));
  const t = spawnSync(process.execPath, ['--import', 'tsx', src('cli.ts'), 'measure', bad], { cwd: REPO, encoding: 'utf8', timeout: 120_000 });
  assert.equal(t.status, 0, t.stderr);
  assert.match(t.stderr, new RegExp(notice(bad, /no features\.json/).source, 'm'));
});

// ---------- AC6: featureCompleteness across a crawl set ----------

const SET_ID = 'fixture-signed-out-set-20261122T000000Z';
const snapFor = (name: string): string => `fixture-signed-out-${name}-20261122T000000Z`;

const SET_MEMBERS = [
  { name: 'desktop', cls: 'desktop' as const, width: 1440, height: 900 },
  { name: 'tablet', cls: 'tablet' as const, width: 820, height: 1180 },
  { name: 'mobile', cls: 'mobile' as const, width: 390, height: 844 },
];

/** A hand-built 3-member crawl set, each member with graph.json and a matching features.json. */
function handSet(): { root: string; setDir: string; members: typeof SET_MEMBERS } {
  const root = join(tmp('set'), 'runs');
  const members = SET_MEMBERS;
  members.forEach((m, i) => {
    const g = abcGraph(snapFor(m.name));
    g.snapshot = { ...g.snapshot, crawlSet: SET_ID, viewport: { name: m.name, width: m.width, height: m.height, class: m.cls } };
    // Each member explores a different amount: the desktop all of F, the mobile none of it.
    if (i === 0) for (const s of g.states) Object.assign(s, COMPLETE);
    if (i === 2) for (const s of g.states.slice(0, 3)) Object.assign(s, UNEXPLORED);
    const run = join(root, snapFor(m.name));
    const bytes = writeRun(run, g);
    const f = abcFeatures(bytes, { snapshotId: snapFor(m.name) });
    // The tablet has no G feature: it adds no G entry.
    if (i === 1) f.features = f.features.slice(0, 1);
    writeFeaturesJson(run, f);
  });
  const manifest: CrawlSetManifest = {
    setVersion: 1, id: SET_ID, target: 'fixture', role: 'signed-out', mode: 'bounded', configPath: '', configHash: 'c'.repeat(64),
    createdAt: '2026-11-22T00:00:00.000Z',
    viewports: members.map((m) => ({ name: m.name, width: m.width, height: m.height, class: m.cls, source: 'preset' as const })),
    members: members.map((m) => ({ viewportName: m.name, snapshotId: snapFor(m.name), runDir: '/nonexistent', status: 'complete' as const })),
    status: 'complete', breakpoints: null,
  };
  const setDir = join(root, 'sets', SET_ID);
  mkdirSync(setDir, { recursive: true });
  writeFileSync(join(setDir, 'set.json'), JSON.stringify(manifest, null, 2));

  return { root, setDir, members };
}
const measureSetCli = (setDir: string): ReturnType<typeof spawnSync> =>
  spawnSync(process.execPath, ['--import', 'tsx', src('cli.ts'), 'measure', setDir], { cwd: REPO, encoding: 'utf8', timeout: 120_000 });

test('AC6: `ariadne measure <crawl-set>` fills featureCompleteness[F][snapshotId] with each member\'s completenessByFeature[F]', () => {
  const { root, setDir, members } = handSet();
  const r = measureSetCli(setDir);
  assert.equal(r.status, 0, String(r.stderr));
  const file = JSON.parse(readFileSync(join(setDir, 'scores-set.json'), 'utf8')) as SetScoresFile;
  assert.equal(setScoresFileError(file), null);

  // Built from the member scores.json files, not from the implementation.
  const expected: SetScoresFile['featureCompleteness'] = {};
  for (const m of members) {
    const s = readScores(join(root, snapFor(m.name)));
    for (const [f, counts] of Object.entries(s.app.completenessByFeature)) (expected[f] ??= {})[snapFor(m.name)] = counts;
  }
  assert.deepEqual(file.featureCompleteness, expected);
  // And the hand values: desktop all complete, tablet 1/1/1, mobile all unexplored; G absent on the tablet.
  assert.deepEqual(file.featureCompleteness, {
    '/f|f': {
      [snapFor('desktop')]: { complete: 3, partial: 0, unexplored: 0 },
      [snapFor('tablet')]: { complete: 1, partial: 1, unexplored: 1 },
      [snapFor('mobile')]: { complete: 0, partial: 0, unexplored: 3 },
    },
    '/g|g': {
      [snapFor('desktop')]: { complete: 1, partial: 0, unexplored: 0 },
      [snapFor('mobile')]: { complete: 1, partial: 0, unexplored: 0 },
    },
  });
});

test('AC6: a corrupt member features.json fails the set before any member is re-measured', () => {
  const { root, setDir, members } = handSet();
  // The last member's features.json is corrupt; the first two would be measured first.
  writeFileSync(join(root, snapFor('mobile'), 'features.json'), '{ not json');
  const r = measureSetCli(setDir);
  assert.equal(r.status, 1, String(r.stdout));
  assert.ok(String(r.stderr).includes(`${join(root, snapFor('mobile'), 'features.json')} is not valid JSON`), String(r.stderr));
  for (const m of members) assert.ok(!existsSync(join(root, snapFor(m.name), 'scores.json')), `${m.name} was not measured`);
  assert.ok(!existsSync(join(setDir, 'scores-set.json')), 'no set file was written');
});

// ---------- AC7: one definition ----------

test('AC7: one coverage definition: coverage.ts declares it; features.ts and src/read import it', () => {
  const all = readdirSync(src(), { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'));
  const declaring = (re: RegExp): string[] => all.filter((f) => re.test(readFileSync(src(f), 'utf8')));
  assert.deepEqual(declaring(/\bfunction (coverageOf|stateCoverage|coverageCounts|graphCoverage)\b/), [join('measure', 'coverage.ts')]);
  // No second copy of the rule's tell-tale expression anywhere else in src/.
  assert.deepEqual(declaring(/actionsCapped\s*>\s*0\s*\|\|\s*\w+\.depthCapped/), [join('measure', 'coverage.ts')]);
  const text = (f: string): string => readFileSync(src(f), 'utf8');
  assert.match(text('measure/features.ts'), /import \{ coverageCounts \} from '\.\/coverage\.ts'/);
  // src/read summarises snapshots in read/sets.ts (ui-crawl-sets-list moved summarize there from read/index.ts).
  assert.match(text('read/sets.ts'), /import \{ coverageCounts, stateCoverage \} from '\.\.\/measure\/coverage\.ts'/);
  assert.match(text('measure/index.ts'), /import \{ completenessByFeature, stateCoverage \} from '\.\/coverage\.ts'/);
  // coverage.ts imports types only, so it reaches nothing (no node:sqlite, store.ts or playwright).
  const imports = text('measure/coverage.ts').split('\n').filter((l) => /^import\b/.test(l));
  assert.ok(imports.length > 0 && imports.every((l) => /^import type /.test(l)), imports.join('\n'));
  assert.doesNotMatch(text('measure/coverage.ts'), /import\.meta|__dirname/);
});

// ---------- AC8: the measureVersion bump ----------

test('AC8: a scores.json measured before this story is measure-version-changed and needs a re-measure', () => {
  assert.equal(MEASURE_VERSION, 'measure@2');
  const root = join(tmp('stale-read'), 'runs');
  const run = join(root, SNAP);
  writeRun(run, abcGraph());
  measureRun(run);
  const home = join(tmp('home'), 'home');
  mkdirSync(home);
  const api = createReadApi({ runsRoot: root, home, curvesRepo: null });
  assert.equal(api.loadScores(SNAP, { curves: 'none' }).stale, null, 'freshly measured');
  assert.equal(scoresStalenessAtPath(run), null);
  // The file as the previous code wrote it.
  const old = readScores(run);
  old.measureVersion = 'measure@1';
  writeFileSync(join(run, 'scores.json'), JSON.stringify(old, null, 2));
  const stale = api.loadScores(SNAP, { curves: 'none' }).stale;
  assert.equal(stale, 'measure-version-changed');
  assert.equal(requiresRemeasure(stale), true);
  assert.equal(scoresStalenessAtPath(run), 'measure-version-changed');
  // Re-measuring clears it.
  measureRun(run);
  assert.equal(api.loadScores(SNAP, { curves: 'none' }).stale, null);
});

// ---------- AC2 + AC4 + AC9: a depth-capped, stopped crawl of fixture-app-v2 ----------

const V1_RISKY = ['/deleted', '/signup-done', '/checkout'];
const ALL_RISKY = [...V1_RISKY, '/v2/api/publish', '/api/mutate', '/v2/api/mutate', '/v2/campaigns/create'];
/** How many depth-capped states the crawl explores before the test stops it. */
const STOP_AFTER_DEPTH_CAPS = 3;

let fx: Fixture;
let run: string;
let graph: Graph;
let scores: ScoresFile;
let stopReason: string | null;

before(async () => {
  fx = await startFixture();
  const out = tmp('crawl');
  const config = buildConfig({
    target: 'fixture',
    startUrl: fx.v2Url,
    budget: { maxStates: 8, maxDepth: 1, timeLimitSec: 600, perRouteCap: 6, maxActionsPerState: 40, maxSelectOptions: 2 },
    politeness: { actionDelayMs: 250, settleTimeoutMs: 1500, navigationTimeoutMs: 10000, maxLoadAvg: 0, loadWaitSec: 1 },
    viewports: { desktop: { name: 'desktop', width: 1280, height: 800 } },
    outDir: out,
  });
  // A small maxStates alone never stops a crawl (new states are skipped, every queued one is still
  // explored), so the test stops it with the injectable clock: after the third depth-capped state,
  // time jumps past timeLimitSec and the crawl ends at its next check, its queue not drained.
  let offset = 0;
  let caps = 0;
  const r = await crawl({
    config, viewport: 'desktop', now: () => Date.now() + offset,
    log: (m) => { if (/depth cap 1: not expanding/.test(m) && ++caps === STOP_AFTER_DEPTH_CAPS) offset = 3_600_000; },
  });
  run = r.runDir;
  graph = JSON.parse(readFileSync(join(run, 'graph.json'), 'utf8')) as Graph;
  stopReason = graph.snapshot.stopReason;
  scores = measureRun(run).scores;
});
after(async () => {
  await fx?.close();
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

test('AC2: with budget.maxDepth 1, every depth-capped state is partial in scores.json, never complete', () => {
  const capped = graph.states.filter((s) => s.depthCapped);
  assert.equal(capped.length, STOP_AFTER_DEPTH_CAPS, 'the depth cap stopped the expected states');
  for (const s of capped) {
    assert.equal(s.depth, 1);
    assert.equal(scores.states[s.id].coverage, 'partial', `${s.route} is depth-capped`);
  }
  // The root was expanded, not depth-capped.
  const root = graph.states.find((s) => s.depth === 0)!;
  assert.equal(root.depthCapped, false);
  assert.equal(scores.states[root.id].coverage, hand(root));
});

test('AC4: a partial crawl measured: every state\'s coverage is stateCoverage of its graph state; unexplored states are listed', () => {
  assert.equal(graph.snapshot.status, 'budget-exhausted');
  assert.match(stopReason ?? '', /time limit/);
  assert.deepEqual(Object.keys(scores.states).sort(), graph.states.map((s) => s.id).sort());
  for (const s of graph.states) {
    assert.equal(scores.states[s.id].coverage, stateCoverage(s), s.route);
    assert.equal(scores.states[s.id].coverage, hand(s), s.route);
  }
  const unexplored = graph.states.filter((s) => !s.explored);
  assert.ok(unexplored.length > 0, 'the stopped crawl left states unexplored');
  for (const s of unexplored) assert.equal(scores.states[s.id].coverage, 'unexplored', s.route);
  assert.ok(graph.states.length <= 8, 'maxStates held');
});

test('AC5 on the fixture: completenessByFeature matches features.json Feature.coverage counts', () => {
  const copy = join(tmp('fx-feat'), 'run');
  mkdirSync(copy);
  writeFileSync(join(copy, 'graph.json'), readFileSync(join(run, 'graph.json')));
  const f = writeFeatures(copy);
  assert.ok(f.features.length > 0, 'the v2 nav gives features');
  const s = measureRun(copy).scores;
  assert.deepEqual(s.app.completenessByFeature,
    Object.fromEntries(f.features.map((x) => [x.id, { complete: x.coverage.complete, partial: x.coverage.partial, unexplored: x.coverage.unexplored }])));
});

test('AC9: the partial crawl pressed no risky control and no mutating request reached the fixture', () => {
  assert.ok(fx.hits.length > 0);
  assert.deepEqual(fx.hits.filter((h) => h.method !== 'GET'), [], 'only GET requests reached the fixture');
  const paths = fx.hits.map((h) => h.path);
  for (const p of ALL_RISKY) assert.ok(!paths.includes(p), `${p} was requested`);
  // Every risky edge is blocked (activated: false), and no activated edge presses a risky control.
  for (const e of graph.edges.filter((x) => x.risk !== null)) assert.equal(e.activated, false, e.label);
  const byId = new Map(graph.states.map((s) => [s.id, s]));
  for (const e of graph.edges.filter((x) => x.activated)) {
    const c = byId.get(e.from)?.controls.find((x) => x.key === e.action.controlKey);
    assert.ok(!c?.risk, `${e.label} pressed a risky control`);
  }
});
