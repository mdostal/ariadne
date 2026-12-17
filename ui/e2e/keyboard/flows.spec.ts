// a11y-keyboard-specs: keyboard assertions for the Flows table (/sets/<setId>/flows, C1 view
// flows-table) at desktop-suite size, beside ui/e2e/flows.spec.ts, which is not edited. Flow detail
// (C1 flow-detail) is asserted in keyboard/engine-ab.spec.ts. The four test ids and the C8 rule are in
// ./keyboard.ts. Spec: .pHive/epics/ui-quality-passes/specs/a11y-keyboard-specs.feature
//
// beforeAll writes the sibling's flows fixture sets (fixtures/make-flows-set.ts) and its test-only curves
// version; afterAll removes all of it, as the sibling does.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import type { RunsSummary } from "../fixtures/make-runs";
import { E2E_HOME, E2E_RUNS, RUNS_SUMMARY } from "../env";
import { FL6_MEMBERS, FL6_SET_ID, FLA_MEMBERS, FLA_SET_ID, FLOW_CURVES, FLW_MEMBERS, FLW_SET_ID, FLX_MEMBERS, FLX_SET_ID } from "../fixtures/flows-set";
import { checkFocusVisible, checkNoTrap, checkTabOrder, fail, focusLandsOn, KeyboardChecks, openPage, SHELL_CONTROLS, tabTo, type Expected } from "./keyboard";

const REPO = path.resolve(__dirname, "..", "..", "..");
// The full Flows table (pass 2: ?view=all; the first view is the verdict and the ranked cards).
const PAGE_URL = `/sets/${FLW_SET_ID}/flows?view=all`;
/** The column the focus-after-action test sorts by: steps at the first member (desktop), shown by default. */
const SORT_COL = "m0:path.steps";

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
  removeFlowsSets();
  const r = spawnSync(process.execPath, ["--import", "tsx", "ui/e2e/fixtures/make-flows-set.ts", E2E_RUNS, E2E_HOME, runs().fixture.id], {
    cwd: REPO, encoding: "utf8", timeout: 120_000, env: { ...process.env, ARIADNE_RUNS: E2E_RUNS },
  });
  expect(r.status, `${r.stdout}${r.stderr}`).toBe(0);
});

test.afterAll(() => {
  removeFlowsSets();
});

/** The controls of the flw set's Flows table, in document order (one entry per Tab stop). */
const CONTROLS: Expected[] = [
  ...SHELL_CONTROLS,
  'link "Back to flw · signed-out"',
  'link "Members"',
  'link "Features"',
  'link "Flows"',
  'link "Suggestions"',
  'link "Quality"',
  'link "Priorities of flw"',
  // Pass 2: the view switch (the ranked cards or this full table).
  'link "Ranked"',
  'link "Full table"',
  'combobox "Curves"',
  'checkbox "Include auto flows (4)"',
  'checkbox "Group by kind"',
  'button "Apply"',
  'button "Columns · Flows"',
  // Pass 2: the Q1–Q5 legend's "?" and the export bar (CSV of this table, copy link).
  'summary "What is Q1 to Q5?"',
  'button "Download CSV"',
  'button "Copy link"',
  'region "5 flows · desktop 1440×900 · tablet 768×1024 · mobile 390×844"',
  'button "Flow, sort ascending"',
  'button "Kind, sort ascending"',
  'button "Status at desktop, sort ascending"',
  'button "steps at desktop, sort ascending"',
  'button "clicks at desktop, sort ascending"',
  'button "typing at desktop, sort ascending"',
  'button "A seconds at desktop, sort ascending"',
  'button "Status at tablet, sort ascending"',
  'button "steps at tablet, sort ascending"',
  'button "clicks at tablet, sort ascending"',
  'button "typing at tablet, sort ascending"',
  'button "A seconds at tablet, sort ascending"',
  'button "Status at mobile, sort ascending"',
  'button "steps at mobile, sort ascending"',
  'button "clicks at mobile, sort ascending"',
  'button "typing at mobile, sort ascending"',
  'button "A seconds at mobile, sort ascending"',
  'button "Path cost · desktop, sort ascending"',
  'button "Complexity · desktop, sort ascending"',
  'button "Path cost · tablet, sort ascending"',
  'button "Complexity · tablet, sort ascending"',
  'button "Path cost · mobile, sort ascending"',
  'button "Complexity · mobile, sort ascending"',
  'link "Publish a campaign"',
  'link "Invite then accept"',
  'link "Open billing"',
  'link "Reach the archive"',
  'link "Hostile <img src=x onerror=window.__xss=1> "><script>window.__xss=1</script>"',
];

const kb = new KeyboardChecks("flows");

test(...kb.check("flows-table", "keyboard.tab-order", "Tab from the top reaches every control in document order, each activated by Enter or Space", (page) =>
  checkTabOrder(page, PAGE_URL, CONTROLS)));

test(...kb.check("flows-table", "keyboard.focus-visible", "every control Tab reaches shows an outline", (page) => checkFocusVisible(page, PAGE_URL)));

test(...kb.check("flows-table", "keyboard.no-trap", "Tab past the last control and Shift+Tab before the first leave the content and come back", (page) =>
  checkNoTrap(page, PAGE_URL)));

// Focus after action covers ONE action here, the desktop steps sort (review finding 6). Not tested on
// this view: the other column sorts; the Curves/Include-auto-flows/Group-by form's Apply (a GET page
// change); the ColumnPicker's presets, Apply columns and Close (audit finding 3 records Apply/Close
// dropping focus to body; left to the audit's intake record). Deleting
// flows-table.keyboard.focus-after-action.json once the sort keeps focus does not make this view's
// focus-after-action clean.
test(...kb.check("flows-table", "keyboard.focus-after-action", "after a sort by Enter on the desktop steps sort button, focus is on that sort button", async (page) => {
  await openPage(page, PAGE_URL);
  const button = { selector: `th[data-sort-col="${SORT_COL}"] button` };
  await tabTo(page, button);
  await Promise.all([page.waitForURL(/[?&]sort=m0(%3A|:)path\.steps(%3A|:)(asc|desc)/), page.keyboard.press("Enter")]);
  await page.waitForLoadState("networkidle");
  const p = await focusLandsOn(page, button, "after the sort");
  fail("focus after a sort on the Flows table", p ? [p] : []);
}));

kb.verifyFiles();
