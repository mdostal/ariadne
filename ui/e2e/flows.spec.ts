// ui-flows: the Flows table (/sets/<setId>/flows, G1 brief view 10a) and Flow detail
// (/sets/<setId>/flows/<flowId>, view 10b) on the production standalone build: rows per declared flow
// with each member's status and path values, the auto-flows toggle, the relative colour checked against
// flowQuantiles run node-side, the test curves and a path-anchoring curves version, step thumbnails with
// the blocked Publish, the relative/predicted seconds label, the joined-flow seam, not-found flows, a
// per-flow engine failure, a failed flows pass, axe in light and dark, Host 403, 404s, the XSS harness
// and no tracked-file writes.
// Spec: .pHive/epics/ui-complexity-scoring/specs/ui-flows.feature
//
// beforeAll writes the flows fixture sets (fixtures/make-flows-set.ts: "flw" with desktop, tablet and
// mobile members measured with a flows block timed by the real engine A, and "flx" whose flows pass
// failed) plus a test-only curves version in ARIADNE_HOME/curves; afterAll removes all of it, so the
// other specs see the runs root and the curves store unchanged.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { quintileBin } from "../lib/scale";
import type { RunsSummary } from "./fixtures/make-runs";
import { E2E_HOME, E2E_RUNS, RUNS_SUMMARY } from "./env";
import { armXss, expectNoXss, HOSTILE_TEXT, JS_URL } from "./fixtures/hostile";
import {
  BL, ENGINE_ERROR, FL6_MEMBERS, FL6_SET_ID, FLA_MEMBERS, FLA_SET_ID, FLOW_CURVES, FLW_MEMBERS, FLW_SET_ID, FLX_FLOWS_ERROR, FLX_MEMBERS, FLX_SET_ID, flwSnapshot, H, HOSTILE_ROUTE, HTTP_URL,
  INVITE_EMAIL, JOINED_ERROR, NOWHERE_ERROR, STATES, TM, W1, W2, W3,
} from "./fixtures/flows-set";
import { axe, raw } from "./helpers";

test.describe.configure({ mode: "serial" });

const UI = path.resolve(__dirname, "..");
const REPO = path.dirname(UI);
const TEST_CURVES = "scoring-curves@0-test";
// Pass 2 (option C): the Flows page opens on the verdict and the ranked cards; the table these tests
// guard is its full table, ?view=all (any table parameter opens it too).
const FLOWS = `/sets/${FLW_SET_ID}/flows`;
const DESKTOP = flwSnapshot("desktop");
const DECLARED = ["publish-campaign", "invite-accept", "sugg-4be1a09c", "nowhere", "hostile-flow"];
const AUTO = [`auto:${W1}`, `auto:${W2}`, `auto:${TM}`, `auto:${BL}`];
const SIZES = { desktop: "desktop 1440×900", tablet: "tablet 768×1024", mobile: "mobile 390×844" } as const;
const LABEL = { desktop: "relative/predicted (A klm@1, mouse@1)", tablet: "relative/predicted (A klm@1, touch@1)", mobile: "relative/predicted (A klm@1, touch@1)" };
const TIMING_FAILED = "Engine A could not time this path. Re-measure; if it repeats, check the measure log.";

let gitBefore = "";
/** axe violations over this file's scans (the story's metric ui.axe_violations.flows). */
let violations = 0;

const gitStatus = (): string => spawnSync("git", ["status", "--porcelain"], { cwd: REPO, encoding: "utf8" }).stdout;
const runs = (): RunsSummary => JSON.parse(fs.readFileSync(RUNS_SUMMARY, "utf8")) as RunsSummary;
const removeFlowsSets = (): void => {
  for (const p of [
    ...[FLW_SET_ID, FLX_SET_ID, FLA_SET_ID, FL6_SET_ID].map((id) => path.join(E2E_RUNS, "sets", id)),
    ...[...FLW_MEMBERS, ...FLX_MEMBERS, ...FLA_MEMBERS, ...FL6_MEMBERS].map((m) => path.join(E2E_RUNS, m.snapshotId)),
    path.join(E2E_HOME, "curves", `${FLOW_CURVES}.json`),
  ]) {
    fs.rmSync(p, { recursive: true, force: true });
  }
};

test.beforeAll(() => {
  gitBefore = gitStatus();
  removeFlowsSets();
  const r = spawnSync(process.execPath, ["--import", "tsx", "ui/e2e/fixtures/make-flows-set.ts", E2E_RUNS, E2E_HOME, runs().fixture.id], {
    cwd: REPO, encoding: "utf8", timeout: 120_000, env: { ...process.env, ARIADNE_RUNS: E2E_RUNS },
  });
  expect(r.status, `${r.stdout}${r.stderr}`).toBe(0);
});

test.afterAll(() => {
  removeFlowsSets();
  console.log(`[metric] ui.axe_violations.flows = ${violations}`);
});

/** flowQuantiles for the flows set's `viewportClass`, run node-side through the read library. */
const quantileCache = new Map<string, Record<string, Record<string, number>>>();
function quantiles(viewportClass: string): Record<string, Record<string, number>> {
  const hit = quantileCache.get(viewportClass);
  if (hit) return hit;
  const r = spawnSync(process.execPath, ["--import", "tsx", "ui/e2e/fixtures/make-flows-set.ts", "--quantiles", E2E_RUNS, E2E_HOME, viewportClass], {
    cwd: REPO, encoding: "utf8", timeout: 120_000,
  });
  expect(r.status, r.stderr).toBe(0);
  const out = JSON.parse(r.stdout.trim().split("\n").pop() ?? "") as Record<string, Record<string, number>>;
  quantileCache.set(viewportClass, out);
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

/** Loads a flows page and waits until it has hydrated (every step thumbnail marks itself ready). */
async function open(page: Page, url: string): Promise<void> {
  const res = await page.goto(url);
  expect(res?.status(), url).toBe(200);
  const thumbs = page.locator(".ov-thumb");
  const n = await thumbs.count();
  for (let i = 0; i < n; i++) await expect(thumbs.nth(i)).toHaveAttribute("data-ready", "");
}

const row = (page: Page, id: string): Locator => page.locator(`tr[data-flow-id="${id}"]`);
const cell = (page: Page, id: string, member: string, col: string): Locator => row(page, id).locator(`td[data-member="${member}"][data-col="${col}"]`);
/** A cell's text as the table shows it: innerText, without its card label (mobile-flows-table: shown on cards only). */
const SHOWN = { useInnerText: true } as const;
const stepRow = (page: Page, n: number): Locator => page.locator(`tr[data-step="${n}"]`);
const title = (id: string): string => STATES.find((s) => s.id === id)?.title ?? "";

test.describe("Flows table", () => {
  test("AC1: one row per declared flow with each member's status and raw path values with units; auto flows hidden", async ({ page }) => {
    await open(page, `${FLOWS}?view=all&curves=none`);
    await expect(page.locator("h1")).toHaveText("Flows · 5");
    expect(await page.locator("thead tr.group-head th[data-member]").evaluateAll((els) => els.map((e) => e.getAttribute("data-member")))).toEqual(["desktop", "tablet", "mobile"]);
    for (const [name, size] of Object.entries(SIZES)) {
      const th = page.locator(`thead tr.group-head th[data-member="${name}"]`);
      await expect(th).toHaveText(size);
      await expect(th).toHaveAttribute("scope", "colgroup");
    }
    // The member row is a table row, not the inbox's flex `.group-head`.
    await expect(page.locator("thead tr.group-head")).toHaveCSS("display", "table-row");
    expect(await page.locator("tbody tr[data-flow-id]").evaluateAll((els) => els.map((e) => e.getAttribute("data-flow-id")))).toEqual(DECLARED);
    await expect(page.locator('tr[data-kind="auto"]')).toHaveCount(0);

    const publish = row(page, "publish-campaign");
    await expect(publish.locator("th a")).toHaveText("Publish a campaign");
    await expect(publish.locator("th a")).toHaveAttribute("href", `${FLOWS}/publish-campaign?curves=none`);
    await expect(publish.locator(".flow-id")).toHaveText("publish-campaign");
    // The Kind cell (mobile-flows-table: the name cell holds a second copy of the tag, shown on cards only).
    await expect(publish.locator('td[data-col="kind"] [data-kind-tag="config"]')).toHaveText("config");
    await expect(row(page, "sugg-4be1a09c").locator('td[data-col="kind"] [data-kind-tag]')).toHaveText("accepted suggestion");
    await expect(row(page, "invite-accept").locator('td[data-col="kind"] [data-kind-tag]')).toHaveText("joined");
    for (const m of ["desktop", "tablet", "mobile"]) {
      await expect(cell(page, "publish-campaign", m, "status")).toHaveText("resolved", SHOWN);
      await expect(cell(page, "publish-campaign", m, "path.steps")).toContainText("5 steps");
      await expect(cell(page, "publish-campaign", m, "path.clicks")).toContainText("4 clicks");
      await expect(cell(page, "publish-campaign", m, "path.typing")).toContainText("11 chars");
      // Seconds: one decimal and the relative/predicted unit, never a bare "s"; the header names engine and preset.
      await expect(cell(page, "publish-campaign", m, "path.seconds")).toContainText(/\d+\.\d relative\/predicted/);
      await expect(page.locator(`th[data-sort-col="m${FLW_MEMBERS.findIndex((x) => x.name === m)}:path.seconds"] [data-seconds-label]`)).toHaveText(LABEL[m as keyof typeof LABEL]);
    }
    await expect(page.locator('th[data-sort-col="m0:path.seconds"] .sort-btn')).toContainText("A seconds");
  });

  test("AC1: 'Include auto flows (n)' adds the auto:<stateId> rows, and their links round-trip the encoded id", async ({ page }) => {
    await open(page, `${FLOWS}?view=all&curves=none`);
    const toggle = page.locator("label", { has: page.locator("[data-auto-toggle]") });
    await expect(toggle).toHaveText("Include auto flows (4)");
    await page.locator("[data-auto-toggle]").check();
    await page.getByRole("button", { name: "Apply", exact: true }).click();
    await page.waitForURL(/auto=1/);
    await expect(page.locator("h1")).toHaveText("Flows · 9");
    expect(await page.locator('tr[data-kind="auto"]').evaluateAll((els) => els.map((e) => e.getAttribute("data-flow-id")))).toEqual(AUTO);
    const link = row(page, `auto:${W1}`).locator("th a");
    await expect(link).toHaveAttribute("href", `${FLOWS}/auto%3A${W1}?curves=none`);
    await expect(row(page, `auto:${W1}`).locator('td[data-col="kind"] [data-kind-tag]')).toHaveText("auto");
    await link.click();
    await page.waitForURL(new RegExp(`/flows/auto%3A${W1}`));
    await expect(page.locator("h1")).toHaveText("Step 1 of 3");
    await expect(page.locator("[data-flow-id]")).toHaveText(`auto:${W1}`);
  });

  test("AC2: raw cells are within-set quantiles per class in the relative palette; legend 'relative within each viewport'; scores 'not yet calibrated'", async ({ page }) => {
    await open(page, `${FLOWS}?view=all&curves=none&auto=1`);
    let checked = 0;
    for (const m of FLW_MEMBERS) {
      const q = quantiles(m.name);
      for (const id of [...DECLARED, ...AUTO]) {
        for (const leaf of ["path.steps", "path.clicks", "path.typing", "path.seconds"]) {
          const td = cell(page, id, m.name, leaf);
          if ((await td.count()) === 0) continue; // a not-found flow spans the member's group
          const expected = q[`${leaf}@flow`]?.[`${m.snapshotId}:${id}`];
          const chip = td.locator('[data-palette="relative"]');
          if (expected === undefined) {
            await expect(chip, `${m.name} ${id} ${leaf}`).toHaveCount(0);
            continue;
          }
          await expect(chip, `${m.name} ${id} ${leaf}`).toHaveAttribute("data-bin", String(quintileBin(expected)));
          await expect(chip).toContainText(`Q${quintileBin(expected)}`);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(40);
    await expect(page.locator('tbody [data-palette="score"]')).toHaveCount(0);
    await expect(page.locator("[data-legend-relative] .scale-legend-title")).toHaveText("relative within each viewport");
    await expect(page.locator("[data-legend-score]")).toHaveCount(0);
    for (const m of ["desktop", "tablet", "mobile"]) {
      await expect(cell(page, "publish-campaign", m, "family:path")).toHaveText("not yet calibrated", SHOWN);
      await expect(cell(page, "publish-campaign", m, "complexity")).toHaveText("not yet calibrated", SHOWN);
      await expect(page.locator(`th[data-sort-col="m${FLW_MEMBERS.findIndex((x) => x.name === m)}:path.steps"] [data-tag]`)).toHaveText("relative");
    }
  });

  test("AC3: the test curves calibrate no path leaf, so every path cell stays relative", async ({ page }) => {
    await open(page, `${FLOWS}?view=all&curves=${TEST_CURVES}`);
    await expect(page.locator("[data-curves-select]")).toHaveValue(TEST_CURVES);
    await expect(page.locator('tbody [data-palette="score"]')).toHaveCount(0);
    await expect(cell(page, "publish-campaign", "desktop", "path.steps").locator('[data-palette="relative"]')).toHaveCount(1);
    await expect(page.locator("[data-legend-score]")).toContainText(TEST_CURVES);
    await expect(cell(page, "publish-campaign", "desktop", "family:path")).toHaveText("not yet calibrated", SHOWN);
  });

  test("AC3: a curves version anchoring path.steps at desktop switches only those cells to the score palette", async ({ page }) => {
    await open(page, `${FLOWS}?view=all&curves=${FLOW_CURVES}`);
    const steps = cell(page, "publish-campaign", "desktop", "path.steps");
    await expect(steps.locator('[data-palette="score"]')).toHaveCount(1);
    await expect(steps.locator('[data-palette="plain"]')).toHaveText("5 steps");
    await expect(steps.locator('[data-palette="relative"]')).toHaveCount(0);
    await expect(page.locator('th[data-sort-col="m0:path.steps"] [data-tag]')).toHaveText("score");
    for (const m of ["tablet", "mobile"]) {
      await expect(cell(page, "publish-campaign", m, "path.steps").locator('[data-palette="relative"]')).toHaveCount(1);
      await expect(cell(page, "publish-campaign", m, "path.steps").locator('[data-palette="score"]')).toHaveCount(0);
    }
    for (const leaf of ["path.clicks", "path.typing", "path.seconds"]) {
      await expect(cell(page, "publish-campaign", "desktop", leaf).locator('[data-palette="relative"]')).toHaveCount(1);
    }
    // The desktop Path cost family now has a score (one calibrated leaf), with its "basic average" tag.
    await expect(cell(page, "publish-campaign", "desktop", "family:path").locator('[data-palette="score"]')).toHaveCount(1);
    await expect(cell(page, "publish-campaign", "desktop", "family:path")).toContainText("basic average");
    await expect(cell(page, "publish-campaign", "tablet", "family:path")).toHaveText("not yet calibrated", SHOWN);
    await expect(page.locator("[data-legend-score]")).toContainText(FLOW_CURVES);
    await expect(page.locator("[data-legend-relative] .scale-legend-title")).toHaveText("relative within each viewport");
  });

  test("AC6: a not-found flow reads 'not found' (icon and word) across each member's group, with its error, and no values", async ({ page }) => {
    await open(page, `${FLOWS}?view=all&curves=none`);
    for (const m of ["desktop", "tablet", "mobile"]) {
      const td = row(page, "nowhere").locator(`td[data-member="${m}"][data-status="not-found"]`);
      await expect(td).toHaveAttribute("colspan", "5");
      await expect(td.locator('[data-badge="not-found"]')).toHaveText("not found");
      await expect(td.locator('[data-badge="not-found"] svg')).toHaveCount(1);
      await expect(td).toContainText(NOWHERE_ERROR);
      await expect(td.locator("[data-palette]")).toHaveCount(0);
    }
    await expect(row(page, "invite-accept").locator('td[data-member="tablet"][data-status="not-found"]')).toContainText(JOINED_ERROR);
    await expect(cell(page, "invite-accept", "desktop", "status")).toHaveText("resolved", SHOWN);
  });

  test("a per-flow engine failure reads 'failed' with no colour, never the raw error", async ({ page }) => {
    await open(page, `${FLOWS}?view=all&curves=none`);
    const td = cell(page, "sugg-4be1a09c", "mobile", "path.seconds");
    await expect(td.locator('[data-palette="none"]')).toHaveText("failed");
    await expect(td.locator('[data-palette="relative"]')).toHaveCount(0);
    await expect(cell(page, "sugg-4be1a09c", "desktop", "path.seconds").locator('[data-palette="relative"]')).toHaveCount(1);
    expect(await page.locator("body").innerText()).not.toContain(ENGINE_ERROR);
  });

  test("carryover: a member whose whole flows pass failed shows 'Flows not measured' with the reason class, not the raw text or an empty table", async ({ page }) => {
    await open(page, `/sets/${FLX_SET_ID}/flows`);
    const panel = page.locator('[data-flows-error="joined-segment"][data-member="desktop"]');
    await expect(panel).toContainText("Flows not measured · desktop");
    await expect(panel).toContainText("A joined flow's other crawl set could not be read.");
    await expect(page.locator("table.flows-table")).toHaveCount(0);
    await expect(page.locator("[data-not-measured]")).toContainText("Not measured yet: mobile");
    await expect(page.locator("[data-not-measured] code")).toHaveText(`ariadne measure ${FLX_SET_ID}`);
    expect(await page.locator("body").innerText()).not.toContain(FLX_FLOWS_ERROR);
    await expectAxeClean(page, "flows not measured");
  });

  test("'No flows declared' shows for a set measured with auto flows only, and the auto-flows toggle still lists them", async ({ page }) => {
    // The full table (pass 2: ?view=all) holds the auto-flows toggle.
    const url = `/sets/${FLA_SET_ID}/flows?view=all`;
    await open(page, url);
    await expect(page.locator("h1")).toHaveText("Flows · 0");
    await expect(page.locator("[data-no-declared]")).toHaveText("No flows declared for this target yet. Accept a suggestion or add one to the measure config.");
    await expect(page.locator("[data-no-flows]")).toContainText("Include auto flows");
    await expectAxeClean(page, "no declared flows");
    await open(page, `${url}&auto=1`);
    await expect(page.locator("h1")).toHaveText("Flows · 4");
    expect(await page.locator('tr[data-kind="auto"]').evaluateAll((els) => els.map((e) => e.getAttribute("data-flow-id")))).toEqual(AUTO);
    await expect(page.locator("[data-no-declared]")).toHaveCount(1);
  });

  test("with more than five members, member tabs replace the side-by-side groups", async ({ page }) => {
    const url = `/sets/${FL6_SET_ID}/flows?view=all&curves=none`;
    await open(page, url);
    const tabs = page.locator('.context-bar nav[aria-label="Members"] a.tab');
    expect(await tabs.evaluateAll((els) => els.map((e) => e.getAttribute("data-member")))).toEqual(FL6_MEMBERS.map((m) => m.name));
    await expect(tabs.nth(0)).toHaveAttribute("aria-current", "page");
    await expect(tabs.nth(0)).toHaveText(`${FL6_MEMBERS[0].name} ${FL6_MEMBERS[0].width}×900`);
    await expect(page.locator("thead tr.group-head th[data-member]")).toHaveCount(1);
    await expect(page.locator(`thead tr.group-head th[data-member="${FL6_MEMBERS[0].name}"]`)).toHaveCount(1);
    await expectAxeClean(page, "six members, first tab");
    await tabs.nth(3).click();
    await page.waitForURL(/member=3/);
    await expect(page.locator('.context-bar nav[aria-label="Members"] a.tab').nth(3)).toHaveAttribute("aria-current", "page");
    await expect(page.locator("thead tr.group-head th[data-member]")).toHaveCount(1);
    await expect(page.locator(`thead tr.group-head th[data-member="${FL6_MEMBERS[3].name}"]`)).toHaveText(`${FL6_MEMBERS[3].name} ${FL6_MEMBERS[3].width}×900`);
    await expect(cell(page, "publish-campaign", FL6_MEMBERS[3].name, "path.steps")).toContainText("5 steps");
    // A member index out of range falls back to the first tab, never echoed.
    await open(page, `/sets/${FL6_SET_ID}/flows?member=99`);
    await expect(page.locator('.context-bar nav[aria-label="Members"] a.tab').nth(0)).toHaveAttribute("aria-current", "page");
  });

  test("the set page's Flows tab and the App overview link open the Flows table", async ({ page }) => {
    await open(page, `/sets/${FLW_SET_ID}`);
    await page.locator('[data-set-tab="flows"]').click();
    await page.waitForURL(new RegExp(`${FLOWS}$`));
    await expect(page.locator("h1")).toHaveText("Flows · 5");
    await expect(page.locator('[data-set-tab="flows"]')).toHaveAttribute("aria-current", "page");
    // The App overview of a member links to its set's Flows table, keeping the curves.
    await open(page, `/snapshots/${DESKTOP}/overview?curves=none`);
    await expect(page.locator("[data-flows-link]")).toHaveAttribute("href", `${FLOWS}?curves=none`);
  });
});

test.describe("pass 2 (option C): the ranked first view", () => {
  test("the verdict and one row per declared flow, costliest first at desktop; its sheet: route path, a check per viewport, the not-found reason", async ({ page }) => {
    armXss(page);
    await open(page, `${FLOWS}?curves=none`);
    await expect(page.locator("table.flows-table")).toHaveCount(0);
    const verdict = page.getByRole("region", { name: "Flows verdict" });
    await expect(verdict.locator("[data-verdict-sentence]")).toContainText(/^\d of 5 flows reach their goal on every viewport\./);
    await expect(verdict.locator("[data-verdict-sentence]")).toContainText("Reach the archive is never reached");
    await expect(verdict.locator("[data-verdict-sentence]")).toContainText(/The costliest is .+: \d+\.\d s on desktop/);
    await expect(verdict.locator("[data-verdict-facts]")).toContainText("costs at desktop, engine A seconds");
    await expect(verdict.locator("[data-verdict-facts]")).toContainText("4 auto flows not shown");

    // Pass 3 (option B): one row per declared flow, each a link to its sheet (docked at this width).
    const rows = page.locator("li[data-flow-row]");
    const ids = await rows.evaluateAll((els) => els.map((e) => e.getAttribute("data-flow-row")));
    expect([...ids].sort()).toEqual([...DECLARED].sort());
    // Costliest first: the A seconds at desktop (the row's last fact) never rise down the list; "nowhere" (no seconds) is last.
    expect(ids[ids.length - 1]).toBe("nowhere");
    const subs = await rows.locator(".row-sub").allInnerTexts();
    const nums = subs.map((t) => /([\d.]+) s$/.exec(t)?.[1]).filter((x): x is string => x !== undefined).map(Number);
    expect(nums.length).toBeGreaterThan(1);
    for (let i = 1; i < nums.length; i++) expect(nums[i]).toBeLessThanOrEqual(nums[i - 1]);
    // Each row names its check per viewport with the viewport's name (graft 3), never a bare tick.
    const inviteRow = page.locator('li[data-flow-row="invite-accept"] .vp-check');
    expect(await inviteRow.evaluateAll((els) => els.map((e) => `${e.getAttribute("data-member")}:${e.getAttribute("data-status")}`))).toEqual([
      "desktop:resolved", "tablet:not-found", "mobile:not-found",
    ]);
    await expect(page.locator('li[data-flow-row="invite-accept"] .row-sub')).toContainText("fails on tablet and mobile");

    const sheet = page.locator('[data-sheet="flow"]');
    const openFlow = async (id: string) => {
      await page.locator(`li[data-flow-row="${id}"] a[data-sheet-link="flow"]`).click();
      await expect(sheet).toHaveAttribute("data-sheet-key", id);
      return sheet.locator(`[data-flow-card="${id}"]`);
    };
    const publish = await openFlow("publish-campaign");
    await expect(publish.locator("[data-route-path]")).toContainText(" → ");
    await expect(publish.locator("[data-open-flow]")).toHaveAttribute("href", `${FLOWS}/publish-campaign?curves=none`);
    await expect(publish.locator('[data-leaf="path.seconds"]')).toBeVisible();
    const invite = await openFlow("invite-accept");
    expect(await invite.locator("li.vp-check").evaluateAll((els) => els.map((e) => `${e.getAttribute("data-member")}:${e.getAttribute("data-status")}`))).toEqual([
      "desktop:resolved", "tablet:not-found", "mobile:not-found",
    ]);
    const nowhere = await openFlow("nowhere");
    await expect(nowhere.locator("[data-flow-why]")).toHaveText(`Not found at desktop: ${NOWHERE_ERROR}`);
    await expect(nowhere.locator("[data-route-path]")).toHaveCount(0);
    // The hostile flow's name is text; nothing runs.
    await expect(page.locator('li[data-flow-row="hostile-flow"] .row-title')).toHaveText(HOSTILE_TEXT);
    await openFlow("hostile-flow");
    await expect(sheet.locator(".sheet-title")).toHaveText(HOSTILE_TEXT);
    await expectNoXss(page, { shown: [HOSTILE_TEXT] });
    await expectAxeClean(page, "Flows, ranked first view");

    await page.locator("[data-full-table]").click();
    await expect(page).toHaveURL(/[?&]view=all(&|$)/);
    await expect(page.locator("table.flows-table")).toHaveCount(1);
    await expect(page.locator('[data-view="all"]')).toHaveAttribute("aria-current", "page");
  });
});

test.describe("Flow detail", () => {
  test("AC4: the wizard flow shows a thumbnail per step, the blocked Publish outlined in the risky style, and labelled seconds", async ({ page }) => {
    await open(page, `${FLOWS}/publish-campaign`);
    await expect(page.locator("h1")).toHaveText("Publish a campaign");
    await expect(page.locator('.flow-title [data-badge="resolved"]')).toHaveText("resolved");
    const froms = [H, W1, W2, W2, W3];
    const controls = ['link "New campaign"', 'button "Next"', 'textbox "Campaign name"', 'button "Next"', 'button "Publish"'];
    await expect(page.locator("tr[data-step]")).toHaveCount(5);
    for (let n = 1; n <= 5; n++) {
      const img = stepRow(page, n).locator("img[data-shot]");
      await expect(img).toHaveAttribute("src", `/api/screenshot/${DESKTOP}/${froms[n - 1]}`);
      await expect(img).toHaveAttribute("alt", `Step ${n}: ${title(froms[n - 1])}, ${controls[n - 1]} outlined`);
      // mobile-flow-detail: the thumbnail loads lazily, so it is brought into view first.
      await expect(img).toHaveAttribute("loading", "lazy");
      await img.scrollIntoViewIfNeeded();
      await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), { message: `step ${n} thumbnail loaded` }).toBe(true);
      // The row header holds the card label "Step", shown on cards only.
      await expect(stepRow(page, n).locator("th[scope=row]")).toHaveText(String(n), SHOWN);
      await expect(stepRow(page, n).locator("a[data-state-link]")).toHaveAttribute("href", `/snapshots/${DESKTOP}/states/${froms[n - 1]}`);
      // The thumbnail is a pointer-only link to the same State detail (mobile-flow-detail).
      await expect(stepRow(page, n).locator("a[data-thumb-link]")).toHaveAttribute("href", `/snapshots/${DESKTOP}/states/${froms[n - 1]}`);
    }
    for (let n = 1; n <= 4; n++) {
      await expect(stepRow(page, n).locator('.ov-box[data-kind="pressed"][data-style="solid"]')).toHaveCount(1);
      await expect(stepRow(page, n).locator("[data-blocked-text]")).toHaveCount(0);
    }
    const last = stepRow(page, 5);
    const blockedBox = last.locator('.ov-box[data-kind="blocked"][data-style="hatched"]');
    await expect(blockedBox).toHaveCount(1);
    await expect(blockedBox).toHaveAttribute("data-placed", "");
    // An outline inside the link, not a button (mobile-flow-detail): its label is data, not a name.
    await expect(blockedBox).toHaveAttribute("data-label", 'blocked: button "Publish"');
    // AC4 as amended in execution review round 1: the risk the crawler recorded (the fixture Publish: destructive).
    await expect(last.locator("[data-blocked-text]")).toHaveText("Blocked: never pressed (destructive)");
    await expect(page.locator('[data-legend="step"] [data-legend-kind="blocked"]')).toContainText("blocked, never pressed");
    await expect(stepRow(page, 3).locator("[data-action]")).toHaveText('type textbox "Campaign name" (11 keys)');

    // Every seconds figure carries the relative/predicted label; none is a bare "s". Engine A's figures
    // carry A's label (ui-engine-ab puts engine B's beside them, each with its own: engine-ab.spec.ts).
    await expect(page.locator('[data-total][data-engine="A"] [data-timing-label]')).toHaveText(LABEL.desktop);
    const labels = await page.locator('[data-engine="A"] .seconds-label').allInnerTexts();
    expect(labels.length).toBe(6);
    for (const l of labels) expect(l).toBe(LABEL.desktop);
    await expect(page.locator('thead .th-note[data-engine="A"]')).toContainText(LABEL.desktop);
    expect(await page.locator("main").innerText()).not.toMatch(/\d(?:\.\d+)?\s?s\b/);
    // The total is the sum of the operators, to 0.1.
    const subtotals = await page.locator('td[data-subtotal][data-engine="A"]').evaluateAll((els) => els.map((e) => Number(e.getAttribute("data-subtotal"))));
    expect(subtotals.length).toBe(5);
    const sum = subtotals.reduce((a, b) => a + b, 0);
    await expect(page.locator('[data-engine="A"] [data-total-seconds]')).toHaveText((Math.round(sum * 10) / 10).toFixed(1));
    await expect(page.locator("[data-counts]")).toContainText("5 · 4 · 11");
    await expectAxeClean(page, "Flow detail: wizard");
  });

  test("AC4: the tablet tab labels every seconds figure with its own preset", async ({ page }) => {
    await open(page, `${FLOWS}/publish-campaign`);
    await page.locator('.flow-member-tabs a[data-member="tablet"]').click();
    await page.waitForURL(/member=tablet/);
    await open(page, page.url());
    await expect(page.locator('.flow-member-tabs a[data-member="tablet"]')).toHaveAttribute("aria-current", "page");
    await expect(page.locator("[data-timing-label]")).toHaveText(LABEL.tablet);
    for (const l of await page.locator(".seconds-label").allInnerTexts()) expect(l).toBe(LABEL.tablet);
    await expect(stepRow(page, 1).locator("img[data-shot]")).toHaveAttribute("src", `/api/screenshot/${flwSnapshot("tablet")}/${H}`);
    await expect(stepRow(page, 1).locator('[data-op="TAP"]')).toHaveCount(1);
  });

  test("AC5: the joined flow groups its steps by segment, shows the seam between them, and totals across both", async ({ page }) => {
    await open(page, `${FLOWS}/invite-accept`);
    await expect(page.locator("[data-kind-tag]").first()).toHaveText("joined");
    await expect(page.locator("[data-segment-heading]").nth(0)).toHaveText("Segment 1 · role admin");
    await expect(page.locator("[data-segment-heading]").nth(1)).toHaveText("Segment 2 · role member");
    const order = await page.locator("table[data-steps] tr").evaluateAll((els) =>
      els.map((e) => (e.hasAttribute("data-seam") ? "seam" : e.getAttribute("data-step") ?? "")).filter(Boolean));
    expect(order).toEqual(["1", "2", "3", "seam", "4"]);
    const seam = page.locator("tr[data-seam] td");
    await expect(seam).toHaveText("role switch: declared seam, not crawled");
    await expect(seam).toHaveAttribute("colspan", "7"); // # · from · action · A ops · A · B ops · B (ui-engine-ab)
    await expect(stepRow(page, 2).locator("[data-action]")).toHaveText(`type textbox "Email" (${INVITE_EMAIL.length} keys)`);
    await expect(stepRow(page, 3).locator("[data-blocked-text]")).toHaveText("Blocked: never pressed (form-submit)");
    await expect(stepRow(page, 4).locator("[data-blocked-text]")).toHaveText("Blocked: never pressed (destructive)");
    await expect(stepRow(page, 4).locator("[data-no-screenshot]")).toHaveText("No screenshot: this state is in another crawl set");
    const subtotals = await page.locator('td[data-subtotal][data-engine="A"]').evaluateAll((els) => els.map((e) => Number(e.getAttribute("data-subtotal"))));
    expect(subtotals.length).toBe(4);
    const sum = subtotals.reduce((a, b) => a + b, 0);
    await expect(page.locator('[data-engine="A"] [data-total-seconds]')).toHaveText((Math.round(sum * 10) / 10).toFixed(1));
    for (const m of ["tablet", "mobile"] as const) {
      await expect(page.locator(`.flow-member-tabs [data-member="${m}"]`)).toHaveText(`${SIZES[m]} · not found`);
    }
    await expectAxeClean(page, "Flow detail: joined");
  });

  test("a step whose stored segment number is corrupt (1e10) renders, bounded, in the one segment it can be in", async ({ page }) => {
    await open(page, `/sets/${FL6_SET_ID}/flows/corrupt-segment`);
    await expect(page.locator("h1")).toHaveText("Corrupt segment");
    await expect(page.locator("tr[data-step]")).toHaveCount(1);
    await expect(stepRow(page, 1)).toHaveAttribute("data-segment", "0");
    await expect(page.locator("tr[data-seam]")).toHaveCount(0);
    await expect(stepRow(page, 1).locator("[data-action]")).toHaveText('click link "Billing"');
  });

  test("AC6: a not-found flow shows the 'Not found' badge, the sentence and its reason, with no thumbnails or timings", async ({ page }) => {
    await open(page, `${FLOWS}/nowhere`);
    const panel = page.locator("[data-not-found]");
    await expect(panel.locator('[data-badge="not-found"]')).toHaveText("not found");
    await expect(panel).toContainText("No path matched this flow at desktop.");
    await expect(panel.locator("[data-not-found-reason]")).toHaveText(NOWHERE_ERROR);
    await expect(page.locator("img[data-shot], [data-timing-label], .op-list, [data-total], tr[data-step]")).toHaveCount(0);
    await expectAxeClean(page, "Flow detail: not found");
  });

  test("a resolved flow whose engine A timing failed says so in designed words, never the raw error", async ({ page }) => {
    await open(page, `${FLOWS}/sugg-4be1a09c?member=mobile`);
    await expect(page.locator('[data-engine="A"] [data-timing-failed]')).toHaveText(TIMING_FAILED);
    await expect(page.locator("[data-timing-label]")).toHaveCount(0);
    await expect(stepRow(page, 1).locator('.step-ops[data-engine="A"]')).toHaveText("not timed", SHOWN); // without the card label (mobile-flow-detail)
    expect(await page.locator("body").innerText()).not.toContain(ENGINE_ERROR);
  });

  test("AC7: axe finds no violation on the Flows table in its states, in light and dark", async ({ page }) => {
    for (const url of [`${FLOWS}?view=all&curves=none`, `${FLOWS}?view=all&curves=none&auto=1&group=kind`, `${FLOWS}?view=all&curves=${TEST_CURVES}`, `${FLOWS}?view=all&curves=${FLOW_CURVES}`]) {
      await open(page, url);
      await expectAxeClean(page, url);
    }
    // Every colour has a legend and a non-colour cue: Q tags on chips, numbers on pills, icon plus word on badges.
    for (const chip of await page.locator('tbody [data-palette="relative"]').all()) await expect(chip.locator(".scale-tag")).toHaveText(/^Q[1-5]$/);
    for (const pill of await page.locator('tbody [data-palette="score"]').all()) await expect(pill).toHaveText(/\d\.\d\d/);
    for (const badge of await page.locator("tbody [data-flow-status]").all()) await expect(badge.locator("svg")).toHaveCount(1);
    await expect(page.locator("[data-legend-relative]")).toHaveCount(1);
    await expect(page.locator("[data-legend-score]")).toHaveCount(1);
  });

  test("AC8: a non-loopback Host is 403; a '../' or unknown flow id, or an unknown set, is a 404", async () => {
    for (const p of [FLOWS, `${FLOWS}/publish-campaign`, `${FLOWS}/auto%3A${W1}`]) {
      expect((await raw({ path: p, headers: { Host: "evil.example" } })).status, p).toBe(403);
      expect((await raw({ path: p })).status, p).toBe(200);
    }
    for (const url of [
      `${FLOWS}/..%2F..%2Fetc%2Fpasswd`,
      `${FLOWS}/..%2Fpublish-campaign`,
      `${FLOWS}/auto%3A..%2F${W1}`,
      `${FLOWS}/auto%3A${"0".repeat(16)}`,
      `${FLOWS}/no-such-flow`,
      `${FLOWS}/Publish-Campaign`,
      `${FLOWS}/%3Cimg%3E`,
      "/sets/nosuch-signed-out-set-20261121T000000Z/flows",
      "/sets/nosuch-signed-out-set-20261121T000000Z/flows/publish-campaign",
      "/sets/..%2F..%2Fetc/flows",
    ]) {
      const r = await raw({ path: url });
      expect(r.status, url).toBe(404);
      expect(r.body, url).not.toContain("etc/passwd");
    }
  });

  test("[SEC MOD-1] hostile flow names, step labels, titles and routes render as literal text; only an http: URL is a link", async ({ page }) => {
    armXss(page);
    await open(page, `${FLOWS}?view=all&curves=none`);
    await expect(row(page, "hostile-flow").locator("th a")).toHaveText(HOSTILE_TEXT);
    await expectNoXss(page, { shown: [HOSTILE_TEXT] });
    await expectAxeClean(page, "Flows table with the hostile flow");

    await open(page, `${FLOWS}/hostile-flow`);
    await expect(page.locator("h1")).toHaveText(HOSTILE_TEXT);
    await expect(stepRow(page, 1).locator("[data-action]")).toHaveText(`click link "${HOSTILE_TEXT}"`);
    await expect(stepRow(page, 1).locator("img[data-shot]")).toHaveAttribute("alt", `Step 1: ${HOSTILE_TEXT}, link "${HOSTILE_TEXT}" outlined`);
    const js = stepRow(page, 2).locator("[data-navigate]");
    await expect(js).toHaveText(JS_URL);
    await expect(js.locator("a")).toHaveCount(0);
    const http = stepRow(page, 3).locator("[data-navigate] a");
    await expect(http).toHaveAttribute("href", HTTP_URL);
    await expect(http).toHaveAttribute("rel", "noopener noreferrer");
    await expect(page.locator(`a[href^="javascript:"]`)).toHaveCount(0);
    await expect(page.locator("[data-partial-path]")).toHaveText("This path was found in a partial crawl; a shorter one may exist.");
    await expectNoXss(page, { shown: [HOSTILE_TEXT, HOSTILE_ROUTE, JS_URL] });
    await expectAxeClean(page, "Flow detail: hostile");
  });

  test("AC9: the e2e wrote no tracked file", () => {
    expect(gitStatus()).toBe(gitBefore);
  });
});
