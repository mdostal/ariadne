// ui-state-detail: /snapshots/<id>/states/<stateId> (facts, screenshot, Controls overlay, fold line)
// and GET /api/screenshot/<snapshot>/<state>, on the production standalone build.
// Spec: .pHive/epics/ui-complexity-scoring/specs/ui-state-detail.feature
//
// global-setup.ts ran ui/e2e/fixtures/make-runs.ts (set A at desktop, tablet and mobile, set B, and
// the synthetic xss-fixture snapshot). beforeAll adds two snapshots of its own, copied from set A's
// desktop member, and afterAll removes them: one whose start state has no screenshot, and one whose
// start state's screenshot file is a symlink (the route must not follow it).
import fs from "node:fs";
import path from "node:path";
import { createElement, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, type Locator, type Page } from "@playwright/test";
import type { Control, Graph, State } from "../../src/model.ts";
import { ScreenshotOverlay } from "../app/components/ScreenshotOverlay";
import { controlsLayer, type OverlayLayer } from "../lib/overlay-layers";
import type { RunsSummary } from "./fixtures/make-runs";
import { E2E_RUNS, RUNS_SUMMARY } from "./env";
import { armXss, expectNoXss, HOSTILE_TEXT, HTML_PAYLOAD, JS_URL, SCRIPT_PAYLOAD, XSS_SNAPSHOT_ID, XSS_STATE_ID } from "./fixtures/hostile";
import { axe, axeViolationsSoFar, raw } from "./helpers";

test.describe.configure({ mode: "serial" });

const runs = (): RunsSummary => JSON.parse(fs.readFileSync(RUNS_SUMMARY, "utf8")) as RunsSummary;
const graphOf = (id: string): Graph => JSON.parse(fs.readFileSync(path.join(E2E_RUNS, id, "graph.json"), "utf8")) as Graph;
const startOf = (g: Graph): State => g.states.find((s) => s.parent === null) ?? g.states[0];

const NULL_SHOT_ID = "nullshot-fixture-signed-out-desktop-20261121T000000Z";
const LINK_SHOT_ID = "linkshot-fixture-signed-out-desktop-20261121T000000Z";
const BROKEN_SHOT_ID = "brokenshot-fixture-signed-out-desktop-20261121T000000Z";

const statePath = (snapshot: string, state: string): string => `/snapshots/${snapshot}/states/${state}`;
const shotPath = (snapshot: string, state: string): string => `/api/screenshot/${snapshot}/${state}`;

/** The kind rule of ui/lib/overlay-layers.ts, restated for the assertions. */
const INPUT_ROLES = ["textbox", "searchbox", "combobox", "checkbox", "radio", "switch", "slider", "spinbutton", "listbox"];
function kindOf(c: Control): "link" | "action" | "input" | "risky" {
  if (c.risk !== null) return "risky";
  if (INPUT_ROLES.includes(c.role) || ["select", "textarea", "input"].includes(c.tag.toLowerCase())) return "input";
  return c.role === "link" ? "link" : "action";
}
const labelOf = (c: Control): string => `${kindOf(c)}: ${c.role} "${c.name || "(unnamed)"}"`;

const SCHEMES = ["light", "dark"] as const;
async function expectAxeClean(page: Page, what: string): Promise<void> {
  for (const colorScheme of SCHEMES) {
    await page.emulateMedia({ colorScheme });
    expect(await axe(page), `${what} (${colorScheme})`).toEqual([]);
  }
  await page.emulateMedia({ colorScheme: "light" });
}

/**
 * Loads a state page and waits until the boxes are placed (hydrated) and the image has loaded. Pass 2
 * (option C): a state with risky controls opens on the "Risky, never pressed" layer with Controls off;
 * these tests guard the Controls layer, so unless `layers: "default"` this turns Controls on and Risky
 * off (the page's own checkboxes). The default itself is guarded in "the risky layer comes first".
 */
async function openState(page: Page, snapshot: string, state: string, opts: { image?: boolean; layers?: "default" | "controls" } = {}): Promise<void> {
  const res = await page.goto(statePath(snapshot, state));
  expect(res?.status()).toBe(200);
  if (opts.image !== false) {
    await expect(page.locator(".ov-box[data-placed]").first()).toBeAttached();
    await page.locator("img[data-shot]").evaluate((img: HTMLImageElement) => (img.complete ? null : new Promise((r) => img.addEventListener("load", r, { once: true }))));
  }
  if (opts.layers !== "default") await showControlsLayer(page);
}

/** Turns the Controls layer on and the Risky layer off, when the page has a Risky layer. */
async function showControlsLayer(page: Page): Promise<void> {
  const risky = page.locator('[data-layer-toggle="risky"]');
  if ((await risky.count()) === 0) return;
  await page.locator('[data-layer-toggle="controls"]').check();
  await risky.uncheck();
}

/** Opens the folded Facts panel (pass 2: facts sit behind a disclosure under the verdict). */
async function openFacts(page: Page): Promise<void> {
  const fold = page.locator("details[data-facts]");
  if (!(await fold.evaluate((el) => (el as HTMLDetailsElement).open))) await fold.locator("> summary").click();
}

const rectOf = (l: Locator) => l.evaluate((el) => {
  const r = el.getBoundingClientRect();
  return { x: r.x, y: r.y, width: r.width, height: r.height };
});

test.beforeAll(() => {
  const { fixture } = runs();
  const g = graphOf(fixture.id);
  const start = startOf(g);
  const copy = (id: string, edit: (copy: Graph) => void): string => {
    const c = structuredClone(g);
    c.snapshot.id = id;
    c.snapshot.crawlSet = null;
    edit(c);
    const dir = path.join(E2E_RUNS, id);
    fs.mkdirSync(path.join(dir, "screens"), { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(dir, "graph.json"), JSON.stringify(c));
    return dir;
  };
  copy(NULL_SHOT_ID, (c) => {
    startOf(c).screenshot = null;
  });
  const linked = copy(LINK_SHOT_ID, () => {});
  const real = path.join(E2E_RUNS, fixture.id, start.screenshot!.path);
  fs.symlinkSync(real, path.join(linked, start.screenshot!.path));
  // HTML bytes under the .webp name: the route refuses them (404), so the image is broken on load.
  const broken = copy(BROKEN_SHOT_ID, () => {});
  fs.writeFileSync(path.join(broken, start.screenshot!.path), "<html><body>not an image</body></html>");
});

test.afterAll(() => {
  for (const id of [NULL_SHOT_ID, LINK_SHOT_ID, BROKEN_SHOT_ID]) fs.rmSync(path.join(E2E_RUNS, id), { recursive: true, force: true });
  console.log(`[metric] ui.axe_violations.state_detail = ${axeViolationsSoFar()}`);
});

// ---------- AC2 + SEC MAJ-1: the screenshot route ----------

test.describe("GET /api/screenshot/<snapshot>/<state>", () => {
  test("a real state's screenshot: 200, the image type, its bytes and the full header set", async ({ request }) => {
    const { fixture } = runs();
    const start = startOf(graphOf(fixture.id));
    const res = await request.get(shotPath(fixture.id, start.id));
    expect(res.status()).toBe(200);
    const h = res.headers();
    expect(h["content-type"]).toBe(start.screenshot!.format === "png" ? "image/png" : "image/webp");
    expect(h["x-content-type-options"]).toBe("nosniff");
    expect(h["cross-origin-resource-policy"]).toBe("same-origin");
    expect(h["content-security-policy"]).toContain("default-src 'self'");
    expect(h["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(h["x-frame-options"]).toBe("DENY");
    expect(h["cache-control"]).toBe("private, no-store");
    expect(Object.keys(h).filter((k) => k.startsWith("access-control-"))).toEqual([]);
    const body = await res.body();
    expect(body.equals(fs.readFileSync(path.join(E2E_RUNS, fixture.id, start.screenshot!.path)))).toBe(true);
  });

  test("anything odd is a 404 with the header set: never a 500, never a path", async () => {
    const { fixture } = runs();
    const start = startOf(graphOf(fixture.id));
    const nullStart = startOf(graphOf(NULL_SHOT_ID));
    const cases: [string, string][] = [
      ["..", start.id],
      ["..%2F..", start.id],
      ["..%2F..%2Fetc", "passwd"],
      [fixture.id, "a%2F..%2Fb"],
      [fixture.id, ".."],
      [fixture.id, "%2E%2E"],
      [fixture.id, start.id.toUpperCase().replace(/[0-9]/, "A")],
      [fixture.id, "123"],
      [fixture.id, `${start.id}.webp`],
      [fixture.id, `${start.id}%00`],
      ["fixture-signed-out-desktop-19990101T000000Z", start.id],
      [fixture.id, "ffffffffffffffff"],
      [NULL_SHOT_ID, nullStart.id],
      [LINK_SHOT_ID, start.id],
      [BROKEN_SHOT_ID, start.id],
      [`${fixture.id}%2Fscreens`, start.id],
    ];
    for (const [snapshot, state] of [...cases, ...[`a/../b`, "../../etc/passwd"].map((s) => [fixture.id, s] as [string, string])]) {
      const r = await raw({ path: shotPath(snapshot, state) });
      expect(r.status, `${snapshot} / ${state}`).toBe(404);
      expect(r.body).not.toContain(E2E_RUNS);
      expect(r.body).not.toContain("/pantheon");
      expect(r.headers["content-type"] ?? "").not.toMatch(/^image\//);
      expect(r.headers["content-security-policy"], `${snapshot} / ${state}`).toContain("default-src 'self'");
      expect(r.headers["cross-origin-resource-policy"]).toBe("same-origin");
      expect(r.headers["x-content-type-options"]).toBe("nosniff");
    }
    // A path in the query string selects nothing: a refused state stays refused, and the real state
    // still serves its own image.
    const graphFile = encodeURIComponent(path.join(E2E_RUNS, fixture.id, "graph.json"));
    expect((await raw({ path: `${shotPath(fixture.id, "ffffffffffffffff")}?path=${graphFile}&file=${graphFile}` })).status).toBe(404);
    const ok = await raw({ path: `${shotPath(fixture.id, start.id)}?path=${graphFile}` });
    expect(ok.status).toBe(200);
    expect(ok.headers["content-type"]).toMatch(/^image\/(webp|png)$/);
  });

  test("a non-loopback Host gets 403 from the proxy", async () => {
    const { fixture } = runs();
    const start = startOf(graphOf(fixture.id));
    for (const host of ["evil.example", "evil.example:3301", "10.0.0.1:3301"]) {
      const r = await raw({ path: shotPath(fixture.id, start.id), headers: { Host: host } });
      expect(r.status, host).toBe(403);
      expect(r.headers["content-type"] ?? "").not.toMatch(/^image\//);
    }
  });
});

// ---------- AC1: facts, screenshot, 404s ----------

test.describe("State detail page", () => {
  test("the start state shows its facts, the screenshot and an empty viewport switcher slot", async ({ page }) => {
    const { fixture } = runs();
    const g = graphOf(fixture.id);
    const s = startOf(g);
    await openState(page, fixture.id, s.id);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(`${s.route} · “${s.title}”`);
    const fact = (k: string) => page.locator(`[data-fact="${k}"]`);
    await expect(fact("route")).toHaveText(s.route);
    await expect(fact("title")).toHaveText(s.title);
    for (const h of s.headings) await expect(fact("headings")).toContainText(h);
    if (s.dialogs.length === 0) await expect(fact("dialogs")).toHaveText("none");
    else for (const d of s.dialogs) await expect(fact("dialogs")).toContainText(d);
    if (s.selectedTabs.length === 0) await expect(fact("tabs")).toHaveText("none");
    else for (const t of s.selectedTabs) await expect(fact("tabs")).toContainText(t);
    await openFacts(page);
    await expect(page.locator("dt", { hasText: "Discovery depth" })).toBeVisible();
    await expect(fact("depth")).toHaveText(String(s.depth));
    await expect(fact("page-height")).toHaveText(`${s.pageHeight} px`);
    const n = { link: 0, action: 0, input: 0, risky: 0 };
    for (const c of s.controls) n[kindOf(c)]++;
    const hidden = s.controls.filter((c) => c.visibility === "hidden").length;
    await expect(fact("controls")).toHaveText(`${s.controls.length}: link ${n.link} · action ${n.action} · input ${n.input} · risky ${n.risky} · hidden ${hidden}`);
    const coverage = !s.explored ? "unexplored" : s.actionsCapped > 0 || s.depthCapped ? "partial" : "complete";
    await expect(fact("coverage")).toHaveText(coverage);
    expect(s.landmarks, "the fixture collects landmarks").not.toBeNull();
    for (const l of s.landmarks!) await expect(fact("landmarks")).toContainText(l.name ? `${l.role} "${l.name}"` : l.role);
    expect(s.stepMarkers, "the fixture collects step markers").not.toBeNull();
    await expect(fact("steps")).toBeVisible();
    await expect(fact("fold")).toContainText(`${g.snapshot.viewport.height} px (viewport height`);
    // The image comes from the route, at the Screenshot's size.
    const img = page.locator("img[data-shot]");
    await expect(img).toHaveAttribute("src", shotPath(fixture.id, s.id));
    expect(await img.evaluate((i: HTMLImageElement) => [i.naturalWidth, i.naturalHeight])).toEqual([s.screenshot!.width, s.screenshot!.height]);
    await expect(img).toHaveAttribute("alt", `${g.snapshot.viewport.name} ${g.snapshot.viewport.width}×${g.snapshot.viewport.height} screenshot of “${s.title}”`);
    await expect(page.locator('[data-slot="viewport-switcher"]')).toHaveCount(1);
    // The back link (pass 1: it replaced the breadcrumb) leads to the states index, which links here.
    await expect(page.locator("[data-back]")).toHaveAccessibleName(`Back to ${g.snapshot.viewport.name} ${g.snapshot.viewport.width}×${g.snapshot.viewport.height} · States`);
    await page.locator("[data-back]").click();
    await expect(page).toHaveURL(new RegExp(`/snapshots/${fixture.id}/states$`));
    // Pass 2: the index opens on its verdict; its full table ("All N states") links here from the route
    // cell (the row also has "Compare viewports", ui-viewport-compare).
    await page.locator("[data-all-states]").click();
    await expect(page.locator(`tr[data-state-id="${s.id}"] th[scope="row"] a`)).toHaveAttribute("href", statePath(fixture.id, s.id));
  });

  test("a state with no screenshot shows the placeholder, and the facts and the controls list still render", async ({ page }) => {
    const s = startOf(graphOf(NULL_SHOT_ID));
    await openState(page, NULL_SHOT_ID, s.id, { image: false });
    await expect(page.locator("[data-no-screenshot]")).toHaveText("No screenshot for this state.");
    await expect(page.locator("img")).toHaveCount(0);
    await expect(page.locator(".ov-box")).toHaveCount(0);
    await expect(page.locator("[data-fold]")).toHaveCount(0);
    await expect(page.locator('[data-items="controls"] tbody tr')).toHaveCount(s.controls.length);
    await expect(page.locator('[data-fact="route"]')).toHaveText(s.route);
    await expect(page.locator('[data-fact="screenshot"]')).toHaveText("none");
    await expectAxeClean(page, "state detail without a screenshot");
  });

  test("a screenshot that fails to load (refused before hydration) shows the error and draws no box", async ({ page }) => {
    const s = startOf(graphOf(BROKEN_SHOT_ID));
    const res = await page.goto(statePath(BROKEN_SHOT_ID, s.id));
    expect(res?.status()).toBe(200);
    await expect(page.getByRole("alert").filter({ hasText: "Could not load the screenshot." })).toHaveText("Could not load the screenshot.");
    await expect(page.locator("img[data-shot]")).toHaveAttribute("data-broken", "");
    await expect(page.locator(".ov-box")).toHaveCount(0);
    await expect(page.locator(".ov-tag")).toHaveCount(0);
    await expect(page.locator("[data-fold]")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Jump to fold" })).toHaveCount(0);
    // The list stays, without buttons that would focus a box that is not there.
    await expect(page.locator('[data-items="controls"] tbody tr')).toHaveCount(s.controls.length);
    await expect(page.locator("button.item-ref")).toHaveCount(0);
    await expect(page.locator('[data-fact="route"]')).toHaveText(s.route);
    await expectAxeClean(page, "state detail with a broken screenshot");
  });

  test("unknown or malformed ids are the 404 page", async ({ page }) => {
    const { fixture } = runs();
    const start = startOf(graphOf(fixture.id));
    for (const p of [
      statePath(fixture.id, "ffffffffffffffff"),
      statePath(fixture.id, "home"),
      statePath(fixture.id, start.id.toUpperCase().replace(/[0-9]/, "A")),
      statePath("nope", start.id),
      statePath("..%2F..", start.id),
    ]) {
      const res = await page.goto(p);
      expect(res?.status(), p).toBe(404);
    }
  });
});

// ---------- AC3: alignment ----------

test.describe("Overlay alignment", () => {
  test("five boxes and the fold line align with the rendered image at Fit width and at 100 %", async ({ page }) => {
    const { fixture } = runs();
    const g = graphOf(fixture.id);
    const s = startOf(g);
    const shot = s.screenshot!;
    await openState(page, fixture.id, s.id);
    const sample = s.controls
      .map((c, i) => ({ c, i }))
      .filter(({ c }) => c.visibility !== "hidden" && c.box.width >= 4 && c.box.height >= 4 && c.box.x + c.box.width <= shot.width && c.box.y + c.box.height <= shot.height)
      .slice(0, 5);
    expect(sample.length).toBe(5);
    for (const zoom of ["Fit width", "100 %"]) {
      await page.getByRole("button", { name: zoom, exact: true }).click();
      await expect(page.getByRole("button", { name: zoom, exact: true })).toHaveAttribute("aria-pressed", "true");
      const img = await rectOf(page.locator("img[data-shot]"));
      const scale = img.width / shot.width;
      if (zoom === "100 %") expect(Math.abs(scale - 1)).toBeLessThan(0.001);
      else expect(scale).toBeLessThan(1);
      for (const { c, i } of sample) {
        const r = await rectOf(page.locator(`.ov-box[data-item="controls:${i}"]`));
        const where = `${zoom} control #${i}`;
        expect(Math.abs(r.x - img.x - c.box.x * scale), `${where} x`).toBeLessThanOrEqual(2);
        expect(Math.abs(r.y - img.y - c.box.y * scale), `${where} y`).toBeLessThanOrEqual(2);
        expect(Math.abs(r.width - c.box.width * scale), `${where} width`).toBeLessThanOrEqual(2);
        expect(Math.abs(r.height - c.box.height * scale), `${where} height`).toBeLessThanOrEqual(2);
      }
      const fold = await rectOf(page.locator("[data-fold]"));
      expect(Math.abs(fold.y - img.y - g.snapshot.viewport.height * scale), `${zoom} fold`).toBeLessThanOrEqual(1);
      await expect(page.locator("[data-fold]")).toContainText(`fold · ${g.snapshot.viewport.height} px (viewport height)`);
    }
    // Jump to fold brings the fold line into the scroll region's view.
    await page.getByRole("button", { name: "Fit width", exact: true }).click();
    await page.getByRole("button", { name: "Jump to fold" }).click();
    await expect(page.locator("[data-fold]")).toBeInViewport();
  });
});

// ---------- AC4: keyboard ----------

test.describe("Overlay keyboard path", () => {
  test("Tab visits every drawn box in reading order, named by its label; Enter/Space and the rows share the selection", async ({ page }) => {
    const { fixture } = runs();
    const s = startOf(graphOf(fixture.id));
    await openState(page, fixture.id, s.id);
    const drawn = s.controls
      .map((c, i) => ({ c, i }))
      .filter(({ c }) => c.visibility !== "hidden")
      .sort((a, b) => a.c.box.y - b.c.box.y || a.c.box.x - b.c.box.x || a.i - b.i);
    await expect(page.locator(".ov-box")).toHaveCount(drawn.length);
    await page.locator(".shot-scroll").focus();
    const seen: { item: string | null; name: string | null }[] = [];
    for (let k = 0; k < drawn.length; k++) {
      await page.keyboard.press("Tab");
      seen.push(await page.evaluate(() => ({ item: document.activeElement?.getAttribute("data-item") ?? null, name: document.activeElement?.getAttribute("aria-label") ?? null })));
    }
    expect(seen).toEqual(drawn.map(({ c, i }) => ({ item: `controls:${i}`, name: labelOf(c) })));
    // The accessible name is the label (role, name, kind).
    const first = drawn[0];
    await expect(page.getByRole("button", { name: labelOf(first.c), exact: true }).first()).toHaveAttribute("data-item", `controls:${first.i}`);

    // Enter selects the focused box and marks its row.
    const last = drawn[drawn.length - 1];
    await page.keyboard.press("Enter");
    await expect(page.locator(`.ov-box[data-item="controls:${last.i}"]`)).toHaveAttribute("aria-current", "true");
    await expect(page.locator(`tr[data-item="controls:${last.i}"]`)).toHaveAttribute("aria-current", "true");
    await expect(page.locator(`tr[data-item="controls:${last.i}"]`)).toContainText("selected");
    await expect(page.locator('tr[aria-current="true"]')).toHaveCount(1);
    // Space on another box moves the selection.
    await page.keyboard.press("Shift+Tab");
    const prev = drawn[drawn.length - 2];
    await page.keyboard.press("Space");
    await expect(page.locator(`tr[data-item="controls:${prev.i}"]`)).toHaveAttribute("aria-current", "true");
    await expect(page.locator(`.ov-box[data-item="controls:${last.i}"]`)).not.toHaveAttribute("aria-current", "true");
    await expect(page.locator('.ov-box[aria-current="true"]')).toHaveCount(1);
    await expectAxeClean(page, "state detail with a box selected");

    // Activating a row's button focuses and selects its box.
    const target = drawn[1];
    const rowButton = page.locator(`tr[data-item="controls:${target.i}"] button.item-ref`);
    await rowButton.focus();
    await page.keyboard.press("Enter");
    expect(await page.evaluate(() => document.activeElement?.getAttribute("data-item"))).toBe(`controls:${target.i}`);
    await expect(page.locator(`.ov-box[data-item="controls:${target.i}"]`)).toHaveAttribute("aria-current", "true");
    await expect(page.locator(`tr[data-item="controls:${target.i}"]`)).toHaveAttribute("aria-current", "true");
  });

  test("a 'Skip to items list' link precedes the screenshot and moves focus to the items list", async ({ page }) => {
    const { fixture } = runs();
    const s = startOf(graphOf(fixture.id));
    await openState(page, fixture.id, s.id);
    const skip = page.getByRole("link", { name: "Skip to items list" });
    const before = await skip.evaluate((a) => {
      const region = document.querySelector(".shot-scroll");
      return region !== null && (a.compareDocumentPosition(region) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    });
    expect(before).toBe(true);
    await skip.focus();
    await expect(skip).toBeVisible();
    await page.keyboard.press("Enter");
    await expect.poll(() => page.evaluate(() => document.activeElement?.hasAttribute("data-items-list") ?? false)).toBe(true);
    expect(await skip.getAttribute("href")).toBe(`#${await page.locator("[data-items-list]").getAttribute("id")}`);
  });
});

// ---------- AC5: encodings ----------

// ---------- pass 2 (option C): the verdict, the risky layer first, the Findings card ----------

test.describe("pass 2: verdict first on State detail", () => {
  test("the risky layer comes first: risky boxes only, tagged as in Controls; Controls is one tick away", async ({ page }) => {
    const { fixture } = runs();
    const s = startOf(graphOf(fixture.id));
    const risky = s.controls.filter((c) => kindOf(c) === "risky");
    expect(risky.filter((c) => c.visibility !== "hidden").length, "the fixture's start state has a visible risky control").toBeGreaterThan(0);
    await openState(page, fixture.id, s.id, { layers: "default" });
    await expect(page.locator('[data-layer-toggle="risky"]')).toBeChecked();
    await expect(page.locator('[data-layer-toggle="controls"]')).not.toBeChecked();
    await expect(page.locator('[data-layer="controls"] .ov-box')).toHaveCount(0);
    const boxes = page.locator('[data-layer="risky"] .ov-box');
    await expect(boxes.first()).toBeAttached();
    expect(await boxes.count()).toBeLessThanOrEqual(risky.length);
    for (const tag of await page.locator('[data-layer="risky"] .ov-tag').allInnerTexts()) expect(tag).toMatch(/^C\d+$/);
    // The verdict counts the same risky controls; the Findings card lists each with "Copy finding".
    await expect(page.locator("[data-verdict-sentence]")).toContainText(new RegExp(`${risky.length} risky controls? (was|were) never pressed\\.`));
    await expect(page.locator("[data-findings-card] li[data-finding=risky]")).toHaveCount(risky.length);
    await page.locator('[data-layer-toggle="controls"]').check();
    await expect(page.locator('[data-layer="controls"] .ov-box').first()).toBeAttached();
    await expectAxeClean(page, "State detail, risky layer first");
  });

  test("Copy finding copies one line naming the route, the viewport, the control and the state", async ({ page }) => {
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    const { fixture } = runs();
    const s = startOf(graphOf(fixture.id));
    await openState(page, fixture.id, s.id, { layers: "default" });
    const first = page.locator("[data-findings-card] li[data-finding=risky]").first();
    await first.getByRole("button", { name: /^Copy finding/ }).click();
    await expect(first.getByRole("status")).toHaveText("Copied");
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied.startsWith(`${s.route} · `)).toBe(true);
    expect(copied).toContain("risky, never pressed");
    expect(copied.endsWith(` · state ${s.id} of ${fixture.id}`)).toBe(true);
  });
});

test.describe("Controls layer encoding", () => {
  test("each kind has its own outline style in one ink, risky is hatched, the legend names each kind, hidden controls are listed only", async ({ page }) => {
    const { fixture } = runs();
    const s = startOf(graphOf(fixture.id));
    await openState(page, fixture.id, s.id);
    const expected = { link: "solid", action: "dashed", input: "dotted", risky: "double" } as const;
    for (const [kind, style] of Object.entries(expected)) {
      const boxes = page.locator(`.ov-box[data-kind="${kind}"]`);
      expect(await boxes.count(), `the start state has a ${kind} box`).toBeGreaterThan(0);
      const css = await boxes.evaluateAll((els) => els.map((e) => {
        const cs = getComputedStyle(e);
        return { style: cs.borderTopStyle, color: cs.borderTopColor, fill: cs.backgroundImage };
      }));
      for (const c of css) {
        expect(c.style, kind).toBe(style);
        expect(c.color, kind).toBe("rgb(30, 34, 37)");
        if (kind === "risky") expect(c.fill).toContain("repeating-linear-gradient");
        else expect(c.fill).toBe("none");
      }
    }
    const legend = page.locator('[data-legend="controls"]');
    await expect(legend).toContainText("Legend · Controls");
    for (const [kind, label, sample] of [["link", "link", "solid"], ["action", "action", "dashed"], ["input", "input", "dotted"], ["risky", "risky, never pressed", "hatched"]]) {
      const li = legend.locator(`li[data-legend-kind="${kind}"]`);
      await expect(li).toContainText(label);
      await expect(li.locator(`.ov-sample[data-style="${sample}"]`)).toHaveCount(1);
    }
    const hidden = s.controls.map((c, i) => ({ c, i })).filter(({ c }) => c.visibility === "hidden");
    expect(hidden.length, "the start state has hidden controls").toBeGreaterThan(0);
    for (const { i } of hidden) {
      await expect(page.locator(`.ov-box[data-item="controls:${i}"]`)).toHaveCount(0);
      const row = page.locator(`tr[data-item="controls:${i}"]`);
      await expect(row).toContainText("hidden");
      await expect(row).toContainText("not drawn (hidden)");
    }
    // Turning the layer off removes its boxes, legend and list section; turning it on brings them back.
    await page.getByRole("checkbox", { name: /Controls/ }).uncheck();
    await expect(page.locator(".ov-box")).toHaveCount(0);
    await expect(page.locator('[data-items="controls"]')).toHaveCount(0);
    await page.getByRole("checkbox", { name: /Controls/ }).check();
    await expect(page.locator('[data-items="controls"]')).toHaveCount(1);
    await expectAxeClean(page, "state detail");
  });
});

// ---------- AC6: the layer API ----------

test.describe("ScreenshotOverlay layer API", () => {
  test("an extra layer draws with its own legend and text-list section, without code changes", async ({ page }) => {
    const { fixture } = runs();
    const s = startOf(graphOf(fixture.id));
    const extra: OverlayLayer = {
      id: "test",
      name: "Test layer",
      legend: [{ kind: "x", label: "X", style: "dotted" }],
      items: [{ box: { x: 10, y: 20, width: 30, height: 40 }, kind: "x", label: "X" }],
    };
    // The component rendered as the server renders it (react-dom/server), then loaded into a page.
    const html = renderToStaticMarkup(
      createElement(ScreenshotOverlay, {
        src: shotPath(fixture.id, s.id),
        width: s.screenshot!.width,
        height: s.screenshot!.height,
        foldY: 900,
        alt: "harness",
        layers: [controlsLayer(s), extra],
      }),
    );
    await page.setContent(`<!doctype html><html lang="en"><head><title>harness</title></head><body><main>${html}</main></body></html>`);
    await expect(page.locator('[data-layer="test"] button.ov-box')).toHaveCount(1);
    await expect(page.locator('[data-layer="test"] button.ov-box')).toHaveAttribute("aria-label", "X");
    await expect(page.locator('[data-layer="test"] button.ov-box')).toHaveAttribute("data-style", "dotted");
    await expect(page.locator('[data-layer="test"] .ov-tag')).toHaveText("T1");
    await expect(page.locator('[data-legend="test"]')).toContainText("Legend · Test layer");
    await expect(page.locator('[data-legend="test"] li[data-legend-kind="x"]')).toHaveText(/^X/);
    await expect(page.locator('[data-items="test"] h3')).toContainText("Items in layer: Test layer");
    await expect(page.locator('[data-items="test"] tbody tr')).toHaveCount(1);
    await expect(page.locator('[data-items="test"] tbody tr')).toContainText("T1");
    await expect(page.locator('[data-layer-toggle="test"]')).toBeChecked();
    // The controls layer is still there beside it, with its own sections.
    await expect(page.locator('[data-items="controls"] tbody tr')).toHaveCount(s.controls.length);
    await expect(page.locator('[data-legend="controls"]')).toHaveCount(1);
  });

  test("two overlays on one page have no duplicate ids, and each one's references stay inside it", async ({ page }) => {
    const { fixture } = runs();
    const s = startOf(graphOf(fixture.id));
    const overlay = (alt: string) =>
      createElement(ScreenshotOverlay, {
        src: shotPath(fixture.id, s.id),
        width: s.screenshot!.width,
        height: s.screenshot!.height,
        foldY: 900,
        alt,
        layers: [controlsLayer(s), { id: "same id", name: "Second", legend: [{ kind: "x", label: "X", style: "dashed" }], items: [] }],
      });
    const html = renderToStaticMarkup(createElement(Fragment, null, overlay("first"), overlay("second")));
    await page.setContent(`<!doctype html><html lang="en"><head><title>harness</title></head><body><main>${html}</main></body></html>`);
    await expect(page.locator(".state-detail")).toHaveCount(2);
    const report = await page.evaluate(() => {
      const ids = [...document.querySelectorAll("[id]")].map((e) => e.id);
      const broken: string[] = [];
      for (const root of document.querySelectorAll(".state-detail")) {
        for (const el of root.querySelectorAll("[aria-labelledby]")) {
          for (const ref of (el.getAttribute("aria-labelledby") ?? "").split(/\s+/)) {
            const target = document.getElementById(ref);
            if (!target || !root.contains(target)) broken.push(`aria-labelledby ${ref}`);
          }
        }
        const skip = root.querySelector("a.skip-items")?.getAttribute("href") ?? "";
        const target = document.getElementById(skip.slice(1));
        if (!target || !root.contains(target) || !target.hasAttribute("data-items-list")) broken.push(`skip link ${skip}`);
      }
      return { ids, broken, valid: ids.every((id) => /^[A-Za-z0-9_-]+$/.test(id)) };
    });
    expect(report.ids.length).toBeGreaterThan(8);
    expect(report.ids.filter((id, i) => report.ids.indexOf(id) !== i)).toEqual([]);
    expect(report.broken).toEqual([]);
    expect(report.valid).toBe(true);
  });
});

// ---------- SEC MOD-1 ----------

test.describe("[SEC MOD-1] hostile crawled data", () => {
  test("the hostile state renders its payloads as text, runs no script, and links only http(s) URLs", async ({ page }) => {
    armXss(page);
    const g = graphOf(XSS_SNAPSHOT_ID);
    const s = g.states.find((x) => x.id === XSS_STATE_ID)!;
    await openState(page, XSS_SNAPSHOT_ID, XSS_STATE_ID);
    // The real shown list: title, a heading, a dialog name and a control name (all HOSTILE_TEXT), the
    // route, the control's javascript: href and the edge's javascript: targetUrl.
    await expectNoXss(page, { shown: [HOSTILE_TEXT, s.route, JS_URL, HTML_PAYLOAD, SCRIPT_PAYLOAD] });
    await expect(page.locator('[data-fact="title"]')).toHaveText(HOSTILE_TEXT);
    await expect(page.locator('[data-fact="route"]')).toHaveText(s.route);
    await expect(page.locator('[data-fact="headings"]')).toContainText(HOSTILE_TEXT);
    await expect(page.locator('[data-fact="dialogs"]')).toContainText(HOSTILE_TEXT);
    await expect(page.locator('[data-items="controls"]')).toContainText(HOSTILE_TEXT);
    await expect(page.locator('[data-fact="targets"]')).toContainText(JS_URL);
    await expect(page.locator(".item-url .crawled-url", { hasText: JS_URL })).toHaveCount(1);
    // The hostile control's box is named by its label, as an attribute value.
    const hostile = s.controls.findIndex((c) => c.name === HOSTILE_TEXT);
    await expect(page.locator(`.ov-box[data-item="controls:${hostile}"]`)).toHaveAttribute("aria-label", labelOf(s.controls[hostile]));
    // No javascript: link anywhere; every crawled http(s) link has rel="noopener noreferrer".
    const hrefs = await page.locator("a[href]").evaluateAll((as) => as.map((a) => ({ href: a.getAttribute("href") ?? "", rel: a.getAttribute("rel") })));
    expect(hrefs.filter((a) => /^\s*javascript:/i.test(a.href))).toEqual([]);
    const crawled = hrefs.filter((a) => /^https?:/i.test(a.href));
    expect(crawled.length).toBeGreaterThan(0);
    for (const a of crawled) expect(a.rel, a.href).toBe("noopener noreferrer");
    await expect(page.locator("img[data-shot]")).toHaveCount(1);
    await expectAxeClean(page, "hostile state detail");
    await expectNoXss(page, { shown: [HOSTILE_TEXT, s.route, JS_URL] });
  });
});

// ---------- SEC MAJ-1: the overlay runs under the CSP ----------

test.describe("[SEC MAJ-1] no CSP violation on State detail", () => {
  test("load, hydrate, toggle the layer, zoom, jump to the fold and select: no CSP violation", async ({ page }) => {
    const { fixture } = runs();
    const s = startOf(graphOf(fixture.id));
    const violations: string[] = [];
    page.on("console", (m) => {
      if (/Content Security Policy|Content-Security-Policy/i.test(m.text())) violations.push(m.text());
    });
    page.on("pageerror", (e) => violations.push(`pageerror: ${e.message}`));
    await page.addInitScript(() => {
      document.addEventListener("securitypolicyviolation", (e) => console.error(`Content-Security-Policy violation: ${e.violatedDirective} ${e.blockedURI}`));
    });
    await openState(page, fixture.id, s.id);
    await page.getByRole("checkbox", { name: /Controls/ }).uncheck();
    await expect(page.locator(".ov-box")).toHaveCount(0);
    await page.getByRole("checkbox", { name: /Controls/ }).check();
    await expect(page.locator(".ov-box[data-placed]").first()).toBeVisible();
    await page.getByRole("button", { name: "100 %", exact: true }).click();
    await page.getByRole("button", { name: "Fit width", exact: true }).click();
    await page.getByRole("button", { name: "Jump to fold" }).click();
    await page.locator(".ov-box").first().focus();
    await page.keyboard.press("Enter");
    await expect(page.locator('tr[aria-current="true"]')).toHaveCount(1);
    await page.locator("button.item-ref").nth(1).click();
    await expect(page.locator('.ov-box[aria-current="true"]')).toHaveCount(1);
    // The boxes really are positioned (CSSOM writes are allowed; a blocked style attribute would leave them at 0,0).
    const first = await page.locator(".ov-box").first().evaluate((el) => (el as HTMLElement).style.left);
    expect(first).toMatch(/%$/);
    expect(violations).toEqual([]);
  });
});
