// The Flows table's named assertions (story mobile-flows-table; mobile addendum section 6, the
// `flows-table.*` names of its assertion index) at `phone` and `tablet`, against a sandbox look instance
// seeded with the worst-case set (five members). Run it through playwright.sandbox.config.ts (see its
// header). One test per name and size, titled "<name> at <size>" and tagged @<size>, so each is listed only
// in its own project. Every number is read from C9 (scenarios/ui-quality/thresholds.yaml) or the C15 sizes
// through inputs.ts; page paths come from the seed index.
//
// The route opens on the ranked first view (pass 2); the addendum's layouts are the full table's, so each
// test opens `?view=all` (the "Full table" link). The ranked view is measured by the geometry, sweep and
// tree specs at the C1 route. Checks 3, 4 and 10 run here on the full table with the geometry spec's own
// measuring code (geometry-probe.ts and src/browser/quality.js).
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { readSandboxState, seedIndexPath } from "../sandbox-state";
import { probe, sizeCheckArgs, type ProbeArgs, type ProbeResult } from "./geometry-probe";
import { loadBrowserInputs, thresholdValue } from "./inputs";

const state = readSandboxState();
const inputs = loadBrowserInputs(seedIndexPath(state));
const num = (name: string) => thresholdValue(inputs.thresholds, name) as number;
/** One layout unit of tolerance (1/64 px), as the geometry probe uses. */
const EPS = 1 / 64;

type Size = "phone" | "tablet";

/** The path of a flows-table page state in the seed index (C1, C16). */
function pathOf(pageState = "loaded"): string {
  const v = inputs.views.find((x) => x.id === "flows-table");
  const ps = v?.page_states?.find((p) => p.name === pageState);
  if (!ps) throw new Error(`the seed index has no flows-table.${pageState}`);
  return ps.path;
}
/** The full table of a page state, with extra parameters. */
const tableOf = (pageState = "loaded", extra = ""): string => `${pathOf(pageState)}?view=all${extra ? `&${extra}` : ""}`;
const PAGE_STATES = ["loaded", "empty", "stale", "not-measured"] as const;

/** Loads a page and waits for it to settle: load, network quiet for a moment, fonts. */
async function open(page: Page, p: string): Promise<void> {
  await page.goto(p, { waitUntil: "load", timeout: 90_000 });
  await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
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

const cards = (page: Page): Locator => page.locator(".flows-table tbody tr[data-flow-id]");
const card = (page: Page, name: string): Locator => cards(page).filter({ has: page.locator("th.flow-name a", { hasText: name }) });
const isShown = (l: Locator): Promise<boolean> => l.evaluate((e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== "hidden");
/** The data-mi of every rendered member cell (and caption part) in the table. */
const shownMi = (page: Page): Promise<string[]> =>
  page.locator(".flows-table [data-mi]").evaluateAll((els) => els.filter((e) => e.getClientRects().length > 0).map((e) => e.getAttribute("data-mi") ?? ""));
/** The rendered cells of a card, in order: [data-col or "name", card label text, top, bottom]. */
function cardCells(row: Locator): Promise<{ col: string; label: string; top: number; bottom: number }[]> {
  return row.evaluate((tr) =>
    Array.from(tr.children)
      .filter((c) => c.getClientRects().length > 0)
      .map((c) => {
        const r = c.getBoundingClientRect();
        return { col: c.getAttribute("data-col") ?? (c.tagName === "TH" ? "name" : ""), label: c.querySelector(":scope > .card-label")?.textContent ?? "", top: r.top, bottom: r.bottom };
      }));
}
const noSideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const openViewOptions = (page: Page) => page.locator("details.view-options > summary").click();

/** src/browser/quality.js, as geometry.spec.ts reads it (checks 2, 9 and 10). */
const QUALITY_SRC = fs.readFileSync(path.join(__dirname, "..", "..", "..", "src", "browser", "quality.js"), "utf8").trim();
async function measure(page: Page, args: ProbeArgs): Promise<ProbeResult> {
  if (args.check !== 10) return page.evaluate(probe, args);
  return page.evaluate<ProbeResult>(`(function () { window.scrollTo(0, 0); return (${QUALITY_SRC})().probe(${JSON.stringify(args)}); })()`);
}
async function expectCheck(page: Page, args: ProbeArgs, what: string): Promise<void> {
  const r = await measure(page, args);
  expect(r.broken, `${what}: measurable`).toBeNull();
  expect(r.problems, what).toEqual([]);
}

// ---------- phone (390x844): 6.1 ----------

assertion("flows-table.phone.one-dom", ["phone", "tablet"], async (page) => {
  // The served HTML holds one table and each flow once; the phone layout restyles that table.
  const res = await page.request.get(tableOf("loaded", "auto=1"));
  expect(res.status()).toBe(200);
  const html = await res.text();
  expect(html.match(/<table\b/g)?.length, "one table").toBe(1);
  const ids = [...html.matchAll(/<tr[^>]* data-flow-id="([^"]+)"/g)].map((m) => m[1]);
  expect(ids.length).toBeGreaterThan(0);
  expect(new Set(ids).size, "each flow renders once").toBe(ids.length);
  expect(ids.length, "at most one page of flows").toBeLessThanOrEqual(100);
  await open(page, tableOf("loaded", "auto=1"));
  await expect(page.locator("table.flows-table.card-table")).toHaveCount(1);
  expect(await cards(page).count()).toBe(ids.length);
});

assertion("flows-table.phone.one-member", ["phone"], async (page) => {
  const extra = "curves=none&group=kind&auto=1&sort=m0:path.steps:desc";
  await open(page, tableOf("loaded", extra));
  expect(new Set(await shownMi(page)), "only member 0's cells show").toEqual(new Set(["0"]));
  await openViewOptions(page);
  const tabs = page.locator("details.view-options .view-options-body nav[aria-label='Members'] a.tab");
  const n = await tabs.count();
  expect(n).toBeGreaterThan(1);
  for (let i = 0; i < n; i++) {
    const href = new URL((await tabs.nth(i).getAttribute("href"))!, state.base_url);
    const q = href.searchParams;
    // Each tab keeps curves, columns (default: absent), sort (carried to that member), grouping and auto flows.
    expect(q.get("curves"), `tab ${i} keeps curves`).toBe("none");
    expect(q.get("group"), `tab ${i} keeps grouping`).toBe("kind");
    expect(q.get("auto"), `tab ${i} keeps auto flows`).toBe("1");
    expect(q.get("sort"), `tab ${i} keeps the sort`).toBe(`m${i}:path.steps:desc`);
    expect(q.get("member"), `tab ${i} names its member`).toBe(i === 0 ? null : String(i));
    expect(q.get("page"), `tab ${i} resets page`).toBeNull();
  }
  await expect(tabs.nth(0)).toHaveAttribute("aria-current", "page");
  await Promise.all([page.waitForURL(/member=2/), tabs.nth(2).click()]);
  await page.waitForLoadState("load");
  await expect(page.locator("table.flows-table")).toHaveAttribute("data-phone-member", "2");
  expect(new Set(await shownMi(page)), "only member 2's cells show").toEqual(new Set(["2"]));
  await openViewOptions(page);
  await expect(tabs.nth(2)).toHaveAttribute("aria-current", "page");
  for (let i = 0; i < n; i++) if (i !== 2) await expect(tabs.nth(i)).not.toHaveAttribute("aria-current", "page");
});

assertion("flows-table.phone.default-member", ["phone"], async (page) => {
  await open(page, tableOf());
  const first = await page.locator("details.view-options nav[aria-label='Members'] a.tab").first().getAttribute("data-member");
  await expect(page.locator("table.flows-table")).toHaveAttribute("data-phone-member", "0");
  await expect(page.locator("details.view-options nav[aria-label='Members'] a.tab").first()).toHaveAttribute("aria-current", "page");
  expect(new Set(await shownMi(page))).toEqual(new Set(["0"]));
  // The caption and the View options summary name that member.
  await expect(page.locator(".flows-table caption")).toContainText(first!, { useInnerText: true });
  await expect(page.locator(".view-options-summary")).toContainText(first!);
});

assertion("flows-table.phone.member-from-one-dom", ["phone"], async (page) => {
  // Five members or fewer: every member's cells are served; data-phone-member picks the one shown.
  const html = await (await page.request.get(tableOf("loaded", "member=3"))).text();
  const mi = new Set([...html.matchAll(/data-mi="(\d+)"/g)].map((m) => m[1]));
  expect(mi.size, "every member's cells are in the page").toBeGreaterThan(1);
  expect(html).toContain('data-phone-member="3"');
  await open(page, tableOf("loaded", "member=3"));
  expect(new Set(await shownMi(page))).toEqual(new Set(["3"]));
  // Out of range: the first member, never echoed.
  await open(page, tableOf("loaded", "member=99"));
  await expect(page.locator("table.flows-table")).toHaveAttribute("data-phone-member", "0");
});

assertion("flows-table.phone.member-tabs-shown", ["phone"], async (page) => {
  await open(page, tableOf());
  const nav = page.locator("details.view-options .view-options-body nav[aria-label='Members']");
  await expect(nav).toHaveCount(1);
  await expect(nav).toBeHidden(); // inside the closed disclosure
  await openViewOptions(page);
  await expect(nav).toBeVisible();
  expect(await nav.locator("a.tab").count()).toBe(await page.locator("thead tr.group-head th[data-member]").count());
});

assertion("flows-table.phone.card-order", ["phone"], async (page) => {
  await open(page, tableOf("loaded", "curves=none"));
  const row = card(page, "Create a report");
  const link = row.locator("th.flow-name a");
  const tag = row.locator("th.flow-name [data-kind-tag]");
  const id = row.locator("th.flow-name .flow-id");
  const [lb, tb, ib] = [await link.boundingBox(), await tag.boundingBox(), await id.boundingBox()];
  expect(lb && tb && ib).toBeTruthy();
  // Line 1: the name and the kind tag (the tag wraps under the name only when it does not fit); line 2: the id.
  expect(tb!.y, "the kind tag is above the id").toBeLessThan(ib!.y);
  expect(lb!.y).toBeLessThan(ib!.y);
  const cells = await cardCells(row);
  expect(cells[0].col).toBe("name");
  expect(cells[1].col, "the shown member's status second").toBe("status");
  const scores = cells.findIndex((c) => c.col === "family:path" || c.col === "complexity");
  expect(scores, "Scores last").toBeGreaterThan(1);
  for (const c of cells.slice(2, scores)) expect(c.col).toMatch(/^(path\.|timings\.)/);
  for (const c of cells.slice(scores)) expect(c.col).toMatch(/^(family:path|complexity)$/);
  for (let i = 1; i < cells.length; i++) expect(cells[i].top, `${cells[i].col} under ${cells[i - 1].col}`).toBeGreaterThanOrEqual(cells[i - 1].bottom - EPS);
  // The name cell takes the shared card rule (globals.css) over the tables' row-header rules, and a card has
  // no rule between members.
  const name = row.locator("th.flow-name");
  for (const [prop, value] of [["position", "static"], ["padding-left", "0px"], ["border-bottom-width", "0px"], ["min-width", "0px"]] as const) {
    await expect(name).toHaveCSS(prop, value);
  }
  await expect(row.locator(".member-start").first()).toHaveCSS("border-left-width", "0px");
});

assertion("flows-table.phone.kind-tag", ["phone"], async (page) => {
  await open(page, tableOf("loaded", "auto=1"));
  for (const row of await cards(page).all()) {
    const kind = await row.getAttribute("data-kind");
    const onCard = row.locator("th.flow-name [data-kind-tag]");
    await expect(onCard).toBeVisible();
    await expect(onCard).toHaveText(kind!);
    await expect(onCard).toHaveClass("tag");
    await expect(row.locator('td[data-col="kind"]')).toBeHidden();
  }
});

assertion("flows-table.phone.card-not-found", ["phone"], async (page) => {
  await open(page, tableOf());
  const row = card(page, "Export the archive");
  const status = row.locator('td[data-mi="0"][data-col="status"][data-status="not-found"]');
  await expect(status).toBeVisible();
  const badge = status.locator('[data-badge="not-found"]');
  await expect(badge).toHaveText("not found");
  const why = status.locator(".flow-error");
  await expect(why).toBeVisible();
  expect((await why.boundingBox())!.y, "the reason sits under the badge").toBeGreaterThanOrEqual((await badge.boundingBox())!.y + (await badge.boundingBox())!.height - EPS);
  const cols = (await cardCells(row)).map((c) => c.col);
  expect(cols.filter((c) => c.startsWith("path.") || c.startsWith("timings.")), "no value rows").toEqual([]);
});

assertion("flows-table.phone.card-scores", ["phone"], async (page) => {
  await open(page, tableOf("loaded", "curves=none"));
  const cells = await cardCells(card(page, "Create a report"));
  const last = cells.slice(-2);
  expect(last.map((c) => c.col)).toEqual(["family:path", "complexity"]);
  expect(last.map((c) => c.label)).toEqual(["Scores · Path cost", "Scores · Complexity"]);
  for (const col of ["family:path", "complexity"]) {
    const td = card(page, "Create a report").locator(`td[data-mi="0"][data-col="${col}"]`);
    await expect(td).toHaveText(/not yet calibrated|\d/, { useInnerText: true });
  }
});

assertion("flows-table.phone.card-b-seconds", ["phone"], async (page) => {
  await open(page, tableOf("loaded", "cols=path.steps,path.clicks,path.typing,path.seconds,timings.B,families,complexity"));
  let seen = 0;
  for (const row of await cards(page).all()) {
    const td = row.locator('td[data-mi="0"][data-col="timings.B"]');
    if ((await td.count()) === 0) continue; // a not-found member spans its group
    seen++;
    await expect(td.locator(":scope > .card-label")).toHaveText("B seconds · relative");
    await expect(td.locator('[data-palette="score"]'), "B seconds never takes the score palette").toHaveCount(0);
    const words = td.getByText("engine B not measured", { exact: true });
    if ((await words.count()) > 0) await expect(td.locator('[data-palette="relative"]')).toHaveCount(0);
    else await expect(td).toContainText("relative/predicted");
  }
  expect(seen).toBeGreaterThan(0);
  // The legend that says what "relative" means stays visible.
  await expect(page.locator(".context-bar .scale-legend [data-legend-relative]")).toBeVisible();
});

assertion("flows-table.phone.all-values", ["phone"], async (page) => {
  await open(page, tableOf("loaded", "curves=none"));
  await expect(page.locator(".flows-table .card-more, .flows-table .card-rest")).toHaveCount(0);
  const row = card(page, "Create a report");
  const wanted = await row.locator('td[data-mi="0"]').evaluateAll((els) => els.map((e) => e.getAttribute("data-col")));
  const shown = (await cardCells(row)).map((c) => c.col).filter((c) => c !== "name");
  expect(shown).toEqual(wanted);
});

assertion("flows-table.phone.sort-select", ["phone"], async (page) => {
  await open(page, tableOf("loaded", "curves=none&group=kind&member=2&page=2"));
  const form = page.locator("form.sort-select");
  await expect(form).toBeVisible();
  const select = form.locator("select[name='sort']");
  const values = await select.locator("option").evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
  expect(values).toContain("name:asc");
  expect(values).toContain("kind:asc");
  expect(values).toContain("m2:status:asc");
  expect(values).toContain("m2:path.steps:desc");
  expect(values.filter((v) => /^m\d/.test(v)).every((v) => v.startsWith("m2:")), "only the shown member's columns").toBe(true);
  await select.selectOption("m2:path.steps:desc");
  await Promise.all([page.waitForURL(/sort=m2/), form.getByRole("button", { name: "Sort" }).click()]);
  const q = new URL(page.url()).searchParams;
  expect(q.get("sort")).toBe("m2:path.steps:desc");
  expect(q.get("page"), "page resets to 1").toBeNull();
  expect([q.get("curves"), q.get("group"), q.get("member"), q.get("view")]).toEqual(["none", "kind", "2", "all"]);
  await page.waitForLoadState("load");
  await expect(page.locator("form.sort-select select[name='sort']")).toHaveValue("m2:path.steps:desc");
  // Focus after the sort: the select (autofocus on the reloaded page).
  await expect(page.locator("form.sort-select select[name='sort']")).toBeFocused();
});

assertion("flows-table.phone.card-grouped", ["phone"], async (page) => {
  await open(page, tableOf("loaded", "group=kind&auto=1"));
  const bands = page.locator(".flows-table tbody tr.card-band");
  const n = await bands.count();
  expect(n).toBeGreaterThan(0);
  for (const b of await bands.all()) {
    await expect(b).toBeVisible();
    await expect(b).toHaveText(/^(config|accepted suggestion|joined|auto) · \d+ flows?$/);
    // The band comes first in its kind's group, before its cards.
    const firstCard = b.locator("xpath=following-sibling::tr[1]");
    expect((await firstCard.boundingBox())!.y).toBeGreaterThanOrEqual((await b.boundingBox())!.y);
  }
});

assertion("flows-table.all.note-075", ["phone", "tablet"], async (page, size) => {
  await open(page, tableOf());
  // No 0.7rem size is left in the view's stylesheets, and no text on the full table is under text_min_rem.
  const small = await page.evaluate(() => {
    const out: string[] = [];
    const walk = (rules: CSSRuleList) => {
      for (const r of Array.from(rules)) {
        if (r instanceof CSSStyleRule && /font-size:\s*0\.7rem/.test(r.style.cssText)) out.push(r.selectorText);
        else if ("cssRules" in r) walk((r as CSSGroupingRule).cssRules);
      }
    };
    for (const s of Array.from(document.styleSheets)) walk(s.cssRules);
    return out;
  });
  expect(small).toEqual([]);
  if (size === "tablet") {
    const note = page.locator("thead .th-note").first();
    const px = await note.evaluate((e) => parseFloat(getComputedStyle(e).fontSize) / parseFloat(getComputedStyle(document.documentElement).fontSize));
    expect(px).toBeGreaterThanOrEqual(num("text_min_rem") - EPS);
  }
  await expectCheck(page, sizeCheckArgs(3, inputs.sizes[size].touch, num), `check 3 on the full table at ${size}`);
});

assertion("flows-table.phone.aria-labelled-values", ["phone"], async (page) => {
  await open(page, tableOf("loaded", "curves=none"));
  const row = card(page, "Create a report");
  const member = await page.locator("details.view-options nav[aria-label='Members'] a.tab").first().getAttribute("data-member");
  // The card's aria snapshot: one line per value cell, in the card's order (the header row is out of the tree).
  const snapshot = await row.ariaSnapshot();
  const announced = snapshot.split("\n").map((l) => l.match(/^\s*- (?:cell|gridcell) "(.*)":?$/)?.[1]).filter((x): x is string => x !== undefined);
  const cells = (await cardCells(row)).filter((c) => c.col !== "name");
  expect(cells.length).toBeGreaterThan(3);
  expect(announced.length, `one entry per value cell in:\n${snapshot}`).toBe(cells.length);
  cells.forEach((c, i) => {
    expect(c.label, `${c.col} has a card label`).not.toBe("");
    // Its column name first, exactly once, then the value's own text.
    expect(announced[i].startsWith(`${c.label} `), `${c.col}: "${announced[i]}" begins with "${c.label}"`).toBe(true);
    expect(announced[i].split(c.label).length - 1, `${c.col}: "${c.label}" once`).toBe(1);
    expect(announced[i].length).toBeGreaterThan(c.label.length + 1);
  });
  // The member it belongs to is named (the status label).
  expect(announced[0]).toContain(`Status · ${member}`);
});

assertion("flows-table.phone.first-data-on-first-screen", ["phone"], async (page) => {
  await open(page, tableOf());
  const top = await cards(page).first().evaluate((e) => e.getBoundingClientRect().top + window.scrollY);
  expect(top).toBeLessThan(inputs.sizes.phone.height);
});

assertion("flows-table.phone.state-loaded", ["phone"], async (page) => {
  await open(page, tableOf());
  const details = page.locator("section.context-bar details.view-options");
  await expect(details).not.toHaveAttribute("open", "");
  const summary = details.locator("summary");
  expect((await summary.boundingBox())!.height).toBeGreaterThanOrEqual(num("target_min_px") - EPS);
  await expect(summary.locator(".view-options-label")).toHaveText("View options");
  // The set's name first (the back link folds under the set tabs on this page), then the member, curves and preset.
  await expect(summary.locator(".view-options-summary")).toHaveText(/^\S.* · .* · .* · .*/);
  const legend = page.locator("section.context-bar > .scale-legend");
  await expect(legend).toBeVisible();
  // Region order: View options, legend, sort form, caption, cards.
  const order = await page.evaluate(() =>
    ["details.view-options", "section.context-bar > .scale-legend", "form.sort-select", ".flows-table caption", ".flows-table tbody tr[data-flow-id]"]
      .map((s) => document.querySelector(s)!.getBoundingClientRect().top));
  for (let i = 1; i < order.length; i++) expect(order[i]).toBeGreaterThan(order[i - 1]);
  await expect(page.locator(".flows-table thead")).toBeHidden();
});

assertion("flows-table.phone.state-not-measured", ["phone"], async (page) => {
  await open(page, tableOf("not-measured"));
  const notice = page.locator('.notice[data-page-state="not-measured"]');
  await expect(notice).toBeVisible();
  const legend = page.locator("section.context-bar > .scale-legend");
  if ((await legend.count()) > 0) expect((await notice.boundingBox())!.y).toBeGreaterThan((await legend.boundingBox())!.y);
  // The not-measured member's cards: name, id, kind and the "not measured" status, no values.
  const names = await page.locator("details.view-options nav[aria-label='Members'] a.tab").evaluateAll((as) => as.map((a) => a.getAttribute("data-member") ?? ""));
  const text = (await notice.innerText()).replace(/^Not measured yet: /, "");
  const i = names.findIndex((n) => text.startsWith(n));
  expect(i).toBeGreaterThanOrEqual(0);
  await open(page, tableOf("not-measured", `member=${i}`));
  const rows = await cards(page).all();
  expect(rows.length).toBeGreaterThan(0);
  for (const row of rows) {
    await expect(row.locator("th.flow-name .flow-id")).toBeVisible();
    await expect(row.locator("th.flow-name [data-kind-tag]")).toBeVisible();
    const status = row.locator(`td[data-mi="${i}"][data-col="status"]`);
    await expect(status).toBeVisible();
    await expect(status).toContainText("not measured");
    expect((await cardCells(row)).some((c) => c.col.startsWith("path."))).toBe(false);
  }
});

assertion("flows-table.phone.state-stale", ["phone"], async (page) => {
  await open(page, tableOf("stale"));
  const h1 = page.locator("h1");
  const badge = page.locator(".title-row .badge-stale");
  await expect(badge).toBeVisible();
  expect((await badge.boundingBox())!.y).toBeGreaterThanOrEqual((await h1.boundingBox())!.y);
  // The values stay.
  expect(await page.locator('.flows-table tbody td[data-mi="0"][data-col^="path."]').count()).toBeGreaterThan(0);
});

assertion("flows-table.phone.state-empty", ["phone"], async (page) => {
  await open(page, tableOf("empty"));
  const sentence = page.locator("[data-no-declared], [data-no-flows]").first();
  await expect(sentence).toBeVisible();
  const legend = page.locator("section.context-bar > .scale-legend");
  if ((await legend.count()) > 0) expect((await sentence.boundingBox())!.y).toBeGreaterThan((await legend.boundingBox())!.y);
  // The auto-flows toggle stays inside View options.
  await expect(page.locator("details.view-options [data-auto-toggle]")).toHaveCount(1);
});

test.describe("checks 1, 4 and 10 on the full table (story criteria 5 and 8)", () => {
  assertion("flows-table.phone.no-sideways-five-members (check 1 and check 10)", ["phone"], async (page) => {
    for (const ps of PAGE_STATES) {
      await open(page, tableOf(ps));
      expect(await noSideways(page), `${ps}: no sideways scroll`).toBeLessThanOrEqual(1);
      await expectCheck(page, { check: 10, touch: true }, `${ps}: check 10`);
      await openViewOptions(page);
      const columns = page.locator("details.view-options .column-picker > button");
      if ((await columns.count()) > 0) {
        await columns.click();
        await expect(page.locator(".column-picker-panel")).toBeVisible();
      }
      expect(await noSideways(page), `${ps}: no sideways scroll with View options and Columns open`).toBeLessThanOrEqual(1);
    }
  });

  assertion("flows-table.phone.no-sticky (check 4)", ["phone"], async (page) => {
    await open(page, tableOf());
    await expectCheck(page, { check: 4, touch: true, stickyMax: num("sticky_max_fraction.phone"), viewport: inputs.sizes.phone }, "check 4 at phone");
  });
});

// ---------- tablet (768x1024): 6.2 ----------

assertion("flows-table.tablet.table-kept", ["tablet"], async (page) => {
  await open(page, tableOf());
  await expect(page.locator("table.flows-table")).toHaveCSS("display", "table");
  await expect(page.locator(".flows-table thead")).toBeVisible();
  const members = page.locator("thead tr.group-head th[data-member]");
  expect(await members.count()).toBeGreaterThan(1);
  for (const m of await members.all()) await expect(m).toBeAttached();
  const region = page.locator(".table-scroll[role='region']");
  await expect(region).toHaveAttribute("tabindex", "0");
  // The edge hint: the region is wider inside than its box, and draws its bands as backgrounds.
  expect(await region.evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(true);
  expect(await region.evaluate((e) => getComputedStyle(e).backgroundImage)).toContain("linear-gradient");
  expect(await noSideways(page)).toBeLessThanOrEqual(1);
});

assertion("flows-table.tablet.sticky-third", ["tablet"], async (page) => {
  for (const ps of ["loaded", "stale"]) {
    await open(page, tableOf(ps));
    await expectCheck(page, { check: 4, touch: true, stickyMax: num("sticky_max_fraction.tablet"), viewport: inputs.sizes.tablet }, `check 4 at tablet, ${ps}`);
  }
});

assertion("flows-table.tablet.targets-44", ["tablet"], async (page) => {
  await open(page, tableOf());
  const min = num("target_min_px");
  for (const sel of [".flows-table thead .sort-btn", ".flows-table tbody tr[data-flow-id]"]) {
    const hs = await page.locator(sel).evaluateAll((els) => els.filter((e) => e.getClientRects().length > 0).map((e) => e.getBoundingClientRect().height));
    expect(hs.length, sel).toBeGreaterThan(0);
    for (const h of hs) expect(h, sel).toBeGreaterThanOrEqual(min - EPS);
  }
});

assertion("flows-table.tablet.no-cards", ["tablet"], async (page) => {
  await open(page, tableOf("loaded", "member=3"));
  await expect(page.locator("form.sort-select")).toBeHidden();
  await expect(page.locator(".flows-table .card-label").first()).toBeHidden();
  await expect(page.locator(".context-bar nav[aria-label='Members']")).toBeHidden();
  // No member at a time: `member` changes nothing at five members or fewer.
  const all = new Set(await page.locator(".flows-table tbody [data-mi]").evaluateAll((els) => els.map((e) => e.getAttribute("data-mi"))));
  expect(new Set(await shownMi(page).then((x) => x.filter((v) => v !== "")))).toEqual(all);
  expect(all.size).toBeGreaterThan(1);
  for (const row of await cards(page).all()) await expect(row).toHaveCSS("display", "table-row");
  expect(await isShown(page.locator('.flows-table td[data-col="kind"]').first())).toBe(true);
});

assertion("flows-table.tablet.page-states", ["tablet"], async (page) => {
  for (const ps of PAGE_STATES) {
    await open(page, tableOf(ps));
    await expect(page.locator("h1")).toHaveText(/^Flows · \d+$/);
    expect(await noSideways(page), `${ps}: no sideways page scroll`).toBeLessThanOrEqual(1);
    // At 721 px and wider the View options disclosure is not drawn: its controls sit inline in the bar.
    await expect(page.locator("details.view-options > summary")).toBeHidden();
    await expect(page.locator("details.view-options [data-curves-select]")).toBeVisible();
  }
  await open(page, tableOf("not-measured"));
  await expect(page.locator('.notice[data-page-state="not-measured"]')).toBeVisible();
});
