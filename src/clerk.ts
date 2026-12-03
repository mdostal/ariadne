// Clerk, browser-free (src/read bundles config.ts, which imports the types here): the sign-in config
// of a role (`role.signIn`), the checks made before anything is typed, the Frontend API host a
// publishable key encodes, the testing token, and the one off-origin hop a Clerk DEVELOPMENT
// instance needs: its dev-browser handshake. Ported from PR #7 (PANT-1390/1574) onto the dev crawler;
// the browser half is src/auth.ts. Docs: docs/auth.md, decisions D16.

export interface SignInStep {
  /** Navigate to this path (relative to the origin) or URL. */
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
  /** POST endpoint on the app origin, e.g. /api/dev/set-tier. */
  endpoint: string;
  /** Header that carries the key. */
  header: string;
}

export interface SignInConfig {
  kind: 'clerk-test-email';
  /** The test address. Must match `emailPattern`. */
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

export const SIGN_IN_DEFAULTS: Omit<SignInConfig, 'email'> = {
  kind: 'clerk-test-email',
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
  totalTimeoutMs: 300_000,
  maxAgeSec: 6 * 3600,
  testingToken: { secretKeyEnv: 'CLERK_SECRET_KEY', tokenEnv: 'CLERK_TESTING_TOKEN' },
};

/** The keys role.signIn may carry. */
export const SIGN_IN_KEYS = Object.keys({ ...SIGN_IN_DEFAULTS, email: '' });

/** role.signIn over the defaults. */
export function resolveSignIn(signIn: Partial<SignInConfig> & { email: string }): SignInConfig {
  return { ...SIGN_IN_DEFAULTS, ...signIn, testingToken: { ...SIGN_IN_DEFAULTS.testingToken, ...(signIn.testingToken ?? {}) } };
}

/** Errors in a role.signIn (validate() reports them with the config's other errors). */
export function signInErrors(v: unknown): string[] {
  const errs: string[] = [];
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return ['role.signIn must be an object'];
  const s = v as Record<string, unknown>;
  for (const k of Object.keys(s)) if (!SIGN_IN_KEYS.includes(k)) errs.push(`role.signIn.${k} is not a setting (known: ${SIGN_IN_KEYS.join(', ')})`);
  if (typeof s.email !== 'string' || !s.email) errs.push('role.signIn.email is required');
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
  for (const k of ['timeoutMs', 'totalTimeoutMs', 'maxAgeSec'] as const) {
    if (!(Number.isSafeInteger(r[k]) && r[k] > 0)) errs.push(`role.signIn.${k} must be a positive integer`);
  }
  if (r.kind !== 'clerk-test-email') errs.push('role.signIn.kind must be "clerk-test-email"');
  return errs;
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

/** The host part of a Frontend API: a DNS name, plus a port only for a loopback test server. */
const FAPI_HOST_RE = /^[a-z0-9.-]+$/i;
const LOOPBACK_FAPI_RE = /^(localhost|127\.0\.0\.1):\d{1,5}$/;
const PK_RE = /^pk_(test|live)_([A-Za-z0-9+/=_-]+)$/;

/**
 * Clerk's Frontend API host, encoded in the publishable key: pk_(test|live)_<base64("host$")>.
 * A port is accepted only on a loopback host (the fixture server); anything else is null.
 */
export function frontendApiFromKey(pk: string): string | null {
  const m = pk.match(PK_RE);
  if (!m) return null;
  const host = Buffer.from(m[2], 'base64').toString('utf8');
  if (!host.endsWith('$')) return null;
  const h = host.slice(0, -1).toLowerCase();
  return FAPI_HOST_RE.test(h) || LOOPBACK_FAPI_RE.test(h) ? h : null;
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
 * app's own development key, and `redirect_url` returns to one of `origins`. Nothing else on that
 * host (or any other) passes.
 */
export function isClerkHandshake(url: string, host: string, origins: ReadonlySet<string> | readonly string[]): boolean {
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
    return set.has(new URL(back[0]).origin);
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

export interface DiscoverOptions {
  /** User agent of the request (the crawl's suffix is enough; the page is plain GET HTML). */
  userAgent: string;
  /** Refuses a URL before it is requested (robots.txt, blockRequestPatterns); null allows it. */
  refuse?: (url: string) => Promise<string | null> | string | null;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** Bodies longer than this are read only this far. */
  maxBytes?: number;
}

export class ClerkKeyError extends Error {}

/**
 * Reads the app's Clerk publishable key from its own pages, before any browser loads them: a plain
 * GET (no redirects followed; `Accept: *\/*`, so Clerk's middleware answers with the page instead of
 * the handshake) of each `keyPaths` entry on `origin`, in order, until one carries exactly one key.
 * The key must be a development key (pk_test_) that decodes to a Frontend API host; a production key,
 * two different keys, or none at all is a ClerkKeyError. Nothing is sent but these GETs.
 */
export async function discoverClerkDevInstance(origin: string, keyPaths: readonly string[], o: DiscoverOptions): Promise<ClerkDevInstance> {
  const f = o.fetchImpl ?? fetch;
  const max = o.maxBytes ?? 4 * 1024 * 1024;
  const tried: string[] = [];
  for (const p of keyPaths) {
    const url = new URL(p, origin).href;
    if (new URL(url).origin !== origin) throw new ClerkKeyError(`safety.clerkDevHandshake.keyPaths: ${p} leaves ${origin}`);
    const why = await o.refuse?.(url);
    if (why) {
      tried.push(`${url} (not requested: ${why})`);
      continue;
    }
    let html: string;
    try {
      const res = await f(url, { redirect: 'manual', headers: { accept: '*/*', 'user-agent': o.userAgent }, signal: AbortSignal.timeout(o.timeoutMs ?? 30_000) });
      if (res.status !== 200) {
        tried.push(`${url} (HTTP ${res.status})`);
        await res.body?.cancel().catch(() => {});
        continue;
      }
      html = await readCapped(res, max);
    } catch (e) {
      tried.push(`${url} (${(e as Error).message.split('\n')[0]})`);
      continue;
    }
    const keys = publishableKeysIn(html);
    if (keys.length === 0) {
      tried.push(`${url} (no publishable key)`);
      continue;
    }
    if (keys.length > 1) throw new ClerkKeyError(`${url} carries ${keys.length} different Clerk publishable keys; refusing to guess which one the app uses`);
    const pk = keys[0];
    if (!pk.startsWith('pk_test_')) throw new ClerkKeyError(`${url} uses a production Clerk key (${pk.slice(0, 8)}…): the dev-browser handshake is for development instances only`);
    const host = frontendApiFromKey(pk);
    if (!host) throw new ClerkKeyError(`${url}: the Clerk key does not decode to a Frontend API host`);
    return { publishableKey: pk, host, keyUrl: url };
  }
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
  s: SignInConfig, env: NodeJS.ProcessEnv = process.env, fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
  const direct = env[s.testingToken.tokenEnv];
  if (direct) return direct;
  const sk = env[s.testingToken.secretKeyEnv];
  if (!sk) return null;
  if (!sk.startsWith('sk_test_')) throw new AuthRefused(`sign-in refused: ${s.testingToken.secretKeyEnv} is not a development secret key`);
  const res = await fetchImpl('https://api.clerk.com/v1/testing_tokens', { method: 'POST', headers: { Authorization: `Bearer ${sk}` } });
  if (!res.ok) throw new Error(`Clerk testing token: HTTP ${res.status}`);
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

/** The page script that reads Clerk's live user and org, or null when Clerk is not loaded on the page. */
export const CLERK_STATE_SCRIPT = `(() => {
  const c = window.Clerk;
  if (!c || !c.loaded) return null;
  return { user: (c.user && c.user.id) || null, org: (c.organization && c.organization.id) || null, publishableKey: typeof c.publishableKey === 'string' ? c.publishableKey : null };
})()`;
