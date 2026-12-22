// The States table's C11 budgets (t-049, story perf-states-pagination): HTML bytes and DOM nodes of the
// States table at 5,000 states, against one page of rows.
// Spec: .pHive/epics/ui-quality-passes/specs/perf-states-pagination.feature
//
// Runs only in the `perf` project of playwright.sandbox.config.ts, against a running `perf` sandbox
// instance that serves `synthetic-5000` (docs/ui-quality/perf-baseline.md, section 2):
//   scripts/env.sh scripts/ui-sandbox.sh start --build <sha> --mode perf --data local-real \
//     --source /pantheon/scratch/ariadne/ui-quality/synthetic-5000 --port <3310-3399>
//   cd ui && ARIADNE_SANDBOX_STATE=<instance>/state.json ../scripts/env.sh \
//     npx playwright test --config playwright.sandbox.config.ts --project perf e2e/perf/states-budget.spec.ts
//   scripts/env.sh scripts/ui-sandbox.sh stop <instance>/state.json
// The base URL is the state file's base_url only (C6; the config checks the pid and a GET first); the
// snapshot is the set's desktop member, found by id in the instance's runs/sets/*/set.json.
//
// What is asserted comes from scripts/perf/budgets.json (C11), never from this file: every row whose
// asserted_in is this file and whose value or reference is not null, whatever its metric (a metric this
// file cannot measure fails, it is never skipped). A row with a null value is reported only. A reference
// `<id>@one-page` is that row's baseline at one page of rows: the `@one-page` line of the States table in
// docs/ui-quality/perf-baseline.md (table 3a; the 10x set, 200 states), read here with its row count, which
// must equal STATES_PAGE_SIZE so the budget compares one page with one page.
//
// Measured as the baseline did (perf-baseline.md section 9): html_bytes is the navigation entry's
// decodedBodySize, dom_nodes is document.getElementsByTagName("*").length after load. Transfer bytes,
// the CDP task, script and layout times, the wall time and the load average are printed as [report]
// lines, never asserted (locked decision 8). Nothing printed is crawled text: ids, counts and times only.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { STATES_PAGE_SIZE } from "../../lib/columns";
import { readSandboxState, REPO_ROOT } from "../sandbox-state";

const THIS_SPEC = "ui/e2e/perf/states-budget.spec.ts";
const BUDGETS_FILE = path.join(REPO_ROOT, "scripts", "perf", "budgets.json");
const BASELINE_DOC = path.join(REPO_ROOT, "docs", "ui-quality", "perf-baseline.md");

// ---------- C11: scripts/perf/budgets.json ----------

interface BudgetRow {
  id: string; metric: string; view: string; comparator: string; value?: number | null; reference?: string | null;
  factor?: number; seed: string; at_states: number | null; asserted_in: string | null;
}
const REQUIRED = ["id", "metric", "view", "comparator", "seed", "at_states", "asserted_in"];
const OPTIONAL = ["value", "reference", "factor"];

/** budgets.json as C11 has it: schema 1, rows of the one shape; an unknown schema or key is refused. */
function readBudgets(): BudgetRow[] {
  const doc = JSON.parse(fs.readFileSync(BUDGETS_FILE, "utf8")) as { schema?: unknown; budgets?: unknown };
  const top = Object.keys(doc).sort().join(",");
  if (top !== "budgets,schema") throw new Error(`${BUDGETS_FILE}: keys ${top}, expected budgets and schema`);
  if (doc.schema !== 1) throw new Error(`${BUDGETS_FILE}: unknown schema ${JSON.stringify(doc.schema)}`);
  if (!Array.isArray(doc.budgets)) throw new Error(`${BUDGETS_FILE}: budgets is not a list`);
  return doc.budgets.map((b: Record<string, unknown>, i: number) => {
    for (const k of Object.keys(b)) if (!REQUIRED.includes(k) && !OPTIONAL.includes(k)) throw new Error(`${BUDGETS_FILE}: row ${i} has unknown key ${k}`);
    for (const k of REQUIRED) if (!(k in b)) throw new Error(`${BUDGETS_FILE}: row ${i} has no ${k}`);
    if (("value" in b) === ("reference" in b)) throw new Error(`${BUDGETS_FILE}: row ${i} needs exactly one of value and reference`);
    return b as unknown as BudgetRow;
  });
}

// ---------- the `@one-page` reference: docs/ui-quality/perf-baseline.md table 3a ----------

const COLUMN_OF_METRIC: Record<string, string> = { html_bytes: "HTML bytes", dom_nodes: "DOM nodes" };
const cellsOf = (line: string): string[] => line.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
const numberOf = (cell: string): number => Number(cell.replace(/[*`,\s]/g, ""));

/** The baseline value of `<budgetId>@one-page` and the row count it was measured at. */
function onePageReference(budgetId: string, metric: string): { value: number; rows: number } {
  const column = COLUMN_OF_METRIC[metric];
  if (!column) throw new Error(`no baseline column for metric ${metric}`);
  const lines = fs.readFileSync(BASELINE_DOC, "utf8").split("\n");
  const head = lines.findIndex((l) => l.startsWith("| C11 Budget ID |") && l.includes(`| ${column} |`));
  if (head < 0) throw new Error(`${BASELINE_DOC}: no baseline table with a "${column}" column`);
  const col = cellsOf(lines[head]).indexOf(column);
  const after = lines.slice(head + 2);
  const end = after.findIndex((l) => !l.startsWith("|"));
  const table = end < 0 ? after : after.slice(0, end);
  const hits = table.filter((l) => {
    const c = cellsOf(l);
    return c[0].includes(`\`${budgetId}\``) && (c[2] ?? "").includes("`@one-page`");
  });
  if (hits.length !== 1) throw new Error(`${BASELINE_DOC}: ${hits.length} @one-page rows for ${budgetId}, expected 1`);
  const cells = cellsOf(hits[0]);
  const value = numberOf(cells[col]);
  const rows = Number(cells[2].match(/\((\d[\d,]*)\s*,\s*`@one-page`\)/)?.[1]?.replace(/,/g, ""));
  if (!Number.isFinite(value) || value <= 0 || !Number.isInteger(rows)) throw new Error(`${BASELINE_DOC}: unreadable @one-page row for ${budgetId}`);
  return { value, rows };
}

/** The limit a row asserts: its value, or factor × its resolved reference; null when there is none (reported only). */
function limitOf(row: BudgetRow): { limit: number | null; why: string; ref: { value: number; rows: number } | null } {
  if ("value" in row) return row.value === null || row.value === undefined
    ? { limit: null, why: "value null: reported, not asserted", ref: null }
    : { limit: row.value, why: `value ${row.value}`, ref: null };
  if (row.reference === null || row.reference === undefined) return { limit: null, why: "reference null: reported, not asserted", ref: null };
  const m = row.reference.match(/^(.+)@one-page$/);
  if (!m) throw new Error(`budget ${row.id}: reference ${row.reference} is not <id>@one-page`);
  const ref = onePageReference(m[1], row.metric);
  const factor = row.factor ?? 1;
  return { limit: factor * ref.value, why: `${factor} × ${row.reference} (${ref.value} at ${ref.rows} rows)`, ref };
}

// ---------- the served set ----------

/** The desktop member of the instance's one crawl set, and the set id (ids only, from set.json). */
function servedMember(runs: string): { setId: string; snapshotId: string } {
  const setsDir = path.join(runs, "sets");
  const sets = fs.existsSync(setsDir) ? fs.readdirSync(setsDir).filter((d) => fs.existsSync(path.join(setsDir, d, "set.json"))) : [];
  if (sets.length !== 1) throw new Error(`the perf instance serves ${sets.length} crawl sets under runs/sets, expected 1 (synthetic-5000)`);
  const manifest = JSON.parse(fs.readFileSync(path.join(setsDir, sets[0], "set.json"), "utf8")) as { id: string; members: { viewportName: string; snapshotId: string }[] };
  const member = manifest.members.find((m) => m.viewportName === "desktop") ?? manifest.members[0];
  if (!member) throw new Error(`set ${manifest.id} has no member`);
  return { setId: manifest.id, snapshotId: member.snapshotId };
}

const r2 = (n: number): number => Math.round(n * 100) / 100;

test("C11: the States table at 5,000 states is within its one-page budgets (HTML bytes, DOM nodes)", async ({ page }) => {
  test.setTimeout(300_000);
  const state = readSandboxState();
  expect(state.mode, "a perf instance").toBe("perf");
  const mine = readBudgets().filter((b) => b.asserted_in === THIS_SPEC);
  expect(mine.length, "budgets.json gives this spec at least one row").toBeGreaterThan(0);
  expect([...new Set(mine.map((b) => b.view))]).toEqual(["states-table"]);
  const seeds = [...new Set(mine.map((b) => b.seed))];
  const atStates = [...new Set(mine.map((b) => b.at_states))];
  expect(seeds.length).toBe(1);
  expect(atStates.length).toBe(1);

  const { setId, snapshotId } = servedMember(state.runs);
  expect(setId.startsWith(`${seeds[0]}-`), `the instance serves ${setId}; the budgets name seed ${seeds[0]}`).toBe(true);

  // The table view (view=all), page one: the URL an old link opens.
  const url = `/snapshots/${encodeURIComponent(snapshotId)}/states?view=all`;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  const load1Start = os.loadavg()[0];
  const t0 = Date.now();
  const res = await page.goto(url, { waitUntil: "load", timeout: 240_000 });
  expect(res?.status()).toBe(200);
  await page.waitForTimeout(300);
  const wallMs = Date.now() - t0;
  const metrics = Object.fromEntries(((await cdp.send("Performance.getMetrics")).metrics as { name: string; value: number }[]).map((m) => [m.name, m.value]));
  const got = await page.evaluate(() => {
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    const h1 = document.querySelector("h1")?.textContent ?? "";
    return {
      htmlBytes: nav?.decodedBodySize ?? -1,
      transferBytes: nav?.transferSize ?? -1,
      domNodes: document.getElementsByTagName("*").length,
      tableRows: document.querySelectorAll("table#states-table tbody tr[data-state-id]").length,
      // "States · 5000": the count only.
      total: Number(h1.match(/·\s*(\d+)\s*$/)?.[1] ?? NaN),
    };
  });
  const measured: Record<string, number> = { html_bytes: got.htmlBytes, dom_nodes: got.domNodes };

  expect(got.total, "states in the served member").toBe(atStates[0]);
  expect(got.tableRows, "rows rendered on page one").toBeLessThanOrEqual(STATES_PAGE_SIZE);

  console.log(`[report] states-table at ${got.total} states, ${got.tableRows} rows on the page (STATES_PAGE_SIZE ${STATES_PAGE_SIZE}): `
    + `html_bytes ${got.htmlBytes}, transfer_bytes ${got.transferBytes}, dom_nodes ${got.domNodes}; `
    + `CDP task ${r2((metrics.TaskDuration ?? 0) * 1000)} ms, script ${r2((metrics.ScriptDuration ?? 0) * 1000)} ms, layout ${r2((metrics.LayoutDuration ?? 0) * 1000)} ms, `
    + `wall ${wallMs} ms (reported, never asserted); load1 ${r2(load1Start)} -> ${r2(os.loadavg()[0])}`);

  for (const row of mine) {
    const value = measured[row.metric];
    if (value === undefined) throw new Error(`budget ${row.id}: this spec has no measure for metric ${row.metric}`);
    const { limit, why, ref } = limitOf(row);
    if (limit === null) {
      console.log(`[report] ${row.id}: ${row.metric} ${value} (${why})`);
      continue;
    }
    expect(row.comparator, `budget ${row.id}: comparator`).toBe("<=");
    console.log(`[report] ${row.id}: ${row.metric} ${value} <= ${Math.floor(limit)} (${why})${ref ? `; ratio to one page ${(value / ref.value).toFixed(3)}` : ""}`);
    if (ref) expect(STATES_PAGE_SIZE, `budget ${row.id}: the page size (${STATES_PAGE_SIZE} rows) must be the reference's row count (${ref.rows} rows)`).toBe(ref.rows);
    expect(value, `budget ${row.id}: ${row.metric} ${value} at ${got.total} states (${got.tableRows} rows on the page) against ${why}`).toBeLessThanOrEqual(limit);
  }
});
