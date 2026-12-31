// Graph model. docs/graph-schema.md documents these shapes; keep the two in sync.

export const SCHEMA_VERSION = 2;

export type Visibility = 'visible' | 'folded' | 'hidden';

/**
 * Why a control is mapped but never activated. `robots` and `excluded` are blocked-edge kinds: the
 * target is never fetched and never traversed.
 */
export type RiskKind = 'destructive' | 'outbound' | 'form-submit' | 'session' | 'download'
  | 'robots' | 'excluded';

export type ViewportClass = 'desktop' | 'tablet' | 'mobile' | 'custom';
export type CrawlMode = 'bounded' | 'full' | 'flows';

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** One shot of a state. `path` is relative to the run directory: screens/<stateId>.webp|png. */
export interface Screenshot {
  path: string;
  /**
   * 'full-page': the whole document (up to screenshots.maxHeightPx). 'viewport' (crawl follow-ups, review
   * F7): the viewport-height shot taken in a fresh page after the full-page shot timed out. Snapshots
   * from before it label that shot 'full-page' too, with a screenshotNote that starts "shot at viewport
   * height"; read the kind with screenshotKind() (src/crawl/screenshot.ts), which says 'viewport' for those.
   */
  kind: 'full-page' | 'viewport';
  /** png when pageHeight > 16383 (the WebP size limit). */
  format: 'webp' | 'png';
  /** Image size in CSS px (scale: 'css'). */
  width: number;
  height: number;
  /** Scroll position at capture. Boxes stay in page coordinates. */
  scrollX: number;
  scrollY: number;
}

export interface Landmark {
  role: 'banner' | 'navigation' | 'main' | 'complementary' | 'contentinfo' | 'search' | 'form' | 'region';
  name: string | null;
  box: Box;
}

/** Signs that the screen is one step of a sequence. `text` is e.g. "Step 2 of 3". */
export interface StepMarkers {
  ariaCurrentStep: boolean;
  text: string | null;
  current: number | null;
  total: number | null;
  /** A visible `role="progressbar"` or `<progress>` (PANT-3229). Absent in snapshots taken before it. */
  progressbar?: boolean;
  /** A visible list of steps: a list holding `aria-current="step"`, or one labelled "steps"/"progress" with 2+ items (PANT-3229). Absent in older snapshots. */
  stepList?: boolean;
}

/** Computed style values on the screen. Each record maps a computed value to an element count. */
export interface StyleSample {
  sampled: number;
  fontSizes: Record<string, number>;
  fontFamilies: Record<string, number>;
  textColors: Record<string, number>;
  /** margin / padding / gap */
  spacing: Record<string, number>;
}

export interface ContrastSample {
  fg: string;
  bg: string;
  fontSizePx: number;
  fontWeight: number;
  box: Box;
  controlKey: string | null;
}

export interface AuditViolation {
  rule: string;
  impact: 'minor' | 'moderate' | 'serious' | 'critical' | null;
  count: number;
  boxes: Box[];
}

/** One accessibility engine's result for one state. docs/graph-schema.md maps axe and IBM output to it. */
export interface AuditEngineResult {
  engine: 'axe' | 'ibm';
  version: string;
  sec: number;
  violations: AuditViolation[];
  /** The full engine output, relative to the run directory: audits/<stateId>.<engine>.json. Not schema. */
  rawPath: string | null;
  error: string | null;
}

export interface StateAudits {
  engines: { axe: AuditEngineResult | null; ibm: AuditEngineResult | null };
  contrast: {
    wcag2Failures: number;
    apcaFailures: number;
    failing: { sample: number; wcag2Ratio: number; apcaLc: number }[];
  } | null;
}

/** Raw control as returned by src/browser/collect.js. */
export interface RawControl {
  key: string;
  role: string;
  name: string;
  nth: number;
  tag: string;
  type: string | null;
  href: string | null;
  target: string | null;
  download: boolean;
  testId: string | null;
  css: string;
  inForm: boolean;
  isSubmit: boolean;
  disabled: boolean;
  expanded: boolean | null;
  selected: boolean;
  options: { value: string; label: string }[] | null;
  inDialog: boolean;
  /** Inside a signature.ignoreSelectors region: mapped, but does not affect the state signature. */
  ignored: boolean;
  box: Box;
  visibility: Visibility;
  /** required or aria-required. */
  required: boolean | null;
  /** The repeating group the control sits in: 'list:3' | 'table:0' | 'grid:1'. */
  groupId: string | null;
  /** Indices into RawPage.landmarks: the innermost landmark, and the enclosing navigation landmark. */
  landmark: number | null;
  navLandmark: number | null;
  /** PANT-3228: a visible button or link styled as the main action (filled, or a primary/cta class). */
  primary: boolean;
}

export interface RawPage {
  url: string;
  title: string;
  headings: string[];
  dialogs: string[];
  selectedTabs: string[];
  textLength: number;
  /** Words of rendered (visible) body text. */
  wordCount: number;
  /** Distinct visible sections: landmarks and sectioning elements, or h2/h3 headings if more. */
  sectionCount: number;
  pageHeight: number;
  controls: RawControl[];
  landmarks: Landmark[] | null;
  stepMarkers: StepMarkers | null;
  /** null until Epic 2 collects them. */
  styles: StyleSample | null;
  contrastSamples: ContrastSample[] | null;
}

/** How to find a control again. Ordered by preference: role+name first. */
export interface SelectorStrategy {
  role: string;
  name: string;
  nth: number;
  testId: string | null;
  css: string;
}

export interface Control {
  key: string;
  role: string;
  name: string;
  tag: string;
  selector: SelectorStrategy;
  box: Box;
  visibility: Visibility;
  disabled: boolean;
  inDialog: boolean;
  href: string | null;
  /** Set when the control is mapped but must never be pressed. */
  risk: RiskKind | null;
  riskReason: string | null;
  /** required or aria-required. */
  required: boolean | null;
  /** The repeating group the control sits in: 'list:3' | 'table:0' | 'grid:1'. */
  groupId: string | null;
  /** Indices into State.landmarks: the innermost landmark, and the enclosing navigation landmark. */
  landmark: number | null;
  navLandmark: number | null;
  /**
   * PANT-3228, optional: a visible button or link styled as the main action (filled, or a
   * primary/cta class). Absent in snapshots taken before it.
   */
  primary?: boolean;
}

export interface State {
  /** Stable signature (hex). Same screen state => same id across runs. */
  id: string;
  url: string;
  /** Normalized route, e.g. /u/:id?tab=posts */
  route: string;
  title: string;
  headings: string[];
  dialogs: string[];
  selectedTabs: string[];
  /**
   * Discovery depth: the min hops from the start state found so far over traversable edges (to set,
   * note null, 'inferred-from-href' or 'new-tab'). Lowered when the crawl finds a shorter way in
   * (D10); parent/via keep the first discovery path. Levels recomputes the shortest path post-crawl.
   */
  depth: number;
  /** URL that reproduces this state on a fresh load, or null if it can only be reached by replay. */
  entryUrl: string | null;
  /** State this one was first reached from (null for the start state). */
  parent: string | null;
  /** The action on `parent` that first reached this state. Replay = reach(parent) + via. */
  via: ActionRef | null;
  textLength: number;
  /** Optional: words of visible text. Absent in snapshots taken before the merge of main (PANT-1388, D13). */
  wordCount?: number;
  /** Optional: distinct visible sections. Absent in snapshots taken before the merge of main (PANT-1388, D13). */
  sectionCount?: number;
  pageHeight: number;
  controls: Control[];
  discoveredAt: string;
  /** True once every candidate action on this state has been tried (or capped). */
  explored: boolean;
  /** Number of candidate actions skipped because of per-state caps. */
  actionsCapped: number;
  /**
   * True when bounded mode's maxDepth stopped expansion of this state. Never set in full or flows
   * mode, where maxDepth is only a priority penalty. A depth-capped state is partial, not complete.
   */
  depthCapped: boolean;
  screenshot: Screenshot | null;
  /**
   * Dead-page triage (2026-12-03), optional: why `screenshot` is null although screenshots are on (the
   * route matches excludeRoutes, the capture failed, the page's renderer died or a step got stuck during
   * it, the full-page shot timed out and the viewport-height shot after it did too), or why the image
   * covers less than usual (the full-page shot timed out, and the image is a viewport-height shot taken
   * in a fresh page: review round 2, N3). Absent when there is nothing to say, and in snapshots taken
   * before it. `screenshot` itself is always an image record or null, never missing (review round 2, N1).
   */
  screenshotNote?: string;
  /**
   * D16 (review finding 1), optional: what the live Clerk guard saw on this page before it was
   * recorded, in a crawl with a guard (role.signIn or role.orgGuard). `checked` false only for a page
   * on role.signIn.noClerkPaths that carries no Clerk (`note` says so). Absent without a guard, and in
   * snapshots taken before it.
   */
  authCheck?: { checked: boolean; signedIn: boolean | null; org: string | null; note?: string };
  landmarks: Landmark[] | null;
  stepMarkers: StepMarkers | null;
  styles: StyleSample | null;
  contrastSamples: ContrastSample[] | null;
  audits: StateAudits | null;
}

export type ActionType = 'click' | 'select' | 'type' | 'navigate';

export interface ActionRef {
  type: ActionType;
  controlKey: string | null;
  /** select: option value; type: text; navigate: url */
  value: string | null;
}

export interface Edge {
  from: string;
  /** Target state id, or null for a blocked edge (control mapped, never activated) or an exit. */
  to: string | null;
  action: ActionRef;
  label: string;
  /** True when the action was really performed. */
  activated: boolean;
  risk: RiskKind | null;
  /** For blocked/outbound edges: where it would go, if known. */
  targetUrl: string | null;
  /** Why this edge is special: "inferred-from-href", "budget", "new-tab", "left-app", ... */
  note: string | null;
}

export interface Viewport {
  name: string;
  width: number;
  height: number;
  isMobile?: boolean;
  hasTouch?: boolean;
}

/** What the crawler learned from the target's robots.txt. */
export interface RobotsMeta {
  fetched: boolean;
  status: number | null;
  optOut: boolean;
  optOutReason: string | null;
  crawlDelaySec: number | null;
  /** The one counter of robots aborts. */
  disallowedHits: number;
}

export interface SnapshotMeta {
  id: string;
  schemaVersion: number;
  target: string;
  startUrl: string;
  appVersion: string | null;
  role: string;
  /** Whether any chunk loaded a configured browser storage state. Older snapshots lack this provenance. */
  usedStorageState?: boolean;
  viewport: Viewport & { class: ViewportClass };
  /** Id of the crawl set this snapshot is a member of, or null for a single crawl. */
  crawlSet: string | null;
  mode: CrawlMode;
  /** 'default' only, for now. */
  theme: string;
  /** sha256 of the canonical resolved crawl config, minus outDir and role.storageState (src/config.ts). */
  configHash: string;
  /** The measure config used for flows-mode goals. */
  measureConfigHash: string | null;
  /** Set by the exemplar batch. */
  exemplar: 'good' | null;
  robots: RobotsMeta | null;
  startedAt: string;
  finishedAt: string | null;
  status: 'running' | 'complete' | 'budget-exhausted' | 'interrupted';
  stopReason: string | null;
  ariadneVersion: string;
  budget: Record<string, number>;
  stats: CrawlStats;
  /**
   * Triage t-044: app version changes the crawler saw during a session, in order (absent: none). The
   * version is re-read on every page it records from and from the start page every
   * APP_VERSION_CHECK_EVERY_STATES states and at session end (src/crawler.ts). Additive and optional:
   * graphs written before it, and graphs that saw no change, have no such key.
   */
  appVersionChanges?: AppVersionChange[];
  /**
   * D17: the pinned deployment this snapshot crawls (repo, pull request, branch, commit, deployment
   * id, URL, when it was recorded). Absent for a config without a pin.
   */
  pin?: PinCitation;
  /** D16: the role's Clerk test user and when its storageState was written at the latest session start. Absent for a role without signIn. Mode "ticket" (production): `mode` and `userId` instead of `email`. */
  signIn?: { email?: string; mode?: 'ticket'; userId?: string; storageStateAt: string | null };
  /** D16: the Clerk development instance whose dev-browser handshake was allowed (safety.clerkDevHandshake). */
  clerk?: { frontendApi: string; keyUrl: string };
  /**
   * PANT-1574 (ported): the role's live Clerk state at every settle, when role.orgGuard is set or the
   * role signs in: organizations seen and how many checks ran.
   */
  orgGuard?: {
    expectOrgId: string | null | undefined; forbiddenOrgIds: string[]; seen: (string | null)[]; checks: number;
    /** Review finding 1: pages taken as without Clerk on role.signIn.noClerkPaths (recorded unchecked). */
    noClerk?: number;
    /** Review finding 1: pages that could not be verified (the session stopped `signed out: unverified`). */
    unverified?: number;
    /** At the end of each session: states recorded with a check, without one, and in all (State.authCheck). */
    statesChecked?: number;
    statesUnchecked?: number;
    states?: number;
    /** Round-2 review N8: the signed-in user this snapshot is crawled as (the first one the guard saw); another one stops the session. */
    user?: string;
    /** Round-2 review N1: states whose Clerk state was read again after their capture (each must agree with the check). */
    afterCapture?: number;
    /**
     * Hang-fix rebase: states recorded on their check before the capture alone, because the capture timed
     * out, left no image and its page was replaced by a blank fresh one (nothing to read, nothing to guard).
     */
    afterCaptureNoPage?: number;
  };
  /** D16: safety.webSocketBlock, summed over the snapshot's sessions. Absent when no rule is set. */
  webSockets?: { closed: number; relayed: number; framesSent: number; framesDropped: number };
}

/** What a snapshot cites of its pin (src/pin.ts PinCitation). */
export interface PinCitation {
  name: string;
  url: string;
  source: 'record' | 'env';
  repo: string | null;
  pr: number | null;
  branch: string | null;
  commit: string | null;
  deploymentId: string | null;
  recordedAt: string | null;
}

/** One app version change seen during a session (t-044, SnapshotMeta.appVersionChanges). */
export interface AppVersionChange {
  /** The version this session crawled until then (the start page's, or the version the run queue admitted the chunk on). */
  from: string;
  /** The version the start page reports now. */
  to: string;
  /** When it was seen (ISO). */
  detectedAt: string;
  /** CheckpointV2.chunk.index of the session (0 in bounded and flows mode). */
  session: number;
  /**
   * How it was seen: 'page' (a page the crawler was about to record from carried another version and
   * the start page confirmed it), 'periodic' (the every-N-states start-page check), 'session-end'
   * (the check after the last state), 'session-start' (the start page of a session the run queue
   * admitted on `from`), 'page-reload' (triage t-056: the start page was read at once because a page
   * reloaded or navigated by itself under the crawler).
   */
  via: 'page' | 'periodic' | 'session-end' | 'session-start' | 'page-reload';
  /** The page that showed `to` (the start URL for the start-page checks; for 'page-reload', the page that reloaded). */
  url: string;
  /**
   * The state count at the last check that confirmed `from`: states[0..confirmedStates) were recorded
   * on `from`. States are recorded in order, and a deployment only moves forward in time.
   */
  confirmedStates: number;
  /**
   * Ids of the states recorded after that check and before the change was seen. Their pages carried
   * no version, so they may belong to either build. Empty when the change was caught before anything
   * unconfirmed was recorded (every page carries the version).
   */
  suspectStates: string[];
  /**
   * queue.appVersionChange in force. 'refuse': the session ended there, before anything else was
   * recorded (status interrupted, stopReason "app version changed ..."). 'warn': the crawl went on
   * and every state from the next one on was recorded on `to`.
   */
  action: 'warn' | 'refuse';
}

/**
 * Triage t-042: one page timeout the crawler recovered from instead of ending the session, recorded
 * against the state (and, for a replayed or performed action, the edge) it happened on.
 */
export interface PageTimeout {
  /**
   * 'navigation': loading a state's entry URL, or a navigate action, timed out or failed at the network
   * level; 'screenshot': a state's capture timed out (the state is kept, without an image);
   * 'page': anything else on the page timed out while a state was explored.
   */
  kind: 'navigation' | 'screenshot' | 'page';
  /**
   * Dead-page triage (2026-12-03), optional: set when the page could not answer rather than took too
   * long by its own timeout. 'crashed': its renderer died; 'closed': it closed by itself; 'stuck': a
   * page call did not settle within the crawler's step bound. Absent for a timeout or a network failure.
   */
  cause?: 'crashed' | 'closed' | 'stuck';
  /** The state being reached, recorded or explored (null: none yet). */
  stateId: string | null;
  /** The edge's action label when an action was being replayed or performed, else null. */
  action: string | null;
  /** The URL being loaded, or the page's URL. */
  url: string;
  /** When (ISO). */
  at: string;
  /** The error's first line, at most 300 characters. */
  message: string;
}

/**
 * Triage t-056: one time the page reloaded or navigated by itself under a page call of the crawler (an
 * app that reloads its pages onto a new build, a late redirect). Recorded against the state (and, for
 * an action, the edge) it happened on; it is not a page timeout and never counts as one.
 */
export interface PageReload {
  /**
   * What the crawler was doing: 'action' (looking up the control of an action it was about to perform;
   * the action is tried again), 'settle' (collecting the page an action led to, which kept reloading;
   * the action is given up), 'version-read' (reading the page's app version), 'screenshot' (capturing
   * the state; it is kept, without an image), 'explore' (anything else while the state was reached or
   * explored, such as a replayed action; the attempt at the state is over).
   */
  during: 'action' | 'settle' | 'version-read' | 'screenshot' | 'explore';
  /** The state being reached, recorded or explored (null: none yet). */
  stateId: string | null;
  /** The edge's action label when an action was being performed, else null. */
  action: string | null;
  /** The page's URL (the state's, when the page has none). */
  url: string;
  /** When (ISO). */
  at: string;
  /** The error's first line, at most 300 characters. */
  message: string;
}

export interface CrawlStats {
  actionsPerformed: number;
  actionsFailed: number;
  replays: number;
  unreachableStates: number;
  blockedRequests: number;
  nearDuplicateMerges: number;
  budgetSkips: number;
  elapsedSec: number;
  screenshotSec: number;
  auditSec: number | null;
  styleSec: number | null;
  /** Time spent writing checkpoint.json. */
  checkpointSec: number;
  /**
   * Triage t-042: page timeouts the crawler recorded and recovered from, summed across sessions
   * (absent: none). Each one is in pageTimeoutLog while it holds fewer than PAGE_TIMEOUT_LOG_MAX.
   */
  pageTimeouts?: number;
  /** The first PAGE_TIMEOUT_LOG_MAX (200) page timeouts, in order (absent: none). */
  pageTimeoutLog?: PageTimeout[];
  /**
   * Triage t-042: states given up after MAX_STATE_TIMEOUT_ATTEMPTS (3) attempts ended in page timeouts
   * (or, t-056, in the page reloading under the crawler), in order (absent: none). Each is also
   * counted in unreachableStates and marked explored.
   */
  givenUpStates?: GivenUpState[];
  /**
   * Triage t-056: times the page reloaded or navigated by itself under the crawler and the crawl went on
   * in a fresh page, summed across sessions (absent: none). Each one is in pageReloadLog while it
   * holds fewer than PAGE_RELOAD_LOG_MAX. Never counted in pageTimeouts.
   */
  pageReloads?: number;
  /** The first PAGE_RELOAD_LOG_MAX (200) of them, in order (absent: none). */
  pageReloadLog?: PageReload[];
  /**
   * Crawl follow-ups (review A-1): seconds the crawler's process did not run at all (a frozen cgroup, a
   * SIGSTOP), summed across sessions (absent: none). Counted as paused time, like a wait for the host
   * load: never in elapsedSec, never against a time budget or a page step's bound.
   */
  hostPausedSec?: number;
  /**
   * Dead-click counting (2026-12-22), optional: clicks not pressed because another element was on top
   * of the control (an open panel, a sheet's backdrop, a menu), summed across sessions (absent: none).
   * Never counted in actionsFailed: a person closes the panel first. Each is in coveredActionLog while
   * it holds fewer than ACTION_LOG_MAX.
   */
  actionsCovered?: number;
  /** The first ACTION_LOG_MAX (200) covered clicks, in order (absent: none). */
  coveredActionLog?: ActionMiss[];
  /**
   * Dead-click counting (2026-12-22), optional: the first ACTION_LOG_MAX (200) actions counted in
   * actionsFailed, in order (absent: none, or a snapshot taken before it).
   */
  failedActionLog?: ActionMiss[];
}

/** One action the crawler could not perform (stats.failedActionLog) or found covered (stats.coveredActionLog). */
export interface ActionMiss {
  /** The state the action was tried on. */
  stateId: string;
  /** Its route. */
  route: string;
  /** The edge's action label. */
  action: string;
  /** Why: the error's first line (at most 300 characters), or `covered by <element>`. */
  message: string;
  /** Covered clicks: the element on top. */
  coveredBy?: string;
  /** When (ISO). */
  at: string;
}

/** One state the crawler gave up on after its attempts ended in page timeouts or reloads (t-042, t-056, CrawlStats.givenUpStates). */
export interface GivenUpState {
  stateId: string;
  /** Its entry URL, else its URL. */
  url: string;
  /** Attempts that ended in a page timeout (or in the page reloading under the crawler), over every session. */
  attempts: number;
  /** When it was given up (ISO). */
  at: string;
}

export interface Graph {
  snapshot: SnapshotMeta;
  states: State[];
  edges: Edge[];
}
