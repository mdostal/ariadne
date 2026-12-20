// Pass 3 of the own-UI redesign (option B "Bottom bar + sheets", with C's labelled header at narrow widths):
//   - the bottom bar in the T3 split pane (421-760 px), and its one-row variant in a short pane;
//   - the labelled top header at 420 px and narrower (390 phone, 360 = a 720 pane at 200 % zoom), never
//     icon-only navigation;
//   - the sheet: a row opens it (a hash and a history entry), Close, Esc and Back close it, focus goes to
//     its heading and returns to the row, a hash in the URL opens it on load, and at 1100 px and wider it
//     is docked beside the list (a region, no hash needed);
//   - the section tabs: one scrolling row, never two rows and never a page wider than the window.
import fs from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import type { RunsSummary } from "./fixtures/make-runs";
import { RUNS_SUMMARY } from "./env";

const runs = (): RunsSummary => JSON.parse(fs.readFileSync(RUNS_SUMMARY, "utf8")) as RunsSummary;

const nav = (page: Page) => page.getByRole("navigation", { name: "Primary" });
const tabs = (page: Page) => nav(page).getByRole("link");

async function noHorizontalOverflow(page: Page): Promise<void> {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(over, "page wider than the window").toBeLessThanOrEqual(0);
}

test.describe("the shell by width", () => {
  test("421-760 px: the primary nav is a bottom bar, icon over word, every tab at least 44 px", async ({ page }) => {
    await page.setViewportSize({ width: 720, height: 900 });
    await page.goto("/sets");
    const bar = nav(page);
    await expect(bar).toHaveCSS("position", "fixed");
    const box = (await bar.boundingBox())!;
    expect(Math.round(box.y + box.height)).toBe(900);
    expect(box.width).toBe(720);
    await expect(tabs(page)).toHaveCount(3);
    for (const name of ["Inbox", "Sets", "Jobs"]) {
      const tab = tabs(page).filter({ hasText: name });
      await expect(tab.locator(".tab-word")).toBeVisible();
      await expect(tab.locator("svg")).toBeVisible();
      const t = (await tab.boundingBox())!;
      expect(t.height).toBeGreaterThanOrEqual(44);
      // Icon over word.
      const icon = (await tab.locator("svg").boundingBox())!;
      const word = (await tab.locator(".tab-word").boundingBox())!;
      expect(icon.y + icon.height).toBeLessThanOrEqual(word.y + 1);
    }
    await expect(tabs(page).filter({ hasText: "Sets" })).toHaveAttribute("aria-current", "page");
    // The page's last line is not hidden under the bar.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const foot = (await page.locator(".shell-foot").boundingBox())!;
    expect(foot.y + foot.height).toBeLessThanOrEqual(box.y + 1);
    await noHorizontalOverflow(page);
  });

  test("a short split pane (720 x 450): the bar is one 44 px row with the word beside the icon", async ({ page }) => {
    await page.setViewportSize({ width: 720, height: 450 });
    await page.goto("/");
    for (const name of ["Inbox", "Sets", "Jobs"]) {
      const tab = tabs(page).filter({ hasText: name });
      await expect(tab.locator(".tab-word")).toBeVisible();
      const t = (await tab.boundingBox())!;
      expect(t.height).toBeGreaterThanOrEqual(44);
      expect(t.height).toBeLessThan(56);
      const icon = (await tab.locator("svg").boundingBox())!;
      const word = (await tab.locator(".tab-word").boundingBox())!;
      expect(icon.x + icon.width).toBeLessThanOrEqual(word.x + 1);
    }
  });

  for (const width of [390, 360]) {
    test(`${width} px: C's labelled header holds the tabs as words; no bottom bar, no icon-only navigation`, async ({ page }) => {
      await page.setViewportSize({ width, height: width === 360 ? 450 : 844 });
      await page.goto("/");
      const bar = nav(page);
      await expect(bar).not.toHaveCSS("position", "fixed");
      // The nav sits in the header, beside the brand and Go to.
      await expect(page.locator("header.topbar").getByRole("navigation", { name: "Primary" })).toBeVisible();
      const header = (await page.locator("header.topbar").boundingBox())!;
      for (const name of ["Inbox", "Sets", "Jobs"]) {
        const tab = tabs(page).filter({ hasText: name });
        await expect(tab.locator(".tab-word")).toBeVisible();
        const t = (await tab.boundingBox())!;
        expect(t.height).toBeGreaterThanOrEqual(44);
        expect(t.y).toBeGreaterThanOrEqual(header.y - 1);
        expect(t.y + t.height).toBeLessThanOrEqual(header.y + header.height + 1);
      }
      // Go to collapses to its icon by width (it keeps its name), so the header fits.
      const goto = page.locator(".goto-open");
      await expect(goto).toHaveAccessibleName(/Go to/);
      expect((await goto.boundingBox())!.width).toBeGreaterThanOrEqual(44);
      await noHorizontalOverflow(page);
    });
  }
});

test.describe("sheets", () => {
  test("at 720 a row opens a modal sheet: hash, focus on its heading; Esc closes and focus returns to the row", async ({ page }) => {
    await page.setViewportSize({ width: 720, height: 900 });
    await page.goto("/sets");
    const row = page.locator('a[data-sheet-link="target"]').first();
    const key = (await row.getAttribute("data-sheet-key"))!;
    const sheet = page.locator('[data-sheet="target"]');
    await row.click();
    await expect(sheet).toHaveAttribute("role", "dialog");
    await expect(sheet).toHaveAttribute("aria-modal", "true");
    await expect(sheet).toHaveAttribute("data-sheet-key", key);
    await expect.poll(() => decodeURIComponent(new URL(page.url()).hash)).toBe(`#target-${key}`);
    await expect(sheet.locator(".sheet-title")).toBeFocused();
    // The page behind is inert while the sheet is open.
    expect(await page.locator("header.topbar").evaluate((el) => el.closest("[inert]") !== null || el.hasAttribute("inert"))).toBe(true);
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(page).not.toHaveURL(/#/);
    await expect(row).toBeFocused();
    expect(await page.locator("header.topbar").evaluate((el) => el.closest("[inert]") !== null)).toBe(false);
  });

  test("Back closes the sheet a row opened, and Close does too", async ({ page }) => {
    await page.setViewportSize({ width: 720, height: 900 });
    await page.goto("/sets");
    const row = page.locator('a[data-sheet-link="target"]').first();
    const sheet = page.locator('[data-sheet="target"]');
    await row.click();
    await expect(sheet).toHaveAttribute("role", "dialog");
    await page.goBack();
    await expect(sheet).toBeHidden();
    await expect(page).toHaveURL(/\/sets$/);
    await row.click();
    await expect(sheet).toHaveAttribute("role", "dialog");
    await sheet.locator("[data-sheet-close]").click();
    await expect(sheet).toBeHidden();
    await expect(row).toBeFocused();
    // Closing went back over the entry the row pushed: one more Back leaves /sets' history, not a sheet.
    await expect(page).toHaveURL(/\/sets$/);
  });

  test("a sheet hash in the URL opens that sheet on load; at 390 it fills the screen", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/sets");
    const row = page.locator('a[data-sheet-link="target"]').first();
    const key = (await row.getAttribute("data-sheet-key"))!;
    await page.goto(`/sets#target-${encodeURIComponent(key)}`);
    const sheet = page.locator('[data-sheet="target"]');
    await expect(sheet).toHaveAttribute("role", "dialog");
    await expect(sheet).toHaveAttribute("data-sheet-key", key);
    const box = (await sheet.locator(".sheet-in").boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(389);
    await expect(sheet.locator("[data-sheet-close]")).toBeVisible();
    expect((await sheet.locator("[data-sheet-close]").boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await noHorizontalOverflow(page);
    // Opened from the URL (no entry pushed): Close drops the hash and stays on the page.
    await sheet.locator("[data-sheet-close]").click();
    await expect(sheet).toBeHidden();
    await expect(page).toHaveURL(/\/sets$/);
  });

  test("at 1280 the sheet is docked beside the list: a region showing the first row until one is chosen", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/sets");
    const sheet = page.locator('[data-sheet="target"]');
    const first = page.locator('a[data-sheet-link="target"]').first();
    await expect(sheet).toHaveAttribute("role", "region");
    await expect(sheet).toHaveAttribute("data-sheet-key", (await first.getAttribute("data-sheet-key"))!);
    await expect(first).toHaveAttribute("aria-current", "true");
    await expect(sheet.locator("[data-sheet-close]")).toHaveCount(0);
    const list = (await page.locator(".md > .list").first().boundingBox())!;
    const dock = (await sheet.boundingBox())!;
    expect(dock.x).toBeGreaterThanOrEqual(list.x + list.width - 1);
    const rows = page.locator('a[data-sheet-link="target"]');
    if ((await rows.count()) > 1) {
      const second = rows.nth(1);
      await second.click();
      await expect(sheet).toHaveAttribute("data-sheet-key", (await second.getAttribute("data-sheet-key"))!);
      await expect(second).toHaveAttribute("aria-current", "true");
      await expect(first).not.toHaveAttribute("aria-current", "true");
    }
  });
});

test.describe("section tabs", () => {
  for (const width of [390, 360]) {
    test(`${width} px: the set's sections wrap (at most two rows), every tab whole on screen; the page never scrolls sideways`, async ({ page }) => {
      // integration-fixes-2 (mobile addendum 1.6): pass 3's one scrolling row cut its last tab off at the
      // window's edge; the tabs wrap instead.
      await page.setViewportSize({ width, height: 844 });
      const { setA } = runs();
      await page.goto(`/sets/${setA.id}/flows`);
      const list = page.getByRole("navigation", { name: "Set sections" }).locator("ul");
      const boxes = await list.locator("li a").evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { top: Math.round(r.top), right: r.right }; }));
      expect(boxes.length).toBeGreaterThan(2);
      expect(new Set(boxes.map((b) => b.top)).size, "at most two rows").toBeLessThanOrEqual(2);
      for (const b of boxes) expect(b.right, "a tab cut at the window's edge").toBeLessThanOrEqual(width + 1);
      await expect(list).toHaveCSS("flex-wrap", "wrap");
      expect(await list.evaluate((u) => u.scrollWidth - u.clientWidth), "the row does not scroll sideways").toBe(0);
      await noHorizontalOverflow(page);
    });
  }
});

test.describe("colour scheme switch", () => {
  // integration-fixes-1 (progress.spec.ts axe in dark): the rows and outline buttons fade their colours
  // on hover (motion.css), and a light/dark switch used to fade them too, leaving text in an in-between
  // colour of too little contrast for up to 240 ms. SchemeChange marks the root for a moment and every
  // transition is off under it, so the switch lands at once.
  test("a switch to dark and back leaves no colour fade running", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/sets");
    await page.waitForLoadState("networkidle");
    await expect(page.locator(".row").first()).toBeVisible();
    // The rows fade on hover with a real pointer: the transition the switch must not run.
    expect(await page.locator(".row").first().evaluate((e) => getComputedStyle(e).transitionProperty)).toContain("background-color");
    for (const colorScheme of ["dark", "light"] as const) {
      await page.emulateMedia({ colorScheme });
      await page.waitForFunction(() => document.documentElement.hasAttribute("data-scheme-change"));
      const running = await page.evaluate(() => document.getAnimations().filter((a) => a instanceof CSSTransition).map((a) => (a as CSSTransition).transitionProperty));
      expect(running, `${colorScheme}: transitions running after the switch`).toEqual([]);
      // The hold ends and hover motion is back.
      await page.waitForFunction(() => !document.documentElement.hasAttribute("data-scheme-change"));
      expect(await page.locator(".row").first().evaluate((e) => getComputedStyle(e).transitionProperty)).toContain("background-color");
    }
  });
});
