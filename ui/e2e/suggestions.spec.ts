// ui-suggestions-panel: the Suggestions panel at /sets/<setId>/suggestions (G1 brief, item 11) on the
// production standalone build: every suggestion once, ranked and grouped by feature, with viewport tags,
// evidence and the 25 cap; Accept (with and without a priority, a negative one too), Reject and "Accept
// instead" through POST /api/flows and the stub CLI, with the exact argv; the designed not-found error;
// the guard and validation refusals with raw node:http; no tracked file and no suggestions.json changed;
// axe in light and dark for every designed state; keyboard-only Accept, Reject and Priority; the XSS
// harness on the hostile suggestion.
// Spec: .pHive/epics/ui-complexity-scoring/specs/ui-suggestions-panel.feature
//
// beforeAll writes the suggestions fixture sets (fixtures/make-suggestions-set.ts) into E2E_RUNS; afterAll
// removes them and the target overlays the stub CLI wrote, so the specs that count crawl sets on '/' never
// see them. Expectations are computed from the suggestions.json files on disk, not from copies of the data.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { E2E_HOME, E2E_PORT, E2E_RUNS } from "./env";
import { armXss, expectNoXss, HOSTILE_TEXT, JS_URL, TEXT_PAYLOADS } from "./fixtures/hostile";
import {
  BILLING, EMPTY_MEMBERS, EMPTY_SET_ID, EMPTY_TARGET, LOGOUT, PUBLISH, PUBLISH_FEATURE, SUGG_MEMBERS, SUGG_SET_ID, SUGG_TARGET, suggStateId,
} from "./fixtures/suggestions-set";
import { axe, raw, stubCalls, type StubCall } from "./helpers";

test.describe.configure({ mode: "serial" });

const REPO = path.resolve(__dirname, "..", "..");
const PAGE = `/sets/${SUGG_SET_ID}/suggestions`;
const ORIGIN = `http://127.0.0.1:${E2E_PORT}`;
const PLAN = path.join(E2E_HOME, "stub-flows.json");
const SHOWN = 25;

let gitBefore = "";
let digestsBefore: Record<string, string> = {};
/** axe violations over this file's scans (the story's metric ui.axe_violations.suggestions). */
let violations = 0;

interface Sugg {
  id: string;
  name: string;
  score: number;
  featureId: string | null;
  firstSeenAt: string;
  evidence: { rule: string; stateId: string; detail: string }[];
  snapshotId: string;
}

const gitStatus = (): string => spawnSync("git", ["status", "--porcelain"], { cwd: REPO, encoding: "utf8" }).stdout;

/** sha256 of every suggestions.json under the e2e runs root, by relative path. */
function suggestionDigests(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of fs.readdirSync(E2E_RUNS)) {
    const f = path.join(E2E_RUNS, name, "suggestions.json");
    if (fs.existsSync(f)) out[path.relative(E2E_RUNS, f)] = createHash("sha256").update(fs.readFileSync(f)).digest("hex");
  }
  return out;
}

const idOrder = (a: Sugg, b: Sugg): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
/** The story's order (design decision): score descending, then firstSeenAt, then id. */
const storyOrder = (a: Sugg, b: Sugg): number => b.score - a.score || (a.firstSeenAt < b.firstSeenAt ? -1 : a.firstSeenAt > b.firstSeenAt ? 1 : 0) || idOrder(a, b);

/** The set's suggestions from the files on disk: deduped by id in member order, in the story's order. */
function expected(): { ranked: Sugg[]; viewports: Map<string, string[]> } {
  const byId = new Map<string, Sugg>();
  const viewports = new Map<string, string[]>();
  for (const m of SUGG_MEMBERS) {
    const file = JSON.parse(fs.readFileSync(path.join(E2E_RUNS, m.id, "suggestions.json"), "utf8")) as { suggestions: Sugg[] };
    for (const s of file.suggestions) {
      if (!byId.has(s.id)) byId.set(s.id, s);
      viewports.set(s.id, [...(viewports.get(s.id) ?? []), m.viewport.name]);
    }
  }
  const ranked = [...byId.values()].sort(storyOrder);
  return { ranked, viewports };
}

/** `list` grouped by featureId, groups in order of first appearance, cards in list order. */
function grouped(list: Sugg[]): string[] {
  const groups = new Map<string | null, string[]>();
  for (const s of list) groups.set(s.featureId, [...(groups.get(s.featureId) ?? []), s.id]);
  return [...groups.values()].flat();
}

const idOf = (name: string): string => {
  const s = expected().ranked.find((x) => x.name === name);
  if (!s) throw new Error(`no suggestion named ${name}`);
  return s.id;
};

function removeFixture(): void {
  for (const setId of [SUGG_SET_ID, EMPTY_SET_ID]) fs.rmSync(path.join(E2E_RUNS, "sets", setId), { recursive: true, force: true });
  for (const m of [...SUGG_MEMBERS, ...EMPTY_MEMBERS]) fs.rmSync(path.join(E2E_RUNS, m.id), { recursive: true, force: true });
}

/** No overlay for the fixture targets and no stub plan: every suggestion is new again. */
function resetOverlay(): void {
  for (const t of [SUGG_TARGET, EMPTY_TARGET]) fs.rmSync(path.join(E2E_HOME, "targets", t), { recursive: true, force: true });
  fs.rmSync(PLAN, { force: true });
}

test.beforeAll(() => {
  gitBefore = gitStatus();
  removeFixture();
  resetOverlay();
  const r = spawnSync(process.execPath, ["--import", "tsx", "ui/e2e/fixtures/make-suggestions-set.ts", E2E_RUNS], {
    cwd: REPO, encoding: "utf8", timeout: 120_000, env: { ...process.env, ARIADNE_RUNS: E2E_RUNS },
  });
  expect(r.status, `${r.stdout}${r.stderr}`).toBe(0);
  digestsBefore = suggestionDigests();
});

test.afterAll(() => {
  removeFixture();
  resetOverlay();
  console.log(`[metric] ui.axe_violations.suggestions = ${violations}`);
});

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

async function open(page: Page, url = PAGE): Promise<void> {
  const res = await page.goto(url);
  expect(res?.status(), url).toBe(200);
}

const card = (page: Page, id: string): Locator => page.locator(`article[data-suggestion-id="${id}"]`);
const newIds = (page: Page): Promise<string[]> =>
  page.locator('section[data-section="new"] article[data-suggestion-id]').evaluateAll((els) => els.map((e) => e.getAttribute("data-suggestion-id") ?? ""));
const callsSince = (n: number): StubCall[] => stubCalls().slice(n);

async function waitForAccepted(page: Page, id: string): Promise<Locator> {
  const row = page.locator(`[data-accepted-id="${id}"]`);
  await expect(row).toBeVisible();
  await expect(card(page, id)).toHaveCount(0);
  return row;
}

test.describe("list", () => {
  test.beforeAll(() => resetOverlay());

  test("AC1 / AC9: each suggestion once, ranked, with viewport tags, evidence and its feature group; hostile text stays text", async ({ page }) => {
    armXss(page);
    await open(page);
    const { ranked, viewports } = expected();
    expect(ranked.length).toBeGreaterThan(SHOWN);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Suggested flows");
    await expect(page.locator("[data-counts]")).toHaveText(`${ranked.length} new · 0 accepted · 0 rejected`);
    // Set tabs: Members · Features · Flows · Suggestions · Priorities (the target's editor), Suggestions current.
    await expect(page.getByRole("navigation", { name: "Set sections" }).getByRole("link")).toHaveText([
      "Members", "Features", "Flows", "Suggestions", `Priorities of ${SUGG_TARGET}`,
    ]);
    await expect(page.locator('[data-set-tab="suggestions"]')).toHaveAttribute("aria-current", "page");

    // The first 25 show (their order is the "ranking" test below), then "Show all (n)" reveals every one, once.
    await expect(page.locator('section[data-section="new"] article[data-suggestion-id]')).toHaveCount(SHOWN);
    const showAll = page.locator("[data-show-all]");
    await expect(showAll).toHaveText(`Show all (${ranked.length})`);
    await expect(showAll).toHaveAttribute("aria-expanded", "false");
    await showAll.click();
    await expect(showAll).toHaveAttribute("aria-expanded", "true");
    const all = await newIds(page);
    expect(new Set(all).size).toBe(all.length);
    expect([...all].sort()).toEqual(ranked.map((s) => s.id).sort());

    // Each card: name, score as a number, the New badge (icon and word), its viewport tags, at most 5 evidence lines.
    for (const s of ranked) {
      const c = card(page, s.id);
      await expect(c.locator("h4")).toHaveText(s.name);
      await expect(c.locator("[data-score]")).toHaveText(`score ${s.score}`);
      await expect(c.locator('[data-suggestion-badge="new"]')).toHaveText("New");
      await expect(c.locator('[data-suggestion-badge="new"] svg')).toHaveCount(1);
      await expect(c.locator("[data-viewport]")).toHaveText(viewports.get(s.id) ?? []);
      await expect(c.locator(".sugg-evidence li")).toHaveCount(Math.min(5, s.evidence.length));
    }
    const publish = ranked.find((s) => s.name === PUBLISH.name)!;
    const pc = card(page, publish.id);
    await expect(pc.locator("[data-viewport]")).toHaveText(["desktop", "tablet", "mobile"]);
    await expect(pc.locator(".sugg-evidence li")).toHaveCount(5);
    await expect(pc.locator("[data-path]")).toHaveText('from route "/" → to control button "Publish"');
    await expect(pc.locator("[data-evidence-link]").first()).toHaveAttribute("href", `/snapshots/${SUGG_MEMBERS[0].id}/states/${suggStateId(SUGG_MEMBERS[0], 0)}`);
    await expect(card(page, idOf(LOGOUT.name)).locator("[data-viewport]")).toHaveText(["tablet", "mobile"]);

    // Feature groups: the feature's name from features.json and a link to the Features view; null is "No feature".
    const publishGroup = page.locator(`section[data-feature-group="${PUBLISH_FEATURE}"]`);
    await expect(publishGroup.locator("h3")).toContainText("Feature: Publish");
    await expect(publishGroup.locator("[data-features-link]")).toHaveAttribute("href", `/sets/${SUGG_SET_ID}/features?member=desktop`);
    await expect(page.locator('section[data-feature-group=""] h3').first()).toHaveText("No feature");

    // No palette on this view (rule (a)): no relative chips, score pills or legend.
    await expect(page.locator("[data-palette], [data-legend]")).toHaveCount(0);

    // SEC MOD-1: the hostile suggestion's name and evidence are literal text; nothing ran; no javascript: link.
    await expect(page.getByRole("heading", { level: 4, name: HOSTILE_TEXT })).toBeVisible();
    await expect(page.locator("body")).toContainText(JS_URL);
    await expect(page.locator('a[href^="javascript:" i]')).toHaveCount(0);
    for (const a of await page.locator("main a[href]").evaluateAll((els) => els.map((e) => e.getAttribute("href") ?? ""))) {
      expect(a.startsWith("/"), a).toBe(true);
    }
    await expectNoXss(page, { shown: TEXT_PAYLOADS });

    await expectAxeClean(page, "list (show all)");
    await showAll.click();
    await expectAxeClean(page, "list (top 25)");
  });
});

test.describe("ranking", () => {
  test.beforeAll(() => resetOverlay());

  // Passes once the read library orders by score, then firstSeenAt, then id (flows-accept-cli fix commit).
  test("AC1: ranked by score, then firstSeenAt, then id, also across the 25 cut; groups keep that order", async ({ page }) => {
    const { ranked } = expected();
    // The fixture makes the tie-break matter: score-then-id would show a different top 25.
    const scoreThenId = [...ranked].sort((a, b) => b.score - a.score || idOrder(a, b));
    expect(new Set(scoreThenId.slice(0, SHOWN).map((s) => s.id))).not.toEqual(new Set(ranked.slice(0, SHOWN).map((s) => s.id)));
    await open(page);
    expect(await newIds(page)).toEqual(grouped(ranked.slice(0, SHOWN)));
    await page.locator("[data-show-all]").click();
    expect(await newIds(page)).toEqual(grouped(ranked));
    // Within each feature group, cards that tie on score appear in firstSeenAt order (then id).
    const byIdMap = new Map(ranked.map((s) => [s.id, s]));
    const groups = await page
      .locator('section[data-section="new"] section[data-feature-group]')
      .evaluateAll((els) => els.map((g) => Array.from(g.querySelectorAll("article[data-suggestion-id]")).map((a) => a.getAttribute("data-suggestion-id") ?? "")));
    for (const ids of groups) {
      const cards = ids.map((id) => byIdMap.get(id)!);
      for (let i = 1; i < cards.length; i++) expect(storyOrder(cards[i - 1], cards[i]), `${cards[i - 1].name} before ${cards[i].name}`).toBeLessThan(0);
    }
  });
});

test.describe("accept and reject", () => {
  test.beforeAll(() => resetOverlay());

  test("AC2 [SEC MOD-2]: Accept with priority 3 spawns the pinned argv; the row moves to Accepted as sugg-<8 hex>", async ({ page }) => {
    await open(page);
    const id = idOf(PUBLISH.name);
    const order = await newIds(page);
    const next = order[order.indexOf(id) + 1];
    await expect(page.locator('[data-empty="accepted"]')).toBeVisible();
    const before = stubCalls().length;
    await card(page, id).getByLabel(/^Priority/).fill("3");
    await card(page, id).getByRole("button", { name: `Accept ${PUBLISH.name}` }).click();
    const row = await waitForAccepted(page, id);
    expect(callsSince(before)).toEqual([{ argv: ["flows", "accept", `--set=${SUGG_SET_ID}`, "--priority=3", "--json", "--", id], caller: "ui" }]);
    const flowId = `sugg-${id.slice(0, 8)}`;
    await expect(row.locator("[data-flow-link]")).toHaveText(flowId);
    await expect(row.locator("[data-flow-link]")).toHaveAttribute("href", `/sets/${SUGG_SET_ID}/flows/${flowId}`);
    await expect(row.locator("[data-priority]")).toHaveText("priority 3");
    await expect(row.locator('[data-suggestion-badge="accepted"]')).toHaveText("Accepted");
    // The page re-read the read library: the counts follow the overlay the CLI wrote.
    const total = expected().ranked.length;
    await expect(page.locator("[data-counts]")).toHaveText(`${total - 1} new · 1 accepted · 0 rejected`);
    await expect(page.locator(`[data-card-heading="${next}"]`)).toBeFocused();
    await page.reload();
    await expect(page.locator(`[data-accepted-id="${id}"] [data-priority]`)).toHaveText("priority 3");
    await expectAxeClean(page, "accepted");
  });

  test("AC3 [SEC MOD-2]: Reject spawns the pinned argv and the suggestion appears in the Rejected list", async ({ page }) => {
    await open(page);
    const id = idOf(BILLING.name);
    const rejected = page.locator('details[data-section="rejected"]');
    await expect(rejected.locator("summary")).toHaveText("Rejected (0)");
    await expect(rejected).not.toHaveAttribute("open", /.*/);
    const before = stubCalls().length;
    await card(page, id).getByRole("button", { name: `Reject ${BILLING.name}` }).click();
    await expect(rejected.locator("summary")).toHaveText("Rejected (1)");
    expect(callsSince(before)).toEqual([{ argv: ["flows", "reject", `--set=${SUGG_SET_ID}`, "--json", "--", id], caller: "ui" }]);
    await expect(card(page, id)).toHaveCount(0);
    await rejected.locator("summary").click();
    const row = rejected.locator(`[data-rejected-id="${id}"]`);
    await expect(row).toBeVisible();
    await expect(row.locator('[data-suggestion-badge="rejected"]')).toHaveText("Rejected");
    await expect(row.locator(".sugg-row-name")).toHaveText(BILLING.name);
    await expect(row.locator(".sugg-row-evidence")).toHaveText(`verb · verb: ${BILLING.name}`);
    await expect(row.locator(".sugg-row-time")).toHaveText(/^rejected \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC$/);
    await expect(row.getByRole("button", { name: `Accept instead ${BILLING.name}` })).toBeVisible();
    await expectAxeClean(page, "rejected (open)");
  });

  test("AC3 [SEC MOD-2]: a negative priority is sent as the single token --priority=-3", async ({ page }) => {
    await open(page);
    const id = (await newIds(page)).find((x) => x !== idOf(HOSTILE_TEXT))!;
    const name = (await card(page, id).locator("h4").textContent()) ?? "";
    const before = stubCalls().length;
    await card(page, id).getByLabel(/^Priority/).fill("-3");
    await card(page, id).getByRole("button", { name: `Accept ${name}` }).click();
    const row = await waitForAccepted(page, id);
    expect(callsSince(before)).toEqual([{ argv: ["flows", "accept", `--set=${SUGG_SET_ID}`, "--priority=-3", "--json", "--", id], caller: "ui" }]);
    await expect(row.locator("[data-priority]")).toHaveText("priority −3");
  });

  test("Accept instead on a rejected suggestion accepts it with no priority", async ({ page }) => {
    await open(page);
    const id = idOf(BILLING.name);
    const rejected = page.locator('details[data-section="rejected"]');
    await rejected.locator("summary").click();
    const before = stubCalls().length;
    await rejected.getByRole("button", { name: `Accept instead ${BILLING.name}` }).click();
    const row = page.locator(`[data-accepted-id="${id}"]`);
    await expect(row).toBeVisible();
    expect(callsSince(before)).toEqual([{ argv: ["flows", "accept", `--set=${SUGG_SET_ID}`, "--json", "--", id], caller: "ui" }]);
    await expect(row.locator("[data-priority]")).toHaveText("no priority");
    await expect(rejected.locator("summary")).toHaveText("Rejected (0)");
  });

  test("an invalid priority is a field error in the card and sends nothing", async ({ page }) => {
    await open(page);
    const id = (await newIds(page))[0];
    const c = card(page, id);
    const name = (await c.locator("h4").textContent()) ?? "";
    const before = stubCalls().length;
    for (const bad of ["101", "-101", "2.5", "abc"]) {
      await c.getByLabel(/^Priority/).fill(bad);
      await c.getByRole("button", { name: `Accept ${name}` }).click();
      const err = c.locator('[data-field-error="priority"]');
      await expect(err).toHaveText("Priority must be a whole number from −100 to 100.");
      await expect(c.getByLabel(/^Priority/)).toHaveAttribute("aria-invalid", "true");
      await expect(c.getByLabel(/^Priority/)).toHaveAttribute("aria-describedby", (await err.getAttribute("id")) ?? "");
    }
    await expectAxeClean(page, "field error");
    expect(callsSince(before)).toEqual([]);
    await expect(card(page, id)).toBeVisible();
  });
});

test.describe("error", () => {
  test.beforeAll(() => resetOverlay());
  test.afterAll(() => fs.rmSync(PLAN, { force: true }));

  test("AC4: a not-found envelope shows the designed text in the card, never raw stderr, and the list is unchanged", async ({ page }) => {
    await open(page);
    const listed = async () => ({
      new: await newIds(page),
      accepted: await page.locator("[data-accepted-id]").count(),
      rejected: await page.locator('details[data-section="rejected"] summary').textContent(),
      counts: await page.locator("[data-counts]").textContent(),
    });
    const before = await listed();
    const id = before.new[1];
    const c = card(page, id);
    const name = (await c.locator("h4").textContent()) ?? "";
    fs.writeFileSync(PLAN, JSON.stringify({ outcome: "not-found" }));
    const calls = stubCalls().length;
    await c.getByRole("button", { name: `Accept ${name}` }).click();
    const alert = c.getByRole("alert");
    await expect(alert).toHaveText("Not found. This suggestion no longer exists. Reload the page.");
    expect(callsSince(calls).map((x) => x.argv.slice(0, 2))).toEqual([["flows", "accept"]]);
    const body = await page.locator("body").innerText();
    for (const leak of ["RAW-STDERR", "/secret/path", "stub:"]) expect(body).not.toContain(leak);
    expect(await listed()).toEqual(before);
    await expect(c.getByRole("button", { name: `Accept ${name}` })).toHaveText(`Accept ${name}`);
    await expectAxeClean(page, "error (not-found)");
  });

  test("an overlay that cannot be read shows the designed read error with Retry", async ({ page }) => {
    fs.rmSync(PLAN, { force: true });
    fs.mkdirSync(path.join(E2E_HOME, "targets", SUGG_TARGET), { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(E2E_HOME, "targets", SUGG_TARGET, "overlay.json"), "{ not json");
    await open(page);
    await expect(page.locator('[data-unreadable="suggestions"]')).toContainText("Could not read suggestions.");
    await expect(page.locator('[data-retry="suggestions"]')).toHaveAttribute("href", PAGE);
    await expect(page.locator("body")).not.toContainText("not valid JSON");
    await expectAxeClean(page, "error (unreadable)");
    resetOverlay();
  });
});

test.describe("empty and not found", () => {
  test("empty: a set with no suggestions shows the designed sentence", async ({ page }) => {
    await open(page, `/sets/${EMPTY_SET_ID}/suggestions`);
    await expect(page.locator('[data-empty="suggestions"]')).toContainText("No suggestions yet. The crawler writes them as it explores.");
    await expect(page.locator("[data-counts]")).toHaveText("0 new · 0 accepted · 0 rejected");
    await expectAxeClean(page, "empty");
  });

  test("an unknown or malformed set id is the 404 page", async ({ page }) => {
    for (const url of ["/sets/nope-signed-out-set-20990101T000000Z/suggestions", "/sets/..%2Fetc/suggestions", "/sets/NOPE/suggestions"]) {
      const res = await page.goto(url);
      expect(res?.status(), url).toBe(404);
    }
  });
});

test.describe("keyboard", () => {
  test.beforeAll(() => resetOverlay());

  test("AC7: Priority, Accept, Reject and Accept instead work from the keyboard alone", async ({ page }) => {
    await open(page);
    const ids = await newIds(page);
    const first = ids[0];
    const name = (await card(page, first).locator("h4").textContent()) ?? "";
    const focusedMatches = (sel: string) => page.evaluate((s) => document.activeElement?.matches(s) ?? false, sel);
    const tabTo = async (sel: string, max = 80) => {
      for (let i = 0; i < max; i++) {
        if (await focusedMatches(sel)) return;
        await page.keyboard.press("Tab");
      }
      throw new Error(`Tab never reached ${sel}`);
    };
    await page.locator("body").focus();
    await tabTo(`article[data-suggestion-id="${first}"] [data-priority-input]`);
    await page.keyboard.type("7");
    await page.keyboard.press("Tab");
    expect(await focusedMatches(`article[data-suggestion-id="${first}"] [data-action="accept"]`)).toBe(true);
    let before = stubCalls().length;
    await page.keyboard.press("Enter");
    await waitForAccepted(page, first);
    expect(callsSince(before)).toEqual([{ argv: ["flows", "accept", `--set=${SUGG_SET_ID}`, "--priority=7", "--json", "--", first], caller: "ui" }]);
    await expect(page.getByRole("button", { name: `Accept ${name}` })).toHaveCount(0);

    // Focus is on the next card's heading; Tab reaches its Reject; Space rejects it.
    const second = ids[1];
    await expect(page.locator(`[data-card-heading="${second}"]`)).toBeFocused();
    await tabTo(`article[data-suggestion-id="${second}"] [data-action="reject"]`, 20);
    before = stubCalls().length;
    await page.keyboard.press("Space");
    await expect(card(page, second)).toHaveCount(0);
    expect(callsSince(before)).toEqual([{ argv: ["flows", "reject", `--set=${SUGG_SET_ID}`, "--json", "--", second], caller: "ui" }]);

    // The Rejected <details> opens with Enter and Accept instead is reachable and works by keyboard.
    await tabTo('details[data-section="rejected"] > summary', 200);
    await page.keyboard.press("Enter");
    await tabTo(`[data-rejected-id="${second}"] [data-action="accept-instead"]`, 10);
    before = stubCalls().length;
    await page.keyboard.press("Enter");
    await expect(page.locator(`[data-accepted-id="${second}"]`)).toBeVisible();
    expect(callsSince(before)).toEqual([{ argv: ["flows", "accept", `--set=${SUGG_SET_ID}`, "--json", "--", second], caller: "ui" }]);
  });
});

test.describe("guard and validation (raw node:http)", () => {
  test.beforeAll(() => resetOverlay());

  test("AC5 [SEC MOD-2]: hostile or malformed POSTs to /api/flows are refused and spawn nothing", async () => {
    const id = idOf(PUBLISH.name);
    const good = { action: "accept", setId: SUGG_SET_ID, id, priority: 3 };
    const json = { Origin: ORIGIN, "Content-Type": "application/json" };
    const cases: { what: string; headers: Record<string, string>; body: string; status: number; field?: string }[] = [
      { what: "cross-origin Origin", headers: { ...json, Origin: "http://evil.example" }, body: JSON.stringify(good), status: 403 },
      { what: "Origin of another loopback port", headers: { ...json, Origin: "http://127.0.0.1:3302" }, body: JSON.stringify(good), status: 403 },
      { what: "Sec-Fetch-Site cross-site", headers: { ...json, "Sec-Fetch-Site": "cross-site" }, body: JSON.stringify(good), status: 403 },
      { what: "no Origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(good), status: 403 },
      { what: "non-loopback Host", headers: { ...json, Host: `evil.example:${E2E_PORT}`, Origin: `http://evil.example:${E2E_PORT}` }, body: JSON.stringify(good), status: 403 },
      { what: "non-JSON content type", headers: { ...json, "Content-Type": "text/plain" }, body: JSON.stringify(good), status: 415 },
      { what: "form content type", headers: { ...json, "Content-Type": "application/x-www-form-urlencoded" }, body: "action=accept", status: 415 },
      { what: "upper-case id", headers: json, body: JSON.stringify({ ...good, id: id.toUpperCase() }), status: 400, field: "id" },
      { what: "15-hex id", headers: json, body: JSON.stringify({ ...good, id: id.slice(0, 15) }), status: 400, field: "id" },
      { what: "path id", headers: json, body: JSON.stringify({ ...good, id: "../../etc/passwd" }), status: 400, field: "id" },
      { what: "option-like id", headers: json, body: JSON.stringify({ ...good, id: "--json" }), status: 400, field: "id" },
      { what: "lone surrogate in id", headers: json, body: `{"action":"accept","setId":"${SUGG_SET_ID}","id":"${id.slice(0, 15)}\\ud800"}`, status: 400, field: "id" },
      { what: "priority 101", headers: json, body: JSON.stringify({ ...good, priority: 101 }), status: 400, field: "priority" },
      { what: "priority -101", headers: json, body: JSON.stringify({ ...good, priority: -101 }), status: 400, field: "priority" },
      { what: "priority 2.5", headers: json, body: JSON.stringify({ ...good, priority: 2.5 }), status: 400, field: "priority" },
      { what: "priority as a string", headers: json, body: JSON.stringify({ ...good, priority: "3" }), status: 400, field: "priority" },
      { what: "priority on a reject", headers: json, body: JSON.stringify({ ...good, action: "reject" }), status: 400, field: "priority" },
      { what: "action export", headers: json, body: JSON.stringify({ ...good, action: "export" }), status: 400, field: "action" },
      { what: "action rename", headers: json, body: JSON.stringify({ ...good, action: "rename" }), status: 400, field: "action" },
      { what: "action list", headers: json, body: JSON.stringify({ ...good, action: "list" }), status: 400, field: "action" },
      { what: "unlisted set", headers: json, body: JSON.stringify({ ...good, setId: "nope-signed-out-set-20990101T000000Z" }), status: 400, field: "setId" },
      { what: "set path", headers: json, body: JSON.stringify({ ...good, setId: `../sets/${SUGG_SET_ID}` }), status: 400, field: "setId" },
      { what: "extra key", headers: json, body: JSON.stringify({ ...good, out: "/tmp/x.json" }), status: 400, field: "body" },
      { what: "not JSON", headers: json, body: "{action: accept", status: 400, field: "body" },
      { what: "body over 4096 bytes", headers: json, body: JSON.stringify({ ...good, pad: "x".repeat(5000) }), status: 413, field: "body" },
    ];
    const before = stubCalls().length;
    for (const c of cases) {
      const r = await raw({ method: "POST", path: "/api/flows", headers: c.headers, body: c.body });
      expect(r.status, c.what).toBe(c.status);
      if (c.field) expect(JSON.parse(r.body), c.what).toEqual({ ok: false, error: { code: "invalid-config" }, field: c.field });
      expect(r.body, c.what).not.toContain("RAW-STDERR");
      expect(stubCalls().length, `${c.what}: no spawn`).toBe(before);
    }
    // Other methods are not routes; the same harness with a well-formed request does spawn (the control).
    const get = await raw({ method: "GET", path: "/api/flows" });
    expect(get.status).toBe(405);
    const ok = await raw({ method: "POST", path: "/api/flows", headers: json, body: JSON.stringify(good) });
    expect(ok.status).toBe(200);
    expect(JSON.parse(ok.body)).toEqual({ ok: true });
    expect(callsSince(before)).toEqual([{ argv: ["flows", "accept", `--set=${SUGG_SET_ID}`, "--priority=3", "--json", "--", id], caller: "ui" }]);
    resetOverlay();
  });
});

test.describe("no tracked writes", () => {
  test("AC6: git status is unchanged and no suggestions.json under the runs root changed", () => {
    expect(gitStatus()).toBe(gitBefore);
    expect(suggestionDigests()).toEqual(digestsBefore);
    expect(Object.keys(digestsBefore)).toEqual(expect.arrayContaining(SUGG_MEMBERS.map((m) => `${m.id}/suggestions.json`)));
  });
});
