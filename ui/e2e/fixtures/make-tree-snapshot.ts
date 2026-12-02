// The Metric tree panel's e2e fixture (./tree-snapshot.ts), two modes, from the repo root:
//
//   node --import tsx ui/e2e/fixtures/make-tree-snapshot.ts <runsDir>
//     Writes <runsDir>/<TREE_SNAPSHOT_ID>/graph.json and a fresh scores.json: graphHash,
//     measureConfigHash, measureVersion and registryVersion match what the read library checks, so
//     the scores are not stale. Every registered state leaf is present at its scopes.
//
//   node --import tsx ui/e2e/fixtures/make-tree-snapshot.ts --scores <runsDir> <home> <curvesRepo> <snapshotId> <curves>
//     Prints, as one JSON line, what loadScores returns for every state and scope of the snapshot
//     (through createReadApi over the given roots, the same read library the UI server uses), with
//     familiesCounted and leavesCounted: the node-side half of the panel's value-parity check.
//
// ui/e2e/metric-tree.spec.ts runs both; afterAll removes the snapshot.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { REGISTRY } from "../../../src/measure/leaves/registry.ts";
import {
  MEASURE_VERSION, measureConfigHash, resolvedMeasureConfig, SCORES_VERSION, scoresJsonText, type LeafValue, type ScoresFile,
} from "../../../src/measure/scores.ts";
import type { Graph } from "../../../src/model.ts";
import { createReadApi, familiesCounted, leavesCounted } from "../../../src/read/index.ts";
import { sampleGraph } from "../../../test/helpers.ts";
import { RAW_ERROR, TREE_SNAPSHOT_ID, TREE_STATES, type TreeCoverage, type TreeRaw, type TreeState } from "./tree-snapshot.ts";

const TARGET = "tree";
const VIEWPORT = { name: "desktop", width: 1440, height: 900, class: "desktop" as const };

function leafValue(raw: TreeRaw, coverage: TreeCoverage | null): LeafValue {
  if (raw === "n/a") return { value: null, status: "n/a", coverage, error: null };
  if (raw === "failed") return { value: null, status: "failed", coverage, error: RAW_ERROR };
  return { value: raw, status: "ok", coverage, error: null };
}

function graphOf(states: TreeState[]): Graph {
  const g = sampleGraph();
  const base = g.states[0];
  g.snapshot = {
    ...g.snapshot, id: TREE_SNAPSHOT_ID, target: TARGET, role: "signed-out", crawlSet: null, startUrl: "http://127.0.0.1/", viewport: VIEWPORT,
  };
  g.states = states.map((s, i) => ({
    ...base, id: s.id, route: s.route, title: s.title, url: `http://127.0.0.1${i === 0 ? "/" : `/t${i}`}`, parent: null, via: null, depth: 0,
    explored: true, actionsCapped: 0, depthCapped: false,
  }));
  g.edges = [];
  return g;
}

function scoresOf(states: TreeState[], graphBytes: Buffer): ScoresFile {
  const stateLeaves = REGISTRY.leaves.filter((d) => d.level === "state");
  return {
    scoresVersion: SCORES_VERSION, snapshotId: TREE_SNAPSHOT_ID, crawlSet: null, viewportClass: VIEWPORT.class,
    graphHash: createHash("sha256").update(graphBytes).digest("hex"),
    measureConfigHash: measureConfigHash(resolvedMeasureConfig(TARGET)), measureConfig: resolvedMeasureConfig(TARGET),
    measureVersion: MEASURE_VERSION, registryVersion: REGISTRY.registryVersion, measuredAt: "2026-11-22T00:00:00.000Z",
    states: Object.fromEntries(states.map((s) => {
      const leaves: ScoresFile["states"][string]["leaves"] = {};
      for (const d of stateLeaves) {
        const byScope: Partial<Record<"fold" | "page" | "whole", LeafValue>> = {};
        for (const scope of d.scopes) {
          if (scope === "whole") {
            const [raw, coverage] = s.whole[d.id] ?? [1, "complete"];
            byScope.whole = leafValue(raw, coverage);
          } else {
            const set = s.values[d.id];
            byScope[scope] = leafValue(set ? set[scope === "fold" ? 0 : 1] : scope === "fold" ? 2 : 3, null);
          }
        }
        leaves[d.id] = byScope;
      }
      for (const id of s.extra) (leaves as Record<string, Partial<Record<"fold" | "page", LeafValue>>>)[id] = { fold: leafValue(1, null), page: leafValue(1, null) };
      return [s.id, { route: s.route, title: s.title, coverage: "complete" as const, leaves }];
    })),
    flows: {},
    app: { leaves: {}, completenessByFeature: {} },
  };
}

export function makeTreeSnapshot(runsDir: string): { id: string; states: string[] } {
  const dir = join(resolve(runsDir), TREE_SNAPSHOT_ID);
  if (existsSync(dir)) throw new Error(`make-tree-snapshot: ${dir} exists`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const graphText = JSON.stringify(graphOf(TREE_STATES), null, 2);
  writeFileSync(join(dir, "graph.json"), graphText);
  writeFileSync(join(dir, "scores.json"), scoresJsonText(scoresOf(TREE_STATES, Buffer.from(graphText))));
  return { id: TREE_SNAPSHOT_ID, states: TREE_STATES.map((s) => s.id) };
}

/** What the panel must show for one subject, from the read library (no UI code involved). */
export interface ParitySubject {
  complexity: number | null;
  families: { k: number; n: number };
  excluded: { family: string; reason: string }[];
  family: {
    family: string; score: number | null; reason: string | null; leaves: { k: number; n: number }; excludedLeaves: string[];
    leafRows: {
      id: string; scope: string; status: string; value: number | null; score: number | null; calibration: string;
      anchor: { curve: string; simple: number; typical: number } | null;
      /** From the leaf registry; null for a leaf the registry does not know. */
      unit: string | null; informational: boolean;
    }[];
  }[];
}

function unitOf(qualified: string): { unit: string | null; informational: boolean } {
  const at = qualified.lastIndexOf("@");
  const def = REGISTRY.leaves.find((d) => d.id === qualified.slice(0, at) && d.level === qualified.slice(at + 1));
  return { unit: def?.unit ?? null, informational: def?.informational ?? false };
}

export function parityScores(runsDir: string, home: string, curvesRepo: string, id: string, curves: string): Record<string, { fold: ParitySubject; page: ParitySubject }> {
  const api = createReadApi({ runsRoot: resolve(runsDir), home: resolve(home), curvesRepo: resolve(curvesRepo) });
  const scored = api.loadScores(id, { curves });
  const subject = (s: (typeof scored.states)[string]["fold"]): ParitySubject => ({
    complexity: s.complexity,
    families: familiesCounted(s),
    excluded: s.excluded.map((e) => ({ family: e.family, reason: e.reason })),
    family: s.families.map((f) => ({
      family: f.family, score: f.score, reason: f.reason, leaves: leavesCounted(f), excludedLeaves: [...f.excludedLeaves],
      leafRows: f.leaves.map((l) => ({
        id: l.id, scope: l.scope, status: l.raw.status, value: l.raw.value, score: l.score, calibration: l.calibration,
        anchor: l.anchor ? { curve: l.anchor.curve, simple: l.anchor.simple, typical: l.anchor.typical } : null,
        ...unitOf(l.id),
      })),
    })),
  });
  return Object.fromEntries(Object.entries(scored.states).map(([sid, s]) => [sid, { fold: subject(s.fold), page: subject(s.page) }]));
}

const args = process.argv.slice(2);
// ui/ is CommonJS to tsx and Playwright (no "type": "module"), so the entry check is by file name.
if (process.argv[1] && /make-tree-snapshot\.ts$/.test(process.argv[1])) {
  if (args[0] === "--scores" && args.length === 6) {
    const [, runs, home, repo, id, curves] = args;
    console.log(JSON.stringify(parityScores(runs, home, repo, id, curves)));
  } else if (args.length === 1 && args[0] !== "--scores") {
    console.log(JSON.stringify(makeTreeSnapshot(args[0])));
  } else {
    console.error("usage: make-tree-snapshot.ts <runsDir> | --scores <runsDir> <home> <curvesRepo> <snapshotId> <curves>");
    process.exit(2);
  }
}
