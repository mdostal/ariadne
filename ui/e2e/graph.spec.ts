// ui-graph-view: /graph/<snapshotId>, the App graph view (Cytoscape canvas, elkjs layout in a Web
// Worker, state list, details panel), on the production standalone build.
// Spec: .pHive/epics/ui-complexity-scoring/specs/ui-graph-view.feature
// ui-graph-color-filter (colour by, scope, curves, filters) is the last block of this file.
//
// global-setup.ts ran ui/e2e/fixtures/make-runs.ts (set A's desktop member is the crawled fixture graph,
// plus the synthetic xss-fixture snapshot). beforeAll adds two snapshots of its own and afterAll removes
// them: GRAPH_ID, a copy of set A's desktop graph with an unexplored and a partial state, a 'new-tab'
// edge, a self-loop, a 'left-app' edge to a known state, robots and excluded blocked edges, a dangling
// edge and one extra state reached only by an inferred-from-href edge; and EMPTY_ID, with no states.
//
// The canvas wrapper's data-* attributes mirror what Cytoscape drew (counts, line styles, selection,
// rendered node positions); the expectations below are computed from graph.json with the traversable
// rule restated (to != null and note null, 'inferred-from-href' or 'new-tab', both ends known).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page, type Worker } from "@playwright/test";
import type { Edge, Graph, State } from "../../src/model.ts";
import type { RunsSummary } from "./fixtures/make-runs";
import { E2E_RUNS, RUNS_SUMMARY } from "./env";
import { armXss, expectNoXss, HOSTILE_TEXT, JS_URL, XSS_SNAPSHOT_ID, XSS_STATE_ID } from "./fixtures/hostile";
import {
  BIN_FOLD, BIN_PAGE, GC_DESKTOP_ID, GC_EDGES, GC_SET_ID, GC_STATES, HOSTILE_ROUTE, NO_VALUE_WORDS, S, SETTINGS, TOP10, TOP25_COMPLETE,
} from "./fixtures/graph-color-set";
import { axe, axeViolationsSoFar, raw } from "./helpers";

test.describe.configure({ mode: "serial" });

const GRAPH_ID = "graphview-fixture-signed-out-desktop-20261123T000000Z";
const EMPTY_ID = "graphempty-fixture-signed-out-desktop-20261123T000000Z";
/** Over AppGraph's MAX_NODES (1,000): the canvas is not drawn, the list still works. */
const LARGE_ID = "graphlarge-fixture-signed-out-desktop-20261123T000000Z";
const LARGE_STATES = 1001;
/** graph.json that is not JSON, and one from another schema version: the designed "Could not read" panel. */
const CORRUPT_ID = "graphcorrupt-fixture-signed-out-desktop-20261123T000000Z";
const OLD_SCHEMA_ID = "graphv1-fixture-signed-out-desktop-20261123T000000Z";
const EXTRA_ID = "eeeeeeeeeeeeeeee";
/** perf-graph-layout-cache (t-047): a copy of GRAPH_ID's graph that the changed-hash test edits on disk. */
const CACHE_ID = "graphcache-fixture-signed-out-desktop-20261220T000000Z";
const DANGLING_ID = "ffffffffffffffff";

const runs = (): RunsSummary => JSON.parse(fs.readFileSync(RUNS_SUMMARY, "utf8")) as RunsSummary;
const graphOf = (id: string): Graph => JSON.parse(fs.readFileSync(path.join(E2E_RUNS, id, "graph.json"), "utf8")) as Graph;

// ---------- the rule, restated for the expectations ----------

const TRAVERSABLE_NOTES = new Set<string | null>([null, "inferred-from-href", "new-tab"]);
function drawnEdges(g: Graph): Edge[] {
  const ids = new Set(g.states.map((s) => s.id));
  return g.edges.filter((e) => e.to !== null && TRAVERSABLE_NOTES.has(e.note) && ids.has(e.from) && ids.has(e.to));
}
/** State ids within `hops` undirected steps of `id` over `edges`. */
function neighbourhood(edges: Edge[], id: string, hops: number): Set<string> {
  const inside = new Set([id]);
  let frontier = [id];
  for (let h = 0; h < hops; h++) {
    const next: string[] = [];
    for (const v of frontier) {
      for (const e of edges) {
        const w = e.from === v ? e.to : e.to === v ? e.from : null;
        if (w !== null && !inside.has(w)) {
          inside.add(w);
          next.push(w);
        }
      }
    }
    frontier = next;
  }
  return inside;
}
const routeCount = (g: Graph): number => new Set(g.states.map((s) => s.route)).size;
const plural = (n: number, one: string): string => `${n} ${n === 1 ? one : `${one}s`}`;

// ---------- page helpers ----------

const canvas = (page: Page) => page.locator("[data-graph-canvas]");
const item = (page: Page, stateId: string) => page.locator(`[data-graph-list] button[data-state-id="${stateId}"]`);

/** Opens /graph/<id> and waits until the worker layout is applied and the canvas mirror is filled. */
async function openGraph(page: Page, id: string): Promise<void> {
  const res = await page.goto(`/graph/${id}`);
  expect(res?.status()).toBe(200);
  await expect(canvas(page)).toHaveAttribute("data-layout", "ready", { timeout: 60_000 });
  await expect(canvas(page)).toHaveAttribute("data-state-nodes", /^\d+$/);
}

/**
 * Opens the "Explore" fold (pass 2, option C): colour by, scope, curves, filters, the neighbourhood hops
 * and the Nodes switch live in it. It opens by itself when the URL carries a colour, page scope or filter.
 */
async function openExplore(page: Page): Promise<void> {
  const fold = page.locator("[data-graph-explore]");
  if (!(await fold.evaluate((el) => (el as HTMLDetailsElement).open))) await fold.locator("> summary").click();
  await expect(fold).toHaveJSProperty("open", true);
}

async function positions(page: Page): Promise<Map<string, { x: number; y: number }>> {
  const json = (await canvas(page).getAttribute("data-node-positions")) ?? "[]";
  return new Map((JSON.parse(json) as [string, number, number][]).map(([id, x, y]) => [id, { x, y }]));
}

/** Clicks state `stateId` on the canvas at its rendered position. */
async function clickNode(page: Page, stateId: string): Promise<void> {
  await expect.poll(async () => (await positions(page)).has(stateId)).toBe(true);
  // Cytoscape ignores taps for 250 ms after a page scroll (its scrollingPage guard), and the colour and
  // filter controls (ui-graph-color-filter) put the canvas lower on the page: bring the whole canvas into
  // view first, then let that guard expire, so the click below needs no scroll.
  await canvas(page).evaluate((el) => el.scrollIntoView({ block: "center" }));
  await page.waitForTimeout(300);
  const p = (await positions(page)).get(stateId)!;
  await canvas(page).click({ position: { x: p.x, y: p.y } });
  await expect(canvas(page)).toHaveAttribute("data-selected", stateId);
}

async function outsideIds(page: Page): Promise<string[]> {
  return (await page.locator('[data-graph-list] button[data-outside="true"]').evaluateAll((els) => els.map((e) => e.getAttribute("data-state-id") ?? ""))).sort();
}

const SCHEMES = ["light", "dark"] as const;
async function expectAxeClean(page: Page, what: string): Promise<void> {
  for (const colorScheme of SCHEMES) {
    await page.emulateMedia({ colorScheme });
    expect(await axe(page), `${what} (${colorScheme})`).toEqual([]);
  }
  await page.emulateMedia({ colorScheme: "light" });
}

// ---------- fixtures ----------

let base: Graph;
let synthetic: Graph;

test.beforeAll(() => {
  base = graphOf(runs().fixture.id);
  const g = structuredClone(base);
  g.snapshot.id = GRAPH_ID;
  g.snapshot.crawlSet = null;
  const [s0, s1, s2] = g.states;
  const last = g.states[g.states.length - 1];
  const beforeLast = g.states[g.states.length - 2];
  last.explored = false;
  beforeLast.actionsCapped = 2;
  const edge = (over: Partial<Edge>): Edge => ({
    from: s1.id, to: null, action: { type: "click", controlKey: null, value: null }, label: "click link \"x\"", activated: false, risk: null, targetUrl: null, note: null, ...over,
  });
  g.states.push({ ...structuredClone(s2), id: EXTRA_ID, route: "/inferred-only", title: "Reached by an inferred link only", parent: s0.id, depth: 1 } as State);
  g.edges.push(
    edge({ to: s2.id, note: "new-tab", activated: true, label: 'click link "Docs (new tab)"' }),
    edge({ from: s2.id, to: s2.id, activated: true, label: 'click button "Refresh"' }),
    edge({ to: s0.id, note: "left-app", activated: true, label: 'click link "Leave"' }),
    edge({ risk: "robots", note: "robots.txt disallows /private", label: 'click link "Private"', targetUrl: "https://example.com/private" }),
    edge({ from: s2.id, risk: "excluded", note: "route excluded by config", label: 'click link "Admin"', targetUrl: "/admin" }),
    edge({ to: DANGLING_ID, activated: true, label: 'click link "Gone"' }),
    edge({ from: s0.id, to: EXTRA_ID, note: "inferred-from-href", label: 'click link "Inferred only"', targetUrl: "http://127.0.0.1/inferred-only" }),
  );
  synthetic = g;
  const write = (id: string, graph: Graph) => {
    const dir = path.join(E2E_RUNS, id);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(dir, "graph.json"), JSON.stringify(graph));
  };
  write(GRAPH_ID, g);
  write(CACHE_ID, { ...structuredClone(g), snapshot: { ...structuredClone(g.snapshot), id: CACHE_ID } });
  const empty = structuredClone(base);
  empty.snapshot.id = EMPTY_ID;
  empty.snapshot.crawlSet = null;
  empty.states = [];
  empty.edges = [];
  write(EMPTY_ID, empty);
  const large = structuredClone(base);
  large.snapshot.id = LARGE_ID;
  large.snapshot.crawlSet = null;
  large.states = Array.from({ length: LARGE_STATES }, (_, i) => ({
    ...structuredClone(base.states[i % base.states.length]), id: i.toString(16).padStart(16, "0"), route: `/r${i % 50}`, title: `Large ${i}`,
    parent: i === 0 ? null : "0000000000000000", depth: i === 0 ? 0 : 1, controls: [], screenshot: null,
  }));
  large.edges = large.states.slice(1).map((st) => ({
    from: "0000000000000000", to: st.id, action: { type: "click" as const, controlKey: null, value: null }, label: "x", activated: true, risk: null, targetUrl: null, note: null,
  }));
  write(LARGE_ID, large);
  const corruptDir = path.join(E2E_RUNS, CORRUPT_ID);
  fs.mkdirSync(corruptDir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(corruptDir, "graph.json"), '{"schemaVersion": 2, "states": [');
  const oldSchema = structuredClone(base);
  oldSchema.snapshot.id = OLD_SCHEMA_ID;
  oldSchema.snapshot.crawlSet = null;
  (oldSchema.snapshot as { schemaVersion: number }).schemaVersion = 1;
  write(OLD_SCHEMA_ID, oldSchema);
});

test.afterAll(() => {
  for (const id of [GRAPH_ID, EMPTY_ID, LARGE_ID, CORRUPT_ID, OLD_SCHEMA_ID, CACHE_ID]) fs.rmSync(path.join(E2E_RUNS, id), { recursive: true, force: true });
});

// ---------- AC1 ----------

test.describe("nodes, compounds, summary and the layout worker", () => {
  test("one node per state, one compound per route, the summary, and a Web Worker runs the elk layout", async ({ page }) => {
    const { fixture } = runs();
    const workers: Worker[] = [];
    page.on("worker", (w) => workers.push(w));
    await openGraph(page, fixture.id);
    const edges = drawnEdges(base);
    await expect(canvas(page)).toHaveAttribute("data-state-nodes", String(base.states.length));
    await expect(canvas(page)).toHaveAttribute("data-route-nodes", String(routeCount(base)));
    await expect(page.locator("[data-graph-summary]")).toHaveText(`${plural(base.states.length, "state")}, ${plural(edges.length, "edge")}`);
    expect(workers.length, "a Web Worker was created").toBeGreaterThan(0);
    expect(workers.some((w) => new URL(w.url()).origin === new URL(page.url()).origin), "the worker is same-origin").toBe(true);
    // Every state node got a position from the worker layout, inside the canvas.
    const box = (await canvas(page).boundingBox())!;
    const pos = await positions(page);
    expect([...pos.keys()].sort()).toEqual(base.states.map((s) => s.id).sort());
    for (const [id, p] of pos) {
      expect(Number.isFinite(p.x) && Number.isFinite(p.y), id).toBe(true);
      expect(p.x >= 0 && p.x <= box.width && p.y >= 0 && p.y <= box.height, `${id} inside the canvas`).toBe(true);
    }
    await expect(page.locator("[data-graph-status]")).toContainText(`Laid out ${plural(base.states.length, "state")}`);
    // The canvas has a text alternative naming the counts.
    await expect(canvas(page)).toHaveAttribute("role", "img");
    await expect(canvas(page)).toHaveAttribute("aria-label", new RegExp(`${plural(base.states.length, "state")} in ${plural(routeCount(base), "route")} and ${plural(edges.length, "edge")}`));
    // Snapshot tabs: the graph is the current one, and States and App overview link to this snapshot.
    const tabs = page.getByRole("navigation", { name: "Snapshot sections" });
    await expect(tabs.getByRole("link", { name: "Graph" })).toHaveAttribute("aria-current", "page");
    await expect(tabs.getByRole("link", { name: "States" })).toHaveAttribute("href", `/snapshots/${fixture.id}/states`);
  });

  test("the States table and the App overview link to the graph", async ({ page }) => {
    const { fixture } = runs();
    for (const p of [`/snapshots/${fixture.id}/states`, `/snapshots/${fixture.id}/overview`]) {
      await page.goto(p);
      await expect(page.getByRole("navigation", { name: "Snapshot sections" }).getByRole("link", { name: "Graph" })).toHaveAttribute("href", `/graph/${fixture.id}`);
    }
  });

  test("an empty snapshot reads 'This snapshot has no states.' and starts no worker", async ({ page }) => {
    const workers: Worker[] = [];
    page.on("worker", (w) => workers.push(w));
    const res = await page.goto(`/graph/${EMPTY_ID}`);
    expect(res?.status()).toBe(200);
    await expect(page.locator("[data-graph-empty]")).toHaveText("This snapshot has no states.");
    await expect(page.locator("[data-graph-summary]")).toHaveText("0 states, 0 edges");
    await expect(canvas(page)).toHaveCount(0);
    expect(workers).toEqual([]);
    await expectAxeClean(page, "empty graph");
  });

  test("past the canvas limit the graph is not drawn and starts no worker; the list and details still work", async ({ page }) => {
    const workers: Worker[] = [];
    page.on("worker", (w) => workers.push(w));
    const res = await page.goto(`/graph/${LARGE_ID}`);
    expect(res?.status()).toBe(200);
    await expect(canvas(page)).toHaveAttribute("data-layout", "too-large");
    await expect(page.locator("[data-graph-status]")).toContainText(`too large to draw here: 1,001 states and 1,000 edges`);
    await expect(page.locator("[data-graph-list] button")).toHaveCount(LARGE_STATES);
    await page.locator("[data-graph-search]").fill("Large 777");
    await page.locator("[data-graph-search]").press("Enter");
    await expect(page.locator('[data-graph-details] [data-fact="title"]')).toHaveText("Large 777");
    await expect(page.getByRole("button", { name: "Fit" })).toBeDisabled();
    expect(workers).toEqual([]);
  });
});

test.describe("unreadable graph", () => {
  test("a corrupt graph.json and one from another schema version show the designed error panel, never a 500", async ({ page }) => {
    for (const id of [CORRUPT_ID, OLD_SCHEMA_ID]) {
      const workers: Worker[] = [];
      page.on("worker", (w) => workers.push(w));
      const res = await page.goto(`/graph/${id}`);
      expect(res?.status(), id).toBe(200);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Could not read this snapshot");
      await expect(page.getByRole("region", { name: "Error" })).toContainText("damaged");
      await expect(page.getByRole("link", { name: "Retry" })).toHaveAttribute("href", `/graph/${id}`);
      // The page's back link and the panel's "Back to Sets" button both go to the Sets tab (pass 1).
      const backs = page.getByRole("link", { name: "Back to Sets" });
      expect(await backs.count()).toBeGreaterThan(0);
      for (const href of await backs.evaluateAll((els) => els.map((e) => e.getAttribute("href")))) expect(href).toBe("/sets");
      await expect(canvas(page)).toHaveCount(0);
      expect(workers, id).toEqual([]);
      await expectAxeClean(page, `unreadable graph ${id}`);
    }
  });
});

// ---------- AC2 ----------

test.describe("edges and the inferred toggle", () => {
  test("exactly the traversable edges are drawn; performed solid, inferred dashed; the toggle hides and shows inferred edges", async ({ page }) => {
    await openGraph(page, GRAPH_ID);
    const edges = drawnEdges(synthetic);
    const inferred = edges.filter((e) => e.note === "inferred-from-href").length;
    const performed = edges.length - inferred;
    expect(inferred).toBeGreaterThan(0);
    // Sanity on the fixture: some edges are not traversable (blocked, budget, left-app, dangling).
    expect(synthetic.edges.length - edges.length).toBeGreaterThan(5);
    await expect(page.locator("[data-graph-summary]")).toHaveText(`${plural(synthetic.states.length, "state")}, ${plural(edges.length, "edge")}`);
    const c = canvas(page);
    await expect(c).toHaveAttribute("data-edges", String(edges.length));
    await expect(c).toHaveAttribute("data-performed-line", "solid");
    await expect(c).toHaveAttribute("data-inferred-line", "dashed");
    // Pass 2 (option C): inferred edges start hidden; the toggle beside the hotspots shows them.
    const toggle = page.getByRole("checkbox", { name: /Show inferred edges/ });
    await expect(toggle).not.toBeChecked();
    await expect(c).toHaveAttribute("data-visible-inferred", "0");
    await expect(c).toHaveAttribute("data-visible-edges", String(performed));
    await expect(c).toHaveAttribute("data-edges", String(edges.length));

    await toggle.check();
    await expect(c).toHaveAttribute("data-visible-inferred", String(inferred));
    await expect(c).toHaveAttribute("data-visible-edges", String(edges.length));
    await toggle.uncheck();
    await expect(c).toHaveAttribute("data-visible-inferred", "0");
    await expect(c).toHaveAttribute("data-visible-edges", String(performed));
  });

  test("blocked, budget, left-app and dangling edges are listed in the details panel, never drawn", async ({ page }) => {
    await openGraph(page, GRAPH_ID);
    const s1 = synthetic.states[1];
    await item(page, s1.id).click();
    const blocked = page.locator("[data-graph-details] [data-blocked] li");
    const texts = await blocked.allInnerTexts();
    const own = synthetic.edges.filter((e) => e.from === s1.id && !drawnEdges(synthetic).includes(e));
    expect(texts.length).toBe(own.length);
    expect(texts.some((t) => t.startsWith("robots") && t.includes('click link "Private"') && t.includes("robots.txt disallows /private"))).toBe(true);
    expect(texts.some((t) => t.startsWith("left-app") && t.includes('click link "Leave"'))).toBe(true);
    expect(texts.some((t) => t.startsWith("target not in graph") && t.includes('click link "Gone"'))).toBe(true);
    for (const e of own.filter((x) => x.risk !== null)) expect(texts.some((t) => t.startsWith(e.risk!)), e.label).toBe(true);
  });
});

// ---------- AC3 ----------

test.describe("focus and neighbourhood", () => {
  test("a canvas click dims everything outside the 1-hop neighbourhood, 2 hops widens it, Escape restores", async ({ page }) => {
    await openGraph(page, GRAPH_ID);
    const edges = drawnEdges(synthetic);
    const all = synthetic.states.map((s) => s.id);
    const target = synthetic.states[1];
    await clickNode(page, target.id);
    const hood1 = neighbourhood(edges, target.id, 1);
    const out1 = all.filter((id) => !hood1.has(id)).sort();
    expect(out1.length, "the fixture leaves some state outside 1 hop").toBeGreaterThan(0);
    await expect(canvas(page)).toHaveAttribute("data-dimmed", String(out1.length));
    expect(await outsideIds(page)).toEqual(out1);
    await expect(item(page, target.id)).toHaveAttribute("aria-current", "true");

    // The details panel: route, title, discovery depth, coverage.
    const d = page.locator("[data-graph-details]");
    await expect(d.locator('[data-fact="route"]')).toHaveText(target.route);
    await expect(d.locator('[data-fact="title"]')).toHaveText(target.title);
    await expect(d.locator('[data-fact="depth"]')).toHaveText(String(target.depth));
    await expect(d.locator('[data-fact="coverage"]')).toHaveText("complete");
    await expect(d.locator("[data-blocked] li").first()).toBeVisible();

    await openExplore(page);
    await page.getByRole("radio", { name: "2 hops" }).check();
    const hood2 = neighbourhood(edges, target.id, 2);
    const out2 = all.filter((id) => !hood2.has(id)).sort();
    await expect(canvas(page)).toHaveAttribute("data-dimmed", String(out2.length));
    expect(await outsideIds(page)).toEqual(out2);

    await page.keyboard.press("Escape");
    await expect(canvas(page)).toHaveAttribute("data-selected", "");
    await expect(canvas(page)).toHaveAttribute("data-dimmed", "0");
    expect(await outsideIds(page)).toEqual([]);
    await expect(page.locator("[data-details-empty]")).toBeVisible();
  });

  test("coverage borders: the partial and unexplored states read so in the details panel", async ({ page }) => {
    await openGraph(page, GRAPH_ID);
    const unexplored = synthetic.states[synthetic.states.length - 2]; // the original last state (EXTRA_ID was pushed after it)
    const partial = synthetic.states[synthetic.states.length - 3];
    await item(page, unexplored.id).click();
    await expect(page.locator('[data-graph-details] [data-fact="coverage"]')).toHaveText("unexplored");
    await item(page, partial.id).click();
    await expect(page.locator('[data-graph-details] [data-fact="coverage"]')).toHaveText("partial");
    // The verdict above the graph (from 721 px; the phone layout draws its copy in the List pane).
    await expect(page.locator(".graph-verdict-wide [data-partial]")).toContainText("Partial crawl.");
  });

  test("the neighbourhood counts inferred edges while they are hidden", async ({ page }) => {
    await openGraph(page, GRAPH_ID);
    await page.getByRole("checkbox", { name: /Show inferred edges/ }).uncheck();
    await expect(canvas(page)).toHaveAttribute("data-visible-inferred", "0");
    // EXTRA_ID's only link is an inferred-from-href edge from the start state.
    await item(page, EXTRA_ID).focus();
    await page.keyboard.press("Enter");
    await expect(canvas(page)).toHaveAttribute("data-selected", EXTRA_ID);
    const start = synthetic.states[0].id;
    await expect(item(page, start)).not.toHaveAttribute("data-outside", "true");
    const hood = neighbourhood(drawnEdges(synthetic), EXTRA_ID, 1);
    expect(hood.has(start)).toBe(true);
    await expect(canvas(page)).toHaveAttribute("data-dimmed", String(synthetic.states.length - hood.size));
  });
});

test.describe("Escape with focus in the details panel", () => {
  test("focus moves to the cleared state's list row, or to the search field when a search hides it", async ({ page }) => {
    await openGraph(page, GRAPH_ID);
    const target = synthetic.states[1];
    const open = page.locator("[data-open-state]");
    await item(page, target.id).click();
    await open.focus();
    await page.keyboard.press("Escape");
    await expect(page.locator("[data-details-empty]")).toBeVisible();
    await expect(item(page, target.id)).toBeFocused();
    await expect(item(page, target.id)).toHaveAttribute("tabindex", "0");

    // Selected, then a search that hides its row: Escape from "Open state" lands on the search field.
    await item(page, target.id).click();
    await page.locator("[data-graph-search]").fill("/inferred-only");
    await expect(item(page, target.id)).toHaveCount(0);
    await open.focus();
    await page.keyboard.press("Escape");
    await expect(page.locator("[data-details-empty]")).toBeVisible();
    await expect(page.locator("[data-graph-search]")).toBeFocused();

    // Escape elsewhere (the inferred toggle) clears the selection and leaves focus where it was.
    await item(page, EXTRA_ID).click();
    const toggle = page.getByRole("checkbox", { name: /Show inferred edges/ });
    await toggle.focus();
    await page.keyboard.press("Escape");
    await expect(canvas(page)).toHaveAttribute("data-selected", "");
    await expect(toggle).toBeFocused();
  });
});

// ---------- AC4 ----------

test.describe("keyboard parity", () => {
  test("Tab into the list, search by route, Enter selects and opens details; arrows move; Enter on 'Open state' navigates", async ({ page }) => {
    const { fixture } = runs();
    await openGraph(page, fixture.id);
    const target = base.states.find((s) => s.route === "/pricing")!;
    const search = page.locator("[data-graph-search]");
    await page.locator("body").press("Tab"); // skip link first
    for (let i = 0; i < 40 && !(await search.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
    await expect(search).toBeFocused();
    await page.keyboard.type("/pricing");
    const listed = page.locator("[data-graph-list] button");
    await expect(listed).toHaveCount(base.states.filter((s) => s.route.includes("/pricing") || s.title.toLowerCase().includes("/pricing")).length);
    await page.keyboard.press("Enter");
    await expect(canvas(page)).toHaveAttribute("data-selected", target.id);
    await expect(page.locator('[data-graph-details] [data-fact="route"]')).toHaveText("/pricing");

    // Arrow keys move through the (cleared) list; Enter selects the focused state.
    await search.fill("");
    await search.press("ArrowDown");
    await expect(listed.first()).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(listed.nth(1)).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(listed.first()).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    const second = await listed.nth(1).getAttribute("data-state-id");
    await expect(canvas(page)).toHaveAttribute("data-selected", second!);

    const open = page.locator("[data-open-state]");
    for (let i = 0; i < 15 && !(await open.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
    await expect(open).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`/snapshots/${fixture.id}/states/${second}$`));
  });
});

// ---------- AC5 ----------

test.describe("accessibility", () => {
  test("axe is clean in the loaded (inferred off), focused and inferred-on states, in light and dark; the legends are present", async ({ page }) => {
    const before = axeViolationsSoFar();
    await openGraph(page, GRAPH_ID);
    const legend = page.locator("[data-graph-legend]");
    await expect(legend.locator('[data-legend="shape"]')).toContainText("start");
    await expect(legend.locator('[data-legend="shape"]')).toContainText("dead end");
    await expect(legend.locator('[data-legend="shape"]')).toContainText("other state");
    await expect(legend.locator('[data-legend="border"]')).toContainText("solid border: complete");
    await expect(legend.locator('[data-legend="border"]')).toContainText("dashed border: partial");
    await expect(legend.locator('[data-legend="border"]')).toContainText("dotted border: unexplored");
    await expect(legend.locator('[data-legend="edge"]')).toContainText("solid: performed");
    await expect(legend.locator('[data-legend="edge"]')).toContainText("dashed: inferred");
    await expectAxeClean(page, "graph loaded");

    await clickNode(page, synthetic.states[1].id);
    await expectAxeClean(page, "graph focused");

    // Pass 2: inferred edges start hidden, so "loaded" above is the inferred-off state; this is the other.
    await page.getByRole("checkbox", { name: /Show inferred edges/ }).check();
    await expect(canvas(page)).not.toHaveAttribute("data-visible-inferred", "0");
    await expectAxeClean(page, "graph inferred on");
    expect(axeViolationsSoFar() - before, "ui.axe_violations.graph_view").toBe(0);
  });
});

// ---------- AC6 ----------

test.describe("guards", () => {
  // (A bare "/graph/.." or "/graph/%2E%2E" is normalized by the URL parser to "/", the Crawl sets page.)
  test("a non-loopback Host gets 403; '..', unknown and malformed ids get 404", async ({ page }) => {
    const { fixture } = runs();
    expect((await raw({ path: `/graph/${fixture.id}`, headers: { Host: "evil.example" } })).status).toBe(403);
    for (const p of [
      "/graph/..%2Fx", "/graph/..%2F..%2Fhome", "/graph/%2E%2E%2Fx", "/graph/fixture..signed-out-desktop-20261123T000000Z",
      "/graph/nope-signed-out-desktop-20990101T000000Z", `/graph/${"a".repeat(300)}`, "/graph/.hidden",
    ]) {
      const res = await raw({ path: p });
      expect(res.status, p).toBe(404);
    }
    // The 404 page names no id (Next's router payload carries the URL, but no visible text does).
    await page.goto("/graph/nope-signed-out-desktop-20990101T000000Z");
    await expect(page.locator("main")).not.toContainText("nope-signed-out");
  });
});

// ---------- pass 2: the verdict, the hub, the route graph ----------

test.describe("pass 2 (option C): the verdict, the hotspots and the route graph", () => {
  /** The hub as lib/verdicts.ts hotspots finds it: the most distinct states one drawn edge away; ties keep file order. */
  function hubOf(g: Graph): { state: State; out: number } {
    const out = new Map<string, Set<string>>();
    for (const e of drawnEdges(g)) {
      if (!e.to || e.to === e.from) continue;
      if (!out.has(e.from)) out.set(e.from, new Set());
      out.get(e.from)!.add(e.to);
    }
    let best: { state: State; out: number } | null = null;
    for (const st of g.states) {
      const n = out.get(st.id)?.size ?? 0;
      if (n > 0 && (best === null || n > best.out)) best = { state: st, out: n };
    }
    return best!;
  }

  test("the verdict names the hub; the hub chip selects it; the hub is marked by shape and words, not colour", async ({ page }) => {
    await openGraph(page, GRAPH_ID);
    const { state: hub, out } = hubOf(synthetic);
    const verdict = page.getByRole("region", { name: "Graph verdict" });
    const sentence = verdict.locator("[data-verdict-sentence]");
    await expect(sentence).toContainText(`${hub.route}${hub.id === synthetic.states[0].id ? " (start)" : ""} is the hub: ${out} of ${synthetic.states.length} states`);
    // The same data gives the same sentence on a reload.
    const once = await sentence.innerText();
    await openGraph(page, GRAPH_ID);
    await expect(sentence).toHaveText(once);
    // Canvas: a double outline ring and "hub ·" in the label. List: a "hub" tag on the row.
    await expect(canvas(page)).toHaveAttribute("data-hub", new RegExp(`^${hub.id} double hub · `));
    await expect(item(page, hub.id).locator("[data-hub-tag]")).toHaveText("hub");
    await expect(page.locator("[data-legend-hub]")).toContainText("double ring");
    await page.locator('[data-hotspot="hub"]').click();
    await expect(canvas(page)).toHaveAttribute("data-selected", hub.id);
    await expect(page.locator('[data-hotspot="hub"]')).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator('[data-graph-details] [data-fact="shape"]')).toContainText("hub (double ring)");
  });

  test("Explore folds colour, filters and hops; the search stays outside it; Nodes: Routes draws the tall route graph", async ({ page }) => {
    await openGraph(page, GRAPH_ID);
    const explore = page.locator("[data-graph-explore]");
    await expect(explore).toHaveJSProperty("open", false);
    await expect(page.locator("[data-graph-search]")).toBeVisible();
    await expect(page.getByRole("radio", { name: "2 hops" })).toBeHidden();
    await openExplore(page);
    await expect(page.getByRole("radio", { name: "2 hops" })).toBeVisible();
    await page.locator('[data-nodes="routes"]').check();
    const routes = page.locator("[data-route-graph]");
    await expect(routes).toBeVisible();
    const routeCount = new Set(synthetic.states.map((st) => st.route)).size;
    await expect(routes.locator("svg[data-route-nodes]")).toHaveAttribute("data-route-nodes", String(routeCount));
    await expect(page.locator("[data-route-list] li")).toHaveCount(routeCount);
    await expect(page.locator("[data-route-list]")).toContainText("hub");
    // Pass 3: the choice is kept in the URL, so a reload (or a shared link) keeps the route graph.
    await expect(page).toHaveURL(/[?&]nodes=routes(&|$)/);
    await page.reload();
    await expect(page.locator('[data-nodes="routes"]')).toBeChecked();
    await expect(routes).toBeVisible();
    // Back to states: the canvas returns, and the URL says so.
    await page.locator('[data-nodes="states"]').check();
    await expect(routes).toHaveCount(0);
    await expect(canvas(page)).toBeVisible();
    await expect(page).toHaveURL(/[?&]nodes=states(&|$)/);
    // A colour in the URL opens Explore by itself.
    await page.goto(`/graph/${GRAPH_ID}?scope=page`);
    await expect(page.locator("[data-graph-explore]")).toHaveJSProperty("open", true);
  });

  // mobile-app-graph (mobile addendum 3.1): the phone layout opens on the List pane; the Routes graph shows
  // when chosen, in the Map pane. The phone's own assertions are ui/e2e/mobile/app-graph.spec.ts.
  test("on a phone the list is the default pane, the verdict tops it, and the route graph shows when chosen", async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    try {
      const page = await context.newPage();
      const res = await page.goto(`/graph/${GRAPH_ID}`);
      expect(res?.status()).toBe(200);
      await expect(page.locator("[data-graph-list]")).toBeVisible();
      await expect(page.locator("[data-route-graph]")).toHaveCount(0);
      await expect(canvas(page)).toBeHidden();
      await expect(page.locator(".graph-list [data-verdict-sentence]")).toBeVisible();
      // The hotspots sit in View options, closed on load.
      await expect(page.locator('[data-hotspot="hub"]')).toBeHidden();
      await page.locator("[data-view-options] > summary").click();
      await expect(page.locator('[data-hotspot="hub"]')).toBeVisible();
      // An explicit Nodes choice shows the route graph in the Map pane.
      await page.goto(`/graph/${GRAPH_ID}?nodes=routes&pane=map`);
      await expect(page.locator("[data-route-graph]")).toBeVisible();
      await expect(page.locator("[data-graph-list]")).toBeHidden();
    } finally {
      await context.close();
    }
  });

  test("at 720 (the phone layout) the list comes first; in the Map pane Skip to graph reaches the canvas", async ({ page }) => {
    await page.setViewportSize({ width: 720, height: 900 });
    await page.goto(`/graph/${GRAPH_ID}`);
    await expect(page.locator("[data-graph-list]")).toBeVisible();
    await expect(canvas(page)).toBeHidden();
    // Not laid out while the List pane hides it (app-graph.phone.layout-on-show).
    await expect(canvas(page)).toHaveAttribute("data-layout", "idle");
    await page.locator('[data-pane-link="map"]').click();
    await expect(page).toHaveURL(/[?&]pane=map(&|$)/);
    await expect(canvas(page)).toHaveAttribute("data-layout", "ready", { timeout: 60_000 });
    await expect(page.locator("[data-graph-list]")).toBeHidden();
    const skip = page.locator("[data-skip-graph]");
    await skip.focus();
    await expect(skip).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/#graph-drawing$/);
    await expect(page.locator("#graph-drawing")).toBeFocused();
  });
});

// ---------- SEC MOD-1 ----------

test.describe("[SEC MOD-1] hostile crawled text", () => {
  test("the hostile state's title and route render as literal text; a javascript: target stays plain text", async ({ page }) => {
    armXss(page);
    await openGraph(page, XSS_SNAPSHOT_ID);
    const g = graphOf(XSS_SNAPSHOT_ID);
    const hostile = g.states.find((s) => s.id === XSS_STATE_ID)!;
    await expect(item(page, XSS_STATE_ID)).toContainText(HOSTILE_TEXT);
    await item(page, XSS_STATE_ID).click();
    const d = page.locator("[data-graph-details]");
    await expect(d.locator('[data-fact="title"]')).toHaveText(HOSTILE_TEXT);
    await expect(d.locator('[data-fact="route"]')).toHaveText(hostile.route);
    await expect(d.locator("[data-blocked]")).toContainText(JS_URL);
    // No javascript: link anywhere; every crawled link is http(s) with rel="noopener noreferrer".
    await expect(page.locator('a[href^="javascript:" i]')).toHaveCount(0);
    const links = await d.locator("a[href]").evaluateAll((els) => els.map((e) => ({ href: e.getAttribute("href") ?? "", rel: e.getAttribute("rel") })));
    const crawled = links.filter((l) => !l.href.startsWith("/"));
    expect(crawled.length).toBeGreaterThan(0);
    for (const l of crawled) {
      expect(/^https?:\/\//.test(l.href), l.href).toBe(true);
      expect(l.rel, l.href).toBe("noopener noreferrer");
    }
    await expectAxeClean(page, "hostile graph");
    await expectNoXss(page, { shown: [HOSTILE_TEXT, hostile.route, JS_URL] });
  });
});

// ---------- SEC MAJ-1 ----------

function directives(csp: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const part of csp.split(";")) {
    const [name, ...values] = part.trim().split(/\s+/);
    if (name) out.set(name.toLowerCase(), values);
  }
  return out;
}

test.describe("[SEC MAJ-1] CSP", () => {
  test("the graph page's CSP is ui-scaffold-guards' policy plus worker-src 'self' and the demo host's frame-src only", async () => {
    const { fixture } = runs();
    const res = await raw({ path: `/graph/${fixture.id}`, headers: { Accept: "text/html" } });
    expect(res.status).toBe(200);
    const d = directives(res.headers["content-security-policy"] as string);
    const nonce = (d.get("script-src") ?? [])[1];
    expect(nonce).toMatch(/^'nonce-[A-Za-z0-9+/=]{16,}'$/);
    // motion-offer-page (D8 amended): frame-src is exactly the motion demo host's loopback origin.
    const frame = d.get("frame-src") ?? [];
    expect(frame).toHaveLength(1);
    expect(frame[0]).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(Object.fromEntries(d)).toEqual({
      "default-src": ["'self'"],
      "script-src": ["'self'", nonce],
      "style-src": ["'self'", nonce],
      "img-src": ["'self'"],
      "font-src": ["'self'"],
      "connect-src": ["'self'"],
      "worker-src": ["'self'"],
      "frame-src": [frame[0]],
      "object-src": ["'none'"],
      "base-uri": ["'none'"],
      "form-action": ["'self'"],
      "frame-ancestors": ["'none'"],
    });
  });

  test("load, worker layout, select, 2 hops, toggle and fit raise no CSP violation", async ({ page }) => {
    const violations: string[] = [];
    page.on("console", (m) => {
      if (/Content Security Policy|Content-Security-Policy/i.test(m.text())) violations.push(m.text());
    });
    page.on("pageerror", (e) => violations.push(`pageerror: ${e.message}`));
    await page.addInitScript(() => {
      document.addEventListener("securitypolicyviolation", (e) => console.error(`Content-Security-Policy violation: ${e.violatedDirective} ${e.blockedURI}`));
    });
    await openGraph(page, GRAPH_ID);
    await clickNode(page, synthetic.states[1].id);
    await openExplore(page);
    await page.getByRole("radio", { name: "2 hops" }).check();
    await page.getByRole("checkbox", { name: /Show inferred edges/ }).check();
    await page.getByRole("checkbox", { name: /Show inferred edges/ }).uncheck();
    await page.getByRole("button", { name: "Fit" }).click();
    // Window resizes: Cytoscape resizes its canvases through the CSSOM, never a style attribute.
    for (const size of [{ width: 800, height: 700 }, { width: 1920, height: 1080 }, { width: 800, height: 700 }]) {
      await page.setViewportSize(size);
      await expect(canvas(page)).toHaveAttribute("data-layout", "ready");
      // Fit until Cytoscape has picked up the new size: every node then lies inside the resized canvas.
      await expect.poll(async () => {
        await page.getByRole("button", { name: "Fit" }).click();
        const box = (await canvas(page).boundingBox())!;
        return [...(await positions(page)).values()].every((p) => p.x >= 0 && p.x <= box.width && p.y >= 0 && p.y <= box.height);
      }).toBe(true);
    }
    await page.keyboard.press("Escape");
    await expect(canvas(page)).toHaveAttribute("data-selected", "");
    // Cytoscape's own <style> element was never inserted (the nonce CSP would have blocked it): the id it
    // looks for is the component's hidden marker.
    await expect(page.locator("style#__________cytoscape_stylesheet")).toHaveCount(0);
    await expect(page.locator("span#__________cytoscape_stylesheet")).toHaveCount(1);
    expect(violations).toEqual([]);
  });

  test("a cached second visit (positions read from IndexedDB) raises no CSP violation (t-047)", async ({ page }) => {
    const violations: string[] = [];
    page.on("console", (m) => {
      if (/Content Security Policy|Content-Security-Policy/i.test(m.text())) violations.push(m.text());
    });
    page.on("pageerror", (e) => violations.push(`pageerror: ${e.message}`));
    await page.addInitScript(() => {
      document.addEventListener("securitypolicyviolation", (e) => console.error(`Content-Security-Policy violation: ${e.violatedDirective} ${e.blockedURI}`));
    });
    await openGraph(page, GRAPH_ID);
    await expect(canvas(page)).toHaveAttribute("data-layout-cache", "stored");
    await openGraph(page, GRAPH_ID);
    await expect(canvas(page)).toHaveAttribute("data-layout-cache", "hit");
    await expect(canvas(page)).toHaveAttribute("data-layout-runs", "0");
    await clickNode(page, synthetic.states[1].id);
    await page.getByRole("button", { name: "Fit" }).click();
    await page.keyboard.press("Escape");
    expect(violations).toEqual([]);
  });
});

// ---------- perf-graph-layout-cache (t-047): positions kept in the browser by the graph's hash ----------
// Spec: .pHive/epics/ui-quality-passes/specs/perf-graph-layout-cache.feature. Each test has a fresh
// browser context (an empty IndexedDB); a second visit in the same test reuses it on purpose.

test.describe("[t-047] the layout position cache", () => {
  const DB = "ariadne-graph-layout";
  const STORE = "positions";
  type Entry = { key: string; n: unknown; xy: unknown; at: number };

  /** Every stored entry, read in the page. */
  const entries = (page: Page): Promise<Entry[]> =>
    page.evaluate(
      ([db, store]) =>
        new Promise<Entry[]>((resolve, reject) => {
          const open = indexedDB.open(db);
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const d = open.result;
            if (!d.objectStoreNames.contains(store)) {
              d.close();
              return resolve([]);
            }
            const req = d.transaction(store, "readonly").objectStore(store).getAll();
            req.onsuccess = () => {
              d.close();
              resolve(req.result as Entry[]);
            };
            req.onerror = () => reject(req.error);
          };
        }),
      [DB, STORE] as const,
    );
  /** Replaces the `xy` and `n` of every stored entry. */
  const spoil = (page: Page, xy: unknown, n?: number) =>
    page.evaluate(
      ([db, store, xy, n]) =>
        new Promise<void>((resolve, reject) => {
          const open = indexedDB.open(db);
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const d = open.result;
            const tx = d.transaction(store, "readwrite");
            const os = tx.objectStore(store);
            const all = os.getAll();
            all.onsuccess = () => {
              for (const e of all.result as Entry[]) os.put({ ...e, xy, n: n ?? e.n });
            };
            tx.oncomplete = () => {
              d.close();
              resolve();
            };
            tx.onerror = () => reject(tx.error);
          };
        }),
      [DB, STORE, xy, n ?? null] as const,
    );

  test("first visit: one layout, stored in the browser only; second visit: no worker, no layout, the same positions", async ({ page }) => {
    const workers: Worker[] = [];
    page.on("worker", (w) => workers.push(w));
    const writes: string[] = [];
    page.on("request", (r) => {
      if (!["GET", "HEAD"].includes(r.method())) writes.push(`${r.method()} ${r.url()}`);
    });
    await openGraph(page, GRAPH_ID);
    await expect(canvas(page)).toHaveAttribute("data-layout-runs", "1");
    await expect(canvas(page)).toHaveAttribute("data-layout-cache", "stored");
    expect(workers.length, "the first visit started the layout worker").toBe(1);
    const first = await canvas(page).getAttribute("data-node-positions");
    const stored = await entries(page);
    expect(stored.map((e) => e.key)).toEqual([expect.stringMatching(/^graph-[0-9a-f]{64}$/)]);
    expect(stored[0].n).toBe(synthetic.states.length);

    workers.length = 0;
    await openGraph(page, GRAPH_ID);
    await expect(canvas(page)).toHaveAttribute("data-layout-cache", "hit");
    await expect(canvas(page)).toHaveAttribute("data-layout-runs", "0");
    await expect(page.locator("[data-graph-status]")).toContainText(`Laid out ${plural(synthetic.states.length, "state")} from the layout this browser saved earlier.`);
    await expect.poll(() => canvas(page).getAttribute("data-node-positions")).toBe(first);
    expect(workers, "no worker on the cached visit").toEqual([]);
    expect(writes, "the graph page sends no write request").toEqual([]);
    expect((await entries(page)).length).toBe(1);
  });

  test("a changed graph (a state added) runs the layout again and stores it under the new hash", async ({ page }) => {
    const file = path.join(E2E_RUNS, CACHE_ID, "graph.json");
    const original = fs.readFileSync(file, "utf8");
    try {
      await openGraph(page, CACHE_ID);
      await expect(canvas(page)).toHaveAttribute("data-layout-cache", "stored");
      const [before] = (await entries(page)).map((e) => e.key);

      const g = JSON.parse(original) as Graph;
      g.states.push({ ...structuredClone(g.states[2]), id: "c0c0c0c0c0c0c0c0", route: "/added", title: "Added state", parent: g.states[0].id, depth: 1 } as State);
      fs.writeFileSync(file, JSON.stringify(g));
      await openGraph(page, CACHE_ID);
      await expect(canvas(page)).toHaveAttribute("data-layout-runs", "1");
      await expect(canvas(page)).toHaveAttribute("data-layout-cache", "stored");
      await expect(canvas(page)).toHaveAttribute("data-state-nodes", String(g.states.length));
      const keys = (await entries(page)).map((e) => e.key);
      expect(keys).toHaveLength(2);
      expect(keys).toContain(before);
      // The new hash's entry is used on the next visit.
      await openGraph(page, CACHE_ID);
      await expect(canvas(page)).toHaveAttribute("data-layout-runs", "0");
    } finally {
      fs.writeFileSync(file, original);
    }
  });

  test("stored positions that cannot be used (malformed, too few, wrong count) fall back to the layout; never markup", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await openGraph(page, GRAPH_ID);
    await expect(canvas(page)).toHaveAttribute("data-layout-cache", "stored");
    const n = synthetic.states.length;
    const bad: [string, unknown, number?][] = [
      ["text, not numbers", Array.from({ length: 2 * n }, () => '<img src=x onerror="window.__cacheXss=1">')],
      ["a string", '<script>window.__cacheXss=1</script>'],
      ["too few positions", Array.from({ length: 2 * (n - 1) }, (_, i) => i)],
      ["a count that differs from the nodes", Array.from({ length: 2 * (n + 1) }, (_, i) => i), n + 1],
      ["not finite", Array.from({ length: 2 * n }, () => null)],
    ];
    for (const [what, xy, count] of bad) {
      await spoil(page, xy, count);
      await openGraph(page, GRAPH_ID);
      await expect(canvas(page), what).toHaveAttribute("data-layout-runs", "1");
      await expect(canvas(page), what).toHaveAttribute("data-layout-cache", "stored");
      await expect(page.locator("[data-graph-status]"), what).toContainText(`Laid out ${plural(n, "state")} in `);
      expect(await page.evaluate(() => (window as { __cacheXss?: number }).__cacheXss), what).toBeUndefined();
      await expect(page.locator("[data-graph-view] img"), what).toHaveCount(0);
      // The fallback overwrote the entry with good positions.
      const [e] = await entries(page);
      expect(e.n, what).toBe(n);
      expect(Array.isArray(e.xy) && (e.xy as unknown[]).length === 2 * n && (e.xy as unknown[]).every((v) => typeof v === "number"), what).toBe(true);
    }
    expect(errors).toEqual([]);
  });

  test("with no IndexedDB the layout runs on every visit and the page shows no error", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(() => {
      Object.defineProperty(window, "indexedDB", {
        configurable: true,
        get() {
          throw new DOMException("storage is blocked", "SecurityError");
        },
      });
    });
    for (let visit = 1; visit <= 2; visit++) {
      await openGraph(page, GRAPH_ID);
      await expect(canvas(page)).toHaveAttribute("data-layout-runs", "1");
      await expect(canvas(page)).toHaveAttribute("data-layout-cache", "off");
      await expect(page.locator("[data-graph-status]")).toContainText(`Laid out ${plural(synthetic.states.length, "state")} in `);
    }
    expect(errors).toEqual([]);
  });

  // The fixture spreads its 4,001 inferred edges over 70 states, one edge per ordered pair at most, so
  // drawing them costs what a crawl of that density costs (integration-fixes-3). It used to put them all
  // between the 5 states of the fixture crawl: 160 or 161 parallel edges on each of 25 ordered pairs, 800
  // of them loops. The same edge count spread out draws in a few seconds, so the cost was the parallel
  // bezier bundles, not the count: the toggle held the page for 20 s or more and the test timed out at
  // 30 s in every full run. Measured on the production build, desktop:
  //   5 states (the old fixture)       toggle: frames of 30.5 to 49.6 s, one task of 33.5 s (load 52);
  //                                    one task of 20.8 s in a full run (load 9 to 16)
  //   70 states (this fixture)         layout ready 6.2 to 6.9 s, toggle 3.1 to 3.5 s (load 47)
  //   400 states (~10 edges a state, flayr's density)  layout 8.3 to 8.7 s, toggle 2.3 s (load 46 to 48)
  // On origin/dev the cap counted every drawn edge, so a graph like this was "too large" and not drawn.
  // Timeout 90 s: the two waits, about 10 s at load 47, with room for three times the load.
  test("the 4,000-edge cap counts the edges the layout uses: 4,001 inferred edges are drawn, left out of the layout (t-047, B8)", async ({ page }) => {
    test.setTimeout(90_000);
    const id = "graphwide-fixture-signed-out-desktop-20261220T000000Z";
    const dir = path.join(E2E_RUNS, id);
    const g = structuredClone(base);
    g.snapshot.id = id;
    g.snapshot.crawlSet = null;
    const N = 70;
    const root = g.states[0];
    g.states = [
      root,
      ...Array.from({ length: N - 1 }, (_, i) => ({
        ...structuredClone(base.states[1 + (i % (base.states.length - 1))]), id: `b${(i + 1).toString(16).padStart(15, "0")}`, route: `/wide/${i + 1}`,
        parent: root.id, depth: 1, screenshot: null,
      })),
    ];
    const ids = g.states.map((st) => st.id);
    // One performed edge from the start state to each other state, then the inferred ones.
    g.edges = ids.slice(1).map((to) => ({ from: root.id, to, action: { type: "click" as const, controlKey: null, value: null }, label: "go", activated: true, risk: null, targetUrl: null, note: null }));
    const extra = 4001;
    for (let k = 0; k < extra; k++) {
      const from = ids[k % N];
      const to = ids[(k + 1 + Math.floor(k / N)) % N];
      g.edges.push({ from, to, action: { type: "click", controlKey: null, value: null }, label: `link ${k}`, activated: false, risk: null, targetUrl: null, note: "inferred-from-href" });
    }
    // No ordered pair carries two inferred edges.
    expect(new Set(g.edges.filter((e) => e.note === "inferred-from-href").map((e) => `${e.from}>${e.to}`)).size).toBe(extra);
    const drawn = drawnEdges(g);
    const inferred = drawn.filter((e) => e.note === "inferred-from-href").length;
    expect(drawn.length).toBeGreaterThan(4000);
    expect(drawn.length - inferred).toBeLessThanOrEqual(4000);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(dir, "graph.json"), JSON.stringify(g));
    try {
      await openGraph(page, id);
      await expect(canvas(page)).toHaveAttribute("data-layout-runs", "1");
      await expect(canvas(page)).toHaveAttribute("data-edges", String(drawn.length));
      await page.getByRole("checkbox", { name: /Show inferred edges/ }).check();
      await expect(canvas(page)).toHaveAttribute("data-visible-inferred", String(inferred));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

// =====================================================================================================
// ui-graph-color-filter: colour by, scope, curves and filters on the colour fixture set.
// Spec: .pHive/epics/ui-complexity-scoring/specs/ui-graph-color-filter.feature
//
// beforeAll writes fixtures/make-graph-color-set.ts (one desktop member, 15 states, hand-written
// scores.json); afterAll removes it. The canvas mirror's data-node-fills holds each state node's fill and
// outline as Cytoscape computed them; the expectations are the globals.css palette tokens for the bins
// hand-computed in fixtures/graph-color-set.ts (test/ui-graph-color-filter.test.ts checks those bins
// against src/read/scores.ts quantilesOf).
// =====================================================================================================

test.describe("[ui-graph-color-filter] colour by and filters", () => {
  const REPO = path.resolve(__dirname, "..", "..");
  const TEST_CURVES = "scoring-curves@0-test";
  const gitStatus = (): string => spawnSync("git", ["status", "--porcelain"], { cwd: REPO, encoding: "utf8" }).stdout;
  let gitBefore = "";
  /** axe violations over this block's scans (the story's metric ui.axe_violations.graph_color_filter). */
  let violations = 0;
  const removeSet = (): void => {
    for (const p of [path.join(E2E_RUNS, "sets", GC_SET_ID), path.join(E2E_RUNS, GC_DESKTOP_ID)]) fs.rmSync(p, { recursive: true, force: true });
  };

  test.beforeAll(() => {
    gitBefore = gitStatus();
    removeSet();
    const r = spawnSync(process.execPath, ["--import", "tsx", "ui/e2e/fixtures/make-graph-color-set.ts", E2E_RUNS], {
      cwd: REPO, encoding: "utf8", timeout: 120_000, env: { ...process.env, ARIADNE_RUNS: E2E_RUNS },
    });
    expect(r.status, `${r.stdout}${r.stderr}`).toBe(0);
  });

  test.afterAll(() => {
    removeSet();
    console.log(`[metric] ui.axe_violations.graph_color_filter = ${violations}`);
    expect(gitStatus(), "the e2e run changed no tracked file").toBe(gitBefore);
  });

  async function axeBoth(page: Page, what: string): Promise<void> {
    for (const colorScheme of SCHEMES) {
      await page.emulateMedia({ colorScheme });
      const v = await axe(page);
      violations += v.length;
      expect(v, `${what} (${colorScheme})`).toEqual([]);
    }
    await page.emulateMedia({ colorScheme: "light" });
  }

  const hexToRgb = (hex: string): string => {
    const h = hex.trim().replace(/^#/, "");
    const n = parseInt(h.length === 3 ? h.split("").map((c) => c + c).join("") : h, 16);
    return `rgb(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255})`;
  };
  /** The palette tokens and the neutral fill as Cytoscape reports colours ("rgb(r,g,b)"). */
  async function palette(page: Page): Promise<{ relative: string[]; score: string[]; neutral: string }> {
    const raw = await page.evaluate(() => {
      const root = getComputedStyle(document.documentElement);
      const view = getComputedStyle(document.querySelector("[data-graph-view]")!);
      return {
        relative: [1, 2, 3, 4, 5].map((s) => root.getPropertyValue(`--relative-q${s}`)),
        score: [1, 2, 3, 4, 5].map((s) => root.getPropertyValue(`--score-${s}`)),
        neutral: view.getPropertyValue("--graph-node-fill"),
      };
    });
    return { relative: raw.relative.map(hexToRgb), score: raw.score.map(hexToRgb), neutral: hexToRgb(raw.neutral) };
  }
  type Fill = { bg: string; outline: string; visible: boolean };
  async function fills(page: Page): Promise<Map<string, Fill>> {
    const json = (await canvas(page).getAttribute("data-node-fills")) ?? "[]";
    return new Map((JSON.parse(json) as [string, string, string, boolean][]).map(([id, bg, outline, visible]) => [id, { bg: bg.replace(/\s+/g, ""), outline, visible }]));
  }
  const bgs = async (page: Page): Promise<string[]> => {
    const f = await fills(page);
    return S.map((id) => f.get(id)?.bg ?? "");
  };

  async function openColor(page: Page, query: string): Promise<void> {
    await openGraph(page, `${GC_DESKTOP_ID}${query}`);
    await openExplore(page);
  }
  async function pickColor(page: Page, value: string): Promise<void> {
    await page.locator("[data-color-select]").selectOption(value);
    await expect(canvas(page)).toHaveAttribute("data-color", value);
    await expect(page.locator("[data-color-status]")).toHaveAttribute("data-color-status", "idle");
  }
  const itemValue = (page: Page, i: number) => item(page, S[i]).locator("[data-item-value]");

  test("AC1: items.controls at 'Whole page' with curves none: each fill is the relative step of its quantile; legend 'relative'; no re-layout", async ({ page }) => {
    const workers: Worker[] = [];
    page.on("worker", (w) => workers.push(w));
    await openColor(page, "?curves=none&scope=page");
    await expect(canvas(page)).toHaveAttribute("data-layout-runs", "1");
    const before = await canvas(page).getAttribute("data-node-positions");
    const pal = await palette(page);
    // Neutral before a colour is chosen.
    await expect.poll(() => bgs(page)).toEqual(S.map(() => pal.neutral));
    await expect(page.locator('[data-legend="fill"]')).toContainText("neutral fill: no colour chosen");

    await pickColor(page, "items.controls");
    await expect(page).toHaveURL(/[?&]color=items\.controls(&|$)/);
    const expected = BIN_PAGE.map((b) => (b === null ? pal.neutral : pal.relative[b - 1]));
    await expect.poll(() => bgs(page)).toEqual(expected);
    // The list shows the value in the relative chip with its Q tag.
    for (const [i, b] of BIN_PAGE.entries()) {
      if (b === null) continue;
      await expect(itemValue(page, i).locator('[data-palette="relative"]')).toHaveAttribute("data-bin", String(b));
      await expect(itemValue(page, i)).toContainText(`${GC_STATES[i].values["items.controls"][1]} controls`);
    }
    const legend = page.locator('[data-legend="fill"]');
    await expect(legend).toContainText("Node fill: items.controls · Whole page");
    await expect(legend.locator("[data-legend-relative]")).toContainText("relative (within-set quantile, not a score)");
    await expect(legend.locator("[data-legend-relative]")).toContainText("desktop class · Whole page · 12 states");
    await expect(legend.locator("[data-legend-score]")).toHaveCount(0);
    // Recolouring restyled the canvas in place: no second layout, no new worker, the same positions.
    await expect(canvas(page)).toHaveAttribute("data-layout-runs", "1");
    expect(workers.length).toBe(1);
    expect(await canvas(page).getAttribute("data-node-positions")).toBe(before);
    console.log(`[perf] graph recolour ${await canvas(page).getAttribute("data-recolor-ms")} ms for ${S.length} states`);
  });

  test("AC2: with curves none the family and complexity options are disabled and read 'not yet calibrated'", async ({ page }) => {
    await openColor(page, "?curves=none&color=family:items");
    // A family asked for while nothing is calibrated falls back to no colour.
    await expect(canvas(page)).toHaveAttribute("data-color", "");
    await expect(page.locator("[data-color-select]")).toHaveValue("");
    const scoreOptions = page.locator('[data-color-select] option[data-color-option^="family:"], [data-color-select] option[data-color-option="complexity"]');
    expect(await scoreOptions.count()).toBeGreaterThanOrEqual(5);
    for (const o of await scoreOptions.all()) {
      // (Playwright's toBeDisabled does not read an <option>'s own disabled state.)
      await expect(o).toHaveJSProperty("disabled", true);
      await expect(o).toHaveText(/\(not yet calibrated\)$/);
    }
    // Raw leaves stay selectable.
    await expect(page.locator('[data-color-select] option[data-color-option="items.controls"]')).toHaveJSProperty("disabled", false);
  });

  test("AC3: with the test curves, the Items family uses the score palette and legend; items.inputs (no anchor) stays relative", async ({ page }) => {
    await openColor(page, `?curves=${encodeURIComponent(TEST_CURVES)}&scope=page`);
    await expect(page.locator("[data-curves-select]")).toHaveValue(TEST_CURVES);
    await expect(page.locator('[data-color-option="family:items"]')).toHaveJSProperty("disabled", false);
    await expect(page.locator('[data-color-option="family:items"]')).toHaveText("Items family");
    await pickColor(page, "family:items");
    const pal = await palette(page);
    const expected: string[] = [];
    for (let i = 0; i < S.length; i++) {
      const v = itemValue(page, i);
      if (i === 13) {
        // The hostile state's items.controls failed: its Items family reads "failed leaf", no value.
        await expect(v.locator('[data-palette="none"]')).toHaveText("failed leaf");
        expected.push(pal.neutral);
        continue;
      }
      const pill = v.locator('[data-palette="score"]');
      await expect(pill).toHaveText(/^score \d\.\d\d$/);
      await expect(v).toContainText("basic average");
      const score = Number(((await pill.textContent()) ?? "").match(/\d\.\d\d/)?.[0]);
      expect(Number.isFinite(score), `s${i + 1} score`).toBe(true);
      // The step is ScorePill's bin of the unrounded score: the printed two-decimal number lies in it (± rounding).
      const step = Number(await pill.getAttribute("data-step"));
      expect(score >= (step - 1) / 5 - 0.005 && score <= step / 5 + 0.005, `s${i + 1}: ${score} in step ${step}`).toBe(true);
      expected.push(pal.score[step - 1]);
    }
    await expect.poll(() => bgs(page)).toEqual(expected);
    await expect.poll(async () => (await fills(page)).get(S[13])?.outline).toBe("dotted");
    const legend = page.locator('[data-legend="fill"]');
    await expect(legend.locator("[data-legend-score]")).toContainText("score (basic average)");
    await expect(legend.locator("[data-legend-score]")).toContainText(`curves: ${TEST_CURVES}`);
    await expect(legend.locator("[data-legend-relative]")).not.toContainText("relative (within-set quantile");

    // items.inputs has no anchor in the test curves: relative, not score.
    await pickColor(page, "items.inputs");
    await expect.poll(async () => (await bgs(page)).every((bg) => pal.relative.includes(bg))).toBe(true);
    await expect(page.locator('[data-graph-list] [data-item-value] [data-palette="score"]')).toHaveCount(0);
    await expect(legend.locator("[data-legend-relative]")).toContainText("relative (within-set quantile, not a score)");
    await expect(legend.locator("[data-legend-score]")).toHaveCount(0);
    await expect(canvas(page)).toHaveAttribute("data-layout-runs", "1");
  });

  test("AC4: n/a, failed and not measured get the neutral fill with a dotted outline; the legend lists 'no value'", async ({ page }) => {
    await openColor(page, "?curves=none&scope=page&color=items.controls");
    const pal = await palette(page);
    await expect.poll(async () => {
      const f = await fills(page);
      return [12, 13, 14].map((i) => `${f.get(S[i])?.bg} ${f.get(S[i])?.outline}`);
    }).toEqual([12, 13, 14].map(() => `${pal.neutral} dotted`));
    // A valued node has no dotted outline.
    expect((await fills(page)).get(S[0])?.outline).not.toBe("dotted");
    for (const [i, words] of Object.entries(NO_VALUE_WORDS)) {
      await expect(itemValue(page, Number(i)).locator('[data-palette="none"]')).toHaveText(words);
    }
    await expect(page.locator('[data-legend="fill"]')).toContainText("no value");
    await expect(page.locator('[data-legend="fill"]')).toContainText("n/a, failed or not measured");
  });

  test("AC5: coverage complete + top 25 % keeps s2 and s3 and the edges between them; list and canvas agree; URL round-trips", async ({ page }) => {
    await openColor(page, "?curves=none&scope=page&color=items.controls");
    await expect(page.locator("[data-filter-count]")).toHaveText(`showing ${S.length} of ${S.length}`);
    await page.locator('[data-filter="cov"]').selectOption("complete");
    await page.locator('[data-filter="band"]').selectOption("25");
    const keptIds = TOP25_COMPLETE.map((i) => S[i]);
    await expect(page.locator("[data-filter-count]")).toHaveText(`showing ${keptIds.length} of ${S.length}`);
    await expect(canvas(page)).toHaveAttribute("data-visible-states", String(keptIds.length));
    const gEdges = GC_EDGES.filter(([a, b]) => TOP25_COMPLETE.includes(a) && TOP25_COMPLETE.includes(b));
    expect(gEdges.length).toBe(2);
    // Pass 2: inferred edges start hidden, so the filter first shows the performed edges between the kept
    // states; "Show inferred edges" adds the inferred one.
    await expect(canvas(page)).toHaveAttribute("data-visible-edges", String(gEdges.filter(([, , note]) => note !== "inferred-from-href").length));
    await page.getByRole("checkbox", { name: /Show inferred edges/ }).check();
    await expect(canvas(page)).toHaveAttribute("data-visible-edges", String(gEdges.length));
    const listed = page.locator("[data-graph-list] button[data-state-id]");
    await expect(listed).toHaveCount(keptIds.length);
    expect((await listed.evaluateAll((els) => els.map((e) => e.getAttribute("data-state-id")))).sort()).toEqual([...keptIds].sort());
    await expect(itemValue(page, 1)).toContainText("80 controls");
    await expect(itemValue(page, 2)).toContainText("95 controls");
    const visibleOnCanvas = [...(await fills(page)).entries()].filter(([, f]) => f.visible).map(([id]) => id).sort();
    expect(visibleOnCanvas).toEqual([...keptIds].sort());
    await expect(page).toHaveURL(/[?&]cov=complete(&|$)/);
    await expect(page).toHaveURL(/[?&]band=25(&|$)/);
    console.log(`[perf] graph filter ${await canvas(page).getAttribute("data-filter-ms")} ms for ${S.length} states`);

    // A reload restores the filters from the URL (and reads the positions back from the browser, t-047).
    await expect(canvas(page)).toHaveAttribute("data-layout-cache", "stored");
    await page.reload();
    await expect(canvas(page)).toHaveAttribute("data-layout", "ready", { timeout: 60_000 });
    await expect(page.locator("[data-filter-count]")).toHaveText(`showing ${keptIds.length} of ${S.length}`);
    await expect(page.locator('[data-filter="band"]')).toHaveValue("25");
    await expect(canvas(page)).toHaveAttribute("data-visible-states", String(keptIds.length));

    // Top 10 % is s4 only, which is partial: nothing matches.
    await page.locator('[data-filter="band"]').selectOption("10");
    await expect(page.locator("[data-filter-count]")).toHaveText(`showing 0 of ${S.length}`);
    await expect(page.locator("[data-no-match]")).toHaveText("No states match these filters.");
    await expect(canvas(page)).toHaveAttribute("data-visible-states", "0");
    await page.getByRole("button", { name: "Clear filters" }).click();
    await expect(page.locator("[data-filter-count]")).toHaveText(`showing ${S.length} of ${S.length}`);
    await expect(listed).toHaveCount(S.length);
    await expect(canvas(page)).toHaveAttribute("data-visible-states", String(S.length));

    // Route prefix.
    await page.locator('[data-filter="prefix"]').selectOption("/settings");
    await expect(page.locator("[data-filter-count]")).toHaveText(`showing ${SETTINGS.length} of ${S.length}`);
    expect((await listed.evaluateAll((els) => els.map((e) => e.getAttribute("data-state-id")))).sort()).toEqual(SETTINGS.map((i) => S[i]).sort());
    await expect(canvas(page)).toHaveAttribute("data-visible-states", String(SETTINGS.length));
    // Top 10 % alone keeps s4.
    await page.getByRole("button", { name: "Clear filters" }).click();
    await page.locator('[data-filter="band"]').selectOption("10");
    await expect(listed).toHaveCount(TOP10.length);
    await expect(item(page, S[TOP10[0]])).toBeVisible();
    // A colour that is not a leaf turns the band off.
    await page.locator('[data-filter="band"]').selectOption("all");
    await pickColor(page, "");
    await expect(page.locator('[data-filter="band"]')).toBeDisabled();
    await expect(page.locator("[data-band-note]")).toHaveText("Colour by a raw leaf to filter by its quantile band.");
    // perf-graph-layout-cache (t-047): after the reload above the positions came from this browser's
    // cache, so this page load ran no layout, and the colour and filter changes since added none.
    await expect(canvas(page)).toHaveAttribute("data-layout-runs", "0");
  });

  test("filter, colour, scope and pane parameters are allowlisted and never echoed", async ({ page }) => {
    const res = await page.goto(`/graph/${GC_DESKTOP_ID}?color=%3Cb%3Ebold&cov=%3Ci%3Ex&band=99&prefix=%2Fnope-echo&scope=whole&curves=bogus-echo&pane=pane-echo`);
    expect(res?.status()).toBe(200);
    await expect(canvas(page)).toHaveAttribute("data-layout", "ready", { timeout: 60_000 });
    await expect(canvas(page)).toHaveAttribute("data-color", "");
    await expect(page.locator("[data-filter-count]")).toHaveText(`showing ${S.length} of ${S.length}`);
    await expect(page.locator('[data-filter="cov"]')).toHaveValue("all");
    await expect(page.locator('[data-filter="prefix"]')).toHaveValue("");
    await expect(page.locator('[data-scope="fold"]')).toBeChecked();
    const body = await page.locator("main").innerText();
    for (const s of ["nope-echo", "bogus-echo", "<b>", "<i>"]) expect(body.includes(s), s).toBe(false);
    await expect(page.locator("main b, main i")).toHaveCount(0);
    // mobile-app-graph: an unknown pane is the list; no text and no link carries it.
    const hrefs = await page.locator("main a[href]").evaluateAll((els) => els.map((e) => e.getAttribute("href") ?? ""));
    expect(hrefs.filter((h) => h.includes("pane-echo"))).toEqual([]);
    expect(await page.locator("main").textContent()).not.toContain("pane-echo");
    await expect(page.locator('[data-pane-link="list"]')).toHaveAttribute("aria-current", "page");
  });

  test("AC6: the scope toggle switches items.controls' values and quantiles; connectivity.betweenness ignores it", async ({ page }) => {
    await openColor(page, "?curves=none&scope=page&color=items.controls");
    const pal = await palette(page);
    await expect(itemValue(page, 2)).toContainText("95 controls");
    await expect(itemValue(page, 2).locator('[data-palette="relative"]')).toHaveAttribute("data-bin", "5");
    await page.locator('[data-scope="fold"]').check();
    await expect(page).not.toHaveURL(/scope=page/);
    await expect(itemValue(page, 2)).toContainText("4 controls");
    await expect(itemValue(page, 2).locator('[data-palette="relative"]')).toHaveAttribute("data-bin", "2");
    await expect.poll(() => bgs(page)).toEqual(BIN_FOLD.map((b) => (b === null ? pal.neutral : pal.relative[b - 1])));
    await expect(page.locator('[data-legend="fill"] [data-legend-relative]')).toContainText("desktop class · Above the fold · 12 states");
    await page.locator('[data-scope="page"]').check();
    await expect.poll(() => bgs(page)).toEqual(BIN_PAGE.map((b) => (b === null ? pal.neutral : pal.relative[b - 1])));

    await pickColor(page, "connectivity.betweenness");
    await expect(page.locator('[data-legend="fill"]')).toContainText("connectivity.betweenness · whole (the scope does not apply)");
    const pageFills = await bgs(page);
    const pageTexts = await page.locator("[data-graph-list] [data-item-value]").allInnerTexts();
    expect(pageTexts[0]).toContain("0.5");
    await expect(itemValue(page, 0).locator(".tag")).toHaveText("whole");
    await page.locator('[data-scope="fold"]').check();
    await expect(page).not.toHaveURL(/scope=page/);
    await expect(page.locator("[data-color-status]")).toHaveAttribute("data-color-status", "idle");
    await expect.poll(() => bgs(page)).toEqual(pageFills);
    expect(await page.locator("[data-graph-list] [data-item-value]").allInnerTexts()).toEqual(pageTexts);
    await expect(canvas(page)).toHaveAttribute("data-layout-runs", "1");
  });

  test("AC7: axe is clean in each colour mode and with filters (light and dark); each mode has a legend; the selected value is text", async ({ page }) => {
    await openColor(page, "?curves=none&scope=page");
    await expect(page.locator('[data-legend="fill"]')).toBeVisible();
    await axeBoth(page, "colour: none");
    await pickColor(page, "items.controls");
    await expect(page.locator('[data-legend="fill"] [data-legend-relative]')).toContainText("relative");
    await item(page, S[3]).click();
    await expect(page.locator('[data-graph-details] [data-fact="color"]')).toContainText("120 controls");
    await expect(page.locator('[data-graph-details] [data-fact="color"]')).toContainText("Q5");
    await axeBoth(page, "colour: relative leaf, selected");
    await page.locator('[data-filter="cov"]').selectOption("complete");
    await page.locator('[data-filter="band"]').selectOption("25");
    await expect(page.locator("[data-filter-count]")).toHaveText(`showing 2 of ${S.length}`);
    // s4 is partial: the filter hid it, so it is no longer selected.
    await expect(page.locator("[data-details-empty]")).toBeVisible();
    await axeBoth(page, "filtered");
    await page.locator('[data-filter="band"]').selectOption("10");
    await expect(page.locator("[data-no-match]")).toBeVisible();
    await axeBoth(page, "filter matches nothing");

    await openColor(page, `?curves=${encodeURIComponent(TEST_CURVES)}&scope=page&color=family:items`);
    await expect(page.locator('[data-legend="fill"] [data-legend-score]')).toContainText("score (basic average)");
    await item(page, S[0]).click();
    await expect(page.locator('[data-graph-details] [data-fact="color"]')).toContainText("basic average");
    await axeBoth(page, "colour: calibrated family");
    await pickColor(page, "complexity");
    await expect(page.locator('[data-legend="fill"] [data-legend-score]')).toBeVisible();
    await axeBoth(page, "colour: complexity");
    expect(violations, "ui.axe_violations.graph_color_filter").toBe(0);
  });

  test("Colour by is off with a note when there are no scores, or the scores are from an older graph ('graph changed')", async ({ page }) => {
    // No scores: GRAPH_ID has a graph.json only and is in no crawl set.
    await openGraph(page, `${GRAPH_ID}?color=items.controls&curves=none`);
    await expect(page.locator("[data-color-select]")).toBeDisabled();
    await expect(page.locator("[data-curves-select]")).toBeDisabled();
    await expect(page.locator("[data-color-note]")).toHaveText("Not measured yet. Run ariadne measure <run-dir>, then reload.");
    await expect(page.locator("[data-color-select]")).toHaveAttribute("aria-describedby", (await page.locator("[data-color-note]").getAttribute("id"))!);
    await expect(canvas(page)).toHaveAttribute("data-color", "");
    await expect(page.locator('[data-legend="fill"]')).toContainText("neutral fill: no colour chosen");
    await axeBoth(page, "colour off: not measured");

    // Graph changed: the colour set member's graph.json gets other bytes (same graph), so its scores.json
    // no longer matches. Restored afterwards.
    const file = path.join(E2E_RUNS, GC_DESKTOP_ID, "graph.json");
    const before = fs.readFileSync(file);
    try {
      fs.writeFileSync(file, `${JSON.stringify(JSON.parse(before.toString("utf8")))}\n`);
      await openColor(page, "?curves=none&scope=page&color=items.controls");
      await expect(page.locator("[data-color-select]")).toBeDisabled();
      await expect(page.locator("[data-color-note]")).toHaveText(
        "The scores were measured on an older graph of this snapshot: re-measure to colour by them.",
      );
      await expect(canvas(page)).toHaveAttribute("data-color", "");
      await expect(page.locator(".title-row")).toContainText("Re-measure needed: graph changed");
      // The band needs a leaf colour; the other filters still work.
      await expect(page.locator('[data-filter="band"]')).toBeDisabled();
      await page.locator('[data-filter="prefix"]').selectOption("/settings");
      await expect(page.locator("[data-filter-count]")).toHaveText(`showing ${SETTINGS.length} of ${S.length}`);
      await axeBoth(page, "colour off: graph changed");
    } finally {
      fs.writeFileSync(file, before);
    }
  });

  test("a filter changed while a colour change is still loading is kept, in the view and in the URL", async ({ page }) => {
    await openColor(page, "?curves=none&scope=page");
    // Hold the colour change's server render for a moment, so the filter change below lands mid-flight.
    const thisPage = (url: URL): boolean => url.pathname === `/graph/${GC_DESKTOP_ID}`;
    await page.route(
      thisPage,
      async (route) => {
        if (route.request().resourceType() !== "document") await new Promise((r) => setTimeout(r, 1500));
        await route.continue();
      },
    );
    await page.locator("[data-color-select]").selectOption("items.controls");
    await expect(page.locator("[data-color-status]")).toHaveAttribute("data-color-status", "pending");
    await page.locator('[data-filter="cov"]').selectOption("complete");
    const complete = GC_STATES.filter((st) => st.coverage === "complete").length;
    await expect(page.locator("[data-filter-count]")).toHaveText(`showing ${complete} of ${S.length}`);
    await expect(canvas(page)).toHaveAttribute("data-color", "items.controls");
    await expect(page.locator("[data-color-status]")).toHaveAttribute("data-color-status", "idle");
    await expect(page).toHaveURL(/[?&]color=items\.controls(&|$)/);
    await expect(page).toHaveURL(/[?&]cov=complete(&|$)/);
    await expect(page.locator('[data-filter="cov"]')).toHaveValue("complete");
    await page.unroute(thisPage);
    await page.reload();
    await expect(canvas(page)).toHaveAttribute("data-layout", "ready", { timeout: 60_000 });
    await expect(canvas(page)).toHaveAttribute("data-color", "items.controls");
    await expect(page.locator("[data-filter-count]")).toHaveText(`showing ${complete} of ${S.length}`);
  });

  test("[SEC MAJ-1] colour, scope, curves and filter changes raise no CSP violation", async ({ page }) => {
    const seen: string[] = [];
    page.on("console", (m) => {
      if (/Content Security Policy|Content-Security-Policy/i.test(m.text())) seen.push(m.text());
    });
    page.on("pageerror", (e) => seen.push(`pageerror: ${e.message}`));
    await page.addInitScript(() => {
      document.addEventListener("securitypolicyviolation", (e) => console.error(`Content-Security-Policy violation: ${e.violatedDirective} ${e.blockedURI}`));
    });
    await openColor(page, "?curves=none");
    await pickColor(page, "items.controls");
    await page.locator('[data-scope="page"]').check();
    await expect(page.locator("[data-color-status]")).toHaveAttribute("data-color-status", "idle");
    await page.locator("[data-curves-select]").selectOption(TEST_CURVES);
    await expect(page).toHaveURL(new RegExp(`curves=${encodeURIComponent(TEST_CURVES)}`));
    await pickColor(page, "family:items");
    await page.locator('[data-filter="cov"]').selectOption("complete");
    await page.locator('[data-filter="prefix"]').selectOption("/compose");
    await page.emulateMedia({ colorScheme: "dark" });
    await page.emulateMedia({ colorScheme: "light" });
    await page.getByRole("button", { name: "Clear filters" }).click();
    await expect(canvas(page)).toHaveAttribute("data-layout-runs", "1");
    expect(seen).toEqual([]);
  });

  test("[SEC MOD-1] crawled text in the list, details, values and route prefixes stays literal", async ({ page }) => {
    armXss(page);
    await openColor(page, "?curves=none&scope=page&color=items.controls");
    await expect(item(page, S[13])).toContainText(HOSTILE_TEXT);
    await item(page, S[13]).click();
    const d = page.locator("[data-graph-details]");
    await expect(d.locator('[data-fact="title"]')).toHaveText(HOSTILE_TEXT);
    await expect(d.locator('[data-fact="route"]')).toHaveText(HOSTILE_ROUTE);
    await expect(d.locator('[data-fact="color"]')).toHaveText("failed");
    // The hostile route's prefixes are option text only.
    expect(await page.locator('[data-filter="prefix"] option').allInnerTexts()).toContain("/xss");
    await expectNoXss(page, { shown: [HOSTILE_TEXT, HOSTILE_ROUTE] });
  });
});
