// Triage t-042: one slow page must not fail a whole queue chunk. A navigation (entry URL or replay)
// that times out, or a screenshot that times out, is recorded against its state or edge and the
// session goes on in a fresh page. A state whose reaching ended in timeouts stays queued with its
// untried actions, retried TIMEOUT_RETRY_SPACING turns later, for up to MAX_STATE_TIMEOUT_ATTEMPTS
// attempts; only MAX_CONSECUTIVE_PAGE_TIMEOUTS in a row (or a dead browser) end the session, and the
// attempts charged during that run are refunded. The pages are the fixture's /v2/hang/ section
// (test/fixtures/README.md). Its hang routes count requests per fixture, so each test starts its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { chromium, type Page } from 'playwright';
import { buildConfig, type CrawlConfig } from '../src/config.ts';
import { Crawler, isPageTimeout, MAX_CONSECUTIVE_PAGE_TIMEOUTS, MAX_STATE_TIMEOUT_ATTEMPTS, TIMEOUT_RETRY_SPACING, type CrawlOptions } from '../src/crawler.ts';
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
  assert.equal(long.screenshot, null);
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
