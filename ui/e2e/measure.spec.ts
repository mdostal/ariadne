// ui-measure-action: Measure / Re-measure on the States table and the crawl set page (G1 brief view
// 5b) on the production standalone build with the stub CLI. The guarded POST /api/measure, the pinned
// argv, the job walk through useJob/JobProgress (queued -> running -> done, then a refresh that clears
// the stale badge), cancel, every designed error state with no raw message, SEC MOD-7's 'running'
// refusals, axe in light and dark for every state, and no tracked-file writes.
// Spec: .pHive/epics/ui-complexity-scoring/specs/ui-measure-action.feature
//
// beforeAll copies set A's stale tablet member (graph.json rewritten after measure, make-runs.ts) into
// a standalone snapshot MEASURE_ID, so the real measure the stub runs on 'done' changes nothing the
// other specs read; afterAll removes it, the stub plan and every job this file started.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { underHostRoot } from "../../src/host-root.mjs";
import { expect, test, type Page } from "@playwright/test";
import type { JobErrorCode, JobStatus } from "../../src/jobs.ts";
import { ERROR_TEXT } from "../lib/job-messages";
import type { RunsSummary } from "./fixtures/make-runs";
import { E2E_HOME, E2E_PORT, E2E_RUNS, RUNS_SUMMARY } from "./env";
import { axe, jobStatus, newJobId, raw, readJob, stubCalls, writeJob } from "./helpers";

test.describe.configure({ mode: "serial" });

const REPO = path.resolve(__dirname, "..", "..");
const MEASURE_ID = "measure-e2e-stale-20261123T000000Z";
const STATES = `/snapshots/${MEASURE_ID}/states`;
const SELF = `http://127.0.0.1:${E2E_PORT}`;
const PLAN = path.join(E2E_HOME, "stub-measure.json");
const SCHEMES = ["light", "dark"] as const;

let gitBefore = "";
let violations = 0;
const started: string[] = [];

const gitStatus = (): string => spawnSync("git", ["status", "--porcelain"], { cwd: REPO, encoding: "utf8" }).stdout;
const runs = (): RunsSummary => JSON.parse(fs.readFileSync(RUNS_SUMMARY, "utf8")) as RunsSummary;
const plan = (p: { stepMs: number; outcome: "done" | JobErrorCode }): void => fs.writeFileSync(PLAN, JSON.stringify(p));

async function expectAxeClean(page: Page, what: string): Promise<void> {
  for (const colorScheme of SCHEMES) {
    await page.emulateMedia({ colorScheme });
    const v = await axe(page);
    violations += v.length;
    expect(v, `${what} (${colorScheme})`).toEqual([]);
  }
  await page.emulateMedia({ colorScheme: "light" });
}

/** Presses the Measure button and returns the /api/measure response body. */
async function press(page: Page, name: RegExp | string): Promise<{ status: number; body: { ok: boolean; jobId?: string; error?: { code: string } } }> {
  const [res] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/api/measure") && r.request().method() === "POST"),
    page.getByRole("button", { name, exact: typeof name === "string" }).click(),
  ]);
  const body = await res.json();
  if (typeof body.jobId === "string" && body.ok) started.push(body.jobId);
  return { status: res.status(), body };
}

const progress = (page: Page) => page.locator("[data-measure-progress]");
const badge = (page: Page) => progress(page).locator(".badge").first();

function post(body: string, headers: Record<string, string> = {}) {
  return raw({ method: "POST", path: "/api/measure", headers: { Origin: SELF, "Content-Type": "application/json", ...headers }, body });
}

/** Copies set A's stale tablet member into a standalone snapshot MEASURE_ID (graph and scores ids rewritten). */
function makeStaleSnapshot(): void {
  const src = path.join(E2E_RUNS, runs().setA.members.tablet);
  const dst = path.join(E2E_RUNS, MEASURE_ID);
  fs.rmSync(dst, { recursive: true, force: true });
  fs.cpSync(src, dst, { recursive: true, filter: (f) => !/checkpoint\.json$/.test(f) });
  const graph = JSON.parse(fs.readFileSync(path.join(dst, "graph.json"), "utf8"));
  graph.snapshot = { ...graph.snapshot, id: MEASURE_ID, crawlSet: null };
  fs.writeFileSync(path.join(dst, "graph.json"), JSON.stringify(graph));
  const scores = JSON.parse(fs.readFileSync(path.join(dst, "scores.json"), "utf8"));
  fs.writeFileSync(path.join(dst, "scores.json"), JSON.stringify({ ...scores, snapshotId: MEASURE_ID, crawlSet: null }, null, 2));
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

test.beforeAll(() => {
  gitBefore = gitStatus();
  makeStaleSnapshot();
});

test.afterAll(() => {
  endJobs();
  fs.rmSync(PLAN, { force: true });
  fs.rmSync(path.join(E2E_RUNS, MEASURE_ID), { recursive: true, force: true });
  console.log(`[metric] ui.axe_violations.measure_action = ${violations}`);
  // AC8: the e2e wrote no tracked file; every job file is under ARIADNE_HOME.
  expect(gitStatus()).toBe(gitBefore);
  expect(underHostRoot(E2E_HOME)).toBe(true);
});

test("AC1: Re-measure on a stale snapshot: POST -> {ok, jobId}, queued -> running -> done via useJob, refresh, badge gone", async ({ page }) => {
  test.setTimeout(120_000);
  plan({ stepMs: 2500, outcome: "done" });
  await page.goto(STATES);
  await expect(page.locator('.title-row [data-badge="stale"]')).toHaveText("Re-measure needed: graph changed");
  const before = stubCalls().length;
  const gets: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "GET" && /\/api\/jobs\//.test(r.url())) gets.push(r.url());
  });

  const { status, body } = await press(page, "Re-measure");
  expect(status).toBe(200);
  expect(body.ok).toBe(true);
  expect(Object.keys(body).sort()).toEqual(["jobId", "ok"]);
  // SEC MOD-2: the pinned argv, with the listed id after '--'.
  expect(stubCalls().slice(before)).toEqual([{ argv: ["measure", "--background", "--json", "--", MEASURE_ID], caller: "ui" }]);

  await expect(badge(page)).toHaveText("Queued");
  await expect(page.getByRole("button", { name: "Re-measure" })).toHaveAttribute("aria-disabled", "true");
  await expect(badge(page)).toHaveText("Running", { timeout: 15_000 });
  await expect(progress(page).getByRole("progressbar", { name: "Job progress" })).toBeVisible();
  await expect(badge(page)).toHaveText("Done", { timeout: 60_000 });
  await expect(progress(page)).toContainText("The table has been refreshed.");
  // The page's server data was refreshed: the stale badge is gone, the scores read fresh.
  await expect(page.locator('.title-row [data-badge="stale"]')).toHaveCount(0, { timeout: 15_000 });
  await expect(page.locator("[data-scores]")).not.toContainText("stale");
  await expect(page.getByRole("button", { name: "Re-measure" })).not.toHaveAttribute("aria-disabled", "true");
  // Polled through /api/jobs/<id> (useJob), and only that job.
  expect(gets.length).toBeGreaterThan(0);
  expect(new Set(gets.map((u) => u.split("/").pop()))).toEqual(new Set([body.jobId]));
  const job = readJob(body.jobId!);
  expect(job.kind).toBe("measure");
  expect(job.state).toBe("done");
  await expectAxeClean(page, "done");
});

test("AC7 / SEC MOD-7: queued, running and cancelled states are axe-clean; a second POST for the same id is 'running' with no spawn", async ({ page }) => {
  test.setTimeout(120_000);
  plan({ stepMs: 60_000, outcome: "internal" });
  await page.goto(STATES);
  const { body } = await press(page, "Re-measure");
  const id = body.jobId!;
  await expect(badge(page)).toHaveText("Queued");
  await expect(progress(page)).toContainText("Waiting to start.");
  await expectAxeClean(page, "queued");

  // SEC MOD-7: the same id again, while its job is queued: 409 running naming that job, nothing spawned.
  const calls = stubCalls().length;
  const again = await post(JSON.stringify({ id: MEASURE_ID }));
  expect(again.status).toBe(409);
  expect(JSON.parse(again.body)).toEqual({ ok: false, error: { code: "running" }, jobId: id });
  expect(stubCalls().length).toBe(calls);

  // A reload shows the active job (read on the server) with the button disabled.
  await page.reload();
  await expect(badge(page)).toHaveText("Queued");
  await expect(page.getByRole("button", { name: "Re-measure" })).toHaveAttribute("aria-disabled", "true");

  // Running with progress (written as the job's owner would).
  writeJob({ ...readJob(id), state: "running", pid: process.pid, startedAt: new Date().toISOString(), heartbeatAt: new Date().toISOString(), progress: { phase: "measure", done: 120, total: 480 } });
  await expect(badge(page)).toHaveText("Running");
  const bar = progress(page).getByRole("progressbar", { name: "Job progress" });
  await expect(bar).toHaveAttribute("aria-valuenow", "120");
  await expect(bar).toHaveAttribute("aria-valuemax", "480");
  await expect(progress(page)).toContainText("Phase: measure");
  await expectAxeClean(page, "running");

  // Cancel goes through the jobs route (`ariadne jobs cancel`).
  const beforeCancel = stubCalls().length;
  await progress(page).getByRole("button", { name: "Cancel" }).click();
  await expect(badge(page)).toHaveText("Cancelled");
  await expect(progress(page)).toContainText("You cancelled this job. Nothing partial was saved.");
  await expect(progress(page).getByRole("button", { name: "Run again" })).toBeVisible();
  expect(stubCalls().slice(beforeCancel)).toEqual([{ argv: ["jobs", "cancel", "--json", "--", id], caller: "ui" }]);
  await expectAxeClean(page, "cancelled");
});

test("AC5 / AC7: every error code the job can end with shows its designed state, never the raw message; axe-clean", async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto(STATES);
  for (const code of ["not-found", "invalid-config", "internal", "crashed", "stale-graph"] as const) {
    plan({ stepMs: 150, outcome: code });
    const { body } = await press(page, "Re-measure");
    expect(body.ok, code).toBe(true);
    await expect(progress(page).locator(".job-error-title")).toHaveText(ERROR_TEXT[code].title, { timeout: 15_000 });
    await expect(progress(page)).toContainText(ERROR_TEXT[code].message);
    await expect(page.locator("body")).not.toContainText("RAW-STDERR");
    await expect(page.locator("body")).not.toContainText("/secret/path");
    expect(readJob(body.jobId!).error?.code).toBe(code);
    await expectAxeClean(page, `failed: ${code}`);
  }
});

test("SEC MOD-7: with two measure jobs active elsewhere, Re-measure shows 'Already running' at once and spawns nothing", async ({ page }) => {
  const r = runs();
  const now = new Date().toISOString();
  const others: JobStatus[] = [r.fixture.id, r.setA.members.desktop].map((snap) =>
    jobStatus(newJobId(), { kind: "measure", state: "running", member: null, pid: process.pid, startedAt: now, heartbeatAt: now, lastRunDir: path.join(E2E_RUNS, snap), progress: { phase: "measure", done: 1, total: 4 } }),
  );
  for (const j of others) writeJob(j);
  try {
    await page.goto(STATES);
    const calls = stubCalls().length;
    const { status, body } = await press(page, "Re-measure");
    expect(status).toBe(409);
    expect(body).toEqual({ ok: false, error: { code: "running" } });
    expect(stubCalls().length).toBe(calls);
    const refusal = page.locator('[data-refusal="running"]');
    await expect(refusal).toContainText(ERROR_TEXT.running.title);
    await expect(refusal).toContainText(ERROR_TEXT.running.message);
    await expectAxeClean(page, "refused: running");
  } finally {
    for (const j of others) writeJob({ ...j, state: "done", finishedAt: new Date().toISOString() });
  }
});

test("AC6 / SEC MOD-2: guard and id rejections answer 403/415/404 and never spawn", async () => {
  const before = stubCalls().length;
  const body = JSON.stringify({ id: MEASURE_ID });
  const guarded: [Record<string, string>, number][] = [
    [{ Host: `evil.example:${E2E_PORT}`, Origin: `http://evil.example:${E2E_PORT}` }, 403],
    [{ Origin: "http://evil.example" }, 403],
    [{ "Sec-Fetch-Site": "cross-site" }, 403],
    [{ "Content-Type": "text/plain" }, 415],
  ];
  for (const [headers, status] of guarded) {
    expect((await post(body, headers)).status, JSON.stringify(headers)).toBe(status);
  }
  for (const id of ["../etc", "../../outside", `${MEASURE_ID}/..`, "--json", ".hidden", "-x", "nope-not-a-snapshot", "a/b", "x".repeat(201), `${MEASURE_ID}\n`,
    // NUL and unicode lookalikes of the listed id (Cyrillic e, fullwidth m, a non-ASCII hyphen).
    "\u0000", `${MEASURE_ID}\u0000`, MEASURE_ID.replace("e", "\u0435"), MEASURE_ID.replace("m", "\uff4d"), MEASURE_ID.replace("-", "\u2010")]) {
    const res = await post(JSON.stringify({ id }));
    expect(res.status, JSON.stringify(id)).toBe(404);
    expect(JSON.parse(res.body)).toEqual({ ok: false, error: { code: "not-found" } });
  }
  for (const bad of ["not json", "[]", "null", JSON.stringify({ id: 5 }), JSON.stringify({ id: MEASURE_ID, extra: 1 }), "{}"]) {
    expect((await post(bad)).status, bad).toBe(400);
  }
  expect((await raw({ method: "GET", path: "/api/measure" })).status).toBe(405);
  expect(stubCalls().length, "no process was spawned").toBe(before);
});

test("the crawl set page: 'Measure set' sends the set id and shows JobProgress under the button; axe-clean", async ({ page }) => {
  plan({ stepMs: 60_000, outcome: "internal" });
  const setB = runs().setB.id;
  await page.goto(`/sets/${setB}`);
  const before = stubCalls().length;
  const { body } = await press(page, "Measure set");
  expect(body.ok).toBe(true);
  expect(stubCalls().slice(before)).toEqual([{ argv: ["measure", "--background", "--json", "--", setB], caller: "ui" }]);
  await expect(badge(page)).toHaveText("Queued");
  await expect(progress(page).getByRole("link", { name: "Open job page" })).toHaveAttribute("href", `/jobs/${body.jobId}`);
  await expectAxeClean(page, "crawl set page, queued");
  await progress(page).getByRole("button", { name: "Cancel" }).click();
  await expect(badge(page)).toHaveText("Cancelled");
});
