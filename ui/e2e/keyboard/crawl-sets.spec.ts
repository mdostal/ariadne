// a11y-keyboard-specs: keyboard assertions for the crawl sets list ('/', C1 view home) and the crawl set
// page (/sets/<id>, C1 view set) at desktop-suite size, beside ui/e2e/crawl-sets.spec.ts, which is not
// edited. The four test ids and the C8 rule are in ./keyboard.ts. The set page's one write, Measure set,
// is asserted for focus in keyboard/measure.spec.ts (which owns set keyboard.focus-after-action: Cancel
// -> Run again, with Measure set as a plain test; it lists what it does not test). Set A's Re-measure
// set is the same MeasureButton and is not pressed here. '/' has no sort, page change or write, and its
// focus-after-action test is a structural guard that asserts exactly that.
// Spec: .pHive/epics/ui-quality-passes/specs/a11y-keyboard-specs.feature
//
// It reads only what global-setup.ts wrote (set A, set B and the xss-fixture snapshot) and writes nothing.
import fs from "node:fs";
import { test } from "@playwright/test";
import type { RunsSummary } from "../fixtures/make-runs";
import { RUNS_SUMMARY } from "../env";
import { checkFocusVisible, checkNoTrap, checkTabOrder, documentControls, fail, KeyboardChecks, openPage, SHELL_CONTROLS, type Expected } from "./keyboard";

const runs = (): RunsSummary => JSON.parse(fs.readFileSync(RUNS_SUMMARY, "utf8")) as RunsSummary;
const HOME = "/";
const setPage = (): string => `/sets/${runs().setA.id}`;

/** The controls of '/', in document order (one entry per Tab stop). */
const HOME_CONTROLS: Expected[] = [
  ...SHELL_CONTROLS,
  /^link "Open set fixture · signed-out, \d{4}-\d\d-\d\d \d\d:\d\d UTC"$/,
  'link "Priorities of fixture"',
  /^region "Members of crawl set fixture · signed-out, created \d{4}-\d\d-\d\d \d\d:\d\d UTC"$/,
  'link "States of desktop"',
  'link "App overview of desktop"',
  /^link "Open set fixture · signed-out, \d{4}-\d\d-\d\d \d\d:\d\d UTC"$/,
  'link "Priorities of fixture"',
  /^region "Members of crawl set fixture · signed-out, created \d{4}-\d\d-\d\d \d\d:\d\d UTC"$/,
  'link "States of desktop"',
  'link "App overview of desktop"',
  'link "States of tablet"',
  'link "App overview of tablet"',
  'link "States of mobile"',
  'link "App overview of mobile"',
  'region "1 snapshot outside any crawl set, newest first"',
  'link "States of xss-fixture-signed-out-desktop-20261121T000000Z"',
  'link "App overview of xss-fixture-signed-out-desktop-20261121T000000Z"',
];
/** The controls of set A's page, in document order (one entry per Tab stop). */
const SET_CONTROLS: Expected[] = [
  ...SHELL_CONTROLS,
  'link "Crawl sets"',
  'button "Re-measure set"',
  'link "Members"',
  'link "Features"',
  'link "Flows"',
  'link "Suggestions"',
  'link "Quality"',
  'link "Priorities of fixture"',
  /^region "Members of crawl set fixture · signed-out, created \d{4}-\d\d-\d\d \d\d:\d\d UTC"$/,
  'link "States of desktop"',
  'link "App overview of desktop"',
  'link "States of tablet"',
  'link "App overview of tablet"',
  'link "States of mobile"',
  'link "App overview of mobile"',
];

const kb = new KeyboardChecks("crawl-sets");

test(...kb.check("home", "keyboard.tab-order", "Tab from the top reaches every control in document order, each activated by Enter or Space", (page) =>
  checkTabOrder(page, HOME, HOME_CONTROLS)));

test(...kb.check("home", "keyboard.focus-visible", "every control Tab reaches shows an outline", (page) => checkFocusVisible(page, HOME)));

test(...kb.check("home", "keyboard.no-trap", "Tab past the last control and Shift+Tab before the first leave the content and come back", (page) =>
  checkNoTrap(page, HOME)));

// A structural guard, not a focus measurement (review finding 7): '/' has no sort, page change or write,
// so criterion 4 ("on a view that has one") owes no focus target, and this run holds by asserting that
// the page still has none. It stays a run, not a nothing-measured skip: it is crawl-sets.spec.ts's only
// focus-after-action run (set's is measure.spec.ts's), and the story's metric counts a keyboard file
// whose four assertions run; decision 27's not_applicable list covers check-N runs only. A control that
// sorts, pages or writes makes it fail until a focus target is stated for it.
test(...kb.check("home", "keyboard.focus-after-action", "structural guard: the list has no sort, page change or write (only links and scroll regions), so no focus target is owed", async (page) => {
  await openPage(page, HOME);
  const controls = await documentControls(page);
  const others = controls.filter((c) => c.role !== "link" && c.role !== "region").map((c) => c.desc);
  const forms = await page.locator("main form").count();
  fail("'/' gained a control that sorts, pages or writes; state its focus target in this test", [
    ...others.map((d) => `${d} is neither a link nor a scroll region`),
    ...(forms > 0 ? [`main holds ${forms} form(s)`] : []),
  ]);
}));

test(...kb.check("set", "keyboard.tab-order", "Tab from the top reaches every control in document order, each activated by Enter or Space", (page) =>
  checkTabOrder(page, setPage(), SET_CONTROLS)));

test(...kb.check("set", "keyboard.focus-visible", "every control Tab reaches shows an outline", (page) => checkFocusVisible(page, setPage())));

test(...kb.check("set", "keyboard.no-trap", "Tab past the last control and Shift+Tab before the first leave the content and come back", (page) =>
  checkNoTrap(page, setPage())));

kb.verifyFiles();
