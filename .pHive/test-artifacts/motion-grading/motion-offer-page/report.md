# Test session report: motion-offer-page (epic motion-grading)

plugin-hive test swarm, steps 4b (scenario replay), 4 (inspector), 7 (report) and 8 (promote). Local substrate: node:test
and Playwright web (chromium). There are no devices. Multica was down (hermes-multica MCP: connection closed), so the bug
and triage records are files only. No story or epic status was changed.

## Executive Summary

**Story:** motion-offer-page. `/motion/offer/<snapshot id>` (beta) in the review UI: each offered motion kind shows its
options with live demos in sandboxed frames served by a loopback demo host. People rate, pick and note per kind, and
save through `POST /api/motion/picks`, which spawns `ariadne motion picks --json -- <id>`. That writes `motion-picks.json`
(Q7) and, for "my default", `house-defaults.yaml`.
**Verdict:** PASS WITH ISSUES
**Date:** 2026-12-31T06:40:33-06:00. Branch `motion-offer-page` at `3527358`.

| Metric | Value |
|--------|-------|
| Tests executed (final code) | ui e2e 457, story node files and guards 153, full node suite 2728 (at the pre-fix code, see below) |
| Pass rate | ui e2e 457/457 (100%). Story node files 153/153 (100%). Full node suite 2676 of 2725 that ran pass (98.2%); all 49 misses are known host failures |
| AC coverage | 5/5 ACs have passing tests |
| Scenario coverage | 84 scenarios: 69 fully covered, 14 partial, 1 uncovered. 98.8% with a test, 82.1% fully covered |
| Story metric `motion.offer.page_saves` | **2 of 2** offered kinds saved (target: all offered kinds). Met |
| Bugs filed | 5 (H:0 M:3 L:2). The 3 medium ones (introduced) are fixed and verified; the 2 low ones are known host failures |
| Human escalations | 2 (bug-004, bug-005; host, do not block the story) |
| Auto-routed fixes | 3 (bug-001..003, fixed in 0e53d4b, de92d4b, 7571f09) |
| Flaky test found and fixed | `ui/e2e/motion-offer.spec.ts:437` (keyboard order), a page focus bug, fixed in 3527358, 280/280 on a repeat-10 run |

**Verdict logic.** Every test the story owns passes, and the full ui e2e passes 457/457. Coverage is above 80% and there is
no high-severity bug. It is not a plain PASS: 15 scenarios are partial or uncovered (none critical), and two known host
failures stay red in the node suite.

**Recommendations:**
1. Accept for review. The reviewer should check the security delta of D8 (the app's CSP gains `frame-src` for the demo
   origin only, now asserted in `ui/e2e/graph.spec.ts:669`) and the focus change in 3527358 (`jumpTo` in `OfferForm.tsx`).
2. Close the moderate gaps that need fixture rows, not product changes: a panel mean of 10 and three picked-elsewhere
   labels (scenario 11), a scroll option (68), a save with no pick keeping its ratings (43), and the unsaved-changes
   guards (44). Scenarios 17 and 70 need the judge's checkout in the e2e server's env, which `ui/playwright.config.ts`
   fixes today: a second webServer project or an env switch would open them.
3. Host owner: install node 24 or later outside home and temp (bug-005), and decide whether `/pantheon/scratch/ms-playwright`
   stays a symlink (bug-004). File both, and bug-001..003 as done, in Multica when it is back.

## Step 4b: scenario replay

`loadResults` (hive/lib/scenarios/load.mjs) rejects the worker's file:

```
Error [VALIDATION_ERROR]: step-04b scenario-replay loader failed — .pHive/test-artifacts/motion-grading/motion-offer-page/results.yaml: unrecognized field 'execution_results.worktree'
```

The worker wrote a richer, non-canonical envelope (commands, split parts, failure classes). The replay below reads the
same file directly, without changing it. A canonical rewrite would drop the per-part and per-failure detail, so it was not
done; the verdict section added in step 7 sits beside `execution_results`.

```
REPLAY — motion-offer-page @ 2026-12-31T03:27:23-06:00 .. 05:28:00-06:00 (code 0ee1726 = 5a6428f)
  platform: linux (dragon), node v24.18.1 (nvm), Playwright chromium-1259 headless shell
  device:   none (web + node)
  RESULTS:
    [pass] typecheck          18 s
    [skip] lint               no lint script (root or ui)
    [pass] ui-typecheck        5 s
    [pass] ui-build           13.6 s
    [fail] node-suite-full    stopped after ~100 min at file 67 of 143; files 1-66: 1276 tests, 1274 pass, 1 fail (host-rule), 1 skipped
    [fail] node-suite-split   files 67-143 in 4 parts: 1452 tests, 1397 pass, 42 fail, 11 cancelled, 2 skipped
    [fail] ui-e2e             457: 437 passed, 1 failed (graph.spec.ts:669), 19 did not run (serial followers)
  replay_status: partial_pass
  failed_test_ids: [test/ui-fold-guard.test.ts, test/ui-quality-manifest.test.ts, ui/e2e/graph.spec.ts:669,
                    test/host-rule.test.ts, test/ui-sandbox-build.test.ts, test/ui-sandbox-seed.test.ts,
                    test/ui-sandbox.test.ts, test/ui-sandbox-viewer-guide.test.ts]
```

### Re-runs after the fixes (code at 3527358)

| Command (all `cd <worktree> && TMPDIR=/pantheon/scratch/tmp ARIADNE_SANDBOX_HOME=/pantheon/scratch/ariadne/sandbox-home/<name> scripts/env.sh ...`) | Result | Log (scratch) |
|---|---|---|
| `npm --prefix ui run test:e2e -- e2e/motion-offer.spec.ts --repeat-each=10 --reporter=line` (after 3527358) | **280/280** passed, posttest ok | `e2e-offer-repeat10.log` |
| `npm --prefix ui run test:e2e` (the full ui e2e; the webServer rebuilt the app, BUILD_ID 06:20:43) | **457/457** passed (13.7 min), posttest `check-sandbox-home: .../offer-page is empty` | `e2e-full-2.log` |
| `node --import tsx --test --test-concurrency=1 test/ui-fold-guard.test.ts test/ui-quality-manifest.test.ts` | **60/60** pass, exit 0 | `node-two-files-final.log` |
| `node --import tsx --test --test-concurrency=1` on the 12 story files and guards (motion-demo-host, motion-picks-cli, ui-motion-picks, ui-motion-demo-host-guard, ui-ariadne-argv, motion-offer-page, ui-motion-guard, ui-source-guards, ui-network-surface-guard, ui-read-bridge, ui-fold-guard, ui-quality-manifest) | **153/153** pass, exit 0, 23.8 s; `motion.offer.page_saves = 2 of 2` | `node-story-final.log` |
| `npm run typecheck && npm --prefix ui run typecheck` | pass, exit 0 | `typecheck-final.log` |

Scratch logs live in `/pantheon/scratch/ariadne/motion-intake-1228/offer-page/test/`. The first full ui e2e is
`ui-e2e.log` (there is no `e2e-full.log`); excerpts are in `.pHive/test-artifacts/motion-grading/motion-offer-page/logs/`.

**Full node suite, final count.** The full suite was not re-run after the fixes. The fix commits touch only
`ui/app/motion/offer/OfferForm.tsx`, `test/ui-quality-manifest.test.ts`, `ui/e2e/graph.spec.ts` and
`ui/e2e/motion-offer.spec.ts`. Every node file that reads `OfferForm.tsx` or the manifest is among the 153 re-run above
and passes. So the suite stands at 143 files, 2728 tests: 2676 pass, 38 fail and 11 cancelled (all known host), 3 skipped
(gated by design). That is the step-3 count (2671 pass, 43 fail) with the 5 introduced failures moved to pass.

## Step 4: coverage (inspector)

The spec is `.pHive/epics/motion-grading/specs/motion-offer-page.feature` (revised 5a6428f, 84 scenarios, each tagged
`@ac1`..`@ac5`). The scenario-by-scenario map, with test names and line numbers, is `ac-map.md` in this folder; its
scenario order and titles match the revised feature one for one. The spec drift `ac-map.md` listed (theme query, `[::1]`,
"Pick" and "Clear pick", 409, private sandbox, `moving` and `hasPlay`) is resolved in 5a6428f.

| AC | Criterion (story) | Scenarios | Covered | Newly covered | Partial | Uncovered | Main tests | Final result |
|---|---|---|---|---|---|---|---|---|
| AC1 | Each offered kind shows its options with live demos in the sandboxed frame; the page passes `test/ui-motion-guard.test.ts` | 46 | 19 | 19 | 8 | 0 | `ui/e2e/motion-offer.spec.ts`, `ui/e2e/motion-offer-ac.spec.ts` (AC1), `test/motion-demo-host.test.ts`, `test/ui-motion-demo-host-guard.test.ts`, the four named guards, `test/ui-fold-guard.test.ts`, `ui/e2e/graph.spec.ts:669` (CSP) | PASS |
| AC2 | Ratings, a pick and a note per kind are saved to `motion-picks.json` with history and outsideBudget | 18 | 9 | 5 | 4 | 0 | `test/motion-picks-cli.test.ts`, `test/ui-motion-picks.test.ts`, `test/ui-ariadne-argv.test.ts`, `test/motion-offer-page.test.ts` (metric), e2e save, radio group and Pick tests | PASS |
| AC3 | "my default" names the pick in `house-defaults.yaml` | 9 | 7 | 2 | 0 | 0 | `test/motion-picks-cli.test.ts` (PC:352..443), `motion-offer-ac.spec.ts` AC3 and the 409 test | PASS |
| AC4 | A POST from another origin or without the token is refused like the existing routes | 5 | 1 | 4 | 0 | 0 | `motion-offer.spec.ts:318`, `motion-offer-ac.spec.ts` AC4 (proxy refusals, frame cannot write, 413, other methods), `test/ui-motion-picks.test.ts` | PASS |
| AC5 | Under reduced motion a demo shows its end state and says so | 6 | 2 | 1 | 2 | 1 | `motion-offer.spec.ts:340, 360`, `motion-offer-ac.spec.ts` AC5, `test/motion-demo-host.test.ts:267` | PASS (with gaps) |
| **Total** | | **84** | **38** | **31** | **14** | **1** | | **5/5** |

By type: every AC has happy-path tests; AC1, AC2, AC3 and AC5 have edge cases; AC1 to AC4 have error states (refusals,
404, 409, 413, hostile strings).

### Gaps (from ac-map.md, after the fixes)

No gap is critical: every AC has passing tests, and no test id is hidden from rendering.

| # | Scenario | AC | Severity | What is open | Recommendation |
|---|---|---|---|---|---|
| 3 | The demo frame loads, then reports its state | AC1 | low | The literal "Loading demo…" text | Assert the text while `data-demo-status=loading` |
| 11 | The panel mean never preselects | AC1 | moderate | No fixture option with panelMean 10 or three picked-elsewhere labels | Add both rows to `make-motion-offer.ts`; assert nothing is pressed |
| 17 | A private demo frame appears only with the judge's checkout | AC1 | moderate | Checkout present is node-only (DH:308, DH:365) | An e2e server variant with the checkout env |
| 19 | No offer yet | AC1 | low | "Copy command", no frame or rating, nothing spawned | Add to E:548 |
| 20 | The pinned catalogue was never fetched | AC1 | moderate | "Fetches nothing, never runs the fetch script" | Assert no spawn and no outbound request in E:575 |
| 74 | Keyboard reaches every control in a sensible order | AC1 | moderate | Full order, no frame focus on load, picture not a tab stop | Extend E:440 (now stable after 3527358) |
| 80 | The page and its frames follow the colour scheme | AC1 | low | No white flash at first paint; the visual-QA screenshot | Visual QA pass |
| 81 | Changing the colour scheme live updates the frames | AC1 | moderate | emulateMedia does not reach an open cross-origin frame; frame.js's listener has no unit test (E:531's comment is wrong) | A unit test of frame.js's `prefers-color-scheme` listener |
| 42 | An out-of-budget pick says so | AC2 | low | The rule words "longer than 320 ms" | Assert the words |
| 43 | One pick per kind, and a kind may have none | AC2 | moderate | A save with no pick keeps that kind's ratings | Clear pick, save, read the body |
| 44 | Unsaved changes are shown and guarded | AC2 | moderate | Jump list and phone bar mirrors, "Saved at" hidden, beforeunload and in-app link guard | e2e with `page.on('dialog')` |
| 48 | The picks file is written atomically and privately | AC2 | low | "Checked with parseMotionPicks before rename" is not observable | Unit test with an injected writer, or accept |
| 68 | Under the OS reduced-motion setting each demo shows its end state | AC5 | moderate | The scroll-option row: no scroll option in the fixture catalogue | Add a scroll option to the fixture |
| 69 | A forced end state applies the hover and focus rules | AC5 | moderate | Computed style equal to hovered or focused | Compare computed styles in the frame |
| 70 | A private demo under reduced motion shows its resting state | AC5 | moderate (uncovered) | Needs the judge's checkout in the e2e env, as 17 | Same server variant as 17 |
| — | ui-quality view manifest | cross-cutting | low | The offer route is a named pending route (de92d4b), like Quality and Sets, so the ui-quality gate does not grade it yet | Add a `motion-offer` view entry with the next manifest and seed version |

### Cross-cutting

- Guards named by the spec (`ui-motion-guard`, `ui-source-guards`, `ui-network-surface-guard`, `ui-read-bridge`), the demo
  host guard and the fold guard: all pass at 3527358 (153/153).
- Regression areas: the graph page CSP (`graph.spec.ts:669`, now exact with `frame-src` and its 19 serial followers run),
  the ui-quality route walk (57/57), and the whole ui e2e (457/457).
- Tags: test names are the scenario titles; the new tests carry `AC<n>` and `@edge`, `@security`, `@a11y`, `@theme`.

## Step 5 and 6: bugs and routing (from bugs.yaml and triage.yaml)

| Bug | Title | Severity | Origin | Routing | State now |
|---|---|---|---|---|---|
| bug-001 | OfferForm.tsx called requestAnimationFrame outside LogoFold.tsx | medium | introduced | auto-routed (story_issue) | Fixed 0e53d4b (zero timeout), then 3527358 (synchronous `jumpTo`). `ui-fold-guard` 3/3 |
| bug-002 | New offer route had no view-manifest entry | medium | introduced | auto-routed (story_issue) | Fixed de92d4b (option b: a named pending route). `ui-quality-manifest` 57/57 |
| bug-003 | graph.spec exact CSP lacked D8's frame-src | medium | introduced | auto-routed (story_issue) | Fixed 7571f09 (test follows D8; header unchanged). Full e2e 457/457 |
| bug-004 | host-rule: PLAYWRIGHT_BROWSERS_PATH through the ms-playwright symlink | low | known host | escalated (human_blocker) | Open, does not block |
| bug-005 | ui-sandbox: no node 24 on /usr/bin | low | known host | escalated (human_blocker) | Open, does not block |

Routing: transient 0, story issues 3 (resolved), human blockers 2. `markNeedsRework` was not sent (Multica down) and is no
longer needed, since bug-001..003 are fixed.

The flaky `motion-offer.spec.ts:437` ("every control is reached by keyboard ...") was not a bugs.yaml entry. Chromium defers
its own fragment focus until the page has loaded (the demo frames load late), so focus jumped back to a heading while the
test was tabbing on. 3527358 focuses the target at once and records the hash with `pushState`, and the spec waits for the
form's `data-ready` (hydrated) marker. Repeat-10: 280/280.

## Known host failures (not story bugs)

- `test/host-rule.test.ts` "env.sh exports the defaults under the root ...": `/pantheon/scratch/ms-playwright` is a
  symlink to `/pantheon/scratch/cardea/browsers`; env.sh exports the canonical path. 1 fail.
- `test/ui-sandbox*.test.ts` (4 files): `ui-sandbox.sh: refused [no-node-on-path]`, system node is v22. 37 fail, 11 cancelled.
- The older `posttest:e2e` failure (stale `.local`/`.config` in the shared sandbox home) does not apply with a per-run
  `ARIADNE_SANDBOX_HOME`: the final runs' posttest passes.

## Story metric

`motion.offer.page_saves` ("kinds saved on the lab"): **2 of 2** offered kinds, target "all offered kinds", met. Source:
`test/motion-offer-page.test.ts` ("AC2 (metric motion.offer.page_saves): a save from the offer page holds a pick for every
offered kind"), which parses the route body, calls the real CLI on stdin and reads back `motion-picks.json`. Same value in
the full suite (`npm-test.log`), `node-metric.log` and at 3527358 (`node-story-final.log`).

## Step 8: promotion

See `.pHive/test-baseline/ariadne/baseline-knowledge.md`, section "motion-offer-page promotion (2026-12-31)".

```yaml
promotion_summary:
  story_id: motion-offer-page
  promoted_at: "2026-12-31T06:40:33-06:00"
  baseline_path: .pHive/test-baseline/ariadne/baseline-knowledge.md
  promoted:
    frameworks:
      - { name: "node:test (tsx)", config_path: package.json, tests_passed: 153 }    # story files and guards at 3527358
      - { name: Playwright ui e2e, config_path: ui/playwright.config.ts, tests_passed: 457 }   # full ui e2e at 3527358
    patterns:
      - { name: "per-run ARIADNE_SANDBOX_HOME keeps posttest:e2e green", source_test: ui-e2e (full), source_story: motion-offer-page }
      - { name: "a new ui/app route needs a view entry or a named pending route", source_test: test/ui-quality-manifest.test.ts, source_story: motion-offer-page }
      - { name: "no requestAnimationFrame in ui/app or ui/lib outside LogoFold.tsx", source_test: test/ui-fold-guard.test.ts, source_story: motion-offer-page }
      - { name: "exact-CSP e2e assertions name every directive, frame-src included", source_test: "ui/e2e/graph.spec.ts:669", source_story: motion-offer-page }
      - { name: "wait for a hydration marker before keyboard input; focus jump targets synchronously", source_test: "ui/e2e/motion-offer.spec.ts:440", source_story: motion-offer-page }
      - { name: "parallel split of the node suite by prior per-file durations", source_test: node-suite-split, source_story: motion-offer-page }
    regression_candidates:
      - { test_id: "motion-offer.spec.ts:440", description: "every control is reached by keyboard: jump list, Pick, ratings, note, default and Save", script_path: ui/e2e/motion-offer.spec.ts }
      - { test_id: "graph.spec.ts:669", description: "the graph page's CSP is ui-scaffold-guards' policy plus worker-src 'self' and the demo host's frame-src only", script_path: ui/e2e/graph.spec.ts }
  skipped:
    - { item: "host-rule and ui-sandbox* expectations", reason: failing (known host) }
    - { item: "the 3 gated skipped node tests", reason: skipped, unverified here }
    - { item: "frame.js live colour-scheme listener as a pattern", reason: no test exists (gap 81) }
  artifacts_archived:
    archive_path: git history
    files_archived: 0   # the step-3 snapshot of results.yaml is commit f731ca7; no archive copy was added (commit scope)
```

## Artifacts

- Results: `.pHive/test-artifacts/motion-grading/motion-offer-page/results.yaml` (step 3 plus `final_verdict`)
- Coverage map: `.pHive/test-artifacts/motion-grading/motion-offer-page/ac-map.md`
- Scout: `.pHive/test-artifacts/motion-grading/motion-offer-page/scout.yaml`
- Bugs and routing: `.pHive/test-artifacts/motion-grading/motion-offer-page/bugs.yaml`, `triage.yaml`
- Log excerpts: `.pHive/test-artifacts/motion-grading/motion-offer-page/logs/`
- Screenshots: none (no failure carried a screenshot)
- Full logs: `/pantheon/scratch/ariadne/motion-intake-1228/offer-page/test/`
