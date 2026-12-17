// The live Clerk state guard of a signed-in crawl (D16, PANT-1574's org guard ported onto the dev
// crawler): checked at the end of every settle, before anything of the page is recorded. On dev it
// stops the session resumably (status interrupted, stopReason "signed out: ..." / "org guard: ..." /
// "blocked: ...") instead of throwing, so the run queue can sign in again (signed out) or fail the job
// (org guard). Signed in through a storageState with the fake Clerk app's session cookie.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from 'playwright';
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
function cfgFor(start: string, o: { orgGuard?: OrgGuardConfig | null; noState?: boolean; keyPath?: string; signIn?: Record<string, unknown>; envTouch?: boolean; screenshots?: boolean } = {}): CrawlConfig {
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
    role: { name: 'trial', storageState: state, signIn: { email: EMAIL, allowedOrigins: [origin], clerkLoadTimeoutMs: 4_000, ...o.signIn }, orgGuard: o.orgGuard ?? undefined },
    budget: { maxStates: 8, maxDepth: 3, timeLimitSec: 300, perRouteCap: 4, maxActionsPerState: 10, maxSelectOptions: 1 },
    politeness: { actionDelayMs: 250, settleTimeoutMs: 800, navigationTimeoutMs: 10_000, maxLoadAvg: 0, loadWaitSec: 1 },
    safety: { clerkDevHandshake: { keyPaths: [o.keyPath ?? '/g/sign-in'], ...(o.envTouch ? { allowEnvironmentTouch: true } : {}) } },
    screenshots: o.screenshots ?? false,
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
  // Review finding 1: every state was recorded with a check, and the snapshot says so.
  assert.ok(graph.states.every((st) => st.authCheck?.checked === true && st.authCheck.signedIn === true && st.authCheck.org === 'org_a'), JSON.stringify(graph.states.map((st) => st.authCheck)));
  assert.deepEqual([og.statesChecked, og.statesUnchecked, og.states], [3, 0, 3]);
  assert.ok(lines.some((l) => /auth guard: \d+ checks this snapshot; 3 of 3 states recorded with a check; 3 read again after the capture$/.test(l)), lines.join('\n'));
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

// ---------- review finding 1: pages the guard cannot verify ----------

for (const [name, start, why] of [
  ['a page without Clerk', '/g-noclerk/', /^signed out: unverified: no Clerk on the page within 4 s; .*\(at http:\/\/127\.0\.0\.1:\d+\/g-noclerk\/bare\)$/],
  ['a page whose Clerk loads late, with nobody signed in', '/g-late/', /^signed out: no signed-in user on the page .*\/g-late\/slow\)$/],
  ['a page whose Clerk never finishes loading', '/g-never/', /^signed out: unverified: Clerk did not finish loading within 4 s; .*\/g-never\/stuck\)$/],
] as const) {
  test(`review, finding 1: ${name} stops a signed-in session (interrupted, "signed out:"), and is not recorded`, async () => {
    const lines: string[] = [];
    const { graph } = await crawl({ config: cfgFor(start), viewport: 'desktop', log: (m) => lines.push(m) });
    const log = lines.join('\n');
    assert.equal(graph.snapshot.status, 'interrupted', `${graph.snapshot.stopReason}\n${log}`);
    assert.match(graph.snapshot.stopReason ?? '', why, log);
    assert.deepEqual(graph.states.map((st) => new URL(st.url).pathname), [start], 'only the verified home was recorded');
    assert.ok(graph.states.every((st) => st.authCheck?.checked === true));
    assert.equal(memberRefusal(graph.snapshot.status, graph.snapshot.stopReason), null, 'the queue signs in again (or fails right after a fresh sign-in)');
  });
}

test('review, finding 1: a page named in role.signIn.noClerkPaths that carries no Clerk is recorded unchecked, and the snapshot counts it', async () => {
  const lines: string[] = [];
  const { graph } = await crawl({ config: cfgFor('/g-noclerk/', { signIn: { noClerkPaths: ['^/g-noclerk/bare$'] } }), viewport: 'desktop', log: (m) => lines.push(m) });
  const log = lines.join('\n');
  assert.equal(graph.snapshot.status, 'complete', `${graph.snapshot.stopReason}\n${log}`);
  const bare = graph.states.find((st) => new URL(st.url).pathname === '/g-noclerk/bare')!;
  assert.deepEqual(bare.authCheck, { checked: false, signedIn: null, org: null, note: 'no Clerk on this page (role.signIn.noClerkPaths)' });
  const og = graph.snapshot.orgGuard!;
  assert.deepEqual([og.statesChecked, og.statesUnchecked, og.states], [1, 1, 2]);
  assert.ok((og.noClerk ?? 0) >= 1);
  assert.match(log, /auth guard: \d+ checks this snapshot; 1 of 2 states recorded with a check, 1 without \(\d+ pages on role\.signIn\.noClerkPaths/);
});

test('review, finding A: a page covered by a Clerk development prompt stops the session (blocked), and is not recorded', async () => {
  const { graph } = await crawl({ config: cfgFor('/g-prompt/'), viewport: 'desktop', log: () => {} });
  assert.equal(graph.snapshot.status, 'interrupted');
  assert.match(graph.snapshot.stopReason ?? '', /^blocked: a Clerk development prompt covers the page \("Organizations feature required"\)/);
  assert.deepEqual(graph.states.map((st) => new URL(st.url).pathname), ['/g-prompt/']);
  assert.equal(memberRefusal(graph.snapshot.status, graph.snapshot.stopReason)?.code, 'invalid-config', 'the queue fails the job: it would happen again');
});

test('review, finding A: clerk-js\'s environment touch is refused by default (the prompt covers the page: blocked) and sent with safety.clerkDevHandshake.allowEnvironmentTouch, to the decoded host only', async () => {
  const touches = (): number => app.fapiHits.filter((h) => h.method === 'POST' && h.path === '/v1/environment').length;
  const before = touches();
  const off = await crawl({ config: cfgFor('/g-env/'), viewport: 'desktop', log: () => {} });
  assert.equal(touches(), before, 'refused: nothing reached the Frontend API');
  assert.match(off.graph.snapshot.stopReason ?? '', /^blocked: a Clerk development prompt covers the page/);
  assert.deepEqual(off.graph.states, []);
  const lines: string[] = [];
  const on = await crawl({ config: cfgFor('/g-env/', { envTouch: true }), viewport: 'desktop', log: (m) => lines.push(m) });
  assert.ok(touches() > before, 'sent');
  assert.notEqual(on.graph.snapshot.status, 'interrupted', `${on.graph.snapshot.stopReason}\n${lines.join('\n')}`);
  assert.ok(on.graph.states.some((st) => new URL(st.url).pathname === '/g-env/' && st.authCheck?.checked === true));
  // The session's closing lines count what left the browser by method, host and path (round-2 review N5): the touch is the one write.
  const at = lines.findIndex((l) => /^ {2}sent: /.test(l));
  const sent = lines[at] ?? '';
  const posts = touches() - before; // every POST the Frontend API received in this session
  assert.ok(posts >= 1);
  assert.match(sent, new RegExp(`^ {2}sent: \\d+ requests let out of the browser, ${posts} not GET/HEAD/OPTIONS \\(by method, host and path`), lines.join('\n'));
  assert.equal(lines[at + 1], `    POST ${app.fapiHost}/v1/environment ${posts}`, 'the write, first, with its path and no query');
  assert.ok(lines.slice(at + 1).some((l) => /^ {4}GET 127\.0\.0\.1:\d+\/g-env\/ \d+$/.test(l)), lines.join('\n'));
  const hit = app.fapiHits.filter((h) => h.path === '/v1/environment').at(-1)!;
  assert.equal(new URLSearchParams(hit.search).get('_method'), 'PATCH');
});

// ---------- round-2 review ----------

test('round-2 review N4: an environment touch with a body, or with an extra query key, is refused (the prompt then covers the page: blocked)', async () => {
  const touches = (): number => app.fapiHits.filter((h) => h.method === 'POST' && h.path === '/v1/environment').length;
  for (const variant of ['body', 'extra']) {
    const before = touches();
    const lines: string[] = [];
    const { graph } = await crawl({ config: cfgFor(`/g-env/?touch=${variant}`, { envTouch: true }), viewport: 'desktop', log: (m) => lines.push(m) });
    assert.equal(touches(), before, `${variant}: nothing reached the Frontend API\n${lines.join('\n')}`);
    assert.match(graph.snapshot.stopReason ?? '', /^blocked: a Clerk development prompt covers the page/, variant);
    assert.ok(lines.some((l) => new RegExp(`^ {4}write: POST ${app.fapiHost.replace(/\./g, '\\.')}/v1/environment 1$`).test(l)), `${variant}: the refusal is attributed\n${lines.join('\n')}`);
  }
});

test('round-2 review N1: a page that signs out between the guard\'s check and its capture is not recorded; its image is removed and the session stops "signed out:"', async () => {
  const lines: string[] = [];
  const cfg = cfgFor('/g-flip/', { screenshots: true });
  const { graph, runDir } = await crawl({ config: cfg, viewport: 'desktop', log: (m) => lines.push(m) });
  const log = lines.join('\n');
  assert.equal(graph.snapshot.status, 'interrupted', `${graph.snapshot.stopReason}\n${log}`);
  assert.match(graph.snapshot.stopReason ?? '', /^signed out: the page signed out during its capture .*\(at http:\/\/127\.0\.0\.1:\d+\/g-flip\/flip\)$/, log);
  assert.deepEqual(graph.states.map((st) => new URL(st.url).pathname), ['/g-flip/'], 'only the home was recorded');
  assert.ok(graph.states.every((st) => st.authCheck?.checked === true && st.authCheck.signedIn === true));
  assert.ok((graph.snapshot.orgGuard?.afterCapture ?? 0) >= 2, 'the home and the flip page were read again after their capture');
  assert.equal(memberRefusal(graph.snapshot.status, graph.snapshot.stopReason), null, 'the queue signs in again');
  // No image of the signed-out page is left: only the home's.
  const shots = readdirSync(join(runDir, 'screens'));
  assert.deepEqual(shots, [`${graph.states[0].id}.webp`], shots.join(', '));
});

test('round-2 review N8: the user is pinned: a page signed in as another user stops the session ("org guard:"), and the queue fails the job', async () => {
  const { graph } = await crawl({ config: cfgFor('/g-user/'), viewport: 'desktop', log: () => {} });
  assert.equal(graph.snapshot.status, 'interrupted');
  assert.match(graph.snapshot.stopReason ?? '', /^org guard: the signed-in user is user_other, not user_t /);
  assert.deepEqual(graph.states.map((st) => new URL(st.url).pathname), ['/g-user/']);
  assert.equal(graph.snapshot.orgGuard?.user, 'user_t');
  assert.equal(memberRefusal(graph.snapshot.status, graph.snapshot.stopReason)?.code, 'internal');
});

test('round-2 review N5: the closing lines count what left and what was refused by method, host and path pattern: no id, token or query', async () => {
  const lines: string[] = [];
  const { graph } = await crawl({ config: cfgFor('/g-egress/'), viewport: 'desktop', log: (m) => lines.push(m) });
  const log = lines.join('\n');
  assert.notEqual(graph.snapshot.status, 'interrupted', `${graph.snapshot.stopReason}\n${log}`);
  const from = lines.findIndex((l) => /^ {2}sent: /.test(l));
  assert.ok(from >= 0, log);
  const closing = lines.slice(from).filter((l) => /^ {2}(sent|refused|ws): |^ {4}/.test(l));
  const block = closing.join('\n');
  assert.match(block, /^ {4}GET 127\.0\.0\.1:\d+\/api\/users\/:id\/profile \d+$/m, block);
  assert.match(block, /^ {4}write: POST 127\.0\.0\.1:\d+\/api\/items\/:id\/save \d+$/m, block);
  assert.match(block, /^ {4}write: DELETE 127\.0\.0\.1:\d+\/api\/items\/:id\/delete \d+$/m, block);
  assert.match(block, /^ {4}page guard: beacon 127\.0\.0\.1:\d+\/api\/beacon\/:id \d+$/m, block);
  const refusedLine = closing.find((l) => /^ {2}refused: /.test(l))!;
  const refusedTotal = Number(/refused: (\d+)/.exec(refusedLine)![1]);
  assert.equal(refusedTotal, graph.snapshot.stats.blockedRequests, 'every refusal of the (only) session is attributed');
  for (const bad of ['?', '#', 'user_2', 'sess_2', 'eyJ', 'dvb_', 's3cr3t', 'secret=', 'token', '9f8e7d6c', 'kJhGfdSaQwErTy', 'k=v', 'frag']) {
    assert.ok(!block.includes(bad), `${JSON.stringify(bad)} in the closing lines:\n${block}`);
  }
});

// ---------- the hang fix's screenshot recovery, with the guard after the capture (rebase) ----------

/** Crashes `page`'s renderer and waits for Playwright to see it (as test/crawler-dead-page.test.ts does). */
async function killRenderer(page: Page): Promise<void> {
  const crashed = page.waitForEvent('crash', { timeout: 10_000 });
  const s = await page.context().newCDPSession(page);
  void s.send('Page.crash').catch(() => {});
  await crashed;
}

test('hang-fix rebase: a state whose capture died is kept with screenshot null on its check before the capture; the blank fresh page is not read as signed out, and the session completes', { timeout: 180_000 }, async () => {
  const lines: string[] = [];
  let killed = 0;
  const { graph, runDir } = await crawl({
    config: cfgFor('/g/', { orgGuard: ATT, screenshots: true }), viewport: 'desktop', log: (m) => lines.push(m),
    testHooks: {
      'capture-after-shot': async (page) => {
        if (killed === 0 && new URL(page.url()).pathname === '/g/same') {
          killed++;
          await killRenderer(page);
        }
      },
    },
  });
  const log = lines.join('\n');
  assert.equal(killed, 1);
  // Before the fix the read after the capture ran in the blank fresh page and stopped the session
  // "signed out: unverified: Clerk was not loaded after the capture".
  assert.equal(graph.snapshot.status, 'complete', `${graph.snapshot.stopReason}\n${log}`);
  const same = graph.states.find((st) => new URL(st.url).pathname === '/g/same')!;
  assert.ok(same, log);
  assert.equal(same.screenshot, null);
  assert.match(same.screenshotNote ?? '', /renderer died/);
  assert.deepEqual([same.authCheck?.checked, same.authCheck?.signedIn, same.authCheck?.org], [true, true, 'org_a']);
  const og = graph.snapshot.orgGuard!;
  assert.equal(og.afterCaptureNoPage, 1, log);
  assert.equal(og.afterCapture, graph.states.length - 1, 'every other state was read again after its capture');
  assert.equal(og.unverified ?? 0, 0);
  assert.ok(lines.some((l) => l.includes('has no image and its page was replaced after a page timeout')), log);
  assert.ok(lines.some((l) => /; 1 without an image and a page to read after a page timeout/.test(l)), log);
  // Every other state has its image; none is left for the state without one.
  for (const st of graph.states.filter((x) => x.id !== same.id)) assert.ok(st.screenshot, `${st.url} has an image`);
  assert.ok(!readdirSync(join(runDir, 'screens')).some((f) => f.startsWith(same.id)), 'no image file for the state without one');
});

test('signed-in review 3, B-3: a capture that ends with no image because its page reloaded is not read again after it; the session completes', { timeout: 180_000 }, async () => {
  const lines: string[] = [];
  let reloaded = 0;
  const { graph } = await crawl({
    config: cfgFor('/g/', { orgGuard: ATT, screenshots: true }), viewport: 'desktop', log: (m) => lines.push(m),
    testHooks: {
      // After the shot of /g/same, the page reloads by itself (t-056) onto a document whose Clerk loads
      // 1.5 s later (fx_slowclerk): the capture ends without an image on the same page.
      'capture-after-shot': async (page) => {
        if (reloaded === 0 && new URL(page.url()).pathname === '/g/same') {
          reloaded++;
          await page.context().addCookies([{ name: 'fx_slowclerk', value: '1', url: app.url }]);
          await page.reload({ waitUntil: 'commit', timeout: 10_000 });
        }
      },
    },
  });
  const log = lines.join('\n');
  assert.equal(reloaded, 1);
  // Before the fix the read after the capture ran at once on the reloaded document and stopped the
  // session "signed out: unverified: Clerk was not loaded after the capture".
  assert.equal(graph.snapshot.status, 'complete', `${graph.snapshot.stopReason}\n${log}`);
  const same = graph.states.find((st) => new URL(st.url).pathname === '/g/same')!;
  assert.ok(same, log);
  assert.equal(same.screenshot, null, log);
  assert.deepEqual([same.authCheck?.checked, same.authCheck?.signedIn, same.authCheck?.org], [true, true, 'org_a']);
  assert.ok((graph.snapshot.stats.pageReloads ?? 0) >= 1, 'the reload was recorded');
  const og = graph.snapshot.orgGuard!;
  assert.equal(og.afterCaptureNoPage, 1, log);
  assert.equal(og.unverified ?? 0, 0);
  assert.ok(lines.some((l) => l.includes('/g/same has no image and its page reloaded during the capture: recorded on its check before the capture')), log);
});

test('hang-fix rebase: a full-page shot that times out gets its viewport-height shot in a fresh page, which the guard checks before and reads again after; the session completes', { timeout: 180_000 }, async () => {
  const lines: string[] = [];
  // captureTimeoutMs 1: every full-page shot times out before it starts (an idle renderer), so every
  // state takes the fallback: the state's URL loaded again in a fresh page, settled (the guard), shot.
  const { graph } = await crawl({ config: cfgFor('/g/', { orgGuard: ATT, screenshots: true }), viewport: 'desktop', log: (m) => lines.push(m), captureTimeoutMs: 1 });
  const log = lines.join('\n');
  assert.equal(graph.snapshot.status, 'complete', `${graph.snapshot.stopReason}\n${log}`);
  assert.ok(graph.states.length >= 3, log);
  for (const st of graph.states) {
    assert.ok(st.screenshot, `${st.url} has an image\n${log}`);
    assert.match(st.screenshotNote ?? '', /^shot at viewport height in a fresh page: /);
    assert.equal(st.authCheck?.signedIn, true);
  }
  const og = graph.snapshot.orgGuard!;
  assert.equal(og.afterCapture, graph.states.length, 'each read again after its capture, in the fresh page');
  assert.equal(og.afterCaptureNoPage ?? 0, 0);
});

test('hang-fix rebase (round-3 F10): a viewport-height shot\'s reload in a fresh page that comes back signed out gives no image: the state is not recorded and the session stops "signed out:"', { timeout: 180_000 }, async () => {
  const lines: string[] = [];
  let cleared = 0;
  const { graph, runDir } = await crawl({
    config: cfgFor('/g/', { orgGuard: ATT, screenshots: true }), viewport: 'desktop', log: (m) => lines.push(m), captureTimeoutMs: 1,
    testHooks: {
      // Runs as the timed-out page is replaced (the first fresh page): the session cookie goes, so the
      // reload of the state in the fresh page loads signed out.
      'page-open': async (replaced) => {
        if (cleared++ === 0) await replaced.context().clearCookies();
      },
    },
  });
  const log = lines.join('\n');
  assert.equal(cleared >= 1, true, log);
  assert.equal(graph.snapshot.status, 'interrupted', `${graph.snapshot.stopReason}\n${log}`);
  assert.match(graph.snapshot.stopReason ?? '', /^signed out: /, log);
  assert.equal(graph.states.length, 0, 'the start page was not recorded from the signed-out reload');
  const shots = (() => { try { return readdirSync(join(runDir, 'screens')); } catch { return []; } })();
  assert.deepEqual(shots, [], `no image: ${shots.join(', ')}`);
  assert.equal(memberRefusal(graph.snapshot.status, graph.snapshot.stopReason), null, 'the queue signs in again');
});
