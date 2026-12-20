import { expect, test, type Page } from "@playwright/test";
import type { JobErrorCode } from "../../src/jobs.ts";
import { ERROR_TEXT } from "../lib/job-messages";
import fs from "node:fs";
import path from "node:path";
import { E2E_HOME } from "./env";
import { axe, axeViolationsSoFar, jobStatus, newJobId, raw, readJob, stubCalls, writeJob } from "./helpers";

// The job progress page: the designed state walk, the cancel spawn's exact argv, every JobErrorCode's
// designed message (never the raw one), polling that stops at a terminal state, and an axe scan of
// every page and state (light and dark). Spec: .pHive/epics/ui-complexity-scoring/specs/ui-scaffold-guards.feature

const SCHEMES = ["light", "dark"] as const;

/** Scans the page in both colour schemes; the story's metric is the sum over every scan. */
async function expectAxeClean(page: Page, what: string) {
  for (const colorScheme of SCHEMES) {
    await page.emulateMedia({ colorScheme });
    expect(await axe(page), `${what} (${colorScheme})`).toEqual([]);
  }
  await page.emulateMedia({ colorScheme: "light" });
}

test.afterAll(() => {
  // The story's metric: ui.axe_violations.shell_and_jobs.
  console.log(`AXE_VIOLATIONS_TOTAL=${axeViolationsSoFar()}`);
});

test("the shell and the home page are axe-clean, with landmarks and a skip link", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("banner")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Primary" })).toBeVisible();
  await expect(page.getByRole("main")).toBeVisible();
  // Pass 1 (option C): '/' is the Inbox tab of the primary nav.
  await expect(page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: /^Inbox/ })).toHaveAttribute("aria-current", "page");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
  await expectAxeClean(page, "/");
});

test("the 404 page is axe-clean", async ({ page }) => {
  const res = await page.goto("/jobs/20261120T000000Z-zzzz");
  expect(res?.status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1, name: "Not found" })).toBeVisible();
  await expectAxeClean(page, "404");
});

test("queued -> running 3 of 10 -> Cancel -> cancelled, with one POST, the exact argv, and polling that stops", async ({ page }) => {
  const id = newJobId();
  writeJob(jobStatus(id));
  const gets: number[] = [];
  const posts: string[] = [];
  page.on("request", (r) => {
    if (!r.url().endsWith(`/api/jobs/${id}`)) return;
    if (r.method() === "GET") gets.push(Date.now());
    if (r.method() === "POST") posts.push(r.postData() ?? "");
  });

  await page.goto(`/jobs/${id}`);
  const status = page.getByRole("region", { name: "Job status" });
  await expect(page.locator(".title-row .badge")).toHaveText("Queued");
  await expect(status).toContainText("Waiting to start.");
  await expect(page).toHaveTitle(new RegExp(`^Queued · Job ${id}`));
  await expectAxeClean(page, "queued");

  writeJob(jobStatus(id, { state: "running", startedAt: "2026-11-20T10:15:04Z", pid: process.pid, heartbeatAt: new Date().toISOString(), progress: { phase: "crawl", done: 3, total: 10, frontier: 48 } }));
  const bar = page.getByRole("progressbar", { name: "Job progress" });
  await expect(bar).toHaveAttribute("aria-valuenow", "3");
  await expect(bar).toHaveAttribute("aria-valuemax", "10");
  await expect(page.locator(".title-row .badge")).toHaveText("Running");
  await expect(status).toContainText("3 of 10");
  await expectAxeClean(page, "running");

  const before = stubCalls().length;
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.locator(".title-row .badge")).toHaveText("Cancelled");
  await expect(status).toContainText("You cancelled this job. Nothing partial was saved.");
  await expect(page).toHaveTitle(new RegExp(`^Cancelled · Job ${id}`));

  expect(posts).toEqual([JSON.stringify({ action: "cancel" })]);
  const calls = stubCalls().slice(before);
  expect(calls).toEqual([{ argv: ["jobs", "cancel", "--json", "--", id], caller: "ui" }]);
  expect(readJob(id).state).toBe("cancelled");
  await expectAxeClean(page, "cancelled");

  // Terminal: no GET after the cancelled state was shown.
  const getsAtTerminal = gets.length;
  await page.waitForTimeout(2500);
  expect(gets.length).toBe(getsAtTerminal);
  expect(posts.length).toBe(1);
});

test("cancel requested: designed text and a disabled Cancel that keeps focus", async ({ page }) => {
  const id = newJobId();
  writeJob(jobStatus(id, { state: "running", startedAt: "2026-11-20T10:15:04Z", cancelRequested: true, progress: { phase: "crawl", done: 5, total: 10 } }));
  await page.goto(`/jobs/${id}`);
  await expect(page.locator(".title-row .badge")).toHaveText("Cancel requested");
  await expect(page.getByText("Stopping after the current step.")).toBeVisible();
  const button = page.getByRole("button", { name: "Cancel requested" });
  await expect(button).toHaveAttribute("aria-disabled", "true");
  const before = stubCalls().length;
  // Playwright refuses to click an aria-disabled control, so press it from the keyboard.
  await button.focus();
  await page.keyboard.press("Enter");
  await expect(button).toBeFocused();
  await page.waitForTimeout(300);
  expect(stubCalls().length).toBe(before);
  await expectAxeClean(page, "cancel requested");
});

test("running with no total: indeterminate bar with aria-valuetext", async ({ page }) => {
  const id = newJobId();
  writeJob(jobStatus(id, { state: "running", startedAt: "2026-11-20T10:15:04Z", progress: { phase: "full", done: 212, total: null, frontier: 48, states: 212 } }));
  await page.goto(`/jobs/${id}`);
  const bar = page.getByRole("progressbar", { name: "Job progress" });
  await expect(bar).toHaveAttribute("aria-valuetext", "212 states explored · frontier 48");
  await expectAxeClean(page, "running, no total");
});

test("done: Finished in n s.", async ({ page }) => {
  const id = newJobId();
  writeJob(jobStatus(id, { kind: "measure", member: null, state: "done", startedAt: "2026-11-20T10:15:04Z", finishedAt: "2026-11-20T10:15:46Z", exitCode: 0, lastRunDir: "/pantheon/x/runs/flayr-run-1" }));
  await page.goto(`/jobs/${id}`);
  await expect(page.locator(".title-row .badge")).toHaveText("Done");
  await expect(page.getByText("Finished in 42 s.")).toBeVisible();
  await expect(page.getByRole("link", { name: "flayr-run-1" })).toHaveAttribute("href", "/snapshots/flayr-run-1/states");
  await expectAxeClean(page, "done");
});

const CODES = Object.keys(ERROR_TEXT) as JobErrorCode[];

for (const code of CODES) {
  test(`failed with ${code}: the designed message, never the raw one`, async ({ page }) => {
    // Ten since the queue's own failure codes (app-unreachable, sign-in-failed; db737a5), which left
    // this count at 8 and failed every case on the base branch.
    expect(CODES).toHaveLength(10);
    const id = newJobId();
    const rawText = `RAW-ERROR-TEXT-${code} stderr: Traceback /pantheon/secret`;
    writeJob(jobStatus(id, { state: "failed", startedAt: "2026-11-20T10:15:04Z", finishedAt: "2026-11-20T10:16:00Z", exitCode: 1, error: { code, message: rawText } }));
    await page.goto(`/jobs/${id}`);
    const status = page.getByRole("region", { name: "Job status" });
    await expect(page.locator(".title-row .badge")).toHaveText(ERROR_TEXT[code].title);
    await expect(status).toContainText(ERROR_TEXT[code].message);
    expect(await page.content()).not.toContain("RAW-ERROR-TEXT");
    // Not in the server-rendered HTML or its RSC payload either.
    const html = await raw({ path: `/jobs/${id}` });
    expect(html.status).toBe(200);
    expect(html.body).not.toContain("RAW-ERROR-TEXT");
    expect(html.body).not.toContain("/pantheon/secret");
    await expectAxeClean(page, `failed ${code}`);
  });
}

// A status file written by a newer Ariadne: a failed job whose error code this UI has no text for. The
// job page used to throw on it (no fallback in jobLabel and JobProgress); now every place that shows a
// failed job gives the generic designed text with the code, never the raw message (integration-fixes-3).
test("failed with an error code this UI does not know: a generic designed title with the code, never the raw message", async ({ page }) => {
  const id = newJobId();
  const code = "from-a-newer-ariadne";
  const title = `Job failed with error code ${code}`;
  writeJob(jobStatus(id, { state: "failed", startedAt: "2026-11-20T10:15:04Z", finishedAt: "2026-11-20T10:16:00Z", exitCode: 1, error: { code: code as JobErrorCode, message: "RAW-ERROR-TEXT stderr: /pantheon/secret" } }));
  try {
    await page.goto(`/jobs/${id}`);
    await expect(page.locator("[data-route-error]")).toHaveCount(0);
    await expect(page.locator(".title-row .badge")).toHaveText(title);
    await expect(page).toHaveTitle(`${title} · Job ${id} · Ariadne`);
    const status = page.getByRole("region", { name: "Job status" });
    await expect(status.locator(".job-error-title")).toHaveText(title);
    await expect(status).toContainText("This version of Ariadne has no text for this error code");
    expect(await page.content()).not.toContain("RAW-ERROR-TEXT");
    await expectAxeClean(page, "failed with an unknown code");
    // The inbox and the Jobs page name it the same way.
    await page.goto("/");
    await expect(page.locator(`a[href="/jobs/${id}"]`).first()).toContainText(title);
  } finally {
    fs.rmSync(path.join(E2E_HOME, "jobs", `${id}.json`), { force: true });
  }
});

test("a corrupt status file: the designed error panel, never its text, and the API answers internal", async ({ page }) => {
  const id = newJobId();
  fs.writeFileSync(path.join(E2E_HOME, "jobs", `${id}.json`), '{"id": "RAW-CORRUPT-BYTES", not json');
  const res = await page.goto(`/jobs/${id}`);
  expect(res?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1, name: "Could not read job status" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Retry" })).toHaveAttribute("href", `/jobs/${id}`);
  expect(await page.content()).not.toContain("RAW-CORRUPT-BYTES");
  expect(await page.content()).not.toMatch(/CorruptJobError|not JSON/);
  await expectAxeClean(page, "corrupt status");
  const api = await raw({ path: `/api/jobs/${id}` });
  expect(api.status).toBe(500);
  expect(JSON.parse(api.body)).toEqual({ ok: false, error: { code: "internal" } });
});
