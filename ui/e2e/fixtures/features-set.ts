// The Features view's e2e data (ui-features-view): one synthetic crawl set whose members carry hand-written
// features.json and walkthroughs.json files, one member per designed state. This module holds the ids and
// values only (no runtime imports beyond hostile.ts), so the spec can import it; make-features-set.ts writes
// the files. Per hostile.ts (SEC MOD-1), one feature name and nav label hold HOSTILE_TEXT, its route prefix
// SCRIPT_PAYLOAD, and one walkthrough's flow id HTML_PAYLOAD with a javascript: reachedState.
import { HOSTILE_TEXT, HTML_PAYLOAD, JS_URL, SCRIPT_PAYLOAD } from "./hostile";

export const FEATURES_SET_ID = "featview-signed-out-set-20261123T000000Z";
export const FEATURES_TARGET = "featview";

export interface FixtureFeature {
  id: string;
  name: string;
  routePrefix: string;
  navLabel: string | null;
  /** Number of states (the generator takes this many of the member's state ids, in order). */
  states: number;
  coverage: { complete: number; partial: number; unexplored: number };
}

export interface FixtureWalkthrough {
  flowId: string;
  status: "reached" | "not-found" | "pending";
  /** A state index of the member (turned into its state id), a literal string, or null. */
  reachedState: number | string | null;
  statesExplored: number;
  fallbackUsed: boolean;
  featureId: string | null;
}

export interface FeaturesMember {
  id: string;
  viewport: { name: string; width: number; height: number; class: "desktop" | "tablet" | "mobile" | "custom"; isMobile: boolean; hasTouch: boolean; source: "preset" | "custom" };
  /** features.json; null writes none. */
  features: { version: number; features: FixtureFeature[]; unassigned: number } | null;
  /** walkthroughs.json; null writes none (unless walkthroughsText is set). */
  walkthroughs: FixtureWalkthrough[] | null;
  /** Entries that are not walkthrough records, inserted into walkthroughs.json after the first walkthrough. */
  malformed?: unknown[];
  /** Literal walkthroughs.json text, written instead (a damaged file). */
  walkthroughsText?: string;
}

export const PUBLISH = "/compose|new post";
export const SETTINGS = "/settings|settings";
export const TEAM = "/team|team";
export const DOCS = "/docs|";
export const HOSTILE_FEATURE = `/h/${SCRIPT_PAYLOAD}|hostile`;
export const HOSTILE_ROUTE_PREFIX = `/h/${SCRIPT_PAYLOAD}`;
/** A flow id holding the HTML payload (a flow id is config text, so it is shown literally too). */
export const HOSTILE_FLOW = `hostile-${HTML_PAYLOAD}`;

/** The ratio make-features-set.ts writes into features.json (complete / all; 0 for none), as features.ts derives it. */
export function coverageRatio(c: { complete: number; partial: number; unexplored: number }): number {
  const t = c.complete + c.partial + c.unexplored;
  return t === 0 ? 0 : c.complete / t;
}

/**
 * desktop: five features with ties on state count (Publish and Settings 4; Team and Docs 2) and on ratio
 * (Team and Docs 0.5), and every walkthrough case: reached (tied), pending (tied), not-found with featureId
 * null and fallback used, not-found tied with no fallback, reached with a featureId no feature has, and the
 * hostile reached flow with a javascript: reachedState (never a link).
 */
export const DESKTOP: FeaturesMember = {
  id: "featview-signed-out-desktop-20261123T000000Z",
  viewport: { name: "desktop", width: 1440, height: 900, class: "desktop", isMobile: false, hasTouch: false, source: "preset" },
  features: {
    version: 1,
    unassigned: 2,
    features: [
      { id: PUBLISH, name: "Publish", routePrefix: "/compose", navLabel: "New post", states: 4, coverage: { complete: 3, partial: 1, unexplored: 0 } },
      { id: SETTINGS, name: "Settings", routePrefix: "/settings", navLabel: "Settings", states: 4, coverage: { complete: 1, partial: 1, unexplored: 2 } },
      { id: TEAM, name: "Team", routePrefix: "/team", navLabel: "Team", states: 2, coverage: { complete: 1, partial: 1, unexplored: 0 } },
      { id: DOCS, name: "Docs", routePrefix: "/docs", navLabel: null, states: 2, coverage: { complete: 1, partial: 0, unexplored: 1 } },
      { id: HOSTILE_FEATURE, name: HOSTILE_TEXT, routePrefix: HOSTILE_ROUTE_PREFIX, navLabel: HOSTILE_TEXT, states: 1, coverage: { complete: 0, partial: 0, unexplored: 1 } },
    ],
  },
  walkthroughs: [
    { flowId: "publish-post", status: "reached", reachedState: 2, statesExplored: 9, fallbackUsed: false, featureId: PUBLISH },
    { flowId: "change-email", status: "pending", reachedState: null, statesExplored: 0, fallbackUsed: false, featureId: SETTINGS },
    { flowId: "export-data", status: "not-found", reachedState: null, statesExplored: 64, fallbackUsed: true, featureId: null },
    { flowId: "invite-member", status: "not-found", reachedState: null, statesExplored: 12, fallbackUsed: false, featureId: TEAM },
    { flowId: "open-billing", status: "reached", reachedState: 9, statesExplored: 5, fallbackUsed: false, featureId: "/billing|billing" },
    { flowId: HOSTILE_FLOW, status: "reached", reachedState: JS_URL, statesExplored: 3, fallbackUsed: false, featureId: HOSTILE_FEATURE },
  ],
};

/** tablet: features.json, no walkthroughs.json ("No walkthroughs: crawl with --mode flows"). */
export const TABLET: FeaturesMember = {
  id: "featview-signed-out-tablet-20261123T000000Z",
  viewport: { name: "tablet", width: 768, height: 1024, class: "tablet", isMobile: true, hasTouch: true, source: "preset" },
  features: {
    version: 1,
    unassigned: 0,
    features: [
      { id: PUBLISH, name: "Publish", routePrefix: "/compose", navLabel: "New post", states: 3, coverage: { complete: 2, partial: 0, unexplored: 1 } },
      { id: "/search|search", name: "Search", routePrefix: "/search", navLabel: "Search", states: 1, coverage: { complete: 1, partial: 0, unexplored: 0 } },
    ],
  },
  walkthroughs: null,
};

/**
 * mobile: no features.json ("No feature inventory yet"); its walkthroughs all show as not tied, and two
 * entries that are not records are counted as "2 malformed walkthroughs not shown".
 */
export const MOBILE: FeaturesMember = {
  id: "featview-signed-out-mobile-20261123T000000Z",
  viewport: { name: "mobile", width: 390, height: 844, class: "mobile", isMobile: true, hasTouch: true, source: "preset" },
  features: null,
  walkthroughs: [
    { flowId: "export-data", status: "not-found", reachedState: null, statesExplored: 7, fallbackUsed: false, featureId: null },
    { flowId: "publish-post", status: "pending", reachedState: null, statesExplored: 0, fallbackUsed: false, featureId: PUBLISH },
  ],
  malformed: [null, "not-a-walkthrough"],
};

/** 1920x1080: features.json from another version ("Re-derive needed") and a damaged walkthroughs.json ("Could not read", Retry). */
export const WIDE: FeaturesMember = {
  id: "featview-signed-out-1920x1080-20261123T000000Z",
  viewport: { name: "1920x1080", width: 1920, height: 1080, class: "custom", isMobile: false, hasTouch: false, source: "custom" },
  features: {
    version: 2,
    unassigned: 0,
    features: [{ id: PUBLISH, name: "Publish", routePrefix: "/compose", navLabel: "New post", states: 1, coverage: { complete: 1, partial: 0, unexplored: 0 } }],
  },
  walkthroughs: null,
  walkthroughsText: '{"walkthroughsVersion": 1, "snapshotId": ',
};

export const FEATURES_MEMBERS: readonly FeaturesMember[] = [DESKTOP, TABLET, MOBILE, WIDE];

/** The i-th state id of a member: 16 hex digits, distinct per member. */
export function featuresStateId(m: FeaturesMember, i: number): string {
  const prefix = { desktop: "d", tablet: "e", mobile: "f", custom: "c" }[m.viewport.class];
  return `${prefix}${String(i + 1).padStart(15, "0")}`;
}

/** How many states a member's graph holds: every feature's states plus the unassigned ones (at least one). */
export function stateTotal(m: FeaturesMember): number {
  const f = m.features;
  return Math.max(1, (f?.features.reduce((n, x) => n + x.states, 0) ?? 0) + (f?.unassigned ?? 0));
}
