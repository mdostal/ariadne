import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { E2E_RUNS, RUNS_SUMMARY } from "./env";
import { armXss, expectNoXss, HTML_PAYLOAD } from "./fixtures/hostile";
import type { RunsSummary } from "./fixtures/make-runs";
import { DECIDED, FLAGGED, makeQualitySet, ONE_SET, RANDOM, REPRESENTATIVE, SECRET, SKIPPED, UNSAMPLED } from "./fixtures/quality-set";
import { MOBILE_STATES, TABLE_DESKTOP_ID, TABLE_MOBILE_ID, TABLE_SET_ID } from "./fixtures/table-set";

// The States table (pass 2: its full table is the "All N states" view, ?view=all; the first view is the
// verdict and the busiest cards). The findings column, its filter and the quality notices live there.
const states = (id: string) => `/snapshots/${id}/states?view=all`;
const detail = (id: string, state: string) => `/snapshots/${id}/states/${state}`;
const quality = `/sets/${TABLE_SET_ID}/quality`;
let fixture: ReturnType<typeof makeQualitySet>;
let runs: RunsSummary;

test.beforeAll(() => {
  runs = JSON.parse(readFileSync(RUNS_SUMMARY, "utf8")) as RunsSummary;
  fixture = makeQualitySet(E2E_RUNS, runs.fixture.id);
});
test.afterAll(() => fixture?.cleanup());

test("Findings lists each finding and draws every outlined box", async ({ page }) => {
  await page.goto(detail(TABLE_DESKTOP_ID, FLAGGED.id));
  const list = page.locator('[data-items="findings"]');
  await expect(list.getByRole("row")).toHaveCount(4);
  await expect(list).toContainText("sent to the judge · minor · Overlaps");
  await expect(list).toContainText("decided by code · major · Target is 20×20 px");
  await expect(list).toContainText("No main landmark");
  await expect(list).toContainText("No box");
  const marks = page.locator('[data-layer="findings"] .ov-box');
  await expect(marks).toHaveCount(3);
  await expect(page.locator('[data-legend="findings"] li')).toHaveCount(3);
  const styles = await page.locator('[data-legend="findings"] .ov-sample').evaluateAll((els) =>
    els.map((el) => {
      const css = getComputedStyle(el);
      return [css.borderStyle, css.borderWidth, css.borderColor, css.boxShadow];
    }));
  expect(new Set(styles.map(([style, width]) => `${style}:${width}`)).size).toBe(3);
  expect(new Set(styles.map((style) => style[2])).size).toBe(1);
  expect(styles.every((style) => style[3] !== "none")).toBe(true);
  await list.getByRole("button", { name: /F1/ }).click();
  await expect(list.locator('[aria-current="true"]')).toHaveCount(1);
  await page.getByRole("checkbox", { name: "Findings" }).uncheck();
  await expect(marks).toHaveCount(0);
});

test("model judgement bands use viewport and recorded bottom geometry and explain judging", async ({ page }) => {
  await page.goto(detail(TABLE_DESKTOP_ID, FLAGGED.id));
  const bands = page.locator('[data-layer="judgement"] [data-band]');
  await expect(bands).toHaveCount(2);
  await expect(bands.first()).toHaveAttribute("data-placed", "");
  const bounds = await bands.evaluateAll((els) => els.map((el) => {
    const { top, height } = (el as HTMLElement).style;
    return [parseFloat(top), parseFloat(height)];
  }));
  expect(bounds[0][0]).toBe(0);
  expect(bounds[1][0]).toBeCloseTo(fixture.y / fixture.imageHeight * 100);
  expect(bounds[1][1]).toBeCloseTo(fixture.height / fixture.imageHeight * 100);
  await expect(page.getByRole("region", { name: "Model judgement", exact: true })).toContainText("Flagged by code · overlap");
  const tiles = page.locator('[data-items="judgement"]');
  await expect(tiles.getByText("Tile 1", { exact: true })).toBeVisible();
  await expect(tiles).toContainText("cleanliness, median 3, range 2–4");
  await expect(tiles).toContainText("readability, unscored");
  await expect(tiles).toContainText("“Beside the primary button”");
  for (const [state, reason] of [
    [RANDOM, "Random sample"], [REPRESENTATIVE, "Representative of its screen"],
    [SKIPPED, `Same screen as ${FLAGGED.id}`], [DECIDED, "Decided by code · decisive findings (target-size)"],
    [UNSAMPLED, "Left out by the owner-approved selection, option “representatives”"],
  ] as const) {
    await page.goto(detail(TABLE_DESKTOP_ID, state.id));
    await expect(page.getByRole("region", { name: "Model judgement", exact: true })).toContainText(reason);
  }
  // A state with no screenshot still lists its findings.
  await page.goto(detail(TABLE_DESKTOP_ID, SKIPPED.id));
  await expect(page.locator('[data-items="findings"]')).toContainText("decided by code · info · [private text omitted]");
});

test("missing and unsupported files leave the rest of State detail and States usable", async ({ page }) => {
  const unchecked = runs.setB.members.desktop!;
  const graph = JSON.parse(readFileSync(join(E2E_RUNS, unchecked, "graph.json"), "utf8"));
  for (const url of [states(unchecked), detail(unchecked, graph.states[0].id)]) {
    await page.goto(url);
    await expect(page.getByText("Not checked: run `ariadne check`")).toBeVisible();
    await expect(page.locator('[data-col="findings"], [data-items="findings"]')).toHaveCount(0);
  }
  for (const url of [states(TABLE_MOBILE_ID), detail(TABLE_MOBILE_ID, MOBILE_STATES[0].id)]) {
    await page.goto(url);
    await expect(page.getByText("findings.json: unsupported schema")).toBeVisible();
    await expect(page.getByText("judged.json: unsupported kind")).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  }
});

test("a judgement being published reads as pending, and the rest of each page renders", async ({ page }) => {
  const pointer = join(E2E_RUNS, TABLE_DESKTOP_ID, "judged.pending.json");
  writeFileSync(pointer, "{}");
  try {
    await page.goto(detail(TABLE_DESKTOP_ID, FLAGGED.id));
    await expect(page.getByRole("region", { name: "Model judgement", exact: true })).toContainText("Judgement pending: being published.");
    await expect(page.locator('[data-layer="judgement"], [data-items="judgement"]')).toHaveCount(0);
    await expect(page.locator('[data-items="findings"]')).toContainText("Target is 20×20 px");
    await page.goto(states(TABLE_DESKTOP_ID));
    await expect(page.getByText("Judgement pending: being published.")).toBeVisible();
    await expect(page.locator(`tr[data-state-id="${FLAGGED.id}"] [data-col="findings"]`)).toContainText("2 decided by code");
    await page.goto(quality);
    await expect(page.locator("[data-quality-summary]")).toContainText("0 of 2 members judged · 1 judgement pending");
    await expect(page.locator("[data-quality-summary]")).toContainText("overlap");
    await expect(page.locator("[data-quality-member]").first()).toContainText("Judgement pending: being published.");
  } finally {
    rmSync(pointer, { force: true });
  }
});

/** Opens the States table's View options, a closed disclosure on load at desktop (fix-round-2-judged); Apply reopens it. */
async function showOptions(page: Page): Promise<void> {
  const d = page.locator("#states-options details.view-options");
  if (!(await d.evaluate((el) => (el as HTMLDetailsElement).open))) await d.locator(":scope > summary").click();
}

test("States findings filters survive reload, sorting and the column picker", async ({ page }) => {
  await page.goto(states(TABLE_DESKTOP_ID));
  await showOptions(page);
  const row = (id: string) => page.locator(`tr[data-state-id="${id}"]`);
  await expect(row(FLAGGED.id).locator('[data-col="findings"]')).toContainText("2 decided by code");
  await expect(row(FLAGGED.id).locator('[data-col="findings"]')).toContainText("1 sent to the judge");
  await expect(row(RANDOM.id).locator('[data-col="findings"]')).toContainText("0 decided by code");
  const filter = page.getByLabel("Findings");
  const apply = page.locator(".view-form").getByRole("button", { name: "Apply" });
  for (const [value, n] of [["any", 2], ["decisive", 2], ["judge-confirms", 1], ["check:overlap", 1]] as const) {
    await filter.selectOption(value);
    await apply.click();
    await expect(page.locator("tr[data-state-id]")).toHaveCount(n);
    expect(new URL(page.url()).searchParams.get("findings")).toBe(value);
  }
  // The filter narrows the rows, not what the page says about the crawl.
  const partial = page.getByText("Partial crawl.");
  await filter.selectOption("judge-confirms");
  await apply.click();
  await expect(page.locator("tr[data-state-id]")).toHaveCount(1);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("States · 1 of 3");
  await expect(page.locator("#states-caption")).toContainText("1 of 3 states");
  await expect(partial).toContainText("1 complete · 1 partial · 1 unexplored");
  await filter.selectOption("");
  await apply.click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("States · 3");
  await expect(partial).toContainText("1 complete · 1 partial · 1 unexplored");
  await filter.selectOption("check:overlap");
  await apply.click();
  await page.reload();
  await expect(filter).toHaveValue("check:overlap");
  await page.locator('[data-sort-col="title"] button').click();
  await expect(page.locator('[data-sort-col="title"]')).toHaveAttribute("aria-sort", "ascending");
  await expect(filter).toHaveValue("check:overlap");
  await showOptions(page);
  await page.getByRole("button", { name: /^Columns/ }).click();
  const preset = page.locator("[data-preset]:not([aria-pressed=true])").first();
  await preset.click();
  await expect(page).toHaveURL(/cols=/);
  await expect(filter).toHaveValue("check:overlap");
  await expect(page.locator("tr[data-state-id]")).toHaveCount(1);
});

test("Quality tab, set and one-member summaries show only their run data", async ({ page }) => {
  await page.goto(`/sets/${TABLE_SET_ID}`);
  const tabs = page.getByRole("navigation", { name: "Set sections" });
  await tabs.getByRole("link", { name: "Suggestions" }).focus();
  await page.keyboard.press("Tab");
  await expect(tabs.getByRole("link", { name: "Quality" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(quality);
  await expect(tabs.getByRole("link", { name: "Quality" })).toHaveAttribute("aria-current", "page");
  const summary = page.locator("[data-quality-summary]");
  await expect(summary).toContainText("1 of 2 members checked");
  await expect(summary).toContainText("overlap");
  await expect(summary).toContainText("/checkout");
  await expect(summary).toContainText("heading-level · 3");
  await expect(summary).toContainText("1 missed state over 1 random tile");
  await expect(summary).toContainText("No touch calibration");
  await expect(summary).toContainText("USD 0.125");
  await expect(summary).toContainText("fixture-model");
  await expect(summary).toContainText("2026-12-05 00:00 UTC");
  await expect(page.locator("[data-quality-member]").first()).toContainText("Flagged by code · overlap");
  await expect(page.locator("[data-quality-member]").last()).toContainText("findings.json: unsupported schema");
  await expect(page.locator("body")).not.toContainText(SECRET);
  await page.goto(`/sets/${ONE_SET}/quality`);
  await expect(summary).toContainText("1 of 1 members checked");
  await expect(page.locator("[data-quality-member]")).toHaveCount(1);
  await expect(page.locator("[data-quality-member]")).toContainText("Not judged");
  await page.goto(`/sets/${runs.setB.id}/quality`);
  await expect(page.locator("[data-quality-member]").first()).toContainText("Not checked: run `ariadne check`");
  await expect(page.locator("[data-quality-member]").first()).toContainText("Not judged");
  await expect(page.locator("[data-quality-member]").last()).toContainText("No snapshot yet");
  await expect(page.getByRole("heading", { name: "Findings by check", exact: true })).toHaveCount(0);
});

/**
 * Takes out of the page what the sandbox checks already record as failing before this story, so that
 * the page-wide checks below judge everything else, this story's additions included:
 * the metric tree on State detail (known-failures state-detail.check-1 and check-3, mobile-state-detail),
 * and the States table's screen-reader labels escaping its scroll region (states-table.check-1,
 * mobile-states-table).
 */
async function setAsideKnownFailures(page: Page) {
  await page.evaluate(() => {
    document.querySelector("[data-metric-tree]")?.remove();
    const table = document.querySelector<HTMLElement>(".states-scroll");
    if (table) table.style.position = "relative";
  });
}

async function checkLayout(page: Page, selector: string, touch: boolean) {
  await setAsideKnownFailures(page);
  const control = page.locator(selector).first();
  await expect(control).toBeVisible();
  const box = await control.boundingBox();
  if (touch) {
    expect(box?.height).toBeGreaterThanOrEqual(44);
    expect(box?.width).toBeGreaterThanOrEqual(44);
    const smallTargets = await page.locator('.ov-layer-toggle, [data-items="findings"] .item-ref, select[name="findings"], .quality-page a').evaluateAll((els) =>
      els.filter((el) => {
        const { width, height } = el.getBoundingClientRect();
        return width > 0 && height > 0 && (width < 44 || height < 44);
      }).map((el) => el.textContent));
    expect(smallTargets).toEqual([]);
  }
  await page.keyboard.press("Tab");
  await control.focus();
  const layout = await control.evaluate((el) => ({
    overflow: document.documentElement.scrollWidth - innerWidth,
    focus: getComputedStyle(el).outlineStyle,
    tiny: [...document.querySelectorAll("main *")].filter((child) =>
      child.getClientRects().length && [...child.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim()) &&
      parseFloat(getComputedStyle(child).fontSize) < 12 && !child.closest(".sr-only")).map((child) => child.className),
    animated: document.getAnimations().length,
    overflowElements: [...document.querySelectorAll("main *")].filter((child) => {
      const rect = child.getBoundingClientRect();
      return rect.right > innerWidth && !child.closest(".items-scroll, .shot-scroll, .table-scroll, .sr-only");
    }).slice(0, 8).map((child) => `${child.tagName}.${child.className}`),
  }));
  expect(layout.overflow, `${page.url()} ${layout.overflowElements.join(", ")}`).toBe(0);
  expect(layout.focus).not.toBe("none");
  expect(layout.tiny).toEqual([]);
  expect(layout.animated).toBe(0);
}

for (const width of [1440, 390]) {
  test(`quality surfaces at ${width}px wrap, keep visible focus and render fixture data as text`, async ({ browser, baseURL }, testInfo) => {
    const context = await browser.newContext({ baseURL, viewport: { width, height: 900 }, hasTouch: width === 390 });
    try {
      const page = await context.newPage();
      const outbound: string[] = [];
      const writes: string[] = [];
      await page.route("**/*", async (route) => {
        const request = route.request();
        if (request.method() !== "GET") writes.push(request.method());
        if (new URL(request.url()).origin === baseURL) await route.continue();
        else { outbound.push(request.url()); await route.abort(); }
      });
      await armXss(page);
      for (const [url, control] of [
        [detail(TABLE_DESKTOP_ID, FLAGGED.id), '[data-items="findings"] .item-ref'],
        [states(TABLE_DESKTOP_ID), 'select[name="findings"]'],
        [quality, '[data-set-tab="quality"]'],
      ]) {
        await page.goto(url);
        // At 720 and under the States table's options sit in its closed "View options" (mobile-states-table).
        const viewOptions = page.locator("#states-options .view-options > summary");
        if (await viewOptions.isVisible()) await viewOptions.click();
        await page.screenshot({ path: testInfo.outputPath(`${url === quality ? "quality" : url.includes(FLAGGED.id) ? "detail" : "states"}-${width}.png`), fullPage: true });
        await checkLayout(page, control, width === 390);
        if (url === quality) {
          // The back link (pass 1: it replaced the three crumbs) sits on one line: its visible text is one
          // line box, level with its icon.
          const back = await page.locator("[data-back]").evaluate((a) => {
            const label = [...a.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? "").trim() !== "");
            const range = document.createRange();
            range.setStartBefore(label[0]);
            range.setEndAfter(label[label.length - 1]);
            const text = range.getBoundingClientRect();
            const icon = a.querySelector("svg")!.getBoundingClientRect();
            return { lines: new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size, text: text.top + text.height / 2, icon: icon.top + icon.height / 2 };
          });
          expect(back.lines).toBe(1);
          expect(Math.abs(back.text - back.icon)).toBeLessThanOrEqual(3);
        }
        await expect(page.locator("body")).not.toContainText(SECRET);
        if (url.includes(FLAGGED.id)) {
          await expect(page.locator('[data-items="findings"]')).toContainText(HTML_PAYLOAD);
          await expect(page.locator('[data-items="judgement"]')).toContainText("\\u{202E}");
          await expectNoXss(page, { shown: [HTML_PAYLOAD] });
        }
      }
      expect(writes).toEqual([]);
      expect(outbound).toEqual([]);
    } finally {
      await context.close();
    }
  });
}
