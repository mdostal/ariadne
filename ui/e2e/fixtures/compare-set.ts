// Synthetic crawl set "cmp" (ui-viewport-compare): the compare view's three column states as data, with
// hand-set items.controls values so the per-class quantiles and the test curves' score pills are known.
// make-compare-set.ts writes it (graph.json with a screenshot per state, scores.json per member, set.json);
// ui/e2e/viewport-compare.spec.ts writes it in beforeAll and removes it in afterAll, so the other specs'
// runs root is unchanged.
//
//   desktop DA '/a'   exactly one same-route state in tablet and in mobile (three filled columns)
//   desktop DB '/b'   two in tablet (the chooser), none in mobile ("no same-route state in mobile")
//   desktop DX        SEC MOD-1: the hostile route, title and dialog; two hostile-titled tablet states
//                     (a chooser showing the payloads) and one mobile state
//   DC, TC, MC '/c'   more states per class, so the quantiles spread; MC has no screenshot
//                     ("No screenshot for this state." in the compare column)
//
// Plain data only: the spec imports it at run time, so it must not import the crawler or node:sqlite.
import { HOSTILE_TEXT, HTML_PAYLOAD, JS_URL, SCRIPT_PAYLOAD } from "./hostile";

export const CMP_SET_ID = "cmp-signed-out-set-20261122T000000Z";
export const CMP_TARGET = "cmp";

export interface CmpState {
  id: string;
  route: string;
  title: string;
  dialogs: string[];
  selectedTabs: string[];
  url: string;
  /** items.controls raw values: [fold, page]. Every other registered state leaf gets a generated ok value. */
  controls: [number, number];
  /** The state was captured without a screenshot (Screenshot null, no file). */
  noScreenshot?: boolean;
}

export interface CmpMember {
  name: "desktop" | "tablet" | "mobile";
  width: number;
  height: number;
  snapshotId: string;
  states: CmpState[];
}

/** The hostile states' route: both text payloads (SEC MOD-1). */
export const HOSTILE_ROUTE = `/xss/${HTML_PAYLOAD}${SCRIPT_PAYLOAD}`;
const st = (id: string, route: string, title: string, controls: [number, number], over: Partial<CmpState> = {}): CmpState => ({
  id, route, title, controls, dialogs: [], selectedTabs: [], url: `http://127.0.0.1:1${route.startsWith("/xss/") ? "/xss" : route}`, ...over,
});

export const DA = "da00000000000001";
export const DB = "db00000000000002";
export const DC = "dc00000000000003";
export const DX = "dd00000000000004";
export const TA = "ea00000000000001";
export const TB1 = "eb10000000000002";
export const TB2 = "eb20000000000003";
export const TC = "ec00000000000004";
export const TX1 = "ed10000000000005";
export const TX2 = "ed20000000000006";
export const MA = "fa00000000000001";
export const MC = "fc00000000000002";
export const MX = "fd00000000000003";

export const CMP_MEMBERS: readonly CmpMember[] = [
  {
    name: "desktop", width: 1440, height: 900, snapshotId: "cmp-signed-out-desktop-20261122T000000Z",
    states: [
      st(DA, "/a", "Pricing A", [3, 4]),
      st(DB, "/b", "Plans B", [5, 9], { selectedTabs: ["Monthly"] }),
      st(DC, "/c", "Contact C", [2, 2]),
      st(DX, HOSTILE_ROUTE, HOSTILE_TEXT, [8, 12], { dialogs: [HOSTILE_TEXT] }),
    ],
  },
  {
    name: "tablet", width: 768, height: 1024, snapshotId: "cmp-signed-out-tablet-20261122T000000Z",
    states: [
      st(TA, "/a", "Pricing A at tablet", [6, 10]),
      st(TB1, "/b", "Plans B, compact", [1, 1], { selectedTabs: ["Monthly"] }),
      st(TB2, "/b", "Plans B, menu open", [7, 20], { selectedTabs: ["Monthly"] }),
      st(TC, "/c", "Contact C at tablet", [9, 9]),
      st(TX1, HOSTILE_ROUTE, HOSTILE_TEXT, [2, 3], { dialogs: [HOSTILE_TEXT], url: JS_URL }),
      st(TX2, HOSTILE_ROUTE, `${HOSTILE_TEXT} two`, [4, 5], { dialogs: [HOSTILE_TEXT], url: JS_URL }),
    ],
  },
  {
    name: "mobile", width: 390, height: 844, snapshotId: "cmp-signed-out-mobile-20261122T000000Z",
    states: [
      st(MA, "/a", "Pricing A at mobile", [1, 2]),
      st(MC, "/c", "Contact C at mobile", [5, 6], { noScreenshot: true }),
      st(MX, HOSTILE_ROUTE, HOSTILE_TEXT, [3, 4], { dialogs: [HOSTILE_TEXT] }),
    ],
  },
];

export const cmpSnapshot = (name: CmpMember["name"]): string => CMP_MEMBERS.find((m) => m.name === name)!.snapshotId;
