import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AuthRefused, preflight, SIGN_IN_DEFAULTS, type SignInConfig } from '../src/auth.ts';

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
