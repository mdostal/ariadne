// Signed-in storageState for an EXISTING test account, through a Clerk sign-in token ("ticket").
// PANT-1574. The account list comes from a Portunus profile (JSON, injected as an env var); the
// token is minted with the instance's secret key, which is read at the boundary (env var or GCP
// Secret Manager through gcloud) and never logged or written anywhere. Docs: docs/signed-in-crawls.md.
//
// Before minting, the Backend API must confirm that the user id belongs to the profile's email and
// that the email is a test address (allowlist), so a wrong id in a profile can never sign in as a
// real person. The org to crawl in is activated together with the session, so the browser never
// renders a page in another org (the test user is also an admin of a real customer's org).
import { chromium, type Page } from 'playwright';
import { execFile } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { promisify } from 'node:util';
import { installRequestGuards } from './actions.ts';
import { frontendApiFromKey } from './auth.ts';
import type { CrawlConfig } from './config.ts';

export class TicketSignInRefused extends Error {}

/** One account of the profile, normalized. */
export interface TestAccount {
  key: string;
  email: string;
  userId: string;
  /** Organization to make active; null = personal (no org). */
  useOrgId: string | null;
  /** Organizations this account must never be active in. */
  forbiddenOrgIds: string[];
}

type Json = Record<string, unknown>;
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const pick = (o: Json, ...keys: string[]): unknown => keys.map((k) => o[k]).find((v) => v !== undefined);
const strList = (v: unknown): string[] => (Array.isArray(v) ? v.map(str).filter((x): x is string => !!x) : []);

/**
 * The account `key` from the profile JSON. Accepts accounts at the top level or under `accounts`,
 * and snake_case or camelCase fields (`user_id`/`userId`/`clerk_user_id`, `use_org_id`/`useOrgId`/
 * `org_id`, `forbidden_org_ids`/`avoid_org_ids`/`exclude_org_ids`, per account or top level).
 * Every account must name its org explicitly (`use_org_id: null` for personal), so a missing
 * field can never fall through to whatever org the session had last.
 */
export function parseProfile(text: string, key: string): TestAccount {
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch {
    throw new TicketSignInRefused('test-account profile is not valid JSON'); // never echo the text
  }
  if (!root || typeof root !== 'object' || Array.isArray(root)) throw new TicketSignInRefused('test-account profile must be a JSON object');
  const r = root as Json;
  const accounts = (r.accounts && typeof r.accounts === 'object' && !Array.isArray(r.accounts) ? r.accounts : r) as Json;
  const a = accounts[key];
  if (!a || typeof a !== 'object' || Array.isArray(a)) {
    const known = Object.keys(accounts).filter((k) => accounts[k] && typeof accounts[k] === 'object' && 'email' in (accounts[k] as Json));
    throw new TicketSignInRefused(`no account "${key}" in the test-account profile (known: ${known.join(', ') || 'none'})`);
  }
  const acc = a as Json;
  const email = str(acc.email);
  const userId = str(pick(acc, 'user_id', 'userId', 'clerk_user_id', 'clerkUserId'));
  if (!email || !userId) throw new TicketSignInRefused(`account "${key}" needs email and user_id`);
  const orgRaw = pick(acc, 'use_org_id', 'useOrgId', 'org_id', 'orgId');
  if (orgRaw === undefined) throw new TicketSignInRefused(`account "${key}" must set use_org_id (null for no org)`);
  const useOrgId = orgRaw === null ? null : str(orgRaw);
  if (orgRaw !== null && !useOrgId) throw new TicketSignInRefused(`account "${key}": use_org_id must be an org id or null`);
  const forbidden = [
    ...strList(pick(r, 'forbidden_org_ids', 'forbiddenOrgIds', 'avoid_org_ids', 'exclude_org_ids')),
    ...strList(pick(acc, 'forbidden_org_ids', 'forbiddenOrgIds', 'avoid_org_ids', 'exclude_org_ids')),
  ];
  return { key, email, userId, useOrgId, forbiddenOrgIds: [...new Set(forbidden)] };
}

/** True when the storageState file exists and is younger than maxAgeHours. */
export function isFresh(path: string, maxAgeHours: number, now = Date.now()): boolean {
  if (!existsSync(path)) return false;
  return now - statSync(path).mtimeMs < maxAgeHours * 3600_000;
}

export interface SecretSource {
  /** Env var that may hold the secret key directly (set by `portunus inject`, for example). */
  env: string;
  /** Else GCP Secret Manager through gcloud. */
  gcp?: { project: string; secret: string; version?: string; account?: string | null; impersonate?: string | null } | null;
}

export type Exec = (cmd: string, args: string[]) => Promise<string>;
const defaultExec: Exec = async (cmd, args) => (await promisify(execFile)(cmd, args, { maxBuffer: 1 << 20 })).stdout;

/** The Clerk secret key. The value is returned, never printed; errors never include it. */
export async function readSecretKey(src: SecretSource, env: NodeJS.ProcessEnv = process.env, exec: Exec = defaultExec): Promise<string> {
  const direct = env[src.env]?.trim();
  if (direct) return direct;
  if (!src.gcp) throw new TicketSignInRefused(`no Clerk secret key: set ${src.env} (e.g. through Portunus)`);
  const g = src.gcp;
  const args = ['secrets', 'versions', 'access', g.version ?? 'latest', `--secret=${g.secret}`, `--project=${g.project}`];
  if (g.account) args.push(`--account=${g.account}`);
  if (g.impersonate) args.push(`--impersonate-service-account=${g.impersonate}`);
  let out: string;
  try {
    out = await exec('gcloud', args);
  } catch (e) {
    // gcloud's stderr names the secret and the account, never the value.
    const msg = (e as { stderr?: string }).stderr?.trim().split('\n').slice(-1)[0] ?? (e as Error).message.split('\n')[0];
    throw new TicketSignInRefused(`could not read ${g.project}/${g.secret} with gcloud and ${src.env} is not set: ${msg}`);
  }
  const key = out.trim();
  if (!key) throw new TicketSignInRefused(`${g.project}/${g.secret} is empty`);
  return key;
}

export interface TicketPolicy {
  /** Origins where this sign-in may run. */
  allowedOrigins: string[];
  /** The account's email must match (regex source, case-insensitive): our test domain only. */
  emailPattern: string;
  /** The secret key must match (regex source): sk_live_ for production, sk_test_ for dev. */
  secretKeyPattern: string;
  /** The page's publishable key must match (regex source); must be the same instance kind as the secret. */
  publishableKeyPattern: string;
  /** Lifetime of the minted token, seconds (it is used within a few seconds). */
  ticketTtlSec: number;
}

interface ClerkUser { id: string; email_addresses?: { email_address: string }[]; primary_email_address_id?: string | null }
interface ClerkMembership { organization?: { id?: string } }

/** Clerk Backend API calls used here. The key only travels in the Authorization header. */
export class ClerkBackend {
  constructor(private sk: string, private fetchImpl: typeof fetch = fetch, private base = 'https://api.clerk.com/v1') {}

  private async call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const res = await this.fetchImpl(`${this.base}${path}`, {
      method,
      headers: { Authorization: `Bearer ${this.sk}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) {
      // Clerk error bodies hold codes and messages, never the key.
      const text = (await res.text().catch(() => '')).slice(0, 200);
      throw new Error(`Clerk ${method} ${path.replace(/user_[A-Za-z0-9]+/, 'user_…')}: HTTP ${res.status} ${text}`);
    }
    return (await res.json()) as T;
  }

  user(id: string): Promise<ClerkUser> {
    return this.call('GET', `/users/${encodeURIComponent(id)}`);
  }

  async orgIds(userId: string): Promise<string[]> {
    const r = await this.call<{ data?: ClerkMembership[] } | ClerkMembership[]>('GET', `/users/${encodeURIComponent(userId)}/organization_memberships?limit=100`);
    const list = Array.isArray(r) ? r : r.data ?? [];
    return list.map((m) => m.organization?.id).filter((x): x is string => !!x);
  }

  async signInToken(userId: string, ttlSec: number): Promise<string> {
    const r = await this.call<{ token?: string }>('POST', '/sign_in_tokens', { user_id: userId, expires_in_seconds: ttlSec });
    if (!r.token) throw new Error('Clerk sign_in_tokens: no token in the response');
    return r.token;
  }
}

/**
 * Every check that runs before a token is minted. Pure except for the Backend API reads.
 * Refuses unless: the origin is allowed, the email is a test address, the secret is the right
 * kind, the user id's own email matches the profile, and the org to use is one of the user's orgs
 * and not forbidden.
 */
export async function verifyAccount(acc: TestAccount, startUrl: string, policy: TicketPolicy, sk: string, clerk: Pick<ClerkBackend, 'user' | 'orgIds'>): Promise<void> {
  const origin = new URL(startUrl).origin;
  if (!policy.allowedOrigins.includes(origin)) throw new TicketSignInRefused(`sign-in refused: ${origin} is not an allowed origin`);
  if (!new RegExp(policy.emailPattern, 'i').test(acc.email)) throw new TicketSignInRefused(`sign-in refused: ${acc.email} is not a test address`);
  if (!new RegExp(policy.secretKeyPattern).test(sk)) throw new TicketSignInRefused('sign-in refused: the Clerk secret key is not for this instance kind');
  if (acc.useOrgId && acc.forbiddenOrgIds.includes(acc.useOrgId)) throw new TicketSignInRefused(`sign-in refused: use_org_id ${acc.useOrgId} is forbidden`);
  const user = await clerk.user(acc.userId);
  const emails = (user.email_addresses ?? []).map((e) => e.email_address.toLowerCase());
  if (user.id !== acc.userId || !emails.includes(acc.email.toLowerCase())) {
    throw new TicketSignInRefused(`sign-in refused: Clerk user ${acc.userId} does not have the address ${acc.email}`);
  }
  if (acc.useOrgId) {
    const orgs = await clerk.orgIds(acc.userId);
    if (!orgs.includes(acc.useOrgId)) throw new TicketSignInRefused(`sign-in refused: ${acc.email} is not a member of ${acc.useOrgId}`);
  }
}

export interface TicketSignInOptions {
  account: TestAccount;
  /** Config of the role (startUrl, safety, politeness, headless). */
  config: CrawlConfig;
  /** Where storageState goes (written 0600). */
  out: string;
  policy: TicketPolicy;
  signInPath: string;
  secretKey: string;
  fetchImpl?: typeof fetch;
  log?: (m: string) => void;
}

const clerkLoaded = (page: Page, timeout: number) =>
  page.waitForFunction(() => !!(window as unknown as { Clerk?: { loaded?: boolean } }).Clerk?.loaded, null, { timeout });

/** The first Clerk publishable key in a page's HTML (Next.js inlines it), or null. */
export function publishableKeyIn(html: string): string | null {
  const m = html.match(/pk_(test|live)_[A-Za-z0-9$=]+/);
  return m ? m[0] : null;
}

async function liveClerk(page: Page): Promise<{ user: string | null; email: string | null; org: string | null }> {
  return page.evaluate(() => {
    const c = (window as unknown as { Clerk?: { user?: { id?: string; primaryEmailAddress?: { emailAddress?: string } } | null; organization?: { id?: string } | null } }).Clerk;
    return { user: c?.user?.id ?? null, email: c?.user?.primaryEmailAddress?.emailAddress ?? null, org: c?.organization?.id ?? null };
  });
}

/**
 * Signs the account in and writes storageState. The ticket is redeemed by clerk-js on the
 * sign-in page (`signIn.create({ strategy: 'ticket' })`) and the session is activated together
 * with the org (`setActive({ session, organization })`), so no page renders in another org first.
 * The only writes allowed are Clerk Frontend API calls; Convex mutations stay blocked.
 */
export async function ticketSignIn(o: TicketSignInOptions): Promise<{ out: string; org: string | null; finalUrl: string }> {
  const log = o.log ?? console.log;
  const { account: acc, config: cfg } = o;
  const origin = new URL(cfg.startUrl).origin;
  const clerk = new ClerkBackend(o.secretKey, o.fetchImpl);
  await verifyAccount(acc, cfg.startUrl, o.policy, o.secretKey, clerk);

  const browser = await chromium.launch({ headless: cfg.headless });
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
    const page = await context.newPage();
    page.setDefaultTimeout(cfg.politeness.navigationTimeoutMs);
    // The publishable key (and so the Frontend API host) comes from the sign-in page itself, read
    // with a plain GET before the browser opens it, so the guards go in once with the one write
    // target allowed: Clerk's Frontend API. Convex frames stay filtered by safety.webSocketBlock.
    const signInUrl = new URL(o.signInPath, origin).href;
    const html = await (await (o.fetchImpl ?? fetch)(signInUrl)).text();
    const pk = publishableKeyIn(html);
    if (!pk || !new RegExp(o.policy.publishableKeyPattern).test(pk)) {
      throw new TicketSignInRefused(`sign-in refused: the page's Clerk key ${pk ? pk.slice(0, 8) + '…' : '(none)'} does not match this instance kind`);
    }
    const fapi = frontendApiFromKey(pk);
    if (!fapi) throw new TicketSignInRefused('sign-in refused: cannot read the Clerk Frontend API host from the publishable key');
    await installRequestGuards(context, {
      ...cfg,
      safety: { ...cfg.safety, blockMutatingRequests: true, mutatingAllowPatterns: [`^https://${fapi.replace(/\./g, '\\.')}/v1/`] },
    }, () => {});
    await page.goto(signInUrl, { waitUntil: 'domcontentloaded' });
    await clerkLoaded(page, cfg.politeness.navigationTimeoutMs);

    const before = await liveClerk(page);
    if (before.user) throw new TicketSignInRefused('a session is already active in a fresh browser context; refusing to continue');

    const ticket = await clerk.signInToken(acc.userId, o.policy.ticketTtlSec);
    const result = await page.evaluate(async ({ ticket, org }) => {
      type C = {
        client: { signIn: { create: (p: unknown) => Promise<{ status: string; createdSessionId: string | null }> } };
        setActive: (p: unknown) => Promise<void>;
      };
      const c = (window as unknown as { Clerk: C }).Clerk;
      const si = await c.client.signIn.create({ strategy: 'ticket', ticket });
      if (si.status !== 'complete' || !si.createdSessionId) return { ok: false, status: si.status };
      await c.setActive({ session: si.createdSessionId, organization: org });
      return { ok: true, status: si.status };
    }, { ticket, org: acc.useOrgId });
    if (!result.ok) throw new Error(`ticket sign-in did not complete (status ${result.status})`);

    // Load the app as the crawl will, then confirm who and where we are before saving anything.
    await page.goto(cfg.startUrl, { waitUntil: 'domcontentloaded' });
    await clerkLoaded(page, cfg.politeness.navigationTimeoutMs);
    await page.waitForLoadState('networkidle', { timeout: cfg.politeness.settleTimeoutMs }).catch(() => {});
    await page.waitForTimeout(cfg.politeness.actionDelayMs);
    const live = await liveClerk(page);
    if (live.user !== acc.userId) throw new Error(`signed in as ${live.user ?? 'nobody'}, expected ${acc.userId}`);
    if (live.org && acc.forbiddenOrgIds.includes(live.org)) throw new TicketSignInRefused(`active org ${live.org} is forbidden; storageState not saved`);
    if (live.org !== acc.useOrgId) throw new Error(`active org is ${live.org ?? 'none'}, expected ${acc.useOrgId ?? 'none'}; storageState not saved`);
    log(`signed in as ${acc.email} (${acc.key}), org ${live.org ?? 'none'}: ${page.url()}`);

    mkdirSync(dirname(o.out), { recursive: true, mode: 0o700 });
    const tmp = `${o.out}.tmp-${process.pid}`;
    await context.storageState({ path: tmp });
    chmodSync(tmp, 0o600);
    renameSync(tmp, o.out);
    return { out: o.out, org: live.org, finalUrl: page.url() };
  } finally {
    await browser.close();
  }
}

// ---- flayr (production) -------------------------------------------------------------------------

/** Profile key -> the role config that crawls with that account's storageState. */
export const FLAYR_ROLES: Record<string, string> = {
  primary: 'configs/flayr-test-user.json',
  second_org: 'configs/flayr-second-org.json',
  no_org: 'configs/flayr-new-user.json',
};

export const FLAYR_POLICY: TicketPolicy = {
  allowedOrigins: ['https://flayr.social'],
  emailPattern: '^[^@\\s]+@ff\\.events$',
  secretKeyPattern: '^sk_live_',
  publishableKeyPattern: '^pk_live_',
  ticketTtlSec: 120,
};

export const FLAYR_SECRET: SecretSource = {
  env: 'FLAYR_CLERK_SECRET_KEY',
  gcp: { project: 'ffe-cicd', secret: 'social-engine-prod-clerk-secret-key' },
};

/** Where an account's storageState lives: $ARIADNE_HOME/auth/flayr-<key>.json. */
export function flayrStatePath(home: string, key: string): string {
  if (!/^[a-z0-9_-]+$/i.test(key)) throw new TicketSignInRefused(`bad profile key "${key}"`);
  return `${home.replace(/\/$/, '')}/auth/flayr-${key}.json`;
}

/**
 * The account with the role config's org guard folded in: the config's forbidden orgs are added,
 * and if the config pins an org, the profile must name the same one.
 */
export function accountForRole(acc: TestAccount, cfg: CrawlConfig): TestAccount {
  const g = cfg.role.orgGuard;
  if (!g) return acc;
  if (g.expectOrgId !== undefined && g.expectOrgId !== acc.useOrgId) {
    throw new TicketSignInRefused(`profile account "${acc.key}" uses org ${acc.useOrgId ?? 'none'} but ${cfg.role.name}'s config expects ${g.expectOrgId ?? 'none'}`);
  }
  return { ...acc, forbiddenOrgIds: [...new Set([...acc.forbiddenOrgIds, ...g.forbiddenOrgIds])] };
}
