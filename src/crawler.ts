// Priority-frontier UI crawler (D10; breadth-first in bounded mode with no priorities). One browser, one page, one action at a time, with a pause before each.
// Modes (D10): `bounded` caps the crawl by budget.maxStates, timeLimitSec and a hard maxDepth; `full`
// ignores those three and runs in chunks (one session = one chunk, ended by --session-limit or
// --chunk-states) until the frontier empties or an overall cap (--total-states, --total-time,
// budget.hardMaxStates) is reached. `flows` has bounded's overall caps and a soft maxDepth, and walks
// towards the declared flows (src/crawl/walkthrough.ts) until each is reached or the budget is spent;
// `full` with flowsFirst runs a flows phase first (CheckpointV2.phase 'flows' -> 'full').
// Every mode runs the flow suggester (src/measure/suggest.ts) on each new state: it only reads what
// was captured, and the crawler is the single writer of runs/<id>/suggestions.json (C6).
import { readFileSync, existsSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  devices, errors, request as apiRequest, type APIRequestContext, type Browser, type BrowserContext, type CDPSession, type ElementHandle, type JSHandle, type Page, type WebSocketRoute,
  type Route,
} from 'playwright';
import {
  ConfigError, configHash, DEFAULT_PLATEAU, DEFAULTS, hardStateCeiling, resolveViewport, type CrawlConfig, type QualityConfig, type ResolvedViewport, type SuggestConfig,
} from './config.ts';
import { addTraversable, effectiveReplayChainLimit, isTraversable, relaxDepths } from './crawl/depth.ts';
import {
  assertCheckpointMode, assertResumableCheckpoint, CHECKPOINT_VERSION, CrawlModeError, effectiveWeights, Frontier, userPart, type CheckpointV2, type GoalContext,
  priorityOf, type GoalScorer, type PriorityRule,
} from './crawl/frontier.ts';
import { APP_VERSION_SCRIPT, normalizeAppVersion } from './crawl/app-version.ts';
import { OverlayBusyError, overlayFlows, overlayHash, overlayRules, readOverlay, type Overlay } from './crawl/overlay-format.ts';
import { LiveFeatureMap, walkableFlows, WalkthroughTracker, writeWalkthroughs } from './crawl/walkthrough.ts';
import { deriveFeatures, writeFeatures } from './measure/features.ts';
import {
  BROWSER_CLOSE_WAIT_MS, browserPid, closeBrowserBounded, launchChromium, PAGE_STEP_GRACE_MS, PAGE_STEP_TIMEOUT_MS, withTimeout,
} from './crawl/browser-process.ts';
import {
  CAPTURE_TIMEOUT_MS, CaptureStepError, captureState, dropStateImages, screenshotKind, VIEWPORT_SHOT_NOTE_PREFIX, FALLBACK_SHOT_TIMEOUT_MS, cssRejectedByBrowser, DocumentReloadedError, SCREENS_DIR, typedField, type TypedField,
} from './crawl/screenshot.ts';
import {
  GUARD_BINDING, guardScript, nonHtmlDocumentType, newTunnelSecret, proxyArgs, responsePhrase, startBlackhole, startTunnel, TUNNEL_USER, tunnelOrigins, withoutUnroutedHeaders, type LocalProxy,
} from './crawl/unrouted.ts';
export { documentType } from './crawl/unrouted.ts';
import { frameLabel, RelayRegistry, relaySocket, wsGuard } from './crawl/ws-relay.ts';
import { pathPattern, requestKey, Tally } from './crawl/egress-log.ts';
import {
  CLERK_STATE_SCRIPT, ClerkKeyError, discoverClerkDevInstance, discoverClerkProductionInstance, foreignOrgInRequest, isClerkEnvironmentTouch, isClerkFapiUrl, isClerkHandshake, isClerkOrgTouch,
  isClerkSessionTouchPath, isMultipartBody, isTicketMode, noClerkPathRe, orgViolation, redactSecrets, resolveSignIn, ticketProduction,
  SIGN_IN_DEFAULTS, type ClerkDevInstance, type ClerkLiveState, type OrgGuardConfig, type ProductionSignIn,
} from './clerk.ts';
import { pinCitation } from './pin.ts';
import {
  effectiveActionDelayMs, egressAllowed, fetchRobots, ROBOTS_CACHE_MAX_AGE_MS, ROBOTS_MAX_CRAWL_DELAY_SEC, ROBOTS_MAX_REDIRECTS,
  robotsVerdict, type RobotsPolicy,
} from './crawl/robots.ts';
import {
  SCHEMA_VERSION,
  type ActionRef, type AppVersionChange, type ContrastSample, type Control, type CrawlMode, type CrawlStats, type Edge, type Graph, type PageReload, type PageTimeout, type RawControl, type RawPage,
  type Screenshot, type SnapshotMeta, type State, type StateAudits, type StyleSample,
} from './model.ts';
import { makeSafety, type SafetyRules } from './safety.ts';
import type { FlowSpec } from './config.ts';
import { flowRoute } from './digest.ts';
import {
  brief, isBlockedWrite, RESULT_POLL_MS, RESULT_TIMEOUT_MS, RESULT_WATCH_SRC, RESULTS_FILE, RESULTS_VERSION, resultGoalOf, resultSpecHash,
  type ResultGoal, type ResultOutcome, type ResultsFile, type ResultSignal,
} from './result-goal.ts';
import { hashMeasureConfig, isJoinedFlow, type FlowDecl, type FlowId } from './measure/config.ts';
import { startState } from './measure/graph.ts';
import { matchablePageFromRaw, matchablePageFromState, matches, type MatchablePage } from './measure/matcher.ts';
import {
  betweennessEntries, betweennessInterval, parseSuggestionsFile, suggestForState, SuggestionSet, suggestionsFile, type BetweennessResult, type Suggestion, type SuggestContext,
} from './measure/suggest.ts';
import { isNearDuplicate, signatureOf, signatureParts, type SignatureParts } from './signature.ts';
import { encodeJsonWithin, JsonSizeError, MAX_JSON_CHARS, SIZE_CEILING_FRACTION, writeFileAtomic, writeGraphJson, writeGraphSqlite } from './store.ts';
import { waitForLoad } from './lock.ts';
import { HostPauseClock } from './crawl/host-pause.ts';
import { ANCESTOR_HIT, hitAt } from './crawl/cover.ts';
import {
  failedAxeAudits, QUALITY_FACTS_FILE, QUALITY_SRC, QualityFactsStore, runInPageAxe, safeAxeError, sanitizeStateFacts, type StateQualityFacts,
} from './crawl/quality-facts.ts';
import { confine, crawlRunsRoot, ensurePrivateDir, runsRoot, writePrivateAtomic } from './paths.ts';

const COLLECT_SRC = readFileSync(new URL('./browser/collect.js', import.meta.url), 'utf8').trim();
const PKG = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };

/** The flow suggester's file in the run directory (C6 SuggestionsFile). The crawler is its single writer. */
export const SUGGESTIONS_FILE = 'suggestions.json';
export { QUALITY_FACTS_FILE };

/**
 * The in-page axe step's own bound (review m2), shorter than a page step's: an axe run past it is
 * recorded as `error: 'timed out'` on a state that is kept. AXE_LIVENESS_MS bounds the one-line
 * evaluate that then tells a slow axe from a stuck page.
 */
const AXE_STEP_MS = 10_000;
const AXE_LIVENESS_MS = 5_000;

/** checkpoint.json: CheckpointV2 (C8, src/crawl/frontier.ts). A v1 checkpoint ({ graph, queue, sigParts }) is refused on --resume. */
export type Checkpoint = CheckpointV2;

export interface CrawlOptions {
  config: CrawlConfig;
  /** A viewport spec (preset, config name or WxH[,touch]); ignored when resolvedViewport is given. */
  viewport: string;
  /** The viewport, already resolved (the crawl-set runner passes it). Its class is stamped into the snapshot. */
  resolvedViewport?: ResolvedViewport;
  /** Id of the crawl set this snapshot is a member of; stamped into snapshot.crawlSet (D9). */
  crawlSet?: string | null;
  /** Called once a new snapshot's run directory exists, before its first page (the set runner records it in set.json). */
  onRunDir?: (snapshotId: string, runDir: string) => void;
  /** Resume from this run directory's checkpoint.json. */
  resumeDir?: string;
  appVersion?: string;
  log?: (msg: string) => void;
  /**
   * Stop this invocation (resumably) after this many seconds of wall time. In bounded mode the total
   * budget is budget.timeLimitSec; in full mode this is the chunk (chunk.timeSec) and is required.
   */
  sessionLimitSec?: number;
  /** 'bounded' (default), 'full' or 'flows' (D10). */
  mode?: CrawlMode;
  /** Full mode only: walk the declared flows first (phase 'flows'), then map everything (phase 'full'). */
  flowsFirst?: boolean;
  /** Full mode: end this session (resumably) once chunk.usage.newStates reaches this (chunk.maxNewStates; a new snapshot's first session counts its start state). */
  chunkMaxNewStates?: number | null;
  /**
   * Full mode: overall caps across every session of the snapshot. The crawl stops budget-exhausted once
   * the graph holds `states` states or `timeSec` seconds of crawl time were spent. Unset: no overall cap
   * but budget.hardMaxStates (SEC MOD-7).
   */
  totals?: { states: number | null; timeSec: number | null };
  /**
   * Triage t-044: the app version the run queue admitted this session on (its probe of the start page
   * just before the chunk). The session compares what it sees with it from the first page on. Unset or
   * null: the session's own first reading of the start page is the reference.
   */
  expectedAppVersion?: string | null;
  /** Override the screenshot capture timeout, CAPTURE_TIMEOUT_MS (tests). */
  captureTimeoutMs?: number;
  /** Override PAGE_STEP_TIMEOUT_MS, the bound on a page call that has no timeout of its own (tests). */
  pageStepTimeoutMs?: number;
  /** Override AXE_STEP_MS, the in-page axe step's own bound (tests). */
  axeStepTimeoutMs?: number;
  /** Override BROWSER_CLOSE_WAIT_MS, after which a browser that has not closed is killed (tests). */
  browserCloseWaitMs?: number;
  /** Override HOST_PAUSE_MIN_MS and HOST_PAUSE_TICK_MS, what counts as the process having been paused (tests; src/crawl/host-pause.ts). */
  hostPause?: { minGapMs?: number; tickMs?: number };
  /**
   * Test seams (dead-page triage): called at named points with the crawler's page, so a test can kill
   * the renderer or wedge it exactly there. 'capture-after-shot' runs between a state's shot and the
   * mask check after it (src/crawl/screenshot.ts); 'before-perform' just before an action's control is
   * looked up; 'page-open' before a page is opened (with the page it replaces), inside the bound on
   * opening it. Never set outside tests.
   */
  testHooks?: { [K in 'capture-after-shot' | 'before-perform' | 'page-open']?: (page: Page) => Promise<void> | void };
  /** Tests (D16, review finding 10): how the WebSocket relay resolves a host name before it checks it (default the system resolver). */
  wsResolve?: (host: string) => Promise<string[]>;
  /** Tests (D16, role.signIn.mode "ticket"): the fetch that reads the production key (default the global fetch). */
  clerkFetch?: typeof fetch;
  /** Override the clock (tests). */
  now?: () => number;
  /**
   * The limit the size-ceiling guard works against, in characters and in UTF-8 bytes (tests): a
   * positive integer, held to MAX_JSON_CHARS (V8's own, the default). A checkpoint.json or graph.json
   * over it in either count is treated as V8 and readFileSync treat one over theirs.
   */
  stringLimitChars?: number;
  /** Overrides the frontier's goal heuristic (tests); default: the walkthrough tracker in flows modes, else none (0). */
  goalScorer?: GoalScorer;
}

export interface CrawlResult {
  graph: Graph;
  runDir: string;
}

/**
 * CrawlOptions.stringLimitChars as the size-ceiling limit: MAX_JSON_CHARS when unset; a positive
 * integer, held to MAX_JSON_CHARS; anything else is a ConfigError.
 */
export function stringLimitOf(v: number | undefined): number {
  if (v === undefined) return MAX_JSON_CHARS;
  if (!Number.isInteger(v) || v < 1) throw new ConfigError(`stringLimitChars must be a positive integer, not ${String(v)}`);
  return Math.min(MAX_JSON_CHARS, v);
}

/** A UTC stamp for ids: yyyymmddThhmmssZ. */
export function stamp(d = new Date()): string {
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** The slice a pause sleeps in, so a stop request, the session limit or the time limit ends it promptly. */
export const PAUSE_SLICE_MS = 250;

/**
 * Sleeps `ms` in slices of at most `sliceMs`, asking `stop` before each. Returns false as soon as
 * `stop` says so (the pause was cut short), true after the full time. `nap` is injectable (tests).
 */
export async function interruptibleSleep(ms: number, stop: () => boolean, nap: (ms: number) => Promise<void> = sleep, sliceMs = PAUSE_SLICE_MS): Promise<boolean> {
  let left = ms;
  while (left > 0) {
    if (stop()) return false;
    const step = Math.min(sliceMs, left);
    await nap(step);
    left -= step;
  }
  return !stop();
}

/**
 * Triage t-042: at this many page timeouts in a row (no page load succeeded between them) the start page
 * is loaded once, in a fresh page (startPageLoads). If it does not load either, the app is down: the
 * session ends, resumably (status interrupted, stopReason "page timeouts: ..."). If it loads, only a
 * part of the app hangs: the session goes on and the attempt under way is over. One timeout is recorded
 * against its state or edge and the crawl goes on with a fresh page; reaching a state tries its entry
 * URL twice, so 5 is two states that will not load plus one more failure, one state three levels into a
 * hanging section (2 + 2 + 1), or the app being down. At the default navigationTimeoutMs (30 s) that is
 * about 2.5 minutes without a page.
 */
export const MAX_CONSECUTIVE_PAGE_TIMEOUTS = 5;
/**
 * Triage t-042: a state whose reaching or exploring ended in a page timeout (or, t-056, in the page
 * reloading under the crawler) stays queued (its untried actions pending) and is tried again, up to
 * this many attempts over all sessions (CheckpointV2.timeoutAttempts). Then it is given up:
 * stats.givenUpStates, counted unreachable. An
 * attempt counts (is confirmed) once a page loaded after its last timeout: the attempts of a run of
 * timeouts that ends the session (MAX_CONSECUTIVE_PAGE_TIMEOUTS and no start page: the app is down) are
 * refunded, and only confirmed attempts are written to the checkpoint.
 */
export const MAX_STATE_TIMEOUT_ATTEMPTS = 3;
/**
 * Triage t-042: a state whose attempt ended in a page timeout is tried again only after this many other
 * states had their turn (when the frontier has them), so a few slow minutes cannot use every attempt
 * back to back. Session-local; a resume tries it again in frontier order.
 */
export const TIMEOUT_RETRY_SPACING = 3;

/**
 * Triage t-042: the state to explore next, given the frontier's order and the states waiting out
 * TIMEOUT_RETRY_SPACING (`retryTurn`: the first turn each may be picked again). The first entry that is
 * not waiting; when every entry waits, the one whose wait ends first (ties: frontier order), so two
 * waiting states take turns instead of the head running back to back. Only the order and the turn
 * numbers decide (R2: no clock). `order` is not empty.
 */
export function pickNextToExplore(order: readonly string[], retryTurn: ReadonlyMap<string, number>): string {
  let pick = order[0];
  let soonest = Infinity;
  for (const id of order) {
    const turn = retryTurn.get(id);
    if (turn === undefined) return id;
    if (turn < soonest) {
      soonest = turn;
      pick = id;
    }
  }
  return pick;
}
/**
 * Review F5: one line on what a long run left behind, for the end of a session (the crawl log's
 * `captures:` line) and of each queue cycle (the job log): states without an image and with only a
 * viewport-height image (screenshotKind, which reads older snapshots too), page timeouts (all
 * sessions), and the paused time (host load waits and the process being paused: this session's
 * `pausedSec`; of it, `hostPausedSec` the process itself, else stats.hostPausedSec over all sessions).
 */
export function captureSummary(g: Pick<Graph, 'states' | 'snapshot'>, o: { screenshots: boolean; pausedSec: number | null; hostPausedSec?: number | null }): string {
  const n = g.states.length;
  const stats = g.snapshot.stats;
  let images = 'screenshots off';
  if (o.screenshots) {
    const none = g.states.filter((st) => !st.screenshot).length;
    const viewport = g.states.filter((st) => screenshotKind(st) === 'viewport').length;
    images = `${none} without an image, ${viewport} with a viewport-height image only`;
  }
  const timeouts = stats.pageTimeouts ?? 0;
  const paused = o.pausedSec === null ? 'paused time unknown' : `paused ${Math.round(o.pausedSec)} s this session`;
  const host = o.hostPausedSec != null
    ? (o.hostPausedSec > 0 ? ` (the process itself ${Math.round(o.hostPausedSec)} s)` : '')
    : (stats.hostPausedSec ? ` (the process itself ${stats.hostPausedSec} s over all sessions)` : '');
  return `${n} state${n === 1 ? '' : 's'}: ${images}; ${timeouts} page timeout${timeouts === 1 ? '' : 's'}; ${paused}${host}`;
}

/** stats.pageTimeoutLog keeps the first this many page timeouts (stats.pageTimeouts counts them all). */
export const PAGE_TIMEOUT_LOG_MAX = 200;
/** How long the page a timeout left behind may take to close before the fresh page is used anyway. */
const PAGE_CLOSE_WAIT_MS = 10_000;
/** How many keys of each closing tally (sent writes, sent reads, refused) the log names (src/crawl/egress-log.ts). */
const EGRESS_LOG_MAX = 30;

/**
 * D16: on a page of role.signIn.noClerkPaths, how long the live guard looks for Clerk (window.Clerk or
 * its script) before it takes the page as one without Clerk. Every other page waits for Clerk up to
 * role.signIn.clerkLoadTimeoutMs.
 */
const NO_CLERK_GRACE_MS = 2_000;
/** t-056: how long a page that reloaded under the crawler may take to answer from its new document before it is closed anyway (reloadCommitted). */
const RELOAD_COMMIT_WAIT_MS = 1000;
/** Review round 2 (N3): the `action` of a page timeout of the viewport-height shot in a fresh page (stats.pageTimeoutLog). */
export const VIEWPORT_SHOT_ACTION = 'viewport-height shot in a fresh page';
/** t-056: a page that did not close is asked again at most this many times, one between two states (closeLeftBehind). */
const MAX_CLOSE_RETRIES = 3;
/**
 * Triage t-044: the start page's app version is read again once this many states were recorded since
 * the last reading that confirmed the build. A page that itself carries the version confirms it, so on
 * an app whose every page does (a Vercel `dpl=`, a Next buildId, a meta tag) this never fires.
 */
export const APP_VERSION_CHECK_EVERY_STATES = 10;
/**
 * At most this many start-page readings per session are caused by pages that carry another version (a
 * second app on the origin); and, counted apart, at most as many by pages that reloaded under the
 * crawler (t-056).
 */
const MAX_VERSION_PROBES_PER_SESSION = 20;
/**
 * Triage t-056: an action whose control lookup found the page reloaded (or navigated) under the crawler
 * is tried again, once the state is reached again in a fresh page, up to this many times. One more
 * reload and the attempt at the state is over: it stays queued like a state lost to a page timeout
 * (MAX_STATE_TIMEOUT_ATTEMPTS, TIMEOUT_RETRY_SPACING). A page that reloads itself on every visit is
 * therefore given up after (1 + this) x MAX_STATE_TIMEOUT_ATTEMPTS reloads, and the crawl moves on.
 */
export const MAX_RELOAD_RETRIES_PER_ACTION = 2;
/** stats.pageReloadLog keeps the first this many reloads under the crawler (stats.pageReloads counts them all). */
export const PAGE_RELOAD_LOG_MAX = 200;
/** stats.failedActionLog and stats.coveredActionLog keep the first this many (the counters count them all). */
export const ACTION_LOG_MAX = 200;

/**
 * Dead-page triage (2026-12-03): a page call that has no timeout of its own (an evaluate, a handle
 * read, a DevTools send) is cut off after PAGE_STEP_TIMEOUT_MS, and so is a fresh page that does not
 * open; a call with its own timeout gets that plus PAGE_STEP_GRACE_MS. The collector on a 3,700-element
 * page answers in well under a second; a renderer that has not answered in a minute is stuck. Both
 * live in src/crawl/browser-process.ts (the queue's version probe uses them too).
 */
export { PAGE_STEP_GRACE_MS, PAGE_STEP_TIMEOUT_MS };

/**
 * Dead-page triage: a page step that ended because the page cannot answer. 'crashed': its renderer is
 * gone (Playwright's 'crash' event: a crash, or the browser killing the renderer); 'closed': the page
 * closed under the crawler (not by it); 'stuck': the step did not settle in its bounded time. The
 * page is replaced like after a page timeout (isPageTimeout counts it), and the step is recorded in
 * stats.pageTimeoutLog with this cause.
 */
export class PageStepError extends Error {
  constructor(readonly why: 'crashed' | 'closed' | 'stuck', readonly step: string, message: string) {
    super(message);
  }
}

/**
 * Triage t-042: an error one page can recover from by loading again in a fresh page: a Playwright
 * timeout (navigation, screenshot, any page call), a navigation that failed at the network level
 * (net::ERR_* other than ERR_BLOCKED_BY_CLIENT, which is our own block), a navigation another one
 * interrupted (Playwright's `Navigation to "<url>" is interrupted by another navigation to "<url>"`: a
 * load the old page still had pending, such as one held behind a timed-out capture) or a crashed page.
 * Each counts toward MAX_CONSECUTIVE_PAGE_TIMEOUTS like a timeout.
 */
export function isPageTimeout(e: unknown): boolean {
  if (e instanceof errors.TimeoutError || e instanceof PageStepError) return true;
  const m = (e as Error)?.message ?? '';
  return /net::ERR_(?!BLOCKED_BY_CLIENT\b)[A-Z_]+/.test(m) || /page crashed|Target crashed/i.test(m)
    || /Navigation to ".*" is interrupted by another navigation to "/s.test(m);
}

/**
 * Triage t-056: an error from a page call whose document was replaced while it ran: the page reloaded
 * or navigated by itself under the crawler (an app whose pages reload onto a new build, a late
 * redirect). The wording is Playwright 1.64.1's: "Execution context was destroyed, most likely because
 * of a navigation" (a frame's context torn down, and its rewrite of a failed evaluate; with or without
 * a full stop), "Frame was detached" (Frame._onDetached), "Unable to retrieve content because the page
 * is navigating and changing the content." (page.content); and Chromium's "Cannot find context with
 * specified id", for a protocol call Playwright does not rewrite. The page is still there: the crawl
 * goes on in a fresh one (pageReloaded). It is not a page timeout and does not count toward
 * MAX_CONSECUTIVE_PAGE_TIMEOUTS. A closed page, context or browser ("Target page, context or browser
 * has been closed") is none of these and stays fatal.
 */
export function isPageReloaded(e: unknown): boolean {
  if (e instanceof errors.TimeoutError) return false;
  const m = (e as Error)?.message ?? '';
  return /Execution context was destroyed, most likely because of a navigation|Cannot find context with specified id|Frame was detached|Unable to retrieve content because the page is navigating and changing the content/.test(m);
}

/**
 * Triage t-056 (review, planner ruling): a control name as two readings of one control are compared
 * (liveRefusal): case-folded, whitespace collapsed, every run of digits one placeholder. "Inbox (3)"
 * and "Inbox (12)" are the same control; "Show details" and "Delete account" are not.
 */
export function nameForMatch(name: string): string {
  return name.toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();
}

/** What findControl found for a recorded control key: the element, its control record as it is now, and how it was matched. */
interface FoundControl {
  el: ElementHandle<Element>;
  raw: RawControl;
  /** 'key': the exact key (role, name and position). The others are fallbacks: same CSS path and role, same role and name, same href. */
  how: 'key' | 'css' | 'base' | 'href';
}

/** A pause was cut short by a stop request, the session limit or the time limit: the action it preceded is not taken. */
class PauseInterrupted extends Error {
  constructor() {
    super('pause interrupted');
  }
}

/**
 * Dead-page triage: the page could not be replaced after a failure (a fresh page did not open, or not
 * in time). The session has been stopped (stopFor, `abandon`) before this is thrown. It unwinds like a
 * cut-short pause, through every handler that lets PauseInterrupted pass: the state being explored
 * stays at the head, and the chunk ends interrupted with the reason and a valid checkpoint.
 */
class RecoveryFailed extends PauseInterrupted {}

/**
 * D16: the page's live Clerk state broke role.orgGuard or the signed-in rule of a role with signIn
 * (`org guard: ...`, `signed out: ...`), or its Clerk key is not the one the dev-browser handshake
 * was allowed for (`blocked: ...`). Thrown from settle(), before anything of the page is recorded;
 * the session stops there, interrupted, with the message as its stopReason. It unwinds like a
 * cut-short pause (as RecoveryFailed does), so no handler the dead-page fix added for page failures
 * can take it for one and go on.
 */
export class AuthGuardError extends PauseInterrupted {
  constructor(reason: string) {
    super();
    this.message = reason;
  }
}

/**
 * Crawl follow-ups (review A-1): a page step failed on its own timer after the process had been paused
 * (frozen, SIGSTOPped) while it ran. That says nothing about the page, so it is never a page timeout:
 * the step is given up like a cut-short one (the state being explored stays at the head, uncharged), and
 * the session goes on in a fresh page (runCrawl). Outside the exploring loop it ends the session,
 * resumably, with its message as the stop reason (`host paused: ...`).
 */
export class HostPauseCut extends PauseInterrupted {
  constructor(step: string, pausedMs: number) {
    super();
    this.message = `host paused: the ${step} ran out of time after the process was paused for ${Math.round(pausedMs / 1000)} s during it (resume to continue)`;
  }
}

/** One robots.json entry: a robots.txt decision and when it was fetched (ms since the epoch). */
type CachedRobots = RobotsPolicy & { fetchedAt?: number };

/** Milliseconds to seconds, kept to the microsecond: one checkpoint write takes well under a millisecond. */
function toSec(ms: number): number {
  return Math.round(ms * 1000) / 1e6;
}

/** goto() refused a URL robots.txt disallows (D11). */
export class RobotsBlockedError extends Error {
  constructor(readonly url: string, readonly reason: string) {
    super(`robots.txt disallows ${url} (${reason})`);
  }
}

/** F11: the note of an edge whose action led to a document that is not HTML: `non-html: <type> <path>`. */
export function nonHtmlNote(url: string, type: string): string {
  let path = url;
  try {
    path = new URL(url).pathname;
  } catch {
    /* reported as is */
  }
  return `non-html: ${type} ${path}`;
}

/** A navigation the crawler itself refused or the interceptor aborted. */
function isBlockedNavigation(e: unknown): boolean {
  return e instanceof RobotsBlockedError || /ERR_BLOCKED_BY_CLIENT/.test((e as Error)?.message ?? '');
}

/** Chromium flags for config.fakeMediaDevices: a fake camera and microphone, granted without a prompt. */
export const FAKE_MEDIA_ARGS: readonly string[] = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'];

/** The fragment of a URL, with its '#' ('' when there is none). */
function hashOf(url: string): string {
  const i = url.indexOf('#');
  return i < 0 ? '' : url.slice(i);
}

/**
 * The URL without a plain anchor (#pricing). A hash route (#/talk) is kept: in a hash-routed app the
 * fragment is the route, and signature.ts counts it too (PANT-4392).
 */
export function stripHash(url: string): string {
  const i = url.indexOf('#');
  if (i < 0) return url;
  return url.startsWith('#/', i) ? url : url.slice(0, i);
}

export function actionLabel(a: ActionRef, c?: Pick<Control, 'role' | 'name'>): string {
  const who = c ? `${c.role} "${c.name || '(unnamed)'}"` : a.controlKey ?? '';
  switch (a.type) {
    case 'click': return `click ${who}`;
    case 'select': return `select "${a.value}" in ${who}`;
    case 'type': return `type "${a.value}" into ${who}`;
    case 'navigate': return `navigate ${a.value}`;
  }
}

export function toControl(raw: RawControl, safety: SafetyRules): Control {
  const risk = safety.classify(raw);
  return {
    key: raw.key,
    role: raw.role,
    name: raw.name,
    tag: raw.tag,
    selector: { role: raw.role, name: raw.name, nth: raw.nth, testId: raw.testId, css: raw.css },
    box: raw.box,
    visibility: raw.visibility,
    disabled: raw.disabled,
    inDialog: raw.inDialog,
    href: raw.href,
    risk: risk?.kind ?? null,
    riskReason: risk?.reason ?? null,
    // Structure facts, as the collector reports them (collector-structure-facts).
    required: raw.required,
    groupId: raw.groupId,
    landmark: raw.landmark,
    navLandmark: raw.navLandmark,
    primary: raw.primary === true,
  };
}

/** The class a viewport name stands for (src/config.ts; resolveViewport applies the same rule). */
export { viewportClassFor } from './config.ts';

const CLICKABLE_ROLES = new Set([
  'link', 'button', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'checkbox', 'radio', 'switch',
  'option', 'treeitem', 'combobox',
]);

/**
 * Candidate actions for a state, in a stable order (page order). Risky controls are never
 * candidates, nor are links to excluded routes or, given `isDisallowed`, links robots.txt disallows.
 * explore() records all three as blocked edges instead (D11).
 */
export function candidateActions(
  raws: RawControl[],
  controls: Control[],
  pageUrl: string,
  cfg: CrawlConfig,
  isDisallowed?: (url: string) => boolean,
): { action: ActionRef; control: Control; raw: RawControl }[] {
  const out: { action: ActionRef; control: Control; raw: RawControl }[] = [];
  const typing = cfg.typing.map((t) => ({ re: new RegExp(t.match, 'i'), value: t.value }));
  const exclude = cfg.excludeRoutes.map((p) => new RegExp(p, 'i'));
  const here = stripHash(pageUrl);
  raws.forEach((raw, i) => {
    const control = controls[i];
    if (control.risk || raw.disabled || raw.visibility === 'hidden') return;
    if (raw.href) {
      if (raw.href.startsWith('javascript:')) {
        out.push({ action: { type: 'click', controlKey: raw.key, value: null }, control, raw });
        return;
      }
      // In-page anchors only scroll.
      if (stripHash(raw.href) === here) return;
      const path = new URL(raw.href).pathname;
      if (exclude.some((r) => r.test(path))) return;
      if (isDisallowed?.(raw.href)) return;
      out.push({ action: { type: 'click', controlKey: raw.key, value: raw.href }, control, raw });
      return;
    }
    if (raw.tag === 'select' && raw.options) {
      raw.options
        .filter((o) => o.value !== '')
        .slice(0, cfg.budget.maxSelectOptions)
        .forEach((o) => out.push({ action: { type: 'select', controlKey: raw.key, value: o.value }, control, raw }));
      return;
    }
    if (raw.role === 'textbox' || raw.role === 'searchbox') {
      const rule = typing.find((t) => t.re.test(raw.name) || t.re.test(raw.type ?? ''));
      if (rule) out.push({ action: { type: 'type', controlKey: raw.key, value: rule.value }, control, raw });
      return;
    }
    if (CLICKABLE_ROLES.has(raw.role) || raw.tag === 'summary' || raw.tag === 'button') {
      out.push({ action: { type: 'click', controlKey: raw.key, value: null }, control, raw });
    }
  });
  return out;
}

/**
 * A `--resume` directory must be a run directory inside the runs root (ARIADNE_RUNS, else the
 * config's outDir). Returns its absolute path, or throws PathEscapeError.
 */
export function resumeDirFor(cfg: Pick<CrawlConfig, 'outDir'>, dir: string): string {
  return confine(runsRoot(cfg.outDir), resolve(dir));
}

export class Crawler {
  private cfg: CrawlConfig;
  private vp: ResolvedViewport;
  private safety: SafetyRules;
  private log: (m: string) => void;
  private now: () => number;
  private browser!: Browser;
  private context!: BrowserContext;
  private page!: Page;
  private graph!: Graph;
  private states = new Map<string, State>();
  private sigParts: Record<string, SignatureParts> = {};
  /** States still to explore, in (priority desc, seq asc) order (D10). Restored from the checkpoint on --resume. */
  private frontier: Frontier;
  /** This invocation's start (ISO) and the state count it started with: CheckpointV2.chunk. */
  private sessionStartedAt = new Date().toISOString();
  private statesAtSessionStart = 0;
  /** D10 mode of this crawl. */
  private readonly mode: CrawlMode;
  /** The per-member state ceiling (budget.hardMaxStates, default 5000) in full and flows mode; Infinity in bounded (capped by maxStates). */
  private readonly hardMax: number;
  /** --flows-first (full mode): a flows phase, then full. */
  private readonly flowsFirst: boolean;
  /** CheckpointV2.phase: 'flows' then 'full' with --flows-first, null otherwise. */
  private phase: 'flows' | 'full' | null = null;
  /** Walkthroughs towards the declared flows (flows mode and --flows-first), else null. */
  private walk: WalkthroughTracker | null = null;
  /** Joined flows in the measure config: never walked (logged once per session). */
  private joinedSkipped: string[] = [];
  /** Flows mode: every declared flow was reached, so the crawl ends complete. */
  private flowsDone = false;
  /** routePrefix -> navLabel from depth <= 1 states: live feature ids for {feature} rules and walkthroughs. */
  private live: LiveFeatureMap;
  /** True when a priority rule matches a feature: entries are re-scored when the live feature map grows. */
  private featureRules: boolean;
  /**
   * The frontier's user rules: cfg.priorityRules (file, then --priority) followed by the overlay's
   * priorities (target-overlay-cli). Replaced when the overlay changes at a checkpoint.
   */
  private rules: PriorityRule[];
  /** overlayHash of the overlay in force (null: none): CheckpointV2.overlayHash. */
  private ovHash: string | null = null;
  /** An invalid overlay was logged ('overlay invalid: ignored'); logged again only after a valid read. */
  private ovInvalidLogged = false;
  /**
   * A state whose exploration was cut short and that has not been popped again: an overlay re-score
   * keeps it at the head (keepAtHead), so it stays ahead of what it queued, as on a plain resume.
   */
  private cutShortHead: string | null = null;
  /** States whose exploration finished, over every session (State.explored true). */
  private exploredTotal = 0;
  /** States whose exploration finished in this session: a session that explored and found nothing is no chunk. */
  private exploredThisSession = 0;
  /** CheckpointV2.chunk.index (this session's number, from 1) and chunk.completed: the ONE chunk counter. Written in full mode only (bounded: 0). */
  private chunkIndex = 1;
  private chunksCompleted = 0;
  /** Set when this session ended by the session limit or the chunk state cap: a finished session. */
  private sessionEnded = false;
  /** Set by a stop request (SIGINT/SIGTERM, requestStop) or stopFor: the session did not finish. */
  private stoppedEarly = false;
  /** chunk.completed is counted once per session, in finish() (R: no double count). */
  private chunkCounted = false;
  /** The state being explored (between its explore log line and its removal from the frontier). */
  private exploring: string | null = null;
  private runDir = '';
  private startMs = 0;
  private elapsedBefore = 0;
  /** Time spent waiting for the host load to drop, or with the process paused (A-1): excluded from the crawl's time budget. */
  private pausedMs = 0;
  /** Crawl follow-ups (review A-1): of pausedMs, the time the process itself did not run (hostPause), this session. */
  private hostPausedMs = 0;
  /** stats.hostPausedSec of the sessions before this one (a resume). */
  private hostPausedBefore = 0;
  /** Sees the process being paused (src/crawl/host-pause.ts): checked wherever the crawler reads its clocks. */
  private hostPause: HostPauseClock;
  private edgeKeys = new Set<string>();
  /** Traversable successors (isTraversable) per state, in first-recorded order: the graph depth relaxation walks (D10). Rebuilt from the edges on --resume. */
  private adj = new Map<string, string[]>();
  private routeCounts = new Map<string, number>();
  /** stats.screenshotSec and stats.checkpointSec in ms. Crawl time, never a pause: both count against the budget. */
  private screenshotMs = 0;
  private checkpointMs = 0;
  private styleMs = 0;
  private auditMs = 0;
  /**
   * Size-ceiling guard (performance audit, Epic 1): the size of the last checkpoint.json written, as
   * max(characters, UTF-8 bytes) (its byte size when read on resume), and whether a write would have
   * passed the limit.
   */
  private lastCheckpointSize = 0;
  private sizeCapped = false;
  /** Fields filled through a typing rule in the current document: masked in every shot of it (SEC MOD-6). */
  private typed: TypedField[] = [];
  /** robots.txt policy per allowed origin (D11). Empty while safety.respectRobots is false. */
  private robots = new Map<string, RobotsPolicy>();
  /** The pause before each action and navigation: actionDelayMs, raised (never lowered) by Crawl-delay. */
  private delayMs: number;
  /** URLs the interceptor aborted for robots.txt during the current action. */
  private robotsAborted = new Set<string>();
  /** Main-frame navigations of the current action that failed with ERR_BLOCKED_BY_CLIENT after a robots abort. */
  private abortedNavs: string[] = [];
  /** Navigations aborted because their redirect chain leads to a URL robots.txt disallows: first-hop URL -> that URL and why. */
  private redirectBlocked = new Map<string, { location: string; reason: string }>();
  /** Navigations aborted because a redirect hop is blocked by safety (blockRequestPatterns, egress, a re-sent non-GET): first-hop URL -> hop and why. */
  private navBlocked = new Map<string, { location: string; reason: string }>();
  /** D16: the Clerk development instance whose dev-browser handshake is allowed (safety.clerkDevHandshake), once read. */
  private clerk: ClerkDevInstance | null = null;
  /** D16, role.signIn.mode "ticket": the one production user, organization and origin; null in every other crawl. */
  private readonly production: ProductionSignIn | null;
  /** Mode "ticket": the production Clerk instance, once its key was read from the app (loadClerk). */
  private prodClerk: ClerkDevInstance | null = null;
  /** Mode "ticket": a request named another organization (`org guard: ...`): the session stops, nothing more is recorded. */
  private orgBreach: string | null = null;
  /** D16: the session stopped on the live Clerk state (AuthGuardError): nothing more is loaded, the session-end check included. */
  private authStopped = false;
  /** D16 (review finding 1): what the live guard saw on each settled page, until the page is recorded (addState). */
  private authChecks = new WeakMap<RawPage, NonNullable<State['authCheck']>>();
  /**
   * Round-2 review N5: what left the browser this session (the browser-wide Fetch session's let-go
   * requests and the writes sent from Node for the page), by `METHOD host/path pattern`, writes and
   * reads apart; what was refused (every stats.blockedRequests of the session), by why and the same
   * key; and the actions safety.webSocketAllowActions let through, by name. Log-only (egressSummary).
   */
  private egressWrites = new Tally();
  private egressReads = new Tally();
  private refused = new Tally();
  private allowedActions = new Tally();
  /** D16 (review finding 3): the WebSocket relays this session opened (closed on navigation, page or context close, and at the end). */
  private relays = new RelayRegistry();
  private wsRules: ReturnType<typeof wsGuard> | null = null;
  /** Compiled safety.blockRequestPatterns and mutatingAllowPatterns. */
  private blockRes: RegExp[] = [];
  private mutAllow: RegExp[] = [];
  /** The browser's user agent; the redirect walker of non-GET fetch/XHR requests sends it too. */
  private userAgent = '';
  private loadedStorage = false;
  /** The CDP session that checks this page's document redirect hops (onPausedResponse). */
  private cdp!: CDPSession;
  /** The browser-wide CDP session that judges every request of every target (onPausedRequest, D3). */
  private browserCdp!: CDPSession;
  /** The listener every ws:// and wss:// connection is sent to and dropped at (D3). */
  private blackhole: LocalProxy | null = null;
  /** The CONNECT tunnel every https connection goes through, so WebTransport cannot connect (D3). */
  private tunnel: LocalProxy | null = null;
  /** URLs of popup navigations the current action started (never loaded): the new-tab edge targets. */
  private popupNavs: string[] = [];
  /**
   * F11: main-frame documents of the current action (or navigation) whose response is not HTML (its
   * Content-Type is set and is neither text/html nor application/xhtml+xml): refused at the response
   * stage (onPausedResponse), never loaded. Not a page of the app: no state, no auth-guard verdict, the
   * session goes on; the action's edge says where it went (note `non-html: <type> <path>`).
   */
  private nonHtmlNavs: { url: string; type: string }[] = [];
  /** robots.txt verdicts per URL (without hash) for this snapshot: null allowed, else why not. */
  private robotsVerdicts = new Map<string, string | null>();
  /** The measure config's FlowDecls (joined flows are never crawled): each new state is checked against their `to` (C4). */
  private goalFlows: FlowDecl[];
  /** Flow id -> the first state, in discovery order, that satisfies its `to`. In memory only; read-only outside addState. */
  private goalHitMap = new Map<FlowId, string>();
  /** suggest.enabled and suggest.betweennessEvery in force (the defaults for a config that skipped validate()). */
  private readonly suggestCfg: SuggestConfig;
  /** quality.facts and quality.axe in force (the defaults for a config that skipped validate()). */
  private readonly qualityCfg: QualityConfig;
  /** Contract Q2 per-state quality facts (single writer); null when quality.facts is off or unreadable on --resume. */
  private qualityFacts: QualityFactsStore | null = null;
  /**
   * The quality pass of the collect that returned a RawPage (review m6: one collect.js pass gives the
   * page, its styles and its facts, so the facts' control keys are the state's). Keyed by the RawPage
   * object, like authChecks; a RawPage from a collect without the pass has no entry.
   */
  private readonly qualityByRaw = new WeakMap<RawPage, { facts: StateQualityFacts | null; ms: number; error: boolean }>();
  /**
   * What this crawl has suggested (C6), in first-seen order; null while the suggester is off:
   * suggest.enabled false, or a suggestions.json that could not be read on --resume (kept as it is).
   */
  private suggestions: SuggestionSet | null = null;
  /** The start state's route: every suggestion's `from`. Set by the first state the suggester sees. */
  private suggestStartRoute: string | null = null;
  /** States recorded since the last betweenness pass (this session). */
  private suggestSincePass = 0;
  /** This session's suggester time in ms (per-state rules; betweenness passes), passes and new ids: logged at finish. */
  private suggestRuleMs = 0;
  private suggestPassMs = 0;
  private suggestPasses = 0;
  private suggestNew = 0;
  /** A suggester error is logged once; it never stops the crawl. */
  private suggestErrorLogged = false;

  /** t-042: page timeouts since the last page load that succeeded (at MAX_CONSECUTIVE_PAGE_TIMEOUTS the start page decides: startPageLoads). */
  private consecutiveTimeouts = 0;
  /**
   * t-042: set by every recorded page timeout, and (t-056) by every reload under the crawler that cost
   * the page (pageReloaded); explore() clears it before reaching a state, to tell a state lost to one
   * of those from an unreachable state.
   */
  private timedOut = false;
  /**
   * t-056: the URL of a page that reloaded under the crawler since the start page's version was last
   * read for that reason (null: none). Set by every recorded reload; the version is read at the next
   * point where leaving the page loses nothing (reloadVersionRead): before the next action, or the
   * next state.
   */
  private reloadSeen: string | null = null;
  /** t-056: start-page readings caused by reloads under the crawler this session (MAX_VERSION_PROBES_PER_SESSION). */
  private reloadVersionReads = 0;
  /**
   * t-056: reloads under the crawler and 'moved' version gates this session. explore() notes the
   * count when it collects a state's candidates: an action performed after a later one may meet
   * another build's page, and is judged as stale (perform, liveRefusal).
   */
  private pageMoves = 0;
  /** t-056: what `timedOut` was last set by: a reload under the crawler (true) or a page timeout (the log says which). */
  private lostToReload = false;
  /** t-042: attempts per state that ended in a page timeout, unconfirmed ones included (CheckpointV2.timeoutAttempts holds the confirmed ones); cleared when the state is explored. */
  private timeoutAttempts = new Map<string, number>();
  /**
   * t-042: of timeoutAttempts, those charged while no page has loaded since their last timeout (part of
   * the current run of timeouts). The next page load confirms them (the map empties); a run that ends
   * the session (MAX_CONSECUTIVE_PAGE_TIMEOUTS, the start page not loading either) refunds them, and
   * they are never written to the checkpoint, so an outage never uses up a state.
   */
  private unconfirmedAttempts = new Map<string, number>();
  /** t-042: loop turns this session (one per state picked to explore). */
  private turns = 0;
  /** t-042: per state whose attempt ended in a page timeout, the first turn it may be picked again (TIMEOUT_RETRY_SPACING). */
  private retryTurn = new Map<string, number>();
  /**
   * t-042: pages being closed after a timeout (freshPage) that have not closed yet. They are not the
   * crawler's page and not popups: left out of the popup and new-tab accounting, their events ignored.
   */
  private closing = new Set<Page>();
  /** t-056: of `closing`, the pages still open after freshPage's wait, with their CDP session and the close attempts made since (closeLeftBehind). */
  private leftBehind = new Map<Page, { cdp: CDPSession; tries: number }>();
  /** t-044: a manual resume's reference version came from the checkpoint: the start page is checked once, first. */
  private versionCheckAtStart = false;
  /**
   * Set when the session must end without recording anything more: too many page timeouts in a row
   * with the start page not loading either (t-042), or an app version change under
   * queue.appVersionChange 'refuse' (t-044). A state cut short by it stays queued (at the head), never
   * counted unreachable.
   */
  private abandon = false;
  /** t-044: the app version this session records on (null: not known yet). */
  private versionBaseline: string | null;
  /** t-044: the state count at the last reading that confirmed versionBaseline; states from here on are unconfirmed. */
  private versionConfirmedStates = 0;
  /** t-044: the state count at the last start-page reading, whatever it found (the periodic check's clock). */
  private versionCheckedStates = 0;
  /** t-044: versions pages carried that the start page did not confirm (another app on the origin): never checked again. */
  private foreignVersions = new Set<string>();
  /** t-044: start-page readings caused by a page's version this session (MAX_VERSION_PROBES_PER_SESSION). */
  private versionProbes = 0;
  /**
   * Dead-page triage: per page the crawler opened, a promise that settles when the page dies under it:
   * its renderer is gone ('crashed') or it closed by itself ('closed'). Every page step races it.
   */
  private gone = new WeakMap<Page, Promise<'crashed' | 'closed'>>();
  /** Dead-page triage: pages whose renderer is gone (Playwright's 'crash' event). */
  private crashed = new WeakSet<Page>();
  /** Dead-page triage: the crawler's context closed. Its pages close with it, and that stays an error (t-056), never a dead page. */
  private contextClosed = false;
  /**
   * Dead-page triage: what cuts the page step under way (bounded()) and ends the session. 'all' (all of
   * a session but its launch and its end): a stop request, the session limit or the time limit.
   * 'request' (the session-end version check, after the session limit passed): a stop request only
   * (stoppedEarly: a cancel, a signal).
   * 'none' (the browser launch: it must not be cut short): nothing; every step is still bounded.
   */
  private stopCuts: 'all' | 'request' | 'none' = 'all';
  /** The pid of the browser's main process (browserPid, at launch), killed when the browser does not close in time; null: unknown. */
  private browserPid: number | null = null;
  /** Dead-page triage: a stop cut a page step short, so the page may be dead or wedged: nothing more is asked of it this session. */
  private cutMidStep = false;

  private readonly startOrigin: string;

  constructor(private opts: CrawlOptions) {
    this.cfg = opts.config;
    this.startOrigin = new URL(this.cfg.startUrl).origin;
    // Mode "ticket" is checked again here, for a config that skipped validate(): never a production crawl without its guards.
    this.production = isTicketMode(this.cfg) ? ticketProduction(this.cfg) : null;
    this.vp = opts.resolvedViewport ?? resolveViewport(opts.viewport, this.cfg);
    this.safety = makeSafety(this.cfg.safety, this.cfg.startUrl);
    const out = opts.log ?? ((m: string) => console.log(m));
    // D16, review finding 7: no Clerk session value, secret key or token in the crawl log (redirect
    // URLs carry the handshake's payload and the dev-browser token). Cheap, so every line.
    this.log = (m) => out(redactSecrets(m));
    this.now = opts.now ?? Date.now;
    this.hostPause = new HostPauseClock({
      ...opts.hostPause,
      onPause: (ms, from, to) => {
        this.pausedMs += ms;
        this.hostPausedMs += ms;
        this.log(`  ~ the process was paused for ${Math.round(ms / 1000)} s (no timer ran from ${new Date(from).toISOString()} to ${new Date(to).toISOString()}): counted as paused time, not crawl time`);
      },
    });
    this.delayMs = this.cfg.politeness.actionDelayMs;
    this.goalFlows = (this.cfg.measureConfig?.flows ?? []).filter((f): f is FlowDecl => !isJoinedFlow(f));
    this.mode = opts.mode ?? 'bounded';
    checkModeOptions(this.mode, opts);
    this.flowsFirst = opts.flowsFirst === true;
    // SEC MOD-7: full and flows mode always have a ceiling, even for a caller whose config skipped
    // validate() (missing: the default; invalid: ConfigError). Flows mode stops new states at
    // min(maxStates, hardMaxStates); bounded mode is capped by maxStates alone, as before.
    this.hardMax = this.mode === 'bounded' ? Infinity : hardStateCeiling(this.cfg.budget);
    stringLimitOf(opts.stringLimitChars); // refused here, not at the first checkpoint
    this.live = new LiveFeatureMap(this.cfg.startUrl);
    // The overlay as it is now (target-overlay-cli): its priorities join the user rules and its
    // accepted flows the walked flows from the start, so two crawls with the same config and overlay
    // explore in the same order (R2). An invalid overlay is ignored (logged).
    const ov = this.readOverlayFile();
    this.ovHash = ov?.hash ?? null;
    this.rules = [...this.cfg.priorityRules, ...overlayRules(ov?.overlay ?? null)];
    this.featureRules = this.rules.some((r) => 'feature' in r.match);
    if (this.mode === 'flows' || this.flowsFirst) {
      const fileFlows = this.cfg.measureConfig?.flows ?? [];
      const ids = new Set(fileFlows.map((f) => f.id));
      // File flows first, then the overlay's accepted flows (deduped by id; the file wins).
      const { walk, joined } = walkableFlows([...fileFlows, ...overlayFlows(ov?.overlay ?? null).filter((f) => !ids.has(f.id))]);
      this.joinedSkipped = joined;
      this.walk = new WalkthroughTracker(walk, { states: this.states, live: this.live, plateau: this.cfg.frontier.plateau ?? DEFAULT_PLATEAU, log: (m) => this.log(m) });
      this.phase = this.flowsFirst ? 'flows' : null;
    }
    this.frontier = new Frontier(this.frontierOptions());
    this.suggestCfg = { ...DEFAULTS.suggest, ...(this.cfg.suggest ?? {}) };
    if (this.suggestCfg.enabled) this.suggestions = new SuggestionSet();
    this.qualityCfg = { ...DEFAULTS.quality, ...(this.cfg.quality ?? {}) };
    if (this.qualityCfg.facts) this.qualityFacts = new QualityFactsStore();
    this.cfgHash = configHash(this.cfg);
    this.mcHash = this.cfg.measureConfig ? hashMeasureConfig(this.cfg.measureConfig) : null;
    this.versionBaseline = opts.expectedAppVersion ?? null;
  }

  /** configHash(cfg) of this session: CheckpointV2.configHash. The snapshot keeps its first-run value. */
  private readonly cfgHash: string;
  /** hashMeasureConfig of this session's measure config (or null): CheckpointV2.measureConfigHash. */
  private readonly mcHash: string | null;

  /** The frontier's weights (effectiveWeights of this mode: full uses them as configured), rules, goal scorer and live features. */
  private frontierOptions(): ConstructorParameters<typeof Frontier>[0] {
    return {
      weights: effectiveWeights(this.mode, this.cfg.frontier), rules: this.rules, goal: (ctx) => this.goalOf(ctx),
      featureOf: this.featureRules ? (ctx) => this.live.featureOf(ctx.route) : undefined,
    };
  }

  /** The goal score of a state (before weights.goal): the test override, else the walkthroughs' while walking (0 in the full phase). */
  private goalOf(ctx: GoalContext): number {
    if (this.opts.goalScorer) return this.opts.goalScorer(ctx);
    return this.walk !== null && this.phase !== 'full' ? this.walk.score(ctx.stateId) : 0;
  }

  /**
   * Re-scores every queued entry's user and goal parts (seq, depth, novelty and depthPenalty stay):
   * after a walkthrough event (a flow reached or falling back, the phase turning 'full') or a new
   * live feature under {feature} rules. A pure function of each state and the walkthrough status (R2).
   */
  private rescore(why: string): void {
    this.rescoreQuiet();
    this.log(`  rescored ${this.frontier.size} queued (${why})`);
  }

  /**
   * The overlay of this target and its hash, or null when it cannot be used now: invalid or unreadable
   * (logged once: 'overlay invalid: ignored') or a write kept landing during the read ('overlay busy:
   * kept previous rules'). Either way the crawl keeps the rules it has.
   */
  private readOverlayFile(): { overlay: Overlay | null; hash: string | null } | null {
    try {
      const overlay = readOverlay(this.cfg.target);
      this.ovInvalidLogged = false;
      return { overlay, hash: overlayHash(overlay) };
    } catch (e) {
      // A writer's rename that kept landing during the read: transient, not an invalid file.
      if (e instanceof OverlayBusyError) {
        this.log('overlay busy: kept previous rules');
        return null;
      }
      if (!this.ovInvalidLogged) this.log(`overlay invalid: ignored (${(e as Error).message.split('\n')[0]})`);
      this.ovInvalidLogged = true;
      return null;
    }
  }

  /**
   * Re-reads the overlay (D10 part 5, target-overlay-cli). When its hash differs from the one in
   * force, the user rules become cfg.priorityRules + the overlay's priorities, its new accepted flows
   * join the walked flows, the whole frontier is re-scored (user and goal parts; seq never changes)
   * and the new hash is recorded. An invalid overlay changes nothing: the crawl keeps its rules.
   * Returns true when it re-scored.
   */
  private refreshOverlay(): boolean {
    const ov = this.readOverlayFile();
    if (ov === null || ov.hash === this.ovHash) return false;
    const before = this.ovHash;
    this.ovHash = ov.hash;
    this.rules = [...this.cfg.priorityRules, ...overlayRules(ov.overlay)];
    this.featureRules = this.rules.some((r) => 'feature' in r.match);
    // Pushes from here on score with the new rules; queued entries are re-scored below.
    this.frontier = Frontier.fromJSON(this.frontier.toJSON(), this.frontierOptions());
    if (this.walk !== null) {
      const added = this.walk.addFlows(overlayFlows(ov.overlay), this.graph.states, this.exploredTotal);
      if (added.length > 0) this.log(`  walkthroughs: accepted flow${added.length > 1 ? 's' : ''} ${added.join(', ')} joined from the overlay`);
    }
    const short = (h: string | null): string => (h === null ? 'none' : h.slice(0, 12));
    this.rescoreOverlay();
    this.log(`overlay changed: rescored ${this.frontier.size} entries (overlayHash ${short(before)} -> ${short(ov.hash)})`);
    return true;
  }

  /** rescoreQuiet() for an overlay change, then a cut-short head is put back at the head (keepAtHead). */
  private rescoreOverlay(): void {
    this.rescoreQuiet();
    if (this.cutShortHead !== null) this.frontier.keepAtHead(this.cutShortHead);
  }

  /** rescore() without its log line. */
  private rescoreQuiet(): void {
    const w = effectiveWeights(this.mode, this.cfg.frontier);
    this.frontier.rescore((e) => {
      const st = this.states.get(e.stateId)!;
      const ctx = { stateId: st.id, route: st.route, depth: e.depth };
      return { ...e.parts, user: userPart(this.rules, st.route, this.featureRules ? this.live.featureOf(st.route) : null), goal: w.goal * this.goalOf(ctx) };
    });
  }

  /** True when a queued state lies in the route prefix `prefix` (a fallback feature has work left). */
  private queuedIn(prefix: string): boolean {
    return this.frontier.list().some((e) => this.live.prefixOf(this.states.get(e.stateId)!.route) === prefix);
  }

  /**
   * At an explore boundary: flows mode ends once every declared flow is reached; --flows-first turns
   * to its full phase once every flow is reached or every unreached flow's fallback is exhausted.
   */
  private walkCheckpoint(): void {
    if (this.walk === null) return;
    if (this.mode === 'flows') {
      if (this.walk.allReached) this.flowsDone = true;
      return;
    }
    if (this.phase === 'flows' && (this.walk.allReached || this.walk.fallbacksExhausted((p) => this.queuedIn(p)))) {
      this.phase = 'full';
      this.log(`  phase flows -> full (${this.walk.allReached ? 'every flow reached' : 'every unreached flow\'s fallback exhausted'})`);
      this.rescore('phase full: goal parts 0');
    }
  }

  get stats(): CrawlStats {
    return this.graph.snapshot.stats;
  }

  /**
   * Flow id -> the first state, in discovery order, that satisfied the flow's `to` (a copy). Empty
   * without a measure config. The live hook only records: it never changes what is crawled or in
   * which order (the goal heuristic belongs to flows mode).
   */
  get goalHits(): ReadonlyMap<FlowId, string> {
    return new Map(this.goalHitMap);
  }

  /** Records `stateId` as the goal hit of every flow whose `to` it satisfies and that has none yet. Reads only. */
  private recordGoals(stateId: string, page: MatchablePage): void {
    for (const f of this.goalFlows) {
      if (this.goalHitMap.has(f.id) || !matches(f.to, page)) continue;
      this.goalHitMap.set(f.id, stateId);
      this.log(`  = goal ${f.id} reached at ${stateId}`);
    }
  }

  /** Waits while the host is overloaded. Returns false if the session ended during the wait. */
  private async politeLoadWait(): Promise<boolean> {
    const t0 = this.now();
    const host0 = this.hostPausedMs;
    const ok = await waitForLoad(this.cfg.politeness, this.log, undefined, () => this.sessionOver() || this.stopRequested);
    this.hostPause.check();
    // A host pause during the wait is in pausedMs already (hostPause's onPause).
    this.pausedMs += Math.max(0, this.now() - t0 - (this.hostPausedMs - host0));
    return ok;
  }

  /** Bounded and flows modes have bounded's overall caps (maxStates, timeLimitSec); full has its own. */
  private get boundedCaps(): boolean {
    return this.mode !== 'full';
  }

  private sessionOver(): boolean {
    return !!this.opts.sessionLimitSec && (this.now() - this.startMs) / 1000 >= this.opts.sessionLimitSec;
  }

  private elapsedSec(): number {
    // A-1: a pause of the process that has just ended is seen before the time is judged.
    this.hostPause.check();
    return this.elapsedBefore + (this.now() - this.startMs - this.pausedMs) / 1000;
  }

  /**
   * Ends the session (resumably) when the session limit is reached. Returns true when the crawl's own
   * time budget is spent: budget.timeLimitSec in bounded mode, totals.timeSec in full mode.
   */
  private timeUp(): boolean {
    if (this.sessionOver()) this.endSession(`session limit ${this.opts.sessionLimitSec}s (resume to continue)`);
    return this.timeBudgetSpent();
  }

  private timeBudgetSpent(): boolean {
    if (this.boundedCaps) return this.elapsedSec() >= this.cfg.budget.timeLimitSec;
    const t = this.opts.totals?.timeSec;
    return t != null && this.elapsedSec() >= t;
  }

  /** A finished session's end: the session limit or the chunk state cap. Resumable (interrupted). */
  private endSession(note: string): void {
    this.stopRequested = true;
    this.stopNote = note;
    this.sessionEnded = true;
  }

  /**
   * Full mode's overall caps, or null: --total-states, then budget.hardMaxStates (SEC MOD-7: a total
   * above the ceiling is held to it), then --total-time. Counted across sessions.
   */
  private overallCap(): string | null {
    if (this.boundedCaps) return null;
    const n = this.graph.states.length;
    const hard = this.hardMax;
    const total = this.opts.totals?.states ?? null;
    if (total !== null && total <= hard && n >= total) return `total states ${total}`;
    if (n >= hard) return 'hard state ceiling';
    const t = this.opts.totals?.timeSec ?? null;
    if (t !== null && this.elapsedSec() >= t) return `total time ${t}s`;
    return null;
  }

  /** The size-ceiling limit: CrawlOptions.stringLimitChars (validated) or MAX_JSON_CHARS. */
  private get stringLimit(): number {
    return stringLimitOf(this.opts.stringLimitChars);
  }

  /**
   * Every mode's size ceiling, or null: the last checkpoint.json reached SIZE_CEILING_FRACTION of the
   * limit in characters or UTF-8 bytes, or a write would have passed it. Stopping there keeps the final checkpoint
   * and graph.json writable (docs/graph-schema.md, "Size limit"); budget-exhausted, never retried.
   */
  private sizeCeiling(): string | null {
    const limit = this.stringLimit;
    if (!this.sizeCapped && this.lastCheckpointSize < SIZE_CEILING_FRACTION * limit) return null;
    const pct = Math.round((100 * this.lastCheckpointSize) / limit);
    return `size-ceiling: checkpoint.json ${this.sizeCapped ? 'would pass' : `reached ${pct}% of`} the string limit (${limit} characters or UTF-8 bytes) at ${this.graph.states.length} states`;
  }

  /**
   * True when the crawl must stop now: a stop request, the end of the session, or a spent budget.
   * Bounded: the session limit or timeLimitSec. Full: the session limit, an overall cap, or the
   * chunk state cap. A spent budget is recorded as stopReason (finish(): budget-exhausted).
   */
  private mustStop(): boolean {
    const out = this.timeUp();
    if (this.stopRequested) return true;
    const size = this.sizeCeiling();
    if (size !== null) {
      this.graph.snapshot.stopReason = size;
      return true;
    }
    if (this.boundedCaps) {
      if (out) this.graph.snapshot.stopReason = `time limit ${this.cfg.budget.timeLimitSec}s`;
      return out;
    }
    const cap = this.overallCap();
    if (cap !== null) {
      this.graph.snapshot.stopReason = cap;
      return true;
    }
    const chunk = this.opts.chunkMaxNewStates ?? null;
    if (chunk !== null && this.graph.states.length - this.statesAtSessionStart >= chunk) {
      this.endSession(`chunk states ${chunk} (resume to continue)`);
      return true;
    }
    return false;
  }
  private stopNote = 'stop requested';

  // ---------- lifecycle ----------

  async run(): Promise<CrawlResult> {
    // SIGINT/SIGTERM stop the crawl at the next safe point, pauses included, from the very start:
    // the robots.txt fetch and the start page wait for a pause too.
    // SIGHUP too (dead-page triage review): the browser is launched without Playwright's own signal
    // handlers, so the crawler owns shutdown on all three and closes the browser itself (closeBrowser).
    const onSignal = (): void => this.requestStop();
    process.on('SIGINT', onSignal);
    process.on('SIGTERM', onSignal);
    process.on('SIGHUP', onSignal);
    try {
      return await this.runCrawl();
    } finally {
      process.off('SIGINT', onSignal);
      process.off('SIGTERM', onSignal);
      process.off('SIGHUP', onSignal);
    }
  }

  private async runCrawl(): Promise<CrawlResult> {
    this.hostPause.start();
    try {
      return await this.runSession();
    } finally {
      this.hostPause.stop();
    }
  }

  private async runSession(): Promise<CrawlResult> {
    this.startMs = this.now();
    this.sessionStartedAt = new Date().toISOString();
    if (this.opts.resumeDir) this.loadCheckpoint(this.opts.resumeDir);
    if (this.walk !== null) {
      // Joined flows are measured by joining crawl sets (4a): never walked, said once.
      if (this.joinedSkipped.length > 0) this.log(`walkthroughs: joined flow${this.joinedSkipped.length > 1 ? 's' : ''} ${this.joinedSkipped.join(', ')} not walked (joined flows are measured from crawl sets, never crawled)`);
      if (this.walk.size === 0) this.log(`walkthroughs: no declared flows to walk; ${this.mode === 'flows' ? 'flows mode orders like bounded' : 'the flows phase ends at once'}`);
    }
    // Full mode: an overall cap reached in an earlier session stops this one at once, before any
    // browser or request. So does the size ceiling, in every mode (the loaded checkpoint's length).
    const capped = this.opts.resumeDir ? this.sizeCeiling() ?? this.overallCap() : null;
    if (capped !== null) {
      this.graph.snapshot.stopReason = capped;
      this.log(`  ! ${capped}: nothing to do`);
      this.finish();
      return { graph: this.graph, runDir: this.runDir };
    }
    if (!(await this.politeLoadWait()) && !this.stopRequested) {
      // The session limit ran out while the host was overloaded: a finished (if empty) session.
      this.timeUp();
      if (!this.stopRequested) this.stop();
    }
    await this.launch();
    try {
      try {
        if (!this.opts.resumeDir) await this.initRoot();
        else if (this.graph.states.length === 0) await this.root(); // a start URL robots refused before: check again
        else {
          const stop = (await this.loadRobots()) ?? (await this.loadClerk());
          if (stop) this.stopFor(stop);
          // t-044: a manual resume compares the start page with the version the snapshot last recorded on.
          else if (this.versionCheckAtStart) await this.checkStartVersion('session-start');
        }
        await this.loopThroughPauses();
      } catch (err) {
        if (err instanceof HostPauseCut && !this.stopRequested) {
          // A-1, outside the exploring loop (the first page, a resume's checks): resumable, with the reason.
          this.log(`  ! ${err.message}`);
          this.stopFor(err.message);
        }
        if (err instanceof AuthGuardError) {
          // D16: nothing more is loaded or pressed. The state being explored stays at the head for the
          // next session (below); the stop is resumable, never a finished chunk.
          this.authStopped = true;
          this.stopFor(err.message);
        } else if (!(err instanceof PauseInterrupted)) throw err;
        // A pause was cut short: the action after it was never taken. Stop as at the top of the loop:
        // a session limit is a resumable stop (interrupted), the time limit exhausts the budget. A
        // state cut short mid-exploration stays the head, as in loop(), so a resume runs in order.
        if (this.exploring !== null) this.frontier.keepAtHead(this.exploring);
        this.timeUp();
        if (!this.stopRequested) {
          const why = this.boundedCaps ? `time limit ${this.cfg.budget.timeLimitSec}s` : this.overallCap() ?? `total time ${this.opts.totals?.timeSec}s`;
          if (this.graph.states.length === 0) this.stopFor(why);
          else this.graph.snapshot.stopReason = why;
        }
      }
      // t-044: the states recorded since the build was last confirmed are checked once more.
      if (!this.authStopped) await this.sessionEndVersionCheck();
      // flow-result-goal: once the crawl is done, flows with a result goal press their final action.
      if (!this.authStopped) await this.probeResults();
    } catch (err) {
      this.graph.snapshot.status = 'interrupted';
      this.graph.snapshot.stopReason = this.orgBreach ?? `error: ${(err as Error).message}`;
      this.checkpoint();
      throw err;
    } finally {
      await this.closeBrowser();
    }
    this.finish();
    return { graph: this.graph, runDir: this.runDir };
  }

  /** Stop at the next safe point (SIGINT/SIGTERM). The checkpoint stays resumable; the session does not count as a finished chunk. */
  private stopRequested = false;
  requestStop(): void {
    this.stop();
  }

  private stop(): void {
    this.stopRequested = true;
    this.stoppedEarly = true;
  }

  /** Stops the crawl, resumably, with this reason: finish() records status interrupted (not a finished chunk). */
  private stopFor(reason: string): void {
    this.log(`  ! ${reason}`);
    this.stop();
    this.stopNote = reason;
  }

  /** D16 (review finding 3): closes the relays `page` opened (null: every relay of the session), and logs how many were open. */
  private closeRelays(page: Page | null, why: string): void {
    const n = page === null ? this.relays.closeAll(why) : this.relays.closeOwner(page, why);
    if (n > 0) this.log(`  ws: ${n} relayed socket${n === 1 ? '' : 's'} closed (${why})`);
  }

  /** SnapshotMeta.webSockets, created on first use. */
  private wsCounts(): NonNullable<SnapshotMeta['webSockets']> {
    return (this.graph.snapshot.webSockets ??= { closed: 0, relayed: 0, framesSent: 0, framesDropped: 0 });
  }

  /**
   * D16: a WebSocket of the crawler's own page (its page-level route). A socket a safety.webSocketBlock
   * rule names is relayed through Node, owned by `page` (closed with its document); any other is closed.
   * Runs only as the page's routeWebSocket handler; nothing here is awaited by the session.
   */
  private async onPageSocket(page: Page, ws: WebSocketRoute): Promise<void> {
    const wsRules = (this.wsRules ??= wsGuard(this.cfg.safety.webSocketBlock, this.cfg.safety.webSocketAllowActions));
    const rule = wsRules.match(ws.url());
    if (rule === null) {
      this.countRefused(`ws closed (no webSocketBlock rule): ${requestKey('WS', ws.url())}`);
      if (this.graph) this.wsCounts().closed++;
      void ws.close({ code: 1008, reason: 'blocked by the crawler' }).catch(() => {});
      return;
    }
    const loopbackCrawl = ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(this.cfg.startUrl).hostname);
    await relaySocket(ws, {
      rule, guard: wsRules, origin: this.startOrigin, userAgent: this.userAgent, loopbackCrawl, counts: this.wsCounts(),
      registry: this.relays, owner: page, resolve: this.opts.wsResolve,
      onDrop: (why, frame) => {
        const host = new URL(ws.url()).host;
        this.countRefused(`ws frame dropped: ${redactSecrets(frameLabel(frame))} on ${host}`);
        this.log(`  ws: dropped ${frameLabel(frame)} on ${host} (${why})`);
      },
      onAllowedAction: (name) => {
        const host = new URL(ws.url()).host;
        if (this.graph) this.allowedActions.add(`Action ${name} on ${host}`);
        this.log(`  ws: let through Action ${name} on ${host} (safety.webSocketAllowActions)`);
      },
      log: (m) => this.log(m),
    }).catch((e) => {
      this.log(`  ws: relay of ${ws.url()} failed (${(e as Error).message.split('\n')[0]}); closed`);
      void ws.close({ code: 1011, reason: 'relay failed' }).catch(() => {});
    });
  }

  /** D16 (tests): the relays open now. */
  get openRelays(): number {
    return this.relays.openCount;
  }

  private async closeBrowser(): Promise<void> {
    // D16 (review finding 3): no relayed socket outlives the session, whatever happens to the browser.
    this.closeRelays(null, 'the session ended');
    // Bounded (dead-page triage): a browser that does not close in time is logged and its process
    // killed by the pid it reported at launch (a queue worker never exits between cycles, so leaving
    // it to Playwright's exit handler piled them up). Then confirmed gone.
    await closeBrowserBounded(this.browser, this.browserPid, (m) => this.log(m), this.opts.browserCloseWaitMs ?? BROWSER_CLOSE_WAIT_MS);
    await this.blackhole?.close().catch(() => {});
    await this.tunnel?.close().catch(() => {});
    this.blackhole = null;
    this.tunnel = null;
  }

  /**
   * One refused request, socket, frame or header (stats.blockedRequests), attributed for the session's
   * closing log lines (round-2 review N5): `what` is a short why and a key with no query or id
   * (requestKey, pathPattern).
   */
  private countRefused(what: string): void {
    if (!this.graph) return;
    this.stats.blockedRequests++;
    this.refused.add(what);
    this.probeRefusals?.push(what);
  }

  /** What the page guard (src/browser/guard.js) refused in the page, through its binding: (kind, url). Both are the page's: sanitized. */
  private guardRefused = (_source: unknown, kind: unknown, url: unknown): void => {
    const k = typeof kind === 'string' && /^[a-z-]{1,30}$/.test(kind) ? kind : '?';
    const where = typeof url === 'string' && url ? pathPattern(url) : null;
    this.countRefused(`page guard: ${k}${where ? ` ${where}` : ''}`);
  };

  /**
   * Why safety refuses a request at the request stage, or null: egress, blockRequestPatterns, and
   * a non-GET/HEAD/OPTIONS request outside mutatingAllowPatterns. The route layer and the
   * browser-wide Fetch session apply exactly this rule.
   */
  private requestBlock(url: string, method: string, body?: string | null, contentType?: string): string | null {
    if (!egressAllowed(url, this.startOrigin)) return 'egress refused';
    const b = this.blockRes.find((r) => r.test(url));
    if (b) return `matches blockRequestPatterns /${b.source}/`;
    const upper = method.toUpperCase();
    const mutating = !['GET', 'HEAD', 'OPTIONS'].includes(upper);
    let orgTouch = false;
    if (this.production !== null) {
      // Before every allowance: no pattern of the config lets another organization through.
      if (body === undefined) return 'ticket mode: a request whose body cannot be read, so its organization cannot be checked';
      const other = this.otherOrganization(url, method, body);
      if (other !== null) return other;
      if (mutating) {
        if (this.prodClerk === null) return 'ticket mode: a write before the production Clerk instance was read';
        if (isClerkFapiUrl(url, this.prodClerk.host) && (isMultipartBody(body ?? '') || (contentType !== undefined && /^multipart\//i.test(contentType.trim())))) {
          return 'ticket mode: a multipart Clerk Frontend API write is refused';
        }
        // A session touch passes only as the one that names the configured organization, whatever the config allows.
        if (isClerkSessionTouchPath(url)) {
          if (!isClerkOrgTouch(url, method, this.prodClerk.host, body, this.production.orgId)) return 'ticket mode: a session touch that does not set exactly role.signIn.production.orgId';
          orgTouch = true;
        }
      }
    }
    if (this.cfg.safety.blockMutatingRequests && mutating && !orgTouch && !this.mutAllow.some((r) => r.test(url)) && !this.clerkEnvironmentTouch(url, method, body)) return `${upper} outside mutatingAllowPatterns`;
    return null;
  }

  /**
   * Mode "ticket": why a request that names another organization than role.signIn.production.orgId
   * (a session touch, setActive, a token of it) is refused, or null. The first one also stops the crawl,
   * resumably in form but `org guard:`, which the run queue never resumes: nothing more is recorded
   * (assertOrganizationHeld) or loaded.
   */
  private otherOrganization(url: string, method: string, body: string | null | undefined): string | null {
    const p = this.production!;
    const named = foreignOrgInRequest(url, body, this.prodClerk?.host ?? null, p.orgId, this.cfg.role.orgGuard?.forbiddenOrgIds);
    if (named === null) return null;
    const org = /^org_[A-Za-z0-9]+$/.test(named) ? named : 'another organization';
    if (this.orgBreach === null) {
      this.orgBreach = `org guard: a request named ${org}, not role.signIn.production.orgId ${p.orgId} (${requestKey(method.toUpperCase(), url)}); it was blocked`;
      this.authStopped = true;
      this.stopFor(this.orgBreach);
    }
    return `ticket mode: names ${org}`;
  }

  /** Mode "ticket": nothing is judged or recorded once a request named another organization. */
  private assertOrganizationHeld(): void {
    if (this.orgBreach !== null) throw new AuthGuardError(this.orgBreach);
  }

  /** The refusal tally's short why for a requestBlock reason. */
  private static refusalClass(why: string): string {
    if (why === 'egress refused') return 'off the allowed origins';
    if (why.startsWith('matches blockRequestPatterns')) return 'blockRequestPatterns';
    if (why.startsWith('ticket mode: names ')) return 'another organization';
    return 'write';
  }

  /**
   * D16, review finding A: clerk-js's environment touch (isClerkEnvironmentTouch), allowed only when
   * safety.clerkDevHandshake.allowEnvironmentTouch is set and the app's development instance was read
   * (pk_test_), to exactly its Frontend API host. Without it clerk-js falls back to a default
   * environment in which Organizations is off and covers the page with its dev-only prompt.
   */
  private clerkEnvironmentTouch(url: string, method: string, body: string | null | undefined): boolean {
    return this.cfg.safety.clerkDevHandshake?.allowEnvironmentTouch === true && this.clerk !== null
      && this.clerk.publishableKey.startsWith('pk_test_') && isClerkEnvironmentTouch(url, method, this.clerk.host, body);
  }

  /** Launches the browser with every layer of D3 in place; on failure nothing is left running (fail closed). */
  private async launch(): Promise<void> {
    // The browser is launched even for a session that is already over (it then stops at the top of
    // the loop): a stop must not cut its setup short. Every step of it is still bounded.
    this.stopCuts = 'none';
    try {
      await this.launchLayers();
    } catch (e) {
      await this.closeBrowser();
      throw e;
    } finally {
      this.stopCuts = 'all';
    }
  }

  private async launchLayers(): Promise<void> {
    // D16: a role that signs in never crawls signed out for want of a session file.
    const ss = this.cfg.role.storageState;
    if (this.cfg.role.signIn && (!ss || !existsSync(ss))) {
      throw new ConfigError(`role ${this.cfg.role.name} signs in, but its storageState ${ss ?? '(none)'} does not exist: run \`ariadne auth --config <file>\` first (docs/auth.md)`);
    }
    this.blockRes = this.cfg.safety.blockRequestPatterns.map((p) => new RegExp(p, 'i'));
    this.mutAllow = this.cfg.safety.mutatingAllowPatterns.map((p) => new RegExp(p, 'i'));
    // WebSockets from any context (workers too) are sent to a local listener that drops them (not
    // counted: any local process can reach it), and https goes through a local tunnel, which leaves
    // WebTransport (workers too) unable to connect. The tunnel takes only this crawl's secret, which
    // lives in this closure and Chromium's auth cache: never logged, stored or put in the graph.
    const secret = newTunnelSecret();
    this.blackhole = await startBlackhole();
    this.tunnel = await startTunnel({ secret, origins: tunnelOrigins([this.cfg.startUrl, ...this.cfg.safety.allowedOrigins]) });
    const tunnelPort = this.tunnel.port;
    // Playwright's own launch timeout bounds the launch and kills a browser that did not start; the
    // step bound is a backstop. Playwright's SIGINT/SIGTERM/SIGHUP handlers are off: on SIGTERM they
    // closed the browser under the step in flight, and the page's close was then recorded as a page
    // that closed by itself (review, finding 2). The crawler owns shutdown: a signal is a stop request
    // (run()), and closeBrowser closes the browser, or kills its process. A process killed outright
    // takes its browser with it (Chromium exits when its DevTools pipe closes, and Playwright's exit
    // handler kills it on a normal exit): test/crawler-dead-page.test.ts checks every signal.
    // The launch and its setup are bounded by PAGE_STEP_TIMEOUT_MS itself, never a test's short step bound.
    const launchMs = PAGE_STEP_TIMEOUT_MS;
    this.browser = await this.bounded('browser launch', () => launchChromium({
      headless: this.cfg.headless, timeout: launchMs,
      args: [...proxyArgs(this.blackhole!.port, tunnelPort), ...(this.cfg.fakeMediaDevices ? FAKE_MEDIA_ARGS : [])],
    }), launchMs + PAGE_STEP_GRACE_MS, null);
    this.browserPid = await browserPid(this.browser);
    // Every request of every target (SharedWorkers, out-of-process frames, workers, keepalive
    // requests sent while a document unloads) pauses here at the request stage, before Playwright's
    // route layer or after it. Playwright passes on unrouted any request it cannot tie to a frame
    // (one without a networkId, such as an unload beacon), so this session is the one that judges
    // those. It applies the same request-stage rule as the route layer, so a routed request gets
    // the same verdict twice and is counted once, by whichever layer refuses it.
    this.browserCdp = await this.bounded('browser setup', () => this.browser.newBrowserCDPSession(), launchMs, null);
    this.browserCdp.on('Fetch.requestPaused', (e) => void this.onPausedRequest(e));
    // The tunnel's 407 is answered here with the secret, for the tunnel only (a server's own 401 is
    // left to the browser's default); Chromium then sends it on every later CONNECT by itself.
    const answered = new Set<string>();
    const cdp = this.browserCdp;
    cdp.on('Fetch.authRequired', (e) => {
      const ours = e.authChallenge.source === 'Proxy' && /^(https?:\/\/)?127\.0\.0\.1:(\d+)$/.exec(e.authChallenge.origin)?.[2] === String(tunnelPort) && !answered.has(e.requestId);
      if (ours) answered.add(e.requestId);
      const authChallengeResponse = ours ? { response: 'ProvideCredentials' as const, username: TUNNEL_USER, password: secret } : { response: 'Default' as const };
      cdp.send('Fetch.continueWithAuth', { requestId: e.requestId, authChallengeResponse }).catch(() => {});
    });
    await this.bounded('browser setup', () => cdp.send('Fetch.enable', { handleAuthRequests: true, patterns: [{ urlPattern: '*', requestStage: 'Request' }] }), launchMs, null);
    // The user-agent base follows the class (D9): a tablet looks like an iPad, a phone or a touch
    // custom size like an iPhone, anything else like desktop Chrome. Size and touch come from the viewport.
    const base = devices[uaDeviceFor(this.vp)];
    this.context = await this.bounded('browser setup', () => this.browser.newContext({
      viewport: { width: this.vp.width, height: this.vp.height },
      isMobile: this.vp.isMobile ?? false,
      hasTouch: this.vp.hasTouch ?? false,
      deviceScaleFactor: 1,
      userAgent: (this.userAgent = `${base.userAgent} ${this.cfg.userAgentSuffix}`.trim()),
      acceptDownloads: false,
      storageState: this.cfg.role.storageState ?? undefined,
      serviceWorkers: 'block',
    }), launchMs, null);
    this.context.once('close', () => { this.contextClosed = true; });
    // Sticky across resumes. Older snapshots without the field stay unknown until a context does load storage. A fresh
    // crawl has no snapshot yet: newSnapshot() reads the flag.
    if (this.cfg.role.storageState != null) {
      this.loadedStorage = true;
      if (this.graph !== undefined) this.graph.snapshot.usedStorageState = true;
    }
    this.context.setDefaultNavigationTimeout(this.cfg.politeness.navigationTimeoutMs);
    this.context.setDefaultTimeout(this.cfg.politeness.settleTimeoutMs + 2000);
    const startOrigin = this.startOrigin;
    // In every frame, before the page's scripts: SharedWorker stub, sendBeacon filter, speculation
    // rules neutralised, fetchLater / RTCPeerConnection / WebTransport removed (src/browser/guard.js).
    await this.bounded('browser setup', () => this.context.exposeBinding(GUARD_BINDING, this.guardRefused), launchMs, null);
    await this.bounded('browser setup', () => this.context.addInitScript(guardScript({ dropBeacons: this.cfg.safety.blockMutatingRequests, beaconAllow: this.cfg.safety.mutatingAllowPatterns })), launchMs, null);
    // A WebSocket opened in a page frame is closed before it connects: its handshake and frames never
    // leave the browser. The black hole catches the rest. D16: on the crawler's own page, a socket a
    // safety.webSocketBlock rule names is opened by the crawler instead and relayed (openPage, the
    // page-level route, which Playwright asks first); any other page's sockets are closed here.
    const wsRules = wsGuard(this.cfg.safety.webSocketBlock, this.cfg.safety.webSocketAllowActions);
    await this.bounded('browser setup', () => this.context.routeWebSocket(() => true, async (ws) => {
      this.countRefused(`ws closed (not the crawler's page): ${requestKey('WS', ws.url())}`);
      if (wsRules.guards.length > 0 && this.graph) this.wsCounts().closed++;
      await ws.close({ code: 1008, reason: 'blocked by the crawler' }).catch(() => {});
    }), launchMs, null);
    // D16 (review finding 3): relays never outlive their context or browser.
    this.context.once('close', () => this.closeRelays(null, 'the browser context closed'));
    this.browser.once('disconnected', () => this.closeRelays(null, 'the browser went away'));
    await this.bounded('browser setup', () => this.context.route('**/*', async (route) => {
      const req = route.request();
      const url = req.url();
      const method = req.method().toUpperCase();
      const mutating = !['GET', 'HEAD', 'OPTIONS'].includes(method);
      const why = this.requestBlock(url, method, bodyText(req), req.headers()['content-type']);
      if (why !== null) {
        this.countRefused(`${Crawler.refusalClass(why)}: ${requestKey(method, url)}`);
        return route.abort('blockedbyclient');
      }
      // robots.txt (D11): navigation requests only, in any frame, on allowed origins only. A
      // sub-resource (image, style sheet, script, fetch) is never robots-checked.
      if (isNavigation(req) && this.robotsBlock(url) !== null) return this.robotsAbort(route, url);
      const nav = isNavigation(req);
      // A popup (a navigation in any page but the crawler's own) is never loaded: popups are never
      // crawled, and its redirect hops could not be checked (the CDP session covers this page).
      // Its first URL is recorded as the new-tab edge's target.
      if (nav && pageOf(req) !== this.page) {
        // A page being closed after a timeout (freshPage) is no popup: its navigation is aborted, never an edge.
        const from = pageOf(req);
        if (from === null || !this.closing.has(from)) this.popupNavs.push(url);
        return route.abort('blockedbyclient');
      }
      // A navigation streams: the browser reads its body itself. Its redirect hops are checked at
      // the response-headers stage by the CDP session (onPausedResponse, D11), before each next hop
      // is requested.
      if (nav) return route.continue();
      // An allowlisted non-GET request that is not a navigation (fetch, XHR) is sent here and its
      // redirect hops followed here, so the browser never re-sends it unchecked.
      if (mutating && this.cfg.safety.blockMutatingRequests) return this.routeMutating(route, url, startOrigin);
      return route.continue();
    }), launchMs, null);
    await this.openPage();
    // A top-level navigation (this page's, or a popup's) the interceptor aborted for robots.txt or a
    // refused redirect hop: a blocked edge, not a failed action.
    this.context.on('requestfailed', (req) => {
      try {
        const from = pageOf(req);
        if (from !== null && this.closing.has(from)) return;
        if (req.failure()?.errorText === 'net::ERR_BLOCKED_BY_CLIENT' && req.isNavigationRequest()
          && isTopLevel(req) && (this.robotsAborted.has(req.url()) || this.navBlocked.has(req.url()))) this.abortedNavs.push(req.url());
      } catch {
        /* a request without a frame */
      }
    });
    // The collector runs every ignoreSelectors entry on every page. One the browser cannot parse
    // would abort the crawl at its first collect, so it is refused here, before any request.
    const rejected = await this.bounded('selector check', (p) => cssRejectedByBrowser(p, this.cfg.signature.ignoreSelectors));
    if (rejected.length > 0) {
      throw new ConfigError(`Invalid config:\n  - signature.ignoreSelectors: ${JSON.stringify(rejected[0])} is not CSS the browser can parse`);
    }
  }

  /**
   * Opens the crawl's one page with its page-level layers in place before it loads anything: the
   * redirect-hop check of its document requests (CDP, response stage), no prerendering, native dialogs
   * dismissed. The context-level layers (routes, init scripts, the browser-wide Fetch session) already
   * cover every page. Used at launch and by freshPage().
   */
  private async openPage(): Promise<void> {
    // Dead-page triage: every call here is bounded. A page that does not open in time is closed when
    // it does (it never becomes the crawler's page) and the caller's recovery fails (freshPage).
    const hook = this.opts.testHooks?.['page-open'];
    const replaced = this.page as Page | undefined;
    /** Set when the open was given up on: a page that opens after that is closed at once. */
    let late = false;
    const page = await this.bounded('page open', async () => {
      if (hook && replaced) await hook(replaced);
      const p = await this.context.newPage();
      if (late) void p.close().catch(() => {});
      return p;
    }, this.stepMs, null).catch((e: unknown) => {
      late = true;
      throw e;
    });
    this.watchPage(page);
    try {
      // Redirect hops of this page's document requests (main frame and in-process frames) pause here
      // at the response-headers stage: the body is never read, so downloads and streamed pages pass
      // through as they arrive. Playwright's route layer only ever sees a chain's first request.
      const cdp = await this.bounded('page open', () => this.context.newCDPSession(page), this.stepMs, page);
      // F11: the page's main frame (its id stays the same across navigations): only its document is
      // judged as HTML or not; a frame's document (a PDF in an iframe) is the page's business.
      const tree = (await this.bounded('page open', () => cdp.send('Page.getFrameTree'), this.stepMs, page)) as { frameTree: { frame: { id: string } } };
      const mainFrameId = tree.frameTree.frame.id;
      cdp.on('Fetch.requestPaused', (e) => void this.onPausedResponse(cdp, e, this.startOrigin, mainFrameId));
      await this.bounded('page open', () => cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*', resourceType: 'Document', requestStage: 'Response' }] }), this.stepMs, page);
      // A prerendered page never activates or runs (its speculation rules are neutralised anyway).
      await this.bounded('page open', () => cdp.send('Page.setPrerenderingAllowed', { isAllowed: false }), this.stepMs, page);
      if (this.cfg.safety.webSocketBlock.length > 0) {
        // D16 (review finding 3): this page's relayed sockets end with its document. Page.frameNavigated
        // fires for a new document only (a same-document navigation is Page.navigatedWithinDocument).
        page.once('close', () => this.closeRelays(page, 'the page closed'));
        cdp.on('Page.frameNavigated', (e: { frame: { parentId?: string } }) => {
          if (!e.frame.parentId) this.closeRelays(page, 'the page navigated to a new document');
        });
        await this.bounded('page open', () => cdp.send('Page.enable'), this.stepMs, page);
        await this.bounded('page open', () => page.routeWebSocket(() => true, (ws) => this.onPageSocket(page, ws)), this.stepMs, page);
      }
      this.cdp = cdp;
    } catch (e) {
      // Never the crawler's page: its document requests would go unchecked.
      void page.close().catch(() => {});
      throw e;
    }
    // Never accept a native confirm()/prompt(): dismiss is the safe answer.
    // PR #7 (09a0c5b): a "leave site?" (beforeunload) dialog is accepted: dismissing it cancels every
    // later navigation (net::ERR_ABORTED), and leaving submits nothing. Every other dialog is dismissed.
    page.on('dialog', (d) => (d.type() === 'beforeunload' ? d.accept() : d.dismiss()).catch(() => {}));
    this.page = page;
  }

  /**
   * Triage t-042: replaces the page after a timeout. A timed-out page.screenshot leaves its capture
   * running in the renderer, and the page's next navigation waits for it (a 54,566 px page held a
   * page.goto past its 30 s timeout on flayr); a timed-out navigation leaves a load pending. The old
   * page is closed (given PAGE_CLOSE_WAIT_MS) and a new one opened with every layer (openPage). Fields
   * typed into belong to the old page's documents and are dropped. A browser that is gone throws.
   */
  private async freshPage(why: string, closeWaitMs = PAGE_CLOSE_WAIT_MS): Promise<void> {
    const old = this.page;
    const cdp = this.cdp;
    this.log(`  ~ fresh page (${why})`);
    this.closing.add(old);
    old.once('close', () => {
      this.closing.delete(old);
      this.leftBehind.delete(old);
    });
    // The close wait is cut by a due stop too (review, finding 2): the session then ends here, and
    // nothing more is asked of the old page (cutMidStep: the session-end check opens its own).
    try {
      await this.bounded('page close', () => old.close({ runBeforeUnload: false }), closeWaitMs, null);
    } catch (e) {
      if (e instanceof PauseInterrupted) {
        this.cutMidStep = true;
        throw e;
      }
      // closed with an error, or not in time
    }
    // Still open: the browser is asked again between two states (closeLeftBehind).
    if (!old.isClosed()) this.leftBehind.set(old, { cdp, tries: 0 });
    this.typed = [];
    try {
      await this.openPage();
    } catch (e) {
      // A stop that is due: the crawler's page is still the old, closed one, so nothing more is asked
      // of it this session (review, finding 2: the session-end check ran on it and recorded it closed).
      if (e instanceof PauseInterrupted) this.cutMidStep = true;
      // A browser that is gone stays an error, as before. Anything else is a page that could not be
      // replaced: the session stops resumably with the reason (dead-page triage), never hangs.
      if (e instanceof PauseInterrupted || !this.contextUp()) throw e;
      this.abandon = true;
      this.refundUnconfirmedAttempts();
      this.stopFor(`page recovery failed ${why}: ${((e as Error)?.message ?? String(e)).split('\n')[0].slice(0, 300)} (resume to continue)`);
      throw new RecoveryFailed();
    }
  }

  /**
   * Triage t-056 (review): a page freshPage could not close is asked to close again, between two
   * states. Chromium loses a close that races the commit of a navigation, so a page that never stops
   * reloading would otherwise stay in the context until the session ends. By now the crawler has
   * another page, and the route layer aborts every navigation of the one left behind: it has stopped
   * replacing its document, and the close holds. The browser is asked directly (Target.closeTarget:
   * Playwright sends a page's close only once), at most MAX_CLOSE_RETRIES times per page, waiting
   * RELOAD_COMMIT_WAIT_MS each. Nothing is loaded; a failure is logged and never stops the crawl.
   */
  private async closeLeftBehind(): Promise<void> {
    for (const [page, left] of [...this.leftBehind]) {
      if (page.isClosed() || left.tries >= MAX_CLOSE_RETRIES) {
        if (page.isClosed()) this.leftBehind.delete(page);
        continue;
      }
      left.tries++;
      let timer: NodeJS.Timeout | undefined;
      const waited = new Promise<void>((r) => { timer = setTimeout(r, RELOAD_COMMIT_WAIT_MS); });
      let onClose: (() => void) | undefined;
      // unbounded-ok: only ever raced against the timer `waited`, inside withTimeout below.
      const closed = new Promise<void>((r) => { onClose = () => r(); page.once('close', onClose); });
      // Bounded as a whole (RELOAD_COMMIT_WAIT_MS); its own browser session is detached within it, or
      // left to the browser's close.
      await withTimeout((async (): Promise<void> => {
        const { targetInfo } = await left.cdp.send('Target.getTargetInfo');
        const browser = await this.browser.newBrowserCDPSession();
        try {
          await browser.send('Target.closeTarget', { targetId: targetInfo.targetId });
          // Raced against the timer, so a page that stays open cannot hold this session open: it is
          // detached once the close lands or the wait runs out, whichever comes first.
          await Promise.race([closed, waited]);
        } finally {
          void browser.detach().catch(() => {});
        }
      })().catch(() => {}), RELOAD_COMMIT_WAIT_MS, undefined);
      clearTimeout(timer);
      if (onClose) page.off('close', onClose);
      this.log(`  ~ the page left open ${page.isClosed() ? 'is closed now' : `is still open (close attempt ${left.tries + 1} of ${MAX_CLOSE_RETRIES + 1})`}`);
    }
  }

  /**
   * Triage t-042: records a page timeout against its state (and edge), then recovers with a fresh page.
   * Returns true to go on with what the caller was doing. Returns false at MAX_CONSECUTIVE_PAGE_TIMEOUTS
   * in a row, after the start page was loaded once (startPageLoads): either it loaded, the app is up
   * and the session goes on, with the attempt under way over (reach() returns null and the state is
   * charged a confirmed attempt; `abandon` stays false); or it did not, and the session stops, resumably
   * (`abandon` is set, the unconfirmed attempts refunded). A browser that is gone rethrows `e`: that
   * ends the session as an error.
   */
  private async pageTimeout(kind: PageTimeout['kind'], stateId: string | null, action: string | null, url: string, e: unknown): Promise<boolean> {
    // Review, finding 2: nothing is recorded while a stop is due. A page that failed then (closed under
    // a SIGTERM, cut by the session limit) says nothing about the page; the session ends here instead,
    // and the state under way stays queued, as for any cut-short step.
    if (this.stopDue()) {
      this.cutMidStep = true;
      throw new PauseInterrupted();
    }
    if (!this.contextUp()) throw e;
    const message = ((e as Error)?.message ?? String(e)).split('\n')[0].slice(0, 300);
    const s = this.stats;
    s.pageTimeouts = (s.pageTimeouts ?? 0) + 1;
    const log = (s.pageTimeoutLog ??= []);
    const cause = e instanceof PageStepError ? e.why : undefined;
    if (log.length < PAGE_TIMEOUT_LOG_MAX) log.push({ kind, ...(cause ? { cause } : {}), stateId, action, url, at: new Date().toISOString(), message });
    this.consecutiveTimeouts++;
    this.timedOut = true;
    this.lostToReload = false;
    this.log(`  ! ${kind} ${cause === 'crashed' ? 'failed (the renderer died)' : cause === 'closed' ? 'failed (the page closed by itself)' : cause === 'stuck' ? 'failed (a step got stuck)' : 'timeout'}${stateId ? ` on ${stateId}` : ''}${action ? ` (${action})` : ''} at ${url}: ${message} [${this.consecutiveTimeouts} in a row]`);
    if (this.consecutiveTimeouts >= MAX_CONSECUTIVE_PAGE_TIMEOUTS) {
      // Final review of t-042 (F1): a state three levels into a hanging section spends all of these in
      // one attempt (its URL twice, its parent's twice, its grandparent's once). Stopping there left it
      // at the head, never charged, and every later session stopped on it again. The start page tells
      // the app being down from a part of it hanging.
      const n = this.consecutiveTimeouts;
      if (await this.startPageLoads()) {
        this.log(`  ~ the start page loaded: the app is up, so the session goes on after ${n} page timeouts in a row${stateId ? `; this attempt (at ${stateId}) is over` : ''}`);
        return false;
      }
      this.abandon = true;
      this.refundUnconfirmedAttempts();
      this.stopFor(`page timeouts: ${this.consecutiveTimeouts} in a row, the last a ${kind} timeout at ${url} (resume to continue)`);
      return false;
    }
    await this.freshPage(`after a ${kind} timeout`);
    return true;
  }

  /**
   * Review F9: a state a stop dropped while it was being added takes back the page timeouts its capture
   * recorded against it (stats.pageTimeouts, and its entries in stats.pageTimeoutLog since `logFrom`).
   */
  private dropTimeoutsOf(stateId: string, countBefore: number, logFrom: number): void {
    const s = this.stats;
    const added = (s.pageTimeouts ?? 0) - countBefore;
    if (added <= 0) return;
    const log = s.pageTimeoutLog ?? [];
    const kept = log.slice(logFrom).filter((x) => x.stateId !== stateId);
    log.splice(logFrom, log.length - logFrom, ...kept);
    s.pageTimeouts = countBefore + (log.length - logFrom);
    if (s.pageTimeouts === 0) delete s.pageTimeouts;
    if (log.length === 0) delete s.pageTimeoutLog;
    this.log(`  ~ ${added} page timeout${added === 1 ? '' : 's'} recorded against ${stateId} taken back: the state was dropped`);
  }

  /** t-042: a page load succeeded: the run of timeouts is over, and the attempts charged during it count. */
  private pageLoaded(): void {
    this.consecutiveTimeouts = 0;
    this.unconfirmedAttempts.clear();
  }

  /**
   * Triage t-056: records that the page reloaded (or navigated) by itself under a page call, against
   * its state (and edge), as its own kind (stats.pageReloads, stats.pageReloadLog): never a page
   * timeout, and no part of the run that MAX_CONSECUTIVE_PAGE_TIMEOUTS counts. That stop asks whether
   * the app is down, and a page that has just been served again says it is up; the loops a reload could
   * cause are bounded on their own (MAX_RELOAD_RETRIES_PER_ACTION, MAX_STATE_TIMEOUT_ATTEMPTS). The
   * start page's version is read at the next safe point (reloadSeen, reloadVersionRead).
   */
  private noteReload(during: PageReload['during'], stateId: string | null, action: string | null, url: string, e: unknown): void {
    const message = ((e as Error)?.message ?? String(e)).split('\n')[0].slice(0, 300);
    const s = this.stats;
    s.pageReloads = (s.pageReloads ?? 0) + 1;
    const log = (s.pageReloadLog ??= []);
    if (log.length < PAGE_RELOAD_LOG_MAX) log.push({ during, stateId, action, url, at: new Date().toISOString(), message });
    this.reloadSeen = url;
    this.pageMoves++;
    this.log(`  ! page reloaded under the crawler (${during})${stateId ? ` on ${stateId}` : ''}${action ? ` (${action})` : ''} at ${url}: ${message}`);
  }

  /**
   * Triage t-056: noteReload, then the recovery. The page may be reloading still, or about to again, so
   * it is replaced by a fresh one with every layer (freshPage: openPage): whatever the caller does next
   * starts from a page load of its own. `timedOut` is set: the state the crawler was on is lost to the
   * reload, not unreachable. A browser that is gone rethrows `e`, as in pageTimeout, which ends the
   * session as an error; so does a closed context (openPage fails).
   */
  private async pageReloaded(during: PageReload['during'], stateId: string | null, action: string | null, url: string, e: unknown): Promise<void> {
    if (!this.browser.isConnected()) throw e;
    this.noteReload(during, stateId, action, url, e);
    this.timedOut = true;
    this.lostToReload = true;
    // A page that did not answer is reloading still: its close would be lost (reloadCommitted), so it
    // is not waited for. It is asked again between two states (closeLeftBehind).
    const settled = await this.reloadCommitted();
    await this.freshPage('after the page reloaded under the crawler', settled ? PAGE_CLOSE_WAIT_MS : RELOAD_COMMIT_WAIT_MS);
  }

  /**
   * Triage t-056: waits, at most RELOAD_COMMIT_WAIT_MS, until the page answers from the document it
   * reloaded onto. The error that reports a reload arrives while the browser is still committing the
   * new document, and Chromium loses a close that races that commit: the page then stays open until
   * the browser closes (seen on the fixture: freshPage waited out PAGE_CLOSE_WAIT_MS every other time).
   * A page call can only be sent once the new document has its context, which is after the commit.
   * Read-only: it evaluates a constant. Returns false for a page that is still busy or reloading
   * again: it is closed anyway.
   */
  private async reloadCommitted(): Promise<boolean> {
    return (await this.mainDocument()) !== null;
  }

  /**
   * The identity of the page's own document (the main frame's performance.timeOrigin: a reload or a
   * navigation gives another one), or null when the page does not answer within RELOAD_COMMIT_WAIT_MS
   * or is replacing its document right now. Read-only.
   */
  private async mainDocument(): Promise<number | null> {
    return withTimeout(this.page.evaluate('performance.timeOrigin').then((v) => (typeof v === 'number' ? v : null), () => null), RELOAD_COMMIT_WAIT_MS, null);
  }

  // ---------- bounded page steps (dead-page triage, 2026-12-03) ----------

  /** The bound on a page call that has no timeout of its own: PAGE_STEP_TIMEOUT_MS, or the test override. */
  private get stepMs(): number {
    return this.opts.pageStepTimeoutMs ?? PAGE_STEP_TIMEOUT_MS;
  }

  /** A stop request, the session limit or the time limit is due: what politePause wakes for. */
  private hardStopDue(): boolean {
    // The result probe runs after the crawl ended: only a stop request cuts it.
    if (this.probing) return this.stoppedEarly;
    return this.stopRequested || this.sessionOver() || this.timeBudgetSpent();
  }

  /**
   * A stop that cuts the page step under way is due, by `stopCuts`: everything hardStopDue covers
   * ('all'); a stop request ('request': requestStop or stopFor, which set stoppedEarly; the session's
   * own end sets stopRequested alone); nothing ('none').
   */
  private stopDue(): boolean {
    this.hostPause.check();
    return this.stopCuts === 'all' ? this.hardStopDue() : this.stopCuts === 'request' ? this.stoppedEarly : false;
  }

  /** Watches a page the crawler opened for its death under it (gone, crashed). Its own close counts too; nothing waits on a page the crawler closed. */
  private watchPage(page: Page): void {
    // unbounded-ok: never awaited alone; bounded() races it against the step and its time limit.
    this.gone.set(page, new Promise((resolve) => {
      page.once('crash', () => {
        this.crashed.add(page);
        resolve('crashed');
      });
      page.once('close', () => resolve('closed'));
    }));
  }

  /**
   * Runs one page step, `run(page)`, and returns its result, whatever the page does. A Playwright page
   * call settles when its renderer dies, but a DevTools session send to that page never does, and an
   * evaluate on a renderer that never yields never does either: before this, either could hold the
   * session for good (flayr, /docs/ai-assistants at tablet size, 2026-12-03). The step is raced against
   * - the page dying under it (its renderer gone, or the page closed by itself): PageStepError
   *   'crashed' or 'closed';
   * - `ms` (default PAGE_STEP_TIMEOUT_MS; a call with its own timeout gets that plus PAGE_STEP_GRACE_MS):
   *   PageStepError 'stuck';
   * - a stop that is due (stopDue: by `stopCuts`, a stop request, the session limit or the time
   *   limit), polled every PAUSE_SLICE_MS: PauseInterrupted, which ends the session as a cut-short
   *   pause does.
   * Whatever ended the race, a stop that is due wins (review, finding 2: a page closing under a stop
   * is not a page that closed by itself), then a page that died is reported as such, then the call's
   * own error is passed on. A step that lost the race is
   * left running; its outcome is dropped. PageStepError counts as a page timeout (isPageTimeout), so
   * every caller that recovers from one recovers from this. `page` null: a step with no page yet (a page
   * being opened): only the bound and a stop apply.
   */
  private async bounded<T>(step: string, run: (page: Page) => Promise<T>, ms = this.stepMs, page: Page | null = this.page): Promise<T> {
    if (this.stopDue()) throw new PauseInterrupted();
    // A-1: the process's paused time when the step began, and the step's start on the monotonic clock.
    const hostAtStart = this.hostPausedMs;
    const monoAtStart = performance.now();
    let call: Promise<T>;
    try {
      call = run(page as Page);
    } catch (e) {
      call = Promise.reject(e);
    }
    type Outcome = { ok: true; v: T } | { ok: false; e: unknown } | { dead: 'crashed' | 'closed' } | { stuck: true } | { stop: true };
    const timers: { t?: NodeJS.Timeout; iv?: NodeJS.Timeout } = {};
    const racers: Promise<Outcome>[] = [
      call.then((v): Outcome => ({ ok: true, v }), (e: unknown): Outcome => ({ ok: false, e })),
      new Promise<Outcome>((resolve) => {
        // A-1: time the process was paused does not count against the step's bound: the timer that
        // fires after a pause is set again for what is left.
        const arm = (left: number): void => {
          timers.t = setTimeout(() => {
            this.hostPause.check();
            const used = performance.now() - monoAtStart - (this.hostPausedMs - hostAtStart);
            if (used < ms) arm(ms - used);
            else resolve({ stuck: true });
          }, left);
        };
        arm(ms);
        if (this.stopCuts !== 'none') timers.iv = setInterval(() => { if (this.stopDue()) resolve({ stop: true }); }, PAUSE_SLICE_MS);
      }),
    ];
    const gone = page ? this.gone.get(page) : undefined;
    if (gone) racers.push(gone.then((why): Outcome => ({ dead: why })));
    let out: Outcome;
    try {
      out = await Promise.race(racers);
    } finally {
      clearTimeout(timers.t);
      clearInterval(timers.iv);
    }
    if ('ok' in out && out.ok) return out.v;
    if ('stop' in out || this.stopDue()) {
      this.cutMidStep = true;
      throw new PauseInterrupted();
    }
    if ('stuck' in out) throw new PageStepError('stuck', step, `the ${step} did not settle within ${Math.round(ms / 100) / 10} s`);
    if ('dead' in out && out.dead === 'closed') {
      // A page closes with its context and its browser: then the call's own error is passed on, so a
      // closed context or browser stays an error (t-056). The call settles at once in that case.
      const own = await Promise.race([call.then(() => null, (e: unknown) => e), new Promise<null>((r) => { timers.t = setTimeout(() => r(null), Math.min(ms, 5000)); })]);
      clearTimeout(timers.t);
      if (!this.contextUp()) throw own ?? new Error(`${step}: Target page, context or browser has been closed`);
    }
    if ('dead' in out) throw this.deadPage(out.dead, step);
    const e = (out as { e: unknown }).e;
    if (e instanceof PauseInterrupted || e instanceof PageStepError) throw e;
    // A-1: the call's own timer (a navigation's, a screenshot's) ran out across a pause of the process.
    this.hostPause.check();
    if (this.hostPausedMs > hostAtStart && isPageTimeout(e) && !(page && (this.crashed.has(page) || page.isClosed()))) throw new HostPauseCut(step, this.hostPausedMs - hostAtStart);
    if (page && this.crashed.has(page)) throw this.deadPage('crashed', step);
    if (page && page.isClosed() && !this.closing.has(page) && this.contextUp()) throw this.deadPage('closed', step);
    throw e;
  }

  /** The browser is connected and the crawler's context open: a page that closed then closed by itself. */
  private contextUp(): boolean {
    return !!this.browser?.isConnected() && !this.contextClosed;
  }

  private deadPage(why: 'crashed' | 'closed', step: string): PageStepError {
    return new PageStepError(why, step, why === 'crashed' ? `the page's renderer died during the ${step}` : `the page closed by itself during the ${step}`);
  }

  /** Disposes a handle of the page, within the step bound; never throws (cleanup). A stuck renderer never answers a release. */
  private async release(h: JSHandle | null | undefined): Promise<void> {
    if (!h) return;
    await this.bounded('handle release', () => h.dispose(), Math.min(this.stepMs, 5000)).catch(() => {});
  }

  /** The page's URL, or '' when it has none to give. */
  private pageUrl(): string {
    try {
      return this.page.url();
    } catch {
      return '';
    }
  }

  /**
   * Final review of t-042 (F1): at MAX_CONSECUTIVE_PAGE_TIMEOUTS in a row, is the app down or only a part
   * of it hanging? Loads the start page once, in a fresh page (freshPage: openPage with every layer),
   * after the polite delay, and returns true when it loaded (an answer below HTTP 400): that is a page
   * load like any other (pageLoaded: the run of timeouts is over, its attempts confirmed). Everything
   * else is false and changes nothing: a timeout, a blocked or failed navigation, an error status, a
   * start URL robots.txt disallows now, or a stop request during the delay (the session is ending
   * anyway). It is one GET of the start URL: nothing is pressed, and it is not recorded as a page
   * timeout. A browser that is gone throws, as in pageTimeout.
   */
  private async startPageLoads(): Promise<boolean> {
    const url = this.cfg.startUrl;
    try {
      if (this.robotsBlock(url) !== null) {
        this.log(`  ! the start page ${url} is disallowed by robots.txt now: not loaded`);
        return false;
      }
      await this.freshPage(`start-page check after ${this.consecutiveTimeouts} page timeouts in a row`);
      if (!(await interruptibleSleep(this.delayMs, () => (this.probing ? this.stoppedEarly : this.stopRequested)))) return false;
      const res = await this.bounded('navigation', (p) => p.goto(url, { waitUntil: 'domcontentloaded' }), this.navStepMs);
      const status = res?.status() ?? 0;
      if (status >= 400) {
        this.log(`  ! the start page answered ${status} at ${url}: not taken as the app being up`);
        return false;
      }
    } catch (e) {
      if (e instanceof PauseInterrupted || !this.browser.isConnected()) throw e;
      this.log(`  ! the start page did not load either at ${url}: ${((e as Error)?.message ?? String(e)).split('\n')[0].slice(0, 300)}`);
      return false;
    }
    this.pageLoaded();
    return true;
  }

  /**
   * t-042: the session stops on MAX_CONSECUTIVE_PAGE_TIMEOUTS in a row with the start page not loading
   * either, which is the app being down: the attempts charged since the last page that loaded are given
   * back, so the states keep them for when the app answers again.
   */
  private refundUnconfirmedAttempts(): void {
    for (const [id, k] of this.unconfirmedAttempts) {
      const left = (this.timeoutAttempts.get(id) ?? 0) - k;
      if (left > 0) this.timeoutAttempts.set(id, left);
      else this.timeoutAttempts.delete(id);
      this.log(`  ${id}: ${k} attempt${k === 1 ? '' : 's'} charged during the run of timeouts refunded (${Math.max(left, 0)} of ${MAX_STATE_TIMEOUT_ATTEMPTS} used)`);
    }
    this.unconfirmedAttempts.clear();
  }

  /** D16: the role's test user and when its storageState was written (it was checked to exist at launch). */
  private signInMeta(): NonNullable<SnapshotMeta['signIn']> {
    let at: string | null = null;
    try {
      if (this.cfg.role.storageState) at = statSync(this.cfg.role.storageState).mtime.toISOString();
    } catch {
      at = null;
    }
    if (this.production !== null) return { mode: 'ticket', userId: this.production.userId, storageStateAt: at };
    return { email: this.cfg.role.signIn!.email, storageStateAt: at };
  }

  private newSnapshot(): SnapshotMeta {
    const id = `${this.cfg.target}-${this.cfg.role.name}-${this.vp.name}-${stamp()}`;
    return {
      id,
      schemaVersion: SCHEMA_VERSION,
      target: this.cfg.target,
      startUrl: this.cfg.startUrl,
      appVersion: this.opts.appVersion ?? null,
      role: this.cfg.role.name,
      // True once a browser context of this session was created with a storage state: one that never launches loaded none.
      usedStorageState: this.loadedStorage,
      viewport: snapshotViewport(this.vp),
      crawlSet: this.opts.crawlSet ?? null,
      mode: this.mode,
      theme: 'default',
      configHash: configHash(this.cfg),
      measureConfigHash: this.cfg.measureConfig ? hashMeasureConfig(this.cfg.measureConfig) : null,
      exemplar: null,
      robots: null,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      status: 'running',
      stopReason: null,
      ...(this.cfg.pin ? { pin: pinCitation(this.cfg.pin) } : {}),
      ...(this.cfg.role.signIn ? { signIn: this.signInMeta() } : {}),
      ariadneVersion: PKG.version,
      budget: { ...this.cfg.budget },
      stats: {
        actionsPerformed: 0, actionsFailed: 0, replays: 0, unreachableStates: 0, blockedRequests: 0,
        nearDuplicateMerges: 0, budgetSkips: 0, elapsedSec: 0,
        screenshotSec: 0, auditSec: null, styleSec: null, checkpointSec: 0,
      },
    };
  }

  /**
   * Aborts a navigation for robots.txt: counted in disallowedHits, remembered for the requestfailed mapping.
   * unbounded-ok: runs only inside the context.route handler (Playwright runs it; the session never awaits it).
   */
  private robotsAbort(route: Route, url: string): Promise<void> {
    if (this.graph?.snapshot.robots) this.graph.snapshot.robots.disallowedHits++;
    this.robotsAborted.add(url);
    return route.abort('blockedbyclient');
  }

  /** Why safety refuses a redirect hop to `next` (blockRequestPatterns, egress, a re-sent non-GET), or null. */
  private hopBlock(
    next: string,
    startOrigin: string,
    status: number,
    mutating: boolean,
    resendReq?: { method: string; body: string | null | undefined; contentType?: string },
  ): string | null {
    if (this.production !== null && mutating && (status === 307 || status === 308)) {
      if (!resendReq) return `${status} would re-send a non-GET request in ticket mode`;
      return this.requestBlock(next, resendReq.method, resendReq.body, resendReq.contentType);
    }
    if (!egressAllowed(next, startOrigin)) return 'egress refused';
    const b = this.blockRes.find((r) => r.test(next));
    if (b) return `matches blockRequestPatterns /${b.source}/`;
    // Mode "ticket": a hop is judged like a request (routeMutating sends hops from Node, past the request layers).
    const other = this.production === null ? null : this.otherOrganization(next, 'GET', null);
    if (other !== null) return other;
    // A 307/308 makes the browser send the same non-GET request again, to the new URL.
    if (mutating && (status === 307 || status === 308) && this.cfg.safety.blockMutatingRequests && !this.mutAllow.some((r) => r.test(next))) {
      return `${status} would re-send a non-GET request to a URL outside mutatingAllowPatterns`;
    }
    return null;
  }

  /**
   * Aborts a request whose redirect hop safety refuses: a blocked request, and for a navigation a blocked edge.
   * unbounded-ok: runs only inside the context.route handler (Playwright runs it; the session never awaits it).
   */
  private blockedHopAbort(route: Route, url: string, next: string, why: string): Promise<void> {
    this.countRefused(`redirect hop: ${requestKey(route.request().method(), url)} -> ${pathPattern(next) ?? '?'}`);
    this.navBlocked.set(url, { location: redactSecrets(next), reason: redactSecrets(why) });
    this.log(`  blocked: ${url} redirects to ${next} (${why}); aborted`);
    return route.abort('blockedbyclient');
  }

  /**
   * A request client for walking redirect hops: the browser's user agent and, at this moment, its
   * cookies, but its own jar. A cookie a walked hop sets never reaches the browser, so the walk
   * cannot change where the browser's own request goes (a server may still answer the second
   * request differently: D11).
   * unbounded-ok: runs only inside the context.route handler (Playwright runs it; the session never awaits it) (routeMutating).
   */
  private async newWalker(): Promise<APIRequestContext> {
    return apiRequest.newContext({
      userAgent: this.userAgent,
      storageState: { cookies: await this.context.cookies(), origins: [] },
      timeout: this.cfg.politeness.navigationTimeoutMs,
    });
  }

  /**
   * A document response of this page, paused at the headers stage (CDP Fetch). A 3xx is checked
   * before the browser requests its Location: a non-GET navigation answered with 307/308 is refused
   * outright (the browser would re-send it), then safety (egressAllowed, blockRequestPatterns) and
   * robots.txt judge the Location. The first refused hop fails with BlockedByClient: the browser
   * never requests it, and requestfailed reports the hop's own URL. Anything else continues at once
   * and the browser streams the body. Each next hop pauses here again.
   * unbounded-ok: runs only from the page session's Fetch.requestPaused handler, discarded with void;
   * the session never awaits it (a paused navigation is bounded by the navigation's own step bound).
   */
  private async onPausedResponse(cdp: CDPSession, e: PausedResponse, startOrigin: string, mainFrameId?: string): Promise<void> {
    // unbounded-ok: a helper of this paused-response handler, called only inside it (run from the CDP handler with void; the session never awaits it).
    const fail = (): Promise<unknown> => cdp.send('Fetch.failRequest', { requestId: e.requestId, errorReason: 'BlockedByClient' });
    try {
      const status = e.responseStatusCode ?? 0;
      const loc = (e.responseHeaders ?? []).find((h) => h.name.toLowerCase() === 'location')?.value;
      if (status >= 300 && status < 400 && loc) {
        const url = e.request.url;
        let next: string | null = null;
        try {
          next = new URL(loc, url).href;
        } catch {
          /* the browser cannot follow it either */
        }
        if (next !== null) {
          const method = e.request.method.toUpperCase();
          const resend = (status === 307 || status === 308) && !['GET', 'HEAD', 'OPTIONS'].includes(method) && this.cfg.safety.blockMutatingRequests;
          const blocked = resend ? `${status} would make the browser re-send the ${method} navigation` : this.hopBlock(next, startOrigin, status, false) ?? this.clerkHopBlock(next, url);
          if (blocked !== null) {
            this.countRefused(`redirect hop: ${requestKey(method, url)} -> ${pathPattern(next) ?? '?'}`);
            this.navBlocked.set(url, { location: redactSecrets(next), reason: redactSecrets(blocked) });
            this.log(`  blocked: ${url} redirects to ${next} (${blocked}); aborted`);
            await fail();
            return;
          }
          const why = this.robotsBlock(next);
          if (why !== null) {
            if (this.graph?.snapshot.robots) this.graph.snapshot.robots.disallowedHits++;
            this.robotsAborted.add(url);
            this.redirectBlocked.set(url, { location: redactSecrets(next), reason: redactSecrets(`redirect to ${next}: ${why}`) });
            this.log(`  robots: ${url} redirects to ${next} (${why}); aborted`);
            await fail();
            return;
          }
        }
      }
      // F11: the main frame's document is not HTML (a Markdown, text or PDF file the app links to): it
      // is not a page of the app. Never loaded (failed like a refused hop: the explorer goes back to the
      // state it came from), so nothing of it is recorded and the auth guard never judges it. A redirect
      // hop (3xx with a Location, handled above) is not judged; neither is a response without a
      // Content-Type (the browser sniffs it: it may be a page, so the guard judges it as one).
      const isHop = status >= 300 && status < 400 && loc !== undefined;
      const nonHtmlType = nonHtmlDocumentType(e.responseHeaders ?? []);
      if (!isHop && mainFrameId !== undefined && e.frameId === mainFrameId && nonHtmlType !== null) {
        this.nonHtmlNavs.push({ url: e.request.url, type: nonHtmlType });
        this.log(`  ~ ${redactSecrets(e.request.url)} is not an HTML document (${nonHtmlType}): not loaded`);
        await fail();
        return;
      }
      // Speculation-Rules, Reporting-Endpoints, Report-To and NEL headers (D3) are dropped: the
      // browser would send what they ask for (rule-set fetches, prefetches, prerenders, reports)
      // outside every route. Only the headers change; the body still streams. A dropped
      // Speculation-Rules header counts as a blocked request.
      const stripped = withoutUnroutedHeaders(e.responseHeaders ?? []);
      if (stripped !== null) {
        if (stripped.speculation) this.countRefused(`response header Speculation-Rules: ${requestKey(e.request.method, e.request.url)}`);
        // An HTTP/2 response has no status text, and Chromium refuses an empty phrase: the request would
        // stay paused until the navigation timed out (seen on Clerk's handshake redirect, which carries
        // Cloudflare's Report-To and NEL). responsePhrase never returns an empty one.
        await cdp.send('Fetch.continueResponse', { requestId: e.requestId, responseCode: status, responsePhrase: responsePhrase(status, e.responseStatusText), responseHeaders: stripped.kept });
        return;
      }
      await cdp.send('Fetch.continueRequest', { requestId: e.requestId });
    } catch {
      // The page or the browser went away while the response was paused, or Chromium refused the
      // answer: the request must not stay paused (fail closed; harmless when it is gone already).
      await fail().catch(() => {});
    }
  }

  /**
   * D16, safety.clerkDevHandshake: why a document redirect hop to `next` is refused, or null. Off
   * when the setting is null. When set, a hop off the allowed origins is refused unless it is
   * exactly the Clerk dev-browser handshake to the Frontend API host the app's development key
   * decodes to (isClerkHandshake), returning to the page that sent the browser there (`from`: same
   * origin and path, no credentials).
   */
  private clerkHopBlock(next: string, from?: string): string | null {
    if (this.cfg.safety.clerkDevHandshake == null || this.safety.isAllowedUrl(next)) return null;
    if (this.clerk !== null && isClerkHandshake(next, this.clerk.host, this.allowedOrigins(), from)) return null;
    let origin = next;
    try {
      origin = new URL(next).origin;
    } catch {
      /* reported as is */
    }
    return `off-origin redirect to ${origin} (safety.clerkDevHandshake allows only the Clerk handshake${this.clerk ? ` to ${this.clerk.host}` : ''})`;
  }

  /** The start origin and safety.allowedOrigins, as origins. */
  private allowedOrigins(): Set<string> {
    const out = new Set([this.startOrigin]);
    for (const o of this.cfg.safety.allowedOrigins) {
      try {
        out.add(new URL(o).origin);
      } catch {
        /* validate() refuses it */
      }
    }
    return out;
  }

  /**
   * D16: reads the app's Clerk development key (safety.clerkDevHandshake.keyPaths) before the first
   * navigation, so the handshake hop can be checked against the host it decodes to. Returns a stop
   * reason (`blocked: ...`) when there is no usable development key, else null. Off when unset.
   */
  private async loadClerk(): Promise<string | null> {
    if (this.production !== null) return this.loadProductionClerk(this.production);
    const ch = this.cfg.safety.clerkDevHandshake;
    if (ch == null || this.clerk !== null) return null;
    await this.politePause();
    try {
      this.clerk = await discoverClerkDevInstance(this.startOrigin, ch.keyPaths, {
        userAgent: this.userAgent,
        refuse: (u) => this.requestBlock(u, 'GET', null) ?? this.robotsBlock(u),
        timeoutMs: this.cfg.politeness.navigationTimeoutMs,
      });
    } catch (e) {
      if (e instanceof ClerkKeyError) return `blocked: safety.clerkDevHandshake: ${e.message}`;
      throw e;
    }
    this.graph.snapshot.clerk = { frontendApi: this.clerk.host, keyUrl: this.clerk.keyUrl };
    this.log(`clerk: development instance ${this.clerk.host} (key read from ${this.clerk.keyUrl}); its dev-browser handshake is allowed, no other off-origin redirect`);
    return null;
  }

  /**
   * Mode "ticket": reads the app's production key from its sign-in page before the first navigation, so
   * that requests to its Frontend API are known for what they are. Returns a stop reason, else null.
   */
  private async loadProductionClerk(p: ProductionSignIn): Promise<string | null> {
    if (this.prodClerk !== null) return null;
    await this.politePause();
    try {
      this.prodClerk = await discoverClerkProductionInstance(p.origin, [resolveSignIn(this.cfg.role.signIn!).signInPath], {
        userAgent: this.userAgent,
        refuse: (u) => this.requestBlock(u, 'GET', null) ?? this.robotsBlock(u),
        timeoutMs: this.cfg.politeness.navigationTimeoutMs,
        fetchImpl: this.opts.clerkFetch,
      });
    } catch (e) {
      if (e instanceof ClerkKeyError) return `blocked: role.signIn.mode "ticket": ${e.message}`;
      throw e;
    }
    this.graph.snapshot.clerk = { frontendApi: this.prodClerk.host, keyUrl: this.prodClerk.keyUrl };
    this.log(`clerk: production instance ${this.prodClerk.host} (key read from ${this.prodClerk.keyUrl}); only organization ${p.orgId}: a request naming another stops the crawl`);
    return null;
  }

  /** role.orgGuard, else the signed-in rule of a role with signIn (no org pinning), else null. */
  private authGuard(): { g: OrgGuardConfig; pin: boolean } | null {
    if (this.cfg.role.orgGuard) return { g: this.cfg.role.orgGuard, pin: true };
    if (this.cfg.role.signIn) return { g: { forbiddenOrgIds: [], requireSignedIn: true }, pin: false };
    return null;
  }

  /** role.signIn's guard settings (the defaults for a role with orgGuard only). */
  private guardSettings(): { waitMs: number; noClerk: RegExp[] } {
    const si = this.cfg.role.signIn ? resolveSignIn(this.cfg.role.signIn) : SIGN_IN_DEFAULTS;
    return { waitMs: si.clerkLoadTimeoutMs, noClerk: si.noClerkPaths.map(noClerkPathRe) };
  }

  /**
   * D16 (PANT-1574's org guard, ported; review finding 1): the page's live Clerk state, checked at the
   * end of every settle, before anything of the page is recorded. With a guard (role.orgGuard, or a
   * role with signIn) the crawler waits up to role.signIn.clerkLoadTimeoutMs for Clerk to load, and the
   * page must be verified: a page with no Clerk, a Clerk that never loads or a state that cannot be
   * read stops the session with `signed out: unverified: ...` (the queue's signed-out handling: sign
   * in again before the next chunk; a failure right after a fresh sign-in). The one exception is a page
   * on role.signIn.noClerkPaths that carries no Clerk at all: recorded, marked unchecked. Throws
   * AuthGuardError, too, on a forbidden or unexpected organization, a signed-out page, a Clerk key
   * other than the one the handshake was allowed for, and a Clerk development prompt covering the page
   * (review finding A). What it saw is kept for the state (authChecks, State.authCheck).
   */
  private async checkClerk(raw: RawPage): Promise<void> {
    this.assertOrganizationHeld();
    const guard = this.authGuard();
    if (guard === null && this.clerk === null) return;
    const url = this.pageUrl();
    let path = '';
    try {
      path = new URL(url).pathname;
    } catch {
      /* no URL: never on noClerkPaths */
    }
    const { waitMs, noClerk } = this.guardSettings();
    const onNoClerkPath = noClerk.some((r) => r.test(path));
    const t0 = this.now();
    let live: ClerkLiveState | null = null;
    let readError: string | null = null;
    for (;;) {
      try {
        live = (await this.bounded('auth check', (p) => p.evaluate(CLERK_STATE_SCRIPT), Math.min(this.stepMs, 10_000))) as ClerkLiveState;
        readError = null;
      } catch (e) {
        // A dead or stuck page, or a stop, is the page's failure, not the guard's: passed on (nothing of
        // the page is recorded either way). Anything else (a navigation under the read) is tried again.
        if (e instanceof PauseInterrupted || e instanceof PageStepError) throw e;
        live = null;
        readError = ((e as Error)?.message ?? String(e)).split('\n')[0].slice(0, 200);
      }
      // Without a guard (a signed-out config with the dev handshake) only the key is checked: no wait.
      if (guard === null || live?.clerk === 'loaded' || live?.prompt) break;
      const waited = this.now() - t0;
      if (onNoClerkPath && live?.clerk === 'absent' && !live.script && waited >= NO_CLERK_GRACE_MS) break;
      if (waited >= waitMs) break;
      if (!(await interruptibleSleep(250, () => this.stopDue()))) {
        this.cutMidStep = true;
        throw new PauseInterrupted();
      }
    }
    if (live?.prompt) {
      throw new AuthGuardError(`blocked: a Clerk development prompt covers the page ("${live.prompt}"): not a state of the app. With a development instance, check safety.clerkDevHandshake.allowEnvironmentTouch (docs/auth.md) (at ${url})`);
    }
    if (this.clerk !== null && live?.publishableKey && live.publishableKey !== this.clerk.publishableKey) {
      throw new AuthGuardError(`blocked: the page's Clerk key ${live.publishableKey.slice(0, 12)}… is not the development key the handshake was allowed for (${this.clerk.publishableKey.slice(0, 12)}…, read from ${this.clerk.keyUrl})`);
    }
    if (this.prodClerk !== null && live?.publishableKey && live.publishableKey !== this.prodClerk.publishableKey) {
      throw new AuthGuardError(`blocked: the page's Clerk key ${live.publishableKey.slice(0, 12)}… is not the production key read from ${this.prodClerk.keyUrl}`);
    }
    // A request may have named another organization while Clerk was waited for.
    this.assertOrganizationHeld();
    if (guard === null) return;
    const meta = (this.graph.snapshot.orgGuard ??= { expectOrgId: guard.g.expectOrgId, forbiddenOrgIds: guard.g.forbiddenOrgIds, seen: [], checks: 0 });
    if (live?.clerk !== 'loaded') {
      if (onNoClerkPath && live?.clerk === 'absent' && !live.script) {
        meta.noClerk = (meta.noClerk ?? 0) + 1;
        this.authChecks.set(raw, { checked: false, signedIn: null, org: null, note: 'no Clerk on this page (role.signIn.noClerkPaths)' });
        return;
      }
      const why = readError !== null ? `the Clerk state could not be read (${readError})`
        : live === null || live.clerk === 'absent' ? `no Clerk on the page within ${Math.round(waitMs / 1000)} s${live?.script ? ' (its script is there)' : ''}`
          : `Clerk did not finish loading within ${Math.round(waitMs / 1000)} s`;
      meta.unverified = (meta.unverified ?? 0) + 1;
      throw new AuthGuardError(`signed out: unverified: ${why}; a signed-in crawl records only pages it saw signed in (role.signIn.noClerkPaths names pages without Clerk) (at ${url})`);
    }
    const pinned = meta.seen.length ? meta.seen[0] : undefined;
    meta.checks++;
    if (!meta.seen.includes(live.org)) meta.seen.push(live.org);
    // Mode "ticket": the user is the configured one from the first page on, not the first one seen.
    if (this.production !== null) meta.user ??= this.production.userId;
    const why = orgViolation(guard.g, live, pinned, guard.pin) ?? this.userChange(meta, live.user);
    if (why) throw new AuthGuardError(`${why} (at ${url})`);
    this.authChecks.set(raw, { checked: true, signedIn: live.user !== null, org: live.org });
  }

  /**
   * Round-2 review N8: the user is pinned like the organization. The first signed-in user the guard
   * sees in a snapshot (orgGuard.user: the user the role's sign-in made) is the only one it may see;
   * another one stops the session (`org guard:`, the queue fails the job: never crawled on as someone else).
   */
  private userChange(meta: NonNullable<SnapshotMeta['orgGuard']>, user: string | null): string | null {
    if (user === null) return null;
    meta.user ??= user;
    return meta.user === user ? null : `org guard: the signed-in user is ${user}, not ${meta.user} (the user this snapshot is crawled as)`;
  }

  /**
   * Round-2 review N1: the guard checks a page before its capture, and a page can sign out (or change
   * user or organization) during the capture. So Clerk is read once more after it, bounded: the state
   * is recorded only when this read agrees with the check (Clerk loaded, the same user, the same org, no
   * dev prompt, the same key). Otherwise its image is removed and the session stops as for an unverified
   * page (AuthGuardError). Only for a state recorded with a check (not a noClerkPaths page).
   *
   * With the hang fix (dead-page triage, round 2): a capture that timed out, died or got stuck is
   * recovered in a fresh page. When the viewport-height shot was then taken there, that page shows the
   * state (loaded again, settled and checked by the guard before the shot), and it is read as above.
   * When the capture left no image and the page that showed the state is gone (`pageGone`: the fresh
   * page is blank), there is no page to read and no image to guard: the state is recorded on its check
   * before the capture (its DOM was collected before that check), counted in orgGuard.afterCaptureNoPage,
   * and the caller reaches a state again before anything else, so the next settle's guard checks the
   * session before anything more is recorded or pressed. Reading the blank page would stop the session as
   * "signed out: unverified" (no Clerk there) after every screenshot timeout.
   */
  private async recheckAfterCapture(raw: RawPage, check: NonNullable<State['authCheck']>, shot: Screenshot | null, noImageWhy: string | null = null): Promise<void> {
    const url = raw.url;
    if (noImageWhy !== null) {
      const meta = this.graph.snapshot.orgGuard!;
      meta.afterCaptureNoPage = (meta.afterCaptureNoPage ?? 0) + 1;
      this.log(`  auth guard: ${url} has no image and ${noImageWhy}: recorded on its check before the capture; the next settle checks the session again`);
      return;
    }
    const drop = (): void => {
      if (shot === null) return;
      try {
        rmSync(confine(this.runDir, join(this.runDir, shot.path)), { force: true });
      } catch {
        /* nothing to remove */
      }
    };
    let live: ClerkLiveState | null = null;
    let readError: string | null = null;
    try {
      live = (await this.bounded('auth check', (p) => p.evaluate(CLERK_STATE_SCRIPT), Math.min(this.stepMs, 10_000))) as ClerkLiveState;
    } catch (e) {
      drop();
      if (e instanceof PauseInterrupted) throw e;
      readError = ((e as Error)?.message ?? String(e)).split('\n')[0].slice(0, 200);
    }
    const meta = this.graph.snapshot.orgGuard!;
    meta.afterCapture = (meta.afterCapture ?? 0) + 1;
    let why: string | null = null;
    if (live === null) why = `signed out: unverified: the Clerk state could not be read after the capture (${redactSecrets(readError ?? 'no answer')})`;
    else if (live.clerk !== 'loaded') why = 'signed out: unverified: Clerk was not loaded after the capture';
    else if (live.prompt) why = `blocked: a Clerk development prompt covered the page during its capture ("${live.prompt}")`;
    else if ([this.clerk, this.prodClerk].some((c) => c !== null && live.publishableKey && live.publishableKey !== c.publishableKey)) why = 'blocked: the page\'s Clerk key changed during its capture';
    else if (check.signedIn === true && live.user === null) why = 'signed out: the page signed out during its capture (no signed-in user after it); not recorded';
    else if (live.user !== null && meta.user !== undefined && live.user !== meta.user) why = `org guard: the signed-in user changed during the capture to ${live.user}, not ${meta.user}`;
    else if (live.org !== check.org) why = `org guard: the active organization changed during the capture to ${live.org ?? 'none (personal)'}, from ${check.org ?? 'none (personal)'}`;
    if (why === null) return;
    drop();
    if (why.startsWith('signed out: unverified')) meta.unverified = (meta.unverified ?? 0) + 1;
    throw new AuthGuardError(`${why} (at ${url})`);
  }

  /**
   * A request of any target, paused at the request stage by the browser-wide Fetch session (D3).
   * It is refused (BlockedByClient) when requestBlock refuses it; anything else continues at once.
   * Redirect hops pause here too, so every hop of a request the route layer never saw is judged.
   * unbounded-ok: runs only from the browser session's Fetch.requestPaused handler, discarded with void;
   * the session never awaits it.
   */
  private async onPausedRequest(e: PausedRequest): Promise<void> {
    const cdp = this.browserCdp;
    try {
      const r = e.request;
      const why = this.requestBlock(r.url, r.method, r.hasPostData ? (r.postData ?? undefined) : null, headerValue(r.headers, 'content-type'));
      if (why !== null) {
        this.countRefused(`${Crawler.refusalClass(why)}: ${requestKey(r.method, r.url)}`);
        await cdp.send('Fetch.failRequest', { requestId: e.requestId, errorReason: 'BlockedByClient' });
        return;
      }
      await cdp.send('Fetch.continueRequest', { requestId: e.requestId });
      this.countEgress(e.request.method, e.request.url);
    } catch {
      // The request, its target or the browser went away while it was paused.
    }
  }

  /** One request that leaves for the network (let go by the browser-wide Fetch session, or sent from Node for the page: routeMutating), by method, host and path pattern (requestKey: no query, ids as :id). */
  private countEgress(method: string, url: string): void {
    if (pathPattern(url) === null) return;
    (['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase()) ? this.egressReads : this.egressWrites).add(requestKey(method, url));
  }

  /**
   * The session's last word on what left the browser and what did not (round-2 review N5): requests
   * the browser-wide Fetch session let go (any target: pages, workers) and the allowed writes the
   * crawler sends for the page from Node (each hop), by method, host and path pattern, writes first;
   * every refusal of the session (stats.blockedRequests: requests, sockets, frames, headers, the page
   * guard's), by why and the same key; and the actions safety.webSocketAllowActions let through. No
   * line carries a query, a fragment or an id (src/crawl/egress-log.ts). The crawler's own reads
   * (robots.txt, the Clerk key) are not counted.
   */
  private egressSummary(): void {
    const writes = this.egressWrites.total;
    const total = writes + this.egressReads.total;
    this.log(`  sent: ${total} requests let out of the browser, ${writes} not GET/HEAD/OPTIONS (by method, host and path; ids as :id, no query):`);
    for (const l of this.egressWrites.lines(EGRESS_LOG_MAX)) this.log(l);
    for (const l of this.egressReads.lines(EGRESS_LOG_MAX)) this.log(l);
    this.log(`  refused: ${this.refused.total} this session (requests, sockets, frames; by why, method, host and path):`);
    for (const l of this.refused.lines(EGRESS_LOG_MAX)) this.log(l);
    if (this.allowedActions.total > 0 || this.cfg.safety.webSocketAllowActions.length > 0) {
      this.log(`  ws: ${this.allowedActions.total} action frame(s) let through by safety.webSocketAllowActions${this.allowedActions.total ? ':' : ''}`);
      for (const l of this.allowedActions.lines(EGRESS_LOG_MAX)) this.log(l);
    }
  }

  /**
   * An allowed non-GET request that is not a navigation (fetch, XHR). Sent once, here, without
   * following redirects; each hop is checked by hopBlock and followed here as the browser would
   * (307/308 re-send the request, 301/302/303 become a GET), and the browser gets the final
   * response, so it never follows a hop itself.
   * unbounded-ok: runs only inside the context.route handler (Playwright runs it; the session never awaits it); each request has the navigation timeout.
   */
  private async routeMutating(route: Route, url: string, startOrigin: string): Promise<void> {
    let walker: APIRequestContext | null = null;
    try {
      const timeout = this.cfg.politeness.navigationTimeoutMs;
      const method = route.request().method();
      const body = bodyText(route.request());
      const contentType = route.request().headers()['content-type'];
      this.countEgress(method, url);
      let res = await route.fetch({ maxRedirects: 0, timeout });
      let hopUrl = url;
      let resend = true;
      for (let hop = 0; res.status() >= 300 && res.status() < 400; hop++) {
        const loc = res.headers()['location'];
        if (!loc) break;
        let next: string;
        try {
          next = new URL(loc, hopUrl).href;
        } catch {
          break;
        }
        const status = res.status();
        resend &&= status === 307 || status === 308;
        const blocked = hop >= ROBOTS_MAX_REDIRECTS
          ? `more than ${ROBOTS_MAX_REDIRECTS} redirects`
          : this.hopBlock(next, startOrigin, status, resend, resend ? { method, body, contentType } : undefined);
        if (blocked !== null) {
          await res.dispose().catch(() => {});
          return await this.blockedHopAbort(route, url, next, blocked);
        }
        if (!/^https?:$/.test(new URL(next).protocol)) break;
        await res.dispose().catch(() => {});
        this.countEgress(resend ? method : 'GET', next);
        if (resend) {
          res = await route.fetch({ url: next, maxRedirects: 0, timeout });
        } else {
          walker ??= await this.newWalker();
          res = await walker.get(next, { maxRedirects: 0, timeout });
        }
        hopUrl = next;
      }
      return await route.fulfill({ response: res });
    } catch {
      await route.abort('failed').catch(() => {});
    } finally {
      await walker?.dispose().catch(() => {});
    }
  }

  private async initRoot(): Promise<void> {
    this.graph = { snapshot: this.newSnapshot(), states: [], edges: [] };
    this.runDir = ensurePrivateDir(confine(crawlRunsRoot(this.cfg), this.graph.snapshot.id));
    this.log(`snapshot ${this.graph.snapshot.id}`);
    this.opts.onRunDir?.(this.graph.snapshot.id, this.runDir);
    await this.root();
  }

  /**
   * Loads robots.txt, then records the start page as the root state. A start URL robots.txt
   * disallows leaves a zero-state snapshot, status interrupted: a resume checks again (D11).
   */
  private async root(): Promise<void> {
    const stop = (await this.loadRobots()) ?? (await this.loadClerk());
    if (stop) {
      this.stopFor(stop);
      this.checkpoint();
      return;
    }
    let why = this.robotsBlock(this.cfg.startUrl);
    if (why === null) {
      this.redirectBlocked.clear();
      this.navBlocked.clear();
      try {
        await this.goto(this.cfg.startUrl);
      } catch (e) {
        // The start URL redirects into a disallowed path, or to a hop safety refuses: the
        // interceptor aborted it.
        const r = [...this.redirectBlocked.values()][0];
        const b = [...this.navBlocked.values()][0];
        const doc = this.nonHtmlNavs[0];
        if (doc !== undefined && !r && !b && isBlockedNavigation(e)) {
          // F11: the start URL is a document that is not HTML: there is no page of the app to start from.
          this.graph.snapshot.status = 'interrupted';
          this.graph.snapshot.stopReason = `blocked: the start URL is not an HTML document (${doc.type})`;
          this.log(`  ! ${this.graph.snapshot.stopReason}`);
          this.checkpoint();
          return;
        }
        if ((!r && !b) || !isBlockedNavigation(e)) throw e;
        if (!r) {
          this.graph.snapshot.status = 'interrupted';
          this.graph.snapshot.stopReason = `blocked: start URL redirect refused (redirect to ${b.location}: ${b.reason})`;
          this.log(`  ! ${this.graph.snapshot.stopReason}`);
          this.checkpoint();
          return;
        }
        why = r.reason;
      }
    }
    if (why === null) {
      const raw = await this.settle({ quality: true });
      // The start URL may redirect: robots.txt is checked where it landed too.
      why = this.robotsBlock(raw.url);
      if (why === null) {
        const version = await this.detectAppVersion();
        if (!this.graph.snapshot.appVersion) this.graph.snapshot.appVersion = version;
        // t-044: the start page's version is this session's reference, or is compared with the one the
        // run queue admitted the session on.
        const v = version === null ? 'ok' : this.compareVersion(version, 'session-start', raw.url);
        if (v === 'stop') {
          this.checkpoint();
          return;
        }
        const root = await this.addState(raw, 0, null, null, raw.url);
        if (version !== null && version === this.versionBaseline) this.versionConfirmedStates = this.graph.states.length;
        this.frontier.push(root.id, root.depth, root.route);
      }
    }
    if (why !== null) {
      this.graph.snapshot.status = 'interrupted';
      this.graph.snapshot.stopReason = `robots: start URL disallowed (${why})`;
      this.log(`  ! ${this.graph.snapshot.stopReason}`);
    }
    this.checkpoint();
  }

  /**
   * robots.txt for the start origin and every safety.allowedOrigins entry, before the first goto.
   * 2xx and 4xx (but 429) answers are kept in <runDir>/robots.json and reused on resume for up to
   * 24 hours; an older entry, a 429, a 5xx or an unreachable file is asked again. Fills
   * Snapshot.robots for the start origin and raises the action delay by Crawl-delay. With
   * respectRobots false nothing is fetched (a reasoned opt-out). Returns a stop reason when a
   * Crawl-delay is above ROBOTS_MAX_CRAWL_DELAY_SEC (it is never shortened), else null.
   */
  private async loadRobots(): Promise<string | null> {
    const s = this.graph.snapshot;
    if (!this.cfg.safety.respectRobots) {
      s.robots = { fetched: false, status: null, optOut: true, optOutReason: this.cfg.safety.robotsOptOutReason, crawlDelaySec: null, disallowedHits: 0 };
      return null;
    }
    const file = join(this.runDir, 'robots.json');
    let cached: Record<string, CachedRobots> = {};
    try {
      if (existsSync(file)) cached = JSON.parse(readFileSync(file, 'utf8')) as Record<string, CachedRobots>;
    } catch {
      cached = {}; // unreadable cache: fetch again
    }
    const start = new URL(this.cfg.startUrl).origin;
    const origins = [...new Set([start, ...this.cfg.safety.allowedOrigins.map((o) => new URL(o).origin)])];
    /** Why a resumed session cannot go on: a policy it needs cannot be read for now. */
    let unavailable: string | null = null;
    for (const origin of origins) {
      const c = cached[origin];
      const fresh = !!c && typeof c.fetchedAt === 'number' && this.now() - c.fetchedAt < ROBOTS_CACHE_MAX_AGE_MS;
      const readable = !!c && c.status !== null && c.status !== 429 && ((c.status >= 200 && c.status < 300) || (c.status >= 400 && c.status < 500));
      const reusable = fresh && readable;
      let policy: CachedRobots;
      if (c && reusable) {
        policy = c;
      } else {
        // D4: the crawl's first request waits for the pause like every other.
        await this.politePause();
        policy = { ...(await fetchRobots(origin, { userAgent: this.cfg.userAgentSuffix })), fetchedAt: this.now() };
      }
      // Review round 2 (N1): a resumed snapshot never judges its pending URLs by a disallow-all that
      // only says "not readable now" (they would be recorded as refused and the frontier emptied). That
      // holds for the start origin, and for another one whose policy the snapshot could read before.
      const lost = policy.transient === true && this.graph.states.length > 0 && (origin === start || readable);
      if (lost) unavailable ??= `robots unavailable: ${origin}: ${policy.reason} (resume to continue)`;
      // The last readable answer stays in the cache (it is stale: fetched again next time).
      if (!(lost && readable)) cached[origin] = policy;
      this.robots.set(origin, policy);
      this.robotsVerdicts.clear();
      this.log(`robots ${origin}: ${policy.reason}${reusable ? ' (cached)' : ''}`);
    }
    writeFileAtomic(file, JSON.stringify(cached, null, 2));
    const delays = [...this.robots.values()].map((p) => p.crawlDelaySec).filter((d): d is number => d !== null);
    const delay = delays.length ? Math.max(...delays) : null;
    const own = this.robots.get(start)!;
    s.robots = {
      fetched: true, status: own.status, optOut: false, optOutReason: null, crawlDelaySec: own.crawlDelaySec,
      disallowedHits: s.robots?.disallowedHits ?? 0,
    };
    if (unavailable !== null) return unavailable;
    if (delay !== null && delay > ROBOTS_MAX_CRAWL_DELAY_SEC) return `robots: Crawl-delay ${delay}s exceeds cap ${ROBOTS_MAX_CRAWL_DELAY_SEC}s`;
    this.delayMs = effectiveActionDelayMs(this.cfg.politeness.actionDelayMs, delay);
    return null;
  }

  /**
   * Why robots.txt disallows `url`, or null when it may be crawled. Only allowed origins are
   * checked: off-origin pages are never crawled anyway. An allowed origin without a policy is
   * disallowed (fail closed).
   */
  private robotsBlock(url: string): string | null {
    if (!this.cfg.safety.respectRobots || !this.safety.isAllowedUrl(url)) return null;
    const key = stripHash(url);
    const known = this.robotsVerdicts.get(key);
    if (known !== undefined) return known;
    const policy = this.robots.get(new URL(url).origin);
    if (!policy) return 'robots.txt not loaded for this origin';
    const v = robotsVerdict(policy, url);
    const why = v.allowed ? null : v.reason;
    if (this.robotsVerdicts.size >= 100_000) this.robotsVerdicts.clear();
    this.robotsVerdicts.set(key, why);
    return why;
  }

  /**
   * After an action: a main-frame navigation the interceptor aborted for robots.txt (its URL, or a
   * redirect hop of it, is disallowed), or a page URL
   * robots.txt disallows (a soft navigation: pushState or client routing sends no navigation
   * request), becomes a robots blocked edge. Returns which one, or null.
   */
  private robotsHit(st: State, action: ActionRef, label: string): 'aborted-navigation' | 'redirect' | 'soft-navigation' | 'blocked-redirect' | null {
    const aborted = this.abortedNavs[0];
    const blocked = aborted !== undefined ? this.navBlocked.get(aborted) : undefined;
    if (blocked) {
      // Not robots: a redirect hop safety refuses. Mapped like a blocked outbound request, never followed.
      this.addEdge({ from: st.id, to: null, action, label, activated: false, risk: 'outbound', targetUrl: blocked.location, note: 'blocked:redirect' });
      this.log(`  blocked: ${label} -> ${blocked.location} (${blocked.reason})`);
      return 'blocked-redirect';
    }
    const redirect = aborted !== undefined ? this.redirectBlocked.get(aborted) : undefined;
    const url = this.page.url();
    const kind = redirect ? 'redirect' : aborted !== undefined ? 'aborted-navigation' : this.robotsBlock(url) !== null ? 'soft-navigation' : null;
    if (!kind) return null;
    const targetUrl = redirect?.location ?? aborted ?? url;
    this.addEdge({ from: st.id, to: null, action, label, activated: false, risk: 'robots', targetUrl, note: `robots:${kind}` });
    this.log(`  robots: ${label} -> ${targetUrl} (${kind})`);
    return kind;
  }

  /**
   * F11: the action led to a main-frame document that is not HTML (nonHtmlNavs): an edge the way a link
   * off the app is recorded (activated, risk outbound, the document's URL), its note `non-html: <type>
   * <path>`; 'non-html', else null. Once per action: the list is emptied.
   */
  private nonHtmlHit(st: State, action: ActionRef, label: string): 'non-html' | null {
    const doc = this.nonHtmlNavs[0];
    if (doc === undefined) return null;
    this.nonHtmlNavs = [];
    this.addEdge({ from: st.id, to: null, action, label, activated: true, risk: 'outbound', targetUrl: doc.url, note: nonHtmlNote(doc.url, doc.type) });
    this.log(`  ~ ${label} -> ${redactSecrets(doc.url)}: not an HTML document (${doc.type}); not recorded, the session goes on`);
    return 'non-html';
  }

  private loadCheckpoint(resumeDir: string): void {
    const dir = resumeDirFor(this.cfg, resumeDir);
    const file = join(dir, 'checkpoint.json');
    if (!existsSync(file)) throw new Error(`No checkpoint at ${file}`);
    // Decoded from bytes: readFileSync(file, 'utf8') refuses a file over V8's string limit in UTF-8
    // bytes. Its byte size (never fewer than its characters) seeds the size-ceiling guard.
    const bytes = readFileSync(file);
    this.lastCheckpointSize = bytes.length;
    const cp: unknown = JSON.parse(bytes.toString('utf8'));
    // Before anything else: a v1 checkpoint has no frontier to continue the same order from (D10).
    assertResumableCheckpoint(cp, file);
    // One snapshot is crawled in one mode: its budgets and chunk counts mean nothing in another (D10).
    assertCheckpointMode(cp, this.mode, file, this.flowsFirst);
    if (cp.graph.snapshot.viewport.name !== this.vp.name || cp.graph.snapshot.role !== this.cfg.role.name) {
      throw new Error(`Checkpoint is for ${cp.graph.snapshot.role}/${cp.graph.snapshot.viewport.name}, not ${this.cfg.role.name}/${this.vp.name}`);
    }
    // One snapshot is crawled at one size: a checkpoint from another size (a preset that changed, D9) is refused.
    const was = cp.graph.snapshot.viewport;
    const sizeOf = (v: { width: number; height: number; isMobile?: boolean; hasTouch?: boolean }): string => `${v.width}x${v.height}${v.isMobile ? ' mobile' : ''}${v.hasTouch ? ' touch' : ''}`;
    if (sizeOf(was) !== sizeOf(this.vp)) {
      throw new ConfigError(`Checkpoint ${file} was crawled at ${this.vp.name} ${sizeOf(was)}, not ${sizeOf(this.vp)}: resume it at its own size (the crawl-set runner does), or start a new crawl`);
    }
    // D17: one snapshot is one pinned deployment. A config whose pin moved starts a new crawl set.
    const wasPin = cp.graph.snapshot.pin?.url ?? null;
    const nowPin = this.cfg.pin?.url ?? null;
    if (wasPin !== nowPin) {
      throw new ConfigError(`Checkpoint ${file} crawls ${wasPin ? `the pinned deployment ${wasPin}` : 'no pin'}, the config now ${nowPin ? `the pinned deployment ${nowPin}` : 'no pin'}: a pin is one deployment; start a new crawl set for the new one`);
    }
    this.graph = cp.graph;
    // Review round 2 (N1): a state stored without its `screenshot` key (a viewport-height shot that
    // failed after a full-page timeout, before this was fixed) made every session end throw in
    // graph.sqlite, for good. It has no image: null, with a note when it has none.
    for (const st of this.graph.states) {
      if (st.screenshot !== undefined) continue;
      st.screenshot = null;
      st.screenshotNote ??= 'no image: the capture failed (the snapshot was resumed from a checkpoint that stored no screenshot for this state)';
    }
    if (this.cfg.role.signIn) this.graph.snapshot.signIn = this.signInMeta();
    // A stored class outside the four (a hand-edited or damaged checkpoint) takes this viewport's class.
    if (!['desktop', 'tablet', 'mobile', 'custom'].includes(this.graph.snapshot.viewport.class)) this.graph.snapshot.viewport.class = this.vp.class;
    // A snapshot from before crawl sets (crawlSet null) joins the set that resumes it.
    if (this.graph.snapshot.crawlSet == null && this.opts.crawlSet) this.graph.snapshot.crawlSet = this.opts.crawlSet;
    this.graph.snapshot.status = 'running';
    this.graph.snapshot.stopReason = null;
    this.graph.snapshot.budget = { ...this.cfg.budget };
    this.elapsedBefore = this.graph.snapshot.stats.elapsedSec;
    this.hostPausedBefore = this.graph.snapshot.stats.hostPausedSec ?? 0;
    this.screenshotMs = this.graph.snapshot.stats.screenshotSec * 1000;
    this.checkpointMs = this.graph.snapshot.stats.checkpointSec * 1000;
    this.styleMs = (this.graph.snapshot.stats.styleSec ?? 0) * 1000;
    this.auditMs = (this.graph.snapshot.stats.auditSec ?? 0) * 1000;
    // Stored entries keep the parts they were scored with; the rules in force now score what is queued from here on.
    this.frontier = Frontier.fromJSON(cp.frontier, this.frontierOptions());
    this.sigParts = cp.sigParts;
    this.statesAtSessionStart = this.graph.states.length;
    // t-044: the states of earlier sessions were checked by those sessions (and the run queue between chunks).
    this.versionConfirmedStates = this.versionCheckedStates = this.graph.states.length;
    // A manual resume (no version from the run queue) takes the version the last session recorded on,
    // CheckpointV2.appVersion, which is always read from the pages (src/crawl/app-version.ts). The start
    // page is checked first. A checkpoint without one (older, or no page carried a version) seeds the
    // reference from that first start-page reading instead: snapshot.appVersion may be an --app-version
    // label, which is not a version a page reports, and comparing the two would read as a change.
    if (this.opts.expectedAppVersion == null) {
      if (typeof cp.appVersion === 'string' && cp.appVersion.length > 0) this.versionBaseline = cp.appVersion;
      this.versionCheckAtStart = true;
    }
    // t-042: attempts at states that ended in page timeouts carry over.
    for (const [id, n] of Object.entries(cp.timeoutAttempts ?? {})) {
      if (this.frontier.has(id) && Number.isSafeInteger(n) && n > 0) this.timeoutAttempts.set(id, n);
    }
    // This session is the next chunk; completed carries over (the one chunk counter, C9).
    const count = (v: unknown): number => (Number.isSafeInteger(v) && (v as number) >= 0 ? (v as number) : 0);
    this.chunkIndex = count(cp.chunk?.index) + 1;
    this.chunksCompleted = count(cp.chunk?.completed);
    this.runDir = dir;
    // Every earlier suggestion stays, with its firstSeenAt and evidence: entries are never removed.
    if (this.suggestions !== null) this.loadSuggestions();
    if (this.qualityFacts !== null) this.loadQualityFacts();
    for (const s of this.graph.states) {
      this.states.set(s.id, s);
      this.routeCounts.set(s.route, (this.routeCounts.get(s.route) ?? 0) + 1);
    }
    for (const e of this.graph.edges) {
      this.edgeKeys.add(this.edgeKey(e));
      // The stored depths are already relaxed: only the adjacency is rebuilt.
      if (isTraversable(e)) addTraversable(this.adj, e.from, e.to!);
    }
    // Like configHash, measureConfigHash keeps its first-run value on resume; a changed measure config
    // is warned about, as the crawl-set runner warns about a changed configHash. The goal hits are in
    // memory only: rebuilt from the stored states, in discovery order, under the config in force now.
    // CheckpointV2.configHash is the config of the session that wrote it, so a change is warned
    // about once, by the first session that runs under it; later chunks under the same config are quiet.
    const changed = this.cfgHash !== cp.configHash;
    if (changed) {
      this.log(`warning: config changed since checkpoint (configHash ${String(cp.configHash).slice(0, 12)} -> ${this.cfgHash.slice(0, 12)}); the snapshot keeps its first-run hash`);
    }
    // CheckpointV2.measureConfigHash (crawl-mode-full) is the measure config of the session that wrote
    // the checkpoint, so a changed measure config is warned about once, like configHash, whatever
    // else changes in later chunks. A checkpoint written before that field compares with the
    // snapshot's first-run hash, and only when configHash changed (the measure config is part of it).
    const mcHash = this.cfg.measureConfig ? hashMeasureConfig(this.cfg.measureConfig) : null;
    const firstRun = this.graph.snapshot.measureConfigHash ?? null;
    const hasOwn = Object.hasOwn(cp, 'measureConfigHash');
    const before = hasOwn ? cp.measureConfigHash ?? null : firstRun;
    if ((hasOwn || changed) && mcHash !== before) {
      const short = (h: string | null): string => (h === null ? 'none' : h.slice(0, 12));
      this.log(`warning: the measure config changed since snapshot ${this.graph.snapshot.id} was checkpointed (measureConfigHash ${short(before)} -> ${short(mcHash)}); the snapshot keeps its first-run hash`);
    }
    for (const s of this.graph.states) this.recordGoals(s.id, matchablePageFromState(s));
    this.exploredTotal = this.graph.states.filter((s) => s.explored).length;
    this.live.rebuild(this.graph.states);
    if (this.walk !== null) {
      // Walkthroughs, plateau progress and the phase continue where the checkpoint left them; the
      // best-so-far scores are rebuilt from the states in discovery order. Nothing is re-scored here:
      // stored entries keep their parts (and a cut-short head its raised priority).
      this.walk.restore(cp.walkthroughs, cp.flowProgress, this.graph.states);
      if (this.flowsFirst) this.phase = cp.phase === 'full' ? 'full' : 'flows';
    }
    // The overlay (target-overlay-cli) is not part of configHash: determinism is per (configHash,
    // overlayHash). One that changed between sessions re-scores the restored frontier here, once:
    // the next checkpoint records the new hash, so later chunks under the same overlay are quiet.
    const cpOv = typeof cp.overlayHash === 'string' ? cp.overlayHash : null;
    // The checkpoint's head was cut short when keepAtHead raised it (its priority is above its parts'
    // sum) or when it had begun queueing states (a state's parent is the unexplored head): it is pinned.
    const head = this.frontier.peek();
    if (head && (head.priority > priorityOf(head.parts) || this.graph.states.some((s) => s.parent === head.stateId))) {
      this.cutShortHead = head.stateId;
    }
    if (cpOv !== this.ovHash) {
      this.rescoreOverlay();
      const short = (h: string | null): string => (h === null ? 'none' : h.slice(0, 12));
      this.log(`overlay changed since checkpoint: rescored ${this.frontier.size} entries (overlayHash ${short(cpOv)} -> ${short(this.ovHash)})`);
    }
    this.log(`resuming ${this.graph.snapshot.id}: ${this.states.size} states, ${this.frontier.size} queued, ${Math.round(this.elapsedBefore)}s used`);
  }

  private checkpoint(): void {
    // D10 part 5: the overlay is re-read at every checkpoint; a changed hash re-scores the frontier
    // before it is written, so the checkpoint holds the new order and the new overlayHash.
    this.refreshOverlay();
    this.stats.elapsedSec = Math.round(this.elapsedSec());
    // A-1: written only once the process was ever paused (older snapshots and most crawls have none).
    const hostPaused = Math.round(this.hostPausedBefore + this.hostPausedMs / 1000);
    if (hostPaused > 0) this.stats.hostPausedSec = hostPaused;
    // Serialising and writing the whole graph grows with the crawl (R3), so it is timed. A write's
    // own time shows from the next checkpoint on, and in graph.json.
    const t0 = performance.now();
    // Final review of t-042 (F2): only confirmed attempts are written. One still unconfirmed (no page
    // has loaded since its last timeout) may be an outage's: a session that ends now, for whatever
    // reason, must not hand it to the next one, which would take it as confirmed.
    const confirmed = [...this.timeoutAttempts.keys()].map((id) => [id, this.confirmedAttempts(id)] as const).filter(([, n]) => n > 0);
    // checkpointVersion is the first key: readers sniff the first bytes of the file (src/read/sets.ts).
    const cp: CheckpointV2 = {
      checkpointVersion: CHECKPOINT_VERSION,
      graph: this.graph,
      sigParts: this.sigParts,
      frontier: this.frontier.toJSON(),
      // phase and walkthroughs: crawl-mode-flows. overlayHash: the overlay in force (target-overlay-cli).
      mode: this.mode,
      phase: this.phase,
      configHash: this.cfgHash,
      measureConfigHash: this.mcHash,
      overlayHash: this.ovHash,
      chunk: {
        // Chunks are counted in full mode only; bounded and flows keep 0 (not chunked work).
        index: this.boundedCaps ? 0 : this.chunkIndex, completed: this.boundedCaps ? 0 : this.chunksCompleted, startedAt: this.sessionStartedAt,
        usage: { timeSec: toSec((this.elapsedSec() - this.elapsedBefore) * 1000), newStates: this.graph.states.length - this.statesAtSessionStart },
      },
      walkthroughs: this.walk?.walkthroughs() ?? null,
      // Additive (crawl-mode-flows): only crawls that walk flows write their plateau progress.
      ...(this.walk !== null ? { flowProgress: this.walk.progressList() } : {}),
      // Additive (t-042, t-044): confirmed attempts that ended in a page timeout, per state still queued;
      // the app version this session records on (a manual resume's reference).
      ...(confirmed.length > 0 ? { timeoutAttempts: Object.fromEntries(confirmed) } : {}),
      ...(this.versionBaseline !== null ? { appVersion: this.versionBaseline } : {}),
      // totals is the LAST key (checkpointVersion the first): a reader can find it by scanning the
      // file's tail (crawl-run-queue) without parsing the graph.
      totals: { states: this.graph.states.length, timeSec: this.stats.elapsedSec },
    };
    // Size ceiling: a string over the limit is never written (nor thrown out of the crawl). The
    // previous checkpoint.json stays, and the crawl stops at the next safe point (sizeCeiling()).
    // Encoded once: the bytes written are the bytes measured.
    let enc: { bytes: Buffer; size: number } | null = null;
    try {
      enc = encodeJsonWithin(cp, this.stringLimit, 'checkpoint.json');
    } catch (e) {
      if (!(e instanceof JsonSizeError)) throw e;
      if (!this.sizeCapped) this.log(`  ! ${e.message}: kept the previous checkpoint.json; stopping (size-ceiling)`);
      this.sizeCapped = true;
    }
    if (enc !== null) {
      writeFileAtomic(join(this.runDir, 'checkpoint.json'), enc.bytes);
      this.lastCheckpointSize = enc.size;
    }
    this.writeQualityFacts();
    this.checkpointMs += performance.now() - t0;
    this.stats.checkpointSec = toSec(this.checkpointMs);
  }

  /**
   * D16 (review finding 1): checks against states, in the snapshot (orgGuard.statesChecked,
   * statesUnchecked, states) and the log. In a guarded crawl every state is recorded with a check
   * except the pages on role.signIn.noClerkPaths; states from before the guard existed count unchecked.
   */
  private guardSummary(): void {
    if (this.authGuard() === null) return;
    const guard = this.authGuard()!;
    const og = (this.graph.snapshot.orgGuard ??= { expectOrgId: guard.g.expectOrgId, forbiddenOrgIds: guard.g.forbiddenOrgIds, seen: [], checks: 0 });
    const states = this.graph.states.length;
    const checked = this.graph.states.filter((st) => st.authCheck?.checked === true).length;
    og.statesChecked = checked;
    og.statesUnchecked = states - checked;
    og.states = states;
    this.log(`  auth guard: ${og.checks} checks this snapshot; ${checked} of ${states} states recorded with a check${states - checked > 0 ? `, ${states - checked} without (${og.noClerk ?? 0} pages on role.signIn.noClerkPaths; the rest from before the guard)` : ''}${og.afterCapture ? `; ${og.afterCapture} read again after the capture` : ''}${og.afterCaptureNoPage ? `; ${og.afterCaptureNoPage} without an image and a page to read after a page timeout` : ''}${og.unverified ? `; ${og.unverified} page(s) could not be verified` : ''}`);
  }

  private finish(): void {
    const s = this.graph.snapshot;
    // Mode "ticket": another organization was named, whatever else ended the session: that is its end.
    if (this.orgBreach !== null) {
      this.stopRequested = true;
      s.status = 'interrupted';
      s.stopReason = this.stopNote = this.orgBreach;
    }
    if (s.status === 'running') {
      if (this.stopRequested) {
        s.status = 'interrupted';
        s.stopReason = this.stopNote;
      } else if (this.flowsDone) {
        // Flows mode reached its goal: every declared flow was reached.
        s.status = 'complete';
        s.stopReason = `every declared flow reached${this.frontier.size > 0 ? `; ${this.frontier.size} states left unexplored` : ''}`;
      } else if (this.frontier.size > 0) {
        s.status = 'budget-exhausted';
        s.stopReason ??= `${this.frontier.size} states left unexplored`;
      } else if (this.mode === 'full') {
        // Full mode: an empty frontier is complete (D10). Caps that still apply (perRouteCap,
        // maxActionsPerState) show per state and in stats.budgetSkips.
        s.status = 'complete';
      } else if (s.stats.budgetSkips > 0 || this.graph.states.some((st) => st.actionsCapped > 0)) {
        // Everything queued was explored, but caps kept some states/actions out of the graph.
        s.status = 'budget-exhausted';
        s.stopReason ??= `caps hit: ${s.stats.budgetSkips} new states skipped, ${this.graph.states.reduce((n, st) => n + st.actionsCapped, 0)} actions capped`;
      } else {
        s.status = 'complete';
      }
    }
    if (s.status !== 'interrupted') s.finishedAt = new Date().toISOString();
    // The one chunk counter (C9): a finished session counts once. It finished when it ended by the
    // session limit or the chunk state cap, or ran out of work or budget; a stop request, a stopFor
    // (robots) or an error (which never reaches finish()) does not count. Nor does a session that did
    // no work: no state explored and none added (a resume that found an overall cap already reached,
    // or a host overloaded until the session limit).
    const worked = this.exploredThisSession > 0 || this.graph.states.length > this.statesAtSessionStart;
    const finished = worked && (s.status === 'complete' || s.status === 'budget-exhausted' || (this.sessionEnded && !this.stoppedEarly));
    if (finished && !this.chunkCounted) {
      this.chunkCounted = true;
      this.chunksCompleted++;
    }
    if (this.walk !== null) {
      // A finished crawl reports every unreached flow not-found (R7: never silently dropped); an
      // interrupted one keeps them pending, the explores so far recorded.
      if (s.status === 'complete' || s.status === 'budget-exhausted') this.walk.markNotFound(this.exploredTotal);
      else this.walk.touch(this.exploredTotal);
      this.walk.reconcileFeatures(deriveFeatures(this.graph, null).features);
    }
    this.guardSummary();
    this.egressSummary();
    this.finishSuggestions();
    this.checkpoint();
    try {
      const g = writeGraphJson(this.graph, join(this.runDir, 'graph.json'), this.stringLimit);
      if (!g.pretty) this.log(`  graph.json written as compact JSON: pretty-printed it would pass the string limit (${this.stringLimit} characters or UTF-8 bytes)`);
    } catch (e) {
      // Only after checkpoint() refused a write: compact graph.json is smaller than the checkpoint.
      if (!(e instanceof JsonSizeError)) throw e;
      this.log(`  ! ${e.message}: kept the previous graph.json`);
    }
    writeGraphSqlite(this.graph, join(this.runDir, 'graph.sqlite'));
    this.writeArtifacts();
    // Review F5: what an operator needs to know after a long run, without querying the graph.
    this.log(`  captures: ${captureSummary(this.graph, { screenshots: this.cfg.screenshots.enabled, pausedSec: this.pausedMs / 1000, hostPausedSec: this.hostPausedMs / 1000 })}`);
    this.log(`done: ${s.status}${s.stopReason ? ` (${s.stopReason})` : ''}; ${this.graph.states.length} states, ${this.graph.edges.length} edges -> ${this.runDir}`);
  }

  /**
   * The sibling artifacts every finish writes (C7): walkthroughs.json when this crawl walks flows,
   * then features.json from graph.json (Feature.flows from those walkthroughs). A failure is logged
   * and never fails the crawl: `ariadne features <run-dir>` derives features.json again.
   */
  private writeArtifacts(): void {
    const walks = this.walk?.walkthroughs() ?? null;
    try {
      if (walks !== null) writeWalkthroughs(this.runDir, this.graph.snapshot.id, walks);
      writeFeatures(this.runDir, { walkthroughs: walks });
    } catch (e) {
      this.log(`warning: features.json/walkthroughs.json not written: ${(e as Error).message}`);
    }
  }

  // ---------- result goals (flow-result-goal) ----------

  /** True while result goals are probed (after the crawl): only a stop request cuts a pause or a step. */
  private probing = false;
  /** Polite pauses taken during the flow being probed, in ms: left out of timeToResultMs. */
  private probePauseMs = 0;
  /** Refusals counted (countRefused) since the final action was pressed, or null when no probe waits. */
  private probeRefusals: string[] | null = null;

  /**
   * flow-result-goal: after a crawl session that ended by itself, by the session limit or by the
   * chunk state cap (PANT-4393: the kit's pass.sh always passes --session-limit; not a stop request,
   * a stopFor, an abandoned session or another organization), each measure.flows entry with `goal.result` is replayed on the crawled graph (flowRoute: the path
   * the digest measures), its finalAction pressed through every safety layer the crawl uses, and its
   * result signal awaited (probeFlow). The outcomes go to <runDir>/results.json, which the digest,
   * `ariadne measure` and the chart read. Nothing is added to the graph. A failure is logged and never
   * fails the crawl: the digest then reports those flows not-probed.
   */
  private async probeResults(): Promise<void> {
    const flows = this.cfg.measure.flows.filter((f) => resultGoalOf(f) !== null);
    if (flows.length === 0 || !this.graph || this.graph.states.length === 0) return;
    // stoppedEarly, not stopRequested: the session's own end (endSession: the session limit, the chunk
    // state cap) sets stopRequested alone, and the graph it leaves is what the probe replays.
    if (this.stoppedEarly || this.abandon || this.orgBreach !== null || this.graph.snapshot.status !== 'running') {
      const why = this.orgBreach ?? (this.stoppedEarly ? this.stopNote : this.abandon ? 'the session was abandoned' : `the snapshot is ${this.graph.snapshot.status}: ${this.graph.snapshot.stopReason ?? 'no reason recorded'}`);
      this.log(`result goals: ${flows.length} flow(s) not probed (${why})`);
      return;
    }
    if (this.sessionEnded) this.log(`result goals: the session ended (${this.stopNote}); the flows are probed on the graph it left`);
    this.log(`result goals: probing ${flows.length} flow(s)`);
    this.probing = true;
    this.stopCuts = 'request';
    const out: ResultOutcome[] = [];
    try {
      if (!this.contextUp()) return;
      if (this.cutMidStep || this.page.isClosed()) {
        if (!(await this.endPage())) return;
        this.cutMidStep = false;
      }
      for (const f of flows) {
        if (this.stoppedEarly) break;
        let o: ResultOutcome;
        try {
          o = await this.probeFlow(f, resultGoalOf(f)!);
        } catch (e) {
          if (e instanceof PauseInterrupted) break;
          o = this.resultOutcome(f, 'not-reached', { reason: `the probe failed: ${brief((e as Error)?.message ?? String(e), 300)}` });
          if (!this.contextUp()) {
            out.push(o);
            break;
          }
          if (e instanceof PageStepError && !(await this.endPage())) {
            out.push(o);
            break;
          }
        } finally {
          this.probeRefusals = null;
        }
        out.push(o);
        this.log(`  result "${f.name}": ${o.status}${o.signal ? ` (${o.signal}${o.detail ? `: ${o.detail}` : ''})` : ''}; ${o.steps} steps${o.resultMs !== null ? `, ${o.resultMs} ms after the press, ${o.timeToResultMs} ms from the start` : ''}${o.reason ? `; ${o.reason}` : ''}`);
      }
    } catch (e) {
      if (!(e instanceof PauseInterrupted)) this.log(`  ! result goals: the probe stopped (${brief((e as Error)?.message ?? String(e), 300)})`);
    } finally {
      this.probing = false;
      this.stopCuts = 'all';
    }
    const file: ResultsFile = { resultsVersion: RESULTS_VERSION, snapshotId: this.graph.snapshot.id, probedAt: new Date().toISOString(), flows: out };
    try {
      writePrivateAtomic(join(this.runDir, RESULTS_FILE), JSON.stringify(file, null, 2));
    } catch (e) {
      this.log(`  ! ${RESULTS_FILE} not written: ${(e as Error).message}`);
    }
  }

  private resultOutcome(f: FlowSpec, status: ResultOutcome['status'], o: Partial<ResultOutcome> = {}): ResultOutcome {
    return {
      name: f.name, specHash: resultSpecHash(f), status, signal: null, detail: null, reason: null, steps: 0, routeSteps: 0, pressed: null,
      resultMs: null, timeToResultMs: null, blockedRequests: [], ...o,
    };
  }

  /** One flow of probeResults: replay the route, press the final action, wait for the result. */
  private async probeFlow(f: FlowSpec, goal: ResultGoal): Promise<ResultOutcome> {
    const route = flowRoute(this.graph, f);
    if ('error' in route) return this.resultOutcome(f, 'not-reached', { reason: route.error });
    const start = this.states.get(route.start);
    if (!start) return this.resultOutcome(f, 'not-reached', { reason: `start state ${route.start} is not in this session's graph` });
    this.probePauseMs = 0;
    const t0 = performance.now();
    let raw = await this.reach(start);
    if (!raw) return this.resultOutcome(f, 'not-reached', { reason: `the start state ${start.id} could not be loaded` });
    let at = start;
    for (const [i, e] of route.path.entries()) {
      const fail = (why: string) => this.resultOutcome(f, 'not-reached', { steps: i, routeSteps: i, reason: `step ${i + 1} (${e.label}) ${why}` });
      if (!(await this.perform(e.action, at, true))) return fail(`failed: ${this.lastError}`);
      raw = await this.settle({ afterAction: true });
      const next = e.to ? this.states.get(e.to) : undefined;
      if (!next || !this.isOn(next, raw)) return fail(`did not lead to ${e.to}`);
      at = next;
    }
    const routeSteps = route.path.length;
    let pressed: string | null = null;
    let found: FoundControl | null = null;
    if (f.finalAction) {
      const re = new RegExp(f.finalAction, 'i');
      const pick = raw.controls.find((c) => !c.disabled && c.visibility !== 'hidden' && (re.test(actionLabel({ type: 'click', controlKey: c.key, value: null }, c)) || re.test(c.name)));
      if (!pick) return this.resultOutcome(f, 'final-action-not-found', { steps: routeSteps, routeSteps, reason: `no visible, enabled control on ${at.id} (${at.route}) matches /${f.finalAction}/` });
      const live = toControl(pick, this.safety);
      pressed = actionLabel({ type: 'click', controlKey: live.key, value: null }, live);
      const refuse = (why: string) => this.resultOutcome(f, 'blocked-by-safety', { steps: routeSteps, routeSteps, pressed: null, reason: `${pressed} was not pressed: ${why}` });
      if (live.risk) return refuse(`it is risky (${live.risk}: ${live.riskReason}); safety.allowPatterns can allow it`);
      if (live.href && !live.href.startsWith('javascript:') && stripHash(live.href) !== stripHash(raw.url)) {
        const pattern = this.excludedBy(live.href);
        if (pattern !== null) return refuse(`it leads to an excluded route (excludeRoutes /${pattern}/)`);
        if (this.robotsBlock(live.href) !== null) return refuse('robots.txt disallows where it leads');
      }
      await this.politePause();
      found = await this.findControl(pick.key, pick.css, pick.href);
      if (!found) return this.resultOutcome(f, 'final-action-not-found', { steps: routeSteps, routeSteps, reason: `${pressed} was gone when it was to be pressed` });
    }
    // The baseline: what is on the page before the press does not count as the result (no press:
    // everything counts, the result may already be there).
    const mode = found ? 'install' : 'fresh';
    const base = { roleCount: 0, hash: null as string | null };
    try {
      await this.installResultWatch(goal, mode);
      if (found) {
        base.roleCount = goal.role ? await this.roleCount(goal) : 0;
        base.hash = hashOf(this.pageUrl());
      }
    } catch (e) {
      if (found) await this.release(found.el);
      throw e;
    }
    this.probeRefusals = [];
    const tPress = performance.now();
    if (found) {
      const el = found.el;
      try {
        await this.bounded('action', () => el.scrollIntoViewIfNeeded({ timeout: 3000 }), this.ownTimeoutStepMs(3000)).catch((e: unknown) => {
          if (e instanceof PauseInterrupted || e instanceof PageStepError) throw e;
        });
        await this.bounded('action', () => el.click({ timeout: 5000 }), this.ownTimeoutStepMs(5000));
      } catch (e) {
        if (e instanceof PauseInterrupted || e instanceof PageStepError) throw e;
        return this.resultOutcome(f, 'final-action-not-found', { steps: routeSteps, routeSteps, reason: `${pressed} could not be pressed: ${brief((e as Error).message, 200)}` });
      } finally {
        await this.release(el);
      }
    }
    const steps = routeSteps + (found ? 1 : 0);
    const timeout = goal.timeoutMs ?? RESULT_TIMEOUT_MS;
    const blocked = () => (this.probeRefusals ?? []).filter(isBlockedWrite);
    for (;;) {
      const hit = await this.checkResult(goal, base);
      const tHit = performance.now();
      const writes = blocked();
      if (writes.length > 0) {
        return this.resultOutcome(f, 'blocked-by-safety', {
          steps, routeSteps, pressed, blockedRequests: [...(this.probeRefusals ?? [])],
          reason: `${found ? 'the press' : 'the goal screen'} sent a write that safety.blockMutatingRequests refused (${writes.slice(0, 3).join('; ')}); add it to safety.mutatingAllowPatterns only if it is safe`,
        });
      }
      if (hit) {
        return this.resultOutcome(f, 'reached', {
          steps, routeSteps, pressed, signal: hit.signal, detail: hit.detail === null ? null : brief(hit.detail),
          resultMs: Math.round(tHit - tPress), timeToResultMs: Math.max(0, Math.round(tHit - t0 - this.probePauseMs)),
          blockedRequests: [...(this.probeRefusals ?? [])],
        });
      }
      if (tHit - tPress >= timeout) {
        return this.resultOutcome(f, 'result-timeout', {
          steps, routeSteps, pressed, blockedRequests: [...(this.probeRefusals ?? [])],
          reason: `no result signal within ${timeout} ms${found ? ` of pressing ${pressed}` : ''}`,
        });
      }
      if (!(await interruptibleSleep(RESULT_POLL_MS, () => this.stoppedEarly))) throw new PauseInterrupted();
    }
  }

  private async installResultWatch(goal: ResultGoal, mode: 'install' | 'fresh'): Promise<void> {
    const g = { selector: goal.selector ?? null, text: goal.text ?? null, liveRegion: goal.liveRegion === true, attribute: goal.attribute ?? null };
    await this.bounded('result watch', (p) => p.evaluate(`(${RESULT_WATCH_SRC})(${JSON.stringify({ goal: g, mode })})`));
  }

  private async roleCount(goal: ResultGoal): Promise<number> {
    const role = goal.role as Parameters<Page['getByRole']>[0];
    return await this.bounded('result check', (p) => p.getByRole(role, goal.name ? { name: new RegExp(goal.name, 'i') } : {}).count());
  }

  /**
   * One poll for the result: the in-page watcher (liveRegion, selector, text, attribute), then role
   * and urlHash from here. A page that navigated away from the watcher's document gets a new one with
   * an empty baseline (everything on the new document is new). Null: nothing yet.
   */
  private async checkResult(goal: ResultGoal, base: { roleCount: number; hash: string | null }): Promise<{ signal: ResultSignal; detail: string | null } | null> {
    let r: { installed: boolean; fired: ResultSignal | null; detail: string | null };
    try {
      r = (await this.bounded('result check', (p) => p.evaluate(`(${RESULT_WATCH_SRC})(${JSON.stringify({ goal: null, mode: 'check' })})`))) as typeof r;
    } catch (e) {
      if (e instanceof PauseInterrupted || e instanceof PageStepError || !isPageReloaded(e)) throw e;
      return null;
    }
    if (!r.installed) {
      await this.loadState('domcontentloaded');
      try {
        await this.installResultWatch(goal, 'fresh');
      } catch (e) {
        if (e instanceof PauseInterrupted || e instanceof PageStepError || !isPageReloaded(e)) throw e;
      }
      base.roleCount = 0;
      base.hash = null;
      return null;
    }
    if (r.fired) return { signal: r.fired, detail: r.detail };
    if (goal.role && (await this.roleCount(goal)) > base.roleCount) return { signal: 'role', detail: `${goal.role}${goal.name ? ` /${goal.name}/` : ''}` };
    if (goal.urlHash) {
      const h = hashOf(this.pageUrl());
      if (h !== base.hash && new RegExp(goal.urlHash, 'i').test(h)) return { signal: 'urlHash', detail: h };
    }
    return null;
  }

  // ---------- page helpers ----------

  /**
   * D4: the pause before every action and every navigation. It wakes for a stop request, the
   * session limit and the time limit, and then throws PauseInterrupted: the action is not taken.
   */
  private async politePause(): Promise<void> {
    const t0 = performance.now();
    const done = await interruptibleSleep(this.delayMs, () => this.hardStopDue());
    if (this.probing) this.probePauseMs += performance.now() - t0;
    if (!done) throw new PauseInterrupted();
  }

  /** Refuses a URL robots.txt disallows (RobotsBlockedError) before any pause or request. */
  private async goto(url: string): Promise<void> {
    const why = this.robotsBlock(url);
    if (why !== null) throw new RobotsBlockedError(url, why);
    await this.politePause();
    this.nonHtmlNavs = [];
    await this.bounded('navigation', (p) => p.goto(url, { waitUntil: 'domcontentloaded' }), this.navStepMs);
    this.pageLoaded();
  }

  /** A navigation's step bound: its own timeout plus PAGE_STEP_GRACE_MS. */
  private get navStepMs(): number {
    return this.cfg.politeness.navigationTimeoutMs + PAGE_STEP_GRACE_MS;
  }

  /** A step bound for a call with its own `timeout` (the context default when undefined): that plus PAGE_STEP_GRACE_MS. */
  private ownTimeoutStepMs(timeout?: number): number {
    return (timeout ?? this.cfg.politeness.settleTimeoutMs + 2000) + PAGE_STEP_GRACE_MS;
  }

  /**
   * `quality` (and quality.facts or quality.axe on): the same collect.js pass also runs
   * src/browser/quality.js, and the facts are kept for the returned RawPage (qualityByRaw).
   */
  private async collect(quality = false): Promise<RawPage> {
    if (!quality || !(this.qualityCfg.facts || this.qualityCfg.axe)) {
      const opts = { ignoreSelectors: this.cfg.signature.ignoreSelectors };
      return (await this.bounded('collect', (p) => p.evaluate(`(${COLLECT_SRC})(${JSON.stringify(opts)})`))) as RawPage;
    }
    const opts = { ignoreSelectors: this.cfg.signature.ignoreSelectors, quality: this.qualityOpts() };
    const out = (await this.bounded('collect', (p) => p.evaluate(`(${COLLECT_SRC})(${JSON.stringify(opts)}, (${QUALITY_SRC})())`))) as {
      page: RawPage; facts: StateQualityFacts | null; qualityMs: number; qualityError: boolean;
    };
    const ms = typeof out.qualityMs === 'number' && Number.isFinite(out.qualityMs) ? out.qualityMs : 0;
    this.styleMs += ms;
    this.stats.styleSec = toSec(this.styleMs);
    this.qualityByRaw.set(out.page, { facts: out.facts ?? null, ms, error: out.qualityError === true });
    return out.page;
  }

  /** What the quality pass collects: facts for quality-facts.json (quality.facts), State.styles only with quality.axe (review m4). */
  private qualityOpts(): { facts: boolean; styles: boolean } {
    return { facts: this.qualityCfg.facts, styles: this.qualityCfg.axe };
  }

  private sig(raw: RawPage): { id: string; parts: SignatureParts } {
    const parts = signatureParts(raw, this.cfg.signature);
    return { id: signatureOf(parts), parts };
  }

  /**
   * Wait until the page stops changing: network quiet (bounded) and two consecutive identical
   * signatures. Returns the final collected page. Nothing follows that collect: a new state is
   * captured at once (addState), so its screenshot shows what its boxes describe. The polite delay
   * is in politePause(), before the next action.
   */
  /**
   * `afterAction` (explore only): when the action led to a document that is not HTML (F11), the page is
   * the browser's error page for a document the crawler refused itself: returned without the auth
   * guard's verdict, and explore records nothing of it (nonHtmlHit).
   */
  private async settle(opts: { afterAction?: boolean; quality?: boolean } = {}): Promise<RawPage> {
    const deadline = this.now() + this.cfg.politeness.settleTimeoutMs;
    await this.loadState('domcontentloaded');
    await this.loadState('networkidle', this.cfg.politeness.settleTimeoutMs);
    // quality (a settle whose page may become a new state): the collect that can be returned carries
    // the quality pass. The first collect only does when no second one is due (the deadline is near).
    const quality = opts.quality === true && (this.qualityCfg.facts || this.qualityCfg.axe);
    let raw = await this.collectSafe(quality && this.now() + 250 >= deadline);
    let last = this.sig(raw).id;
    while (this.now() < deadline) {
      await sleep(250);
      const next = await this.collectSafe(quality);
      const id = this.sig(next).id;
      raw = next;
      if (id === last) break;
      last = id;
    }
    if (opts.afterAction && this.nonHtmlNavs.length > 0) return raw;
    // D16: the live Clerk state, before the caller records anything of this page.
    await this.checkClerk(raw);
    return raw;
  }

  private async collectSafe(quality = false): Promise<RawPage> {
    for (let i = 0; i < 3; i++) {
      try {
        return await this.collect(quality);
      } catch (e) {
        // A dead or stuck page, or a stop, is not retried here (dead-page triage).
        if (e instanceof PauseInterrupted || e instanceof PageStepError) throw e;
        // Execution context destroyed by a navigation: wait and retry.
        await this.loadState('domcontentloaded');
        await sleep(300);
      }
    }
    return await this.collect(quality);
  }

  /**
   * page.waitForLoadState, bounded, its own failure ignored as before (a load state that never comes
   * is not an error). A dead page and a stop are passed on.
   */
  private async loadState(state: 'domcontentloaded' | 'load' | 'networkidle', timeout?: number, page: Page = this.page): Promise<void> {
    try {
      await this.bounded('load wait', (p) => p.waitForLoadState(state, timeout === undefined ? undefined : { timeout }), this.ownTimeoutStepMs(timeout), page);
    } catch (e) {
      if (e instanceof PauseInterrupted || (e instanceof PageStepError && e.why !== 'stuck')) throw e;
    }
  }

  /** The app version the current page reports (APP_VERSION_SCRIPT, shared with the run queue's probe), or null. Read-only. */
  private async detectAppVersion(): Promise<string | null> {
    try {
      return normalizeAppVersion(await this.bounded('version read', (p) => p.evaluate(APP_VERSION_SCRIPT)));
    } catch (e) {
      if (e instanceof PauseInterrupted || e instanceof PageStepError) throw e;
      return null;
    }
  }

  // ---------- app version during a session (t-044) ----------

  /**
   * reach(), then the version gate on the page reached: null when the state cannot be reached (or the
   * gate moved the page twice), 'stop' when the session must end (queue.appVersionChange 'refuse').
   */
  private async reachGated(st: State): Promise<RawPage | null | 'stop'> {
    for (let i = 0; i < 2; i++) {
      const raw = await this.reach(st);
      if (raw === null) return null;
      const gate = await this.versionGate();
      if (gate === 'stop') return 'stop';
      if (gate !== 'moved') return raw;
    }
    return null;
  }

  /**
   * Before anything is recorded from the page the crawler is on. Its version (the same reader as the
   * run queue's probe) is compared with the session's: 'confirmed' when they match, 'unknown' when the
   * page carries none (or a version already known to be another app's). Another version is checked
   * on the start page, which is what the run queue compares between chunks: the build changed (warn:
   * recorded, the crawl goes on; refuse: 'stop'), or the page belongs to another app on the origin
   * (remembered, never checked again). Either way the page was left: 'moved'.
   */
  private async versionGate(): Promise<'confirmed' | 'unknown' | 'moved' | 'stop'> {
    let seen: string | null = null;
    try {
      seen = normalizeAppVersion(await this.bounded('version read', (p) => p.evaluate(APP_VERSION_SCRIPT)));
    } catch (e) {
      // Dead-page triage: a dead or stuck page, or a stop, ends the step like any page timeout.
      if (e instanceof PauseInterrupted || e instanceof PageStepError) throw e;
      // t-056: the page reloaded under the read. What was collected belongs to the document that is
      // gone: nothing is recorded from it, and the page was left ('moved'), in a fresh page. As after
      // any 'moved', the caller does its step again: reachGated reaches the state again, and explore
      // PERFORMS THE ACTION A SECOND TIME (once per action), so a control can be pressed twice. The
      // repeat goes through perform(), which judges the element as it is then (liveRefusal).
      if (isPageReloaded(e)) {
        await this.pageReloaded('version-read', this.exploring, null, this.pageUrl(), e);
        return 'moved';
      }
      // Anything else: a page whose version cannot be read says nothing, as before.
    }
    if (seen === null || this.foreignVersions.has(seen)) return 'unknown';
    if (seen === this.versionBaseline) {
      this.versionConfirmedStates = this.graph.states.length;
      return 'confirmed';
    }
    if (this.versionProbes >= MAX_VERSION_PROBES_PER_SESSION) return 'unknown';
    this.versionProbes++;
    if (this.versionProbes === MAX_VERSION_PROBES_PER_SESSION) this.log(`  app version: ${MAX_VERSION_PROBES_PER_SESSION} start-page checks this session; other versions on pages are no longer checked`);
    let url = '';
    try {
      url = this.page.url();
    } catch {
      /* no page */
    }
    const checked = await this.checkStartVersion('page', url);
    if (checked === 'stop') return 'stop';
    // A start page that did not load says nothing: the version is not written off (a later page, or the
    // periodic check, asks again).
    if (checked === 'ok' && seen !== this.versionBaseline) {
      this.foreignVersions.add(seen);
      this.log(`  app version: ${url} reports ${seen}, the start page ${this.versionBaseline ?? 'none'}; treated as another app's and not checked again`);
    }
    this.pageMoves++;
    return 'moved';
  }

  /** True when APP_VERSION_CHECK_EVERY_STATES states were recorded since the build was last confirmed or checked. */
  private versionCheckDue(): boolean {
    return this.graph.states.length - Math.max(this.versionConfirmedStates, this.versionCheckedStates) >= APP_VERSION_CHECK_EVERY_STATES;
  }

  /**
   * Triage t-056: a page reloaded under the crawler (reloadSeen), which is what an app does when it is
   * redeployed. The start page's version is read at once, not at the next periodic check, and
   * queue.appVersionChange applies as to any other change ('warn': recorded, the crawl goes on;
   * 'refuse': 'stop'). The page is left on the start page. At most MAX_VERSION_PROBES_PER_SESSION such
   * readings per session, failed ones included: past that, a page that keeps reloading costs no more
   * start-page loads (the gate on every page and the periodic check still apply).
   */
  private async reloadVersionRead(): Promise<'ok' | 'stop'> {
    const url = this.reloadSeen ?? '';
    if (this.reloadVersionReads >= MAX_VERSION_PROBES_PER_SESSION) {
      this.reloadSeen = null;
      return 'ok';
    }
    this.reloadVersionReads++;
    this.log(`  app version: ${url || 'a page'} reloaded under the crawler; reading the start page's version at once${this.reloadVersionReads === MAX_VERSION_PROBES_PER_SESSION ? ` (the last such reading this session: ${MAX_VERSION_PROBES_PER_SESSION})` : ''}`);
    const read = await this.checkStartVersion('page-reload', url);
    // A start page that did not load, or whose version could not be read, says nothing: the reload is
    // still unanswered, and the reading is made again before the next action or state (up to the cap
    // above), so a redeploy is not recorded past because one reading failed.
    if (read === 'unloaded') this.log('  app version: the start page could not be read; it is read again before the next action');
    else this.reloadSeen = null;
    return read === 'stop' ? 'stop' : 'ok';
  }

  /**
   * Reads the start page's version (it leaves the page there) and compares it with the session's. A
   * start page that reports none says nothing ('ok'); one that did not load, 'unloaded'.
   */
  private async checkStartVersion(via: AppVersionChange['via'], url?: string): Promise<'ok' | 'stop' | 'unloaded'> {
    this.versionCheckedStates = this.graph.states.length;
    const v = await this.startPageVersion(via !== 'session-end');
    if (v === undefined) return 'unloaded';
    if (v === null) return 'ok';
    return this.compareVersion(v, via, url || this.cfg.startUrl);
  }

  /**
   * The start page, loaded like any page (robots.txt, the polite pause, every safety layer), and its
   * version (null: it reports none; undefined: it did not load, or its version could not be read). At session end the session limit has
   * passed, so the pause is a plain one, never cut short.
   */
  private async startPageVersion(interruptible: boolean): Promise<string | null | undefined> {
    const url = this.cfg.startUrl;
    if (this.robotsBlock(url) !== null) return undefined;
    try {
      if (interruptible) {
        await this.goto(url);
      } else {
        await sleep(this.delayMs);
        await this.bounded('navigation', (p) => p.goto(url, { waitUntil: 'domcontentloaded' }), this.navStepMs);
        this.pageLoaded();
      }
    } catch (e) {
      if (e instanceof PauseInterrupted || (!isBlockedNavigation(e) && !isPageTimeout(e))) throw e;
      if (!isBlockedNavigation(e)) await this.pageTimeout('navigation', null, 'app version check', url, e);
      return undefined;
    }
    await this.loadState('load', this.cfg.politeness.settleTimeoutMs);
    try {
      return normalizeAppVersion(await this.bounded('version read', (p) => p.evaluate(APP_VERSION_SCRIPT)));
    } catch (e) {
      if (e instanceof PauseInterrupted) throw e;
      // t-056 (review): a version that could not be read is not "the start page reports none".
      return undefined;
    }
  }

  /**
   * Compares a start-page version with the session's. The first one known becomes the session's. A
   * different one is a change: recorded in snapshot.appVersionChanges with the states recorded since
   * the build was last confirmed (suspect: they may belong to either build); under
   * queue.appVersionChange 'refuse' the session stops at once ('stop'), under 'warn' it records on.
   */
  private compareVersion(v: string, via: AppVersionChange['via'], url: string): 'ok' | 'stop' {
    const n = this.graph.states.length;
    if (this.versionBaseline === null || v === this.versionBaseline) {
      this.versionBaseline = v;
      this.versionConfirmedStates = n;
      return 'ok';
    }
    const action = this.cfg.queue?.appVersionChange === 'refuse' ? 'refuse' : 'warn';
    const change: AppVersionChange = {
      from: this.versionBaseline, to: v, detectedAt: new Date().toISOString(), session: this.boundedCaps ? 0 : this.chunkIndex, via, url,
      confirmedStates: this.versionConfirmedStates, suspectStates: this.graph.states.slice(this.versionConfirmedStates).map((s) => s.id), action,
    };
    (this.graph.snapshot.appVersionChanges ??= []).push(change);
    const what = `app version changed during the session (${change.from} -> ${v}, seen ${via === 'page' ? `on ${url}` : via === 'page-reload' ? `on the start page once ${url || 'a page'} reloaded` : `at ${via}`} after ${n} states; ${change.confirmedStates} confirmed on ${change.from}, ${change.suspectStates.length} unconfirmed)`;
    if (action === 'refuse') {
      this.abandon = true;
      this.stopFor(`${what}; queue.appVersionChange is "refuse"`);
      return 'stop';
    }
    this.log(`  warning: ${what}; queue.appVersionChange is "warn": recording on ${v}`);
    this.versionBaseline = v;
    this.versionConfirmedStates = n;
    return 'ok';
  }

  /**
   * After the last state of a session: the start page is read once more when states were recorded
   * since the build was last confirmed (pages that carry the version confirm themselves; a change
   * after the last of those reaches no recorded state, and the run queue checks before the next
   * chunk). Skipped after a stop request (a cancel, a signal), an abandoned session or an error. A
   * failure here never fails the session.
   *
   * Review, finding 4: a session the limit ended in the middle of a page step (cutMidStep), or whose
   * page is closed, is checked too: on a fresh page (the old one may be dead or wedged and is not asked
   * anything). The session limit has passed, so only a stop request cuts these steps; each is bounded.
   */
  private async sessionEndVersionCheck(): Promise<void> {
    if (!this.graph || this.abandon || this.graph.snapshot.status !== 'running') return;
    if (this.stoppedEarly || this.graph.states.length <= this.versionConfirmedStates) return;
    this.stopCuts = 'request';
    try {
      if (!this.contextUp()) return;
      if (this.cutMidStep || this.page.isClosed()) {
        this.log('  app version: the session ended during a page step; the session-end check runs on a fresh page');
        if (!(await this.endPage())) return;
      }
      await this.checkStartVersion('session-end');
    } catch (e) {
      this.log(`  app version: the session-end check failed (${(e as Error).message.split('\n')[0]})`);
    } finally {
      this.stopCuts = 'all';
    }
  }

  /**
   * A fresh page for the session-end check (review, finding 4): the old page is closed without being
   * waited for long (it may be wedged; a page left open closes with the browser), and a new one opened
   * with every layer (openPage, bounded). Unlike freshPage, a failure never stops the session: it is
   * logged and the check is skipped (false).
   */
  private async endPage(): Promise<boolean> {
    const old = this.page;
    this.closing.add(old);
    old.once('close', () => this.closing.delete(old));
    await withTimeout(old.close({ runBeforeUnload: false }).catch(() => {}), RELOAD_COMMIT_WAIT_MS, undefined);
    this.typed = [];
    try {
      await this.openPage();
      return true;
    } catch (e) {
      this.log(`  app version: the session-end check is skipped (no fresh page: ${((e as Error)?.message ?? String(e)).split('\n')[0].slice(0, 300)})`);
      return false;
    }
  }

  /**
   * The element a recorded control key names on the page as it is now, with its control record as the
   * collector reports it at this moment and how it was matched: by its key, or by a fallback (the same
   * CSS path and role, the same role and name, the same href). Element and record come from one pass
   * of the collector, so the record describes exactly the element that would be pressed (liveRefusal).
   */
  private async findControl(key: string, css?: string, href?: string | null): Promise<FoundControl | null> {
    const findBase = key.slice(0, key.lastIndexOf('|'));
    const src = `(${COLLECT_SRC})(${JSON.stringify({ findKey: key, findBase, findCss: css ?? null, findHref: href ?? null })})`;
    const h = (await this.bounded('control lookup', (p) => p.evaluateHandle(src))) as JSHandle<{ el: Element; control: RawControl; how: FoundControl['how'] } | null>;
    try {
      // Runs in the page: keep it one arrow function with no named inner function (see typedField).
      const info = await this.bounded('control lookup', () => h.evaluate((o) => (o ? { control: o.control, how: o.how } : null)));
      const el = info === null ? null : (await this.bounded('control lookup', () => h.getProperty('el'))).asElement();
      return info === null || el === null ? null : { el: el as ElementHandle<Element>, raw: info.control, how: info.how };
    } finally {
      await this.release(h);
    }
  }

  /**
   * Triage t-056 (review): why a recorded action must not be performed on the element found for it,
   * or null. Candidates are judged when a state is collected, but an action is also performed later,
   * on a page loaded again: the retry after a reload under the crawler, the repeat after a start-page
   * version check (t-044), every action after the state was reached again, and the replay of the
   * action that leads to a state. That page may be another build's, and the lookup falls back to the
   * control at the same CSS path and role, whatever its name. So the element is judged as it is now,
   * with the code a first attempt uses (the safety rules; candidateActions for excludeRoutes,
   * robots.txt, disabled and hidden controls and the action's kind):
   * - risky now: not pressed, and mapped as the blocked edge any unpressed risky control gets;
   * - a link to an excluded route or one robots.txt disallows: not followed, mapped likewise;
   * - `stale` only: found by a fallback under another accessible name (nameForMatch): it is not the
   *   recorded control;
   * - no longer a candidate for this kind of action: not pressed.
   * Nothing is requested or changed: it reads the record the lookup returned.
   *
   * Which press gets which check (planner ruling on the name rule):
   *
   * | Press                                                          | risk, excludeRoutes, robots.txt, still a candidate | name rule |
   * |----------------------------------------------------------------|----------------------------------------------------|-----------|
   * | first press: candidates collected on this visit, no reload     | yes                                                | no        |
   * |   under the crawler and no 'moved' version gate since          |                                                    |           |
   * | retry after a reload under the crawler                         | yes                                                | yes       |
   * | repeat after a 'moved' version gate (t-044)                    | yes                                                | yes       |
   * | any later action of a state once either of those happened      | yes                                                | yes       |
   * | replay of a recorded action to reach a state                   | yes                                                | yes       |
   *
   * A first press goes without the name rule so that a label that changes between the collect and
   * the press (a counter, a clock) does not cost the control: what is pressed was still judged above.
   */
  private liveRefusal(a: ActionRef, found: FoundControl, from?: State, stale = false): string | null {
    const live = toControl(found.raw, this.safety);
    const what = `${live.role} "${live.name || '(unnamed)'}"`;
    const blocked = (risk: NonNullable<Edge['risk']>, note: string | null): void => {
      if (!from) return;
      this.addEdge({
        from: from.id, to: null, action: { type: 'click', controlKey: live.key, value: live.href }, label: actionLabel({ type: 'click', controlKey: live.key, value: null }, live),
        activated: false, risk, targetUrl: live.href, note,
      });
    };
    if (live.risk) {
      blocked(live.risk, live.riskReason);
      return `not pressed: ${what} is risky on the page as it is now (${live.riskReason})`;
    }
    if (live.href && !live.href.startsWith('javascript:')) {
      const pattern = this.excludedBy(live.href);
      if (pattern !== null) {
        blocked('excluded', `excluded: matches excludeRoutes /${pattern}/`);
        return `not followed: ${what} leads to an excluded route now (${live.href})`;
      }
      if (this.robotsBlock(live.href) !== null) {
        blocked('robots', 'robots:href');
        return `not followed: robots.txt disallows where ${what} leads now (${live.href})`;
      }
    }
    // The key is role|name|nth, and a name may hold '|': the name is what lies between the first and the last.
    const key = a.controlKey ?? '';
    const recorded = key.slice(key.indexOf('|') + 1, key.lastIndexOf('|'));
    if (stale && found.how !== 'key' && nameForMatch(found.raw.name) !== nameForMatch(recorded)) return `not pressed: its place holds ${what} now, not "${recorded || '(unnamed)'}"`;
    const still = candidateActions([found.raw], [live], this.pageUrl(), this.cfg, (u) => this.robotsBlock(u) !== null);
    if (!still.some((c) => c.action.type === a.type && (a.type !== 'select' || c.action.value === a.value))) return `not pressed: ${what} is no longer a control to ${a.type} on the page as it is now`;
    return null;
  }

  // ---------- graph helpers ----------

  private edgeKey(e: Edge): string {
    return `${e.from}|${e.to}|${e.action.type}|${e.action.controlKey}|${e.action.value}|${e.activated}`;
  }

  private addEdge(e: Edge): void {
    const k = this.edgeKey(e);
    if (this.edgeKeys.has(k)) return;
    this.edgeKeys.add(k);
    this.graph.edges.push(e);
    if (isTraversable(e)) this.relax(e.from, e.to!);
  }

  /**
   * D10: State.depth is the min hops from the start found so far over traversable edges. After the
   * traversable edge from -> to is recorded, a shorter way in lowers `to` and what it reaches; every
   * queued state among them is re-keyed (its seq stays). Explored states are never queued again, and
   * parent, via, explored and depthCapped are left as they are. Bounded BFS never finds a shorter
   * path later, so nothing here fires in a bounded crawl without priorities.
   */
  private relax(from: string, to: string): void {
    addTraversable(this.adj, from, to);
    let nav = false;
    for (const id of relaxDepths(this.states, this.adj, from, to)) {
      const s = this.states.get(id)!;
      this.frontier.rekey(id, s.depth);
      this.log(`  depth lowered: ${id} d${s.depth} ${s.route}`);
      if (s.depth <= 1) nav = true;
    }
    // A state now at depth <= 1 contributes its nav entries, in state order, as features.json would.
    if (nav && this.live.rebuild(this.graph.states) && this.featureRules) this.rescore('live features changed');
  }

  /** Exact signature match, else a near-duplicate on the same route. */
  private match(id: string, parts: SignatureParts): State | null {
    const exact = this.states.get(id);
    if (exact) return exact;
    for (const s of this.states.values()) {
      if (s.route !== parts.route) continue;
      const other = this.sigParts[s.id];
      if (other && isNearDuplicate(parts, other, this.cfg.signature.similarityThreshold)) {
        this.stats.nearDuplicateMerges++;
        return s;
      }
    }
    return null;
  }

  /** True when the URL's pathname matches `excludeRoutes` (the rule candidateActions applies to links). */
  private onExcludedRoute(url: string): boolean {
    return this.excludedBy(url) !== null;
  }

  /** The first `excludeRoutes` pattern the URL's pathname matches (case-insensitive), or null. */
  private excludedBy(url: string): string | null {
    try {
      const path = new URL(url).pathname;
      return this.cfg.excludeRoutes.find((p) => new RegExp(p, 'i').test(path)) ?? null;
    } catch {
      return null; // no pathname to test (a frame that has no URL yet)
    }
  }

  /**
   * One full-page shot of the page as it is now, with the note State.screenshotNote keeps: why there
   * is no image (the state is on an excluded route, the capture failed, the page died or got stuck
   * during it), or why the image covers less than usual. Both null when screenshots are off. A failure
   * is logged and never stops the crawl; a mask failure leaves no image.
   *
   * A full-page shot that times out on a page at its top (review, finding 3) is recorded as a page
   * timeout and the crawl goes on in a fresh page, as any screenshot timeout (t-042). Review round 2
   * (N1, N3): the viewport-height shot that may replace it is taken there, in the fresh page, with the
   * state's URL loaded again (viewportShot), never in the renderer that timed out: one still grinding on
   * the full-page shot timed that second shot out too, and the state was then stored with no image and
   * no `screenshot` key at all. `shot` is an image or null, never anything else.
   */
  private async capture(stateId: string, raw: RawPage): Promise<{ shot: Screenshot | null; note: string | null }> {
    if (!this.cfg.screenshots.enabled) return { shot: null, note: null };
    const excluded = this.excludedFrameNote(raw.url);
    if (excluded !== null) {
      this.log(`  ! no screenshot for ${stateId}: ${excluded}`);
      return { shot: null, note: excluded };
    }
    const shotMs = this.opts.captureTimeoutMs ?? CAPTURE_TIMEOUT_MS;
    const first = await this.shoot(stateId, raw, false, shotMs);
    if (first.shot !== null) return { shot: first.shot, note: null };
    if (first.timedOut === null) return { shot: null, note: first.note };
    // t-042: the timed-out capture may still be running in the page and would hold its next navigation:
    // recorded against the state (kept, without an image), and the crawl goes on in a fresh page. So
    // is a capture the page died or got stuck under (dead-page triage).
    const goOn = await this.pageTimeout('screenshot', stateId, null, raw.url, first.timedOut);
    if (!first.fullPageTimedOut || !goOn) return { shot: null, note: first.note };
    return this.viewportShot(stateId, raw, shotMs);
  }

  /**
   * Why the page's pixels are not kept, or null. An excluded route is never visited on purpose. If the
   * page is on one anyway (the start URL, a redirect), or shows one in a frame, its pixels are not kept.
   * Every frame counts, whatever its origin.
   */
  private excludedFrameNote(url: string): string | null {
    const excluded = [url, ...this.page.frames().map((f) => f.url())].find((u) => this.onExcludedRoute(u));
    if (excluded === undefined) return null;
    return `${excluded === url ? 'its route' : `the frame ${excluded}`} matches excludeRoutes`;
  }

  /**
   * One captureState of the crawler's page, bounded (dead-page triage): the image, or null with the
   * note (the error's first line) and, when the page timed out, died or got stuck, that error
   * (`timedOut`: the caller records it and recovers). `fullPageTimedOut`: the full-page shot itself ran
   * out of time on a page at its top, so a viewport-height shot may be tried in a fresh page.
   */
  private async shoot(stateId: string, raw: RawPage, viewportOnly: boolean, timeoutMs: number): Promise<{ shot: Screenshot | null; note: string; timedOut: unknown; fullPageTimedOut: boolean }> {
    const sc = this.cfg.screenshots;
    const t0 = performance.now();
    /** t-056: the page's own document before the capture (undefined: not read yet). */
    let doc: number | undefined;
    // Dead-page triage: a capture the crawler gives up on is told so, and writes nothing afterwards.
    const abandon = new AbortController();
    let fullPageTimedOut = false;
    try {
      doc = (await this.bounded('screenshot', (p) => p.evaluate('performance.timeOrigin'))) as number;
      const hook = this.opts.testHooks?.['capture-after-shot'];
      const shot = await this.bounded('screenshot', (p) => captureState(p, {
        dir: join(this.runDir, SCREENS_DIR),
        stateId,
        pageHeight: raw.pageHeight,
        maxHeightPx: sc.maxHeightPx,
        masks: [...this.cfg.signature.ignoreSelectors, ...sc.maskSelectors],
        typed: this.typed,
        timeoutMs,
        viewportOnly,
        stepTimeoutMs: this.stepMs,
        signal: abandon.signal,
        onFullPageTimeout: () => { fullPageTimedOut = true; },
        afterShot: hook ? () => hook(p) : undefined,
      }), timeoutMs + FALLBACK_SHOT_TIMEOUT_MS + 2 * this.stepMs + 2 * PAGE_STEP_GRACE_MS);
      return { shot, note: '', timedOut: null, fullPageTimedOut: false };
    } catch (e) {
      abandon.abort();
      if (e instanceof PauseInterrupted) throw e;
      // The capture's own dead-page findings are the crawler's (a page timeout, recovered from by the caller).
      if (e instanceof CaptureStepError && e.why !== 'aborted') e = new PageStepError(e.why, 'screenshot', e.message);
      const note = (e as Error).message.split('\n')[0];
      this.log(`  ! no ${viewportOnly ? 'viewport-height ' : ''}screenshot for ${stateId}: ${note}`);
      // t-056: the page reloaded during the capture. The state is kept without an image, as before; the
      // reload is recorded and the start page's version read before the next action. Nothing is loaded
      // from here. Only the page's own document counts: the capture reads every frame, and a child
      // frame that detaches or navigates fails its read with the same words (Playwright gives every
      // evaluate that lost its context the "Execution context was destroyed" text). So a reload is the
      // capture finding the main document replaced (DocumentReloadedError), the read of that document
      // above failing, or the main document being another one now, or not answering.
      if (e instanceof DocumentReloadedError || (isPageReloaded(e) && (doc === undefined || (await this.mainDocument()) !== doc))) {
        this.noteReload('screenshot', stateId, null, raw.url, e);
      }
      return { shot: null, note, timedOut: isPageTimeout(e) ? e : null, fullPageTimedOut };
    } finally {
      this.screenshotMs += performance.now() - t0;
      this.stats.screenshotSec = toSec(this.screenshotMs);
    }
  }

  /**
   * Review round 2 (N1, N3): the second try for a state whose full-page shot timed out. pageTimeout has
   * recorded that timeout and opened a fresh page; the state's URL is loaded there like any page (robots.txt,
   * the polite pause, every safety layer), settled, and shot at viewport height (FALLBACK_SHOT_TIMEOUT_MS)
   * only when it shows the same state (the same signature: a state reached by actions, a dialog say, does
   * not come back from its URL). The note says what happened either way. A step of this that times out,
   * dies or gets stuck is a page timeout of its own, recorded against the state (action
   * VIEWPORT_SHOT_ACTION), with a fresh page after it; nothing here is retried. The crawl then goes on as
   * after any screenshot timeout (`timedOut` is set): the caller reaches the state again before acting.
   * Cost of a state whose full-page shot grinds: the full-page timeout (30 s), the old page's close
   * (up to 10 s when its renderer is busy), the reload and settle, and the viewport shot (about a second
   * when the fresh renderer is free, at most 10 s plus a 5 s guard when it is not): docs/graph-schema.md.
   */
  private async viewportShot(stateId: string, raw: RawPage, shotMs: number): Promise<{ shot: Screenshot | null; note: string }> {
    const why = `the full-page shot did not finish within ${Math.round(shotMs / 100) / 10} s`;
    this.log(`  ~ screenshot of ${stateId}: ${why}; trying a viewport-height shot in a fresh page`);
    const failed = async (what: string, e: unknown): Promise<{ shot: null; note: string }> => {
      const msg = e === null ? '' : ((e as Error)?.message ?? String(e)).split('\n')[0].slice(0, 300);
      const note = `no image: ${why}, and the viewport-height shot in a fresh page ${what}${msg ? `: ${msg}` : ''}`;
      this.log(`  ! ${stateId}: ${note}`);
      if (e !== null && isPageTimeout(e)) await this.pageTimeout('screenshot', stateId, VIEWPORT_SHOT_ACTION, raw.url, e);
      return { shot: null, note };
    };
    let again: RawPage;
    try {
      await this.goto(raw.url);
      again = await this.settle();
    } catch (e) {
      // A stop that came due, a browser that is gone: as anywhere else. A page that reloaded under the
      // collect, a navigation that was refused or failed: no image, noted.
      if (e instanceof PauseInterrupted || (!isPageTimeout(e) && !isBlockedNavigation(e) && !isPageReloaded(e))) throw e;
      return failed(`was not taken: ${raw.url} did not load again`, e);
    }
    if (this.sig(again).id !== stateId) return failed(`was not taken: ${raw.url} shows another state when loaded again`, null);
    const excluded = this.excludedFrameNote(again.url);
    if (excluded !== null) return failed(`was not taken: ${excluded}`, null);
    const second = await this.shoot(stateId, again, true, FALLBACK_SHOT_TIMEOUT_MS);
    if (second.shot !== null) {
      const note = `${VIEWPORT_SHOT_NOTE_PREFIX} in a fresh page: ${why}`;
      this.log(`  ~ screenshot of ${stateId} ${note}`);
      return { shot: second.shot, note };
    }
    return failed('failed', second.timedOut ?? new Error(second.note));
  }

  /**
   * Adds the state for `raw`, the page's final collect. Call it with nothing between that collect
   * and this call that touches the page: the screenshot is taken first, so image and boxes agree.
   */
  private async addState(raw: RawPage, depth: number, parent: string | null, via: ActionRef | null, entryUrl: string | null): Promise<State> {
    const { id, parts } = this.sig(raw);
    // D16 (review finding 1): a guarded crawl records only a page its guard saw (settle -> checkClerk).
    const authCheck = this.authGuard() !== null ? this.authChecks.get(raw) : undefined;
    if (this.authGuard() !== null && authCheck === undefined) {
      throw new AuthGuardError(`signed out: unverified: the page was about to be recorded without a check by the live guard (at ${raw.url})`);
    }
    // Story quality-facts-collector (Decision 32, ruling 5): read-only in-page facts + StyleSample,
    // from the same collect.js pass as `raw` (settle with quality) on the already-open page, before
    // capture (zero scroll, zero focus, zero requests). A RawPage collected without the pass (rare: the
    // settle deadline passed before its confirming collect) gets a separate pass here.
    let stateStyles: StyleSample | null = null;
    let stateFacts: StateQualityFacts | null = null;
    if (this.qualityCfg.facts || this.qualityCfg.axe) {
      const kept = this.qualityByRaw.get(raw);
      if (kept !== undefined) {
        stateStyles = this.qualityCfg.axe ? (raw.styles ?? null) : null;
        stateFacts = kept.facts;
        if (kept.error) this.log('warning: quality facts failed in the page; continuing');
      } else {
        const qRes = await this.collectQuality();
        stateStyles = this.qualityCfg.axe ? qRes.styles : null;
        stateFacts = qRes.facts;
      }
      if (!this.qualityCfg.facts) stateFacts = null;
      if (stateFacts !== null) {
        stateFacts = sanitizeStateFacts(stateFacts);
        stateFacts.ms = { facts: Math.round((kept?.ms ?? stateFacts.ms.facts) * 100) / 100, axe: null };
      }
    }
    let captured: { shot: Screenshot | null; note: string | null };
    /** The page the state was collected (and guard-checked) in: a capture that timed out replaces it (pageTimeout, freshPage). */
    const pageAtCapture = this.page;
    // Review F9 and B-3: what the capture records (page timeouts against this state) and whether the page reloaded under it.
    const timeoutsBefore = this.stats.pageTimeouts ?? 0;
    const timeoutLogBefore = this.stats.pageTimeoutLog?.length ?? 0;
    const reloadsBefore = this.stats.pageReloads ?? 0;
    try {
      captured = await this.capture(id, raw);
    } catch (e) {
      // Review round 2 (N6): a stop that came due while the state was being added (in the recovery
      // after a screenshot timeout, or the viewport-height shot) drops the state: it is found again
      // next session. So is any image already written for it: an image never outlives its state.
      if ((e instanceof PauseInterrupted || this.orgBreach !== null) && this.cfg.screenshots.enabled) dropStateImages(join(this.runDir, SCREENS_DIR), id);
      // Review F9: and so are the page timeouts its capture recorded against it (the state is not in the
      // snapshot; the next session records them again if they happen again).
      if (e instanceof PauseInterrupted) this.dropTimeoutsOf(id, timeoutsBefore, timeoutLogBefore);
      if (this.orgBreach !== null) this.assertOrganizationHeld();
      throw e;
    }
    // Mode "ticket": a request during the capture named another organization: drop images and stop before recheckAfterCapture.
    if (this.orgBreach !== null && this.cfg.screenshots.enabled) dropStateImages(join(this.runDir, SCREENS_DIR), id);
    this.assertOrganizationHeld();
    // Review round 2 (N1): an image or null, never undefined (graph.sqlite cannot store undefined).
    const screenshot = captured.shot ?? null;
    const screenshotNote = captured.note;
    // Review B-3: no image, and the page that showed the state was replaced (a page timeout) or reloaded
    // under the capture (t-056): nothing taken after the check is kept, and reading the reloaded page
    // before its Clerk loads would stop the session "unverified" for nothing. The next settle checks.
    const noImageWhy = screenshot !== null ? null
      : this.page !== pageAtCapture ? 'its page was replaced after a page timeout'
        : (this.stats.pageReloads ?? 0) > reloadsBefore ? 'its page reloaded during the capture' : null;
    if (authCheck?.checked === true) await this.recheckAfterCapture(raw, authCheck, screenshot, noImageWhy);
    // Mode "ticket": a request during the recheck named another organization: not recorded, no image kept.
    if (this.orgBreach !== null && this.cfg.screenshots.enabled) dropStateImages(join(this.runDir, SCREENS_DIR), id);
    this.assertOrganizationHeld();
    // In-page axe runs AFTER screenshot capture (and auth recheck) on the exact same open page,
    // evaluated from Node with zero network requests and no raw axe file written.
    let stateContrastSamples: ContrastSample[] | null = null;
    let stateAudits: StateAudits | null = null;
    // unbounded-ok: a typeof check of the method (a page stand-in in unit tests has none), never a call.
    const sameOpenPage = this.page === pageAtCapture && typeof this.page?.evaluate === 'function' && (this.stats.pageReloads ?? 0) === reloadsBefore;
    if (this.qualityCfg.axe && sameOpenPage) {
      const aRes = await this.collectAxe();
      stateContrastSamples = aRes.contrastSamples;
      stateAudits = aRes.audits;
      if (stateFacts !== null) stateFacts.ms.axe = Math.round(aRes.axeMs * 100) / 100;
      if (this.orgBreach !== null && this.cfg.screenshots.enabled) dropStateImages(join(this.runDir, SCREENS_DIR), id);
      this.assertOrganizationHeld();
    }
    const st: State = {
      id,
      url: raw.url,
      route: parts.route,
      title: raw.title,
      headings: raw.headings,
      dialogs: raw.dialogs,
      selectedTabs: raw.selectedTabs,
      depth,
      entryUrl,
      parent,
      via,
      textLength: raw.textLength,
      wordCount: raw.wordCount,
      sectionCount: raw.sectionCount,
      pageHeight: raw.pageHeight,
      controls: raw.controls.map((c) => toControl(c, this.safety)),
      discoveredAt: new Date().toISOString(),
      explored: false,
      actionsCapped: 0,
      depthCapped: false,
      screenshot,
      // Dead-page triage: why there is no image, or why it covers less than usual (absent: nothing to say).
      ...(screenshotNote !== null ? { screenshotNote } : {}),
      ...(authCheck !== undefined ? { authCheck } : {}),
      // The collector reports landmarks and stepMarkers on every page (collector-structure-facts).
      landmarks: raw.landmarks,
      stepMarkers: raw.stepMarkers,
      // Filled by quality-facts-collector when quality.facts / quality.axe are enabled.
      styles: stateStyles,
      contrastSamples: stateContrastSamples,
      audits: stateAudits,
    };
    this.states.set(id, st);
    this.sigParts[id] = parts;
    this.graph.states.push(st);
    if (this.qualityFacts !== null && stateFacts !== null) this.qualityFacts.set(id, stateFacts);
    this.routeCounts.set(st.route, (this.routeCounts.get(st.route) ?? 0) + 1);
    this.log(`  + state ${id} d${depth} ${parts.route}${raw.dialogs.length ? ` [dialog: ${raw.dialogs.join(', ')}]` : ''} (${st.controls.length} controls)`);
    // C4 live hook: read-only. It looks at the collected page and changes no queue, edge or field.
    if (this.goalFlows.length > 0) this.recordGoals(id, matchablePageFromRaw(raw, this.cfg.signature));
    if (this.live.observe(st) && this.featureRules) this.rescore('live features changed');
    if (this.walk !== null) {
      // The explores begun so far: those finished plus the one adding this state.
      const reached = this.walk.onStateAdded(st, this.exploredTotal + (this.exploring !== null ? 1 : 0));
      if (reached.length > 0) {
        // Reached by observation: a risky to.control is mapped as the blocked edge it is, never pressed,
        // even if the crawl ends before this state is explored.
        this.addRiskyEdges(st);
        if (this.phase !== 'full') this.rescore(`reached ${reached.join(', ')}`);
      }
    }
    // The flow suggester (flow-suggester): read-only, like the goal hook. It looks at the recorded
    // state and its collected page; it never presses, types, navigates or touches the frontier.
    this.suggestFor(st, raw);
    return st;
  }

  // ---------- quality facts & in-page axe (quality-facts-collector, Q2) ----------

  private loadQualityFacts(): void {
    try {
      const loaded = QualityFactsStore.loadIfExists(this.runDir, this.graph.snapshot.id);
      if (loaded !== null) {
        this.qualityFacts = loaded;
        this.log(`quality-facts: resumed ${loaded.size} state${loaded.size === 1 ? "" : "s"} from ${QUALITY_FACTS_FILE}`);
      }
    } catch (e) {
      this.qualityFacts = null;
      this.log(`warning: ${QUALITY_FACTS_FILE} not read (${(e as Error).message.split("\n")[0]}); quality-facts writing is off for this session and the file is kept`);
    }
  }

  private writeQualityFacts(): void {
    if (this.qualityFacts === null) return;
    try {
      this.qualityFacts.writeAtomic(this.runDir, this.graph.snapshot.id, this.graph.snapshot.ariadneVersion);
    } catch (e) {
      this.log(`warning: ${QUALITY_FACTS_FILE} not written: ${(e as Error).message.split("\n")[0]}`);
    }
  }

  /** The separate quality pass (fallback when the RawPage came from a collect without it). */
  private async collectQuality(): Promise<{ styles: StyleSample | null; facts: StateQualityFacts | null }> {
    // unbounded-ok: a typeof check of the method (a page stand-in in unit tests has none), never a call.
    if (!this.page || typeof this.page.evaluate !== 'function') return { styles: null, facts: null };
    const t0 = performance.now();
    try {
      const opts = { ignoreSelectors: this.cfg.signature.ignoreSelectors, quality: this.qualityOpts() };
      const out = (await this.bounded('quality-facts', (p) =>
        p.evaluate(`(${COLLECT_SRC})(${JSON.stringify(opts)}, (${QUALITY_SRC})())`),
      )) as { page: RawPage; facts: StateQualityFacts | null; qualityMs: number };
      const ms = typeof out.qualityMs === 'number' && Number.isFinite(out.qualityMs) ? out.qualityMs : performance.now() - t0;
      this.styleMs += performance.now() - t0;
      this.stats.styleSec = toSec(this.styleMs);
      if (out.facts) out.facts.ms.facts = ms;
      return { styles: out.page?.styles ?? null, facts: out.facts ?? null };
    } catch (e) {
      // A failed attempt is crawl time too (review nit): counted in stats.styleSec.
      this.styleMs += performance.now() - t0;
      this.stats.styleSec = toSec(this.styleMs);
      if (e instanceof PauseInterrupted || e instanceof PageStepError) throw e;
      this.log('warning: quality facts failed; continuing');
      return { styles: null, facts: null };
    }
  }

  /**
   * The in-page axe step, bounded by its own shorter limit (review m2: min(10 s, the page-step bound)).
   * A timeout or failure of axe records the state with `audits.engines.axe.error` set to a fixed string
   * (never the error's text) instead of dropping a state already collected and shot. A page that died
   * (crashed or closed), or that does not answer a one-line evaluate after an axe timeout (stuck), still
   * throws, so the usual dead/stuck-page recovery runs.
   */
  private async collectAxe(): Promise<{ audits: StateAudits; contrastSamples: ContrastSample[] | null; axeMs: number }> {
    const t0 = performance.now();
    const ac = new AbortController();
    try {
      const res = await this.bounded('axe', (p) => runInPageAxe(p, COLLECT_SRC, ac.signal), Math.min(this.opts.axeStepTimeoutMs ?? AXE_STEP_MS, this.stepMs));
      this.auditMs += res.axeMs;
      this.stats.auditSec = toSec(this.auditMs);
      return res;
    } catch (e) {
      ac.abort();
      const ms = performance.now() - t0;
      this.auditMs += ms;
      this.stats.auditSec = toSec(this.auditMs);
      if (e instanceof PauseInterrupted) throw e;
      if (e instanceof PageStepError) {
        if (e.why !== 'stuck') throw e;
        // Axe ran past its bound: is the page itself stuck? One trivial evaluate decides.
        await this.bounded('axe recovery check', (p) => p.evaluate('1'), Math.min(AXE_LIVENESS_MS, this.stepMs));
      }
      const code = safeAxeError(e);
      this.log(`warning: in-page axe ${code === 'timed out' ? 'timed out' : `failed (${code})`}; the state is recorded without axe results`);
      return { audits: failedAxeAudits(code, ms), contrastSamples: null, axeMs: ms };
    }
  }

  // ---------- flow suggester (flow-suggester, C6) ----------

  /**
   * On --resume: the run directory's suggestions.json, so every earlier suggestion keeps its id,
   * firstSeenAt and evidence. None yet: start empty. One that cannot be read (corrupt, another
   * version or snapshot) is kept as it is and the suggester is off for this session: rewriting it
   * would remove its entries.
   */
  private loadSuggestions(): void {
    const file = join(this.runDir, SUGGESTIONS_FILE);
    if (!existsSync(file)) return;
    try {
      const f = parseSuggestionsFile(readFileSync(file, 'utf8'), this.graph.snapshot.id);
      this.suggestions = new SuggestionSet(f.suggestions);
      this.log(`suggest: resumed ${f.suggestions.length} suggestion${f.suggestions.length === 1 ? '' : 's'} from ${SUGGESTIONS_FILE}`);
    } catch (e) {
      this.suggestions = null;
      this.log(`warning: ${SUGGESTIONS_FILE} not read (${(e as Error).message.split('\n')[0]}); the suggester is off for this session and the file is kept`);
    }
  }

  /** What every rule needs: the start route, the live route-prefix and feature functions, the snapshot and the time. */
  private suggestContext(): SuggestContext | null {
    if (this.suggestStartRoute === null) {
      const start = startState(this.graph) ?? this.graph.states[0];
      if (start === undefined) return null;
      this.suggestStartRoute = start.route;
      // SEC MOD-9: a route is compared without the name fold, so a '*' in it would be a glob. No
      // suggestion can name such a start route as its `from` (suggest.ts refuses it).
      if (start.route.includes('*')) this.log(`suggest: the start route ${start.route} holds '*': no suggestion can start there (SEC MOD-9)`);
    }
    return {
      startRoute: this.suggestStartRoute,
      prefixOf: (r) => this.live.prefixOf(r),
      featureOf: (r) => this.live.featureOf(r),
      snapshotId: this.graph.snapshot.id,
      now: new Date().toISOString(),
    };
  }

  /** A suggester failure is logged (once) and never stops or changes the crawl. */
  private suggestError(e: unknown): void {
    if (this.suggestErrorLogged) return;
    this.suggestErrorLogged = true;
    this.log(`warning: the flow suggester failed (${(e as Error)?.message?.split('\n')[0] ?? String(e)}); the crawl goes on`);
  }

  /**
   * The per-state rules on a newly recorded state, then a betweenness pass once
   * betweennessInterval(suggest.betweennessEvery, states) new states have been recorded since the
   * last one: every 25 on a small crawl, every 10% of the graph on a large one (Brandes is O(V * E),
   * so it never runs per state, and its total stays a small multiple of the final pass).
   */
  private suggestFor(st: State, raw: RawPage): void {
    if (this.suggestions === null) return;
    const ctx = this.suggestContext();
    if (ctx === null) return;
    const t0 = performance.now();
    try {
      this.absorbSuggestions(suggestForState({ ...ctx, state: st, raw }));
    } catch (e) {
      this.suggestError(e);
    } finally {
      this.suggestRuleMs += performance.now() - t0;
    }
    this.suggestSincePass++;
    if (this.suggestSincePass >= betweennessInterval(this.suggestCfg.betweennessEvery, this.graph.states.length)) this.betweennessPass(`${this.suggestSincePass} new states`);
  }

  /**
   * The betweenness-entry rule over the graph as it stands; still-unexplored means still queued and
   * not the state being explored now. Logged with its time. Nothing is computed below
   * MIN_BETWEENNESS_STATES states.
   */
  private betweennessPass(why: string): void {
    this.suggestSincePass = 0;
    if (this.suggestions === null) return;
    const ctx = this.suggestContext();
    if (ctx === null) return;
    const t0 = performance.now();
    let r: BetweennessResult;
    try {
      const unexplored = new Set(this.frontier.list().map((e) => e.stateId));
      if (this.exploring !== null) unexplored.delete(this.exploring);
      r = betweennessEntries(this.graph, unexplored, ctx);
    } catch (e) {
      this.suggestError(e);
      return;
    }
    const ms = performance.now() - t0;
    if (!r.computed) return;
    this.suggestPasses++;
    this.suggestPassMs += ms;
    for (const line of r.skipped) this.log(`  ${line}`);
    this.log(`  suggest: betweenness pass (${why}) over ${this.graph.states.length} states in ${ms.toFixed(1)} ms: p90 ${r.p90!.toFixed(4)}, ${r.suggestions.length} entr${r.suggestions.length === 1 ? 'y' : 'ies'}`);
    this.absorbSuggestions(r.suggestions);
  }

  /** Adds what the rules found; logs each new id ('suggest <id> <name>') and rewrites the file when anything changed. */
  private absorbSuggestions(found: readonly Suggestion[]): void {
    if (this.suggestions === null || found.length === 0) return;
    const { added, changed } = this.suggestions.add(found);
    for (const s of added) this.log(`  suggest ${s.id} ${s.name}`);
    this.suggestNew += added.length;
    if (changed) this.writeSuggestions();
  }

  /** suggestions.json, rewritten atomically (writeFileAtomic: 0600, rename). A failure is logged, never fatal. */
  private writeSuggestions(): void {
    if (this.suggestions === null) return;
    try {
      const file = suggestionsFile(this.graph.snapshot.id, this.graph.snapshot.crawlSet ?? null, this.suggestions.list());
      writeFileAtomic(join(this.runDir, SUGGESTIONS_FILE), JSON.stringify(file, null, 2));
    } catch (e) {
      this.log(`warning: ${SUGGESTIONS_FILE} not written: ${(e as Error).message.split('\n')[0]}`);
    }
  }

  /** At every finish: one more betweenness pass, the file (written even when empty), and the suggester's time. */
  private finishSuggestions(): void {
    if (this.suggestions === null) return;
    this.betweennessPass('crawl end');
    this.writeSuggestions();
    const n = this.suggestions.size;
    this.log(`suggest: ${n} suggestion${n === 1 ? '' : 's'} (${this.suggestNew} new this session); suggester ${(this.suggestRuleMs + this.suggestPassMs).toFixed(1)} ms: rules ${this.suggestRuleMs.toFixed(1)} ms, betweenness ${this.suggestPasses} pass${this.suggestPasses === 1 ? '' : 'es'} ${this.suggestPassMs.toFixed(1)} ms`);
  }

  private isOn(st: State, raw: RawPage): boolean {
    const { id, parts } = this.sig(raw);
    if (id === st.id) return true;
    const other = this.sigParts[st.id];
    return !!other && isNearDuplicate(parts, other, this.cfg.signature.similarityThreshold);
  }

  /**
   * Bring the browser to state `st`: load its entry URL if it has one, else reach its parent and
   * replay the action that first led here. Returns the collected page, or null if unreachable.
   * `chain` counts the replays above this one: past the replay-chain limit the state is unreachable
   * (D10: parent/via keep the first discovery path, which can be longer than State.depth). The limit
   * is budget.replayChainLimit, floored at maxDepth + 2 in bounded mode only (effectiveReplayChainLimit).
   */
  private async reach(st: State, chain = 0): Promise<RawPage | null> {
    if (chain > effectiveReplayChainLimit(this.mode, this.cfg.budget)) return null;
    /** A try loaded another state, or the URL is blocked now: the URL no longer reaches this state. */
    let urlFailed = false;
    if (st.entryUrl) {
      // Two tries: a slow or half-hydrated load must not cost the state its entry URL.
      for (let i = 0; i < 2; i++) {
        try {
          await this.goto(st.entryUrl);
        } catch (e) {
          if (isBlockedNavigation(e)) {
            urlFailed = true;
            break; // the entry URL is blocked now: try the replay
          }
          if (!isPageTimeout(e)) throw e;
          // t-042: a load that timed out is recorded against the state, in a fresh page the next try.
          if (!(await this.pageTimeout('navigation', st.id, null, st.entryUrl, e))) return null;
          continue;
        }
        const raw = await this.settle();
        if (this.isOn(st, raw)) return raw;
        urlFailed = true;
      }
    }
    if (!st.parent || !st.via) return null;
    const parent = this.states.get(st.parent);
    if (!parent) return null;
    const praw = await this.reach(parent, chain + 1);
    if (!praw) return null;
    this.stats.replays++;
    const ok = await this.perform(st.via, parent, true);
    if (!ok) {
      // t-056 (review): the replay found something else in the control's place (liveRefusal). Said here: explore() only logs its own actions.
      if (this.refusedLive) this.log(`  x replay of ${actionLabel(st.via)} from ${parent.id}: ${this.lastError}`);
      return null;
    }
    const raw = await this.settle();
    if (!this.isOn(st, raw)) return null;
    // The URL alone does not reproduce this state but the replay does: replay from now on. Tries that
    // only timed out (t-042) say nothing about the URL: it is kept.
    if (urlFailed) st.entryUrl = null;
    return raw;
  }

  private lastError = '';
  /** t-056 (review): the last perform() ended in liveRefusal: the element found was not pressed. */
  private refusedLive = false;
  /** Dead-click counting: the last perform() found its control covered by this element (not pressed), else null. */
  private lastCovered: string | null = null;

  /**
   * Performs an action. `stale`: its candidate was not collected on the page as loaded for this visit
   * (a replay; a retry or repeat, or any action, after a reload under the crawler or a 'moved' version
   * gate): the name rule of liveRefusal applies too.
   */
  private async perform(a: ActionRef, from?: State, stale = false): Promise<boolean> {
    this.refusedLive = false;
    this.lastCovered = null;
    if (a.type === 'navigate') {
      try {
        await this.goto(a.value!);
      } catch (e) {
        if (!isBlockedNavigation(e) && !isPageTimeout(e)) throw e;
        this.lastError = (e as Error).message.split('\n')[0];
        // t-042: recorded against the edge (its source state and action); the action failed.
        if (!isBlockedNavigation(e)) await this.pageTimeout('navigation', from?.id ?? null, actionLabel(a), a.value!, e);
        return false;
      }
      return true;
    }
    await this.politePause();
    await this.opts.testHooks?.['before-perform']?.(this.page);
    const known = from?.controls.find((c) => c.key === a.controlKey);
    let found = a.controlKey ? await this.findControl(a.controlKey, known?.selector.css, known?.href) : null;
    if (!found && a.controlKey) {
      // Client-rendered pages may re-render right after a load; look once more after a beat.
      if (!(await interruptibleSleep(1000, () => this.hardStopDue()))) throw new PauseInterrupted();
      found = await this.findControl(a.controlKey, known?.selector.css, known?.href);
    }
    if (!found) {
      this.lastError = 'control not found';
      return false;
    }
    const el = found.el;
    // t-056 (review): the one place a control is pressed. The element is judged as it is now, whatever
    // the action was judged as when it was recorded: a first attempt, a retry and a replay alike.
    const refused = this.liveRefusal(a, found, from, stale);
    if (refused !== null) {
      this.lastError = refused;
      this.refusedLive = true;
      await this.release(el);
      return false;
    }
    try {
      await this.bounded('action', () => el.scrollIntoViewIfNeeded({ timeout: 3000 }), this.ownTimeoutStepMs(3000)).catch((e: unknown) => {
        if (e instanceof PauseInterrupted || e instanceof PageStepError) throw e;
      });
      if (a.type === 'click') {
        // Dead-click counting: a control another element covers (an open panel, a backdrop) is not
        // pressed and not a failed action; a probe that cannot run says nothing, and the click goes on.
        const cover = await this.bounded('action', () => hitAt(el)).catch((e: unknown) => {
          if (e instanceof PauseInterrupted || e instanceof PageStepError) throw e;
          return null;
        });
        if (cover !== null && cover !== ANCESTOR_HIT) {
          this.lastCovered = cover;
          this.lastError = `covered by ${cover}`;
          return false;
        }
        // An ancestor drawn over the control (a tap-area wrapper) takes the tap a person makes: press at
        // the control's centre without the actionability check that the wrapper fails (cover.ts).
        const force = cover === ANCESTOR_HIT;
        await this.bounded('action', () => el.click({ timeout: 5000, force }), this.ownTimeoutStepMs(5000));
      } else if (a.type === 'select') {
        await this.bounded('action', () => el.selectOption(a.value!, { timeout: 5000 }), this.ownTimeoutStepMs(5000));
      } else if (a.type === 'type') {
        // Recorded before the fill, so a field that was filled is always on the mask list. Fields of
        // an earlier document are dropped: a new document starts empty.
        const field = await this.bounded('action', () => typedField(el));
        this.typed = [...this.typed.filter((t) => t.doc === field.doc), field];
        // Fill only. Never press Enter: typing must not submit anything.
        await this.bounded('action', () => el.fill(a.value ?? '', { timeout: 5000 }), this.ownTimeoutStepMs(5000));
      }
      return true;
    } catch (e) {
      // Dead-page triage: a dead or stuck page, or a stop, is no failed action: it ends the step.
      if (e instanceof PauseInterrupted || e instanceof PageStepError) throw e;
      this.lastError = (e as Error).message.split('\n')[0];
      return false;
    } finally {
      await this.release(el);
    }
  }

  // ---------- main loop ----------

  private async loop(): Promise<void> {
    this.walkCheckpoint();
    while (this.frontier.size > 0 && !this.flowsDone) {
      if (this.mustStop()) return;
      if (!(await this.politeLoadWait())) continue; // session ended while waiting; top of loop stops
      // t-056: a page that did not close when it was replaced is asked again.
      if (this.leftBehind.size > 0) await this.closeLeftBehind();
      // t-056: a page reloaded under the crawler: the start page's version is read before anything else.
      if (this.reloadSeen !== null && (await this.reloadVersionRead()) === 'stop') return;
      // t-044: too many states recorded without their build confirmed: read the start page's version.
      if (this.versionCheckDue() && (await this.checkStartVersion('periodic')) === 'stop') return;
      // t-042: states whose attempts are confirmed used up are given up before the next pick.
      if (this.giveUpUsedStates()) continue;
      const id = this.nextToExplore();
      const st = this.states.get(id)!;
      this.cutShortHead = null; // popped: no longer pinned
      this.exploring = id;
      let finished: boolean | 'timeout';
      try {
        finished = await this.explore(st);
      } catch (e) {
        if (e instanceof PauseInterrupted || (!isPageTimeout(e) && !isPageReloaded(e))) throw e;
        // t-042: a timeout explore() did not handle itself ends this attempt at the state, recorded against
        // it; the crawl goes on in a fresh page. After too many in a row it stops (abandon), unless the
        // start page loaded: then the attempt is charged like any other, never left at the head uncharged.
        let url = '';
        try {
          url = this.page.url();
        } catch {
          /* no page */
        }
        // t-056: so does a page that reloaded under a page call explore() did not handle itself (a
        // replayed action's control lookup, a collect that kept failing while the state was reached).
        if (isPageReloaded(e)) await this.pageReloaded('explore', st.id, null, url || (st.entryUrl ?? st.url), e);
        else await this.pageTimeout('page', st.id, null, url || (st.entryUrl ?? st.url), e);
        finished = this.abandon ? false : 'timeout';
      }
      this.exploring = null;
      if (finished === 'timeout') {
        // t-042: the attempt is charged. A page that loaded after its last timeout (the start-page check
        // among them) confirms it now; otherwise it is unconfirmed until one does (refunded if the run of
        // timeouts ends the session, and never written to the checkpoint). t-056: an attempt lost to a
        // reload under the crawler is charged the same way, and is confirmed at once unless a run of
        // timeouts is under way: the page did load.
        const n = (this.timeoutAttempts.get(id) ?? 0) + 1;
        this.timeoutAttempts.set(id, n);
        if (this.consecutiveTimeouts > 0) this.unconfirmedAttempts.set(id, (this.unconfirmedAttempts.get(id) ?? 0) + 1);
        if (this.confirmedAttempts(id) >= MAX_STATE_TIMEOUT_ATTEMPTS) {
          this.giveUp(st);
          continue;
        }
        // It stays queued with its untried actions (not pinned at the head) and waits TIMEOUT_RETRY_SPACING turns.
        this.retryTurn.set(id, this.turns + TIMEOUT_RETRY_SPACING + 1);
        this.log(`  ! ${id}: attempt ${n} of ${MAX_STATE_TIMEOUT_ATTEMPTS} ended in ${this.lostToReload ? 'the page reloading under the crawler' : 'a page timeout'}; it stays queued${this.unconfirmedAttempts.has(id) ? ' (unconfirmed until a page loads)' : ''}`);
        this.checkpoint();
        continue;
      }
      if (!finished) {
        // Time ran out mid-state: it stays at the head, ahead of anything it queued, for --resume.
        // Pinned, so an overlay re-score at the checkpoint below cannot move it off the head.
        this.cutShortHead = id;
        this.frontier.keepAtHead(id);
        this.checkpoint();
        continue;
      }
      this.timeoutAttempts.delete(id);
      this.unconfirmedAttempts.delete(id);
      this.retryTurn.delete(id);
      this.doneWith(st);
    }
  }

  /**
   * loop(), carried on after a page step that ran out of time because the process was paused while it
   * ran (HostPauseCut, review A-1): the state being explored stays at the head, uncharged (as after a
   * cut-short step; it is explored again from its untried actions), the page is replaced, and the loop
   * goes on. Nothing is recorded as a page timeout. A stop that came due meanwhile ends it as usual.
   */
  private async loopThroughPauses(): Promise<void> {
    for (;;) {
      try {
        await this.loop();
        return;
      } catch (e) {
        if (!(e instanceof HostPauseCut) || this.stopRequested) throw e;
        this.log(`  ~ ${e.message.replace(/ \(resume to continue\)$/, '')}: not a page timeout; ${this.exploring !== null ? `${this.exploring} stays at the head and ` : ''}the crawl goes on in a fresh page`);
        if (this.exploring !== null) {
          this.cutShortHead = this.exploring;
          this.frontier.keepAtHead(this.exploring);
          this.exploring = null;
        }
        await this.freshPage('after a host pause');
      }
    }
  }

  /** The state leaves the frontier, explored (or given up, t-042), and the checkpoint is written. */
  private doneWith(st: State): void {
    // By id: what the state queued may now outrank it.
    this.frontier.remove(st.id);
    this.exploredThisSession++;
    this.exploredTotal++;
    st.explored = true;
    if (this.walk !== null && this.phase !== 'full') {
      const fell = this.walk.onExploreDone(st.id);
      if (fell.length > 0) this.rescore(`fallback ${fell.join(', ')}`);
    }
    this.walkCheckpoint();
    this.checkpoint();
  }

  /** t-042: a state's attempts that ended in a page timeout and a page load has confirmed since. */
  private confirmedAttempts(id: string): number {
    return (this.timeoutAttempts.get(id) ?? 0) - (this.unconfirmedAttempts.get(id) ?? 0);
  }

  /**
   * t-042: gives up a state after MAX_STATE_TIMEOUT_ATTEMPTS confirmed attempts ended in page timeouts:
   * stats.givenUpStates (with its URL), counted unreachable, marked explored; the crawl moves on.
   */
  private giveUp(st: State): void {
    const n = this.timeoutAttempts.get(st.id) ?? 0;
    this.timeoutAttempts.delete(st.id);
    this.unconfirmedAttempts.delete(st.id);
    this.retryTurn.delete(st.id);
    const url = st.entryUrl ?? st.url;
    this.stats.unreachableStates++;
    (this.stats.givenUpStates ??= []).push({ stateId: st.id, url, attempts: n, at: new Date().toISOString() });
    this.log(`  ! ${st.id}: given up after ${n} attempts ended in page timeouts${this.stats.pageReloads ? ' or reloads' : ''} (${url})`);
    this.doneWith(st);
  }

  /**
   * t-042: gives up every queued state whose last attempt was unconfirmed when it was charged and that
   * a page load since has brought to MAX_STATE_TIMEOUT_ATTEMPTS. Returns true when one was given up.
   */
  private giveUpUsedStates(): boolean {
    let any = false;
    for (const id of [...this.timeoutAttempts.keys()]) {
      if (this.confirmedAttempts(id) < MAX_STATE_TIMEOUT_ATTEMPTS || !this.frontier.has(id)) continue;
      this.giveUp(this.states.get(id)!);
      any = true;
    }
    return any;
  }

  /**
   * The state to explore next: the frontier's head, unless it is waiting out TIMEOUT_RETRY_SPACING after
   * a page timeout (t-042); then the first entry that is not waiting. When every entry waits, the one
   * whose wait ends first (pickNextToExplore).
   */
  private nextToExplore(): string {
    this.turns++;
    const head = this.frontier.peek()!.stateId;
    if (this.retryTurn.size === 0) return head;
    for (const [id, turn] of this.retryTurn) if (turn <= this.turns) this.retryTurn.delete(id);
    if (!this.retryTurn.has(head)) return head;
    return pickNextToExplore(this.frontier.list().map((e) => e.stateId), this.retryTurn);
  }

  /**
   * Try every candidate action on `st`. Returns false if interrupted before the end, 'timeout' when
   * reaching the state (at the start, or again between actions) ended in a page timeout (t-042), or
   * when the page kept reloading under one action's control lookup (t-056): the attempt is over.
   */
  private async explore(st: State): Promise<boolean | 'timeout'> {
    const b = this.cfg.budget;
    this.log(`explore ${st.id} d${st.depth} ${st.route} (${this.states.size} states, ${this.frontier.size} queued, ${Math.round(this.elapsedSec())}s, wall ${Math.round((this.now() - this.startMs) / 1000)}s, paused ${Math.round(this.pausedMs / 1000)}s)`);
    this.timedOut = false;
    const first = await this.reachGated(st);
    if (first === 'stop') return false;
    if (!first) {
      if (this.abandon) return false;
      if (this.timedOut) return 'timeout';
      this.stats.unreachableStates++;
      this.log(`  ! unreachable, skipping`);
      return true;
    }
    let raw: RawPage = first;

    this.addRiskyEdges(st);
    // Links to excluded routes become blocked edges too: never fetched, never traversed (D11). One
    // edge per link: a risky control keeps only its risky edge, and config wins over robots.txt.
    // In-page anchors only scroll, as in candidateActions.
    const here = stripHash(raw.url);
    for (const c of st.controls) {
      if (c.risk || c.visibility === 'hidden' || !c.href || c.href.startsWith('javascript:') || stripHash(c.href) === here) continue;
      const pattern = this.excludedBy(c.href);
      if (pattern === null) continue;
      this.addEdge({
        from: st.id, to: null, action: { type: 'click', controlKey: c.key, value: c.href }, label: actionLabel({ type: 'click', controlKey: c.key, value: null }, c),
        activated: false, risk: 'excluded', targetUrl: c.href, note: `excluded: matches excludeRoutes /${pattern}/`,
      });
    }
    // Links robots.txt disallows become blocked edges too: mapped, never followed (D11).
    for (const c of st.controls) {
      if (c.risk || c.visibility === 'hidden' || !c.href || c.href.startsWith('javascript:') || this.excludedBy(c.href) !== null || this.robotsBlock(c.href) === null) continue;
      this.addEdge({
        from: st.id, to: null, action: { type: 'click', controlKey: c.key, value: c.href }, label: actionLabel({ type: 'click', controlKey: c.key, value: null }, c),
        activated: false, risk: 'robots', targetUrl: c.href, note: 'robots:href',
      });
    }
    // Bounded mode's hard prune, on the depth as it stands (min hops found so far). The only writer
    // of depthCapped: a later lowering never clears it, since the state was never expanded. Full
    // mode skips it: maxDepth is soft there, only depthPenalty x depth in the frontier (D10).
    if (this.mode === 'bounded' && st.depth >= b.maxDepth) {
      this.log(`  depth cap ${b.maxDepth}: not expanding`);
      st.depthCapped = true;
      return true;
    }

    const controls = raw.controls.map((c) => toControl(c, this.safety));
    let candidates = candidateActions(raw.controls, controls, raw.url, this.cfg, (u) => this.robotsBlock(u) !== null);
    if (candidates.length > b.maxActionsPerState) {
      st.actionsCapped = candidates.length - b.maxActionsPerState;
      candidates = candidates.slice(0, b.maxActionsPerState);
    }
    const hrefResult = new Map<string, string | null>();
    let onState = true;

    /** t-044: candidates already performed again after a start-page version check moved the page. */
    const retried = new Set<number>();
    /** t-056: per candidate, the times the page reloaded under its control lookup (MAX_RELOAD_RETRIES_PER_ACTION). */
    const reloads = new Map<number, number>();
    /** t-056: pageMoves when the candidates were collected: an action performed after a later one is stale (perform). */
    const collectedAt = this.pageMoves;
    for (let i = 0; i < candidates.length; i++) {
      const { action, control } = candidates[i];
      if (this.mustStop()) return false;
      // t-056: the page reloaded under the crawler: the start page's version is read at once, before
      // the next action. That leaves the state, which is reached again below.
      if (this.reloadSeen !== null) {
        if ((await this.reloadVersionRead()) === 'stop') return false;
        onState = false;
      }
      const label = actionLabel(action, control);

      // A link to a URL that is already a known entry point needs no click.
      if (action.value && action.type === 'click') {
        const target = stripHash(action.value);
        const known = hrefResult.has(target) ? hrefResult.get(target)! : this.stateByEntryUrl(target);
        if (known) {
          if (known !== st.id) {
            this.addEdge({ from: st.id, to: known, action, label, activated: false, risk: null, targetUrl: action.value, note: 'inferred-from-href' });
          }
          continue;
        }
      }

      if (!onState) {
        this.timedOut = false;
        const back = await this.reachGated(st);
        if (back === 'stop') return false;
        if (!back) {
          if (this.abandon) return false;
          // t-042: lost to a timeout, not to the app: the state stays queued with its untried actions.
          if (this.timedOut) return 'timeout';
          this.log(`  ! lost state ${st.id}; stopping its exploration`);
          return true;
        }
        raw = back;
        onState = true;
      }

      this.robotsAborted.clear();
      this.abortedNavs = [];
      this.redirectBlocked.clear();
      this.navBlocked.clear();
      this.popupNavs = [];
      this.nonHtmlNavs = [];
      const pagesBefore = this.livePages().length;
      let ok: boolean;
      try {
        ok = await this.perform(action, st, this.pageMoves !== collectedAt);
      } catch (e) {
        if (!isPageReloaded(e)) throw e;
        // t-056: the page reloaded (or navigated) by itself while the action's control was looked up:
        // nothing was pressed. Recorded against the edge; the state is reached again in a fresh page and
        // the action tried again, a bounded number of times. Past that the page will not hold still:
        // this attempt at the state is over, and it stays queued like a state lost to a page timeout.
        await this.pageReloaded('action', st.id, label, this.pageUrl() || raw.url, e);
        const n = (reloads.get(i) ?? 0) + 1;
        reloads.set(i, n);
        if (n > MAX_RELOAD_RETRIES_PER_ACTION) {
          this.log(`  x ${label}: the page reloaded under the crawler ${n} times; this attempt at ${st.id} is over`);
          return 'timeout';
        }
        onState = false;
        i--;
        continue;
      }
      // robots.txt (D11) is checked right after the action, and again once the page settled (a late pushState).
      let hit = this.robotsHit(st, action, label) ?? this.nonHtmlHit(st, action, label);
      if (!ok && !hit) {
        const miss = { stateId: st.id, route: st.route, action: label, message: this.lastError.slice(0, 300), at: new Date().toISOString() };
        if (this.lastCovered !== null) {
          this.stats.actionsCovered = (this.stats.actionsCovered ?? 0) + 1;
          const log = (this.stats.coveredActionLog ??= []);
          if (log.length < ACTION_LOG_MAX) log.push({ ...miss, coveredBy: this.lastCovered });
          this.log(`  ~ ${label}: ${this.lastError} (not pressed, not a dead click)`);
          // Nothing was pressed: the page is as it was.
          continue;
        }
        this.stats.actionsFailed++;
        const log = (this.stats.failedActionLog ??= []);
        if (log.length < ACTION_LOG_MAX) log.push(miss);
        this.log(`  x ${label}: ${this.lastError}`);
        // A failed click can still have changed the page; re-check before the next action.
        onState = false;
        continue;
      }
      if (ok) this.stats.actionsPerformed++;
      let after: RawPage | null = null;
      if (!hit) {
        // New tab: record and close it; the action left this page. Its first navigation is walked
        // like any other, so it is given the time to load (or be aborted) first.
        const fresh = this.livePages().slice(pagesBefore);
        if (fresh.length > 0) {
          await Promise.all(fresh.map((p) => this.bounded('popup load wait', () => p.waitForLoadState('domcontentloaded', { timeout: this.cfg.politeness.settleTimeoutMs }), this.ownTimeoutStepMs(this.cfg.politeness.settleTimeoutMs), null).catch((e: unknown) => {
            if (e instanceof PauseInterrupted) throw e;
          })));
          hit = this.robotsHit(st, action, label) ?? this.nonHtmlHit(st, action, label);
          for (const [i, p] of fresh.entries()) {
            // The popup was never loaded: its target is the URL it tried to open.
            const url = this.popupNavs[i] ?? p.url();
            await this.closePopup(p);
            if (!hit) this.addEdge({ from: st.id, to: null, action, label, activated: true, risk: 'outbound', targetUrl: url, note: 'new-tab' });
          }
        }
        if (!hit) {
          try {
            after = await this.settle({ afterAction: true, quality: true });
          } catch (e) {
            if (!isPageReloaded(e)) throw e;
            // t-056: the page the action led to kept reloading while it was collected. Nothing of it
            // is recorded; the reload is recorded against the edge, and the crawl goes on with this
            // state's next action in a fresh page (the action is not tried again: collectSafe already
            // waited out several reloads).
            await this.pageReloaded('settle', st.id, label, this.pageUrl() || raw.url, e);
            this.log(`  x ${label}: the page it led to kept reloading; nothing recorded`);
            onState = false;
            continue;
          }
          hit = this.robotsHit(st, action, label) ?? this.nonHtmlHit(st, action, label);
        }
        // A popup whose page Playwright had not reported yet still left its URL behind.
        if (!hit && fresh.length === 0) {
          for (const url of this.popupNavs) this.addEdge({ from: st.id, to: null, action, label, activated: true, risk: 'outbound', targetUrl: url, note: 'new-tab' });
        }
      }
      // A popup the action opened never outlives it.
      for (const p of this.livePages().slice(pagesBefore)) await this.closePopup(p);
      if (hit || !after) {
        // The page is on an error page or a disallowed URL: nothing of it is recorded or shot.
        onState = false;
        if (hit === 'soft-navigation') {
          // No navigation to undo: return to the source state at once (R23).
          const back = await this.reach(st);
          if (back) {
            raw = back;
            onState = true;
          }
        }
        continue;
      }
      if (!this.safety.isAllowedUrl(after.url)) {
        this.addEdge({ from: st.id, to: null, action, label, activated: true, risk: 'outbound', targetUrl: after.url, note: 'left-app' });
        onState = false;
        continue;
      }
      if (this.isOn(st, after)) continue;
      onState = false;
      // t-044: nothing is recorded from a page of another build. 'moved': the start page was loaded to
      // check (or, t-056, the page reloaded under the version read), so the action is PERFORMED A
      // SECOND TIME, once per action, on the build now in force: a control that was pressed is pressed
      // again. The state is reached again first, and perform() judges the element it finds then
      // (liveRefusal): on a new build the same place may hold a risky control, which is not pressed.
      const gate = await this.versionGate();
      if (gate === 'stop') return false;
      if (gate === 'moved') {
        if (!retried.has(i)) {
          retried.add(i);
          i--;
        }
        continue;
      }

      const { id: newId, parts } = this.sig(after);
      const existing = this.match(newId, parts);
      let toId: string | null = existing?.id ?? null;
      if (!existing) {
        const route = parts.route;
        // maxStates is bounded mode's cap and min(maxStates, hardMaxStates) flows mode's; full mode stops
        // at its overall caps instead (mustStop).
        const tooMany = this.boundedCaps && this.states.size >= Math.min(b.maxStates, this.hardMax);
        const routeFull = (this.routeCounts.get(route) ?? 0) >= b.perRouteCap;
        if (tooMany || routeFull) {
          this.stats.budgetSkips++;
          this.addEdge({ from: st.id, to: null, action, label, activated: true, risk: null, targetUrl: after.url, note: tooMany ? 'budget:max-states' : 'budget:per-route' });
          continue;
        }
        // A new URL is probably addressable; reach() verifies and falls back to replay if not.
        const entryUrl = stripHash(after.url) !== stripHash(st.url) || !st.entryUrl ? after.url : null;
        const ns = await this.addState(after, st.depth + 1, st.id, action, entryUrl);
        if (gate === 'confirmed') this.versionConfirmedStates = this.graph.states.length;
        this.frontier.push(ns.id, ns.depth, ns.route);
        toId = ns.id;
      }
      if (action.value && action.type === 'click') hrefResult.set(stripHash(action.value), toId);
      if (toId && toId !== st.id) {
        this.addEdge({ from: st.id, to: toId, action, label, activated: true, risk: null, targetUrl: null, note: null });
      }
    }
    return true;
  }

  /** Closes a popup, waiting at most PAGE_CLOSE_WAIT_MS (dead-page triage); never throws. */
  private async closePopup(p: Page): Promise<void> {
    await withTimeout(p.close().catch(() => {}), PAGE_CLOSE_WAIT_MS, undefined);
  }

  /** Risky controls become blocked edges: mapped, never pressed. */
  private addRiskyEdges(st: State): void {
    for (const c of st.controls) {
      if (!c.risk || c.visibility === 'hidden') continue;
      this.addEdge({
        from: st.id, to: null, action: { type: 'click', controlKey: c.key, value: c.href }, label: actionLabel({ type: 'click', controlKey: c.key, value: null }, c),
        activated: false, risk: c.risk, targetUrl: c.href, note: c.riskReason,
      });
    }
  }

  /** The context's pages but those being closed after a timeout: the crawler's page, then any popups. */
  private livePages(): Page[] {
    return this.context.pages().filter((p) => !this.closing.has(p));
  }

  private stateByEntryUrl(url: string): string | null {
    for (const s of this.states.values()) {
      if (s.entryUrl && stripHash(s.entryUrl) === url && s.dialogs.length === 0) return s.id;
    }
    return null;
  }
}

/** The fields of CDP's Fetch.requestPaused (request stage) the browser-wide session reads. */
interface PausedRequest {
  requestId: string;
  /** postData: the body when Chromium has it at hand; hasPostData: there is one (empty or not is postData's). */
  request: { url: string; method: string; headers?: Record<string, string>; postData?: string; hasPostData?: boolean };
}

/** Case-insensitive lookup of a single HTTP header value. */
function headerValue(headers: Record<string, string> | undefined, name: string): string | undefined {
  if (!headers) return undefined;
  const want = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) if (k.toLowerCase() === want) return v;
  return undefined;
}

/** A paused request's body as text: null without one, '' for an empty one, undefined when it cannot be read. */
function bodyText(req: { postDataBuffer(): Buffer | null }): string | null | undefined {
  try {
    const b = req.postDataBuffer();
    return b === null ? null : b.toString('latin1');
  } catch {
    return undefined;
  }
}

/** The fields of CDP's Fetch.requestPaused this crawler reads. */
interface PausedResponse {
  requestId: string;
  /** The frame the document is for (F11: the main frame's is judged as HTML or not). */
  frameId?: string;
  request: { url: string; method: string };
  responseStatusCode?: number;
  responseStatusText?: string;
  responseHeaders?: { name: string; value: string }[];
}

/** The page a request belongs to, or null when it has no frame yet (a popup's first navigation). */
function pageOf(req: { frame(): { page(): Page } }): Page | null {
  try {
    return req.frame().page();
  } catch {
    return null;
  }
}

/** True for a request of a page's top-level frame (any page: new tabs too). */
function isTopLevel(req: { frame(): { parentFrame(): unknown } }): boolean {
  try {
    return req.frame().parentFrame() === null;
  } catch {
    // No frame yet: a popup's first navigation (service workers, the other case, are blocked).
    return true;
  }
}

/** Request.isNavigationRequest(), false for a request it cannot answer for (a service worker's). */
function isNavigation(req: { isNavigationRequest(): boolean }): boolean {
  try {
    return req.isNavigationRequest();
  } catch {
    return false;
  }
}

/** The Playwright device whose user agent a viewport's context uses (D9). */
export function uaDeviceFor(vp: Pick<ResolvedViewport, 'class' | 'hasTouch'>): 'Desktop Chrome' | 'iPad (gen 7)' | 'iPhone 13' {
  if (vp.class === 'tablet') return 'iPad (gen 7)';
  if (vp.class === 'mobile' || (vp.class === 'custom' && vp.hasTouch)) return 'iPhone 13';
  return 'Desktop Chrome';
}

/** Snapshot.viewport: the resolved viewport without `source` (C1: Viewport & { class }). */
function snapshotViewport(vp: ResolvedViewport): SnapshotMeta['viewport'] {
  const { source: _source, ...rest } = vp;
  return rest;
}

/**
 * The mode rules every caller shares (the CLI and runCrawlSet check them before the lock):
 * `full` needs a session limit; totals and the chunk state cap belong to `full`, and so does
 * flowsFirst; each is a positive whole number (totals.timeSec: positive seconds). `flows` takes
 * bounded's budgets (its session limit is optional). Throws CrawlModeError.
 */
export function checkModeOptions(
  mode: CrawlMode,
  o: { sessionLimitSec?: number | null; chunkMaxNewStates?: number | null; totals?: { states: number | null; timeSec: number | null } | null; flowsFirst?: boolean },
): void {
  if (mode !== 'bounded' && mode !== 'full' && mode !== 'flows') throw new CrawlModeError(`--mode must be bounded, full or flows (got ${JSON.stringify(mode)})`);
  const totals = o.totals ?? { states: null, timeSec: null };
  if (o.flowsFirst && mode !== 'full') throw new CrawlModeError('--flows-first needs --mode full (--mode flows walks the flows alone)');
  if (mode === 'full') {
    if (o.sessionLimitSec == null) throw new CrawlModeError('--mode full requires --session-limit');
  } else {
    if (o.chunkMaxNewStates != null) throw new CrawlModeError('--chunk-states needs --mode full');
    if (totals.states != null || totals.timeSec != null) throw new CrawlModeError(`--total-states and --total-time need --mode full (${mode} mode is capped by budget.maxStates and timeLimitSec)`);
  }
  if (o.sessionLimitSec != null && !(Number.isFinite(o.sessionLimitSec) && o.sessionLimitSec > 0)) throw new CrawlModeError('--session-limit must be a positive number of seconds');
  const whole = (v: number | null | undefined): boolean => v == null || (Number.isSafeInteger(v) && v >= 1);
  if (!whole(o.chunkMaxNewStates)) throw new CrawlModeError('--chunk-states must be a positive whole number');
  if (!whole(totals.states)) throw new CrawlModeError('--total-states must be a positive whole number');
  if (totals.timeSec != null && !(Number.isFinite(totals.timeSec) && totals.timeSec > 0)) throw new CrawlModeError('--total-time must be a positive number of seconds');
}

export async function crawl(opts: CrawlOptions): Promise<CrawlResult> {
  return new Crawler(opts).run();
}
