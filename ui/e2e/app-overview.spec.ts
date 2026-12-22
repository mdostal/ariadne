// ui-app-overview: the App overview at /snapshots/<id>/overview (G1 brief, item 6) on the production
// standalone build: figure parity with the scores.json app block, the calibration wording with and
// without curves, the partial-crawl notice, the completeness-by-feature table (lowest ratio first,
// unnamed features, per-viewport columns from scores-set.json, the empty state), the entry links, axe
// in light and dark, the XSS harness, 404s and no tracked-file writes.
// Spec: .pHive/epics/ui-complexity-scoring/specs/ui-app-overview.feature
//
// beforeAll writes the overview fixture set (fixtures/make-overview-set.ts: a desktop and a mobile
// member with hand-set app blocks, features.json files and a scores-set.json) into E2E_RUNS; afterAll
// removes it, so the specs that count crawl sets on '/' (crawl-sets.spec.ts) never see it. Figures are
// asserted against the JSON files on disk, not against copies of the numbers.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import type { RunsSummary } from "./fixtures/make-runs";
import { E2E_HOME, E2E_RUNS, RUNS_SUMMARY } from "./env";
import { armXss, expectNoXss, HOSTILE_TEXT, SCRIPT_PAYLOAD, XSS_SNAPSHOT_ID } from "./fixtures/hostile";
import {
  HOSTILE_FEATURE, HOSTILE_ROUTE_PREFIX, LEGAL, LEVELS_K, OVERVIEW_CURVES, OVERVIEW_DESKTOP_ID, OVERVIEW_MOBILE_ID, OVERVIEW_SET_ID, PUBLISH,
} from "./fixtures/overview-set";
import type { JobErrorCode } from "../../src/jobs.ts";
import { ERROR_TEXT } from "../lib/job-messages";
import { axe, jobStatus, newJobId, raw, readJob, stubCalls, writeJob } from "./helpers";

test.describe.configure({ mode: "serial" });

const REPO = path.resolve(__dirname, "..", "..");
const TEST_CURVES = "scoring-curves@0-test";
const DESKTOP = `/snapshots/${OVERVIEW_DESKTOP_ID}/overview`;
const MOBILE = `/snapshots/${OVERVIEW_MOBILE_ID}/overview`;
const APP_LEAVES = ["connectivity.compactness", "connectivity.stratum", "levels.shareAtLevelK"];
const HOME_CURVES = path.join(E2E_HOME, "curves");
const OVERVIEW_CURVES_FILE = path.join(HOME_CURVES, `${OVERVIEW_CURVES}.json`);

let gitBefore = "";
/** axe violations over this file's scans (the story's metric ui.axe_violations.app_overview). */
let violations = 0;

type Counts = { complete: number; partial: number; unexplored: number };
type LeafValue = { value: number | null; status: "ok" | "n/a" | "failed"; coverage: string | null };
interface ScoresJson {
  states: Record<string, { coverage: string }>;
  measureConfig: { levelsK: number };
  app: { leaves: Record<string, LeafValue>; completenessByFeature: Record<string, Counts> };
}
interface SetScoresJson {
  members: { snapshotId: string; viewportName: string }[];
  featureCompleteness: Record<string, Record<string, Counts>>;
}

const gitStatus = (): string => spawnSync("git", ["status", "--porcelain"], { cwd: REPO, encoding: "utf8" }).stdout;
const runs = (): RunsSummary => JSON.parse(fs.readFileSync(RUNS_SUMMARY, "utf8")) as RunsSummary;
const readJson = <T>(...parts: string[]): T => JSON.parse(fs.readFileSync(path.join(E2E_RUNS, ...parts), "utf8")) as T;
const scoresOf = (id: string): ScoresJson => readJson<ScoresJson>(id, "scores.json");
const removeOverviewSet = (): void => {
  for (const p of [path.join(E2E_RUNS, "sets", OVERVIEW_SET_ID), path.join(E2E_RUNS, OVERVIEW_DESKTOP_ID), path.join(E2E_RUNS, OVERVIEW_MOBILE_ID)]) {
    fs.rmSync(p, { recursive: true, force: true });
  }
};
const ratioText = (c: Counts): string => {
  const total = c.complete + c.partial + c.unexplored;
  return `${Math.round((total === 0 ? 0 : c.complete / total) * 100)} %`;
};

test.beforeAll(() => {
  gitBefore = gitStatus();
  removeOverviewSet();
  fs.rmSync(OVERVIEW_CURVES_FILE, { force: true });
  const r = spawnSync(process.execPath, ["--import", "tsx", "ui/e2e/fixtures/make-overview-set.ts", E2E_RUNS, HOME_CURVES], {
    cwd: REPO, encoding: "utf8", timeout: 120_000, env: { ...process.env, ARIADNE_RUNS: E2E_RUNS },
  });
  expect(r.status, `${r.stdout}${r.stderr}`).toBe(0);
});

test.afterAll(() => {
  removeOverviewSet();
  // states-table.spec.ts expects ARIADNE_HOME/curves to hold nothing of ours.
  fs.rmSync(OVERVIEW_CURVES_FILE, { force: true });
  console.log(`[metric] ui.axe_violations.app_overview = ${violations}`);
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

async function open(page: Page, url: string): Promise<void> {
  const res = await page.goto(url);
  expect(res?.status(), url).toBe(200);
}

const tile = (page: Page, leafId: string): Locator => page.locator(`.overview-tile[data-leaf="${leafId}"]`);
const featureRow = (page: Page, featureId: string): Locator => page.locator(`tr[data-feature-id="${featureId.replace(/["\\]/g, "\\$&")}"]`);
const rowOrder = (page: Page): Promise<(string | null)[]> =>
  page.locator("tbody tr[data-feature-id]").evaluateAll((els) => els.map((e) => e.getAttribute("data-feature-id")));

/** Every app leaf of `scores` is shown at the displayed precision with unit, range and coverage, or with its no-value words. */
async function expectFigureParity(page: Page, scores: ScoresJson): Promise<void> {
  for (const leafId of APP_LEAVES) {
    const t = tile(page, leafId);
    const v = scores.app.leaves[leafId];
    if (!v) {
      await expect(t.locator("[data-value]")).toHaveText("not measured");
      continue;
    }
    if (v.status === "ok" && typeof v.value === "number") {
      await expect(t.locator("[data-value]")).toHaveText(v.value.toFixed(2));
      await expect(t.locator("[data-value]")).toHaveAttribute("data-raw", String(v.value));
    } else {
      await expect(t.locator("[data-value]")).toHaveText(v.status === "n/a" ? "n/a (not counted)" : "failed");
    }
    await expect(t.locator("[data-unit]")).toHaveText("ratio");
    await expect(t.locator("[data-range]")).toHaveText("· 0–1");
    if (v.coverage) {
      await expect(t.locator(".coverage-label")).toHaveText(v.coverage);
      await expect(t.locator('.coverage-label svg[aria-hidden="true"]')).toHaveCount(1);
    }
  }
  await expect(tile(page, "levels.shareAtLevelK").locator("dt")).toHaveText(`Share of states at levels >= ${scores.measureConfig.levelsK}`);
}

test.describe("figures", () => {
  test("AC1: each structure figure equals the scores.json app value, with unit, range, coverage badge and the levels >= k label", async ({ page }) => {
    await open(page, `${DESKTOP}?curves=none`);
    const scores = scoresOf(OVERVIEW_DESKTOP_ID);
    expect(scores.measureConfig.levelsK).toBe(LEVELS_K);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("App overview · overview desktop");
    // The tiles are a <dl>: complexity first, then the app leaves in the wireframe's order.
    await expect(page.locator("dl.overview-tiles dt")).toHaveText([
      "App complexity", "Compactness", "Stratum", "Share of states at levels >= 3",
    ]);
    await expectFigureParity(page, scores);
    await expect(tile(page, "connectivity.compactness").locator("[data-value]")).toHaveText("0.42");
    await expect(tile(page, "connectivity.stratum").locator("[data-value]")).toHaveText("0.18");
    await expect(tile(page, "levels.shareAtLevelK").locator("[data-value]")).toHaveText("0.33");
    await expect(tile(page, "levels.shareAtLevelK").locator("[data-share]")).toHaveText("33 % of reachable states");
    for (const leafId of APP_LEAVES) await expect(tile(page, leafId).locator(".coverage-label")).toHaveText("partial");
    await expect(page.locator('[data-badge="stale"]')).toHaveCount(0);
    await expectAxeClean(page, "App overview, default");
  });

  test("AC1/AC5: set A's crawled desktop member: figures equal its real scores.json, and the empty feature inventory state", async ({ page }) => {
    const id = runs().setA.members.desktop;
    await open(page, `/snapshots/${id}/overview`);
    const scores = scoresOf(id);
    expect(Object.keys(scores.app.completenessByFeature)).toEqual([]);
    expect(fs.existsSync(path.join(E2E_RUNS, id, "features.json"))).toBe(false);
    await expectFigureParity(page, scores);
    await expect(page.locator("[data-empty-features]")).toContainText("No feature inventory for this snapshot.");
    await expect(page.locator("table.completeness-table")).toHaveCount(0);
    await expect(page.locator("[data-per-viewport]")).toHaveCount(0);
    await expectAxeClean(page, "App overview, empty feature inventory");
  });

  test("rule (c): an n/a, a failed and an absent app leaf read 'n/a (not counted)', 'failed' and 'not measured'", async ({ page }) => {
    await open(page, `${MOBILE}?curves=none`);
    await expectFigureParity(page, scoresOf(OVERVIEW_MOBILE_ID));
    await expect(tile(page, "connectivity.compactness").locator("[data-value]")).toHaveText("n/a (not counted)");
    await expect(tile(page, "connectivity.stratum").locator("[data-value]")).toHaveText("failed");
    await expect(tile(page, "levels.shareAtLevelK").locator("[data-value]")).toHaveText("not measured");
    await expect(page.locator('[data-family="connectivity"]')).toHaveText("Connectivity: failed leaf");
    await expect(page.locator('[data-family="levels"]')).toHaveText("Levels: not measured");
  });

  test("AC2: 'not yet calibrated' with no curves; with the test curves the app leaves stay 'uncalibrated' and complexity is 0 of 2 families", async ({ page }) => {
    await open(page, `${DESKTOP}?curves=none`);
    const complexity = page.locator('[data-tile="complexity"]');
    await expect(complexity.locator("[data-value]")).toHaveText("not yet calibrated");
    await expect(complexity.locator("[data-families-counted]")).toHaveText("basic average · 0 of 2 families");
    await expect(complexity.locator('[data-family="levels"]')).toHaveText("Levels: not yet calibrated");
    await expect(complexity.locator('[data-family="connectivity"]')).toHaveText("Connectivity: not yet calibrated");
    for (const leafId of APP_LEAVES) await expect(tile(page, leafId).locator("[data-calibration]")).toHaveText("uncalibrated");
    await expect(page.locator("[data-legend-score]")).toHaveCount(0);

    // Select the test curves (it anchors no app leaf) through the form.
    await page.locator("[data-curves-select]").selectOption(TEST_CURVES);
    await page.locator("form.overview-form").first().getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(new RegExp(`curves=${encodeURIComponent(TEST_CURVES)}`));
    await expect(page.locator("[data-scores]")).toHaveText(TEST_CURVES);
    for (const leafId of APP_LEAVES) await expect(tile(page, leafId).locator("[data-calibration]")).toHaveText("uncalibrated");
    await expect(complexity.locator("[data-value]")).toHaveText("not yet calibrated");
    await expect(complexity.locator("[data-families-counted]")).toHaveText("basic average · 0 of 2 families");
    await expect(page.locator("[data-legend-score]")).toContainText(`curves: ${TEST_CURVES}`);
    await expect(page.locator('[data-palette="score"]')).toHaveCount(0);
    await expectAxeClean(page, "App overview, curves selected");
  });
});

test.describe("calibrated app leaves", () => {
  test("rule (c): an anchored leaf shows its score pill; an anchored leaf that failed during measure reads 'failed', never 'uncalibrated'", async ({ page }) => {
    // Desktop: compactness anchored (a score), stratum and share not anchored.
    await open(page, `${DESKTOP}?curves=${encodeURIComponent(OVERVIEW_CURVES)}`);
    await expect(page.locator("[data-scores]")).toHaveText(OVERVIEW_CURVES);
    const compact = tile(page, "connectivity.compactness").locator('[data-calibration="calibrated"]');
    await expect(compact.locator('[data-palette="score"]')).toBeVisible();
    await expect(compact).toContainText("score");
    await expect(tile(page, "connectivity.stratum").locator("[data-calibration]")).toHaveText("uncalibrated");
    const complexity = page.locator('[data-tile="complexity"]');
    await expect(complexity.locator('[data-value] [data-palette="score"]')).toBeVisible();
    await expect(complexity.locator("[data-families-counted]")).toHaveText("basic average · 1 of 2 families (left out: levels)");
    await expect(page.locator("[data-legend-score]")).toContainText(`curves: ${OVERVIEW_CURVES}`);
    await expectAxeClean(page, "App overview, a calibrated app leaf");

    // Mobile: stratum anchored but failed; compactness n/a.
    await open(page, `${MOBILE}?curves=${encodeURIComponent(OVERVIEW_CURVES)}`);
    const stratum = tile(page, "connectivity.stratum");
    await expect(stratum.locator("[data-value]")).toHaveText("failed");
    await expect(stratum.locator("[data-calibration]")).toHaveAttribute("data-calibration", "failed");
    await expect(stratum.locator("[data-calibration]")).toHaveText("failed");
    await expect(stratum).not.toContainText("uncalibrated");
    await expect(tile(page, "connectivity.compactness").locator("[data-calibration]")).toHaveCount(0);
    await expect(page.locator('[data-family="connectivity"]')).toHaveText("Connectivity: failed leaf");
    await expectAxeClean(page, "App overview, an anchored leaf that failed");
  });
});

test.describe("coverage", () => {
  test("AC6: a partial crawl shows the rule (g) notice next to the structure figures, naming the state counts", async ({ page }) => {
    await open(page, DESKTOP);
    const states = Object.values(scoresOf(OVERVIEW_DESKTOP_ID).states).map((s) => s.coverage);
    const n = (c: string): number => states.filter((x) => x === c).length;
    expect([n("complete"), n("partial"), n("unexplored")]).toEqual([3, 1, 1]);
    const notice = page.locator("[data-partial-notice]");
    await expect(notice).toHaveAttribute("role", "note");
    await expect(notice).toContainText(`Partial crawl. ${n("complete")} complete · ${n("partial")} partial · ${n("unexplored")} unexplored.`);
    await expect(notice).toContainText("provisional");
    // Placed in the structure section, directly before the tiles.
    const next = await notice.evaluate((el) => el.nextElementSibling?.tagName ?? "");
    expect(next).toBe("DL");
    const line = page.locator("[data-coverage-line]");
    await expect(line).toContainText(`Coverage · ${states.length} states`);
    for (const c of ["complete", "partial", "unexplored"]) await expect(line.locator(`[data-coverage-count="${c}"]`)).toHaveText(`${c} ${n(c)}`);
  });

  test("a member whose every state is complete shows no partial notice", async ({ page }) => {
    await open(page, MOBILE);
    await expect(page.locator("[data-partial-notice]")).toHaveCount(0);
    await expect(page.locator("[data-coverage-line]")).toContainText("Coverage · 4 states");
  });
});

test.describe("completeness by feature", () => {
  test("AC3: one row per app.completenessByFeature entry, names from features.json, counts equal the app block, lowest ratio first", async ({ page }) => {
    await open(page, DESKTOP);
    const byFeature = scoresOf(OVERVIEW_DESKTOP_ID).app.completenessByFeature;
    expect(Object.keys(byFeature).sort()).toEqual([HOSTILE_FEATURE, PUBLISH].sort());
    await expect(page.locator('table[data-completeness="member"]')).toBeVisible();
    expect(await rowOrder(page)).toEqual([HOSTILE_FEATURE, PUBLISH]);
    for (const [id, c] of Object.entries(byFeature)) {
      const r = featureRow(page, id);
      for (const k of ["complete", "partial", "unexplored"] as const) await expect(r.locator(`td[data-col="${k}"]`)).toHaveText(String(c[k]));
      await expect(r.locator('td[data-col="ratio"]')).toHaveText(ratioText(c));
    }
    await expect(featureRow(page, HOSTILE_FEATURE).locator('td[data-col="ratio"]')).toHaveText("33 %");
    await expect(featureRow(page, PUBLISH).getByRole("rowheader")).toHaveText("Publish/compose");
    await expect(featureRow(page, HOSTILE_FEATURE).getByRole("rowheader")).toHaveText(`${HOSTILE_TEXT}${HOSTILE_ROUTE_PREFIX}`);
    await expect(page.locator(".completeness-head")).toContainText("lowest first");
  });

  test("design decision: a feature id with no features.json entry shows its id and 'unnamed feature'", async ({ page }) => {
    await open(page, MOBILE);
    const r = featureRow(page, LEGAL);
    await expect(r.getByRole("rowheader")).toHaveText(`${LEGAL} unnamed feature`);
    await expect(r.getByRole("rowheader").locator(".tag")).toHaveText("unnamed feature");
    // Ratios 100 % all round: ties order by name ("/legal|" before "Hostile …" before "Publish").
    expect(await rowOrder(page)).toEqual([LEGAL, HOSTILE_FEATURE, PUBLISH]);
    await expectAxeClean(page, "App overview, mobile (no-value leaves, unnamed feature)");
  });

  test("AC4: per viewport, one column group per member by viewportName with that member's counts from scores-set.json", async ({ page }) => {
    await open(page, DESKTOP);
    const toggle = page.locator("[data-per-viewport]");
    await expect(toggle).toHaveAttribute("type", "checkbox");
    await expect(toggle).not.toBeChecked();
    await toggle.check();
    await page.locator(".completeness-head").getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(/per=viewport/);
    await expect(page.locator("[data-per-viewport]")).toBeChecked();
    const table = page.locator('table[data-completeness="per-viewport"]');
    await expect(table).toBeVisible();
    const set = readJson<SetScoresJson>("sets", OVERVIEW_SET_ID, "scores-set.json");
    // The group row names each member; this snapshot's group also says so to screen readers.
    const groups = table.locator('thead th[scope="colgroup"]');
    expect(await groups.evaluateAll((els) => els.map((e) => e.getAttribute("data-member-group")))).toEqual(set.members.map((m) => m.viewportName));
    await expect(groups).toHaveText(["desktop (this snapshot)", "mobile"]);
    await expect(groups.first().locator(".sr-only")).toHaveText(" (this snapshot)");
    expect(set.members.map((m) => m.viewportName)).toEqual(["desktop", "mobile"]);
    // Lowest ratio across members first: hostile (33 % on desktop), then the 100 % ties by name.
    expect(await rowOrder(page)).toEqual([HOSTILE_FEATURE, LEGAL, PUBLISH]);
    for (const [featureId, bySnap] of Object.entries(set.featureCompleteness)) {
      const r = featureRow(page, featureId);
      for (const m of set.members) {
        const c = bySnap[m.snapshotId];
        const cells = r.locator(`td[data-member="${m.viewportName}"]`);
        if (!c) {
          await expect(cells).toHaveText(["not in this member"]);
          continue;
        }
        await expect(cells).toHaveText([String(c.complete), String(c.partial), String(c.unexplored), ratioText(c)]);
      }
    }
    await expect(featureRow(page, LEGAL).locator('td[data-member="desktop"]')).toHaveText("not in this member");
    await expect(featureRow(page, LEGAL).getByRole("rowheader")).toContainText("unnamed feature");
    await expectAxeClean(page, "App overview, per viewport");
  });

  test("per viewport reads only scores-set.json (a missing entry is 'not in this member'), and a stale set file is flagged", async ({ page }) => {
    const setFile = path.join(E2E_RUNS, "sets", OVERVIEW_SET_ID, "scores-set.json");
    const mobileScores = path.join(E2E_RUNS, OVERVIEW_MOBILE_ID, "scores.json");
    const setBefore = fs.readFileSync(setFile, "utf8");
    const mobileBefore = fs.readFileSync(mobileScores, "utf8");
    try {
      // Fresh set file: no stale notice.
      await open(page, `${DESKTOP}?per=viewport`);
      await expect(page.locator('table[data-completeness="per-viewport"]')).toBeVisible();
      await expect(page.locator("[data-set-scores-stale]")).toHaveCount(0);

      // The set file drops desktop's Publish entry: desktop's own scores.json still has it, but the
      // per-viewport column reads the set file only.
      const set = JSON.parse(setBefore) as SetScoresJson;
      delete set.featureCompleteness[PUBLISH][OVERVIEW_DESKTOP_ID];
      fs.writeFileSync(setFile, JSON.stringify(set, null, 2));
      expect(scoresOf(OVERVIEW_DESKTOP_ID).app.completenessByFeature[PUBLISH]).toBeDefined();
      await open(page, `${DESKTOP}?per=viewport`);
      await expect(featureRow(page, PUBLISH).locator('td[data-member="desktop"]')).toHaveText("not in this member");
      await expect(featureRow(page, PUBLISH).locator('td[data-member="mobile"]')).toHaveText(["1", "0", "0", "100 %"]);
      await expect(page.locator("[data-set-scores-stale]")).toHaveCount(0);

      // Mobile's scores.json bytes change (same content): its hash no longer matches the set file's.
      fs.writeFileSync(mobileScores, `${JSON.stringify(JSON.parse(mobileBefore))}\n`);
      await open(page, `${DESKTOP}?per=viewport`);
      const stale = page.locator("[data-set-scores-stale]");
      await expect(stale).toHaveAttribute("role", "note");
      await expect(stale).toContainText("scores-set.json no longer matches its members");
      await expect(stale).toContainText(`ariadne measure ${OVERVIEW_SET_ID}`);
      await expect(stale.locator('[data-badge="stale"]')).toHaveText("Stale scores");
      await expectAxeClean(page, "App overview, per viewport, stale set file");
    } finally {
      fs.writeFileSync(setFile, setBefore);
      fs.writeFileSync(mobileScores, mobileBefore);
    }
  });

  test("per viewport on a set never measured as a set says so and keeps the member table", async ({ page }) => {
    const setDir = path.join(E2E_RUNS, "sets", OVERVIEW_SET_ID);
    fs.renameSync(path.join(setDir, "scores-set.json"), path.join(setDir, "scores-set.json.off"));
    try {
      await open(page, `${DESKTOP}?per=viewport`);
      await expect(page.locator("[data-per-viewport-unavailable]")).toContainText(`Per viewport needs the crawl set measured as a set. Run ariadne measure ${OVERVIEW_SET_ID}`);
      await expect(page.locator('table[data-completeness="member"]')).toBeVisible();
    } finally {
      fs.renameSync(path.join(setDir, "scores-set.json.off"), path.join(setDir, "scores-set.json"));
    }
  });
});

test.describe("states and links", () => {
  test("not measured: set B's desktop member reads 'Not measured yet.' with the Measure action and no tiles", async ({ page }) => {
    const { setB } = runs();
    await open(page, `/snapshots/${setB.members.desktop}/overview`);
    // drift-measure-action: the Measure action in place of the CLI sentence.
    const notice = page.locator("[data-not-measured]");
    await expect(notice).toHaveText(/^\s*Not measured yet\./);
    await expect(notice).not.toContainText("ariadne measure");
    await expect(notice.locator("[data-measure-button]")).toHaveText("Measure this snapshot");
    await expect(notice.getByRole("button", { name: "Measure this snapshot", exact: true })).toBeVisible();
    await expect(page.locator("dl.overview-tiles")).toHaveCount(0);
    await expectAxeClean(page, "App overview, not measured");
  });

  test("entry links: the set page's members table, Other snapshots on /sets and the States table's snapshot tabs lead to the App overview", async ({ page }) => {
    const { setA } = runs();
    // Pass 1 (option C): the members table moved from the crawl-set list to the set page; Other snapshots is on /sets.
    await open(page, `/sets/${setA.id}`);
    const desktopRow = page.locator(`tr[data-viewport="desktop"]`);
    await expect(desktopRow.getByRole("link", { name: "App overview of desktop" })).toHaveAttribute("href", `/snapshots/${setA.members.desktop}/overview`);
    await expect(desktopRow.getByRole("link", { name: "States of desktop" })).toHaveAttribute("href", `/snapshots/${setA.members.desktop}/states`);
    await open(page, "/sets");
    await expect(page.locator(`tr[data-snapshot-id="${XSS_SNAPSHOT_ID}"]`).getByRole("link", { name: `App overview of ${XSS_SNAPSHOT_ID}` }))
      .toHaveAttribute("href", `/snapshots/${XSS_SNAPSHOT_ID}/overview`);

    await open(page, `/sets/${OVERVIEW_SET_ID}`);
    await page.locator('tr[data-viewport="mobile"]').getByRole("link", { name: "App overview of mobile" }).click();
    await expect(page).toHaveURL(new RegExp(`${MOBILE}$`));

    await open(page, `/snapshots/${OVERVIEW_DESKTOP_ID}/states?curves=none`);
    const tabs = page.getByRole("navigation", { name: "Snapshot sections" });
    await expect(tabs.getByRole("link", { name: "App overview" })).toHaveAttribute("href", `${DESKTOP}?curves=none`);
    await tabs.getByRole("link", { name: "App overview" }).click();
    const here = page.getByRole("navigation", { name: "Snapshot sections" });
    await expect(here.getByRole("link", { name: "App overview" })).toHaveAttribute("aria-current", "page");
    await expect(here.getByRole("link", { name: "States" })).toHaveAttribute("href", `/snapshots/${OVERVIEW_DESKTOP_ID}/states?curves=none`);
    // Member tabs keep the view parameters.
    await expect(page.getByRole("navigation", { name: "Members" }).getByRole("link", { name: "mobile 390×844" })).toHaveAttribute("href", `${MOBILE}?curves=none`);
    await expect(page.getByRole("link", { name: "Back to overview · signed-out" })).toHaveAttribute("href", `/sets/${OVERVIEW_SET_ID}`);
  });

  test("AC8: unknown, '..' and malformed snapshot ids are 404", async () => {
    for (const p of [
      "/snapshots/..%2Fx/overview",
      "/snapshots/%2E%2E/overview",
      "/snapshots/nope-signed-out-desktop-20990101T000000Z/overview",
      `/snapshots/${"a".repeat(300)}/overview`,
      "/snapshots/.hidden/overview",
    ]) {
      expect((await raw({ path: p })).status, p).toBe(404);
    }
  });
});

// ---------- drift-measure-action: the Measure action in the not-measured notice ----------
// Spec: .pHive/epics/ui-quality-passes/specs/drift-measure-action.feature. A standalone copy of set B's
// desktop member (no scores.json) is measured here, so the real measure the stub runs on 'done' changes
// nothing another spec reads; afterAll removes it, the stub plan and every job these tests started.

test.describe("[drift-measure-action] Measure this snapshot", () => {
  const ID = "unmeasured-e2e-desktop-20261220T000000Z";
  const PLAN = path.join(E2E_HOME, "stub-measure.json");
  const started: string[] = [];
  const plan = (p: { stepMs: number; outcome: "done" | JobErrorCode }): void => fs.writeFileSync(PLAN, JSON.stringify(p));
  const progress = (page: Page) => page.locator("[data-not-measured] [data-measure-progress]");
  const badge = (page: Page) => progress(page).locator(".badge").first();
  const button = (page: Page) => page.locator("[data-not-measured]").getByRole("button", { name: "Measure this snapshot", exact: true });
  let firstState = "";

  /** A fresh unmeasured copy of set B's desktop member (graph id rewritten, out of the set). */
  function makeUnmeasured(): void {
    const src = path.join(E2E_RUNS, runs().setB.members.desktop as string);
    const dst = path.join(E2E_RUNS, ID);
    fs.rmSync(dst, { recursive: true, force: true });
    fs.cpSync(src, dst, { recursive: true, filter: (f) => !/(checkpoint|scores)\.json$|scores\.sqlite/.test(f) });
    const graph = JSON.parse(fs.readFileSync(path.join(dst, "graph.json"), "utf8"));
    graph.snapshot = { ...graph.snapshot, id: ID, crawlSet: null };
    fs.writeFileSync(path.join(dst, "graph.json"), JSON.stringify(graph));
    firstState = graph.states[0].id;
  }
  const endJobs = (): void => {
    for (const id of started) {
      try {
        const j = readJob(id);
        if (j.state === "queued" || j.state === "running") writeJob({ ...j, state: "cancelled", finishedAt: new Date().toISOString() });
      } catch {
        // gone
      }
    }
  };
  const overview = () => `/snapshots/${ID}/overview`;
  const detail = () => `/snapshots/${ID}/states/${firstState}`;
  /** State detail keeps the notice in the Metric tree fold; open it. */
  async function openFold(page: Page): Promise<void> {
    const fold = page.locator("[data-metric-tree]");
    if (!(await fold.evaluate((el) => (el as HTMLDetailsElement).open))) await fold.locator("> summary").click();
  }

  test.beforeAll(() => makeUnmeasured());
  test.afterAll(() => {
    endJobs();
    fs.rmSync(PLAN, { force: true });
    fs.rmSync(path.join(E2E_RUNS, ID), { recursive: true, force: true });
  });

  test("App overview: one same-origin JSON POST {id}, queued -> running -> done inline, then the notice is gone; axe idle and running", async ({ page }) => {
    test.setTimeout(180_000);
    makeUnmeasured();
    plan({ stepMs: 2500, outcome: "done" });
    await open(page, overview());
    await expect(button(page)).toBeVisible();
    await expectAxeClean(page, "App overview, not measured, idle");
    const writes: { method: string; url: string; type: string | undefined; body: string | null }[] = [];
    page.on("request", (r) => {
      if (!["GET", "HEAD"].includes(r.method())) writes.push({ method: r.method(), url: r.url(), type: r.headers()["content-type"], body: r.postData() });
    });
    const before = stubCalls().length;
    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/api/measure") && r.request().method() === "POST"),
      button(page).click(),
    ]);
    const body = (await res.json()) as { ok: boolean; jobId: string };
    started.push(body.jobId);
    expect(res.status()).toBe(200);
    expect(Object.keys(body).sort()).toEqual(["jobId", "ok"]);
    expect(body.ok).toBe(true);
    expect(writes).toEqual([{ method: "POST", url: new URL("/api/measure", page.url()).toString(), type: "application/json", body: JSON.stringify({ id: ID }) }]);
    expect(stubCalls().slice(before)).toEqual([{ argv: ["measure", "--background", "--json", "--", ID], caller: "ui" }]);

    await expect(badge(page)).toHaveText("Queued");
    await expect(button(page)).toHaveAttribute("aria-disabled", "true");
    await expect(progress(page).getByRole("link", { name: "Open job page" })).toHaveAttribute("href", `/jobs/${body.jobId}`);
    await expect(badge(page)).toHaveText("Running", { timeout: 15_000 });
    await expect(progress(page).getByRole("progressbar", { name: "Job progress" })).toBeVisible();
    await expectAxeClean(page, "App overview, not measured, running");
    // 'done' refreshes the page: the snapshot is measured now, so the notice (and the button) are gone.
    await expect(page.locator("[data-not-measured]")).toHaveCount(0, { timeout: 90_000 });
    expect(readJob(body.jobId).state).toBe("done");
    expect(writes).toHaveLength(1);
    await expect(page.locator("body")).not.toContainText("RAW-STDERR");
  });

  test("State detail: the same action in the notice; a failed job shows its designed state, never the raw message", async ({ page }) => {
    test.setTimeout(120_000);
    makeUnmeasured();
    plan({ stepMs: 150, outcome: "internal" });
    await open(page, detail());
    await openFold(page);
    const notice = page.locator("[data-not-measured]");
    await expect(notice).toHaveText(/^\s*Not measured yet\./);
    await expect(notice).not.toContainText("ariadne measure");
    await expect(notice.locator("[data-measure-button]")).toHaveText("Measure this snapshot");
    await expectAxeClean(page, "State detail, not measured, idle");
    const before = stubCalls().length;
    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/api/measure") && r.request().method() === "POST"),
      button(page).click(),
    ]);
    const body = (await res.json()) as { ok: boolean; jobId: string };
    started.push(body.jobId);
    expect(body.ok).toBe(true);
    expect(res.request().postData()).toBe(JSON.stringify({ id: ID }));
    expect(stubCalls().slice(before)).toEqual([{ argv: ["measure", "--background", "--json", "--", ID], caller: "ui" }]);
    await expect(progress(page).locator(".job-error-title")).toHaveText(ERROR_TEXT.internal.title, { timeout: 15_000 });
    await expect(progress(page)).toContainText(ERROR_TEXT.internal.message);
    await expect(progress(page).getByRole("link", { name: "Open job page" })).toBeVisible();
    await expect(page.locator("body")).not.toContainText("RAW-STDERR");
    await expect(page.locator("body")).not.toContainText("/secret/path");
    await expect(notice).toBeVisible();
  });

  test("an active measure job at render: on both pages the button is focusable, aria-disabled and the progress shows; axe light and dark", async ({ page }) => {
    makeUnmeasured();
    const now = new Date().toISOString();
    const job = jobStatus(newJobId(), {
      kind: "measure", state: "running", member: null, pid: process.pid, startedAt: now, heartbeatAt: now, lastRunDir: path.join(E2E_RUNS, ID),
      progress: { phase: "measure", done: 1, total: 4 },
    });
    writeJob(job);
    started.push(job.id);
    try {
      for (const url of [overview(), detail()]) {
        await open(page, url);
        if (url === detail()) await openFold(page);
        await expect(button(page), url).toHaveAttribute("aria-disabled", "true");
        await button(page).focus();
        await expect(button(page), url).toBeFocused();
        await expect(badge(page), url).toHaveText("Running");
        await expect(progress(page).getByRole("progressbar", { name: "Job progress" }), url).toHaveAttribute("aria-valuenow", "1");
        await expectAxeClean(page, `${url}, active job`);
      }
    } finally {
      writeJob({ ...readJob(job.id), state: "cancelled", finishedAt: new Date().toISOString() });
    }
  });

  test("State detail: unknown and malformed ids are 404", async () => {
    for (const p of [`/snapshots/nope-signed-out-desktop-20990101T000000Z/states/0000000000000000`, `/snapshots/${ID}/states/not-a-state-id`, "/snapshots/..%2Fx/states/0000000000000000"]) {
      expect((await raw({ path: p })).status, p).toBe(404);
    }
  });
});

test.describe("[SEC MOD-1] hostile crawled text", () => {
  test("a feature named with both payloads, and a route prefix holding the script payload, render as literal text and run nothing", async ({ page }) => {
    armXss(page);
    await open(page, DESKTOP);
    await expect(featureRow(page, HOSTILE_FEATURE).getByRole("rowheader")).toContainText(HOSTILE_TEXT);
    await expect(featureRow(page, HOSTILE_FEATURE).getByRole("rowheader")).toContainText(SCRIPT_PAYLOAD);
    await expectNoXss(page);
    // No crawled URL is linked on this view: every link is a same-origin path. Not javascript:, not an
    // absolute URL, and not protocol-relative ("//host" or "/\\host", which browsers resolve off-site).
    const hrefs = await page.locator("a[href]").evaluateAll((els) => els.map((e) => e.getAttribute("href") ?? ""));
    expect(hrefs.length).toBeGreaterThan(0);
    for (const h of hrefs) {
      expect(/^\s*javascript:/i.test(h), h).toBe(false);
      // The layout's skip link is the one in-page fragment ("#main").
      expect(h === "#main" || /^\/(?![\/\\])/.test(h), `${h} is a same-origin path`).toBe(true);
      expect(new URL(h, page.url()).origin, h).toBe(new URL(page.url()).origin);
    }
    await open(page, `${DESKTOP}?per=viewport`);
    await expectNoXss(page);
    await expectAxeClean(page, "App overview, hostile feature, per viewport");
  });

  test("the xss-fixture snapshot's overview (not measured) runs no script", async ({ page }) => {
    armXss(page);
    await open(page, `/snapshots/${XSS_SNAPSHOT_ID}/overview`);
    await expect(page.locator("[data-not-measured]")).toBeVisible();
    await expectNoXss(page, { shown: [] });
  });

  test("hostile query values are ignored and never echoed", async ({ page }) => {
    armXss(page);
    const q = new URLSearchParams({ curves: "../zzcurves<img src=x onerror=window.__xss=1>", per: "javascript:zzper" });
    await open(page, `${DESKTOP}?${q}`);
    const html = await page.locator("main").innerHTML();
    for (const s of ["zzcurves", "zzper"]) expect(html).not.toContain(s);
    await expect(page.locator('table[data-completeness="member"]')).toBeVisible();
    await expectNoXss(page);
  });
});

test("AC8: the e2e wrote no tracked file", () => {
  expect(gitStatus()).toBe(gitBefore);
});
