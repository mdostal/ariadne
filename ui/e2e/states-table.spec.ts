// ui-states-table: the States table at /snapshots/<id>/states (G1 brief, view 5a) on the production
// standalone build: relative colour from leafQuantiles, the curves selector and the score palette,
// the column picker and its presets, sorting, scope and member toggles, group by route, the badges,
// axe in light and dark, the XSS harness, and no tracked-file writes.
// Spec: .pHive/epics/ui-complexity-scoring/specs/ui-states-table.feature
// Pages (t-049, perf-states-pagination): .pHive/epics/ui-quality-passes/specs/perf-states-pagination.feature
//
// beforeAll writes the table fixture set (fixtures/make-table-set.ts: a desktop member with 3 states
// and a mobile member with 5, hand-written scores.json files) into E2E_RUNS; afterAll removes it, the
// curves file it copies into ARIADNE_HOME and the no-curves server it starts. For the pages tests it also
// writes a larger snapshot (PAGED_ID, PAGED_N states, more than two pages), derived in this file from the
// desktop member's files: no crawl set, coverage and items.links cycling through every kind of value. This file runs after
// scores-curves.spec.ts (alphabetical order, one worker), which also uses NO_REPO_CURVES_PORT.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import type { RunsSummary } from "./fixtures/make-runs";
import { E2E_CURVES_REPO, E2E_HOME, E2E_RUNS, NO_REPO_CURVES_PORT, RUNS_SUMMARY, STUB_BIN, STUB_LOG } from "./env";
import { armXss, expectNoXss, HOSTILE_TEXT, XSS_SNAPSHOT_ID, XSS_STATE_ID } from "./fixtures/hostile";
import { DESKTOP_STATES, MOBILE_STATES, TABLE_DESKTOP_ID, TABLE_MOBILE_ID, TABLE_SET_ID } from "./fixtures/table-set";
import { axe } from "./helpers";
import { STATES_PAGE_SIZE } from "../lib/columns";
import { loadBrowserInputs, thresholdValue } from "./mobile/inputs";

test.describe.configure({ mode: "serial" });

const UI = path.resolve(__dirname, "..");
const REPO = path.dirname(UI);
const SERVER = path.join(UI, ".next", "standalone", "ui", "server.js");
const TEST_CURVES = "scoring-curves@0-test";
const HOME_CURVES = path.join(E2E_HOME, "curves");
const DESKTOP = `/snapshots/${TABLE_DESKTOP_ID}/states`;
const MOBILE = `/snapshots/${TABLE_MOBILE_ID}/states`;
const D = DESKTOP_STATES.map((s) => s.id);
const M = MOBILE_STATES.map((s) => s.id);

let gitBefore = "";
let noRepo: ChildProcess | null = null;
/** axe violations over this file's scans (the story's metric ui.axe_violations.states_table). */
let violations = 0;

const gitStatus = (): string => spawnSync("git", ["status", "--porcelain"], { cwd: REPO, encoding: "utf8" }).stdout;
// ---------- the pages fixture (t-049) ----------

const PAGED_ID = "table-signed-out-paged-20261121T000000Z";
const PAGED = `/snapshots/${PAGED_ID}/states`;
/** Two full pages and a short third one. */
const PAGED_N = 2 * STATES_PAGE_SIZE + 37;
type PagedLinks = number | "n/a" | "failed" | null;
interface PagedState { id: string; route: string; coverage: "complete" | "partial" | "unexplored"; links: PagedLinks }
const PAGED_STATES: PagedState[] = Array.from({ length: PAGED_N }, (_, i) => ({
  id: `f${i.toString(16).padStart(15, "0")}`,
  route: `/p${String(i % 23).padStart(2, "0")}`,
  coverage: (["complete", "partial", "unexplored"] as const)[i % 3],
  // A third of the states have no value (n/a, failed, not measured); the rest repeat values, so ties occur.
  links: i % 9 === 0 ? "n/a" : i % 9 === 1 ? "failed" : i % 9 === 2 ? null : (i * 37) % 101,
}));
const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
/** The order sorting all states by items.links gives (the page's rule): values first, ties by route then id, no value last. */
function pagedOrder(dir: "asc" | "desc"): string[] {
  return [...PAGED_STATES].sort((a, b) => {
    const tie = cmp(a.route, b.route) || cmp(a.id, b.id);
    const av = typeof a.links === "number" ? a.links : null;
    const bv = typeof b.links === "number" ? b.links : null;
    if (av === null || bv === null) return av === bv ? tie : av === null ? 1 : -1;
    return (dir === "desc" ? bv - av : av - bv) || tie;
  }).map((s) => s.id);
}

/** Writes PAGED_ID from the desktop member's graph.json and scores.json (written by make-table-set.ts). */
function writePagedSnapshot(): void {
  const src = path.join(E2E_RUNS, TABLE_DESKTOP_ID);
  const graph = JSON.parse(fs.readFileSync(path.join(src, "graph.json"), "utf8"));
  const scores = JSON.parse(fs.readFileSync(path.join(src, "scores.json"), "utf8"));
  const baseState = graph.states[0];
  const baseScores = scores.states[D[0]];
  graph.snapshot = { ...graph.snapshot, id: PAGED_ID, crawlSet: null };
  graph.states = PAGED_STATES.map((s, i) => ({
    ...baseState, id: s.id, route: s.route, title: `Paged ${i}`, url: `http://127.0.0.1/paged/${i}`,
    explored: s.coverage !== "unexplored", actionsCapped: s.coverage === "partial" ? 1 : 0, depthCapped: false,
  }));
  const graphText = JSON.stringify(graph, null, 2);
  const states: Record<string, unknown> = {};
  PAGED_STATES.forEach((s, i) => {
    const entry = JSON.parse(JSON.stringify(baseScores));
    entry.route = s.route;
    entry.title = `Paged ${i}`;
    entry.coverage = s.coverage;
    const scopes = Object.keys(entry.leaves["items.links"]);
    if (s.links === null) delete entry.leaves["items.links"];
    else {
      const v = s.links === "n/a" ? { value: null, status: "n/a", coverage: null, error: null }
        : s.links === "failed" ? { value: null, status: "failed", coverage: null, error: "fixture: failed on purpose" }
          : { value: s.links, status: "ok", coverage: null, error: null };
      entry.leaves["items.links"] = Object.fromEntries(scopes.map((sc) => [sc, v]));
    }
    states[s.id] = entry;
  });
  const out = {
    ...scores, snapshotId: PAGED_ID, crawlSet: null, states,
    graphHash: createHash("sha256").update(Buffer.from(graphText)).digest("hex"),
  };
  const dir = path.join(E2E_RUNS, PAGED_ID);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(dir, "graph.json"), graphText);
  fs.writeFileSync(path.join(dir, "scores.json"), JSON.stringify(out));
}

const runs = (): RunsSummary => JSON.parse(fs.readFileSync(RUNS_SUMMARY, "utf8")) as RunsSummary;
const removeTableSet = (): void => {
  for (const p of [path.join(E2E_RUNS, "sets", TABLE_SET_ID), path.join(E2E_RUNS, TABLE_DESKTOP_ID), path.join(E2E_RUNS, TABLE_MOBILE_ID), path.join(E2E_RUNS, PAGED_ID)]) {
    fs.rmSync(p, { recursive: true, force: true });
  }
};

test.beforeAll(() => {
  gitBefore = gitStatus();
  removeTableSet();
  const r = spawnSync(process.execPath, ["--import", "tsx", "ui/e2e/fixtures/make-table-set.ts", E2E_RUNS], {
    cwd: REPO, encoding: "utf8", timeout: 120_000, env: { ...process.env, ARIADNE_RUNS: E2E_RUNS },
  });
  expect(r.status, `${r.stdout}${r.stderr}`).toBe(0);
  writePagedSnapshot();
  fs.rmSync(path.join(HOME_CURVES, `${TEST_CURVES}.json`), { force: true });
  fs.rmSync(path.join(HOME_CURVES, "current.json"), { force: true });
});

test.afterAll(() => {
  noRepo?.kill("SIGTERM");
  removeTableSet();
  fs.rmSync(path.join(HOME_CURVES, `${TEST_CURVES}.json`), { force: true });
  console.log(`[metric] ui.axe_violations.states_table = ${violations}`);
});

const SCHEMES = ["light", "dark"] as const;
async function expectAxeClean(page: Page, what: string): Promise<void> {
  for (const colorScheme of SCHEMES) {
    await page.emulateMedia({ colorScheme });
    const v = await axe(page);
    violations += v.length;
    expect(v, `${what} (${colorScheme})`).toEqual([]);
  }
  await page.emulateMedia({ colorScheme: "light" });
}

const row = (page: Page, stateId: string): Locator => page.locator(`tr[data-state-id="${stateId}"]`);
const cell = (page: Page, stateId: string, col: string): Locator => row(page, stateId).locator(`td[data-col="${col}"]`);
const header = (page: Page, col: string): Locator => page.locator(`th[data-sort-col="${col}"]`);
const rowOrder = (page: Page): Promise<(string | null)[]> =>
  page.locator("tbody tr[data-state-id]").evaluateAll((els) => els.map((e) => e.getAttribute("data-state-id")));
const LEAF_CELLS = 'td[data-col^="items."], td[data-col^="groupings."]';

async function open(page: Page, url: string): Promise<void> {
  const res = await page.goto(url);
  expect(res?.status(), url).toBe(200);
}

/** Opens the table view's View options, a closed disclosure at desktop too (fix-round-2-judged). */
async function showOptions(page: Page): Promise<void> {
  const d = page.locator("#states-options details.view-options");
  if (!(await d.evaluate((el) => (el as HTMLDetailsElement).open))) await d.locator(":scope > summary").click();
  await expect(d).toHaveAttribute("open", "");
}

test.describe("relative colour before calibration", () => {
  test("AC1/AC2: raw values with units, quintile bins of the within-set quantile, 'relative' headers and legend", async ({ page }) => {
    await open(page, `${DESKTOP}?curves=none&scope=page`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("States · 3");
    // AC2: items.controls page values 4, 9, 9 -> quantiles 1/6, 2/3, 2/3 -> Q1, Q4, Q4.
    const bins: string[] = [];
    for (const [i, v] of [[0, 4], [1, 9], [2, 9]] as const) {
      const mark = cell(page, D[i], "items.controls").locator('[data-palette="relative"]');
      await expect(mark).toContainText(`${v} controls`);
      await expect(mark).toContainText(", relative quintile");
      bins.push((await mark.getAttribute("data-bin")) ?? "");
    }
    expect(bins).toEqual(["1", "4", "4"]);
    await expect(cell(page, D[0], "items.controls")).toHaveText("Q14 controls, relative quintile 1 of 5");
    // Every raw-leaf cell: a relative mark with Q tag and value, or a dotted no-value mark with words.
    const cells = page.locator(LEAF_CELLS);
    const n = await cells.count();
    expect(n).toBe(3 * 6);
    for (let i = 0; i < n; i++) {
      const palette = await cells.nth(i).locator("[data-palette]").first().getAttribute("data-palette");
      expect(["relative", "none"]).toContain(palette);
      expect(((await cells.nth(i).innerText()) ?? "").trim().length).toBeGreaterThan(0);
    }
    await expect(cell(page, D[2], "items.links")).toHaveText("n/a (not counted)");
    // Headers: unit and the 'relative' tag on every raw-leaf column.
    for (const col of ["items.controls", "items.actions", "items.inputs", "items.links", "groupings.clusters", "groupings.landmarks"]) {
      await expect(header(page, col).locator("[data-tag]")).toHaveText("relative");
      await expect(header(page, col).locator(".unit")).toHaveText("count");
    }
    const legend = page.locator("[data-legend-relative]");
    await expect(legend.locator(".scale-legend-title")).toHaveText("relative (within-set quantile, not a score)");
    await expect(legend).toContainText("Q1 lowest fifth … Q5 highest fifth · desktop class · Whole page · 3 states");
    await expect(page.locator("[data-legend-score]")).toHaveCount(0);
    // No curves: family and complexity cells read "not yet calibrated".
    for (const id of D) {
      for (const col of ["family:items", "family:groupings", "complexity"]) await expect(cell(page, id, col)).toHaveText("not yet calibrated");
    }
    await expectAxeClean(page, "States table, default (relative)");
  });

  test("AC9: the partial-crawl notice, a coverage badge per row, and no stale badge on fresh scores", async ({ page }) => {
    await open(page, `${DESKTOP}?view=all`);
    await expect(page.getByRole("note").filter({ hasText: "Partial crawl." })).toContainText("1 complete · 1 partial · 1 unexplored");
    for (const s of DESKTOP_STATES) await expect(cell(page, s.id, "coverage")).toHaveText(s.coverage);
    await expect(cell(page, D[0], "coverage").locator('svg[aria-hidden="true"]')).toHaveCount(1);
    await expect(page.locator('[data-badge="stale"]')).toHaveCount(0);
  });

  test("AC9: a stale scores.json (set A's tablet, graph rewritten) shows 'Re-measure needed: graph changed' and keeps its values", async ({ page }) => {
    const { setA } = runs();
    await open(page, `/snapshots/${setA.members.tablet}/states?view=all`);
    await expect(page.locator('.title-row [data-badge="stale"]')).toHaveText("Re-measure needed: graph changed");
    await expect(page.locator('td[data-col="items.controls"] [data-palette]').first()).toBeVisible();
    await expectAxeClean(page, "States table, stale member");
  });
});

test.describe("curves", () => {
  test("AC3: with no curves source at all the selector has the single option 'none (uncalibrated)' and family/complexity read 'not yet calibrated'", async ({ page }) => {
    test.setTimeout(120_000);
    // The main server's ARIADNE_CURVES_REPO lists the test curves, so "no versions" needs a server without it.
    const env: NodeJS.ProcessEnv = {
      ...process.env, HOSTNAME: "127.0.0.1", PORT: String(NO_REPO_CURVES_PORT), NEXT_TELEMETRY_DISABLED: "1",
      ARIADNE_HOME: E2E_HOME, ARIADNE_RUNS: E2E_RUNS, ARIADNE_BIN: STUB_BIN, ARIADNE_STUB_LOG: STUB_LOG,
    };
    delete env.ARIADNE_CURVES_REPO;
    delete env.HOST;
    expect(fs.existsSync(HOME_CURVES) ? fs.readdirSync(HOME_CURVES) : []).toEqual([]);
    noRepo = spawn(process.execPath, [SERVER], { env, stdio: "ignore", shell: false });
    const base = `http://127.0.0.1:${NO_REPO_CURVES_PORT}`;
    await expect.poll(async () => {
      try {
        return (await fetch(`${base}/`)).status;
      } catch {
        return 0;
      }
    }, { timeout: 60_000 }).toBe(200);
    await open(page, `${base}${DESKTOP}?scope=page`);
    await expect(page.getByLabel("Curves").locator("option")).toHaveText(["none (uncalibrated)"]);
    await expect(page.locator("[data-scores]")).toHaveText("uncalibrated");
    for (const id of D) {
      for (const col of ["family:items", "family:groupings", "complexity"]) await expect(cell(page, id, col)).toHaveText("not yet calibrated");
    }
    noRepo.kill("SIGTERM");
    noRepo = null;
  });

  test("AC4: selecting the test curves switches calibrated cells to the score palette; items.inputs stays relative; scores.json unchanged", async ({ page }) => {
    const scoresFile = path.join(E2E_RUNS, TABLE_DESKTOP_ID, "scores.json");
    const before = fs.readFileSync(scoresFile);
    fs.mkdirSync(HOME_CURVES, { recursive: true, mode: 0o700 });
    fs.copyFileSync(path.join(E2E_CURVES_REPO, `${TEST_CURVES}.json`), path.join(HOME_CURVES, `${TEST_CURVES}.json`));
    await open(page, `${DESKTOP}?scope=page`);
    // The default ('current' with no pointer) is uncalibrated.
    await expect(page.getByLabel("Curves")).toHaveValue("none");
    await expect(page.getByLabel("Curves").locator("option")).toHaveText([TEST_CURVES, "none (uncalibrated)"]);
    await showOptions(page);
    await page.getByLabel("Curves").selectOption(TEST_CURVES);
    await page.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`curves=${encodeURIComponent(TEST_CURVES)}`));
    await expect(page.locator("[data-scores]")).toHaveText(TEST_CURVES);
    for (const col of ["items.controls", "items.actions", "groupings.landmarks"]) {
      await expect(header(page, col).locator("[data-tag]")).toHaveText("score");
      for (const id of D) {
        await expect(cell(page, id, col).locator('[data-palette="score"]')).toHaveText(/^score \d\.\d\d$/);
        await expect(cell(page, id, col).locator('[data-palette="plain"]')).toBeVisible();
      }
    }
    await expect(header(page, "items.inputs").locator("[data-tag]")).toHaveText("relative");
    for (const id of D) await expect(cell(page, id, "items.inputs").locator('[data-palette="relative"]')).toBeVisible();
    const items = cell(page, D[0], "family:items");
    await expect(items.locator('[data-palette="score"]')).toHaveText(/^score \d\.\d\d$/);
    await expect(items).toContainText("basic average");
    await expect(items).toContainText("2 of 13 leaves");
    await expect(cell(page, D[0], "complexity")).toContainText("basic average");
    await expect(cell(page, D[0], "complexity")).toContainText("3 of 4 families");  // items, groupings, connectivity (outDegree anchored); levels uncalibrated in the test curves
    const scoreLegend = page.locator("[data-legend-score]");
    await expect(scoreLegend.locator(".scale-legend-title")).toHaveText("score (basic average)");
    await expect(scoreLegend).toContainText(`curves: ${TEST_CURVES}`);
    await expect(page.locator("[data-legend-relative] .scale-legend-title")).toHaveText("relative (within-set quantile, not a score)");
    await expectAxeClean(page, "States table, curves selected");
    expect(fs.readFileSync(scoresFile).equals(before), "scores.json is byte-identical (no re-measure)").toBe(true);
  });
});

test.describe("read failures are named, never hidden", () => {
  test("a corrupt current.json: the scores still show, uncalibrated, with the curves notice", async ({ page }) => {
    const current = path.join(HOME_CURVES, "current.json");
    fs.mkdirSync(HOME_CURVES, { recursive: true, mode: 0o700 });
    fs.writeFileSync(current, "{ not json");
    try {
      await open(page, `${DESKTOP}?scope=page`);
      await expect(page.locator("[data-scores]")).toHaveText("uncalibrated (curves unavailable)");
      await expect(page.locator("[data-curves-failed]")).toBeVisible();
      await expect(cell(page, D[0], "items.controls").locator('[data-palette="relative"]')).toHaveAttribute("data-bin", "1");
      for (const col of ["family:items", "complexity"]) await expect(cell(page, D[0], col)).toHaveText("not yet calibrated");
      // A corrupt curves file: the selector cannot list versions (its notice shows), and the values still show.
      fs.writeFileSync(path.join(HOME_CURVES, "scoring-curves@7-broken.json"), "{ not json");
      fs.rmSync(current);
      await open(page, `${DESKTOP}?scope=page&curves=scoring-curves@7-broken`);
      await expect(page.getByRole("note").filter({ hasText: "Could not list the scoring curves." })).toBeVisible();
      await expect(page.locator("[data-scores]")).toHaveText("uncalibrated");
      await expect(cell(page, D[0], "items.controls").locator("[data-palette]")).toBeVisible();
    } finally {
      fs.rmSync(current, { force: true });
      fs.rmSync(path.join(HOME_CURVES, "scoring-curves@7-broken.json"), { force: true });
    }
  });

  test("an unreadable set.json: the legend says the set file could not be read, not that there is no set", async ({ page }) => {
    const file = path.join(E2E_RUNS, "sets", TABLE_SET_ID, "set.json");
    const saved = fs.readFileSync(file);
    fs.writeFileSync(file, "{ broken");
    try {
      await open(page, `${DESKTOP}?scope=page`);
      await expect(page.locator("[data-no-relative]")).toContainText("crawl set file (set.json) could not be read");
      await expect(page.locator("[data-no-relative]")).not.toContainText("not a member of a crawl set");
      await expect(cell(page, D[0], "items.controls").locator('[data-palette="plain"]')).toContainText("4 controls");
      await expectAxeClean(page, "States table, unreadable set.json");
    } finally {
      fs.writeFileSync(file, saved);
    }
  });
});

test.describe("column picker", () => {
  test("AC5: families from the registry, presets in one click, Flows disabled with its reason, 'k of 7 groups shown'", async ({ page }) => {
    await open(page, `${DESKTOP}?scope=page`);
    await showOptions(page);
    const toggle = page.getByRole("button", { name: "Columns · Overview" });
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    const panel = page.getByRole("region", { name: "Columns" });
    await expect(panel.locator("fieldset[data-family] > legend")).toHaveText(["Items 4 of 13", "Groupings 2 of 5", "Levels 0 of 2", "Connectivity 0 of 4", "Scores"]);
    await expect(panel.locator('fieldset[data-family="items"] input[type="checkbox"]')).toHaveCount(13);
    await expect(panel.getByRole("button", { name: "Overview" })).toHaveAttribute("aria-pressed", "true");
    await expect(panel.getByRole("button", { name: "Flows" })).toBeDisabled();
    await expect(panel).toContainText("Flows columns are per flow: open the Flows table");
    await expect(panel.locator("[data-group-count]")).toHaveText("4 of 7 groups shown.");
    await expectAxeClean(page, "States table, picker open");

    // A preset applies in one click.
    await panel.getByRole("button", { name: "Items" }).click();
    await expect(page).toHaveURL(/cols=items\.controls%2Citems\.actions/);
    await expect(page.locator('thead th[scope="colgroup"]')).toHaveText(["State", "Items", "Scores"]);
    await expect(page.locator('thead th[data-sort-col^="items."]')).toHaveCount(13);
    // The column-group row is a table row (the inbox's `.group-head` flex rule no longer reaches it): the
    // Items cell spans its 13 columns.
    await expect(page.locator("#states-table thead tr.group-head")).toHaveCSS("display", "table-row");
    const span = await page.locator("#states-table thead").evaluate((h) => {
      const g = [...h.querySelectorAll('tr.group-head th')].find((t) => t.textContent?.trim() === "Items")!.getBoundingClientRect();
      const leaves = [...h.querySelectorAll('th[data-sort-col^="items."]')].map((t) => t.getBoundingClientRect());
      return { g: [g.left, g.right], l: [Math.min(...leaves.map((r) => r.left)), Math.max(...leaves.map((r) => r.right))] };
    });
    expect(Math.abs(span.g[0] - span.l[0])).toBeLessThan(1);
    expect(Math.abs(span.g[1] - span.l[1])).toBeLessThan(1);
    await page.getByRole("button", { name: "Columns · Items" }).click();
    await expect(page.getByRole("region", { name: "Columns" }).getByRole("button", { name: "Items" })).toHaveAttribute("aria-pressed", "true");

    // ...and can be edited afterwards: untick a leaf, apply; the label reads "custom".
    await page.locator('input[data-leaf="items.headings"]').uncheck();
    await page.getByRole("button", { name: "Apply columns" }).click();
    await expect(page.locator('th[data-sort-col="items.headings"]')).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Columns · custom" })).toBeVisible();

    // Structure: every registered Groupings, Levels and Connectivity leaf.
    await page.getByRole("button", { name: "Columns · custom" }).click();
    await page.getByRole("region", { name: "Columns" }).getByRole("button", { name: "Structure" }).click();
    await expect(page.locator('thead th[scope="colgroup"]')).toHaveText(["State", "Groupings", "Levels", "Connectivity", "Scores"]);
  });

  test("AC5: a cols value is filtered to registered leaves and never echoed", async ({ page }) => {
    await open(page, `${DESKTOP}?cols=${encodeURIComponent("items.controls,zzhostile<b>,../x,complexity")}`);
    await expect(page.locator("thead th[data-sort-col]")).toHaveText([/^Route/, /^Title/, /^controls/, /^Complexity/]);
    // The rendered view (Next's router payload in <script> carries the request URL, percent-encoded, as data).
    expect(await page.locator("main").innerHTML()).not.toContain("zzhostile");
  });
});

test.describe("sorting, scope, members, grouping", () => {
  test("AC6: a raw-leaf header sorts ascending then descending; n/a, failed and not measured stay last", async ({ page }) => {
    await open(page, `${DESKTOP}?scope=page`);
    await header(page, "items.controls").getByRole("button").click();
    await expect(header(page, "items.controls")).toHaveAttribute("aria-sort", "ascending");
    expect(await rowOrder(page)).toEqual([D[0], D[1], D[2]]);
    await header(page, "items.controls").getByRole("button").click();
    await expect(header(page, "items.controls")).toHaveAttribute("aria-sort", "descending");
    expect(await rowOrder(page)).toEqual([D[1], D[2], D[0]]);

    // Mobile items.links: 7, 2, n/a, failed, not measured.
    await open(page, `${MOBILE}?scope=page&sort=items.links:asc`);
    await expect(cell(page, M[2], "items.links")).toHaveText("n/a (not counted)");
    await expect(cell(page, M[3], "items.links")).toHaveText("failed");
    await expect(cell(page, M[4], "items.links")).toHaveText("not measured");
    expect(await rowOrder(page)).toEqual([M[1], M[0], M[3], M[4], M[2]]);
    await header(page, "items.links").getByRole("button").click();
    await expect(header(page, "items.links")).toHaveAttribute("aria-sort", "descending");
    expect(await rowOrder(page)).toEqual([M[0], M[1], M[3], M[4], M[2]]);
  });

  test("AC6: the scope toggle switches fold/page values; the member tabs switch members and quantiles per class", async ({ page }) => {
    await open(page, `${DESKTOP}?scope=page`);
    await expect(cell(page, D[0], "items.controls")).toContainText("4 controls");
    await showOptions(page);
    await page.getByRole("radio", { name: "Above the fold" }).check();
    await page.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(page).not.toHaveURL(/scope=page/);
    await expect(cell(page, D[0], "items.controls")).toContainText("3 controls");
    await expect(page.locator("[data-legend-relative]")).toContainText("desktop class · Above the fold");

    const members = page.getByRole("navigation", { name: "Members" });
    await expect(members.getByRole("link", { name: "desktop 1440×900" })).toHaveAttribute("aria-current", "page");
    await members.getByRole("link", { name: "mobile 390×844" }).click();
    await expect(page).toHaveURL(new RegExp(`/snapshots/${TABLE_MOBILE_ID}/states`));
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("States · 5");
    await showOptions(page);
    await page.getByRole("radio", { name: "Whole page" }).check();
    await page.getByRole("button", { name: "Apply", exact: true }).click();
    // Mobile items.controls page 1, 2, 30, 40, 50: quantiles 0.1 .. 0.9 over the mobile class only.
    const bins: string[] = [];
    for (const id of M) bins.push((await cell(page, id, "items.controls").locator('[data-palette="relative"]').getAttribute("data-bin")) ?? "");
    expect(bins).toEqual(["1", "2", "3", "4", "5"]);
    await expect(page.locator("[data-legend-relative]")).toContainText("mobile class · Whole page · 5 states");
  });

  test("AC9: group by route puts rows under their route with a count", async ({ page }) => {
    await open(page, `${DESKTOP}?scope=page`);
    await showOptions(page);
    await page.getByRole("checkbox", { name: "Group by route" }).check();
    await page.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(page).toHaveURL(/group=route/);
    const groups = page.locator("tbody[data-route-group]");
    await expect(groups).toHaveCount(2);
    await expect(groups.locator('th[scope="rowgroup"]')).toHaveText(["/a · 1 state", "/b · 2 states"]);
    await expect(groups.nth(1).locator("tr[data-state-id]")).toHaveCount(2);
    await expectAxeClean(page, "States table, grouped by route");
  });

  test("AC8: every row links to its State detail route", async ({ page }) => {
    await open(page, `${DESKTOP}?view=all`);
    // One page of rows: no pager (t-049).
    await expect(page.locator("nav.pager")).toHaveCount(0);
    for (const s of DESKTOP_STATES) {
      await expect(row(page, s.id).getByRole("rowheader").getByRole("link")).toHaveAttribute("href", `${DESKTOP}/${s.id}`);
      await expect(row(page, s.id).getByRole("rowheader")).toHaveText(s.route);
      await expect(cell(page, s.id, "title")).toHaveText(s.title);
    }
  });

  test("row links and State detail's viewport switcher keep the scope and curves the table was showing", async ({ page }) => {
    const query = `?scope=page&curves=${encodeURIComponent(TEST_CURVES)}`;
    await open(page, `${DESKTOP}${query}&sort=route:asc`);
    for (const s of DESKTOP_STATES) {
      // Only scope and curves travel (not cols, sort or group), each from its allowlist.
      await expect(row(page, s.id).getByRole("rowheader").getByRole("link")).toHaveAttribute("href", `${DESKTOP}/${s.id}${query}`);
    }
    await row(page, D[0]).getByRole("rowheader").getByRole("link").click();
    await expect(page).toHaveURL(new RegExp(`/states/${D[0]}\\?scope=page&curves=${encodeURIComponent(TEST_CURVES)}$`));
    const tree = page.locator("[data-metric-tree]");
    await expect(tree.getByRole("radio", { name: "Whole page" })).toBeChecked();
    await expect(tree.getByLabel("Curves")).toHaveValue(TEST_CURVES);
    await expect(tree.locator("[data-scores]")).toHaveText(TEST_CURVES);
    // The switcher's same-route link (desktop /a -> mobile /a) carries them too.
    const link = page.locator('[data-viewport-switcher] li[data-viewport="mobile"] a[data-match]');
    await expect(link).toHaveAttribute("href", `${MOBILE}/${M[0]}${query}`);
    await link.click();
    await expect(page).toHaveURL(new RegExp(`/states/${M[0]}\\?scope=page&curves=`));
    await expect(page.locator("[data-metric-tree]").getByRole("radio", { name: "Whole page" })).toBeChecked();
    await expect(page.locator("[data-metric-tree]").getByLabel("Curves")).toHaveValue(TEST_CURVES);
    // Defaults add nothing: a plain table links plain state routes (AC8 above).
    await open(page, `${DESKTOP}?curves=current&scope=fold`);
    await expect(row(page, D[0]).getByRole("rowheader").getByRole("link")).toHaveAttribute("href", `${DESKTOP}/${D[0]}`);
  });
});

test.describe("[SEC MOD-1] hostile crawled text", () => {
  test("a measured state titled with both payloads, grouped by route, renders them as literal text and runs none", async ({ page }) => {
    armXss(page);
    await open(page, `${MOBILE}?group=route&scope=page`);
    const r = row(page, M[2]);
    // The link is built from validated ids; it carries the table's scope (never group), not crawled text.
    await expect(r.getByRole("rowheader").getByRole("link")).toHaveAttribute("href", `${MOBILE}/${M[2]}?scope=page`);
    await expect(cell(page, M[2], "title")).toHaveText(HOSTILE_TEXT);
    await expectNoXss(page);
    // No crawled URL is a link on this view: every link goes to this UI.
    const hrefs = await page.locator("main a[href]").evaluateAll((els) => els.map((e) => e.getAttribute("href") ?? ""));
    for (const h of hrefs) expect(h.startsWith("/"), h).toBe(true);
    await expectAxeClean(page, "States table, hostile member");
  });

  test("the xss-fixture snapshot (not measured) lists its hostile state as text, with the State group only", async ({ page }) => {
    armXss(page);
    await open(page, `/snapshots/${XSS_SNAPSHOT_ID}/states?view=all`);
    await expect(page.locator("[data-not-measured]")).toContainText("Not measured yet.");
    await expect(page.locator('thead th[scope="colgroup"]')).toHaveText(["State"]);
    await expect(row(page, XSS_STATE_ID).getByRole("rowheader").getByRole("link")).toHaveAttribute("href", `/snapshots/${XSS_SNAPSHOT_ID}/states/${XSS_STATE_ID}`);
    await expectNoXss(page);
  });

  test("hostile query values are ignored and never echoed", async ({ page }) => {
    armXss(page);
    const q = new URLSearchParams({ sort: "zzsort<img src=x onerror=window.__xss=1>:asc", curves: "../zzcurves", scope: "javascript:zzscope", group: "zzgroup" });
    await open(page, `${DESKTOP}?${q}`);
    // The rendered view; Next's router payload in <script> carries the request URL, percent-encoded, as data only.
    const html = await page.locator("main").innerHTML();
    for (const s of ["zzsort", "zzcurves", "zzscope", "zzgroup"]) expect(html).not.toContain(s);
    await expectNoXss(page, { shown: [] });
  });
});

// ---------- pass 2 (option C "Verdict first"): the first view, the CSV, copy, sibling tabs ----------

test.describe("pass 2: verdict first", () => {
  // Desktop items.controls above the fold: d1 /a 3, d2 /b 5, d3 /b 8; d2 partial, d3 unexplored; every
  // state is a start state in this fixture (parent null, depth 0), so each is reached "(start)".
  const SENTENCE = "The busiest screen is /b (start): 8 controls above the fold, the most of 3 states. 2 states are not fully explored, so their values may change.";

  test("the first view: a fixed sentence over the measured numbers, the busiest cards by controls above the fold, the view switch", async ({ page }) => {
    await open(page, DESKTOP);
    const verdict = page.getByRole("region", { name: "States verdict" });
    await expect(verdict.locator("[data-verdict-sentence]")).toHaveText(SENTENCE);
    await expect(verdict.locator("[data-verdict-facts]")).toContainText("2 routes");
    await expect(verdict.locator("[data-verdict-facts]")).toContainText("1 complete");
    // No quality file for this set: the verdict says so once (the table keeps its own notice).
    await expect(verdict.locator("[data-verdict-facts]")).toContainText("Not checked: run `ariadne check`");
    // Deterministic: the same data, the same sentence.
    await open(page, DESKTOP);
    await expect(page.locator("[data-verdict-sentence]")).toHaveText(SENTENCE);

    const cards = page.locator("[data-busiest-list] li[data-busiest]");
    expect(await cards.evaluateAll((els) => els.map((e) => e.getAttribute("data-state-id")))).toEqual([D[2], D[1], D[0]]);
    await expect(cards.nth(0).locator(".card-title a")).toHaveText("/b");
    await expect(cards.nth(0).locator(".card-title a")).toHaveAttribute("href", `${DESKTOP}/${D[2]}`);
    await expect(cards.nth(0).locator("[data-how]")).toHaveText("(start)");
    await expect(cards.nth(0).locator('[data-leaf="items.controls"]')).toContainText("8");
    await expect(cards.nth(0).locator('[data-leaf="items.links"]')).toHaveAttribute("data-none");
    // The table is one click away, at the same URL with view=all.
    await expect(page.locator("table#states-table")).toHaveCount(0);
    await expect(page.locator('[data-view="busiest"]')).toHaveAttribute("aria-current", "page");
    await page.locator("[data-all-states]").click();
    await expect(page).toHaveURL(new RegExp(`${DESKTOP}\\?view=all$`));
    await expect(page.locator("table#states-table tbody tr[data-state-id]")).toHaveCount(3);
    await expect(page.locator('[data-view="all"]')).toHaveAttribute("aria-current", "page");
    await expectAxeClean(page, "States, first view's table");
    await open(page, DESKTOP);
    await expectAxeClean(page, "States, first view");
  });

  test("Download CSV saves the table as shown: its header, its rows in its order, RFC 4180 lines", async ({ page }) => {
    await open(page, `${DESKTOP}?view=all&scope=page&sort=route:asc`);
    const [download] = await Promise.all([page.waitForEvent("download"), page.locator("[data-download-csv]").click()]);
    expect(download.suggestedFilename()).toBe("table-signed-out-desktop-1440-900-states.csv");
    const text = fs.readFileSync((await download.path())!, "utf8");
    expect(text.endsWith("\r\n")).toBe(true);
    const lines = text.split("\r\n").slice(0, -1);
    expect(lines).toHaveLength(1 + 3);
    const header = lines[0].split(",");
    expect(header[0]).toContain("Route");
    expect(header[1]).toContain("Title");
    // The rows in the table's order, routes and titles as shown.
    const shown = await rowOrder(page);
    expect(lines.slice(1).map((l) => l.split(",")[0])).toEqual(shown.map((id) => DESKTOP_STATES.find((st) => st.id === id)!.route));
    expect(lines.slice(1).map((l) => l.split(",")[1])).toEqual(shown.map((id) => DESKTOP_STATES.find((st) => st.id === id)!.title));
    for (const l of lines.slice(1)) expect(l.split(",").length).toBe(header.length);
    await expect(page.locator("[data-export-bar] [role=status]").first()).toHaveText(/^Downloaded table-signed-out-desktop-1440-900-states\.csv/);
  });

  test("Copy link copies this view's URL; it says so", async ({ page }) => {
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await open(page, `${DESKTOP}?view=all&scope=page`);
    const bar = page.locator("[data-export-bar]");
    await bar.getByRole("button", { name: "Copy link" }).click();
    await expect(bar.getByRole("status").last()).toHaveText("Link copied");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(page.url());
  });

  test("State detail: tabs for the other states on the same route, and the state's verdict", async ({ page }) => {
    await open(page, `${DESKTOP}/${D[1]}`);
    const tabs = page.locator("nav[data-sibling-tabs]");
    await expect(tabs).toHaveAttribute("aria-label", "2 states on /b");
    const links = tabs.locator("a[data-sibling]");
    expect(await links.evaluateAll((els) => els.map((e) => e.getAttribute("data-sibling")))).toEqual([D[1], D[2]]);
    await expect(links.nth(0)).toHaveText("“Beta” · 5 above the fold");
    await expect(links.nth(0)).toHaveAttribute("aria-current", "page");
    await expect(links.nth(1)).toHaveText("“Beta dialog” · 8 above the fold");
    await links.nth(1).click();
    await expect(page).toHaveURL(new RegExp(`/states/${D[2]}$`));
    await expect(page.locator("nav[data-sibling-tabs] a[data-sibling]").nth(1)).toHaveAttribute("aria-current", "page");
    // 9 controls on the page, 8 above the fold; 8 is the highest of 3, 5, 8 in the desktop class: Q5.
    await expect(page.locator("[data-verdict-sentence]")).toContainText(/^9 controls, 8 above the fold: quintile Q5 of this set's states\. /);
    // A route with one state has no tabs.
    await open(page, `${DESKTOP}/${D[0]}`);
    await expect(page.locator("nav[data-sibling-tabs]")).toHaveCount(0);
  });
});

// ---------- pages (t-049, story perf-states-pagination) ----------

test.describe("pages (t-049)", () => {
  const pager = (page: Page): Locator => page.getByRole("navigation", { name: "States pages" });
  const params = (url: string): Record<string, string> => Object.fromEntries([...new URL(url).searchParams.entries()].sort());
  const bodyRows = (page: Page): Locator => page.locator("table#states-table tbody tr[data-state-id]");

  test("AC1: no `page` opens page one: at most one page of rows; the h1, caption and partial-crawl counts count every state", async ({ page }) => {
    const counts = { complete: 0, partial: 0, unexplored: 0 };
    for (const s of PAGED_STATES) counts[s.coverage]++;
    // The table view, an old table URL (a table parameter, no `page`), and a page=1 URL all open page one.
    for (const url of [`${PAGED}?view=all`, `${PAGED}?scope=page`, `${PAGED}?view=all&page=1`]) {
      await open(page, url);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(`States · ${PAGED_N}`);
      await expect(bodyRows(page)).toHaveCount(STATES_PAGE_SIZE);
      await expect(page.locator("#states-caption")).toContainText(`${PAGED_N} states · `);
      await expect(page.locator("#states-caption")).toContainText(" · page 1 of 3");
      await expect(page.getByRole("note").filter({ hasText: "Partial crawl." }))
        .toContainText(`${counts.complete} complete · ${counts.partial} partial · ${counts.unexplored} unexplored`);
      await expect(pager(page).locator("[data-pager-range]")).toHaveText(`States 1–${STATES_PAGE_SIZE} of ${PAGED_N}`);
      await expect(pager(page).getByRole("link", { name: "Previous page" })).toHaveCount(0);
      await expect(pager(page).getByRole("link", { name: "Next page" })).toHaveAttribute("href", /[?&]page=2(&|$)/);
    }
    // The table body holds one copy of the rows (mobile-states-table will style the same DOM).
    expect(await page.locator("tr[data-state-id]").count()).toBe(STATES_PAGE_SIZE);
  });

  test("AC2: a bad `page` opens page one, one past the end opens the last page, never echoed, 200; unknown ids stay 404", async ({ page }) => {
    for (const bad of ["0", "-1", "abc", "1.5", "+2", "2e1", "zzpage<b>x</b>", "1234567", ""]) {
      await open(page, `${PAGED}?view=all&page=${encodeURIComponent(bad)}`);
      await expect(pager(page).locator("[data-pager-range]"), bad).toHaveText(`States 1–${STATES_PAGE_SIZE} of ${PAGED_N}`);
      await expect(bodyRows(page)).toHaveCount(STATES_PAGE_SIZE);
    }
    expect(await page.locator("main").innerHTML()).not.toContain("zzpage");
    for (const big of ["4", "99", "999999"]) {
      await open(page, `${PAGED}?view=all&page=${big}`);
      await expect(pager(page).locator("[data-pager-range]"), big).toHaveText(`States ${2 * STATES_PAGE_SIZE + 1}–${PAGED_N} of ${PAGED_N}`);
      await expect(bodyRows(page)).toHaveCount(PAGED_N - 2 * STATES_PAGE_SIZE);
      await expect(pager(page).getByRole("link", { name: "Next page" })).toHaveCount(0);
      // The links are built from the clamped page, not the asked one.
      await expect(pager(page).getByRole("link", { name: "Previous page" })).toHaveAttribute("href", /[?&]page=2(&|$)/);
      expect(await page.locator("main").innerHTML()).not.toContain(`page=${big}`);
    }
    for (const p of ["/snapshots/no-such-snapshot-20261121T000000Z/states?page=2", "/snapshots/..%2Fx/states?page=2", "/snapshots/.hidden/states?view=all&page=2"]) {
      expect((await page.request.get(p, { maxRedirects: 0 })).status(), p).toBe(404);
    }
  });

  test("AC3: Next and Previous keep sort, cols, scope, curves and group; only `page` changes; a new sort opens page one", async ({ page }) => {
    test.setTimeout(180_000);
    const start = `${PAGED}?view=all&scope=page&curves=none&cols=${encodeURIComponent("items.controls,items.links,complexity")}&sort=items.links:desc&group=route`;
    await open(page, start);
    const headers = await page.locator("thead th[data-sort-col]").allInnerTexts();
    const before = params(page.url());
    await pager(page).getByRole("link", { name: "Next page" }).click();
    await expect(page).toHaveURL(/[?&]page=2(&|$)/);
    const after = params(page.url());
    expect(after.page).toBe("2");
    delete after.page;
    expect(after).toEqual(before);
    expect(await page.locator("thead th[data-sort-col]").allInnerTexts()).toEqual(headers);
    await expect(header(page, "items.links")).toHaveAttribute("aria-sort", "descending");
    await expect(page.locator("tbody[data-route-group]").first()).toBeVisible();
    // Group by route groups the rows of this page only.
    const grouped = await page.locator("tbody[data-route-group] tr[data-state-id]").count();
    expect(grouped).toBe(STATES_PAGE_SIZE);
    await pager(page).getByRole("link", { name: "Previous page" }).click();
    await expect(page).not.toHaveURL(/[?&]page=/);
    expect(params(page.url())).toEqual(before);
    // From page 2, a header sort opens page one of the new order.
    await open(page, `${start}&page=2`);
    await header(page, "items.controls").getByRole("button").click();
    await expect(header(page, "items.controls")).toHaveAttribute("aria-sort", "ascending");
    expect(params(page.url()).page).toBeUndefined();
    await expect(pager(page).locator("[data-pager-range]")).toHaveText(`States 1–${STATES_PAGE_SIZE} of ${PAGED_N}`);
  });

  test("AC4: pages 1, 2 and the last read in order equal sorting all states; rows with no value are last overall", async ({ page }) => {
    test.setTimeout(180_000);
    for (const dir of ["asc", "desc"] as const) {
      const seen: (string | null)[] = [];
      for (const n of [1, 2, 3]) {
        await open(page, `${PAGED}?view=all&scope=page&sort=items.links:${dir}${n > 1 ? `&page=${n}` : ""}`);
        seen.push(...(await rowOrder(page)));
      }
      expect(seen, dir).toEqual(pagedOrder(dir));
      // The no-value rows ('n/a', 'failed', 'not measured') fill the end of the last pages.
      const firstNone = PAGED_STATES.length - PAGED_STATES.filter((s) => typeof s.links !== "number").length;
      expect(seen.slice(firstNone).every((id) => typeof PAGED_STATES.find((s) => s.id === id)?.links !== "number")).toBe(true);
      expect(firstNone).toBeLessThan(2 * STATES_PAGE_SIZE);  // they start on page 2, so the check crosses a page
    }
  });

  test("Download CSV on page 2 saves every row of the current sort, all pages in order, one header (integration-fixes-1)", async ({ page }) => {
    test.setTimeout(180_000);
    await open(page, `${PAGED}?view=all&scope=page&cols=${encodeURIComponent("items.links")}&sort=items.links:desc&page=2`);
    const [download] = await Promise.all([page.waitForEvent("download", { timeout: 120_000 }), page.locator("[data-download-csv]").click()]);
    const text = fs.readFileSync((await download.path())!, "utf8");
    const lines = text.split("\r\n").slice(0, -1);
    expect(lines).toHaveLength(1 + PAGED_N);
    expect(lines[0].split(",")[0]).toContain("Route");
    const route = new Map(PAGED_STATES.map((s) => [s.id, s.route]));
    expect(lines.slice(1).map((l) => l.split(",")[0])).toEqual(pagedOrder("desc").map((id) => route.get(id)));
    await expect(page.locator("[data-export-bar] [role=status]").first()).toHaveText(new RegExp(`all ${PAGED_N} rows of its 3 pages`));
    // The page on screen is unchanged: still page 2.
    await expect(pager(page).locator("[data-pager-range]")).toHaveText(`States ${STATES_PAGE_SIZE + 1}–${2 * STATES_PAGE_SIZE} of ${PAGED_N}`);
  });

  test("AC7: the pager by keyboard (Tab order, Enter, a visible focus ring) and axe in light and dark", async ({ page }) => {
    test.setTimeout(180_000);
    await open(page, `${PAGED}?view=all&page=2`);
    const nav = pager(page);
    await expect(nav.locator("[data-pager-range]")).toHaveText(`States ${STATES_PAGE_SIZE + 1}–${2 * STATES_PAGE_SIZE} of ${PAGED_N}`);
    // Reading order: from the table's last row link, Tab reaches Previous, then Next.
    await bodyRows(page).last().getByRole("rowheader").getByRole("link").focus();
    await page.keyboard.press("Tab");
    await expect(nav.getByRole("link", { name: "Previous page" })).toBeFocused();
    await page.keyboard.press("Tab");
    const next = nav.getByRole("link", { name: "Next page" });
    await expect(next).toBeFocused();
    const ring = await next.evaluate((el) => {
      const cs = getComputedStyle(el);
      return { style: cs.outlineStyle, width: parseFloat(cs.outlineWidth) };
    });
    expect(ring.style).not.toBe("none");
    expect(ring.width).toBeGreaterThan(0);
    await expectAxeClean(page, "States table, page 2 with the pager");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/[?&]page=3(&|$)/);
    await expect(pager(page).locator("[data-pager-range]")).toHaveText(`States ${2 * STATES_PAGE_SIZE + 1}–${PAGED_N} of ${PAGED_N}`);
    await bodyRows(page).last().getByRole("rowheader").getByRole("link").focus();
    await page.keyboard.press("Tab");
    await expect(pager(page).getByRole("link", { name: "Previous page" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/[?&]page=2(&|$)/);
  });
});

// ---------- the first desktop screen (fix-round-2-judged) ----------
// The judge's blocker on the table view at 1440x900: the open View options panel, the "Not checked" notice
// and the export row filled the first screen. View options is now a closed disclosure at desktop too,
// Apply reopens it with Apply focused, and the notice and the export buttons share one line.

test.describe("first desktop screen (fix-round-2-judged)", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("the table view opens with View options closed, the notice beside the export buttons and the first row on screen", async ({ page }) => {
    await open(page, `${DESKTOP}?view=all&scope=page`);
    const d = page.locator("#states-options details.view-options");
    await expect(d).not.toHaveAttribute("open", "");
    const summary = d.locator(":scope > summary");
    await expect(summary).toBeVisible();
    await expect(summary).toContainText("View options");
    await expect(page.getByRole("radio", { name: "Whole page" })).toBeHidden();
    // The legend stays outside the disclosure, shown.
    await expect(page.locator("#states-options .scale-legend")).toBeVisible();
    const lead = page.locator("[data-table-lead]");
    const csv = lead.getByRole("button", { name: "Download CSV" });
    await expect(csv).toBeVisible();
    const notice = lead.locator(".notice");
    if ((await notice.count()) > 0) {
      const n = (await notice.boundingBox())!;
      const c = (await csv.boundingBox())!;
      expect(Math.abs(n.y + n.height / 2 - (c.y + c.height / 2)), "the notice and Download CSV share one line").toBeLessThan(12);
    }
    const first = (await page.locator("#states-table tbody tr[data-state-id]").first().boundingBox())!;
    expect(first.y + first.height, "the first row ends on the first screen").toBeLessThanOrEqual(900);
    // Keyboard: the summary opens it; Apply submits and the page comes back with it open and Apply focused.
    await summary.focus();
    await page.keyboard.press("Enter");
    await expect(d).toHaveAttribute("open", "");
    await expect(page.getByRole("radio", { name: "Whole page" })).toBeVisible();
    await page.getByRole("checkbox", { name: "Group by route" }).check();
    await Promise.all([page.waitForURL(/group=route/), page.getByRole("button", { name: "Apply", exact: true }).click()]);
    await expect(d).toHaveAttribute("open", "");
    await expect(page.getByRole("button", { name: "Apply", exact: true })).toBeFocused();
    await expectAxeClean(page, "States table, View options open at 1440");
  });
});

// ---------- the phone layout on the paged fixture (story mobile-states-table) ----------
// The worst-case seed of the sandbox has no member over one page, so the pager by touch and the sort
// select's order across pages are asserted here, at C15's phone size (390x844, scale 2, touch), with the
// target size and gap from C9 (scenarios/ui-quality/thresholds.yaml, read through e2e/mobile/inputs.ts).

test.describe("phone layout (mobile-states-table)", () => {
  const { thresholds, sizes } = loadBrowserInputs();
  const MIN = thresholdValue(thresholds, "target_min_px") as number;
  const GAP = thresholdValue(thresholds, "target_gap_px") as number;
  const EPS = 1 / 64;
  const phone = sizes.phone;
  test.use({ viewport: { width: phone.width, height: phone.height }, deviceScaleFactor: phone.scale, hasTouch: phone.touch, isMobile: phone.touch });
  const pager = (page: Page): Locator => page.getByRole("navigation", { name: "States pages" });
  const params = (url: string): Record<string, string> => Object.fromEntries([...new URL(url).searchParams.entries()].sort());

  test("states-table.phone.pager-touch: previous and next 44px and 8px apart, the page number as text; a tap keeps sort, columns and scope", async ({ page }) => {
    test.setTimeout(180_000);
    await open(page, `${PAGED}?view=all&scope=page&cols=${encodeURIComponent("items.controls,items.links,complexity")}&sort=items.links:desc&page=2`);
    const prev = pager(page).getByRole("link", { name: "Previous page" });
    const next = pager(page).getByRole("link", { name: "Next page" });
    const a = (await prev.boundingBox())!;
    const b = (await next.boundingBox())!;
    for (const box of [a, b]) {
      expect(box.width).toBeGreaterThanOrEqual(MIN - EPS);
      expect(box.height).toBeGreaterThanOrEqual(MIN - EPS);
    }
    const dx = Math.max(0, Math.max(a.x, b.x) - Math.min(a.x + a.width, b.x + b.width));
    const dy = Math.max(0, Math.max(a.y, b.y) - Math.min(a.y + a.height, b.y + b.height));
    expect(Math.max(dx, dy)).toBeGreaterThanOrEqual(GAP - EPS);
    await expect(pager(page).locator("[data-pager-range]")).toHaveText(`States ${STATES_PAGE_SIZE + 1}–${2 * STATES_PAGE_SIZE} of ${PAGED_N}`);
    const before = params(page.url());
    await next.tap();
    await expect(page).toHaveURL(/[?&]page=3(&|$)/);
    const after = params(page.url());
    expect(after.page).toBe("3");
    expect({ ...after, page: "2" }).toEqual(before);
    // The rows are cards in this layout.
    await expect(page.locator("table#states-table tbody tr[data-state-id]").first()).toHaveCSS("display", "flex");
    // The route is the card's first line: the shared card rule (globals.css) outranks the table's sticky,
    // padded and bordered row-header rules with no page rule undoing them.
    const route = page.locator('table#states-table tbody tr[data-state-id] th[scope="row"]').first();
    for (const [prop, value] of [["position", "static"], ["padding-left", "0px"], ["border-bottom-width", "0px"], ["max-width", "none"]] as const) {
      await expect(route).toHaveCSS(prop, value);
    }
  });

  test("states-table.phone.sort-select: on page 2, a choice writes `sort`, opens page one and orders all states", async ({ page }) => {
    test.setTimeout(180_000);
    await open(page, `${PAGED}?view=all&scope=page&page=2`);
    const form = page.locator("form.sort-select");
    await form.locator('select[name="sort"]').selectOption("items.links:asc");
    await Promise.all([page.waitForURL(/[?&]sort=items\.links(%3A|:)asc/), form.getByRole("button", { name: "Sort" }).click()]);
    const q = params(page.url());
    expect(q.page).toBeUndefined();
    expect(q.scope).toBe("page");
    expect(await rowOrder(page)).toEqual(pagedOrder("asc").slice(0, STATES_PAGE_SIZE));
    // Focus comes back to the select that sorted (keyboard.focus-after-action).
    await expect(form.locator('select[name="sort"]')).toBeFocused();
  });
});

test("AC11: the e2e wrote no tracked file", () => {
  expect(gitStatus()).toBe(gitBefore);
});
