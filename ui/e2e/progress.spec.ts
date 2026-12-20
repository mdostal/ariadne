// ui-crawl-progress: Crawl progress and queue (G1 brief item 7) on the production standalone build with
// the stub CLI. The running card (useJob/JobProgress plus the running member's checkpoint), the
// members table (chunksCompleted exactly as listCrawlSets reports it), the queue and recent lists,
// the guarded POST /api/queue with its pinned `--name=value` argv (SEC MOD-2), the SEC MOD-7 bounds
// (maxChunks, one active job per set, ten queued), cancel, every designed end state with no raw
// text, the job page's Resume, axe in light and dark for every state, GET-only refresh (SEC MOD-3),
// the XSS harness and no tracked-file writes.
// Spec: .pHive/epics/ui-complexity-scoring/specs/ui-crawl-progress.feature
//
// beforeAll writes a synthetic full-mode crawl set PROGRESS_SET (desktop and tablet crawled, with
// CheckpointV2 files whose chunk.completed are 5 and 4; mobile pending), built from set A's crawled
// graphs; afterAll removes it, the stub plan and every job and queue file this file wrote or started.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { underHostRoot } from "./host-root";
import { expect, test, type Page, type Request } from "@playwright/test";
import type { JobErrorCode, JobStatus } from "../../src/jobs.ts";
import type { Graph } from "../../src/model.ts";
import { ERROR_TEXT } from "../lib/job-messages";
import { armXss, expectNoXss, HOSTILE_TEXT } from "./fixtures/hostile";
import type { RunsSummary } from "./fixtures/make-runs";
import { E2E_HOME, E2E_PORT, E2E_ROOT, E2E_RUNS, RUNS_SUMMARY } from "./env";
import { axe, jobStatus, newJobId, raw, readJob, stubCalls, writeJob } from "./helpers";

test.describe.configure({ mode: "serial" });

const REPO = path.resolve(__dirname, "..", "..");
const SET = "progress-signed-out-set-20261122T000000Z";
const DESKTOP = "progress-signed-out-desktop-20261122T000000Z";
const TABLET = "progress-signed-out-tablet-20261122T000000Z";
/** set.json's configPath: absolute, under the e2e root (the stub never reads it). */
const CONFIG = path.join(E2E_ROOT, "configs", "progress.json");
const SELF = `http://127.0.0.1:${E2E_PORT}`;
const PLAN = path.join(E2E_HOME, "stub-queue.json");
const SCHEMES = ["light", "dark"] as const;
/** The desktop checkpoint: 48 frontier entries, chunk.completed 5. */
const FRONTIER = 48;

let gitBefore = "";
let violations = 0;
/** Every job id this file wrote or the stub started for it (cleaned up in afterAll). */
const jobs = new Set<string>();
/** Requests that carried a Next-Action header (SEC MOD-3: there must be none). */
const nextActions: string[] = [];
/** GET re-renders of /progress (router.refresh sends RSC: 1). */
const refreshes: string[] = [];
let checkpointFacts = { states: 0, explored: 0, coverage: { complete: 0, partial: 0, unexplored: 0 } };

const gitStatus = (): string => spawnSync("git", ["status", "--porcelain"], { cwd: REPO, encoding: "utf8" }).stdout;
const runs = (): RunsSummary => JSON.parse(fs.readFileSync(RUNS_SUMMARY, "utf8")) as RunsSummary;
const plan = (p: { stepMs: number; outcome: "done" | JobErrorCode; addDelayMs?: number }): void => fs.writeFileSync(PLAN, JSON.stringify(p));

async function expectAxeClean(page: Page, what: string): Promise<void> {
  for (const colorScheme of SCHEMES) {
    await page.emulateMedia({ colorScheme });
    const v = await axe(page);
    violations += v.length;
    expect(v, `${what} (${colorScheme})`).toEqual([]);
  }
  await page.emulateMedia({ colorScheme: "light" });
}

function post(body: string, headers: Record<string, string> = {}) {
  return raw({ method: "POST", path: "/api/queue", headers: { Origin: SELF, "Content-Type": "application/json", ...headers }, body });
}

/** ARIADNE_HOME/queue/<id>.json, a QueueJob for set `setId`, as `queue add` writes it. */
function writeQueueFile(id: string, setId: string): void {
  fs.mkdirSync(path.join(E2E_HOME, "queue"), { recursive: true, mode: 0o700 });
  const q = {
    jobVersion: 1, id, kind: "crawl-set-chunk", target: "progress", setId, createdAt: new Date().toISOString(), createdBy: "ui",
    args: [`--config=${CONFIG}`, "--mode=full", "--session-limit=900"], repeat: { until: "frontier-empty", maxChunks: 20 },
  };
  fs.writeFileSync(path.join(E2E_HOME, "queue", `${id}.json`), JSON.stringify(q), { mode: 0o600 });
}

/** A queue job of set `setId` with status `over`, written as its owner would. */
function queueJob(setId: string, over: Partial<JobStatus>): JobStatus {
  const j = jobStatus(newJobId(), { kind: "crawl-set-chunk", queuedAt: new Date().toISOString(), member: null, cycle: 0, ...over });
  writeQueueFile(j.id, setId);
  writeJob(j);
  jobs.add(j.id);
  return j;
}

/** Ends job `id` (the stub worker exits once its job reads 'cancelled'). */
function end(id: string): void {
  try {
    const j = readJob(id);
    if (j.state === "queued" || j.state === "running") writeJob({ ...j, state: "cancelled", finishedAt: new Date().toISOString(), pid: null });
  } catch {
    // gone
  }
}

// ---------- the synthetic full-mode set ----------

function memberGraph(from: string, id: string): Graph {
  const g = JSON.parse(fs.readFileSync(path.join(E2E_RUNS, from, "graph.json"), "utf8")) as Graph;
  g.snapshot = { ...g.snapshot, id, target: "progress", crawlSet: SET, status: "interrupted" };
  return g;
}

/**
 * A CheckpointV2 for `g` (checkpointVersion first): the states' coverage facts cycle through complete,
 * partial (actions capped), partial (depth capped) and unexplored, plus `extra` cloned states (the
 * crawl went on after graph.json was written, so the live counts differ from the summary's).
 */
function checkpointOf(g: Graph, completed: number, extra: number, phase: string | null): object {
  const states = [...g.states, ...g.states.slice(0, extra).map((s, i) => ({ ...s, id: `${(i + 1).toString(16).padStart(4, "0")}${s.id.slice(4)}` }))].map((s, i) => ({
    ...s,
    explored: i % 4 !== 3,
    actionsCapped: i % 4 === 1 ? 2 : 0,
    depthCapped: i % 4 === 2,
  }));
  const entries = Array.from({ length: FRONTIER }, (_, i) => ({ stateId: states[0].id, seq: i, priority: 0, parts: { user: 0, goal: 0, novelty: 0, depthPenalty: 0 } }));
  return {
    checkpointVersion: 2, graph: { ...g, states }, sigParts: {}, frontier: { entries, nextSeq: FRONTIER, seenRouteTemplates: [] },
    mode: "full", phase, configHash: "x", overlayHash: null,
    chunk: { index: completed, completed, startedAt: "2026-11-22T00:00:00Z", usage: { timeSec: 10, newStates: 2 } },
    walkthroughs: null, totals: { states: states.length, timeSec: 100 },
  };
}

function writeDesktopCheckpoint(phase: string | null): void {
  const g = memberGraph(runs().setA.members.desktop, DESKTOP);
  const cp = checkpointOf(g, 5, 3, phase) as { graph: { states: { explored: boolean; actionsCapped: number; depthCapped: boolean }[] } };
  const states = cp.graph.states;
  checkpointFacts = {
    states: states.length,
    explored: states.filter((s) => s.explored).length,
    coverage: {
      complete: states.filter((s) => s.explored && s.actionsCapped === 0 && !s.depthCapped).length,
      partial: states.filter((s) => s.explored && (s.actionsCapped > 0 || s.depthCapped)).length,
      unexplored: states.filter((s) => !s.explored).length,
    },
  };
  fs.writeFileSync(path.join(E2E_RUNS, DESKTOP, "checkpoint.json"), JSON.stringify(cp));
}

function makeProgressSet(): void {
  const r = runs();
  const setA = JSON.parse(fs.readFileSync(path.join(E2E_RUNS, "sets", r.setA.id, "set.json"), "utf8"));
  for (const [from, id] of [[r.setA.members.desktop, DESKTOP], [r.setA.members.tablet, TABLET]] as const) {
    fs.mkdirSync(path.join(E2E_RUNS, id), { recursive: true });
    fs.writeFileSync(path.join(E2E_RUNS, id, "graph.json"), JSON.stringify(memberGraph(from, id)));
  }
  writeDesktopCheckpoint(null);
  fs.writeFileSync(path.join(E2E_RUNS, TABLET, "checkpoint.json"), JSON.stringify(checkpointOf(memberGraph(r.setA.members.tablet, TABLET), 4, 0, null)));
  const names = setA.viewports.map((v: { name: string }) => v.name);
  expect(names).toEqual(["desktop", "tablet", "mobile"]);
  const manifest = {
    setVersion: 1, id: SET, target: "progress", role: "signed-out", mode: "full", configPath: CONFIG, configHash: "x",
    createdAt: "2026-11-22T00:00:00Z", viewports: setA.viewports, status: "unfinished", breakpoints: null,
    members: [
      { viewportName: "desktop", snapshotId: DESKTOP, runDir: path.join(E2E_RUNS, DESKTOP), status: "interrupted" },
      { viewportName: "tablet", snapshotId: TABLET, runDir: path.join(E2E_RUNS, TABLET), status: "interrupted" },
      { viewportName: "mobile", snapshotId: null, runDir: null, status: "pending" },
    ],
  };
  fs.mkdirSync(path.join(E2E_RUNS, "sets", SET), { recursive: true });
  fs.writeFileSync(path.join(E2E_RUNS, "sets", SET, "set.json"), JSON.stringify(manifest, null, 2));
}

/** Submits the Start or resume form by keyboard and returns the /api/queue response. */
async function submit(page: Page): Promise<{ status: number; body: { ok: boolean; jobId?: string; error?: { code: string } } }> {
  const button = page.getByRole("button", { name: "Add to queue" });
  await button.focus();
  const [res] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/api/queue") && r.request().method() === "POST"),
    page.keyboard.press("Enter"),
  ]);
  const body = await res.json();
  if (body.ok && typeof body.jobId === "string") jobs.add(body.jobId);
  return { status: res.status(), body };
}

const card = (page: Page) => page.locator("[data-running-job]");
const fact = (page: Page, name: string) => card(page).locator(`[data-fact="${name}"] dd`);
const result = (page: Page) => page.locator("[data-enqueue-result]");
const resultBadge = (page: Page) => result(page).locator(".badge").first();

test.beforeAll(() => {
  gitBefore = gitStatus();
  makeProgressSet();
  plan({ stepMs: 60_000, outcome: "internal" });
});

test.beforeEach(({ page }) => {
  page.on("request", (r: Request) => {
    const h = r.headers();
    if (h["next-action"] !== undefined) nextActions.push(r.url());
    if (r.method() === "GET" && h.rsc === "1" && new URL(r.url()).pathname === "/progress") refreshes.push(r.url());
  });
});

test.afterAll(() => {
  for (const id of jobs) end(id);
  for (const id of jobs) {
    for (const f of [path.join(E2E_HOME, "queue", `${id}.json`), path.join(E2E_HOME, "jobs", `${id}.json`), path.join(E2E_HOME, "jobs", `${id}.json.tmp`)]) fs.rmSync(f, { force: true });
  }
  fs.rmSync(PLAN, { force: true });
  fs.rmSync(path.join(E2E_RUNS, "sets", SET), { recursive: true, force: true });
  for (const id of [DESKTOP, TABLET]) fs.rmSync(path.join(E2E_RUNS, id), { recursive: true, force: true });
  console.log(`[metric] ui.axe_violations.crawl_progress = ${violations}`);
  // AC7: the e2e wrote no tracked file; everything it wrote is under ARIADNE_HOME and the runs root.
  expect(gitStatus()).toBe(gitBefore);
  expect(underHostRoot(E2E_HOME)).toBe(true);
});

test("AC8: idle with an empty queue: the designed sentence, axe-clean", async ({ page }) => {
  await page.goto("/progress");
  // Pass 2: the page is named Jobs (its tab's name since pass 1), and opens on its verdict.
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Jobs");
  // Pass 3: Jobs lists every job the Jobs tab counts, not only the queue's. Earlier specs leave job files
  // behind (headers.spec.ts and others): running ones with no heartbeat are the "Needs you" group, which
  // the verdict names first, and queued job files outside the queue are in Queued. The queue itself is
  // empty here, and nothing answers.
  const stalled = await page.locator('li.job-row[data-group="needs-you"]').count();
  const queuedN = await page.locator('li.job-row[data-group="queued"]').count();
  const sentence = page.locator("[data-verdict-sentence]");
  if (stalled > 0) await expect(sentence).toContainText(new RegExp(`^${stalled} ${stalled === 1 ? "job needs" : "jobs need"} you\\.`));
  else if (queuedN > 0) await expect(sentence).toContainText(/^\d+ jobs? waits? for the worker\./);
  else await expect(sentence).toContainText(/^Nothing is running and the queue is empty\./);
  await expect(page.locator("[data-verdict-facts]")).toContainText(`${queuedN} queued`);
  await expect(page.locator('li.job-row[data-group="running"]')).toHaveCount(0);
  if (stalled === 0 && queuedN === 0) await expect(page.locator('[data-state="idle"]')).toHaveText("Nothing is running and the queue is empty.");
  // Each stalled job is a row with Open job and Cancel, never counted as running.
  await expect(page.locator('li.job-row[data-group="needs-you"] [data-job-cancel]')).toHaveCount(stalled);
  await expect(page.getByRole("heading", { name: "Members" })).toHaveCount(0);
  await expectAxeClean(page, "idle");
});

test("AC3 / AC9: one running crawl-set-chunk job: the card shows member, cycle, phase, frontier, states, coverage; chunks as listCrawlSets reports them", async ({ page }) => {
  armXss(page);
  const now = new Date().toISOString();
  const r = queueJob(SET, {
    state: "running", member: "desktop", cycle: 4, pid: process.pid, startedAt: now, heartbeatAt: now,
    progress: { phase: "full", done: 2, total: null, states: 40, frontier: FRONTIER },
  });
  await page.goto("/progress");
  await expect(card(page)).toHaveAttribute("data-running-job", r.id);
  await expect(fact(page, "member")).toHaveText("desktop");
  await expect(fact(page, "cycle")).toHaveText("4");
  await expect(fact(page, "phase")).toHaveText("full");
  await expect(fact(page, "frontier")).toHaveText(String(FRONTIER));
  await expect(fact(page, "states")).toHaveText(String(checkpointFacts.states));
  await expect(fact(page, "explored")).toHaveText(String(checkpointFacts.explored));
  const cov = checkpointFacts.coverage;
  await expect(fact(page, "coverage")).toHaveText(`${cov.complete} complete${cov.partial} partial${cov.unexplored} unexplored`);
  await expect(card(page).getByRole("progressbar", { name: "Job progress" })).toHaveAttribute("aria-valuetext", `${checkpointFacts.explored} states explored · frontier ${FRONTIER}`);
  await expect(card(page).getByRole("link", { name: "progress · signed-out" })).toHaveAttribute("href", `/sets/${SET}`);

  // Members: chunks completed exactly as listCrawlSets() reports them (the home page's members table).
  const members = page.locator('[data-section="members"]');
  const chunks = async (p: Page, sel: string) => (await p.locator(sel).locator('[data-col="chunks"]').innerText()).trim();
  expect(await chunks(page, '[data-section="members"] tr[data-member="desktop"]')).toBe("5");
  expect(await chunks(page, '[data-section="members"] tr[data-member="tablet"]')).toBe("4");
  expect(await chunks(page, '[data-section="members"] tr[data-member="mobile"]')).toBe("—");
  await expect(members.locator('tr[data-member="desktop"] [data-col="crawl"]')).toHaveText("running");
  await expect(members.locator('tr[data-member="desktop"] [data-col="states"]')).toHaveText(String(checkpointFacts.states));
  await expect(members.locator('tr[data-member="tablet"] [data-col="crawl"]')).toHaveText("interrupted");
  // The members table with each member's chunks is on the set page (pass 1: it left the crawl-set list).
  const home = await page.context().newPage();
  await home.goto(`/sets/${SET}`);
  expect(await chunks(home, `tr[data-snapshot-id="${DESKTOP}"]`)).toBe("5");
  expect(await chunks(home, `tr[data-snapshot-id="${TABLET}"]`)).toBe("4");
  await home.close();

  // AC9: numbers, text and icons; neither palette colours these facts.
  await expect(page.locator("main").locator('[class*="rel-q"], [class*="score-"]')).toHaveCount(0);
  await expectAxeClean(page, "running");

  // SEC MOD-1: a hostile phase in the checkpoint and in the job's progress stays literal text.
  writeDesktopCheckpoint(HOSTILE_TEXT);
  writeJob({ ...readJob(r.id), progress: { phase: HOSTILE_TEXT, done: 2, total: null, states: 40, frontier: FRONTIER } });
  await page.reload();
  await expect(fact(page, "phase")).toHaveText(HOSTILE_TEXT);
  await expect(card(page).locator(".job-meta")).toContainText(HOSTILE_TEXT);
  await expectNoXss(page);
  writeDesktopCheckpoint(null);
  writeJob({ ...readJob(r.id), progress: { phase: "full", done: 2, total: null, states: 40, frontier: FRONTIER } });
});

test("AC6: Cancel on the running card spawns `jobs cancel` through /api/jobs/<id>; JobProgress shows Cancelled; axe-clean", async ({ page }) => {
  const running = [...jobs].map(readJob).find((j) => j.state === "running");
  expect(running).toBeDefined();
  await page.goto("/progress");
  await expect(card(page)).toHaveAttribute("data-running-job", running!.id);
  const before = stubCalls().length;
  const cancel = card(page).getByRole("button", { name: "Cancel" });
  await cancel.focus();
  await page.keyboard.press("Enter");
  // The confirmation shows in the job's docked sheet: first on the live card, then, once the page re-renders
  // and the job moves to Recent, in the same sheet's facts (integration-fixes-2: it never vanishes unread).
  const sheet = page.locator(`[data-sheet="job"][data-sheet-key="${running!.id}"]`);
  await expect(sheet).toContainText("You cancelled this job. Nothing partial was saved.");
  expect(stubCalls().slice(before)).toEqual([{ argv: ["jobs", "cancel", "--json", "--", running!.id], caller: "ui" }]);
  // The list re-renders: nothing runs now, and the job is in Recent with its badge. (Pass 3: Jobs is one
  // list of rows; earlier specs' stalled job files stay in "Needs you", so the idle line may not show.)
  await expect(page.locator('li.job-row[data-group="running"]')).toHaveCount(0, { timeout: 10_000 });
  await expect(page.locator(`[data-section="recent"] li[data-job-id="${running!.id}"] .badge`)).toHaveText("Cancelled");
  await expect(card(page)).toHaveCount(0);
  await expect(sheet.locator("[data-end-message]")).toHaveText("You cancelled this job. Nothing partial was saved.");
  await expectAxeClean(page, "cancelled");
});

test("AC4 / SEC MOD-2: Resume, by keyboard: the pinned argv, {ok, jobId}, JobProgress queued -> running -> done via useJob; refresh is GET only", async ({ page }) => {
  test.setTimeout(120_000);
  plan({ stepMs: 2500, outcome: "done" });
  await page.goto(`/progress?set=${SET}`);
  await expect(page.getByLabel("Set", { exact: true })).toHaveValue(SET);
  await expect(page.getByRole("radio", { name: "Resume this set" })).toBeChecked();
  await page.getByLabel("Session limit in seconds (60–14400)").fill("900");
  await expect(page.getByLabel("Stop after this many chunks (1–100)")).toHaveValue("20");
  const gets: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "GET" && /\/api\/jobs\//.test(r.url())) gets.push(r.url().split("/").pop()!);
  });
  const before = stubCalls().length;
  const { status, body } = await submit(page);
  expect(status).toBe(200);
  expect(Object.keys(body).sort()).toEqual(["jobId", "ok"]);
  expect(stubCalls().slice(before)).toEqual([{
    argv: ["queue", "add", `--set=${SET}`, "--mode=full", "--session-limit=900", "--repeat=until-empty", "--max-chunks=20", "--source=ui", "--json"],
    caller: "ui",
  }]);
  await expect(resultBadge(page)).toHaveText("Queued");
  await expect(page.locator(`[data-section="queue"] li[data-job-id="${body.jobId}"]`)).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('[data-state="waiting"]')).toContainText("ariadne queue run --watch");
  await expect(resultBadge(page)).toHaveText("Running", { timeout: 15_000 });
  await expect(card(page)).toHaveAttribute("data-running-job", body.jobId!, { timeout: 10_000 });
  await expect(fact(page, "member")).toHaveText("desktop");
  await expect(resultBadge(page)).toHaveText("Done", { timeout: 30_000 });
  await expect(page.locator(`[data-section="recent"] li[data-job-id="${body.jobId}"] .badge`)).toHaveText("Done", { timeout: 10_000 });
  expect(new Set(gets)).toContain(body.jobId);
  expect(readJob(body.jobId!).state).toBe("done");
  // SEC MOD-3: the lists were refreshed by GET re-renders (RSC), never by a Server Action.
  expect(refreshes.length).toBeGreaterThan(0);
  expect(nextActions).toEqual([]);
  await expectAxeClean(page, "finished");
});

test("AC5 / SEC MOD-2: Start a new set from this set's config: --from-set=<id> only (the CLI reads set.json); the queued row cancels by keyboard", async ({ page }) => {
  plan({ stepMs: 60_000, outcome: "internal" });
  await page.goto(`/progress?set=${SET}`);
  const radio = page.getByRole("radio", { name: "Start a new set from this set's config" });
  await radio.focus();
  await page.keyboard.press("Space");
  await expect(radio).toBeChecked();
  await page.getByLabel("Session limit in seconds (60–14400)").fill("1800");
  await page.getByLabel("Stop after this many chunks (1–100)").fill("7");
  const before = stubCalls().length;
  const { status, body } = await submit(page);
  expect(status).toBe(200);
  expect(stubCalls().slice(before)).toEqual([{
    argv: ["queue", "add", `--from-set=${SET}`, "--mode=full", "--session-limit=1800", "--repeat=until-empty", "--max-chunks=7", "--source=ui", "--json"],
    caller: "ui",
  }]);
  const row = page.locator(`[data-section="queue"] li[data-job-id="${body.jobId}"]`);
  await expect(row).toBeVisible({ timeout: 10_000 });
  await expect(row).toContainText("until empty · max 7");
  await expect(page.locator('[data-state="waiting"]')).toBeVisible();
  await expectAxeClean(page, "queued");

  const calls = stubCalls().length;
  const cancel = row.getByRole("button", { name: /^Cancel/ });
  await cancel.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(`[data-section="recent"] li[data-job-id="${body.jobId}"] .badge`)).toHaveText("Cancelled", { timeout: 10_000 });
  expect(stubCalls().slice(calls)).toEqual([{ argv: ["jobs", "cancel", "--json", "--", body.jobId], caller: "ui" }]);
});

test("SEC MOD-7 / AC5: refused bodies answer 400 and never spawn; maxChunks defaults to 20; a field error stays in the form", async ({ page }) => {
  plan({ stepMs: 60_000, outcome: "internal" });
  const before = stubCalls().length;
  const ok = { action: "resume", setId: SET, sessionLimitSec: 900, maxChunks: 20 };
  const bad: unknown[] = [
    ...[0, 101, 2.5, "20", -1, null].map((maxChunks) => ({ ...ok, maxChunks })),
    ...[59, 14401, "900", 900.5].map((sessionLimitSec) => ({ ...ok, sessionLimitSec })),
    ...["url", "config", "startUrl", "args", "viewports", "configPath"].map((k) => ({ ...ok, [k]: k === "args" ? ["--x"] : "/etc/passwd" })),
    ...["../x", `/abs/${SET}`, CONFIG, "nope-signed-out-set-20261122T000000Z", `${SET}/..`, ""].map((setId) => ({ ...ok, setId })),
    { ...ok, action: "run" }, { ...ok, action: "rm" }, { setId: SET }, { action: "resume" },
    { ...ok, setId: runs().setA.id }, // a bounded-mode set cannot be resumed from the queue
  ];
  for (const b of bad) {
    const res = await post(JSON.stringify(b));
    expect(res.status, JSON.stringify(b)).toBe(400);
    expect(JSON.parse(res.body), JSON.stringify(b)).toEqual({ ok: false, error: { code: "invalid-config" } });
  }
  for (const text of ["not json", "[]", "null", "{}", "5"]) expect((await post(text)).status, text).toBe(400);
  expect(stubCalls().length, "no process was spawned").toBe(before);

  // Without maxChunks the argv still carries --max-chunks=20 (SEC MOD-7: never unbounded).
  const res = await post(JSON.stringify({ action: "new", setId: SET }));
  expect(res.status).toBe(200);
  const { jobId } = JSON.parse(res.body) as { jobId: string };
  jobs.add(jobId);
  expect(stubCalls().slice(before)).toEqual([{
    argv: ["queue", "add", `--from-set=${SET}`, "--mode=full", "--session-limit=900", "--repeat=until-empty", "--max-chunks=20", "--source=ui", "--json"],
    caller: "ui",
  }]);
  end(jobId);

  // The form checks the ranges itself: no request, a linked field error.
  await page.goto(`/progress?set=${SET}`);
  const chunks = page.getByLabel("Stop after this many chunks (1–100)");
  await chunks.fill("0");
  let posted = false;
  page.on("request", (r) => {
    if (r.url().endsWith("/api/queue")) posted = true;
  });
  await page.getByRole("button", { name: "Add to queue" }).click();
  await expect(chunks).toHaveAttribute("aria-invalid", "true");
  await expect(chunks).toHaveAccessibleDescription("Enter a whole number of chunks from 1 to 100.");
  expect(posted).toBe(false);
  await expectAxeClean(page, "field error");
});

test("SEC MOD-7: a second job for a set with an active job, or an 11th queued job, answers 'running' without a spawn; the backlog view is axe-clean", async ({ page }) => {
  const active = queueJob(SET, { state: "queued" });
  const before = stubCalls().length;
  const res = await post(JSON.stringify({ action: "resume", setId: SET, sessionLimitSec: 900, maxChunks: 20 }));
  expect(res.status).toBe(409);
  expect(JSON.parse(res.body)).toEqual({ ok: false, error: { code: "running" }, reason: "set-active", jobId: active.id });

  // The form shows the designed 'running' state next to it, with a link to the job.
  await page.goto(`/progress?set=${SET}`);
  const { status } = await submit(page);
  expect(status).toBe(409);
  const refusal = page.locator('[data-refusal="running"]');
  await expect(refusal).toContainText(ERROR_TEXT.running.title);
  await expect(refusal).toContainText(ERROR_TEXT.running.message);
  await expect(refusal.getByRole("link", { name: "Open the running job" })).toHaveAttribute("href", `/jobs/${active.id}`);
  await expect(page.locator("body")).not.toContainText("RAW-STDERR");
  await expectAxeClean(page, "refused: running");

  // Ten queued jobs (other sets): an 11th is refused too.
  const others = Array.from({ length: 9 }, () => queueJob(runs().setA.id, { state: "queued" }));
  const full = await post(JSON.stringify({ action: "new", setId: SET, sessionLimitSec: 900, maxChunks: 20 }));
  expect(full.status).toBe(409);
  expect(JSON.parse(full.body)).toEqual({ ok: false, error: { code: "running" }, reason: "queue-full" });
  expect(stubCalls().length, "no process was spawned").toBe(before);

  // The form says "Queue full", links no other set's job.
  await page.goto(`/progress?set=${SET}`);
  await page.getByRole("radio", { name: "Start a new set from this set's config" }).check();
  expect((await submit(page)).status).toBe(409);
  const fullRefusal = page.locator('[data-refusal="running"][data-reason="queue-full"]');
  await expect(fullRefusal).toContainText("Queue full");
  await expect(fullRefusal).toContainText("Ten jobs are already queued");
  await expect(fullRefusal.getByRole("link")).toHaveCount(0);
  await expectAxeClean(page, "refused: queue full");

  await page.goto("/progress");
  // The queue's ten (job files outside the queue that earlier specs left are listed apart from them).
  await expect(page.locator('[data-section="queue"] li.job-row[data-in-queue]')).toHaveCount(10);
  await expect(page.locator('[data-state="waiting"]')).toBeVisible();
  await expectAxeClean(page, "queued backlog");
  for (const j of [active, ...others]) end(j.id);
});

test("[SEC MOD-7] three concurrent Resume POSTs for one set (slow stub): exactly one job; the others answer running with its id", async () => {
  plan({ stepMs: 60_000, outcome: "internal", addDelayMs: 1500 });
  const body = JSON.stringify({ action: "resume", setId: SET, sessionLimitSec: 900, maxChunks: 20 });
  const answers = await Promise.all([post(body), post(body), post(body)]);
  const parsed = answers.map((a) => ({ status: a.status, body: JSON.parse(a.body) as { ok: boolean; jobId?: string; error?: { code: string } } }));
  for (const p of parsed) if (p.body.jobId) jobs.add(p.body.jobId);
  const ok = parsed.filter((p) => p.status === 200);
  expect(ok.length, JSON.stringify(parsed)).toBe(1);
  const winner = ok[0].body.jobId!;
  for (const p of parsed.filter((x) => x.status !== 200)) {
    expect(p.status).toBe(409);
    expect(p.body).toEqual({ ok: false, error: { code: "running" }, reason: "set-active", jobId: winner });
  }
  // One queued job for the set, whatever raced.
  const active = fs.readdirSync(path.join(E2E_HOME, "queue")).filter((n) => /^\d{8}T\d{6}Z-[a-z0-9]{4}\.json$/.test(n))
    .filter((n) => JSON.parse(fs.readFileSync(path.join(E2E_HOME, "queue", n), "utf8")).setId === SET)
    .map((n) => readJob(n.slice(0, -5))).filter((j) => j.state === "queued" || j.state === "running");
  expect(active.map((j) => j.id)).toEqual([winner]);
  expect(fs.existsSync(path.join(E2E_HOME, "queue", "add.lock"))).toBe(false);
  end(winner);
});

test("a running job with no heartbeat past the crash rule reads 'Not responding' and is polled every 10 s, not every second", async ({ page }) => {
  const stale = new Date(Date.now() - 5 * 60_000).toISOString();
  const j = queueJob(SET, { state: "running", member: "desktop", cycle: 2, pid: process.pid, startedAt: stale, heartbeatAt: stale, progress: { phase: "full", done: 1, total: null, states: 40, frontier: FRONTIER } });
  const gets: number[] = [];
  page.on("request", (r) => {
    if (r.method() === "GET" && r.url().endsWith(`/api/jobs/${j.id}`)) gets.push(Date.now());
  });
  await page.goto("/progress");
  await expect(card(page)).toHaveAttribute("data-running-job", j.id);
  await expect(card(page).locator('[data-state="not-responding"]')).toContainText("Not responding.");
  // Pass 2: the verdict says a job needs you; the notice carries "Cancel the stalled job" as a secondary
  // button beside the card's own Cancel, and the card shows the job's log link.
  // Pass 3: every stalled job is named, so earlier specs' stalled job files may be named with it.
  await expect(page.locator("[data-verdict-sentence]")).toContainText(/^\d+ jobs? needs? you\. .*Crawl chunk · progress · signed-out · desktop.* (has|have) sent no heartbeat for over 2 minutes;/);
  const cancelStalled = card(page).locator("[data-cancel-stalled]");
  await expect(cancelStalled).toHaveText("Cancel the stalled job");
  await expect(cancelStalled).toHaveClass(/btn-quiet/);
  await expect(card(page).locator('[data-fact="log"]')).toBeVisible();
  await page.waitForTimeout(4500);
  expect(gets.length, "at most one poll in 4.5 s").toBeLessThanOrEqual(1);
  await expectAxeClean(page, "not responding");
  end(j.id);
});

test("a member checkpoint over 64 MiB shows the designed 'too large' notice; the card falls back to the job's own progress", async ({ page }) => {
  const now = new Date().toISOString();
  const j = queueJob(SET, { state: "running", member: "desktop", cycle: 3, pid: process.pid, startedAt: now, heartbeatAt: now, progress: { phase: "full", done: 1, total: null, states: 41, frontier: 9 } });
  const cp = path.join(E2E_RUNS, DESKTOP, "checkpoint.json");
  fs.writeFileSync(cp, '{"checkpointVersion": 2, "graph": {"states": []}}');
  fs.truncateSync(cp, 64 * 1024 * 1024 + 1); // sparse
  try {
    await page.goto("/progress");
    await expect(card(page).locator('[data-state="checkpoint-too-large"]')).toContainText("larger than 64 MiB");
    await expect(fact(page, "explored")).toHaveText("41");
    await expect(fact(page, "frontier")).toHaveText("9");
    await expect(card(page).getByRole("progressbar", { name: "Job progress" })).toHaveAttribute("aria-valuetext", "41 states explored · frontier 9");
    await expectAxeClean(page, "checkpoint too large");
  } finally {
    writeDesktopCheckpoint(null);
    end(j.id);
  }
});

let crashedJob = "";

test("AC6 / AC8: stub jobs ending lock-held, invalid-config, crashed and cancelled show their designed state, never raw text; axe-clean", async ({ page }) => {
  test.setTimeout(180_000);
  for (const code of ["lock-held", "invalid-config", "crashed", "cancelled"] as const) {
    plan({ stepMs: 200, outcome: code });
    await page.goto(`/progress?set=${SET}`);
    const { status, body } = await submit(page);
    expect(status, code).toBe(200);
    if (code === "cancelled") {
      await expect(resultBadge(page)).toHaveText("Cancelled", { timeout: 15_000 });
      await expect(result(page)).toContainText(ERROR_TEXT.cancelled.message);
    } else {
      await expect(result(page).locator(".job-error-title")).toHaveText(ERROR_TEXT[code].title, { timeout: 15_000 });
      await expect(result(page)).toContainText(ERROR_TEXT[code].message);
    }
    if (code === "crashed") {
      crashedJob = body.jobId!;
      // A crawl that crashed is resumed (rule (f)): Resume, not Run again.
      await expect(result(page).getByRole("button", { name: "Resume" })).toBeVisible();
      await expect(result(page).getByRole("button", { name: "Run again" })).toHaveCount(0);
    }
    await expect(page.locator("body")).not.toContainText("RAW-STDERR");
    await expect(page.locator("body")).not.toContainText("/secret/path");
    expect(readJob(body.jobId!).error?.code).toBe(code);
    // The Recent list shows the code's title (rule (f)) once the page re-renders.
    await page.reload();
    const badge = page.locator(`[data-section="recent"] li[data-job-id="${body.jobId}"] .badge`);
    await expect(badge).toHaveText(code === "cancelled" ? "Cancelled" : ERROR_TEXT[code].title);
    await expectAxeClean(page, `ended: ${code}`);
  }
});

test("carryover: the job page of a crashed crawl job offers Resume, which enqueues a resume of its set and opens the new job", async ({ page }) => {
  expect(crashedJob).not.toBe("");
  plan({ stepMs: 60_000, outcome: "internal" });
  await page.goto(`/jobs/${crashedJob}`);
  await expect(page.locator(".job-error-title")).toHaveText(ERROR_TEXT.crashed.title);
  await expect(page.getByRole("button", { name: "Run again" })).toHaveCount(0);
  await expectAxeClean(page, "job page: crashed crawl");
  const before = stubCalls().length;
  const [res] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/api/queue") && r.request().method() === "POST"),
    page.getByRole("button", { name: "Resume" }).click(),
  ]);
  expect(res.request().postDataJSON()).toEqual({ action: "resume", setId: SET, sessionLimitSec: 900, maxChunks: 20 });
  const { jobId } = (await res.json()) as { jobId: string };
  jobs.add(jobId);
  expect(stubCalls().slice(before)).toEqual([{
    argv: ["queue", "add", `--set=${SET}`, "--mode=full", "--session-limit=900", "--repeat=until-empty", "--max-chunks=20", "--source=ui", "--json"],
    caller: "ui",
  }]);
  await expect(page).toHaveURL(new RegExp(`/jobs/${jobId}$`));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Crawl chunk");
  end(jobId);
});

test("AC7: a cross-origin POST, a non-JSON content type or a non-loopback Host gets 403 / 415 / 403 and never spawns", async () => {
  const before = stubCalls().length;
  const body = JSON.stringify({ action: "resume", setId: SET, sessionLimitSec: 900, maxChunks: 20 });
  const guarded: [Record<string, string>, number][] = [
    [{ Origin: "http://evil.example" }, 403],
    [{ "Sec-Fetch-Site": "cross-site" }, 403],
    [{ "Content-Type": "text/plain" }, 415],
    [{ "Content-Type": "application/x-www-form-urlencoded" }, 415],
    [{ Host: `evil.example:${E2E_PORT}`, Origin: `http://evil.example:${E2E_PORT}` }, 403],
  ];
  for (const [headers, status] of guarded) expect((await post(body, headers)).status, JSON.stringify(headers)).toBe(status);
  expect((await raw({ method: "POST", path: "/api/queue", headers: { "Content-Type": "application/json" }, body })).status, "no Origin").toBe(403);
  expect((await raw({ method: "GET", path: "/api/queue" })).status).toBe(405);
  expect(stubCalls().length, "no process was spawned").toBe(before);
});

test("SEC MOD-3: no request carried a Next-Action header, and no file under ui/ has a use-server directive", async () => {
  expect(nextActions).toEqual([]);
  const found: string[] = [];
  const walk = (dir: string): void => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name === "node_modules" || e.name === ".next" || e.name === "test-results") continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(tsx?|jsx?|mjs|cjs)$/.test(e.name) && /^\s*["']use server["']/m.test(fs.readFileSync(p, "utf8"))) found.push(p);
    }
  };
  walk(path.join(REPO, "ui"));
  expect(found).toEqual([]);
});
