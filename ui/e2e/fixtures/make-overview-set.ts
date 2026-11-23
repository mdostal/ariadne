// Writes the App overview's e2e crawl set (./overview-set.ts) into a runs root:
//
//   node --import tsx ui/e2e/fixtures/make-overview-set.ts <runsDir> [<curvesDir>]   (from the repo root)
//
// With <curvesDir> (ARIADNE_HOME/curves) it also writes OVERVIEW_CURVES there: the test curves file
// plus the app anchors in overview-set.ts, renamed and rehashed (contentHashOf).
//
// sets/<OVERVIEW_SET_ID>/set.json and scores-set.json, and per member a graph.json, a fresh scores.json
// (graphHash, measureConfigHash, measureVersion and registryVersion match what the read library
// checks, so no stale badge shows) with the hand-set app block, and a features.json. scores-set.json's
// featureCompleteness is each member's app.completenessByFeature keyed by its snapshot id, and its
// member hashes are those of the files written here, as `ariadne measure <set>` would write them.
// ui/e2e/app-overview.spec.ts runs it in beforeAll and removes what it wrote in afterAll.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { CrawlSetManifest } from "../../../src/crawl/crawl-set-types.ts";
import type { FeaturesFile } from "../../../src/measure/features.ts";
import { REGISTRY } from "../../../src/measure/leaves/registry.ts";
import { contentHashOf } from "../../../src/measure/curves-store.ts";
import {
  MEASURE_VERSION, measureConfigHash, resolvedMeasureConfig, SCORES_VERSION, scoresJsonText, setScoresFileError,
  type LeafValue, type ScoresFile, type SetScoresFile,
} from "../../../src/measure/scores.ts";
import type { Graph } from "../../../src/model.ts";
import { sampleGraph } from "../../../test/helpers.ts";
import {
  LEVELS_K, OVERVIEW_APP_ANCHORS, OVERVIEW_CURVES, OVERVIEW_MEMBERS, OVERVIEW_SET_ID, OVERVIEW_TARGET, type AppRaw, type OverviewMember,
} from "./overview-set.ts";

/** Run from the repo root (as the spec and global-setup do). */
const TEST_CURVES_FILE = resolve("test", "fixtures", "curves", "scoring-curves@0-test.json");

/** Writes OVERVIEW_CURVES into `curvesDir`: the test curves plus OVERVIEW_APP_ANCHORS, renamed and rehashed. */
export function writeOverviewCurves(curvesDir: string): string {
  const f = JSON.parse(readFileSync(TEST_CURVES_FILE, "utf8"));
  f.name = OVERVIEW_CURVES;
  f.version = 0;
  for (const [key, { simple, typical }] of Object.entries(OVERVIEW_APP_ANCHORS)) {
    f.anchors[key] = {
      curve: "linear-clamped", simple, typical, sources: { simple: ["test"], typical: ["test"] }, n: { simple: 1, typical: 1 },
      statistic: { simple: "median", typical: "median" }, flags: [],
    };
  }
  delete f.contentHash;
  f.contentHash = contentHashOf(f);
  mkdirSync(curvesDir, { recursive: true, mode: 0o700 });
  const path = join(curvesDir, `${OVERVIEW_CURVES}.json`);
  writeFileSync(path, JSON.stringify(f, null, 2));
  return path;
}

const MEASURED_AT = "2026-11-22T00:00:00.000Z";
const sha256 = (b: string): string => createHash("sha256").update(b).digest("hex");

/** The i-th state id of a member: 16 hex digits, distinct per member. */
export function stateIdOf(m: OverviewMember, i: number): string {
  return `${m.viewport.name === "desktop" ? "a" : "b"}${String(i + 1).padStart(15, "0")}`;
}

function graphOf(m: OverviewMember): Graph {
  const g = sampleGraph();
  const base = g.states[0];
  g.snapshot = {
    ...g.snapshot, id: m.id, target: OVERVIEW_TARGET, role: "signed-out", crawlSet: OVERVIEW_SET_ID, startUrl: "http://127.0.0.1/",
    viewport: { name: m.viewport.name, width: m.viewport.width, height: m.viewport.height, class: m.viewport.class },
  };
  g.states = m.states.map((c, i) => ({
    ...base, id: stateIdOf(m, i), route: i === 0 ? "/" : `/s${i}`, title: `State ${i + 1}`, url: `http://127.0.0.1${i === 0 ? "/" : `/s${i}`}`,
    parent: null, via: null, depth: 0, explored: c !== "unexplored", actionsCapped: c === "partial" ? 1 : 0, depthCapped: false,
  }));
  g.edges = [];
  return g;
}

function appLeaf(raw: AppRaw, coverage: OverviewMember["appCoverage"]): LeafValue | null {
  if (raw === null) return null;
  if (raw === "n/a") return { value: null, status: "n/a", coverage, error: null };
  if (raw === "failed") return { value: null, status: "failed", coverage, error: "fixture: failed on purpose" };
  return { value: raw, status: "ok", coverage, error: null };
}

function scoresOf(m: OverviewMember, graphText: string): ScoresFile {
  const config = resolvedMeasureConfig(OVERVIEW_TARGET);
  if (config.levelsK !== LEVELS_K) throw new Error(`make-overview-set: the default levelsK is ${config.levelsK}, the fixture expects ${LEVELS_K}`);
  const leaves: ScoresFile["app"]["leaves"] = {};
  for (const [id, raw] of Object.entries(m.app)) {
    const v = appLeaf(raw, m.appCoverage);
    if (v) leaves[id as keyof typeof leaves] = v;
  }
  return {
    scoresVersion: SCORES_VERSION, snapshotId: m.id, crawlSet: OVERVIEW_SET_ID, viewportClass: m.viewport.class,
    graphHash: sha256(graphText), measureConfigHash: measureConfigHash(config), measureConfig: config,
    measureVersion: MEASURE_VERSION, registryVersion: REGISTRY.registryVersion, measuredAt: MEASURED_AT,
    states: Object.fromEntries(m.states.map((c, i) => [stateIdOf(m, i), { route: i === 0 ? "/" : `/s${i}`, title: `State ${i + 1}`, coverage: c, leaves: {} }])),
    flows: {},
    app: { leaves, completenessByFeature: m.completenessByFeature },
  };
}

function featuresOf(m: OverviewMember, graphText: string): FeaturesFile {
  return {
    featuresVersion: 1, snapshotId: m.id, graphHash: sha256(graphText), derivedAt: MEASURED_AT,
    features: m.features.map((f) => {
      const counts = m.completenessByFeature[f.id] ?? { complete: 0, partial: 0, unexplored: 0 };
      const total = counts.complete + counts.partial + counts.unexplored;
      return {
        id: f.id, name: f.name, routePrefix: f.routePrefix, navLabel: f.name, states: [], flows: [],
        coverage: { ...counts, ratio: total === 0 ? 0 : counts.complete / total },
      };
    }),
    unassigned: [],
  };
}

export function makeOverviewSet(runsDir: string): { setId: string; members: Record<string, string> } {
  const root = resolve(runsDir);
  const setDir = join(root, "sets", OVERVIEW_SET_ID);
  if (existsSync(setDir)) throw new Error(`make-overview-set: ${setDir} exists`);
  const setMembers: SetScoresFile["members"] = [];
  const featureCompleteness: SetScoresFile["featureCompleteness"] = {};
  for (const m of OVERVIEW_MEMBERS) {
    const dir = join(root, m.id);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const graphText = JSON.stringify(graphOf(m), null, 2);
    const scoresText = scoresJsonText(scoresOf(m, graphText));
    writeFileSync(join(dir, "graph.json"), graphText);
    writeFileSync(join(dir, "scores.json"), scoresText);
    writeFileSync(join(dir, "features.json"), JSON.stringify(featuresOf(m, graphText), null, 2));
    setMembers.push({ snapshotId: m.id, viewportName: m.viewport.name, viewportClass: m.viewport.class, scoresHash: sha256(scoresText), graphHash: sha256(graphText) });
    for (const [feature, counts] of Object.entries(m.completenessByFeature)) (featureCompleteness[feature] ??= {})[m.id] = counts;
  }
  const manifest: CrawlSetManifest = {
    setVersion: 1, id: OVERVIEW_SET_ID, target: OVERVIEW_TARGET, role: "signed-out", mode: "bounded", configPath: "configs/overview.json",
    configHash: "0".repeat(64), createdAt: MEASURED_AT, viewports: OVERVIEW_MEMBERS.map((m) => m.viewport), status: "complete", breakpoints: null,
    members: OVERVIEW_MEMBERS.map((m) => ({ viewportName: m.viewport.name, snapshotId: m.id, runDir: join(root, m.id), status: "complete" as const })),
  };
  const setScores: SetScoresFile = {
    scoresVersion: 1, setId: OVERVIEW_SET_ID, measuredAt: MEASURED_AT, members: setMembers, sameRoute: {}, featureCompleteness,
  };
  const why = setScoresFileError(setScores);
  if (why !== null) throw new Error(`make-overview-set: scores-set.json would be invalid: ${why}`);
  mkdirSync(setDir, { recursive: true, mode: 0o700 });
  writeFileSync(join(setDir, "set.json"), JSON.stringify(manifest, null, 2));
  writeFileSync(join(setDir, "scores-set.json"), JSON.stringify(setScores, null, 2));
  return { setId: OVERVIEW_SET_ID, members: Object.fromEntries(OVERVIEW_MEMBERS.map((m) => [m.viewport.name, m.id])) };
}

const runsArg = process.argv[2];
// ui/ is CommonJS to tsx and Playwright (no "type": "module"), so the entry check is by file name.
if (process.argv[1] && /make-overview-set\.ts$/.test(process.argv[1])) {
  if (!runsArg) {
    console.error("usage: node --import tsx ui/e2e/fixtures/make-overview-set.ts <runsDir>");
    process.exit(2);
  }
  const out = makeOverviewSet(runsArg);
  const curvesArg = process.argv[3];
  console.log(JSON.stringify({ ...out, curves: curvesArg ? writeOverviewCurves(curvesArg) : null }));
}
