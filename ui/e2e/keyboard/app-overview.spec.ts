// a11y-keyboard-specs: keyboard assertions for the App overview (/snapshots/<id>/overview, C1 view
// app-overview) at desktop-suite size, beside ui/e2e/app-overview.spec.ts, which is not edited. The
// four test ids and the C8 rule are in ./keyboard.ts.
// Spec: .pHive/epics/ui-quality-passes/specs/a11y-keyboard-specs.feature
//
// beforeAll writes the sibling's overview fixture set (fixtures/make-overview-set.ts, with its curves
// file in ARIADNE_HOME/curves); afterAll removes both, as the sibling does (states-table.spec.ts expects
// ARIADNE_HOME/curves to hold nothing of ours).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { E2E_HOME, E2E_RUNS } from "../env";
import { OVERVIEW_CURVES, OVERVIEW_DESKTOP_ID, OVERVIEW_MOBILE_ID, OVERVIEW_SET_ID } from "../fixtures/overview-set";
import { checkFocusVisible, checkNoTrap, checkTabOrder, fail, focusLandsOn, KeyboardChecks, openPage, SHELL_CONTROLS, tabTo, type Expected } from "./keyboard";

const REPO = path.resolve(__dirname, "..", "..", "..");
const HOME_CURVES = path.join(E2E_HOME, "curves");
const OVERVIEW_CURVES_FILE = path.join(HOME_CURVES, `${OVERVIEW_CURVES}.json`);
const PAGE_URL = `/snapshots/${OVERVIEW_DESKTOP_ID}/overview?curves=none`;

const removeOverviewSet = (): void => {
  for (const p of [path.join(E2E_RUNS, "sets", OVERVIEW_SET_ID), path.join(E2E_RUNS, OVERVIEW_DESKTOP_ID), path.join(E2E_RUNS, OVERVIEW_MOBILE_ID)]) {
    fs.rmSync(p, { recursive: true, force: true });
  }
};

test.beforeAll(() => {
  removeOverviewSet();
  fs.rmSync(OVERVIEW_CURVES_FILE, { force: true });
  const r = spawnSync(process.execPath, ["--import", "tsx", "ui/e2e/fixtures/make-overview-set.ts", E2E_RUNS, HOME_CURVES], {
    cwd: REPO, encoding: "utf8", timeout: 120_000, env: { ...process.env, ARIADNE_RUNS: E2E_RUNS },
  });
  expect(r.status, `${r.stdout}${r.stderr}`).toBe(0);
});

test.afterAll(() => {
  removeOverviewSet();
  fs.rmSync(OVERVIEW_CURVES_FILE, { force: true });
});

/** The controls of the desktop member's overview, in document order (one entry per Tab stop). */
const CONTROLS: Expected[] = [
  ...SHELL_CONTROLS,
  'link "Back to overview · signed-out"',
  'link "States"',
  'link "App overview"',
  'link "Graph"',
  'link "Flows of this crawl set"',
  'link "desktop 1440×900"',
  'link "mobile 390×844"',
  'combobox "Curves"',
  'button "Apply"',
  'checkbox "Per viewport"',
  'button "Apply"',
  'region "2 features · desktop 1440×900 · lowest ratio first"',
];

const kb = new KeyboardChecks("app-overview");

test(...kb.check("app-overview", "keyboard.tab-order", "Tab from the top reaches every control in document order, each activated by Enter or Space", (page) =>
  checkTabOrder(page, PAGE_URL, CONTROLS)));

test(...kb.check("app-overview", "keyboard.focus-visible", "every control Tab reaches shows an outline", (page) => checkFocusVisible(page, PAGE_URL)));

test(...kb.check("app-overview", "keyboard.no-trap", "Tab past the last control and Shift+Tab before the first leave the content and come back", (page) =>
  checkNoTrap(page, PAGE_URL)));

// Focus after action covers ONE action here, the per-viewport form's Apply (review finding 6). The Curves
// form's Apply is a plain test below (integration-fixes-6: both Apply buttons keep focus through ReturnFocus);
// the member links (desktop, mobile) are not tested.
test(...kb.check("app-overview", "keyboard.focus-after-action", "after the per-viewport change by Space and Enter on its Apply, focus is on that Apply button", async (page) => {
  await openPage(page, PAGE_URL);
  await tabTo(page, { selector: "input[data-per-viewport]" });
  await page.keyboard.press(" ");
  const apply = { selector: "form.overview-form:has(input[data-per-viewport]) button[type=submit]" };
  await tabTo(page, apply, 5);
  await Promise.all([page.waitForURL(/[?&]per=viewport/), page.keyboard.press("Enter")]);
  await page.waitForLoadState("networkidle");
  const p = await focusLandsOn(page, apply, "after the per-viewport change");
  fail("focus after a page change on the App overview", p ? [p] : []);
}));

test("app-overview Curves Apply (plain assertion): after a curves change by the keyboard and Enter on its Apply, focus is on that Apply button", async ({ page }) => {
  await openPage(page, PAGE_URL);
  const select = { selector: "select[data-curves-select]" };
  await tabTo(page, select);
  const before = await page.locator(select.selector).inputValue();
  await page.keyboard.press("Home");
  expect(await page.locator(select.selector).inputValue(), "Home picks the first listed curves, not none").not.toBe(before);
  const apply = { selector: "form.overview-form:has(select[data-curves-select]) button[type=submit]" };
  await tabTo(page, apply, 3);
  await Promise.all([page.waitForURL((u) => u.searchParams.get("curves") !== before), page.keyboard.press("Enter")]);
  await page.waitForLoadState("networkidle");
  expect(await focusLandsOn(page, apply, "after the curves change")).toBeNull();
});

kb.verifyFiles();
