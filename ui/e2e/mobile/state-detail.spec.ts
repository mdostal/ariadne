// State detail's named assertions (story mobile-state-detail; mobile addendum 4.1 and 4.2, and
// shell.phone.viewer-own-scroll from 1.9), at `phone` and `tablet`, against a sandbox look instance seeded
// with the worst-case set. Run it through playwright.sandbox.config.ts (see its header). One test per name
// and size, titled "<name> at <size>" and tagged @<size>, so each is listed only in its own project. Every
// number is read from C9 (scenarios/ui-quality/thresholds.yaml) through inputs.ts; page paths come from the
// seed index (C16).
//
// The shell changed after the addendum was written (pass 3: one back link in place of the breadcrumb; pass
// 2: the verdict, sibling tabs and the Findings card). Where a statement names a part pass 2 or 3 changed,
// the test asserts the statement's intent on today's part and says so.
//
// Not measured here: a drag on the screenshot (check 5, gesture-lazy.spec.ts), target sizes of every
// control and text sizes on the whole page (checks 2 and 3, geometry.spec.ts), axe (check 7, sweep.spec.ts).
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { readSandboxState, seedIndexPath } from "../sandbox-state";
import { loadBrowserInputs, thresholdValue } from "./inputs";

const state = readSandboxState();
const inputs = loadBrowserInputs(seedIndexPath(state));
const num = (name: string) => thresholdValue(inputs.thresholds, name) as number;
const MIN = num("target_min_px");
const TEXT_MIN_REM = num("text_min_rem");
/** One layout unit of tolerance (1/64 px), as the geometry probe uses; 1 px where the browser rounds. */
const EPS = 1 / 64;
const ROUND = 1;

const VIEW = "state-detail";
type Size = "phone" | "tablet";

function pathOf(pageState: string): string {
  const v = inputs.views.find((x) => x.id === VIEW);
  const ps = v?.page_states?.find((p) => p.name === pageState);
  if (!ps) throw new Error(`the seed index has no ${VIEW}.${pageState}`);
  return ps.path;
}
const PAGE_STATES = (inputs.views.find((x) => x.id === VIEW)?.page_states ?? []).filter((p) => p.clock === "static").map((p) => p.name);

// The worst-case set's states keep every control above the fold, and none of its page states lacks a
// screenshot. Two statements need those: they read the seed itself (the instance's copy, frozen).
type Params = { snapshotId: string; stateId?: string };
const SEED_INDEX = JSON.parse(fs.readFileSync(seedIndexPath(state), "utf8")) as { sets: Record<string, Record<string, { params: Params }>> };
const RUNS = path.join(path.dirname(seedIndexPath(state)), "runs");
const statePathOf = (p: Params, stateId = p.stateId ?? ""): string => `/snapshots/${encodeURIComponent(p.snapshotId)}/states/${encodeURIComponent(stateId)}`;
/** The `default` set's State detail page: the seed app's start state, with a control below the fold. */
const BELOW_FOLD_PATH = statePathOf(SEED_INDEX.sets.default["state-detail.loaded"].params);
/** A state of the worst-case stale snapshot that has no screenshot. */
function noScreenshotPath(): string {
  const p = SEED_INDEX.sets["worst-case"]["state-detail.stale"].params;
  const g = JSON.parse(fs.readFileSync(path.join(RUNS, p.snapshotId, "graph.json"), "utf8")) as { states: { id: string; screenshot: unknown }[] };
  const s = g.states.find((x) => x.screenshot === null);
  if (!s) throw new Error(`the seed's ${p.snapshotId} has no state without a screenshot`);
  return statePathOf(p, s.id);
}

async function open(page: Page, p: string): Promise<void> {
  await page.goto(p, { waitUntil: "load", timeout: 90_000 });
  await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
}

/** A state with a screenshot, hydrated (the boxes are placed) and its image decoded. */
async function openLoaded(page: Page, at = pathOf("loaded")): Promise<void> {
  await open(page, at);
  await expect(page.locator(".shot-col .ov-box[data-placed]").first()).toBeAttached();
  await page.locator("img[data-shot]").evaluate((img: HTMLImageElement) => img.decode().catch(() => undefined));
}

/** Turns every layer on, so the Controls boxes (many, some below the fold) are drawn. */
async function allLayersOn(page: Page): Promise<void> {
  for (const box of await page.locator("[data-layer-toggle]").all()) if (!(await box.isChecked())) await box.check();
}

function assertion(name: string, sizes: readonly Size[], body: (page: Page, size: Size) => Promise<void>): void {
  for (const size of sizes) {
    test(`${name} at ${size}`, { tag: `@${size}` }, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== size, `${size} runs in the ${size} project`);
      await body(page, size);
    });
  }
}

const rect = (l: Locator) => l.evaluate((e) => {
  const r = e.getBoundingClientRect();
  return { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom };
});
async function expectTarget(l: Locator, what: string): Promise<void> {
  const r = await rect(l);
  expect(r.w, `${what} width`).toBeGreaterThanOrEqual(MIN - EPS);
  expect(r.h, `${what} height`).toBeGreaterThanOrEqual(MIN - EPS);
}
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
/** Elements (outside an open viewer) whose overflow-y scrolls and whose content is taller than their box. */
const verticalOwners = (page: Page) => page.evaluate(() =>
  [...document.querySelectorAll<HTMLElement>("body *")].filter((e) => {
    if (e.closest("dialog[open]")) return false;
    const oy = getComputedStyle(e).overflowY;
    return ["auto", "scroll", "overlay"].includes(oy) && e.scrollHeight > e.clientHeight + 1;
  }).map((e) => `${e.tagName.toLowerCase()}.${[...e.classList].join(".")}`));
/** "900" from the Fold fact ("900 px (viewport height, …)"). */
const foldPx = async (page: Page): Promise<string> => ((await page.locator('[data-fact="fold"]').textContent()) ?? "").match(/^(\d+) px/)?.[1] ?? "";

/** Opens the folded Metric tree panel and its first family. */
async function openMetricTree(page: Page): Promise<void> {
  const panel = page.locator("details[data-metric-tree]");
  if (!(await panel.evaluate((d) => (d as HTMLDetailsElement).open))) await panel.locator("> summary").click();
  if ((await page.locator("[data-family-toggle]").count()) === 0) return;
  await expect(page.locator(".mt-family[data-ready]").first()).toBeAttached();
  const toggle = page.locator("[data-family-toggle]").first();
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  await expect(page.locator("[data-family-region]:not([hidden])").first()).toBeVisible();
}

const viewer = (page: Page) => page.locator("dialog[data-viewer]");
/** Opens the viewer from "Open full screen" under the preview (the phone's and, since integration-fixes-2, the tablet's). */
async function openViewer(page: Page, _size: Size): Promise<Locator> {
  const opener = page.locator('[data-open-viewer="preview"]');
  await opener.click();
  await expect(viewer(page)).toHaveAttribute("open", "");
  const img = viewer(page).locator("img[data-viewer-shot]");
  await expect(img).toBeVisible();
  await img.evaluate((i: HTMLImageElement) => i.decode().catch(() => undefined));
  // The viewer opens on the owner's spring (motion.css): measure it as it lands, not mid-flight.
  await viewer(page).evaluate((d) => Promise.all(d.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => undefined))));
  return opener;
}

// ---------- phone (4.1) ----------

assertion("state-detail.phone.one-scroll-owner", ["phone"], async (page) => {
  const max = num("scroll_owners_max_phone");
  for (const ps of PAGE_STATES) {
    await open(page, pathOf(ps));
    await allLayersOn(page);
    const owners = await verticalOwners(page);
    const doc = await page.evaluate(() => document.scrollingElement!.scrollHeight > innerHeight + 1);
    expect(owners, `${ps}: no element scrolls vertically but the document`).toEqual([]);
    expect((doc ? 1 : 0) + owners.length, `${ps}: scroll owners`).toBeLessThanOrEqual(max);
  }
  // The two regions that scrolled on their own (80vh and 60vh) no longer do.
  await openLoaded(page);
  await allLayersOn(page);
  for (const sel of [".shot-col .shot-scroll", ".items-scroll"]) {
    const s = await page.locator(sel).first().evaluate((e) => ({ oy: getComputedStyle(e).overflowY, mh: getComputedStyle(e).maxHeight }));
    expect(s, sel).toEqual({ oy: "visible", mh: "none" });
  }
});

assertion("state-detail.phone.no-sideways", ["phone"], async (page) => {
  for (const ps of PAGE_STATES) {
    await open(page, pathOf(ps));
    if ((await page.locator("details[data-metric-tree]").count()) > 0) await openMetricTree(page);
    expect(await sideways(page), `${ps}: sideways scroll`).toBeLessThanOrEqual(ROUND);
  }
});

assertion("state-detail.phone.h1-compact", ["phone"], async (page) => {
  await openLoaded(page);
  const h1 = page.locator("h1[data-state-title]");
  const m = await h1.evaluate((h) => {
    const part = (sel: string) => {
      const e = h.querySelector(sel) as HTMLElement;
      const cs = getComputedStyle(e);
      const r = e.getBoundingClientRect();
      return {
        top: r.top, bottom: r.bottom, font: cs.fontFamily, size: parseFloat(cs.fontSize), lh: parseFloat(cs.lineHeight), transform: cs.textTransform,
        overflow: cs.textOverflow, clamp: cs.getPropertyValue("-webkit-line-clamp"), wrap: cs.overflowWrap, clipped: e.scrollWidth > e.clientWidth + 1,
      };
    };
    const root = parseFloat(getComputedStyle(document.documentElement).fontSize);
    return { root, title: part(".state-title-text"), route: part(".state-title-route"), h1Clipped: h.scrollHeight > h.clientHeight + 1 };
  });
  // The title first, in the display face at 1rem, mixed case, line height 1.25.
  expect(m.title.bottom, "the title sits above the route").toBeLessThanOrEqual(m.route.top + ROUND);
  expect(m.title.size).toBeCloseTo(m.root, 1);
  expect(m.title.lh).toBeCloseTo(m.root * 1.25, 1);
  expect(m.title.transform).toBe("none");
  // The route on its own line, mono 0.8rem, line height 1.25, wrapping anywhere.
  expect(m.route.font).toMatch(/mono/i);
  expect(m.route.size).toBeCloseTo(m.root * 0.8, 1);
  expect(m.route.lh).toBeCloseTo(m.root * 0.8 * 1.25, 1);
  expect(m.route.wrap).toBe("anywhere");
  // Neither is clamped or cut.
  for (const p of [m.title, m.route]) {
    expect(p.overflow).not.toBe("ellipsis");
    expect(["", "none"]).toContain(p.clamp);
    expect(p.clipped).toBe(false);
  }
  expect(m.h1Clipped).toBe(false);
  // One text in every layout: the accessible name keeps today's "route · “title”".
  await expect(h1).toHaveAccessibleName(/ · “/);
});

assertion("state-detail.phone.preview-fold-crop", ["phone"], async (page) => {
  await openLoaded(page);
  const fold = Number(await foldPx(page));
  const m = await page.evaluate(() => {
    const crop = document.querySelector(".shot-col .shot-crop") as HTMLElement;
    const img = document.querySelector("img[data-shot]") as HTMLImageElement;
    const region = document.querySelector(".shot-col .shot-scroll") as HTMLElement;
    return {
      cropped: crop.hasAttribute("data-cropped"), cropH: crop.getBoundingClientRect().height, cropW: crop.getBoundingClientRect().width,
      imgW: img.getBoundingClientRect().width, natW: img.naturalWidth,
      regionOy: getComputedStyle(region).overflowY, regionScrolls: region.scrollHeight > region.clientHeight + 1,
    };
  });
  expect(m.cropped, "the fixture's page is taller than its fold").toBe(true);
  expect(Math.abs(m.imgW - m.cropW), "fit width").toBeLessThanOrEqual(ROUND);
  expect(Math.abs(m.cropH - (m.cropW * fold) / m.natW), "cut at the fold (viewport.height)").toBeLessThanOrEqual(ROUND);
  expect(m.regionOy).toBe("visible");
  expect(m.regionScrolls, "not a scroll region").toBe(false);
});

assertion("state-detail.phone.fold-line-shown", ["phone"], async (page) => {
  await openLoaded(page);
  const edge = page.locator("[data-fold-edge]");
  await expect(edge).toBeVisible();
  await expect(edge).toHaveText(`fold · ${await foldPx(page)} px (viewport height)`);
  const e = await rect(edge);
  const c = await rect(page.locator(".shot-col .shot-crop"));
  expect(Math.abs(e.bottom - c.bottom), "the fold line is the preview's bottom edge").toBeLessThanOrEqual(2);
  expect(await edge.evaluate((el) => getComputedStyle(el).borderTopStyle)).toBe("dashed");
  const tag = await rect(edge.locator(".ov-fold-tag"));
  expect(tag.bottom, "the tag shows inside the preview").toBeLessThanOrEqual(c.bottom + ROUND);
  expect(tag.y).toBeGreaterThanOrEqual(c.y);
  // The line inside the frame is the tablet's and the desktop's; on the phone the edge alone shows.
  await expect(page.locator(".shot-col [data-fold]")).toBeHidden();
});

assertion("state-detail.phone.boxes-stay-buttons", ["phone"], async (page) => {
  await openLoaded(page);
  await allLayersOn(page);
  const boxes = page.locator(".shot-col .ov-box:visible");
  expect(await boxes.count(), "boxes drawn in the preview").toBeGreaterThan(0);
  const rows = await boxes.evaluateAll((els) => els.map((b) => ({
    tag: b.tagName, type: b.getAttribute("type"), name: b.getAttribute("aria-label"), item: b.getAttribute("data-item"),
    band: b.hasAttribute("data-band"),
    mirrored: document.querySelector(`[data-items-list] tr[data-item="${b.getAttribute("data-item")}"]`) !== null,
  })));
  for (const r of rows.filter((x) => !x.band)) {
    expect(r.tag, `${r.item}`).toBe("BUTTON");
    expect(r.type).toBe("button");
    expect(r.name, `${r.item} is named by its label`).toBeTruthy();
  }
  expect(rows.filter((r) => !r.mirrored).map((r) => r.item), "every box has its row in the items list").toEqual([]);
  // Reading order: the boxes' Tab order is top, then left.
  const tops = await page.locator(".shot-col .ov-layer[data-layer='controls'] button.ov-box:visible").evaluateAll((els) => els.map((b) => b.getBoundingClientRect().top));
  for (let i = 1; i < tops.length; i++) expect(tops[i]).toBeGreaterThanOrEqual(tops[i - 1] - ROUND);
});

assertion("state-detail.phone.open-full-screen", ["phone"], async (page) => {
  await openLoaded(page);
  const opener = page.locator('[data-open-viewer="preview"]');
  await expect(opener).toBeVisible();
  await expect(opener).toHaveAccessibleName("Open full screen");
  await expectTarget(opener, "Open full screen");
  // It follows the preview.
  expect((await rect(opener)).y).toBeGreaterThanOrEqual((await rect(page.locator(".shot-col .shot-crop"))).bottom - ROUND);
  await expect(page.locator(".ov-open")).toHaveCount(1);
  await openViewer(page, "phone");
});

assertion("state-detail.phone.viewer-modal", ["phone"], async (page) => {
  await openLoaded(page);
  const opener = await openViewer(page, "phone");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toHaveCount(1);
  await expect(dialog).toHaveAccessibleName(/screenshot of/);
  expect(await viewer(page).evaluate((d) => d.matches(":modal"))).toBe(true);
  expect(await viewer(page).evaluate((d) => d.contains(document.activeElement)), "focus moves into the viewer").toBe(true);
  const close = viewer(page).locator("[data-viewer-close]");
  await expect(close).toHaveAccessibleName("Close");
  await expectTarget(close, "Close");
  // Tab, forward past the last control and back past the first, never leaves it.
  const stops = await viewer(page).evaluate((d) => d.querySelectorAll("button:not([disabled]), [tabindex='0']").length);
  for (const key of ["Tab", "Shift+Tab"]) {
    for (let k = 0; k < stops + 2; k++) {
      await page.keyboard.press(key);
      expect(await viewer(page).evaluate((d) => d.contains(document.activeElement)), `${key} ${k + 1}`).toBe(true);
    }
  }
  await page.keyboard.press("Escape");
  await expect(viewer(page)).not.toHaveAttribute("open", "");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(opener).toBeFocused();
  // Close does the same.
  await openViewer(page, "phone");
  await close.click();
  await expect(viewer(page)).not.toHaveAttribute("open", "");
  await expect(opener).toBeFocused();
});

assertion("shell.phone.viewer-own-scroll", ["phone"], async (page) => {
  await openLoaded(page);
  await page.evaluate(() => window.scrollTo({ top: 200, behavior: "instant" }));
  const y = await page.evaluate(() => window.scrollY);
  await openViewer(page, "phone");
  const region = viewer(page).locator("[data-viewer-scroll]");
  const own = await region.evaluate((e) => ({ oy: getComputedStyle(e).overflowY, scrolls: e.scrollHeight > e.clientHeight }));
  expect(own, "the viewer is its own scroll owner").toEqual({ oy: "auto", scrolls: true });
  // The page behind does not scroll while it is open.
  const box = await rect(region);
  await page.mouse.move(box.x + box.w / 2, box.y + box.h / 2);
  await page.mouse.wheel(0, 600);
  await expect.poll(() => region.evaluate((e) => e.scrollTop)).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.scrollY)).toBe(y);
  await page.keyboard.press("End");
  expect(await page.evaluate(() => window.scrollY)).toBe(y);
  await page.keyboard.press("Escape");
  expect(await page.evaluate(() => window.scrollY)).toBe(y);
});

assertion("state-detail.phone.viewer-steps-boxes", ["phone"], async (page) => {
  await openLoaded(page);
  await allLayersOn(page);
  await openViewer(page, "phone");
  const v = viewer(page);
  // Real size: 100 % is pressed and the image is drawn at its natural width.
  await expect(v.getByRole("button", { name: "100 %", exact: true })).toHaveAttribute("aria-pressed", "true");
  expect(await v.locator("img[data-viewer-shot]").evaluate((i: HTMLImageElement) => Math.abs(i.getBoundingClientRect().width - i.naturalWidth))).toBeLessThanOrEqual(ROUND);
  // The browser's own pan and pinch: nothing on the region takes the touch.
  const touch = await v.locator("[data-viewer-scroll]").evaluate((e) => getComputedStyle(e).touchAction);
  expect(["auto", "manipulation"]).toContain(touch);
  const prev = v.getByRole("button", { name: "Previous box" });
  const next = v.getByRole("button", { name: "Next box" });
  await expectTarget(prev, "Previous box");
  await expectTarget(next, "Next box");
  // List order: the rows that carry a reference button, layer by layer.
  const order = await page.locator("[data-items-list] tr[data-item]:has(button.item-ref)").evaluateAll((rs) =>
    rs.map((r) => ({ key: r.getAttribute("data-item")!, tag: r.querySelector("button.item-ref")!.childNodes[0].textContent!.trim() })));
  expect(order.length).toBeGreaterThan(2);
  const region = v.locator("[data-viewer-scroll]");
  for (let k = 0; k < Math.min(order.length, 4); k++) {
    await next.click();
    const want = order[k];
    const box = v.locator(`.ov-box[data-item="${want.key}"]`).first();
    await expect(box).toHaveAttribute("aria-current", "true");
    await expect(v.locator("[data-viewer-count]")).toContainText(want.tag);
    await expect(v.locator("[data-viewer-count]")).toContainText(`of ${order.length}`);
    const b = await rect(box);
    const r = await rect(region);
    expect(b.bottom, `${want.tag} in view`).toBeGreaterThanOrEqual(r.y - ROUND);
    expect(b.y, `${want.tag} in view`).toBeLessThanOrEqual(r.bottom + ROUND);
  }
  await prev.click();
  await expect(v.locator(`.ov-box[data-item="${order[Math.min(order.length, 4) - 2].key}"]`).first()).toHaveAttribute("aria-current", "true");
  // With no motion: no smooth scroll on the region, the dialog or the page.
  for (const sel of ["[data-viewer-scroll]", "dialog[data-viewer]"]) {
    expect(await page.locator(sel).evaluate((e) => getComputedStyle(e).scrollBehavior), sel).toBe("auto");
  }
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior)).toBe("auto");
});

assertion("state-detail.phone.zoom-in-viewer", ["phone"], async (page) => {
  await openLoaded(page);
  for (const name of ["Fit width", "100 %", "Jump to fold"]) await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
  // The toolbar keeps the layer checkboxes and the legends.
  await expect(page.locator(".shot-col .ov-toolbar [data-layer-toggle]").first()).toBeVisible();
  await expect(page.locator(".shot-col .ov-toolbar [data-legend]").first()).toBeVisible();
  await openViewer(page, "phone");
  const v = viewer(page);
  for (const name of ["Fit width", "100 %", "Jump to fold"]) await expect(v.getByRole("button", { name, exact: true })).toBeVisible();
  await v.getByRole("button", { name: "Fit width", exact: true }).click();
  const fit = await v.locator("img[data-viewer-shot]").evaluate((i) => i.getBoundingClientRect().width);
  const regionW = await v.locator("[data-viewer-scroll]").evaluate((e) => e.clientWidth);
  expect(fit).toBeLessThanOrEqual(regionW + ROUND);
  await v.getByRole("button", { name: "100 %", exact: true }).click();
  await v.getByRole("button", { name: "Jump to fold", exact: true }).click();
  const f = await rect(v.locator("[data-viewer-fold]"));
  const r = await rect(v.locator("[data-viewer-scroll]"));
  expect(f.y).toBeGreaterThanOrEqual(r.y - ROUND);
  expect(f.y).toBeLessThanOrEqual(r.bottom + ROUND);
});

assertion("state-detail.phone.row-below-fold-opens-viewer", ["phone"], async (page) => {
  await openLoaded(page, BELOW_FOLD_PATH);
  await allLayersOn(page);
  const below = await page.locator(".shot-col button.ov-box[data-below-crop]").first().getAttribute("data-item");
  expect(below, "the fixture has a control below the fold").toBeTruthy();
  const ref = page.locator(`[data-items-list] tr[data-item="${below}"] button.item-ref`).first();
  await ref.click();
  await expect(viewer(page)).toHaveAttribute("open", "");
  const box = viewer(page).locator(`.ov-box[data-item="${below}"]`).first();
  await expect(box).toHaveAttribute("aria-current", "true");
  await expect(box).toBeFocused();
  const b = await rect(box);
  const r = await rect(viewer(page).locator("[data-viewer-scroll]"));
  expect(b.bottom).toBeGreaterThanOrEqual(r.y - ROUND);
  expect(b.y).toBeLessThanOrEqual(r.bottom + ROUND);
  await page.keyboard.press("Escape");
  await expect(ref).toBeFocused();
  await expect(page.locator(`[data-items-list] tr[data-item="${below}"]`).first()).toHaveAttribute("aria-current", "true");
  // A row whose box is inside the preview selects it there, as today.
  const inside = await page.locator(".shot-col button.ov-box:not([data-below-crop])").first().getAttribute("data-item");
  await page.locator(`[data-items-list] tr[data-item="${inside}"] button.item-ref`).first().click();
  await expect(viewer(page)).not.toHaveAttribute("open", "");
  await expect(page.locator(`.shot-col .ov-box[data-item="${inside}"]`).first()).toBeFocused();
  await expect(page.locator(`.shot-col .ov-box[data-item="${inside}"]`).first()).toHaveAttribute("aria-current", "true");
});

assertion("state-detail.phone.items-two-line", ["phone"], async (page) => {
  await openLoaded(page);
  await allLayersOn(page);
  // The items list follows the preview in the page (today's DOM order, the addendum's region order).
  expect((await rect(page.locator("[data-items-list]"))).y).toBeGreaterThanOrEqual((await rect(page.locator(".shot-col"))).bottom - ROUND);
  const rows = page.locator("[data-items-list] tbody tr:has(button.item-ref)");
  expect(await rows.count()).toBeGreaterThan(0);
  for (const row of (await rows.all()).slice(0, 6)) {
    await expectTarget(row.locator("button.item-ref"), "item reference button");
    const m = await row.evaluate((tr) => {
      const r = (i: number) => (tr.children[i] as HTMLElement).getBoundingClientRect();
      return { kind: r(1), item: r(2), where: r(3), w: tr.scrollWidth - tr.clientWidth };
    });
    expect(Math.abs(m.kind.top - m.where.top), "kind and where share line 1").toBeLessThanOrEqual(ROUND);
    expect(m.item.top, "the item is on line 2").toBeGreaterThanOrEqual(m.kind.bottom - ROUND);
    expect(m.w, "the row wraps, never scrolls").toBeLessThanOrEqual(ROUND);
  }
  // Every value keeps its column name: the table and its header row stay in the accessibility tree.
  const table = page.locator("[data-items-list] table").first();
  await expect(table.getByRole("columnheader")).not.toHaveCount(0);
  await expect(table.getByRole("cell").first()).toBeAttached();
});

assertion("state-detail.phone.leaves-two-line", ["phone"], async (page) => {
  await openLoaded(page);
  await openMetricTree(page);
  const table = page.locator("[data-family-region]:not([hidden]) .mt-table").first();
  const fit = await table.evaluate((t) => ({ sw: t.scrollWidth, cw: t.clientWidth }));
  expect(fit.sw, ".mt-table does not overflow").toBeLessThanOrEqual(fit.cw + 1);
  const rows = await table.locator("tbody tr").evaluateAll((trs) => trs.map((tr) => {
    const at = (sel: string) => (tr.querySelector(sel) as HTMLElement).getBoundingClientRect();
    return { name: at("th"), raw: at('[data-col="raw"]'), scope: at('[data-col="scope"]'), anchor: at('[data-col="anchor"]'), score: at('[data-col="score"]') };
  }));
  expect(rows.length).toBeGreaterThan(0);
  for (const r of rows) {
    expect(Math.abs(r.name.top - r.raw.top), "name and raw value on line 1").toBeLessThanOrEqual(ROUND);
    expect(Math.abs(r.raw.top - r.scope.top), "the scope tag on line 1").toBeLessThanOrEqual(ROUND);
    expect(r.anchor.top, "the anchor on line 2").toBeGreaterThanOrEqual(Math.max(r.name.bottom, r.raw.bottom, r.scope.bottom) - ROUND);
    expect(Math.abs(r.anchor.top - r.score.top), "anchor and score share line 2").toBeLessThanOrEqual(ROUND);
  }
  // The header size is 0.75rem, and no text in the panel is under text_min_rem.
  const head = await table.locator('th[scope="col"]').first().evaluate((th) => parseFloat(getComputedStyle(th).fontSize) / parseFloat(getComputedStyle(document.documentElement).fontSize));
  expect(head).toBeCloseTo(0.75, 3);
  const smallest = await page.locator("details[data-metric-tree]").evaluate((p) => {
    const root = parseFloat(getComputedStyle(document.documentElement).fontSize);
    let min = Infinity;
    for (const e of p.querySelectorAll<HTMLElement>("*")) {
      if ([...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim() !== "")) min = Math.min(min, parseFloat(getComputedStyle(e).fontSize) / root);
    }
    return min;
  });
  expect(smallest).toBeGreaterThanOrEqual(TEXT_MIN_REM - 1e-6);
  // Every value keeps its column name for assistive technology: the header row and cells stay in the tree.
  await expect(table.getByRole("columnheader")).not.toHaveCount(0);
  await expect(table.getByRole("rowheader").first()).toBeAttached();
  await expect(table.getByRole("cell").first()).toBeAttached();
  // The phone tree of an open family.
  await expect(page.locator(".mt-family").first()).toMatchAriaSnapshot(`
    - heading:
      - button [expanded]
    - table:
      - rowgroup:
        - row:
          - columnheader "Leaf"
          - columnheader "Raw"
          - columnheader "Scope"
    `);
});

assertion("state-detail.phone.skip-to-items", ["phone"], async (page) => {
  await openLoaded(page);
  const skip = page.getByRole("link", { name: "Skip to items list" });
  expect(await skip.evaluate((a) => (a.compareDocumentPosition(document.querySelector(".shot-col .shot-scroll")!) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0)).toBe(true);
  await skip.focus();
  await expect(skip).toBeVisible();
  await page.keyboard.press("Enter");
  await expect.poll(() => page.evaluate(() => document.activeElement?.hasAttribute("data-items-list") ?? false)).toBe(true);
});

assertion("state-detail.phone.viewer-aria-snapshot", ["phone"], async (page) => {
  await openLoaded(page);
  await openViewer(page, "phone");
  await expect(viewer(page)).toMatchAriaSnapshot(`
    - dialog:
      - heading [level=2]
      - button "Close"
      - group "Zoom":
        - button "Fit width"
        - button "100 %" [pressed]
        - button "Jump to fold"
      - group "Boxes":
        - button "Previous box"
        - button "Next box"
      - region:
        - img
    `);
});

// Page states, phone (4.1's table).

assertion("state-detail.phone.state-loaded", ["phone"], async (page) => {
  await openLoaded(page);
  await expect(page.locator(".state-detail")).toBeVisible();
  await expect(page.locator(".shot-col .shot-crop[data-cropped]")).toBeVisible();
  await expect(page.locator("[data-items-list]")).toBeVisible();
});

assertion("state-detail.phone.state-not-measured", ["phone"], async (page) => {
  await open(page, pathOf("not-measured"));
  await openMetricTree(page);
  const measure = page.getByRole("button", { name: "Measure this snapshot" });
  await expect(measure).toBeVisible();
  await expectTarget(measure, "Measure this snapshot");
  await expect(page.locator("[data-not-measured]")).toContainText("Not measured yet.");
  expect(await sideways(page)).toBeLessThanOrEqual(ROUND);
});

assertion("state-detail.phone.state-stale", ["phone"], async (page) => {
  await open(page, pathOf("stale"));
  await openMetricTree(page);
  await expect(page.locator("[data-stale]")).toBeVisible();
  expect(await sideways(page), "leaves as two-line rows: the page is the screen's width").toBeLessThanOrEqual(ROUND);
});

assertion("state-detail.phone.state-error", ["phone"], async (page) => {
  await open(page, pathOf("error"));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Could not read this snapshot");
  for (const name of ["Retry", "Back to Sets"]) await expectTarget(page.getByRole("link", { name, exact: true }), name);
  expect(await sideways(page)).toBeLessThanOrEqual(ROUND);
});

assertion("state-detail.phone.state-no-screenshot", ["phone"], async (page) => {
  await open(page, noScreenshotPath());
  const ph = page.locator("[data-no-screenshot]");
  await expect(ph).toHaveText("No screenshot for this state.");
  const r = await rect(ph);
  expect(Math.abs(r.w / r.h - 16 / 9), "a 16:9 box in the preview's place").toBeLessThan(0.02);
  await expect(page.getByRole("button", { name: "Open full screen" })).toHaveCount(0);
  await expect(page.locator("[data-items-list] tbody tr").first()).toBeVisible();
  expect(await sideways(page)).toBeLessThanOrEqual(ROUND);
});

assertion("state-detail.phone.state-partial", ["phone"], async (page) => {
  // Coverage is a label in the status row, after the h1; it is unchanged, above the primary content.
  await openLoaded(page);
  const label = page.locator(".title-row > :nth-child(2)");
  await expect(label).toBeVisible();
  await expect(label).toHaveText(/complete|partial|unexplored/);
  expect((await rect(label)).y).toBeLessThan((await rect(page.locator(".state-detail"))).y);
});

// ---------- tablet (4.2) ----------
// integration-fixes-2 (owner call): at the tablet the screenshot is the phone's preview, cut at the fold, with
// "Open full screen" under it and the zoom buttons in the viewer, so the page is the only vertical scroll owner
// and a drag on the screenshot moves the page (addendum 2.2 and AC1 win over 4.2's 80vh region). The items
// list keeps its five columns and loses its 60vh scroll.

assertion("state-detail.tablet.single-column", ["tablet"], async (page) => {
  await openLoaded(page);
  const shot = await rect(page.locator(".shot-col"));
  const side = await rect(page.locator(".side-col"));
  expect(Math.abs(shot.x - side.x), "one column").toBeLessThanOrEqual(ROUND);
  expect(side.y).toBeGreaterThanOrEqual(shot.bottom - ROUND);
  await allLayersOn(page);
  expect(await verticalOwners(page), "no element scrolls vertically but the document").toEqual([]);
  const region = await page.locator(".shot-col .shot-scroll").evaluate((e) => ({ oy: getComputedStyle(e).overflowY, mh: getComputedStyle(e).maxHeight }));
  expect(region, "the screenshot is not a scroll region").toEqual({ oy: "visible", mh: "none" });
  const items = await page.locator(".items-scroll").first().evaluate((e) => getComputedStyle(e).maxHeight);
  expect(items, "the items list has no inner vertical scroll").toBe("none");
});

assertion("state-detail.tablet.preview-fold-crop", ["tablet"], async (page) => {
  await openLoaded(page);
  const fold = Number(await foldPx(page));
  const m = await page.evaluate(() => {
    const crop = document.querySelector(".shot-col .shot-crop") as HTMLElement;
    const img = document.querySelector("img[data-shot]") as HTMLImageElement;
    return { cropped: crop.hasAttribute("data-cropped"), cropH: crop.getBoundingClientRect().height, cropW: crop.getBoundingClientRect().width, imgW: img.getBoundingClientRect().width, natW: img.naturalWidth };
  });
  expect(m.cropped).toBe(true);
  expect(Math.abs(m.imgW - m.cropW), "fit width").toBeLessThanOrEqual(ROUND);
  expect(Math.abs(m.cropH - (m.cropW * fold) / m.natW), "cut at the fold (viewport.height)").toBeLessThanOrEqual(ROUND);
});

assertion("state-detail.tablet.viewer-available", ["tablet"], async (page) => {
  await openLoaded(page);
  // Zoom moved into the viewer, as on the phone; the one opener follows the preview.
  for (const name of ["Fit width", "100 %", "Jump to fold"]) await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
  const opener = page.locator('[data-open-viewer="preview"]');
  await expect(opener).toBeVisible();
  await expect(page.locator(".ov-open")).toHaveCount(1);
  expect((await rect(opener)).y).toBeGreaterThanOrEqual((await rect(page.locator(".shot-col .shot-crop"))).bottom - ROUND);
  await openViewer(page, "tablet");
  expect(await viewer(page).evaluate((d) => d.matches(":modal"))).toBe(true);
  await expectTarget(viewer(page).locator("[data-viewer-close]"), "Close");
  for (const name of ["Fit width", "100 %", "Jump to fold"]) await expect(viewer(page).getByRole("button", { name, exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(opener).toBeFocused();
});

assertion("state-detail.tablet.row-below-fold-opens-viewer", ["tablet"], async (page) => {
  await openLoaded(page, BELOW_FOLD_PATH);
  await allLayersOn(page);
  const below = await page.locator(".shot-col button.ov-box[data-below-crop]").first().getAttribute("data-item");
  expect(below, "the fixture has a control below the fold").toBeTruthy();
  const ref = page.locator(`[data-items-list] tr[data-item="${below}"] button.item-ref`).first();
  await ref.click();
  await expect(viewer(page)).toHaveAttribute("open", "");
  await expect(viewer(page).locator(`.ov-box[data-item="${below}"]`).first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(ref).toBeFocused();
});

assertion("state-detail.tablet.no-sideways", ["tablet"], async (page) => {
  for (const ps of PAGE_STATES) {
    await open(page, pathOf(ps));
    expect(await sideways(page), `${ps}: sideways scroll`).toBeLessThanOrEqual(ROUND);
  }
});

assertion("state-detail.tablet.targets-44", ["tablet"], async (page) => {
  await openLoaded(page);
  await allLayersOn(page);
  for (const b of await page.locator(".shot-col .ov-toolbar button:visible").all()) await expectTarget(b, `toolbar ${await b.textContent()}`);
  for (const b of (await page.locator("[data-items-list] button.item-ref:visible").all()).slice(0, 8)) await expectTarget(b, "item reference button");
  for (const a of await page.locator('[data-slot="viewport-switcher"] a:visible').all()) expect((await rect(a)).h, "switcher link").toBeGreaterThanOrEqual(MIN - EPS);
});

assertion("state-detail.tablet.fold-line", ["tablet"], async (page) => {
  await openLoaded(page);
  // The fold is the preview's bottom edge, as on the phone; the line inside the frame is the desktop's.
  const edge = page.locator("[data-fold-edge]");
  await expect(edge).toBeVisible();
  await expect(edge).toHaveText(`fold · ${await foldPx(page)} px (viewport height)`);
  const e = await rect(edge);
  const c = await rect(page.locator(".shot-col .shot-crop"));
  expect(Math.abs(e.bottom - c.bottom), "the fold line is the preview's bottom edge").toBeLessThanOrEqual(2);
  await expect(page.locator(".shot-col [data-fold]")).toBeHidden();
});

assertion("state-detail.tablet.page-states", ["tablet"], async (page) => {
  for (const ps of PAGE_STATES) {
    await open(page, pathOf(ps));
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    if (ps !== "error") await expect(page.locator(".state-detail")).toBeVisible();
    expect(await sideways(page), ps).toBeLessThanOrEqual(ROUND);
  }
});
