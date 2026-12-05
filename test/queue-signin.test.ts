// D16 in the run queue: a crawl-set-chunk job of a role that signs in. Before each chunk, under the
// crawl lock the worker already holds, the worker signs the test user in again when the storageState
// is missing or older than role.signIn.maxAgeSec. A refused sign-in fails the job with the reason; any
// other failure backs off and tries again (crawl follow-ups, review B-2), failing at the version-wait
// limit (never a hang, never a chunk crawled signed out). A chunk that finds itself signed out
// stops interrupted; the worker drops the stale session file and the next cycle signs in first,
// unless that chunk had just signed in (then the job fails). The fake Clerk app's session cookie
// (test/fixtures/clerk-app.ts) is what the injected sign-in writes; temp ARIADNE_HOME and lock only.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CrawlConfig } from '../src/config.ts';
import { Crawler, type CrawlOptions, type CrawlResult } from '../src/crawler.ts';
import { AuthRefused } from '../src/clerk.ts';
import { runWorker, type WorkerOptions } from '../src/crawl/queue.ts';
import { queueAdd } from '../src/cli/queue.ts';
import { acquireLockHandle } from '../src/lock.ts';
import { loadJobIn } from '../src/read/queue.ts';
import { startClerkApp, type ClerkApp } from './fixtures/clerk-app.ts';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
let app: ClerkApp;
let LOCK = '';
const made: string[] = [];
const saved = { ARIADNE_LOCK: process.env.ARIADNE_LOCK, ARIADNE_RUNS: process.env.ARIADNE_RUNS, ARIADNE_HOME: process.env.ARIADNE_HOME };
before(async () => {
  app = await startClerkApp();
  LOCK = join(tmp('lock'), 'crawl.lock');
  process.env.ARIADNE_LOCK = LOCK;
  delete process.env.ARIADNE_RUNS;
});
after(async () => {
  await app?.close();
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

function tmp(name: string): string {
  const d = mkdtempSync(join(tmpdir(), `ariadne-qsign-${name}-`));
  made.push(d);
  return d;
}

/** A fresh ARIADNE_HOME, a runs root and a signed-in config file starting at `start`. */
function setup(start: string, maxAgeSec: number, signIn: Record<string, unknown> = {}, queue: Record<string, unknown> = {}): { home: string; out: string; cfg: string; state: string } {
  const home = tmp('home');
  process.env.ARIADNE_HOME = home;
  const out = tmp('runs');
  const origin = new URL(app.url).origin;
  const cfg = join(tmp('cfg'), 'clerk-app.json');
  writeFileSync(cfg, JSON.stringify({
    target: 'clerk-app',
    startUrl: new URL(start, app.url).href,
    outDir: out,
    role: { name: 'trial', storageState: '$ARIADNE_HOME/auth/trial.json', signIn: { email: 'ariadne-trial+clerk_test@flayr.social', allowedOrigins: [origin], maxAgeSec, ...signIn } },
    politeness: { actionDelayMs: 250, settleTimeoutMs: 800, navigationTimeoutMs: 10_000, maxLoadAvg: 0, loadWaitSec: 1 },
    safety: { clerkDevHandshake: { keyPaths: ['/g/sign-in'] } },
    screenshots: false,
    queue: { minFreeBytes: 1024 * 1024, ...queue },
  }));
  return { home, out, cfg, state: join(home, 'auth', 'trial.json') };
}

/** What the real sign-in leaves behind: the session cookie in a 0600 storageState under ARIADNE_HOME/auth. */
function writeSession(path: string): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, JSON.stringify({
    cookies: [{ name: 'fx_session', value: 'user_t', domain: '127.0.0.1', path: '/', expires: -1, httpOnly: false, secure: false, sameSite: 'Lax' }],
    origins: [],
  }), { mode: 0o600 });
}

interface Rec { events: string[]; results: CrawlResult[]; lockHeldAtSignIn: boolean[] }

function workerOpts(rec: Rec, signIn: WorkerOptions['signIn'], wrap?: (o: CrawlOptions) => CrawlOptions): WorkerOptions {
  return {
    deps: {
      crawl: async (o, onCrawler) => {
        rec.events.push('crawl');
        const c = new Crawler(wrap ? wrap(o) : o);
        onCrawler?.({ requestStop: () => c.requestStop() });
        const r = await c.run();
        rec.results.push(r);
        return r;
      },
    },
    acquire: (path?: string, info?: string) => acquireLockHandle(path, info),
    detectAppVersion: async () => 'clerk-1',
    signIn,
    log: () => {},
  };
}

/** A sign-in that writes the session (as signInTestUser does), recording that the crawl lock is held. */
const fakeSignIn = (rec: Rec, state: string) => async (cfg: CrawlConfig): Promise<unknown> => {
  rec.events.push('sign-in');
  rec.lockHeldAtSignIn.push(existsSync(LOCK));
  assert.equal(cfg.role.storageState, state);
  writeSession(state);
  return { storageState: state, created: false };
};

async function add(cfg: string, repeat = 'until-empty'): Promise<string> {
  const r = await queueAdd(['--config', cfg, '--viewports', 'desktop', '--mode', 'full', '--session-limit', '120', '--repeat', repeat]);
  assert.equal(r.exit, 0, JSON.stringify(r.env));
  return r.env.jobId!;
}

test('the first chunk signs in (no storageState yet) under the held lock; a fresh session is not signed in again', async () => {
  const { home, cfg, state } = setup('/g/', 3600);
  const id = await add(cfg);
  const rec: Rec = { events: [], results: [], lockHeldAtSignIn: [] };
  const r = await runWorker(workerOpts(rec, fakeSignIn(rec, state), (o) => ({ ...o, chunkMaxNewStates: 1 })));
  assert.ok(r.cycles.length >= 2, `several chunks (${r.cycles.length})`);
  assert.deepEqual(rec.events.slice(0, 2), ['sign-in', 'crawl']);
  assert.equal(rec.events.filter((e) => e === 'sign-in').length, 1, rec.events.join(' '));
  assert.deepEqual(rec.lockHeldAtSignIn, [true]);
  const s = loadJobIn(home, id)!;
  assert.equal(s.state, 'done', JSON.stringify(s.error));
  // Every chunk crawled signed in: the signed-in home and no signed-out page.
  const all = rec.results.flatMap((x) => x.graph.states);
  assert.ok(all.length >= 3);
  assert.equal(rec.results.at(-1)!.graph.snapshot.signIn?.email, 'ariadne-trial+clerk_test@flayr.social');
  assert.equal(statSync(state).mode & 0o777, 0o600);
});

test('re-sign-in between chunks: a storageState older than role.signIn.maxAgeSec is renewed before the next chunk', async () => {
  const { home, cfg, state } = setup('/g/', 1);
  const id = await add(cfg);
  const rec: Rec = { events: [], results: [], lockHeldAtSignIn: [] };
  // Each chunk records one state and takes well over a second: the session is stale by the next cycle.
  const r = await runWorker(workerOpts(rec, fakeSignIn(rec, state), (o) => ({ ...o, chunkMaxNewStates: 1 })));
  assert.ok(r.cycles.length >= 2);
  const crawls = rec.events.filter((e) => e === 'crawl').length;
  assert.ok(crawls >= 2);
  // sign-in, crawl, sign-in, crawl, ...: before every chunk, never between a sign-in and its chunk.
  assert.deepEqual(rec.events, Array.from({ length: crawls }, () => ['sign-in', 'crawl']).flat());
  assert.ok(rec.lockHeldAtSignIn.every(Boolean));
  assert.equal(loadJobIn(home, id)!.state, 'done');
});

test('a sign-in refused fails the job at once with the reason; one that fails otherwise is tried again and fails at the limit (review B-2); nothing is crawled', async () => {
  {
    const { home, cfg } = setup('/g/', 3600);
    const id = await add(cfg);
    const rec: Rec = { events: [], results: [], lockHeldAtSignIn: [] };
    const hits = app.hits.length;
    const err = new AuthRefused('sign-in refused: Clerk key pk_live_… is not a development instance');
    await runWorker(workerOpts(rec, async () => {
      rec.events.push('sign-in');
      throw err;
    }));
    assert.deepEqual(rec.events, ['sign-in'], 'no retry and no chunk after a refused sign-in');
    assert.equal(app.hits.length, hits, 'the target was not loaded');
    const s = loadJobIn(home, id)!;
    assert.equal(s.state, 'failed');
    assert.equal(s.error?.code, 'invalid-config');
    assert.equal(s.error?.message, `sign-in before the chunk failed: ${err.message}`);
    assert.equal(existsSync(join(home, 'queue', `${id}.json`)), true, 'the job stays listed (failed)');
  }
  {
    // Review B-2: a timeout is no refusal. The job backs off and signs in again, never crawling on a
    // missing session, and fails only at queue.appVersionUnknownLimitSec, with its own code.
    const { home, cfg } = setup('/g/', 3600, {}, { appVersionUnknownLimitSec: 1 });
    const id = await add(cfg);
    const rec: Rec = { events: [], results: [], lockHeldAtSignIn: [] };
    const hits = app.hits.length;
    await runWorker({
      ...workerOpts(rec, async () => {
        rec.events.push('sign-in');
        throw new Error('page.waitForURL: Timeout 60000ms exceeded');
      }),
      stallBackoffMs: 200,
    });
    assert.ok(rec.events.length >= 2 && rec.events.every((e) => e === 'sign-in'), `tried again, never crawled: ${rec.events.join(' ')}`);
    assert.equal(app.hits.length, hits, 'the target was not loaded');
    const s = loadJobIn(home, id)!;
    assert.equal(s.state, 'failed');
    assert.equal(s.error?.code, 'sign-in-failed');
    assert.match(s.error?.message ?? '', /^sign-in before the chunk failed \d+ times in a row since .*, so the next chunk did not run\. Last: page\.waitForURL: Timeout 60000ms exceeded$/);
  }
});

test('a chunk signed out mid-session: the stale session is dropped and the next cycle signs in first; signed out again right after a fresh sign-in fails the job', async () => {
  const { home, cfg, state } = setup('/g-expire/', 3600);
  writeSession(state); // fresh: the first chunk runs without signing in
  const id = await add(cfg);
  const rec: Rec = { events: [], results: [], lockHeldAtSignIn: [] };
  const signIn = fakeSignIn(rec, state);
  await runWorker(workerOpts(rec, async (c) => {
    assert.equal(existsSync(state), false, 'the stale session file was removed before this sign-in');
    return signIn(c);
  }));
  assert.deepEqual(rec.events, ['crawl', 'sign-in', 'crawl']);
  assert.match(rec.results[0].graph.snapshot.stopReason ?? '', /^signed out:/);
  assert.equal(rec.results[0].graph.snapshot.status, 'interrupted');
  const s = loadJobIn(home, id)!;
  assert.equal(s.state, 'failed');
  assert.equal(s.error?.code, 'internal');
  assert.match(s.error?.message ?? '', /^member desktop was signed out in a chunk that began with a fresh sign-in \(signed out: /);
  // No page of the signed-out session was recorded.
  for (const r of rec.results) assert.ok(r.graph.states.every((x) => new URL(x.url).pathname !== '/g-expire/out'));
  assert.ok(JSON.parse(readFileSync(state, 'utf8')).cookies.length === 1);
});

// ---------- review findings 8 and 13; the hang-fix review, point 6 ----------

test('review, finding 13: the real signInTestUser runs inside the worker against the fake Clerk app; the chunk then crawls signed in', { timeout: 180_000 }, async () => {
  const { home, cfg, state } = setup('/g/', 3600);
  const id = await add(cfg);
  const rec: Rec = { events: [], results: [], lockHeldAtSignIn: [] };
  const lines: string[] = [];
  const o = workerOpts(rec, undefined, (c) => ({ ...c, chunkMaxNewStates: 2 }));
  await runWorker({ ...o, log: (m) => lines.push(m), maxCycles: 1 });
  assert.ok(existsSync(state), lines.join('\n'));
  assert.equal(statSync(state).mode & 0o777, 0o600);
  assert.equal(rec.events[0], 'crawl');
  const r = rec.results[0];
  // The chunk ends at its state cap (interrupted, resumable): never signed out, unverified, blocked or off-org.
  assert.doesNotMatch(r.graph.snapshot.stopReason ?? '', /^(signed out|blocked|org guard)/, lines.join('\n'));
  assert.ok(r.graph.states.length >= 1 && r.graph.states.every((x) => x.authCheck?.checked === true && x.authCheck.signedIn === true));
  assert.equal(r.graph.snapshot.signIn?.email, 'ariadne-trial+clerk_test@flayr.social');
  const s = loadJobIn(home, id)!;
  assert.notEqual(s.state, 'failed', JSON.stringify(s.error));
});

test('review, finding 8: under --repeat once, a chunk that stops signed out fails the job (never done/0), and the stale session is removed', async () => {
  const { home, cfg, state } = setup('/g-expire/', 3600);
  writeSession(state);
  const id = await add(cfg, 'once');
  const rec: Rec = { events: [], results: [], lockHeldAtSignIn: [] };
  await runWorker(workerOpts(rec, fakeSignIn(rec, state)));
  assert.deepEqual(rec.events, ['crawl'], 'one cycle, no sign-in');
  assert.match(rec.results[0].graph.snapshot.stopReason ?? '', /^signed out:/);
  const s = loadJobIn(home, id)!;
  assert.equal(s.state, 'failed');
  assert.notEqual(s.exitCode, 0);
  assert.equal(s.error?.code, 'internal');
  assert.match(s.error?.message ?? '', /^member desktop stopped signed out or unverified \(signed out: .*\), and the job runs no further cycle to sign in again$/);
  assert.equal(existsSync(state), false);
});

test('review, finding 1: a chunk stopped "signed out: unverified" is handled as signed out (the next cycle signs in first); a second unverified stop in a row, right after a fresh sign-in, fails the job (review B-1)', { timeout: 120_000 }, async () => {
  const { home, cfg, state } = setup('/g-noclerk/', 3600, { clerkLoadTimeoutMs: 2_000 });
  writeSession(state);
  const id = await add(cfg);
  const rec: Rec = { events: [], results: [], lockHeldAtSignIn: [] };
  await runWorker(workerOpts(rec, fakeSignIn(rec, state)));
  assert.deepEqual(rec.events, ['crawl', 'sign-in', 'crawl']);
  for (const r of rec.results) assert.match(r.graph.snapshot.stopReason ?? '', /^signed out: unverified: no Clerk on the page/);
  const s = loadJobIn(home, id)!;
  assert.equal(s.state, 'failed');
  assert.match(s.error?.message ?? '', /^member desktop was stopped unverified 2 times in a row, the last in a chunk that began with a fresh sign-in \(signed out: unverified: /);
  assert.equal(s.unverifiedStops, 2);
  for (const r of rec.results) assert.ok(r.graph.states.every((x) => new URL(x.url).pathname !== '/g-noclerk/bare'));
});

test('hang-fix review, point 6: a stop already due when the cycle starts never starts a sign-in; the job goes back to queued', async () => {
  const { home, cfg, state } = setup('/g/', 3600);
  const id = await add(cfg);
  const rec: Rec = { events: [], results: [], lockHeldAtSignIn: [] };
  const ac = new AbortController();
  const o = workerOpts(rec, fakeSignIn(rec, state));
  const r = await runWorker({
    ...o,
    signal: ac.signal,
    // The stop arrives while the cycle takes the crawl lock: after the pick, before the sign-in.
    acquire: (path, info) => {
      const h = acquireLockHandle(path, info);
      ac.abort();
      return h;
    },
  });
  assert.equal(r.stopped, true);
  assert.deepEqual(rec.events, [], 'no sign-in, no crawl');
  assert.equal(existsSync(state), false);
  const s = loadJobIn(home, id)!;
  assert.equal(s.state, 'queued', JSON.stringify(s.error));
  assert.equal(s.cycle, 0);
});

/** Live processes descending from `root`, by parent pid. */
function descendantsOf(root: number): number[] {
  const parent = new Map<number, number>();
  for (const n of readdirSync('/proc').filter((x) => /^\d+$/.test(x))) {
    try {
      const raw = readFileSync(`/proc/${n}/stat`, 'utf8');
      const rest = raw.slice(raw.lastIndexOf(')') + 2).split(' ');
      if (rest[0] !== 'Z') parent.set(Number(n), Number(rest[1]));
    } catch {
      /* gone */
    }
  }
  const out: number[] = [];
  const walk = (p: number): void => {
    for (const [c, pp] of parent) if (pp === p) {
      out.push(c);
      walk(c);
    }
  };
  walk(root);
  return out;
}

const alive = (pid: number): boolean => {
  try {
    const st = readFileSync(`/proc/${pid}/stat`, 'utf8');
    return st.slice(st.lastIndexOf(')') + 2)[0] !== 'Z';
  } catch {
    return false;
  }
};

test('hang-fix review, point 6: a real SIGTERM to `queue run` during the sign-in puts the job back to queued (exit 0), writes no session and leaves no browser', { timeout: 180_000 }, async () => {
  const { home, cfg, state } = setup('/g/', 3600, { signInPath: '/slow-sign-in', totalTimeoutMs: 120_000 });
  const id = await add(cfg);
  const e: NodeJS.ProcessEnv = { ...process.env, ARIADNE_HOME: home, ARIADNE_LOCK: LOCK };
  delete e.NODE_TEST_CONTEXT;
  delete e.ARIADNE_RUNS;
  const hits = app.hits.length;
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/cli.ts', 'queue', 'run', '--json'], { cwd: REPO, env: e });
  let out = '';
  let err = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { err += d; });
  const exited = new Promise<number | null>((r) => child.on('exit', (c) => r(c)));
  // The key read is the first GET of /slow-sign-in, the sign-in browser's load the second: the browser runs.
  const deadline = Date.now() + 90_000;
  while (app.hits.slice(hits).filter((h) => h.path === '/slow-sign-in').length < 2) {
    assert.ok(Date.now() < deadline, `the sign-in never loaded its page\n${err}`);
    await new Promise((r) => setTimeout(r, 100));
  }
  const browser = descendantsOf(child.pid!);
  assert.ok(browser.length > 0, 'the sign-in browser is a descendant of the worker');
  assert.equal(loadJobIn(home, id)!.progress?.phase, 'sign-in');
  child.kill('SIGTERM');
  const code = await exited;
  assert.equal(code, 0, `${out}\n${err}`);
  assert.equal(JSON.parse(out.trim()).ok, true, out);
  const t0 = Date.now();
  while (browser.some(alive) && Date.now() - t0 < 10_000) await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(browser.filter(alive), [], 'no browser left behind');
  const s = loadJobIn(home, id)!;
  assert.equal(s.state, 'queued', `${JSON.stringify(s.error)}\n${err}`);
  assert.equal(s.error, null);
  assert.equal(existsSync(state), false, 'no storageState written');
  assert.match(readFileSync(join(home, 'jobs', `${id}.log`), 'utf8'), /sign-in: stopped \(.*\); the job goes back to the queue/);
});

// ---------- the hang fix's "version unknown" wait and the signed-out handling, in one job (rebase) ----------

test('hang-fix rebase, refuse: a signed-out stop, then app versions that cannot be read, then a chunk signed out again on that same session: the waits do not sign in again, and the job fails as right after a fresh sign-in', { timeout: 120_000 }, async () => {
  const { home, cfg, state } = setup('/g-expire/', 3600, {}, { appVersionChange: 'refuse' });
  writeSession(state); // fresh: the first chunk runs without signing in
  const id = await add(cfg);
  const rec: Rec = { events: [], results: [], lockHeldAtSignIn: [] };
  const signIn = fakeSignIn(rec, state);
  // Reading 1 works (the first chunk records clerk-1); readings 2 and 3 fail (the deploy window); then it reads again.
  const readings: string[] = [];
  const o = workerOpts(rec, signIn);
  const r = await runWorker({
    ...o,
    stallBackoffMs: 1,
    detectAppVersion: async () => {
      readings.push(rec.events.join(' '));
      rec.events.push('version');
      if (readings.length === 2 || readings.length === 3) throw new Error('page.goto: net::ERR_CONNECTION_REFUSED');
      return 'clerk-1';
    },
  });
  // Before the rebase fix the session signed in during cycle 2 looked used by cycle 4's chunk (the sign-in
  // was in another cycle): the stale file was dropped, the job signed in and crawled once more, signed out
  // again, and only then failed.
  assert.deepEqual(rec.events, ['version', 'crawl', 'sign-in', 'version', 'version', 'version', 'crawl'], rec.events.join(' '));
  assert.equal(r.cycles.length, 4, JSON.stringify(r.cycles));
  const s = loadJobIn(home, id)!;
  assert.equal(s.state, 'failed');
  assert.match(s.error?.message ?? '', /^member desktop was signed out in a chunk that began with a fresh sign-in \(signed out: /);
  assert.equal(s.signInUnused ?? null, null, 'the session counts as used once its chunk ran');
  assert.equal(s.backoff, null);
  assert.equal(s.appVersion?.members.desktop, 'clerk-1');
});

test('hang-fix rebase, refuse: a version that cannot be read backs off without signing in again, and fails at queue.appVersionUnknownLimitSec; a sign-in refused still fails the job at once', { timeout: 120_000 }, async () => {
  {
    const { home, cfg, state } = setup('/g/', 3600, {}, { appVersionChange: 'refuse', appVersionUnknownLimitSec: 2 });
    const id = await add(cfg);
    const rec: Rec = { events: [], results: [], lockHeldAtSignIn: [] };
    const r = await runWorker({
      ...workerOpts(rec, fakeSignIn(rec, state)),
      stallBackoffMs: 200,
      detectAppVersion: async () => {
        rec.events.push('version');
        throw new Error('page.goto: net::ERR_CONNECTION_REFUSED');
      },
    });
    assert.equal(rec.events[0], 'sign-in');
    assert.equal(rec.events.filter((e) => e === 'sign-in').length, 1, `one sign-in for every wait: ${rec.events.join(' ')}`);
    assert.ok(!rec.events.includes('crawl'), 'nothing was crawled');
    assert.ok(rec.events.filter((e) => e === 'version').length >= 3, rec.events.join(' '));
    assert.equal(r.cycles.length, rec.events.filter((e) => e === 'version').length, 'each reading is one cycle');
    const s = loadJobIn(home, id)!;
    assert.equal(s.state, 'failed');
    assert.match(s.error?.message ?? '', /^start page unreadable: the app version of member desktop could not be read for /);
    assert.equal(s.error?.code, 'app-unreachable');
    assert.ok(s.signInUnused, 'the session no chunk ran on is remembered');
  }
  {
    const { home, cfg } = setup('/g/', 3600, {}, { appVersionChange: 'refuse' });
    const id = await add(cfg);
    const rec: Rec = { events: [], results: [], lockHeldAtSignIn: [] };
    await runWorker({
      ...workerOpts(rec, async () => {
        rec.events.push('sign-in');
        throw new AuthRefused('sign-in refused: the user is not a test user');
      }),
      detectAppVersion: async () => {
        rec.events.push('version');
        return 'clerk-1';
      },
    });
    assert.deepEqual(rec.events, ['sign-in'], 'no version probe and no chunk after a refused sign-in');
    const s = loadJobIn(home, id)!;
    assert.equal(s.state, 'failed');
    assert.equal(s.error?.code, 'invalid-config');
    assert.equal(s.error?.message, 'sign-in before the chunk failed: sign-in refused: the user is not a test user');
  }
});
