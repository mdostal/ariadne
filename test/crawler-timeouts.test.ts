// Triage t-042: one slow page must not fail a whole queue chunk. A navigation (entry URL or replay)
// that times out, or a screenshot that times out, is recorded against its state or edge and the
// session goes on in a fresh page. A state whose reaching ended in timeouts stays queued with its
// untried actions, retried TIMEOUT_RETRY_SPACING turns later, for up to MAX_STATE_TIMEOUT_ATTEMPTS
// attempts. At MAX_CONSECUTIVE_PAGE_TIMEOUTS in a row the start page is loaded once: if it loads, only
// a part of the app hangs, the session goes on and the attempt is charged; if not (or the browser is
// dead) the session ends, and the attempts charged during that run are refunded. Only confirmed
// attempts reach the checkpoint. The pages are the fixture's /v2/hang/ section
// (test/fixtures/README.md). Its hang routes count requests per fixture, so each test starts its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { chromium, type Page } from 'playwright';
import { buildConfig, type CrawlConfig } from '../src/config.ts';
import { Crawler, isPageTimeout, MAX_CONSECUTIVE_PAGE_TIMEOUTS, MAX_STATE_TIMEOUT_ATTEMPTS, pickNextToExplore, TIMEOUT_RETRY_SPACING, type CrawlOptions } from '../src/crawler.ts';
import type { CheckpointV2 } from '../src/crawl/frontier.ts';
import { memberRefusal } from '../src/crawl/queue.ts';
import type { Graph } from '../src/model.ts';
import { startFixture, type Fixture } from './fixtures/server.ts';

function out(t: { after(fn: () => void): void }): string {
  const d = mkdtempSync(join(tmpdir(), 'ariadne-timeouts-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  return d;
}

async function fixture(t: { after(fn: () => Promise<void>): void }): Promise<Fixture> {
  const fx = await startFixture();
  t.after(() => fx.close());
  return fx;
}

function cfgFor(fx: Fixture, outDir: string, start: string, navigationTimeoutMs: number): CrawlConfig {
  return buildConfig({
    target: 'fixture',
    startUrl: `${fx.url}${start}`,
    budget: { maxStates: 30, maxDepth: 4, timeLimitSec: 600, perRouteCap: 6, maxActionsPerState: 40, maxSelectOptions: 2 },
    politeness: { actionDelayMs: 250, settleTimeoutMs: 1000, navigationTimeoutMs, maxLoadAvg: 0, loadWaitSec: 1 },
    outDir,
  });
}

const full = { viewport: 'desktop', mode: 'full', sessionLimitSec: 600 } as const satisfies Partial<CrawlOptions>;
const cpOf = (runDir: string): CheckpointV2 => JSON.parse(readFileSync(join(runDir, 'checkpoint.json'), 'utf8')) as CheckpointV2;
const byRoute = (g: Graph, route: string) => g.states.find((s) => s.route === route);

/** Playwright's message for a navigation another one interrupted (playwright-core Frame.goto, NavigationAbortedError), as page.goto reports it. */
const interrupted = (from: string, to: string): string => `page.goto: Navigation to "${from}" is interrupted by another navigation to "${to}"`;

test('isPageTimeout: Playwright timeouts, network-level navigation failures, interrupted navigations and crashed pages; never our own block', () => {
  const lookAlike = new Error('page.goto: Timeout 30000ms exceeded.');
  lookAlike.name = 'TimeoutError';
  assert.equal(isPageTimeout(new Error('page.goto: net::ERR_TIMED_OUT at https://x.test/')), true);
  assert.equal(isPageTimeout(new Error('page.goto: net::ERR_CONNECTION_RESET at https://x.test/')), true);
  assert.equal(isPageTimeout(new Error('page.goto: Navigation failed because page crashed!')), true);
  // Review round 2: the same class of failure as a timeout (the old page still had a load pending).
  assert.equal(isPageTimeout(new Error(interrupted('https://x.test/shot/short', 'https://x.test/shot/'))), true);
  assert.equal(isPageTimeout(new Error(`${interrupted('https://x.test/a', 'https://x.test/b')}\nCall log:\n  - navigating to "https://x.test/a", waiting until "domcontentloaded"`)), true);
  assert.equal(isPageTimeout(new Error('page.goto: net::ERR_BLOCKED_BY_CLIENT at https://x.test/private')), false);
  assert.equal(isPageTimeout(new Error('Execution context was destroyed')), false);
  assert.equal(isPageTimeout(new Error('pause interrupted')), false);
  assert.equal(isPageTimeout(lookAlike), false, 'only a real Playwright TimeoutError counts, not a look-alike');
});

test('t-042: pages that hang on revisit are recorded and retried, an entry URL that only timed out is kept, and the full-mode chunk completes with every other state explored', async (t) => {
  const fx = await fixture(t);
  const dir = out(t);
  const lines: string[] = [];
  // Before the fix, the Docs page's entry-URL timeout was rethrown and ended the session as an error.
  const { graph, runDir } = await new Crawler({ ...full, config: cfgFor(fx, dir, 'v2/hang/', 3000), log: (m) => lines.push(m) }).run();
  const s = graph.snapshot;

  // The chunk completed: the frontier emptied, the session counted once.
  assert.equal(s.status, 'complete', `${s.status}: ${s.stopReason}`);
  assert.equal(cpOf(runDir).chunk.completed, 1);
  assert.equal(cpOf(runDir).timeoutAttempts, undefined, 'no attempt left pending');

  const docs = byRoute(graph, '/v2/hang/docs');
  const flaky = byRoute(graph, '/v2/hang/flaky');
  assert.ok(docs && flaky, 'both pages were recorded on their first visit');
  const log = s.stats.pageTimeoutLog ?? [];

  // Docs: each attempt timed out on both entry-URL tries (its click replay hangs too); it stayed queued
  // and was tried again, then given up after MAX_STATE_TIMEOUT_ATTEMPTS, with its URL.
  const docsNav = log.filter((x) => x.kind === 'navigation' && x.stateId === docs.id);
  assert.equal(docsNav.length, 2 * MAX_STATE_TIMEOUT_ATTEMPTS, JSON.stringify(log));
  for (const x of docsNav) {
    assert.equal(x.url, `${fx.url}v2/hang/docs`);
    assert.equal(x.action, null);
    assert.match(x.message, /Timeout 3000ms exceeded/);
  }
  assert.deepEqual(s.stats.givenUpStates?.map((g) => [g.stateId, g.url, g.attempts]), [[docs.id, `${fx.url}v2/hang/docs`, MAX_STATE_TIMEOUT_ATTEMPTS]]);
  assert.equal(s.stats.unreachableStates, 1);
  assert.equal(lines.filter((l) => l.includes(`${docs.id}: attempt `)).length, MAX_STATE_TIMEOUT_ATTEMPTS - 1);

  // Flaky: its entry URL timed out twice, then the click replay reached it. The timeouts say nothing
  // about the URL, so the state keeps its entry URL (and was explored from the replay).
  assert.equal(log.filter((x) => x.kind === 'navigation' && x.stateId === flaky.id).length, 2);
  assert.equal(flaky.entryUrl, `${fx.url}v2/hang/flaky`);
  assert.ok(flaky.explored);
  assert.equal(s.stats.pageTimeouts, log.length);

  // Each timeout was followed by a fresh page, and the crawl went on: the states after them were explored and shot.
  assert.equal(lines.filter((l) => /~ fresh page \(after a /.test(l)).length, log.length);
  for (const route of ['/v2/hang/guide', '/v2/hang/guide/part-2', '/v2/hang/notes']) {
    const st = byRoute(graph, route);
    assert.ok(st?.explored, `${route} explored`);
    assert.ok(st.screenshot, `${route} has a screenshot`);
  }
  assert.ok(graph.states.every((st) => st.explored), 'nothing left queued');

  // The safety guarantees are unchanged: only GET requests, nothing outside the section requested.
  assert.ok(fx.hits.length > 0);
  assert.deepEqual(fx.hits.filter((h) => h.method !== 'GET'), []);
  assert.deepEqual(fx.hits.filter((h) => !h.path.startsWith('/v2/hang/') && h.path !== '/robots.txt').map((h) => h.path), []);
  assert.deepEqual(graph.edges.filter((e) => e.activated && e.risk !== null && e.risk !== 'outbound'), []);

  // Stored as such: graph.json and stats_json in graph.sqlite hold the timeouts.
  const back = JSON.parse(readFileSync(join(runDir, 'graph.json'), 'utf8')) as Graph;
  assert.deepEqual(back.snapshot.stats.pageTimeoutLog, log);
  const db = new DatabaseSync(join(runDir, 'graph.sqlite'));
  try {
    const row = db.prepare('SELECT stats_json, app_version_changes_json FROM snapshots').get() as { stats_json: string; app_version_changes_json: string | null };
    const stats = JSON.parse(row.stats_json) as Graph['snapshot']['stats'];
    assert.equal(stats.pageTimeouts, log.length);
    assert.equal(stats.givenUpStates?.length, 1);
    assert.equal(row.app_version_changes_json, null, 'no app version change: NULL');
  } finally {
    db.close();
  }
});

/** The calibration capture gives up here: a capture at least this slow is slow enough. */
const CALIBRATION_CAP_MS = 30_000;

/**
 * How long a full-page capture of /v2/hang/shot/long takes on this host right now (the crawler's own
 * clip: 32,000 px), in ms, at most CALIBRATION_CAP_MS. The tall-page test sets its timeouts relative to it.
 */
async function captureMs(url: string): Promise<number> {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    const t0 = Date.now();
    try {
      await page.screenshot({ type: 'png', scale: 'css', animations: 'disabled', fullPage: true, clip: { x: 0, y: 0, width: 16383, height: 32000 }, timeout: CALIBRATION_CAP_MS });
    } catch (e) {
      if ((e as Error).name !== 'TimeoutError') throw e;
    }
    return Math.min(Date.now() - t0, CALIBRATION_CAP_MS);
  } finally {
    await browser.close();
  }
}

test('t-042: a screenshot that times out on a very tall page does not hold the next navigation: the page is replaced, and nothing else times out', async (t) => {
  const fx = await fixture(t);
  const dir = out(t);
  // The cause on flayr: a timed-out capture keeps running in the renderer, and the same page's next
  // page.goto waits for it. The timeouts are relative to this host's capture time T: the screenshot
  // times out after CAP (long enough for Playwright's preparation, so the capture itself is under
  // way), and a navigation after NAV, well inside what is left of T. On the old page, the next
  // navigation (back to the reading list) would wait about T - CAP > NAV and time out.
  const T = await captureMs(`${fx.url}v2/hang/shot/long`);
  const CAP = Math.max(1000, Math.min(5000, Math.floor(T / 4)));
  if (T - CAP < 3 * 1500) {
    t.skip(`this host captures the long page in ${T} ms: too fast to hold a navigation`);
    return;
  }
  const NAV = Math.max(1500, Math.min(10_000, Math.floor((T - CAP) / 3)));
  const calibration = `T ${T} ms, CAP ${CAP} ms, NAV ${NAV} ms`;
  const lines: string[] = [];
  const { graph } = await new Crawler({
    ...full, config: cfgFor(fx, dir, 'v2/hang/shot/', NAV), captureTimeoutMs: CAP, log: (m) => lines.push(`${new Date().toISOString().slice(11, 23)} ${m}`),
  }).run();
  const s = graph.snapshot;
  assert.equal(s.status, 'complete', `${s.status}: ${s.stopReason}`);
  const long = byRoute(graph, '/v2/hang/shot/long');
  const short = byRoute(graph, '/v2/hang/shot/short');
  assert.ok(long && short);
  const log = s.stats.pageTimeoutLog ?? [];
  // The long page's capture timed out: recorded against it, the state kept without an image...
  const shot = log.filter((x) => x.kind === 'screenshot' && x.stateId === long.id);
  assert.equal(shot.length, 1, `${calibration}: ${JSON.stringify(log)}\n${lines.join('\n')}`);
  assert.equal(shot[0].url, `${fx.url}v2/hang/shot/long`);
  // Kept without an image, or (review of the dead-page change, finding 3) with the viewport-height shot
  // tried after the full-page one timed out, which then says so; since review round 2 (N3) that shot is
  // taken in a fresh page.
  if (long.screenshot !== null) {
    assert.ok(long.screenshot.height < long.pageHeight, `${calibration}: a cut image`);
    assert.match(long.screenshotNote ?? '', /^shot at viewport height in a fresh page: the full-page shot did not finish within /);
  }
  // ...and no navigation timed out afterwards: the fresh page loaded at once.
  assert.deepEqual(log.filter((x) => x.kind !== 'screenshot'), [], `${calibration}: ${JSON.stringify(log)}\n${lines.join('\n')}`);
  assert.ok(lines.some((l) => l.includes('~ fresh page (after a screenshot timeout)')));
  // The other pages were explored. At a 1 s capture limit a busy host may time out their (small)
  // captures too: then each is its own screenshot timeout, never a navigation one.
  for (const st of [short, byRoute(graph, '/v2/hang/shot')!]) {
    assert.ok(st.explored, `${st.route} explored`);
    assert.ok(st.screenshot || log.some((x) => x.kind === 'screenshot' && x.stateId === st.id), `${st.route}: an image, or its own screenshot timeout`);
  }
});

/** A full-mode session at /v2/hang/ during which the app goes down once the hub and Docs are recorded; the app is back after it. */
async function outageMidHub(fx: Fixture, cfg: CrawlConfig, lines: string[]): Promise<{ graph: Graph; runDir: string }> {
  let added = 0;
  try {
    return await new Crawler({
      ...full, config: cfg,
      log: (m) => {
        lines.push(m);
        // Down once the hub and Docs are recorded: the hub's Flaky, Guide, Notes and Never loads are untried.
        if (/^\s+\+ state /.test(m) && ++added === 2) fx.hang = true;
      },
    }).run();
  } finally {
    fx.hang = false;
  }
}

test(`t-042: the app goes down mid-hub: ${MAX_CONSECUTIVE_PAGE_TIMEOUTS} timeouts in a row end the session, the hub stays queued with its untried actions and its attempts refunded, and a resume once the app is back finds Notes`, async (t) => {
  const fx = await fixture(t);
  const dir = out(t);
  const cfg = cfgFor(fx, dir, 'v2/hang/', 1500);
  const lines: string[] = [];
  const { graph, runDir } = await outageMidHub(fx, cfg, lines);
  const s = graph.snapshot;
  // Not an error: a resumable stop, not counted as a finished chunk; the queue fails it 'internal' with the reason.
  assert.equal(s.status, 'interrupted');
  assert.match(s.stopReason ?? '', new RegExp(`^page timeouts: ${MAX_CONSECUTIVE_PAGE_TIMEOUTS} in a row, the last a navigation timeout at http`));
  assert.deepEqual(memberRefusal(s.status, s.stopReason), { code: 'internal', message: s.stopReason });
  const cp = cpOf(runDir);
  assert.equal(cp.chunk.completed, 0);
  assert.ok((s.stats.pageTimeouts ?? 0) >= MAX_CONSECUTIVE_PAGE_TIMEOUTS);
  // Final review (F1): before stopping, the start page was loaded once, in a fresh page. It did not load
  // (the app is down), so the session stopped as before; the check is not counted as a page timeout.
  assert.equal(lines.filter((l) => l.includes('~ fresh page (start-page check')).length, 1, lines.join('\n'));
  assert.equal(lines.filter((l) => l.includes(`the start page did not load either at ${fx.url}v2/hang/`)).length, 1, lines.join('\n'));
  assert.ok(!lines.some((l) => l.includes('the start page loaded')));
  assert.equal(s.stats.pageTimeouts, s.stats.pageTimeoutLog?.length);
  assert.equal(lines.filter((l) => / timeout .*\[\d+ in a row\]$/.test(l)).length, s.stats.pageTimeouts);

  // Nothing was given up or marked explored: the hub and Docs are both still queued, in frontier order.
  // The hub's attempt ended in timeouts, so it waited (TIMEOUT_RETRY_SPACING) and Docs had the next turn,
  // cut short by the fifth timeout; the spacing is per session, so the hub is first again.
  const hub = byRoute(graph, '/v2/hang')!;
  const docs = byRoute(graph, '/v2/hang/docs')!;
  assert.deepEqual(graph.states.map((st) => [st.route, st.explored]), [['/v2/hang', false], ['/v2/hang/docs', false]]);
  assert.deepEqual(cp.frontier.entries.map((e) => e.stateId), [hub.id, docs.id]);
  assert.ok(lines.some((l) => l.startsWith(`explore ${docs.id} `)), 'Docs had the turn after the hub\'s attempt');
  assert.equal(s.stats.unreachableStates, 0);
  assert.equal(s.stats.givenUpStates, undefined);
  // Review round 2: the hub's attempt was charged during the run of timeouts that stopped the session
  // (no page loaded after it), so it was refunded: nothing is persisted against the outage.
  assert.equal(cp.timeoutAttempts, undefined);
  assert.ok(lines.some((l) => l.includes(`${hub.id}: 1 attempt charged during the run of timeouts refunded (0 of ${MAX_STATE_TIMEOUT_ATTEMPTS} used)`)), lines.join('\n'));
  // Its untried actions are pending: the only edge it has is the one to Docs.
  assert.deepEqual(graph.edges.filter((e) => e.from === hub.id && e.activated).map((e) => e.targetUrl ?? e.to), [docs.id]);
  assert.equal(byRoute(graph, '/v2/hang/notes'), undefined);

  // The app is back: a resume explores the hub again, from its first action on, and finds Notes.
  const resumed = await new Crawler({ ...full, config: cfg, resumeDir: runDir, log: () => {} }).run();
  const g2 = resumed.graph;
  assert.equal(g2.snapshot.status, 'complete', `${g2.snapshot.status}: ${g2.snapshot.stopReason}`);
  const notes = byRoute(g2, '/v2/hang/notes');
  assert.ok(notes?.explored, 'Notes was found and explored');
  assert.equal(notes.parent, hub.id);
  assert.ok(byRoute(g2, '/v2/hang')!.explored);
  assert.equal(cpOf(runDir).timeoutAttempts, undefined, 'the hub\'s attempts were cleared once it was explored');
  assert.deepEqual(fx.hits.filter((h) => h.method !== 'GET'), []);
});

test('t-042 review round 2: an outage mid-hub, then a resume whose attempt at the hub still times out: the outage uses up no attempt, and the hub is explored and Notes found once the app answers', async (t) => {
  const fx = await fixture(t);
  const dir = out(t);
  const cfg = cfgFor(fx, dir, 'v2/hang/', 1500);
  const { graph, runDir } = await outageMidHub(fx, cfg, []);
  assert.match(graph.snapshot.stopReason ?? '', /^page timeouts: /);
  const hub = byRoute(graph, '/v2/hang')!;
  assert.equal(cpOf(runDir).timeoutAttempts, undefined, 'the outage\'s attempts were refunded');
  const timeoutsBefore = graph.snapshot.stats.pageTimeouts ?? 0;

  // The resume's attempt at the hub times out once more (the app is down for both of its loads), then
  // the app answers again. Before the refund the hub came back with 2 of its 3 attempts used, so this
  // attempt gave it up for good, and Notes (reachable only through it) was never found.
  const lines: string[] = [];
  let downs = 0;
  let resumed: { graph: Graph; runDir: string };
  try {
    resumed = await new Crawler({
      ...full, config: cfg, resumeDir: runDir,
      log: (m) => {
        lines.push(m);
        if (downs === 0 && m.startsWith(`explore ${hub.id} `)) {
          downs++;
          fx.hang = true;
        }
        if (/\[2 in a row\]$/.test(m)) fx.hang = false;
      },
    }).run();
  } finally {
    fx.hang = false;
  }
  const g2 = resumed.graph;
  const s2 = g2.snapshot;
  assert.equal(s2.status, 'complete', `${s2.status}: ${s2.stopReason}\n${lines.join('\n')}`);
  assert.ok((s2.stats.pageTimeouts ?? 0) >= timeoutsBefore + 2, 'the resume timed out while the app was down');
  // The resume's attempt was the hub's first: the outage of session 1 had used none.
  assert.ok(lines.some((l) => l.includes(`${hub.id}: attempt 1 of ${MAX_STATE_TIMEOUT_ATTEMPTS} ended in a page timeout`)), lines.join('\n'));
  assert.ok(byRoute(g2, '/v2/hang')!.explored, 'the hub was explored');
  const notes = byRoute(g2, '/v2/hang/notes');
  assert.ok(notes?.explored, 'Notes was found and explored');
  assert.equal(notes.parent, hub.id);
  // Only Docs, which hangs on every revisit, is ever given up; never the hub.
  assert.ok((s2.stats.givenUpStates ?? []).every((x) => x.stateId !== hub.id), JSON.stringify(s2.stats.givenUpStates));
  assert.deepEqual(fx.hits.filter((h) => h.method !== 'GET'), []);
});

test(`t-042: a timed-out state waits ${TIMEOUT_RETRY_SPACING} other states' turns before it is tried again`, async (t) => {
  const fx = await fixture(t);
  const dir = out(t);
  const order: string[] = [];
  const { graph } = await new Crawler({
    ...full, config: cfgFor(fx, dir, 'v2/hang/', 3000),
    log: (m) => {
      const e = /^explore (\S+) /.exec(m);
      if (e) order.push(e[1]);
    },
  }).run();
  assert.equal(graph.snapshot.status, 'complete', `${graph.snapshot.status}: ${graph.snapshot.stopReason}`);
  const docs = byRoute(graph, '/v2/hang/docs')!;
  const turns = order.flatMap((id, i) => (id === docs.id ? [i] : []));
  assert.equal(turns.length, MAX_STATE_TIMEOUT_ATTEMPTS, order.join(' '));
  // Between two attempts at Docs, other states had their turns (all of them, when fewer were queued).
  for (let k = 1; k < turns.length; k++) {
    const between = turns[k] - turns[k - 1] - 1;
    const othersLeft = order.slice(turns[k - 1] + 1).filter((id) => id !== docs.id).length;
    assert.ok(between >= Math.min(TIMEOUT_RETRY_SPACING, othersLeft), `attempts ${k} and ${k + 1} at Docs: ${between} turns apart (${order.join(' ')})`);
  }
});

/**
 * Makes Page.goto (every page of this process: the crawler's fresh pages too) fail with Playwright's
 * interrupted-navigation error while `when(url)` says so, before anything is requested. Returns the undo.
 */
function interruptGotos(page: Page, other: string, when: (url: string) => boolean): () => void {
  const proto = Object.getPrototypeOf(page) as { goto: Page['goto'] };
  const orig = proto.goto;
  proto.goto = async function goto(this: Page, url: string, o?: Parameters<Page['goto']>[1]) {
    if (when(url)) throw new Error(interrupted(url, other));
    return orig.call(this, url, o);
  };
  return () => {
    proto.goto = orig;
  };
}

/** A full-mode session at /depth whose page loads are interrupted by another navigation once the second state is recorded, while `when` says so. */
async function depthWithInterruptions(fx: Fixture, dir: string, when: (url: string) => boolean): Promise<{ graph: Graph; runDir: string; lines: string[] }> {
  const lines: string[] = [];
  const undo: Array<() => void> = [];
  let added = 0;
  const crawler: Crawler = new Crawler({
    ...full, config: cfgFor(fx, dir, 'depth', 3000),
    log: (m) => {
      lines.push(m);
      // The crawler's page is private: reached here only to find the class whose goto is replaced.
      if (/^\s+\+ state /.test(m) && ++added === 2) undo.push(interruptGotos((crawler as unknown as { page: Page }).page, `${fx.url}elsewhere`, when));
    },
  });
  try {
    return { ...(await crawler.run()), lines };
  } finally {
    for (const u of undo) u();
  }
}

test('t-042 review round 2: a navigation interrupted by another one is recorded against its state and the crawl goes on in a fresh page', async (t) => {
  const fx = await fixture(t);
  const dir = out(t);
  let left = 1;
  const { graph, lines } = await depthWithInterruptions(fx, dir, () => left-- > 0);
  const s = graph.snapshot;
  // Before the fix the error was rethrown and ended the session as an error.
  assert.equal(s.status, 'complete', `${s.status}: ${s.stopReason}\n${lines.join('\n')}`);
  const log = s.stats.pageTimeoutLog ?? [];
  assert.equal(log.length, 1, JSON.stringify(log));
  assert.equal(log[0].kind, 'navigation');
  assert.match(log[0].message, /^page\.goto: Navigation to ".*" is interrupted by another navigation to "/);
  assert.ok(graph.states.some((st) => st.id === log[0].stateId), 'recorded against a state');
  assert.ok(lines.some((l) => l.includes('~ fresh page (after a navigation timeout)')));
  assert.ok(graph.states.every((st) => st.explored), 'every state explored');
  assert.equal(s.stats.givenUpStates, undefined);
});

test(`t-042 review round 2: interrupted navigations count toward the stop: ${MAX_CONSECUTIVE_PAGE_TIMEOUTS} in a row end the session resumably, their attempts refunded`, async (t) => {
  const fx = await fixture(t);
  const dir = out(t);
  const { graph, runDir, lines } = await depthWithInterruptions(fx, dir, () => true);
  const s = graph.snapshot;
  assert.equal(s.status, 'interrupted', `${s.status}: ${s.stopReason}\n${lines.join('\n')}`);
  assert.match(s.stopReason ?? '', new RegExp(`^page timeouts: ${MAX_CONSECUTIVE_PAGE_TIMEOUTS} in a row, the last a navigation timeout at http`));
  const log = s.stats.pageTimeoutLog ?? [];
  assert.equal(log.length, MAX_CONSECUTIVE_PAGE_TIMEOUTS);
  for (const x of log) assert.match(x.message, /is interrupted by another navigation to/);
  const cp = cpOf(runDir);
  assert.equal(cp.chunk.completed, 0);
  assert.equal(cp.timeoutAttempts, undefined, 'the attempts charged during the run were refunded');
  assert.equal(s.stats.givenUpStates, undefined);
  assert.ok(graph.states.length >= 2 && graph.states.some((st) => !st.explored));
});

// ---------- final review of t-042 / t-044 (F1, F2, F3) ----------

test(`t-042 final review (F1): a section hanging three levels deep does not wedge the crawl: at ${MAX_CONSECUTIVE_PAGE_TIMEOUTS} timeouts in a row the start page is loaded, the attempt is charged, the state is given up after ${MAX_STATE_TIMEOUT_ATTEMPTS} attempts and the healthy branch is explored`, async (t) => {
  const fx = await fixture(t);
  const dir = out(t);
  const deep = '/v2/hang/deep';
  const lines: string[] = [];
  const order: string[] = [];
  let hangFrom = Infinity;
  let res: { graph: Graph; runDir: string };
  try {
    res = await new Crawler({
      ...full, config: cfgFor(fx, dir, 'v2/hang/deep/', 3000),
      log: (m) => {
        lines.push(m);
        const e = /^explore \S+ d\d+ (\S+) /.exec(m);
        if (!e) return;
        order.push(e[1]);
        // The section starts to hang when Level C has its first turn: its own URL, its parent's and its
        // grandparent's all time out (2 + 2 + 1 = 5 in a row), while the start page and the healthy branch answer.
        if (e[1] === `${deep}/a/b/c` && fx.hangUnder === null) {
          fx.hangUnder = `${deep}/a`;
          hangFrom = fx.hits.length;
        }
      },
    }).run();
  } finally {
    fx.hangUnder = null;
  }
  const { graph, runDir } = res;
  const s = graph.snapshot;
  const all = lines.join('\n');

  // One session: it never ended with "5 in a row" (before the fix it did, on every session, with Level C
  // pinned at the head, no attempt charged and Step two and Step three never explored).
  assert.equal(s.status, 'complete', `${s.status}: ${s.stopReason}\n${all}`);
  assert.ok(!lines.some((l) => l.includes('page timeouts: ')), all);
  assert.equal(cpOf(runDir).chunk.completed, 1);
  assert.equal(cpOf(runDir).timeoutAttempts, undefined, 'no attempt left pending');

  const [a, b, c] = [`${deep}/a`, `${deep}/a/b`, `${deep}/a/b/c`].map((r) => byRoute(graph, r)!);
  assert.ok(a && b && c, 'the section was recorded before it hung');
  // Level C had its turn before Step two; after its first attempt the healthy branch was explored, and
  // only then (nothing else being queued) its second and third attempts ran.
  assert.deepEqual(order, [deep, `${deep}/a`, `${deep}/ok`, `${deep}/a/b`, `${deep}/ok/one`, `${deep}/a/b/c`, `${deep}/ok/one/two`, `${deep}/ok/one/two/three`, `${deep}/a/b/c`, `${deep}/a/b/c`]);

  // Each attempt: Level C's URL twice, Level B's twice, Section A's once. The fifth in a row loads the
  // start page in a fresh page; it loads, so the attempt ends there, charged at once (confirmed).
  const log = s.stats.pageTimeoutLog ?? [];
  const attempt = [c.id, c.id, b.id, b.id, a.id];
  assert.deepEqual(log.map((x) => x.stateId), Array.from({ length: MAX_STATE_TIMEOUT_ATTEMPTS }, () => attempt).flat(), JSON.stringify(log));
  assert.ok(log.every((x) => x.kind === 'navigation'));
  assert.equal(s.stats.pageTimeouts, log.length);
  assert.equal(lines.filter((l) => l.includes(`[${MAX_CONSECUTIVE_PAGE_TIMEOUTS} in a row]`)).length, MAX_STATE_TIMEOUT_ATTEMPTS, all);
  assert.equal(lines.filter((l) => l.includes('~ fresh page (start-page check')).length, MAX_STATE_TIMEOUT_ATTEMPTS, all);
  assert.equal(lines.filter((l) => l.includes('the start page loaded: the app is up')).length, MAX_STATE_TIMEOUT_ATTEMPTS, all);
  // One start-page request per check, plus none for anything else: the healthy branch is reached by its own URLs.
  const startHits = fx.hits.slice(hangFrom).filter((h) => h.path === `${deep}/`);
  assert.equal(startHits.length, MAX_STATE_TIMEOUT_ATTEMPTS, JSON.stringify(fx.hits.slice(hangFrom).map((h) => h.path)));
  for (let n = 1; n < MAX_STATE_TIMEOUT_ATTEMPTS; n++) {
    assert.ok(lines.some((l) => l.includes(`${c.id}: attempt ${n} of ${MAX_STATE_TIMEOUT_ATTEMPTS} ended in a page timeout; it stays queued`) && !l.includes('unconfirmed')), `attempt ${n} charged, confirmed\n${all}`);
  }
  assert.ok(!all.includes('refunded'), 'nothing was refunded: the app was up');

  // Given up after MAX_STATE_TIMEOUT_ATTEMPTS confirmed attempts, and only Level C.
  assert.deepEqual(s.stats.givenUpStates?.map((g) => [g.stateId, g.url, g.attempts]), [[c.id, `${fx.url}v2/hang/deep/a/b/c`, MAX_STATE_TIMEOUT_ATTEMPTS]]);
  assert.equal(s.stats.unreachableStates, 1);
  for (const route of [`${deep}/ok`, `${deep}/ok/one`, `${deep}/ok/one/two`, `${deep}/ok/one/two/three`]) {
    const st = byRoute(graph, route);
    assert.ok(st?.explored, `${route} explored`);
    assert.ok(st.screenshot, `${route} has a screenshot`);
  }
  assert.ok(graph.states.every((st) => st.explored), 'nothing left queued');

  // The safety guarantees are unchanged: only GET requests, nothing outside the section, no risky edge activated.
  assert.deepEqual(fx.hits.filter((h) => h.method !== 'GET'), []);
  assert.deepEqual(fx.hits.filter((h) => !h.path.startsWith('/v2/hang/deep/') && h.path !== '/robots.txt').map((h) => h.path), []);
  assert.deepEqual(graph.edges.filter((e) => e.activated && e.risk !== null && e.risk !== 'outbound'), []);
});

test('t-042 final review (F2): a session stopped during a run of timeouts writes only confirmed attempts to the checkpoint, and the resume counts only those', async (t) => {
  const fx = await fixture(t);
  const dir = out(t);
  const cfg = cfgFor(fx, dir, 'v2/hang/', 1500);
  const lines: string[] = [];
  const crawler: Crawler = new Crawler({
    ...full, config: cfg,
    log: (m) => {
      lines.push(m);
      if (!/: attempt 1 of \d+ ended in a page timeout/.test(m)) return;
      // Docs' attempt is confirmed (the hub loaded after its timeouts, for the replay): the outage starts here.
      if (!m.includes('unconfirmed')) fx.hang = true;
      // Flaky's attempt was charged during the outage (4 timeouts in a row, no page since): unconfirmed.
      // A stop request ends the session before the fifth.
      else crawler.requestStop();
    },
  });
  let first: { graph: Graph; runDir: string };
  try {
    first = await crawler.run();
  } finally {
    fx.hang = false;
  }
  const s = first.graph.snapshot;
  const all = lines.join('\n');
  const docs = byRoute(first.graph, '/v2/hang/docs')!;
  const flaky = byRoute(first.graph, '/v2/hang/flaky')!;
  assert.equal(s.status, 'interrupted', all);
  assert.ok(!(s.stopReason ?? '').includes('in a row'), `stopped by the request, not by the timeouts: ${s.stopReason}`);
  assert.ok(lines.some((l) => l.includes(`${docs.id}: attempt 1 of ${MAX_STATE_TIMEOUT_ATTEMPTS} ended in a page timeout; it stays queued`) && !l.includes('unconfirmed')), all);
  assert.ok(lines.some((l) => l.includes(`${flaky.id}: attempt 1 of ${MAX_STATE_TIMEOUT_ATTEMPTS} ended in a page timeout; it stays queued (unconfirmed until a page loads)`)), all);
  assert.ok(!all.includes(`[${MAX_CONSECUTIVE_PAGE_TIMEOUTS} in a row]`), all);
  // Before the fix the checkpoint held Flaky's unconfirmed attempt too, and the reload took it as confirmed.
  const cp = cpOf(first.runDir);
  assert.deepEqual(cp.timeoutAttempts, { [docs.id]: 1 });
  assert.deepEqual(cp.frontier.entries.map((e) => e.stateId).slice(0, 2), [docs.id, flaky.id], 'both still queued');
  assert.equal(s.stats.givenUpStates, undefined);

  // The app is back. Docs (which hangs on every revisit) continues from its one confirmed attempt and is
  // given up after two more; Flaky starts from none and is explored.
  const lines2: string[] = [];
  const resumed = await new Crawler({ ...full, config: cfg, resumeDir: first.runDir, log: (m) => lines2.push(m) }).run();
  const s2 = resumed.graph.snapshot;
  const all2 = lines2.join('\n');
  assert.equal(s2.status, 'complete', `${s2.status}: ${s2.stopReason}\n${all2}`);
  assert.ok(lines2.some((l) => l.includes(`${docs.id}: attempt 2 of ${MAX_STATE_TIMEOUT_ATTEMPTS} ended in a page timeout`)), all2);
  assert.deepEqual(s2.stats.givenUpStates?.map((g) => [g.stateId, g.attempts]), [[docs.id, MAX_STATE_TIMEOUT_ATTEMPTS]]);
  assert.ok(!all2.includes(`${flaky.id}: attempt 2 of`), all2);
  assert.ok(byRoute(resumed.graph, '/v2/hang/flaky')!.explored, 'Flaky was explored');
  assert.ok(byRoute(resumed.graph, '/v2/hang/notes')?.explored, 'Notes was found and explored');
  assert.equal(cpOf(first.runDir).timeoutAttempts, undefined);
  assert.deepEqual(fx.hits.filter((h) => h.method !== 'GET'), []);
});

test('t-042 final review (F3): pickNextToExplore takes the first state that is not waiting, else the one whose wait ends first', () => {
  const waits = (o: Record<string, number>): Map<string, number> => new Map(Object.entries(o));
  // Nothing waits, or the head does not: the head.
  assert.equal(pickNextToExplore(['a', 'b', 'c'], waits({})), 'a');
  assert.equal(pickNextToExplore(['a', 'b', 'c'], waits({ b: 9 })), 'a');
  // The head waits: the first entry that does not, however soon the head's wait ends.
  assert.equal(pickNextToExplore(['a', 'b', 'c'], waits({ a: 5, b: 6 })), 'c');
  assert.equal(pickNextToExplore(['a', 'b', 'c'], waits({ a: 5 })), 'b');
  // Every entry waits: the lowest retry turn, not the head (before the fix: 'a', back to back).
  assert.equal(pickNextToExplore(['a', 'b'], waits({ a: 8, b: 7 })), 'b');
  assert.equal(pickNextToExplore(['a', 'b', 'c'], waits({ a: 9, b: 12, c: 8 })), 'c');
  // A tie goes to frontier order; a single waiting entry is tried at once.
  assert.equal(pickNextToExplore(['a', 'b', 'c'], waits({ a: 7, b: 6, c: 6 })), 'b');
  assert.equal(pickNextToExplore(['a'], waits({ a: 40 })), 'a');
  // Waits of states no longer queued are ignored.
  assert.equal(pickNextToExplore(['a', 'b'], waits({ gone: 1, a: 8, b: 7 })), 'b');
});

test('t-042 final review (F3): when every queued state is waiting to be retried, the one whose wait ends first is next, so two such states take turns', async (t) => {
  const fx = await fixture(t);
  const dir = out(t);
  const order: string[] = [];
  const { graph } = await new Crawler({
    ...full, config: cfgFor(fx, dir, 'v2/hang/pair/', 1500),
    log: (m) => {
      const e = /^explore \S+ d\d+ (\S+) /.exec(m);
      if (e) order.push(e[1]);
    },
  }).run();
  const s = graph.snapshot;
  assert.equal(s.status, 'complete', `${s.status}: ${s.stopReason}`);
  // One and Two both hang on every revisit, and nothing else is queued. Before the fix the head ran back
  // to back: hub, one, two, one, one, two, two.
  const [one, two] = ['/v2/hang/pair/one', '/v2/hang/pair/two'];
  assert.deepEqual(order, ['/v2/hang/pair', one, two, one, two, one, two]);
  assert.deepEqual(s.stats.givenUpStates?.map((g) => [byRoute(graph, one)!.id === g.stateId ? one : two, g.attempts]), [[one, MAX_STATE_TIMEOUT_ATTEMPTS], [two, MAX_STATE_TIMEOUT_ATTEMPTS]]);
  assert.deepEqual(fx.hits.filter((h) => h.method !== 'GET'), []);
});
