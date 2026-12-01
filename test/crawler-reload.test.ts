// Triage t-056: a page that reloads (or navigates) by itself under the crawler must not fail the
// chunk. On flayr a redeploy made the app's pages reload onto the new build mid-chunk; the next page
// call, findControl's page.evaluateHandle, threw "Execution context was destroyed, most likely because
// of a navigation" and the job failed `internal`. Such an error is now recorded as its own kind
// (stats.pageReloads, never a page timeout), the state is reached again in a fresh page and the action
// tried again (MAX_RELOAD_RETRIES_PER_ACTION), and the start page's app version is read at once, with
// queue.appVersionChange applied. The pages are the fixture's /v2/reload/ section, which stages the
// race so it happens on every run (test/fixtures/pages/v2-reload.ts). Each test starts its own fixture.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { errors, type Browser, type BrowserContext, type Page } from 'playwright';
import { buildConfig, type CrawlConfig } from '../src/config.ts';
import { Crawler, isPageReloaded, isPageTimeout, MAX_RELOAD_RETRIES_PER_ACTION, MAX_STATE_TIMEOUT_ATTEMPTS, type CrawlOptions } from '../src/crawler.ts';
import type { CheckpointV2 } from '../src/crawl/frontier.ts';
import { memberRefusal } from '../src/crawl/queue.ts';
import type { AppVersionChange, Graph, PageReload } from '../src/model.ts';
import { RELOAD_HOLD_MS, RELOAD_HOLD_PATH } from './fixtures/pages/v2-reload.ts';
import { startFixture, type Fixture, type Hit } from './fixtures/server.ts';

function out(t: { after(fn: () => void): void }): string {
  const d = mkdtempSync(join(tmpdir(), 'ariadne-reload-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  return d;
}

async function fixture(t: { after(fn: () => Promise<void>): void }): Promise<Fixture> {
  const fx = await startFixture();
  t.after(() => fx.close());
  return fx;
}

/** The polite pause before an action: the staged reload lands in the page call after it, so the fixture must hold the page longer. */
const ACTION_DELAY_MS = 250;
assert.ok(RELOAD_HOLD_MS >= 4 * ACTION_DELAY_MS, 'the fixture holds a reloading page well past the pause before an action');

function cfgFor(fx: Fixture, outDir: string, start: string, over: Record<string, unknown> = {}): CrawlConfig {
  return buildConfig({
    target: 'fixture',
    startUrl: `${fx.url}${start}`,
    // Generous limits: these tests check the recovery, not the crawl's speed on a busy host.
    budget: { maxStates: 30, maxDepth: 4, timeLimitSec: 1800, perRouteCap: 6, maxActionsPerState: 40, maxSelectOptions: 2 },
    politeness: { actionDelayMs: ACTION_DELAY_MS, settleTimeoutMs: 1000, navigationTimeoutMs: 20000, maxLoadAvg: 0, loadWaitSec: 1 },
    outDir,
    ...over,
  });
}

const full = { viewport: 'desktop', mode: 'full', sessionLimitSec: 1800 } as const satisfies Partial<CrawlOptions>;
const cpOf = (runDir: string): CheckpointV2 => JSON.parse(readFileSync(join(runDir, 'checkpoint.json'), 'utf8')) as CheckpointV2;
const byRoute = (g: Graph, route: string) => g.states.find((s) => s.route === route);
/** The document requests (the reloading pages' blocking GETs and robots.txt left out), as paths in arrival order. */
const docs = (hits: Hit[]): string[] => hits.filter((h) => h.path !== RELOAD_HOLD_PATH && h.path !== '/robots.txt').map((h) => h.path);
/** Playwright's message for a page call whose document was replaced under it (the error flayr's chunk failed with). */
const DESTROYED = /^page\.evaluateHandle: Execution context was destroyed, most likely because of a navigation/;

/** Only GET requests, all inside `section` (and robots.txt), and no risky edge activated. */
function assertSafe(fx: Fixture, graph: Graph, section: string): void {
  assert.ok(fx.hits.length > 0);
  assert.deepEqual(fx.hits.filter((h) => h.method !== 'GET'), [], 'only GET requests were sent');
  assert.deepEqual(fx.hits.filter((h) => !h.path.startsWith(section) && h.path !== '/robots.txt').map((h) => h.path), []);
  assert.deepEqual(graph.edges.filter((e) => e.activated && e.risk !== null && e.risk !== 'outbound'), []);
}

test('isPageReloaded: Playwright 1.64.1\'s wording for a document replaced under a page call; never a timeout, a block, a crash or a closed page, context or browser', () => {
  // Frame's context teardown, and the rewrite of a failed evaluate (with a full stop), as the page methods report them.
  assert.equal(isPageReloaded(new Error('page.evaluateHandle: Execution context was destroyed, most likely because of a navigation')), true);
  assert.equal(isPageReloaded(new Error('page.evaluate: Execution context was destroyed, most likely because of a navigation.\nCall log:\n  - x')), true);
  assert.equal(isPageReloaded(new Error('locator.evaluateAll: Frame was detached')), true);
  assert.equal(isPageReloaded(new Error('page.content: Unable to retrieve content because the page is navigating and changing the content.')), true);
  // Chromium's own answer to a protocol call on a context that is gone.
  assert.equal(isPageReloaded(new Error('Protocol error (Runtime.callFunctionOn): Cannot find context with specified id')), true);
  // A closed page, context or browser stays fatal; so does everything that is not a navigation.
  assert.equal(isPageReloaded(new Error('page.evaluate: Target page, context or browser has been closed')), false);
  assert.equal(isPageReloaded(new Error('browserContext.newPage: Target page, context or browser has been closed')), false);
  assert.equal(isPageReloaded(new Error('page.goto: Navigation failed because page crashed!')), false);
  assert.equal(isPageReloaded(new Error('page.goto: net::ERR_BLOCKED_BY_CLIENT at https://x.test/private')), false);
  assert.equal(isPageReloaded(new Error('elementHandle.click: Element is not attached to the DOM')), false);
  assert.equal(isPageReloaded(new Error('Execution context was destroyed')), false, 'the bare wording is a worker\'s, not a page\'s');
  assert.equal(isPageReloaded(new Error('pause interrupted')), false);
  assert.equal(isPageReloaded(null), false);
  // The two kinds never overlap: a timeout is a timeout whatever its text, and a reload is no timeout.
  assert.equal(isPageReloaded(new errors.TimeoutError('page.evaluate: Timeout 3000ms exceeded while the Execution context was destroyed, most likely because of a navigation')), false);
  for (const m of ['page.evaluateHandle: Execution context was destroyed, most likely because of a navigation', 'locator.evaluateAll: Frame was detached', 'Protocol error (Runtime.callFunctionOn): Cannot find context with specified id']) {
    assert.equal(isPageTimeout(new Error(m)), false, m);
  }
});

test('t-056: a page that reloads itself under the control lookup no longer fails the chunk: the reload is recorded, the state reached again in a fresh page, the action performed, and the start page\'s version read at once', async (t) => {
  const fx = await fixture(t);
  const dir = out(t);
  const lines: string[] = [];
  // Before the fix this rejected with "page.evaluateHandle: Execution context was destroyed, most likely
  // because of a navigation" (Crawler.findControl <- perform <- explore <- loop), and the session ended as an error.
  const { graph, runDir } = await new Crawler({ ...full, config: cfgFor(fx, dir, 'v2/reload/'), log: (m) => lines.push(m) }).run();
  const s = graph.snapshot;
  const text = lines.join('\n');

  // The session completed: the frontier emptied and the chunk counts.
  assert.equal(s.status, 'complete', `${s.status}: ${s.stopReason}\n${text}`);
  assert.equal(s.stopReason, null);
  const cp = cpOf(runDir);
  assert.equal(cp.chunk.completed, 1);
  assert.equal(cp.timeoutAttempts, undefined, 'no attempt was charged');
  const keys = Object.keys(cp);
  assert.deepEqual([keys[0], keys[keys.length - 1]], ['checkpointVersion', 'totals'], 'the checkpoint has no new field around its first and last');

  // The state is not lost: it was explored, and the page behind its link was found through it.
  const once = byRoute(graph, '/v2/reload/once');
  const detail = byRoute(graph, '/v2/reload/once/detail');
  assert.ok(once && detail, text);
  assert.ok(once.explored && once.screenshot, 'Once is explored, with its screenshot');
  assert.deepEqual(graph.states.map((st) => st.route).sort(), ['/v2/reload', '/v2/reload/once', '/v2/reload/once/detail', '/v2/reload/steady']);
  assert.ok(graph.states.every((st) => st.explored), 'nothing left queued');
  assert.ok(graph.edges.some((e) => e.from === once.id && e.to === detail.id && e.activated), 'the action the reload interrupted was performed');
  assert.equal(detail.parent, once.id);

  // Recorded against the state and the edge, as its own kind: not a page timeout, no state given up.
  const log = s.stats.pageReloadLog ?? [];
  assert.equal(log.length, 1, JSON.stringify(log));
  assert.equal(s.stats.pageReloads, 1);
  assert.deepEqual({ ...log[0], at: '', message: '' }, { during: 'action', stateId: once.id, action: 'click link "Detail"', url: `${fx.url}v2/reload/once`, at: '', message: '' } satisfies PageReload);
  assert.match(log[0].message, DESTROYED);
  assert.ok(!Number.isNaN(Date.parse(log[0].at)));
  assert.equal(s.stats.pageTimeouts, undefined);
  assert.equal(s.stats.pageTimeoutLog, undefined);
  assert.equal(s.stats.givenUpStates, undefined);
  assert.equal(s.stats.unreachableStates, 0);
  assert.equal(s.stats.actionsFailed, 0);
  assert.ok(lines.some((l) => l.includes(`! page reloaded under the crawler (action) on ${once.id} (click link "Detail") at ${fx.url}v2/reload/once: page.evaluateHandle: Execution context was destroyed`)), text);
  assert.equal(lines.filter((l) => l.includes('~ fresh page (after the page reloaded under the crawler)')).length, 1);
  assert.ok(!lines.some((l) => / timeout/.test(l)), 'nothing is logged as a timeout');

  // The app version was read at once: the request after the page's own reload is the start page, then
  // the state again. The build had not changed, so nothing else is recorded.
  assert.equal(lines.filter((l) => l.includes(`app version: ${fx.url}v2/reload/once reloaded under the crawler; reading the start page's version at once`)).length, 1, text);
  const paths = docs(fx.hits);
  const visits = paths.flatMap((p, i) => (p === '/v2/reload/once' ? [i] : []));
  // Its link from the hub, the crawler's load to explore it, its own reload, the crawler's load again.
  assert.equal(visits.length, 4, paths.join(' '));
  assert.deepEqual(paths.slice(visits[2], visits[2] + 3), ['/v2/reload/once', '/v2/reload/', '/v2/reload/once'], paths.join(' '));
  assert.equal(s.appVersionChanges, undefined);
  assert.equal(s.appVersion, 'fixture-1');

  assertSafe(fx, graph, '/v2/reload/');

  // Stored as such: graph.json and stats_json in graph.sqlite hold the reload.
  const back = JSON.parse(readFileSync(join(runDir, 'graph.json'), 'utf8')) as Graph;
  assert.deepEqual(back.snapshot.stats.pageReloadLog, log);
  const db = new DatabaseSync(join(runDir, 'graph.sqlite'));
  try {
    const row = db.prepare('SELECT stats_json FROM snapshots').get() as { stats_json: string };
    assert.equal((JSON.parse(row.stats_json) as Graph['snapshot']['stats']).pageReloads, 1);
  } finally {
    db.close();
  }
});

/** A full-mode session at /v2/reload/ whose "Once" page reloads onto fixture-2: the fixture is redeployed as that page reloads itself. */
async function crawlWithRedeploy(fx: Fixture, dir: string, policy: 'warn' | 'refuse'): Promise<{ graph: Graph; runDir: string; lines: string[]; flippedAt: string }> {
  let flippedAt = '';
  fx.onSelfReload = (path) => {
    assert.equal(path, '/v2/reload/once');
    fx.appVersion = 'fixture-2';
    flippedAt = new Date().toISOString();
  };
  const lines: string[] = [];
  const r = await new Crawler({ ...full, config: cfgFor(fx, dir, 'v2/reload/', { queue: { appVersionChange: policy } }), log: (m) => lines.push(m) }).run();
  return { ...r, lines, flippedAt };
}

test('t-056 redeploy, warn: the page reloads onto a new build mid-chunk; the change is recorded at once and the chunk completes on the new build', async (t) => {
  const fx = await fixture(t);
  const { graph, runDir, lines, flippedAt } = await crawlWithRedeploy(fx, out(t), 'warn');
  const s = graph.snapshot;
  const text = lines.join('\n');
  assert.ok(flippedAt, 'the page reloaded onto fixture-2');
  assert.equal(s.status, 'complete', `${s.status}: ${s.stopReason}\n${text}`);
  assert.equal(cpOf(runDir).chunk.completed, 1);

  // Seen by the reading the reload brought, not by a later page or the periodic check.
  const changes = s.appVersionChanges ?? [];
  assert.equal(changes.length, 1, JSON.stringify(changes));
  const c = changes[0];
  assert.deepEqual({ ...c, detectedAt: '' }, {
    from: 'fixture-1', to: 'fixture-2', detectedAt: '', session: 1, via: 'page-reload', url: `${fx.url}v2/reload/once`, confirmedStates: 3, suspectStates: [], action: 'warn',
  } satisfies AppVersionChange);
  assert.ok(c.detectedAt >= flippedAt);
  assert.ok(lines.some((l) => l.includes(`warning: app version changed during the session (fixture-1 -> fixture-2, seen on the start page once ${fx.url}v2/reload/once reloaded after 3 states; 3 confirmed on fixture-1, 0 unconfirmed); queue.appVersionChange is "warn": recording on fixture-2`)), text);

  // States [0, 3) were recorded on fixture-1; the page behind the reloaded one was recorded on fixture-2.
  assert.deepEqual(graph.states.slice(0, 3).map((st) => st.route), ['/v2/reload', '/v2/reload/once', '/v2/reload/steady']);
  for (const st of graph.states.slice(0, 3)) assert.ok(st.discoveredAt <= flippedAt, `${st.route} was recorded before the redeploy`);
  const detail = byRoute(graph, '/v2/reload/once/detail');
  assert.ok(detail && detail.discoveredAt >= flippedAt, 'Detail was recorded after it');
  assert.ok(graph.states.every((st) => st.explored));
  assert.equal(s.stats.pageReloads, 1);
  assert.equal(s.stats.pageTimeouts, undefined);
  assert.equal(cpOf(runDir).appVersion, 'fixture-2', 'the checkpoint records the build the session ended on');
  assertSafe(fx, graph, '/v2/reload/');
});

test('t-056 redeploy, refuse: the reading the reload brought stops the session with stale-graph before anything of the new build is recorded', async (t) => {
  const fx = await fixture(t);
  const { graph, runDir, lines, flippedAt } = await crawlWithRedeploy(fx, out(t), 'refuse');
  const s = graph.snapshot;
  const text = lines.join('\n');
  assert.ok(flippedAt, 'the page reloaded onto fixture-2');
  assert.equal(s.status, 'interrupted', text);
  assert.match(s.stopReason ?? '', /^app version changed during the session \(fixture-1 -> fixture-2, seen on the start page once http\S+\/v2\/reload\/once reloaded after 3 states; 3 confirmed on fixture-1, 0 unconfirmed\); queue\.appVersionChange is "refuse"$/);
  // The run queue fails the job with a clear code, not `internal`.
  assert.deepEqual(memberRefusal(s.status, s.stopReason), { code: 'stale-graph', message: s.stopReason });

  // Nothing of the new build: every state was recorded before the redeploy, and the page behind the reloaded one is not there.
  assert.deepEqual(graph.states.map((st) => st.route), ['/v2/reload', '/v2/reload/once', '/v2/reload/steady']);
  for (const st of graph.states) assert.ok(st.discoveredAt <= flippedAt, `${st.route} was recorded before the redeploy`);
  assert.equal(byRoute(graph, '/v2/reload/once/detail'), undefined);
  assert.deepEqual(s.appVersionChanges?.map((c) => [c.from, c.to, c.via, c.action, c.confirmedStates, c.suspectStates.length]), [['fixture-1', 'fixture-2', 'page-reload', 'refuse', 3, 0]]);
  assert.equal(s.appVersion, 'fixture-1');
  // The reload itself is still on record; the session is not a finished chunk, and the state stays queued for the next one.
  assert.equal(s.stats.pageReloads, 1);
  const cp = cpOf(runDir);
  assert.equal(cp.chunk.completed, 0);
  const once = byRoute(graph, '/v2/reload/once')!;
  assert.equal(once.explored, false);
  assert.equal(cp.frontier.entries[0]?.stateId, once.id, 'the state the reload interrupted is the head of the frontier');
  assert.equal(cp.timeoutAttempts, undefined);
  // After the redeploy only the start page was loaded (the version read): no page of the new build was explored.
  const paths = docs(fx.hits);
  const reload = paths.lastIndexOf('/v2/reload/once');
  assert.deepEqual(paths.slice(reload), ['/v2/reload/once', '/v2/reload/'], paths.join(' '));
  assertSafe(fx, graph, '/v2/reload/');
});

test(`t-056: a page that reloads itself on every visit is given up after ${MAX_STATE_TIMEOUT_ATTEMPTS} attempts of ${MAX_RELOAD_RETRIES_PER_ACTION + 1} tries, a page that never stops reloading costs only its edge, and the crawl moves on`, async (t) => {
  const fx = await fixture(t);
  const dir = out(t);
  const lines: string[] = [];
  // Storm is collected while it reloads, again and again, until the collect gives up: a settle time
  // longer than one of its reloads, so the collect is always tried again while it does.
  const politeness = { actionDelayMs: ACTION_DELAY_MS, settleTimeoutMs: 3000, navigationTimeoutMs: 20000, maxLoadAvg: 0, loadWaitSec: 1 };
  const { graph, runDir } = await new Crawler({ ...full, config: cfgFor(fx, dir, 'v2/reload/loop/', { politeness }), log: (m) => lines.push(m) }).run();
  const s = graph.snapshot;
  const text = lines.join('\n');
  assert.equal(s.status, 'complete', `${s.status}: ${s.stopReason}\n${text}`);
  assert.equal(cpOf(runDir).chunk.completed, 1);
  assert.equal(cpOf(runDir).timeoutAttempts, undefined, 'no attempt left pending');

  const hub = byRoute(graph, '/v2/reload/loop')!;
  const always = byRoute(graph, '/v2/reload/loop/always');
  const notes = byRoute(graph, '/v2/reload/loop/notes');
  assert.ok(always && notes, text);
  const log = s.stats.pageReloadLog ?? [];
  assert.equal(s.stats.pageReloads, log.length);
  const of = (during: PageReload['during']): PageReload[] => log.filter((x) => x.during === during);

  // Always: recorded when its link was followed, but the reload took its screenshot.
  assert.equal(always.screenshot, null);
  assert.deepEqual(of('screenshot').map((x) => [x.stateId, x.action, x.url]), [[always.id, null, `${fx.url}v2/reload/loop/always`]]);
  // Each attempt at it tried its "More" link 1 + MAX_RELOAD_RETRIES_PER_ACTION times, the page reloading
  // under every lookup; after MAX_STATE_TIMEOUT_ATTEMPTS attempts it was given up, with its URL.
  const tries = MAX_RELOAD_RETRIES_PER_ACTION + 1;
  assert.equal(of('action').length, tries * MAX_STATE_TIMEOUT_ATTEMPTS, JSON.stringify(log));
  for (const x of of('action')) {
    assert.deepEqual([x.stateId, x.action, x.url], [always.id, 'click link "More"', `${fx.url}v2/reload/loop/always`]);
    assert.match(x.message, DESTROYED);
  }
  assert.deepEqual(s.stats.givenUpStates?.map((g) => [g.stateId, g.url, g.attempts]), [[always.id, `${fx.url}v2/reload/loop/always`, MAX_STATE_TIMEOUT_ATTEMPTS]]);
  assert.equal(s.stats.unreachableStates, 1);
  assert.equal(lines.filter((l) => l.includes(`x click link "More": the page reloaded under the crawler ${tries} times; this attempt at ${always.id} is over`)).length, MAX_STATE_TIMEOUT_ATTEMPTS, text);
  assert.equal(lines.filter((l) => l.includes(`${always.id}: attempt `) && l.includes('ended in the page reloading under the crawler; it stays queued')).length, MAX_STATE_TIMEOUT_ATTEMPTS - 1, text);
  assert.ok(lines.some((l) => l.includes(`${always.id}: given up after ${MAX_STATE_TIMEOUT_ATTEMPTS} attempts ended in page timeouts or reloads`)), text);
  assert.equal(byRoute(graph, '/v2/reload/loop/always/more'), undefined, 'the page behind it was never reached');

  // Storm never stops reloading: nothing of it is recorded, and only its edge is lost. The hub is not
  // charged for it: its next action, Notes, was performed.
  assert.equal(byRoute(graph, '/v2/reload/loop/storm'), undefined);
  assert.deepEqual(of('settle').map((x) => [x.stateId, x.action]), [[hub.id, 'click link "Storm"']]);
  assert.match(of('settle')[0].message, /^page\.evaluate: Execution context was destroyed, most likely because of a navigation/);
  assert.ok(lines.some((l) => l.includes('x click link "Storm": the page it led to kept reloading; nothing recorded')), text);
  assert.ok(hub.explored && notes.explored && notes.screenshot, 'the crawl moved on');
  assert.ok(graph.states.every((st) => st.explored), 'nothing left queued');
  assert.deepEqual(graph.states.map((st) => st.route).sort(), ['/v2/reload/loop', '/v2/reload/loop/always', '/v2/reload/loop/notes']);

  // Bounded: every reload is one of the above, and none counts as a page timeout. Each brought one
  // start-page reading before the next action or state; nothing follows the last one (Always given up).
  assert.equal(log.length, 1 + 1 + tries * MAX_STATE_TIMEOUT_ATTEMPTS, JSON.stringify(log.map((x) => x.during)));
  assert.equal(log[log.length - 1].during, 'action');
  assert.equal(lines.filter((l) => l.includes('reloaded under the crawler; reading the start page\'s version at once')).length, log.length - 1, text);
  assert.equal(s.stats.pageTimeouts, undefined);
  assert.equal(s.appVersionChanges, undefined);
  assertSafe(fx, graph, '/v2/reload/');
});

for (const gone of ['browser', 'context'] as const) {
  test(`t-056: a ${gone} that is closed is not a reload: the session still ends as an error`, async (t) => {
    const fx = await fixture(t);
    const dir = out(t);
    const lines: string[] = [];
    let runDir = '';
    const crawler: Crawler = new Crawler({ ...full, config: cfgFor(fx, dir, 'v2/reload/'), log: (m) => lines.push(m), onRunDir: (_id, d) => { runDir = d; } });
    // As "Once" reloads itself, the crawler's ${gone} goes away (its fields are private: reached here only to close it).
    fx.onSelfReload = () => {
      const own = crawler as unknown as { browser: Browser; context: BrowserContext };
      void (gone === 'browser' ? own.browser.close() : own.context.close()).catch(() => {});
    };
    await assert.rejects(crawler.run(), /Target page, context or browser has been closed/, lines.join('\n'));
    const cp = cpOf(runDir);
    assert.equal(cp.graph.snapshot.status, 'interrupted');
    assert.match(cp.graph.snapshot.stopReason ?? '', /^error: .*Target page, context or browser has been closed/);
    assert.equal(cp.chunk.completed, 0);
    assert.ok(!lines.some((l) => l.includes('~ fresh page')), 'no recovery was attempted in a fresh page');
    assert.deepEqual(fx.hits.filter((h) => h.method !== 'GET'), []);
  });
}

/**
 * Makes the next full-page capture (every page of this process: the crawler's fresh pages too) see its
 * document replaced under it: once the pixels are read, `during()` runs and the page is reloaded,
 * before the capture compares its masks. That is what flayr's four "a masked element or its document
 * changed during the capture" lines were. Returns the undo.
 */
function reloadDuringNextCapture(page: Page, during: () => void): () => void {
  const proto = Object.getPrototypeOf(page) as { screenshot: Page['screenshot'] };
  const orig = proto.screenshot;
  let left = 1;
  proto.screenshot = async function screenshot(this: Page, o?: Parameters<Page['screenshot']>[0]) {
    const buf = await orig.call(this, o);
    if (left-- > 0) {
      during();
      await this.reload({ waitUntil: 'domcontentloaded' });
    }
    return buf;
  };
  return () => {
    proto.screenshot = orig;
  };
}

for (const policy of ['warn', 'refuse'] as const) {
  test(`t-056 (${policy}): a capture dropped because the page reloaded under it brings the version read too, before the next action; the state is kept without an image`, async (t) => {
    const fx = await fixture(t);
    const dir = out(t);
    const lines: string[] = [];
    const undo: Array<() => void> = [];
    let flippedAt = '';
    const crawler: Crawler = new Crawler({
      ...full, config: cfgFor(fx, dir, 'depth', { queue: { appVersionChange: policy } }),
      log: (m) => {
        lines.push(m);
        // The start page is recorded: the next capture (the second state's) is the one the page reloads under,
        // onto fixture-2. The crawler's page is private: reached here only to find the class whose screenshot is replaced.
        if (/^\s+\+ state /.test(m) && undo.length === 0) {
          undo.push(reloadDuringNextCapture((crawler as unknown as { page: Page }).page, () => {
            fx.appVersion = 'fixture-2';
            flippedAt = new Date().toISOString();
          }));
        }
      },
    });
    let r: { graph: Graph; runDir: string };
    try {
      r = await crawler.run();
    } finally {
      for (const u of undo) u();
    }
    const { graph } = r;
    const s = graph.snapshot;
    const text = lines.join('\n');
    assert.ok(flippedAt, text);

    // The state whose capture was dropped: recorded from the page as it was, on fixture-1, without an image.
    const a = graph.states[1];
    assert.equal(a.route, '/depth/a');
    assert.equal(a.screenshot, null);
    assert.ok(lines.some((l) => l.includes(`! no screenshot for ${a.id}: a masked element or its document changed during the capture`)), text);
    const log = s.stats.pageReloadLog ?? [];
    assert.deepEqual(log.map((x) => ({ ...x, at: '' })), [{ during: 'screenshot', stateId: a.id, action: null, url: `${fx.url}depth/a`, at: '', message: 'a masked element or its document changed during the capture' }] satisfies PageReload[]);
    assert.equal(s.stats.pageReloads, 1);
    assert.equal(s.stats.pageTimeouts, undefined);
    // The page was not replaced for it: the crawl went on from the page it had.
    assert.ok(!lines.some((l) => l.includes('~ fresh page')), text);

    // The start page's version was read before the next action, and the redeploy seen there.
    const c = s.appVersionChanges?.[0];
    assert.ok(c && s.appVersionChanges?.length === 1, text);
    assert.deepEqual({ ...c, detectedAt: '' }, {
      from: 'fixture-1', to: 'fixture-2', detectedAt: '', session: 1, via: 'page-reload', url: `${fx.url}depth/a`, confirmedStates: 2, suspectStates: [], action: policy,
    } satisfies AppVersionChange);
    const reading = lines.findIndex((l) => l.includes(`app version: ${fx.url}depth/a reloaded under the crawler; reading the start page's version at once`));
    const nextState = lines.findIndex((l, i) => i > lines.findIndex((x) => x.includes(`+ state ${a.id}`)) && /^\s+\+ state /.test(l));
    assert.ok(reading >= 0 && (nextState < 0 || reading < nextState), text);
    if (policy === 'refuse') {
      assert.equal(s.status, 'interrupted', text);
      assert.equal(memberRefusal(s.status, s.stopReason)?.code, 'stale-graph');
      assert.deepEqual(graph.states.map((st) => st.route), ['/depth', '/depth/a'], 'nothing was recorded after the reload');
      for (const st of graph.states) assert.ok(st.discoveredAt <= flippedAt || st.id === a.id, `${st.route} is not of the new build`);
    } else {
      assert.equal(s.status, 'complete', `${s.status}: ${s.stopReason}\n${text}`);
      assert.deepEqual(graph.states.map((st) => st.route).sort(), ['/depth', '/depth/a', '/depth/b', '/depth/c', '/depth/d', '/depth/x']);
      for (const st of graph.states.slice(2)) {
        assert.ok(st.discoveredAt >= flippedAt, `${st.route} came after the redeploy`);
        assert.ok(st.screenshot, `${st.route} has its screenshot`);
      }
    }
    assert.deepEqual(fx.hits.filter((h) => h.method !== 'GET'), [], 'only GET requests were sent');
    assert.ok(!fx.hits.some((h) => h.path === '/depth/api/delete'), 'the risky button was never pressed');
  });
}
