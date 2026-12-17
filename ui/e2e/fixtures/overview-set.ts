// The App overview's e2e data (ui-app-overview): one synthetic crawl set with hand-written scores.json
// app blocks, features.json files and a scores-set.json, so every figure, count and ratio the overview
// shows is known in advance. This module holds the ids and values only (no runtime imports beyond
// hostile.ts), so the spec can import it; make-overview-set.ts writes the files. Values are raw (C2);
// nothing here is a score. Per hostile.ts, one feature name holds HOSTILE_TEXT (SEC MOD-1).
import { HOSTILE_TEXT, SCRIPT_PAYLOAD } from "./hostile";

export const OVERVIEW_SET_ID = "overview-signed-out-set-20261122T000000Z";
export const OVERVIEW_DESKTOP_ID = "overview-signed-out-desktop-20261122T000000Z";
export const OVERVIEW_MOBILE_ID = "overview-signed-out-mobile-20261122T000000Z";
export const OVERVIEW_TARGET = "overview";
/** measureConfig.levelsK in both members' scores.json (resolvedMeasureConfig's default). */
export const LEVELS_K = 3;

export type Coverage = "complete" | "partial" | "unexplored";
export interface Counts {
  complete: number;
  partial: number;
  unexplored: number;
}
/** An app leaf: an ok value, 'n/a', 'failed', or null (absent from scores.json: "not measured"). */
export type AppRaw = number | "n/a" | "failed" | null;

export const PUBLISH = "/compose|publish";
/** A feature whose name and route prefix carry the payloads. */
export const HOSTILE_FEATURE = `/s/${SCRIPT_PAYLOAD}|hostile`;
export const HOSTILE_ROUTE_PREFIX = `/s/${SCRIPT_PAYLOAD}`;
/** In mobile's completenessByFeature only, with no features.json entry anywhere: "unnamed feature". */
export const LEGAL = "/legal|";

export interface OverviewMember {
  id: string;
  viewport: { name: string; width: number; height: number; class: "desktop" | "mobile"; isMobile: boolean; hasTouch: boolean; source: "preset" };
  /** One state per entry, in order; the state ids are generated from the index. */
  states: Coverage[];
  /** app.leaves by leaf id; null leaves the leaf out. */
  app: Record<string, AppRaw>;
  /** LeafValue.coverage of every app leaf. */
  appCoverage: Coverage;
  completenessByFeature: Record<string, Counts>;
  /** features.json entries (id, name, routePrefix). */
  features: { id: string; name: string; routePrefix: string }[];
}

export const DESKTOP: OverviewMember = {
  id: OVERVIEW_DESKTOP_ID,
  viewport: { name: "desktop", width: 1440, height: 900, class: "desktop", isMobile: false, hasTouch: false, source: "preset" },
  states: ["complete", "complete", "complete", "partial", "unexplored"],
  app: { "connectivity.compactness": 0.416666, "connectivity.stratum": 0.183333, "levels.shareAtLevelK": 1 / 3 },
  appCoverage: "partial",
  completenessByFeature: {
    [PUBLISH]: { complete: 2, partial: 0, unexplored: 0 },
    [HOSTILE_FEATURE]: { complete: 1, partial: 1, unexplored: 1 },
  },
  features: [
    { id: PUBLISH, name: "Publish", routePrefix: "/compose" },
    { id: HOSTILE_FEATURE, name: HOSTILE_TEXT, routePrefix: HOSTILE_ROUTE_PREFIX },
  ],
};

export const MOBILE: OverviewMember = {
  id: OVERVIEW_MOBILE_ID,
  viewport: { name: "mobile", width: 390, height: 844, class: "mobile", isMobile: true, hasTouch: true, source: "preset" },
  states: ["complete", "complete", "complete", "complete"],
  app: { "connectivity.compactness": "n/a", "connectivity.stratum": "failed", "levels.shareAtLevelK": null },
  appCoverage: "complete",
  completenessByFeature: {
    [PUBLISH]: { complete: 1, partial: 0, unexplored: 0 },
    [HOSTILE_FEATURE]: { complete: 1, partial: 0, unexplored: 0 },
    [LEGAL]: { complete: 2, partial: 0, unexplored: 0 },
  },
  features: [
    { id: PUBLISH, name: "Publish", routePrefix: "/compose" },
    { id: HOSTILE_FEATURE, name: HOSTILE_TEXT, routePrefix: HOSTILE_ROUTE_PREFIX },
  ],
};

export const OVERVIEW_MEMBERS: readonly OverviewMember[] = [DESKTOP, MOBILE];

/**
 * A curves version make-overview-set.ts writes into ARIADNE_HOME/curves when given that directory: the
 * test curves plus two app anchors, so one app leaf is calibrated with a score (desktop compactness)
 * and one is calibrated but failed during measure (mobile stratum: rule (c) "failed").
 */
export const OVERVIEW_CURVES = "scoring-curves@0-overview";
export const OVERVIEW_APP_ANCHORS: Record<string, { simple: number; typical: number }> = {
  "connectivity.compactness@app|desktop|whole": { simple: 0.2, typical: 0.6 },
  "connectivity.stratum@app|mobile|whole": { simple: 0.2, typical: 0.6 },
};
