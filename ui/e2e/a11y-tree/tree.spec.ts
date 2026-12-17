// The accessibility-tree review of the 15 route views (story a11y-tree-snapshots; planner decision 17):
// a tree review, not a screen-reader pass. There is no screen reader on this headless host, so the tree
// Chromium exposes is read through Playwright's aria snapshots and matched against what each view must
// hold. Run it through playwright.sandbox.config.ts (see its header), desktop project (C15 desktop,
// 1440x900). It repairs nothing.
//
// One test per route view, test id tree.landmarks: the view's loaded page state (C1 page_states.loaded,
// a C16 entry marked clock: static) is opened on the sandbox instance and the body is matched, with one
// aria-snapshot assertion, against the committed file snapshots/<view>.aria.yml. A file states the
// required tree: the skip link and its target #main; the banner with the brand link and the navigation
// named "Primary"; main with the navigation named "Breadcrumb" where the view has one, every named
// landmark (regions, the complementary panels), the one level-1 heading, every data table with its
// caption, and the view's controls by role and accessible name. Controls are every button, link and
// form field outside the data-table bodies, every button and form field inside them, and the links of
// table rows: every row of a small table, the first linked row of each table on the large-table views
// (home, states-table, flows-table).
//
// A snapshot is a partial match (Playwright's default, /children: contain): it lists the required nodes
// in order, and the page may hold more. Five counts make the parts the review needs exact, and run in
// the same test: the skip link's target #main resolves to the main landmark; exactly one level-1 heading
// on the page; no table beyond those the file lists; the Breadcrumb navigation on the page exactly when
// the file lists it; no link, button or form field on the page without an accessible name (so an unlisted
// row link still needs one). Text that varies between two
// instances of one seed (the loopback tag's port, a job's elapsed time, a layout time) is left out or
// matched by a pattern, so a file holds no port, pid or clock value.
//
// A snapshot is never regenerated from the page: the template is read from the file and passed as a
// string, so --update-snapshots cannot rewrite it. A view that lacks a required part fails, and its
// failure is recorded in a C8 file, ui/e2e/known-failures/a11y-tree/<view>.tree.landmarks.json (sizes
// [desktop], scheme null), and settled through the harness's C8 rule (mobile/known-failures.ts): a
// failure with its file holds; the view holding while its file exists fails and names the file to
// delete; a failure with no file fails. Files that do not hold the family's rules fail at load, under any
// filter. Phone-size tree assertions for the card views are added by their view stories (Step 6); the
// three non-route views (viewer-graph, viewer-table, guide-card) are not covered here.
import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { readSandboxState, seedIndexPath, urlForKind } from "../sandbox-state";
import { loadBrowserInputs, type PageState, type View } from "../mobile/inputs";
import { C1_VIEWS, CheckFailure, EXPECTED_FAILURE, isCheckFailure, KnownFailures, parseKnownFailure } from "../mobile/known-failures";

/** The words every title and every report line of this review carries (story criterion 3). */
export const TREE_REVIEW = "a tree review, not a screen-reader pass";
/** The one test id of this family: a failing view has exactly one C8 file, <view>.tree.landmarks.json. */
export const TREE_CHECK = "tree.landmarks";
const SIZE = "desktop" as const;
const FAMILY = "a11y-tree";
export const SNAPSHOT_DIR = path.join(__dirname, "snapshots");
/** The 15 route views of C1, in the manifest's order of the story. */
export const ROUTE_VIEWS = [
  "home", "set", "features", "flows-table", "flow-detail", "suggestions", "viewport-compare", "states-table", "state-detail",
  "app-overview", "app-graph", "progress", "job", "priorities", "not-found",
] as const;
/** What a tree C8 file's fix_story may name: a Step 6 story, or intake (fix-round-1-intake attaches it). */
export const TREE_FIX_STORIES = [
  "mobile-foundation", "mobile-app-graph", "mobile-state-detail", "mobile-states-table", "mobile-flows-table",
  "mobile-viewport-compare", "mobile-flow-detail", "a11y-motion-forced-colors", "drift-measure-action", "drift-skeletons-error",
  "polish-non-motion", "perf-screenshot-route", "perf-read-caches", "perf-states-pagination", "perf-graph-layout-cache",
  "visual-qa-mobile", "fix-round-1-intake", "intake",
];

const rel = (f: string) => path.relative(process.cwd(), f) || f;
// Built from two halves so the wording check below does not find its own pattern in this file.
const BARE_PHRASE = ["screen", "reader pass"].join("-");

// ---------- the snapshot files, read and linted page-less ----------

/** The problems of one snapshot file against the required list (criterion 2 and the stability rule). */
export function snapshotProblems(view: string, text: string): string[] {
  const out: string[] = [];
  const lines = text.split("\n");
  const first = lines[0] ?? "";
  if (!first.startsWith(`# ${view}:`) || !first.includes(`${view}.loaded`) || !first.includes(TREE_REVIEW)) {
    out.push(`the first line must be "# ${view}: ${view}.loaded at desktop (1440x900), ${TREE_REVIEW}"`);
  }
  const nodes = lines.filter((l) => /^\s*- /.test(l));
  const top = nodes.filter((l) => /^- /.test(l));
  const skip = lines.findIndex((l) => /^- link "Skip to content":?$/.test(l));
  if (skip === -1) out.push("the skip link is not required");
  else if (lines[skip + 1] !== '  - /url: "#main"') out.push('the skip link\'s target is not required (- /url: "#main" under it)');
  if (!top.some((l) => l === "- banner:")) out.push("the banner is not required");
  if (!nodes.some((l) => /^ {2}- navigation "Primary":$/.test(l))) out.push('the navigation named "Primary" is not required inside the banner');
  // Main is named after the page's level-1 heading (aria-labelledby, self-redesign pass 3); unnamed is allowed too.
  if (!top.some((l) => /^- main( "(?:[^"\\]|\\.)+")?:$/.test(l))) out.push("main is not required");
  const h1 = nodes.filter((l) => /\[level=1\]/.test(l)).length;
  if (h1 !== 1) out.push(`it lists ${h1} level-1 headings; exactly one is required`);
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^(\s*)- '?table\b/);
    if (!m) continue;
    const next = lines.slice(i + 1).find((l) => /^\s*- /.test(l)) ?? "";
    if (!new RegExp(`^${m[1]}  - caption: `).test(next)) out.push(`line ${i + 1}: a table is listed without its caption as its first child`);
  }
  if (/127\.0\.0\.1:\d|localhost:\d/.test(text)) out.push("it holds a literal loopback port (an instance's port differs between instances)");
  if (/\b(pid|\d+ ?(ms|s|seconds?|minutes?) ago|Laid out)\b/.test(text)) out.push("it holds a pid or a clock value");
  return out;
}

/** The snapshot folder: one file per route view and nothing else. */
export function snapshotFolderProblems(dir = SNAPSHOT_DIR): string[] {
  const out: string[] = [];
  const names = fs.existsSync(dir) ? fs.readdirSync(dir).sort() : [];
  for (const v of ROUTE_VIEWS) if (!names.includes(`${v}.aria.yml`)) out.push(`${rel(path.join(dir, `${v}.aria.yml`))} is missing`);
  for (const n of names) {
    const v = n.replace(/\.aria\.yml$/, "");
    if (n === v || !(ROUTE_VIEWS as readonly string[]).includes(v)) { out.push(`${rel(path.join(dir, n))} is not <route view>.aria.yml`); continue; }
    for (const p of snapshotProblems(v, fs.readFileSync(path.join(dir, n), "utf8"))) out.push(`${rel(path.join(dir, n))}: ${p}`);
  }
  return out;
}

/** The family's C8 rules beyond the schema: the one test id, desktop only, no scheme, a Step 6 story or intake. */
export function treeFileProblems(kf: KnownFailures): string[] {
  const out: string[] = [];
  for (const f of kf.files.values()) {
    const name = rel(f.file);
    if (!(ROUTE_VIEWS as readonly string[]).includes(f.view)) out.push(`${name}: ${f.view} is not a route view; the tree review covers the 15 route views`);
    if (f.check !== TREE_CHECK) out.push(`${name}: the tree review's test id is ${TREE_CHECK}, not ${f.check}`);
    if (f.sizes.length !== 1 || f.sizes[0] !== SIZE) out.push(`${name}: sizes must be [desktop]; the tree review runs at desktop only`);
    if (f.scheme !== null) out.push(`${name}: scheme must be null; the tree does not depend on the colour scheme`);
    if (!TREE_FIX_STORIES.includes(f.fix_story)) out.push(`${name}: fix_story ${JSON.stringify(f.fix_story)} is not a Step 6 story or intake`);
    if (!f.note.includes(TREE_REVIEW)) out.push(`${name}: the note must say "${TREE_REVIEW}"`);
  }
  out.push(...kf.unplanned(C1_VIEWS));
  return out;
}

/** Every place the words appear without "not a" before them, in this spec, the snapshots and the C8 files. */
export function wordingProblems(files: string[]): string[] {
  const out: string[] = [];
  for (const f of files) {
    const text = fs.readFileSync(f, "utf8");
    let at = text.indexOf(BARE_PHRASE);
    while (at !== -1) {
      if (!text.slice(Math.max(0, at - 6), at).endsWith("not a ")) out.push(`${rel(f)}: "${BARE_PHRASE}" at offset ${at} without "not a" before it`);
      at = text.indexOf(BARE_PHRASE, at + 1);
    }
  }
  return out;
}

// ---------- registration ----------

const state = readSandboxState();
const inputs = loadBrowserInputs(seedIndexPath(state));
const known = new KnownFailures(FAMILY, undefined, { isFailure: isCheckFailure });

const routeViews = inputs.views.filter((v) => v.kind === "route");
{
  const ids = routeViews.map((v) => v.id).sort();
  if (ids.join(",") !== [...ROUTE_VIEWS].sort().join(",")) {
    throw new Error(`${TREE_REVIEW}: the manifest's route views are ${ids.join(", ")}, not the 15 this review covers`);
  }
  for (const v of routeViews) {
    if (!v.tests.includes("tree")) throw new Error(`${TREE_REVIEW}: ${v.id}'s manifest entry does not list the tree test`);
  }
}

/** The view's loaded page state: the entry's `loaded` key, which must be a C16 entry marked clock: static. */
function loadedState(v: View): PageState {
  const ps = (v.page_states ?? []).find((p) => p.name === "loaded");
  if (!ps) throw new Error(`${TREE_REVIEW}: ${v.id} has no page state named loaded`);
  if (ps.clock !== "static") throw new Error(`${TREE_REVIEW}: ${ps.key} is clock: ${ps.clock}; only static page states are reviewed`);
  return ps;
}

/** Waits for the page to settle: load, then network quiet for a moment (at most 5 s: some pages poll), then fonts. */
async function open(page: Page, base: string, ps: PageState): Promise<void> {
  await page.goto(new URL(ps.path, base).toString(), { waitUntil: "load", timeout: 90_000 });
  await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
}

const isExpectFailure = (e: unknown) => typeof e === "object" && e !== null && typeof (e as { matcherResult?: unknown }).matcherResult === "object";
// eslint-disable-next-line no-control-regex
const plain = (s: string) => s.replace(/\u001b\[[0-9;]*m/g, "");

/** The roles of a control: each must have an accessible name (the fifth count). */
const CONTROL_ROLES = ["button", "link", "textbox", "combobox", "checkbox", "radio", "spinbutton", "searchbox", "slider", "switch", "tab", "menuitem"] as const;
const LEAF_ROLES = [...CONTROL_ROLES, "heading", "navigation", "table", "region", "complementary"] as string[];

/**
 * A failed match prints the whole tree; this names the listed nodes that the page does not hold at all
 * (by role and accessible name, anywhere), so a missing or misnamed control is read at once.
 */
async function missingLeaves(page: Page, template: string): Promise<string[]> {
  const out: string[] = [];
  for (const raw of template.split("\n")) {
    let line = raw.trim();
    if (!line.startsWith("- ")) continue;
    line = line.slice(2).replace(/:$/, "");
    if (line.startsWith("'") && line.endsWith("'")) line = line.slice(1, -1).replace(/''/g, "'");
    const m = line.match(/^([a-z]+) (?:"((?:[^"\\]|\\.)*)"|\/(.*)\/)(?: \[level=(\d)\])?$/);
    if (!m || !LEAF_ROLES.includes(m[1])) continue;
    const name = m[2] !== undefined ? m[2].replace(/\\(.)/g, "$1") : new RegExp(m[3]);
    const opts = { name, exact: true, ...(m[4] ? { level: Number(m[4]) } : {}) };
    if ((await page.getByRole(m[1] as Parameters<Page["getByRole"]>[0], opts).count()) === 0) out.push(line);
  }
  return out;
}

/** The review of one opened page against its file: the aria-snapshot assertion, then the five counts. */
async function review(page: Page, view: string, file: string, template: string): Promise<string[]> {
  const problems: string[] = [];
  try {
    await expect(page.locator("body"), `${view}: ${TREE_REVIEW}`).toMatchAriaSnapshot(template, { timeout: 10_000 });
  } catch (e) {
    if (!isExpectFailure(e)) throw e;
    const missing = await missingLeaves(page, template);
    problems.push(
      `the tree does not hold what ${rel(file)} requires` +
        (missing.length > 0 ? `; not found anywhere on the page: ${missing.join("; ")}` : "; every listed control is on the page, so a landmark, an order or a nesting differs") +
        `:\n${plain((e as Error).message)}`,
    );
  }
  const skipTarget = await page.getByRole("main").and(page.locator("#main")).count();
  if (skipTarget !== 1) problems.push(`the skip link's target #main matches ${skipTarget} main landmarks; exactly one is required`);
  const h1 = await page.getByRole("heading", { level: 1 }).count();
  if (h1 !== 1) problems.push(`the tree holds ${h1} level-1 headings; exactly one is required`);
  const tables = await page.getByRole("table").count();
  const listed = template.split("\n").filter((l) => /^\s*- '?table\b/.test(l)).length;
  if (tables !== listed) problems.push(`the tree holds ${tables} tables and ${rel(file)} lists ${listed}; every data table is required with its caption`);
  const crumbs = await page.getByRole("navigation", { name: "Breadcrumb", exact: true }).count();
  const crumbsListed = /^ {2}- navigation "Breadcrumb":?$/m.test(template) ? 1 : 0;
  if (crumbs !== crumbsListed) problems.push(`the tree holds ${crumbs} Breadcrumb navigations and ${rel(file)} lists ${crumbsListed}`);
  for (const role of CONTROL_ROLES) {
    const all = await page.getByRole(role).count();
    const named = await page.getByRole(role, { name: /\S/ }).count();
    if (all !== named) problems.push(`the tree holds ${all - named} ${role} node(s) without an accessible name; every control is required with one`);
  }
  return problems;
}

test.describe(`Accessibility tree: ${TREE_REVIEW}`, { tag: "@desktop" }, () => {
  for (const id of ROUTE_VIEWS) {
    const view = routeViews.find((v) => v.id === id)!;
    const ps = loadedState(view);
    const file = path.join(SNAPSHOT_DIR, `${id}.aria.yml`);
    const template = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
    const run = { view: id, check: TREE_CHECK, size: SIZE, scheme: null };
    known.plan(run);

    test(`${id} ${TREE_CHECK} at desktop (${ps.key})`, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== SIZE, `${TREE_REVIEW}: it runs in the desktop project only`);
      const { url: base, field } = urlForKind(state, view.kind);
      if (base === null) throw new Error(`${TREE_REVIEW}: the state file's ${field} is null`);
      await open(page, base, ps);
      let r: Awaited<ReturnType<KnownFailures["run"]>>;
      try {
        r = await known.run(run, async () => {
          const problems = await review(page, id, file, template);
          if (problems.length > 0) throw new CheckFailure(`${id} (${ps.key}) at desktop, ${TREE_REVIEW}:\n  ${problems.join("\n  ")}`);
        });
      } catch (e) {
        throw new Error(`${TREE_REVIEW}: ${(e as Error).message}`);
      }
      if (r.status === "expected-failure") {
        testInfo.annotations.push({ type: EXPECTED_FAILURE, description: `${rel(r.file)} :: ${id} ${TREE_CHECK} at desktop (${TREE_REVIEW})` });
      }
    });
  }

  // ---------- page-less tests: the file rules, the wording and the C8 rule of this family ----------

  test.describe("rules (unit)", () => {
    test.beforeEach(({}, testInfo) => {
      test.skip(testInfo.project.name !== SIZE, "unit tests run once, in the desktop project");
    });

    test("the 15 snapshot files and the family's C8 files hold their rules", () => {
      expect(snapshotFolderProblems()).toEqual([]);
      expect(treeFileProblems(known)).toEqual([]);
    });

    test(`the words "${TREE_REVIEW}": no bare mention in the spec, a snapshot or a C8 file`, () => {
      const kfDir = path.join(__dirname, "..", "known-failures", FAMILY);
      const files = [__filename, ...fs.readdirSync(SNAPSHOT_DIR).map((n) => path.join(SNAPSHOT_DIR, n))];
      if (fs.existsSync(kfDir)) files.push(...fs.readdirSync(kfDir).map((n) => path.join(kfDir, n)));
      expect(wordingProblems(files)).toEqual([]);
      const planted = test.info().outputPath("bare.txt");
      fs.writeFileSync(planted, `ok: ${TREE_REVIEW}.\nbad: a ${BARE_PHRASE}.\n`);
      expect(wordingProblems([planted])).toEqual([expect.stringMatching(/without "not a" before it/)]);
    });

    test("a snapshot file that leaves out a required part, or holds a port, is named", () => {
      const good = fs.readFileSync(path.join(SNAPSHOT_DIR, "not-found.aria.yml"), "utf8");
      expect(snapshotProblems("not-found", good)).toEqual([]);
      const bad = [
        "# not-found: somewhere",
        '- link "Skip to content"',
        '  - /url: "#elsewhere"',
        "- main:",
        '  - heading "One" [level=1]',
        '  - heading "Two" [level=1]',
        '  - table "Rows"',
        '  - text: "loopback only · 127.0.0.1:3312"',
      ].join("\n");
      expect(snapshotProblems("not-found", bad)).toEqual(expect.arrayContaining([
        expect.stringMatching(/first line/),
        expect.stringMatching(/skip link's target is not required/),
        expect.stringMatching(/banner is not required/),
        expect.stringMatching(/"Primary"/),
        expect.stringMatching(/2 level-1 headings/),
        expect.stringMatching(/without its caption/),
        expect.stringMatching(/literal loopback port/),
      ]));
    });

    /** A family folder with the given C8 files, under this test's output folder. */
    function plant(files: Record<string, object>, where = "known-failures"): string {
      const root = test.info().outputPath(where);
      fs.mkdirSync(path.join(root, FAMILY), { recursive: true });
      for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(root, FAMILY, name), JSON.stringify(body));
      return root;
    }
    const c8 = (view: string, o: object = {}) => ({
      schema: 1, family: FAMILY, view, check: TREE_CHECK, sizes: ["desktop"], scheme: null, fix_story: "intake", recorded: "2026-12-02",
      note: `planted; ${TREE_REVIEW}`, ...o,
    });
    const failing = () => { throw new CheckFailure(`measured: fails; ${TREE_REVIEW}`); };
    const holding = () => undefined;
    const homeRun = { view: "home", check: TREE_CHECK, size: SIZE, scheme: null };

    test("C8: a failing view with its file holds; holding with its file fails and names the file; failing with no file fails", async () => {
      const withFile = new KnownFailures(FAMILY, plant({ "home.tree.landmarks.json": c8("home") }), { isFailure: isCheckFailure });
      withFile.plan(homeRun);
      expect((await withFile.run(homeRun, failing)).status).toBe("expected-failure");
      await expect(withFile.run(homeRun, holding)).rejects.toThrow(/home tree\.landmarks at desktop holds, but .*home\.tree\.landmarks\.json says it fails there\. Delete /);
      const none = new KnownFailures(FAMILY, test.info().outputPath("empty"), { isFailure: isCheckFailure });
      none.plan(homeRun);
      await expect(none.run(homeRun, failing)).rejects.toThrow(/home tree\.landmarks at desktop fails, and no known-failure file a11y-tree\/home\.tree\.landmarks\.json expects it/);
      expect((await none.run(homeRun, holding)).status).toBe("held");
    });

    test("C8: a tree file for another size, check, scheme, story or a non-route view is named", () => {
      const kf = new KnownFailures(FAMILY, plant({
        "home.tree.landmarks.json": c8("home", { sizes: ["desktop", "phone"] }),
        "set.tree.headings.json": c8("set", { check: "tree.headings" }),
        "features.tree.landmarks.json": c8("features", { fix_story: "some-other-story" }),
        "job.tree.landmarks.json": c8("job", { note: "no wording" }),
        "viewer-graph.tree.landmarks.json": c8("viewer-graph"),
      }), { isFailure: isCheckFailure });
      for (const p of known.planned) kf.plan(p);
      expect(treeFileProblems(kf)).toEqual(expect.arrayContaining([
        expect.stringMatching(/home\.tree\.landmarks\.json: sizes must be \[desktop\]/),
        expect.stringMatching(/home\.tree\.landmarks\.json lists phone, where no check of home tree\.landmarks is planned/),
        expect.stringMatching(/set\.tree\.headings\.json: the tree review's test id is tree\.landmarks/),
        expect.stringMatching(/features\.tree\.landmarks\.json: fix_story "some-other-story"/),
        expect.stringMatching(/job\.tree\.landmarks\.json: the note must say/),
        expect.stringMatching(/viewer-graph\.tree\.landmarks\.json: viewer-graph is not a route view/),
      ]));
      expect(() => parseKnownFailure(JSON.stringify(c8("home", { scheme: "dark" })), FAMILY, "home.tree.landmarks.json")).not.toThrow();
      expect(treeFileProblems(new KnownFailures(FAMILY, plant({ "home.tree.landmarks.json": c8("home", { scheme: "dark" }) }, "known-failures-scheme"), { isFailure: isCheckFailure })))
        .toEqual(expect.arrayContaining([expect.stringMatching(/scheme must be null/)]));
    });
  });
});

// At load, under any --grep, --grep-invert or --project filter: a missing or malformed snapshot file and
// a stale or malformed C8 file fail the run before any test (outline risk 14).
{
  const problems = [...snapshotFolderProblems(), ...treeFileProblems(known)];
  if (problems.length > 0) throw new Error(`${TREE_REVIEW}: the snapshot or known-failure files do not hold:\n  ${problems.join("\n  ")}`);
}
