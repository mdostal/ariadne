// The Sets tab's filter and its per-target rows (pass 1 grafts 4 and 5: option A's target/role filter;
// pass 3, option B: one row per target, whose sheet lists every set of it, replacing pass 1's "earlier
// sets" fold). Both fixture sets are target "fixture", role signed-out: set B, the newest, is the
// target's row and set A is listed under it in the target's sheet. The filter only hides rows on the
// page; it reads and writes nothing. The rows' content is crawl-sets.spec.ts's.
import fs from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import type { RunsSummary } from "./fixtures/make-runs";
import { RUNS_SUMMARY } from "./env";
import { axe } from "./helpers";

const runs = (): RunsSummary => JSON.parse(fs.readFileSync(RUNS_SUMMARY, "utf8")) as RunsSummary;
const filter = (page: Page) => page.getByRole("searchbox", { name: "Filter by target or role" });
const status = (page: Page) => page.locator("[data-filter-status]");

test("one row per target, its newest set first; the target's sheet lists every set of it, opened from the keyboard", async ({ page }) => {
  const { setA, setB } = runs();
  await page.goto("/sets");
  const list = page.getByRole("list", { name: "Crawl sets by target, newest first" });
  const row = list.locator(':scope > li.target-row[data-target="fixture"]');
  await expect(row).toHaveCount(1);
  await expect(row).toHaveAttribute("data-latest-set-id", setB.id);
  await expect(row.locator(".row-sub")).toContainText("1 earlier");
  await expect(row.locator("a[data-open-set]")).toHaveAttribute("href", `/sets/${setB.id}`);
  // The older set is not a row of the list; it is in the target's sheet.
  await expect(list.locator(`li.set-row[data-set-id="${setA.id}"]`)).toHaveCount(0);
  const link = row.locator('a[data-sheet-link="target"]');
  await link.focus();
  await page.keyboard.press("Enter");
  const sheet = page.locator('[data-sheet="target"]');
  await expect(sheet).toHaveAttribute("data-sheet-key", (await link.getAttribute("data-sheet-key"))!);
  const sets = sheet.getByRole("list", { name: "Sets of fixture, newest first" });
  expect(await sets.locator("li.set-row").evaluateAll((els) => els.map((e) => e.getAttribute("data-set-id")))).toEqual([setB.id, setA.id]);
  await expect(sets.locator(`li.set-row[data-set-id="${setA.id}"]`).getByRole("link", { name: /^Open set fixture · signed-out, / })).toHaveAttribute("href", `/sets/${setA.id}`);
  await expect(sheet.locator("[data-open-latest]")).toHaveAttribute("href", `/sets/${setB.id}`);
});

test("the filter matches every word in target or role, shows the matches flat and says how many", async ({ page }) => {
  const { setA, setB } = runs();
  await page.goto("/sets");
  await expect(status(page)).toHaveText("");
  await filter(page).focus();
  await page.keyboard.type("fixture signed");
  // Filtering shows the matching sets themselves as rows, so a match in an older set is never one tap away.
  const flat = page.getByRole("list", { name: "Crawl sets that match, newest first" });
  await expect(flat.locator(`li.set-row[data-set-id="${setB.id}"]`)).toBeVisible();
  await expect(flat.locator(`li.set-row[data-set-id="${setA.id}"]`)).toBeVisible();
  await expect(page.locator("li.target-row")).toHaveCount(0);
  await expect(status(page)).toHaveText("2 of 2 sets match.");
  await expect(status(page)).toHaveAttribute("role", "status");

  await filter(page).fill("signed-in");
  await expect(page.getByRole("list", { name: "Crawl sets that match, newest first" })).toHaveCount(0);
  await expect(status(page)).toHaveText("No set matches “signed-in”.");

  // Clearing it brings the target rows back.
  await filter(page).fill("");
  await expect(page.locator("li.target-row")).toHaveCount(1);
  await expect(status(page)).toHaveText("");
});

test("the filter is a labelled search field in Tab order before the list, and the page stays axe-clean while filtering", async ({ page }) => {
  await page.goto("/sets");
  await expect(filter(page)).toHaveAttribute("type", "search");
  await filter(page).fill("fixture");
  expect(await axe(page)).toEqual([]);
  // The field comes before the first row's links in document order.
  const order = await page.evaluate(() => {
    const f = document.querySelector("[data-sets-filter]")!;
    const first = document.querySelector("main li a")!;
    return f.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING;
  });
  expect(order).toBeTruthy();
});

test("the set count line and the Sets tab count agree with the rows", async ({ page }) => {
  await page.goto("/sets");
  await expect(page.locator("[data-set-count]")).toHaveText("2 sets · 1 target · newest first");
  const tab = page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: /^Sets/ });
  await expect(tab).toHaveAttribute("aria-current", "page");
  await expect(tab).toHaveAccessibleName("Sets 2 sets");
  await expect(page).toHaveTitle("Sets · Ariadne");
});
