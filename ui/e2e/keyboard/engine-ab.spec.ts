// a11y-keyboard-specs: keyboard assertions for Flow detail with engine A and engine B side by side
// (/sets/<setId>/flows/<flowId>, C1 view flow-detail) at desktop-suite size, beside
// ui/e2e/engine-ab.spec.ts, which is not edited. The four test ids and the C8 rule are in ./keyboard.ts.
// Spec: .pHive/epics/ui-quality-passes/specs/a11y-keyboard-specs.feature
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
/** The wizard flow, timed by both engines, on the desktop member (the sibling's AC1 page). */
const PAGE_URL = `/sets/${FLW_SET_ID}/flows/publish-campaign`;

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

/** The controls of the wizard flow's detail page, in document order (one entry per Tab stop). */
const CONTROLS: Expected[] = [
  ...SHELL_CONTROLS,
  'link "Crawl sets"',
  'link "flw · signed-out"',
  'link "Flows"',
  'link "Members"',
  'link "Features"',
  'link "Flows"',
  'link "Suggestions"',
  'link "Quality"',
  'link "Priorities of flw"',
  'link "desktop 1440×900"',
  'link "tablet 768×1024"',
  'link "mobile 390×844"',
  'region "Publish a campaign · desktop 1440×900 · 5 steps"',
  'region "Screenshot: Step 1: Home, link "New campaign" outlined"',
  'button "pressed: link "New campaign""',
  'link "Home"',
  'region "Screenshot: Step 2: Step 1 of 3, button "Next" outlined"',
  'button "pressed: button "Next""',
  'link "Step 1 of 3"',
  'region "Screenshot: Step 3: Step 2 of 3, textbox "Campaign name" outlined"',
  'button "pressed: textbox "Campaign name""',
  'link "Step 2 of 3"',
  'region "Screenshot: Step 4: Step 2 of 3, button "Next" outlined"',
  'button "pressed: button "Next""',
  'link "Step 2 of 3"',
  'region "Screenshot: Step 5: Step 3 of 3, button "Publish" outlined"',
  'button "blocked: button "Publish""',
  'link "Step 3 of 3"',
];

const kb = new KeyboardChecks("engine-ab");

test(...kb.check("flow-detail", "keyboard.tab-order", "Tab from the top reaches every control in document order, each activated by Enter or Space", (page) =>
  checkTabOrder(page, PAGE_URL, CONTROLS)));

test(...kb.check("flow-detail", "keyboard.focus-visible", "every control Tab reaches shows an outline", (page) => checkFocusVisible(page, PAGE_URL)));

test(...kb.check("flow-detail", "keyboard.no-trap", "Tab past the last control and Shift+Tab before the first leave the content and come back", (page) =>
  checkNoTrap(page, PAGE_URL)));

// Focus after action covers ONE action here, the tablet member tab (review finding 6). Not tested on this
// view: the other member tabs (desktop, mobile). The screenshot boxes ("pressed: ...", "blocked: ...")
// select an item in the page and are not a sort, a page change or a write. Deleting
// flow-detail.keyboard.focus-after-action.json once the tablet tab keeps focus does not make this view's
// focus-after-action clean.
test(...kb.check("flow-detail", "keyboard.focus-after-action", "after a member change by Enter on the tablet tab, focus is on the tablet tab", async (page) => {
  await openPage(page, PAGE_URL);
  const tab = { selector: 'a.tab[data-member="tablet"]' };
  await tabTo(page, tab);
  await Promise.all([page.waitForURL(/[?&]member=tablet/), page.keyboard.press("Enter")]);
  await page.waitForLoadState("networkidle");
  const p = await focusLandsOn(page, tab, "after the member change");
  fail("focus after a member change on Flow detail", p ? [p] : []);
}));

kb.verifyFiles();
