// Clerk, browser-free (src/read bundles config.ts, which imports the types here): the sign-in config
// of a role (`role.signIn`), the checks made before anything is typed, the Frontend API host a
// publishable key encodes, the testing token, and the one off-origin hop a Clerk DEVELOPMENT
// instance needs: its dev-browser handshake. Ported from PR #7 (PANT-1390/1574) onto the dev crawler;
// the browser half is src/auth.ts. Docs: docs/auth.md, decisions D16.
//
// One production path exists, role.signIn.mode "ticket" (docs/auth.md, "Production test account"): one
// named user, one named organization, one named origin. Its checks and request rules are at the end.

export interface SignInStep {
  /** Navigate to this path on the sign-in origin (a path starting with /; never another origin). */
  goto?: string;
  /** Click the first visible button or link whose accessible name matches (regex source). */
  click?: string;
  /** Skip the step silently when the control is not there (setup screens that may not show). */
  optional?: boolean;
  /** Wait for the URL path to match (regex source) after the step. */
  waitForPath?: string;
}

export interface TierConfig {
  /** Tier to set, e.g. "pro". */
  value: string;
  /** Env var holding the dev tier-override key (never stored in config). */
  keyEnv: string;
  /** POST endpoint on the app origin, a path, e.g. /api/dev/set-tier. The one app write sign-in makes (docs/auth.md). */
  endpoint: string;
  /** Header that carries the key. */
  header: string;
}

/** role.signIn.production (mode "ticket"): the one user, organization and origin of a production sign-in. */
export interface ProductionSignIn {
  /** The test account's Clerk user id (user_...). */
  userId: string;
  /** The organization the crawl runs in (org_...): the only one any request may name. */
  orgId: string;
  /** The app origin (https://host[:port]); startUrl must be on it. */
  origin: string;
}

export interface SignInConfig {
  kind: 'clerk-test-email';
  /**
   * `test-email` (default): a `+clerk_test` address on a development instance. `ticket`: a Clerk sign-in
   * ticket for one named production user (needs `production` and `acknowledgeProduction`).
   */
  mode: 'test-email' | 'ticket';
  /** Mode "ticket" only. */
  production: ProductionSignIn | null;
  /** Mode "ticket" only: must be true. */
  acknowledgeProduction: boolean;
  /** The test address. Must match `emailPattern`. Empty in mode "ticket", which uses none. */
  email: string;
  /** Clerk's fixed development verification code. */
  code: string;
  signInPath: string;
  signUpPath: string;
  /** Origins where signing in is allowed at all (development deployments only). A pinned config adds its pin's origin. */
  allowedOrigins: string[];
  /** The email must match this (regex source); Clerk only fixes the code for `+clerk_test` addresses. */
  emailPattern: string;
  /** The publishable key on the page must match this (regex source). */
  publishableKeyPattern: string;
  /** Signed in once the URL path matches this (regex source). */
  donePath: string;
  /** Setup steps after sign-in (skip onboarding etc.). Never put publish/pay/approve here. */
  after: SignInStep[];
  /** Optional plan for the role (paid users). Fails loudly when the key env var is missing. */
  tier?: TierConfig | null;
  /** Per-step timeout, in ms. */
  timeoutMs: number;
  /**
   * The live guard of a crawl (D16, review finding 1): how long, after a page settles, the crawler
   * waits for Clerk to load before it calls the page unverified and stops the session
   * (`signed out: unverified`).
   */
  clerkLoadTimeoutMs: number;
  /**
   * Paths (anchored regex sources, `^...$`, matched against the WHOLE pathname: noClerkPathRe) of pages
   * of the target that carry no Clerk at all. Only on these may a signed-in crawl record a page whose
   * Clerk never appears; the state is marked unchecked (State.authCheck) and counted in the snapshot.
   * Any other page without a loaded Clerk stops the session. Default []: every page must be verified.
   * Round-2 review N7: an unanchored entry (`/help`) would also match `/nc/helpdesk-admin`, so one is a
   * config error.
   */
  noClerkPaths: string[];
  /** The whole sign-in must finish within this many ms, or it fails (the run queue never hangs on it). */
  totalTimeoutMs: number;
  /**
   * The run queue signs in again before a chunk when the storageState file is older than this many
   * seconds (or missing). A Clerk session outlives it by far; the margin keeps a chunk from running
   * into the session's end.
   */
  maxAgeSec: number;
  /** Clerk testing token (passes the sign-up bot check, as @clerk/testing does). Read from
   * `tokenEnv`, or fetched with the development secret key in `secretKeyEnv` (sk_test_ only).
   * Optional: without either, existing test users still sign in; only sign-up may stop at the bot check. */
  testingToken: { secretKeyEnv: string; tokenEnv: string };
}

/** The most role.signIn.timeoutMs, totalTimeoutMs and clerkLoadTimeoutMs may be (each becomes a timer). */
export const SIGN_IN_MAX_TIMEOUT_MS = 3_600_000;

export const SIGN_IN_DEFAULTS: Omit<SignInConfig, 'email'> = {
  kind: 'clerk-test-email',
  mode: 'test-email',
  production: null,
  acknowledgeProduction: false,
  code: '424242',
  signInPath: '/sign-in',
  signUpPath: '/sign-up',
  allowedOrigins: [],
  emailPattern: '\\+clerk_test@',
  publishableKeyPattern: '^pk_test_',
  donePath: '^/(?!sign-(in|up))',
  after: [],
  tier: null,
  timeoutMs: 60_000,
  clerkLoadTimeoutMs: 15_000,
  noClerkPaths: [],
  totalTimeoutMs: 300_000,
  maxAgeSec: 6 * 3600,
  testingToken: { secretKeyEnv: 'CLERK_SECRET_KEY', tokenEnv: 'CLERK_TESTING_TOKEN' },
};

/** The keys role.signIn may carry. */
export const SIGN_IN_KEYS = Object.keys({ ...SIGN_IN_DEFAULTS, email: '' });

/** role.signIn over the defaults. */
export function resolveSignIn(signIn: Partial<SignInConfig>): SignInConfig {
  return { ...SIGN_IN_DEFAULTS, email: '', ...signIn, testingToken: { ...SIGN_IN_DEFAULTS.testingToken, ...(signIn.testingToken ?? {}) } };
}

/**
 * A role.signIn.noClerkPaths entry as the live guard matches it: against the whole pathname, whatever
 * the source's own anchors (round-2 review N7; config load also refuses an unanchored entry).
 */
export function noClerkPathRe(source: string): RegExp {
  return new RegExp(`^(?:${source})$`);
}

/** Errors in a role.signIn (validate() reports them with the config's other errors). */
export function signInErrors(v: unknown): string[] {
  const errs: string[] = [];
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return ['role.signIn must be an object'];
  const s = v as Record<string, unknown>;
  for (const k of Object.keys(s)) if (!SIGN_IN_KEYS.includes(k)) errs.push(`role.signIn.${k} is not a setting (known: ${SIGN_IN_KEYS.join(', ')})`);
  if (s.mode !== undefined && s.mode !== 'test-email' && s.mode !== 'ticket') errs.push('role.signIn.mode must be "test-email" (the default) or "ticket"');
  if (s.mode === 'ticket') errs.push(...ticketSignInErrors(s));
  else {
    if (typeof s.email !== 'string' || !s.email) errs.push('role.signIn.email is required');
    for (const k of ['production', 'acknowledgeProduction'] as const) {
      if (s[k] !== undefined) errs.push(`role.signIn.${k} is a setting of role.signIn.mode "ticket" only`);
    }
  }
  const r = resolveSignIn(s as unknown as SignInConfig);
  for (const k of ['emailPattern', 'publishableKeyPattern', 'donePath'] as const) {
    try {
      new RegExp(r[k]);
    } catch {
      errs.push(`role.signIn.${k} is not a valid regex`);
    }
  }
  if (!Array.isArray(r.allowedOrigins) || r.allowedOrigins.some((o) => typeof o !== 'string')) errs.push('role.signIn.allowedOrigins must be an array of origins');
  else {
    for (const o of r.allowedOrigins) {
      try {
        if (new URL(o).origin !== o) errs.push(`role.signIn.allowedOrigins: ${o} is not an origin (scheme://host[:port], no path)`);
      } catch {
        errs.push(`role.signIn.allowedOrigins: ${o} is not a URL`);
      }
    }
  }
  if (!Array.isArray(r.after)) errs.push('role.signIn.after must be an array of steps');
  else {
    r.after.forEach((st, i) => {
      for (const k of ['click', 'waitForPath'] as const) {
        if (st[k] === undefined) continue;
        try {
          new RegExp(st[k]!);
        } catch {
          errs.push(`role.signIn.after[${i}].${k} is not a valid regex`);
        }
      }
    });
  }
  // Review finding 11: every place sign-in navigates to or posts to is a path on the sign-in origin.
  for (const k of ['signInPath', 'signUpPath'] as const) {
    if (!isSameOriginPath(r[k])) errs.push(`role.signIn.${k} must be a path on the app's origin (starting with one /)`);
  }
  if (Array.isArray(r.after)) {
    r.after.forEach((st, i) => {
      if (st.goto !== undefined && !isSameOriginPath(st.goto)) errs.push(`role.signIn.after[${i}].goto must be a path on the app's origin (starting with one /)`);
    });
  }
  if (r.tier != null) {
    if (typeof r.tier !== 'object' || !isSameOriginPath(r.tier.endpoint)) errs.push('role.signIn.tier.endpoint must be a path on the app\'s origin (starting with one /): the tier key is never sent elsewhere');
  }
  if (!Array.isArray(r.noClerkPaths) || r.noClerkPaths.some((x) => typeof x !== 'string')) errs.push('role.signIn.noClerkPaths must be an array of regex sources');
  else {
    for (const x of r.noClerkPaths) {
      try {
        noClerkPathRe(x);
        if (!x.startsWith('^') || !/(^|[^\\])(\\\\)*\$$/.test(x)) errs.push(`role.signIn.noClerkPaths: /${x}/ must be anchored (^...$): it is matched against the whole path`);
      } catch {
        errs.push(`role.signIn.noClerkPaths: /${x}/ is not a valid regex`);
      }
    }
  }
  for (const k of ['timeoutMs', 'totalTimeoutMs', 'maxAgeSec', 'clerkLoadTimeoutMs'] as const) {
    if (!(Number.isSafeInteger(r[k]) && r[k] > 0)) errs.push(`role.signIn.${k} must be a positive integer`);
  }
  // Hang-fix rebase (review 3): the sign-in's bounds become timers (boundedStep, withTimeout), and Node
  // fires a timer of more than 2^31-1 ms at once. An hour is far above any real sign-in step.
  for (const k of ['timeoutMs', 'totalTimeoutMs', 'clerkLoadTimeoutMs'] as const) {
    if (Number.isSafeInteger(r[k]) && r[k] > SIGN_IN_MAX_TIMEOUT_MS) errs.push(`role.signIn.${k} must be at most ${SIGN_IN_MAX_TIMEOUT_MS} (one hour)`);
  }
  if (r.kind !== 'clerk-test-email') errs.push('role.signIn.kind must be "clerk-test-email"');
  return errs;
}

/** A path on the current origin: one leading slash, no scheme, no host (`//host` would leave it). */
export function isSameOriginPath(v: unknown): v is string {
  if (typeof v !== 'string' || !v.startsWith('/') || v.startsWith('//') || v.includes('\\')) return false;
  try {
    return new URL(v, 'https://origin.invalid').origin === 'https://origin.invalid';
  } catch {
    return false;
  }
}

export class AuthRefused extends Error {}

/** Checks done before any field is typed. Pure, so it is unit-tested. */
export function preflight(startUrl: string, s: SignInConfig, publishableKey: string | null): void {
  const origin = new URL(startUrl).origin;
  if (!s.allowedOrigins.includes(origin)) {
    throw new AuthRefused(`sign-in refused: ${origin} is not in role.signIn.allowedOrigins (development deployments only)`);
  }
  if (!new RegExp(s.emailPattern, 'i').test(s.email)) {
    throw new AuthRefused(`sign-in refused: ${s.email} is not a test address (must match /${s.emailPattern}/)`);
  }
  if (!publishableKey) throw new AuthRefused('sign-in refused: no Clerk publishable key found on the sign-in page');
  if (!new RegExp(s.publishableKeyPattern).test(publishableKey) || !publishableKey.startsWith('pk_test_')) {
    // pk_test_ is required whatever the pattern says: this path never signs in to a production instance.
    throw new AuthRefused(`sign-in refused: Clerk key ${publishableKey.slice(0, 8)}… is not a development instance`);
  }
}

/** A Clerk development instance's Frontend API host (review finding 6): nothing else is accepted. */
const FAPI_HOST_RE = /^[a-z0-9-]+\.clerk\.accounts\.dev$/;
/** A loopback test server's host:port, accepted only with ARIADNE_TEST_CLERK_LOOPBACK=1 (test fixtures). */
const LOOPBACK_FAPI_RE = /^(localhost|127\.0\.0\.1):\d{1,5}$/;

/**
 * Test fixtures only: ARIADNE_TEST_CLERK_LOOPBACK=1 lets a key decode to a loopback host:port (the fake
 * Clerk app, test/fixtures/clerk-app.ts). Read at each call. Never set it for a real crawl: it only
 * ever widens the accepted hosts to this machine's loopback, but nothing real needs it.
 */
export function loopbackFrontendApiAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ARIADNE_TEST_CLERK_LOOPBACK === '1';
}
const PK_RE = /^pk_(test|live)_([A-Za-z0-9+/=_-]+)$/;

/**
 * Clerk's Frontend API host, encoded in the publishable key: pk_(test|live)_<base64("host$")>. Only a
 * development instance's host (`<slug>.clerk.accounts.dev`) is accepted; a loopback host:port only
 * with the test-only switch (loopbackFrontendApiAllowed). Anything else is null: no sign-in write and
 * no handshake allowance can rest on another host (an IP, a private name, api.clerk.com).
 */
export function frontendApiFromKey(pk: string): string | null {
  const m = pk.match(PK_RE);
  if (!m) return null;
  const host = Buffer.from(m[2], 'base64').toString('utf8');
  if (!host.endsWith('$')) return null;
  const h = host.slice(0, -1).toLowerCase();
  return FAPI_HOST_RE.test(h) || (LOOPBACK_FAPI_RE.test(h) && loopbackFrontendApiAllowed()) ? h : null;
}

/** The Frontend API origin for a host from frontendApiFromKey: https, or http for a loopback test server. */
export function frontendApiOrigin(host: string): string {
  return `${LOOPBACK_FAPI_RE.test(host) ? 'http' : 'https'}://${host}`;
}

/** Every distinct publishable key in a page's source (RSC payloads escape quotes, so keys are matched bare). */
export function publishableKeysIn(html: string): string[] {
  return [...new Set([...html.matchAll(/pk_(?:test|live)_[A-Za-z0-9+/=]{8,}/g)].map((m) => m[0]))];
}

/**
 * The dev-browser handshake a Clerk development instance asks a fresh browser for: a GET of
 * `<frontend API>/v1/client/handshake?redirect_url=<the page it came from>`, answered with a redirect
 * back to `redirect_url`. True when `url` is exactly that, on the Frontend API `host` decoded from the
 * app's own development key, and `redirect_url` returns to one of `origins` with no credentials in it.
 * With `from` (the page whose response sent the browser here), `redirect_url` must return to exactly
 * that page's origin and path (review finding 12): the handshake is a round trip, never a detour to
 * another page of the app. Nothing else on that host (or any other) passes.
 */
export function isClerkHandshake(url: string, host: string, origins: ReadonlySet<string> | readonly string[], from?: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.origin !== frontendApiOrigin(host) || u.pathname !== '/v1/client/handshake' || u.username || u.password) return false;
  const back = u.searchParams.getAll('redirect_url');
  if (back.length !== 1) return false;
  try {
    const set = origins instanceof Set ? origins : new Set(origins as readonly string[]);
    const b = new URL(back[0]);
    if (b.username || b.password || !set.has(b.origin)) return false;
    if (from === undefined) return true;
    const f = new URL(from);
    return f.origin === b.origin && f.pathname === b.pathname;
  } catch {
    return false;
  }
}

/** What the handshake allowance of a crawl, probe or sign-in rests on: the app's development key and its Frontend API host. */
export interface ClerkDevInstance {
  publishableKey: string;
  host: string;
  /** The app page the key was read from. */
  keyUrl: string;
}

/**
 * Why discoverClerkDevInstance must not request a URL (null allows it). A plain string or
 * `transient: false` is a deterministic refusal (robots Disallow, blockRequestPatterns); `transient: true`
 * is a temporary fetch failure (e.g. robots.txt 503/429/timeout): still fail-closed (no request sent),
 * but if no key page answered, discovery throws ClerkKeyUnreachable instead of ClerkKeyError.
 */
export type RefuseOutcome = string | { reason: string; transient?: boolean } | null;

export interface DiscoverOptions {
  /** User agent of the request (the crawl's suffix is enough; the page is plain GET HTML). */
  userAgent: string;
  /** Refuses a URL before it is requested (robots.txt, blockRequestPatterns); null allows it. */
  refuse?: (url: string) => Promise<RefuseOutcome> | RefuseOutcome;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** Bodies longer than this are read only this far. */
  maxBytes?: number;
  /** Given up by the caller: the pending request is aborted, no further key path is tried, and the signal's reason is thrown. */
  signal?: AbortSignal;
}

export class ClerkKeyError extends Error {}
/**
 * Crawl follow-ups (review B-2): no key page answered at all (each request failed at the network level,
 * timed out, or got a 5xx or 429): the app is unreachable, which is no refusal. A sign-in tries again
 * later, and the run queue's version probe takes the version as unknown; ClerkKeyError stays for a page
 * that answered without a usable key.
 */
export class ClerkKeyUnreachable extends Error {}

/**
 * Reads the app's Clerk publishable key from its own pages, before any browser loads them: a plain
 * GET (no redirects followed; `Accept: *\/*`, so Clerk's middleware answers with the page instead of
 * the handshake) of each `keyPaths` entry on `origin`, in order, until one carries exactly one key.
 * The key must be a development key (pk_test_) that decodes to a Frontend API host; a production key,
 * two different keys, or none at all is a ClerkKeyError. Nothing is sent but these GETs.
 */
export async function discoverClerkDevInstance(origin: string, keyPaths: readonly string[], o: DiscoverOptions): Promise<ClerkDevInstance> {
  const { pk, url } = await readPublishableKey(origin, keyPaths, o);
  if (!pk.startsWith('pk_test_')) throw new ClerkKeyError(`${url} uses a production Clerk key (${pk.slice(0, 8)}…): the dev-browser handshake is for development instances only`);
  const host = frontendApiFromKey(pk);
  if (!host) throw new ClerkKeyError(`${url}: the Clerk key does not decode to a Frontend API host`);
  return { publishableKey: pk, host, keyUrl: url };
}

/**
 * The production instance of role.signIn.mode "ticket", read as discoverClerkDevInstance reads a
 * development one. `origin` is role.signIn.production.origin; the key must be pk_live_ and decode to
 * `clerk.<domain>` of that origin (productionFrontendApiFromKey). Used by nothing else.
 */
export async function discoverClerkProductionInstance(origin: string, keyPaths: readonly string[], o: DiscoverOptions): Promise<ClerkDevInstance> {
  const { pk, url } = await readPublishableKey(origin, keyPaths, o);
  if (!pk.startsWith('pk_live_')) throw new ClerkKeyError(`${url} does not use a production Clerk key (${pk.slice(0, 8)}…): role.signIn.mode "ticket" signs in to a production instance only`);
  const host = productionFrontendApiFromKey(pk, origin);
  if (!host) throw new ClerkKeyError(`${url}: the production Clerk key does not decode to a clerk.<domain> Frontend API host of ${origin}`);
  return { publishableKey: pk, host, keyUrl: url };
}

/** The one publishable key the app's pages carry, and the page it was read from. */
async function readPublishableKey(origin: string, keyPaths: readonly string[], o: DiscoverOptions): Promise<{ pk: string; url: string }> {
  const f = o.fetchImpl ?? fetch;
  const max = o.maxBytes ?? 4 * 1024 * 1024;
  const tried: string[] = [];
  /** Whether any key page answered (a status below 500, not 429): only then is "no key" a refusal. */
  let answered = false;
  let requested = false;
  /** Whether a URL was withheld only because of a temporary refusal (e.g. robots.txt 503). */
  let transientRefused = false;
  for (const p of keyPaths) {
    const url = new URL(p, origin).href;
    if (new URL(url).origin !== origin) throw new ClerkKeyError(`safety.clerkDevHandshake.keyPaths: ${p} leaves ${origin}`);
    o.signal?.throwIfAborted();
    const raw = await o.refuse?.(url);
    o.signal?.throwIfAborted();
    const ref = typeof raw === 'string' ? { reason: raw, transient: false } : raw ?? null;
    if (ref) {
      if (ref.transient) transientRefused = true;
      tried.push(`${url} (not requested: ${ref.reason})`);
      continue;
    }
    let html: string;
    requested = true;
    try {
      const timeout = AbortSignal.timeout(o.timeoutMs ?? 30_000);
      const res = await f(url, { redirect: 'manual', headers: { accept: '*/*', 'user-agent': o.userAgent }, signal: o.signal ? AbortSignal.any([o.signal, timeout]) : timeout });
      if (res.status < 500 && res.status !== 429) answered = true;
      if (res.status !== 200) {
        tried.push(`${url} (HTTP ${res.status})`);
        await res.body?.cancel().catch(() => {});
        continue;
      }
      html = await readCapped(res, max);
    } catch (e) {
      o.signal?.throwIfAborted();
      tried.push(`${url} (${(e as Error).message.split('\n')[0]})`);
      continue;
    }
    const keys = publishableKeysIn(html);
    if (keys.length === 0) {
      tried.push(`${url} (no publishable key)`);
      continue;
    }
    if (keys.length > 1) throw new ClerkKeyError(`${url} carries ${keys.length} different Clerk publishable keys; refusing to guess which one the app uses`);
    return { pk: keys[0], url };
  }
  if ((requested || transientRefused) && !answered) throw new ClerkKeyUnreachable(`no Clerk key page answered on ${origin} (tried ${tried.join('; ')})`);
  throw new ClerkKeyError(`no Clerk publishable key found on ${origin} (tried ${tried.join('; ') || 'nothing'})`);
}

async function readCapped(res: Response, max: number): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    n += value.byteLength;
    if (n >= max) {
      await reader.cancel().catch(() => {});
      break;
    }
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** A testing token from the env, or from Clerk's Backend API with a development secret key. The key is never logged or stored. */
export async function testingToken(
  s: SignInConfig, env: NodeJS.ProcessEnv = process.env, fetchImpl: typeof fetch = fetch, signal?: AbortSignal,
): Promise<string | null> {
  const direct = env[s.testingToken.tokenEnv];
  if (direct) return direct;
  const sk = env[s.testingToken.secretKeyEnv];
  if (!sk) return null;
  if (!sk.startsWith('sk_test_')) throw new AuthRefused(`sign-in refused: ${s.testingToken.secretKeyEnv} is not a development secret key`);
  // Review finding 4: bounded (s.timeoutMs), and given up with the sign-in (`signal`); the body read too.
  const bound = AbortSignal.timeout(s.timeoutMs);
  const res = await fetchImpl('https://api.clerk.com/v1/testing_tokens', {
    method: 'POST', redirect: 'error', headers: { Authorization: `Bearer ${sk}` }, signal: signal ? AbortSignal.any([bound, signal]) : bound,
  });
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    throw new Error(`Clerk testing token: HTTP ${res.status}`);
  }
  const body = (await res.json()) as { token?: string };
  if (!body.token) throw new Error('Clerk testing token: no token in the response');
  return body.token;
}

// ---------- the org / signed-in guard (PANT-1574, ported) ----------

export interface OrgGuardConfig {
  /** The organization the crawl must stay in. null = no active org. Omit to pin the first one seen. */
  expectOrgId?: string | null;
  /** Organizations the crawl must never be in (a real customer the test user also belongs to). */
  forbiddenOrgIds: string[];
  /** Stop when Clerk is loaded but no user is signed in (session expired: the rest would be signed-out pages). Default true. */
  requireSignedIn?: boolean;
}

/**
 * Why the live Clerk state breaks the guard, or null. With no expectOrgId, the org is pinned to the
 * first one seen (`pinned`, undefined before any): it must not change during the crawl. `pin` false
 * (the implicit guard of a signed-in role without orgGuard) checks the session only.
 */
export function orgViolation(g: OrgGuardConfig, live: { user: string | null; org: string | null }, pinned?: string | null, pin = true): string | null {
  if (live.org && g.forbiddenOrgIds.includes(live.org)) return `org guard: active organization ${live.org} is forbidden`;
  if ((g.requireSignedIn ?? true) && !live.user) return 'signed out: no signed-in user on the page (session expired? the sign-in runs again before the next chunk)';
  const want = g.expectOrgId !== undefined ? g.expectOrgId : pin ? pinned : undefined;
  if (want !== undefined && live.org !== want) return `org guard: active organization is ${live.org ?? 'none (personal)'}, expected ${want ?? 'none (personal)'}`;
  return null;
}

/** Errors in a role.orgGuard. */
export function orgGuardErrors(g: unknown): string[] {
  if (g === null || g === undefined) return [];
  if (typeof g !== 'object' || Array.isArray(g)) return ['role.orgGuard must be an object or null'];
  const o = g as Record<string, unknown>;
  const errs: string[] = [];
  for (const k of Object.keys(o)) if (!['expectOrgId', 'forbiddenOrgIds', 'requireSignedIn'].includes(k)) errs.push(`role.orgGuard.${k} is not a setting`);
  if (!Array.isArray(o.forbiddenOrgIds) || o.forbiddenOrgIds.some((x) => typeof x !== 'string')) errs.push('role.orgGuard.forbiddenOrgIds must be an array');
  else if (typeof o.expectOrgId === 'string' && o.forbiddenOrgIds.includes(o.expectOrgId)) errs.push('role.orgGuard.expectOrgId is in forbiddenOrgIds');
  if (o.expectOrgId !== undefined && o.expectOrgId !== null && typeof o.expectOrgId !== 'string') errs.push('role.orgGuard.expectOrgId must be a string or null');
  if (o.requireSignedIn !== undefined && typeof o.requireSignedIn !== 'boolean') errs.push('role.orgGuard.requireSignedIn must be true or false');
  return errs;
}

/** Clerk's development prompts (clerk-js's dev-only modals, e.g. the "Enable Organizations" one): a page they cover is not a page of the app. */
export const CLERK_DEV_PROMPT_RE = /Organizations feature (required|enabled)/i;

/** What CLERK_STATE_SCRIPT reports. */
export interface ClerkLiveState {
  /** `absent`: no window.Clerk; `loading`: there, not loaded yet; `loaded`. */
  clerk: 'absent' | 'loading' | 'loaded';
  /** A clerk-js script element is on the page (Clerk is on its way even while window.Clerk is absent). */
  script: boolean;
  user: string | null;
  org: string | null;
  publishableKey: string | null;
  /** The heading of a Clerk development prompt shown on the page, or null. */
  prompt: string | null;
}

/** The page script that reads Clerk's live state (ClerkLiveState). Read-only. */
export const CLERK_STATE_SCRIPT = `(() => {
  const c = window.Clerk;
  const script = !!document.querySelector('script[data-clerk-js-script], script[src*="clerk-js"], script[src*="clerk.browser"]');
  let prompt = null;
  for (const h of document.querySelectorAll('h1, h2, [role="dialog"] header')) {
    const t = (h.textContent || '').trim();
    if (${CLERK_DEV_PROMPT_RE}.test(t)) { prompt = t.slice(0, 80); break; }
  }
  if (!c) return { clerk: 'absent', script, user: null, org: null, publishableKey: null, prompt };
  const pk = typeof c.publishableKey === 'string' ? c.publishableKey : null;
  if (!c.loaded) return { clerk: 'loading', script, user: null, org: null, publishableKey: pk, prompt };
  return { clerk: 'loaded', script, user: (c.user && c.user.id) || null, org: (c.organization && c.organization.id) || null, publishableKey: pk, prompt };
})()`;

/**
 * Review finding A (2026-12-04): clerk-js's environment "touch" on a development instance. On load,
 * clerk-js (v5) sends `PATCH <Frontend API>/v1/environment` (as POST with `_method=PATCH`, its method
 * override, and an EMPTY body) when the instance is a development one and the page is not on
 * localhost. It is a write to the development instance: Clerk's API reference calls it "Update
 * environment using request origin" (round-2 review N4; docs/auth.md says what is known of it). When
 * it fails, clerk-js keeps its built-in default environment, in which Organizations is off, and its
 * dev-only "Organizations feature required" prompt then covers every page that uses organizations.
 *
 * True only for exactly that request: POST, the Frontend API origin of `host` (a development
 * instance, from the app's own pk_test_ key), path /v1/environment, no fragment, no credentials, an
 * empty body (`body` null or ''; undefined = not known: refused), and a query of clerk-js's own keys
 * only (CLERK_TOUCH_QUERY), each at most once, `_method` exactly once and equal to PATCH.
 */
export function isClerkEnvironmentTouch(url: string, method: string, host: string, body: string | null | undefined): boolean {
  if (method.toUpperCase() !== 'POST') return false;
  if (body === undefined || (body !== null && body !== '')) return false;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.origin !== frontendApiOrigin(host) || u.pathname !== '/v1/environment' || u.username || u.password || u.hash || url.includes('#')) return false;
  const seen = new Set<string>();
  for (const [k, v] of u.searchParams) {
    const rule = CLERK_TOUCH_QUERY[k as keyof typeof CLERK_TOUCH_QUERY];
    if (!Object.hasOwn(CLERK_TOUCH_QUERY, k) || seen.has(k) || !rule.test(v)) return false;
    seen.add(k);
  }
  return seen.has('_method');
}

/**
 * The query keys clerk-js 5 puts on its environment touch (FapiClient: the API version, its own
 * version, the method override and, on a development instance whose dev-browser cookie cannot be
 * used, the dev-browser token), with the values each may have. Any other key refuses the request.
 */
export const CLERK_TOUCH_QUERY = {
  __clerk_api_version: /^\d{4}-\d{2}-\d{2}$/,
  _clerk_js_version: /^\d{1,3}\.\d{1,4}\.\d{1,4}(-[A-Za-z0-9.]{1,40})?$/,
  _method: /^PATCH$/,
  __clerk_db_jwt: /^[A-Za-z0-9_.-]{1,1024}$/,
} as const;

// ---------- redaction ----------

/**
 * Text fit for a log or a graph field: Clerk's session-bearing values cut wherever they appear (review
 * finding 7). Query and cookie values of any `__clerk_*`, `__dev_session`, `_clerk_session_id`,
 * `__session`, `__client*`; the dev-browser fragment `#__clerk_db_jwt[...]`; Clerk ids that name a
 * session (`sess_...`) and dev-browser tokens (`dvb_...`), in paths too; secret keys (`sk_test_`,
 * `sk_live_`), `Bearer` values and JWTs.
 */
export function redactSecrets(t: string): string {
  // Round-2 review N11: a value nested, percent-encoded, in another URL (`redirect_url=…%3F__clerk_handshake%3DVALUE`)
  // is cut too: `=` may be `%3D` (or `%253D`) and the value ends at `&`, `%26` or `%2526`. An id after an
  // escape (`%3Dsess_…`) is cut although no word boundary precedes it.
  const id = (prefix: string): RegExp => new RegExp(`(^|[^A-Za-z0-9]|%[0-9A-Fa-f]{2})${prefix}[A-Za-z0-9]+`, 'g');
  return t
    .replace(/#__clerk_db_jwt\[[^\]]*\]?/g, '#__clerk_db_jwt[…]')
    .replace(/((?:__clerk[A-Za-z0-9_]*|__dev_session|_clerk_session_id|__session[A-Za-z0-9_]*|__client[A-Za-z0-9_]*)(?:=|%3[Dd]|%253[Dd]))(?:(?!%26|%2526|%23|%2523)[^&\s"';#])+/g, '$1…')
    .replace(id('sess_'), '$1sess_…')
    .replace(id('dvb_'), '$1dvb_…')
    .replace(/(^|[^A-Za-z0-9]|%[0-9A-Fa-f]{2})sk_(test|live)_[^\s"'&]+/g, '$1sk_$2_…')
    .replace(/\b(Bearer)\s+[^\s"']+/gi, '$1 …')
    .replace(/\beyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, 'eyJ…');
}

/**
 * An error or URL text fit for a log: the first line of a Playwright error (its call log lists
 * request URLs and headers), with Clerk's session-bearing values cut (redactSecrets).
 */
export function redactAuthText(t: string): string {
  return redactSecrets(t.split(/\n(?:Call log:|=+ logs =+)/)[0]);
}

// ---------- the production test account (role.signIn.mode "ticket") ----------

/** The env var holding the production secret key. Read at sign-in time only; never logged or stored. */
export const PRODUCTION_SECRET_ENV = 'ARIADNE_CLERK_SECRET_KEY';
/** How long the sign-in ticket Clerk issues is good for. */
export const SIGN_IN_TICKET_TTL_SEC = 600;
/** Named on the Backend API call: api.clerk.com answers 403 to a missing or default client User-Agent. */
export const BACKEND_API_USER_AGENT = 'ariadne-crawler';

/** Settings of role.signIn that mode "ticket" never reads: set next to it, they are a config error. */
const TICKET_UNUSED = ['email', 'code', 'emailPattern', 'publishableKeyPattern', 'signUpPath', 'allowedOrigins', 'donePath', 'after', 'tier', 'testingToken', 'noClerkPaths'] as const;

const USER_ID_RE = /^user_[A-Za-z0-9]+$/;
const ORG_ID_RE = /^org_[A-Za-z0-9]+$/;

function isHttpsOrigin(v: unknown): v is string {
  if (typeof v !== 'string') return false;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && u.origin === v;
  } catch {
    return false;
  }
}

/** The errors of mode "ticket" inside role.signIn itself (signInErrors). */
function ticketSignInErrors(s: Record<string, unknown>): string[] {
  const errs: string[] = [];
  for (const k of TICKET_UNUSED) {
    if (s[k] !== undefined) errs.push(`role.signIn.${k} is not used in role.signIn.mode "ticket": remove it`);
  }
  if (s.acknowledgeProduction !== true) errs.push('role.signIn.acknowledgeProduction must be true in role.signIn.mode "ticket" (it signs in to production)');
  const p = s.production as Record<string, unknown> | null | undefined;
  if (typeof p !== 'object' || p === null || Array.isArray(p)) {
    errs.push('role.signIn.production is required in role.signIn.mode "ticket": { userId, orgId, origin }');
    return errs;
  }
  for (const k of Object.keys(p)) if (!['userId', 'orgId', 'origin'].includes(k)) errs.push(`role.signIn.production.${k} is not a setting (known: userId, orgId, origin)`);
  if (typeof p.userId !== 'string' || !USER_ID_RE.test(p.userId)) errs.push('role.signIn.production.userId must be the exact Clerk user id (user_...)');
  if (typeof p.orgId !== 'string' || !ORG_ID_RE.test(p.orgId)) errs.push('role.signIn.production.orgId must be the exact Clerk organization id (org_...)');
  if (!isHttpsOrigin(p.origin)) errs.push('role.signIn.production.origin must be the exact https origin (https://host[:port], no path)');
  return errs;
}

/** What the checks of mode "ticket" read of a crawl config (src/config.ts CrawlConfig). */
export interface TicketConfigView {
  startUrl: string;
  role: { signIn?: Partial<SignInConfig> | null; orgGuard?: OrgGuardConfig | null };
  safety: { blockMutatingRequests?: boolean; clerkDevHandshake?: unknown; allowedOrigins?: string[] };
  pin?: unknown;
}

export function isTicketMode(cfg: Pick<TicketConfigView, 'role'>): boolean {
  return cfg.role?.signIn?.mode === 'ticket';
}

/**
 * The errors of mode "ticket" in the rest of the config (the guards it cannot run without). Config load
 * reports them, and the sign-in and the crawler check them again (ticketProduction).
 */
export function ticketConfigErrors(cfg: TicketConfigView): string[] {
  const errs: string[] = [];
  const role = cfg.role ?? {};
  const safety = cfg.safety ?? {};
  const p = role.signIn?.production;
  const g = role.orgGuard;
  if (!g || typeof g !== 'object' || Array.isArray(g)) {
    errs.push('role.orgGuard is required in role.signIn.mode "ticket", with expectOrgId equal to role.signIn.production.orgId');
  } else {
    if (typeof g.expectOrgId !== 'string' || g.expectOrgId !== p?.orgId) errs.push('role.orgGuard.expectOrgId must equal role.signIn.production.orgId in role.signIn.mode "ticket"');
    if (g.requireSignedIn === false) errs.push('role.orgGuard.requireSignedIn cannot be false in role.signIn.mode "ticket"');
    if (Array.isArray(g.forbiddenOrgIds) && p && g.forbiddenOrgIds.includes(p.orgId)) errs.push('role.signIn.production.orgId is in role.orgGuard.forbiddenOrgIds');
  }
  if (safety.blockMutatingRequests !== true) errs.push('safety.blockMutatingRequests must be true in role.signIn.mode "ticket"');
  if (safety.clerkDevHandshake !== null && safety.clerkDevHandshake !== undefined) errs.push('safety.clerkDevHandshake is for development instances: it cannot be set with role.signIn.mode "ticket"');
  if (safety.allowedOrigins !== undefined) {
    if (!Array.isArray(safety.allowedOrigins) || safety.allowedOrigins.some((o) => typeof o !== 'string' || o !== p?.origin)) {
      errs.push('safety.allowedOrigins may only be empty or contain role.signIn.production.origin in role.signIn.mode "ticket"');
    }
  }
  if (cfg.pin !== null && cfg.pin !== undefined) errs.push('pin names a preview deployment: it cannot be set with role.signIn.mode "ticket"');
  let start: string | null = null;
  try {
    start = new URL(cfg.startUrl).origin;
  } catch {
    /* reported by validate() */
  }
  if (start === null || start !== p?.origin) errs.push('startUrl must be on role.signIn.production.origin in role.signIn.mode "ticket"');
  return errs;
}

/** role.signIn.production of a config that passes every check of mode "ticket", else AuthRefused naming what is missing. */
export function ticketProduction(cfg: TicketConfigView): ProductionSignIn {
  const errs = [...signInErrors(cfg.role?.signIn), ...orgGuardErrors(cfg.role?.orgGuard), ...ticketConfigErrors(cfg)];
  if (!isTicketMode(cfg) || errs.length) throw new AuthRefused(`sign-in refused: ${errs.join('; ') || 'role.signIn.mode is not "ticket"'}`);
  return { ...cfg.role.signIn!.production! };
}

/** Who a role signs in as, for a log line or a status. */
export function signInName(s: SignInConfig): string {
  return s.mode === 'ticket' ? `production user ${s.production?.userId}` : s.email;
}

/** A production instance's Frontend API host: `clerk.<domain>`, the domain having at least one dot. */
const PRODUCTION_FAPI_HOST_RE = /^clerk\.((?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,})$/;

/**
 * The Frontend API host a pk_live_ key encodes, only when it is `clerk.<domain>` and `origin`'s host is
 * that domain or under it: a key naming another site's Clerk is refused (null).
 */
export function productionFrontendApiFromKey(pk: string, origin: string): string | null {
  const m = pk.match(PK_RE);
  if (!m || m[1] !== 'live') return null;
  const decoded = Buffer.from(m[2], 'base64').toString('utf8');
  if (!decoded.endsWith('$')) return null;
  const host = decoded.slice(0, -1).toLowerCase();
  const domain = PRODUCTION_FAPI_HOST_RE.exec(host)?.[1];
  if (domain === undefined) return null;
  const app = new URL(origin).hostname;
  return app === domain || app.endsWith(`.${domain}`) ? host : null;
}

/** The production secret key from `env`, or AuthRefused. No message carries any of its value. */
export function productionSecretKey(env: NodeJS.ProcessEnv): string {
  const sk = env[PRODUCTION_SECRET_ENV];
  if (!sk) throw new AuthRefused(`sign-in refused: ${PRODUCTION_SECRET_ENV} is not set (role.signIn.mode "ticket" needs the production secret key)`);
  // The whole shape: a stray newline or quote would make fetch quote the header value in its error.
  if (!/^sk_live_[A-Za-z0-9_-]+$/.test(sk)) throw new AuthRefused(`sign-in refused: ${PRODUCTION_SECRET_ENV} is not a production secret key (sk_live_..., no spaces or quotes)`);
  return sk;
}

/**
 * A sign-in ticket for `userId` from Clerk's Backend API, from Node (never the page). The response must
 * name the same user. Neither the key nor the ticket is logged, and no error carries a response body.
 */
export async function signInTicket(
  secretKey: string, userId: string, timeoutMs: number, fetchImpl: typeof fetch = fetch, signal?: AbortSignal,
): Promise<string> {
  const bound = AbortSignal.timeout(timeoutMs);
  let res: Response;
  try {
    res = await fetchImpl('https://api.clerk.com/v1/sign_in_tokens', {
      method: 'POST', redirect: 'error',
      headers: { Authorization: `Bearer ${secretKey}`, 'Content-Type': 'application/json', 'User-Agent': BACKEND_API_USER_AGENT },
      body: JSON.stringify({ user_id: userId, expires_in_seconds: SIGN_IN_TICKET_TTL_SEC }),
      signal: signal ? AbortSignal.any([bound, signal]) : bound,
    });
  } catch (e) {
    signal?.throwIfAborted();
    throw new Error(`Clerk sign-in token: the request failed (${redactAuthText((e as Error).message).split(secretKey).join('sk_live_…')})`);
  }
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    const message = `Clerk sign-in token: HTTP ${res.status}`;
    // A wrong key or user fails the same way again; a 408, 429 or 5xx may not.
    if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) throw new AuthRefused(`sign-in refused: ${message}`);
    throw new Error(message);
  }
  const body = (await res.json().catch(() => null)) as { user_id?: unknown; token?: unknown } | null;
  if (!body) throw new Error('Clerk sign-in token: the response is not JSON');
  if (body.user_id !== userId) throw new AuthRefused('sign-in refused: Clerk returned a sign-in token for another user than role.signIn.production.userId');
  if (typeof body.token !== 'string' || !body.token) throw new Error('Clerk sign-in token: no token in the response');
  return body.token;
}

/** Percent escapes decoded iteratively until stable (up to `max` rounds: plain, nested, triple-encoded). */
export function unescapePercent(s: string, max = 3): string {
  let cur = s;
  for (let i = 0; i < max; i++) {
    const next = cur.replace(/%([0-9A-Fa-f]{2})/g, (_m, h: string) => String.fromCharCode(parseInt(h, 16)));
    if (next === cur) break;
    cur = next;
  }
  return cur;
}

/** Whether `body` looks like a multipart/form-data payload. */
export function isMultipartBody(body: string): boolean {
  return /^--[^\r\n]+\r?\n/.test(body) || /(?:^|\r?\n)content-disposition:\s*form-data\b/i.test(body);
}

/** Name/value pairs extracted from a multipart/form-data body. */
function multipartPairs(body: string): [string, string][] {
  const out: [string, string][] = [];
  const m = /^--([^\r\n]+)\r?\n/.exec(body);
  const parts = m ? body.split(new RegExp(`(?:^|\\r?\\n)--${m[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:--)?(?:\\r?\\n|$)`)) : [body];
  for (const part of parts) {
    const sep = part.indexOf('\r\n\r\n') >= 0 ? '\r\n\r\n' : part.indexOf('\n\n') >= 0 ? '\n\n' : '';
    if (!sep) continue;
    const idx = part.indexOf(sep);
    const headers = part.slice(0, idx);
    const disp = /(?:^|\r?\n)content-disposition:[^\r\n]*/i.exec(headers)?.[0];
    if (!disp) continue;
    const name = /\bname=(?:"([^"]*)"|([^;\s\r\n]+))/i.exec(disp);
    if (!name) continue;
    out.push([name[1] ?? name[2], part.slice(idx + sep.length)]);
  }
  return out;
}

/** The name/value pairs of a request body: a JSON body's (at any depth), a multipart body's, else a form body's. */
function bodyPairs(body: string): [string, string][] {
  const t = body.trimStart();
  if (t.startsWith('{') || t.startsWith('[')) {
    const out: [string, string][] = [];
    try {
      JSON.parse(t, (k: string, v: unknown) => {
        if (typeof v === 'string') out.push([k, v]);
        return v;
      });
      return out;
    } catch {
      /* not JSON after all: read as a form */
    }
  }
  if (isMultipartBody(body)) return multipartPairs(body);
  return [...new URLSearchParams(body)];
}

/** Whether `url` targets the Frontend API `host` directly or through a Clerk proxy path (`/__clerk/...`). */
export function isClerkFapiUrl(url: string, host: string | null): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  return (host !== null && u.origin === frontendApiOrigin(host)) || /(?:^|\/)__clerk(?:\/|$)/i.test(unescapePercent(u.pathname));
}

/**
 * The organization other than `orgId` that a request names, or null. Every request: an
 * `active_organization_id` (a session touch, setActive) in its query or body, and any configured
 * `forbiddenOrgIds` appearing as a standalone token in its URL, query or body. A request to the Frontend
 * API `host` (or a proxied `/__clerk/...` path) besides: an `organization_id` or `organization_slug`,
 * the id in an `/organizations/<id>` path, and anything shaped like a Clerk organization id (`org_` and
 * 20 or more letters and digits; a page path such as `org_settings` is none) anywhere in its URL or
 * body. An empty value (the personal account) names no organization.
 */
export function foreignOrgInRequest(
  url: string,
  body: string | null | undefined,
  host: string | null,
  orgId: string,
  forbiddenOrgIds?: readonly string[],
): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const decodedPath = unescapePercent(u.pathname);
  const onFapi = (host !== null && u.origin === frontendApiOrigin(host)) || /(?:^|\/)__clerk(?:\/|$)/i.test(decodedPath);
  for (const [k, v] of [...u.searchParams, ...(body ? bodyPairs(body) : [])]) {
    const names = k === 'active_organization_id' || (onFapi && (k === 'organization_id' || k === 'organization_slug'));
    if (names && v !== '' && v !== orgId) return v;
  }
  const haystack = unescapePercent(`${u.pathname}${u.search} ${body ?? ''}`);
  if (forbiddenOrgIds && forbiddenOrgIds.length > 0) {
    for (const bad of forbiddenOrgIds) {
      if (!bad || bad === orgId) continue;
      const re = new RegExp(`(?<![A-Za-z0-9_-])${bad.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9_-])`);
      if (re.test(haystack)) return bad;
    }
  }
  if (!onFapi) return null;
  for (const m of decodedPath.matchAll(/\/organizations\/(org_[A-Za-z0-9]+)/gi)) {
    if (m[1] !== orgId) return m[1];
  }
  // Bounded on the left, so the inside of a base64 token is never read as an id.
  for (const m of haystack.matchAll(/(?<![A-Za-z0-9_-])org_[A-Za-z0-9]{20,}/g)) {
    if (m[0] !== orgId) return m[0];
  }
  return null;
}

/** A Clerk session touch (`.../v1/client/sessions/<id>/touch`, what setActive sends), on any host (a proxied Frontend API included). */
export function isClerkSessionTouchPath(url: string): boolean {
  try {
    return /\/v1\/client\/sessions\/[^/]+\/touch\/?$/i.test(unescapePercent(new URL(url).pathname));
  } catch {
    return false;
  }
}

/** The query keys clerk-js puts on its Frontend API calls, with the values each may have. */
const CLERK_CALL_QUERY: Record<string, RegExp> = {
  __clerk_api_version: /^\d{4}-\d{2}-\d{2}$/,
  _clerk_js_version: /^\d{1,3}\.\d{1,4}\.\d{1,4}(-[A-Za-z0-9.]{1,40})?$/,
  _clerk_session_id: /^sess_[A-Za-z0-9]+$/,
};

/** A POST to the Frontend API `host` whose path matches, with only the query keys given (each once; never `_method`). */
function isFapiPost(url: string, method: string, host: string, path: RegExp, query: Record<string, RegExp> = CLERK_CALL_QUERY): boolean {
  if (method.toUpperCase() !== 'POST') return false;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.origin !== frontendApiOrigin(host) || !path.test(u.pathname) || u.username || u.password || url.includes('#')) return false;
  const seen = new Set<string>();
  for (const [k, v] of u.searchParams) {
    if (!Object.hasOwn(query, k) || seen.has(k) || !query[k].test(v)) return false;
    seen.add(k);
  }
  return true;
}

/** A form body whose keys all pass `known`, none twice; null otherwise (an unread body included). */
function formBody(body: string | null | undefined, known: (k: string) => boolean): Map<string, string> | null {
  if (body === undefined) return null;
  const out = new Map<string, string>();
  for (const [k, v] of new URLSearchParams(body ?? '')) {
    if (!known(k) || out.has(k)) return null;
    out.set(k, v);
  }
  return out;
}

/**
 * The one request that sets a session's active organization, naming `orgId`: clerk-js's session touch
 * (`POST <Frontend API>/v1/client/sessions/<id>/touch`, body `active_organization_id` and `intent`).
 * Another or no organization, any other field or query key, or another host: false.
 */
export function isClerkOrgTouch(url: string, method: string, host: string, body: string | null | undefined, orgId: string): boolean {
  const touchQuery = { ...CLERK_CALL_QUERY, _include_client: /^true$/ };
  if (!isFapiPost(url, method, host, /^\/v1\/client\/sessions\/sess_[A-Za-z0-9]+\/touch$/, touchQuery)) return false;
  const f = formBody(body, (k) => k === 'active_organization_id' || k === 'intent');
  return f !== null && f.get('active_organization_id') === orgId && /^[a-z_]{0,40}$/.test(f.get('intent') ?? '');
}

/**
 * The Frontend API writes the sign-in browser of mode "ticket" may send, and nothing else: the ticket
 * strategy's sign-in with this very ticket, the touch that makes `orgId` active (isClerkOrgTouch) and the
 * session token refresh naming no organization but `orgId`.
 */
export function isClerkTicketSignInWrite(url: string, method: string, host: string, body: string | null | undefined, orgId: string, ticket: string | null): boolean {
  if (foreignOrgInRequest(url, body, host, orgId) !== null) return false;
  if (isClerkOrgTouch(url, method, host, body, orgId)) return true;
  if (ticket !== null && isFapiPost(url, method, host, /^\/v1\/client\/sign_ins$/)) {
    // clerk-js adds locale, timezone (v6+), and, on this path, its bot-protection fields.
    const f = formBody(body, (k) => k === 'strategy' || k === 'ticket' || k === 'locale' || k === 'timezone' || k.startsWith('__clerk_protect_'));
    return f !== null && f.get('strategy') === 'ticket' && f.get('ticket') === ticket && /^[A-Za-z0-9/_+-]{0,64}$/.test(f.get('timezone') ?? '');
  }
  const refreshQuery = { ...CLERK_CALL_QUERY, debug: /^skip_cache$/, expired_token: /^[A-Za-z0-9_.-]+$/ };
  if (isFapiPost(url, method, host, /^\/v1\/client\/sessions\/sess_[A-Za-z0-9]+\/tokens(\/[A-Za-z0-9_-]+)?$/, refreshQuery)) {
    const f = formBody(body, (k) => k === 'organization_id' || k === 'token' || k === 'force_origin' || k === 'template' || k === 'tab_state');
    return f !== null && /^(|focused|visible|hidden)$/.test(f.get('tab_state') ?? '');
  }
  return false;
}
