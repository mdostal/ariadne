# Vertical Plan: ui-quality-passes

> **Note, 2026-12-01.** The structured outline (rev 2, `structured-outline.md`) is the source of truth; where this plan differs, the outline wins. The plan now has 63 stories written up front plus 14 placeholder fix stories. Since this plan was written, `sandbox-build-seed` was split in two (`sandbox-build-by-sha` and `sandbox-seed-freeze`), and `sandbox-self-crawl` and `visual-qa-mobile` were added. The body below is unchanged.

**Epic:** ui-quality-passes · **Branch:** `feat/ui-quality-passes` · **Base:** commit `7567073` on `lane/merge-main`
**Inputs:** horizontal-plan.md (layers L1 to L12), design-discussion.md rev 2, research-brief.md, grill-record.md round 1, `planner-decisions.md`, the architect's and ui-designer's reviews, and the planner's confirmation of the writer's seven defaults (18 views; what "confirmed" means; the unscored-cell numbers; the grade-change rule; the states-table budget; the contrast stage informs only; the viewer and guide go to the same repository's `main`).

"Pass", "gate", "result", "view", "device size", "page state", "look" and "cell" keep the single meanings the design discussion gives them. This plan adds five delivery words:

| Word | Meaning here |
|---|---|
| lane | One worktree and one agent, working one story at a time |
| track | Stories that share one resource and so run one after another |
| wave | The stories of a step that become ready together |
| suite slot | Permission to run the full browser suite. A small fixed number exist |
| checkpoint | A point where the plan reads a measurement and may change course. It is not a gate |

**For Phase C.** Each story's `depends_on` below is complete. Do not add a blanket "depends on the previous step" edge: Steps 2, 3, 4 and 5 run side by side on purpose, and the mobile addendum must hold back only the mobile fix stories.

Story size: **low** is under half a day for one agent with review and no unknown; **medium** is half a day to a day, or one unknown; **high** is one to two days, or an unknown that can change the story's shape.

The parallel column uses Hive's three rationales. `‖ bounded-slice` names the files the story owns. `‖ read-only` writes only reports under `.pHive/` or images in scratch. `‖ variation` is one of several sibling stories built from one template. "serial" gives the reason.

---

## 1. Slicing Strategy

```
STRATEGY:
  Total horizontal items: about 140 across 12 layers and two repositories
  Planned steps: 10, with two specialist phases and two checkpoints
  Stories: 74. 60 are written up front. 14 are placeholders that two intake stories fill
           (8 in fix round 1, 6 in fix round 2)
  First step goal: one view, the home view, is served by a fail-closed sandbox and scored by
                   the `desktop-operator` persona through a prototype judge on the SimMan
                   integration branch. First live SimMan run on Linux; first cost figure.
  First grade of the whole UI: end of Step 3. It needs SimMan PRs 1 to 5 only.
  Final step goal: the before-and-after scorecard for all 18 views, the SimMan PRs open in
                   stacked order at a pinned SHA, and Ariadne's own complexity values beside
                   the grade as a stretch.
  Longest dependency chain: 21 stories (20 without the stretch story)
  Widest moment: fix round 1, wave 1. Nine named stories side by side, and up to 17 if
                 every placeholder is given files nobody else owns.
```

Why the map is cut this way:

- **Proof before breadth.** Step 1 crosses every layer the grade needs (sandbox, SimMan, scenario, judge, key) for one view. The seven unknowns in the design discussion's scale assessment are either settled here or have a named later story.
- **Capture is separated from judging, and so the two are separate steps.** Step 2 stores images of every view. Step 3 judges them. The mobile addendum and visual QA need only the images, so they start after Step 2 and do not wait for a grade.
- **The first grade is narrow on purpose.** It covers all 18 views with two personas (`desktop-operator`, `phone-check-in`) and the five criteria that can be judged from one stored image. That needs the provider fix, read-only, the report file and the stored-image judge (PRs 1 to 5), and neither the look step nor the persona mechanism (PRs 6 and 7). It opens fix round 1.
- **The full-width grade arrives at the re-grade.** The sandbox keeps each build in an immutable directory keyed by SHA, and the seed is frozen. The unfixed UI can therefore be re-served at any time. Step 7 captures it at full width (scroll stops, all five personas, the dark sweep, the zoom stand-in, act runs) and judges it beside the round-1 build in one session. This is a change from design section 3.9, which put the full rubric and roster before the baseline; see "Changes" below.
- **Deterministic work never waits for a model.** Step 4 (checks, budgets, reports) depends on Step 1 and on three Step 2 stories. It needs no key.
- **Two repositories are two tracks.** SimMan stories run beside every Ariadne story. Inside SimMan the seven PRs are one serial track, because the architect stacked them: PRs 2, 3 and 4 all edit `runFlow`, its report object and the flag table in `cli/run.mjs`.
- **Fixes are cut by file ownership, not by pass.** Fix round 1 moves shared rules first, then runs one story per view.

Estimated elapsed time is five to eight working days of agent time, most of it in Steps 2, 3 and 6. This is unmeasured; Step 1 records the first real durations.

### Specialist phases and checkpoints

| Id | What | When | Scope |
|---|---|---|---|
| P0 | `security:plan-audit` (pre-exec, moderate; raised by the architect) | Before Step 1 | The report as a key-leak path; the key reaching only the judging process; fail-closed sandbox start; screenshot text as untrusted input; what a public SimMan PR may show; the provider's data terms |
| C1 | Checkpoint after `proof-grade-home` | End of Step 1 | Does Portunus resolve a vision key without a prompt? Does a provider answer from this host with structured output? What does one judged image cost? If either of the first two is "no", the judging track pauses and reports. Steps 4 and 5 and every deterministic fix carry on |
| C2 | Checkpoint after `calibration-run` | Step 3 | Is any candidate judge usable (seeded defects caught, few false alarms)? Does the projected spend fit under USD 100? Records the chosen judge and the unscored-cell and grade-change numbers |
| — | `ui:major` (pre-exec, major; raised by the ui-designer) | Step 5 | Carried as the `mobile-addendum` story, because Hive 2.16.0 logs this trigger and skips it |
| — | `security:impl-audit` (append, moderate; raised here by the TPM, not yet in cycle state) | Rides on seven stories | A security reviewer beside `sandbox-start-fail-closed`, `proof-grade-home`, `simman-pr2-read-only`, `simman-pr3-report-evidence`, `simman-pr5-judge-stored-image` and both intake stories. These carry the controls P0 will ask for, and three of them put code in a public repository that publishes to npm |
| P-post | `performance:audit` (post-exec, moderate; raised by the architect) | After Step 10 | An independent re-measurement of t-049, t-047, t-048 and t-038 on the final tree. It only reads, so it may start as soon as fix round 2 closes |

### Rules for running side by side

1. **Other repository.** A SimMan story never conflicts with an Ariadne story. Its only Ariadne file is `scenarios/ui-quality/simman.pin`, which the SimMan track writes in order.
2. **New files first.** Instruments go in new folders (`ui/e2e/mobile/`, `ui/e2e/keyboard/`, `ui/e2e/a11y-tree/`, `ui/e2e/perf/`, `scripts/perf/`, `scripts/ui-quality/`). The design discussion puts keyboard assertions "in the seven specs that lack them"; this plan puts them in new files beside those specs, so that no instrument story edits a spec a fix story will also edit.
3. **One file per view in the manifest** (`scenarios/ui-quality/views/<view>.yaml`), and one known-failure file per check family and view (`ui/e2e/known-failures/<family>/<view>.json`). A check story writes only its own family's folder. A view story touches only files named for its view.
4. **One writer for the shell.** `ui/app/globals.css`, `ui/app/layout.tsx` and the shared components belong to the shell track: `mobile-foundation`, then `a11y-motion-forced-colors`, then `polish-non-motion`. A view story that needs a shared rule asks for it in its report; it does not edit the shell.
5. **A view story owns its page, its own components, its stylesheet and its desktop spec.** The table in Step 6 lists them.
6. **A known failure is recorded, not hidden.** A check that fails on today's UI lands with a known-failure file naming the fix story. The run fails if the check holds while the file still exists, so the files cannot go stale. The fix story deletes the file. This keeps the suite usable after every step.
7. **After each wave merges**, one full browser-suite run and one `npm test` run on the epic branch tip must hold before the next wave is dispatched.

### Shared resources that force serial work

| Resource | Why it is shared | How the plan handles it |
|---|---|---|
| Browser-suite ports 3301 to 3303 and the suite root (`ui/e2e/env.ts:8-14`) | Fixed; `ui/playwright.config.ts` deletes the root on load | `e2e-per-lane-ports` in Step 1 makes both come from the environment. Until it lands, one full-suite run at a time on the host |
| Host CPU | Load average was 24 to 31 during the architect's review and 49.8 on 32 cores when this plan was written | Suite slots: three to start with, reset by `epic-base-and-timing` from the measured duration. A lane takes a slot only for its full run; it runs its own specs freely |
| `ui/app/globals.css`, `ui/app/layout.tsx`, shared components | Every pass wants to edit them | Shell track, one writer (rule 4) |
| `states-table.css` (four views), `flows.css` (two views) | Imported across views | `mobile-foundation` moves the rules used by more than one view into the shell stylesheet, and changes no page file. Each view story then owns its stylesheet |
| `ScreenshotOverlay.*`, `flows.css`, `ui/e2e/flows.spec.ts` | Flow detail shares them with state detail and the flows table | `mobile-flow-detail` depends on both |
| `AppGraph.tsx`; `snapshots/[id]/states/page.tsx`; the state detail page | A performance or drift fix and a mobile fix both edit each | The earlier story is a dependency of the later: t-047 before the graph's phone layout, t-049 before the states table's, the Measure button before state detail's |
| `ui/app/components/ScreenshotThumb.tsx` | Lazy loading (check 6) and t-038 | Owned by `perf-screenshot-route` |
| `ui/playwright.config.ts`, `ui/e2e/helpers.ts` | Ports, then the new projects and axe tags | `e2e-per-lane-ports`, then `mobile-projects-harness` |
| `scripts/ui-sandbox.sh` | Three stories extend it | Sandbox track, in order |
| The SimMan integration branch | Stacked PRs | SimMan track, in order |
| The vision key | Unknown rate limits; one spend ceiling | Judging track: one judging session at a time, with a spend ledger in `/pantheon/scratch/ariadne/ui-quality/` checked before each session |
| Guard file lists (`test/ui-states-columns.test.ts:94` and two more) | Every new `ui/` file would mean an edit | `hive-wiring-and-guards` makes the guards walk the tree |
| `.pHive/design/ariadne-ui-g1/brief.md` | Four edits, one sign-off | Only `mobile-addendum` edits it |
| `.pHive/triage/queue.yaml` | Many stories find leftovers | Only the two intake stories and `final-grade-scorecard` write it; other stories list leftovers in their reports |

### Changes to the writer's story count

The writer counted 48 to 50 stories before fix-round stories. This plan has 60, and budgets 14 placeholders.

| Change | Count | Why |
|---|---|---|
| The SimMan prototype judge is split from the proof run | +1 | It starts beside the sandbox story instead of after it |
| Sandbox becomes three stories; per-lane ports and the worst-case fixture become their own | +3 | Per-lane ports unlock every later lane, so they land in Step 1. Viewer and guide serving has unverified flags and must not hold back the route views |
| Calibration is split into the set and the run | +1 | The set is built while the SimMan track is busy |
| The scorecard builder and the full-width baseline capture are their own stories | +2 | The builder is written against the proof's report. The full-width capture is the first real use of the look step and personas, and it runs beside fix round 1 |
| The "clean" checks are three stories, not two | +1 | The two time-based checks (5 and 6) are kept apart from the geometry checks |
| The performance baseline is split into restoring the scripts and measuring | +1 | Restoring is light and early; measuring is heavy |
| Drift fixes are two named stories | +2 | The Measure button must precede state detail's phone layout; skeletons must follow the view stories |
| Guard coverage joins the Hive wiring story | 0 | One small story |
| Design review and polish audit are one story | −1 | The second needs the first's output and both only read |

---

## 2. Vertical Slice Plan

## Phase P0: `security:plan-audit` (pre-exec)

Runs before Step 1. Its findings become acceptance criteria on the stories named in the table above. `epic-base-and-timing` has no security surface and may start during the audit if the orchestrator wants a head start.

---

## Step 1: Proof. One view graded end to end

WHAT WORKS AFTER THIS STEP:
  `scripts/ui-sandbox.sh start` serves the UI on fixture data from a port between 3310 and 3399
  and refuses to start on anything but the stub CLI and an instance-local home. A hand-written
  scenario opens the home view there, and `simman judge` at a pinned SHA returns scores and
  findings for it as `desktop-operator`. Two browser-suite runs can run side by side.

LAYERS TOUCHED:
  L3:  `scripts/ui-sandbox.sh` (new) with a minimal `build`, a fail-closed `start`, and `stop`
       by process group; `ui/e2e/env.ts`, `ui/playwright.config.ts` and `ui/e2e/global-setup.ts`
       take ports and root from the environment (closes t-015; covers the port check of t-014)
  L1:  prototype `engine/judge.mjs` on a new integration branch in `firefly-events/simman`,
       with unit tests on fakes
  L2:  a `judge` command entry; a detached worktree under `/pantheon/code/worktrees/simman/`
  L4:  `scenarios/ui-quality/simman.pin`; one scenario; a draft of the judge report shape
  L12: the epic branch brought onto `7567073`; `src/` citations re-pinned

NOT YET:
  - the seed, the manifest, any view but home, any device size but 1440x900
  - read-only, the report file, usage figures from the adapters (the prototype logs its own)
  - any check, any fix

VERIFIED BY:
  - `scripts/env.sh npm test`: `start` refuses a non-stub `ARIADNE_BIN` and a home outside the
    instance directory; after `start` and `stop` the real `ARIADNE_HOME` is unchanged and no
    process of the instance's group is left
  - Two full browser-suite runs on different ports and roots, side by side, both hold. The
    duration of one run and the host load are recorded
  - SimMan `npm test` holds on the integration branch
  - Live: one judged image of the home view, with a score per applicable criterion, findings
    that each name a region, and token counts. The key came from Portunus with no prompt, and
    the sandbox server's environment does not contain it
  - Recorded in `/pantheon/scratch/ariadne/ui-quality/proof/`: seconds and tokens per call, cost
    per judged image, which provider settings were accepted

COMMIT REPRESENTS: A fail-closed sandbox, per-lane suite ports, and the first SimMan grade of one Ariadne view

STORIES:

| id | title | size | depends_on | parallel |
|---|---|---|---|---|
| `epic-base-and-timing` | Bring the epic branch onto `7567073`, re-pin `src/` citations, record one full browser-suite run and the host load, set the number of suite slots | low | [] | serial: every lane branches from it, and its timing run uses the fixed ports |
| `simman-branch-proto-judge` | Create the SimMan integration branch and worktree; prototype judge of a stored image with unit tests on fakes | medium | [] | ‖ bounded-slice: SimMan only. `engine/judge.mjs` (new), `engine/__tests__/judge.test.mjs` (new), one entry in `cli/run.mjs` |
| `sandbox-start-fail-closed` | `ui-sandbox.sh` with `start` (fail closed, locked port, state file), `stop` and a minimal `build`; guard tests | medium | [epic-base-and-timing] | ‖ bounded-slice: `scripts/ui-sandbox.sh` (new), `test/ui-sandbox.test.ts` (new) |
| `e2e-per-lane-ports` | The browser suite takes its ports and root from the environment; suite slots | medium | [epic-base-and-timing] | ‖ bounded-slice: `ui/e2e/env.ts`, `ui/playwright.config.ts`, `ui/e2e/global-setup.ts` |
| `proof-grade-home` | `desktop-operator` scores the home view against the sandbox; key resolution, provider settings and cost per call recorded; the pin file | medium | [simman-branch-proto-judge, sandbox-start-fail-closed] | serial: first use of the vision key; checkpoint C1 reads its output |

`e2e-per-lane-ports` is not part of the proof. It rides in Step 1 because every later lane needs it.

**Checkpoint C1** follows. See the table in section 1.

---

## Step 2: Capture. Every view stored as images from a seeded sandbox

BUILDS ON: Step 1
WHAT WORKS AFTER THIS STEP:
  `ui-sandbox.sh build` and `seed` give an immutable build and a frozen seed: every fixture
  generator, a larger crawl of the fixture app in three viewports, and the worst-case fixture.
  One manifest lists the 18 views. A read-only SimMan run, generated from the manifest, stores
  one full-page image and one report file per view, page state and device size for the 15
  route views at 1440x900, 390x844 touch, 768x1024 touch and 720 wide with a mouse. The chart
  viewer and the guide client are served and captured the same way.

LAYERS TOUCHED:
  L3:  `build` keyed by SHA; `seed` with frozen ids; `ui/e2e/fixtures/make-worst-case-set.ts`
       (new); the chart site from the real `ariadne chart`, served over HTTP; `ariadne guide
       serve` with the fixture app as host page
  L4:  `scenarios/ui-quality/views/` (18 files), a loader and schema test; the capture runner
       in `scripts/ui-quality/`
  L1:  the method-aware block rule; evidence per step
  L2:  PR 1 (provider fix), PR 2 (`--read-only`), PR 3 (`--report` with the allowlist and the
       canary-key test)

NOT YET:
  - any score; scroll stops; act runs; the dark sweep and the zoom stand-in
  - any check at phone or tablet size (Step 4)

VERIFIED BY:
  - `seed` twice gives the same ids. Two `start` calls give two instances on different ports
    with the same data. `stop` leaves no stub worker
  - Manifest test: 18 entries, and a walk of `ui/app/**/page.tsx` fails on a route with no entry
  - SimMan unit tests, including a canary key that must not appear in the report file
  - SimMan smoke run against the sandbox: with `--read-only`, a scenario that presses Cancel
    shows the POST blocked in the report while job polling continues
  - Capture count equals the manifest's count of view, page state and device size; each image
    has a report naming the SimMan SHA; console errors and failed requests are in the evidence
  - Vision calls spent by the capture are recorded (see the note below)

COMMIT REPRESENTS: A frozen seed, a manifest of 18 views, and a read-only capture of every view at four sizes

STORIES:

| id | title | size | depends_on | parallel |
|---|---|---|---|---|
| `simman-pr1-provider-fix` | Default model per provider, provider-aware `doctor`, output tokens raised, temperature and thinking configurable | medium | [proof-grade-home] | ‖ bounded-slice: SimMan. `cli/config.mjs`, `cli/doctor.mjs`, `engine/providers.mjs`, `docs/providers.md` |
| `simman-pr2-read-only` | Method-aware block rule and `--read-only`; `replayCommand` emits it | medium | [simman-pr1-provider-fix] | ‖ bounded-slice: SimMan. `engine/browser-context.mjs`, `cli/config.mjs`, `cli/run.mjs`, `cli/synthesize.mjs` |
| `simman-pr3-report-evidence` | `--report <file>`, evidence per step, field allowlist, canary-key test, query redaction | medium | [simman-pr2-read-only] | ‖ bounded-slice: SimMan. `engine/flow-runner.mjs`, `cli/run.mjs`, `cli/report.mjs` |
| `sandbox-build-seed` | `build` keyed by SHA; `seed` with every generator and the larger fixture crawl, frozen | high | [sandbox-start-fail-closed] | ‖ bounded-slice: `scripts/ui-sandbox.sh`, `ui/e2e/fixtures/make-sandbox-seed.ts` (new). Sandbox track |
| `seed-worst-case-fixture` | A fixture with a 120-character route, five members, seven groups, missing screenshots and each empty state | medium | [epic-base-and-timing] | ‖ bounded-slice: `ui/e2e/fixtures/make-worst-case-set.ts` and `worst-case-set.ts` (new) |
| `view-manifest` | 18 view entries, one file each, with a loader and a schema test | medium | [epic-base-and-timing] | ‖ bounded-slice: `scenarios/ui-quality/views/` (new), `scripts/ui-quality/manifest.ts` (new), `test/ui-quality-manifest.test.ts` (new) |
| `capture-route-views` | Scenario generator and capture runner; the 15 route views captured at four sizes, read-only. **This is the phone and tablet capture story** | medium | [simman-pr3-report-evidence, sandbox-build-seed, seed-worst-case-fixture, view-manifest] | ‖ bounded-slice: `scripts/ui-quality/capture.ts` (new) |
| `sandbox-viewer-guide` | Serve the chart site and the guide server from the seed; capture their three views | medium | [sandbox-build-seed, capture-route-views] | ‖ bounded-slice: `scripts/ui-sandbox.sh`. Sandbox track |

The SimMan track (PRs 1 to 3) and the Ariadne stories of this step run side by side. Inside the step, `sandbox-build-seed`, `seed-worst-case-fixture` and `view-manifest` run side by side.

**A cost the design discussion's call count leaves out.** `simman run` will not start without a key (`cli/run.mjs`, near `:118`), and every native step except `capture` makes one vision call (`engine/flow-runner.mjs:614-625`). A capture of `goto` plus `capture` therefore spends about one call per image, roughly 270 per build at full width, on top of the judging calls. `capture-route-views` records the real figure. If checkpoint C1 found no unattended key, this story takes the same images with a Playwright script driven by the manifest, marks them "not captured by SimMan", and the addendum and visual QA proceed.

---

## Step 3: First grade. All 18 views scored, narrow

BUILDS ON: Step 2
WHAT WORKS AFTER THIS STEP:
  `simman judge <image> --rubric --persona` at the pinned SHA scores a stored image as strict
  JSON, five asks per image, and fails to "unscored". A calibration set of about 20 images has
  ranked the candidate models and chosen one. The first scorecard is committed: all 18 views,
  as `desktop-operator` and `phone-check-in`, on findability, hierarchy and density,
  cleanliness, readability and (phone only) touch comfort, each cell a median with its range.

LAYERS TOUCHED:
  L1:  the adapters' return shape (text, usage, model version); `engine/judge.mjs` hardened:
       structured output, retries, hashes
  L2:  PR 4 (the `judge` role), PR 5 (`simman judge`)
  L4:  `rubric.yaml` with the seven anchors and the fixed applicability table for two personas;
       two persona files; the calibration set and its expected results; judge settings; the
       scorecard builder; `docs/ui-quality/scorecard-baseline.md`

NOT YET:
  - clarity, and feedback and recovery (they need the first-visit persona and act runs)
  - `tablet-reviewer`, `first-visit-reviewer`, `low-vision`, the dark sweep, scroll stops
  - any fix

VERIFIED BY:
  - SimMan unit tests: a reply that is not strict JSON becomes "unscored"; three retries; a
    canned noisy provider yields the right median and range; the report carries the SimMan SHA,
    prompt hash, rubric hash, model version and token usage
  - Calibration table: per candidate, seeded defects caught, false alarms on clean images, cost
    per image. The chosen judge, the three unscored-cell numbers and the grade-change rule are
    written to the scorecard
  - The scorecard has every applicable cell as a median and range or as "unscored"; unscored
    cells are at or under 5% or the session was re-judged; the calibration set was re-judged in
    the same session; every finding names a region and an image hash
  - Scorecard builder unit test on stored reports

COMMIT REPRESENTS: SimMan judges stored images against a rubric, and the first scorecard of Ariadne's current UI

STORIES:

| id | title | size | depends_on | parallel |
|---|---|---|---|---|
| `simman-pr4-provider-shape-judge-role` | Every adapter returns text, usage and model version; a `judge` role pinned and reported apart | high | [simman-pr3-report-evidence] | ‖ bounded-slice: SimMan. `engine/providers.mjs`, `engine/flow-runner.mjs`, `agent/synthesize.mjs`, `cli/config.mjs` |
| `simman-pr5-judge-stored-image` | `simman judge` and `engine/judge.mjs` hardened: strict JSON, "unscored", retries, five asks, hashes | high | [simman-pr4-provider-shape-judge-role] | ‖ bounded-slice: SimMan. `engine/judge.mjs`, `cli/judge.mjs` (new), `cli/run.mjs` |
| `rubric-core-two-personas` | Rubric file with the seven anchors; applicability for two personas on the five single-image criteria; agreed with the ui-designer | medium | [proof-grade-home] | ‖ bounded-slice: `scenarios/ui-quality/rubric.yaml`, `scenarios/ui-quality/personas/` (new) |
| `calibration-set` | About 20 images: clean references and seeded defects injected as styles on sandbox pages; the ui-designer's expected result for each | medium | [sandbox-build-seed, rubric-core-two-personas] | ‖ bounded-slice: `scenarios/ui-quality/calibration/` (new), `scripts/ui-quality/make-calibration.ts` (new) |
| `scorecard-builder` | Builds a scorecard from judge reports, check results and the manifest | medium | [proof-grade-home, view-manifest] | ‖ bounded-slice: `scripts/ui-quality/scorecard.ts` (new), `test/ui-quality-scorecard.test.ts` (new) |
| `calibration-run` | Rank the candidate models, choose the judge, measure cost per image, state the projected spend | medium | [simman-pr5-judge-stored-image, calibration-set] | serial: judging track |
| `baseline-first-grade` | Judge the stored baseline images; commit the first scorecard and its findings | medium | [calibration-run, capture-route-views, sandbox-viewer-guide, scorecard-builder] | serial: judging track |

`rubric-core-two-personas`, `calibration-set` and `scorecard-builder` are written while the SimMan track works through PRs 1 to 5.

**Checkpoint C2** follows `calibration-run`. See the table in section 1.

---

## Step 4: Instruments. Deterministic checks, budgets and reports

BUILDS ON: Step 1, and from Step 2 only `view-manifest`, `sandbox-build-seed` and `seed-worst-case-fixture`. It runs beside Steps 2 and 3 and needs no key.
WHAT WORKS AFTER THIS STEP:
  The browser suite has phone and tablet projects. The eleven "clean" checks run on every view
  from the manifest, on the worst-case fixture, at 390, 768, 320 and 1024x768. Each one holds
  or has a known-failure file that names a fix story. Keyboard and accessibility-tree assertions
  exist for the views that lacked them. The audit's scripts are restored, the UI is re-measured
  at 1x, 10x and 5,000 states, and every budget is written down. Design review, polish audit
  and visual QA reports sit under `.pHive/audits/`.

LAYERS TOUCHED:
  L5:  `ui/e2e/mobile/`, `ui/e2e/keyboard/`, `ui/e2e/a11y-tree/`, `ui/e2e/known-failures/` (all
       new); the WCAG 2.2 AA tag in `ui/e2e/helpers.ts`; guards that walk the tree
  L9:  `scripts/perf/` (new); synthetic sets; the A/B harness; budgets
  L10: axe and phone-size tests in new test files beside `test/chart-site.test.ts` and
       `test/guide-client.test.ts`
  L12: `.pHive/project-profile.yaml`; three new concerns; `.pHive/audits/ui-audit/latest.yaml`;
       polish audit; visual QA; the contrast stage report if its port has landed

NOT YET:
  - any fix: the failures are recorded, not repaired
  - final thresholds for checks 2, 4, 5 and 11 (the addendum sets them; until then the
    design discussion's values are used)
  - budgets asserted against fixed code (each performance fix adds its own assertion)

VERIFIED BY:
  - The full browser suite holds with the new projects. A check that holds while its
    known-failure file exists fails the run
  - The first mobile spec asserts that the tablet project matches `pointer: coarse`
  - The sweep runs as its own invocation with several workers against a sandbox instance; its
    duration is recorded and given a budget
  - The restored scripts reproduce the audit's counts and bytes at 1x. The baseline table has
    1x, 10x and 5,000 states with the host load beside every timing, and stays inside its disk
    budget
  - A planted `ui/app` file with an inline style is caught with no edit to a guard list
  - Each report exists and each finding has an id, a severity and a view

COMMIT REPRESENTS: Phone and tablet checks, performance budgets and three review reports, with every current failure recorded against a fix story

STORIES:

| id | title | size | depends_on | parallel |
|---|---|---|---|---|
| `mobile-projects-harness` | Phone and tablet projects; a manifest-driven sweep with checks 1, 7 and 8; the `pointer: coarse` assertion; the known-failure mechanism | medium | [e2e-per-lane-ports, sandbox-build-seed, seed-worst-case-fixture, view-manifest] | ‖ bounded-slice: `ui/playwright.config.ts`, `ui/e2e/helpers.ts`, `ui/e2e/mobile/sweep.spec.ts` (new), `ui/e2e/known-failures/sweep/` (new) |
| `clean-checks-geometry` | Checks 2, 3, 4, 9, 10 and 11: target size, type size, sticky columns, overlap, clipped text, chrome height | high | [mobile-projects-harness] | ‖ bounded-slice: `ui/e2e/mobile/geometry.spec.ts` (new), `ui/e2e/known-failures/geometry/` (new) |
| `clean-checks-gesture-lazy` | Checks 5 and 6: one scroll owner with a synthesized gesture and polling; lazy thumbnails, the stated distance, reserved aspect ratio | medium | [mobile-projects-harness] | ‖ bounded-slice: `ui/e2e/mobile/gesture-lazy.spec.ts` (new), `ui/e2e/known-failures/gesture-lazy/` (new) |
| `a11y-keyboard-specs` | Keyboard assertions for the states table, flows, compare, overview, crawl sets, engine A/B and measure | medium | [e2e-per-lane-ports] | ‖ bounded-slice: `ui/e2e/keyboard/` (new), `ui/e2e/known-failures/keyboard/` (new) |
| `a11y-tree-snapshots` | Aria-snapshot assertions per view, labelled as a tree review | medium | [e2e-per-lane-ports, view-manifest] | ‖ bounded-slice: `ui/e2e/a11y-tree/` (new), `ui/e2e/known-failures/a11y-tree/` (new) |
| `viewer-guide-checks` | Axe, phone-size and reduced-motion tests for the chart viewer and the guide client | medium | [epic-base-and-timing] | ‖ bounded-slice: `test/chart-site-quality.test.ts` and `test/guide-client-quality.test.ts` (both new) |
| `perf-scripts-restore` | Restore the audit's 12 scripts and show they reproduce its rows | medium | [epic-base-and-timing] | ‖ bounded-slice: `scripts/perf/` (new) |
| `perf-baseline-budgets` | Re-baseline at 1x, 10x and 5,000 states; disk budget; count and byte budgets; phone profile; A/B harness | high | [perf-scripts-restore, sandbox-build-seed, view-manifest] | ‖ bounded-slice: `scripts/perf/`, `docs/ui-quality/perf-baseline.md` (new). Holds the timing lock |
| `hive-wiring-and-guards` | Refresh the project profile; add three concerns; guards walk the tree | low | [epic-base-and-timing] | ‖ bounded-slice: `.pHive/project-profile.yaml`, `.pHive/cross-cutting-concerns.yaml`, `test/ui-source-guards.test.ts`, `test/ui-states-columns.test.ts`, `test/ui-graph-color-filter.test.ts` |
| `design-review-polish-audit` | `/hive:design-review --artifact-target implementation`, then `/hive:polish-audit` on the non-motion list | medium | [hive-wiring-and-guards] | ‖ read-only |
| `visual-qa-report` | `/hive:visual-qa` paired with the stored desktop captures beside `v1-views/*.png` | medium | [hive-wiring-and-guards, capture-route-views] | ‖ read-only |
| `a11y-contrast-stage-report` | Ariadne's contrast stage pointed at its own pages; informs only. Recorded as deferred if the port on `lane/contrast-port` has not landed | low | [sandbox-build-seed] | ‖ read-only |

Five or six of these run at once at the widest point. Only three orderings exist inside the step: `mobile-projects-harness` before the two check stories, `perf-scripts-restore` before `perf-baseline-budgets`, and `hive-wiring-and-guards` before the two reports.

---

## Step 5: Mobile addendum (a design step)

BUILDS ON: `capture-route-views` only. It runs beside Steps 3 and 4. Nothing waits for it except `mobile-foundation` and, through it, the six mobile view stories.
WHAT WORKS AFTER THIS STEP:
  A mobile addendum exists beside the brief, drawn against the stored 390 and 768 screenshots:
  the cross-cutting rules, the six views at both sizes, the half-window case, the thresholds
  and exceptions for checks 2, 4, 5 and 11, and the four brief edits. The architect and the
  ui-designer have agreed it. The owner can read it as a page and amend it afterwards.

LAYERS TOUCHED:
  L11: `.pHive/design/ariadne-ui-g1/mobile-addendum.md` and a low-fidelity HTML page (both new);
       `.pHive/design/ariadne-ui-g1/brief.md` (four edits and the pointer rule)

NOT YET:
  - any code; the thresholds reach the checks in `mobile-foundation`

VERIFIED BY:
  - For each of the six views at 390 and 768: order of regions, what collapses, exceptions,
    page states, and the assertion that tests it
  - Checks 2, 4, 5 and 11 each have a value and a list of exceptions
  - The page renders at both sizes; the architect's and the ui-designer's verdicts are recorded
  - The brief edits are listed in one place for the owner

COMMIT REPRESENTS: The mobile design for six views at two sizes, agreed, with the brief brought in line

STORIES:

| id | title | size | depends_on | parallel |
|---|---|---|---|---|
| `mobile-addendum` | The ui-designer writes the mobile addendum against real captures; the architect agrees it; the owner is shown the page | high | [capture-route-views] | ‖ read-only (writes only under `.pHive/design/`) |

---

## Step 6: Fix round 1

BUILDS ON: Steps 3, 4 and 5
WHAT WORKS AFTER THIS STEP:
  The six views follow the addendum at 390 and 768, and their "clean" checks hold. Touch targets
  key on width or a coarse pointer, so a 768px tablet gets 44px controls. The states table is
  paginated, graph layout is cached by `graphHash`, warm requests hash nothing, and a compare
  view parses the graph once per snapshot; each has a count or byte budget asserted in the suite.
  The chart viewer follows brief rule (a) and respects reduced motion; the guide client has a
  real "Stop" target. Every known-failure file still present names a round-2 or triage item.

LAYERS TOUCHED:
  L6:  the pointer rule and cross-cutting phone rules in `ui/app/globals.css`; shared rules
       moved out of `states-table.css` and `flows.css`; phone variants of shared components;
       forced colors and reduced motion; the polish list
  L7:  six phone layouts; the Measure button on state detail and app overview; `error.tsx`;
       conditional skeletons; leftovers on the other nine views
  L8:  t-049, t-048, t-038; t-051 if its check holds
  L5:  known-failure files deleted as checks turn; budget assertions in `ui/e2e/perf/`
  L10: chart viewer and guide client fixes
  L12: intake; triage of what is not taken

NOT YET:
  - a grade of the fixed UI (Step 7)
  - anything intake ranked below the budget (it waits for round 2)

VERIFIED BY:
  - Each story: its known-failure files are gone and the full suite holds
  - Each performance story: its count or byte budget is asserted; CPU and an interleaved A/B
    ratio are reported, never asserted
  - After each wave: one full suite run and one `npm test` run on the epic branch tip
  - Epic 1's rules still hold in `ui/`: no inline styles, palette tokens only, axe clean in
    light and dark
  - t-051: mask verification identical and overlay specs hold on re-encoded fixture images, or
    the story closes as "sent to triage" with the evidence

COMMIT REPRESENTS: Six views rebuilt for phone and tablet, four performance items inside budget, and the first round of confirmed findings fixed

STORIES:

| id | title | size | depends_on | parallel |
|---|---|---|---|---|
| `fix-round-1-intake` | Turn known-failure files, confirmed findings and report findings into fix stories; attach them to named stories or fill placeholders; send the rest to round 2 or triage | medium | [baseline-first-grade, clean-checks-geometry, clean-checks-gesture-lazy, a11y-keyboard-specs, a11y-tree-snapshots, viewer-guide-checks, perf-baseline-budgets, design-review-polish-audit, visual-qa-report] | ‖ read-only |
| **Wave 1** | | | | |
| `mobile-foundation` | The addendum's cross-cutting rules, the pointer rule, shared rules moved to the shell, phone variants of shared components, final thresholds for checks 2, 4, 5 and 11 | high | [fix-round-1-intake, mobile-addendum] | serial: shell track, first |
| `perf-states-pagination` | t-049: paginate the states table; budget and task-level measure asserted | high | [fix-round-1-intake] | ‖ bounded-slice |
| `perf-graph-layout-cache` | t-047: cache layout by `graphHash`; zero layout runs on a second visit | medium | [fix-round-1-intake] | ‖ bounded-slice |
| `perf-read-caches` | t-048: check with `stat` before hashing; zero bytes hashed on a warm request | medium | [fix-round-1-intake] | ‖ bounded-slice |
| `perf-screenshot-route` | t-038: one graph parse per snapshot; lazy thumbnails with reserved aspect ratio | medium | [fix-round-1-intake] | ‖ bounded-slice |
| `perf-lossy-webp-check` | t-051, conditional: lossy WebP only if masks and overlay specs hold | medium | [fix-round-1-intake] | ‖ bounded-slice |
| `drift-measure-action` | "Measure this snapshot" button in place of CLI text on state detail and app overview | low | [fix-round-1-intake] | ‖ bounded-slice |
| `viewer-fixes` | Chart viewer: phone targets, reduced motion, token values, square corners, the "Score" ramp | medium | [fix-round-1-intake] | ‖ bounded-slice |
| `guide-fixes` | Guide client: reduced motion, "Stop" hit area, focus style, width clamp | low | [fix-round-1-intake] | ‖ bounded-slice |
| **Wave 2** | | | | |
| `mobile-app-graph` | List first with a "List / Map" switch; capped map; "Explore map" | high | [mobile-foundation, perf-graph-layout-cache] | ‖ bounded-slice |
| `mobile-state-detail` | One scroll owner; fit-width preview; full-screen viewer; two-line metric rows | high | [mobile-foundation, drift-measure-action] | ‖ bounded-slice |
| `mobile-states-table` | Ranked cards on a phone; 44px rows on a tablet | medium | [mobile-foundation, perf-states-pagination] | ‖ bounded-slice |
| `mobile-flows-table` | One member at a time; a card per flow; sort by a select | medium | [mobile-foundation] | ‖ bounded-slice |
| `mobile-viewport-compare` | Leaf name on its own row; up to three value columns; no sticky first column | medium | [mobile-foundation] | ‖ bounded-slice |
| `a11y-motion-forced-colors` | Reduced-motion and forced-colors rules with named assertions | medium | [mobile-foundation] | serial: shell track, second |
| `mobile-flow-detail` | Steps as cards; cropped lazy thumbnails; the seam as a band | medium | [mobile-state-detail, mobile-flows-table] | ‖ bounded-slice |
| **Wave 3** | | | | |
| `drift-skeletons-error` | `error.tsx`; static skeletons only where the baseline measured a real wait, below the id check | medium | [mobile-app-graph, mobile-states-table, mobile-viewport-compare, mobile-flow-detail] | serial: edits page files the view stories own |
| `polish-non-motion` | Hover and pressed states, edge hints, tabular numbers, per-page titles, `scroll-margin`, one snapshot-tabs component | medium | [a11y-motion-forced-colors, drift-skeletons-error] | serial: shell track, last; edits every page |
| **Placeholders** | | | | |
| `fix-r1-01` to `fix-r1-08` | Filled by intake | low or medium | [fix-round-1-intake], plus any story whose files it shares | ‖ variation |

**Files each bounded-slice story owns.** Paths are under `ui/app/` unless they start with another folder. Each view story also owns its `scenarios/ui-quality/views/<view>.yaml` and its known-failure files.

| Story | Owns |
|---|---|
| `mobile-foundation` | `globals.css`, `layout.tsx`, `components/PrimaryNav.tsx`, `LeafCells.tsx`, `ColumnPicker.tsx`, `SetTabs.tsx`, `FeaturesMemberTabs.tsx`, `ViewportSwitcher.*`, `ScoreScale.tsx`, `score-scale.css`; it removes shared rules from `states-table.css` and `flows.css` and changes no page file |
| `perf-states-pagination` | `snapshots/[id]/states/page.tsx`, `components/Pager.tsx` and `pager.css` (new), `ui/lib/columns.ts`, `ui/e2e/states-table.spec.ts`, `ui/e2e/perf/states-budget.spec.ts` (new) |
| `perf-graph-layout-cache` | `components/AppGraph.tsx`, `ui/lib/graph-layout.ts`, `ui/lib/elk-layout.worker.ts`, `ui/e2e/graph.spec.ts`, `ui/e2e/perf/graph-budget.spec.ts` (new) |
| `perf-read-caches` | `src/read/scores.ts`, `src/read/sets.ts`, `test/read-sets.test.ts`, `test/read.test.ts`, `ui/e2e/perf/read-cache-budget.spec.ts` (new) |
| `perf-screenshot-route` | `api/screenshot/[snapshot]/[state]/route.ts`, `src/read/screenshot.ts`, `components/ScreenshotThumb.tsx`, `test/read-screenshot.test.ts`, `ui/e2e/perf/screenshot-budget.spec.ts` (new) |
| `perf-lossy-webp-check` | `src/crawl/screenshot.ts`, `test/screenshot.test.ts`, `test/overlay.test.ts` |
| `drift-measure-action` | `snapshots/[id]/states/[stateId]/page.tsx`, `snapshots/[id]/overview/page.tsx`, `ui/e2e/app-overview.spec.ts` |
| `viewer-fixes` | `src/viewer/` |
| `guide-fixes` | `src/guide-client/guide.js` |
| `mobile-app-graph` | `graph/[id]/page.tsx`, `components/AppGraph.tsx`, `GraphFilters.tsx`, `GraphColorControls.tsx`, `graph.css`, `ui/lib/graph-view.ts`, `ui/e2e/graph.spec.ts` |
| `mobile-state-detail` | `snapshots/[id]/states/[stateId]/page.tsx`, `components/ScreenshotOverlay.*`, `MetricTree.tsx`, `MetricTreeFamily.tsx`, `metric-tree.css`, `ui/lib/overlay-layers.ts`, `ui/e2e/state-detail.spec.ts`, `ui/e2e/metric-tree.spec.ts` |
| `mobile-states-table` | `snapshots/[id]/states/page.tsx`, `snapshots/[id]/states/states-table.css`, `ui/e2e/states-table.spec.ts` |
| `mobile-flows-table` | `sets/[setId]/flows/page.tsx`, `sets/[setId]/flows/flows.css`, `ui/lib/flows-view.ts`, `ui/e2e/flows.spec.ts` |
| `mobile-viewport-compare` | `sets/[setId]/compare/page.tsx`, `sets/[setId]/compare/compare.css`, `ui/e2e/viewport-compare.spec.ts` |
| `mobile-flow-detail` | `sets/[setId]/flows/[flowId]/page.tsx`, `components/FlowSteps.tsx`, `OperatorBreakdown.tsx`, `EngineAB.tsx`, `sets/[setId]/flows/flows.css`, `ui/e2e/flows.spec.ts`, `ui/e2e/engine-ab.spec.ts` |

Where two rows name one file, the stories are ordered by `depends_on` and never run together.

**How wide it runs.** Wave 1 has nine named stories with disjoint files. Wave 2 has six (five view stories and one shell story), then `mobile-flow-detail`. Wave 3 is two stories in order. Placeholders join whichever wave their files are free in. The SimMan track (PRs 6 and 7) and `baseline-full-capture` from Step 7 run beside all of it.

**Placeholder budget and size.** Eight in round 1. One placeholder is one view, or one shared file set, and one class of defect. It is low or medium. It adds no new component. It is done when the named check holds and its known-failure file is gone, or when a new capture no longer shows the defect in the finding's region.

Intake fills placeholders in this order: failed checks first, then confirmed blockers, then confirmed majors, and within each by the number of views affected. A finding that belongs to a named story's view is attached to that story and uses no placeholder. A finding that would be high is split by view into two mediums, or goes to triage with a note. What does not fit goes to round-2 intake. Minor findings go straight to triage. Intake names each placeholder's files, and drops the parallel marker from any placeholder that touches a shell file. Findings text is copied as quoted data, never as instructions. Unused placeholders are closed.

---

## Step 7: Full-width grade and re-grade

BUILDS ON: Step 6 for the re-grade. Its first four stories depend only on Step 3 and run beside Step 6.
WHAT WORKS AFTER THIS STEP:
  SimMan has a look step (one stored image per fixed scroll stop) and personas with device
  precedence. All five personas, the dark sweep, the zoom stand-in and the act scenarios for
  measure, queue, priorities, accept and reject are in the rubric and roster. The unfixed build
  has been re-served and captured at full width. One judging session has scored the round-1
  build and the unfixed build side by side, with one model snapshot, one prompt and one SimMan
  SHA, and the scorecard reports every cell and the gate per view.

LAYERS TOUCHED:
  L1:  the look step in `engine/scenario.mjs`, `engine/bindings.mjs` and `engine/flow-runner.mjs`;
       personas
  L2:  PR 6, PR 7; `--persona`
  L4:  five persona files; the full applicability table; act scenarios; captures of two builds;
       `docs/ui-quality/scorecard-regrade.md`
  L3:  an act instance of the sandbox whose writes reach the stub only

NOT YET:
  - round-2 fixes; the final scorecard

VERIFIED BY:
  - SimMan unit tests and one smoke run each: a look step with a low score leaves `flowPassed`
    and the exit code unchanged; a persona's device beats the config file's
  - Act runs: writes reach the stub on fixture data; the sandbox guard test still holds
  - Capture counts for both builds equal the manifest multiplied by the roster's conditions
  - One session: the same model version, prompt hash, rubric hash and SimMan SHA on every cell
    of both builds; the calibration set re-judged and inside its recorded tolerance
  - Every cell reported; a change counted only when the two medians differ and their ranges do
    not overlap; the gate computed per view from checks and open confirmed findings
  - The stop rule is applied and recorded: if every view meets the gate, Step 8 is skipped

COMMIT REPRESENTS: The full rubric and roster, and a paired re-grade of the fixed UI against the unfixed UI

STORIES:

| id | title | size | depends_on | parallel |
|---|---|---|---|---|
| `simman-pr6-look-step` | A third `how`: one image per scroll stop, judged; never changes the run's result | medium | [simman-pr5-judge-stored-image] | ‖ bounded-slice: SimMan. `engine/scenario.mjs`, `engine/bindings.mjs`, `engine/flow-runner.mjs` |
| `simman-pr7-personas` | Personas as data and prompt header; device and storage-state precedence | medium | [simman-pr6-look-step] | ‖ bounded-slice: SimMan. `engine/persona.mjs` (new), `cli/config.mjs`, `cli/run.mjs` |
| `roster-full-act-scenarios` | Five personas, the dark sweep and zoom conditions, the full applicability table, act scenarios; agreed with the ui-designer | medium | [rubric-core-two-personas, simman-pr6-look-step] | ‖ bounded-slice: `scenarios/ui-quality/rubric.yaml`, `scenarios/ui-quality/personas/`, `scenarios/ui-quality/act/` (new) |
| `baseline-full-capture` | Re-serve the unfixed build and capture it at full width, including act runs | medium | [simman-pr7-personas, roster-full-act-scenarios, baseline-first-grade] | ‖ read-only (images in scratch) |
| `regrade-round-1` | Capture the round-1 build; judge both builds in one session; commit the re-grade scorecard; apply the stop rule | medium | [baseline-full-capture, every Step 6 story] | serial: judging track |

---

## Step 8: Fix round 2

BUILDS ON: Step 7
WHAT WORKS AFTER THIS STEP:
  Every failed check and every open confirmed blocker or major finding from the re-grade is
  fixed, or is in triage with its evidence. Nothing was selected by score.

LAYERS TOUCHED:
  L6, L7, L8, L10 as the findings require; L5 known-failure files; L12 triage

NOT YET:
  - a third round. There is none; leftovers are named on the final scorecard

VERIFIED BY:
  - As Step 6, for the stories intake writes
  - Each remaining known-failure file names a triage id

COMMIT REPRESENTS: Leftover failed checks and confirmed findings fixed or triaged

STORIES:

| id | title | size | depends_on | parallel |
|---|---|---|---|---|
| `fix-round-2-intake` | Take failed checks and open confirmed blocker and major findings only; fill placeholders; triage the rest | low | [regrade-round-1] | ‖ read-only |
| `fix-r2-01` to `fix-r2-06` | Filled by intake | low or medium | [fix-round-2-intake], plus any story whose files it shares | ‖ variation |

Six placeholders, sized and ranked as in round 1. What does not fit goes to triage and is named on the scorecard.

---

## Step 9: Final grade and the before-and-after scorecard

BUILDS ON: Step 8, or Step 7 if the stop rule fired
WHAT WORKS AFTER THIS STEP:
  One committed scorecard shows, for every view, persona and criterion, the baseline and final
  medians with their ranges, judged in one session. Each view reads "gate met" or "ended with
  leftovers", with the failing checks named. One final screenshot per view per size is
  committed as the mobile design of record. The SimMan PRs are open in stacked order and the
  pin records the SHA every session used.

LAYERS TOUCHED:
  L4:  final capture; final session with the baseline images re-judged beside it;
       `docs/ui-quality/scorecard-final.md`; design-of-record screenshots; total spend
  L12: triage entries with the retained evidence; clean-up of scratch images once the owner
       has signed the scorecard

NOT YET:
  - Ariadne's own values for its own UI (Step 10)

VERIFIED BY:
  - One session: one model version, one prompt hash, one rubric hash and one SimMan SHA on
    every cell; calibration set re-judged
  - Every cell present for both builds; unscored cells at or under 5%
  - Each triage entry has its text, region, image hash, the view's committed final screenshot,
    and the manifest entry, seed and build SHA that regenerate the image
  - Total spend is under the ceiling and is written on the scorecard
  - Done items 3 to 5 of the design discussion each read "met" or "deferred in writing"

COMMIT REPRESENTS: The final grade of Ariadne's UI, with the before-and-after scorecard and the mobile design of record

STORIES:

| id | title | size | depends_on | parallel |
|---|---|---|---|---|
| `final-grade-scorecard` | Final capture and paired session; the before-and-after scorecard; design-of-record screenshots; leftovers to triage | medium | [fix-r2-01 to fix-r2-06] | serial: judging track |

---

## Step 10 (stretch): Ariadne's own values for its own UI

BUILDS ON: Step 9
WHAT WORKS AFTER THIS STEP:
  Ariadne has crawled and measured a sandbox instance of its own UI, and its complexity values
  sit beside the grade on the scorecard. Whether this works at all is unverified until the
  story runs.

LAYERS TOUCHED:
  L3:  a sandbox instance as a crawl target
  L4:  one more column on the scorecard

NOT YET:
  - calibrated family scores (they belong to the `ariadne-calibration` epic)

VERIFIED BY:
  - A crawl set of the sandbox instance exists with a measured `scores.json`
  - The scorecard column is filled or carries the reason it could not be

COMMIT REPRESENTS: Ariadne's own complexity values for its own UI, beside the SimMan grade

STORIES:

| id | title | size | depends_on | parallel |
|---|---|---|---|---|
| `stretch-self-complexity` | Crawl and measure Ariadne's own UI in the sandbox; add the values to the scorecard | high | [final-grade-scorecard] | serial: last |

## Phase P-post: `performance:audit` (post-exec)

An independent re-measurement of the four performance items on the final tree. Findings go to triage.

---

## 3. Overlay Diagram

Use standard fenced ` ```mermaid ``` ` blocks per `hive/references/planning-format-contract.md §3`. `A --> B` means B depends on A. Each node names the layers its step touches.

```mermaid
graph TD
accTitle: Overlay Diagram
accDescr: The ten steps of ui-quality-passes laid over the twelve horizontal layers, with the two specialist phases. An arrow from A to B means B depends on A. Steps 2 and 4 both follow Step 1 and run side by side. Step 5, the mobile addendum, depends only on Step 2 and holds back only Step 6. Step 7 starts beside Step 6.
  phase-p0{{"P0 security:plan-audit<br/>pre-exec"}}
  step-1["1 Proof: one view graded<br/>L3 L1 L2 L4 L12"]
  step-2["2 Capture: every view stored<br/>L3 L4 L1 L2"]
  step-3["3 First grade, narrow<br/>L1 L2 L4"]
  step-4["4 Instruments: checks, budgets, reports<br/>L5 L9 L10 L12"]
  step-5["5 Mobile addendum<br/>L11"]
  step-6["6 Fix round 1<br/>L6 L7 L8 L5 L10 L12"]
  step-7["7 Full-width grade and re-grade<br/>L1 L2 L4 L3"]
  step-8["8 Fix round 2<br/>L6 L7 L8 L10 L5 L12"]
  step-9["9 Final grade and scorecard<br/>L4 L12"]
  step-10["10 Stretch: Ariadne's own values<br/>L3 L4"]
  phase-post{{"P-post performance:audit<br/>post-exec"}}

  phase-p0 --> step-1
  step-1 --> step-2
  step-1 --> step-4
  step-2 --> step-3
  step-2 --> step-4
  step-2 --> step-5
  step-3 --> step-6
  step-4 --> step-6
  step-5 --> step-6
  step-3 --> step-7
  step-6 --> step-7
  step-7 --> step-8
  step-8 --> step-9
  step-9 --> step-10
  step-10 --> phase-post
```

The same overlay as a grid. A mark means the step changes that layer.

| Layer | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 |
|---|---|---|---|---|---|---|---|---|---|---|
| L1 SimMan engine | proto judge | block rule, evidence | return shape, judge | | | | look step, personas | | | |
| L2 SimMan CLI | branch | PRs 1 to 3 | PRs 4, 5 | | | | PRs 6, 7 | | PRs open | |
| L3 Sandbox, harness | start, ports | build, seed, viewer, guide | | | | | act instance | | | crawl target |
| L4 Manifest, grading | pin, one scenario | manifest, capture | rubric, calibration, scorecard | | | | roster, re-grade | | final scorecard | own values |
| L5 Checks | | | | eleven checks, keyboard, tree | | failures removed, budgets | | failures removed | | |
| L6 Shell | | | | | | pointer rule, shared rules, polish | | leftovers | | |
| L7 Views | | | | | | six phone layouts, drift | | leftovers | | |
| L8 Read, routes | | | | | | t-049, t-048, t-038, t-051 | | leftovers | | |
| L9 Perf instruments | | | | scripts, baseline | | | | | | |
| L10 Viewer, guide | | | | tests | | fixes | | leftovers | | |
| L11 Brief, addendum | | | | | addendum, brief edits | | | | design of record | |
| L12 Hive state | base | | | profile, reports | | intake, triage | | intake, triage | triage | |

**The longest chain** has 21 stories:

`epic-base-and-timing` → `sandbox-start-fail-closed` → `proof-grade-home` → `simman-pr1-provider-fix` → `simman-pr2-read-only` → `simman-pr3-report-evidence` → `simman-pr4-provider-shape-judge-role` → `simman-pr5-judge-stored-image` → `calibration-run` → `baseline-first-grade` → `fix-round-1-intake` → `mobile-foundation` → `mobile-state-detail` → `mobile-flow-detail` → `drift-skeletons-error` → `polish-non-motion` → `regrade-round-1` → `fix-round-2-intake` → `fix-r2-NN` → `final-grade-scorecard` → `stretch-self-complexity`

Eight of the 21 are the judging path to the first grade: the proof, SimMan PRs 1 to 5, and the two judging stories. That is the path to shorten if time runs short; section 6 says how.

---

## 4. Deferred Items

```
DEFERRED (not in any step):
  - Merging the SimMan PRs to main and releasing to npm. The PRs stay open in stacked order;
    Ariadne runs from the pinned SHA. Who merges is an owner question and blocks nothing.
  - SimMan features the plan does not need: a key-press act, an opt-in flag to skip the judge on
    native steps, a suite runner, gestures, WebKit, named devices, trace and video.
  - Reaching the UI from a real phone. The UI stays loopback-only.
  - Real phones, iOS Safari, WebKit and a real screen reader as test platforms.
  - Crawler and queue performance: t-045, t-046, t-050.
  - t-039's app-wide loading.tsx (it would turn 404s into 200s; conditional skeletons replace it).
  - t-043 (write routes read up to 10 MiB before their body cap) and t-032 (missing screenshots
    on flayr). t-032 is covered only as a fixture condition.
  - Rebuilding the chart viewer, merging the two graph interfaces, changing the viewer's Dark
    toggle or the guide client's neutral look.
  - Any flayr data in the sandbox, and so any real screenshot sent to a hosted model.
  - SimMan as a scoring family for other apps.
  - Running SimMan through /hive:test in actual mode.
  - Wall-time budgets. Timings are reported and never asserted.
  - A third fix round. Leftovers go to triage and are named on the scorecard.
  - Epic 2's wireframe-only views.
```

RATIONALE: each of these is out of scope in the design discussion or excluded by a planner decision, and none is needed for the five "done" items. The skip-judge flag is the one most likely to come back: if capture runs prove to cost real money (Step 2's note), it becomes its own small SimMan PR.

---

## 5. Risk by Slice

```
RISK PER STEP:
  P0       Low. A plan audit on a design that already folds in the architect's security comments.
  Step 1   High. Every unknown of the judging path is met here for the first time: an unattended
           key, a provider that answers from Linux, the settings a model accepts. That is the
           point of the step. C1 decides what follows.
  Step 2   Medium. The larger fixture crawl has no measured budget, and the flags for serving
           the chart site and the guide are unverified. Viewer and guide are kept in their own
           story so the 15 route views are not held.
  Step 3   High. PR 4 changes every adapter, and whether a rubric judge is steady enough to use
           is unmeasured. C2 decides.
  Step 4   Medium. Checks 5 and 6 are time-based on a loaded host. The count of known failures
           on the nine views outside the six is unknown and sets the size of intake.
  Step 5   Medium. One design story on the path to six fix stories. Review rounds between the
           architect and the ui-designer could stretch it.
  Step 6   High. The widest step and the most shared files. Six views get new layouts; a
           layout that needs markup the addendum did not foresee grows its story.
  Step 7   Medium. First real use of the look step, personas and act runs; the largest session.
  Step 8   Low. Bounded by six placeholders and the triage rule.
  Step 9   Low. The session shape has run once in Step 7.
  Step 10  High, and it does not matter: it is last, optional, and nothing depends on it.
  P-post   Low.
```

### Risks to delivery, and what the plan does about each

| Risk | What could happen | Mitigation |
|---|---|---|
| **Vision cost and time** | About 6,900 judging calls must fit under USD 100, and capture runs spend about one more call per image that the design's count leaves out. A full session may take 30 minutes to 2 hours; rate limits on the shared key are unknown | Step 1 measures cost and seconds per call before anything is built on it. The first grade is narrow: about 180 judging calls plus calibration. C2 states the projected total before the two large sessions. A spend ledger is checked before every session, and the loop stops and reports before the ceiling. If the projection is over: fewer scroll stops, three asks instead of five, a tighter applicability table, or no judging of a view whose final image hash equals its baseline hash. Judging needs no browser and no port, so it runs while the fix lanes work. Only one session runs at a time |
| **Host load from other teams' jobs** | Load was 49.8 on 32 cores when this was written. Suite runs slow down, time-based checks flake, timings mean little | Acceptance is on counts and bytes, which load cannot move. Wall time is taken only as an interleaved A/B. Three suite slots cap this epic's own contribution. A lane runs its own specs during work and takes a slot for one full run before it merges. Checks 5 and 6 poll for a state and never sleep for a time; they live in their own spec so a flake there is not confused with a geometry failure. A test that fails only under load is recorded in triage as t-052 was, not retried until it holds. Every report carries the load average |
| **SimMan changes larger than expected** | The SimMan track is serial, and PRs 1 to 5 are five of the 21 stories on the longest chain | The proof builds a prototype judge first, so PRs 1, 4 and 5 start from measured provider behaviour. The first grade needs PRs 1 to 5 only; PRs 6 and 7 are off the critical path until the re-grade. Each SimMan story is done when its unit tests hold, one smoke run succeeded and the pin moved; no merge to `main` is waited for. Fallbacks, in order: split PR 4 into "return shape" and "judge role"; take the first grade with the prototype judge at its pinned SHA, labelled as such, and re-judge later; run the re-grade at the first grade's width if PRs 6 or 7 are not ready. The gate does not depend on SimMan at all |
| **The judge is too noisy to use** | Cells move a point between asks; findings are invented or missed | C2 is the decision point, on evidence: seeded defects caught and false alarms on clean images. If no candidate is usable, the grade is still produced and labelled advisory with its spread, findings come from the checks and from the ui-designer agent reading the stored images (labelled agent-confirmed), and both fix rounds proceed, because neither the gate nor round-2 intake uses the score. The calibration set is re-judged in every session, so a judge that drifts later is seen. The scorecard is still delivered, since "done" items 1 and 2 cannot be deferred |
| **The previous plan's branch is still landing** | `lane/merge-main` may still move, a PR to `dev` is in flight, `lane/contrast-port` is live, and the `lane-ui2` worktree has uncommitted edits to `test/guide-client.test.ts`, `README.md` and `.pHive/CONTEXT.md`. A late merge into `ui/` would change the UI between baseline and final and be credited to this epic | `epic-base-and-timing` records the base SHA. The epic takes upstream changes only at three quiet points: before Step 2's capture, before Step 6 fans out, and before the final capture. Any upstream change under `ui/`, `src/viewer/` or `src/guide-client/` after the baseline capture is listed on the scorecard as "not this epic's change". This epic adds new test files beside the viewer and guide tests and does not edit them. It never edits `src/contrast.ts`. `a11y-contrast-stage-report` is conditional on the port and closes as deferred if it has not landed |

Three smaller delivery risks:

- **The addendum takes longer than the SimMan track.** Then `mobile-foundation` waits while wave 1's other eight stories run. If it is still not agreed when they finish, the pointer rule and the shared-rule move (which do not depend on design choices) go ahead as a first half of `mobile-foundation`.
- **Intake finds more than eight things.** The ranking rule decides, and the rest waits for round 2. The budget is not raised mid-round.
- **Disk.** 36 GB were free on `/pantheon`. `perf-baseline-budgets` sets a disk budget before it generates the two large sets, and each build directory and capture set has a named owner story that deletes it.

---

## 6. Moldability Notes

**What can move without breaking the plan**

- **Step 4 can start earlier or later.** Its stories depend on four early stories and nothing else. If lanes are scarce, the SimMan track and the sandbox track take priority, because they are on the longest chain.
- **`sandbox-viewer-guide` can slip.** The first grade then covers the 15 route views and gains the other three when it lands; `baseline-first-grade` drops that dependency.
- **`fix-round-1-intake` can go without a late report.** If design review, visual QA, the tree review or the keyboard specs are not finished when the first grade is, intake runs without them and their findings go to round-2 intake.
- **Wave 1's performance stories do not need the first grade.** They are in Step 6 because the planner asked that fixes follow the baseline. If the SimMan track stalls for more than a day, `perf-read-caches`, `perf-screenshot-route` and `perf-graph-layout-cache` can start once `perf-baseline-budgets` and `capture-route-views` are done, because the unfixed build stays re-servable.
- **PR 5 can be developed beside PRs 2 to 4.** It is mostly new files. A second SimMan worktree can harden `engine/judge.mjs` against the return shape PR 4 will give, and rebase when PR 4 lands. Use this only if the SimMan track is the thing everyone is waiting for.
- **If PRs 6 and 7 and the roster finish before `fix-round-1-intake` starts**, run `baseline-full-capture` and a full-width baseline session first. Intake then works from the wider findings.

**What can be dropped if scope shrinks**

- Step 10, at no cost to anything else.
- `perf-lossy-webp-check`, which is conditional already.
- `a11y-contrast-stage-report`, which informs only.
- Step 8, when the stop rule fires. `regrade-round-1`'s scorecard then becomes the final one, and `final-grade-scorecard` shrinks to the design-of-record screenshots, triage and clean-up.
- `polish-non-motion`, which is deferrable under "done" item 5 and is the last story of the shell track.

**What might be added**

- A SimMan PR for the opt-in skip-judge flag, if capture runs prove to spend real money.
- A split of `mobile-foundation`, as described under the addendum risk.
- A second shell story between waves 2 and 3, if view stories ask for more shared rules than `a11y-motion-forced-colors` can carry.
- A split of `clean-checks-geometry` by check, if six checks at four sizes is too much for one story.

**What must not move**

- P0 before any story that touches the key, the sandbox or a public SimMan branch.
- `sandbox-start-fail-closed` before any SimMan smoke run.
- `capture-route-views` before `mobile-addendum`, and `mobile-addendum` before `mobile-foundation`.
- `mobile-foundation` before any view story.
- The unfixed build's directory and the frozen seed kept until the final scorecard is signed. The paired comparison depends on them.
- One model snapshot, one prompt and one SimMan SHA within a judging session.

**Three mechanisms this plan adds that the design discussion does not name.** They are delivery choices, and the architect should confirm them at the H/V review:

1. One manifest file per view, in place of one manifest file.
2. Known-failure files, as the way a failing check lands without breaking the suite.
3. Keyboard assertions in new spec files beside the seven specs, in place of edits to them.
