// The probe browser (src/crawl/probe-browser.ts): the options the contrast pass opens its pages with
// (colour scheme, reduced motion, an init script, viewport, touch and user-agent class) and the two
// config rules every caller's main-frame navigations obey (allowed origins, excludeRoutes).
// Its parity with the crawl's request layers is in test/breakpoints.test.ts (the /v2/probe/* table).
// Local fixture only.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildConfig, type CrawlConfig } from '../src/config.ts';
import { openProbePage, ProbeRefusedError, type ProbeOptions, type ProbePage } from '../src/crawl/probe-browser.ts';
import { startFixture, type Fixture, type Hit } from './fixtures/server.ts';

const POLITENESS = { actionDelayMs: 250, settleTimeoutMs: 1000, navigationTimeoutMs: 10000, maxLoadAvg: 0, loadWaitSec: 1 };
const VIEW = { width: 1280, height: 800 };
const made: string[] = [];

let fx: Fixture;
before(async () => { fx = await startFixture(); });
after(async () => {
  await fx?.close();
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
    // Read through a function: assert.equal(x, null) would narrow the property itself for the rest of the test.
    const refused = (): ProbeRefusedError | null => probe.navigationRefused;
    await probe.goto(cfg.startUrl);
    assert.equal(refused(), null);
    const before = probe.blocked;
    await probe.page.evaluate(`location.href = ${JSON.stringify(`${fx.crossOriginUrl}x/breakpoints.css`)}`).catch(() => {});
    await probe.page.waitForTimeout(600);
    assert.equal(probe.blocked, before + 1, 'the off-origin navigation was aborted');
    assert.equal(refused()?.kind, 'origin');
    assert.equal(refused()?.url, `${fx.crossOriginUrl}x/breakpoints.css`);
    // The next goto starts clean.
    await probe.goto(cfg.startUrl);
    assert.equal(refused(), null);
    await probe.page.evaluate(`location.href = '/about'`).catch(() => {});
    await probe.page.waitForTimeout(600);
    assert.equal(probe.blocked, before + 2, 'the navigation onto an excluded route was aborted');
    assert.equal(refused()?.kind, 'excluded');
  });
  assert.deepEqual(fx.crossOriginHits, []);
  assert.ok(!paths(fx.hits).includes('/about'));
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
