// ui-priorities-editor: the Priorities editor (/targets/<target>/priorities, G1 brief item 8) on the
// production standalone build with the stub CLI. The table in overlay order with signed weights, add /
// edit weight / remove through the guarded /api/priorities and the pinned `priorities set|rm` argv
// (SEC MOD-2), the designed field and CLI errors (never raw text), validation and guard refusals with no
// spawn, two concurrent saves, the XSS harness, keyboard-only use, axe in light and dark for every
// designed state, and no tracked-file writes.
// Spec: .pHive/epics/ui-complexity-scoring/specs/ui-priorities-editor.feature
//
// The overlay the page reads is E2E_HOME/targets/fixture/overlay.json (under $TMPDIR, so the host root, /pantheon on
// dragon). Tests plant it directly as fixture data; the UI only ever writes through the stub CLI.
// afterAll removes it and the stub plan.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { realUnderHostRoot } from "../../src/host-root.mjs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import type { JobErrorCode } from "../../src/jobs.ts";
import { ERROR_TEXT } from "../lib/job-messages";
import type { RunsSummary } from "./fixtures/make-runs";
import { E2E_HOME, E2E_PORT, RUNS_SUMMARY } from "./env";
import { armXss, expectNoXss, HOSTILE_TEXT, HTML_PAYLOAD, SCRIPT_PAYLOAD } from "./fixtures/hostile";
import { axe, raw, stubCalls, type StubCall } from "./helpers";

test.describe.configure({ mode: "serial" });

const REPO = path.resolve(__dirname, "..", "..");
const TARGET = "fixture";
const PAGE = `/targets/${TARGET}/priorities`;
const SELF = `http://127.0.0.1:${E2E_PORT}`;
const TARGET_DIR = path.join(E2E_HOME, "targets", TARGET);
const OVERLAY = path.join(TARGET_DIR, "overlay.json");
const PLAN = path.join(E2E_HOME, "stub-priorities.json");
const SCHEMES = ["light", "dark"] as const;
const MINUS = "−";

let gitBefore = "";
let violations = 0;

const gitStatus = (): string => spawnSync("git", ["status", "--porcelain"], { cwd: REPO, encoding: "utf8" }).stdout;
const idOf = (match: Record<string, string>): string => `p-${createHash("sha256").update(JSON.stringify(match)).digest("hex").slice(0, 8)}`;

interface Rule {
  id: string;
  match: { route: string } | { feature: string };
  weight: number;
  source: "cli" | "ui";
  at: string;
}

function rule(match: { route: string } | { feature: string }, weight: number, source: "cli" | "ui", at: string): Rule {
  return { id: idOf(match), match, weight, source, at };
}

/** Plants the overlay of `fixture` (test data; the UI never writes it). */
function plantOverlay(priorities: Rule[]): void {
  fs.mkdirSync(TARGET_DIR, { recursive: true, mode: 0o700 });
  const o = { overlayVersion: 1, target: TARGET, updatedAt: "2026-11-20T09:31:00.000Z", priorities, acceptedFlows: [], suggestionStatus: {} };
  fs.writeFileSync(OVERLAY, `${JSON.stringify(o, null, 2)}\n`, { mode: 0o600 });
}

const readOverlay = (): { priorities: Rule[] } => JSON.parse(fs.readFileSync(OVERLAY, "utf8"));
const plan = (p: { delayMs?: number; outcome?: "ok" | JobErrorCode }): void => fs.writeFileSync(PLAN, JSON.stringify(p));
const resetPlan = (): void => fs.rmSync(PLAN, { force: true });

const THREE: Rule[] = [
  rule({ route: "/compose*" }, 10, "cli", "2026-11-19T16:02:00.000Z"),
  rule({ feature: "Settings" }, 5, "ui", "2026-11-20T09:30:00.000Z"),
  rule({ route: "/about*" }, -5, "cli", "2026-11-20T09:31:00.000Z"),
];

/** The stub calls made while `fn` ran. */
async function callsDuring(fn: () => Promise<unknown>): Promise<StubCall[]> {
  const before = stubCalls().length;
  await fn();
  return stubCalls().slice(before);
}

async function expectAxeClean(page: Page, what: string): Promise<void> {
  for (const colorScheme of SCHEMES) {
    await page.emulateMedia({ colorScheme });
    const v = await axe(page);
    violations += v.length;
    expect(v, `${what} (${colorScheme})`).toEqual([]);
  }
  await page.emulateMedia({ colorScheme: "light" });
}

/** No relative or score palette anywhere on the view (AC8; brief rule (a) "Where colour is not allowed"). */
async function expectNoPalette(page: Page): Promise<void> {
  await expect(page.locator("[data-palette]")).toHaveCount(0);
  await expect(page.locator('[class*="scale-chip"], [class*="scale-pill"], [class*="relative-q"], [class*="score-"]')).toHaveCount(0);
}

async function open(page: Page): Promise<void> {
  armXss(page);
  const res = await page.goto(PAGE);
  expect(res?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(`Priorities · ${TARGET}`);
}

const rows = (page: Page): Locator => page.locator("tbody tr[data-rule-id]");
const rowOf = (page: Page, id: string): Locator => page.locator(`tbody tr[data-rule-id="${id}"]`);
const col = (r: Locator, name: string): Locator => r.locator(`[data-col="${name}"]`);

/** Submits the add form and waits for the API answer. */
async function submitAdd(page: Page, kind: "Route pattern" | "Feature", value: string, weight: string): Promise<{ status: number; body: Record<string, unknown> }> {
  await page.getByRole("radio", { name: kind }).check();
  await page.locator("#prio-value").fill(value);
  await page.locator("#prio-weight").fill(weight);
  const [res] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/api/priorities") && r.request().method() === "POST"),
    page.getByRole("button", { name: /^(Add rule|Saving…)$/ }).click(),
  ]);
  return { status: res.status(), body: await res.json() };
}

/** One raw request to /api/priorities. Content-Length is explicit: node:http does not frame a DELETE body by default. */
function api(method: "POST" | "DELETE", body: string, headers: Record<string, string> = {}) {
  return raw({
    method,
    path: "/api/priorities",
    headers: { Origin: SELF, "Content-Type": "application/json", "Content-Length": String(Buffer.byteLength(body)), ...headers },
    body,
  });
}

/** Presses Tab (or Shift+Tab) until the focused element matches `selector`; fails after `max` presses. */
async function tabTo(page: Page, selector: string, back = false, max = 40): Promise<void> {
  for (let i = 0; i < max; i++) {
    if (await page.evaluate((s) => document.activeElement?.matches(s) ?? false, selector)) return;
    await page.keyboard.press(back ? "Shift+Tab" : "Tab");
  }
  throw new Error(`keyboard focus never reached ${selector}`);
}

test.beforeAll(() => {
  gitBefore = gitStatus();
  fs.rmSync(TARGET_DIR, { recursive: true, force: true });
  resetPlan();
});

test.afterAll(() => {
  console.log(`[metric] ui.axe_violations.priorities_editor = ${violations}`);
  fs.rmSync(TARGET_DIR, { recursive: true, force: true });
  fs.rmSync(path.join(E2E_HOME, "targets", "other"), { recursive: true, force: true });
  resetPlan();
});

test.afterEach(() => resetPlan());

test("empty state: no overlay yet names the target, the CLI command and the baseline rules not shown; axe-clean", async ({ page }) => {
  await open(page);
  const empty = page.locator("[data-empty]");
  await expect(empty).toContainText(`No priority rules for ${TARGET} yet.`);
  await expect(empty).toContainText(`ariadne priorities set --target=${TARGET}`);
  await expect(empty).toContainText(`configs/${TARGET}.priorities.json are not shown here`);
  await expect(page.locator("[data-intro]")).toHaveText("Higher weight is explored sooner. Changes apply to a running crawl at its next checkpoint.");
  await expect(page.getByRole("table")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add rule" })).toBeVisible();
  await expectNoPalette(page);
  await expectNoXss(page, { shown: [] });
  await expectAxeClean(page, "empty");
});

test("AC1 / AC8: three rules in overlay order with match, pattern or feature, signed weight with an icon, source and time", async ({ page }) => {
  plantOverlay(THREE);
  await open(page);
  await expect(rows(page)).toHaveCount(3);
  expect(await rows(page).evaluateAll((els) => els.map((e) => e.getAttribute("data-rule-id")))).toEqual(THREE.map((r) => r.id));
  const expected = [
    ["route", "/compose*", "+10", "up", "cli", "2026-11-19 16:02 UTC"],
    ["feature", "Settings", "+5", "up", "ui", "2026-11-20 09:30 UTC"],
    ["route", "/about*", `${MINUS}5`, "down", "cli", "2026-11-20 09:31 UTC"],
  ];
  for (const [i, [match, value, weight, sign, source, at]] of expected.entries()) {
    const r = rows(page).nth(i);
    await expect(col(r, "match")).toHaveText(match);
    await expect(col(r, "value")).toHaveText(value);
    await expect(col(r, "weight")).toHaveText(weight);
    // The sign is text and an icon, never colour alone.
    await expect(col(r, "weight").locator(`[data-sign="${sign}"] svg[aria-hidden="true"]`)).toHaveCount(1);
    await expect(col(r, "source")).toHaveText(source);
    await expect(col(r, "at")).toHaveText(at);
    await expect(col(r, "at").locator("time")).toHaveAttribute("datetime", THREE[i].at);
  }
  await expect(page.locator("[data-rule-count]")).toHaveText("3 rules · overlay order");
  await expect(page.getByRole("table")).toHaveAccessibleName(`Priority rules of ${TARGET}, in overlay order`);
  await expectNoPalette(page);
  await expectAxeClean(page, "populated");
});

test("AC2 [SEC MOD-2]: Add route '/help*' weight -20 spawns exactly the pinned set argv and the table re-renders with the row", async ({ page }) => {
  plantOverlay(THREE);
  await open(page);
  let answer: { status: number; body: Record<string, unknown> } | null = null;
  const calls = await callsDuring(async () => {
    answer = await submitAdd(page, "Route pattern", "/help*", "-20");
  });
  expect(answer!.status).toBe(200);
  expect(calls).toEqual([
    { argv: ["priorities", "set", "--target=fixture", "--route=/help*", "--weight=-20", "--source=ui", "--json"], caller: "ui" },
  ]);
  await expect(rows(page)).toHaveCount(4);
  const added = rows(page).nth(3);
  await expect(added).toHaveAttribute("data-rule-id", idOf({ route: "/help*" }));
  await expect(col(added, "value")).toHaveText("/help*");
  await expect(col(added, "weight")).toHaveText(`${MINUS}20`);
  await expect(col(added, "source")).toHaveText("ui");
  await expect(page.locator("#prio-value")).toHaveValue("");
  await expect(page.locator("#prio-value")).toBeFocused();
  expect(readOverlay().priorities.map((p) => p.id)).toEqual([...THREE.map((r) => r.id), idOf({ route: "/help*" })]);
});

test("Edit weight in place: the set argv for the row's match, the row keeps its place; Escape cancels with no spawn; axe in edit mode", async ({ page }) => {
  plantOverlay(THREE);
  await open(page);
  const first = rows(page).nth(0);
  await first.getByRole("button", { name: "Edit weight of /compose*" }).click();
  const input = page.getByLabel(`New weight for /compose* (${MINUS}1000 to 1000)`);
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("10");
  await expectAxeClean(page, "edit weight");
  await input.fill("25");
  const calls = await callsDuring(async () => {
    await Promise.all([page.waitForResponse((r) => r.url().endsWith("/api/priorities")), input.press("Enter")]);
    await expect(col(rows(page).nth(0), "weight")).toHaveText("+25");
  });
  expect(calls.map((c) => c.argv)).toEqual([["priorities", "set", "--target=fixture", "--route=/compose*", "--weight=25", "--source=ui", "--json"]]);
  await expect(rows(page).nth(0)).toHaveAttribute("data-rule-id", THREE[0].id);
  await expect(col(rows(page).nth(0), "source")).toHaveText("ui");
  await expect(rows(page).nth(0).locator('[data-action="edit"]')).toBeFocused();

  // Escape (and Cancel) leave the row as it was and spawn nothing.
  const none = await callsDuring(async () => {
    await rows(page).nth(1).getByRole("button", { name: "Edit weight of Settings" }).click();
    await page.getByLabel(`New weight for Settings (${MINUS}1000 to 1000)`).fill("999");
    await page.keyboard.press("Escape");
    await expect(col(rows(page).nth(1), "weight")).toHaveText("+5");
    await expect(rows(page).nth(1).locator('[data-action="edit"]')).toBeFocused();
    await rows(page).nth(1).getByRole("button", { name: "Edit weight of Settings" }).click();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(col(rows(page).nth(1), "weight")).toHaveText("+5");
  });
  expect(none).toEqual([]);
});

test("AC3 [SEC MOD-2]: Remove asks in the row; Keep spawns nothing; confirming spawns exactly the pinned rm argv; the row goes and focus moves on", async ({ page }) => {
  plantOverlay(THREE);
  await open(page);
  const settings = rowOf(page, THREE[1].id);
  const kept = await callsDuring(async () => {
    await settings.getByRole("button", { name: "Remove Settings" }).click();
    await expect(settings.locator('[data-col="actions"]')).toContainText("Remove this rule?");
    await expect(settings.locator('[data-action="keep"]')).toBeFocused();
    await expectAxeClean(page, "remove confirm");
    await settings.getByRole("button", { name: "Keep" }).click();
    await expect(settings.getByRole("button", { name: "Edit weight of Settings" })).toBeVisible();
  });
  expect(kept).toEqual([]);
  const calls = await callsDuring(async () => {
    await settings.getByRole("button", { name: "Remove Settings" }).click();
    await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/api/priorities") && r.request().method() === "DELETE"),
      settings.locator('[data-action="confirm-remove"]').click(),
    ]);
    await expect(rows(page)).toHaveCount(2);
  });
  expect(calls).toEqual([{ argv: ["priorities", "rm", "--target=fixture", "--json", "--", THREE[1].id], caller: "ui" }]);
  await expect(rowOf(page, THREE[1].id)).toHaveCount(0);
  // Focus moved to the next row's first action (/about*'s Edit weight).
  await expect(rowOf(page, THREE[2].id).locator('[data-action="edit"]')).toBeFocused();
  expect(readOverlay().priorities.map((p) => p.id)).toEqual([THREE[0].id, THREE[2].id]);
});

test("AC3: a not-found envelope renders the designed 'Not found' state under the row, never the stub's raw text; the table is unchanged; axe-clean", async ({ page }) => {
  plantOverlay(THREE);
  await open(page);
  // The rule is removed outside the UI after the page loaded (another terminal ran `priorities rm`).
  plantOverlay([THREE[0], THREE[1]]);
  const about = rowOf(page, THREE[2].id);
  await about.getByRole("button", { name: "Remove /about*" }).click();
  const [res] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/api/priorities") && r.request().method() === "DELETE"),
    about.locator('[data-action="confirm-remove"]').click(),
  ]);
  expect(res.status()).toBe(404);
  expect(await res.json()).toEqual({ ok: false, error: { code: "not-found" } });
  const err = page.locator(`[data-row-error="${THREE[2].id}"]`);
  await expect(err.locator('[data-cli-error="not-found"]')).toBeVisible();
  await expect(err).toContainText(ERROR_TEXT["not-found"].title);
  await expect(err.getByRole("alert")).toHaveText(ERROR_TEXT["not-found"].message);
  await expect(rows(page)).toHaveCount(3);
  const body = await page.locator("body").innerText();
  expect(body).not.toContain("RAW-STDERR");
  expect(body).not.toContain("/secret/path");
  await expectAxeClean(page, "CLI error (not-found)");
});

test("Saving: the form is disabled and reads 'Saving…' while the CLI runs; axe-clean in that state", async ({ page }) => {
  plantOverlay(THREE);
  plan({ delayMs: 6000, outcome: "ok" });
  await open(page);
  await page.locator("#prio-value").fill("/slow*");
  await page.locator("#prio-weight").fill("3");
  const answered = page.waitForResponse((r) => r.url().endsWith("/api/priorities"), { timeout: 30_000 });
  await page.getByRole("button", { name: "Add rule" }).click();
  const saving = page.getByRole("button", { name: "Saving…" });
  await expect(saving).toBeVisible();
  await expect(saving).toBeDisabled();
  await expect(page.locator("#prio-value")).toBeDisabled();
  await expect(page.locator("#prio-weight")).toBeDisabled();
  await expectAxeClean(page, "saving");
  expect((await answered).status()).toBe(200);
  await expect(rows(page)).toHaveCount(4);
  await expect(page.getByRole("button", { name: "Add rule" })).toBeEnabled();
});

test("a CLI error on add (lock-held) shows its designed title and message under the form, never the raw text; the table is unchanged", async ({ page }) => {
  plantOverlay(THREE);
  plan({ outcome: "lock-held" });
  await open(page);
  const { status, body } = await submitAdd(page, "Route pattern", "/x*", "1");
  expect(status).toBe(409);
  expect(body).toEqual({ ok: false, error: { code: "lock-held" } });
  const form = page.locator("[data-add-form]");
  await expect(form.locator('[data-cli-error="lock-held"]')).toContainText(ERROR_TEXT["lock-held"].title);
  await expect(form.getByRole("alert")).toHaveText(ERROR_TEXT["lock-held"].message);
  await expect(rows(page)).toHaveCount(3);
  expect(await page.locator("body").innerText()).not.toContain("RAW-STDERR");
  await expectAxeClean(page, "CLI error (lock-held)");
});

test("AC4: invalid input from the form is refused with 400 and no spawn, and the field shows its designed error; axe-clean", async ({ page }) => {
  plantOverlay(THREE);
  await open(page);
  const cases: { kind: "Route pattern" | "Feature"; value: string; weight: string; field: "#prio-value" | "#prio-weight"; text: string }[] = [
    { kind: "Route pattern", value: "", weight: "1", field: "#prio-value", text: "Pattern is required (1–200 characters)." },
    { kind: "Route pattern", value: "   ", weight: "1", field: "#prio-value", text: "Pattern is required (1–200 characters)." },
    { kind: "Route pattern", value: `/${"a".repeat(200)}`, weight: "1", field: "#prio-value", text: "Pattern is required (1–200 characters)." },
    { kind: "Route pattern", value: `/${"*".repeat(9)}`, weight: "1", field: "#prio-value", text: "Pattern can hold at most 8 '*'." },
    { kind: "Feature", value: "", weight: "1", field: "#prio-value", text: "Feature is required (1–300 characters)." },
    { kind: "Route pattern", value: "/ok*", weight: "abc", field: "#prio-weight", text: `Weight must be a number between ${MINUS}1000 and 1000.` },
    { kind: "Route pattern", value: "/ok*", weight: "", field: "#prio-weight", text: `Weight must be a number between ${MINUS}1000 and 1000.` },
    { kind: "Route pattern", value: "/ok*", weight: "1001", field: "#prio-weight", text: `Weight must be a number between ${MINUS}1000 and 1000.` },
    { kind: "Route pattern", value: "/ok*", weight: "-5000", field: "#prio-weight", text: `Weight must be a number between ${MINUS}1000 and 1000.` },
  ];
  const calls = await callsDuring(async () => {
    for (const c of cases) {
      const { status, body } = await submitAdd(page, c.kind, c.value, c.weight);
      expect(status, JSON.stringify(c)).toBe(400);
      expect((body.error as { code: string }).code).toBe("invalid-config");
      const field = page.locator(c.field);
      await expect(field).toHaveAttribute("aria-invalid", "true");
      const errId = await field.getAttribute("aria-describedby");
      expect(errId).toBeTruthy();
      await expect(page.locator(`#${errId}`)).toHaveText(c.text);
      await expect(page.locator(`#${errId}`)).toHaveAttribute("role", "alert");
      await expect(field).toBeFocused();
    }
  });
  expect(calls).toEqual([]);
  await expect(rows(page)).toHaveCount(3);
  await expectAxeClean(page, "field error");
});

test("AC4 / AC10: the API refuses every invalid body with 400 (and the field) before any spawn; an unknown target is 404", async () => {
  plantOverlay(THREE);
  const ok = { target: TARGET, match: { route: "/ok" }, weight: 1 };
  const bad: [string, unknown, string][] = [
    ["empty pattern", { ...ok, match: { route: "" } }, "match"],
    ["201 characters", { ...ok, match: { route: "a".repeat(201) } }, "match"],
    ["a control character", { ...ok, match: { route: "/a\u0007b" } }, "match"],
    ["a newline", { ...ok, match: { route: "/a\nb" } }, "match"],
    ["an invisible format character", { ...ok, match: { route: "/a‮b" } }, "match"],
    ["nine stars", { ...ok, match: { route: "/*/*/*/*/*/*/*/*/*" } }, "match"],
    ["a { re } pattern", { ...ok, match: { route: { re: "^/a" } } }, "match"],
    ["both route and feature", { ...ok, match: { route: "/a", feature: "b" } }, "match"],
    ["a 301-character feature", { ...ok, match: { feature: "f".repeat(301) } }, "match"],
    ["a non-numeric weight", { ...ok, weight: "abc" }, "weight"],
    ["a numeric string weight", { ...ok, weight: "5" }, "weight"],
    ["|weight| > 1000", { ...ok, weight: 1001 }, "weight"],
    ["weight -1000.5", { ...ok, weight: -1000.5 }, "weight"],
    ["a null weight", { ...ok, weight: null }, "weight"],
    ["an uppercase target", { ...ok, target: "Fixture" }, "target"],
    ["a dot-dot target", { ...ok, target: "../x" }, "target"],
    ["an option-like target", { ...ok, target: "--json" }, "target"],
    ["an extra key", { ...ok, source: "cli" }, "body"],
    ["a missing key", { target: TARGET, match: { route: "/ok" } }, "body"],
    ["an array", [ok], "body"],
  ];
  const calls = await callsDuring(async () => {
    for (const [what, body, field] of bad) {
      const r = await api("POST", JSON.stringify(body));
      expect(r.status, what).toBe(400);
      const json = JSON.parse(r.body);
      expect(json.error, what).toEqual({ code: "invalid-config" });
      expect(json.field, what).toBe(field);
    }
    for (const body of ["not json", ""]) {
      expect((await api("POST", body)).status).toBe(400);
    }
    // A lone surrogate is not well-formed text: 400 naming the field.
    const lone = await api("POST", `{"target":"fixture","match":{"route":"/a\\ud800"},"weight":1}`);
    expect(lone.status).toBe(400);
    expect(JSON.parse(lone.body)).toMatchObject({ error: { code: "invalid-config" }, field: "match", reason: "malformed" });
    // Oversized bodies: refused before they are buffered, with or without a Content-Length.
    const big = `{"target":"fixture","match":{"route":"${"a".repeat(5000)}"},"weight":1}`;
    expect((await api("POST", big)).status).toBe(413);
    expect((await api("DELETE", big)).status).toBe(413);
    const chunked = await raw({
      method: "POST",
      path: "/api/priorities",
      headers: { Origin: SELF, "Content-Type": "application/json", "Transfer-Encoding": "chunked" },
      body: big,
    });
    expect(chunked.status, "no Content-Length").toBe(413);
    expect(JSON.parse(chunked.body)).toEqual({ ok: false, error: { code: "invalid-config" }, field: "body" });
    // [SEC MOD-2] a DELETE whose id is not ^p-[0-9a-f]{8}$
    for (const id of ["p-1234567", "p-123456789", "P-12345678", "../p-12345678", "--json", "p-1234567g", ""]) {
      const r = await api("DELETE", JSON.stringify({ target: TARGET, id }));
      expect(r.status, id).toBe(400);
      expect(JSON.parse(r.body).field, id).toBe("id");
    }
    expect((await api("DELETE", JSON.stringify({ target: "Bad", id: THREE[0].id }))).status).toBe(400);
    // A slug that no crawl set names and that has no overlay: 404, nothing spawned.
    const unknown = await api("POST", JSON.stringify({ ...ok, target: "no-such-target" }));
    expect(unknown.status).toBe(404);
    expect(JSON.parse(unknown.body)).toEqual({ ok: false, error: { code: "not-found" } });
  });
  expect(calls).toEqual([]);
  expect(fs.existsSync(path.join(E2E_HOME, "targets", "no-such-target"))).toBe(false);
});

test("AC10 [SEC MOD-2]: a route pattern '--target=other' is sent as the single token '--route=--target=other'", async () => {
  plantOverlay(THREE);
  const calls = await callsDuring(async () => {
    const r = await api("POST", JSON.stringify({ target: TARGET, match: { route: "--target=other" }, weight: -3 }));
    expect(r.status).toBe(200);
    expect(JSON.parse(r.body)).toEqual({ ok: true, data: { id: idOf({ route: "--target=other" }) } });
  });
  expect(calls.map((c) => c.argv)).toEqual([["priorities", "set", "--target=fixture", "--route=--target=other", "--weight=-3", "--source=ui", "--json"]]);
  expect(fs.existsSync(path.join(E2E_HOME, "targets", "other"))).toBe(false);
  expect(readOverlay().priorities.at(-1)?.match).toEqual({ route: "--target=other" });
});

test("AC5: cross-origin, non-JSON and non-loopback-Host writes to /api/priorities get 403 / 415 / 403 from proxy.ts and spawn nothing", async () => {
  plantOverlay(THREE);
  const set = JSON.stringify({ target: TARGET, match: { route: "/guard" }, weight: 1 });
  const rm = JSON.stringify({ target: TARGET, id: THREE[0].id });
  const calls = await callsDuring(async () => {
    for (const [method, body] of [["POST", set], ["DELETE", rm]] as const) {
      expect((await api(method, body, { Origin: "http://evil.example" })).status, `${method} cross-origin`).toBe(403);
      expect((await api(method, body, { Origin: "null" })).status, `${method} Origin null`).toBe(403);
      const noOrigin = { "Content-Type": "application/json", "Content-Length": String(Buffer.byteLength(body)) };
      expect((await raw({ method, path: "/api/priorities", headers: noOrigin, body })).status, `${method} no Origin`).toBe(403);
      expect((await api(method, body, { "Sec-Fetch-Site": "cross-site" })).status, `${method} Sec-Fetch-Site`).toBe(403);
      expect((await api(method, body, { "Content-Type": "text/plain" })).status, `${method} text/plain`).toBe(415);
      expect((await api(method, body, { "Content-Type": "application/x-www-form-urlencoded" })).status, `${method} form`).toBe(415);
      expect((await api(method, body, { Host: "evil.example", Origin: "http://evil.example" })).status, `${method} Host`).toBe(403);
      expect((await api(method, body, { Host: `evil.example:${E2E_PORT}` })).status, `${method} Host with port`).toBe(403);
    }
    // The page itself is guarded by Host too.
    expect((await raw({ path: PAGE, headers: { Host: "evil.example" } })).status).toBe(403);
  });
  expect(calls).toEqual([]);
  expect(readOverlay().priorities.map((p) => p.id)).toEqual(THREE.map((r) => r.id));
});

test("two concurrent saves both land (each spawn holds the overlay lock for its read-modify-write)", async () => {
  plantOverlay(THREE);
  const [a, b] = await Promise.all([
    api("POST", JSON.stringify({ target: TARGET, match: { route: "/con/a" }, weight: 1 })),
    api("POST", JSON.stringify({ target: TARGET, match: { route: "/con/b" }, weight: 2 })),
  ]);
  expect([a.status, b.status]).toEqual([200, 200]);
  const ids = readOverlay().priorities.map((p) => p.id);
  expect(ids).toEqual(expect.arrayContaining([...THREE.map((r) => r.id), idOf({ route: "/con/a" }), idOf({ route: "/con/b" })]));
  expect(ids).toHaveLength(5);
});

test("unknown or malformed targets are the 404 page and are never echoed", async ({ page }) => {
  for (const t of ["NOT_A_SLUG", "no-such-target", "..%2F..%2Fetc", "%3Cimg%20src%3Dx%3E"]) {
    const res = await page.goto(`/targets/${t}/priorities`);
    expect(res?.status(), t).toBe(404);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Not found");
    const body = await page.locator("body").innerText();
    expect(body).not.toContain(decodeURIComponent(t));
  }
});

test("an overlay that fails validation or has another version renders the designed error, never the validator's text; axe-clean", async ({ page }) => {
  fs.mkdirSync(TARGET_DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(OVERLAY, "{ not json", { mode: 0o600 });
  await open(page);
  const panel = page.locator('[data-overlay-error="unreadable"]');
  await expect(panel.getByRole("heading", { level: 2 })).toHaveText("Could not read the overlay");
  await expect(panel).toContainText(`ariadne priorities list --target=${TARGET}`);
  await expect(panel.getByRole("link", { name: "Retry" })).toHaveAttribute("href", PAGE);
  await expect(page.locator("[data-add-form]")).toHaveCount(0);
  expect(await page.locator("body").innerText()).not.toMatch(/JSON|Unexpected token|overlay\.json is/);
  await expectAxeClean(page, "unreadable overlay");
  fs.writeFileSync(OVERLAY, JSON.stringify({ overlayVersion: 2, target: TARGET }), { mode: 0o600 });
  await open(page);
  await expect(page.locator('[data-overlay-error="unsupported"]')).toContainText("written by a newer version of Ariadne");
  await expectAxeClean(page, "unsupported overlay");
});

test("XSS harness: hostile route and feature text renders literally and runs nothing; axe-clean", async ({ page }) => {
  const route = `/xss/${HTML_PAYLOAD}${SCRIPT_PAYLOAD}`;
  plantOverlay([rule({ route }, 7, "cli", "2026-11-20T09:30:00.000Z"), rule({ feature: HOSTILE_TEXT }, -7, "ui", "2026-11-20T09:31:00.000Z")]);
  await open(page);
  await expect(rows(page)).toHaveCount(2);
  await expect(col(rows(page).nth(0), "value")).toHaveText(route);
  await expect(col(rows(page).nth(1), "value")).toHaveText(HOSTILE_TEXT);
  // Opening the row actions puts the text in labels and accessible names too.
  await rows(page).nth(1).getByRole("button", { name: `Edit weight of ${HOSTILE_TEXT}` }).click();
  await page.keyboard.press("Escape");
  await rows(page).nth(0).getByRole("button", { name: `Remove ${route}` }).click();
  await expectNoXss(page, { shown: [route, HOSTILE_TEXT] });
  await expectAxeClean(page, "hostile text");
});

test("AC7: keyboard only: add, edit and remove a rule with Tab, arrows, Enter and Escape", async ({ page }) => {
  plantOverlay([THREE[0]]);
  await open(page);
  await page.locator("h1").click();
  // The radio group: Tab reaches the checked radio, arrows switch it.
  await tabTo(page, 'input[name="prio-kind"]:checked');
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("radio", { name: "Feature" })).toBeChecked();
  await expect(page.getByLabel(/^Feature id/)).toBeVisible();
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByRole("radio", { name: "Route pattern" })).toBeChecked();
  await page.keyboard.press("Tab");
  await expect(page.locator("#prio-value")).toBeFocused();
  await page.keyboard.type("/kbd*");
  await page.keyboard.press("Tab");
  await expect(page.locator("#prio-weight")).toBeFocused();
  await page.keyboard.type("7");
  const added = await callsDuring(async () => {
    await Promise.all([page.waitForResponse((r) => r.url().endsWith("/api/priorities")), page.keyboard.press("Enter")]);
    await expect(rows(page)).toHaveCount(2);
  });
  expect(added.map((c) => c.argv)).toEqual([["priorities", "set", "--target=fixture", "--route=/kbd*", "--weight=7", "--source=ui", "--json"]]);
  await expect(page.locator("#prio-value")).toBeFocused();

  // Back up to the new row's Edit weight, change the weight, save with Enter.
  const id = idOf({ route: "/kbd*" });
  await tabTo(page, `tr[data-rule-id="${id}"] [data-action="edit"]`, true);
  await page.keyboard.press("Enter");
  await expect(page.locator(`#prio-edit-${id}`)).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("-9");
  await Promise.all([page.waitForResponse((r) => r.url().endsWith("/api/priorities")), page.keyboard.press("Enter")]);
  await expect(col(rowOf(page, id), "weight")).toHaveText(`${MINUS}9`);
  await expect(rowOf(page, id).locator('[data-action="edit"]')).toBeFocused();

  // Remove: Tab to Remove, Enter asks; focus is on Keep; Escape keeps; then confirm with Shift+Tab + Enter.
  await page.keyboard.press("Tab");
  await expect(rowOf(page, id).locator('[data-action="remove"]')).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(rowOf(page, id).locator('[data-action="keep"]')).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(rowOf(page, id).locator('[data-action="remove"]')).toBeFocused();
  await page.keyboard.press("Space");
  await expect(rowOf(page, id).locator('[data-action="keep"]')).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(rowOf(page, id).locator('[data-action="confirm-remove"]')).toBeFocused();
  await Promise.all([page.waitForResponse((r) => r.url().endsWith("/api/priorities")), page.keyboard.press("Enter")]);
  await expect(rows(page)).toHaveCount(1);
  // The removed row was the last one: focus goes to the remaining row's first action.
  await expect(rowOf(page, THREE[0].id).locator('[data-action="edit"]')).toBeFocused();

  // Removing the only row leaves the empty state and puts focus in the add form.
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Shift+Tab");
  await Promise.all([page.waitForResponse((r) => r.url().endsWith("/api/priorities")), page.keyboard.press("Enter")]);
  await expect(page.locator("[data-empty]")).toBeVisible();
  await expect(page.locator('input[name="prio-kind"]:checked')).toBeFocused();
});

test("the Sets list links each target to its Priorities editor, from the target's sheet", async ({ page }) => {
  // Pass 3 (option B): the list is one row per target on /sets; the target's sheet (docked at this width)
  // carries its Priorities link once, beside "Open latest set".
  await page.goto("/sets");
  const row = page.locator(`li.target-row[data-target="${TARGET}"] a[data-sheet-link="target"]`);
  await row.click();
  await expect(page.locator('[data-sheet="target"]')).toHaveAttribute("data-sheet-key", (await row.getAttribute("data-sheet-key"))!);
  const links = page.locator('[data-sheet="target"] [data-priorities-link]');
  expect(await links.count()).toBe(1);
  for (const href of await links.evaluateAll((els) => els.map((e) => e.getAttribute("href")))) expect(href).toBe(PAGE);
  await expect(links.first()).toHaveAccessibleName(`Priorities of ${TARGET}`);
  await links.first().click();
  await expect(page).toHaveURL(new RegExp(`${PAGE}$`));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(`Priorities · ${TARGET}`);
});

test("the set tabs carry a Priorities tab to the set's target's editor; it is never the current tab there; axe-clean", async ({ page }) => {
  const setA = (JSON.parse(fs.readFileSync(RUNS_SUMMARY, "utf8")) as RunsSummary).setA;
  for (const sub of ["", "/features", "/flows"]) {
    expect((await page.goto(`/sets/${setA.id}${sub}`))?.status(), sub).toBe(200);
    const tabs = page.getByRole("navigation", { name: "Set sections" });
    const tab = tabs.getByRole("link", { name: `Priorities of ${TARGET}` });
    await expect(tab).toHaveAttribute("href", PAGE);
    await expect(tab).toHaveAttribute("data-set-tab", "priorities");
    expect(await tab.getAttribute("aria-current")).toBeNull();
    await expect(tabs.locator('[aria-current="page"]')).toHaveCount(1);
  }
  await page.goto(`/sets/${setA.id}`);
  await expectAxeClean(page, "set page with the Priorities tab");
  // Keyboard: Tab to it, Enter opens the editor.
  await page.locator("h1").click();
  await tabTo(page, '[data-set-tab="priorities"]');
  await Promise.all([page.waitForURL(new RegExp(`${PAGE}$`)), page.keyboard.press("Enter")]);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(`Priorities · ${TARGET}`);
});

test("AC6 / metric: no tracked file written, overlay writes only under the e2e ARIADNE_HOME under the host root; zero axe violations in total", () => {
  expect(gitStatus()).toBe(gitBefore);
  expect(realUnderHostRoot(E2E_HOME)).toBe(true);
  // Every overlay the stub wrote during this file is under E2E_HOME/targets (the only targets dir it knows).
  const dirs = fs.existsSync(path.join(E2E_HOME, "targets")) ? fs.readdirSync(path.join(E2E_HOME, "targets")) : [];
  expect(dirs.filter((d) => d !== TARGET)).toEqual([]);
  // `ui.axe_violations.priorities_editor`: summed over every page and state this file scanned.
  expect(violations).toBe(0);
});
