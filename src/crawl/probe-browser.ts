// A read-only probe browser: one short-lived Chromium page with the crawl's safety layers (D3, D11),
// for tools that load a target page without crawling it: breakpoint detection (src/crawl/breakpoints.ts),
// the run queue's app-version probe (src/crawl/queue.ts) and the contrast pass (src/contrast.ts).
//
// MIRRORS src/crawler.ts (keep the two in step until they share one module; triage item
// "extract launchLayers"):
//   Crawler.launchLayers()     black hole + authenticated CONNECT tunnel (proxyArgs), browser-wide CDP
//                              Fetch session at the request stage, the tunnel's 407 answer, the
//                              context options (serviceWorkers blocked, no downloads), the guard init
//                              script, routeWebSocket, the context.route interceptor, the page CDP
//                              session at the document response stage, prerendering off, dialogs
//                              dismissed
//   Crawler.requestBlock()     egress, blockRequestPatterns, non-GET/HEAD/OPTIONS
//   Crawler.onPausedRequest()  the browser-wide request-stage verdict
//   Crawler.onPausedResponse() redirect hops of a document (safety, robots) and withoutUnroutedHeaders
//   Crawler.hopBlock()         a redirect hop's safety verdict
//   Crawler.robotsBlock(), loadRobots(), goto()   robots.txt before any navigation, Crawl-delay
//   SafetyRules.isAllowedUrl (src/safety.ts), candidateActions' excludeRoutes test: a crawl never
//                              follows a link off its allowed origins or onto an excluded route, and
//                              records nothing from a page that left them. The probe follows no links,
//                              so it applies both to every main-frame navigation instead (configBlock).
//   Crawler.root()             a crawl loads its start URL, and follows its redirects, whatever
//                              allowedOrigins and excludeRoutes say (request block and robots.txt
//                              only). ProbeOptions.startUrlAsRoot gives goto(opts.url) the same rule.
// The building blocks themselves are imported, not copied: src/crawl/unrouted.ts and src/crawl/robots.ts.
// test/breakpoints.test.ts runs this browser against every hostile /v2/probe/* fixture page the
// crawl's safety tests use (table-driven), so a page added for a new crawl layer fails there until
// the probe blocks it too.
//
// Stricter than a crawl, on purpose (it only reads one page):
// - every non-GET/HEAD/OPTIONS request is aborted; safety.mutatingAllowPatterns does not apply, so
//   no request is ever sent on the page's behalf (no routeMutating walker) and every beacon is dropped;
// - every popup and every sub-frame navigation is aborted (iframes keep their box, not their page);
// - a main-frame navigation (goto, a redirect hop, one the page starts itself) is refused before any
//   request, robots.txt included, unless its origin is the probe's first URL's, the config's start
//   origin or one of safety.allowedOrigins, and its pathname matches none of excludeRoutes. A crawl
//   lets such a page load and then leaves it (a `left-app` edge); the probe never requests it.
//   Sub-resources (style sheets, images, scripts) are not origin-checked, as in a crawl.
//   With startUrlAsRoot (breakpoint detection, the run queue's version probe: both read a crawl's
//   start page), goto(opts.url) and its redirect hops are exempt, as in Crawler.root(); a navigation
//   the page starts itself, and a goto of any other URL, stay confined;
// - robots.txt is checked for the origin of every main-frame navigation and redirect hop, fetched on
//   first use, whether or not the origin is one of the config's. A reasoned opt-out
//   (safety.respectRobots false) covers only the config's start origin and safety.allowedOrigins, the
//   targets it was written for; robots.txt is honoured on every other origin.
import { devices, chromium, type Browser, type BrowserContext, type CDPSession, type LaunchOptions, type Page, type Request, type Response } from 'playwright';
import type { CrawlConfig } from '../config.ts';
import { waitForLoad } from '../lock.ts';
import { browserEnv, browserPid, closeBrowserBounded, killBrowserProcess, launchChromium } from './browser-process.ts';
import {
  effectiveActionDelayMs, egressAllowed, fetchRobots, ROBOTS_MAX_CRAWL_DELAY_SEC, robotsVerdict, type RobotsPolicy,
} from './robots.ts';
import {
  GUARD_BINDING, guardScript, isAttachment, newTunnelSecret, nonHtmlDocumentType, proxyArgs,responsePhrase, startBlackhole, startTunnel, TUNNEL_USER, tunnelOrigins, withoutUnroutedHeaders, type LocalProxy,
} from './unrouted.ts';
import { ClerkKeyError, ClerkKeyUnreachable, discoverClerkDevInstance, isClerkHandshake, type ClerkDevInstance } from '../clerk.ts';

const SAFE_METHODS = ['GET', 'HEAD', 'OPTIONS'];
const TUNNEL_ORIGIN_RE = /^(https?:\/\/)?127\.0\.0\.1:(\d+)$/;

/**
 * Why the probe refused a URL: `origin` it (or a hop of it) is outside the allowed origins;
 * `excluded` its pathname (or a hop's) matches excludeRoutes; `robots` robots.txt disallows it (or a
 * hop of it); `blocked` safety refused a hop; `unreachable` robots.txt could not be reached at all
 * (no answer: the origin is down, so it fails closed).
 */
export type ProbeRefusedKind = 'origin' | 'excluded' | 'robots' | 'blocked' | 'unreachable';

/** The probe refused to load a URL (see ProbeRefusedKind). */
export class ProbeRefusedError extends Error {
  /**
   * `temporaryRobots`: a robots.txt that cannot be read for now (a network error, a timeout, a 429 or a
   * 5xx) is why. Nothing was requested; the run queue waits and tries again (review round 2, N1).
   */
  constructor(readonly kind: ProbeRefusedKind, readonly url: string, readonly reason: string, readonly temporaryRobots = false) {
    super(`${kind}: ${url} refused (${reason})`);
  }
}

/**
 * The last-resort bound on waiting for a probe browser's launch and close (review round 2, N3): above
 * what a working one takes (the launch's 60 s, reading its pid, the close and the kill).
 */
export const PROBE_TEARDOWN_LIMIT_MS = 90_000;

/**
 * Waits for `teardown`, at most `ms`. After that the browser processes launched for it (`pids`, as
 * openProbePage reported them; read then, so one reported late counts) are killed by pid and the caller
 * goes on: a cleanup that never settles must not hold the crawl lock for good.
 */
export async function awaitTeardown(teardown: Promise<unknown>, pids: readonly number[], log: (m: string) => void, ms = PROBE_TEARDOWN_LIMIT_MS): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  // Not unref'd (withTimeout's timer is): this wait ends even when nothing else keeps the process alive.
  const done = await Promise.race([teardown.then(() => true, () => true), new Promise<false>((r) => { timer = setTimeout(() => r(false), ms); })]);
  clearTimeout(timer);
  if (done) return;
  const after = `probe browser: its cleanup did not end within ${Math.round(ms / 100) / 10} s`;
  if (pids.length === 0) log(`${after}, and no browser process id was reported to kill`);
  for (const pid of pids) {
    const gone = await killBrowserProcess(pid);
    log(`${after}; its browser process ${pid} was killed${gone ? ' and is gone' : ', but is still there'}`);
  }
}

/** The user-agent bases a crawl uses (uaDeviceFor in src/crawler.ts, D9). */
export type ProbeDevice = 'Desktop Chrome' | 'iPad (gen 7)' | 'iPhone 13';

export interface ProbeOptions {
  /**
   * The first URL the probe will load: its origin is a tunnel destination and, with the config's
   * start origin and safety.allowedOrigins, one of the origins the page may navigate to.
   */
  url: string;
  /** The page size. `isMobile` and `hasTouch` are a crawl viewport's (default false: a desktop page without touch). */
  viewport: { width: number; height: number; isMobile?: boolean; hasTouch?: boolean };
  /** The user-agent base (default 'Desktop Chrome'); userAgentSuffix is appended to it. */
  device?: ProbeDevice;
  /** prefers-color-scheme emulation (default: Playwright's, 'light'). */
  colorScheme?: 'light' | 'dark' | 'no-preference';
  /** prefers-reduced-motion emulation (default: Playwright's, 'no-preference'). */
  reducedMotion?: 'reduce' | 'no-preference';
  /**
   * A function body run in every frame before the page's own scripts, after the guard script (so it
   * cannot undo a guard). It is appended to the guard in one init script, wrapped in a function, and
   * is parsed here first: a body that is not valid JavaScript is refused before any browser starts.
   * The contrast pass sets a theme's localStorage entries with it.
   */
  initScript?: string;
  /**
   * Judge goto(opts.url) and its redirect hops as Crawler.root() judges a crawl's start URL: by the
   * request block and robots.txt only, not by safety.allowedOrigins or excludeRoutes. A crawl
   * accepts a start URL on an excluded route, and follows a start URL that redirects to another
   * origin (http: to https:, apex to www); a tool that reads the crawl's start page must load what
   * the crawl loads. Navigations the page starts itself, and goto of any other URL, stay confined.
   * Default false.
   */
  startUrlAsRoot?: boolean;
  /** Refuse non-redirect main-frame responses whose Content-Type is not HTML (F11 / review round 1 finding 6). */
  requireHtmlDocument?: boolean;
  /**
   * D16: the Clerk development instance whose dev-browser handshake a main-frame navigation may take
   * (the one off-origin hop, to exactly that Frontend API host, returning to an allowed origin). Left
   * undefined, it is read from the app when the config sets safety.clerkDevHandshake; null: none. With
   * safety.clerkDevHandshake set, the start URL's own redirect chain is confined like any other.
   */
  clerk?: ClerkDevInstance | null;
  /**
   * D16, sign-in only (src/auth.ts): non-navigation requests (fetch, XHR) of another method than GET,
   * HEAD and OPTIONS whose URL matches one of these are sent. Everything else stays as strict as a
   * probe: no other write, no write navigation, beacons dropped. Default: none.
   */
  mutatingAllow?: RegExp[];
  /**
   * D16, sign-in in mode "ticket" only: like mutatingAllow, but judged on the request's method and body
   * too (`body` null without one, undefined when it cannot be read). Default: none.
   */
  allowWrite?: (url: string, method: string, body: string | null | undefined) => boolean;
  /** D16, sign-in in mode "ticket" only: why a request of any method is refused on top of the probe's own rules, or null. */
  refuseRequest?: (url: string, method: string, body: string | null | undefined, headers?: Record<string, string>) => string | null;
  log?: (m: string) => void;
  /**
   * Dead-page triage review: aborting it while the probe is still opening closes the probe browser at
   * once (its process is killed when it does not close in time), so an open the caller gave up on
   * never leaves a browser behind. Ignored once openProbePage has returned (close it then).
   */
  signal?: AbortSignal;
  /**
   * Whether Playwright's own SIGINT/SIGTERM/SIGHUP handlers close the probe browser (default true).
   * The run queue's worker owns those signals (its version probe passes false): it stops the probe
   * itself and closes it.
   */
  handleSignals?: boolean;
  /** Told the browser's main process id right after the launch, when it is known (browserPid; the run queue's sign-in, review B-4). */
  onBrowserPid?: (pid: number) => void;
  /** Bounds Playwright's chromium.launch (default 60_000 ms). */
  launchTimeoutMs?: number;
  /** Tests: overrides Playwright's launch (default chromium.launch / launchChromium). */
  launch?: (opts: LaunchOptions) => Promise<Browser>;
}

export interface ProbePage {
  page: Page;
  /**
   * Loads `url` in the page: robots.txt first (refused before any request but robots.txt), then the
   * polite pause, then the navigation. A redirect hop robots.txt or safety refuses fails with
   * ProbeRefusedError. Returns the main response (null when the navigation produced none).
   * `hostLoadWait: false` skips the host-load wait (the caller waited already). `waitUntil` (default
   * 'load') is the navigation's own wait: the run queue's version probe waits for 'domcontentloaded', as
   * the crawler does (review round 2, N2: a start page whose `load` comes late failed every probe, while
   * the crawl itself ran fine), and then for `load` on its own, bounded and allowed to fail.
   */
  goto(url: string, opts?: { hostLoadWait?: boolean; waitUntil?: 'load' | 'domcontentloaded' }): Promise<Response | null>;
  /**
   * Why goto(url) would refuse `url` before any page request (allowed origins, excludeRoutes,
   * robots.txt; for opts.url under startUrlAsRoot, robots.txt alone), or null. It requests nothing
   * but, on first use of an origin, its robots.txt. For a caller to check where a page ended up (a
   * client-side route change sends no request).
   */
  refusalFor(url: string): Promise<ProbeRefusedError | null>;
  /**
   * The latest main-frame navigation or redirect hop refused since the last goto began, or null. After
   * a goto that succeeded, it is a navigation the page started itself (a script or meta redirect): the
   * probe aborted it, and the page now shows the browser's error page, not the target.
   */
  readonly navigationRefused: ProbeRefusedError | null;
  /** Requests the safety layers refused so far (route layer, browser-wide session, guard, WebSockets, popups, navigations off the allowed origins or onto excludeRoutes). */
  readonly blocked: number;
  /** The Clerk development instance whose handshake this probe allows, or null. */
  readonly clerk: ClerkDevInstance | null;
  /**
   * Closes the probe browser, waiting at most `waitMs` (default BROWSER_CLOSE_WAIT_MS); one that does
   * not close in time has its process killed (src/crawl/browser-process.ts). Never throws.
   */
  close(waitMs?: number): Promise<void>;
}

interface PausedRequest { requestId: string; request: { url: string; method: string; headers?: Record<string, string>; postData?: string; hasPostData?: boolean }; resourceType?: string }
interface PausedResponse {
  requestId: string;
  /** The frame the document is for (F11 / review finding 6: top-frame non-HTML/attachment check). */
  frameId?: string;
  request: { url: string; method: string };
  responseStatusCode?: number;
  responseStatusText?: string;
  responseHeaders?: { name: string; value: string }[];
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** A routed request's body as text: null without one, undefined when it cannot be read. */
function bodyText(req: Request): string | null | undefined {
  try {
    const b = req.postDataBuffer();
    return b === null ? null : b.toString('latin1');
  } catch {
    return undefined;
  }
}

function isNavigation(req: Request): boolean {
  try {
    return req.isNavigationRequest();
  } catch {
    return false;
  }
}

/**
 * Opens the probe page with every layer in place; on failure nothing is left running (fail closed).
 * unbounded-ok: every caller bounds this open as a whole (test/unbounded-calls.ts checks each caller in a session module): inside a queue cycle, the queue's probeAppVersion and signInTestUser (src/auth.ts, D16) each run it in one step() raced against its bound and a stop; breakpoint detection runs it under its deadline. A caller that gives up aborts `signal` (the browser is then closed, or its process killed) and closes the probe on every path.
 *
 * Review round 2 (N4): this covers openProbePage's own body only, not the methods of the ProbePage it
 * returns (goto has its own justification), and it holds only while every caller bounds the open: a new
 * caller inside a queue cycle is flagged until it runs the open inside a bound (boundedStep,
 * src/crawl/browser-process.ts) and launches without Playwright's signal handlers (handleSignals: false).
 */
export async function openProbePage(cfg: CrawlConfig, opts: ProbeOptions): Promise<ProbePage> {
  const log = opts.log ?? (() => {});
  // The caller's init script shares one script with the guard: a body that does not parse would take
  // the guard down with it. Parsed (never run) here, before anything starts.
  if (opts.initScript !== undefined) {
    try {
      new Function(opts.initScript);
    } catch (e) {
      throw new TypeError(`ProbeOptions.initScript is not a valid function body: ${(e as Error).message}`);
    }
  }
  const startOrigin = new URL(opts.url).origin;
  const blockRes = cfg.safety.blockRequestPatterns.map((p) => new RegExp(p, 'i'));
  let blocked = 0;
  const count = (): void => {
    blocked++;
  };

  const mutAllow = opts.mutatingAllow ?? [];
  /**
   * Crawler.requestBlock, minus the mutating allowlist: a probe never sends a non-GET/HEAD/OPTIONS
   * request. D16: a sign-in probe's `mutatingAllow` lets such a request through when it is not a
   * navigation (`nav` false) and its URL matches.
   */
  const requestBlock = (url: string, method: string, nav: boolean, body: string | null | undefined, headers?: Record<string, string>): string | null => {
    if (!egressAllowed(url, startOrigin)) return 'egress refused';
    const b = blockRes.find((r) => r.test(url));
    if (b) return `matches blockRequestPatterns /${b.source}/`;
    const refused = opts.refuseRequest?.(url, method, body, headers) ?? null;
    if (refused !== null) return refused;
    if (!SAFE_METHODS.includes(method.toUpperCase()) && (nav || !(mutAllow.some((r) => r.test(url)) || opts.allowWrite?.(url, method, body) === true))) {
      return `${method.toUpperCase()} (a probe sends GET, HEAD and OPTIONS only${mutAllow.length || opts.allowWrite ? ', and the sign-in its Clerk calls' : ''})`;
    }
    return null;
  };

  // robots.txt per origin, fetched on first use (D11), after the polite pause (D4).
  const policies = new Map<string, Promise<RobotsPolicy>>();
  let delayMs = cfg.politeness.actionDelayMs;
  const policyFor = (origin: string): Promise<RobotsPolicy> => {
    let p = policies.get(origin);
    if (!p) {
      p = (async () => {
        await sleep(delayMs);
        const policy = await fetchRobots(origin, { userAgent: cfg.userAgentSuffix, signal: opts.signal });
        log(`robots ${origin}: ${policy.reason}`);
        return policy;
      })();
      policies.set(origin, p);
    }
    return p;
  };
  /** The origins a robots opt-out (respectRobots false, with its reason) was written for. */
  const optedOut = new Set([cfg.startUrl, ...cfg.safety.allowedOrigins].flatMap((o) => {
    try {
      return [new URL(o).origin];
    } catch {
      return [];
    }
  }));
  /** The origins a main-frame navigation may go to: the probe's first URL's and the config's. */
  const allowedOrigins = new Set([startOrigin, ...optedOut]);
  const excludeRes = cfg.excludeRoutes.map((p) => new RegExp(p, 'i'));
  // D16: the Clerk development instance (safety.clerkDevHandshake), read before any browser starts.
  let clerk: ClerkDevInstance | null = opts.clerk ?? null;
  const confineRoot = cfg.safety.clerkDevHandshake != null;

  /**
   * Why the config refuses a main-frame navigation to `url`, or null: not http(s), outside the
   * allowed origins (SafetyRules.isAllowedUrl, plus the probe's first origin), or a pathname on
   * excludeRoutes (the test candidateActions applies to links). Decided without any request.
   */
  const configBlock = (url: string, asRoot = false): { kind: 'origin' | 'excluded'; reason: string } | null => {
    let u: URL;
    try {
      u = new URL(url);
    } catch {
      return { kind: 'origin', reason: 'not a URL' };
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return { kind: 'origin', reason: `a ${u.protocol} URL is never loaded` };
    // D16: the Clerk dev-browser handshake, exactly, to the Frontend API host the app's key decodes to.
    if (clerk !== null && isClerkHandshake(url, clerk.host, allowedOrigins)) return null;
    // The start URL's own chain under startUrlAsRoot: Crawler.root() applies neither rule to it
    // (with safety.clerkDevHandshake set, it stays on the allowed origins, as the crawl's does).
    if (asRoot && !(confineRoot && !allowedOrigins.has(u.origin))) return null;
    if (!allowedOrigins.has(u.origin)) return { kind: 'origin', reason: `${u.origin} is outside the allowed origins (${[...allowedOrigins].join(', ')})${confineRoot ? '; safety.clerkDevHandshake allows only the Clerk handshake' : ''}` };
    const ex = excludeRes.find((r) => r.test(u.pathname));
    if (ex) return { kind: 'excluded', reason: `${u.pathname} matches excludeRoutes /${ex.source}/` };
    return null;
  };
  /** A URL as requests carry it: absolute, without its fragment. */
  const requestKey = (url: string): string => {
    try {
      const u = new URL(url);
      u.hash = '';
      return u.href;
    } catch {
      return url;
    }
  };
  const rootKey = opts.startUrlAsRoot === true ? requestKey(opts.url) : null;
  const isRoot = (url: string): boolean => rootKey !== null && requestKey(url) === rootKey;
  /**
   * The redirect chain of goto(opts.url) under startUrlAsRoot, while it lasts: the one URL whose
   * response is awaited now (the start URL, then each hop followed in turn), and whether the goto's
   * first request is still to come. It ends, and this is null again, as soon as that URL answers
   * with anything but a redirect that is followed. That response is paused before any script of
   * the new page runs, so a navigation the page starts itself, even one to the start URL and
   * before `load`, is never taken for part of the chain.
   */
  let rootChain: { url: string; firstPending: boolean } | null = null;
  /** Changes whenever a goto starts or settles its navigation: a chain is only ever carried on within the goto it began in. */
  let gotoSeq = 0;
  /**
   * Why robots.txt refuses `url` (or its Crawl-delay is above the cap), or null.
   * Review round 1 (finding 2): carries whether the block came from a temporary robots.txt fetch
   * failure (5xx, 429, network error, timeout) so callers retry outages while staying fail-closed.
   */
  const robotsBlock = async (url: string): Promise<{ reason: string; transient: boolean } | null> => {
    let origin: string;
    try {
      origin = new URL(url).origin;
    } catch {
      return { reason: 'not a URL', transient: false };
    }
    if (!cfg.safety.respectRobots && optedOut.has(origin)) return null;
    const policy = await policyFor(origin);
    if (policy.crawlDelaySec !== null && policy.crawlDelaySec > ROBOTS_MAX_CRAWL_DELAY_SEC) {
      return { reason: `Crawl-delay ${policy.crawlDelaySec}s exceeds cap ${ROBOTS_MAX_CRAWL_DELAY_SEC}s`, transient: false };
    }
    delayMs = Math.max(delayMs, effectiveActionDelayMs(cfg.politeness.actionDelayMs, policy.crawlDelaySec));
    const v = robotsVerdict(policy, url);
    return v.allowed ? null : { reason: v.reason, transient: policy.transient === true };
  };

  /** Why goto(url) refuses `url` before any page request: the config first (no request at all), then robots.txt. */
  const refusalFor = async (url: string): Promise<ProbeRefusedError | null> => {
    const cb = configBlock(url, isRoot(url));
    if (cb !== null) return new ProbeRefusedError(cb.kind, url, cb.reason);
    const rb = await robotsBlock(url);
    return rb === null ? null : new ProbeRefusedError(rb.transient ? 'unreachable' : 'robots', url, rb.reason, rb.transient);
  };

  // D16: read before any browser starts (robotsBlock above is in scope now).
  if (opts.clerk === undefined && cfg.safety.clerkDevHandshake != null) {
    /** A key path was not requested because its robots.txt cannot be read for now. */
    let robotsOutage = false;
    try {
      clerk = await discoverClerkDevInstance(new URL(cfg.startUrl).origin, cfg.safety.clerkDevHandshake.keyPaths, {
        userAgent: `${devices[opts.device ?? 'Desktop Chrome'].userAgent} ${cfg.userAgentSuffix}`.trim(),
        refuse: async (u) => {
          const req = requestBlock(u, 'GET', true, null);
          if (req !== null) return { reason: req, transient: false };
          const rb = await robotsBlock(u);
          if (rb?.transient) robotsOutage = true;
          return rb;
        },
        timeoutMs: cfg.politeness.navigationTimeoutMs,
        signal: opts.signal,
      });
      log(`clerk: development instance ${clerk.host} (key read from ${clerk.keyUrl}); its dev-browser handshake is allowed`);
    } catch (e) {
      if (e instanceof ClerkKeyUnreachable) throw new ProbeRefusedError('unreachable', cfg.startUrl, e.message, robotsOutage);
      if (e instanceof ClerkKeyError) throw new ProbeRefusedError('blocked', cfg.startUrl, `safety.clerkDevHandshake: ${e.message}`);
      throw e;
    }
  }
  /** Main-frame navigations and hops refused: first URL of the chain -> why. */
  const refused = new Map<string, ProbeRefusedError>();

  let blackhole: LocalProxy | null = null;
  let tunnel: LocalProxy | null = null;
  let launching: Promise<Browser> | undefined;
  let pid: number | null = null;
  let closing: Promise<void> | undefined;
  const close = (waitMs?: number): Promise<void> => {
    closing ??= (async () => {
      const browser = await launching?.catch(() => undefined);
      try {
        await closeBrowserBounded(browser, pid, log, waitMs);
      } finally {
        await blackhole?.close().catch(() => {});
        await tunnel?.close().catch(() => {});
      }
    })();
    return closing;
  };
  // Before launch, setup checks the signal after acquiring both proxies and closes them in catch.
  const onAbort = (): void => { if (launching) void close(5_000); };
  opts.signal?.addEventListener('abort', onAbort);

  try {
    // The tunnel takes only this probe's secret, held in this closure and Chromium's auth cache.
    const secret = newTunnelSecret();
    blackhole = await startBlackhole();
    tunnel = await startTunnel({ secret, origins: tunnelOrigins([opts.url, ...cfg.safety.allowedOrigins]) });
    const tunnelPort = tunnel.port;
    if (opts.signal?.aborted) throw new Error('the probe was given up before its browser was launched');
    const handle = opts.handleSignals ?? true;
    // Playwright's own launch timeout bounds the launch (and kills a browser that did not start).
    const launchOpts = { headless: cfg.headless, args: proxyArgs(blackhole.port, tunnelPort), timeout: opts.launchTimeoutMs ?? 60_000, ...browserEnv() };
    const launch = opts.launch ?? (handle ? chromium.launch.bind(chromium) : launchChromium);
    launching = launch(launchOpts).then(async (browser) => {
      pid = await browserPid(browser);
      if (pid !== null) opts.onBrowserPid?.(pid);
      return browser;
    });
    const browser = await launching;
    if (opts.signal?.aborted) throw new Error('the probe was given up while its browser was launched');

    const browserCdp: CDPSession = await browser.newBrowserCDPSession();
    browserCdp.on('Fetch.requestPaused', (e: PausedRequest) => {
      void (async () => {
        try {
          const r = e.request;
          if (requestBlock(r.url, r.method, e.resourceType === 'Document', r.hasPostData ? (r.postData ?? undefined) : null, r.headers) !== null) {
            count();
            await browserCdp.send('Fetch.failRequest', { requestId: e.requestId, errorReason: 'BlockedByClient' });
            return;
          }
          await browserCdp.send('Fetch.continueRequest', { requestId: e.requestId });
        } catch {
          /* the request, its target or the browser went away */
        }
      })();
    });
    const answered = new Set<string>();
    browserCdp.on('Fetch.authRequired', (e) => {
      const port = e.authChallenge.origin.match(TUNNEL_ORIGIN_RE)?.[2];
      const ours = e.authChallenge.source === 'Proxy' && port === String(tunnelPort) && !answered.has(e.requestId);
      if (ours) answered.add(e.requestId);
      const authChallengeResponse = ours ? { response: 'ProvideCredentials' as const, username: TUNNEL_USER, password: secret } : { response: 'Default' as const };
      browserCdp.send('Fetch.continueWithAuth', { requestId: e.requestId, authChallengeResponse }).catch(() => {});
    });
    await browserCdp.send('Fetch.enable', { handleAuthRequests: true, patterns: [{ urlPattern: '*', requestStage: 'Request' }] });

    const context: BrowserContext = await browser.newContext({
      viewport: { width: opts.viewport.width, height: opts.viewport.height },
      isMobile: opts.viewport.isMobile ?? false,
      hasTouch: opts.viewport.hasTouch ?? false,
      deviceScaleFactor: 1,
      userAgent: `${devices[opts.device ?? 'Desktop Chrome'].userAgent} ${cfg.userAgentSuffix}`.trim(),
      acceptDownloads: false,
      storageState: cfg.role.storageState ?? undefined,
      serviceWorkers: 'block',
      ...(opts.colorScheme !== undefined ? { colorScheme: opts.colorScheme } : {}),
      ...(opts.reducedMotion !== undefined ? { reducedMotion: opts.reducedMotion } : {}),
    });
    context.setDefaultNavigationTimeout(cfg.politeness.navigationTimeoutMs);
    context.setDefaultTimeout(cfg.politeness.settleTimeoutMs + 2000);
    await context.exposeBinding(GUARD_BINDING, count);
    // One init script: the guard, then the caller's body in a function of its own. The order is this
    // string's, not the order Playwright happens to run separate init scripts in, so the guard has
    // always captured every built-in it relies on first.
    await context.addInitScript(`${guardScript({ dropBeacons: true, beaconAllow: [] })}\n;(function () {\n${opts.initScript ?? ''}\n})();`);
    await context.routeWebSocket(() => true, async (ws) => {
      count();
      await ws.close({ code: 1008, reason: 'blocked by the probe' }).catch(() => {});
    });
    let page: Page | null = null;
    await context.route('**/*', async (route) => {
      const req = route.request();
      const url = req.url();
      if (requestBlock(url, req.method(), isNavigation(req), bodyText(req), req.headers()) !== null) {
        count();
        return route.abort('blockedbyclient');
      }
      if (!isNavigation(req)) return route.continue();
      // Only the probe page's own main frame navigates: popups and sub-frames are never loaded.
      let main = false;
      try {
        main = req.frame().page() === page && req.frame().parentFrame() === null;
      } catch {
        main = false; // a popup's first navigation has no frame yet
      }
      if (!main) {
        count();
        return route.abort('blockedbyclient');
      }
      // A navigation the page started itself (location, a meta refresh, a GET form) is judged like
      // goto's. Under startUrlAsRoot, the first request for opts.url while its goto is in flight is
      // that goto's own.
      const asRoot = rootChain !== null && rootChain.firstPending && rootChain.url === requestKey(url);
      if (asRoot) rootChain!.firstPending = false;
      const cb = configBlock(url, asRoot);
      if (cb !== null) {
        count();
        refused.set(url, new ProbeRefusedError(cb.kind, url, cb.reason));
        log(`  ${cb.kind}: ${url} (${cb.reason}); aborted`);
        return route.abort('blockedbyclient');
      }
      const rb = await robotsBlock(url);
      if (rb !== null) {
        refused.set(url, new ProbeRefusedError(rb.transient ? 'unreachable' : 'robots', url, rb.reason, rb.transient));
        log(`  robots: ${url} (${rb.reason}); aborted`);
        return route.abort('blockedbyclient');
      }
      return route.continue();
    });
    page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    const mainFrameId = opts.requireHtmlDocument ? (await cdp.send('Page.getFrameTree')).frameTree.frame.id : undefined;
    cdp.on('Fetch.requestPaused', (e: PausedResponse) => {
      void (async () => {
        // unbounded-ok: a helper of this Fetch.requestPaused handler, called only inside it (Playwright runs the handler; the session never awaits it).
        const fail = (): Promise<unknown> => cdp.send('Fetch.failRequest', { requestId: e.requestId, errorReason: 'BlockedByClient' });
        try {
          const status = e.responseStatusCode ?? 0;
          const loc = (e.responseHeaders ?? []).find((h) => h.name.toLowerCase() === 'location')?.value;
          // Is this the response the start URL's chain (startUrlAsRoot) is waiting for? Whatever it
          // is, the chain ends here, before anything is awaited; only a hop that passes every check
          // below carries it on, at the hop's URL. (firstPending is false once the goto's own
          // request has been through the route layer, which is before any response to it.)
          const inRoot = rootChain !== null && !rootChain.firstPending && rootChain.url === requestKey(e.request.url);
          const seq = gotoSeq;
          if (inRoot) rootChain = null;
          if (status >= 300 && status < 400 && loc) {
            const url = e.request.url;
            let next: string | null = null;
            try {
              next = new URL(loc, url).href;
            } catch {
              /* the browser cannot follow it either */
            }
            if (next !== null) {
              const unsafe = SAFE_METHODS.includes(e.request.method.toUpperCase()) ? requestBlock(next, 'GET', true, null) : `${status} after a ${e.request.method} navigation`;
              if (unsafe !== null) {
                count();
                refused.set(url, new ProbeRefusedError('blocked', url, `redirect to ${next}: ${unsafe}`));
                log(`  blocked: ${url} redirects to ${next} (${unsafe}); aborted`);
                await fail();
                return;
              }
              // A hop of the start URL's own chain is judged as the start URL is, and carries the chain on.
              const cb = configBlock(next, inRoot);
              if (cb !== null) {
                count();
                refused.set(url, new ProbeRefusedError(cb.kind, url, `redirect to ${next}: ${cb.reason}`));
                log(`  ${cb.kind}: ${url} redirects to ${next} (${cb.reason}); aborted`);
                await fail();
                return;
              }
              // The Clerk handshake is a hop of the app's own request, on Clerk's host: robots.txt of the
              // app governs the page, not Clerk's (the crawler never reads it either).
              const rb = clerk !== null && isClerkHandshake(next, clerk.host, allowedOrigins) ? null : await robotsBlock(next);
              if (rb !== null) {
                refused.set(url, new ProbeRefusedError(rb.transient ? 'unreachable' : 'robots', url, `redirect to ${next}: ${rb.reason}`, rb.transient));
                log(`  robots: ${url} redirects to ${next} (${rb.reason}); aborted`);
                await fail();
                return;
              }
              // The hop is followed: the chain goes on at its URL. The browser requests it only
              // once this response is continued, below. Not if that goto settled while robots.txt
              // was awaited (a timeout): its chain is over.
              if (inRoot && gotoSeq === seq) rootChain = { url: requestKey(next), firstPending: false };
            }
          }
          // F11 (review round 1, finding 6): a main-frame document that is not HTML, or one to be
          // downloaded (Content-Disposition: attachment), is not a page of the app. Fail it before
          // Chromium starts a download ("Download is starting") so the probe raises a typed refusal.
          // A 429 or 5xx answered that way (a gateway's plain-text error) is an outage, not a refusal.
          if (mainFrameId !== undefined && e.frameId === mainFrameId && !(status >= 300 && status < 400 && loc !== undefined)) {
            const headers = e.responseHeaders ?? [];
            const type = nonHtmlDocumentType(headers) ?? (isAttachment(headers) ? 'Content-Disposition: attachment' : null);
            if (type !== null) {
              const kind = status === 429 || status >= 500 ? 'unreachable' : 'blocked';
              const reason = `not an HTML document (${type}), status ${status}`;
              refused.set(e.request.url, new ProbeRefusedError(kind, e.request.url, reason));
              log(`  ${kind}: ${e.request.url} (${reason}); aborted`);
              await fail();
              return;
            }
          }
          const stripped = withoutUnroutedHeaders(e.responseHeaders ?? []);
          if (stripped !== null) {
            if (stripped.speculation) count();
            // responsePhrase: Chromium refuses an empty phrase, which every HTTP/2 response has (D16).
            await cdp.send('Fetch.continueResponse', { requestId: e.requestId, responseCode: status, responsePhrase: responsePhrase(status, e.responseStatusText), responseHeaders: stripped.kept });
            return;
          }
          await cdp.send('Fetch.continueRequest', { requestId: e.requestId });
        } catch {
          // The page or the browser went away while the response was paused, or Chromium refused the
          // answer: never leave the request paused (fail closed).
          await fail().catch(() => {});
        }
      })();
    });
    await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*', resourceType: 'Document', requestStage: 'Response' }] });
    await cdp.send('Page.setPrerenderingAllowed', { isAllowed: false });
    // PR #7 (09a0c5b): a "leave site?" (beforeunload) dialog is accepted: dismissing it cancels every
    // later navigation (net::ERR_ABORTED), and leaving submits nothing. Every other dialog is dismissed.
    page.on('dialog', (d) => (d.type() === 'beforeunload' ? d.accept() : d.dismiss()).catch(() => {}));

    const thePage = page;
    opts.signal?.removeEventListener('abort', onAbort);
    if (opts.signal?.aborted) throw new Error('the probe was given up while it opened');
    return {
      page: thePage,
      get blocked() {
        return blocked;
      },
      get clerk() {
        return clerk;
      },
      get navigationRefused() {
        return [...refused.values()].at(-1) ?? null;
      },
      close,
      refusalFor,
      async goto(url: string, gotoOpts: { hostLoadWait?: boolean; waitUntil?: 'load' | 'domcontentloaded' } = {}): Promise<Response | null> {
        // D4: wait while the host is overloaded, then the config and robots.txt, then the pause, then the page.
        refused.clear();
        if (gotoOpts.hostLoadWait !== false) await waitForLoad(cfg.politeness, log);
        const refusal = await refusalFor(url);
        if (refusal !== null) throw refusal;
        await sleep(delayMs);
        // Again, right before the navigation: the page still showing may have started a navigation
        // of its own during the waits above. A refusal of that one says nothing about this load.
        refused.clear();
        gotoSeq++;
        if (isRoot(url)) rootChain = { url: requestKey(url), firstPending: true };
        try {
          // unbounded-ok: bounded by the navigation timeout (context default), and by the caller's step() in a queue cycle.
          return await thePage.goto(url, { waitUntil: gotoOpts.waitUntil ?? 'load' });
        } catch (e) {
          const r = refused.get(url) ?? [...refused.values()][0];
          if (r && /ERR_BLOCKED_BY_CLIENT/.test((e as Error).message)) throw r;
          throw e;
        } finally {
          rootChain = null;
          gotoSeq++;
        }
      },
    };
  } catch (e) {
    opts.signal?.removeEventListener('abort', onAbort);
    await close(5_000);
    throw e;
  }
}
