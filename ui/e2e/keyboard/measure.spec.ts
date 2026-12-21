// a11y-keyboard-specs: keyboard assertions around the Measure write, on the two pages that show the
// Measure button: a stale snapshot's States table (C1 view states-table, "Re-measure") and set B's crawl
// set page (C1 view set, "Measure set"), at desktop-suite size, beside ui/e2e/measure.spec.ts, which is
// not edited. The test ids and the C8 rule are in ./keyboard.ts: all four on the set page; on the States
// table the three walk checks, since states-table keyboard.focus-after-action is the sort's run in
// keyboard/states-table.spec.ts, and the Re-measure write's focus is a plain assertion here.
// On the set page, set keyboard.focus-after-action is Cancel -> Run again only, and Measure set keeping
// focus is a plain test (review finding 3), so the expected Cancel failure cannot hide it.
// Spec: .pHive/epics/ui-quality-passes/specs/a11y-keyboard-specs.feature
//
// Focus after action, what this file does NOT test (review finding 6): on the set page, Run again after
// Cancel (pressed), Open job page, and a job that ends done or failed; on the stale States table, the
// sorts, the scope/Curves/Group-by Apply and the ColumnPicker (keyboard/states-table.spec.ts owns that
// view's focus-after-action run and tests one sort). Deleting set.keyboard.focus-after-action.json
// once Cancel keeps focus does not make the set page's focus-after-action clean.
//
// beforeAll copies set A's stale tablet member into a standalone snapshot KB_MEASURE_ID, as the sibling
// does with its own id, so nothing the other specs read changes. Jobs run on the stub CLI with the plan
// in ARIADNE_HOME/stub-measure.json ('done-simulated' runs nothing). afterAll ends every job this file
// started and removes the snapshot and the plan.
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import type { JobErrorCode } from "../../../src/jobs.ts";
import type { RunsSummary } from "../fixtures/make-runs";
import { E2E_HOME, E2E_RUNS, RUNS_SUMMARY } from "../env";
import { readJob, writeJob } from "../helpers";
import { checkFocusVisible, checkNoTrap, checkTabOrder, fail, focusLandsOn, KeyboardChecks, openPage, SHELL_CONTROLS, tabTo, type Expected } from "./keyboard";

const KB_MEASURE_ID = "measure-kb-stale-20261202T000000Z";
// The full States table (pass 2: the "All N states" view; the first view is the verdict and the busiest cards).
const STATES = `/snapshots/${KB_MEASURE_ID}/states?view=all`;
const PLAN = path.join(E2E_HOME, "stub-measure.json");
const started: string[] = [];

const runs = (): RunsSummary => JSON.parse(fs.readFileSync(RUNS_SUMMARY, "utf8")) as RunsSummary;
const setPage = (): string => `/sets/${runs().setB.id}`;
const plan = (p: { stepMs: number; outcome: "done-simulated" | JobErrorCode }): void => fs.writeFileSync(PLAN, JSON.stringify(p));

/** Copies set A's stale tablet member into a standalone snapshot KB_MEASURE_ID (graph and scores ids rewritten). */
function makeStaleSnapshot(): void {
  const src = path.join(E2E_RUNS, runs().setA.members.tablet);
  const dst = path.join(E2E_RUNS, KB_MEASURE_ID);
  fs.rmSync(dst, { recursive: true, force: true });
  fs.cpSync(src, dst, { recursive: true, filter: (f) => !/checkpoint\.json$/.test(f) });
  const graph = JSON.parse(fs.readFileSync(path.join(dst, "graph.json"), "utf8"));
  graph.snapshot = { ...graph.snapshot, id: KB_MEASURE_ID, crawlSet: null };
  fs.writeFileSync(path.join(dst, "graph.json"), JSON.stringify(graph));
  const scores = JSON.parse(fs.readFileSync(path.join(dst, "scores.json"), "utf8"));
  fs.writeFileSync(path.join(dst, "scores.json"), JSON.stringify({ ...scores, snapshotId: KB_MEASURE_ID, crawlSet: null }, null, 2));
}

/** Ends every job this file started (the stub worker exits once its job reads 'cancelled'). */
function endJobs(): void {
  for (const id of started) {
    try {
      const j = readJob(id);
      if (j.state === "queued" || j.state === "running") writeJob({ ...j, state: "cancelled", finishedAt: new Date().toISOString() });
    } catch {
      // gone
    }
  }
}

/** Presses Enter on the focused Measure button and records the job it started. */
async function pressMeasure(page: Page): Promise<void> {
  const [res] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/api/measure") && r.request().method() === "POST"),
    page.keyboard.press("Enter"),
  ]);
  const body = (await res.json()) as { ok?: boolean; jobId?: string };
  if (!body.ok || typeof body.jobId !== "string") throw new Error(`/api/measure answered ${res.status()} ${JSON.stringify(body)}`);
  started.push(body.jobId);
}

const badge = (page: Page) => page.locator("[data-measure-progress] .badge").first();

test.beforeAll(() => {
  makeStaleSnapshot();
});

test.afterAll(() => {
  endJobs();
  fs.rmSync(PLAN, { force: true });
  fs.rmSync(path.join(E2E_RUNS, KB_MEASURE_ID), { recursive: true, force: true });
});

/** The controls of the stale snapshot's States table, no job yet, in document order (one entry per Tab stop). */
const STATES_CONTROLS: Expected[] = [
  ...SHELL_CONTROLS,
  'link "Back to Sets"',
  'button "Re-measure"',
  'link "States"',
  'link "App overview"',
  'link "Graph"',
  // Pass 2: the view switch. This snapshot is in no set, so there are no member links. fix-round-2-judged:
  // View options is a closed disclosure at desktop, so its summary is the stop (the scope radios, Curves,
  // Group by route, Apply and Columns follow once it is open; keyboard/states-table.spec.ts walks them).
  'link "Busiest 5"',
  'link "All 5 states"',
  'summary "View options tablet · Above the fold · none (uncalibrated) · Overview"',
  // Pass 2: the export bar (CSV of this table, copy link). No set, so no Q1–Q5 legend.
  'button "Download CSV"',
  'button "Copy link"',
  'region "5 states · tablet · Above the fold"',
  'button "Route, sort ascending"',
  'button "Title, sort ascending"',
  'button "controls, sort ascending"',
  'button "actions, sort ascending"',
  'button "inputs, sort ascending"',
  'button "links, sort ascending"',
  'button "landmarks, sort ascending"',
  'button "clusters, sort ascending"',
  'button "Items, sort ascending"',
  'button "Groupings, sort ascending"',
  'button "Levels, sort ascending"',
  'button "Connectivity, sort ascending"',
  'button "Complexity, sort ascending"',
  'link "/"',
  'link "/pricing"',
  'link "/about"',
  'link "/"',
  'link "/"',
];
/** The controls of set B's page, no job yet, in document order (one entry per Tab stop). */
const SET_CONTROLS: Expected[] = [
  ...SHELL_CONTROLS,
  'link "Back to Sets"',
  'button "Measure set"',
  // Pass 2: the meta line under the title (mode with its explainer, created, id, breakpoints).
  'summary "What is mode?"',
  'link "Members"',
  'link "Features"',
  'link "Flows"',
  'link "Suggestions"',
  'link "Quality"',
  'link "Priorities of fixture"',
  // Pass 2: the verdict's links replaced the attention strip: set B's suggestions item links to its
  // Suggestions tab (its unfinished and not-measured items act through the buttons above), then Copy link.
  'link "Review · suggested flows"',
  'button "Copy link"',
  /^region "Members of crawl set fixture · signed-out, created \d{4}-\d\d-\d\d \d\d:\d\d UTC"$/,
  'link "States of desktop"',
  'link "App overview of desktop"',
  'link "Graph of desktop"',
];

const kb = new KeyboardChecks("measure");

test(...kb.check("states-table", "keyboard.tab-order", "Tab from the top of the stale table reaches every control in document order, each activated by Enter or Space", (page) =>
  checkTabOrder(page, STATES, STATES_CONTROLS)));

test(...kb.check("states-table", "keyboard.focus-visible", "every control Tab reaches on the stale table shows an outline", (page) => checkFocusVisible(page, STATES)));

test(...kb.check("states-table", "keyboard.no-trap", "Tab past the last control and Shift+Tab before the first leave the stale table's content and come back", (page) =>
  checkNoTrap(page, STATES)));

// Not a C8 run: states-table keyboard.focus-after-action belongs to keyboard/states-table.spec.ts (the
// sort), and one known-failure file cannot expect the sort to fail while this write holds. A failure here
// fails the run.
test("states-table Re-measure (plain assertion): after Re-measure by Enter, focus stays on the Re-measure button while the job runs and after the refresh it ends with", async ({ page }) => {
  test.setTimeout(90_000);
  plan({ stepMs: 1500, outcome: "done-simulated" });
  await openPage(page, STATES);
  const button = { selector: "button[data-measure-button]" };
  await tabTo(page, button);
  await pressMeasure(page);
  const problems: string[] = [];
  await badge(page).waitFor();
  const queued = await focusLandsOn(page, button, "once the job is shown", 1000);
  if (queued) problems.push(queued);
  await page.locator("[data-measure-progress]").getByText("The table has been refreshed.").waitFor({ timeout: 30_000 });
  await page.waitForLoadState("networkidle");
  const done = await focusLandsOn(page, button, "after the job ended and the table refreshed");
  if (done) problems.push(done);
  expect(problems, "focus after Re-measure on the States table").toEqual([]);
});

test(...kb.check("set", "keyboard.tab-order", "Tab from the top of set B's page reaches every control in document order, each activated by Enter or Space", (page) =>
  checkTabOrder(page, setPage(), SET_CONTROLS)));

test(...kb.check("set", "keyboard.focus-visible", "every control Tab reaches on set B's page shows an outline", (page) => checkFocusVisible(page, setPage())));

test(...kb.check("set", "keyboard.no-trap", "Tab past the last control and Shift+Tab before the first leave set B's page content and come back", (page) =>
  checkNoTrap(page, setPage())));

// Not a C8 run (review finding 3): set keyboard.focus-after-action is Cancel's (it holds since
// integration-fixes-6), so Measure set keeping focus is asserted here on its own; a failure here fails the run.
test("set Measure set (plain assertion): after Measure set by Enter, focus stays on the Measure set button once the job is shown", async ({ page }) => {
  test.setTimeout(90_000);
  plan({ stepMs: 60_000, outcome: "internal" });
  await openPage(page, setPage());
  const button = { selector: "button[data-measure-button]" };
  await tabTo(page, button);
  await pressMeasure(page);
  await badge(page).waitFor();
  const queued = await focusLandsOn(page, button, "once the job is shown", 1000);
  // End the job through the app's own Cancel (by mouse, as ui/e2e/measure.spec.ts does: Cancel's focus
  // is the C8 run below), so the next test can start a job on set B (/api/measure refuses a second one).
  await page.locator("[data-measure-progress] .job-actions button", { hasText: "Cancel" }).click();
  await page.locator("[data-measure-progress] .badge", { hasText: "Cancelled" }).waitFor({ timeout: 30_000 });
  expect(queued, "focus after Measure set on the crawl set page").toBeNull();
});

test(...kb.check("set", "keyboard.focus-after-action", "after Cancel by Enter on the running Measure set job, focus is on Run again", async (page) => {
  plan({ stepMs: 60_000, outcome: "internal" });
  await openPage(page, setPage());
  // Start the job to have a Cancel button; Measure set's own focus is the plain test above.
  await tabTo(page, { selector: "button[data-measure-button]" });
  await pressMeasure(page);
  await badge(page).waitFor();
  await tabTo(page, { selector: "[data-measure-progress] .job-actions button", text: "Cancel" }, 10);
  await page.keyboard.press("Enter");
  await page.locator("[data-measure-progress] .badge", { hasText: "Cancelled" }).waitFor({ timeout: 30_000 });
  const after = await focusLandsOn(page, { selector: "[data-measure-progress] .job-actions button", text: "Run again" }, "after Cancel");
  fail("focus after Cancel on the crawl set page", after ? [after] : []);
}, { timeout: 90_000 }));

kb.verifyFiles();
