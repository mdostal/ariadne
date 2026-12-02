// ui-features-view: the Features view at /sets/<setId>/features?member= (G1 brief, item 9) on the
// production standalone build: table contents and sorting against features.json on disk, the walkthrough
// badges (reached, not found, pending), the "Flows not tied to a feature" section, every walkthrough
// shown exactly once, member switching and the unknown-member state, the empty and version states, axe in
// light and dark for every designed state, keyboard sorting with aria-sort, the XSS harness, and no writes.
// Spec: .pHive/epics/ui-complexity-scoring/specs/ui-features-view.feature
//
// beforeAll writes the features fixture set (fixtures/make-features-set.ts: desktop, tablet, mobile and a
// 1920x1080 member, one per designed state) into E2E_RUNS; afterAll removes it, so the specs that count
// crawl sets on '/' (crawl-sets.spec.ts) never see it. Expectations are computed from the JSON files on
// disk, not from copies of the numbers.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { E2E_RUNS } from "./env";
import { DESKTOP, FEATURES_MEMBERS, FEATURES_SET_ID, HOSTILE_FLOW, HOSTILE_ROUTE_PREFIX, MOBILE, TABLET, WIDE } from "./fixtures/features-set";
import { armXss, expectNoXss, HOSTILE_TEXT, HTML_PAYLOAD, JS_URL, SCRIPT_PAYLOAD } from "./fixtures/hostile";
import { axe, stubCalls } from "./helpers";

test.describe.configure({ mode: "serial" });

const REPO = path.resolve(__dirname, "..", "..");
const PAGE = `/sets/${FEATURES_SET_ID}/features`;

let gitBefore = "";
let stubBefore = 0;
/** axe violations over this file's scans (the story's metric ui.axe_violations.features). */
let violations = 0;

interface FeatureJson {
  id: string;
  name: string;
  routePrefix: string;
  navLabel: string | null;
  states: string[];
  coverage: { complete: number; partial: number; unexplored: number; ratio: number };
}
interface WalkthroughJson {
  flowId: string;
  status: "reached" | "not-found" | "pending";
  reachedState: string | null;
  statesExplored: number;
  fallbackUsed: boolean;
  featureId: string | null;
}

const gitStatus = (): string => spawnSync("git", ["status", "--porcelain"], { cwd: REPO, encoding: "utf8" }).stdout;
const readJson = <T>(...parts: string[]): T => JSON.parse(fs.readFileSync(path.join(E2E_RUNS, ...parts), "utf8")) as T;
const featuresOf = (id: string): { features: FeatureJson[]; unassigned: string[] } => readJson(id, "features.json");
/** walkthroughs.json's entries as written, malformed ones included (positions are file positions). */
const rawWalkthroughsOf = (id: string): unknown[] => readJson<{ walkthroughs: unknown[] }>(id, "walkthroughs.json").walkthroughs;
const isRecord = (e: unknown): e is WalkthroughJson => typeof e === "object" && e !== null && !Array.isArray(e);
/** The well-formed walkthroughs (every fixture file but mobile's has only these). */
const walkthroughsOf = (id: string): WalkthroughJson[] => rawWalkthroughsOf(id).filter(isRecord);
const removeFeaturesSet = (): void => {
  fs.rmSync(path.join(E2E_RUNS, "sets", FEATURES_SET_ID), { recursive: true, force: true });
  for (const m of FEATURES_MEMBERS) fs.rmSync(path.join(E2E_RUNS, m.id), { recursive: true, force: true });
};
/**
 * The rendered page without its <script> elements: Next's flight data carries the request URL (search
 * params included) for the router, which is framework state, not something this view shows.
 */
const renderedHtml = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const doc = document.documentElement.cloneNode(true) as HTMLElement;
    for (const s of Array.from(doc.querySelectorAll("script"))) s.remove();
    return doc.outerHTML;
  });
const percent = (r: number): string => `${Math.round(r * 100)} %`;

test.beforeAll(() => {
  gitBefore = gitStatus();
  stubBefore = stubCalls().length;
  removeFeaturesSet();
  const r = spawnSync(process.execPath, ["--import", "tsx", "ui/e2e/fixtures/make-features-set.ts", E2E_RUNS], {
    cwd: REPO, encoding: "utf8", timeout: 120_000, env: { ...process.env, ARIADNE_RUNS: E2E_RUNS },
  });
  expect(r.status, `${r.stdout}${r.stderr}`).toBe(0);
});

test.afterAll(() => {
  removeFeaturesSet();
  console.log(`[metric] ui.axe_violations.features = ${violations}`);
});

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

/** Records every request to /api/ the page makes (the view is read-only and has no API route). */
function watchApi(page: Page): string[] {
  const seen: string[] = [];
  page.on("request", (r) => {
    if (new URL(r.url()).pathname.startsWith("/api/")) seen.push(r.url());
  });
  return seen;
}

async function open(page: Page, url: string): Promise<void> {
  const res = await page.goto(url);
  expect(res?.status(), url).toBe(200);
}

const featureRow = (page: Page, id: string): Locator => page.locator(`tr[data-feature-id="${id.replace(/["\\]/g, "\\$&")}"]`);
const rowOrder = (page: Page): Promise<(string | null)[]> =>
  page.locator("tbody tr[data-feature-id]").evaluateAll((els) => els.map((e) => e.getAttribute("data-feature-id")));
const untied = (page: Page): Locator => page.locator("section.untied-flows");
const flowItem = (scope: Locator | Page, flowId: string): Locator => scope.locator(`li.flow-item[data-flow-id="${flowId.replace(/["\\]/g, "\\$&")}"]`);

/** The expected order: by `col` in `dir`, ties by feature id ascending (computed here from features.json). */
function expectedOrder(features: FeatureJson[], col: "states" | "ratio", dir: "asc" | "desc"): string[] {
  const key = (f: FeatureJson): number => (col === "states" ? f.states.length : f.coverage.ratio);
  const sign = dir === "asc" ? 1 : -1;
  return [...features]
    .sort((a, b) => (key(a) - key(b)) * sign || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((f) => f.id);
}

test.describe("table", () => {
  test("AC1: the default member's table shows every feature with name, route prefix, nav label, state count, coverage and ratio", async ({ page }) => {
    const api = watchApi(page);
    await open(page, PAGE);
    const file = featuresOf(DESKTOP.id);
    expect(file.features).toHaveLength(5);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Features · 5");
    await expect(page.locator('.features-members a[aria-current="page"]')).toHaveAttribute("data-member", "desktop");
    // The shared set tabs (SetTabs): Members · Features · Flows · Suggestions · Priorities (the target's editor), Features current.
    const setTabs = page.getByRole("navigation", { name: "Set sections" }).getByRole("link");
    await expect(setTabs).toHaveText(["Members", "Features", "Flows", "Suggestions", /^Priorities of /]);
    await expect(page.locator('[data-set-tab="features"]')).toHaveAttribute("aria-current", "page");
    await expect(page.locator("[data-unassigned]")).toHaveText(`unassigned states: ${file.unassigned.length}`);
    await expect(page.locator("tbody tr[data-feature-id]")).toHaveCount(file.features.length);
    for (const f of file.features) {
      const row = featureRow(page, f.id);
      await expect(row.locator('[data-col="name"]')).toHaveText(f.name);
      await expect(row.locator('[data-col="name"]')).toHaveAttribute("title", f.id);
      await expect(row.locator('[data-col="routePrefix"]')).toHaveText(f.routePrefix);
      await expect(row.locator('[data-col="navLabel"]')).toHaveText(f.navLabel ?? "none");
      await expect(row.locator('[data-col="states"]')).toHaveText(String(f.states.length));
      for (const k of ["complete", "partial", "unexplored"] as const) {
        const c = row.locator(`[data-col="coverage"] [data-coverage="${k}"]`);
        await expect(c).toHaveText(`${f.coverage[k]} ${k}`);
        await expect(c.locator('svg[aria-hidden="true"]')).toHaveCount(1);
      }
      await expect(row.locator('[data-col="ratio"]')).toHaveText(percent(f.coverage.ratio));
    }
    await expect(featureRow(page, "/compose|new post").locator('[data-col="ratio"]')).toHaveText("75 %");
    // The set page links here.
    await open(page, `/sets/${FEATURES_SET_ID}`);
    await expect(page.getByRole("navigation", { name: "Set sections" }).getByRole("link", { name: "Features" })).toHaveAttribute("href", PAGE);
    expect(api).toEqual([]);
  });

  test("AC2/AC7: sorting by state count and by ratio, both directions, ties by id; keyboard, aria-sort, the announcement and the URL", async ({ page }) => {
    await open(page, PAGE);
    const file = featuresOf(DESKTOP.id);
    const states = page.locator('th[data-sort-col="states"]');
    const ratio = page.locator('th[data-sort-col="ratio"]');
    const announce = page.locator("[data-sort-announce]");
    // Default: state count descending, nothing announced yet.
    expect(await rowOrder(page)).toEqual(expectedOrder(file.features, "states", "desc"));
    await expect(states).toHaveAttribute("aria-sort", "descending");
    await expect(ratio).toHaveAttribute("aria-sort", "none");
    await expect(announce).toHaveText("");
    await expect(announce).toHaveAttribute("aria-live", "polite");

    // Keyboard only: Tab to the Ratio sort button, then Enter (descending), Enter again (ascending).
    const ratioButton = page.locator('button[data-sort-button="ratio"]');
    let reached = false;
    for (let i = 0; i < 60 && !reached; i++) {
      await page.keyboard.press("Tab");
      reached = await ratioButton.evaluate((b) => b === document.activeElement);
    }
    expect(reached, "the Ratio sort button is reachable by Tab").toBe(true);
    await page.keyboard.press("Enter");
    expect(await rowOrder(page)).toEqual(expectedOrder(file.features, "ratio", "desc"));
    await expect(ratio).toHaveAttribute("aria-sort", "descending");
    await expect(states).toHaveAttribute("aria-sort", "none");
    await expect(announce).toHaveText("Sorted by coverage ratio, descending.");
    expect(new URL(page.url()).searchParams.get("sort")).toBe("ratio:desc");
    // The member tabs follow the client-side sort.
    await expect(page.locator('.features-members a[data-member="tablet"]')).toHaveAttribute("href", `${PAGE}?member=tablet&sort=ratio%3Adesc`);
    await page.keyboard.press("Enter");
    expect(await rowOrder(page)).toEqual(expectedOrder(file.features, "ratio", "asc"));
    await expect(ratio).toHaveAttribute("aria-sort", "ascending");
    await expect(announce).toHaveText("Sorted by coverage ratio, ascending.");
    expect(new URL(page.url()).searchParams.get("sort")).toBe("ratio:asc");
    await expectAxeClean(page, "Features, sorted by ratio ascending");

    // Back to state count: descending, then ascending.
    await page.locator('button[data-sort-button="states"]').click();
    expect(await rowOrder(page)).toEqual(expectedOrder(file.features, "states", "desc"));
    await expect(states).toHaveAttribute("aria-sort", "descending");
    await page.locator('button[data-sort-button="states"]').press("Enter");
    expect(await rowOrder(page)).toEqual(expectedOrder(file.features, "states", "asc"));
    await expect(states).toHaveAttribute("aria-sort", "ascending");
    await expect(announce).toHaveText("Sorted by state count, ascending.");
    expect(new URL(page.url()).searchParams.get("sort")).toBe("states:asc");

    // The ties are real, so the id tie-break is exercised.
    const counts = file.features.map((f) => f.states.length);
    expect(new Set(counts).size).toBeLessThan(counts.length);
    const ratios = file.features.map((f) => f.coverage.ratio);
    expect(new Set(ratios).size).toBeLessThan(ratios.length);

    // A reload keeps the sort (it lives in the URL); the member tabs keep it too.
    await page.reload();
    expect(await rowOrder(page)).toEqual(expectedOrder(file.features, "states", "asc"));
    await expect(states).toHaveAttribute("aria-sort", "ascending");
    await expect(page.locator('.features-members a[data-member="tablet"]')).toHaveAttribute("href", `${PAGE}?member=tablet&sort=states%3Aasc`);
  });

  test("a malformed ?sort= is the default order and is never echoed", async ({ page }) => {
    await open(page, `${PAGE}?sort=${encodeURIComponent("<b>zzsortzz</b>")}`);
    expect(await rowOrder(page)).toEqual(expectedOrder(featuresOf(DESKTOP.id).features, "states", "desc"));
    expect(await renderedHtml(page)).not.toContain("zzsortzz");
  });
});

test.describe("walkthroughs", () => {
  test("AC3: the reached flow shows a Reached badge on its feature's row and links to the reached state", async ({ page }) => {
    await open(page, PAGE);
    const w = walkthroughsOf(DESKTOP.id).find((x) => x.flowId === "publish-post")!;
    const item = flowItem(featureRow(page, w.featureId!), "publish-post");
    await expect(item.locator('[data-walkthrough-badge="reached"]')).toHaveText("Reached");
    await expect(item.locator('[data-walkthrough-badge="reached"] svg[aria-hidden="true"]')).toHaveCount(1);
    const link = item.getByRole("link", { name: "publish-post" });
    const href = `/snapshots/${DESKTOP.id}/states/${w.reachedState}`;
    await expect(link).toHaveAttribute("href", href);
    await link.click();
    await expect(page).toHaveURL(new RegExp(`${href}$`));
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });

  test("pending: badge only, no link", async ({ page }) => {
    await open(page, PAGE);
    const item = flowItem(featureRow(page, "/settings|settings"), "change-email");
    await expect(item.locator('[data-walkthrough-badge="pending"]')).toHaveText("Pending");
    await expect(item.locator('[data-walkthrough-badge="pending"] svg[aria-hidden="true"]')).toHaveCount(1);
    await expect(item.locator("a")).toHaveCount(0);
  });

  test("AC4: the not-found flow with featureId null is under 'Flows not tied to a feature' with explored n states and fallback used; every walkthrough appears exactly once", async ({ page }) => {
    await open(page, PAGE);
    await expect(untied(page).getByRole("heading", { level: 2 })).toContainText("Flows not tied to a feature");
    const walks = walkthroughsOf(DESKTOP.id);
    const exportData = walks.find((x) => x.flowId === "export-data")!;
    expect(exportData.featureId).toBeNull();
    expect(exportData.fallbackUsed).toBe(true);
    const item = flowItem(untied(page), "export-data");
    await expect(item.locator('[data-walkthrough-badge="not-found"]')).toHaveText("Not found");
    await expect(item.locator('[data-walkthrough-badge="not-found"] svg[aria-hidden="true"]')).toHaveCount(1);
    await expect(item.locator("[data-not-found-detail]")).toHaveText(`explored ${exportData.statesExplored} states · fallback used`);
    // A not-found flow tied to a feature, without the fallback.
    const invite = walks.find((x) => x.flowId === "invite-member")!;
    await expect(flowItem(featureRow(page, invite.featureId!), "invite-member").locator("[data-not-found-detail]")).toHaveText(
      `explored ${invite.statesExplored} states`,
    );
    // A featureId no feature has: listed as not tied, never dropped.
    await expect(flowItem(untied(page), "open-billing")).toHaveCount(1);

    // Every walkthrough exactly once, by position and flow id.
    const shown = await page
      .locator("li.flow-item")
      .evaluateAll((els) => els.map((e) => [Number(e.getAttribute("data-walkthrough-index")), e.getAttribute("data-flow-id")] as [number, string]));
    expect(shown.map(([i]) => i).sort((a, b) => a - b)).toEqual(walks.map((_, i) => i));
    for (const [i, flowId] of shown) expect(flowId).toBe(walks[i].flowId);
    // Each sits where its featureId says.
    const features = new Set(featuresOf(DESKTOP.id).features.map((f) => f.id));
    for (const [i, w] of walks.entries()) {
      const where = w.featureId !== null && features.has(w.featureId) ? featureRow(page, w.featureId) : untied(page);
      await expect(where.locator(`li.flow-item[data-walkthrough-index="${i}"]`)).toHaveCount(1);
    }
    await expectAxeClean(page, "Features, populated");
  });

  test("AC8: status is icon plus word; counts and ratios are text, with no score palette and no relative chip", async ({ page }) => {
    await open(page, PAGE);
    const badges = page.locator("[data-walkthrough-badge]");
    const n = await badges.count();
    expect(n).toBe(walkthroughsOf(DESKTOP.id).length);
    for (let i = 0; i < n; i++) {
      await expect(badges.nth(i).locator('svg[aria-hidden="true"]')).toHaveCount(1);
      await expect(badges.nth(i)).toHaveText(/^(Reached|Not found|Pending)$/);
    }
    await expect(page.locator('[class*="score-"], [class*="rel-q"], .scale-legend')).toHaveCount(0);
  });
});

test.describe("members and states", () => {
  test("AC5: switching member changes ?member= and shows that member's features; names come from the set", async ({ page }) => {
    await open(page, PAGE);
    const tabs = page.locator(".features-members [data-member]");
    await expect(tabs).toHaveText(FEATURES_MEMBERS.map((m) => `${m.viewport.name} ${m.viewport.width}×${m.viewport.height}`));
    await page.locator('.features-members a[data-member="tablet"]').click();
    await expect(page).toHaveURL(/\?member=tablet$/);
    await expect(page.locator('.features-members a[aria-current="page"]')).toHaveAttribute("data-member", "tablet");
    const file = featuresOf(TABLET.id);
    expect(await rowOrder(page)).toEqual(expectedOrder(file.features, "states", "desc"));
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(`Features · ${file.features.length}`);
  });

  test("AC5: an unknown or malformed member is the designed not-found state, never echoed; an unknown set is 404", async ({ page }) => {
    for (const q of ["?member=nopezz", `?member=${encodeURIComponent("<i>zzm</i>")}`, "?member=desktop&member=tablet"]) {
      await open(page, `${PAGE}${q}`);
      await expect(page.locator("[data-unknown-member]")).toHaveText("No member with this name in this set. Choose one of the members above.");
      await expect(page.locator(".features-members [data-member]")).toHaveCount(FEATURES_MEMBERS.length);
      await expect(page.locator("tbody tr")).toHaveCount(0);
      const html = await renderedHtml(page);
      expect(html).not.toContain("nopezz");
      expect(html).not.toContain("zzm");
    }
    await expectAxeClean(page, "Features, unknown member");
    for (const id of ["nope-signed-out-set-20261123T000000Z", "..%2F..%2Fetc", "BAD%20ID"]) {
      const res = await page.goto(`/sets/${id}/features`);
      expect(res?.status(), id).toBe(404);
    }
  });

  test("AC6: no features.json is the designed empty state; its walkthroughs still show, all not tied, and malformed entries are counted", async ({ page }) => {
    await open(page, `${PAGE}?member=mobile`);
    await expect(page.locator('[data-empty="features"]')).toHaveText("No feature inventory yet: run ariadne features <run-dir>.");
    await expect(page.locator("[data-unassigned]")).toHaveCount(0);
    const raw = rawWalkthroughsOf(MOBILE.id);
    const records = raw.map((e, i) => [i, e] as const).filter((x): x is readonly [number, WalkthroughJson] => isRecord(x[1]));
    const malformed = raw.length - records.length;
    expect(malformed).toBe(MOBILE.malformed?.length);
    expect(malformed).toBeGreaterThan(0);
    // Each record exactly once, at its file position; the malformed ones are counted, never silently dropped.
    const shown = await page
      .locator("li.flow-item")
      .evaluateAll((els) => els.map((e) => [Number(e.getAttribute("data-walkthrough-index")), e.getAttribute("data-flow-id")] as [number, string]));
    expect(shown.sort((a, b) => a[0] - b[0])).toEqual(records.map(([i, w]) => [i, w.flowId]));
    for (const [, w] of records) await expect(flowItem(untied(page), w.flowId)).toHaveCount(1);
    await expect(page.locator("[data-malformed-walkthroughs]")).toHaveText(
      `${malformed} malformed walkthroughs not shown: the entry is not a walkthrough record.`,
    );
    expect(shown.length + malformed).toBe(raw.length);
    await expect(flowItem(untied(page), "export-data").locator("[data-not-found-detail]")).toHaveText("explored 7 states");
    await expectAxeClean(page, "Features, empty");
  });

  test("AC6: features.json without walkthroughs.json: the table and 'No walkthroughs: crawl with --mode flows'", async ({ page }) => {
    await open(page, `${PAGE}?member=tablet`);
    expect(fs.existsSync(path.join(E2E_RUNS, TABLET.id, "walkthroughs.json"))).toBe(false);
    await expect(page.locator("tbody tr[data-feature-id]")).toHaveCount(featuresOf(TABLET.id).features.length);
    await expect(page.locator('[data-empty="walkthroughs"]')).toHaveText("No walkthroughs: crawl with --mode flows.");
    await expect(page.locator('[data-col="flows"]').first()).toHaveText("no walkthroughs");
    await expectAxeClean(page, "Features, no walkthroughs");
  });

  test("AC6: another featuresVersion renders 'Re-derive needed', not a crash", async ({ page }) => {
    await open(page, `${PAGE}?member=1920x1080`);
    expect(readJson<{ featuresVersion: number }>(WIDE.id, "features.json").featuresVersion).not.toBe(1);
    await expect(page.locator("[data-version-mismatch]")).toHaveText(
      "Re-derive needed: the feature file is from another version. Run ariadne features <run-dir>.",
    );
    await expect(page.locator("tbody tr")).toHaveCount(0);
    // Its walkthroughs.json is damaged: "Could not read" with Retry (rule (g)), never a crash.
    await expect(page.locator('[data-unreadable="walkthroughs"] p')).toHaveText(
      "Could not read walkthroughs.json: the file is damaged or could not be opened. Nothing was changed.",
    );
    await expect(page.locator('[data-retry="walkthroughs"]')).toHaveText("Retry");
    await expect(page.locator('[data-retry="walkthroughs"]')).toHaveAttribute("href", `${PAGE}?member=1920x1080`);
    await expectAxeClean(page, "Features, version mismatch and unreadable walkthroughs");
  });
});

test.describe("security and writes", () => {
  test("[SEC MOD-1] hostile feature text and flow ids render as literal text; no script, no dialog, no javascript: link", async ({ page }) => {
    armXss(page);
    await open(page, PAGE);
    await expectNoXss(page, { shown: [HOSTILE_TEXT, HOSTILE_ROUTE_PREFIX, HOSTILE_FLOW] });
    const hostile = featuresOf(DESKTOP.id).features.find((f) => f.routePrefix.includes(SCRIPT_PAYLOAD))!;
    await expect(featureRow(page, hostile.id).locator('[data-col="name"]')).toHaveText(hostile.name);
    await expect(featureRow(page, hostile.id).locator('[data-col="navLabel"]')).toHaveText(hostile.navLabel!);
    await expect(featureRow(page, hostile.id).locator('[data-col="routePrefix"]')).toHaveText(hostile.routePrefix);
    const item = flowItem(page, HOSTILE_FLOW);
    await expect(item.locator(".flow-id")).toHaveText(HOSTILE_FLOW);
    expect(HOSTILE_FLOW).toContain(HTML_PAYLOAD);
    // Its reachedState is a javascript: URL, not a state id: never a link.
    expect(walkthroughsOf(DESKTOP.id).find((w) => w.flowId === HOSTILE_FLOW)?.reachedState).toBe(JS_URL);
    await expect(item.locator("a")).toHaveCount(0);
    await expect(item.locator("[data-reached-invalid]")).toHaveText("reached; state id not valid");
    expect(await renderedHtml(page), "the invalid reachedState is not echoed").not.toContain(JS_URL);
    const hrefs = await page.locator("a[href]").evaluateAll((els) => els.map((e) => [e.getAttribute("href") ?? "", e.getAttribute("rel")] as [string, string | null]));
    for (const [href, rel] of hrefs) {
      expect(href.toLowerCase().startsWith("javascript:"), href).toBe(false);
      if (/^https?:/i.test(href)) expect(rel).toBe("noopener noreferrer");
    }
  });

  test("AC9: read-only: no API request, no CLI call, and git status is unchanged", async ({ page }) => {
    const api = watchApi(page);
    for (const m of FEATURES_MEMBERS) await open(page, `${PAGE}?member=${encodeURIComponent(m.viewport.name)}`);
    await open(page, PAGE);
    await page.locator('button[data-sort-button="ratio"]').click();
    await expect(page.locator('th[data-sort-col="ratio"]')).toHaveAttribute("aria-sort", "descending");
    expect(api).toEqual([]);
    expect(stubCalls().length).toBe(stubBefore);
    expect(fs.existsSync(path.join(REPO, "ui", "app", "api", "features"))).toBe(false);
    expect(gitStatus()).toBe(gitBefore);
  });
});
