// Page states the brief's rule (g) asks of every route (story drift-skeletons-error):
//   - the route-level error panel (ui/app/error.tsx): "Could not read <artifact>", a designed cause and
//     Retry, with nothing from the error on the page, axe-clean in light and dark, no CSP violation;
//   - static image placeholders: a loading screenshot or thumbnail holds its reserved box with a flat
//     token fill and nothing moves;
//   - skeletons: the measured list (scripts/perf/wait-measure.mjs on the round-1 build, the story's
//     episode record) has no view whose minimum warm wait is over one second, so no view has a
//     skeleton and no route has a loading.tsx. A view added to the list gets its 404 checks here.
//
// The error panel needs a page that throws while it renders. Every page catches its own designed read
// errors, so the fixture is a job status file written by a newer Ariadne: a failed job whose error code
// this UI has no text for. The job page has no designed notice for it and throws; the inbox, the only
// list that shows a failed job with no queue file, falls back to the internal text. The file is removed
// after the test.
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import type { JobErrorCode } from "../../src/jobs.ts";
import type { RunsSummary } from "./fixtures/make-runs";
import { E2E_HOME, E2E_RUNS, RUNS_SUMMARY } from "./env";
import { axe, jobStatus, newJobId, writeJob } from "./helpers";

const APP = path.resolve(__dirname, "..", "app");
const SCHEMES = ["light", "dark"] as const;
const runs = (): RunsSummary => JSON.parse(fs.readFileSync(RUNS_SUMMARY, "utf8")) as RunsSummary;
/** The start state of a snapshot (the one with no parent). */
function startOf(snapshot: string): string {
  const g = JSON.parse(fs.readFileSync(path.join(E2E_RUNS, snapshot, "graph.json"), "utf8")) as { states: { id: string; parent: string | null }[] };
  return (g.states.find((s) => s.parent === null) ?? g.states[0]).id;
}

/** Words that would mean the error object reached the page. */
const SECRET = "SECRET-ERROR-TEXT /pantheon/secret/path.json";
const LEAKS = [/SECRET-ERROR-TEXT/, /digest/i, /TypeError|ReferenceError|Error:/, /Cannot read propert/i, /\bat \S+ \(/, /\/(pantheon|home|tmp|var|root)\//, /\.(json|tsx?|js)\b/];

/** Collects CSP violations and page errors other than the thrown render error itself. */
function watchCsp(page: Page): string[] {
  const violations: string[] = [];
  page.on("console", (m) => {
    if (/Content Security Policy|Content-Security-Policy/i.test(m.text())) violations.push(m.text());
  });
  void page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) => console.error(`Content-Security-Policy violation: ${e.violatedDirective} ${e.blockedURI}`));
  });
  return violations;
}

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
}

test.describe("the route-level error panel", () => {
  let jobId = "";
  test.beforeAll(() => {
    jobId = newJobId();
    writeJob(
      jobStatus(jobId, {
        kind: "measure",
        member: null,
        state: "failed",
        startedAt: "2000-01-01T00:00:01Z",
        finishedAt: "2000-01-01T00:00:02Z",
        exitCode: 1,
        error: { code: "from-a-newer-ariadne" as JobErrorCode, message: SECRET },
      }),
    );
  });
  test.afterAll(() => {
    fs.rmSync(path.join(E2E_HOME, "jobs", `${jobId}.json`), { force: true });
  });

  test("a page that throws shows 'Could not read <artifact>', a designed cause and Retry, and nothing from the error", async ({ page }) => {
    const violations = watchCsp(page);
    await page.goto(`/jobs/${jobId}`);
    const panel = page.locator("[data-route-error]");
    await expect(panel).toBeVisible();
    await expect(page.locator("h1#page-title")).toHaveText("Could not read this job");
    await expect(page.locator("main#main")).toHaveAccessibleName("Could not read this job");
    await expect(page).toHaveTitle("Could not read this job · Ariadne");
    await expect(panel.locator(".job-message")).toHaveText(
      "Its status file is damaged or was written by another version of Ariadne, so the job could not be shown. Nothing was changed.",
    );
    const retry = panel.getByRole("link", { name: "Retry" });
    await expect(retry).toHaveAttribute("href", `/jobs/${jobId}`);
    await expect(panel.getByRole("link", { name: "Back to inbox" })).toHaveAttribute("href", "/");

    const text = await page.locator("main#main").innerText();
    for (const re of LEAKS) expect(text, `the panel shows ${re}`).not.toMatch(re);
    const html = await page.locator("main#main").innerHTML();
    expect(html).not.toContain("SECRET-ERROR-TEXT");

    // Retry requests the same URL again (a full request, not a client-side reset).
    const again = page.waitForRequest((r) => r.isNavigationRequest() && new URL(r.url()).pathname === `/jobs/${jobId}`);
    await retry.click();
    await again;
    await expect(page.locator("[data-route-error]")).toBeVisible();
    expect(violations).toEqual([]);
  });

  test("the panel is axe-clean in light and in dark", async ({ page }) => {
    await page.goto(`/jobs/${jobId}`);
    await expect(page.locator("[data-route-error]")).toBeVisible();
    for (const colorScheme of SCHEMES) {
      await page.emulateMedia({ colorScheme });
      expect(await axe(page), `error panel (${colorScheme})`).toEqual([]);
    }
    await page.emulateMedia({ colorScheme: "light" });
  });
});

test.describe("static image placeholders", () => {
  /** The fill, animation and transitioned properties of an image's reserved box while the image has not arrived. */
  async function heldBox(page: Page, img: string): Promise<{ bg: string; token: string; h: number; anim: string; trans: string; loaded: boolean }> {
    return page.locator(img).first().evaluate((el: HTMLImageElement) => {
      const box = el.parentElement as HTMLElement;
      const cs = getComputedStyle(box);
      const probe = document.createElement("span");
      probe.style.setProperty("background-color", "var(--paper)");
      document.body.append(probe);
      const token = getComputedStyle(probe).backgroundColor;
      probe.remove();
      const durations = cs.transitionDuration.split(/,\s*/);
      const moving = cs.transitionProperty.split(/,\s*/).filter((_, i) => durations[i % durations.length] !== "0s");
      return { bg: cs.backgroundColor, token, h: box.getBoundingClientRect().height, anim: cs.animationName, trans: moving.join(", "), loaded: el.complete && el.naturalWidth > 0 };
    });
  }

  for (const where of ["state detail (img[data-shot])", "states table cards (img[data-thumb])"] as const) {
    test(`${where}: the reserved box shows a flat token fill while the image loads, and nothing moves`, async ({ page }) => {
      const { fixture } = runs();
      // Hold every screenshot response, so the images stay unloaded while the box is read.
      let release!: () => void;
      const held = new Promise<void>((r) => (release = r));
      await page.route("**/api/screenshot/**", async (route) => {
        await held;
        await route.continue().catch(() => undefined);
      });
      const shot = where.startsWith("state detail");
      if (shot) {
        await page.goto(`/snapshots/${fixture.id}/states/${startOf(fixture.id)}`);
      } else {
        await page.goto(`/snapshots/${fixture.id}/states`);
      }
      const img = shot ? "img[data-shot]" : "[data-busiest-list] img[data-thumb]";
      await expect(page.locator(img).first()).toBeAttached();
      const b = await heldBox(page, img);
      expect(b.loaded).toBe(false);
      expect(b.h).toBeGreaterThan(0);
      expect(b.bg).toBe(b.token);
      expect(b.anim).toBe("none");
      // A hover lift may move the frame; nothing ever fades or sweeps its fill.
      expect(b.trans, "transitioned properties").not.toMatch(/\b(all|background(-color|-image|-position)?)\b/);
      release();
    });
  }

  test("a missing or broken image still shows the existing text, not a fill", async ({ page }) => {
    const { fixture } = runs();
    await page.route("**/api/screenshot/**", (route) => route.fulfill({ status: 404, body: "" }));
    await page.goto(`/snapshots/${fixture.id}/states`);
    await expect(page.locator("[data-busiest-list] [data-thumb-missing]").first()).toHaveText("No screenshot for this state.");
    await page.goto(`/snapshots/${fixture.id}/states/${startOf(fixture.id)}`);
    await expect(page.locator(".shot-missing[role=alert]")).toHaveText("Could not load the screenshot.");
  });
});

test.describe("skeletons follow the measured list", () => {
  test("no route has a loading.tsx, and no view renders a skeleton (the measured list is empty)", () => {
    const files = walk(APP).map((f) => path.relative(APP, f));
    expect(files.filter((f) => /(^|\/)loading\.(tsx|ts|jsx|js)$/.test(f))).toEqual([]);
    expect(files.filter((f) => /skeleton/i.test(path.basename(f)))).toEqual([]);
    const marked = files.filter((f) => /\.(tsx|ts)$/.test(f) && /Skeleton|data-skeleton/.test(fs.readFileSync(path.join(APP, f), "utf8")));
    expect(marked).toEqual([]);
  });
});
