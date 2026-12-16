// The Sets tab's filter and its per-target fold (pass 1 grafts 4 and 5: option B's "earlier sets" fold,
// option A's compact rows and target/role filter). Both fixture sets are target "fixture", role
// signed-out: set B, the newest, is the target's row and set A folds under "1 earlier set". The filter
// only hides rows on the page; it reads and writes nothing. The rows' content is crawl-sets.spec.ts's.
import fs from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import type { RunsSummary } from "./fixtures/make-runs";
import { RUNS_SUMMARY } from "./env";
import { axe } from "./helpers";

const runs = (): RunsSummary => JSON.parse(fs.readFileSync(RUNS_SUMMARY, "utf8")) as RunsSummary;
const setRow = (page: Page, id: string) => page.locator(`li.set-row[data-set-id="${id}"]`);
const filter = (page: Page) => page.getByRole("searchbox", { name: "Filter by target or role" });
const status = (page: Page) => page.locator("[data-filter-status]");

test("the older set of a target is folded under 'N earlier sets'; the fold opens and closes from the keyboard", async ({ page }) => {
  const { setA, setB } = runs();
  await page.goto("/sets");
  const list = page.getByRole("list", { name: "Crawl sets by target, newest first" });
  await expect(list.locator(":scope > li.set-row")).toHaveCount(1);
  await expect(list.locator(":scope > li.set-row")).toHaveAttribute("data-set-id", setB.id);
  const fold = list.locator(':scope > li[data-earlier="fixture"] > details');
  const summary = fold.locator("summary");
  await expect(summary).toHaveAccessibleName("1 earlier set of fixture");
  await expect(setRow(page, setA.id)).toBeHidden();
  await summary.focus();
  await page.keyboard.press("Enter");
  await expect(setRow(page, setA.id)).toBeVisible();
  await expect(summary).toBeFocused();
  await expect(setRow(page, setA.id).getByRole("link", { name: /^Open set fixture · signed-out, / })).toHaveAttribute("href", `/sets/${setA.id}`);
  await page.keyboard.press("Space");
  await expect(setRow(page, setA.id)).toBeHidden();
});

test("the filter matches every word in target or role, shows the matches flat and says how many", async ({ page }) => {
  const { setA, setB } = runs();
  await page.goto("/sets");
  await expect(status(page)).toHaveText("");
  await filter(page).focus();
  await page.keyboard.type("fixture signed");
  // Filtering shows the target's matching sets as rows, so a match in an older set is never folded away.
  await expect(setRow(page, setB.id)).toBeVisible();
  await expect(setRow(page, setA.id)).toBeVisible();
  await expect(page.locator("[data-earlier]")).toHaveCount(0);
  await expect(status(page)).toHaveText("2 of 2 sets match.");
  await expect(status(page)).toHaveAttribute("role", "status");

  await filter(page).fill("signed-in");
  await expect(page.locator("li.set-row")).toHaveCount(0);
  await expect(status(page)).toHaveText("No set matches “signed-in”.");

  // Clearing it brings the fold back.
  await filter(page).fill("");
  await expect(page.locator("li.set-row:visible")).toHaveCount(1);
  await expect(page.locator('[data-earlier="fixture"]')).toHaveCount(1);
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
    const first = document.querySelector("li.set-row a")!;
    return f.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING;
  });
  expect(order).toBeTruthy();
});

test("the set count line and the Sets tab count agree with the rows", async ({ page }) => {
  await page.goto("/sets");
  await expect(page.locator("[data-set-count]")).toHaveText("2 sets · 1 target · newest first");
  const tab = page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: /^Sets/ });
  await expect(tab).toHaveAttribute("aria-current", "page");
  await expect(tab).toHaveAccessibleName("Sets 2");
  await expect(page).toHaveTitle("Crawl sets · Ariadne");
});
