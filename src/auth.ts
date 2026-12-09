// Test-user sign-in (D16, ported from PR #7): a Playwright storageState for a signed-in role, made with
// a Clerk DEVELOPMENT-instance test address. Clerk verifies any `+clerk_test` email with a fixed code on
// development instances only, so no password or secret is needed for an existing user, and the flow
// cannot sign in to a production instance: it refuses before any browser starts unless the app's own
// publishable key is pk_test_, the origin is allow-listed and the address is a test address.
//
// The browser is the read-only probe (src/crawl/probe-browser.ts) with every D3 layer, plus one narrow
// allowance: non-navigation writes to the Clerk Frontend API's /v1/ (the host the app's development key
// decodes to). Every other write, every WebSocket (Convex included) and every beacon stays blocked, so
// setup steps (`after`) cannot write to the app either. The one exception is the optional `tier` step,
// a POST to a path on the app's own origin (docs/auth.md).
//
// Mode "ticket" (docs/auth.md, "Production test account") is the one production sign-in: a Backend API
// sign-in ticket for one named user, opened on one named origin, then that session's active organization
// set to one named organization. Its browser may write less: only the three requests of
// isClerkTicketSignInWrite (src/clerk.ts), no testing token, no setup step, no tier. The secret key and
// the ticket are cut from every log line, error and the storageState, and a failure takes no screenshot.
//
// Bounds (review finding 4): role.signIn.totalTimeoutMs starts before anything is requested (the key
// read, the testing token, the browser launch), and every call after it is one step() raced against
// its own bound, that deadline and the caller's signal (the queue worker's stop). The cleanup (failure
// screenshot, unroute, browser close) is bounded too, and a browser that does not close is killed
// (closeBrowserBounded). A sign-in that was cut writes no storageState. Docs: docs/auth.md.
import { chmodSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Page } from 'playwright';
import { ConfigError, signInFor, type CrawlConfig } from './config.ts';
import {
  AuthRefused, CLERK_STATE_SCRIPT, ClerkKeyError, discoverClerkDevInstance, discoverClerkProductionInstance, foreignOrgInRequest, frontendApiOrigin, isClerkTicketSignInWrite,
  isSameOriginPath, orgViolation, preflight, productionSecretKey, redactAuthText, redactSecrets, signInName, signInTicket, testingToken, ticketProduction, unescapePercent,
  type ClerkDevInstance, type ClerkLiveState, type ProductionSignIn, type SignInConfig,
} from './clerk.ts';
import { boundedStep, withTimeout } from './crawl/browser-process.ts';
import { awaitTeardown, openProbePage, ProbeRefusedError, type ProbeOptions, type ProbePage } from './crawl/probe-browser.ts';
import { fetchRobots, ROBOTS_MAX_CRAWL_DELAY_SEC, ROBOTS_TIMEOUT_MS, robotsVerdict } from './crawl/robots.ts';
import { ariadneHome, confine, ensurePrivateDir, writePrivateAtomic } from './paths.ts';

export { AuthRefused, redactAuthText } from './clerk.ts';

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

/** What sign-in saves: Playwright's storageState. */
type StorageState = Awaited<ReturnType<ReturnType<Page['context']>['storageState']>>;

export interface SignInOptions {
  log?: (m: string) => void;
  env?: NodeJS.ProcessEnv;
  /**
   * The caller gives up (the run queue's worker: a cancel, a signal, a disk floor). The sign-in then
   * ends at once with SignInStopped, its browser closed (or killed), and nothing written.
   */
  signal?: AbortSignal;
  /**
   * Whether Playwright's own SIGINT/SIGTERM/SIGHUP handlers close the sign-in browser (default true,
   * for `ariadne auth`). The run queue's worker owns those signals and passes false: a SIGTERM stops
   * the cycle through `signal`, so the job goes back to the queue instead of failing.
   */
  handleSignals?: boolean;
  /** Tests: the testing-token fetch; in mode "ticket" the key read and the sign-in token too (default the global fetch). */
  fetchImpl?: typeof fetch;
  /**
   * Crawl follow-ups (review B-4): told the pid of the sign-in browser's main process once it runs (a
   * child of this process leading its own process group; src/crawl/browser-process.ts browserPid). The
   * run queue kills it by that pid when the sign-in does not end in time after its own bound fired.
   */
  onBrowserPid?: (pid: number) => void;
  /** Gives the lock owner the same browser cleanup it must await if the outer sign-in deadline wins. */
  onBrowserCleanup?: (register: () => Promise<void>) => void;
  /** Tests: overrides openProbePage (default openProbePage). */
  openProbe?: typeof openProbePage;
  /** Tests: overrides PROBE_TEARDOWN_LIMIT_MS, the last-resort bound on the browser's cleanup. */
  teardownLimitMs?: number;
}

/** The sign-in was given up by its caller (SignInOptions.signal): not a failure of the sign-in. */
export class SignInStopped extends Error {}

/** Added to a step's own timeout before the step is cut off. */
const STEP_GRACE_MS = 15_000;
/** Opening the probe browser (servers, launch, layers). Playwright's launch has its own 60 s timeout. */
const OPEN_STEP_MS = 90_000;
/** The cleanup after a failure or a cut: each part waits at most this long. */
const CLEANUP_STEP_MS = 5_000;

/** The storageState path of a role that signs in, confined to ARIADNE_HOME/auth/ (0700). */
export function authStatePath(cfg: CrawlConfig): string {
  if (!cfg.role.storageState) throw new Error(`role ${cfg.role.name} has no storageState path to write`);
  const dir = join(ariadneHome(), 'auth');
  return confine(dir, cfg.role.storageState);
}

/** Where a failed sign-in leaves its screenshot: next to the storageState (0600). */
export function failureShotPath(cfg: CrawlConfig): string {
  return authStatePath(cfg).replace(/\.json$/, '') + '-failure.png';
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

/**
 * Reads the app's publishable key for sign-in: the sign-in page first, then safety.clerkDevHandshake.keyPaths.
 * A development key, except in mode "ticket" (`production`), which takes a production key of that origin.
 */
async function instanceFor(cfg: CrawlConfig, s: SignInConfig, origin: string, signal: AbortSignal, production: ProductionSignIn | null, fetchImpl?: typeof fetch): Promise<ClerkDevInstance> {
  const paths = [...new Set([s.signInPath, ...(cfg.safety.clerkDevHandshake?.keyPaths ?? [])])];
  const blockRes = cfg.safety.blockRequestPatterns.map((p) => new RegExp(p, 'i'));
  let robots: Awaited<ReturnType<typeof fetchRobots>> | null = null;
  const discover = production === null ? discoverClerkDevInstance : discoverClerkProductionInstance;
  try {
    return await discover(production?.origin ?? origin, paths, {
      ...(production !== null && fetchImpl ? { fetchImpl } : {}),
      userAgent: cfg.userAgentSuffix,
      timeoutMs: s.timeoutMs,
      signal,
      refuse: async (u) => {
        const b = blockRes.find((r) => r.test(u));
        if (b) return { reason: `matches blockRequestPatterns /${b.source}/`, transient: false };
        if (!cfg.safety.respectRobots) return null;
        robots ??= await fetchRobots(origin, { userAgent: cfg.userAgentSuffix, signal, ...(production !== null && fetchImpl ? { fetchImpl } : {}) });
        const v = robotsVerdict(robots, u);
        return v.allowed ? null : { reason: `robots.txt: ${v.reason}`, transient: robots.transient === true };
      },
    });
  } catch (e) {
    if (e instanceof ClerkKeyError) throw new AuthRefused(`sign-in refused: ${e.message}`);
    throw e;
  }
}

/** Escapes a string for a RegExp source. */
function reEscape(v: string): string {
  return v.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
}

/**
 * One sign-in step: `run()`, raced against `ms` and the cut (deadline or caller's stop) by the crawler's
 * own boundedStep (src/crawl/browser-process.ts), which polls the cut every STOP_POLL_MS. A step that
 * lost is left running and its outcome dropped; the browser is closed after it. A cut step throws the
 * cut's reason (SignInStopped, or the deadline's error), a step past `ms` the sign-in's own message.
 */
type Step = <T>(what: string, run: () => Promise<T>, ms: number) => Promise<T>;

function stepper(cut: AbortSignal): Step {
  return <T>(what: string, run: () => Promise<T>, ms: number): Promise<T> => boundedStep(what, run, ms, () => cut.aborted, (why) => (
    why === 'stopped' ? cut.reason as Error : new Error(`sign-in: the ${what} did not finish within ${Math.round(ms / 1000)} s`)
  ));
}

/** A secret as it may appear in text, a URL or a nested URL (raw, percent-encoded, double-encoded). */
function secretForms(v: string): string[] {
  const enc = encodeURIComponent(v);
  const enc2 = encodeURIComponent(enc);
  return [...new Set([v, enc, enc2])];
}

/**
 * Replaces every occurrence of `secret` in `text` — raw or with any characters single/double/triple
 * percent-encoded (upper or lower hex, unreserved characters included) — in O(n) time without RegExp.
 */
function scrubSecret(text: string, secret: string): string {
  if (!text || !secret) return text;
  type Span = { ch: string; start: number; end: number };
  const isHex = (c: string): boolean => /^[0-9a-fA-F]$/.test(c);
  const decodeOnce = (items: Span[]): Span[] => {
    const out: Span[] = [];
    let i = 0;
    while (i < items.length) {
      if (items[i].ch === '%' && i + 2 < items.length && isHex(items[i + 1].ch) && isHex(items[i + 2].ch)) {
        const b0 = parseInt(items[i + 1].ch + items[i + 2].ch, 16);
        if (b0 < 0x80) {
          out.push({ ch: String.fromCharCode(b0), start: items[i].start, end: items[i + 2].end });
          i += 3;
          continue;
        }
        const need = (b0 & 0xe0) === 0xc0 ? 2 : (b0 & 0xf0) === 0xe0 ? 3 : (b0 & 0xf8) === 0xf0 ? 4 : 0;
        if (need > 0 && i + need * 3 <= items.length) {
          let raw = '';
          let ok = true;
          for (let k = 0; k < need; k++) {
            const p = i + k * 3;
            if (items[p].ch !== '%' || !isHex(items[p + 1].ch) || !isHex(items[p + 2].ch)) { ok = false; break; }
            raw += `%${items[p + 1].ch}${items[p + 2].ch}`;
          }
          if (ok) {
            try {
              const dec = decodeURIComponent(raw);
              const start = items[i].start;
              const end = items[i + need * 3 - 1].end;
              for (const ch of dec) out.push({ ch, start, end });
              i += need * 3;
              continue;
            } catch {
              /* invalid UTF-8 sequence: keep literal */
            }
          }
        }
      }
      out.push(items[i]);
      i += 1;
    }
    return out;
  };
  let cur: Span[] = [];
  for (let idx = 0; idx < text.length; idx++) cur.push({ ch: text[idx], start: idx, end: idx + 1 });
  const hits: [number, number][] = [];
  for (let round = 0; round <= 3; round++) {
    if (round > 0) cur = decodeOnce(cur);
    const s = cur.map((x) => x.ch).join('');
    let at = 0;
    while ((at = s.indexOf(secret, at)) !== -1) {
      hits.push([cur[at].start, cur[at + secret.length - 1].end]);
      at += secret.length;
    }
  }
  if (hits.length === 0) return text;
  hits.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: [number, number][] = [];
  for (const [s, e] of hits) {
    const prev = merged[merged.length - 1];
    if (prev && s <= prev[1]) prev[1] = Math.max(prev[1], e);
    else merged.push([s, e]);
  }
  let res = '';
  let pos = 0;
  for (const [s, e] of merged) {
    res += text.slice(pos, s) + '…';
    pos = e;
  }
  return res + text.slice(pos);
}

/** Whether any text in `texts` carries any secret in `values` (raw, encoded, lowercase hex, unreserved %XX, or iteratively decoded). */
function carriesSecret(values: readonly string[], ...texts: string[]): boolean {
  const forms = values.flatMap(secretForms);
  for (const x of texts) {
    if (!x) continue;
    if (forms.some((f) => x.includes(f))) return true;
    const dec = unescapePercent(x);
    if (values.some((v) => v.length > 0 && dec.includes(v))) return true;
  }
  return false;
}

/** `state` without any cookie or localStorage entry that carries one of `values` (an app that keeps the URL it was opened with). */
function without(state: StorageState, values: readonly string[]): StorageState {
  const carries = (...t: string[]): boolean => carriesSecret(values, ...t);
  const out: StorageState = {
    cookies: state.cookies.filter((c) => !carries(c.name, c.value)),
    origins: state.origins.map((o) => ({ ...o, localStorage: o.localStorage.filter((e) => !carries(e.name, e.value)) })),
  };
  if (carries(JSON.stringify(out))) throw new AuthRefused('sign-in refused: the session to save still carries the sign-in ticket or the secret key');
  return out;
}

/**
 * Run in the page (mode "ticket"): makes `orgId` the session's active organization. @clerk/nextjs hooks
 * setActive with a server action of its own, sent first; that app write is refused here and its promise
 * would never settle, so the hooks are removed (clerk-js reads them as it starts). Returns the error, or null.
 */
const setActiveOrganization = async (orgId: string): Promise<string | null> => {
  const w = window as unknown as Record<string, unknown> & { Clerk: { setActive(o: { organization: string }): Promise<unknown> } };
  for (const hook of ['__unstable__onBeforeSetActive', '__unstable__onAfterSetActive', '__internal_onBeforeSetActive', '__internal_onAfterSetActive']) w[hook] = undefined;
  try {
    await w.Clerk.setActive({ organization: orgId });
    return null;
  } catch (e) {
    return String((e as Error)?.message ?? e).slice(0, 200);
  }
};

/**
 * Signs the role's test user in (creating it on first use) and writes role.storageState (0600,
 * atomically, under ARIADNE_HOME/auth/). The caller holds the crawl lock (`ariadne auth` takes it; the
 * run queue's worker already holds it). Ends within role.signIn.totalTimeoutMs, counted from the start
 * (plus the bounded cleanup), or at once when `o.signal` aborts (SignInStopped).
 */
export async function signInTestUser(cfg: CrawlConfig, o: SignInOptions = {}): Promise<AuthResult> {
  const env = o.env ?? process.env;
  const s = signInFor(cfg);
  if (!s) throw new Error(`role ${cfg.role.name} has no signIn config`);
  const out = authStatePath(cfg);
  const shot = failureShotPath(cfg);
  const origin = new URL(cfg.startUrl).origin;
  // Everything that can refuse without a request first.
  const production = s.mode === 'ticket' ? ticketProduction(cfg) : null;
  /** Mode "ticket": values that must reach no log line, error or file (the secret key, then the ticket). */
  const secrets: string[] = [];
  if (production === null) preflight(cfg.startUrl, s, 'pk_test_unchecked');
  else secrets.push(productionSecretKey(env));
  const scrub = (t: string): string => secrets.reduce((x, v) => scrubSecret(x, v), t);
  const rawLog = o.log ?? console.log;
  const log = production === null ? rawLog : (m: string) => rawLog(redactSecrets(scrub(m)));
  const tierKey = s.tier ? env[s.tier.keyEnv] : undefined;
  if (s.tier && !tierKey) throw new AuthRefused(`role ${cfg.role.name} needs tier "${s.tier.value}" but ${s.tier.keyEnv} is not set`);
  // A screenshot always belongs to the latest sign-in (review finding 15): an old one goes now.
  rmSync(shot, { force: true });

  // The deadline starts here, before any request (review finding 4).
  const deadline = Date.now() + s.totalTimeoutMs;
  const cut = new AbortController();
  const timer = setTimeout(() => cut.abort(new Error(`sign-in did not finish within role.signIn.totalTimeoutMs (${s.totalTimeoutMs} ms)`)), s.totalTimeoutMs);
  timer.unref?.();
  const onStop = (): void => cut.abort(new SignInStopped('sign-in was stopped by its caller'));
  o.signal?.addEventListener('abort', onStop);
  if (o.signal?.aborted) onStop();
  const step = stepper(cut.signal);
  const pol = cfg.politeness;
  /** probe.goto's own waits: the host load, robots.txt, the polite pause (up to the Crawl-delay cap), the navigation. */
  const gotoMs = pol.loadWaitSec * 1000 + ROBOTS_TIMEOUT_MS + 2 * Math.max(pol.actionDelayMs, ROBOTS_MAX_CRAWL_DELAY_SEC * 1000) + pol.navigationTimeoutMs + STEP_GRACE_MS;
  const ownMs = (ms: number): number => ms + STEP_GRACE_MS;

  let probe: ProbePage | null = null;
  let opening: Promise<ProbePage> | undefined;
  /** This sign-in's browser process, as openProbePage reports it. */
  const pids: number[] = [];
  let teardown: Promise<void> | undefined;
  /** The browser's one cleanup, launch and close; bounded last of all by killing the process (review round 2, N3). */
  const closeProbe = (): Promise<void> => {
    const open = opening;
    if (open === undefined) return Promise.resolve();
    return (teardown ??= awaitTeardown(open.then((p) => p.close(CLEANUP_STEP_MS), () => {}), pids, log, o.teardownLimitMs));
  };
  o.onBrowserCleanup?.(closeProbe);
  try {
    const inst = await step('key read', () => instanceFor(cfg, s, origin, cut.signal, production, o.fetchImpl), ownMs(2 * s.timeoutMs));
    if (production === null) preflight(cfg.startUrl, s, inst.publishableKey);
    log(`clerk: ${production === null ? 'development' : 'production'} instance ${inst.host} (key read from ${inst.keyUrl})`);
    const token = production !== null ? null : await step('testing token', () => testingToken(s, env, o.fetchImpl ?? fetch, cut.signal), ownMs(s.timeoutMs));
    const fapi = frontendApiOrigin(inst.host);
    // The sign-in pages themselves may be on excludeRoutes (a crawl never visits them): this browser only
    // signs in. It starts with no session (never the old storageState): every sign-in is a fresh one.
    // `signal`: an open that is cut closes its browser (or kills it).
    const probeCfg = {
      ...cfg,
      excludeRoutes: [],
      role: { ...cfg.role, storageState: null },
      ...(production !== null ? { safety: { ...cfg.safety, allowedOrigins: [] } } : {}),
    };
    const probeOpts: ProbeOptions = {
      url: new URL(s.signInPath, origin).href,
      viewport: { width: 1280, height: 800 },
      clerk: inst,
      ...(production === null ? { mutatingAllow: [new RegExp(`^${reEscape(fapi)}/v1/`)] } : ticketRules(production, inst.host)),
      log,
      signal: cut.signal,
      handleSignals: o.handleSignals ?? true,
      onBrowserPid: (pid) => {
        pids.push(pid);
        o.onBrowserPid?.(pid);
      },
      launchTimeoutMs: Math.min(60_000, Math.max(1_000, deadline - Date.now())),
    };
    probe = await step('browser launch', () => (opening = (o.openProbe ?? openProbePage)(probeCfg, probeOpts)), OPEN_STEP_MS);
    const r = production === null ? await signIn(probe, inst, fapi, token) : await ticketSignIn(probe, inst, production);
    // The session, never printed: 0600, written atomically, in ARIADNE_HOME/auth/ (0700). Only while
    // the sign-in still stands (review finding 15): a cut one writes nothing.
    if (cut.signal.aborted) throw cut.signal.reason as Error;
    ensurePrivateDir(ariadneHome());
    mkdirSync(dirname(out), { recursive: true, mode: 0o700 });
    ensurePrivateDir(dirname(out));
    writePrivateAtomic(out, JSON.stringify(r.state));
    return { storageState: out, created: r.created, finalUrl: r.finalUrl, tier: r.tier, frontendApi: inst.host };
  } catch (e) {
    if (e instanceof SignInStopped || (o.signal?.aborted && cut.signal.reason instanceof SignInStopped)) {
      throw new SignInStopped('sign-in was stopped by its caller; nothing was written');
    }
    // A screenshot next to the storageState (ARIADNE_HOME/auth, 0600) says why a sign-in failed.
    let at = '';
    let shotNote = 'no screenshot';
    const page = (probe as ProbePage | null)?.page;
    if (page && production !== null) {
      // No screenshot of a production page: it may show another organization's data.
      shotNote = 'no screenshot in mode "ticket"';
      try {
        at = page.url();
      } catch {
        /* no page */
      }
    } else if (page) {
      try {
        at = page.url();
      } catch {
        /* no page */
      }
      ensurePrivateDir(dirname(shot));
      const took = await withTimeout(page.screenshot({ path: shot, fullPage: true, timeout: CLEANUP_STEP_MS }).then(() => true, () => false), CLEANUP_STEP_MS + 1000, false);
      if (took) {
        chmodSync(shot, 0o600);
        shotNote = `screenshot ${shot}`;
      }
    }
    // Review round 1 (finding 2): preserve deterministic ProbeRefusedError (and ConfigError) as
    // refused: true, while keeping ProbeRefusedError('unreachable') retryable.
    const refused = e instanceof AuthRefused || e instanceof ConfigError || (e instanceof ProbeRefusedError && e.kind !== 'unreachable');
    throw Object.assign(
      new Error(`${redactAuthText(scrub(e instanceof Error ? e.message : String(e)))}\n(at ${redactAuthText(scrub(at || '(no page)'))}; ${shotNote})`),
      { refused },
    );
  } finally {
    clearTimeout(timer);
    o.signal?.removeEventListener('abort', onStop);
    // Anything still running stops at its next step.
    if (!cut.signal.aborted) cut.abort(new Error('sign-in ended'));
    const opened = probe as ProbePage | null;
    if (opened !== null) {
      // Routes still in flight when the browser closes would reject outside any await.
      await withTimeout(opened.page.context().unrouteAll({ behavior: 'ignoreErrors' }).catch(() => {}), CLEANUP_STEP_MS, undefined);
    }
    await closeProbe();
  }

  async function signIn(probe: ProbePage, inst: ClerkDevInstance, fapi: string, token: string | null): Promise<{ state: unknown; created: boolean; finalUrl: string; tier: string | null }> {
    const page = probe.page;
    page.setDefaultTimeout(s!.timeoutMs);
    if (token) {
      // What @clerk/testing does: the token on every Frontend API call, and the client marked
      // captcha-bypassed. Registered after the probe's route, so it runs first; it covers the Frontend
      // API's /v1/ only, the one place this browser may write to. Review finding 2: never a navigation
      // (those keep the probe's own hop checks), and no redirect is followed here in Node: a 3xx goes
      // back to the browser as it is, so its own layers judge the next hop like any other.
      await step('token route', () => page.context().route(`${fapi}/v1/**`, async (route) => {
        try {
          if (route.request().isNavigationRequest()) return await route.fallback();
          const url = new URL(route.request().url());
          url.searchParams.set('__clerk_testing_token', token);
          const res = await route.fetch({ url: url.href, maxRedirects: 0, timeout: s!.timeoutMs });
          if (res.status() >= 300 && res.status() < 400) return await route.fulfill({ response: res });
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
      }), ownMs(0));
      log('clerk: testing token in use');
    }
    logRefusedWrites(page, 'only the Clerk Frontend API may be written to');
    await gotoAndLoad(probe, page, new URL(s!.signInPath, origin).href);
    let created = false;
    if ((await enterEmailAndCode(page)) === 'no-account') {
      log(`no account for ${s!.email}; signing up${token ? '' : ' (no testing token: the sign-up bot check may stop this; see docs/auth.md)'}`);
      await gotoAndLoad(probe, page, new URL(s!.signUpPath, origin).href);
      if ((await enterEmailAndCode(page)) !== 'ok') throw new Error('sign-up did not reach the code step');
      created = true;
    }
    const done = new RegExp(s!.donePath);
    const signedIn = (u: URL): boolean => u.origin === origin && done.test(u.pathname);
    const firstWaitMs = Math.min(s!.timeoutMs, 15_000);
    const reached = await step('sign-in redirect', () => page.waitForURL(signedIn, { timeout: firstWaitMs }).then(() => true, () => false), ownMs(firstWaitMs));
    if (!reached) {
      // Clerk created the session, but the app finishes sign-in with a request of its own (Next.js:
      // the server action @clerk/nextjs runs after setActive), and that write is refused here. A new
      // load of the sign-in page reads the session from the Frontend API and redirects as signed in.
      log(`sign-in did not leave ${new URL(page.url()).pathname} (the app's own post-sign-in request is refused); loading ${s!.signInPath} again to pick up the session`);
      await gotoAndLoad(probe, page, new URL(s!.signInPath, origin).href);
    }
    await step('sign-in redirect', () => page.waitForURL(signedIn, { timeout: s!.timeoutMs }), ownMs(s!.timeoutMs));
    await step('signed-in user', () => page.waitForFunction(() => !!(window as unknown as { Clerk?: { user?: unknown } }).Clerk?.user, null, { timeout: s!.timeoutMs }), ownMs(s!.timeoutMs));
    log(`signed in as ${s!.email}${created ? ' (new account)' : ''}: ${new URL(page.url()).pathname}`);

    for (const st of s!.after) {
      if (st.goto) {
        if (!isSameOriginPath(st.goto)) throw new AuthRefused(`setup step goto ${st.goto} is not a path on ${origin}`);
        await step('setup step', () => probe.goto(new URL(st.goto!, origin).href), gotoMs);
      }
      if (st.click) {
        const el = byName(page, new RegExp(st.click, 'i'));
        const waitMs = st.optional ? 8000 : s!.timeoutMs;
        const shown = await step('setup step', () => el.waitFor({ timeout: waitMs }).then(() => true, () => false), ownMs(waitMs));
        if (shown) await step('setup step', () => el.click({ timeout: s!.timeoutMs }), ownMs(s!.timeoutMs));
        else if (!st.optional) throw new Error(`setup step: no control /${st.click}/ on ${page.url()}`);
      }
      if (st.waitForPath) {
        const re = new RegExp(st.waitForPath);
        await step('setup step', () => page.waitForURL((u) => re.test(u.pathname), { timeout: s!.timeoutMs }), ownMs(s!.timeoutMs));
      }
      await step('setup step', () => page.waitForTimeout(pol.actionDelayMs), ownMs(pol.actionDelayMs));
    }

    let tier: string | null = null;
    if (s!.tier && tierKey) {
      // The one app write sign-in makes (docs/auth.md): a path on the app's own origin only (review
      // finding 11), no redirect followed (the key header must never reach another URL).
      const endpoint = new URL(s!.tier.endpoint, origin);
      if (!isSameOriginPath(s!.tier.endpoint) || endpoint.origin !== origin) throw new AuthRefused(`role.signIn.tier.endpoint ${s!.tier.endpoint} is not a path on ${origin}`);
      const res = await step('tier', () => page.request.post(endpoint.href, {
        data: { tier: s!.tier!.value }, headers: { [s!.tier!.header]: tierKey }, failOnStatusCode: false, maxRedirects: 0, timeout: s!.timeoutMs,
      }), ownMs(s!.timeoutMs));
      if (!res.ok()) throw new Error(`tier ${s!.tier.value}: HTTP ${res.status()}`);
      tier = s!.tier.value;
      const here = page.url();
      await step('tier reload', () => probe.goto(here), gotoMs);
      log(`tier set to ${tier}`);
    }

    const state = await step('storageState', () => page.context().storageState(), ownMs(0));
    return { state, created, finalUrl: page.url(), tier };
  }

  // Writes the browser refused while signing in (method, origin and path only; never a body): the
  // app's own requests, which stay blocked, are what a report needs to explain an onboarding stop.
  function logRefusedWrites(page: Page, why: string): void {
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
      const key = redactAuthText(`${r.method()} ${where}`);
      if (!refusedWrites.has(key)) log(`  blocked: ${key} (a write; ${why})`);
      refusedWrites.add(key);
    });
  }

  /** What the sign-in browser of mode "ticket" may send, and what it refuses whatever the method. */
  function ticketRules(p: ProductionSignIn, host: string): Pick<ProbeOptions, 'allowWrite' | 'refuseRequest'> {
    const named = new Set<string>();
    /** The ticket once there is one (secrets[0] is the key). */
    const ticket = (): string | null => secrets[1] ?? null;
    return {
      allowWrite: (url, method, body) => isClerkTicketSignInWrite(url, method, host, body, p.orgId, ticket()),
      refuseRequest: (url, _method, body, headers) => {
        if (body === undefined) return 'ticket mode: a request whose body cannot be read';
        const other = foreignOrgInRequest(url, body, host, p.orgId, cfg.role.orgGuard?.forbiddenOrgIds);
        if (other !== null) {
          const org = /^org_[A-Za-z0-9]+$/.test(other) ? other : 'another organization';
          if (!named.has(org)) log(`  blocked: a request naming ${org}, not role.signIn.production.orgId ${p.orgId}`);
          named.add(org);
          return `ticket mode: names ${org}`;
        }
        // The ticket goes to the app and its Clerk Frontend API only (an analytics pixel carrying the page's URL, in its URL, body or headers such as Referer, does not leave).
        const t = ticket();
        const headerTexts = headers ? Object.entries(headers).flatMap(([k, v]) => [k, String(v)]) : [];
        if (t !== null && carriesSecret([t], url, body ?? '', ...headerTexts)) {
          let to = '';
          try {
            to = new URL(url).origin;
          } catch {
            /* refused below */
          }
          if (to !== p.origin && to !== frontendApiOrigin(host)) return 'ticket mode: carries the sign-in ticket to another origin';
        }
        return null;
      },
    };
  }

  /**
   * Mode "ticket": a ticket for the one user, opened on the sign-in page; the session must be that
   * user's; its active organization is set to the one organization and read back after a new load,
   * where role.orgGuard must pass.
   */
  async function ticketSignIn(probe: ProbePage, inst: ClerkDevInstance, p: ProductionSignIn): Promise<{ state: unknown; created: boolean; finalUrl: string; tier: string | null }> {
    const page = probe.page;
    page.setDefaultTimeout(s!.timeoutMs);
    logRefusedWrites(page, 'only the ticket sign-in, the active organization and the token refresh may be written');
    const ticket = await step('sign-in token', () => signInTicket(secrets[0], p.userId, s!.timeoutMs, o.fetchImpl ?? fetch, cut.signal), ownMs(s!.timeoutMs));
    secrets.push(ticket);
    const signInUrl = new URL(s!.signInPath, p.origin);
    const withTicket = new URL(signInUrl);
    withTicket.searchParams.set('__clerk_ticket', ticket);
    await step('page load', () => probe.goto(withTicket.href), gotoMs);
    const firstWaitMs = Math.min(s!.timeoutMs, 15_000);
    await signedInWithin(page, firstWaitMs);
    // Always a new load without the ticket: the app's own post-sign-in request is refused, so its page
    // may not have moved on, and everything after this reads a page whose URL carries no ticket.
    await gotoAndLoad(probe, page, signInUrl.href);
    if (!(await signedInWithin(page, s!.timeoutMs))) throw new Error(`sign-in: Clerk reported no session on ${signInUrl.pathname} after the ticket (the app's sign-in page must take __clerk_ticket)`);
    mustBeUser(await readClerk(page), p);
    log(`signed in as ${signInName(s!)}; setting the active organization ${p.orgId}`);
    // A page that navigates under the call loses its answer: the read-back below decides either way.
    const failed = await step('organization', () => page.evaluate(setActiveOrganization, p.orgId).catch((e: Error) => e.message.split('\n')[0]), ownMs(s!.timeoutMs));
    // Read back after a new load: what the session holds at Clerk, not what this page was told.
    await gotoAndLoad(probe, page, signInUrl.href);
    await signedInWithin(page, s!.timeoutMs);
    await step('organization', () => page.waitForFunction((id) => (window as unknown as { Clerk?: { organization?: { id?: string } } }).Clerk?.organization?.id === id, p.orgId, { timeout: firstWaitMs }).then(() => true, () => false), ownMs(firstWaitMs));
    const live = await readClerk(page);
    if (live.clerk !== 'loaded' || live.user === null) throw new Error('sign-in: no signed-in user after the active organization was set');
    mustBeUser(live, p);
    const why = orgViolation(cfg.role.orgGuard!, live);
    if (why !== null) throw new AuthRefused(`sign-in refused: ${why}${failed ? ` (setActive: ${failed})` : ''}`);
    log(`active organization ${live.org}: ${new URL(page.url()).pathname}`);
    const state = await step('storageState', () => page.context().storageState(), ownMs(0));
    return { state: without(state, secrets), created: false, finalUrl: redactSecrets(scrub(page.url())), tier: null };
  }

  async function signedInWithin(page: Page, ms: number): Promise<boolean> {
    return step('signed-in user', () => page.waitForFunction(() => !!(window as unknown as { Clerk?: { user?: unknown } }).Clerk?.user, null, { timeout: ms }).then(() => true, () => false), ownMs(ms));
  }

  /** Clerk's live state. Mode "ticket" reads again when the page navigated under the read (a signed-in sign-in page moves on by itself). */
  async function readClerk(page: Page): Promise<ClerkLiveState> {
    const again = production === null ? 0 : 5;
    return (await step('Clerk read', async () => {
      for (let i = 0; ; i++) {
        try {
          return await page.evaluate(CLERK_STATE_SCRIPT);
        } catch (e) {
          if (i >= again || cut.signal.aborted) throw e;
          await page.waitForLoadState('domcontentloaded').catch(() => {});
        }
      }
    }, ownMs(s!.timeoutMs))) as ClerkLiveState;
  }

  function mustBeUser(live: ClerkLiveState, p: ProductionSignIn): void {
    if (live.user !== p.userId) throw new AuthRefused(`sign-in refused: the session is user ${live.user ?? '(none)'}, not role.signIn.production.userId ${p.userId}`);
  }

  /** Loads a sign-in page through the probe and waits for Clerk; the page's live key must be the one checked before. */
  async function gotoAndLoad(probe: ProbePage, page: Page, url: string): Promise<void> {
    await step('page load', () => probe.goto(url), gotoMs);
    await step('Clerk load', () => page.waitForFunction(() => !!(window as unknown as { Clerk?: { loaded?: boolean } }).Clerk?.loaded, null, { timeout: s!.timeoutMs }), ownMs(s!.timeoutMs));
    const live = await readClerk(page);
    if (probe.clerk && live.publishableKey && live.publishableKey !== probe.clerk.publishableKey) {
      throw new AuthRefused(`sign-in refused: the page's Clerk key is not the ${production === null ? 'development' : 'production'} key read from ${probe.clerk.keyUrl}`);
    }
  }

  async function enterEmailAndCode(page: Page): Promise<'ok' | 'no-account'> {
    const t = s!.timeoutMs;
    const email = page.getByLabel(/email address/i).first();
    await step('email field', () => email.waitFor({ timeout: t }), ownMs(t));
    await step('email field', () => email.fill(s!.email, { timeout: t }), ownMs(t));
    const password = page.getByLabel(/^password$/i);
    if (await step('password field', () => password.isVisible().catch(() => false), ownMs(0))) {
      // Sign-up may ask for one; it is never used again (sign-in always comes back through the code).
      await step('password field', () => password.fill(`Ariadne-${Date.now()}-${Math.random().toString(36).slice(2)}!`, { timeout: t }), ownMs(t));
    }
    await step('continue', () => page.getByRole('button', { name: /^continue$/i }).first().click({ timeout: t }), ownMs(t));
    const code = page.getByLabel(/verification code|enter code/i).first();
    const noAccount = page.getByText(/couldn.t find your account|no account found|not found/i).first();
    const which = await step('code step', () => Promise.race([
      code.waitFor({ timeout: t }).then(() => 'code' as const),
      noAccount.waitFor({ timeout: t }).then(() => 'no-account' as const),
    ]), ownMs(t));
    if (which === 'no-account') return 'no-account';
    await step('code field', () => code.click({ timeout: t }), ownMs(t));
    await step('code field', () => page.keyboard.type(s!.code), ownMs(t));
    return 'ok';
  }
}

const byName = (page: Page, re: RegExp) =>
  page.getByRole('button', { name: re }).or(page.getByRole('link', { name: re })).filter({ visible: true }).first();
