// Playwright global setup: regenerates the e2e runs root once per run. It wipes the `runs` folder
// of its own slot's root and no other (E2E_RUNS from env.ts: $TMPDIR/ariadne-ui-e2e/runs in slot 1,
// $TMPDIR/ariadne-ui-e2e-<k>/runs in slot k) and runs ui/e2e/fixtures/make-runs.ts with
// `node --import tsx` from the repo root, which crawls the fixture app as two crawl sets (maxStates 5):
// set A at desktop, tablet and mobile, measured, with tablet's graph.json rewritten afterwards, and set
// B with desktop crawled and mobile pending; then it writes the synthetic xss-fixture snapshot. The production standalone server reads that root from
// ARIADNE_RUNS (playwright.config.ts); the read library caches nothing, so the order in which
// Playwright starts the server and runs this setup does not matter.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { E2E_RUNS, RUNS_SUMMARY } from "./env";

const REPO = path.resolve(__dirname, "..", "..");

export default function globalSetup(): void {
  fs.rmSync(E2E_RUNS, { recursive: true, force: true });
  const r = spawnSync(process.execPath, ["--import", "tsx", "ui/e2e/fixtures/make-runs.ts", E2E_RUNS], {
    cwd: REPO,
    env: { ...process.env, ARIADNE_RUNS: E2E_RUNS },
    encoding: "utf8",
    timeout: 900_000,
  });
  if (r.status !== 0) {
    throw new Error(`make-runs.ts failed (exit ${r.status ?? r.signal ?? r.error?.message}):\n${r.stderr}`);
  }
  const summary = r.stdout.trim().split("\n").pop() ?? "";
  JSON.parse(summary); // fails the run on anything but make-runs' JSON line
  fs.writeFileSync(RUNS_SUMMARY, summary);
}
