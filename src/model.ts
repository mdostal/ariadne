// Graph model. docs/graph-schema.md documents these shapes; keep the two in sync.

export const SCHEMA_VERSION = 1;

export type Visibility = 'visible' | 'folded' | 'hidden';

/** Why a control is mapped but never activated. */
export type RiskKind = 'destructive' | 'outbound' | 'form-submit' | 'session' | 'download';

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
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
  /** `required` attribute or aria-required="true" (form fields). */
  required: boolean;
  expanded: boolean | null;
  selected: boolean;
  options: { value: string; label: string }[] | null;
  inDialog: boolean;
  /** Inside a signature.ignoreSelectors region: mapped, but does not affect the state signature. */
  ignored: boolean;
  box: Box;
  visibility: Visibility;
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
  /** Form field marked required. Absent in snapshots taken before PANT-1388. */
  required?: boolean;
  inDialog: boolean;
  href: string | null;
  /** Set when the control is mapped but must never be pressed. */
  risk: RiskKind | null;
  riskReason: string | null;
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
  depth: number;
  /** URL that reproduces this state on a fresh load, or null if it can only be reached by replay. */
  entryUrl: string | null;
  /** State this one was first reached from (null for the start state). */
  parent: string | null;
  /** The action on `parent` that first reached this state. Replay = reach(parent) + via. */
  via: ActionRef | null;
  textLength: number;
  /** Words of visible text. Absent in snapshots taken before PANT-1388. */
  wordCount?: number;
  /** Distinct visible sections. Absent in snapshots taken before PANT-1388. */
  sectionCount?: number;
  pageHeight: number;
  controls: Control[];
  discoveredAt: string;
  /** True once every candidate action on this state has been tried (or capped). */
  explored: boolean;
  /** Number of candidate actions skipped because of per-state caps. */
  actionsCapped: number;
  /** Screenshot path relative to the run directory (e.g. screenshots/<id>.jpg), or absent/null when not taken. */
  screenshot?: string | null;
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
  /** Playwright device whose user agent the crawl sends (e.g. "iPad Mini"). Default: iPhone 13
   * when isMobile, else Desktop Chrome. */
  device?: string;
}

export interface SnapshotMeta {
  id: string;
  schemaVersion: number;
  target: string;
  startUrl: string;
  appVersion: string | null;
  role: string;
  viewport: Viewport;
  startedAt: string;
  finishedAt: string | null;
  status: 'running' | 'complete' | 'budget-exhausted' | 'interrupted';
  stopReason: string | null;
  ariadneVersion: string;
  budget: Record<string, number>;
  stats: CrawlStats;
  /** Active Clerk organizations seen at every settle, when role.orgGuard is set (PANT-1574). */
  orgGuard?: { expectOrgId: string | null | undefined; forbiddenOrgIds: string[]; seen: (string | null)[]; checks: number };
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
}

export interface Graph {
  snapshot: SnapshotMeta;
  states: State[];
  edges: Edge[];
}
