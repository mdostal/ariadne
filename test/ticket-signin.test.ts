// Clerk sign-in-token storageState (PANT-1574): profile parsing, the checks before minting,
// secret handling, and the browser flow against a fake clerk-js.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildConfig, loadConfig } from '../src/config.ts';
import {
  ClerkBackend, FLAYR_POLICY, TicketSignInRefused, accountForRole, flayrStatePath, isFresh,
  parseProfile, publishableKeyIn, readSecretKey, ticketSignIn, verifyAccount, type TestAccount, type TicketPolicy,
} from '../src/ticket-signin.ts';
import { FIXTURE_PK, startFixture, type Fixture } from './fixtures/server.ts';

const ATT = 'org_3D2Imw6SrkJIelwMjrFNMhwsuJO';
const QA = 'org_3KpU3Ccz5cKbLBxuygvHVMOS9Fz';
const PROFILE = JSON.stringify({
  forbidden_org_ids: [ATT],
  accounts: {
    primary: { email: 'beta-test-1@ff.events', user_id: 'user_1', use_org_id: QA },
    second_org: { email: 'beta-test-2@ff.events', clerkUserId: 'user_2', useOrgId: 'org_dana' },
    no_org: { email: 'store-review@ff.events', userId: 'user_3', use_org_id: null, avoid_org_ids: ['org_x'] },
  },
});

test('parseProfile: nested or top-level accounts, field aliases, explicit org', () => {
  assert.deepEqual(parseProfile(PROFILE, 'primary'), { key: 'primary', email: 'beta-test-1@ff.events', userId: 'user_1', useOrgId: QA, forbiddenOrgIds: [ATT] });
  assert.equal(parseProfile(PROFILE, 'second_org').userId, 'user_2');
  assert.deepEqual(parseProfile(PROFILE, 'no_org').forbiddenOrgIds, [ATT, 'org_x']);
  assert.equal(parseProfile(PROFILE, 'no_org').useOrgId, null);
  assert.equal(parseProfile(JSON.stringify({ primary: { email: 'a@ff.events', user_id: 'u', org_id: 'o' } }), 'primary').useOrgId, 'o');
  assert.throws(() => parseProfile(PROFILE, 'nope'), /no account "nope".*primary, second_org, no_org/);
  assert.throws(() => parseProfile(JSON.stringify({ a: { email: 'a@ff.events', user_id: 'u' } }), 'a'), /must set use_org_id/);
  assert.throws(() => parseProfile(JSON.stringify({ a: { email: 'a@ff.events' } }), 'a'), /email and user_id/);
  assert.throws(() => parseProfile('{"secret": "sk_live_abc"', 'a'), (e: Error) => e instanceof TicketSignInRefused && !e.message.includes('sk_live'));
});

test('isFresh and flayrStatePath', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ariadne-fresh-'));
  const f = join(dir, 's.json');
  assert.equal(isFresh(f, 6), false);
  writeFileSync(f, '{}');
  assert.equal(isFresh(f, 6), true);
  const old = (Date.now() - 7 * 3600_000) / 1000;
  utimesSync(f, old, old);
  assert.equal(isFresh(f, 6), false);
  assert.equal(flayrStatePath('/h/', 'primary'), '/h/auth/flayr-primary.json');
  assert.throws(() => flayrStatePath('/h', '../x'), TicketSignInRefused);
});

test('readSecretKey: env first, then gcloud; errors never carry the value', async () => {
  const src = { env: 'K', gcp: { project: 'p', secret: 's', account: 'sa@x.iam' } };
  assert.equal(await readSecretKey(src, { K: ' sk_live_env ' }, async () => assert.fail('no gcloud')), 'sk_live_env');
  let args: string[] = [];
  assert.equal(await readSecretKey(src, {}, async (_c, a) => { args = a; return 'sk_live_gcp\n'; }), 'sk_live_gcp');
  assert.deepEqual(args, ['secrets', 'versions', 'access', 'latest', '--secret=s', '--project=p', '--account=sa@x.iam']);
  await assert.rejects(readSecretKey(src, {}, async () => { throw Object.assign(new Error('x'), { stderr: 'PERMISSION_DENIED on s' }); }), /PERMISSION_DENIED.*/);
  await assert.rejects(readSecretKey({ env: 'K' }, {}), /set K/);
  await assert.rejects(readSecretKey(src, {}, async () => '\n'), /empty/);
});

function fakeClerkApi(user: { id: string; emails: string[] }, orgs: string[], calls: string[] = []) {
  return (async (url: string | URL, init?: RequestInit) => {
    const u = new URL(String(url));
    calls.push(`${init?.method ?? 'GET'} ${u.pathname} ${(init?.headers as Record<string, string>)?.Authorization ?? ''}`);
    const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { 'content-type': 'application/json' } });
    if (u.pathname.endsWith('/organization_memberships')) return json({ data: orgs.map((id) => ({ organization: { id } })) });
    if (u.pathname.startsWith('/v1/users/')) {
      return u.pathname === `/v1/users/${user.id}` ? json({ id: user.id, email_addresses: user.emails.map((e) => ({ email_address: e })) }) : new Response('{"errors":[{"code":"resource_not_found"}]}', { status: 404 });
    }
    if (u.pathname === '/v1/sign_in_tokens' && init?.method === 'POST') {
      return JSON.parse(String(init.body)).user_id === user.id ? json({ token: 'good-ticket' }) : new Response('{}', { status: 422 });
    }
    return new Response('not found', { status: 404 });
  }) as typeof fetch;
}

const acc: TestAccount = { key: 'primary', email: 'beta-test-1@ff.events', userId: 'user_1', useOrgId: QA, forbiddenOrgIds: [ATT] };

test('verifyAccount: refuses everything that is not a known test account in its own org', async () => {
  const ok = new ClerkBackend('sk_live_x', fakeClerkApi({ id: 'user_1', emails: ['Beta-Test-1@ff.events'] }, [QA, ATT]));
  const url = 'https://flayr.social/home';
  await verifyAccount(acc, url, FLAYR_POLICY, 'sk_live_x', ok);
  await assert.rejects(verifyAccount(acc, 'https://dev.flayr.social/home', FLAYR_POLICY, 'sk_live_x', ok), /not an allowed origin/);
  await assert.rejects(verifyAccount({ ...acc, email: 'founder@gmail.com' }, url, FLAYR_POLICY, 'sk_live_x', ok), /not a test address/);
  await assert.rejects(verifyAccount({ ...acc, email: 'x@ff.events.evil.com' }, url, FLAYR_POLICY, 'sk_live_x', ok), /not a test address/);
  await assert.rejects(verifyAccount(acc, url, FLAYR_POLICY, 'sk_test_x', ok), /not for this instance kind/);
  await assert.rejects(verifyAccount({ ...acc, useOrgId: ATT }, url, FLAYR_POLICY, 'sk_live_x', ok), /is forbidden/);
  const otherEmail = new ClerkBackend('sk_live_x', fakeClerkApi({ id: 'user_1', emails: ['real.person@ff.events'] }, [QA]));
  await assert.rejects(verifyAccount(acc, url, FLAYR_POLICY, 'sk_live_x', otherEmail), /does not have the address/);
  const noMember = new ClerkBackend('sk_live_x', fakeClerkApi({ id: 'user_1', emails: [acc.email] }, [ATT]));
  await assert.rejects(verifyAccount(acc, url, FLAYR_POLICY, 'sk_live_x', noMember), /not a member of/);
  await verifyAccount({ ...acc, useOrgId: null }, url, FLAYR_POLICY, 'sk_live_x', noMember);
});

test('ClerkBackend: key only in the Authorization header, never in errors', async () => {
  const calls: string[] = [];
  const c = new ClerkBackend('sk_live_SECRET', fakeClerkApi({ id: 'user_1', emails: [] }, [], calls));
  assert.equal(await c.signInToken('user_1', 60), 'good-ticket');
  assert.match(calls[0], /^POST \/v1\/sign_in_tokens Bearer sk_live_SECRET$/);
  await assert.rejects(c.user('user_nope'), (e: Error) => /HTTP 404/.test(e.message) && !e.message.includes('SECRET'));
});

test('accountForRole: adds the config forbidden orgs and checks the pinned org', () => {
  const cfg = loadConfig('configs/flayr-test-user.json');
  assert.deepEqual(accountForRole({ ...acc, forbiddenOrgIds: [] }, cfg).forbiddenOrgIds, [ATT]);
  assert.throws(() => accountForRole({ ...acc, useOrgId: 'org_other' }, cfg), /expects org_3KpU/);
  assert.throws(() => accountForRole({ ...acc, useOrgId: null }, loadConfig('configs/flayr-test-user.json')), TicketSignInRefused);
  assert.equal(accountForRole({ ...acc, useOrgId: null }, loadConfig('configs/flayr-new-user.json')).useOrgId, null);
  assert.equal(accountForRole({ ...acc, useOrgId: 'org_dana' }, loadConfig('configs/flayr-second-org.json')).useOrgId, 'org_dana');
});

test('flayr configs: mutations blocked, only token refresh allowed, risky routes excluded', () => {
  for (const f of ['flayr-test-user', 'flayr-second-org', 'flayr-new-user']) {
    const c = loadConfig(`configs/${f}.json`);
    assert.equal(c.safety.blockMutatingRequests, true, f);
    assert.ok(c.safety.webSocketBlock.length > 0, f);
    const allow = c.safety.mutatingAllowPatterns.map((p) => new RegExp(p, 'i'));
    const allowed = (u: string) => allow.some((r) => r.test(u));
    assert.ok(allowed('https://clerk.flayr.social/v1/client/sessions/sess_1/tokens?_clerk_js_version=5'), f);
    assert.ok(!allowed('https://clerk.flayr.social/v1/client/sessions/sess_1/touch'), `${f}: setActive (org switch) must be blocked`);
    assert.ok(!allowed('https://flayr.social/api/anything'), f);
    const ex = c.excludeRoutes.map((p) => new RegExp(p));
    for (const p of ['/sign-out', '/billing', '/settings/billing', '/connect/instagram', '/oauth/callback', '/settings/organization/create', `/orgs/${ATT}/settings`]) {
      assert.ok(ex.some((r) => r.test(p)), `${f}: ${p} excluded`);
    }
    for (const p of ['/home', '/chat', '/studio', '/publish', '/schedule', '/automate', '/ads', '/library', '/insights', '/brand', '/settings/organization']) {
      assert.ok(!ex.some((r) => r.test(p)), `${f}: ${p} not excluded`);
    }
    assert.ok(c.role.orgGuard?.forbiddenOrgIds.includes(ATT), f);
    assert.deepEqual(Object.keys(c.viewports).filter((v) => v !== 'phone'), ['desktop', 'tablet', 'mobile']);
    assert.ok(c.safety.actionPatterns.some((p) => new RegExp(p, 'i').test('All That Technology')), f);
  }
});

test('publishableKeyIn', () => {
  assert.equal(publishableKeyIn('<script>{"publishableKey":"pk_live_Y2xlcmsuZmxheXIuc29jaWFsJA"}</script>'), 'pk_live_Y2xlcmsuZmxheXIuc29jaWFsJA');
  assert.equal(publishableKeyIn('<p>none</p>'), null);
});

let fx: Fixture;
before(async () => { fx = await startFixture(); });
after(async () => { await fx.close(); });

function browserCase(over: Partial<TestAccount> = {}) {
  const origin = new URL(fx.url).origin;
  const cfg = buildConfig({
    target: 'fixture',
    startUrl: `${origin}/t/home`,
    politeness: { actionDelayMs: 250, settleTimeoutMs: 800, navigationTimeoutMs: 10000, maxLoadAvg: 0, loadWaitSec: 1 },
  });
  const policy: TicketPolicy = { allowedOrigins: [origin], emailPattern: '@ff\\.events$', secretKeyPattern: '^sk_test_', publishableKeyPattern: '^pk_test_', ticketTtlSec: 60 };
  const account = { ...acc, userId: 'user_t', ...over };
  const api = fakeClerkApi({ id: account.userId, emails: [account.email] }, [QA, 'org_b']);
  // Page fetches go to the fixture; Backend API calls to the fake.
  const fetchImpl = (async (u: string | URL, init?: RequestInit) => (String(u).startsWith('https://api.clerk.com') ? api(u, init) : fetch(u, init))) as typeof fetch;
  const out = join(mkdtempSync(join(tmpdir(), 'ariadne-ticket-')), 'auth', 'state.json');
  return { account, config: cfg, out, policy, signInPath: '/t/sign-in', secretKey: 'sk_test_x', fetchImpl, log: () => {} };
}

test('ticketSignIn: signs in with the org active, writes storageState 0600, no write reaches the app', async () => {
  assert.match(FIXTURE_PK, /^pk_test_/);
  fx.hits.length = 0;
  const o = browserCase();
  const r = await ticketSignIn(o);
  assert.equal(r.org, QA);
  assert.match(r.finalUrl, /\/t\/home$/);
  assert.equal(statSync(o.out).mode & 0o777, 0o600);
  assert.equal(statSync(join(o.out, '..')).mode & 0o777, 0o700);
  const state = JSON.parse(readFileSync(o.out, 'utf8'));
  const ls = state.origins.flatMap((x: { localStorage: { name: string; value: string }[] }) => x.localStorage);
  assert.deepEqual(JSON.parse(ls.find((x: { name: string }) => x.name === 'fake-clerk').value), { user: 'user_t', org: QA });
  assert.ok(fx.hits.every((h) => h.method === 'GET'), `only GETs: ${JSON.stringify(fx.hits.filter((h) => h.method !== 'GET'))}`);
});

test('ticketSignIn: personal (no org) account', async () => {
  const o = browserCase({ useOrgId: null });
  assert.equal((await ticketSignIn(o)).org, null);
});

test('ticketSignIn: refuses before minting when the account does not check out', async () => {
  const o = browserCase({ email: 'someone@gmail.com' });
  await assert.rejects(ticketSignIn(o), /not a test address/);
  const o2 = { ...browserCase(), policy: { ...browserCase().policy, publishableKeyPattern: '^pk_live_' } };
  await assert.rejects(ticketSignIn(o2), /does not match this instance kind/);
  assert.throws(() => statSync(o2.out));
});
