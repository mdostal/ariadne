// Test-user sign-in (D16, ported from PR #7): the checks made before anything is typed, the Frontend
// API host a key encodes, the dev-browser handshake predicate, key discovery, the testing token, and
// `signInTestUser` end to end against the fake Clerk app (test/fixtures/clerk-app.ts). Local only.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildConfig, type CrawlConfig } from '../src/config.ts';
import {
  AuthRefused, ClerkKeyError, discoverClerkDevInstance, frontendApiFromKey, frontendApiOrigin, isClerkHandshake, preflight,
  publishableKeysIn, resolveSignIn, SIGN_IN_DEFAULTS, signInErrors, testingToken, type SignInConfig,
} from '../src/clerk.ts';
import { authStatePath, redactAuthText, signInDue, signInTestUser, storageStateAgeSec } from '../src/auth.ts';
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

test('frontendApiFromKey decodes the Frontend API host; a port only on loopback', () => {
  assert.equal(frontendApiFromKey(keyFor('regular-ant-26.clerk.accounts.dev')), 'regular-ant-26.clerk.accounts.dev');
  assert.equal(frontendApiFromKey('pk_test_cmVndWxhci1hbnQtMjYuY2xlcmsuYWNjb3VudHMuZGV2JA'), 'regular-ant-26.clerk.accounts.dev', 'the preview\'s key');
  assert.equal(frontendApiFromKey(keyFor('127.0.0.1:4242')), '127.0.0.1:4242');
  assert.equal(frontendApiFromKey(keyFor('localhost:80')), 'localhost:80');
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

test('role.signIn is validated: unknown keys, bad regexes, bad origins, and the guards it needs', () => {
  assert.deepEqual(signInErrors({ email: 'a+clerk_test@x.test' }), []);
  assert.ok(signInErrors({ email: 'a+clerk_test@x.test', password: 'x' }).some((e) => /password is not a setting/.test(e)));
  assert.ok(signInErrors({}).some((e) => /email is required/.test(e)));
  assert.ok(signInErrors({ email: 'a', donePath: '(' }).some((e) => /donePath is not a valid regex/.test(e)));
  assert.ok(signInErrors({ email: 'a', allowedOrigins: ['https://x.test/path'] }).some((e) => /not an origin/.test(e)));
  assert.ok(signInErrors({ email: 'a', maxAgeSec: 0 }).some((e) => /maxAgeSec must be a positive integer/.test(e)));
  assert.equal(resolveSignIn({ email: 'a', testingToken: { tokenEnv: 'T' } as SignInConfig['testingToken'] }).testingToken.secretKeyEnv, 'CLERK_SECRET_KEY');
  const role = { name: 'trial', storageState: '/pantheon/x.json', signIn: { email: 'a+clerk_test@x.test' } };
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

test('redactAuthText: the first line of a Playwright error, Clerk session values cut', () => {
  const msg = 'route.fetch: Request context disposed.\nCall log:\n  - → GET https://x.clerk.accounts.dev/v1/me?__clerk_testing_token=abc&x=1\n    - cookie: __cf_bm=zzz';
  assert.equal(redactAuthText(msg), 'route.fetch: Request context disposed.');
  assert.equal(redactAuthText('page.waitForURL: Timeout 60000ms exceeded.\n=========================== logs ===========================\nwaiting'), 'page.waitForURL: Timeout 60000ms exceeded.');
  assert.equal(
    redactAuthText('https://a.test/x?__clerk_db_jwt=dvb_1&_clerk_session_id=sess_2&__clerk_testing_token=t-3&__clerk_handshake=h&keep=1'),
    'https://a.test/x?__clerk_db_jwt=…&_clerk_session_id=…&__clerk_testing_token=…&__clerk_handshake=…&keep=1',
  );
});
