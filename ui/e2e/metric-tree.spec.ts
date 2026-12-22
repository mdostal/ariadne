// ui-metric-tree-panel: the Metric tree panel on State detail (G1 brief item 4) on the production
// standalone build: the uncalibrated and curves-selected views, failed / n/a / informational / whole
// leaves, the disclosure and scope keyboard behaviour, value parity with loadScores run node-side,
// the curves fallback, the not-measured state, the XSS harness, axe in light and dark, and no
// tracked-file writes.
// Spec: .pHive/epics/ui-complexity-scoring/specs/ui-metric-tree-panel.feature
//
// beforeAll writes the tree snapshot (fixtures/make-tree-snapshot.ts: one desktop snapshot, no crawl
// set, three states with a hand-written scores.json) into E2E_RUNS; afterAll removes it and any
// curves file this spec put in ARIADNE_HOME. The test curves come from the server's repo curves
// source (ARIADNE_CURVES_REPO = test/fixtures/curves).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import type { ParitySubject } from "./fixtures/make-tree-snapshot";
import type { RunsSummary } from "./fixtures/make-runs";
import { E2E_CURVES_REPO, E2E_HOME, E2E_RUNS, RUNS_SUMMARY } from "./env";
import { armXss, expectNoXss, HTML_PAYLOAD, SCRIPT_PAYLOAD } from "./fixtures/hostile";
import { RAW_ERROR, TREE_CLEAN_ID, TREE_FAILED_ID, TREE_HOSTILE_ID, TREE_SNAPSHOT_ID } from "./fixtures/tree-snapshot";
import { axe } from "./helpers";

test.describe.configure({ mode: "serial" });

const UI = path.resolve(__dirname, "..");
const REPO = path.dirname(UI);
const TEST_CURVES = "scoring-curves@0-test";
const HOME_CURVES = path.join(E2E_HOME, "curves");
const BROKEN_CURVES = path.join(HOME_CURVES, "scoring-curves@7-broken.json");
const CURRENT = path.join(HOME_CURVES, "current.json");
const FAILED_TEXT = "This leaf could not be measured. Re-measure; if it repeats, check the job log.";
const FAMILIES = ["items", "groupings", "levels", "connectivity"] as const;

let gitBefore = "";
/** axe violations over this file's scans (the story's metric ui.axe_violations.metric_tree_panel). */
let violations = 0;

const gitStatus = (): string => spawnSync("git", ["status", "--porcelain"], { cwd: REPO, encoding: "utf8" }).stdout;
const removeTree = (): void => fs.rmSync(path.join(E2E_RUNS, TREE_SNAPSHOT_ID), { recursive: true, force: true });

test.beforeAll(() => {
  gitBefore = gitStatus();
  removeTree();
  const r = spawnSync(process.execPath, ["--import", "tsx", "ui/e2e/fixtures/make-tree-snapshot.ts", E2E_RUNS], {
    cwd: REPO, encoding: "utf8", timeout: 120_000, env: { ...process.env, ARIADNE_RUNS: E2E_RUNS },
  });
  expect(r.status, `${r.stdout}${r.stderr}`).toBe(0);
  for (const f of [BROKEN_CURVES, CURRENT]) fs.rmSync(f, { force: true });
});

test.afterAll(() => {
  removeTree();
  for (const f of [BROKEN_CURVES, CURRENT]) fs.rmSync(f, { force: true });
  console.log(`[metric] ui.axe_violations.metric_tree_panel = ${violations}`);
});

/** loadScores for the tree snapshot under `curves`, run node-side over the e2e roots (no UI code). */
const parityCache = new Map<string, Record<string, { fold: ParitySubject; page: ParitySubject }>>();
function parity(curves: string): Record<string, { fold: ParitySubject; page: ParitySubject }> {
  const hit = parityCache.get(curves);
  if (hit) return hit;
  const r = spawnSync(
    process.execPath,
    ["--import", "tsx", "ui/e2e/fixtures/make-tree-snapshot.ts", "--scores", E2E_RUNS, E2E_HOME, E2E_CURVES_REPO, TREE_SNAPSHOT_ID, curves],
    { cwd: REPO, encoding: "utf8", timeout: 120_000 },
  );
  expect(r.status, r.stderr).toBe(0);
  const out = JSON.parse(r.stdout.trim().split("\n").pop() ?? "") as Record<string, { fold: ParitySubject; page: ParitySubject }>;
  parityCache.set(curves, out);
  return out;
}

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

const statePath = (state: string, query = ""): string => `/snapshots/${TREE_SNAPSHOT_ID}/states/${state}${query ? `?${query}` : ""}`;

/** Loads a state page and waits until every family row has hydrated. */
async function open(page: Page, url: string): Promise<void> {
  const res = await page.goto(url);
  expect(res?.status()).toBe(200);
  const fams = panel(page).locator(".mt-family");
  await expect(fams.first()).toBeAttached();
  await expect(panel(page).locator(".mt-family:not([data-ready])")).toHaveCount(0);
}

const panel = (page: Page): Locator => page.locator("[data-metric-tree]");
const family = (page: Page, f: string): Locator => panel(page).locator(`.mt-family[data-family="${f}"]`);
const toggle = (page: Page, f: string): Locator => family(page, f).locator("button[data-family-toggle]");
const status = (page: Page, f: string): Locator => family(page, f).locator("[data-family-status]");
const leaf = (page: Page, name: string, scope?: string): Locator =>
  panel(page).locator(`tr[data-leaf="${name}"]${scope ? `[data-leaf-scope="${scope}"]` : ""}`);
const col = (row: Locator, c: string): Locator => row.locator(`td[data-col="${c}"]`);
const complexity = (page: Page): Locator => panel(page).locator("[data-complexity]");
const leafName = (id: string): string => id.slice(0, id.lastIndexOf("@"));

test.describe("Metric tree panel", () => {
  test("AC1: selection 'none' shows complexity and every family 'not yet calibrated' and every leaf 'uncalibrated'", async ({ page }) => {
    await open(page, statePath(TREE_CLEAN_ID, "curves=none"));
    await expect(panel(page).getByRole("heading", { level: 2 })).toHaveText("Metric tree");
    // The panel closes the right column, after the facts.
    const order = await page.evaluate(() => {
      const facts = document.querySelector("[data-facts]");
      const tree = document.querySelector("[data-metric-tree]");
      return !!facts && !!tree && facts.parentElement === tree.parentElement
        && (facts.compareDocumentPosition(tree) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 && tree.closest("aside") !== null;
    });
    expect(order, "the panel follows the facts in the right column").toBe(true);
    await expect(panel(page).locator("[data-scores]")).toHaveText("uncalibrated");
    await expect(panel(page).getByLabel("Curves")).toHaveValue("none");

    await expect(complexity(page).locator('[data-palette="none"]')).toHaveText("not yet calibrated");
    await expect(complexity(page)).toContainText("basic average");
    await expect(complexity(page).locator("[data-families-counted]")).toHaveText("0 of 4 families");
    await expect(panel(page).locator(".mt-family")).toHaveCount(4);
    for (const f of FAMILIES) {
      await expect(toggle(page, f)).toHaveText(new RegExp(`${f[0].toUpperCase()}${f.slice(1)}$`));
      await expect(status(page, f)).toHaveText("not yet calibrated");
    }
    const rows = panel(page).locator("tbody tr");
    const n = await rows.count();
    expect(n).toBeGreaterThan(15);
    for (let i = 0; i < n; i++) {
      const row = rows.nth(i);
      const name = await row.getAttribute("data-leaf");
      const scoreText = (await col(row, "score").innerText()).trim();
      await expect(col(row, "scope").locator(".tag")).toHaveText(/^(fold|whole)$/);
      if (name === "items.openDialogs") expect(scoreText).toBe("n/a (not counted)");
      else if (name === "levels.discoveryDepth") expect(scoreText).toBe("not averaged");
      else expect(scoreText, `${name}`).toBe("uncalibrated");
      if (name !== "items.openDialogs") await expect(col(row, "raw")).not.toHaveText("—");
    }
    await expect(col(leaf(page, "items.controls", "fold"), "raw")).toHaveText("22 controls");
    await expect(col(leaf(page, "items.controls", "fold"), "anchor")).toHaveText("no curves selected");
    await expect(col(leaf(page, "levels.minSteps", "whole"), "raw")).toHaveText("2 hops");
    await expect(panel(page).locator('[data-tag="excluded"]')).toHaveCount(0);
    await expect(panel(page).locator('[data-palette="score"]')).toHaveCount(0);
    await expect(panel(page).locator("[data-legend-score]")).toHaveCount(0);
  });

  test("AC2: the test curves grade anchored leaves; items.inputs is uncalibrated and excluded; complexity is 'k of n families'", async ({ page }) => {
    await open(page, statePath(TREE_CLEAN_ID, `curves=${TEST_CURVES}`));
    await expect(panel(page).locator("[data-scores]")).toHaveText(TEST_CURVES);
    await expect(panel(page).getByLabel("Curves")).toHaveValue(TEST_CURVES);
    const controls = leaf(page, "items.controls", "fold");
    await expect(col(controls, "anchor")).toHaveText("log-normal · simple 8 · typical 25");
    await expect(col(controls, "scope")).toHaveText("fold");
    await expect(col(controls, "score").locator('[data-palette="score"]')).toHaveText(/^score \d\.\d\d$/);

    const inputs = leaf(page, "items.inputs", "fold");
    await expect(col(inputs, "anchor")).toHaveText("no anchor in this version");
    await expect(col(inputs, "score").locator('[data-tag="uncalibrated"]')).toHaveText("uncalibrated");
    await expect(col(inputs, "score").locator('[data-tag="excluded"]')).toHaveText("excluded");
    await expect(family(page, "items").locator("[data-excluded-leaves]")).toContainText("Excluded, uncalibrated:");
    await expect(family(page, "items").locator("[data-excluded-leaves]")).toContainText("items.inputs");

    await expect(status(page, "items").locator('[data-palette="score"]')).toHaveText(/^score \d\.\d\d$/);
    await expect(status(page, "items")).toContainText("basic average");
    await expect(status(page, "items").locator("[data-leaves-counted]")).toHaveText("2 of 8 leaves");

    await expect(complexity(page).locator('[data-palette="score"]')).toHaveText(/^score \d\.\d\d$/);
    await expect(complexity(page)).toContainText("basic average");
    await expect(complexity(page).locator("[data-families-counted]")).toHaveText("3 of 4 families");
    await expect(complexity(page).locator("[data-left-out]")).toHaveText("left out: Levels (not yet calibrated)");
    await expect(status(page, "levels")).toHaveText("not yet calibrated");

    const fits = await panel(page).evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
    expect(fits, "the panel's tables fit the right column (no horizontal overflow)").toBe(true);
    const legend = panel(page).locator("[data-legend-score]");
    await expect(legend.locator(".scale-legend-title")).toHaveText("score (basic average)");
    await expect(legend).toContainText(`curves: ${TEST_CURVES}`);
  });

  test("AC3: a failed leaf shows 'failed' with the designed text and its family reads 'failed leaf'; n/a is not counted", async ({ page }) => {
    await open(page, statePath(TREE_FAILED_ID, `curves=${TEST_CURVES}`));
    const clusters = leaf(page, "groupings.clusters", "fold");
    await expect(col(clusters, "score").locator('[data-palette="none"]')).toHaveText("failed");
    await expect(col(clusters, "score").locator("[data-failed-text]")).toHaveText(FAILED_TEXT);
    await expect(col(clusters, "raw")).toHaveText("—");
    expect(await page.content(), "the raw error string never reaches the page").not.toContain("RAW-ERROR-TEXT");
    // The failed leaf is "failed", never also "excluded": not tagged and not in the family's excluded list.
    await expect(col(clusters, "score").locator('[data-tag="excluded"]')).toHaveCount(0);
    await expect(family(page, "groupings").locator("[data-excluded-leaves]")).not.toContainText("groupings.clusters");
    await expect(family(page, "groupings").locator("[data-excluded-leaves]")).toContainText("groupings.listTableGroups");
    expect(RAW_ERROR).toContain("RAW-ERROR-TEXT");
    await expect(status(page, "groupings")).toHaveText("failed leaf");
    await expect(status(page, "groupings").locator('[data-palette="score"]')).toHaveCount(0);
    await expect(complexity(page).locator("[data-families-counted]")).toHaveText("2 of 4 families");
    await expect(complexity(page).locator("[data-left-out]")).toHaveText("left out: Groupings (failed leaf); Levels (not yet calibrated)");
    const dialogs = leaf(page, "items.openDialogs", "fold");
    await expect(col(dialogs, "score").locator('[data-palette="none"]')).toHaveText("n/a (not counted)");
    await expect(col(dialogs, "raw")).toHaveText("—");
  });

  test("AC4: informational leaves read 'not averaged'; whole leaves appear under fold and page with the 'whole' tag", async ({ page }) => {
    for (const scope of ["fold", "page"] as const) {
      await open(page, statePath(TREE_CLEAN_ID, `curves=${TEST_CURVES}&scope=${scope}`));
      await expect(panel(page).getByRole("radio", { name: scope === "fold" ? "Above the fold" : "Whole page" })).toBeChecked();
      const depth = leaf(page, "levels.discoveryDepth", "whole");
      await expect(col(depth, "raw")).toHaveText("2 hops");
      await expect(col(depth, "score")).toHaveText("not averaged");
      await expect(col(depth, "anchor")).toHaveText("informational");
      for (const name of ["levels.minSteps", "levels.discoveryDepth", "connectivity.outDegree", "connectivity.inDegree", "connectivity.deadEnd", "connectivity.betweenness"]) {
        await expect(col(leaf(page, name), "scope"), `${name} at ${scope}`).toHaveText("whole");
      }
      await expect(col(leaf(page, "levels.minSteps", "whole"), "coverage").locator('[data-coverage="partial"] svg')).toHaveCount(1);
      await expect(col(leaf(page, "levels.minSteps", "whole"), "coverage")).toHaveText("partial");
      await expect(col(leaf(page, "connectivity.outDegree", "whole"), "anchor")).toHaveText("log-normal · simple 3 · typical 10");
      await expect(leaf(page, "items.textLength")).toHaveCount(scope === "page" ? 1 : 0);
      await expect(leaf(page, "items.controls")).toHaveAttribute("data-leaf-scope", scope);
    }
  });

  test("AC5: family rows are disclosure buttons; Enter and Space toggle them with focus kept; the scope radio group works by keyboard", async ({ page }) => {
    await open(page, statePath(TREE_CLEAN_ID, `curves=${TEST_CURVES}`));
    for (const f of FAMILIES) await expect(toggle(page, f)).toHaveAttribute("aria-expanded", "true");
    // Tab from the panel's Apply button reaches the first family's toggle.
    await panel(page).getByRole("button", { name: "Apply", exact: true }).focus();
    await page.keyboard.press("Tab");
    const items = toggle(page, "items");
    await expect(items).toBeFocused();
    await expect(items).toHaveAccessibleName("Items");
    await expect(items).toHaveAccessibleDescription(/basic average/);
    const regionId = await items.getAttribute("aria-controls");
    expect(regionId).toBeTruthy();
    const region = page.locator(`[id="${regionId}"]`);
    await expect(region).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(items).toHaveAttribute("aria-expanded", "false");
    await expect(region).toBeHidden();
    await expect(items).toBeFocused();
    await page.keyboard.press("Space");
    await expect(items).toHaveAttribute("aria-expanded", "true");
    await expect(region).toBeVisible();
    await expect(items).toBeFocused();
    // Tab moves on to the next focusable thing in the tree, never into a collapsed region.
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await expect(toggle(page, "groupings")).toBeFocused();

    // Scope: a labelled group of radios; arrows change it, Apply navigates with scope=page.
    const group = panel(page).getByRole("group", { name: "Scope" });
    const fold = group.getByRole("radio", { name: "Above the fold" });
    await expect(fold).toBeChecked();
    await fold.focus();
    await page.keyboard.press("ArrowRight");
    await expect(group.getByRole("radio", { name: "Whole page" })).toBeChecked();
    await expect(group.getByRole("radio", { name: "Whole page" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(panel(page).getByLabel("Curves")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(panel(page).getByRole("button", { name: "Apply", exact: true })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/[?&]scope=page/);
    await expect(page).toHaveURL(new RegExp(`curves=${encodeURIComponent(TEST_CURVES)}`));
    await expect(panel(page).getByRole("radio", { name: "Whole page" })).toBeChecked();
    await expect(leaf(page, "items.textLength", "page")).toHaveCount(1);
  });

  for (const c of [
    { state: TREE_CLEAN_ID, curves: TEST_CURVES, scope: "fold" },
    { state: TREE_CLEAN_ID, curves: TEST_CURVES, scope: "page" },
    { state: TREE_FAILED_ID, curves: TEST_CURVES, scope: "fold" },
    { state: TREE_CLEAN_ID, curves: "none", scope: "fold" },
  ] as const) {
    test(`AC6: every number matches loadScores run node-side (${c.state}, ${c.curves}, ${c.scope})`, async ({ page }) => {
      const want = parity(c.curves)[c.state][c.scope];
      await open(page, statePath(c.state, `curves=${c.curves}&scope=${c.scope}`));
      if (want.complexity === null) await expect(complexity(page).locator('[data-palette="score"]')).toHaveCount(0);
      else await expect(complexity(page).locator('[data-palette="score"]')).toHaveText(`score ${want.complexity.toFixed(2)}`);
      await expect(complexity(page).locator("[data-families-counted]")).toHaveText(`${want.families.k} of ${want.families.n} families`);
      await expect(panel(page).locator(".mt-family")).toHaveCount(want.family.length);
      for (const f of want.family) {
        const st = status(page, f.family);
        if (f.score === null) {
          await expect(st.locator('[data-palette="score"]')).toHaveCount(0);
        } else {
          await expect(st.locator('[data-palette="score"]')).toHaveText(`score ${f.score.toFixed(2)}`);
          await expect(st.locator("[data-leaves-counted]")).toHaveText(`${f.leaves.k} of ${f.leaves.n} leaves`);
        }
        const region = family(page, f.family).locator("[data-family-region] tbody tr");
        await expect(region).toHaveCount(f.leafRows.length);
        for (const l of f.leafRows) {
          const name = leafName(l.id);
          const row = family(page, f.family).locator(`tr[data-leaf="${name}"][data-leaf-scope="${l.scope}"]`);
          await expect(row, `${name} ${l.scope}`).toHaveCount(1);
          if (l.status === "ok" && typeof l.value === "number") {
            const shown = (await col(row, "raw").innerText()).trim();
            const num = Number.parseFloat(shown);
            expect(Math.abs(num - l.value), `${name}: "${shown}" vs ${l.value}`).toBeLessThanOrEqual(0.005);
            const unit = l.unit === "count" ? name.slice(name.indexOf(".") + 1) : l.unit ?? "";
            expect(shown.endsWith(unit), `${name}: "${shown}" ends with "${unit}"`).toBe(true);
          } else {
            await expect(col(row, "raw")).toHaveText("—");
          }
          const score = col(row, "score");
          if (l.calibration === "calibrated" && typeof l.score === "number") {
            await expect(score.locator('[data-palette="score"]')).toHaveText(`score ${l.score.toFixed(2)}`);
          } else {
            await expect(score.locator('[data-palette="score"]')).toHaveCount(0);
          }
          if (l.status === "n/a") await expect(score).toHaveText("n/a (not counted)");
          else if (l.status === "failed") await expect(score.locator('[data-palette="none"]')).toHaveText("failed");
          else if (l.informational) await expect(score.locator('[data-tag="not averaged"]')).toHaveText("not averaged");
          else if (l.calibration === "uncalibrated") await expect(score.locator('[data-tag="uncalibrated"]')).toHaveText("uncalibrated");
          if (l.anchor) await expect(col(row, "anchor")).toHaveText(`${l.anchor.curve} · simple ${l.anchor.simple} · typical ${l.anchor.typical}`);
          // A failed leaf reads "failed", not "excluded" (it nulls its family instead).
          const tagged = c.curves !== "none" && f.excludedLeaves.includes(l.id) && l.status !== "failed";
          await expect(score.locator('[data-tag="excluded"]')).toHaveCount(tagged ? 1 : 0);
        }
        // The family's "Excluded, uncalibrated" list: excludedLeaves minus failed leaves, the same set as the tags.
        const failedIds = new Set(f.leafRows.filter((l) => l.status === "failed").map((l) => l.id));
        const listed = c.curves === "none" ? [] : f.excludedLeaves.filter((id) => !failedIds.has(id)).map(leafName);
        const list = family(page, f.family).locator("[data-excluded-leaves]");
        if (listed.length === 0) await expect(list).toHaveCount(0);
        else await expect(list).toHaveText(`Excluded, uncalibrated: ${listed.join(", ")}`);
      }
    });
  }

  test("AC7: axe is clean in light and dark: collapsed, expanded, curves selected and failed leaf; every pill prints its number", async ({ page }) => {
    await open(page, statePath(TREE_CLEAN_ID, "curves=none"));
    for (const f of FAMILIES) await toggle(page, f).click();
    for (const f of FAMILIES) await expect(toggle(page, f)).toHaveAttribute("aria-expanded", "false");
    await expectAxeClean(page, "Metric tree, collapsed");
    for (const f of FAMILIES) await toggle(page, f).click();
    for (const f of FAMILIES) await expect(toggle(page, f)).toHaveAttribute("aria-expanded", "true");
    await expectAxeClean(page, "Metric tree, expanded");
    await open(page, statePath(TREE_CLEAN_ID, `curves=${TEST_CURVES}`));
    await expectAxeClean(page, "Metric tree, curves selected");
    await open(page, statePath(TREE_FAILED_ID, `curves=${TEST_CURVES}`));
    await expectAxeClean(page, "Metric tree, failed leaf");
    const pills = panel(page).locator('[data-palette="score"]');
    expect(await pills.count()).toBeGreaterThan(3);
    for (const t of await pills.allTextContents()) expect(t).toMatch(/^score \d\.\d\d$/);
  });
});

test.describe("panel states", () => {
  test("unreadable curves fall back to uncalibrated values with a notice; an unknown curves name is never echoed", async ({ page }) => {
    fs.mkdirSync(HOME_CURVES, { recursive: true, mode: 0o700 });
    try {
      // A corrupt current.json: the default selection cannot be read, so the values show uncalibrated.
      fs.writeFileSync(CURRENT, "{ not json");
      await open(page, statePath(TREE_CLEAN_ID));
      await expect(panel(page).locator("[data-curves-failed]")).toHaveText(
        "Could not read the selected scoring curves, so every value is shown uncalibrated.",
      );
      await expect(panel(page).locator("[data-scores]")).toHaveText("uncalibrated (curves unavailable)");
      await expect(col(leaf(page, "items.controls", "fold"), "score")).toHaveText("uncalibrated");
      await expect(status(page, "items")).toHaveText("not yet calibrated");
      fs.rmSync(CURRENT);
      // A corrupt curves file: the store cannot be listed (its notice shows), the values still show.
      fs.writeFileSync(BROKEN_CURVES, "{ not json");
      await open(page, statePath(TREE_CLEAN_ID, "curves=scoring-curves@7-broken"));
      await expect(panel(page).getByRole("note").filter({ hasText: "Could not list the scoring curves." })).toBeVisible();
      await expect(panel(page).locator("[data-scores]")).toHaveText("uncalibrated");
      await expect(col(leaf(page, "items.controls", "fold"), "score")).toHaveText("uncalibrated");
      fs.rmSync(BROKEN_CURVES);
      // An unknown or malformed name is the default ('current', no pointer: uncalibrated), never echoed.
      for (const bad of ["scoring-curves@99-nope", "<b>x</b>", "../../etc/passwd"]) {
        await open(page, statePath(TREE_CLEAN_ID, `curves=${encodeURIComponent(bad)}`));
        await expect(panel(page).locator("[data-scores]")).toHaveText("uncalibrated");
        expect(await page.locator("body").innerText()).not.toContain(bad);
      }
    } finally {
      for (const f of [BROKEN_CURVES, CURRENT]) fs.rmSync(f, { force: true });
    }
  });

  test("a state of an unmeasured snapshot reads 'Not measured yet.' with the Measure action and the page still renders", async ({ page }) => {
    const runs = JSON.parse(fs.readFileSync(RUNS_SUMMARY, "utf8")) as RunsSummary;
    const snap = runs.setB.members.desktop;
    expect(snap).toBeTruthy();
    const graph = JSON.parse(fs.readFileSync(path.join(E2E_RUNS, snap as string, "graph.json"), "utf8")) as { states: { id: string }[] };
    const res = await page.goto(`/snapshots/${snap}/states/${graph.states[0].id}`);
    expect(res?.status()).toBe(200);
    // drift-measure-action: the Measure action in place of the CLI sentence.
    await expect(panel(page).locator("[data-not-measured]")).toHaveText(/^\s*Not measured yet\./);
    await expect(panel(page).locator("[data-not-measured]")).not.toContainText("ariadne measure");
    await expect(panel(page).locator("[data-not-measured] [data-measure-button]")).toHaveText("Measure this snapshot");
    await expect(panel(page).locator(".mt-family")).toHaveCount(0);
    await expect(page.locator("[data-facts]")).toBeVisible();
    await expectAxeClean(page, "Metric tree, not measured");
  });

  test("[SEC MOD-1] leaf ids from scores.json and the crawled route and title stay inert text", async ({ page }) => {
    armXss(page);
    await open(page, statePath(TREE_HOSTILE_ID, `curves=${TEST_CURVES}`));
    const text = await panel(page).innerText();
    for (const p of [HTML_PAYLOAD, SCRIPT_PAYLOAD]) expect(text, "the panel shows the leaf id literally").toContain(`items.${p}`);
    await expect(leaf(page, `items.${HTML_PAYLOAD}`.replace(/"/g, '\\"'), "fold")).toHaveCount(1);
    const fits = await panel(page).evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
    expect(fits, "long hostile leaf ids wrap inside the right column (no horizontal overflow)").toBe(true);
    await expectNoXss(page);
  });

  test("[AC8] the run leaves the checkout unchanged", () => {
    expect(gitStatus()).toBe(gitBefore);
  });
});
