// Viewport compare's named assertions (story mobile-viewport-compare; mobile addendum section 8, the
// `viewport-compare.*` names of its assertion index), in the `phone` and `tablet` projects of
// playwright.sandbox.config.ts, against a look instance. One test per name and size, titled
// "<name> at <size>" and tagged @<size>. Every threshold is read from C9 (scenarios/ui-quality/thresholds.yaml)
// through inputs.ts; the design's own sizes (the 9rem leaf column, 10rem and 11rem thumbnails, mono
// 0.8rem route line) are the addendum's layout values, read in rem of the page's root font size.
//
// Two sets: the worst-case set of the view's C1 entry (five members: desktop, half-window, tablet with two
// same-route states, mobile, narrow), and the seed's three-member compare set (ui/e2e/fixtures/compare-set.ts:
// desktop, tablet, mobile; on /b tablet has two same-route states and mobile none; on /c mobile has no
// screenshot). Page paths come from the seed index.
//
// Not asserted here: the chooser button's visible text "Pick 1 of n" and its name "Pick 1 of n same-route
// states in <viewport size>" (viewport-compare.phone.chooser-fits, first half). The button's text is
// ViewportSwitcher.tsx's, which this story may not edit; that test is a listed fixme until the component
// takes the change asked for in the story report. The fit itself (full width, 44px, wraps, no clipping,
// options full width and 44px, the pick URL) is asserted.
import fs from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { CMP_SET_ID, cmpSnapshot, DA, DB, DC, MC, TB2 } from "../fixtures/compare-set";
import { readSandboxState, seedIndexPath } from "../sandbox-state";
import { loadBrowserInputs, thresholdValue } from "./inputs";

const state = readSandboxState();
const inputs = loadBrowserInputs(seedIndexPath(state));
const num = (name: string) => thresholdValue(inputs.thresholds, name) as number;
const MIN = num("target_min_px");
const STICKY = inputs.thresholds.sticky_max_fraction as Record<string, number>;
/** One layout unit of tolerance (1/64 px), as the geometry probe uses; 1px where a box is rounded. */
const EPS = 1 / 64;

type Size = "phone" | "tablet";

/** The path of a viewport-compare page state of the worst-case seed (C1, C16). */
function pathOf(pageState: string): string {
  const v = inputs.views.find((x) => x.id === "viewport-compare");
  const ps = v?.page_states?.find((p) => p.name === pageState);
  if (!ps) throw new Error(`the seed index has no viewport-compare.${pageState}`);
  return ps.path;
}
const LOADED = pathOf("loaded");
/** The three-member compare set of the seed (the default seed's viewport-compare.loaded). */
const index = JSON.parse(fs.readFileSync(seedIndexPath(state), "utf8")) as { sets: Record<string, Record<string, { params: Record<string, string> }>> };
const three = index.sets.default?.["viewport-compare.loaded"]?.params;
if (!three || three.setId !== CMP_SET_ID) throw new Error("the seed index has no three-member compare set (default viewport-compare.loaded)");
const cmp = (st: string, extra = ""): string => `/sets/${CMP_SET_ID}/compare?snapshot=${cmpSnapshot("desktop")}&state=${st}&curves=none${extra}`;

async function open(page: Page, p: string): Promise<void> {
  const res = await page.goto(p, { waitUntil: "load", timeout: 90_000 });
  expect(res?.status(), p).toBe(200);
  await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
}

function assertion(name: string, sizes: readonly Size[], body: (page: Page, size: Size) => Promise<void>): void {
  for (const size of sizes) {
    test(`${name} at ${size}`, { tag: `@${size}` }, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== size, `${size} runs in the ${size} project`);
      await body(page, size);
    });
  }
}

interface Box { x: number; y: number; w: number; h: number; right: number; bottom: number }
const boxOf = (l: Locator): Promise<Box> =>
  l.evaluate((e) => {
    const r = e.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom };
  });
const rem = (page: Page): Promise<number> => page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));

/** The members whose header is rendered (display not none), in order. */
const visibleMembers = (page: Page): Promise<string[]> =>
  page.locator("thead th[data-member]").evaluateAll((els) =>
    els.filter((e) => e.getClientRects().length > 0).map((e) => e.getAttribute("data-member") ?? ""));
const sideways = (page: Page) => page.evaluate(() => {
  const r = document.querySelector(".compare-scroll") as HTMLElement;
  return { region: r.scrollWidth - r.clientWidth, page: document.documentElement.scrollWidth - document.documentElement.clientWidth };
});
async function expectNoSideways(page: Page): Promise<void> {
  const s = await sideways(page);
  expect(s.region, ".compare-scroll scrollWidth - clientWidth").toBeLessThanOrEqual(1);
  expect(s.page, "page scrollWidth - clientWidth").toBeLessThanOrEqual(1);
}
/** The elements inside the table that are sticky to a side (a sticky column); a sticky header row has neither. */
const stickySideways = (page: Page) => page.locator(".compare-table").evaluate((t) =>
  [t, ...t.querySelectorAll("*")].filter((e) => {
    const cs = getComputedStyle(e);
    return cs.position === "sticky" && (cs.left !== "auto" || cs.right !== "auto") && e.getClientRects().length > 0;
  }).map((e) => e.tagName.toLowerCase()));
const shot = (page: Page, member: string): Locator => page.locator(`tr.compare-shots td[data-member="${member}"]`);
async function expectTargets(l: Locator, what: string): Promise<void> {
  const n = await l.count();
  expect(n, `${what} renders`).toBeGreaterThan(0);
  for (let i = 0; i < n; i++) expect((await boxOf(l.nth(i))).h, `${what} ${i} height`).toBeGreaterThanOrEqual(MIN - EPS);
}
/** Text cut off inside an element that hides its overflow, or an element wider than its parent cell. */
const clipped = (l: Locator) => l.evaluate((e) => {
  const he = e as HTMLElement;
  const cell = he.closest("td, th") as HTMLElement | null;
  const r = he.getBoundingClientRect();
  const c = cell?.getBoundingClientRect();
  return { overX: he.scrollWidth - he.clientWidth, outside: c ? Math.max(0, r.right - c.right, c.left - r.left) : 0 };
});

// ---------- phone: members, the show parameter and the chooser ----------

assertion("viewport-compare.phone.three-members", ["phone"], async (page) => {
  await open(page, LOADED);
  await expect(page.locator("thead th[data-member]")).toHaveCount(5);
  expect(await visibleMembers(page)).toEqual(["desktop", "half-window", "tablet"]);
  await expectNoSideways(page);
  // Three members of three: all show, and there is no member chooser.
  await open(page, cmp(DA));
  expect(await visibleMembers(page)).toEqual(["desktop", "tablet", "mobile"]);
  await expect(page.locator(".member-chooser")).toHaveCount(0);
  await expectNoSideways(page);
});

assertion("viewport-compare.phone.show-param", ["phone"], async (page) => {
  await open(page, `${LOADED}&show=0,3,4`);
  expect(await visibleMembers(page)).toEqual(["desktop", "mobile", "narrow"]);
  // The choice is in the URL: a reload of the shared URL shows the same members, and the page's own links keep it.
  await page.reload();
  expect(await visibleMembers(page)).toEqual(["desktop", "mobile", "narrow"]);
  const pick = await shot(page, "tablet").locator(".switcher-options a").first().getAttribute("href");
  expect(pick).toMatch(/[?&]show=0%2C3%2C4(&|$)/);
  await expect(page.locator('.view-form input[name="show"]')).toHaveValue("0,3,4");
  // Order in the URL does not matter: the members show in set order.
  await open(page, `${LOADED}&show=4,0,3`);
  expect(await visibleMembers(page)).toEqual(["desktop", "mobile", "narrow"]);
  // Invalid, empty or longer values fall back to the default and are never echoed.
  const hostile = 'x"><b data-echo>1</b>';
  for (const bad of ["", "0,0", "5", "-1", "0,1,2,3", "1;2", "01", encodeURIComponent(hostile)]) {
    await open(page, `${LOADED}&show=${bad}`);
    expect(await visibleMembers(page), `show=${bad}`).toEqual(["desktop", "half-window", "tablet"]);
    await expect(page.locator('input[name="show"][type="hidden"]'), `show=${bad}`).toHaveCount(0);
  }
  // Next's own route payload carries the URL percent-encoded; the page's markup never holds the value.
  expect(await page.content()).not.toContain("<b data-echo");
  await expect(page.locator("[data-echo]")).toHaveCount(0);
});

assertion("viewport-compare.phone.show-default", ["phone"], async (page) => {
  await open(page, LOADED);
  expect(await visibleMembers(page)).toEqual(["desktop", "half-window", "tablet"]);
  // From the narrow member's state (index 4), the origin replaces the third.
  const href = await shot(page, "narrow").locator("a.thumb").getAttribute("href");
  const m = href?.match(/^\/snapshots\/([^/]+)\/states\/([^/?]+)/);
  expect(m, "the narrow column links to its state").toBeTruthy();
  const setId = LOADED.match(/^\/sets\/([^/]+)\//)![1];
  await open(page, `/sets/${setId}/compare?snapshot=${m![1]}&state=${m![2]}`);
  await expect(page.locator('thead th[data-member="narrow"] [data-from-here]')).toHaveCount(1);
  expect(await visibleMembers(page)).toEqual(["desktop", "half-window", "narrow"]);
});

assertion("viewport-compare.phone.show-one-dom", ["phone"], async (page) => {
  await open(page, `${LOADED}&show=1,2,4`);
  const table = page.locator(".compare-table");
  await expect(table).toHaveAttribute("data-show", "m1 m2 m4");
  await expect(page.locator("table")).toHaveCount(1);
  // Every member is in the DOM, each cell marked with its member token; the hidden ones are not rendered.
  for (const [i, member] of ["desktop", "half-window", "tablet", "mobile", "narrow"].entries()) {
    await expect(page.locator(`thead th[data-member="${member}"]`)).toHaveAttribute("data-mi", `m${i}`);
    const cells = page.locator(`[data-mi="m${i}"]`);
    expect(await cells.count()).toBeGreaterThan(2);
    const shownCells = await cells.evaluateAll((els) => els.filter((e) => e.getClientRects().length > 0).length);
    expect(shownCells, `m${i}`).toBe([1, 2, 4].includes(i) ? await cells.count() : 0);
  }
});

assertion("viewport-compare.phone.member-chooser", ["phone"], async (page) => {
  await open(page, LOADED);
  const chooser = page.locator("details.member-chooser");
  await expect(chooser).toHaveCount(1);
  expect(await chooser.evaluate((d) => (d as HTMLDetailsElement).open)).toBe(false);
  const summary = chooser.locator("> summary");
  await expect(summary).toHaveText("Showing 3 of 5 · Change members");
  await expectTargets(summary, "the chooser's summary");
  // The chooser sits above the table.
  expect((await boxOf(summary)).bottom).toBeLessThanOrEqual((await boxOf(page.locator(".compare-table"))).y + EPS);
  await summary.click();
  const boxes = chooser.locator('input[type="checkbox"][name="show"]');
  await expect(boxes).toHaveCount(5);
  for (const label of ["desktop 1440×900", "half-window 720×900", "tablet 768×1024", "mobile 390×844", "narrow 320×640"]) {
    await expect(chooser.getByRole("checkbox", { name: label })).toBeVisible();
  }
  await expectTargets(chooser.locator(".member-option"), "a member row");
  await expect(chooser.locator("[data-member-note]")).toContainText("Pick up to 3");
  // Pick desktop, mobile and narrow.
  await chooser.getByRole("checkbox", { name: "half-window 720×900" }).uncheck();
  await chooser.getByRole("checkbox", { name: "tablet 768×1024" }).uncheck();
  await chooser.getByRole("checkbox", { name: "mobile 390×844" }).check();
  await chooser.getByRole("checkbox", { name: "narrow 320×640" }).check();
  await Promise.all([page.waitForURL(/[?&]show=/), chooser.getByRole("button", { name: "Show" }).click()]);
  expect(await visibleMembers(page)).toEqual(["desktop", "mobile", "narrow"]);
  // More than three ticked: the first three in set order, and the note says so.
  await page.locator("details.member-chooser > summary").click();
  await page.getByRole("checkbox", { name: "tablet 768×1024" }).check();
  await Promise.all([page.waitForURL(/show=2/), page.getByRole("button", { name: "Show" }).click()]);
  expect(await visibleMembers(page)).toEqual(["desktop", "tablet", "mobile"]);
  await page.locator("details.member-chooser > summary").click();
  await expect(page.locator("[data-member-note]")).toContainText("4 were ticked: the first 3 in set order show.");
});

// ---------- phone: rows, headers, thumbnails ----------

assertion("viewport-compare.phone.leaf-row", ["phone"], async (page) => {
  for (const url of [LOADED, cmp(DA)]) {
    await open(page, url);
    const row = page.locator('tr[data-leaf="items.controls"]');
    const th = await boxOf(row.locator('th[scope="row"]'));
    const table = await boxOf(page.locator(".compare-table"));
    expect(th.w, "the leaf name's row is full width").toBeGreaterThanOrEqual(table.w - 4);
    await expect(row.locator('th[scope="row"]')).toContainText("controls");
    await expect(row.locator('th[scope="row"] [data-tag]')).toHaveText(/relative|score/);
    const tds = await row.locator("td").evaluateAll((els) =>
      els.filter((e) => e.getClientRects().length > 0).map((e) => {
        const r = e.getBoundingClientRect();
        return { x: r.x, y: r.y, w: r.width };
      }));
    expect(tds).toHaveLength(3);
    for (const td of tds) {
      expect(td.y, "values sit below the name").toBeGreaterThanOrEqual(th.bottom - EPS);
      expect(Math.abs(td.y - tds[0].y), "one row of values").toBeLessThan(1);
      expect(Math.abs(td.w - tds[0].w), "equal columns").toBeLessThan(1);
    }
  }
  // Each value is still a cell of the table, under its row header, for assistive technology.
  await expect(page.locator(".compare-table")).toMatchAriaSnapshot(`
    - table:
      - rowgroup:
        - row:
          - columnheader "Leaf"
          - columnheader /^desktop/
          - columnheader /^tablet/
          - columnheader /^mobile/
  `);
  await expect(page.locator('tr[data-leaf="items.controls"]')).toMatchAriaSnapshot(`
    - row:
      - rowheader /^controls/
      - cell /^\\d+ controls?/
      - cell /^\\d+ controls?/
      - cell /^\\d+ controls?/
  `);
});

assertion("viewport-compare.phone.short-headers", ["phone"], async (page) => {
  await open(page, LOADED);
  for (const member of ["desktop", "half-window", "tablet"]) {
    const th = page.locator(`thead th[data-member="${member}"]`);
    const firstLine = await th.locator(".compare-member").innerText();
    expect(firstLine.trim().toLowerCase()).toBe(member);
    await expect(th.locator(".compare-member-size")).toBeHidden();
  }
  // "from here" sits on the second line, under the name.
  const name = await boxOf(page.locator('thead th[data-member="desktop"] .compare-member'));
  const tag = await boxOf(page.locator('thead th[data-member="desktop"] [data-from-here]'));
  expect(tag.y).toBeGreaterThanOrEqual(name.bottom - EPS);
  // The size moved into the Screen row's caption.
  await expect(shot(page, "desktop").locator(".compare-caption-size")).toBeVisible();
  await expect(shot(page, "desktop").locator(".compare-caption")).toContainText("1440×900");
  // Sticky to the top: scrolled into the table, the header row stays at the top of the window.
  const thead = page.locator(".compare-table thead");
  expect(await thead.evaluate((e) => getComputedStyle(e).position)).toBe("sticky");
  const tableTop = (await boxOf(page.locator(".compare-table"))).y;
  await page.evaluate((y) => window.scrollTo(0, y), tableTop + 600);
  const after = await boxOf(thead);
  expect(Math.abs(after.y), "the header row at the top after scrolling").toBeLessThan(1);
});

assertion("viewport-compare.phone.no-sticky-column", ["phone"], async (page) => {
  expect(STICKY.phone).toBe(0);
  for (const url of [LOADED, cmp(DB)]) {
    await open(page, url);
    expect(await stickySideways(page), url).toEqual([]);
    expect(await page.locator('.compare-table th[scope="row"]').first().evaluate((e) => getComputedStyle(e).position)).toBe("static");
  }
});

assertion("viewport-compare.phone.thumb-row", ["phone"], async (page) => {
  await open(page, LOADED);
  const r = await rem(page);
  const tops: number[] = [];
  for (const [member, w, h] of [["desktop", 1440, 900], ["half-window", 720, 900]] as const) {
    const td = shot(page, member);
    const spacer = await boxOf(td.locator(".thumb-spacer"));
    const cell = await boxOf(td);
    expect(spacer.w, `${member} within its column`).toBeLessThanOrEqual(cell.w + EPS);
    expect(spacer.h, `${member} at most 10rem tall`).toBeLessThanOrEqual(10 * r + 1);
    expect(Math.abs(spacer.w / spacer.h - w / h), `${member} aspect`).toBeLessThan(0.03);
    await expect(td.locator("a.thumb")).toHaveAttribute("href", /^\/snapshots\/[^/]+\/states\/[0-9a-f]{16}/);
    const cap = await clipped(td.locator(".compare-caption"));
    expect(cap.overX, `${member} caption wraps`).toBeLessThanOrEqual(1);
    tops.push(spacer.y);
  }
  expect(Math.abs(tops[0] - tops[1]), "one row of thumbnails").toBeLessThan(1);
  // A state with no screenshot still says so (t-032), on the three-member set.
  await open(page, cmp(DC));
  const mobile = shot(page, "mobile");
  await expect(mobile).toHaveAttribute("data-state-id", MC);
  await expect(mobile.locator("[data-thumb-missing]")).toHaveText("No screenshot for this state.");
  await expect(mobile.locator("[data-thumb-missing]")).toBeVisible();
});

assertion("viewport-compare.phone.chooser-fits", ["phone"], async (page) => {
  for (const url of [LOADED, cmp(DB)]) {
    await open(page, url);
    const td = shot(page, "tablet");
    await expect(td).toHaveAttribute("data-column", "several");
    const button = td.locator("button.switcher-button");
    const b = await boxOf(button);
    const shotBox = await boxOf(td.locator(".compare-shot"));
    expect(b.h).toBeGreaterThanOrEqual(MIN - EPS);
    expect(Math.abs(b.w - shotBox.w), "the button is the column's width").toBeLessThan(1);
    expect(await clipped(button)).toEqual({ overX: 0, outside: 0 });
    await button.click();
    const options = td.locator(".switcher-options a");
    await expect(options).toHaveCount(2);
    const list = await boxOf(td.locator(".switcher-options"));
    for (let i = 0; i < 2; i++) {
      const o = await boxOf(options.nth(i));
      expect(o.h, `option ${i} height`).toBeGreaterThanOrEqual(MIN - EPS);
      expect(o.right, `option ${i} inside its list`).toBeLessThanOrEqual(list.right + EPS);
      expect(o.w, `option ${i} full width`).toBeGreaterThanOrEqual(list.w - 2 * 0.25 * (await rem(page)) - 2 - 1);
      expect((await clipped(options.nth(i))).overX, `option ${i} wraps`).toBeLessThanOrEqual(1);
    }
  }
  // Picking still writes pick.<snapshotId>=<stateId>.
  await Promise.all([page.waitForURL(new RegExp(`[?&]pick\\.${cmpSnapshot("tablet")}=${TB2}(&|$)`)), shot(page, "tablet").locator(`a[data-match="${TB2}"]`).click()]);
  await expect(shot(page, "tablet")).toHaveAttribute("data-state-id", TB2);
});

test.fixme("viewport-compare.phone.chooser-fits (visible text \"Pick 1 of n\") at phone", { tag: "@phone" }, async () => {
  // Needs ViewportSwitcher.tsx to render "Pick 1 of n" with the name "Pick 1 of n same-route states in
  // <viewport size>" (asked for in the story report); this story may not edit the component.
});

assertion("viewport-compare.phone.no-match-fits", ["phone"], async (page) => {
  await open(page, cmp(DB));
  const td = shot(page, "mobile");
  await expect(td).toHaveAttribute("data-column", "no-match");
  const text = td.locator(".switcher-text");
  await expect(text).toHaveText("no same-route state in mobile");
  await expect(text.locator("svg")).toHaveCount(1);
  expect(await clipped(text)).toEqual({ overX: 0, outside: 0 });
  // The values below read "—".
  const dashes = page.locator('tr[data-leaf] td[data-member="mobile"]');
  expect(await dashes.count()).toBeGreaterThan(0);
  await expect(page.locator('tr[data-leaf] td[data-member="mobile"]:not([data-empty])')).toHaveCount(0);
  await expect(dashes.first()).toContainText("—");
});

assertion("viewport-compare.all.legend-in-bar", ["phone", "tablet"], async (page, size) => {
  await open(page, LOADED);
  const bar = page.locator("section.context-bar");
  const legend = bar.locator(".compare-legend");
  await expect(legend).toHaveCount(1);
  expect(await legend.evaluate((e) => e.closest(".view-options") === null)).toBe(true);
  expect(await bar.locator("details.view-options").evaluate((d, l) => !!(d.compareDocumentPosition(l!) & Node.DOCUMENT_POSITION_FOLLOWING), await legend.elementHandle())).toBe(true);
  if (size === "phone") expect(await bar.locator("details.view-options").evaluate((d) => (d as HTMLDetailsElement).open)).toBe(false);
  await expect(legend.locator(".scale-legend-title")).toHaveText("relative within each viewport");
  await expect(legend.locator(".compare-note")).toBeVisible();
  await expect(legend.locator(".compare-note")).toContainText("No deltas and no cross-viewport colour scale");
  // Above the table, and no value shows a difference between members.
  expect((await boxOf(legend)).bottom).toBeLessThanOrEqual((await boxOf(page.locator(".compare-table"))).y);
  expect(await page.locator(".compare-table td").allInnerTexts()).not.toContainEqual(expect.stringMatching(/^[+−-]\d|Δ|delta/i));
});

assertion("viewport-compare.phone.h1-route-line", ["phone"], async (page) => {
  await open(page, LOADED);
  const h1 = page.locator("h1");
  await expect(h1).toHaveText(/^Same route · \/reports$/);
  const route = h1.locator(".compare-route");
  const cs = await route.evaluate((e) => {
    const s = getComputedStyle(e);
    return { display: s.display, family: s.fontFamily, size: parseFloat(s.fontSize), wrap: s.overflowWrap, transform: s.textTransform };
  });
  expect(cs.display).toBe("block");
  expect(cs.family).toBe(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--font-mono").trim()));
  expect(cs.size).toBeCloseTo(0.8 * (await rem(page)), 1);
  expect(cs.wrap).toBe("anywhere");
  expect(cs.transform).toBe("none");
  await expect(h1.locator(".compare-route-sep")).toHaveCSS("position", "absolute");
  // The route's line is under "Same route".
  const h = await boxOf(h1);
  const rt = await boxOf(route);
  expect(rt.y).toBeGreaterThan(h.y + 1);
});

assertion("viewport-compare.phone.first-data-on-first-screen", ["phone"], async (page) => {
  await open(page, LOADED);
  const vh = page.viewportSize()!.height;
  const top = await page.locator("tr.compare-shots").evaluate((e) => e.getBoundingClientRect().top + window.scrollY);
  expect(top, `the Screen row starts ${top}px down`).toBeLessThan(vh);
});

// ---------- phone: page states ----------

assertion("viewport-compare.phone.state-loaded", ["phone"], async (page) => {
  await open(page, LOADED);
  expect(await visibleMembers(page)).toEqual(["desktop", "half-window", "tablet"]);
  await expect(page.locator('tr[data-leaf] td[data-member="desktop"][data-raw]').first()).toBeVisible();
  await expectNoSideways(page);
});

assertion("viewport-compare.phone.state-not-measured", ["phone"], async (page) => {
  await open(page, pathOf("not-measured"));
  await expect(page.locator("thead [data-badge], thead .badge").filter({ hasText: /not measured/i }).first()).toBeVisible();
  await expect(page.locator("tr[data-leaf] td").filter({ hasText: /not measured/i }).first()).toBeVisible();
  await expectNoSideways(page);
});

assertion("viewport-compare.phone.state-stale", ["phone"], async (page) => {
  await open(page, pathOf("stale"));
  const th = page.locator("thead th[data-member]").filter({ hasText: /Re-measure needed/ }).first();
  await expect(th).toBeVisible();
  const name = await boxOf(th.locator(".compare-member"));
  const badge = await boxOf(th.getByText(/Re-measure needed/).first());
  expect(badge.y, "the badge on the header's second line").toBeGreaterThanOrEqual(name.bottom - EPS);
  await expectNoSideways(page);
});

assertion("viewport-compare.phone.state-several", ["phone"], async (page) => {
  await open(page, LOADED);
  const td = shot(page, "tablet");
  await expect(td).toHaveAttribute("data-column", "several");
  await expect(td.locator("button.switcher-button")).toBeVisible();
  await expect(td.locator(".compare-hint")).toHaveText(/^Pick one of the 2 same-route states to fill this column\.$/);
  expect((await clipped(td.locator(".compare-hint"))).overX).toBeLessThanOrEqual(1);
});

assertion("viewport-compare.phone.state-no-leaves", ["phone"], async (page) => {
  await open(page, `${LOADED}&cols=`);
  const empty = page.locator("[data-empty-cols]");
  await expect(empty).toHaveText("Choose columns to compare.");
  await expect(empty).toBeVisible();
  expect((await boxOf(empty)).y).toBeGreaterThan((await boxOf(page.locator(".compare-legend"))).bottom);
  await expectNoSideways(page);
});

// ---------- tablet (768) ----------

assertion("viewport-compare.tablet.three-visible", ["tablet"], async (page) => {
  for (const url of [LOADED, cmp(DA)]) {
    await open(page, url);
    const region = await boxOf(page.locator(".compare-scroll"));
    const heads = page.locator("thead th[data-member]");
    const shown = await heads.evaluateAll((els) => els.filter((e) => e.getClientRects().length > 0).map((e) => {
      const r = e.getBoundingClientRect();
      return { l: r.left, r: r.right, w: r.width };
    }));
    expect(shown, url).toHaveLength(3);
    for (const s of shown) {
      expect(s.r, "fully visible").toBeLessThanOrEqual(region.right + EPS);
      expect(s.l).toBeGreaterThanOrEqual(region.x - EPS);
      expect(Math.abs(s.w - shown[0].w), "equal columns").toBeLessThan(1);
    }
    await expectNoSideways(page);
    const leaf = await boxOf(page.locator(".compare-corner"));
    expect(Math.abs(leaf.w - 9 * (await rem(page))), "the leaf column is 9rem").toBeLessThan(1);
    // Nothing is sticky sideways, so the sticky column takes 0 of sticky_max_fraction.tablet.
    expect(await stickySideways(page)).toEqual([]);
    expect(0).toBeLessThanOrEqual(STICKY.tablet);
  }
});

assertion("viewport-compare.tablet.show-chooser", ["tablet"], async (page) => {
  await open(page, LOADED);
  await expect(page.locator("details.member-chooser > summary")).toHaveText("Showing 3 of 5 · Change members");
  await open(page, `${LOADED}&show=1,3,4`);
  expect(await visibleMembers(page)).toEqual(["half-window", "mobile", "narrow"]);
  await open(page, cmp(DA));
  await expect(page.locator("details.member-chooser")).toHaveCount(0);
});

assertion("viewport-compare.tablet.thumbs-11rem", ["tablet"], async (page) => {
  await open(page, LOADED);
  const r = await rem(page);
  for (const [member, size] of [["desktop", "1440×900"], ["half-window", "720×900"]] as const) {
    const spacer = await boxOf(shot(page, member).locator(".thumb-spacer"));
    expect(spacer.w, member).toBeLessThanOrEqual(11 * r + 1);
    expect(spacer.w, member).toBeLessThanOrEqual((await boxOf(shot(page, member))).w);
    await expect(page.locator(`thead th[data-member="${member}"] .compare-member`)).toHaveText(`${member} ${size}`);
    await expect(page.locator(`thead th[data-member="${member}"] .compare-member-size`)).toBeVisible();
  }
});

assertion("viewport-compare.tablet.no-sticky", ["tablet"], async (page) => {
  for (const url of [LOADED, cmp(DB)]) {
    await open(page, url);
    expect(await stickySideways(page), url).toEqual([]);
  }
});

assertion("viewport-compare.tablet.targets-44", ["tablet"], async (page) => {
  await open(page, cmp(DB));
  const td = shot(page, "tablet");
  await expectTargets(td.locator("button.switcher-button"), "the chooser button");
  await td.locator("button.switcher-button").click();
  await expectTargets(td.locator(".switcher-options a"), "a chooser option");
  await open(page, LOADED);
  await expectTargets(page.locator("details.member-chooser > summary"), "the member chooser");
  await page.locator("details.member-chooser > summary").click();
  await expectTargets(page.locator(".member-option"), "a member row");
  await expectTargets(page.locator('.member-form button[type="submit"]'), "Show");
});

assertion("viewport-compare.tablet.page-states", ["tablet"], async (page) => {
  for (const ps of ["loaded", "stale", "not-measured"]) {
    await open(page, pathOf(ps));
    expect((await visibleMembers(page)).length, ps).toBeLessThanOrEqual(3);
    await expectNoSideways(page);
    expect(await stickySideways(page), ps).toEqual([]);
  }
  await open(page, pathOf("stale"));
  await expect(page.locator("thead").getByText(/Re-measure needed/).first()).toBeVisible();
  await open(page, pathOf("not-measured"));
  await expect(page.locator("tr[data-leaf] td").filter({ hasText: /not measured/i }).first()).toBeVisible();
});
