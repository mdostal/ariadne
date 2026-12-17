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
//   node --import tsx ui/e2e/fixtures/make-runs.ts --set-c <runsDir> <fromSnapshotId>
//
// 4. Set C (ui-viewport-switcher, ./set-c.ts): a synthetic desktop/tablet/mobile set for the viewport
//    switcher, written with writeGraphJson plus set.json. Every state is a copy of <fromSnapshotId>'s
//    start state (its controls and its screenshot file, copied per state) with set C's id, route,
//    title, dialogs, tabs and URL. Not measured, so sameRoute computes the index from the graphs.
//    ui/e2e/viewport-switcher.spec.ts runs this mode in beforeAll and removes the set in afterAll.
//
// ui/e2e/global-setup.ts runs the default mode once per e2e run. No network beyond loopback: the fixture app
// serves every page, and the crawl's safety rules abort the one outbound link.
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
import { SET_C_ID, SET_C_MEMBERS, SET_C_TARGET } from "./set-c.ts";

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
    // Every crawl writes features.json when it ends (crawl-mode-flows). These sets stand for snapshots
    // without a feature inventory (the App overview's empty state), so the derived file is removed
    // before measuring, as it was before crawls wrote it.
    for (const m of setA.members) if (m.snapshotId) rmSync(join(root, m.snapshotId, "features.json"), { force: true });
    measureSet({ root, setId: setA.id });
    const tablet = setA.members.find((m) => m.viewportName === "tablet")?.snapshotId;
    if (!tablet) throw new Error("make-runs: set A has no tablet member");
    const tabletGraph = join(root, tablet, "graph.json");
    const before = readFileSync(tabletGraph, "utf8");
    writeFileSync(tabletGraph, `${JSON.stringify(JSON.parse(before))}\n`);

    // Set B: desktop only; mobile stays pending.
    const setB = await runCrawlSet({ ...base, viewports: ["desktop", "mobile"], member: "desktop" });
    if (setB.status !== "unfinished") throw new Error(`make-runs: set B ended ${setB.status}`);
    for (const m of setB.members) if (m.snapshotId) rmSync(join(root, m.snapshotId, "features.json"), { force: true });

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

/** Writes set C (./set-c.ts) under `runsDir`, every state cloned from `fromSnapshotId`'s start state. */
export function makeSetC(runsDir: string, fromSnapshotId: string): { setId: string; members: Record<string, string> } {
  const root = resolve(runsDir);
  const setDir = join(root, "sets", SET_C_ID);
  if (existsSync(setDir)) throw new Error(`make-runs: ${setDir} exists`);
  const from = JSON.parse(readFileSync(join(root, fromSnapshotId, "graph.json"), "utf8")) as Graph;
  const start = from.states.find((s) => s.parent === null) ?? from.states[0];
  if (!start?.screenshot) throw new Error(`make-runs: ${fromSnapshotId}'s start state has no screenshot`);
  const shotFile = join(root, fromSnapshotId, start.screenshot.path);
  const ext = start.screenshot.path.endsWith(".png") ? "png" : "webp";
  for (const m of SET_C_MEMBERS) {
    const dir = ensurePrivateDir(join(root, m.snapshotId));
    ensurePrivateDir(join(dir, "screens"));
    const g = structuredClone(from);
    g.snapshot = {
      ...g.snapshot, id: m.snapshotId, target: SET_C_TARGET, crawlSet: SET_C_ID,
      viewport: { name: m.name, width: m.width, height: m.height, class: m.name },
    };
    g.states = m.states.map((s) => {
      const path = `screens/${s.id}.${ext}`;
      cpSync(shotFile, join(dir, path));
      return {
        ...structuredClone(start), id: s.id, route: s.route, title: s.title, url: s.url, dialogs: s.dialogs, selectedTabs: s.selectedTabs,
        headings: [s.title], parent: null, via: null, depth: 0, screenshot: { ...start.screenshot!, path },
      };
    });
    g.edges = [];
    writeGraphJson(g, join(dir, "graph.json"));
  }
  const manifest: CrawlSetManifest = {
    setVersion: 1, id: SET_C_ID, target: SET_C_TARGET, role: "signed-out", mode: "bounded", configPath: "configs/switch.json",
    configHash: "0".repeat(64), createdAt: "2026-11-20T00:00:00.000Z", status: "complete", breakpoints: null,
    viewports: SET_C_MEMBERS.map((m) => ({
      name: m.name, width: m.width, height: m.height, class: m.name, source: "preset" as const, isMobile: m.name !== "desktop", hasTouch: m.name !== "desktop",
    })),
    members: SET_C_MEMBERS.map((m) => ({ viewportName: m.name, snapshotId: m.snapshotId, runDir: join(root, m.snapshotId), status: "complete" as const })),
  };
  ensurePrivateDir(setDir);
  writeFileSync(join(setDir, "set.json"), JSON.stringify(manifest, null, 2));
  return { setId: SET_C_ID, members: Object.fromEntries(SET_C_MEMBERS.map((m) => [m.name, m.snapshotId])) };
}

const runsArg = process.argv[2];
// ui/ is CommonJS to tsx and Playwright (no "type": "module"), so the entry check is by file name.
if (process.argv[1] && /make-runs\.ts$/.test(process.argv[1]) && runsArg === "--set-c") {
  const [dir, fromId] = process.argv.slice(3);
  if (!dir || !fromId) {
    console.error("usage: node --import tsx ui/e2e/fixtures/make-runs.ts --set-c <runsDir> <fromSnapshotId>");
    process.exit(2);
  }
  console.log(JSON.stringify(makeSetC(dir, fromId)));
} else if (process.argv[1] && /make-runs\.ts$/.test(process.argv[1])) {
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
