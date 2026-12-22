// a11y-keyboard-specs: keyboard assertions for Viewport compare (/sets/<setId>/compare, C1 view
// viewport-compare) at desktop-suite size, beside ui/e2e/viewport-compare.spec.ts, which is not edited.
// The page is the several-matches state (desktop "/b"), so the tablet column's chooser is among its
// controls. The four test ids and the C8 rule are in ./keyboard.ts.
// Spec: .pHive/epics/ui-quality-passes/specs/a11y-keyboard-specs.feature
//
// beforeAll writes the sibling's compare fixture set (fixtures/make-compare-set.ts); afterAll removes it,
// as the sibling does.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import type { RunsSummary } from "../fixtures/make-runs";
import { E2E_RUNS, RUNS_SUMMARY } from "../env";
import { CMP_MEMBERS, CMP_SET_ID, cmpSnapshot, DB, TB2 } from "../fixtures/compare-set";
import { checkFocusVisible, checkNoTrap, checkTabOrder, fail, focusLandsOn, KeyboardChecks, openPage, SHELL_CONTROLS, tabTo, type Expected } from "./keyboard";

const REPO = path.resolve(__dirname, "..", "..", "..");
const TABLET = cmpSnapshot("tablet");
const PAGE_URL = `/sets/${CMP_SET_ID}/compare?snapshot=${cmpSnapshot("desktop")}&state=${DB}&curves=none`;

const runs = (): RunsSummary => JSON.parse(fs.readFileSync(RUNS_SUMMARY, "utf8")) as RunsSummary;
const removeCompareSet = (): void => {
  for (const p of [path.join(E2E_RUNS, "sets", CMP_SET_ID), ...CMP_MEMBERS.map((m) => path.join(E2E_RUNS, m.snapshotId))]) {
    fs.rmSync(p, { recursive: true, force: true });
  }
};

test.beforeAll(() => {
  removeCompareSet();
  const r = spawnSync(process.execPath, ["--import", "tsx", "ui/e2e/fixtures/make-compare-set.ts", E2E_RUNS, runs().fixture.id], {
    cwd: REPO, encoding: "utf8", timeout: 120_000, env: { ...process.env, ARIADNE_RUNS: E2E_RUNS },
  });
  expect(r.status, `${r.stdout}${r.stderr}`).toBe(0);
});

test.afterAll(() => {
  removeCompareSet();
});

/** The controls of the several-matches compare page, chooser closed, in document order (one entry per Tab stop). */
const CONTROLS: Expected[] = [
  ...SHELL_CONTROLS,
  'link "Back to cmp · signed-out"',
  'radio "Above the fold"',
  'combobox "Curves"',
  'button "Apply"',
  'button "Columns · Overview"',
  // Pass 2 (explain terms where they appear): the Q1–Q5 legend has its "?". mobile-viewport-compare: the
  // legend sits in the context bar, after the options and before the table (mobile addendum 8.1).
  'summary "What is Q1 to Q5?"',
  'region "Same route at 3 viewports · Above the fold"',
  'link "desktop 1440×900 screenshot of “Plans B”"',
  'link "full page"',
  'button "Pick 1 of 2 same-route states in tablet 768×1024▾"',
];

const kb = new KeyboardChecks("viewport-compare");

test(...kb.check("viewport-compare", "keyboard.tab-order", "Tab from the top reaches every control in document order, each activated by Enter or Space", (page) =>
  checkTabOrder(page, PAGE_URL, CONTROLS)));

test(...kb.check("viewport-compare", "keyboard.focus-visible", "every control Tab reaches shows an outline", (page) => checkFocusVisible(page, PAGE_URL)));

test(...kb.check("viewport-compare", "keyboard.no-trap", "Tab past the last control and Shift+Tab before the first leave the content and come back", (page) =>
  checkNoTrap(page, PAGE_URL)));

// Focus after action covers ONE action here, a pick in the tablet chooser (review finding 6). Not tested
// on this view: the scope/Curves form's Apply (a GET page change); the ColumnPicker's presets, Apply
// columns and Close (audit finding 3 records Apply/Close dropping focus to body; left to the audit's
// intake record). Deleting viewport-compare.keyboard.focus-after-action.json once the pick keeps focus
// does not make this view's focus-after-action clean.
test(...kb.check("viewport-compare", "keyboard.focus-after-action", "after a pick by Enter in the tablet chooser, focus is on the tablet column's chooser button", async (page) => {
  await openPage(page, PAGE_URL);
  const chooser = { selector: 'tr.compare-shots td[data-member="tablet"] button.switcher-button' };
  await tabTo(page, chooser);
  await page.keyboard.press("Enter");
  await tabTo(page, { selector: `tr.compare-shots td[data-member="tablet"] a[data-match="${TB2}"]` }, 10);
  await Promise.all([page.waitForURL(new RegExp(`[?&]pick\\.${TABLET}=${TB2}(&|$)`)), page.keyboard.press("Enter")]);
  await page.waitForLoadState("networkidle");
  const p = await focusLandsOn(page, chooser, "after the pick");
  fail("focus after a pick on Viewport compare", p ? [p] : []);
}));

kb.verifyFiles();
