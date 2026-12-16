// The inbox, '/' (pass 1 of the own-UI redesign, option C "Inbox first", with graft 3's verdict and
// graft 2's "?" explainers), and the first-run home with the logo fold. On the fixture runs root
// (global-setup.ts: set A measured with stale tablet scores, set B unfinished and not measured) the inbox
// holds set B's unfinished crawl, set A's stale scores and set B's missing scores. Earlier specs leave
// failed job files in ARIADNE_HOME/jobs, so the Jobs group is read from the page, never assumed empty.
//
// The first-run test starts a second standalone server on NO_REPO_CURVES_PORT (free until
// scores-curves.spec.ts, which runs later) over an empty runs root, and stops it in afterAll.
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import type { RunsSummary } from "./fixtures/make-runs";
import { E2E_HOME, E2E_ROOT, NO_REPO_CURVES_PORT, RUNS_SUMMARY } from "./env";
import { axe, jobStatus, newJobId, writeJob } from "./helpers";
import { EXPLAIN } from "../lib/explain";
import { ERROR_TEXT } from "../lib/job-messages";

test.describe.configure({ mode: "serial" });

const runs = (): RunsSummary => JSON.parse(fs.readFileSync(RUNS_SUMMARY, "utf8")) as RunsSummary;
const SERVER = path.resolve(__dirname, "..", ".next", "standalone", "ui", "server.js");
const EMPTY_ROOT = path.join(E2E_ROOT, "first-run");

let firstRun: ChildProcess | null = null;

test.afterAll(async () => {
  if (firstRun) {
    const done = new Promise((resolve) => firstRun?.once("exit", resolve));
    firstRun.kill("SIGTERM");
    await done;
  }
  fs.rmSync(EMPTY_ROOT, { recursive: true, force: true });
});

async function expectAxeClean(page: Page, what: string): Promise<void> {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    expect(await axe(page), `${what} (${colorScheme})`).toEqual([]);
  }
  await page.emulateMedia({ colorScheme: "light" });
}

const item = (page: Page, kind: string, setId: string) => page.locator(`li.item[data-item="${kind}"][data-set-id="${setId}"]`);

test("'/' leads with one verdict sentence, worst first, then the groups in severity order", async ({ page }) => {
  const res = await page.goto("/");
  expect(res?.status()).toBe(200);
  await expect(page).toHaveTitle("Inbox · Ariadne");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Needs attention");
  await expect(page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: /^Inbox/ })).toHaveAttribute("aria-current", "page");

  const groups = await page.locator("section.inbox-group").evaluateAll((els) => els.map((e) => e.getAttribute("data-group")));
  // Jobs come first when earlier specs left failed jobs; the sets' groups follow in severity order. The
  // fixture crawl wrote new flow suggestions for both sets, so both are to review.
  expect(groups.filter((g) => g !== "jobs")).toEqual(["crawls", "scores", "measure", "review"]);
  if (groups.includes("jobs")) expect(groups[0]).toBe("jobs");
  for (const [id, heading] of [["crawls", "Crawls to finish"], ["scores", "Scores to refresh"], ["measure", "Not measured"], ["review", "To review"]]) {
    const g = page.locator(`section.inbox-group[data-group="${id}"]`);
    await expect(g).toHaveAccessibleName(new RegExp(`^${heading} \\d+$`));
  }

  // The sentence is built from the items on the page: failures first, then the crawl, scores and measures.
  // (headers.spec.ts leaves a running job with no heartbeat, guards.spec.ts a failed one.)
  const failed = await page.locator('li.item[data-item="failed"]').count();
  const notResponding = await page.locator('li.item[data-item="not-responding"]').count();
  const jobs = [
    ...(notResponding > 0 ? [`${notResponding} ${notResponding === 1 ? "job is" : "jobs are"} not responding`] : []),
    ...(failed > 0 ? [`${failed} ${failed === 1 ? "job" : "jobs"} failed`] : []),
  ];
  const sentence = [...jobs, "1 crawl is unfinished", "1 set has stale scores", "1 set is not fully measured"].join(", ") + " and 2 sets have flows to review.";
  await expect(page.locator("[data-verdict]")).toHaveText(`${sentence.charAt(0).toUpperCase()}${sentence.slice(1)}`);

  const total = await page.locator("main li.item").count();
  await expect(page.locator(".verdict-sub")).toHaveText(`${total} items, worst first; newest first in each group`);
  // The Inbox tab counts the same items.
  await expect(page.locator('[data-tab="inbox"] .ncount')).toHaveText(`${total} need attention`);
  // The logo fold is for the first-run home only.
  await expect(page.locator("[data-fold]")).toHaveCount(0);
  await expectAxeClean(page, "/");
});

test("each item names its set, says why, and ends in the action the product already has", async ({ page }) => {
  const { setA, setB } = runs();
  await page.goto("/");

  const unfinished = item(page, "unfinished", setB.id);
  await expect(unfinished.locator('[data-badge="unfinished"]')).toHaveText("Unfinished crawl");
  await expect(unfinished.locator("a.item-title")).toHaveAttribute("href", `/sets/${setB.id}`);
  await expect(unfinished.locator(".why")).toContainText("mobile pending");
  await expect(unfinished.locator(".why")).toContainText("mode bounded");
  const go = unfinished.locator(".item-action a");
  const href = await go.getAttribute("href");
  // Resume crawl when the queue can resume the set, else the set page: both pages already exist.
  expect([`/progress?set=${encodeURIComponent(setB.id)}#enqueue`, `/sets/${setB.id}`]).toContain(href);
  // (Chromium's name puts a space before the visually hidden ": <set>" part, a positioned span, so the
  // names below allow it.)
  await expect(go).toHaveAccessibleName(/^(Resume crawl|Open set) ?: fixture · signed-out$/);

  const stale = item(page, "stale", setA.id);
  await expect(stale.locator('[data-badge="stale"]')).toHaveText("Stale: graph changed");
  await expect(stale.locator(".why")).toHaveText("tablet 768×1024 · the other 2 members are current");
  await expect(stale.getByRole("button", { name: /^Re-measure set ?: fixture · signed-out$/ })).toBeVisible();

  const unmeasured = item(page, "not-measured", setB.id);
  await expect(unmeasured.locator('[data-badge="not-measured"]')).toHaveText("Not measured");
  await expect(unmeasured.locator(".why")).toHaveText("1 member crawled, none measured");
  await expect(unmeasured.getByRole("button", { name: /^Measure set ?: fixture · signed-out$/ })).toBeVisible();

  for (const set of [setB, setA]) {
    const review = item(page, "suggestions", set.id);
    await expect(review.locator('[data-badge="suggestions"]')).toHaveText(/^\d+ new$/);
    await expect(review.locator("a.item-title")).toContainText("Suggested flows · fixture · signed-out");
    await expect(review.getByRole("link", { name: /^Review ?: Suggested flows · fixture · signed-out$/ })).toHaveAttribute("href", `/sets/${set.id}/suggestions`);
  }
  // Newest first within the group: set B, then set A.
  expect(await page.locator('section[data-group="review"] li.item').evaluateAll((els) => els.map((e) => e.getAttribute("data-set-id")))).toEqual([setB.id, setA.id]);
});

test("the inbox's Measure button keeps its server path: POST /api/measure with the set's id", async ({ page }) => {
  const { setB } = runs();
  await page.goto("/");
  const posts: { method: string; body: unknown }[] = [];
  // Intercepted and aborted: the request is the button's own, and nothing is written.
  await page.route("**/api/measure", async (route) => {
    posts.push({ method: route.request().method(), body: route.request().postDataJSON() });
    await route.abort();
  });
  await item(page, "not-measured", setB.id).getByRole("button", { name: /^Measure set ?: fixture · signed-out$/ }).click();
  await expect.poll(() => posts.length).toBe(1);
  expect(posts[0]).toEqual({ method: "POST", body: { id: setB.id } });
});

test("a failed job is a Jobs item with its designed title, newest first; past three, the rest fold under 'Show N more'", async ({ page }) => {
  const ids = [newJobId(), newJobId(), newJobId(), newJobId()];
  const codes = ["internal", "stale-graph", "internal", "internal"] as const;
  // Queued after every job the earlier specs wrote, so these four are the newest; finished a minute apart.
  ids.forEach((id, k) =>
    writeJob(jobStatus(id, {
      state: "failed", queuedAt: `2099-01-01T00:0${k}:00Z`, startedAt: `2099-01-01T00:0${k}:01Z`, finishedAt: `2099-01-01T00:0${k}:30Z`,
      exitCode: 1, error: { code: codes[k], message: "RAW-ERROR-TEXT" },
    })));
  try {
    await page.goto("/");
    const g = page.locator('section.inbox-group[data-group="jobs"]');
    await expect(g).toHaveAccessibleName(/^Jobs \d+$/);
    const shown = g.locator(":scope > ul.items > li.item");
    await expect(shown).toHaveCount(3);
    // Newest first: the last written is the first item.
    await expect(shown.first().locator(".item-title")).toHaveAttribute("href", `/jobs/${ids[3]}`);
    await expect(shown.nth(2).locator(".item-title")).toHaveAttribute("href", `/jobs/${ids[1]}`);
    await expect(shown.nth(2).locator('[data-badge="failed"]')).toHaveText(ERROR_TEXT["stale-graph"].title);
    await expect(shown.first().locator(".why")).toHaveText("Finished 2099-01-01 00:03 UTC");
    await expect(shown.first().getByRole("link", { name: /^Open job ?: / })).toHaveAttribute("href", `/jobs/${ids[3]}`);
    expect(await page.content()).not.toContain("RAW-ERROR-TEXT");

    const all = await g.locator("li.item").count();
    const more = g.locator("li.more > details");
    await expect(more.locator("summary")).toHaveAccessibleName(`Show ${all - 3} more in Jobs`);
    const folded = more.locator("li.item").first();
    await expect(folded).toBeHidden();
    await expect(folded.locator(".item-title")).toHaveAttribute("href", `/jobs/${ids[0]}`);
    await more.locator("summary").focus();
    await page.keyboard.press("Enter");
    await expect(folded).toBeVisible();
    await expect(more.locator("summary")).toBeFocused();
  } finally {
    for (const id of ids) fs.rmSync(path.join(E2E_HOME, "jobs", `${id}.json`), { force: true });
  }
});

test("each group's '?' quotes the docs, names its source, and opens and closes from the keyboard", async ({ page }) => {
  await page.goto("/");
  const crawls = page.locator('section.inbox-group[data-group="crawls"] [data-explain]');
  const summary = crawls.locator("summary");
  await expect(summary).toHaveAccessibleName("What is a crawl to finish?");
  await expect(crawls.locator(".explain-text")).toBeHidden();
  await summary.focus();
  await page.keyboard.press("Enter");
  await expect(crawls.locator(".explain-text")).toBeVisible();
  await expect(crawls.locator(".explain-text")).toHaveText(`${EXPLAIN.crawls.text}From ${EXPLAIN.crawls.source}`);
  // The popover stays inside the page: no sideways scroll at the suite's width.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.keyboard.press("Enter");
  await expect(crawls.locator(".explain-text")).toBeHidden();
  for (const [group, e] of [["scores", EXPLAIN.scores], ["measure", EXPLAIN.measure]] as const) {
    await expect(page.locator(`section.inbox-group[data-group="${group}"] [data-explain] summary`)).toHaveAccessibleName(`What is ${e.term}?`);
  }
});

test("the side column: the Jobs card opens Jobs; the latest sets, newest first, and 'All 2 sets' opens /sets", async ({ page }) => {
  const { setA, setB } = runs();
  await page.goto("/");
  const aside = page.getByRole("complementary", { name: "Jobs and latest sets" });
  const jobs = aside.locator('[data-card="jobs"]');
  await expect(jobs.getByRole("heading", { level: 2 })).toHaveText(/^Jobs \d+ active/);
  await expect(jobs.getByRole("link", { name: "Open Jobs" })).toHaveAttribute("href", "/progress");
  const latest = aside.locator('[data-card="latest"]');
  expect(await latest.locator("li[data-set-id]").evaluateAll((els) => els.map((e) => e.getAttribute("data-set-id")))).toEqual([setB.id, setA.id]);
  await expect(latest.locator(`li[data-set-id="${setA.id}"] [data-badge="stale"]`)).toHaveText("Stale scores");
  await latest.getByRole("link", { name: "All 2 sets" }).click();
  await expect(page).toHaveURL(/\/sets$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Crawl sets");
});

test("the set page says its own inbox items in its verdict, links the linked ones, without a second Measure button", async ({ page }) => {
  const { setB } = runs();
  await page.goto(`/sets/${setB.id}`);
  // Pass 2 (option C): the strip became the set verdict. Its sentence names the unfinished crawl, the
  // suggestions waiting and the missing measure; its links carry the items that link somewhere.
  const verdict = page.getByRole("region", { name: "Set verdict" });
  const sentence = verdict.locator("[data-verdict-sentence]");
  await expect(sentence).toContainText(/^1 of 2 members crawled\./);
  await expect(sentence).toContainText(/suggested flows? waits? for review/);
  await expect(sentence).toContainText("nothing is measured yet.");
  // Change since the previous crawl: set A is the earlier set of the same target and role.
  await expect(verdict.locator("[data-verdict-facts]")).toContainText(/states?, (\d+ (more|fewer) than|the same as) the previous crawl \(\d{4}-\d\d-\d\d \d\d:\d\d UTC\)/);
  const strip = page.getByRole("list", { name: "Needs attention in this set" });
  expect(await strip.locator("li").evaluateAll((els) => els.map((e) => e.getAttribute("data-item")))).toEqual(["suggestions"]);
  await expect(strip.getByRole("button")).toHaveCount(0);
  // The suggestions item keeps its link to the set's Suggestions tab.
  await expect(strip.getByRole("link", { name: /^Review/ })).toHaveAttribute("href", `/sets/${setB.id}/suggestions`);
  // The not-measured item acts through the title row's Measure button, once; the unfinished crawl keeps
  // its title-row badge.
  await expect(page.getByRole("button", { name: /Measure set/ })).toHaveCount(1);
  await expect(page.locator('.title-row [data-badge="unfinished"]')).toHaveText("Unfinished crawl");
});

test("first run (no crawl set): the logo fold plays once, or stands still under reduced motion, above the crawl hint", async ({ browser }) => {
  test.setTimeout(120_000);
  fs.rmSync(EMPTY_ROOT, { recursive: true, force: true });
  fs.mkdirSync(path.join(EMPTY_ROOT, "home", "jobs"), { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.join(EMPTY_ROOT, "runs"), { recursive: true, mode: 0o700 });
  const env: NodeJS.ProcessEnv = {
    ...process.env, HOSTNAME: "127.0.0.1", PORT: String(NO_REPO_CURVES_PORT), NEXT_TELEMETRY_DISABLED: "1",
    ARIADNE_HOME: path.join(EMPTY_ROOT, "home"), ARIADNE_RUNS: path.join(EMPTY_ROOT, "runs"), ARIADNE_BIN: "/bin/false",
  };
  delete env.HOST;
  firstRun = spawn(process.execPath, [SERVER], { env, stdio: "ignore", shell: false });
  const base = `http://127.0.0.1:${NO_REPO_CURVES_PORT}`;
  await expect.poll(async () => {
    try {
      return (await fetch(`${base}/`)).status;
    } catch {
      return 0;
    }
  }, { timeout: 60_000 }).toBe(200);

  // Motion allowed: idle on the server, then playing, then done after its 2.8 s.
  const moving = await browser.newContext({ reducedMotion: "no-preference" });
  const page = await moving.newPage();
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { __fold: string[] }).__fold = seen;
    new MutationObserver((records) => {
      for (const r of records) seen.push((r.target as Element).getAttribute("data-fold") ?? "");
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ["data-fold"] });
  });
  await page.goto(`${base}/`);
  const fold = page.getByRole("img", { name: /^Ariadne logo/ });
  await expect(fold).toHaveAttribute("data-fold", "done", { timeout: 15_000 });
  expect(await page.evaluate(() => (window as unknown as { __fold: string[] }).__fold)).toEqual(["playing", "done"]);
  await expect(page.locator("[data-first-run]")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Needs attention");
  await expect(page.locator("[data-verdict]")).toHaveText("Nothing needs attention.");
  await expect(page.locator("[data-first-run] .empty code")).toHaveText("ariadne crawl --config configs/<target>.json --viewports desktop,tablet,mobile");
  // Nothing needs attention, so the Inbox tab carries no count.
  await expect(page.locator('[data-tab="inbox"] .ncount')).toHaveCount(0);
  await expectAxeClean(page, "first run");
  // Only the first-run home has the fold: the Sets tab of the same empty root does not.
  await page.goto(`${base}/sets`);
  await expect(page.locator("[data-fold]")).toHaveCount(0);
  await moving.close();

  // Reduced motion: the final frame at once, no animation frames.
  const still = await browser.newContext({ reducedMotion: "reduce" });
  const p2 = await still.newPage();
  await p2.goto(`${base}/`);
  await expect(p2.getByRole("img", { name: /^Ariadne logo/ })).toHaveAttribute("data-fold", "still");
  await still.close();
});
