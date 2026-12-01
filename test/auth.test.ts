import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AuthRefused, frontendApiFromKey, preflight, SIGN_IN_DEFAULTS, testingToken, type SignInConfig } from '../src/auth.ts';

const s: SignInConfig = { ...SIGN_IN_DEFAULTS, email: 'ariadne-trial+clerk_test@flayr.social', allowedOrigins: ['https://dev.flayr.social'] };

test('auth preflight allows a test address on a dev Clerk instance at an allowed origin', () => {
  assert.doesNotThrow(() => preflight('https://dev.flayr.social/home', s, 'pk_test_abc'));
});

test('auth preflight refuses prod origins, live Clerk keys, real addresses and missing keys', () => {
  assert.throws(() => preflight('https://flayr.social/home', s, 'pk_test_abc'), AuthRefused);
  assert.throws(() => preflight('https://dev.flayr.social/home', s, 'pk_live_abc'), AuthRefused);
  assert.throws(() => preflight('https://dev.flayr.social/home', { ...s, email: 'someone@gmail.com' }, 'pk_test_abc'), AuthRefused);
  assert.throws(() => preflight('https://dev.flayr.social/home', s, null), AuthRefused);
  assert.throws(() => preflight('https://dev.flayr.social/home', { ...s, allowedOrigins: [] }, 'pk_test_abc'), AuthRefused, 'no origin allowed by default');
});

test('frontendApiFromKey decodes the Frontend API host from a publishable key', () => {
  const pk = 'pk_test_' + Buffer.from('clerk.example.test$').toString('base64');
  assert.equal(frontendApiFromKey(pk), 'clerk.example.test');
  assert.equal(frontendApiFromKey('pk_test_' + Buffer.from('no-dollar').toString('base64')), null);
  assert.equal(frontendApiFromKey('sk_test_abc'), null);
});

test('testingToken: env token first, then a dev secret key only, else none', async () => {
  const s: SignInConfig = { ...SIGN_IN_DEFAULTS, email: 'a+clerk_test@x.test' };
  const calls: string[] = [];
  const fakeFetch = (async (url: string, init: RequestInit) => {
    calls.push(`${url} ${(init.headers as Record<string, string>).Authorization}`);
    return new Response(JSON.stringify({ token: 'tok' }), { status: 200 });
  }) as unknown as typeof fetch;
  assert.equal(await testingToken(s, { CLERK_TESTING_TOKEN: 'direct' }, fakeFetch), 'direct');
  assert.equal(await testingToken(s, {}, fakeFetch), null);
  await assert.rejects(testingToken(s, { CLERK_SECRET_KEY: 'sk_live_x' }, fakeFetch), AuthRefused);
  assert.equal(calls.length, 0);
  assert.equal(await testingToken(s, { CLERK_SECRET_KEY: 'sk_test_x' }, fakeFetch), 'tok');
  assert.deepEqual(calls, ['https://api.clerk.com/v1/testing_tokens Bearer sk_test_x']);
});
