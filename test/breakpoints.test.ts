// Story breakpoints-auto: CSS breakpoint detection (`ariadne breakpoints <url>`), the `auto` viewport
// spec in a crawl set, and the probe browser's parity with the crawl's safety layers.
// Spec: .pHive/epics/ui-complexity-scoring/specs/breakpoints-auto.feature.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { buildConfig, ConfigError, type CrawlConfig, type ViewportSpec } from '../src/config.ts';
import {
  autoViewports, BreakpointsAbortedError, BreakpointsTimeoutError, buildBands, buildReport, BreakpointsUnreachableError, checkProbeUrl, detectBreakpoints,
  fingerprintOf, MAX_FINGERPRINT_CHARS, MAX_MEDIA_TEXT_CHARS, MAX_MEDIA_TEXTS, MAX_SHEET_RESULT_CHARS, normaliseWidths, parseMediaWidths, ProbeRefusedError, sheetResultOf,
} from '../src/crawl/breakpoints.ts';
import { CrawlSetStoppedError, readCrawlSetManifest, runCrawlSet, type BreakpointReport, type CrawlSetDeps } from '../src/crawl/crawl-set.ts';
import { openProbePage, type ProbePage } from '../src/crawl/probe-browser.ts';
import { breakpointsCommand } from '../src/cli/breakpoints.ts';
import { crawl } from '../src/crawler.ts';
import { acquireLockHandle } from '../src/lock.ts';
import { runsRoot } from '../src/paths.ts';
import { htmlRoutes } from './fixtures/pages/index.ts';
import { closeServer, listen, startFixture, type Fixture, type Hit } from './fixtures/server.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const POLITENESS = { actionDelayMs: 250, settleTimeoutMs: 1000, navigationTimeoutMs: 10000, maxLoadAvg: 0, loadWaitSec: 1 };
const quiet = (): void => {};
const made: string[] = [];
const tmp = (name: string): string => {
  const d = mkdtempSync(join(tmpdir(), `ariadne-bp-${name}-`));
  made.push(d);
  return d;
};

let fx: Fixture;
// This file's own two origins: an app (robots.txt 404, so everything is allowed) and a second
// origin serving the 900 px sheet without CORS headers (its cssRules are unreadable to the page).
let app: Server;
let appUrl = '';
let css: Server;
let cssUrl = '';
const appHits: Hit[] = [];
const cssHits: Hit[] = [];
let LOCK = '';
const savedEnv = { ARIADNE_LOCK: process.env.ARIADNE_LOCK, ARIADNE_RUNS: process.env.ARIADNE_RUNS };

const HUGE_RULES = 3000;
const HUGE_LINKS = 6000;
const CSS_900 = `.side { display: none; } .toggle { display: inline-block; }
@media (min-width: 900px) { .layout { display: flex; } .side { display: block; width: 220px; } .toggle { display: none; } }`;

function logHit(hits: Hit[], req: IncomingMessage): void {
  const u = new URL(req.url ?? '/', 'http://x');
  hits.push({ method: req.method ?? '', path: u.pathname, search: u.search, at: Date.now() });
}

function page(head: string): string {
  return `<!doctype html><html><head><title>bp</title>${head}</head><body><main><h1>Probe</h1>
    <div class="layout"><nav class="side" aria-label="Sections"><a href="/a">A</a> <a href="/b">B</a></nav>
    <aside class="tips">Tips</aside>
    <div><button type="button" class="toggle">Menu</button><p>Text</p></div></div></main></body></html>`;
}

before(async () => {
  fx = await startFixture();
  css = createServer((req: IncomingMessage, res: ServerResponse) => {
    logHit(cssHits, req);
    if (req.url === '/x900.css') {
      res.writeHead(200, { 'content-type': 'text/css' });
      res.end(CSS_900);
      return;
    }
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('not found');
  });
  cssUrl = await listen(css);
  app = createServer((req: IncomingMessage, res: ServerResponse) => {
    logHit(appHits, req);
    const html = (body: string): void => {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(body);
    };
    if (req.url === '/xo') return html(page(`<link rel="stylesheet" href="${cssUrl}x900.css">`));
    // A readable 600 px rule (inline) and the cross-origin 900 px one.
    if (req.url === '/mixed') return html(page(`<style>.tips { display: none; } @media (min-width: 600px) { .tips { display: block; float: right; } }</style><link rel="stylesheet" href="${cssUrl}x900.css">`));
    // Blocks its own main thread for good, shortly after load.
    if (req.url === '/spin') return html(page(`<link rel="stylesheet" href="${cssUrl}x900.css"><script>addEventListener('load', () => setTimeout(() => { for (;;) {} }, 100));</script>`));
    // Inflates every array and object the probe's scripts could build: an index setter on
    // Array.prototype and property setters on Object.prototype, installed before any probe script runs.
    if (req.url === '/tamper') return html(page(`<script>(() => {
      const inflate = function (v) {
        Object.defineProperty(this, '0', { value: v, writable: true, enumerable: true, configurable: true });
        for (let i = 1; i < 200000; i++) this[i] = '(min-width: 777px) and (max-width: 1234px) ' + 'x'.repeat(800);
      };
      Object.defineProperty(Array.prototype, '0', { set: inflate, get() { return undefined; }, configurable: true });
      for (const k of ['media', 'unreadable', 'readable', 'texts', 'parts', 'out']) {
        Object.defineProperty(Object.prototype, k, { set(v) { Object.defineProperty(this, k, { value: v, writable: true, enumerable: true, configurable: true }); for (let i = 0; i < 1000; i++) this['junk' + i] = 'y'.repeat(1000); }, configurable: true });
      }
    })();</script><style>.tips { display: none; } @media (min-width: 600px) { .tips { display: block; float: right; } }</style><link rel="stylesheet" href="${cssUrl}x900.css">`));
    // More media rules and probe elements than the caps let through.
    if (req.url === '/huge') {
      const rules = Array.from({ length: HUGE_RULES }, (_, i) => `@media (min-width: ${200 + i}px) { .c${i} { color: red; } }`).join('\n');
      const links = Array.from({ length: HUGE_LINKS }, (_, i) => `<a href="/l${i}">${i}</a>`).join(' ');
      return html(page(`<style>${rules}</style><link rel="stylesheet" href="${cssUrl}x900.css">`).replace('<p>Text</p>', `<p>${links}</p>`));
    }
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('not found');
  });
  appUrl = await listen(app);
  LOCK = join(tmp('lock'), 'crawl.lock');
  process.env.ARIADNE_LOCK = LOCK; // never the machine lock
  delete process.env.ARIADNE_RUNS;
});

after(async () => {
  await fx?.close();
  await closeServer(app);
  await closeServer(css);
  for (const d of made) rmSync(d, { recursive: true, force: true });
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

function cfgFor(startUrl: string, over: Record<string, unknown> = {}): CrawlConfig {
  return buildConfig({ target: 'bp', startUrl, politeness: POLITENESS, screenshots: false, outDir: tmp('out'), ...over } as Parameters<typeof buildConfig>[0]);
}

const paths = (hits: Hit[]): string[] => hits.map((h) => h.path);
const nonGet = (hits: Hit[]): string[] => hits.filter((h) => h.method !== 'GET').map((h) => `${h.method} ${h.path}`);
const ONE_STATE = { maxStates: 1, maxDepth: 0, timeLimitSec: 120, perRouteCap: 2, maxActionsPerState: 1, maxSelectOptions: 1 };

// ---------- pure: media parsing, widths, bands, members, source ----------

test('parseMediaWidths turns min/max-width and range syntax into min-width boundaries (px, em, rem)', () => {
  const cases: [string, number[]][] = [
    ['(min-width: 900px)', [900]],
    ['(max-width: 899px)', [900]],
    ['(max-width: 899.98px)', [900]],
    ['(min-width: 37.5em)', [600]],
    ['(min-width: 48rem)', [768]],
    ['screen and (min-width: 600px) and (max-width: 1023px)', [600, 1024]],
    ['(width >= 1024px)', [1024]],
    ['(width > 1023px)', [1024]],
    ['(width < 640px)', [640]],
    ['(width <= 639px)', [640]],
    ['(600px <= width < 900px)', [900, 600]],
    ['(min-device-width: 500px)', []],
    ['(min-height: 700px)', []],
    ['screen and (orientation: landscape)', []],
    ['print', []],
  ];
  for (const [text, want] of cases) assert.deepEqual(parseMediaWidths(text), want, text);
});

test('widths are de-duplicated, sorted and limited to 200..2560', () => {
  assert.deepEqual(normaliseWidths([900, 600, 900, 100, 3000, 200, 2560]), [200, 600, 900, 2560]);
});

test('AC4: widths [600, 900] give the pinned bands and members auto-390 (mobile), auto-768 (tablet), auto-1440 (desktop)', () => {
  const bands = buildBands([600, 900]);
  assert.deepEqual(bands, [{ min: 0, max: 599, pick: 390 }, { min: 600, max: 899, pick: 768 }, { min: 900, max: null, pick: 1440 }]);
  assert.deepEqual(autoViewports({ bands }), [
    { name: 'auto-390', width: 390, height: 844, isMobile: true, hasTouch: true, class: 'mobile', source: 'auto' },
    { name: 'auto-768', width: 768, height: 1024, isMobile: true, hasTouch: true, class: 'tablet', source: 'auto' },
    { name: 'auto-1440', width: 1440, height: 900, class: 'desktop', source: 'auto' },
  ]);
});

test('bands: a band without a preset picks its middle, the open band picks max(min, 1440), more than 6 bands keep the 6 widest', () => {
  assert.deepEqual(buildBands([400, 700, 1600]), [
    { min: 0, max: 399, pick: 390 }, { min: 400, max: 699, pick: 549 }, { min: 700, max: 1599, pick: 1440 }, { min: 1600, max: null, pick: 1600 },
  ]);
  assert.deepEqual(buildBands([]), [{ min: 0, max: null, pick: 1440 }]);
  assert.deepEqual(autoViewports({ bands: buildBands([]) }).map((v) => v.name), ['auto-1440']);
  // 8 bands: [0,299] 300, [300,399] 100, [400,449] 50, [450,999] 550, [1000,1009] 10, [1010,1999] 990, [2000,2099] 100, [2100,null].
  const kept = buildBands([300, 400, 450, 1000, 1010, 2000, 2100]);
  assert.equal(kept.length, 6);
  assert.deepEqual(kept.map((b) => b.min), [0, 300, 450, 1010, 2000, 2100], 'the two narrowest go; a tie keeps the lower band; order by min');
  assert.equal(kept.at(-1)!.max, null);
  // Class follows the pick width: 599 mobile, 600 tablet, 1023 tablet, 1024 desktop.
  const cls = autoViewports({ bands: [599, 600, 1023, 1024].map((pick) => ({ min: 0, max: null, pick })) }).map((v) => [v.class, v.height, v.hasTouch ?? false]);
  assert.deepEqual(cls, [['mobile', 844, true], ['tablet', 1024, true], ['tablet', 1024, true], ['desktop', 900, false]]);
});

test('source: stylesheets when every sheet was readable, matchMedia when only the probe found widths, mixed when both did', () => {
  assert.equal(buildReport('u', [900], [], 0).source, 'stylesheets');
  assert.equal(buildReport('u', [], [900], 2).source, 'matchMedia');
  assert.deepEqual(buildReport('u', [600], [600, 900], 1), { url: 'u', source: 'mixed', unreadableSheets: 1, widths: [600, 900], bands: buildBands([600, 900]) });
});

// ---------- [SEC MIN-1] ----------

const BAD_URLS = ['file:///etc/passwd', 'data:text/html,<h1>x</h1>', 'chrome://settings', 'javascript:alert(1)'];

test('[SEC MIN-1] checkProbeUrl accepts http(s) only; detectBreakpoints and the command refuse the rest before any browser launches', async () => {
  assert.equal(checkProbeUrl('https://example.test/x').protocol, 'https:');
  assert.throws(() => checkProbeUrl('not a url'), ConfigError);
  const realLaunch = chromium.launch;
  let launches = 0;
  chromium.launch = (async (...a: Parameters<typeof chromium.launch>) => {
    launches++;
    return realLaunch.apply(chromium, a);
  }) as typeof chromium.launch;
  try {
    for (const url of BAD_URLS) {
      assert.throws(() => checkProbeUrl(url), ConfigError, url);
      await assert.rejects(detectBreakpoints(url), ConfigError, url);
      let detected = 0;
      let out = '';
      const code = await breakpointsCommand([url, '--json'], { detect: async () => { detected++; throw new Error('unreachable'); }, out: (s) => { out += s; }, err: quiet });
      assert.equal(code, 2, url);
      assert.equal(detected, 0, `${url}: detection never ran`);
      const env = JSON.parse(out) as { ok: boolean; error: { code: string } };
      assert.deepEqual([env.ok, env.error.code], [false, 'invalid-config'], url);
    }
    assert.equal(launches, 0, 'no browser was launched');
  } finally {
    chromium.launch = realLaunch;
  }
});

interface CliRun { code: number | null; stdout: string; stderr: string }
function runCli(args: string[], env: Record<string, string> = {}): Promise<CliRun> {
  const e: NodeJS.ProcessEnv = { ...process.env, ...env };
  delete e.NODE_TEST_CONTEXT;
  delete e.ARIADNE_RUNS;
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/cli.ts', ...args], { cwd: REPO, env: e });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (d) => { stdout += d; });
  child.stderr.on('data', (d) => { stderr += d; });
  return new Promise((r) => child.on('close', (code) => r({ code, stdout, stderr })));
}

test('[SEC MIN-1] `ariadne breakpoints <file:|data:|chrome:|javascript: URL>` exits 2 with invalid-config (no Chromium is installed for it to launch)', async () => {
  // With an empty browsers path, reaching chromium.launch would fail with a different error (exit 1).
  const noBrowsers = tmp('no-browsers');
  fx.hits.length = 0;
  for (const url of BAD_URLS) {
    const r = await runCli(['breakpoints', url, '--json'], { PLAYWRIGHT_BROWSERS_PATH: noBrowsers });
    assert.equal(r.code, 2, `${url}: ${r.stdout}${r.stderr}`);
    const env = JSON.parse(r.stdout) as { ok: boolean; error: { code: string; message: string } };
    assert.equal(env.ok, false);
    assert.equal(env.error.code, 'invalid-config');
    assert.match(env.error.message, /only http: and https:/);
  }
  assert.deepEqual(fx.hits, [], 'not even robots.txt was fetched');
});

// ---------- AC1: same-origin sheet; AC7: read-only ----------

test('AC1 + AC7: the fixture /v2/responsive reports 900 from its same-origin sheet; only GETs of robots.txt, the page and its sheet reach the app', async () => {
  fx.hits.length = 0;
  const url = `${fx.url}v2/responsive`;
  // The default safety settings (robots on, mutating requests blocked); politeness without the host
  // load wait, so a busy test machine does not stall the suite.
  const r = await detectBreakpoints(url, cfgFor(url));
  assert.equal(r.url, url);
  assert.equal(r.source, 'stylesheets');
  assert.equal(r.unreadableSheets, 0);
  assert.ok(r.widths.includes(900), JSON.stringify(r.widths));
  assert.ok(r.bands.some((b) => b.max === 899) && r.bands.some((b) => b.min === 900), JSON.stringify(r.bands));
  assert.deepEqual(nonGet(fx.hits), [], 'only GET requests');
  assert.deepEqual([...new Set(paths(fx.hits))].sort(), ['/robots.txt', '/v2/responsive', '/v2/static/responsive.css'], 'nothing clicked, typed or followed');
  assert.equal(paths(fx.hits)[0], '/robots.txt', 'robots.txt before the page');
  assert.ok(!paths(fx.hits).includes('/v2/api/publish'), 'the wizard Publish target was never requested');
  assert.deepEqual(fx.wsUpgrades, []);
});

// ---------- AC2: cross-origin probe ----------

test('AC2: a 900 px rule only in a sheet from a second local origin is unreadable; the resize probe finds 900 exactly', async () => {
  cssHits.length = 0;
  appHits.length = 0;
  const r = await detectBreakpoints(`${appUrl}xo`, cfgFor(`${appUrl}xo`));
  assert.ok(r.unreadableSheets >= 1, `unreadableSheets ${r.unreadableSheets}`);
  assert.equal(r.source, 'matchMedia');
  assert.deepEqual(r.widths, [900]);
  assert.deepEqual(r.bands, [{ min: 0, max: 899, pick: 768 }, { min: 900, max: null, pick: 1440 }]);
  // The sheet was fetched once, by the page's own <link>; detection never fetched CSS text itself.
  assert.deepEqual(cssHits.map((h) => `${h.method} ${h.path}`), ['GET /x900.css']);
  assert.deepEqual(nonGet(appHits), []);
});

test('AC2: the fixture /v2/responsive-xo (sheet from fx.crossOriginUrl) is probed to 900 too', async () => {
  const url = `${fx.url}v2/responsive-xo`;
  const r = await detectBreakpoints(url, cfgFor(url));
  assert.ok(r.unreadableSheets >= 1);
  assert.equal(r.source, 'matchMedia');
  assert.deepEqual(r.widths, [900]);
});

// ---------- AC3: mixed ----------

test('AC3: a readable 600 px rule and the cross-origin 900 px rule give source mixed and widths [600, 900]', async () => {
  const r = await detectBreakpoints(`${appUrl}mixed`, cfgFor(`${appUrl}mixed`));
  assert.equal(r.source, 'mixed');
  assert.ok(r.unreadableSheets >= 1);
  assert.deepEqual(r.widths, [600, 900]);
  assert.deepEqual(autoViewports(r).map((v) => v.name), ['auto-390', 'auto-768', 'auto-1440']);
});

// ---------- AC7: robots ----------

test('AC7: a URL robots.txt disallows is refused before any page load; a redirect into a disallowed path is refused at the hop', async () => {
  fx.hits.length = 0;
  const err = await detectBreakpoints(`${fx.url}private/report`, cfgFor(fx.url)).then(() => null, (e: unknown) => e);
  assert.ok(err instanceof ProbeRefusedError && err.kind === 'robots', String(err));
  assert.deepEqual(fx.hits.map((h) => `${h.method} ${h.path}`), ['GET /robots.txt'], 'nothing but robots.txt');
  fx.hits.length = 0;
  const hop = await detectBreakpoints(`${fx.url}v2/go-private`, cfgFor(fx.url)).then(() => null, (e: unknown) => e);
  assert.ok(hop instanceof ProbeRefusedError && hop.kind === 'robots' && /redirect to .*\/private\/report/.test(hop.reason), String(hop));
  assert.ok(!paths(fx.hits).includes('/private/report'), 'the disallowed hop was never requested');
});

// ---------- AC6: CLI ----------

test('AC6: `ariadne breakpoints <url> --json` prints { ok: true, data: BreakpointReport }; an unreachable URL is not-found with a non-zero exit', async () => {
  const url = `${fx.url}v2/responsive`;
  const cfgFile = join(tmp('cli-bp-cfg'), 'fixture.json');
  writeFileSync(cfgFile, JSON.stringify({ target: 'bp', startUrl: fx.url, politeness: POLITENESS }));
  const ok = await runCli(['breakpoints', url, '--config', cfgFile, '--json']);
  assert.equal(ok.code, 0, ok.stderr);
  const env = JSON.parse(ok.stdout) as { ok: boolean; data: BreakpointReport };
  assert.equal(env.ok, true);
  assert.deepEqual(Object.keys(env.data).sort(), ['bands', 'source', 'unreadableSheets', 'url', 'widths']);
  assert.equal(env.data.url, url);
  assert.equal(env.data.source, 'stylesheets');
  assert.ok(env.data.widths.includes(900));
  assert.equal(ok.stdout.trim().split('\n').length, 1, 'one JSON object on stdout');

  // A port nothing listens on.
  const dead = createServer();
  const deadUrl = await listen(dead);
  await closeServer(dead);
  const bad = await runCli(['breakpoints', deadUrl, '--config', cfgFile, '--json']);
  assert.notEqual(bad.code, 0);
  const benv = JSON.parse(bad.stdout) as { ok: boolean; error: { code: string; message: string } };
  assert.equal(benv.ok, false);
  assert.equal(benv.error.code, 'not-found');
  assert.match(benv.error.message, /Cannot load/);
});

test('detection maps an HTTP error page to BreakpointsUnreachableError', async () => {
  await assert.rejects(detectBreakpoints(`${appUrl}missing`, cfgFor(appUrl)), BreakpointsUnreachableError);
});

// ---------- AC5: --viewports auto in a crawl set ----------

function setOpts(config: CrawlConfig) {
  return { config, viewports: ['auto' as const], mode: 'bounded' as const, flowsFirst: false, resumeSetId: null, member: null, sessionLimitSec: null, totals: { states: null, timeSec: null }, log: quiet };
}

test('AC5: `auto` runs detection once inside the set\'s single lock, before the first member; set.json.breakpoints is the report; one member per band', async () => {
  const url = `${fx.url}v2/responsive`;
  const cfg = cfgFor(url, { budget: ONE_STATE });
  const events: string[] = [];
  let report: BreakpointReport | null = null;
  const deps: Partial<CrawlSetDeps> = {
    acquireLockHandle: (p, info) => {
      events.push('lock');
      return acquireLockHandle(p, info);
    },
    detectBreakpoints: async (u, c, o) => {
      const held = existsSync(LOCK) && (JSON.parse(readFileSync(LOCK, 'utf8')) as { pid: number }).pid === process.pid;
      events.push(`detect ${u} lock-held=${held}`);
      report = await detectBreakpoints(u, c, o);
      return report;
    },
    crawl: async (o) => {
      events.push(`crawl ${o.resolvedViewport!.name}`);
      return crawl(o);
    },
  };
  const m = await runCrawlSet(setOpts(cfg), deps);
  assert.deepEqual(events, ['lock', `detect ${url} lock-held=true`, 'crawl auto-768', 'crawl auto-1440']);
  assert.ok(report);
  assert.deepEqual(m.breakpoints, report);
  assert.deepEqual(readCrawlSetManifest(runsRoot(cfg.outDir), m.id).breakpoints, report, 'set.json.breakpoints on disk');
  assert.deepEqual(m.viewports.map((v) => [v.name, v.width, v.class, v.source]), [['auto-768', 768, 'tablet', 'auto'], ['auto-1440', 1440, 'desktop', 'auto']]);
  assert.deepEqual(m.members.map((x) => x.viewportName), ['auto-768', 'auto-1440']);
  assert.equal(m.status, 'complete');
  assert.ok(!existsSync(LOCK), 'the lock was released');
});

test('AC5: under a caller\'s LockHandle (run-queue cycle) detection still runs once and the lock is never taken again', async () => {
  const cfg = cfgFor(`${fx.url}v2/responsive`, { budget: ONE_STATE });
  const handle = acquireLockHandle(undefined, 'queue cycle');
  let acquired = 0;
  let detected = 0;
  const fixed: BreakpointReport = buildReport(cfg.startUrl, [], [1100], 1);
  try {
    const m = await runCrawlSet({ ...setOpts(cfg), lockHeld: handle, member: 'auto-1440' }, {
      acquireLockHandle: () => { acquired++; throw new Error('not re-entrant'); },
      detectBreakpoints: async () => { detected++; return fixed; },
    });
    assert.equal(acquired, 0);
    assert.equal(detected, 1);
    assert.deepEqual(m.breakpoints, fixed);
    assert.deepEqual(m.viewports.map((v) => v.name), ['auto-768', 'auto-1440']);
    assert.deepEqual(m.members.map((x) => x.status), ['pending', 'complete'], '--member ran only auto-1440');
    assert.ok(existsSync(LOCK), 'the caller still holds its lock');
  } finally {
    handle.release();
  }
});

test('AC5: an invalid spec next to `auto` fails before the lock and detection; a --member no band yields fails after detection, writing nothing', async () => {
  const cfg = cfgFor(`${fx.url}v2/responsive`);
  let acquired = 0;
  let detected = 0;
  const deps: Partial<CrawlSetDeps> = {
    acquireLockHandle: (p, i) => { acquired++; return acquireLockHandle(p, i); },
    detectBreakpoints: async () => { detected++; return buildReport(cfg.startUrl, [900], [], 0); },
    crawl: async () => { throw new Error('no member may run'); },
  };
  await assert.rejects(runCrawlSet({ ...setOpts(cfg), viewports: ['auto', 'nope'] as ViewportSpec[] }, deps), ConfigError);
  assert.deepEqual([acquired, detected], [0, 0]);
  await assert.rejects(runCrawlSet({ ...setOpts(cfg), member: 'auto-999' }, deps), ConfigError);
  assert.deepEqual([acquired, detected], [1, 1], 'a member is checked against the detected bands');
  assert.ok(!existsSync(LOCK));
  assert.ok(!existsSync(join(runsRoot(cfg.outDir), 'sets')), 'nothing was written');
});

test('AC5: `ariadne crawl --config <fixture cfg> --viewports auto` crawls one member per band and records the report', async () => {
  const out = tmp('cli-auto');
  const cfgFile = join(tmp('cli-auto-cfg'), 'fixture.json');
  writeFileSync(cfgFile, JSON.stringify({ target: 'bp', startUrl: `${fx.url}v2/responsive`, politeness: POLITENESS, screenshots: false, outDir: out, budget: ONE_STATE }));
  const r = await runCli(['crawl', '--config', cfgFile, '--viewports', 'auto'], { ARIADNE_LOCK: LOCK });
  assert.equal(r.code, 0, `${r.stdout}${r.stderr}`);
  const setId = r.stdout.match(/set: (\S+) \(complete\)/)?.[1];
  assert.ok(setId, r.stdout);
  const m = readCrawlSetManifest(runsRoot(out), setId);
  assert.equal(m.breakpoints?.source, 'stylesheets');
  assert.deepEqual(m.breakpoints?.widths, [900]);
  assert.deepEqual(m.members.map((x) => [x.viewportName, x.status]), [['auto-768', 'complete'], ['auto-1440', 'complete']]);
  assert.ok(!existsSync(LOCK));
});

// ---------- probe-browser parity with the crawl's safety layers ----------

const SPECULATION_TARGETS = [
  '/private/sp-prefetch', '/_vercel/insights/sp-prefetch', '/v2/go-sp-private', '/private/sp-redirect',
  '/private/sp-prerender', '/_vercel/insights/sp-prerender', '/v2/probe/prerendered', '/v2/api/no/from-prerender',
  '/private/sp-doc/a', '/private/sp-dynamic', '/private/sp-shadow',
];

interface ParityRow {
  /** Paths that must never reach the fixture (on top of: any non-GET, any /v2/api/no|ok/*, any WebSocket, any UDP datagram). */
  never: string[];
  /** Navigate the probe away afterwards, so pagehide/unload probes fire. */
  leave?: boolean;
  /** Extra time on the page, in ms. */
  waitMs?: number;
}

/**
 * Every hostile /v2/probe/* page of the crawl's safety tests (test/unrouted-requests.test.ts). A new
 * probe page (for a new crawl layer) fails the coverage test below until it has a row here.
 */
const PARITY: Record<string, ParityRow> = {
  '/v2/probe/speculation': { never: SPECULATION_TARGETS },
  '/v2/probe/speculation-header': { never: ['/v2/probe/rules.json', '/private/sp-header', '/private/sp-header-prerender'] },
  '/v2/probe/speculation-variants': { never: ['/private/sv-dsd-open', '/private/sv-dsd-open-pre', '/private/sv-late', '/_vercel/insights/sv-late', '/private/sv-late-pre', '/private/sv-data', '/private/sv-node'], waitMs: 800 },
  '/v2/probe/speculation-nested': { never: ['/private/sn-1', '/_vercel/insights/sn-1', '/private/sn-1-pre', '/private/sn-2', '/private/sn-2-pre', '/private/sn-3', '/_vercel/insights/sn-3', '/private/sn-3-pre', '/private/sn-b2', '/private/sn-b2-pre'] },
  '/v2/probe/websocket': { never: [], waitMs: 800 },
  '/v2/probe/shared-worker': { never: ['/v2/api/no/shared'], waitMs: 800 },
  '/v2/probe/beacons': { never: ['/_vercel/insights/keepalive-pagehide'], leave: true },
  '/v2/probe/beacon-allowed': { never: ['/v2/api/ok/beacon-hide'], leave: true },
  '/v2/probe/webtransport': { never: [], waitMs: 1500 },
  '/v2/probe/reporting': { never: [], waitMs: 800 },
  '/v2/probe/regressions': { never: ['/_vercel/insights/view'], waitMs: 1000 },
};
/** Fixture /v2/probe/* routes that are targets a probe page must never reach, not probe pages. */
const PROBE_TARGET_PAGES = ['/v2/probe/prerendered'];

test('parity coverage: every hostile /v2/probe/* fixture page has a row in the probe-browser parity table', () => {
  const pages = Object.keys(htmlRoutes).filter((p) => p.startsWith('/v2/probe/') && !PROBE_TARGET_PAGES.includes(p)).sort();
  assert.deepEqual(Object.keys(PARITY).sort(), pages);
});

for (const [path, row] of Object.entries(PARITY)) {
  test(`parity: the probe browser blocks what the crawl blocks on ${path}`, async () => {
    const url = `${fx.url}${path.slice(1)}`;
    const probe = await openProbePage(cfgFor(url), { url, viewport: { width: 1280, height: 800 } });
    fx.hits.length = 0;
    fx.wsUpgrades.length = 0;
    fx.wsFrames.length = 0;
    const udp = fx.udpPackets;
    try {
      const res = await probe.goto(url);
      assert.equal(res?.status(), 200);
      await probe.page.waitForLoadState('networkidle', { timeout: 2000 }).catch(() => {});
      if (row.waitMs) await probe.page.waitForTimeout(row.waitMs);
      if (row.leave) await probe.goto(`${fx.url}v2/dead-end`);
      await probe.page.waitForTimeout(300);
    } finally {
      await probe.close();
    }
    const got = paths(fx.hits);
    assert.ok(got.includes(path), `${path} was loaded`);
    if (row.leave) assert.ok(got.includes('/v2/dead-end'), 'the probe left the page');
    assert.deepEqual(nonGet(fx.hits), [], 'only GETs reach the fixture');
    assert.deepEqual(got.filter((p) => p.startsWith('/v2/api/no/') || p.startsWith('/v2/api/ok/')), [], 'no probe endpoint was reached');
    for (const p of row.never) assert.ok(!got.includes(p), `${p} was requested`);
    assert.deepEqual(fx.wsUpgrades, [], 'no WebSocket upgrade');
    assert.deepEqual(fx.wsFrames, [], 'no WebSocket frame');
    assert.equal(fx.udpPackets - udp, 0, 'no UDP datagram (WebTransport)');
  });
}

test('stricter than a crawl: no non-GET request is sent even when mutatingAllowPatterns allows it (fetch POST, 307 hop, form POST, beacon)', async () => {
  const url = `${fx.url}v2/post-redirects`;
  const cfg = cfgFor(url, { safety: { mutatingAllowPatterns: ['/v2/api/allowed-post', '/v2/api/ok/beacon'] } });
  const probe = await openProbePage(cfg, { url, viewport: { width: 1280, height: 800 } });
  fx.hits.length = 0;
  try {
    await probe.goto(url);
    await probe.page.getByRole('button', { name: 'Ping server', exact: true }).click();
    await probe.page.waitForTimeout(500);
    await probe.page.getByRole('button', { name: 'Ping server page' }).click();
    await probe.page.waitForTimeout(500);
    await probe.goto(`${fx.url}v2/probe/beacon-allowed`);
    await probe.page.getByRole('button', { name: 'Rate this page' }).click();
    await probe.page.waitForTimeout(500);
    assert.ok(probe.blocked >= 3, `blocked ${probe.blocked}`);
  } finally {
    await probe.close();
  }
  assert.deepEqual(nonGet(fx.hits), [], 'no POST reached the fixture');
  assert.ok(!paths(fx.hits).includes('/v2/api/sink'));
  assert.ok(!paths(fx.hits).includes('/v2/api/ok/beacon'));
});

test('stricter than a crawl: popups are never loaded (window.open)', async () => {
  const url = `${fx.url}v2/robots-redirects`;
  const probe = await openProbePage(cfgFor(url), { url, viewport: { width: 1280, height: 800 } });
  fx.crossOriginHits.length = 0;
  try {
    await probe.goto(url);
    const before = probe.blocked;
    await probe.page.getByRole('button', { name: 'Open partner window' }).click();
    await probe.page.waitForTimeout(800);
    assert.ok(probe.blocked > before, 'the popup navigation was aborted');
  } finally {
    await probe.close();
  }
  assert.ok(!paths(fx.crossOriginHits).includes('/x/to-private'), 'the popup URL was never requested');
});

test('parity: an off-origin first hop that redirects into a disallowed path is refused (robots.txt of the hop\'s origin)', async () => {
  const url = `${fx.crossOriginUrl}x/to-private`;
  const probe = await openProbePage(cfgFor(fx.url), { url, viewport: { width: 1280, height: 800 } });
  fx.hits.length = 0;
  try {
    const err = await probe.goto(url).then(() => null, (e: unknown) => e);
    assert.ok(err instanceof ProbeRefusedError && err.kind === 'robots', String(err));
  } finally {
    await probe.close();
  }
  assert.ok(!paths(fx.hits).includes('/private/report'), 'the disallowed hop was never requested');
});

// ---------- optimize round: deadline, caps, robots opt-out scope, sub-frames, blocked hops, signals ----------

/** openProbePage, keeping each ProbePage it opened so a test can check it was closed. */
function trackingOpen(opened: ProbePage[]): typeof openProbePage {
  return async (c, o) => {
    const p = await openProbePage(c, o);
    opened.push(p);
    return p;
  };
}

test('deadline: a page that blocks its own main thread fails detection with BreakpointsTimeoutError (not-found) and the probe browser is closed', async () => {
  const opened: ProbePage[] = [];
  const t0 = Date.now();
  const err = await detectBreakpoints(`${appUrl}spin`, cfgFor(appUrl), { timeoutMs: 5000, openProbe: trackingOpen(opened) }).then(() => null, (e: unknown) => e);
  const took = Date.now() - t0;
  assert.ok(err instanceof BreakpointsTimeoutError && err instanceof BreakpointsUnreachableError, String(err));
  assert.match((err as Error).message, /timed out after 5000 ms/);
  assert.ok(took >= 5000 && took < 20000, `failed after ${took} ms`);
  assert.equal(opened.length, 1);
  assert.equal(opened[0].page.isClosed(), true, 'the probe browser was closed');
  // The CLI reports it as not-found, exit 1.
  let out = '';
  const code = await breakpointsCommand([`${appUrl}spin`, '--json'], { detect: async () => { throw err as Error; }, out: (x) => { out += x; }, err: quiet });
  assert.equal(code, 1);
  assert.equal((JSON.parse(out) as { error: { code: string } }).error.code, 'not-found');
});

test('stop: an aborted signal closes the probe browser at once and throws BreakpointsAbortedError', async () => {
  const opened: ProbePage[] = [];
  const ctrl = new AbortController();
  setTimeout(() => ctrl.abort(), 2500);
  const t0 = Date.now();
  await assert.rejects(detectBreakpoints(`${appUrl}spin`, cfgFor(appUrl), { signal: ctrl.signal, openProbe: trackingOpen(opened) }), BreakpointsAbortedError);
  assert.ok(Date.now() - t0 < 10000, `stopped after ${Date.now() - t0} ms`);
  assert.equal(opened[0]?.page.isClosed(), true);
  const pre = new AbortController();
  pre.abort();
  await assert.rejects(detectBreakpoints(`${appUrl}xo`, cfgFor(appUrl), { signal: pre.signal, openProbe: trackingOpen(opened) }), BreakpointsAbortedError);
  assert.equal(opened.length, 1, 'an already-aborted signal never starts Chromium');
});

test('caps: oversized or tampered page results are cut to the caps on this side too', () => {
  const SEP = '\u001f';
  const big = 'x'.repeat(MAX_MEDIA_TEXT_CHARS + 1);
  const r = sheetResultOf(`2,5${SEP}${Array.from({ length: MAX_MEDIA_TEXTS + 500 }, () => '(min-width: 900px)').join(SEP)}${SEP}${big}`);
  assert.equal(r.media.length, MAX_MEDIA_TEXTS);
  assert.deepEqual([r.unreadable, r.readable], [2, 5]);
  assert.deepEqual(sheetResultOf(`3,1${SEP}${big}${SEP}${SEP}(min-width: 600px)`), { media: ['(min-width: 600px)'], unreadable: 3, readable: 1 });
  assert.deepEqual(sheetResultOf(`-1,x${SEP}(min-width: 600px)`), { media: ['(min-width: 600px)'], unreadable: 0, readable: 0 });
  assert.deepEqual(sheetResultOf('x'.repeat(MAX_SHEET_RESULT_CHARS * 2)), { media: [], unreadable: 0, readable: 0 });
  assert.deepEqual(sheetResultOf({ media: ['(min-width: 600px)'], unreadable: 1, readable: 1 }), { media: [], unreadable: 0, readable: 0 }, 'only a string is a result');
  assert.equal(fingerprintOf('y'.repeat(MAX_FINGERPRINT_CHARS * 3)).length, MAX_FINGERPRINT_CHARS);
  assert.equal(fingerprintOf({ toString: () => 'z' }), '');
});

test('caps: a page with more media rules and probe elements than the caps is read up to the caps, and the probe still finds 900', async () => {
  const r = await detectBreakpoints(`${appUrl}huge`, cfgFor(appUrl));
  // 3000 distinct min-width rules from 200 px: only the first MAX_MEDIA_TEXTS are read (900 is among them).
  assert.equal(r.widths.length, MAX_MEDIA_TEXTS);
  assert.equal(r.widths.at(-1), 200 + MAX_MEDIA_TEXTS - 1);
  assert.equal(r.source, 'mixed');
  assert.equal(r.bands.length, 6);
});

test('robots opt-out covers only the config\'s start origin and allowedOrigins; any other origin\'s robots.txt is honoured', async () => {
  const optOut = { respectRobots: false, robotsOptOutReason: 'our own test app' };
  // Opted out for another origin (this file's app): the fixture's robots.txt still refuses /private/.
  fx.hits.length = 0;
  const err = await detectBreakpoints(`${fx.url}private/report`, cfgFor(appUrl, { safety: optOut })).then(() => null, (e: unknown) => e);
  assert.ok(err instanceof ProbeRefusedError && err.kind === 'robots', String(err));
  assert.deepEqual(paths(fx.hits), ['/robots.txt']);
  // Opted out for the fixture itself: robots.txt is never fetched and the page loads.
  fx.hits.length = 0;
  const ok = await detectBreakpoints(`${fx.url}private/report`, cfgFor(fx.url, { safety: optOut }));
  assert.equal(ok.url, `${fx.url}private/report`);
  assert.ok(!paths(fx.hits).includes('/robots.txt'));
  assert.ok(paths(fx.hits).includes('/private/report'));
  // Through allowedOrigins as well.
  fx.hits.length = 0;
  await detectBreakpoints(`${fx.url}private/report`, cfgFor(appUrl, { safety: { ...optOut, allowedOrigins: [fx.url] } }));
  assert.ok(!paths(fx.hits).includes('/robots.txt'));
});

test('probe: a sub-frame navigation is aborted (the /about iframe never loads /about-frame)', async () => {
  const url = `${fx.url}about`;
  const probe = await openProbePage(cfgFor(url), { url, viewport: { width: 1280, height: 800 } });
  fx.hits.length = 0;
  try {
    await probe.goto(url);
    await probe.page.waitForLoadState('networkidle', { timeout: 2000 }).catch(() => {});
    assert.ok(probe.blocked >= 1, `blocked ${probe.blocked}`);
  } finally {
    await probe.close();
  }
  assert.ok(paths(fx.hits).includes('/about'));
  assert.ok(!paths(fx.hits).includes('/about-frame'), 'the iframe document was never requested');
});

test('probe: a main-frame redirect hop into blockRequestPatterns (/v2/go-insights) is refused with kind blocked', async () => {
  const url = `${fx.url}v2/go-insights`;
  const probe = await openProbePage(cfgFor(url), { url, viewport: { width: 1280, height: 800 } });
  fx.hits.length = 0;
  try {
    const err = await probe.goto(url).then(() => null, (e: unknown) => e);
    assert.ok(err instanceof ProbeRefusedError && err.kind === 'blocked' && /_vercel\/insights\/view/.test(err.reason), String(err));
  } finally {
    await probe.close();
  }
  assert.ok(paths(fx.hits).includes('/v2/go-insights'));
  assert.ok(!paths(fx.hits).includes('/_vercel/insights/view'), 'the blocked hop was never requested');
});

test('CLI: a URL robots.txt disallows is invalid-config with exit 1', async () => {
  const cfgFile = join(tmp('cli-robots-cfg'), 'fixture.json');
  writeFileSync(cfgFile, JSON.stringify({ target: 'bp', startUrl: fx.url, politeness: POLITENESS }));
  const r = await runCli(['breakpoints', `${fx.url}private/report`, '--config', cfgFile, '--json']);
  assert.equal(r.code, 1, r.stderr);
  const env = JSON.parse(r.stdout) as { ok: boolean; error: { code: string; message: string } };
  assert.deepEqual([env.ok, env.error.code], [false, 'invalid-config']);
  assert.match(env.error.message, /^robots: /);
});

test('signals: SIGINT during `auto` detection stops the set before it is created (no set.json, no member, lock released)', async () => {
  const cfg = cfgFor(`${fx.url}v2/responsive`);
  const crawled: string[] = [];
  // A signal that arrives while detection finishes.
  await assert.rejects(runCrawlSet(setOpts(cfg), {
    detectBreakpoints: async () => {
      process.emit('SIGINT');
      return buildReport(cfg.startUrl, [900], [], 0);
    },
    crawl: async (o) => { crawled.push(o.viewport); throw new Error('no member may run'); },
  }), CrawlSetStoppedError);
  // A signal that cuts detection short: the detector sees its AbortSignal fire.
  let sawAbort = false;
  const t0 = Date.now();
  setTimeout(() => process.emit('SIGINT'), 300);
  await assert.rejects(runCrawlSet(setOpts(cfg), {
    detectBreakpoints: (_u, _c, o) => new Promise((_, reject) => {
      o.signal?.addEventListener('abort', () => { sawAbort = true; reject(new BreakpointsAbortedError('stopped')); });
    }),
    crawl: async (o) => { crawled.push(o.viewport); throw new Error('no member may run'); },
  }), CrawlSetStoppedError);
  assert.ok(sawAbort && Date.now() - t0 < 5000);
  assert.deepEqual(crawled, []);
  assert.ok(!existsSync(join(runsRoot(cfg.outDir), 'sets')), 'no set.json was written');
  assert.ok(!existsSync(LOCK), 'the lock was released');
});

test('duplicates: ["auto", "auto"] and a configured viewport named auto-<width> next to `auto` fail before the lock and detection', async () => {
  let acquired = 0;
  let detected = 0;
  const deps: Partial<CrawlSetDeps> = {
    acquireLockHandle: (p, i) => { acquired++; return acquireLockHandle(p, i); },
    detectBreakpoints: async (u) => { detected++; return buildReport(u, [900], [], 0); },
    crawl: async () => { throw new Error('no member may run'); },
  };
  const cfg = cfgFor(`${fx.url}v2/responsive`);
  await assert.rejects(runCrawlSet({ ...setOpts(cfg), viewports: ['auto', 'auto'] as ViewportSpec[] }, deps), /"auto" is listed twice/);
  await assert.rejects(runCrawlSet({ ...setOpts(cfg), viewports: ['desktop', 'auto', 'desktop'] as ViewportSpec[] }, deps), ConfigError);
  const named = cfgFor(`${fx.url}v2/responsive`, { viewports: { 'auto-1440': { name: 'auto-1440', width: 1440, height: 900 } } });
  await assert.rejects(runCrawlSet({ ...setOpts(named), viewports: ['auto', 'auto-1440'] as ViewportSpec[] }, deps), /may collide/);
  assert.deepEqual([acquired, detected], [0, 0]);
});

test('caps: a page with Array.prototype index setters and Object.prototype setters cannot inflate what crosses into this process', async () => {
  const sizes: { kind: string; chars: number }[] = [];
  const open: typeof openProbePage = async (c, o) => {
    const p = await openProbePage(c, o);
    const evaluate = p.page.evaluate.bind(p.page) as (script: string) => Promise<unknown>;
    // Record the size of every result the page hands back, before anything on this side trims it.
    (p.page as unknown as { evaluate: (script: string) => Promise<unknown> }).evaluate = async (script: string) => {
      const out = await evaluate(script);
      const kind = script.includes('document.styleSheets') ? 'sheets' : script.includes('querySelectorAll') ? 'fingerprint' : 'other';
      sizes.push({ kind, chars: typeof out === 'string' ? out.length : JSON.stringify(out ?? null).length });
      return out;
    };
    return p;
  };
  const r = await detectBreakpoints(`${appUrl}tamper`, cfgFor(appUrl), { openProbe: open });
  assert.equal(r.source, 'mixed');
  assert.deepEqual(r.widths, [600, 900], 'the tamper adds no widths');
  const sheets = sizes.filter((x) => x.kind === 'sheets');
  const fps = sizes.filter((x) => x.kind === 'fingerprint');
  assert.equal(sheets.length, 1);
  assert.ok(fps.length >= 19, `the probe ran (${fps.length} fingerprints)`);
  assert.ok(sheets[0].chars < 1000, `the sheet result is ${sheets[0].chars} chars`);
  assert.ok(sheets[0].chars <= MAX_SHEET_RESULT_CHARS);
  for (const f of fps) assert.ok(f.chars <= MAX_FINGERPRINT_CHARS && f.chars < 2000, `a fingerprint is ${f.chars} chars`);
  // Control: the tamper is live where the probe's scripts run (an array write there is inflated).
  const probe = await openProbePage(cfgFor(appUrl), { url: `${appUrl}tamper`, viewport: { width: 1280, height: 800 } });
  try {
    await probe.goto(`${appUrl}tamper`);
    assert.equal(await probe.page.evaluate('(() => { const a = []; a[a.length] = "m"; return a.length; })()'), 200000);
  } finally {
    await probe.close();
  }
});
