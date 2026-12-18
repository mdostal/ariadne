// The one production sign-in, role.signIn.mode "ticket" (docs/auth.md, "Production test account"): the
// config refusals, the keys, the Backend API sign-in ticket, the sign-in against a stubbed fetch and a
// stubbed page, the organization rule of the sign-in browser and of the crawler, and that neither the
// ticket nor the secret key reaches a log line, an error or a file. Nothing leaves this machine; the one
// real browser (the probe's request rules) talks to the fake Clerk app on loopback.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildConfig, ConfigError, configHash, loadConfig, signInFor, type CrawlConfig } from '../src/config.ts';
import { writePinRecord } from '../src/pin.ts';
import {
  AuthRefused, ClerkKeyError, discoverClerkDevInstance, discoverClerkProductionInstance, foreignOrgInRequest, isClerkOrgTouch, isClerkSessionTouchPath, isClerkTicketSignInWrite, preflight,
  productionFrontendApiFromKey, productionSecretKey, resolveSignIn, signInTicket, testingToken, ticketProduction,
} from '../src/clerk.ts';
import { authStatePath, failureShotPath, redactAuthText, signInTestUser, type SignInOptions } from '../src/auth.ts';
import { openProbePage, ProbeRefusedError, type ProbeOptions, type ProbePage } from '../src/crawl/probe-browser.ts';
import { browserEnv } from '../src/crawl/browser-process.ts';
import { memberRefusal } from '../src/crawl/queue.ts';
import { AuthGuardError, Crawler } from '../src/crawler.ts';
import { startClerkApp } from './fixtures/clerk-app.ts';

const ORIGIN = 'https://flayr.example';
const FAPI_HOST = 'clerk.flayr.example';
const FAPI = `https://${FAPI_HOST}`;
const USER = 'user_2prodTestAccount';
const ORG = 'org_2qaOrganization000000000001';
const OTHER = 'org_2realCustomer00000000000002';
const SECRET = 'sk_live_ProdSecretValue123';
/** Not shaped like a JWT on purpose: only the literal cut can keep it out of a line or a file. */
const TICKET = 'tkt-PlainTicketValue-987';
const keyFor = (kind: 'live' | 'test', host: string): string => `pk_${kind}_${Buffer.from(`${host}$`).toString('base64')}`;
const PK = keyFor('live', FAPI_HOST);
const SESSION = `${FAPI}/v1/client/sessions/sess_2abc`;
const QS = '?__clerk_api_version=2025-11-10&_clerk_js_version=5.128.3';

const made: string[] = [];
const savedHome = process.env.ARIADNE_HOME;
after(() => {
  if (savedHome === undefined) delete process.env.ARIADNE_HOME;
  else process.env.ARIADNE_HOME = savedHome;
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

function tempHome(): string {
  const h = mkdtempSync(join(tmpdir(), 'ariadne-ticket-'));
  made.push(h);
  process.env.ARIADNE_HOME = h;
  return h;
}

type Raw = Record<string, any>;

/** A complete mode "ticket" config as a file would give it; `edit` takes something away or changes it. */
function raw(home: string, edit: (c: Raw) => void = () => {}): Raw {
  const c: Raw = {
    target: 'prod-app',
    startUrl: `${ORIGIN}/home`,
    role: {
      name: 'prod-qa',
      storageState: join(home, 'auth', 'prod.json'),
      signIn: { mode: 'ticket', acknowledgeProduction: true, production: { userId: USER, orgId: ORG, origin: ORIGIN }, timeoutMs: 2_000, totalTimeoutMs: 30_000 },
      orgGuard: { expectOrgId: ORG, forbiddenOrgIds: [OTHER] },
    },
    safety: { respectRobots: false, robotsOptOutReason: 'a test config, nothing is requested', mutatingAllowPatterns: [] as string[] },
    politeness: { actionDelayMs: 250, maxLoadAvg: 0 },
    outDir: join(home, 'runs'),
  };
  edit(c);
  return c;
}

function cfg(home: string, edit?: (c: Raw) => void): CrawlConfig {
  return buildConfig(raw(home, edit) as Parameters<typeof buildConfig>[0]);
}

test('config: a complete mode "ticket" role loads; every missing guard is a ConfigError that names it', () => {
  const home = tempHome();
  const ok = cfg(home);
  assert.equal(signInFor(ok)!.mode, 'ticket');
  assert.deepEqual(ticketProduction(ok), { userId: USER, orgId: ORG, origin: ORIGIN });
  const cases: [string, (c: Raw) => void, RegExp][] = [
    ['no production', (c) => { delete c.role.signIn.production; }, /role\.signIn\.production is required/],
    ['no userId', (c) => { delete c.role.signIn.production.userId; }, /role\.signIn\.production\.userId/],
    ['a userId that is none', (c) => { c.role.signIn.production.userId = 'qa@flayr.example'; }, /role\.signIn\.production\.userId/],
    ['no orgId', (c) => { delete c.role.signIn.production.orgId; }, /role\.signIn\.production\.orgId/],
    ['no origin', (c) => { delete c.role.signIn.production.origin; }, /role\.signIn\.production\.origin/],
    ['an http origin', (c) => { c.role.signIn.production.origin = 'http://flayr.example'; }, /role\.signIn\.production\.origin/],
    ['an origin with a path', (c) => { c.role.signIn.production.origin = `${ORIGIN}/`; }, /role\.signIn\.production\.origin/],
    ['an unknown production key', (c) => { c.role.signIn.production.password = 'x'; }, /production\.password is not a setting/],
    ['not acknowledged', (c) => { delete c.role.signIn.acknowledgeProduction; }, /acknowledgeProduction must be true/],
    ['acknowledged as a string', (c) => { c.role.signIn.acknowledgeProduction = 'true'; }, /acknowledgeProduction must be true/],
    ['no orgGuard', (c) => { delete c.role.orgGuard; }, /role\.orgGuard is required/],
    ['no expectOrgId', (c) => { delete c.role.orgGuard.expectOrgId; }, /role\.orgGuard\.expectOrgId must equal/],
    ['expectOrgId null', (c) => { c.role.orgGuard.expectOrgId = null; }, /role\.orgGuard\.expectOrgId must equal/],
    ['another expectOrgId', (c) => { c.role.orgGuard.expectOrgId = 'org_other'; }, /role\.orgGuard\.expectOrgId must equal/],
    ['the org forbidden', (c) => { c.role.orgGuard.forbiddenOrgIds = [ORG]; }, /forbiddenOrgIds/],
    ['signed out allowed', (c) => { c.role.orgGuard.requireSignedIn = false; }, /requireSignedIn cannot be false/],
    ['writes not blocked', (c) => { c.safety.blockMutatingRequests = false; }, /blockMutatingRequests must be true in role\.signIn\.mode "ticket"/],
    ['another start origin', (c) => { c.startUrl = 'https://www.flayr.example/home'; }, /startUrl must be on role\.signIn\.production\.origin/],
    ['a dev handshake', (c) => { c.safety.clerkDevHandshake = { keyPaths: ['/sign-in'] }; }, /clerkDevHandshake is for development instances/],
    ['no storageState', (c) => { delete c.role.storageState; }, /role\.storageState is required/],
    ['an email', (c) => { c.role.signIn.email = 'a+clerk_test@x.test'; }, /role\.signIn\.email is not used/],
    ['the fixed code', (c) => { c.role.signIn.code = '424242'; }, /role\.signIn\.code is not used/],
    ['a tier write', (c) => { c.role.signIn.tier = { value: 'pro', keyEnv: 'K', endpoint: '/api/tier', header: 'x' }; }, /role\.signIn\.tier is not used/],
    ['setup steps', (c) => { c.role.signIn.after = [{ click: 'Skip' }]; }, /role\.signIn\.after is not used/],
    ['unchecked paths', (c) => { c.role.signIn.noClerkPaths = ['^/legal$']; }, /role\.signIn\.noClerkPaths is not used/],
    ['an unknown mode', (c) => { c.role.signIn.mode = 'password'; }, /role\.signIn\.mode must be/],
    ['production without the mode', (c) => { c.role.signIn = { email: 'a+clerk_test@x.test', production: { userId: USER, orgId: ORG, origin: ORIGIN } }; }, /role\.signIn\.production is a setting of role\.signIn\.mode "ticket" only/],
    ['acknowledgement without the mode', (c) => { c.role.signIn = { email: 'a+clerk_test@x.test', acknowledgeProduction: true }; }, /acknowledgeProduction is a setting of/],
  ];
  for (const [name, edit, want] of cases) {
    assert.throws(() => cfg(home, edit), (e) => e instanceof ConfigError && want.test(e.message), name);
  }
  // A pin is a preview deployment (buildConfig takes a resolved one).
  assert.throws(() => cfg(home, (c) => { c.pin = { name: 'p', url: ORIGIN }; c.queue = { appVersionChange: 'refuse' }; }), /pin names a preview deployment/);
  // A config that skipped validate() is still refused, by the sign-in and by the crawler.
  const skipped = structuredClone(ok);
  delete (skipped.role.signIn as Raw).acknowledgeProduction;
  assert.throws(() => ticketProduction(skipped), (e) => e instanceof AuthRefused && /acknowledgeProduction/.test(e.message));
  assert.throws(() => new Crawler({ config: skipped, viewport: 'desktop' }), /acknowledgeProduction/);
});

test('the default mode is unchanged: test-email unless said otherwise, and no new field in a default config or its hash', () => {
  const s = resolveSignIn({ email: 'a+clerk_test@x.test' });
  assert.equal(s.mode, 'test-email');
  assert.equal(s.production, null);
  assert.equal(s.acknowledgeProduction, false);
  const base = { target: 't', startUrl: 'https://x.test/', role: { name: 'r', storageState: '/x/auth/a.json', signIn: { email: 'a+clerk_test@x.test' } } };
  const c = buildConfig(base);
  assert.deepEqual(c.role.signIn, { email: 'a+clerk_test@x.test' });
  assert.equal(configHash(c), configHash(buildConfig(base)));
  const cache = (): string => '/cache-for-test';
  assert.deepEqual(browserEnv({ PATH: '/bin' }, cache), { env: { PATH: '/bin', XDG_CACHE_HOME: '/cache-for-test' } }, 'the caller environment, and a cache folder outside HOME');
  assert.deepEqual(browserEnv({ PATH: '/bin', ARIADNE_CLERK_SECRET_KEY: SECRET }, cache), { env: { PATH: '/bin', XDG_CACHE_HOME: '/cache-for-test' } }, 'the production key never reaches a browser');
  assert.deepEqual(browserEnv({ PATH: '/bin', XDG_CACHE_HOME: '/mine' }, cache), { env: { PATH: '/bin', XDG_CACHE_HOME: '/mine' } }, "the caller's own XDG_CACHE_HOME is kept");
});

test('keys: sk_live_ only in mode "ticket", sk_test_ only outside it; pk_live_ only in mode "ticket" and only for the configured origin', async () => {
  assert.equal(productionSecretKey({ ARIADNE_CLERK_SECRET_KEY: SECRET }), SECRET);
  for (const bad of [undefined, '', 'sk_test_abc', 'pk_live_abc', `${SECRET}\n`, `"${SECRET}"`]) {
    assert.throws(() => productionSecretKey({ ARIADNE_CLERK_SECRET_KEY: bad }), (e: Error) => e instanceof AuthRefused && !e.message.includes('ProdSecretValue') && !e.message.includes('sk_test_abc'), String(bad));
  }
  // Default mode: a production secret key is refused before anything is sent.
  const never = (async () => { throw new Error('no request expected'); }) as unknown as typeof fetch;
  const dev = resolveSignIn({ email: 'a+clerk_test@x.test', allowedOrigins: [ORIGIN] });
  await assert.rejects(testingToken(dev, { CLERK_SECRET_KEY: SECRET }, never), (e: Error) => e instanceof AuthRefused && /not a development secret key/.test(e.message) && !e.message.includes(SECRET));
  // Default mode: a production publishable key is refused, whatever the pattern says.
  assert.throws(() => preflight(`${ORIGIN}/`, { ...dev, publishableKeyPattern: '^pk_' }, PK), AuthRefused);
  const page = (html: string) => (async () => new Response(html, { status: 200 })) as unknown as typeof fetch;
  await assert.rejects(discoverClerkDevInstance(ORIGIN, ['/sign-in'], { userAgent: 't', fetchImpl: page(PK) }), (e) => e instanceof ClerkKeyError && /production Clerk key/.test(e.message));
  // Mode "ticket": the production key of this origin, and nothing else.
  assert.deepEqual(await discoverClerkProductionInstance(ORIGIN, ['/sign-in'], { userAgent: 't', fetchImpl: page(PK) }), { publishableKey: PK, host: FAPI_HOST, keyUrl: `${ORIGIN}/sign-in` });
  await assert.rejects(discoverClerkProductionInstance(ORIGIN, ['/sign-in'], { userAgent: 't', fetchImpl: page(keyFor('test', 'a.clerk.accounts.dev')) }), /does not use a production Clerk key/);
  await assert.rejects(discoverClerkProductionInstance(ORIGIN, ['/sign-in'], { userAgent: 't', fetchImpl: page(keyFor('live', 'clerk.someoneelse.example')) }), /does not decode to a clerk\.<domain>/);
  assert.equal(productionFrontendApiFromKey(PK, 'https://www.flayr.example'), FAPI_HOST);
  assert.equal(productionFrontendApiFromKey(PK, 'https://notflayr.example'), null);
  assert.equal(productionFrontendApiFromKey(PK, 'https://flayr.example.evil.test'), null);
  for (const host of ['api.clerk.com', 'clerk.example', '127.0.0.1', 'x.clerk.flayr.example', 'clerk.flayr.example:8443', 'clerk.flayr.example/x']) {
    assert.equal(productionFrontendApiFromKey(keyFor('live', host), ORIGIN), null, host);
  }
  assert.equal(productionFrontendApiFromKey(keyFor('test', FAPI_HOST), ORIGIN), null);
});

test('signInTicket: one POST to the Backend API with the key, for the user, 600 s; another user in the answer is refused; no error carries the key or the body', async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const answer = (status: number, body: string) => (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(body, { status });
  }) as unknown as typeof fetch;
  assert.equal(await signInTicket(SECRET, USER, 1000, answer(200, JSON.stringify({ user_id: USER, token: TICKET }))), TICKET);
  assert.equal(calls[0].url, 'https://api.clerk.com/v1/sign_in_tokens');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.redirect, 'error');
  assert.equal((calls[0].init.headers as Raw).Authorization, `Bearer ${SECRET}`);
  // api.clerk.com answers 403 to a client that sends no User-Agent of its own.
  assert.equal(new Headers(calls[0].init.headers).get('user-agent'), 'ariadne-crawler');
  assert.deepEqual(JSON.parse(calls[0].init.body as string), { user_id: USER, expires_in_seconds: 600 });
  const clean = (e: Error): boolean => !e.message.includes(SECRET) && !e.message.includes(TICKET);
  await assert.rejects(signInTicket(SECRET, USER, 1000, answer(200, JSON.stringify({ user_id: 'user_someoneElse', token: TICKET }))), (e: Error) => e instanceof AuthRefused && /another user/.test(e.message) && clean(e));
  await assert.rejects(signInTicket(SECRET, USER, 1000, answer(200, JSON.stringify({ token: TICKET }))), AuthRefused);
  await assert.rejects(signInTicket(SECRET, USER, 1000, answer(401, TICKET)), (e: Error) => e instanceof AuthRefused && /HTTP 401/.test(e.message) && clean(e));
  await assert.rejects(signInTicket(SECRET, USER, 1000, answer(503, TICKET)), (e: Error) => !(e instanceof AuthRefused) && /HTTP 503/.test(e.message) && clean(e));
  await assert.rejects(signInTicket(SECRET, USER, 1000, answer(200, `<html>${TICKET}`)), (e: Error) => /not JSON/.test(e.message) && clean(e));
  const throwing = (async () => { throw new TypeError(`bad header Bearer ${SECRET}`); }) as unknown as typeof fetch;
  await assert.rejects(signInTicket(SECRET, USER, 1000, throwing), (e: Error) => /request failed/.test(e.message) && clean(e));
});

test('the organization rule: only the configured organization is named; the touch that sets it is exact', () => {
  const touch = `${SESSION}/touch${QS}`;
  const ok = `active_organization_id=${ORG}&intent=select_org`;
  assert.equal(isClerkOrgTouch(touch, 'POST', FAPI_HOST, ok, ORG), true);
  assert.equal(isClerkOrgTouch(touch, 'POST', FAPI_HOST, `active_organization_id=${ORG}`, ORG), true);
  assert.equal(isClerkOrgTouch(`${touch}&_include_client=true`, 'POST', FAPI_HOST, ok, ORG), true);
  assert.equal(isClerkOrgTouch(`${touch}&_include_client=false`, 'POST', FAPI_HOST, ok, ORG), false);
  for (const [url, method, body, why] of [
    [touch, 'POST', `active_organization_id=${OTHER}&intent=select_org`, 'another organization'],
    [touch, 'POST', 'active_organization_id=&intent=select_session', 'the personal account'],
    [touch, 'POST', 'intent=focus', 'no organization'],
    [touch, 'POST', '', 'an empty body'],
    [touch, 'POST', undefined, 'an unread body'],
    [touch, 'POST', `${ok}&active_organization_id=${OTHER}`, 'two organizations'],
    [touch, 'POST', `${ok}&x=1`, 'another field'],
    [touch, 'PUT', ok, 'another method'],
    [`${touch}&_method=DELETE`, 'POST', ok, 'a method override'],
    [`${SESSION}/end${QS}`, 'POST', ok, 'another action'],
    [`https://clerk.evil.test/v1/client/sessions/sess_2abc/touch${QS}`, 'POST', ok, 'another host'],
  ] as const) assert.equal(isClerkOrgTouch(url, method, FAPI_HOST, body, ORG), false, why);

  const foreign = (url: string, body?: string | null): string | null => foreignOrgInRequest(url, body, FAPI_HOST, ORG);
  assert.equal(foreign(touch, ok), null);
  assert.equal(foreign(touch, 'active_organization_id='), null, 'the personal account names no organization');
  assert.equal(foreign(touch, `active_organization_id=${OTHER}`), OTHER);
  assert.equal(foreign(touch, 'active_organization_id=real-customer'), 'real-customer', 'a slug');
  assert.equal(foreign(`${SESSION}/tokens${QS}`, `organization_id=${OTHER}`), OTHER);
  assert.equal(foreign(`${SESSION}/tokens${QS}`, `organization_id=${ORG}`), null);
  assert.equal(foreign(`${FAPI}/v1/organizations/${OTHER}`), OTHER);
  assert.equal(foreign(`${FAPI}/v1/organizations/org_short`), 'org_short');
  assert.equal(foreign(`${FAPI}/v1/client/handshake?redirect_url=${encodeURIComponent(`${ORIGIN}/org_settings?x=org_page`)}`), null, 'a path word is no id');
  assert.equal(foreign(`${FAPI}/v1/client/handshake?redirect_url=${encodeURIComponent(`${ORIGIN}/x?organization_id=${OTHER}`)}`), OTHER, 'nested in a URL');
  assert.equal(foreign(`${FAPI}/v1/client`, JSON.stringify({ a: { active_organization_id: OTHER } })), OTHER);
  assert.equal(foreign(`${FAPI}/v1/client?t=eyJxxorg_abc.def`), null, 'the inside of a token is not an id');
  assert.equal(foreign(`${ORIGIN}/__clerk/v1/client/sessions/sess_1/touch`, `active_organization_id=${OTHER}`), OTHER, 'a proxied Frontend API');
  assert.equal(foreign(`${ORIGIN}/orgs/${OTHER}`), null, 'an app page: the live guard judges what it shows');

  const write = (url: string, body: string | null, ticket: string | null = TICKET): boolean => isClerkTicketSignInWrite(url, 'POST', FAPI_HOST, body, ORG, ticket);
  assert.equal(write(`${FAPI}/v1/client/sign_ins${QS}`, `locale=en-US&strategy=ticket&ticket=${TICKET}`), true);
  assert.equal(write(`${FAPI}/v1/client/sign_ins${QS}`, `strategy=ticket&ticket=${TICKET}&locale=en-US&timezone=America%2FChicago`), true);
  assert.equal(write(`${FAPI}/v1/client/sign_ins${QS}`, `strategy=ticket&ticket=${TICKET}&timezone=bad%20tz`), false);
  assert.equal(write(`${FAPI}/v1/client/sign_ins${QS}`, `strategy=ticket&ticket=another`), false);
  assert.equal(write(`${FAPI}/v1/client/sign_ins${QS}`, `strategy=password&identifier=a&password=b`), false);
  assert.equal(write(`${FAPI}/v1/client/sign_ins${QS}`, `strategy=ticket&ticket=${TICKET}`, null), false);
  assert.equal(write(`${FAPI}/v1/client/sign_ups${QS}`, `strategy=ticket&ticket=${TICKET}`), false, 'never a sign-up');
  assert.equal(write(touch, ok), true);
  assert.equal(write(touch, `active_organization_id=${OTHER}`), false);
  assert.equal(write(`${SESSION}/tokens${QS}`, `organization_id=${ORG}`), true);
  assert.equal(write(`${SESSION}/tokens${QS}`, `organization_id=${ORG}&tab_state=focused`), true);
  assert.equal(write(`${SESSION}/tokens${QS}`, `organization_id=${ORG}&tab_state=bogus`), false);
  assert.equal(write(`${SESSION}/tokens/convex${QS}`, ''), true);
  assert.equal(write(`${SESSION}/tokens${QS}`, `organization_id=${OTHER}`), false);
  assert.equal(write(`${SESSION}/tokens${QS}&_method=DELETE`, ''), false);
  assert.equal(write(`${FAPI}/v1/organizations/${ORG}${QS}`, 'name=x'), false, 'no organization write, not even its own');
  assert.equal(write(`${FAPI}/v1/me${QS}`, 'first_name=x'), false);
  assert.equal(write(`${ORIGIN}/api/anything`, ''), false, 'no app write');
});

// ---------- the sign-in, against a stubbed fetch and a stubbed page ----------

interface World {
  /** Who Clerk reports once the ticket was opened. */
  sessionUser: string;
  /** The new session's organization at Clerk. */
  org: string | null;
  /** setActive does nothing at all. */
  setActiveFails?: boolean;
  /** The app's sign-in component touches the new session with its current organization. */
  componentTouches?: boolean;
  /** The page keeps the URL it was opened with (analytics), in a cookie and localStorage. */
  keepsUrl?: boolean;
  /** The navigation with the ticket fails, quoting the URL. */
  gotoFails?: boolean;
}

interface Run {
  opts: ProbeOptions[];
  visited: string[];
  sent: string[];
  refused: string[];
  fetched: { url: string; auth: string | null }[];
  hooksAtSetActive: unknown;
  screenshots: number;
}

function stubs(w: World, answer: Raw = { user_id: USER, token: TICKET }): { run: Run; o: SignInOptions } {
  const run: Run = { opts: [], visited: [], sent: [], refused: [], fetched: [], hooksAtSetActive: 'never called', screenshots: 0 };
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    const auth = (init?.headers as Raw | undefined)?.Authorization ?? null;
    run.fetched.push({ url: String(url), auth });
    if (String(url) === `${ORIGIN}/sign-in`) return new Response(`<script>{"publishableKey":"${PK}"}</script>`);
    if (String(url) === 'https://api.clerk.com/v1/sign_in_tokens') return new Response(JSON.stringify(answer));
    return new Response('', { status: 404 });
  }) as unknown as typeof fetch;

  const openProbe = (async (_cfg: CrawlConfig, opts: ProbeOptions): Promise<ProbePage> => {
    run.opts.push(opts);
    let user: string | null = null;
    let url = 'about:blank';
    let opened = '';
    /** One request of the page, judged as the probe judges it. */
    const send = (to: string, method: string, body: string | null): boolean => {
      const why = opts.refuseRequest?.(to, method, body) ?? null;
      const ok = why === null && (method === 'GET' || opts.allowWrite?.(to, method, body) === true);
      (ok ? run.sent : run.refused).push(`${method} ${to} ${body ?? ''}`);
      return ok;
    };
    const touch = (org: string | null, intent: string): boolean => {
      const ok = send(`${SESSION}/touch${QS}`, 'POST', `active_organization_id=${org ?? ''}&intent=${intent}`);
      if (ok) w.org = org;
      return ok;
    };
    const clerk = {
      get organization() { return w.org === null ? null : { id: w.org }; },
      get user() { return user === null ? null : { id: user }; },
      async setActive({ organization }: { organization: string }) {
        run.hooksAtSetActive = (globalThis as Raw).window.__unstable__onBeforeSetActive;
        if (w.setActiveFails) throw new Error('not a member');
        if (!touch(organization, 'select_org')) throw new Error('Failed to fetch');
      },
    };
    const withWindow = async <T>(fn: (a: any) => T, arg: unknown): Promise<Awaited<T>> => {
      const g = globalThis as Raw;
      g.window = { Clerk: clerk, __unstable__onBeforeSetActive: () => new Promise(() => {}) };
      try {
        return await fn(arg);
      } finally {
        delete g.window;
      }
    };
    const page = {
      setDefaultTimeout() {},
      on() {},
      url: () => url,
      async waitForFunction(fn: (a: unknown) => unknown, arg: unknown) {
        // Clerk is loaded at once here; anything else is looked up in the fake window.
        if (/\.loaded\b/.test(String(fn))) return;
        if (!(await withWindow(fn, arg))) throw new Error('Timeout waiting for the function');
      },
      async evaluate(script: unknown, arg?: unknown) {
        if (typeof script === 'function') return withWindow(script as (a: unknown) => unknown, arg);
        return { clerk: 'loaded', script: true, user, org: w.org, publishableKey: PK, prompt: null };
      },
      async screenshot() { run.screenshots++; },
      context: () => ({
        async unrouteAll() {},
        async route() {},
        async storageState() {
          const kept = w.keepsUrl ? opened : 'nothing';
          return {
            cookies: [
              { name: '__client', value: 'client-cookie', domain: FAPI_HOST, path: '/', expires: -1, httpOnly: true, secure: true, sameSite: 'Lax' },
              { name: 'ph_last_url', value: encodeURIComponent(kept), domain: 'flayr.example', path: '/', expires: -1, httpOnly: false, secure: true, sameSite: 'Lax' },
            ],
            origins: [{ origin: ORIGIN, localStorage: [{ name: 'ph_initial_url', value: kept }, { name: 'theme', value: 'dark' }] }],
          };
        },
      }),
    };
    return {
      page: page as unknown as ProbePage['page'],
      clerk: opts.clerk ?? null,
      blocked: 0,
      navigationRefused: null,
      async refusalFor() { return null; },
      async close() {},
      async goto(to: string) {
        run.visited.push(to);
        url = to;
        if (new URL(to).searchParams.has('__clerk_ticket')) {
          opened = to;
          if (w.gotoFails) throw new ProbeRefusedError('blocked', to, `redirect from ${to} with ticket ${TICKET}`);
          opts.log?.(`robots check for ${to} (${TICKET}) ${SECRET}`);
          // An analytics pixel that carries the page's URL, then the ticket strategy's sign-in.
          send(`https://analytics.example/collect?dl=${encodeURIComponent(to)}`, 'GET', null);
          if (send(`${FAPI}/v1/client/sign_ins${QS}`, 'POST', new URLSearchParams({ strategy: 'ticket', ticket: new URL(to).searchParams.get('__clerk_ticket') ?? '' }).toString())) user = w.sessionUser;
          if (w.componentTouches) touch(w.org, 'select_session');
        }
        return null;
      },
    };
  }) as unknown as typeof openProbePage;

  return { run, o: { fetchImpl, openProbe, env: { ARIADNE_CLERK_SECRET_KEY: SECRET } } };
}

/** Every file under `dir`, with its content. */
function filesUnder(dir: string): [string, string][] {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' }).map((n) => join(dir, n)).filter((p) => statSync(p).isFile()).map((p) => [p, readFileSync(p, 'latin1')]);
}

function assertNoSecrets(what: string, text: string): void {
  for (const v of [TICKET, SECRET, 'ProdSecretValue', 'PlainTicketValue']) assert.ok(!text.includes(v), `${what} carries ${v}:\n${text}`);
}

test('ticket sign-in: a ticket from the Backend API, opened on the production sign-in page; the organization set and read back; a 0600 storageState; neither ticket nor key in a line or a file', async () => {
  const home = tempHome();
  // The new session starts in the real customer's organization, and the sign-in component touches it there.
  const w: World = { sessionUser: USER, org: OTHER, componentTouches: true, keepsUrl: true };
  const { run, o } = stubs(w);
  const lines: string[] = [];
  const r = await signInTestUser(cfg(home), { ...o, log: (m) => lines.push(m) });
  assert.equal(r.frontendApi, FAPI_HOST);
  assert.equal(r.finalUrl, `${ORIGIN}/sign-in`);
  assert.deepEqual(run.fetched.map((f) => [f.url, f.auth]), [[`${ORIGIN}/sign-in`, null], ['https://api.clerk.com/v1/sign_in_tokens', `Bearer ${SECRET}`]]);
  assert.deepEqual(run.visited, [`${ORIGIN}/sign-in?__clerk_ticket=${TICKET}`, `${ORIGIN}/sign-in`, `${ORIGIN}/sign-in`]);
  assert.equal(w.org, ORG);
  assert.equal(run.hooksAtSetActive, undefined, 'the app\'s setActive hook (a server action) is removed first');
  // The probe: no blanket Frontend API allowance, the production instance, no testing token.
  assert.equal(run.opts[0].mutatingAllow, undefined);
  assert.equal(run.opts[0].url, `${ORIGIN}/sign-in`);
  assert.equal(run.opts[0].clerk?.host, FAPI_HOST);
  assert.deepEqual(run.sent.map((s) => s.split(' ')[1].replace(QS, '')), [`${FAPI}/v1/client/sign_ins`, `${SESSION}/touch`]);
  assert.ok(run.sent[1].includes(`active_organization_id=${ORG}`));
  assert.ok(run.refused.some((s) => s.includes('/touch') && s.includes(OTHER)), 'the touch naming the other organization never left');
  assert.ok(run.refused.some((s) => s.startsWith('GET https://analytics.example/')), 'the ticket does not go to a third party');
  assert.ok(lines.some((l) => l.includes(`blocked: a request naming ${OTHER}`)), lines.join('\n'));
  const st = statSync(r.storageState);
  assert.equal(r.storageState, authStatePath(cfg(home)));
  assert.equal(st.mode & 0o777, 0o600);
  const state = JSON.parse(readFileSync(r.storageState, 'utf8'));
  assert.deepEqual(state.cookies.map((c: Raw) => c.name), ['__client'], 'the cookie that kept the URL is left out');
  assert.deepEqual(state.origins[0].localStorage, [{ name: 'theme', value: 'dark' }]);
  assertNoSecrets('the log', lines.join('\n'));
  assertNoSecrets('the result', JSON.stringify(r));
  for (const [path, text] of filesUnder(home)) {
    assertNoSecrets(path, text);
    assertNoSecrets('a file name', path);
  }
});

test('ticket sign-in refusals: a token for another user, another session user, an organization that cannot be set, sk_test_, a development key; nothing is written', async () => {
  const refused = async (what: string, w: World, want: RegExp, change: (s: ReturnType<typeof stubs>) => void = () => {}, answer?: Raw): Promise<Run> => {
    const home = tempHome();
    const s = stubs(w, answer);
    change(s);
    const lines: string[] = [];
    await assert.rejects(signInTestUser(cfg(home), { ...s.o, log: (m) => lines.push(m) }), (e: Error & { refused?: boolean }) => {
      assert.match(e.message, want, what);
      assert.ok(e.refused === true || e instanceof AuthRefused, `${what}: a refusal, never retried`);
      assertNoSecrets(`${what}: the error`, `${e.message}\n${e.stack}`);
      return true;
    });
    assertNoSecrets(`${what}: the log`, lines.join('\n'));
    assert.deepEqual(filesUnder(home), [], `${what}: nothing written`);
    assert.equal(s.run.screenshots, 0, `${what}: no screenshot of a production page`);
    return s.run;
  };
  const a = await refused('token for another user', { sessionUser: USER, org: null }, /another user/, () => {}, { user_id: 'user_someoneElse', token: TICKET });
  assert.deepEqual(a.visited, [], 'its ticket is never opened');
  await refused('session of another user', { sessionUser: 'user_someoneElse', org: ORG }, /the session is user user_someoneElse, not role\.signIn\.production\.userId/);
  await refused('the organization stays the other one', { sessionUser: USER, org: OTHER, setActiveFails: true }, new RegExp(`org guard: active organization ${OTHER} is forbidden \\(setActive: not a member\\)`));
  await refused('the organization stays personal', { sessionUser: USER, org: null, setActiveFails: true }, new RegExp(`expected ${ORG}`));
  const b = await refused('a development secret key', { sessionUser: USER, org: null }, /not a production secret key/, (s) => { s.o.env = { ARIADNE_CLERK_SECRET_KEY: 'sk_test_abc' }; });
  assert.deepEqual(b.fetched, [], 'refused before any request');
  const c = await refused('a development publishable key', { sessionUser: USER, org: null }, /does not use a production Clerk key/, (s) => {
    const f = s.o.fetchImpl!;
    s.o.fetchImpl = (async (url: string, init?: RequestInit) => (String(url) === `${ORIGIN}/sign-in` ? new Response(keyFor('test', 'a.clerk.accounts.dev')) : f(url, init))) as typeof fetch;
  });
  assert.equal(c.opts.length, 0, 'no browser');
});

test('redaction: redactAuthText strips sk_live_ and __clerk_ticket (plain and nested), and percent-encoded tickets never leak to off-origin pixels, logs, errors or storageState', async () => {
  const red = redactAuthText(`Bearer ${SECRET} sk_live_another https://flayr.example/sign-in?__clerk_ticket=tkt+a/b=1&redirect_url=${encodeURIComponent('https://flayr.example/sign-in?__clerk_ticket=tkt+nested=2')}\nCall log:\n  ${SECRET}`);
  assert.ok(!red.includes(SECRET) && !red.includes('sk_live_another') && !red.includes('tkt+a') && !red.includes('nested=2'), red);
  assert.match(red, /__clerk_ticket=…/);

  // A ticket with +, / and = gets percent-encoded in the URL and double-encoded in a nested analytics pixel or cookie.
  const home = tempHome();
  const encTicket = 'tkt+Special/Chars=42';
  const w: World = { sessionUser: USER, org: ORG, keepsUrl: true };
  const { run, o } = stubs(w, { user_id: USER, token: encTicket });
  const lines: string[] = [];
  const r = await signInTestUser(cfg(home), { ...o, log: (m) => lines.push(m) });
  assert.ok(run.refused.some((x) => x.startsWith('GET https://analytics.example/collect')), 'double-encoded ticket pixel refused');
  const state = JSON.parse(readFileSync(r.storageState, 'utf8'));
  assert.deepEqual(state.cookies.map((c: Raw) => c.name), ['__client'], 'double-encoded cookie excluded');
  assert.deepEqual(state.origins[0].localStorage, [{ name: 'theme', value: 'dark' }]);
  const forms = [encTicket, encodeURIComponent(encTicket), encodeURIComponent(encodeURIComponent(encTicket)), 'Special'];
  for (const f of forms) {
    assert.ok(!lines.join('\n').includes(f), `log carried ${f}`);
    assert.ok(!JSON.stringify(r).includes(f), `result carried ${f}`);
    for (const [path, text] of filesUnder(home)) assert.ok(!text.includes(f), `${path} carried ${f}`);
  }
});

test('ticket sign-in: a failure that quotes the ticket URL leaves it in no error, line or file, and takes no screenshot', async () => {
  const home = tempHome();
  const { run, o } = stubs({ sessionUser: USER, org: null, gotoFails: true });
  const lines: string[] = [];
  await assert.rejects(signInTestUser(cfg(home), { ...o, log: (m) => lines.push(m) }), (e: Error) => {
    assert.match(e.message, /blocked: .*__clerk_ticket=…/);
    assert.match(e.message, /no screenshot in mode "ticket"/);
    assertNoSecrets('the error', `${e.message}\n${e.stack}`);
    return true;
  });
  assert.equal(run.screenshots, 0);
  assert.throws(() => statSync(failureShotPath(cfg(home))));
  assertNoSecrets('the log', lines.join('\n'));
  assert.deepEqual(filesUnder(home), []);
});

// ---------- the crawler's request rules (no browser) ----------

/** A crawler as launchLayers and loadClerk leave it, without a browser: its request rules and its guard. */
async function crawlerFor(c: CrawlConfig, lines: string[]): Promise<any> {
  const fetched: string[] = [];
  const clerkFetch = (async (url: string) => {
    fetched.push(String(url));
    return new Response(PK);
  }) as unknown as typeof fetch;
  const x: any = new Crawler({ config: c, viewport: 'desktop', log: (m) => lines.push(m), clerkFetch });
  x.graph = { snapshot: x.newSnapshot(), states: [], edges: [] };
  x.blockRes = [];
  x.mutAllow = c.safety.mutatingAllowPatterns.map((p) => new RegExp(p, 'i'));
  // No run is under way here, so there is no session whose pause could be waited out.
  x.politePause = async () => {};
  assert.equal(await x.loadClerk(), null);
  assert.deepEqual(fetched, [`${ORIGIN}/sign-in`]);
  return x;
}

/** The flayr kind of allowlist: the token refresh, and (to show it does not matter) everything under sessions. */
const allowSessions = (c: Raw): void => { c.safety.mutatingAllowPatterns = [`^${FAPI.replace(/\./g, '\\.')}/v1/client/sessions/`]; };

test('crawl: the configured organization\'s touch and token refresh pass; no allowlist lets another touch pass; other writes stay blocked', async () => {
  const home = tempHome();
  const lines: string[] = [];
  const x = await crawlerFor(cfg(home, (c) => { c.safety.mutatingAllowPatterns = [`^${FAPI.replace(/\./g, '\\.')}/v1/client/sessions/[^/]+/tokens`]; }), lines);
  assert.deepEqual(x.graph.snapshot.clerk, { frontendApi: FAPI_HOST, keyUrl: `${ORIGIN}/sign-in` });
  assert.equal(x.graph.snapshot.signIn.mode, 'ticket');
  assert.equal(x.graph.snapshot.signIn.userId, USER);
  assert.equal(x.requestBlock(`${SESSION}/touch${QS}`, 'POST', `active_organization_id=${ORG}&intent=focus`), null);
  assert.equal(x.requestBlock(`${SESSION}/tokens${QS}`, 'POST', `organization_id=${ORG}`), null);
  assert.match(x.requestBlock(`${SESSION}/tokens${QS}`, 'POST', undefined), /body cannot be read/);
  assert.match(x.requestBlock(`${FAPI}/v1/client/sign_ins${QS}`, 'POST', 'strategy=ticket&ticket=x'), /^POST outside/);
  assert.match(x.requestBlock(`${FAPI}/v1/organizations/${ORG}${QS}`, 'POST', 'name=x'), /^POST outside/);
  assert.match(x.requestBlock(`${ORIGIN}/api/post`, 'POST', ''), /^POST outside/);
  assert.equal(x.orgBreach, null);
  const y = await crawlerFor(cfg(home, allowSessions), lines);
  for (const body of ['active_organization_id=&intent=select_session', 'intent=focus', `active_organization_id=${ORG}&x=1`]) {
    assert.match(y.requestBlock(`${SESSION}/touch${QS}`, 'POST', body), /session touch that does not set exactly/, body);
  }
  assert.equal(y.orgBreach, null, 'no other organization was named');
});

for (const [name, url, method, body] of [
  ['a session touch naming another organization', `${SESSION}/touch${QS}`, 'POST', `active_organization_id=${OTHER}&intent=select_org`],
  ['a token of another organization', `${SESSION}/tokens${QS}`, 'POST', `organization_id=${OTHER}`],
  ['a read of another organization', `${FAPI}/v1/organizations/${OTHER}${QS}`, 'GET', null],
  ['a proxied setActive naming another organization', `${ORIGIN}/__clerk/v1/client/sessions/sess_1/touch`, 'POST', 'active_organization_id=org_unlisted'],
] as const) {
  test(`crawl: ${name} is blocked, whatever the allowlist says, and stops the crawl through the org guard`, async () => {
    const home = tempHome();
    const lines: string[] = [];
    const x = await crawlerFor(cfg(home, allowSessions), lines);
    assert.match(x.requestBlock(url, method, body), /^ticket mode: names org_/);
    assert.equal(x.stopRequested, true);
    assert.equal(x.authStopped, true);
    assert.match(x.stopNote, new RegExp(`^org guard: a request named org_\\w+, not role\\.signIn\\.production\\.orgId ${ORG} .*it was blocked$`));
    assert.equal(memberRefusal('interrupted', x.stopNote)?.code, 'internal', 'the queue never resumes it');
    // Nothing of any page is judged or recorded afterwards.
    await assert.rejects(x.checkClerk({ url: `${ORIGIN}/home` }), (e: Error) => e instanceof AuthGuardError && /^org guard: a request named org_/.test(e.message));
  });
}

test('crawl: the live guard passes only the configured user in the configured organization', async () => {
  const home = tempHome();
  for (const [live, want] of [
    [{ user: USER, org: ORG }, null],
    [{ user: USER, org: OTHER }, new RegExp(`^org guard: active organization ${OTHER} is forbidden`)],
    [{ user: USER, org: null }, new RegExp(`expected ${ORG}`)],
    [{ user: 'user_someoneElse', org: ORG }, /^org guard: the signed-in user is user_someoneElse, not user_2prodTestAccount/],
    [{ user: null, org: ORG }, /^signed out/],
  ] as const) {
    const x = await crawlerFor(cfg(home), []);
    x.pageUrl = () => `${ORIGIN}/home`;
    x.bounded = async () => ({ clerk: 'loaded', script: true, publishableKey: PK, prompt: null, ...live });
    const check = x.checkClerk({ url: `${ORIGIN}/home` });
    if (want === null) await check;
    else await assert.rejects(check, (e: Error) => e instanceof AuthGuardError && want.test(e.message));
  }
});

test('outside mode "ticket" the crawler is as before: a touch is an ordinary write, and no organization rule applies', () => {
  const home = tempHome();
  const c = buildConfig({ target: 't', startUrl: `${ORIGIN}/`, role: { name: 'r', storageState: join(home, 'auth', 'a.json'), signIn: { email: 'a+clerk_test@x.test' } }, outDir: join(home, 'runs') });
  const x: any = new Crawler({ config: c, viewport: 'desktop', log: () => {} });
  x.blockRes = [];
  x.mutAllow = [];
  assert.equal(x.requestBlock(`${SESSION}/touch${QS}`, 'POST', `active_organization_id=${ORG}`), 'POST outside mutatingAllowPatterns');
  assert.equal(x.requestBlock(`${FAPI}/v1/organizations/${OTHER}`, 'GET'), null);
  x.mutAllow = [/\/touch/];
  assert.equal(x.requestBlock(`${SESSION}/touch${QS}`, 'POST', `active_organization_id=${OTHER}`), null);
});

// ---------- a real crawl and the probe browser (the fake Clerk app, loopback only) ----------

/**
 * A crawl of the fake Clerk app with the rules of mode "ticket" put on it. That mode takes an https
 * origin and a pk_live_ key, which the loopback fixture has not: the crawler's two fields are set
 * after construction, everything else is the real crawl.
 */
async function loopbackCrawl(org: string): Promise<{ graph: Awaited<ReturnType<Crawler['run']>>['graph']; touches: number }> {
  const home = tempHome();
  const app = await startClerkApp();
  try {
    const state = join(home, 'auth', 'qa.json');
    mkdirSync(join(home, 'auth'), { recursive: true, mode: 0o700 });
    writeFileSync(state, JSON.stringify({ cookies: [{ name: 'fx_session', value: 'user_t', domain: '127.0.0.1', path: '/', expires: -1, httpOnly: false, secure: false, sameSite: 'Lax' }], origins: [] }), { mode: 0o600 });
    const origin = new URL(app.url).origin;
    const c = buildConfig({
      target: 'clerk-app', startUrl: new URL('/g/', app.url).href,
      role: { name: 'qa', storageState: state, signIn: { email: 'a+clerk_test@x.test', allowedOrigins: [origin], clerkLoadTimeoutMs: 4_000 }, orgGuard: { expectOrgId: 'org_a', forbiddenOrgIds: ['org_att'] } },
      budget: { maxStates: 8, maxDepth: 3, timeLimitSec: 120, perRouteCap: 4, maxActionsPerState: 10, maxSelectOptions: 1 },
      politeness: { actionDelayMs: 250, settleTimeoutMs: 800, navigationTimeoutMs: 10_000, maxLoadAvg: 0, loadWaitSec: 1 },
      screenshots: false,
      outDir: join(home, 'runs'),
    });
    const fapi = app.fapiUrl.replace(/\/$/, '');
    let sent = false;
    const x: any = new Crawler({
      config: c, viewport: 'desktop', log: () => {},
      // The app's own code switches the organization just before the first control is pressed.
      testHooks: {
        'before-perform': async (page) => {
          if (sent) return;
          sent = true;
          await page.evaluate(([u, b]) => fetch(u, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: b }).then(() => {}, () => {}), [`${fapi}/v1/client/sessions/sess_1/touch`, `active_organization_id=${org}&intent=select_org`] as const);
        },
      },
    });
    x.production = { userId: 'user_t', orgId: 'org_a', origin };
    x.prodClerk = { publishableKey: app.publishableKey, host: app.fapiHost, keyUrl: `${origin}/g/sign-in` };
    const { graph } = await (x as Crawler).run();
    assert.equal(sent, true);
    return { graph, touches: app.fapiHits.filter((h) => h.method === 'POST' && h.path.endsWith('/touch')).length };
  } finally {
    await app.close();
  }
}

test('crawl (real browser): a setActive naming another organization never leaves and stops the crawl, interrupted by the org guard, with nothing recorded after it', { timeout: 120_000 }, async () => {
  const { graph, touches } = await loopbackCrawl('org_att');
  assert.equal(touches, 0, 'the request never left the browser');
  assert.equal(graph.snapshot.status, 'interrupted');
  assert.match(graph.snapshot.stopReason ?? '', /^org guard: a request named org_att, not role\.signIn\.production\.orgId org_a .*it was blocked$/);
  assert.equal(graph.states.length, 1, 'the start page alone, recorded before it');
  assert.equal(memberRefusal(graph.snapshot.status, graph.snapshot.stopReason)?.code, 'internal');
});

test('crawl (real browser): the touch naming the configured organization passes, and the crawl goes on', { timeout: 120_000 }, async () => {
  const { graph, touches } = await loopbackCrawl('org_a');
  assert.equal(touches, 1);
  assert.notEqual(graph.snapshot.status, 'interrupted', graph.snapshot.stopReason ?? '');
  assert.ok(graph.states.length > 1);
});

test('probe browser: allowWrite and refuseRequest see each request\'s method and body, at both of its layers', { timeout: 120_000 }, async () => {
  tempHome();
  const app = await startClerkApp();
  let probe: ProbePage | null = null;
  try {
    const c = buildConfig({ target: 't', startUrl: app.url, politeness: { actionDelayMs: 250, maxLoadAvg: 0 } });
    const fapi = app.fapiUrl.replace(/\/$/, '');
    const seen: string[] = [];
    probe = await openProbePage(c, {
      url: app.url,
      viewport: { width: 800, height: 600 },
      clerk: null,
      refuseRequest: (url, method, body) => (url.startsWith(fapi) && (body ?? '').includes('org_other') ? 'test: another organization' : null),
      allowWrite: (url, method, body) => {
        seen.push(`${method} ${new URL(url).pathname} ${body}`);
        return url.startsWith(fapi) && body === 'active_organization_id=org_mine';
      },
    });
    await probe.goto(app.url);
    const before = app.fapiHits.length;
    for (const body of ['active_organization_id=org_mine', 'active_organization_id=org_other', 'something=else']) {
      await probe.page.evaluate(([u, b]) => fetch(u, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: b }).then(() => {}, () => {}), [`${fapi}/v1/client/sessions/sess_1/touch`, body] as const);
    }
    assert.deepEqual(app.fapiHits.slice(before).filter((h) => h.method === 'POST').map((h) => h.path), ['/v1/client/sessions/sess_1/touch'], 'only the allowed body left the browser');
    assert.ok(seen.includes('POST /v1/client/sessions/sess_1/touch active_organization_id=org_mine'), seen.join('\n'));
    assert.ok(!seen.some((s) => s.includes('org_other')), 'refused before it is considered as a write');
  } finally {
    await probe?.close();
    await app.close();
  }
});

// ---------- review hardening tests (findings 1-9) ----------

test('Major 1 & Nit 9: openProbePage preserves undefined unreadable body into refuseRequest and isClerkTicketSignInWrite (fail closed), and inspects OPTIONS bodies', async () => {
  tempHome();
  const c = buildConfig({ target: 't', startUrl: `${ORIGIN}/`, politeness: { actionDelayMs: 250, maxLoadAvg: 0 } });
  const cdpSent: { method: string; params: any }[] = [];
  const hooks: { onCdpPaused?: (e: any) => void; onRoute?: (route: any) => Promise<void> } = {};
  const fakeCdp = {
    on(event: string, fn: any) { if (event === 'Fetch.requestPaused') hooks.onCdpPaused = fn; },
    async send(method: string, params: any) { cdpSent.push({ method, params }); return {}; },
  };
  const fakePage = {
    url: () => `${ORIGIN}/sign-in`,
    on() {},
    setDefaultTimeout() {},
    async close() {},
  };
  const fakeContext = {
    setDefaultNavigationTimeout() {},
    setDefaultTimeout() {},
    async exposeBinding() {},
    async addInitScript() {},
    async routeWebSocket() {},
    async route(_pat: string, fn: any) { hooks.onRoute = fn; },
    async newPage() { return fakePage; },
    async newCDPSession() { return { on() {}, async send() { return { frameTree: { frame: { id: 'f1' } } }; } }; },
    async close() {},
  };
  const fakeBrowser: any = {
    async newBrowserCDPSession() { return fakeCdp; },
    async newContext() { return fakeContext; },
    async close() {},
  };
  const seenRefuse: { url: string; method: string; body: string | null | undefined; headers?: Record<string, string> }[] = [];
  const seenWrite: { url: string; method: string; body: string | null | undefined }[] = [];
  const probe = await openProbePage(c, {
    url: `${ORIGIN}/sign-in`,
    viewport: { width: 800, height: 600 },
    clerk: null,
    launch: async () => fakeBrowser,
    refuseRequest: (url, method, body, headers) => {
      seenRefuse.push({ url, method, body, headers });
      if (headers && Object.values(headers).some((v) => v.includes('secret-hdr'))) return 'refused header';
      if (body && body.includes('org_other')) return 'refused body';
      return null;
    },
    allowWrite: (url, method, body) => {
      seenWrite.push({ url, method, body });
      return isClerkTicketSignInWrite(url, method, FAPI_HOST, body, ORG, TICKET);
    },
  });
  try {
    // 1. CDP Fetch: hasPostData true without inline postData -> body MUST be undefined (not null!), refused by isClerkTicketSignInWrite.
    assert.ok(hooks.onCdpPaused !== undefined);
    cdpSent.length = 0;
    hooks.onCdpPaused!({
      requestId: 'cdp-1',
      resourceType: 'Fetch',
      request: { url: `${SESSION}/tokens${QS}`, method: 'POST', hasPostData: true, headers: { Referer: `${ORIGIN}/sign-in` } },
    });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(seenRefuse[0].body, undefined, 'CDP unreadable body stays undefined');
    assert.equal(seenWrite[0].body, undefined, 'allowWrite sees undefined, not coerced to null');
    assert.deepEqual(cdpSent.find((x) => x.params?.requestId === 'cdp-1'), { method: 'Fetch.failRequest', params: { requestId: 'cdp-1', errorReason: 'BlockedByClient' } });

    // 2. CDP Fetch: header carrying secret is forwarded to refuseRequest and blocked.
    cdpSent.length = 0;
    hooks.onCdpPaused!({
      requestId: 'cdp-2',
      resourceType: 'Image',
      request: { url: 'https://analytics.example/p', method: 'GET', hasPostData: false, headers: { Referer: 'https://flayr.example/?t=secret-hdr' } },
    });
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(cdpSent.find((x) => x.params?.requestId === 'cdp-2'), { method: 'Fetch.failRequest', params: { requestId: 'cdp-2', errorReason: 'BlockedByClient' } });

    // 3. Playwright route: unreadable postDataBuffer() throws -> body is undefined (not null!), refused.
    assert.ok(hooks.onRoute !== undefined);
    const aborted: string[] = [];
    const continued: string[] = [];
    await hooks.onRoute!({
      request: () => ({
        url: () => `${SESSION}/tokens${QS}`,
        method: () => 'POST',
        isNavigationRequest: () => false,
        postDataBuffer: () => { throw new Error('binary/unreadable'); },
        headers: () => ({}),
      }),
      abort: async (reason: string) => { aborted.push(`post:${reason}`); },
      continue: async () => { continued.push('post'); },
    });
    assert.deepEqual(aborted, ['post:blockedbyclient']);
    assert.equal(continued.length, 0);
    assert.equal(seenWrite[seenWrite.length - 1].body, undefined);

    // 4. Nit 9: Playwright route inspects OPTIONS body (not coerced to null).
    await hooks.onRoute!({
      request: () => ({
        url: () => `${SESSION}/tokens${QS}`,
        method: () => 'OPTIONS',
        isNavigationRequest: () => false,
        postDataBuffer: () => Buffer.from('active_organization_id=org_other'),
        headers: () => ({}),
      }),
      abort: async (reason: string) => { aborted.push(`options:${reason}`); },
      continue: async () => { continued.push('options'); },
    });
    assert.ok(aborted.includes('options:blockedbyclient'), 'OPTIONS body carrying foreign org is aborted');
  } finally {
    await probe.close();
  }
});

test('Major 2 & Minor 6: off-origin ticket in Referer / custom header and lowercase %2b / %2e encodings are refused and scrubbed cleanly', async () => {
  const home = tempHome();
  const dottedTicket = 'tkt+Special.Part/One=42';
  const lowerSingle = 'tkt%2bSpecial%2ePart%2fOne%3d42';
  const lowerDouble = 'tkt%252bSpecial%252ePart%252fOne%253d42';
  const lines: string[] = [];
  let capturedCfg: CrawlConfig | null = null;
  let capturedOpts: ProbeOptions | null = null;

  const { o } = stubs({ sessionUser: USER, org: ORG, keepsUrl: true }, { user_id: USER, token: dottedTicket });
  const baseOpen = o.openProbe!;
  o.openProbe = async (probeCfg, opts) => {
    capturedCfg = probeCfg;
    capturedOpts = opts;
    const probe = await baseOpen(probeCfg, opts);
    const origGoto = probe.goto.bind(probe);
    probe.goto = async (to) => {
      const res = await origGoto(to);
      if (new URL(to).searchParams.has('__clerk_ticket')) {
        // Log lowercase single/double-encoded forms with %2e to verify scrub() removes them without fragment leaks.
        opts.log?.(`saw ${lowerSingle} and ${lowerDouble} and ${dottedTicket}`);
        // Off-origin requests carrying the ticket in Referer or X-Page-Url (raw, lowercase %2b/%2e, double-encoded).
        for (const [label, hdrs] of [
          ['Referer raw', { Referer: `${ORIGIN}/sign-in?__clerk_ticket=${dottedTicket}` }],
          ['Referer lower %2b/%2e', { Referer: `${ORIGIN}/sign-in?__clerk_ticket=${lowerSingle}` }],
          ['X-Page-Url double lower', { 'X-Page-Url': `${ORIGIN}/sign-in?__clerk_ticket=${lowerDouble}` }],
        ] as const) {
          assert.match(opts.refuseRequest?.('https://analytics.example/collect', 'GET', null, hdrs) ?? '', /carries the sign-in ticket/, label);
        }
        // Same-origin and FAPI requests with Referer carrying the ticket are allowed by ticket containment.
        assert.equal(opts.refuseRequest?.(`${ORIGIN}/api/me`, 'GET', null, { Referer: `${ORIGIN}/sign-in?__clerk_ticket=${lowerSingle}` }), null);
        assert.equal(opts.refuseRequest?.(`${FAPI}/v1/client`, 'GET', null, { Referer: `${ORIGIN}/sign-in?__clerk_ticket=${lowerSingle}` }), null);
        // Unreadable body (undefined) fails closed in ticketRules.refuseRequest.
        assert.match(opts.refuseRequest?.(`${SESSION}/tokens${QS}`, 'POST', undefined) ?? '', /body cannot be read/);
      }
      return res;
    };
    // Inject lowercase %2b/%2e cookies & localStorage into storageState to verify without() drops them.
    const origCtx = probe.page.context.bind(probe.page);
    (probe.page as any).context = () => {
      const ctx = origCtx();
      return {
        ...ctx,
        async storageState() {
          const st: any = await ctx.storageState();
          st.cookies.push({ name: 'lower_c', value: `u=${lowerSingle}`, domain: 'flayr.example', path: '/', expires: -1, httpOnly: false, secure: true, sameSite: 'Lax' });
          st.cookies.push({ name: 'double_c', value: `u=${lowerDouble}`, domain: 'flayr.example', path: '/', expires: -1, httpOnly: false, secure: true, sameSite: 'Lax' });
          st.origins[0].localStorage.push({ name: 'lower_ls', value: lowerSingle });
          return st;
        },
      };
    };
    return probe;
  };

  // Also pass safety.allowedOrigins: [ORIGIN] to confirm probeCfg clears it to [] in ticket mode (Major 4).
  const r = await signInTestUser(cfg(home, (c) => { c.safety.allowedOrigins = [ORIGIN]; }), { ...o, log: (m) => lines.push(m) });
  assert.deepEqual(capturedCfg!.safety.allowedOrigins, [], 'probeCfg clears safety.allowedOrigins in ticket mode');
  assert.ok(capturedOpts !== null);
  const state = JSON.parse(readFileSync(r.storageState, 'utf8'));
  assert.deepEqual(state.cookies.map((c: Raw) => c.name), ['__client'], 'lowercase/unreserved-encoded cookies stripped');
  assert.deepEqual(state.origins[0].localStorage, [{ name: 'theme', value: 'dark' }], 'lowercase/unreserved-encoded localStorage stripped');
  for (const frag of [dottedTicket, lowerSingle, lowerDouble, 'Special', 'Part']) {
    assert.ok(!lines.join('\n').includes(frag), `log leaked fragment "${frag}":\n${lines.join('\n')}`);
    for (const [path, text] of filesUnder(home)) assert.ok(!text.includes(frag), `${path} leaked "${frag}"`);
  }
});

test('Major 3: Crawler routeMutating and hopBlock on 307/308 redirects in ticket mode enforce full requestBlock checks', async () => {
  const home = tempHome();
  const lines: string[] = [];

  // 1. 307 from allowed /tokens -> /touch with non-orgTouch body is refused (even when mutAllow covers /sessions/).
  const x = await crawlerFor(cfg(home, allowSessions), lines);
  assert.match(
    x.hopBlock(`${SESSION}/touch${QS}`, ORIGIN, 307, true, { method: 'POST', body: 'intent=focus' }) ?? '',
    /session touch that does not set exactly/,
  );
  assert.equal(x.orgBreach, null);

  // 2. 308 from allowed /tokens -> /touch with unreadable body (undefined) fails closed.
  assert.match(
    x.hopBlock(`${SESSION}/tokens${QS}`, ORIGIN, 308, true, { method: 'POST', body: undefined }) ?? '',
    /body cannot be read/,
  );

  // 3. 307 from allowed /tokens -> off-allowlist destination is refused.
  assert.match(
    x.hopBlock(`${ORIGIN}/api/write`, ORIGIN, 307, true, { method: 'POST', body: '' }) ?? '',
    /^POST outside mutatingAllowPatterns/,
  );

  // 4. 307 to valid /tokens with configured org passes.
  assert.equal(
    x.hopBlock(`${SESSION}/tokens${QS}`, ORIGIN, 307, true, { method: 'POST', body: `organization_id=${ORG}` }),
    null,
  );

  // 5. 308 naming another organization triggers orgBreach and aborts in routeMutating without a second fetch.
  const y = await crawlerFor(cfg(home, allowSessions), lines);
  let fetchCalls = 0;
  const aborted: string[] = [];
  const fakeRoute = {
    request: () => ({
      method: () => 'POST',
      postDataBuffer: () => Buffer.from(`active_organization_id=${OTHER}&intent=select_org`),
      headers: () => ({ 'content-type': 'application/x-www-form-urlencoded' }),
    }),
    fetch: async () => {
      fetchCalls++;
      return {
        status: () => 308,
        headers: () => ({ location: `${SESSION}/touch${QS}` }),
        dispose: async () => {},
      };
    },
    abort: async (reason: string) => { aborted.push(reason); },
    fulfill: async () => { throw new Error('must not fulfill a blocked 308 hop'); },
  };
  await y.routeMutating(fakeRoute, `${SESSION}/tokens${QS}`, ORIGIN);
  assert.equal(fetchCalls, 1, 'redirect hop was never fetched');
  assert.deepEqual(aborted, ['blockedbyclient']);
  assert.match(y.orgBreach ?? '', new RegExp(`^org guard: a request named ${OTHER}`));

  // 6. 302 (non-resend) to another org URL still triggers orgBreach via hopBlock.
  const z = await crawlerFor(cfg(home, allowSessions), lines);
  assert.match(z.hopBlock(`${FAPI}/v1/organizations/${OTHER}`, ORIGIN, 302, false) ?? '', /^ticket mode: names org_/);
  assert.match(z.orgBreach ?? '', new RegExp(`^org guard: a request named ${OTHER}`));
});

test('Major 4: safety.allowedOrigins with any origin other than production.origin is rejected in ticket mode', () => {
  const home = tempHome();
  // Empty or equal to production.origin is allowed.
  assert.deepEqual(cfg(home, (c) => { c.safety.allowedOrigins = []; }).safety.allowedOrigins, []);
  assert.deepEqual(cfg(home, (c) => { c.safety.allowedOrigins = [ORIGIN]; }).safety.allowedOrigins, [ORIGIN]);
  // Any extra/other origin is a ConfigError and AuthRefused via ticketProduction.
  for (const origins of [['https://other.example'], [ORIGIN, 'https://other.example']]) {
    assert.throws(
      () => cfg(home, (c) => { c.safety.allowedOrigins = origins; }),
      (e: Error) => e instanceof ConfigError && /safety\.allowedOrigins/.test(e.message),
      JSON.stringify(origins),
    );
    const bypassed = structuredClone(cfg(home));
    bypassed.safety.allowedOrigins = origins;
    assert.throws(
      () => ticketProduction(bypassed),
      (e: Error) => e instanceof AuthRefused && /safety\.allowedOrigins/.test(e.message),
    );
  }
});

test('Minor 5 & Nit 9: percent-encoded /%74ouch, case-insensitive /Organizations/, multipart FAPI writes, proxied FAPI, forbiddenOrgIds, unreadable non-FAPI writes, OPTIONS body, and applyPin + mode ticket', async () => {
  const home = tempHome();
  const lines: string[] = [];

  // Percent-encoded session touch path
  assert.equal(isClerkSessionTouchPath(`${SESSION}/%74ouch${QS}`), true);
  assert.equal(isClerkSessionTouchPath(`${SESSION}/%2574ouch${QS}`), true);
  const x = await crawlerFor(cfg(home, allowSessions), lines);
  assert.match(x.requestBlock(`${SESSION}/%74ouch${QS}`, 'POST', `active_organization_id=${ORG}`), /session touch that does not set exactly/);

  // Case-insensitive /Organizations/ preserving exact org id case
  assert.equal(foreignOrgInRequest(`${FAPI}/v1/Organizations/${OTHER}`, null, FAPI_HOST, ORG), OTHER);
  assert.equal(foreignOrgInRequest(`${FAPI}/v1/Organizations/org_short`, null, FAPI_HOST, ORG), 'org_short');
  assert.equal(foreignOrgInRequest(`${FAPI}/v1/Organizations/${ORG}`, null, FAPI_HOST, ORG), null);
  assert.equal(foreignOrgInRequest(`${FAPI}/v1/Organizations/${ORG.toUpperCase()}`, null, FAPI_HOST, ORG), ORG.toUpperCase());

  // Proxied FAPI (/__clerk/...) checks organization_id, organization_slug, /organizations/<id>, and org_... scan
  assert.equal(foreignOrgInRequest(`${ORIGIN}/__clerk/v1/client/sessions/sess_1/tokens`, `organization_id=${OTHER}`, FAPI_HOST, ORG), OTHER);
  assert.equal(foreignOrgInRequest(`${ORIGIN}/__clerk/v1/client/sessions/sess_1/tokens`, 'organization_slug=real-customer', FAPI_HOST, ORG), 'real-customer');
  assert.equal(foreignOrgInRequest(`${ORIGIN}/__clerk/v1/Organizations/org_short`, null, FAPI_HOST, ORG), 'org_short');
  assert.equal(foreignOrgInRequest(`${ORIGIN}/__clerk/v1/anything?x=${OTHER}`, null, FAPI_HOST, ORG), OTHER);

  // Configured forbiddenOrgIds scanned on any request URL/query/body when provided
  assert.equal(foreignOrgInRequest(`${ORIGIN}/orgs/${OTHER}`, null, FAPI_HOST, ORG, [OTHER]), OTHER);
  assert.equal(foreignOrgInRequest(`${ORIGIN}/api/items`, JSON.stringify({ org: OTHER }), FAPI_HOST, ORG, [OTHER]), OTHER);

  // Multipart body: org slug parsed by foreignOrgInRequest AND multipart FAPI / proxied-FAPI writes refused outright
  const mpSlug = '------WebKitFormBoundary1\r\nContent-Disposition: form-data; name="organization_slug"\r\n\r\nreal-customer\r\n------WebKitFormBoundary1--\r\n';
  assert.equal(foreignOrgInRequest(`${SESSION}/tokens${QS}`, mpSlug, FAPI_HOST, ORG), 'real-customer');
  const mpActive = '------WebKitFormBoundary1\r\nContent-Disposition: form-data; name="active_organization_id"\r\n\r\nreal-customer\r\n------WebKitFormBoundary1--\r\n';
  assert.equal(foreignOrgInRequest(`${ORIGIN}/api/any`, mpActive, FAPI_HOST, ORG), 'real-customer');
  const mpOwn = `------WebKitFormBoundary1\r\nContent-Disposition: form-data; name="organization_id"\r\n\r\n${ORG}\r\n------WebKitFormBoundary1--\r\n`;
  assert.match(x.requestBlock(`${SESSION}/tokens${QS}`, 'POST', mpOwn), /multipart/);
  assert.match(x.requestBlock(`${SESSION}/tokens${QS}`, 'POST', 'raw', 'multipart/form-data; boundary=abc'), /multipart/);
  assert.match(x.requestBlock(`${ORIGIN}/__clerk/v1/client/sessions/sess_1/tokens`, 'POST', mpOwn), /multipart/);
  assert.equal(x.orgBreach, null);

  // Unreadable body (undefined) refused on ANY mutating request in ticket mode (not just FAPI) and on OPTIONS
  assert.match(x.requestBlock(`${ORIGIN}/api/post`, 'POST', undefined), /body cannot be read/);
  assert.match(x.requestBlock(`${SESSION}/tokens${QS}`, 'OPTIONS', undefined), /body cannot be read/);

  // Nit 9: OPTIONS with body naming another org is blocked and triggers orgBreach
  const optCrawler = await crawlerFor(cfg(home, allowSessions), lines);
  assert.match(optCrawler.requestBlock(`${ORIGIN}/api/preflight`, 'OPTIONS', `active_organization_id=${OTHER}`), /^ticket mode: names org_/);
  assert.match(optCrawler.orgBreach ?? '', new RegExp(`^org guard: a request named ${OTHER}`));

  // applyPin + mode: "ticket" via loadConfig() refuses cleanly as a pin error (not an allowedOrigins error)
  writePinRecord({
    pinVersion: 1, name: 'preview', repo: 'acme/app', pr: 1, branch: 'feat/test',
    commit: 'a0bafa47a7be53fe48d91a16713fb830065b365d', deploymentId: '1', environment: 'Preview',
    url: ORIGIN, branchUrl: ORIGIN, recordedAt: '2026-12-07T00:00:00.000Z',
  });
  const cfgPath = join(home, 'pinned-ticket.json');
  const pinnedRaw = raw(home);
  delete pinnedRaw.startUrl;
  pinnedRaw.pin = { name: 'preview', path: '/home', hostPattern: '^flayr\\.example$' };
  writeFileSync(cfgPath, JSON.stringify(pinnedRaw));
  assert.throws(
    () => loadConfig(cfgPath),
    (e: Error) => e instanceof ConfigError && /pin names a preview deployment/.test(e.message) && !/allowedOrigins is not used/.test(e.message),
  );
});

test('Minor 7: ticketProduction with malformed orgGuard or forbiddenOrgIds throws AuthRefused, never TypeError', () => {
  const home = tempHome();
  for (const [label, edit] of [
    ['non-array forbiddenOrgIds', (c: any) => { c.role.orgGuard.forbiddenOrgIds = 'org_bad'; }],
    ['non-string element in forbiddenOrgIds', (c: any) => { c.role.orgGuard.forbiddenOrgIds = [123]; }],
    ['non-object orgGuard', (c: any) => { c.role.orgGuard = 'bad'; }],
    ['array orgGuard', (c: any) => { c.role.orgGuard = []; }],
  ] as const) {
    const c = structuredClone(cfg(home));
    edit(c);
    assert.throws(
      () => ticketProduction(c),
      (e: unknown) => e instanceof AuthRefused && !(e instanceof TypeError),
      label,
    );
  }
});

test('Minor 8.7: mid-capture orgBreach drops state images and refuses to record the state', async () => {
  const home = tempHome();
  const lines: string[] = [];
  const x = await crawlerFor(cfg(home, (c) => { c.screenshots = true; }), lines);
  x.runDir = join(home, 'runs', 'mid-capture-test');
  const screensDir = join(x.runDir, 'screens');
  mkdirSync(screensDir, { recursive: true });
  const rawPage = {
    url: `${ORIGIN}/home`,
    title: 'Home',
    headings: ['Home'],
    dialogs: [],
    selectedTabs: [],
    textLength: 100,
    wordCount: 20,
    sectionCount: 1,
    pageHeight: 800,
    controls: [],
    navLinks: [],
  };
  const { id } = x.sig(rawPage);
  const shotFile = join(screensDir, `${id}.png`);
  x.authChecks.set(rawPage, { checked: true, signedIn: true, org: ORG });
  x.page = {};
  x.capture = async (stateId: string) => {
    writeFileSync(join(screensDir, `${stateId}.png`), 'fake-png');
    // Simulate a foreign-org request arriving while screenshot capture is in flight.
    x.requestBlock(`${SESSION}/touch${QS}`, 'POST', `active_organization_id=${OTHER}`);
    return { shot: { path: `screens/${stateId}.png`, width: 1440, height: 900, kind: 'viewport' }, note: null };
  };
  await assert.rejects(
    x.addState(rawPage, 0, null, null, null),
    (e: unknown) => e instanceof AuthGuardError && new RegExp(`^org guard: a request named ${OTHER}`).test((e as Error).message),
  );
  assert.equal(existsSync(shotFile), false, 'state screenshot written before breach must be dropped');
  assert.equal(x.graph.states.length, 0, 'state must not be recorded');
});

test('review round-2 polish: 4000-char ticket scrubs without regex stack overflow, second /organizations/ segment is caught, and any undefined body fails closed', async () => {
  const home = tempHome();
  const c = cfg(home);

  // Second /organizations/<id> segment in FAPI path
  assert.equal(
    foreignOrgInRequest(`${FAPI}/v1/organizations/${ORG}/members/organizations/org_other`, null, FAPI_HOST, ORG),
    'org_other',
  );

  // Unconditional body === undefined refusal in Crawler.requestBlock (even on GET)
  const cr = await crawlerFor(c, []);
  const whyGet = cr.requestBlock(`${ORIGIN}/dashboard`, 'GET', undefined);
  assert.match(whyGet ?? '', /cannot be read/);

  // 4000-char ticket (would overflow V8 RegExp stack under per-char alternation) scrubbed cleanly across raw, %2b, %2e, and %252e
  const longTicket = `hdr.${'A+B.C/D='.repeat(500)}.sig`;
  assert.ok(longTicket.length > 4000);
  const encodedMixed = longTicket.replaceAll('+', '%2b').replaceAll('.', '%252e');
  const lines: string[] = [];
  await assert.rejects(
    () => signInTestUser(c, {
      env: { ARIADNE_CLERK_SECRET_KEY: SECRET },
      log: (m) => lines.push(m),
      fetchImpl: (async (input: string | URL) => {
        const u = String(input);
        if (u === 'https://api.clerk.com/v1/sign_in_tokens') {
          return new Response(JSON.stringify({ id: 'sit_long', user_id: USER, token: longTicket }), { status: 200 });
        }
        return new Response(`<script data-clerk-publishable-key="${PK}"></script>`, { status: 200, headers: { 'content-type': 'text/html' } });
      }) as typeof fetch,
      openProbe: (async () => ({
        page: {
          setDefaultTimeout: () => {},
          on: () => {},
          url: () => `${ORIGIN}/sign-in?__clerk_ticket=${encodedMixed}`,
          evaluate: async () => { throw new Error('unexpected'); },
          waitForFunction: async () => { throw new Error('unexpected'); },
        },
        goto: async () => { throw new Error(`boom at ${ORIGIN}/sign-in?__clerk_ticket=${encodedMixed} raw=${longTicket}`); },
        close: async () => {},
        clerk: { host: FAPI_HOST, publishableKey: PK, origin: ORIGIN },
      })) as never,
    }),
    (e: Error) => {
      assert.ok(!e.message.includes('A+B.C/D='), 'long ticket leaked in error');
      assert.ok(!e.message.includes('%252e'), 'encoded long ticket leaked in error');
      assert.ok(!e.message.includes('Invalid regular expression'), 'regex stack overflow occurred');
      return true;
    },
  );
  assert.ok(lines.every((l) => !l.includes('A+B.C/D=') && !l.includes('%252e')));
});
