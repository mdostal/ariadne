// Synthetic crawl set C (ui-viewport-switcher): the viewport switcher's states as data. make-runs.ts
// (--set-c) writes it; ui/e2e/viewport-switcher.spec.ts writes it in beforeAll and removes it in
// afterAll, so the other specs' runs root (set counts on '/') is unchanged.
//
//   desktop S1 '/a'   one same-route state in tablet and in mobile (a link each)
//   desktop S2 '/b'   two in tablet (a chooser), none in mobile ("no same-route state in mobile")
//   desktop S3        SEC MOD-1: the hostile route and dialog; two hostile-titled tablet states
//                     (a chooser showing the payloads) and one mobile state
//
// Plain data only: the spec imports it at run time, so it must not import the crawler or node:sqlite.
import { HOSTILE_TEXT, HTML_PAYLOAD, JS_URL, SCRIPT_PAYLOAD } from "./hostile";

export const SET_C_ID = "switch-signed-out-set-20261120T000000Z";
export const SET_C_TARGET = "switch";

export interface SetCState {
  id: string;
  route: string;
  title: string;
  dialogs: string[];
  selectedTabs: string[];
  url: string;
}

export interface SetCMember {
  name: "desktop" | "tablet" | "mobile";
  width: number;
  height: number;
  snapshotId: string;
  states: SetCState[];
}

const HOSTILE_ROUTE = `/xss/${HTML_PAYLOAD}${SCRIPT_PAYLOAD}`;
const st = (id: string, route: string, title: string, over: Partial<SetCState> = {}): SetCState => ({
  id, route, title, dialogs: [], selectedTabs: [], url: `http://127.0.0.1:1${route.startsWith("/xss/") ? "/xss" : route}`, ...over,
});

export const S1 = "c1a0000000000001";
export const S2 = "c1b0000000000002";
export const S3 = "c1c0000000000003";
export const T1 = "7a00000000000001";
export const T2A = "7b10000000000002";
export const T2B = "7b20000000000003";
export const T3A = "7c10000000000004";
export const T3B = "7c20000000000005";
export const M1 = "3a00000000000001";
export const M_OTHER = "3d00000000000002";
export const M3 = "3c00000000000003";

export const SET_C_MEMBERS: readonly SetCMember[] = [
  {
    name: "desktop", width: 1440, height: 900, snapshotId: "switch-signed-out-desktop-20261120T000000Z",
    states: [
      st(S1, "/a", "Page A"),
      st(S2, "/b", "Plans B", { selectedTabs: ["Monthly"] }),
      st(S3, HOSTILE_ROUTE, HOSTILE_TEXT, { dialogs: [HOSTILE_TEXT] }),
    ],
  },
  {
    name: "tablet", width: 768, height: 1024, snapshotId: "switch-signed-out-tablet-20261120T000000Z",
    states: [
      st(T1, "/a", "Page A at tablet"),
      st(T2A, "/b", "Plans B, compact", { selectedTabs: ["Monthly"] }),
      st(T2B, "/b", "Plans B, menu open", { selectedTabs: ["Monthly"] }),
      st(T3A, HOSTILE_ROUTE, HOSTILE_TEXT, { dialogs: [HOSTILE_TEXT], url: JS_URL }),
      st(T3B, HOSTILE_ROUTE, `${HOSTILE_TEXT} two`, { dialogs: [HOSTILE_TEXT], url: JS_URL }),
    ],
  },
  {
    name: "mobile", width: 390, height: 844, snapshotId: "switch-signed-out-mobile-20261120T000000Z",
    states: [
      st(M1, "/a", "Page A at mobile"),
      st(M_OTHER, "/c", "Page C at mobile"),
      st(M3, HOSTILE_ROUTE, HOSTILE_TEXT, { dialogs: [HOSTILE_TEXT] }),
    ],
  },
];
