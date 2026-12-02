// ui-crawl-sets-list: the crawl sets list ('/'), the crawl set page (/sets/<id>) and the states route
// (/snapshots/<id>/states) on the production standalone build, with the badges, the 404s, the XSS
// harness and axe. Spec: .pHive/epics/ui-complexity-scoring/specs/ui-crawl-sets-list.feature
// ui-states-table replaced the minimal states index on that route with the States table: the
// assertions below changed only where the table's markup differs (the h1 count, the column headers,
// and the dialogs / discovery depth / controls columns, which the table does not have).
//
// global-setup.ts ran ui/e2e/fixtures/make-runs.ts: set A (fixture at desktop, tablet, mobile,
// measured; tablet's graph.json rewritten after the measure) and set B (desktop crawled, mobile
// pending), plus the synthetic xss-fixture snapshot outside any set. This file runs first
// (alphabetical order, one worker) and removes the job and queue files it writes.
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import type { RunsSummary } from "./fixtures/make-runs";
import { E2E_HOME, E2E_RUNS, RUNS_SUMMARY } from "./env";
import { armXss, expectNoXss, XSS_SNAPSHOT_ID, XSS_STATE_ID } from "./fixtures/hostile";
import { axe, axeViolationsSoFar, jobStatus, newJobId, raw, writeJob } from "./helpers";

test.describe.configure({ mode: "serial" });

const runs = (): RunsSummary => JSON.parse(fs.readFileSync(RUNS_SUMMARY, "utf8")) as RunsSummary;

interface GraphFile {
  snapshot: { status: string };
  states: { id: string; route: string; title: string; dialogs: string[]; depth: number; controls: unknown[]; explored: boolean; actionsCapped: number; depthCapped: boolean }[];
}
const graphOf = (id: string): GraphFile => JSON.parse(fs.readFileSync(path.join(E2E_RUNS, id, "graph.json"), "utf8")) as GraphFile;
interface SetFile {
  createdAt: string;
  viewports: { name: string; class: string; width: number; height: number; hasTouch?: boolean }[];
}
const setOf = (id: string): SetFile => JSON.parse(fs.readFileSync(path.join(E2E_RUNS, "sets", id, "set.json"), "utf8")) as SetFile;

/** The one coverage rule, restated for the assertions (src/measure/scores.ts stateCoverage). */
const coverageOf = (s: GraphFile["states"][number]): "complete" | "partial" | "unexplored" =>
  !s.explored ? "unexplored" : s.actionsCapped > 0 || s.depthCapped ? "partial" : "complete";
const countsOf = (g: GraphFile) => {
  const c = { complete: 0, partial: 0, unexplored: 0 };
  for (const s of g.states) c[coverageOf(s)]++;
  return c;
};
/** formatTime in ui/lib/format.ts. */
const shownTime = (iso: string): string => `${new Date(iso).toISOString().slice(0, 16).replace("T", " ")} UTC`;

const panel = (page: Page, setId: string): Locator => page.locator(`section[data-set-id="${setId}"]`);
const row = (scope: Locator, viewport: string): Locator => scope.locator(`tr[data-viewport="${viewport}"]`);
const cell = (r: Locator, col: string): Locator => r.locator(`[data-col="${col}"]`);

const SCHEMES = ["light", "dark"] as const;
async function expectAxeClean(page: Page, what: string): Promise<void> {
  for (const colorScheme of SCHEMES) {
    await page.emulateMedia({ colorScheme });
    expect(await axe(page), `${what} (${colorScheme})`).toEqual([]);
  }
  await page.emulateMedia({ colorScheme: "light" });
}

/** Every badge on the page is an aria-hidden icon next to a visible word. */
async function expectBadgesInWords(page: Page): Promise<number> {
  const badges = page.locator(".badge");
  const n = await badges.count();
  for (let i = 0; i < n; i++) {
    const b = badges.nth(i);
    await expect(b.locator('svg[aria-hidden="true"]')).toHaveCount(1);
    expect(((await b.innerText()) ?? "").trim().length, `badge ${i} has a word`).toBeGreaterThan(1);
  }
  return n;
}

test.afterAll(() => {
  console.log(`[metric] ui.axe_violations.crawl_sets_list = ${axeViolationsSoFar()}`);
});

test.describe("'/': the crawl sets list", () => {
  test("both sets are listed newest first with target, role, mode, created time and one row per member", async ({ page }) => {
    const { setA, setB } = runs();
    const res = await page.goto("/");
    expect(res?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1, name: "Crawl sets" })).toBeVisible();
    await expect(page.locator("[data-set-count]")).toHaveText("2 sets · newest first");
    await expect(page.locator("section[data-set-id]")).toHaveCount(2);
    expect(await page.locator("section[data-set-id]").evaluateAll((els) => els.map((e) => e.getAttribute("data-set-id")))).toEqual([setB.id, setA.id]);

    for (const set of [setA, setB]) {
      const p = panel(page, set.id);
      const file = setOf(set.id);
      await expect(p.getByRole("heading", { level: 2 })).toHaveText(`fixture · signed-out ${shownTime(file.createdAt)}`);
      await expect(p.locator(".tag")).toHaveText("mode bounded");
      await expect(p.getByRole("link", { name: /^Open set/ })).toHaveAttribute("href", `/sets/${set.id}`);
      await expect(p.getByRole("table")).toHaveAccessibleName(`Members of crawl set fixture · signed-out, created ${shownTime(file.createdAt)}`);
      await expect(p.locator("tbody tr")).toHaveCount(file.viewports.length);
      for (const v of file.viewports) {
        const r = row(p, v.name);
        await expect(r.getByRole("rowheader")).toHaveText(`${v.name} ${v.class} · ${v.width}×${v.height}${v.hasTouch ? " touch" : ""}`);
        const snap = set.members[v.name];
        if (!snap) continue;
        const g = graphOf(snap);
        const c = countsOf(g);
        await expect(cell(r, "crawl")).toHaveText(g.snapshot.status);
        await expect(cell(r, "states")).toHaveText(String(g.states.length));
        for (const k of ["complete", "partial", "unexplored"] as const) {
          await expect(cell(r, "coverage").locator(`[data-coverage="${k}"]`)).toHaveText(`${c[k]} ${k}`);
        }
        await expect(cell(r, "chunks")).toHaveText("0");
        await expect(r.getByRole("link", { name: `States of ${v.name}` })).toHaveAttribute("href", `/snapshots/${snap}/states`);
      }
    }
    // Set A's members are its three viewports, desktop, tablet and mobile, in that order.
    expect(await panel(page, setA.id).locator("tbody tr").evaluateAll((els) => els.map((e) => e.getAttribute("data-viewport")))).toEqual(["desktop", "tablet", "mobile"]);
  });

  test("set B carries 'Unfinished crawl' and its mobile member shows 'pending' with dashes; set A has no unfinished badge", async ({ page }) => {
    const { setA, setB } = runs();
    await page.goto("/");
    const b = panel(page, setB.id);
    await expect(b.locator('[data-badge="unfinished"]')).toHaveText("Unfinished crawl");
    await expect(b.locator('[data-badge="running"]')).toHaveCount(0);
    const mobile = row(b, "mobile");
    await expect(cell(mobile, "crawl")).toHaveText("pending");
    for (const col of ["states", "coverage", "chunks", "scores"]) await expect(cell(mobile, col)).toHaveText("—");
    await expect(mobile.getByRole("link")).toHaveCount(0);
    await expect(panel(page, setA.id).locator('[data-badge="unfinished"]')).toHaveCount(0);
  });

  test("set A carries 'Stale scores'; tablet shows 'Stale: graph changed'; a member with no scores.json shows 'Not measured'", async ({ page }) => {
    const { setA, setB } = runs();
    await page.goto("/");
    const a = panel(page, setA.id);
    await expect(a.locator('.set-head [data-badge="stale"]')).toHaveText("Stale scores");
    await expect(cell(row(a, "tablet"), "scores")).toHaveText("Stale: graph changed");
    await expect(cell(row(a, "desktop"), "scores")).toHaveText("Measured");
    await expect(cell(row(a, "mobile"), "scores")).toHaveText("Measured");
    await expect(a.locator('[data-badge="not-measured"]')).toHaveCount(0);
    const b = panel(page, setB.id);
    await expect(cell(row(b, "desktop"), "scores")).toHaveText("Not measured");
    await expect(b.locator('.set-head [data-badge="not-measured"]')).toHaveText("Not measured");
    await expect(b.locator('[data-badge="stale"]')).toHaveCount(0);
  });

  test("an active job whose queue file names set B: 'Running' replaces 'Unfinished crawl', and goes away with the job", async ({ page }) => {
    const { setB } = runs();
    const id = newJobId();
    const queueFile = path.join(E2E_HOME, "queue", `${id}.json`);
    writeJob(jobStatus(id, { state: "running", startedAt: "2026-11-22T10:00:00Z", member: "mobile" }));
    fs.mkdirSync(path.dirname(queueFile), { recursive: true, mode: 0o700 });
    fs.writeFileSync(queueFile, JSON.stringify({
      jobVersion: 1, id, kind: "crawl-set-chunk", target: "fixture", setId: setB.id, createdAt: "2026-11-22T10:00:00Z",
      createdBy: "cli", args: [], repeat: { until: "frontier-empty", maxChunks: null },
    }));
    try {
      await page.goto("/");
      const b = panel(page, setB.id);
      await expect(b.locator('[data-badge="running"]')).toHaveText("Running");
      await expect(b.locator('[data-badge="unfinished"]')).toHaveCount(0);
      await expect(panel(page, runs().setA.id).locator('[data-badge="running"]')).toHaveCount(0);
      expect(await expectBadgesInWords(page)).toBeGreaterThan(0);
      await expectAxeClean(page, "/ with a running set");
    } finally {
      fs.rmSync(queueFile, { force: true });
      fs.rmSync(path.join(E2E_HOME, "jobs", `${id}.json`), { force: true });
    }
    await page.goto("/");
    await expect(panel(page, setB.id).locator('[data-badge="unfinished"]')).toHaveText("Unfinished crawl");
    await expect(panel(page, setB.id).locator('[data-badge="running"]')).toHaveCount(0);
  });

  test("[SEC MOD-1] snapshots outside any set are listed under 'Other snapshots'; no payload runs", async ({ page }) => {
    armXss(page);
    await page.goto("/");
    const other = page.getByRole("region", { name: /^Other snapshots/ });
    await expect(other.getByRole("heading", { level: 2 })).toHaveText("Other snapshots 1");
    const r = other.locator(`tr[data-snapshot-id="${XSS_SNAPSHOT_ID}"]`);
    await expect(r).toHaveCount(1);
    await expect(r.getByRole("link", { name: `States of ${XSS_SNAPSHOT_ID}` })).toHaveAttribute("href", `/snapshots/${XSS_SNAPSHOT_ID}/states`);
    // Set members are not repeated there.
    for (const id of Object.values(runs().setA.members)) await expect(other.locator(`tr[data-snapshot-id="${id}"]`)).toHaveCount(0);
    // '/' shows ids, slugs, words and counts only, never crawled text, so no payload is expected on it.
    await expectNoXss(page, { shown: [] });
  });

  test("'/' is axe-clean and every badge is an icon plus a word", async ({ page }) => {
    await page.goto("/");
    expect(await expectBadgesInWords(page)).toBeGreaterThanOrEqual(3);
    await expectAxeClean(page, "/");
  });
});

test.describe("/sets/<id>: the crawl set page", () => {
  test("'Open set' opens the set page with its badges, facts and members table", async ({ page }) => {
    const { setA } = runs();
    const file = setOf(setA.id);
    await page.goto("/");
    await panel(page, setA.id).getByRole("link", { name: /^Open set/ }).click();
    await expect(page).toHaveURL(`/sets/${setA.id}`);
    const crumbs = page.getByRole("navigation", { name: "Breadcrumb" });
    await expect(crumbs.getByRole("link", { name: "Crawl sets" })).toHaveAttribute("href", "/");
    await expect(crumbs.locator('[aria-current="page"]')).toHaveText(`fixture · signed-out · ${shownTime(file.createdAt)}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("fixture · signed-out");
    await expect(page.locator('.title-row [data-badge="stale"]')).toHaveText("Stale scores");
    await expect(page.getByRole("navigation", { name: "Set sections" }).getByRole("link", { name: "Members" })).toHaveAttribute("aria-current", "page");
    await expect(page.locator(".fact-tile").filter({ hasText: "Mode" }).locator("dd")).toHaveText("bounded");
    const table = page.getByRole("table");
    await expect(table.locator("tbody tr")).toHaveCount(3);
    await expect(table.getByRole("columnheader", { name: "Open" })).toBeVisible();
    for (const [name, snap] of Object.entries(setA.members)) {
      await expect(row(table, name).getByRole("link", { name: `States of ${name}` })).toHaveAttribute("href", `/snapshots/${snap}/states`);
    }
    await expect(cell(row(table, "tablet"), "scores")).toHaveText("Stale: graph changed");
    await expectBadgesInWords(page);
    await expectAxeClean(page, "/sets/<set A>");
  });

  test("set B's page: Unfinished crawl, Not measured and the pending member", async ({ page }) => {
    const { setB } = runs();
    await page.goto(`/sets/${setB.id}`);
    await expect(page.locator('.title-row [data-badge="unfinished"]')).toHaveText("Unfinished crawl");
    await expect(page.locator('.title-row [data-badge="not-measured"]')).toHaveText("Not measured");
    await expect(cell(row(page.getByRole("table"), "mobile"), "crawl")).toHaveText("pending");
    await expectAxeClean(page, "/sets/<set B>");
  });

  test("an unknown or malformed set id returns 404", async ({ page }) => {
    for (const p of ["/sets/fixture-signed-out-set-20990101T000000Z", "/sets/a..b", "/sets/..%2F..%2Fetc"]) {
      expect((await raw({ path: p })).status, p).toBe(404);
    }
    const res = await page.goto("/sets/fixture-signed-out-set-20990101T000000Z");
    expect(res?.status()).toBe(404);
    await expect(page.getByRole("heading", { level: 1, name: "Not found" })).toBeVisible();
  });
});

test.describe("/snapshots/<id>/states: the states route (the States table since ui-states-table)", () => {
  test("a member's States link lists every state with route, title and coverage", async ({ page }) => {
    const { setA } = runs();
    const id = setA.members.desktop;
    const g = graphOf(id);
    await page.goto("/");
    await row(panel(page, setA.id), "desktop").getByRole("link", { name: "States of desktop" }).click();
    await expect(page).toHaveURL(`/snapshots/${id}/states`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(`States · ${g.states.length}`);
    const crumbs = page.getByRole("navigation", { name: "Breadcrumb" });
    await expect(crumbs.getByRole("link", { name: "fixture · signed-out" })).toHaveAttribute("href", `/sets/${setA.id}`);
    const table = page.getByRole("table");
    // The States table's State group (its family and Scores columns are ui-states-table's spec).
    await expect(table.locator('thead th[scope="colgroup"]').first()).toHaveText("State");
    const heads = table.locator("thead tr").nth(1).locator("th");
    await expect(heads.nth(0)).toHaveText(/^Route/);
    await expect(heads.nth(1)).toHaveText(/^Title/);
    await expect(heads.nth(2)).toHaveText("Coverage");
    await expect(table.locator("tbody tr")).toHaveCount(g.states.length);
    for (const s of g.states) {
      const r = table.locator(`tr[data-state-id="${s.id}"]`);
      await expect(r.getByRole("rowheader").getByRole("link")).toHaveAttribute("href", `/snapshots/${id}/states/${s.id}`);
      await expect(r.getByRole("rowheader")).toHaveText(s.route);
      await expect(r.locator('[data-col="title"]')).toHaveText(s.title);
      await expect(r.locator('[data-col="coverage"]')).toHaveText(coverageOf(s));
    }
    await expectAxeClean(page, "/snapshots/<desktop>/states");
  });

  test("[SEC MOD-1] the xss-fixture states index shows the crawled payloads as literal text and runs none", async ({ page }) => {
    armXss(page);
    const res = await page.goto(`/snapshots/${XSS_SNAPSHOT_ID}/states`);
    expect(res?.status()).toBe(200);
    const r = page.locator(`tr[data-state-id="${XSS_STATE_ID}"]`);
    await expect(r.getByRole("rowheader").getByRole("link")).toHaveAttribute("href", `/snapshots/${XSS_SNAPSHOT_ID}/states/${XSS_STATE_ID}`);
    // The title and the route each hold both payloads (hostile.ts); the table has no dialogs column.
    await expectNoXss(page);
    await expectAxeClean(page, "/snapshots/<xss>/states");
  });

  test("the Scores line reads 'not measured' only for a snapshot with no scores.json (NoScoresError)", async ({ page }) => {
    const { setA, setB } = runs();
    await page.goto(`/snapshots/${setB.members.desktop}/states`);
    await expect(page.locator("[data-scores]")).toHaveText("not measured");
    await page.goto(`/snapshots/${setA.members.desktop}/states`);
    await expect(page.locator("[data-scores]")).not.toHaveText("not measured");
    await expect(page.locator("[data-scores]")).not.toHaveText("unavailable");
  });

  test("a damaged graph: null and non-object states are left out, odd fields render as nothing, a crawlSet that is not a set id gets no link", async ({ page }) => {
    const { fixture } = runs();
    const id = "damaged-e2e";
    const dir = path.join(E2E_RUNS, id);
    const g = JSON.parse(fs.readFileSync(path.join(E2E_RUNS, fixture.id, "graph.json"), "utf8"));
    const first = g.states[0];
    g.snapshot.id = id;
    g.snapshot.crawlSet = "../../etc/passwd";
    g.states = [null, 7, "x", [], { ...first, id: "1111111111111111", route: { a: 1 }, title: 42, dialogs: [null, "Menu"], controls: "x", depth: "deep" }, first];
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "graph.json"), JSON.stringify(g));
    try {
      const res = await page.goto(`/snapshots/${id}/states`);
      expect(res?.status()).toBe(200);
      const rows = page.getByRole("table").locator("tbody tr");
      await expect(rows).toHaveCount(2);
      const odd = page.locator('tr[data-state-id="1111111111111111"]');
      await expect(odd.locator('[data-col="title"]')).toHaveText("");
      await expect(odd.getByRole("rowheader").getByRole("link")).toHaveText("(no route)");
      // The breadcrumb links only to Crawl sets: no /sets/ link built from a value that is not a set id.
      const crumbs = page.getByRole("navigation", { name: "Breadcrumb" });
      await expect(crumbs.getByRole("link")).toHaveCount(1);
      await expect(crumbs.getByRole("link")).toHaveAttribute("href", "/");
      await expectAxeClean(page, "/snapshots/<damaged>/states");
      // '/' still renders; a graph a summary cannot show is left out of the lists.
      expect((await page.goto("/"))?.status()).toBe(200);
      await expect(page.locator(`tr[data-snapshot-id="${id}"]`)).toHaveCount(0);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test("an id containing '..', or one the runs root does not hold, returns 404", async ({ page }) => {
    for (const p of ["/snapshots/a..b/states", "/snapshots/..%2F..%2Fetc/states", "/snapshots/no-such-snapshot/states", "/snapshots/sets/states"]) {
      expect((await raw({ path: p })).status, p).toBe(404);
    }
    const res = await page.goto("/snapshots/no-such-snapshot/states");
    expect(res?.status()).toBe(404);
    await expect(page.getByRole("heading", { level: 1, name: "Not found" })).toBeVisible();
  });
});
