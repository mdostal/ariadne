// Round-2 review N5: the session's closing lines count what left the browser and what was refused by
// method, host and path pattern (src/crawl/egress-log.ts). No line may carry an id, a token or a query.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PATH_MAX_SEGMENTS, pathPattern, requestKey, Tally, TALLY_KEYS_MAX, wordSegment } from '../src/crawl/egress-log.ts';

const CLERK = 'https://regular-ant-26.clerk.accounts.dev';
const APP = 'https://social-engine-k8a7s1j03-firefly-events.vercel.app';

test('pathPattern: words kept, ids and tokens as :id, never a query, fragment or user info', () => {
  const cases: [string, string][] = [
    [`${CLERK}/v1/client/sessions/sess_2Zabc123XYZ/tokens?__clerk_api_version=2025-11-10&__clerk_db_jwt=dvb_2x`, 'regular-ant-26.clerk.accounts.dev/v1/client/sessions/:id/tokens'],
    [`${CLERK}/v1/client/sessions/sess_2Zabc123XYZ/tokens/convex`, 'regular-ant-26.clerk.accounts.dev/v1/client/sessions/:id/tokens/convex'],
    [`${CLERK}/v1/environment?_method=PATCH&__clerk_db_jwt=dvb_2x`, 'regular-ant-26.clerk.accounts.dev/v1/environment'],
    [`${APP}/_next/static/chunks/app/(dashboard)/home/page-9f8e7d6c5b4a3210.js`, 'social-engine-k8a7s1j03-firefly-events.vercel.app/_next/static/chunks/app/:id/home/…'],
    [`${APP}/_next/static/chunks/page-9f8e7d6c5b4a3210.js`, 'social-engine-k8a7s1j03-firefly-events.vercel.app/_next/static/chunks/:id'],
    [`${APP}/home`, 'social-engine-k8a7s1j03-firefly-events.vercel.app/home'],
    [`${APP}/`, 'social-engine-k8a7s1j03-firefly-events.vercel.app/'],
    [`${APP}/api/users/user_2abcDEF123/profile#frag`, 'social-engine-k8a7s1j03-firefly-events.vercel.app/api/users/:id/profile'],
    [`${APP}/posts/j57a8b9c0d1e2f3g4h5i6j7k8l9m0n1p`, 'social-engine-k8a7s1j03-firefly-events.vercel.app/posts/:id'],
    [`${APP}/x/123e4567-e89b-12d3-a456-426614174000`, 'social-engine-k8a7s1j03-firefly-events.vercel.app/x/:id'],
    [`${APP}/x/sess_abcdefgh`, 'social-engine-k8a7s1j03-firefly-events.vercel.app/x/:id'],
    [`${APP}/x/kJhGfdSaQwErTy`, 'social-engine-k8a7s1j03-firefly-events.vercel.app/x/:id'],
    [`${APP}/x/a%20b`, 'social-engine-k8a7s1j03-firefly-events.vercel.app/x/:id'],
    [`${APP}/x/eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.c2ln`, 'social-engine-k8a7s1j03-firefly-events.vercel.app/x/:id'],
    [`${APP}/settings/billingPortal`, 'social-engine-k8a7s1j03-firefly-events.vercel.app/settings/billingPortal'],
    [`https://u:p@${APP.slice(8)}/a`, 'social-engine-k8a7s1j03-firefly-events.vercel.app/a'],
    [`${APP}/a/b/c/d/e/f/g/h`, `social-engine-k8a7s1j03-firefly-events.vercel.app/a/b/c/d/e/f/…`],
    ['wss://happy-otter-123.convex.cloud/api/1.47.0/sync', 'happy-otter-123.convex.cloud/api/:id/sync'],
  ];
  for (const [url, want] of cases) assert.equal(pathPattern(url), want, url);
  assert.equal(PATH_MAX_SEGMENTS, 6);
  assert.equal(pathPattern('not a url'), null);
  assert.equal(requestKey('post', `${CLERK}/v1/environment?_method=PATCH`), 'POST regular-ant-26.clerk.accounts.dev/v1/environment');
  assert.equal(requestKey('x y', `${APP}/`), '? social-engine-k8a7s1j03-firefly-events.vercel.app/');
  assert.equal(wordSegment('v1'), true);
  assert.equal(wordSegment('tokens'), true);
  assert.equal(wordSegment('v12345'), false);
});

test('no id, token or query can appear in a key, whatever the URL', () => {
  const secrets = ['sess_2Zabc123', 'user_2abcDEF', 'dvb_2x9', 'eyJhbGciOi', 'sk_test_abc', 's3cr3t', 'org_2abc9', 'j57a8b9c0d1e2f3g'];
  const urls = [
    `${APP}/api/${secrets[0]}/x?token=${secrets[3]}.a.b`,
    `${APP}/u/${secrets[1]}?__clerk_db_jwt=${secrets[2]}`,
    `${APP}/k/${secrets[4]}#${secrets[5]}`,
    `${APP}/o/${secrets[6]}/m/${secrets[7]}?q=${secrets[5]}`,
    `${APP}/x%2F${secrets[0]}/y`,
    `${APP}/;jsessionid=${secrets[5]}/z`,
  ];
  for (const u of urls) {
    const k = requestKey('POST', u);
    assert.ok(!/[?#=]/.test(k), `${u} -> ${k}`);
    for (const sec of secrets) assert.ok(!k.includes(sec), `${sec} in ${k}`);
  }
});

test('Tally: most first, capped keys count under (other), lines say how many more', () => {
  const t = new Tally();
  t.add('a', 3);
  t.add('b');
  t.add('c', 2);
  assert.deepEqual(t.entries(), [['a', 3], ['c', 2], ['b', 1]]);
  assert.equal(t.total, 6);
  assert.deepEqual(t.lines(2), ['    a 3', '    c 2', '    … 1 more keys (1)']);
  const big = new Tally();
  for (let i = 0; i < TALLY_KEYS_MAX + 5; i++) big.add(`k${i}`);
  assert.equal(big.entries().length, TALLY_KEYS_MAX + 1);
  assert.deepEqual(big.entries()[0], ['(other)', 5]);
});
