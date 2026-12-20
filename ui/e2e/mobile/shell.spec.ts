// The shell's named assertions (story mobile-foundation; mobile addendum, sections 1 and 9, the `shell.*`
// names of its assertion index), at `phone`, `tablet` and `half-window`, against a sandbox look instance.
// Run it through playwright.sandbox.config.ts (see its header). One test per name and size, titled
// "<name> at <size>" and tagged @<size>, so each is listed only in its own project. Every number is read
// from C9 (scenarios/ui-quality/thresholds.yaml) through inputs.ts; page paths come from the seed index.
//
// The shell changed after the addendum was written (pass 3, 2026-12-16: the labelled header with three
// primary tabs and Go to, one back link in place of the breadcrumb, the Jobs tab carrying the running
// count, set and snapshot tabs as one row that scrolls sideways). Where a statement names a part that pass 3
// replaced, its test asserts the statement's intent on today's part and says so in a comment.
//
// The shared phone patterns (View options, cards, the sort select) have no page markup yet: the view
// stories adopt them. Their tests plant the addendum's markup into a served page, so the built stylesheet
// is what they measure.
//
// Not here: the pressed, hover, toggled and selected states of 1.11 (shell.all.hover-only-with-hover,
// pressed-state, pressed-solid, toggled-not-colour, selected-state, hover-portunus, shell.half.hover-shown)
// belong to polish-non-motion; shell.phone.viewer-own-scroll to mobile-state-detail (the viewer);
// shell.half.title-counts is check 10 at half-window (geometry.spec.ts).
import { expect, test, type Page } from "@playwright/test";
import { readSandboxState, seedIndexPath } from "../sandbox-state";
import { loadBrowserInputs, thresholdValue } from "./inputs";

const state = readSandboxState();
const inputs = loadBrowserInputs(seedIndexPath(state));
const num = (name: string) => thresholdValue(inputs.thresholds, name) as number;
const MIN = num("target_min_px");
const GAP = num("target_gap_px");
const FIELD_PX = num("control_text_min_px_touch");
/** One layout unit of tolerance (1/64 px), as the geometry probe uses. */
const EPS = 1 / 64;

const SIZES = ["phone", "tablet", "half-window"] as const;
type Size = (typeof SIZES)[number];

/** The path of a route view's page state in the seed index (C1, C16). */
function pathOf(view: string, pageState = "loaded"): string {
  const v = inputs.views.find((x) => x.id === view);
  const ps = v?.page_states?.find((p) => p.name === pageState);
  if (!ps) throw new Error(`the seed index has no ${view}.${pageState}`);
  return ps.path;
}

/** Loads a page and waits for it to settle: load, network quiet for a moment (some pages poll), fonts. */
async function open(page: Page, p: string): Promise<void> {
  await page.goto(p, { waitUntil: "load", timeout: 90_000 });
  await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
}

/** The States table's "All states" view (the table and its context bar). Where its View options is a
 *  disclosure (the phone layout, since mobile-states-table), it is opened, so the member tabs are on screen. */
async function openStatesAll(page: Page): Promise<void> {
  await open(page, pathOf("states-table"));
  const href = await page.locator('.view-switch a[data-view="all"]').getAttribute("href");
  expect(href, "the States view switch links to All").toBeTruthy();
  await open(page, href!);
  const summary = page.locator("#states-options .view-options > summary");
  if (await summary.isVisible()) await summary.click();
}

/** One test per size; the body runs only in the project of that size. */
function assertion(name: string, sizes: readonly Size[], body: (page: Page, size: Size) => Promise<void>): void {
  for (const size of sizes) {
    test(`${name} at ${size}`, { tag: `@${size}` }, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== size, `${size} runs in the ${size} project`);
      await body(page, size);
    });
  }
}

interface Box { x: number; y: number; w: number; h: number; right: number; bottom: number }
/** The rendered boxes of the elements matching a selector (zero-size ones left out). */
function boxes(page: Page, selector: string): Promise<Box[]> {
  return page.locator(selector).evaluateAll((els) =>
    els.map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0)
      .map((r) => ({ x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom })));
}
/** The distance between two boxes (0 when they touch or overlap). */
function apart(a: Box, b: Box): number {
  const dx = Math.max(0, Math.max(a.x, b.x) - Math.min(a.right, b.right));
  const dy = Math.max(0, Math.max(a.y, b.y) - Math.min(a.bottom, b.bottom));
  return Math.max(dx, dy);
}
async function expectTargets(page: Page, selector: string, opts: { width?: boolean; gap?: boolean } = {}): Promise<void> {
  const bs = await boxes(page, selector);
  expect(bs.length, `${selector} renders`).toBeGreaterThan(0);
  for (const b of bs) {
    expect(b.h, `${selector} height`).toBeGreaterThanOrEqual(MIN - EPS);
    if (opts.width) expect(b.w, `${selector} width`).toBeGreaterThanOrEqual(MIN - EPS);
  }
  if (opts.gap) for (let i = 1; i < bs.length; i++) expect(apart(bs[i - 1], bs[i]), `${selector} ${i - 1} and ${i} apart`).toBeGreaterThanOrEqual(GAP - EPS);
}
const noSideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

// ---------- planted markup: the addendum's View options, cards, sort select and edge-hint regions ----------

const LONG_ROUTE = "/reports/quarterly/revenue-breakdown/by-region/north-america/enterprise-accounts/with-a-very-long-path-segment-that-never-breaks";
const VIEW_OPTIONS = `
<section class="context-bar panel" aria-label="View options and legend" data-planted="bar">
  <details class="view-options">
    <summary><span class="view-options-label">View options</span>
      <span class="view-options-summary">desktop 1440×900 · Above the fold · none (uncalibrated) · Custom</span></summary>
    <div class="view-options-body">
      <p class="muted" data-identity>worstcase · signed-out · desktop 1440×900</p>
      <nav class="member-tabs" aria-label="Planted members"><ul>
        <li><a class="tab" href="#m1" aria-current="page">desktop 1440×900</a></li>
        <li><a class="tab" href="#m2">half-window 720×900</a></li>
        <li><a class="tab" href="#m3">tablet 768×1024</a></li>
        <li><a class="tab" href="#m4">mobile 390×844</a></li>
        <li><a class="tab" href="#m5">narrow 320×640</a></li>
      </ul></nav>
      <form class="view-form" method="get" action="#planted">
        <label class="field">Curves <select name="planted-curves"><option>none (uncalibrated)</option></select></label>
        <button class="btn" type="button" data-planted="apply">Apply</button>
      </form>
    </div>
  </details>
  <div class="scale-legend" data-planted="legend"><p class="scale-legend-row"><span class="scale-legend-title">relative</span>
    <span class="scale-chip rel-q3"><span class="scale-tag">Q3</span></span></p></div>
</section>`;
const CARD_ROW = (n: number) => `
    <tr data-card="${n}">
      <th scope="row" class="card-head route-cell">${LONG_ROUTE}</th>
      <td class="card-prominent"><span class="card-label">Controls · count · relative</span><span class="scale-chip rel-q3" data-planted="chip"><span class="scale-tag">Q3</span> 42</span></td>
      <td class="card-rest"><span class="card-label">Words · count</span>120</td>
      <td class="card-rest"><span class="card-label">Images · count</span>4</td>
      <td class="card-more"><details><summary>2 more values</summary></details></td>
    </tr>`;
const CARDS = `
<form class="sort-select" method="get" action="#planted" data-planted="sort">
  <label>Sort by <select name="planted-sort"><option>route</option></select></label>
  <button class="btn" type="button">Sort</button>
</form>
<div class="table-scroll" role="region" aria-label="Planted cards" tabindex="0" data-planted="cards">
  <table class="facts card-table">
    <caption>Planted states</caption>
    <thead><tr><th scope="col"><button class="sort-btn" type="button">Route</button></th><th scope="col">Controls</th><th scope="col">Words</th><th scope="col">Images</th></tr></thead>
    <tbody>
      <tr class="card-band"><th colspan="4" scope="colgroup">/reports</th></tr>${CARD_ROW(1)}${CARD_ROW(2)}
    </tbody>
  </table>
</div>
<span class="scale-chip rel-q3" data-planted="chip-outside"><span class="scale-tag">Q3</span> 42</span>`;
const WIDE_CELLS = Array.from({ length: 14 }, (_, i) => `<td>column ${i + 1} value</td>`).join("");
const REGIONS = `
<div class="table-scroll" role="region" aria-label="Planted wide table" tabindex="0" data-planted="wide">
  <table class="facts"><tbody><tr>${WIDE_CELLS}</tr><tr>${WIDE_CELLS}</tr></tbody></table>
</div>
<div class="table-scroll" role="region" aria-label="Planted narrow table" tabindex="0" data-planted="fits">
  <table class="facts"><tbody><tr><td>one</td><td>two</td></tr></tbody></table>
</div>`;

/** Puts planted markup first in main, where the shell's stylesheet applies to it. */
async function plant(page: Page, html: string): Promise<void> {
  await page.evaluate((h) => document.querySelector("main")!.insertAdjacentHTML("afterbegin", `<div data-planted-root>${h}</div>`), html);
}

interface Rule { selector: string; text: string; media: string[]; supports: string[] }
/** Every CSS style rule the page loaded, with its enclosing condition rules' texts (outermost first). */
function cssRules(page: Page): Promise<Rule[]> {
  return page.evaluate(() => {
    const out: { selector: string; text: string; media: string[]; supports: string[] }[] = [];
    const walk = (rules: CSSRuleList, media: string[], supports: string[]) => {
      for (const r of Array.from(rules)) {
        if (r instanceof CSSMediaRule) walk(r.cssRules, [...media, r.conditionText], supports);
        else if (r instanceof CSSSupportsRule) walk(r.cssRules, media, [...supports, r.conditionText]);
        else if (r instanceof CSSStyleRule) out.push({ selector: r.selectorText, text: r.style.cssText, media, supports });
        else if ("cssRules" in r) walk((r as CSSGroupingRule).cssRules, media, supports);
      }
    };
    for (const s of Array.from(document.styleSheets)) {
      try { walk(s.cssRules, [], []); } catch { /* a cross-origin sheet: none here */ }
    }
    return out;
  });
}

// ---------- 1.1 and 1.2: the conditions and the pointer rule ----------

const TARGET_CONDITION = "(max-width: 720px), (pointer: coarse)";
const TARGET_RULE = /min-(height|width):\s*2\.75rem/;

assertion("shell.all.target-size-condition", SIZES, async (page) => {
  for (const p of [pathOf("home"), pathOf("state-detail"), pathOf("viewport-compare")]) {
    await open(page, p);
    const coarse = (await cssRules(page)).filter((r) => TARGET_RULE.test(r.text) && r.media.some((m) => m.includes("pointer: coarse")));
    expect(coarse.length, `${p}: target-size rules keyed on a coarse pointer`).toBeGreaterThan(0);
    for (const r of coarse) expect(r.media.at(-1), `${r.selector} sits under the target-size condition`).toBe(TARGET_CONDITION);
  }
});

assertion("shell.all.phone-layout-condition", SIZES, async (page) => {
  await open(page, pathOf("home"));
  const rules = (await cssRules(page)).filter((r) => /\.card-table|\.view-options-body \.member-tabs/.test(r.selector));
  expect(rules.length).toBeGreaterThan(0);
  for (const r of rules) expect(r.media, `${r.selector} is phone layout`).toEqual(["(max-width: 720px)"]);
});

assertion("shell.all.tablet-layout-condition", SIZES, async (page) => {
  await open(page, pathOf("home"));
  const rules = await cssRules(page);
  // Nothing is keyed on 768: the breakpoints stay at 720 and 1100 (and the pass-3 shell's 420 and 760).
  for (const r of rules) for (const m of r.media) expect(m, r.selector).not.toMatch(/\b76[789]px/);
  const inline = rules.filter((r) => r.selector.includes(".view-options") && r.supports.length > 0);
  expect(inline.length).toBeGreaterThan(0);
  for (const r of inline) expect(r.media, `${r.selector}: at 721 px and wider`).toEqual(["(min-width: 721px)"]);
});

assertion("shell.all.layout-keys-on-width", SIZES, async (page, size) => {
  await open(page, pathOf("home"));
  const pad = await page.locator("main.page").evaluate((m) => parseFloat(getComputedStyle(m).paddingLeft));
  // The page gutter is layout: the 768 touch tablet keeps the wide gutter; the 720 mouse window takes the
  // narrow one; the phone takes the narrowest.
  expect(pad).toBe({ tablet: 32, "half-window": 20, phone: 12 }[size]);
});

assertion("shell.tablet.targets-44-coarse", ["tablet"], async (page) => {
  await open(page, pathOf("set"));
  await expectTargets(page, ".section-tabs .tab", { width: true, gap: true });
  await expectTargets(page, ".primary-nav a", { gap: true });
  await openStatesAll(page);
  await expectTargets(page, ".member-tabs .tab", { width: true });
  await expectTargets(page, ".context-bar .btn", { width: true });
  await expectTargets(page, ".sort-btn");
  await expectTargets(page, ".view-switch a", { gap: true });
});

assertion("shell.half.targets-apply", ["half-window"], async (page) => {
  await open(page, pathOf("set"));
  await expectTargets(page, ".section-tabs .tab", { width: true, gap: true });
  // Folded under the set tabs (1.5): it shows at 44px once it has focus.
  await page.locator(".back").focus();
  await expectTargets(page, ".back");
  await openStatesAll(page);
  await expectTargets(page, ".member-tabs .tab", { width: true });
  // The header sort buttons, or in the phone layout (cards) the sort select that replaces them.
  await expectTargets(page, ".sort-btn, .sort-select select, .sort-select .btn");
});

// ---------- 1.3: no motion in anything this story adds ----------

assertion("shell.all.no-motion", SIZES, async (page) => {
  await open(page, pathOf("home"));
  await plant(page, VIEW_OPTIONS + CARDS + REGIONS);
  const moving = await page.evaluate(() => {
    const sel = ".view-options, .view-options *, .card-table, .card-table tr, .card-table td, .card-table th, .card-label, .card-more summary, .sort-select, .table-scroll";
    return Array.from(document.querySelectorAll(sel)).filter((e) => !e.matches(".btn, .btn *, .tab")).map((e) => {
      const cs = getComputedStyle(e);
      const t = cs.transitionDuration.split(",").some((d) => parseFloat(d) > 0);
      return t || cs.animationName !== "none" || cs.scrollBehavior === "smooth" ? e.outerHTML.slice(0, 80) : null;
    }).filter(Boolean);
  });
  expect(moving).toEqual([]);
  const rules = (await cssRules(page)).filter((r) => /\.view-options|\.card-(table|label|head|prominent|rest|more|band)|\.sort-select|\.table-scroll/.test(r.selector));
  for (const r of rules) expect(r.text, r.selector).not.toMatch(/transition|animation|scroll-behavior/);
});

// ---------- 1.4: the top bar (pass 3: the labelled header, three primary tabs and Go to) ----------

assertion("shell.phone.topbar-two-rows", ["phone"], async (page) => {
  // Pass 3's labelled header is one row (brand, Inbox · Sets · Jobs, Go to); the addendum's bound holds.
  await open(page, pathOf("home"));
  const [top] = await boxes(page, ".topbar");
  expect(top.h).toBeLessThanOrEqual(84);
  expect(await noSideways(page)).toBeLessThanOrEqual(1);
});

assertion("shell.phone.topbar-narrow", ["phone"], async (page) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await open(page, pathOf("home"));
  const [top] = await boxes(page, ".topbar");
  expect(top.h).toBeLessThanOrEqual(128);
  expect(await noSideways(page)).toBeLessThanOrEqual(1);
  await expectTargets(page, ".primary-nav a", { gap: true });
});

assertion("shell.phone.progress-tab-short", ["phone"], async (page) => {
  // The Jobs tab (pass 3's Progress tab) shows its count; the words stay as visually hidden text.
  await open(page, pathOf("home"));
  const jobs = page.locator('.primary-nav a[data-tab="jobs"]');
  const words = jobs.locator(".tab-word-long");
  expect(await words.count(), "the fixture has active jobs, so the tab carries a count").toBe(1);
  const box = await words.boundingBox();
  expect(box!.width).toBeLessThanOrEqual(1);
  const said = (await words.textContent())!.trim();
  await expect(jobs).toHaveAccessibleName(new RegExp(said.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
});

assertion("shell.phone.running-badge-folded", ["phone"], async (page) => {
  await open(page, pathOf("home"));
  expect(await page.locator(".topbar .badge").count(), "no running-jobs badge in the top bar").toBe(0);
  await expect(page.locator('.primary-nav a[data-tab="jobs"] .ncount')).toBeVisible();
  expect(await page.locator('.primary-nav a[data-tab="jobs"]').getAttribute("href")).toBe("/progress");
});

assertion("shell.phone.primary-tabs-44", ["phone"], async (page) => {
  await open(page, pathOf("home"));
  await expectTargets(page, ".primary-nav a", { gap: true });
  const [brand] = await boxes(page, ".brand");
  const [first] = await boxes(page, ".primary-nav a");
  expect(apart(brand, first)).toBeGreaterThanOrEqual(GAP - EPS);
});

// ---------- 1.5: the breadcrumb (pass 3: one back link to the parent) ----------

assertion("shell.all.breadcrumb-wraps", SIZES, async (page, size) => {
  await open(page, pathOf("state-detail"));
  const vw = { phone: 390, tablet: 768, "half-window": 720 }[size];
  for (const b of await boxes(page, ".back")) expect(b.right).toBeLessThanOrEqual(vw + 1);
  await open(page, pathOf("set"));
  expect(await noSideways(page)).toBeLessThanOrEqual(1);
});

assertion("shell.phone.breadcrumb-first-and-parent", ["phone"], async (page) => {
  // One back link to the parent page stands for the trail; the middle items and the current page are not shown.
  await open(page, pathOf("state-detail"));
  expect(await page.locator(".back").count()).toBe(1);
  expect(await page.locator(".back").getAttribute("href")).toMatch(/^\/snapshots\/[^/]+\/states/);
});

assertion("shell.phone.breadcrumb-folded-under-set-tabs", ["phone"], async (page) => {
  // On a set page the back link goes where a tab on screen goes (the set's Members tab), so it folds as 1.5
  // says (integration-fixes-2, paying for the second row of wrapped set tabs): visually hidden, in the tree
  // and in the Tab order, and shown in place at 44px while it has focus.
  for (const p of [pathOf("flows-table"), pathOf("set"), pathOf("flow-detail")]) {
    await open(page, p);
    const link = page.locator(".back");
    expect(await link.count()).toBe(1);
    const tabHrefs = await page.locator(".section-tabs a, .primary-nav a").evaluateAll((as) => as.map((a) => new URL((a as HTMLAnchorElement).href).pathname));
    expect(tabHrefs, `${p}: the back link goes where a tab goes`).toContain(new URL((await link.evaluate((a) => (a as HTMLAnchorElement).href))).pathname);
    expect((await link.boundingBox())!.height, `${p}: folded`).toBeLessThanOrEqual(1);
    await expect(link).toHaveAccessibleName(/^Back to /);
    await link.focus();
    expect((await link.boundingBox())!.height, `${p}: shown on focus`).toBeGreaterThanOrEqual(MIN - EPS);
  }
  // A page without set tabs keeps its back link in view.
  await open(page, pathOf("state-detail"));
  expect((await page.locator(".back").boundingBox())!.height).toBeGreaterThanOrEqual(MIN - EPS);
});

assertion("shell.phone.breadcrumb-links-44", ["phone"], async (page) => {
  for (const p of [pathOf("state-detail"), pathOf("set"), pathOf("flows-table")]) {
    await open(page, p);
    await page.locator(".back").focus();
    await expectTargets(page, ".back");
  }
});

assertion("shell.phone.breadcrumb-single", ["phone"], async (page) => {
  await open(page, pathOf("set"));
  expect(await page.locator(".back").count()).toBe(1);
  expect(await page.locator(".back").getAttribute("href")).toBe("/sets");
});

// ---------- 1.6: tabs ----------

assertion("shell.phone.tabs-wrap", ["phone"], async (page) => {
  // The set tabs wrap (integration-fixes-2; pass 3's sideways row cut the last tab off at 390): every tab
  // shows whole inside the window, the row does not scroll sideways, and none hides behind a "more" menu.
  await open(page, pathOf("set"));
  const tabs = page.locator(".section-tabs .tab");
  expect(await tabs.count()).toBeGreaterThanOrEqual(5);
  for (const t of await tabs.all()) expect(await t.evaluate((e) => getComputedStyle(e).display)).not.toBe("none");
  const row = await page.locator(".section-tabs ul").evaluate((u) => ({ wrap: getComputedStyle(u).flexWrap, sideways: u.scrollWidth - u.clientWidth }));
  expect(row).toEqual({ wrap: "wrap", sideways: 0 });
  const vw = await page.evaluate(() => document.documentElement.clientWidth);
  for (const b of await boxes(page, ".section-tabs .tab")) expect(b.right, "a tab cut at the window's edge").toBeLessThanOrEqual(vw + 1);
  expect(await page.locator(".section-tabs :is(details, select, [aria-haspopup])").count()).toBe(0);
  expect(await noSideways(page)).toBeLessThanOrEqual(1);
});

assertion("shell.all.tabs-44-gap-8", SIZES, async (page) => {
  await open(page, pathOf("set"));
  await expectTargets(page, ".section-tabs .tab", { gap: true });
  await openStatesAll(page);
  await expectTargets(page, ".member-tabs .tab", { gap: true });
});

assertion("shell.phone.section-tabs-rows", ["phone"], async (page) => {
  await open(page, pathOf("set"));
  const tops = new Set((await boxes(page, ".section-tabs .tab")).map((b) => Math.round(b.y)));
  expect(tops.size, "set tabs: at most two rows").toBeLessThanOrEqual(2);
  await open(page, pathOf("states-table"));
  const snap = new Set((await boxes(page, ".section-tabs .tab")).map((b) => Math.round(b.y)));
  expect(snap.size, "snapshot tabs: one row").toBe(1);
});

assertion("shell.phone.member-tabs-grid", ["phone"], async (page) => {
  await open(page, pathOf("home"));
  await plant(page, VIEW_OPTIONS);
  await page.locator('[data-planted="bar"] .view-options > summary').click();
  const tabs = await boxes(page, '[data-planted="bar"] .member-tabs .tab');
  expect(tabs.length).toBe(5);
  expect(new Set(tabs.map((b) => Math.round(b.x))).size, "two columns").toBe(2);
  for (const b of tabs) expect(b.h).toBeGreaterThanOrEqual(MIN - EPS);
});

assertion("shell.all.tab-current-not-colour", SIZES, async (page) => {
  await open(page, pathOf("set"));
  const look = (sel: string) => page.locator(sel).first().evaluate((e) => {
    const cs = getComputedStyle(e);
    return { shadow: cs.boxShadow, weight: Number(cs.fontWeight) };
  });
  const current = await look('.section-tabs .tab[aria-current="page"]');
  const other = await look(".section-tabs .tab:not([aria-current])");
  expect(current.shadow).toMatch(/inset/);
  expect(other.shadow).not.toMatch(/inset/);
  expect(current.weight).toBeGreaterThan(other.weight);
});

// ---------- 1.7: View options (planted; the view stories adopt the markup) ----------

const bar = '[data-planted="bar"]';

assertion("shell.phone.view-options-closed", ["phone"], async (page) => {
  await open(page, pathOf("home"));
  await plant(page, VIEW_OPTIONS);
  expect(await page.locator(`${bar} .view-options`).evaluate((d) => (d as HTMLDetailsElement).open)).toBe(false);
  await expect(page.locator(`${bar} .view-options > summary`)).toBeVisible();
  await expect(page.locator(`${bar} .view-options-body`)).toBeHidden();
  await expect(page.locator(`${bar} [data-identity]`)).toBeHidden();
});

assertion("shell.half.same-controls", ["half-window"], async (page) => {
  await open(page, pathOf("home"));
  await plant(page, VIEW_OPTIONS);
  await expect(page.locator(`${bar} .view-options-body`)).toBeHidden();
  await page.locator(`${bar} .view-options > summary`).click();
  await expect(page.locator(`${bar} .view-options-body`)).toBeVisible();
  await expectTargets(page, `${bar} .view-options > summary`);
  await expectTargets(page, `${bar} .member-tabs .tab`, { gap: true });
});

assertion("shell.phone.view-options-summary", ["phone"], async (page) => {
  await open(page, pathOf("home"));
  await plant(page, VIEW_OPTIONS);
  const s = await page.locator(`${bar} .view-options > summary`).evaluate((e) => {
    const cs = getComputedStyle(e);
    const r = e.getBoundingClientRect();
    const parent = e.parentElement!.getBoundingClientRect();
    // The label's and the choices' text, line by line: one run that starts on the label's line.
    const lines = (el: Element): number[] => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return [...new Set([...range.getClientRects()].map((x) => Math.round(x.top)))];
    };
    return {
      h: r.height, w: r.width, pw: parent.width, size: parseFloat(cs.fontSize), lh: parseFloat(cs.lineHeight), font: cs.fontFamily,
      label: lines(e.querySelector(".view-options-label")!), choices: lines(e.querySelector(".view-options-summary")!),
      marker: getComputedStyle(e, "::before").content,
    };
  });
  expect(s.h).toBeGreaterThanOrEqual(MIN - EPS);
  // integration-fixes-1: the label no longer takes a line of its own (three lines, 58 px, at 390). The
  // choices start on the label's line, and the run fits the 44 px minimum (two lines at 390), nothing cut.
  expect(s.label).toHaveLength(1);
  expect(s.choices[0]).toBe(s.label[0]);
  expect(s.h).toBeLessThanOrEqual(MIN + EPS);
  // A static disclosure marker, closed then open; it adds nothing to the summary's name.
  expect(s.marker).toMatch(/▸/);
  const summary = page.locator(`${bar} .view-options > summary`);
  await summary.click();
  expect(await summary.evaluate((e) => getComputedStyle(e, "::before").content)).toMatch(/▾/);
  await summary.click();
  expect(await summary.evaluate((e) => getComputedStyle(e, "::before").animationName + getComputedStyle(e, "::before").transitionDuration)).toBe("none0s");
  expect(s.w).toBeGreaterThanOrEqual(s.pw - 1);
  expect(s.size).toBe(12);
  expect(s.lh).toBeCloseTo(16.8, 1);
  expect(s.font).toMatch(/Source Code Pro/);
  await expect(page.locator(`${bar} .view-options > summary`)).toHaveText(/^View options\s+desktop 1440×900/);
});

assertion("shell.phone.legend-outside-visible", ["phone"], async (page) => {
  await open(page, pathOf("home"));
  await plant(page, VIEW_OPTIONS);
  const legend = page.locator(`${bar} [data-planted="legend"]`);
  await expect(legend).toBeVisible();
  expect(await legend.evaluate((e) => e.closest(".view-options") === null)).toBe(true);
  const [summary] = await boxes(page, `${bar} .view-options > summary`);
  const [lg] = await boxes(page, `${bar} [data-planted="legend"]`);
  expect(lg.y).toBeGreaterThanOrEqual(summary.bottom - EPS);
});

assertion("shell.all.identity-line-in-bar", SIZES, async (page, size) => {
  await open(page, pathOf("home"));
  await plant(page, VIEW_OPTIONS);
  expect(await page.locator(`${bar} .view-options-body > :first-child`).getAttribute("data-identity")).not.toBeNull();
  const identity = page.locator(`${bar} [data-identity]`);
  if (size === "tablet") await expect(identity, "721 px and wider: the bar's first row").toBeVisible();
  else {
    await expect(identity).toBeHidden();
    await page.locator(`${bar} .view-options > summary`).click();
    await expect(identity, "the disclosure body's first row").toBeVisible();
  }
});

assertion("shell.tablet.view-options-inline", ["tablet"], async (page) => {
  await open(page, pathOf("home"));
  expect(await page.evaluate(() => CSS.supports("selector(::details-content)"))).toBe(true);
  await plant(page, VIEW_OPTIONS);
  expect(await page.locator(`${bar} .view-options`).evaluate((d) => (d as HTMLDetailsElement).open)).toBe(false);
  await expect(page.locator(`${bar} .view-options > summary`)).toBeHidden();
  for (const sel of ["[data-identity]", ".member-tabs .tab >> nth=0", "select", '[data-planted="apply"]']) {
    await expect(page.locator(`${bar} ${sel}`)).toBeVisible();
  }
  await page.locator(`${bar} select`).focus();
  expect(await page.evaluate(() => document.activeElement?.getAttribute("name"))).toBe("planted-curves");
});

assertion("shell.all.view-options-supports-guard", SIZES, async (page) => {
  await open(page, pathOf("home"));
  const rules = (await cssRules(page)).filter((r) => r.selector.includes(".view-options") && /display:\s*(contents|none)|content-visibility/.test(r.text));
  expect(rules.length).toBeGreaterThan(0);
  for (const r of rules) expect(r.supports.join(" "), `${r.selector} is guarded`).toMatch(/details-content/);
});

assertion("shell.phone.view-options-no-request", ["phone"], async (page) => {
  await open(page, pathOf("home"));
  await plant(page, VIEW_OPTIONS);
  const url = page.url();
  const requests: string[] = [];
  page.on("request", (r) => requests.push(r.url()));
  const summary = page.locator(`${bar} .view-options > summary`);
  await summary.click();
  await expect(page.locator(`${bar} .view-options-body`)).toBeVisible();
  expect(await page.evaluate(() => document.activeElement?.tagName)).toBe("SUMMARY");
  await summary.click();
  await expect(page.locator(`${bar} .view-options-body`)).toBeHidden();
  expect(page.url()).toBe(url);
  expect(requests).toEqual([]);
});

// ---------- 1.8: table to card (planted) ----------

const cards = '[data-planted="cards"]';

assertion("shell.phone.one-dom-cards", ["phone", "tablet"], async (page, size) => {
  await open(page, pathOf("home"));
  await plant(page, CARDS);
  expect(await page.locator(`${cards} table`).count()).toBe(1);
  const look = await page.locator(`${cards} tr[data-card="1"]`).evaluate((tr) => ({
    tr: getComputedStyle(tr).display,
    head: getComputedStyle(tr.closest("table")!.querySelector("thead")!).display,
    label: getComputedStyle(tr.querySelector(".card-label")!).display,
    sort: getComputedStyle(document.querySelector('[data-planted="sort"]')!).display,
  }));
  if (size === "phone") expect(look).toEqual({ tr: "flex", head: "none", label: "block", sort: "flex" });
  else expect(look, "721 px and wider: a table, unchanged").toEqual({ tr: "table-row", head: "table-header-group", label: "none", sort: "none" });
});

assertion("shell.half.phone-layout", ["half-window"], async (page) => {
  await open(page, pathOf("home"));
  await plant(page, VIEW_OPTIONS + CARDS);
  expect(await page.locator(`${cards} tr[data-card="1"]`).evaluate((tr) => getComputedStyle(tr).display)).toBe("flex");
  await expect(page.locator(`${bar} .view-options > summary`)).toBeVisible();
  await expect(page.locator('[data-planted="sort"]')).toBeVisible();
});

assertion("shell.phone.card-values-labelled", ["phone"], async (page) => {
  await open(page, pathOf("home"));
  await plant(page, CARDS);
  await page.locator(`${cards} tr[data-card="1"] .card-more summary`).click();
  const cells = await page.locator(`${cards} tr[data-card="1"] :is(.card-prominent, .card-rest)`).evaluateAll((tds) =>
    tds.map((td) => ({ text: (td as HTMLElement).innerText.replace(/\s+/g, " ").trim(), label: (td.querySelector(".card-label") as HTMLElement).innerText.trim() })));
  expect(cells.length).toBe(3);
  for (const c of cells) {
    expect(c.text.startsWith(c.label), `${c.text} begins with its column name`).toBe(true);
    expect(c.text.split(c.label).length - 1, "the name once").toBe(1);
  }
  await expect(page.locator(`${cards} thead`)).toBeHidden();
});

assertion("shell.phone.cards-no-overflow", ["phone"], async (page) => {
  await open(page, pathOf("home"));
  await plant(page, CARDS);
  const [a, b] = await boxes(page, `${cards} tr[data-card]`);
  expect(b.y - a.bottom).toBeGreaterThanOrEqual(GAP - EPS);
  expect(await page.locator(cards).evaluate((r) => r.scrollWidth - r.clientWidth)).toBeLessThanOrEqual(1);
  expect(await noSideways(page)).toBeLessThanOrEqual(1);
});

assertion("shell.phone.card-more-native", ["phone"], async (page) => {
  await open(page, pathOf("home"));
  await plant(page, CARDS);
  const requests: string[] = [];
  page.on("request", (r) => requests.push(r.url()));
  await expect(page.locator(`${cards} .card-rest`).first()).toBeHidden();
  await expectTargets(page, `${cards} .card-more summary`);
  await page.locator(`${cards} tr[data-card="1"] .card-more summary`).click();
  for (const r of await page.locator(`${cards} tr[data-card="1"] .card-rest`).all()) await expect(r).toBeVisible();
  for (const r of await page.locator(`${cards} tr[data-card="2"] .card-rest`).all()) await expect(r).toBeHidden();
  expect(requests).toEqual([]);
});

assertion("shell.phone.sort-select", ["phone"], async (page) => {
  await open(page, pathOf("home"));
  await plant(page, CARDS);
  const form = page.locator('[data-planted="sort"]');
  await expect(form).toBeVisible();
  await expectTargets(page, '[data-planted="sort"] select');
  await expectTargets(page, '[data-planted="sort"] .btn');
  expect(await form.locator("select").evaluate((s) => parseFloat(getComputedStyle(s).fontSize))).toBeGreaterThanOrEqual(FIELD_PX);
});

assertion("shell.phone.card-palettes-kept", ["phone"], async (page) => {
  await open(page, pathOf("home"));
  await plant(page, CARDS);
  const bg = (sel: string) => page.locator(sel).first().evaluate((e) => getComputedStyle(e).backgroundColor);
  expect(await bg(`${cards} [data-planted="chip"]`)).toBe(await bg('[data-planted="chip-outside"]'));
});

// ---------- 1.9: one scroll owner (the shell's own pages; the six views are their stories') ----------

assertion("shell.phone.one-scroll-owner", ["phone"], async (page) => {
  for (const p of [pathOf("home"), pathOf("set"), pathOf("progress")]) {
    await open(page, p);
    const owners = await page.evaluate(() => Array.from(document.querySelectorAll("body *")).filter((e) => {
      const cs = getComputedStyle(e);
      return /(auto|scroll)/.test(cs.overflowY) && e.scrollHeight > e.clientHeight + 1;
    }).map((e) => e.outerHTML.slice(0, 80)));
    expect(owners, p).toEqual([]);
  }
});

assertion("shell.phone.sideways-regions-labelled", ["phone"], async (page) => {
  for (const p of [pathOf("set"), pathOf("progress"), pathOf("priorities")]) {
    await open(page, p);
    for (const r of await page.locator(".table-scroll:visible").all()) {
      await expect(r).toHaveAttribute("role", "region");
      await expect(r).toHaveAttribute("tabindex", "0");
      await expect(r).toHaveAccessibleName(/\S/);
    }
  }
});

// ---------- 1.10: the static edge hint ----------

/** The 12 px strip at one edge of a region, as a PNG. */
async function strip(page: Page, sel: string, side: "left" | "right"): Promise<Buffer> {
  const b = (await page.locator(sel).boundingBox())!;
  const x = side === "left" ? b.x + 1 : b.x + b.width - 13;
  return page.screenshot({ clip: { x, y: b.y + 2, width: 12, height: Math.min(30, b.height - 4) } });
}
/** The same strip with the region's background images taken off (the bands and their covers). */
async function stripBare(page: Page, sel: string, side: "left" | "right"): Promise<Buffer> {
  await page.locator(sel).evaluate((e) => { (e as HTMLElement).style.backgroundImage = "none"; });
  const s = await strip(page, sel, side);
  await page.locator(sel).evaluate((e) => { (e as HTMLElement).style.backgroundImage = ""; });
  return s;
}

assertion("shell.all.edge-hint-shown", SIZES, async (page) => {
  await open(page, pathOf("home"));
  await plant(page, REGIONS);
  const wide = '[data-planted="wide"]';
  const fits = '[data-planted="fits"]';
  expect(await page.locator(wide).evaluate((r) => r.scrollWidth > r.clientWidth + 1), "the planted wide table overflows").toBe(true);
  // At the start: a band on the right (columns hidden there), none on the left.
  expect((await strip(page, wide, "right")).equals(await stripBare(page, wide, "right"))).toBe(false);
  expect((await strip(page, wide, "left")).equals(await stripBare(page, wide, "left"))).toBe(true);
  // At the end: the other way round.
  await page.locator(wide).evaluate((r) => { r.scrollLeft = r.scrollWidth; });
  expect((await strip(page, wide, "left")).equals(await stripBare(page, wide, "left"))).toBe(false);
  expect((await strip(page, wide, "right")).equals(await stripBare(page, wide, "right"))).toBe(true);
  // A table that fits: no band on either side.
  for (const side of ["left", "right"] as const) expect((await strip(page, fits, side)).equals(await stripBare(page, fits, side)), side).toBe(true);
});

assertion("shell.all.edge-hint-static", SIZES, async (page) => {
  await open(page, pathOf("home"));
  await plant(page, REGIONS);
  const look = await page.locator('[data-planted="wide"]').evaluate((r) => {
    const cs = getComputedStyle(r);
    return {
      attachment: cs.backgroundAttachment, moveFor: cs.transitionDuration, keyframes: cs.animationName,
      before: getComputedStyle(r, "::before").content, after: getComputedStyle(r, "::after").content,
    };
  });
  expect(look).toEqual({ attachment: "local, local, scroll, scroll", moveFor: "0s", keyframes: "none", before: "none", after: "none" });
});

// ---------- 1.12 to 1.15 ----------

assertion("shell.phone.notice-before-primary", ["phone"], async (page) => {
  // Notices keep their place and wrap: none is wider than its box.
  for (const p of [pathOf("states-table", "partial"), pathOf("app-overview", "partial")]) {
    await open(page, p);
    for (const n of await page.locator(".notice").all()) {
      if (!(await n.isVisible())) continue;
      expect(await n.evaluate((e) => e.scrollWidth - e.clientWidth), p).toBeLessThanOrEqual(1);
    }
  }
});

assertion("shell.all.touch-type", SIZES, async (page) => {
  const visit = [async () => open(page, pathOf("priorities")), async () => open(page, pathOf("progress")), async () => openStatesAll(page)];
  for (const go of visit) {
    await go();
    const small = await page.evaluate((px) => Array.from(document.querySelectorAll("select, input:not([type=checkbox]):not([type=radio]):not([type=hidden]), textarea"))
      .filter((e) => e.getBoundingClientRect().width > 0 && parseFloat(getComputedStyle(e).fontSize) < px).map((e) => e.outerHTML.slice(0, 80)), FIELD_PX);
    expect(small, page.url()).toEqual([]);
  }
});

assertion("shell.half.control-text-16", ["half-window"], async (page) => {
  await openStatesAll(page);
  const sizes = await page.locator("select").evaluateAll((ss) => ss.filter((s) => s.getBoundingClientRect().width > 0).map((s) => parseFloat(getComputedStyle(s).fontSize)));
  expect(sizes.length).toBeGreaterThan(0);
  for (const s of sizes) expect(s).toBeGreaterThanOrEqual(FIELD_PX);
});

assertion("shell.phone.reflow-no-sideways", ["phone"], async (page) => {
  // The shell's own pages at 320 x 844; the six views' check 1 at `reflow` is the sweep's.
  await page.setViewportSize({ width: 320, height: 844 });
  for (const p of [pathOf("home"), pathOf("set"), pathOf("progress")]) {
    await open(page, p);
    expect(await noSideways(page), p).toBeLessThanOrEqual(1);
  }
});

// Opening View options never widens the page (integration-fixes-3; visual-qa-mobile VQM-01, 04, 05, 06:
// the App graph became 1267 px wide at 390 and 320, the States table, Flows table and Viewport compare
// 374 px at 320). The four views with a View options disclosure, opened where it is one (720 px and
// under; at 768 its controls sit inline). The layout viewport is document.documentElement.clientWidth:
// under touch emulation window.innerWidth grows with the page, so it cannot show the overflow.
assertion("shell.all.view-options-open-no-sideways", ["phone", "tablet"], async (page, size) => {
  const views: [string, () => Promise<void>][] = [
    ["app-graph", () => open(page, pathOf("app-graph"))],
    ["states-table ?view=all", () => openStatesAll(page)],
    ["flows-table ?view=all", () => open(page, `${pathOf("flows-table")}?view=all`)],
    ["viewport-compare", () => open(page, pathOf("viewport-compare"))],
  ];
  for (const width of size === "phone" ? [320, 390] : [768]) {
    if (size === "phone") await page.setViewportSize({ width, height: 844 });
    for (const [name, go] of views) {
      await go();
      const where = `${name} at ${width}`;
      const details = page.locator(".view-options").first();
      if (width <= 720) {
        if (!(await details.evaluate((d) => (d as HTMLDetailsElement).open))) await details.locator("> summary").click();
        expect(await details.evaluate((d) => (d as HTMLDetailsElement).open), `${where}: View options is open`).toBe(true);
      }
      const w = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
      expect(w.client, `${where}: the layout viewport`).toBe(width);
      expect(w.scroll, `${where}: the page's width with View options open`).toBeLessThanOrEqual(w.client);
    }
  }
});

assertion("shell.phone.reflow-shell", ["phone"], async (page) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await open(page, pathOf("set"));
  const [top] = await boxes(page, ".topbar");
  expect(top.h).toBeLessThanOrEqual(128);
  await expectTargets(page, ".primary-nav a", { gap: true });
  await page.locator(".back").focus();
  await expectTargets(page, ".back");
  await page.locator(".back").blur();
  await expectTargets(page, ".section-tabs .tab", { gap: true });
});

assertion("shell.phone.reflow-grids", ["phone"], async (page) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await open(page, pathOf("home"));
  await plant(page, VIEW_OPTIONS + CARDS);
  await page.locator(`${bar} .view-options > summary`).click();
  expect(new Set((await boxes(page, `${bar} .member-tabs .tab`)).map((b) => Math.round(b.x))).size, "member tabs: two columns").toBe(2);
  const rows = await boxes(page, `${cards} tr[data-card]`);
  expect(new Set(rows.map((b) => Math.round(b.x))).size, "cards: one column").toBe(1);
  expect(await noSideways(page)).toBeLessThanOrEqual(1);
});

assertion("shell.phone.h1-line-height", ["phone"], async (page) => {
  for (const p of [pathOf("set"), pathOf("home")]) {
    await open(page, p);
    const r = await page.locator("h1").first().evaluate((h) => parseFloat(getComputedStyle(h).lineHeight) / parseFloat(getComputedStyle(h).fontSize));
    expect(r, p).toBeCloseTo(1.2, 2);
  }
});
