// Synthetic crawl sets "flw" and "flx" (ui-flows): the Flows table's and Flow detail's e2e data, as plain
// data. make-flows-set.ts writes them (graph.json with a screenshot per state, scores.json per member
// with a flows block timed by the real engine A, set.json); ui/e2e/flows.spec.ts writes them in
// beforeAll and removes them in afterAll, so the other specs' runs root is unchanged.
//
// Set "flw" (desktop 1440x900, tablet 768x1024, mobile 390x844), measured with a measure config that
// declares (presetFor: desktop mouse@1, tablet and mobile touch@1):
//   publish-campaign  config: Home -> wizard step 1 -> step 2 (type the name) -> step 3, ending on the
//                     blocked "Publish" (recorded destructive, as the crawler records the fixture app's
//                     type=button Publish; never pressed). Resolved at every member.
//   invite-accept     joined, two segments (admin, then member) at one role-switch seam. Segment 0 ends
//                     on the blocked "Send invite" mid-path; segment 1's state lives in another crawl
//                     set (not in this member's graph). Resolved at desktop, not found at tablet and mobile.
//   sugg-4be1a09c     an accepted suggestion, Home -> Billing. At mobile engine A failed (no timing,
//                     path.seconds 'failed'): the per-flow timing error. At desktop (ui-engine-ab) Home's
//                     choice time is above Cogulator's 99.999 s limit, so engine B failed on it (no
//                     timings.B, the reason in scores.json timingErrors) while engine A timed it.
//   nowhere           not found at every member.
//   hostile-flow      SEC MOD-1: hostile name, a hostile-titled from-state on the hostile route, a
//                     control named with the payloads, and navigate steps to a javascript: URL and to an
//                     http: URL. Found in a partial crawl.
//   auto:<state>      one auto flow per reachable non-start state.
// Timings (ui-engine-ab) come from the engines measure runs (ENGINES in src/measure/leaves/path-cost.ts):
// timings.A and timings.B at desktop and mobile; tablet's scores.json is written as a measure from before
// engine B would have written it (olderMeasure: timings.A only), the "engine B not measured" state.
// Set "flx": desktop measured with flowsError (the whole flows pass failed) and flows {}; mobile crawled,
// not measured. Set "fla": one member measured with auto flows only ("No flows declared"). Set "fl6": six
// desktop-class members (member tabs replace the side-by-side groups), plus a flow whose stored step
// carries a corrupt segment number (1e10).
//
// Plain data only: the spec imports it at run time, so it must not import the crawler or node:sqlite.
import { HOSTILE_TEXT, HTML_PAYLOAD, JS_URL, SCRIPT_PAYLOAD } from "./hostile";

export const FLW_SET_ID = "flw-signed-out-set-20261123T000000Z";
export const FLW_TARGET = "flw";
export const FLX_SET_ID = "flx-signed-out-set-20261123T000000Z";
export const FLX_TARGET = "flx";
/** The test-only curves version make-flows-set.ts writes into ARIADNE_HOME/curves: it anchors path.steps@flow at desktop only. */
export const FLOW_CURVES = "scoring-curves@1-flows";

export const HOSTILE_ROUTE = `/xss/${HTML_PAYLOAD}${SCRIPT_PAYLOAD}`;
export const HTTP_URL = "http://127.0.0.1:1/billing";

export interface FxBox { x: number; y: number; width: number; height: number }
export interface FxControl { key: string; role: string; name: string; box: FxBox; risk?: "form-submit" | "destructive"; href?: string }
export interface FxState { id: string; route: string; title: string; dialogs?: string[]; controls: FxControl[]; noScreenshot?: boolean }

export const H = "f100000000000001";
export const W1 = "f100000000000002";
export const W2 = "f100000000000003";
export const W3 = "f100000000000004";
export const TM = "f100000000000005";
export const TI = "f100000000000006";
export const BL = "f100000000000007";
export const XS = "f100000000000008";
/** Segment 1's state of the joined flow: in another crawl set, never in a flw member's graph. */
export const AC = "f1000000000000a1";

const box = (x: number, y: number, width = 140, height = 36): FxBox => ({ x, y, width, height });

export const STATES: readonly FxState[] = [
  {
    id: H, route: "/v2", title: "Home", controls: [
      { key: "h-new", role: "link", name: "New campaign", box: box(40, 120, 160) },
      { key: "h-bill", role: "link", name: "Billing", box: box(220, 120, 100) },
      { key: "h-team", role: "link", name: "Team", box: box(340, 120, 90) },
    ],
  },
  { id: W1, route: "/v2/campaigns/new/step-1", title: "Step 1 of 3", controls: [{ key: "w1-next", role: "button", name: "Next", box: box(40, 960, 100) }] },
  {
    id: W2, route: "/v2/campaigns/new/step-2", title: "Step 2 of 3", controls: [
      { key: "w2-name", role: "textbox", name: "Campaign name", box: box(40, 200, 320) },
      { key: "w2-next", role: "button", name: "Next", box: box(40, 280, 100) },
    ],
  },
  { id: W3, route: "/v2/campaigns/new/step-3", title: "Step 3 of 3", controls: [{ key: "w3-publish", role: "button", name: "Publish", box: box(40, 300, 120), risk: "destructive" }] },
  { id: TM, route: "/team", title: "Team", controls: [{ key: "tm-invite", role: "button", name: "Invite", box: box(40, 160, 100) }] },
  {
    id: TI, route: "/team", title: "Invite", dialogs: ["Invite"], controls: [
      { key: "ti-email", role: "textbox", name: "Email", box: box(80, 240, 300) },
      { key: "ti-send", role: "button", name: "Send invite", box: box(80, 320, 140), risk: "form-submit" },
    ],
  },
  { id: BL, route: "/billing", title: "Billing", controls: [], noScreenshot: true },
  { id: XS, route: HOSTILE_ROUTE, title: HOSTILE_TEXT, dialogs: [HOSTILE_TEXT], controls: [{ key: "xs-link", role: "link", name: HOSTILE_TEXT, box: box(40, 140, 200), href: JS_URL }] },
];

/** Segment 1's control (the state is not in the member graph; the step carries the control). */
export const AC_CONTROL: FxControl = { key: "ac-accept", role: "button", name: "Accept invite", box: box(40, 220, 160), risk: "destructive" };

export interface FxStep { from: string; to: string | null; type: "click" | "type" | "navigate"; control: string | null; value?: string; blocked?: boolean; segment?: number }

export interface FxFlow {
  id: string;
  name: string;
  kind: "config" | "joined" | "auto";
  /** Per member: the steps, or a not-found error. */
  at: Record<"desktop" | "tablet" | "mobile", {
    steps: FxStep[]; seams?: number[]; branches: number; timingFailed?: boolean; partial?: boolean;
    /** The choice time (s) of every from-state, instead of 0.42: above 99.999 engine B fails (ui-engine-ab). */
    choiceSec?: number;
  } | { error: string }>;
}

const PUBLISH_STEPS: FxStep[] = [
  { from: H, to: W1, type: "click", control: "h-new" },
  { from: W1, to: W2, type: "click", control: "w1-next" },
  { from: W2, to: W2, type: "type", control: "w2-name", value: "Spring sale" },
  { from: W2, to: W3, type: "click", control: "w2-next" },
  { from: W3, to: null, type: "click", control: "w3-publish", blocked: true },
];
/** "new.member@example.com": 22 keys. */
export const INVITE_EMAIL = "new.member@example.com";
const INVITE_STEPS: FxStep[] = [
  { from: TM, to: TI, type: "click", control: "tm-invite", segment: 0 },
  { from: TI, to: TI, type: "type", control: "ti-email", value: INVITE_EMAIL, segment: 0 },
  { from: TI, to: null, type: "click", control: "ti-send", blocked: true, segment: 0 },
  { from: AC, to: null, type: "click", control: "ac-accept", blocked: true, segment: 1 },
];
const BILLING_STEPS: FxStep[] = [{ from: H, to: BL, type: "click", control: "h-bill" }];
const HOSTILE_STEPS: FxStep[] = [
  { from: XS, to: BL, type: "click", control: "xs-link" },
  { from: BL, to: H, type: "navigate", control: null, value: JS_URL },
  { from: H, to: BL, type: "navigate", control: null, value: HTTP_URL },
];
export const NOWHERE_ERROR = "no state matches to.route /v2/archive";
export const JOINED_ERROR = "segment 2 (member): no crawl set was crawled with configs/member.json";
/** The raw engine error recorded for the mobile timing failure; the UI must never show it. */
export const ENGINE_ERROR = "engine A: preset touch@1: klm.K must be a finite number >= 0 (got NaN)";
/** A choice time above Cogulator's 99.999 s time-modifier limit: engine B throws, engine A times it (docs/decisions.md D12, "Limits"). */
export const ENGINE_B_FAIL_CHOICE_SEC = 100;

const everywhere = (v: FxFlow["at"]["desktop"]): FxFlow["at"] => ({ desktop: v, tablet: v, mobile: v });

export const FLOWS: readonly FxFlow[] = [
  { id: "publish-campaign", name: "Publish a campaign", kind: "config", at: everywhere({ steps: PUBLISH_STEPS, branches: 6 }) },
  {
    id: "invite-accept", name: "Invite then accept", kind: "joined",
    at: { desktop: { steps: INVITE_STEPS, seams: [3], branches: 3 }, tablet: { error: JOINED_ERROR }, mobile: { error: JOINED_ERROR } },
  },
  {
    id: "sugg-4be1a09c", name: "Open billing", kind: "config",
    at: {
      desktop: { steps: BILLING_STEPS, branches: 2, choiceSec: ENGINE_B_FAIL_CHOICE_SEC }, tablet: { steps: BILLING_STEPS, branches: 2 },
      mobile: { steps: BILLING_STEPS, branches: 2, timingFailed: true },
    },
  },
  { id: "nowhere", name: "Reach the archive", kind: "config", at: everywhere({ error: NOWHERE_ERROR }) },
  { id: "hostile-flow", name: HOSTILE_TEXT, kind: "config", at: everywhere({ steps: HOSTILE_STEPS, branches: 1, partial: true }) },
  { id: `auto:${W1}`, name: "Step 1 of 3", kind: "auto", at: everywhere({ steps: PUBLISH_STEPS.slice(0, 1), branches: 2 }) },
  { id: `auto:${W2}`, name: "Step 2 of 3", kind: "auto", at: everywhere({ steps: PUBLISH_STEPS.slice(0, 2), branches: 2 }) },
  { id: `auto:${TM}`, name: "Team", kind: "auto", at: everywhere({ steps: [{ from: H, to: TM, type: "click", control: "h-team" }], branches: 2 }) },
  { id: `auto:${BL}`, name: "Billing", kind: "auto", at: everywhere({ steps: BILLING_STEPS, branches: 2 }) },
];

/** The declared flows (measureConfig.flows); the joined one names its segment roles. */
export const DECLS = [
  { id: "publish-campaign", name: "Publish a campaign", to: { control: { role: "button", name: "Publish" } } },
  {
    id: "invite-accept", name: "Invite then accept", seam: "role-switch",
    segments: [
      { role: "admin", config: "configs/admin.json", to: { control: { name: "Send invite" } } },
      { role: "member", config: "configs/member.json", to: { control: { name: "Accept invite" } } },
    ],
  },
  { id: "sugg-4be1a09c", name: "Open billing", to: { route: "/billing" } },
  { id: "nowhere", name: "Reach the archive", to: { route: "/v2/archive" } },
  { id: "hostile-flow", name: HOSTILE_TEXT, to: { route: "/billing" } },
];

export const PRESET_FOR = { desktop: "mouse@1", tablet: "touch@1", mobile: "touch@1", custom: "mouse@1" } as const;

export type FxClass = "desktop" | "tablet" | "mobile";
/** A member: `name` is the viewport name; `cls` its class (default: the name); flows are timed as at `cls`. */
export interface FxMember {
  name: string; cls?: FxClass; width: number; height: number; snapshotId: string;
  /** Written as a measure from before engine B would have: timings.A only, no timings.B (ui-engine-ab). */
  olderMeasure?: boolean;
}
export const classOf = (m: FxMember): FxClass => m.cls ?? (m.name as FxClass);
export const FLW_MEMBERS: readonly FxMember[] = [
  { name: "desktop", width: 1440, height: 900, snapshotId: "flw-signed-out-desktop-20261123T000000Z" },
  { name: "tablet", width: 768, height: 1024, snapshotId: "flw-signed-out-tablet-20261123T000000Z", olderMeasure: true },
  { name: "mobile", width: 390, height: 844, snapshotId: "flw-signed-out-mobile-20261123T000000Z" },
];
export const FLX_MEMBERS: readonly FxMember[] = [
  { name: "desktop", width: 1440, height: 900, snapshotId: "flx-signed-out-desktop-20261123T000000Z" },
  { name: "mobile", width: 390, height: 844, snapshotId: "flx-signed-out-mobile-20261123T000000Z" },
];
/** flx desktop's flowsError: the raw reason (the UI shows its class, "A joined flow's other crawl set could not be read", never this text). */
export const FLX_FLOWS_ERROR = "state f100000000000009 is not in the graph of segment 1";

export const flwSnapshot = (name: FxClass): string => FLW_MEMBERS.find((m) => m.name === name)!.snapshotId;

/** Set "fla": one desktop member measured with auto flows only, so "No flows declared" shows. */
export const FLA_SET_ID = "fla-signed-out-set-20261123T000000Z";
export const FLA_TARGET = "fla";
export const FLA_MEMBERS: readonly FxMember[] = [{ name: "desktop", width: 1440, height: 900, snapshotId: "fla-signed-out-desktop-20261123T000000Z" }];

/** Set "fl6": six desktop-class members, so member tabs replace the side-by-side groups. */
export const FL6_SET_ID = "fl6-signed-out-set-20261123T000000Z";
export const FL6_TARGET = "fl6";
export const FL6_MEMBERS: readonly FxMember[] = [1920, 1680, 1440, 1280, 1152, 1024].map((w) => ({
  name: `w${w}`, cls: "desktop" as const, width: w, height: 900, snapshotId: `fl6-signed-out-w${w}-20261123T000000Z`,
}));
/** A config flow in fl6 whose stored step carries a corrupt segment number: Flow detail must render it, bounded. */
export const CORRUPT_SEGMENT_FLOW: FxFlow = {
  id: "corrupt-segment", name: "Corrupt segment", kind: "config",
  at: (() => {
    const v = { steps: [{ from: H, to: BL, type: "click" as const, control: "h-bill", segment: 1e10 }], branches: 1 };
    return { desktop: v, tablet: v, mobile: v };
  })(),
};
