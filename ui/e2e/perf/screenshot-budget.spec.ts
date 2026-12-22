// Budget spec of perf-screenshot-route (t-038): C11 row `screenshot-graph-parses-per-view`
// (scripts/perf/budgets.json), whose limit is a reference: the number of distinct snapshots on the view.
//
// Method (the baseline's, made exact by this story's counter): load a view in the browser, scroll it to
// the end so every lazy thumbnail is requested, and collect the /api/screenshot/<snapshot>/<state>
// requests it made. Then replay those requests in process through the read library, in a child process
// (node --import tsx; Playwright compiles this file to CommonJS and the read library is ES modules) over
// the instance's runs root and home from the C6 state file, and read the graph parses they caused from
// src/read/screenshot.ts screenshotGraphParses. No route, header or log line exposes the count over HTTP.
//
// Views: viewport-compare (thumbnails of each member: several snapshots) and flow-detail (step
// thumbnails of one member: several states of one snapshot), each at its seed page state `loaded`.
// Asserted: every budgets.json row naming this file in `asserted_in` with a value or a reference.
// Reported, never asserted: requests and bytes per view, the second (warm) replay, wall time, the
// load average. Runs in the `perf` project of ui/playwright.sandbox.config.ts against a perf instance
// of the frozen fixture seed.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { loadBrowserInputs } from "../mobile/inputs";
import { readSandboxState, seedIndexPath } from "../sandbox-state";

const REPO_ROOT = path.resolve(__dirname, "..", "..", "..");
const SPEC = "ui/e2e/perf/screenshot-budget.spec.ts";
const VIEWS = ["viewport-compare", "flow-detail"] as const;
const REFERENCE = "distinct_snapshots_on_view";

interface BudgetRow {
  id: string; metric: string; view: string; comparator: "<=" | "<" | ">=" | ">" | "=="; value?: number | null;
  reference?: string | null; factor?: number; seed: string; at_states: number | null; asserted_in: string | null;
}
const ROW_KEYS = new Set(["id", "metric", "view", "comparator", "value", "reference", "factor", "seed", "at_states", "asserted_in"]);

/** scripts/perf/budgets.json (C11): schema 1, one row shape; an unknown schema or key is refused. */
function readBudgets(): BudgetRow[] {
  const doc = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "scripts", "perf", "budgets.json"), "utf8")) as { schema?: unknown; budgets?: unknown };
  if (doc.schema !== 1) throw new Error(`budgets.json: schema ${String(doc.schema)}, not 1`);
  for (const k of Object.keys(doc)) if (k !== "schema" && k !== "budgets") throw new Error(`budgets.json: unknown key ${k}`);
  if (!Array.isArray(doc.budgets)) throw new Error("budgets.json: budgets is not a list");
  for (const row of doc.budgets as Record<string, unknown>[]) {
    for (const k of Object.keys(row)) if (!ROW_KEYS.has(k)) throw new Error(`budgets.json: row ${String(row.id)} has unknown key ${k}`);
  }
  return doc.budgets as BudgetRow[];
}

function holds(actual: number, comparator: BudgetRow["comparator"], limit: number): boolean {
  switch (comparator) {
    case "<=": return actual <= limit;
    case "<": return actual < limit;
    case ">=": return actual >= limit;
    case ">": return actual > limit;
    case "==": return actual === limit;
  }
}

// The child: replays [snapshot, state] pairs through createReadApi().loadScreenshot, twice.
const CHILD = `
import path from 'node:path';
const [repo, runsRoot, home, pairsJson] = process.argv.slice(1);
const { createReadApi } = await import(path.join(repo, 'src/read/index.ts'));
const { screenshotGraphParses } = await import(path.join(repo, 'src/read/screenshot.ts'));
const api = createReadApi({ runsRoot, home, curvesRepo: null });
const pairs = JSON.parse(pairsJson);
const replay = () => {
  const before = screenshotGraphParses.count, t = performance.now(), c = process.cpuUsage();
  let served = 0, refused = 0;
  for (const [snapshot, state] of pairs) {
    try { api.loadScreenshot(snapshot, state); served++; } catch { refused++; }
  }
  const cpu = process.cpuUsage(c);
  return { parses: screenshotGraphParses.count - before, served, refused, wallMs: performance.now() - t, cpuUs: cpu.user + cpu.system };
};
const first = replay();
const second = replay();
console.log(JSON.stringify({ first, second }));
`;

interface Replay { parses: number; served: number; refused: number; wallMs: number; cpuUs: number }

function replay(runs: string, home: string, pairs: [string, string][]): { first: Replay; second: Replay } {
  // NODE_OPTIONS is dropped: a Playwright worker's own loader hooks must not reach the child.
  const env = { ...process.env };
  delete env.NODE_OPTIONS;
  const r = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", CHILD, REPO_ROOT, runs, home, JSON.stringify(pairs)], {
    cwd: REPO_ROOT, env, encoding: "utf8", timeout: 300_000, maxBuffer: 16 * 1024 * 1024,
  });
  if (r.status !== 0) throw new Error(`the read-library child failed (exit ${r.status ?? r.signal ?? r.error?.message}):\n${r.stderr.trim()}`);
  return JSON.parse(r.stdout) as { first: Replay; second: Replay };
}

/** Scrolls to the end of the page in screen steps, so every lazy image comes into range, then waits for the network. */
async function scrollThrough(page: Page): Promise<void> {
  for (let i = 0; i < 200; i++) {
    const done = await page.evaluate(() => {
      window.scrollBy(0, window.innerHeight);
      return window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1;
    });
    if (done) break;
  }
  await page.waitForLoadState("networkidle");
}

const state = readSandboxState();

for (const viewId of VIEWS) {
  test(`screenshot-graph-parses-per-view: ${viewId} parses each distinct snapshot's graph once (C11)`, async ({ page }, testInfo) => {
    test.setTimeout(600_000);
    expect(state.mode, "a perf instance (C6 mode perf)").toBe("perf");
    expect(state.data, "the frozen fixture seed: synthetic sets carry no screenshots (perf-baseline.md note 2)").toBe("fixture");
    const rows = readBudgets().filter((r) => r.asserted_in === SPEC);
    expect(rows.map((r) => r.id)).toContain("screenshot-graph-parses-per-view");
    const view = loadBrowserInputs(seedIndexPath(state)).views.find((v) => v.id === viewId);
    const loaded = view?.page_states?.find((p) => p.name === "loaded");
    expect(loaded, `${viewId}: a loaded page state in the seed index`).toBeTruthy();

    const shots: { snapshot: string; state: string; bytes: number }[] = [];
    let requests = 0;
    let bytes = 0;
    page.on("response", async (res) => {
      requests += 1;
      const body = await res.body().catch(() => null);
      const n = body?.length ?? 0;
      bytes += n;
      const m = new URL(res.url()).pathname.match(/^\/api\/screenshot\/([^/]+)\/([^/]+)$/);
      if (m) shots.push({ snapshot: decodeURIComponent(m[1]), state: decodeURIComponent(m[2]), bytes: n });
    });
    const t0 = Date.now();
    const res = await page.goto(`${state.base_url}${loaded!.path}`, { waitUntil: "networkidle" });
    expect(res?.status(), `${viewId} at ${loaded!.path}`).toBe(200);
    const firstLoadShots = shots.length;
    await scrollThrough(page);
    const wallMs = Date.now() - t0;
    expect(shots.length, `${viewId}: the view requests thumbnails`).toBeGreaterThan(0);

    const pairs = shots.map((s) => [s.snapshot, s.state] as [string, string]);
    const distinct = new Set(pairs.map(([s]) => s)).size;
    const r = replay(state.runs, state.home, pairs);
    const report = {
      view: viewId, path: loaded!.path, build_sha: state.build_sha,
      screenshotRequests: shots.length, screenshotRequestsOnFirstLoad: firstLoadShots, distinctSnapshots: distinct,
      screenshotBytes: shots.reduce((a, s) => a + s.bytes, 0), requests, bytes,
      replay: r, browserWallMs: wallMs, loadavg: os.loadavg(),
    };
    await testInfo.attach(`screenshot-budget-${viewId}.json`, { body: JSON.stringify(report, null, 2), contentType: "application/json" });
    console.log(`screenshot-budget ${JSON.stringify(report)}`);

    for (const row of rows) {
      const limit = row.value ?? (row.reference === REFERENCE ? distinct * (row.factor ?? 1) : null);
      if (limit === null) continue; // a null row is reported, not asserted
      expect(holds(r.first.parses, row.comparator, limit), `${row.id} on ${viewId}: ${r.first.parses} parses ${row.comparator} ${limit}`).toBe(true);
    }
    expect(r.first.parses, "one parse per distinct snapshot on the view").toBe(distinct);
  });
}
