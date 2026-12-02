// Writes the Features view's e2e crawl set (./features-set.ts) into a runs root:
//
//   node --import tsx ui/e2e/fixtures/make-features-set.ts <runsDir>   (from the repo root)
//
// sets/<FEATURES_SET_ID>/set.json, and per member a graph.json (one state per feature state plus the
// unassigned ones, so a reached state's detail page exists), plus features.json and walkthroughs.json where
// the member has them. features.json's states are the member's state ids, its coverage counts are the
// fixture's and its ratio complete / all; walkthroughs.json's reachedState is the member's state id for a
// numeric index and the literal value otherwise; a member's `malformed` entries go in after the first
// walkthrough, and `walkthroughsText` is written as is (a damaged file). Not measured. ui/e2e/features.spec.ts runs it in
// beforeAll and removes what it wrote in afterAll, so the specs that count crawl sets on '/' never see it.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { CrawlSetManifest } from "../../../src/crawl/crawl-set-types.ts";
import type { Graph } from "../../../src/model.ts";
import { sampleGraph } from "../../../test/helpers.ts";
import {
  coverageRatio, FEATURES_MEMBERS, FEATURES_SET_ID, FEATURES_TARGET, featuresStateId, stateTotal, type FeaturesMember,
} from "./features-set.ts";

const CREATED_AT = "2026-11-23T00:00:00.000Z";
const sha256 = (b: string): string => createHash("sha256").update(b).digest("hex");

function graphOf(m: FeaturesMember): Graph {
  const g = sampleGraph();
  const base = g.states[0];
  g.snapshot = {
    ...g.snapshot, id: m.id, target: FEATURES_TARGET, role: "signed-out", crawlSet: FEATURES_SET_ID, startUrl: "http://127.0.0.1/",
    viewport: { name: m.viewport.name, width: m.viewport.width, height: m.viewport.height, class: m.viewport.class },
  };
  g.states = Array.from({ length: stateTotal(m) }, (_, i) => ({
    ...base, id: featuresStateId(m, i), route: i === 0 ? "/" : `/s${i}`, title: `State ${i + 1}`, url: `http://127.0.0.1${i === 0 ? "/" : `/s${i}`}`,
    parent: null, via: null, depth: 0, explored: true, actionsCapped: 0, depthCapped: false,
  }));
  g.edges = [];
  return g;
}

function featuresOf(m: FeaturesMember, graphText: string): unknown {
  const f = m.features!;
  let next = 0;
  const take = (n: number): string[] => Array.from({ length: n }, () => featuresStateId(m, next++));
  const features = f.features.map((x) => ({
    id: x.id, name: x.name, routePrefix: x.routePrefix, navLabel: x.navLabel, states: take(x.states), flows: [] as string[],
    coverage: { ...x.coverage, ratio: coverageRatio(x.coverage) },
  }));
  return { featuresVersion: f.version, snapshotId: m.id, graphHash: sha256(graphText), derivedAt: CREATED_AT, features, unassigned: take(f.unassigned) };
}

function walkthroughsOf(m: FeaturesMember): unknown {
  const walkthroughs: unknown[] = m.walkthroughs!.map((w) => ({
    flowId: w.flowId, status: w.status,
    reachedState: typeof w.reachedState === "number" ? featuresStateId(m, w.reachedState) : w.reachedState,
    path: [], statesExplored: w.statesExplored, fallbackUsed: w.fallbackUsed, featureId: w.featureId,
  }));
  walkthroughs.splice(1, 0, ...(m.malformed ?? []));
  return { walkthroughsVersion: 1, snapshotId: m.id, walkthroughs };
}

export function makeFeaturesSet(runsDir: string): { setId: string; members: Record<string, string> } {
  const root = resolve(runsDir);
  const setDir = join(root, "sets", FEATURES_SET_ID);
  if (existsSync(setDir)) throw new Error(`make-features-set: ${setDir} exists`);
  for (const m of FEATURES_MEMBERS) {
    const dir = join(root, m.id);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const graphText = JSON.stringify(graphOf(m), null, 2);
    writeFileSync(join(dir, "graph.json"), graphText);
    if (m.features) writeFileSync(join(dir, "features.json"), JSON.stringify(featuresOf(m, graphText), null, 2));
    if (m.walkthroughsText !== undefined) writeFileSync(join(dir, "walkthroughs.json"), m.walkthroughsText);
    else if (m.walkthroughs) writeFileSync(join(dir, "walkthroughs.json"), JSON.stringify(walkthroughsOf(m), null, 2));
  }
  const manifest: CrawlSetManifest = {
    setVersion: 1, id: FEATURES_SET_ID, target: FEATURES_TARGET, role: "signed-out", mode: "flows", configPath: "configs/featview.json",
    configHash: "0".repeat(64), createdAt: CREATED_AT, viewports: FEATURES_MEMBERS.map((m) => m.viewport), status: "complete", breakpoints: null,
    members: FEATURES_MEMBERS.map((m) => ({ viewportName: m.viewport.name, snapshotId: m.id, runDir: join(root, m.id), status: "complete" as const })),
  };
  mkdirSync(setDir, { recursive: true, mode: 0o700 });
  writeFileSync(join(setDir, "set.json"), JSON.stringify(manifest, null, 2));
  return { setId: FEATURES_SET_ID, members: Object.fromEntries(FEATURES_MEMBERS.map((m) => [m.viewport.name, m.id])) };
}

const runsArg = process.argv[2];
// ui/ is CommonJS to tsx and Playwright (no "type": "module"), so the entry check is by file name.
if (process.argv[1] && /make-features-set\.ts$/.test(process.argv[1])) {
  if (!runsArg) {
    console.error("usage: node --import tsx ui/e2e/fixtures/make-features-set.ts <runsDir>");
    process.exit(2);
  }
  console.log(JSON.stringify(makeFeaturesSet(runsArg)));
}
