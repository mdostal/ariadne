// The e2e data generator: real snapshot data for the UI's production-build e2e.
//
//   node --import tsx ui/e2e/fixtures/make-runs.ts <runsDir>      (from the repo root, through scripts/env.sh)
//
// 1. Set A (ui-crawl-sets-list): crawls the fixture app (test/fixtures/server.ts, on 127.0.0.1 only)
//    as one crawl set at desktop, tablet and mobile with maxStates 5 into <runsDir>, which must be
//    empty or missing; measures the set (scores.json per member, sets/<id>/scores-set.json); then
//    rewrites tablet's graph.json bytes (same graph, other bytes), so tablet's scores read
//    "graph changed" and set A carries "Stale scores".
// 2. Set B: a second set at desktop and mobile that runs member desktop only, so mobile stays
//    pending and the set is 'unfinished'. It is not measured ("Not measured").
// 3. SEC MOD-1: writes one synthetic snapshot (target "xss-fixture", ./hostile.ts) beside them with
//    writeGraphJson, holding the hostile state and edge. It belongs to no set ("Other snapshots").
//    The crawled snapshots and their counts are untouched.
// Prints one JSON line: { fixture: { id, states }, xss: { id }, setA: {...}, setB: {...} }, where
// `fixture` is set A's desktop member.
//
// ui/e2e/global-setup.ts runs it once per e2e run. No network beyond loopback: the fixture app
// serves every page, and the crawl's safety rules abort the one outbound link.
import { cpSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { buildConfig } from "../../../src/config.ts";
import type { CrawlSetManifest } from "../../../src/crawl/crawl-set-types.ts";
import { runCrawlSet } from "../../../src/crawl/crawl-set.ts";
import { measureSet } from "../../../src/measure/index.ts";
import type { Graph } from "../../../src/model.ts";
import { ensurePrivateDir } from "../../../src/paths.ts";
import { writeGraphJson } from "../../../src/store.ts";
import { startFixture } from "../../../test/fixtures/server.ts";
import { hostileGraph, XSS_SNAPSHOT_ID } from "./hostile.ts";

export const FIXTURE_MAX_STATES = 5;

export interface RunsSummary {
  /** Set A's desktop member (the crawled snapshot the older specs use). */
  fixture: { id: string; states: number };
  xss: { id: string };
  /** Set A: desktop, tablet, mobile, all crawled and measured; tablet's graph.json rewritten after measure. */
  setA: { id: string; members: Record<string, string> };
  /** Set B: desktop crawled, mobile pending, not measured. */
  setB: { id: string; members: Record<string, string | null> };
}

function membersOf(m: CrawlSetManifest): Record<string, string | null> {
  return Object.fromEntries(m.members.map((x) => [x.viewportName, x.snapshotId]));
}

export async function makeRuns(runsDir: string): Promise<RunsSummary> {
  const root = resolve(runsDir);
  if (existsSync(root) && readdirSync(root).length > 0) throw new Error(`make-runs: ${root} is not empty`);
  ensurePrivateDir(root);
  const fx = await startFixture();
  try {
    const config = buildConfig({
      target: "fixture",
      startUrl: fx.url,
      budget: { maxStates: FIXTURE_MAX_STATES, maxDepth: 4, timeLimitSec: 120, perRouteCap: 6, maxActionsPerState: 40, maxSelectOptions: 2 },
      politeness: { actionDelayMs: 250, settleTimeoutMs: 1500, navigationTimeoutMs: 10000, maxLoadAvg: 0, loadWaitSec: 1 },
      outDir: root,
    });
    const base = { config, mode: "bounded" as const, flowsFirst: false, resumeSetId: null, sessionLimitSec: null, totals: { states: null, timeSec: null }, log: () => {} };

    // Set A: three members, measured, then tablet's graph.json bytes change.
    const desktop: { graph: Graph | null; dir: string | null } = { graph: null, dir: null };
    const setA = await runCrawlSet({
      ...base, viewports: ["desktop", "tablet", "mobile"], member: null,
      onMemberDone: (m, result) => {
        if (m.viewportName === "desktop") Object.assign(desktop, { graph: result.graph, dir: result.runDir });
      },
    });
    if (setA.status !== "complete") throw new Error(`make-runs: set A ended ${setA.status}`);
    measureSet({ root, setId: setA.id });
    const tablet = setA.members.find((m) => m.viewportName === "tablet")?.snapshotId;
    if (!tablet) throw new Error("make-runs: set A has no tablet member");
    const tabletGraph = join(root, tablet, "graph.json");
    const before = readFileSync(tabletGraph, "utf8");
    writeFileSync(tabletGraph, `${JSON.stringify(JSON.parse(before))}\n`);

    // Set B: desktop only; mobile stays pending.
    const setB = await runCrawlSet({ ...base, viewports: ["desktop", "mobile"], member: "desktop" });
    if (setB.status !== "unfinished") throw new Error(`make-runs: set B ended ${setB.status}`);

    const { graph, dir: desktopDir } = desktop;
    if (!graph || !desktopDir) throw new Error("make-runs: set A's desktop member did not finish");
    const xss = hostileGraph(graph);
    const xssDir = ensurePrivateDir(join(root, XSS_SNAPSHOT_ID));
    if (existsSync(join(desktopDir, "screens"))) {
      cpSync(join(desktopDir, "screens"), join(xssDir, "screens"), { recursive: true });
      ensurePrivateDir(join(xssDir, "screens"));
    }
    writeGraphJson(xss, join(xssDir, "graph.json"));
    return {
      fixture: { id: graph.snapshot.id, states: graph.states.length },
      xss: { id: XSS_SNAPSHOT_ID },
      setA: { id: setA.id, members: membersOf(setA) as Record<string, string> },
      setB: { id: setB.id, members: membersOf(setB) },
    };
  } finally {
    await fx.close();
  }
}

const runsArg = process.argv[2];
// ui/ is CommonJS to tsx and Playwright (no "type": "module"), so the entry check is by file name.
if (process.argv[1] && /make-runs\.ts$/.test(process.argv[1])) {
  if (!runsArg) {
    console.error("usage: node --import tsx ui/e2e/fixtures/make-runs.ts <runsDir>");
    process.exit(2);
  }
  makeRuns(runsArg).then(
    (r) => console.log(JSON.stringify(r)),
    (e: unknown) => {
      console.error(`make-runs: ${e instanceof Error ? e.stack : String(e)}`);
      process.exit(1);
    },
  );
}
