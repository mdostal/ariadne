// motion-offer-page (D24, beta): the motion offer page at /motion/offer/<snapshot id> on the production standalone
// build. Kinds, options and their demo frames (sandbox exactly allow-scripts, src on the demo host's own origin, the
// frame's message accepted); preselection only from the user's own house defaults (a pick elsewhere is a label); saved
// picks win; every offer string shown as text, never markup; Save through POST /api/motion/picks and the stub CLI
// (argv and the stdin body asserted), Saving..., Saved, a refused field and a refused file; cross-origin and
// wrong-type POSTs refused before any spawn; the reduced-motion toggle and the OS setting (reduce src and the copy);
// keyboard reach; axe in light and dark with the frames excluded; 390 px wide; the no-offer, refused, unreadable
// picks and catalogue-not-fetched states; the snapshot page's link. The fold (orchestrator ruling 2026-12-31): each
// kind is a <details>; the open set on load, no frame in a closed kind, the keyboard toggle, the summary's pick and
// rating, a save that carries a closed kind's changes, a jump that opens its kind, and a refused field that does.
// Spec: .pHive/epics/motion-grading/specs/motion-offer-page.feature
//
// beforeAll runs fixtures/make-motion-offer.ts: it seeds the pinned fixture catalogue into E2E_HOME and writes the
// snapshots of fixtures/motion-offer-set.ts into E2E_RUNS; afterAll removes the snapshots and any stub plan.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { E2E_HOME, E2E_PORT, E2E_RUNS } from "./env";
import { armXss, expectNoXss, TEXT_PAYLOADS } from "./fixtures/hostile";
import {
  MO_ALL, MO_BAD_PICKS, MO_ELSEWHERE_SITE, MO_HOSTILE, MO_MAIN, MO_NO_OFFER, MO_PLAIN, MO_PRIVATE_ID, MO_REFUSED, MO_SAVED,
} from "./fixtures/motion-offer-set";
import { axe, raw, stubCalls } from "./helpers";

test.describe.configure({ mode: "serial" });

const REPO = path.resolve(__dirname, "..", "..");
const ORIGIN = `http://127.0.0.1:${E2E_PORT}`;
const PLAN = path.join(E2E_HOME, "stub-motion.json");
const PIN = JSON.parse(fs.readFileSync(path.join(REPO, "configs", "motion-catalogue.json"), "utf8")) as { commit: string };
const DEPS = path.join(E2E_HOME, "deps", "motion-catalogue");
const page$ = (id: string) => `/motion/offer/${id}`;
const PUBLIC_IDS = ["kit-press", "kit-bounce", "new-rows-undo-strip", "new-rows-hover-edge"];

/** Stub log entries for `motion picks`, with the body it read on stdin. */
interface PicksCall {
  argv: string[];
  caller: string | null;
  stdin?: string;
}
const picksCalls = (): PicksCall[] => (stubCalls() as PicksCall[]).filter((c) => c.argv[0] === "motion" && c.argv[1] === "picks");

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
  for (const id of MO_ALL) fs.rmSync(path.join(E2E_RUNS, id), { recursive: true, force: true });
});

async function open(page: Page, id = MO_MAIN): Promise<void> {
  const res = await page.goto(page$(id));
  expect(res?.status(), id).toBe(200);
  await expect(page.locator("[data-save]")).toBeVisible();
  // The server-rendered form is visible before it hydrates; keys pressed then do nothing (a fragment jump still
  // focuses its tabIndex -1 heading natively). OfferForm sets data-ready once it has mounted.
  await expect(page.locator("[data-save]")).toHaveAttribute("data-ready", "");
}

const kind = (page: Page, k: string): Locator => page.locator(`section[data-kind="${k}"]`);
const card = (page: Page, id: string): Locator => page.locator(`li[data-option="${id}"]`);
const pick = (page: Page, k: string, id: string): Locator => page.locator(`#pick-${k}-${id}`);
const saveButton = (page: Page): Locator => page.locator("[data-save-button]");
const status = (page: Page): Locator => page.locator('[data-save] [role="status"]');
const KINDS = ["solid-buttons", "rows-lists"];
const fold = (page: Page, k: string): Locator => page.locator(`details[data-fold="${k}"]`);
const foldSummary = (page: Page, k: string): Locator => fold(page, k).locator(":scope > summary");
const isOpen = (page: Page, k: string): Promise<boolean> => fold(page, k).evaluate((el) => (el as HTMLDetailsElement).open);

/** Opens a kind's fold (a click on its summary) unless it is open already. */
async function openKind(page: Page, k: string): Promise<void> {
  if (!(await isOpen(page, k))) await foldSummary(page, k).click();
  await expect(fold(page, k)).toHaveAttribute("open", "");
}
/** Closes a kind's fold unless it is closed already. */
async function closeKind(page: Page, k: string): Promise<void> {
  if (await isOpen(page, k)) await foldSummary(page, k).click();
  await expect(fold(page, k)).not.toHaveAttribute("open", /.*/);
}
async function openAll(page: Page): Promise<void> {
  for (const k of KINDS) await openKind(page, k);
}

/** Opens every kind, then waits until every public frame has posted its message (data-demo-status="ready"). */
async function framesReady(page: Page): Promise<void> {
  await openAll(page);
  for (const id of PUBLIC_IDS) {
    // A frame reports once it is on screen (the browser holds an unseen frame's rendering): each is brought into view.
    const slot = card(page, id).locator("[data-demo-status]");
    await slot.scrollIntoViewIfNeeded();
    await expect(slot, id).toHaveAttribute("data-demo-status", "ready", { timeout: 20_000 });
  }
}

/** axe in light and dark, with the demo frames (another origin, judged on their own) excluded. */
async function expectAxeClean(page: Page, what: string): Promise<void> {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    const v = (await axe(page)).map((x) => ({ ...x, nodes: x.nodes.filter((n) => !n.includes("iframe")) })).filter((x) => x.nodes.length > 0);
    expect(v, `${what} (${colorScheme})`).toEqual([]);
  }
  await page.emulateMedia({ colorScheme: "light" });
}

test("the page shows the offered kinds, their options in rank order and a sandboxed frame per option on the demo origin", async ({ page }) => {
  await open(page);
  await expect(page.locator("h1")).toHaveText("Motion offer");
  await expect(page.locator("[data-beta]")).toHaveText("Beta");
  await expect(page).toHaveTitle(/Motion offer · mo-fixture · Ariadne/);
  expect(await page.locator("section[data-kind]").evaluateAll((els) => els.map((e) => e.getAttribute("data-kind")))).toEqual(["solid-buttons", "rows-lists"]);
  expect(await kind(page, "solid-buttons").locator("li[data-option]").evaluateAll((els) => els.map((e) => e.getAttribute("data-option")))).toEqual(["kit-press", "kit-bounce"]);
  expect(await kind(page, "rows-lists").locator("li[data-option]").evaluateAll((els) => els.map((e) => e.getAttribute("data-option")))).toEqual(["new-rows-undo-strip", "new-rows-hover-edge"]);
  // rows-lists starts closed (the fold): opened, its cards show.
  await openKind(page, "rows-lists");
  await expect(kind(page, "rows-lists").locator(`li[data-private="${MO_PRIVATE_ID}"]`)).toBeVisible();
  // No judge's checkout on this machine: the private card says so and has no frame.
  await expect(page.locator(`li[data-private="${MO_PRIVATE_ID}"] [data-demo-none]`)).toHaveText("No demo: the private package's demo page is not on this machine.");
  await expect(page.locator(`li[data-private="${MO_PRIVATE_ID}"] iframe`)).toHaveCount(0);

  // The budget label: kit-bounce trips two rules, kit-press fits.
  await expect(card(page, "kit-bounce").locator("[data-budget]")).toHaveAttribute("data-tone", "warn");
  await expect(card(page, "kit-bounce").locator("[data-budget]")).toContainText("Outside the budget");
  await expect(card(page, "kit-press").locator("[data-budget]")).toHaveText("Fits the budget");
  await expect(card(page, "kit-bounce").locator("[data-history]")).toContainText(`Picked elsewhere: ${MO_ELSEWHERE_SITE} · 2026-12-20 · client`);
  await expect(card(page, "kit-press").locator("[data-panel]")).toContainText("of 10 (advice)");

  await framesReady(page);
  for (const id of PUBLIC_IDS) {
    const f = card(page, id).locator("iframe");
    await expect(f).toHaveCount(1);
    expect(await f.getAttribute("sandbox"), id).toBe("allow-scripts");
    expect(await f.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(await f.getAttribute("loading")).toBeNull(); // eager: the fold, not lazy loading, bounds the frames
    expect(await f.getAttribute("title")).toMatch(/^Demo: /);
    const src = new URL((await f.getAttribute("src")) ?? "");
    expect(src.hostname).toBe("127.0.0.1");
    expect(src.origin, "the demo host is its own origin").not.toBe(ORIGIN);
    expect(src.pathname).toBe(`/public/${PIN.commit}/embed/${id}`);
    expect(src.search, "motion is allowed: no reduce query").toBe("");
  }
  // Hover demos say how they work on touch (shown only where nothing can hover); a press-only demo does not.
  await expect(card(page, "new-rows-hover-edge").locator("[data-touch]")).toHaveCount(1);
  await expect(card(page, "new-rows-hover-edge").locator("[data-touch]")).toBeHidden();
  await expect(card(page, "kit-press").locator("[data-touch]")).toHaveCount(0);

  // Not offered: the chips, grouped, and the command.
  await expect(page.locator('[data-not="ask-the-person"] li')).toHaveCount(3);
  await expect(page.locator('[data-not="not-seen"] li')).toHaveCount(16);
  await expect(page.locator("#not-offered [data-command]")).toHaveText(`ariadne motion offer ${MO_MAIN} --kinds solid-buttons,rows-lists,cards`);
});

test("a frame's message counts only from its own frame; a silent frame times out and the card still works", async ({ page }) => {
  // kit-press's frame loads a page that never posts; the app's own window then posts a well-formed message for it.
  await page.route("**/embed/kit-press", (r) => r.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>silent</title><p>silent</p>" }));
  await open(page);
  const slot = card(page, "kit-press").locator("[data-demo-status]");
  await expect(card(page, "kit-press").locator("iframe")).toHaveCount(1);
  await slot.scrollIntoViewIfNeeded();
  await page.evaluate(() => window.postMessage({ type: "ariadne-demo", id: "kit-press", endState: "played", hasPlay: true }, "*"));
  await page.waitForTimeout(1000);
  await expect(slot).toHaveAttribute("data-demo-status", "loading");
  await expect(slot).toHaveAttribute("data-demo-status", "timeout", { timeout: 15_000 });
  await expect(slot).toContainText("The demo did not load. The rest of this card still works; reload the page to try again.");
  await card(page, "kit-bounce").locator("[data-demo-status]").scrollIntoViewIfNeeded();
  await expect(card(page, "kit-bounce").locator("[data-demo-status]")).toHaveAttribute("data-demo-status", "ready");
  await pick(page, "solid-buttons", "kit-bounce").click();
  await expect(pick(page, "solid-buttons", "kit-bounce")).toHaveAttribute("aria-pressed", "true");
});

test("preselection comes only from the user's own house defaults; a pick elsewhere is a label", async ({ page }) => {
  await open(page);
  await expect(pick(page, "solid-buttons", "kit-press")).toHaveAttribute("aria-pressed", "true");
  await expect(card(page, "kit-press").locator("[data-house-default]")).toHaveText("Your house default");
  // O1: the label stays "Pick" (name: the word plus the option); the card's badge says Picked.
  const kitPressName = (await card(page, "kit-press").locator(".card-title").innerText()).trim();
  await expect(pick(page, "solid-buttons", "kit-press")).toHaveAccessibleName(`Pick ${kitPressName}`);
  await expect(pick(page, "solid-buttons", "kit-press")).not.toHaveAttribute("aria-label", /.*/);
  await expect(card(page, "kit-press").locator("[data-badge-picked]")).toHaveText("Picked, not saved");
  await expect(card(page, "kit-bounce").locator("[data-badge-picked]")).toHaveCount(0);
  // The words do not change with the state: "Pick" plus the hidden option name, pressed or not.
  const bounceName = (await card(page, "kit-bounce").locator(".card-title").innerText()).trim();
  await expect(pick(page, "solid-buttons", "kit-bounce")).toHaveText(`Pick ${bounceName}`);
  await pick(page, "solid-buttons", "kit-bounce").click();
  await expect(pick(page, "solid-buttons", "kit-bounce")).toHaveAttribute("aria-pressed", "true");
  await expect(pick(page, "solid-buttons", "kit-bounce")).toHaveText(`Pick ${bounceName}`);
  await expect(pick(page, "solid-buttons", "kit-press")).toHaveAttribute("aria-pressed", "false");
  await expect(pick(page, "solid-buttons", "kit-press")).toHaveText(`Pick ${kitPressName}`);
  await expect(card(page, "kit-bounce").locator("[data-badge-picked]")).toHaveText("Picked, not saved");
  // D3: an unsaved out-of-budget pick never says it is saved.
  const outside = kind(page, "solid-buttons").locator("[data-outside]");
  await expect(outside).toContainText("When you save it, it is marked as outside the budget. It changes no check.");
  await expect(outside).not.toContainText("It is saved");
  // D6: the pressed Pick takes the chosen chip's ink fill at the button itself; an unpressed one does not.
  const fill = (id: string) =>
    pick(page, "solid-buttons", id).evaluate((el) => {
      const probe = document.createElement("div");
      probe.style.backgroundColor = "var(--ink)";
      document.body.append(probe);
      const ink = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return getComputedStyle(el).backgroundColor === ink;
    });
  expect(await fill("kit-bounce")).toBe(true);
  expect(await fill("kit-press")).toBe(false);
  await open(page);
  await expect(pick(page, "solid-buttons", "kit-bounce")).toHaveAttribute("aria-pressed", "false");
  for (const id of ["new-rows-undo-strip", "new-rows-hover-edge"]) await expect(pick(page, "rows-lists", id)).toHaveAttribute("aria-pressed", "false");
  await expect(kind(page, "rows-lists").locator("[data-summary]")).toContainText("No pick yet");
  await expect(status(page)).toHaveAttribute("data-status", "idle");

  await open(page, MO_PLAIN);
  for (const id of ["kit-press", "kit-bounce"]) await expect(pick(page, "solid-buttons", id)).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("[data-house-default]")).toHaveCount(0);
  await expect(card(page, "kit-bounce").locator("[data-history]")).toContainText("Picked elsewhere");
});

test("saved picks win over house defaults and show who picked them", async ({ page }) => {
  await open(page, MO_SAVED);
  await expect(pick(page, "solid-buttons", "kit-bounce")).toHaveAttribute("aria-pressed", "true");
  await expect(pick(page, "solid-buttons", "kit-press")).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("#note-solid-buttons")).toHaveValue("Lively on purpose");
  await expect(page.locator("#rate-solid-buttons-kit-bounce-4")).toBeChecked();
  await expect(page.locator("#picked-by")).toHaveValue("client");
  await expect(kind(page, "solid-buttons").locator("[data-summary]")).toContainText("outside the budget · saved · picked as client on 2026-12-30");
  await expect(kind(page, "solid-buttons").locator("[data-outside]")).toContainText("It is saved and marked as outside the budget. It changes no check.");
  await expect(page.locator('[data-jump="solid-buttons"] [data-jump-state]')).toHaveText("picked");
});

test("every offer string is shown as text, never as markup", async ({ page }) => {
  armXss(page);
  await open(page, MO_HOSTILE);
  await page.locator("section[data-kind] details.mo-source").first().locator("summary").click();
  await expectNoXss(page, { shown: TEXT_PAYLOADS });
  expect(await page.locator("img[src='x']").count()).toBe(0);
  expect(await page.locator("main script").count()).toBe(0);
});

test("Save posts the Q7 body to the CLI on stdin and says Saved", async ({ page }) => {
  await open(page);
  await openKind(page, "rows-lists");
  await pick(page, "rows-lists", "new-rows-undo-strip").click();
  await expect(pick(page, "rows-lists", "new-rows-undo-strip")).toHaveAttribute("aria-pressed", "true");
  await page.locator("label:has(#rate-solid-buttons-kit-bounce-3)").click();
  await expect(page.locator("#rate-solid-buttons-kit-bounce-3")).toBeChecked();
  await page.locator("#note-solid-buttons").fill("Calm\nfor the forms");
  await expect(page.locator("#note-solid-buttons")).toHaveValue("Calm for the forms");
  await page.locator("#default-solid-buttons").check();
  await expect(page.locator("#default-rows-lists")).toBeEnabled();
  await page.locator("#picked-by").selectOption("team");
  // The unsaved count shows beside the status, outside the live region: an edit is announced once, not twice.
  await expect(page.locator("[data-save] [data-unsaved]")).toContainText("Unsaved changes:");
  await expect(status(page)).toHaveAttribute("data-status", "unsaved");
  await expect(status(page)).not.toContainText("Unsaved changes:");
  await expect(page.locator(".mo-writes")).toContainText("and house-defaults.yaml because 1 pick is marked as your default");

  const before = picksCalls().length;
  await saveButton(page).click();
  await expect(status(page)).toContainText(/Saved at \d\d:\d\d: 2 picks, 1 rating, 1 default\./);
  const calls = picksCalls().slice(before);
  expect(calls).toHaveLength(1);
  expect(calls[0].argv).toEqual(["motion", "picks", "--json", "--", MO_MAIN]);
  expect(calls[0].caller).toBe("ui");
  expect(JSON.parse(calls[0].stdin ?? "")).toEqual({
    run: MO_MAIN,
    pickedBy: "team",
    picks: [
      { kind: "solid-buttons", option: "kit-press", source: "public", myDefault: true, note: "Calm for the forms" },
      { kind: "rows-lists", option: "new-rows-undo-strip", source: "public", myDefault: false, note: null },
    ],
    ratings: [{ kind: "solid-buttons", option: "kit-bounce", rating: 3 }],
  });
  expect(fs.existsSync(path.join(E2E_RUNS, MO_MAIN, "motion-picks.json"))).toBe(true);
  await expect(page.locator('[data-jump="rows-lists"] [data-jump-state]')).toHaveText("picked");
  await expect(kind(page, "rows-lists").locator("[data-summary]")).toContainText("saved · picked as team");

  // Reloaded, the saved file is what the page shows.
  await open(page);
  await expect(pick(page, "rows-lists", "new-rows-undo-strip")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#picked-by")).toHaveValue("team");
});

test("Clear pick is a plain button: it clears the kind's pick, keeps focus and is then aria-disabled", async ({ page }) => {
  await open(page);
  const clear = kind(page, "solid-buttons").locator("[data-clear-pick]");
  await expect(clear).toHaveAccessibleName("Clear pick for Solid buttons");
  await expect(clear).not.toHaveAttribute("aria-pressed", /.*/);
  await expect(clear).not.toHaveAttribute("aria-disabled", /.*/);
  await clear.focus();
  await page.keyboard.press("Enter");
  await expect(pick(page, "solid-buttons", "kit-press")).toHaveAttribute("aria-pressed", "false");
  await expect(kind(page, "solid-buttons").locator("[data-summary]")).toContainText("No pick yet");
  await expect(clear).toBeFocused();
  await expect(clear).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Enter");
  await expect(clear).toBeFocused();
  await expect(pick(page, "solid-buttons", "kit-press")).toHaveAttribute("aria-pressed", "false");
  await expect(kind(page, "rows-lists").locator("[data-clear-pick]")).toHaveAttribute("aria-disabled", "true");
});

test("a private pick is counted outside the budget and cannot be a default", async ({ page }) => {
  await open(page);
  await openKind(page, "rows-lists");
  await pick(page, "rows-lists", MO_PRIVATE_ID).click();
  await expect(kind(page, "rows-lists").locator("[data-outside]")).toContainText("No public budget label");
  await expect(page.locator("#default-rows-lists")).toBeDisabled();
  await expect(page.locator("#default-rows-lists-why")).toContainText("house defaults hold public catalogue options only");
  const before = picksCalls().length;
  await saveButton(page).click();
  await expect(status(page)).toContainText("Saved at");
  const body = JSON.parse(picksCalls().slice(before)[0].stdin ?? "") as { picks: { option: string; source: string; myDefault: boolean }[] };
  expect(body.picks.find((p) => p.option === MO_PRIVATE_ID)).toEqual(expect.objectContaining({ source: "private", myDefault: false }));
});

test("while saving the button says Saving... and a second press sends nothing", async ({ page }) => {
  fs.writeFileSync(PLAN, JSON.stringify({ delayMs: 2500 }));
  await open(page);
  await pick(page, "solid-buttons", "kit-bounce").click();
  const before = picksCalls().length;
  await saveButton(page).click();
  await expect(saveButton(page)).toHaveText("Saving…");
  await expect(saveButton(page)).toHaveAttribute("aria-disabled", "true");
  await expect(page.locator("[data-save]")).toHaveAttribute("aria-busy", "true");
  // aria-disabled keeps the button pressable (and focusable): force skips Playwright's wait for an enabled button.
  await saveButton(page).click({ force: true });
  await expect(status(page)).toContainText("Saved at", { timeout: 15_000 });
  expect(picksCalls().length - before).toBe(1);
});

test("a refused note is marked and focused; the CLI's message never shows", async ({ page }) => {
  await open(page);
  await page.locator("#note-solid-buttons").fill("mail me at someone@example.test");
  await saveButton(page).click();
  await expect(status(page)).toContainText("Not saved: 1 note needs a change (Solid buttons). Nothing was written.");
  await expect(page.locator("#note-solid-buttons")).toBeFocused();
  await expect(page.locator("#note-solid-buttons")).toHaveAttribute("aria-invalid", "true");
  await expect(page.locator("#note-solid-buttons-error")).toContainText("e-mail address");
  await expect(page.locator("body")).not.toContainText("RAW-STDERR");
  await expect(page.locator("body")).not.toContainText("/secret/path");
  expect(fs.existsSync(path.join(E2E_RUNS, MO_MAIN, "motion-picks.json"))).toBe(false);
});

test("a picks file the CLI will not replace is named; an internal failure says Ariadne did not answer", async ({ page }) => {
  fs.writeFileSync(PLAN, JSON.stringify({ outcome: "invalid-config", field: "motion-picks.json" }));
  await open(page);
  await saveButton(page).click();
  await expect(status(page)).toContainText("your saved picks file could not be read, so it was not overwritten");
  fs.writeFileSync(PLAN, JSON.stringify({ outcome: "internal" }));
  await saveButton(page).click();
  await expect(status(page)).toContainText("Ariadne did not answer. Nothing was written; try again.");
  await expect(page.locator("body")).not.toContainText("RAW-STDERR");
});

test("a partial save names what was saved and what was not, and never says nothing was written", async ({ page }) => {
  for (const code of ["internal", "invalid-config"]) {
    fs.rmSync(path.join(E2E_RUNS, MO_MAIN, "motion-picks.json"), { force: true });
    fs.writeFileSync(PLAN, JSON.stringify({ partial: code }));
    await open(page);
    await pick(page, "solid-buttons", "kit-bounce").click();
    await saveButton(page).click();
    await expect(page.locator('[data-status="partial"]')).toBeVisible();
    await expect(status(page)).toContainText("Saved only in part: your picks, ratings and notes were written to motion-picks.json, but house-defaults.yaml was not written");
    await expect(status(page)).not.toContainText("Nothing was written");
    await expect(page.locator("body")).not.toContainText("RAW-STDERR");
    await expect(page.locator("body")).not.toContainText("/secret/path");
    await expect(page.locator("[data-unsaved]")).toHaveCount(0);
    expect(fs.existsSync(path.join(E2E_RUNS, MO_MAIN, "motion-picks.json"))).toBe(true);
  }
});

test("cross-origin and wrong-type POSTs are refused before any spawn", async () => {
  const body = JSON.stringify({ run: MO_MAIN, pickedBy: "owner", picks: [], ratings: [] });
  const json = { "Content-Type": "application/json" };
  const before = picksCalls().length;
  const cases: { headers: Record<string, string>; status: number }[] = [
    { headers: { ...json, Origin: "http://evil.test" }, status: 403 },
    { headers: { ...json, Origin: "null" }, status: 403 },
    { headers: { ...json }, status: 403 },
    { headers: { ...json, Origin: ORIGIN, "Sec-Fetch-Site": "cross-site" }, status: 403 },
    { headers: { "Content-Type": "text/plain", Origin: ORIGIN }, status: 415 },
  ];
  for (const c of cases) {
    const r = await raw({ method: "POST", path: "/api/motion/picks", headers: c.headers, body });
    expect(r.status, JSON.stringify(c.headers)).toBe(c.status);
  }
  expect(picksCalls().length).toBe(before);
  // The same body from the app's own origin is accepted (the guard, not the body, refused the others).
  const ok = await raw({ method: "POST", path: "/api/motion/picks", headers: { ...json, Origin: ORIGIN }, body });
  expect(ok.status).toBe(200);
  expect(picksCalls().length).toBe(before + 1);
});

test("the toggle shows every demo without motion, with the end-state copy", async ({ page }) => {
  await open(page);
  await framesReady(page);
  const toggle = page.locator("[data-reduce-toggle]");
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  for (const id of PUBLIC_IDS) await expect(card(page, id).locator("iframe")).toHaveAttribute("src", new RegExp(`/embed/${id}\\?motion=reduce$`));
  await framesReady(page);
  await expect(card(page, "kit-bounce").locator("[data-case]")).toHaveText("End state shown");
  await expect(card(page, "kit-press").locator("[data-case]")).toHaveText("Resting state shown");
  await expect(card(page, "new-rows-undo-strip").locator("[data-reduced]")).toContainText("Reduced motion is on: this shows the end state, without movement.");
  await expect(card(page, "kit-press").locator("[data-reduced]")).toContainText("it shows its resting state, without movement.");
  await toggle.click();
  await expect(card(page, "kit-press").locator("iframe")).not.toHaveAttribute("src", /motion=reduce/);
  await expect(card(page, "kit-press").locator("[data-reduced]")).toHaveCount(0);
});

test.describe("with the OS asking for reduced motion", () => {
  test.use({ reducedMotion: "reduce" });
  test("the toggle is on and says why; every frame loads with motion=reduce", async ({ page }) => {
    await open(page);
    const toggle = page.locator("[data-reduce-toggle]");
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect(toggle).toHaveAttribute("aria-disabled", "true");
    await expect(page.locator("#mo-toggle-why")).toHaveText("On, because your system asks for reduced motion.");
    await toggle.click({ force: true });
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await openAll(page);
    for (const id of PUBLIC_IDS) await expect(card(page, id).locator("iframe")).toHaveAttribute("src", /\?motion=reduce$/);
    await framesReady(page);
    await expect(card(page, "new-rows-hover-edge").locator("[data-case]")).toHaveText("End state shown");
  });
});

test("Tab goes from the control before a demo into the frame (its target or Play) and out to the next control, both ways", async ({ page }) => {
  await open(page);
  await framesReady(page);
  const demo = page.frames().find((f) => f.url().includes("/embed/kit-press"));
  expect(demo, "kit-press's frame").toBeTruthy();
  const inFrame = async (): Promise<string> =>
    demo!.evaluate(() => {
      const a = document.activeElement;
      return a && a !== document.body ? a.tagName.toLowerCase() : "";
    });
  const mainActive = (): Promise<string> =>
    page.evaluate(() => {
      const a = document.activeElement as HTMLElement | null;
      if (!a) return "";
      if (a.tagName === "IFRAME") return `iframe:${a.getAttribute("data-demo-frame")}`;
      if (a.hasAttribute("data-clear-pick")) return "clear-pick";
      return a.id || a.tagName.toLowerCase();
    });
  // The control just before kit-press's frame in the Tab order is the kind's Clear pick button.
  const clear = kind(page, "solid-buttons").locator("[data-clear-pick]");
  await clear.focus();
  await page.keyboard.press("Tab");
  await expect.poll(mainActive).toBe("iframe:kit-press");
  await expect.poll(inFrame, "focus is on a control inside the frame").not.toBe("");
  // Out of the frame: within a few presses the page's next control (kit-press's rating group) has focus.
  let out = "";
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press("Tab");
    out = await mainActive();
    if (!out.startsWith("iframe:")) break;
  }
  expect(out, "Tab leaves the frame to the rating group").toBe("rate-solid-buttons-kit-press-0");
  // And back: Shift+Tab re-enters the frame, then leaves it to Clear pick (no trap either way).
  await page.keyboard.press("Shift+Tab");
  await expect.poll(mainActive).toBe("iframe:kit-press");
  let back = "";
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press("Shift+Tab");
    back = await mainActive();
    if (!back.startsWith("iframe:")) break;
  }
  expect(back).toBe("clear-pick");
  await expect(clear).toBeFocused();
});

test("each embed document has its own axe scan, opened at the demo host", async ({ page }) => {
  await open(page);
  await framesReady(page);
  const urls: string[] = [];
  for (const id of PUBLIC_IDS) urls.push((await card(page, id).locator("iframe").getAttribute("src")) ?? "");
  for (const url of urls) {
    for (const u of [url, `${url}?motion=reduce`]) {
      const res = await page.goto(u);
      expect(res?.status(), u).toBe(200);
      for (const colorScheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme });
        expect(await axe(page), `${u} (${colorScheme})`).toEqual([]);
      }
    }
  }
  await page.emulateMedia({ colorScheme: "light" });
});

test("every control is reached by keyboard: jump list, Pick, ratings, note, default and Save", async ({ page }) => {
  await open(page);
  await page.locator('[data-jump="rows-lists"]').focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#kh-rows-lists")).toBeFocused();
  const reached = new Set<string>();
  const wanted = ["pick-rows-lists-new-rows-undo-strip", "pick-rows-lists-new-rows-hover-edge", `pick-rows-lists-${MO_PRIVATE_ID}`, "note-rows-lists", "default-rows-lists", "picked-by", "save-button"];
  for (let i = 0; i < 80 && wanted.some((w) => !reached.has(w)); i++) {
    await page.keyboard.press("Tab");
    const id = await page.evaluate(() => {
      const a = document.activeElement as HTMLElement | null;
      if (!a) return "";
      if (a.hasAttribute("data-save-button")) return "save-button";
      if (a.getAttribute("type") === "radio") return `radio:${a.getAttribute("name")}`;
      return a.id || a.tagName.toLowerCase();
    });
    reached.add(id);
    if (id === "pick-rows-lists-new-rows-undo-strip") {
      await page.keyboard.press("Space");
      await expect(page.locator("#pick-rows-lists-new-rows-undo-strip")).toHaveAttribute("aria-pressed", "true");
    }
  }
  for (const w of wanted) expect(reached.has(w), `${w} is reached by Tab`).toBe(true);
  expect(reached.has("radio:rate-rows-lists-new-rows-undo-strip"), "a rating group is reached").toBe(true);
  // The focused control is never hidden behind the sticky save bar or off screen.
  await page.locator("[data-save-button]").focus();
  await page.keyboard.press("Enter");
  await expect(status(page)).toContainText("Saved at");
});

test("axe finds nothing in light and dark (frames excluded), for every state of the page", async ({ page }) => {
  await open(page);
  await expectAxeClean(page, "offer, rows-lists closed");
  await framesReady(page);
  await expectAxeClean(page, "offer");
  await pick(page, "rows-lists", "new-rows-undo-strip").click();
  await expectAxeClean(page, "offer, unsaved");
  await open(page, MO_SAVED);
  await expectAxeClean(page, "saved picks");
  for (const [id, state] of [[MO_NO_OFFER, "no-offer"], [MO_REFUSED, "refused"]] as const) {
    await page.goto(page$(id));
    await expect(page.locator(`[data-state="${state}"]`)).toBeVisible();
    await expectAxeClean(page, state);
  }
});

for (const [width, colorScheme] of [[390, "light"], [390, "dark"], [320, "light"]] as const) {
  test.describe(`on a ${width} px touch phone in ${colorScheme}`, () => {
    test.use({ viewport: { width, height: 844 }, hasTouch: true, isMobile: true, colorScheme });
    test(`the page fits in one column, with 44 px targets and one sticky save bar (${width} px, ${colorScheme})`, async ({ page }) => {
      await open(page);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, "no sideways scroll").toBeLessThanOrEqual(0);
      await expect(page.locator("details#kinds")).toHaveAttribute("open", "");
      await openKind(page, "rows-lists");
      await expect(card(page, "new-rows-hover-edge").locator("[data-touch]")).toBeVisible();
      // A hover demo without Play never shows its motion on a touch screen, and the line says so.
      await card(page, "new-rows-hover-edge").locator("[data-demo-status]").scrollIntoViewIfNeeded();
      await expect(card(page, "new-rows-hover-edge").locator("[data-demo-status]")).toHaveAttribute("data-demo-status", "ready", { timeout: 20_000 });
      await expect(card(page, "new-rows-hover-edge").locator("[data-touch]")).toHaveText("Hover demo: runs on hover or keyboard focus. A touch screen never shows it, here or on your site.");
      // One column of cards, each frame the card's full width and 312 px tall.
      const [a, b] = await Promise.all([card(page, "kit-press").boundingBox(), card(page, "kit-bounce").boundingBox()]);
      expect(Math.round(a?.x ?? -1)).toBe(Math.round(b?.x ?? -2));
      await card(page, "kit-press").locator("[data-demo-status]").scrollIntoViewIfNeeded();
      const frame = await card(page, "kit-press").locator("iframe").boundingBox();
      const slot = await card(page, "kit-press").locator(".mo-demo").boundingBox();
      // The slot is 312 px tall; the frame fills it inside its 1 px border, unscaled.
      expect(Math.round(slot?.height ?? 0)).toBe(312);
      expect(Math.round(frame?.height ?? 0)).toBe(310);
      expect(Math.abs((frame?.width ?? 0) - (slot?.width ?? 0))).toBeLessThanOrEqual(2);
      expect(await card(page, "kit-press").locator("iframe").evaluate((el) => getComputedStyle(el).transform)).toBe("none");
      for (const sel of ["#pick-solid-buttons-kit-press", 'label:has(#rate-solid-buttons-kit-press-3) > span', "#foot-solid-buttons .mo-next"]) {
        expect((await page.locator(sel).first().boundingBox())?.height ?? 0, sel).toBeGreaterThanOrEqual(44);
      }
      // Once the kinds are on screen the save bar holds Kinds, Picking as and Save picks; there is one of each.
      await expect(saveButton(page)).toBeInViewport();
      for (const sel of [".mo-kinds-link", "#picked-by"]) await expect(page.locator(sel)).toBeInViewport();
      await expect(page.getByRole("button", { name: "Save picks" })).toHaveCount(1);
      await expect(page.locator("[data-save]")).toHaveCount(1);
      await pick(page, "solid-buttons", "kit-bounce").tap();
      await expect(saveButton(page)).toBeInViewport();
      await expectAxeClean(page, `${width} px`);
    });
  });
}

test.describe("on a short or zoomed screen", () => {
  test.use({ viewport: { width: 320, height: 256 }, hasTouch: true, isMobile: true });
  test("the save bar is not sticky: it sits at the end of the page", async ({ page }) => {
    await open(page);
    await card(page, "kit-press").scrollIntoViewIfNeeded();
    await expect(saveButton(page)).not.toBeInViewport();
    expect(await page.locator("[data-save]").evaluate((el) => getComputedStyle(el).position)).toBe("static");
  });
});

// Playwright's emulateMedia does not reach a cross-origin frame that is already open, so the live change (frame.js
// listens to prefers-color-scheme) is checked on a reload here; test/motion-demo-host.test.ts covers the script.
test("each frame follows the colour scheme: dark, then light after a reload", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await open(page);
  await framesReady(page);
  const scheme = async (): Promise<string> => {
    const f = page.frames().find((x) => x.url().includes("/embed/kit-press"));
    return f ? f.evaluate(() => getComputedStyle(document.documentElement).colorScheme) : "";
  };
  await expect.poll(scheme).toBe("dark");
  await page.emulateMedia({ colorScheme: "light" });
  await open(page);
  await framesReady(page);
  await expect.poll(scheme).toBe("light");
});

test("no offer yet: the page names the command", async ({ page }) => {
  const res = await page.goto(page$(MO_NO_OFFER));
  expect(res?.status()).toBe(200);
  await expect(page.locator('[data-state="no-offer"] [data-command]')).toHaveText(`ariadne motion offer ${MO_NO_OFFER}`);
  await expect(page.locator("[data-save]")).toHaveCount(0);
});

test("an offer from another catalogue is refused; an unknown snapshot is not found", async ({ page }) => {
  const res = await page.goto(page$(MO_REFUSED));
  expect(res?.status()).toBe(200);
  await expect(page.locator('[data-state="refused"]')).toHaveAttribute("role", "alert");
  await expect(page.locator("iframe")).toHaveCount(0);
  const missing = await page.goto(page$("mo-fixture-nothing-desktop-20261231T000000Z"));
  expect(missing?.status()).toBe(404);
});

test("an unreadable picks file is never overwritten: Save is off and says why", async ({ page }) => {
  await open(page, MO_BAD_PICKS);
  await expect(page.locator('[data-notice="picks-unreadable"]')).toBeVisible();
  await expect(saveButton(page)).toHaveAttribute("aria-disabled", "true");
  await expect(page.locator("#mo-blocked")).toHaveText("Changes here cannot be saved");
  const before = picksCalls().length;
  await saveButton(page).click({ force: true });
  await page.waitForTimeout(500);
  expect(picksCalls().length).toBe(before);
});

test("without the fetched catalogue the page still reads the offer, with no demos and no save", async ({ page }) => {
  const aside = path.join(E2E_HOME, "deps", "motion-catalogue-aside");
  fs.renameSync(DEPS, aside);
  try {
    await open(page);
    await expect(page.locator('[data-notice="not-fetched"]')).toContainText("scripts/env.sh scripts/motion-catalogue.sh");
    await expect(page.locator("iframe")).toHaveCount(0);
    await expect(card(page, "kit-press").locator("[data-demo-none]")).toHaveText("No demo: the pinned catalogue is not fetched.");
    await expect(saveButton(page)).toHaveAttribute("aria-disabled", "true");
    await expect(page.locator("#mo-blocked")).toHaveText("Changes here cannot be saved until the catalogue is fetched");
  } finally {
    fs.renameSync(aside, DEPS);
  }
});

test("the snapshot page links to the offer when there is one", async ({ page }) => {
  await page.goto(`/snapshots/${MO_MAIN}/overview`);
  const link = page.locator("[data-motion-offer-link] a");
  await expect(link).toHaveText("Motion offer");
  await expect(link).toHaveAttribute("href", page$(MO_MAIN));
  await page.goto(`/snapshots/${MO_NO_OFFER}/overview`);
  await expect(page.locator("[data-motion-offer-link]")).toHaveCount(0);
});

// ---------------------------------------------------------------- the fold (orchestrator ruling 2026-12-31)

const titleOf = async (page: Page, id: string): Promise<string> => ((await card(page, id).locator(".card-title").textContent()) ?? "").trim();

test("fold: the first kind and any kind with a house default or a saved pick start open; the rest start closed", async ({ page }) => {
  // MO_MAIN: solid-buttons is first and holds the house default; rows-lists has neither.
  await open(page);
  await expect(fold(page, "solid-buttons")).toHaveAttribute("open", "");
  await expect(fold(page, "rows-lists")).not.toHaveAttribute("open", /.*/);
  // MO_PLAIN: no house default and no picks: only the first kind is open.
  await open(page, MO_PLAIN);
  await expect(fold(page, "solid-buttons")).toHaveAttribute("open", "");
  await expect(fold(page, "rows-lists")).not.toHaveAttribute("open", /.*/);
  // A saved pick in rows-lists opens it on the next load.
  await openKind(page, "rows-lists");
  await pick(page, "rows-lists", "new-rows-undo-strip").click();
  await saveButton(page).click();
  await expect(status(page)).toContainText("Saved at");
  await open(page, MO_PLAIN);
  await expect(fold(page, "rows-lists")).toHaveAttribute("open", "");
  await expect(pick(page, "rows-lists", "new-rows-undo-strip")).toHaveAttribute("aria-pressed", "true");
});

test("fold: a closed kind holds no iframe and loads no demo; opening loads its frames, closing removes them", async ({ page }) => {
  const rowsDemos: string[] = [];
  page.on("request", (r) => {
    if (/\/embed\/new-rows-/.test(new URL(r.url()).pathname)) rowsDemos.push(r.url());
  });
  await open(page);
  // The open kind's frames are drawn once the form has mounted; the closed kind has none in the DOM at all.
  await expect(kind(page, "solid-buttons").locator("iframe")).toHaveCount(2);
  await expect(kind(page, "rows-lists").locator("iframe")).toHaveCount(0);
  await expect(page.locator("iframe")).toHaveCount(2);
  await expect(kind(page, "rows-lists").locator("[data-kind-shot], img")).toHaveCount(0);
  await page.waitForTimeout(1000);
  expect(rowsDemos, "no request for a closed kind's demo").toEqual([]);
  // Opened: its two public frames load (the private entry has no demo here) and report.
  await openKind(page, "rows-lists");
  await expect(kind(page, "rows-lists").locator("iframe")).toHaveCount(2);
  for (const id of ["new-rows-undo-strip", "new-rows-hover-edge"]) {
    const slot = card(page, id).locator("[data-demo-status]");
    await slot.scrollIntoViewIfNeeded();
    await expect(slot, id).toHaveAttribute("data-demo-status", "ready", { timeout: 20_000 });
  }
  expect(rowsDemos.length).toBeGreaterThan(0);
  // Closed again: the frames are gone; reopened, they load again.
  await closeKind(page, "rows-lists");
  await expect(kind(page, "rows-lists").locator("iframe")).toHaveCount(0);
  await expect(page.locator("iframe")).toHaveCount(2);
  const loads = rowsDemos.length;
  await openKind(page, "rows-lists");
  await expect(kind(page, "rows-lists").locator("iframe")).toHaveCount(2);
  await expect.poll(() => rowsDemos.length).toBeGreaterThan(loads);
});

test("fold: the summary toggles with Enter and Space, shows the focus ring (forced colours too), and nothing animates", async ({ page }) => {
  await open(page);
  const s = foldSummary(page, "rows-lists");
  // The heading stays a heading inside the summary; the region keeps its name.
  await expect(s.locator("h2#kh-rows-lists")).toHaveCount(1);
  await expect(kind(page, "rows-lists")).toHaveAttribute("aria-labelledby", "kh-rows-lists");
  await s.focus();
  await page.keyboard.press("Enter");
  await expect(fold(page, "rows-lists")).toHaveAttribute("open", "");
  await expect(kind(page, "rows-lists").locator("iframe")).toHaveCount(2);
  expect(await page.evaluate(() => document.getAnimations().length), "opening animates nothing").toBe(0);
  await page.keyboard.press("Space");
  await expect(fold(page, "rows-lists")).not.toHaveAttribute("open", /.*/);
  await expect(kind(page, "rows-lists").locator("iframe")).toHaveCount(0);
  expect(await page.evaluate(() => document.getAnimations().length), "closing animates nothing").toBe(0);
  await expect(s).toBeFocused();
  for (const forcedColors of ["none", "active"] as const) {
    await page.emulateMedia({ forcedColors });
    const ring = await s.evaluate((el) => getComputedStyle(el).outlineStyle);
    expect(ring, `focus ring (forced colours ${forcedColors})`).not.toBe("none");
    await expect(s.locator("svg")).toBeVisible();
  }
  await page.emulateMedia({ forcedColors: "none" });
});

test("fold: the summary shows the kind's pick and its rating, and follows each edit", async ({ page }) => {
  await open(page);
  const state = (k: string) => foldSummary(page, k).locator("[data-fold-state]");
  const pressName = await titleOf(page, "kit-press");
  await expect(state("solid-buttons")).toHaveText(`Picked: ${pressName} · not rated · not saved`);
  await expect(state("rows-lists")).toHaveText("No pick");
  await openKind(page, "rows-lists");
  const stripName = await titleOf(page, "new-rows-undo-strip");
  await pick(page, "rows-lists", "new-rows-undo-strip").click();
  await expect(state("rows-lists")).toHaveText(`Picked: ${stripName} · not rated · not saved`);
  await page.locator("label:has(#rate-rows-lists-new-rows-undo-strip-4)").click();
  await expect(state("rows-lists").locator("[data-fold-rating]")).toHaveText("rated 4");
  // Another option's rating is not the pick's.
  await page.locator("label:has(#rate-rows-lists-new-rows-hover-edge-2)").click();
  await expect(state("rows-lists").locator("[data-fold-rating]")).toHaveText("rated 4");
  await page.locator("label:has(#rate-rows-lists-new-rows-undo-strip-0)").click();
  await expect(state("rows-lists").locator("[data-fold-rating]")).toHaveText("not rated");
  await kind(page, "rows-lists").locator("[data-clear-pick]").click();
  await expect(state("rows-lists")).toHaveText("No pick");
  // Saved picks: the summary says the saved pick and its saved rating, with no "not saved".
  await open(page, MO_SAVED);
  await expect(state("solid-buttons")).toHaveText(`Picked: ${await titleOf(page, "kit-bounce")} · rated 4`);
});

test("fold: Save keeps and sends a closed kind's unsaved pick, rating and note", async ({ page }) => {
  await open(page);
  await openKind(page, "rows-lists");
  await pick(page, "rows-lists", "new-rows-undo-strip").click();
  await page.locator("label:has(#rate-rows-lists-new-rows-hover-edge-2)").click();
  await page.locator("#note-rows-lists").fill("Calm rows");
  await closeKind(page, "rows-lists");
  await expect(kind(page, "rows-lists").locator("iframe")).toHaveCount(0);
  // The closed kind's changes are still counted and still shown in its summary.
  await expect(page.locator("[data-save] [data-unsaved]")).toHaveText("Unsaved changes: 3");
  await expect(foldSummary(page, "rows-lists").locator("[data-fold-pick]")).toContainText("Picked: ");
  const before = picksCalls().length;
  await saveButton(page).click();
  await expect(status(page)).toContainText(/Saved at \d\d:\d\d: 2 picks, 1 rating, 0 defaults\./);
  const body = JSON.parse(picksCalls().slice(before)[0].stdin ?? "") as { picks: unknown[]; ratings: unknown[] };
  expect(body.picks).toContainEqual({ kind: "rows-lists", option: "new-rows-undo-strip", source: "public", myDefault: false, note: "Calm rows" });
  expect(body.ratings).toEqual([{ kind: "rows-lists", option: "new-rows-hover-edge", rating: 2 }]);
  // Still closed after the save, and reopened it holds what was sent.
  await expect(fold(page, "rows-lists")).not.toHaveAttribute("open", /.*/);
  await openKind(page, "rows-lists");
  await expect(page.locator("#note-rows-lists")).toHaveValue("Calm rows");
  await expect(page.locator("#rate-rows-lists-new-rows-hover-edge-2")).toBeChecked();
});

test("fold: a jump link (the kinds list, Next) opens a closed kind before focusing its heading", async ({ page }) => {
  await open(page);
  await page.locator('[data-jump="rows-lists"]').click();
  await expect(fold(page, "rows-lists")).toHaveAttribute("open", "");
  await expect(page.locator("#kh-rows-lists")).toBeFocused();
  await expect(kind(page, "rows-lists").locator("iframe")).toHaveCount(2);
  await closeKind(page, "rows-lists");
  await page.locator("#foot-solid-buttons a.mo-next", { hasText: "Next:" }).click();
  await expect(fold(page, "rows-lists")).toHaveAttribute("open", "");
  await expect(page.locator("#kh-rows-lists")).toBeFocused();
});

test.describe("fold on a 390 px phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test("fold: the Kinds sheet's link opens a closed kind before focusing its heading", async ({ page }) => {
    await open(page);
    await expect(fold(page, "rows-lists")).not.toHaveAttribute("open", /.*/);
    await page.locator(".mo-kinds-link").click();
    await expect(page.locator("details#kinds")).toHaveAttribute("open", "");
    await page.locator('[data-jump="rows-lists"]').click();
    await expect(fold(page, "rows-lists")).toHaveAttribute("open", "");
    await expect(page.locator("#kh-rows-lists")).toBeFocused();
    await expect(kind(page, "rows-lists").locator("iframe")).toHaveCount(2);
  });
});

test("fold: a refused note in a closed kind opens the kind and focuses the note", async ({ page }) => {
  await open(page);
  await openKind(page, "rows-lists");
  await pick(page, "rows-lists", "new-rows-undo-strip").click();
  await page.locator("#note-rows-lists").fill("mail me at someone@example.test");
  await closeKind(page, "rows-lists");
  await saveButton(page).click();
  await expect(status(page)).toContainText(/Not saved: 1 note needs a change \(.+\)\. Nothing was written\./);
  await expect(fold(page, "rows-lists")).toHaveAttribute("open", "");
  await expect(page.locator("#note-rows-lists")).toBeFocused();
  await expect(page.locator("#note-rows-lists")).toHaveAttribute("aria-invalid", "true");
  await expect(page.locator("#note-rows-lists-error")).toContainText("e-mail address");
});
