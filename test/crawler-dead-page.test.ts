// Dead-page triage (2026-12-03): a page that dies or wedges under the crawler ends the step, never the
// session's life. On flayr a tablet session hung for good: the page's renderer was gone and the crawler
// waited on the screenshot's mask check, a DevTools send that never answers once a renderer is dead
// (every Playwright page call settles then; a CDP session send does not). Nothing else bounded it: not
// the session limit, not a cancel, not SIGTERM. Local fixtures only (test/fixtures/README.md, /v2/stuck/).
// Spec: .pHive/epics/ui-complexity-scoring/specs/triage-crawl-hang-dead-page.feature
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { buildConfig, type CrawlConfig } from '../src/config.ts';
import { Crawler, PAGE_STEP_TIMEOUT_MS, type CrawlOptions } from '../src/crawler.ts';
import { assertResumableCheckpoint, type CheckpointV2 } from '../src/crawl/frontier.ts';
import { isOrphaned, listQueue, ORPHAN_HEARTBEAT_SEC, probeAppVersion, ProbeCutError, runWorker } from '../src/crawl/queue.ts';
import { bootId, processStartTime } from '../src/lock.ts';
import { queueAdd } from '../src/cli/queue.ts';
import { captureState } from '../src/crawl/screenshot.ts';
import { cancelJob, newJobStatus, writeJobStatus, type JobStatus } from '../src/jobs.ts';
import { loadJobIn } from '../src/read/queue.ts';
import type { Graph } from '../src/model.ts';
import { startFixture, type Fixture } from './fixtures/server.ts';
import { scanUnboundedCalls } from './unbounded-calls.ts';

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

/** /proc/<pid>/stat: state and parent pid; null when the process is gone. */
function procStat(pid: number): { state: string; ppid: number } | null {
  try {
    const raw = readFileSync(`/proc/${pid}/stat`, 'utf8');
    const rest = raw.slice(raw.lastIndexOf(')') + 2).split(' ');
    return { state: rest[0], ppid: Number(rest[1]) };
  } catch {
    return null;
  }
}

/** True while `pid` exists and is not a zombie. */
function alive(pid: number): boolean {
  const st = procStat(pid);
  return st !== null && st.state !== 'Z' && st.state !== 'X';
}

/** Every live descendant of `root` (read from /proc, by parent pid: never by name). */
function descendants(root: number): number[] {
  const parent = new Map<number, number>();
  for (const n of readdirSync('/proc')) {
    if (!/^\d+$/.test(n)) continue;
    const st = procStat(Number(n));
    if (st && st.state !== 'Z' && st.state !== 'X') parent.set(Number(n), st.ppid);
  }
  const out: number[] = [];
  for (const pid of parent.keys()) {
    for (let p = parent.get(pid); p !== undefined && p > 1; p = parent.get(p)) {
      if (p === root) {
        out.push(pid);
        break;
      }
    }
  }
  return out;
}

/** Waits until none of `pids` is alive, at most `ms`; returns those still alive. */
async function goneWithin(pids: number[], ms: number): Promise<number[]> {
  const until = Date.now() + ms;
  for (;;) {
    const left = pids.filter(alive);
    if (left.length === 0 || Date.now() > until) return left;
    await new Promise((r) => setTimeout(r, 100));
  }
}

/** The pid of a browser's main process, as the browser reports it (SystemInfo.getProcessInfo). */
async function browserProcess(browser: Browser): Promise<number> {
  const s = await browser.newBrowserCDPSession();
  try {
    const info = (await s.send('SystemInfo.getProcessInfo' as never)) as { processInfo: { type: string; id: number }[] };
    return info.processInfo.find((x) => x.type === 'browser')!.id;
  } finally {
    await s.detach().catch(() => {});
  }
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

test('review, finding 4: when the session limit cuts a step, the session-end app version check still runs, on a fresh page', { timeout: 120_000 }, async () => {
  const dir = tmp('limit-check');
  const lines: string[] = [];
  // From the hub: the hub, the Freezer and Calm are recorded, the Freezer is explored and wedges, and
  // the limit passes during that stuck collect. Only the start page carries the app version, so the
  // states after it are unconfirmed and the session-end check is due.
  let skew = 0;
  let froze = 0;
  const startHits: number[] = [];
  const prev = fx.onRequest;
  fx.onRequest = (hit) => {
    if (hit.path === '/v2/stuck/') startHits.push(Date.now());
    if (hit.path === '/v2/stuck/froze' && froze === 0) {
      froze = Date.now();
      setTimeout(() => { skew = 3_600_000; }, 1000);
    }
    return prev?.(hit);
  };
  fx.appVersionOnlyAt = ['/v2/stuck/'];
  let result: Awaited<ReturnType<Crawler['run']>>;
  try {
    result = await new Crawler({
      ...full, config: cfgFor(dir, 'v2/stuck/'), sessionLimitSec: 600, now: () => Date.now() + skew,
      log: (m) => lines.push(`${new Date().toISOString().slice(11, 23)} ${m}`),
    }).run();
  } finally {
    fx.onRequest = prev;
    fx.appVersionOnlyAt = null;
  }
  const { graph, runDir } = result;
  const startAfter = startHits.find((t) => t > froze) ?? 0;
  assert.ok(froze > 0, `the Freezer froze\n${lines.join('\n')}`);
  assert.equal(graph.snapshot.status, 'interrupted');
  assert.match(graph.snapshot.stopReason ?? '', /^session limit 600s/);
  assert.ok(graph.states.length >= 2, lines.join('\n'));
  assert.ok(!lines.some((l) => /session-end check is skipped/.test(l)), lines.join('\n'));
  assert.ok(lines.some((l) => /the session-end check runs on a fresh page/.test(l)), lines.join('\n'));
  assert.ok(startAfter > froze, `the start page was loaded again for the check\n${lines.join('\n')}`);
  assert.ok(!lines.some((l) => /session-end check failed/.test(l)), lines.join('\n'));
  assert.deepEqual((graph.snapshot.stats.pageTimeoutLog ?? []).filter((x) => x.cause === 'closed'), [], 'nothing recorded as closed');
  assertResumableCheckpoint(cpOf(runDir), 'checkpoint.json');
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

// ---------- the screenshot of a very tall page (review, finding 3) ----------

test('review, finding 3: a page holding one very tall text node is shot full page, scrolled or not, with no note', { timeout: 120_000 }, async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    await page.goto(`${fx.url}v2/stuck/long-text`);
    const pageHeight = await page.evaluate(() => document.documentElement.scrollHeight);
    assert.ok(pageHeight > 25_000, `the page is ${pageHeight} px tall`);
    const dir = tmp('shots');
    let timedOut = 0;
    const shot = await captureState(page, { dir, stateId: 'long', pageHeight, maxHeightPx: 32000, masks: [], onFullPageTimeout: () => { timedOut++; } });
    assert.equal(shot.height, pageHeight, 'the whole page');
    assert.equal(shot.width, 1440);
    assert.equal(shot.format, 'png', 'the format follows pageHeight');
    assert.equal(timedOut, 0);
    // Scrolled away from its top: still the whole document, from its top-left corner.
    await page.evaluate(() => window.scrollTo(0, 500));
    const scrolled = await captureState(page, { dir, stateId: 'scrolled', pageHeight, maxHeightPx: 32000, masks: [] });
    assert.equal(scrolled.height, pageHeight);
    assert.equal(scrolled.scrollY, 500);
    assert.deepEqual(readdirSync(dir).sort(), ['long.png', 'scrolled.png']);
  } finally {
    await browser.close();
  }
});

test('review, finding 3 and round 2 (N3): a full-page shot that times out is reported and thrown, and a viewport-height shot (viewportOnly) is the second try; scrolled away from its top, neither', { timeout: 120_000 }, async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    await page.goto(`${fx.url}v2/stuck/long-text`);
    const pageHeight = await page.evaluate(() => document.documentElement.scrollHeight);
    const dir = tmp('shots-fallback');
    const timeouts: unknown[] = [];
    // A 1 ms full-page timeout: Playwright gives up before the capture starts, on an idle renderer. It
    // stands in for a capture that grinds only as far as the timeout goes; the busy renderer itself is
    // the /v2/stuck/grind tests below (review round 2: the 1 ms tests never exercised one).
    await assert.rejects(
      captureState(page, { dir, stateId: 'long', pageHeight, maxHeightPx: 32000, masks: [], timeoutMs: 1, onFullPageTimeout: (e) => timeouts.push(e) }),
      (e: Error) => e.name === 'TimeoutError',
    );
    assert.equal(timeouts.length, 1);
    assert.equal((timeouts[0] as Error).name, 'TimeoutError');
    assert.deepEqual(readdirSync(dir), [], 'nothing written for the timed-out shot');
    // The crawler's second try (in a fresh page): one viewport-height shot.
    const shot = await captureState(page, { dir, stateId: 'long', pageHeight, maxHeightPx: 32000, masks: [], viewportOnly: true });
    assert.equal(shot.height, 900, 'viewport height');
    assert.equal(shot.width, 1440);
    assert.equal(shot.format, 'png', 'the format still follows pageHeight');
    assert.equal(shot.kind, 'viewport', 'labelled as what it is (crawl follow-ups, review F7)');
    assert.ok(shot.height < pageHeight, 'the cut is derivable: height < pageHeight');
    await page.evaluate(() => window.scrollTo(0, 500));
    const scrolledTimeouts: unknown[] = [];
    await assert.rejects(captureState(page, { dir, stateId: 'scrolled', pageHeight, maxHeightPx: 32000, masks: [], timeoutMs: 1, onFullPageTimeout: (e) => scrolledTimeouts.push(e) }), (e: Error) => e.name === 'TimeoutError');
    assert.equal(scrolledTimeouts.length, 0, 'a page scrolled away from its top gets no second try');
    await assert.rejects(captureState(page, { dir, stateId: 'scrolled', pageHeight, maxHeightPx: 32000, masks: [], viewportOnly: true }), /scrolled away from its top/);
    assert.deepEqual(readdirSync(dir).sort(), ['long.png']);
  } finally {
    await browser.close();
  }
});

test('review, finding 3: a crawled page holding a very tall run of text gets its full-page image and no note', { timeout: 120_000 }, async () => {
  const dir = tmp('long');
  const { graph } = await new Crawler({ ...full, config: cfgFor(dir, 'v2/stuck/long-text'), log: () => {} }).run();
  assert.equal(graph.snapshot.status, 'complete', `${graph.snapshot.status}: ${graph.snapshot.stopReason}`);
  const st = byRoute(graph, '/v2/stuck/long-text')!;
  assert.ok(st.screenshot, 'it has an image');
  assert.equal(st.screenshot.height, st.pageHeight, 'the whole page');
  assert.equal(st.screenshotNote, undefined);
  assert.deepEqual(graph.snapshot.stats.pageTimeoutLog ?? [], []);
});

test('review, finding 3: a crawled page whose full-page shot times out keeps a viewport-height image with a note, and the timeout is recorded', { timeout: 120_000 }, async () => {
  const dir = tmp('long-timeout');
  const lines: string[] = [];
  // captureTimeoutMs 1: the full-page shot times out before it starts, so the renderer is idle; the
  // /v2/stuck/grind tests below keep it busy (review round 2: both kinds are kept).
  const { graph } = await new Crawler({ ...full, config: cfgFor(dir, 'v2/stuck/long-text'), captureTimeoutMs: 1, log: (m) => lines.push(m) }).run();
  assert.equal(graph.snapshot.status, 'complete', `${graph.snapshot.status}: ${graph.snapshot.stopReason}\n${lines.join('\n')}`);
  const st = byRoute(graph, '/v2/stuck/long-text')!;
  assert.ok(st.screenshot, `it has an image\n${lines.join('\n')}`);
  assert.equal(st.screenshot.height, 900);
  assert.ok(st.screenshot.height < st.pageHeight);
  assert.match(st.screenshotNote ?? '', /^shot at viewport height in a fresh page: the full-page shot did not finish within /);
  const log = graph.snapshot.stats.pageTimeoutLog ?? [];
  assert.deepEqual(log.map((x) => [x.kind, x.stateId]), [['screenshot', st.id]], JSON.stringify(log));
  assert.ok(lines.some((l) => l.includes('~ fresh page (after a screenshot timeout)')), lines.join('\n'));
});

// ---------- a renderer that stays busy past the shot (review round 2, N1 and N3) ----------

/**
 * Every image file in the run's screens/ belongs to a state of the checkpoint, and every state of it has
 * `screenshot` as an image record or null (never a missing key).
 */
function assertImagesMatchStates(runDir: string): CheckpointV2 {
  const cp = cpOf(runDir);
  for (const st of cp.graph.states) assert.ok(Object.hasOwn(st, 'screenshot') && st.screenshot !== undefined, `${st.route} has a screenshot key`);
  const ids = new Set(cp.graph.states.map((x) => x.id));
  const files = existsSync(join(runDir, 'screens')) ? readdirSync(join(runDir, 'screens')) : [];
  for (const f of files) assert.ok(ids.has(f.replace(/\.(webp|png)$/, '')), `${f} belongs to a recorded state`);
  return cp;
}

test('review round 2, N3: a page whose renderer is still grinding after the full-page timeout gets its viewport-height shot in a fresh page', { timeout: 180_000 }, async () => {
  // once=1: the page grinds for good from its first shot on, in the page the crawler shot it in (as
  // flayr's 109k px page did), and not in the fresh page that loads it again.
  const dir = tmp('grind-once');
  const lines: string[] = [];
  const t0 = Date.now();
  const { graph, runDir } = await new Crawler({
    ...full, config: cfgFor(dir, 'v2/stuck/grind?ms=-1&once=1', calmOnly), captureTimeoutMs: 3000, browserCloseWaitMs: 5000,
    log: (m) => lines.push(`${((Date.now() - t0) / 1000).toFixed(1)} ${m}`),
  }).run();
  assert.equal(graph.snapshot.status, 'complete', `${graph.snapshot.status}: ${graph.snapshot.stopReason}\n${lines.join('\n')}`);
  const st = graph.states.find((x) => new URL(x.url).pathname === '/v2/stuck/grind')!;
    assert.ok(st, `the grind state was recorded: ${graph.states.map((x) => `${x.route} ${x.url}`).join(', ')}\n${lines.join('\n')}`);
  assert.ok(st.screenshot, `it has an image\n${lines.join('\n')}`);
  assert.equal(st.screenshot.height, Math.min(900, st.pageHeight), 'viewport height');
  assert.equal(st.screenshotNote, 'shot at viewport height in a fresh page: the full-page shot did not finish within 3 s');
  const log = graph.snapshot.stats.pageTimeoutLog ?? [];
  assert.deepEqual(log.map((x) => [x.kind, x.stateId, x.action]), [['screenshot', st.id, null]], JSON.stringify(log));
  assert.ok(byRoute(graph, '/v2/stuck/calm')?.screenshot, 'the next state is shot normally');
  assert.ok(existsSync(join(runDir, 'graph.sqlite')), 'graph.sqlite is written');
  assertImagesMatchStates(runDir);
});

for (const [name, ms] of [['grinds 25 s', 25_000], ['wedges for good', -1]] as const) {
  test(`review round 2, N1: a page whose renderer ${name} on every shot is kept with screenshot null and a note; the session ends, graph.sqlite is written, and a resume finishes`, { timeout: 240_000 }, async () => {
    // Before the fix: the viewport-height shot in the busy renderer timed out too, the state was stored
    // without a `screenshot` key, and every session end (and every resume) threw in graph.sqlite.
    const dir = tmp(`grind-${ms}`);
    const lines: string[] = [];
    const t0 = Date.now();
    const log = (m: string): void => { lines.push(`${((Date.now() - t0) / 1000).toFixed(1)} ${m}`); };
    const opts = { ...full, config: cfgFor(dir, `v2/stuck/grind?ms=${ms}`, calmOnly), captureTimeoutMs: 3000, browserCloseWaitMs: 5000, log };
    const { graph, runDir } = await new Crawler(opts).run();
    assert.equal(graph.snapshot.status, 'complete', `${graph.snapshot.status}: ${graph.snapshot.stopReason}\n${lines.join('\n')}`);
    const st = graph.states.find((x) => new URL(x.url).pathname === '/v2/stuck/grind')!;
    assert.ok(st, `the grind state was recorded: ${graph.states.map((x) => `${x.route} ${x.url}`).join(', ')}\n${lines.join('\n')}`);
    assert.equal(st.screenshot, null);
    assert.match(st.screenshotNote ?? '', /^no image: the full-page shot did not finish within 3 s, and the viewport-height shot in a fresh page failed: /, lines.join('\n'));
    const timeouts = (graph.snapshot.stats.pageTimeoutLog ?? []).map((x) => [x.kind, x.stateId, x.action]);
    assert.deepEqual(timeouts, [['screenshot', st.id, null], ['screenshot', st.id, 'viewport-height shot in a fresh page']], lines.join('\n'));
    assert.ok(existsSync(join(runDir, 'graph.sqlite')), 'graph.sqlite is written');
    const cp = assertImagesMatchStates(runDir);
    assert.equal(cp.graph.states.find((x) => x.id === st.id)!.screenshot, null, 'stored as null');
    // A resume of the same snapshot ends too (before the fix it threw the same way, for good).
    rmSync(join(runDir, 'graph.sqlite'));
    const again = await new Crawler({ ...opts, resumeDir: runDir }).run();
    assert.equal(again.graph.snapshot.status, 'complete', `${again.graph.snapshot.status}: ${again.graph.snapshot.stopReason}`);
    assert.ok(existsSync(join(runDir, 'graph.sqlite')), 'graph.sqlite is written again by the resume');
  });
}

test('review round 2, N1: a checkpoint that stored a state without its screenshot key loads, and the session finishes with graph.sqlite', { timeout: 180_000 }, async () => {
  const dir = tmp('poisoned');
  const lines: string[] = [];
  // One state, then a stop: the snapshot is left resumable.
  let c: Crawler;
  c = new Crawler({ ...full, config: cfgFor(dir, 'v2/stuck/', calmOnly), log: (m) => { lines.push(m); if (/^ {2}\+ state /.test(m)) c.requestStop(); } });
  const first = await c.run();
  assert.equal(first.graph.snapshot.status, 'interrupted', lines.join('\n'));
  const runDir = first.runDir;
  // Poisoned as the bug left it: the state has no `screenshot` key (and no note).
  const cp = cpOf(runDir);
  const hub = cp.graph.states[0];
  delete (hub as Partial<typeof hub>).screenshot;
  delete hub.screenshotNote;
  rmSync(join(runDir, 'screens', `${hub.id}.webp`), { force: true });
  writeFileSync(join(runDir, 'checkpoint.json'), JSON.stringify(cp));
  rmSync(join(runDir, 'graph.sqlite'), { force: true });
  const { graph } = await new Crawler({ ...full, config: cfgFor(dir, 'v2/stuck/', calmOnly), resumeDir: runDir, log: (m) => lines.push(m) }).run();
  assert.equal(graph.snapshot.status, 'complete', `${graph.snapshot.status}: ${graph.snapshot.stopReason}\n${lines.join('\n')}`);
  assert.ok(existsSync(join(runDir, 'graph.sqlite')), 'graph.sqlite is written');
  const after = graph.states.find((x) => x.id === hub.id)!;
  assert.equal(after.screenshot, null);
  assert.match(after.screenshotNote ?? '', /^no image: the capture failed/);
  assert.ok(Object.hasOwn(cpOf(runDir).graph.states.find((x) => x.id === hub.id)!, 'screenshot'), 'the key is back in the checkpoint');
});

test('review round 2, N6 and review 3, F9: a stop that comes due while a state whose shot timed out is being added leaves no image and no page timeout without a state', { timeout: 180_000 }, async () => {
  const dir = tmp('n6');
  const lines: string[] = [];
  let c: Crawler;
  // The stop is asked for once the capture of the state has failed (the full-page timeout) and that
  // timeout is recorded (the fresh page after it): the state is then dropped during the recovery (found
  // again next session), and so must be any image of it, and (review F9) its recorded page timeout.
  c = new Crawler({
    ...full, config: cfgFor(dir, 'v2/stuck/long-text'), captureTimeoutMs: 1,
    log: (m) => { lines.push(m); if (/~ fresh page \(after a screenshot timeout\)|shot at viewport height/.test(m)) c.requestStop(); },
  });
  const { graph, runDir } = await c.run();
  assert.equal(graph.snapshot.status, 'interrupted', `${graph.snapshot.status}: ${graph.snapshot.stopReason}\n${lines.join('\n')}`);
  assert.equal(byRoute(graph, '/v2/stuck/long-text'), undefined, 'the state was not recorded');
  const files = existsSync(join(runDir, 'screens')) ? readdirSync(join(runDir, 'screens')) : [];
  assert.deepEqual(files, [], `no image for a state that was not recorded\n${lines.join('\n')}`);
  assertImagesMatchStates(runDir);
  // Crawl follow-ups (review F9): nor a page timeout recorded against it. Before, its full-page timeout
  // stayed in stats.pageTimeouts and pageTimeoutLog, and the resume that found it again added another.
  const ids = new Set(graph.states.map((x) => x.id));
  const stats = graph.snapshot.stats;
  assert.deepEqual((stats.pageTimeoutLog ?? []).filter((x) => x.stateId !== null && !ids.has(x.stateId)), [], `no timeout of a dropped state\n${lines.join('\n')}`);
  assert.equal(stats.pageTimeouts ?? 0, (stats.pageTimeoutLog ?? []).length);
  assert.ok(lines.some((l) => /~ 1 page timeout recorded against [0-9a-f]{16} taken back: the state was dropped/.test(l)), lines.join('\n'));
  assert.deepEqual(cpOf(runDir).graph.snapshot.stats.pageTimeouts ?? 0, stats.pageTimeouts ?? 0, 'the checkpoint agrees');
});

// ---------- a browser that does not close (review, finding 5) ----------

test('review, finding 5: a browser that does not close in time is logged and its process killed, and it is gone', { timeout: 120_000 }, async () => {
  const dir = tmp('close-kill');
  const lines: string[] = [];
  let pid = 0;
  let c: Crawler;
  try {
    c = new Crawler({
      ...full, config: cfgFor(dir, 'v2/stuck/', calmOnly), browserCloseWaitMs: 2000, log: (m) => lines.push(`${new Date().toISOString().slice(11, 23)} ${m}`),
      testHooks: {
        // The browser freezes (SIGSTOP: it answers nothing, a close included), and the session is asked to stop.
        'before-perform': async (page) => {
          if (pid !== 0) return;
          pid = await browserProcess(page.context().browser()!);
          assert.equal(procStat(pid)?.ppid, process.pid, 'the browser is this process\'s child');
          process.kill(pid, 'SIGSTOP');
          c.requestStop();
        },
      },
    });
    const t0 = Date.now();
    const { graph } = await c.run();
    assert.ok(pid > 0, 'the browser was frozen');
    assert.ok(Date.now() - t0 < 60_000);
    assert.equal(graph.snapshot.status, 'interrupted');
    assert.deepEqual(await goneWithin([pid], 2000), [], `the browser process is gone\n${lines.join('\n')}`);
    assert.ok(lines.some((l) => l.endsWith(`! the browser did not close within 2 s: its process ${pid} was killed and is gone`)), lines.join('\n'));
  } finally {
    if (pid > 0 && alive(pid)) process.kill(-pid, 'SIGKILL'); // only on failure: the browser this test froze
  }
});

// ---------- no unbounded page call (review, finding 6) ----------

test('review, finding 6 and round 2 (N4): no Playwright call in a module a session or a queue cycle can load is outside a bound', () => {
  const r = scanUnboundedCalls(REPO);
  // The modules checked are those a session or a queue cycle can load (the import closure of the crawler,
  // the queue and the crawl-set runner); no whole-file exemption. Today the contrast pass's modules, the
  // shared browser probe CLI (`ariadne probe`, PANT-4776) and `motion apply --check` (raced against one
  // deadline of its own) are outside it; the day a session module imports one of them, it is checked too.
  for (const f of ['src/crawler.ts', 'src/crawl/screenshot.ts', 'src/crawl/queue.ts', 'src/crawl/probe-browser.ts', 'src/crawl/breakpoints.ts', 'src/crawl/browser-process.ts']) {
    assert.ok(r.session.includes(f), `${f} is checked`);
  }
  assert.deepEqual(r.outside, ['src/actions.ts', 'src/cli/probe.ts', 'src/contrast.ts', 'src/motion/apply-check.ts'], 'only the contrast pass, the probe CLI and motion apply --check are outside sessions');
  assert.deepEqual(r.unbounded.map((u) => `${u.file}:${u.line} ${u.text}`), [], 'each is raced against a bound (bounded, guard, step, withTimeout, boundedStep), runs in a handler, is discarded with void, or says why it cannot hang (unbounded-ok, whose callers are checked when it covers a function)');
  for (const j of r.justified) assert.ok(j.reason.length >= 20, `${j.file}:${j.line}: a justification says why ("${j.reason}")`);
});

// ---------- the run queue ----------

/** A fresh ARIADNE_HOME (the worker and queueAdd read it from the environment). */
function newHome(): string {
  const h = tmp('home');
  process.env.ARIADNE_HOME = h;
  return h;
}

async function addJob(start: string, over: Record<string, unknown> = {}): Promise<{ id: string; out: string }> {
  const out = tmp('runs');
  const cfg = join(tmp('cfg'), 'fixture.json');
  writeFileSync(cfg, JSON.stringify(cfgInput(out, start, over)));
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

test('a crawl-set-chunk job left running by a dead worker is marked failed when the queue is listed, once its heartbeat is ORPHAN_HEARTBEAT_SEC old', async () => {
  const home = newHome();
  const { id } = await addJob('v2/stuck/');
  const pid = await deadPid();
  const now = new Date().toISOString();
  const old = new Date(Date.now() - (ORPHAN_HEARTBEAT_SEC + 1) * 1000).toISOString();
  writeJobStatus({ ...loadJobIn(home, id)!, state: 'running', pid, startedAt: old, heartbeatAt: old });
  assert.equal(isOrphaned(loadJobIn(home, id)!), true);
  const row = listQueue().find((e) => e.status.id === id)!;
  assert.equal(row.status.state, 'failed');
  assert.deepEqual(row.status.error, { code: 'crashed', message: `worker process ${pid} ended without a final status (cycle 0)` });
  assert.equal(loadJobIn(home, id)!.state, 'failed', 'written back');
  // A job whose worker is alive is left alone.
  const live: JobStatus = { ...newJobStatus('20261203T000000Z-live', 'crawl-set-chunk'), state: 'running', pid: process.pid, startedAt: now, heartbeatAt: now };
  assert.equal(isOrphaned(live), false);
});

test('review, finding 7a: a running job whose pid looks dead but whose heartbeat is fresh (a worker in another pid namespace) is left running by `queue list`', async () => {
  const home = newHome();
  const { id } = await addJob('v2/stuck/');
  // As `queue list` sees it from another pid namespace: the worker's pid does not exist here, and the
  // worker beat a second ago.
  const pid = await deadPid();
  const beat = new Date(Date.now() - 1000).toISOString();
  writeJobStatus({ ...loadJobIn(home, id)!, state: 'running', pid, startedAt: beat, heartbeatAt: beat });
  assert.equal(isOrphaned(loadJobIn(home, id)!), false);
  const row = listQueue().find((e) => e.status.id === id)!;
  assert.equal(row.status.state, 'running');
  assert.equal(row.status.error, null);
  assert.equal(loadJobIn(home, id)!.state, 'running', 'nothing written');
});

test('review round 2: a running job whose worker is in another pid namespace is not marked failed by `queue list` however long it is quiet (only the 10-minute stale rule applies)', async () => {
  const home = newHome();
  const { id } = await addJob('v2/stuck/');
  // A worker in another pid namespace, frozen for a minute: its pid means nothing here.
  const pid = await deadPid();
  const beat = new Date(Date.now() - 60_000).toISOString();
  writeJobStatus({ ...loadJobIn(home, id)!, state: 'running', pid, ...{ pidBoot: bootId(), pidStart: '12345', pidNs: 'pid:[1]' }, startedAt: beat, heartbeatAt: beat });
  assert.equal(isOrphaned(loadJobIn(home, id)!), false);
  const row = listQueue().find((e) => e.status.id === id)!;
  assert.equal(row.status.state, 'running');
  assert.equal(loadJobIn(home, id)!.state, 'running', 'nothing written');
  // Past STALE_HEARTBEAT_SEC (600 s) it is marked, as any job is.
  const old = new Date(Date.now() - 601_000).toISOString();
  writeJobStatus({ ...loadJobIn(home, id)!, heartbeatAt: old });
  assert.equal(listQueue().find((e) => e.status.id === id)!.status.state, 'failed');
});

test('review round 2: a running job whose pid was reused by another process is marked failed once its heartbeat is ORPHAN_HEARTBEAT_SEC old; its live worker is not', async () => {
  const home = newHome();
  const { id } = await addJob('v2/stuck/');
  const me = { pid: process.pid, pidBoot: bootId(), pidStart: processStartTime(process.pid), pidNs: readlinkSync('/proc/self/ns/pid') };
  const beat = new Date(Date.now() - (ORPHAN_HEARTBEAT_SEC + 30) * 1000).toISOString();
  // The pid is alive (this test's parent), but it started at another time than the worker did.
  writeJobStatus({ ...loadJobIn(home, id)!, state: 'running', pid: process.ppid, pidBoot: me.pidBoot, pidStart: '1', pidNs: me.pidNs, startedAt: beat, heartbeatAt: beat });
  assert.equal(isOrphaned(loadJobIn(home, id)!), true);
  const row = listQueue().find((e) => e.status.id === id)!;
  assert.equal(row.status.state, 'failed');
  assert.equal(row.status.error?.code, 'crashed');
  // The same job with this process as its worker (alive, same start time) is not marked, however quiet.
  const live: JobStatus = { ...newJobStatus('20261203T000000Z-live', 'crawl-set-chunk'), state: 'running', ...me, startedAt: beat, heartbeatAt: beat };
  assert.equal(isOrphaned(live), false);
  // A job file from before the identity was recorded is judged by its pid, as before.
  const legacy: JobStatus = { ...newJobStatus('20261203T000000Z-old0', 'crawl-set-chunk'), state: 'running', pid: process.ppid, startedAt: beat, heartbeatAt: beat };
  assert.equal(isOrphaned(legacy), false, 'an old file: a live pid is the worker');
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

// ---------- the queue's version probe (review, finding 1) ----------

test('review, finding 1: the version probe on a start page that never settles is cut at its step bound; the version is unknown and no probe browser is left', { timeout: 120_000 }, async () => {
  const cfg = cfgFor(tmp('probe-out'), 'v2/stuck/wedge-start');
  const before = new Set(descendants(process.pid));
  const lines: string[] = [];
  const t0 = Date.now();
  // Before the fix the version read was never answered and this never returned.
  const probe = probeAppVersion(cfg, { width: 1440, height: 900 }, (m) => lines.push(m), () => false, { stepMs: 2000 });
  const out = await Promise.race([probe.then(() => 'returned', (e: unknown) => e), new Promise((r) => setTimeout(() => r('hung'), 45_000))]);
  assert.notEqual(out, 'hung', `the probe was still running 45 s later\n${lines.join('\n')}`);
  assert.ok(out instanceof ProbeCutError, `${String(out)}\n${lines.join('\n')}`);
  assert.equal(out.why, 'stuck');
  assert.match(out.message, /^the app version probe's version read did not settle within 2 s$/);
  assert.ok(Date.now() - t0 < 30_000, `took ${Date.now() - t0} ms`);
  assert.ok(lines.some((l) => /the version is unknown$/.test(l)), lines.join('\n'));
  const left = await goneWithin(descendants(process.pid).filter((p) => !before.has(p)), 10_000);
  assert.deepEqual(left, [], 'no probe browser process is left');
});

test('review, finding 1: a cancel during the version probe of a start page that never settles ends the cycle promptly; the job ends cancelled, no browser left', { timeout: 180_000 }, async () => {
  const home = newHome();
  const { id } = await addJob('v2/stuck/wedge-start');
  const before = new Set(descendants(process.pid));
  const lines: string[] = [];
  let asked = 0;
  // The probe's goto loads the page; 1.5 s later its version read is long under way and unanswered.
  void whenRequested('/v2/stuck/wedge-start').then(() => setTimeout(() => { asked = Date.now(); cancelJob(loadJobIn(home, id)!); }, 1500));
  // The default probe (no detectAppVersion override): the worker's own.
  const r = await Promise.race([
    runWorker({ heartbeatMs: 250, log: (m) => lines.push(m) }),
    new Promise<'hung'>((res) => setTimeout(() => res('hung'), 60_000)),
  ]);
  assert.notEqual(r, 'hung', `the worker was still running 60 s later\n${lines.join('\n')}`);
  assert.ok(asked > 0, 'the start page was loaded');
  const took = Date.now() - asked;
  assert.ok(took < 5000, `the cycle ended ${took} ms after the cancel`);
  assert.deepEqual((r as Awaited<ReturnType<typeof runWorker>>).cycles.map((c) => c.state), ['cancelled']);
  assert.equal(loadJobIn(home, id)!.state, 'cancelled');
  assert.deepEqual(await goneWithin(descendants(process.pid).filter((p) => !before.has(p)), 10_000), [], 'no browser process is left');
});

// ---------- an app version that cannot be read (review round 2, N2 and N7) ----------

const refuseQueue = (over: Record<string, unknown> = {}) => ({ queue: { minFreeBytes: 1024 * 1024, appVersionChange: 'refuse', ...over } });

/** Runs `runWorker(opts)` until the job leaves 'queued' (at most `n` times); returns its status. */
async function untilSettled(home: string, id: string, opts: Parameters<typeof runWorker>[0], n = 10): Promise<JobStatus> {
  let st = loadJobIn(home, id)!;
  for (let i = 0; i < n && st.state === 'queued'; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, 30));
    await runWorker(opts);
    st = loadJobIn(home, id)!;
  }
  return st;
}

test('review round 2, N2: under "refuse", a start page whose `load` comes late (an image never answered) is read like the crawler reads it, and the job crawls to done', { timeout: 240_000 }, async () => {
  const home = newHome();
  const { id } = await addJob('v2/stuck/late-load', { ...calmOnly, ...refuseQueue() });
  // The member's previous chunk ran on fixture-1: under "refuse" its version must be known.
  writeJobStatus({ ...loadJobIn(home, id)!, appVersion: { members: { desktop: 'fixture-1' }, change: null } });
  const prev = fx.onRequest;
  fx.onRequest = (hit) => (hit.path === '/v2/stuck/slow.png' ? 'hold' : prev?.(hit));
  const lines: string[] = [];
  let st: JobStatus;
  try {
    st = await untilSettled(home, id, { log: (m) => lines.push(m), stallBackoffMs: 1 }, 5);
  } finally {
    fx.onRequest = prev;
  }
  const jobLog = readFileSync(join(home, 'jobs', `${id}.log`), 'utf8');
  assert.equal(st.state, 'done', `${JSON.stringify(st)}\n${jobLog}`);
  assert.match(jobLog, /member desktop: app version fixture-1 \(previous chunk: fixture-1\)/);
  assert.ok(!/could not be read/.test(jobLog), jobLog);
});

test('review round 2, N2: an outage of a few minutes under "refuse" holds the job (no chunk, its own counter, never a stall) and the job crawls on once the version reads again', { timeout: 240_000 }, async () => {
  const home = newHome();
  const { id } = await addJob('v2/stuck/', { ...calmOnly, ...refuseQueue() });
  // Three minutes into the outage: two readings failed already.
  const since = new Date(Date.now() - 3 * 60_000).toISOString();
  writeJobStatus({ ...loadJobIn(home, id)!, appVersion: { members: { desktop: 'fixture-1' }, change: null }, backoff: { stalls: 0, notBefore: since, versionWaits: 2, versionWaitSince: since } as JobStatus['backoff'] });
  let reads = 0;
  const lines: string[] = [];
  const opts = {
    log: (m: string) => lines.push(m), stallBackoffMs: 1,
    // Down for three more readings (connection refused), then up.
    detectAppVersion: async () => {
      reads++;
      if (reads <= 3) throw new Error('page.goto: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:9/');
      return 'fixture-1';
    },
  };
  const st = await untilSettled(home, id, opts, 8);
  const jobLog = readFileSync(join(home, 'jobs', `${id}.log`), 'utf8');
  assert.equal(st.state, 'done', `${JSON.stringify(st)}\n${jobLog}`);
  assert.equal(reads, 4);
  assert.equal(st.backoff ?? null, null, 'the counter is gone once the version read again');
  assert.equal((jobLog.match(/could not be read \(page\.goto: net::ERR_CONNECTION_REFUSED/g) ?? []).length, 3, jobLog);
  assert.match(jobLog, /queue\.appVersionChange is "refuse": chunk not run; waiting \d+ s, next reading at \S+ \(reading 3 in a row, unreadable for 3 min of the 4 h limit\)/);
  assert.match(jobLog, /app version of member desktop: read again after 5 failed readings in a row/);
});

test('review round 2, N2: under "refuse", a version unreadable past queue.appVersionUnknownLimitSec fails the job with a message naming the cause, and no chunk ever runs', { timeout: 60_000 }, async () => {
  const home = newHome();
  const { id } = await addJob('v2/stuck/', refuseQueue({ appVersionUnknownLimitSec: 1 }));
  writeJobStatus({ ...loadJobIn(home, id)!, appVersion: { members: { desktop: 'fixture-1' }, change: null } });
  let crawled = 0;
  const opts = {
    log: () => {}, stallBackoffMs: 1,
    detectAppVersion: async () => { throw new ProbeCutError('stuck', "the app version probe's start page load did not settle within 85 s"); },
    deps: { crawl: async () => { crawled++; throw new Error('the chunk must not run'); } },
  };
  let st = loadJobIn(home, id)!;
  const states: string[] = [];
  for (let i = 0; i < 200 && st.state === 'queued'; i++) {
    await runWorker({ ...opts, maxCycles: 1 });
    st = loadJobIn(home, id)!;
    states.push(st.state);
    if (st.state === 'queued') {
      // Each wait is in the job record: what it waits for and when the next reading is due.
      // Crawl follow-ups (review F4): structured, at the top of the job record (backoff.waitingFor was words).
      assert.equal(st.waitingFor?.reason, 'version');
      assert.equal(st.waitingFor?.member, 'desktop');
      assert.equal(st.waitingFor?.notBefore, st.backoff?.notBefore);
      assert.ok(Number.isFinite(Date.parse(st.backoff!.notBefore)));
      assert.equal(st.backoff?.stalls, 0, 'never a stall');
      await new Promise((r) => setTimeout(r, 50));
    }
  }
  assert.equal(crawled, 0, 'no chunk ran');
  assert.equal(st.state, 'failed', JSON.stringify(st));
  assert.equal(st.error?.code, 'app-unreachable', 'its own code (crawl follow-ups, review F3)');
  assert.equal(st.waitingFor ?? null, null);
  assert.match(st.error?.message ?? '', /^start page unreadable: the app version of member desktop could not be read for \d+ s \(\d+ readings in a row since \S+; queue\.appVersionUnknownLimitSec is 1\); queue\.appVersionChange is "refuse", so no chunk ran\. Last reading: the app version probe's start page load did not settle within 85 s$/);
  assert.ok(states.length >= 2, 'it waited before it failed');
});

test('review round 2 (planner ruling on N7): a start page that cannot be read on a member\'s first chunk backs off instead of running the chunk, under "warn" too', async () => {
  const home = newHome();
  const { id } = await addJob('v2/stuck/');
  let crawled = 0;
  const lines: string[] = [];
  await runWorker({
    log: (m) => lines.push(m), maxCycles: 1,
    detectAppVersion: async () => { throw new ProbeCutError('stuck', "the app version probe's version read did not settle within 60 s"); },
    deps: { crawl: async () => { crawled++; throw new Error('the chunk must not run'); } },
  });
  const st = loadJobIn(home, id)!;
  assert.equal(crawled, 0, 'the chunk was not run');
  assert.equal(st.state, 'queued');
  assert.equal(st.backoff?.versionWaits, 1);
  assert.equal(st.backoff?.stalls, 0);
  const due = Date.parse(st.backoff!.notBefore) - Date.now();
  assert.ok(due > 50_000 && due <= 60_000, `the first wait is 60 s (${due} ms)`);
  const jobLog = readFileSync(join(home, 'jobs', `${id}.log`), 'utf8');
  assert.match(jobLog, /could not be read \(the app version probe's version read did not settle within 60 s\); it is the member's first chunk: chunk not run; waiting 60 s, next reading at /);
  assert.match(jobLog, /re-queued as cycle 1 \(waiting for the app version of member desktop/);
});

test('review round 2, N2: a cancel while the job waits out a version backoff ends the worker\'s wait at once; the job ends cancelled', { timeout: 60_000 }, async () => {
  const home = newHome();
  const { id } = await addJob('v2/stuck/', refuseQueue());
  const now = new Date().toISOString();
  writeJobStatus({
    ...loadJobIn(home, id)!, appVersion: { members: { desktop: 'fixture-1' }, change: null },
    backoff: { stalls: 0, notBefore: new Date(Date.now() + 60_000).toISOString(), versionWaits: 1, versionWaitSince: now } as JobStatus['backoff'],
  });
  let crawled = 0;
  let asked = 0;
  setTimeout(() => { asked = Date.now(); cancelJob(loadJobIn(home, id)!); }, 1000);
  const r = await Promise.race([
    runWorker({ log: () => {}, detectAppVersion: async () => 'fixture-1', deps: { crawl: async () => { crawled++; throw new Error('the chunk must not run'); } } }),
    new Promise<'slept'>((res) => setTimeout(() => res('slept'), 15_000)),
  ]);
  assert.notEqual(r, 'slept', 'the worker was still waiting out the backoff 14 s after the cancel');
  assert.ok(asked > 0 && Date.now() - asked < 5000, `returned ${Date.now() - asked} ms after the cancel`);
  assert.equal(loadJobIn(home, id)!.state, 'cancelled');
  assert.equal(crawled, 0);
});

// ---------- signals (review, finding 2) ----------

for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP', 'SIGKILL'] as const) {
  test(`review, finding 2: ${sig} to a \`queue run\` worker stuck in a page step leaves no browser process behind${sig === 'SIGKILL' ? '' : ', the job queued and nothing recorded as a page that closed by itself'}`, { timeout: 180_000 }, async () => {
    const home = newHome();
    const { id, out } = await addJob('v2/stuck/freezer');
    const env: NodeJS.ProcessEnv = { ...process.env, ARIADNE_HOME: home };
    delete env.NODE_TEST_CONTEXT;
    const child = spawn(process.execPath, ['--import', 'tsx', 'src/cli.ts', 'queue', 'run'], { cwd: REPO, env });
    let err = '';
    child.stderr.on('data', (d) => { err += d; });
    const exited = new Promise<number | null>((r) => child.on('exit', (code) => r(code)));
    try {
      await whenRequested('/v2/stuck/froze');
      await new Promise((r) => setTimeout(r, 1000));
      // Everything the worker started (the crawler's browser and its helpers), by parent pid.
      const tree = descendants(child.pid!);
      assert.ok(tree.length > 0, 'the worker runs a browser');
      child.kill(sig);
      const code = await Promise.race([exited, new Promise<'alive'>((r) => setTimeout(() => r('alive'), 30_000))]);
      assert.notEqual(code, 'alive', `the worker was still up 30 s after ${sig}\n${err}`);
      assert.deepEqual(await goneWithin(tree, 10_000), [], `no process the worker started is left after ${sig}`);
      if (sig === 'SIGKILL') return;
      assert.equal(code, 0, err);
      const st = loadJobIn(home, id)!;
      assert.equal(st.state, 'queued', JSON.stringify(st));
      assert.equal(st.pid, null);
      const runDir = st.lastRunDir ?? join(out, readdirSync(out).find((n) => n.startsWith('fixture-'))!);
      const cp = cpOf(runDir);
      assertResumableCheckpoint(cp, 'checkpoint.json');
      assert.equal(cp.graph.snapshot.status, 'interrupted');
      assert.deepEqual(cp.graph.snapshot.stats.pageTimeoutLog ?? [], [], 'no page timeout recorded under the signal');
      const jobLog = readFileSync(join(home, 'jobs', `${id}.log`), 'utf8');
      assert.ok(!/closed by itself/.test(jobLog), jobLog);
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    }
  });
}
