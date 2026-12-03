// The live Clerk state guard of a signed-in crawl (D16, PANT-1574's org guard ported onto the dev
// crawler): checked at the end of every settle, before anything of the page is recorded. On dev it
// stops the session resumably (status interrupted, stopReason "signed out: ..." / "org guard: ..." /
// "blocked: ...") instead of throwing, so the run queue can sign in again (signed out) or fail the job
// (org guard). Signed in through a storageState with the fake Clerk app's session cookie.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildConfig, ConfigError, type CrawlConfig, type OrgGuardConfig } from '../src/config.ts';
import { crawl } from '../src/crawler.ts';
import { orgViolation } from '../src/clerk.ts';
import { memberRefusal } from '../src/crawl/queue.ts';
import { startClerkApp, type ClerkApp } from './fixtures/clerk-app.ts';

let app: ClerkApp;
const made: string[] = [];
before(async () => {
  app = await startClerkApp();
});
after(async () => {
  await app?.close();
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

const EMAIL = 'ariadne-trial+clerk_test@flayr.social';

/** A config for `start` on the Clerk app, signed in as user_t through a storageState (written unless `noState`). */
function cfgFor(start: string, o: { orgGuard?: OrgGuardConfig | null; noState?: boolean; keyPath?: string } = {}): CrawlConfig {
  const dir = mkdtempSync(join(tmpdir(), 'ariadne-org-'));
  made.push(dir);
  const state = join(dir, 'auth', 'trial.json');
  if (!o.noState) {
    mkdirSync(join(dir, 'auth'), { recursive: true, mode: 0o700 });
    writeFileSync(state, JSON.stringify({
      cookies: [{ name: 'fx_session', value: 'user_t', domain: '127.0.0.1', path: '/', expires: -1, httpOnly: false, secure: false, sameSite: 'Lax' }],
      origins: [],
    }), { mode: 0o600 });
  }
  const origin = new URL(app.url).origin;
  return buildConfig({
    target: 'clerk-app',
    startUrl: new URL(start, app.url).href,
    role: { name: 'trial', storageState: state, signIn: { email: EMAIL, allowedOrigins: [origin] }, orgGuard: o.orgGuard ?? undefined },
    budget: { maxStates: 8, maxDepth: 3, timeLimitSec: 300, perRouteCap: 4, maxActionsPerState: 10, maxSelectOptions: 1 },
    politeness: { actionDelayMs: 250, settleTimeoutMs: 800, navigationTimeoutMs: 10_000, maxLoadAvg: 0, loadWaitSec: 1 },
    safety: { clerkDevHandshake: { keyPaths: [o.keyPath ?? '/g/sign-in'] } },
    screenshots: false,
    outDir: join(dir, 'runs'),
  } as Parameters<typeof buildConfig>[0]);
}

const ATT = { forbiddenOrgIds: ['org_att'] };

test('orgViolation: forbidden org, signed out, expected and pinned org; a signed-in role without orgGuard checks the session only', () => {
  const u = 'user_t';
  assert.match(orgViolation({ ...ATT, expectOrgId: 'org_att' }, { user: u, org: 'org_att' })!, /^org guard: .*forbidden/);
  assert.match(orgViolation(ATT, { user: null, org: null })!, /^signed out: no signed-in user/);
  assert.equal(orgViolation({ ...ATT, requireSignedIn: false }, { user: null, org: null }), null);
  assert.equal(orgViolation({ ...ATT, expectOrgId: 'org_a' }, { user: u, org: 'org_a' }), null);
  assert.match(orgViolation({ ...ATT, expectOrgId: 'org_a' }, { user: u, org: null })!, /none \(personal\), expected org_a/);
  assert.match(orgViolation({ ...ATT, expectOrgId: null }, { user: u, org: 'org_a' })!, /expected none/);
  assert.equal(orgViolation({ ...ATT, expectOrgId: null }, { user: u, org: null }), null);
  assert.equal(orgViolation(ATT, { user: u, org: 'org_b' }), null);
  assert.equal(orgViolation(ATT, { user: u, org: 'org_b' }, 'org_b'), null);
  assert.match(orgViolation(ATT, { user: u, org: 'org_c' }, 'org_b')!, /expected org_b/);
  assert.match(orgViolation(ATT, { user: u, org: null }, 'org_b')!, /expected org_b/);
  // pin false: the implicit guard of a role with signIn and no orgGuard.
  assert.equal(orgViolation({ forbiddenOrgIds: [] }, { user: u, org: 'org_c' }, 'org_b', false), null);
  assert.match(orgViolation({ forbiddenOrgIds: [] }, { user: null, org: null }, undefined, false)!, /^signed out/);
});

test('config: orgGuard is validated', () => {
  const base = { target: 't', startUrl: 'http://x/' };
  assert.throws(() => buildConfig({ ...base, role: { name: 'r', storageState: null, orgGuard: { expectOrgId: 'o', forbiddenOrgIds: ['o'] } } }), ConfigError);
  assert.throws(() => buildConfig({ ...base, role: { name: 'r', storageState: null, orgGuard: { forbiddenOrgIds: 'o' as unknown as string[] } } }), ConfigError);
  assert.throws(() => buildConfig({ ...base, role: { name: 'r', storageState: null, orgGuard: { forbiddenOrgIds: [], requireSignedIn: 'yes' as unknown as boolean } } }), ConfigError);
  assert.ok(buildConfig({ ...base, role: { name: 'r', storageState: null, orgGuard: { expectOrgId: null, forbiddenOrgIds: [] } } }));
});

test('a signed-in crawl in the expected org completes and records the guard, the session and the Clerk instance; a beforeunload page does not hang it', async () => {
  const lines: string[] = [];
  const { graph } = await crawl({ config: cfgFor('/g/', { orgGuard: ATT }), viewport: 'desktop', log: (m) => lines.push(m) });
  assert.equal(graph.snapshot.status, 'complete', `${graph.snapshot.stopReason}\n${lines.join('\n')}`);
  const paths = graph.states.map((s) => new URL(s.url).pathname).sort();
  assert.deepEqual(paths, ['/g/', '/g/leave', '/g/same'], lines.join('\n'));
  const og = graph.snapshot.orgGuard!;
  assert.deepEqual(og.seen, ['org_a']);
  assert.deepEqual(og.forbiddenOrgIds, ['org_att']);
  assert.ok(og.checks >= 3);
  assert.equal(graph.snapshot.signIn?.email, EMAIL);
  assert.match(graph.snapshot.signIn?.storageStateAt ?? '', /^\d{4}-\d\d-\d\dT/);
  assert.equal(graph.snapshot.clerk?.frontendApi, app.fapiHost);
  // Signed in from the storageState: the home page saw the session cookie.
  assert.ok(graph.states.some((s) => new URL(s.url).pathname === '/g/' && /Org home/.test(JSON.stringify(s))), 'the signed-in home');
});

test('a page that has signed out stops the session (interrupted, "signed out:") before it is recorded; the queue may resume it', async () => {
  const { graph } = await crawl({ config: cfgFor('/g-expire/'), viewport: 'desktop', log: () => {} });
  assert.equal(graph.snapshot.status, 'interrupted');
  assert.match(graph.snapshot.stopReason ?? '', /^signed out: no signed-in user on the page .*\(at http:\/\/127\.0\.0\.1:\d+\/g-expire\/out\)$/);
  assert.deepEqual(graph.states.map((s) => new URL(s.url).pathname), ['/g-expire/']);
  assert.equal(memberRefusal(graph.snapshot.status, graph.snapshot.stopReason), null, 'resumable: the worker signs in again');
});

test('a forbidden organization stops the session (interrupted, "org guard:") before it is recorded', async () => {
  const { graph } = await crawl({ config: cfgFor('/g-switch/', { orgGuard: ATT }), viewport: 'desktop', log: () => {} });
  assert.equal(graph.snapshot.status, 'interrupted');
  assert.match(graph.snapshot.stopReason ?? '', /^org guard: active organization org_att is forbidden/);
  assert.deepEqual(graph.states.map((s) => new URL(s.url).pathname), ['/g-switch/']);
  assert.deepEqual(graph.snapshot.orgGuard?.seen, ['org_a', 'org_att']);
  assert.equal(memberRefusal(graph.snapshot.status, graph.snapshot.stopReason)?.code, 'internal', 'the queue fails the job: never resumed into the wrong org');
});

test('a page whose Clerk key is not the development key the handshake was allowed for stops the session (blocked)', async () => {
  const { graph } = await crawl({ config: cfgFor('/g-key/'), viewport: 'desktop', log: () => {} });
  assert.equal(graph.snapshot.status, 'interrupted');
  assert.match(graph.snapshot.stopReason ?? '', /^blocked: the page's Clerk key pk_test_b3Ro… is not the development key/);
  assert.deepEqual(graph.states.map((s) => new URL(s.url).pathname), ['/g-key/']);
});

test('a role that signs in never crawls signed out: no storageState is a config error before any browser', async () => {
  const before = app.hits.length;
  await assert.rejects(crawl({ config: cfgFor('/g/', { noState: true }), viewport: 'desktop', log: () => {} }), (e) => e instanceof ConfigError && /run `ariadne auth --config <file>` first/.test(e.message));
  assert.equal(app.hits.length, before);
});
