// Forced colours and reduced motion on every route view (story a11y-motion-forced-colors). Run it through
// playwright.sandbox.config.ts (see its header), desktop project (C15 desktop, 1440x900, a mouse). The
// views are the manifest's (C1) entries with kind route; none is listed here. Each view's test visits
// every page state of its entry whose seed-index entry (C16) is clock: static, so the controls, marks
// and badges of its loaded, stale, partial and error states are all reached. A page state that does not
// open (no answer, a status other than 200, or 404 for a not-found state, or no #main) fails the test;
// nothing is skipped.
//
// One named test per view and assertion ("<view> modes.<assertion> at desktop"):
//   Forced colours (page.emulateMedia({ forcedColors: "active" }); Chromium's emulation only):
//     modes.forced-colors-focus    with every fold of the main region open (the "?" explainers excepted),
//                                  one enabled, rendered control of each focusable type on the page (link,
//                                  button, text or search field, select, checkbox, radio, disclosure, a
//                                  scroll region with tabindex 0, any other tabindex 0 element) is focused
//                                  from the keyboard (Shift+Tab off it, Tab back) and shows an outline: a
//                                  style other than none, at least 2 px wide.
//     modes.forced-colors-marks    every relative chip and score pill keeps its text, readable on its
//                                  background (4.5:1), a border or outline for its shape, and its
//                                  "relative" or "score" label.
//     modes.forced-colors-badges   every badge keeps its word and its icon (a drawn svg with a box, a
//                                  stroke or fill that reads on the background at 3:1) and a border or
//                                  outline for its shape.
//     modes.forced-colors-states   every current tab, current row and pressed button keeps a mark that is
//                                  not a fill: an underline, an outline, a border side of 3 px or more, or
//                                  the system highlight as its background.
//     modes.forced-colors-axe      axe, WCAG 2.2 AA tags (helpers.ts AXE_TAGS_WCAG22), zero violations.
//   Reduced motion (page.emulateMedia({ reducedMotion: "reduce" })):
//     modes.reduced-motion-still   document.getAnimations() is empty after load, and stays empty while the
//                                  pointer rests on and leaves each kind of control app/motion.css moves
//                                  (outline and solid buttons, rows, thumbnails, tabs, title links) and
//                                  while a button, a row and a thumbnail take and lose keyboard focus.
//     modes.reduced-motion-bar     each indeterminate progress bar (.job-bar .sweep) has the computed
//                                  animation name none and no running animation, keeps role="progressbar"
//                                  and its aria-valuetext; without the emulation the same element runs the
//                                  job-sweep animation. The page states that must show the bar are found
//                                  from the instance's job files (a running job with no total); a view
//                                  without such a state checks any bar it shows and passes without one.
//     modes.reduced-motion-axe     axe, WCAG 2.2 AA tags, zero violations.
//
// It repairs nothing, and reads no wall time.
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { axe, AXE_TAGS_WCAG22 } from "../helpers";
import { readSandboxState, seedIndexPath, urlForKind } from "../sandbox-state";
import { loadBrowserInputs, type PageState, type View } from "../mobile/inputs";

const SIZE = "desktop";
const TEST_ID = "modes";

const state = readSandboxState();
const inputs = loadBrowserInputs(seedIndexPath(state));
const routeViews = inputs.views.filter((v) => v.kind === "route");
if (routeViews.length === 0) throw new Error("modes: the manifest has no view of kind route");
for (const v of routeViews) {
  if (!v.tests.includes(TEST_ID)) throw new Error(`modes: ${v.id}'s manifest entry does not list the ${TEST_ID} test`);
}

function staticStates(v: View): PageState[] {
  const states = (v.page_states ?? []).filter((ps) => ps.clock === "static");
  if (!states.some((ps) => ps.name === "loaded")) throw new Error(`modes: ${v.id} has no static page state named loaded`);
  return states;
}

/** A running job with no total renders the indeterminate bar on its page (JobProgress.tsx ProgressBar). */
function rendersSweep(ps: PageState): boolean {
  const id = ps.params.id;
  if (typeof id !== "string" || !/^[\w.-]+$/.test(id)) return false;
  const file = path.join(state.home, "jobs", `${id}.json`);
  if (!fs.existsSync(file)) return false;
  const job = JSON.parse(fs.readFileSync(file, "utf8")) as { state?: string; progress?: { total?: unknown } | null };
  const total = job.progress?.total;
  return job.state === "running" && !(typeof total === "number" && total > 0);
}

// ---------- opening a page state ----------

async function open(page: Page, base: string, view: View, ps: PageState): Promise<void> {
  const res = await page.goto(new URL(ps.path, base).toString(), { waitUntil: "load", timeout: 90_000 });
  if (!res) throw new Error(`${ps.key}: the page state did not open (no answer)`);
  const notFound = view.id === "not-found" || ps.name === "not-found";
  const want = notFound && res.status() === 404 ? 404 : 200;
  if (res.status() !== want) throw new Error(`${ps.key}: the page state did not open (status ${res.status()})`);
  await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  if ((await page.locator("main#main").count()) !== 1) throw new Error(`${ps.key}: the page state did not open (no main#main)`);
}

function visited(testInfo: TestInfo, states: PageState[]): void {
  testInfo.annotations.push({ type: "page-states", description: states.map((s) => s.key).join(", ") });
}

// ---------- forced colours ----------

/** Everything the keyboard can reach: the candidates of the focus check. */
const FOCUSABLE = "a[href], button, input, select, textarea, summary, [tabindex], [contenteditable]";

interface Candidate { index: number; type: string; desc: string }
/** The attribute the focus check marks its candidates with. */
const PROBE_ATTR = "data-modes-probe";
const probe = (page: Page, c: Candidate) => page.locator(`[${PROBE_ATTR}="${c.index}"]`);

/** The first keyboard-reachable control of each type on the page (the skip target #main excepted). */
function candidates(page: Page): Promise<Candidate[]> {
  return page.evaluate(([sel, attr]) => {
    document.querySelectorAll(`[${attr}]`).forEach((e) => e.removeAttribute(attr));
    const all = [...document.querySelectorAll<HTMLElement>(sel)];
    const shown = (e: HTMLElement) => {
      const r = e.getBoundingClientRect();
      // checkVisibility: the content of a closed <details> keeps a box in Chromium but is not rendered.
      return r.width > 0 && r.height > 0 && e.checkVisibility({ visibilityProperty: true }) && !e.closest("[inert]");
    };
    const typeOf = (e: HTMLElement): string | null => {
      const tag = e.tagName.toLowerCase();
      if (tag === "summary") return "disclosure (summary)";
      if (tag === "button") return e.hasAttribute("aria-expanded") ? "disclosure (button)" : "button";
      if (tag === "a") return "link";
      if (tag === "select") return "select";
      if (tag === "textarea") return "text field";
      if (tag === "input") {
        const t = (e as HTMLInputElement).type;
        if (t === "checkbox") return "checkbox";
        if (t === "radio") return "radio";
        if (t === "hidden") return null;
        if (["button", "submit", "reset", "image"].includes(t)) return "button";
        return t === "search" ? "search field" : "text field";
      }
      if (e.isContentEditable) return "editable region";
      if (e.getAttribute("role") === "region" || e.scrollHeight > e.clientHeight || e.scrollWidth > e.clientWidth) return "scroll region";
      return "tabindex element";
    };
    const out: { index: number; type: string; desc: string }[] = [];
    const seen = new Set<string>();
    all.forEach((e, index) => {
      // :disabled, not .disabled: a disabled fieldset disables its fields without setting their property.
      if (e.id === "main" || e.tabIndex < 0 || e.matches(":disabled") || !shown(e)) return;
      // A radio group is entered at its checked radio.
      if (e instanceof HTMLInputElement && e.type === "radio" && !e.checked && e.name && document.querySelector(`input[type="radio"][name="${CSS.escape(e.name)}"]:checked`)) return;
      const type = typeOf(e);
      if (!type || seen.has(type)) return;
      seen.add(type);
      const name = (e.getAttribute("aria-label") ?? e.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40);
      const cls = typeof e.className === "string" && e.className.trim() ? `.${e.className.trim().split(/\s+/).join(".")}` : "";
      // Marked so the test finds this very element again (a selector list's nth is not document order).
      e.setAttribute(attr, String(index));
      out.push({ index, type, desc: `${e.tagName.toLowerCase()}${cls} "${name}"` });
    });
    return out;
  }, [FOCUSABLE, PROBE_ATTR] as const);
}

/** Focus a control from the keyboard: Shift+Tab off it and Tab back. Returns whether Tab landed on it. */
async function focusByKeyboard(page: Page, c: Candidate): Promise<boolean> {
  const el = probe(page, c);
  await page.keyboard.press("Shift");
  await el.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  const byKeyboard = await el.evaluate((e) => e === document.activeElement);
  // Tab order can land elsewhere (a roving group); the keyboard modality stays, so focus() shows :focus-visible.
  if (!byKeyboard) await el.focus();
  return byKeyboard;
}

async function focusCheck(page: Page, ps: PageState, notes: string[]): Promise<string[]> {
  const problems: string[] = [];
  // The controls inside a closed fold are on the view too (the metric tree's scope radios, curves select
  // and toggles): every fold of the main region is opened first. The "?" explainers hold no control and
  // their popovers would stand over the controls below them, so they stay closed.
  const opened = await page.evaluate(() => {
    const closed = [...document.querySelectorAll<HTMLDetailsElement>("main details:not([open]):not([data-explain])")];
    for (const d of closed) d.open = true;
    return closed.length;
  });
  if (opened > 0) await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
  const list = await candidates(page);
  for (const first of list) {
    // A fold's content can render again once its data arrives, replacing the element just found: one
    // more try on a fresh list, after a moment, before a control counts as not taking focus.
    let c: Candidate | undefined = first;
    let m: { active: boolean; visible: boolean; style: string; width: number; instead: string } | null = null;
    for (let attempt = 0; attempt < 2 && c; attempt++) {
      if (attempt > 0) {
        await page.waitForTimeout(500);
        c = (await candidates(page)).find((x) => x.type === first.type);
        if (!c) break;
      }
      if (!(await focusByKeyboard(page, c))) notes.push(`${ps.name}: ${c.type} ${c.desc} was not reached by Shift+Tab, Tab; focused in keyboard modality instead`);
      m = await probe(page, c).evaluate((e) => {
        const cs = getComputedStyle(e);
        const a = document.activeElement;
        return {
          active: e === a, visible: e.matches(":focus-visible"), style: cs.outlineStyle, width: parseFloat(cs.outlineWidth) || 0,
          instead: a ? a.outerHTML.slice(0, 80) : "nothing",
        };
      });
      if (m.active) break;
    }
    const where = `${ps.name}: ${first.type} ${(c ?? first).desc}`;
    if (!c || !m) problems.push(`${where} is gone from the page`);
    else if (!m.active) problems.push(`${where} does not take focus (${m.instead} has it)`);
    else if (!m.visible) problems.push(`${where} does not match :focus-visible when focused from the keyboard`);
    else if (m.style === "none" || m.width < 2) problems.push(`${where} shows outline ${m.style} ${m.width}px (a style other than none and 2px or more required)`);
  }
  await page.evaluate((attr) => {
    (document.activeElement as HTMLElement | null)?.blur();
    document.querySelectorAll(`[${attr}]`).forEach((e) => e.removeAttribute(attr));
  }, PROBE_ATTR);
  notes.push(`${ps.name}: ${list.map((c) => c.type).join(", ")}`);
  return problems;
}

/**
 * Chips and pills (kind "marks") or badges (kind "badges") under forced colours: text and icon read on
 * their background, a border or outline keeps the shape, and a chip or pill keeps its label.
 */
function paintCheck(page: Page, ps: PageState, kind: "marks" | "badges"): Promise<{ problems: string[]; count: number }> {
  return page.evaluate(([kind, name]) => {
    type Rgb = { r: number; g: number; b: number; a: number };
    const parse = (s: string): Rgb | null => {
      const m = s.match(/rgba?\(([^)]+)\)/);
      if (!m) return null;
      const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
      return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
    };
    const backdrop = (e: Element): Rgb => {
      for (let n: Element | null = e; n; n = n.parentElement) {
        const c = parse(getComputedStyle(n).backgroundColor);
        if (c && c.a > 0) return c;
      }
      return { r: 255, g: 255, b: 255, a: 1 };
    };
    const lum = (c: Rgb) => {
      const f = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
      return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
    };
    const contrast = (a: Rgb, b: Rgb) => {
      const x = lum(a);
      const y = lum(b);
      return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
    };
    const shaped = (e: Element) => {
      const cs = getComputedStyle(e);
      return (cs.borderTopStyle !== "none" && parseFloat(cs.borderTopWidth) > 0) || (cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0);
    };
    const shown = (e: Element) => {
      const r = e.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && e.checkVisibility({ visibilityProperty: true });
    };
    const visibleText = (e: Element) => {
      const c = e.cloneNode(true) as Element;
      c.querySelectorAll(".sr-only, svg").forEach((x) => x.remove());
      return (c.textContent ?? "").replace(/\s+/g, " ").trim();
    };
    const fmt = (c: Rgb) => `rgb(${c.r}, ${c.g}, ${c.b})`;

    const problems: string[] = [];
    if (kind === "marks") {
      const marks = [...document.querySelectorAll(".scale-chip, .scale-pill")].filter(shown);
      for (const e of marks) {
        const label = e.classList.contains("scale-chip") ? "relative" : "score";
        const text = visibleText(e);
        const where = `${name}: ${label} mark "${text}"`;
        if (!text) problems.push(`${where} shows no text`);
        const fg = parse(getComputedStyle(e).color);
        const bg = backdrop(e);
        const k = fg ? contrast(fg, bg) : 0;
        if (k < 4.5) problems.push(`${where}: text ${getComputedStyle(e).color} on ${fmt(bg)} is ${k.toFixed(2)}:1 (4.5:1 required)`);
        if (!shaped(e)) problems.push(`${where} has no border or outline for its shape`);
        const around = e.closest(".scale-legend-row, [data-legend-relative], [data-legend-score]")?.textContent ?? "";
        if (!`${e.textContent ?? ""} ${around}`.includes(label)) problems.push(`${where} lost its "${label}" label`);
      }
      return { problems, count: marks.length };
    }
    const badges = [...document.querySelectorAll(".badge")].filter(shown);
    for (const b of badges) {
      const word = visibleText(b);
      const where = `${name}: badge "${word}"`;
      if (!word) problems.push(`${where} shows no word`);
      if (!shaped(b)) problems.push(`${where} has no border or outline for its shape`);
      const svg = b.querySelector("svg");
      if (!svg) {
        problems.push(`${where} has no icon`);
        continue;
      }
      const r = svg.getBoundingClientRect();
      const cs = getComputedStyle(svg);
      if (!(r.width > 0 && r.height > 0) || cs.visibility === "hidden" || cs.display === "none") {
        problems.push(`${where}: its icon has no box`);
        continue;
      }
      const paints = [svg, ...svg.querySelectorAll("*")].flatMap((n) => {
        const s = getComputedStyle(n);
        const out: string[] = [];
        if (s.stroke !== "none" && parseFloat(s.strokeWidth) > 0) out.push(s.stroke);
        if (s.fill !== "none") out.push(s.fill);
        return out;
      });
      const bg = backdrop(b);
      const best = Math.max(0, ...paints.map(parse).filter((c): c is Rgb => c !== null && c.a > 0).map((c) => contrast(c, bg)));
      if (best < 3) problems.push(`${where}: its icon draws nothing that reads on ${fmt(bg)} (best ${best.toFixed(2)}:1, 3:1 required; paints ${[...new Set(paints)].join(" ")})`);
    }
    return { problems, count: badges.length };
  }, [kind, ps.name] as const);
}

/** Current and pressed states keep a mark that is not a fill (forced colours drop fills and shadows). */
function statesCheck(page: Page, ps: PageState): Promise<{ problems: string[]; count: number }> {
  return page.evaluate((name) => {
    const probe = document.createElement("span");
    probe.style.setProperty("background-color", "Highlight");
    document.body.append(probe);
    const highlight = getComputedStyle(probe).backgroundColor;
    probe.remove();
    const problems: string[] = [];
    const els = [...document.querySelectorAll<HTMLElement>('[aria-current]:not([aria-current="false"]), [aria-pressed="true"]')].filter((e) => {
      const r = e.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && e.checkVisibility({ visibilityProperty: true });
    });
    for (const e of els) {
      const cs = getComputedStyle(e);
      const marked =
        (cs.textDecorationLine.includes("underline") && (cs.textDecorationThickness === "auto" || parseFloat(cs.textDecorationThickness) >= 2)) ||
        (cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) >= 2) ||
        ["top", "right", "bottom", "left"].some((side) => cs.getPropertyValue(`border-${side}-style`) !== "none" && parseFloat(cs.getPropertyValue(`border-${side}-width`)) >= 3) ||
        cs.backgroundColor === highlight;
      if (!marked) {
        const label = (e.getAttribute("aria-label") ?? e.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40);
        const what = e.hasAttribute("aria-pressed") ? "pressed" : `current (${e.getAttribute("aria-current")})`;
        problems.push(`${name}: ${what} ${e.tagName.toLowerCase()}.${[...e.classList].join(".")} "${label}" keeps no underline, outline, 3 px border side or highlight`);
      }
    }
    return { problems, count: els.length };
  }, ps.name);
}

// ---------- reduced motion ----------

/** The running animations and transitions of the document, named. */
function running(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    document.getAnimations().map((a) => {
      const t = (a.effect as KeyframeEffect | null)?.target ?? null;
      const what = a instanceof CSSTransition ? `transition of ${a.transitionProperty}` : a instanceof CSSAnimation ? `animation ${a.animationName}` : "script animation";
      return `${what} on ${t ? `${t.tagName.toLowerCase()}.${[...t.classList].join(".")}` : "?"}`;
    }),
  );
}

/** The kinds of control app/motion.css moves: the pointer rests on each, then leaves. */
const HOVER_PROBES = [".btn:not(.btn-solid)", ".btn-solid", ".row", ".thumb", ".tab:not([aria-current])", ".set-row-name a", "a.item-title"];
/** And those that move on keyboard focus. */
const FOCUS_PROBES = [".btn:not(.btn-solid)", ".row", ".thumb"];

async function stillCheck(page: Page, ps: PageState, notes: string[]): Promise<string[]> {
  const problems: string[] = [];
  const now = await running(page);
  if (now.length > 0) problems.push(`${ps.name}: after load: ${now.join("; ")}`);
  const tried: string[] = [];
  for (const sel of HOVER_PROBES) {
    const el = page.locator(`main ${sel}, header ${sel}`).filter({ visible: true }).first();
    if ((await el.count()) === 0) continue;
    try {
      await el.hover({ timeout: 5_000 });
    } catch (e) {
      notes.push(`${ps.name}: could not rest the pointer on ${sel} (${(e as Error).message.split("\n")[0]})`);
      continue;
    }
    tried.push(`pointer ${sel}`);
    const on = await running(page);
    if (on.length > 0) problems.push(`${ps.name}: pointer on ${sel}: ${on.join("; ")}`);
    await page.mouse.move(1, 1);
    const off = await running(page);
    if (off.length > 0) problems.push(`${ps.name}: pointer off ${sel}: ${off.join("; ")}`);
  }
  for (const sel of FOCUS_PROBES) {
    const el = page.locator(`main ${sel}`).filter({ visible: true }).first();
    if ((await el.count()) === 0) continue;
    await page.keyboard.press("Shift");
    await el.focus();
    tried.push(`focus ${sel}`);
    const on = await running(page);
    if (on.length > 0) problems.push(`${ps.name}: focus on ${sel}: ${on.join("; ")}`);
    await el.evaluate((e) => (e as HTMLElement).blur());
    const off = await running(page);
    if (off.length > 0) problems.push(`${ps.name}: focus off ${sel}: ${off.join("; ")}`);
  }
  notes.push(`${ps.name}: ${tried.length ? tried.join(", ") : "no control that moves"}`);
  return problems;
}

async function barCheck(page: Page, ps: PageState): Promise<{ problems: string[]; count: number }> {
  const problems: string[] = [];
  const sweeps = page.locator(".job-bar .sweep");
  const count = await sweeps.count();
  for (let i = 0; i < count; i++) {
    const s = sweeps.nth(i);
    const where = `${ps.name}: bar ${i + 1}`;
    await page.emulateMedia({ reducedMotion: "reduce" });
    const reduced = await s.evaluate((e) => {
      const bar = e.closest('[role="progressbar"]');
      return { name: getComputedStyle(e).getPropertyValue("animation-name"), live: e.getAnimations().length, bar: bar !== null, text: bar?.getAttribute("aria-valuetext") ?? "" };
    });
    if (reduced.name !== "none") problems.push(`${where}: the computed animation name is ${reduced.name} under reduced motion (none required)`);
    if (reduced.live !== 0) problems.push(`${where}: ${reduced.live} animation(s) run under reduced motion`);
    if (!reduced.bar) problems.push(`${where}: no role="progressbar" around the sweep`);
    else if (!reduced.text.trim()) problems.push(`${where}: the progress bar has no aria-valuetext`);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const normal = await s.evaluate((e) => ({ name: getComputedStyle(e).getPropertyValue("animation-name"), live: e.getAnimations().length }));
    if (normal.name !== "job-sweep" || normal.live < 1) problems.push(`${where}: without the emulation the sweep reports ${normal.name} with ${normal.live} animation(s) (job-sweep running required)`);
  }
  await page.emulateMedia({ reducedMotion: "reduce" });
  return { problems, count };
}

// ---------- the tests: one per view and assertion ----------

interface Assertion {
  id: string;
  mode: "forced" | "reduced";
  run: (page: Page, ps: PageState, notes: string[]) => Promise<string[]>;
}

const counted = (noun: string, fn: (page: Page, ps: PageState) => Promise<{ problems: string[]; count: number }>) =>
  async (page: Page, ps: PageState, notes: string[]) => {
    const r = await fn(page, ps);
    notes.push(`${ps.name}: ${r.count} ${noun}`);
    return r.problems;
  };

const axeClean = async (page: Page, ps: PageState) =>
  (await axe(page, AXE_TAGS_WCAG22)).map((v) => `${ps.name}: ${v.id} at ${v.nodes.slice(0, 3).join(", ")}${v.nodes.length > 3 ? ` (+${v.nodes.length - 3})` : ""}`);

const ASSERTIONS: Assertion[] = [
  { id: "forced-colors-focus", mode: "forced", run: focusCheck },
  { id: "forced-colors-marks", mode: "forced", run: counted("relative chips and score pills", (p, ps) => paintCheck(p, ps, "marks")) },
  { id: "forced-colors-badges", mode: "forced", run: counted("badges", (p, ps) => paintCheck(p, ps, "badges")) },
  { id: "forced-colors-states", mode: "forced", run: counted("current or pressed controls", statesCheck) },
  { id: "forced-colors-axe", mode: "forced", run: axeClean },
  { id: "reduced-motion-still", mode: "reduced", run: stillCheck },
  {
    id: "reduced-motion-bar",
    mode: "reduced",
    run: async (page, ps, notes) => {
      const r = await barCheck(page, ps);
      notes.push(`${ps.name}: ${r.count} indeterminate bar(s)`);
      if (rendersSweep(ps) && r.count === 0) r.problems.push(`${ps.name}: job ${ps.params.id} is running with no total, but its page shows no indeterminate bar (.job-bar .sweep)`);
      return r.problems;
    },
  },
  { id: "reduced-motion-axe", mode: "reduced", run: axeClean },
];

test.describe("Forced colours and reduced motion on the route views", { tag: "@desktop" }, () => {
  for (const view of routeViews) {
    const states = staticStates(view);
    for (const a of ASSERTIONS) {
      test(`${view.id} ${TEST_ID}.${a.id} at ${SIZE}`, async ({ page }, testInfo) => {
        test.skip(testInfo.project.name !== SIZE, `modes runs in the ${SIZE} project only`);
        const { url: base, field } = urlForKind(state, view.kind);
        if (base === null) throw new Error(`modes: the state file's ${field} is null, so ${view.id} cannot be opened`);
        visited(testInfo, states);
        await page.emulateMedia(a.mode === "forced" ? { forcedColors: "active", reducedMotion: "no-preference" } : { forcedColors: "none", reducedMotion: "reduce" });
        const problems: string[] = [];
        const notes: string[] = [];
        for (const ps of states) {
          await open(page, base, view, ps);
          problems.push(...(await a.run(page, ps, notes)));
        }
        for (const n of notes) testInfo.annotations.push({ type: a.id, description: n });
        const mode = a.mode === "forced" ? "forced colours, emulation only" : "reduced motion";
        expect(problems, `${view.id} ${TEST_ID}.${a.id} at ${SIZE} (${mode})`).toEqual([]);
      });
    }
  }
});
