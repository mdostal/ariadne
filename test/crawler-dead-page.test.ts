// Dead-page triage (2026-12-03): a page that dies or wedges under the crawler ends the step, never the
// session's life. On flayr a tablet session hung for good: the page's renderer was gone and the crawler
// waited on the screenshot's mask check, a DevTools send that never answers once a renderer is dead
// (every Playwright page call settles then; a CDP session send does not). Nothing else bounded it: not
// the session limit, not a cancel, not SIGTERM. Local fixtures only (test/fixtures/README.md, /v2/stuck/).
// Spec: .pHive/epics/ui-complexity-scoring/specs/triage-crawl-hang-dead-page.feature
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Page } from 'playwright';
import { buildConfig, type CrawlConfig } from '../src/config.ts';
import { Crawler, PAGE_STEP_TIMEOUT_MS, type CrawlOptions } from '../src/crawler.ts';
import { assertResumableCheckpoint, type CheckpointV2 } from '../src/crawl/frontier.ts';
import { isOrphaned, listQueue, runWorker } from '../src/crawl/queue.ts';
import { queueAdd } from '../src/cli/queue.ts';
import { captureState, FULL_PAGE_TEXT_BLOCK_MAX_PX } from '../src/crawl/screenshot.ts';
import { cancelJob, newJobStatus, writeJobStatus, type JobStatus } from '../src/jobs.ts';
import { loadJobIn } from '../src/read/queue.ts';
import type { Graph } from '../src/model.ts';
import { startFixture, type Fixture } from './fixtures/server.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const made: string[] = [];
let fx: Fixture;
const savedEnv = { ARIADNE_LOCK: process.env.ARIADNE_LOCK, ARIADNE_RUNS: process.env.ARIADNE_RUNS, ARIADNE_HOME: process.env.ARIADNE_HOME };

before(async () => {
  fx = await startFixture();
  process.env.ARIADNE_LOCK = join(tmp('lock'), 'crawl.lock'); // never the machine lock
  delete process.env.ARIADNE_RUNS;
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
  const d = mkdtempSync(join(tmpdir(), `ariadne-dead-${name}-`));
  made.push(d);
  return d;
}

function cfgInput(outDir: string, start: string, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    target: 'fixture', startUrl: `${fx.url}${start}`, outDir,
    budget: { maxStates: 30, maxDepth: 4, timeLimitSec: 600, perRouteCap: 6, maxActionsPerState: 40, maxSelectOptions: 2 },
    politeness: { actionDelayMs: 250, settleTimeoutMs: 1000, navigationTimeoutMs: 10_000, maxLoadAvg: 0, loadWaitSec: 1 },
    queue: { minFreeBytes: 1024 * 1024 },
    ...over,
  };
}
const cfgFor = (outDir: string, start: string, over: Record<string, unknown> = {}): CrawlConfig => buildConfig(cfgInput(outDir, start, over) as Parameters<typeof buildConfig>[0]);
/** The hub without the Freezer (never visited): only the kill a test makes goes wrong. */
const calmOnly = { excludeRoutes: ['^/v2/stuck/freezer$'] };

const full = { viewport: 'desktop', mode: 'full', sessionLimitSec: 600 } as const satisfies Partial<CrawlOptions>;
const cpOf = (runDir: string): CheckpointV2 => JSON.parse(readFileSync(join(runDir, 'checkpoint.json'), 'utf8')) as CheckpointV2;
const byRoute = (g: Graph, route: string) => g.states.find((s) => s.route === route);

/** Kills the page's renderer (DevTools Page.crash) and waits for Playwright to report it. Never awaits the send: it never answers. */
async function killRenderer(page: Page): Promise<void> {
  const crashed = page.waitForEvent('crash', { timeout: 10_000 });
  const s = await page.context().newCDPSession(page);
  void s.send('Page.crash').catch(() => {});
  await crashed;
}

/** Resolves when the fixture is asked for `path` (the Freeze button asks for /v2/stuck/froze just before it wedges the page). */
function whenRequested(path: string): Promise<number> {
  return new Promise((r) => {
    const prev = fx.onRequest;
    fx.onRequest = (hit) => {
      if (hit.path === path) {
        fx.onRequest = prev;
        r(Date.now());
      }
      return prev?.(hit);
    };
  });
}

// ---------- a renderer that dies ----------

test('the renderer dies between the shot and the mask check: the state is kept without an image and with a note, and the session completes', { timeout: 180_000 }, async () => {
  const dir = tmp('crash-shot');
  const lines: string[] = [];
  let killed = 0;
  // Before the fix the mask check's DOM.getDocument never answered and this crawl never ended.
  const { graph, runDir } = await new Crawler({
    ...full, config: cfgFor(dir, 'v2/stuck/', calmOnly), log: (m) => lines.push(m),
    testHooks: {
      'capture-after-shot': async (page) => {
        if (killed === 0 && page.url().endsWith('/v2/stuck/calm')) {
          killed++;
          await killRenderer(page);
        }
      },
    },
  }).run();
  const s = graph.snapshot;
  assert.equal(killed, 1);
  assert.equal(s.status, 'complete', `${s.status}: ${s.stopReason}\n${lines.join('\n')}`);
  const calm = byRoute(graph, '/v2/stuck/calm')!;
  assert.ok(calm, 'Calm was recorded');
  assert.equal(calm.screenshot, null);
  assert.match(calm.screenshotNote ?? '', /^the page's renderer died during the (screenshot|mask check)/);
  assert.ok(calm.controls.length > 0, 'what was collected is kept');
  assert.ok(calm.explored, 'Calm itself was explored afterwards, in a fresh page');
  const log = s.stats.pageTimeoutLog ?? [];
  assert.deepEqual(log.map((x) => [x.kind, x.cause, x.stateId]), [['screenshot', 'crashed', calm.id]], JSON.stringify(log));
  assert.ok(lines.some((l) => l.includes('~ fresh page (after a screenshot timeout)')), lines.join('\n'));
  // Every other state got its image, and no file was left for Calm.
  for (const st of graph.states.filter((x) => x.id !== calm.id)) assert.ok(st.screenshot, `${st.route} has an image`);
  assert.ok(!readdirSync(join(runDir, 'screens')).some((f) => f.startsWith(calm.id)), 'no image file for the state without one');
  assert.equal(cpOf(runDir).chunk.completed, 1);
});

test('the renderer dies as an action is about to be performed: the attempt ends like a page timeout, the state is tried again, and the session completes', { timeout: 180_000 }, async () => {
  const dir = tmp('crash-act');
  const lines: string[] = [];
  let killed = 0;
  const { graph } = await new Crawler({
    ...full, config: cfgFor(dir, 'v2/stuck/', calmOnly), log: (m) => lines.push(m),
    testHooks: {
      // The hub's first action (Calm's link; Freezer's is excluded, a blocked edge never pressed).
      'before-perform': async (page) => {
        if (killed === 0 && new URL(page.url()).pathname === '/v2/stuck/') {
          killed++;
          await killRenderer(page);
        }
      },
    },
  }).run();
  const s = graph.snapshot;
  assert.equal(s.status, 'complete', `${s.status}: ${s.stopReason}\n${lines.join('\n')}`);
  const hub = byRoute(graph, '/v2/stuck')!;
  const log = s.stats.pageTimeoutLog ?? [];
  const died = log.filter((x) => x.cause === 'crashed');
  assert.equal(died.length, 1, JSON.stringify(log));
  assert.equal(died[0].kind, 'page');
  assert.equal(killed, 1);
  assert.match(died[0].message, /^the page's renderer died during the /);
  assert.equal(died[0].stateId, hub.id);
  assert.ok(lines.some((l) => /attempt 1 of 3 ended in a page timeout; it stays queued/.test(l)), lines.join('\n'));
  assert.ok(hub.explored, 'the hub was explored on a later attempt');
  assert.ok(byRoute(graph, '/v2/stuck/calm'), 'Calm was still found');
});

// ---------- a step that never settles ----------

test('a page step that never settles is cut off after the step bound, recorded as stuck, and the session completes', { timeout: 240_000 }, async () => {
  const dir = tmp('stuck');
  const lines: string[] = [];
  const { graph } = await new Crawler({ ...full, config: cfgFor(dir, 'v2/stuck/'), pageStepTimeoutMs: 3000, log: (m) => lines.push(m) }).run();
  const s = graph.snapshot;
  assert.equal(s.status, 'complete', `${s.status}: ${s.stopReason}\n${lines.join('\n')}`);
  const freezer = byRoute(graph, '/v2/stuck/freezer')!;
  const stuck = (s.stats.pageTimeoutLog ?? []).filter((x) => x.cause === 'stuck');
  // Each attempt at the Freezer presses Freeze and wedges the page: three confirmed attempts, then
  // given up. The third is unconfirmed when it ends (a timeout is the last thing that happened), and the
  // t-042 rule gives the state up only after the next page load, which is its own reach: so a lone
  // state is explored a fourth time first (noted for triage).
  assert.ok(stuck.length === 3 || stuck.length === 4, JSON.stringify(s.stats.pageTimeoutLog));
  for (const x of stuck) {
    assert.equal(x.stateId, freezer.id);
    assert.match(x.message, /did not settle within 3 s/);
  }
  assert.deepEqual(s.stats.givenUpStates?.map((g) => g.stateId), [freezer.id]);
  assert.ok(byRoute(graph, '/v2/stuck/calm')?.explored, 'Calm explored');
});

/** A crawl started at the Freezer with the step bound at its default, so only a stop can cut the wedged collect short. */
function freezerCrawl(dir: string, lines: string[], over: Partial<CrawlOptions> = {}): Crawler {
  return new Crawler({ ...full, config: cfgFor(dir, 'v2/stuck/freezer'), log: (m) => lines.push(`${new Date().toISOString().slice(11, 23)} ${m}`), ...over });
}

function assertStoppedResumably(runDir: string, graph: Graph, reason: RegExp): void {
  const s = graph.snapshot;
  assert.equal(s.status, 'interrupted');
  assert.match(s.stopReason ?? '', reason);
  const cp = cpOf(runDir);
  assertResumableCheckpoint(cp, 'checkpoint.json');
  assert.equal(cp.graph.snapshot.status, 'interrupted');
  const raw = readFileSync(join(runDir, 'checkpoint.json'), 'utf8');
  assert.ok(raw.startsWith('{\n  "checkpointVersion": 2') || raw.startsWith('{"checkpointVersion":2'), 'checkpointVersion first');
  assert.equal(Object.keys(cp).at(-1), 'totals', 'totals last');
  const freezer = cp.graph.states.find((x) => x.route === '/v2/stuck/freezer')!;
  assert.equal(freezer.explored, false, 'the state being explored stays unexplored');
  assert.equal(cp.frontier.entries[0]?.stateId, freezer.id, 'and at the head of the frontier');
}

test('the session limit ends a session stuck in a page step promptly, resumably', { timeout: 120_000 }, async () => {
  assert.equal(PAGE_STEP_TIMEOUT_MS, 60_000);
  const dir = tmp('limit');
  const lines: string[] = [];
  // The crawler's clock jumps past the session limit 1 s into the freeze, so the limit falls inside
  // the stuck collect whatever this host's speed.
  let skew = 0;
  let passed = 0;
  void whenRequested('/v2/stuck/froze').then(() => setTimeout(() => { passed = Date.now(); skew = 3_600_000; }, 1000));
  const { graph, runDir } = await freezerCrawl(dir, lines, { sessionLimitSec: 600, now: () => Date.now() + skew }).run();
  const took = Date.now() - passed;
  assert.ok(passed > 0, `the page froze within the session\n${lines.join('\n')}`);
  assert.ok(took < 5000, `ended ${took} ms after the session limit passed\n${lines.join('\n')}`);
  assertStoppedResumably(runDir, graph, /^session limit 600s/);
  // No session-end version check ran on the wedged page (here none was due; when one is, it is skipped).
  assert.ok(!lines.some((l) => /session-end check failed/.test(l)), lines.join('\n'));
});

test('a stop request ends a session stuck in a page step promptly, resumably', { timeout: 120_000 }, async () => {
  const dir = tmp('stop');
  const lines: string[] = [];
  const c = freezerCrawl(dir, lines);
  let asked = 0;
  void whenRequested('/v2/stuck/froze').then(() => setTimeout(() => { asked = Date.now(); c.requestStop(); }, 1000));
  const { graph, runDir } = await c.run();
  const took = Date.now() - asked;
  assert.ok(asked > 0, 'the page froze');
  assert.ok(took < 5000, `ended ${took} ms after the stop request\n${lines.join('\n')}`);
  assertStoppedResumably(runDir, graph, /stop requested/);
});

test('recovery that fails ends the chunk interrupted with the reason and a valid checkpoint', { timeout: 120_000 }, async () => {
  const dir = tmp('recover');
  const lines: string[] = [];
  let killed = false;
  const { graph, runDir } = await new Crawler({
    ...full, config: cfgFor(dir, 'v2/stuck/freezer'), pageStepTimeoutMs: 2000, log: (m) => lines.push(m),
    testHooks: {
      'before-perform': async (page) => {
        if (!killed) {
          killed = true;
          await killRenderer(page);
        }
      },
      // Every page opened after the first never opens.
      'page-open': () => (killed ? new Promise<void>(() => {}) : undefined),
    },
  }).run();
  const s = graph.snapshot;
  assert.equal(s.status, 'interrupted', `${s.status}: ${s.stopReason}\n${lines.join('\n')}`);
  assert.match(s.stopReason ?? '', /^page recovery failed after a page timeout: the page open did not settle within 2 s/);
  const cp = cpOf(runDir);
  assertResumableCheckpoint(cp, 'checkpoint.json');
  assert.equal(cp.graph.snapshot.status, 'interrupted');
  assert.ok(cp.frontier.entries.some((e) => e.stateId === byRoute(graph, '/v2/stuck/freezer')!.id), 'the Freezer stays queued');
});

// ---------- the screenshot of a very tall run of text ----------

test('a page holding one text node taller than FULL_PAGE_TEXT_BLOCK_MAX_PX is shot at viewport height, never full page; scrolled away from its top it gets no image', { timeout: 120_000 }, async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    await page.goto(`${fx.url}v2/stuck/long-text`);
    const pageHeight = await page.evaluate(() => document.documentElement.scrollHeight);
    assert.ok(pageHeight > FULL_PAGE_TEXT_BLOCK_MAX_PX + 5000, `the page is ${pageHeight} px tall`);
    const dir = tmp('shots');
    const notes: string[] = [];
    const t0 = Date.now();
    const shot = await captureState(page, { dir, stateId: 'long', pageHeight, maxHeightPx: 32000, masks: [], onNote: (n) => notes.push(n) });
    assert.ok(Date.now() - t0 < 15_000, `took ${Date.now() - t0} ms`);
    assert.equal(shot.height, 900, 'cut at the viewport height');
    assert.equal(shot.width, 1440);
    assert.equal(shot.format, 'png', 'the format still follows pageHeight');
    assert.equal(shot.kind, 'full-page');
    assert.ok(shot.height < pageHeight, 'the cut is derivable: height < pageHeight');
    assert.equal(notes.length, 1);
    assert.match(notes[0], /^shot at viewport height: the page holds a \d+ px run of text, above the 16000 px a full-page shot may hold$/);
    await page.evaluate(() => window.scrollTo(0, 500));
    await assert.rejects(captureState(page, { dir, stateId: 'scrolled', pageHeight, maxHeightPx: 32000, masks: [] }), /too tall for a full-page shot, and is scrolled away from its top/);
    assert.deepEqual(readdirSync(dir).sort(), ['long.png']);
  } finally {
    await browser.close();
  }
});

test('a crawled page holding a run of text taller than FULL_PAGE_TEXT_BLOCK_MAX_PX is recorded with a viewport-height image and a note saying so', { timeout: 120_000 }, async () => {
  const dir = tmp('long');
  const { graph } = await new Crawler({ ...full, config: cfgFor(dir, 'v2/stuck/long-text'), log: () => {} }).run();
  assert.equal(graph.snapshot.status, 'complete', `${graph.snapshot.status}: ${graph.snapshot.stopReason}`);
  const st = byRoute(graph, '/v2/stuck/long-text')!;
  assert.ok(st.screenshot, 'it has an image');
  assert.equal(st.screenshot.height, 900);
  assert.ok(st.screenshot.height < st.pageHeight, 'derivably cut');
  assert.match(st.screenshotNote ?? '', /^shot at viewport height: /);
  assert.deepEqual(graph.snapshot.stats.pageTimeoutLog ?? [], []);
});

test('no page call in the crawler is awaited outside the step bound', () => {
  const src = readFileSync(join(REPO, 'src/crawler.ts'), 'utf8');
  const raw = src.split('\n').map((l, i) => [i + 1, l] as const).filter(([, l]) => /await (this\.page|this\.cdp|page|p|h|el|popup)!?\.(?!isClosed)/.test(l));
  assert.deepEqual(raw, [], 'every page, element or page-session call goes through bounded()');
});

// ---------- the run queue ----------

/** A fresh ARIADNE_HOME (the worker and queueAdd read it from the environment). */
function newHome(): string {
  const h = tmp('home');
  process.env.ARIADNE_HOME = h;
  return h;
}

async function addJob(start: string): Promise<{ id: string; out: string }> {
  const out = tmp('runs');
  const cfg = join(tmp('cfg'), 'fixture.json');
  writeFileSync(cfg, JSON.stringify(cfgInput(out, start)));
  const r = await queueAdd(['--config', cfg, '--viewports', 'desktop', '--mode', 'full', '--session-limit', '600', '--json']);
  assert.equal(r.exit, 0, JSON.stringify(r.env));
  return { id: r.env.jobId!, out };
}

/** A pid that is certainly dead: a child that has exited. */
async function deadPid(): Promise<number> {
  const child = spawn(process.execPath, ['-e', '0']);
  await new Promise((r) => child.on('exit', r));
  return child.pid!;
}

test('a crawl-set-chunk job left running by a dead worker is marked failed at once when the queue is listed', async () => {
  const home = newHome();
  const { id } = await addJob('v2/stuck/');
  const pid = await deadPid();
  const now = new Date().toISOString();
  writeJobStatus({ ...loadJobIn(home, id)!, state: 'running', pid, startedAt: now, heartbeatAt: now });
  assert.equal(isOrphaned(loadJobIn(home, id)!), true);
  const row = listQueue().find((e) => e.status.id === id)!;
  assert.equal(row.status.state, 'failed');
  assert.deepEqual(row.status.error, { code: 'crashed', message: `worker process ${pid} ended without a final status (cycle 0)` });
  assert.equal(loadJobIn(home, id)!.state, 'failed', 'written back');
  // A job whose worker is alive is left alone.
  const live: JobStatus = { ...newJobStatus('20261203T000000Z-live', 'crawl-set-chunk'), state: 'running', pid: process.pid, startedAt: now, heartbeatAt: now };
  assert.equal(isOrphaned(live), false);
});

test('a worker that starts marks every queued-kind job still running failed, whatever its heartbeat or pid, and logs it', async () => {
  const home = newHome();
  const { id } = await addJob('v2/stuck/');
  const now = new Date().toISOString();
  // The pid of a live process that is not a worker (a reused pid looks alive); the heartbeat is fresh.
  writeJobStatus({ ...loadJobIn(home, id)!, state: 'running', pid: process.ppid, startedAt: now, heartbeatAt: now });
  const lines: string[] = [];
  await runWorker({ maxCycles: 0, log: (m) => lines.push(m) });
  const st = loadJobIn(home, id)!;
  assert.equal(st.state, 'failed');
  assert.equal(st.error?.code, 'crashed');
  assert.match(st.error?.message ?? '', /^worker process \d+ ended without a final status \(cycle 0\); found when a worker started$/);
  assert.ok(lines.some((l) => l.startsWith(`job ${id}: worker process`) && l.endsWith('; marked failed')), lines.join('\n'));
});

test('the worker log has a line when a job fails, including a failure at its first page', async () => {
  newHome();
  const { id } = await addJob('v2/stuck/');
  const lines: string[] = [];
  await runWorker({
    log: (m) => lines.push(m),
    detectAppVersion: async () => 'fixture-1',
    deps: { crawl: async () => { throw new Error('page.goto: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:9/'); } },
  });
  assert.ok(lines.includes(`job ${id}: cycle 0`), lines.join('\n'));
  assert.ok(lines.some((l) => l === `job ${id}: cycle 0 failed (internal): page.goto: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:9/`), lines.join('\n'));
});

test('a cancel ends a queue cycle stuck in a page step promptly; the job ends cancelled', { timeout: 180_000 }, async () => {
  const home = newHome();
  const { id } = await addJob('v2/stuck/freezer');
  const lines: string[] = [];
  let asked = 0;
  void whenRequested('/v2/stuck/froze').then(() => setTimeout(() => { asked = Date.now(); cancelJob(loadJobIn(home, id)!); }, 1000));
  const r = await runWorker({ heartbeatMs: 250, log: (m) => lines.push(m), detectAppVersion: async () => 'fixture-1' });
  const took = Date.now() - asked;
  assert.ok(asked > 0, 'the page froze');
  assert.ok(took < 5000, `the cycle ended ${took} ms after the cancel`);
  assert.deepEqual(r.cycles.map((c) => c.state), ['cancelled']);
  const st = loadJobIn(home, id)!;
  assert.equal(st.state, 'cancelled');
  assert.equal(st.pid, null);
  assert.ok(lines.includes(`job ${id}: cycle 0 cancelled`), lines.join('\n'));
});

test('SIGTERM ends a `queue run` worker stuck in a page step promptly: the process exits and the job file is not left running', { timeout: 180_000 }, async () => {
  const home = newHome();
  const { id, out } = await addJob('v2/stuck/freezer');
  const env: NodeJS.ProcessEnv = { ...process.env, ARIADNE_HOME: home };
  delete env.NODE_TEST_CONTEXT;
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/cli.ts', 'queue', 'run'], { cwd: REPO, env });
  let err = '';
  child.stderr.on('data', (d) => { err += `${new Date().toISOString().slice(11, 23)} ${d}`; });
  const exited = new Promise<number | null>((r) => child.on('exit', (code) => r(code)));
  await whenRequested('/v2/stuck/froze');
  await new Promise((r) => setTimeout(r, 1000));
  const t0 = Date.now();
  err += `${new Date().toISOString().slice(11, 23)} SIGTERM\n`;
  child.kill('SIGTERM');
  const code = await Promise.race([exited, new Promise<'alive'>((r) => setTimeout(() => r('alive'), 30_000))]);
  if (code === 'alive') child.kill('SIGKILL');
  assert.notEqual(code, 'alive', `the worker was still up 30 s after SIGTERM\n${err}`);
  const jobLog = (): string => { try { return readFileSync(join(home, 'jobs', `${id}.log`), 'utf8'); } catch { return '(no job log)'; } };
  assert.ok(Date.now() - t0 < 10_000, `exited ${Date.now() - t0} ms after SIGTERM\n${err}\n${jobLog()}`);
  assert.equal(code, 0, err);
  const st = loadJobIn(home, id)!;
  // A signal is resumable by design (docs/decisions.md, crawl-run-queue): back to queued, never running.
  assert.equal(st.state, 'queued', JSON.stringify(st));
  assert.equal(st.pid, null);
  const runDir = st.lastRunDir ?? join(out, readdirSync(out).find((n) => n.startsWith('fixture-'))!);
  const cp = cpOf(runDir);
  assertResumableCheckpoint(cp, 'checkpoint.json');
  assert.equal(cp.graph.snapshot.status, 'interrupted');
});
