// crawl-run-queue: the run queue and its one worker (C9) on the local fixture app.
// Every test uses its own temp ARIADNE_HOME, a temp ARIADNE_LOCK (never the machine lock) and temp
// runs roots, all under TMPDIR (the host root, through scripts/env.sh).
// Spec: .pHive/epics/ui-complexity-scoring/specs/crawl-run-queue.feature
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, readSync, closeSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildConfig, configHash, ConfigError } from '../src/config.ts';
import { Crawler, crawl, type CrawlOptions, type CrawlResult } from '../src/crawler.ts';
import type { CrawlSetDeps, CrawlSetManifest } from '../src/crawl/crawl-set.ts';
import { assertResumableCheckpoint, type CheckpointV2 } from '../src/crawl/frontier.ts';
import {
  checkpointStateCount, DISK_FLOOR, heldUpByLoad, listQueue, sessionPausedSec, MAX_STALLS, memberRefusal, nextMember, pickNext, probeAppVersion, readQueueJob, removeJob, runWorker,
  validateQueueJob, type QueueJob, type WorkerOptions,
} from '../src/crawl/queue.ts';
import { queueAdd } from '../src/cli/queue.ts';
import { cancelJob, JOB_LOG_MAX_BYTES, JobLog, newJobStatus, writeJobStatus, type JobStatus } from '../src/jobs.ts';
import { acquireLock, acquireLockHandle, type LockHandle } from '../src/lock.ts';
import { loadJobIn } from '../src/read/queue.ts';
import { startFixture, type Fixture, type Hit } from './fixtures/server.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const quiet = (): void => {};
let fx: Fixture;
let LOCK = '';
const savedEnv = { ARIADNE_LOCK: process.env.ARIADNE_LOCK, ARIADNE_RUNS: process.env.ARIADNE_RUNS, ARIADNE_HOME: process.env.ARIADNE_HOME };
const made: string[] = [];

before(async () => {
  fx = await startFixture();
  LOCK = join(tmp('lock'), 'crawl.lock');
  process.env.ARIADNE_LOCK = LOCK; // never the machine lock
  delete process.env.ARIADNE_RUNS; // the runs root is each test's own outDir
});
after(async () => {
  await fx.close();
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

function tmp(name: string): string {
  const d = mkdtempSync(join(tmpdir(), `ariadne-queue-${name}-`));
  made.push(d);
  return d;
}
const mode = (p: string): number => statSync(p).mode & 0o777;
const sha = (p: string): string => createHash('sha256').update(readFileSync(p)).digest('hex');

/** A fresh ARIADNE_HOME for this test (the worker and queueAdd read it from the environment). */
function newHome(): string {
  const h = tmp('home');
  process.env.ARIADNE_HOME = h;
  return h;
}

function cfgInput(outDir: string, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    target: 'fixture', startUrl: fx.url, outDir,
    politeness: { actionDelayMs: 250, settleTimeoutMs: 1500, navigationTimeoutMs: 10000, maxLoadAvg: 0, loadWaitSec: 1 },
    // The 10 GiB default disk floor depends on the host's free space (dragon's /pantheon dips below it), so
    // tests use a 1 MiB floor unless they set their own; the floor tests pass theirs explicitly.
    queue: { minFreeBytes: 1024 * 1024 },
    ...over,
  };
}
/** Writes a crawl config file (its own directory) and returns its absolute path. */
function cfgFile(outDir: string, over: Record<string, unknown> = {}): string {
  const f = join(tmp('cfg'), 'fixture.json');
  writeFileSync(f, JSON.stringify(cfgInput(outDir, over)));
  return f;
}

async function add(argv: string[]): Promise<string> {
  const r = await queueAdd(argv);
  assert.equal(r.exit, 0, JSON.stringify(r.env));
  assert.equal(r.env.ok, true);
  return r.env.jobId!;
}

const status = (home: string, id: string): JobStatus => loadJobIn(home, id)!;
const queueFile = (home: string, id: string): string => join(home, 'queue', `${id}.json`);
const readSet = (out: string, id: string): CrawlSetManifest => JSON.parse(readFileSync(join(out, 'sets', id, 'set.json'), 'utf8')) as CrawlSetManifest;
const cpOf = (runDir: string): CheckpointV2 => JSON.parse(readFileSync(join(runDir, 'checkpoint.json'), 'utf8')) as CheckpointV2;
const round3 = (n: number): number => Math.round(n * 1000) / 1000;

interface Rec {
  opts: CrawlOptions[];
  results: CrawlResult[];
  hits: Hit[];
  acquire: number;
  lockAfter: boolean[];
  probes: string[];
  stopAt: number[];
  /** Per crawl: the stats.checkpointSec the member resumed from (its checkpoint.json), 0 for a new snapshot. */
  cpBefore: number[];
}
const newRec = (): Rec => ({ opts: [], results: [], hits: [], acquire: 0, lockAfter: [], probes: [], stopAt: [], cpBefore: [] });

/** runCrawlSet's `crawl`: the real crawler, recording options, results, fixture hits and requestStop() calls. */
function crawlDeps(rec: Rec, wrap?: (o: CrawlOptions) => CrawlOptions | Promise<CrawlOptions>): Partial<CrawlSetDeps> {
  return {
    crawl: async (o, onCrawler) => {
      const opts = wrap ? await wrap(o) : o;
      rec.opts.push(opts);
      rec.cpBefore.push(opts.resumeDir ? cpOf(opts.resumeDir).graph.snapshot.stats.checkpointSec : 0);
      const c = new Crawler(opts);
      onCrawler?.({ requestStop: () => { rec.stopAt.push(Date.now()); c.requestStop(); } });
      fx.hits.length = 0;
      try {
        const r = await c.run();
        rec.results.push(r);
        return r;
      } finally {
        rec.hits.push(...fx.hits);
        fx.hits.length = 0;
      }
    },
  };
}

/** Worker options: the real crawl, a counting acquire, a stub app-version probe (unless given). */
function workerOpts(rec: Rec, over: WorkerOptions = {}): WorkerOptions {
  return {
    deps: crawlDeps(rec),
    acquire: (path?: string, info?: string): LockHandle => {
      rec.acquire++;
      const h = acquireLockHandle(path, info);
      return { path: h.path, release: () => { h.release(); rec.lockAfter.push(existsSync(LOCK)); } };
    },
    detectAppVersion: async (_cfg, vp) => {
      rec.probes.push(vp.name);
      return 'fixture-1';
    },
    log: quiet,
    ...over,
  };
}

const RISKY = ['/deleted', '/signup-done', '/checkout', '/v2/api/publish', '/api/mutate', '/v2/api/mutate'];
function assertSafe(rec: Rec): void {
  assert.ok(rec.hits.length > 0, 'the fixture saw requests');
  assert.deepEqual(rec.hits.filter((h) => h.method !== 'GET'), [], 'only GET requests reached the fixture');
  for (const p of RISKY) assert.ok(!rec.hits.some((h) => h.path === p), `${p} was requested`);
  for (const r of rec.results) {
    assert.deepEqual(r.graph.edges.filter((e) => e.activated && e.risk !== null && e.risk !== 'outbound'), [], 'no risky edge was activated');
    assert.ok(r.graph.edges.filter((e) => e.risk === 'destructive').every((e) => !e.activated && e.to === null), 'destructive controls are mapped, never pressed');
  }
}

interface CliRun { code: number | null; out: string; err: string }
function runCli(args: string[], env: Record<string, string> = {}): Promise<CliRun> {
  const e: NodeJS.ProcessEnv = { ...process.env, ARIADNE_HOME: process.env.ARIADNE_HOME, ARIADNE_LOCK: LOCK, ...env };
  delete e.NODE_TEST_CONTEXT;
  delete e.ARIADNE_RUNS;
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/cli.ts', ...args], { cwd: REPO, env: e });
  let out = '';
  let err = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { err += d; });
  return new Promise((r) => child.on('close', (code) => r({ code, out, err })));
}

/** Every file and directory under `root`, relative. */
function walk(root: string, rel = ''): string[] {
  const out: string[] = [];
  for (const n of readdirSync(join(root, rel))) {
    const r = rel ? `${rel}/${n}` : n;
    out.push(r);
    if (statSync(join(root, r)).isDirectory()) out.push(...walk(root, r));
  }
  return out;
}

// ---------- AC1: enqueue ----------

test('AC1: `queue add --config <file> --viewports desktop,tablet,mobile --mode full --session-limit 5 --repeat until-empty --json` writes a QueueJob, a queued status and a pending set', async () => {
  const home = newHome();
  const out = tmp('runs-ac1');
  const cfg = cfgFile(out);
  const old = process.umask(0o022);
  let r: CliRun;
  try {
    r = await runCli(['queue', 'add', '--config', cfg, '--viewports', 'desktop,tablet,mobile', '--mode', 'full', '--session-limit', '5', '--repeat', 'until-empty', '--json']);
  } finally {
    process.umask(old);
  }
  assert.equal(r.code, 0, r.err);
  const env = JSON.parse(r.out.trim()) as { ok: boolean; jobId: string };
  assert.deepEqual(Object.keys(env).sort(), ['jobId', 'ok']);
  assert.equal(env.ok, true);
  const id = env.jobId;
  assert.match(id, /^\d{8}T\d{6}Z-[a-z0-9]{4}$/);

  const job = JSON.parse(readFileSync(queueFile(home, id), 'utf8')) as QueueJob;
  assert.deepEqual(Object.keys(job), ['jobVersion', 'id', 'kind', 'target', 'setId', 'createdAt', 'createdBy', 'args', 'repeat']);
  assert.equal(job.jobVersion, 1);
  assert.equal(job.id, id);
  assert.equal(job.kind, 'crawl-set-chunk');
  assert.equal(job.target, 'fixture');
  assert.equal(job.createdBy, 'cli');
  assert.deepEqual(job.repeat, { until: 'frontier-empty', maxChunks: null });
  // The validated crawl argv, canonical: one --name=value token per option, --config absolute.
  assert.deepEqual(job.args, [`--config=${cfg}`, '--viewports=desktop,tablet,mobile', '--session-limit=5', '--mode=full']);
  assert.doesNotThrow(() => validateQueueJob(job, id));

  // A newly initialised pending crawl set, recorded with the config path.
  const set = readSet(out, job.setId!);
  assert.equal(set.status, 'pending');
  assert.equal(set.mode, 'full');
  assert.equal(set.configPath, cfg);
  assert.deepEqual(set.members.map((m) => [m.viewportName, m.status, m.snapshotId]), [['desktop', 'pending', null], ['tablet', 'pending', null], ['mobile', 'pending', null]]);

  const s = status(home, id);
  assert.equal(s.state, 'queued');
  assert.equal(s.cycle, 0);
  assert.equal(s.kind, 'crawl-set-chunk');
  // SEC MOD-5: every queue and jobs file 0600, their directories 0700.
  assert.equal(mode(queueFile(home, id)), 0o600);
  assert.equal(mode(join(home, 'jobs', `${id}.json`)), 0o600);
  assert.equal(mode(join(home, 'queue')), 0o700);
  assert.equal(mode(join(home, 'jobs')), 0o700);
  assert.equal(mode(join(out, 'sets', job.setId!, 'set.json')), 0o600);
  assert.equal(fx.hits.length, 0, 'enqueueing sends no request');
});

test('queue add refuses usage errors with exit 2 and invalid-config, writing nothing', async () => {
  const home = newHome();
  const out = tmp('runs-refuse');
  const cfg = cfgFile(out);
  const cases: string[][] = [
    ['--config', cfg, '--source=ui', '--mode', 'full', '--session-limit', '5'], // SEC MOD-7
    ['--config', cfg, '--bogus', '1'],
    ['--config', cfg, '--mode', 'full'],
    ['--config', cfg, '--resume-set', 'fixture-signed-out-set-20261120T000000Z'],
    ['--config', cfg, '--member', 'desktop'],
    ['--config', cfg, '--viewports', 'auto', '--mode', 'full', '--session-limit', '5'],
    ['--config', cfg, '--repeat', 'forever'],
    ['--config', cfg, '--max-chunks', '0'],
    ['--config', cfg, '--set', 'not-a-set'],
  ];
  for (const argv of cases) {
    const r = await queueAdd(argv);
    assert.equal(r.exit, 2, `${argv.join(' ')}: ${JSON.stringify(r.env)}`);
    assert.equal(r.env.ok, false);
    assert.equal(r.env.error?.code, 'invalid-config', argv.join(' '));
  }
  assert.deepEqual(existsSync(join(home, 'queue')) ? readdirSync(join(home, 'queue')) : [], []);
  assert.deepEqual(existsSync(join(home, 'jobs')) ? readdirSync(join(home, 'jobs')) : [], []);
  assert.deepEqual(existsSync(join(out, 'sets')) ? readdirSync(join(out, 'sets')) : [], [], 'no crawl set was left behind');
  // A UI caller names sets by id only (ui-crawl-progress, planner decision): --config from it is
  // refused even with --max-chunks; --from-set with --max-chunks is accepted, and recorded as created by the UI.
  const fromUi = await queueAdd(['--config', cfg, '--source=ui', '--max-chunks', '3', '--mode', 'full', '--session-limit', '5']);
  assert.equal(fromUi.exit, 2);
  assert.equal(fromUi.env.error?.code, 'invalid-config');
  process.env.ARIADNE_RUNS = out;
  let id: string;
  try {
    const base = await add(['--config', cfg, '--viewports', 'desktop', '--mode', 'full', '--session-limit', '5']);
    id = await add([`--from-set=${readQueueJob(base).setId}`, '--source=ui', '--max-chunks', '3', '--mode', 'full', '--session-limit', '5']);
  } finally {
    delete process.env.ARIADNE_RUNS;
  }
  assert.equal(readQueueJob(id).createdBy, 'ui');
  assert.deepEqual(readQueueJob(id).repeat, { until: 'frontier-empty', maxChunks: 3 });
  // The CLI exits 2 for the same refusal.
  const r = await runCli(['queue', 'add', '--config', cfg, '--source=ui', '--mode', 'full', '--session-limit', '5', '--json']);
  assert.equal(r.code, 2, r.err);
  assert.equal(JSON.parse(r.out.trim()).error.code, 'invalid-config');
});

// ---------- AC2, AC3, AC9, AC10 and the carryovers: three cycles of one job ----------

test('AC2/AC3: three cycles rotate desktop, tablet, mobile under one job id; the QueueJob never changes; caps go with every chunk', async () => {
  const home = newHome();
  const out = tmp('runs-rot');
  const cfg = cfgFile(out);
  const id = await add(['--config', cfg, '--viewports', 'desktop,tablet,mobile', '--mode', 'full', '--session-limit', '5', '--chunk-states', '2', '--total-states', '500', '--repeat', 'until-empty']);
  const hash0 = sha(queueFile(home, id));
  const setId = readQueueJob(id).setId!;
  const rec = newRec();
  // The real app-version probe (read-only page, every safety layer) on this test's cycles.
  const opts = workerOpts(rec, { detectAppVersion: undefined, maxCycles: 1 });
  const seen: JobStatus[] = [status(home, id)];
  for (let i = 0; i < 3; i++) {
    const r = await runWorker(opts);
    assert.deepEqual(r.cycles.map((c) => [c.id, c.cycle]), [[id, i]]);
    seen.push(status(home, id));
    assert.equal(sha(queueFile(home, id)), hash0, `cycle ${i}: the QueueJob bytes are unchanged`);
    assert.ok(!existsSync(LOCK), `cycle ${i}: the crawl lock is released`);
  }
  // Rotation: one member per cycle, in viewport order, under the same job id.
  assert.deepEqual(seen.slice(1).map((s) => s.member), ['desktop', 'tablet', 'mobile']);
  assert.deepEqual(rec.opts.map((o) => o.resolvedViewport!.name), ['desktop', 'tablet', 'mobile']);
  // Re-queue is a new status cycle: +1 each time, queuedAt moves forward, state queued.
  assert.deepEqual(seen.map((s) => s.cycle), [0, 1, 2, 3]);
  for (let i = 1; i < seen.length; i++) {
    assert.ok(seen[i].queuedAt > seen[i - 1].queuedAt, `queuedAt moved forward (${seen[i - 1].queuedAt} -> ${seen[i].queuedAt})`);
    assert.equal(seen[i].state, 'queued');
    assert.equal(seen[i].id, id);
    assert.equal(seen[i].pid, null);
  }
  // Single lock owner: one acquisition per cycle, the lock released after each.
  assert.equal(rec.acquire, 3);
  assert.deepEqual(rec.lockAfter, [false, false, false]);
  // crawl-mode-full carryover: the stored caps reach every chunk.
  for (const o of rec.opts) {
    assert.deepEqual([o.mode, o.sessionLimitSec, o.chunkMaxNewStates, o.totals], ['full', 5, 2, { states: 500, timeSec: null }]);
    assert.equal(o.crawlSet, setId);
  }
  // Each member's checkpoint: one completed chunk; checkpointVersion is the first key (ui-crawl-sets-list sniffs it).
  const set = readSet(out, setId);
  for (const [i, m] of set.members.entries()) {
    assert.ok(m.runDir, `${m.viewportName} ran`);
    const cp = cpOf(m.runDir!);
    assert.equal(cp.chunk.completed, 1, `${m.viewportName}: chunk.completed`);
    assert.equal(cp.mode, 'full');
    const fd = openSync(join(m.runDir!, 'checkpoint.json'), 'r');
    const head = Buffer.alloc(32);
    readSync(fd, head, 0, 32, 0);
    closeSync(fd);
    assert.ok(head.toString('utf8').startsWith('{"checkpointVersion":'), `${m.viewportName}: checkpointVersion first (${head})`);
    // AC9: checkpointSec is this cycle's delta of the member's stats.checkpointSec (its first chunk: from 0).
    const g = JSON.parse(readFileSync(join(m.runDir!, 'graph.json'), 'utf8')) as CrawlResult['graph'];
    assert.equal(seen[i + 1].checkpointSec, round3(g.snapshot.stats.checkpointSec), `${m.viewportName}: checkpointSec`);
    assert.equal(seen[i + 1].lastRunDir, m.runDir);
  }
  // t-031: the app version each member's chunk saw, read by the real probe.
  assert.deepEqual(seen[3].appVersion, { members: { desktop: 'fixture-1', tablet: 'fixture-1', mobile: 'fixture-1' }, change: null });
  // AC10: every D3/D4 guard held (only GETs, nothing risky pressed or requested, probes included).
  assertSafe(rec);
  // Host rule: the queue writes only queue/ and jobs/ under ARIADNE_HOME, every file 0600 and every directory 0700.
  const files = walk(home);
  assert.deepEqual(files.filter((f) => !f.startsWith('queue') && !f.startsWith('jobs')), []);
  for (const f of files) assert.equal(mode(join(home, f)), statSync(join(home, f)).isDirectory() ? 0o700 : 0o600, f);
  assert.ok(files.includes(`jobs/${id}.log`), 'the job log exists');
  assert.match(readFileSync(join(home, 'jobs', `${id}.log`), 'utf8'), /cycle 2 member mobile: app version fixture-1/);
});

test('nextMember rotates in viewport order, wraps and skips finished members; pickNext is FIFO by queuedAt, then id', () => {
  const vps = ['desktop', 'tablet', 'mobile'].map((name) => ({ name, width: 1, height: 1, class: 'custom' as const, source: 'custom' as const }));
  const mk = (st: string[]) => ({ viewports: vps, members: vps.map((v, i) => ({ viewportName: v.name, snapshotId: null, runDir: null, status: st[i] as CrawlSetManifest['members'][number]['status'] })) });
  const fresh = mk(['pending', 'pending', 'pending']);
  assert.equal(nextMember(fresh, null), 'desktop');
  assert.equal(nextMember(fresh, 'desktop'), 'tablet');
  assert.equal(nextMember(fresh, 'mobile'), 'desktop', 'wraps');
  const tabletDone = mk(['interrupted', 'complete', 'interrupted']);
  assert.equal(nextMember(tabletDone, 'desktop'), 'mobile', 'skips a complete member');
  assert.equal(nextMember(tabletDone, 'mobile'), 'desktop');
  assert.equal(nextMember(mk(['complete', 'budget-exhausted', 'interrupted']), 'mobile'), 'mobile', 'only one left');
  assert.equal(nextMember(mk(['complete', 'complete', 'budget-exhausted']), 'desktop'), null, 'all finished');
  assert.equal(nextMember(fresh, 'gone'), 'desktop', 'an unknown last member starts over');

  const j = (id: string, queuedAt: string, over: Partial<JobStatus> = {}): JobStatus => ({ ...newJobStatus(id, 'crawl-set-chunk'), queuedAt, ...over });
  const a = j('20261120T000000Z-bbbb', '2026-11-20T00:00:01.000Z');
  const b = j('20261120T000000Z-aaaa', '2026-11-20T00:00:01.000Z');
  const c = j('20261120T000000Z-0000', '2026-11-20T00:00:00.000Z', { state: 'running' });
  const m = j('20261120T000000Z-1111', '2026-11-20T00:00:00.000Z', { kind: 'measure' });
  assert.equal(pickNext([a, b, c, m])?.id, b.id, 'oldest queuedAt, ties by id; running and unhandled kinds are skipped');
  assert.equal(pickNext([c, m]), null);
});

// ---------- AC4: round-robin ----------

test('AC4: two queued jobs alternate A, B, A, B under --watch until each is done (maxChunks 2)', async () => {
  const home = newHome();
  const cfg = cfgFile(tmp('runs-rr'));
  const common = ['--config', cfg, '--viewports', 'desktop', '--mode', 'full', '--session-limit', '60', '--chunk-states', '1', '--max-chunks', '2'];
  const a = await add(common);
  await new Promise((r) => setTimeout(r, 5));
  const b = await add(common);
  assert.ok(status(home, a).queuedAt < status(home, b).queuedAt);
  const rec = newRec();
  const ac = new AbortController();
  const watcher = setInterval(() => {
    if ([a, b].every((id) => status(home, id).state === 'done')) ac.abort();
  }, 50);
  let r;
  try {
    r = await runWorker(workerOpts(rec, { watch: true, pollMs: 50, signal: ac.signal }));
  } finally {
    clearInterval(watcher);
  }
  assert.deepEqual(r.cycles.map((c) => c.id), [a, b, a, b], 'round-robin by queuedAt');
  assert.deepEqual(r.cycles.map((c) => c.state), ['queued', 'queued', 'done', 'done']);
  for (const id of [a, b]) {
    const s = status(home, id);
    assert.equal(s.state, 'done');
    assert.equal(s.cycle, 1, 'maxChunks bounds status cycles: not re-queued after the second');
    assert.equal(s.exitCode, 0);
  }
  assert.equal(rec.acquire, 4);
  // AC9 on a member's second chunk: checkpointSec is that cycle's delta of the member's
  // stats.checkpointSec, from the value the session resumed with (its checkpoint) to the value it ended with.
  for (const id of [a, b]) {
    const runs = rec.results.map((res, i) => ({ res, before: rec.cpBefore[i] })).filter((x) => x.res.graph.snapshot.crawlSet === readQueueJob(id).setId);
    assert.equal(runs.length, 2);
    assert.ok(runs[1].before > 0, 'the second chunk resumed a checkpoint');
    assert.equal(status(home, id).checkpointSec, round3(runs[1].res.graph.snapshot.stats.checkpointSec - runs[1].before));
  }
  assert.ok(r.stopped, 'the abort stopped the idle worker');
});

// ---------- AC5, AC6: one lock owner; manual crawl and measure during a cycle ----------

test('AC5/AC6: one acquire per cycle; during it a manual crawl exits lock-held and measure of an earlier snapshot succeeds', async () => {
  const home = newHome();
  const out = tmp('runs-owner');
  const cfg = cfgFile(out);
  // An earlier snapshot to measure, crawled without the queue.
  const earlier = await crawl({ config: buildConfig(cfgInput(tmp('runs-earlier'), { budget: { maxStates: 2 } }) as Parameters<typeof buildConfig>[0]), viewport: 'desktop', log: quiet });
  const id = await add(['--config', cfg, '--viewports', 'desktop', '--mode', 'full', '--session-limit', '60', '--chunk-states', '2', '--repeat', 'once']);
  const rec = newRec();
  const manualOut = tmp('runs-manual');
  const manualCfg = cfgFile(manualOut);
  let manual: CliRun | null = null;
  let measured: CliRun | null = null;
  let held: { pid: number; mode: number; worker: number } | null = null;
  const deps = crawlDeps(rec, async (o) => {
    // Inside the cycle: the worker holds the crawl lock (this pid) and worker.lock, both 0600.
    held = {
      pid: (JSON.parse(readFileSync(LOCK, 'utf8')) as { pid: number }).pid, mode: mode(LOCK), worker: mode(join(home, 'queue', 'worker.lock')),
    };
    [manual, measured] = await Promise.all([
      runCli(['crawl', '--config', manualCfg, '--viewports', 'desktop']),
      runCli(['measure', earlier.runDir, '--json']),
    ]);
    return o;
  });
  let crawlSetAcquire = 0;
  const r = await runWorker(workerOpts(rec, { deps: { ...deps, acquireLockHandle: (...a) => { crawlSetAcquire++; return acquireLockHandle(...a); } } }));
  assert.equal(r.cycles.length, 1);
  assert.equal(rec.acquire, 1, 'the worker acquired exactly once');
  assert.equal(crawlSetAcquire, 0, 'runCrawlSet never acquired (lockHeld)');
  assert.deepEqual(rec.lockAfter, [false], 'the lock file is gone after the cycle');
  assert.deepEqual(held, { pid: process.pid, mode: 0o600, worker: 0o600 });
  assert.equal(status(home, id).state, 'done', JSON.stringify(status(home, id).error));
  assert.equal(status(home, id).error, null, 'no LockError: nothing re-acquired');

  const m = manual as CliRun | null;
  assert.ok(m && m.code !== 0, `manual crawl: ${m?.code} ${m?.err}`);
  assert.match(m!.err, /lock-held: Another crawl is running \(pid \d+/);
  assert.deepEqual(readdirSync(manualOut), [], 'the manual crawl wrote no set and no run directory');
  const me = measured as CliRun | null;
  assert.equal(me?.code, 0, me?.err);
  assert.equal(JSON.parse(me!.out.trim()).ok, true);
  // The running member is intact: one completed chunk, resumable checkpoint.
  const member = readSet(out, readQueueJob(id).setId!).members[0];
  assert.equal(cpOf(member.runDir!).chunk.completed, 1);
  assert.doesNotThrow(() => assertResumableCheckpoint(cpOf(member.runDir!), 'checkpoint.json'));
});

test('AC6: a second `queue run --json` exits lock-held while one runs; SIGTERM stops the first with exit 0', async () => {
  const home = newHome();
  const e: NodeJS.ProcessEnv = { ...process.env, ARIADNE_HOME: home, ARIADNE_LOCK: LOCK };
  delete e.NODE_TEST_CONTEXT;
  const first = spawn(process.execPath, ['--import', 'tsx', 'src/cli.ts', 'queue', 'run', '--watch', '--json'], { cwd: REPO, env: e });
  let firstOut = '';
  first.stdout.on('data', (d) => { firstOut += d; });
  first.stderr.on('data', () => {});
  const exited = new Promise<number | null>((r) => first.on('exit', (c) => r(c)));
  const lock = join(home, 'queue', 'worker.lock');
  const deadline = Date.now() + 60_000;
  while (!existsSync(lock)) {
    assert.ok(Date.now() < deadline, 'the first worker never took worker.lock');
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.equal(mode(lock), 0o600);
  const second = await runCli(['queue', 'run', '--json']);
  assert.notEqual(second.code, 0);
  const env = JSON.parse(second.out.trim()) as { ok: boolean; error: { code: string } };
  assert.equal(env.ok, false);
  assert.equal(env.error.code, 'lock-held');
  first.kill('SIGTERM');
  assert.equal(await exited, 0);
  assert.equal(JSON.parse(firstOut.trim()).ok, true);
  assert.ok(!existsSync(lock), 'worker.lock released');
});

// ---------- AC7: cancel ----------

test('AC7: `jobs cancel` of a running job stops the crawler within one heartbeat; the member stays resumable; state cancelled', async () => {
  const home = newHome();
  const out = tmp('runs-cancel');
  const id = await add(['--config', cfgFile(out), '--viewports', 'desktop', '--mode', 'full', '--session-limit', '300']);
  const rec = newRec();
  const HEARTBEAT = 1000;
  let cancelAt = 0;
  let statesSeen = 0;
  const deps = crawlDeps(rec, (o) => ({
    ...o,
    log: (msg: string) => {
      o.log?.(msg);
      if (msg.startsWith('  + state ') && ++statesSeen === 2) {
        cancelJob(loadJobIn(home, id)!);
        cancelAt = Date.now();
      }
    },
  }));
  const r = await runWorker(workerOpts(rec, { deps, heartbeatMs: HEARTBEAT }));
  assert.equal(r.cycles.length, 1);
  assert.ok(cancelAt > 0, 'the cancel was sent');
  assert.equal(rec.stopAt.length >= 1, true, 'requestStop was called');
  assert.ok(rec.stopAt[0] - cancelAt <= HEARTBEAT + 500, `requestStop ${rec.stopAt[0] - cancelAt} ms after the cancel (heartbeat ${HEARTBEAT} ms)`);
  const s = status(home, id);
  assert.equal(s.state, 'cancelled');
  assert.equal(s.error?.code, 'cancelled');
  assert.equal(s.cycle, 0, 'not re-queued');
  const member = readSet(out, readQueueJob(id).setId!).members[0];
  assert.equal(member.status, 'interrupted');
  const cp = cpOf(member.runDir!);
  assert.equal(cp.chunk.completed, 0, 'a cancelled session is no completed chunk');
  assert.doesNotThrow(() => assertResumableCheckpoint(cp, 'checkpoint.json'));
  // A later worker never runs it again.
  const again = await runWorker(workerOpts(rec));
  assert.deepEqual(again.cycles, []);
});

test('AC7: cancelling a queued job sets cancelled without running it', async () => {
  const home = newHome();
  const out = tmp('runs-cq');
  const id = await add(['--config', cfgFile(out), '--viewports', 'desktop', '--mode', 'full', '--session-limit', '30']);
  const c = await runCli(['jobs', 'cancel', '--json', '--', id]);
  assert.equal(c.code, 0, c.err);
  assert.equal(status(home, id).state, 'cancelled');
  const rec = newRec();
  const r = await runWorker(workerOpts(rec));
  assert.deepEqual(r.cycles, []);
  assert.equal(rec.opts.length, 0, 'no crawl ran');
  assert.equal(rec.acquire, 0);
  assert.equal(readSet(out, readQueueJob(id).setId!).members[0].status, 'pending');
});

test('worker SIGTERM (the abort signal) stops the member resumably and puts the job back to queued with the same cycle and member turn', async () => {
  const home = newHome();
  const out = tmp('runs-sig');
  const id = await add(['--config', cfgFile(out), '--viewports', 'desktop,mobile', '--mode', 'full', '--session-limit', '300']);
  const before = status(home, id);
  const rec = newRec();
  const ac = new AbortController();
  let states = 0;
  const deps = crawlDeps(rec, (o) => ({ ...o, log: (m: string) => { o.log?.(m); if (m.startsWith('  + state ') && ++states === 2) ac.abort(); } }));
  const r = await runWorker(workerOpts(rec, { deps, signal: ac.signal }));
  assert.ok(r.stopped);
  assert.equal(rec.stopAt.length >= 1, true, 'requestStop was called at once');
  const s = status(home, id);
  assert.deepEqual([s.state, s.cycle, s.queuedAt, s.member, s.error, s.pid], ['queued', 0, before.queuedAt, null, null, null]);
  const desktop = readSet(out, readQueueJob(id).setId!).members[0];
  assert.equal(desktop.status, 'interrupted');
  assert.equal(cpOf(desktop.runDir!).chunk.completed, 0);
  // The next worker resumes the same member (desktop), not the next one.
  const rec2 = newRec();
  await runWorker(workerOpts(rec2, { maxCycles: 1, deps: crawlDeps(rec2, (o) => ({ ...o, chunkMaxNewStates: 1 })) }));
  assert.equal(rec2.opts[0].resolvedViewport!.name, 'desktop');
  assert.equal(rec2.opts[0].resumeDir, desktop.runDir);
  assert.equal(status(home, id).cycle, 1);
});

// ---------- AC8 + SEC MIN-2: crash marking at worker start ----------

test('AC8/SEC MIN-2: a worker start marks a dead-pid job (120 s) and a live-pid job (10 minutes) failed/crashed', async () => {
  const home = newHome();
  const DEAD = 2 ** 22 + 12345;
  const ago = (sec: number) => new Date(Date.now() - sec * 1000).toISOString();
  const mk = (id: string, pid: number, beat: number): JobStatus => ({ ...newJobStatus(id, 'crawl-set-chunk'), state: 'running', pid, startedAt: ago(beat), heartbeatAt: ago(beat) });
  const dead = mk('20261120T000000Z-dead', DEAD, 121);
  const stale = mk('20261120T000000Z-stal', process.pid, 601);
  const alive = mk('20261120T000000Z-aliv', process.pid, 300);
  for (const j of [dead, stale, alive]) writeJobStatus(j);
  await runWorker(workerOpts(newRec()));
  assert.deepEqual([dead, stale, alive].map((j) => [status(home, j.id).state, status(home, j.id).error?.code ?? null]), [
    ['failed', 'crashed'], ['failed', 'crashed'], ['running', null],
  ]);
});

// ---------- AC9: done rules ----------

test('AC9: a job whose members all reach complete is done after that cycle and not re-queued', async () => {
  const home = newHome();
  const out = tmp('runs-done');
  const id = await add(['--config', cfgFile(out, { startUrl: `${fx.url}depth` }), '--viewports', 'desktop', '--mode', 'full', '--session-limit', '300']);
  const rec = newRec();
  const r = await runWorker(workerOpts(rec));
  assert.equal(r.cycles.length, 1);
  const set = readSet(out, readQueueJob(id).setId!);
  assert.equal(set.members[0].status, 'complete');
  const s = status(home, id);
  assert.equal(s.state, 'done');
  assert.equal(s.cycle, 0);
  assert.equal(s.checkpointSec, round3(rec.results[0].graph.snapshot.stats.checkpointSec));
  assert.equal(s.progress?.phase, 'crawl');
  assert.ok((s.progress?.done ?? 0) >= 1);
});

test('size ceiling (performance audit, Epic 1): a member that stops "size-ceiling" is budget-exhausted, the job is done and the member is never run again', async () => {
  // Spec: .pHive/epics/ui-complexity-scoring/specs/perf-string-ceiling.feature. Cycle 1 ends its chunk
  // after the start state; cycle 2 resumes with an injected string limit its checkpoint already
  // passes 80% of (CrawlOptions.stringLimitChars), so the member stops at once, size-ceiling.
  const home = newHome();
  const out = tmp('runs-size');
  const id = await add(['--config', cfgFile(out, { startUrl: `${fx.url}depth` }), '--viewports', 'desktop', '--mode', 'full', '--session-limit', '300', '--chunk-states', '1', '--repeat', 'until-empty']);
  const rec = newRec();
  const limits: (number | undefined)[] = [];
  const deps = crawlDeps(rec, (o) => {
    const limit = o.resumeDir ? Math.ceil(statSync(join(o.resumeDir, 'checkpoint.json')).size * 1.1) : undefined;
    limits.push(limit);
    return limit === undefined ? o : { ...o, stringLimitChars: limit };
  });
  const r = await runWorker(workerOpts(rec, { deps, maxCycles: 5 }));
  assert.deepEqual(r.cycles.map((c) => c.cycle), [0, 1], 'two cycles, then nothing left to run');
  assert.equal(limits[0], undefined);
  const [first, second] = rec.results.map((x) => x.graph.snapshot);
  assert.deepEqual([first.status, first.stopReason], ['interrupted', 'chunk states 1 (resume to continue)']);
  assert.equal(second.status, 'budget-exhausted');
  assert.match(second.stopReason ?? '', new RegExp(`^size-ceiling: checkpoint\\.json reached \\d+% of the string limit \\(${limits[1]} characters or UTF-8 bytes\\) at 1 states$`));
  const set = readSet(out, readQueueJob(id).setId!);
  assert.equal(set.members[0].status, 'budget-exhausted');
  const s = status(home, id);
  assert.deepEqual([s.state, s.error, s.exitCode], ['done', null, 0]);
  // Readers parse what was written.
  const runDir = set.members[0].runDir!;
  assert.equal(cpOf(runDir).graph.snapshot.stopReason, second.stopReason);
  assert.equal(JSON.parse(readFileSync(join(runDir, 'graph.json'), 'utf8')).snapshot.stopReason, second.stopReason);
  // Nothing is re-queued: another worker run finds no job to run.
  const again = await runWorker(workerOpts(newRec(), { deps, maxCycles: 5 }));
  assert.deepEqual(again.cycles, []);
});

// ---------- SEC MOD-5: queue files are untrusted ----------

test('[SEC MOD-5] a tampered queue file (unknown option, other --config, schema) or a group/world-writable one fails invalid-config before any browser', async () => {
  const home = newHome();
  const out = tmp('runs-mod5');
  const cfg = cfgFile(out);
  const argv = ['--config', cfg, '--viewports', 'desktop', '--mode', 'full', '--session-limit', '30'];
  const ids = [await add(argv), await add(argv), await add(argv), await add(argv), await add(argv)];
  const edit = (id: string, f: (j: Record<string, unknown>) => void): void => {
    const p = queueFile(home, id);
    const j = JSON.parse(readFileSync(p, 'utf8')) as Record<string, unknown>;
    f(j);
    writeFileSync(p, JSON.stringify(j)); // keeps the file's 0600
  };
  edit(ids[0], (j) => { (j.args as string[]).push('--bogus=1'); });
  const other = join(tmp('cfg-other'), 'fixture.json');
  copyFileSync(cfg, other);
  edit(ids[1], (j) => { j.args = (j.args as string[]).map((a) => (a.startsWith('--config=') ? `--config=${other}` : a)); });
  edit(ids[2], (j) => { j.extra = true; });
  edit(ids[3], (j) => { j.repeat = { until: 'forever', maxChunks: null }; });
  chmodSync(queueFile(home, ids[4]), 0o620);
  const rec = newRec();
  const r = await runWorker(workerOpts(rec));
  assert.deepEqual(r.cycles, [], 'no cycle ran');
  for (const id of ids) {
    const s = status(home, id);
    assert.equal(s.state, 'failed', id);
    assert.equal(s.error?.code, 'invalid-config', `${id}: ${s.error?.message}`);
  }
  assert.match(status(home, ids[1]).error!.message, /is not the config crawl set .* was created with/);
  assert.match(status(home, ids[4]).error!.message, /writable by group or others/);
  assert.equal(rec.opts.length, 0, 'no crawl (no browser) ran');
  assert.equal(rec.probes.length, 0, 'no app-version probe ran');
  assert.equal(rec.acquire, 0, 'the crawl lock was never taken');
  assert.equal(fx.hits.length, 0);
});

test('[SEC MOD-5] a queue file not owned by the current uid is refused (invalid-config), no browser', async () => {
  const home = newHome();
  const id = await add(['--config', cfgFile(tmp('runs-uid')), '--viewports', 'desktop', '--mode', 'full', '--session-limit', '30']);
  const real = process.getuid!;
  const rec = newRec();
  // The file is ours; the worker is made to see another uid (as if the file belonged to someone else).
  process.getuid = () => real() + 1;
  try {
    await runWorker(workerOpts(rec));
  } finally {
    process.getuid = real;
  }
  assert.equal(status(home, id).state, 'failed');
  assert.equal(status(home, id).error?.code, 'invalid-config');
  assert.match(status(home, id).error!.message, /owned by uid/);
  assert.equal(rec.opts.length + rec.probes.length + rec.acquire, 0);
});

// ---------- SEC MOD-7: disk floor ----------

test('[SEC MOD-7] below queue.minFreeBytes before a cycle: no crawl, failed internal "disk floor", not re-queued', async () => {
  const home = newHome();
  const id = await add(['--config', cfgFile(tmp('runs-floor'), { queue: { minFreeBytes: 1000 } }), '--viewports', 'desktop', '--mode', 'full', '--session-limit', '30']);
  const rec = newRec();
  const probed: string[] = [];
  await runWorker(workerOpts(rec, { freeBytes: (p) => { probed.push(p); return 999; } }));
  const s = status(home, id);
  assert.deepEqual([s.state, s.error?.code, s.error?.message, s.cycle], ['failed', 'internal', DISK_FLOOR, 0]);
  assert.equal(rec.opts.length + rec.acquire + rec.probes.length, 0, 'no crawl, no lock, no probe');
  assert.ok(probed.length >= 1);
});

test('[SEC MOD-7] free space falling below the floor during a cycle stops the member resumably; the job fails "disk floor"', async () => {
  const home = newHome();
  const out = tmp('runs-floor2');
  const id = await add(['--config', cfgFile(out, { queue: { minFreeBytes: 1000 } }), '--viewports', 'desktop', '--mode', 'full', '--session-limit', '300', '--max-chunks', '5']);
  const rec = newRec();
  let calls = 0;
  await runWorker(workerOpts(rec, { diskCheckEvery: 2, progressMs: 100, freeBytes: () => (++calls === 1 ? 10_000 : 10) }));
  const s = status(home, id);
  assert.deepEqual([s.state, s.error?.code, s.error?.message, s.cycle], ['failed', 'internal', DISK_FLOOR, 0]);
  assert.equal(rec.stopAt.length >= 1, true, 'requestStop was called');
  assert.ok(calls >= 2, 'checked before the cycle and again after 2 new states');
  const member = readSet(out, readQueueJob(id).setId!).members[0];
  assert.equal(member.status, 'interrupted');
  assert.doesNotThrow(() => assertResumableCheckpoint(cpOf(member.runDir!), 'checkpoint.json'));
  assert.deepEqual((await runWorker(workerOpts(newRec()))).cycles, [], 'not re-queued');
});

test('[SEC MOD-7] queue.minFreeBytes defaults to 10 GiB and must be a positive integer; queue settings never change configHash', () => {
  const { queue: _testFloor, ...base } = cfgInput('runs');
  const cfg = buildConfig(base as Parameters<typeof buildConfig>[0]);
  assert.equal(cfg.queue.minFreeBytes, 10737418240);
  assert.equal(cfg.queue.appVersionChange, 'warn');
  for (const bad of [0, null, -1, 1.5, '10G']) {
    assert.throws(() => buildConfig({ ...base, queue: { minFreeBytes: bad } } as Parameters<typeof buildConfig>[0]), ConfigError, String(bad));
  }
  assert.throws(() => buildConfig({ ...base, queue: { appVersionChange: 'ignore' } } as never), ConfigError);
  assert.throws(() => buildConfig({ ...base, queue: { other: 1 } } as never), ConfigError);
  const other = buildConfig({ ...base, queue: { minFreeBytes: 5, appVersionChange: 'refuse' } } as Parameters<typeof buildConfig>[0]);
  assert.equal(configHash(other), configHash(cfg));
});

// ---------- t-031: app version per chunk ----------

for (const policy of ['warn', 'refuse'] as const) {
  test(`t-031: an app version change between two chunks of one member is ${policy === 'warn' ? 'warned about and shown' : 'refused'} (queue.appVersionChange ${policy})`, async () => {
    const home = newHome();
    const id = await add(['--config', cfgFile(tmp('runs-av'), { queue: { minFreeBytes: 1, appVersionChange: policy } }), '--viewports', 'desktop', '--mode', 'full', '--session-limit', '60', '--chunk-states', '1', '--max-chunks', '2']);
    const rec = newRec();
    // The app is redeployed between the two chunks: the real probe reads fixture-1, then fixture-2 (t-044:
    // each chunk's crawler compares its pages with what the probe read, so the probe and the pages agree).
    try {
      await runWorker(workerOpts(rec, {
        detectAppVersion: async (c, vp, l) => {
          rec.probes.push(vp.name);
          fx.appVersion = rec.probes.length === 1 ? 'fixture-1' : 'fixture-2';
          return probeAppVersion(c, vp, l);
        },
      }));
    } finally {
      fx.appVersion = 'fixture-1';
    }
    const s = status(home, id);
    const log = readFileSync(join(home, 'jobs', `${id}.log`), 'utf8');
    assert.deepEqual(rec.opts.map((o) => o.expectedAppVersion), policy === 'warn' ? ['fixture-1', 'fixture-2'] : ['fixture-1']);
    if (policy === 'warn') {
      assert.equal(s.state, 'done');
      assert.equal(rec.opts.length, 2, 'both chunks ran');
      assert.deepEqual(s.appVersion, { members: { desktop: 'fixture-2' }, change: { member: 'desktop', from: 'fixture-1', to: 'fixture-2', cycle: 1, refused: false } });
      assert.match(log, /warning: app version of member desktop changed between chunks \(fixture-1 -> fixture-2\)/);
    } else {
      assert.equal(s.state, 'failed');
      assert.equal(s.error?.code, 'stale-graph');
      assert.equal(rec.opts.length, 1, 'the second chunk did not run');
      assert.deepEqual(s.appVersion?.change, { member: 'desktop', from: 'fixture-1', to: 'fixture-2', cycle: 1, refused: true });
    }
    // No chunk saw a change during its session.
    assert.ok(rec.results.every((r) => r.graph.snapshot.appVersionChanges === undefined));
    assert.ok(!existsSync(LOCK));
  });
}

// ---------- t-044: app version during a chunk ----------

for (const policy of ['refuse', 'warn'] as const) {
  test(`t-044: a redeploy during a chunk is ${policy === 'refuse' ? 'refused at once: the job fails stale-graph and the member holds no state of the new build' : 'recorded where it happened; the job goes on'} (queue.appVersionChange ${policy})`, async () => {
    const home = newHome();
    const out = tmp('runs-av-mid');
    const id = await add(['--config', cfgFile(out, { queue: { minFreeBytes: 1, appVersionChange: policy } }), '--viewports', 'desktop', '--mode', 'full', '--session-limit', '120', '--max-chunks', '1']);
    const rec = newRec();
    let added = 0;
    let flippedAt = '';
    // The fixture is redeployed once the session has recorded three states.
    const deps = crawlDeps(rec, (o) => ({
      ...o,
      log: (m: string) => {
        if (/^\s+\+ state /.test(m) && ++added === 3) {
          fx.appVersion = 'fixture-2';
          flippedAt = new Date().toISOString();
        }
        o.log?.(m);
      },
    }));
    try {
      await runWorker(workerOpts(rec, { deps, maxCycles: 1 }));
    } finally {
      fx.appVersion = 'fixture-1';
    }
    const s = status(home, id);
    const log = readFileSync(join(home, 'jobs', `${id}.log`), 'utf8');
    assert.ok(flippedAt, 'the version flipped during the chunk');
    // The crawler was told what the probe read before the chunk.
    assert.equal(rec.opts[0].expectedAppVersion, 'fixture-1');
    const g = rec.results[0].graph;
    const change = g.snapshot.appVersionChanges?.[0];
    assert.ok(change, 'the snapshot records the change');
    assert.deepEqual([change.from, change.to, change.action, change.confirmedStates, change.suspectStates], ['fixture-1', 'fixture-2', policy, 3, []]);
    // Under refuse nothing of fixture-2 was recorded: the member keeps fixture-1; the refused version is in the change.
    assert.deepEqual(s.appVersion, { members: { desktop: policy === 'refuse' ? 'fixture-1' : 'fixture-2' }, change: { member: 'desktop', from: 'fixture-1', to: 'fixture-2', cycle: 0, refused: policy === 'refuse' } });
    const cp = cpOf(s.lastRunDir!);
    if (policy === 'refuse') {
      assert.equal(s.state, 'failed');
      assert.equal(s.error?.code, 'stale-graph');
      assert.match(s.error?.message ?? '', /^app version changed during the session \(fixture-1 -> fixture-2, /);
      assert.equal(g.states.length, 3, 'nothing after the change was recorded');
      for (const st of g.states) assert.ok(st.discoveredAt <= flippedAt);
      assert.equal(cp.chunk.completed, 0, 'not a finished chunk');
      assert.match(log, /app version of member desktop changed during the chunk \(fixture-1 -> fixture-2, after 3 confirmed states\); queue\.appVersionChange is "refuse"/);
    } else {
      assert.equal(s.state, 'done');
      assert.ok(g.states.length > 3, 'the crawl went on');
      assert.equal(cp.chunk.completed, 1);
      assert.match(log, /warning: app version of member desktop changed during the chunk \(fixture-1 -> fixture-2, after 3 confirmed states\); the snapshot now mixes two builds/);
    }
    assertSafe(rec);
    assert.ok(!existsSync(LOCK));
  });
}

// ---------- list and rm ----------

test('queue list shows each job with its QueueJob; queue rm removes a queued job and refuses a running one', async () => {
  const home = newHome();
  const cfg = cfgFile(tmp('runs-rm'));
  const a = await add(['--config', cfg, '--viewports', 'desktop', '--mode', 'full', '--session-limit', '30']);
  const b = await add(['--config', cfg, '--viewports', 'desktop', '--mode', 'full', '--session-limit', '30']);
  assert.deepEqual(listQueue().map((e) => [e.status.id, e.job?.id, e.problem]), [[a, a, null], [b, b, null]]);
  // A running job (live pid, fresh heartbeat) is refused with 'running'.
  writeJobStatus({ ...status(home, b), state: 'running', pid: process.pid, heartbeatAt: new Date().toISOString(), startedAt: new Date().toISOString() });
  assert.throws(() => removeJob(b), (e: { code?: string }) => e.code === 'running');
  assert.throws(() => removeJob('20261120T000000Z-none'), (e: { code?: string }) => e.code === 'not-found');
  writeFileSync(join(home, 'jobs', `${a}.log`), 'x');
  writeFileSync(join(home, 'jobs', `${a}.log.1`), 'x');
  removeJob(a);
  for (const p of [queueFile(home, a), join(home, 'jobs', `${a}.json`), join(home, 'jobs', `${a}.log`), join(home, 'jobs', `${a}.log.1`)]) assert.ok(!existsSync(p), p);
  const r = await runCli(['queue', 'list', '--json']);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual((JSON.parse(r.out.trim()) as { data: { status: JobStatus }[] }).data.map((e) => e.status.id), [b]);
});

// ---------- review round 1: no unattended loops, structured progress, quiet waits, bounded logs ----------

test('a member whose start URL robots.txt disallows fails the job invalid-config after one cycle (no re-queue loop)', async () => {
  const blocked = await startFixture({ robots: { body: 'User-agent: *\nDisallow: /\n' } });
  try {
    const home = newHome();
    const out = tmp('runs-robots');
    const id = await add(['--config', cfgFile(out, { startUrl: blocked.url }), '--viewports', 'desktop,mobile', '--mode', 'full', '--session-limit', '60']);
    const rec = newRec();
    const r = await runWorker(workerOpts(rec));
    assert.equal(r.cycles.length, 1, 'one cycle, then the job stops');
    const s = status(home, id);
    assert.equal(s.state, 'failed');
    assert.equal(s.error?.code, 'invalid-config');
    assert.match(s.error!.message, /^robots: start URL disallowed/);
    assert.equal(s.cycle, 0, 'not re-queued');
    assert.deepEqual([...new Set(blocked.hits.map((h) => h.path))], ['/robots.txt'], 'nothing but robots.txt was requested');
  } finally {
    await blocked.close();
  }
});

test('memberRefusal: only a session end (session limit, chunk states) lets an interrupted member run again', () => {
  // t-044: a refused mid-session change is stale-graph; t-042: page timeouts in a row are internal.
  const changed = 'app version changed during the session (a -> b, seen on http://x.test/ after 3 states; 3 confirmed on a, 0 unconfirmed); queue.appVersionChange is "refuse"';
  assert.deepEqual(memberRefusal('interrupted', changed), { code: 'stale-graph', message: changed });
  assert.equal(memberRefusal('interrupted', 'page timeouts: 5 in a row, the last a navigation timeout at http://x.test/ (resume to continue)')?.code, 'internal');
  assert.equal(memberRefusal('interrupted', 'session limit 5s (resume to continue)'), null);
  assert.equal(memberRefusal('interrupted', 'chunk states 2 (resume to continue)'), null);
  assert.equal(memberRefusal('complete', null), null);
  assert.equal(memberRefusal('budget-exhausted', '3 states left unexplored'), null);
  assert.deepEqual(memberRefusal('interrupted', 'robots: Crawl-delay 120s exceeds cap 30s'), { code: 'invalid-config', message: 'robots: Crawl-delay 120s exceeds cap 30s' });
  assert.equal(memberRefusal('interrupted', 'blocked: start URL redirect refused (redirect to x: y)')?.code, 'invalid-config');
  assert.equal(memberRefusal('interrupted', 'error: boom')?.code, 'internal');
  assert.equal(memberRefusal('interrupted', null)?.code, 'internal');
});

/** Politeness with a load ceiling the tests' load readers (or the real host) can exceed. */
const loaded = (maxLoadAvg: number) => ({ actionDelayMs: 250, settleTimeoutMs: 1500, navigationTimeoutMs: 10000, maxLoadAvg, loadWaitSec: 1 });

test(`a session that cannot explore one state within the session limit (host load fine) backs off and fails after ${MAX_STALLS} in a row, saying so`, async () => {
  const home = newHome();
  const out = tmp('runs-stall');
  const id = await add(['--config', cfgFile(out, { startUrl: `${fx.url}depth` }), '--viewports', 'desktop', '--mode', 'full', '--session-limit', '2', '--chunk-states', '1']);
  const rec = newRec();
  const BASE = 300;
  await runWorker(workerOpts(rec, { maxCycles: 1, stallBackoffMs: BASE, load: () => 0 }));
  assert.equal(status(home, id).backoff ?? null, null, 'the first cycle made progress');
  // From now on each session's clock passes its limit as soon as it starts exploring its first state:
  // the state is cut short before its first action (as when one state takes longer than
  // --session-limit to explore), with the host load fine.
  const cutShort = (o: CrawlOptions): CrawlOptions => {
    let exploring = false;
    return { ...o, log: (m: string) => { o.log?.(m); if (m.startsWith('explore ')) exploring = true; }, now: () => Date.now() + (exploring ? 3_700_000 : 0) };
  };
  const slow = crawlDeps(rec, cutShort);
  await runWorker(workerOpts(rec, { maxCycles: 1, stallBackoffMs: BASE, load: () => 0, deps: slow }));
  const s1 = status(home, id);
  assert.equal(s1.state, 'queued');
  assert.equal(s1.backoff?.stalls, 1, readFileSync(join(home, 'jobs', `${id}.log`), 'utf8').split('\n').filter((l) => /member desktop|cycle|no progress/.test(l)).join('\n'));
  const wait1 = Date.parse(s1.backoff!.notBefore) - Date.parse(s1.queuedAt);
  assert.ok(wait1 >= BASE - 50 && wait1 <= BASE + 1000, `first backoff ${wait1} ms`);
  assert.equal(pickNext([s1]), null, 'a backing-off job is not picked before its time');
  const started: number[] = [];
  const timed = crawlDeps(rec, (o) => { started.push(Date.now()); return cutShort(o); });
  const r = await runWorker(workerOpts(rec, { stallBackoffMs: BASE, load: () => 0, deps: timed }));
  assert.equal(r.cycles.length, MAX_STALLS - 1, 'the non-watch worker waited out each backoff, then the job failed');
  const s = status(home, id);
  assert.equal(s.state, 'failed');
  assert.equal(s.error?.code, 'internal');
  assert.match(s.error!.message, new RegExp(`no progress in ${MAX_STALLS} consecutive cycles: no new state and no completed chunk within the session limit of 2 s, with the host load below maxLoadAvg; a single state of member desktop likely takes longer than --session-limit to explore \\(raise --session-limit\\)`));
  assert.ok(started[1] - started[0] >= 2 * BASE, `second backoff honoured (${started[1] - started[0]} ms)`);
});

test('sustained high host load (the load reader) never fails a job: the worker waits before taking the crawl lock', async () => {
  const home = newHome();
  const id = await add(['--config', cfgFile(tmp('runs-load'), { politeness: loaded(30) }), '--viewports', 'desktop', '--mode', 'full', '--session-limit', '30']);
  const rec = newRec();
  const ac = new AbortController();
  let reads = 0;
  setTimeout(() => ac.abort(), 2500);
  await runWorker(workerOpts(rec, { watch: true, pollMs: 50, signal: ac.signal, load: () => { reads++; return 99; } }));
  assert.ok(reads >= 2, `the load was read while waiting (${reads})`);
  assert.equal(rec.acquire, 0, 'the crawl lock was never taken while the load was high');
  assert.equal(rec.opts.length + rec.probes.length, 0, 'no session, no probe');
  const s = status(home, id);
  assert.deepEqual([s.state, s.cycle, s.error], ['queued', 0, null]);
  assert.match(readFileSync(join(home, 'jobs', `${id}.log`), 'utf8'), /load 99\.0 > 30; waiting/);
});

test('a session spent paused for the host load is no stall: it backs off (capped) and never fails the job', async () => {
  const home = newHome();
  const out = tmp('runs-loadstall');
  const cfg = cfgFile(out, { startUrl: `${fx.url}depth` });
  const id = await add(['--config', cfg, '--viewports', 'desktop', '--mode', 'full', '--session-limit', '4', '--chunk-states', '1']);
  const rec = newRec();
  await runWorker(workerOpts(rec, { maxCycles: 1, load: () => 0 }));
  // The load rises after the worker's own wait: the crawler (reading the real load average) pauses the
  // whole session, since maxLoadAvg is now below any real load.
  const input = JSON.parse(readFileSync(cfg, 'utf8')) as Record<string, unknown>;
  writeFileSync(cfg, JSON.stringify({ ...input, politeness: loaded(0.000001) }));
  const CAP = 200;
  const runs = MAX_STALLS + 1;
  const r = await runWorker(workerOpts(rec, { maxCycles: runs, stallBackoffMs: 50, loadBackoffCapMs: CAP, load: () => 0 }));
  assert.equal(r.cycles.length, runs);
  const s = status(home, id);
  assert.equal(s.state, 'queued', JSON.stringify(s.error));
  assert.equal(s.error, null);
  assert.equal(s.backoff?.stalls, 0, 'load waits never count as stalls');
  assert.equal(s.backoff?.loadWaits, runs);
  assert.ok(s.backoff?.loadWaitSince, 'counted toward the 24 h limit, far from reached');
  const wait = Date.parse(s.backoff!.notBefore) - Date.parse(s.queuedAt);
  assert.ok(wait <= CAP + 1000, `the load backoff is capped (${wait} ms)`);
  assert.match(readFileSync(join(home, 'jobs', `${id}.log`), 'utf8'), /the session waited for the host load/);
});

test('heldUpByLoad: a session that waited out its limit for the load is excused even when a slow launch on a busy host inflated its crawl time', () => {
  // The integration flake (load ~50 on 32 cores): a 4 s session paused 4 s, then launching and closing
  // the browser took 8 s of crawl time. Paused / wall = 4 / 12 < 1/2 (the old rule: a stall), but the
  // pause is the whole session limit: held up by the load.
  assert.equal(heldUpByLoad({ pausedSec: 4, sessionLimitSec: 4, sessionWallSec: 12, samples: 12, over: 0 }), true);
  assert.equal(heldUpByLoad({ pausedSec: 30, sessionLimitSec: 1800, sessionWallSec: 40, samples: 0, over: 0 }), true, 'most of a short session paused');
  // Unknown signals never count against the load; the samples decide only when the pause time is unknown.
  assert.equal(heldUpByLoad({ pausedSec: null, sessionLimitSec: 4, sessionWallSec: 5, samples: 0, over: 0 }), false);
  assert.equal(heldUpByLoad({ pausedSec: null, sessionLimitSec: 4, sessionWallSec: 5, samples: 2, over: 1 }), true);
  assert.equal(heldUpByLoad({ pausedSec: null, sessionLimitSec: 4, sessionWallSec: 5, samples: 1, over: 1 }), true);
  // A genuinely stuck session: hardly paused, the load mostly below the ceiling.
  assert.equal(heldUpByLoad({ pausedSec: 0.3, sessionLimitSec: 1800, sessionWallSec: 1800, samples: 1800, over: 400 }), false);
  assert.equal(heldUpByLoad({ pausedSec: -3700, sessionLimitSec: 2, sessionWallSec: 1, samples: 4, over: 1 }), false);
  // A stuck state on a BUSY host: the crawler barely paused, but every load sample was over the ceiling.
  // The crawler's own pause time is authoritative, so this still counts as a stall (fails after MAX_STALLS).
  assert.equal(heldUpByLoad({ pausedSec: 0.3, sessionLimitSec: 1800, sessionWallSec: 1800, samples: 1800, over: 1800 }), false);
  // The pause comes from the checkpoint: chunk.startedAt to the member's end, minus chunk.usage.timeSec.
  const cp = { chunk: { index: 2, completed: 1, startedAt: '2026-11-23T00:00:00.000Z', usage: { timeSec: 8, newStates: 0 } } } as Pick<CheckpointV2, 'chunk'>;
  assert.equal(sessionPausedSec(cp, Date.parse('2026-11-23T00:00:12.000Z')), 4);
  assert.equal(sessionPausedSec(null, Date.now()), null);
  assert.equal(sessionPausedSec(cp, null), null);
});

test('a load over the ceiling in under half of the samples does not excuse a stuck job: it still fails as a stall', async () => {
  const home = newHome();
  // A ceiling no real host reaches, so the crawler itself never pauses; only the worker's samples see "load".
  const id = await add(['--config', cfgFile(tmp('runs-swing'), { startUrl: `${fx.url}depth`, politeness: loaded(1_000_000) }), '--viewports', 'desktop', '--mode', 'full', '--session-limit', '2', '--chunk-states', '1']);
  const rec = newRec();
  let reads = 0;
  const swinging = (): number => (++reads % 4 === 0 ? 2_000_000 : 0); // over the ceiling in 1 of 4 samples
  await runWorker(workerOpts(rec, { maxCycles: 1, load: swinging, progressMs: 100 }));
  const cutShort = (o: CrawlOptions): CrawlOptions => {
    let exploring = false;
    return { ...o, log: (m: string) => { o.log?.(m); if (m.startsWith('explore ')) exploring = true; }, now: () => Date.now() + (exploring ? 3_700_000 : 0) };
  };
  await runWorker(workerOpts(rec, { load: swinging, progressMs: 100, stallBackoffMs: 50, deps: crawlDeps(rec, cutShort) }));
  const s = status(home, id);
  assert.equal(s.state, 'failed');
  assert.match(s.error!.message, new RegExp(`no progress in ${MAX_STALLS} consecutive cycles`));
  assert.ok(!(s.backoff?.loadWaits), 'no cycle was taken for a load wait');
});

test('consecutive load waits without progress fail the job after the absolute limit ("no progress under sustained load")', async () => {
  const home = newHome();
  const out = tmp('runs-24h');
  const cfg = cfgFile(out, { startUrl: `${fx.url}depth` });
  const id = await add(['--config', cfg, '--viewports', 'desktop', '--mode', 'full', '--session-limit', '4', '--chunk-states', '1']);
  const rec = newRec();
  await runWorker(workerOpts(rec, { maxCycles: 1, load: () => 0 }));
  const input = JSON.parse(readFileSync(cfg, 'utf8')) as Record<string, unknown>;
  writeFileSync(cfg, JSON.stringify({ ...input, politeness: loaded(0.000001) })); // the crawler pauses for real load
  const LIMIT = 1000; // stands for 24 h
  await runWorker(workerOpts(rec, { maxCycles: 1, stallBackoffMs: 10, loadWaitLimitMs: LIMIT, load: () => 0 }));
  const s1 = status(home, id);
  assert.equal(s1.state, 'queued');
  assert.equal(s1.backoff?.loadWaits, 1);
  assert.ok(s1.backoff?.loadWaitSince, 'the start of the load waits is recorded');
  await new Promise((r) => setTimeout(r, LIMIT));
  await runWorker(workerOpts(rec, { maxCycles: 1, stallBackoffMs: 10, loadWaitLimitMs: LIMIT, load: () => 0 }));
  const s = status(home, id);
  assert.deepEqual([s.state, s.error?.code], ['failed', 'internal']);
  assert.match(s.error!.message, /^no progress under sustained load: 2 cycles since /);
  assert.equal(s.backoff?.loadWaitSince, s1.backoff?.loadWaitSince);
});

test('a robots.txt Crawl-delay over the cap fails the job invalid-config after one cycle', async () => {
  const slowBot = await startFixture({ robots: { body: 'User-agent: *\nCrawl-delay: 120\n' } });
  try {
    const home = newHome();
    const id = await add(['--config', cfgFile(tmp('runs-delay'), { startUrl: slowBot.url }), '--viewports', 'desktop', '--mode', 'full', '--session-limit', '60']);
    const r = await runWorker(workerOpts(newRec()));
    assert.equal(r.cycles.length, 1);
    const s = status(home, id);
    assert.deepEqual([s.state, s.error?.code, s.cycle], ['failed', 'invalid-config', 0]);
    assert.match(s.error!.message, /Crawl-delay 120s exceeds cap/);
  } finally {
    await slowBot.close();
  }
});

test('a lock-busy wait is logged once, not once per poll', async () => {
  const home = newHome();
  const id = await add(['--config', cfgFile(tmp('runs-busy')), '--viewports', 'desktop', '--mode', 'full', '--session-limit', '30']);
  const release = acquireLock(LOCK, 'a manual crawl');
  const ac = new AbortController();
  const logs: string[] = [];
  const rec = newRec();
  try {
    setTimeout(() => ac.abort(), 600);
    await runWorker(workerOpts(rec, { watch: true, pollMs: 50, signal: ac.signal, log: (m) => logs.push(m) }));
  } finally {
    release();
  }
  assert.ok(rec.acquire >= 5, `the worker retried (${rec.acquire})`);
  const lines = readFileSync(join(home, 'jobs', `${id}.log`), 'utf8').split('\n').filter((l) => l.includes('crawl lock held'));
  assert.equal(lines.length, 1, lines.join('\n'));
  assert.equal(logs.filter((l) => l.includes('waiting')).length, 1);
  assert.equal(status(home, id).state, 'queued');
});

test('a run-queue job log rotates at 1 MiB (keeps <id>.log and <id>.log.1) instead of stopping', () => {
  const dir = tmp('log');
  const path = join(dir, 'x.log');
  const log = new JobLog(path, { rotate: true });
  const line = 'y'.repeat(1000);
  for (let i = 0; i < 2600; i++) log.line(`${i} ${line}`);
  log.close();
  assert.ok(existsSync(`${path}.1`));
  assert.ok(statSync(path).size <= JOB_LOG_MAX_BYTES && statSync(`${path}.1`).size <= JOB_LOG_MAX_BYTES);
  assert.equal(mode(path), 0o600);
  assert.equal(mode(`${path}.1`), 0o600);
  const last = readFileSync(path, 'utf8').trim().split('\n').at(-1)!;
  assert.ok(last.startsWith('2599 '), 'the newest line is kept');
  assert.ok(!readFileSync(path, 'utf8').includes('log truncated'));
});

test('progress is read from the checkpoint (totals.states), not from log text', () => {
  const dir = tmp('cp');
  assert.equal(checkpointStateCount(dir), null);
  writeFileSync(join(dir, 'checkpoint.json'), JSON.stringify({ checkpointVersion: 2, graph: { states: [{ id: 'x', title: '"totals":{"states":999' }] }, frontier: {}, chunk: {}, totals: { states: 7, timeSec: 3 }, walkthroughs: null }));
  assert.equal(checkpointStateCount(dir), 7);
  // walkthroughs (written after totals) larger than the tail reads: the whole file is parsed.
  writeFileSync(join(dir, 'checkpoint.json'), JSON.stringify({ checkpointVersion: 2, totals: { states: 12, timeSec: 3 }, walkthroughs: ['w'.repeat(2 * 1024 * 1024)] }));
  assert.equal(checkpointStateCount(dir), 12);
});

test('a job log that cannot rotate stops logging instead of throwing into its caller', () => {
  const dir = tmp('log-norotate');
  const path = join(dir, 'x.log');
  mkdirSync(`${path}.1`);
  writeFileSync(join(`${path}.1`, 'keep'), 'x'); // rename onto a non-empty directory fails
  const log = new JobLog(path, { rotate: true });
  const line = 'z'.repeat(1000);
  assert.doesNotThrow(() => { for (let i = 0; i < 1200; i++) log.line(line); });
  log.close();
  assert.ok(statSync(path).size <= JOB_LOG_MAX_BYTES);
  assert.equal(readFileSync(path, 'utf8').trim().split('\n').at(-1), 'log truncated');
});

test('t-031: the app-version probe waits for the host load first (maxLoadAvg) and gives up without a request', async () => {
  const cfg = buildConfig(cfgInput(tmp('runs-probe'), { politeness: { actionDelayMs: 250, settleTimeoutMs: 1500, navigationTimeoutMs: 10000, maxLoadAvg: 0.000001, loadWaitSec: 1 } }) as Parameters<typeof buildConfig>[0]);
  fx.hits.length = 0;
  const logs: string[] = [];
  const v = await probeAppVersion(cfg, { width: 1440, height: 900 }, (m) => logs.push(m), () => true);
  assert.equal(v, null);
  assert.equal(fx.hits.length, 0, 'no request while the host is overloaded');
  assert.match(logs.join('\n'), /giving up the wait/);
});
