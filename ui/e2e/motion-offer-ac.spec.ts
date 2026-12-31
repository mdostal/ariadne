// motion-offer-page (D24, beta): the @e2e scenarios of .pHive/epics/motion-grading/specs/motion-offer-page.feature
// that ./motion-offer.spec.ts does not reach, added by the test swarm (test-architect, step 2). Same server, fixtures
// and stub CLI: beforeAll runs fixtures/make-motion-offer.ts; afterAll removes the snapshots, the extra refused-offer
// snapshots made here and any stub plan. Each test names its scenario.
//
// Requirement: AC1, AC2, AC3, AC4, AC5 (per test). Types: happy_path, edge_case, error_state. Framework: Playwright.
// Platform: web (Chromium, the production standalone build).
//
// Where the build follows the design brief's revision 3 (0b) or CONTRACT.md instead of the feature's wording, the
// test checks the build's settled behaviour and says so (no theme query; "Pick" with aria-pressed and a "Picked"
// badge; a plain "Clear pick" button). .pHive/test-artifacts/motion-grading/motion-offer-page/ac-map.md lists them.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Frame, type Locator, type Page } from "@playwright/test";
import { E2E_HOME, E2E_PORT, E2E_ROOT, E2E_RUNS } from "./env";
import { armXss, expectNoXss, HTML_PAYLOAD } from "./fixtures/hostile";
import { MO_ALL, MO_BAD_PICKS, MO_HOSTILE, MO_MAIN, MO_PLAIN, MO_PRIVATE_ID, MO_SAVED, MO_STATE, MO_TARGET } from "./fixtures/motion-offer-set";
import { axe, raw, stubCalls } from "./helpers";

// Not serial: each test stands alone (a failure does not hide the rest); one worker runs them in order.

const REPO = path.resolve(__dirname, "..", "..");
const ORIGIN = `http://127.0.0.1:${E2E_PORT}`;
const PLAN = path.join(E2E_HOME, "stub-motion.json");
const PIN = JSON.parse(fs.readFileSync(path.join(REPO, "configs", "motion-catalogue.json"), "utf8")) as { tag: string; commit: string };
const PUBLIC_IDS = ["kit-press", "kit-bounce", "new-rows-undo-strip", "new-rows-hover-edge"];
const page$ = (id: string) => `/motion/offer/${id}`;
/** Extra snapshots this file writes, one per refused offer file (the `<target>-<role>-<viewport>-<stamp>` rule). */
const BAD_OFFERS = {
  link: `${MO_TARGET}-badlink-desktop-20261231T000000Z`,
  big: `${MO_TARGET}-badbig-desktop-20261231T000000Z`,
  json: `${MO_TARGET}-badjson-desktop-20261231T000000Z`,
  schema: `${MO_TARGET}-badschema-desktop-20261231T000000Z`,
  run: `${MO_TARGET}-badrun-desktop-20261231T000000Z`,
} as const;

/** Extra valid snapshots this file writes: an offered kind with no option, and a sample state that is not a state id. */
const EDGE_OFFERS = {
  empty: `${MO_TARGET}-emptykind-desktop-20261231T000000Z`,
  badState: `${MO_TARGET}-badstate-desktop-20261231T000000Z`,
  measured: `${MO_TARGET}-measured-desktop-20261231T000000Z`,
  skipped: `${MO_TARGET}-skipped-desktop-20261231T000000Z`,
  unpinned: `${MO_TARGET}-unpinned-desktop-20261231T000000Z`,
  hostile: `${MO_TARGET}-hostile2-desktop-20261231T000000Z`,
} as const;

/** Extra snapshots the PR #71 review tests write: a saved private pick the rebuilt offer no longer holds; a planted reason. */
const REVIEW_OFFERS = {
  stale: `${MO_TARGET}-stalepick-desktop-20261231T000000Z`,
  reason: `${MO_TARGET}-reason-desktop-20261231T000000Z`,
} as const;

const picksCalls = () => stubCalls().filter((c) => c.argv[0] === "motion" && c.argv[1] === "picks");

function resetRunFiles(): void {
  fs.rmSync(PLAN, { force: true });
  for (const id of [MO_MAIN, MO_PLAIN, MO_HOSTILE]) fs.rmSync(path.join(E2E_RUNS, id, "motion-picks.json"), { force: true });
}

test.beforeAll(() => {
  const r = spawnSync(process.execPath, ["--import", "tsx", "ui/e2e/fixtures/make-motion-offer.ts", E2E_RUNS], {
    cwd: REPO, encoding: "utf8", timeout: 120_000, env: { ...process.env, ARIADNE_HOME: E2E_HOME, ARIADNE_RUNS: E2E_RUNS },
  });
  expect(r.status, `${r.stdout}${r.stderr}`).toBe(0);
});
test.afterEach(() => resetRunFiles());
test.afterAll(() => {
  resetRunFiles();
  for (const id of [...MO_ALL, ...Object.values(BAD_OFFERS), ...Object.values(EDGE_OFFERS), ...Object.values(REVIEW_OFFERS)]) fs.rmSync(path.join(E2E_RUNS, id), { recursive: true, force: true });
});

async function open(page: Page, id = MO_MAIN): Promise<void> {
  const res = await page.goto(page$(id));
  expect(res?.status(), id).toBe(200);
  await expect(page.locator("[data-save]")).toBeVisible();
  // Hydrated: a fold toggled before that would not reach the form's open state until the mount effect reads it.
  await expect(page.locator("[data-save]")).toHaveAttribute("data-ready", "");
}

const kind = (page: Page, k: string): Locator => page.locator(`section[data-kind="${k}"]`);
const card = (page: Page, id: string): Locator => page.locator(`li[data-option="${id}"]`);
const pick = (page: Page, k: string, id: string): Locator => page.locator(`#pick-${k}-${id}`);
const fact = (page: Page, label: string): Locator => page.locator(`[data-fact="${label}"] dd`);
const fold = (page: Page, k: string): Locator => page.locator(`details[data-fold="${k}"]`);

/** Opens a kind's fold (rows-lists starts closed: only the first kind and kinds with a default or a saved pick open). */
async function openKind(page: Page, k: string): Promise<void> {
  if (!(await fold(page, k).evaluate((el) => (el as HTMLDetailsElement).open))) await fold(page, k).locator(":scope > summary").click();
  await expect(fold(page, k)).toHaveAttribute("open", "");
}
async function openAll(page: Page): Promise<void> {
  for (const k of ["solid-buttons", "rows-lists"]) await openKind(page, k);
}

async function framesReady(page: Page): Promise<void> {
  await openAll(page);
  for (const id of PUBLIC_IDS) {
    const slot = card(page, id).locator("[data-demo-status]");
    await slot.scrollIntoViewIfNeeded();
    await expect(slot, id).toHaveAttribute("data-demo-status", "ready", { timeout: 20_000 });
  }
}

/** The live frame of a public option (the newest one after a reload). */
function frameOf(page: Page, id: string): Frame {
  const f = page.frames().filter((x) => new URL(x.url() || "about:blank", "http://x").pathname.endsWith(`/embed/${id}`)).pop();
  expect(f, `${id}'s frame`).toBeTruthy();
  return f!;
}

/** Each public card's demo status, chip and reduced-motion copy: what a stray message must not change. */
async function cardStates(page: Page): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {};
  for (const id of PUBLIC_IDS) {
    const c = card(page, id);
    out[id] = [
      (await c.locator("[data-demo-status]").getAttribute("data-demo-status")) ?? "",
      (await c.locator("[data-case]").count()) ? await c.locator("[data-case]").innerText() : "",
      (await c.locator("[data-reduced]").count()) ? await c.locator("[data-reduced]").innerText() : "",
    ];
  }
  return out;
}

/** Running animations in a frame's document. */
const running = (f: Frame): Promise<number> => f.evaluate(() => document.getAnimations().filter((a) => a.playState === "running").length);

// ---------------------------------------------------------------- AC1: the page renders the offer

test("AC1: each option card shows its facts and each demo frame's document reports window.catalogue.ready", async ({ page }) => {
  await open(page);
  await framesReady(page);
  for (const id of PUBLIC_IDS) {
    const c = card(page, id);
    await expect(c.locator(".card-title"), `${id} name`).not.toBeEmpty();
    await expect(c.locator(".card-sub").first(), `${id} what you see`).not.toBeEmpty();
    await expect(c.locator(".badges .tag").first(), `${id} liveliness`).not.toBeEmpty();
    await expect(c.locator(".badges .tag").filter({ hasText: /^on / }), `${id} triggers`).toHaveCount(1);
    await expect(c.locator("[data-budget]"), `${id} budget in words`).toContainText(/Fits the budget|Outside the budget/);
    await expect(c.locator("[data-spec]"), `${id} spec line`).toContainText(/\d+ ms · /);
    await expect(c.locator("[data-history] li").first(), `${id} history`).toContainText(/Picked elsewhere: |Not picked elsewhere yet/);
    await expect(c.locator("[data-panel]"), `${id} panel`).toHaveText(/^(Panel: [\d.]+ of 10 \(advice\)|No panel score yet)$/);
    await expect(c.locator("iframe")).toHaveCount(1);
    expect(await frameOf(page, id).evaluate(() => (window as unknown as { catalogue?: { ready?: unknown } }).catalogue?.ready), `${id}: catalogue.ready`).toBe(true);
  }
});

test("AC1 @edge @security: a message from another card's frame, or one not well formed, changes no card", async ({ page }) => {
  await open(page);
  await framesReady(page);
  // Under the toggle each frame reports an end state, so a wrongly accepted message would change a chip.
  await page.locator("[data-reduce-toggle]").click();
  await framesReady(page);
  await expect(card(page, "kit-bounce").locator("[data-case]")).toHaveText("End state shown");
  await expect(card(page, "kit-press").locator("[data-case]")).toHaveText("Resting state shown");
  const before = await cardStates(page);
  const bounce = frameOf(page, "kit-bounce");
  const strays: unknown[] = [
    { type: "ariadne-demo", id: "kit-press", endState: "played", hasPlay: true }, // option A's frame, option B's id
    { type: "ariadne-demo", id: "kit-bounce", endState: "teleport" }, // its own id, an unknown end state
    { type: "something-else", id: "kit-bounce", endState: "rest" }, // its own id, another type
    "ariadne-demo", // a string
  ];
  for (const m of strays) {
    await bounce.evaluate((msg) => window.parent.postMessage(msg, "*"), m);
    await page.waitForTimeout(400);
    expect(await cardStates(page), JSON.stringify(m)).toEqual(before);
  }
  // The page itself posting a well-formed message for a shown option is not that card's frame either.
  await page.evaluate(() => window.postMessage({ type: "ariadne-demo", id: "kit-bounce", endState: "rest" }, "*"));
  await page.waitForTimeout(400);
  expect(await cardStates(page), "window.postMessage from the page").toEqual(before);
  // The control: the same message from kit-bounce's own frame does count, so the channel was open all along.
  await bounce.evaluate(() => window.parent.postMessage({ type: "ariadne-demo", id: "kit-bounce", endState: "rest" }, "*"));
  await expect(card(page, "kit-bounce").locator("[data-case]")).toHaveText("Resting state shown");
});

test("AC1: kinds without options are listed under Not offered here, with the command and no cards", async ({ page }) => {
  await open(page);
  const not = page.locator("#not-offered");
  await expect(not.locator("#kh-not-offered")).toContainText("Not offered here");
  await expect(not.locator('[data-not="ask-the-person"] h3')).toHaveText("Ask the person: the crawl cannot see these");
  await expect(not.locator('[data-not="not-seen"] h3')).toHaveText("Not seen on this site");
  await expect(not.locator("li[data-option], li[data-private], iframe, [data-pick], fieldset")).toHaveCount(0);
  await expect(not.locator("[data-command]")).toContainText("--kinds ");
  await expect(not.getByRole("button", { name: "Copy command" })).toBeVisible();
  for (const k of ["theme-switch", "page-changes", "scroll-reveals"]) await expect(page.locator(`section[data-kind="${k}"]`)).toHaveCount(0);
});

test("AC1: the page states the beta posture and its fact tiles reflect the offer", async ({ page }) => {
  await open(page);
  await expect(page.locator('[data-notice="how"]')).toContainText(
    "You choose. The panel's score is advice only. Only your own house defaults are preselected; someone else's pick is a label.",
  );
  await expect(fact(page, "Target")).toHaveText(MO_TARGET);
  await expect(fact(page, "Snapshot").locator("a")).toHaveAttribute("href", `/snapshots/${MO_MAIN}/overview`);
  await expect(fact(page, "Snapshot")).toHaveText(MO_MAIN);
  await expect(fact(page, "Catalogue")).toHaveText(`${PIN.tag} · ${PIN.commit.slice(0, 7)}`);
  await expect(fact(page, "Motion measured")).toHaveText("Not measured");
  // houseDefaults.present with one kind preselected (solid-buttons' kit-press).
  await expect(fact(page, "House defaults")).toHaveText("Present (1 kind)");
  // private.status merged: one named entry, spotted here (spotted 3).
  await expect(fact(page, "Private entries")).toHaveText("Merged: 1 named, 1 spotted here");
  await open(page, MO_PLAIN);
  await expect(fact(page, "House defaults")).toHaveText("None yet");
});

test("AC1: history is shown as labels and advice, with roles and never names", async ({ page }) => {
  await open(page);
  await expect(card(page, "kit-press").locator("[data-history] li").first()).toHaveText("Not picked elsewhere yet");
  await expect(card(page, "kit-press").locator("[data-panel]")).toHaveText(/^Panel: 7\.\d+ of 10 \(advice\)$/);
  await expect(card(page, "kit-bounce").locator("[data-panel]")).toHaveText("No panel score yet");
  const labels = await page.locator("[data-history] li").allInnerTexts();
  for (const l of labels.filter((x) => x.startsWith("Picked elsewhere: "))) expect(l.split(" · ").pop(), l).toMatch(/^(owner|client|user|team)$/);
});

/** A 1 x 1 PNG: the fixture states have no screenshot, so "Your site" would show "No screenshot for this state". */
const PNG_1X1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");

test("AC1: each kind shows the site's screenshot once, through the screenshot route; option cards point to it and hold no picture or link", async ({ page }) => {
  const dir = path.join(E2E_RUNS, MO_MAIN);
  const graphFile = path.join(dir, "graph.json");
  const graphText = fs.readFileSync(graphFile, "utf8");
  const g = JSON.parse(graphText) as { states: { id: string; screenshot: unknown }[] };
  const shotPath = `screens/${MO_STATE}.png`; // the reader's rule: screens/<name>.webp|png
  g.states.find((s) => s.id === MO_STATE)!.screenshot = { path: shotPath, kind: "full-page", format: "png", width: 1, height: 1, scrollX: 0, scrollY: 0 };
  fs.mkdirSync(path.join(dir, "screens"), { recursive: true });
  fs.writeFileSync(path.join(dir, shotPath), PNG_1X1, { mode: 0o600 });
  fs.writeFileSync(graphFile, JSON.stringify(g), { mode: 0o600 });
  try {
    await shotChecks(page);
  } finally {
    fs.writeFileSync(graphFile, graphText, { mode: 0o600 });
    fs.rmSync(path.join(dir, "screens"), { recursive: true, force: true });
  }
});

async function shotChecks(page: Page): Promise<void> {
  await open(page);
  // "Your site" is drawn only while its kind is open.
  await openAll(page);
  for (const k of ["solid-buttons", "rows-lists"]) {
    const shot = kind(page, k).locator("[data-kind-shot]");
    await expect(shot).toHaveCount(1);
    await expect(shot.locator(".mo-site-title")).toHaveText("Your site");
    // The image links to the whole screenshot (a new tab), loads eagerly (only open kinds hold it), and is never cropped: object-fit contain.
    const link = shot.locator("a[data-site-link]");
    await expect(link).toHaveAttribute("href", `/api/screenshot/${MO_MAIN}/${MO_STATE}`);
    await expect(link).toHaveAttribute("target", "_blank");
    const img = link.locator("img[data-site-img]");
    await expect(img).toHaveAttribute("src", `/api/screenshot/${MO_MAIN}/${MO_STATE}`);
    await expect(img).not.toHaveAttribute("loading", "lazy");
    await expect(img).toHaveAttribute("alt", /^Your site's whole page \/, where button “Open” was seen$/);
    expect(await img.evaluate((el) => getComputedStyle(el).objectFit)).toBe("contain");
    // From 1101 px the box follows the image at its own aspect ratio: only the 1 px border lies between them, so no
    // empty band shows (visual QA 2026-12-31T0757, finding 2).
    if ((page.viewportSize()?.width ?? 0) >= 1101) {
      await link.scrollIntoViewIfNeeded();
      await expect.poll(() => img.evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
      const [box, pic] = await Promise.all([link.boundingBox(), img.boundingBox()]);
      expect(Math.abs((box?.height ?? 0) - (pic?.height ?? 0)), `${k}: no empty band`).toBeLessThanOrEqual(2);
      expect(Math.abs((box?.width ?? 0) - (pic?.width ?? 0)), `${k}: no empty band`).toBeLessThanOrEqual(2);
    }
    // No .thumb here: the figure has no motion.
    await expect(shot.locator(".thumb")).toHaveCount(0);
    await expect(shot.locator("a[data-site-state]")).toHaveAttribute("href", `/snapshots/${MO_MAIN}/states/${MO_STATE}`);
    await expect(shot.locator(".mo-shot-cap")).toContainText("button “Open” on /");
    // Once per kind: no screenshot inside any card, only a text pointer to the figure.
    await expect(kind(page, k).locator("img[src^='/api/screenshot/']")).toHaveCount(1);
    const cards = kind(page, k).locator("li[data-option], li[data-private]");
    for (let i = 0; i < (await cards.count()); i++) {
      const c = cards.nth(i);
      await expect(c.locator("img")).toHaveCount(0);
      await expect(c.locator("a[href]")).toHaveCount(0);
      await expect(c.locator("[data-site-pointer]")).toHaveText("Compare it with “Your site”, the screenshot shown with this kind's options.");
    }
  }
}

test("AC1: a private entry is listed under its kind with what is known about it", async ({ page }) => {
  await open(page);
  const sec = kind(page, "rows-lists");
  await expect(sec.locator("h3.mo-sub").filter({ hasText: /^Private/ })).toHaveCount(1);
  const c = sec.locator(`li[data-private="${MO_PRIVATE_ID}"]`);
  await expect(c.locator(".tag")).toHaveText("Private");
  await expect(c.locator("[data-budget]")).toHaveAttribute("data-tone", "warn");
  await expect(c.locator("[data-budget]")).toHaveText("No public budget label; counted as outside the budget");
  await expect(c.locator(".card-sub")).toHaveText("Spotted here: 3");
  await expect(c.locator(`fieldset[data-rate="${MO_PRIVATE_ID}"]`)).toHaveCount(1);
  await expect(pick(page, "rows-lists", MO_PRIVATE_ID)).toHaveAttribute("aria-pressed", "false");
});

test("AC1 @security: a saved note holding markup is shown as text", async ({ page }) => {
  const saved = JSON.parse(fs.readFileSync(path.join(E2E_RUNS, MO_SAVED, "motion-picks.json"), "utf8")) as { run: string; picks: { note: string | null }[] };
  saved.run = MO_HOSTILE;
  saved.picks[0].note = `Hostile ${HTML_PAYLOAD}`;
  fs.writeFileSync(path.join(E2E_RUNS, MO_HOSTILE, "motion-picks.json"), `${JSON.stringify(saved, null, 2)}\n`, { mode: 0o600 });
  armXss(page);
  await open(page, MO_HOSTILE);
  await expect(page.locator('[data-notice="picks-unreadable"]')).toHaveCount(0);
  await expect(page.locator("#note-solid-buttons")).toHaveValue(`Hostile ${HTML_PAYLOAD}`);
  await expectNoXss(page, {});
  expect(await page.locator("img[src='x']").count()).toBe(0);
  expect(await page.evaluate(() => (window as unknown as { __xss?: unknown }).__xss)).toBeUndefined();
});

// ---------------------------------------------------------------- AC1: page states

const sha = (p: string) => createHash("sha256").update(fs.readFileSync(p)).digest("hex");

test("AC1 @security: a refused offer file shows the refusal and no paths, and the file is unchanged", async ({ page }) => {
  const mainDir = path.join(E2E_RUNS, MO_MAIN);
  const graphText = fs.readFileSync(path.join(mainDir, "graph.json"), "utf8");
  const offerText = fs.readFileSync(path.join(mainDir, "motion-offer.json"), "utf8");
  const forId = (id: string, t: string) => t.split(MO_MAIN).join(id);
  const plant: Record<keyof typeof BAD_OFFERS, (dir: string, id: string) => string> = {
    link: (dir, id) => {
      fs.writeFileSync(path.join(dir, "real-offer.json"), forId(id, offerText), { mode: 0o600 });
      fs.symlinkSync(path.join(dir, "real-offer.json"), path.join(dir, "motion-offer.json"));
      return path.join(dir, "real-offer.json");
    },
    big: (dir, id) => {
      fs.writeFileSync(path.join(dir, "motion-offer.json"), forId(id, offerText) + " ".repeat(8 * 1024 * 1024 + 1), { mode: 0o600 });
      return path.join(dir, "motion-offer.json");
    },
    json: (dir) => {
      fs.writeFileSync(path.join(dir, "motion-offer.json"), "{not json", { mode: 0o600 });
      return path.join(dir, "motion-offer.json");
    },
    schema: (dir, id) => {
      const o = JSON.parse(forId(id, offerText)) as { schema: number };
      o.schema = 2;
      fs.writeFileSync(path.join(dir, "motion-offer.json"), JSON.stringify(o), { mode: 0o600 });
      return path.join(dir, "motion-offer.json");
    },
    run: (dir) => {
      fs.writeFileSync(path.join(dir, "motion-offer.json"), offerText, { mode: 0o600 }); // MO_MAIN's offer: another run id
      return path.join(dir, "motion-offer.json");
    },
  };
  const before = picksCalls().length;
  for (const [what, id] of Object.entries(BAD_OFFERS) as [keyof typeof BAD_OFFERS, string][]) {
    const dir = path.join(E2E_RUNS, id);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "graph.json"), forId(id, graphText), { mode: 0o600 });
    const file = plant[what](dir, id);
    const hash = sha(file);
    const res = await page.goto(page$(id));
    expect(res?.status(), what).toBe(200);
    const alert = page.locator('[data-state="refused"]');
    await expect(alert, what).toHaveAttribute("role", "alert");
    await expect(alert).toContainText("Could not read this snapshot's motion offer.");
    await expect(alert.locator("[data-command]")).toHaveText(`ariadne motion offer ${id}`);
    await expect(page.locator("iframe, li[data-option], [data-save], [data-save-button]"), what).toHaveCount(0);
    const text = await page.locator("body").innerText();
    for (const p of [E2E_ROOT, E2E_HOME, E2E_RUNS, process.env.HOME, process.env.ARIADNE_REAL_HOME].filter((x): x is string => !!x)) {
      expect(text.includes(p), `${what}: no ${p} in the page`).toBe(false);
    }
    expect(sha(file), `${what}: the file is unchanged`).toBe(hash);
  }
  expect(picksCalls().length, "nothing spawned").toBe(before);
});

interface OfferJson {
  target: string;
  measured: boolean;
  private: { status: string; reason: string | null; pinned: boolean | null; note: string | null };
  kinds: { kind: string; name: string; options: unknown[]; private: { name: string | null }[]; samples: { state: string }[] }[];
}

/** Writes snapshot `id` as a copy of MO_MAIN (graph and offer, ids renamed), with `edit` applied to its offer. */
function snapshotFromMain(id: string, edit: (o: OfferJson) => void): void {
  const mainDir = path.join(E2E_RUNS, MO_MAIN);
  const forId = (t: string) => t.split(MO_MAIN).join(id);
  const dir = path.join(E2E_RUNS, id);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "graph.json"), forId(fs.readFileSync(path.join(mainDir, "graph.json"), "utf8")), { mode: 0o600 });
  const offer = JSON.parse(forId(fs.readFileSync(path.join(mainDir, "motion-offer.json"), "utf8"))) as OfferJson;
  edit(offer);
  fs.writeFileSync(path.join(dir, "motion-offer.json"), JSON.stringify(offer), { mode: 0o600 });
}

test("AC1 @edge: an offered kind with no fitting option says there is nothing to pick", async ({ page }) => {
  snapshotFromMain(EDGE_OFFERS.empty, (o) => {
    const k = o.kinds.find((x) => x.kind === "rows-lists")!;
    k.options = [];
    k.private = [];
  });
  await open(page, EDGE_OFFERS.empty);
  const sec = kind(page, "rows-lists");
  await expect(sec.locator("[data-empty-kind]")).toHaveText(
    "No catalogue option fits this kind yet. There is nothing to pick here; the kind is left out of your picks.",
  );
  await expect(sec.locator("[data-pick], fieldset, iframe, [data-demo-status]")).toHaveCount(0);
  // The other kind is still offered as before.
  await expect(kind(page, "solid-buttons").locator("li[data-option]")).toHaveCount(2);
});

test("AC1 @edge @security: a sample state that is not a state id builds no screenshot URL", async ({ page }) => {
  snapshotFromMain(EDGE_OFFERS.badState, (o) => {
    o.kinds.find((x) => x.kind === "solid-buttons")!.samples[0].state = "../../etc";
  });
  const shots: string[] = [];
  page.on("request", (r) => {
    if (new URL(r.url()).pathname.startsWith("/api/screenshot/")) shots.push(r.url());
  });
  await open(page, EDGE_OFFERS.badState);
  const sec = kind(page, "solid-buttons");
  await expect(sec.locator("[data-kind-shot], [data-site-pointer]")).toHaveCount(0);
  await expect(sec.locator("li[data-option]")).toHaveCount(2);
  await expect(sec.locator("[data-pick]")).toHaveCount(2);
  // The other kind's sample is a state id: its screenshot is asked for through the route, and it is the only kind that is.
  await openKind(page, "rows-lists");
  await expect(kind(page, "rows-lists").locator("[data-kind-shot]")).toHaveCount(1);
  await page.waitForLoadState("networkidle");
  for (const u of shots) expect(u, "no request for the bad state").toMatch(new RegExp(`/api/screenshot/${EDGE_OFFERS.badState}/${MO_STATE}$`));
  expect(shots.some((u) => /etc|%2E|\.\./i.test(u))).toBe(false);
});

test("AC1: the fact tiles read a measured offer, a skipped private merge and an unpinned one; a nameless private entry shows its id", async ({ page }) => {
  // measured is true and motion.json (Q5, the minimal valid file of test/motion-offer.test.ts) gives 2 of 2 states, 0 probes.
  snapshotFromMain(EDGE_OFFERS.measured, (o) => {
    o.measured = true;
  });
  const motion = {
    schema: 1, kind: "ariadne-quality-motion", run: EDGE_OFFERS.measured, crawler: "0.3.1", rules_version: "0.1.0",
    stats: {
      started_at: "2026-12-22T12:00:00.000Z", updated_at: "2026-12-22T12:01:30.000Z", complete: true, sessions: 1,
      states_total: 2, states_measured: 2, probes: 0, frames: 0, settle_ms: 0, settle_capped: 0, blocked_requests: 0,
      limits: { max_states: 200, max_probes_per_state: 12, settle_cap_ms: 3000 },
    },
    probes: [], findings: [], not_reachable: [], not_measurable: [],
  };
  fs.writeFileSync(path.join(E2E_RUNS, EDGE_OFFERS.measured, "motion.json"), JSON.stringify(motion), { mode: 0o600 });
  await open(page, EDGE_OFFERS.measured);
  await expect(fact(page, "Motion measured")).toHaveText("Yes: 2 of 2 states, 0 probes");

  snapshotFromMain(EDGE_OFFERS.skipped, (o) => {
    o.private = { status: "skipped", reason: "no checkout on this machine", pinned: null, note: null };
    for (const k of o.kinds) k.private = [];
  });
  await open(page, EDGE_OFFERS.skipped);
  // D4: a plain sentence; the CLI's own reason (paths, a full commit hash, a how-to) is never shown.
  await expect(fact(page, "Private entries")).toHaveText("Skipped: no private checkout on this machine");

  snapshotFromMain(EDGE_OFFERS.unpinned, (o) => {
    o.private.pinned = false;
    o.kinds.find((k) => k.kind === "rows-lists")!.private[0].name = null;
  });
  await open(page, EDGE_OFFERS.unpinned);
  await expect(fact(page, "Private entries")).toHaveText("Merged: 1 named, 1 spotted here · checkout not pinned");
  await expect(page.locator(`li[data-private="${MO_PRIVATE_ID}"] .card-title`)).toHaveText(MO_PRIVATE_ID);
});

test("AC1 @security: a kind name and the target holding markup are shown as text; private.reason is never shown", async ({ page }) => {
  const shown = `Hostile ${HTML_PAYLOAD}`;
  snapshotFromMain(EDGE_OFFERS.hostile, (o) => {
    o.target = shown;
    o.kinds.find((k) => k.kind === "solid-buttons")!.name = shown;
    o.private = { status: "skipped", reason: shown, pinned: null, note: null };
    for (const k of o.kinds) k.private = [];
  });
  armXss(page);
  await open(page, EDGE_OFFERS.hostile);
  await expect(fact(page, "Target")).toHaveText(shown);
  await expect(kind(page, "solid-buttons").locator("h2")).toContainText(shown);
  await expect(fact(page, "Private entries")).toHaveText("Skipped: no private checkout on this machine");
  await expectNoXss(page, { shown: [HTML_PAYLOAD] });
  expect(await page.locator("img[src='x']").count()).toBe(0);
});

test("AC2 AC3 @edge: a picks or house-defaults file the CLI refuses to replace is a 409 naming the file", async () => {
  // The CLI's side (exit 1, invalid-config, the file byte-identical) is test/motion-picks-cli.test.ts; here the route's
  // answer for it (CONTRACT.md: 409 with the field; the feature's "400" predates it).
  const body = JSON.stringify({ run: MO_MAIN, pickedBy: "owner", picks: [], ratings: [] });
  for (const field of ["motion-picks.json", "house-defaults.yaml"]) {
    fs.writeFileSync(PLAN, JSON.stringify({ outcome: "invalid-config", field }));
    const r = await raw({ method: "POST", path: "/api/motion/picks", headers: { "Content-Type": "application/json", Origin: ORIGIN }, body });
    expect(r.status, field).toBe(409);
    expect(JSON.parse(r.body), field).toEqual({ ok: false, error: { code: "invalid-config" }, field });
    expect(r.body).not.toContain("RAW-STDERR");
  }
  // Any other refused field is a 400.
  fs.writeFileSync(PLAN, JSON.stringify({ outcome: "invalid-config", field: "note" }));
  const r = await raw({ method: "POST", path: "/api/motion/picks", headers: { "Content-Type": "application/json", Origin: ORIGIN }, body });
  expect(r.status).toBe(400);
  expect(JSON.parse(r.body)).toEqual({ ok: false, error: { code: "invalid-config" }, field: "note" });
});

test("AC1: saved picks that cannot be read say so, and ratings and picks still change", async ({ page }) => {
  await open(page, MO_BAD_PICKS);
  await expect(page.locator('[data-notice="picks-unreadable"]')).toContainText("Your saved picks could not be read. The page starts from your house defaults.");
  await expect(page.locator("[data-save-button]")).toHaveAttribute("aria-disabled", "true");
  await pick(page, "solid-buttons", "kit-bounce").click();
  await expect(pick(page, "solid-buttons", "kit-bounce")).toHaveAttribute("aria-pressed", "true");
  await page.locator("label:has(#rate-solid-buttons-kit-bounce-2)").click();
  await expect(page.locator("#rate-solid-buttons-kit-bounce-2")).toBeChecked();
});

test("AC1 @edge: an unknown or malformed snapshot id is the house 404, and nothing is spawned", async ({ page }) => {
  const before = stubCalls().length;
  for (const id of ["no-such-snapshot", "..%2F..%2Fetc", "%00"]) {
    const res = await page.goto(`/motion/offer/${id}`);
    expect(res?.status(), id).toBe(404);
  }
  expect(stubCalls().length).toBe(before);
});

test("AC1 @security: the app's CSP frames the demo origin only; frame-ancestors and X-Frame-Options are unchanged", async ({ page }) => {
  await open(page);
  const demoOrigin = new URL((await card(page, "kit-press").locator("iframe").getAttribute("src")) ?? "").origin;
  expect(demoOrigin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  for (const p of [page$(MO_MAIN), "/"]) {
    const r = await raw({ path: p });
    const csp = String(r.headers["content-security-policy"]);
    const d = new Map(csp.split(";").map((x) => x.trim().split(/\s+/)).map(([k, ...v]) => [k, v]));
    expect(d.get("frame-src"), p).toEqual([demoOrigin]);
    expect(d.get("frame-ancestors"), p).toEqual(["'none'"]);
    expect(r.headers["x-frame-options"], p).toBe("DENY");
  }
});

// ---------------------------------------------------------------- AC2 / AC3 on the page

test("AC2: a save for a snapshot with no offer is not found", async () => {
  const id = `${MO_TARGET}-nothing-desktop-20261231T000000Z`;
  const r = await raw({ method: "POST", path: "/api/motion/picks", headers: { "Content-Type": "application/json", Origin: ORIGIN }, body: JSON.stringify({ run: id, pickedBy: "owner", picks: [], ratings: [] }) });
  expect(r.status).toBe(404);
  expect(JSON.parse(r.body)).toEqual({ ok: false, error: { code: "not-found" } });
});

test("AC3: the default checkbox is offered only once a public option is picked", async ({ page }) => {
  await open(page);
  await openKind(page, "rows-lists");
  await expect(page.locator("#default-rows-lists")).toBeDisabled();
  await expect(page.locator("#default-rows-lists-why")).toContainText("Pick an option first");
  await pick(page, "rows-lists", "new-rows-hover-edge").click();
  await expect(page.locator("#default-rows-lists")).toBeEnabled();
});

test("AC2 @a11y: a rating group is a radio group, Not rated by default, arrow keys stay in it, and focus shows the ring", async ({ page }) => {
  await open(page);
  await openKind(page, "rows-lists");
  const name = (await card(page, "new-rows-undo-strip").locator(".card-title").innerText()).trim();
  const group = card(page, "new-rows-undo-strip").locator("fieldset[data-rate]");
  await expect(group.locator("legend")).toHaveText(`Rate ${name} (1 to 5)`);
  await expect(page.locator("#rate-rows-lists-new-rows-undo-strip-0")).toBeChecked();
  await page.locator("#rate-rows-lists-new-rows-undo-strip-0").focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.locator("#rate-rows-lists-new-rows-undo-strip-1")).toBeChecked();
  await expect(page.locator("#rate-rows-lists-new-rows-undo-strip-1")).toBeFocused();
  await expect(page.locator("#rate-rows-lists-new-rows-hover-edge-0"), "the next option's group is untouched").toBeChecked();
  const ring = await page.locator("label:has(#rate-rows-lists-new-rows-undo-strip-1) > span").first().evaluate((el) => {
    const s = getComputedStyle(el);
    return { style: s.outlineStyle, offset: s.outlineOffset };
  });
  expect(ring.style).not.toBe("none");
  expect(ring.offset).toBe("2px");
});

test("AC2 @a11y: Pick is a toggle button described by the card's budget badge, and the summary announces the pick", async ({ page }) => {
  await open(page);
  await openKind(page, "rows-lists");
  const b = pick(page, "rows-lists", "new-rows-hover-edge");
  await expect(b).toHaveAttribute("type", "button");
  await expect(b).toHaveAttribute("aria-pressed", "false");
  await expect(b).toHaveAttribute("aria-describedby", "budget-rows-lists-new-rows-hover-edge");
  await b.focus();
  await page.keyboard.press("Enter");
  await expect(b).toHaveAttribute("aria-pressed", "true");
  const summary = kind(page, "rows-lists").locator("[data-summary] p[aria-live]");
  await expect(summary).toHaveAttribute("aria-live", "polite");
  await expect(summary).toContainText("Picked");
  await page.keyboard.press("Space");
  await expect(b).toHaveAttribute("aria-pressed", "false");
});

test("AC1 @a11y: states are announced in words, and icons are hidden from screen readers", async ({ page }) => {
  await open(page);
  await expect(page.locator('[data-save] [role="status"]')).toHaveCount(1);
  for (const k of ["solid-buttons", "rows-lists"]) await expect(kind(page, k).locator("[data-summary] p[aria-live='polite']")).toHaveCount(1);
  const svgs = page.locator("main svg");
  expect(await svgs.count()).toBeGreaterThan(0);
  expect(await svgs.evaluateAll((els) => els.filter((e) => e.getAttribute("aria-hidden") !== "true").length)).toBe(0);
});

// ---------------------------------------------------------------- AC4: writes from elsewhere are refused

test("AC4 @security: the proxy refusals the offer spec does not send are refused too, and nothing is spawned or written", async () => {
  const body = JSON.stringify({ run: MO_MAIN, pickedBy: "owner", picks: [], ratings: [] });
  const json = { "Content-Type": "application/json" };
  const cases: { headers: Record<string, string>; status: number }[] = [
    { headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: ORIGIN }, status: 415 },
    { headers: { ...json, Host: "evil.example", Origin: "http://evil.example" }, status: 403 },
    { headers: { ...json, Host: `evil.example:${E2E_PORT}`, Origin: ORIGIN }, status: 403 },
    { headers: { ...json, Origin: ORIGIN, Forwarded: "for=127.0.0.1;host=evil.example" }, status: 403 },
    { headers: { ...json, Origin: ORIGIN, "X-Forwarded-Host": "evil.example" }, status: 403 },
  ];
  const before = picksCalls().length;
  for (const c of cases) {
    const r = await raw({ method: "POST", path: "/api/motion/picks", headers: c.headers, body });
    expect(r.status, JSON.stringify(c.headers)).toBe(c.status);
  }
  expect(picksCalls().length).toBe(before);
  expect(fs.existsSync(path.join(E2E_RUNS, MO_MAIN, "motion-picks.json"))).toBe(false);
  expect(fs.existsSync(path.join(E2E_HOME, "scenarios", "motion", "house-defaults.yaml"))).toBe(false);
});

test("AC4 @security: a demo frame cannot write", async ({ page }) => {
  await open(page);
  await framesReady(page);
  const before = picksCalls().length;
  const outcome = await frameOf(page, "kit-press").evaluate(async (url) => {
    try {
      const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      return `answered ${r.status}`;
    } catch {
      return "blocked";
    }
  }, `${ORIGIN}/api/motion/picks`);
  expect(outcome, "connect-src 'none' (or the proxy's 403)").toMatch(/^(blocked|answered 403)$/);
  // The same request as the frame would send it (an opaque origin: Origin null) is refused by the proxy.
  const r = await raw({ method: "POST", path: "/api/motion/picks", headers: { "Content-Type": "application/json", Origin: "null" }, body: "{}" });
  expect(r.status).toBe(403);
  expect(picksCalls().length).toBe(before);
  expect(fs.existsSync(path.join(E2E_RUNS, MO_MAIN, "motion-picks.json"))).toBe(false);
});

test("AC4 @security: an oversized body is refused with 413 before any spawn", async () => {
  const before = picksCalls().length;
  const big = JSON.stringify({ run: MO_MAIN, pickedBy: "owner", picks: [], ratings: [], pad: "x".repeat(300 * 1024) });
  const r = await raw({ method: "POST", path: "/api/motion/picks", headers: { "Content-Type": "application/json", Origin: ORIGIN }, body: big });
  expect(r.status).toBe(413);
  expect(JSON.parse(r.body)).toEqual({ ok: false, error: { code: "invalid-config" }, field: "body" });
  expect(picksCalls().length).toBe(before);
  expect(fs.existsSync(path.join(E2E_RUNS, MO_MAIN, "motion-picks.json"))).toBe(false);
});

test("AC4 @edge: GET, PUT and DELETE on the save route do nothing", async () => {
  const before = picksCalls().length;
  for (const method of ["GET", "PUT", "DELETE"]) {
    // Content-Length is set by hand: Node's client does not frame a DELETE body by default, and the server would
    // read the stray bytes as a second, malformed request (a 400 from the HTTP parser, not from the app).
    const body = method === "GET" ? undefined : "{}";
    const headers: Record<string, string> = { "Content-Type": "application/json", Origin: ORIGIN, ...(body ? { "Content-Length": String(body.length) } : {}) };
    const r = await raw({ method, path: "/api/motion/picks", headers, body });
    expect([403, 405, 415], `${method} -> ${r.status}`).toContain(r.status);
  }
  expect(picksCalls().length).toBe(before);
});

// ---------------------------------------------------------------- AC5: reduced motion

test("AC5: without reduced motion the demos wait for Play, and no card shows a case chip or reduced-motion copy", async ({ page }) => {
  await open(page);
  await framesReady(page);
  for (const id of PUBLIC_IDS) expect(await running(frameOf(page, id)), `${id}: nothing runs before Play`).toBe(0);
  await expect(page.locator("[data-case], [data-reduced]")).toHaveCount(0);
});

test.describe("AC5 with the OS asking for reduced motion", () => {
  test.use({ reducedMotion: "reduce" });

  test("each frame is in reduce mode, shows its end state with nothing running, and the card says so with the option's own text", async ({ page }) => {
    await open(page);
    await framesReady(page);
    const words: Record<string, [string, string, string]> = {
      "kit-bounce": ["End state shown", "Reduced motion is on: this shows the end state, without movement.", "No hop and no squash; the shadow still shows on hover and focus."],
      "new-rows-hover-edge": ["End state shown", "Reduced motion is on: this shows the end state, without movement.", "The line and the tint appear at once."],
      "kit-press": ["Resting state shown", "Reduced motion is on: this demo has no still end state; it shows its resting state, without movement.", "The button does not shrink."],
    };
    for (const [id, [chip, copy, own]] of Object.entries(words)) {
      const f = frameOf(page, id);
      expect(await f.evaluate(() => document.documentElement.getAttribute("data-motion")), id).toBe("reduce");
      await expect.poll(() => running(f), { message: `${id}: nothing runs after the report`, timeout: 5_000 }).toBe(0);
      await expect(card(page, id).locator("[data-case]")).toHaveText(chip);
      const reduced = (await card(page, id).locator("[data-reduced]").innerText()).trim();
      expect(reduced, id).toBe(`${copy} ${own}`);
    }
  });

  test("a forced end state marks the hover demo's target with data-mk-end", async ({ page }) => {
    await open(page);
    await framesReady(page);
    const f = frameOf(page, "new-rows-hover-edge");
    // frame.js marks the stage's target (and its ancestors in the stage) with data-mk-end. (No catalogue attribute is
    // named here: test/ui-motion-demo-host-guard.test.ts keeps every file under ui/ free of them.)
    expect(await f.evaluate(() => document.querySelectorAll("[data-mk-end]").length)).toBeGreaterThan(0);
  });

  test("axe finds nothing on the page in light and dark (frames excluded)", async ({ page }) => {
    await open(page);
    await framesReady(page);
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      const v = (await axe(page)).map((x) => ({ ...x, nodes: x.nodes.filter((n) => !n.includes("iframe")) })).filter((x) => x.nodes.length > 0);
      expect(v, colorScheme).toEqual([]);
    }
  });
});

// ---------------------------------------------------------------- light, dark and desktop

test("AC1 @theme: the picked card shows the --verdigris-soft wash in light and dark", async ({ page }) => {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await open(page);
    const c = card(page, "kit-press");
    await expect(c).toHaveAttribute("data-picked", "");
    const [bg, wash] = await c.evaluate((el) => {
      const probe = document.createElement("div");
      probe.style.backgroundColor = "var(--verdigris-soft)";
      document.body.append(probe);
      const want = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return [getComputedStyle(el).backgroundColor, want];
    });
    expect(bg, colorScheme).toBe(wash);
  }
  await page.emulateMedia({ colorScheme: "light" });
});

test.describe("on a 1440 px desktop", () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  test("AC1: each demo slot is 312 px tall at the card's full width, with no transform or zoom", async ({ page }) => {
    await open(page);
    await openAll(page);
    for (const id of PUBLIC_IDS) {
      await card(page, id).locator("[data-demo-status]").scrollIntoViewIfNeeded();
      const slot = await card(page, id).locator(".mo-demo").boundingBox();
      const frame = await card(page, id).locator("iframe").boundingBox();
      const fig = await card(page, id).locator(".mo-fig").boundingBox();
      expect(Math.round(slot?.height ?? 0), id).toBe(312);
      expect(Math.abs((frame?.width ?? 0) - (slot?.width ?? 0)), id).toBeLessThanOrEqual(2);
      expect(Math.abs((slot?.width ?? 0) - (fig?.width ?? 0)), `${id}: full width`).toBeLessThanOrEqual(2);
      const t = await card(page, id).locator("iframe").evaluate((el) => [getComputedStyle(el).transform, getComputedStyle(el).zoom]);
      expect(t[0], id).toBe("none");
      expect(t[1], id).toBe("1");
      // D8: without a Play row the stage fills the frame, so no empty band shows under it.
      await expect(card(page, id).locator("[data-demo-status]"), id).toHaveAttribute("data-demo-status", "ready", { timeout: 20_000 });
      const demo = page.frames().find((f) => f.url().includes(`/embed/${id}`));
      expect(demo, `${id}'s frame`).toBeTruthy();
      const [stage, height, play, scroll, controls] = await demo!.evaluate(() => [
        document.querySelector(".cat-stage")?.getBoundingClientRect().height ?? 0,
        window.innerHeight,
        document.querySelector(".cat-controls :not([hidden])") !== null,
        document.documentElement.scrollHeight,
        document.querySelector(".cat-controls")?.getBoundingClientRect().bottom ?? 0,
      ] as const);
      if (!play) expect(Math.abs(stage - height), `${id}: the stage fills the frame`).toBeLessThanOrEqual(1);
      // Visual QA 2026-12-31T0757 finding 1: the embed is exactly the frame's height, so the Play row is never cut and
      // the frame never scrolls.
      expect(scroll, `${id}: nothing scrolls inside the frame`).toBeLessThanOrEqual(height);
      if (play) expect(controls, `${id}: the Play row ends inside the frame`).toBeLessThanOrEqual(height);
    }
  });
});

// ---------------------------------------------------------------- PR #71 independent review (should-fix and nits)

const saveButton = (page: Page): Locator => page.locator("[data-save-button]");
const saveStatus = (page: Page): Locator => page.locator('[data-save] [role="status"]');
async function closeKind(page: Page, k: string): Promise<void> {
  if (await fold(page, k).evaluate((el) => (el as HTMLDetailsElement).open)) await fold(page, k).locator(":scope > summary").click();
  await expect(fold(page, k)).not.toHaveAttribute("open", /.*/);
}
const lastBody = (before: number) => JSON.parse((picksCalls().slice(before)[0] as { stdin?: string } | undefined)?.stdin ?? "null") as { picks: { kind: string }[]; ratings: unknown[] } | null;

test.describe("PR #71 review", () => {
  test("review 1: a saved pick the rebuilt offer no longer holds is not restored; the kind says so and Save works", async ({ page }) => {
    // The offer was built again without the private checkout: no private entry, while motion-picks.json still holds one.
    snapshotFromMain(REVIEW_OFFERS.stale, (o) => {
      o.private = { status: "skipped", reason: null, pinned: null, note: null };
      for (const k of o.kinds) k.private = [];
    });
    const saved = {
      schema: 1, kind: "ariadne-motion-picks", run: REVIEW_OFFERS.stale, catalogue: { commit: PIN.commit },
      picks: [{ kind: "rows-lists", option: MO_PRIVATE_ID, source: "private", outsideBudget: true, trips: [], myDefault: false, note: "Held on purpose", pickedBy: "owner", date: "2026-12-30" }],
      ratings: [{ kind: "rows-lists", option: MO_PRIVATE_ID, rating: 4 }],
    };
    fs.writeFileSync(path.join(E2E_RUNS, REVIEW_OFFERS.stale, "motion-picks.json"), JSON.stringify(saved), { mode: 0o600 });
    await open(page, REVIEW_OFFERS.stale);
    // Save works: the stale pick and its rating are not posted (the CLI refuses an option the offer does not list).
    const before = picksCalls().length;
    await saveButton(page).click();
    await expect(saveStatus(page)).toContainText(/Saved at \d\d:\d\d: 0 picks, 0 ratings, 0 defaults\./);
    expect(lastBody(before)).toEqual(expect.objectContaining({ picks: [], ratings: [] }));
    // The kind starts open, with no pick, and says the saved pick is no longer offered.
    await expect(fold(page, "rows-lists")).toHaveAttribute("open", "");
    await expect(kind(page, "rows-lists").locator("[data-stale-pick]")).toHaveText(`Your saved pick “${MO_PRIVATE_ID}” is no longer offered here; pick again or leave it.`);
    await expect(kind(page, "rows-lists").locator("[data-summary]")).toContainText("No pick yet");
    await expect(page.locator("#note-rows-lists")).toHaveValue("");
    // Picking again replaces the note.
    await pick(page, "rows-lists", "new-rows-undo-strip").click();
    await expect(kind(page, "rows-lists").locator("[data-stale-pick]")).toHaveCount(0);
  });

  test("review 2: a refusal of the second kind's note marks and focuses that note, opening its kind, not the first kind's", async ({ page }) => {
    await open(page);
    await page.locator("#note-solid-buttons").fill("Calm forms");
    await openKind(page, "rows-lists");
    await pick(page, "rows-lists", "new-rows-undo-strip").click();
    await page.locator("#note-rows-lists").fill("Calm rows");
    await closeKind(page, "rows-lists");
    // The refusal contract: the leaf field, its list, the index in the posted picks and the kind.
    fs.writeFileSync(PLAN, JSON.stringify({ outcome: "invalid-config", field: "note", list: "picks", pick: 1, kind: "rows-lists" }));
    await saveButton(page).click();
    const rowsName = (await page.locator('[data-jump="rows-lists"] .row-title').textContent())?.trim();
    await expect(saveStatus(page)).toContainText(`Not saved: 1 note needs a change (${rowsName}). Nothing was written.`);
    await expect(fold(page, "rows-lists")).toHaveAttribute("open", "");
    await expect(page.locator("#note-rows-lists")).toBeFocused();
    await expect(page.locator("#note-rows-lists")).toHaveAttribute("aria-invalid", "true");
    await expect(page.locator("#note-rows-lists-error")).toContainText("e-mail address");
    await expect(page.locator("#note-solid-buttons")).not.toHaveAttribute("aria-invalid", /.*/);
    await expect(page.locator("#note-solid-buttons-error")).toHaveCount(0);
  });

  test("review 3a: with unsaved edits an in-app link asks first (dismiss stays, accept leaves) and a close asks; with none nothing asks", async ({ page, context }) => {
    const overview = `/snapshots/${MO_MAIN}/overview`;
    const back = page.locator(`a[data-back][href="${overview}"]`);
    // No unsaved edits: the link leaves at once and a close asks nothing.
    const asked: string[] = [];
    const onDialog = (d: { type: () => string; dismiss: () => Promise<void> }) => {
      asked.push(d.type());
      void d.dismiss();
    };
    page.on("dialog", onDialog);
    await open(page);
    await back.click();
    await expect(page).toHaveURL(new RegExp(`${overview}$`));
    page.off("dialog", onDialog);
    expect(asked, "nothing asks without unsaved edits").toEqual([]);

    // Unsaved edits: the link asks; dismissing keeps the page and the edit.
    await open(page);
    await pick(page, "solid-buttons", "kit-bounce").click();
    await expect(page.locator("[data-save] [data-unsaved]")).toBeVisible();
    const first = page.waitForEvent("dialog", { timeout: 5_000 });
    const click1 = back.click();
    const d1 = await first;
    expect(d1.type()).toBe("confirm");
    expect(d1.message()).toBe("You have unsaved changes. Leave this page without saving them?");
    await d1.dismiss();
    await click1;
    await expect(page).toHaveURL(new RegExp(`/motion/offer/${MO_MAIN}$`));
    await expect(pick(page, "solid-buttons", "kit-bounce")).toHaveAttribute("aria-pressed", "true");
    // Accepting leaves.
    const second = page.waitForEvent("dialog", { timeout: 5_000 });
    const click2 = back.click();
    await (await second).accept();
    await click2;
    await expect(page).toHaveURL(new RegExp(`${overview}$`));

    // beforeunload is registered while edits are unsaved: closing the page fires its dialog.
    const p2 = await context.newPage();
    await open(p2);
    await pick(p2, "solid-buttons", "kit-bounce").click();
    await expect(p2.locator("[data-save] [data-unsaved]")).toBeVisible();
    const unload = p2.waitForEvent("dialog", { timeout: 5_000 });
    await p2.close({ runBeforeUnload: true });
    const d3 = await unload;
    expect(d3.type()).toBe("beforeunload");
    await d3.accept();
    await expect.poll(() => p2.isClosed()).toBe(true);

    // And with no unsaved edits a close asks nothing.
    const p3 = await context.newPage();
    const asked3: string[] = [];
    p3.on("dialog", (d) => {
      asked3.push(d.type());
      void d.accept();
    });
    await open(p3);
    await p3.locator("#note-solid-buttons").click();
    await p3.close({ runBeforeUnload: true });
    await expect.poll(() => p3.isClosed()).toBe(true);
    expect(asked3).toEqual([]);
  });

  test("review 4: private.reason and private.note never reach the browser, in the HTML or the page data", async ({ page }) => {
    const planted = "PLANTED-REASON-7f3a";
    const plantedNote = "PLANTED-NOTE-7f3a";
    snapshotFromMain(REVIEW_OFFERS.reason, (o) => {
      o.private = { status: "failed", reason: planted, pinned: true, note: plantedNote };
      for (const k of o.kinds) k.private = [];
    });
    const r = await raw({ method: "GET", path: page$(REVIEW_OFFERS.reason) });
    expect(r.status).toBe(200);
    expect(r.body).toContain("Failed: the private checkout could not be read");
    expect(r.body).not.toContain(planted);
    expect(r.body).not.toContain(plantedNote);
    await open(page, REVIEW_OFFERS.reason);
    await expect(fact(page, "Private entries")).toHaveText("Failed: the private checkout could not be read");
    expect(await page.content()).not.toContain(planted);
  });

  test("review 5: an edit made while a save is in flight still shows as unsaved once the save answers", async ({ page }) => {
    fs.writeFileSync(PLAN, JSON.stringify({ delayMs: 2500 }));
    await open(page);
    await pick(page, "solid-buttons", "kit-bounce").click();
    const before = picksCalls().length;
    await saveButton(page).click();
    await expect(saveButton(page)).toHaveText("Saving…");
    await page.locator("label:has(#rate-solid-buttons-kit-bounce-2)").click();
    await expect(saveStatus(page)).toContainText("Saved at", { timeout: 15_000 });
    // The save holds what was sent (no rating); the rating made meanwhile is still unsaved.
    expect(lastBody(before)?.ratings).toEqual([]);
    await expect(page.locator("[data-save] [data-unsaved]")).toHaveText("Unsaved changes: 1");
    await expect(page.locator("[data-jump-save]")).toHaveText("Unsaved changes: 1");
    await expect(page.locator("#rate-solid-buttons-kit-bounce-2")).toBeChecked();
    // The pick that was sent is saved.
    await expect(kind(page, "solid-buttons").locator("[data-summary]")).toContainText("· saved");
  });

  test("review 6: Clear pick (or pressing the picked option again) also clears the kind's note and default, and the save sends none", async ({ page }) => {
    await open(page);
    await expect(pick(page, "solid-buttons", "kit-press")).toHaveAttribute("aria-pressed", "true");
    await page.locator("#note-solid-buttons").fill("Calm forms");
    await page.locator("#default-solid-buttons").check();
    await kind(page, "solid-buttons").locator("[data-clear-pick]").click();
    await expect(page.locator("#note-solid-buttons")).toHaveValue("");
    await expect(page.locator("#default-solid-buttons")).not.toBeChecked();
    await expect(page.locator(".mo-writes")).not.toContainText("house-defaults.yaml");
    // A pick made after that starts with no note and no default.
    await pick(page, "solid-buttons", "kit-press").click();
    await expect(page.locator("#note-solid-buttons")).toHaveValue("");
    await expect(page.locator("#default-solid-buttons")).not.toBeChecked();
    // Pressing the picked option's Pick again clears it the same way.
    await page.locator("#note-solid-buttons").fill("Again");
    await pick(page, "solid-buttons", "kit-press").click();
    await expect(pick(page, "solid-buttons", "kit-press")).toHaveAttribute("aria-pressed", "false");
    await expect(page.locator("#note-solid-buttons")).toHaveValue("");
    const before = picksCalls().length;
    await saveButton(page).click();
    await expect(saveStatus(page)).toContainText(/Saved at \d\d:\d\d: 0 picks, 0 ratings, 0 defaults\./);
    expect(lastBody(before)?.picks).toEqual([]);
  });

  test("review 7: a house-defaults.yaml past its size limit says so; an unreadable one keeps its own words", async ({ page }) => {
    fs.writeFileSync(PLAN, JSON.stringify({ outcome: "invalid-config", field: "house-defaults.yaml", reason: "too-large" }));
    await open(page);
    await page.locator("#default-solid-buttons").check();
    await saveButton(page).click();
    await expect(saveStatus(page)).toHaveText(
      "✕ Not saved: these defaults would make house-defaults.yaml larger than its size limit, so it was not changed. Nothing was written; mark fewer picks as your default.",
    );
    fs.writeFileSync(PLAN, JSON.stringify({ outcome: "invalid-config", field: "house-defaults.yaml" }));
    await saveButton(page).click();
    await expect(saveStatus(page)).toHaveText("✕ Not saved: your house-defaults.yaml could not be read, so it was not overwritten. Nothing was written.");
    await expect(page.locator("body")).not.toContainText("RAW-STDERR");
  });
});
