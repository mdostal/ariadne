// Test-user sign-in: produce a Playwright storageState for a signed-in role, using a Clerk
// development-instance test address. Clerk verifies any `+clerk_test` email with a fixed code on
// development instances only, so no password or secret is needed, and the same flow cannot sign
// in to a production instance (it refuses before typing anything if the page's Clerk key is not
// `pk_test_`). Docs: docs/auth.md.
import { chromium, type BrowserContext, type Page } from 'playwright';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { CrawlConfig } from './config.ts';
import { installRequestGuards } from './actions.ts';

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
  /** Origins where signing in is allowed at all (dev deployments only). */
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
  timeoutMs: number;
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
  timeoutMs: 60000,
  testingToken: { secretKeyEnv: 'CLERK_SECRET_KEY', tokenEnv: 'CLERK_TESTING_TOKEN' },
};

/** role.signIn over the defaults. */
export function signInConfig(cfg: CrawlConfig): SignInConfig {
  return { ...SIGN_IN_DEFAULTS, ...cfg.role.signIn! };
}

export class AuthRefused extends Error {}

/** Checks done before any field is typed. Pure, so it is unit-tested. */
export function preflight(startUrl: string, s: SignInConfig, publishableKey: string | null): void {
  const origin = new URL(startUrl).origin;
  if (!s.allowedOrigins.includes(origin)) {
    throw new AuthRefused(`sign-in refused: ${origin} is not in role.signIn.allowedOrigins (dev deployments only)`);
  }
  if (!new RegExp(s.emailPattern, 'i').test(s.email)) {
    throw new AuthRefused(`sign-in refused: ${s.email} is not a test address (must match /${s.emailPattern}/)`);
  }
  if (!publishableKey) throw new AuthRefused('sign-in refused: no Clerk publishable key found on the sign-in page');
  if (!new RegExp(s.publishableKeyPattern).test(publishableKey)) {
    throw new AuthRefused(`sign-in refused: Clerk key ${publishableKey.slice(0, 8)}… is not a development instance`);
  }
}

/** Clerk's Frontend API host, encoded in the publishable key: pk_test_<base64("host$")>. */
export function frontendApiFromKey(pk: string): string | null {
  const m = pk.match(/^pk_(test|live)_(.+)$/);
  if (!m) return null;
  const host = Buffer.from(m[2], 'base64').toString('utf8');
  return host.endsWith('$') && /^[a-z0-9.-]+$/i.test(host.slice(0, -1)) ? host.slice(0, -1) : null;
}

/** A testing token from the env, or from Clerk's Backend API with a development secret key. */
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

/** Adds the testing token to every Frontend API call and marks the client captcha-bypassed (what @clerk/testing does). */
async function useTestingToken(context: BrowserContext, fapi: string, token: string): Promise<void> {
  await context.route(`https://${fapi}/v1/**`, async (route) => {
    const url = new URL(route.request().url());
    url.searchParams.set('__clerk_testing_token', token);
    const res = await route.fetch({ url: url.href });
    if (!(res.headers()['content-type'] ?? '').includes('json')) return route.fulfill({ response: res });
    type C = { captcha_bypass?: boolean } | undefined;
    const json = (await res.json().catch(() => null)) as { response?: C; client?: C } | null;
    if (!json) return route.fulfill({ response: res });
    if (json.response?.captcha_bypass === false) json.response.captcha_bypass = true;
    if (json.client?.captcha_bypass === false) json.client.captcha_bypass = true;
    return route.fulfill({ response: res, json });
  });
}

async function publishableKey(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const w = window as unknown as { Clerk?: { publishableKey?: string } };
    if (w.Clerk?.publishableKey) return w.Clerk.publishableKey;
    const m = document.documentElement.innerHTML.match(/pk_(test|live)_[A-Za-z0-9$]+/);
    return m ? m[0] : null;
  });
}

const byName = (page: Page, re: RegExp) =>
  page.getByRole('button', { name: re }).or(page.getByRole('link', { name: re })).filter({ visible: true }).first();

async function enterEmailAndCode(page: Page, s: SignInConfig): Promise<'ok' | 'no-account'> {
  const email = page.getByLabel(/email address/i).first();
  await email.waitFor({ timeout: s.timeoutMs });
  await email.fill(s.email);
  const password = page.getByLabel(/^password$/i);
  if (await password.isVisible().catch(() => false)) {
    // Sign-up may ask for one; it is never used again (we always come back through the code).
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

export interface AuthResult {
  storageState: string;
  created: boolean;
  finalUrl: string;
  tier: string | null;
}

/** Signs the role's test user in (creating it on first use) and writes role.storageState. */
export async function signInTestUser(cfg: CrawlConfig, log: (m: string) => void = console.log): Promise<AuthResult> {
  if (!cfg.role.signIn) throw new Error(`role ${cfg.role.name} has no signIn config`);
  const s = signInConfig(cfg);
  if (!cfg.role.storageState) throw new Error(`role ${cfg.role.name} has no storageState path to write`);
  const origin = new URL(cfg.startUrl).origin;
  const tierKey = s.tier ? process.env[s.tier.keyEnv] : undefined;
  if (s.tier && !tierKey) throw new AuthRefused(`role ${cfg.role.name} needs tier "${s.tier.value}" but ${s.tier.keyEnv} is not set`);

  const browser = await chromium.launch({ headless: cfg.headless });
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
    // Sign-up needs Clerk's POSTs, so only the analytics block applies here; nothing in the app is clicked
    // except the configured setup steps.
    await installRequestGuards(context, { ...cfg, safety: { ...cfg.safety, blockMutatingRequests: false, webSocketBlock: [] } }, () => {});
    const page = await context.newPage();
    page.setDefaultTimeout(s.timeoutMs);
    try {
      return await signInOnPage(page, context, cfg as CrawlConfig & { role: { storageState: string } }, s, origin, tierKey, log);
    } catch (e) {
      // A screenshot next to the storageState (git-ignored) says why a sign-in failed.
      const shot = cfg.role.storageState.replace(/\.json$/, '') + '-failure.png';
      mkdirSync(dirname(shot), { recursive: true });
      await page.screenshot({ path: shot, fullPage: true }).catch(() => {});
      throw new Error(`${e instanceof Error ? e.message : e}\n(at ${page.url()}; screenshot ${shot})`);
    }
  } finally {
    await browser.close();
  }
}

async function signInOnPage(
  page: Page, context: BrowserContext, cfg: CrawlConfig & { role: { storageState: string } }, s: SignInConfig, origin: string,
  tierKey: string | undefined, log: (m: string) => void,
): Promise<AuthResult> {
  {
    await page.goto(new URL(s.signInPath, origin).href, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!(window as unknown as { Clerk?: { loaded?: boolean } }).Clerk?.loaded, null, { timeout: s.timeoutMs }).catch(() => {});
    const pk = await publishableKey(page);
    preflight(cfg.startUrl, s, pk);
    const token = await testingToken(s);
    const fapi = frontendApiFromKey(pk!);
    if (token && fapi) {
      await useTestingToken(context, fapi, token);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => !!(window as unknown as { Clerk?: { loaded?: boolean } }).Clerk?.loaded, null, { timeout: s.timeoutMs }).catch(() => {});
      log('Clerk testing token in use');
    }

    let created = false;
    if ((await enterEmailAndCode(page, s)) === 'no-account') {
      log(`no account for ${s.email}; signing up${token ? '' : ' (no testing token: the sign-up bot check may stop this; see docs/auth.md)'}`);
      await page.goto(new URL(s.signUpPath, origin).href, { waitUntil: 'domcontentloaded' });
      if ((await enterEmailAndCode(page, s)) !== 'ok') throw new Error('sign-up did not reach the code step');
      created = true;
    }
    const done = new RegExp(s.donePath);
    await page.waitForURL((u) => done.test(u.pathname), { timeout: s.timeoutMs });
    log(`signed in as ${s.email}${created ? ' (new account)' : ''}: ${page.url()}`);

    for (const step of s.after) {
      if (step.goto) await page.goto(new URL(step.goto, origin).href, { waitUntil: 'domcontentloaded' });
      if (step.click) {
        const el = byName(page, new RegExp(step.click, 'i'));
        const shown = await el.waitFor({ timeout: step.optional ? 8000 : s.timeoutMs }).then(() => true, () => false);
        if (shown) await el.click();
        else if (!step.optional) throw new Error(`setup step: no control /${step.click}/ on ${page.url()}`);
      }
      if (step.waitForPath) {
        const re = new RegExp(step.waitForPath);
        await page.waitForURL((u) => re.test(u.pathname), { timeout: s.timeoutMs });
      }
      await page.waitForTimeout(cfg.politeness.actionDelayMs);
    }

    let tier: string | null = null;
    if (s.tier && tierKey) {
      const res = await page.request.post(new URL(s.tier.endpoint, origin).href, {
        data: { tier: s.tier.value },
        headers: { [s.tier.header]: tierKey },
        failOnStatusCode: false,
      });
      if (!res.ok()) throw new Error(`tier ${s.tier.value}: ${res.status()} ${(await res.text()).slice(0, 200)}`);
      tier = s.tier.value;
      // Refresh the session so the new plan is in the JWT the crawl starts with.
      await page.reload({ waitUntil: 'domcontentloaded' });
      log(`tier set to ${tier}`);
    }

    mkdirSync(dirname(cfg.role.storageState), { recursive: true });
    await context.storageState({ path: cfg.role.storageState });
    return { storageState: cfg.role.storageState, created, finalUrl: page.url(), tier };
  }
}
