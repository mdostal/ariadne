// ui-engine-ab: engine A and engine B side by side (G1 brief view 10c) on the production standalone
// build. Flow detail: the Engine A, Engine B and Difference tiles with their labels (B's version read
// from the stored timing), the D12 caveat, the steps table with each engine's operators and subtotal
// aligned by step; "engine B not measured" for an older measure (tablet) and for engine B's recorded
// failure (desktop "sugg-4be1a09c"). Flows table: the optional "B seconds (relative)" column added from
// the ColumnPicker, coloured by flowQuantiles' engine B rank (run node-side) in the relative palette.
// axe in light and dark, the XSS harness, a hostile cols value, and no tracked-file writes.
// Spec: .pHive/epics/ui-complexity-scoring/specs/ui-engine-ab.feature
//
// beforeAll writes the flows fixture sets (fixtures/make-flows-set.ts, timed by measure's ENGINES, so
// timings.B is engine B's real output, not hand-written); afterAll removes them, as flows.spec.ts does.
// The expected numbers are read from the scores.json files the fixture wrote.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import type { FlowRecord, ScoresFile } from "../../src/measure/scores.ts";
import { engineDifference, totalText } from "../lib/flows-view";
import { quintileBin } from "../lib/scale";
import type { RunsSummary } from "./fixtures/make-runs";
import { E2E_HOME, E2E_RUNS, RUNS_SUMMARY } from "./env";
import { armXss, expectNoXss, HOSTILE_TEXT, JS_URL } from "./fixtures/hostile";
import {
  FL6_MEMBERS, FL6_SET_ID, FLA_MEMBERS, FLA_SET_ID, FLOW_CURVES, FLW_MEMBERS, FLW_SET_ID, FLX_MEMBERS, FLX_SET_ID, flwSnapshot, HOSTILE_ROUTE,
} from "./fixtures/flows-set";
import { axe, raw } from "./helpers";

test.describe.configure({ mode: "serial" });

const UI = path.resolve(__dirname, "..");
const REPO = path.dirname(UI);
const FLOWS = `/sets/${FLW_SET_ID}/flows`;
const B_COL = "timings.B";
const WITH_B = `${FLOWS}?curves=none&cols=${encodeURIComponent(`path.steps,path.clicks,path.typing,path.seconds,${B_COL},families,complexity`)}`;
const PRESET = { desktop: "mouse@1", tablet: "touch@1", mobile: "touch@1" } as const;
const MISSING = "engine B not measured";
const B_FAILED = "Engine B could not time this path; engine A is unaffected.";
const MINUS = "−";
const DECLARED = ["publish-campaign", "invite-accept", "sugg-4be1a09c", "nowhere", "hostile-flow"];

let gitBefore = "";
/** axe violations over this file's scans (the story's metric ui.axe_violations.engine_ab). */
let violations = 0;

const gitStatus = (): string => spawnSync("git", ["status", "--porcelain"], { cwd: REPO, encoding: "utf8" }).stdout;
const runs = (): RunsSummary => JSON.parse(fs.readFileSync(RUNS_SUMMARY, "utf8")) as RunsSummary;
const removeFlowsSets = (): void => {
  for (const p of [
    ...[FLW_SET_ID, FLX_SET_ID, FLA_SET_ID, FL6_SET_ID].map((id) => path.join(E2E_RUNS, "sets", id)),
    ...[...FLW_MEMBERS, ...FLX_MEMBERS, ...FLA_MEMBERS, ...FL6_MEMBERS].map((m) => path.join(E2E_RUNS, m.snapshotId)),
    path.join(E2E_HOME, "curves", `${FLOW_CURVES}.json`),
  ]) {
    fs.rmSync(p, { recursive: true, force: true });
  }
};

test.beforeAll(() => {
  gitBefore = gitStatus();
  removeFlowsSets();
  const r = spawnSync(process.execPath, ["--import", "tsx", "ui/e2e/fixtures/make-flows-set.ts", E2E_RUNS, E2E_HOME, runs().fixture.id], {
    cwd: REPO, encoding: "utf8", timeout: 120_000, env: { ...process.env, ARIADNE_RUNS: E2E_RUNS },
  });
  expect(r.status, `${r.stdout}${r.stderr}`).toBe(0);
});

test.afterAll(() => {
  removeFlowsSets();
  console.log(`[metric] ui.axe_violations.engine_ab = ${violations}`);
});

/** The scores.json the fixture wrote for flw member `member`. */
function scoresOf(member: keyof typeof PRESET): ScoresFile {
  return JSON.parse(fs.readFileSync(path.join(E2E_RUNS, flwSnapshot(member), "scores.json"), "utf8")) as ScoresFile;
}
const recordOf = (member: keyof typeof PRESET, flowId: string): FlowRecord => scoresOf(member).flows[flowId];

/** flowQuantiles for the flows set's `viewportClass`, run node-side through the read library. */
const quantileCache = new Map<string, Record<string, Record<string, number>>>();
function quantiles(viewportClass: string): Record<string, Record<string, number>> {
  const hit = quantileCache.get(viewportClass);
  if (hit) return hit;
  const r = spawnSync(process.execPath, ["--import", "tsx", "ui/e2e/fixtures/make-flows-set.ts", "--quantiles", E2E_RUNS, E2E_HOME, viewportClass], {
    cwd: REPO, encoding: "utf8", timeout: 120_000,
  });
  expect(r.status, r.stderr).toBe(0);
  const out = JSON.parse(r.stdout.trim().split("\n").pop() ?? "") as Record<string, Record<string, number>>;
  quantileCache.set(viewportClass, out);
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

/** Loads a flows page and waits until it has hydrated (every step thumbnail marks itself ready). */
async function open(page: Page, url: string): Promise<void> {
  const res = await page.goto(url);
  expect(res?.status(), url).toBe(200);
  const thumbs = page.locator(".ov-thumb");
  const n = await thumbs.count();
  for (let i = 0; i < n; i++) await expect(thumbs.nth(i)).toHaveAttribute("data-ready", "");
}

const tile = (page: Page, engine: "A" | "B"): Locator => page.locator(`[data-total][data-engine="${engine}"]`);
const stepRow = (page: Page, n: number): Locator => page.locator(`tr[data-step="${n}"]`);
const opsCell = (page: Page, n: number, engine: "A" | "B"): Locator => stepRow(page, n).locator(`td.step-ops[data-engine="${engine}"]`);
const row = (page: Page, id: string): Locator => page.locator(`tr[data-flow-id="${id}"]`);
const cell = (page: Page, id: string, member: string, col: string): Locator => row(page, id).locator(`td[data-member="${member}"][data-col="${col}"]`);
const label = (engine: "A" | "B", version: string, preset: string): string => `relative/predicted (${engine} ${version}, ${preset})`;

test.describe("Flow detail: engine A and engine B", () => {
  test("AC1: both totals with their labels, B − A and B / A as text, and the D12 caveat", async ({ page }) => {
    for (const member of ["desktop", "mobile"] as const) {
      const rec = recordOf(member, "publish-campaign");
      const a = rec.timings.A;
      const b = rec.timings.B;
      expect(b, `${member} has engine B's timing`).toBeTruthy();
      // The version is the stored one (cogulator@<sha7>), never hard-coded in the UI.
      expect(b.version).toMatch(/^cogulator@[0-9a-f]{7}$/);
      expect(a.version).toBe("klm@1");
      await open(page, `${FLOWS}/publish-campaign?member=${member}`);
      await expect(tile(page, "A").locator("dt")).toHaveText("Engine A");
      await expect(tile(page, "B").locator("dt")).toHaveText("Engine B");
      await expect(tile(page, "A").locator("[data-total-seconds]")).toHaveText(totalText(a.seconds));
      await expect(tile(page, "A").locator("[data-timing-label]")).toHaveText(label("A", "klm@1", PRESET[member]));
      await expect(tile(page, "B").locator("[data-total-seconds]")).toHaveText(totalText(b.seconds));
      await expect(tile(page, "B").locator("[data-timing-label]")).toHaveText(label("B", b.version, PRESET[member]));

      const d = engineDifference(a.seconds, b.seconds);
      expect(d).not.toBeNull();
      const diff = Math.round((b.seconds - a.seconds) * 10) / 10;
      const signed = diff > 0 ? `+${diff.toFixed(1)}` : diff < 0 ? `${MINUS}${Math.abs(diff).toFixed(1)}` : "0.0";
      const ratio = (Math.round((b.seconds / a.seconds) * 100) / 100).toFixed(2);
      const diffTile = page.locator("[data-difference]");
      await expect(diffTile.locator("dt")).toHaveText("Difference");
      await expect(diffTile.locator("[data-difference-value]")).toHaveText(`B ${MINUS} A = ${signed}`);
      await expect(diffTile.locator("[data-ratio]")).toHaveText(`B / A = ${ratio}`);
      await expect(diffTile.locator("[data-same-path]")).toHaveText("same path, two engines");
      // AC5: the difference is text with an explicit sign and value, never a colour.
      await expect(diffTile.locator("[data-difference-value]")).toHaveText(/^B − A = (?:[+−]\d+\.\d|0\.0)$/);
      await expect(diffTile.locator("[data-palette]")).toHaveCount(0);

      // The planner-confirmed caveat (D12): B is a check on A's constants, not a second opinion.
      const caveat = page.locator("[data-engine-caveat]");
      await expect(caveat).toContainText("check on engine A's constants, not a second model");
      await expect(caveat).toContainText("no pointing geometry");
      await expect(caveat).toContainText("engine A's scroll counts and choice time");
      await expect(caveat).toContainText("it is not a measurement");
      // No figure carries a bare "s".
      expect(await page.locator("main").innerText()).not.toMatch(/\d(?:\.\d+)?\s?s\b/);
    }
    await expectAxeClean(page, "Flow detail: A and B (mobile)");
  });

  test("AC2: each step lists A's and B's own operators side by side, aligned by step, with B's notes; subtotals sum to each total", async ({ page }) => {
    const rec = recordOf("desktop", "publish-campaign");
    const a = rec.timings.A;
    const b = rec.timings.B;
    await open(page, `${FLOWS}/publish-campaign`);
    // textContent: the headers are uppercased by CSS only; each operators header carries its engine's label.
    expect(await page.locator("table[data-steps] thead th").allTextContents()).toEqual([
      "#", "From state", "Action", `A operators${label("A", "klm@1", "mouse@1")}`, "A subtotal", `B operators${label("B", b.version, "mouse@1")}`, "B subtotal",
    ]);
    for (let n = 1; n <= 5; n++) {
      const aOps = a.operators.filter((o) => o.step === n - 1);
      const bOps = b.operators.filter((o) => o.step === n - 1);
      // Each engine's own operators: B's count differs from A's (Look, Think, Point, Cognitive_processor, Click).
      expect(await opsCell(page, n, "A").locator("li").evaluateAll((els) => els.map((e) => e.getAttribute("data-op")))).toEqual(aOps.map((o) => o.op));
      expect(await opsCell(page, n, "B").locator("li").evaluateAll((els) => els.map((e) => e.getAttribute("data-op")))).toEqual(bOps.map((o) => o.op));
      for (const [i, o] of bOps.entries()) await expect(opsCell(page, n, "B").locator("li").nth(i)).toContainText(`(${o.note})`);
      await expect(stepRow(page, n).locator('td[data-engine="B"] .seconds-label')).toHaveText(label("B", b.version, "mouse@1"));
    }
    await expect(opsCell(page, 1, "B")).toContainText("(Look)");
    await expect(opsCell(page, 3, "B")).toContainText("(Type; 11 characters)");
    await expect(opsCell(page, 5, "B")).toContainText("(Click; blocked)");
    for (const [engine, total] of [["A", a.seconds], ["B", b.seconds]] as const) {
      const subs = await page.locator(`td[data-subtotal][data-engine="${engine}"]`).evaluateAll((els) => els.map((e) => Number(e.getAttribute("data-subtotal"))));
      expect(subs.length, engine).toBe(5);
      expect(Math.abs(subs.reduce((x, y) => x + y, 0) - total), `${engine} subtotals sum to its total`).toBeLessThan(1e-9);
      await expect(tile(page, engine).locator("[data-total-seconds]")).toHaveText(totalText(subs.reduce((x, y) => x + y, 0)));
    }
    await expect(page.locator("[data-b-none]")).toHaveCount(0);
    await expect(page.locator("[data-operator-key]")).toContainText("Engine B's operators name the Cogulator operator");
  });

  test("AC2: the joined flow aligns B by step across the seam, and its B subtotals sum to B's total", async ({ page }) => {
    const b = recordOf("desktop", "invite-accept").timings.B;
    await open(page, `${FLOWS}/invite-accept`);
    await expect(page.locator("tr[data-seam] td")).toHaveAttribute("colspan", "7");
    const subs = await page.locator('td[data-subtotal][data-engine="B"]').evaluateAll((els) => els.map((e) => Number(e.getAttribute("data-subtotal"))));
    expect(subs.length).toBe(4);
    expect(Math.abs(subs.reduce((x, y) => x + y, 0) - b.seconds)).toBeLessThan(1e-9);
    await expect(opsCell(page, 3, "B")).toContainText("(Click; blocked)");
    await expect(opsCell(page, 4, "B")).toContainText("(Click; blocked)");
    await expectAxeClean(page, "Flow detail: joined, A and B");
  });

  test("AC3: an older measure (no timings.B) reads 'engine B not measured' in B's tile and cells, with no error", async ({ page }) => {
    expect(recordOf("tablet", "publish-campaign").timings.B).toBeUndefined();
    await open(page, `${FLOWS}/publish-campaign?member=tablet`);
    await expect(tile(page, "A").locator("[data-timing-label]")).toHaveText(label("A", "klm@1", "touch@1"));
    await expect(tile(page, "B").locator("[data-timing-failed]")).toHaveText(MISSING);
    await expect(tile(page, "B").locator("[data-timing-label]")).toHaveCount(0);
    await expect(page.locator("[data-timing-reason]")).toHaveCount(0);
    await expect(page.locator("td.step-ops-b")).toHaveCount(5);
    for (const td of await page.locator("td.step-ops-b").all()) await expect(td).toHaveText(MISSING, { useInnerText: true }); // without the card label (mobile-flow-detail)
    await expect(page.locator("[data-difference-none]")).toHaveText("needs both engines' timings · same path, two engines");
    await expect(page.locator("[data-difference-value]")).toHaveCount(0);
    await expect(page.locator(".flows-error, [data-flows-error]")).toHaveCount(0);
    await expectAxeClean(page, "Flow detail: B not measured");
  });

  test("AC3: engine B's recorded failure (timingErrors) reads 'engine B not measured' with the designed reason, never the raw one", async ({ page }) => {
    const s = scoresOf("desktop");
    const reason = s.timingErrors?.["sugg-4be1a09c"]?.B;
    expect(reason, "the fixture recorded engine B's real failure").toMatch(/^engine B: /);
    expect(s.flows["sugg-4be1a09c"].timings.B).toBeUndefined();
    await open(page, `${FLOWS}/sugg-4be1a09c`);
    await expect(tile(page, "A").locator("[data-total-seconds]")).toHaveText(totalText(s.flows["sugg-4be1a09c"].timings.A.seconds));
    await expect(tile(page, "B").locator("[data-timing-failed]")).toContainText(MISSING);
    await expect(tile(page, "B").locator("[data-timing-reason]")).toHaveText(B_FAILED);
    await expect(page.locator("td.step-ops-b")).toHaveText(MISSING, { useInnerText: true }); // without the card label (mobile-flow-detail)
    expect(await page.locator("body").innerText()).not.toContain(reason as string);
    expect(await page.content()).not.toContain(reason as string);
    await expectAxeClean(page, "Flow detail: B failed");
  });

  test("AC3: engine A failed and B absent: both tiles say so in designed words", async ({ page }) => {
    await open(page, `${FLOWS}/sugg-4be1a09c?member=mobile`);
    await expect(tile(page, "A").locator("[data-timing-failed]")).toContainText("Engine A could not time this path.");
    await expect(tile(page, "B").locator("[data-timing-failed]")).toHaveText(MISSING);
    await expect(page.locator("[data-difference-none]")).toHaveCount(1);
    await expectAxeClean(page, "Flow detail: A failed, B absent");
  });
});

test.describe("Flows table: the B seconds column", () => {
  test("AC4: 'B seconds (relative)' is optional: added from the ColumnPicker's Path group, then shown per member in the relative palette", async ({ page }) => {
    await open(page, `${FLOWS}?view=all&curves=none`);
    await expect(page.locator(`td[data-col="${B_COL}"]`)).toHaveCount(0);
    await page.getByRole("button", { name: "Columns · Flows" }).click();
    const panel = page.getByRole("region", { name: "Columns" });
    const option = panel.locator("label", { has: page.locator(`input[data-leaf="${B_COL}"]`) });
    await expect(option).toContainText("B seconds (relative)");
    await expect(option).toContainText("not a leaf (no score)");
    await expect(panel.locator('fieldset[data-family="path"]')).toContainText("B seconds (relative)");
    await page.locator(`input[data-leaf="${B_COL}"]`).check();
    await page.getByRole("button", { name: "Apply columns" }).click();
    await page.waitForURL(/cols=/);
    expect(new URL(page.url()).searchParams.get("cols")?.split(",")).toContain(B_COL);
    await open(page, page.url());

    for (const [i, m] of FLW_MEMBERS.entries()) {
      const th = page.locator(`th[data-sort-col="m${i}:${B_COL}"]`);
      await expect(th.locator(".sort-btn")).toContainText("B seconds");
      const scores = scoresOf(m.name as keyof typeof PRESET);
      const bVersion = Object.values(scores.flows).find((f) => f.timings?.B)?.timings.B.version;
      if (bVersion) {
        await expect(th.locator("[data-tag]")).toHaveText("relative");
        await expect(th.locator("[data-seconds-label]")).toHaveText(label("B", bVersion, PRESET[m.name as keyof typeof PRESET]));
      } else {
        // Tablet (an older measure) has no engine B ranks: no "relative" tag, no label.
        expect(m.name).toBe("tablet");
        expect(quantiles(m.name)["timings.B@flow"]).toBeUndefined();
        await expect(th.locator("[data-tag]")).toHaveCount(0);
        await expect(th.locator("[data-seconds-label]")).toHaveCount(0);
      }
    }
    await expect(page.locator("[data-legend-relative] .scale-legend-title")).toHaveText("relative within each viewport");

    let coloured = 0;
    for (const m of FLW_MEMBERS) {
      const q = quantiles(m.name)["timings.B@flow"] ?? {};
      const scores = scoresOf(m.name as keyof typeof PRESET);
      for (const id of DECLARED) {
        const rec = scores.flows[id];
        const td = cell(page, id, m.name, B_COL);
        if (rec.status !== "resolved") {
          await expect(td).toHaveCount(0); // a not-found flow spans the member's group
          continue;
        }
        const b = rec.timings.B;
        if (!b) {
          await expect(td, `${m.name} ${id}`).toHaveText(MISSING, { useInnerText: true }); // without the card label (mobile-flows-table)
          await expect(td.locator('[data-palette="relative"]')).toHaveCount(0);
          continue;
        }
        const chip = td.locator('[data-palette="relative"]');
        const expected = q[`${m.snapshotId}:${id}`];
        expect(expected, `${m.name} ${id} is ranked`).toBeDefined();
        await expect(chip, `${m.name} ${id}`).toHaveAttribute("data-bin", String(quintileBin(expected)));
        await expect(chip).toContainText(`Q${quintileBin(expected)}`);
        await expect(chip).toContainText(`${totalText(b.seconds)} relative/predicted`);
        await expect(td.locator('[data-palette="score"]')).toHaveCount(0);
        coloured++;
      }
    }
    expect(coloured).toBeGreaterThanOrEqual(5);
  });

  test("AC3: with no timings.B (tablet, an older measure; desktop's engine B failure) the B cells read 'engine B not measured', with no error", async ({ page }) => {
    await open(page, WITH_B);
    // innerText: the cell's card label (mobile-flows-table) shows on cards only.
    for (const id of ["publish-campaign", "sugg-4be1a09c", "hostile-flow"]) await expect(cell(page, id, "tablet", B_COL)).toHaveText(MISSING, { useInnerText: true });
    await expect(cell(page, "sugg-4be1a09c", "desktop", B_COL)).toHaveText(MISSING, { useInnerText: true });
    await expect(cell(page, "sugg-4be1a09c", "desktop", "path.seconds").locator('[data-palette="relative"]')).toHaveCount(1);
    await expect(page.locator("[data-flows-error]")).toHaveCount(0);
    const reason = scoresOf("desktop").timingErrors?.["sugg-4be1a09c"]?.B as string;
    expect(await page.locator("body").innerText()).not.toContain(reason);
  });

  test("AC4: the B column sorts by engine B's seconds, flows without it last", async ({ page }) => {
    await open(page, `${WITH_B}&sort=${encodeURIComponent(`m0:${B_COL}:desc`)}`);
    await expect(page.locator(`th[data-sort-col="m0:${B_COL}"]`)).toHaveAttribute("aria-sort", "descending");
    const scores = scoresOf("desktop");
    const ids = await page.locator("tbody tr[data-flow-id]").evaluateAll((els) => els.map((e) => e.getAttribute("data-flow-id") as string));
    const values = ids.map((id) => scores.flows[id]?.timings?.B?.seconds ?? null);
    const present = values.filter((v): v is number => v !== null);
    expect(present.length).toBeGreaterThan(1);
    expect(present).toEqual([...present].sort((x, y) => y - x));
    expect(values.slice(present.length).every((v) => v === null), "flows without B come last").toBe(true);
  });

  test("AC5: axe finds no violation on the Flows table with the B column, in light and dark", async ({ page }) => {
    for (const url of [WITH_B, `${WITH_B}&auto=1&group=kind`]) {
      await open(page, url);
      await expectAxeClean(page, url);
    }
    for (const chip of await page.locator(`td[data-col="${B_COL}"] [data-palette="relative"]`).all()) await expect(chip.locator(".scale-tag")).toHaveText(/^Q[1-5]$/);
  });

  test("[SEC] an unknown cols token is dropped, never echoed; the hostile flow renders as literal text with the B column", async ({ page }) => {
    const hostileCols = `${FLOWS}?cols=${encodeURIComponent(`${B_COL},<img src=x onerror=1>,timings.Z`)}`;
    expect((await raw({ path: hostileCols })).status).toBe(200);
    armXss(page);
    await open(page, hostileCols);
    // The page's own markup (Next's router state, in <script>, carries the request URL percent-encoded):
    // the unknown tokens are dropped, the B column kept.
    const markup = await page.evaluate(() => {
      const body = document.body.cloneNode(true) as HTMLElement;
      for (const s of body.querySelectorAll("script")) s.remove();
      return body.innerHTML;
    });
    // (The hostile fixture flow's name holds "onerror=window.__xss=1" as escaped text; this token is "onerror=1".)
    expect(markup).not.toContain("onerror=1");
    expect(markup).not.toContain("timings.Z");
    await expect(page.locator(`th[data-sort-col="m0:${B_COL}"]`)).toHaveCount(1);
    await open(page, `${WITH_B}&auto=1`);
    await expect(cell(page, "hostile-flow", "desktop", B_COL).locator('[data-palette="relative"]')).toHaveCount(1);
    await expectNoXss(page, { shown: [HOSTILE_TEXT] });
    await open(page, `${FLOWS}/hostile-flow`);
    await expect(tile(page, "B").locator("[data-timing-label]")).toHaveCount(1);
    await expectNoXss(page, { shown: [HOSTILE_TEXT, HOSTILE_ROUTE, JS_URL] });
    await expectAxeClean(page, "Flow detail: hostile, A and B");
  });

  test("AC6: the e2e wrote no tracked file", () => {
    expect(gitStatus()).toBe(gitBefore);
  });
});
