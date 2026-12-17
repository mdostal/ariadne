// Pass 3's a11y floor on every main view, at the three widths the redesign is judged at:
//   - 390 x 844 touch (a phone): targets of 44 px or more, text fields of 16 px or more;
//   - 720 x 900 (the T3 split pane): targets of 24 px or more, fields of 16 px (the narrow-width rule);
//   - 360 x 450 (that pane at 200 % zoom, WCAG 1.4.10 reflow): targets of 24 px, fields of 16 px;
// and at each, no page wider than the window. The views with a sheet are measured with it open too.
// The measure is e2e/a11y-floor.ts (also used by the build's screenshot check), so both count alike.
//
// One exemption, with its reason: `.ov-box`, the boxes drawn over a screenshot (state detail, flow
// steps). They are the measurement exhibit, drawn at the measured control's own size (a 7 px tall box is
// a 7 px tall control), and the geometry checks pin them to it. Each box has an equivalent control of
// full size in the Items list beside it (WCAG 2.5.8's "equivalent" exception), which this check does
// measure.
import fs from "node:fs";
import { expect, test, type Browser, type BrowserContextOptions, type Page } from "@playwright/test";
import type { RunsSummary } from "./fixtures/make-runs";
import { RUNS_SUMMARY } from "./env";
import { measureFloor } from "./a11y-floor";

const EXEMPT = [".ov-box"];

const runs = (): RunsSummary => JSON.parse(fs.readFileSync(RUNS_SUMMARY, "utf8")) as RunsSummary;

const CONFIGS: { name: string; ctx: BrowserContextOptions; minTarget: number; minFieldPx: number }[] = [
  { name: "390 touch", ctx: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }, minTarget: 44, minFieldPx: 16 },
  { name: "720 split pane", ctx: { viewport: { width: 720, height: 900 } }, minTarget: 24, minFieldPx: 16 },
  { name: "360 (720 at 200 %)", ctx: { viewport: { width: 360, height: 450 }, deviceScaleFactor: 2 }, minTarget: 24, minFieldPx: 16 },
];

/** The main views: fixed paths, plus a flow, a state and a job found on their list pages. */
async function views(page: Page): Promise<string[]> {
  const { setA, fixture } = runs();
  const fixed = [
    "/",
    "/sets",
    "/progress",
    `/sets/${setA.id}`,
    `/sets/${setA.id}/flows`,
    `/sets/${setA.id}/features`,
    `/sets/${setA.id}/suggestions`,
    `/sets/${setA.id}/quality`,
    `/snapshots/${fixture.id}/states`,
    `/snapshots/${fixture.id}/states?view=all`,
    `/snapshots/${fixture.id}/overview`,
    `/graph/${fixture.id}`,
    "/targets/fixture/priorities",
  ];
  const found: string[] = [];
  const first = async (path: string, selector: string) => {
    await page.goto(path);
    const link = page.locator(selector).first();
    const href = (await link.count()) > 0 ? await link.getAttribute("href") : null;
    if (href && href.startsWith("/")) found.push(href.split("#")[0]);
  };
  await first(`/snapshots/${fixture.id}/states`, `a[href^='/snapshots/${fixture.id}/states/']`);
  await first("/progress", "a[href^='/jobs/']");
  // Compare opens on one state of one member.
  const state = found.find((h) => h.includes("/states/"))?.split("/").pop();
  if (state) fixed.push(`/sets/${setA.id}/compare?snapshot=${fixture.id}&state=${state}`);
  return [...fixed, ...found];
}

async function measure(browser: Browser, baseURL: string | undefined, cfg: (typeof CONFIGS)[number]): Promise<string[]> {
  const context = await browser.newContext({ ...cfg.ctx, baseURL, reducedMotion: "reduce" });
  const problems: string[] = [];
  try {
    const page = await context.newPage();
    const list = await views(page);
    // The flow page itself (from a flow row's sheet).
    await page.goto(`/sets/${runs().setA.id}/flows`);
    const flowRow = page.locator("a[data-sheet-link='flow']").first();
    if ((await flowRow.count()) > 0) {
      await flowRow.click();
      const open = page.locator("[data-sheet='flow'] a[data-open-flow]").first();
      const href = await open.getAttribute("href");
      if (href) list.push(href);
    }
    for (const path of [...new Set(list)]) {
      const res = await page.goto(path);
      expect(res?.status(), path).toBeLessThan(400);
      await page.waitForLoadState("networkidle").catch(() => {});
      const check = async (what: string) => {
        const r = await page.evaluate(measureFloor, { minTarget: cfg.minTarget, minFieldPx: cfg.minFieldPx, exempt: EXEMPT });
        if (r.overflow > 0) problems.push(`${what}: ${r.overflow} px wider than the window`);
        for (const t of r.targets) problems.push(`${what}: target ${t.what} ${t.w}x${t.h}`);
        for (const f of r.fields) problems.push(`${what}: field ${f.what} ${f.px}px`);
      };
      await check(path);
      // Views whose rows open a sheet: measure with the first one open.
      const row = page.locator("a[data-sheet-link]").first();
      if ((await row.count()) > 0 && (await row.isVisible())) {
        await row.click();
        await expect(page.locator("[data-sheet][data-sheet-key]").first()).toBeVisible();
        await check(`${path} (sheet open)`);
      }
    }
  } finally {
    await context.close();
  }
  return problems;
}

for (const cfg of CONFIGS) {
  test(`a11y floor at ${cfg.name}: no sideways scroll, targets >= ${cfg.minTarget} px, fields >= ${cfg.minFieldPx} px on every main view`, async ({ browser, baseURL }) => {
    test.setTimeout(600_000);
    expect(await measure(browser, baseURL, cfg)).toEqual([]);
  });
}
