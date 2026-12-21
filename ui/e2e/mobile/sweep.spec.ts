// The sweep (story mobile-projects-harness): checks 1, 7 and 8 of design discussion 3.5 on every view of
// the manifest (C1), at the sizes where each runs, against a sandbox instance served from the frozen
// seed. Run it through playwright.sandbox.config.ts (see its header); it repairs nothing.
//
//   check 1  no sideways page scroll: the scrolling element's scrollWidth - clientWidth <= 1 px, on load
//            and again after each control with aria-expanded="false" in the main region is opened in turn
//            (pickers are found on the page, not listed in C1). Sizes: C9 check_sizes check-1.
//   check 7  axe with the WCAG 2.2 AA tag (helpers.ts AXE_TAGS_WCAG22), in light and in dark. C9 is
//            silent: every size the entry lists. Geometry does not change with the colour scheme, so only
//            this check runs twice. axe's target-size rule honours the view's declared `equivalent`
//            exceptions (C1), as WCAG 2.5.8 allows: a box measured through its mirror is not a violation
//            while the mirror is rendered and passes the rule itself (exceptEquivalents below).
//   check 8  no console error, no page error, no failed request and no subresource answering 400 or more
//            (the document's own status belongs to the page state: not-found answers 404). Sizes: every
//            size the entry lists.
//
// One named test per view, check and size ("<view> check-<n> at <size>", tagged @<size>, so it is listed
// only in the project of that size). A test visits every page state of the entry whose seed-index entry
// is clock: static (a restamped one would read "not responding" on a look instance). The C8 rule
// (known-failures.ts) decides each outcome: a failure with a file under ui/e2e/known-failures/sweep/
// listing the size (and, for check 7, the scheme) holds; the check holding while such a file exists
// fails and names the file to delete; a failure with no file fails. Nothing is retried.
//
// First, the pointer test (every project), then the page-less unit tests of the C8 rule and of the
// null-threshold skip (desktop project only).
import fs from "node:fs";
import path from "node:path";
import { expect, test, type ConsoleMessage, type Page, type Request, type Response } from "@playwright/test";
import { axe, AXE_TAGS_WCAG22 } from "../helpers";
import { readSandboxState, seedIndexPath, urlForKind } from "../sandbox-state";
import { loadBrowserInputs, thresholdValue, type PageState, type View } from "./inputs";
import {
  c8Verdict, C1_VIEWS, CheckFailure, EXPECTED_FAILURE, isCheckFailure, KnownFailures, NOT_SERVED, NULL_THRESHOLD, parseKnownFailure,
  skipForNullThresholds, type Scheme, type SizeId,
} from "./known-failures";

const state = readSandboxState();
const inputs = loadBrowserInputs(seedIndexPath(state));
const known = new KnownFailures("sweep", undefined, { isFailure: isCheckFailure });

/** The checks this spec runs; a view runs only those its entry lists. */
const SWEEP_CHECKS = [1, 7, 8] as const;
const SCHEMES: Scheme[] = ["light", "dark"];
/** The sizes that are projects of the sandbox config (C15 ids). */
const PROJECT_SIZES = ["phone", "tablet", "tablet-landscape", "half-window", "reflow", "desktop"];
/** What a sweep C8 file's fix_story may name: a Step 6 story, or intake (story decision). */
export const STEP6_STORIES = [
  "mobile-foundation", "mobile-app-graph", "mobile-state-detail", "mobile-states-table", "mobile-flows-table",
  "mobile-viewport-compare", "mobile-flow-detail", "viewer-fixes", "guide-fixes", "a11y-motion-forced-colors", "drift-measure-action",
  "drift-skeletons-error", "polish-non-motion", "perf-screenshot-route", "perf-read-caches", "perf-states-pagination",
  "perf-graph-layout-cache", "perf-lossy-webp-check", "visual-qa-mobile", "fix-round-1-intake", "intake",
];
const POINTER_COARSE: Record<string, boolean> = { phone: true, tablet: true, "tablet-landscape": true, "half-window": false };

// ---------- the pointer, first ----------

test("pointer: (pointer: coarse) matches on the touch sizes and not with a mouse", async ({ page }, testInfo) => {
  const size = inputs.sizes[testInfo.project.name];
  test.skip(!size, `project ${testInfo.project.name} is not a C15 size`);
  await page.goto("about:blank");
  const coarse = await page.evaluate(() => matchMedia("(pointer: coarse)").matches);
  expect(coarse, `(pointer: coarse) in project ${testInfo.project.name} (C15 touch: ${String(size.touch)})`).toBe(size.touch);
  if (testInfo.project.name in POINTER_COARSE) expect(coarse).toBe(POINTER_COARSE[testInfo.project.name]);
});

// ---------- measuring ----------

/** Waits for the page to settle: load, then network quiet for a moment (at most 5 s: some pages poll), then fonts. */
async function settle(page: Page): Promise<void> {
  await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
}

async function open(page: Page, base: string, ps: PageState): Promise<Response | null> {
  const res = await page.goto(new URL(ps.path, base).toString(), { waitUntil: "load", timeout: 90_000 });
  await settle(page);
  return res;
}

/** How far the page scrolls sideways: the scrolling element's scrollWidth - clientWidth, in CSS px. */
function sideways(page: Page): Promise<number> {
  return page.evaluate(() => {
    const el = document.scrollingElement ?? document.documentElement;
    return el.scrollWidth - el.clientWidth;
  });
}

/** Check 1 on one page state: on load, then after opening each closed aria-expanded control in the main region. */
async function check1(page: Page, base: string, ps: PageState, notes: string[]): Promise<string[]> {
  const problems: string[] = [];
  await open(page, base, ps);
  const first = await sideways(page);
  if (first > 1) problems.push(`${ps.name}: the page scrolls sideways by ${first}px`);
  const closed = page.locator('main [aria-expanded="false"]');
  let pickers = await closed.elementHandles();
  for (let i = 0; i < pickers.length; i++) {
    let h = pickers[i];
    // A re-navigation (below) detaches every handle taken before it: take them again, by position.
    if (!(await h.evaluate((e) => e.isConnected).catch(() => false))) {
      pickers = await closed.elementHandles();
      if (i >= pickers.length) {
        notes.push(`${ps.name}: control ${i + 1} of the main region was detached by a re-navigation and not found again; not opened`);
        continue;
      }
      h = pickers[i];
    }
    if (!(await h.isVisible())) continue;
    const name = ((await h.getAttribute("aria-label")) ?? (await h.textContent()) ?? `control ${i + 1}`).trim().replace(/\s+/g, " ").slice(0, 40);
    try {
      await h.click({ timeout: 5_000 });
    } catch (e) {
      notes.push(`${ps.name}: "${name}" could not be opened (${(e as Error).message.split("\n")[0]})`);
      continue;
    }
    await page.waitForTimeout(150);
    const after = await sideways(page);
    if (after > 1) problems.push(`${ps.name}: with "${name}" open, the page scrolls sideways by ${after}px`);
    if ((await h.getAttribute("aria-expanded").catch(() => null)) === "true") await h.click({ timeout: 5_000 }).catch(() => page.keyboard.press("Escape"));
    if (new URL(page.url()).pathname !== new URL(ps.path, base).pathname) {
      notes.push(`${ps.name}: "${name}" navigated away; the page state was opened again`);
      await open(page, base, ps);
    }
  }
  return problems;
}

/** An `equivalent` exception of the view's entry (C1): `selector` is measured through `mirror`. */
type Equivalent = { selector: string; mirror: string };

/**
 * WCAG 2.5.8's Equivalent exception, applied to axe's target-size rule (integration-fixes-2): a node that
 * matches (or sits inside) the selector of one of the view's declared `equivalent` exceptions is not a
 * violation when the mirror matches at least one rendered element and no mirror element is itself a
 * target-size violation in the same run. Every other rule, and every node outside a declared selector, is
 * left as axe reports it. Nodes whose target cannot be found again are kept. Returns the nodes excepted.
 */
export async function exceptEquivalents(page: Page, violations: { id: string; nodes: string[] }[], equivalents: readonly Equivalent[]): Promise<{ violations: { id: string; nodes: string[] }[]; excepted: string[] }> {
  const ts = violations.find((v) => v.id === "target-size");
  if (!ts || equivalents.length === 0) return { violations, excepted: [] };
  const keep = await page.evaluate(({ nodes, eqs }) => {
    const find = (t: string): Element | null => { try { return document.querySelector(t); } catch { return null; } };
    const flagged = nodes.map(find);
    const usable = eqs.filter((q) => {
      const mirrors = [...document.querySelectorAll(q.mirror)].filter((m) => m.getClientRects().length > 0);
      return mirrors.length > 0 && !flagged.some((f) => f !== null && mirrors.includes(f));
    });
    return flagged.map((el) => el === null || !usable.some((q) => el.matches(q.selector) || el.closest(q.selector) !== null));
  }, { nodes: ts.nodes, eqs: [...equivalents] });
  const kept = ts.nodes.filter((_, i) => keep[i]);
  const excepted = ts.nodes.filter((_, i) => !keep[i]);
  const rest = violations.filter((v) => v !== ts);
  return { violations: kept.length > 0 ? [...rest, { id: ts.id, nodes: kept }] : rest, excepted };
}

/**
 * What check 7 scans on a guide view (integration-fixes-6): the guide card and whatever else the guide client
 * puts on the host page, read from the client's own list of its UI (OWN_UI in src/guide-client/guide.js), so
 * the two cannot drift apart. The host page around the card is the fixture app, not Ariadne: its nav links,
 * menu button and missing html lang are not what the guide-card check is about. Route views scan the whole page.
 */
export function guideScope(source = fs.readFileSync(path.resolve(__dirname, "..", "..", "..", "src", "guide-client", "guide.js"), "utf8")): string[] {
  const m = /var OWN_UI = \[(.*)\];/.exec(source);
  const list = m ? [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]) : [];
  if (list.length === 0) throw new Error("src/guide-client/guide.js names no OWN_UI list: the guide card's scan scope is unknown");
  return list;
}

/** Check 7 on one page state: the violations per scheme, after the view's declared equivalents. `scope` limits the scan (guideScope). */
async function check7(page: Page, base: string, ps: PageState, out: Record<Scheme, string[]>, equivalents: readonly Equivalent[], notes: string[], scope?: readonly string[]): Promise<void> {
  await page.emulateMedia({ colorScheme: "light" });
  await open(page, base, ps);
  if (scope) {
    // axe refuses an include context that matches nothing; say what is missing instead.
    const found = await page.evaluate((sels) => sels.some((sel) => document.querySelector(sel) !== null), [...scope]);
    if (!found) {
      for (const scheme of SCHEMES) out[scheme].push(`${ps.name}: nothing on the page matches ${scope.join(", ")}, so there is nothing to scan`);
      return;
    }
  }
  for (const scheme of SCHEMES) {
    await page.emulateMedia({ colorScheme: scheme });
    const { violations, excepted } = await exceptEquivalents(page, await axe(page, AXE_TAGS_WCAG22, scope), equivalents);
    if (excepted.length > 0) notes.push(`${ps.name} (${scheme}): ${excepted.length} target-size node(s) excepted through a declared equivalent`);
    for (const v of violations) out[scheme].push(`${ps.name}: ${v.id} at ${v.nodes.slice(0, 3).join(", ")}${v.nodes.length > 3 ? ` (+${v.nodes.length - 3})` : ""}`);
  }
  await page.emulateMedia({ colorScheme: "light" });
}

/** Check 8 on one page state: console errors, page errors, failed requests and subresources answering 400 or more. */
async function check8(page: Page, base: string, ps: PageState): Promise<string[]> {
  const problems: string[] = [];
  const consoleErrors: { text: string; url: string }[] = [];
  const onConsole = (m: ConsoleMessage) => {
    if (m.type() === "error") consoleErrors.push({ text: m.text(), url: m.location().url });
  };
  const onPageError = (e: Error) => problems.push(`${ps.name}: page error: ${e.message.slice(0, 200)}`);
  const onFailed = (r: Request) => problems.push(`${ps.name}: request failed: ${r.method()} ${r.url()} (${r.failure()?.errorText ?? "?"})`);
  const onResponse = (r: Response) => {
    const req = r.request();
    if (req.isNavigationRequest() && req.frame() === page.mainFrame()) return;
    if (r.status() >= 400) problems.push(`${ps.name}: ${req.method()} ${r.url()} answered ${r.status()}`);
  };
  page.on("console", onConsole);
  page.on("pageerror", onPageError);
  page.on("requestfailed", onFailed);
  page.on("response", onResponse);
  let doc: Response | null;
  try {
    doc = await open(page, base, ps);
  } finally {
    page.off("console", onConsole);
    page.off("pageerror", onPageError);
    page.off("requestfailed", onFailed);
    page.off("response", onResponse);
  }
  for (const m of consoleErrors) {
    // The browser logs the document's own error status ("Failed to load resource") for a page state
    // whose answer is an error page by design (not-found: 404); that status is the page state's.
    if (doc && doc.status() >= 400 && m.url === doc.url() && /^Failed to load resource/.test(m.text)) continue;
    problems.push(`${ps.name}: console error: ${m.text.slice(0, 200)}`);
  }
  return problems;
}

function fail(what: string, problems: string[]): void {
  if (problems.length > 0) throw new CheckFailure(`${what}:\n  ${problems.join("\n  ")}`);
}

// ---------- the sweep: one test per view, check and size ----------

function staticStates(v: View): PageState[] {
  return (v.page_states ?? []).filter((ps) => ps.clock === "static");
}

for (const view of inputs.views) {
  for (const n of SWEEP_CHECKS.filter((c) => view.checks.includes(c))) {
    const check = `check-${n}`;
    for (const size of view.check_sizes[check]) {
      if (!PROJECT_SIZES.includes(size)) throw new Error(`${view.id} ${check} runs at ${size}, which is not a project of the sandbox config`);
      const schemes: (Scheme | null)[] = n === 7 ? SCHEMES : [null];
      for (const scheme of schemes) known.plan({ view: view.id, check, size: size as SizeId, scheme });

      test(`${view.id} ${check} at ${size}`, { tag: `@${size}` }, async ({ page }, testInfo) => {
        test.skip(testInfo.project.name !== size, `${size} runs in the ${size} project`);
        const { url: base, field } = urlForKind(state, view.kind);
        if (base === null) {
          const unjudged = [...new Set((n === 7 ? SCHEMES : [null]).map((scheme) => known.expected({ view: view.id, check, size: size as SizeId, scheme })).filter((f) => f !== null).map((f) => path.relative(process.cwd(), f.file)))];
          testInfo.annotations.push({
            type: NOT_SERVED,
            description: `the state file's ${field} is null (sandbox-viewer-guide serves it)${unjudged.length ? `; ${unjudged.join(", ")} is left unjudged` : "; no known-failure file is left unjudged"}`,
          });
          test.skip(true, `the instance serves no ${view.kind} (state file ${field} is null); skipped, never counted as holding`);
          return;
        }
        const states = staticStates(view);
        for (const ps of view.page_states ?? []) {
          if (ps.clock !== "static") testInfo.annotations.push({ type: "page-state-skipped", description: `${ps.key} is clock: ${ps.clock}` });
        }
        expect(states.length, `${view.id} has no page state marked clock: static`).toBeGreaterThan(0);
        const confirm = (r: Awaited<ReturnType<KnownFailures["run"]>>, sch: Scheme | null) => {
          if (r.status === "expected-failure") {
            testInfo.annotations.push({ type: EXPECTED_FAILURE, description: `${path.relative(process.cwd(), r.file)} :: ${view.id} ${check} at ${size}${sch ? ` (${sch})` : ""}` });
          }
        };

        if (n === 1) {
          const notes: string[] = [];
          const r = await known.run({ view: view.id, check, size: size as SizeId, scheme: null }, async () => {
            const problems: string[] = [];
            for (const ps of states) problems.push(...(await check1(page, base, ps, notes)));
            fail(`${view.id} scrolls sideways at ${size}`, problems);
          });
          for (const note of notes) testInfo.annotations.push({ type: "picker", description: note });
          confirm(r, null);
        } else if (n === 7) {
          const found: Record<Scheme, string[]> = { light: [], dark: [] };
          const equivalents = view.exceptions.filter((e) => e.rule === "equivalent").map((e) => ({ selector: e.selector, mirror: e.mirror }));
          const notes: string[] = [];
          const scope = view.kind === "guide" ? guideScope() : undefined;
          if (scope) testInfo.annotations.push({ type: "scope", description: `axe scans ${scope.join(", ")} only (the guide's own UI; the host page is the fixture app)` });
          for (const ps of states) await check7(page, base, ps, found, equivalents, notes, scope);
          for (const note of notes) testInfo.annotations.push({ type: "equivalent", description: note });
          const errors: string[] = [];
          for (const scheme of SCHEMES) {
            try {
              confirm(await known.run({ view: view.id, check, size: size as SizeId, scheme }, () => fail(`axe (wcag22aa) on ${view.id} at ${size} in ${scheme}`, found[scheme])), scheme);
            } catch (e) {
              errors.push((e as Error).message);
            }
          }
          if (errors.length > 0) throw new Error(errors.join("\n\n"));
        } else {
          const r = await known.run({ view: view.id, check, size: size as SizeId, scheme: null }, async () => {
            const problems: string[] = [];
            for (const ps of states) problems.push(...(await check8(page, base, ps)));
            fail(`${view.id} logs errors or fails requests at ${size}`, problems);
          });
          confirm(r, null);
        }
      });
    }
  }
}

// ---------- the sweep's own C8 files, judged when this file loads ----------

/**
 * The rules a sweep C8 file must meet beyond its schema: check 1, 7 or 8; a Step 6 story or intake; a
 * scheme only on check 7; and every listed size (and scheme) planned by the registration above. Returns
 * one line per problem.
 */
export function sweepFileProblems(kf: KnownFailures, views: readonly string[] = C1_VIEWS): string[] {
  const out: string[] = [];
  for (const f of kf.files.values()) {
    const name = path.relative(process.cwd(), f.file) || f.file;
    if (!["check-1", "check-7", "check-8"].includes(f.check)) out.push(`${name}: the sweep runs checks 1, 7 and 8, not ${f.check}`);
    if (!STEP6_STORIES.includes(f.fix_story)) out.push(`${name}: fix_story ${JSON.stringify(f.fix_story)} is not a Step 6 story or intake`);
    if (f.check !== "check-7" && f.scheme !== null) out.push(`${name}: only check 7 depends on the colour scheme; scheme must be null`);
  }
  out.push(...kf.unplanned(views));
  return out;
}

// At load, in every project and under any --grep, --grep-invert or --project filter: a stale or
// malformed file fails the run before any test (outline risk 14).
{
  const problems = sweepFileProblems(known);
  if (problems.length > 0) throw new Error(`the sweep's known-failure files do not hold:\n  ${problems.join("\n  ")}`);
}

// ---------- the C8 rule and the null-threshold skip, page-less (desktop project only) ----------

test.describe("C8 rule and null thresholds (unit)", { tag: "@desktop" }, () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "unit tests run once, in the desktop project");
  });

  /** A family folder with the given C8 files, under this test's output folder. */
  function plant(testInfo: { outputPath: (...p: string[]) => string }, files: Record<string, object>): string {
    const root = testInfo.outputPath("known-failures");
    fs.mkdirSync(path.join(root, "sweep"), { recursive: true });
    for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(root, "sweep", name), JSON.stringify(body));
    return root;
  }
  const file = (view: string, check: string, sizes: string[], scheme: Scheme | null = null) => ({
    schema: 1, family: "sweep", view, check, sizes, scheme, fix_story: "mobile-foundation", recorded: "2026-12-02", note: "planted",
  });
  const failing = () => { throw new CheckFailure("measured: fails"); };
  const holding = () => undefined;

  test("a file expects the failure: the run holds", async ({}, testInfo) => {
    const kf = new KnownFailures("sweep", plant(testInfo, { "home.check-1.json": file("home", "check-1", ["phone"]) }), { isFailure: isCheckFailure });
    kf.plan({ view: "home", check: "check-1", size: "phone", scheme: null });
    const r = await kf.run({ view: "home", check: "check-1", size: "phone", scheme: null }, failing);
    expect(r.status).toBe("expected-failure");
  });

  test("a file expects the failure but the check holds: the run fails and names the file to delete", async ({}, testInfo) => {
    const kf = new KnownFailures("sweep", plant(testInfo, { "home.check-1.json": file("home", "check-1", ["phone"]) }), { isFailure: isCheckFailure });
    kf.plan({ view: "home", check: "check-1", size: "phone", scheme: null });
    await expect(kf.run({ view: "home", check: "check-1", size: "phone", scheme: null }, holding)).rejects.toThrow(/home check-1 at phone holds, but .*home\.check-1\.json says it fails there\. Delete /);
  });

  test("no file and the check fails: the run fails", async ({}, testInfo) => {
    const kf = new KnownFailures("sweep", plant(testInfo, {}), { isFailure: isCheckFailure });
    kf.plan({ view: "home", check: "check-1", size: "phone", scheme: null });
    await expect(kf.run({ view: "home", check: "check-1", size: "phone", scheme: null }, failing)).rejects.toThrow(/home check-1 at phone fails, and no known-failure file sweep\/home\.check-1\.json expects it/);
  });

  test("no file and the check holds: the run holds", async ({}, testInfo) => {
    const kf = new KnownFailures("sweep", plant(testInfo, {}), { isFailure: isCheckFailure });
    kf.plan({ view: "home", check: "check-1", size: "phone", scheme: null });
    expect((await kf.run({ view: "home", check: "check-1", size: "phone", scheme: null }, holding)).status).toBe("held");
  });

  test("a file covers only the sizes it lists", async ({}, testInfo) => {
    const kf = new KnownFailures("sweep", plant(testInfo, { "home.check-1.json": file("home", "check-1", ["phone"]) }), { isFailure: isCheckFailure });
    kf.plan({ view: "home", check: "check-1", size: "tablet", scheme: null });
    await expect(kf.run({ view: "home", check: "check-1", size: "tablet", scheme: null }, failing)).rejects.toThrow(/sweep\/home\.check-1\.json does not list tablet/);
  });

  test("check 7 with scheme dark: a dark failure holds, a light failure fails, a dark hold names the file", async ({}, testInfo) => {
    const kf = new KnownFailures("sweep", plant(testInfo, { "home.check-7.json": file("home", "check-7", ["phone"], "dark") }), { isFailure: isCheckFailure });
    for (const scheme of SCHEMES) kf.plan({ view: "home", check: "check-7", size: "phone", scheme });
    expect((await kf.run({ view: "home", check: "check-7", size: "phone", scheme: "dark" }, failing)).status).toBe("expected-failure");
    await expect(kf.run({ view: "home", check: "check-7", size: "phone", scheme: "light" }, failing)).rejects.toThrow(/does not list phone in dark/);
    expect((await kf.run({ view: "home", check: "check-7", size: "phone", scheme: "light" }, holding)).status).toBe("held");
    await expect(kf.run({ view: "home", check: "check-7", size: "phone", scheme: "dark" }, holding)).rejects.toThrow(/home check-7 at phone \(dark\) holds, but .*Delete/);
  });

  test("check 7 with scheme light: only the light failure is covered", async ({}, testInfo) => {
    const kf = new KnownFailures("sweep", plant(testInfo, { "home.check-7.json": file("home", "check-7", ["phone"], "light") }), { isFailure: isCheckFailure });
    for (const scheme of SCHEMES) kf.plan({ view: "home", check: "check-7", size: "phone", scheme });
    expect((await kf.run({ view: "home", check: "check-7", size: "phone", scheme: "light" }, failing)).status).toBe("expected-failure");
    await expect(kf.run({ view: "home", check: "check-7", size: "phone", scheme: "dark" }, failing)).rejects.toThrow(/does not list phone in light/);
  });

  test("an error that is not a check failure is rethrown, file or no file", async ({}, testInfo) => {
    const kf = new KnownFailures("sweep", plant(testInfo, { "home.check-8.json": file("home", "check-8", ["phone"]) }), { isFailure: isCheckFailure });
    kf.plan({ view: "home", check: "check-8", size: "phone", scheme: null });
    await expect(kf.run({ view: "home", check: "check-8", size: "phone", scheme: null }, () => { throw new Error("page crashed"); })).rejects.toThrow(/^page crashed$/);
  });

  test("the rule as one pure function, both directions", () => {
    const f = { file: path.join(process.cwd(), "x.json"), sizes: ["phone"], scheme: null };
    expect(c8Verdict("w", f, false)).toBeNull();
    expect(c8Verdict("w", null, true)).toBeNull();
    expect(c8Verdict("w", f, true)).toMatch(/^w holds, but x\.json says it fails there\. Delete x\.json/);
    expect(c8Verdict("w", null, false)).toMatch(/^w fails, and no known-failure file expects it/);
  });

  test("one file per view and check: a file named for another view or check, or in another family, is rejected", () => {
    const body = (o: object) => JSON.stringify({ ...file("home", "check-1", ["phone"]), ...o });
    expect(() => parseKnownFailure(body({}), "sweep", "home.check-1.json")).not.toThrow();
    expect(() => parseKnownFailure(body({}), "sweep", "home.check-1.phone.json")).toThrow(/file name must be "home\.check-1\.json"/);
    expect(() => parseKnownFailure(body({}), "sweep", "set.check-1.json")).toThrow(/file name must be/);
    expect(() => parseKnownFailure(body({ family: "geometry" }), "sweep", "home.check-1.json")).toThrow(/is not its folder's/);
    expect(() => parseKnownFailure(body({ extra: 1 }), "sweep", "home.check-1.json")).toThrow(/unknown key "extra"/);
    expect(() => parseKnownFailure(body({ schema: 2 }), "sweep", "home.check-1.json")).toThrow(/unknown schema 2/);
    expect(() => parseKnownFailure(body({ check: "check-7", scheme: "dim" }), "sweep", "home.check-7.json")).toThrow(/scheme must be light, dark or null/);
    expect(() => parseKnownFailure(body({ check: "check-7", scheme: "dark" }), "sweep", "home.check-7.json")).not.toThrow();
  });

  test("a null threshold skips the test, names the threshold and leaves its C8 file unsatisfied", async ({}, testInfo) => {
    const kf = new KnownFailures("sweep", plant(testInfo, { "home.check-5.json": file("home", "check-5", ["phone"]) }), { isFailure: isCheckFailure });
    const run = { view: "home", check: "check-5", size: "phone" as SizeId, scheme: null };
    kf.plan(run);
    // thresholds.yaml with lazy_distance_px null (clean-checks-gesture-lazy has since set it in the real file).
    const value = (n: string) => thresholdValue({ ...inputs.thresholds, lazy_distance_px: null }, n);
    expect(value("lazy_distance_px")).toBeNull();
    expect(value("target_min_px")).toBe(44);
    const skipped: string[] = [];
    const fake = { annotations: [] as { type: string; description?: string }[], skip: (c: boolean, d?: string) => { if (c) { skipped.push(d ?? ""); throw new Error("skipped"); } } };
    let ran = false;
    expect(() => { skipForNullThresholds(fake, ["target_min_px", "lazy_distance_px"], value, { known: kf, run }); ran = true; }).toThrow("skipped");
    expect(ran).toBe(false);
    expect(skipped).toEqual([expect.stringMatching(/null threshold: lazy_distance_px .*never counted as holding/)]);
    expect(fake.annotations).toEqual([{ type: NULL_THRESHOLD, description: expect.stringMatching(/^lazy_distance_px; .*home\.check-5\.json is not satisfied/) }]);
    // Every threshold set: the test goes on.
    const set = { annotations: [] as { type: string; description?: string }[], skip: () => { throw new Error("must not skip"); } };
    skipForNullThresholds(set, ["target_min_px", "sticky_max_fraction.phone"], value);
    expect(set.annotations).toEqual([]);
    // A name the file does not hold is an error, never "not set".
    expect(() => value("lazy_distanse_px")).toThrow(/no threshold named/);
  });

  test("the sweep's file rules (judged at load): a stale size, a check the sweep does not run, a story outside Step 6 and a scheme off check 7 are each named", ({}, testInfo) => {
    expect(sweepFileProblems(known), "the real sweep files").toEqual([]);
    const root = plant(testInfo, {
      "home.check-1.json": file("home", "check-1", ["phone", "desktop"]),
      "home.check-5.json": file("home", "check-5", ["phone"]),
      "set.check-8.json": { ...file("set", "check-8", ["phone"]), fix_story: "some-other-story" },
      "features.check-1.json": file("features", "check-1", ["phone"], "dark"),
    });
    const kf = new KnownFailures("sweep", root, { isFailure: isCheckFailure });
    for (const p of known.planned) kf.plan(p);
    const problems = sweepFileProblems(kf);
    expect(problems).toEqual(expect.arrayContaining([
      expect.stringMatching(/home\.check-1\.json lists desktop, where no check of home check-1 is planned/),
      expect.stringMatching(/home\.check-5\.json: the sweep runs checks 1, 7 and 8, not check-5/),
      expect.stringMatching(/set\.check-8\.json: fix_story "some-other-story" is not a Step 6 story or intake/),
      expect.stringMatching(/features\.check-1\.json: only check 7 depends on the colour scheme/),
    ]));
  });

  test("guide-card check 7 scans the guide's own UI: a violation in the card is caught, the host page's are not", async ({ page }) => {
    const scope = guideScope();
    expect(scope).toEqual(['[data-ariadne-guide]', ".driver-popover", ".driver-overlay"]);
    expect(() => guideScope("var nothing = [];")).toThrow(/names no OWN_UI list/);
    // A host page with the faults the fixture app has (no html lang, small nav links, an unnamed menu
    // button), and a guide card with a planted fault of its own: a button with no name.
    const host = (card: string) => `<!doctype html><html><head><title>host</title></head><body>
      <nav><a href="#a" style="font-size:8px">a</a><a href="#b" style="font-size:8px">b</a><button id="menu-btn" style="width:8px;height:8px"></button></nav>
      <main><h1>Host</h1></main>${card}</body></html>`;
    const card = (button: string) => `<div data-ariadne-guide="ring"></div><div data-ariadne-guide="card" role="dialog" aria-label="Guide">
      <div>Step 1 of 2</div><div>Open the menu</div>${button}</div>`;
    await page.setContent(host(card('<button type="button"></button>')));
    const whole = (await axe(page, AXE_TAGS_WCAG22)).map((v) => v.id);
    expect(whole, "control: the whole page shows the host's faults").toEqual(expect.arrayContaining(["html-has-lang", "button-name"]));
    const scoped = await axe(page, AXE_TAGS_WCAG22, scope);
    expect(scoped.map((v) => v.id), "scoped: the card's own fault").toEqual(["button-name"]);
    expect(scoped[0].nodes, "scoped: one node").toHaveLength(1);
    const inCard = await page.evaluate((sel) => document.querySelector(sel)?.closest('[data-ariadne-guide="card"]') != null, scoped[0].nodes[0]);
    expect(inCard, `scoped: the flagged node ${scoped[0].nodes[0]} is the card's button, not #menu-btn`).toBe(true);
    await page.setContent(host(card('<button type="button">Next</button>')));
    expect(await axe(page, AXE_TAGS_WCAG22, scope), "scoped, the card fixed: nothing left, the host's faults are out of scope").toEqual([]);
  });
});
