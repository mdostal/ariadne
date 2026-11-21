import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildConfig, ConfigError, DEFAULTS, loadConfig, merge } from '../src/config.ts';

test('merge deep-merges objects and replaces arrays', () => {
  assert.deepEqual(merge({ a: { b: 1, c: 2 }, l: [1, 2] }, { a: { c: 3 }, l: [9] }), { a: { b: 1, c: 3 }, l: [9] });
});

test('buildConfig applies defaults and both standard viewports', () => {
  const c = buildConfig({ target: 't', startUrl: 'https://x.test/', budget: { maxStates: 5 } });
  assert.equal(c.budget.maxStates, 5);
  assert.equal(c.budget.maxDepth, DEFAULTS.budget.maxDepth);
  assert.deepEqual([c.viewports.desktop.width, c.viewports.desktop.height], [1280, 800]);
  assert.deepEqual([c.viewports.phone.width, c.viewports.phone.height], [390, 844]);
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
  assert.deepEqual(Object.keys(ok.viewports).sort(), ['desktop', 'phone', 'wide']);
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
