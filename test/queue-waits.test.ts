// Crawl follow-ups (reviews crawl-hang-fix 3 and signed-in 3): what a run-queue job does while it waits
// and when a wait ends it, without a browser. The member's crawl is a fake (fakeCrawl) that writes a
// minimal checkpoint and returns a graph with the stop the test asks for; the app-version probe and the
// sign-in are stubs. Temp ARIADNE_HOME, lock and runs root only; nothing is requested from any host.
//   F1  a cycle that only waited does not count against repeat.maxChunks
//   F2  a start page robots.txt or a redirect refuses fails the job at once (invalid-config)
//   F3  the version-unknown and sign-in limits fail with their own codes
//   F4  the job file and `queue list` say what a queued job waits for, and since when
//   B-1 one transient "signed out: unverified" right after a sign-in signs in again once
//   B-2 a sign-in that fails for another reason than a refusal is tried again with a back-off
//   B-4 the queue's own sign-in timeout kills the sign-in's browser by pid before the lock goes
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Browser } from 'playwright';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { signInTestUser } from '../src/auth.ts';
import { buildConfig, type CrawlConfig } from '../src/config.ts';
import type { CrawlOptions, CrawlResult } from '../src/crawler.ts';
import { AuthRefused, ClerkKeyUnreachable } from '../src/clerk.ts';
import { openProbePage, ProbeRefusedError } from '../src/crawl/probe-browser.ts';
import { listQueue, probeAppVersion, ProbeCutError, runWorker, signInRefused, waitingText, type WorkerOptions } from '../src/crawl/queue.ts';
import { entryLine, queueAdd } from '../src/cli/queue.ts';
import { cancelJob, jobLogPath, type JobStatus } from '../src/jobs.ts';
import { ERROR_TEXT, waitingMessage } from '../ui/lib/job-messages.ts';
import { acquireLockHandle } from '../src/lock.ts';
import type { Graph } from '../src/model.ts';
import { loadJobIn } from '../src/read/queue.ts';

const START = 'http://127.0.0.1:9/g/'; // never requested: every page call is a stub
let LOCK = '';
const made: string[] = [];
const saved = { ARIADNE_LOCK: process.env.ARIADNE_LOCK, ARIADNE_RUNS: process.env.ARIADNE_RUNS, ARIADNE_HOME: process.env.ARIADNE_HOME };
before(() => {
  LOCK = join(tmp('lock'), 'crawl.lock');
  process.env.ARIADNE_LOCK = LOCK;
  delete process.env.ARIADNE_RUNS;
});
after(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

function tmp(name: string): string {
  const d = mkdtempSync(join(tmpdir(), `ariadne-qwait-${name}-`));
  made.push(d);
  return d;
}

interface Setup { home: string; out: string; cfg: string; state: string }

/** A fresh ARIADNE_HOME, a runs root and a config file (signed in when `signIn` is given). */
function setup(o: { startUrl?: string; signIn?: Record<string, unknown>; queue?: Record<string, unknown>; politeness?: Record<string, unknown> } = {}): Setup {
  const home = tmp('home');
  process.env.ARIADNE_HOME = home;
  const out = tmp('runs');
  const cfg = join(tmp('cfg'), 'fake.json');
  const startUrl = o.startUrl ?? START;
  writeFileSync(cfg, JSON.stringify({
    target: 'fake',
    startUrl,
    outDir: out,
    ...(o.signIn ? { role: { name: 'trial', storageState: '$ARIADNE_HOME/auth/trial.json', signIn: { email: 'ariadne-trial+clerk_test@flayr.social', allowedOrigins: [new URL(startUrl).origin], maxAgeSec: 3600, ...o.signIn } } } : {}),
    politeness: { actionDelayMs: 250, settleTimeoutMs: 800, navigationTimeoutMs: 10_000, maxLoadAvg: 0, loadWaitSec: 1, ...o.politeness },
    screenshots: false,
    queue: { minFreeBytes: 1024 * 1024, ...o.queue },
  }));
  return { home, out, cfg, state: join(home, 'auth', 'trial.json') };
}

async function add(cfg: string, extra: string[] = []): Promise<string> {
  const r = await queueAdd(['--config', cfg, '--viewports', 'desktop', '--mode', 'full', '--session-limit', '120', ...extra]);
  assert.equal(r.exit, 0, JSON.stringify(r.env));
  return r.env.jobId!;
}

/** What the real sign-in leaves behind: a 0600 storageState under ARIADNE_HOME/auth (no real secret). */
function writeSession(path: string): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, JSON.stringify({ cookies: [], origins: [] }), { mode: 0o600 });
}

/** One chunk of the fake crawl: how its session ends. */
interface Chunk { stopReason?: string; addStates?: number; startedAtOffsetMs?: number }
const CHUNK_END = 'chunk states 1 reached';

interface Rec { events: string[]; lines: string[]; crawls: number }
const newRec = (): Rec => ({ events: [], lines: [], crawls: 0 });

/**
 * runCrawlSet's `crawl`: no browser. Each call adds one state to the member's snapshot and stops
 * interrupted with plan(n).stopReason (default: the chunk's state cap, a normal chunk end).
 */
function fakeCrawl(rec: Rec, plan: (n: number) => Chunk = () => ({})) {
  return async (o: CrawlOptions, onCrawler?: (c: { requestStop(): void }) => void): Promise<CrawlResult> => {
    onCrawler?.({ requestStop: () => {} });
    const n = rec.crawls++;
    rec.events.push('crawl');
    const c = plan(n);
    const root = resolve(o.config.outDir);
    const runDir = o.resumeDir ?? join(root, `fake-${process.pid}-${Date.now()}-${n}`);
    mkdirSync(runDir, { recursive: true });
    const before = o.resumeDir && existsSync(join(runDir, 'states.json')) ? Number(readFileSync(join(runDir, 'states.json'), 'utf8')) : 0;
    const addCount = c.addStates ?? 1;
    const states = Array.from({ length: before + addCount }, (_, i) => ({ id: `${i}`.padStart(16, '0'), route: `/g/${i}`, url: `${o.config.startUrl}${i}`, screenshot: null }));
    writeFileSync(join(runDir, 'states.json'), String(states.length));
    const stopReason = c.stopReason ?? CHUNK_END;
    const snapshot = { id: basename(runDir), status: 'interrupted', stopReason, stats: { checkpointSec: 0, elapsedSec: 1, pageTimeouts: 0 } };
    const graph = { snapshot, states, edges: [] } as unknown as Graph;
    const startedAt = new Date(Date.now() - (c.startedAtOffsetMs ?? 1000)).toISOString();
    writeFileSync(join(runDir, 'checkpoint.json'), JSON.stringify({ checkpointVersion: 2, mode: 'full', phase: null, graph, chunk: { completed: 0, startedAt, usage: { timeSec: 1 } }, frontier: { entries: [], nextSeq: 1, seenRouteTemplates: [] } }));
    return { graph, runDir };
  };
}

function workerOpts(rec: Rec, over: WorkerOptions = {}, plan?: (n: number) => Chunk): WorkerOptions {
  return {
    deps: { crawl: fakeCrawl(rec, plan) },
    acquire: (path?: string, info?: string) => acquireLockHandle(path, info),
    detectAppVersion: async () => {
      rec.events.push('version');
      return 'fake-1';
    },
    log: (m) => rec.lines.push(m),
    stallBackoffMs: 100,
    load: () => 0,
    ...over,
  };
}

/** A sign-in that writes the session, as signInTestUser does. */
const okSignIn = (rec: Rec) => async (cfg: CrawlConfig): Promise<unknown> => {
  rec.events.push('sign-in');
  writeSession(cfg.role.storageState!);
  return { storageState: cfg.role.storageState, created: false };
};

const job = (home: string, id: string): JobStatus => loadJobIn(home, id)!;
/** The job's log (the handler's lines; the worker's own go to WorkerOptions.log). */
const logOf = (id: string): string[] => (existsSync(jobLogPath(id)) ? readFileSync(jobLogPath(id), 'utf8').split('\n') : []);

// ---------- F1 ----------

test('review F1: cycles that only waited (an app version that cannot be read) do not count against --max-chunks; the job runs its 3 chunks', async () => {
  const { home, cfg } = setup();
  const id = await add(cfg, ['--max-chunks', '3']);
  const rec = newRec();
  let readings = 0;
  const r = await runWorker(workerOpts(rec, {
    detectAppVersion: async () => {
      rec.events.push('version');
      readings++;
      if (readings <= 2) throw new Error('page.goto: net::ERR_CONNECTION_REFUSED');
      return 'fake-1';
    },
  }));
  assert.equal(rec.crawls, 3, `three chunks ran: ${rec.events.join(" ")}\n${logOf(id).join("\n")}`);
  assert.equal(r.cycles.length, 5, `two waits and three chunks: ${JSON.stringify(r.cycles)}\n${logOf(id).join('\n')}`);
  const s = job(home, id);
  assert.equal(s.state, 'done', JSON.stringify(s.error));
  assert.equal(s.chunksRun, 3);
  assert.equal(s.cycle, 4, 'cycles 0 to 4');
  assert.ok(logOf(id).some((l) => /repeat\.maxChunks 3 reached after 3 chunks in 5 cycles \(2 of them only waited\)/.test(l)), logOf(id).join('\n'));
  assert.match(entryLine({ status: s, job: listQueue()[0].job, problem: null }), /  chunks 3(  |$)/);
});

// ---------- F2 ----------

test('review F2: a start page robots.txt disallows (or a refused redirect) fails the job at once with invalid-config; robots.txt that stays silent is waited out', async () => {
  for (const kind of ['robots', 'blocked'] as const) {
    const { home, cfg } = setup();
    const id = await add(cfg);
    const rec = newRec();
    await runWorker(workerOpts(rec, {
      detectAppVersion: async () => {
        rec.events.push('version');
        throw new ProbeRefusedError(kind, START, kind === 'robots' ? 'robots.txt: Disallow: /g/' : 'a redirect to https://elsewhere.test/ is refused');
      },
    }));
    assert.deepEqual(rec.events, ['version'], `one reading, no wait, no chunk (${kind})`);
    const s = job(home, id);
    assert.equal(s.state, 'failed');
    assert.equal(s.error?.code, 'invalid-config');
    assert.match(s.error?.message ?? '', new RegExp(`^the start page of member desktop was refused: ${kind}: `));
    assert.equal(s.waitingFor ?? null, null);
  }
  // 'unreachable' (robots.txt did not answer) is an outage: waited out like any unread version.
  const { home, cfg } = setup({ queue: { appVersionUnknownLimitSec: 1 } });
  const id = await add(cfg);
  const rec = newRec();
  await runWorker(workerOpts(rec, {
    detectAppVersion: async () => {
      rec.events.push('version');
      throw new ProbeRefusedError('unreachable', START, 'robots.txt did not answer');
    },
  }));
  assert.ok(rec.events.length >= 2, `read again after a wait: ${rec.events.join(' ')}\n${logOf(id).join('\n')}`);
  assert.equal(job(home, id).error?.code, 'app-unreachable');
});

// ---------- F3 and F4: the version wait ----------

test('review F3 and F4: a version wait says what it waits for and since when (job file, queue list); its limit fails with app-unreachable', async () => {
  const { home, cfg } = setup({ queue: { appVersionUnknownLimitSec: 1 } });
  const id = await add(cfg);
  const rec = newRec();
  const seen: (JobStatus['waitingFor'] | undefined)[] = [];
  const listed: string[] = [];
  await runWorker(workerOpts(rec, {
    stallBackoffMs: 200,
    detectAppVersion: async () => {
      rec.events.push('version');
      seen.push(job(home, id).waitingFor);
      listed.push(entryLine(listQueue().find((e) => e.status.id === id)!));
      throw new Error('page.goto: net::ERR_CONNECTION_REFUSED');
    },
  }));
  assert.ok(seen.length >= 3, `${rec.events.join(' ')}\n${logOf(id).join('\n')}`);
  assert.equal(seen[0] ?? null, null, 'nothing to wait for before the first reading');
  const w = seen[1]!;
  assert.equal(w.reason, 'version');
  assert.equal(w.member, 'desktop');
  assert.ok(Date.parse(w.since) > 0 && Date.parse(w.notBefore!) >= Date.parse(w.since));
  assert.equal(seen[2]!.since, w.since, 'since stays the start of the run of waits');
  // queue list: the line says it in words (and the reading in flight is shown as running, not waiting).
  const s = job(home, id);
  const line = entryLine({ status: { ...s, state: 'queued', waitingFor: w, error: null }, job: null, problem: null });
  assert.ok(line.includes(`waiting for the app version of member desktop since ${w.since}, next try at ${w.notBefore}`), line);
  assert.equal(waitingText(w), `waiting for the app version of member desktop since ${w.since}, next try at ${w.notBefore}`);
  assert.equal(s.state, 'failed');
  assert.equal(s.error?.code, 'app-unreachable', 'its own code, not internal');
  assert.match(s.error?.message ?? '', /^start page unreadable: the app version of member desktop could not be read for /);
  assert.equal(s.waitingFor ?? null, null, 'a failed job waits for nothing');
  assert.ok(listed.length > 0);
});

// ---------- F4: the host-load wait before the lock ----------

test('review F4: a job held before the lock by the host load says so (waitingFor load), and the wait is cleared when it runs', async () => {
  const { home, cfg } = setup();
  const id = await add(cfg, ['--max-chunks', '1']);
  // maxLoadAvg in the config: the worker waits before taking the lock while the load is over it.
  const c = JSON.parse(readFileSync(cfg, 'utf8')) as { politeness: Record<string, unknown> };
  c.politeness.maxLoadAvg = 4;
  writeFileSync(cfg, JSON.stringify(c));
  const rec = newRec();
  let calls = 0;
  const during: (JobStatus['waitingFor'] | undefined)[] = [];
  await runWorker(workerOpts(rec, {
    load: () => {
      calls++;
      if (calls === 3) during.push(job(home, id).waitingFor);
      return calls <= 3 ? 99 : 0;
    },
  }));
  assert.ok(during.length === 1 && during[0], `waited and said so (${calls} load reads)`);
  assert.equal(during[0]!.reason, 'load');
  const s = job(home, id);
  assert.equal(s.state, 'done', JSON.stringify(s.error));
  assert.equal(rec.crawls, 1);
  assert.equal(s.waitingFor ?? null, null);
});

test('host-load timeout fails the queued job before crawling and clears its wait marker', async () => {
  const { home, cfg } = setup({ politeness: { maxLoadAvg: 1, loadWaitSec: 60, maxLoadWaitSec: 0.02 } });
  const id = await add(cfg, ['--max-chunks', '1']);
  const rec = newRec();
  await runWorker(workerOpts(rec, { load: () => 99 }));
  const s = job(home, id);
  assert.equal(s.state, 'failed');
  assert.match(s.error?.message ?? '', /Host load wait timed out.*politeness.maxLoadAvg to 0/);
  assert.equal(s.waitingFor ?? null, null);
  assert.equal(rec.crawls, 0);
  assert.equal(existsSync(LOCK), false);
});

// ---------- B-1 ----------

test('review B-1: one "signed out: unverified" stop right after a sign-in signs in again once and goes on; the job is not failed', async () => {
  const { home, cfg } = setup({ signIn: {} });
  const id = await add(cfg, ['--max-chunks', '3']);
  const rec = newRec();
  await runWorker(workerOpts(rec, { signIn: okSignIn(rec) }, (n) => (n === 0 ? { stopReason: 'signed out: unverified: Clerk did not load within 2 s (a busy host)' } : {})));
  assert.deepEqual(rec.events.filter((e) => e !== 'version'), ['sign-in', 'crawl', 'sign-in', 'crawl', 'crawl'], `${rec.events.join(' ')}\n${logOf(id).join('\n')}`);
  const s = job(home, id);
  assert.equal(s.state, 'done', JSON.stringify(s.error));
  assert.equal(s.unverifiedStops, 0, 'the run of unverified stops is over');
  assert.ok(logOf(id).some((l) => /stopped unverified in a chunk that began with a fresh sign-in .*signs in again first, once/.test(l)), logOf(id).join('\n'));
});

test('review B-1: a second unverified stop in a row fails the job; a real sign-out right after a fresh sign-in still fails it at once', async () => {
  {
    const { home, cfg } = setup({ signIn: {} });
    const id = await add(cfg);
    const rec = newRec();
    await runWorker(workerOpts(rec, { signIn: okSignIn(rec) }, () => ({ stopReason: 'signed out: unverified: Clerk did not load within 2 s' })));
    assert.deepEqual(rec.events.filter((e) => e !== 'version'), ['sign-in', 'crawl', 'sign-in', 'crawl'], `${rec.events.join(' ')}\n${logOf(id).join('\n')}`);
    const s = job(home, id);
    assert.equal(s.state, 'failed');
    assert.match(s.error?.message ?? '', /^member desktop was stopped unverified 2 times in a row, the last in a chunk that began with a fresh sign-in \(signed out: unverified: /);
  }
  {
    const { home, cfg } = setup({ signIn: {} });
    const id = await add(cfg);
    const rec = newRec();
    await runWorker(workerOpts(rec, { signIn: okSignIn(rec) }, () => ({ stopReason: 'signed out: Clerk loaded and reports no user' })));
    assert.deepEqual(rec.events.filter((e) => e !== 'version'), ['sign-in', 'crawl'], `${rec.events.join(' ')}\n${logOf(id).join('\n')}`);
    const s = job(home, id);
    assert.equal(s.state, 'failed');
    assert.match(s.error?.message ?? '', /^member desktop was signed out in a chunk that began with a fresh sign-in \(signed out: Clerk loaded/);
  }
});

// ---------- B-2 ----------

test('review B-2: a sign-in that fails for a reason other than a refusal backs off and is tried again (waitingFor sign-in); the chunk then runs', async () => {
  for (const err of [new Error('page.goto: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:9/g/sign-in'), new Error('sign-in did not finish within role.signIn.totalTimeoutMs (60000 ms)'), new ClerkKeyUnreachable('no Clerk key page answered on http://127.0.0.1:9')]) {
    const { home, cfg } = setup({ signIn: {} });
    const id = await add(cfg, ['--max-chunks', '1']);
    const rec = newRec();
    const during: (JobStatus['waitingFor'] | undefined)[] = [];
    let tries = 0;
    await runWorker(workerOpts(rec, {
      signIn: async (c) => {
        tries++;
        if (tries > 1) during.push(job(home, id).waitingFor);
        if (tries <= 2) {
          rec.events.push('sign-in failed');
          throw err;
        }
        return okSignIn(rec)(c);
      },
    }));
    assert.deepEqual(rec.events.filter((e) => e !== 'version'), ['sign-in failed', 'sign-in failed', 'sign-in', 'crawl'], `${err.message}: ${rec.events.join(' ')}\n${logOf(id).join('\n')}`);
    assert.equal(during[0]?.reason, 'sign-in');
    assert.equal(during[0]?.member, 'desktop');
    assert.equal(during[1]?.since, during[0]?.since);
    const s = job(home, id);
    assert.equal(s.state, 'done', JSON.stringify(s.error));
    assert.equal(s.backoff ?? null, null, 'the run of failed sign-ins is over');
    assert.ok(logOf(id).some((l) => l.endsWith(' sign-in: worked after 2 failed tries in a row')), logOf(id).join('\n'));
  }
});

test('review B-2: the renewal of an old session is retried the same way; failing past the limit fails with sign-in-failed; a refusal still fails at once', async () => {
  {
    // An old session (maxAgeSec 60, the file two minutes old): renewed before the chunk, and its failure waits.
    const { home, cfg, state } = setup({ signIn: { maxAgeSec: 60 }, queue: { appVersionUnknownLimitSec: 1 } });
    writeSession(state);
    const old = (Date.now() - 120_000) / 1000;
    utimesSync(state, old, old);
    const id = await add(cfg);
    const rec = newRec();
    await runWorker(workerOpts(rec, {
      stallBackoffMs: 200,
      signIn: async () => {
        rec.events.push('sign-in failed');
        throw new Error('page.goto: net::ERR_CONNECTION_REFUSED');
      },
    }));
    assert.ok(rec.events.filter((e) => e === 'sign-in failed').length >= 2, `tried again: ${rec.events.join(' ')}\n${logOf(id).join('\n')}`);
    assert.ok(!rec.events.includes('crawl'), 'never crawled on the old session');
    const s = job(home, id);
    assert.equal(s.state, 'failed');
    assert.equal(s.error?.code, 'sign-in-failed', 'its own code (review F3)');
    assert.match(s.error?.message ?? '', /^sign-in before the chunk failed \d+ times in a row since .*queue\.appVersionUnknownLimitSec is 1\), so the next chunk did not run\. Last: page\.goto: net::ERR_CONNECTION_REFUSED$/);
  }
  for (const err of [new AuthRefused('sign-in refused: Clerk key pk_live_… is not a development instance'), Object.assign(new Error('user is not a test user'), { refused: true })]) {
    const { home, cfg } = setup({ signIn: {} });
    const id = await add(cfg);
    const rec = newRec();
    await runWorker(workerOpts(rec, {
      signIn: async () => {
        rec.events.push('sign-in');
        throw err;
      },
    }));
    assert.deepEqual(rec.events, ['sign-in'], 'no retry, no version probe, no chunk');
    const s = job(home, id);
    assert.equal(s.state, 'failed');
    assert.equal(s.error?.code, 'invalid-config');
    assert.equal(s.error?.message, `sign-in before the chunk failed: ${err.message}`);
  }
});

// ---------- B-4 ----------

test('review B-4: when the queue\'s own sign-in timeout fires, the sign-in gets a short wait to end, then its browser is killed by pid before the lock is released', async () => {
  const { home, cfg } = setup({ signIn: { totalTimeoutMs: 1000 } });
  const id = await add(cfg);
  const rec = newRec();
  // The "browser": a child of this process leading its own process group, as a launched browser is.
  const child = spawn('sleep', ['600'], { detached: true, stdio: 'ignore' });
  const pid = child.pid!;
  // Never left behind, even when the test itself is cut short.
  const reap = (): void => { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } };
  process.once('exit', reap);
  const exited = new Promise<void>((r) => child.once('exit', () => r()));
  let lockAtKill: boolean | null = null;
  try {
    await runWorker(workerOpts(rec, {
      maxCycles: 1,
      signInMarginMs: 200,
      signInCleanupWaitMs: 600,
      signIn: async (_c, o) => {
        rec.events.push('sign-in');
        o.onBrowserPid?.(pid);
        // Ignores its abort and never ends: a cleanup that hangs.
        await exited;
        lockAtKill = existsSync(LOCK);
        return new Promise(() => {});
      },
    }));
    await Promise.race([exited, new Promise((r) => setTimeout(r, 5000))]);
    assert.equal(child.exitCode !== null || child.signalCode !== null, true, 'the browser process was killed');
    assert.equal(child.signalCode, 'SIGKILL');
    assert.equal(lockAtKill, true, 'killed while the cycle still held the crawl lock');
    assert.equal(existsSync(LOCK), false, 'the lock is released after');
    assert.ok(logOf(id).some((l) => l.endsWith(` sign-in: it did not end 1 s after it was aborted; its browser process ${pid} was killed and is gone`)), logOf(id).join('\n'));
    const s = job(home, id);
    // Not a refusal (review B-2): the job waits and tries again.
    assert.equal(s.state, 'queued');
    assert.equal(s.waitingFor?.reason, 'sign-in');
    assert.ok(!rec.events.includes('crawl'));
  } finally {
    if (child.exitCode === null && child.signalCode === null) reap();
    process.removeListener('exit', reap);
  }
});

// ---------- Review round 1 regressions (findings 1–5) ----------

async function startRobotsServer(): Promise<{
  base: string;
  state: { robots: '503' | 'disallow' | 'allow'; signInHits: number };
  close(): Promise<void>;
}> {
  const pk = 'pk_test_' + Buffer.from('fake-app.clerk.accounts.dev$').toString('base64');
  const state = { robots: '503' as '503' | 'disallow' | 'allow', signInHits: 0 };
  const server: Server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
    if (path === '/robots.txt') {
      if (state.robots === '503') {
        res.writeHead(503, { 'content-type': 'text/plain' });
        res.end('Service Unavailable');
        return;
      }
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end(state.robots === 'disallow' ? 'User-agent: *\nDisallow: /\n' : 'User-agent: *\nAllow: /\n');
      return;
    }
    if (path === '/g/sign-in') {
      state.signInHits++;
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><script data-clerk-publishable-key="${pk}"></script>`);
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><h1>ok</h1>');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const { port } = server.address() as AddressInfo;
  return {
    base: `http://127.0.0.1:${port}`,
    state,
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

test('review round 1, finding 1: a load-only cycle with --max-chunks 1 does not consume the chunk and re-queues until a real chunk runs', async () => {
  {
    const { home, cfg } = setup({ politeness: { maxLoadAvg: 1 } });
    const id = await add(cfg, ['--max-chunks', '1']);
    const rec = newRec();
    // Cycle 0: zero progress, paused for ~119 s of a 120 s session -> load-only cycle.
    await runWorker(workerOpts(rec, { maxCycles: 1, load: () => 0 }, () => ({ addStates: 0, startedAtOffsetMs: 120_000, stopReason: 'session limit 120s reached' })));
    const mid = job(home, id);
    assert.equal(mid.state, 'queued', `load-only cycle must not finish done: ${JSON.stringify(mid)}`);
    assert.equal(mid.chunksRun, 0, 'load-only cycle refunded its chunk');
    assert.equal(mid.waitingFor?.reason, 'load');
    assert.equal(mid.backoff?.loadWaits, 1);
    // Cycle 1: host is quiet and the real chunk adds 1 state -> now finishes done with 1 chunk.
    await runWorker(workerOpts(rec, { load: () => 0 }, () => ({ addStates: 1 })));
    const fin = job(home, id);
    assert.equal(fin.state, 'done', JSON.stringify(fin.error));
    assert.equal(fin.exitCode, 0);
    assert.equal(fin.chunksRun, 1);
    assert.equal(rec.crawls, 2);
  }
  {
    // Negative control: a non-load 0-progress cycle with --max-chunks 1 still consumes its 1 chunk.
    const { home, cfg } = setup({ politeness: { maxLoadAvg: 100 } });
    const id = await add(cfg, ['--max-chunks', '1']);
    const rec = newRec();
    await runWorker(workerOpts(rec, { load: () => 0 }, () => ({ addStates: 0, startedAtOffsetMs: 1000, stopReason: 'session limit 120s reached' })));
    const fin = job(home, id);
    assert.equal(fin.state, 'done');
    assert.equal(fin.chunksRun, 1);
  }
});

test('review round 1, finding 2: robots.txt 503 retries fail-closed in real sign-in (not invalid-config); Disallow refuses at once; auth wrapper keeps deterministic ProbeRefusedError', async () => {
  const srv = await startRobotsServer();
  try {
    // 1. robots.txt 503 -> fail-closed (0 hits to /g/sign-in) and retried until sign-in-failed (not invalid-config).
    srv.state.robots = '503';
    srv.state.signInHits = 0;
    {
      const { home, cfg } = setup({
        startUrl: `${srv.base}/g/`,
        signIn: { signInPath: '/g/sign-in', allowedOrigins: [srv.base], totalTimeoutMs: 5_000 },
        queue: { appVersionUnknownLimitSec: 1 },
      });
      const id = await add(cfg);
      const rec = newRec();
      await runWorker(workerOpts(rec, {
        stallBackoffMs: 100,
        signIn: (c, o) => signInTestUser(c, o),
      }));
      assert.equal(srv.state.signInHits, 0, 'robots.txt 503 stays fail-closed: zero requests to /g/sign-in');
      const s = job(home, id);
      assert.equal(s.state, 'failed');
      assert.equal(s.error?.code, 'sign-in-failed', JSON.stringify(s.error));
      assert.ok((s.backoff?.signInWaits ?? 0) >= 2, `retried on 503: ${JSON.stringify(s.backoff)}`);
      assert.ok(!rec.events.includes('crawl'));
    }

    // 2. robots.txt 200 Disallow: / -> fail-closed and immediate invalid-config refusal (no retry).
    srv.state.robots = 'disallow';
    srv.state.signInHits = 0;
    {
      const { home, cfg } = setup({
        startUrl: `${srv.base}/g/`,
        signIn: { signInPath: '/g/sign-in', allowedOrigins: [srv.base], totalTimeoutMs: 5_000 },
        queue: { appVersionUnknownLimitSec: 5 },
      });
      const id = await add(cfg);
      const rec = newRec();
      await runWorker(workerOpts(rec, {
        stallBackoffMs: 100,
        signIn: (c, o) => signInTestUser(c, o),
      }));
      assert.equal(srv.state.signInHits, 0, 'robots.txt Disallow stays fail-closed');
      const s = job(home, id);
      assert.equal(s.state, 'failed');
      assert.equal(s.error?.code, 'invalid-config', JSON.stringify(s.error));
      assert.equal(s.cycle, 0, 'refused on the first cycle with no retries');
    }

    // 3. After discovery succeeds, deterministic ProbeRefusedError inside signInTestUser stays refused: true -> invalid-config.
    srv.state.robots = 'allow';
    for (const kind of ['robots', 'origin', 'blocked'] as const) {
      const { home, cfg } = setup({
        startUrl: `${srv.base}/g/`,
        signIn: { signInPath: '/g/sign-in', allowedOrigins: [srv.base], totalTimeoutMs: 5_000 },
      });
      const id = await add(cfg);
      const rec = newRec();
      let wrappedErr: unknown = null;
      let probeCalled = 0;
      await runWorker(workerOpts(rec, {
        stallBackoffMs: 100,
        signIn: async (c, o) => {
          try {
            return await signInTestUser(c, {
              ...o,
              openProbe: async () => { probeCalled++; throw new ProbeRefusedError(kind, `${srv.base}/g/sign-in`, `deterministic ${kind} refusal`); },
            });
          } catch (e) {
            wrappedErr = e;
            throw e;
          }
        },
      }));
      assert.equal(probeCalled, 1, `openProbe was reached for ${kind}`);
      assert.equal(signInRefused(wrappedErr), true, `signInTestUser wrapper preserves ${kind} refusal`);
      const s = job(home, id);
      assert.equal(s.state, 'failed');
      assert.equal(s.error?.code, 'invalid-config', JSON.stringify(s.error));
      assert.equal(s.cycle, 0);
    }

    // 4. After discovery succeeds, transient ProbeRefusedError('unreachable') stays retryable -> sign-in-failed.
    {
      const { home, cfg } = setup({
        startUrl: `${srv.base}/g/`,
        signIn: { signInPath: '/g/sign-in', allowedOrigins: [srv.base], totalTimeoutMs: 5_000 },
        queue: { appVersionUnknownLimitSec: 1 },
      });
      const id = await add(cfg);
      const rec = newRec();
      let wrappedErr: unknown = null;
      await runWorker(workerOpts(rec, {
        stallBackoffMs: 100,
        signIn: async (c, o) => {
          try {
            return await signInTestUser(c, {
              ...o,
              openProbe: async () => { throw new ProbeRefusedError('unreachable', `${srv.base}/g/sign-in`, 'robots.txt answered 503'); },
            });
          } catch (e) {
            wrappedErr = e;
            throw e;
          }
        },
      }));
      assert.equal(signInRefused(wrappedErr), false, 'unreachable ProbeRefusedError stays retryable');
      const s = job(home, id);
      assert.equal(s.state, 'failed');
      assert.equal(s.error?.code, 'sign-in-failed', JSON.stringify(s.error));
      assert.ok((s.backoff?.signInWaits ?? 0) >= 2);
    }
  } finally {
    await srv.close();
  }
});

test('review round 1, finding 3: cancel sentinel during sign-in (default 5 s heartbeat), right after sign-in, and before finalize always ends cancelled', async () => {
  // Cancellation after acquiring the crawl lock and before the first sign-in.
  {
    const { home, cfg } = setup({ signIn: {} });
    const id = await add(cfg);
    const rec = newRec();
    await runWorker(workerOpts(rec, {
      log: (line) => {
        if (line === `job ${id}: cycle 0`) cancelJob(job(home, id));
      },
      signIn: okSignIn(rec),
    }));
    assert.deepEqual(rec.events, []);
    assert.equal(job(home, id).state, 'cancelled');
  }

  // Cancel written 50 ms into a slow sign-in while heartbeatMs stays at its 5000 ms default.
  {
    const { home, cfg } = setup({ signIn: {} });
    const id = await add(cfg);
    const rec = newRec();
    let abortedAfterMs = -1;
    await runWorker(workerOpts(rec, {
      signIn: async (_c, o) => {
        rec.events.push('sign-in');
        const t0 = Date.now();
        const cancelTimer = setTimeout(() => { cancelJob(job(home, id)); }, 50);
        try {
          await new Promise<void>((resolve) => {
            const slow = setTimeout(resolve, 350);
            const onAbort = (): void => {
              clearTimeout(slow);
              abortedAfterMs = Date.now() - t0;
              resolve();
            };
            if (o.signal?.aborted) onAbort();
            else o.signal?.addEventListener('abort', onAbort, { once: true });
          });
        } finally {
          clearTimeout(cancelTimer);
        }
        return { storageState: _c.role.storageState, created: false };
      },
    }));
    assert.ok(abortedAfterMs >= 0 && abortedAfterMs < 2_000, `sign-in poll observed cancel sentinel before 5 s heartbeat (abortedAfterMs=${abortedAfterMs})`);
    assert.deepEqual(rec.events, ['sign-in'], `no version probe or crawl after cancel: ${rec.events.join(' ')}`);
    const s = job(home, id);
    assert.equal(s.state, 'cancelled', JSON.stringify(s));
    assert.equal(s.error?.code, 'cancelled');
    assert.equal(s.cancelRequested, true);
    assert.equal(s.waitingFor ?? null, null);
  }

  // 2. Cancel arrives right as a fast sign-in completes (before the 250 ms poll ticks).
  {
    const { home, cfg } = setup({ signIn: {} });
    const id = await add(cfg);
    const rec = newRec();
    await runWorker(workerOpts(rec, {
      signIn: async (c) => {
        rec.events.push('sign-in');
        await new Promise((r) => setTimeout(r, 40));
        cancelJob(job(home, id));
        writeSession(c.role.storageState!);
        return { storageState: c.role.storageState, created: false };
      },
    }));
    assert.deepEqual(rec.events, ['sign-in'], `post-sign-in recheck prevented probe and crawl: ${rec.events.join(' ')}`);
    const s = job(home, id);
    assert.equal(s.state, 'cancelled', JSON.stringify(s));
    assert.equal(s.cancelRequested, true);
    assert.ok(s.signInUnused, 'the sign-in that completed is still remembered as unused');
  }

  // 3. Cancel arrives right before a crawl cycle finalizes -> ends cancelled, never done with cancelRequested: true.
  {
    const { home, cfg } = setup();
    const id = await add(cfg, ['--max-chunks', '1']);
    const rec = newRec();
    await runWorker(workerOpts(rec, {
      acquire: (path, info) => {
        const lock = acquireLockHandle(path, info);
        return { path: lock.path, release: () => {
          lock.release();
          cancelJob(job(home, id));
        } };
      },
    }));
    const s = job(home, id);
    assert.equal(s.state, 'cancelled', `must end cancelled, not done: ${JSON.stringify(s)}`);
    assert.equal(s.cancelRequested, true);
  }
});

test('review round 1, finding 4: openProbePage awaits one teardown promise across launch and close; signInTestUser keeps the crawl lock until teardown completes', async () => {
  // 1. Abort while browser launch is in flight: openProbePage awaits both launch resolution and the
  //    single close() promise (second close in catch awaits the first rather than skipping it).
  {
    const { cfg: cfgPath } = setup();
    const cfg = buildConfig(JSON.parse(readFileSync(cfgPath, 'utf8')));
    const ac = new AbortController();
    let resolveLaunch!: (b: Browser) => void;
    const launchPromise = new Promise<Browser>((r) => { resolveLaunch = r; });
    let closeCalls = 0;
    let closeDone = false;
    const fakeBrowser = {
      isConnected: () => !closeDone,
      newBrowserCDPSession: async () => { throw new Error('closed'); },
      close: async () => {
        closeCalls++;
        await new Promise((r) => setTimeout(r, 150));
        closeDone = true;
      },
    } as unknown as Browser;

    let started!: () => void;
    const launchStarted = new Promise<void>((resolve) => { started = resolve; });
    const opening = openProbePage(cfg, {
      url: START,
      viewport: { width: 1280, height: 800 },
      signal: ac.signal,
      handleSignals: false,
      launch: () => { started(); return launchPromise; },
    });
    await launchStarted;
    ac.abort();
    resolveLaunch(fakeBrowser);
    await assert.rejects(opening);
    assert.equal(closeDone, true, 'openProbePage did not settle until browser.close() finished');
    assert.equal(closeCalls, 1, 'second close() awaited the single teardown promise instead of double-closing or skipping');
  }

  // 2. signInTestUser awaits openProbe teardown before returning, so runWorker holds the crawl lock throughout.
  const srv = await startRobotsServer();
  srv.state.robots = 'allow';
  try {
    const { cfg } = setup({
      startUrl: `${srv.base}/g/`,
      signIn: { signInPath: '/g/sign-in', allowedOrigins: [srv.base], totalTimeoutMs: 750 },
    });
    await add(cfg);
    const rec = newRec();
    let teardownDone = false;
    let lockDuringTeardown: boolean | null = null;
    await runWorker(workerOpts(rec, {
      maxCycles: 1,
      signInMarginMs: 50,
      signInCleanupWaitMs: 25,
      signIn: (c, o) => signInTestUser(c, {
        ...o,
        openProbe: async (_pc, po) => {
          await new Promise<void>((resolve) => {
            if (po.signal?.aborted) resolve();
            else po.signal?.addEventListener('abort', () => resolve(), { once: true });
          });
          // Simulate slow browser close after abort; lock must remain held until this completes.
          await new Promise((r) => setTimeout(r, 250));
          lockDuringTeardown = existsSync(LOCK);
          teardownDone = true;
          throw new Error('aborted during open');
        },
      }),
    }));
    assert.equal(teardownDone, true, 'signInTestUser waited for openProbe teardown');
    assert.equal(lockDuringTeardown, true, 'crawl lock stayed held while teardown ran');
    assert.equal(existsSync(LOCK), false, 'crawl lock released after teardown');
  } finally {
    await srv.close();
  }
});

test('review round 1, finding 5: sign-in-failed message says the next chunk did not run; legacy backoff.waitingFor falls back in UI and CLI', () => {
  assert.doesNotMatch(ERROR_TEXT['sign-in-failed'].message, /Nothing was crawled/i);
  assert.match(ERROR_TEXT['sign-in-failed'].message, /the next chunk did not run/);

  assert.equal(waitingMessage(null, 'waiting for app version (since 2026-01-01T00:00:00Z)'), 'waiting for app version (since 2026-01-01T00:00:00Z).');
  assert.equal(waitingMessage(null, 'already punctuated.'), 'already punctuated.');
  assert.equal(waitingMessage(null, null), null);
  const structured = waitingMessage({ reason: 'sign-in', since: '2026-01-01T00:00:00Z', member: 'desktop', notBefore: '2026-01-01T00:05:00Z' }, 'legacy text');
  assert.match(structured ?? '', /^Waiting to sign in again/);

  const baseStatus: JobStatus = {
    id: '20261205T000000Z-abcd',
    kind: 'crawl-set-chunk',
    state: 'queued',
    queuedAt: '2026-12-05T00:00:00Z',
    startedAt: null,
    finishedAt: null,
    heartbeatAt: null,
    pid: null,
    cycle: 1,
    chunksRun: 1,
    cancelRequested: false,
    member: null,
    lastRunDir: null,
    checkpointSec: null,
    progress: null,
    error: null,
    exitCode: null,
    backoff: { stalls: 0, notBefore: '2026-12-05T00:05:00Z', waitingFor: 'waiting for host load (legacy)' },
  };
  const legacyLine = entryLine({ status: baseStatus, job: null, problem: null });
  assert.match(legacyLine, /waiting for host load \(legacy\)/);
  const structuredLine = entryLine({
    status: { ...baseStatus, waitingFor: { reason: 'sign-in', since: '2026-12-05T00:00:00Z', member: 'desktop', notBefore: '2026-12-05T00:05:00Z' } },
    job: null,
    problem: null,
  });
  assert.match(structuredLine, /waiting to sign in again/);
  assert.doesNotMatch(structuredLine, /legacy/);
});

// ---------- Review round 2 regressions (N1, N2, N3) ----------

interface Site {
  base: string;
  state: { robots: 'allow' | '503'; hang: RegExp | null };
  /** Page requests (everything but /robots.txt), in order. */
  hits: string[];
  /** Requests left unanswered (`hang`) that the client then gave up. */
  dropped: string[];
  close(): Promise<void>;
}

/** A loopback site: `/` links to `/a` and `/b`; robots.txt allows or answers 503; paths matching `hang` never answer. */
async function startSite(): Promise<Site> {
  const state: Site['state'] = { robots: 'allow', hang: null };
  const hits: string[] = [];
  const dropped: string[] = [];
  const server: Server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
    if (path === '/robots.txt') {
      res.writeHead(state.robots === 'allow' ? 200 : 503, { 'content-type': 'text/plain' });
      res.end(state.robots === 'allow' ? 'User-agent: *\nAllow: /\n' : 'Service Unavailable');
      return;
    }
    hits.push(path);
    if (state.hang?.test(path)) {
      res.on('close', () => dropped.push(path));
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><title>${path}</title><h1>${path}</h1>${path === '/' ? '<a href="/a">A</a> <a href="/b">B</a>' : '<a href="/">Home</a>'}`);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const { port } = server.address() as AddressInfo;
  return {
    base: `http://127.0.0.1:${port}`, state, hits, dropped,
    close: () => new Promise<void>((r) => { server.close(() => r()); server.closeAllConnections(); }),
  };
}

/** The real crawler and, unless `over` replaces it, the real version probe. */
const realWorker = (over: WorkerOptions = {}): WorkerOptions => ({
  acquire: (path?: string, info?: string) => acquireLockHandle(path, info),
  load: () => 0, stallBackoffMs: 50, versionBackoffCapMs: 100, log: () => {}, ...over,
});

/** Chunk 1 of a one-state-per-chunk job on `site`, and what the snapshot holds after it. */
async function firstChunk(site: Site, queue: Record<string, unknown> = {}) {
  const { home, cfg } = setup({ startUrl: `${site.base}/`, queue });
  const id = await add(cfg, ['--chunk-states', '1']);
  await runWorker(realWorker({ maxCycles: 1 }));
  const s = job(home, id);
  assert.equal(s.state, 'queued', JSON.stringify(s));
  const runDir = s.lastRunDir!;
  const read = () => {
    const cp = JSON.parse(readFileSync(join(runDir, 'checkpoint.json'), 'utf8')) as { graph: Graph; frontier: { entries: unknown[] } };
    const sets = join(dirname(runDir), 'sets');
    const set = JSON.parse(readFileSync(join(sets, readdirSync(sets)[0], 'set.json'), 'utf8')) as { members: { status: string }[] };
    return { status: cp.graph.snapshot.status, stopReason: cp.graph.snapshot.stopReason, states: cp.graph.states.length, edges: cp.graph.edges.length, frontier: cp.frontier.entries.length, member: set.members[0].status };
  };
  const before = read();
  assert.ok(before.frontier > 0 && before.status === 'interrupted', JSON.stringify(before));
  /** Makes the run's cached robots.txt answers older than 24 h, as a set resumed the next day has them. */
  const ageRobots = (): void => {
    const file = join(runDir, 'robots.json');
    const cache = JSON.parse(readFileSync(file, 'utf8')) as Record<string, { fetchedAt: number }>;
    for (const e of Object.values(cache)) e.fetchedAt = 0;
    writeFileSync(file, JSON.stringify(cache));
  };
  return { home, id, before, read, ageRobots };
}

test('review round 2, N1: robots.txt answering 503 on a later chunk (cache older than 24 h, or still fresh) makes the job wait; nothing is completed or dropped, and it resumes', { timeout: 300_000 }, async () => {
  const site = await startSite();
  try {
    const { home, id, before, read, ageRobots } = await firstChunk(site);
    for (const [n, age] of [[1, false], [2, true]] as const) {
      if (age) ageRobots();
      site.state.robots = '503';
      site.hits.length = 0;
      await runWorker(realWorker({ maxCycles: 1 }));
      const s = job(home, id);
      assert.equal(s.state, 'queued', JSON.stringify(s));
      assert.equal(s.waitingFor?.reason, 'version');
      assert.equal(s.backoff?.versionWaits, n);
      assert.equal(s.chunksRun, 1, 'a wait is not a chunk');
      assert.deepEqual(site.hits, [], 'no page is requested while robots.txt cannot be read, cached allow or not');
      assert.deepEqual(read(), before, 'the snapshot is untouched');
    }
    site.state.robots = 'allow';
    await runWorker(realWorker());
    const fin = job(home, id);
    assert.equal(fin.state, 'done', JSON.stringify(fin.error));
    const after = read();
    assert.deepEqual([after.status, after.member, after.states, after.frontier], ['complete', 'complete', 3, 0], JSON.stringify(after));
  } finally {
    await site.close();
  }
});

test('review round 2, N1: robots.txt failing between the probe and the crawler\'s own fetch stops the session resumable; the job waits, and fails app-unreachable at the limit with the frontier kept', { timeout: 300_000 }, async () => {
  const site = await startSite();
  try {
    const { home, id, before, read, ageRobots } = await firstChunk(site, { appVersionUnknownLimitSec: 4 });
    ageRobots();
    site.state.robots = '503';
    site.hits.length = 0;
    const probeWorked = realWorker({ detectAppVersion: async () => null });
    await runWorker({ ...probeWorked, maxCycles: 1 });
    const s = job(home, id);
    assert.equal(s.state, 'queued', JSON.stringify(s));
    assert.equal(s.waitingFor?.reason, 'version');
    assert.equal(s.chunksRun, 1);
    const kept = (): void => {
      const now = read();
      assert.deepEqual([now.status, now.member, now.states, now.edges, now.frontier], ['interrupted', 'interrupted', before.states, before.edges, before.frontier], JSON.stringify(now));
      assert.match(now.stopReason ?? '', /^robots unavailable: /);
    };
    kept();
    // The wait is counted across cycles, though each one's probe worked.
    await runWorker(probeWorked);
    const fin = job(home, id);
    assert.equal(fin.state, 'failed', JSON.stringify(fin));
    assert.equal(fin.error?.code, 'app-unreachable', JSON.stringify(fin.error));
    assert.ok((fin.backoff?.versionWaits ?? 0) >= 2);
    kept();
    assert.deepEqual(site.hits, [], 'no page was requested');
  } finally {
    await site.close();
  }
});

test('review round 2, N2: a cancel during Clerk key discovery, in the version probe or in the sign-in, aborts the pending request and tries no further key path', { timeout: 120_000 }, async () => {
  const site = await startSite();
  site.state.hang = /^\/k[123]$/;
  try {
    for (const signedIn of [false, true]) {
      site.hits.length = 0;
      site.dropped.length = 0;
      const { home, cfg } = setup({ startUrl: `${site.base}/`, politeness: { navigationTimeoutMs: 20_000 }, ...(signedIn ? { signIn: { signInPath: '/k1', timeoutMs: 20_000 } } : {}) });
      const raw = JSON.parse(readFileSync(cfg, 'utf8')) as Record<string, unknown>;
      writeFileSync(cfg, JSON.stringify({ ...raw, safety: { clerkDevHandshake: { keyPaths: ['/k1', '/k2', '/k3'] } } }));
      const id = await add(cfg);
      let cancelledAt = 0;
      const watch = setInterval(() => {
        if (cancelledAt === 0 && site.hits.length > 0) {
          cancelledAt = Date.now();
          cancelJob(job(home, id));
        }
      }, 50);
      try {
        await runWorker(realWorker({ maxCycles: 1, ...(signedIn ? { signIn: signInTestUser } : {}) }));
      } finally {
        clearInterval(watch);
      }
      const tookMs = Date.now() - cancelledAt;
      assert.ok(cancelledAt > 0 && tookMs < 6_000, `signed in ${signedIn}: the cycle ended ${tookMs} ms after the cancel`);
      assert.equal(job(home, id).state, 'cancelled');
      await new Promise((r) => setTimeout(r, 500));
      assert.deepEqual(site.hits, ['/k1'], `signed in ${signedIn}: no further key path after the cancel`);
      assert.deepEqual(site.dropped, ['/k1'], `signed in ${signedIn}: the pending request was aborted`);
      assert.equal(existsSync(LOCK), false);
    }
  } finally {
    await site.close();
  }
});

/** A stand-in browser: a child of this process leading its own process group, as a launched browser is. */
function fakeBrowser() {
  const child = spawn('sleep', ['600'], { detached: true, stdio: 'ignore' });
  const reap = (): void => { try { process.kill(child.pid!, 'SIGKILL'); } catch { /* gone */ } };
  process.once('exit', reap);
  const exited = new Promise<void>((r) => child.once('exit', () => r()));
  return {
    pid: child.pid!, child,
    async killed(): Promise<void> {
      await Promise.race([exited, new Promise((r) => setTimeout(r, 5000).unref())]);
      assert.equal(child.signalCode, 'SIGKILL', `browser stand-in ${child.pid} was killed`);
    },
    done(): void { reap(); process.removeListener('exit', reap); },
  };
}

const never = <T>(): Promise<T> => new Promise<T>(() => {});

test('review round 2, N3: a sign-in cleanup that never settles is bounded: the browser is killed by its pid and the lock is freed, after the outer timeout and after a cancel', { timeout: 120_000 }, async () => {
  const srv = await startRobotsServer();
  srv.state.robots = 'allow';
  try {
    // 1. The reviewer's stub: neither the sign-in nor its registered cleanup ever settles.
    // 2. The real signInTestUser over an open that never settles, even once aborted: the queue's outer timeout.
    // 3. The same, cancelled long before any outer timeout: the sign-in's own last-resort bound ends it.
    for (const kind of ['stub', 'outer-timeout', 'cancel'] as const) {
      const browser = fakeBrowser();
      try {
        const { home, cfg } = setup({ startUrl: `${srv.base}/g/`, signIn: { signInPath: '/g/sign-in', allowedOrigins: [srv.base], totalTimeoutMs: kind === 'cancel' ? 60_000 : 750 } });
        const id = await add(cfg);
        const rec = newRec();
        let lockDuringSignIn: boolean | null = null;
        const hung = (report: ((pid: number) => void) | undefined): void => {
          report?.(browser.pid);
          lockDuringSignIn = existsSync(LOCK);
          if (kind === 'cancel') setTimeout(() => cancelJob(job(home, id)), 100);
        };
        const t0 = Date.now();
        await runWorker(workerOpts(rec, {
          maxCycles: 1, signInMarginMs: 100, signInCleanupWaitMs: 100, signInTeardownWaitMs: 400,
          signIn: kind === 'stub'
            ? async (_c, o) => { hung(o.onBrowserPid); o.onBrowserCleanup?.(() => never()); return never(); }
            : (c, o) => signInTestUser(c, { ...o, teardownLimitMs: kind === 'cancel' ? 400 : 60_000, openProbe: async (_pc, po) => { hung(po.onBrowserPid); return never(); } }),
        }));
        assert.ok(Date.now() - t0 < 20_000, `${kind}: the cycle ended`);
        assert.equal(lockDuringSignIn, true);
        assert.equal(existsSync(LOCK), false, `${kind}: the lock is freed`);
        await browser.killed();
        assert.equal(job(home, id).state, kind === 'cancel' ? 'cancelled' : 'queued', `${kind}: ${JSON.stringify(job(home, id))}`);
        if (kind !== 'cancel') assert.equal(job(home, id).waitingFor?.reason, 'sign-in');
      } finally {
        browser.done();
      }
    }
    // No pid reported: nothing to kill, said so, and the lock is still freed.
    const { cfg } = setup({ signIn: { totalTimeoutMs: 500 } });
    const id = await add(cfg);
    await runWorker(workerOpts(newRec(), {
      maxCycles: 1, signInMarginMs: 50, signInCleanupWaitMs: 50, signInTeardownWaitMs: 200,
      signIn: async (_c, o) => { o.onBrowserCleanup?.(() => never()); return never(); },
    }));
    assert.equal(existsSync(LOCK), false);
    assert.ok(logOf(id).some((l) => l.includes('it reported no browser process to kill')), logOf(id).join('\n'));
    assert.ok(logOf(id).some((l) => l.includes('probe browser: its cleanup did not end within 0.2 s, and no browser process id was reported to kill')), logOf(id).join('\n'));
  } finally {
    await srv.close();
  }
});

test('review round 2, N3: the version probe\'s own wait for a browser that never opens is bounded too, and kills it by its pid', { timeout: 60_000 }, async () => {
  const { cfg: path } = setup();
  const cfg = buildConfig(JSON.parse(readFileSync(path, 'utf8')));
  const browser = fakeBrowser();
  const lines: string[] = [];
  try {
    const t0 = Date.now();
    await assert.rejects(
      probeAppVersion(cfg, { width: 1280, height: 800 }, (m) => lines.push(m), () => false, {
        stepMs: 200, teardownMs: 300, open: async (_c, o) => { o.onBrowserPid?.(browser.pid); return never(); },
      }),
      ProbeCutError,
    );
    assert.ok(Date.now() - t0 < 10_000);
    await browser.killed();
    assert.ok(lines.some((l) => l.includes(`its browser process ${browser.pid} was killed and is gone`)), lines.join('\n'));
  } finally {
    browser.done();
  }
});
