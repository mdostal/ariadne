// ui-crawl-sets-list: the crawl sets list, the crawl set page (/sets/<id>) and the states route
// (/snapshots/<id>/states) on the production standalone build, with the badges, the 404s, the XSS
// harness and axe. Spec: .pHive/epics/ui-complexity-scoring/specs/ui-crawl-sets-list.feature
// The own-UI redesign (pass 1, option C) moved the list from '/' (now the inbox, inbox.spec.ts) to the
// Sets tab, /sets: one compact row per set, the older sets of a target folded under "N earlier sets",
// and a filter (sets-list.spec.ts). Each member's row (crawl, states, coverage, chunks, scores, States
// link) moved with the members table to the set page, so those assertions moved there too; the
// breadcrumbs became one back link.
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

/** A set's compact row on /sets. */
const setRow = (page: Page, setId: string): Locator => page.locator(`li.set-row[data-set-id="${setId}"]`);
/** Opens target "fixture"'s sheet (pass 3), which lists every set of it as a compact row. */
async function openTarget(page: Page): Promise<void> {
  const link = page.locator('li.target-row[data-target="fixture"] a[data-sheet-link="target"]');
  await link.click();
  await expect(page.locator('[data-sheet="target"]')).toHaveAttribute("data-sheet-key", (await link.getAttribute("data-sheet-key"))!);
}
/** The members table of the set page that is open. */
const members = (page: Page): Locator => page.getByRole("table", { name: /^Members of crawl set/ });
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

test.describe("'/sets': the crawl sets list", () => {
  test("both sets are listed newest first with target, role, mode, created time, members and states, in the target's sheet", async ({ page }) => {
    const { setA, setB } = runs();
    const res = await page.goto("/sets");
    expect(res?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1, name: "Sets" })).toBeVisible();
    await expect(page.locator("[data-set-count]")).toHaveText("2 sets · 1 target · newest first");
    // Pass 3: both sets are target "fixture", one row whose newest set is B; the target's sheet (docked
    // at this width) lists every set of it, newest first.
    await expect(page.locator("li.target-row")).toHaveCount(1);
    await expect(page.locator('li.target-row[data-target="fixture"]')).toHaveAttribute("data-latest-set-id", setB.id);
    await openTarget(page);
    await expect(page.locator("li.set-row[data-set-id]")).toHaveCount(2);
    expect(await page.locator("li.set-row[data-set-id]").evaluateAll((els) => els.map((e) => e.getAttribute("data-set-id")))).toEqual([setB.id, setA.id]);
    await expect(setRow(page, setB.id)).toBeVisible();
    await expect(setRow(page, setA.id)).toBeVisible();

    for (const set of [setA, setB]) {
      const r = setRow(page, set.id);
      const file = setOf(set.id);
      await expect(r.locator(".set-row-name b")).toHaveText("fixture · signed-out");
      await expect(r.locator(".set-time")).toHaveText(shownTime(file.createdAt));
      await expect(r.locator(".tag")).toHaveText("bounded");
      await expect(r.getByRole("link", { name: /^Open set/ })).toHaveAttribute("href", `/sets/${set.id}`);
      const chips = file.viewports.map((v) => {
        const snap = set.members[v.name];
        if (!snap) return `${v.name} pending`;
        const c = countsOf(graphOf(snap));
        return `${v.name} ${c.partial === 0 && c.unexplored === 0 ? "complete" : "partial"}`;
      });
      await expect(r.getByRole("img", { name: /^Members:/ })).toHaveAccessibleName(`Members: ${chips.join(", ")}`);
      const states = Object.values(set.members).reduce((n, snap) => n + (snap ? graphOf(snap).states.length : 0), 0);
      await expect(r.locator("[data-states]")).toHaveText(`${states} ${states === 1 ? "state" : "states"}`);
    }
  });

  test("set B carries 'Unfinished crawl' and its mobile member shows 'pending' with dashes; set A has no unfinished badge", async ({ page }) => {
    const { setA, setB } = runs();
    await page.goto("/sets");
    const b = setRow(page, setB.id);
    await expect(b.locator('[data-badge="unfinished"]')).toHaveText("Unfinished crawl");
    await expect(b.locator('[data-badge="running"]')).toHaveCount(0);
    await expect(setRow(page, setA.id).locator('[data-badge="unfinished"]')).toHaveCount(0);
    // The member rows are on the set page.
    await page.goto(`/sets/${setB.id}`);
    const mobile = row(members(page), "mobile");
    await expect(cell(mobile, "crawl")).toHaveText("pending");
    for (const col of ["states", "coverage", "chunks", "scores"]) await expect(cell(mobile, col)).toHaveText("—");
    await expect(mobile.getByRole("link")).toHaveCount(0);
  });

  test("set A carries 'Stale scores'; tablet shows 'Stale: graph changed'; a member with no scores.json shows 'Not measured'", async ({ page }) => {
    const { setA, setB } = runs();
    await page.goto("/sets");
    const a = setRow(page, setA.id);
    await expect(a.locator('[data-badge="stale"]')).toHaveText("Stale scores");
    await expect(a.locator('[data-badge="not-measured"]')).toHaveCount(0);
    const b = setRow(page, setB.id);
    await expect(b.locator('[data-badge="not-measured"]')).toHaveText("Not measured");
    await expect(b.locator('[data-badge="stale"]')).toHaveCount(0);
    await page.goto(`/sets/${setA.id}`);
    await expect(cell(row(members(page), "tablet"), "scores")).toHaveText("Stale: graph changed");
    await expect(cell(row(members(page), "desktop"), "scores")).toHaveText("Measured");
    await expect(cell(row(members(page), "mobile"), "scores")).toHaveText("Measured");
    await page.goto(`/sets/${setB.id}`);
    await expect(cell(row(members(page), "desktop"), "scores")).toHaveText("Not measured");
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
      await page.goto("/sets");
      const b = setRow(page, setB.id);
      await expect(b.locator('[data-badge="running"]')).toHaveText("Running");
      await expect(b.locator('[data-badge="unfinished"]')).toHaveCount(0);
      await expect(setRow(page, runs().setA.id).locator('[data-badge="running"]')).toHaveCount(0);
      await openTarget(page);
      expect(await expectBadgesInWords(page)).toBeGreaterThan(0);
      await expectAxeClean(page, "/sets with a running set");
    } finally {
      fs.rmSync(queueFile, { force: true });
      fs.rmSync(path.join(E2E_HOME, "jobs", `${id}.json`), { force: true });
    }
    await page.goto("/sets");
    await expect(setRow(page, setB.id).locator('[data-badge="unfinished"]')).toHaveText("Unfinished crawl");
    await expect(setRow(page, setB.id).locator('[data-badge="running"]')).toHaveCount(0);
  });

  test("[SEC MOD-1] snapshots outside any set are listed under 'Other snapshots'; no payload runs", async ({ page }) => {
    armXss(page);
    await page.goto("/sets");
    const other = page.getByRole("region", { name: /^Other snapshots/ });
    await expect(other.getByRole("heading", { level: 2 })).toHaveText("Other snapshots 1");
    const r = other.locator(`tr[data-snapshot-id="${XSS_SNAPSHOT_ID}"]`);
    await expect(r).toHaveCount(1);
    await expect(r.getByRole("link", { name: `States of ${XSS_SNAPSHOT_ID}` })).toHaveAttribute("href", `/snapshots/${XSS_SNAPSHOT_ID}/states`);
    // Set members are not repeated there.
    for (const id of Object.values(runs().setA.members)) await expect(other.locator(`tr[data-snapshot-id="${id}"]`)).toHaveCount(0);
    // /sets shows ids, slugs, words and counts only, never crawled text, so no payload is expected on it.
    await expectNoXss(page, { shown: [] });
  });

  test("'/sets' is axe-clean and every badge is an icon plus a word", async ({ page }) => {
    await page.goto("/sets");
    await openTarget(page);
    expect(await expectBadgesInWords(page)).toBeGreaterThanOrEqual(3);
    await expectAxeClean(page, "/sets");
  });
});

test.describe("/sets/<id>: the crawl set page", () => {
  test("'Open set' opens the set page with its badges, facts and members table", async ({ page }) => {
    const { setA } = runs();
    const file = setOf(setA.id);
    await page.goto("/sets");
    await openTarget(page);
    await setRow(page, setA.id).getByRole("link", { name: /^Open set/ }).click();
    await expect(page).toHaveURL(`/sets/${setA.id}`);
    await expect(page.getByRole("link", { name: "Back to Sets" })).toHaveAttribute("href", "/sets");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("fixture · signed-out");
    // Pass 2: the fact tiles became one meta line under the title (mode, created, id, breakpoints).
    const meta = page.locator("[data-set-meta]");
    await expect(meta.locator("time")).toHaveText(shownTime(file.createdAt));
    await expect(meta.locator("[data-set-id]")).toHaveText(setA.id);
    await expect(page.locator('.title-row [data-badge="stale"]')).toHaveText("Stale scores");
    await expect(page.getByRole("navigation", { name: "Set sections" }).getByRole("link", { name: "Members" })).toHaveAttribute("aria-current", "page");
    await expect(meta).toContainText("Mode: bounded");
    const table = members(page);
    await expect(table).toHaveAccessibleName(`Members of crawl set fixture · signed-out, created ${shownTime(file.createdAt)}`);
    await expect(table.locator("tbody tr")).toHaveCount(3);
    // Set A's members are its three viewports, desktop, tablet and mobile, in that order.
    expect(await table.locator("tbody tr").evaluateAll((els) => els.map((e) => e.getAttribute("data-viewport")))).toEqual(["desktop", "tablet", "mobile"]);
    await expect(table.getByRole("columnheader", { name: "Open" })).toBeVisible();
    for (const [name, snap] of Object.entries(setA.members)) {
      await expect(row(table, name).getByRole("link", { name: `States of ${name}` })).toHaveAttribute("href", `/snapshots/${snap}/states`);
      // Pass 2: each member also links its graph, and says its crawl in short.
      await expect(row(table, name).getByRole("link", { name: `Graph of ${name}` })).toHaveAttribute("href", `/graph/${snap}`);
      await expect(cell(row(table, name), "summary")).not.toBeEmpty();
    }
    await expect(cell(row(table, "tablet"), "scores")).toHaveText("Stale: graph changed");
    await expectBadgesInWords(page);
    await expectAxeClean(page, "/sets/<set A>");
  });

  test("every member row: viewport, crawl status, states, coverage counts, chunks and its States link", async ({ page }) => {
    const { setA, setB } = runs();
    for (const set of [setA, setB]) {
      const file = setOf(set.id);
      await page.goto(`/sets/${set.id}`);
      const table = members(page);
      await expect(table.locator("tbody tr")).toHaveCount(file.viewports.length);
      for (const v of file.viewports) {
        const r = row(table, v.name);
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
  });

  test("set B's page: Unfinished crawl, Not measured and the pending member", async ({ page }) => {
    const { setB } = runs();
    await page.goto(`/sets/${setB.id}`);
    await expect(page.locator('.title-row [data-badge="unfinished"]')).toHaveText("Unfinished crawl");
    await expect(page.locator('.title-row [data-badge="not-measured"]')).toHaveText("Not measured");
    await expect(cell(row(members(page), "mobile"), "crawl")).toHaveText("pending");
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
    await page.goto(`/sets/${setA.id}`);
    await row(members(page), "desktop").getByRole("link", { name: "States of desktop" }).click();
    await expect(page).toHaveURL(`/snapshots/${id}/states`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(`States · ${g.states.length}`);
    await expect(page.getByRole("link", { name: "Back to fixture · signed-out" })).toHaveAttribute("href", `/sets/${setA.id}`);
    // Pass 2: the page opens on its verdict and busiest cards; "All N states" opens the full table.
    await expect(page.getByRole("region", { name: "States verdict" })).toBeVisible();
    await page.locator("[data-all-states]").click();
    await expect(page).toHaveURL(`/snapshots/${id}/states?view=all`);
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
    const res = await page.goto(`/snapshots/${XSS_SNAPSHOT_ID}/states?view=all`);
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
      // The first view (verdict, no busiest cards: not measured) renders; the full table lists the rows.
      expect((await page.goto(`/snapshots/${id}/states`))?.status()).toBe(200);
      await expect(page.locator("[data-verdict-sentence]")).toContainText("2 states on");
      const res = await page.goto(`/snapshots/${id}/states?view=all`);
      expect(res?.status()).toBe(200);
      const rows = page.getByRole("table").locator("tbody tr");
      await expect(rows).toHaveCount(2);
      const odd = page.locator('tr[data-state-id="1111111111111111"]');
      await expect(odd.locator('[data-col="title"]')).toHaveText("");
      await expect(odd.getByRole("rowheader").getByRole("link")).toHaveText("(no route)");
      // The back link goes to Sets only: no /sets/<id> link built from a value that is not a set id.
      const back = page.locator("[data-back]");
      await expect(back).toHaveCount(1);
      await expect(back).toHaveAttribute("href", "/sets");
      await expect(back).toHaveAccessibleName("Back to Sets");
      await expectAxeClean(page, "/snapshots/<damaged>/states");
      // '/' and '/sets' still render; a graph a summary cannot show is left out of the lists.
      expect((await page.goto("/"))?.status()).toBe(200);
      expect((await page.goto("/sets"))?.status()).toBe(200);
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
