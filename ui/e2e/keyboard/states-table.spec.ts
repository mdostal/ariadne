// a11y-keyboard-specs: keyboard assertions for the States table (/snapshots/<id>/states, C1 view
// states-table) at desktop-suite size, beside ui/e2e/states-table.spec.ts, which is not edited. The four
// test ids and the C8 rule are in ./keyboard.ts; a failure with a file under
// ui/e2e/known-failures/keyboard/ is expected, and the check holding while that file exists fails.
// Spec: .pHive/epics/ui-quality-passes/specs/a11y-keyboard-specs.feature
//
// beforeAll writes the sibling's table fixture set (fixtures/make-table-set.ts) into E2E_RUNS; afterAll
// removes it, as the sibling does.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { E2E_RUNS } from "../env";
import { TABLE_DESKTOP_ID, TABLE_MOBILE_ID, TABLE_SET_ID } from "../fixtures/table-set";
import { checkFocusVisible, checkNoTrap, checkTabOrder, fail, focusLandsOn, KeyboardChecks, openPage, SHELL_CONTROLS, tabTo, type Expected } from "./keyboard";

const REPO = path.resolve(__dirname, "..", "..", "..");
const PAGE_URL = `/snapshots/${TABLE_DESKTOP_ID}/states?scope=page`;
const SORT_COL = "items.controls";

const removeTableSet = (): void => {
  for (const p of [path.join(E2E_RUNS, "sets", TABLE_SET_ID), path.join(E2E_RUNS, TABLE_DESKTOP_ID), path.join(E2E_RUNS, TABLE_MOBILE_ID)]) {
    fs.rmSync(p, { recursive: true, force: true });
  }
};

test.beforeAll(() => {
  removeTableSet();
  const r = spawnSync(process.execPath, ["--import", "tsx", "ui/e2e/fixtures/make-table-set.ts", E2E_RUNS], {
    cwd: REPO, encoding: "utf8", timeout: 120_000, env: { ...process.env, ARIADNE_RUNS: E2E_RUNS },
  });
  expect(r.status, `${r.stdout}${r.stderr}`).toBe(0);
});

test.afterAll(() => {
  removeTableSet();
});

/** The controls of the desktop member's table, in document order (one entry per Tab stop). */
const CONTROLS: Expected[] = [
  ...SHELL_CONTROLS,
  'link "Back to table · signed-out"',
  'button "Re-measure"',
  'link "States"',
  'link "App overview"',
  'link "Graph"',
  // Pass 2: the view switch (the busiest cards or this full table). fix-round-2-judged: View options is a
  // closed disclosure at desktop on this view, so its summary is the stop and the member links, the
  // form and Columns are reached once it is open (CONTROLS_OPEN).
  'link "Busiest 3"',
  'link "All 3 states"',
  'summary "View options desktop 1440×900 · Whole page · none (uncalibrated) · Overview"',
  // Pass 2: the Q1–Q5 legend's "?" and the export bar (CSV of this table, copy link).
  'summary "What is Q1 to Q5?"',
  'button "Download CSV"',
  'button "Copy link"',
  'region "3 states · desktop 1440×900 · Whole page"',
  'button "Route, sort ascending"',
  'button "Title, sort ascending"',
  'button "controls, sort ascending"',
  'button "actions, sort ascending"',
  'button "inputs, sort ascending"',
  'button "links, sort ascending"',
  'button "landmarks, sort ascending"',
  'button "clusters, sort ascending"',
  'button "Items, sort ascending"',
  'button "Groupings, sort ascending"',
  'button "Levels, sort ascending"',
  'button "Connectivity, sort ascending"',
  'button "Complexity, sort ascending"',
  'link "/a"',
  'link "Compare viewports for /a"',
  'link "/b"',
  'link "Compare viewports for /b"',
  'link "/b"',
  'link "Compare viewports for /b"',
];

/** The controls inside View options, in order, once its summary has opened it. */
const CONTROLS_OPEN: Expected[] = [
  'link "desktop 1440×900"',
  'link "mobile 390×844"',
  'radio "Whole page"',
  'combobox "Curves"',
  'checkbox "Group by route"',
  'button "Apply"',
  'button "Columns · Overview"',
];

const kb = new KeyboardChecks("states-table");

test(...kb.check("states-table", "keyboard.tab-order", "Tab from the top reaches every control in document order, each activated by Enter or Space", (page) =>
  checkTabOrder(page, PAGE_URL, CONTROLS)));

test(...kb.check("states-table", "keyboard.focus-visible", "every control Tab reaches shows an outline", (page) => checkFocusVisible(page, PAGE_URL)));

test(...kb.check("states-table", "keyboard.no-trap", "Tab past the last control and Shift+Tab before the first leave the content and come back", (page) =>
  checkNoTrap(page, PAGE_URL)));

// Focus after action covers ONE action here, the items.controls sort (review finding 6). Not tested on
// this view: the other column sorts; the scope/Curves/Group-by form's Apply (a GET page change); the
// ColumnPicker's presets, Apply columns and Close (audit finding 3 records Apply/Close dropping focus to
// body; left to the audit's intake record); the member links (desktop, mobile). Re-measure is a plain
// test in keyboard/measure.spec.ts. Deleting states-table.keyboard.focus-after-action.json once the sort
// keeps focus does not make this view's focus-after-action clean.
test(...kb.check("states-table", "keyboard.focus-after-action", "after a sort by Enter on the controls sort button, focus is on that sort button", async (page) => {
  await openPage(page, PAGE_URL);
  const button = { selector: `th[data-sort-col="${SORT_COL}"] button` };
  await tabTo(page, button);
  await Promise.all([page.waitForURL(/[?&]sort=items\.controls(%3A|:)(asc|desc)/), page.keyboard.press("Enter")]);
  await page.waitForLoadState("networkidle");
  const p = await focusLandsOn(page, button, "after the sort");
  fail("focus after a sort on the States table", p ? [p] : []);
}));

// A plain test (no C8 family): Enter on the View options summary opens it, and Tab from the summary then
// walks its controls in order before the legend's "?" (fix-round-2-judged).
test("View options: Enter on its summary opens it; Tab then reaches the member links, the form and Columns in order", async ({ page }) => {
  await openPage(page, PAGE_URL);
  const summary = page.locator("#states-options details.view-options > summary");
  await tabTo(page, { selector: "#states-options details.view-options > summary" });
  await page.keyboard.press("Enter");
  await expect(page.locator("#states-options details.view-options")).toHaveAttribute("open", "");
  await expect(summary).toBeFocused();
  const seen: string[] = [];
  for (let k = 0; k < CONTROLS_OPEN.length; k++) {
    await page.keyboard.press("Tab");
    seen.push(await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el) return "";
      const role = el instanceof HTMLAnchorElement ? "link" : el instanceof HTMLSelectElement ? "combobox"
        : el instanceof HTMLInputElement ? el.type : el.tagName === "BUTTON" ? "button" : el.tagName.toLowerCase();
      const labels = el instanceof HTMLSelectElement || el instanceof HTMLInputElement ? [...(el.labels ?? [])] : [];
      const name = (labels.length > 0
        ? labels.map((l) => {
          const c = l.cloneNode(true) as HTMLElement;
          for (const x of c.querySelectorAll("select, input, textarea, button")) x.remove();
          return c.textContent;
        }).join(" ")
        : el.textContent ?? "").replace(/\s+/g, " ").trim();
      return `${role} "${name}"`;
    }));
  }
  expect(seen).toEqual(CONTROLS_OPEN.map(String));
});

kb.verifyFiles();
