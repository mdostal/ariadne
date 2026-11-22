import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildConfig, ConfigError, DEFAULTS, loadConfig, merge } from '../src/config.ts';

test('merge deep-merges objects and replaces arrays', () => {
  assert.deepEqual(merge({ a: { b: 1, c: 2 }, l: [1, 2] }, { a: { c: 3 }, l: [9] }), { a: { b: 1, c: 3 }, l: [9] });
});

test('buildConfig applies defaults and the three viewport presets', () => {
  const c = buildConfig({ target: 't', startUrl: 'https://x.test/', budget: { maxStates: 5 } });
  assert.equal(c.budget.maxStates, 5);
  assert.equal(c.budget.maxDepth, DEFAULTS.budget.maxDepth);
  assert.deepEqual(c.viewports, {
    desktop: { name: 'desktop', width: 1440, height: 900 },
    tablet: { name: 'tablet', width: 768, height: 1024, isMobile: true, hasTouch: true },
    mobile: { name: 'mobile', width: 390, height: 844, isMobile: true, hasTouch: true },
  });
  // `phone` is an alias (resolveViewport), not a config entry.
  assert.ok(!('phone' in c.viewports));
});

test('validation rejects impolite or broken configs', () => {
  assert.throws(() => buildConfig({ target: 't', startUrl: 'nope' }), ConfigError);
  assert.throws(() => buildConfig({ target: 't', startUrl: 'https://x.test', politeness: { actionDelayMs: 0 } }), /polite/);
  assert.throws(() => buildConfig({ target: 't', startUrl: 'https://x.test', safety: { destructivePatterns: ['('] } }), /invalid regex/);
  assert.throws(() => buildConfig({ target: 't', startUrl: 'https://x.test', budget: { maxStates: 0 } }), /maxStates/);
});

test('[SEC MOD-4] target, role.name and viewport names must be slugs; the error names the field', () => {
  const base = { target: 'fixture', startUrl: 'https://x.test/' };
  for (const bad of ['../x', 'a/b', 'My App', '--json', '']) {
    assert.throws(() => buildConfig({ ...base, target: bad }), (e: unknown) => e instanceof ConfigError && /- target (must match|is required)/.test(e.message), `target ${JSON.stringify(bad)}`);
    assert.throws(() => buildConfig({ ...base, role: { name: bad } }), (e: unknown) => e instanceof ConfigError && /- role\.name must match/.test(e.message), `role.name ${JSON.stringify(bad)}`);
    assert.throws(
      () => buildConfig({ ...base, viewports: { wide: { name: bad, width: 1600, height: 900 } } }),
      (e: unknown) => e instanceof ConfigError && /- viewports\.wide\.name must match/.test(e.message),
      `viewport name ${JSON.stringify(bad)}`,
    );
  }
  // A viewport without a name resolves to its key, so the key must be a slug.
  const noName = JSON.parse('{"My App":{"width":100,"height":100}}');
  assert.throws(() => buildConfig({ ...base, viewports: noName }), (e: unknown) => e instanceof ConfigError && /- viewports\.My App must match/.test(e.message));
  // Every bad field is reported at once, and the built-in names pass.
  assert.throws(() => buildConfig({ ...base, target: '../x', role: { name: 'a/b' } }), /target must match[\s\S]*role\.name must match/);
  const ok = buildConfig({ ...base, target: 'my-app-2', role: { name: 'trial-user' }, viewports: { wide: { name: '1600x900', width: 1600, height: 900 } } });
  assert.deepEqual(Object.keys(ok.viewports).sort(), ['desktop', 'mobile', 'tablet', 'wide']);
});

test('loadConfig resolves storageState relative to the config file', () => {
  const d = mkdtempSync(join(tmpdir(), 'ariadne-cfg-'));
  const f = join(d, 'c.json');
  writeFileSync(f, JSON.stringify({ target: 't', startUrl: 'https://x.test', role: { name: 'u', storageState: 'auth/u.json' } }));
  assert.equal(loadConfig(f).role.storageState, join(d, 'auth/u.json'));
});

test('shipped flayr config is valid', () => {
  const c = loadConfig(new URL('../configs/flayr-signed-out.json', import.meta.url).pathname);
  assert.equal(c.startUrl, 'https://flayr.social/');
  assert.equal(c.role.name, 'signed-out');
  assert.ok(c.safety.blockMutatingRequests);
});

// ---------- story screenshot-capture: the screenshots setting ----------

test('screenshots defaults to enabled, and a bare boolean is normalised to { enabled }', () => {
  const base = { target: 't', startUrl: 'https://x.test/' };
  const on = { enabled: true, maskSelectors: [], maxHeightPx: 32000 };
  assert.deepEqual(DEFAULTS.screenshots, on);
  assert.deepEqual(buildConfig(base).screenshots, on);
  assert.deepEqual(buildConfig({ ...base, screenshots: true }).screenshots, on);
  assert.deepEqual(buildConfig({ ...base, screenshots: false }).screenshots, { enabled: false, maskSelectors: [], maxHeightPx: 32000 });
  assert.deepEqual(buildConfig({ ...base, screenshots: { maskSelectors: ['.secret'] } }).screenshots, { enabled: true, maskSelectors: ['.secret'], maxHeightPx: 32000 });
  assert.deepEqual(buildConfig({ ...base, screenshots: { enabled: false, maxHeightPx: 9000 } }).screenshots, { enabled: false, maskSelectors: [], maxHeightPx: 9000 });
  // The defaults are not changed by a build.
  assert.deepEqual(DEFAULTS.screenshots, on);
});

test('a built config shares no object with DEFAULTS: editing one config never changes the next', () => {
  const base = { target: 't', startUrl: 'https://x.test/' };
  const first = buildConfig(base);
  first.screenshots.maskSelectors = ['nav >> a'];
  first.screenshots.enabled = false;
  first.signature.ignoreSelectors.push('.ticker');
  first.budget.maxStates = 1;
  assert.deepEqual(DEFAULTS.screenshots, { enabled: true, maskSelectors: [], maxHeightPx: 32000 });
  assert.deepEqual(DEFAULTS.signature.ignoreSelectors, []);
  const second = buildConfig(base);
  assert.deepEqual(second.screenshots, { enabled: true, maskSelectors: [], maxHeightPx: 32000 });
  assert.deepEqual(second.signature.ignoreSelectors, []);
  assert.notEqual(second.budget.maxStates, 1);
});

test('a config file may say "screenshots": false', () => {
  const d = mkdtempSync(join(tmpdir(), 'ariadne-cfg-'));
  const f = join(d, 'c.json');
  writeFileSync(f, JSON.stringify({ target: 't', startUrl: 'https://x.test', screenshots: false }));
  assert.deepEqual(loadConfig(f).screenshots, { enabled: false, maskSelectors: [], maxHeightPx: 32000 });
});

test('broken screenshots settings are refused, naming the field', () => {
  const build = (screenshots: unknown) => () => buildConfig({ target: 't', startUrl: 'https://x.test/', screenshots } as Parameters<typeof buildConfig>[0]);
  // [SEC MOD-6] the height cap is a positive integer and cannot be switched off.
  for (const bad of [0, -1, 1.5, null, false, '32000', Infinity]) {
    assert.throws(build({ maxHeightPx: bad }), (e: unknown) => e instanceof ConfigError && /screenshots\.maxHeightPx must be a positive integer/.test(e.message), `maxHeightPx ${String(bad)}`);
  }
  for (const bad of ['.secret', [''], ['  '], [1], null]) {
    assert.throws(build({ maskSelectors: bad }), (e: unknown) => e instanceof ConfigError && /screenshots\.maskSelectors must be an array/.test(e.message), `maskSelectors ${JSON.stringify(bad)}`);
  }
  assert.throws(build({ enabled: 'yes' }), /screenshots\.enabled must be true or false/);
  for (const bad of [null, 'on', 1, ['a']]) {
    assert.throws(build(bad), (e: unknown) => e instanceof ConfigError && /screenshots must be true, false or/.test(e.message), `screenshots ${JSON.stringify(bad)}`);
  }
});

test('shipped flayr config still validates, with the default screenshots setting', () => {
  const c = loadConfig(new URL('../configs/flayr-signed-out.json', import.meta.url).pathname);
  assert.deepEqual(c.screenshots, { enabled: true, maskSelectors: [], maxHeightPx: 32000 });
});

test('unknown keys under screenshots are refused, naming the key', () => {
  const build = (screenshots: unknown) => () => buildConfig({ target: 't', startUrl: 'https://x.test/', screenshots } as Parameters<typeof buildConfig>[0]);
  assert.throws(build({ excludeRoutes: ['^/admin'] }), (e: unknown) => e instanceof ConfigError && /- screenshots\.excludeRoutes is not a setting \(known: enabled, maskSelectors, maxHeightPx\)/.test(e.message));
  // A typo must not silently switch a protection off.
  assert.throws(build({ maskSelector: ['.secret'] }), /screenshots\.maskSelector is not a setting/);
  assert.throws(build({ enabled: true, maxHeight: 9000, format: 'png' }), /screenshots\.maxHeight is not a setting[\s\S]*screenshots\.format is not a setting/);
  assert.deepEqual(Object.keys(build({ enabled: true, maskSelectors: [], maxHeightPx: 100 })().screenshots).sort(), ['enabled', 'maskSelectors', 'maxHeightPx']);
});

test('[SEC MOD-6] mask and ignore selectors must be plain CSS: Playwright selector syntax is a config error', () => {
  const base = { target: 't', startUrl: 'https://x.test/' };
  for (const bad of ['nav >> a', 'text=Home', 'css=a >> b', '//input', 'xpath=//a', '"Home"', '', '  ']) {
    assert.throws(
      () => buildConfig({ ...base, screenshots: { maskSelectors: ['.ok', bad] } }),
      (e: unknown) => e instanceof ConfigError && e.message.includes(`screenshots.maskSelectors must be an array of plain CSS selectors: ${JSON.stringify(bad)} is not one`),
      `maskSelectors ${JSON.stringify(bad)}`,
    );
    assert.throws(
      () => buildConfig({ ...base, signature: { ignoreSelectors: [bad] } }),
      (e: unknown) => e instanceof ConfigError && e.message.includes(`signature.ignoreSelectors must be an array of plain CSS selectors: ${JSON.stringify(bad)} is not one`),
      `ignoreSelectors ${JSON.stringify(bad)}`,
    );
  }
  assert.throws(() => buildConfig({ ...base, signature: { ignoreSelectors: 'nav' } } as unknown as Parameters<typeof buildConfig>[0]), /signature\.ignoreSelectors must be an array of plain CSS selectors/);
  assert.throws(() => buildConfig({ ...base, signature: { ignoreSelectors: [7] } } as unknown as Parameters<typeof buildConfig>[0]), /signature\.ignoreSelectors[^\n]*7 is not one \(it is not a string\)/);
  const ok = buildConfig({ ...base, signature: { ignoreSelectors: ['.ticker', 'nav > a', '[data-feed="live"]'] }, screenshots: { maskSelectors: ['#token', 'input[name="otp"]'] } });
  assert.deepEqual([ok.signature.ignoreSelectors.length, ok.screenshots.maskSelectors.length], [3, 2]);
});

// ---------- robots-txt-respect: safety.respectRobots / robotsOptOutReason ----------

test('robots.txt is respected by default, and an opt-out needs a reason', () => {
  const base = { target: 'fixture', startUrl: 'https://x.test/' };
  const d = buildConfig(base);
  assert.equal(d.safety.respectRobots, true);
  assert.equal(d.safety.robotsOptOutReason, null);
  for (const reason of [undefined, null, '', '   ']) {
    assert.throws(
      () => buildConfig({ ...base, safety: { respectRobots: false, ...(reason === undefined ? {} : { robotsOptOutReason: reason }) } }),
      (e: unknown) => e instanceof ConfigError && /safety\.robotsOptOutReason is required when safety\.respectRobots is false/.test(e.message),
      `reason ${JSON.stringify(reason)}`,
    );
  }
  const opt = buildConfig({ ...base, safety: { respectRobots: false, robotsOptOutReason: 'our own staging target' } });
  assert.deepEqual([opt.safety.respectRobots, opt.safety.robotsOptOutReason], [false, 'our own staging target']);
  // A reason alone changes nothing: robots.txt is still respected.
  assert.equal(buildConfig({ ...base, safety: { robotsOptOutReason: 'unused' } }).safety.respectRobots, true);
  assert.throws(() => buildConfig({ ...base, safety: { respectRobots: 'no' as unknown as boolean } }), /safety\.respectRobots must be true or false/);
  assert.throws(() => buildConfig({ ...base, safety: { robotsOptOutReason: 7 as unknown as string } }), /safety\.robotsOptOutReason must be a string or null/);
});

test('shipped flayr config still validates and respects robots.txt (the default)', () => {
  const c = loadConfig(new URL('../configs/flayr-signed-out.json', import.meta.url).pathname);
  assert.equal(c.safety.respectRobots, true);
  assert.equal(c.safety.robotsOptOutReason, null);
});
