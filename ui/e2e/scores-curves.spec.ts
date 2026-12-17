// metric-tree-rollup (fix-loop 1): listCurves() and loadScores() inside the production standalone
// server, with the repo curves source supplied at run time through ARIADNE_CURVES_REPO, and with it
// absent (fail closed: no repo source, no error page).
// Spec: .pHive/epics/ui-complexity-scoring/specs/metric-tree-rollup.feature ("repo curves source").
//
// The main e2e server gets ARIADNE_CURVES_REPO = test/fixtures/curves (playwright.config.ts). A second
// standalone server on NO_REPO_CURVES_PORT runs without it. Both read the same E2E_HOME and E2E_RUNS.
// This file runs after read-bridge.spec.ts (alphabetical order, one worker) and removes what it adds.
// ui-crawl-sets-list moved the Scores and curves lines from '/' to /snapshots/<id>/states (homeOf);
// ui-states-table turned the curves line into the States table's curves selector, and a curves version
// that cannot be read now falls back to uncalibrated values with a notice instead of "unavailable".
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { E2E_CURVES_REPO, E2E_HOME, E2E_RUNS, NO_REPO_CURVES_PORT, RUNS_SUMMARY, STUB_BIN, STUB_LOG } from "./env";
import { axe } from "./helpers";

const UI = path.resolve(__dirname, "..");
const REPO = path.dirname(UI);
const SERVER = path.join(UI, ".next", "standalone", "ui", "server.js");
const TEST_CURVES = "scoring-curves@0-test";
/** A measured copy of the crawled fixture snapshot. */
const MEASURED = "scores-e2e";
const MEASURED_DIR = path.join(E2E_RUNS, MEASURED);
const CURRENT = path.join(E2E_HOME, "curves", "current.json");

test.describe.configure({ mode: "serial" });

let noRepo: ChildProcess | null = null;

test.beforeAll(() => {
  const { fixture } = JSON.parse(fs.readFileSync(RUNS_SUMMARY, "utf8")) as { fixture: { id: string } };
  fs.rmSync(MEASURED_DIR, { recursive: true, force: true });
  fs.mkdirSync(MEASURED_DIR, { recursive: true });
  fs.copyFileSync(path.join(E2E_RUNS, fixture.id, "graph.json"), path.join(MEASURED_DIR, "graph.json"));
  // The real `ariadne measure` (not the stub): scores.json with raw values only.
  const r = spawnSync(process.execPath, [path.join(REPO, "bin", "ariadne.js"), "measure", MEASURED_DIR, "--json"], {
    cwd: REPO, encoding: "utf8", timeout: 120_000, env: { ...process.env, ARIADNE_HOME: E2E_HOME, ARIADNE_RUNS: E2E_RUNS },
  });
  expect(r.status, `${r.stdout}${r.stderr}`).toBe(0);
  expect(fs.existsSync(path.join(MEASURED_DIR, "scores.json"))).toBe(true);
  fs.rmSync(CURRENT, { force: true });
});

test.afterAll(() => {
  noRepo?.kill("SIGTERM");
  fs.rmSync(MEASURED_DIR, { recursive: true, force: true });
  fs.rmSync(CURRENT, { force: true });
});

function setCurrent(name: string): void {
  fs.mkdirSync(path.dirname(CURRENT), { recursive: true, mode: 0o700 });
  fs.writeFileSync(CURRENT, JSON.stringify({ current: name, history: [{ name, acceptedAt: "2026-11-21T00:00:00Z", acceptedBy: "e2e" }] }));
}

/**
 * The Scores status and the curves selector's options of the measured copy. They lived on '/' until
 * ui-crawl-sets-list made '/' the crawl sets list; they now sit on the snapshot's States table (pass 2:
 * its full table, ?view=all, where the curves selector is). `curves` is the options' labels joined with
 * ", ", the form the old curves line had.
 */
async function homeOf(page: Page, base = ""): Promise<{ curves: string; scores: string }> {
  const res = await page.goto(`${base}/snapshots/${MEASURED}/states?view=all`);
  expect(res?.status()).toBe(200);
  await expect(page.locator("[data-scores]")).toHaveCount(1);
  const options = await page.locator("[data-curves-select] option").allTextContents();
  return {
    curves: `Scoring curves: ${options.join(", ")}`,
    scores: (await page.locator("[data-scores]").textContent()) ?? "",
  };
}

test("the server under test got ARIADNE_CURVES_REPO, an absolute path holding only the test curves", () => {
  expect(path.isAbsolute(E2E_CURVES_REPO)).toBe(true);
  expect(fs.readdirSync(E2E_CURVES_REPO)).toEqual([`${TEST_CURVES}.json`]);
});

test("with ARIADNE_CURVES_REPO: listCurves lists the repo-only test curves; loadScores is uncalibrated while no version is current", async ({ page }) => {
  expect(fs.existsSync(path.join(E2E_HOME, "curves", `${TEST_CURVES}.json`))).toBe(false);
  const { curves, scores } = await homeOf(page);
  expect(curves).toBe(`Scoring curves: ${TEST_CURVES}, none (uncalibrated)`);
  expect(scores).toBe("uncalibrated");
});

test("with ARIADNE_CURVES_REPO and the test curves current: loadScores grades with the repo-only version", async ({ page }) => {
  setCurrent(TEST_CURVES);
  const { curves, scores } = await homeOf(page);
  expect(curves).toBe(`Scoring curves: ${TEST_CURVES} (current), none (uncalibrated)`);
  expect(scores).toBe(TEST_CURVES);
  expect(await axe(page)).toEqual([]);
});

test("without ARIADNE_CURVES_REPO: no repo source, fail closed, no error page", async ({ page }) => {
  test.setTimeout(120_000);
  setCurrent(TEST_CURVES);   // points at a version only the repo source has
  const env: NodeJS.ProcessEnv = {
    ...process.env, HOSTNAME: "127.0.0.1", PORT: String(NO_REPO_CURVES_PORT), NEXT_TELEMETRY_DISABLED: "1",
    ARIADNE_HOME: E2E_HOME, ARIADNE_RUNS: E2E_RUNS, ARIADNE_BIN: STUB_BIN, ARIADNE_STUB_LOG: STUB_LOG,
  };
  delete env.ARIADNE_CURVES_REPO;
  delete env.HOST;
  noRepo = spawn(process.execPath, [SERVER], { env, stdio: "ignore", shell: false });
  const base = `http://127.0.0.1:${NO_REPO_CURVES_PORT}`;
  await expect.poll(async () => {
    try {
      return (await fetch(`${base}/`)).status;
    } catch {
      return 0;
    }
  }, { timeout: 60_000 }).toBe(200);
  const { curves, scores } = await homeOf(page, base);
  expect(curves).toBe("Scoring curves: none (uncalibrated)");
  // 'current' names a version no source has here: not-found inside loadScores; the table falls back to
  // no curves and says so, and never shows an error page.
  expect(scores).toBe("uncalibrated (curves unavailable)");
  await expect(page.locator("[data-curves-failed]")).toBeVisible();
  // With no version current, the same server grades nothing and fails nothing.
  fs.rmSync(CURRENT, { force: true });
  expect((await homeOf(page, base)).scores).toBe("uncalibrated");
});
