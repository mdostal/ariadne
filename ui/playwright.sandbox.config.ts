// The second way to run a browser spec (plan ui-quality-passes, story mobile-projects-harness). The
// existing suite keeps its own server, fixtures and config (playwright.config.ts). Every spec that reads
// the view manifest runs through this config, against a sandbox instance that is already running.
//
// How to run it (through scripts/env.sh, which keeps TMPDIR, the browsers and every cache under /pantheon):
//   scripts/env.sh scripts/ui-sandbox.sh start            # prints <instance>/state.json
//   cd ui && ARIADNE_SANDBOX_STATE=<that path> ../scripts/env.sh npx playwright test --config playwright.sandbox.config.ts
//   scripts/env.sh scripts/ui-sandbox.sh stop <that path>
//
// - No webServer. The base URL comes from the C6 state file named by ARIADNE_SANDBOX_STATE and from
//   nothing else: with the variable unset, the file missing, a port outside 3310 to 3399, or an instance
//   not served from the committed seed (seed_id other than HEAD's scenarios/ui-quality/seed.id, a
//   TEST-SEED, BUILD-OVERRIDE or REAL-DATA marker, data other than fixture, a seed index other than the
//   committed one, home/ and runs/ not hashing to content_sha256), loading this file throws and no test
//   runs (e2e/sandbox-state.ts). Nothing falls back to 3200 or to the suite's 3301 to 3309.
// - Liveness is checked once, before the first test (globalSetup): the state file's pid is alive and a
//   GET of base_url returns 200. Either failing stops the run and names the reason.
// - Projects are C15 size ids and map to folders, so a later story adds spec files, never projects:
//     phone, tablet, tablet-landscape, half-window, reflow   e2e/mobile/
//     desktop                                                e2e/mobile/, e2e/a11y-tree/, e2e/a11y-modes/
//     perf                                                   e2e/perf/ (trace, screenshot and video off; SEC MIN-4)
//   Width, height, scale and input come from the C15 sizes table, read by scripts/ui-quality/manifest.ts
//   (e2e/mobile/inputs.ts runs it in a child process). A touch size sets hasTouch and isMobile, so
//   (pointer: coarse) matches. A test tagged @<project> is listed only in that project; an untagged spec
//   runs in every project its folder maps to and skips itself where its size is unused.
// - A perf instance of local-real data (mode perf, REAL-DATA marker, content_sha256 null, deny-all stub,
//   seed_id null) is accepted for the perf project alone: the config then builds no size project.
// - Output (test results, .last-run.json) goes to $TMPDIR/ariadne-ui-sandbox-results, never under ui/.
// - More than one worker (ARIADNE_SANDBOX_WORKERS, default 3, at least 2), fully parallel, no retries:
//   a check that fails only under load goes to triage and is never retried until it holds.
//
// The sweep (e2e/mobile/sweep.spec.ts), measured at landing (2026-12-02) against one look instance
// (build d211bca, seed 88105fd5, fixture data), 3 workers, 220 tests (202 sweep, 6 pointer, 12 unit),
// wall time from the reporter, 1-minute load average from /proc/loadavg on 32 cores:
//   run 1, no known-failure files: 351.9 s, load 26.81 at start, 76.10 at end (29 failed, 169 passed, 22 skipped)
//   run 2, 11 files in place:      261.9 s, load 47.40 at start, 81.04 at end (198 passed, 22 skipped)
//   run 3, 11 files in place:      306.2 s, load 89.26 at start, 28.75 at end (198 passed, 22 skipped)
//   Budget: 600 s. That is 1.7 times the slowest run, at loads of 27 to 89, and about the existing
//   suite's 563.0 s (epic-base-and-timing, load 14). No assertion depends on wall time; a run over the
//   budget is reported beside its load, never failed for it.
//   The 22 skips are the viewer-graph, viewer-table and guide-card tests: the instance's viewer_url and
//   guide_host_url are null until sandbox-viewer-guide serves them. The same 29 tests failed in run 1
//   and as their files expect in runs 2 and 3, so no failure depended on load.
// The WCAG 2.2 AA tag: the sweep always scans with wcag22aa (e2e/helpers.ts AXE_TAGS_WCAG22). The
// existing suite's default list was not changed: with wcag22aa it did not hold (axe target-size on the
// State detail overlay, 3 tests failed and 13 did not run); without it, 275 of 275 passed.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { hostRoot, underHostRoot } from "../src/host-root.mjs";
import { defineConfig, devices, type Project } from "@playwright/test";
import { loadBrowserInputs } from "./e2e/mobile/inputs";
import { readSandboxState } from "./e2e/sandbox-state";

/** The six size projects, C15 ids, in this order; then perf. */
export const SIZE_PROJECTS = ["phone", "tablet", "tablet-landscape", "half-window", "reflow", "desktop"] as const;
export const PROJECTS = [...SIZE_PROJECTS, "perf"] as const;

// No page snapshot in a failed test's error-context.md, in any project: a perf instance may serve
// local-real data (SEC MIN-4), and the snapshot would carry its text. Workers inherit it.
process.env.PLAYWRIGHT_NO_COPY_PROMPT = "1";

// Throws before any test when the state file is missing or refused (see the header).
const state = readSandboxState();
const { sizes } = loadBrowserInputs();

function workers(): number {
  const raw = process.env.ARIADNE_SANDBOX_WORKERS;
  const n = raw === undefined ? 3 : Number(raw);
  if (!Number.isInteger(n) || n < 2) throw new Error(`ARIADNE_SANDBOX_WORKERS must be an integer of 2 or more (got ${JSON.stringify(raw)}); the sandbox config runs with more than one worker`);
  return n;
}

/** The browser options of one C15 size: viewport, scale and input. */
function sizeUse(id: string) {
  const s = sizes[id];
  if (!s) throw new Error(`the C15 sizes table has no size "${id}"`);
  return {
    ...devices["Desktop Chrome"],
    viewport: { width: s.width, height: s.height },
    screen: { width: s.width, height: s.height },
    deviceScaleFactor: s.scale,
    hasTouch: s.touch,
    isMobile: s.touch,
  };
}

/** Excludes the tests tagged for every other project (a tag is "@<project>", matched whole). */
function otherTags(project: string): RegExp {
  const others = PROJECTS.filter((p) => p !== project).sort((a, b) => b.length - a.length);
  return new RegExp(`@(?:${others.join("|")})(?![\\w-])`);
}

const OFF = { trace: "off", screenshot: "off", video: "off" } as const;

const perfProject: Project = {
  name: "perf",
  testMatch: ["perf/**/*.spec.ts"],
  grepInvert: otherTags("perf"),
  // SEC MIN-4: a perf instance may serve local-real data, whose text a trace or a screenshot would carry.
  use: { ...sizeUse("desktop"), ...OFF },
};

// A perf instance of local-real data (state.perfOnly) gets the perf project alone: no size project, and
// so no manifest-driven spec, can ever drive real data.
const projects: Project[] = state.perfOnly ? [perfProject] : [
  ...SIZE_PROJECTS.map((id): Project => ({
    name: id,
    testMatch: id === "desktop" ? ["mobile/**/*.spec.ts", "a11y-tree/**/*.spec.ts", "a11y-modes/**/*.spec.ts"] : ["mobile/**/*.spec.ts"],
    grepInvert: otherTags(id),
    use: sizeUse(id),
  })),
  perfProject,
];

/**
 * Where Playwright writes (test output, .last-run.json, the unit tests' planted files): a folder under
 * the lane's TMPDIR, never under ui/, so a sandbox run and the existing suite (whose output is
 * ui/test-results) never meet in one checkout. TMPDIR must lie under the host root (/pantheon on dragon; host rule; scripts/env.sh).
 */
function outputDir(): string {
  const tmp = fs.realpathSync(os.tmpdir());
  const root = hostRoot();
  if (!underHostRoot(tmp, root)) throw new Error(`TMPDIR ${tmp} is not under ${root}/; run through scripts/env.sh (host rule)`);
  return path.join(tmp, "ariadne-ui-sandbox-results");
}

export default defineConfig({
  testDir: "./e2e",
  globalSetup: "./e2e/sandbox-state.ts",
  fullyParallel: true,
  workers: workers(),
  forbidOnly: !!process.env.CI,
  retries: 0,
  timeout: 300_000,
  reporter: [["list"], ["./e2e/mobile/sweep-reporter.ts"]],
  outputDir: outputDir(),
  use: { baseURL: state.base_url, ...OFF },
  projects,
});
