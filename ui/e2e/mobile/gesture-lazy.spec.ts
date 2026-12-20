// Clean checks 5 and 6 (story clean-checks-gesture-lazy), the two time-based checks of design discussion
// 3.5, on every view whose manifest entry (C1) lists them, against a sandbox instance served from the
// frozen seed. Run it through playwright.sandbox.config.ts (see its header); it repairs nothing.
//
//   check 5  One vertical scroll owner, and a thumb that lands on the map or the screenshot still moves
//            the page. Sizes: C9 check_sizes check-5 (phone, tablet).
//            Both parts read the page as the screen shows it, through the visual viewport (planner decision
//            26): on a page that overflows sideways the layout viewport grows past the screen (state-detail
//            at phone: 956x2067 behind a 390x844 screen), a drag pans the visual viewport while
//            window.scrollY stays 0, and an element below the screen still lies inside the layout viewport.
//            Where nothing overflows sideways the two agree, so visualViewport.pageTop equals scrollY.
//            - The owner count (phone only; the threshold is scroll_owners_max_phone): on each page state
//              at scroll position 0, the owners on the first screen are the document, when the page is
//              taller than the screen (its scrolling element's scrollHeight, never less than the layout
//              viewport's height, exceeds the visual viewport's height), and each element whose computed overflow-y is auto, scroll or
//              overlay, whose scrollHeight exceeds its clientHeight and whose box meets the first screen
//              (the visual viewport's rectangle at load). 1 px of rounding is allowed, as in check 1. An
//              element inside an open full-screen viewer (an open <dialog>, or role="dialog" with
//              aria-modal="true") is not counted.
//            - The gesture (phone and tablet): on each page state that shows the graph canvas
//              ([data-graph-canvas]), the routes drawing that is the graph's first view at 600 px and
//              narrower since self-redesign pass 2 ([data-route-graph] svg), or the screenshot
//              (.shot-scroll), the start element is brought to the
//              middle of the screen, the page is polled until still, and a 150 px touch drag is sent over
//              a CDP session of the page (Input.dispatchTouchEvent: touchStart, fifteen touchMoves, the
//              last point held, touchEnd). The page's position as the screen shows it
//              (visualViewport.pageTop; criterion 2's window.scrollY, decision 26) must change, by at least
//              GESTURE_MIN_MOVE_PX; the test polls for it (expect.poll) and never sleeps for a fixed time.
//              A size where the view has nothing to measure (tablet, no start element on any static page
//              state, and no owner count there) is skipped and listed as nothing-measured, never counted
//              as holding (decision 26). Why not Input.synthesizeScrollGesture: with gestureSourceType "touch" it moves nothing
//              in headless Chromium 156 (headless shell and new headless alike, probed 2026-12-02), and its
//              mouse source is a wheel, which a phone never sends and the graph treats as zoom. A drag sent
//              with Input.dispatchTouchEvent goes through the compositor's touch pipeline like a thumb: an
//              inner scroll region takes it, touch-action: none and a cancelling touchmove handler stop it.
//              A listener (passive) checks that the touch landed on the start element; a drag that lands
//              elsewhere is an error, never a check result.
//   check 6  Thumbnails load lazily. Images: img[data-thumb] (ScreenshotThumb) and img[data-shot]
//            (ScreenshotOverlay). C9 is silent: every size the entry lists.
//            - attribute: every such image carries loading="lazy" in the page as first loaded; a view whose
//              static page states show no such image at all is an error, never a hold (nothing measured);
//            - ratio: with every image request held (page.route), each image's box is not empty, and once
//              the requests are released and each image has decoded, its box is within 1 px of what it was;
//            - distance: on a fresh load at scroll position 0, no image whose top edge is more than
//              lazy_distance_px below the viewport's bottom edge was requested by load and network idle.
//              While lazy_distance_px is null the distance is not measured: a check whose other parts hold
//              is skipped and listed with the threshold's name; one whose other parts fail is judged
//              failing. Either way it never counts as holding.
//
// One named test per view, check and size ("<view> check-<n> at <size>", tagged @<size>). A test visits
// every page state of the entry whose seed-index entry is clock: static. The C8 rule (known-failures.ts)
// decides each outcome against the files under ui/e2e/known-failures/gesture-lazy/: one file per view and
// check, so every part of a check shares that check's file. Nothing is retried; a test whose result
// differs between runs is listed in UNSTABLE, skipped with the reason "unstable, sent to triage", and
// named in the integrate commit message.
//
// Also here: the lazy-load margin test, which pins lazy_distance_px to what this build's Chromium does
// (every project), and the page-less or offline unit tests (desktop project only).
import fs from "node:fs";
import path from "node:path";
import { expect, test, type CDPSession, type Locator, type Page, type Request, type Route, type TestInfo } from "@playwright/test";
import { readSandboxState, seedIndexPath, urlForKind } from "../sandbox-state";
import { loadBrowserInputs, thresholdValue, type PageState, type Thresholds, type View } from "./inputs";
import {
  C1_VIEWS, CheckFailure, EXPECTED_FAILURE, isCheckFailure, KnownFailures, NULL_THRESHOLD, skipForNullThresholds,
  type SizeId,
} from "./known-failures";

const state = readSandboxState();
const inputs = loadBrowserInputs(seedIndexPath(state));
const FAMILY = "gesture-lazy";
const known = new KnownFailures(FAMILY, undefined, { isFailure: isCheckFailure });
const threshold = (name: string) => thresholdValue(inputs.thresholds, name);

/** The sizes that are projects of the sandbox config (C15 ids). */
const PROJECT_SIZES = ["phone", "tablet", "tablet-landscape", "half-window", "reflow", "desktop"];

/**
 * Where a gesture starts. The canvas is the map of app-graph (in the phone layout, its Map pane: PANE_VISITS);
 * the routes drawing (RouteGraph) shows when Nodes is Routes; the screenshot region is drawn by ScreenshotOverlay.
 */
const STARTS = [
  { id: "canvas", label: "the graph canvas", selector: "[data-graph-canvas]" },
  { id: "routes", label: "the routes drawing", selector: "[data-route-graph] svg" },
  { id: "screenshot", label: "the screenshot", selector: ".shot-scroll" },
] as const;
type StartId = (typeof STARTS)[number]["id"];
/**
 * Views whose phone layout shows the gesture's start element in a second pane, named by a URL parameter:
 * App graph's List / Map switch (mobile-app-graph; mobile addendum 3.1) hides the canvas in the default
 * List pane, so check 5 also visits each page state with `pane=map`. Wider, `pane` changes nothing.
 */
export const PANE_VISITS: Record<string, string[]> = { "app-graph": ["pane=map"] };
/** The views the story names for the gesture (AC2): at least one static page state must show this start element. */
const REQUIRED_START: Record<string, StartId[]> = { "app-graph": ["canvas", "routes"], "state-detail": ["screenshot"] };
/** The images check 6 judges. */
const CHECK6_IMAGES = "img[data-thumb], img[data-shot]";
/** The annotation of a check-5 run skipped because the view had nothing to measure at that size. */
export const NOTHING_MEASURED = "nothing-measured";
/** How long a gesture may take to move the page before check 5 is read as failing (the poll's limit, not a sleep). */
const GESTURE_POLL_MS = 5_000;
/**
 * How far the page must move for a drag of 150 px to count as moving it. A drag the page takes moves it
 * about 110 to 140 px; a drag an inner region takes can still nudge the page a pixel or two while the
 * region latches, which is not the page answering the thumb.
 */
const GESTURE_MIN_MOVE_PX = 20;

/**
 * The story that makes each check hold, per view; a C8 file names it or `intake` (story decision). Check 5:
 * the view's Step 6 story. Check 6: the story that makes that view's images lazy.
 */
export const FIX_STORY: Record<"check-5" | "check-6", Record<string, string>> = {
  "check-5": {
    "app-graph": "mobile-app-graph", "state-detail": "mobile-state-detail", "flow-detail": "mobile-flow-detail",
    "viewport-compare": "mobile-viewport-compare", "states-table": "mobile-states-table", "flows-table": "mobile-flows-table",
  },
  "check-6": { "viewport-compare": "perf-screenshot-route", "flow-detail": "mobile-flow-detail", "state-detail": "mobile-state-detail" },
};

/**
 * Tests whose result differed between the 20 runs (story AC6): title -> note. Each is skipped with the
 * reason "unstable, sent to triage" and named in the integrate commit message; never retried until it holds.
 */
export const UNSTABLE: Record<string, string> = {};

// ---------- loading a page state ----------

/** Waits for the page to settle: network quiet for a moment (at most 5 s: some pages poll), then fonts. */
async function settle(page: Page): Promise<void> {
  await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
}

async function open(page: Page, base: string, ps: PageState): Promise<void> {
  await page.goto(new URL(ps.path, base).toString(), { waitUntil: "load", timeout: 90_000 });
  await settle(page);
  await page.evaluate(() => window.scrollTo({ top: 0, left: 0, behavior: "instant" }));
}

function staticStates(v: View): PageState[] {
  return (v.page_states ?? []).filter((ps) => ps.clock === "static");
}

// ---------- check 5: owners ----------

/** The vertical scroll owners on the first screen, described (the story's measure; see the header). */
export function scrollOwners(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const inViewer = (el: Element) => el.closest('dialog[open], [role="dialog"][aria-modal="true"]') !== null;
    const scrolls = (v: string) => v === "auto" || v === "scroll" || v === "overlay";
    const out: string[] = [];
    const se = document.scrollingElement ?? document.documentElement;
    // The first screen: the visual viewport's rectangle, in the layout viewport's client coordinates. It is
    // the layout viewport itself unless the page overflows sideways (decision 26).
    const vv = window.visualViewport;
    const sx = vv?.offsetLeft ?? 0, sy = vv?.offsetTop ?? 0;
    const sw = vv?.width ?? window.innerWidth, sh = vv?.height ?? window.innerHeight;
    const htmlY = getComputedStyle(document.documentElement).overflowY;
    // The viewport's overflow: the root's, or the body's when the root's is visible (CSS propagation).
    const viewportY = htmlY === "visible" ? getComputedStyle(document.body).overflowY : htmlY;
    // The page as the screen shows it: as tall as the document or the layout viewport, whichever is taller.
    const pageH = Math.max(se.scrollHeight, se.clientHeight);
    if (viewportY !== "hidden" && viewportY !== "clip" && pageH - sh > 1) {
      out.push(`the document (${pageH}/${Math.round(sh)})`);
    }
    for (const el of document.querySelectorAll("body *")) {
      const cs = getComputedStyle(el);
      if (!scrolls(cs.overflowY) || cs.visibility === "hidden") continue;
      if (el.scrollHeight - el.clientHeight <= 1) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || r.bottom <= sy || r.right <= sx || r.top >= sy + sh || r.left >= sx + sw) continue;
      if (inViewer(el)) continue;
      const cls = [...el.classList].slice(0, 2).map((c) => `.${c}`).join("");
      out.push(`${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}${cls} (${el.scrollHeight}/${el.clientHeight} at y ${Math.round(r.top)})`);
    }
    return out;
  });
}

// ---------- check 5: the gesture ----------

interface GestureResult { moved: boolean; from: number; to: number; at: { x: number; y: number }; direction: "down" | "up" }

/**
 * Brings `el` to the middle of the screen and drags a finger over it, sent over CDP. Resolves with
 * whether the page moved on the screen (visualViewport.pageTop, which is window.scrollY wherever nothing
 * overflows sideways), polled for at most GESTURE_POLL_MS. Throws (not a check failure) when the touch
 * does not land on the element.
 */
async function gesture(page: Page, cdp: CDPSession, el: Locator, what: string): Promise<GestureResult> {
  await el.evaluate((e) => e.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" }));
  // The page must be still before the drag: the same position on the screen across two frames, polled.
  const still = () => page.evaluate(() => new Promise<boolean>((done) => {
    const top = () => window.visualViewport?.pageTop ?? window.scrollY;
    const y = top();
    requestAnimationFrame(() => requestAnimationFrame(() => done(top() === y)));
  }));
  await expect.poll(still, { message: `the page is still before the drag on ${what}`, timeout: 10_000 }).toBe(true);
  const g = await el.evaluate((e) => {
    const r = e.getBoundingClientRect();
    const vv = window.visualViewport;
    const scale = vv?.scale ?? 1;
    // The screen: the visual viewport's rectangle, in client coordinates (decision 26).
    const vx = vv?.offsetLeft ?? 0, vy = vv?.offsetTop ?? 0;
    const vw = vv?.width ?? window.innerWidth, vh = vv?.height ?? window.innerHeight;
    const top = Math.max(r.top, vy), bottom = Math.min(r.bottom, vy + vh);
    const left = Math.max(r.left, vx), right = Math.min(r.right, vx + vw);
    const x = (left + right) / 2, y = (top + bottom) / 2;
    const pageTop = vv?.pageTop ?? window.scrollY;
    const se = document.scrollingElement!;
    // How far the page can still move down on the screen.
    const room = Math.max(se.scrollHeight, se.clientHeight) - vh - pageTop;
    // Where the touch lands, in the CSS pixels of the visual viewport (what Input.dispatchTouchEvent takes).
    const sx = (x - vx) * scale, sy = (y - vy) * scale;
    const w = window as unknown as { __touchedStart?: boolean | null };
    w.__touchedStart = null;
    window.addEventListener("touchstart", (ev) => { w.__touchedStart = e.contains(ev.target as Node); }, { capture: true, passive: true, once: true });
    return { sx, sy, pageTop, room, height: (bottom - top) * scale, screenH: vh * scale };
  });
  const direction: "down" | "up" = g.room >= 40 || g.pageTop < 40 ? "down" : "up";
  // A drag of 150 px, kept inside the screen; the finger moves up to scroll the page down.
  const span = Math.max(40, Math.min(150, direction === "down" ? g.sy - 5 : g.screenH - g.sy - 5));
  const sign = direction === "down" ? -1 : 1;
  const steps = 15;
  const point = (k: number) => ({ x: g.sx, y: g.sy + (sign * span * k) / steps });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point(0)] });
  for (let k = 1; k <= steps; k++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [point(k)] });
  // Held still before lifting, so the gesture ends with no fling that could carry into the next one.
  for (let k = 0; k < 2; k++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [point(steps)] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  const landed = await page.evaluate(() => (window as unknown as { __touchedStart?: boolean | null }).__touchedStart);
  if (landed !== true) {
    throw new Error(`the touch for ${what} did not land on it (${landed === null ? "no touchstart seen" : "it landed on another element"}) at (${Math.round(g.sx)}, ${Math.round(g.sy)})`);
  }
  let to = g.pageTop;
  let moved = true;
  try {
    const pageTop = () => page.evaluate(() => window.visualViewport?.pageTop ?? window.scrollY);
    await expect.poll(async () => Math.abs((to = await pageTop()) - g.pageTop) >= GESTURE_MIN_MOVE_PX, { timeout: GESTURE_POLL_MS, intervals: [50, 100, 250] }).toBe(true);
  } catch {
    moved = false;
  }
  return { moved, from: Math.round(g.pageTop), to: Math.round(to), at: { x: Math.round(g.sx), y: Math.round(g.sy) }, direction };
}

// ---------- check 6 ----------

interface ImageBox { src: string; loading: string | null; w: number; h: number; top: number }

/** Every check-6 image of the page: its src, loading attribute, box and the distance of its top below the viewport (at scroll 0). */
/**
 * The check-6 images the page renders. An image under a display: none ancestor is never in view, so a lazy
 * one is never fetched (Viewport compare renders every member and hides those past the three shown at
 * 1100 px and under, mobile addendum 8.1); it is not measured.
 */
function images(page: Page): Promise<ImageBox[]> {
  return page.evaluate((sel) => [...document.querySelectorAll<HTMLImageElement>(sel)].filter((img) => img.getClientRects().length > 0).map((img) => {
    const r = img.getBoundingClientRect();
    return { src: img.src, loading: img.getAttribute("loading"), w: r.width, h: r.height, top: r.top + window.scrollY - window.innerHeight };
  }), CHECK6_IMAGES);
}

/** Keys the images of a page by src and occurrence, so the boxes before and after can be paired. */
function keyed(list: ImageBox[]): Map<string, ImageBox> {
  const seen = new Map<string, number>();
  const out = new Map<string, ImageBox>();
  for (const b of list) {
    const n = seen.get(b.src) ?? 0;
    seen.set(b.src, n + 1);
    out.set(`${b.src}#${n}`, b);
  }
  return out;
}

const short = (src: string) => {
  const u = new URL(src);
  return `${u.pathname.length > 60 ? `…${u.pathname.slice(-60)}` : u.pathname}`;
};

/**
 * Check 6's attribute and ratio parts on one page state: loads it with every image request held, reads
 * the attribute and the boxes, releases the requests, waits for each image to decode (brought into view
 * first, so a lazy one is fetched), and compares the boxes. `gate` holds or releases the requests.
 */
async function check6AttrRatio(page: Page, base: string, ps: PageState, gate: { hold: boolean; held: Route[] }, notes: string[]): Promise<{ problems: string[]; images: number }> {
  const problems: string[] = [];
  gate.hold = true;
  await page.goto(new URL(ps.path, base).toString(), { waitUntil: "domcontentloaded", timeout: 90_000 });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const before = await images(page);
  gate.hold = false;
  for (const r of gate.held.splice(0)) await r.continue().catch(() => {});
  if (before.length === 0) {
    notes.push(`${ps.name}: no thumbnail image`);
    return { problems, images: 0 };
  }
  const eager = before.filter((b) => b.loading !== "lazy");
  if (eager.length > 0) problems.push(`${ps.name}: ${eager.length} of ${before.length} thumbnail images lack loading="lazy" (${eager.slice(0, 3).map((b) => short(b.src)).join(", ")}${eager.length > 3 ? ", …" : ""})`);
  const empty = before.filter((b) => b.w < 1 || b.h < 1);
  if (empty.length > 0) problems.push(`${ps.name}: ${empty.length} placeholder(s) are empty before the image arrives (${empty.slice(0, 3).map((b) => `${short(b.src)} ${Math.round(b.w)}x${Math.round(b.h)}`).join(", ")})`);
  // Each image brought into view (a lazy one is then fetched) and decoded; a broken one is replaced by a
  // "no screenshot" note (ScreenshotThumb, ScreenshotOverlay) and has no final box to compare.
  const count = before.length;
  for (let i = 0; i < count; i++) {
    // complete: decoded, or broken; an image that is gone was replaced by its note.
    const done = () => page.evaluate(([sel, k]) => {
      const img = [...document.querySelectorAll<HTMLImageElement>(sel)].filter((x) => x.getClientRects().length > 0)[k];
      if (!img) return true;
      img.scrollIntoView({ block: "nearest", behavior: "instant" });
      return img.complete;
    }, [CHECK6_IMAGES, i] as const);
    await expect.poll(done, { message: `${ps.name}: thumbnail image ${i + 1} of ${count} loads once in view`, timeout: 30_000 }).toBe(true);
  }
  await page.evaluate(() => window.scrollTo({ top: 0, left: 0, behavior: "instant" }));
  const after = keyed(await images(page));
  for (const [k, b] of keyed(before)) {
    const a = after.get(k);
    if (!a) {
      notes.push(`${ps.name}: ${short(b.src)} was replaced after loading (broken image); its final box was not measured`);
      continue;
    }
    if (Math.abs(a.w - b.w) > 1 || Math.abs(a.h - b.h) > 1) {
      problems.push(`${ps.name}: the placeholder of ${short(b.src)} does not reserve its box: ${Math.round(b.w)}x${Math.round(b.h)} before the image, ${Math.round(a.w)}x${Math.round(a.h)} after`);
    }
  }
  return { problems, images: before.length };
}

/** Check 6's distance part on one page state: images further than `limit` below the viewport requested on first load. */
async function check6Distance(page: Page, base: string, ps: PageState, limit: number, notes: string[]): Promise<string[]> {
  const requested = new Set<string>();
  const onRequest = (r: Request) => { if (r.resourceType() === "image") requested.add(r.url()); };
  page.on("request", onRequest);
  try {
    await page.goto(new URL(ps.path, base).toString(), { waitUntil: "load", timeout: 90_000 });
    await settle(page);
  } finally {
    page.off("request", onRequest);
  }
  const scrollY = await page.evaluate(() => window.scrollY);
  if (scrollY !== 0) notes.push(`${ps.name}: the page opened at scrollY ${scrollY}; distances are taken from the top of the document`);
  const far = (await images(page)).filter((b) => b.top > limit && requested.has(b.src));
  return far.length === 0 ? [] : [`${ps.name}: ${far.length} image(s) more than ${limit}px below the viewport were requested on first load (${far.slice(0, 3).map((b) => `${short(b.src)} at ${Math.round(b.top)}px`).join(", ")}${far.length > 3 ? ", …" : ""})`];
}

/**
 * How check 6 settles once its parts are measured: a view with no check-6 image on any static page state
 * measured nothing, an error and never a hold; with lazy_distance_px null, a check whose other parts hold
 * cannot be read as holding, so it is skipped and listed; one whose other parts fail is judged.
 */
export function check6Settle(problems: readonly string[], lazyDistance: number | null, images: number): "judge" | "skip-null-threshold" | "error-no-images" {
  if (images === 0) return "error-no-images";
  return lazyDistance === null && problems.length === 0 ? "skip-null-threshold" : "judge";
}

/**
 * How check 5 settles at a size: at phone the owner count is always measured; at another size the check is
 * the gesture alone, so a view with no start element on any static page state measured nothing there and
 * is skipped and listed, never counted as holding (decision 26).
 */
export function check5Settle(counted: boolean, starts: number): "judge" | "skip-nothing-measured" {
  return !counted && starts === 0 ? "skip-nothing-measured" : "judge";
}

/** Thrown inside a check-5 run that measured nothing; never a check failure, so the C8 rule never judges it. */
class NothingMeasured extends Error {}

function fail(what: string, problems: string[]): void {
  if (problems.length > 0) throw new CheckFailure(`${what}:\n  ${problems.join("\n  ")}`);
}

// ---------- the checks: one test per view, check and size ----------

function confirm(testInfo: TestInfo, r: Awaited<ReturnType<KnownFailures["run"]>>, what: string): void {
  if (r.status === "expected-failure") testInfo.annotations.push({ type: EXPECTED_FAILURE, description: `${path.relative(process.cwd(), r.file)} :: ${what}` });
}

function unstable(title: string, testInfo: TestInfo): void {
  const why = UNSTABLE[title];
  if (why === undefined) return;
  testInfo.annotations.push({ type: "triage", description: `unstable, sent to triage: ${why}` });
  test.skip(true, `unstable, sent to triage: ${why}`);
}

for (const view of inputs.views) {
  for (const n of [5, 6].filter((c) => view.checks.includes(c))) {
    const check = `check-${n}` as "check-5" | "check-6";
    for (const size of view.check_sizes[check]) {
      if (!PROJECT_SIZES.includes(size)) throw new Error(`${view.id} ${check} runs at ${size}, which is not a project of the sandbox config`);
      const run = { view: view.id, check, size: size as SizeId, scheme: null };
      known.plan(run);
      const title = `${view.id} ${check} at ${size}`;

      test(title, { tag: `@${size}` }, async ({ page }, testInfo) => {
        test.skip(testInfo.project.name !== size, `${size} runs in the ${size} project`);
        unstable(title, testInfo);
        const { url: base, field } = urlForKind(state, view.kind);
        if (base === null) throw new Error(`${view.id} is a ${view.kind} view and the state file's ${field} is null; checks 5 and 6 run on route views`);
        const states = staticStates(view);
        for (const ps of view.page_states ?? []) {
          if (ps.clock !== "static") testInfo.annotations.push({ type: "page-state-skipped", description: `${ps.key} is clock: ${ps.clock}` });
        }
        expect(states.length, `${view.id} has no page state marked clock: static`).toBeGreaterThan(0);
        const notes: string[] = [];

        if (n === 5) {
          const counted = size === "phone";
          if (counted) skipForNullThresholds(testInfo, ["scroll_owners_max_phone"], threshold, { known, run });
          const max = counted ? (threshold("scroll_owners_max_phone") as number) : 0;
          const cdp = await page.context().newCDPSession(page);
          const problems: string[] = [];
          const found = new Set<StartId>();
          const r = await known.run(run, async () => {
            const visits = states.flatMap((ps) => [ps, ...(PANE_VISITS[view.id] ?? []).map((q) => ({ ...ps, name: `${ps.name} (${q})`, path: `${ps.path}${ps.path.includes("?") ? "&" : "?"}${q}` }))]);
            for (const ps of visits) {
              await open(page, base, ps);
              if (counted) {
                const owners = await scrollOwners(page);
                if (owners.length > max) problems.push(`${ps.name}: ${owners.length} vertical scroll owners on the first screen (at most ${max}): ${owners.join(", ")}`);
              }
              for (const start of STARTS) {
                const el = page.locator(start.selector).filter({ visible: true }).first();
                if ((await el.count()) === 0) continue;
                found.add(start.id);
                const g = await gesture(page, cdp, el, `${start.label} on ${ps.name}`);
                if (!g.moved) problems.push(`${ps.name}: a drag ${g.direction === "down" ? "upward" : "downward"} that starts on ${start.label} at (${g.at.x}, ${g.at.y}) moves the page on the screen (visualViewport.pageTop) from ${g.from} to ${g.to}, less than ${GESTURE_MIN_MOVE_PX}px (polled ${GESTURE_POLL_MS / 1000} s)`);
                await page.evaluate(() => window.scrollTo({ top: 0, left: 0, behavior: "instant" }));
              }
            }
            const need = REQUIRED_START[view.id];
            if (need && !need.some((id) => found.has(id))) {
              const named = need.map((id) => STARTS.find((s) => s.id === id)!).map((s) => `${s.label} (${s.selector})`).join(" or ");
              throw new Error(`no static page state of ${view.id} shows ${named}; the gesture test has nothing to start on`);
            }
            if (found.size === 0) notes.push(`gesture: no static page state of ${view.id} shows a graph canvas or a screenshot; nothing to start a gesture on`);
            if (check5Settle(counted, found.size) === "skip-nothing-measured") throw new NothingMeasured();
            fail(`${view.id} ${counted ? "has more than one scroll owner or " : ""}keeps a scroll gesture from the page at ${size}`, problems);
          }).catch((e: unknown) => {
            if (e instanceof NothingMeasured) return null;
            throw e;
          }).finally(() => cdp.detach().catch(() => {}));
          if (r === null) {
            const f = known.expected(run);
            testInfo.annotations.push({
              type: NOTHING_MEASURED,
              description: `no gesture start (graph canvas or screenshot) on any static page state, and no owner count at ${size}${f ? `; ${path.relative(process.cwd(), f.file)} is left unjudged` : ""}`,
            });
            for (const note of notes) testInfo.annotations.push({ type: `check-${n}`, description: note });
            test.skip(true, `nothing measured: no gesture start on ${view.id} at ${size} (no graph canvas or screenshot on any static page state); skipped, never counted as holding`);
            return;
          }
          confirm(testInfo, r, `${view.id} ${check} at ${size}`);
        } else {
          const lazy = threshold("lazy_distance_px");
          const gate = { hold: false, held: [] as Route[] };
          // Routing every request also turns the HTTP cache off, so each load requests its images again.
          await page.route("**/*", async (route) => {
            if (gate.hold && route.request().resourceType() === "image") gate.held.push(route);
            else await route.continue().catch(() => {});
          });
          const problems: string[] = [];
          let seen = 0;
          for (const ps of states) {
            if (lazy !== null) problems.push(...(await check6Distance(page, base, ps, lazy, notes)));
            const ar = await check6AttrRatio(page, base, ps, gate, notes);
            problems.push(...ar.problems);
            seen += ar.images;
          }
          const settled = check6Settle(problems, lazy, seen);
          if (settled === "error-no-images") {
            throw new Error(`no static page state of ${view.id} shows a check-6 image (${CHECK6_IMAGES}) at domcontentloaded; check 6 measured nothing (${notes.join("; ")})`);
          }
          if (settled === "skip-null-threshold") {
            for (const note of notes) testInfo.annotations.push({ type: "check-6", description: note });
            skipForNullThresholds(testInfo, ["lazy_distance_px"], threshold, { known, run });
          }
          if (lazy === null) testInfo.annotations.push({ type: NULL_THRESHOLD, description: "lazy_distance_px: the distance part was not measured; the check fails on its other parts" });
          const r = await known.run(run, () => fail(`${view.id} thumbnails are not lazy or do not reserve their box at ${size}`, problems));
          confirm(testInfo, r, `${view.id} ${check} at ${size}`);
        }
        for (const note of notes) testInfo.annotations.push({ type: `check-${n}`, description: note });
      });
    }
  }
}

// ---------- the family's own C8 files, judged when this file loads ----------

/**
 * The rules a gesture-lazy C8 file must meet beyond its schema: check 5 or 6, no scheme, a fix_story that
 * is the view's story for that check or intake, and every listed size planned by the registration above.
 */
export function familyFileProblems(kf: KnownFailures, views: readonly string[] = C1_VIEWS): string[] {
  const out: string[] = [];
  for (const f of kf.files.values()) {
    const name = path.relative(process.cwd(), f.file) || f.file;
    if (f.check !== "check-5" && f.check !== "check-6") {
      out.push(`${name}: family ${FAMILY} records checks 5 and 6, not ${f.check}`);
      continue;
    }
    const story = FIX_STORY[f.check][f.view];
    if (f.fix_story !== "intake" && f.fix_story !== story) out.push(`${name}: fix_story ${JSON.stringify(f.fix_story)} is neither ${story ? `${story} nor ` : ""}intake`);
    if (f.scheme !== null) out.push(`${name}: checks 5 and 6 do not depend on the colour scheme; scheme must be null`);
  }
  out.push(...kf.unplanned(views));
  return out;
}

// At load, in every project and under any filter: a stale or malformed file fails the run before any test.
{
  const problems = familyFileProblems(known);
  if (problems.length > 0) throw new Error(`the ${FAMILY} known-failure files do not hold:\n  ${problems.join("\n  ")}`);
}

// ---------- the lazy-load margin (every project) ----------

/** A 1x1 PNG. */
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

test("lazy-load margin: Chromium requests a lazy image less than lazy_distance_px below the viewport, and none further", async ({ page }, testInfo) => {
  test.skip(!PROJECT_SIZES.includes(testInfo.project.name), "size projects only");
  skipForNullThresholds(testInfo, ["lazy_distance_px"], threshold);
  const limit = threshold("lazy_distance_px") as number;
  // Image tops below the viewport's bottom edge: inside the margin, at it and beyond it.
  const offsets = [0, limit - 50, limit - 1, limit, limit + 1, limit + 50, limit * 2];
  const rules = offsets.map((d, i) => `#i${i}{top:calc(100vh + ${d}px)}`).join("");
  const html = `<!doctype html><html><head><meta name="viewport" content="width=device-width"><style>body{margin:0;height:calc(100vh + ${limit * 3}px)}img{position:absolute;left:0;width:8px;height:8px}${rules}</style></head><body>${
    offsets.map((_, i) => `<img id="i${i}" loading="lazy" alt="" src="/img/${i}.png">`).join("")}</body></html>`;
  const requested = new Set<number>();
  // A host that never reaches the network: page.route answers every request.
  await page.route("http://lazy-margin.invalid/**", (route) => {
    const p = new URL(route.request().url()).pathname;
    const m = p.match(/^\/img\/(\d+)\.png$/);
    if (m) {
      requested.add(Number(m[1]));
      return route.fulfill({ contentType: "image/png", body: PNG });
    }
    return route.fulfill({ contentType: "text/html", body: html });
  });
  await page.goto("http://lazy-margin.invalid/", { waitUntil: "load" });
  await page.waitForLoadState("networkidle");
  const tops = await page.evaluate(() => [...document.images].map((i) => Math.round(i.getBoundingClientRect().top - window.innerHeight)));
  expect(tops, "the images sit at the planned distances below the viewport").toEqual(offsets);
  const got = offsets.map((d, i) => ({ d, requested: requested.has(i) }));
  expect(got, `Chromium ${page.context().browser()?.version()} requests a lazy image only when its top is less than ${limit}px below the viewport`).toEqual(offsets.map((d) => ({ d, requested: d < limit })));
});

// ---------- unit tests (desktop project only) ----------

test.describe("checks 5 and 6 (unit)", { tag: "@desktop" }, () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "unit tests run once, in the desktop project");
  });

  test("the owner count: the document and an inner region on the first screen count; one below it, one that does not overflow, a hidden one and one in an open viewer do not", async ({ page }) => {
    await page.setContent(`<!doctype html><html><head><style>
      body{margin:0} .tall{height:3000px} .box{height:100px;overflow:auto} .inner{height:400px}
      .scroll{overflow-y:scroll} .low{margin-top:1200px} .hide{visibility:hidden} .lock{overflow:hidden}
    </style></head><body>
      <div class="box" id="first"><div class="inner"></div></div>
      <div class="box" id="fits"><div></div></div>
      <div class="box hide" id="hidden"><div class="inner"></div></div>
      <div class="box scroll" id="scrolly"><div class="inner"></div></div>
      <dialog id="viewer"><div class="box" id="inviewer"><div class="inner"></div></div></dialog>
      <div class="box low" id="below"><div class="inner"></div></div>
      <div class="tall"></div>
    </body></html>`);
    const ids = (owners: string[]) => owners.map((o) => (o.startsWith("the document") ? "document" : (o.match(/#([\w-]+)/)?.[1] ?? o)));
    expect(ids(await scrollOwners(page))).toEqual(["document", "first", "scrolly"]);
    await page.evaluate(() => (document.getElementById("viewer") as HTMLDialogElement).showModal());
    expect(ids(await scrollOwners(page)), "an open full-screen viewer is not counted").toEqual(["document", "first", "scrolly"]);
    await page.evaluate(() => document.body.classList.add("lock"));
    expect(ids(await scrollOwners(page)), "a document whose viewport overflow is hidden does not scroll").toEqual(["first", "scrolly"]);
  });

  test("the gesture: a CDP touch drag moves the page from a plain block, and not from an inner scroll region or a region that cancels the touch", async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
    try {
      const page = await ctx.newPage();
      await page.setContent(`<!doctype html><html><head><meta name="viewport" content="width=device-width"><style>
        body{margin:0} .b{height:300px} .inner{overflow:auto} .inner div{height:2000px} .none{touch-action:none} .tall{height:3000px}
      </style></head><body><div class="b" id="plain"></div><div class="b inner" id="inner"><div></div></div><div class="b none" id="none"></div><div class="tall"></div></body></html>`);
      const cdp = await ctx.newCDPSession(page);
      const plain = await gesture(page, cdp, page.locator("#plain"), "#plain");
      expect(plain.moved, `plain block: ${JSON.stringify(plain)}`).toBe(true);
      const inner = await gesture(page, cdp, page.locator("#inner"), "#inner");
      expect(inner.moved, `inner region: ${JSON.stringify(inner)}`).toBe(false);
      expect(await page.locator("#inner").evaluate((e) => e.scrollTop), "the inner region took the drag").toBeGreaterThan(0);
      const none = await gesture(page, cdp, page.locator("#none"), "#none");
      expect(none.moved, `touch-action none: ${JSON.stringify(none)}`).toBe(false);
    } finally {
      await ctx.close();
    }
  });

  test("on a page that overflows sideways, the first screen and the page's movement are read from the visual viewport (decision 26)", async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
    try {
      const page = await ctx.newPage();
      // initial-scale=1, as the app's viewport meta: the page is not zoomed out to fit, so a 960 px wide
      // block grows the layout viewport past the 390x844 screen.
      await page.setContent(`<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>
        body{margin:0} .wide{width:960px;height:200px} .b{height:300px} .gap{height:600px} .inner{height:300px;overflow:auto} .inner div{height:2000px}
      </style></head><body><div class="wide"></div><div class="b" id="plain"></div><div class="gap"></div><div class="inner" id="low"><div></div></div><div class="gap"></div></body></html>`);
      const view = () => page.evaluate(() => ({
        innerWidth: window.innerWidth, innerHeight: window.innerHeight, scrollY: window.scrollY,
        vw: window.visualViewport!.width, vh: window.visualViewport!.height, low: document.getElementById("low")!.getBoundingClientRect().top,
      }));
      const v = await view();
      expect(v.innerWidth, `the layout viewport is wider than the screen: ${JSON.stringify(v)}`).toBeGreaterThan(v.vw + 100);
      expect(v.low, "the inner region lies inside the layout viewport and below the screen").toBeGreaterThan(v.vh);
      expect(v.low).toBeLessThan(v.innerHeight);
      const ids = (owners: string[]) => owners.map((o) => (o.startsWith("the document") ? "document" : (o.match(/#([\w-]+)/)?.[1] ?? o)));
      expect(ids(await scrollOwners(page)), "an inner region below the screen is not on the first screen").toEqual(["document"]);
      const cdp = await ctx.newCDPSession(page);
      const plain = await gesture(page, cdp, page.locator("#plain"), "#plain");
      expect(plain.moved, `a drag on a plain block moves the page on the screen: ${JSON.stringify(plain)}`).toBe(true);
      expect((await view()).scrollY, "window.scrollY does not see it: the layout viewport did not scroll").toBe(0);
    } finally {
      await ctx.close();
    }
  });

  test("check 5 with nothing to measure: at tablet a view with no gesture start is skipped and listed; at phone the owner count is measured", () => {
    expect(check5Settle(false, 0)).toBe("skip-nothing-measured");
    expect(check5Settle(false, 1)).toBe("judge");
    expect(check5Settle(true, 0), "phone: the owner count was measured").toBe("judge");
    expect(check5Settle(true, 2)).toBe("judge");
  });

  test("check 6 with lazy_distance_px null: holding parts skip and list the threshold; failing parts are judged", async ({}, testInfo) => {
    expect(check6Settle([], null, 1)).toBe("skip-null-threshold");
    expect(check6Settle(["home: 1 of 1 thumbnail images lack loading=\"lazy\""], null, 1)).toBe("judge");
    expect(check6Settle([], 3000, 1)).toBe("judge");
    expect(check6Settle([], 3000, 0), "a view with no check-6 image measured nothing").toBe("error-no-images");
    expect(check6Settle([], null, 0), "no image beats a null threshold: an error, not a listed skip").toBe("error-no-images");
    const nulled: Thresholds = { ...inputs.thresholds, lazy_distance_px: null };
    const value = (n: string) => thresholdValue(nulled, n);
    const kf = new KnownFailures(FAMILY, testInfo.outputPath("none"), { isFailure: isCheckFailure });
    const run = { view: "state-detail", check: "check-6", size: "phone" as SizeId, scheme: null };
    kf.plan(run);
    const skipped: string[] = [];
    const fake = { annotations: [] as { type: string; description?: string }[], skip: (c: boolean, d?: string) => { if (c) { skipped.push(d ?? ""); throw new Error("skipped"); } } };
    expect(() => skipForNullThresholds(fake, ["lazy_distance_px"], value, { known: kf, run })).toThrow("skipped");
    expect(skipped).toEqual([expect.stringMatching(/null threshold: lazy_distance_px .*never counted as holding/)]);
    expect(fake.annotations).toEqual([{ type: NULL_THRESHOLD, description: "lazy_distance_px" }]);
    // The real file has it set.
    expect(threshold("lazy_distance_px")).toEqual(expect.any(Number));
  });

  test("the family's file rules (judged at load): a check other than 5 or 6, a story that is not the view's or intake, a scheme and a stale size are each named", async ({}, testInfo) => {
    expect(familyFileProblems(known), "the real gesture-lazy files").toEqual([]);
    const root = testInfo.outputPath("known-failures");
    fs.mkdirSync(path.join(root, FAMILY), { recursive: true });
    const file = (view: string, check: string, sizes: string[], o: object = {}) => ({
      schema: 1, family: FAMILY, view, check, sizes, scheme: null, fix_story: "intake", recorded: "2026-12-02", note: "planted", ...o,
    });
    const plant = (name: string, body: object) => fs.writeFileSync(path.join(root, FAMILY, name), JSON.stringify(body));
    plant("home.check-1.json", file("home", "check-1", ["phone"]));
    plant("app-graph.check-5.json", file("app-graph", "check-5", ["phone", "desktop"], { fix_story: "mobile-app-graph" }));
    plant("viewport-compare.check-6.json", file("viewport-compare", "check-6", ["phone"], { fix_story: "mobile-viewport-compare" }));
    plant("state-detail.check-6.json", file("state-detail", "check-6", ["phone"], { scheme: "dark" }));
    const kf = new KnownFailures(FAMILY, root, { isFailure: isCheckFailure });
    for (const p of known.planned) kf.plan(p);
    expect(familyFileProblems(kf)).toEqual(expect.arrayContaining([
      expect.stringMatching(/home\.check-1\.json: family gesture-lazy records checks 5 and 6, not check-1/),
      expect.stringMatching(/app-graph\.check-5\.json lists desktop, where no check of app-graph check-5 is planned/),
      expect.stringMatching(/viewport-compare\.check-6\.json: fix_story "mobile-viewport-compare" is neither perf-screenshot-route nor intake/),
      expect.stringMatching(/state-detail\.check-6\.json: checks 5 and 6 do not depend on the colour scheme/),
    ]));
    expect(familyFileProblems(kf).some((p) => /app-graph\.check-5\.json: fix_story/.test(p)), "the view's own story is accepted").toBe(false);
  });

  test("every view that lists check 5 or 6 is planned at each size C9 gives it, and nowhere else", () => {
    for (const v of inputs.views) {
      for (const check of ["check-5", "check-6"]) {
        const want = v.checks.includes(Number(check.slice(6))) ? [...v.check_sizes[check]].sort() : [];
        const got = known.planned.filter((p) => p.view === v.id && p.check === check).map((p) => p.size).sort();
        expect(got, `${v.id} ${check}`).toEqual(want);
      }
    }
    expect(inputs.thresholds.check_sizes["check-5"]).toEqual(["phone", "tablet"]);
    expect(inputs.thresholds.check_sizes["check-6"], "C9 is silent on check 6").toBeUndefined();
  });
});
