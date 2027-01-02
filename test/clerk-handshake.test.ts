// safety.clerkDevHandshake (D16): a Clerk DEVELOPMENT instance sends a fresh browser through its
// dev-browser handshake (a 307 to <Frontend API>/v1/client/handshake?redirect_url=<page>, and back).
// The crawler, the probe browser and sign-in allow exactly that hop, to exactly the Frontend API host
// the app's own development key decodes to; every other off-origin redirect stays refused. Also the
// regression under it: a redirect with an empty status text and Report-To/NEL headers (what Clerk
// sends through Cloudflare) used to stay paused until the navigation timed out. Fake Clerk app only
// (test/fixtures/clerk-app.ts).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildConfig, configHash, type CrawlConfig } from '../src/config.ts';
import { crawl } from '../src/crawler.ts';
import { discoverClerkDevInstance } from '../src/clerk.ts';
import { openProbePage, ProbeRefusedError } from '../src/crawl/probe-browser.ts';
import { responsePhrase } from '../src/crawl/unrouted.ts';
import { startClerkApp, type ClerkApp } from './fixtures/clerk-app.ts';

const POLITENESS = { actionDelayMs: 250, settleTimeoutMs: 800, navigationTimeoutMs: 10_000, maxLoadAvg: 0, loadWaitSec: 1 };
const quiet = (): void => {};
let app: ClerkApp;
const made: string[] = [];
before(async () => {
  app = await startClerkApp();
});
after(async () => {
  await app?.close();
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

function cfgFor(start: string, over: Record<string, unknown> = {}, safety: Record<string, unknown> = { clerkDevHandshake: { keyPaths: ['/hs/sign-in'] } }): CrawlConfig {
  const outDir = mkdtempSync(join(tmpdir(), 'ariadne-clerk-hs-'));
  made.push(outDir);
  return buildConfig({
    target: 'clerk-app',
    startUrl: new URL(start, app.url).href,
    budget: { maxStates: 8, maxDepth: 3, timeLimitSec: 300, perRouteCap: 4, maxActionsPerState: 10, maxSelectOptions: 1 },
    politeness: POLITENESS,
    screenshots: false,
    outDir,
    safety,
    ...over,
  } as Parameters<typeof buildConfig>[0]);
}

const handshakes = (): URL[] => app.fapiHits.filter((h) => h.path === '/v1/client/handshake').map((h) => new URL(`http://x${h.path}${h.search}`));

test('responsePhrase: a response without status text (HTTP/2) gets the standard phrase; Chromium refuses an empty one', () => {
  assert.equal(responsePhrase(307, ''), 'Temporary Redirect');
  assert.equal(responsePhrase(200, 'OK'), 'OK');
  assert.equal(responsePhrase(299, ''), 'Unknown');
});

test('the default config hash is unchanged: clerkDevHandshake null and webSocketBlock [] are left out of it', () => {
  const base = { target: 'fixture', startUrl: 'http://127.0.0.1:1/', politeness: { maxLoadAvg: 30 } };
  const h = configHash(buildConfig(base));
  assert.equal(h, '888a02c1e51b762436501771debdc13722ba9c9404d016971b44520c3995dbe1');
  assert.equal(configHash(buildConfig({ ...base, safety: { clerkDevHandshake: null, webSocketBlock: [] } } as Parameters<typeof buildConfig>[0])), h);
  assert.notEqual(configHash(buildConfig({ ...base, safety: { clerkDevHandshake: { keyPaths: ['/sign-in'] } } } as Parameters<typeof buildConfig>[0])), h);
  assert.notEqual(configHash(buildConfig({ ...base, safety: { webSocketBlock: [{ url: '^wss://', allowTypes: ['Connect'] }] } } as Parameters<typeof buildConfig>[0])), h);
  assert.throws(() => buildConfig({ ...base, safety: { clerkDevHandshake: { keyPaths: [] } } } as Parameters<typeof buildConfig>[0]), /keyPaths must be a non-empty array/);
  assert.throws(() => buildConfig({ ...base, safety: { clerkDevHandshake: { keyPaths: ['/x'], extra: 1 } } } as Parameters<typeof buildConfig>[0]), /must be null or \{ keyPaths, allowEnvironmentTouch\? \}/);
});

test('crawl: the handshake to the decoded Frontend API is followed; every other off-origin redirect is refused before it is requested', async () => {
  const fapiBefore = app.fapiHits.length;
  const hsBefore = handshakes().length;
  const lines: string[] = [];
  const started = Date.now();
  const { graph } = await crawl({ config: cfgFor('/hs/'), viewport: 'desktop', log: (m) => lines.push(m) });
  const log = lines.join('\n');
  assert.notEqual(graph.snapshot.status, 'interrupted', `${graph.snapshot.stopReason}\n${log}`);
  assert.deepEqual(graph.snapshot.clerk, { frontendApi: app.fapiHost, keyUrl: `${app.url}hs/sign-in` });
  const paths = graph.states.map((s) => new URL(s.url).pathname).sort();
  assert.deepEqual(paths, ['/hs/', '/hs/about'], log);
  // The start page went through the handshake (an empty-phrase 307 with NEL), well inside the navigation timeout.
  const hs = handshakes().slice(hsBefore);
  assert.ok(hs.length >= 1, 'the handshake was requested');
  for (const u of hs) assert.equal(new URL(u.searchParams.get('redirect_url')!).origin, new URL(app.url).origin, 'only handshakes that come back to the app');
  assert.ok(Date.now() - started < 120_000);
  // Nothing else on the Frontend API (no /v1/client/sync, no handshake back to elsewhere), and the other host never.
  assert.deepEqual(app.fapiHits.slice(fapiBefore).filter((h) => h.path !== '/v1/client/handshake'), []);
  assert.deepEqual(app.elsewhereHits, []);
  const blocked = graph.edges.filter((e) => e.note === 'blocked:redirect').map((e) => e.label).sort();
  assert.deepEqual(blocked, ['click link "Clerk away"', 'click link "Clerk sync"', 'click link "Other site"'], log);
  assert.match(log, /off-origin redirect to http:\/\/127\.0\.0\.1:\d+ \(safety\.clerkDevHandshake allows only the Clerk handshake to 127\.0\.0\.1:\d+\)/);
});

test('crawl: without a usable development key the session stops (blocked) before the browser loads anything', async () => {
  const before = app.hits.length;
  const { graph } = await crawl({ config: cfgFor('/hs/', {}, { clerkDevHandshake: { keyPaths: ['/hs/nothing-here'] } }), viewport: 'desktop', log: quiet });
  assert.equal(graph.snapshot.status, 'interrupted');
  assert.match(graph.snapshot.stopReason ?? '', /^blocked: safety\.clerkDevHandshake: no Clerk publishable key found/);
  assert.equal(graph.states.length, 0);
  assert.deepEqual(app.hits.slice(before).map((h) => h.path).filter((p) => p !== '/robots.txt'), ['/hs/nothing-here']);
});

test('crawl without clerkDevHandshake: the empty-phrase NEL redirect no longer stalls the navigation (dev behaviour otherwise unchanged)', async () => {
  const started = Date.now();
  const { graph } = await crawl({ config: cfgFor('/hs/', { budget: { maxStates: 1 } }, {}), viewport: 'desktop', log: quiet });
  assert.equal(graph.states.length, 1, graph.snapshot.stopReason ?? '');
  assert.equal(new URL(graph.states[0].url).pathname, '/hs/');
  assert.equal(graph.snapshot.clerk, undefined);
  assert.ok(Date.now() - started < 60_000);
});

test('probe browser: the handshake loads the page; another off-origin redirect, or a handshake that returns elsewhere, is refused', async () => {
  const cfg = cfgFor('/hs/');
  const inst = await discoverClerkDevInstance(new URL(app.url).origin, ['/hs/sign-in'], { userAgent: 'test' });
  // A fresh context: no hs cookie, so the first page goes through the handshake.
  const probe = await openProbePage(cfg, { url: cfg.startUrl, viewport: { width: 1280, height: 800 }, clerk: inst });
  const elsewhereBefore = app.elsewhereHits.length;
  const fapiBefore = app.fapiHits.length;
  try {
    const hsBefore = handshakes().length;
    await probe.goto(cfg.startUrl);
    assert.equal(await probe.page.title(), 'Handshake home');
    assert.ok(handshakes().length > hsBefore);
    await assert.rejects(probe.goto(new URL('/hs/bounce-other', app.url).href), (e) => e instanceof ProbeRefusedError);
    await assert.rejects(probe.goto(new URL('/hs/bounce-fapi-away', app.url).href), (e) => e instanceof ProbeRefusedError);
    await assert.rejects(probe.goto(new URL('/hs/bounce-fapi-path', app.url).href), (e) => e instanceof ProbeRefusedError);
    assert.deepEqual(app.elsewhereHits.slice(elsewhereBefore), []);
    assert.deepEqual(app.fapiHits.slice(fapiBefore).filter((h) => h.path !== '/v1/client/handshake'), []);
    for (const u of handshakes().slice(hsBefore)) assert.equal(new URL(u.searchParams.get('redirect_url')!).origin, new URL(app.url).origin);
  } finally {
    await probe.close();
  }
});
