// The Go to box (pass 1 graft 1, option B's Ctrl K in option C's header): navigation only. It opens from
// the header button or Ctrl K on any page, reads GET /api/goto on each open, filters the places that
// already exist by every typed word, and Enter opens the highlighted one. Nothing is written.
import fs from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import type { RunsSummary } from "./fixtures/make-runs";
import { RUNS_SUMMARY } from "./env";
import { axe, raw } from "./helpers";

test.describe.configure({ mode: "serial" });

const runs = (): RunsSummary => JSON.parse(fs.readFileSync(RUNS_SUMMARY, "utf8")) as RunsSummary;
const dialog = (page: Page) => page.getByRole("dialog", { name: "Go to" });
const field = (page: Page) => dialog(page).getByRole("textbox", { name: /^Go to: / });

/**
 * The box adds one history entry on open (pass 2: Back closes it); a close by Escape or Close takes it
 * back off. Wait for that before the next navigation, as a person's next click would come after it.
 */
async function closedAndPopped(page: Page): Promise<void> {
  await expect(dialog(page)).toBeHidden();
  await page.waitForFunction(() => !(window.history.state as { ariadneGoto?: boolean } | null)?.ariadneGoto);
}

async function openWithKeys(page: Page): Promise<void> {
  await page.keyboard.press("Control+k");
  await expect(dialog(page)).toBeVisible();
  await expect(field(page)).toBeFocused();
  // The places are read on open; the list shows when they are in.
  await expect(dialog(page).getByRole("list", { name: "Places" })).toBeVisible();
}

test("Ctrl K opens the box on any page, with the field focused and the pages and sets listed", async ({ page }) => {
  const { setA, setB } = runs();
  for (const url of ["/", "/sets", `/sets/${setA.id}`, "/progress"]) {
    await page.goto(url);
    await expect(dialog(page)).toBeHidden();
    await openWithKeys(page);
    await page.keyboard.press("Escape");
    await closedAndPopped(page);
  }
  await page.goto("/");
  await openWithKeys(page);
  const pages = dialog(page).getByRole("list", { name: "Pages" });
  expect(await pages.getByRole("link").evaluateAll((els) => els.map((e) => e.getAttribute("href")))).toEqual(["/", "/sets", "/progress"]);
  const sets = dialog(page).getByRole("list", { name: "Crawl sets" });
  expect(await sets.getByRole("link").evaluateAll((els) => els.map((e) => e.getAttribute("href")))).toEqual([`/sets/${setB.id}`, `/sets/${setA.id}`]);
  // The other groups wait for a word.
  await expect(dialog(page).getByRole("list", { name: "Members" })).toHaveCount(0);
  expect(await axe(page)).toEqual([]);
});

test("the header button opens it too; Escape closes it and focus goes back to the button", async ({ page }) => {
  await page.goto("/sets");
  const opener = page.getByRole("banner").getByRole("button", { name: "Go to…" });
  await expect(opener).toHaveAttribute("aria-keyshortcuts", "Control+K Meta+K");
  await opener.focus();
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toBeVisible();
  await expect(field(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeHidden();
  await expect(opener).toBeFocused();
});

test("the visible Close button closes the box, takes its history entry off and gives focus back to the opener", async ({ page }) => {
  await page.goto("/sets");
  const length = await page.evaluate(() => window.history.length);
  const opener = page.getByRole("banner").getByRole("button", { name: "Go to…" });
  await opener.click();
  await expect(dialog(page)).toBeVisible();
  const close = dialog(page).getByRole("button", { name: "Close" });
  await expect(close).toBeVisible();
  await close.click();
  await closedAndPopped(page);
  await expect(opener).toBeFocused();
  await expect(page).toHaveURL(/\/sets$/);
  // The entry it added is the one Back would have taken: going back now leaves the page as before.
  expect(await page.evaluate(() => window.history.length)).toBe(length + 1);
});

test("on a phone, Back closes the box and stays on the page; Back after a place returns to the page, not the box", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  try {
    const page = await context.newPage();
    const { setB } = runs();
    await page.goto("/");
    await page.goto("/sets");
    await page.getByRole("banner").getByRole("button", { name: "Go to" }).click();
    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page).getByRole("button", { name: "Close" })).toBeVisible();
    await page.goBack();
    await expect(dialog(page)).toBeHidden();
    await expect(page).toHaveURL(/\/sets$/);
    // A place chosen from the box replaces the box's entry: Back from it lands on /sets, closed.
    await page.getByRole("banner").getByRole("button", { name: "Go to" }).click();
    await field(page).fill("fixture signed-out");
    await dialog(page).locator(`a[data-goto][href="/sets/${setB.id}"]`).click();
    await expect(page).toHaveURL(new RegExp(`/sets/${setB.id}$`));
    await page.goBack();
    await expect(page).toHaveURL(/\/sets$/);
    await expect(dialog(page)).toBeHidden();
    await page.goBack();
    await expect(page).toHaveURL(/\/$/);
  } finally {
    await context.close();
  }
});

test("typed words filter every group; Enter opens the highlighted place", async ({ page }) => {
  const { setA, setB } = runs();
  await page.goto("/");
  await openWithKeys(page);
  await page.keyboard.type("tablet states");
  const members = dialog(page).getByRole("list", { name: "Members" });
  await expect(members.getByRole("link")).toHaveCount(1);
  await expect(members.getByRole("link")).toHaveAttribute("href", `/snapshots/${setA.members.tablet}/states`);
  await expect(dialog(page).getByRole("list", { name: "Pages" })).toHaveCount(0);

  await field(page).fill("fixture signed-out");
  const first = dialog(page).locator("a[data-goto]").first();
  await expect(first).toHaveAttribute("href", `/sets/${setB.id}`);
  await expect(first).toHaveAttribute("data-active", "");
  await expect(first).toHaveAccessibleName(/^fixture · signed-out \d{4}-\d\d-\d\d \d\d:\d\d UTC · 2 viewports$/);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/sets/${setB.id}$`));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("fixture · signed-out");
});

test("the arrow keys walk the places; typing on a place goes on typing in the field", async ({ page }) => {
  await page.goto("/");
  await openWithKeys(page);
  const links = dialog(page).locator("a[data-goto]");
  await page.keyboard.press("ArrowDown");
  await expect(links.nth(0)).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(links.nth(1)).toBeFocused();
  await expect(links.nth(1)).toHaveAttribute("data-active", "");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await expect(field(page)).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.type("j");
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveValue("j");
});

test("a word nothing matches says so, and Enter does nothing", async ({ page }) => {
  await page.goto("/sets");
  await openWithKeys(page);
  await page.keyboard.type("zzqq");
  await expect(dialog(page).getByRole("status")).toHaveText("Nothing matches “zzqq”.");
  await expect(dialog(page).locator("a[data-goto]")).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/sets$/);
  await expect(dialog(page)).toBeVisible();
});

test("GET /api/goto lists only pages that exist, ids encoded, never a filesystem path; it takes no write", async () => {
  const { setA } = runs();
  const res = await raw({ path: "/api/goto" });
  expect(res.status).toBe(200);
  expect(res.headers["cache-control"]).toContain("no-store");
  const body = JSON.parse(res.body) as { entries: { group: string; label: string; detail: string; href: string }[] };
  for (const e of body.entries) {
    expect(e.href, e.label).toMatch(/^\/(sets|snapshots|graph|targets|jobs|progress)?[\w%./-]*$/);
    expect(e.href).not.toContain("..");
  }
  expect(body.entries.some((e) => e.href === `/sets/${setA.id}/flows`)).toBe(true);
  expect(res.body).not.toContain("/pantheon/");
  expect((await raw({ method: "POST", path: "/api/goto", body: "{}" })).status).toBeGreaterThanOrEqual(400);
});
