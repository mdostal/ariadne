// The e2e data generator: real snapshot data for the UI's production-build e2e.
//
//   node --import tsx ui/e2e/fixtures/make-runs.ts <runsDir>      (from the repo root, through scripts/env.sh)
//
// 1. Crawls the fixture app (test/fixtures/server.ts, on 127.0.0.1 only) at desktop with maxStates 5
//    into <runsDir>, which must be empty or missing. ui-crawl-sets-list extends this to a 3-viewport set.
// 2. SEC MOD-1: writes one synthetic snapshot (target "xss-fixture", ./hostile.ts) beside it with
//    writeGraphJson, holding the hostile state and edge. The crawled snapshot and its counts are untouched.
// Prints one JSON line: { fixture: { id, states }, xss: { id } }.
//
// ui/e2e/global-setup.ts runs it once per e2e run. No network beyond loopback: the fixture app
// serves every page, and the crawl's safety rules abort the one outbound link.
import { cpSync, existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { buildConfig } from "../../../src/config.ts";
import { crawl } from "../../../src/crawler.ts";
import { ensurePrivateDir } from "../../../src/paths.ts";
import { writeGraphJson } from "../../../src/store.ts";
import { startFixture } from "../../../test/fixtures/server.ts";
import { hostileGraph, XSS_SNAPSHOT_ID } from "./hostile.ts";

export const FIXTURE_MAX_STATES = 5;

export async function makeRuns(runsDir: string): Promise<{ fixture: { id: string; states: number }; xss: { id: string } }> {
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
    const { graph, runDir } = await crawl({ config, viewport: "desktop", log: () => {} });

    const xss = hostileGraph(graph);
    const xssDir = ensurePrivateDir(join(root, XSS_SNAPSHOT_ID));
    if (existsSync(join(runDir, "screens"))) {
      cpSync(join(runDir, "screens"), join(xssDir, "screens"), { recursive: true });
      ensurePrivateDir(join(xssDir, "screens"));
    }
    writeGraphJson(xss, join(xssDir, "graph.json"));
    return { fixture: { id: graph.snapshot.id, states: graph.states.length }, xss: { id: XSS_SNAPSHOT_ID } };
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
