// Writes the States table's e2e crawl set (./table-set.ts) into a runs root:
//
//   node --import tsx ui/e2e/fixtures/make-table-set.ts <runsDir>        (from the repo root)
//
// sets/<TABLE_SET_ID>/set.json, and per member a graph.json and a fresh scores.json: graphHash,
// measureConfigHash, measureVersion and registryVersion match what the read library checks, so the
// table shows no stale badge for them. The scores hold raw values only (C2); every registered state
// leaf is present at its scopes, except where table-set.ts says null ("not measured").
// ui/e2e/states-table.spec.ts runs it in beforeAll and removes what it wrote in afterAll.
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
import { DESKTOP_STATES, MOBILE_STATES, TABLE_DESKTOP_ID, TABLE_MOBILE_ID, TABLE_SET_ID, type Raw, type TableState } from "./table-set.ts";

const TARGET = "table";
const VIEWPORTS = [
  { name: "desktop", width: 1440, height: 900, class: "desktop" as const, isMobile: false, hasTouch: false, source: "preset" as const },
  { name: "mobile", width: 390, height: 844, class: "mobile" as const, isMobile: true, hasTouch: true, source: "preset" as const },
];

function leafValue(raw: Raw): LeafValue | null {
  if (raw === null) return null;
  if (raw === "n/a") return { value: null, status: "n/a", coverage: null, error: null };
  if (raw === "failed") return { value: null, status: "failed", coverage: null, error: "fixture: failed on purpose" };
  return { value: raw, status: "ok", coverage: null, error: null };
}

function graphOf(id: string, vp: (typeof VIEWPORTS)[number], states: TableState[]): Graph {
  const g = sampleGraph();
  const base = g.states[0];
  g.snapshot = {
    ...g.snapshot, id, target: TARGET, role: "signed-out", crawlSet: TABLE_SET_ID, startUrl: "http://127.0.0.1/",
    viewport: { name: vp.name, width: vp.width, height: vp.height, class: vp.class },
  };
  g.states = states.map((s, i) => ({
    ...base, id: s.id, route: s.route, title: s.title, url: `http://127.0.0.1${i === 0 ? "/" : `/s${i}`}`, parent: null, via: null, depth: 0,
    explored: s.coverage !== "unexplored", actionsCapped: s.coverage === "partial" ? 1 : 0, depthCapped: false,
  }));
  g.edges = [];
  return g;
}

function scoresOf(id: string, vp: (typeof VIEWPORTS)[number], states: TableState[], graphBytes: Buffer): ScoresFile {
  const stateLeaves = REGISTRY.leaves.filter((d) => d.level === "state");
  return {
    scoresVersion: SCORES_VERSION, snapshotId: id, crawlSet: TABLE_SET_ID, viewportClass: vp.class,
    graphHash: createHash("sha256").update(graphBytes).digest("hex"),
    measureConfigHash: measureConfigHash(resolvedMeasureConfig(TARGET)), measureConfig: resolvedMeasureConfig(TARGET),
    measureVersion: MEASURE_VERSION, registryVersion: REGISTRY.registryVersion, measuredAt: "2026-11-21T00:00:00.000Z",
    states: Object.fromEntries(states.map((s, si) => {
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

export function makeTableSet(runsDir: string): { setId: string; members: Record<string, string> } {
  const root = resolve(runsDir);
  const members = [
    { vp: VIEWPORTS[0], id: TABLE_DESKTOP_ID, states: DESKTOP_STATES },
    { vp: VIEWPORTS[1], id: TABLE_MOBILE_ID, states: MOBILE_STATES },
  ];
  const setDir = join(root, "sets", TABLE_SET_ID);
  if (existsSync(setDir)) throw new Error(`make-table-set: ${setDir} exists`);
  for (const m of members) {
    const dir = join(root, m.id);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const graphText = JSON.stringify(graphOf(m.id, m.vp, m.states), null, 2);
    writeFileSync(join(dir, "graph.json"), graphText);
    writeFileSync(join(dir, "scores.json"), scoresJsonText(scoresOf(m.id, m.vp, m.states, Buffer.from(graphText))));
  }
  const manifest: CrawlSetManifest = {
    setVersion: 1, id: TABLE_SET_ID, target: TARGET, role: "signed-out", mode: "bounded", configPath: "configs/table.json",
    configHash: "0".repeat(64), createdAt: "2026-11-21T00:00:00.000Z", viewports: VIEWPORTS, status: "complete", breakpoints: null,
    members: members.map((m) => ({ viewportName: m.vp.name, snapshotId: m.id, runDir: join(root, m.id), status: "complete" as const })),
  };
  mkdirSync(setDir, { recursive: true, mode: 0o700 });
  writeFileSync(join(setDir, "set.json"), JSON.stringify(manifest, null, 2));
  return { setId: TABLE_SET_ID, members: Object.fromEntries(members.map((m) => [m.vp.name, m.id])) };
}

const runsArg = process.argv[2];
// ui/ is CommonJS to tsx and Playwright (no "type": "module"), so the entry check is by file name.
if (process.argv[1] && /make-table-set\.ts$/.test(process.argv[1])) {
  if (!runsArg) {
    console.error("usage: node --import tsx ui/e2e/fixtures/make-table-set.ts <runsDir>");
    process.exit(2);
  }
  console.log(JSON.stringify(makeTableSet(runsArg)));
}
