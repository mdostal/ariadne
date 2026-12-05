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
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import type { CrawlConfig } from '../src/config.ts';
import type { CrawlOptions, CrawlResult } from '../src/crawler.ts';
import { AuthRefused, ClerkKeyUnreachable } from '../src/clerk.ts';
import { ProbeRefusedError } from '../src/crawl/probe-browser.ts';
import { listQueue, runWorker, waitingText, type WorkerOptions } from '../src/crawl/queue.ts';
import { entryLine, queueAdd } from '../src/cli/queue.ts';
import { jobLogPath, type JobStatus } from '../src/jobs.ts';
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
function setup(o: { signIn?: Record<string, unknown>; queue?: Record<string, unknown> } = {}): Setup {
  const home = tmp('home');
  process.env.ARIADNE_HOME = home;
  const out = tmp('runs');
  const cfg = join(tmp('cfg'), 'fake.json');
  writeFileSync(cfg, JSON.stringify({
    target: 'fake',
    startUrl: START,
    outDir: out,
    ...(o.signIn ? { role: { name: 'trial', storageState: '$ARIADNE_HOME/auth/trial.json', signIn: { email: 'ariadne-trial+clerk_test@flayr.social', allowedOrigins: [new URL(START).origin], maxAgeSec: 3600, ...o.signIn } } } : {}),
    politeness: { actionDelayMs: 250, settleTimeoutMs: 800, navigationTimeoutMs: 10_000, maxLoadAvg: 0, loadWaitSec: 1 },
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
interface Chunk { stopReason?: string }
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
    const states = Array.from({ length: before + 1 }, (_, i) => ({ id: `${i}`.padStart(16, '0'), route: `/g/${i}`, url: `${START}${i}`, screenshot: null }));
    writeFileSync(join(runDir, 'states.json'), String(states.length));
    const stopReason = c.stopReason ?? CHUNK_END;
    const snapshot = { id: basename(runDir), status: 'interrupted', stopReason, stats: { checkpointSec: 0, elapsedSec: 1, pageTimeouts: 0 } };
    const graph = { snapshot, states, edges: [] } as unknown as Graph;
    writeFileSync(join(runDir, 'checkpoint.json'), JSON.stringify({ checkpointVersion: 2, mode: 'full', phase: null, graph, chunk: { completed: 0, startedAt: new Date(Date.now() - 1000).toISOString(), usage: { timeSec: 1 } }, frontier: { entries: [], nextSeq: 1, seenRouteTemplates: [] } }));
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
    assert.match(s.error?.message ?? '', /^sign-in before the chunk failed \d+ times in a row since .*queue\.appVersionUnknownLimitSec is 1\), so no chunk ran\. Last: page\.goto: net::ERR_CONNECTION_REFUSED$/);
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
