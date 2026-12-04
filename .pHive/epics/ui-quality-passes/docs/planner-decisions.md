# Planner decisions for `ui-quality-passes` (after grill round 1 and team review)

The product owner wants a continuous loop with little waiting. So every open question gets a decision
here. The ones marked OWNER are shown to the owner with this default; work proceeds on the default
unless the owner says otherwise. None of them blocks a story from starting.

## Corrected facts

- The merged tree exists: commit 7567073 on `lane/merge-main` (previous plan's branch plus the 5,000-state
  cap, the crawler fixes and `origin/main`). The chart viewer (`src/viewer`), the guide client
  (`src/guide-client`), `ariadne digest`, `ariadne chart` and `ariadne guide` are in it. Stories are
  built on it. The draft's prerequisite and its "high" risk about waiting for the merge are stale.
- The contrast pass (`src/contrast.ts`) is in the merged tree. It is being ported onto the guarded probe
  browser and switched back on. Ariadne therefore has its own contrast measurement that the
  accessibility pass can use on Ariadne's own UI.
- The audit's 5,049-state performance baseline is above the new per-member cap of 5,000. Use 5,000 as
  the top data size.
- `mdostal` has admin on `firefly-events/simman`; `main` is unprotected; the repo is public and
  publishes to npm.

## Decisions by open question

| # | Decision | Who |
|---|---|---|
| 1 | A visual user is a persona: who they are, prior knowledge (new or returning), goal, device, and the point of view the judge takes. It drives authored steps and judges stored screenshots against the rubric. It is not an autonomous explorer. "Patience" stays as prompt text only. | OWNER (default stands) |
| 2 | Roster of five: `desktop-operator` (1440x900, returning), `first-visit-reviewer` (1440x900, new), `phone-check-in` (390x844 touch, returning), `tablet-reviewer` (768x1024 touch, hurried), `low-vision` (zoom stand-in). Keyboard-only is not a persona: it becomes Playwright assertions. Dark mode is a sweep condition run with `desktop-operator`, not a persona. A half-width desktop window (720px, mouse) is a layout case in the mobile addendum. | team |
| 3 | The persona mechanism, the judge and the rubric schema go into SimMan by PR. The roster, the rubric content and the scenarios live in Ariadne. | team |
| 4 | Seven criteria on a 1 to 5 scale with the ui-designer's behavioural anchors: clarity, findability, hierarchy and density, cleanliness, readability, touch comfort (touch personas only), feedback and recovery (act runs or state pages only). Which criteria apply to which view and persona is fixed in the rubric file, never chosen by the model. | team |
| 5 | The gate is the deterministic checks plus no open confirmed blocker or major finding. The grade advises: it is reported with its measured spread and a paired before-and-after comparison. Remove the persona-score condition from the "clean" list. | team |
| 6 | Ariadne's own complexity values for its own UI sit beside the grade as one stretch story, last in order. | team |
| 7 | One integration branch in `firefly-events/simman` (no fork). Ariadne pins its SHA in a file beside the scenarios and runs from a detached worktree at that SHA. PRs are opened in the stacked order the architect gave; nobody's merge gates this plan. Every report records the SimMan SHA, the prompt hash and the rubric hash. No Ariadne screenshots, `/pantheon` paths or vault entry names in SimMan PRs. | team (who merges: OWNER, non-blocking) |
| 8 | Look runs are read-only. Act runs may let writes reach the stub CLI, on fixture data only, so feedback can be judged. Never on real data. | team |
| 9 | The sandbox serves fixtures only: the in-repo fixture app crawled at a larger budget in three viewports. No copy of flayr data goes to a hosted model in this plan. | team |
| 10 | The ui-designer writes a mobile addendum (cross-cutting rules, the six views at 390 and 768, the four brief edits) after the phone and tablet capture story. It is shown to the owner as a page, and the six mobile fix stories start once the architect and the ui-designer agree it; the owner can amend afterwards. | OWNER (non-blocking) |
| 11 | The UI stays loopback-only. The mobile target is emulated phone and tablet on this host, plus narrow desktop windows. Phone access over the network is out of scope. | OWNER (default stands) |
| 12 | Layout keys on width; target size keys on width or `pointer: coarse`. | team |
| 13 | Performance scope: t-038, t-047, t-048, t-049 in. t-051 only if its legibility and mask check passes. Acceptance is on counts and bytes (HTML bytes, DOM nodes, requests, bytes hashed and graph parses per request, layout runs, polls per minute) and CPU time; wall time is reported as an interleaved A/B, never asserted. Add a task-level measure so pagination is not credited for moving cost. | team |
| 14 | "Nothing animates beyond the progress bar" stands. Polish is the non-motion list from the ui-designer's review. The brief gains one sentence: instant state changes are not animation. | team |
| 15 | Measure action: change the code. Loading skeletons, snapshots outside a set, and the stale graph line: change the brief (skeletons become conditional on a measured wait; `error.tsx` and image placeholders are code regardless). These go in the addendum sign-off. | OWNER (default stands) |
| 16 | Chart viewer: accessibility, mobile, reduced motion, Pantheon token values, square corners; keep the Dark toggle; fix the inverted colour encoding (blue for score) to follow brief rule (a). Guide client: stays neutral; reduced motion, a real hit area on Stop, visible focus, width clamped, a phone-size test; graded with two looks. No rebuild and no merging of the two graph interfaces. | team (noted in the PR for the owning team) |
| 17 | An accessibility-tree review written as Playwright aria-snapshot assertions, labelled as a tree review, not a screen-reader pass. | team |
| 18 | Capture once per build; judge stored images, five asks per image, median and range per cell. Baseline images are re-judged beside the final ones in one session. At most two fix rounds; leftovers go to triage. | team |
| 19 | The judge model is chosen by a calibration set of about 20 images (clean references plus seeded defects), by defects caught and false alarms. Spend: the calibration story measures cost per judged image; the plan then states the projected total. Default ceiling USD 100 for the whole plan; the loop stops and reports before exceeding it. | OWNER (ceiling; default stands) |
| 20 | Scorecards are committed under `docs/`. Evidence images stay in /pantheon scratch. One screenshot per view per size at final is committed as the mobile design of record (fixture data only). | team |
| 21 | One epic. The SimMan PR track runs beside it and never gates, because of the pin. | team |
| 22 | (2026-12-02, ruling during seed-worst-case-fixture) A manifest page state must be one a stored seed can produce. `flows-table.error` and `viewport-compare.error` leave the manifest: a damaged `set.json` reads as not-found (404) and a damaged member graph is skipped, so the designed error panel appears only on an I/O error inside the reader. The read library's unit tests cover that panel, not capture. | planner |
| 23 | (owner, 2026-12-02) The whole flayr signed-out set is judged by the hosted model, once, after this plan's implementation and fix rounds have landed, from the screenshots the crawl stored (no new traffic to flayr). It amends decision 9 for that one story (flayr-judge-once) only: signed-out tiles, masked, no credential or query string. The USD 100 ceiling covers the whole plan including this run; calibration on fixtures still runs first, so the costly flayr session runs once on settled tooling. Findings go to a flayr record apart from Ariadne's own. | OWNER |
| 24 | (2026-12-02, ruling during capture-route-views) A capture root holds images from one build and one SimMan SHA; no mixed SHA. The 5c08eca root (SimMan 59fb947) stays as the first record. `sandbox-viewer-guide` captures a fresh root at the current pin covering all 18 views (the 15 route views again plus the viewer and guide views); capture needs no key, so this costs nothing but time. The baseline grade judges that fresh root. | planner |
| 25 | (2026-12-02, ruling during clean-checks-geometry review) Three contract clarifications: (1) `check-4` runs at `[phone, tablet]` in C9 `check_sizes` (`scenarios/ui-quality/thresholds.yaml`), matching `sticky_max_fraction`, so manifest, browser-inputs, scorecard and `geometry.spec.ts` agree. (2) `flow-detail`'s `.ov-box` buttons (46x7px) are a real defect owned by `mobile-flow-detail` (no `equivalent` exception in C1). (3) The `viewer-guide` family owns checks 2 and 3 on viewer and guide views; `geometry.spec.ts` registers `kind: route` views only, avoiding double recording when `sandbox-viewer-guide` serves them. `mobile-foundation` criterion 2 gets a check-2 carve-out matching criterion 3 for views whose check-2 failures belong to view stories (`app-graph`, `state-detail`, `flow-detail`). Viewer/guide check-2/3 size coverage against C9 is reconciled before `baseline-first-grade`. | planner |
| 26 | (2026-12-03, ruling during clean-checks-gesture-lazy review) Three clarifications to check 5 and its story: (1) page movement is judged as the visual viewport shows it (`visualViewport.pageTop`), and the first screen is the visual viewport's rectangle; where criterion 2 says `window.scrollY` it means that position. On a page that overflows sideways the two differ, and only the visual viewport is what the user sees. (2) The gesture is sent with `Input.dispatchTouchEvent`: `Input.synthesizeScrollGesture` with a touch source moves nothing in the headless Chromium this plan uses (confirmed by builder and reviewer). The story's design decision 1 names the old method and is superseded. (3) Criterion 8's list of files that may change also includes `test/ui-quality-thresholds.test.ts` and `ui/e2e/mobile/sweep.spec.ts`: both pinned `lazy_distance_px` to null, so measuring it has to edit them. A check-5 run at a size where a view has nothing to measure is skipped with a listed reason and never counts as holding. |
| 27 | (2026-12-03, ruling after clean-checks-gesture-lazy review round 2) How the scorecard reads a check run that measured nothing. (1) The suite record gains an optional list `not_applicable: [ { view, checks: ["check-<n>@<size>"], reason } ]`. Its producer writes an entry only from a run skipped with the `nothing-measured` annotation; no other skip may be written there. (2) In the gate (`decideGate`, `scripts/ui-quality/scorecard.ts`), an entry in `not_applicable` satisfies the coverage requirement for that check and size, and is never counted as holding: the scorecard lists it as `not applicable` with its reason, apart from held and failing. (3) The same check and size may not appear in both `covered` and `not_applicable`; the record is rejected. A C8 known-failure file that lists that view, check and size still reads as failing. (4) `check_sizes` is not narrowed per view: a view that later gains a gesture start is measured again without a contract change. (5) Owner: `baseline-first-grade` adds the reading to `scorecard.ts` and `test/ui-quality-scorecard.test.ts` (both join its file list) and the first suite-record producer writes the list. It must be in place before `regrade-round-1`. Why: the gate requires `check-5@tablet` for every view that lists check 5, and 12 views have nothing to start a gesture on at tablet. Without this they stay `not-evaluated` at every grade, or a grade story marks the skip as covered and the gate reads it as holding, which decision 26 forbids. |
| 28 | (2026-12-03, ruling after the sandbox-viewer-guide review) Four points. (1) Decision 25 point 3 is corrected: checks 2 and 3 on the viewer and guide views are owned by `viewer-guide-checks` (the viewer-guide known-failure family it produces); `sandbox-viewer-guide` only serves and captures those views and owes no checks. `geometry.spec.ts` registers route views only. (2) The size mismatch decision 25 left without an owner belongs to `viewer-guide-checks`: C9 runs check 2 at phone, tablet and tablet-landscape; the manifest lists these views at desktop and phone; the story measures target size at phone and text size at desktop-suite and phone. It reconciles the three (in `check_sizes`, the manifest or its own sizes) before `baseline-first-grade`, and says which it changed. (3) The sandbox host page gets a device-width viewport meta when the page has none (commit `4a8ab68`). It changes that page's layout at touch sizes and is accepted: without it the guide card is drawn at 0.4 scale. `viewer-guide-checks` and `guide-fixes` measure against a host page that has it. (4) A lane branch whose commit is named by a capture root, a build folder or a derived folder is integrated by a merge, never a rebase, so that commit stays reachable (`4a8ab68` names the fresh 18-view root). The earlier root `83a0ff88` was orphaned by a rebase; its folders are deleted. |

## Other changes to fold in

- **Architect comments 1 to 21**, in full, including:
  - `simman judge <image>`;
  - the sandbox script's four verbs, and fail-closed start;
  - one manifest of views feeding every consumer;
  - the key-leak allowlist with a canary test;
  - screenshots as untrusted input;
  - CPU and count based performance acceptance.
- **UI designer comments 1 to 14**, in full, including:
  - the anchors table;
  - the phone pattern per view;
  - the revised "clean" checks;
  - the chart viewer and guide client items.
- **Grill findings.** Address every one, or annotate it as accepted with a reason. Where a finding says a threshold is "to be set mid-run", name who sets it and when (default: the calibration or baseline story sets it and records it in the scorecard).
- **A wall-clock estimate** for one graded run, one browser-suite run and one fix round, marked as an estimate until measured by the first stories.
- **First stories.** They must check that Portunus resolves a vision key without a prompt, and record the current browser-suite duration.

## Escalations to record (the orchestrator writes these to cycle state)

- `security:plan-audit`, pre-exec, moderate (architect).
- `performance:audit`, post-exec, moderate (architect).
- `ui:major`, pre-exec, major (ui-designer): carried as the explicit mobile addendum story, because the trigger has no specialist phase in this Hive version.

## Release intent and retention

- `version_bump: minor`. `sidecar_retention: committed` (same as the previous plan).
