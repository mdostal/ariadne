// ui-viewport-compare: Viewport compare at /sets/<setId>/compare (G1 brief view 3b) on the production
// standalone build: the three column states (match, no match, several matches with the pick in the
// URL), per-class relative colour against leafQuantiles run node-side, the test curves' score pills,
// presets, the "Compare viewports" entry links, axe in light and dark, 404s, the XSS harness and no
// tracked-file writes.
// Spec: .pHive/epics/ui-complexity-scoring/specs/ui-viewport-compare.feature
//
// beforeAll writes the compare fixture set (fixtures/make-compare-set.ts: desktop, tablet and mobile
// members, measured, every state with a copy of set A's desktop start screenshot); afterAll removes it,
// so the other specs see the runs root unchanged.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { quintileBin } from "../lib/scale";
import type { RunsSummary } from "./fixtures/make-runs";
import { E2E_HOME, E2E_RUNS, RUNS_SUMMARY } from "./env";
import { armXss, expectNoXss, HOSTILE_TEXT, XSS_SNAPSHOT_ID, XSS_STATE_ID } from "./fixtures/hostile";
import { CMP_MEMBERS, CMP_SET_ID, cmpSnapshot, DA, DB, DC, DX, HOSTILE_ROUTE, MA, MC, MX, TA, TB1, TB2, TC, TX1, TX2 } from "./fixtures/compare-set";
import { axe, raw } from "./helpers";

test.describe.configure({ mode: "serial" });

const UI = path.resolve(__dirname, "..");
const REPO = path.dirname(UI);
const TEST_CURVES = "scoring-curves@0-test";
const DESKTOP = cmpSnapshot("desktop");
const TABLET = cmpSnapshot("tablet");
const MOBILE = cmpSnapshot("mobile");
const COMPARE = `/sets/${CMP_SET_ID}/compare`;
const compareUrl = (state: string, extra = ""): string => `${COMPARE}?snapshot=${DESKTOP}&state=${state}${extra}`;
/** The hostile strings the compare view shows as literal text (route in the h1, titles in captions and the chooser). */
const SHOWN = [HOSTILE_TEXT, HOSTILE_ROUTE, `${HOSTILE_TEXT} two`];
const SIZES = { desktop: "desktop 1440×900", tablet: "tablet 768×1024", mobile: "mobile 390×844" } as const;

let gitBefore = "";
/** axe violations over this file's scans (the story's metric ui.axe_violations.viewport_compare). */
let violations = 0;

const gitStatus = (): string => spawnSync("git", ["status", "--porcelain"], { cwd: REPO, encoding: "utf8" }).stdout;
const runs = (): RunsSummary => JSON.parse(fs.readFileSync(RUNS_SUMMARY, "utf8")) as RunsSummary;
const removeCompareSet = (): void => {
  for (const p of [path.join(E2E_RUNS, "sets", CMP_SET_ID), ...CMP_MEMBERS.map((m) => path.join(E2E_RUNS, m.snapshotId))]) {
    fs.rmSync(p, { recursive: true, force: true });
  }
};

test.beforeAll(() => {
  gitBefore = gitStatus();
  removeCompareSet();
  const r = spawnSync(process.execPath, ["--import", "tsx", "ui/e2e/fixtures/make-compare-set.ts", E2E_RUNS, runs().fixture.id], {
    cwd: REPO, encoding: "utf8", timeout: 120_000, env: { ...process.env, ARIADNE_RUNS: E2E_RUNS },
  });
  expect(r.status, `${r.stdout}${r.stderr}`).toBe(0);
});

test.afterAll(() => {
  removeCompareSet();
  console.log(`[metric] ui.axe_violations.viewport_compare = ${violations}`);
});

/** leafQuantiles for the compare set's `viewportClass` at `scope`, run node-side through the read library. */
const quantileCache = new Map<string, Record<string, Record<string, number>>>();
function quantiles(viewportClass: string, scope: "fold" | "page"): Record<string, Record<string, number>> {
  const key = `${viewportClass}|${scope}`;
  const hit = quantileCache.get(key);
  if (hit) return hit;
  const r = spawnSync(process.execPath, ["--import", "tsx", "ui/e2e/fixtures/make-compare-set.ts", "--quantiles", E2E_RUNS, E2E_HOME, viewportClass, scope], {
    cwd: REPO, encoding: "utf8", timeout: 120_000,
  });
  expect(r.status, r.stderr).toBe(0);
  const out = JSON.parse(r.stdout.trim().split("\n").pop() ?? "") as Record<string, Record<string, number>>;
  quantileCache.set(key, out);
  return out;
}

const SCHEMES = ["light", "dark"] as const;
async function expectAxeClean(page: Page, what: string): Promise<void> {
  for (const colorScheme of SCHEMES) {
    await page.emulateMedia({ colorScheme });
    const v = await axe(page);
    violations += v.length;
    expect(v, `${what} (${colorScheme})`).toEqual([]);
  }
  await page.emulateMedia({ colorScheme: "light" });
}

/** Loads the compare view and waits until it has hydrated (every thumbnail marks itself ready). */
async function open(page: Page, url: string): Promise<void> {
  const res = await page.goto(url);
  expect(res?.status(), url).toBe(200);
  const thumbs = page.locator(".compare-shots .thumb, .compare-shots [data-thumb-missing]");
  const n = await thumbs.count();
  for (let i = 0; i < n; i++) await expect(thumbs.nth(i)).toHaveAttribute("data-ready", "");
}

const shot = (page: Page, member: string): Locator => page.locator(`tr.compare-shots td[data-member="${member}"]`);
const leafTd = (page: Page, leafId: string, member: string): Locator => page.locator(`tr[data-leaf="${leafId}"] td[data-member="${member}"]`);
const memberHeaders = (page: Page): Promise<string[]> =>
  page.locator("thead th[data-member]").evaluateAll((els) => els.map((e) => e.getAttribute("data-member") ?? ""));

/** Headings, caption and column headers never say "same state" (the helper sentence says "not the same state"). */
async function expectSameRouteWording(page: Page): Promise<void> {
  const texts = [
    await page.locator("h1").innerText(),
    await page.locator(".compare-table caption").innerText(),
    ...(await page.locator("thead th").allInnerTexts()),
    ...(await page.locator(".compare-shots td").allInnerTexts()),
  ];
  for (const t of texts) expect(t, t).not.toMatch(/\bsame[\s-]state/i);
}

// ---------- AC1: one match in every member ----------

test.describe("Viewport compare", () => {
  test("AC1: three columns in set order with size, 'from here', thumbnails and leaf values with units, under 'same route'", async ({ page }) => {
    await open(page, compareUrl(DA, "&curves=none"));
    await expect(page.locator("h1")).toHaveText("Same route · /a");
    expect(await memberHeaders(page)).toEqual(["desktop", "tablet", "mobile"]);
    for (const [name, size] of Object.entries(SIZES)) await expect(page.locator(`thead th[data-member="${name}"]`)).toContainText(size);
    await expect(page.locator('thead th[data-member="desktop"] [data-from-here]')).toHaveText("from here");
    await expect(page.locator("thead [data-from-here]")).toHaveCount(1);

    const expected = [
      { member: "desktop", snapshot: DESKTOP, state: DA, title: "Pricing A", controls: 3 },
      { member: "tablet", snapshot: TABLET, state: TA, title: "Pricing A at tablet", controls: 6 },
      { member: "mobile", snapshot: MOBILE, state: MA, title: "Pricing A at mobile", controls: 1 },
    ];
    for (const e of expected) {
      const td = shot(page, e.member);
      await expect(td).toHaveAttribute("data-state-id", e.state);
      const img = td.locator("img[data-thumb]");
      await expect(img).toHaveAttribute("src", `/api/screenshot/${e.snapshot}/${e.state}`);
      await expect(img).toHaveAttribute("alt", `${SIZES[e.member as keyof typeof SIZES]} screenshot of “${e.title}”`);
      // Thumbnails are lazy (perf-screenshot-route): one loads once it is near the viewport.
      await img.scrollIntoViewIfNeeded();
      await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), { message: `${e.member} thumbnail loaded` }).toBe(true);
      await expect(td.locator("a.thumb")).toHaveAttribute("href", `/snapshots/${e.snapshot}/states/${e.state}?curves=none`);
      // The selected leaves (Overview preset) with units: items.controls at the fold.
      await expect(leafTd(page, "items.controls", e.member)).toHaveAttribute("data-raw", String(e.controls));
      await expect(leafTd(page, "items.controls", e.member)).toContainText(`${e.controls} controls`);
    }
    // The Overview preset's leaves, each a row with one cell per member.
    for (const leaf of ["items.controls", "items.actions", "items.inputs", "items.links", "groupings.clusters", "groupings.landmarks"]) {
      await expect(page.locator(`tr[data-leaf="${leaf}"] td[data-member]`)).toHaveCount(3);
    }
    await expectSameRouteWording(page);
  });

  // ---------- AC2 and AC3: no match, several matches ----------

  test("AC2: a member with no same-route state shows 'no same-route state in mobile' and no values", async ({ page }) => {
    await open(page, compareUrl(DB, "&curves=none"));
    await expect(page.locator("h1")).toHaveText("Same route · /b");
    const mobile = shot(page, "mobile");
    await expect(mobile).toHaveAttribute("data-column", "no-match");
    await expect(mobile).toContainText("no same-route state in mobile");
    await expect(mobile.locator("img, a")).toHaveCount(0);
    const cells = page.locator('tr[data-leaf] td[data-member="mobile"]');
    expect(await cells.count()).toBeGreaterThan(0);
    await expect(page.locator('tr[data-leaf] td[data-member="mobile"]:not([data-empty])')).toHaveCount(0);
    await expect(page.locator('tr[data-leaf] td[data-member="mobile"] [data-palette]')).toHaveCount(0);
    await expect(page.locator('tbody[data-family="scores"] td[data-member="mobile"]:not([data-empty])')).toHaveCount(0);
    await expectSameRouteWording(page);
  });

  test("AC3: two same-route states show the chooser; picking fills the column and writes pick.<snapshot>=<state> to the URL", async ({ page }) => {
    await open(page, compareUrl(DB, "&curves=none"));
    const tablet = shot(page, "tablet");
    await expect(tablet).toHaveAttribute("data-column", "several");
    // Mobile addendum 8.1: the visible text "Pick 1 of 2", the name naming the viewport.
    const button = tablet.getByRole("button", { name: "Pick 1 of 2 same-route states in tablet 768×1024", exact: true });
    await expect(button).toHaveText(/^Pick 1 of 2/);
    await expect(button).toHaveAttribute("aria-expanded", "false");
    // No values until a state is picked.
    await expect(tablet.locator("img")).toHaveCount(0);
    await expect(tablet).toContainText("Pick one of the 2 same-route states to fill this column.");
    await expect(page.locator('tr[data-leaf] td[data-member="tablet"]:not([data-empty])')).toHaveCount(0);

    await button.click();
    await expect(button).toHaveAttribute("aria-expanded", "true");
    const options = tablet.locator(".switcher-options a");
    await expect(options).toHaveCount(2);
    await expect(options.nth(0)).toContainText("Plans B, compact");
    await expect(options.nth(0)).toContainText(TB1.slice(0, 8));
    await expect(options.nth(1)).toContainText("Plans B, menu open");
    await expect(options.nth(1)).toContainText(TB2.slice(0, 8));

    await options.nth(1).click();
    await expect(page).toHaveURL(new RegExp(`[?&]pick\\.${TABLET}=${TB2}(&|$)`));
    await expect(shot(page, "tablet")).toHaveAttribute("data-state-id", TB2);
    await expect(leafTd(page, "items.controls", "tablet")).toHaveAttribute("data-raw", "7");
    await expect(shot(page, "tablet").locator("img[data-thumb]")).toHaveAttribute("src", `/api/screenshot/${TABLET}/${TB2}`);
    await expect(shot(page, "tablet").locator("img[data-thumb]")).toHaveAttribute("alt", "tablet 768×1024 screenshot of “Plans B, menu open”");

    // Shareable: the same URL, loaded fresh, shows the same column; the pick is marked current in the chooser.
    const shared = page.url();
    await open(page, shared);
    await expect(shot(page, "tablet")).toHaveAttribute("data-state-id", TB2);
    await shot(page, "tablet").getByRole("button").click();
    await expect(shot(page, "tablet").locator(`a[data-match="${TB2}"]`)).toHaveAttribute("aria-current", "true");
    await expect(shot(page, "tablet").locator(`a[data-match="${TB1}"]`)).not.toHaveAttribute("aria-current", /.*/);
    // Picks also survive a scope change through the view form.
    await page.getByRole("radio", { name: "Whole page" }).check();
    await page.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(page).toHaveURL(/scope=page/);
    await expect(shot(page, "tablet")).toHaveAttribute("data-state-id", TB2);
    await expect(leafTd(page, "items.controls", "tablet")).toHaveAttribute("data-raw", "20");

    // A pick that is not one of the column's same-route states, or for a column without a chooser, is ignored.
    for (const bad of [`&pick.${TABLET}=ffffffffffffffff`, `&pick.${TABLET}=${TA}`, `&pick.${MOBILE}=${MA}`, `&pick.${TABLET}=..%2F..`]) {
      await open(page, compareUrl(DB, bad));
      await expect(shot(page, "tablet")).toHaveAttribute("data-column", "several");
      await expect(shot(page, "tablet")).not.toHaveAttribute("data-state-id", /.*/);
      await expect(shot(page, "mobile")).toHaveAttribute("data-column", "no-match");
    }
  });

  // ---------- AC4: per-class relative colour, score palette under the test curves ----------

  test("AC4: each column's relative colour is leafQuantiles for its own viewport class; the legend says 'relative within each viewport'", async ({ page }) => {
    for (const scope of ["fold", "page"] as const) {
      await open(page, compareUrl(DA, `&curves=none${scope === "page" ? "&scope=page" : ""}`));
      await expect(page.locator('tr[data-leaf] [data-palette="score"]')).toHaveCount(0);
      const columns = [
        { member: "desktop", snapshot: DESKTOP, state: DA },
        { member: "tablet", snapshot: TABLET, state: TA },
        { member: "mobile", snapshot: MOBILE, state: MA },
      ];
      let checked = 0;
      for (const c of columns) {
        const q = quantiles(c.member, scope);
        for (const leaf of await page.locator("tr[data-leaf]").evaluateAll((els) => els.map((e) => e.getAttribute("data-leaf") ?? ""))) {
          const mark = leafTd(page, leaf, c.member).locator('[data-palette="relative"]');
          const want = q[`${leaf}@state`]?.[`${c.snapshot}:${c.state}`];
          if (typeof want !== "number") {
            await expect(mark).toHaveCount(0);
            continue;
          }
          await expect(mark, `${c.member} ${leaf}`).toHaveAttribute("data-bin", String(quintileBin(want)));
          checked++;
        }
      }
      expect(checked).toBeGreaterThan(10);
      const legend = page.locator("[data-legend-relative]");
      await expect(legend.locator(".scale-legend-title")).toHaveText("relative within each viewport");
      await expect(legend).toContainText("its own viewport class (desktop, tablet, mobile)");
      for (const tag of await page.locator("tr[data-leaf] th [data-tag]").allInnerTexts()) expect(tag).toBe("relative");
      await expect(page.locator("[data-legend-score]")).toHaveCount(0);
    }

    // With the test curves, the calibrated leaves show the score pill in every column; the others stay relative.
    await open(page, compareUrl(DA, `&curves=${encodeURIComponent(TEST_CURVES)}`));
    for (const leaf of ["items.controls", "items.actions", "groupings.landmarks"]) {
      for (const member of ["desktop", "tablet", "mobile"]) {
        await expect(leafTd(page, leaf, member).locator('[data-palette="score"]'), `${member} ${leaf}`).toHaveCount(1);
      }
      await expect(page.locator(`tr[data-leaf="${leaf}"] th [data-tag]`)).toHaveText("score");
    }
    await expect(leafTd(page, "items.links", "tablet").locator('[data-palette="relative"]')).toHaveCount(1);
    await expect(page.locator("[data-legend-score]")).toContainText(TEST_CURVES);
    await expect(page.locator("[data-curves-select]")).toHaveValue(TEST_CURVES);
  });

  // ---------- AC5: presets ----------

  test("AC5: a preset applies the same leaves to every column; at most 7 information groups; no leaves reads 'Choose columns to compare.'", async ({ page }) => {
    await open(page, compareUrl(DA, "&curves=none"));
    await page.getByRole("button", { name: /^Columns · / }).click();
    const itemsLeaves = await page.locator('fieldset[data-family="items"] input[data-leaf]').evaluateAll((els) => els.map((e) => e.getAttribute("data-leaf") ?? ""));
    expect(itemsLeaves.length).toBeGreaterThan(4);
    await page.locator('[data-preset="items"]').click();
    await expect(page).toHaveURL(/[?&]cols=/);
    await expect(page).toHaveURL(new RegExp(`snapshot=${DESKTOP}&state=${DA}`));
    await expect(page.locator("tr[data-leaf]")).toHaveCount(itemsLeaves.length);
    expect(await page.locator("tr[data-leaf]").evaluateAll((els) => els.map((e) => e.getAttribute("data-leaf")))).toEqual(itemsLeaves);
    for (const leaf of itemsLeaves) {
      await expect(page.locator(`tr[data-leaf="${leaf}"] td[data-member]`)).toHaveCount(3);
      for (const member of ["desktop", "tablet", "mobile"]) await expect(leafTd(page, leaf, member)).toHaveAttribute("data-raw", /.+/);
    }
    await page.getByRole("button", { name: /^Columns · / }).click();
    await expect(page.locator('[data-preset="items"]')).toHaveAttribute("aria-pressed", "true");
    const groups = Number((await page.locator("[data-group-count]").innerText()).match(/(\d+) of 7 groups/)?.[1]);
    expect(groups).toBeLessThanOrEqual(7);
    // The page's own groups: title and context, one per member column, legend.
    const pageGroups = await page.locator("[data-info-group]").count();
    expect(pageGroups).toBe(5);
    expect(pageGroups).toBeLessThanOrEqual(7);

    await open(page, compareUrl(DA, "&cols="));
    await expect(page.locator("[data-empty-cols]")).toHaveText("Choose columns to compare.");
    await expect(page.locator("tr[data-leaf]")).toHaveCount(0);
  });

  // ---------- AC6: entry points ----------

  test("AC6: 'Compare viewports' on a States table row and on State detail opens the compare view, keeping scope and curves", async ({ page }) => {
    let res = await page.goto(`/snapshots/${DESKTOP}/states?scope=page&curves=none`);
    expect(res?.status()).toBe(200);
    await expect(page.locator("thead th", { hasText: "Compare viewports" })).toHaveCount(1);
    await page.locator(`tr[data-state-id="${DA}"] a[data-compare-link]`).click();
    await expect(page).toHaveURL(new RegExp(`${COMPARE}\\?snapshot=${DESKTOP}&state=${DA}&scope=page&curves=none$`));
    await expect(page.locator("h1")).toHaveText("Same route · /a");

    res = await page.goto(`/snapshots/${TABLET}/states/${TB1}?curves=none`);
    expect(res?.status()).toBe(200);
    await page.getByRole("link", { name: "Compare viewports" }).click();
    await expect(page).toHaveURL(new RegExp(`${COMPARE}\\?snapshot=${TABLET}&state=${TB1}&curves=none$`));
    await expect(page.locator("h1")).toHaveText("Same route · /b");
    // From tablet: tablet is "from here"; desktop has one same-route state, mobile none.
    await expect(page.locator('thead th[data-member="tablet"] [data-from-here]')).toHaveCount(1);
    await expect(shot(page, "desktop")).toHaveAttribute("data-state-id", DB);
    await expect(shot(page, "mobile")).toHaveAttribute("data-column", "no-match");

    // A snapshot outside every crawl set has no compare link.
    res = await page.goto(`/snapshots/${XSS_SNAPSHOT_ID}/states/${XSS_STATE_ID}`);
    expect(res?.status()).toBe(200);
    await expect(page.locator("a[data-compare-link]")).toHaveCount(0);
  });

  // ---------- AC7: axe and alt text ----------

  test("AC7: axe finds no violation in light and dark on the match, no-match and several-matches states", async ({ page }) => {
    await open(page, compareUrl(DA, "&curves=none"));
    await expectAxeClean(page, "match");
    for (const img of await page.locator("img[data-thumb]").all()) {
      const alt = (await img.getAttribute("alt")) ?? "";
      expect(alt).toMatch(/^(desktop 1440×900|tablet 768×1024|mobile 390×844) screenshot of “Pricing A( at (tablet|mobile))?”$/);
    }
    await open(page, compareUrl(DA, `&curves=${encodeURIComponent(TEST_CURVES)}&scope=page`));
    await expectAxeClean(page, "match, test curves, whole page");
    await open(page, compareUrl(DB, "&curves=none"));
    await expectAxeClean(page, "no match and several matches, chooser closed");
    await shot(page, "tablet").getByRole("button").click();
    await expectAxeClean(page, "several matches, chooser open");
    await open(page, compareUrl(DB, `&curves=none&pick.${TABLET}=${TB1}`));
    await expectAxeClean(page, "several matches, picked");
    await open(page, compareUrl(DA, "&cols="));
    await expectAxeClean(page, "no columns chosen");
    expect(violations).toBe(0);
  });

  // ---------- AC8: 404s and no writes ----------

  test("AC8: an unknown set, a '../' or unknown state, a snapshot outside the set and missing ids are a 404", async () => {
    const otherSetDesktop = runs().setA.members.desktop;
    for (const url of [
      `/sets/nosuch-signed-out-set-20261121T000000Z/compare?snapshot=${DESKTOP}&state=${DA}`,
      `/sets/..%2F..%2Fetc/compare?snapshot=${DESKTOP}&state=${DA}`,
      `${COMPARE}?snapshot=${DESKTOP}&state=..%2F..%2Fetc%2Fpasswd`,
      `${COMPARE}?snapshot=${DESKTOP}&state=../${DA}`,
      `${COMPARE}?snapshot=${DESKTOP}&state=ffffffffffffffff`,
      `${COMPARE}?snapshot=${otherSetDesktop}&state=${DA}`,
      `${COMPARE}?snapshot=..%2F${DESKTOP}&state=${DA}`,
      `${COMPARE}?snapshot=${DESKTOP}`,
      COMPARE,
    ]) {
      const r = await raw({ path: url });
      expect(r.status, url).toBe(404);
      expect(r.body, url).not.toContain("etc/passwd");
    }
  });

  // ---------- thumbnails: the whole fold, scaled; a state with no screenshot ----------

  test("thumbnails show each member's whole fold scaled to fit (viewport aspect ratio), within the column", async ({ page }) => {
    await open(page, compareUrl(DA, "&curves=none"));
    for (const [member, w, h] of [["desktop", 1440, 900], ["tablet", 768, 1024], ["mobile", 390, 844]] as const) {
      // The crop box inside the frame's 1px border: the spacer the image fills.
      const frame = shot(page, member).locator(".thumb-spacer");
      const box = await frame.boundingBox();
      expect(box, member).not.toBeNull();
      // The crop box has the fold's aspect ratio (so the image, filling it from the top, shows exactly the fold).
      expect(Math.abs(box!.width / box!.height - w / h), `${member} ${box!.width}x${box!.height}`).toBeLessThan(0.03);
      const img = await shot(page, member).locator("img[data-thumb]").boundingBox();
      expect(Math.abs(img!.width - box!.width) + Math.abs(img!.height - box!.height), member).toBeLessThan(3);
      const col = await shot(page, member).locator(".compare-shot").boundingBox();
      expect(box!.width, member).toBeLessThanOrEqual(col!.width + 1);
      expect(box!.height, member).toBeLessThanOrEqual(20 * 16 + 1);
    }
  });

  test("a state with no screenshot shows 'No screenshot for this state.' and its values still render", async ({ page }) => {
    await open(page, compareUrl(DC, "&curves=none"));
    await expect(page.locator("h1")).toHaveText("Same route · /c");
    const mobile = shot(page, "mobile");
    await expect(mobile).toHaveAttribute("data-state-id", MC);
    await expect(mobile.locator("[data-thumb-missing]")).toHaveText("No screenshot for this state.");
    await expect(mobile.locator("img")).toHaveCount(0);
    await expect(mobile.locator(".compare-caption a")).toHaveAttribute("href", `/snapshots/${MOBILE}/states/${MC}?curves=none`);
    await expect(leafTd(page, "items.controls", "mobile")).toHaveAttribute("data-raw", "5");
    await expect(shot(page, "tablet")).toHaveAttribute("data-state-id", TC);
    await expect(shot(page, "tablet").locator("img[data-thumb]")).toHaveCount(1);
    await expectAxeClean(page, "no screenshot");
  });

  // ---------- SEC MOD-1 ----------

  test("[SEC MOD-1] the hostile route, title and dialog render as literal text; no script runs; no javascript: link", async ({ page }) => {
    armXss(page);
    await open(page, compareUrl(DX, "&curves=none"));
    await expect(page.locator("h1")).toHaveText(`Same route · ${HOSTILE_ROUTE}`);
    await shot(page, "tablet").getByRole("button").click();
    await expect(shot(page, "tablet").locator(".switcher-options a")).toHaveCount(2);
    await expect(shot(page, "tablet").locator(`a[data-match="${TX2}"]`)).toContainText(`${HOSTILE_TEXT} two`);
    await expect(shot(page, "tablet").locator(`a[data-match="${TX1}"]`)).toBeVisible();
    await expect(shot(page, "mobile")).toHaveAttribute("data-state-id", MX);
    await expectNoXss(page, { shown: SHOWN });
    await expect(page.locator('a[href^="javascript:" i]')).toHaveCount(0);
    for (const a of await page.locator('a[href^="http"]').all()) await expect(a).toHaveAttribute("rel", "noopener noreferrer");
    // The picked hostile state's title is literal text in the column and its alt text.
    await open(page, compareUrl(DX, `&curves=none&pick.${TABLET}=${TX1}`));
    await expect(shot(page, "tablet").locator(".compare-title")).toHaveText(`“${HOSTILE_TEXT}”`);
    await expect(shot(page, "tablet").locator("img[data-thumb]")).toHaveAttribute("alt", `tablet 768×1024 screenshot of “${HOSTILE_TEXT}”`);
    await expect(page.locator("h1")).toHaveText(`Same route · ${HOSTILE_ROUTE}`);
    await shot(page, "tablet").getByRole("button").click();
    await expect(shot(page, "tablet").locator(`a[data-match="${TX2}"]`)).toBeVisible();
    await expectNoXss(page, { shown: SHOWN });
    await expectAxeClean(page, "hostile state");
  });

  test("AC8: the e2e wrote no tracked file", () => {
    expect(gitStatus()).toBe(gitBefore);
  });
});
