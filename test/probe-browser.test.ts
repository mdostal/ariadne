// The probe browser (src/crawl/probe-browser.ts): the options the contrast pass opens its pages with
// (colour scheme, reduced motion, an init script, viewport, touch and user-agent class) and the two
// config rules every caller's main-frame navigations obey (allowed origins, excludeRoutes), with the
// start-URL exemption (startUrlAsRoot) breakpoint detection and the run queue's version probe use.
// Its parity with the crawl's request layers is in test/breakpoints.test.ts (the /v2/probe/* table).
// Local fixture only.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildConfig, type CrawlConfig } from '../src/config.ts';
import { detectBreakpoints } from '../src/crawl/breakpoints.ts';
import { openProbePage, ProbeRefusedError, type ProbeOptions, type ProbePage } from '../src/crawl/probe-browser.ts';
import { probeAppVersion } from '../src/crawl/queue.ts';
import { closeServer, listen, startFixture, type Fixture, type Hit } from './fixtures/server.ts';

const POLITENESS = { actionDelayMs: 250, settleTimeoutMs: 1000, navigationTimeoutMs: 10000, maxLoadAvg: 0, loadWaitSec: 1 };
const VIEW = { width: 1280, height: 800 };
const made: string[] = [];

let fx: Fixture;
// A second fixture whose robots.txt answers 404 (everything allowed): its second listener's
// /x/to-private is then a start URL that redirects to another origin and loads.
let open: Fixture;
before(async () => {
  fx = await startFixture();
  open = await startFixture({ robots: 'status-404' });
});
after(async () => {
  await fx?.close();
  await open?.close();
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

function cfgFor(startUrl: string, over: Record<string, unknown> = {}): CrawlConfig {
  const outDir = mkdtempSync(join(tmpdir(), 'ariadne-probe-'));
  made.push(outDir);
  return buildConfig({ target: 'probe', startUrl, politeness: POLITENESS, screenshots: false, outDir, ...over } as Parameters<typeof buildConfig>[0]);
}

const paths = (hits: Hit[]): string[] => hits.map((h) => h.path);

/** Opens a probe, runs `fn` with both hit logs emptied, and always closes the probe. */
async function withProbe<T>(cfg: CrawlConfig, opts: Partial<ProbeOptions>, fn: (probe: ProbePage) => Promise<T>): Promise<T> {
  const probe = await openProbePage(cfg, { url: cfg.startUrl, viewport: VIEW, ...opts });
  fx.hits.length = 0;
  fx.crossOriginHits.length = 0;
  try {
    return await fn(probe);
  } finally {
    await probe.close();
  }
}

const refusal = (p: Promise<unknown>): Promise<unknown> => p.then(() => null, (e: unknown) => e);

/** Polls until the probe reports a refused navigation (or 10 s pass) and returns it. */
async function refusedNavigation(probe: ProbePage): Promise<ProbeRefusedError | null> {
  for (let i = 0; i < 200 && probe.navigationRefused === null; i++) await new Promise((r) => setTimeout(r, 50));
  return probe.navigationRefused;
}
/** navigationRefused, read through a function: assert.equal(x, null) on the property would narrow it for the rest of a test. */
const refusedNow = async (probe: ProbePage): Promise<ProbeRefusedError | null> => probe.navigationRefused;
const MEDIA = `({ dark: matchMedia('(prefers-color-scheme: dark)').matches, light: matchMedia('(prefers-color-scheme: light)').matches, reduce: matchMedia('(prefers-reduced-motion: reduce)').matches })`;

// ---------- options ----------

test('options: colorScheme and reducedMotion reach the page; without them the page is light with motion', async () => {
  const cfg = cfgFor(`${fx.url}v2/dead-end`);
  const dark = await withProbe(cfg, { colorScheme: 'dark', reducedMotion: 'reduce' }, async (probe) => {
    await probe.goto(cfg.startUrl);
    return probe.page.evaluate(MEDIA);
  });
  assert.deepEqual(dark, { dark: true, light: false, reduce: true });
  const light = await withProbe(cfg, { colorScheme: 'light', reducedMotion: 'no-preference' }, async (probe) => {
    await probe.goto(cfg.startUrl);
    return probe.page.evaluate(MEDIA);
  });
  assert.deepEqual(light, { dark: false, light: true, reduce: false });
  const plain = await withProbe(cfg, {}, async (probe) => {
    await probe.goto(cfg.startUrl);
    return probe.page.evaluate(MEDIA);
  });
  assert.deepEqual(plain, { dark: false, light: true, reduce: false });
});

test('options: initScript runs before the page\'s own scripts (a localStorage theme is applied) and after the guard script', async () => {
  const cfg = cfgFor(`${fx.url}v2/contrast/`);
  // The page's head script copies localStorage.theme to <html class>; without an entry it is "light".
  const initScript = `localStorage.setItem('theme', 'dark'); globalThis.__sawGuard = Object.prototype.hasOwnProperty.call(globalThis, '__ariadneGuard');`;
  const themed = await withProbe(cfg, { initScript }, async (probe) => {
    await probe.goto(cfg.startUrl);
    return probe.page.evaluate(`({ cls: document.documentElement.className, sawGuard: globalThis.__sawGuard, sharedWorkerStubbed: !/native code/.test(String(SharedWorker)) })`);
  });
  assert.deepEqual(themed, { cls: 'dark', sawGuard: true, sharedWorkerStubbed: true });
  const plain = await withProbe(cfg, {}, async (probe) => {
    await probe.goto(cfg.startUrl);
    return probe.page.evaluate(`({ cls: document.documentElement.className, sawGuard: globalThis.__sawGuard })`);
  });
  assert.deepEqual(plain, { cls: 'light', sawGuard: undefined });
  assert.deepEqual(fx.hits.filter((h) => h.method !== 'GET'), []);
});

test('options: an initScript that is not a valid function body is refused before any browser starts (it shares one script with the guard)', async () => {
  const cfg = cfgFor(`${fx.url}v2/dead-end`);
  fx.hits.length = 0;
  // Unbalanced, and a body that would close the wrapper and open another.
  for (const initScript of ['if (', '}); (function () {', 'let x = ;']) {
    await assert.rejects(openProbePage(cfg, { url: cfg.startUrl, viewport: VIEW, initScript }), /initScript is not a valid function body/, initScript);
  }
  assert.deepEqual(fx.hits, []);
});

test('options: viewport size, touch and the user-agent class (a phone probe looks like the crawl\'s mobile viewport)', async () => {
  const cfg = cfgFor(`${fx.url}v2/dead-end`);
  const FACTS = `({ w: innerWidth, h: innerHeight, sw: screen.width, sh: screen.height, touch: navigator.maxTouchPoints > 0, coarse: matchMedia('(pointer: coarse)').matches, ua: navigator.userAgent })`;
  type Facts = { w: number; h: number; sw: number; sh: number; touch: boolean; coarse: boolean; ua: string };
  const desk = (await withProbe(cfg, { viewport: { width: 1000, height: 700 } }, async (probe) => {
    await probe.goto(cfg.startUrl);
    return probe.page.evaluate(FACTS);
  })) as Facts;
  assert.deepEqual([desk.w, desk.h, desk.touch, desk.coarse], [1000, 700, false, false]);
  assert.ok(!/iPhone|iPad/.test(desk.ua) && desk.ua.endsWith(cfg.userAgentSuffix), desk.ua);
  const phone = (await withProbe(cfg, { viewport: { width: 390, height: 844, isMobile: true, hasTouch: true }, device: 'iPhone 13' }, async (probe) => {
    await probe.goto(cfg.startUrl);
    return probe.page.evaluate(FACTS);
  })) as Facts;
  assert.deepEqual([phone.sw, phone.sh, phone.touch, phone.coarse], [390, 844, true, true]);
  assert.ok(/iPhone/.test(phone.ua) && phone.ua.endsWith(cfg.userAgentSuffix), phone.ua);
  const tablet = (await withProbe(cfg, { viewport: { width: 768, height: 1024, hasTouch: true }, device: 'iPad (gen 7)' }, async (probe) => {
    await probe.goto(cfg.startUrl);
    return probe.page.evaluate(FACTS);
  })) as Facts;
  assert.deepEqual([tablet.w, tablet.touch], [768, true]);
  assert.ok(/iPad/.test(tablet.ua), tablet.ua);
});

// ---------- allowed origins ----------

test('allowed origins: a URL on another origin is refused before any request, its robots.txt included', async () => {
  const cfg = cfgFor(`${fx.url}v2/dead-end`);
  const off = `${fx.crossOriginUrl}x/breakpoints.css`;
  await withProbe(cfg, {}, async (probe) => {
    const err = await refusal(probe.goto(off));
    assert.ok(err instanceof ProbeRefusedError && err.kind === 'origin' && err.url === off, String(err));
    assert.match(err.reason, /outside the allowed origins/);
    const same = await probe.refusalFor(off);
    assert.ok(same instanceof ProbeRefusedError && same.kind === 'origin');
    assert.equal(await probe.refusalFor(cfg.startUrl), null);
    for (const bad of ['file:///etc/hostname', 'data:text/html,<h1>x</h1>', 'not a url']) {
      const e = await refusal(probe.goto(bad));
      assert.ok(e instanceof ProbeRefusedError && e.kind === 'origin', `${bad}: ${String(e)}`);
    }
  });
  assert.deepEqual(fx.crossOriginHits, [], 'the other origin was never contacted');
  assert.deepEqual(paths(fx.hits), ['/robots.txt'], 'only robots.txt of the allowed origin (for refusalFor of the start URL)');
});

test('allowed origins: safety.allowedOrigins admits a second origin, and the probe\'s first URL admits its own', async () => {
  const off = `${fx.crossOriginUrl}x/breakpoints.css`;
  const cfg = cfgFor(`${fx.url}v2/dead-end`, { safety: { allowedOrigins: [fx.crossOriginUrl] } });
  await withProbe(cfg, {}, async (probe) => {
    assert.equal((await probe.goto(off))?.status(), 200);
  });
  assert.deepEqual(paths(fx.crossOriginHits), ['/robots.txt', '/x/breakpoints.css']);
  // `ariadne breakpoints <url> --config <cfg of another origin>`: the URL it was opened for is allowed.
  await withProbe(cfgFor(`${fx.url}v2/dead-end`), { url: off }, async (probe) => {
    assert.equal((await probe.goto(off))?.status(), 200);
  });
  assert.deepEqual(paths(fx.crossOriginHits), ['/robots.txt', '/x/breakpoints.css']);
});

test('allowed origins: a redirect hop to another origin is refused at the hop (that origin gets no request)', async () => {
  // The second listener's /x/to-private answers 302 to the app origin, which this config does not allow.
  const url = `${fx.crossOriginUrl}x/to-private`;
  const cfg = cfgFor(url);
  await withProbe(cfg, {}, async (probe) => {
    const err = await refusal(probe.goto(url));
    assert.ok(err instanceof ProbeRefusedError && err.kind === 'origin', String(err));
    assert.match(err.reason, /redirect to .*\/private\/report: .* is outside the allowed origins/);
    assert.ok(probe.blocked >= 1, `blocked ${probe.blocked}`);
  });
  assert.ok(paths(fx.crossOriginHits).includes('/x/to-private'));
  assert.deepEqual(fx.hits, [], 'the app origin was never contacted, not even for robots.txt');
});

test('allowed origins and excludeRoutes: a navigation the page starts itself is aborted and reported (navigationRefused)', async () => {
  const cfg = cfgFor(`${fx.url}v2/dead-end`, { excludeRoutes: ['^/about$'] });
  await withProbe(cfg, {}, async (probe) => {
    await probe.goto(cfg.startUrl);
    assert.equal(await refusedNow(probe), null);
    const before = probe.blocked;
    await probe.page.evaluate(`location.href = ${JSON.stringify(`${fx.crossOriginUrl}x/breakpoints.css`)}`).catch(() => {});
    const off = await refusedNavigation(probe);
    assert.equal(off?.kind, 'origin');
    assert.equal(off?.url, `${fx.crossOriginUrl}x/breakpoints.css`);
    assert.equal(probe.blocked, before + 1, 'the off-origin navigation was aborted');
    // The next goto starts clean.
    await probe.goto(cfg.startUrl);
    assert.equal(await refusedNow(probe), null);
    await probe.page.evaluate(`location.href = '/about'`).catch(() => {});
    assert.equal((await refusedNavigation(probe))?.kind, 'excluded');
    assert.equal(probe.blocked, before + 2, 'the navigation onto an excluded route was aborted');
  });
  assert.deepEqual(fx.crossOriginHits, []);
  assert.ok(!paths(fx.hits).includes('/about'));
});

test('a refusal of the previous page\'s own navigation, made while the next goto waits, is not held against the next page', async () => {
  // A long polite pause, so the old page's navigation (100 ms after the goto starts) falls inside it.
  const cfg = cfgFor(`${fx.url}v2/dead-end`, { politeness: { ...POLITENESS, actionDelayMs: 2000 } });
  await withProbe(cfg, {}, async (probe) => {
    await probe.goto(cfg.startUrl);
    const before = probe.blocked;
    await probe.page.evaluate(`setTimeout(() => { location.href = ${JSON.stringify(`${fx.crossOriginUrl}x/breakpoints.css`)}; }, 100)`);
    const res = await probe.goto(`${fx.url}v2/`);
    assert.equal(res?.status(), 200);
    assert.equal(probe.blocked, before + 1, 'the old page did start its navigation during the pause, and it was aborted');
    assert.equal(await refusedNow(probe), null, 'the next page loaded: nothing of it was refused');
    assert.equal(new URL(probe.page.url()).pathname, '/v2/');
  });
  assert.deepEqual(fx.crossOriginHits, []);
});

// ---------- excludeRoutes ----------

test('excludeRoutes: an excluded URL is refused before any request; a redirect hop onto one is refused at the hop', async () => {
  // Patterns are tested against the pathname, case-insensitively, as the crawler tests a link.
  const cfg = cfgFor(`${fx.url}v2/`, { excludeRoutes: ['^/V2/dead-end$', '^/private/'] });
  await withProbe(cfg, {}, async (probe) => {
    const err = await refusal(probe.goto(`${fx.url}v2/dead-end?x=1`));
    assert.ok(err instanceof ProbeRefusedError && err.kind === 'excluded', String(err));
    assert.match(err.reason, /matches excludeRoutes/);
    assert.deepEqual(fx.hits, [], 'nothing was requested, robots.txt included');
    // /v2/go-note answers 302 to /private/public-note, which robots.txt allows and excludeRoutes does not.
    const hop = await refusal(probe.goto(`${fx.url}v2/go-note`));
    assert.ok(hop instanceof ProbeRefusedError && hop.kind === 'excluded', String(hop));
    assert.match(hop.reason, /redirect to .*\/private\/public-note/);
    assert.equal((await probe.refusalFor(`${fx.url}private/public-note`))?.kind, 'excluded');
    // Robots still decides for what the config lets through.
    assert.equal((await probe.goto(`${fx.url}v2/`))?.status(), 200);
  });
  assert.ok(paths(fx.hits).includes('/v2/go-note'));
  assert.ok(!paths(fx.hits).includes('/private/public-note'), 'the excluded hop was never requested');
  assert.ok(!paths(fx.hits).includes('/v2/dead-end'));
});

// ---------- the start URL, judged as Crawler.root() judges it (startUrlAsRoot) ----------

test('startUrlAsRoot: goto(opts.url) and its hops ignore allowedOrigins and excludeRoutes; page-started navigations and other URLs stay confined', async () => {
  // The start URL redirects to another origin (the app's), which the config does not allow.
  const start = `${open.crossOriginUrl}x/to-private`;
  const cfg = cfgFor(start, { excludeRoutes: ['^/private/'] });
  const probe = await openProbePage(cfg, { url: start, viewport: VIEW, startUrlAsRoot: true });
  open.hits.length = 0;
  try {
    assert.equal(await probe.refusalFor(start), null);
    const res = await probe.goto(start);
    assert.equal(res?.status(), 200);
    assert.equal(probe.page.url(), `${open.url}private/report`, 'the redirect to the other origin, onto an excluded route, was followed');
    assert.equal(await refusedNow(probe), null);
    // Not the start URL: confined as ever, by goto and by refusalFor.
    const other = await refusal(probe.goto(`${open.url}v2/dead-end`));
    assert.ok(other instanceof ProbeRefusedError && other.kind === 'origin', String(other));
    assert.equal((await probe.refusalFor(`${open.url}private/report`))?.kind, 'origin');
    // A navigation the page starts itself is confined, even to the very URL the start chain ended on.
    await probe.goto(start);
    const before = probe.blocked;
    await probe.page.evaluate('location.reload()').catch(() => {});
    assert.equal((await refusedNavigation(probe))?.kind, 'origin');
    assert.equal(probe.blocked, before + 1);
  } finally {
    await probe.close();
  }
  assert.deepEqual(paths(open.hits).filter((p) => p !== '/robots.txt'), ['/private/report', '/private/report'], 'two root loads; the reload and /v2/dead-end were never requested');
  // robots.txt still decides for a start chain: on the standard fixture the same hop is disallowed.
  const strict = `${fx.crossOriginUrl}x/to-private`;
  const probe2 = await openProbePage(cfgFor(strict), { url: strict, viewport: VIEW, startUrlAsRoot: true });
  fx.hits.length = 0;
  try {
    const err = await refusal(probe2.goto(strict));
    assert.ok(err instanceof ProbeRefusedError && err.kind === 'robots', String(err));
  } finally {
    await probe2.close();
  }
  assert.ok(!paths(fx.hits).includes('/private/report'));
});

test('startUrlAsRoot: the exemption ends with the start URL\'s redirect chain; a navigation the start page starts before `load` is confined', async () => {
  // /start answers 200 the first time, with a script that navigates to itself before `load`; that
  // second request gets a 302 to another origin. The hop belongs to the page's navigation, not to
  // the goto's chain (which ended at the 200), so it is refused, whether the flag is on or off.
  for (const startUrlAsRoot of [true, false]) {
    const otherHits: string[] = [];
    const other = createServer((req, res) => {
      otherHits.push(`${req.method} ${req.url}`);
      res.writeHead(req.url === '/second' ? 200 : 404, { 'content-type': 'text/html' });
      res.end('<!doctype html><html><head><title>Second</title></head><body><h1>Second</h1></body></html>');
    });
    const otherUrl = await listen(other);
    let starts = 0;
    const app = createServer((req, res) => {
      if (req.url !== '/start') {
        res.writeHead(404, { 'content-type': 'text/plain' }); // robots.txt too: everything is allowed
        res.end('not found');
        return;
      }
      if (++starts === 1) {
        res.writeHead(200, { 'content-type': 'text/html' });
        res.end('<!doctype html><html><head><title>Start</title><script>location.href = location.href;</script></head><body><h1>Start</h1></body></html>');
        return;
      }
      res.writeHead(302, { location: `${otherUrl}second` });
      res.end();
    });
    const start = `${await listen(app)}start`;
    const probe = await openProbePage(cfgFor(start), { url: start, viewport: VIEW, startUrlAsRoot });
    try {
      await probe.goto(start).catch(() => {}); // the page's own navigation may interrupt this one
      const refused = await refusedNavigation(probe);
      assert.equal(refused?.kind, 'origin', `startUrlAsRoot ${startUrlAsRoot}: ${String(refused)}`);
      assert.match(refused?.reason ?? '', /redirect to .*\/second: .* is outside the allowed origins/);
      assert.equal(starts, 2, 'the page did navigate to itself');
      assert.deepEqual(otherHits, [], `startUrlAsRoot ${startUrlAsRoot}: the other origin got no request, robots.txt included`);
    } finally {
      await probe.close();
      await closeServer(app);
      await closeServer(other);
    }
  }
});

test('scenario A: a start URL on excludeRoutes, or redirecting onto one, still gets its breakpoints detected and its app version read', async () => {
  // The crawler accepts both by design (Crawler.root, and capture() for "the start URL, a redirect").
  const VP = { width: 1280, height: 800 };
  const on = cfgFor(`${fx.url}v2/responsive`, { excludeRoutes: ['^/v2/responsive$'] });
  const report = await detectBreakpoints(on.startUrl, on); // what `ariadne crawl --viewports auto` calls (runCrawlSet)
  assert.equal(report.url, on.startUrl);
  assert.ok(report.widths.includes(900), `widths ${report.widths}`);
  assert.equal(await probeAppVersion(on, VP), 'fixture-1');
  // /v2/go-note answers 302 to /private/public-note, which robots.txt allows.
  const onto = cfgFor(`${fx.url}v2/go-note`, { excludeRoutes: ['^/private/'] });
  fx.hits.length = 0;
  assert.equal((await detectBreakpoints(onto.startUrl, onto)).url, onto.startUrl);
  assert.equal(await probeAppVersion(onto, VP), 'fixture-1');
  assert.equal(paths(fx.hits).filter((p) => p === '/private/public-note').length, 2, 'both followed the redirect');
});

test('scenario B: a start URL that redirects to an origin outside safety.allowedOrigins is followed by breakpoint detection and the version probe', async () => {
  // As http: to https: or apex to www does. The second listener's /x/to-private answers 302 to the app origin.
  const cfg = cfgFor(`${open.crossOriginUrl}x/to-private`);
  assert.deepEqual(cfg.safety.allowedOrigins, []);
  open.hits.length = 0;
  const report = await detectBreakpoints(cfg.startUrl, cfg);
  assert.equal(report.url, cfg.startUrl);
  // The run queue reads this before every chunk; a refusal there shows as "app version unknown".
  assert.equal(await probeAppVersion(cfg, { width: 1280, height: 800 }), 'fixture-1');
  assert.equal(paths(open.hits).filter((p) => p === '/private/report').length, 2, 'both loaded the page the redirect leads to');
  assert.deepEqual(open.hits.filter((h) => h.method !== 'GET'), []);
});
