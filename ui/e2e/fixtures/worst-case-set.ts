// The worst-case crawl set (story seed-worst-case-fixture, plan ui-quality-passes): the synthetic data every
// "clean" check, capture and judged image is taken on, as ids and values only (no runtime import beyond
// hostile.ts), so a spec, the seed (sandbox-seed-freeze) or the manifest's tests can import it without
// running the generator. make-worst-case-set.ts writes it:
//
//   node --import tsx ui/e2e/fixtures/make-worst-case-set.ts <runsDir> <homeDir> <fromSnapshotId>
//
// It is built to break layouts: the main set has five members of five widths (1440, 720, 768, 390, 320),
// one route of exactly 120 characters of unbroken text, a 150-character title, HOSTILE_TEXT in one state
// title (and, per hostile.ts, in one feature name and one suggestion name), a dense state of 40 controls,
// every state-level leaf of the registry at every scope, and at least one state per member with no
// screenshot (triage t-032). Every id and timestamp below is a constant: the generator reads no clock and
// draws no random value, so two runs write identical files and a route parameter in the seed index stays
// valid.
//
// What is written under runs/ (sets/<id>/set.json and one run directory per member: graph.json, a
// screenshot per state under screens/, and, where the table below says so, scores.json, features.json,
// walkthroughs.json, suggestions.json):
//   WC_SET_ID          main: five members, measured, flows, features, suggestions; tablet is a partial crawl
//   WC_STALE_SET_ID    two members, measured; desktop's graph.json changed after measure ("graph changed")
//   WC_UNMEASURED_SET_ID  two members, crawled, never measured
//   WC_MIXED_SET_ID    desktop measured with flows, mobile not measured
//   WC_EMPTY_SET_ID    one member with no states, measured with no flows; no features.json, no suggestions
//   WC_DAMAGED_SET_ID  one member whose features.json does not parse; its target's overlay fails validation
//   WC_BADSET_SET_ID   a set.json that does not parse, and one readable snapshot that names the set
//   WC_QUEUE_SET_ID    a full-mode set, unfinished: desktop interrupted, mobile pending (the jobs' set)
//   WC_BROKEN_ID       a snapshot outside every set whose graph.json does not parse, with no scores.json
// What is written under home/ (folders 0700, files 0600, as src/paths.ts writes them):
//   jobs/<id>.json     a done, a failed, a cancelled, a queued and a stale running job (clock: static), a
//                      running measure job for act and smoke runs (clock: restamped), and a file at a valid
//                      job id that is not a job status
//   queue/<id>.json    the queue entries of the five crawl-set-chunk jobs
//   targets/<t>/overlay.json  the main target's priorities (and one rejected suggestion), an overlay with no
//                      rules for the empty target, and one that fails validation for the damaged target
//
// The page-state summary: PAGE_STATES maps every page-state key of the view manifest's worst-case entries
// (read through scripts/ui-quality/manifest.ts) to its route parameters and its clock, the two fields a seed-index
// entry has (C16). NOT_PROVIDED names the two root-wide empty states this fixture cannot hold, DAMAGED the
// damaged files and the keys each serves. The generator prints them; sandbox-seed-freeze copies the map
// into seed-index.json under sets.worst-case.
import { HOSTILE_TEXT, HTML_PAYLOAD, JS_URL, SCRIPT_PAYLOAD } from "./hostile";
import type { FixtureSuggestion } from "./suggestions-set";

/** The UTC stamp every id carries. */
export const WC_STAMP = "20261201T000000Z";
/** The one time the fixture's files record where a time is needed and no other is given. */
export const WC_TIME = "2026-12-01T00:00:00.000Z";
/** The name of this set in the seed index (C1 `seed`, C16 `sets.<name>`). */
export const WC_SEED_NAME = "worst-case";

export const WC_TARGET = "worstcase";
/** The empty set's target; its overlay holds no rules (priorities.empty). */
export const WC_EMPTY_TARGET = "worstcase-empty";
/** The damaged set's target; its overlay fails validation (priorities.error, suggestions.error). */
export const WC_DAMAGED_TARGET = "worstcase-damaged";

const setId = (target: string, role: string): string => `${target}-${role}-set-${WC_STAMP}`;
const snapId = (target: string, role: string, viewport: string): string => `${target}-${role}-${viewport}-${WC_STAMP}`;

export const WC_SET_ID = setId(WC_TARGET, "signed-out");
export const WC_STALE_SET_ID = setId(WC_TARGET, "stale");
export const WC_UNMEASURED_SET_ID = setId(WC_TARGET, "unmeasured");
export const WC_MIXED_SET_ID = setId(WC_TARGET, "mixed");
export const WC_EMPTY_SET_ID = setId(WC_EMPTY_TARGET, "signed-out");
export const WC_DAMAGED_SET_ID = setId(WC_DAMAGED_TARGET, "signed-out");
export const WC_BADSET_SET_ID = setId(WC_TARGET, "badset");
export const WC_QUEUE_SET_ID = setId(WC_TARGET, "queue");
/** A snapshot outside every set whose graph.json does not parse and which has no scores.json. */
export const WC_BROKEN_ID = snapId(WC_TARGET, "broken", "desktop");

// ---------- the 120-character route ----------

const LONG_SEGMENT =
  "quarterlyrevenuebreakdownbyregionandproductlinewithforecastcomparisonvarianceanalysisandcustomersegmentsforallsalesteams";
/** Exactly 120 characters: "/reports/" and one unbroken segment (no space, hyphen or slash in it). */
export const LONG_ROUTE = `/reports/${LONG_SEGMENT}`.slice(0, 120);
if (LONG_ROUTE.length !== 120) throw new Error(`worst-case-set: LONG_ROUTE is ${LONG_ROUTE.length} characters, not 120`);
/** A 150-character title, beside the long route. */
export const LONG_TITLE = "Quarterly revenue breakdown by region and product line, with the forecast comparison, the variance analysis and the customer segments of every sales team";

/** The hostile route (both text payloads), as the other fixtures write it. */
export const HOSTILE_ROUTE = `/xss/${HTML_PAYLOAD}${SCRIPT_PAYLOAD}`;

// ---------- the state catalogue ----------

export interface WcControl {
  key: string;
  role: "link" | "button" | "textbox" | "tab";
  name: string;
  risk?: "form-submit" | "destructive";
  href?: string;
}

/** A state of the catalogue. A set's state `i` has the id stateId(set prefix, i). */
export interface WcState {
  route: string;
  title: string;
  dialogs: string[];
  selectedTabs: string[];
  /** The state it was reached from (its parent) and the control pressed there; null for the start state. */
  from: { state: number; control: string } | null;
  /** The named controls; `filler` more ("Row N") follow them. */
  controls: WcControl[];
  filler: number;
  pageHeight: number;
}

const c = (key: string, role: WcControl["role"], name: string, extra: Partial<WcControl> = {}): WcControl => ({ key, role, name, ...extra });

/** Controls per state: the named ones plus `filler`. The dense state (11) has 40. */
export const STATES: readonly WcState[] = [
  /* 0 */ {
    route: "/", title: "Home", dialogs: [], selectedTabs: [], from: null, pageHeight: 1400, filler: 4,
    controls: [
      c("nav-reports", "link", "Reports"), c("nav-settings", "link", "Settings"), c("nav-team", "link", "Team"),
      c("nav-billing", "link", "Billing"), c("nav-help", "link", "Help"), c("nav-archive", "link", "Archive"),
      c("nav-hostile", "link", "Imported page", { href: JS_URL }),
    ],
  },
  /* 1 */ {
    route: "/reports", title: "Reports", dialogs: [], selectedTabs: [], from: { state: 0, control: "nav-reports" }, pageHeight: 2600, filler: 12,
    controls: [
      c("new-report", "button", "New report"), c("open-long", "link", "Quarterly revenue breakdown"), c("filter", "button", "Filter"),
      c("scheduled", "link", "Scheduled reports"),
    ],
  },
  /* 2 */ {
    route: "/reports/new", title: "New report", dialogs: [], selectedTabs: [], from: { state: 1, control: "new-report" }, pageHeight: 1200, filler: 2,
    controls: [c("report-name", "textbox", "Report name"), c("create-report", "button", "Create report", { risk: "form-submit" })],
  },
  /* 3 */ {
    route: LONG_ROUTE, title: LONG_TITLE, dialogs: [], selectedTabs: [], from: { state: 1, control: "open-long" }, pageHeight: 4800, filler: 10,
    controls: [c("export", "button", "Export"), c("delete-report", "button", "Delete report", { risk: "destructive" })],
  },
  /* 4 */ {
    route: "/reports", title: "Reports, filter open", dialogs: ["Filter reports"], selectedTabs: [], from: { state: 1, control: "filter" }, pageHeight: 2600, filler: 6,
    controls: [c("apply-filter", "button", "Apply filter"), c("close-filter", "button", "Close")],
  },
  /* 5 */ {
    route: "/settings", title: "Settings", dialogs: [], selectedTabs: ["General"], from: { state: 0, control: "nav-settings" }, pageHeight: 2000, filler: 8,
    controls: [c("tab-notifications", "tab", "Notifications"), c("display-name", "textbox", "Display name"), c("save-settings", "button", "Save", { risk: "form-submit" })],
  },
  /* 6 */ {
    route: "/settings", title: "Settings, notifications", dialogs: [], selectedTabs: ["Notifications"], from: { state: 5, control: "tab-notifications" }, pageHeight: 1800, filler: 6,
    controls: [c("tab-general", "tab", "General")],
  },
  /* 7 */ {
    route: "/team", title: "Team", dialogs: [], selectedTabs: [], from: { state: 0, control: "nav-team" }, pageHeight: 1600, filler: 5,
    controls: [c("invite", "button", "Invite")],
  },
  /* 8 */ {
    route: "/team", title: "Invite a member", dialogs: ["Invite a member"], selectedTabs: [], from: { state: 7, control: "invite" }, pageHeight: 1600, filler: 0,
    controls: [c("invite-email", "textbox", "Email"), c("send-invite", "button", "Send invite", { risk: "form-submit" })],
  },
  /* 9 */ {
    route: "/billing", title: "Billing", dialogs: [], selectedTabs: [], from: { state: 0, control: "nav-billing" }, pageHeight: 1400, filler: 3,
    controls: [c("cancel-plan", "button", "Cancel plan", { risk: "destructive" })],
  },
  /* 10 */ {
    route: HOSTILE_ROUTE, title: HOSTILE_TEXT, dialogs: [HOSTILE_TEXT], selectedTabs: [], from: { state: 0, control: "nav-hostile" }, pageHeight: 900, filler: 1,
    controls: [c("hostile-link", "link", HOSTILE_TEXT, { href: JS_URL })],
  },
  /* 11 */ {
    route: "/help", title: "Help centre", dialogs: [], selectedTabs: [], from: { state: 0, control: "nav-help" }, pageHeight: 9000, filler: 40,
    controls: [],
  },
  /* 12 */ {
    route: "/archive", title: "Archive", dialogs: [], selectedTabs: [], from: { state: 0, control: "nav-archive" }, pageHeight: 1200, filler: 2,
    controls: [],
  },
  /* 13 */ {
    route: "/reports/scheduled", title: "Scheduled reports", dialogs: [], selectedTabs: [], from: { state: 1, control: "scheduled" }, pageHeight: 1500, filler: 4,
    controls: [],
  },
  /* 14 */ {
    route: "/reports", title: "Reports, compact list", dialogs: [], selectedTabs: [], from: { state: 0, control: "nav-reports" }, pageHeight: 3200, filler: 8,
    controls: [c("new-report", "button", "New report")],
  },
];

/** The id of state `i` of a set whose ids start with `prefix` (16 lower-case hex, the state id rule). */
export function stateId(prefix: string, i: number): string {
  return `${prefix}${i.toString(16).padStart(16 - prefix.length, "0")}`;
}

// ---------- values ----------

/** A raw value: a number (ok), 'n/a', 'failed', or null (absent: "not measured"). */
export type Raw = number | "n/a" | "failed" | null;

/** Hand-set state-leaf values of the main set's desktop member, by state index: [fold, page] (scope 'whole' uses page). Every other leaf gets a generated ok value. */
export const HAND_VALUES: Record<number, Record<string, [Raw, Raw]>> = {
  1: { "items.controls": [12, 28], "groupings.listTableGroups": [3, 9] },
  3: { "items.controls": [6, 22], "items.textLength": [null, 18_400], "items.textDensity": [null, 61.5] },
  9: { "items.links": ["n/a", "n/a"] },
  10: { "items.choiceCostSec": ["failed", "failed"] },
  11: { "items.controls": [18, 40], "items.textLength": [null, 42_000], "items.headings": [null, 64] },
};

/** The app leaves of a measured member (coverage follows the member: complete, or partial for a partial crawl). */
export const APP_VALUES: Record<string, number> = {
  "levels.shareAtLevelK": 0.5,
  "connectivity.compactness": 0.416666,
  "connectivity.stratum": 0.183333,
};

// ---------- features, walkthroughs, flows, suggestions (main set) ----------

export interface WcFeature { id: string; name: string; routePrefix: string; navLabel: string | null; states: number[] }

/** The feature inventory of the main set's members (each keeps the states it has); state 0 and 12 are unassigned. */
export const FEATURES: readonly WcFeature[] = [
  { id: "/reports|reports", name: "Reports", routePrefix: "/reports", navLabel: "Reports", states: [1, 2, 3, 4, 13, 14] },
  { id: "/settings|settings", name: "Settings", routePrefix: "/settings", navLabel: "Settings", states: [5, 6] },
  { id: "/team|team", name: "Team", routePrefix: "/team", navLabel: "Team", states: [7, 8] },
  { id: "/billing|billing", name: "Billing", routePrefix: "/billing", navLabel: "Billing", states: [9] },
  { id: `/xss/${SCRIPT_PAYLOAD}|hostile`, name: HOSTILE_TEXT, routePrefix: `/xss/${SCRIPT_PAYLOAD}`, navLabel: HOSTILE_TEXT, states: [10] },
  { id: "/help|", name: "Help centre", routePrefix: "/help", navLabel: null, states: [11] },
];
export const UNASSIGNED: readonly number[] = [0, 12];

export interface WcWalkthrough { flowId: string; status: "reached" | "not-found" | "pending"; reachedState: number | null; statesExplored: number; fallbackUsed: boolean; featureId: string | null }
/** walkthroughs.json of the main set's desktop member. */
export const WALKTHROUGHS: readonly WcWalkthrough[] = [
  { flowId: "create-report", status: "reached", reachedState: 2, statesExplored: 9, fallbackUsed: false, featureId: "/reports|reports" },
  { flowId: "open-long-report", status: "reached", reachedState: 3, statesExplored: 14, fallbackUsed: false, featureId: "/reports|reports" },
  { flowId: "invite-member", status: "pending", reachedState: null, statesExplored: 0, fallbackUsed: false, featureId: "/team|team" },
  { flowId: "reach-archive-export", status: "not-found", reachedState: null, statesExplored: 31, fallbackUsed: true, featureId: null },
];

export interface WcStep { from: number; to: number | null; type: "click" | "type"; control: string; value?: string; blocked?: boolean }
export interface WcFlow {
  /** A declared flow's id; an auto flow's id is flowIdOf(flow, prefix): `auto:` and the id of state `reaches`. */
  id: string;
  name: string;
  kind: "config" | "auto";
  /** Empty: the flow is not found at any member. */
  steps: WcStep[];
  branches: number;
  /** path.* leaves carry coverage 'partial' (the path was found in a partial crawl). */
  partial?: boolean;
  /** The reason a member where the flow is not found records (an auto flow is simply absent there). */
  notFound: string;
  /** An auto flow: the catalogue index of the state it reaches. */
  reaches?: number;
}

/** The flow id of `f` in a set whose state ids start with `prefix`. */
export function flowIdOf(f: WcFlow, prefix: string): string {
  return f.kind === "auto" ? `auto:${stateId(prefix, f.reaches as number)}` : f.id;
}

/**
 * The flows measured at the main, stale and mixed sets. A flow is resolved at a member that has every
 * state its steps name, and not found at the others.
 */
export const FLOWS: readonly WcFlow[] = [
  {
    id: "create-report", name: "Create a report", kind: "config", branches: 6, notFound: "no state matches to.control Create report",
    steps: [
      { from: 0, to: 1, type: "click", control: "nav-reports" },
      { from: 1, to: 2, type: "click", control: "new-report" },
      { from: 2, to: 2, type: "type", control: "report-name", value: "Quarterly revenue" },
      { from: 2, to: null, type: "click", control: "create-report", blocked: true },
    ],
  },
  {
    id: "open-long-report", name: "Open the quarterly revenue breakdown", kind: "config", branches: 14, partial: true, notFound: `no state matches to.route ${LONG_ROUTE}`,
    steps: [
      { from: 0, to: 1, type: "click", control: "nav-reports" },
      { from: 1, to: 3, type: "click", control: "open-long" },
    ],
  },
  {
    id: "invite-member", name: "Invite a team member", kind: "config", branches: 3, notFound: "no state matches to.control Send invite",
    steps: [
      { from: 0, to: 7, type: "click", control: "nav-team" },
      { from: 7, to: 8, type: "click", control: "invite" },
      { from: 8, to: 8, type: "type", control: "invite-email", value: "new.member@example.com" },
      { from: 8, to: null, type: "click", control: "send-invite", blocked: true },
    ],
  },
  { id: "reach-archive-export", name: "Export the archive", kind: "config", branches: 0, steps: [], notFound: "no state matches to.route /archive/export" },
  { id: "auto", reaches: 1, name: "Reports", kind: "auto", branches: 2, notFound: "", steps: [{ from: 0, to: 1, type: "click", control: "nav-reports" }] },
  { id: "auto", reaches: 5, name: "Settings", kind: "auto", branches: 2, notFound: "", steps: [{ from: 0, to: 5, type: "click", control: "nav-settings" }] },
];

/** The declared flows (measureConfig.flows) of the main target's scores. */
export const DECLS: readonly unknown[] = [
  { id: "create-report", name: "Create a report", to: { control: { role: "button", name: "Create report" } } },
  { id: "open-long-report", name: "Open the quarterly revenue breakdown", to: { route: LONG_ROUTE } },
  { id: "invite-member", name: "Invite a team member", to: { control: { role: "button", name: "Send invite" } } },
  { id: "reach-archive-export", name: "Export the archive", to: { route: "/archive/export" } },
];
/** The preset in force per viewport class (measureConfig.presetFor). */
export const PRESET_FOR = { desktop: "mouse@1", tablet: "touch@1", mobile: "touch@1", custom: "mouse@1" } as const;

/** The suggestions of the main set's desktop and mobile members (ids and scores are derived by the suggester's own functions). */
export const SUGGESTIONS: readonly FixtureSuggestion[] = [
  {
    key: "schedule", name: "Schedule a report", routePrefix: "/reports", from: { route: "/" }, to: { route: "/reports/scheduled" },
    rules: ["verb", "betweenness-entry"], featureId: "/reports|reports",
  },
  {
    key: "invite", name: "Invite a team member", routePrefix: "/team", from: { route: "/" }, to: { control: { role: "button", name: "Send invite" } },
    rules: ["form-submit", "create-dialog"], featureId: "/team|team",
  },
  {
    key: "long", name: LONG_TITLE, routePrefix: "/reports", from: { route: "/" }, to: { route: LONG_ROUTE },
    rules: ["betweenness-entry"], featureId: "/reports|reports",
  },
  {
    key: "hostile", name: HOSTILE_TEXT, routePrefix: "/xss", from: { route: "/" }, to: { heading: "Hostile heading" },
    rules: ["form-submit"], featureId: null, detail: `link ${JS_URL} ${HTML_PAYLOAD}`,
  },
  {
    key: "archive", name: "Export the archive", routePrefix: "/archive", from: { route: "/" }, to: { route: "/archive" },
    rules: ["verb"], featureId: null,
  },
];
/** The suggestion the main target's overlay marks rejected (the panel's Rejected list). */
export const REJECTED_SUGGESTION = "archive";

/** The main target's priority rules (overlay order). */
export const PRIORITIES: readonly { match: { route: string } | { feature: string }; weight: number; source: "cli" | "ui" }[] = [
  { match: { route: "/reports/*" }, weight: 10, source: "ui" },
  { match: { route: LONG_ROUTE }, weight: 25, source: "ui" },
  { match: { feature: "/team|team" }, weight: 3, source: "cli" },
  { match: { route: "/settings" }, weight: -5, source: "cli" },
  { match: { route: "/help" }, weight: -40, source: "cli" },
];

// ---------- sets and members ----------

export interface WcViewport {
  name: string; width: number; height: number; class: "desktop" | "tablet" | "mobile" | "custom";
  isMobile: boolean; hasTouch: boolean; source: "preset" | "custom";
}
const VP = {
  desktop: { name: "desktop", width: 1440, height: 900, class: "desktop", isMobile: false, hasTouch: false, source: "preset" },
  half: { name: "half-window", width: 720, height: 900, class: "custom", isMobile: false, hasTouch: false, source: "custom" },
  tablet: { name: "tablet", width: 768, height: 1024, class: "tablet", isMobile: true, hasTouch: true, source: "preset" },
  mobile: { name: "mobile", width: 390, height: 844, class: "mobile", isMobile: true, hasTouch: true, source: "preset" },
  narrow: { name: "narrow", width: 320, height: 640, class: "mobile", isMobile: true, hasTouch: true, source: "custom" },
} as const satisfies Record<string, WcViewport>;

export type WcScores = "fresh" | "stale" | "none";

export interface WcMember {
  vp: WcViewport;
  /** null: a pending member (not crawled). */
  snapshotId: string | null;
  status: "complete" | "budget-exhausted" | "interrupted" | "pending";
  /** Catalogue indexes of its states, in graph order. */
  states: number[];
  /** States written with screenshot null and no file (t-032). */
  noScreenshot: number[];
  /** States that are not complete: 'partial' (actions capped) or 'unexplored'. */
  coverage?: Record<number, "partial" | "unexplored">;
  /** fresh: scores.json matches; stale: graph.json rewritten after measure; none: never measured. */
  scores: WcScores;
  /** Measured with the flows of FLOWS (else flows {}). */
  flows: boolean;
  features?: "ok" | "damaged";
  walkthroughs?: boolean;
  suggestions?: boolean;
}

export interface WcSet {
  id: string;
  target: string;
  role: string;
  mode: "bounded" | "full" | "flows";
  status: "complete" | "unfinished";
  createdAt: string;
  /** The first hex digit(s) of the set's state ids. */
  prefix: string;
  members: WcMember[];
  /** set.json is written as this text instead (a damaged file). */
  setJsonText?: string;
}

const member = (vp: WcViewport, target: string, role: string, over: Partial<WcMember> & Pick<WcMember, "states" | "noScreenshot" | "scores">): WcMember => ({
  vp, snapshotId: snapId(target, role, vp.name), status: "complete", flows: false, ...over,
});

const MAIN = (vp: WcViewport, over: Partial<WcMember> & Pick<WcMember, "states" | "noScreenshot">): WcMember =>
  member(vp, WC_TARGET, "signed-out", { scores: "fresh", flows: true, features: "ok", ...over });

/** The main set: five members of five widths. Tablet is a partial crawl (budget exhausted). */
export const WC_SETS: readonly WcSet[] = [
  {
    id: WC_SET_ID, target: WC_TARGET, role: "signed-out", mode: "bounded", status: "complete", createdAt: "2026-12-01T00:09:00.000Z", prefix: "a",
    members: [
      MAIN(VP.desktop, { states: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13], noScreenshot: [9], walkthroughs: true, suggestions: true }),
      MAIN(VP.half, { states: [0, 1, 2, 3, 5, 7, 9, 11, 12], noScreenshot: [12] }),
      MAIN(VP.tablet, {
        states: [0, 1, 14, 2, 4, 5, 7, 8], noScreenshot: [5], status: "budget-exhausted",
        coverage: { 4: "partial", 5: "partial", 7: "unexplored", 8: "unexplored" },
      }),
      MAIN(VP.mobile, { states: [0, 1, 2, 3, 6, 8, 10, 11], noScreenshot: [11], suggestions: true }),
      MAIN(VP.narrow, { states: [0, 1, 2, 3, 7], noScreenshot: [3] }),
    ],
  },
  {
    id: WC_STALE_SET_ID, target: WC_TARGET, role: "stale", mode: "bounded", status: "complete", createdAt: "2026-12-01T00:08:00.000Z", prefix: "b",
    members: [
      member(VP.desktop, WC_TARGET, "stale", { states: [0, 1, 2, 7], noScreenshot: [7], scores: "stale", flows: true }),
      member(VP.mobile, WC_TARGET, "stale", { states: [0, 1, 2], noScreenshot: [2], scores: "fresh", flows: true }),
    ],
  },
  {
    id: WC_UNMEASURED_SET_ID, target: WC_TARGET, role: "unmeasured", mode: "bounded", status: "complete", createdAt: "2026-12-01T00:07:00.000Z", prefix: "c",
    members: [
      member(VP.desktop, WC_TARGET, "unmeasured", { states: [0, 1, 2, 3, 5], noScreenshot: [5], scores: "none" }),
      member(VP.mobile, WC_TARGET, "unmeasured", { states: [0, 1, 3], noScreenshot: [3], scores: "none" }),
    ],
  },
  {
    id: WC_MIXED_SET_ID, target: WC_TARGET, role: "mixed", mode: "bounded", status: "complete", createdAt: "2026-12-01T00:06:00.000Z", prefix: "d",
    members: [
      member(VP.desktop, WC_TARGET, "mixed", { states: [0, 1, 2, 7], noScreenshot: [7], scores: "fresh", flows: true }),
      member(VP.mobile, WC_TARGET, "mixed", { states: [0, 1, 2], noScreenshot: [2], scores: "none" }),
    ],
  },
  {
    id: WC_EMPTY_SET_ID, target: WC_EMPTY_TARGET, role: "signed-out", mode: "bounded", status: "complete", createdAt: "2026-12-01T00:05:00.000Z", prefix: "0",
    members: [member(VP.desktop, WC_EMPTY_TARGET, "signed-out", { states: [], noScreenshot: [], scores: "fresh" })],
  },
  {
    id: WC_DAMAGED_SET_ID, target: WC_DAMAGED_TARGET, role: "signed-out", mode: "bounded", status: "complete", createdAt: "2026-12-01T00:04:00.000Z", prefix: "e",
    members: [member(VP.desktop, WC_DAMAGED_TARGET, "signed-out", { states: [0, 1, 2], noScreenshot: [2], scores: "fresh", features: "damaged" })],
  },
  {
    id: WC_BADSET_SET_ID, target: WC_TARGET, role: "badset", mode: "bounded", status: "complete", createdAt: "2026-12-01T00:03:00.000Z", prefix: "f",
    members: [member(VP.desktop, WC_TARGET, "badset", { states: [0, 1], noScreenshot: [1], scores: "none" })],
    setJsonText: '{"setVersion": 1, "id": "',
  },
  {
    id: WC_QUEUE_SET_ID, target: WC_TARGET, role: "queue", mode: "full", status: "unfinished", createdAt: "2026-12-01T00:02:00.000Z", prefix: "9",
    members: [
      member(VP.desktop, WC_TARGET, "queue", {
        states: [0, 1, 2, 5], noScreenshot: [5], scores: "none", status: "interrupted", coverage: { 2: "partial", 5: "unexplored" },
      }),
      { vp: VP.mobile, snapshotId: null, status: "pending", states: [], noScreenshot: [], scores: "none", flows: false },
    ],
  },
];

export const wcSet = (id: string): WcSet => {
  const s = WC_SETS.find((x) => x.id === id);
  if (!s) throw new Error(`worst-case-set: no set ${id}`);
  return s;
};
const snap = (set: string, i: number): string => wcSet(set).members[i].snapshotId as string;
const sid = (set: string, i: number): string => stateId(wcSet(set).prefix, i);

/** The text the damaged files hold (each a file cut short, as an interrupted write leaves it). */
export const DAMAGED_GRAPH_TEXT = '{"snapshot": {"id": "';
export const DAMAGED_FEATURES_TEXT = '{"featuresVersion": 1, "snapshotId": ';
/** An overlay that fails validation: an unknown key (`startUrl`) beside a valid shape. */
export const DAMAGED_OVERLAY = {
  overlayVersion: 1, target: WC_DAMAGED_TARGET, updatedAt: WC_TIME, priorities: [], acceptedFlows: [], suggestionStatus: {},
  startUrl: "http://127.0.0.1:1/",
};
/** A file at a valid job id that is not a job status (a state no job has). */
export const DAMAGED_JOB_TEXT = '{"id": "20261201T001600Z-dmgd", "kind": "measure", "state": "paused"}\n';

// ---------- the home tree: jobs and queue ----------

export interface WcJob {
  id: string;
  kind: "crawl-set-chunk" | "measure";
  state: "queued" | "running" | "done" | "failed" | "cancelled";
  queuedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  heartbeatAt: string | null;
  member: string | null;
  lastRunDir: string | null;
  exitCode: number | null;
  error: { code: "internal" | "cancelled" | "crashed"; message: string } | null;
  progress: { phase: string; done: number; total: number | null; states?: number; frontier?: number } | null;
  cancelRequested: boolean;
  /** The queue entry's set (crawl-set-chunk jobs only; a job with `queue: false` has no queue file). */
  queue: false | { setId: string | null; createdBy: "cli" | "ui" };
  clock: "static" | "restamped";
}

export const JOB_DONE = "20261201T001000Z-done";
export const JOB_FAILED = "20261201T001100Z-fail";
export const JOB_CANCELLED = "20261201T001200Z-cncl";
export const JOB_QUEUED = "20261201T001300Z-qued";
export const JOB_STALE = "20261201T001400Z-stal";
export const JOB_RUNNING = "20261201T001500Z-runn";
export const JOB_DAMAGED = "20261201T001600Z-dmgd";

export const JOBS: readonly WcJob[] = [
  {
    id: JOB_DONE, kind: "crawl-set-chunk", state: "done", queuedAt: "2026-12-01T00:10:00.000Z", startedAt: "2026-12-01T00:10:05.000Z",
    finishedAt: "2026-12-01T00:24:30.000Z", heartbeatAt: "2026-12-01T00:24:29.000Z", member: "desktop", lastRunDir: snap(WC_SET_ID, 0), exitCode: 0,
    error: null, progress: { phase: "done", done: 14, total: 14, states: 14, frontier: 0 }, cancelRequested: false,
    queue: { setId: WC_SET_ID, createdBy: "ui" }, clock: "static",
  },
  {
    id: JOB_FAILED, kind: "crawl-set-chunk", state: "failed", queuedAt: "2026-12-01T00:11:00.000Z", startedAt: "2026-12-01T00:11:04.000Z",
    finishedAt: "2026-12-01T00:13:10.000Z", heartbeatAt: "2026-12-01T00:13:09.000Z", member: "desktop", lastRunDir: snap(WC_QUEUE_SET_ID, 0), exitCode: 1,
    error: { code: "internal", message: "fixture: the crawl stopped with an internal error" }, progress: { phase: "crawl", done: 3, total: null, states: 3, frontier: 6 },
    cancelRequested: false, queue: { setId: WC_QUEUE_SET_ID, createdBy: "cli" }, clock: "static",
  },
  {
    id: JOB_CANCELLED, kind: "crawl-set-chunk", state: "cancelled", queuedAt: "2026-12-01T00:12:00.000Z", startedAt: null,
    finishedAt: "2026-12-01T00:12:30.000Z", heartbeatAt: null, member: null, lastRunDir: null, exitCode: null,
    error: null, progress: null, cancelRequested: true, queue: { setId: WC_QUEUE_SET_ID, createdBy: "ui" }, clock: "static",
  },
  {
    id: JOB_QUEUED, kind: "crawl-set-chunk", state: "queued", queuedAt: "2026-12-01T00:13:00.000Z", startedAt: null, finishedAt: null,
    heartbeatAt: null, member: null, lastRunDir: null, exitCode: null, error: null, progress: null, cancelRequested: false,
    queue: { setId: null, createdBy: "ui" }, clock: "static",
  },
  {
    // Stale: running, its heartbeat a fixed past time, so the UI reads it "not responding" whatever the clock.
    id: JOB_STALE, kind: "crawl-set-chunk", state: "running", queuedAt: "2026-12-01T00:14:00.000Z", startedAt: "2026-12-01T00:14:02.000Z",
    finishedAt: null, heartbeatAt: "2026-12-01T00:20:00.000Z", member: "desktop", lastRunDir: snap(WC_QUEUE_SET_ID, 0), exitCode: null,
    error: null, progress: { phase: "crawl", done: 4, total: null, states: 4, frontier: 11 }, cancelRequested: false,
    queue: { setId: WC_QUEUE_SET_ID, createdBy: "ui" }, clock: "static",
  },
  {
    // For act and smoke runs only (clock: restamped): `start` rewrites its heartbeat. A measure job with no
    // queue file, so neither /progress nor any set page shows it.
    id: JOB_RUNNING, kind: "measure", state: "running", queuedAt: "2026-12-01T00:15:00.000Z", startedAt: "2026-12-01T00:15:01.000Z",
    finishedAt: null, heartbeatAt: "2026-12-01T00:15:01.000Z", member: null, lastRunDir: null, exitCode: null, error: null,
    progress: { phase: "measure", done: 2, total: 5 }, cancelRequested: false, queue: false, clock: "restamped",
  },
];

/** The queue entries' crawl argv (informational: the read side checks only that they are strings). */
export const QUEUE_ARGS = ["--config=configs/worstcase.json", "--mode=full", "--session-limit=900"];
export const QUEUE_MAX_CHUNKS = 20;

// ---------- page-state keys ----------

export type Clock = "static" | "restamped";
export interface PageState { params: Record<string, string>; clock: Clock }

const ps = (params: Record<string, string>, clock: Clock = "static"): PageState => ({ params, clock });
const main0 = snap(WC_SET_ID, 0);
const tablet = snap(WC_SET_ID, 2);
const stale0 = snap(WC_STALE_SET_ID, 0);
const unmeasured0 = snap(WC_UNMEASURED_SET_ID, 0);
const empty0 = snap(WC_EMPTY_SET_ID, 0);
const badset0 = snap(WC_BADSET_SET_ID, 0);
/** A valid state id the broken snapshot is asked for (its graph cannot be read, so no state is known). */
export const BROKEN_STATE_ID = stateId("8", 0);

/**
 * Every page-state key of the view manifest's worst-case entries, with the route parameters that select it
 * and its clock (C16). Only job.running is restamped; it is never captured or judged.
 */
export const PAGE_STATES: Record<string, PageState> = {
  "home.loaded": ps({}),
  "progress.loaded": ps({}),
  "not-found.loaded": ps({}),

  "set.loaded": ps({ setId: WC_SET_ID }),
  "set.stale": ps({ setId: WC_STALE_SET_ID }),
  "set.not-measured": ps({ setId: WC_UNMEASURED_SET_ID }),

  "features.loaded": ps({ setId: WC_SET_ID }),
  "features.empty": ps({ setId: WC_EMPTY_SET_ID }),
  "features.error": ps({ setId: WC_DAMAGED_SET_ID }),

  "flows-table.loaded": ps({ setId: WC_SET_ID }),
  "flows-table.empty": ps({ setId: WC_EMPTY_SET_ID }),
  "flows-table.error": ps({ setId: WC_BADSET_SET_ID }),
  "flows-table.stale": ps({ setId: WC_STALE_SET_ID }),
  "flows-table.not-measured": ps({ setId: WC_MIXED_SET_ID }),

  "flow-detail.loaded": ps({ setId: WC_SET_ID, flowId: "create-report" }),
  "flow-detail.partial": ps({ setId: WC_SET_ID, flowId: "open-long-report" }),
  "flow-detail.stale": ps({ setId: WC_STALE_SET_ID, flowId: "create-report" }),
  "flow-detail.not-found": ps({ setId: WC_SET_ID, flowId: "reach-archive-export" }),

  "suggestions.loaded": ps({ setId: WC_SET_ID }),
  "suggestions.empty": ps({ setId: WC_EMPTY_SET_ID }),
  "suggestions.error": ps({ setId: WC_DAMAGED_SET_ID }),

  "viewport-compare.loaded": ps({ setId: WC_SET_ID, snapshotId: main0, stateId: sid(WC_SET_ID, 1) }),
  "viewport-compare.stale": ps({ setId: WC_STALE_SET_ID, snapshotId: stale0, stateId: sid(WC_STALE_SET_ID, 1) }),
  "viewport-compare.not-measured": ps({ setId: WC_MIXED_SET_ID, snapshotId: snap(WC_MIXED_SET_ID, 0), stateId: sid(WC_MIXED_SET_ID, 1) }),
  "viewport-compare.error": ps({ setId: WC_BADSET_SET_ID, snapshotId: badset0, stateId: sid(WC_BADSET_SET_ID, 0) }),

  "states-table.loaded": ps({ snapshotId: main0 }),
  "states-table.empty": ps({ snapshotId: empty0 }),
  "states-table.partial": ps({ snapshotId: tablet }),
  "states-table.stale": ps({ snapshotId: stale0 }),
  "states-table.not-measured": ps({ snapshotId: unmeasured0 }),
  "states-table.error": ps({ snapshotId: WC_BROKEN_ID }),

  "state-detail.loaded": ps({ snapshotId: main0, stateId: sid(WC_SET_ID, 3) }),
  "state-detail.stale": ps({ snapshotId: stale0, stateId: sid(WC_STALE_SET_ID, 1) }),
  "state-detail.not-measured": ps({ snapshotId: unmeasured0, stateId: sid(WC_UNMEASURED_SET_ID, 1) }),
  "state-detail.error": ps({ snapshotId: WC_BROKEN_ID, stateId: BROKEN_STATE_ID }),

  "app-overview.loaded": ps({ snapshotId: main0 }),
  "app-overview.partial": ps({ snapshotId: tablet }),
  "app-overview.stale": ps({ snapshotId: stale0 }),
  "app-overview.not-measured": ps({ snapshotId: unmeasured0 }),
  "app-overview.error": ps({ snapshotId: WC_BROKEN_ID }),

  "app-graph.loaded": ps({ snapshotId: main0 }),
  "app-graph.empty": ps({ snapshotId: empty0 }),
  "app-graph.partial": ps({ snapshotId: tablet }),
  "app-graph.stale": ps({ snapshotId: stale0 }),
  "app-graph.not-measured": ps({ snapshotId: unmeasured0 }),
  "app-graph.error": ps({ snapshotId: WC_BROKEN_ID }),

  "priorities.loaded": ps({ target: WC_TARGET }),
  "priorities.empty": ps({ target: WC_EMPTY_TARGET }),
  "priorities.error": ps({ target: WC_DAMAGED_TARGET }),

  "job.loaded": ps({ id: JOB_DONE }),
  "job.queued": ps({ id: JOB_QUEUED }),
  "job.failed": ps({ id: JOB_FAILED }),
  "job.cancelled": ps({ id: JOB_CANCELLED }),
  "job.not-responding": ps({ id: JOB_STALE }),
  "job.running": ps({ id: JOB_RUNNING }, "restamped"),
  "job.error": ps({ id: JOB_DAMAGED }),
};

/** The empty page states this fixture does not provide, and why (the seed cannot select them). */
export const NOT_PROVIDED: readonly { key: string; text: string; reason: string }[] = [
  {
    key: "home.empty", text: "No crawl sets yet",
    reason: "shown only when the whole runs root holds no crawl set and no snapshot; no route parameter selects it inside a seed that holds data, and an instance started without a seed shows it",
  },
  {
    key: "progress.empty", text: "Nothing is running and the queue is empty",
    reason: "shown only when ARIADNE_HOME holds no queued, running or finished queue job; no route parameter selects it inside a seed that holds data, and an instance started without a seed shows it",
  },
];

/** Each damaged file (relative to the instance: runs/... or home/...) and the keys it serves. */
export const DAMAGED: readonly { file: string; serves: string[]; note?: string }[] = [
  { file: `runs/${WC_BROKEN_ID}/graph.json`, serves: ["states-table.error", "state-detail.error", "app-overview.error", "app-graph.error"] },
  { file: `runs/${snap(WC_DAMAGED_SET_ID, 0)}/features.json`, serves: ["features.error"] },
  { file: `home/targets/${WC_DAMAGED_TARGET}/overlay.json`, serves: ["priorities.error", "suggestions.error"] },
  { file: `home/jobs/${JOB_DAMAGED}.json`, serves: ["job.error"] },
  {
    file: `runs/sets/${WC_BADSET_SET_ID}/set.json`, serves: ["flows-table.error", "viewport-compare.error"],
    note: "the read library reads a set.json that does not parse as an unknown set (NotFoundError), so at this commit both pages show the 404 page; their designed error panels need an I/O error inside the reader, which no stored file produces",
  },
];
