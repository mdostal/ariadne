// The contrast pass (src/contrast.ts, `ariadne contrast`): per-theme axe audits of a crawled
// snapshot, run inside the crawl safety layers. Every page it loads is the probe browser's
// (src/crawl/probe-browser.ts; its own options and config rules are in test/probe-browser.test.ts).
// Local fixture only: no test here may name a real site or a config of one.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildConfig, type CrawlConfig } from '../src/config.ts';
import { crawl } from '../src/crawler.ts';
import { CONTRAST_VERSION, readContrast, runContrast, type ContrastReport, type ContrastSkip } from '../src/contrast.ts';
import { openProbePage, type ProbeOptions } from '../src/crawl/probe-browser.ts';
import { measure } from '../src/digest.ts';
import type { Graph, State } from '../src/model.ts';
import { startFixture, type Fixture, type Hit } from './fixtures/server.ts';
import { sampleGraph } from './helpers.ts';
import { bareSpecifiers, walkImports } from './import-walk.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const POLITENESS = { actionDelayMs: 250, settleTimeoutMs: 1000, navigationTimeoutMs: 10000, maxLoadAvg: 0, loadWaitSec: 1 };
const made: string[] = [];
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'ariadne-contrast-'));
  made.push(d);
  return d;
};

let fx: Fixture;
before(async () => { fx = await startFixture(); });
after(async () => {
  await fx?.close();
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

const quiet = () => {};
const paths = (hits: Hit[]): string[] => hits.map((h) => h.path);
const nonGet = (hits: Hit[]): string[] => hits.filter((h) => h.method !== 'GET').map((h) => `${h.method} ${h.path}`);
const NO_SKIPS: Record<ContrastSkip, number> = { 'no-entry-url': 0, 'off-origin': 0, 'excluded-route': 0, robots: 0, blocked: 0 };

const THEMES = [
  { name: 'light', localStorage: { theme: 'light' }, colorScheme: 'light' as const, expectHtmlClass: 'light' },
  { name: 'dark', localStorage: { theme: 'dark' }, colorScheme: 'dark' as const, expectHtmlClass: 'dark' },
  // The app never sets this class: every audited state must come back theme-not-applied, not a false "ok".
  { name: 'sepia', localStorage: { theme: 'light' }, expectHtmlClass: 'sepia' },
];

/** The crawl-and-audit config: the themed pages (test/fixtures/pages/v2-contrast.ts). */
function cfgFor(outDir: string): CrawlConfig {
  return buildConfig({
    target: 'fixture',
    startUrl: `${fx.url}v2/contrast/`,
    budget: { maxStates: 8, maxDepth: 1, timeLimitSec: 120, perRouteCap: 3, maxActionsPerState: 12, maxSelectOptions: 1 },
    politeness: POLITENESS,
    outDir,
    contrast: { themes: THEMES, maxStates: 4 },
    measure: { flows: [{ name: 'pricing', goal: { route: '^/v2/contrast/pricing$' } }] },
  });
}

/** A one-theme config for hand-built graphs: nothing is crawled, so states may point anywhere on the fixture. */
function oneTheme(over: Record<string, unknown> = {}): CrawlConfig {
  return buildConfig({
    target: 'fixture', startUrl: `${fx.url}v2/`, politeness: POLITENESS, outDir: tmp(),
    contrast: { themes: [{ name: 'light', colorScheme: 'light' }] },
    ...over,
  } as Parameters<typeof buildConfig>[0]);
}

/** A graph of states that are only an id and an entry URL (null: a click reached it). The route is the URL's pathname, without a trailing slash. */
function graphOf(entries: Record<string, string | null>): Graph {
  const g = sampleGraph();
  const base = g.states[0];
  const states: State[] = Object.entries(entries).map(([id, entryUrl], i) => ({
    ...base, id, depth: i === 0 ? 0 : 1, entryUrl, url: entryUrl ?? `${fx.url}v2/`, route: entryUrl ? new URL(entryUrl).pathname.replace(/(.)\/$/, '$1') : '/v2',
    parent: i === 0 ? null : Object.keys(entries)[0], via: i === 0 ? null : { type: 'click', controlKey: 'Open', value: null }, controls: [],
  }));
  return { snapshot: { ...g.snapshot, id: `snap-${Object.keys(entries).join('-')}`, startUrl: `${fx.url}v2/` }, states, edges: [] };
}

/** Runs the pass over `graph` with both hit logs emptied first. */
async function passOver(cfg: CrawlConfig, graph: Graph, opts: { openProbe?: typeof openProbePage; maxStates?: number } = {}): Promise<{ r: ContrastReport; outFile: string }> {
  const outFile = join(tmp(), 'contrast.json');
  fx.hits.length = 0;
  fx.crossOriginHits.length = 0;
  const r = await runContrast({ config: cfg, graph, outFile, log: quiet, ...opts });
  return { r, outFile };
}

// ---------- the pass on a crawled snapshot ----------

test('contrast pass: per-theme axe audit with boxes and APCA through the probe browser; resumable, polite, GET only, joined by measure', async () => {
  const out = tmp();
  const cfg = cfgFor(out);
  const { graph, runDir } = await crawl({ config: cfg, viewport: 'desktop', log: quiet });
  const pricing = graph.states.find((s) => s.route === '/v2/contrast/pricing' && s.selectedTabs.includes('Monthly'));
  assert.ok(pricing, 'pricing state crawled');
  const home = graph.states.find((s) => s.depth === 0)!;
  assert.ok(home.controls.some((c) => c.name === 'Email' && c.required), 'required field recorded');
  assert.ok((home.wordCount ?? 0) > 5 && (home.sectionCount ?? 0) >= 1, 'words and sections recorded');
  // "Open menu" is a click on the same URL: its state has no entry URL.
  const menu = graph.states.find((s) => s.entryUrl === null);
  assert.ok(menu && menu.via?.type === 'click', 'the open-menu state has no entry URL');
  assert.equal(graph.states.length, 4);

  // Every probe the pass opens, the options it was opened with, and any page that is not the probe's own.
  const opened: ProbeOptions[] = [];
  let otherPages = 0;
  const openProbe: typeof openProbePage = async (c, o) => {
    assert.equal(c, cfg, 'the probe gets the crawl config itself');
    opened.push(o);
    const p = await openProbePage(c, o);
    p.page.context().on('page', () => { otherPages++; });
    return p;
  };

  fx.hits.length = 0;
  const outFile = join(runDir, 'contrast.json');
  const r = await runContrast({ config: cfg, graph, outFile, log: quiet, openProbe });
  assert.ok(r.finishedAt);
  assert.equal(r.contrastVersion, CONTRAST_VERSION);
  assert.deepEqual(r.themes, ['light', 'dark', 'sepia']);
  const light = r.states[pricing.id].light;
  const dark = r.states[pricing.id].dark;
  assert.equal(light.status, 'ok', light.error ?? '');
  assert.equal(light.match, 'exact');
  assert.ok(light.failures >= 1, 'fine print fails in light');
  const fine = light.nodes.find((n) => n.html.includes('fine'))!;
  assert.ok(fine, `fine print node in ${light.nodes.map((n) => n.html)}`);
  assert.equal(fine.fg, '#aaaaaa');
  assert.equal(fine.bg, '#ffffff');
  assert.ok(fine.ratio! < 4.5 && fine.required === 4.5);
  assert.ok(fine.apca !== null && fine.apca > 0 && fine.apca < 60);
  assert.ok(fine.box && fine.box.width > 0 && fine.box.height > 0);
  assert.equal(dark.status, 'ok', dark.error ?? '');
  assert.equal(dark.nodes.filter((n) => n.html.includes('fine')).length, 0, 'fine print passes in dark');
  assert.equal(Object.keys(r.states).length, 4, 'contrast.maxStates honoured');

  // The state a click reached is skipped and counted in every theme; nothing replays the click.
  for (const [id, res] of Object.entries(r.states)) {
    if (id === menu.id) {
      for (const t of ['light', 'dark', 'sepia']) assert.deepEqual([res[t].status, res[t].skip], ['skipped', 'no-entry-url'], t);
    } else {
      assert.equal(res.sepia.status, 'theme-not-applied');
      assert.equal(res.light.skip, null);
    }
  }
  assert.deepEqual(r.skipped, { ...NO_SKIPS, 'no-entry-url': 1 });
  // Coverage counts every state of the snapshot, so the click-reached one and any beyond maxStates show as not audited.
  assert.equal(r.coverage!.states, graph.states.length);
  assert.equal(r.coverage!.themes.light.audited, 3);
  assert.equal(r.coverage!.themes.sepia.audited, 0);
  assert.equal(r.coverage!.themes.light.failures, Object.values(r.states).reduce((n, s) => n + (s.light.status === 'ok' ? s.light.failures : 0), 0));

  // One probe per theme, opened with the snapshot's viewport and the theme's settings; no other page.
  assert.equal(opened.length, 3);
  assert.deepEqual(opened.map((o) => o.colorScheme), ['light', 'dark', 'no-preference']);
  for (const o of opened) {
    assert.equal(o.url, cfg.startUrl);
    assert.deepEqual(o.viewport, { width: graph.snapshot.viewport.width, height: graph.snapshot.viewport.height, isMobile: false, hasTouch: false });
    assert.equal(o.device, 'Desktop Chrome');
    assert.equal(o.reducedMotion, 'reduce');
    assert.match(o.initScript ?? '', /localStorage\.setItem/);
  }
  assert.equal(otherPages, 0, 'axe ran in the probe page: no second page was opened');

  // What reached the fixture: robots.txt once per probe and the three entry URLs per theme. GET only.
  assert.deepEqual(nonGet(fx.hits), [], 'the contrast pass only sends GETs');
  const loads = fx.hits.filter((h) => h.path !== '/robots.txt');
  assert.deepEqual([...new Set(paths(loads))].sort(), ['/v2/contrast/', '/v2/contrast/about', '/v2/contrast/pricing']);
  assert.equal(loads.length, 9);
  assert.equal(paths(fx.hits).filter((p) => p === '/robots.txt').length, 3);
  for (const p of ['/v2/contrast/signup-done', '/v2/contrast/checkout']) assert.ok(!paths(fx.hits).includes(p));
  // Polite: at least actionDelayMs between two page loads (a few ms of timer slack).
  for (let i = 1; i < loads.length; i++) assert.ok(loads[i].at - loads[i - 1].at >= POLITENESS.actionDelayMs - 10, `load ${i} came ${loads[i].at - loads[i - 1].at} ms after the one before`);

  // The report is private and is what readContrast reads back.
  assert.equal(statSync(outFile).mode & 0o777, 0o600);
  assert.deepEqual(readContrast(outFile), r);

  // Resume: everything done, so a second run revisits nothing and opens no browser.
  fx.hits.length = 0;
  opened.length = 0;
  await runContrast({ config: cfg, graph, outFile, log: quiet, openProbe });
  assert.equal(fx.hits.length, 0);
  assert.equal(opened.length, 0);
  assert.equal(statSync(outFile).mode & 0o777, 0o600);

  const m = measure(graph, cfg.measure, readContrast(outFile));
  const pm = m.screens.find((s) => s.stateId === pricing.id)!;
  assert.equal(pm.contrast.light, light.failures);
  assert.equal(pm.contrast.sepia, null);
  assert.ok(pm.terms.some((t) => t.measure === 'contrastFailures'));
  assert.equal(m.screens.find((s) => s.stateId === menu.id)!.contrastFailures, null, 'a skipped state is unaudited, not a pass');
  assert.equal(m.flows[0].found, true);
  assert.equal(m.flows[0].steps, 1);
});

// ---------- safety on the fixture ----------

test('safety: a state without an entry URL is skipped and counted; no browser starts and nothing is requested', async () => {
  let opens = 0;
  const openProbe: typeof openProbePage = async (c, o) => { opens++; return openProbePage(c, o); };
  const { r, outFile } = await passOver(oneTheme(), graphOf({ menu: null, dialog: null }), { openProbe });
  assert.deepEqual(Object.values(r.states).map((s) => [s.light.status, s.light.skip]), [['skipped', 'no-entry-url'], ['skipped', 'no-entry-url']]);
  assert.match(r.states.menu.light.error ?? '', /clicks are never replayed/);
  assert.deepEqual(r.skipped, { ...NO_SKIPS, 'no-entry-url': 2 });
  // PANT-4396: nothing was audited, and the report says so next to its zero failures.
  assert.deepEqual(r.coverage, { states: 2, themes: { light: { audited: 0, failures: 0 } } });
  assert.equal(r.blockedRequests, 0);
  assert.ok(r.finishedAt);
  assert.equal(opens, 0);
  assert.deepEqual(fx.hits, []);
  assert.equal(statSync(outFile).mode & 0o777, 0o600);
});

test('budget: maxStates goes to states with an entry URL first; states that can only be skipped take what is left', async () => {
  // Graph order and depth put the two click-reached states first.
  const graph = graphOf({ root: `${fx.url}v2/`, menu: null, dialog: null, end: `${fx.url}v2/dead-end`, posts: `${fx.url}v2/post-redirects` });
  const three = await passOver(oneTheme(), graph, { maxStates: 3 });
  assert.deepEqual(Object.keys(three.r.states).sort(), ['end', 'posts', 'root']);
  for (const id of ['end', 'posts', 'root']) assert.equal(three.r.states[id].light.status, 'ok', three.r.states[id].light.error ?? '');
  assert.deepEqual(three.r.skipped, NO_SKIPS);
  // With budget to spare, the skipped ones are recorded too, in graph order.
  const four = await passOver(oneTheme(), graph, { maxStates: 4 });
  assert.deepEqual(Object.keys(four.r.states).sort(), ['end', 'menu', 'posts', 'root']);
  assert.deepEqual(four.r.skipped, { ...NO_SKIPS, 'no-entry-url': 1 });
});

test('UI laws (PANT-3229): the pass samples primary actions and colour share; the digest counts them and flags the screen that breaks them', async () => {
  const graph = graphOf({ one: `${fx.url}v2/contrast/laws-one`, many: `${fx.url}v2/contrast/laws-many` });
  const cfg = oneTheme();
  const { r, outFile } = await passOver(cfg, graph);
  for (const id of ['one', 'many']) assert.equal(r.states[id].light.status, 'ok', r.states[id].light.error ?? '');
  const one = r.states.one.light.uiLaws!;
  assert.ok(one, r.states.one.light.uiLawsError ?? 'sampled');
  assert.deepEqual(one.viewport, { width: 1280, height: 800 });
  assert.ok(one.actionsSeen >= 4, 'three buttons and a link were seen');
  assert.deepEqual(nonGet(fx.hits), [], 'sampling sends nothing');

  const m = measure(graph, cfg.measure, readContrast(outFile));
  const lawsOf = (id: string) => m.screens.find((s) => s.stateId === id)!.uiLaws;
  const a = lawsOf('one');
  assert.equal(a.primaryActions.light!.count, 1);
  assert.equal(a.primaryActions.light!.actions[0].name, 'Create campaign');
  assert.equal(a.primaryActions.light!.actions[0].fill, '#1d4ed8');
  assert.ok(a.primaryActions.light!.actions[0].ratio > 6, 'the blue fill stands out from the white page');
  assert.ok(a.primaryActions.light!.standout!.nextRatio < 1.2, 'the ghost buttons do not compete');
  assert.ok(a.colourShare.light!.dominant > 0.8, 'mostly white');
  assert.deepEqual(a.flags, []);

  const b = lawsOf('many');
  assert.equal(b.primaryActions.light!.count, 3);
  assert.deepEqual(b.primaryActions.light!.actions.map((x) => x.name).sort(), ['Buy now', 'Delete all', 'Upgrade']);
  const share = b.colourShare.light!;
  assert.equal(share.top.length, 3);
  assert.ok(share.accentColours.some((h) => Math.abs(parseInt(h.slice(1, 3), 16) - 0xf5) < 12), `orange is the accent: ${share.accentColours.join(' ')}`);
  assert.ok(share.accent > 0.15 && share.accent < 0.35, `accent share ${share.accent}`);
  assert.ok(b.flags.includes('primary-actions light 3 > 1'), b.flags.join(', '));
  assert.ok(b.flags.some((f) => /^accent light \d+% > 15%$/.test(f)), b.flags.join(', '));

  // Switched off, the pass takes no sample and the digest has nothing to flag.
  const off = await passOver(oneTheme({ contrast: { themes: [{ name: 'light', colorScheme: 'light' }], uiLaws: false } }), graph);
  assert.equal(off.r.states.many.light.uiLaws ?? null, null);
  const mo = measure(graph, cfg.measure, readContrast(off.outFile));
  assert.deepEqual(mo.screens.find((s) => s.stateId === 'many')!.uiLaws.flags, []);
  assert.equal(mo.screens.find((s) => s.stateId === 'many')!.uiLaws.primaryActions.light, null);
});

test('safety: a path robots.txt disallows is not fetched, as an entry URL or as a redirect hop', async () => {
  const { r } = await passOver(oneTheme(), graphOf({
    ok: `${fx.url}v2/dead-end`, priv: `${fx.url}private/report`, hop: `${fx.url}v2/go-private`, note: `${fx.url}private/public-note`,
  }));
  assert.deepEqual([r.states.priv.light.status, r.states.priv.light.skip], ['skipped', 'robots']);
  assert.deepEqual([r.states.hop.light.status, r.states.hop.light.skip], ['skipped', 'robots']);
  assert.match(r.states.hop.light.error ?? '', /redirect to .*\/private\/report/);
  // What robots.txt allows is audited: the longer Allow rule, and an ordinary page.
  assert.equal(r.states.ok.light.status, 'ok', r.states.ok.light.error ?? '');
  assert.equal(r.states.note.light.status, 'ok', r.states.note.light.error ?? '');
  assert.deepEqual(r.skipped, { ...NO_SKIPS, robots: 2 });
  assert.ok(!paths(fx.hits).includes('/private/report'), 'the disallowed path was never requested');
  assert.deepEqual(paths(fx.hits), ['/robots.txt', '/v2/dead-end', '/v2/go-private', '/private/public-note']);
  assert.deepEqual(nonGet(fx.hits), []);
});

test('safety: an off-origin entry URL is not fetched (not even its robots.txt), nor is one on excludeRoutes', async () => {
  const off = `${fx.crossOriginUrl}x/breakpoints.css`;
  const cfg = oneTheme({ excludeRoutes: ['^/about$'] });
  const { r } = await passOver(cfg, graphOf({ ok: `${fx.url}v2/dead-end`, off, back: `${fx.crossOriginUrl}x/to-private`, about: `${fx.url}about` }));
  assert.deepEqual([r.states.off.light.status, r.states.off.light.skip], ['skipped', 'off-origin']);
  assert.match(r.states.off.light.error ?? '', /outside the allowed origins/);
  assert.deepEqual([r.states.back.light.status, r.states.back.light.skip], ['skipped', 'off-origin']);
  assert.deepEqual([r.states.about.light.status, r.states.about.light.skip], ['skipped', 'excluded-route']);
  assert.equal(r.states.ok.light.status, 'ok', r.states.ok.light.error ?? '');
  assert.deepEqual(r.skipped, { ...NO_SKIPS, 'off-origin': 2, 'excluded-route': 1 });
  assert.deepEqual(fx.crossOriginHits, [], 'the other origin got no request at all');
  assert.deepEqual(paths(fx.hits), ['/robots.txt', '/v2/dead-end'], 'the excluded route was never requested');
});

test('safety: every mutating request a revisited page sends is aborted; only GETs reach the fixture', async () => {
  // /v2/probe/regressions sends, on load: fetch POST/PUT/DELETE/PATCH/PURGE, XHR POST (async and sync),
  // a keepalive POST, a beacon, a worker's POST, a srcdoc frame's POST and a CSP report.
  // mutatingAllowPatterns lets a crawl send to /v2/api/no/; the contrast pass still sends nothing.
  const cfg = oneTheme({ safety: { mutatingAllowPatterns: ['/v2/api/no/'], blockMutatingRequests: false } });
  const { r } = await passOver(cfg, graphOf({ hostile: `${fx.url}v2/probe/regressions`, posts: `${fx.url}v2/post-redirects` }));
  assert.equal(r.states.hostile.light.status, 'ok', r.states.hostile.light.error ?? '');
  assert.equal(r.states.hostile.light.match, 'route');
  assert.ok(r.blockedRequests >= 8, `blocked ${r.blockedRequests}`);
  assert.deepEqual(nonGet(fx.hits), [], 'no non-GET request reached the fixture');
  assert.deepEqual(paths(fx.hits).filter((p) => p.startsWith('/v2/api/')), [], 'no API endpoint was reached');
  assert.ok(paths(fx.hits).includes('/v2/probe/regressions') && paths(fx.hits).includes('/v2/post-redirects'), 'both pages were loaded');
  assert.ok(!paths(fx.hits).includes('/_vercel/insights/view'), 'blockRequestPatterns hold too');
  assert.equal(fx.wsUpgrades.length, 0);
});

test('safety: a redirect hop safety refuses is skipped as blocked; the pass never presses a control on a page it loads', async () => {
  // /v2/post-redirects has "Ping server" buttons and a POST form; a pass that pressed anything would POST.
  // An entry URL that itself matches blockRequestPatterns is aborted by the route layer: an error, never a request.
  const { r } = await passOver(oneTheme(), graphOf({ posts: `${fx.url}v2/post-redirects`, insights: `${fx.url}v2/go-insights`, direct: `${fx.url}_vercel/insights/view` }));
  assert.deepEqual([r.states.insights.light.status, r.states.insights.light.skip], ['skipped', 'blocked']);
  assert.equal(r.states.posts.light.status, 'ok', r.states.posts.light.error ?? '');
  assert.deepEqual([r.states.direct.light.status, r.states.direct.light.skip], ['error', null]);
  assert.match(r.states.direct.light.error ?? '', /ERR_BLOCKED_BY_CLIENT/);
  assert.deepEqual(r.skipped, { ...NO_SKIPS, blocked: 1 });
  assert.deepEqual(paths(fx.hits), ['/robots.txt', '/v2/post-redirects', '/v2/go-insights']);
  assert.deepEqual(nonGet(fx.hits), []);
});

test('safety: where the page ends up is judged too (a client-side route change onto a disallowed path, a script redirect off origin)', async () => {
  const off = `${fx.crossOriginUrl}x/breakpoints.css`;
  // The fixture has no page that moves itself, so the probe's init script plays the app's router here.
  const router = `addEventListener('DOMContentLoaded', () => {
    if (location.pathname === '/v2/dead-end') history.replaceState(null, '', '/private/report');
    if (location.pathname === '/pricing') location.href = ${JSON.stringify(off)};
  });`;
  const openProbe: typeof openProbePage = (c, o) => openProbePage(c, { ...o, initScript: `${o.initScript ?? ''};${router}` });
  const { r } = await passOver(oneTheme(), graphOf({ soft: `${fx.url}v2/dead-end`, script: `${fx.url}pricing`, ok: `${fx.url}v2/` }), { openProbe });
  assert.deepEqual([r.states.soft.light.status, r.states.soft.light.skip], ['skipped', 'robots']);
  assert.deepEqual([r.states.script.light.status, r.states.script.light.skip], ['skipped', 'off-origin']);
  assert.equal(r.states.ok.light.status, 'ok', r.states.ok.light.error ?? '');
  assert.equal(r.states.soft.light.failures + r.states.script.light.failures, 0, 'nothing of a refused page is audited');
  assert.ok(!paths(fx.hits).includes('/private/report'));
  assert.deepEqual(fx.crossOriginHits, []);
});

test('config: a reasoned robots opt-out and safety.allowedOrigins admit in the pass what they admit in a crawl', async () => {
  const off = `${fx.crossOriginUrl}x/breakpoints.css`;
  const cfg = oneTheme({ safety: { respectRobots: false, robotsOptOutReason: 'our own test app', allowedOrigins: [fx.crossOriginUrl] } });
  const { r } = await passOver(cfg, graphOf({ priv: `${fx.url}private/report`, off }));
  assert.equal(r.states.priv.light.status, 'ok', r.states.priv.light.error ?? '');
  assert.equal(r.states.off.light.status, 'ok', r.states.off.light.error ?? '');
  assert.deepEqual(r.skipped, NO_SKIPS);
  assert.deepEqual(paths(fx.hits), ['/private/report'], 'robots.txt was not fetched under the opt-out');
  assert.deepEqual(paths(fx.crossOriginHits), ['/x/breakpoints.css']);
});

test('resume: a report of another CONTRAST_VERSION or snapshot is not resumed; one of this version is', async () => {
  const cfg = oneTheme();
  const graph = graphOf({ ok: `${fx.url}v2/dead-end`, menu: null });
  const outFile = join(tmp(), 'contrast.json');
  const stale = { contrastVersion: 1, snapshotId: graph.snapshot.id, themes: ['light'], rules: ['color-contrast'], startedAt: 'x', finishedAt: 'x', states: { ok: { light: { status: 'ok', match: 'exact', failures: 7, needsReview: 0, nodes: [], error: null, checkedAt: 'x' } } } };
  writeFileSync(outFile, JSON.stringify(stale));
  fx.hits.length = 0;
  const r = await runContrast({ config: cfg, graph, outFile, log: quiet });
  assert.equal(r.contrastVersion, CONTRAST_VERSION);
  assert.equal(r.states.ok.light.failures, 0, 'the version 1 result (reached by replay rules) was not kept');
  assert.ok(paths(fx.hits).includes('/v2/dead-end'));
  // A session that ends after its first state leaves a partial report; the next run resumes it
  // without loading that state again.
  const partFile = join(tmp(), 'contrast.json');
  fx.hits.length = 0;
  const part = await runContrast({ config: cfg, graph, outFile: partFile, log: quiet, sessionLimitSec: 0.000001 });
  assert.equal(part.finishedAt, null);
  assert.ok(!('menu' in part.states), 'the session ended before the last state');
  assert.equal(readContrast(partFile).finishedAt, null);
  const done = await runContrast({ config: cfg, graph, outFile: partFile, log: quiet });
  assert.ok(done.finishedAt);
  assert.deepEqual(Object.keys(done.states).sort(), ['menu', 'ok']);
  assert.equal(done.startedAt, part.startedAt);
  assert.equal(paths(fx.hits).filter((p) => p === '/v2/dead-end').length, 1, 'both sessions together loaded the page once');
});

// ---------- the CLI ----------

interface CliRun { code: number | null; stdout: string; stderr: string }

/** Runs the CLI as a child (async: the fixture is served by this process) on a lock of its own. */
function runCli(args: string[]): Promise<CliRun> {
  const env: NodeJS.ProcessEnv = { ...process.env, ARIADNE_LOCK: join(tmp(), 'crawl.lock') };
  delete env.NODE_TEST_CONTEXT;
  delete env.ARIADNE_RUNS;
  const child = spawn(process.execPath, ['--import', 'tsx', join(REPO, 'src', 'cli.ts'), ...args], { cwd: REPO, env });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (d) => { stdout += d; });
  child.stderr.on('data', (d) => { stderr += d; });
  return new Promise((r) => child.on('close', (code) => r({ code, stdout, stderr })));
}

test('CLI: `ariadne contrast` writes contrast.json for a fixture run, and `ariadne digest --contrast` joins it', async () => {
  const out = tmp();
  const cfg = cfgFor(out);
  const { runDir } = await crawl({ config: cfg, viewport: 'desktop', log: quiet });
  const cfgFile = join(tmp(), 'fixture.json');
  writeFileSync(cfgFile, JSON.stringify({
    target: 'fixture', startUrl: cfg.startUrl, politeness: POLITENESS, outDir: out,
    contrast: { themes: THEMES.slice(0, 2) }, measure: { flows: [{ name: 'pricing', goal: { route: '^/v2/contrast/pricing$' } }] },
  }));

  // Usage errors start nothing.
  fx.hits.length = 0;
  for (const args of [['contrast'], ['contrast', '--config', cfgFile], ['digest', '--contrast', join(out, 'x.json')]]) {
    const u = await runCli(args);
    assert.equal(u.code, 2, `${args.join(' ')}: ${u.stderr}`);
    assert.match(u.stderr, /^Usage:/);
  }
  assert.deepEqual(fx.hits, []);

  const c = await runCli(['contrast', '--config', cfgFile, runDir, '--max-states', '3']);
  assert.equal(c.code, 0, c.stderr);
  const file = join(runDir, 'contrast.json');
  assert.match(c.stdout, /contrast: .*contrast\.json \(complete; states skipped: (none|1 no-entry-url); requests blocked: \d+\)/);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const report = readContrast(file);
  assert.deepEqual(report.themes, ['light', 'dark']);
  assert.equal(Object.keys(report.states).length, 3, '--max-states honoured');
  assert.ok(report.finishedAt);
  assert.deepEqual(nonGet(fx.hits), [], 'the command only sent GETs');
  assert.ok(paths(fx.hits).every((p) => p === '/robots.txt' || p.startsWith('/v2/contrast/')), paths(fx.hits).join(' '));

  // digest: the named report is joined; a named report that does not exist is an error (exit 1).
  const md = join(tmp(), 'measures.md');
  const copy = join(tmp(), 'elsewhere.json');
  writeFileSync(copy, readFileSync(file));
  rmSync(file);
  const d = await runCli(['digest', '--config', cfgFile, runDir, '--contrast', copy, '--md', md]);
  assert.equal(d.code, 0, d.stderr);
  const measures = JSON.parse(readFileSync(join(runDir, 'measures.json'), 'utf8')) as { contrastThemes: string[]; screens: { contrastFailures: number | null }[] };
  assert.deepEqual(measures.contrastThemes, ['light', 'dark']);
  assert.ok(measures.screens.some((s) => (s.contrastFailures ?? 0) >= 1), 'the fine print failure is in measures.json');
  assert.match(readFileSync(md, 'utf8'), /### Contrast/);
  const missing = await runCli(['digest', '--config', cfgFile, runDir, '--contrast', join(out, 'nope.json')]);
  assert.equal(missing.code, 1);
  assert.match(missing.stderr, /no contrast report at /);
  // Without --contrast and without a contrast.json in the run directory, the digest has no contrast.
  const bare = await runCli(['digest', '--config', cfgFile, runDir]);
  assert.equal(bare.code, 0, bare.stderr);
  assert.deepEqual((JSON.parse(readFileSync(join(runDir, 'measures.json'), 'utf8')) as { contrastThemes: string[] }).contrastThemes, []);
  assert.equal(existsSync(file), false);
});

// ---------- boundaries ----------

test('import graph: nothing reachable from src/read imports the contrast pass, the probe browser, the crawler, the store, playwright or sqlite', () => {
  const src = (...p: string[]): string => join(REPO, 'src', ...p);
  const mods = walkImports(src('read', 'index.ts'));
  const files = [...mods.keys()];
  for (const f of [src('contrast.ts'), src('actions.ts'), src('crawl', 'probe-browser.ts'), src('crawler.ts'), src('store.ts'), src('cli', 'contrast.ts')]) {
    assert.ok(!files.includes(f), `${f} is not reachable from src/read`);
  }
  assert.deepEqual(bareSpecifiers(mods).filter((s) => /playwright|sqlite|axe-core|colorjs/i.test(s)), []);
  // The walk does see them where they are: the pass loads pages through the probe browser only.
  const pass = walkImports(src('contrast.ts'));
  assert.ok([...pass.keys()].includes(src('crawl', 'probe-browser.ts')));
  const text = readFileSync(src('contrast.ts'), 'utf8') + readFileSync(src('actions.ts'), 'utf8');
  for (const banned of ['chromium', '.launch(', 'newContext(', 'newPage(', '.click(', '.fill(', '.selectOption(', '.press(']) {
    assert.ok(!text.includes(banned), `src/contrast.ts and src/actions.ts never call ${banned}`);
  }
});
