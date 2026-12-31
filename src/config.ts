import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { Viewport, ViewportClass } from './model.ts';
// Keep this module free of browser and node:sqlite imports: src/read (bundled by the UI server) depends on it.
import { notPlainCss } from './css-selector.ts';
import type { FrontierWeights, PriorityRule } from './crawl/frontier.ts';
import { loadMeasureConfig, loadPriorities, MAX_PRIORITY_WEIGHT, validateMeasureConfig, validatePriorities, type MeasureConfig } from './measure/config.ts';
import { ariadneHome, isSlug, SLUG_RE } from './paths.ts';
import { isTicketMode, orgGuardErrors, resolveSignIn, signInErrors, ticketConfigErrors, type OrgGuardConfig, type SignInConfig } from './clerk.ts';
import { PinError, pinInputErrors, resolvePin, type PinConfigInput, type ResolvedPin } from './pin.ts';
import { resultGoalErrors, type ResultGoal } from './result-goal.ts';

export type { OrgGuardConfig, ProductionSignIn, SignInConfig } from './clerk.ts';

export interface RoleConfig {
  /** Label stored on the snapshot, e.g. "signed-out" or "trial-user". */
  name: string;
  /** Optional Playwright storageState file produced by a sign-in script for a TEST account. */
  storageState?: string | null;
  /**
   * How `ariadne auth` (and the run queue, before a chunk) signs this role's Clerk test user in and
   * writes `storageState` (docs/auth.md, D16). Fields not given take SIGN_IN_DEFAULTS (src/clerk.ts).
   * A role with signIn crawls only signed in: the crawl stops (interrupted) on a signed-out page.
   * `email` is required, except in mode "ticket" (the production test account), which takes
   * `production` and `acknowledgeProduction` instead.
   */
  signIn?: Partial<SignInConfig>;
  /**
   * Checked after every page settles (PANT-1574): the page's Clerk state. The crawl stops at once
   * (status interrupted) if the active organization is forbidden, differs from `expectOrgId` (null =
   * personal, no org; omitted = the first one seen), or the session is gone. Pages without Clerk pass.
   */
  orgGuard?: OrgGuardConfig | null;
}

/** A WebSocket rule (safety.webSocketBlock). */
export interface WebSocketRule {
  /** Regex source: the sockets (by URL) this rule lets connect, through the crawler's relay. */
  url: string;
  /**
   * The client-to-server frames that may reach the server: JSON objects whose top-level `type` is one
   * of these, exactly (read types; Convex: Connect, ModifyQuerySet, Authenticate, Event). Every other
   * frame is dropped (review finding 13: decided on the parsed type, not on a text pattern).
   */
  allowTypes: string[];
}

/**
 * One named backend action that may reach the server over a relayed socket (safety.webSocketAllowActions):
 * a Convex `Action` frame whose `udfPath` is exactly `name` and which names no component.
 */
export interface WebSocketAllowAction {
  /** The function, exactly as the client sends it (`module:function`, e.g. `autumn:listProducts`). No pattern. */
  name: string;
  /** Why calling it changes nothing (read from the app's source): required, never empty. */
  reason: string;
}

/** safety.clerkDevHandshake: where the app's Clerk development key is read from. */
export interface ClerkDevHandshakeConfig {
  /** Paths on the start origin, tried in order, whose page source carries the publishable key (e.g. /sign-in). */
  keyPaths: string[];
  /**
   * Allow clerk-js's environment touch (`POST <Frontend API>/v1/environment?..._method=PATCH`) to the
   * Frontend API host the app's development key decodes to, and nothing else (docs/auth.md). Without it
   * clerk-js falls back to a default environment (Organizations off) and its dev prompt covers the page.
   * Default false.
   */
  allowEnvironmentTouch?: boolean;
}

export interface BudgetConfig {
  maxStates: number;
  maxDepth: number;
  /** Wall-clock limit for one crawl, in seconds. */
  timeLimitSec: number;
  /** Max distinct states that share one normalized route. */
  perRouteCap: number;
  /** Max actions tried from a single state. */
  maxActionsPerState: number;
  /** Max option values tried per <select>. */
  maxSelectOptions: number;
  /**
   * Max replays chained to reach a state that has no working entry URL (parent, its parent, ...).
   * Past it the state is unreachable (D10): parent/via keep the first discovery path, which can be
   * longer than State.depth. Default 10. Bounded mode never goes below its old guard, maxDepth + 2
   * (effectiveReplayChainLimit in src/crawl/depth.ts); other modes use this value alone.
   */
  replayChainLimit: number;
  /**
   * The per-member state ceiling of every mode that ignores maxStates (`full`): the crawl stops,
   * budget-exhausted with stopReason 'hard state ceiling', once the graph holds this many states.
   * A positive integer up to MAX_HARD_MAX_STATES (5000), default 5000; it cannot be switched off
   * (SEC MOD-7). `--total-states` stops earlier, never later. Bounded mode keeps maxStates as its cap.
   */
  hardMaxStates: number;
}

/**
 * The run queue's settings for crawls of this config (crawl-run-queue, C9). They say how queued chunks
 * are scheduled and guarded, not what is crawled, so configHash leaves them out.
 */
export interface QueueConfig {
  /**
   * SEC MOD-7: the worker stops (resumably for the member, finally for the job: 'failed' / 'internal'
   * / 'disk floor') when free space on the runs-root filesystem is below this many bytes, checked
   * before each cycle and every 50 new states. A positive integer, default 10 GiB; it cannot be
   * switched off.
   */
  minFreeBytes: number;
  /**
   * t-031: what the worker does when a member's app version differs from the one its previous chunk
   * saw. 'warn' (default) logs it, shows it in the job status and runs the chunk; 'refuse' runs no
   * chunk and fails the job 'stale-graph'.
   */
  appVersionChange: 'warn' | 'refuse';
  /**
   * Dead-page triage, review round 2 (N2): how long, in seconds, a job may go on not reading its start
   * page's app version before it fails ('internal', with a message naming the cause). Applies when the
   * version must be known before a chunk runs: under appVersionChange 'refuse' once a previous chunk
   * recorded one, and on a member's first chunk in either mode. Meanwhile the job backs off (60 s,
   * doubled each time, at most 10 minutes) and runs no chunk; a reading that works resets it. Counted
   * from the first failed reading in a row. A positive integer, default 14400 (4 hours).
   */
  appVersionUnknownLimitSec: number;
}

/**
 * The highest budget.hardMaxStates a config may set (SEC MOD-7: a ceiling above it would not be a
 * ceiling). 5000 because graph.json and checkpoint.json are each written as one JSON string, and V8
 * caps a string at 2^29-24 characters: at flayr desktop density graph.json passes it between 8,200 and
 * 8,500 states and checkpoint.json between 13,600 and 13,750 (performance audit, Epic 1). At 5000
 * states they are about 59% and 37% of it. Streaming the writes (triage t-046) would lift this.
 */
export const MAX_HARD_MAX_STATES = 5000;

/**
 * Why `v` is not a valid budget.hardMaxStates, or null. SEC MOD-7: a full crawl is never unbounded, so
 * null, 0, 'unlimited', any non-integer and anything above MAX_HARD_MAX_STATES are refused.
 */
function hardMaxStatesError(v: unknown): string | null {
  if (Number.isInteger(v) && (v as number) >= 1 && (v as number) <= MAX_HARD_MAX_STATES) return null;
  return `budget.hardMaxStates must be a positive integer up to ${MAX_HARD_MAX_STATES}: the full-mode state ceiling cannot be switched off, ` +
    `and above ${MAX_HARD_MAX_STATES} states graph.json and checkpoint.json, each written as one JSON string, can pass V8's maximum string length (docs/graph-schema.md, "Size limit")`;
}

/**
 * The state ceiling full mode enforces for `budget`: its hardMaxStates, or the default (5000) when a
 * caller that skipped validate() left it out. A value that is present but invalid throws ConfigError,
 * so a crawl never runs without a ceiling (SEC MOD-7).
 */
export function hardStateCeiling(budget: Partial<Pick<BudgetConfig, 'hardMaxStates'>> | null | undefined): number {
  const v = budget?.hardMaxStates;
  if (v === undefined) return DEFAULTS.budget.hardMaxStates;
  const err = hardMaxStatesError(v);
  if (err !== null) throw new ConfigError(`Invalid config:\n  - ${err}`);
  return v;
}

export interface PolitenessConfig {
  /** Pause before every action and navigation, in ms. */
  actionDelayMs: number;
  /** Max time to wait for the page to settle after an action, in ms. */
  settleTimeoutMs: number;
  navigationTimeoutMs: number;
  /** Do not start (or pause) while the 1-minute load average is above this. 0 disables. */
  maxLoadAvg: number;
  /** How long to wait between load checks, in seconds. */
  loadWaitSec: number;
}

export interface SafetyConfig {
  /** Origins that count as "inside the app". The start URL's origin is always included. */
  allowedOrigins: string[];
  /** Accessible-name patterns (case-insensitive regex source): destructive on ANY control, links included. */
  destructivePatterns: string[];
  /** Name patterns that are destructive on non-link controls (buttons, menu items). A same-origin
   * link with this name only navigates (GET), so it is followed. */
  actionPatterns: string[];
  /** Name patterns for actions that leave the app or start third-party auth. */
  outboundPatterns: string[];
  /** Name patterns for actions that end the session (sign out). */
  sessionPatterns: string[];
  /** Never press a submit control inside a <form>. */
  blockFormSubmit: boolean;
  /** Requests whose URL matches any of these (regex source) are aborted: third-party analytics and
   * ad pixels, so the crawler never pollutes the target's analytics. */
  blockRequestPatterns: string[];
  /** Abort every non-GET/HEAD/OPTIONS HTTP request unless its URL matches mutatingAllowPatterns. */
  blockMutatingRequests: boolean;
  mutatingAllowPatterns: string[];
  /**
   * WebSockets (D3, D16). Every WebSocket is closed before it connects, except one whose URL matches a
   * rule's `url`: that one is opened by the crawler itself (wss, port 443, public address only) and
   * relayed, and every client-to-server frame that is not a JSON object whose `type` is one of the
   * rule's `allowTypes` is dropped. Convex sends its mutations and actions over such a socket, which the HTTP guard
   * never sees. Default []: every socket closed, as before.
   */
  webSocketBlock: WebSocketRule[];
  /**
   * D16 (round 2): Convex `Action` frames that may still reach the server over a socket a
   * webSocketBlock rule relays, by exact function name, each with the reason it changes nothing.
   * Only `Action` frames: a `Mutation` (or any other type outside allowTypes) is never let through by
   * this list. Every frame let through is counted and logged by name. Default []: every Action dropped.
   */
  webSocketAllowActions: WebSocketAllowAction[];
  /**
   * Clerk development instances (D16): a fresh browser is sent off-origin once, to
   * `<frontend API>/v1/client/handshake`, and back. When set, the app's development key is read from
   * one of `keyPaths` before the first navigation, and exactly that handshake, to the Frontend API
   * host the key decodes to, is allowed; every other redirect hop off the allowed origins is refused
   * (a blocked edge). A production key (pk_live_) is refused. Default null: off.
   */
  clerkDevHandshake: ClerkDevHandshakeConfig | null;
  /** Extra name patterns that are always allowed even if another rule matches (use sparingly). */
  allowPatterns: string[];
  /** Honour robots.txt on every allowed origin (D11). Turning it off needs robotsOptOutReason. */
  respectRobots: boolean;
  /** Why this target is crawled without robots.txt (our own targets only). Required when respectRobots is false. */
  robotsOptOutReason: string | null;
}

export interface TypingRule {
  /** Regex source matched against the control's accessible name or input type. */
  match: string;
  value: string;
}

export interface SignatureConfig {
  /** Query parameters dropped from routes (regex source, matched against the key). */
  ignoreQueryParams: string[];
  /** CSS selectors whose contents never affect the signature (feeds, tickers, ads). Plain CSS only, like `screenshots.maskSelectors`. */
  ignoreSelectors: string[];
  /** Jaccard overlap above which two same-route states with churned controls merge. 1 disables. */
  similarityThreshold: number;
}

export interface ScreenshotsConfig {
  /** Record one full-page screenshot per new state, in `<runDir>/screens/`. */
  enabled: boolean;
  /**
   * Extra CSS selectors painted over in every screenshot, in every frame. They add to the always-on
   * mask set (password, one-time-code and card fields, and every field the crawler typed into) and
   * to `signature.ignoreSelectors`; they can never take a mask away. Plain CSS only: Playwright
   * syntax (`>>`, `text=`, `xpath=`, `//…`) is a config error, and a selector the browser does not
   * parse leaves every state without a screenshot. Masking fails closed.
   */
  maskSelectors: string[];
  /** Capture height cap in CSS px: a taller page is clipped from the top. A positive integer; it cannot be switched off. */
  maxHeightPx: number;
}

/** The per-screen measures that feed the digest's complexity score (`ariadne digest`; see docs/measures.md). */
export const SCREEN_MEASURE_KEYS = [
  'controls', 'controlsAboveFold', 'words', 'sections', 'fields', 'requiredFields', 'depth', 'modals', 'linksOut',
  'contrastFailures',
] as const;
export type ScreenMeasureKey = (typeof SCREEN_MEASURE_KEYS)[number];

export const FLOW_MEASURE_KEYS = ['steps', 'clicks', 'typingFields', 'screens', 'branches', 'deadEnds'] as const;
export type FlowMeasureKey = (typeof FLOW_MEASURE_KEYS)[number];
/** Measures only a flow with a result goal has (src/result-goal.ts): press to result, and flow start to result, in ms. */
export const RESULT_MEASURE_KEYS = ['resultMs', 'timeToResultMs'] as const;
export type ResultMeasureKey = (typeof RESULT_MEASURE_KEYS)[number];

/** Matches a state. Every given field must match (regex sources, case-insensitive; `id` is exact). */
export interface StateMatch {
  id?: string;
  route?: string;
  title?: string;
  heading?: string;
  dialog?: string;
}

/** A flow's goal: the state to reach and, optionally, the result that must appear there after the
 * final action is pressed (`result`, src/result-goal.ts). A goal with only `result` is reached on the
 * start state. */
export interface FlowGoal extends StateMatch {
  result?: ResultGoal;
}

/** A key flow. Either `goal` (shortest path from `start`, through each `via` in order) or `steps`
 * (edge-label regexes followed in order from `start`). `finalAction` is a mapped-but-never-pressed
 * edge on the last state that completes the flow (e.g. "Get started", "Publish"). With `goal.result`
 * the crawler presses it after the crawl and waits for the result (docs/measures.md "Result goals"). */
export interface FlowSpec {
  name: string;
  description?: string;
  start?: StateMatch;
  via?: StateMatch[];
  goal?: FlowGoal;
  steps?: string[];
  finalAction?: string;
}

/**
 * Settings of `ariadne digest` (the `measure` config key; PANT-1388). Not the measure config of
 * `ariadne measure`, which is `MeasureConfig` in src/measure/config.ts and the `measureConfig` key.
 */
export interface DigestConfig {
  /** Weight of each measure in the complexity score. 0 drops a measure. */
  weights: Record<ScreenMeasureKey, number>;
  /** Value at which a measure contributes half its weight: n = x / (x + scale). */
  scales: Record<ScreenMeasureKey, number>;
  thresholds: {
    /** A screen is "heavy" when its score, or any listed measure, reaches the threshold. */
    screen: { score: number } & Partial<Record<ScreenMeasureKey, number>>;
    /** A flow is "long" when any listed measure reaches the threshold. `resultMs` and
     * `timeToResultMs` apply to flows with a result goal only. */
    flow: Partial<Record<FlowMeasureKey | ResultMeasureKey, number>>;
  };
  flows: FlowSpec[];
  /** Generic CTA labels (PANT-3228; docs/measures.md "Generic CTA labels"). Not part of the score. */
  genericCtas: GenericCtaConfig;
  /** The UI-law measures (PANT-3229; docs/measures.md "UI laws"). Reported, not scored. */
  laws: UiLawsConfig;
}

/** `measure.laws`: the thresholds the digest judges the UI-law measures by. */
export interface UiLawsConfig {
  /** Von Restorff: primary-styled actions a screen should have in its first viewport (more is flagged). */
  primaryActionsTarget: number;
  /** An action is primary-styled when its fill reaches this WCAG ratio against its surround. */
  primaryMinRatio: number;
  /** 60-30-10: a colour beyond the top two counts as accent when its OKLCH chroma reaches this. */
  accentMinChroma: number;
  /** 60-30-10: the accent share above which a screen is flagged (the rule says about 10%). */
  accentMaxShare: number;
  /** Zeigarnik: a flow with more steps than this must show its progress on every step. */
  progressMinSteps: number;
}

/**
 * Which button and link labels count as generic. The list is `labels` plus `add`, minus `drop`; a
 * product that wants its own list replaces `labels`, one that wants a tweak uses `add` and `drop`.
 * Matching ignores case, repeated spaces and trailing punctuation (src/digest.ts normalizeCtaLabel).
 */
export interface GenericCtaConfig {
  labels: string[];
  add: string[];
  drop: string[];
}

/** The default generic CTA labels (PANT-3228). Plain in-app verbs (Save, Next, Cancel, Close) are not on it. */
export const DEFAULT_GENERIC_CTA_LABELS = [
  'Get started', 'Learn more', 'Sign up', 'Submit', 'Click here', 'Contact us', 'Book a call', 'Join now',
  'View pricing', 'Read more', 'Continue',
];

export interface ThemeConfig {
  name: string;
  /** prefers-color-scheme emulation. */
  colorScheme?: 'light' | 'dark' | 'no-preference';
  /** localStorage entries set before any page script runs (next-themes reads `theme`). */
  localStorage?: Record<string, string>;
  /** Class expected on <html> once the theme applied; if missing the state is "theme-not-applied". */
  expectHtmlClass?: string;
}

export interface ContrastConfig {
  themes: ThemeConfig[];
  /** axe-core rule ids to run. */
  rules: string[];
  /** Max states audited per run (those with an entry URL first, shallowest first). */
  maxStates: number;
  /** Max failing elements kept per state and theme (all are counted). */
  maxNodesPerState: number;
  /** prefers-reduced-motion for the audit. 'reduce' (default) stops CSS entrance animations that
   * honour it, so axe sees settled colours. Scroll-driven opacity (flayr's home card stack) is not
   * affected: axe measures what is on screen at the audit's scroll position. */
  reducedMotion: 'reduce' | 'no-preference';
  /** Also take one viewport screenshot per state and theme and read the action fills and colour
   * share off it, for the UI-law measures (PANT-3229). On by default. */
  uiLaws: boolean;
}

/**
 * Motion grading (D22, beta; docs/decisions.md). Off by default: the section is the beta switch.
 * `enabled` turns on `ariadne motion` (the post-crawl motion pass) and `observeCrawl` the crawler's
 * observation of the presses it makes anyway (motion-edges.json). Neither changes what is crawled, so
 * configHash leaves the whole section out, like `contrast`.
 */
export interface MotionConfig {
  enabled: boolean;
  /** Record what crawl presses start animating (declared timing only) into motion-edges.json. Needs `enabled`. */
  observeCrawl: boolean;
  /** Most hover and focus probes per state (the `load` probe is extra). */
  maxProbesPerState: number;
  /** Most states the motion pass visits (one state per route first). */
  maxStates: number;
  /** Longest wait (ms) for finite animations to finish after a load. */
  settleCapMs: number;
  /**
   * The motion panel (advisory; `ariadne motion panel`, separate from the pass). It runs on the user's
   * own API key and spend limit: Ariadne ships no key and spends nothing of its own.
   */
  panel: MotionPanelConfig;
}

export interface MotionPanelConfig {
  /** The name of the environment variable holding the user's API key (never the key itself). */
  keyEnv: string;
  /** The user's spend limit (USD) for one panel run. Required to run the panel; there is no default. */
  maxUsd: number | null;
  /** A judges file of the user's own instead of the 30 default judges (scenarios/motion/judges.yaml). */
  judges: string | null;
  /** The user's own panel program as an argv array (no shell): frames and context as JSON on stdin. */
  command: string[] | null;
}

/** Bounds of the motion section (D22). */
export const MAX_MOTION_PROBES_PER_STATE = 200;
export const MAX_MOTION_SETTLE_CAP_MS = 60_000;

/**
 * `ariadne diff` (PANT-1392): how two snapshots of one target, role and viewport are compared after
 * a release. Thresholds only decide what is listed as up or down; every count is reported.
 */
export interface DiffConfig {
  /** A screen's complexity score (0-100, the digest's) must move by at least this to count as up or down. */
  minScoreDelta: number;
  /** A screen's control count must move by at least this to count as up or down. */
  minControlsDelta: number;
  /** A flow's step count must move by at least this to count as longer or shorter. */
  minStepsDelta: number;
  /** Most rows per list in the markdown report (the JSON report keeps every row). */
  maxListed: number;
  /** Route patterns (regex source against the route without its query) the new snapshot must reach. */
  expectRoutes: string[];
  /** Pixel change per screen from the two runs' own screenshots (PANT-3584, D19 amendment). Report only: never scored or gated. */
  pixels: DiffPixelsConfig;
}

/** `diff.pixels`: compare the stored screenshots of screens present in both snapshots with odiff. */
export interface DiffPixelsConfig {
  enabled: boolean;
  /** 'changed': only the screens listed as more complex or simpler; 'all': every screen in both snapshots. */
  scope: 'changed' | 'all';
  /** odiff's colour difference threshold, 0-1 (smaller is stricter). */
  threshold: number;
  /** A screen looks different when at least this share of its pixels (0-100) changed. */
  minPercent: number;
}

/** A named thing a person may ask how to do ("connect an ad account"). Read by the guide (PANT-1391). */
export interface GuideGoal {
  name: string;
  description?: string;
  /** Other ways people phrase it ("sign up", "create an account"). Matched like the name. */
  aliases?: string[];
  /** The screen state that means "done". Give `goal`, `finalAction`, or both. */
  goal?: StateMatch;
  /** Regex over edge labels: the control that finishes the task (often mapped-but-never-pressed,
   * e.g. "Get started"). The guide highlights it as the last step; it never presses it. */
  finalAction?: string;
}

export interface GuideConfig {
  /** Named goals. measure.flows are goals too (with `useFlows`), so key flows need no repeat. */
  goals: GuideGoal[];
  useFlows: boolean;
  /** Free-text goals match screens and controls by words; below this score (0..1) there is no match. */
  minScore: number;
  /** Alternatives returned with each answer, so an agent can ask "did you mean…". */
  maxAlternatives: number;
  /** Words ignored when matching free text ("how do I …"). */
  stopWords: string[];
  server: {
    host: string;
    port: number;
    /** Origins allowed to call the API from a browser (CORS). Empty = same-origin only; "*" = any. */
    corsOrigins: string[];
    /** Drift reports are appended here as JSON lines (relative to the working directory). */
    driftLog: string;
    maxBodyBytes: number;
  };
}

export interface CrawlConfig {
  target: string;
  startUrl: string;
  role: RoleConfig;
  viewports: Record<string, Viewport>;
  budget: BudgetConfig;
  politeness: PolitenessConfig;
  safety: SafetyConfig;
  signature: SignatureConfig;
  /** Typing actions to try. Empty means the crawler never types. */
  typing: TypingRule[];
  /** Route patterns (regex source against pathname) never visited. A state on one, or with a frame on one, gets no screenshot. */
  excludeRoutes: string[];
  /** Directory for run outputs (graph.json, graph.sqlite, checkpoint). */
  outDir: string;
  /** Full-page screenshot per state. In a config file, a bare `true` or `false` sets only `enabled`. */
  screenshots: ScreenshotsConfig;
  headless: boolean;
  /**
   * Launch Chromium with a fake camera and microphone that it grants without asking
   * (`--use-fake-device-for-media-stream`, `--use-fake-ui-for-media-stream`), so a "Start preview" or
   * "Listen" button works in a headless crawl and its result goal can be measured. Default false.
   * Part of configHash only when true.
   */
  fakeMediaDevices: boolean;
  userAgentSuffix: string;
  /**
   * The target's measure config (C4), or null. loadConfig fills it from `--measure-config`, else from
   * `<configDir>/<target>.measure.json` when that file exists. Its content (never its path) is part
   * of configHash; the crawler's live goal hook reads its flows.
   */
  measureConfig: MeasureConfig | null;
  /**
   * Frontier weights (D10, C8): priority = user + goal x weights.goal + novelty - depthPenalty x depth.
   * `bounded` mode uses goal only (novelty and depthPenalty are forced to 0), `flows` goal and
   * depthPenalty. Each must be finite. `plateau` (config only; the C8 FrontierWeights type is
   * unchanged) is how many explores without a new best goal score a walkthrough tolerates before it
   * falls back to its goal feature (crawl-mode-flows, default 25).
   */
  frontier: FrontierConfig;
  /**
   * Priority rules (C4 PrioritiesFile rules): `<configDir>/<target>.priorities.json` (or
   * `--priorities <file>`) first, then each `--priority <pattern=weight>` flag. A matching route rule
   * adds its weight to a state's frontier priority; a feature rule adds it to states whose live
   * feature (src/crawl/walkthrough.ts LiveFeatureMap) is its id. Part of configHash by content.
   */
  priorityRules: PriorityRule[];
  /** Run-queue settings (crawl-run-queue). Not part of configHash. */
  queue: QueueConfig;
  /**
   * The pinned deployment this config crawls (docs/pinned-crawls.md, D17), resolved by loadConfig from
   * the file's `pin` section: the start URL and the sign-in origin come from it, and every snapshot
   * cites it. null for a config without a pin. Not part of configHash (the start URL carries the deployment).
   */
  pin: ResolvedPin | null;
  /**
   * The flow suggester (flow-suggester): rule-based candidate flows written to
   * runs/<id>/suggestions.json while the crawl runs. It only reads captured pages, so it never changes
   * what is crawled. Part of configHash only where it differs from its defaults.
   */
  suggest: SuggestConfig;
  /**
   * In-crawl quality facts and in-page axe collector (story quality-facts-collector, Decision 32
   * ruling 5). Read-only on the already-open page, so it never changes what is crawled. Part of
   * configHash only where it differs from its defaults.
   */
  quality: QualityConfig;
  /**
   * Post-crawl tool settings: `measure` for `ariadne digest` (PANT-1388), `contrast` for the contrast
   * pass, `guide` for `ariadne guide` (PANT-1391). They say how a finished snapshot is read, not what
   * is crawled, so configHash leaves all three out. `diff` (`ariadne diff`, PANT-1392) is the same
   * kind of setting and is left out too.
   */
  measure: DigestConfig;
  contrast: ContrastConfig;
  guide: GuideConfig;
  diff: DiffConfig;
  /**
   * Motion grading (D22, beta), off by default. It says how a snapshot is read or observed, not what
   * is crawled, so configHash leaves it out entirely, like `contrast`.
   */
  motion: MotionConfig;
}

/** The `quality` config section (quality-facts-collector). */
export interface QualityConfig {
  /** Record per-control quality facts into sibling quality-facts.json (default true). */
  facts: boolean;
  /** Run in-page axe-core (color-contrast + WCAG 2.2 AA) and fill State.styles, contrastSamples, audits (default true). */
  axe: boolean;
}

/** The `suggest` config section (flow-suggester). */
export interface SuggestConfig {
  /** Run the suggester and write suggestions.json (default true). */
  enabled: boolean;
  /** Betweenness for the betweenness-entry rule is computed once per this many new states, and once at each crawl end (default 25). */
  betweennessEvery: number;
}

/** The default suggest.betweennessEvery. */
export const DEFAULT_BETWEENNESS_EVERY = 25;
/** The largest suggest.betweennessEvery. */
export const MAX_BETWEENNESS_EVERY = 1_000_000;

/** The `frontier` config section: the C8 weights plus the walkthrough plateau. */
export type FrontierConfig = FrontierWeights & { plateau: number };

/** The default frontier.plateau (crawl-mode-flows). */
export const DEFAULT_PLATEAU = 25;
/** The largest frontier.plateau. */
export const MAX_PLATEAU = 1_000_000;

/** The viewport presets (D9). `phone` is an alias for `mobile` (VIEWPORT_ALIASES). */
export const DEFAULT_VIEWPORTS: Record<string, Viewport> = {
  desktop: { name: 'desktop', width: 1440, height: 900 },
  tablet: { name: 'tablet', width: 768, height: 1024, isMobile: true, hasTouch: true },
  mobile: { name: 'mobile', width: 390, height: 844, isMobile: true, hasTouch: true },
};

export const DEFAULTS: Omit<CrawlConfig, 'target' | 'startUrl'> = {
  role: { name: 'signed-out', storageState: null },
  viewports: DEFAULT_VIEWPORTS,
  budget: {
    maxStates: 200,
    maxDepth: 6,
    timeLimitSec: 1800,
    perRouteCap: 8,
    maxActionsPerState: 60,
    maxSelectOptions: 3,
    replayChainLimit: 10,
    hardMaxStates: 5000,
  },
  politeness: {
    actionDelayMs: 750,
    settleTimeoutMs: 4000,
    navigationTimeoutMs: 30000,
    maxLoadAvg: 30,
    loadWaitSec: 60,
  },
  safety: {
    allowedOrigins: [],
    destructivePatterns: [
      'publish', '\\bpay\\b', 'payment', 'checkout', 'purchase', '\\bbuy\\b', 'place order', 'donate',
      'delete', 'remove', 'destroy', 'deactivate', 'cancel (subscription|plan|account)', 'unsubscribe',
      'refund', 'transfer', 'approve', 'reject',
    ],
    actionPatterns: [
      '\\bpost\\b', 'subscribe', 'upgrade', 'start (free )?trial', 'discard', 'archive', 'invite',
      '\\bsend\\b', 'submit', 'confirm', 'schedule', 'share', 'boost', 'report', 'save', 'create',
      'add to cart', '\\bbook\\b', 'reserve', 'apply', '\\bjoin\\b', '\\bfollow\\b', '\\blike\\b', '\\bvote\\b', 'claim', 'redeem',
    ],
    outboundPatterns: [
      'continue with', 'sign (in|up) with', 'log ?in with', 'connect (to|with)?\\s*(google|facebook|meta|instagram|tiktok|x|twitter|linkedin|apple|github|microsoft|stripe|shopify)',
    ],
    sessionPatterns: ['sign ?out', 'log ?out'],
    blockFormSubmit: true,
    blockRequestPatterns: [
      'posthog\\.com', 'google-analytics\\.com', 'analytics\\.google\\.com', 'googletagmanager\\.com',
      'doubleclick\\.net', 'googleadservices\\.com', 'facebook\\.(com|net)/(tr|signals)', 'connect\\.facebook\\.net',
      'analytics\\.tiktok\\.com', 'redditstatic\\.com', 'alb\\.reddit\\.com', 'pixel-config\\.reddit\\.com',
      'snap\\.licdn\\.com', 'px\\.ads\\.linkedin\\.com', 'ads-twitter\\.com', 'analytics\\.twitter\\.com',
      'ct\\.pinterest\\.com', 's\\.pinimg\\.com', 'sc-static\\.net', 'tr\\.snapchat\\.com', 'r\\.wdfl\\.co',
      'partnerstack\\.com', 'getrewardful\\.com', 'sentry\\.io', '/api/csp-report', 'vercel-insights', '/_vercel/insights',
      '/_vercel/speed-insights',
    ],
    blockMutatingRequests: true,
    mutatingAllowPatterns: [],
    webSocketBlock: [],
    webSocketAllowActions: [],
    clerkDevHandshake: null,
    allowPatterns: [],
    respectRobots: true,
    robotsOptOutReason: null,
  },
  signature: {
    ignoreQueryParams: ['^utm_', '^ref$', '^fbclid$', '^gclid$', '^_rsc$', '^redirect_url$', '^__clerk'],
    ignoreSelectors: [],
    similarityThreshold: 0.85,
  },
  typing: [],
  excludeRoutes: [],
  outDir: 'runs',
  screenshots: { enabled: true, maskSelectors: [], maxHeightPx: 32000 },
  headless: true,
  fakeMediaDevices: false,
  userAgentSuffix: 'Ariadne-crawler (+https://github.com/mdostal/ariadne)',
  measureConfig: null,
  frontier: { goal: 1, novelty: 0.5, depthPenalty: 0.1, plateau: DEFAULT_PLATEAU },
  priorityRules: [],
  queue: { minFreeBytes: 10 * 1024 ** 3, appVersionChange: 'warn', appVersionUnknownLimitSec: 4 * 3600 },
  pin: null,
  suggest: { enabled: true, betweennessEvery: DEFAULT_BETWEENNESS_EVERY },
  quality: { facts: true, axe: true },
  measure: {
    // Why these numbers: docs/measures.md. Controls and words dominate how heavy a screen feels;
    // contrast failures are weighted like fields because each one is a barrier for some readers.
    weights: {
      controls: 3, controlsAboveFold: 1, words: 2, sections: 1, fields: 2, requiredFields: 1, depth: 1, modals: 1,
      linksOut: 0.5, contrastFailures: 2,
    },
    scales: {
      controls: 60, controlsAboveFold: 25, words: 600, sections: 8, fields: 6, requiredFields: 4, depth: 3, modals: 2,
      linksOut: 10, contrastFailures: 5,
    },
    thresholds: {
      screen: { score: 55, controls: 100, controlsAboveFold: 40, words: 1500, fields: 12, contrastFailures: 10 },
      flow: { steps: 10, clicks: 10, typingFields: 8, screens: 6, resultMs: 3000 },
    },
    flows: [],
    genericCtas: { labels: DEFAULT_GENERIC_CTA_LABELS, add: [], drop: [] },
    laws: { primaryActionsTarget: 1, primaryMinRatio: 3, accentMinChroma: 0.06, accentMaxShare: 0.15, progressMinSteps: 3 },
  },
  contrast: {
    themes: [
      { name: 'light', colorScheme: 'light' },
      { name: 'dark', colorScheme: 'dark' },
    ],
    rules: ['color-contrast'],
    maxStates: 200,
    maxNodesPerState: 25,
    reducedMotion: 'reduce',
    uiLaws: true,
  },
  guide: {
    goals: [],
    useFlows: true,
    minScore: 0.5,
    maxAlternatives: 3,
    stopWords: [
      'how', 'do', 'does', 'i', 'can', 'to', 'the', 'a', 'an', 'my', 'me', 'where', 'is', 'are', 'what', 'find',
      'go', 'get', 'page', 'screen', 'please', 'want', 'show', 'see', 'view', 'look', 'visit', 'open', 'reach', 'of', 'in', 'on', 'for', 'and', 'with', 'it', 'you',
    ],
    server: { host: '127.0.0.1', port: 8790, corsOrigins: [], driftLog: 'runs/guide-drift.jsonl', maxBodyBytes: 16384 },
  },
  diff: {
    minScoreDelta: 2,
    minControlsDelta: 5,
    minStepsDelta: 1,
    maxListed: 50,
    expectRoutes: [],
    pixels: { enabled: true, scope: 'changed', threshold: 0.1, minPercent: 0.05 },
  },
  motion: {
    enabled: false,
    observeCrawl: false,
    maxProbesPerState: 12,
    maxStates: 200,
    settleCapMs: 3000,
    panel: { keyEnv: 'ANTHROPIC_API_KEY', maxUsd: null, judges: null, command: null },
  },
};

type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Deep merge where arrays and scalars from `over` replace those in `base`. */
export function merge<T>(base: T, over: unknown): T {
  if (!isPlainObject(over)) return (over === undefined ? base : over) as T;
  if (!isPlainObject(base)) return over as T;
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(over)) {
    out[k] = merge((base as Record<string, unknown>)[k], v);
  }
  return out as T;
}

/** A config or argument the user must fix; the CLIs report it as the stable code 'invalid-config'. */
export class ConfigError extends Error {
  readonly code = 'invalid-config' as const;
}

const SCREENSHOT_KEYS = ['enabled', 'maskSelectors', 'maxHeightPx'];
const QUEUE_KEYS = ['minFreeBytes', 'appVersionChange', 'appVersionUnknownLimitSec'];
const FRONTIER_KEYS = ['goal', 'novelty', 'depthPenalty'];
const FRONTIER_SETTINGS = [...FRONTIER_KEYS, 'plateau'];
const SUGGEST_KEYS = ['enabled', 'betweennessEvery'];
const QUALITY_KEYS = ['facts', 'axe'];
const DIFF_KEYS = ['minScoreDelta', 'minControlsDelta', 'minStepsDelta', 'maxListed', 'expectRoutes', 'pixels'];
const DIFF_PIXELS_KEYS = ['enabled', 'scope', 'threshold', 'minPercent'];
const MOTION_KEYS = ['enabled', 'observeCrawl', 'maxProbesPerState', 'maxStates', 'settleCapMs', 'panel'];
const MOTION_PANEL_KEYS = ['keyEnv', 'maxUsd', 'judges', 'command'];
/** An environment variable name, as motion.panel.keyEnv must give it. */
const ENV_NAME_RE = /^[A-Z_][A-Z0-9_]{0,127}$/;

/** Errors in the `motion` section (D22, beta). Every key is checked: an unknown one is named with the known ones. */
function motionConfigErrors(m: unknown): string[] {
  if (!isPlainObject(m)) return [`motion must be { ${MOTION_KEYS.join(', ')} }`];
  const errs: string[] = [];
  for (const k of Object.keys(m)) if (!MOTION_KEYS.includes(k)) errs.push(`motion.${k} is not a setting (known: ${MOTION_KEYS.join(', ')})`);
  for (const k of ['enabled', 'observeCrawl']) if (typeof m[k] !== 'boolean') errs.push(`motion.${k} must be true or false`);
  if (m.observeCrawl === true && m.enabled !== true) errs.push('motion.observeCrawl needs motion.enabled true (motion grading is a beta, off by default)');
  const whole = (k: string, min: number, max: number): void => {
    const v = m[k];
    if (!(Number.isSafeInteger(v) && (v as number) >= min && (v as number) <= max)) errs.push(`motion.${k} must be a whole number from ${min} to ${max}`);
  };
  whole('maxProbesPerState', 1, MAX_MOTION_PROBES_PER_STATE);
  whole('maxStates', 1, MAX_HARD_MAX_STATES);
  whole('settleCapMs', 0, MAX_MOTION_SETTLE_CAP_MS);
  const p = m.panel;
  if (!isPlainObject(p)) {
    errs.push(`motion.panel must be { ${MOTION_PANEL_KEYS.join(', ')} }`);
    return errs;
  }
  for (const k of Object.keys(p)) if (!MOTION_PANEL_KEYS.includes(k)) errs.push(`motion.panel.${k} is not a setting (known: ${MOTION_PANEL_KEYS.join(', ')})`);
  // The name of a variable, never the key: a value that is not a variable name is refused without being echoed.
  if (typeof p.keyEnv !== 'string' || !ENV_NAME_RE.test(p.keyEnv)) errs.push('motion.panel.keyEnv must name an environment variable (A-Z, 0-9, _), never hold the key itself');
  if (p.maxUsd !== null && !(typeof p.maxUsd === 'number' && Number.isFinite(p.maxUsd) && p.maxUsd > 0)) errs.push('motion.panel.maxUsd must be null or a number of US dollars > 0 (the panel runs on your own spend limit)');
  if (p.judges !== null && !(typeof p.judges === 'string' && p.judges.trim() !== '' && !p.judges.includes('\0'))) errs.push('motion.panel.judges must be null or the path of a judges file');
  if (p.command !== null && !(Array.isArray(p.command) && p.command.length > 0 && p.command.every((a) => typeof a === 'string' && a !== '' && !a.includes('\0')))) {
    errs.push('motion.panel.command must be null or a non-empty argv array of strings (run without a shell)');
  }
  return errs;
}

const GENERIC_CTA_KEYS = ['labels', 'add', 'drop'];

/** Errors in `measure.genericCtas` (PANT-3228). */
function genericCtaErrors(g: unknown): string[] {
  if (!isPlainObject(g)) return ['measure.genericCtas must be an object'];
  const errs = Object.keys(g).filter((k) => !GENERIC_CTA_KEYS.includes(k)).map((k) => `measure.genericCtas.${k}: unknown key`);
  for (const k of GENERIC_CTA_KEYS) {
    const v = g[k];
    if (!Array.isArray(v) || !v.every((x) => typeof x === 'string' && x.trim().length > 0)) {
      errs.push(`measure.genericCtas.${k} must be a list of non-empty strings`);
    }
  }
  return errs;
}

/** Errors in the `diff` section (PANT-1392). */
function diffConfigErrors(d: unknown): string[] {
  if (!isPlainObject(d)) return ['diff must be an object'];
  const errs: string[] = [];
  for (const k of Object.keys(d)) if (!DIFF_KEYS.includes(k)) errs.push(`diff.${k} is not a setting (known: ${DIFF_KEYS.join(', ')})`);
  for (const k of ['minScoreDelta', 'minControlsDelta', 'minStepsDelta']) {
    const v = d[k];
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) errs.push(`diff.${k} must be a number > 0`);
  }
  if (!Number.isInteger(d.maxListed) || (d.maxListed as number) < 1) errs.push('diff.maxListed must be an integer >= 1');
  if (!Array.isArray(d.expectRoutes) || !d.expectRoutes.every((p) => typeof p === 'string')) errs.push('diff.expectRoutes must be an array of regex strings');
  else for (const p of d.expectRoutes) {
    try {
      new RegExp(p);
    } catch {
      errs.push(`diff.expectRoutes: invalid regex: ${p}`);
    }
  }
  const px = d.pixels;
  if (!isPlainObject(px)) errs.push('diff.pixels must be an object');
  else {
    for (const k of Object.keys(px)) if (!DIFF_PIXELS_KEYS.includes(k)) errs.push(`diff.pixels.${k} is not a setting (known: ${DIFF_PIXELS_KEYS.join(', ')})`);
    if (typeof px.enabled !== 'boolean') errs.push('diff.pixels.enabled must be true or false');
    if (px.scope !== 'changed' && px.scope !== 'all') errs.push("diff.pixels.scope must be 'changed' or 'all'");
    if (typeof px.threshold !== 'number' || !(px.threshold >= 0 && px.threshold <= 1)) errs.push('diff.pixels.threshold must be a number from 0 to 1');
    if (typeof px.minPercent !== 'number' || !(px.minPercent >= 0 && px.minPercent <= 100)) errs.push('diff.pixels.minPercent must be a number from 0 to 100');
  }
  return errs;
}

/**
 * Errors for a list of CSS selectors that the collector or the screenshot masks will run in the
 * page. Each entry must be plain CSS: Playwright selector syntax is refused (see notPlainCss).
 * Whether the browser parses an entry is only known once a browser runs; the crawler checks that
 * at its start for `signature.ignoreSelectors`, and at each capture for the mask selectors.
 */
function selectorErrors(field: string, list: unknown): string[] {
  const rule = `${field} must be an array of plain CSS selectors`;
  if (!Array.isArray(list)) return [rule];
  return list.flatMap((v) => {
    const why = typeof v === 'string' ? notPlainCss(v) : 'it is not a string';
    return why ? [`${rule}: ${JSON.stringify(v)} is not one (${why})`] : [];
  });
}

export function validate(cfg: CrawlConfig): CrawlConfig {
  const errs: string[] = [];
  if (!cfg.target) errs.push('target is required');
  // These three names are joined into the run directory, the set id and ARIADNE_HOME/targets/<target>/,
  // so each must be a slug (SEC MOD-4). A viewport without a name takes its key (see Crawler).
  const slugs: [string, unknown][] = [
    ['target', cfg.target],
    ['role.name', cfg.role?.name],
    ...Object.entries(cfg.viewports).map(([k, vp]): [string, unknown] => (vp?.name === undefined ? [`viewports.${k}`, k] : [`viewports.${k}.name`, vp.name])),
  ];
  for (const [field, v] of slugs) {
    if (!isSlug(v)) errs.push(`${field} must match ${SLUG_RE.source} (got ${JSON.stringify(v)})`);
  }
  try {
    const u = new URL(cfg.startUrl);
    if (!/^https?:$/.test(u.protocol)) errs.push('startUrl must be http(s)');
  } catch {
    errs.push(`startUrl is not a valid URL: ${cfg.startUrl}`);
  }
  for (const [k, v] of Object.entries(cfg.budget)) {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) errs.push(`budget.${k} must be a non-negative number`);
  }
  if (cfg.budget.maxStates < 1) errs.push('budget.maxStates must be >= 1');
  const hardErr = hardMaxStatesError(cfg.budget.hardMaxStates);
  if (hardErr !== null) errs.push(hardErr);
  if (cfg.politeness.actionDelayMs < 250) errs.push('politeness.actionDelayMs must be >= 250 (crawls are polite)');
  for (const [name, vp] of Object.entries(cfg.viewports)) {
    if (!(vp.width > 0 && vp.height > 0)) errs.push(`viewports.${name} needs positive width/height`);
  }
  for (const k of SCREEN_MEASURE_KEYS) {
    const w = cfg.measure.weights[k], sc = cfg.measure.scales[k];
    if (typeof w !== 'number' || !(w >= 0)) errs.push(`measure.weights.${k} must be a non-negative number`);
    if (typeof sc !== 'number' || !(sc > 0)) errs.push(`measure.scales.${k} must be a positive number`);
  }
  if (!SCREEN_MEASURE_KEYS.some((k) => cfg.measure.weights[k] > 0)) errs.push('measure.weights: at least one weight must be > 0');
  for (const k of Object.keys(cfg.measure.weights)) if (!(SCREEN_MEASURE_KEYS as readonly string[]).includes(k)) errs.push(`measure.weights.${k}: unknown measure`);
  for (const k of Object.keys(cfg.measure.thresholds.screen)) if (k !== 'score' && !(SCREEN_MEASURE_KEYS as readonly string[]).includes(k)) errs.push(`measure.thresholds.screen.${k}: unknown measure`);
  for (const k of Object.keys(cfg.measure.thresholds.flow)) if (![...FLOW_MEASURE_KEYS, ...RESULT_MEASURE_KEYS].includes(k as FlowMeasureKey)) errs.push(`measure.thresholds.flow.${k}: unknown measure`);
  errs.push(...genericCtaErrors(cfg.measure.genericCtas));
  const laws = cfg.measure.laws;
  if (!(Number.isInteger(laws.primaryActionsTarget) && laws.primaryActionsTarget >= 0)) errs.push('measure.laws.primaryActionsTarget must be a non-negative integer');
  if (!(typeof laws.primaryMinRatio === 'number' && laws.primaryMinRatio >= 1 && laws.primaryMinRatio <= 21)) errs.push('measure.laws.primaryMinRatio must be 1..21');
  if (!(typeof laws.accentMinChroma === 'number' && laws.accentMinChroma >= 0 && laws.accentMinChroma <= 0.5)) errs.push('measure.laws.accentMinChroma must be 0..0.5');
  if (!(typeof laws.accentMaxShare === 'number' && laws.accentMaxShare > 0 && laws.accentMaxShare <= 1)) errs.push('measure.laws.accentMaxShare must be in (0, 1]');
  if (!(Number.isInteger(laws.progressMinSteps) && laws.progressMinSteps >= 1)) errs.push('measure.laws.progressMinSteps must be a positive integer');
  for (const k of Object.keys(laws)) if (!['primaryActionsTarget', 'primaryMinRatio', 'accentMinChroma', 'accentMaxShare', 'progressMinSteps'].includes(k)) errs.push(`measure.laws.${k}: unknown setting`);
  if (typeof cfg.contrast.uiLaws !== 'boolean') errs.push('contrast.uiLaws must be true or false');
  const flowNames = new Set<string>();
  for (const f of cfg.measure.flows) {
    if (!f.name) errs.push('measure.flows: every flow needs a name');
    else if (flowNames.has(f.name)) errs.push(`measure.flows: duplicate name "${f.name}"`);
    flowNames.add(f.name);
    if (!f.goal === !f.steps) errs.push(`measure.flows "${f.name}": give exactly one of goal or steps`);
    if (f.goal?.result !== undefined) errs.push(...resultGoalErrors(f.goal.result, `measure.flows "${f.name}": goal.result`, selectorErrors));
  }
  const themeNames = new Set<string>();
  for (const t of cfg.contrast.themes) {
    if (!t.name || themeNames.has(t.name)) errs.push(`contrast.themes: names must be present and unique (${t.name})`);
    themeNames.add(t.name);
  }
  const goalNames = new Set<string>();
  for (const g of cfg.guide.goals) {
    if (!g.name) errs.push('guide.goals: every goal needs a name');
    else if (goalNames.has(g.name.toLowerCase())) errs.push(`guide.goals: duplicate name "${g.name}"`);
    goalNames.add((g.name ?? '').toLowerCase());
    if (!g.goal && !g.finalAction) errs.push(`guide.goals "${g.name}": give goal, finalAction, or both`);
  }
  if (!(cfg.guide.minScore >= 0 && cfg.guide.minScore <= 1)) errs.push('guide.minScore must be 0..1');
  if (!(Number.isInteger(cfg.guide.server.port) && cfg.guide.server.port >= 0 && cfg.guide.server.port < 65536)) errs.push('guide.server.port must be 0..65535');
  if (!['reduce', 'no-preference'].includes(cfg.contrast.reducedMotion)) errs.push("contrast.reducedMotion must be 'reduce' or 'no-preference'");
  errs.push(...diffConfigErrors(cfg.diff));
  errs.push(...motionConfigErrors(cfg.motion));
  const matchPatterns = cfg.measure.flows.flatMap((f) => [
    ...[f.start, f.goal, ...(f.via ?? [])].flatMap((m) => (m ? [m.route, m.title, m.heading, m.dialog].filter((x): x is string => !!x) : [])),
    ...(f.steps ?? []), ...(f.finalAction ? [f.finalAction] : []),
  ]).concat(cfg.guide.goals.flatMap((g) => [
    ...(g.goal ? [g.goal.route, g.goal.title, g.goal.heading, g.goal.dialog].filter((x): x is string => !!x) : []),
    ...(g.finalAction ? [g.finalAction] : []),
  ]));
  const patterns = [
    ...matchPatterns,
    ...cfg.safety.destructivePatterns, ...cfg.safety.actionPatterns, ...cfg.safety.outboundPatterns, ...cfg.safety.sessionPatterns,
    ...cfg.safety.allowPatterns, ...cfg.safety.blockRequestPatterns, ...cfg.safety.mutatingAllowPatterns, ...cfg.signature.ignoreQueryParams, ...cfg.excludeRoutes,
    ...cfg.typing.map((t) => t.match),
  ];
  for (const p of patterns) {
    try {
      new RegExp(p, 'i');
    } catch {
      errs.push(`invalid regex: ${p}`);
    }
  }
  if (typeof cfg.fakeMediaDevices !== 'boolean') errs.push('fakeMediaDevices must be true or false');
  if (typeof cfg.safety.respectRobots !== 'boolean') errs.push('safety.respectRobots must be true or false');
  const reason = cfg.safety.robotsOptOutReason;
  if (reason !== null && typeof reason !== 'string') errs.push('safety.robotsOptOutReason must be a string or null');
  if (cfg.safety.respectRobots === false && !(typeof reason === 'string' && reason.trim() !== '')) {
    errs.push('safety.robotsOptOutReason is required when safety.respectRobots is false (say why this target may ignore robots.txt)');
  }
  errs.push(...selectorErrors('signature.ignoreSelectors', cfg.signature.ignoreSelectors));
  const sc: unknown = cfg.screenshots;
  if (!isPlainObject(sc)) {
    errs.push('screenshots must be true, false or { enabled, maskSelectors, maxHeightPx }');
  } else {
    for (const k of Object.keys(sc)) {
      if (!SCREENSHOT_KEYS.includes(k)) errs.push(`screenshots.${k} is not a setting (known: ${SCREENSHOT_KEYS.join(', ')})`);
    }
    if (typeof sc.enabled !== 'boolean') errs.push('screenshots.enabled must be true or false');
    errs.push(...selectorErrors('screenshots.maskSelectors', sc.maskSelectors));
    if (!Number.isInteger(sc.maxHeightPx) || (sc.maxHeightPx as number) < 1) {
      errs.push('screenshots.maxHeightPx must be a positive integer (the height cap cannot be switched off)');
    }
  }
  const fw: unknown = cfg.frontier;
  if (!isPlainObject(fw)) {
    errs.push(`frontier must be { ${FRONTIER_SETTINGS.join(', ')} }`);
  } else {
    for (const k of Object.keys(fw)) {
      if (!FRONTIER_SETTINGS.includes(k)) errs.push(`frontier.${k} is not a setting (known: ${FRONTIER_SETTINGS.join(', ')})`);
    }
    if (fw.plateau !== undefined && !(Number.isSafeInteger(fw.plateau) && (fw.plateau as number) >= 1 && (fw.plateau as number) <= MAX_PLATEAU)) {
      errs.push(`frontier.plateau must be a whole number from 1 to ${MAX_PLATEAU}`);
    }
    for (const k of FRONTIER_KEYS) {
      if (typeof fw[k] !== 'number' || !Number.isFinite(fw[k])) errs.push(`frontier.${k} must be a finite number`);
      else if (Math.abs(fw[k]) > MAX_PRIORITY_WEIGHT) errs.push(`frontier.${k} must be between -${MAX_PRIORITY_WEIGHT} and ${MAX_PRIORITY_WEIGHT}`);
    }
  }
  if (!Array.isArray(cfg.priorityRules)) {
    errs.push('priorityRules must be an array of { match, weight } rules');
  } else {
    try {
      // The PrioritiesFile rule check (tracked config: `{ re }` allowed); a --priority flag only ever adds plain patterns.
      validatePriorities({ prioritiesVersion: 1, target: 'x', rules: cfg.priorityRules });
    } catch (e) {
      if (!(e instanceof ConfigError)) throw e;
      errs.push(e.message.replace(/^rules\[/, 'priorityRules['));
    }
  }
  const q: unknown = cfg.queue;
  if (!isPlainObject(q)) {
    errs.push(`queue must be { ${QUEUE_KEYS.join(', ')} }`);
  } else {
    for (const k of Object.keys(q)) {
      if (!QUEUE_KEYS.includes(k)) errs.push(`queue.${k} is not a setting (known: ${QUEUE_KEYS.join(', ')})`);
    }
    if (!Number.isSafeInteger(q.minFreeBytes) || (q.minFreeBytes as number) < 1) {
      errs.push('queue.minFreeBytes must be a positive integer number of bytes (the disk floor cannot be switched off)');
    }
    if (q.appVersionChange !== 'warn' && q.appVersionChange !== 'refuse') errs.push('queue.appVersionChange must be "warn" or "refuse"');
    if (!Number.isSafeInteger(q.appVersionUnknownLimitSec) || (q.appVersionUnknownLimitSec as number) < 1) {
      errs.push('queue.appVersionUnknownLimitSec must be a positive integer number of seconds');
    }
  }
  const sg: unknown = cfg.suggest;
  if (!isPlainObject(sg)) {
    errs.push(`suggest must be { ${SUGGEST_KEYS.join(', ')} }`);
  } else {
    for (const k of Object.keys(sg)) {
      if (!SUGGEST_KEYS.includes(k)) errs.push(`suggest.${k} is not a setting (known: ${SUGGEST_KEYS.join(', ')})`);
    }
    if (typeof sg.enabled !== 'boolean') errs.push('suggest.enabled must be true or false');
    if (!(Number.isSafeInteger(sg.betweennessEvery) && (sg.betweennessEvery as number) >= 1 && (sg.betweennessEvery as number) <= MAX_BETWEENNESS_EVERY)) {
      errs.push(`suggest.betweennessEvery must be a whole number from 1 to ${MAX_BETWEENNESS_EVERY}`);
    }
  }
  const ql: unknown = cfg.quality;
  if (!isPlainObject(ql)) {
    errs.push(`quality must be { ${QUALITY_KEYS.join(', ')} }`);
  } else {
    for (const k of Object.keys(ql)) {
      if (!QUALITY_KEYS.includes(k)) errs.push(`quality.${k} is not a setting (known: ${QUALITY_KEYS.join(', ')})`);
    }
    if (typeof ql.facts !== 'boolean') errs.push('quality.facts must be true or false');
    if (typeof ql.axe !== 'boolean') errs.push('quality.axe must be true or false');
  }
  errs.push(...signedInErrors(cfg));
  if (cfg.measureConfig != null) {
    try {
      validateMeasureConfig(cfg.measureConfig);
      if (cfg.measureConfig.target !== cfg.target) {
        errs.push(`measureConfig.target "${cfg.measureConfig.target}" is not this config's target "${cfg.target}"`);
      }
    } catch (e) {
      if (!(e instanceof ConfigError)) throw e;
      errs.push(`measureConfig: ${e.message}`);
    }
  }
  if (errs.length) throw new ConfigError(`Invalid config:\n  - ${errs.join('\n  - ')}`);
  return cfg;
}

/**
 * Errors in the signed-in and pinned-preview settings (D16, D17): role.signIn, role.orgGuard,
 * safety.webSocketBlock, safety.clerkDevHandshake and a resolved pin. A role that signs in keeps every
 * guard: blockMutatingRequests stays true and a storageState path is required. Mode "ticket" (production)
 * needs more (ticketConfigErrors, src/clerk.ts).
 */
function signedInErrors(cfg: CrawlConfig): string[] {
  const errs: string[] = [];
  const role = cfg.role ?? ({} as RoleConfig);
  if (role.signIn !== undefined && role.signIn !== null) {
    errs.push(...signInErrors(role.signIn));
    if (!role.storageState) errs.push('role.storageState is required with role.signIn (where `ariadne auth` writes the session)');
    if (cfg.safety.blockMutatingRequests !== true) errs.push('safety.blockMutatingRequests must stay true for a role with signIn (signed-in crawls never write)');
  }
  errs.push(...orgGuardErrors(role.orgGuard));
  if (isTicketMode({ role })) errs.push(...ticketConfigErrors(cfg));
  const ws: unknown = cfg.safety.webSocketBlock;
  if (!Array.isArray(ws)) errs.push('safety.webSocketBlock must be an array of { url, allowTypes } rules');
  else {
    ws.forEach((r: unknown, i) => {
      const o = r as Record<string, unknown>;
      if (typeof r !== 'object' || r === null || typeof o.url !== 'string' || Object.keys(o).some((k) => k !== 'url' && k !== 'allowTypes')) {
        errs.push(`safety.webSocketBlock[${i}] must be { url, allowTypes } (a regex source and the frame types that may reach the server)`);
        return;
      }
      try {
        new RegExp(o.url as string, 'i');
      } catch {
        errs.push(`safety.webSocketBlock[${i}].url is not a valid regex`);
      }
      if (!Array.isArray(o.allowTypes) || o.allowTypes.some((t) => typeof t !== 'string' || !t)) errs.push(`safety.webSocketBlock[${i}].allowTypes must be an array of frame types (strings)`);
    });
  }
  errs.push(...allowActionsErrors(cfg.safety.webSocketAllowActions, Array.isArray(ws) ? ws.length : 0));
  const ch: unknown = cfg.safety.clerkDevHandshake;
  if (ch !== null && ch !== undefined) {
    const o = ch as Record<string, unknown>;
    if (typeof ch !== 'object' || Array.isArray(ch) || Object.keys(o).some((k) => k !== 'keyPaths' && k !== 'allowEnvironmentTouch')) errs.push('safety.clerkDevHandshake must be null or { keyPaths, allowEnvironmentTouch? }');
    else if (o.allowEnvironmentTouch !== undefined && typeof o.allowEnvironmentTouch !== 'boolean') errs.push('safety.clerkDevHandshake.allowEnvironmentTouch must be true or false');
    else if (!Array.isArray(o.keyPaths) || o.keyPaths.length === 0 || o.keyPaths.some((k) => typeof k !== 'string' || !k.startsWith('/'))) {
      errs.push('safety.clerkDevHandshake.keyPaths must be a non-empty array of paths starting with /');
    }
  }
  const pin = cfg.pin;
  if (pin !== null && pin !== undefined) {
    let startOrigin: string | null = null;
    try {
      startOrigin = new URL(cfg.startUrl).origin;
    } catch {
      /* reported above */
    }
    if (typeof pin !== 'object' || typeof pin.url !== 'string') errs.push('pin is resolved by loadConfig (a `pin` section in the config file)');
    else {
      if (startOrigin !== null && startOrigin !== pin.url) errs.push(`startUrl ${cfg.startUrl} is not on the pinned deployment ${pin.url}`);
      if (cfg.queue?.appVersionChange !== 'refuse') errs.push('queue.appVersionChange must be "refuse" for a pinned config (a pin is one deployment)');
    }
  }
  return errs;
}

/** A Convex function name as its client sends it: `module/path:function` (letters, digits, `_`, `-`, `.`, `/`). */
const CONVEX_FUNCTION_RE = /^[A-Za-z0-9_][A-Za-z0-9_./-]{0,127}:[A-Za-z_][A-Za-z0-9_]{0,127}$/;

/** Errors in safety.webSocketAllowActions: exact names, a reason each, no duplicate, and a socket to relay them on. */
function allowActionsErrors(v: unknown, rules: number): string[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) return ['safety.webSocketAllowActions must be an array of { name, reason }'];
  const errs: string[] = [];
  const names = new Set<string>();
  v.forEach((a: unknown, i) => {
    const o = a as Record<string, unknown>;
    if (typeof a !== 'object' || a === null || Array.isArray(a) || Object.keys(o).some((k) => k !== 'name' && k !== 'reason')) {
      errs.push(`safety.webSocketAllowActions[${i}] must be { name, reason }`);
      return;
    }
    if (typeof o.name !== 'string' || !CONVEX_FUNCTION_RE.test(o.name)) errs.push(`safety.webSocketAllowActions[${i}].name must be one exact function name, module:function (no pattern)`);
    else if (names.has(o.name)) errs.push(`safety.webSocketAllowActions[${i}].name ${o.name} is listed twice`);
    else names.add(o.name);
    if (typeof o.reason !== 'string' || o.reason.trim().length < 10) errs.push(`safety.webSocketAllowActions[${i}].reason must say why the action changes nothing`);
  });
  if (v.length > 0 && rules === 0) errs.push('safety.webSocketAllowActions needs a safety.webSocketBlock rule: without one every socket is closed');
  return errs;
}

/** What buildConfig accepts: any part of a CrawlConfig, where `screenshots` may also be a bare boolean. */
export type CrawlConfigInput = Omit<DeepPartial<CrawlConfig>, 'screenshots'> & {
  target: string;
  startUrl: string;
  screenshots?: boolean | DeepPartial<ScreenshotsConfig>;
};

export function buildConfig(partial: CrawlConfigInput): CrawlConfig {
  // `screenshots: true | false` is shorthand for `{ enabled }`. Normalised before the merge, so the
  // other screenshot defaults survive.
  const input = typeof partial.screenshots === 'boolean' ? { ...partial, screenshots: { enabled: partial.screenshots } } : partial;
  // A fresh copy of the defaults: merge() keeps every nested object `input` does not override, and a
  // caller that edits its config (`cfg.screenshots.maskSelectors = …`) must not edit DEFAULTS.
  return validate(merge(structuredClone(DEFAULTS) as CrawlConfig, input));
}

/** Where loadConfig looks for a target's measure config when no `--measure-config` is given. */
export function siblingMeasureConfigPath(configPath: string, target: string): string {
  return join(dirname(resolve(/*turbopackIgnore: true*/ configPath)), `${target}.measure.json`);
}

/** Where loadConfig looks for a target's priorities file when no `--priorities` is given. */
export function siblingPrioritiesPath(configPath: string, target: string): string {
  return join(dirname(resolve(/*turbopackIgnore: true*/ configPath)), `${target}.priorities.json`);
}

export interface LoadConfigOptions {
  /** `--measure-config <file>`: replaces the `<configDir>/<target>.measure.json` default. It must exist. */
  measureConfigPath?: string | null;
  /** `--priorities <file>`: replaces the `<configDir>/<target>.priorities.json` default. It must exist. */
  prioritiesPath?: string | null;
}

/**
 * Loads a crawl config file. Its measure config comes from `o.measureConfigPath` when given, else
 * from `<configDir>/<target>.measure.json` when that file exists, else from an inline
 * `measureConfig`, else it is null. An inline one together with a file is a ConfigError naming both.
 * Either file is validated (C4) and must name the same target; a bad one is a ConfigError before any crawl.
 */
export function loadConfig(path: string, o: LoadConfigOptions = {}): CrawlConfig {
  const raw = applyPin(JSON.parse(readFileSync(path, 'utf8')), path) as CrawlConfigInput;
  const cfg = buildConfig(raw);
  if (cfg.role.storageState) cfg.role.storageState = resolve(dirname(path), expandHome(cfg.role.storageState));
  if (cfg.role.signIn && cfg.role.storageState) {
    // A signed-in role's session lives under ARIADNE_HOME/auth/ (0700; files 0600), never in the repo.
    const auth = join(ariadneHome(), 'auth');
    if (!cfg.role.storageState.startsWith(`${auth}/`)) {
      throw new ConfigError(`Invalid config: role.storageState of a role with signIn must be under $ARIADNE_HOME/auth/ (got ${cfg.role.storageState})`);
    }
  }
  // Runtime paths from the CLI: `turbopackIgnore` keeps the UI's Next build (src/read reaches this
  // module) from tracing the whole project for them, as in src/paths.ts.
  const sibling = siblingMeasureConfigPath(path, cfg.target);
  const mcPath = o.measureConfigPath != null ? resolve(/*turbopackIgnore: true*/ o.measureConfigPath)
    : existsSync(/*turbopackIgnore: true*/ sibling) ? sibling : null;
  if (mcPath !== null) {
    if (cfg.measureConfig != null) {
      throw new ConfigError(`Invalid config: two measure configs: measureConfig inline in ${path} and the file ${mcPath}; keep one`);
    }
    cfg.measureConfig = loadMeasureConfig(mcPath);
    validate(cfg);
  }
  // Priority rules: `--priorities`, else the sibling file when it exists, else inline priorityRules.
  // The CLI appends its --priority rules after these.
  const pSibling = siblingPrioritiesPath(path, cfg.target);
  const pPath = o.prioritiesPath != null ? resolve(/*turbopackIgnore: true*/ o.prioritiesPath)
    : existsSync(/*turbopackIgnore: true*/ pSibling) ? pSibling : null;
  if (pPath !== null) {
    if (cfg.priorityRules.length > 0) {
      throw new ConfigError(`Invalid config: two sets of priority rules: priorityRules inline in ${path} and the file ${pPath}; keep one`);
    }
    const pf = loadPriorities(pPath);
    if (pf.target !== cfg.target) throw new ConfigError(`Invalid priorities file ${pPath}: target "${pf.target}" is not this config's target "${cfg.target}"`);
    cfg.priorityRules = pf.rules;
    validate(cfg);
  }
  return cfg;
}

/** `$ARIADNE_HOME` / `${ARIADNE_HOME}` at the start of a path -> ARIADNE_HOME (src/paths.ts ariadneHome). */
export function expandHome(p: string): string {
  return p.replace(/^\$\{?ARIADNE_HOME\}?(?=\/|$)/, () => ariadneHome());
}

/**
 * A config file's `pin` section, resolved (D17): the record (or ARIADNE_PIN_URL) gives the start URL
 * (`pin.path` on the pinned origin), the pinned origin joins role.signIn.allowedOrigins, and
 * queue.appVersionChange is "refuse". A literal startUrl, or appVersionChange "warn", next to a pin
 * is a ConfigError: the pin is the one place the deployment is named.
 */
export function applyPin(raw: Record<string, unknown>, path = 'config'): Record<string, unknown> {
  if (raw.pin === undefined || raw.pin === null) return raw;
  const errs = pinInputErrors(raw.pin);
  if (raw.startUrl !== undefined) errs.push('startUrl must not be set next to pin (the start URL is pin.path on the pinned deployment)');
  const q = raw.queue as Record<string, unknown> | undefined;
  if (q?.appVersionChange !== undefined && q.appVersionChange !== 'refuse') errs.push('queue.appVersionChange must be "refuse" (or left out) for a pinned config');
  if (errs.length) throw new ConfigError(`Invalid config ${path}:\n  - ${errs.join('\n  - ')}`);
  let pin: ResolvedPin;
  try {
    pin = resolvePin(raw.pin as PinConfigInput);
  } catch (e) {
    if (e instanceof PinError) throw new ConfigError(`Invalid config ${path}: ${e.message}`);
    throw e;
  }
  const out: Record<string, unknown> = { ...raw, pin, startUrl: new URL(pin.path, pin.url).href, queue: { ...(q ?? {}), appVersionChange: 'refuse' } };
  const role = raw.role as Record<string, unknown> | undefined;
  const signIn = role?.signIn as Record<string, unknown> | undefined;
  if (signIn && typeof signIn === 'object' && signIn.mode !== 'ticket') {
    const origins = Array.isArray(signIn.allowedOrigins) ? (signIn.allowedOrigins as string[]) : [];
    out.role = { ...role, signIn: { ...signIn, allowedOrigins: [...new Set([...origins, pin.url])] } };
  }
  return out;
}

/**
 * Round-2 review N6: why the probe browser (the contrast pass, breakpoint detection) refuses `cfg`, or
 * null. The probe has no live Clerk guard and closes every WebSocket, so with a signed-in session
 * (role.signIn or a storageState) it would sample pages rendered without their data, or signed out,
 * and say nothing. Refused until the probe carries the crawl's guard and relay (docs/auth.md).
 */
export function signedInProbeRefusal(cfg: CrawlConfig, what: string, instead: string): string | null {
  if (!cfg.role.signIn && !cfg.role.storageState) return null;
  return `${what} refuses a signed-in config (role ${cfg.role.name} has ${cfg.role.signIn ? 'role.signIn' : 'a storageState'}): its probe browser has no live Clerk guard and closes every WebSocket, so it would sample pages without their data, or signed out, unchecked (docs/auth.md, "Signed-in configs and the probe browser"). ${instead}`;
}

/** role.signIn of `cfg` over SIGN_IN_DEFAULTS, or null for a role that does not sign in. */
export function signInFor(cfg: CrawlConfig): SignInConfig | null {
  return cfg.role.signIn ? resolveSignIn(cfg.role.signIn) : null;
}

/**
 * JSON with object keys sorted recursively and arrays kept in order, so equal values always give
 * the same text. Undefined properties are dropped, as JSON.stringify drops them.
 */
export function canonicalJson(v: unknown): string {
  return JSON.stringify(v, (_key, val: unknown) => {
    if (!isPlainObject(val)) return val;
    const sorted: Record<string, unknown> = {};
    for (const k of Object.keys(val).sort()) sorted[k] = val[k];
    return sorted;
  });
}

/**
 * SnapshotMeta.configHash: sha256 (hex) of the canonical resolved crawl config, minus `outDir` and
 * `role.storageState`. Those two say where a run reads and writes on this machine, not what it crawls.
 * The measure config counts by content, never by path; a null one is left out, so a config without
 * one keeps the hash it had before measure configs existed. By the same rule, empty `priorityRules`
 * and `frontier` weights equal to the defaults are left out (priority-frontier): a default crawl
 * keeps the hash it had before the frontier existed, and any rule or weight change counts. So is
 * `budget.replayChainLimit` at its default (depth-semantics-best-first), `budget.hardMaxStates` at
 * its default (crawl-mode-full) and `frontier.plateau` at its default (crawl-mode-flows); any other
 * value counts. `queue` (crawl-run-queue) is left out entirely: it says how queued chunks are
 * scheduled, not what is crawled. Each `suggest` field (flow-suggester) is left out at its default
 * (enabled true, betweennessEvery 25), so a default crawl keeps its hash; any other value counts.
 * `measure`, `contrast` and `guide` (the digest, the contrast pass and the guide, merged from main),
 * and `diff` (PANT-1392), are left out entirely, like `queue`: they say how a finished snapshot is read, not what is crawled.
 * `motion` (D22, beta) is left out entirely too, `enabled` and `observeCrawl` included: it says how a
 * snapshot is read or observed, not what is crawled, so turning it on never sets off the diff's or the
 * crawl set's "config changed" warning.
 * `safety.webSocketBlock` ([]), `safety.webSocketAllowActions` ([]) and `safety.clerkDevHandshake` (null) are left out at their defaults
 * (D16), and `pin` entirely (D17): the start URL already names the pinned deployment. `fakeMediaDevices`
 * counts only when true. `role.signIn`
 * and `role.orgGuard` count when present (who is signed in changes what is crawled).
 */
export function configHash(cfg: CrawlConfig): string {
  const { outDir: _outDir, role: { storageState: _storageState, ...role }, measureConfig, priorityRules, frontier, budget: fullBudget, queue: _queue, suggest, quality, measure: _measure, contrast: _contrast, guide: _guide, diff: _diff, motion: _motion, pin: _pin, safety: fullSafety, fakeMediaDevices, ...rest } = cfg;
  // safety.webSocketBlock and safety.clerkDevHandshake (D16) are left out at their defaults ([] and
  // null), so a config that uses neither keeps the hash it had before they existed.
  let safety: Partial<SafetyConfig> | undefined = fullSafety;
  if (safety != null) {
    safety = { ...safety };
    if (safety.webSocketBlock === undefined || (Array.isArray(safety.webSocketBlock) && safety.webSocketBlock.length === 0)) delete safety.webSocketBlock;
    if (safety.webSocketAllowActions === undefined || (Array.isArray(safety.webSocketAllowActions) && safety.webSocketAllowActions.length === 0)) delete safety.webSocketAllowActions;
    if (safety.clerkDevHandshake === undefined || safety.clerkDevHandshake === null) delete safety.clerkDevHandshake;
  }
  // Budget fields added after configHash existed are left out at their defaults, so older crawl sets keep their hashes.
  let budget: Partial<BudgetConfig> | undefined = fullBudget;
  if (budget != null) {
    budget = { ...budget };
    for (const k of ['replayChainLimit', 'hardMaxStates'] as const) {
      if (budget[k] === undefined || budget[k] === DEFAULTS.budget[k]) delete budget[k];
    }
  }
  // frontier.plateau, added after the weights, is left out at its default as well.
  let fr: Partial<FrontierConfig> | undefined = frontier;
  if (fr != null) {
    fr = { ...fr };
    if (fr.plateau === undefined || fr.plateau === DEFAULTS.frontier.plateau) delete fr.plateau;
  }
  const { plateau: _plateau, ...defaultWeights } = DEFAULTS.frontier;
  // suggest (flow-suggester): each field left out at its default; nothing at all for a default one.
  const sg: Partial<SuggestConfig> = { ...(suggest ?? {}) };
  for (const k of ['enabled', 'betweennessEvery'] as const) {
    if (sg[k] === undefined || sg[k] === DEFAULTS.suggest[k]) delete sg[k];
  }
  // quality (quality-facts-collector): each field left out at its default; nothing at all for defaults.
  const ql: Partial<QualityConfig> = { ...(quality ?? {}) };
  for (const k of ['facts', 'axe'] as const) {
    if (ql[k] === undefined || ql[k] === DEFAULTS.quality[k]) delete ql[k];
  }
  const extra = {
    ...(measureConfig != null ? { measureConfig } : {}),
    ...(priorityRules != null && priorityRules.length > 0 ? { priorityRules } : {}),
    ...(fr != null && canonicalJson(fr) !== canonicalJson(defaultWeights) ? { frontier: fr } : {}),
    ...(Object.keys(sg).length > 0 ? { suggest: sg } : {}),
    ...(Object.keys(ql).length > 0 ? { quality: ql } : {}),
    // fakeMediaDevices (flow-result-goal): left out at its default, so older crawls keep their hash.
    ...(fakeMediaDevices === true ? { fakeMediaDevices } : {}),
  };
  return createHash('sha256').update(canonicalJson({ ...rest, safety, budget, role, ...extra })).digest('hex');
}

// ---------- Viewport specs (C10, D9) ----------

/** What a crawl is asked to run at: a preset, `phone` (the mobile preset), `auto`, or a size. */
export type ViewportSpec = 'desktop' | 'tablet' | 'mobile' | 'phone' | 'auto'
  | `${number}x${number}` | `${number}x${number},touch`;

/** A viewport ready to crawl at: its size, its class (curves are keyed by class) and where it came from. */
export interface ResolvedViewport extends Viewport { class: ViewportClass; source: 'preset' | 'custom' | 'auto' }

/** Spec names that stand for a preset under another name. */
export const VIEWPORT_ALIASES: Readonly<Record<string, string>> = { phone: 'mobile' };

/** The largest width or height a `WxH` spec may ask for, in CSS px. */
export const MAX_VIEWPORT_PX = 10000;

/** `WxH` or `WxH,touch`: positive integers without a leading zero. */
const WXH_RE = /^([1-9]\d{0,4})x([1-9]\d{0,4})(,touch)?$/;

/**
 * Resolves `auto` into the viewports breakpoints-auto picked from the app's CSS. Injected by the
 * caller; without one, `auto` is a ConfigError.
 */
export type AutoViewportResolver = (cfg: CrawlConfig) => ResolvedViewport[];

/**
 * Splits a `--viewports` value on commas. A bare `touch` token is folded into the `WxH` token before
 * it, giving the C10 literal `WxH,touch` (that spec itself contains a comma). A `touch` token first in
 * the list, after another `touch`, or after anything but a `WxH`, is a ConfigError. Each token is
 * only split here: resolveViewports() decides whether it names a viewport.
 */
export function splitViewportList(list: string): ViewportSpec[] {
  const out: string[] = [];
  for (const raw of list.split(',')) {
    const tok = raw.trim();
    if (tok === 'touch') {
      const prev = out.at(-1);
      if (prev === undefined || !/^\d+x\d+$/.test(prev)) {
        throw new ConfigError(`Invalid viewports "${list}": "touch" must follow a WxH size (e.g. 1200x800,touch)`);
      }
      out[out.length - 1] = `${prev},touch`;
      continue;
    }
    if (tok === '') throw new ConfigError(`Invalid viewports "${list}": empty entry`);
    out.push(tok);
  }
  if (out.length === 0) throw new ConfigError('Invalid viewports: the list is empty');
  return out as ViewportSpec[];
}

/** The class a viewport name stands for: the preset name itself, `mobile` for `phone`, else `custom`. */
export function viewportClassFor(name: string): ViewportClass {
  if (name === 'desktop' || name === 'tablet' || name === 'mobile') return name;
  if (name === 'phone') return 'mobile';
  return 'custom';
}

/**
 * Resolves one spec other than `auto`. A name is looked up in the config's `viewports` first, then in
 * the presets (so a target config can override a preset's size and keep its class); `phone` is the
 * `mobile` entry. `WxH` is class custom, source custom; `WxH,touch` adds isMobile and hasTouch and is
 * named `WxH-touch` (a viewport name is a slug: it becomes part of the snapshot id).
 */
export function resolveViewport(spec: string, cfg: Pick<CrawlConfig, 'viewports'>): ResolvedViewport {
  if (typeof spec !== 'string') throw new ConfigError(`Invalid viewport spec ${JSON.stringify(spec)}`);
  const size = WXH_RE.exec(spec);
  if (size) {
    const width = Number(size[1]);
    const height = Number(size[2]);
    if (width > MAX_VIEWPORT_PX || height > MAX_VIEWPORT_PX) {
      throw new ConfigError(`Invalid viewport spec "${spec}": width and height must be 1-${MAX_VIEWPORT_PX}`);
    }
    const touch = size[3] !== undefined;
    return touch
      ? { name: `${width}x${height}-touch`, width, height, isMobile: true, hasTouch: true, class: 'custom', source: 'custom' }
      : { name: `${width}x${height}`, width, height, class: 'custom', source: 'custom' };
  }
  if (spec === 'auto') throw new ConfigError('viewport "auto" needs breakpoints-auto');
  const own = Object.hasOwn(cfg.viewports, spec) ? spec : undefined;
  const key = own ?? VIEWPORT_ALIASES[spec] ?? spec;
  const vp = Object.hasOwn(cfg.viewports, key) ? cfg.viewports[key] : Object.hasOwn(DEFAULT_VIEWPORTS, key) ? DEFAULT_VIEWPORTS[key] : undefined;
  if (!vp) {
    const known = [...new Set([...Object.keys(cfg.viewports), ...Object.keys(DEFAULT_VIEWPORTS), ...Object.keys(VIEWPORT_ALIASES)])];
    throw new ConfigError(`Invalid viewport spec "${spec}": not a preset, a configured viewport or WxH[,touch] (known: ${known.join(', ')})`);
  }
  const name = vp.name ?? key;
  if (!isSlug(name)) throw new ConfigError(`Invalid viewport "${spec}": its name must match ${SLUG_RE.source} (got ${JSON.stringify(name)})`);
  if (!(Number.isInteger(vp.width) && Number.isInteger(vp.height) && vp.width > 0 && vp.height > 0 && vp.width <= MAX_VIEWPORT_PX && vp.height <= MAX_VIEWPORT_PX)) {
    throw new ConfigError(`Invalid viewport "${spec}": width and height must be integers 1-${MAX_VIEWPORT_PX}`);
  }
  const preset = Object.hasOwn(DEFAULT_VIEWPORTS, key) || Object.hasOwn(VIEWPORT_ALIASES, key);
  const out: ResolvedViewport = { name, width: vp.width, height: vp.height, class: viewportClassFor(own ?? key), source: preset ? 'preset' : 'custom' };
  if (vp.isMobile !== undefined) out.isMobile = vp.isMobile;
  if (vp.hasTouch !== undefined) out.hasTouch = vp.hasTouch;
  return out;
}

/**
 * Resolves a crawl set's specs, in order. `auto` expands to what `auto` returns (breakpoints-auto);
 * without a resolver it is a ConfigError. Two specs that resolve to the same viewport name are a
 * ConfigError: a set member is addressed by its viewport name (`--member`).
 */
export function resolveViewports(specs: readonly string[], cfg: CrawlConfig, auto?: AutoViewportResolver): ResolvedViewport[] {
  if (!Array.isArray(specs) || specs.length === 0) throw new ConfigError('Invalid viewports: the list is empty');
  const out: ResolvedViewport[] = [];
  for (const spec of specs) {
    if (spec === 'auto') {
      if (!auto) throw new ConfigError('viewport "auto" needs breakpoints-auto');
      out.push(...auto(cfg));
    } else {
      out.push(resolveViewport(spec, cfg));
    }
  }
  const seen = new Set<string>();
  for (const v of out) {
    if (seen.has(v.name)) throw new ConfigError(`Invalid viewports: "${v.name}" is listed twice`);
    seen.add(v.name);
  }
  return out;
}
