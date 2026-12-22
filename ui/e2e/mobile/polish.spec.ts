// The non-motion polish list's named assertions (story polish-non-motion; mobile addendum 1.11), against a
// sandbox look instance. Run it through playwright.sandbox.config.ts (see its header). One test per name and
// size, titled "<name> at <size>" and tagged @<size>, so each is listed only in its own project: hover and
// titles where a pointer can hover (`desktop`, `half-window`), no stuck hover where it cannot (`phone`,
// `tablet`), the pressed state, numbers, scroll room and static placeholders at all four, axe in light and
// dark at `desktop` and `phone`. Page paths come from the seed index.
// Spec: .pHive/epics/ui-quality-passes/specs/polish-non-motion.feature
//
// The owner's motion (app/motion.css, MOTION_PREFERENCES in test/ui-guard-exceptions.ts) moves some of these
// states on purpose: a button's hover fill sweeps in, a tab's colour fades, a thumbnail lifts. So a state that
// motion.css animates is read with expect.poll (it lands on the asserted value), and "instant" is asserted
// on the states this story adds (table rows, cards, plain links), which no rule animates.
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { axe, AXE_TAGS_WCAG22 } from "../helpers";
import { armXss, expectNoXss, XSS_SNAPSHOT_ID, XSS_STATE_ID } from "../fixtures/hostile";
import { readSandboxState, seedIndexPath } from "../sandbox-state";
import { loadBrowserInputs, REPO_ROOT, type PageState } from "./inputs";

const state = readSandboxState();
const inputs = loadBrowserInputs(seedIndexPath(state));

const SIZES = ["desktop", "half-window", "phone", "tablet"] as const;
type Size = (typeof SIZES)[number];
const HOVER: readonly Size[] = ["desktop", "half-window"];
const TOUCH: readonly Size[] = ["phone", "tablet"];

/** The 15 route views (C1 kind route). */
const ROUTE_VIEWS = [
  "home", "set", "features", "flows-table", "flow-detail", "suggestions", "viewport-compare", "states-table", "state-detail",
  "app-overview", "app-graph", "progress", "job", "priorities", "not-found",
] as const;

function pageState(view: string, name = "loaded"): PageState {
  const v = inputs.views.find((x) => x.id === view);
  const ps = v?.page_states?.find((p) => p.name === name);
  if (!ps) throw new Error(`the seed index has no ${view}.${name}`);
  return ps;
}
const pathOf = (view: string, name = "loaded"): string => pageState(view, name).path;
const statesAll = (): string => `${pathOf("states-table")}?view=all`;

async function open(page: Page, p: string): Promise<void> {
  const res = await page.goto(p, { waitUntil: "load", timeout: 90_000 });
  expect(res?.status(), p).toBeLessThan(500);
  await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
}

function assertion(name: string, sizes: readonly Size[], body: (page: Page, size: Size) => Promise<void>): void {
  for (const size of sizes) {
    test(`${name} at ${size}`, { tag: `@${size}` }, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== size, `${size} runs in the ${size} project`);
      await body(page, size);
    });
  }
}

/** A token's computed colour (rgb()), read through a probe element styled from the CSSOM (the CSP allows it). */
function tokenColour(page: Page, token: string): Promise<string> {
  return page.evaluate((t) => {
    const probe = document.createElement("span");
    probe.style.color = `var(${t})`;
    document.body.append(probe);
    const c = getComputedStyle(probe).color;
    probe.remove();
    return c;
  }, token);
}
const style = (l: Locator, prop: string): Promise<string> => l.evaluate((e, p) => getComputedStyle(e).getPropertyValue(p), prop);
/** The first visible element of a locator. */
async function firstVisible(l: Locator): Promise<Locator> {
  const n = await l.count();
  for (let i = 0; i < n; i++) if (await l.nth(i).isVisible()) return l.nth(i);
  throw new Error(`no visible element for ${l}`);
}
/** The pointer goes to a corner that holds no control (the page's bottom-left gutter is the body). */
async function rest(page: Page): Promise<void> {
  const vp = page.viewportSize()!;
  await page.mouse.move(vp.width - 2, vp.height - 2);
}

/** Presses `target` with the pointer and holds it while `read` runs; releases away from it, so nothing is clicked. */
async function whilePressed<T>(page: Page, target: Locator, read: () => Promise<T>): Promise<T> {
  await target.scrollIntoViewIfNeeded();
  const b = (await target.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  try {
    expect(await target.evaluate((e) => e.matches(":active")), "the control is pressed").toBe(true);
    return await read();
  } finally {
    // Released over the body: the click goes to the nearest common ancestor, never to the control.
    const vp = page.viewportSize()!;
    await page.mouse.move(vp.width - 2, vp.height - 2);
    await page.mouse.up();
  }
}

// ---------- titles ----------

function expectedTitle(view: string, p: Record<string, string>): string | RegExp {
  switch (view) {
    case "home": return "Inbox · Ariadne";
    case "progress": return "Jobs · Ariadne";
    case "not-found": return "Not found · Ariadne";
    case "set": return `Crawl set · ${p.setId} · Ariadne`;
    case "features": return `Features · ${p.setId} · Ariadne`;
    case "flows-table": return `Flows · ${p.setId} · Ariadne`;
    case "flow-detail": return `Flow ${p.flowId} · ${p.setId} · Ariadne`;
    case "suggestions": return `Suggestions · ${p.setId} · Ariadne`;
    case "viewport-compare": return `Viewport compare · ${p.setId} · Ariadne`;
    case "states-table": return `States · ${p.snapshotId} · Ariadne`;
    case "app-overview": return `App overview · ${p.snapshotId} · Ariadne`;
    case "app-graph": return `App graph · ${p.snapshotId} · Ariadne`;
    case "state-detail": return `State ${p.stateId} · ${p.snapshotId} · Ariadne`;
    case "priorities": return `Priorities · ${p.target} · Ariadne`;
    // The job page names the job by its label (jobLabel) and id: the pattern the others follow.
    case "job": return new RegExp(`^\\S.* · Job ${p.id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} · Ariadne$`);
    default: throw new Error(`no title for ${view}`);
  }
}
const titleOf = async (page: Page): Promise<string> => {
  // Next streams <title> in its own boundary; wait for it (helpers.ts axe does the same).
  await page.waitForFunction(() => document.title.trim() !== "", null, { timeout: 10_000 }).catch(() => {});
  return page.title();
};

assertion("polish.titles", ["desktop"], async (page) => {
  const seen = new Map<string, string>();
  for (const view of ROUTE_VIEWS) {
    const ps = pageState(view);
    await open(page, ps.path);
    const title = await titleOf(page);
    const want = expectedTitle(view, ps.params);
    if (typeof want === "string") expect(title, `${view}: its own title`).toBe(want);
    else expect(title, `${view}: its own title`).toMatch(want);
    expect(title, `${view}: ends in "· Ariadne"`).toMatch(/ · Ariadne$/);
    if (view !== "not-found") expect(title, `${view}: not the 404's title`).not.toBe("Not found · Ariadne");
    seen.set(view, title);
  }
  // Two snapshots' States pages: different titles.
  const states = inputs.views.find((v) => v.id === "states-table")!.page_states!;
  const ids = [...new Set(states.map((s) => s.params.snapshotId))];
  expect(ids.length, "the seed has States pages of two snapshots").toBeGreaterThan(1);
  const titles = new Set<string>();
  for (const id of ids.slice(0, 2)) {
    await open(page, states.find((s) => s.params.snapshotId === id)!.path);
    titles.add(await titleOf(page));
  }
  expect(titles.size, "two snapshots' States pages have different titles").toBe(2);
});

assertion("polish.titles-not-found", ["desktop"], async (page) => {
  // A route with an id that names nothing, and an id that is not one: both the 404 and its title.
  const set = pageState("set").params.setId;
  const snap = pageState("states-table").params.snapshotId;
  for (const p of [
    "/ui-quality/no-such-view",
    `/sets/${set.replace(/^worstcase/, "nosuch")}`,
    `/snapshots/${snap.replace(/^worstcase/, "nosuch")}/states`,
    "/snapshots/not%20an%20id/overview",
    `/sets/${encodeURIComponent(set)}/flows/${encodeURIComponent("no-such-flow")}`,
  ]) {
    const res = await page.goto(p, { waitUntil: "load", timeout: 90_000 });
    expect(res?.status(), p).toBe(404);
    expect(await titleOf(page), `${p}: the 404's title`).toBe("Not found · Ariadne");
  }
});

assertion("polish.titles-hostile", ["desktop"], async (page) => {
  // The hostile fixture state: its crawled title is markup; the page title names it by its ids, as text.
  const p = `/snapshots/${XSS_SNAPSHOT_ID}/states/${XSS_STATE_ID}`;
  armXss(page);
  const res = await page.goto(p, { waitUntil: "load", timeout: 90_000 });
  test.skip(res?.status() === 404, "this seed holds no hostile fixture snapshot");
  const title = await titleOf(page);
  expect(title).toBe(`State ${XSS_STATE_ID} · ${XSS_SNAPSHOT_ID} · Ariadne`);
  expect(await page.evaluate(() => [...document.querySelectorAll("title")].every((t) => t.children.length === 0)), "<title> holds text only").toBe(true);
  await expectNoXss(page);
});

// ---------- hover ----------

assertion("polish.hover-only-with-hover", ["desktop"], async (page) => {
  // Every :hover rule the pages load (the built stylesheets, walked through the CSSOM) sits inside an
  // @media block whose condition needs (hover: hover). Pages with their own stylesheets are each opened.
  const outside = new Set<string>();
  let hoverRules = 0;
  for (const view of ROUTE_VIEWS) {
    await open(page, pathOf(view));
    const r = await page.evaluate(() => {
      const bad: string[] = [];
      let n = 0;
      // A reduced-motion block may name a hover selector only to stop its motion (motion.css: transition
      // none, transform none); it adds no hover state, as the motion guard's own rule says.
      const walk = (rules: CSSRuleList, hover: boolean): void => {
        for (const rule of [...rules]) {
          if (rule instanceof CSSMediaRule) walk(rule.cssRules, hover || /\(\s*hover\s*:\s*hover\s*\)|prefers-reduced-motion\s*:\s*reduce/.test(rule.conditionText));
          else if (rule instanceof CSSStyleRule) {
            if (/:hover/.test(rule.selectorText)) {
              n++;
              if (!hover) bad.push(rule.selectorText);
            }
            if (rule.cssRules?.length) walk(rule.cssRules, hover);
          } else if ("cssRules" in rule) walk((rule as CSSGroupingRule).cssRules, hover);
        }
      };
      for (const sheet of [...document.styleSheets]) walk(sheet.cssRules, false);
      return { bad, n };
    });
    hoverRules = Math.max(hoverRules, r.n);
    for (const b of r.bad) outside.add(`${view}: ${b}`);
  }
  expect(hoverRules, "the stylesheets have hover rules").toBeGreaterThan(5);
  expect([...outside], "every :hover rule is inside @media (hover: hover)").toEqual([]);
});

assertion("polish.hover-portunus", HOVER, async (page, size) => {
  expect(await page.evaluate(() => matchMedia("(hover: hover)").matches), "the device can hover").toBe(true);
  const cards = size === "half-window"; // 720 px: the States table is cards
  await open(page, statesAll());
  const soft = await tokenColour(page, "--verdigris-soft");
  const verdigris = await tokenColour(page, "--verdigris");

  // A table row that links somewhere: the soft verdigris fill (a card at 720 px: the verdigris border), instant (the
  // mobile shell stays still, shell.all.no-motion). A card's border fades in within the motion budget (motion.css,
  // the owner's motion decision of 2026-12-19).
  const fades = async (l: Locator, what: string): Promise<void> => {
    const d = (await style(l, "transition-duration")).split(",").map((x) => parseFloat(x));
    expect(d.length > 0 && d.every((x) => x > 0 && x <= 0.32), `${what} fades within the motion budget (${d.join(", ")} s)`).toBe(true);
  };
  const row = page.locator("#states-table tbody tr:has(a[href])").first();
  const cell = row.locator('td[data-col="title"]');
  await rest(page);
  await row.scrollIntoViewIfNeeded();
  const before = { bg: await style(row, "background-color"), border: await style(row, "border-top-color") };
  await cell.hover();
  if (cards) {
    await expect.poll(() => style(row, "border-top-color"), { message: "a hovered card takes the verdigris border" }).toBe(verdigris);
    expect(before.border).not.toBe(verdigris);
  } else {
    await expect.poll(() => style(row, "background-color"), { message: "a hovered row takes the soft verdigris fill" }).toBe(soft);
    await expect.poll(() => style(row.locator('th[scope="row"]'), "background-color"), { message: "its sticky state cell too" }).toBe(soft);
    expect(before.bg).not.toBe(soft);
  }
  expect(await style(row, "transition-duration"), "the row's change is instant").toBe("0s");

  // A card (the first view's busiest cards): the verdigris border, faded in.
  await open(page, pathOf("states-table"));
  const card = await firstVisible(page.locator(".card:has(a[href]):has(.card-rank)"));
  await rest(page);
  await card.scrollIntoViewIfNeeded();
  const cardBefore = await style(card, "border-top-color");
  await card.locator(".card-rank").hover();
  expect(cardBefore).not.toBe(verdigris);
  await expect.poll(() => style(card, "border-top-color"), { message: "a hovered card takes the verdigris border" }).toBe(verdigris);
  await fades(card, "the card's change");

  // A plain link: it changes colour (the text-safe brass), instant.
  await open(page, pathOf("set"));
  const brass = await tokenColour(page, "--link-pantheon");
  const link = await firstVisible(page.locator("main a[href]:not([class])"));
  await rest(page);
  await link.scrollIntoViewIfNeeded();
  const linkBefore = await style(link, "color");
  await link.hover();
  expect(linkBefore).not.toBe(brass);
  expect(await style(link, "color"), "a hovered link changes colour").toBe(brass);
  expect(await style(link, "transition-duration")).toBe("0s");

  // A tab that is not current: the active colour (motion.css fades it in over 120 ms).
  const tab = page.locator(".section-tabs .tab:not([aria-current])").first();
  const active = await tokenColour(page, "--tab-active");
  await rest(page);
  expect(await style(tab, "color")).not.toBe(active);
  await tab.hover();
  await expect.poll(() => style(tab, "color"), { message: "a hovered tab takes the active colour" }).toBe(active);

  // The back link (pass 3's breadcrumb): underlined on hover. Read on the States table, a page without set
  // tabs: in the phone layout (720 px and under, half-window included) a set page folds its back link
  // under the set tabs until it has focus (addendum 1.5, integration-fixes-2), so there it cannot be hovered.
  await open(page, pathOf("states-table"));
  const back = page.locator("main .back").first();
  await rest(page);
  await expect(back).toBeVisible();
  expect(await style(back, "text-decoration-line")).not.toContain("underline");
  await back.hover({ timeout: 10_000 });
  expect(await style(back, "text-decoration-line"), "a hovered back link is underlined").toContain("underline");
});

assertion("polish.no-stuck-hover", TOUCH, async (page, size) => {
  expect(await page.evaluate(() => matchMedia("(hover: hover)").matches), "a touch device cannot hover").toBe(false);
  await open(page, statesAll());
  const row = page.locator("#states-table tbody tr:has(a[href])").first();
  const cell = row.locator('td[data-col="title"]');
  await row.scrollIntoViewIfNeeded();
  const before = { bg: await style(row, "background-color"), border: await style(row, "border-top-color") };
  await cell.tap();
  expect({ bg: await style(row, "background-color"), border: await style(row, "border-top-color") }, `a tapped ${size === "phone" ? "card" : "row"} keeps no hover`).toEqual(before);

  await open(page, pathOf("states-table"));
  const card = await firstVisible(page.locator(".card:has(a[href]):has(.card-rank)"));
  await card.scrollIntoViewIfNeeded();
  const cardBefore = await style(card, "border-top-color");
  await card.locator(".card-rank").tap();
  expect(await style(card, "border-top-color"), "a tapped card keeps no hover").toBe(cardBefore);
});

// ---------- pressed ----------

interface Pressable { what: string; path: () => string; selector: string; sizes?: readonly Size[]; prepare?: (page: Page) => Promise<void>; solid?: boolean }
const PRESSABLE: readonly Pressable[] = [
  { what: "a tab", path: () => statesAll(), selector: ".section-tabs .tab:not([aria-current])" },
  { what: "a button", path: () => statesAll(), selector: 'main .btn:not(.btn-solid):not([aria-pressed="true"]):not([aria-disabled="true"])' },
  { what: "a sort button", path: () => statesAll(), selector: "#states-table thead .sort-btn", sizes: ["desktop", "tablet"] },
  { what: "a card's link", path: () => statesAll(), selector: "#states-table tbody .card-head a[href]" },
  { what: "a disclosure", path: () => pathOf("state-detail"), selector: "main .fold-panel > summary" },
  { what: "a solid button", path: () => pathOf("priorities"), selector: "main .btn-solid", solid: true },
  // Zoom lives in the viewer at 1100 px and under (mobile-state-detail; the tablet fold, integration-fixes-2),
  // so the page's own zoom toggle is desktop only. At tablet the toggle that is on is the Columns picker's
  // current preset on the States table (the viewer's toggle has its own entry below).
  { what: "a toggle that is on", path: () => pathOf("state-detail"), selector: 'main .ov-view .btn[aria-pressed="true"]', solid: true, sizes: ["desktop"] },
  {
    what: "a toggle that is on", path: () => statesAll(), selector: '.column-picker-panel:not([hidden]) .btn[data-preset][aria-pressed="true"]', solid: true, sizes: ["tablet"],
    prepare: async (page) => {
      const columns = await firstVisible(page.locator('main button[aria-expanded][aria-controls]:has-text("Columns")'));
      await columns.click();
      await expect(columns).toHaveAttribute("aria-expanded", "true");
    },
  },
  { what: "the List / Map switch", path: () => pathOf("app-graph"), selector: ".graph-pane-switch .tab:not([aria-current])", sizes: ["phone", "half-window"] },
  {
    what: "the viewer's buttons", path: () => pathOf("state-detail"), selector: ".viewer-dialog[open] .btn:not([aria-pressed])", sizes: ["phone", "tablet", "half-window"],
    prepare: async (page) => {
      await (await firstVisible(page.locator("[data-open-viewer]"))).click();
      await expect(page.locator(".viewer-dialog[open]")).toBeVisible();
    },
  },
  {
    what: "the viewer's toggle that is on", path: () => pathOf("state-detail"), selector: '.viewer-dialog[open] .btn[aria-pressed="true"]', sizes: ["phone", "tablet", "half-window"], solid: true,
    prepare: async (page) => {
      await (await firstVisible(page.locator("[data-open-viewer]"))).click();
      await expect(page.locator(".viewer-dialog[open]")).toBeVisible();
    },
  },
];

for (const p of PRESSABLE) {
  assertion(`polish.pressed-state ${p.what}`, p.sizes ?? SIZES, async (page) => {
    await open(page, p.path());
    if (p.prepare) await p.prepare(page);
    const target = await firstVisible(page.locator(p.selector));
    const soft = await tokenColour(page, "--verdigris-soft");
    const ink = await tokenColour(page, "--ink");
    const paperRaised = await tokenColour(page, "--paper-raised");
    // Text colour before the press, with the pointer already over the control (a hover may set it).
    await target.scrollIntoViewIfNeeded();
    await target.hover();
    await page.waitForTimeout(400); // past motion.css's colour fades (240 ms at most)
    const text = await style(target, "color");
    await whilePressed(page, target, async () => {
      if (p.solid) {
        await expect.poll(() => style(target, "background-color"), { message: `${p.what}: pressed, the ink fill` }).toBe(ink);
        await expect.poll(() => style(target, "color"), { message: `${p.what}: pressed, paper text` }).toBe(paperRaised);
      } else {
        await expect.poll(() => style(target, "background-color"), { message: `${p.what}: pressed, the soft verdigris fill` }).toBe(soft);
        await expect.poll(() => style(target, "border-top-color"), { message: `${p.what}: pressed, the ink border` }).toBe(ink);
        expect(await style(target, "color"), `${p.what}: pressed, the text colour unchanged`).toBe(text);
      }
    });
  });
}

// ---------- numbers ----------

const NUMBER_PAGES: readonly { view: string; path: () => string; cells: string }[] = [
  { view: "states-table", path: () => `${statesAll()}&cols=families,complexity`, cells: "#states-table td[data-raw]" },
  { view: "set", path: () => pathOf("set"), cells: "main table td.num" },
  { view: "flows-table", path: () => `${pathOf("flows-table")}?view=all`, cells: "#flows-table td[data-raw]" },
  { view: "viewport-compare", path: () => pathOf("viewport-compare"), cells: ".compare-table td[data-raw]" },
  { view: "progress", path: () => pathOf("progress"), cells: "main table td.num" },
];

assertion("polish.numbers", SIZES, async (page) => {
  for (const np of NUMBER_PAGES) {
    await open(page, np.path());
    const cells = await page.locator(np.cells).evaluateAll((els) => els
      .filter((e) => (e as HTMLElement).offsetParent !== null || getComputedStyle(e).display !== "none")
      .map((e) => ({ display: getComputedStyle(e).display, align: getComputedStyle(e).textAlign, numeric: getComputedStyle(e).fontVariantNumeric, text: (e.textContent ?? "").trim().slice(0, 30) })));
    if (cells.length === 0) continue; // a page with no value cell at this size (e.g. no measured member)
    for (const c of cells) {
      expect(c.numeric, `${np.view}: "${c.text}" uses tabular numerals`).toContain("tabular-nums");
      if (c.display === "table-cell") expect(c.align, `${np.view}: "${c.text}" is right-aligned in its table`).toBe("right");
    }
  }
  // Cards: tabular numerals for every count and value on them.
  await open(page, pathOf("states-table"));
  const cards = await page.locator(".card").evaluateAll((els) => els.map((e) => getComputedStyle(e).fontVariantNumeric));
  expect(cards.length, "the first view has cards").toBeGreaterThan(0);
  for (const n of cards) expect(n, "a card uses tabular numerals").toContain("tabular-nums");
});

// ---------- scroll room ----------

/** The bottom edge of what sticks to the top of the window now (the top bar, sticky table heads). */
function stickyBottom(page: Page): Promise<number> {
  return page.evaluate(() => {
    let bottom = 0;
    for (const e of document.querySelectorAll("body *")) {
      const cs = getComputedStyle(e);
      if (cs.position !== "sticky" && cs.position !== "fixed") continue;
      const r = e.getBoundingClientRect();
      // Stuck to the top now: its top is at its `top` offset, in the top third of the window (not a bar fixed
      // to the bottom, whose resolved `top` is a used length too), and it spans most of the width.
      if (r.height > 0 && r.top <= parseFloat(cs.top) + 1 && r.top >= -1 && r.top < window.innerHeight / 3 && r.width > window.innerWidth / 2) bottom = Math.max(bottom, r.bottom);
    }
    return bottom;
  });
}

assertion("polish.scroll-room", SIZES, async (page, size) => {
  // An in-page jump to an id low on the States page, then a keyboard move back up to a link above the window.
  await open(page, statesAll());
  const id = await page.evaluate(() => {
    // The lowest target on the page that the page can still scroll to the top of the window. From the
    // window's middle down (it was its lowest quarter): fix-round-2-judged moved the table, the page's
    // last ids, up into the first desktop screen.
    const room = document.documentElement.scrollHeight - window.innerHeight;
    const ids = [...document.querySelectorAll("main [id]")].filter((e) => {
      const top = e.getBoundingClientRect().top + window.scrollY;
      return e.getBoundingClientRect().height > 0 && top > window.innerHeight * 0.5 && top < room;
    });
    return ids.at(-1)?.id ?? null;
  });
  expect(id, "the States page has a jump target in the lower half of the first screen or below").toBeTruthy();
  await page.evaluate((i) => { location.hash = `#${i}`; }, id!);
  await page.waitForTimeout(100);
  const targetTop = await page.locator(`[id="${id}"]`).evaluate((e) => e.getBoundingClientRect().top);
  expect(targetTop, `the jump to #${id} lands below the sticky bars`).toBeGreaterThanOrEqual((await stickyBottom(page)) - 1);

  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const linkIndex = await page.evaluate(() => {
    const links = [...document.querySelectorAll("main a[href]")];
    return links.findLastIndex((a) => { const r = a.getBoundingClientRect(); return r.height > 0 && r.bottom < -40; });
  });
  // The nearest link above the window, so the move really scrolls (the first link on the page would land at
  // the top whatever the padding).
  expect(linkIndex, "a link above the window after scrolling to the end").toBeGreaterThanOrEqual(0);
  {
    const link = page.locator("main a[href]").nth(linkIndex);
    await link.focus();
    await page.waitForTimeout(100);
    const top = await link.evaluate((e) => e.getBoundingClientRect().top);
    expect(top, "a link focused from below lands below the sticky bars").toBeGreaterThanOrEqual((await stickyBottom(page)) - 1);
  }

  // The compare view: on a phone its member headers stick under the top bar.
  await open(page, pathOf("viewport-compare"));
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const cmp = await page.evaluate(() => {
    const els = [...document.querySelectorAll(".compare-table tbody a[href], .compare-table tbody button, .compare-table tbody summary")];
    return els.findLastIndex((a) => { const r = a.getBoundingClientRect(); return r.height > 0 && r.bottom < -40; });
  });
  if (cmp >= 0) {
    const el = page.locator(".compare-table tbody a[href], .compare-table tbody button, .compare-table tbody summary").nth(cmp);
    await el.focus();
    await page.waitForTimeout(100);
    const top = await el.evaluate((e) => e.getBoundingClientRect().top);
    expect(top, "a control focused in the compare table lands below its sticky member headers").toBeGreaterThanOrEqual((await stickyBottom(page)) - 1);
  }

  // The States table scrolling sideways (tablet: a table, narrower than its columns): a header's sort button
  // focused from the right lands right of the sticky state column.
  if (size === "tablet" || size === "desktop") {
    await open(page, `${statesAll()}&cols=${encodeURIComponent("items.controls,groupings.clusters,levels.minSteps,connectivity.outDegree,families,complexity")}`);
    const region = page.locator("#states-table").locator("xpath=..");
    const overflows = await region.evaluate((e) => e.scrollWidth > e.clientWidth + 20);
    if (overflows) {
      await region.evaluate((e) => { e.scrollLeft = e.scrollWidth; });
      const sticky = page.locator('#states-table tbody th[scope="row"]').first();
      const btn = page.locator('#states-table thead th[scope="col"] .sort-btn').nth(1);
      await btn.focus();
      await page.waitForTimeout(100);
      const [bl, sr] = [await btn.evaluate((e) => e.getBoundingClientRect().left), await sticky.evaluate((e) => e.getBoundingClientRect().right)];
      expect(bl, "a sort button focused from the right lands right of the sticky state column").toBeGreaterThanOrEqual(sr - 1);
    }
  }
});

// ---------- static image placeholders ----------

assertion("polish.placeholders-static", SIZES, async (page, size) => {
  const hover = HOVER.includes(size);
  for (const p of [pathOf("states-table"), pathOf("viewport-compare"), pathOf("state-detail"), pathOf("flow-detail")]) {
    await open(page, p);
    const found = await page.locator("img[data-thumb], img[data-shot], [data-skeleton], .skeleton").evaluateAll((els) => {
      const out: { what: string; anim: string; property: string; duration: string }[] = [];
      for (const img of els) {
        // The image and the frame its loading fill is painted on (and a skeleton itself).
        for (const e of img.tagName === "IMG" ? [img, img.parentElement!] : [img]) {
          const cs = getComputedStyle(e);
          out.push({ what: `${e.tagName.toLowerCase()}.${[...e.classList].join(".")}`, anim: cs.animationName, property: cs.transitionProperty, duration: cs.transitionDuration });
        }
      }
      return out;
    });
    for (const f of found) {
      expect(f.anim, `${p}: ${f.what} has no animation`).toBe("none");
      const durations = f.duration.split(",").map((d) => parseFloat(d));
      const moving = f.property.split(",").map((s) => s.trim()).filter((_, i) => (durations[i % durations.length] ?? 0) > 0);
      if (hover) {
        // motion.css lifts a thumbnail and pans a long page on hover (owner's picks); the fill never fades.
        expect(moving.filter((m) => m === "all" || m.startsWith("background")), `${p}: ${f.what}'s fill is static`).toEqual([]);
      } else {
        expect(moving, `${p}: ${f.what} has no transition on a touch screen`).toEqual([]);
      }
    }
  }
});

// ---------- one SnapshotTabs ----------

assertion("polish.snapshot-tabs", ["desktop"], async (page) => {
  // Source: each of the three pages renders the shared component and has no tabs markup of its own.
  for (const rel of ["ui/app/snapshots/[id]/states/page.tsx", "ui/app/snapshots/[id]/overview/page.tsx", "ui/app/graph/[id]/page.tsx"]) {
    const src = fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");
    expect(src, `${rel} imports SnapshotTabs`).toMatch(/import \{ SnapshotTabs \} from "@\/app\/components\/SnapshotTabs";/);
    expect(src, `${rel} renders it`).toMatch(/<SnapshotTabs id=\{id\}/);
    expect(src, `${rel} defines no snapshot tabs of its own`).not.toMatch(/Snapshot sections|function SnapshotTabs/);
  }
  // Rendered: three tabs, the current one marked, each href as the page wrote it before the story.
  const id = pageState("states-table").params.snapshotId;
  const e = encodeURIComponent(id);
  const cases: { path: string; current: string; hrefs: string[] }[] = [
    { path: `/snapshots/${e}/states`, current: "States", hrefs: [`/snapshots/${e}/states`, `/snapshots/${e}/overview`, `/graph/${e}`] },
    { path: `/snapshots/${e}/states?curves=none`, current: "States", hrefs: [`/snapshots/${e}/states`, `/snapshots/${e}/overview?curves=none`, `/graph/${e}`] },
    { path: `/snapshots/${e}/overview`, current: "App overview", hrefs: [`/snapshots/${e}/states`, `/snapshots/${e}/overview`, `/graph/${e}`] },
    { path: `/snapshots/${e}/overview?curves=none&per=viewport`, current: "App overview", hrefs: [`/snapshots/${e}/states?curves=none`, `/snapshots/${e}/overview?curves=none&per=viewport`, `/graph/${e}`] },
    { path: `/graph/${e}?curves=none`, current: "Graph", hrefs: [`/snapshots/${e}/states`, `/snapshots/${e}/overview`, `/graph/${e}`] },
  ];
  for (const c of cases) {
    await open(page, c.path);
    const tabs = page.locator('nav[aria-label="Snapshot sections"] .tab');
    await expect(tabs, c.path).toHaveCount(3);
    expect(await tabs.allTextContents(), c.path).toEqual(["States", "App overview", "Graph"].map((t) => expect.stringContaining(t)));
    expect(await tabs.evaluateAll((els) => els.map((a) => a.getAttribute("href"))), `${c.path}: hrefs`).toEqual(c.hrefs);
    await expect(page.locator('nav[aria-label="Snapshot sections"] .tab[aria-current="page"]'), c.path).toHaveText(c.current);
  }
});

// ---------- axe, hovering and pressing, light and dark ----------

for (const view of ROUTE_VIEWS) {
  assertion(`polish.axe-hover-pressed ${view}`, ["desktop", "phone"], async (page, size) => {
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await open(page, pathOf(view));
      if (size === "desktop") {
        // Hover a row that links somewhere, else a plain link.
        const row = page.locator("main tbody tr:has(a[href])");
        const hovered = (await row.count()) > 0 ? await firstVisible(row) : await firstVisible(page.locator("main a[href]"));
        await hovered.scrollIntoViewIfNeeded();
        await hovered.hover({ position: { x: 4, y: 4 } });
        expect(await axe(page, AXE_TAGS_WCAG22), `${view}, ${scheme}, hovering`).toEqual([]);
      }
      const pressable = page.locator('main :is(.btn, .tab, summary):not([aria-disabled="true"])');
      if ((await pressable.count()) > 0) {
        const target = await firstVisible(pressable).catch(() => null);
        if (target) {
          await whilePressed(page, target, async () => {
            expect(await axe(page, AXE_TAGS_WCAG22), `${view}, ${scheme}, pressing`).toEqual([]);
          });
        }
      }
    }
  });
}
