// ui-viewport-switcher: the ViewportSwitcher on State detail, on the production standalone build.
// Spec: .pHive/epics/ui-complexity-scoring/specs/ui-viewport-switcher.feature
//
// global-setup.ts ran make-runs.ts (set A, set B with mobile pending, the xss-fixture snapshot).
// beforeAll writes synthetic set C with `make-runs.ts --set-c` (./fixtures/set-c.ts: desktop S1 '/a'
// with one same-route state in tablet and mobile, S2 '/b' with two in tablet and none in mobile, S3
// with the hostile route and dialog), copying set A's desktop start screenshot; afterAll removes it,
// so the other specs see the runs root unchanged (2 sets on '/'). The unreadable-member test makes a
// temp copy of set C (set D) under the e2e runs root and removes it in afterAll too.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import type { Graph } from "../../src/model.ts";
import type { RunsSummary } from "./fixtures/make-runs";
import { E2E_RUNS, RUNS_SUMMARY } from "./env";
import { armXss, expectNoXss, HOSTILE_TEXT, HTML_PAYLOAD, JS_URL, SCRIPT_PAYLOAD, XSS_SNAPSHOT_ID, XSS_STATE_ID } from "./fixtures/hostile";
import { M1, M3, S1, S2, S3, SET_C_ID, SET_C_MEMBERS, T1, T2A, T2B, T3A, T3B } from "./fixtures/set-c";
import { axe, axeViolationsSoFar } from "./helpers";

test.describe.configure({ mode: "serial" });

const REPO = path.resolve(__dirname, "..", "..");
const runs = (): RunsSummary => JSON.parse(fs.readFileSync(RUNS_SUMMARY, "utf8")) as RunsSummary;
const graphOf = (id: string): Graph => JSON.parse(fs.readFileSync(path.join(E2E_RUNS, id, "graph.json"), "utf8")) as Graph;
const snap = (name: "desktop" | "tablet" | "mobile"): string => SET_C_MEMBERS.find((m) => m.name === name)!.snapshotId;
const DESKTOP = snap("desktop");
const TABLET = snap("tablet");
const MOBILE = snap("mobile");
const statePath = (snapshot: string, state: string): string => `/snapshots/${snapshot}/states/${state}`;
const HELPER = "Same route, not the same state: a route can render differently per viewport.";

/** Set D: a copy of set C under its own ids (`switch-` -> `switchd-`), made by the unreadable-member test. */
const SET_D_ID = SET_C_ID.replace(/^switch-/, "switchd-");
const toD = (id: string): string => id.replace(/^switch-/, "switchd-");

const removeSetC = (): void => {
  for (const p of [
    path.join(E2E_RUNS, "sets", SET_C_ID), ...SET_C_MEMBERS.map((m) => path.join(E2E_RUNS, m.snapshotId)),
    path.join(E2E_RUNS, "sets", SET_D_ID), ...SET_C_MEMBERS.map((m) => path.join(E2E_RUNS, toD(m.snapshotId))),
  ]) {
    fs.rmSync(p, { recursive: true, force: true });
  }
};

let axeAtStart = 0;
test.beforeAll(() => {
  axeAtStart = axeViolationsSoFar();
  removeSetC();
  const r = spawnSync(process.execPath, ["--import", "tsx", "ui/e2e/fixtures/make-runs.ts", "--set-c", E2E_RUNS, runs().fixture.id], {
    cwd: REPO, encoding: "utf8", timeout: 120_000, env: { ...process.env, ARIADNE_RUNS: E2E_RUNS },
  });
  expect(r.status, `${r.stdout}${r.stderr}`).toBe(0);
});

test.afterAll(() => {
  removeSetC();
  console.log(`[metric] ui.axe_violations.viewport_switcher = ${axeViolationsSoFar() - axeAtStart}`);
});

const SCHEMES = ["light", "dark"] as const;
async function expectAxeClean(page: Page, what: string): Promise<void> {
  for (const colorScheme of SCHEMES) {
    await page.emulateMedia({ colorScheme });
    expect(await axe(page), `${what} (${colorScheme})`).toEqual([]);
  }
  await page.emulateMedia({ colorScheme: "light" });
}

/** Loads a state page and waits until it has hydrated (the overlay places its boxes only then). */
async function openState(page: Page, snapshot: string, state: string): Promise<void> {
  const res = await page.goto(statePath(snapshot, state));
  expect(res?.status()).toBe(200);
  await expect(page.locator(".ov-box[data-placed]").first()).toBeAttached();
}

const switcher = (page: Page): Locator => page.locator("[data-viewport-switcher]");
const entry = (page: Page, viewport: string): Locator => switcher(page).locator(`li[data-viewport="${viewport}"]`);

/** AC5: the heading and every entry say "same route" where they speak of routes, and never "same state". */
async function expectSameRouteWording(page: Page): Promise<void> {
  const sw = switcher(page);
  await expect(sw.getByRole("heading", { level: 2 })).toHaveText("Same route in other viewports");
  await expect(sw.locator(".switcher-help")).toHaveText(HELPER);
  const texts = [await sw.getByRole("heading", { level: 2 }).innerText(), ...(await sw.locator("li.switcher-entry").allInnerTexts())];
  for (const t of texts) expect(t, t).not.toMatch(/same[\s-]state/i);
  // Every entry about a match says "same-route" ("no same-route state", "n same-route states").
  for (const t of await sw.locator('li[data-entry="no-match"], li[data-entry="several"]').allInnerTexts()) expect(t).toMatch(/same-route state/i);
}

/**
 * Tabs until focus has passed through the switcher; returns what it focused there. From a fresh page
 * load it starts at the top of the page (skip link, navigation, toolbar, screenshot boxes first); with
 * `from`, a click on that non-focusable element sets where sequential navigation starts.
 */
async function tabThroughSwitcher(page: Page, from?: Locator): Promise<string[]> {
  if (from) await from.click();
  const seen: string[] = [];
  let inside = false;
  for (let i = 0; i < 400; i++) {
    await page.keyboard.press("Tab");
    const here = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || !el.closest("[data-viewport-switcher]")) return null;
      return `${el.tagName.toLowerCase()}:${el.getAttribute("data-match") ?? el.getAttribute("aria-controls") ?? ""}:${el.textContent}`;
    });
    if (here !== null) {
      inside = true;
      seen.push(here);
    } else if (inside) return seen;
  }
  throw new Error(`Tab never left the switcher (seen: ${seen.join(" | ")})`);
}

const focusedMatch = (page: Page): Promise<string | null> => page.evaluate(() => document.activeElement?.getAttribute("data-match") ?? null);

// ---------- AC2: several matches and no match ----------

test.describe("ViewportSwitcher on State detail", () => {
  test("S2 on '/b': desktop is current, tablet is a chooser of both states, mobile has no same-route state", async ({ page }) => {
    await openState(page, DESKTOP, S2);
    await expectSameRouteWording(page);
    const desktop = entry(page, "desktop");
    await expect(desktop).toHaveAttribute("data-entry", "current");
    await expect(desktop.locator('[aria-current="true"]')).toHaveText("desktop 1440×900 · this view");
    await expect(desktop.locator("a")).toHaveCount(0);
    // Set order: desktop, tablet, mobile.
    expect(await switcher(page).locator("li.switcher-entry").evaluateAll((els) => els.map((e) => e.getAttribute("data-viewport")))).toEqual(["desktop", "tablet", "mobile"]);

    const tablet = entry(page, "tablet");
    await expect(tablet).toHaveAttribute("data-entry", "several");
    const button = tablet.getByRole("button", { name: "tablet 768×1024 · 2 same-route states", exact: true });
    await expect(button).toHaveAttribute("aria-expanded", "false");
    const listId = await button.getAttribute("aria-controls");
    expect(listId).toBeTruthy();
    await expect(page.locator(`[id="${listId}"]`)).toBeHidden();
    await expect(tablet.getByRole("link")).toHaveCount(0);

    const mobile = entry(page, "mobile");
    await expect(mobile).toHaveAttribute("data-entry", "no-match");
    await expect(mobile).toHaveText("no same-route state in mobile");
    await expect(mobile.locator("a")).toHaveCount(0);
    await expect(mobile.locator('svg[aria-hidden="true"]')).toHaveCount(1);
    await expectAxeClean(page, "several matches (closed) and no match");

    await button.click();
    await expect(button).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator(`[id="${listId}"]`)).toBeVisible();
    const links = tablet.getByRole("link");
    await expect(links).toHaveCount(2);
    // Sorted by state id; each names the title, the tabs and the first 8 characters of the id.
    await expect(links.nth(0)).toHaveText(`“Plans B, compact” · tabs: Monthly · ${T2A.slice(0, 8)}`);
    await expect(links.nth(1)).toHaveText(`“Plans B, menu open” · tabs: Monthly · ${T2B.slice(0, 8)}`);
    await expect(links.nth(0)).toHaveAttribute("href", statePath(TABLET, T2A));
    await expect(links.nth(1)).toHaveAttribute("href", statePath(TABLET, T2B));
    await expectSameRouteWording(page);
    await expectAxeClean(page, "several matches (open)");

    await links.nth(1).click();
    await expect(page).toHaveURL(statePath(TABLET, T2B));
    await expect(entry(page, "tablet").locator('[aria-current="true"]')).toHaveText("tablet 768×1024 · this view");
    await expect(entry(page, "desktop").getByRole("link", { name: "desktop 1440×900", exact: true })).toHaveAttribute("href", statePath(DESKTOP, S2));
  });

  // ---------- AC3: one match per member ----------

  test("S1 on '/a': each other member is one link named by viewport and size, and following it shows that member's switcher", async ({ page }) => {
    await openState(page, DESKTOP, S1);
    await expectSameRouteWording(page);
    const tablet = entry(page, "tablet");
    const mobile = entry(page, "mobile");
    await expect(tablet).toHaveAttribute("data-entry", "match");
    await expect(mobile).toHaveAttribute("data-entry", "match");
    const toTablet = tablet.getByRole("link", { name: "tablet 768×1024", exact: true });
    const toMobile = mobile.getByRole("link", { name: "mobile 390×844", exact: true });
    await expect(toTablet).toHaveAttribute("href", statePath(TABLET, T1));
    await expect(toMobile).toHaveAttribute("href", statePath(MOBILE, M1));
    await expect(tablet.getByRole("button")).toHaveCount(0);
    await expectAxeClean(page, "one match per member");

    await toMobile.click();
    await expect(page).toHaveURL(statePath(MOBILE, M1));
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("/a · “Page A at mobile”");
    await expect(entry(page, "mobile")).toHaveAttribute("data-entry", "current");
    await expect(entry(page, "mobile").locator('[aria-current="true"]')).toHaveText("mobile 390×844 · this view");
    await expect(entry(page, "desktop").getByRole("link", { name: "desktop 1440×900", exact: true })).toHaveAttribute("href", statePath(DESKTOP, S1));
    await expect(entry(page, "tablet").getByRole("link", { name: "tablet 768×1024", exact: true })).toHaveAttribute("href", statePath(TABLET, T1));
    await expectAxeClean(page, "one match per member, from mobile");
  });

  // ---------- AC4: not crawled, and no crawl set ----------

  test("set B: the pending mobile member reads 'mobile: not crawled'; a snapshot outside any set has no switcher", async ({ page }) => {
    const desktopB = runs().setB.members.desktop;
    expect(desktopB).toBeTruthy();
    const g = graphOf(desktopB!);
    const start = g.states.find((s) => s.parent === null) ?? g.states[0];
    await openState(page, desktopB!, start.id);
    await expectSameRouteWording(page);
    await expect(entry(page, "desktop")).toHaveAttribute("data-entry", "current");
    const mobile = entry(page, "mobile");
    await expect(mobile).toHaveAttribute("data-entry", "not-crawled");
    await expect(mobile).toHaveText("mobile: not crawled");
    await expect(mobile.locator("a, button")).toHaveCount(0);
    await expectAxeClean(page, "not crawled");

    // crawlSet null: the slot stays empty and takes no room.
    await openState(page, XSS_SNAPSHOT_ID, XSS_STATE_ID);
    await expect(switcher(page)).toHaveCount(0);
    const slot = page.locator('[data-slot="viewport-switcher"]');
    await expect(slot).toHaveCount(1);
    expect(await slot.evaluate((el) => el.childElementCount)).toBe(0);
    await expect(slot).toBeHidden();
  });

  test("a member whose graph cannot be read reads '<viewport>: could not read its snapshot'; the others still show", async ({ page }) => {
    // Set D: set C copied under new ids, then tablet's graph.json corrupted.
    const manifest = JSON.parse(fs.readFileSync(path.join(E2E_RUNS, "sets", SET_C_ID, "set.json"), "utf8"));
    manifest.id = SET_D_ID;
    for (const m of manifest.members) {
      m.runDir = path.join(E2E_RUNS, toD(m.snapshotId));
      m.snapshotId = toD(m.snapshotId);
    }
    fs.mkdirSync(path.join(E2E_RUNS, "sets", SET_D_ID), { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(E2E_RUNS, "sets", SET_D_ID, "set.json"), JSON.stringify(manifest));
    for (const m of SET_C_MEMBERS) {
      const dir = path.join(E2E_RUNS, toD(m.snapshotId));
      fs.cpSync(path.join(E2E_RUNS, m.snapshotId), dir, { recursive: true });
      const g = graphOf(m.snapshotId);
      g.snapshot.id = toD(m.snapshotId);
      g.snapshot.crawlSet = SET_D_ID;
      fs.writeFileSync(path.join(dir, "graph.json"), m.name === "tablet" ? "{ not a graph" : JSON.stringify(g));
    }
    await openState(page, toD(DESKTOP), S1);
    await expectSameRouteWording(page);
    const tablet = entry(page, "tablet");
    await expect(tablet).toHaveAttribute("data-entry", "unreadable");
    await expect(tablet).toHaveText("tablet: could not read its snapshot");
    await expect(tablet.locator("a, button")).toHaveCount(0);
    await expect(tablet.locator('svg[aria-hidden="true"]')).toHaveCount(1);
    await expect(entry(page, "mobile").getByRole("link", { name: "mobile 390×844", exact: true })).toHaveAttribute("href", statePath(toD(MOBILE), M1));
    await expect(entry(page, "desktop")).toHaveAttribute("data-entry", "current");
    await expectAxeClean(page, "unreadable member");
  });

  // ---------- AC6: keyboard only ----------

  test("keyboard: Tab reaches every link and the chooser; Enter/Space open it, arrows move, Escape closes and returns focus", async ({ page }) => {
    // One match per member: Tab reaches both links, in set order.
    await openState(page, DESKTOP, S1);
    const s1 = await tabThroughSwitcher(page);
    expect(s1.map((x) => x.split(":")[1])).toEqual([T1, M1]);

    await openState(page, DESKTOP, S2);
    const button = entry(page, "tablet").getByRole("button");
    // Closed: the button is the only stop (current and no-match entries are text).
    const closed = await tabThroughSwitcher(page);
    expect(closed.length, closed.join(" | ")).toBe(1);
    expect(closed[0]).toMatch(/^button:/);
    // Enter opens; the arrows move between the options and wrap; Escape closes and refocuses the button.
    await button.focus();
    await page.keyboard.press("Enter");
    await expect(button).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("ArrowDown");
    expect(await focusedMatch(page)).toBe(T2A);
    await page.keyboard.press("ArrowDown");
    expect(await focusedMatch(page)).toBe(T2B);
    await page.keyboard.press("ArrowDown");
    expect(await focusedMatch(page)).toBe(T2A);
    await page.keyboard.press("ArrowUp");
    expect(await focusedMatch(page)).toBe(T2B);
    await page.keyboard.press("Home");
    expect(await focusedMatch(page)).toBe(T2A);
    await page.keyboard.press("End");
    expect(await focusedMatch(page)).toBe(T2B);
    await page.keyboard.press("Escape");
    await expect(button).toHaveAttribute("aria-expanded", "false");
    await expect(button).toBeFocused();
    // Space opens it too; Escape from the button closes it.
    await page.keyboard.press(" ");
    await expect(button).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Escape");
    await expect(button).toHaveAttribute("aria-expanded", "false");
    await expect(button).toBeFocused();
    // ArrowDown on the closed button opens it at the first option.
    await page.keyboard.press("ArrowDown");
    await expect(button).toHaveAttribute("aria-expanded", "true");
    await expect.poll(() => focusedMatch(page)).toBe(T2A);
    // Open: Tab reaches the button and both options (starting from the switcher's heading).
    const open = await tabThroughSwitcher(page, switcher(page).getByRole("heading", { level: 2 }));
    expect(open.map((x) => x.split(":")[0])).toEqual(["button", "a", "a"]);
    expect(open.slice(1).map((x) => x.split(":")[1])).toEqual([T2A, T2B]);
    // Enter on a focused option follows it.
    await button.focus();
    await page.keyboard.press("ArrowDown");
    await expect.poll(() => focusedMatch(page)).toBe(T2A);
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(statePath(TABLET, T2A));
  });

  // ---------- SEC MOD-1 ----------

  test("[SEC MOD-1] hostile route, title and dialog render as text in the switcher; no script runs; only http(s) URLs are links", async ({ page }) => {
    armXss(page);
    const route = SET_C_MEMBERS[0].states.find((s) => s.id === S3)!.route;
    await openState(page, DESKTOP, S3);
    const tablet = entry(page, "tablet");
    await tablet.getByRole("button", { name: "tablet 768×1024 · 2 same-route states", exact: true }).click();
    const options = tablet.getByRole("link");
    await expect(options).toHaveCount(2);
    await expect(options.nth(0)).toHaveText(`“${HOSTILE_TEXT}” · dialog: ${HOSTILE_TEXT} · ${T3A.slice(0, 8)}`);
    await expect(options.nth(1)).toHaveText(`“${HOSTILE_TEXT} two” · dialog: ${HOSTILE_TEXT} · ${T3B.slice(0, 8)}`);
    await expect(entry(page, "mobile").getByRole("link", { name: "mobile 390×844", exact: true })).toHaveAttribute("href", statePath(MOBILE, M3));
    await expectNoXss(page, { shown: [HOSTILE_TEXT, route, HTML_PAYLOAD, SCRIPT_PAYLOAD] });
    const hrefs = async () => page.locator("a[href]").evaluateAll((as) => as.map((a) => ({ href: a.getAttribute("href") ?? "", rel: a.getAttribute("rel") })));
    const first = await hrefs();
    expect(first.filter((a) => /^\s*javascript:/i.test(a.href))).toEqual([]);
    const crawled = first.filter((a) => /^https?:/i.test(a.href));
    expect(crawled.length, "S3's http URL is a link").toBeGreaterThan(0);
    for (const a of crawled) expect(a.rel, a.href).toBe("noopener noreferrer");
    await expectAxeClean(page, "hostile switcher (open)");

    // A tablet state whose crawled URL is javascript: shows it as text, never as a link.
    await options.nth(0).click();
    await expect(page).toHaveURL(statePath(TABLET, T3A));
    // Pass 2: the facts (the crawled URL among them) sit in a fold under the verdict; open it to read them.
    await page.locator("details[data-facts] > summary").click();
    await expect(page.locator('[data-fact="url"] .crawled-url')).toHaveText(JS_URL);
    expect((await hrefs()).filter((a) => /^\s*javascript:/i.test(a.href))).toEqual([]);
    await expectNoXss(page, { shown: [HOSTILE_TEXT, route, JS_URL] });
    await expectSameRouteWording(page);
  });
});
