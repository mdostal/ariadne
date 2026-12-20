// The App graph's C11 budget (story perf-graph-layout-cache, t-047): a second visit to an unchanged
// graph runs no layout. Runs in the `perf` project of playwright.sandbox.config.ts against a sandbox
// instance (see that file's header for the commands); the base URL comes from the C6 state file only.
//
// Asserted: every scripts/perf/budgets.json row of view app-graph that names this file and has a value
// or a reference (today one row, graph-second-visit-layout-runs: layout_runs <= 0 on the second visit).
// A row whose value is null is reported, not asserted. Also asserted, as counts: the first visit runs one
// layout, the second starts no worker and draws the same positions.
// Reported, never asserted: browser Task, Script and Layout ms of each visit (CDP Performance.getMetrics,
// as in docs/ui-quality/perf-baseline.md), the server process's CPU ms (/proc/<pid>/stat), this runner's
// process.cpuUsage(), wall ms and the 1-minute load average.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test, type CDPSession, type Page } from "@playwright/test";
import { readSandboxState, REPO_ROOT, seedIndexPath } from "../sandbox-state";
import { loadBrowserInputs } from "../mobile/inputs";

const THIS_FILE = "ui/e2e/perf/graph-budget.spec.ts";
const VIEW = "app-graph";
const BUDGETS = path.join(REPO_ROOT, "scripts", "perf", "budgets.json");

interface BudgetRow {
  id: string;
  metric: string;
  view: string;
  comparator: string;
  value?: number | null;
  reference?: string;
  factor?: number;
  seed: string;
  at_states: number | null;
  asserted_in: string | null;
}

/** Reads budgets.json (C11): schema 1, known keys only, exactly one of value and reference per row. */
function readBudgets(file: string): BudgetRow[] {
  const doc = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>;
  const top = Object.keys(doc).sort().join(",");
  if (top !== "budgets,schema") throw new Error(`${file}: keys ${top}, not budgets and schema`);
  if (doc.schema !== 1) throw new Error(`${file}: schema ${JSON.stringify(doc.schema)}, not 1`);
  if (!Array.isArray(doc.budgets)) throw new Error(`${file}: budgets is not a list`);
  const required = ["id", "metric", "view", "comparator", "seed", "at_states", "asserted_in"];
  const allowed = new Set([...required, "value", "reference", "factor"]);
  return doc.budgets.map((b: Record<string, unknown>, i: number) => {
    for (const k of Object.keys(b)) if (!allowed.has(k)) throw new Error(`${file}: budget ${i} has an unknown key ${k}`);
    for (const k of required) if (!(k in b)) throw new Error(`${file}: budget ${i} has no ${k}`);
    if (("value" in b) === ("reference" in b)) throw new Error(`${file}: budget ${i} needs exactly one of value and reference`);
    return b as unknown as BudgetRow;
  });
}

const COMPARE: Record<string, (a: number, b: number) => boolean> = { "<=": (a, b) => a <= b, "<": (a, b) => a < b, "==": (a, b) => a === b };

const state = readSandboxState();
const rows = readBudgets(BUDGETS).filter((r) => r.view === VIEW && r.asserted_in === THIS_FILE);

/** The app-graph view's loaded page (C16) on the fixture seed; null on a local-real perf instance. */
function graphPath(): string | null {
  if (state.perfOnly) return null;
  const view = loadBrowserInputs(seedIndexPath(state)).views.find((v) => v.id === VIEW);
  const loaded = view?.page_states?.find((p) => p.name === "loaded");
  if (!loaded) throw new Error(`the manifest's ${VIEW} view has no loaded page state`);
  return loaded.path;
}

interface Visit {
  layoutRuns: number;
  cache: string | null;
  positions: string | null;
  workers: number;
  wallMs: number;
  taskMs: number;
  scriptMs: number;
  layoutMs: number;
  serverCpuMs: number | null;
  runnerCpuMs: number;
  load1: number;
}

/** utime + stime of `pid` in ms, or null when /proc cannot be read. */
function procCpuMs(pid: number): number | null {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    const f = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    return ((Number(f[11]) + Number(f[12])) * 1000) / 100; // USER_HZ is 100 on Linux
  } catch {
    return null;
  }
}

async function metrics(cdp: CDPSession): Promise<Record<string, number>> {
  const { metrics: m } = await cdp.send("Performance.getMetrics");
  return Object.fromEntries(m.map((x) => [x.name, x.value]));
}

async function visit(page: Page, cdp: CDPSession, url: string): Promise<Visit> {
  let workers = 0;
  const onWorker = () => (workers += 1);
  page.on("worker", onWorker);
  const before = await metrics(cdp);
  const server0 = procCpuMs(state.pid);
  const runner0 = process.cpuUsage();
  const t0 = performance.now();
  const res = await page.goto(url);
  expect(res?.status()).toBe(200);
  const canvas = page.locator("[data-graph-canvas]");
  await expect(canvas).toHaveAttribute("data-layout", "ready", { timeout: 120_000 });
  await expect(canvas).toHaveAttribute("data-node-positions", /\S/);
  // The first visit's write must land before the second visit reads.
  await expect(canvas).toHaveAttribute("data-layout-cache", /^(hit|stored|off)$/);
  const wallMs = performance.now() - t0;
  const runner = process.cpuUsage(runner0);
  const server1 = procCpuMs(state.pid);
  const after = await metrics(cdp);
  page.off("worker", onWorker);
  // Metrics are per renderer and may restart on navigation: a negative delta means "since the navigation".
  const delta = (k: string) => {
    const d = (after[k] ?? 0) - (before[k] ?? 0);
    return (d >= 0 ? d : after[k] ?? 0) * 1000;
  };
  return {
    layoutRuns: Number(await canvas.getAttribute("data-layout-runs")),
    cache: await canvas.getAttribute("data-layout-cache"),
    positions: await canvas.getAttribute("data-node-positions"),
    workers,
    wallMs: Math.round(wallMs),
    taskMs: Math.round(delta("TaskDuration")),
    scriptMs: Math.round(delta("ScriptDuration")),
    layoutMs: Math.round(delta("LayoutDuration")),
    serverCpuMs: server0 === null || server1 === null ? null : Math.round(server1 - server0),
    runnerCpuMs: Math.round((runner.user + runner.system) / 1000),
    load1: Math.round(os.loadavg()[0] * 100) / 100,
  };
}

test.describe(`C11 budgets of view ${VIEW}`, () => {
  test("a second visit to an unchanged graph runs no layout (graph-second-visit-layout-runs)", async ({ page }) => {
    const p = graphPath();
    test.skip(p === null, "the rows of this view are defined on the sandbox seed; a local-real perf instance has no seed index");
    expect(rows.map((r) => r.id), "budgets.json names this file for the row").toContain("graph-second-visit-layout-runs");
    const url = new URL(p!, state.base_url).toString();
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Performance.enable");

    const first = await visit(page, cdp, url);
    expect(first.layoutRuns, "a first visit in a fresh context runs one layout").toBe(1);
    expect(first.cache, "the first visit stored its positions").toBe("stored");
    expect(first.workers, "the first visit started the layout worker").toBe(1);

    const second = await visit(page, cdp, url);
    expect(second.cache, "the second visit read the stored positions").toBe("hit");
    expect(second.workers, "no worker on the second visit").toBe(0);
    await expect.poll(() => page.locator("[data-graph-canvas]").getAttribute("data-node-positions")).toBe(first.positions);

    const measured: Record<string, number> = { layout_runs: second.layoutRuns };
    for (const row of rows) {
      const value = measured[row.metric];
      if (value === undefined) throw new Error(`budget ${row.id}: metric ${row.metric} is not measured by ${THIS_FILE}`);
      if (row.value === null) {
        console.log(`[perf] budget ${row.id}: ${row.metric} = ${value} (value null: reported, not asserted)`);
        continue;
      }
      if (row.value === undefined) throw new Error(`budget ${row.id}: a reference row (${row.reference}) is not defined for ${VIEW}`);
      const cmp = COMPARE[row.comparator];
      if (!cmp) throw new Error(`budget ${row.id}: unknown comparator ${row.comparator}`);
      expect(cmp(value, row.value), `budget ${row.id}: ${row.metric} ${value} ${row.comparator} ${row.value}`).toBe(true);
    }

    // Reported, never asserted (locked decision 8).
    const { positions: _a, ...one } = first;
    const { positions: _b, ...two } = second;
    const report = { url: p, first: one, second: two };
    console.log(`[perf] ${VIEW} visits ${JSON.stringify(report)}`);
    await test.info().attach("graph-visits.json", { body: JSON.stringify(report, null, 2), contentType: "application/json" });
  });
});
