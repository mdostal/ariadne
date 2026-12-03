// Test-user sign-in (D16, ported from PR #7): a Playwright storageState for a signed-in role, made with
// a Clerk DEVELOPMENT-instance test address. Clerk verifies any `+clerk_test` email with a fixed code on
// development instances only, so no password or secret is needed for an existing user, and the flow
// cannot sign in to a production instance: it refuses before any browser starts unless the app's own
// publishable key is pk_test_, the origin is allow-listed and the address is a test address.
//
// The browser is the read-only probe (src/crawl/probe-browser.ts) with every D3 layer, plus one narrow
// allowance: non-navigation writes to the Clerk Frontend API's /v1/ (the host the app's development key
// decodes to). Every other write, every WebSocket (Convex included) and every beacon stays blocked, so
// setup steps (`after`) cannot write to the app either. Docs: docs/auth.md.
import { chmodSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Page } from 'playwright';
import { signInFor, type CrawlConfig } from './config.ts';
import {
  AuthRefused, CLERK_STATE_SCRIPT, ClerkKeyError, discoverClerkDevInstance, frontendApiOrigin, preflight, testingToken,
  type ClerkDevInstance, type SignInConfig,
} from './clerk.ts';
import { openProbePage, type ProbePage } from './crawl/probe-browser.ts';
import { fetchRobots, robotsVerdict } from './crawl/robots.ts';
import { ariadneHome, confine, ensurePrivateDir, writePrivateAtomic } from './paths.ts';

export { AuthRefused } from './clerk.ts';

export interface AuthResult {
  storageState: string;
  /** True when the test user did not exist and was signed up. */
  created: boolean;
  /** Where the browser was when the session was saved. */
  finalUrl: string;
  tier: string | null;
  /** The Clerk Frontend API host the sign-in talked to. */
  frontendApi: string;
}

export interface SignInOptions {
  log?: (m: string) => void;
  env?: NodeJS.ProcessEnv;
}

/** The storageState path of a role that signs in, confined to ARIADNE_HOME/auth/ (0700). */
export function authStatePath(cfg: CrawlConfig): string {
  if (!cfg.role.storageState) throw new Error(`role ${cfg.role.name} has no storageState path to write`);
  const dir = join(ariadneHome(), 'auth');
  return confine(dir, cfg.role.storageState);
}

/**
 * How old the role's storageState is, in seconds, or null when it is missing. The run queue signs in
 * again when this is null or above role.signIn.maxAgeSec.
 */
export function storageStateAgeSec(cfg: CrawlConfig, now = Date.now()): number | null {
  if (!cfg.role.storageState) return null;
  try {
    return Math.max(0, (now - statSync(cfg.role.storageState).mtimeMs) / 1000);
  } catch {
    return null;
  }
}

/** Why a sign-in must run before a chunk (missing or too old), or null when the session file is fresh. */
export function signInDue(cfg: CrawlConfig, now = Date.now()): string | null {
  const s = signInFor(cfg);
  if (!s) return null;
  const age = storageStateAgeSec(cfg, now);
  if (age === null) return 'no storageState yet';
  if (age > s.maxAgeSec) return `storageState is ${Math.round(age)} s old (role.signIn.maxAgeSec ${s.maxAgeSec})`;
  return null;
}

/** Reads the app's development key for sign-in: the sign-in page first, then safety.clerkDevHandshake.keyPaths. */
async function devInstanceFor(cfg: CrawlConfig, s: SignInConfig, origin: string): Promise<ClerkDevInstance> {
  const paths = [...new Set([s.signInPath, ...(cfg.safety.clerkDevHandshake?.keyPaths ?? [])])];
  const blockRes = cfg.safety.blockRequestPatterns.map((p) => new RegExp(p, 'i'));
  let robots: Awaited<ReturnType<typeof fetchRobots>> | null = null;
  try {
    return await discoverClerkDevInstance(origin, paths, {
      userAgent: cfg.userAgentSuffix,
      timeoutMs: s.timeoutMs,
      refuse: async (u) => {
        const b = blockRes.find((r) => r.test(u));
        if (b) return `matches blockRequestPatterns /${b.source}/`;
        if (!cfg.safety.respectRobots) return null;
        robots ??= await fetchRobots(origin, { userAgent: cfg.userAgentSuffix });
        const v = robotsVerdict(robots, u);
        return v.allowed ? null : `robots.txt: ${v.reason}`;
      },
    });
  } catch (e) {
    if (e instanceof ClerkKeyError) throw new AuthRefused(`sign-in refused: ${e.message}`);
    throw e;
  }
}

/**
 * An error or URL text fit for a log: the first line of a Playwright error (its call log lists
 * request URLs and headers), with Clerk's session-bearing query values cut (testing token,
 * dev-browser JWT, session id, handshake payload).
 */
export function redactAuthText(t: string): string {
  const first = t.split(/\n(?:Call log:|=+ logs =+)/)[0];
  return first.replace(/(__clerk_testing_token|__clerk_db_jwt|_clerk_session_id|__clerk_handshake|__session)=[^&\s"']+/g, '$1=…');
}

/** Escapes a string for a RegExp source. */
function reEscape(v: string): string {
  return v.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
}

/**
 * Signs the role's test user in (creating it on first use) and writes role.storageState (0600,
 * atomically, under ARIADNE_HOME/auth/). The caller holds the crawl lock (`ariadne auth` takes it; the
 * run queue's worker already holds it). Fails within role.signIn.totalTimeoutMs.
 */
export async function signInTestUser(cfg: CrawlConfig, o: SignInOptions = {}): Promise<AuthResult> {
  const log = o.log ?? console.log;
  const env = o.env ?? process.env;
  const s = signInFor(cfg);
  if (!s) throw new Error(`role ${cfg.role.name} has no signIn config`);
  const out = authStatePath(cfg);
  const origin = new URL(cfg.startUrl).origin;
  // Everything that can refuse without a request, then the app's key, then the browser.
  preflight(cfg.startUrl, s, 'pk_test_unchecked');
  const tierKey = s.tier ? env[s.tier.keyEnv] : undefined;
  if (s.tier && !tierKey) throw new AuthRefused(`role ${cfg.role.name} needs tier "${s.tier.value}" but ${s.tier.keyEnv} is not set`);
  const inst = await devInstanceFor(cfg, s, origin);
  preflight(cfg.startUrl, s, inst.publishableKey);
  log(`clerk: development instance ${inst.host} (key read from ${inst.keyUrl})`);
  const token = await testingToken(s, env);

  const fapi = frontendApiOrigin(inst.host);
  // The sign-in pages themselves may be on excludeRoutes (a crawl never visits them): this browser only
  // signs in. It starts with no session (never the old storageState): every sign-in is a fresh one.
  const probe = await openProbePage({ ...cfg, excludeRoutes: [], role: { ...cfg.role, storageState: null } }, {
    url: new URL(s.signInPath, origin).href,
    viewport: { width: 1280, height: 800 },
    clerk: inst,
    mutatingAllow: [new RegExp(`^${reEscape(fapi)}/v1/`)],
    log,
  });
  let timer: NodeJS.Timeout | undefined;
  try {
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`sign-in did not finish within role.signIn.totalTimeoutMs (${s.totalTimeoutMs} ms)`)), s.totalTimeoutMs);
    });
    const signing = run();
    // On the deadline the browser is closed (finally) and `signing` rejects later: handled here.
    signing.catch(() => {});
    return await Promise.race([signing, deadline]);
  } catch (e) {
    // A screenshot next to the storageState (ARIADNE_HOME/auth, 0600) says why a sign-in failed.
    const shot = out.replace(/\.json$/, '') + '-failure.png';
    try {
      ensurePrivateDir(dirname(shot));
      await probe.page.screenshot({ path: shot, fullPage: true, timeout: 10_000 });
      chmodSync(shot, 0o600);
    } catch {
      /* the page is gone */
    }
    let at = '';
    try {
      at = probe.page.url();
    } catch {
      /* no page */
    }
    throw Object.assign(new Error(`${redactAuthText(e instanceof Error ? e.message : String(e))}\n(at ${redactAuthText(at)}; screenshot ${shot})`), { refused: e instanceof AuthRefused });
  } finally {
    clearTimeout(timer);
    // Routes still in flight when the browser closes would reject outside any await.
    await probe.page.context().unrouteAll({ behavior: 'ignoreErrors' }).catch(() => {});
    await probe.close();
  }

  async function run(): Promise<AuthResult> {
    const page = probe.page;
    page.setDefaultTimeout(s!.timeoutMs);
    if (token) {
      // What @clerk/testing does: the token on every Frontend API call, and the client marked
      // captcha-bypassed. Registered after the probe's route, so it runs first; it covers the Frontend
      // API's /v1/ only, the one place this browser may write to.
      await page.context().route(`${fapi}/v1/**`, async (route) => {
        try {
          const url = new URL(route.request().url());
          url.searchParams.set('__clerk_testing_token', token);
          const res = await route.fetch({ url: url.href });
          if (!(res.headers()['content-type'] ?? '').includes('json')) return await route.fulfill({ response: res });
          type C = { captcha_bypass?: boolean } | undefined;
          const json = (await res.json().catch(() => null)) as { response?: C; client?: C } | null;
          if (!json) return await route.fulfill({ response: res });
          if (json.response?.captcha_bypass === false) json.response.captcha_bypass = true;
          if (json.client?.captcha_bypass === false) json.client.captcha_bypass = true;
          return await route.fulfill({ response: res, json });
        } catch {
          // The browser is closing, or the call failed: the request fails. Never an unhandled
          // rejection (it would take the queue worker down and print the call's URL, token included).
          await route.abort().catch(() => {});
        }
      });
      log('clerk: testing token in use');
    }
    // Writes the browser refused while signing in (method, origin and path only; never a body): the
    // app's own requests, which stay blocked, are what a report needs to explain an onboarding stop.
    const refusedWrites = new Set<string>();
    page.on('requestfailed', (r) => {
      if (r.method() === 'GET' || r.method() === 'HEAD' || !/BLOCKED_BY_CLIENT/.test(r.failure()?.errorText ?? '')) return;
      let where = r.url();
      try {
        const u = new URL(where);
        where = u.origin + u.pathname;
      } catch {
        /* as is */
      }
      const key = `${r.method()} ${where}`;
      if (!refusedWrites.has(key)) log(`  blocked: ${key} (a write; only the Clerk Frontend API may be written to)`);
      refusedWrites.add(key);
    });
    await gotoAndLoad(probe, page, new URL(s!.signInPath, origin).href, s!);
    let created = false;
    if ((await enterEmailAndCode(page, s!)) === 'no-account') {
      log(`no account for ${s!.email}; signing up${token ? '' : ' (no testing token: the sign-up bot check may stop this; see docs/auth.md)'}`);
      await gotoAndLoad(probe, page, new URL(s!.signUpPath, origin).href, s!);
      if ((await enterEmailAndCode(page, s!)) !== 'ok') throw new Error('sign-up did not reach the code step');
      created = true;
    }
    const done = new RegExp(s!.donePath);
    const signedIn = (u: URL): boolean => u.origin === origin && done.test(u.pathname);
    const reached = await page.waitForURL(signedIn, { timeout: Math.min(s!.timeoutMs, 15_000) }).then(() => true, () => false);
    if (!reached) {
      // Clerk created the session, but the app finishes sign-in with a request of its own (Next.js:
      // the server action @clerk/nextjs runs after setActive), and that write is refused here. A new
      // load of the sign-in page reads the session from the Frontend API and redirects as signed in.
      log(`sign-in did not leave ${new URL(page.url()).pathname} (the app's own post-sign-in request is refused); loading ${s!.signInPath} again to pick up the session`);
      await gotoAndLoad(probe, page, new URL(s!.signInPath, origin).href, s!);
    }
    await page.waitForURL(signedIn, { timeout: s!.timeoutMs });
    await page.waitForFunction(() => !!(window as unknown as { Clerk?: { user?: unknown } }).Clerk?.user, null, { timeout: s!.timeoutMs });
    log(`signed in as ${s!.email}${created ? ' (new account)' : ''}: ${new URL(page.url()).pathname}`);

    for (const step of s!.after) {
      if (step.goto) await probe.goto(new URL(step.goto, origin).href);
      if (step.click) {
        const el = byName(page, new RegExp(step.click, 'i'));
        const shown = await el.waitFor({ timeout: step.optional ? 8000 : s!.timeoutMs }).then(() => true, () => false);
        if (shown) await el.click();
        else if (!step.optional) throw new Error(`setup step: no control /${step.click}/ on ${page.url()}`);
      }
      if (step.waitForPath) {
        const re = new RegExp(step.waitForPath);
        await page.waitForURL((u) => re.test(u.pathname), { timeout: s!.timeoutMs });
      }
      await page.waitForTimeout(cfg.politeness.actionDelayMs);
    }

    let tier: string | null = null;
    if (s!.tier && tierKey) {
      const res = await page.request.post(new URL(s!.tier.endpoint, origin).href, {
        data: { tier: s!.tier.value }, headers: { [s!.tier.header]: tierKey }, failOnStatusCode: false,
      });
      if (!res.ok()) throw new Error(`tier ${s!.tier.value}: HTTP ${res.status()}`);
      tier = s!.tier.value;
      await probe.goto(page.url());
      log(`tier set to ${tier}`);
    }

    // The session, never printed: 0600, written atomically, in ARIADNE_HOME/auth/ (0700).
    const state = await page.context().storageState();
    ensurePrivateDir(ariadneHome());
    mkdirSync(dirname(out), { recursive: true, mode: 0o700 });
    ensurePrivateDir(dirname(out));
    writePrivateAtomic(out, JSON.stringify(state));
    return { storageState: out, created, finalUrl: page.url(), tier, frontendApi: inst.host };
  }
}

/** Loads a sign-in page through the probe and waits for Clerk; the page's live key must be the one checked before. */
async function gotoAndLoad(probe: ProbePage, page: Page, url: string, s: SignInConfig): Promise<void> {
  await probe.goto(url);
  await page.waitForFunction(() => !!(window as unknown as { Clerk?: { loaded?: boolean } }).Clerk?.loaded, null, { timeout: s.timeoutMs });
  const live = (await page.evaluate(CLERK_STATE_SCRIPT)) as { publishableKey: string | null } | null;
  if (probe.clerk && live?.publishableKey && live.publishableKey !== probe.clerk.publishableKey) {
    throw new AuthRefused(`sign-in refused: the page's Clerk key is not the development key read from ${probe.clerk.keyUrl}`);
  }
}

const byName = (page: Page, re: RegExp) =>
  page.getByRole('button', { name: re }).or(page.getByRole('link', { name: re })).filter({ visible: true }).first();

async function enterEmailAndCode(page: Page, s: SignInConfig): Promise<'ok' | 'no-account'> {
  const email = page.getByLabel(/email address/i).first();
  await email.waitFor({ timeout: s.timeoutMs });
  await email.fill(s.email);
  const password = page.getByLabel(/^password$/i);
  if (await password.isVisible().catch(() => false)) {
    // Sign-up may ask for one; it is never used again (sign-in always comes back through the code).
    await password.fill(`Ariadne-${Date.now()}-${Math.random().toString(36).slice(2)}!`);
  }
  await page.getByRole('button', { name: /^continue$/i }).first().click();
  const code = page.getByLabel(/verification code|enter code/i).first();
  const noAccount = page.getByText(/couldn.t find your account|no account found|not found/i).first();
  const which = await Promise.race([
    code.waitFor({ timeout: s.timeoutMs }).then(() => 'code' as const),
    noAccount.waitFor({ timeout: s.timeoutMs }).then(() => 'no-account' as const),
  ]);
  if (which === 'no-account') return 'no-account';
  await code.click();
  await page.keyboard.type(s.code);
  return 'ok';
}
