// Writes the App graph colour-by e2e crawl set (./graph-color-set.ts) into a runs root:
//
//   node --import tsx ui/e2e/fixtures/make-graph-color-set.ts <runsDir>        (from the repo root)
//
// sets/<GC_SET_ID>/set.json, and for its one desktop member a graph.json (15 states, the edges of
// GC_EDGES) and a fresh scores.json: graphHash, measureConfigHash, measureVersion and registryVersion
// match what the read library checks, so the graph shows no stale badge. The scores hold raw values only
// (C2); every registered state leaf is present at its scopes, except where graph-color-set.ts says null.
// ui/e2e/graph.spec.ts runs it in beforeAll and removes what it wrote in afterAll.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { CrawlSetManifest } from "../../../src/crawl/crawl-set-types.ts";
import { REGISTRY } from "../../../src/measure/leaves/registry.ts";
import {
  MEASURE_VERSION, measureConfigHash, resolvedMeasureConfig, SCORES_VERSION, scoresJsonText, type LeafValue, type ScoresFile,
} from "../../../src/measure/scores.ts";
import type { Graph } from "../../../src/model.ts";
import { sampleGraph } from "../../../test/helpers.ts";
import { GC_DESKTOP_ID, GC_EDGES, GC_SET_ID, GC_STATES, type Raw } from "./graph-color-set.ts";

const TARGET = "graphcolor";
const VIEWPORT = { name: "desktop", width: 1440, height: 900, class: "desktop" as const, isMobile: false, hasTouch: false, source: "preset" as const };

function leafValue(raw: Raw): LeafValue | null {
  if (raw === null) return null;
  if (raw === "n/a") return { value: null, status: "n/a", coverage: null, error: null };
  if (raw === "failed") return { value: null, status: "failed", coverage: null, error: "fixture: failed on purpose" };
  return { value: raw, status: "ok", coverage: null, error: null };
}

function graphOf(): Graph {
  const g = sampleGraph();
  const base = g.states[0];
  g.snapshot = {
    ...g.snapshot, id: GC_DESKTOP_ID, target: TARGET, role: "signed-out", crawlSet: GC_SET_ID, startUrl: "http://127.0.0.1/",
    viewport: { name: VIEWPORT.name, width: VIEWPORT.width, height: VIEWPORT.height, class: VIEWPORT.class },
  };
  g.states = GC_STATES.map((s, i) => ({
    ...base, id: s.id, route: s.route, title: s.title, url: `http://127.0.0.1${i === 0 ? "/" : `/s${i}`}`,
    parent: i === 0 ? null : GC_STATES[0].id, via: null, depth: i === 0 ? 0 : 1,
    explored: s.coverage !== "unexplored", actionsCapped: s.coverage === "partial" ? 1 : 0, depthCapped: false,
  }));
  g.edges = GC_EDGES.map(([from, to, note]) => ({
    from: GC_STATES[from].id, to: GC_STATES[to].id, action: { type: "click" as const, controlKey: null, value: null },
    label: `click link "${GC_STATES[to].title.slice(0, 20)}"`, activated: note === null, risk: null, targetUrl: null, note,
  }));
  return g;
}

function scoresOf(graphBytes: Buffer): ScoresFile {
  const stateLeaves = REGISTRY.leaves.filter((d) => d.level === "state");
  return {
    scoresVersion: SCORES_VERSION, snapshotId: GC_DESKTOP_ID, crawlSet: GC_SET_ID, viewportClass: VIEWPORT.class,
    graphHash: createHash("sha256").update(graphBytes).digest("hex"),
    measureConfigHash: measureConfigHash(resolvedMeasureConfig(TARGET)), measureConfig: resolvedMeasureConfig(TARGET),
    measureVersion: MEASURE_VERSION, registryVersion: REGISTRY.registryVersion, measuredAt: "2026-11-23T00:00:00.000Z",
    states: Object.fromEntries(GC_STATES.map((s, si) => {
      const leaves: ScoresFile["states"][string]["leaves"] = {};
      stateLeaves.forEach((d, li) => {
        const set = s.values[d.id];
        const byScope: Partial<Record<"fold" | "page" | "whole", LeafValue>> = {};
        for (const scope of d.scopes) {
          const raw: Raw = set ? set[scope === "fold" ? 0 : 1] : (si + 1) * (li + 1) + (scope === "page" ? 1 : 0);
          const v = leafValue(raw);
          if (v) byScope[scope] = v;
        }
        if (Object.keys(byScope).length > 0) leaves[d.id] = byScope;
      });
      return [s.id, { route: s.route, title: s.title, coverage: s.coverage, leaves }];
    })),
    flows: {},
    app: { leaves: {}, completenessByFeature: {} },
  };
}

export function makeGraphColorSet(runsDir: string): { setId: string; desktop: string } {
  const root = resolve(runsDir);
  const setDir = join(root, "sets", GC_SET_ID);
  if (existsSync(setDir)) throw new Error(`make-graph-color-set: ${setDir} exists`);
  const dir = join(root, GC_DESKTOP_ID);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const graphText = JSON.stringify(graphOf(), null, 2);
  writeFileSync(join(dir, "graph.json"), graphText);
  writeFileSync(join(dir, "scores.json"), scoresJsonText(scoresOf(Buffer.from(graphText))));
  const manifest: CrawlSetManifest = {
    setVersion: 1, id: GC_SET_ID, target: TARGET, role: "signed-out", mode: "bounded", configPath: "configs/graphcolor.json",
    configHash: "0".repeat(64), createdAt: "2026-11-23T00:00:00.000Z", viewports: [VIEWPORT], status: "complete", breakpoints: null,
    members: [{ viewportName: VIEWPORT.name, snapshotId: GC_DESKTOP_ID, runDir: dir, status: "complete" as const }],
  };
  mkdirSync(setDir, { recursive: true, mode: 0o700 });
  writeFileSync(join(setDir, "set.json"), JSON.stringify(manifest, null, 2));
  return { setId: GC_SET_ID, desktop: GC_DESKTOP_ID };
}

const runsArg = process.argv[2];
// ui/ is CommonJS to tsx and Playwright (no "type": "module"), so the entry check is by file name.
if (process.argv[1] && /make-graph-color-set\.ts$/.test(process.argv[1])) {
  if (!runsArg) {
    console.error("usage: node --import tsx ui/e2e/fixtures/make-graph-color-set.ts <runsDir>");
    process.exit(2);
  }
  console.log(JSON.stringify(makeGraphColorSet(runsArg)));
}
