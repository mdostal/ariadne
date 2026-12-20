// Geometry (story clean-checks-geometry): six of the deterministic "clean" checks of design discussion
// 3.5, on every kind: route view of the manifest (C1; viewer and guide views are owned by the
// viewer-guide family), at the sizes where each runs, against a sandbox instance
// served from the frozen seed. Run it through playwright.sandbox.config.ts (see its header); it repairs
// nothing. Every number comes from scenarios/ui-quality/thresholds.yaml (C9), read through inputs.ts; this
// file holds no threshold value, only the C9 key names.
//
//   check 2   target size and gap. Every rendered standalone control measures at least target_min_px in
//             width and in height, and every two standalone controls whose boxes are not nested are at
//             least target_gap_px apart. An inline link (INLINE-LINK RULE in geometry-probe.ts, C9's global rule) takes
//             exception_rules.inline-link.min_px on each getClientRects() fragment and has no gap rule. An `equivalent` exception of
//             the view's entry (C1) measures nothing matching (or inside) its selector, and measures the
//             controls matching its mirror at target_min_px in their place. Sizes: C9 check_sizes check-2.
//   check 3   text size. No rendered text, and no form control's text, has a computed font size under
//             text_min_rem (in rem of the root element's font size); in a touch project (C15 touch: true)
//             no text-entry input, select or textarea is under control_text_min_px_touch. C9 is silent:
//             every size the entry lists.
//   check 4   sticky columns. The cells with position: sticky and a set left or right take, per table (or
//             per parent when there is no table), at most sticky_max_fraction.<size> of the viewport
//             width. Sizes: C9 check_sizes check-4 (phone and tablet; each must have a sticky_max_fraction key).
//   check 9   no two interactive elements overlap. Boxes are clipped to every ancestor that clips its
//             overflow; nested pairs are not compared; .ov-box (the overlay boxes, which nest) is exempt;
//             the window and every scroll container are at position 0, so a sticky header is measured
//             in its flow position. A control under fixed chrome (a position: fixed ancestor) that the
//             page can scroll to sit wholly on screen above it is not an overlap: the bottom bar at
//             421-760 px, whose height the body reserves (integration-fixes-2). Sizes: C9 check_sizes check-9.
//   check 10  no clipped text without a way to read it. An element whose overflow is hidden or clip, and
//             that cuts off some of its own text, fails, unless the pointer is fine (C15 touch: false) and
//             the nearest title on the clipped text's path holds the element's full text. Sizes: C9
//             check_sizes check-10.
//   check 11  chrome above the primary content. The top of the first rendered element matching the
//             entry's `primary` (else manifest.ts PRIMARY_FALLBACK) is at most chrome_max_fraction_phone
//             of the viewport height from the top of the page. Sizes: C9 check_sizes check-11 (phone).
//
// One named test per view, check and size ("<view> check-<n> at <size>", tagged @<size>, so it is listed
// only in the project of that size). Geometry does not depend on the colour scheme: the page is never
// switched to dark, and no test runs per scheme. A test visits every page state of the entry whose
// seed-index entry is clock: static. The C8 rule (known-failures.ts) decides each outcome against
// ui/e2e/known-failures/geometry/; a stale or malformed file there fails this file at load, under any
// filter. Nothing is retried.
//
// Checks 2, 9 and 10 are measured by src/browser/quality.js, the in-page module the crawler injects and
// `ariadne check` decides from (story code-calibration); checks 3, 4 and 11 by geometry-probe.ts. The module
// never scrolls, so this file puts the page at scroll position 0 (SCROLL_TO_TOP) before it calls it.
//
// Last, page-less unit tests of the probe on planted markup (desktop project only).
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { readSandboxState, seedIndexPath, urlForKind } from "../sandbox-state";
import { probe, sizeCheckArgs, sizeCheckThresholds, type ProbeArgs, type ProbeResult } from "./geometry-probe";
import { loadBrowserInputs, thresholdValue, type PageState, type View } from "./inputs";
import {
  C1_VIEWS, CheckFailure, EXPECTED_FAILURE, isCheckFailure, KnownFailures, NOT_SERVED, skipForNullThresholds, type SizeId,
} from "./known-failures";

const state = readSandboxState();
const inputs = loadBrowserInputs(seedIndexPath(state));
const known = new KnownFailures("geometry", undefined, { isFailure: isCheckFailure });
const threshold = (name: string) => thresholdValue(inputs.thresholds, name);

/** The checks this spec runs; a view runs only those its entry lists. */
const GEOMETRY_CHECKS = [2, 3, 4, 9, 10, 11] as const;
type GeometryCheck = (typeof GEOMETRY_CHECKS)[number];
/** The sizes that are projects of the sandbox config (C15 ids). */
const PROJECT_SIZES = ["phone", "tablet", "tablet-landscape", "half-window", "reflow", "desktop"];
/** What a geometry C8 file's fix_story may name (story decision): the shared fix, the six view stories, or intake. */
export const GEOMETRY_FIX_STORIES = [
  "mobile-foundation", "mobile-app-graph", "mobile-state-detail", "mobile-states-table", "mobile-flows-table",
  "mobile-viewport-compare", "mobile-flow-detail", "intake",
];
/** C9: check 9 exempts the overlay boxes (the controls they mark nest). */
const CHECK9_EXEMPT = ".ov-box";

/** The primary-content fallback of check 11 (C1): manifest.ts PRIMARY_FALLBACK, carried by browser-inputs.ts. */
const PRIMARY_FALLBACK = inputs.primary_fallback;

/** Where a check runs: C9 check_sizes (or the entry's sizes, as the loader resolved them); check 4 requires a sticky_max_fraction key for every listed size. */
export function sizesFor(view: View, n: GeometryCheck): string[] {
  const listed = view.check_sizes[`check-${n}`];
  if (n === 4) {
    for (const s of listed) {
      if (!(s in inputs.thresholds.sticky_max_fraction)) {
        throw new Error(`${view.id} check-4 runs at ${s}, which has no sticky_max_fraction key in C9`);
      }
    }
  }
  return listed;
}

/** The C9 thresholds a check needs at a size; a null one skips the test. */
function thresholdNames(n: GeometryCheck, size: string): string[] {
  const touch = inputs.sizes[size].touch;
  switch (n) {
    case 2:
    case 3: return sizeCheckThresholds(n, touch);
    case 4: return [`sticky_max_fraction.${size}`];
    case 9: return [];
    case 10: return [];
    case 11: return ["chrome_max_fraction_phone"];
  }
}

// ---------- the probe: src/browser/quality.js (checks 2, 9, 10) and geometry-probe.ts (3, 4, 11) ----------

export { probe, type ProbeArgs, type ProbeResult };

/** The checks measured by the crawler's own in-page module. */
const SHARED_MODULE_CHECKS: readonly number[] = [2, 9, 10];

/**
 * src/browser/quality.js, read as text as src/crawl/quality-facts.ts (QUALITY_SRC) reads it: that loader is an
 * ES module, and Playwright loads this spec as CommonJS.
 */
const QUALITY_SRC = fs.readFileSync(path.join(__dirname, "..", "..", "..", "src", "browser", "quality.js"), "utf8").trim();

/**
 * The scroll reset, kept out of the module (the crawler must not move the page): the window and every scroll
 * container at position 0, so a sticky header is measured in its flow position. Plain JavaScript text.
 */
const SCROLL_TO_TOP = `(function () {
  window.scrollTo(0, 0);
  document.querySelectorAll("body *").forEach(function (el) {
    if (el.scrollTop !== 0) el.scrollTop = 0;
    if (el.scrollLeft !== 0) el.scrollLeft = 0;
  });
})()`;

/** Measures one check on the loaded page, at scroll position 0. Reset and measurement are one evaluate, so nothing runs between them. */
function measure(page: Page, args: ProbeArgs): Promise<ProbeResult> {
  if (!SHARED_MODULE_CHECKS.includes(args.check)) return page.evaluate(probe, args);
  return page.evaluate<ProbeResult>(`(function () { ${SCROLL_TO_TOP}; return (${QUALITY_SRC})().probe(${JSON.stringify(args)}); })()`);
}

/** The probe's arguments for one check at one size, every number from C9. */
function argsFor(view: View, n: GeometryCheck, size: string): ProbeArgs {
  const touch = inputs.sizes[size].touch;
  const viewport = { width: inputs.sizes[size].width, height: inputs.sizes[size].height };
  const num = (name: string) => threshold(name) as number;
  switch (n) {
    case 2: return sizeCheckArgs(2, touch, num, view.exceptions.filter((e) => e.check === 2 && e.rule === "equivalent").map((e) => ({ selector: e.selector, mirror: e.mirror })));
    case 3: return sizeCheckArgs(3, touch, num);
    case 4: return { check: 4, touch, stickyMax: num(`sticky_max_fraction.${size}`), viewport };
    case 9: return { check: 9, touch, overlapExempt: CHECK9_EXEMPT };
    case 10: return { check: 10, touch };
    case 11: return { check: 11, touch, chromeMax: num("chrome_max_fraction_phone"), primary: view.primary, fallback: PRIMARY_FALLBACK, viewport };
  }
}

// ---------- loading a page state ----------

/** Waits for the page to settle: load, then network quiet for a moment (at most 5 s: some pages poll), then fonts. */
async function open(page: Page, base: string, ps: PageState): Promise<void> {
  await page.goto(new URL(ps.path, base).toString(), { waitUntil: "load", timeout: 90_000 });
  await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
}

function staticStates(v: View): PageState[] {
  return (v.page_states ?? []).filter((ps) => ps.clock === "static");
}

// ---------- the checks: one test per view, check and size ----------

for (const view of inputs.views.filter((v) => v.kind === "route")) {
  for (const n of GEOMETRY_CHECKS.filter((c) => view.checks.includes(c))) {
    const check = `check-${n}`;
    for (const size of sizesFor(view, n)) {
      if (!PROJECT_SIZES.includes(size)) throw new Error(`${view.id} ${check} runs at ${size}, which is not a project of the sandbox config`);
      if (n === 11 && size !== "phone") throw new Error(`${view.id} check-11 runs at ${size}, but C9 holds a chrome fraction for phone only`);
      const run = { view: view.id, check, size: size as SizeId, scheme: null };
      known.plan(run);

      test(`${view.id} ${check} at ${size}`, { tag: `@${size}` }, async ({ page }, testInfo) => {
        test.skip(testInfo.project.name !== size, `${size} runs in the ${size} project`);
        skipForNullThresholds(testInfo, thresholdNames(n, size), threshold, { known, run });
        const { url: base, field } = urlForKind(state, view.kind);
        if (base === null) {
          const f = known.expected(run);
          testInfo.annotations.push({
            type: NOT_SERVED,
            description: `the state file's ${field} is null (sandbox-viewer-guide serves it)${f ? `; ${path.relative(process.cwd(), f.file)} is left unjudged` : "; no known-failure file is left unjudged"}`,
          });
          test.skip(true, `the instance serves no ${view.kind} (state file ${field} is null); skipped, never counted as holding`);
          return;
        }
        const states = staticStates(view);
        for (const ps of view.page_states ?? []) {
          if (ps.clock !== "static") testInfo.annotations.push({ type: "page-state-skipped", description: `${ps.key} is clock: ${ps.clock}` });
        }
        expect(states.length, `${view.id} has no page state marked clock: static`).toBeGreaterThan(0);
        const args = argsFor(view, n, size);
        const r = await known.run(run, async () => {
          const problems: string[] = [];
          for (const ps of states) {
            await open(page, base, ps);
            const res = await measure(page, args);
            if (res.broken) throw new Error(`${view.id} ${check} at ${size}, ${ps.name}: ${res.broken}`);
            for (const note of res.notes) testInfo.annotations.push({ type: "measured", description: `${ps.name}: ${note}` });
            problems.push(...res.problems.map((p) => `${ps.name}: ${p}`));
          }
          if (problems.length > 0) throw new CheckFailure(`${view.id} ${check} at ${size} does not hold:\n  ${problems.join("\n  ")}`);
        });
        if (r.status === "expected-failure") {
          testInfo.annotations.push({ type: EXPECTED_FAILURE, description: `${path.relative(process.cwd(), r.file)} :: ${view.id} ${check} at ${size}` });
        }
      });
    }
  }
}

// ---------- the geometry C8 files, judged when this file loads ----------

/**
 * The rules a geometry C8 file must meet beyond its schema: one of the six checks, scheme null, a fix
 * story the story names (or intake), and every listed size planned by the registration above. Returns
 * one line per problem.
 */
export function geometryFileProblems(kf: KnownFailures, views: readonly string[] = C1_VIEWS): string[] {
  const out: string[] = [];
  const checks = GEOMETRY_CHECKS.map((n) => `check-${n}`);
  for (const f of kf.files.values()) {
    const name = path.relative(process.cwd(), f.file) || f.file;
    if (!checks.includes(f.check)) out.push(`${name}: geometry runs checks 2, 3, 4, 9, 10 and 11, not ${f.check}`);
    if (!GEOMETRY_FIX_STORIES.includes(f.fix_story)) out.push(`${name}: fix_story ${JSON.stringify(f.fix_story)} is not ${GEOMETRY_FIX_STORIES.join(", ")}`);
    if (f.scheme !== null) out.push(`${name}: geometry runs once per size, not per colour scheme; scheme must be null`);
  }
  out.push(...kf.unplanned(views));
  return out;
}

// At load, in every project and under any --grep, --grep-invert or --project filter: a stale or
// malformed file fails the run before any test (outline risk 14).
{
  const problems = geometryFileProblems(known);
  if (problems.length > 0) throw new Error(`the geometry known-failure files do not hold:\n  ${problems.join("\n  ")}`);
}

// ---------- the probe on planted markup (desktop project only) ----------

test.describe("geometry probe (unit)", { tag: "@desktop" }, () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "unit tests run once, in the desktop project");
  });

  /** Keeps a planted argument object's literal check number. */
  const typed = (x: ProbeArgs): ProbeArgs => x;
  // Every number below is read from C9; the markup sizes are derived from those numbers.
  const MIN = () => threshold("target_min_px") as number;
  const GAP = () => threshold("target_gap_px") as number;
  const INLINE = () => threshold("exception_rules.inline-link.min_px") as number;
  const page2 = (equivalent: { selector: string; mirror: string }[] = []): ProbeArgs => ({ check: 2, touch: true, targetMin: MIN(), gapMin: GAP(), inlineMin: INLINE(), equivalent });

  /** Planted markup; `style` is a stylesheet of the planted document (no inline style attribute). */
  async function plant(page: Page, css: string, body: string): Promise<void> {
    await page.setContent(`<!doctype html><html><head><style>body{margin:0}${css}</style></head><body>${body}</body></html>`);
  }

  test("check 2: a control at the minimum holds; one under it, or too close to its neighbour, fails", async ({ page }) => {
    const m = MIN();
    const g = GAP();
    await plant(page, `.b{display:block;width:${m}px;height:${m}px;margin:0 0 ${g}px;padding:0;border:0}.s{display:block;width:${m - 1}px;height:${m}px;padding:0;border:0}`,
      `<button class="b">A</button><button class="b">B</button>`);
    expect((await measure(page, page2())).problems).toEqual([]);
    await plant(page, `.b{display:block;width:${m}px;height:${m}px;margin:0;padding:0;border:0}`, `<button class="b">A</button><button class="b">B</button>`);
    expect((await measure(page, page2())).problems).toEqual([expect.stringMatching(/1 pair\(s\) of neighbouring controls under target_gap_px: button\.b and button\.b 0px apart/)]);
    await plant(page, `.s{display:block;width:${m - 1}px;height:${m}px;padding:0;border:0}`, `<button class="s">A</button>`);
    expect((await measure(page, page2())).problems).toEqual([expect.stringMatching(/1 control\(s\) under the minimum: button\.s/)]);
    // Sub-pixel tolerance is one layout unit (1/64 px), so 0.4 px under the minimum or gap fails.
    await plant(page, `.s{display:block;width:${m - 0.4}px;height:${m}px;padding:0;border:0}`, `<button class="s">A</button>`);
    expect((await measure(page, page2())).problems, "0.4 px under target_min_px width").toEqual([expect.stringMatching(/1 control\(s\) under the minimum: button\.s/)]);
    await plant(page, `.s{display:block;width:${m}px;height:${m - 0.4}px;padding:0;border:0}`, `<button class="s">A</button>`);
    expect((await measure(page, page2())).problems, "0.4 px under target_min_px height").toEqual([expect.stringMatching(/1 control\(s\) under the minimum: button\.s/)]);
    await plant(page, `.b{display:block;width:${m}px;height:${m}px;margin:0 0 ${g - 0.4}px;padding:0;border:0}`, `<button class="b">A</button><button class="b">B</button>`);
    expect((await measure(page, page2())).problems, "0.4 px under target_gap_px").toEqual([expect.stringMatching(/1 pair\(s\) of neighbouring controls under target_gap_px/)]);
  });

  test("check 2, inline-link rule: a link inside a sentence takes the inline minimum; a link alone in its block is standalone", async ({ page }) => {
    const i = INLINE();
    // Line height of the inline minimum: the link's box is its font's content area, under the line box.
    await plant(page, `p{font-size:${i}px;line-height:${i * 2}px;margin:0}a{font-size:${i}px}`,
      `<p>Read <a href="#x">the whole record of this snapshot</a> before you act.</p>`);
    const inSentence = await measure(page, page2());
    expect(inSentence.notes).toContainEqual(expect.stringMatching(/0 standalone control\(s\) at target_min_px, 1 inline link\(s\)/));
    await plant(page, `td{font-size:${i}px}`, `<table><tr><td><a href="#x">Open</a></td></tr></table>`);
    const alone = await measure(page, page2());
    expect(alone.notes).toContainEqual(expect.stringMatching(/1 standalone control\(s\) at target_min_px, 0 inline link\(s\)/));
    expect(alone.problems).toEqual([expect.stringMatching(/1 control\(s\) under the minimum: a /)]);
    // Separators are not a sentence: links divided by a middle dot stay standalone.
    await plant(page, "", `<p><a href="#a">One</a> · <a href="#b">Two</a></p>`);
    expect((await measure(page, page2())).notes).toContainEqual(expect.stringMatching(/2 standalone control\(s\) at target_min_px, 0 inline link\(s\)/));
    // A multi-line wrapped inline link is measured per getClientRects() fragment, not by its taller union box.
    await plant(page, `p{width:${i * 6}px;font-size:${Math.floor(i * 0.58)}px;line-height:${Math.floor(i * 0.7)}px;margin:0}a{font-size:inherit}`,
      `<p>Read <a href="#x">the full record of this snapshot across several wrapped lines</a> before acting.</p>`);
    const wrappedRect = await page.locator("a").evaluate((el) => { const r = el.getBoundingClientRect(); return { w: r.width, h: r.height, n: el.getClientRects().length }; });
    expect(wrappedRect.n, "wrapped over multiple lines").toBeGreaterThan(1);
    expect(wrappedRect.w, "union box width is over inlineMin").toBeGreaterThanOrEqual(i);
    expect(wrappedRect.h, "union box height is over inlineMin").toBeGreaterThanOrEqual(i);
    expect((await measure(page, page2())).problems, "short line fragments fail").toEqual([expect.stringMatching(/1 control\(s\) under the minimum: inline link a /)]);
    // A wrapped inline link whose every fragment meets inlineMin holds.
    await plant(page, `p{width:${i * 10}px;font-size:${i}px;line-height:${i * 2}px;margin:0}a{font-size:${i}px}`,
      `<p>Read <a href="#x">the whole record of this snapshot</a> before acting.</p>`);
    const tallWrapped = await page.locator("a").evaluate((el) => el.getClientRects().length);
    expect(tallWrapped, "tall inline link wraps").toBeGreaterThan(1);
    expect((await measure(page, page2())).problems, "every fragment meets inlineMin").toEqual([]);
  });

  test("check 2, equivalent: the excepted targets are not measured, the mirror is measured at the minimum, and a missing mirror fails", async ({ page }) => {
    const m = MIN();
    const g = GAP();
    const css = `.ov-box{position:absolute;width:4px;height:4px;padding:0;border:0}.ov{position:relative;height:${m}px}.items-scroll{margin-top:${g * 2}px}.item-ref{display:block;width:${m}px;height:${m}px;padding:0;border:0}.item-ref.small{height:${m / 2}px}`;
    const eq = [{ selector: ".ov-box", mirror: ".items-scroll .item-ref" }];
    await plant(page, css, `<div class="ov"><button class="ov-box">1</button><button class="ov-box">2</button></div><div class="items-scroll"><button class="item-ref">C1</button></div>`);
    const held = await measure(page, page2(eq));
    expect(held.problems).toEqual([]);
    expect(held.notes).toContainEqual(expect.stringMatching(/equivalent \.ov-box: on the page; mirror \.items-scroll \.item-ref: 1 measured/));
    expect((await measure(page, page2())).problems, "without the exception the tiny overlay boxes fail").toContainEqual(expect.stringMatching(/under the minimum: .*button\.ov-box/));
    await plant(page, css, `<div class="ov"><button class="ov-box">1</button></div><div class="items-scroll"><button class="item-ref small">C1</button></div>`);
    expect((await measure(page, page2(eq))).problems).toEqual([expect.stringMatching(/under the minimum: mirror button\.item-ref\.small/)]);
    await plant(page, css, `<div class="ov"><button class="ov-box">1</button></div>`);
    expect((await measure(page, page2(eq))).problems).toEqual([expect.stringMatching(/\.ov-box is excepted as equivalent, but its mirror \.items-scroll \.item-ref matches no rendered control/)]);
  });

  test("check 3: text under text_min_rem fails; a small text field fails on touch only", async ({ page }) => {
    const rem = threshold("text_min_rem") as number;
    const field = threshold("control_text_min_px_touch") as number;
    const args = (touch: boolean): ProbeArgs => ({ check: 3, touch, textMinRem: rem, controlMinPx: field });
    await plant(page, `.ok{font-size:${rem}rem}input{font-size:${field}px}`, `<p class="ok">Fine print</p><input aria-label="Search">`);
    expect((await measure(page, args(true))).problems).toEqual([]);
    await plant(page, `.tiny{font-size:${rem * 0.9}rem}`, `<p class="tiny">Too small</p>`);
    expect((await measure(page, args(false))).problems).toEqual([expect.stringMatching(/1 text run\(s\) under text_min_rem .*p\.tiny/)]);
    await plant(page, `input{font-size:${field - 1}px}`, `<input aria-label="Search">`);
    expect((await measure(page, args(true))).problems).toEqual([expect.stringMatching(/1 form control\(s\) under control_text_min_px_touch/)]);
    expect((await measure(page, args(false))).problems).toEqual([]);
  });

  test("check 4: a sticky column fails at a zero fraction and is bounded by the tablet fraction", async ({ page }) => {
    const tablet = threshold("sticky_max_fraction.tablet") as number;
    const phone = threshold("sticky_max_fraction.phone") as number;
    const viewport = page.viewportSize()!;
    const vw = viewport.width;
    const css = (w: number) => `th{position:sticky;left:0;width:${w}px;min-width:${w}px;max-width:${w}px;padding:0;box-sizing:border-box}table{border-collapse:collapse}td{padding:0}`;
    const html = `<table><tr><th scope="row">Row</th><td>Cell</td></tr></table>`;
    await plant(page, css(Math.floor(vw * tablet) - 2), html);
    expect((await measure(page, typed({ check: 4, touch: true, stickyMax: tablet, viewport }))).problems).toEqual([]);
    expect((await measure(page, typed({ check: 4, touch: true, stickyMax: phone, viewport }))).problems).toEqual([expect.stringMatching(/table has a sticky column \(th, 1 cell\(s\)\)/)]);
    await plant(page, css(Math.ceil(vw * tablet) + 2), html);
    expect((await measure(page, typed({ check: 4, touch: true, stickyMax: tablet, viewport }))).problems).toEqual([expect.stringMatching(/over sticky_max_fraction/)]);
  });

  test("check 9: overlapping controls fail; nested ones, .ov-box and controls clipped out of view do not; it measures at scroll position 0", async ({ page }) => {
    const args: ProbeArgs = { check: 9, touch: true, overlapExempt: ".ov-box" };
    await plant(page, ".w{position:relative;height:60px}.a,.b{position:absolute;top:0;width:30px;height:30px;padding:0;border:0}.a{left:0}.b{left:15px}", `<div class="w"><button class="a">A</button><button class="b">B</button></div>`);
    expect((await measure(page, args)).problems).toEqual([expect.stringMatching(/1 overlapping pair\(s\): button\.a "A" and button\.b "B" overlap by 15x30/)]);
    await plant(page, ".w{position:relative;height:60px}.ov-box{position:absolute;top:0;width:30px;height:30px}.ov-box+.ov-box{left:15px}", `<div class="w"><button class="ov-box">1</button><button class="ov-box">2</button></div>`);
    expect((await measure(page, args)).problems).toEqual([]);
    await plant(page, "", `<a href="#x"><span role="button">Inner</span> card</a>`);
    expect((await measure(page, args)).problems).toEqual([]);
    // A control scrolled out of its container is clipped away, not compared with what lies beside it.
    await plant(page, ".row{display:flex;align-items:flex-start}.sc{flex:none;width:100px;overflow-x:auto;white-space:nowrap}.wide{display:inline-block;width:100px;height:10px}.side{flex:none}",
      `<div class="row"><div class="sc"><span class="wide"></span><button class="hid">Far</button></div><button class="side">Side</button></div>`);
    expect((await measure(page, args)).problems).toEqual([]);
    // A sticky header over content: measured with the page at the top, where it covers nothing.
    await plant(page, "header{position:sticky;top:0;height:50px}header a{display:block;height:50px}main{padding-top:270px;height:3000px}main a{display:block;height:20px}",
      `<header><a href="#top">Top</a></header><main><a href="#x">First</a></main>`);
    await page.evaluate(() => window.scrollTo(0, 300));
    const atTop = await measure(page, args);
    expect(atTop.problems).toEqual([]);
    expect(atTop.notes).toEqual([expect.stringMatching(/at scroll position 0 /)]);
    // The reset is this spec's: the module alone measures where the page is, under the stuck header.
    await page.evaluate(() => window.scrollTo(0, 300));
    const moduleAlone = await page.evaluate<ProbeResult>(`(${QUALITY_SRC})().probe(${JSON.stringify(args)})`);
    expect(moduleAlone.notes).toEqual([expect.stringMatching(/at scroll position 300 /)]);
    expect(await page.evaluate(() => window.scrollY), "the module does not scroll").toBe(300);
  });

  test("check 9: fixed chrome over in-flow content holds only when the page scrolls the content clear of it", async ({ page }) => {
    const args: ProbeArgs = { check: 9, touch: false, overlapExempt: ".ov-box" };
    const vh = page.viewportSize()!.height;
    // A bottom bar 56px tall; a link whose bottom is 36px below the bar's top at scroll position 0.
    const bar = "nav{position:fixed;left:0;right:0;bottom:0;height:56px}nav a{display:block;height:56px}";
    const link = `main a{display:block;height:40px;margin-top:${vh - 60}px}`;
    const html = `<main><a href="#x">Last</a></main><nav><a href="#bar">Bar</a></nav>`;
    // The page reserves the bar's height, so it scrolls the link clear: no overlap, and a note says why.
    await plant(page, `${bar}${link}body{padding-bottom:56px}`, html);
    const reserved = await measure(page, args);
    expect(reserved.problems).toEqual([]);
    expect(reserved.notes).toContainEqual("1 pair(s) under fixed chrome that the page scrolls clear");
    // Without the room, the link stays under the bar: an overlap.
    await plant(page, `${bar}${link}`, html);
    expect((await measure(page, args)).problems).toEqual([expect.stringMatching(/1 overlapping pair\(s\): a "Last" and a "Bar" overlap by/)]);
    // Fixed chrome at the top covers content at scroll position 0 however far the page scrolls: an overlap.
    await plant(page, "header{position:fixed;left:0;right:0;top:0;height:56px}header a{display:block;height:56px}main{height:3000px;padding-top:20px}main a{display:block;height:40px}",
      `<header><a href="#top">Top</a></header><main><a href="#x">First</a></main>`);
    expect((await measure(page, args)).problems).toEqual([expect.stringMatching(/1 overlapping pair\(s\)/)]);
  });

  test("check 10: clipped text fails on touch; at a fine pointer a title with the full text makes it pass", async ({ page }) => {
    const css = ".c{width:60px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap}";
    await plant(page, css, `<div class="c" title="A very long route name">A very long route name</div>`);
    expect((await measure(page, typed({ check: 10, touch: true }))).problems).toEqual([expect.stringMatching(/1 clipped text\(s\) with no way to read them \(a title does not count/)]);
    expect((await measure(page, typed({ check: 10, touch: false }))).problems).toEqual([]);
    await plant(page, css, `<div class="c" title="A very long">A very long route name</div>`);
    expect((await measure(page, typed({ check: 10, touch: false }))).problems, "a title without the full text").toHaveLength(1);
    await plant(page, css, `<div class="c">A very long route name</div>`);
    expect((await measure(page, typed({ check: 10, touch: false }))).problems).toHaveLength(1);
    await plant(page, css, `<p>Short <span class="sr">screen reader text that is long</span></p>`);
    expect((await measure(page, typed({ check: 10, touch: true }))).problems, "visually hidden text").toEqual([]);
    // The app's .sr-only on a table caption: a caption's box ignores the one-pixel width, so the clip is what hides it.
    await plant(page, css, `<table><caption class="sr">Members of crawl set worstcase signed out</caption><tr><td>x</td></tr></table>`);
    expect((await measure(page, typed({ check: 10, touch: true }))).problems, "a visually hidden caption").toEqual([]);
  });

  test("check 11: the chrome above the primary content is bounded by chrome_max_fraction_phone; the fallback is used when primary is absent", async ({ page }) => {
    const f = threshold("chrome_max_fraction_phone") as number;
    const viewport = page.viewportSize()!;
    const vh = viewport.height;
    const args: ProbeArgs = { check: 11, touch: true, chromeMax: f, primary: ".primary", fallback: PRIMARY_FALLBACK, viewport };
    await plant(page, `header{height:${Math.floor(vh * f) - 2}px}.primary{height:10px}`, `<header>Chrome</header><main id="main"><div class="primary">P</div></main>`);
    expect((await measure(page, args)).problems).toEqual([]);
    await plant(page, `header{height:${Math.ceil(vh * f) + 2}px}.primary{height:10px}`, `<header>Chrome</header><main id="main"><div class="primary">P</div></main>`);
    expect((await measure(page, args)).problems).toEqual([expect.stringMatching(/the chrome above \.primary takes/)]);
    await plant(page, `header{height:10px}`, `<header>Chrome</header><main id="main"><p>Empty</p></main>`);
    expect((await measure(page, args)).notes).toEqual([expect.stringMatching(new RegExp(`primary ${PRIMARY_FALLBACK} at`))]);
    await plant(page, "", `<p>Nothing</p>`);
    expect((await measure(page, args)).broken).toMatch(/neither the primary selector/);
  });

  test("the geometry file rules (judged at load): a stale size, a check geometry does not run, a scheme and an unnamed story are each named", ({}, testInfo) => {
    expect(geometryFileProblems(known), "the real geometry files").toEqual([]);
    const root = testInfo.outputPath("known-failures");
    fs.mkdirSync(path.join(root, "geometry"), { recursive: true });
    const file = (view: string, check: string, sizes: string[], extra: object = {}) => ({
      schema: 1, family: "geometry", view, check, sizes, scheme: null, fix_story: "mobile-foundation", recorded: "2026-12-02", note: "planted", ...extra,
    });
    const files: Record<string, object> = {
      "home.check-2.json": file("home", "check-2", ["phone", "desktop"]),
      "home.check-1.json": file("home", "check-1", ["phone"]),
      "set.check-3.json": file("set", "check-3", ["phone"], { scheme: "dark" }),
      "features.check-9.json": file("features", "check-9", ["phone"], { fix_story: "viewer-fixes" }),
      "home.check-4.json": file("home", "check-4", ["phone"]),
      "viewer-graph.check-2.json": file("viewer-graph", "check-2", ["phone"]),
    };
    for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(root, "geometry", name), JSON.stringify(body));
    const kf = new KnownFailures("geometry", root, { isFailure: isCheckFailure });
    for (const p of known.planned) kf.plan(p);
    expect(geometryFileProblems(kf)).toEqual(expect.arrayContaining([
      expect.stringMatching(/home\.check-2\.json lists desktop, where no check of home check-2 is planned/),
      expect.stringMatching(/home\.check-1\.json: geometry runs checks 2, 3, 4, 9, 10 and 11, not check-1/),
      expect.stringMatching(/set\.check-3\.json: geometry runs once per size, not per colour scheme/),
      expect.stringMatching(/features\.check-9\.json: fix_story "viewer-fixes" is not/),
      expect.stringMatching(/home\.check-4\.json lists phone, where no check of home check-4 is planned/),
      expect.stringMatching(/viewer-graph\.check-2\.json lists phone, where no check of viewer-graph check-2 is planned/),
    ]));
  });

  test("the plan: one test per route view, check and size, sizes from C9, viewer/guide skipped, check 4 throws on missing key", () => {
    const planned = known.planned;
    expect(planned.every((p) => p.scheme === null)).toBe(true);
    for (const view of inputs.views) {
      if (view.kind !== "route") {
        expect(planned.filter((p) => p.view === view.id), `${view.id} (${view.kind}) is owned by viewer-guide`).toEqual([]);
        continue;
      }
      for (const n of GEOMETRY_CHECKS) {
        const runs = planned.filter((p) => p.view === view.id && p.check === `check-${n}`).map((p) => p.size);
        if (!view.checks.includes(n)) { expect(runs, `${view.id} check-${n}`).toEqual([]); continue; }
        const want = n === 3 ? view.sizes : inputs.thresholds.check_sizes[`check-${n}`];
        expect(runs.sort(), `${view.id} check-${n}`).toEqual([...want].sort());
      }
    }
    const badView: View = { ...inputs.views[0], id: "flows-table", check_sizes: { ...inputs.views[0].check_sizes, "check-4": ["phone", "desktop"] } };
    expect(() => sizesFor(badView, 4)).toThrow(/flows-table check-4 runs at desktop, which has no sticky_max_fraction key/);
  });
});
