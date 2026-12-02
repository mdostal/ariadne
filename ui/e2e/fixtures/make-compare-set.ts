// Writes the compare view's e2e crawl set (./compare-set.ts) into a runs root:
//
//   node --import tsx ui/e2e/fixtures/make-compare-set.ts <runsDir> <fromSnapshotId>        (from the repo root)
//
// Per member a graph.json whose states are copies of <fromSnapshotId>'s start state (its controls and its
// screenshot file, copied per state, except a state marked noScreenshot) with the compare set's ids, routes, titles, dialogs, tabs and URLs;
// a fresh scores.json (graphHash, measureConfigHash, measureVersion and registryVersion match what the
// read library checks, so no member reads stale) holding raw values only (C2); and sets/<id>/set.json.
// No scores-set.json: sameRoute works the index out from the member graphs.
//
//   node --import tsx ui/e2e/fixtures/make-compare-set.ts --quantiles <runsDir> <home> <class> <scope>
//
// Prints leafQuantiles for the compare set's members of <class> at <scope>, run node-side through the
// read library over the e2e roots, so the spec checks the UI's colour against the library, not a copy
// of its formula.
import { createHash } from "node:crypto";
import { cpSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { CrawlSetManifest } from "../../../src/crawl/crawl-set-types.ts";
import { REGISTRY } from "../../../src/measure/leaves/registry.ts";
import {
  MEASURE_VERSION, measureConfigHash, resolvedMeasureConfig, SCORES_VERSION, scoresJsonText, type LeafValue, type ScoresFile,
} from "../../../src/measure/scores.ts";
import type { Graph, ViewportClass } from "../../../src/model.ts";
import { ensurePrivateDir } from "../../../src/paths.ts";
import { createReadApi } from "../../../src/read/index.ts";
import { writeGraphJson } from "../../../src/store.ts";
import { CMP_MEMBERS, CMP_SET_ID, CMP_TARGET, type CmpMember } from "./compare-set.ts";

const ok = (value: number): LeafValue => ({ value, status: "ok", coverage: null, error: null });

function scoresOf(m: CmpMember, graphBytes: Buffer): ScoresFile {
  const stateLeaves = REGISTRY.leaves.filter((d) => d.level === "state");
  return {
    scoresVersion: SCORES_VERSION, snapshotId: m.snapshotId, crawlSet: CMP_SET_ID, viewportClass: m.name,
    graphHash: createHash("sha256").update(graphBytes).digest("hex"),
    measureConfigHash: measureConfigHash(resolvedMeasureConfig(CMP_TARGET)), measureConfig: resolvedMeasureConfig(CMP_TARGET),
    measureVersion: MEASURE_VERSION, registryVersion: REGISTRY.registryVersion, measuredAt: "2026-11-22T00:00:00.000Z",
    states: Object.fromEntries(m.states.map((s, si) => {
      const leaves: ScoresFile["states"][string]["leaves"] = {};
      stateLeaves.forEach((d, li) => {
        const byScope: Partial<Record<"fold" | "page" | "whole", LeafValue>> = {};
        for (const scope of d.scopes) {
          const generated = (si + 1) * (li + 1) + (scope === "page" ? 1 : 0);
          byScope[scope] = ok(d.id === "items.controls" ? s.controls[scope === "fold" ? 0 : 1] : generated);
        }
        leaves[d.id] = byScope;
      });
      return [s.id, { route: s.route, title: s.title, coverage: "complete" as const, leaves }];
    })),
    flows: {},
    app: { leaves: {}, completenessByFeature: {} },
  };
}

export function makeCompareSet(runsDir: string, fromSnapshotId: string): { setId: string; members: Record<string, string> } {
  const root = resolve(runsDir);
  const setDir = join(root, "sets", CMP_SET_ID);
  if (existsSync(setDir)) throw new Error(`make-compare-set: ${setDir} exists`);
  const from = JSON.parse(readFileSync(join(root, fromSnapshotId, "graph.json"), "utf8")) as Graph;
  const start = from.states.find((s) => s.parent === null) ?? from.states[0];
  if (!start?.screenshot) throw new Error(`make-compare-set: ${fromSnapshotId}'s start state has no screenshot`);
  const shotFile = join(root, fromSnapshotId, start.screenshot.path);
  const ext = start.screenshot.path.endsWith(".png") ? "png" : "webp";
  for (const m of CMP_MEMBERS) {
    const dir = ensurePrivateDir(join(root, m.snapshotId));
    ensurePrivateDir(join(dir, "screens"));
    const g = structuredClone(from);
    g.snapshot = {
      ...g.snapshot, id: m.snapshotId, target: CMP_TARGET, crawlSet: CMP_SET_ID,
      viewport: { name: m.name, width: m.width, height: m.height, class: m.name },
    };
    g.states = m.states.map((s) => {
      const path = `screens/${s.id}.${ext}`;
      if (!s.noScreenshot) cpSync(shotFile, join(dir, path));
      return {
        ...structuredClone(start), id: s.id, route: s.route, title: s.title, url: s.url, dialogs: s.dialogs, selectedTabs: s.selectedTabs,
        headings: [s.title], parent: null, via: null, depth: 0, explored: true, actionsCapped: 0, depthCapped: false,
        screenshot: s.noScreenshot ? null : { ...start.screenshot!, path },
      };
    });
    g.edges = [];
    const graphPath = join(dir, "graph.json");
    writeGraphJson(g, graphPath);
    writeFileSync(join(dir, "scores.json"), scoresJsonText(scoresOf(m, readFileSync(graphPath))));
  }
  const manifest: CrawlSetManifest = {
    setVersion: 1, id: CMP_SET_ID, target: CMP_TARGET, role: "signed-out", mode: "bounded", configPath: "configs/cmp.json",
    configHash: "0".repeat(64), createdAt: "2026-11-22T00:00:00.000Z", status: "complete", breakpoints: null,
    viewports: CMP_MEMBERS.map((m) => ({
      name: m.name, width: m.width, height: m.height, class: m.name, source: "preset" as const, isMobile: m.name !== "desktop", hasTouch: m.name !== "desktop",
    })),
    members: CMP_MEMBERS.map((m) => ({ viewportName: m.name, snapshotId: m.snapshotId, runDir: join(root, m.snapshotId), status: "complete" as const })),
  };
  ensurePrivateDir(setDir);
  writeFileSync(join(setDir, "set.json"), JSON.stringify(manifest, null, 2));
  return { setId: CMP_SET_ID, members: Object.fromEntries(CMP_MEMBERS.map((m) => [m.name, m.snapshotId])) };
}

const args = process.argv.slice(2);
// ui/ is CommonJS to tsx and Playwright (no "type": "module"), so the entry check is by file name.
if (process.argv[1] && /make-compare-set\.ts$/.test(process.argv[1])) {
  if (args[0] === "--quantiles") {
    const [runs, home, viewportClass, scope] = args.slice(1);
    if (!runs || !home || !viewportClass || (scope !== "fold" && scope !== "page")) {
      console.error("usage: make-compare-set.ts --quantiles <runsDir> <home> <class> <fold|page>");
      process.exit(2);
    }
    const api = createReadApi({ runsRoot: resolve(runs), home: resolve(home), curvesRepo: null });
    console.log(JSON.stringify(api.leafQuantiles(CMP_SET_ID, { viewportClass: viewportClass as ViewportClass, scope })));
  } else {
    const [runs, fromId] = args;
    if (!runs || !fromId) {
      console.error("usage: node --import tsx ui/e2e/fixtures/make-compare-set.ts <runsDir> <fromSnapshotId>");
      process.exit(2);
    }
    console.log(JSON.stringify(makeCompareSet(runs, fromId)));
  }
}
