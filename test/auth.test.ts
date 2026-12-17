// Test-user sign-in (D16, ported from PR #7): the checks made before anything is typed, the Frontend
// API host a key encodes, the dev-browser handshake predicate, key discovery, the testing token, and
// `signInTestUser` end to end against the fake Clerk app (test/fixtures/clerk-app.ts). Local only.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildConfig, type CrawlConfig } from '../src/config.ts';
import {
  AuthRefused, ClerkKeyError, ClerkKeyUnreachable, discoverClerkDevInstance, frontendApiFromKey, frontendApiOrigin, isClerkEnvironmentTouch, isClerkHandshake, preflight,
  noClerkPathRe, publishableKeysIn, redactSecrets, resolveSignIn, SIGN_IN_DEFAULTS, signInErrors, testingToken, type SignInConfig,
} from '../src/clerk.ts';
import { authStatePath, failureShotPath, redactAuthText, SignInStopped, signInDue, signInTestUser, storageStateAgeSec } from '../src/auth.ts';
import { startClerkApp, type ClerkApp } from './fixtures/clerk-app.ts';

const s: SignInConfig = { ...SIGN_IN_DEFAULTS, email: 'ariadne-trial+clerk_test@flayr.social', allowedOrigins: ['https://dev.flayr.social'] };
const keyFor = (host: string): string => `pk_test_${Buffer.from(`${host}$`).toString('base64')}`;

let app: ClerkApp;
const made: string[] = [];
const savedHome = process.env.ARIADNE_HOME;
before(async () => {
  app = await startClerkApp();
});
after(async () => {
  await app?.close();
  if (savedHome === undefined) delete process.env.ARIADNE_HOME;
  else process.env.ARIADNE_HOME = savedHome;
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

function tempHome(): string {
  const h = mkdtempSync(join(tmpdir(), 'ariadne-auth-'));
  made.push(h);
  process.env.ARIADNE_HOME = h;
  return h;
}

test('preflight allows a test address on a development key at an allowed origin, and refuses everything else', () => {
  assert.doesNotThrow(() => preflight('https://dev.flayr.social/home', s, 'pk_test_abc'));
  assert.throws(() => preflight('https://flayr.social/home', s, 'pk_test_abc'), AuthRefused, 'a production origin');
  assert.throws(() => preflight('https://dev.flayr.social/home', s, 'pk_live_abc'), AuthRefused, 'a production key');
  assert.throws(() => preflight('https://dev.flayr.social/home', { ...s, publishableKeyPattern: '^pk_' }, 'pk_live_abc'), AuthRefused, 'pk_test_ is required whatever the pattern says');
  assert.throws(() => preflight('https://dev.flayr.social/home', { ...s, email: 'someone@gmail.com' }, 'pk_test_abc'), AuthRefused, 'a real address');
  assert.throws(() => preflight('https://dev.flayr.social/home', { ...s, email: 'ariadne+clerk_tests@x.test', emailPattern: '\\+clerk_test@' }, 'pk_test_abc'), AuthRefused, 'not exactly +clerk_test@');
  assert.throws(() => preflight('https://dev.flayr.social/home', s, null), AuthRefused, 'no key');
  assert.throws(() => preflight('https://dev.flayr.social/home', { ...s, allowedOrigins: [] }, 'pk_test_abc'), AuthRefused, 'no origin is allowed by default');
});

test('frontendApiFromKey decodes the Frontend API host: a development instance\'s *.clerk.accounts.dev only; loopback only with the test-only switch', () => {
  assert.equal(frontendApiFromKey(keyFor('regular-ant-26.clerk.accounts.dev')), 'regular-ant-26.clerk.accounts.dev');
  assert.equal(frontendApiFromKey('pk_test_cmVndWxhci1hbnQtMjYuY2xlcmsuYWNjb3VudHMuZGV2JA'), 'regular-ant-26.clerk.accounts.dev', 'the preview\'s key');
  // The fixture sets ARIADNE_TEST_CLERK_LOOPBACK=1 (before()); with it a loopback host:port decodes.
  assert.equal(process.env.ARIADNE_TEST_CLERK_LOOPBACK, '1');
  assert.equal(frontendApiFromKey(keyFor('127.0.0.1:4242')), '127.0.0.1:4242');
  assert.equal(frontendApiFromKey(keyFor('localhost:80')), 'localhost:80');
  // Review finding 6: without the switch, and always for anything else, no other host passes.
  delete process.env.ARIADNE_TEST_CLERK_LOOPBACK;
  try {
    for (const h of ['127.0.0.1:4242', 'localhost:80', '127.0.0.1', '10.0.0.5', '169.254.169.254', 'api.clerk.com', 'evil.example', 'clerk.accounts.dev', 'a.b.clerk.accounts.dev', 'x.clerk.accounts.dev.evil.example', 'clerk.flayr.social']) {
      assert.equal(frontendApiFromKey(keyFor(h)), null, h);
    }
    assert.equal(frontendApiFromKey(keyFor('regular-ant-26.clerk.accounts.dev')), 'regular-ant-26.clerk.accounts.dev');
  } finally {
    process.env.ARIADNE_TEST_CLERK_LOOPBACK = '1';
  }
  assert.equal(frontendApiFromKey(keyFor('10.0.0.5')), null, 'the switch admits loopback with a port only');
  assert.equal(frontendApiFromKey(keyFor('clerk.evil.test:8443')), null, 'a port on a public host');
  assert.equal(frontendApiFromKey(keyFor('clerk.test/path')), null, 'a path');
  assert.equal(frontendApiFromKey(keyFor('user@clerk.test')), null, 'credentials');
  assert.equal(frontendApiFromKey(`pk_test_${Buffer.from('no-dollar').toString('base64')}`), null);
  assert.equal(frontendApiFromKey('sk_test_abc'), null);
  assert.equal(frontendApiOrigin('127.0.0.1:4242'), 'http://127.0.0.1:4242');
  assert.equal(frontendApiOrigin('regular-ant-26.clerk.accounts.dev'), 'https://regular-ant-26.clerk.accounts.dev');
});

test('isClerkHandshake: exactly the handshake path, on exactly the decoded host, back to an allowed origin', () => {
  const host = 'regular-ant-26.clerk.accounts.dev';
  const origins = ['https://social-engine-k8a7s1j03-firefly-events.vercel.app'];
  const back = encodeURIComponent('https://social-engine-k8a7s1j03-firefly-events.vercel.app/');
  assert.equal(isClerkHandshake(`https://${host}/v1/client/handshake?redirect_url=${back}`, host, origins), true);
  assert.equal(isClerkHandshake(`https://${host}/v1/client/handshake?redirect_url=${back}&suffixed_cookies=false&__clerk_hs_reason=dev-browser-missing`, host, origins), true);
  // Another host, another path, a second redirect_url, a redirect_url to elsewhere, http, credentials.
  assert.equal(isClerkHandshake(`https://other-ant-1.clerk.accounts.dev/v1/client/handshake?redirect_url=${back}`, host, origins), false);
  assert.equal(isClerkHandshake(`https://${host}/v1/client/sync?redirect_url=${back}`, host, origins), false);
  assert.equal(isClerkHandshake(`https://${host}/v1/client/handshake/x?redirect_url=${back}`, host, origins), false);
  assert.equal(isClerkHandshake(`https://${host}/v1/client/handshake?redirect_url=${back}&redirect_url=${back}`, host, origins), false);
  assert.equal(isClerkHandshake(`https://${host}/v1/client/handshake?redirect_url=${encodeURIComponent('https://evil.test/')}`, host, origins), false);
  assert.equal(isClerkHandshake(`https://${host}/v1/client/handshake`, host, origins), false);
  assert.equal(isClerkHandshake(`http://${host}/v1/client/handshake?redirect_url=${back}`, host, origins), false);
  assert.equal(isClerkHandshake(`https://u:p@${host}/v1/client/handshake?redirect_url=${back}`, host, origins), false);
  assert.equal(isClerkHandshake('not a url', host, origins), false);
  // Review finding 12 (F14): credentials in redirect_url, and a return to another page than the one that sent the browser.
  const app = 'https://social-engine-k8a7s1j03-firefly-events.vercel.app';
  assert.equal(isClerkHandshake(`https://${host}/v1/client/handshake?redirect_url=${encodeURIComponent(`https://u:p@${app.slice(8)}/`)}`, host, origins), false);
  const toHome = `https://${host}/v1/client/handshake?redirect_url=${encodeURIComponent(`${app}/home?x=1`)}`;
  assert.equal(isClerkHandshake(toHome, host, origins, `${app}/home?x=1`), true);
  assert.equal(isClerkHandshake(toHome, host, origins, `${app}/home`), true, 'the query may differ (Clerk adds its own)');
  assert.equal(isClerkHandshake(toHome, host, origins, `${app}/pricing`), false, 'a detour to another page');
  assert.equal(isClerkHandshake(toHome, host, origins, 'https://other.vercel.app/home'), false);
});

test('isClerkEnvironmentTouch (review finding A): exactly POST <Frontend API>/v1/environment with one _method=PATCH', () => {
  const host = 'regular-ant-26.clerk.accounts.dev';
  const ok = `https://${host}/v1/environment?__clerk_api_version=2025-11-10&_clerk_js_version=5.128.3&_method=PATCH&__clerk_db_jwt=dvb_x`;
  assert.equal(isClerkEnvironmentTouch(ok, 'POST', host, ''), true);
  assert.equal(isClerkEnvironmentTouch(`https://${host}/v1/environment?_method=PATCH`, 'post', host, null), true);
  // What it must not match.
  for (const [url, method, why] of [
    [ok, 'PATCH', 'another method'],
    [ok, 'GET', 'a read'],
    [`https://${host}/v1/environment`, 'POST', 'no method override (a POST)'],
    [`https://${host}/v1/environment?_method=DELETE`, 'POST', 'DELETE'],
    [`https://${host}/v1/environment?_method=PATCH&_method=DELETE`, 'POST', 'two overrides'],
    [`https://${host}/v1/environment?_method=patch`, 'POST', 'not exactly PATCH'],
    [`https://${host}/v1/environment/x?_method=PATCH`, 'POST', 'another path'],
    [`https://${host}/v1/environment/?_method=PATCH`, 'POST', 'a trailing slash'],
    [`https://${host}/v1/client/sessions/sess_1/touch?_method=PATCH`, 'POST', 'session touch'],
    [`https://${host}/v1/me?_method=PATCH&x=/v1/environment`, 'POST', 'the path in the query'],
    [`https://other-ant-1.clerk.accounts.dev/v1/environment?_method=PATCH`, 'POST', 'another instance'],
    [`http://${host}/v1/environment?_method=PATCH`, 'POST', 'http'],
    [`https://${host}:8443/v1/environment?_method=PATCH`, 'POST', 'another port'],
    [`https://u:p@${host}/v1/environment?_method=PATCH`, 'POST', 'credentials'],
    [`https://${host}/v1/environment?_method=PATCH#x`, 'POST', 'a fragment'],
    [`https://api.clerk.com/v1/environment?_method=PATCH`, 'POST', 'the Backend API'],
  ] as const) assert.equal(isClerkEnvironmentTouch(url, method, host, ''), false, why);
});

test('round-2 review N4: the environment touch passes only with an EMPTY body and only clerk-js\'s own query keys', () => {
  const host = 'regular-ant-26.clerk.accounts.dev';
  const base = `https://${host}/v1/environment?__clerk_api_version=2025-11-10&_clerk_js_version=5.128.3&_method=PATCH&__clerk_db_jwt=dvb_x`;
  assert.equal(isClerkEnvironmentTouch(base, 'POST', host, ''), true, 'an empty body');
  assert.equal(isClerkEnvironmentTouch(base, 'POST', host, null), true, 'no body');
  // A body: anything at all, even a form or JSON that looks harmless, is a write clerk-js never sends here.
  for (const body of ['{}', 'organization_settings[enabled]=false', ' ', '\u0000', 'a'.repeat(5000)]) {
    assert.equal(isClerkEnvironmentTouch(base, 'POST', host, body), false, `body ${JSON.stringify(body.slice(0, 20))}`);
  }
  assert.equal(isClerkEnvironmentTouch(base, 'POST', host, undefined), false, 'a body that could not be read');
  // Query keys: clerk-js's four only, each once, with the values clerk-js sends.
  for (const [extra, why] of [
    ['&organization_settings[enabled]=false', 'the reviewer\'s extra key'],
    ['&organization_settings%5Benabled%5D=false', 'the same, escaped'],
    ['&x=1', 'any other key'],
    ['&=1', 'an empty key'],
    ['&__proto__=1', 'a prototype key'],
    ['&_clerk_js_version=5.128.4', 'a key twice'],
    ['&__clerk_db_jwt=dvb_y', 'the token twice'],
  ] as const) assert.equal(isClerkEnvironmentTouch(base + extra, 'POST', host, ''), false, why);
  for (const [url, why] of [
    [`https://${host}/v1/environment?__clerk_api_version=yesterday&_method=PATCH`, 'not an API version'],
    [`https://${host}/v1/environment?_clerk_js_version=5.128.3%26x%3D1&_method=PATCH`, 'not a version'],
    [`https://${host}/v1/environment?__clerk_db_jwt=dvb%20x&_method=PATCH`, 'not a token'],
    [`https://${host}/v1/environment?__clerk_api_version=2025-11-10&_clerk_js_version=5.128.3`, 'no method override'],
  ] as const) assert.equal(isClerkEnvironmentTouch(url, 'POST', host, ''), false, why);
  assert.equal(isClerkEnvironmentTouch(`https://${host}/v1/environment?%5Fmethod=PATCH`, 'POST', host, ''), true, '%5Fmethod is _method once decoded (harmless: PATCH)');
});

test('publishableKeysIn finds bare and RSC-escaped keys once each', () => {
  const pk = keyFor('a.clerk.accounts.dev');
  assert.deepEqual(publishableKeysIn(`<script>self.__next_f.push([1,"{\\"publishableKey\\":\\"${pk}\\"}"])</script> ${pk}`), [pk]);
  assert.deepEqual(publishableKeysIn('pk_test_short'), []);
});

test('discoverClerkDevInstance reads the key with a plain GET (no handshake, no redirect followed); refuses live, ambiguous or missing keys', async () => {
  const origin = app.url.replace(/\/$/, '');
  const before = app.fapiHits.length;
  const inst = await discoverClerkDevInstance(origin, ['/hs/sign-in'], { userAgent: 'test' });
  assert.deepEqual(inst, { publishableKey: app.publishableKey, host: app.fapiHost, keyUrl: `${origin}/hs/sign-in` });
  assert.equal(app.fapiHits.length, before, 'nothing was sent to the Frontend API');
  // A protected page answers 307: it is skipped, not followed; the next path is tried.
  assert.equal((await discoverClerkDevInstance(origin, ['/hs/', '/g/sign-in'], { userAgent: 'test' })).keyUrl, `${origin}/g/sign-in`);
  assert.equal(app.fapiHits.length, before, 'the 307 to the handshake was not followed');
  // A refused path is never requested.
  const n = app.hits.length;
  await assert.rejects(discoverClerkDevInstance(origin, ['/hs/sign-in'], { userAgent: 'test', refuse: () => 'robots.txt: Disallow' }), /not requested: robots\.txt/);
  assert.equal(app.hits.length, n);
  await assert.rejects(discoverClerkDevInstance(origin, ['https://elsewhere.test/sign-in'], { userAgent: 'test' }), /leaves/);
  const fake = (html: string) => (async () => new Response(html, { status: 200 })) as unknown as typeof fetch;
  await assert.rejects(discoverClerkDevInstance('https://x.test', ['/'], { userAgent: 't', fetchImpl: fake(`pk_live_${Buffer.from('clerk.x.test$').toString('base64')}`) }), (e) => e instanceof ClerkKeyError && /production Clerk key/.test(e.message));
  await assert.rejects(discoverClerkDevInstance('https://x.test', ['/'], { userAgent: 't', fetchImpl: fake(`${keyFor('a.clerk.test')} ${keyFor('b.clerk.test')}`) }), /2 different/);
  await assert.rejects(discoverClerkDevInstance('https://x.test', ['/'], { userAgent: 't', fetchImpl: fake('<h1>no key</h1>') }), /no Clerk publishable key/);
  await assert.rejects(discoverClerkDevInstance('https://x.test', ['/'], { userAgent: 't', fetchImpl: fake(keyFor('clerk.test:8443')) }), /does not decode/);
});

test('crawl follow-ups, review B-2: no key page answering at all (network error, timeout, 5xx, 429) is ClerkKeyUnreachable, not a refusal; a page that answered without a key is still ClerkKeyError', async () => {
  const status = (code: number) => (async () => new Response('busy', { status: code })) as unknown as typeof fetch;
  const down = (async () => { throw new TypeError('fetch failed'); }) as unknown as typeof fetch;
  for (const f of [down, status(502), status(503), status(429)]) {
    await assert.rejects(discoverClerkDevInstance('https://x.test', ['/', '/sign-in'], { userAgent: 't', fetchImpl: f }), (e) => e instanceof ClerkKeyUnreachable && !(e instanceof ClerkKeyError) && /no Clerk key page answered on https:\/\/x\.test/.test(e.message));
  }
  // One page answered (404) and one did not: the app is up, the key is missing: a refusal as before.
  let n = 0;
  const mixed = (async () => (n++ === 0 ? new Response('', { status: 404 }) : Promise.reject(new TypeError('fetch failed')))) as unknown as typeof fetch;
  await assert.rejects(discoverClerkDevInstance('https://x.test', ['/', '/sign-in'], { userAgent: 't', fetchImpl: mixed }), (e) => e instanceof ClerkKeyError);
  // Nothing requested at all (every path refused): ClerkKeyError, as before.
  await assert.rejects(discoverClerkDevInstance('https://x.test', ['/'], { userAgent: 't', fetchImpl: down, refuse: () => 'robots.txt: Disallow' }), (e) => e instanceof ClerkKeyError);
});

test('testingToken: the env token first, then a development secret key only, else none; the key is sent only to Clerk', async () => {
  const calls: string[] = [];
  const fakeFetch = (async (url: string, init: RequestInit) => {
    calls.push(`${url} ${(init.headers as Record<string, string>).Authorization}`);
    return new Response(JSON.stringify({ token: 'tok' }), { status: 200 });
  }) as unknown as typeof fetch;
  const t = { ...SIGN_IN_DEFAULTS, email: 'a+clerk_test@x.test' };
  assert.equal(await testingToken(t, { CLERK_TESTING_TOKEN: 'direct' }, fakeFetch), 'direct');
  assert.equal(await testingToken(t, {}, fakeFetch), null);
  await assert.rejects(testingToken(t, { CLERK_SECRET_KEY: 'sk_live_x' }, fakeFetch), AuthRefused);
  assert.equal(calls.length, 0);
  assert.equal(await testingToken(t, { CLERK_SECRET_KEY: 'sk_test_x' }, fakeFetch), 'tok');
  assert.deepEqual(calls, ['https://api.clerk.com/v1/testing_tokens Bearer sk_test_x']);
});

test('testingToken is bounded (review finding 4): a Backend API that never answers fails within role.signIn.timeoutMs, and the caller\'s signal ends it at once', { timeout: 30_000 }, async () => {
  const hang = (async (_url: string, init: RequestInit) => new Promise((_, reject) => {
    init.signal?.addEventListener('abort', () => reject(init.signal!.reason));
  })) as unknown as typeof fetch;
  const t = { ...SIGN_IN_DEFAULTS, email: 'a+clerk_test@x.test', timeoutMs: 300 };
  const t0 = Date.now();
  await assert.rejects(testingToken(t, { CLERK_SECRET_KEY: 'sk_test_x' }, hang), /abort|timeout/i);
  assert.ok(Date.now() - t0 < 2000, `${Date.now() - t0} ms`);
  const stop = new AbortController();
  const p = testingToken({ ...t, timeoutMs: 60_000 }, { CLERK_SECRET_KEY: 'sk_test_x' }, hang, stop.signal);
  setTimeout(() => stop.abort(new Error('stopped')), 100);
  const t1 = Date.now();
  await assert.rejects(p, /stopped/);
  assert.ok(Date.now() - t1 < 2000);
});

test('role.signIn is validated: unknown keys, bad regexes, bad origins, and the guards it needs', () => {
  assert.deepEqual(signInErrors({ email: 'a+clerk_test@x.test' }), []);
  assert.ok(signInErrors({ email: 'a+clerk_test@x.test', password: 'x' }).some((e) => /password is not a setting/.test(e)));
  assert.ok(signInErrors({}).some((e) => /email is required/.test(e)));
  assert.ok(signInErrors({ email: 'a', donePath: '(' }).some((e) => /donePath is not a valid regex/.test(e)));
  assert.ok(signInErrors({ email: 'a', allowedOrigins: ['https://x.test/path'] }).some((e) => /not an origin/.test(e)));
  assert.ok(signInErrors({ email: 'a', maxAgeSec: 0 }).some((e) => /maxAgeSec must be a positive integer/.test(e)));
  // Hang-fix rebase: a bound past 2^31-1 ms would fire at once as a timer; an hour is the most.
  for (const k of ['timeoutMs', 'totalTimeoutMs', 'clerkLoadTimeoutMs']) {
    assert.ok(signInErrors({ email: 'a', [k]: 2 ** 31 }).some((e) => new RegExp(`${k} must be at most 3600000`).test(e)), k);
    assert.ok(!signInErrors({ email: 'a', [k]: 3_600_000 }).some((e) => e.includes(k)), k);
  }
  // Review finding 11: every place sign-in goes to or posts to is a path on the app's origin.
  for (const [k, v] of [['signUpPath', 'https://evil.test/sign-up'], ['signInPath', '//evil.test/sign-in'], ['signUpPath', 'sign-up'], ['signInPath', '/\\evil.test']] as const) {
    assert.ok(signInErrors({ email: 'a', [k]: v }).some((e) => new RegExp(`${k} must be a path`).test(e)), `${k} ${v}`);
  }
  assert.ok(signInErrors({ email: 'a', after: [{ goto: 'https://evil.test/' }] }).some((e) => /after\[0\]\.goto must be a path/.test(e)));
  assert.ok(signInErrors({ email: 'a', tier: { value: 'pro', keyEnv: 'K', endpoint: 'https://evil.test/set-tier', header: 'x-key' } }).some((e) => /tier\.endpoint must be a path/.test(e)));
  assert.deepEqual(signInErrors({ email: 'a', tier: { value: 'pro', keyEnv: 'K', endpoint: '/api/dev/set-tier', header: 'x-key' }, after: [{ goto: '/onboarding' }] }), []);
  assert.ok(signInErrors({ email: 'a', noClerkPaths: ['('] }).some((e) => /noClerkPaths/.test(e)));
});

test('round-2 review N7: role.signIn.noClerkPaths entries must be anchored, and are matched against the whole path', () => {
  for (const bad of ['/help', '^/help', '/help$', '^/help\\$', 'help']) {
    assert.ok(signInErrors({ email: 'a', noClerkPaths: [bad] }).some((e) => /must be anchored/.test(e)), bad);
  }
  for (const good of ['^/help$', '^/legal/(terms|privacy)$', '^/a\\\\$']) assert.deepEqual(signInErrors({ email: 'a', noClerkPaths: [good] }), [], good);
  const re = noClerkPathRe('^/help$|^/legal$');
  assert.equal(re.test('/help'), true);
  assert.equal(re.test('/nc/helpdesk-admin'), false, 'the reviewer\'s probe D');
  assert.equal(noClerkPathRe('^/legal').test('/legal/x'), false, 'whole path, whatever the source\'s own anchors');
});

test('signInErrors (continued): testingToken defaults and a role with signIn needs a storageState', () => {
  assert.equal(resolveSignIn({ email: 'a', testingToken: { tokenEnv: 'T' } as SignInConfig['testingToken'] }).testingToken.secretKeyEnv, 'CLERK_SECRET_KEY');
  const role = { name: 'trial', storageState: '/srv/ariadne/x.json', signIn: { email: 'a+clerk_test@x.test' } };
  assert.ok(buildConfig({ target: 't', startUrl: 'http://127.0.0.1:1/', role }));
  assert.throws(() => buildConfig({ target: 't', startUrl: 'http://127.0.0.1:1/', role: { ...role, storageState: null } }), /storageState is required with role\.signIn/);
  assert.throws(() => buildConfig({ target: 't', startUrl: 'http://127.0.0.1:1/', role, safety: { blockMutatingRequests: false } } as Parameters<typeof buildConfig>[0]), /blockMutatingRequests must stay true/);
});

function signInCfg(home: string, over: Partial<SignInConfig> = {}): CrawlConfig {
  const origin = app.url.replace(/\/$/, '');
  return buildConfig({
    target: 'clerk-app',
    startUrl: `${origin}/dashboard`,
    role: { name: 'trial', storageState: join(home, 'auth', 'clerk-app-trial.json'), signIn: { email: 'ariadne-trial+clerk_test@flayr.social', allowedOrigins: [origin], timeoutMs: 15_000, totalTimeoutMs: 90_000, ...over } },
    politeness: { actionDelayMs: 250, settleTimeoutMs: 800, navigationTimeoutMs: 10_000, maxLoadAvg: 0, loadWaitSec: 1 },
    screenshots: false,
    outDir: join(home, 'runs'),
  } as Parameters<typeof buildConfig>[0]);
}

test('signInTestUser signs up a new test user, then signs it in again; the storageState is 0600 under ARIADNE_HOME/auth and only Clerk was written to', async () => {
  const home = tempHome();
  const cfg = signInCfg(home);
  assert.equal(signInDue(cfg), 'no storageState yet');
  const fapiBefore = app.fapiHits.length;
  const hitsBefore = app.hits.length;
  const lines: string[] = [];
  const r = await signInTestUser(cfg, { log: (m) => lines.push(m), env: {} });
  assert.equal(r.created, true, lines.join('\n'));
  assert.equal(r.storageState, authStatePath(cfg));
  assert.equal(r.frontendApi, app.fapiHost);
  assert.ok(app.users.has('ariadne-trial+clerk_test@flayr.social'));
  const st = statSync(r.storageState);
  assert.equal(st.mode & 0o777, 0o600);
  assert.equal(statSync(join(home, 'auth')).mode & 0o777, 0o700);
  const state = JSON.parse(readFileSync(r.storageState, 'utf8')) as { cookies: { name: string; value: string }[] };
  assert.ok(state.cookies.some((c) => c.name === 'fx_session' && c.value === 'user_ariadne-trial'), 'the session cookie is saved');
  assert.equal(signInDue(cfg), null);
  // Writes went to the Frontend API only: the sign-in, sign-up and code calls. The dashboard's own
  // POST /api/mutate never left the browser.
  const fapiWrites = app.fapiHits.slice(fapiBefore).filter((h) => h.method !== 'GET').map((h) => h.path);
  assert.deepEqual(fapiWrites, ['/v1/client/sign_ins', '/v1/client/sign_ups', '/v1/client/sign_ups']);
  assert.deepEqual(app.hits.slice(hitsBefore).filter((h) => h.method !== 'GET'), [], 'no write to the app');
  assert.ok(!lines.some((l) => l.includes('user_ariadne-trial')), 'the session value is never logged');
  // The app's post-sign-in server action was refused (and named in the log); a new load of the
  // sign-in page picked the session up.
  assert.ok(lines.some((l) => /blocked: POST http:\/\/127\.0\.0\.1:\d+\/sign-up \(a write/.test(l)), lines.join('\n'));
  assert.ok(lines.some((l) => /loading \/sign-in again to pick up the session/.test(l)), lines.join('\n'));

  // Again: the user exists now, so it signs in without a sign-up; with a testing token, every
  // Frontend API call carries it.
  const fapi2 = app.fapiHits.length;
  const r2 = await signInTestUser(cfg, { log: () => {}, env: { CLERK_TESTING_TOKEN: 'tok-1' } });
  assert.equal(r2.created, false);
  const calls = app.fapiHits.slice(fapi2).filter((h) => h.method === 'POST');
  assert.deepEqual(calls.map((h) => h.path), ['/v1/client/sign_ins', '/v1/client/sign_ins']);
  assert.ok(calls.every((h) => new URLSearchParams(h.search).get('__clerk_testing_token') === 'tok-1'));
});

test('signInTestUser refuses before any request: a real address, an origin not allowed', async () => {
  const home = tempHome();
  const n = app.hits.length + app.fapiHits.length;
  await assert.rejects(signInTestUser(signInCfg(home, { email: 'someone@flayr.social' }), { log: () => {}, env: {} }), AuthRefused);
  await assert.rejects(signInTestUser(signInCfg(home, { allowedOrigins: ['https://dev.flayr.social'] }), { log: () => {}, env: {} }), AuthRefused);
  assert.equal(app.hits.length + app.fapiHits.length, n, 'nothing was requested');
  assert.equal(existsSync(join(home, 'auth')), false, 'nothing was written');
});

test('signInDue: missing, fresh, too old (role.signIn.maxAgeSec)', () => {
  const home = tempHome();
  const cfg = signInCfg(home, { maxAgeSec: 60 });
  assert.equal(storageStateAgeSec(cfg), null);
  mkdirSync(join(home, 'auth'), { recursive: true, mode: 0o700 });
  writeFileSync(cfg.role.storageState!, '{"cookies":[],"origins":[]}', { mode: 0o600 });
  assert.equal(signInDue(cfg), null);
  const old = (Date.now() - 120_000) / 1000;
  utimesSync(cfg.role.storageState!, old, old);
  assert.match(signInDue(cfg)!, /storageState is 12\d s old \(role\.signIn\.maxAgeSec 60\)/);
  // A path outside ARIADNE_HOME/auth is never written to.
  assert.throws(() => authStatePath({ ...cfg, role: { ...cfg.role, storageState: join(home, 'elsewhere.json') } }));
});

test('redactSecrets (review finding 7): every Clerk session-bearing value, secret key, Bearer value and JWT is cut, in queries, fragments and paths', () => {
  const cases: [string, string][] = [
    ['https://a.test/?__clerk_handshake_nonce=n1&keep=1', 'https://a.test/?__clerk_handshake_nonce=…&keep=1'],
    ['https://a.test/?__dev_session=d1', 'https://a.test/?__dev_session=…'],
    ['https://a.test/home#__clerk_db_jwt[dvb_2abc]', 'https://a.test/home#__clerk_db_jwt[…]'],
    ['https://x.clerk.accounts.dev/v1/client/sessions/sess_2Zabc/tokens', 'https://x.clerk.accounts.dev/v1/client/sessions/sess_…/tokens'],
    ['key sk_test_abcDEF123 and sk_live_q', 'key sk_test_… and sk_live_…'],
    ['Authorization: Bearer abc.def', 'Authorization: Bearer …'],
    ['cookie __session=eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ1In0.sig; __client_uat=1', 'cookie __session=…; __client_uat=…'],
    ['token eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ1In0.c2ln', 'token eyJ…'],
    ['dev browser dvb_2xyz', 'dev browser dvb_…'],
    ['https://a.test/x?__clerk_db_jwt=dvb_1&_clerk_session_id=sess_2&__clerk_testing_token=t-3&__clerk_handshake=h&keep=1',
      'https://a.test/x?__clerk_db_jwt=…&_clerk_session_id=…&__clerk_testing_token=…&__clerk_handshake=…&keep=1'],
    // Round-2 review N11: a value nested, percent-encoded, in another URL's query.
    ['https://x.clerk.accounts.dev/v1/client/handshake?redirect_url=https%3A%2F%2Fa.test%2Fhome%3F__clerk_handshake%3DVALUE123%26keep%3D1',
      'https://x.clerk.accounts.dev/v1/client/handshake?redirect_url=https%3A%2F%2Fa.test%2Fhome%3F__clerk_handshake%3D…%26keep%3D1'],
    ['r=https%253A%252F%252Fa.test%252F%253F__clerk_db_jwt%253Ddvb_2abc%2526k%253D1', 'r=https%253A%252F%252Fa.test%252F%253F__clerk_db_jwt%253D…%2526k%253D1'],
    ['x%3Dsess_2Zabc%26y', 'x%3Dsess_…%26y'],
    ['x%3Ddvb_2Zabc', 'x%3Ddvb_…'],
    ['k%3Dsk_test_abc', 'k%3Dsk_test_…'],
  ];
  for (const [i, o] of cases) assert.equal(redactSecrets(i), o, i);
  assert.equal(redactSecrets('https://social-engine-k8a7s1j03-firefly-events.vercel.app/home?tab=posts'), 'https://social-engine-k8a7s1j03-firefly-events.vercel.app/home?tab=posts', 'nothing else changes');
});

test('redactAuthText: the first line of a Playwright error, Clerk session values cut', () => {
  const msg = 'route.fetch: Request context disposed.\nCall log:\n  - → GET https://x.clerk.accounts.dev/v1/me?__clerk_testing_token=abc&x=1\n    - cookie: __cf_bm=zzz';
  assert.equal(redactAuthText(msg), 'route.fetch: Request context disposed.');
  assert.equal(redactAuthText('page.waitForURL: Timeout 60000ms exceeded.\n=========================== logs ===========================\nwaiting'), 'page.waitForURL: Timeout 60000ms exceeded.');
  assert.equal(
    redactAuthText('https://a.test/x?__clerk_db_jwt=dvb_1&_clerk_session_id=sess_2&__clerk_testing_token=t-3&__clerk_handshake=h&keep=1'),
    'https://a.test/x?__clerk_db_jwt=…&_clerk_session_id=…&__clerk_testing_token=…&__clerk_handshake=…&keep=1',
  );
});

// ---------- review findings 2, 4 and 15: the token route, the deadline, the stop ----------

/** Live processes descending from this one (the browsers a sign-in launched), by parent pid. */
function descendants(): number[] {
  const parent = new Map<number, number>();
  for (const n of readdirSync('/proc').filter((x) => /^\d+$/.test(x))) {
    try {
      const raw = readFileSync(`/proc/${n}/stat`, 'utf8');
      const rest = raw.slice(raw.lastIndexOf(')') + 2).split(' ');
      if (rest[0] !== 'Z') parent.set(Number(n), Number(rest[1]));
    } catch {
      /* gone */
    }
  }
  const out: number[] = [];
  const walk = (p: number): void => {
    for (const [c, pp] of parent) if (pp === p) {
      out.push(c);
      walk(c);
    }
  };
  walk(process.pid);
  return out;
}

/** The descendants that were not there before (`base`): the test process keeps helpers of its own (tsx's esbuild). */
async function noBrowserLeft(base: number[], ms = 5000): Promise<number[]> {
  const t0 = Date.now();
  for (;;) {
    const left = descendants().filter((p) => !base.includes(p));
    if (left.length === 0 || Date.now() - t0 > ms) return left;
    await new Promise((r) => setTimeout(r, 100));
  }
}

test('review, finding 2: with a testing token, a Frontend API write answered by a redirect to another host is not followed in Node; the other host receives nothing', { timeout: 120_000 }, async () => {
  const home = tempHome();
  const base = descendants();
  const cfg = signInCfg(home, { totalTimeoutMs: 40_000, timeoutMs: 5_000 });
  app.users.add('ariadne-trial+clerk_test@flayr.social');
  app.fapiRedirectSignIn = true;
  const before = app.elsewhereHits.length;
  const fapiBefore = app.fapiHits.length;
  const lines: string[] = [];
  try {
    await assert.rejects(signInTestUser(cfg, { log: (m) => lines.push(m), env: { CLERK_TESTING_TOKEN: 'tok-redirect' } }));
  } finally {
    app.fapiRedirectSignIn = false;
  }
  assert.ok(app.fapiHits.slice(fapiBefore).some((h) => h.method === 'POST' && h.path === '/v1/client/sign_ins'), `the write reached the Frontend API\n${lines.join('\n')}`);
  assert.deepEqual(app.elsewhereHits.slice(before), [], `the other host got nothing\n${lines.join('\n')}`);
  assert.equal(existsSync(authStatePath(cfg)), false, 'no session written');
  assert.deepEqual(await noBrowserLeft(base), []);
});

test('review, findings 4 and 15: a sign-in that runs out of role.signIn.totalTimeoutMs ends within it (and the bounded cleanup), writes no storageState, leaves a 0600 screenshot and no browser; a later success removes the screenshot', { timeout: 120_000 }, async () => {
  const home = tempHome();
  const base = descendants();
  const cfg = signInCfg(home, { signInPath: '/slow-sign-in', totalTimeoutMs: 4_000, timeoutMs: 60_000 });
  const t0 = Date.now();
  await assert.rejects(signInTestUser(cfg, { log: () => {}, env: {} }), (e: Error) => /totalTimeoutMs \(4000 ms\)/.test(e.message) && /screenshot /.test(e.message));
  const took = Date.now() - t0;
  assert.ok(took < 4_000 + 15_000, `ended ${took} ms after it started`);
  assert.equal(existsSync(authStatePath(cfg)), false, 'no session written');
  const shot = failureShotPath(cfg);
  assert.equal(statSync(shot).mode & 0o777, 0o600);
  assert.deepEqual(await noBrowserLeft(base), [], 'the sign-in browser is gone');
  // The next sign-in that works leaves no stale screenshot behind.
  const ok = signInCfg(home);
  assert.equal(failureShotPath(ok), shot);
  await signInTestUser(ok, { log: () => {}, env: {} });
  assert.equal(existsSync(shot), false, 'the stale screenshot is gone');
  assert.equal(existsSync(authStatePath(ok)), true);
});

test('a sign-in its caller stops (SignInOptions.signal) ends at once with SignInStopped: nothing written, no browser left', { timeout: 120_000 }, async () => {
  const home = tempHome();
  const base = descendants();
  const cfg = signInCfg(home, { signInPath: '/slow-sign-in', totalTimeoutMs: 60_000 });
  const stop = new AbortController();
  const hits = app.hits.length;
  const p = signInTestUser(cfg, { log: () => {}, env: {}, signal: stop.signal, handleSignals: false });
  // Stop once the browser has asked for the sign-in page.
  // (the key read is the first GET of /slow-sign-in, the browser's load the second)
  for (let i = 0; i < 400 && app.hits.slice(hits).filter((h) => h.path === '/slow-sign-in').length < 2; i++) await new Promise((r) => setTimeout(r, 50));
  const t0 = Date.now();
  stop.abort();
  await assert.rejects(p, SignInStopped);
  assert.ok(Date.now() - t0 < 10_000, `${Date.now() - t0} ms`);
  assert.equal(existsSync(authStatePath(cfg)), false);
  assert.equal(existsSync(failureShotPath(cfg)), false, 'a stop is not a failure: no screenshot');
  assert.deepEqual(await noBrowserLeft(base), []);
});

test('review round 1, finding 2: discoverClerkDevInstance treats transient refuse as ClerkKeyUnreachable and deterministic refuse as ClerkKeyError, sending zero fetches', async () => {
  let fetches = 0;
  const fetchImpl = (async () => {
    fetches++;
    throw new Error('must not fetch when refused');
  }) as unknown as typeof fetch;

  await assert.rejects(
    discoverClerkDevInstance('http://127.0.0.1:9', ['/sign-in'], {
      userAgent: 'test',
      fetchImpl,
      refuse: () => ({ reason: 'robots.txt: robots.txt answered 503', transient: true }),
    }),
    ClerkKeyUnreachable,
  );
  assert.equal(fetches, 0);

  await assert.rejects(
    discoverClerkDevInstance('http://127.0.0.1:9', ['/sign-in'], {
      userAgent: 'test',
      fetchImpl,
      refuse: () => ({ reason: 'robots.txt: Disallow: /sign-in', transient: false }),
    }),
    ClerkKeyError,
  );
  assert.equal(fetches, 0);
});
