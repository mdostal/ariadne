// ui-measure-action: `ariadne measure --background` registers a C9 measure job and returns {ok, jobId}
// at once; the detached worker (`measure --job=<id> -- <arg>`) runs it to done, failed or cancelled.
// No queue, never the crawl lock; one active job per target and two overall (SEC MOD-7); the job log
// is 0600 and capped at 1 MiB (SEC MIN-3); strict parser and UI id rule (SEC MOD-2).
// Spec: .pHive/epics/ui-complexity-scoring/specs/ui-measure-action.feature
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CrawlSetManifest } from '../src/crawl/crawl-set-types.ts';
import { acquireLock } from '../src/lock.ts';
import { JOB_LOG_MAX_BYTES, JobLog, LOG_TRUNCATED, MEASURE_ID_RE, measureErrorCode, withRegisterLock } from '../src/cli/measure-job.ts';
import { cancelJob, JOB_ID_RE, newJobId, registerJob, updateJob, type JobStatus } from '../src/jobs.ts';
import { loadJobIn } from '../src/read/queue.ts';
import { MeasureCancelledError, measureRun, measureSet, writeScoresSqlite } from '../src/measure/index.ts';
import { writeScoresJson } from '../src/measure/scores.ts';
import type { Graph, State } from '../src/model.ts';
import { writeGraphJson } from '../src/store.ts';
import { sampleGraph } from './helpers.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = join(REPO, 'src', 'cli.ts');

const made: string[] = [];
function tmp(prefix: string): string {
  const d = mkdtempSync(join(tmpdir(), `ariadne-mjob-${prefix}-`));
  made.push(d);
  return d;
}
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

const hex = (n: number): string => n.toString(16).padStart(16, '0');

/** A v2 graph of `n` states (sampleGraph's first state as the template). */
function graphOf(id: string, n: number, crawlSet: string | null = null): Graph {
  const g = sampleGraph();
  const tpl = g.states[0];
  g.snapshot = { ...g.snapshot, id, crawlSet };
  g.states = Array.from({ length: n }, (_, i): State => ({
    ...tpl, id: hex(i + 1), route: `/r${i % 7}`, url: `https://x.test/r${i % 7}`, parent: i === 0 ? null : hex(1), depth: i === 0 ? 0 : 1,
  }));
  g.edges = [];
  return g;
}

/** A fresh ARIADNE_HOME and runs root, with one run directory per `runs` entry ({ id: states }). */
function env(runs: Record<string, number> = {}): { home: string; root: string; vars: Record<string, string> } {
  const base = tmp('env');
  const home = join(base, 'home');
  const root = join(base, 'runs');
  mkdirSync(home, { recursive: true });
  for (const [id, n] of Object.entries(runs)) {
    mkdirSync(join(root, id), { recursive: true });
    writeGraphJson(graphOf(id, n), join(root, id, 'graph.json'));
  }
  mkdirSync(root, { recursive: true });
  return { home, root, vars: { ARIADNE_HOME: home, ARIADNE_RUNS: root } };
}

const SET_ID = 'fixture-signed-out-set-20261123T000000Z';

/** A crawl set of two members (desktop 3 states, mobile 4) under `root`. */
function writeSet(root: string): string[] {
  const members = [{ name: 'desktop', n: 3 }, { name: 'mobile', n: 4 }].map((m) => ({ ...m, id: `fixture-signed-out-${m.name}-20261123T000000Z` }));
  for (const m of members) {
    mkdirSync(join(root, m.id), { recursive: true });
    writeGraphJson(graphOf(m.id, m.n, SET_ID), join(root, m.id, 'graph.json'));
  }
  const manifest: CrawlSetManifest = {
    setVersion: 1, id: SET_ID, target: 'fixture', role: 'signed-out', mode: 'bounded', configPath: '', configHash: 'c'.repeat(64),
    createdAt: '2026-11-23T00:00:00.000Z',
    viewports: members.map((m) => ({ name: m.name, width: 1000, height: 800, class: m.name === 'mobile' ? 'mobile' as const : 'desktop' as const, source: 'preset' as const })),
    members: members.map((m) => ({ viewportName: m.name, snapshotId: m.id, runDir: '/nowhere', status: 'complete' as const })),
    status: 'complete', breakpoints: null,
  };
  mkdirSync(join(root, 'sets', SET_ID), { recursive: true });
  writeFileSync(join(root, 'sets', SET_ID, 'set.json'), JSON.stringify(manifest));
  return members.map((m) => m.id);
}

interface Cli { status: number | null; stdout: string; stderr: string }
function cli(args: string[], vars: Record<string, string>): Cli {
  const e: NodeJS.ProcessEnv = { ...process.env, ...vars };
  if (!('ARIADNE_CALLER' in vars)) delete e.ARIADNE_CALLER;
  const r = spawnSync(process.execPath, ['--import', 'tsx', CLI, ...args], { cwd: REPO, env: e, encoding: 'utf8', timeout: 60_000 });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

const jobFile = (home: string, id: string): string => join(home, 'jobs', `${id}.json`);
const readJob = (home: string, id: string): JobStatus => JSON.parse(readFileSync(jobFile(home, id), 'utf8')) as JobStatus;
const jobIds = (home: string): string[] =>
  existsSync(join(home, 'jobs')) ? readdirSync(join(home, 'jobs')).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)) : [];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Polls job `id` until `pred` holds (default: a terminal state). */
async function waitJob(home: string, id: string, pred: (j: JobStatus) => boolean = (j) => ['done', 'failed', 'cancelled'].includes(j.state), timeoutMs = 90_000): Promise<JobStatus> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    let j: JobStatus | null = null;
    try {
      j = readJob(home, id);
    } catch {
      // mid-rename or not there yet
    }
    if (j && pred(j)) return j;
    if (Date.now() > end) throw new Error(`job ${id} did not reach the expected state; last: ${JSON.stringify(j)}`);
    await sleep(100);
  }
}

/** `measure --json --background -- <arg>` and its envelope. */
function background(arg: string, vars: Record<string, string>): { r: Cli; env: { ok: boolean; jobId?: string; error?: { code: string; message: string } } } {
  const r = cli(['measure', '--json', '--background', '--', arg], vars);
  const lines = r.stdout.split('\n').filter(Boolean);
  assert.equal(lines.length, 1, `exactly one stdout line: ${r.stdout}\n${r.stderr}`);
  return { r, env: JSON.parse(lines[0]) };
}

function activeJob(id: string, over: Partial<JobStatus>): JobStatus {
  const now = new Date().toISOString();
  return {
    id, kind: 'measure', state: 'running', cycle: 0, queuedAt: now, startedAt: now, finishedAt: null, pid: process.pid,
    heartbeatAt: now, cancelRequested: false, member: null, lastRunDir: null, exitCode: null, error: null,
    progress: { phase: 'measure', done: 0, total: 1 }, checkpointSec: null, ...over,
  };
}

function writeJobFile(home: string, job: JobStatus): void {
  mkdirSync(join(home, 'jobs'), { recursive: true });
  writeFileSync(jobFile(home, job.id), JSON.stringify(job));
}

// ---------- AC2: background envelope, then done ----------

test('AC2: --background prints one {ok, jobId} envelope at once; the job goes queued/running -> done with done == total', async () => {
  const e = env({ 'run-a': 6 });
  const { r, env: out } = background(join(e.root, 'run-a'), e.vars);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(out.ok, true);
  assert.match(out.jobId!, JOB_ID_RE);
  assert.deepEqual(Object.keys(out).sort(), ['jobId', 'ok']);
  const first = readJob(e.home, out.jobId!);
  assert.equal(first.kind, 'measure');
  assert.ok(['queued', 'running', 'done'].includes(first.state), first.state);
  assert.equal(first.lastRunDir, join(e.root, 'run-a'));
  assert.equal(first.cycle, 0);
  const done = await waitJob(e.home, out.jobId!);
  assert.equal(done.state, 'done', JSON.stringify(done));
  assert.equal(done.exitCode, 0);
  assert.equal(done.error, null);
  assert.deepEqual(done.progress, { phase: 'measure', done: 6, total: 6 });
  assert.ok(done.startedAt && done.finishedAt && done.heartbeatAt);
  assert.ok(existsSync(join(e.root, 'run-a', 'scores.json')));
  assert.ok(existsSync(join(e.root, 'run-a', 'scores.sqlite')));
  // No queue entry: measure is not on the run queue.
  assert.equal(existsSync(join(e.home, 'queue')), false);
});

test('a crawl set in the background: total = members x states, scores-set.json written', async () => {
  const e = env();
  writeSet(e.root);
  const { r, env: out } = background(SET_ID, e.vars);
  assert.equal(r.status, 0, r.stderr);
  const done = await waitJob(e.home, out.jobId!);
  assert.equal(done.state, 'done', JSON.stringify(done));
  assert.deepEqual(done.progress, { phase: 'measure', done: 7, total: 7 });
  assert.equal(done.lastRunDir, join(e.root, 'sets', SET_ID));
  assert.ok(existsSync(join(e.root, 'sets', SET_ID, 'scores-set.json')));
});

test('measureRun/measureSet report the total once, then one tick per state', () => {
  const e = env({ 'run-p': 5 });
  const totals: number[] = [];
  let ticks = 0;
  measureRun(join(e.root, 'run-p'), { onTotal: (n) => totals.push(n), onState: () => ticks++ });
  assert.deepEqual(totals, [5]);
  assert.equal(ticks, 5);
  writeSet(e.root);
  const setTotals: number[] = [];
  let setTicks = 0;
  measureSet({ root: e.root, setId: SET_ID }, { onTotal: (n) => setTotals.push(n), onState: () => setTicks++ });
  assert.deepEqual(setTotals, [7]);
  assert.equal(setTicks, 7);
});

// ---------- AC3: lock independence ----------

test('AC3: a measure job completes done while another process holds the crawl lock, and leaves the lock alone', async () => {
  const e = env({ 'run-l': 4 });
  const lock = join(tmp('lock'), 'crawl.lock');
  const release = acquireLock(lock, 'test crawl');
  try {
    const { r, env: out } = background(join(e.root, 'run-l'), { ...e.vars, ARIADNE_LOCK: lock });
    assert.equal(r.status, 0, r.stderr);
    const done = await waitJob(e.home, out.jobId!);
    assert.equal(done.state, 'done', JSON.stringify(done));
    assert.equal(JSON.parse(readFileSync(lock, 'utf8')).pid, process.pid, 'the lock is untouched');
  } finally {
    release();
  }
  const text = readFileSync(join(REPO, 'src', 'cli', 'measure-job.ts'), 'utf8');
  assert.doesNotMatch(text, /acquireLock|lock\.ts/);
});

// ---------- AC4: cancel ----------

test('AC4: shouldStop between states or members throws MeasureCancelledError and writes nothing', () => {
  const e = env({ 'run-c': 5 });
  const run = join(e.root, 'run-c');
  writeFileSync(join(run, 'scores.json'), 'previous');
  let asked = 0;
  assert.throws(() => measureRun(run, { shouldStop: () => ++asked > 3 }), MeasureCancelledError);
  assert.equal(readFileSync(join(run, 'scores.json'), 'utf8'), 'previous');
  assert.equal(existsSync(join(run, 'scores.sqlite')), false);
  // A set: the first member measured completely, then stopped before the second; nothing written.
  const ids = writeSet(e.root);
  for (const id of ids) writeFileSync(join(e.root, id, 'scores.json'), `previous ${id}`);
  let calls = 0;
  assert.throws(() => measureSet({ root: e.root, setId: SET_ID }, { shouldStop: () => ++calls > 5 }), MeasureCancelledError);
  for (const id of ids) assert.equal(readFileSync(join(e.root, id, 'scores.json'), 'utf8'), `previous ${id}`);
  assert.equal(existsSync(join(e.root, 'sets', SET_ID, 'scores-set.json')), false);
  // Asked once more after the last state: a stop there still writes nothing.
  let n = 0;
  const states = 5;
  assert.throws(() => measureRun(run, { shouldStop: () => ++n > states + 1 }), MeasureCancelledError);
  assert.equal(readFileSync(join(run, 'scores.json'), 'utf8'), 'previous');
});

test('AC4: `ariadne jobs cancel <id>` mid-run ends the job cancelled; the previous scores.json stays', async () => {
  const e = env({ 'run-big': 12_000 });
  const run = join(e.root, 'run-big');
  writeFileSync(join(run, 'scores.json'), 'previous scores');
  const { env: out } = background(run, e.vars);
  const id = out.jobId!;
  // Cancelled once the worker is running: its structural pass over 12 000 states takes seconds, so the
  // sentinel lands mid-run and is seen at the next check (before a state).
  await waitJob(e.home, id, (j) => j.state !== 'queued');
  const c = cli(['jobs', 'cancel', '--json', '--', id], e.vars);
  assert.equal(c.status, 0, c.stderr);
  const end = await waitJob(e.home, id);
  assert.equal(end.state, 'cancelled', `the worker was still measuring when cancelled: ${JSON.stringify({ ...end, progress: end.progress })}`);
  assert.equal(end.error?.code, 'cancelled');
  assert.equal(end.cancelRequested, true);
  assert.ok((end.progress?.done ?? 0) < 12_000);
  assert.equal(readFileSync(join(run, 'scores.json'), 'utf8'), 'previous scores');
  assert.equal(existsSync(join(run, 'scores.sqlite')), false);
});

// ---------- AC5: error codes ----------

test('AC5: missing run, corrupt graph.json and an unexpected throw fail with not-found, invalid-config and internal', async () => {
  const e = env();
  mkdirSync(join(e.root, 'corrupt'), { recursive: true });
  writeFileSync(join(e.root, 'corrupt', 'graph.json'), '{ not json');
  mkdirSync(join(e.root, 'odd'), { recursive: true });
  const odd = sampleGraph() as unknown as Record<string, unknown>;
  odd.states = 5; // passes the version check, then measure itself throws a TypeError
  writeFileSync(join(e.root, 'odd', 'graph.json'), JSON.stringify(odd));
  const cases: [string, Record<string, string>, string][] = [
    ['no-such-run', { ARIADNE_CALLER: 'ui' }, 'not-found'],
    [join(e.root, 'missing-dir'), {}, 'not-found'],
    [join(e.root, 'corrupt'), {}, 'invalid-config'],
    ['corrupt', { ARIADNE_CALLER: 'ui' }, 'invalid-config'],
    [join(e.root, 'odd'), {}, 'internal'],
  ];
  for (const [arg, extra, code] of cases) {
    const { r, env: out } = background(arg, { ...e.vars, ...extra });
    assert.equal(r.status, 0, `${arg}: ${r.stderr}`);
    const end = await waitJob(e.home, out.jobId!);
    assert.equal(end.state, 'failed', arg);
    assert.equal(end.error?.code, code, `${arg}: ${end.error?.message}`);
    assert.equal(end.exitCode, 1);
  }
  assert.equal(measureErrorCode(new MeasureCancelledError()), 'cancelled');
  assert.equal(measureErrorCode(new TypeError('x')), 'internal');
});

// ---------- SEC MOD-7 ----------

test('[SEC MOD-7] a second --background for the same run is refused with running and registers nothing', () => {
  const e = env({ 'run-d': 2 });
  const run = join(e.root, 'run-d');
  const existing = activeJob(newJobId(), { state: 'queued', startedAt: null, pid: null, heartbeatAt: null, lastRunDir: run });
  writeJobFile(e.home, existing);
  const before = jobIds(e.home);
  // By path and, as the UI passes it, by id.
  for (const [arg, extra] of [[run, {}], ['run-d', { ARIADNE_CALLER: 'ui' }]] as const) {
    const { r, env: out } = background(arg, { ...e.vars, ...extra });
    assert.equal(r.status, 1);
    assert.equal(out.ok, false);
    assert.equal(out.error?.code, 'running');
    assert.equal(out.jobId, existing.id, 'the envelope names the active job');
  }
  assert.deepEqual(jobIds(e.home).sort(), before.sort());
});

test('[SEC MOD-7] two active measure jobs: a third is refused; ghosts never block', () => {
  const e = env({ 'run-x': 2, 'run-y': 2, 'run-z': 2 });
  const a = activeJob(newJobId(), { lastRunDir: join(e.root, 'run-x') });
  const b = activeJob(newJobId(), { lastRunDir: join(e.root, 'run-y') });
  writeJobFile(e.home, a);
  writeJobFile(e.home, b);
  const { env: refused } = background(join(e.root, 'run-z'), e.vars);
  assert.equal(refused.ok, false);
  assert.equal(refused.error?.code, 'running');
  assert.equal(jobIds(e.home).length, 2);
  // A crawl job does not count; a ghost (dead pid, old heartbeat) is marked crashed and does not block.
  const old = new Date(Date.now() - 10 * 60_000).toISOString();
  writeJobFile(e.home, { ...b, pid: 2 ** 22 + 4321, heartbeatAt: old, startedAt: old, queuedAt: old });
  writeJobFile(e.home, activeJob(newJobId(), { kind: 'crawl-set-chunk', lastRunDir: join(e.root, 'run-z') }));
  const { r, env: ok } = background(join(e.root, 'run-z'), e.vars);
  assert.equal(ok.ok, true, r.stdout + r.stderr);
  assert.equal(readJob(e.home, b.id).state, 'failed');
  assert.equal(readJob(e.home, b.id).error?.code, 'crashed');
});

// ---------- SEC MIN-3 ----------

test('[SEC MIN-3] the job log is created 0600 by the worker', async () => {
  const e = env({ 'run-g': 3 });
  const { env: out } = background(join(e.root, 'run-g'), e.vars);
  await waitJob(e.home, out.jobId!);
  const log = join(e.home, 'jobs', `${out.jobId}.log`);
  assert.ok(existsSync(log));
  assert.equal(statSync(log).mode & 0o777, 0o600);
  assert.ok(statSync(log).size <= JOB_LOG_MAX_BYTES);
  assert.match(readFileSync(log, 'utf8'), /done: 3 states measured/);
  assert.equal(statSync(join(e.home, 'jobs')).mode & 0o777, 0o700);
});

test('[SEC MIN-3] a job log stops at 1 MiB with the last line "log truncated"', () => {
  const dir = tmp('log');
  const path = join(dir, 'x.log');
  const log = new JobLog(path);
  const line = 'y'.repeat(999);
  for (let i = 0; i < 3000; i++) log.line(line);
  log.close();
  const st = statSync(path);
  assert.equal(st.mode & 0o777, 0o600);
  assert.ok(st.size <= JOB_LOG_MAX_BYTES, String(st.size));
  assert.ok(st.size > JOB_LOG_MAX_BYTES - 2000);
  const lines = readFileSync(path, 'utf8').split('\n').filter(Boolean);
  assert.equal(lines.at(-1), LOG_TRUNCATED);
  assert.equal(lines.filter((l) => l === LOG_TRUNCATED).length, 1);
});

// ---------- SEC MOD-2: parser and the UI id rule ----------

test('[SEC MOD-2] strict parser: --job=<id> and -- are accepted; bad combinations are usage errors', () => {
  const e = env({ 'run-s': 2 });
  const run = join(e.root, 'run-s');
  for (const args of [
    ['measure', '--background', '--show', '--', run],
    ['measure', '--background', `--job=${newJobId()}`, '--', run],
    ['measure', '--background', '--json'],
    ['measure', '--background', '--json', '--', run, run],
    ['measure', '--background', '--evil', '--', run],
  ]) {
    const r = cli(args, e.vars);
    assert.equal(r.status, 2, `${args.join(' ')}: ${r.stdout}${r.stderr}`);
  }
  // A worker for a job that does not exist, or a malformed id: exit 1, nothing registered.
  for (const id of [newJobId(), '../../etc/passwd', '--json']) {
    const r = cli(['measure', `--job=${id}`, '--', run], e.vars);
    assert.equal(r.status, 1, r.stderr);
  }
  assert.deepEqual(jobIds(e.home), []);
});

test('[SEC MOD-2] with ARIADNE_CALLER=ui only an id is taken: --json, .hidden, paths and traversal are not-found with no job', () => {
  const e = env({ 'run-u': 2 });
  for (const bad of ['--json', '.hidden', '../run-u', join(e.root, 'run-u'), 'a/b', 'run-u/..', 'x'.repeat(201)]) {
    const { r, env: out } = background(bad, { ...e.vars, ARIADNE_CALLER: 'ui' });
    assert.equal(r.status, 1, bad);
    assert.equal(out.error?.code, 'not-found', bad);
  }
  assert.deepEqual(jobIds(e.home), []);
  assert.ok(MEASURE_ID_RE.test('x'.repeat(200)));
  assert.ok(!MEASURE_ID_RE.test('x'.repeat(201)));
});

// ---------- optimize round ----------

/** Runs `fn` with ARIADNE_HOME (and the runs root) set, for the in-process src/jobs.ts helpers. */
function withHome<T>(vars: Record<string, string>, fn: () => T): T {
  const saved = { home: process.env.ARIADNE_HOME, runs: process.env.ARIADNE_RUNS };
  process.env.ARIADNE_HOME = vars.ARIADNE_HOME;
  process.env.ARIADNE_RUNS = vars.ARIADNE_RUNS;
  try {
    return fn();
  } finally {
    if (saved.home === undefined) delete process.env.ARIADNE_HOME;
    else process.env.ARIADNE_HOME = saved.home;
    if (saved.runs === undefined) delete process.env.ARIADNE_RUNS;
    else process.env.ARIADNE_RUNS = saved.runs;
  }
}

test('heartbeat from inside the work: onTick per source node of the structural pass, per state, per flow and through each write', () => {
  const n = 300;
  const e = env({ 'run-t': n });
  const run = join(e.root, 'run-t');
  let ticks = 0;
  let ticksBeforeFirstState = -1;
  let ticksAfterLastState = 0;
  let states = 0;
  const r = measureRun(run, {
    onState: () => {
      if (states++ === 0) ticksBeforeFirstState = ticks;
    },
    onTick: () => {
      ticks++;
      if (states === n) ticksAfterLastState++;
    },
  });
  const flows = Object.keys(r.scores.flows).length;
  assert.equal(flows, n - 1, 'one auto flow per state but the start');
  // betweenness and Botafogo: one tick per source node each, before any state.
  assert.ok(ticksBeforeFirstState >= 2 * n, String(ticksBeforeFirstState));
  // After the last state, every phase ticks per unit of work (t-041), never once for the whole phase:
  // - the tick after the last state;
  // - the flows pass: one per auto-flow state, one per flow timed, and one more;
  // - one before scores.json, then one per state and per flow while it is serialized and written, and
  //   one before its rename;
  // - one before scores.sqlite, then one after its schema, one per state and per flow while it is
  //   filled, one before its COMMIT, one after it is closed and one between deleting the old file
  //   and the rename.
  const flowsPass = 2 * flows + 1;
  const scoresJson = 1 + n + flows + 1;
  const scoresSqlite = 1 + 1 + n + flows + 3;
  assert.equal(ticksAfterLastState, 1 + flowsPass + scoresJson + scoresSqlite);
  // Each write on its own: the same counts, whatever the host's load.
  let jsonTicks = 0;
  writeScoresJson(join(e.root, 'scores-copy.json'), r.scores, () => jsonTicks++);
  assert.equal(jsonTicks, n + flows + 1);
  assert.equal(readFileSync(join(e.root, 'scores-copy.json'), 'utf8'), readFileSync(join(run, 'scores.json'), 'utf8'));
  let sqliteTicks = 0;
  writeScoresSqlite(r.scores, join(e.root, 'scores-copy.sqlite'), () => sqliteTicks++);
  assert.equal(sqliteTicks, 1 + n + flows + 3);
});

// The 5 s guarantee is held by the structure above (a tick per unit of work, deterministic) and the
// worker's 0.5 s write throttle. What is left between two ticks is one state, one flow, one BFS, or one
// native call: the graph.json parse, a scores.json write call of about 1 MiB, an open, a rename. The
// scores.sqlite build used to wait on fsync (schema, cache spills, COMMIT): 8 to 28 s on a loaded btrfs
// host with no tick possible, which is what failed this test at load 40-50 (t-041). It now builds with
// synchronous OFF. Under 4 jobs at once beside 8-16 busy loops and 2-4 fsync loops, the largest gap
// measured after the fix was 1.1 s, so the 5 s bound keeps 4x headroom and still catches t-041.
const HEARTBEAT_WALL_BOUND_MS = 5_000;

test('heartbeat: a 12 000-state job never leaves heartbeatAt older than 5 s while it runs', async (t) => {
  const e = env({ 'run-hb': 12_000 });
  const { env: out } = background(join(e.root, 'run-hb'), e.vars);
  const id = out.jobId!;
  const beats = new Set<string>();
  let end: JobStatus | null = null;
  const deadline = Date.now() + 300_000;
  while (Date.now() < deadline) {
    try {
      const j = readJob(e.home, id);
      if (j.heartbeatAt) beats.add(j.heartbeatAt);
      if (['done', 'failed', 'cancelled'].includes(j.state)) {
        end = j;
        break;
      }
    } catch {
      // mid-rename
    }
    await sleep(50);
  }
  assert.equal(end?.state, 'done', JSON.stringify(end));
  const times = [end!.startedAt!, ...beats, end!.finishedAt!].map((x) => Date.parse(x)).sort((a, b) => a - b);
  const gaps = times.slice(1).map((x, i) => x - times[i]);
  const largest = Math.max(...gaps);
  const span = times[times.length - 1] - times[0];
  t.diagnostic(`largest heartbeat gap ${largest} ms over ${times.length} beats in ${span} ms`);
  assert.ok(largest < HEARTBEAT_WALL_BOUND_MS, `largest heartbeat gap ${largest} ms over ${times.length} beats`);
});

test('a worker that cannot open its log (a planted symlink) fails the job internal; nothing outside is written', () => {
  const e = env({ 'run-sl': 2 });
  const run = join(e.root, 'run-sl');
  const job = withHome(e.vars, () => registerJob('measure', { lastRunDir: run }));
  const victim = join(tmp('victim'), 'victim.txt');
  writeFileSync(victim, 'untouched');
  symlinkSync(victim, join(e.home, 'jobs', `${job.id}.log`));
  const r = cli(['measure', `--job=${job.id}`, '--', run], e.vars);
  assert.equal(r.status, 1, r.stderr);
  const end = readJob(e.home, job.id);
  assert.equal(end.state, 'failed');
  assert.equal(end.error?.code, 'internal');
  assert.match(end.error!.message, /job log/);
  assert.equal(readFileSync(victim, 'utf8'), 'untouched');
  assert.equal(existsSync(join(run, 'scores.json')), false);
});

test('cancel of a running job writes only the sentinel: neither order puts a stale status back', () => {
  const e = env();
  withHome(e.vars, () => {
    // Order 1: the owner writes its final status, then a cancel made from an older read arrives.
    const a = registerJob('measure', { lastRunDir: '/x' });
    const running = updateJob(a.id, { state: 'running', pid: process.pid, startedAt: new Date().toISOString() });
    updateJob(a.id, { state: 'done', finishedAt: new Date().toISOString(), exitCode: 0 });
    const shown = cancelJob(running);
    assert.equal(shown.cancelRequested, true);
    assert.equal(readJob(e.home, a.id).state, 'done', 'the final status stays');
    assert.ok(existsSync(join(e.home, 'jobs', `${a.id}.cancel`)));
    // Order 2: the cancel arrives first, then the owner writes progress: cancelRequested sticks.
    const b = registerJob('measure', { lastRunDir: '/y' });
    const runningB = updateJob(b.id, { state: 'running', pid: process.pid, startedAt: new Date().toISOString() });
    cancelJob(runningB);
    assert.equal(readJob(e.home, b.id).cancelRequested, false, 'the status file is not rewritten by cancel');
    assert.equal(loadJobIn(e.home, b.id)?.cancelRequested, true, 'readers see the sentinel');
    updateJob(b.id, { progress: { phase: 'measure', done: 1, total: 2 } });
    assert.equal(readJob(e.home, b.id).cancelRequested, true);
    // A queued job: status first, then the sentinel; a worker starting later leaves it cancelled.
    const c = registerJob('measure', { lastRunDir: '/z' });
    assert.equal(cancelJob(c).state, 'cancelled');
    assert.equal(readJob(e.home, c.id).state, 'cancelled');
  });
  const c = jobIds(e.home).map((id) => readJob(e.home, id)).find((j) => j.lastRunDir === '/z')!;
  const r = cli(['measure', `--job=${c.id}`, '--', '/z'], e.vars);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(readJob(e.home, c.id).state, 'cancelled');
});

test('register lock: a stale lock (dead pid) is taken over; a live one makes --background give up with running', () => {
  const e = env({ 'run-k': 2 });
  const lock = join(e.home, 'jobs', 'measure-register.lock');
  mkdirSync(join(e.home, 'jobs'), { recursive: true });
  writeFileSync(lock, `${2 ** 22 + 999}\n`);
  const { r, env: ok } = background(join(e.root, 'run-k'), e.vars);
  assert.equal(ok.ok, true, r.stderr);
  assert.equal(existsSync(lock), false, 'released');
  // A live holder (this process) with a fresh lock: the waiter gives up after its wait.
  writeFileSync(lock, `${process.pid}\n`);
  const { env: refused } = background(join(e.root, 'run-k'), e.vars);
  assert.equal(refused.ok, false);
  assert.equal(refused.error?.code, 'running');
  assert.equal(readFileSync(lock, 'utf8'), `${process.pid}\n`, 'the live lock is left alone');
  // A live pid on a lock older than 60 s (a reused pid) is stale too.
  const old = new Date(Date.now() - 120_000);
  utimesSync(lock, old, old);
  withHome(e.vars, () => withRegisterLock(() => 1));
  assert.equal(existsSync(lock), false);
});

test('register lock: a holder never removes a lock that is no longer the file it created', () => {
  const e = env();
  const lock = join(e.home, 'jobs', 'measure-register.lock');
  withHome(e.vars, () => withRegisterLock(() => {
    // Someone took the lock over meanwhile (as takeOverStale would) and holds a fresh one.
    rmSync(lock);
    writeFileSync(lock, '424242\n');
  }));
  assert.equal(readFileSync(lock, 'utf8'), '424242\n');
});

test('register lock: a lock with the same inode but another holder in it is not removed (ext4 reuses a freed inode at once)', () => {
  const e = env();
  const lock = join(e.home, 'jobs', 'measure-register.lock');
  withHome(e.vars, () => withRegisterLock(() => {
    // The file the holder made, rewritten in place by another holder: same inode, other content. This is what
    // a takeover looks like on a file system that hands the freed inode number to the next file.
    const ino = statSync(lock).ino;
    writeFileSync(lock, '424242\n');
    assert.equal(statSync(lock).ino, ino);
  }));
  assert.equal(readFileSync(lock, 'utf8'), '424242\n');
});

test('[SEC MOD-7] targets compare by real path: a symlinked alias of an active run is refused', () => {
  const e = env({ 'run-r': 2 });
  const real = join(e.root, 'run-r');
  const alias = join(tmp('alias'), 'alias');
  symlinkSync(real, alias);
  writeJobFile(e.home, activeJob(newJobId(), { lastRunDir: real }));
  const { env: out } = background(alias, e.vars);
  assert.equal(out.ok, false);
  assert.equal(out.error?.code, 'running');
  // And with ARIADNE_CALLER=ui, a lookalike id is no id at all.
  for (const bad of ['run‐r', 'run-г', 'ｒun-r']) {
    const { env: x } = background(bad, { ...e.vars, ARIADNE_CALLER: 'ui' });
    assert.equal(x.error?.code, 'not-found', bad);
  }
});

test('plain measure: a corrupt graph.json is invalid-config with exit 1, for a run and for a set member (nothing written)', () => {
  const e = env();
  mkdirSync(join(e.root, 'bad'), { recursive: true });
  writeFileSync(join(e.root, 'bad', 'graph.json'), '{ nope');
  const r = cli(['measure', join(e.root, 'bad'), '--json'], e.vars);
  assert.equal(r.status, 1);
  assert.equal(JSON.parse(r.stdout).error.code, 'invalid-config');
  const ids = writeSet(e.root);
  writeFileSync(join(e.root, ids[1], 'graph.json'), '{ nope');
  const s = cli(['measure', SET_ID, '--json'], e.vars);
  assert.equal(s.status, 1);
  assert.equal(JSON.parse(s.stdout).error.code, 'invalid-config');
  assert.equal(existsSync(join(e.root, ids[0], 'scores.json')), false, 'the first member was not written');
  assert.equal(existsSync(join(e.root, 'sets', SET_ID, 'scores-set.json')), false);
});

// ---------- integration with the flows pass (path-selection-leaves) ----------

/** A run of `n` states chained by click edges, so measure resolves n - 1 auto flows. */
function chainRun(root: string, id: string, n: number): string {
  const g = graphOf(id, n);
  const tpl = sampleGraph().edges[0];
  g.edges = g.states.slice(1).map((st, i) => ({ ...tpl, from: g.states[i].id, to: st.id }));
  mkdirSync(join(root, id), { recursive: true });
  writeGraphJson(g, join(root, id, 'graph.json'));
  return join(root, id);
}

test('the flows pass ticks the heartbeat per flow and honours a cancel (MeasureCancelledError, never flowsError)', () => {
  const e = env();
  const n = 40;
  const run = chainRun(e.root, 'run-flows', n);
  let states = 0;
  let after = 0;
  const r = measureRun(run, { measureConfigPath: null, onState: () => states++, onTick: () => { if (states === n) after++; } });
  assert.ok(Object.keys(r.scores.flows).length >= n - 1, `auto flows: ${Object.keys(r.scores.flows).length}`);
  assert.equal(r.scores.flowsError, undefined);
  // After the last state: one tick per flow resolved and per flow timed, then the write ticks (2 + one per state).
  assert.ok(after >= 2 * (n - 1) + 2 + n, String(after));
  // A cancel that arrives once every state is measured is seen in the flows pass and is not a flows failure.
  rmSync(join(run, 'scores.json'));
  rmSync(join(run, 'scores.sqlite'));
  let s2 = 0;
  let flowTicks = 0;
  assert.throws(() => measureRun(run, {
    measureConfigPath: null,
    onState: () => s2++,
    onTick: () => { if (s2 === n) flowTicks++; },
    shouldStop: () => s2 === n && flowTicks > 3,
  }), MeasureCancelledError);
  assert.equal(existsSync(join(run, 'scores.json')), false);
});
