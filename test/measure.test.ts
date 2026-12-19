// Measure skeleton (C2 member scores file): scores.json shape (raw only), items.controls hand counts
// and the fold rule, the ranking read back through src/read, failed-leaf isolation, staleness and
// --show, the scores.sqlite mirror, lock independence and not-found.
// Specs: .pHive/epics/ui-complexity-scoring/specs/measure-skeleton.feature.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { buildConfig, canonicalJson } from '../src/config.ts';
import { crawl } from '../src/crawler.ts';
import { acquireLock } from '../src/lock.ts';
import { measureGraph, measureRun, openScoresSqliteBuild, STATE_LEAVES } from '../src/measure/index.ts';
import { inFold } from '../src/measure/leaves/fold.ts';
import { itemsControls } from '../src/measure/leaves/items.ts';
import { isStructural, leafDef, leavesAt, REGISTRY, type StateLeafImpl } from '../src/measure/leaves/registry.ts';
import {
  MEASURE_VERSION, measureConfigHash, resolvedMeasureConfig, scoresJsonText, staleness, writeScoresJson,
  type LeafDef, type LeafValue, type ResolvedMeasureConfig, type ScoresFile, type StaleReason,
} from '../src/measure/scores.ts';
import type { Control, Graph, State } from '../src/model.ts';
import type { StaleReason as ReadStaleReason } from '../src/read/index.ts';
import { readScoresFileAtPath, scoresStalenessAtPath } from '../src/read/scores.ts';
import { writeGraphJson } from '../src/store.ts';
import { startFixture, type Fixture } from './fixtures/server.ts';
import { sampleGraph } from './helpers.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = (...parts: string[]): string => join(REPO, 'src', ...parts);

const made: string[] = [];
function tmp(prefix: string): string {
  const d = mkdtempSync(join(tmpdir(), `ariadne-measure-${prefix}-`));
  made.push(d);
  return d;
}

let fx: Fixture;
/** The fixture crawl's run directory; never measured in place, tests measure copies. */
let baseRun: string;
let graph: Graph;

before(async () => {
  fx = await startFixture();
  const out = tmp('crawl');
  const config = buildConfig({
    target: 'fixture',
    startUrl: fx.url,
    budget: { maxStates: 30, maxDepth: 4, timeLimitSec: 300, perRouteCap: 6, maxActionsPerState: 40, maxSelectOptions: 2 },
    politeness: { actionDelayMs: 250, settleTimeoutMs: 1500, navigationTimeoutMs: 10000, maxLoadAvg: 0, loadWaitSec: 1 },
    // The hand-written values are for a 1280x800 desktop (the preset is 1440x900 since D9); a config entry keeps class desktop.
    viewports: { desktop: { name: 'desktop', width: 1280, height: 800 } },
    outDir: out,
  });
  const r = await crawl({ config, viewport: 'desktop', log: () => {} });
  baseRun = r.runDir;
  graph = JSON.parse(readFileSync(join(baseRun, 'graph.json'), 'utf8')) as Graph;
});
after(async () => {
  await fx?.close();
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

/** A copy of the fixture run directory with only its graph files. */
function runCopy(): string {
  const d = join(tmp('run'), 'run');
  // features.json (written at the end of every crawl since crawl-mode-flows) stays behind too: these
  // tests measure the graph alone (coverage.test.ts covers completenessByFeature).
  cpSync(baseRun, d, { recursive: true, filter: (f) => !/scores\.|features\.json$/.test(f) });
  return d;
}

interface Cli { status: number | null; stdout: string; stderr: string }
function cli(args: string[], env: Record<string, string> = {}): Cli {
  const r = spawnSync(process.execPath, ['--import', 'tsx', src('cli.ts'), 'measure', ...args], {
    cwd: REPO, env: { ...process.env, ...env }, encoding: 'utf8', timeout: 60_000,
  });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}
const envelope = (r: Cli): { ok: boolean; data?: { snapshotId: string; ranking: { stateId: string; route: string; title: string; page: number | null; fold: number | null }[] }; error?: { code: string; message: string } } =>
  JSON.parse(r.stdout);

const sha256 = (b: string | Uint8Array): string => createHash('sha256').update(b).digest('hex');
const readScores = (runDir: string): ScoresFile => JSON.parse(readFileSync(join(runDir, 'scores.json'), 'utf8'));
const editScores = (runDir: string, edit: (s: ScoresFile) => void): void => {
  const s = readScores(runDir);
  edit(s);
  writeFileSync(join(runDir, 'scores.json'), JSON.stringify(s, null, 2));
};

// Hand counts, written from the AC, not from the implementation.
const handPage = (s: State): number => s.controls.filter((c) => c.visibility !== 'hidden').length;
const handFold = (s: State, w: number, h: number): number =>
  s.controls.filter((c) => c.visibility !== 'hidden' && c.box.y < h && c.box.x < w).length;
const handCoverage = (s: State): string =>
  !s.explored ? 'unexplored' : s.actionsCapped > 0 || s.depthCapped ? 'partial' : 'complete';
/** Every state by page count descending, then route, then state id (code-unit order). */
function handRanking(g: Graph): string[] {
  return [...g.states]
    .sort((a, b) => handPage(b) - handPage(a) || (a.route < b.route ? -1 : a.route > b.route ? 1 : 0) || (a.id < b.id ? -1 : 1))
    .map((s) => s.id);
}

// ---------- compile-time contract checks (npm run typecheck) ----------
type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
// flowsError is optional: present only when the flows pass failed as a whole (test/flows.test.ts).
// timingErrors is optional: present only when an engine failed on a flow (test/flows.test.ts).
// results is optional: present only when the run has a results.json (test/result-goal.test.ts).
const SCORES_FILE_KEYS: Record<Exclude<keyof ScoresFile, 'flowsError' | 'timingErrors' | 'results'>, true> = {
  scoresVersion: true, snapshotId: true, crawlSet: true, viewportClass: true, graphHash: true, measureConfigHash: true,
  measureConfig: true, measureVersion: true, registryVersion: true, measuredAt: true, states: true, flows: true, app: true,
};
const LEAF_VALUE_KEYS: Record<keyof LeafValue, true> = { value: true, status: true, coverage: true, error: true };
const LEAF_DEF_KEYS: Record<keyof LeafDef, true> = {
  id: true, family: true, level: true, unit: true, scopes: true, curve: true, bounds: true, informational: true, since: true,
};
const RMC_KEYS: Record<keyof ResolvedMeasureConfig, true> = {
  measureConfigVersion: true, target: true, sourcePath: true, flows: true, presets: true, presetFor: true, levelsK: true,
};
const STALE_REASON_IS_C2: Same<StaleReason, 'graph-changed' | 'measure-config-changed' | 'measure-version-changed' | 'leaves-added'> = true;
const READ_LIB_RE_EXPORTS_IT: Same<ReadStaleReason, StaleReason> = true;
void [LEAF_VALUE_KEYS, LEAF_DEF_KEYS, RMC_KEYS, STALE_REASON_IS_C2, READ_LIB_RE_EXPORTS_IT];

// ---------- AC1: scores.json shape ----------

/** Every key of every object in `v`. */
function allKeys(v: unknown, out: string[] = []): string[] {
  if (Array.isArray(v)) for (const x of v) allKeys(x, out);
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { out.push(k); allKeys(x, out); }
  return out;
}

test('AC1: `measure <run-dir>` writes a raw member scores.json with every C2 field', () => {
  const run = runCopy();
  const before = Date.now();
  const r = cli([run]);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(join(run, 'scores.json')));
  const s = readScores(run);
  assert.deepEqual(Object.keys(s).sort(), Object.keys(SCORES_FILE_KEYS).sort());
  assert.equal(s.scoresVersion, 1);
  assert.equal(s.snapshotId, graph.snapshot.id);
  assert.equal(s.crawlSet, graph.snapshot.crawlSet);
  assert.equal(s.viewportClass, 'desktop');
  assert.equal(s.graphHash, sha256(readFileSync(join(run, 'graph.json'))));
  assert.deepEqual(s.measureConfig, {
    measureConfigVersion: 1, target: 'fixture', sourcePath: null, flows: [], presets: {},
    presetFor: { desktop: 'none', tablet: 'none', mobile: 'none', custom: 'none' }, levelsK: 3,
  });
  const { sourcePath: _sp, ...hashed } = s.measureConfig;
  assert.equal(s.measureConfigHash, sha256(canonicalJson(hashed)));
  assert.equal(s.measureVersion, MEASURE_VERSION);
  assert.equal(s.registryVersion, 5, 'leaves-items, leaves-groupings, leaves-levels-connectivity and path-selection-leaves each bumped the registry once');
  assert.match(s.measuredAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  assert.ok(Date.parse(s.measuredAt) >= before - 1000);
  assert.deepEqual(Object.keys(s.states).sort(), graph.states.map((st) => st.id).sort());
  for (const st of graph.states) {
    const e = s.states[st.id];
    assert.deepEqual(Object.keys(e).sort(), ['coverage', 'leaves', 'route', 'title']);
    assert.equal(e.route, st.route);
    assert.equal(e.title, st.title);
    assert.equal(e.coverage, handCoverage(st));
    // Every registered state leaf, in registry order (test/leaves-items.test.ts,
    // test/leaves-groupings.test.ts and test/leaves-structure.test.ts check the values).
    assert.deepEqual(Object.keys(e.leaves), leavesAt('state').map((l) => l.id));
    assert.deepEqual(Object.keys(e.leaves['items.controls']).sort(), ['fold', 'page']);
  }
  // One auto flow per non-start state, each with the nine path leaves (test/flows.test.ts checks the values).
  assert.deepEqual(Object.keys(s.flows), graph.states.slice(1).map((st) => `auto:${st.id}`));
  for (const f of Object.values(s.flows)) assert.deepEqual(Object.keys(f.leaves), leavesAt('flow').map((l) => l.id));
  // The app block holds the structural app leaves (leaves-levels-connectivity), in registry order.
  assert.deepEqual(s.app.completenessByFeature, {});
  assert.deepEqual(Object.keys(s.app.leaves), leavesAt('app').map((l) => l.id));
  const forbidden = allKeys(s).filter((k) => ['curves', 'score', 'scores'].includes(k));
  assert.deepEqual(forbidden, [], 'no curves, score or scores key anywhere');
});

test('AC1: state coverage follows the one coverage rule; the measure config hash ignores sourcePath', () => {
  const base = sampleGraph().states[0];
  const st = (id: string, over: Partial<State>): State => ({ ...base, id, ...over });
  const g: Graph = {
    ...sampleGraph(),
    states: [
      st('u', { explored: false }),
      st('a', { explored: true, actionsCapped: 2 }),
      st('d', { explored: true, depthCapped: true }),
      st('c', { explored: true }),
      st('uc', { explored: false, actionsCapped: 1, depthCapped: true }),
    ],
  };
  const s = measureGraph(g, Buffer.from('x'));
  assert.deepEqual(
    Object.fromEntries(Object.entries(s.states).map(([id, e]) => [id, e.coverage])),
    { u: 'unexplored', a: 'partial', d: 'partial', c: 'complete', uc: 'unexplored' },
  );
  const rmc = resolvedMeasureConfig('t');
  assert.equal(measureConfigHash({ ...rmc, sourcePath: '/srv/ariadne/x/t.measure.json' }), measureConfigHash(rmc));
  assert.notEqual(measureConfigHash({ ...rmc, levelsK: 4 }), measureConfigHash(rmc));
});

// ---------- AC2: items.controls ----------

test('AC2: items.controls equals a hand count on every fixture state', () => {
  const { width, height } = graph.snapshot.viewport;
  assert.deepEqual([width, height], [1280, 800]);
  const s = measureRun(runCopy()).scores;
  assert.ok(graph.states.length >= 5, `fixture crawl has ${graph.states.length} states`);
  for (const st of graph.states) {
    const v = s.states[st.id].leaves['items.controls'];
    assert.deepEqual(v.page, { value: handPage(st), status: 'ok', coverage: null, error: null }, `page ${st.route} ${st.id}`);
    assert.deepEqual(v.fold, { value: handFold(st, width, height), status: 'ok', coverage: null, error: null }, `fold ${st.route} ${st.id}`);
  }
  // The start state: "Footer about" sits below a 2000px spacer, so it is on the page but not in the fold,
  // and the closed menu's items are hidden, so they count nowhere.
  const home = graph.states.find((st) => st.route === '/' && st.depth === 0)!;
  const names = (pred: (c: Control) => boolean): string[] => home.controls.filter(pred).map((c) => c.name).sort();
  const page = s.states[home.id].leaves['items.controls'].page!.value!;
  const fold = s.states[home.id].leaves['items.controls'].fold!.value!;
  assert.equal(page - fold, 1, `below the fold: ${names((c) => c.visibility !== 'hidden' && c.box.y >= height)}`);
  assert.ok(!names((c) => c.visibility !== 'hidden').includes('Team'));
  assert.ok(names((c) => c.visibility !== 'hidden').includes('Delete everything'), 'risky controls count');
});

test('AC2: the fold rule reads geometry, never visibility "folded"', () => {
  const c = (visibility: Control['visibility'], x: number, y: number): Control => ({
    ...sampleGraph().states[0].controls[0], visibility, box: { x, y, width: 10, height: 10 },
  });
  const controls = [c('visible', 0, 0), c('folded', 10, 10), c('visible', 10, 800), c('visible', 1280, 10), c('hidden', 0, 0)];
  const vp = { name: 'desktop', width: 1280, height: 800, class: 'desktop' as const };
  assert.deepEqual(controls.map((x) => inFold(x, vp)), [true, true, false, false, false]);
  const state: State = { ...sampleGraph().states[0], controls };
  assert.deepEqual(itemsControls.measure(state, { viewport: vp }), { page: 4, fold: 2 });
  assert.doesNotMatch(readFileSync(src('measure', 'leaves', 'fold.ts'), 'utf8').replace(/\/\/.*|\/\*[\s\S]*?\*\//g, ''), /folded/);
  assert.doesNotMatch(readFileSync(src('measure', 'leaves', 'items.ts'), 'utf8'), /folded/);
});

test('AC2: the registry pins items.controls', () => {
  // leaves-items added twelve Items leaves (registryVersion 2), leaves-groupings five Groupings leaves
  // (3), leaves-levels-connectivity nine structural leaves (4), path-selection-leaves nine Path cost
  // leaves (5); items.controls is unchanged and first.
  assert.equal(REGISTRY.registryVersion, 5);
  assert.deepEqual(REGISTRY.leaves[0], { id: 'items.controls', family: 'items', level: 'state', unit: 'count', scopes: ['fold', 'page'], curve: 'log-normal', informational: false, since: 1 });
  assert.equal(leafDef('items.controls'), REGISTRY.leaves[0]);
  assert.equal(STATE_LEAVES[0], itemsControls);
  // STATE_LEAVES are the per-state (fold/page) leaves; the structural ones run over the whole graph.
  assert.deepEqual(STATE_LEAVES.map((l) => l.def.id), REGISTRY.leaves.filter((l) => l.level === 'state' && !isStructural(l)).map((l) => l.id));
});

// ---------- AC3: ranking via src/read ----------

test('AC3: the CLI ranks states by items.controls page value, equal to a hand ranking', () => {
  const run = runCopy();
  const r = cli([run, '--json', '--top', '1000']);
  assert.equal(r.status, 0, r.stderr);
  const env = envelope(r);
  assert.deepEqual(Object.keys(env).sort(), ['data', 'ok']);
  assert.equal(env.ok, true);
  assert.deepEqual(Object.keys(env.data!).sort(), ['ranking', 'snapshotId']);
  assert.equal(env.data!.snapshotId, graph.snapshot.id);
  const hand = handRanking(graph);
  assert.deepEqual(env.data!.ranking.map((x) => x.stateId), hand);
  const byId = new Map(graph.states.map((s) => [s.id, s]));
  for (const row of env.data!.ranking) {
    const st = byId.get(row.stateId)!;
    assert.deepEqual(row, { stateId: st.id, route: st.route, title: st.title, page: handPage(st), fold: handFold(st, 1280, 800) });
  }

  // The plain output lists the same states, in the same order (top 20 by default).
  const text = cli([run, '--show']);
  assert.equal(text.status, 0, text.stderr);
  const ids = text.stdout.split('\n').map((l) => /^\s*\d+\s.*\s([0-9a-f]{16})$/.exec(l)?.[1]).filter(Boolean);
  assert.deepEqual(ids, hand.slice(0, 20));
  // --top limits it.
  assert.deepEqual(envelope(cli([run, '--show', '--json', '--top', '2'])).data!.ranking.map((x) => x.stateId), hand.slice(0, 2));
});

test('AC3: the ranking is read from scores.json through src/read/scores.ts, not from the measure run', () => {
  const run = runCopy();
  assert.equal(cli([run]).status, 0);
  const last = handRanking(graph).at(-1)!;
  editScores(run, (s) => { s.states[last].leaves['items.controls'].page!.value = 999; });
  assert.equal(readScoresFileAtPath(run)!.states[last].leaves['items.controls'].page!.value, 999);
  const env = envelope(cli([run, '--show', '--json']));
  assert.equal(env.data!.ranking[0].stateId, last);
  assert.equal(env.data!.ranking[0].page, 999);
});

// ---------- AC4: failed-leaf isolation ----------

test('AC4: a throwing leaf is failed on every state; items.controls is still ok; scores.json is written', () => {
  const boom: StateLeafImpl = {
    def: { ...leafDef('items.controls')!, id: 'items.boom' },
    measure() { throw new Error('boom'); },
  };
  const run = runCopy();
  const { scores } = measureRun(run, { leaves: [itemsControls, boom] });
  for (const st of graph.states) {
    const leaves = scores.states[st.id].leaves;
    const failed = { value: null, status: 'failed', coverage: null, error: 'boom' };
    assert.deepEqual(leaves['items.boom'], { fold: failed, page: failed });
    assert.equal(leaves['items.controls'].page!.status, 'ok');
    assert.equal(leaves['items.controls'].fold!.status, 'ok');
  }
  assert.deepEqual(readScoresFileAtPath(run), scores, 'scores.json holds the same result');
  const db = new DatabaseSync(join(run, 'scores.sqlite'));
  try {
    const n = db.prepare("SELECT COUNT(*) AS n FROM leaf_values WHERE leaf_id = 'items.boom' AND status = 'failed' AND error = 'boom'").get() as { n: number };
    assert.equal(n.n, graph.states.length * 2);
  } finally {
    db.close();
  }
  // A non-numeric value fails the leaf too.
  const bad: StateLeafImpl = { def: boom.def, measure: () => ({ page: Number.NaN, fold: 1 }) };
  const s2 = measureGraph(graph, Buffer.from('x'), { leaves: [bad] });
  assert.equal(Object.values(s2.states)[0].leaves['items.boom'].fold!.status, 'failed');
});

// ---------- AC5: staleness ----------

test('AC5: rewriting graph.json makes scores graph-changed; --show refuses with stale-graph and prints no ranking', () => {
  const run = runCopy();
  assert.equal(cli([run]).status, 0);
  assert.equal(scoresStalenessAtPath(run), null);
  // What `crawl --resume` does: rewrite graph.json (here with a later finishedAt).
  const g = JSON.parse(readFileSync(join(run, 'graph.json'), 'utf8')) as Graph;
  g.snapshot.finishedAt = new Date(Date.parse(g.snapshot.finishedAt!) + 1000).toISOString();
  writeGraphJson(g, join(run, 'graph.json'));
  assert.equal(scoresStalenessAtPath(run), 'graph-changed');

  const j = cli([run, '--show', '--json']);
  assert.notEqual(j.status, 0);
  const env = envelope(j);
  assert.equal(env.ok, false);
  assert.equal(env.error!.code, 'stale-graph');
  assert.match(env.error!.message, /graph-changed/);
  assert.equal(env.data, undefined);
  const t = cli([run, '--show']);
  assert.notEqual(t.status, 0);
  assert.equal(t.stdout, '', 'no ranking');
  assert.match(t.stderr, /stale \(graph-changed\)/);

  // Re-measuring is the fix.
  assert.equal(cli([run]).status, 0);
  assert.equal(scoresStalenessAtPath(run), null);
});

test('AC5: an older registryVersion is leaves-added: --show prints the ranking with a warning', () => {
  const run = runCopy();
  assert.equal(cli([run]).status, 0);
  editScores(run, (s) => { s.registryVersion = 0; });
  assert.equal(scoresStalenessAtPath(run), 'leaves-added');
  const t = cli([run, '--show']);
  assert.equal(t.status, 0, t.stderr);
  assert.match(t.stderr, /warning: .*leaves-added/);
  assert.match(t.stdout, new RegExp(handRanking(graph)[0]));
  const env = envelope(cli([run, '--show', '--json']));
  assert.equal(env.ok, true);
  assert.equal(env.data!.ranking.length, Math.min(20, graph.states.length));
});

test('AC5: config and version changes are re-measure reasons too', () => {
  const run = runCopy();
  assert.equal(cli([run]).status, 0);
  editScores(run, (s) => { s.measureVersion = 'measure@0'; });
  assert.equal(scoresStalenessAtPath(run), 'measure-version-changed');
  assert.equal(envelope(cli([run, '--show', '--json'])).error!.code, 'stale-graph');
  editScores(run, (s) => { s.measureConfigHash = '0'.repeat(64); });
  assert.equal(scoresStalenessAtPath(run), 'measure-config-changed');
  assert.equal(envelope(cli([run, '--show', '--json'])).error!.code, 'stale-graph');
  // Another scoresVersion is "re-measure needed" too.
  editScores(run, (s) => { (s as { scoresVersion: number }).scoresVersion = 2; });
  assert.equal(envelope(cli([run, '--show', '--json'])).error!.code, 'stale-graph');
});

test('AC5: precedence graph-changed > measure-config-changed > measure-version-changed > leaves-added', () => {
  const bytes = Buffer.from('{"graph":1}');
  const ok = { graphHash: sha256(bytes), measureConfigHash: 'cfg', measureVersion: 'm@1', registryVersion: 3 };
  const check = (over: Partial<typeof ok>): StaleReason | null => staleness({ ...ok, ...over }, bytes, 'cfg', 'm@1', 3);
  assert.equal(check({}), null);
  assert.equal(check({ registryVersion: 4 }), null, 'a newer registry than ours is not leaves-added');
  assert.equal(check({ registryVersion: 2 }), 'leaves-added');
  assert.equal(check({ registryVersion: 2, measureVersion: 'm@0' }), 'measure-version-changed');
  assert.equal(check({ registryVersion: 2, measureVersion: 'm@0', measureConfigHash: 'x' }), 'measure-config-changed');
  assert.equal(check({ registryVersion: 2, measureVersion: 'm@0', measureConfigHash: 'x', graphHash: sha256('other') }), 'graph-changed');
  // The hash is of the bytes: the same JSON with other whitespace is a different graph.json.
  assert.equal(staleness(ok, Buffer.from('{ "graph": 1 }'), 'cfg', 'm@1', 3), 'graph-changed');
});

// ---------- AC6: scores.sqlite ----------

test('AC6: scores.sqlite mirrors scores.json: leaf_values per (state, leaf, scope), one flows row per flow', () => {
  const run = runCopy();
  // A previous mirror, with a table the writer never creates and a second name (hard link) for its file.
  const old = new DatabaseSync(join(run, 'scores.sqlite'));
  old.exec('CREATE TABLE junk (x)');
  old.close();
  linkSync(join(run, 'scores.sqlite'), join(run, 'old-link.sqlite'));

  const { scores } = measureRun(run);
  const db = new DatabaseSync(join(run, 'scores.sqlite'), { readOnly: true });
  try {
    const cols = (t: string): string[] => (db.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name);
    assert.deepEqual(cols('leaf_values'), ['snapshot_id', 'level', 'subject_id', 'leaf_id', 'scope', 'value', 'status', 'coverage', 'error']);
    assert.ok(cols('flows').length > 0, 'flows table exists');
    assert.deepEqual((db.prepare('SELECT flow_id FROM flows ORDER BY rowid').all() as { flow_id: string }[]).map((r) => r.flow_id), Object.keys(scores.flows));
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[]).map((t) => t.name);
    assert.deepEqual(tables, ['flows', 'leaf_values'], 'built fresh: the old file was replaced, not reopened');
    const rows = db.prepare('SELECT * FROM leaf_values ORDER BY subject_id, leaf_id, scope').all() as Record<string, unknown>[];
    // One row per (state, leaf, registered scope): page-only and whole leaves have one, fold + page
    // leaves two; plus one 'app' row per app leaf (scope whole).
    const stateRows = rows.filter((r) => r.level === 'state');
    assert.equal(stateRows.length, graph.states.length * leavesAt('state').reduce((n, l) => n + l.scopes.length, 0));
    assert.deepEqual(rows.filter((r) => r.level === 'app').map((r) => r.leaf_id).sort(), leavesAt('app').map((l) => l.id).sort());
    const expected = Object.entries(scores.states)
      .flatMap(([id, st]) => Object.entries(st.leaves).flatMap(([leaf, scopes]) => Object.entries(scopes).map(([scope, v]) => ({
        snapshot_id: scores.snapshotId, level: 'state', subject_id: id, leaf_id: leaf, scope,
        value: v!.value, status: v!.status, coverage: v!.coverage, error: v!.error,
      }))))
      .sort((a, b) => (a.subject_id + a.leaf_id + a.scope < b.subject_id + b.leaf_id + b.scope ? -1 : 1));
    assert.deepEqual(stateRows.map((r) => ({ ...r })), expected);
  } finally {
    db.close();
  }
  // Renamed over, not written in place: the old inode still has the old content, and no temp file is left.
  const oldDb = new DatabaseSync(join(run, 'old-link.sqlite'), { readOnly: true });
  try {
    assert.ok(oldDb.prepare("SELECT 1 FROM sqlite_master WHERE name = 'junk'").get());
  } finally {
    oldDb.close();
  }
  assert.deepEqual(readdirSync(run).filter((f) => f.includes('.tmp')), []);
});

// ---------- AC7: lock independence, not-found ----------

test('AC7: measure succeeds while another process holds the crawl lock', () => {
  const run = runCopy();
  const lock = join(tmp('lock'), 'crawl.lock');
  const release = acquireLock(lock, 'test crawl');
  try {
    const r = cli([run, '--json'], { ARIADNE_LOCK: lock });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(envelope(r).ok, true);
    assert.ok(existsSync(join(run, 'scores.json')));
    assert.equal(JSON.parse(readFileSync(lock, 'utf8')).pid, process.pid, 'the lock is untouched');
  } finally {
    release();
  }
  // Nothing on the measure path takes it.
  const measureFiles = readdirSync(src('measure'), { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'));
  for (const f of [...measureFiles.map((x) => src('measure', x)), src('read', 'scores.ts'), src('cli', 'json.ts')]) {
    assert.doesNotMatch(readFileSync(f, 'utf8'), /acquireLock|lock\.ts/, f);
  }
  const cliText = readFileSync(src('cli.ts'), 'utf8');
  const body = cliText.slice(cliText.indexOf('function measureCommand'), cliText.indexOf('async function main'));
  assert.ok(body.length > 0);
  assert.doesNotMatch(body, /acquireLock/);
});

test('AC7: a run dir without graph.json is not-found', () => {
  const empty = tmp('empty');
  for (const args of [[empty, '--json'], [empty, '--show', '--json'], [join(empty, 'missing'), '--json']]) {
    const r = cli(args);
    assert.notEqual(r.status, 0, args.join(' '));
    const env = envelope(r);
    assert.equal(env.ok, false);
    assert.equal(env.error!.code, 'not-found');
  }
  // A running crawl (checkpoint.json only) is not measured.
  const runningDir = tmp('running');
  writeFileSync(join(runningDir, 'checkpoint.json'), JSON.stringify({ graph }));
  assert.equal(envelope(cli([runningDir, '--json'])).error!.code, 'not-found');
  // --show with a graph but no scores.json.
  assert.equal(envelope(cli([runCopy(), '--show', '--json'])).error!.code, 'not-found');
  // Bad arguments.
  const bad = cli(['--json']);
  assert.equal(bad.status, 2);
  assert.equal(envelope(bad).error!.code, 'invalid-config');
  assert.ok(!existsSync(join(empty, 'scores.json')));
});

// ---------- AC8: the read lib still has no path to node:sqlite ----------

/** Relative imports (static, dynamic, type-only) of every module reachable from `entry`. */
function walk(entry: string): Map<string, string[]> {
  const seen = new Map<string, string[]>();
  const todo = [entry];
  while (todo.length) {
    const f = todo.pop()!;
    if (seen.has(f)) continue;
    const specs = ts.preProcessFile(readFileSync(f, 'utf8'), true, true).importedFiles.map((i) => i.fileName);
    seen.set(f, specs);
    for (const s of specs) if (s.startsWith('.')) todo.push(resolve(dirname(f), s));
  }
  return seen;
}

test('AC8: src/read reaches src/measure through scores.ts, coverage.ts, features.ts, leaves/registry.ts, curves.ts, curves-store.ts, tree.ts and the pure engine A label modules, never measure/index.ts or node:sqlite', () => {
  const mods = walk(src('read', 'index.ts'));
  const files = [...mods.keys()];
  // coverage-flags: the one coverage rule (coverage.ts) is reached too, from read/index.ts and features.ts.
  for (const f of [src('read', 'scores.ts'), src('measure', 'scores.ts'), src('measure', 'leaves', 'registry.ts'), src('measure', 'coverage.ts'), src('measure', 'features.ts')]) {
    assert.ok(files.includes(f), `reaches ${f}`);
  }
  for (const f of [src('measure', 'index.ts'), src('store.ts'), src('measure', 'leaves', 'items.ts')]) {
    assert.ok(!files.includes(f), `does not reach ${f}`);
  }
  assert.deepEqual([...mods.values()].flat().filter((s) => /sqlite/.test(s)), []);
  const fromReadScores = mods.get(src('read', 'scores.ts'))!.filter((s) => s.includes('measure'));
  // metric-tree-rollup: loadScores also reads the curves store and applies the pure read-time tree.
  // ui-flows: flowTimingLabel reuses engine A's pure timingLabel and the preset in force (in-force.ts, klm.ts,
  // types.ts are pure; cogulator.ts and flows.ts stay unreachable, checked below).
  // flows-accept-cli: staleness merges the overlay's accepted flows the way measure does (withAcceptedFlows
  // in config.ts, pure and already reachable from src/read through overlay-format.ts).
  assert.deepEqual([...new Set(fromReadScores)].sort(), [
    '../measure/config.ts', '../measure/curves-store.ts', '../measure/curves.ts', '../measure/engines/in-force.ts', '../measure/engines/klm.ts',
    '../measure/engines/types.ts', '../measure/leaves/registry.ts', '../measure/scores.ts', '../measure/tree.ts',
  ]);
  for (const f of [src('measure', 'engines', 'cogulator.ts'), src('measure', 'flows.ts'), src('measure', 'leaves', 'path-cost.ts')]) {
    assert.ok(!files.includes(f), `does not reach ${f}`);
  }
  // node:sqlite is imported by exactly one module under src/measure.
  const measureFiles = readdirSync(src('measure'), { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'));
  assert.deepEqual(measureFiles.filter((f) => readFileSync(src('measure', f), 'utf8').includes("'node:sqlite'")), ['index.ts']);
});

test('AC8: StaleReason and CoverageCounts are declared exactly once, in src/measure/scores.ts; the coverage rule in coverage.ts', () => {
  const all = readdirSync(src(), { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'));
  const declaring = (re: RegExp): string[] => all.filter((f) => re.test(readFileSync(src(f), 'utf8')));
  assert.deepEqual(declaring(/\btype StaleReason\s*=/), [join('measure', 'scores.ts')]);
  assert.deepEqual(declaring(/\binterface CoverageCounts\b|\btype CoverageCounts\s*=/), [join('measure', 'scores.ts')]);
  // coverage-flags moved the one coverage rule from scores.ts to coverage.ts.
  assert.deepEqual(declaring(/\bfunction (coverageOf|stateCoverage)\b/), [join('measure', 'coverage.ts')], 'one coverage rule');
});

test('t-041: scores.json is serialized per state and per flow, byte for byte JSON.stringify(scores, null, 2)', () => {
  const d = tmp('pieces');
  const base = measureGraph(graph, Buffer.from('x'), { now: new Date('2026-11-21T00:00:00Z') });
  const flow = { id: 'f\n"1"', name: 'line\nbreak \u00e9 \u2028', kind: 'declared', status: 'not-found', path: null, fewestHops: null, leaves: {}, timings: {} };
  const shapes: ScoresFile[] = [
    base,
    { ...base, states: {}, flows: {} },
    { ...base, flows: { [flow.id]: flow, other: { ...flow, id: 'other' } } as unknown as ScoresFile['flows'], flowsError: 'x\ny' },
    { ...base, states: { only: undefined } as unknown as ScoresFile['states'], extra: undefined } as unknown as ScoresFile,
    // toJSON anywhere (an entry, a map, a top-level value, the file itself) is serialized as JSON.stringify would.
    { ...base, states: { ...base.states, odd: { toJSON: (k: string) => ({ key: k }) } }, flows: { gone: { toJSON: () => undefined } } } as unknown as ScoresFile,
    { ...base, states: { toJSON: (k: string) => `map ${k}`, a: 1 }, app: { toJSON: (k: string) => [k, '\n'] } } as unknown as ScoresFile,
    { ...base, toJSON: () => ({ whole: true }) } as unknown as ScoresFile,
  ];
  for (const [i, s] of shapes.entries()) {
    let ticks = 0;
    const want = JSON.stringify(s, null, 2);
    assert.equal(scoresJsonText(s), want, `shape ${i}`);
    writeScoresJson(join(d, `scores-${i}.json`), s, () => ticks++);
    assert.equal(readFileSync(join(d, `scores-${i}.json`), 'utf8'), want, `shape ${i} on disk`);
    // One tick per entry of `states` and of `flows`, so a measure job heartbeats through a large file,
    // and one before the rename.
    if (i < 4) assert.equal(ticks, Object.keys(s.states).length + Object.keys(s.flows).length + 1, `shape ${i} ticks`);
    assert.equal(statSync(join(d, `scores-${i}.json`)).mode & 0o777, 0o600);
  }
});

test('t-041: scores.sqlite is built with synchronous OFF, so SQLite never waits on fsync; nothing opens it another way', () => {
  const db = openScoresSqliteBuild(join(tmp('sync'), 'build.sqlite'));
  try {
    assert.deepEqual({ ...db.prepare('PRAGMA synchronous').get() }, { synchronous: 0 });
  } finally {
    db.close();
  }
  const text = readFileSync(src('measure', 'index.ts'), 'utf8');
  assert.equal(text.match(/new DatabaseSync\(/g)?.length, 1, 'only openScoresSqliteBuild opens a DatabaseSync');
  assert.match(text, /const db = openScoresSqliteBuild\(tmp\);/);
});

test('writeScoresJson writes a private file that readScoresFile reads back', () => {
  const d = tmp('write');
  const s = measureGraph(graph, Buffer.from('x'), { now: new Date('2026-11-21T00:00:00Z') });
  writeScoresJson(join(d, 'scores.json'), s);
  assert.deepEqual(readScoresFileAtPath(d), s);
  assert.equal(s.measuredAt, '2026-11-21T00:00:00.000Z');
  mkdirSync(join(d, 'none'));
  assert.equal(readScoresFileAtPath(join(d, 'none')), null);
});
