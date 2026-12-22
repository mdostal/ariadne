// Flow detail's named assertions (story mobile-flow-detail; mobile addendum section 7, the `flow-detail.*`
// names of its assertion index) at `phone` and `tablet`, against a sandbox look instance seeded with the
// worst-case set. Run it through playwright.sandbox.config.ts (see its header). One test per name and size,
// titled "<name> at <size>" and tagged @<size>, so each is listed only in its own project. Every threshold is
// read from C9 (scenarios/ui-quality/thresholds.yaml) or the C15 sizes through inputs.ts; page paths come from
// the seed index.
//
// Pages: the worst-case set's four page states (C1 page_states: loaded "Create a report", partial, stale,
// not-found), and from the seed's default set (the flows fixture, sets.default in the seed index) the wizard
// flow (publish-campaign: engine B, a blocked last step) and the joined flow (invite-accept: two segments, a
// seam, and a last step whose state is in another crawl set, so it has no screenshot). No capture holds a
// seam or a missing screenshot (addendum 7), so those assertions read the joined flow.
//
// The crop window (flow-detail.phone.crop-window) is computed here from the addendum's formula, from the
// pressed control's box and the screenshot's size that the thumbnail carries (data-box, data-page, checked
// against the image's own size), never from the component's own numbers.
import fs from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { readSandboxState, seedIndexPath } from "../sandbox-state";
import { loadBrowserInputs, thresholdValue } from "./inputs";

const state = readSandboxState();
const inputs = loadBrowserInputs(seedIndexPath(state));
const num = (name: string) => thresholdValue(inputs.thresholds, name) as number;
/** One CSS px: the addendum's tolerance for the crop's offset and scale. */
const PX = 1;
const EPS = 1 / 64;

type Size = "phone" | "tablet";

/** The path of a flow-detail page state of the worst-case set (C1, C16). */
function pathOf(pageState = "loaded"): string {
  const v = inputs.views.find((x) => x.id === "flow-detail");
  const ps = v?.page_states?.find((p) => p.name === pageState);
  if (!ps) throw new Error(`the seed index has no flow-detail.${pageState}`);
  return ps.path;
}
const PAGE_STATES = ["loaded", "partial", "stale", "not-found"] as const;

/** The flows fixture's set (the seed's default flow-detail.loaded), for the wizard and the joined flow. */
const FLW_SET = (() => {
  const index = JSON.parse(fs.readFileSync(seedIndexPath(state), "utf8")) as { sets: Record<string, Record<string, { params: Record<string, string> }>> };
  const id = index.sets.default?.["flow-detail.loaded"]?.params.setId;
  if (!id) throw new Error("the seed index has no default flow-detail.loaded");
  return id;
})();
const WIZARD = `/sets/${encodeURIComponent(FLW_SET)}/flows/publish-campaign`;
const JOINED = `/sets/${encodeURIComponent(FLW_SET)}/flows/invite-accept`;
const SEAM_WORDS = "role switch: declared seam, not crawled";

/** Loads a page and waits for it to settle and hydrate (every thumbnail marks itself ready). */
async function open(page: Page, p: string): Promise<void> {
  const res = await page.goto(p, { waitUntil: "load", timeout: 90_000 });
  expect(res?.status(), p).toBe(200);
  await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  for (const t of await page.locator(".ov-thumb").all()) await expect(t).toHaveAttribute("data-ready", "");
}

/** One test per size; the body runs only in the project of that size. */
function assertion(name: string, sizes: readonly Size[], body: (page: Page, size: Size) => Promise<void>): void {
  for (const size of sizes) {
    test(`${name} at ${size}`, { tag: `@${size}` }, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== size, `${size} runs in the ${size} project`);
      await body(page, size);
    });
  }
}

const cards = (page: Page): Locator => page.locator("table.flow-steps tbody tr[data-step]");
const card = (page: Page, n: number): Locator => page.locator(`table.flow-steps tbody tr[data-step="${n}"]`);
const box = async (l: Locator) => {
  const b = await l.boundingBox();
  expect(b, "laid out").not.toBeNull();
  return b!;
};
const noSideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const openViewOptions = (page: Page) => page.locator("details.view-options > summary").click();
/** Document-order y of the first match of each selector, at scroll 0. */
const tops = (page: Page, sels: string[]) =>
  page.evaluate((list) => list.map((s) => {
    const e = document.querySelector(s);
    return e && e.getClientRects().length > 0 ? e.getBoundingClientRect().top + window.scrollY : null;
  }), sels);

/** The crop window of mobile addendum 7.1, in page px: cw = min(W, max(480, 4w)), ch = min(H, cw × 9/16), centred on the box, then moved inside the page. */
function cropWindow(b: { x: number; y: number; w: number; h: number } | null, W: number, H: number) {
  const cw = Math.min(W, Math.max(480, 4 * (b?.w ?? 0)));
  const ch = Math.min(H, (cw * 9) / 16);
  const into = (v: number, room: number) => Math.min(Math.max(v, 0), Math.max(room, 0));
  return { x: b ? into(b.x + b.w / 2 - cw / 2, W - cw) : 0, y: b ? into(b.y + b.h / 2 - ch / 2, H - ch) : 0, cw, ch };
}
const nums = (s: string | null) => (s ?? "").split(" ").filter(Boolean).map(Number);

// ---------- phone (390x844): 7.1 ----------

assertion("flow-detail.phone.one-dom", ["phone", "tablet"], async (page) => {
  // The served HTML holds one steps table and each step once; the phone layout restyles that table.
  const res = await page.request.get(pathOf());
  expect(res.status()).toBe(200);
  const html = await res.text();
  expect(html.match(/<table\b/g)?.length, "one table").toBe(1);
  const steps = [...html.matchAll(/<tr[^>]* data-step="(\d+)"/g)].map((m) => m[1]);
  expect(steps.length).toBeGreaterThan(1);
  expect(new Set(steps).size, "each step renders once").toBe(steps.length);
  expect(html.match(/<img[^>]* data-thumb/g)?.length ?? 0, "one thumbnail image per step at most").toBeLessThanOrEqual(steps.length);
  await open(page, pathOf());
  await expect(page.locator("table.flow-steps.card-table")).toHaveCount(1);
  expect(await cards(page).count()).toBe(steps.length);
  // The step number stays the row header.
  for (const row of await cards(page).all()) await expect(row.locator(":scope > th[scope='row'].step-n")).toHaveCount(1);
});

assertion("flow-detail.phone.step-card-order", ["phone"], async (page) => {
  await open(page, WIZARD);
  const n = await cards(page).count();
  expect(n).toBeGreaterThan(1);
  let prevBottom = -Infinity;
  for (let i = 1; i <= n; i++) {
    const row = card(page, i);
    await expect(row).toHaveCSS("display", "flex");
    const r = await box(row);
    expect(r.y, `card ${i} follows card ${i - 1}`).toBeGreaterThanOrEqual(prevBottom - EPS);
    prevBottom = r.y + r.height;
    // The number and the action in words come first, on the card's first line; everything else is below them.
    const num_ = await box(row.locator(".step-n"));
    const action = await box(row.locator(".step-action"));
    await expect(row.locator(".step-n")).toHaveText(`Step ${i}`, { useInnerText: true, ignoreCase: true });
    expect(Math.abs(num_.y - action.y), "number and action share the first line").toBeLessThanOrEqual(PX);
    expect(num_.x).toBeLessThan(action.x);
    const firstBottom = Math.max(num_.y + num_.height, action.y + action.height);
    for (const sel of [".step-from", ".step-ops[data-engine='A']", ".step-subtotal[data-engine='A']"]) {
      expect((await box(row.locator(sel))).y, `${sel} below the number and the action`).toBeGreaterThanOrEqual(firstBottom - EPS);
    }
    await expect(row.locator("[data-action]")).not.toHaveText("");
  }
});

assertion("flow-detail.phone.crop-16-9", ["phone"], async (page) => {
  // At the phone size, and at the narrowest width the phone layout covers (C15 reflow; shell.phone.reflow-grids).
  for (const width of [inputs.sizes.phone.width, inputs.sizes.reflow.width]) {
    await page.setViewportSize({ width, height: inputs.sizes.phone.height });
    await open(page, pathOf());
    const thumbs = page.locator(".flow-steps .ov-thumb");
    expect(await thumbs.count()).toBeGreaterThan(0);
    for (const t of await thumbs.all()) {
      const b = await box(t);
      expect(Math.abs(b.height - (b.width * 9) / 16), `16:9 at ${width}`).toBeLessThanOrEqual(PX);
      // Full card width: the thumbnail fills its cell, which spans the card's content box.
      const cell = await box(t.locator("xpath=ancestor::td[1]"));
      expect(Math.abs(b.width - cell.width), `the card's width at ${width}`).toBeLessThanOrEqual(PX);
      const row = await box(t.locator("xpath=ancestor::tr[1]"));
      expect(b.width).toBeGreaterThan(row.width * 0.8);
    }
    expect(await noSideways(page), `no sideways scroll at ${width}`).toBeLessThanOrEqual(1);
  }
});

assertion("flow-detail.phone.crop-window", ["phone"], async (page) => {
  // The formula's worked examples (addendum 7.1), then the rendered thumbnails.
  expect(cropWindow({ x: 0, y: 0, w: 120, h: 20 }, 1440, 3000).cw).toBe(480);
  expect(cropWindow({ x: 0, y: 0, w: 200, h: 20 }, 1440, 3000).cw).toBe(800);
  expect(cropWindow({ x: 0, y: 0, w: 120, h: 20 }, 390, 3000).cw).toBe(390);
  for (const p of [pathOf(), WIZARD]) {
    await open(page, p);
    const thumbs = await page.locator(".flow-steps .ov-thumb").all();
    expect(thumbs.length).toBeGreaterThan(0);
    for (const t of thumbs) {
      const img = t.locator("img[data-thumb]");
      await img.scrollIntoViewIfNeeded();
      await expect.poll(() => img.evaluate((e: HTMLImageElement) => e.complete && e.naturalWidth > 0), { timeout: 30_000 }).toBe(true);
      const [W, H] = nums(await t.getAttribute("data-page"));
      // The page size the thumbnail carries is the image's own.
      const natural = await img.evaluate((e: HTMLImageElement) => [e.naturalWidth, e.naturalHeight]);
      expect(Math.abs(natural[0] / natural[1] - W / H), "data-page is the image's size").toBeLessThan(0.01);
      const bx = nums(await t.getAttribute("data-box"));
      const win = cropWindow(bx.length === 4 ? { x: bx[0], y: bx[1], w: bx[2], h: bx[3] } : null, W, H);
      const tb = await box(t);
      const scale = tb.width / win.cw;
      // The image shows the window: its view box insets, as fractions of the image (object-view-box).
      const insets = await img.evaluate((e) => getComputedStyle(e).getPropertyValue("object-view-box"));
      const m = insets.match(/^inset\(([-\d.]+)%(?: ([-\d.]+)%)?(?: ([-\d.]+)%)?(?: ([-\d.]+)%)?\)$/);
      expect(m, `object-view-box "${insets}"`).not.toBeNull();
      const [top, right = top, bottom = top, left = right] = m!.slice(1).map((v) => (v === undefined ? undefined : Number(v))) as number[];
      // Each inset to within 1 px of the thumbnail (an inset of f% of W is f/100 × W × scale px on screen).
      expect(Math.abs((left / 100) * W - win.x) * scale, "left edge").toBeLessThanOrEqual(PX);
      expect(Math.abs((top / 100) * H - win.y) * scale, "top edge").toBeLessThanOrEqual(PX);
      expect(Math.abs((W - (right / 100) * W - (left / 100) * W) - win.cw) * scale, "window width").toBeLessThanOrEqual(PX);
      expect(Math.abs((H - (bottom / 100) * H - (top / 100) * H) - win.ch) * scale, "window height").toBeLessThanOrEqual(PX);
      await expect(img).toHaveCSS("object-fit", "contain");
      expect(await img.evaluate((e) => getComputedStyle(e).objectPosition)).toMatch(/^0(?:%|px) 0(?:%|px)$/);
      // The outline sits on the control: its offset and size are the box's, moved and scaled by the window.
      if (bx.length === 4) {
        const o = await box(t.locator(".ov-box").first());
        expect(Math.abs(o.x - tb.x - (Math.max(bx[0], 0) - win.x) * scale), "outline left").toBeLessThanOrEqual(PX);
        expect(Math.abs(o.y - tb.y - (Math.max(bx[1], 0) - win.y) * scale), "outline top").toBeLessThanOrEqual(PX);
        if (bx[2] * scale > 4) expect(Math.abs(o.width - bx[2] * scale), "outline width").toBeLessThanOrEqual(PX);
      }
    }
  }
});

assertion("flow-detail.phone.crop-static", ["phone"], async (page) => {
  const html = await (await page.request.get(pathOf())).text();
  const imgs = [...html.matchAll(/<img\b[^>]*\bdata-thumb\b[^>]*>/g)].map((m) => m[0]);
  expect(imgs.length).toBeGreaterThan(0);
  for (const tag of imgs) {
    expect(tag, "lazy").toMatch(/\bloading="lazy"/);
    // The same image URL as State detail's: no added parameter, no server crop.
    expect(tag).toMatch(/\bsrc="\/api\/screenshot\/[^"/?#]+\/[^"/?#]+"/);
    expect(tag, "no style attribute in the server markup").not.toMatch(/\bstyle=/);
  }
  expect(html, "no scroll region per step").not.toContain("shot-scroll");
  await open(page, pathOf());
  const thumbs = page.locator(".flow-steps .ov-thumb");
  for (const t of await thumbs.all()) {
    await expect(t).toHaveCSS("aspect-ratio", "16 / 9");
    // Nothing in a thumbnail scrolls or takes focus.
    const inside = await t.evaluate((e) => [e, ...e.querySelectorAll("*")].map((x) => {
      const c = getComputedStyle(x);
      return { scroll: /auto|scroll/.test(c.overflowY) || /auto|scroll/.test(c.overflowX), tab: (x as HTMLElement).tabIndex >= 0 && x.matches("a[href], button, [tabindex]") };
    }));
    expect(inside.filter((x) => x.scroll), "no scroll region").toEqual([]);
    expect(inside.filter((x) => x.tab), "no focus stop").toEqual([]);
  }
});

assertion("flow-detail.phone.thumb-links-state", ["phone"], async (page) => {
  await open(page, WIZARD);
  for (const row of await cards(page).all()) {
    const thumb = row.locator("a.ov-thumb");
    const named = row.locator("a[data-state-link]");
    await expect(thumb).toHaveCount(1);
    await expect(named).toHaveCount(1);
    const href = await named.getAttribute("href");
    expect(href).toMatch(/^\/snapshots\/[^/]+\/states\/[^/?#]+/);
    await expect(thumb).toHaveAttribute("href", href!);
    await expect(thumb).toHaveAttribute("tabindex", "-1");
    await expect(thumb).toHaveAttribute("aria-hidden", "true");
    // No button inside a link: the pressed control is an outline.
    await expect(thumb.locator("button")).toHaveCount(0);
    await expect(thumb.locator(".ov-box")).toHaveCount(1);
    expect(await thumb.locator(".ov-box").evaluate((e) => e.tagName)).toBe("SPAN");
    // One named link to State detail per card.
    // One named link to State detail per card (getByRole leaves out the aria-hidden thumbnail).
    const links = await Promise.all((await row.getByRole("link").all()).map((l) => l.getAttribute("href")));
    expect(links.filter((h) => h?.startsWith("/snapshots/"))).toEqual([href]);
  }
  // Activating the thumbnail opens State detail of the from-state.
  const first = card(page, 1);
  const href = await first.locator("a[data-state-link]").getAttribute("href");
  await Promise.all([page.waitForURL((u) => `${u.pathname}${u.search}` === href), first.locator("a.ov-thumb").click()]);
  await expect(page.locator(".state-detail")).toHaveCount(1);
});

assertion("flow-detail.phone.thumb-placeholder", ["phone"], async (page) => {
  await open(page, JOINED);
  const missing = page.locator(".flow-steps [data-no-screenshot]");
  await expect(missing).toHaveCount(1);
  await expect(missing).toHaveText(/^No screenshot/);
  const thumb = await box(page.locator(".flow-steps .ov-thumb").first());
  const b = await box(missing);
  expect(Math.abs(b.width - thumb.width), "the crop's width").toBeLessThanOrEqual(PX);
  expect(Math.abs(b.height - thumb.height), "the crop's height").toBeLessThanOrEqual(PX);
  await expect(missing).toHaveCSS("border-top-style", "dashed");
  await expect(missing).toHaveCSS("border-top-width", "1px");
  await expect(missing).toHaveCSS("text-align", "center");
  expect(await missing.evaluate((e) => e.closest("a") === null), "not a link").toBe(true);
  // The from-state text stays below it.
  const row = missing.locator("xpath=ancestor::tr[1]");
  expect((await box(row.locator(".step-state"))).y).toBeGreaterThanOrEqual(b.y + b.height - EPS);
});

assertion("flow-detail.phone.operators-below", ["phone"], async (page) => {
  await open(page, WIZARD);
  for (const row of await cards(page).all()) {
    const order = [".step-from", ".step-ops[data-engine='A']", ".step-subtotal[data-engine='A']", ".step-ops[data-engine='B']", ".step-subtotal[data-engine='B']"];
    let prev = await box(row.locator(".step-action"));
    for (const sel of order) {
      const b = await box(row.locator(sel));
      expect(b.y, `${sel} below the cell before it`).toBeGreaterThanOrEqual(prev.y + prev.height - EPS);
      prev = b;
    }
    // Each prefixed with its engine; every seconds figure keeps its relative/predicted label.
    await expect(row.locator(".step-ops[data-engine='A'] > .card-label")).toHaveText(/^A operators/);
    await expect(row.locator(".step-subtotal[data-engine='A'] > .card-label")).toHaveText("A subtotal");
    await expect(row.locator(".step-ops[data-engine='B'] > .card-label")).toHaveText(/^B operators/);
    await expect(row.locator(".step-subtotal[data-engine='B'] > .card-label")).toHaveText("B subtotal");
    for (const l of await row.locator(".seconds-label").allInnerTexts()) expect(l).toMatch(/^relative\/predicted \(/);
  }
  // The operator key stays under the steps.
  const [table, key] = await tops(page, ["table.flow-steps", "[data-operator-key]"]);
  expect(key!).toBeGreaterThan(table!);
  expect(await page.locator("main").innerText()).not.toMatch(/\d(?:\.\d+)?\s?s\b/);
});

assertion("flow-detail.phone.seam-band", ["phone"], async (page) => {
  await open(page, JOINED);
  const seam = page.locator(".flow-steps tr[data-seam]");
  await expect(seam).toHaveCount(1);
  await expect(seam).toHaveText(SEAM_WORDS);
  const s = await box(seam.locator("td"));
  const c = await box(cards(page).first());
  expect(Math.abs(s.width - c.width), "full width").toBeLessThanOrEqual(PX);
  expect(await seam.locator("td").evaluate((e) => getComputedStyle(e).backgroundImage)).toContain("repeating-linear-gradient");
  expect(await seam.locator(".seam-band").evaluate((e) => getComputedStyle(e).backgroundColor)).not.toBe("rgba(0, 0, 0, 0)");
  const heads = page.locator(".flow-steps tr.segment-row.card-band");
  await expect(heads).toHaveCount(2);
  await expect(heads.nth(0)).toHaveText(/^Segment 1 · role \S+/);
  await expect(heads.nth(1)).toHaveText(/^Segment 2 · role \S+/);
  // Segment 1's heading, its cards, the seam, segment 2's heading, its cards.
  const order = await page.locator(".flow-steps tbody tr").evaluateAll((rows) => rows.map((r) => (r.hasAttribute("data-seam") ? "seam" : r.classList.contains("segment-row") ? "head" : `s${r.getAttribute("data-segment")}`)));
  const at = order.indexOf("seam");
  expect(order[0]).toBe("head");
  expect(order.slice(1, at).every((x) => x === "s0")).toBe(true);
  expect(order[at + 1]).toBe("head");
  expect(order.slice(at + 2).every((x) => x === "s1")).toBe(true);
  const head2 = await box(heads.nth(1));
  expect(head2.y).toBeGreaterThanOrEqual(s.y + s.height - EPS);
});

assertion("flow-detail.phone.blocked-step", ["phone"], async (page) => {
  await open(page, WIZARD);
  const row = page.locator(".flow-steps tr[data-step][data-blocked]");
  await expect(row).toHaveCount(1);
  const words = row.locator("[data-blocked-text]");
  await expect(words).toHaveText(/^Blocked: never pressed \(.+\)$/);
  // Under the action, inside the card's first part, above the thumbnail.
  const action = await box(row.locator("[data-action]"));
  const w = await box(words);
  expect(w.y).toBeGreaterThanOrEqual(action.y + action.height - EPS);
  expect((await box(row.locator(".ov-thumb"))).y).toBeGreaterThanOrEqual(w.y + w.height - EPS);
  // The crop draws the control in the risky style.
  const mark = row.locator('.ov-thumb .ov-box[data-kind="blocked"][data-style="hatched"]');
  await expect(mark).toHaveCount(1);
  await expect(mark).toBeVisible();
  expect(await mark.evaluate((e) => getComputedStyle(e).borderTopStyle)).toBe("double");
});

assertion("flow-detail.phone.member-tabs", ["phone"], async (page) => {
  await open(page, pathOf());
  const details = page.locator("details.view-options");
  await expect(details).toHaveCount(1);
  await expect(details).not.toHaveAttribute("open", "");
  const summary = details.locator("summary");
  expect((await box(summary)).height).toBeGreaterThanOrEqual(num("target_min_px") - EPS);
  await expect(summary.locator(".view-options-label")).toHaveText("View options");
  // The set's name (target · role) first, then the member and its status.
  await expect(summary.locator(".view-options-summary")).toHaveText(/^\S+ · \S+ · \S+ \d+×\d+ · resolved$/);
  const nav = details.locator(".view-options-body nav[aria-label='Members']");
  await expect(nav).toBeHidden();
  await openViewOptions(page);
  await expect(nav).toBeVisible();
  const tabs = nav.locator(".tab");
  const tb = await Promise.all((await tabs.all()).map(box));
  expect(tb.length).toBeGreaterThan(1);
  // Two columns of equal tabs.
  expect(Math.abs(tb[0].y - tb[1].y)).toBeLessThanOrEqual(PX);
  expect(Math.abs(tb[0].width - tb[1].width)).toBeLessThanOrEqual(PX);
  for (const b of tb) expect(b.height).toBeGreaterThanOrEqual(num("target_min_px") - EPS);
  // A member where the flow was not found says so on its tab.
  await open(page, JOINED);
  await openViewOptions(page);
  expect(await page.locator("nav[aria-label='Members'] .tab", { hasText: "· not found" }).count()).toBeGreaterThan(0);
});

assertion("flow-detail.all.flows-tab-keeps-curves", ["phone", "tablet"], async (page) => {
  // SetTabs carries the page's curves choice on the Flows tab (integration-fixes-2), as the back link does.
  const loaded = pathOf();
  const flowsPath = new URL(loaded, "http://x").pathname.replace(/\/flows\/[^/]+$/, "/flows");
  const tab = page.locator('.section-tabs a[data-set-tab="flows"]');
  await open(page, loaded);
  await expect(tab).toHaveAttribute("href", flowsPath);
  const sep = loaded.includes("?") ? "&" : "?";
  await open(page, `${loaded}${sep}curves=none`);
  await expect(tab).toHaveAttribute("href", `${flowsPath}?curves=none`);
  await expect(tab).toHaveAttribute("aria-current", "page");
  // The back link to the Flows table goes to the same place.
  const back = await page.locator("a[data-back]").first().getAttribute("href");
  expect(back).toBe(`${flowsPath}?curves=none`);
});

assertion("flow-detail.phone.tiles", ["phone"], async (page) => {
  await open(page, pathOf());
  const grid = page.locator("dl.flow-tiles");
  await expect(grid).toHaveCSS("display", "grid");
  const g = await box(grid);
  const a = await box(page.locator('[data-total][data-engine="A"]'));
  const b = await box(page.locator('[data-total][data-engine="B"]'));
  const d = await box(page.locator("[data-difference]"));
  const counts = await Promise.all((await grid.locator(":scope > .fact-tile:not(.flow-total)").all()).map(box));
  expect(Math.abs(a.y - b.y), "Engine A and B side by side").toBeLessThanOrEqual(PX);
  expect(a.x).toBeLessThan(b.x);
  expect(Math.abs(d.width - g.width), "Difference full width").toBeLessThanOrEqual(PX);
  expect(d.y).toBeGreaterThanOrEqual(Math.max(a.y + a.height, b.y + b.height) - EPS);
  expect(counts.length).toBe(2);
  expect(Math.abs(counts[0].y - counts[1].y), "the count tiles side by side").toBeLessThanOrEqual(PX);
  expect(counts[0].y).toBeGreaterThanOrEqual(d.y + d.height - EPS);
  // The engine caption stays whole (engine and version) under the value.
  await expect(page.locator('[data-total][data-engine="B"] [data-timing-label]')).toHaveText(/^relative\/predicted \(B \S+, \S+\)$/);
  const value = await box(page.locator('[data-total][data-engine="B"] .flow-total-value'));
  expect((await box(page.locator('[data-total][data-engine="B"] [data-timing-label]'))).y).toBeGreaterThanOrEqual(value.y + value.height - EPS);
  // "About engine B ↓": on the value's row, a 44 px target, pointing at the engine note.
  const link = page.locator("[data-difference] a[data-engine-note-link]");
  await expect(link).toHaveAttribute("href", "#engine-note");
  const lb = await box(link);
  const dv = await box(page.locator("[data-difference-value]"));
  expect(lb.height).toBeGreaterThanOrEqual(num("target_min_px") - EPS);
  expect(lb.y < dv.y + dv.height && dv.y < lb.y + lb.height, "the link shares the value's row").toBe(true);
});

assertion("flow-detail.all.note-and-notice-order", ["phone", "tablet"], async (page) => {
  await open(page, pathOf());
  const [table, note, key] = await tops(page, ["table.flow-steps", "#engine-note[data-engine-caveat]", "[data-operator-key]"]);
  expect(note!, "the engine note after the steps").toBeGreaterThan(table!);
  expect(key!, "then the operator key").toBeGreaterThan(note!);
  expect(await page.locator("#engine-note").evaluate((e) => {
    const t = document.querySelector("table.flow-steps");
    return !!t && !!(t.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING);
  })).toBe(true);
  await open(page, pathOf("partial"));
  const notice = page.locator('.notice[data-page-state="partial"]');
  await expect(notice).toHaveCount(1);
  const [n, tiles] = await tops(page, ['.notice[data-page-state="partial"]', "dl.flow-tiles"]);
  expect(n!, "the partial notice above the tiles").toBeLessThan(tiles!);
});

assertion("flow-detail.phone.aria-labelled-values", ["phone"], async (page) => {
  await open(page, WIZARD);
  const names = ["From state", "Action", "A operators", "A subtotal", "B operators", "B subtotal"];
  for (const row of await cards(page).all()) {
    const n = await row.getAttribute("data-step");
    const snapshot = await row.ariaSnapshot();
    const lines = snapshot.split("\n");
    // The step's number is announced with it.
    expect(lines.some((l) => new RegExp(`^\\s*- rowheader "Step ${n}"`).test(l)), `rowheader "Step ${n}" in:\n${snapshot}`).toBe(true);
    // A name holding ": " is written as a quoted YAML scalar ('cell "…"').
    const cells = lines
      .map((l) => l.match(/^\s*- '?(?:cell|gridcell) "(.*)"'?:?$/)?.[1]?.replace(/\\"/g, '"').replace(/''/g, "'"))
      .filter((x): x is string => x !== undefined);
    expect(cells.length, `one entry per value cell in:\n${snapshot}`).toBe(names.length);
    cells.forEach((text, i) => {
      // Its column name first, exactly once, then the value's own text.
      expect(text.startsWith(`${names[i]} `), `"${text}" begins with "${names[i]}"`).toBe(true);
      expect(text.split(names[i]).length - 1, `"${names[i]}" once`).toBe(1);
      expect(text.length).toBeGreaterThan(names[i].length + 1);
    });
    // The header row is out of the tree on a card.
    expect(snapshot).not.toContain("columnheader");
  }
});

assertion("flow-detail.phone.first-data-on-first-screen", ["phone"], async (page) => {
  await open(page, pathOf());
  const top = await cards(page).first().evaluate((e) => e.getBoundingClientRect().top + window.scrollY);
  expect(top).toBeLessThan(inputs.sizes.phone.height);
});

assertion("flow-detail.phone.state-loaded", ["phone"], async (page) => {
  await open(page, pathOf());
  const order = ["h1", "nav[aria-label='Set sections']", "details.view-options", "dl.flow-tiles", "#steps-heading", "[data-legend='step']", "table.flow-steps", "#engine-note", "[data-operator-key]"];
  const ys = await tops(page, order);
  ys.forEach((y, i) => expect(y, `${order[i]} is shown`).not.toBeNull());
  for (let i = 1; i < ys.length; i++) expect(ys[i]!, `${order[i]} after ${order[i - 1]}`).toBeGreaterThan(ys[i - 1]!);
  expect(await noSideways(page)).toBeLessThanOrEqual(1);
});

assertion("flow-detail.phone.state-not-found", ["phone"], async (page) => {
  await open(page, pathOf("not-found"));
  const panel = page.locator(".flow-not-found");
  await expect(panel).toBeVisible();
  await expect(panel).toContainText("No path matched this flow at");
  const [vo, p] = await tops(page, ["details.view-options", ".flow-not-found"]);
  expect(p!).toBeGreaterThan(vo!);
  await expect(page.locator("dl.flow-tiles, table.flow-steps, [data-total]")).toHaveCount(0);
  expect(await noSideways(page)).toBeLessThanOrEqual(1);
});

assertion("flow-detail.phone.state-partial", ["phone"], async (page) => {
  await open(page, pathOf("partial"));
  const [vo, n, tiles] = await tops(page, ["details.view-options", '.notice[data-page-state="partial"]', "dl.flow-tiles"]);
  expect(n!).toBeGreaterThan(vo!);
  expect(n!).toBeLessThan(tiles!);
  expect(await noSideways(page)).toBeLessThanOrEqual(1);
});

assertion("flow-detail.phone.state-stale", ["phone"], async (page) => {
  await open(page, pathOf("stale"));
  const badge = page.locator(".flow-title [data-badge]").filter({ hasText: /Re-measure|stale/i });
  expect(await badge.count()).toBeGreaterThan(0);
  await expect(badge.first()).toBeVisible();
  expect(await noSideways(page)).toBeLessThanOrEqual(1);
});

assertion("flow-detail.phone.state-missing-shot", ["phone"], async (page) => {
  await open(page, JOINED);
  const row = page.locator(".flow-steps tr[data-step]").filter({ has: page.locator("[data-no-screenshot]") });
  await expect(row).toHaveCount(1);
  await expect(row.locator("[data-no-screenshot]")).toBeVisible();
  await expect(row.locator("a.ov-thumb, img")).toHaveCount(0);
  expect(await noSideways(page)).toBeLessThanOrEqual(1);
});

// ---------- tablet (768x1024): 7.2 ----------

assertion("flow-detail.tablet.table-narrow-thumbs", ["tablet"], async (page) => {
  await open(page, pathOf());
  await expect(page.locator("table.flow-steps")).toHaveCSS("display", "table");
  await expect(page.locator("table.flow-steps thead")).toBeVisible();
  const rem = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
  const thumbs = page.locator(".flow-steps .ov-thumb");
  expect(await thumbs.count()).toBeGreaterThan(0);
  for (const t of await thumbs.all()) {
    const b = await box(t);
    // 10rem, down from the desktop column's 16rem; the same 16:9 crop and link.
    expect(Math.abs(b.width - 10 * rem), "10rem wide").toBeLessThanOrEqual(PX);
    expect(Math.abs(b.height - (b.width * 9) / 16)).toBeLessThanOrEqual(PX);
    await expect(t).toHaveAttribute("href", /^\/snapshots\//);
  }
  const col = await box(page.locator(".flow-steps tbody td.step-from").first());
  expect(col.width).toBeLessThan(16 * rem);
  await open(page, JOINED);
  const missing = await box(page.locator(".flow-steps [data-no-screenshot]"));
  expect(Math.abs(missing.width - 10 * rem)).toBeLessThanOrEqual(PX);
});

assertion("flow-detail.all.no-thumb-scroll", ["phone", "tablet"], async (page) => {
  for (const p of [pathOf(), JOINED]) {
    await open(page, p);
    await expect(page.locator(".shot-scroll")).toHaveCount(0);
    const scrollers = await page.locator(".flow-steps").evaluate((t) =>
      [...t.querySelectorAll("*")].filter((e) => /auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight).map((e) => e.className));
    expect(scrollers, "no element in the steps scrolls").toEqual([]);
  }
});

assertion("flow-detail.tablet.edge-hint", ["tablet"], async (page) => {
  await open(page, pathOf());
  const region = page.locator(".flow-steps-section .table-scroll[role='region']");
  await expect(region).toHaveAttribute("tabindex", "0");
  const wide = await region.evaluate((e) => e.scrollWidth > e.clientWidth);
  // The region scrolls sideways only because B's columns overflow; it then shows the edge band.
  if (wide) {
    expect(await region.evaluate((e) => getComputedStyle(e).backgroundImage)).toContain("linear-gradient");
    const bStart = await box(page.locator(".flow-steps thead th.engine-b-start"));
    const r = await box(region);
    expect(bStart.x + bStart.width, "B's columns are what overflows").toBeGreaterThan(r.x + r.width - 1);
  }
  expect(await noSideways(page)).toBeLessThanOrEqual(1);
});

assertion("flow-detail.tablet.member-tabs-inline", ["tablet"], async (page) => {
  await open(page, pathOf());
  await expect(page.locator("details.view-options > summary")).toBeHidden();
  const tabs = page.locator("nav[aria-label='Members'] .tab");
  expect(await tabs.count()).toBeGreaterThan(1);
  for (const t of await tabs.all()) {
    await expect(t).toBeVisible();
    // A coarse pointer: 44 px targets.
    expect((await box(t)).height).toBeGreaterThanOrEqual(num("target_min_px") - EPS);
  }
});

assertion("flow-detail.tablet.page-states", ["tablet"], async (page) => {
  for (const ps of PAGE_STATES) {
    await open(page, pathOf(ps));
    await expect(page.locator("h1")).not.toHaveText("");
    expect(await noSideways(page), `${ps}: no sideways page scroll`).toBeLessThanOrEqual(1);
    await expect(page.locator("details.view-options > summary")).toBeHidden();
    if (ps === "not-found") {
      await expect(page.locator(".flow-not-found")).toBeVisible();
      await expect(page.locator("table.flow-steps")).toHaveCount(0);
    } else {
      await expect(page.locator("table.flow-steps")).toHaveCSS("display", "table");
    }
  }
  await open(page, pathOf("partial"));
  await expect(page.locator('.notice[data-page-state="partial"]')).toBeVisible();
});
