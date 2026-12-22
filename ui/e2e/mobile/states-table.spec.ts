// The States table's named assertions (story mobile-states-table; mobile addendum section 5, the
// `states-table.*` names), at `phone` (5.1) and `tablet` (5.2), against a sandbox look instance seeded with
// the worst-case set. Run it through playwright.sandbox.config.ts (see its header). One test per name,
// titled "<name> at <size>" and tagged @<size>, so each is listed only in its own project. Every threshold
// is read from C9 (scenarios/ui-quality/thresholds.yaml) through inputs.ts; page paths come from the seed
// index. Spec: .pHive/epics/ui-quality-passes/specs/mobile-states-table.feature
//
// The addendum predates pass 2: the route now opens on its verdict view, and the table is `?view=all`
// (the first view keeps its own busiest cards). So the table's assertions open the table view, with the
// columns the addendum's loaded capture used (LOADED_COLS).
//
// Not here: states-table.phone.pager-touch needs a member with more than one page of states
// (STATES_PAGE_SIZE); the worst-case seed has none, so it runs in the existing suite on its paged fixture
// at 390x844 with touch (e2e/states-table.spec.ts, "phone layout"). Its test here is a listed skip.
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { readSandboxState, seedIndexPath } from "../sandbox-state";
import { probe, sizeCheckArgs, type ProbeArgs, type ProbeResult } from "./geometry-probe";
import { loadBrowserInputs, thresholdValue } from "./inputs";

const state = readSandboxState();
const inputs = loadBrowserInputs(seedIndexPath(state));
const num = (name: string) => thresholdValue(inputs.thresholds, name) as number;
const MIN = num("target_min_px");
const GAP = num("target_gap_px");
const STICKY_TABLET = num("sticky_max_fraction.tablet");
/** One layout unit of tolerance (1/64 px), as the geometry probe uses. */
const EPS = 1 / 64;

/** The columns of the addendum's loaded capture (section 5: the index's goto_queries). */
const LOADED_COLS = "items.controls,groupings.clusters,levels.minSteps,connectivity.outDegree,families,complexity";
/** The cells of a row that are not value columns (page.tsx STATE_CELL_COLS). */
const STATE_CELLS = ["title", "coverage", "findings", "compare", "no-values"];

type Size = "phone" | "tablet";

function pathOf(pageState = "loaded"): string {
  const v = inputs.views.find((x) => x.id === "states-table");
  const ps = v?.page_states?.find((p) => p.name === pageState);
  if (!ps) throw new Error(`the seed index has no states-table.${pageState}`);
  return ps.path;
}
const tableOf = (pageState = "loaded", query = `cols=${encodeURIComponent(LOADED_COLS)}`): string => `${pathOf(pageState)}?view=all${query ? `&${query}` : ""}`;

async function open(page: Page, p: string): Promise<void> {
  const res = await page.goto(p, { waitUntil: "load", timeout: 90_000 });
  expect(res?.status(), p).toBeLessThan(500);
  await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
}

function assertion(name: string, size: Size, body: (page: Page) => Promise<void>): void {
  test(`${name} at ${size}`, { tag: `@${size}` }, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== size, `${size} runs in the ${size} project`);
    await body(page);
  });
}

const cards = (page: Page): Locator => page.locator("#states-table tbody tr[data-state-id]");
interface Box { x: number; y: number; w: number; h: number; right: number; bottom: number }
const boxOf = (l: Locator): Promise<Box> => l.evaluate((e) => {
  const r = e.getBoundingClientRect();
  return { x: r.x, y: r.y + window.scrollY, w: r.width, h: r.height, right: r.right, bottom: r.bottom + window.scrollY };
});
const apart = (a: Box, b: Box): number => Math.max(Math.max(0, Math.max(a.x, b.x) - Math.min(a.right, b.right)), Math.max(0, Math.max(a.y, b.y) - Math.min(a.bottom, b.bottom)));

/** The visible cells of a card, top to bottom: their data-col (the route cell is "route", the disclosure "more"). */
function visibleCells(card: Locator): Promise<{ col: string; y: number; h: number }[]> {
  return card.evaluate((tr) => [...tr.children]
    .map((c) => ({ c, r: c.getBoundingClientRect() }))
    .filter(({ r }) => r.width > 0 && r.height > 0)
    .sort((a, b) => a.r.top - b.r.top)
    .map(({ c, r }) => ({
      col: c.tagName === "TH" ? "route" : c.classList.contains("card-more") ? "more" : c.getAttribute("data-col") ?? "?",
      y: r.top, h: r.height,
    })));
}

/** The value columns the table's headers list, in order (route and title are not values). */
const headerValueCols = (page: Page): Promise<string[]> =>
  page.locator("#states-table thead th[data-sort-col]").evaluateAll((ths) =>
    ths.map((th) => th.getAttribute("data-sort-col") ?? "").filter((c) => c !== "route" && c !== "title"));

/** A value cell's label: its ::before text (the column's name), as drawn on a card. */
const labelOf = (cell: Locator): Promise<string> =>
  cell.evaluate((td) => getComputedStyle(td, "::before").content.replace(/^"|"$/g, ""));

// ---------- 5.1 phone ----------

assertion("states-table.phone.one-dom", "phone", async (page) => {
  await open(page, tableOf());
  const ids = await cards(page).evaluateAll((trs) => trs.map((t) => t.getAttribute("data-state-id")));
  expect(ids.length).toBeGreaterThan(0);
  expect(new Set(ids).size, "each state once").toBe(ids.length);
  // One table, no second copy of a row anywhere in the page.
  await expect(page.locator("table")).toHaveCount(1);
  for (const id of ids) await expect(page.locator(`[data-state-id="${id}"]`), id ?? "").toHaveCount(1);
  // The header row stays in the DOM (the table layout and the tree), out of the phone layout.
  await expect(page.locator("#states-table thead th[data-sort-col]").first()).toBeAttached();
  await expect(page.locator("#states-table thead")).toBeHidden();
});

assertion("states-table.phone.card-order", "phone", async (page) => {
  await open(page, tableOf());
  const card = cards(page).first();
  const order = (await visibleCells(card)).map((c) => c.col);
  const prominent = await card.locator(".card-prominent").getAttribute("data-col");
  expect(order).toEqual(["route", "title", "coverage", prominent, "more", "compare"]);
});

assertion("states-table.phone.prominent-value", "phone", async (page) => {
  // No sort: the first raw leaf in column order.
  await open(page, tableOf());
  const cols = await headerValueCols(page);
  const firstLeaf = cols.find((c) => !c.startsWith("family:") && c !== "complexity")!;
  for (const card of await cards(page).all()) await expect(card.locator(".card-prominent")).toHaveAttribute("data-col", firstLeaf);
  // A sort by a value column: that column. A sort by route or title: the first raw leaf again.
  await open(page, tableOf("loaded", `cols=${encodeURIComponent(LOADED_COLS)}&sort=complexity:desc`));
  await expect(cards(page).first().locator(".card-prominent")).toHaveAttribute("data-col", "complexity");
  await open(page, tableOf("loaded", `cols=${encodeURIComponent(LOADED_COLS)}&sort=route:asc`));
  await expect(cards(page).first().locator(".card-prominent")).toHaveAttribute("data-col", firstLeaf);
  // No raw leaf among the columns: Complexity.
  await open(page, tableOf("loaded", "cols=families,complexity"));
  await expect(cards(page).first().locator(".card-prominent")).toHaveAttribute("data-col", "complexity");
  await expect(cards(page).first().locator(".card-prominent")).toHaveCSS("font-size", "16px");
});

assertion("states-table.phone.more-values", "phone", async (page) => {
  await open(page, tableOf());
  const cols = await headerValueCols(page);
  const card = cards(page).first();
  const more = card.locator(".card-more summary");
  await expect(more).toHaveText(`${cols.length - 1} more values`);
  expect((await boxOf(more)).h).toBeGreaterThanOrEqual(MIN - EPS);
  // Closed: only the prominent value shows.
  const valueCells = card.locator(`td[data-col]${STATE_CELLS.map((c) => `:not([data-col="${c}"])`).join("")}:not(.card-prominent)`);
  expect(await valueCells.count()).toBe(cols.length - 1);
  for (const c of await valueCells.all()) await expect(c).toBeHidden();
  // Opened: the rest, in column order, each with its label (name, unit, tag); no request starts.
  const requests: string[] = [];
  page.on("request", (r) => requests.push(r.url()));
  const marker = (): Promise<string> => more.evaluate((e) => getComputedStyle(e, "::before").content);
  expect(await marker(), "a static disclosure marker, closed").toMatch(/▸/);
  await more.click();
  expect(await marker(), "open").toMatch(/▾/);
  for (const c of await valueCells.all()) await expect(c).toBeVisible();
  const shown = (await visibleCells(card)).map((c) => c.col).filter((c) => cols.includes(c));
  const prominent = await card.locator(".card-prominent").getAttribute("data-col");
  expect(shown).toEqual([prominent, ...cols.filter((c) => c !== prominent)]);
  for (const c of await valueCells.all()) expect((await labelOf(c)).length, "label").toBeGreaterThan(0);
  expect(await labelOf(card.locator('td[data-col="groupings.clusters"]'))).toBe("Clusters · count · relative");
  expect(requests).toEqual([]);
  // The other cards stay closed.
  await expect(cards(page).nth(1).locator('td[data-col="groupings.clusters"]')).toBeHidden();
});

assertion("states-table.phone.sort-select", "phone", async (page) => {
  await open(page, tableOf("loaded", `scope=page&curves=none&cols=${encodeURIComponent(LOADED_COLS)}&group=route`));
  const form = page.locator("form.sort-select");
  await expect(form).toBeVisible();
  const select = form.locator('select[name="sort"]');
  expect((await boxOf(select)).h).toBeGreaterThanOrEqual(MIN - EPS);
  expect(await select.evaluate((s) => parseFloat(getComputedStyle(s).fontSize))).toBeGreaterThanOrEqual(num("control_text_min_px_touch"));
  // One option per sortable column (the headers' sort buttons) and direction.
  const headerCols = await page.locator("#states-table thead th[data-sort-col]").evaluateAll((ths) => ths.map((th) => th.getAttribute("data-sort-col")));
  const values = (await select.locator("option").evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value))).filter(Boolean);
  expect(new Set(values.map((v) => v.slice(0, v.lastIndexOf(":"))))).toEqual(new Set(headerCols));
  expect(values.length).toBe(2 * headerCols.length);
  await expect(select.locator('option[value="items.controls:desc"]')).toHaveText("Controls · high to low");
  await select.selectOption("items.controls:desc");
  await Promise.all([page.waitForURL(/[?&]sort=items\.controls(%3A|:)desc/), form.getByRole("button", { name: "Sort" }).click()]);
  const q = new URL(page.url()).searchParams;
  expect(q.get("page")).toBeNull();
  expect([q.get("scope"), q.get("curves"), q.get("cols"), q.get("group"), q.get("view")]).toEqual(["page", "none", LOADED_COLS, "route", "all"]);
  // The headers stay in the DOM for the table layout and the tree.
  await expect(page.locator('#states-table thead th[data-sort-col="items.controls"]')).toHaveAttribute("aria-sort", "descending");
});

assertion("states-table.phone.compare-on-card", "phone", async (page) => {
  await open(page, tableOf());
  for (const card of (await cards(page).all()).slice(0, 3)) {
    const cells = await visibleCells(card);
    expect(cells.at(-1)?.col).toBe("compare");
    const link = card.locator("a[data-compare-link]");
    await expect(link).toHaveAccessibleName(/^Compare viewports/);
    const box = await boxOf(link);
    expect(box.h).toBeGreaterThanOrEqual(MIN - EPS);
    // 8 px from the target above it ("n more values").
    expect(apart(await boxOf(card.locator(".card-more summary")), box)).toBeGreaterThanOrEqual(GAP - EPS);
  }
});

assertion("states-table.phone.card-not-measured", "phone", async (page) => {
  await open(page, tableOf("not-measured", ""));
  await expect(page.locator('.notice[data-page-state="not-measured"]')).toBeVisible();
  await expect(page.locator(".title-row .measure-btn")).toBeVisible();
  const card = cards(page).first();
  const order = (await visibleCells(card)).map((c) => c.col);
  expect(order).toEqual(["route", "title", "coverage", "no-values", ...(order.includes("compare") ? ["compare"] : [])]);
  await expect(card.locator('td[data-col="no-values"]')).toHaveText("Not measured yet");
  await expect(card.locator(".card-more")).toHaveCount(0);
});

assertion("states-table.phone.card-grouped", "phone", async (page) => {
  await open(page, tableOf("loaded", `cols=${encodeURIComponent(LOADED_COLS)}&group=route`));
  const bands = page.locator("#states-table tbody[data-route-group] > tr.card-band");
  expect(await bands.count()).toBeGreaterThan(0);
  const tableBox = await boxOf(page.locator("#states-table tbody").first());
  for (const band of (await bands.all()).slice(0, 3)) {
    await expect(band).toHaveText(/ · \d+ states?$/);
    expect((await boxOf(band)).w).toBeGreaterThanOrEqual(tableBox.w - 1);
    // The band comes first in its group; the cards after it keep their route line (the row link).
    const group = band.locator("xpath=..");
    const bandY = (await boxOf(band)).y;
    for (const card of await group.locator("tr[data-state-id]").all()) {
      expect((await boxOf(card)).y).toBeGreaterThan(bandY);
      await expect(card.locator("th.card-head a")).toBeVisible();
    }
  }
});

assertion("states-table.phone.no-sticky", "phone", async (page) => {
  for (const p of [tableOf(), tableOf("loaded", `cols=${encodeURIComponent(LOADED_COLS)}&group=route`)]) {
    await open(page, p);
    // As check 4 counts them: rendered cells that stick to a side (a sticky header row is not a column).
    const sticky = await page.locator("#states-table").evaluate((t) =>
      [...t.querySelectorAll("th, td")].filter((e) => {
        const cs = getComputedStyle(e);
        return e.getClientRects().length > 0 && cs.position === "sticky" && (cs.left !== "auto" || cs.right !== "auto");
      }).length);
    expect(sticky, p).toBe(0);
  }
  expect(num("sticky_max_fraction.phone")).toBe(0);
});

assertion("states-table.phone.values-keep-encoding", "phone", async (page) => {
  await open(page, tableOf());
  await cards(page).first().locator(".card-more summary").click();
  const chip = page.locator('#states-table [data-palette="relative"]').first();
  await expect(chip).toBeVisible();
  // The square chip, its quintile tag and its fill from --relative-q<bin>.
  const fill = await chip.evaluate((el) => {
    const bin = el.getAttribute("data-bin");
    const probe = document.createElement("span");
    probe.style.backgroundColor = `var(--relative-q${bin})`;
    document.body.append(probe);
    const want = getComputedStyle(probe).backgroundColor;
    probe.remove();
    const cs = getComputedStyle(el);
    return { got: cs.backgroundColor, want, radius: cs.borderTopLeftRadius, tag: el.querySelector(".scale-tag")?.textContent };
  });
  expect(fill.got).toBe(fill.want);
  expect(fill.radius).toBe("0px");
  expect(fill.tag).toMatch(/^Q[1-5]$/);
  // The "relative" tag of its column is on the card label.
  const leafCell = chip.locator("xpath=ancestor::td[1]");
  expect(await labelOf(leafCell)).toMatch(/ · relative$/);
  // A value that is not there: the dotted mark and its words.
  const none = page.locator('#states-table tr[data-state-id] [data-palette="none"]').first();
  await expect(none).toBeVisible();
  expect(await none.evaluate((el) => getComputedStyle(el).borderTopStyle)).toBe("dotted");
  expect(((await none.textContent()) ?? "").trim().length).toBeGreaterThan(0);
  // A score, where the selected curves calibrate one: the round pill from --score-<step>.
  const pill = page.locator('#states-table [data-palette="score"]').first();
  if (await pill.count()) {
    const p = await pill.evaluate((el) => ({ radius: parseFloat(getComputedStyle(el).borderTopLeftRadius), text: el.textContent }));
    expect(p.radius).toBeGreaterThan(0);
    expect(p.text).toMatch(/^score /);
  }
  // The legend stays visible outside View options.
  await expect(page.locator("#states-options > .scale-legend")).toBeVisible();
  await expect(page.locator("#states-options .view-options")).not.toHaveAttribute("open");
});

assertion("states-table.phone.pager-touch", "phone", async () => {
  test.skip(true, "the worst-case seed has no member over one page of states; asserted in e2e/states-table.spec.ts (phone layout) on the paged fixture at 390x844 with touch");
});

assertion("states-table.phone.aria-labelled-values", "phone", async (page) => {
  await open(page, tableOf());
  const card = cards(page).first();
  await card.locator(".card-more summary").click();
  const cols = await headerValueCols(page);
  const snap = await card.ariaSnapshot();
  const cellLines = snap.split("\n").map((l) => l.trim()).filter((l) => l.startsWith("- cell"));
  // The value cells in the snapshot, in DOM order: each begins with its column's label, exactly once.
  const labels: string[] = [];
  for (const col of cols) labels.push(await labelOf(card.locator(`td[data-col="${col}"]`)));
  const valueLines = cellLines.filter((l) => labels.some((lab) => l.includes(lab)));
  expect(valueLines.length, snap).toBe(cols.length);
  valueLines.forEach((line, i) => {
    const text = line.replace(/^- cell "?/, "").replace(/"?:?$/, "");
    expect(text.startsWith(labels[i]), `${line} begins with ${labels[i]}`).toBe(true);
    expect(text.split(labels[i]).length - 1, `${labels[i]} once`).toBe(1);
  });
  // The hidden header row adds no second name: no columnheader in the phone tree.
  expect((await page.locator("#states-table").ariaSnapshot())).not.toContain("columnheader");
  // Kept with the test's output for the story record.
  test.info().annotations.push({ type: "aria-snapshot", description: snap });
});

assertion("states-table.phone.first-data-on-first-screen", "phone", async (page) => {
  await open(page, tableOf());
  await page.evaluate(() => window.scrollTo(0, 0));
  const top = await cards(page).first().evaluate((e) => e.getBoundingClientRect().top + window.scrollY);
  expect(top).toBeLessThan(page.viewportSize()!.height);
});

// ---- page states, phone ----

assertion("states-table.phone.state-loaded", "phone", async (page) => {
  await open(page, tableOf());
  const details = page.locator("#states-options details.view-options");
  await expect(details).not.toHaveAttribute("open");
  await expect(details.locator("summary")).toContainText("View options");
  await expect(details.locator(".view-options-body")).toBeHidden();
  const y = async (sel: string) => (await boxOf(page.locator(sel).first())).y;
  const order = [await y("#states-options .view-options"), await y("#states-options > .scale-legend"), await y("form.sort-select"), await y("#states-caption"), await y("#states-table tbody tr[data-state-id]")];
  expect([...order].sort((a, b) => a - b)).toEqual(order);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

assertion("states-table.phone.state-not-measured", "phone", async (page) => {
  await open(page, tableOf("not-measured", ""));
  const notice = await boxOf(page.locator('.notice[data-page-state="not-measured"]'));
  expect((await boxOf(cards(page).first())).y).toBeGreaterThan(notice.y);
  await expect(cards(page).first()).toHaveCSS("display", "flex");
});

assertion("states-table.phone.state-partial", "phone", async (page) => {
  await open(page, tableOf("partial", ""));
  const notice = await boxOf(page.locator('.notice[data-page-state="partial"]'));
  const legend = page.locator("#states-options > .scale-legend");
  if (await legend.count()) expect(notice.y).toBeGreaterThan((await boxOf(legend)).bottom - EPS);
  expect((await boxOf(page.locator("form.sort-select"))).y).toBeGreaterThan(notice.bottom - EPS);
});

assertion("states-table.phone.state-stale", "phone", async (page) => {
  await open(page, tableOf("stale", ""));
  const title = page.locator(".title-row");
  await expect(title.locator('[data-badge="stale"]')).toBeVisible();
  await expect(title.locator(".measure-btn")).toBeVisible();
  const h1 = await boxOf(title.locator("h1"));
  expect((await boxOf(title.locator('[data-badge="stale"]'))).y).toBeGreaterThanOrEqual(h1.y - EPS);
  await expect(page.locator('#states-table [data-palette]').first()).toBeAttached();
});

assertion("states-table.phone.state-empty", "phone", async (page) => {
  await open(page, tableOf("empty", ""));
  await expect(page.locator("p.empty")).toHaveText("This snapshot has no states.");
  await expect(page.locator("form.sort-select")).toHaveCount(0);
  await expect(page.locator("#states-table")).toHaveCount(0);
  const legend = page.locator("#states-options > .scale-legend");
  if (await legend.count()) expect((await boxOf(page.locator("p.empty"))).y).toBeGreaterThan((await boxOf(legend)).bottom - EPS);
});

assertion("states-table.phone.state-error", "phone", async (page) => {
  await open(page, pathOf("error"));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Could not read this snapshot");
  for (const name of ["Retry", "Back to Sets"]) {
    const b = await boxOf(page.getByRole("region", { name: "Error" }).getByRole("link", { name }));
    expect(b.h, name).toBeGreaterThanOrEqual(MIN - EPS);
  }
});

// ---------- 5.2 tablet ----------

assertion("states-table.tablet.table-kept", "tablet", async (page) => {
  await open(page, tableOf());
  await expect(page.locator("#states-table")).toHaveCSS("display", "table");
  await expect(page.locator("#states-table thead")).toBeVisible();
  const region = page.locator(".states-scroll");
  const r = await region.evaluate((el) => ({ over: el.scrollWidth > el.clientWidth, bg: getComputedStyle(el).backgroundImage, tab: el.getAttribute("tabindex"), label: el.getAttribute("aria-labelledby") }));
  expect(r.tab).toBe("0");
  expect(r.label).toBe("states-caption");
  if (r.over) expect(r.bg).toContain("linear-gradient");
});

assertion("states-table.tablet.rows-44", "tablet", async (page) => {
  await open(page, tableOf("loaded", `cols=${encodeURIComponent(LOADED_COLS)}&group=route`));
  for (const tr of await page.locator("#states-table tbody tr").all()) expect((await boxOf(tr)).h).toBeGreaterThanOrEqual(MIN - EPS);
  for (const b of await page.locator("#states-table thead .sort-btn").all()) expect((await boxOf(b)).h).toBeGreaterThanOrEqual(MIN - EPS);
});

assertion("states-table.tablet.sticky-third", "tablet", async (page) => {
  await open(page, tableOf());
  const vw = page.viewportSize()!.width;
  // As check 4 counts them: rendered cells that stick to a side (a sticky header row is not a column).
  const widths = await page.locator("#states-table").evaluate((t) =>
    [...t.querySelectorAll("th, td")].filter((e) => {
      const cs = getComputedStyle(e);
      return e.getClientRects().length > 0 && cs.position === "sticky" && (cs.left !== "auto" || cs.right !== "auto");
    }).map((e) => e.getBoundingClientRect().width));
  expect(widths.length).toBeGreaterThan(0);
  for (const w of widths) expect(w).toBeLessThanOrEqual(STICKY_TABLET * vw + EPS);
});

assertion("states-table.tablet.route-width", "tablet", async (page) => {
  await open(page, tableOf());
  const rem = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
  for (const th of (await page.locator('#states-table tbody th[scope="row"]').all()).slice(0, 5)) {
    expect((await boxOf(th)).w).toBeGreaterThanOrEqual(10 * rem - EPS);
  }
});

assertion("states-table.tablet.no-cards", "tablet", async (page) => {
  await open(page, tableOf());
  await expect(page.locator(".card-more").first()).toBeHidden();
  await expect(page.locator("form.sort-select")).toBeHidden();
  await expect(page.locator("#states-options .view-options > summary")).toBeHidden();
  await expect(page.locator("#states-options form.view-form")).toBeVisible();
  await expect(cards(page).first()).toHaveCSS("display", "table-row");
});

assertion("states-table.tablet.compare-column", "tablet", async (page) => {
  await open(page, tableOf());
  const last = await cards(page).first().evaluate((tr) => {
    const shown = [...tr.children].filter((c) => c.getBoundingClientRect().width > 0);
    return shown.at(-1)?.getAttribute("data-col");
  });
  expect(last).toBe("compare");
});

assertion("states-table.tablet.page-states", "tablet", async (page) => {
  for (const ps of ["loaded", "partial", "stale", "not-measured", "empty"]) {
    await open(page, tableOf(ps, ""));
    await expect(page.locator(".card-more:visible, form.sort-select:visible")).toHaveCount(0);
    if (await page.locator("#states-table").count()) await expect(page.locator("#states-table")).toHaveCSS("display", "table");
  }
  await open(page, pathOf("error"));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Could not read this snapshot");
});

// ---------- the clean checks on the table view ----------
// geometry.spec.ts measures the route's own URL, which opens the verdict view; the table's cards and its
// tablet layout are `?view=all`. So checks 2, 3, 9 and 10 run here on the table view (loaded, grouped,
// one card open, not measured, partial), with the probes geometry.spec.ts uses and every number from C9.

/** src/browser/quality.js (checks 2, 9 and 10), read as text as geometry.spec.ts reads it. */
const QUALITY_SRC = fs.readFileSync(path.join(__dirname, "..", "..", "..", "src", "browser", "quality.js"), "utf8").trim();

function measure(page: Page, args: ProbeArgs): Promise<ProbeResult> {
  if (args.check === 3) return page.evaluate(probe, args);
  return page.evaluate<ProbeResult>(`(function () { window.scrollTo(0, 0); return (${QUALITY_SRC})().probe(${JSON.stringify(args)}); })()`);
}

for (const size of ["phone", "tablet"] as const) {
  assertion(`states-table table view: checks 2, 3, 9 and 10`, size, async (page) => {
    const touch = inputs.sizes[size].touch;
    const args: ProbeArgs[] = [
      sizeCheckArgs(2, touch, num), sizeCheckArgs(3, touch, num), { check: 9, touch, overlapExempt: ".ov-box" }, { check: 10, touch },
    ];
    const pages: [string, string | null][] = [
      [tableOf(), null],
      [tableOf("loaded", `cols=${encodeURIComponent(LOADED_COLS)}&group=route`), size === "phone" ? "#states-table .card-more summary" : null],
      [tableOf("not-measured", ""), null],
      [tableOf("partial", ""), null],
    ];
    const problems: string[] = [];
    for (const [p, open1] of pages) {
      await open(page, p);
      if (open1) await page.locator(open1).first().click();
      for (const a of args) {
        const r = await measure(page, a);
        expect(r.broken, `${p} check-${a.check}`).toBeNull();
        problems.push(...r.problems.map((x) => `${p} check-${a.check}: ${x}`));
      }
    }
    expect(problems).toEqual([]);
  });
}
