// The App graph's named assertions (story mobile-app-graph; mobile addendum section 3 and section 9's
// `app-graph.half.no-explore-gate`), against a sandbox look instance served from the frozen seed. Run it
// through playwright.sandbox.config.ts (see its header). One test per name and size, titled
// "<name> at <size>" and tagged @<size>, so each is listed only in its own project: the `phone.*` names at
// phone, the `tablet.*` names at tablet, the `half.*` name at half-window. Every number is read from C9
// (scenarios/ui-quality/thresholds.yaml) through inputs.ts; page paths come from the seed index.
//
// The fixture's largest graph has 20 states, under the list's bound of 50, so the bound itself is asserted
// on the label function the component uses (ui/lib/graph-view.ts showMoreLabel, LIST_STEP) and on the
// seed's page (every row shown, no button). The partial notice is a fact of the verdict since pass 2, and
// the verdict tops the List pane, so `state-partial` asserts it there (see the story report).
import { expect, test, type CDPSession, type Locator, type Page } from "@playwright/test";
import { LIST_STEP, showMoreLabel } from "../../lib/graph-view";
import { readSandboxState, seedIndexPath } from "../sandbox-state";
import { loadBrowserInputs, thresholdValue } from "./inputs";

const state = readSandboxState();
const inputs = loadBrowserInputs(seedIndexPath(state));
const num = (name: string) => thresholdValue(inputs.thresholds, name) as number;
const MIN = num("target_min_px");
const GAP = num("target_gap_px");
const MAP_MAX = num("map_max_fraction_phone");
const OWNERS_MAX = num("scroll_owners_max_phone");
/** One layout unit of tolerance (1/64 px), as the geometry probe uses. */
const EPS = 1 / 64;
/** How far a 150 px drag must move the page to count as moving it (as gesture-lazy.spec.ts reads it). */
const MOVED_PX = 20;

type Size = "phone" | "tablet" | "half-window";

/** The path of an App graph page state in the seed index (C1, C16), with an optional query. */
function pathOf(pageState = "loaded", query = ""): string {
  const v = inputs.views.find((x) => x.id === "app-graph");
  const ps = v?.page_states?.find((p) => p.name === pageState);
  if (!ps) throw new Error(`the seed index has no app-graph.${pageState}`);
  return query ? `${ps.path}${ps.path.includes("?") ? "&" : "?"}${query}` : ps.path;
}

/** Loads a page and waits for it to settle: load, network quiet for a moment, fonts, then hydration. */
async function open(page: Page, p: string): Promise<void> {
  await page.goto(p, { waitUntil: "load", timeout: 90_000 });
  await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
}

function assertion(name: string, size: Size, body: (page: Page) => Promise<void>): void {
  test(`${name} at ${size}`, { tag: `@${size}` }, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== size, `${size} runs in the ${size} project`);
    await body(page);
  });
}

interface Box { x: number; y: number; w: number; h: number; right: number; bottom: number }
async function box(l: Locator): Promise<Box> {
  const r = await l.evaluate((e) => {
    const b = e.getBoundingClientRect();
    return { x: b.x, y: b.y + window.scrollY, w: b.width, h: b.height };
  });
  return { ...r, right: r.x + r.w, bottom: r.y + r.h };
}
const apart = (a: Box, b: Box) => Math.max(Math.max(0, Math.max(a.x, b.x) - Math.min(a.right, b.right)), Math.max(0, Math.max(a.y, b.y) - Math.min(a.bottom, b.bottom)));
async function expectTargets(ls: Locator[], what: string): Promise<void> {
  const bs = [];
  for (const l of ls) bs.push(await box(l));
  bs.forEach((b, i) => {
    expect(b.h, `${what} ${i} height`).toBeGreaterThanOrEqual(MIN - EPS);
    expect(b.w, `${what} ${i} width`).toBeGreaterThanOrEqual(MIN - EPS);
  });
  for (let i = 1; i < bs.length; i++) expect(apart(bs[i - 1], bs[i]), `${what} ${i - 1} and ${i} apart`).toBeGreaterThanOrEqual(GAP - EPS);
}

const canvas = (page: Page) => page.locator("[data-graph-canvas]");
const list = (page: Page) => page.locator("[data-graph-list]");
const rows = (page: Page) => page.locator("[data-graph-list] button.graph-item");
const exploreBtn = (page: Page) => page.locator("[data-explore-map]");
const ready = (page: Page) => expect(canvas(page)).toHaveAttribute("data-layout", "ready", { timeout: 60_000 });

/** The page's vertical position on the screen. */
const pageTop = (page: Page) => page.evaluate(() => window.visualViewport?.pageTop ?? window.scrollY);

/**
 * A 150 px upward touch drag over the middle of `el`, sent over CDP like a thumb (as gesture-lazy.spec.ts
 * does); resolves with how far the page moved on the screen, polled, never slept for.
 */
async function drag(page: Page, cdp: CDPSession, el: Locator, expectMove: boolean): Promise<number> {
  await el.evaluate((e) => e.scrollIntoView({ block: "center", behavior: "instant" }));
  const still = () => page.evaluate(() => new Promise<boolean>((done) => {
    const y = window.scrollY;
    requestAnimationFrame(() => requestAnimationFrame(() => done(window.scrollY === y)));
  }));
  await expect.poll(still, { timeout: 10_000 }).toBe(true);
  const at = await el.evaluate((e) => {
    const r = e.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: Math.min(r.bottom - 10, window.innerHeight - 10) };
  });
  const from = await pageTop(page);
  const pt = (k: number) => ({ x: at.x, y: at.y - (150 * k) / 15 });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [pt(0)] });
  for (let k = 1; k <= 15; k++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [pt(k)] });
  for (let k = 0; k < 2; k++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [pt(15)] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  if (expectMove) {
    await expect.poll(async () => Math.abs((await pageTop(page)) - from), { timeout: 5_000, intervals: [50, 100, 250] }).toBeGreaterThanOrEqual(MOVED_PX);
  } else {
    // Settled: two frames with no movement, then read.
    await expect.poll(still, { timeout: 10_000 }).toBe(true);
  }
  return Math.abs((await pageTop(page)) - from);
}

/** The rendered positions of the state nodes, CSS px from the canvas's top-left corner. */
async function positions(page: Page): Promise<[string, number, number][]> {
  return JSON.parse((await canvas(page).getAttribute("data-node-positions")) ?? "[]") as [string, number, number][];
}

// ======================================================================================================
// Phone (390x844 touch)
// ======================================================================================================

assertion("app-graph.phone.pane-param", "phone", async (page) => {
  await open(page, pathOf("loaded", "pane=map"));
  await expect(canvas(page)).toBeVisible();
  await expect(list(page)).toBeHidden();
  // Any other value is the list, and it is never echoed into the page's text or its links.
  await open(page, pathOf("loaded", "pane=%3Cb%3Epane-echo"));
  await expect(list(page)).toBeVisible();
  await expect(canvas(page)).toBeHidden();
  expect(await page.locator("main").textContent()).not.toContain("pane-echo");
  const hrefs = await page.locator("main a[href]").evaluateAll((els) => els.map((e) => e.getAttribute("href") ?? ""));
  expect(hrefs.filter((h) => h.includes("echo"))).toEqual([]);
  await expect(page.locator('[data-pane-link="list"]')).toHaveAttribute("aria-current", "page");
});

assertion("app-graph.phone.list-default", "phone", async (page) => {
  await open(page, pathOf());
  await expect(list(page)).toBeVisible();
  await expect(page.locator("[data-map-pane]")).toBeHidden();
  // The list comes first: no map region above it.
  const listTop = (await box(page.locator(".graph-list"))).y;
  expect(listTop).toBeGreaterThan((await box(page.locator("[data-pane-switch]"))).y);
});

assertion("app-graph.phone.pane-switch", "phone", async (page) => {
  await open(page, pathOf("loaded", "scope=page&cov=complete"));
  const nav = page.getByRole("navigation", { name: "Graph pane" });
  await expect(nav).toBeVisible();
  const links = nav.getByRole("link");
  await expect(links).toHaveText(["List", "Map"]);
  const navBox = await box(nav);
  for (const l of [links.nth(0), links.nth(1)]) {
    const b = await box(l);
    expect(b.h).toBeGreaterThanOrEqual(MIN - EPS);
    // Half the width each, less half the gap between them.
    expect(b.w).toBeGreaterThanOrEqual(navBox.w / 2 - GAP);
  }
  expect(apart(await box(links.nth(0)), await box(links.nth(1)))).toBeGreaterThanOrEqual(GAP - EPS);
  await expect(links.nth(0)).toHaveAttribute("aria-current", "page");
  await expect(links.nth(1)).not.toHaveAttribute("aria-current", /.*/);
  // The current one carries a check icon and the tab underline, so the state is not colour alone.
  await expect(links.nth(0).locator("svg")).toHaveCount(1);
  await expect(links.nth(1).locator("svg")).toHaveCount(0);
  expect(await links.nth(0).evaluate((e) => getComputedStyle(e).boxShadow)).not.toBe("none");
  // The links keep every other parameter.
  const href = (await links.nth(1).getAttribute("href")) ?? "";
  expect(href).toMatch(/[?&]scope=page(&|$)/);
  expect(href).toMatch(/[?&]cov=complete(&|$)/);
  expect(href).toMatch(/[?&]pane=map(&|$)/);
  expect(await links.nth(0).getAttribute("href")).not.toMatch(/pane=/);
});

assertion("app-graph.phone.list-bounded-50", "phone", async (page) => {
  await open(page, pathOf());
  // No inner scroll: the 62vh cap and overflow-y auto do not apply in the phone layout.
  const items = await list(page).evaluate((e) => ({ max: getComputedStyle(e).maxHeight, oy: getComputedStyle(e).overflowY, sh: e.scrollHeight, ch: e.clientHeight }));
  expect(items.max).toBe("none");
  expect(items.oy).toBe("visible");
  expect(items.sh).toBeLessThanOrEqual(items.ch + 1);
  // The seed's graph is under the bound: every match shows and there is no button.
  const total = Number(await canvas(page).getAttribute("data-kept"));
  await expect(rows(page)).toHaveCount(total);
  await expect(page.locator("[data-show-more]")).toHaveCount(0);
  // The count of matches stays in the summary.
  await expect(page.locator("[data-view-summary]")).toContainText(`showing ${total} of ${total}`);
  // The bound, on the label the component prints: first 50, then 50 more at a time.
  expect(LIST_STEP).toBe(50);
  expect(showMoreLabel(0)).toBeNull();
  expect(showMoreLabel(120 - 50)).toBe("Show 50 more · 70 left");
  expect(showMoreLabel(120 - 100)).toBe("Show 20 more");
  expect(showMoreLabel(50)).toBe("Show 50 more");
});

assertion("app-graph.phone.list-keyboard", "phone", async (page) => {
  await open(page, pathOf());
  const search = page.locator("[data-graph-search]");
  await search.fill("/reports");
  // Search filters across all states.
  const n = await rows(page).count();
  expect(n).toBeGreaterThan(1);
  for (const r of await rows(page).allTextContents()) expect(r.toLowerCase()).toContain("/reports");
  await search.press("ArrowDown");
  await expect(rows(page).nth(0)).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(rows(page).nth(1)).toBeFocused();
  await page.keyboard.press("End");
  await expect(rows(page).nth(n - 1)).toBeFocused();
  await page.keyboard.press("Home");
  await expect(rows(page).nth(0)).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(rows(page).nth(0)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(rows(page).nth(0)).toHaveAttribute("aria-current", "true");
  // Enter in the search field selects the first match.
  await page.keyboard.press("Escape");
  await search.focus();
  await search.press("Enter");
  await expect(rows(page).nth(0)).toHaveAttribute("aria-current", "true");
});

assertion("app-graph.phone.details-inline", "phone", async (page) => {
  await open(page, pathOf());
  const row = rows(page).nth(1);
  await row.click();
  await expect(row).toHaveAttribute("aria-current", "true");
  // The details are the next list item, directly under the row; one state's at a time.
  const next = row.locator("xpath=ancestor::li[1]/following-sibling::li[1]");
  await expect(next).toHaveAttribute("data-inline-details", "true");
  await expect(page.locator("[data-inline-details]")).toHaveCount(1);
  const open_ = next.locator("[data-open-state]");
  await expect(open_).toHaveText("Open state");
  const b = await box(open_);
  expect(b.h).toBeGreaterThanOrEqual(MIN - EPS);
  // Reachable without scrolling a region inside the page: the page is the only scroll owner.
  expect(await page.evaluate(() => [...document.querySelectorAll("main *")].filter((e) => {
    const s = getComputedStyle(e);
    return /auto|scroll|overlay/.test(s.overflowY) && e.scrollHeight > e.clientHeight + 1;
  }).length)).toBe(0);
  await rows(page).nth(2).click();
  await expect(page.locator("[data-inline-details]")).toHaveCount(1);
  await expect(rows(page).nth(2).locator("xpath=ancestor::li[1]/following-sibling::li[1]")).toHaveAttribute("data-inline-details", "true");
  // Escape closes them and returns focus to the row.
  await page.locator("[data-inline-details] [data-open-state]").focus();
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-inline-details]")).toHaveCount(0);
  await expect(rows(page).nth(2)).toBeFocused();
});

assertion("app-graph.phone.details-under-map", "phone", async (page) => {
  await open(page, pathOf("loaded", "pane=map"));
  await ready(page);
  await expect.poll(async () => (await positions(page)).length).toBeGreaterThan(0);
  await canvas(page).evaluate((e) => e.scrollIntoView({ block: "center", behavior: "instant" }));
  // Cytoscape ignores taps for 250 ms after a page scroll.
  await page.waitForTimeout(300);
  const [id, x, y] = (await positions(page))[0];
  const c = await canvas(page).evaluate((e) => {
    const r = e.getBoundingClientRect();
    return { x: r.left, y: r.top };
  });
  await page.touchscreen.tap(c.x + x, c.y + y);
  await expect(canvas(page)).toHaveAttribute("data-selected", id);
  const details = page.locator("[data-graph-details]");
  await expect(details.locator("[data-details-title]")).toBeVisible();
  const canvasBox = await box(page.locator("[data-map-pane]"));
  const d = await box(details);
  expect(d.y).toBeGreaterThanOrEqual(canvasBox.bottom - EPS);
  expect(d.y - canvasBox.bottom).toBeLessThanOrEqual(GAP * 2);
});

assertion("app-graph.phone.map-capped", "phone", async (page) => {
  await open(page, pathOf("loaded", "pane=map"));
  await ready(page);
  const h = (await box(canvas(page))).h;
  const screen = await page.evaluate(() => window.innerHeight);
  expect(h).toBeGreaterThan(0);
  expect(h).toBeLessThanOrEqual(MAP_MAX * screen + EPS);
});

assertion("app-graph.phone.explore-gates-gestures", "phone", async (page) => {
  await open(page, pathOf("loaded", "pane=map"));
  await ready(page);
  await expect(canvas(page)).toHaveAttribute("data-user-pan", "false");
  const cdp = await page.context().newCDPSession(page);
  try {
    expect(await drag(page, cdp, canvas(page), true)).toBeGreaterThanOrEqual(MOVED_PX);
    // One vertical scroll owner, the page.
    const owners = await page.evaluate(() => [...document.querySelectorAll("body *")].filter((e) => {
      const s = getComputedStyle(e);
      return /auto|scroll|overlay/.test(s.overflowY) && e.scrollHeight > e.clientHeight + 1;
    }).length + 1);
    expect(owners).toBeLessThanOrEqual(OWNERS_MAX);
    // With Explore on, the map takes the drag.
    await exploreBtn(page).click();
    await expect(canvas(page)).toHaveAttribute("data-user-pan", "true");
    expect(await drag(page, cdp, canvas(page), false)).toBeLessThan(MOVED_PX);
  } finally {
    await cdp.detach().catch(() => {});
  }
});

assertion("app-graph.phone.explore-pressed-state", "phone", async (page) => {
  await open(page, pathOf("loaded", "pane=map"));
  await ready(page);
  const btn = exploreBtn(page);
  const status = page.locator("[data-explore-status]");
  await expect(btn).toHaveAttribute("aria-pressed", "false");
  await expect(status).toHaveAttribute("aria-live", "polite");
  await expect(status).toHaveText("Pan and zoom are off. Press Explore map to move the map.");
  const off = await btn.evaluate((e) => getComputedStyle(e).backgroundColor);
  await btn.click();
  await expect(btn).toHaveAttribute("aria-pressed", "true");
  await expect(btn).toHaveText("Explore map");
  await expect(btn.locator("svg")).toHaveCount(1);
  // The toggled-on look of 1.11: solid, with the solid button's ink (polled: motion.css fades a button's
  // colours within its budget).
  const look = () => btn.evaluate((e) => {
    const s = getComputedStyle(e);
    const solid = document.createElement("button");
    solid.className = "btn btn-solid";
    e.parentElement!.appendChild(solid);
    const t = getComputedStyle(solid);
    const rgb = (c: string) => (c.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number).join(",");
    const r = { bg: rgb(s.backgroundColor), color: rgb(s.color), solidBg: rgb(t.backgroundColor), solidInk: rgb(t.color) };
    solid.remove();
    return r.bg === r.solidBg && r.color === r.solidInk;
  });
  await expect.poll(look, { timeout: 5_000 }).toBe(true);
  expect(await btn.evaluate((e) => getComputedStyle(e).backgroundColor)).not.toBe(off);
  await expect(status).toHaveText("Pan and zoom are on. Press Explore map or Escape to stop.");
});

assertion("app-graph.phone.explore-ends", "phone", async (page) => {
  await open(page, pathOf("loaded", "pane=map"));
  await ready(page);
  const btn = exploreBtn(page);
  // A second press.
  await btn.click();
  await expect(btn).toHaveAttribute("aria-pressed", "true");
  await btn.click();
  await expect(btn).toHaveAttribute("aria-pressed", "false");
  await expect(canvas(page)).toHaveAttribute("data-user-pan", "false");
  // Escape with focus in the map pane.
  await btn.click();
  await expect(btn).toHaveAttribute("aria-pressed", "true");
  await btn.focus();
  await page.keyboard.press("Escape");
  await expect(btn).toHaveAttribute("aria-pressed", "false");
  // Nothing else ends it: no timeout, no scroll.
  await btn.click();
  await page.evaluate(() => window.scrollBy(0, 200));
  await page.waitForTimeout(1_000);
  await expect(btn).toHaveAttribute("aria-pressed", "true");
  // Switching to List, then back: off (it is not in the URL, so a reload starts with it off too).
  await page.locator('[data-pane-link="list"]').click();
  await expect(list(page)).toBeVisible();
  expect(page.url()).not.toMatch(/explore/);
  await page.locator('[data-pane-link="map"]').click();
  await ready(page);
  await expect(exploreBtn(page)).toHaveAttribute("aria-pressed", "false");
});

assertion("app-graph.phone.map-buttons-44", "phone", async (page) => {
  await open(page, pathOf("loaded", "pane=map"));
  await ready(page);
  const bar = page.locator("[data-map-toolbar]");
  const fit = bar.getByRole("button", { name: "Fit" });
  const zin = bar.getByRole("button", { name: "Zoom in" });
  const zout = bar.getByRole("button", { name: "Zoom out" });
  await expectTargets([exploreBtn(page), fit, zin, zout], "map toolbar");
  // A press changes the view at once and nothing moves after it (no animation).
  const before = JSON.stringify(await positions(page));
  await zin.click();
  const after = JSON.stringify(await positions(page));
  expect(after).not.toBe(before);
  await page.waitForTimeout(500);
  expect(JSON.stringify(await positions(page))).toBe(after);
  await zout.click();
  await fit.click();
  const fitted = JSON.stringify(await positions(page));
  await page.waitForTimeout(500);
  expect(JSON.stringify(await positions(page))).toBe(fitted);
});

assertion("app-graph.phone.layout-on-show", "phone", async (page) => {
  await open(page, pathOf());
  // Hidden in the List pane: not laid out, no worker run.
  await page.waitForTimeout(1_000);
  await expect(canvas(page)).toHaveAttribute("data-layout", "idle");
  await expect(canvas(page)).toHaveAttribute("data-layout-runs", "0");
  await page.locator('[data-pane-link="map"]').click();
  await ready(page);
  await expect(canvas(page)).toHaveAttribute("data-state-nodes", /^[1-9]\d*$/);
});

// ---------- phone page states ----------

assertion("app-graph.phone.state-loaded", "phone", async (page) => {
  await open(page, pathOf());
  // Region order: title, snapshot tabs, View options (closed), the switch, the list.
  const order = ["h1", ".section-tabs", "[data-view-options]", "[data-pane-switch]", ".graph-columns"];
  let last = -1;
  for (const s of order) {
    const y = (await box(page.locator(s).first())).y;
    expect(y, s).toBeGreaterThan(last);
    last = y;
  }
  await expect(page.locator("[data-view-options]")).toHaveJSProperty("open", false);
  await expect(page.locator(".graph-list [data-verdict-sentence]")).toBeVisible();
  await expect(rows(page).first()).toBeVisible();
});

assertion("app-graph.phone.state-empty", "phone", async (page) => {
  await open(page, pathOf("empty"));
  await expect(page.locator("[data-graph-empty]")).toHaveText("This snapshot has no states.");
  await expect(page.locator("[data-view-options], [data-pane-switch]")).toHaveCount(0);
  // The sentence directly under the snapshot tabs.
  const tabs = await box(page.locator(".section-tabs"));
  const panel = await box(page.locator("[data-graph-empty]").locator("xpath=.."));
  const between = await page.evaluate(([a, b]) => [...document.querySelectorAll("main > *")].filter((e) => {
    const r = e.getBoundingClientRect();
    const y = r.top + window.scrollY;
    return r.height > 0 && y > a + 1 && y < b - 1;
  }).length, [tabs.bottom, panel.y]);
  expect(between).toBe(0);
});

assertion("app-graph.phone.state-error", "phone", async (page) => {
  await open(page, pathOf("error"));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Could not read this snapshot");
  const retry = page.getByRole("region", { name: "Error" }).getByRole("link", { name: "Retry" });
  const back = page.getByRole("region", { name: "Error" }).getByRole("link", { name: "Back to Sets" });
  await expectTargets([retry, back], "Retry and Back");
  // Side by side when they fit.
  expect(Math.abs((await box(retry)).y - (await box(back)).y)).toBeLessThan(1);
});

assertion("app-graph.phone.state-partial", "phone", async (page) => {
  await open(page, pathOf("partial"));
  const fact = page.locator(".graph-list [data-partial]");
  await expect(fact).toBeVisible();
  await expect(fact).toContainText("Partial crawl.");
  // It sits at the top of the primary content, on the first screen.
  const cols = await box(page.locator(".graph-columns"));
  const f = await box(fact);
  expect(f.y).toBeGreaterThanOrEqual(cols.y);
  expect(f.y).toBeLessThan(await page.evaluate(() => window.innerHeight));
});

assertion("app-graph.phone.state-stale", "phone", async (page) => {
  await open(page, pathOf("stale"));
  const badge = page.locator(".title-row .badge, .title-row [data-stale]").first();
  await expect(badge).toBeVisible();
  expect((await box(badge)).y).toBeGreaterThanOrEqual((await box(page.locator("h1"))).y);
  // The colour note stays inside View options.
  const note = page.locator("[data-view-options] [data-color-note]");
  await expect(note).toHaveCount(1);
  await expect(note).toBeHidden();
  await page.locator("[data-view-options] > summary").click();
  await expect(note).toBeVisible();
});

assertion("app-graph.phone.state-not-measured", "phone", async (page) => {
  await open(page, pathOf("not-measured"));
  await expect(page.locator("[data-view-summary]")).toContainText("Colour by: not measured");
  await page.locator("[data-view-options] > summary").click();
  await expect(page.locator("[data-view-options] [data-color-note]")).toContainText("Not measured yet. Run ariadne measure");
});

assertion("app-graph.phone.state-laying-out", "phone", async (page) => {
  await open(page, pathOf());
  // The list is usable at once (the canvas waits for the Map pane), and the status line sits in the Map pane.
  await rows(page).first().click();
  await expect(rows(page).first()).toHaveAttribute("aria-current", "true");
  await expect(page.locator("[data-map-pane] [data-graph-status]")).toHaveCount(1);
  await expect(page.locator("[data-graph-status]")).toBeHidden();
});

assertion("app-graph.phone.state-no-match", "phone", async (page) => {
  await open(page, pathOf("loaded", "cov=unexplored"));
  await expect(page.locator(".graph-list [data-no-match]")).toHaveText("No states match these filters.");
  const clear = page.locator(".graph-list [data-clear-filters-list]");
  await expectTargets([clear], "Clear filters");
  await clear.click();
  await expect(rows(page).first()).toBeVisible();
});

// ======================================================================================================
// Tablet (768x1024 touch)
// ======================================================================================================

assertion("app-graph.tablet.two-columns", "tablet", async (page) => {
  await open(page, pathOf());
  await ready(page);
  const l = await box(page.locator(".graph-list"));
  const c = await box(page.locator("[data-map-pane]"));
  const d = await box(page.locator("[data-graph-details]"));
  expect(Math.abs(l.y - c.y)).toBeLessThan(1);
  expect(c.x).toBeGreaterThan(l.right - EPS);
  expect(d.y).toBeGreaterThanOrEqual(Math.max(l.bottom, c.bottom) - EPS);
  expect(d.w).toBeGreaterThanOrEqual(c.right - l.x - 1);
});

assertion("app-graph.tablet.explore-coarse", "tablet", async (page) => {
  await open(page, pathOf());
  await ready(page);
  await expect(exploreBtn(page)).toBeVisible();
  await expect(canvas(page)).toHaveAttribute("data-user-pan", "false");
  const cdp = await page.context().newCDPSession(page);
  try {
    expect(await drag(page, cdp, canvas(page), true)).toBeGreaterThanOrEqual(MOVED_PX);
    await exploreBtn(page).click();
    await expect(canvas(page)).toHaveAttribute("data-user-pan", "true");
  } finally {
    await cdp.detach().catch(() => {});
  }
});

assertion("app-graph.tablet.list-scroll-kept", "tablet", async (page) => {
  await open(page, pathOf());
  const s = await list(page).evaluate((e) => ({ max: getComputedStyle(e).maxHeight, oy: getComputedStyle(e).overflowY }));
  expect(s.max).not.toBe("none");
  expect(s.oy).toBe("auto");
});

assertion("app-graph.tablet.targets-44", "tablet", async (page) => {
  await open(page, pathOf());
  await ready(page);
  const tabs = page.locator(".section-tabs .tab");
  await expectTargets(await tabs.all(), "snapshot tabs");
  const bar = page.locator("[data-map-toolbar]");
  await expectTargets([exploreBtn(page), bar.getByRole("button", { name: "Fit" }), bar.getByRole("button", { name: "Zoom in" }), bar.getByRole("button", { name: "Zoom out" })], "map toolbar");
  await rows(page).first().click();
  await expectTargets([page.locator("[data-graph-details] [data-open-state]")], "Open state");
});

assertion("app-graph.tablet.no-pane-switch", "tablet", async (page) => {
  await open(page, pathOf("loaded", "pane=map"));
  await expect(page.locator("[data-pane-switch]")).toBeHidden();
  await expect(page.locator("[data-show-more]")).toHaveCount(0);
  // `pane` changes nothing at 721 px and wider: the list and the map both show.
  await expect(list(page)).toBeVisible();
  await expect(canvas(page)).toBeVisible();
  await expect(page.locator("[data-inline-details]")).toHaveCount(0);
});

assertion("app-graph.tablet.page-states", "tablet", async (page) => {
  for (const ps of ["loaded", "partial", "stale", "not-measured"]) {
    await open(page, pathOf(ps));
    await expect(list(page), ps).toBeVisible();
    await expect(canvas(page), ps).toBeVisible();
    const l = await box(page.locator(".graph-list"));
    const c = await box(page.locator("[data-map-pane]"));
    expect(c.x, `${ps}: two columns`).toBeGreaterThan(l.right - EPS);
  }
  await open(page, pathOf("empty"));
  await expect(page.locator("[data-graph-empty]")).toBeVisible();
  await open(page, pathOf("error"));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Could not read this snapshot");
});

// ======================================================================================================
// Half window (720x900 mouse)
// ======================================================================================================

assertion("app-graph.half.no-explore-gate", "half-window", async (page) => {
  await open(page, pathOf("loaded", "pane=map"));
  await ready(page);
  await expect(exploreBtn(page)).toHaveCount(0);
  await expect(canvas(page)).toHaveAttribute("data-user-pan", "true");
});
