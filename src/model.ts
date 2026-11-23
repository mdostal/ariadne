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

/** One full-page shot of a state. `path` is relative to the run directory: screens/<stateId>.webp|png. */
export interface Screenshot {
  path: string;
  kind: 'full-page';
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
}

export interface RawPage {
  url: string;
  title: string;
  headings: string[];
  dialogs: string[];
  selectedTabs: string[];
  textLength: number;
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
}

export interface Graph {
  snapshot: SnapshotMeta;
  states: State[];
  edges: Edge[];
}
