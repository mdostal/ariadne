// ui-graph-view: /graph/<snapshotId>, the App graph view (Cytoscape canvas, elkjs layout in a Web
// Worker, state list, details panel), on the production standalone build.
// Spec: .pHive/epics/ui-complexity-scoring/specs/ui-graph-view.feature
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
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page, type Worker } from "@playwright/test";
import type { Edge, Graph, State } from "../../src/model.ts";
import type { RunsSummary } from "./fixtures/make-runs";
import { E2E_RUNS, RUNS_SUMMARY } from "./env";
import { armXss, expectNoXss, HOSTILE_TEXT, JS_URL, XSS_SNAPSHOT_ID, XSS_STATE_ID } from "./fixtures/hostile";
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

async function positions(page: Page): Promise<Map<string, { x: number; y: number }>> {
  const json = (await canvas(page).getAttribute("data-node-positions")) ?? "[]";
  return new Map((JSON.parse(json) as [string, number, number][]).map(([id, x, y]) => [id, { x, y }]));
}

/** Clicks state `stateId` on the canvas at its rendered position. */
async function clickNode(page: Page, stateId: string): Promise<void> {
  await expect.poll(async () => (await positions(page)).has(stateId)).toBe(true);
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
  for (const id of [GRAPH_ID, EMPTY_ID, LARGE_ID, CORRUPT_ID, OLD_SCHEMA_ID]) fs.rmSync(path.join(E2E_RUNS, id), { recursive: true, force: true });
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
      await expect(page.getByRole("link", { name: "Back to Crawl sets" })).toHaveAttribute("href", "/");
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
    await expect(c).toHaveAttribute("data-visible-edges", String(edges.length));
    await expect(c).toHaveAttribute("data-performed-line", "solid");
    await expect(c).toHaveAttribute("data-inferred-line", "dashed");
    const toggle = page.getByRole("checkbox", { name: /Show inferred edges/ });
    await expect(toggle).toBeChecked();
    await expect(c).toHaveAttribute("data-visible-inferred", String(inferred));

    await toggle.uncheck();
    await expect(c).toHaveAttribute("data-visible-inferred", "0");
    await expect(c).toHaveAttribute("data-visible-edges", String(performed));
    await expect(c).toHaveAttribute("data-edges", String(edges.length));
    await toggle.check();
    await expect(c).toHaveAttribute("data-visible-inferred", String(inferred));
    await expect(c).toHaveAttribute("data-visible-edges", String(edges.length));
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
    await expect(page.locator("[data-partial]")).toContainText("Partial crawl.");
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
  test("axe is clean in the loaded, focused and inferred-off states, in light and dark; the legends are present", async ({ page }) => {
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

    await page.getByRole("checkbox", { name: /Show inferred edges/ }).uncheck();
    await expect(canvas(page)).toHaveAttribute("data-visible-inferred", "0");
    await expectAxeClean(page, "graph inferred off");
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
  test("the graph page's CSP is ui-scaffold-guards' policy plus worker-src 'self' only", async () => {
    const { fixture } = runs();
    const res = await raw({ path: `/graph/${fixture.id}`, headers: { Accept: "text/html" } });
    expect(res.status).toBe(200);
    const d = directives(res.headers["content-security-policy"] as string);
    const nonce = (d.get("script-src") ?? [])[1];
    expect(nonce).toMatch(/^'nonce-[A-Za-z0-9+/=]{16,}'$/);
    expect(Object.fromEntries(d)).toEqual({
      "default-src": ["'self'"],
      "script-src": ["'self'", nonce],
      "style-src": ["'self'", nonce],
      "img-src": ["'self'"],
      "font-src": ["'self'"],
      "connect-src": ["'self'"],
      "worker-src": ["'self'"],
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
    await page.getByRole("radio", { name: "2 hops" }).check();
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
});
