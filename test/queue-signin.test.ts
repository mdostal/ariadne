// D16 in the run queue: a crawl-set-chunk job of a role that signs in. Before each chunk, under the
// crawl lock the worker already holds, the worker signs the test user in again when the storageState
// is missing or older than role.signIn.maxAgeSec. A failed sign-in fails the cycle and the job with
// the reason (never a hang, never a chunk crawled signed out). A chunk that finds itself signed out
// stops interrupted; the worker drops the stale session file and the next cycle signs in first,
// unless that chunk had just signed in (then the job fails). The fake Clerk app's session cookie
// (test/fixtures/clerk-app.ts) is what the injected sign-in writes; temp ARIADNE_HOME and lock only.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { CrawlConfig } from '../src/config.ts';
import { Crawler, type CrawlOptions, type CrawlResult } from '../src/crawler.ts';
import { AuthRefused } from '../src/clerk.ts';
import { runWorker, type WorkerOptions } from '../src/crawl/queue.ts';
import { queueAdd } from '../src/cli/queue.ts';
import { acquireLockHandle } from '../src/lock.ts';
import { loadJobIn } from '../src/read/queue.ts';
import { startClerkApp, type ClerkApp } from './fixtures/clerk-app.ts';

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
function setup(start: string, maxAgeSec: number): { home: string; out: string; cfg: string; state: string } {
  const home = tmp('home');
  process.env.ARIADNE_HOME = home;
  const out = tmp('runs');
  const origin = new URL(app.url).origin;
  const cfg = join(tmp('cfg'), 'clerk-app.json');
  writeFileSync(cfg, JSON.stringify({
    target: 'clerk-app',
    startUrl: new URL(start, app.url).href,
    outDir: out,
    role: { name: 'trial', storageState: '$ARIADNE_HOME/auth/trial.json', signIn: { email: 'ariadne-trial+clerk_test@flayr.social', allowedOrigins: [origin], maxAgeSec } },
    politeness: { actionDelayMs: 250, settleTimeoutMs: 800, navigationTimeoutMs: 10_000, maxLoadAvg: 0, loadWaitSec: 1 },
    safety: { clerkDevHandshake: { keyPaths: ['/g/sign-in'] } },
    screenshots: false,
    queue: { minFreeBytes: 1024 * 1024 },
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

async function add(cfg: string): Promise<string> {
  const r = await queueAdd(['--config', cfg, '--viewports', 'desktop', '--mode', 'full', '--session-limit', '120', '--repeat', 'until-empty']);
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

test('a sign-in that fails fails the cycle and the job with the reason; nothing is crawled', async () => {
  for (const [err, code] of [[new Error('page.waitForURL: Timeout 60000ms exceeded'), 'internal'], [new AuthRefused('sign-in refused: Clerk key pk_live_… is not a development instance'), 'invalid-config']] as const) {
    const { home, cfg } = setup('/g/', 3600);
    const id = await add(cfg);
    const rec: Rec = { events: [], results: [], lockHeldAtSignIn: [] };
    const hits = app.hits.length;
    await runWorker(workerOpts(rec, async () => {
      rec.events.push('sign-in');
      throw err;
    }));
    assert.deepEqual(rec.events, ['sign-in'], 'no chunk after a failed sign-in');
    assert.equal(app.hits.length, hits, 'the target was not loaded');
    const s = loadJobIn(home, id)!;
    assert.equal(s.state, 'failed');
    assert.equal(s.error?.code, code);
    assert.equal(s.error?.message, `sign-in before the chunk failed: ${err.message}`);
    assert.equal(existsSync(join(home, 'queue', `${id}.json`)), true, 'the job stays listed (failed)');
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
