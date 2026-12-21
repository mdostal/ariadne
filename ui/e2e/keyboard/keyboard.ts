// Shared measurements for the keyboard specs (story a11y-keyboard-specs). Each spec under this folder
// runs in the existing config (ui/playwright.config.ts, the chromium project, 1280x720, a mouse: C15
// size `desktop-suite`) and asserts four test ids per view:
//
//   keyboard.tab-order            Tab from the top reaches every interactive control once, in document
//                                 order, matching the list the spec writes down; each control is
//                                 activated by the key its role requires (Enter for a link, Enter and
//                                 Space for a button or a summary, Space for a checkbox, an arrow key
//                                 for a radio group, a typed character for a text field, the arrow keys
//                                 for a scroll region that overflows; a select must be a native one).
//   keyboard.focus-visible        every control Tab reaches has an outline: a style other than none and
//                                 a width above 0 (a pass is not proof the ring can be seen: see the
//                                 limit stated at checkFocusVisible).
//   keyboard.no-trap              Tab past the last control leaves the page content and the next Tab
//                                 comes back to the first; Shift+Tab before the first leaves and comes
//                                 back to the last; the reverse walk is the forward one reversed, and no
//                                 control holds focus for two presses in a row.
//   keyboard.focus-after-action   after a sort, a page change or a write made from the keyboard, focus
//                                 is on the element the test title names.
//
// The C8 rule (ui/e2e/mobile/known-failures.ts, owned by mobile-projects-harness; this file writes no
// second copy of it) decides each outcome: a measured failure is a CheckFailure; with a file
// ui/e2e/known-failures/keyboard/<view>.<test-id>.json listing desktop-suite it is expected, and the
// same check holding while that file exists fails the run. Any other error (a timeout, a crashed page)
// fails the test whatever the files say. Nothing is retried.
import path from "node:path";
import { test, type Page, type TestInfo } from "@playwright/test";
import { C1_VIEWS, CheckFailure, EXPECTED_FAILURE, isCheckFailure, KnownFailures, type SizeId } from "../mobile/known-failures";

/** The C15 size every keyboard spec runs at: the existing suite's chromium project. */
export const SIZE: SizeId = "desktop-suite";
const SUITE_VIEWPORT = { width: 1280, height: 720 };

export const KEYBOARD_CHECKS = ["keyboard.tab-order", "keyboard.focus-visible", "keyboard.no-trap", "keyboard.focus-after-action"] as const;
export type KeyboardCheck = (typeof KEYBOARD_CHECKS)[number];

/**
 * The runs each keyboard spec makes: spec, then C1 view, then test ids (story design decision: the view
 * is the page an assertion ran on, not the spec's name). measure.spec.ts runs on the two pages that show
 * the Measure button. A spec registers exactly its row; a C8 file must name a (view, test id) of a row.
 * Where two specs run one (view, test id) on two pages, both see the same C8 file, so their outcomes must
 * agree: that holds for the three walk checks, which measure the same shell and components.
 */
export const KEYBOARD_RUNS = {
  "states-table": { "states-table": KEYBOARD_CHECKS },
  flows: { "flows-table": KEYBOARD_CHECKS },
  "viewport-compare": { "viewport-compare": KEYBOARD_CHECKS },
  "app-overview": { "app-overview": KEYBOARD_CHECKS },
  "crawl-sets": { home: KEYBOARD_CHECKS, set: ["keyboard.tab-order", "keyboard.focus-visible", "keyboard.no-trap"] },
  "engine-ab": { "flow-detail": KEYBOARD_CHECKS },
  // states-table keyboard.focus-after-action is states-table.spec.ts's (the sort). One C8 file covers a
  // view and test id, so two specs must not assert different actions under one run: the Re-measure
  // write keeps focus today while the sort loses it. measure.spec.ts asserts the write in a plain test.
  // Likewise set keyboard.focus-after-action is Cancel -> Run again only; Measure set keeping focus is a
  // plain test in measure.spec.ts, so a Cancel failure cannot hide a regression there (Cancel keeps focus
  // since integration-fixes-6; its C8 file is deleted).
  measure: { "states-table": ["keyboard.tab-order", "keyboard.focus-visible", "keyboard.no-trap"], set: KEYBOARD_CHECKS },
} as const satisfies Record<string, Partial<Record<(typeof C1_VIEWS)[number], readonly KeyboardCheck[]>>>;
export type KeyboardSpec = keyof typeof KEYBOARD_RUNS;

/** Every (view, test id) some keyboard spec runs, as "<view>.<test id>". */
const ALL_RUNS: ReadonlySet<string> = new Set(
  Object.values(KEYBOARD_RUNS).flatMap((views) => Object.entries(views).flatMap(([v, checks]) => (checks as readonly string[]).map((c) => `${v}.${c}`))),
);

/** What a keyboard C8 file's fix_story may name: a Step 6 story, or intake (story decision). */
export const STEP6_STORIES = [
  "mobile-foundation", "mobile-app-graph", "mobile-state-detail", "mobile-states-table", "mobile-flows-table",
  "mobile-viewport-compare", "mobile-flow-detail", "viewer-fixes", "guide-fixes", "a11y-motion-forced-colors", "drift-measure-action",
  "drift-skeletons-error", "polish-non-motion", "perf-screenshot-route", "perf-read-caches", "perf-states-pagination",
  "perf-graph-layout-cache", "perf-lossy-webp-check", "visual-qa-mobile", "fix-round-1-intake", "intake",
];

// ---------- the family's files and the C8 rule ----------

/**
 * The keyboard family for one spec file. `check` builds one test per view and test id; `verifyFiles`,
 * called at the end of the spec's module, fails the file's load (so under any --grep or --project) when
 * a keyboard C8 file is malformed for this family or lists a run no test of this spec plans.
 */
export class KeyboardChecks {
  readonly known = new KnownFailures("keyboard", undefined, { isFailure: isCheckFailure });
  readonly runs: ReadonlySet<string>;
  constructor(readonly spec: KeyboardSpec) {
    this.runs = new Set(Object.entries(KEYBOARD_RUNS[spec]).flatMap(([v, checks]) => (checks as readonly string[]).map((c) => `${v}.${c}`)));
  }

  /**
   * The title and body of one test (view, test id) under the C8 rule; the spec registers it with
   * `test(...kb.check(...))`, so the test's location is the spec file's.
   */
  check(
    view: string, check: KeyboardCheck, title: string, body: (page: Page) => Promise<void>, opts: { timeout?: number } = {},
  ): [string, (args: { page: Page }, testInfo: TestInfo) => Promise<void>] {
    if (!this.runs.has(`${view}.${check}`)) throw new Error(`keyboard/${this.spec}.spec.ts does not run ${view} ${check} (KEYBOARD_RUNS)`);
    const run = { view, check, size: SIZE, scheme: null };
    this.known.plan(run);
    return [`${view} ${check}: ${title}`, async ({ page }, testInfo) => {
      if (opts.timeout) test.setTimeout(opts.timeout);
      const vp = page.viewportSize();
      if (vp?.width !== SUITE_VIEWPORT.width || vp?.height !== SUITE_VIEWPORT.height) {
        throw new Error(`the keyboard specs run at desktop-suite (1280x720); project ${testInfo.project.name} is ${vp?.width}x${vp?.height}`);
      }
      const r = await this.known.run(run, () => body(page));
      if (r.status === "expected-failure") {
        testInfo.annotations.push({ type: EXPECTED_FAILURE, description: `${path.relative(process.cwd(), r.file)} :: ${view} ${check} at ${SIZE}` });
      }
    }];
  }

  /** One line per problem with this family's files, as seen from this spec. */
  fileProblems(): string[] {
    const out: string[] = [];
    for (const f of this.known.files.values()) {
      const name = path.relative(process.cwd(), f.file) || f.file;
      if (!(KEYBOARD_CHECKS as readonly string[]).includes(f.check)) out.push(`${name}: the keyboard specs run ${KEYBOARD_CHECKS.join(", ")}, not ${f.check}`);
      if (!ALL_RUNS.has(`${f.view}.${f.check}`)) out.push(`${name}: no keyboard spec runs ${f.view} ${f.check}`);
      if (!STEP6_STORIES.includes(f.fix_story)) out.push(`${name}: fix_story ${JSON.stringify(f.fix_story)} is not a Step 6 story or intake`);
      if (f.scheme !== null) out.push(`${name}: the keyboard checks do not depend on the colour scheme; scheme must be null`);
      if (f.sizes.length !== 1 || f.sizes[0] !== SIZE) out.push(`${name}: the keyboard checks run at ${SIZE} only; sizes must be ["${SIZE}"]`);
    }
    for (const r of this.runs) {
      if (!this.known.planned.some((p) => `${p.view}.${p.check}` === r)) out.push(`keyboard/${this.spec}.spec.ts registers no test for ${r} (KEYBOARD_RUNS lists it)`);
    }
    // A file of a run this spec makes must list only sizes this spec plans (judged against the plan, so
    // a filtered run still finds a stale file).
    const views = [...new Set([...this.runs].map((r) => r.split(".")[0]))];
    out.push(...this.known.unplanned(views).filter((line) => [...this.runs].some((r) => line.includes(`/${r}.json `))));
    return out;
  }

  verifyFiles(): void {
    const problems = this.fileProblems();
    if (problems.length > 0) throw new Error(`the keyboard known-failure files do not hold:\n  ${problems.join("\n  ")}`);
  }
}

/** Throws a CheckFailure (the measured check does not hold) when `problems` is not empty. */
export function fail(what: string, problems: string[]): void {
  if (problems.length > 0) throw new CheckFailure(`${what}:\n  ${problems.join("\n  ")}`);
}

// ---------- the page's controls, in document order ----------

/** A control as the specs write it: `<role> "<name>"` (role from the element, name as a person reads it). */
export interface Control {
  desc: string;
  role: string;
}

/** One press of Tab or Shift+Tab: where focus went, as an index into the document-order list. */
export interface Stop {
  /** Index in the document-order list; -1 for an element not in it; null when focus left the content. */
  i: number | null;
  desc: string;
  outlineStyle: string;
  outlineWidth: string;
}

const KB = "__ariadneKeyboard";

/**
 * Lists the interactive controls of the page in document order and remembers the elements in the page
 * (window[KB]) for the walk. A control is a link with href, a button, an input other than hidden, a
 * select, a textarea, a details' summary, or any element with a tabindex of 0 or more; it counts when
 * it is enabled, rendered, not inert and not inside a closed details whose body is hidden. Of a radio group only the checked
 * radio (else the first) is a Tab stop, so only it is listed.
 */
export async function documentControls(page: Page): Promise<Control[]> {
  return page.evaluate((kb) => {
    const SEL = 'a[href], area[href], button, input, select, textarea, summary, iframe, [tabindex], [contenteditable="true"], [contenteditable=""]';
    const roleOf = (el: Element): string => {
      const explicit = el.getAttribute("role");
      if (explicit) return explicit;
      const tag = el.tagName.toLowerCase();
      if (tag === "a" || tag === "area") return "link";
      if (tag === "button") return "button";
      if (tag === "select") return "combobox";
      if (tag === "summary") return "summary";
      if (tag === "textarea") return "textbox";
      if (tag === "input") {
        const t = (el.getAttribute("type") ?? "text").toLowerCase();
        const m: Record<string, string> = { checkbox: "checkbox", radio: "radio", submit: "button", button: "button", reset: "button", image: "button", range: "slider", number: "spinbutton", search: "searchbox" };
        return m[t] ?? "textbox";
      }
      return `focusable ${tag}`;
    };
    const text = (s: string | null | undefined): string => (s ?? "").replace(/\s+/g, " ").trim();
    const nameOf = (el: Element): string => {
      const aria = el.getAttribute("aria-label");
      if (aria) return text(aria);
      const by = el.getAttribute("aria-labelledby");
      if (by) {
        const t = by.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
        if (text(t)) return text(t);
      }
      const labels = (el as HTMLInputElement).labels;
      if (labels && labels.length > 0) {
        // The label's own words: a control inside the label (a select's options) is not part of them.
        return text([...labels].map((l) => {
          const c = l.cloneNode(true) as HTMLElement;
          for (const x of c.querySelectorAll("select, input, textarea, button")) x.remove();
          return c.textContent;
        }).join(" "));
      }
      if (el instanceof HTMLInputElement && ["submit", "button", "reset"].includes(el.type)) return text(el.value);
      const inner = text(el.textContent);
      if (inner) return inner;
      const alt = el.querySelector("img[alt]")?.getAttribute("alt");
      if (alt) return text(alt);
      return text(el.getAttribute("title"));
    };
    const usable = (el: Element): boolean => {
      const h = el as HTMLElement;
      if (h.tabIndex < 0) return false;
      if (el.matches(":disabled")) return false;
      if (el instanceof HTMLInputElement && el.type === "hidden") return false;
      if (el.closest("[inert]")) return false;
      if (el.tagName === "SUMMARY") {
        const d = el.parentElement;
        if (!(d instanceof HTMLDetailsElement) || d.querySelector(":scope > summary") !== el) return false;
      }
      // Inside a closed <details> a control is not a Tab stop, unless the page shows the closed body
      // inline: the View options disclosure at 721 px and wider (mobile addendum 1.7, ::details-content).
      // A .view-options-disclosure (the States table's all-states view, fix-round-2-judged) stays closed at
      // 1101 px and wider too: its summary is the stop and its controls are not, until it is opened.
      // checkVisibility is false under a closed body that is hidden (content-visibility: hidden).
      return h.checkVisibility({ visibilityProperty: true });
    };
    let list = [...document.querySelectorAll(SEL)].filter(usable);
    // A radio group is one Tab stop: its checked radio, else its first.
    const groups = new Map<string, HTMLInputElement[]>();
    for (const el of list) {
      if (el instanceof HTMLInputElement && el.type === "radio" && el.name) {
        const key = `${el.form ? [...document.forms].indexOf(el.form) : "-"}:${el.name}`;
        groups.set(key, [...(groups.get(key) ?? []), el]);
      }
    }
    const stop = new Set<Element>();
    for (const g of groups.values()) stop.add(g.find((r) => r.checked) ?? g[0]);
    list = list.filter((el) => !(el instanceof HTMLInputElement && el.type === "radio" && el.name) || stop.has(el));
    (window as unknown as Record<string, Element[]>)[kb] = list;
    return list.map((el) => ({ desc: `${roleOf(el)} "${nameOf(el)}"`, role: roleOf(el) }));
  }, KB);
}

/** Where focus is now, against the list documentControls stored. */
async function focusNow(page: Page): Promise<Stop> {
  return page.evaluate((kb) => {
    const list = (window as unknown as Record<string, Element[]>)[kb] ?? [];
    const el = document.activeElement;
    if (!el || el === document.body || el === document.documentElement) return { i: null, desc: "(page)", outlineStyle: "", outlineWidth: "" };
    const cs = getComputedStyle(el);
    const label = (el.getAttribute("aria-label") ?? (el as HTMLElement).innerText ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
    return { i: list.indexOf(el), desc: `${el.tagName.toLowerCase()} "${label}"`, outlineStyle: cs.outlineStyle, outlineWidth: cs.outlineWidth };
  }, KB);
}

/** Opens `url`, checks the answer is 200, and waits until the page has settled (hydrated, no request in flight). */
export async function openPage(page: Page, url: string): Promise<void> {
  const res = await page.goto(url);
  if (res?.status() !== 200) throw new Error(`${url} answered ${res?.status()}`);
  await page.waitForLoadState("networkidle");
}

export interface Walk {
  controls: Control[];
  forward: Stop[];
  backward: Stop[];
}

/**
 * The walk the first three checks read: from the top of a freshly opened page, Tab n + 2 times (n
 * controls, then out of the content, then back in), then Shift+Tab n + 2 times from there (out, back to
 * the last control, then up the list to the first, and out once more). One walk per spec file and URL.
 */
const walks = new Map<string, Walk>();
export async function walk(page: Page, url: string): Promise<Walk> {
  const key = `${test.info().file}\n${url}`;
  const hit = walks.get(key);
  if (hit) return hit;
  await openPage(page, url);
  const controls = await documentControls(page);
  const n = controls.length;
  const forward: Stop[] = [];
  for (let k = 0; k < n + 2; k++) {
    await page.keyboard.press("Tab");
    forward.push(await focusNow(page));
  }
  const backward: Stop[] = [];
  for (let k = 0; k < n + 2; k++) {
    await page.keyboard.press("Shift+Tab");
    backward.push(await focusNow(page));
  }
  const w = { controls, forward, backward };
  walks.set(key, w);
  return w;
}

const stopName = (w: Walk, s: Stop): string => (s.i === null ? "out of the content" : s.i >= 0 ? `${s.i}: ${w.controls[s.i].desc}` : `not a listed control: ${s.desc}`);

// ---------- keyboard.tab-order ----------

/**
 * One entry of a written control list: the exact description, a pattern for one whose name carries a
 * generated id or time, or an optional entry for a control that depends on state outside the page.
 */
export type Expected = string | RegExp | { optional: string | RegExp };

/**
 * The shell's controls, first on every page (pass 1 of the own-UI redesign, option C): the skip link,
 * the brand, the three primary tabs (Inbox with its count of items that need attention, Sets with the
 * set count, Jobs with the count of active jobs) and the Go to button. The tab counts depend on what
 * earlier specs of the suite left behind, so they are state outside the page. The Go to dialog is closed,
 * so its controls are not Tab stops. The button's name is its text, "Go to…"; its "Ctrl K" hint is an
 * aria-hidden <kbd>, which this list's names (text content) still include. Pass 3: the Sets count reads
 * "N sets", and the Jobs count names stalled jobs apart ("2 not responding, 1 running, 1 queued").
 */
export const SHELL_CONTROLS: readonly Expected[] = [
  'link "Skip to content"',
  'link "Ariadne"',
  /^link "Inbox( \d+ need attention)?"$/,
  /^link "Sets( \d+ sets?)?"$/,
  /^link "Jobs( \d+ (running|queued|not responding|active: .+)(, \d+ (running|queued))*)?"$/,
  'button "Go to…Ctrl K"',
];

const one = (e: string | RegExp, a: string): boolean => (typeof e === "string" ? e === a : e.test(a));
/** Whether `actual` is `expected` in order, each optional entry present or absent. */
export function matchesList(expected: readonly Expected[], actual: readonly string[]): boolean {
  const go = (i: number, j: number): boolean => {
    if (i === expected.length) return j === actual.length;
    const e = expected[i];
    if (typeof e === "object" && !(e instanceof RegExp)) return (j < actual.length && one(e.optional, actual[j]) && go(i + 1, j + 1)) || go(i + 1, j);
    return j < actual.length && one(e, actual[j]) && go(i + 1, j + 1);
  };
  return go(0, 0);
}
const show = (e: Expected): string => (typeof e === "object" && !(e instanceof RegExp) ? `(optional) ${String(e.optional)}` : String(e));

/**
 * Tab reaches the controls in document order, the document-order list is `expected`, and each control
 * is activated by the key its role requires.
 */
export async function checkTabOrder(page: Page, url: string, expected: readonly Expected[]): Promise<void> {
  const w = await walk(page, url);
  const problems: string[] = [];
  const actual = w.controls.map((c) => c.desc);
  if (!matchesList(expected, actual)) problems.push(`the controls in document order are not the list this spec writes down:\n    expected ${JSON.stringify(expected.map(show), null, 1)}\n    found ${JSON.stringify(actual, null, 1)}`);
  const n = w.controls.length;
  const reached = w.forward.slice(0, n);
  for (let k = 0; k < n; k++) {
    if (reached[k].i !== k) {
      problems.push(`Tab press ${k + 1} reached ${stopName(w, reached[k])}; in document order it is ${k}: ${w.controls[k].desc}`);
      break;
    }
  }
  const missed = w.controls.map((c, k) => (reached.some((s) => s.i === k) ? null : `${k}: ${c.desc}`)).filter((x) => x !== null);
  if (missed.length > 0) problems.push(`Tab from the top never reached ${missed.join("; ")}`);
  problems.push(...(await activation(page, url, w.controls)));
  fail(`Tab order on ${url}`, problems);
}

/**
 * Presses, on each control in turn, the key its role requires, and records whether the control was
 * activated: a click event on it (a link, a button, a summary, a checkbox; for a radio group's stop, on a
 * radio of its group), a changed value (a text field) or a scroll (a focusable scroll region that
 * overflows). A select must be a native one, which the browser operates. Every event is stopped in the capture
 * phase at the window and every click and submit has its default prevented, so nothing navigates,
 * writes or re-renders; the page is the one the walk measured.
 */
async function activation(page: Page, url: string, controls: Control[]): Promise<string[]> {
  await openPage(page, url);
  const again = await documentControls(page);
  // Not a measured failure: nothing was activated, so this is a plain Error (never a CheckFailure) and
  // fails the test whatever the C8 files say (review finding 5; probed with a C8 file present).
  if (JSON.stringify(again) !== JSON.stringify(controls)) {
    throw new Error(`the page's controls changed between two loads of ${url}; activation not measured:\n  walk ${JSON.stringify(controls.map((c) => c.desc))}\n  now  ${JSON.stringify(again.map((c) => c.desc))}`);
  }
  await page.evaluate(() => {
    const w = window as unknown as { __kbClicks: Element[] };
    w.__kbClicks = [];
    for (const type of ["click", "submit", "change", "input", "keydown", "keyup", "keypress", "auxclick"]) {
      window.addEventListener(type, (e) => {
        if (type === "click") w.__kbClicks.push(e.target as Element);
        if (type === "click" || type === "submit") e.preventDefault();
        e.stopPropagation();
      }, true);
    }
  });
  const problems: string[] = [];
  for (let k = 0; k < controls.length; k++) {
    const c = controls[k];
    const keys = keysFor(c.role);
    if (keys === "select") {
      // A native select is operated by the browser (Space, Enter or Alt+ArrowDown open its list; the
      // arrow keys move the choice); Chromium's list is not in the page, so only the element is checked.
      const native = await page.evaluate(({ kb, k }) => (window as unknown as Record<string, Element[]>)[kb][k] instanceof HTMLSelectElement, { kb: KB, k });
      if (!native) problems.push(`${k}: ${c.desc} is a combobox that is not a native select; its keys are not checked here`);
      continue;
    }
    if (keys === "type") {
      const before = await page.evaluate(({ kb, k }) => {
        const el = (window as unknown as Record<string, Element[]>)[kb][k] as HTMLInputElement;
        el.focus();
        return el.value;
      }, { kb: KB, k });
      await page.keyboard.press("a");
      const after = await page.evaluate(({ kb, k, before }) => {
        const el = (window as unknown as Record<string, Element[]>)[kb][k] as HTMLInputElement;
        const now = el.value;
        el.value = before;
        return now;
      }, { kb: KB, k, before });
      if (after === before) problems.push(`${k}: ${c.desc} did not take a typed character`);
      continue;
    }
    if (keys === "scroll") {
      const s = await page.evaluate(({ kb, k }) => {
        const el = (window as unknown as Record<string, Element[]>)[kb][k] as HTMLElement;
        el.focus();
        return {
          x: el.scrollWidth > el.clientWidth + 1,
          y: el.scrollHeight > el.clientHeight + 1,
          labelledRegion: ["region", "group"].includes(el.getAttribute("role") ?? "") && !!(el.getAttribute("aria-label") || el.getAttribute("aria-labelledby")),
        };
      }, { kb: KB, k });
      if (!s.x && !s.y) {
        // A labelled scroll region whose content fits at this width has nothing to scroll; anything else
        // that takes focus without being a control is a stray Tab stop.
        if (!s.labelledRegion) problems.push(`${k}: ${c.desc} takes focus but is neither a control nor a scroll region`);
        continue;
      }
      for (const [axis, key] of [["x", "ArrowRight"], ["y", "ArrowDown"]] as const) {
        if (!s[axis]) continue;
        const moved = await scrollsWith(page, k, axis, key);
        if (!moved) problems.push(`${k}: ${c.desc} overflows ${axis === "x" ? "sideways" : "downwards"} but ${key} does not scroll it`);
      }
      continue;
    }
    for (const key of keys) {
      const hit = await page.evaluate(({ kb, k }) => {
        const el = (window as unknown as Record<string, Element[]>)[kb][k] as HTMLElement;
        (window as unknown as { __kbClicks: Element[] }).__kbClicks = [];
        el.focus();
        return document.activeElement === el;
      }, { kb: KB, k });
      if (!hit) {
        problems.push(`${k}: ${c.desc} could not be focused`);
        break;
      }
      await page.keyboard.press(key);
      const activated = await page.evaluate(({ kb, k }) => {
        const el = (window as unknown as Record<string, Element[]>)[kb][k];
        // A radio group's Tab stop is its checked radio: an arrow key checks (clicks) the next one.
        const group = (t: Element) => el instanceof HTMLInputElement && el.type === "radio" && t instanceof HTMLInputElement && t.type === "radio" && t.name === el.name && t.form === el.form;
        return (window as unknown as { __kbClicks: Element[] }).__kbClicks.some((t) => t === el || el.contains(t) || group(t));
      }, { kb: KB, k });
      if (!activated) problems.push(`${k}: ${c.desc} is not activated by ${key === " " ? "Space" : key}`);
      if (page.url() !== new URL(url, page.url()).href) throw new Error(`pressing ${key} on ${c.desc} left ${url} for ${page.url()} although every click was prevented`);
    }
  }
  if (page.url() !== new URL(url, page.url()).href) problems.push(`activating the controls left ${url} for ${page.url()}`);
  return problems;
}

/** Whether `key` scrolls focused control `k` along `axis` (keyboard scrolling may be smooth: polled for 1 s). */
async function scrollsWith(page: Page, k: number, axis: "x" | "y", key: string): Promise<boolean> {
  const pos = () => page.evaluate(({ kb, k, axis }) => {
    const el = (window as unknown as Record<string, Element[]>)[kb][k] as HTMLElement;
    return axis === "x" ? el.scrollLeft : el.scrollTop;
  }, { kb: KB, k, axis });
  await page.evaluate(({ kb, k }) => ((window as unknown as Record<string, Element[]>)[kb][k] as HTMLElement).focus(), { kb: KB, k });
  const before = await pos();
  await page.keyboard.press(key);
  const until = Date.now() + 1000;
  let moved = false;
  while (!moved && Date.now() < until) {
    moved = (await pos()) !== before;
    if (!moved) await page.waitForTimeout(50);
  }
  await page.evaluate(({ kb, k, axis, before }) => {
    const el = (window as unknown as Record<string, Element[]>)[kb][k] as HTMLElement;
    if (axis === "x") el.scrollLeft = before;
    else el.scrollTop = before;
  }, { kb: KB, k, axis, before });
  return moved;
}

/** The key(s) a role is activated by (WAI-ARIA keyboard interaction for the native element). */
function keysFor(role: string): string[] | "type" | "select" | "scroll" {
  switch (role) {
    case "link":
      return ["Enter"];
    case "button":
    case "summary":
    case "tab":
    case "menuitem":
      return ["Enter", " "];
    case "checkbox":
    case "switch":
      return [" "];
    case "radio":
      return ["ArrowDown"];
    case "combobox":
      return "select";
    case "textbox":
    case "searchbox":
    case "spinbutton":
      return "type";
    default:
      return "scroll";
  }
}

// ---------- keyboard.focus-visible ----------

/**
 * Every control Tab reaches from the top has an outline: a style other than none and a width above 0.
 *
 * LIMIT (review finding 4): this tests exactly what criterion 2 says and no more. It reads the computed
 * outline-style and outline-width only, so it also holds for an outline nobody can see: a transparent
 * outline colour, a colour equal to the background behind it, an outline clipped by an ancestor's
 * overflow (today the right edge of the ring on the last-column controls of the States and Flows tables
 * is clipped by div.table-scroll), a sub-pixel width such as 0.1px, or a control focused off-screen.
 * A pass here is NOT proof that the focus ring is visible; the a11y stories that read these results
 * (contrast, forced colours) must measure visibility themselves.
 */
export async function checkFocusVisible(page: Page, url: string): Promise<void> {
  const w = await walk(page, url);
  const problems: string[] = [];
  const seen = new Set<number>();
  for (const s of w.forward.slice(0, w.controls.length)) {
    if (s.i === null) continue;
    if (s.i >= 0) {
      if (seen.has(s.i)) continue;
      seen.add(s.i);
    }
    const width = Number.parseFloat(s.outlineWidth);
    if (s.outlineStyle === "none" || !(width > 0)) problems.push(`${stopName(w, s)}: outline ${s.outlineStyle} ${s.outlineWidth}`);
  }
  if (seen.size === 0) problems.push("Tab reached no control");
  fail(`controls without a visible focus outline on ${url}`, problems);
}

// ---------- keyboard.no-trap ----------

/**
 * Tab past the last control leaves the content and the next Tab returns to the first; Shift+Tab before
 * the first leaves and the next returns to the last; Shift+Tab walks the list in reverse; no press
 * leaves focus where it was.
 */
export async function checkNoTrap(page: Page, url: string): Promise<void> {
  const w = await walk(page, url);
  const n = w.controls.length;
  const problems: string[] = [];
  if (n === 0) problems.push("the page has no control");
  const f = w.forward;
  const b = w.backward;
  const held = (stops: Stop[], start: Stop | null, key: string) => {
    let prev = start;
    stops.forEach((s, k) => {
      if (prev && s.i !== null && prev.i === s.i && prev.desc === s.desc) problems.push(`${key} press ${k + 1} left focus on ${stopName(w, s)} (it held focus for two presses)`);
      prev = s;
    });
  };
  held(f, null, "Tab");
  held(b, f[f.length - 1] ?? null, "Shift+Tab");
  if (n > 0) {
    if (f[n].i !== null) problems.push(`Tab past the last control (${w.controls[n - 1].desc}) went to ${stopName(w, f[n])}, not out of the content`);
    if (f[n + 1].i !== 0) problems.push(`the Tab after leaving went to ${stopName(w, f[n + 1])}, not back to the first control (${w.controls[0].desc})`);
    // Backward from the first control: out, the last control, then up the list to the first, then out.
    if (b[0].i !== null) problems.push(`Shift+Tab before the first control went to ${stopName(w, b[0])}, not out of the content`);
    const up = b.slice(1, n + 1).map((s) => s.i);
    const want = w.controls.map((_, k) => n - 1 - k);
    for (let k = 0; k < n; k++) {
      if (up[k] !== want[k]) {
        problems.push(`Shift+Tab press ${k + 2} reached ${stopName(w, b[k + 1])}; walking back it should be ${want[k]}: ${w.controls[want[k]].desc}`);
        break;
      }
    }
    if (b[n + 1].i !== null) problems.push(`Shift+Tab before the first control, the second time, went to ${stopName(w, b[n + 1])}, not out of the content`);
  }
  fail(`keyboard trap on ${url}`, problems);
}

// ---------- keyboard.focus-after-action ----------

/** A description of the focused element, for a focus-after-action problem. */
export async function focusedDesc(page: Page): Promise<string> {
  return page.evaluate(() => {
    const el = document.activeElement;
    if (!el || el === document.body || el === document.documentElement) return "the page (document.body)";
    const label = (el.getAttribute("aria-label") ?? (el as HTMLElement).innerText ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
    return `${el.tagName.toLowerCase()} "${label}"`;
  });
}

/** Presses Tab from the top until `selector` has focus; fails after `max` presses (priorities.spec.ts's tabTo). */
export async function tabTo(page: Page, target: { selector: string; text?: string }, max = 150): Promise<void> {
  for (let i = 0; i < max; i++) {
    const on = await page.evaluate(({ selector, text }) => {
      const el = document.activeElement;
      return !!el?.matches(selector) && (text === undefined || (el.textContent ?? "").replace(/\s+/g, " ").trim() === text);
    }, target);
    if (on) return;
    await page.keyboard.press("Tab");
  }
  throw new Error(`keyboard focus never reached ${target.selector}${target.text ? ` "${target.text}"` : ""} in ${max} presses`);
}

/**
 * Whether focus is on `selector` (and, with `text`, an element whose text is `text`) once the action has
 * settled: polls up to `ms` for it, and returns a problem line naming where focus is instead.
 */
export async function focusLandsOn(page: Page, target: { selector: string; text?: string }, what: string, ms = 5000): Promise<string | null> {
  const until = Date.now() + ms;
  for (;;) {
    const on = await page.evaluate(({ selector, text }) => {
      const el = document.activeElement;
      if (!el?.matches(selector)) return false;
      return text === undefined || (el.textContent ?? "").replace(/\s+/g, " ").trim() === text;
    }, target);
    if (on) return null;
    if (Date.now() > until) return `${what}: focus is on ${await focusedDesc(page)}, not on ${target.selector}${target.text ? ` "${target.text}"` : ""}`;
    await page.waitForTimeout(100);
  }
}
