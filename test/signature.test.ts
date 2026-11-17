import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isIdLike, isNearDuplicate, normalizeName, normalizeRoute, signatureParts, stateSignature } from '../src/signature.ts';
import { DEFAULTS } from '../src/config.ts';
import { rawControl, rawPage } from './helpers.ts';

const cfg = DEFAULTS.signature;

test('isIdLike spots record ids but not words', () => {
  for (const s of ['123', '550e8400-e29b-41d4-a716-446655440000', 'deadbeefcafe1234', 'k57c2a3b9x8d1e0f2g3h', 'user_2abcDEF12345xyz']) {
    assert.ok(isIdLike(s), s);
  }
  for (const s of ['pricing', 'sign-in', 'blog', 'features', 'how-it-works', '']) assert.ok(!isIdLike(s), s);
});

test('normalizeRoute collapses ids, drops tracking params, sorts query, keeps hash routes', () => {
  assert.equal(normalizeRoute('https://a.test/u/123/posts/?utm_source=x&tab=media&a=x&page=2', cfg), '/u/:id/posts?a=x&page=:id&tab=media');
  assert.equal(normalizeRoute('https://a.test/', cfg), '/');
  assert.equal(normalizeRoute('https://a.test/pricing#faq', cfg), '/pricing');
  assert.equal(normalizeRoute('https://a.test/app#/settings', cfg), '/app#/settings');
  assert.equal(normalizeRoute('https://a.test/p?id=550e8400-e29b-41d4-a716-446655440000', cfg), '/p?id=:id');
});

test('normalizeName removes counters', () => {
  assert.equal(normalizeName('Comments (12)'), 'comments (#)');
  assert.equal(normalizeName('  $9.99 / month '), '$# / month');
});

test('signature ignores hidden/ignored controls, counters and duplicates; distinguishes dialogs and tabs', () => {
  const base = rawPage({ controls: [rawControl({ name: 'Like 3' }), rawControl({ name: 'Like 4' }), rawControl({ role: 'link', name: 'Home' })] });
  const same = rawPage({ controls: [rawControl({ role: 'link', name: 'Home' }), rawControl({ name: 'Like 9' }), rawControl({ name: 'Secret', visibility: 'hidden' }), rawControl({ name: 'Ad', ignored: true })] });
  assert.equal(stateSignature(base, cfg).id, stateSignature(same, cfg).id);
  const withDialog = rawPage({ ...base, dialogs: ['Share'] });
  assert.notEqual(stateSignature(base, cfg).id, stateSignature(withDialog, cfg).id);
  const withTab = rawPage({ ...base, selectedTabs: ['Monthly'] });
  assert.notEqual(stateSignature(base, cfg).id, stateSignature(withTab, cfg).id);
  const otherRoute = rawPage({ ...base, url: 'https://app.test/pricing' });
  assert.notEqual(stateSignature(base, cfg).id, stateSignature(otherRoute, cfg).id);
});

test('signature is stable for the same input (deterministic across runs)', () => {
  const p = rawPage({ controls: [rawControl({ name: 'B' }), rawControl({ name: 'A' })] });
  const q = rawPage({ controls: [rawControl({ name: 'A' }), rawControl({ name: 'B' })] });
  assert.equal(stateSignature(p, cfg).id, stateSignature(q, cfg).id);
  assert.match(stateSignature(p, cfg).id, /^[0-9a-f]{16}$/);
});

test('isNearDuplicate merges churn but keeps supersets (opened menus) apart', () => {
  const names = Array.from({ length: 20 }, (_, i) => `link:item ${String.fromCharCode(97 + i)}`);
  const parts = (controls: string[], extra: Partial<ReturnType<typeof signatureParts>> = {}) => ({ route: '/', dialogs: [], tabs: [], controls, ...extra });
  const a = parts(names);
  const churn = parts([...names.slice(1), 'link:item new']);
  assert.ok(isNearDuplicate(a, churn, 0.85));
  const menu = parts([...names, 'menuitem:settings']);
  assert.ok(!isNearDuplicate(a, menu, 0.85));
  assert.ok(!isNearDuplicate(a, parts(names, { dialogs: ['x'] }), 0.85));
  assert.ok(!isNearDuplicate(a, parts(names, { route: '/x' }), 0.85));
  assert.ok(!isNearDuplicate(a, churn, 1));
  const different = parts(names.slice(0, 10).concat(['button:x', 'button:y', 'button:z', 'button:w']));
  assert.ok(!isNearDuplicate(a, different, 0.85));
});
