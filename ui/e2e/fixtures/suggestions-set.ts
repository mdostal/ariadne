// The Suggestions panel's e2e data (ui-suggestions-panel): one synthetic crawl set whose three members carry
// hand-written suggestions.json files, and one set with no suggestions (the empty state). This module holds
// ids and values only (no runtime imports beyond hostile.ts), so the spec can import it;
// make-suggestions-set.ts writes the files (each suggestion's id and score are derived there by the
// suggester's own suggestionId and scoreOf, so the files pass the read library's validation).
// Per hostile.ts (SEC MOD-1), one suggestion's name is HOSTILE_TEXT and its evidence detail holds JS_URL.
import { HOSTILE_TEXT, HTML_PAYLOAD, JS_URL } from "./hostile";

export const SUGG_SET_ID = "sugview-signed-out-set-20261124T000000Z";
export const SUGG_TARGET = "sugview";
export const EMPTY_SET_ID = "sugempty-signed-out-set-20261124T000000Z";
export const EMPTY_TARGET = "sugempty";

export type Rule = "verb" | "form-submit" | "wizard" | "create-dialog" | "betweenness-entry";

export interface FixtureSuggestion {
  key: string;
  name: string;
  routePrefix: string;
  from: Record<string, unknown>;
  to: Record<string, unknown>;
  rules: Rule[];
  featureId: string | null;
  detail?: string;
  /** C6 firstSeenAt (ISO, ms, UTC); FIXTURE_SEEN_AT when absent. */
  firstSeenAt?: string;
}

/** The default firstSeenAt of a fixture suggestion. */
export const FIXTURE_SEEN_AT = "2026-11-24T00:00:00.000Z";

export interface SuggMember {
  id: string;
  viewport: { name: string; width: number; height: number; class: "desktop" | "tablet" | "mobile"; isMobile: boolean; hasTouch: boolean; source: "preset" };
  /** A one-hex-digit prefix of this member's state ids (evidence states). */
  statePrefix: string;
  suggestions: FixtureSuggestion[] | null;
  /** features.json: feature id -> name. */
  features: Record<string, string> | null;
}

export const PUBLISH_FEATURE = "/compose|new post";
export const BILLING_FEATURE = "/billing|billing";
export const FILLER_FEATURE = "/filler|filler";

export const PUBLISH: FixtureSuggestion = {
  key: "publish",
  name: "Publish a post",
  routePrefix: "/compose",
  from: { route: "/" },
  to: { control: { role: "button", name: "Publish" } },
  rules: ["wizard", "form-submit", "verb", "create-dialog", "betweenness-entry"],
  featureId: PUBLISH_FEATURE,
};
export const BILLING: FixtureSuggestion = {
  key: "billing",
  name: "Open billing",
  routePrefix: "/billing",
  from: { route: "/" },
  to: { route: "/billing" },
  rules: ["verb"],
  featureId: BILLING_FEATURE,
};
export const LOGOUT: FixtureSuggestion = {
  key: "logout",
  name: "Log out",
  routePrefix: "/account",
  from: { route: "/" },
  to: { control: { role: "link", name: "Log out" } },
  rules: ["verb", "betweenness-entry"],
  featureId: null,
};
/** SEC MOD-1: the hostile suggestion (its name is crawled text; its evidence detail holds a javascript: URL). */
export const HOSTILE: FixtureSuggestion = {
  key: "hostile",
  name: HOSTILE_TEXT,
  routePrefix: "/h",
  from: { route: "/" },
  to: { heading: "Hostile heading" },
  rules: ["form-submit"],
  featureId: null,
  detail: `link ${JS_URL} ${HTML_PAYLOAD}`,
};

/**
 * 26 filler suggestions (ties on score, two feature groups), so the new list passes the 25 cap. Each has a
 * distinct firstSeenAt, later for a lower index (filler 26 was seen first), so within a score tie, and across
 * the 25 cut, which falls inside the score-2 tie, the story's order (score, then firstSeenAt, then id) differs
 * from score-then-id; the spec checks that it does.
 */
export const FILLERS: FixtureSuggestion[] = Array.from({ length: 26 }, (_, i) => ({
  key: `filler-${i}`,
  name: `Filler flow ${String(i + 1).padStart(2, "0")}`,
  routePrefix: "/filler",
  from: { route: "/" },
  to: { route: `/filler/${i + 1}` },
  rules: i % 3 === 0 ? (["form-submit"] as Rule[]) : (["betweenness-entry"] as Rule[]),
  featureId: i % 2 === 0 ? FILLER_FEATURE : null,
  firstSeenAt: new Date(Date.parse(FIXTURE_SEEN_AT) + (26 - i) * 60_000).toISOString(),
}));

const vp = (name: "desktop" | "tablet" | "mobile", width: number, height: number) =>
  ({ name, width, height, class: name, isMobile: name === "mobile", hasTouch: name === "mobile", source: "preset" }) as const;

export const SUGG_MEMBERS: SuggMember[] = [
  {
    id: "sugview-signed-out-desktop-20261124T000000Z",
    viewport: vp("desktop", 1440, 900),
    statePrefix: "d",
    suggestions: [PUBLISH, BILLING, HOSTILE, ...FILLERS],
    features: { [PUBLISH_FEATURE]: "Publish", [BILLING_FEATURE]: "Billing", [FILLER_FEATURE]: "Filler pages" },
  },
  { id: "sugview-signed-out-tablet-20261124T000000Z", viewport: vp("tablet", 834, 1112), statePrefix: "e", suggestions: [PUBLISH, LOGOUT, ...FILLERS], features: null },
  { id: "sugview-signed-out-mobile-20261124T000000Z", viewport: vp("mobile", 390, 844), statePrefix: "f", suggestions: [LOGOUT, PUBLISH], features: null },
];

export const EMPTY_MEMBERS: SuggMember[] = [
  { id: "sugempty-signed-out-desktop-20261124T000000Z", viewport: vp("desktop", 1440, 900), statePrefix: "c", suggestions: null, features: null },
];

/** The id of a member's n-th evidence state (16 hex). */
export function suggStateId(m: Pick<SuggMember, "statePrefix">, n: number): string {
  return `${m.statePrefix}${n.toString(16).padStart(15, "0")}`;
}
