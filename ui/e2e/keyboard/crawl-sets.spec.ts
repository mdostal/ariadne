// a11y-keyboard-specs: keyboard assertions for the home view ('/', C1 view home: the crawl sets list
// until pass 1 of the own-UI redesign made it the inbox) and the crawl set page (/sets/<id>, C1 view set)
// at desktop-suite size, beside ui/e2e/crawl-sets.spec.ts. The Sets tab (/sets) has no C1 view yet; its
// keyboard use (the filter and the target sheet) is asserted in ui/e2e/sets-list.spec.ts and ui/e2e/shell.spec.ts. The four test ids and
// the C8 rule are in ./keyboard.ts. The set page's one write, Measure set, is asserted for focus in
// keyboard/measure.spec.ts (which owns set keyboard.focus-after-action: Cancel -> Run again, with
// Measure set as a plain test; it lists what it does not test). Set A's Re-measure set is the same
// MeasureButton and is not pressed here, nor are the inbox's Measure buttons.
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

/**
 * The controls of '/', the inbox (pass 1, option C; pass 3, option B's rows and sheets), in document order
 * (one entry per Tab stop), on the fixture runs root: set B's unfinished crawl, set A's stale scores, set
 * B's missing scores and both sets' new flow suggestions (the fixture crawl writes them), each group with
 * its "?" explainer. Each item is one row link (its title, then its badge word and time) that opens the
 * item's sheet; the "Needs you" job rows add Open job (and Cancel for a job that stopped answering). At
 * desktop the sheet is docked after the list and shows the first item: its links and its action. The
 * pass-1 side column (Jobs card, latest sets) is gone: the Jobs tab and the Sets tab hold them.
 */
const WHEN = "\\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d UTC";
/** A "Needs you" item: its row link, "Open job: <title>", and Cancel when it is not responding. Earlier specs leave job files behind. */
const JOB_ITEM: Expected[] = [{ optional: /^link "[^"]+"$/ }, { optional: /^link "Open job: [^"]+"$/ }, { optional: /^button "Cancel [^"]+"$/ }];
const HOME_CONTROLS: Expected[] = [
  ...SHELL_CONTROLS,
  // The "Needs you" group, when earlier specs left a failed or silent job: three items, then "Show N more".
  { optional: 'summary "What is a job that needs you?"' },
  ...JOB_ITEM, ...JOB_ITEM, ...JOB_ITEM,
  { optional: /^summary "Show \d+ more in Needs you"$/ },
  'summary "What is a crawl to finish?"',
  new RegExp(`^link "fixture · signed-out Unfinished crawl · ${WHEN}"$`),
  'summary "What is stale scores?"',
  new RegExp(`^link "fixture · signed-out Stale: [^"]+ · ${WHEN}"$`),
  'summary "What is not measured?"',
  new RegExp(`^link "fixture · signed-out Not measured · ${WHEN}"$`),
  'summary "What is a flow to review?"',
  new RegExp(`^link "Suggested flows · fixture · signed-out \\d+ new · ${WHEN}"$`),
  new RegExp(`^link "Suggested flows · fixture · signed-out \\d+ new · ${WHEN}"$`),
  // The docked sheet of the first item: a job's set, log, Open job and Cancel; or a set's page and action.
  { optional: /^link "[^"]+"$/ },
  { optional: /^link "jobs\/[^"]+\.log"$/ },
  { optional: /^link "Open job: [^"]+"$/ },
  { optional: /^button "Cancel [^"]+"$/ },
  { optional: 'link "This set’s page: fixture · signed-out"' },
  { optional: /^link "(Resume crawl|Open set): fixture · signed-out"$/ },
];
/** The controls of set A's page, in document order (one entry per Tab stop). */
const SET_CONTROLS: Expected[] = [
  ...SHELL_CONTROLS,
  'link "Back to Sets"',
  'button "Re-measure set"',
  // Pass 2: the meta line under the title (mode with its explainer, created, id, breakpoints).
  'summary "What is mode?"',
  'link "Members"',
  'link "Features"',
  'link "Flows"',
  'link "Suggestions"',
  'link "Quality"',
  'link "Priorities of fixture"',
  // Pass 2: the verdict's links replaced the attention strip: set A's suggestions item links to its
  // Suggestions tab, then the verdict's Copy link.
  'link "Review · suggested flows"',
  'button "Copy link"',
  /^region "Members of crawl set fixture · signed-out, created \d{4}-\d\d-\d\d \d\d:\d\d UTC"$/,
  'link "States of desktop"',
  'link "App overview of desktop"',
  'link "Graph of desktop"',
  'link "States of tablet"',
  'link "App overview of tablet"',
  'link "Graph of tablet"',
  'link "States of mobile"',
  'link "App overview of mobile"',
  'link "Graph of mobile"',
];

const kb = new KeyboardChecks("crawl-sets");

test(...kb.check("home", "keyboard.tab-order", "Tab from the top reaches every control in document order, each activated by Enter or Space", (page) =>
  checkTabOrder(page, HOME, HOME_CONTROLS)));

test(...kb.check("home", "keyboard.focus-visible", "every control Tab reaches shows an outline", (page) => checkFocusVisible(page, HOME)));

test(...kb.check("home", "keyboard.no-trap", "Tab past the last control and Shift+Tab before the first leave the content and come back", (page) =>
  checkNoTrap(page, HOME)));

// Pass 1 (option C) made '/' the inbox. It still has no sort and no page change; its controls are links,
// the "?" explainers (summaries), the inbox's Measure buttons and the shell's Go to button. The Measure
// button is the set page's MeasureButton (same component, same POST /api/measure), whose focus after the
// write is asserted in keyboard/measure.spec.ts; this run writes nothing, so it states the focus targets
// of the other two actions: opening an explainer from the keyboard leaves focus on its summary, and Go to
// opens its dialog with focus in the field (goto.spec.ts walks the dialog). Any other kind of control
// fails until a focus target is stated for it here.
test(...kb.check("home", "keyboard.focus-after-action", "Enter on a \"?\" explainer keeps focus on its summary, Enter on Go to puts it in the field; the only other controls are links and the Measure buttons", async (page) => {
  await openPage(page, HOME);
  const controls = await documentControls(page);
  const measure = /^button "(Re-m|M)easure set: .+"$/;
  const goTo = 'button "Go to…Ctrl K"';
  // Pass 3: Cancel on a "Needs you" row; after it, focus is on the job's badge in the button's place
  // (asserted in inbox.spec.ts, which presses it on a job of its own).
  const cancelStalled = /^button "Cancel the stalled job .+"$/;
  const others = controls.filter((c) => c.role !== "link" && c.role !== "region" && c.role !== "summary" && c.desc !== goTo && !measure.test(c.desc) && !cancelStalled.test(c.desc)).map((c) => c.desc);
  const forms = await page.locator("main form").count();
  const summary = page.locator("main [data-explain] > summary").first();
  await summary.focus();
  await page.keyboard.press("Enter");
  const after = await page.evaluate(() => {
    const s = document.querySelector("main [data-explain] > summary");
    return { focused: document.activeElement === s, open: (s?.parentElement as HTMLDetailsElement | null)?.open ?? false };
  });
  await page.getByRole("button", { name: "Go to…" }).focus();
  await page.keyboard.press("Enter");
  const field = page.getByRole("dialog", { name: "Go to" }).getByRole("textbox");
  const inField = await field.evaluate((el) => document.activeElement === el).catch(() => false);
  await page.keyboard.press("Escape");
  fail("'/' gained a control without a stated focus target, or an explainer lost focus", [
    ...others.map((d) => `${d} is not a link, a scroll region, an explainer, a Measure button or a stalled job's Cancel`),
    ...(forms > 0 ? [`main holds ${forms} form(s)`] : []),
    ...(after.open ? [] : ["Enter on the first explainer did not open it"]),
    ...(after.focused ? [] : ["after Enter on the first explainer, focus is not on its summary"]),
    ...(inField ? [] : ["after Enter on Go to, focus is not in the Go to field"]),
  ]);
}));

test(...kb.check("set", "keyboard.tab-order", "Tab from the top reaches every control in document order, each activated by Enter or Space", (page) =>
  checkTabOrder(page, setPage(), SET_CONTROLS)));

test(...kb.check("set", "keyboard.focus-visible", "every control Tab reaches shows an outline", (page) => checkFocusVisible(page, setPage())));

test(...kb.check("set", "keyboard.no-trap", "Tab past the last control and Shift+Tab before the first leave the content and come back", (page) =>
  checkNoTrap(page, setPage())));

kb.verifyFiles();
