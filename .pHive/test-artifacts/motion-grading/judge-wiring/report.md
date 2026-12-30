# Test swarm report: motion-grading / judge-wiring

This report covers the plugin-hive test swarm on the local substrate, steps 4b, 4, 5, 6, 7 and 8. Steps 0 to 3 are recorded in `scout.yaml`, `test-plan.yaml` and `logs/`.

## Executive Summary

**Story:** judge-wiring. It wires ariadne judge to the dostal-tools pin e787555: `catalogueKind` on motion options, a cta part from the CTA check in graph mode, and a "Calls to action" section in summarize.
**Commit:** 2f34087 on branch motion-judge-wiring
**Test-gate verdict:** **PASS**
**Hive session grade:** PASS WITH ISSUES (low and moderate coverage gaps; 2 host-setup bugs that were there before this story and are escalated; none high)
**Date:** 2026-12-30

The gate passes because both conditions are met:

1. **Every failure is either host setup or load-transient confirmed by a re-run.** Host setup: test/host-rule.test.ts and test/ui-sandbox*.test.ts. Load-transient: test/modes.test.ts passed in the gap run, and test/queue.test.ts passed 37/37 when re-run alone. None of these files is in the story's diff.
2. **Every AC has passing evidence.** AC-1 to AC-5 pass in both story runs. AC-6 passes in the run with the pin checkout.

| Metric | Value |
|--------|-------|
| Story tests executed | 55 (test/judge.test.ts 19, test/judge-cta.test.ts 36) |
| Story pass rate | 100%: 55/55 with the pin; 54/54 without it (1 skip by design) |
| Full suite at HEAD (parts A + gap + B) | 2620 tests: 2489 pass, 41 fail, 87 cancelled (76 are files part A never reached; they ran in gap or B), 3 skipped |
| Full suite pass rate, files that ran | 97.95% (2489 of 2541) |
| Typecheck | pass (exit 0) |
| Lint / build | no such scripts at the root (npm "Missing script"). These are not passes, and the story's tech_stack should be corrected |
| AC coverage | 100%: 6 of 6 ACs have passing tests (3 full, 3 with low gaps) |
| Behaviour-spec scenarios with tests | 30 of 30 |
| Bugs filed (files only, because Multica was down) | 2 (H:0 M:1 L:1), both host setup from before this story |
| Transient failures, confirmed by re-run | 2 groups (3 tests) |
| Story issues / markNeedsRework | 0 / not emitted (story status unchanged) |
| Human escalations | 2 (bug-001, bug-002) |

**Recommendations**

1. **Host owner: bug-002.** Install node 24 or later outside home and temp, either as the system node or under /pantheon. Until then the 49 ui-sandbox entries fail on every run on this host.
2. **Host owner: bug-001.** Choose how to handle the `scratch/ms-playwright` link. Either the test compares canonical paths, or the link becomes a real folder again.
3. **Verify and ship gates.** Re-run the real-package test with `ARIADNE_DOSTAL_TOOLS_DIR` set (gap G4). The full suite skips it. Consider the 3 low test additions (G1 to G3) as a follow-up, not a blocker.
4. **Process.** Plan the full suite as split runs. Run serially on this host, it takes 3.5 to 4.2 hours (12739 s at fa9eedf; 15096 s for A, gap and B at HEAD), which is over the 2-hour background cap. Afterwards, run the posttest guards by hand (gap G5).

## Detailed Test Results

### Commands and exit codes

All runs are at 2f34087 unless noted, with TMPDIR=/pantheon/scratch/tmp through `scripts/env.sh`. The comment header of `results.yaml` has the full command lines.

| # | Run | Log | Result | Exit |
|---|-----|-----|--------|------|
| 1 | story tests, no pin | `logs/judge-nopin-2f34087.log` | 55 tests: 54 pass, 0 fail, 1 skipped | 0 |
| 2 | story tests, `ARIADNE_DOSTAL_TOOLS_DIR` at the e787555 checkout | `logs/judge-pin-2f34087.log` | 55 tests: 55 pass | 0 |
| 3 | `scripts/env.sh npm run typecheck` | `logs/typecheck-2f34087.log` | tsc --noEmit clean | 0 |
| 4 | `scripts/env.sh npm run lint` | `logs/lint.log` | Missing script "lint" | non-zero (no script) |
| 5 | `scripts/env.sh npm run build` | `logs/build.log` | Missing script "build" | non-zero (no script) |
| 6 | full suite, part A (`scripts/env.sh npm test`) | `logs/npm-test-final.log` | 1107 tests: 1027 pass, 3 fail, 76 cancelled, 1 skipped. Stopped by the 2-hour cap in org-guard.test.ts | none (stopped) |
| 7 | full suite, gap (12 files) | `logs/npm-test-final-gap.log` | 241 tests: 240 pass, 0 fail, 1 skipped | 0 |
| 8 | full suite, part B (67 files) | `logs/npm-test-final-b.log` | 1272 tests: 1222 pass, 38 fail, 11 cancelled, 1 skipped | 1 |
| 9 | re-run of test/queue.test.ts | `logs/queue-rerun.log` | 37 tests: 37 pass | 0 |
| 10 | re-run of test/host-rule.test.ts | `logs/host-rule-rerun.log` | 31 tests: 30 pass, 1 fail (the same test) | non-zero |
| 11 | earlier full run at fa9eedf | `logs/npm-test.log` | 2475 tests: 2423 pass, 38 fail, 11 cancelled, 3 skipped (the same ui-sandbox and host-rule pattern) | 1 |

The file lists for runs 7 and 8 were checked with `comm`. Every file that part A did not run (79 files) is in run 7 or run 8. The story's two test files ran inside part A and passed there too; the real-package test was skipped there because the env var was not set.

### Step 4b: scenario replay

`results.yaml` loads with the hive `loadResults` without error. It holds 111 items: 56 pass, 53 fail, 2 skipped. `replay_status` is **partial_pass**.

- All 53 failed items have `requirement_ref: FULL-SUITE`. No story test failed.
- The 2 skipped items are the lint and build gates, which have no scripts.

The full replay output is in `swarm-outputs.yaml` under `replay_summary`.

### Platform A: backend-node (story tests, run 2)

| Requirement | Tests | Status |
|-------------|-------|--------|
| AC-1 | 6 (plus the real-package test, counted under AC-6) | all PASS |
| AC-2 | 4 | all PASS |
| AC-3 | 1 | PASS |
| AC-4 | 1 | PASS |
| AC-5 | 1 | PASS |
| AC-6 | 1 (`real package at the pin`, 257 ms) | PASS. In run 1 it is skipped by design |
| REG-J1, regression tests from the first judge story | 7 | all PASS |
| DESC-cta-part: the CTA tool runs on each member's graph; results are mapped; the fallback note is kept | 4 | all PASS |
| DESC-cta-outcome: the outline's 8 rows as 10 cases, and judge exits 0 for each | 10 | all PASS |
| DESC-privacy: scrub, redaction, cuts, refusal, short private reasons | 10 | all PASS |
| DESC-primary: `--primary`, the threshold, the private 0600 temp file | 5 | all PASS |
| DESC-summary: the "Calls to action" section, the reason, the measures.json counts | 5 | all PASS |

`results.yaml` lists every test by name, with its duration.

### Step 4: coverage analysis

**Coverage: 100% (6 of 6 criteria have passing tests).** Three are fully covered: AC-1, AC-2 and AC-6. Three are partly covered: AC-3, AC-4 and AC-5 each have one strong test, with the edge variants listed as low gaps.

- **AC-1:** `pinned` is true, every motion option has a `catalogueKind`, and the cta part is checked. This is shown two ways: in the default suite with fakes, and against the real package at the pin. Edge cases (no catalogue entry, an older package, a checkout without the CTA script) and error cases (pin paths that are absolute, contain `..` or are missing) are covered.
- **AC-2:** an old tools-judge.json without cta or catalogueKind is accepted. A new file round-trips with its cta content asserted. The summary of an old file says the check was not run. A hand-edited cta part of the wrong shape is refused.
- **AC-3:** with no checkout, judge exits 0, all three parts are skipped with one shared reason, and the file is written.
- **AC-4:** the cta part is exactly `{skipped, --no-cta}`. The tool is not called. Compliance and motion equal a run without the flag.
- **AC-5:** ariadne check gives the same exit code after a judge run, and findings.json is byte for byte the same.
- **AC-6:** the named real-package test passes against the e787555 checkout.

**Gaps:**

- **[moderate] G4, AC-6:** the full suite never runs the real-package test. The only evidence is the separate pin run, so the verify and ship gates must re-run it with the env var set.
- **[low] G1, AC-3:** no test combines no checkout with `--no-cta`, so which reason the cta part shows is not asserted.
- **[low] G2, AC-4:** `--no-cta` is not tested on a checkout that has no CTA script.
- **[low] G3, AC-5:** there is one fixture, and its check exit code is not fixed. A non-zero check exit is not shown to stay the same.
- **[low] G5, cross-cutting:** npm's posttest guards (the /tmp spill check and the sandbox-HOME check) did not run at HEAD. Part A was stopped, the split runs called node --test directly, and npm skips posttest after a failing run. The story's own temp file is covered by a unit test.

**Cross-cutting checks.** All pass:

- J1 privacy rules: DESC-privacy and REG-J1.
- The regression tests from the first judge story.
- ariadne check unchanged: AC-5.
- summarize through a real CLI spawn.

The repo uses no test tags. Test names are the scenario titles, word for word.

### Step 5: bug tickets

There are 4 failure groups. Two are host-setup bugs filed as notes, and two are transient (load) failures that need no note.

| ID | Title | Severity | Routing | Note |
|----|-------|----------|---------|------|
| bug-001 | env.sh reports the Playwright browsers folder by its link target, and host-rule expects the link | low | escalated | `bugs/bug-001-host-rule-playwright-symlink.md` |
| bug-002 | ui-sandbox refuses to start because no node 24 is on the server PATH | medium | escalated | `bugs/bug-002-ui-sandbox-node24.md` |
| flake-001 | modes.test.ts: the AC1 crawl was not complete after 15 sessions on a loaded host; AC8 depends on its checkpoint | low | auto-routed | transient; no note |
| flake-002 | queue.test.ts stall test: the first cycle recorded a stall | low | auto-routed | transient; no note |

**Hypotheses:**

- **bug-001:** `_ariadne_canonical` in `scripts/env.sh:46-56` runs `realpath -m` on every default. Since 2026-12-25, `/pantheon/scratch/ms-playwright` has been a link to `/pantheon/scratch/cardea/browsers`, so the exported `PLAYWRIGHT_BROWSERS_PATH` is now the link's target. `test/host-rule.test.ts:254` still expects the literal default. Both files last changed on 2026-12-17, before the link was made.
- **bug-002:** `node_path()` in `scripts/ui-sandbox.sh:1183-1190` does not trust a node under the home folder, so it falls back to `/usr/bin:/bin`. The nvm node 24 that runs the tests lives under home. `/usr/bin/node` is v22.23.5 (nodejs-lts-jod), so the node 24 check at `scripts/ui-sandbox.sh:1852-1855` refuses with `no-node-on-path`.
- **flake-001:** each 4-second session explored only about one state on the loaded host, so 15 sessions were not enough. Load averages of 20 to 66 are logged in `logs/loadavg*.log`, and the worker reported about 80 at the time of the failure. In the gap run the same test passes in 45.8 s.
- **flake-002:** on the first cycle a stall was recorded (`{stalls: 1}`) where none was expected (`null`). This is a timing race under load. The file passes alone, 37 of 37.

### Step 6: routing decisions

- **Transient (retry), 2 groups:** flake-001 and flake-002. Each used 1 of its 2 allowed retries, and each passed on the retry.
- **Story issues (back to planning), 0:** markNeedsRework was not emitted, and the story status was not changed.
- **Human blockers (escalate), 2:** bug-001 and bug-002. Both were there before this story and come from host setup. They are filed as notes under `bugs/` because the Multica tracker was down.

### Step 8: promotion

`.pHive/test-baseline/ariadne/baseline-knowledge.md` was updated by adding to it. Nothing was replaced. The new entries are:

- a confirmed framework run
- the fake-checkout pattern
- one regression candidate
- the split-suite rule and the 2-hour cap
- the load-flaky tests
- the known host failures
- the posttest note

Nothing from a failing or transient test was promoted as a pattern. `results.yaml` was archived to `archive/results-20261230T151600-0600.yaml`.

### Artifacts

- Results: `.pHive/test-artifacts/motion-grading/judge-wiring/results.yaml`
- Step outputs (replay, coverage, triage, routing, promotion): `.pHive/test-artifacts/motion-grading/judge-wiring/swarm-outputs.yaml`
- Bug notes: `.pHive/test-artifacts/motion-grading/judge-wiring/bugs/`
- Logs: `.pHive/test-artifacts/motion-grading/judge-wiring/logs/`
- Screenshots: none (the story has no UI)
- Archive: `.pHive/test-artifacts/motion-grading/judge-wiring/archive/`
