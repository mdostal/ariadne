// viewport-presets-crawl-sets: presets, the `phone` alias, WxH[,touch] specs and the --viewports list (C10, D9).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { devices } from 'playwright';
import {
  buildConfig, ConfigError, DEFAULT_VIEWPORTS, resolveViewport, resolveViewports, splitViewportList, type CrawlConfig, type ResolvedViewport,
} from '../src/config.ts';
import { uaDeviceFor, viewportClassFor } from '../src/crawler.ts';

const base = { target: 'fixture', startUrl: 'http://127.0.0.1:1/' };
const cfg = (over: Record<string, unknown> = {}): CrawlConfig => buildConfig({ ...base, ...over });

test('AC1: DEFAULT_VIEWPORTS is exactly desktop 1440x900, tablet 768x1024 touch and mobile 390x844 touch', () => {
  assert.deepEqual(DEFAULT_VIEWPORTS, {
    desktop: { name: 'desktop', width: 1440, height: 900 },
    tablet: { name: 'tablet', width: 768, height: 1024, isMobile: true, hasTouch: true },
    mobile: { name: 'mobile', width: 390, height: 844, isMobile: true, hasTouch: true },
  });
  // A config without viewports gets exactly the presets (a copy: editing it leaves the presets alone).
  const c = cfg();
  assert.deepEqual(c.viewports, DEFAULT_VIEWPORTS);
  c.viewports.desktop.width = 1;
  assert.equal(DEFAULT_VIEWPORTS.desktop.width, 1440);
});

test('AC1: each preset resolves with its own class and source preset; `phone` is the mobile preset with class mobile', () => {
  const c = cfg();
  assert.deepEqual(resolveViewport('desktop', c), { name: 'desktop', width: 1440, height: 900, class: 'desktop', source: 'preset' });
  assert.deepEqual(resolveViewport('tablet', c), { name: 'tablet', width: 768, height: 1024, isMobile: true, hasTouch: true, class: 'tablet', source: 'preset' });
  const mobile = { name: 'mobile', width: 390, height: 844, isMobile: true, hasTouch: true, class: 'mobile', source: 'preset' };
  assert.deepEqual(resolveViewport('mobile', c), mobile);
  assert.deepEqual(resolveViewport('phone', c), mobile);
});

test('a config entry overrides a preset without losing its class; a config-only name is custom', () => {
  const c = cfg({ viewports: { desktop: { width: 1280, height: 800 }, wide: { name: 'wide', width: 1920, height: 1080 }, phone: { name: 'phone', width: 360, height: 740, isMobile: true, hasTouch: true } } });
  assert.deepEqual(resolveViewport('desktop', c), { name: 'desktop', width: 1280, height: 800, class: 'desktop', source: 'preset' });
  assert.deepEqual(resolveViewport('wide', c), { name: 'wide', width: 1920, height: 1080, class: 'custom', source: 'custom' });
  // A config `phone` entry wins over the alias, and keeps the mobile class.
  assert.deepEqual(resolveViewport('phone', c), { name: 'phone', width: 360, height: 740, isMobile: true, hasTouch: true, class: 'mobile', source: 'preset' });
  // `phone` without a config entry follows the config's mobile entry.
  const m = cfg({ viewports: { mobile: { width: 400, height: 800 } } });
  assert.deepEqual(resolveViewport('phone', m), { name: 'mobile', width: 400, height: 800, isMobile: true, hasTouch: true, class: 'mobile', source: 'preset' });
});

test('AC2: `desktop,1000x700,1200x800,touch` folds touch into the WxH before it and yields three ResolvedViewports', () => {
  const specs = splitViewportList('desktop,1000x700,1200x800,touch');
  assert.deepEqual(specs, ['desktop', '1000x700', '1200x800,touch']);
  const want: ResolvedViewport[] = [
    { name: 'desktop', width: 1440, height: 900, class: 'desktop', source: 'preset' },
    { name: '1000x700', width: 1000, height: 700, class: 'custom', source: 'custom' },
    { name: '1200x800-touch', width: 1200, height: 800, isMobile: true, hasTouch: true, class: 'custom', source: 'custom' },
  ];
  assert.deepEqual(resolveViewports(specs, cfg()), want);
  // The 1000x700 viewport has no touch at all.
  const [, plain] = resolveViewports(specs, cfg());
  assert.ok(!plain.isMobile && !plain.hasTouch);
  // Spaces around entries are ignored; a single entry is a list of one.
  assert.deepEqual(splitViewportList(' tablet , 800x600 , touch '), ['tablet', '800x600,touch']);
  assert.deepEqual(splitViewportList('phone'), ['phone']);
});

test('AC2: an invalid spec is a ConfigError (split or resolve), before anything runs', () => {
  const c = cfg();
  const bad = [
    '0x700', 'huge', 'touch', 'touch,desktop', 'desktop,touch', '1000x0', '1000x700,touch,touch', '', 'desktop,,mobile', '20000x700',
    '700x10001', '01000x700', 'Desktop', 'desktop,desktop', 'phone,mobile', '1000X700', '-1x700', '1e3x700', '../x', 'auto', 'desktop,auto',
  ];
  for (const list of bad) {
    assert.throws(() => resolveViewports(splitViewportList(list), c), ConfigError, `${JSON.stringify(list)} is refused`);
  }
  assert.throws(() => resolveViewports(splitViewportList('auto'), c), /viewport "auto" needs breakpoints-auto/);
  assert.throws(() => resolveViewports([], c), ConfigError);
});

test('`auto` resolves only through an injected resolver (breakpoints-auto)', () => {
  const picked: ResolvedViewport[] = [{ name: 'auto-375', width: 375, height: 812, isMobile: true, hasTouch: true, class: 'mobile', source: 'auto' }];
  assert.deepEqual(resolveViewports(['desktop', 'auto'], cfg(), () => picked).map((v) => [v.name, v.source]), [['desktop', 'preset'], ['auto-375', 'auto']]);
});

test('the user-agent base follows the class; the three Playwright devices exist', () => {
  for (const name of ['Desktop Chrome', 'iPad (gen 7)', 'iPhone 13'] as const) assert.ok(devices[name], `device ${name}`);
  const c = cfg();
  assert.equal(uaDeviceFor(resolveViewport('desktop', c)), 'Desktop Chrome');
  assert.equal(uaDeviceFor(resolveViewport('tablet', c)), 'iPad (gen 7)');
  assert.equal(uaDeviceFor(resolveViewport('mobile', c)), 'iPhone 13');
  assert.equal(uaDeviceFor(resolveViewport('1000x700', c)), 'Desktop Chrome');
  assert.equal(uaDeviceFor(resolveViewport('1000x700,touch', c)), 'iPhone 13');
  // viewportClassFor keeps the name rule resolveViewport uses.
  assert.deepEqual(['desktop', 'tablet', 'mobile', 'phone', '1000x700'].map(viewportClassFor), ['desktop', 'tablet', 'mobile', 'mobile', 'custom']);
});
