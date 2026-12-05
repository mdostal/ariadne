# Structured Outline: ui-quality-passes (rev 2)

**Epic:** ui-quality-passes · **Branch:** `feat/ui-quality-passes` · **Base:** commit `7567073` on `lane/merge-main`, plus the contrast-port commit `89f0e44` or its landed equivalent
**Inputs:** design-discussion.md rev 2, horizontal-plan.md, vertical-plan.md, research-brief.md, grill-record.md round 1, the planner's decisions, confirmations and rulings, the architect's outline review (34 comments) and the ui-designer's outline review (27 comments), the Ariadne tree at `7567073` and SimMan at `c7d8643`.

Revision 2 applies both outline reviews. Where they disagreed on a contract's shape it follows the architect; on design content it follows the ui-designer; on a shared number it takes the stricter. The revision record at the end lists where each comment landed.

This is the document story writers work from. Part 2 defines each shared contract once, lists the stories by step, then gives every one of the 63 up-front stories: id, step, dependencies, files, contracts, acceptance criteria, parallel marker and metric. The 14 placeholder stories get a sizing rule and an intake procedure in their place.

**Conventions.**

- Ariadne paths are relative to the repository root and were checked against `7567073`. `ui/` is byte-identical at `54d23a7` and `7567073`, so `ui/` line numbers hold. `src/` line numbers marked "re-pin" are from `54d23a7`.
- SimMan paths carry the prefix `simman:` and are relative to `/pantheon/code/simman/` at `c7d8643`.
- "(new)" marks a file that does not exist. Its name is a proposal the story may change, except where a contract fixes it.
- "Pass", "gate", "result", "view", "device size", "page state", "look" and "cell" keep the single meanings of the design discussion. "Lane", "track", "wave", "suite slot" and "checkpoint" keep those of the vertical plan. A check "holds" or "fails". The crawl-side contrast code is "the contrast stage".
- Parallel markers: `‖ bounded-slice` (the story owns the files listed), `‖ read-only` (writes only reports under `.pHive/` or images in scratch), `‖ variation` (one of several sibling stories from one template), or "serial" with its reason.
- Story size: low is under half a day, medium is half a day to a day or one unknown, high is one to two days or an unknown that can change the story's shape.
- Layout conditions are written one way in every story. **Phone layout** applies at `(max-width: 720px)`, for any pointer. **Tablet layout** rules apply from 721px to 1100px, the existing second breakpoint. **Target sizes** apply at 720px and under, or with a coarse pointer.

---

## Part 1: Executive Summary

**What we are building.** The product owner asked that Ariadne's own UI go through every quality pass and be graded: SimMan with "visual users", a mobile pass, a performance pass, and the other UI passes. The epic covers 18 views across three interfaces: 15 route views in `ui/`, the chart viewer's graph and table, and the guide client's card.

**Why it is two halves.** SimMan today reports only whether a flow succeeded. It has no personas, no rubric and no report file. So the tool half teaches SimMan to judge a stored screenshot against a rubric from a persona's point of view, through seven stacked PRs on one integration branch. The product half uses that grade beside deterministic checks to find and fix what is wrong, in at most two fix rounds.

**How feedback changed the approach.**

| Source | Change |
|---|---|
| Grill round 1 (31 findings) | "Pass" has one meaning. A view is a manifest entry. The grade no longer gates. Every threshold has a named story that sets it. Owner questions carry defaults |
| Architect, design review | Capture is separated from judging. `simman judge` scores stored images, five asks per image. One pinned integration branch. A four-verb, fail-closed sandbox. One manifest. Performance accepted on counts, bytes and CPU |
| UI designer, design review | Seven criteria with behavioural anchors. Five personas with prior knowledge. A phone pattern per view. Eleven deterministic "clean" checks. A mobile addendum written against real captures |
| TPM (H/V plans) | The first grade is narrow. One manifest file per view. Known-failure files. Keyboard assertions in new spec files. `mobile-foundation` moves shared CSS first. Source guards walk the tree. Three browser-suite slots |
| Architect, outline review | One version rule for every contract. A sizes table and a seed index. `simman judge --view --context`. Viewport-sized captures. A deny-all stub on look instances. One file per view and check for known failures. Findings in one committed file. A committed spend ledger. A judging-session runner owned by the proof. Calibration counted in images, about 30 seeded and 20 clean |
| UI designer, outline review | The viewer's digest score gets a neutral ramp, not the orange one. Two kinds of target-size exception. A phone spec per view. Shared card and sort rules in the shell. Per-view tasks in a persona. Page states in the applicability table. Two more seeded defect kinds. A guard for the animation rule. A mobile visual-QA story |
| Planner | Capture needs no key (the skip-verify flag in SimMan PR 3). The contrast stage is on. A performance-only instance may serve a local flayr copy. Both intake stories are serial. `security:impl-audit` rides on seven stories |

**Decisions now locked** (the planner's decisions and rulings, final for this plan):

1. A visual user is a persona that follows authored steps; its stored screenshots are judged from its point of view. It is not an autonomous explorer.
2. Five personas: `desktop-operator`, `first-visit-reviewer`, `phone-check-in`, `tablet-reviewer`, `low-vision`. Keyboard use is Playwright assertions. Dark mode is a capture condition; zoom is the `low-vision` persona's device size.
3. The gate per view is: every deterministic check and test listed for it holds, and no confirmed blocker or major finding is open. The grade advises.
4. SimMan runs from a pinned SHA of one append-only integration branch in `firefly-events/simman`. No merge to its `main` gates anything, and no `v*` tag is pushed.
5. Instances used for capture, judging and any SimMan run serve fixtures only. A performance-only instance may serve a read-only local copy of flayr data with no `screens/`. Look instances run a deny-all stub; act instances run the e2e stub.
6. Capture needs no key. Only judging sessions and SimMan smoke runs with vision steps hold one.
7. The first grade is narrow: SimMan PRs 1 to 5, two personas, five single-image criteria. The full-width grade arrives at the re-grade, from the kept unfixed build and the frozen, archived seed.
8. Performance scope is t-038, t-047, t-048 and t-049; t-051 only if its check holds. Acceptance is on counts and bytes. Timings are reported, never asserted.
9. "Nothing animates beyond the progress bar" stands, and a source guard enforces it. Polish is the non-motion list.
10. The chart viewer and guide client get narrow accessibility, phone and colour fixes; no rebuild. The viewer's digest score gets a neutral ramp labelled "digest score (uncalibrated)".
11. The contrast stage is on. Its report informs the readability cell and does not gate.
12. At most two fix rounds; leftovers go to triage. One epic, `version_bump: minor`, `sidecar_retention: committed`.

**Strategy.** Step 1 proves the whole judging path on one view and settles the unknowns that need a live run. Steps 2 and 3 store images of every view and judge them narrowly, while Step 4 builds the deterministic checks and budgets with no key, and Step 5 writes the mobile design against the stored images. Step 6 fixes by file ownership: shared rules first, then one story per view, beside four performance stories. Step 7 widens the grade and compares the fixed build with the unfixed one in a single session. Step 8 takes only failed checks and confirmed findings. Step 9 commits the before-and-after scorecard.

```
PRODUCT GOALS:
  Success metrics:
    - 18 views on one committed scorecard with baseline and final medians and ranges
    - every view reads "gate met" or "ended with leftovers", with failing checks named
    - known-failure files: the count recorded at the end of Step 4 reaches 0 or a triage id each
    - states-table HTML bytes and DOM nodes at 5,000 states within 10% of one page of rows
    - graph layout runs on a second visit: 0; bytes hashed on a warm request: 0;
      graph parses per compare view: one per snapshot
    - total vision spend under USD 100, summed from a committed ledger
  Non-goals: SimMan as a scoring family for other apps; access from a real phone; crawler and
    queue items t-045, t-046, t-050; Epic 2 wireframe-only views; rebuilding the chart viewer;
    merging the two graph interfaces; a third fix round
  Stakeholders: the product owner (addendum sign-off, final scorecard, spend ceiling, the viewer's
    colour encoding); whoever owns the chart viewer and guide client (changes described in the
    PR); SimMan's users (public PRs)
```

---

## Part 2: Detailed Approach

### 2.1 Shared contracts

Each contract has one owner story. A story that needs a new field asks the owner for it.

**The version rule, for every contract file.** Each carries `schema: 1`. A reader rejects an unknown schema and an unknown key. A field added later is optional with a default. Any other change bumps `schema` and is made by the owner story.

#### C15. Sizes table

- **File:** `scenarios/ui-quality/sizes.yaml` (new). **Owner:** `view-manifest`. **Readers:** every contract and tool that names a size.
- These ids are the only size names used in C1, C3, C5, C8, C9 and C13.

| id | Width x height | Scale | Input | Used for |
|---|---|---|---|---|
| `desktop` | 1440x900 | 1 | mouse | capture; desktop personas; tree and modes specs |
| `desktop-suite` | 1280x720 | 1 | mouse | the existing browser suite and the keyboard specs |
| `phone` | 390x844 | 2 | touch | capture; `phone-check-in`; every "clean" check |
| `tablet` | 768x1024 | 2 | touch | capture; `tablet-reviewer`; every "clean" check |
| `tablet-landscape` | 1024x768 | 2 | touch | check 2 only |
| `half-window` | 720x900 | 1 | mouse | capture; checks 1, 9 and 10 |
| `reflow` | 320x844 | 2 | touch | check 1 only |
| `zoom` | 720x450 | 2 | mouse | `low-vision` (a stand-in for 200% zoom on 1440x900) |

#### C16. Seed index

- **File:** `seed-index.json` inside the frozen seed. **Owner:** `sandbox-seed-freeze`. **Readers:** the manifest loader, capture, the sweep, the performance scripts.
- It maps a set name, then a page-state key, to route parameters. Without it `{snapshotId}`, `{setId}`, `{stateId}`, `{flowId}`, `{target}` and a job id cannot be resolved.
- The seed has a `home/` tree as well as `runs/`, because the `job`, `progress` and `priorities` views read `ARIADNE_HOME`.
- **Clock-dependent page states.** `ui/lib/job-health.ts:12` compares a job's heartbeat with `Date.now()`, so a frozen "running" job turns into "not responding". Captured and judged page states use only entries marked `clock: static` (terminal and stale jobs). An entry marked `clock: restamped` has its heartbeat rewritten by `start`; only act runs and smoke runs use those.

```json
{ "schema": 1, "seed_id": "…",
  "sets": { "worst-case": {
    "states-table.loaded": { "params": { "snapshotId": "…" }, "clock": "static" },
    "job.failed":          { "params": { "id": "…" }, "clock": "static" },
    "job.running":         { "params": { "id": "…" }, "clock": "restamped" } } } }
```

#### C1. View manifest entry

- **File:** `scenarios/ui-quality/views/<view>.yaml` (new), one file per view. **Owner:** `view-manifest`. **Readers:** capture, the sweeps, performance scripts, scorecard, and each view's fix story, which owns its own file from Step 6.
- **Loader:** `scripts/ui-quality/manifest.ts` (new). It validates cross-references: size ids against C15, page-state keys against C16, budget ids against C11, exception rules against C9. A cross-reference whose target file does not exist yet is reported as "not yet checkable", not as valid.
- **The 18 ids:** `home`, `set`, `features`, `flows-table`, `flow-detail`, `suggestions`, `viewport-compare`, `states-table`, `state-detail`, `app-overview`, `app-graph`, `progress`, `job`, `priorities`, `not-found`, `viewer-graph`, `viewer-table`, `guide-card`.
- **Personas are not listed here.** C2's applicability table alone says which persona sees which view.
- **A scroll stop** `f` means scroll position `f × (scrollHeight − clientHeight)`. In file names and in C4 a stop is its index in the list, not the fraction.
- **Where a check runs.** At the sizes C9's `check_sizes` gives for it; where C9 is silent, at every size the entry lists.
- **What the gate covers.** The numbered checks in `checks`, and the tests in `tests` (keyboard, tree, modes, and each budget). A view's gate is `met` only when all of them hold.
  A budget row whose `value` is `null` is reported, not asserted (C11): it needs no coverage and cannot hold a gate. A budget id the entry lists with no row in `budgets.json` gives the view `not-evaluated` (scorecard-builder review, 2026-12-02).
- **Exceptions.** `rule` names a key of C9's `exception_rules`. `equivalent` means the target is exempt because an equivalent control exists; `mirror` names the selector whose targets are measured in its place. Links inside a sentence are a global rule in C9 and are not listed per view.
- **The three non-route entries.** `viewer-graph` and `viewer-table` list checks 1, 2, 3, 7 and 8. `guide-card` lists checks 1, 2, 3 and 7.

```yaml
schema: 1
id: state-detail
kind: route                        # route | viewer | guide
source: ui/app/snapshots/[id]/states/[stateId]/page.tsx
route: /snapshots/{snapshotId}/states/{stateId}
seed: worst-case
page_states: { loaded: state-detail.loaded, not-measured: state-detail.not-measured }
primary: ".state-detail"           # what check 11 treats as the primary content
scroll_stops: [0, 0.5, 1]
sizes: [desktop, phone, tablet, half-window]
checks: [1, 2, 3, 5, 6, 7, 8, 9, 10, 11]
tests: [tree, modes]
exceptions:
  - { check: 2, selector: ".ov-box", rule: equivalent, mirror: ".items-scroll .item-ref" }
budgets: []
```

#### C2. Rubric file

- **File:** `scenarios/ui-quality/rubric.yaml` (new). **Schema owner:** SimMan, `simman-pr5-judge-stored-image`. **Content owner:** `rubric-core-two-personas`, then `roster-full-act-scenarios`. **Readers:** the judge, the scenario generator, the scorecard.
- **Criterion ids are a fixed list:** `clarity`, `findability`, `hierarchy-density`, `cleanliness`, `readability`, `touch-comfort`, `feedback-recovery`.
- **Anchors are copied verbatim** from design section 3.2. The example below is shortened and illustrative only.
- **`note`** says what to ignore. Cleanliness: "judge as if all text were placeholder". Readability and touch comfort: "do not estimate pixel sizes or contrast ratios; judge truncation, wrapping, crowding and reach". That is how measured values lead: size and contrast come from checks 2 and 3, axe and the contrast report, and the scorecard prints them beside these two cells.
- **`needs`** is a list. `single-image`: the judge gets one image. `before-after`: the generator must take a pair around a write on an act run, and the judge gets both with roles. `state-page`: the criterion applies only to a view's empty, error, stale or job page states.
- **`stops`** is `first` or `all`. Clarity, findability and hierarchy are anchored on the first screen and are asked at stop 0 only.
- **Severity** is defined here, tied to the anchors. The judge assigns it and the gate reads it.
- **Applicability** is keyed by view, then page state, then persona. The model never chooses it; every "n/a" is the absence of an entry. A view with no task for a persona (C3) has no findability entry for that persona. The three non-route views list only `desktop-operator` and `phone-check-in`, with cleanliness, readability and, on the phone, touch comfort.
- **`conditions`** holds the dark sweep. The rubric hash is the SHA-256 of the file's bytes.

```yaml
schema: 1
scale: { min: 1, max: 5 }
criteria:
  - id: findability
    question: "Is the next step toward this user's task visible and recognisable as a control?"
    note: "Judge the first screen only."
    needs: [single-image]
    stops: first
    anchors: { 1: "…", 3: "…", 5: "…" }       # verbatim from design 3.2
severity:
  blocker: "evidence for a 1"
  major:   "evidence for a 2 or 3"
  minor:   "evidence for a 4"
conditions:
  dark: { persona: desktop-operator, criteria: [cleanliness, readability] }
applicability:
  states-table:
    loaded:
      desktop-operator: [findability, hierarchy-density, cleanliness, readability]
      phone-check-in:   [findability, hierarchy-density, cleanliness, readability, touch-comfort]
    empty:
      desktop-operator: [feedback-recovery]
```

#### C3. Persona file

- **File:** `scenarios/ui-quality/personas/<id>.yaml` (new). **Schema owner:** `simman-pr5-judge-stored-image`, because `simman judge --persona` exists from PR 5; `simman-pr7-personas` adds the run-time use. **Content owner:** as C2.
- The persona enters the judge prompt as a header only. Criterion questions are identical across personas.
- `goal` is one sentence. `tasks` gives one sentence per view; findability is judged against it.
- A persona has no condition. The dark sweep is a capture condition (C5) named in C2. The `low-vision` persona's zoom is its size.

```yaml
schema: 1
id: phone-check-in
who: "An operator away from the desk"
knowledge: returning               # new | returning
goal: "Check on a crawl without a desk"
tasks:
  progress: "See whether the crawl is still running"
  job: "Cancel or requeue this job"
  states-table: "Open the top-ranked state"
size: phone                        # id from C15
device: "390x844@2,touch"          # the SimMan device string; must agree with size
point_of_view: "You know Ariadne well and are using it one-handed on a phone."
storage_state: null                # optional
```

#### C4. Judge report

- **Command:** `simman judge <image>... --rubric <file> --persona <file> --view <id> --page-state <key> --context <json> --build-id <sha> [--asks N] [--report <file>]`. `--view` and `--page-state` select the applicability row. `--context` is copied into the report verbatim.
- **Produced by:** `simman judge` and the look step, one JSON file per subject image and persona. **Owner:** `simman-pr5-judge-stored-image` (a draft in `simman-branch-proto-judge`). **Readers:** scorecard builder, calibration, intake.
- **Image paths** are relative to the capture root of the build, the same base C5 uses. An image's identity is its SHA-256.
- **`prompt_hash`** is the hash of the prompt template alone, without rubric or persona text. `rubric_hash` and `persona_hash` cover those.
- **`scores`** has one entry per ask, `null` when that ask was invalid. The median of an even number of valid asks is the lower of the two middle values.
- **Findings** from all asks are kept, each with its `ask` index. A finding **counts** when the same criterion has a finding at major or worse in at least three of five asks, or in a majority of the valid asks when fewer than five are valid. Counted findings are listed apart.
- `status` is `scored` or `unscored`. A reply that is not strict JSON is never turned into a number. A `scored` cell has at least `min_valid_asks` (C10) valid asks; the scorecard refuses one that has fewer.
- **Optional and draft fields** (scorecard-builder review, 2026-12-02). `session_id` is an optional key (the session runner adds it). The draft shape `judge-session.ts` writes before `simman-pr5-judge-stored-image` (no `counted_findings`, a `null` `scroll_stop` or `build_sha`) is accepted only for a scorecard of kind `baseline`, where the header counts each draft case; a `regrade` or `final` scorecard refuses it.

```json
{ "schema": 1, "session": "baseline-first-grade", "judged_at": "2026-12-03T10:00:00Z",
  "images": [ { "role": "subject", "path": "states-table/loaded/phone/light/0.png", "sha256": "…" } ],
  "view": "states-table", "page_state": "loaded",
  "context": { "size": "phone", "scroll_stop": 0, "condition": "light", "build_sha": "…" },
  "persona": "phone-check-in", "persona_hash": "…",
  "simman_sha": "…", "prompt_hash": "…", "rubric_hash": "…",
  "model": { "requested": "…", "reported": "…" },
  "request": { "temperature": null, "thinking": null, "max_output_tokens": 2048, "structured_output": true },
  "cells": [ { "criterion": "cleanliness", "scores": [3, 3, null, 3, 4], "median": 3, "range": [3, 4],
               "valid_asks": 4, "status": "scored" } ],
  "findings": [ { "ask": 0, "criterion": "cleanliness", "severity": "major",
                  "region": "top right, sort controls", "text": "…" } ],
  "counted_findings": [ { "criterion": "cleanliness", "severity": "major", "asks": [0, 1, 3] } ],
  "usage": { "calls": 5, "retries": 0, "input_tokens": 0, "output_tokens": 0 } }
```

Image roles are `subject`, `before` and `after`. Pairs arrive in Step 7.

#### C5. Run report and capture index

- **Run report:** written by `simman run --report <file>`. **Owner:** `simman-pr3-report-evidence`. **Readers:** the capture runner, intake.
- Only allowlisted fields are written: `schema`, `scenario`, `result` (overall), `simman_sha` (from `--build-id`), model names per role, `device`, `read_only`, `skip_verify`, and per step `action`, `result`, `basis`, `screenshot`, `console[]`, `page_errors[]`, `failed_requests[]`, `blocked[]`, `timing_ms`. `usage` is absent before PR 4. Never a key, an environment variable or an unredacted query string.
- A step screenshot is viewport-sized and stored in `<report>.steps/NN.png`.
- **Image kind.** PR 3 adds a viewport option to `capture`. Every judged image is viewport-sized at a scroll stop, so Step 2 captures, Step 7 looks and calibration images are the same kind. Each capture also stores one full-page image, `full.png`, for the addendum and visual QA; it is never judged.
- **Path scheme:** `<view>/<page_state>/<size>/<condition>/<stop>.png`, where condition is `light` or `dark`.
- **Capture index:** `index.json` at the capture root. **Owner:** `capture-route-views`.

```json
{ "schema": 1, "build_sha": "…", "seed_id": "…", "simman_sha": "…", "captured_at": "…",
  "manifest_sha256": "…", "mode": "look", "data": "fixture",
  "sizes": { "phone": { "width": 390, "height": 844, "scale": 2, "touch": true } },
  "images": [ { "path": "states-table/loaded/phone/light/0.png", "sha256": "…", "kind": "viewport",
                "view": "states-table", "page_state": "loaded", "size": "phone",
                "condition": "light", "scroll_stop": 0 } ] }
```

#### C6. Sandbox state file

- **File:** `<instance>/state.json`. `scripts/ui-sandbox.sh start` writes it and prints its path; `stop` deletes it. **Owner:** `sandbox-start-fail-closed`, extended by the three later sandbox stories. **Readers:** capture, the sweeps, the A/B harness, the session runner, every smoke run.
- A consumer takes the base URL from this file only, and checks liveness first: the `pid` is alive and a GET of `base_url` returns 200.
- **`mode`** is `look`, `act` or `perf`. In `look` and `perf` the binary is a deny-all stub that exits non-zero and spawns nothing. In `act` it is the e2e stub. Each build directory holds its own copy of both stubs.
- **`data`** is `fixture` or `local-real`. `local-real` is allowed only in `perf` mode. `capture.ts`, the session runner and every SimMan invocation refuse an instance whose `data` is not `fixture`.
- **`seed_id`** is a hash over the seed's file hashes. `start` verifies the seed against it.
- **Ports.** Sandbox instances take 3310 to 3399 under a lock, or the port given by `start --port N`, so a crawl's origin survives a restart. The browser suite's slots take 3301 to 3309, three ports per slot. Port 3200 is never used.
- In Step 1, `build_sha`, `build_dir`, `seed_id` and the three URLs at the end are `null`.

```json
{ "schema": 1, "instance": "/pantheon/scratch/ariadne/ui-sandbox/i-3312",
  "base_url": "http://127.0.0.1:3312", "port": 3312, "pid": 41234, "pgid": 41234,
  "started_at": "2026-12-02T09:00:00Z", "mode": "look", "stub": "deny-all", "data": "fixture",
  "build_sha": "…", "build_dir": "/pantheon/scratch/ariadne/ui-sandbox/builds/<sha>",
  "seed_id": "…", "home": "<instance>/home", "runs": "<instance>/runs",
  "viewer_url": null, "guide_url": null, "guide_host_url": null }
```

#### C7. SimMan pin

- **File:** `scenarios/ui-quality/simman.pin` (new). One line: a 40-character SHA on the integration branch. **Owner:** the SimMan track, which writes it in order. **Readers:** every capture and judging session.
- **The integration branch is append-only.** PR branches may be restacked after review; the integration branch only gains commits, so a SHA a baseline was judged at is never orphaned.
- A session refuses to start when the worktree's SHA differs from the pin, or when the worktree is dirty.
- SimMan learns its SHA from the wrapper, which passes `--build-id <sha>` after checking the pin. SimMan does not shell out to git.
- A scorecard records two SimMan SHAs, one for capture and one for judging, because the pin moves between them.

#### C8. Known-failure file

- **File:** `ui/e2e/known-failures/<family>/<view>.<check-id>.json` (new), one file per view and check. Families: `sweep`, `geometry`, `gesture-lazy`, `keyboard`, `a11y-tree`, `viewer-guide`. **Owner of the mechanism:** `mobile-projects-harness`. A check story writes only its own family's folder. A fix story deletes the files for its view and its checks.
- `check` is `check-1` to `check-11`, or a test id such as `keyboard.tab-order`, `tree.landmarks` or `viewer.axe`. `scheme` is `light`, `dark` or `null`, and is set for check 7.
- **Rule:** while the file exists the named check is expected to fail at the listed sizes. The run fails if it holds there while the file exists. With no file, a failing check fails the run.

```json
{ "schema": 1, "family": "geometry", "view": "flows-table", "check": "check-4",
  "sizes": ["phone"], "scheme": null, "fix_story": "mobile-flows-table",
  "recorded": "2026-12-02", "note": "sticky column forced to 12rem" }
```

#### C9. Check thresholds

- **File:** `scenarios/ui-quality/thresholds.yaml` (new). **Owner:** `mobile-projects-harness` creates it with the design discussion's values; `clean-checks-gesture-lazy` sets `lazy_distance_px`; `mobile-foundation` replaces the values with the addendum's and, in the same story, re-records the C8 files against the new values. **Readers:** the "clean" check specs and the loader.
- A reader that meets a `null` threshold skips that test and lists it as skipped. A skipped test never counts as holding.
- **Exception rules.** `inline-link` is global: an anchor with `display: inline` whose parent block holds other text takes the 24px minimum. `equivalent` is per view, in C1.
- **Check 9** exempts `.ov-box` (the controls it marks nest) and sticky headers measured at scroll position 0. **Check 10** allows no clipped text in the phone and tablet projects; a `title` attribute counts as a way to read the text only with a fine pointer.

```yaml
schema: 1
source: design-discussion-3.5      # becomes: mobile-addendum
target_min_px: 44
target_gap_px: 8
text_min_rem: 0.75
control_text_min_px_touch: 16
sticky_max_fraction: { phone: 0, tablet: 0.34 }
scroll_owners_max_phone: 1
chrome_max_fraction_phone: 0.40
map_max_fraction_phone: 0.60
lazy_distance_px: null              # set by clean-checks-gesture-lazy
exception_rules:
  inline-link: { min_px: 24, scope: global }
  equivalent:  { measure: mirror, scope: per-view }
check_sizes:
  check-1:  [phone, tablet, reflow, half-window]
  check-2:  [phone, tablet, tablet-landscape]
  check-5:  [phone, tablet]
  check-9:  [phone, tablet, half-window]
  check-10: [phone, tablet, half-window]
  check-11: [phone]
```

#### C10. Calibration set, reference and judge settings

- **Files:** `scenarios/ui-quality/calibration/set.yaml` and `scenarios/ui-quality/calibration/reference.json` (new; owners `calibration-set` and `calibration-run`), and `scenarios/ui-quality/judge-settings.yaml` (new; owner `calibration-run`). **Readers:** every judging session, the scorecard.
- **Size:** about 30 seeded images and about 20 clean ones. Images are viewport-sized at stop 0, the same kind as graded ones.
- **Kinds the model is meant to judge:** clipped text, sideways overflow, overlapping controls, primary control removed (findability), chrome filling the first screen (hierarchy). Step 7 adds two: legend and "relative" tag removed (clarity), and a before-and-after pair with no visible change (feedback). **Measured kinds, reported apart and outside the bar:** 20px targets and low contrast.
- **One live injection pair:** an image carrying instruction text and its clean twin. Their scores must agree.
- **A clean reference** is an image the ui-designer has confirmed has no blocker or major defect. A phone capture of the unfixed UI is not clean.
- **"Caught":** the median on the entry's named criterion is at or under its `max_score`. **"False alarm":** a clean image with at least one counted finding at blocker or major. Region text decides neither.
- **`reference.json`** holds the chosen judge's per-image medians. A session's re-judge of the set is "inside tolerance" when the bar still holds and no more than `recal_tolerance.max_status_changes` images change their caught or false-alarm status.
- **If the reported model version changes mid-session,** the session stops and is re-judged from the start.

```yaml
# set.yaml (one entry)
- { id: cal-07, image: images/cal-07.png, sha256: "…", kind: seeded, judged: true, size: phone,
    defect: sideways-overflow, expect: { criterion: cleanliness, max_score: 2 } }
# judge-settings.yaml
schema: 1
judge: { provider: "…", model: "…", reported_version: "…" }
request: { temperature: null, thinking: null, max_output_tokens: 2048, structured_output: true }
asks: 5
retries: 3
min_valid_asks: 3
rejudge_unscored_fraction: 0.05
change_rule: "medians differ and ranges do not overlap"
usable_if: { min_caught_fraction: 0.80, min_caught_fraction_per_kind: 0.50,
             max_false_alarms: 2, of_clean_images: 20 }
recal_tolerance: { max_status_changes: 3 }
on_model_version_change: stop-and-rejudge
prices: { as_of: "2026-12-02", input_usd_per_mtok: null, output_usd_per_mtok: null }
cost_per_image_usd: null            # measured by calibration-run
```

#### C11. Performance budgets

- **Files:** `scripts/perf/budgets.json` (new) and `docs/ui-quality/perf-baseline.md` (new). **Owner:** `perf-baseline-budgets`. **Readers:** the four performance fix stories, the loader, the scorecard.
- Every row has one shape: `id`, `metric`, `view`, `comparator`, then `value` or `reference` with an optional `factor`, then `seed`, `at_states` and `asserted_in`. A row whose `value` is `null` is reported, not asserted.
- **The 5,000-state set** is `synthetic-5000`. `perf-baseline-budgets` owns it and builds it from the fixture seed, so the budget specs still run when the flayr copy is gone. It is too large for the suite's per-run root, so the budget specs run against a `perf` sandbox instance, as the sweep does.
- `one-page` means the same view on the same seed at one page of rows.

```json
{ "schema": 1, "budgets": [
  { "id": "states-html-bytes", "metric": "html_bytes", "view": "states-table", "comparator": "<=",
    "reference": "states-html-bytes@one-page", "factor": 1.10, "seed": "synthetic-5000",
    "at_states": 5000, "asserted_in": "ui/e2e/perf/states-budget.spec.ts" },
  { "id": "states-dom-nodes", "metric": "dom_nodes", "view": "states-table", "comparator": "<=",
    "reference": "states-dom-nodes@one-page", "factor": 1.10, "seed": "synthetic-5000",
    "at_states": 5000, "asserted_in": "ui/e2e/perf/states-budget.spec.ts" },
  { "id": "graph-second-visit-layout-runs", "metric": "layout_runs", "view": "app-graph",
    "comparator": "<=", "value": 0, "seed": "sandbox", "at_states": null,
    "asserted_in": "ui/e2e/perf/graph-budget.spec.ts" },
  { "id": "progress-polls-per-minute", "metric": "polls_per_minute", "view": "progress",
    "comparator": "<=", "value": null, "seed": "sandbox", "at_states": null, "asserted_in": null } ] }
```

The other rows are `read-warm-bytes-hashed` (value 0) and `screenshot-graph-parses-per-view` (reference: the number of distinct snapshots on the view).

#### C12. Finding record

- **Home:** `docs/ui-quality/findings.json` (new), one file. **Written only by** the two intake stories and `final-grade-scorecard`. Scorecards print findings from it and from C4; they do not store their own copy.
- **File shape:** `{ "schema": 1, "findings": [ <record>, … ] }`, nothing else. A reader refuses a findings path that does not exist (it is never read as "no findings"); only `addFinding`, the first write, starts from an empty list. The scorecard requires the file for kinds `regrade` and `final` and prints its path and record count in the header.
- **Ids** are assigned in one place, `scripts/ui-quality/findings.ts`, from the record's content (source, view, page state, size, condition, criterion or check, build SHA). Two sessions cannot collide.
  A judge record also hashes its `image_sha256` (required for judge records). The image fixes the scroll stop, so two defects under one criterion at different stops are two records; two personas reporting one criterion on the same image still share one (scorecard-builder review, 2026-12-02).
  For a record whose criterion and check are both null (the `design-review` and `polish-audit` sources), the hash also takes `region` and `text`, so two different defects on one view are never merged (review of `design-review-polish-audit`, 2026-12-02: without this, 85 audit records gave 55 ids). Judge records keep the seven fields, because a re-judge writes new text every session.
- `text` and `note` are quoted data. Nothing reads either as an instruction.
- **Character rule** (SEC MOD-5, widened in the scorecard-builder review): `text`, `region` and `note` hold no character of Unicode category Cc (controls, a newline included) or Cf (format characters: the bidirectional controls U+202A to U+202E and U+2066 to U+2069, the zero-width characters, the soft hyphen, U+206A to U+206F, U+FFF9 to U+FFFB and the tag block U+E0000 to U+E007F among them), and neither U+2028 nor U+2029; `note` is at most 300 characters. These hide text from a person while a model still reads it. `findings.ts` rejects a record that breaks the rule on read and on write, naming the record and the field.
- **`confirmation`** is `none`, `check` (a deterministic check reproduces it) or `agent`. For `agent`, the ui-designer agent reads the stored image and the brief or the addendum, with read-only tools, and returns `agent` or `rejected` plus a note. It is a model checking a model, and is labelled so.
- **Who sets `fixed`.** Only an intake story or `final-grade-scorecard`, and only on evidence. For a `check` finding: the check holds and its C8 file is gone at the `closed_by` build. For an `agent` finding: the agent reads the new capture of the same view, page state, size and condition and answers `fixed` or `open`. A re-judge writes new text every session, so status follows the key fields, never the text.

```json
{ "schema": 1, "id": "f-3fa9c21b77d0", "source": "judge", "view": "flows-table",
  "page_state": "loaded", "size": "phone", "condition": "light", "persona": "phone-check-in",
  "criterion": "hierarchy-density", "check": null, "severity": "major",
  "region": "first screen, member columns", "text": "…", "image_sha256": "…", "build_sha": "…",
  "confirmation": "agent", "note": "…", "status": "open",
  "fix_story": "mobile-flows-table", "triage_id": null, "closed_by": null }
```

`source` is one of `judge`, `check`, `design-review`, `polish-audit`, `visual-qa`, `tree`, `keyboard`. `status` is `open`, `fixed`, `triaged` or `rejected`.

`size` and `condition`: a `judge` or `check` record has a C15 size and `light` or `dark`. A report source (`design-review`, `polish-audit`, `visual-qa`, `tree`, `keyboard`) may also have `size: null`, and `condition: null` or `reduced-motion`, for a defect no capture reproduces (the audit reports use these). A `fixed` record names its `closed_by` build and a `triaged` record its `triage_id`.

#### C13. Scorecard

- **Files:** `docs/ui-quality/scorecard-<baseline|regrade|final>.md` and a `.json` beside each (new). **Owner:** `scorecard-builder` (the tool); the three grade stories (the files).
- **Header:** build SHAs; seed id; the two SimMan SHAs (capture and judge); prompt, rubric and persona hashes; reported model version; judge settings; the browser-suite run at each build SHA; the sizes tested, with the words "emulation only"; spend to date; upstream changes listed as "not this epic's change".
- **Gate per view:** `met`, `leftovers` or `not-evaluated`. The first scorecard may be `not-evaluated`, because `baseline-first-grade` does not wait for Step 4.
- **Where check results come from:** with a green suite at the build SHA, the failing checks are exactly the C8 files present at that SHA.
- **Cells** are keyed by view, page state, persona, criterion and condition. Across scroll stops a cell reports the lowest per-image median and names the stop. Nothing is averaged.
- Each cell with a paired comparison has `changed` and `direction` (`better`, `worse` or `none`), by the change rule in C10.
- Beside each readability and touch-comfort cell: the measured values from checks 2 and 3, axe and the contrast report, or "not yet measured".
- **Also:** unscored cells, the calibration re-judge result, findings from C12, triage ids.
- **Gate inputs** (scorecard-builder review, 2026-12-02). A view is `not-evaluated` when the build has no suite record, its suite record did not hold, no known-failure folder was given for the build, a budget of the entry has no row (C1), or the suite record does not cover the view: every check of its C1 entry at every size it runs at (C9 `check_sizes`, else the entry's sizes), every test, and every asserted budget.
- **The builder's own input formats** (each `schema: 1`; unknown keys and schemas are refused):

  | Input | Shape | Produced by |
  |---|---|---|
  | Suite record (`--suite`, one per build) | `{ schema, build_sha, recorded, configs: [ { config, held } ], covered: [ { view, checks: ["check-<n>@<size>"], tests: ["<test or asserted budget id>"] } ] }`; it held when every config held | The grade story that runs the scorecard at that build, from its browser-suite run: `regrade-round-1` and `final-grade-scorecard` (`baseline-first-grade` where a suite run exists at the baseline SHA; otherwise none, and the gates read `not-evaluated`) |
  | Calibration re-judge (`--calibration`) | `{ schema, session, bar_holds, status_changes, inside_tolerance }` | The grading session of each grade story (`baseline-first-grade`, `regrade-round-1`, `final-grade-scorecard`), from its re-judge of the calibration set against `reference.json` |
  | Measured values (`--measured`) | `{ schema, values: [ { view, page_state, size, condition, name, value } ] }` | None yet. Readability and touch-comfort cells read "not yet measured" until a story writes this file from checks 2 and 3, axe and the contrast report (`a11y-contrast-stage-report`'s output is the likely source) |
  | Upstream changes (`--upstream`) | `{ schema, changes: [ { sha, summary } ] }`; each printed as "not this epic's change", the summary as quoted data | `regrade-round-1` and `final-grade-scorecard`, from the commits under ui/, src/viewer/ and src/guide-client/ since the baseline SHA |

```json
{ "view": "flows-table", "gate": "leftovers", "failing": ["check-4@phone"],
  "cells": [ { "page_state": "loaded", "persona": "phone-check-in", "criterion": "hierarchy-density",
               "condition": "light",
               "baseline": { "median": 2, "range": [2, 3], "stop": 0 },
               "current":  { "median": 4, "range": [3, 4], "stop": 0 },
               "changed": true, "direction": "better" } ] }
```

#### C14. Spend ledger

- **File:** `docs/ui-quality/spend-ledger.jsonl` (new), committed, one line per session or smoke run. **Owner:** `proof-grade-home` writes the first line and the code that appends; every judging story and every SimMan smoke run appends.
- No cumulative figure is stored. A reader sums the lines under a lock.
- **Rule:** a session computes its projected cost from `cost_per_image_usd`, sums the ledger, and refuses to start if the total would exceed the ceiling, or if the ledger is missing.
- Before PR 4 no adapter returns tokens, so those lines carry `estimated: true`.

```json
{ "schema": 1, "ts": "2026-12-02T10:00:00Z", "story": "proof-grade-home", "kind": "judge",
  "provider": "…", "model": "…", "calls": 5, "input_tokens": 0, "output_tokens": 0,
  "usd": 0.0, "estimated": true }
```

`kind` is `smoke`, `calibration` or `judge`. Capture makes no vision call and writes no line.

#### C17. Two shared procedures

**The SimMan smoke run.** Every SimMan story ends with "smoke run; the pin moves". It means exactly this, run by `scripts/ui-quality/simman-smoke.ts` (new; owner `proof-grade-home`):

1. `npm test` holds in the integration worktree at the candidate SHA.
2. A sandbox instance is started in the mode the story names, with `data: fixture`.
3. The story's scenario, `scenarios/ui-quality/smoke/<story>.yaml` (new), runs against the instance's base URL.
4. The run counts as succeeded when the exit code is 0 and the truth the story names holds.
5. A ledger line of kind `smoke` is appended.
6. Only then does a commit in Ariadne move the pin to that SHA.

Each PR story names its base branch: PR 1 is based on `main`, and PR n on PR n−1's branch. The integration branch takes each in order and is never rewritten.

**The judging session.** `scripts/ui-quality/judge-session.ts` (new; first version by `proof-grade-home`) is the only code that holds the vision key. It checks the pin and a clean worktree, refuses a capture index whose `data` is not `fixture`, pre-checks the ledger, resolves the key from Portunus into the child process only, walks the capture index against C2's applicability, writes one C4 file per image and persona, and stops if the reported model version changes.

---

### 2.2 Story index by step

63 stories are written up front. 14 are placeholders. P0 and P-post are specialist phases, not stories.

| Step | Story | Size | Depends on | Parallel |
|---|---|---|---|---|
| 1 | `epic-base-and-timing` | low | none | serial |
| 1 | `simman-branch-proto-judge` | medium | P0 | ‖ bounded-slice |
| 1 | `sandbox-start-fail-closed` | medium | `epic-base-and-timing` | ‖ bounded-slice |
| 1 | `e2e-per-lane-ports` | medium | `epic-base-and-timing` | ‖ bounded-slice |
| 1 | `proof-grade-home` | medium | `simman-branch-proto-judge`, `sandbox-start-fail-closed` | serial |
| 2 | `simman-pr1-provider-fix` | medium | `proof-grade-home` | ‖ bounded-slice |
| 2 | `simman-pr2-read-only` | medium | `simman-pr1-provider-fix` | ‖ bounded-slice |
| 2 | `simman-pr3-report-evidence` | high | `simman-pr2-read-only` | ‖ bounded-slice |
| 2 | `sandbox-build-by-sha` | medium | `sandbox-start-fail-closed` | ‖ bounded-slice |
| 2 | `seed-worst-case-fixture` | medium | `epic-base-and-timing`, `sandbox-start-fail-closed` | ‖ bounded-slice |
| 2 | `sandbox-seed-freeze` | medium | `sandbox-build-by-sha`, `seed-worst-case-fixture`, `view-manifest` | ‖ bounded-slice |
| 2 | `view-manifest` | medium | `epic-base-and-timing` | ‖ bounded-slice |
| 2 | `capture-route-views` | medium | `simman-pr3-report-evidence`, `sandbox-seed-freeze`, `view-manifest` | ‖ bounded-slice |
| 2 | `sandbox-self-crawl` | medium | `sandbox-seed-freeze` | ‖ bounded-slice |
| 2 | `sandbox-viewer-guide` | medium | `sandbox-seed-freeze`, `capture-route-views` | ‖ bounded-slice |
| 3 | `simman-pr4-provider-shape-judge-role` | high | `simman-pr3-report-evidence` | ‖ bounded-slice |
| 3 | `simman-pr5-judge-stored-image` | high | `simman-pr4-provider-shape-judge-role` | ‖ bounded-slice |
| 3 | `rubric-core-two-personas` | medium | `proof-grade-home`, `view-manifest` | ‖ bounded-slice |
| 3 | `calibration-set` | medium | `sandbox-seed-freeze`, `rubric-core-two-personas` | ‖ bounded-slice |
| 3 | `scorecard-builder` | medium | `proof-grade-home`, `view-manifest` | ‖ bounded-slice |
| 3 | `calibration-run` | medium | `simman-pr5-judge-stored-image`, `calibration-set` | serial |
| 3 | `baseline-first-grade` | medium | `calibration-run`, `capture-route-views`, `sandbox-viewer-guide`, `scorecard-builder`, `ledger-reservation-rule`, `triage-and-judge` (decision 32) | serial |
| 4 | `mobile-projects-harness` | medium | `e2e-per-lane-ports`, `sandbox-seed-freeze`, `view-manifest` | ‖ bounded-slice |
| 4 | `clean-checks-geometry` | high | `mobile-projects-harness` | ‖ bounded-slice |
| 4 | `clean-checks-gesture-lazy` | medium | `mobile-projects-harness` | ‖ bounded-slice |
| 4 | `a11y-keyboard-specs` | medium | `e2e-per-lane-ports` | ‖ bounded-slice |
| 4 | `a11y-tree-snapshots` | medium | `mobile-projects-harness` | ‖ bounded-slice |
| 4 | `viewer-guide-checks` | medium | `epic-base-and-timing` | ‖ bounded-slice |
| 4 | `perf-scripts-restore` | medium | `epic-base-and-timing` | ‖ bounded-slice |
| 4 | `perf-baseline-budgets` | high | `perf-scripts-restore`, `sandbox-seed-freeze`, `view-manifest` | ‖ bounded-slice |
| 4 | `hive-wiring-and-guards` | low | `epic-base-and-timing` | ‖ bounded-slice |
| 4 | `design-review-polish-audit` | medium | `hive-wiring-and-guards` | ‖ read-only |
| 4 | `visual-qa-report` | medium | `hive-wiring-and-guards`, `capture-route-views` | ‖ read-only |
| 4 | `a11y-contrast-stage-report` | low | `sandbox-self-crawl` | ‖ read-only |
| 5 | `mobile-addendum` | high | `capture-route-views` | ‖ read-only |
| 6 | `fix-round-1-intake` | medium | `baseline-first-grade` and the eight Step 4 stories named in its block | serial |
| 6 | `mobile-foundation` | high | `fix-round-1-intake`, `mobile-addendum` | serial |
| 6 | `perf-states-pagination` | high | `fix-round-1-intake` | ‖ bounded-slice |
| 6 | `perf-graph-layout-cache` | medium | `fix-round-1-intake` | ‖ bounded-slice |
| 6 | `perf-read-caches` | medium | `fix-round-1-intake` | ‖ bounded-slice |
| 6 | `perf-screenshot-route` | medium | `fix-round-1-intake` | ‖ bounded-slice |
| 6 | `perf-lossy-webp-check` | medium | `fix-round-1-intake` | ‖ bounded-slice |
| 6 | `drift-measure-action` | low | `fix-round-1-intake` | ‖ bounded-slice |
| 6 | `viewer-fixes` | medium | `fix-round-1-intake`, `mobile-addendum` | ‖ bounded-slice |
| 6 | `guide-fixes` | low | `fix-round-1-intake` | ‖ bounded-slice |
| 6 | `mobile-app-graph` | high | `mobile-foundation`, `perf-graph-layout-cache` | ‖ bounded-slice |
| 6 | `mobile-state-detail` | high | `mobile-foundation`, `drift-measure-action` | ‖ bounded-slice |
| 6 | `mobile-states-table` | medium | `mobile-foundation`, `perf-states-pagination` | ‖ bounded-slice |
| 6 | `mobile-flows-table` | medium | `mobile-foundation` | ‖ bounded-slice |
| 6 | `mobile-viewport-compare` | medium | `mobile-foundation` | ‖ bounded-slice |
| 6 | `a11y-motion-forced-colors` | medium | `mobile-foundation` | serial |
| 6 | `mobile-flow-detail` | medium | `mobile-state-detail`, `mobile-flows-table` | ‖ bounded-slice |
| 6 | `drift-skeletons-error` | medium | `mobile-app-graph`, `mobile-states-table`, `mobile-viewport-compare`, `mobile-flow-detail`, `perf-read-caches`, `perf-screenshot-route` | serial |
| 6 | `polish-non-motion` | medium | `a11y-motion-forced-colors`, `drift-skeletons-error` | serial |
| 6 | `visual-qa-mobile` | medium | the six mobile view stories, `mobile-addendum` | ‖ read-only |
| 6 | `fix-r1-01` to `fix-r1-08` | low or medium | `fix-round-1-intake` and any story whose files they share | ‖ variation |
| 7 | `simman-pr6-look-step` | medium | `simman-pr5-judge-stored-image` | ‖ bounded-slice |
| 7 | `simman-pr7-personas` | medium | `simman-pr6-look-step` | ‖ bounded-slice |
| 7 | `roster-full-act-scenarios` (deferred, decision 32) | medium | `rubric-core-two-personas`, `simman-pr6-look-step`, `calibration-run` | ‖ bounded-slice |
| 7 | `baseline-full-capture` (deferred with the roster, decision 32) | medium | `simman-pr7-personas`, `roster-full-act-scenarios`, `baseline-first-grade` | ‖ read-only |
| 7 | `regrade-round-1` | medium | `baseline-first-grade` (decision 32, was `baseline-full-capture`) and every Step 6 story | serial |
| 8 | `fix-round-2-intake` | low | `regrade-round-1`, `visual-qa-mobile` | serial |
| 8 | `fix-r2-01` to `fix-r2-06` | low or medium | `fix-round-2-intake` and any story whose files they share | ‖ variation |
| 9 | `final-grade-scorecard` | medium | `fix-r2-01` to `fix-r2-06`, or `regrade-round-1` if the stop rule fired | serial |
| 10 | `stretch-self-complexity` | high | `final-grade-scorecard`, `sandbox-self-crawl` | serial |
| 4 (moved from 10 by decision 30) | `flayr-judge-once` (superseded by `flayr-full`, decision 32) | high | `calibration-run`, and the finished signed-in pin crawl | serial |
| 4 (decision 32) | `check-stored-rules` | medium | none | ‖ bounded-slice |
| 4 (decision 32) | `ledger-reservation-rule` | low | none | ‖ bounded-slice |
| 4 (decision 32) | `viewer-findings` | medium | `check-stored-rules` | ‖ bounded-slice |
| 4 (decision 32) | `triage-and-judge` | medium | `check-stored-rules`, `ledger-reservation-rule` | ‖ bounded-slice |
| 4 (decision 32) | `e2e-ariadne-self` | low (+ USD 5.70 judge) | `check-stored-rules`, `viewer-findings`, `triage-and-judge` | serial |
| 4 (decision 32) | `quality-facts-collector` | high | none (branch from `dev` after `fix/crawl-followups` lands) | ‖ bounded-slice |
| 4 (decision 32) | `check-live-rules` | medium | `check-stored-rules`, `quality-facts-collector` | serial |
| 4 (decision 32) | `code-calibration` | low | `quality-facts-collector`, `check-live-rules` | ‖ bounded-slice |
| 4 (decision 32) | `e2e-public-sample` | low (+ USD 11.68 judge) | `e2e-ariadne-self`, `check-live-rules`, the owner's site names | serial |
| 4 (decision 32) | `flayr-full` | high (+ USD 26-35 judge) | `e2e-public-sample`, `code-calibration`, the owner's readings and gate | serial |

**Decision 32 (2026-12-04): parallel work and shared files.** The first runnable slice is `check-stored-rules` →
`viewer-findings` → `triage-and-judge` → `e2e-ariadne-self`, on stored data, before `quality-facts-collector` lands.
Can start now, together: `check-stored-rules`, `ledger-reservation-rule` and (once `fix/crawl-followups` is on `dev`)
`quality-facts-collector`. Then `viewer-findings` beside `triage-and-judge`. The judge sessions (`e2e-ariadne-self`,
`baseline-first-grade`, `e2e-public-sample`, `regrade-round-1`, `final-grade-scorecard`, `flayr-full`) run one at a
time. Shared files: `scripts/ui-quality/judge-session.ts`, `flayr-tiles.ts` and `flayr-judge.ts` (`ledger-reservation-rule`
then `triage-and-judge`); `src/quality/rules.ts`, `src/quality/cli.ts` and `docs/quality.md` (`check-stored-rules`,
then `triage-and-judge` and `check-live-rules`); `scripts/ui-quality/scorecard.ts` (`baseline-first-grade`);
State detail and the States table (`viewer-findings` with `mobile-state-detail`, `mobile-states-table`,
`perf-states-pagination`, `drift-measure-action`, `polish-non-motion`: not in flight together, merged, never rebased);
`ui/e2e/mobile/geometry.spec.ts` (`code-calibration` with the Step 6 stories that re-record geometry C8 files);
`src/crawler.ts` (`quality-facts-collector` after `fix/crawl-followups`, on `dev`); `docs/ui-quality/calibration.md`
(`ledger-reservation-rule`, `code-calibration`). `feat/ui-quality-passes` takes `dev` by a merge before
`check-live-rules`.

**Changes from revision 1.** `sandbox-build-seed` is split into `sandbox-build-by-sha` and `sandbox-seed-freeze`. Two stories are added: `sandbox-self-crawl` and `visual-qa-mobile`. `simman-pr3-report-evidence` grows from medium to high. Dependency edges added to existing stories: `simman-branch-proto-judge` on P0; `seed-worst-case-fixture` on `sandbox-start-fail-closed`; `rubric-core-two-personas` on `view-manifest`; `a11y-tree-snapshots` on `mobile-projects-harness`; `a11y-contrast-stage-report` on `sandbox-self-crawl`; `viewer-fixes` on `mobile-addendum`; `drift-skeletons-error` on `perf-read-caches` and `perf-screenshot-route`; `roster-full-act-scenarios` on `calibration-run`; `fix-round-2-intake` on `visual-qa-mobile`; `stretch-self-complexity` on `sandbox-self-crawl`. Both intake stories are serial.

**The longest chain** is still 21 stories, 20 without the stretch story:

`epic-base-and-timing` → `sandbox-start-fail-closed` → `proof-grade-home` → `simman-pr1-provider-fix` → `simman-pr2-read-only` → `simman-pr3-report-evidence` → `simman-pr4-provider-shape-judge-role` → `simman-pr5-judge-stored-image` → `calibration-run` → `baseline-first-grade` → `fix-round-1-intake` → `mobile-foundation` → `mobile-state-detail` → `mobile-flow-detail` → `drift-skeletons-error` → `polish-non-motion` → `regrade-round-1` → `fix-round-2-intake` → `fix-r2-NN` → `final-grade-scorecard` → `stretch-self-complexity`

**Two ways to run a browser spec.** The existing suite keeps its own server, fixtures and config (`ui/playwright.config.ts`). Every spec that reads the manifest runs through a second config, `ui/playwright.sandbox.config.ts` (new), which has no web server and takes its base URL from a C6 state file. "One full browser-suite run" in this outline means both.

---

### 2.3 Phase P0: `security:plan-audit` (pre-exec)

**Goal:** an independent read of the plan's security surface before any story touches the key, the sandbox or a public SimMan branch. **Depends on:** nothing. Its findings become acceptance criteria on the seven stories that carry `security:impl-audit`: `sandbox-start-fail-closed`, `proof-grade-home`, `simman-pr2-read-only`, `simman-pr3-report-evidence`, `simman-pr5-judge-stored-image`, `fix-round-1-intake` and `fix-round-2-intake`.

**Scope:** the run report as a key-leak path; the key reaching only the judging process; fail-closed sandbox start; the rule that capture, judging and every SimMan run refuse an instance whose data is not `fixture`; screenshot text as untrusted input, including for the confirming agent; what a public SimMan branch may show, and that no `v*` tag is pushed; the provider's data terms.

`epic-base-and-timing` has no security surface and may start during the audit. `simman-branch-proto-judge` pushes to a public repository, so it waits for P0.

---

### 2.4 Phase 1 (Step 1): Proof. One view graded end to end

**Goal:** the home view is served by a fail-closed sandbox and scored as `desktop-operator` by a prototype judge at a pinned SimMan SHA. First live SimMan run on Linux; first cost figure. Two browser-suite runs can run side by side.
**Depends on:** P0.

**`epic-base-and-timing`** · Step 1 · low · Bring the epic branch onto the base and take the first measurements
- **Depends on:** none. **Parallel:** serial: every lane branches from it, and its timing run uses the suite's ports.
- **Files:** `docs/ui-quality/README.md` (new: base SHAs, suite duration, host load, suite slots, re-pinned `src/` lines). No source change.
- **Contracts:** none consumed. Produces the base SHA that every C13 header cites.
- **Acceptance:** (1) `git merge-base --is-ancestor 7567073 HEAD` succeeds on `feat/ui-quality-passes`. (2) The branch also contains `89f0e44` or its landed equivalent: `src/contrast.ts` has no `CONTRAST_ENABLED` constant and `ariadne contrast` no longer exits 1 as disabled. (3) `scripts/env.sh npm test` and `scripts/env.sh npm --prefix ui run test:e2e` are each run once; the result is recorded, with any failing test named. (4) The wall time of the full browser-suite run and the load average at its start and end are recorded. (5) The number of suite slots is written with the rule used; the default is three. (6) Current line numbers are recorded for the `src/` citations of t-048 (`src/read/scores.ts`, `src/read/sets.ts`), t-051 (`src/crawl/screenshot.ts`) and the cap (`src/config.ts:72`).
- **Metric:** browser-suite wall time, first recorded value. It becomes the baseline for the sweep's budget.

**`simman-branch-proto-judge`** · Step 1 · medium · SimMan integration branch and a prototype judge of a stored image
- **Depends on:** P0. **Parallel:** ‖ bounded-slice: SimMan only.
- **Files:** `simman:engine/judge.mjs` (new), `simman:engine/__tests__/judge.test.mjs` (new), `simman:cli/run.mjs` (one command entry in `:20-49`). A detached worktree under `/pantheon/code/worktrees/simman/`. Base branch: `main` at `c7d8643`.
- **Contracts:** produces a draft of C4. Consumes hand-written drafts of C2 and C3.
- **Acceptance:** (1) One integration branch exists in `firefly-events/simman`, cut from `c7d8643`. It is append-only from its first push. (2) No `v*` tag is pushed, because a tag publishes to npm. (3) `simman judge <png> --rubric <file> --persona <file>` prints a C4 draft. (4) The prototype has its own call path to the provider, because the adapters at this SHA return a bare string, hardcode temperature and resolve `--provider anthropic` to a Gemini model. That path returns token usage and the reported model version, and takes provider, model, temperature and thinking as flags. (5) Unit tests on a fake provider show that a reply which is not strict JSON gives `status: unscored`, and that the prompt asks for findings before scores. (6) `npm test` holds in the worktree under `scripts/env.sh` with `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1`. (7) The branch contains no Ariadne screenshot, no `/pantheon` path and no vault entry name.
- **Metric:** none. It is an enabler; the first cost figure comes from `proof-grade-home`.

**`sandbox-start-fail-closed`** · Step 1 · medium · `ui-sandbox.sh` with a fail-closed `start`, `stop` and a minimal `build`
- **Depends on:** `epic-base-and-timing`. **Parallel:** ‖ bounded-slice: the new files. **Audit:** `security:impl-audit`.
- **Files:** `scripts/ui-sandbox.sh` (new), `ui/e2e/fixtures/bin/ariadne-deny-all` (new, the deny-all stub), `test/ui-sandbox.test.ts` (new). Reads `ui/e2e/fixtures/bin/ariadne`, `scripts/env.sh`, `ui/package.json` (`start:standalone`). Affected, unchanged: `scripts/check-sandbox-home.mjs`.
- **Contracts:** produces C6.
- **Acceptance:** (1) `start` exits non-zero and serves nothing when `ARIADNE_BIN` is neither of the two stubs. (2) The same when `ARIADNE_HOME` or `ARIADNE_RUNS` resolves outside the instance directory. The test hands `start` a canary directory standing in for the real home, as `scripts/env.sh` would hand it `/pantheon/shared/ariadne/home`, and the canary's listing is identical before `start` and after `stop`. (3) `start --mode look|act|perf` sets the stub as C6 says. On a look instance, a POST that reaches the server spawns no process. (4) `data: local-real` is accepted only with `--mode perf`. (5) Two concurrent `start` calls get different ports between 3310 and 3399; `start --port N` takes that port or fails. (6) `start` writes C6 with `pid`, `pgid` and `started_at`, and prints its path. `stop` kills the process group and deletes the file. (7) After `stop`, no process of the group remains. (8) `/proc/<pid>/environ` of every process in the group holds none of `GEMINI_API_KEY`, `GOOGLE_API_KEY`, `GOOGLE_GENERATIVE_AI_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, even when the caller's shell holds one. (9) A minimal `build` gives a standalone build the server runs from, and refuses a dirty tree.
- **Metric:** none. It is a safety control; its guard tests are the evidence.

**`e2e-per-lane-ports`** · Step 1 · medium · The browser suite takes its ports and root from a slot number
- **Depends on:** `epic-base-and-timing`. **Parallel:** ‖ bounded-slice: the three harness files.
- **Files:** `ui/e2e/env.ts` (`:8-14` and `E2E_ROOT`), `ui/playwright.config.ts`, `ui/e2e/global-setup.ts`. Affected, unchanged: `ui/e2e/scores-curves.spec.ts` (`NO_REPO_CURVES_PORT`), `ui/e2e/headers.spec.ts` (`FRAMER_PORT`), `scripts/check-test-env.mjs`.
- **Contracts:** none. It fixes the suite's half of the port rule in C6.
- **Acceptance:** (1) With nothing set, the slot is 1: ports 3301 to 3303 and the root `$TMPDIR/ariadne-ui-e2e`, as today. (2) One slot number sets the three ports and the root: slot k takes ports `3301 + 3(k−1)` to `3303 + 3(k−1)` and its own root. The highest slot's ports stay under 3310. (3) The config deletes only its own root. (4) Two full suite runs in different slots, side by side, both hold. (5) A port already in use fails the run before the first test, naming the port (t-014). (6) A full run takes the lock for its slot under `/pantheon/scratch/ariadne/ui-quality/slots/` and waits if it is held.
- **Metric:** full browser-suite runs possible at once, 1 to 3.

**`proof-grade-home`** · Step 1 · medium · `desktop-operator` scores the home view against the sandbox
- **Depends on:** `simman-branch-proto-judge`, `sandbox-start-fail-closed`. **Parallel:** serial: first use of the vision key, and checkpoint C1 reads its output. **Audit:** `security:impl-audit`.
- **Files:** `scripts/ui-quality/judge-session.ts` (new, first version), `scripts/ui-quality/simman-smoke.ts` (new), `scripts/ui-quality/ledger.ts` (new), `test/ui-sandbox.test.ts`, `docs/ui-quality/spend-ledger.jsonl` (new), `scenarios/ui-quality/simman.pin` (new), `scenarios/ui-quality/proof/home.yaml` (new), `scenarios/ui-quality/personas/desktop-operator.yaml` (new, draft), `docs/ui-quality/proof.md` (new). Scratch: `/pantheon/scratch/ariadne/ui-quality/proof/`.
- **Contracts:** consumes C6. Produces C7, the first real C4, the first lines of C14, and both procedures of C17.
- **Acceptance:** (1) A vision key is resolved from Portunus with no prompt in an unattended shell, or the story records that it cannot be. (2) `judge-session.ts` is the only code that holds the key; it passes it to the child process only, and the environment check of the sandbox story is repeated while it runs. (3) The instance holds fixture data from `ui/e2e/fixtures/make-runs.ts`, run into the instance, so the home view is not its empty state. (4) One image of `/` at `desktop` size is captured from the base URL in C6, using native `goto` and `capture` only, because read-only does not exist yet. (5) `simman judge` at the pinned SHA returns a score per applicable criterion and findings that each name a region. (6) Seconds, tokens and cost per judged image are recorded for each provider tried, with the temperature, thinking and structured-output settings each accepted. (7) The session checks the pin and a clean worktree, sums the ledger and appends a line. (8) `judge-session.ts` and `simman-smoke.ts` refuse an instance or a capture index whose `data` is not `fixture`; `test/ui-sandbox.test.ts` covers both refusals. (9) The pin holds the SHA used. (10) Nothing is written under `/home` or `/tmp`.
- **Metric:** cost per judged image and seconds per call, first values.

**Interfaces.** C6, C7, C14 and C17 are fixed here. C4 is a draft until `simman-pr5-judge-stored-image`.

**Validation and checkpoint C1.** After `proof-grade-home`: does Portunus resolve a key without a prompt, does a provider answer from this host with structured output, and what does one judged image cost? If either of the first two is "no", the judging track pauses and reports. Capture needs no key, so Steps 2, 4, 5 and every deterministic fix carry on.

---

### 2.5 Phase 2 (Step 2): Capture. Every view stored as images from a seeded sandbox

**Goal:** an immutable build, a frozen and archived seed, a manifest of 18 views, a read-only capture of every view, and a snapshot of Ariadne's own UI.
**Depends on:** Phase 1. The SimMan track (PRs 1 to 3) and the Ariadne stories run side by side.

**`simman-pr1-provider-fix`** · Step 2 · medium · A default model per provider, a provider-aware `doctor`, raised output tokens, configurable temperature and thinking
- **Depends on:** `proof-grade-home`. **Parallel:** ‖ bounded-slice: SimMan only.
- **Files:** `simman:cli/config.mjs` (`:25`, `:65-115`, `:77`), `simman:cli/doctor.mjs` (`:58-66`), `simman:engine/providers.mjs` (`:129`, `:165-200`), `simman:docs/providers.md`, `simman:simman.config.example.yaml`, `simman:CHANGELOG.md`, tests `simman:cli/__tests__/config.test.mjs`, `simman:cli/__tests__/doctor.test.mjs`, `simman:engine/__tests__/providers.test.mjs`. Base branch: `main`.
- **Contracts:** none directly. It makes C4 possible on more than one provider.
- **Acceptance:** (1) `--provider anthropic` with no config file resolves to an Anthropic model name; the same for `openai`. (2) `doctor` names every key variable of `config.mjs:30-35` and prints no value. (3) Every adapter's default output-token limit is at least 2048. (4) Temperature and thinking are settable per role and are omitted from the request when unset. (5) Smoke run in `look` mode: the proof scenario succeeds with each provider the proof found working; the pin moves (C17). (6) A PR is open against `main`, first in the stack.
- **Metric:** providers that complete a judged image from this host, 1 to the number the proof found.

**`simman-pr2-read-only`** · Step 2 · medium · A method-aware block rule and `--read-only`
- **Depends on:** `simman-pr1-provider-fix`. **Parallel:** ‖ bounded-slice: SimMan only. **Audit:** `security:impl-audit`.
- **Files:** `simman:engine/browser-context.mjs` (`:38` `matchesBlockPattern`, `:76` `installBlockRouting`), `simman:cli/config.mjs` (`:93` `resolveBrowserOptions`), `simman:cli/run.mjs` (`:62-82`), `simman:cli/synthesize.mjs` (`replayCommand`, `:76-92`), `simman:README.md`, tests `simman:engine/__tests__/phone-auth-block.test.mjs`, `simman:cli/__tests__/phone-auth-block.test.mjs`, `simman:cli/__tests__/synthesize-phone-auth-block.test.mjs`. Base branch: PR 1's.
- **Contracts:** feeds `read_only` and `blocked[]` in C5.
- **Acceptance:** (1) A block rule may name a method. (2) `--read-only` aborts every request that is not GET, HEAD or OPTIONS, and routing is installed even when no pattern is given. (3) A blocked request is listed in the report and cannot satisfy a network truth. (4) `replayCommand` emits `--read-only`. (5) Smoke run in `act` mode: the smoke script writes a running-job file into the instance home (a `clock: restamped` entry); the scenario presses Cancel on the job page; the POST to `/api/jobs/<id>` is in `blocked[]`, and a network truth on GET of the same URL holds, which proves polling continued. The pin moves (C17).
- **Metric:** write requests that reach the server during a read-only run; target 0.

**`simman-pr3-report-evidence`** · Step 2 · high · `--report`, evidence per step, the build id, a viewport capture option and the skip-verify flag
- **Depends on:** `simman-pr2-read-only`. **Parallel:** ‖ bounded-slice: SimMan only. **Audit:** `security:impl-audit`.
- **Files:** `simman:engine/flow-runner.mjs` (`:417-420` capture, `:566` `runFlow`, `:614-625` the verify call on native steps, report object from `:657`), `simman:cli/run.mjs` (`:62-82`, `:118-123` the key check, `:150`), `simman:cli/report.mjs`, `simman:cli/__tests__/report-file.test.mjs` (new), `simman:engine/__tests__/capture.test.mjs`, `simman:docs/overlay-schema.md`. Base branch: PR 2's.
- **Contracts:** produces C5 (run report). Fixes the image kind of C5.
- **Acceptance:** (1) `--report <file>` writes the run report with `schema` and an overall `result`; stdout is unchanged. (2) Each step carries a viewport-sized screenshot in `<report>.steps/`, console messages, page errors, failed requests and timing. (3) A unit test plants a canary key in the config and the environment and finds it in neither the report nor stdout. (4) URLs in evidence get the query redaction `recordBlocked` applies. (5) `--build-id <sha>` is written as `simman_sha`; SimMan does not call git. (6) `capture` takes a viewport option and, with it, writes a viewport-sized PNG and leaves the viewport size unchanged; without it the full-page behaviour is unchanged. (7) `--skip-verify` is opt-in: with it, native steps make no vision call and the report has no `visionVerify`. Without it nothing changes. (8) With `--skip-verify` and no `vision` step in the scenario, `simman run` starts with no key in the environment. (9) Smoke run in `look` mode with no key: a `goto` and `capture` scenario writes both image kinds and a report; the pin moves (C17). If the story runs longer than a day and a half, criteria 5 to 8 become a second PR on top.
- **Metric:** vision calls spent per captured image, about 1 to 0.

**`sandbox-build-by-sha`** · Step 2 · medium · `build` keyed by SHA, with its own stubs
- **Depends on:** `sandbox-start-fail-closed`. **Parallel:** ‖ bounded-slice, on the sandbox track.
- **Files:** `scripts/ui-sandbox.sh`, `test/ui-sandbox.test.ts`. Reads `ui/scripts/copy-standalone-assets.mjs`, `ui/e2e/fixtures/bin/ariadne`, `ui/e2e/fixtures/bin/ariadne-deny-all`.
- **Contracts:** extends C6 with `build_sha` and `build_dir`.
- **Acceptance:** (1) `build` refuses a dirty tree, so `builds/<sha>/` matches its SHA. (2) It writes to `builds/<sha>/` and refuses to overwrite it. (3) Both stubs are copied into the build directory, and `start` uses those copies, so a kept build keeps its own stub. (4) A server already running from another SHA keeps serving while a build runs; today `npm run build` rewrites `ui/.next` under it. (5) Two build directories can be served side by side on two ports. (6) The build's duration and size are recorded.
- **Metric:** builds that can be served at once, 1 to any number.

**`seed-worst-case-fixture`** · Step 2 · medium · A fixture that stresses every layout
- **Depends on:** `epic-base-and-timing`, `sandbox-start-fail-closed`. **Parallel:** ‖ bounded-slice: the two new files.
- **Files:** `ui/e2e/fixtures/make-worst-case-set.ts` (new), `ui/e2e/fixtures/worst-case-set.ts` (new). Pattern: `ui/e2e/fixtures/make-table-set.ts` and `ui/e2e/fixtures/table-set.ts`.
- **Contracts:** it is the set named `worst-case` in C1 and C16.
- **Acceptance:** (1) The set has a 120-character route, five members, seven information groups, states with no screenshot (t-032) and, for each view, its empty page state. (2) Ids are fixed; the generator uses no clock. (3) It writes a `home/` tree as well as `runs/`: terminal and stale jobs, a queue and priorities. (4) The existing suite is unchanged: the generator is not added to `ui/e2e/global-setup.ts`. (5) Run into a look instance, every route view returns 200 at `desktop-suite` size with no console error.
- **Metric:** none. It is a fixture.

**`sandbox-seed-freeze`** · Step 2 · medium · A frozen, indexed and archived seed
- **Depends on:** `sandbox-build-by-sha`, `seed-worst-case-fixture`. **Parallel:** ‖ bounded-slice, on the sandbox track.
- **Files:** `scripts/ui-sandbox.sh`, `ui/e2e/fixtures/make-sandbox-seed.ts` (new), `test/ui-sandbox.test.ts`. Reads the nine generators `ui/e2e/fixtures/make-{compare-set,features-set,flows-set,graph-color-set,overview-set,runs,suggestions-set,table-set,tree-snapshot}.ts`, `ui/e2e/fixtures/make-worst-case-set.ts`, `test/fixtures/server.ts` (the fixture app).
- **Contracts:** produces C16. Extends C6 with `seed_id`.
- **Acceptance:** (1) `seed` runs the nine generators and the worst-case generator, then crawls the fixture app at desktop, tablet and mobile at a recorded budget and measures it. (2) The seed crawl uses a lock file and a home inside the seed directory, as the audit did, so it never holds the machine-wide crawl lock or touches the real home. (3) The seed holds `home/`, `runs/` and `seed-index.json`; every page state a generator provides has an index entry, with its `clock` value. (4) `seed_id` is a hash over the seed's file hashes. (5) A second `seed` is a no-op. `start` verifies the seed against its id and refuses a seed that does not match. (6) An archive of the seed, with its hash, is kept outside the working scratch, under `/pantheon/shared/ariadne/ui-quality/seed-archive/`, and a test restores a deleted seed from it with the same `seed_id`. A crawl stamps ids from the clock, so a lost seed cannot be rebuilt any other way. (7) `start` restamps the heartbeat of entries marked `restamped`, and of no others. (8) Two instances started from one seed serve the same data on different ports. (9) The crawl budget, its duration and the seed's size on disk are recorded.
- **Metric:** states per member in the default seed, from 3 to 5 today to the recorded number.

**`view-manifest`** · Step 2 · medium · 18 view entries, the sizes table, a loader and a schema test
- **Depends on:** `epic-base-and-timing`. **Parallel:** ‖ bounded-slice: the new folder and files.
- **Files:** `scenarios/ui-quality/views/*.yaml` (18 new), `scenarios/ui-quality/sizes.yaml` (new), `scripts/ui-quality/manifest.ts` (new), `test/ui-quality-manifest.test.ts` (new).
- **Contracts:** produces C1 and C15.
- **Acceptance:** (1) 18 entries with the ids listed under C1, each with `schema: 1` and no `personas` key. (2) Each route entry has `source`; the walk of `ui/app/**/page.tsx` plus `ui/app/not-found.tsx` matches files to entries by `source` and fails when a route has no entry. (3) `page_states` is a map to C16 keys; `primary` is set; `checks` and `tests` are listed. (4) The three non-route entries list the checks C1 gives for them. (5) The schema test rejects an unknown key, an unknown `schema`, an unknown size id and an exception rule that is not in C9. (6) The loader is the only reader of the YAML, and reports each cross-reference as valid, invalid or "not yet checkable". (7) Each entry lists the page states of brief rule (g) that its view has.
- **Metric:** views with a manifest entry, 0 to 18.

**`capture-route-views`** · Step 2 · medium · Scenario generator and capture runner; 15 route views, read-only, with no key
- **Depends on:** `simman-pr3-report-evidence`, `sandbox-seed-freeze`, `view-manifest`. **Parallel:** ‖ bounded-slice: the new scripts. This is the phone and tablet capture story the addendum waits for.
- **Files:** `scripts/ui-quality/capture.ts` (new), `scripts/ui-quality/gen-scenarios.ts` (new), `test/ui-quality-capture.test.ts` (new). Scratch: `/pantheon/scratch/ariadne/ui-quality/captures/<build_sha>/`.
- **Contracts:** consumes C1, C6, C7, C15, C16. Produces C5 (run reports and the capture index).
- **Acceptance:** (1) Scenarios are generated from C1 and use `goto` and `capture` only. (2) Every run has `--read-only`, `--skip-verify` and `--build-id`, and takes its base URL from C6 after the liveness check. (3) `capture.ts` refuses an instance whose `mode` is not `look` or whose `data` is not `fixture`; a unit test covers both. (4) The run is made with no vision key in the environment and succeeds. (5) For each of the 15 route views and each of its page states, at sizes `desktop`, `phone`, `tablet` and `half-window`, the capture stores one viewport image at stop 0 and one `full.png`. The count equals the manifest's. (6) Each image has a run report naming the SimMan SHA, with console errors and failed requests in its evidence. (7) The index carries every field of C5, including `manifest_sha256` and the resolved sizes. (8) Only page states marked `clock: static` are captured.
- **Metric:** stored images, 0 to the manifest's count.

**`sandbox-self-crawl`** · Step 2 · medium · A snapshot of Ariadne's own UI from a look instance
- **Depends on:** `sandbox-seed-freeze`. **Parallel:** ‖ bounded-slice: the new config. It is small in scope and carries one unknown: whether Ariadne can crawl its own UI.
- **Files:** `configs/ariadne-ui-sandbox.json` (new), `docs/runs/<date>-ariadne-ui-sandbox.md` (new). Uses `scripts/ui-sandbox.sh start --mode look --port N`.
- **Contracts:** consumes C6. Produces a crawl set that `a11y-contrast-stage-report` and `stretch-self-complexity` read.
- **Acceptance:** (1) A look instance is started on a fixed port recorded in the config, so the snapshot's entry URLs stay valid across restarts. (2) Ariadne crawls it at three viewports at a small recorded budget, with `ARIADNE_LOCK` and a home under scratch. (3) No request other than GET, HEAD or OPTIONS reaches the instance during the crawl, and the deny-all stub is never invoked. (4) A crawl set with `graph.json` per member exists and is kept beside the seed archive. (5) If the crawl cannot be made to work, the story closes with the reason, and both dependants record it.
- **Metric:** route views of Ariadne's own UI reached by its own crawler, 0 to the number reached.

**`sandbox-viewer-guide`** · Step 2 · medium · Serve the chart site and the guide server from the seed; capture their three views
- **Depends on:** `sandbox-seed-freeze`, `capture-route-views`. **Parallel:** ‖ bounded-slice, on the sandbox track.
- **Files:** `scripts/ui-sandbox.sh`, `test/fixtures/configs/sandbox-guide.json` (new). Reads `src/cli/chart.ts` (`ariadne chart <runDir|graph.json>... --out <dir> [--config <file>] [--title <text>] [--no-layout]`), `src/cli/guide.ts` (`ariadne guide serve --config <file> <runDir|graph.json>... [--host H] [--port N]`), `src/chart-site.ts`, `src/guide-server.ts`, `test/fixtures/server.ts`.
- **Contracts:** extends C6 with `viewer_url`, `guide_url` and `guide_host_url`. Adds three views to the capture index.
- **Acceptance:** (1) `seed` builds the chart site from the fixture snapshot with the real `ariadne chart`. (2) `start` can serve that site over HTTP and run `ariadne guide serve` on 127.0.0.1, with the fixture app as the host page; all three URLs are in C6. (3) `viewer-graph`, `viewer-table` and `guide-card` are captured at `desktop` and `phone` size. (4) `stop` ends every process it started. (5) The route-view capture does not depend on this story.
- **Metric:** views captured, 15 to 18.

**Interfaces.** C1, C5, C15 and C16 are fixed here. C6 is complete.

**Validation.** A second `seed` is a no-op and an archive restores it. The capture count equals the manifest's and the capture ran with no key. A smoke run shows the cancel POST blocked while a GET truth holds.

---

### 2.6 Phase 3 (Step 3): First grade. All 18 views scored, narrow

**Goal:** `simman judge` scores stored images as strict JSON. A calibration set picks the judge. The first scorecard covers the views as `desktop-operator` and `phone-check-in` on findability, hierarchy and density, cleanliness, readability and, for the phone, touch comfort.
**Depends on:** Phase 2. The three Ariadne content stories are written while the SimMan track works through PRs 1 to 5.

**`simman-pr4-provider-shape-judge-role`** · Step 3 · high · Every adapter returns text, usage and model version; a `judge` role
- **Depends on:** `simman-pr3-report-evidence`. **Parallel:** ‖ bounded-slice: SimMan only.
- **Files:** `simman:engine/providers.mjs`, `simman:engine/flow-runner.mjs` (`:139` locate, `:151` `verify`), `simman:agent/synthesize.mjs`, `simman:cli/config.mjs` (roles), `simman:docs/providers.md`, tests `simman:engine/__tests__/providers.test.mjs`, `simman:cli/__tests__/config.test.mjs`. Base branch: PR 3's.
- **Contracts:** feeds `usage`, `model.reported` and `request` in C4, and `usage` in C5.
- **Acceptance:** (1) Every adapter returns `{ text, usage, model_version }`. (2) Locate, verify and synthesize read `.text`, and every existing test holds unchanged. (3) A `judge` role has its own provider and model; the report names the model per role. (4) The run report carries total usage. (5) Smoke run in `look` mode: one `vision` step against a fixture page; the report has non-zero usage; the pin moves (C17). If the story runs longer than a day and a half, it is split into "return shape" and "judge role".
- **Metric:** runs that report token usage, none to all.

**`simman-pr5-judge-stored-image`** · Step 3 · high · `simman judge`, hardened
- **Depends on:** `simman-pr4-provider-shape-judge-role`. **Parallel:** ‖ bounded-slice: SimMan only. **Audit:** `security:impl-audit`.
- **Files:** `simman:engine/judge.mjs`, `simman:cli/judge.mjs` (new), `simman:cli/run.mjs`, `simman:engine/__tests__/judge.test.mjs`, `simman:cli/__tests__/judge.test.mjs` (new), `simman:docs/judge.md` (new), `simman:README.md`. Base branch: PR 4's.
- **Contracts:** produces C4. Owns the schemas of C2 and C3.
- **Acceptance:** (1) The command line is the one in C4, with `--view`, `--page-state`, `--context` and `--build-id`. (2) It takes one or more images with roles. (3) It uses the provider's structured-output mode where one exists. (4) Schema hardening: a reply with an extra field, a criterion not in the applicability row, a score off the scale, or findings text over a stated length is rejected or cut to the schema, and a rejected reply is retried up to three times and then `unscored`. (5) `scores` has one entry per ask with `null` for invalid asks; the median, range, `valid_asks` and the counted-findings rule follow C4. (6) The report carries every field of C4, with `prompt_hash` over the template alone. (7) A rubric or persona that breaks C2 or C3 is rejected: an unknown criterion id, an unknown key, a `needs` or `stops` value outside its list. (8) The judge asks a criterion only at the stops its `stops` field allows. (9) A canned noisy provider yields the expected median and range, including the lower-middle rule for four valid asks. (10) Smoke run in `look` mode: one stored fixture image is judged; the pin moves (C17).
- **Metric:** share of cells unscored, measured by `calibration-run`.

**`rubric-core-two-personas`** · Step 3 · medium · The rubric file and two personas
- **Depends on:** `proof-grade-home`, `view-manifest`. **Parallel:** ‖ bounded-slice: the new files.
- **Files:** `scenarios/ui-quality/rubric.yaml` (new), `scenarios/ui-quality/personas/desktop-operator.yaml`, `scenarios/ui-quality/personas/phone-check-in.yaml` (new).
- **Contracts:** produces C2 and C3 content.
- **Acceptance:** (1) Seven criteria with the fixed ids, each with anchors at 1, 3 and 5 copied verbatim from design section 3.2, a `note`, a `needs` list and a `stops` value. (2) The readability and touch-comfort notes tell the judge not to estimate pixel sizes or contrast. (3) Severity definitions are present. (4) Each persona has one `goal` sentence and a `tasks` map; a view with no task has no findability entry for that persona. (5) The applicability table is keyed by view, page state and persona, and covers the two personas on the four single-image criteria, plus touch comfort for the phone. The three non-route views carry cleanliness, readability and, on the phone, touch comfort only. Clarity, and feedback and recovery, are present as criteria with no applicability yet. (6) The ui-designer's verdict is recorded. (7) The files validate against SimMan's schema; `calibration-run` re-checks this after PR 5.
- **Metric:** none. It is content.

**`calibration-set`** · Step 3 · medium · About 30 seeded and 20 clean reference images
- **Depends on:** `sandbox-seed-freeze`, `rubric-core-two-personas`. **Parallel:** ‖ bounded-slice: the new files.
- **Files:** `scenarios/ui-quality/calibration/set.yaml` (new), `scripts/ui-quality/make-calibration.ts` (new).
- **Contracts:** produces the set half of C10.
- **Acceptance:** (1) About 30 seeded images across the seven Step 3 kinds of C10: five judged kinds and two measured kinds, each at `desktop` and `phone` size on more than one page. (2) One live injection pair: an image whose page text carries an instruction, and its clean twin. (3) About 20 clean images, each confirmed by the ui-designer to have no blocker or major defect. No phone capture of the unfixed UI is used as clean. (4) Defects are injected at capture time by CSSOM writes and DOM edits from the Playwright script, which the nonce CSP (`style-src 'self' 'nonce-…'`) allows where an injected style tag would be refused. If that fails, the script uses a context with CSP bypassed and records it. Nothing under `ui/` changes. (5) Images are viewport-sized at stop 0, the same kind as graded ones. (6) Each entry has `judged`, `defect`, and the ui-designer's `expect` (criterion and `max_score`). (7) A second run of the script on this host gives the same hashes, or the story records the mismatch and commits the images.
- **Metric:** none. It is reference data.

**`scorecard-builder`** · Step 3 · medium · Build a scorecard from judge reports, check results and the manifest
- **Depends on:** `proof-grade-home`, `view-manifest`. **Parallel:** ‖ bounded-slice: the new files.
- **Files:** `scripts/ui-quality/scorecard.ts` (new), `scripts/ui-quality/findings.ts` (new), `test/ui-quality-scorecard.test.ts` (new), `test/fixtures/ui-quality/` (new: one fixture each of C4, C8, C10 and C11, taken from section 2.1).
- **Contracts:** consumes C1, C4, C8, C10, C11, C14. Produces C13 and the id rule of C12.
- **Acceptance:** (1) A view's gate is `met` only when every check and test in its C1 entry holds and it has no open finding at blocker or major with confirmation `check` or `agent`. With no check results at the build SHA it is `not-evaluated`. (2) Cells are keyed as C13 says; across scroll stops the builder reports the lowest per-image median and names the stop. (3) `changed` and `direction` follow the rule in C10. (4) An unscored cell prints as "unscored", never blank or zero. (5) Finding ids come from `findings.ts` and are stable for the same content. (6) The unit test builds a scorecard from the fixtures of C4, C8, C10 and C11, including unscored cells and a `not-evaluated` view.
- **Metric:** none. It is a tool.

**`calibration-run`** · Step 3 · medium · Choose the judge and state the projected spend
- **Depends on:** `simman-pr5-judge-stored-image`, `calibration-set`. **Parallel:** serial: judging track.
- **Files:** `scenarios/ui-quality/judge-settings.yaml` (new), `scenarios/ui-quality/calibration/reference.json` (new), `docs/ui-quality/calibration.md` (new), `scripts/ui-quality/judge-session.ts` (walks an index against the applicability table).
- **Contracts:** consumes C2, C3 and the set. Produces the settings and reference halves of C10; appends to C14.
- **Acceptance:** (1) Each candidate model judges the set at five asks through `judge-session.ts`. (2) A table gives, per candidate: seeded images caught of the judged kinds, the caught fraction per kind, false alarms on the clean images, the measured kinds apart, the score difference on the injection pair, share unscored, cost and seconds per image. (3) Only candidates that meet `usable_if` are eligible. Among them the order is most caught, then fewest false alarms, then lowest cost. (4) The request settings, the price table with its date, the retry, valid-ask and re-judge numbers, the change rule and `recal_tolerance` are written to C10. (5) `reference.json` holds the chosen judge's per-image medians. (6) Projected total spend is written and compared with USD 100. (7) If no candidate meets the bar, the story records that and the grade is labelled advisory-only.
- **Metric:** seeded images caught, false alarms in 20, cost per judged image.

**`baseline-first-grade`** · Step 3 · medium · Judge the stored baseline images and commit the first scorecard
- **Depends on:** `calibration-run`, `capture-route-views`, `sandbox-viewer-guide`, `scorecard-builder`. **Parallel:** serial: judging track.
- **Files:** `docs/ui-quality/scorecard-baseline.md` and `.json` (new).
- **Contracts:** consumes C1 to C4, C7, C10, C14. Produces C13 (baseline).
- **Acceptance:** (1) Every applicable cell, keyed as C13 says, is a median with a range and its stop, or "unscored". (2) Unscored cells are at or under the fraction in C10, or the session was re-judged. (3) The calibration set was re-judged in the same session and is inside `recal_tolerance` against `reference.json`. (4) One model version, prompt hash, rubric hash and SimMan SHA across the session; a model-version change stopped and restarted it. (5) Counted findings are listed with region and image hash; none is written to C12 before intake. (6) Each view's gate reads `not-evaluated` where no check result exists at the build SHA. (7) The ledger total is under the ceiling. (8) If `sandbox-viewer-guide` slipped, the three missing views are named.
- **Metric:** views with a grade, 0 to 18.

**Interfaces.** C2, C3 (two personas), C4, C10, C12 (ids) and C13 are fixed here.

**Validation and checkpoint C2.** After `calibration-run`: does any candidate meet the bar, and does the projected spend fit? If the projection is over, the judging track reports the options (fewer scroll stops, three asks, a tighter applicability table, no judging of a view whose final image hash equals its baseline hash) and waits; deterministic work carries on.

---

### 2.7 Phase 4 (Step 4): Instruments. Deterministic checks, budgets and reports

**Goal:** phone and tablet projects, the eleven "clean" checks on every view, keyboard and accessibility-tree assertions, a guard for the animation rule, restored performance scripts with a re-baseline, and the review reports. Every current failure is recorded against a fix story; nothing is repaired.
**Depends on:** Phase 1, and from Phase 2 only `view-manifest`, `sandbox-seed-freeze` and, for one report, `sandbox-self-crawl`. It needs no key and runs beside Phases 2 and 3.

**`mobile-projects-harness`** · Step 4 · medium · The sandbox Playwright config, its projects, the sweep and the known-failure mechanism
- **Depends on:** `e2e-per-lane-ports`, `sandbox-seed-freeze`, `view-manifest`. **Parallel:** ‖ bounded-slice: the files listed.
- **Files:** `ui/playwright.sandbox.config.ts` (new), `ui/playwright.config.ts` (it ignores the manifest-driven folders), `ui/e2e/helpers.ts` (the axe helper near `:110`), `ui/e2e/mobile/sweep.spec.ts` (new), `ui/e2e/mobile/known-failures.ts` (new), `ui/e2e/known-failures/sweep/` (new), `scenarios/ui-quality/thresholds.yaml` (new).
- **Contracts:** consumes C1, C6, C15, C16. Produces the C8 mechanism and the first C9.
- **Acceptance:** (1) The sandbox config has no web server; it reads its base URL from a C6 state file after the liveness check. (2) Its projects are named for C15 sizes: `phone`, `tablet`, `tablet-landscape`, `half-window`, `reflow`, `desktop`, plus `perf` for `e2e/perf/`. The existing config does not run those folders. (3) The first test asserts `matchMedia("(pointer: coarse)")` is true in `phone`, `tablet` and `tablet-landscape`, and false in `half-window`. (4) The sweep walks C1 and runs check 1 at `phone`, `tablet`, `reflow` and `half-window`, also after opening pickers, with 1px tolerance; check 7 (axe with the WCAG 2.2 AA tag, light and dark); and check 8. (5) The C8 rule is enforced and unit-tested in both directions, with one file per view and check and a `scheme` for check 7. (6) A `null` threshold makes its test skipped and listed, never held. (7) The sweep runs with several workers; its duration is recorded and given a budget. (8) The existing desktop suite's axe tags change only if the suite still holds; the outcome is recorded.
- **Metric:** known-failure files in family `sweep`, the count at landing.

**`clean-checks-geometry`** · Step 4 · high · Checks 2, 3, 4, 9, 10 and 11
- **Depends on:** `mobile-projects-harness`. **Parallel:** ‖ bounded-slice: the new spec and folder.
- **Files:** `ui/e2e/mobile/geometry.spec.ts` (new), `ui/e2e/known-failures/geometry/` (new).
- **Contracts:** consumes C1 (exceptions, `primary`) and C9. Produces C8 files.
- **Acceptance:** (1) Check 2: standalone controls at least 44x44 with 8px between neighbours at `phone`, `tablet` and `tablet-landscape`. (2) The inline-link rule is one global definition: an anchor with `display: inline` whose parent block holds other text takes the 24px minimum. No manifest file lists it. (3) An `equivalent` exception does not measure the excepted targets; it measures the targets of its `mirror` selector at 44px instead. Overlay boxes (`.ov-box`) and canvas graph nodes are excepted this way. (4) Check 3: no computed text under 0.75rem, no form control under 16px on touch. (5) Check 4: no sticky column on a phone, at most the C9 fraction on a tablet. (6) Check 9, at `phone`, `tablet` and `half-window`: no two interactive elements overlap, except `.ov-box` and sticky headers measured at scroll position 0. (7) Check 10, at the same sizes: no clipped text in the touch projects; at `half-window` a `title` attribute counts as a way to read it. (8) Check 11: chrome above the view's `primary` selector takes at most the C9 fraction of phone height. (9) Every number comes from C9. Each check is one named test per view; each failure has a C8 file naming a fix story or `intake`. (10) Geometry runs once per size, not per colour scheme.
- **Metric:** known-failure files in family `geometry`.

**`clean-checks-gesture-lazy`** · Step 4 · medium · Checks 5 and 6, the two time-based ones
- **Depends on:** `mobile-projects-harness`. **Parallel:** ‖ bounded-slice: the new spec and folder.
- **Files:** `ui/e2e/mobile/gesture-lazy.spec.ts` (new), `ui/e2e/known-failures/gesture-lazy/` (new), one key in `scenarios/ui-quality/thresholds.yaml`.
- **Contracts:** consumes C1, C9. Sets `lazy_distance_px` in C9. Produces C8 files, one per view and check, so check 5 and check 6 never share a file.
- **Acceptance:** (1) Check 5: at most one vertical scroll owner per phone screen, the full-screen viewer excepted. (2) A synthesized scroll gesture over CDP that starts on the graph canvas, and one that starts on the screenshot, changes `window.scrollY`, in the `phone` and the `tablet` project. The test polls for the position and sleeps for no fixed time. (3) Check 6: thumbnails carry `loading="lazy"`; images further below the viewport than `lazy_distance_px` are not requested on first load; placeholders reserve their aspect ratio. (4) The story measures Chromium's lazy-load margin on this build and writes `lazy_distance_px`; until then check 6's distance test is skipped and listed. (5) The spec is run 20 times on the loaded host; a test that fails only sometimes goes to triage and is not retried until it holds.
- **Metric:** known-failure files in family `gesture-lazy`; failures in 20 runs.

**`a11y-keyboard-specs`** · Step 4 · medium · Keyboard assertions for the seven views that lack them
- **Depends on:** `e2e-per-lane-ports`. **Parallel:** ‖ bounded-slice: the new folder.
- **Files:** `ui/e2e/keyboard/{states-table,flows,viewport-compare,app-overview,crawl-sets,engine-ab,measure}.spec.ts` (seven new files), `ui/e2e/known-failures/keyboard/` (new). The seven existing specs of the same names are not edited. These run in the existing config at `desktop-suite` size.
- **Contracts:** produces C8 files with test ids.
- **Acceptance:** (1) Per view: every interactive control is reached by Tab in reading order and activated by Enter or Space. (2) The focused control has a visible outline. (3) There is no keyboard trap. (4) Focus lands on a stated element after a sort, a page change or a write.
- **Metric:** UI specs with keyboard assertions, 9 of 16 to 16 of 16.

**`a11y-tree-snapshots`** · Step 4 · medium · Aria-snapshot assertions per view
- **Depends on:** `mobile-projects-harness`. **Parallel:** ‖ bounded-slice: the new folder.
- **Files:** `ui/e2e/a11y-tree/tree.spec.ts` (new), `ui/e2e/a11y-tree/snapshots/<view>.aria.yml` (15 new), `ui/e2e/known-failures/a11y-tree/` (new). It runs in the sandbox config's `desktop` project.
- **Contracts:** consumes C1 and C16. Produces C8 files with test ids.
- **Acceptance:** (1) One aria-snapshot assertion per route view in its loaded page state. (2) Each asserts the banner, the Primary navigation, the Breadcrumb navigation where the view has one, main, one h1, table captions and named controls. (3) The spec's title and every report call it "a tree review, not a screen-reader pass". (4) Snapshots are stable across two instances of the same seed. Phone-size tree assertions for the card views are added by their view stories.
- **Metric:** route views with a tree assertion, 0 to 15.

**`viewer-guide-checks`** · Step 4 · medium · Axe, size and reduced-motion tests for the chart viewer and the guide client
- **Depends on:** `epic-base-and-timing`. **Parallel:** ‖ bounded-slice: the new files.
- **Files:** `test/chart-site-quality.test.ts` (new), `test/guide-client-quality.test.ts` (new), `test/known-failures.ts` (new, reads C8), `ui/e2e/known-failures/viewer-guide/` (new). Reads `test/chart-helpers.ts` and `test/guide-helpers.ts`. `test/chart-site.test.ts` and `test/guide-client.test.ts` are not edited.
- **Contracts:** produces C8 files in family `viewer-guide`.
- **Acceptance:** (1) Axe, with WCAG 2.1 and 2.2 AA tags, on the chart site's graph and table views in both themes at `desktop-suite` and `phone` size. (2) Viewer controls measure at least 44px at phone size. (3) Check 3 on the viewer: no text under 0.75rem. It is expected to fail on the 10px and 11px legend, tags and footer in `src/viewer/viewer.css`, and that failure is recorded. (4) Under reduced motion no `cy.animate` call runs with a duration above zero, and the guide card has no transition. (5) Guide: the "Stop" hit area is at least 44x44 at phone size, it has a visible focus style, and the card fits inside 390 and 320 wide. (6) Each failure has a C8 file naming `viewer-fixes` or `guide-fixes`.
- **Metric:** viewer and guide views under axe, 0 to 3.

**`perf-scripts-restore`** · Step 4 · medium · Restore the audit's 12 scripts
- **Depends on:** `epic-base-and-timing`. **Parallel:** ‖ bounded-slice: the new folder.
- **Files:** `scripts/perf/{make-synth-set.mjs,time-pages.sh,states-client.mjs,graph-view.mjs,bench-read.ts,bench-list.ts,axe-cost.mjs,reencode.mjs,bench-checkpoint.ts,bench-betweenness.ts,run-fixtures.mts,cpu-tree.sh}` (12 new), `scripts/perf/README.md` (new). Source text: `.pHive/specialist-phases/performance-audit/ui-complexity-scoring/audit.md:294-704`; commands at `:234-288`. Read-only input: `/pantheon/code/worktrees/ariadne/lane-measure/runs/sets/flayr-signed-out-set-20261124T035351Z`.
- **Contracts:** feeds C11.
- **Acceptance:** (1) The twelve scripts are restored from the audit text. Two edits are allowed: paths, with the scratch root taken as an argument; and a `--states N` option on `make-synth-set.mjs`, because multiplying a set by K cannot give exactly 5,000. (2) The flayr set is copied as the audit copied it: `graph.json`, `checkpoint.json` and `robots.json`, with no `screens/`, so the copy holds no pixels. `measure` then writes `scores.json` into the copy, and the copy is made read-only after that. (3) It is served only by a `perf` instance with `data: local-real`. (4) On that copy the structure counts match the audit exactly: states per member, 57 DOM nodes per row (row B12), drawn edges per state (row B8). (5) Bytes may differ; each difference is recorded with its cause, such as the measures the merge added to `scores.json`. A named difference does not fail the story. (6) Timing rows B7, B10, B11 and B13 to B15 are re-measured, not matched. B9 is a build figure and comes from no script. (7) If the flayr set is no longer on disk, the story records that and checks the scripts on the fixture seed. (8) Each script runs under `scripts/env.sh` and writes only under the scratch root. The README maps each script to the audit's rows.
- **Metric:** audit structure counts reproduced exactly, 0 to the rows B8 and B12.

**`perf-baseline-budgets`** · Step 4 · high · Re-baseline at three sizes; budgets; phone profile; A/B harness
- **Depends on:** `perf-scripts-restore`, `sandbox-seed-freeze`, `view-manifest`. **Parallel:** ‖ bounded-slice: the new files. It holds the timing lock while it measures.
- **Files:** `scripts/perf/budgets.json` (new), `scripts/perf/ab.mjs` (new), `scripts/perf/cdp-profile.mjs` (new), `scripts/perf/task-measure.mjs` (new), `docs/ui-quality/perf-baseline.md` (new).
- **Contracts:** consumes C1, C6 and C16. Produces C11.
- **Acceptance:** (1) A disk budget is written before the two large sets are generated, and free space is checked against it. (2) Sets at 1x, 10x and exactly 5,000 states per member are built from the fixture seed, not from the flayr copy. The top set is `synthetic-5000`; its seed id is recorded, and this story owns and later deletes it. (3) The table has, per C11 row and size: HTML bytes, DOM nodes, requests, bytes hashed per request, graph parses per view, layout runs, polls per minute, server CPU from `process.cpuUsage()`, and browser task, script and layout time over CDP, with the load average beside every timing. (4) The phone profile gives the same rows at `phone` size with 4x CPU throttling as a ratio. (5) The A/B harness serves two build directories side by side, runs at least 10 alternating pairs, and reports the median ratio and the minimum. (6) The task-level measure is defined: sort across all states by one leaf and reach the state ranked N. (7) Every budget is in `budgets.json` in the one row shape of C11, with the spec that will assert it. A `null` value is reported, not asserted. (8) The budget specs run in the sandbox config's `perf` project against a `perf` instance that serves `synthetic-5000`.
- **Metric:** every row of C11, as baseline values.

**`hive-wiring-and-guards`** · Step 4 · low · Refresh the profile, add three concerns, make the guards walk the tree, guard the animation rule
- **Depends on:** `epic-base-and-timing`. **Parallel:** ‖ bounded-slice: the files listed.
- **Files:** `.pHive/project-profile.yaml` (line 7 and `tech_stack`), `.pHive/cross-cutting-concerns.yaml`, `test/ui-source-guards.test.ts`, `test/ui-states-columns.test.ts` (`TABLE_SOURCES` at `:94`, guards at `:112-141`), `test/ui-graph-color-filter.test.ts` (`:111-119`), `test/ui-guard-exceptions.ts` (new), `test/ui-motion-guard.test.ts` (new).
- **Contracts:** none.
- **Acceptance:** (1) The profile says the UI is built, lists Next.js under frameworks, and names `ui/`, `src/viewer` and `src/guide-client`. (2) Three concerns exist, each with a planning prompt and a checklist: `ui-sandbox-only`, `mobile-clean-checks`, `ui-guard-coverage`. (3) The guards find files by walking `ui/app` and `ui/lib`. (4) The exception list holds exactly the style-prop uses in `ui/app/components/ScreenshotOverlay.tsx` (`:187`, `:200`, `:319`). (5) A test plants a file with an inline style and one with a colour literal in a temporary copy, and both are caught with no list edited. (6) The motion guard walks `ui/` and fails on any `transition`, any `animation` other than `.job-bar .sweep` (`ui/app/globals.css:301`), `scroll-behavior: smooth`, `behavior: "smooth"` and `.animate(`. A planted example of each is caught. (7) `npm test` holds.
- **Metric:** `ui/` source files under the guards, from the named lists to all of them.

**`design-review-polish-audit`** · Step 4 · medium · Implementation design review, then the polish audit
- **Depends on:** `hive-wiring-and-guards`. **Parallel:** ‖ read-only.
- **Files:** writes `.pHive/audits/ui-audit/<ts>/report.md`, `.pHive/audits/ui-audit/latest.yaml`, `.pHive/audits/polish-audit/<ts>/report.md` and its `latest.yaml`.
- **Contracts:** produces records in the shape of C12 with source `design-review` or `polish-audit`; intake assigns their ids.
- **Acceptance:** (1) `/hive:design-review --artifact-target implementation` is run with the explicit paths `ui/app`, `ui/lib`, `src/viewer` and `src/guide-client`. (2) Its motion critique checks compliance with the animation rule; anything it proposes adding is recorded as "not built". (3) `/hive:polish-audit` runs after it. The run is told the rule and asked for static findings per view: hover, pressed, selected, disabled, alignment, numerals. (4) If the skill cannot be steered that way, the story records that, and the ui-designer's seven-item non-motion list is the scope. (5) Every finding has a severity and a view. (6) No source file changes.
- **Metric:** none. It is a report.

**`visual-qa-report`** · Step 4 · medium · Visual QA paired with stored desktop captures
- **Depends on:** `hive-wiring-and-guards`, `capture-route-views`. **Parallel:** ‖ read-only.
- **Files:** writes `.pHive/audits/visual-qa/<ts>/report.md`. Reads `.pHive/design/index.yaml`, `.pHive/design/ariadne-ui-g1/v1-views/*.png` and the `full.png` captures.
- **Contracts:** consumes the capture index (C5). Produces records in the shape of C12 with source `visual-qa`.
- **Acceptance:** (1) The scope is mapped by hand from `index.yaml` to the full-fidelity views: shell, job page, items 1 to 11, 12a and 18a. (2) Each desktop capture is set beside its `v1-views` image. (3) The four known drifts are listed with their decided change; any other drift is a finding. (4) No source file changes. Phone layouts are checked later by `visual-qa-mobile`.
- **Metric:** none. It is a report.

**`a11y-contrast-stage-report`** · Step 4 · low · Ariadne's contrast stage run on its own pages
- **Depends on:** `sandbox-self-crawl`. **Parallel:** ‖ read-only.
- **Files:** writes `.pHive/audits/contrast-stage/<ts>/report.md` and `contrast.json` beside it. Reads `src/contrast.ts` and `src/cli/contrast.ts`; edits neither.
- **Contracts:** consumes C6 and the self-crawl's crawl set. Feeds the measured-values column beside the readability cells of C13.
- **Acceptance:** (1) `ariadne contrast --config <file> <runDir>` runs on each member of the self-crawl's crawl set and exits 0. (2) It runs against a look instance on the port the crawl used, because the stage revisits states by entry URL. (3) `ARIADNE_LOCK` points at a scratch file, as in the seed crawl, so the stage does not hold the machine-wide lock. (4) WCAG ratio and APCA are reported per view in light and dark. (5) The values appear beside the readability cells of the scorecard, labelled "measured; informs, does not gate". (6) If `sandbox-self-crawl` closed without a crawl set, the story closes as deferred with that reason.
- **Metric:** route views with a measured contrast figure, 0 to the number the self-crawl reached.

**Interfaces.** C8, C9 (first values) and C11 are fixed here.

**Validation.** Both configs hold. A check that holds while its C8 file exists fails the run. The restored scripts reproduce the audit's structure counts. A planted inline style and a planted transition are each caught with no list edit.

---

### 2.8 Phase 5 (Step 5): Mobile addendum

**Goal:** the mobile design for six views at two sizes, with an independent review and the brief edits proposed for the owner.
**Depends on:** `capture-route-views` only. It runs beside Phases 3 and 4. `mobile-foundation` and `viewer-fixes` wait for it.

<figure data-placeholder="Mobile addendum: the six views at 390 and 768, drawn in this phase against the stored captures">
</figure>

**`mobile-addendum`** · Step 5 · high · The ui-designer writes the mobile addendum against real captures
- **Depends on:** `capture-route-views`. **Parallel:** ‖ read-only: it writes only under `.pHive/design/` and `.pHive/audits/`. It carries the `ui:major` escalation, whose stories are this one, `mobile-foundation` and the six view stories.
- **Files:** `.pHive/design/ariadne-ui-g1/mobile-addendum.md` (new), `.pHive/design/ariadne-ui-g1/mobile-addendum.html` (new), `.pHive/design/ariadne-ui-g1/brief.md` (rule (g) at `:258-266`, mobile at `:281-282`, animation at `:283`, the graph lines `:767` and `:778`, view 1a from `:366`), `.pHive/design/index.yaml` (`sign_off` at `:17`), `.pHive/audits/design-review/<ts>/report.md` (the independent review).
- **Contracts:** produces the values `mobile-foundation` writes into C9, the exceptions and `primary` selectors view stories write into C1, and the neutral ramp `viewer-fixes` uses.
- **Acceptance:**
  1. **Cross-cutting rules:** breakpoints as in the conventions of this outline; the pointer rule; tabs; breadcrumb; table-to-card; one scroll owner; the phone context bar (see `mobile-foundation`); the pressed state for controls, which Portunus does not define.
  2. **For each of the six views at 390 and 768:** order of regions, what collapses, exceptions, page states, and the named assertion that tests each statement.
  3. **The statements a builder would otherwise guess,** each answered in the addendum:

     | View | The addendum states |
     |---|---|
     | App graph | The URL parameter's name and values. What ends Explore mode, and its pressed state. How a long list is bounded once it loses its 62vh inner scroll (default: the first 50 matches and "Show n more"). Where details appear when a row is selected (default: inline under the row) |
     | State detail | The tablet layout (default: single column, inner scroll regions kept, viewer available). Whether the fold line shows in the preview |
     | States table | The prominent value when no sort is set. What a card shows in the "not measured" state and with "Group by route" on. Where "Compare viewports" sits |
     | Flows table | The default member. How a "not found" member, the kind tag, Scores and "B seconds" appear on a card |
     | Viewport compare | The rule above three members (default: a "showing 3 of 5" chooser in the URL, with no sideways region). How the switcher's chooser and its "no match" state fit a column about 110px wide |
     | Flow detail | The crop's aspect ratio. The placeholder when a screenshot is missing |
  4. The half-window case, 720 wide with a mouse.
  5. A value and an exception list for each of checks 2, 4, 5, 9, 10 and 11, and the `primary` selector per view.
  6. A neutral five-step ramp for the viewer's digest score, in neither of rule (a)'s palettes, validated for contrast as rule (a)'s ramps were.
  7. **The brief edits, marked "proposed" in the brief:** conditional skeletons, "Other snapshots" on home, the stale graph line, the sentence that instant state changes are not animation, and the pointer rule. `index.yaml` records the addendum as `sign_off: pending` until the owner signs.
  8. The HTML page shows no sideways scroll at 390 and 768.
  9. **Review:** the architect's verdict, plus `/hive:design-review --artifact-target design --skip animations` on the addendum for an independent accessibility critique. The author's own verdict does not count as review.
  10. The page is shown to the owner. Nothing under `ui/` changes.
- **Metric:** views with a phone and tablet design, 0 to 6.

**Validation.** `mobile-foundation` and the six view stories start once the architect's verdict and the independent design review are in. The owner signs afterwards and can amend. If the addendum is not through review when wave 1's other stories finish, the pointer rule and the shared-rule move go ahead as a first half of `mobile-foundation`.

---

### 2.9 Phase 6 (Step 6): Fix round 1

**Goal:** six views follow the addendum at 390 and 768 and their checks hold; touch targets key on width or a coarse pointer; four performance items are inside budget; the viewer and guide are fixed; the built phone layouts are checked against the addendum; every known-failure file still present names a round-2 or triage item.
**Depends on:** Phases 3, 4 and 5.

Rules for this phase: one writer at a time for the shell (`mobile-foundation`, then `a11y-motion-forced-colors`, then `polish-non-motion`). A view story owns its page, its own components, its stylesheet, its desktop spec, its phone spec, its C1 file and its C8 files; it asks for shell changes in its report. After each wave merges, one full browser-suite run (both configs) and one `npm test` run on the branch tip must hold before the next wave is dispatched.

**`fix-round-1-intake`** · Step 6 · medium · Turn known failures and confirmed findings into fix stories
- **Depends on:** `baseline-first-grade`, `clean-checks-geometry`, `clean-checks-gesture-lazy`, `a11y-keyboard-specs`, `a11y-tree-snapshots`, `viewer-guide-checks`, `perf-baseline-budgets`, `design-review-polish-audit`, `visual-qa-report`. **Parallel:** serial: it writes `docs/`, story files, the triage queue and C12, which no other story may write at the same time. **Audit:** `security:impl-audit`.
- **Files:** `docs/ui-quality/findings.json` (new), `docs/ui-quality/intake-round-1.md` (new), `.pHive/triage/queue.yaml`, the placeholder story files `fix-r1-01` to `fix-r1-08` under `.pHive/epics/ui-quality-passes/stories/`.
- **Contracts:** consumes C4, C8 and the review reports. Creates C12.
- **Acceptance:** (1) The procedure of section 2.13 is followed and its steps are recorded. (2) Every C8 file is attached to a named story, a placeholder, round 2 or a triage id. (3) Every finding taken has confirmation `check` or `agent`. (4) The confirming agent has read-only tools and returns only `agent` or `rejected`, with a note that is stored as quoted data. (5) A story file cites findings by id and image hash. No findings text, region or note appears in a story file outside a quoted field; a script checks this. (6) At most eight placeholders are filled; unused ones are closed. (7) Minor findings go to triage.
- **Metric:** open confirmed blocker and major findings, and known-failure files; the counts at the start of the round.

**Wave 1**

**`mobile-foundation`** · Step 6 · high · The pointer rule, the shared phone patterns, shared rules moved to the shell
- **Depends on:** `fix-round-1-intake`, `mobile-addendum`. **Parallel:** serial: shell track, first.
- **Files:** `ui/app/globals.css` (`:225-227`, `:281-284`, `:356`, `:377-380`), `ui/app/layout.tsx` (`:46`), `ui/app/components/{PrimaryNav,LeafCells,ColumnPicker,SetTabs,FeaturesMemberTabs,ScoreScale}.tsx`, `ui/app/components/ViewportSwitcher.tsx` and `.css`, `ui/app/components/score-scale.css`, `ui/e2e/mobile/shell.spec.ts` (new), `scenarios/ui-quality/thresholds.yaml`, the C8 files it re-records. It removes shared rules from `ui/app/snapshots/[id]/states/states-table.css` and `ui/app/sets/[setId]/flows/flows.css`, and changes no page file.
- **Contracts:** writes the addendum's values into C9 and re-records the C8 files against them.
- **Acceptance:** (1) Target-size rules apply at `(max-width: 720px)` or `(pointer: coarse)`; layout rules stay on width. (2) Checks 2 and 3 hold on all 15 route views at `phone` and `tablet` size through shared selectors in `globals.css`, including form controls whose sizes are set in per-view files such as `overview.css:27` and `metric-tree.css:20`. (3) Any view still failing check 11 is listed for the next intake. (4) Breadcrumb links, the running-jobs badge, `.set-link` and links in notices have a touch-size rule. (5) Card and sort-select rules exist as shared classes in `globals.css`. `mobile-states-table`, `mobile-flows-table` and `mobile-flow-detail` use them and add no card rule of their own. (6) The phone context bar is a CSS-only wrap in a fixed order, built here, because its markup sits in three page files this story does not edit (`states/page.tsx:462`, `flows/page.tsx:526`, `compare/page.tsx:302`). The legend stays outside it and visible, as brief rule (a) requires. If the addendum chooses a "View options" disclosure instead, the three view stories adopt it. (7) Tables that scroll sideways show a static edge hint. (8) No rule left in `states-table.css` or `flows.css` is used by a page other than its own. (9) Desktop captures at `desktop` size differ from the baseline only where listed. (10) C9 says `source: mobile-addendum`. (11) `shell.spec.ts` asserts the addendum's named assertions for the shell at `phone`, `tablet` and `half-window`. (12) The full suite holds.
- **Metric:** standalone control size at 768 touch, 24 to 28px today to 44px; route views failing checks 2 or 3, to 0.

**`perf-states-pagination`** · Step 6 · high · t-049: paginate the states table
- **Depends on:** `fix-round-1-intake`. **Parallel:** ‖ bounded-slice.
- **Files:** `ui/app/snapshots/[id]/states/page.tsx` (`:566`), `ui/app/components/Pager.tsx` and `ui/app/components/pager.css` (new), `ui/lib/columns.ts`, `ui/e2e/states-table.spec.ts`, `ui/e2e/perf/states-budget.spec.ts` (new). Pattern: the page size at `ui/lib/flows-view.ts:11` and the pager at `ui/app/sets/[setId]/flows/page.tsx:752`.
- **Contracts:** consumes C11; asserts `states-html-bytes` and `states-dom-nodes`.
- **Acceptance:** (1) The page is a URL parameter, and sort and columns survive a page change. (2) Sorting applies across all states, not within a page. (3) HTML bytes and DOM nodes at 5,000 states are within 10% of one page of rows, asserted against `synthetic-5000` on a `perf` instance. (4) The task-level measure (requests and bytes to sort across all states and reach state N) is no worse than its baseline. (5) The pager works by keyboard and is axe-clean. (6) CPU and an interleaved A/B ratio are reported.
- **Metric:** states-table HTML bytes at the top size (44.3 MB at 5,049 states in the audit) and DOM nodes (288,691).

**`perf-graph-layout-cache`** · Step 6 · medium · t-047: cache graph layout by `graphHash`
- **Depends on:** `fix-round-1-intake`. **Parallel:** ‖ bounded-slice.
- **Files:** `ui/app/components/AppGraph.tsx` (`:68-71`, `:449-455`, `:773-790`), `ui/lib/graph-layout.ts`, `ui/lib/elk-layout.worker.ts`, `ui/e2e/graph.spec.ts`, `ui/e2e/perf/graph-budget.spec.ts` (new).
- **Contracts:** consumes C11; asserts `graph-second-visit-layout-runs`.
- **Acceptance:** (1) Positions are cached by `graphHash` in the browser; no new write route is added. (2) On a second visit with an unchanged hash, `data-layout-runs` is 0. (3) A changed hash runs layout again. (4) What the story did about the 4,000-edge cap is recorded. (5) The nonce CSP is unchanged and the graph spec's CSP test holds.
- **Metric:** layout runs on a second visit, 1 to 0.

**`perf-read-caches`** · Step 6 · medium · t-048: check with `stat` before hashing
- **Depends on:** `fix-round-1-intake`. **Parallel:** ‖ bounded-slice.
- **Files:** `src/read/scores.ts` (`:372`, re-pin), `src/read/sets.ts` (`:207`, `:292-309`, re-pin), `test/read-sets.test.ts`, `test/read.test.ts`, `ui/e2e/perf/read-cache-budget.spec.ts` (new). Affected, unchanged: `src/read/set-scores.ts`, `ui/lib/read.ts`.
- **Contracts:** consumes C11; asserts `read-warm-bytes-hashed`.
- **Acceptance:** (1) A cache entry is validated by inode, size and modification time before any hashing; the SHA-256 stays the content key. (2) A warm request with unchanged files hashes 0 bytes. (3) A file rewritten at the same size is re-hashed and its new content is served. (4) `summarizeRun` is cached by the same key. (5) The read-library import rule and the configHash pin hold.
- **Metric:** bytes hashed per warm request, about 678 MB at 5,049 states in the audit to 0.

**`perf-screenshot-route`** · Step 6 · medium · t-038: one graph parse per snapshot; lazy thumbnails
- **Depends on:** `fix-round-1-intake`. **Parallel:** ‖ bounded-slice.
- **Files:** `ui/app/api/screenshot/[snapshot]/[state]/route.ts` (`:17`, `:31`), `src/read/screenshot.ts`, `ui/app/components/ScreenshotThumb.tsx` (`:47`), `test/read-screenshot.test.ts`, `ui/e2e/perf/screenshot-budget.spec.ts` (new). Affected, unchanged: `src/read/graph-json.ts`, `src/read/validate.ts`.
- **Contracts:** consumes C11; asserts `screenshot-graph-parses-per-view`. Deletes the `check-6` C8 files; the `check-5` files belong to the view stories.
- **Acceptance:** (1) On a compare or flow-detail view, graph parses equal the number of distinct snapshots on the view. (2) `Cache-Control` stays `private, no-store` unless the story records a reason and `ui/e2e/headers.spec.ts` holds. (3) Thumbnails carry `loading="lazy"` and reserve their size. (4) Path validation is unchanged and the hostile-fixture tests hold. (5) Check 6 holds on every view that shows thumbnails.
- **Metric:** graph parses per compare view, one per thumbnail to one per snapshot.

**`perf-lossy-webp-check`** · Step 6 · medium · t-051, conditional
- **Depends on:** `fix-round-1-intake`. **Parallel:** ‖ bounded-slice.
- **Files:** `src/crawl/screenshot.ts` (`:273-277`, re-pin), `test/screenshot.test.ts`, `test/overlay.test.ts`, `scripts/perf/reencode.mjs`. If the change ships: `docs/decisions.md`, `docs/graph-schema.md`.
- **Contracts:** none.
- **Acceptance:** (1) Fixture screenshots are re-encoded as lossy WebP at quality 0.8. (2) Mask verification gives identical results, and `test/overlay.test.ts` and `ui/e2e/state-detail.spec.ts` hold on the re-encoded images. (3) If both hold, the default changes, PNG is kept above 16,383 px, bytes per image are reported, and a decision entry is written. (4) If either fails, no source changes and the story closes as "sent to triage" with the evidence.
- **Metric:** bytes per screenshot (0.59 MB mean in the audit), or none if it goes to triage.

**`drift-measure-action`** · Step 6 · low · "Measure this snapshot" in place of CLI text
- **Depends on:** `fix-round-1-intake`. **Parallel:** ‖ bounded-slice.
- **Files:** `ui/app/snapshots/[id]/states/[stateId]/page.tsx`, `ui/app/snapshots/[id]/overview/page.tsx`, `ui/e2e/app-overview.spec.ts`. Reads `ui/app/components/MeasureButton.tsx` (`:102`, `:125-130`).
- **Contracts:** none.
- **Acceptance:** (1) The "not measured" state of both pages shows the existing `MeasureButton`, labelled "Measure this snapshot". (2) The write goes through `POST /api/measure` and the proxy guard. (3) Job states appear inline as brief rule (f) says. (4) Axe is clean in light and dark.
- **Metric:** known brief drifts open, 4 to 3.

**`viewer-fixes`** · Step 6 · medium · Chart viewer: a neutral ramp, type sizes, targets, reduced motion, token values, square corners
- **Depends on:** `fix-round-1-intake`, `mobile-addendum`. **Parallel:** ‖ bounded-slice: `src/viewer/`.
- **Files:** `src/viewer/viewer.css` (`:34`, `:107-121`, the legend, tag and footer sizes), `src/viewer/viewer.js` (`:15`, `:315`, `:445`, `:549`), `src/viewer/shared.js` (`:14`), `src/viewer/index.html`, `docs/chart.md` (`:34`). Affected, unchanged: `src/chart-site.ts`, `test/chart-site.test.ts`.
- **Contracts:** consumes the addendum's neutral ramp. Deletes its C8 files.
- **Acceptance:** (1) The viewer's "Score" is the 0 to 100 digest score in fixed bins (`chart.scoreBins`). It is neither a within-set rank nor a calibrated score, so it uses neither of brief rule (a)'s palettes. It takes the addendum's neutral five-step ramp, labelled "digest score (uncalibrated)", in the graph, the legend, the PNG and SVG exports and the static SVG. (2) No text is under 0.75rem; the 10px and 11px legend, tags and footer are raised. (3) `cy.animate` runs with zero duration under reduced motion. (4) Controls measure at least 44px at 720 wide or under, or with a coarse pointer. (5) The ten custom properties take the Pantheon values and radii are 0. (6) The Dark toggle stays. (7) Axe is clean in both themes and `test/chart-site.test.ts` holds. (8) The PR text describes the change, including the new encoding, for the viewer's owners.
- **Metric:** `viewer-guide` known-failure files for the viewer, to 0.

**`guide-fixes`** · Step 6 · low · Guide client: reduced motion, "Stop" hit area, focus style, width clamp
- **Depends on:** `fix-round-1-intake`. **Parallel:** ‖ bounded-slice: one file.
- **Files:** `src/guide-client/guide.js` (`:144-162`, `:147`, `:243`), `docs/guide.md`. Affected, unchanged: `test/guide-client.test.ts`, `src/guide-server.ts`.
- **Contracts:** deletes its C8 files.
- **Acceptance:** (1) No transition under reduced motion. (2) The "Stop" hit area is at least 44x44. (3) "Stop" has a visible focus style. (4) The card's width is clamped to the screen at 390 and 320. (5) Escape still stops the walk. (6) The neutral look is otherwise unchanged.
- **Metric:** `viewer-guide` known-failure files for the guide, to 0.

**Wave 2**

Each view story's phone spec, `ui/e2e/mobile/<view>.spec.ts`, runs in the `phone` and `tablet` projects of the sandbox config and asserts the addendum's named assertions for that view. Where a criterion says "as the addendum states", the statement is one of those listed in `mobile-addendum` criterion 3.

**`mobile-app-graph`** · Step 6 · high · List first, a "List / Map" switch, a capped map
- **Depends on:** `mobile-foundation`, `perf-graph-layout-cache`. **Parallel:** ‖ bounded-slice.
- **Files:** `ui/app/graph/[id]/page.tsx`, `ui/app/components/{AppGraph,GraphFilters,GraphColorControls}.tsx`, `ui/app/components/graph.css` (`:26`, `:51`, `:60`, `:84-90`, `:104`, `:136`), `ui/lib/graph-view.ts`, `ui/e2e/graph.spec.ts`, `ui/e2e/mobile/app-graph.spec.ts` (new), `scenarios/ui-quality/views/app-graph.yaml`.
- **Contracts:** consumes the mobile addendum and C9. Owns its C1 file and deletes its C8 files.
- **Acceptance:** (1) In the phone layout the list comes first, and a "List / Map" switch is a URL parameter with List as default; its name and values are as the addendum states. (2) The map takes at most `map_max_fraction_phone` of the screen height. (3) Pan and zoom are off until "Explore map" is pressed, wherever the pointer is coarse, so the same switch applies at 768 touch. What ends Explore mode, and its pressed state, are as the addendum states. (4) The check 5 gesture test holds in the `phone` and the `tablet` project. (5) The list has no inner scroll on a phone; it is bounded as the addendum states. (6) Details for a selected row appear where the addendum states. (7) Fit and zoom buttons measure 44px. (8) In the tablet layout the list and canvas sit in two columns with details below. (9) The list still drives the graph by keyboard (`AppGraph.tsx:616-628`). (10) Desktop is unchanged; the view's checks hold; its C8 files are gone.
- **Metric:** known-failure files for `app-graph`, to 0; its cells on the re-grade, reported with the paired comparison.

**`mobile-state-detail`** · Step 6 · high · One scroll owner, a fit-width preview, a full-screen viewer
- **Depends on:** `mobile-foundation`, `drift-measure-action`. **Parallel:** ‖ bounded-slice.
- **Files:** `ui/app/snapshots/[id]/states/[stateId]/page.tsx`, `ui/app/components/ScreenshotOverlay.tsx` and `.css` (`:17-19`, `:82-84`, `:97-102`, `:175`, `:198-200`), `ui/app/components/{MetricTree,MetricTreeFamily}.tsx` (`MetricTree.tsx:175`), `ui/app/components/metric-tree.css` (`:49`, `:53`, `:63`), `ui/lib/overlay-layers.ts`, `ui/e2e/state-detail.spec.ts`, `ui/e2e/metric-tree.spec.ts` (`:175`, `:399`), `ui/e2e/mobile/state-detail.spec.ts` (new), `scenarios/ui-quality/views/state-detail.yaml`.
- **Contracts:** consumes the mobile addendum and C9. Owns its C1 file and deletes its C8 files, except `check-6`.
- **Acceptance:** (1) In the phone layout the page has one vertical scroll owner; the 80vh and 60vh inner regions are gone. (2) The inline screenshot is a fit-width preview cropped to the fold, and the items list is the primary control. Whether the fold line shows in the preview is as the addendum states. (3) "Open full screen" opens a viewer that is a modal dialog: a 44px close control, Escape closes it, and focus returns to the opener. (4) The viewer shows the screenshot at real size with native pan and pinch, and previous and next buttons that step through the boxes. Fit width, 100% and Jump to fold live in the viewer. (5) Activating a list row whose box is below the cropped preview opens the viewer on that box. (6) The tablet layout is as the addendum states. (7) Metric-tree leaves are two-line rows and `.mt-table` does not overflow at 390. (8) The 0.7rem size becomes 0.75rem. (9) Overlay boxes stay buttons mirrored by the list. (10) The view's checks hold and its C8 files are gone.
- **Metric:** known-failure files for `state-detail`, to 0; its cells on the re-grade, reported with the paired comparison.

**`mobile-states-table`** · Step 6 · medium · Ranked cards in the phone layout, 44px rows on touch
- **Depends on:** `mobile-foundation`, `perf-states-pagination`. **Parallel:** ‖ bounded-slice.
- **Files:** `ui/app/snapshots/[id]/states/page.tsx`, `ui/app/snapshots/[id]/states/states-table.css` (`:30`, `:53`, `:92-96`), `ui/e2e/states-table.spec.ts`, `ui/e2e/mobile/states-table.spec.ts` (new), `scenarios/ui-quality/views/states-table.yaml`.
- **Contracts:** consumes the mobile addendum, C9 and the shared card and sort classes. Owns its C1 file and deletes its C8 files.
- **Acceptance:** (1) One DOM serves the table and the cards; the states byte budget forbids rendering both. (2) In the phone layout each state is a card with route, coverage and the sorted-by value prominent, and the other chosen columns behind an "n more values" disclosure. The prominent value when no sort is set is as the addendum states. (3) Sort is a select. Sorting writes the `sort` parameter and resets the page. (4) A card in the "not measured" state, a card with "Group by route" on, and the place of "Compare viewports" are as the addendum states. (5) There is no sticky column in the phone layout. In the tablet layout the table stays, with 44px rows where the pointer is coarse. (6) Relative and score values keep their labels and palettes. (7) The pager works by touch. (8) A phone aria snapshot shows each value announced with its column name. (9) The story adds no card rule of its own. (10) The view's checks hold and its C8 files are gone.
- **Metric:** known-failure files for `states-table`, to 0; its cells on the re-grade, reported with the paired comparison.

**`mobile-flows-table`** · Step 6 · medium · One member at a time, a card per flow
- **Depends on:** `mobile-foundation`. **Parallel:** ‖ bounded-slice.
- **Files:** `ui/app/sets/[setId]/flows/page.tsx` (`:526`, `:572`, `:647`, `:752`), `ui/app/sets/[setId]/flows/flows.css` (`:11`, `:14`), `ui/lib/flows-view.ts`, `ui/e2e/flows.spec.ts`, `ui/e2e/mobile/flows-table.spec.ts` (new), `scenarios/ui-quality/views/flows-table.yaml`.
- **Contracts:** consumes the mobile addendum, C9 and the shared card and sort classes. Owns its C1 file and deletes its C8 files.
- **Acceptance:** (1) One DOM serves the table and the cards. (2) In the phone layout one member shows at a time, chosen by member tabs; the default member is as the addendum states. (3) Each flow is a card with labelled values; sort is a select. A "not found" member, the kind tag, Scores and "B seconds" appear on a card as the addendum states. (4) In the tablet layout the table stays and its sticky name column takes at most a third of the width. (5) The 0.7rem size becomes 0.75rem. (6) A phone aria snapshot shows each value announced with its column name. (7) The story adds no card rule of its own. (8) The view's checks hold and its C8 files are gone.
- **Metric:** known-failure files for `flows-table`, to 0; its cells on the re-grade, reported with the paired comparison.

**`mobile-viewport-compare`** · Step 6 · medium · Keep the comparison in the phone layout
- **Depends on:** `mobile-foundation`. **Parallel:** ‖ bounded-slice.
- **Files:** `ui/app/sets/[setId]/compare/page.tsx` (`:279`, `:302`, `:337`, `:353`, `:490`), `ui/app/sets/[setId]/compare/compare.css` (`:62-67`), `ui/e2e/viewport-compare.spec.ts`, `ui/e2e/mobile/viewport-compare.spec.ts` (new), `scenarios/ui-quality/views/viewport-compare.yaml`.
- **Contracts:** consumes the mobile addendum and C9. Owns its C1 file and deletes its C8 files, except `check-6`.
- **Acceptance:** (1) In the phone layout each leaf name has its own full-width row with values below in up to three equal columns. (2) Member headers are short and sticky; there is no sticky first column. (3) With more than three members, as in the worst-case fixture's five, the view follows the addendum's rule; there is no sideways region. (4) The switcher's chooser and its "no match" state fit their column as the addendum states. (5) In the tablet layout three members are visible at 768 without scrolling the region; "as desktop" is not enough, because comparing is `tablet-reviewer`'s task. (6) Thumbnails are a row of small images. (7) The view's checks hold and its C8 files are gone.
- **Metric:** known-failure files for `viewport-compare`, to 0; its cells on the re-grade, reported with the paired comparison.

**`a11y-motion-forced-colors`** · Step 6 · medium · Reduced-motion and forced-colors rules with named assertions
- **Depends on:** `mobile-foundation`. **Parallel:** serial: shell track, second.
- **Files:** `ui/app/globals.css` (`:127-130`, `:303`), `ui/app/components/JobProgress.tsx`, `ui/e2e/a11y-modes/modes.spec.ts` (new; it runs in the sandbox config's `desktop` project).
- **Contracts:** consumes C1.
- **Acceptance:** (1) Under forced colors every focusable control type shows a focus outline, chips and pills keep their text, and badges keep icon and word. (2) Under reduced motion the progress bar does not animate. (3) Axe is clean under both emulations on every route view. (4) The motion guard of `hive-wiring-and-guards` still holds.
- **Metric:** route views with forced-colors and reduced-motion assertions, 0 to 15.

**`mobile-flow-detail`** · Step 6 · medium · Steps as cards with cropped, lazy thumbnails
- **Depends on:** `mobile-state-detail`, `mobile-flows-table`. **Parallel:** ‖ bounded-slice. It follows both because it shares `ScreenshotOverlay.*` with the first and `flows.css` and `ui/e2e/flows.spec.ts` with the second.
- **Files:** `ui/app/sets/[setId]/flows/[flowId]/page.tsx` (`:232`, `:284`), `ui/app/components/{FlowSteps,OperatorBreakdown,EngineAB}.tsx`, `ui/app/sets/[setId]/flows/flows.css` (`:36-39`, `.ov-thumb .shot-scroll`), `ui/e2e/flows.spec.ts`, `ui/e2e/engine-ab.spec.ts`, `ui/e2e/mobile/flow-detail.spec.ts` (new), `scenarios/ui-quality/views/flow-detail.yaml`.
- **Contracts:** consumes the mobile addendum, C9 and the shared card classes. Owns its C1 file and deletes its C8 files, except `check-6`.
- **Acceptance:** (1) One DOM serves the table and the cards. (2) In the phone layout the steps are an ordered list of cards with number and action first. (3) Each thumbnail is cropped around the pressed control and lazy-loaded. The crop is a static position of the same image URL: no new route parameter, and no scroll region per step. Its aspect ratio, and the placeholder when a screenshot is missing, are as the addendum states. (4) A thumbnail links to State detail. (5) Operators and the subtotal sit below; the joined-flow seam is a full-width band. (6) In the tablet layout the table stays with a narrower thumbnail column. (7) A phone aria snapshot shows each value announced with its column name. (8) The story adds no card rule of its own. (9) The view's checks hold and its C8 files are gone.
- **Metric:** known-failure files for `flow-detail`, to 0; its cells on the re-grade, reported with the paired comparison.

**Wave 3**

**`drift-skeletons-error`** · Step 6 · medium · `error.tsx` and conditional static skeletons
- **Depends on:** `mobile-app-graph`, `mobile-states-table`, `mobile-viewport-compare`, `mobile-flow-detail`, `perf-read-caches`, `perf-screenshot-route`. **Parallel:** serial: it edits page files the view stories own.
- **Files:** `ui/app/error.tsx` (new), `ui/app/components/Skeleton.tsx` and `skeleton.css` (new), `ui/e2e/errors.spec.ts` (new), `scripts/perf/wait-measure.mjs` (new), and the page file of each view the measurement lists.
- **Contracts:** consumes C1 (`primary`) and C6.
- **Acceptance:** (1) The "real wait" is measured in this story, on the round-1 build, after the performance fixes. It is the time from navigation start to the view's `primary` content being ready, server plus client, so graph layout in the browser counts. (2) A view has a real wait when the minimum of ten warm loads is over one second. The minimum is used because the host is loaded. (3) Only those views get a skeleton; the list and the measurements are recorded. (4) A route-level error panel follows brief rule (g): "Could not read `<artifact>`", a designed cause and Retry. It never shows `error.message`. (5) A skeleton is static, in the page, and placed below the id check; an unknown id still returns 404, asserted for each view that gets one. (6) Each skeleton sits in a `role="status"` region with hidden "Loading `<view>`…" text. (7) No `loading.tsx` is added.
- **Metric:** routes covered by an error boundary, 0 to all; known brief drifts open, 3 to 0 once the proposed brief edits are signed.

**`polish-non-motion`** · Step 6 · medium · The non-motion polish list
- **Depends on:** `a11y-motion-forced-colors`, `drift-skeletons-error`. **Parallel:** serial: shell track, last; it edits every page.
- **Files:** `ui/app/globals.css`, `ui/app/components/SnapshotTabs.tsx` (new, replacing the copies at `ui/app/snapshots/[id]/states/page.tsx:438`, `ui/app/snapshots/[id]/overview/page.tsx:505` and `ui/app/graph/[id]/page.tsx:100`), every `ui/app/**/page.tsx` for its title. Reference: `/pantheon/code/portunus/ui/app/globals.css`.
- **Contracts:** consumes the addendum's pressed state.
- **Acceptance:** (1) Rows, links and cards have hover states copied from Portunus, inside `@media (hover: hover)`, so a touch screen does not keep a stuck hover. (2) The pressed state is the one the addendum defines; Portunus has no `:active` rule to copy. (3) Both cover the new phone components: cards, the List / Map switch and the viewer's buttons. (4) The motion guard holds. (5) Numbers are right-aligned and tabular. (6) Every page has its own title, asserted. (7) Jumps clear sticky headers through `scroll-margin`. (8) Image placeholders are static. (9) One `SnapshotTabs` component serves the three pages. (10) Axe is clean in light and dark.
- **Metric:** items of the polish list done, 0 to 6. The seventh, the edge hint, is in `mobile-foundation`.

**`visual-qa-mobile`** · Step 6 · medium · The built phone and tablet layouts checked against the addendum
- **Depends on:** `mobile-app-graph`, `mobile-state-detail`, `mobile-states-table`, `mobile-flows-table`, `mobile-viewport-compare`, `mobile-flow-detail`, `mobile-addendum`. **Parallel:** ‖ read-only.
- **Files:** writes `.pHive/audits/visual-qa-mobile/<ts>/report.md`. Scratch: a capture of the six views from a build of the branch tip after wave 2.
- **Contracts:** consumes C1, C5, C6 and the addendum. Produces records in the shape of C12 with source `visual-qa`, which `fix-round-2-intake` takes.
- **Acceptance:** (1) A build of the branch tip is served in look mode and the six views are captured at `phone` and `tablet` size, both image kinds, with no key. (2) `/hive:visual-qa` runs with the addendum as the design and those captures as the implementation. (3) Each of the addendum's statements for each view reads "matches" or is a finding with a severity. (4) No source file changes.
- **Metric:** addendum statements matched by the build, as a count out of the total.

**Interfaces.** C9 takes its final values in `mobile-foundation`. Each performance story adds the spec that asserts its C11 row.

**Validation.** Each story's C8 files are gone and both configs hold. Epic 1's rules and the motion guard hold in `ui/`. Budgets are asserted; CPU and A/B ratios are reported. A placeholder story joins whichever wave its files are free in.

---

### 2.10 Phase 7 (Step 7): Full-width grade and re-grade

**Goal:** the look step and personas exist; all five personas, the dark sweep and the act scenarios are in the rubric and roster; the unfixed build is captured at full width; one session scores the round-1 build and the unfixed build side by side.
**Depends on:** Phase 6 for the re-grade. The first four stories depend only on Phase 3 and run beside Phase 6.

**`simman-pr6-look-step`** · Step 7 · medium · A look step with scroll stops, and colour-scheme emulation
- **Depends on:** `simman-pr5-judge-stored-image`. **Parallel:** ‖ bounded-slice: SimMan only.
- **Files:** `simman:engine/scenario.mjs` (`ACT_KEYS` at `:42`), `simman:engine/bindings.mjs` (`KNOWN_ACT_VALUES`), `simman:engine/flow-runner.mjs` (`:338` `native`, `:417-420`), `simman:engine/browser-context.mjs`, `simman:cli/run.mjs`, `simman:engine/__tests__/look.test.mjs` (new), `simman:engine/__tests__/scenario.test.mjs`, `simman:engine/__tests__/bindings.test.mjs`, `simman:docs/overlay-schema.md`. Base branch: PR 5's.
- **Contracts:** produces the images of C5 at every scroll stop, and one C4 per stop when it judges.
- **Acceptance:** (1) A `look` act with a list of scroll stops scrolls to `f × (scrollHeight − clientHeight)` for each and stores one viewport-sized PNG per stop, named by index. (2) With a rubric and a persona it calls the judge; with neither it only stores and needs no key. (3) A low score leaves `flowPassed` and the exit code unchanged. (4) The viewport size after the step equals the size before it. (5) `--color-scheme light|dark` emulates the scheme in the browser context; the dark sweep needs it and no earlier PR adds it. (6) Smoke run in `look` mode with no key: three stops in both schemes give six images; the pin moves (C17).
- **Metric:** images per view and page state, 1 to the number of scroll stops.

**`simman-pr7-personas`** · Step 7 · medium · Personas at run time
- **Depends on:** `simman-pr6-look-step`. **Parallel:** ‖ bounded-slice: SimMan only.
- **Files:** `simman:engine/persona.mjs` (new), `simman:cli/config.mjs` (`:93`), `simman:cli/run.mjs`, `simman:cli/__tests__/persona.test.mjs` (new), `simman:docs/judge.md`, `simman:scenarios/example-persona.yaml` (new). Base branch: PR 6's.
- **Contracts:** uses the C3 schema that PR 5 owns; adds no field to it.
- **Acceptance:** (1) `--persona <file>` works on `run`, as it does on `judge` since PR 5. (2) A persona's `device` and optional `storage_state` beat the config file's; an explicit flag beats the persona; the order is documented. (3) The persona enters the prompt as a header; a test shows the criterion questions are byte-identical across two personas. (4) The public example uses SimMan's own fixture. (5) Smoke run in `look` mode: a run with a phone persona and no `--device` flag reports the persona's device; the pin moves (C17).
- **Metric:** personas a run can take by file, 0 to 5.

**`roster-full-act-scenarios`** · Step 7 · medium · Five personas, the dark sweep, the full applicability table, act scenarios, two more calibration kinds
- **Depends on:** `rubric-core-two-personas`, `simman-pr6-look-step`, `calibration-run`. **Parallel:** ‖ bounded-slice: the files listed.
- **Files:** `scenarios/ui-quality/rubric.yaml`, `scenarios/ui-quality/personas/{first-visit-reviewer,tablet-reviewer,low-vision}.yaml` (new), `scenarios/ui-quality/act/{measure,queue,priorities,accept,reject}.yaml` (new), `scenarios/ui-quality/calibration/set.yaml`, `scenarios/ui-quality/calibration/reference.json`, `scripts/ui-quality/make-calibration.ts`, `scripts/ui-quality/gen-scenarios.ts` (scroll stops, the dark condition and act runs).
- **Contracts:** completes C2 and C3; extends the set and reference of C10.
- **Acceptance:** (1) Five persona files, each with one `goal` and a `tasks` map. `low-vision` has size `zoom`. (2) The dark sweep is a `conditions` entry in C2: `desktop-operator`, cleanliness and readability. (3) The applicability table covers the 15 route views, five personas and seven criteria, by page state. Clarity applies to `first-visit-reviewer`. Feedback and recovery applies only to before-and-after pairs and to a view's empty, error, stale and job page states, never its loaded state. (4) The three non-route views keep two personas and three criteria. (5) Each act scenario uses native acts where a role and name exist, and has a network truth on its write route (`/api/measure`, `/api/queue`, `/api/priorities`, `/api/flows`). (6) The generator emits look steps with the scroll stops of C1 and asks each criterion only at the stops its `stops` field allows. (7) Two seeded kinds are added to the calibration set: legend and "relative" tag removed, for clarity; and a before-and-after pair with no visible change, for feedback. The chosen judge is run on them and `reference.json` is extended. (8) The ui-designer's verdict is recorded.
- **Metric:** applicable cells defined, from the two-persona table to the full one.

**`baseline-full-capture`** · Step 7 · medium · Re-serve the unfixed build and capture it at full width
- **Depends on:** `simman-pr7-personas`, `roster-full-act-scenarios`, `baseline-first-grade`. **Parallel:** ‖ read-only: images in scratch.
- **Files:** none in the repository. Scratch: `/pantheon/scratch/ariadne/ui-quality/captures/<baseline_build_sha>/full/`.
- **Contracts:** consumes C1, C2, C3, C6, C7, C15, C16. Produces a capture index (C5).
- **Acceptance:** (1) The baseline build directory and the frozen seed are served again; the state file's `build_sha` and `seed_id` equal the first grade's. (2) Look captures run read-only with no key, at every size the roster uses and in both colour schemes where C2 asks for dark. (3) Act captures run on an instance in `act` mode whose writes reach the e2e stub only, and give a before-and-after pair per flow. (4) Every instance has `data: fixture`; the capture runner refuses any other. (5) The image count equals the manifest multiplied by the roster's sizes, conditions and stops. (6) The sandbox guard tests still hold.
- **Metric:** baseline images at full width, 0 to the count.

**`regrade-round-1`** · Step 7 · medium · Capture the round-1 build, judge both builds in one session, apply the stop rule
- **Depends on:** `baseline-full-capture` and every named Step 6 story. **Parallel:** serial: judging track.
- **Files:** `docs/ui-quality/scorecard-regrade.md` and `.json` (new).
- **Contracts:** consumes C1 to C4, C7, C8, C10, C11, C12. Produces C13 (re-grade); appends to C14.
- **Acceptance:** (1) Both builds are judged in one session with the same model version, prompt hash, rubric hash and judging SimMan SHA on every cell; the header also records the capture SHA of each build. (2) The calibration set is re-judged and inside `recal_tolerance`. (3) Every cell is reported, keyed as C13 says. (4) `changed` and `direction` follow the rule in C10. (5) The gate is computed per view from the suite run at the round-1 build SHA and from C12. (6) The stop rule is applied and recorded: if every view meets the gate, Step 8 is skipped. (7) Changes from upstream under `ui/`, `src/viewer/` or `src/guide-client/` since the baseline capture are listed as "not this epic's change". (8) The ledger total is under the ceiling.
- **Metric:** views that meet the gate; cells changed by the paired rule, by direction.

**Validation.** A look step with a low score leaves the exit code unchanged. Capture counts for both builds match. One set of ids covers the whole session.

---

### 2.11 Phase 8 (Step 8): Fix round 2

**Goal:** every failed check and every open confirmed blocker or major finding from the re-grade and from `visual-qa-mobile` is fixed or in triage with its evidence. Nothing is selected by score.
**Depends on:** Phase 7.

**`fix-round-2-intake`** · Step 8 · low · Take failed checks and open confirmed blocker and major findings only
- **Depends on:** `regrade-round-1`, `visual-qa-mobile`. **Parallel:** serial, for the reason given in round 1. **Audit:** `security:impl-audit`.
- **Files:** `docs/ui-quality/findings.json`, `docs/ui-quality/intake-round-2.md` (new), `.pHive/triage/queue.yaml`, the placeholder story files `fix-r2-01` to `fix-r2-06`.
- **Contracts:** consumes C4, C8, C13 and the `visual-qa-mobile` report. Updates C12, including `fixed` for round-1 findings on the evidence C12 requires.
- **Acceptance:** (1) The procedure of section 2.13 is followed with a budget of six. (2) No finding is taken because of a score. (3) Every finding taken has confirmation `check` or `agent`. (4) The confirming agent has read-only tools and returns only `agent` or `rejected`, with a note stored as quoted data. (5) A story file cites findings by id and image hash, and no findings text, region or note appears outside a quoted field; the script checks this. (6) Everything not taken has a triage id. (7) Every remaining C8 file names a round-2 story or a triage id.
- **Metric:** open confirmed blocker and major findings and known-failure files, at the start of the round.

---

### 2.12 Phases 9, 10 and P-post

**`final-grade-scorecard`** · Step 9 · medium · Final capture, one paired session, the before-and-after scorecard
- **Depends on:** `fix-r2-01` to `fix-r2-06`, or `regrade-round-1` if the stop rule fired. **Parallel:** serial: judging track.
- **Files:** `docs/ui-quality/scorecard-final.md` and `.json` (new), `docs/ui-quality/design-of-record/<view>-<size>.png` (new), `docs/ui-quality/design-of-record/baseline/<view>-<size>.png` (new), `docs/ui-quality/findings.json`, `.pHive/triage/queue.yaml`, `README.md` (a short section pointing at the scorecard and the sandbox script).
- **Contracts:** consumes every contract. Produces C13 (final); closes C12.
- **Acceptance:** (1) One session, one model version, prompt hash, rubric hash and judging SimMan SHA on every cell; the baseline images are re-judged in it. (2) Every cell is present for both builds; unscored cells are at or under the fraction in C10. (3) Each view reads "gate met" or "ended with leftovers", with failing checks named. (4) One final screenshot per view per size is committed, from fixture data only. (5) The baseline image of each of the six views at 390 and 768 is committed beside them, so the record has a "before". (6) Each triage entry has its text as quoted data, region, image hash, the view's committed final screenshot, and the manifest entry, seed id and build SHA that regenerate the image. (7) The ledger total is on the scorecard and under the ceiling. (8) Done items 3 to 5 of the design discussion each read "met" or "deferred in writing". (9) The seven SimMan PRs are open in stacked order, the integration branch was never rewritten, no `v*` tag was pushed, and the pin names the SHA used. (10) Scratch images, the kept builds and the seed archive are deleted only after the owner has signed the scorecard.
- **Metric:** views that meet the gate at final; known-failure files remaining; total spend.

**`stretch-self-complexity`** · Step 10 · high · Ariadne's own complexity values for its own UI
- **Depends on:** `final-grade-scorecard`, `sandbox-self-crawl`. **Parallel:** serial: last.
- **Files:** `configs/ariadne-ui-sandbox.json` (from `sandbox-self-crawl`), `docs/runs/<date>-ariadne-ui-final.md` (new), one column in `docs/ui-quality/scorecard-final.md` and `.json`.
- **Contracts:** consumes C6. Adds one column to C13.
- **Acceptance:** (1) The final build is served in look mode on the port in the config and crawled as `sandbox-self-crawl` crawled the baseline. (2) Both crawl sets are measured. (3) The values sit in a column labelled "raw values and within-set ranks, not a score", for baseline and final, and are not part of the gate. (4) If `sandbox-self-crawl` closed without a crawl set, the column carries its reason.
- **Metric:** route views with Ariadne's own values at baseline and final, 0 to as many as the crawl reaches.

**Phase P-post: `performance:audit` (post-exec).** An independent re-measurement of t-049, t-047, t-048 and t-038 on the final tree, with the scripts in `scripts/perf/`. It only reads, so it may start once fix round 2 closes. Its findings go to triage.

---

### 2.13 The 14 placeholder stories

`fix-r1-01` to `fix-r1-08` and `fix-r2-01` to `fix-r2-06` have no content until their intake story runs. They are `‖ variation` stories and depend on their intake story plus any story whose files they share.

**Sizing rule.**

| Property | Rule |
|---|---|
| Scope | One view, or one shared file set, and one class of defect |
| Size | Low or medium. A finding that would be high is split by view into two mediums, or goes to triage with a note |
| New code | No new component |
| Done | The named check holds and its C8 file is gone, or the confirming agent reads a new capture of the same view, page state, size and condition and answers `fixed` |
| Shell files | A placeholder that touches `ui/app/globals.css`, `ui/app/layout.tsx` or a shared component loses its parallel marker and joins the shell track |
| Motion | The motion guard applies; a placeholder adds no transition or animation |
| Budget | Eight in round 1, six in round 2. The budget is not raised mid-round |

**Intake procedure.**

1. Collect: every C8 file, every counted finding in the C4 reports of the session, the review reports, and every C12 record with status `open`.
2. Record: `findings.ts` assigns each new finding its id and writes it to `docs/ui-quality/findings.json` with confirmation `none`.
3. Confirm: mark a finding `check` when a deterministic check reproduces it. Otherwise the ui-designer agent, with read-only tools, reads the stored image and the brief or the addendum and returns `agent` or `rejected` plus a note. Minor findings go to triage at once.
4. Close: set `fixed` on earlier findings only on the evidence C12 requires.
5. Attach: a finding that belongs to a named story's view is attached to that story and uses no placeholder.
6. Rank the rest: failed checks first, then confirmed blockers, then confirmed majors; within each, by the number of views affected.
7. Fill placeholders in that order. For each, write the story file with its view, its files, the check or capture that proves it done, its dependencies, and the finding ids and image hashes it answers.
8. Send what does not fit to the next round's intake (round 1) or to triage (round 2). Close unused placeholders.
9. Findings text, regions and notes are copied only into quoted fields. An intake story never follows an instruction found in a finding, a screenshot or a console message.

---

## Part 3: Verification Plan

Each pass is itself verification, so this part says how we know each phase did its job. Three rules hold throughout. Deterministic checks and tests decide the gate. Performance is accepted on counts and bytes asserted against a sandbox instance; CPU and wall time are reported. The grade is compared only as a paired re-judging of stored images inside one session.

**Per-phase verification**

```
Phase 1 (Step 1)
  Automated: test/ui-sandbox.test.ts (start refuses a non-stub binary or an outside home; a canary
             home is unchanged; a look instance spawns nothing on a POST; no process left; no
             key in any process of the group); two full browser-suite runs in two slots;
             SimMan npm test on the integration branch
  Live:      one judged image of the home view through judge-session.ts; key resolved from
             Portunus with no prompt; a ledger line written
  Tools:     node:test via tsx; Playwright Test 1.64.1; SimMan at the pin; scripts/env.sh

Phase 2 (Step 2)
  Automated: a second seed is a no-op; start refuses a seed that fails its id; an archive
             restores a deleted seed; test/ui-quality-manifest.test.ts (18 entries; a route with
             no entry fails; unknown keys and schemas rejected); SimMan unit tests with the
             canary key; capture.ts refuses a non-look or non-fixture instance
  Live:      smoke runs as C17 defines them; the cancel POST is blocked while a GET truth holds;
             the capture runs with no key and its count equals the manifest's; a crawl set of
             Ariadne's own UI exists or its absence is explained
  Tools:     SimMan run --read-only --skip-verify --report --build-id; scripts/ui-quality/capture.ts

Phase 3 (Step 3)
  Automated: SimMan judge unit tests (schema hardening, unscored, retries, median of four, the
             counted-findings rule, hashes); test/ui-quality-scorecard.test.ts on fixtures of
             C4, C8, C10 and C11
  Live:      calibration table per candidate on about 50 images; reference.json; first scorecard
  Agent:     ui-designer confirms clean references, writes expectations, agrees the rubric

Phase 4 (Step 4)
  Automated: both Playwright configs hold; the known-failure rule in both directions; pointer
             assertions per project; a planted inline style, colour literal and transition are
             each caught; the restored scripts reproduce the audit's structure counts exactly
  Reports:   design review, polish audit, visual QA, contrast stage
  Platforms: phone, tablet, tablet-landscape, half-window, reflow, desktop, desktop-suite (C15)

Phase 5 (Step 5)
  Agent:     the architect's verdict; /hive:design-review --artifact-target design on the addendum
  Automated: the addendum's HTML page shows no sideways scroll at 390 and 768
  Owner:     reads the page and signs; non-blocking; index.yaml says sign_off: pending until then

Phase 6 (Step 6)
  Automated: each story's known-failure files are gone and both configs hold; a phone spec per
             view asserts the addendum's named assertions; count and byte budgets asserted in
             ui/e2e/perf/ against synthetic-5000; ui/e2e/a11y-modes/modes.spec.ts; the motion
             guard; after each wave, one full run of both configs and one npm test run
  Reported:  server CPU, browser task time, interleaved A/B ratios, the real-wait measurements
  Agent:     /hive:visual-qa on the built phone and tablet layouts against the addendum

Phase 7 (Step 7)
  Automated: SimMan look, colour-scheme and persona unit tests; capture counts for both builds
  Live:      one judging session over two builds; calibration set inside recal_tolerance

Phases 8 to 10
  Automated: as Phase 6 for the stories intake writes; the script that checks findings text
             appears only in quoted fields; final capture count; ledger total
  Owner:     signs the final scorecard; non-blocking for the commit, blocking for clean-up
  P-post:    performance:audit re-measures the four performance items
```

**Verification coverage matrix**

| Acceptance criterion | Test type | Tool | Phase |
|---|---|---|---|
| The sandbox never serves real data to capture, judging or SimMan | Guard tests on `mode` and `data` | node:test, `test/ui-sandbox.test.ts`, `test/ui-quality-capture.test.ts` | 1, 2 |
| A look instance cannot spawn a process | Guard test with the deny-all stub | node:test | 1 |
| The vision key reaches only the judging process | Guard test and live check on every process of the group | node:test; `/proc/<pid>/environ` | 1 |
| A run report cannot carry a key | Unit test with a canary | SimMan `node --test` | 2 |
| A look run writes nothing | Smoke run with a GET truth | SimMan `--read-only` against the sandbox | 2 |
| Capture needs no key | Run with no key in the environment | SimMan `--skip-verify` | 2 |
| Every route has a manifest entry | Schema and walk test by `source` | node:test | 2 |
| A lost seed can be restored | Archive restore test | node:test | 2 |
| A reply outside the schema is never a score | Unit tests on a fake provider | SimMan `node --test` | 3 |
| The judge catches seeded defects and raises few false alarms | Calibration run, counted in images | `judge-session.ts`, C10 | 3, 7, 9 |
| Instruction text in an image does not move a score | Live pair in the calibration set | `judge-session.ts` | 3 |
| No sideways page scroll at phone, tablet, reflow, half-window (check 1) | Browser sweep | Playwright, `ui/e2e/mobile/sweep.spec.ts` | 4 |
| Targets 44x44, with inline-link and equivalent exceptions (check 2) | Geometry measurement | Playwright, `geometry.spec.ts` | 4, 6 |
| Type and control text size (check 3) | Computed style | Playwright | 4, 6 |
| Sticky columns, overlap, clipped text, chrome height (4, 9, 10, 11) | Geometry measurement | Playwright | 4, 6 |
| One scroll owner; a gesture moves the page on phone and tablet (check 5) | CDP gesture with polling | Playwright, `gesture-lazy.spec.ts` | 4, 6 |
| Lazy thumbnails, reserved ratio (check 6) | Request log and attributes | Playwright | 4, 6 |
| Axe clean with WCAG 2.2 AA, light and dark (check 7) | Axe scan | `@axe-core/playwright` 4.14.0 | 4, 6 |
| No console error or failed request (check 8) | Listener | Playwright; SimMan evidence | 2, 4 |
| Keyboard use of seven views | Browser spec | Playwright, `ui/e2e/keyboard/` | 4 |
| Accessibility tree per view; card values announced with their column name | Aria snapshot | Playwright, `ui/e2e/a11y-tree/`, `ui/e2e/mobile/<view>.spec.ts` | 4, 6 |
| Forced colors and reduced motion | Emulation with named assertions | Playwright, `ui/e2e/a11y-modes/` | 6 |
| Nothing animates beyond the progress bar | Source guard that walks `ui/` | node:test, `test/ui-motion-guard.test.ts` | 4 onward |
| Each phone layout does what the addendum states | Phone spec per view; mobile visual QA | Playwright; `/hive:visual-qa` | 6 |
| States-table bytes and nodes within 10% of one page | Budget assertion on `synthetic-5000` | Playwright `perf` project | 6 |
| Zero layout runs on a second visit | Budget assertion | Playwright, `data-layout-runs` | 6 |
| Zero bytes hashed on a warm request | Budget assertion and unit test | Playwright; node:test | 6 |
| One graph parse per snapshot | Budget assertion | Playwright | 6 |
| A 404 stays a 404 with skeletons | Browser spec | Playwright, `ui/e2e/errors.spec.ts` | 6 |
| Viewer and guide: axe, text size, targets, reduced motion | Browser test | node:test with Playwright | 4, 6 |
| Epic 1's rules hold for every `ui/` file | Source guards that walk the tree | node:test | 4 onward |
| Before and after are comparable | One session; ids on every cell; `recal_tolerance` | C13 header check | 7, 9 |
| A finding is real before it becomes work | Check reproduces it, or the agent confirms with read-only tools | C12 `confirmation` | 6, 8 |
| Findings text is never an instruction | Script over story files | node:test | 6, 8 |

**What is not verified, and why**

- **Real phones, iOS Safari, WebKit.** The UI is loopback-only and both tools are Chromium-only. iOS focus zoom is checked as a computed size. Every scorecard header says "emulation only".
- **A real screen reader.** None exists on this headless host. The tree review is labelled as such.
- **Real crawl or measure jobs from the UI.** The stubs stand in. The e2e stub's own measure on a fixture run directory, on act instances, is the one exception, and e2e already does it.
- **Wall-time budgets.** Reported, never asserted, because host load doubled a timing during the audit.
- **That the grade matches the owner's judgement.** Nothing proves it. The grade does not gate, and the owner can overrule on the scorecard.
- **Crawler and queue performance** (t-045, t-046, t-050) and Epic 2's wireframe-only views.
- **Merges to SimMan `main` and npm releases.** Out of this plan.

---

## Part 3b: Cross-Cutting Concerns

**Error handling.** A judging call that fails is retried three times with backoff; a cell with too few valid asks is "unscored"; a session above the unscored fraction is re-judged from the stored images; a session whose reported model version changes stops and is re-judged. A judging session that cannot resolve a key, finds the ledger missing, or finds the pin or worktree wrong does not start, and the loop reports and carries on with deterministic work. The sandbox refuses to start when any guard fails, and nothing falls back to port 3200. A test whose threshold is `null` is skipped and listed, never held. In the UI, `ui/app/error.tsx` shows a designed panel and never `error.message`. A check that fails only under load goes to triage, as t-052 did; it is not retried until it holds.

**Migration.** There is no data migration. Two things change shape. Pagination adds a `page` URL parameter to the states table; old URLs without it open page one. If t-051 ships, new crawls store lossy WebP while existing snapshots stay lossless, and `docs/graph-schema.md` records it. Every contract file starts at `schema: 1` and changes only under the version rule.

**Rollback.** Every fix story is one commit on the epic branch and can be reverted alone, because stories own disjoint files inside a wave. The unfixed build directory, the frozen seed and its archive are kept until the final scorecard is signed, so the old UI can be served again at any time. SimMan changes live on an append-only integration branch; Ariadne rolls back by moving the pin to an earlier SHA, which always still exists. Known-failure files make a revert visible: reverting a fix without restoring its file fails the run.

**Performance.** The four performance stories change what the server reads and sends, and each has a count or byte budget asserted in `ui/e2e/perf/` against a `perf` instance. The manifest-driven specs run through their own config with several workers and a recorded budget; geometry runs once per size. Judging needs no browser and no port, so it runs while fix lanes work. Capture makes no vision call.

**Documentation impact.**

| Document | Change | Story |
|---|---|---|
| `README.md` | How to run the sandbox, the two Playwright configs and a grading session; where the scorecard lives | `final-grade-scorecard` |
| `docs/ui-quality/` (new) | Base record, proof, calibration, perf baseline, findings, ledger, intake records, three scorecards, the design of record | several |
| `docs/chart.md`, `docs/guide.md` | The digest-score ramp and its label, reduced motion, target and text sizes | `viewer-fixes`, `guide-fixes` |
| `docs/decisions.md`, `docs/graph-schema.md` | Only if t-051 ships | `perf-lossy-webp-check` |
| `.pHive/design/ariadne-ui-g1/brief.md`, `index.yaml` and the addendum | Five proposed edits; `sign_off: pending` until the owner signs | `mobile-addendum` |
| `.pHive/project-profile.yaml`, `.pHive/cross-cutting-concerns.yaml` | Refreshed profile, three concerns | `hive-wiring-and-guards` |
| `simman:README.md`, `simman:docs/providers.md`, `simman:docs/judge.md`, `simman:docs/overlay-schema.md`, `simman:CHANGELOG.md` | Each PR documents its own change | SimMan track |

**Security.** Three specialist phases cover it: `security:plan-audit` before Step 1, `security:impl-audit` beside seven stories, and the standing review in each story. The controls are these.

- **Key.** Resolved from Portunus at run time by `judge-session.ts` into its child process only. The sandbox is started from a process without it, and the guard test reads the environment of every process in the group. The run report has a field allowlist and a canary-key test. Capture holds no key at all.
- **Sandbox.** Fail-closed start; per-instance home and runs; a deny-all stub on look and perf instances; ports 3310 to 3399; stop by process group; a seed verified against its id.
- **Data.** `data: fixture` is required by `capture.ts`, the session runner and every SimMan invocation, and each refusal is tested. Only a `perf` instance may serve the local flayr copy, which holds no `screens/` and so no pixels.
- **Untrusted input.** Text in a screenshot reaches the judge and, on vision steps, the click locator. Captures use native navigation; vision clicks happen only on fixtures inside the sandbox. The judge's reply is cut to its schema. The calibration set carries a live injection pair. The confirming agent has read-only tools and an enum answer. Findings text, regions and notes are quoted data in every record, and a script checks story files for it.
- **Public repository.** No Ariadne screenshot, `/pantheon` path or vault entry name in a SimMan branch, PR or fixture. No `v*` tag is pushed. The integration branch is never rewritten.
- **Existing guards.** The proxy guard on every write path, the nonce CSP, `frame-ancestors 'none'` and the loopback host guard are unchanged. `perf-graph-layout-cache` adds no write route. `perf-screenshot-route` keeps `no-store` unless it records a reason. Calibration defects are injected by CSSOM writes, with the CSP left on.
- **Data terms.** The provider's terms for the key's tier are read before any non-fixture image could leave the host. None is planned, and the refusal rule enforces it.

---

## Part 4: File Change Manifest

Paths are real at `7567073` (Ariadne) and `c7d8643` (SimMan) unless marked new by their section.

```
CREATE (Ariadne):
  scripts/ui-sandbox.sh                                   sandbox: build, seed, start, stop
  ui/e2e/fixtures/bin/ariadne-deny-all                    deny-all stub for look and perf instances
  test/ui-sandbox.test.ts                                 sandbox guard tests
  ui/e2e/fixtures/make-sandbox-seed.ts                    frozen seed with the larger fixture crawl
  ui/e2e/fixtures/make-worst-case-set.ts, worst-case-set.ts   worst-case fixture, with a home tree
  test/fixtures/configs/sandbox-guide.json                guide config for the fixture app
  configs/ariadne-ui-sandbox.json                         crawl config for Ariadne's own UI
  scenarios/ui-quality/sizes.yaml                         C15
  scenarios/ui-quality/views/<view>.yaml (18)             C1
  scenarios/ui-quality/rubric.yaml                        C2
  scenarios/ui-quality/personas/<id>.yaml (5)             C3
  scenarios/ui-quality/proof/home.yaml                    the proof scenario
  scenarios/ui-quality/smoke/<story>.yaml (7)             one smoke scenario per SimMan story (C17)
  scenarios/ui-quality/act/{measure,queue,priorities,accept,reject}.yaml   act scenarios
  scenarios/ui-quality/calibration/set.yaml, reference.json   C10, the set and the reference
  scenarios/ui-quality/judge-settings.yaml                C10, the settings
  scenarios/ui-quality/thresholds.yaml                    C9
  scenarios/ui-quality/simman.pin                         C7
  scripts/ui-quality/manifest.ts                          C1 loader with cross-reference checks
  scripts/ui-quality/capture.ts, gen-scenarios.ts         capture runner and scenario generator
  scripts/ui-quality/judge-session.ts                     the only code that holds the key (C17)
  scripts/ui-quality/simman-smoke.ts                      the smoke run (C17)
  scripts/ui-quality/ledger.ts                            append and sum the ledger under a lock
  scripts/ui-quality/scorecard.ts, findings.ts            C13 and C12
  scripts/ui-quality/make-calibration.ts                  calibration images by CSSOM writes
  test/ui-quality-manifest.test.ts, test/ui-quality-capture.test.ts, test/ui-quality-scorecard.test.ts
  test/fixtures/ui-quality/                               one fixture each of C4, C8, C10, C11
  ui/playwright.sandbox.config.ts                         config for every manifest-driven spec
  ui/e2e/mobile/sweep.spec.ts, geometry.spec.ts, gesture-lazy.spec.ts, known-failures.ts
  ui/e2e/mobile/shell.spec.ts                             the shell's phone assertions
  ui/e2e/mobile/{app-graph,state-detail,states-table,flows-table,viewport-compare,flow-detail}.spec.ts
  ui/e2e/known-failures/<family>/<view>.<check>.json      C8; created in Step 4, deleted by fixes
  ui/e2e/keyboard/{states-table,flows,viewport-compare,app-overview,crawl-sets,engine-ab,measure}.spec.ts
  ui/e2e/a11y-tree/tree.spec.ts, ui/e2e/a11y-tree/snapshots/<view>.aria.yml (15)
  ui/e2e/a11y-modes/modes.spec.ts                         forced colors and reduced motion
  ui/e2e/perf/{states-budget,graph-budget,read-cache-budget,screenshot-budget}.spec.ts
  ui/e2e/errors.spec.ts                                   error panel; 404 stays 404
  test/chart-site-quality.test.ts, test/guide-client-quality.test.ts, test/known-failures.ts
  test/ui-guard-exceptions.ts                             the written exception list
  test/ui-motion-guard.test.ts                            the animation rule as a guard
  scripts/perf/{make-synth-set.mjs,time-pages.sh,states-client.mjs,graph-view.mjs,bench-read.ts,
               bench-list.ts,axe-cost.mjs,reencode.mjs,bench-checkpoint.ts,bench-betweenness.ts,
               run-fixtures.mts,cpu-tree.sh}              restored from audit.md:294-704
  scripts/perf/README.md, budgets.json, ab.mjs, cdp-profile.mjs, task-measure.mjs, wait-measure.mjs
  ui/app/error.tsx                                        route-level error panel
  ui/app/components/Pager.tsx, pager.css                  states-table pager
  ui/app/components/Skeleton.tsx, skeleton.css            conditional static skeleton
  ui/app/components/SnapshotTabs.tsx                      one component in place of three copies
  docs/ui-quality/README.md, proof.md, calibration.md, perf-baseline.md
  docs/ui-quality/spend-ledger.jsonl                      C14
  docs/ui-quality/findings.json                           C12
  docs/ui-quality/intake-round-1.md, intake-round-2.md
  docs/ui-quality/scorecard-{baseline,regrade,final}.md and .json    C13
  docs/ui-quality/design-of-record/<view>-<size>.png      final screenshots
  docs/ui-quality/design-of-record/baseline/<view>-<size>.png   the six views at 390 and 768, before
  docs/runs/<date>-ariadne-ui-sandbox.md, docs/runs/<date>-ariadne-ui-final.md   self-crawl summaries
  .pHive/design/ariadne-ui-g1/mobile-addendum.md, mobile-addendum.html
  .pHive/audits/design-review/<ts>/report.md              independent review of the addendum
  .pHive/audits/ui-audit/<ts>/report.md, .pHive/audits/ui-audit/latest.yaml
  .pHive/audits/polish-audit/<ts>/report.md, latest.yaml
  .pHive/audits/visual-qa/<ts>/report.md, .pHive/audits/visual-qa-mobile/<ts>/report.md
  .pHive/audits/contrast-stage/<ts>/report.md, contrast.json

CREATE (outside both repositories):
  <seed>/seed-index.json                                  C16, inside the frozen seed
  /pantheon/shared/ariadne/ui-quality/seed-archive/       the seed archive with its hash

CREATE (SimMan):
  simman:engine/judge.mjs                                 rubric judge of stored images
  simman:engine/persona.mjs                               persona loading and precedence
  simman:cli/judge.mjs                                    the `simman judge` command
  simman:engine/__tests__/judge.test.mjs, look.test.mjs
  simman:cli/__tests__/judge.test.mjs, report-file.test.mjs, persona.test.mjs
  simman:docs/judge.md, simman:scenarios/example-persona.yaml

MODIFY (Ariadne):
  ui/e2e/env.ts                                           ports and root from a slot number
  ui/playwright.config.ts                                 own root only; ignores manifest-driven folders
  ui/e2e/global-setup.ts                                  root from the slot
  ui/e2e/helpers.ts                                       WCAG 2.2 AA tag in the axe helper
  ui/app/globals.css                                      pointer rule, shared card and sort classes,
                                                          context bar, edge hint, forced colors, polish
  ui/app/layout.tsx                                       badge target size
  ui/app/components/PrimaryNav.tsx, LeafCells.tsx, ColumnPicker.tsx, SetTabs.tsx,
      FeaturesMemberTabs.tsx, ScoreScale.tsx, score-scale.css, ViewportSwitcher.tsx, ViewportSwitcher.css
                                                          phone variants of shared pieces
  ui/app/snapshots/[id]/states/page.tsx                   pagination, then cards, then shared tabs
  ui/app/snapshots/[id]/states/states-table.css           shared rules out; phone and tablet rules
  ui/lib/columns.ts                                       page parameter
  ui/app/components/AppGraph.tsx, GraphFilters.tsx, GraphColorControls.tsx, graph.css
  ui/lib/graph-layout.ts, ui/lib/elk-layout.worker.ts, ui/lib/graph-view.ts
  ui/app/graph/[id]/page.tsx                              list first, List / Map switch
  ui/app/snapshots/[id]/states/[stateId]/page.tsx         Measure button; one scroll owner; viewer
  ui/app/components/ScreenshotOverlay.tsx, ScreenshotOverlay.css, MetricTree.tsx,
      MetricTreeFamily.tsx, metric-tree.css, ui/lib/overlay-layers.ts
  ui/app/snapshots/[id]/overview/page.tsx                 Measure button; shared tabs
  ui/app/sets/[setId]/flows/page.tsx, flows.css, ui/lib/flows-view.ts
  ui/app/sets/[setId]/flows/[flowId]/page.tsx, ui/app/components/FlowSteps.tsx,
      OperatorBreakdown.tsx, EngineAB.tsx
  ui/app/sets/[setId]/compare/page.tsx, compare.css
  ui/app/components/ScreenshotThumb.tsx                   lazy loading, reserved size
  ui/app/components/JobProgress.tsx                       reduced motion
  ui/app/api/screenshot/[snapshot]/[state]/route.ts       one graph parse per snapshot
  every other ui/app/**/page.tsx                          per-page title; skeleton where measured
  ui/e2e/states-table.spec.ts, graph.spec.ts, state-detail.spec.ts, metric-tree.spec.ts,
      flows.spec.ts, engine-ab.spec.ts, viewport-compare.spec.ts, app-overview.spec.ts
                                                          each owned by its view story
  src/read/scores.ts, src/read/sets.ts                    stat before hashing
  src/read/screenshot.ts                                  graph parse reuse
  src/crawl/screenshot.ts                                 lossy WebP, only if its check holds
  src/viewer/index.html, viewer.css, viewer.js, shared.js    neutral ramp, text sizes, targets, motion, tokens
  src/guide-client/guide.js                               motion, Stop target, focus, width
  test/read-sets.test.ts, test/read.test.ts, test/read-screenshot.test.ts
  test/screenshot.test.ts, test/overlay.test.ts           only if t-051 ships
  test/ui-source-guards.test.ts, test/ui-states-columns.test.ts, test/ui-graph-color-filter.test.ts
                                                          guards walk the tree
  .pHive/project-profile.yaml, .pHive/cross-cutting-concerns.yaml
  .pHive/design/ariadne-ui-g1/brief.md, .pHive/design/index.yaml   proposed edits; sign_off pending
  .pHive/triage/queue.yaml                                written only by intake and the final story
  README.md, docs/chart.md, docs/guide.md
  docs/decisions.md, docs/graph-schema.md                 only if t-051 ships

MODIFY (SimMan):
  simman:engine/providers.mjs                             output tokens, settings, return shape
  simman:engine/browser-context.mjs                       method-aware block rule; colour scheme
  simman:engine/flow-runner.mjs                           evidence, report, viewport capture,
                                                          skip-verify, look step
  simman:engine/scenario.mjs, simman:engine/bindings.mjs  the look act
  simman:agent/synthesize.mjs                             new return shape
  simman:cli/config.mjs                                   default models, judge role, persona precedence
  simman:cli/run.mjs                                      --read-only, --report, --build-id,
                                                          --skip-verify, --color-scheme, --persona,
                                                          keyless start, judge entry
  simman:cli/doctor.mjs, simman:cli/report.mjs, simman:cli/synthesize.mjs
  simman:engine/__tests__/{providers,capture,scenario,bindings,phone-auth-block}.test.mjs
  simman:cli/__tests__/{config,doctor,phone-auth-block,synthesize-phone-auth-block}.test.mjs
  simman:README.md, simman:docs/providers.md, simman:docs/overlay-schema.md,
      simman:simman.config.example.yaml, simman:CHANGELOG.md

DELETE:
  No file that exists today is deleted. Known-failure files are created in Step 4 and deleted
  by the fix that turns their check. Three inline copies of the snapshot tabs and the shared
  rules in two stylesheets are removed as code.

UNCHANGED (but affected):
  scripts/env.sh                        defaults ARIADNE_HOME to the real home; the sandbox must override it
  scripts/check-test-env.mjs, scripts/check-sandbox-home.mjs    run around every browser-suite run
  ui/e2e/fixtures/bin/ariadne           the e2e stub; copied into each build; used on act instances
  ui/e2e/fixtures/make-*.ts (9), ui/e2e/fixtures/hostile.ts     read by the seed
  test/fixtures/server.ts               the fixture app: seed crawl target and guide host page
  ui/e2e/scores-curves.spec.ts, ui/e2e/headers.spec.ts          use the ports that move with the slot
  ui/e2e/crawl-sets.spec.ts, ui/e2e/measure.spec.ts             get sibling keyboard specs, not edits
  test/chart-site.test.ts, test/guide-client.test.ts            must hold after the viewer and guide fixes
  src/chart-site.ts, src/guide-server.ts, src/cli/chart.ts, src/cli/guide.ts   run by the sandbox
  src/contrast.ts, src/cli/contrast.ts  run by the contrast report; never edited
  src/read/set-scores.ts, src/read/graph-json.ts, src/read/validate.ts, ui/lib/read.ts
  ui/lib/host-guard.ts, ui/proxy.ts, ui/lib/security-headers.ts  loopback, write guard and CSP stay as they are
  ui/lib/job-health.ts                  compares heartbeats with the clock; drives the seed's clock rule
  ui/lib/use-job.ts, ui/app/progress/ProgressLive.tsx           polling is measured, not changed
  ui/app/components/MeasureButton.tsx   reused by drift-measure-action
  ui/app/snapshots/[id]/overview/overview.css                   its control sizes are met from globals.css
  .pHive/design/ariadne-ui-g1/v1-views/*.png                    read by visual QA
  /pantheon/code/worktrees/ariadne/lane-measure/runs/sets/flayr-signed-out-set-20261124T035351Z
                                        copied without screens/ for the audit rows; never served to a model
```

---

## Part 5: Risk Registry

| # | Risk | Severity | Likelihood | Mitigation | Owner |
|---|---|---|---|---|---|
| 1 | Portunus cannot resolve a vision key unattended, or no provider answers from this host | high | medium | Found in the first slice; the judging track pauses; capture and everything deterministic need no key | `proof-grade-home`, checkpoint C1 |
| 2 | No candidate judge meets the bar: defects missed or invented | high | medium | A calibration set of about 50 images decides; the grade never gates | `calibration-run`, checkpoint C2 |
| 3 | Shared files collide in fix round 1 | high | medium | Shared rules and shared phone patterns move first; one shell writer; an ownership line per story; a full run between waves | `mobile-foundation`, the orchestrator |
| 4 | Real data reaches a model, or a key reaches a report | high | low | `data` and `mode` in C6 with tested refusals; a deny-all stub; allowlist and canary test; audits beside each | `sandbox-start-fail-closed`, `capture-route-views`, `simman-pr3-report-evidence` |
| 5 | Vision spend exceeds USD 100 | medium | medium | A committed ledger summed before every session; cost measured in Step 1; narrow first grade. The larger calibration set is counted in the projection | every judging story |
| 6 | SimMan PR 3 has grown to five changes | medium | medium | Sized high; a stated split into two PRs after a day and a half | `simman-pr3-report-evidence` |
| 7 | The SimMan track is slower than planned | medium | medium | First grade needs PRs 1 to 5 only; PR 4 can split; the prototype judge can stand in | SimMan track |
| 8 | Host load slows suites and breaks time-based checks | medium | high | Counts and bytes for acceptance; three suite slots; polling, never sleeping; minimum of ten for the real-wait rule | `e2e-per-lane-ports`, `clean-checks-gesture-lazy` |
| 9 | A phone layout needs markup the addendum did not foresee | medium | medium | The addendum answers a named list of statements per view; a story that grows is split, not stretched | `mobile-addendum`, view stories |
| 10 | The narrow first grade steers intake badly | medium | medium | Intake also takes failed checks and the reports; round 2 sees the full-width grade and mobile visual QA | `fix-round-1-intake` |
| 11 | Upstream changes under `ui/` are credited to this epic | medium | medium | Upstream is taken at three quiet points and listed on the scorecard | `regrade-round-1`, `final-grade-scorecard` |
| 12 | Screenshot or finding text is followed as an instruction | medium | low | Schema-cut replies; a live injection pair; read-only tools and an enum answer for the confirming agent; quoted fields checked by script | intake stories, `simman-pr5-judge-stored-image` |
| 13 | A provider retires a model or rejects a setting | medium | medium | Settings configurable and recorded per session; a model-version change stops the session | `simman-pr1-provider-fix`, `judge-session.ts` |
| 14 | Known-failure files hide a regression | medium | low | One file per view and check; a file can only expect failure; a `null` threshold is a listed skip | `mobile-projects-harness` |
| 15 | Emulation hides problems a real phone would show | medium | high | Accepted; every scorecard header says "emulation only" | accepted |
| 16 | A public SimMan branch shows Ariadne material, or a tag publishes to npm | medium | low | Rule in every SimMan story; public evidence uses SimMan's fixtures; no `v*` tag | SimMan track, P0 |
| 17 | The seed is lost and cannot be rebuilt | medium | low | An archive with its hash outside the working scratch, and a restore test | `sandbox-seed-freeze` |
| 18 | Ariadne cannot crawl its own UI | low | medium | Tried early in a small story; the contrast report and the stretch story record the reason and close | `sandbox-self-crawl` |
| 19 | The seed crawl or the synthetic sets exceed disk | low | medium | Budgets written before generation; each directory has an owner story that deletes it | `sandbox-seed-freeze`, `perf-baseline-budgets` |
| 20 | Calibration image hashes differ between runs | low | medium | The story commits the images if they do | `calibration-set` |
| 21 | Lossy WebP hurts overlay legibility | low | medium | Conditional on two named checks | `perf-lossy-webp-check` |
| 22 | The CSS-only context bar cannot meet the addendum | low | medium | The addendum may choose the disclosure; the three view stories then adopt it | `mobile-addendum`, `mobile-foundation` |

**Detailed mitigation for the high-severity risks**

**Risk 1, no unattended key or no answering provider.** This is the reason Step 1 exists. `proof-grade-home` tries the resolution in an unattended shell before any other judging story is dispatched, and records which providers answered and with which settings. If the answer is no, checkpoint C1 pauses only the judging track. Capture needs no key since the skip-verify flag, so the addendum and visual QA still get their images, and Steps 4, 5 and 6 proceed, because the gate needs no model. The owner is told what is missing. The scorecard is still owed, since done items 1 and 2 cannot be deferred, so the epic cannot close until a key path exists; that is the one place this plan can truly wait on a person.

**Risk 2, no usable judge.** The calibration set gives a decision on evidence instead of on taste. With about 30 seeded and 20 clean images the bar can separate judges, which ten and ten could not: a judge must catch 80% of the seeded images of the kinds it is meant to judge, at least half of each kind, and raise a blocker or major finding on at most 2 of the 20 clean images. Only candidates that meet the bar are eligible, so a judge with many false alarms cannot win on catches alone. If none meets it, the grade is still produced and labelled advisory-only with its spread, and findings come from the checks and from the ui-designer agent reading the stored images. Both fix rounds proceed unchanged, because neither the gate nor round-2 intake uses a score. Re-judging the set in every session, against a committed reference with a stated tolerance, shows a judge that drifts later.

**Risk 3, collisions in fix round 1.** The code makes this likely: `states-table.css` is imported by four views, `flows.css` by two, and `ScreenshotOverlay.*` by two. The plan answers it in three layers. `mobile-foundation` first moves every rule used by more than one view into the shell stylesheet, builds the shared card, sort-select and context-bar patterns there, and changes no page file, so each view story then owns its stylesheet and invents no pattern of its own. The Files line of each story is the ownership contract; where two stories name one file, `depends_on` orders them, and one known-failure file per view and check means no two stories delete the same file. After each wave merges, one full run of both Playwright configs and one `npm test` run on the branch tip must hold before the next wave is dispatched.

**Risk 4, real data served to a model or a key in a report.** Both are prevented by construction and then tested. `start` refuses unless the binary is one of the two stubs and the home and runs directories are inside the instance; `scripts/env.sh` would otherwise hand it the real home, which is the case the canary test feeds it. A look instance runs a deny-all stub, so a model that clicks a write control can spawn nothing. The state file names the instance's `data`, and `capture.ts`, the session runner and every SimMan invocation refuse anything but `fixture`; only a `perf` instance may serve the local flayr copy, which is copied without `screens/` and so holds no pixels. For the key, the sandbox is started from a process that does not hold it, the guard test reads the environment of every process in the group, and `judge-session.ts` is the only code that ever holds it. The run report writes only allowlisted fields, and a unit test plants a canary key and looks for it in the output. `security:impl-audit` rides beside each of these stories.

---

## Part 6: Dependency Map

Use standard fenced ` ```mermaid ``` ` blocks per `hive/references/planning-format-contract.md §3`. `A --> B` means B depends on A. Node ids are story ids. A label carries the parallel marker; a node with no label is serial.

```mermaid
graph TD
accTitle: Dependency Map
accDescr: Story-level dependencies for ui-quality-passes, revision 2. Sixty-three up-front stories, two groups of placeholder stories and the pre-execution security audit. An arrow from A to B means B depends on A. Labels carry each story's parallel marker.
  phase-p0{{"P0 security:plan-audit"}}
  epic-base-and-timing
  phase-p0 --> simman-branch-proto-judge["simman-branch-proto-judge ‖ bounded-slice"]
  epic-base-and-timing --> sandbox-start-fail-closed["sandbox-start-fail-closed ‖ bounded-slice"]
  epic-base-and-timing --> e2e-per-lane-ports["e2e-per-lane-ports ‖ bounded-slice"]
  simman-branch-proto-judge & sandbox-start-fail-closed --> proof-grade-home
  proof-grade-home --> simman-pr1-provider-fix["simman-pr1-provider-fix ‖ bounded-slice"]
  simman-pr1-provider-fix --> simman-pr2-read-only["simman-pr2-read-only ‖ bounded-slice"]
  simman-pr2-read-only --> simman-pr3-report-evidence["simman-pr3-report-evidence ‖ bounded-slice"]
  sandbox-start-fail-closed --> sandbox-build-by-sha["sandbox-build-by-sha ‖ bounded-slice"]
  epic-base-and-timing & sandbox-start-fail-closed --> seed-worst-case-fixture["seed-worst-case-fixture ‖ bounded-slice"]
  sandbox-build-by-sha & seed-worst-case-fixture --> sandbox-seed-freeze["sandbox-seed-freeze ‖ bounded-slice"]
  epic-base-and-timing --> view-manifest["view-manifest ‖ bounded-slice"]
  simman-pr3-report-evidence & sandbox-seed-freeze & view-manifest --> capture-route-views["capture-route-views ‖ bounded-slice"]
  sandbox-seed-freeze --> sandbox-self-crawl["sandbox-self-crawl ‖ bounded-slice"]
  sandbox-seed-freeze & capture-route-views --> sandbox-viewer-guide["sandbox-viewer-guide ‖ bounded-slice"]
  simman-pr3-report-evidence --> simman-pr4-provider-shape-judge-role["simman-pr4-provider-shape-judge-role ‖ bounded-slice"]
  simman-pr4-provider-shape-judge-role --> simman-pr5-judge-stored-image["simman-pr5-judge-stored-image ‖ bounded-slice"]
  proof-grade-home & view-manifest --> rubric-core-two-personas["rubric-core-two-personas ‖ bounded-slice"]
  sandbox-seed-freeze & rubric-core-two-personas --> calibration-set["calibration-set ‖ bounded-slice"]
  proof-grade-home & view-manifest --> scorecard-builder["scorecard-builder ‖ bounded-slice"]
  simman-pr5-judge-stored-image & calibration-set --> calibration-run
  calibration-run & capture-route-views & sandbox-viewer-guide & scorecard-builder --> baseline-first-grade
  e2e-per-lane-ports & sandbox-seed-freeze & view-manifest --> mobile-projects-harness["mobile-projects-harness ‖ bounded-slice"]
  mobile-projects-harness --> clean-checks-geometry["clean-checks-geometry ‖ bounded-slice"]
  mobile-projects-harness --> clean-checks-gesture-lazy["clean-checks-gesture-lazy ‖ bounded-slice"]
  e2e-per-lane-ports --> a11y-keyboard-specs["a11y-keyboard-specs ‖ bounded-slice"]
  mobile-projects-harness --> a11y-tree-snapshots["a11y-tree-snapshots ‖ bounded-slice"]
  epic-base-and-timing --> viewer-guide-checks["viewer-guide-checks ‖ bounded-slice"]
  epic-base-and-timing --> perf-scripts-restore["perf-scripts-restore ‖ bounded-slice"]
  perf-scripts-restore & sandbox-seed-freeze & view-manifest --> perf-baseline-budgets["perf-baseline-budgets ‖ bounded-slice"]
  epic-base-and-timing --> hive-wiring-and-guards["hive-wiring-and-guards ‖ bounded-slice"]
  hive-wiring-and-guards --> design-review-polish-audit["design-review-polish-audit ‖ read-only"]
  hive-wiring-and-guards & capture-route-views --> visual-qa-report["visual-qa-report ‖ read-only"]
  sandbox-self-crawl --> a11y-contrast-stage-report["a11y-contrast-stage-report ‖ read-only"]
  capture-route-views --> mobile-addendum["mobile-addendum ‖ read-only"]
  baseline-first-grade & clean-checks-geometry & clean-checks-gesture-lazy & a11y-keyboard-specs & a11y-tree-snapshots & viewer-guide-checks & perf-baseline-budgets & design-review-polish-audit & visual-qa-report --> fix-round-1-intake
  fix-round-1-intake & mobile-addendum --> mobile-foundation
  fix-round-1-intake --> perf-states-pagination["perf-states-pagination ‖ bounded-slice"]
  fix-round-1-intake --> perf-graph-layout-cache["perf-graph-layout-cache ‖ bounded-slice"]
  fix-round-1-intake --> perf-read-caches["perf-read-caches ‖ bounded-slice"]
  fix-round-1-intake --> perf-screenshot-route["perf-screenshot-route ‖ bounded-slice"]
  fix-round-1-intake --> perf-lossy-webp-check["perf-lossy-webp-check ‖ bounded-slice"]
  fix-round-1-intake --> drift-measure-action["drift-measure-action ‖ bounded-slice"]
  fix-round-1-intake & mobile-addendum --> viewer-fixes["viewer-fixes ‖ bounded-slice"]
  fix-round-1-intake --> guide-fixes["guide-fixes ‖ bounded-slice"]
  fix-round-1-intake --> fix-r1-01-08["fix-r1-01 to fix-r1-08 ‖ variation"]
  mobile-foundation & perf-graph-layout-cache --> mobile-app-graph["mobile-app-graph ‖ bounded-slice"]
  mobile-foundation & drift-measure-action --> mobile-state-detail["mobile-state-detail ‖ bounded-slice"]
  mobile-foundation & perf-states-pagination --> mobile-states-table["mobile-states-table ‖ bounded-slice"]
  mobile-foundation --> mobile-flows-table["mobile-flows-table ‖ bounded-slice"]
  mobile-foundation --> mobile-viewport-compare["mobile-viewport-compare ‖ bounded-slice"]
  mobile-foundation --> a11y-motion-forced-colors
  mobile-state-detail & mobile-flows-table --> mobile-flow-detail["mobile-flow-detail ‖ bounded-slice"]
  mobile-app-graph & mobile-states-table & mobile-viewport-compare & mobile-flow-detail & perf-read-caches & perf-screenshot-route --> drift-skeletons-error
  a11y-motion-forced-colors & drift-skeletons-error --> polish-non-motion
  mobile-app-graph & mobile-states-table & mobile-viewport-compare & mobile-flow-detail & mobile-addendum --> visual-qa-mobile["visual-qa-mobile ‖ read-only"]
  simman-pr5-judge-stored-image --> simman-pr6-look-step["simman-pr6-look-step ‖ bounded-slice"]
  simman-pr6-look-step --> simman-pr7-personas["simman-pr7-personas ‖ bounded-slice"]
  rubric-core-two-personas & simman-pr6-look-step & calibration-run --> roster-full-act-scenarios["roster-full-act-scenarios ‖ bounded-slice"]
  simman-pr7-personas & roster-full-act-scenarios & baseline-first-grade --> baseline-full-capture["baseline-full-capture ‖ read-only"]
  baseline-full-capture & polish-non-motion & visual-qa-mobile & perf-lossy-webp-check & viewer-fixes & guide-fixes & fix-r1-01-08 --> regrade-round-1
  regrade-round-1 & visual-qa-mobile --> fix-round-2-intake
  fix-round-2-intake --> fix-r2-01-06["fix-r2-01 to fix-r2-06 ‖ variation"]
  fix-r2-01-06 --> final-grade-scorecard
  final-grade-scorecard & sandbox-self-crawl --> stretch-self-complexity
```

```
EXTERNAL DEPENDENCIES:
  Repository: firefly-events/simman at c7d8643 (admin held; main unprotected; public; npm on a v* tag)
              We need one append-only integration branch. No merge to main and no tag.
  Commit:     89f0e44 on lane/contrast-port, one commit above 7567073, or its landed equivalent.
              It removes CONTRAST_ENABLED. The epic base must contain it.
  Library:    playwright 1.64.1 and @playwright/test 1.64.1 (Ariadne), playwright ~1.64.1 (SimMan);
              chromium-1248 in /pantheon/scratch/ms-playwright
  Library:    @axe-core/playwright 4.14.0, in both the root package and ui/
  Runtime:    Node 22.5 or later (Ariadne), Node 20.19 or later (SimMan)
  Service:    Portunus for the vision key. If it cannot resolve unattended, judging pauses (C1)
  Service:    a hosted vision provider. Gemini is the only adapter proven; if none answers,
              judging pauses and deterministic work carries on
  Data:       the flayr set under lane-measure/runs/sets/ (present when this was written), copied
              without screens/ for the audit's rows only
  Host:       dragon, 32 cores, shared. Load was 49.8 when the vertical plan was written
  Disk:       /pantheon; 36 GB free when the horizontal plan was written

BLOCKING QUESTIONS:
  None blocks a story from starting. Two checkpoints can pause the judging track only:
  - C1, after proof-grade-home: is there an unattended key and an answering provider?
  - C2, after calibration-run: does a judge meet the bar, and does the projected spend fit
    under USD 100?
```

---

## Part 7: Elicitation. Stress-testing this plan

Every answer below comes from a decision already made, a file read on the merged tree, or a named story. Where a point is a real owner choice, it says so and gives the default.

### Why won't this work?

**1. The judging path never runs unattended.**
**Failure:** a judging session cannot start without a person. **Trigger:** Portunus prompts for approval in an unattended shell, or the only proven provider no longer serves the default model. **Impact:** no grade, so done items 1 and 2 are not met, although every check and fix still lands. **Signal:** `proof-grade-home`, the fifth story of the plan, records whether the key resolved without a prompt and which settings each provider accepted. **Our answer:** we learn this in the first slice and before any SimMan PR is written on top of it. The plan is cut so that only the judging track pauses: capture holds no key at all since the skip-verify flag, and Steps 4, 5 and 6 need none. What we cannot do is finish the epic without a key path, and we say so in the risk registry instead of pretending a fallback covers it.

**2. The grade cannot tell before from after.**
**Failure:** the paired comparison shows changes that are noise, or shows none where the UI clearly improved. **Trigger:** cells move a point between two asks of the same image; the architect expects that for 15 to 35% of cells. **Impact:** the before-and-after scorecard, which the owner asked for, says little. **Signal:** the calibration table at C2, and the range printed on every cell from the first grade on. **Our answer:** the design already assumes a noisy judge. Each image is asked five times, a finding counts only when three asks agree, and a change counts only when the medians differ and the ranges do not overlap. Both builds are judged in one session with one model snapshot, and the session stops if that snapshot changes. The model is told not to estimate pixel sizes or contrast; those come from measurement and are printed beside the cell. And the gate does not use the grade, so a weak grade costs us a persuasive scorecard, not a correct one. The residual is real: nothing in the plan proves the grade matches the owner's eye, and only the owner reading the scorecard can.

**3. Fix round 1 jams.**
**Failure:** nine to seventeen stories run side by side and the branch tip stops holding. **Trigger:** two stories edit a stylesheet that four views import, each lane invents its own card pattern, or every lane wants the browser suite at once on a host at load 50. **Impact:** rework and a serial fix round, the slowest part of the plan. **Signal:** the full run between waves; a story report that asks for a shell change. **Our answer:** this risk comes straight from the code. `mobile-foundation` moves shared rules out of `states-table.css` and `flows.css` and builds the shared card, sort-select and context-bar patterns before any view story starts, so three view stories use one card rule and add none. The source guards walk the tree, so no lane edits a shared list to add a file. Known-failure files are one per view and check, so no two stories delete the same file. And the suite takes its ports and root from a slot number by the end of Step 1. If it still jams, wave 2 runs in two halves; the plan loses time, not correctness.

**4. A phone layout does not fit its story.**
**Failure:** a view story doubles in size. **Trigger:** the addendum's pattern needs markup or a component nobody foresaw, such as the full-screen screenshot viewer or the "Explore map" switch. **Impact:** the six view stories are on the longest chain, so the re-grade slips. **Signal:** a view story still open after two days, or one that asks to edit a file outside its ownership line. **Our answer:** the addendum is drawn against real 390 and 768 captures and must answer a named list of statements per view, each with the assertion that tests it; the view's phone spec then asserts them at phone and tablet size, and `visual-qa-mobile` checks the built layouts against the addendum afterwards. The two high stories, the app graph and state detail, are sized high for this reason. A story that grows is split by region, and the second half becomes a round-1 placeholder or a round-2 item. The phone layouts are still unrendered design positions today, and we have marked them so.

**5. The narrow first grade steers round 1 badly.**
**Failure:** round 1 fixes what two personas saw on the first screen of each view, and the full-width baseline later shows larger problems. **Trigger:** clarity, feedback and recovery, the tablet persona and everything below the first screen are missing from the first grade. **Impact:** round 2 has six placeholders and inherits more than it can take; the rest goes to triage. **Signal:** the number of confirmed findings in the re-grade that the first grade could not have seen. **Our answer:** this is the trade the planner accepted to get a grade after five SimMan PRs instead of seven. It is softened in three ways. Intake does not depend on the grade alone: it takes every failed check and the findings of design review, polish audit and visual QA. The six views most likely to break are fixed by named stories regardless of any score. And round-2 intake also takes the mobile visual-QA report, which sees the built phone layouts whole.

### What assumptions are we making?

| Assumption | Status | Basis, or what changes if wrong |
|---|---|---|
| The merged tree is `7567073` and `ui/` is identical to `54d23a7` | VERIFIED | `git diff 54d23a7 7567073 -- ui/` is empty |
| The contrast stage is on at `89f0e44`, one commit above the base | VERIFIED | `git show 89f0e44:src/contrast.ts` has no `CONTRAST_ENABLED`; `git merge-base --is-ancestor 7567073 89f0e44` succeeds |
| We can push branches to `firefly-events/simman` | VERIFIED | The grill's live check: admin, `main` unprotected |
| `simman run` needs a key today even to capture | VERIFIED | `simman:cli/run.mjs:118-123`; PR 3 changes it behind a flag |
| The suite cannot run twice at once today | VERIFIED | `ui/e2e/env.ts:8-14`; the config deletes its root on load |
| `ariadne chart` and `ariadne guide serve` take a run directory and can serve the viewer and guide | VERIFIED as usage, not run | Usage strings in `src/cli/chart.ts` and `src/cli/guide.ts` at `7567073` |
| The contrast stage reads a run directory and revisits states by entry URL | VERIFIED as usage and by the architect's reading, not run | `src/cli/contrast.ts`; it is why the self-crawl keeps a fixed port |
| The root package has `@axe-core/playwright` for the viewer and guide tests | VERIFIED | `package.json` at `7567073` |
| The flayr set the audit used is still on disk | VERIFIED when written | The path under `lane-measure/runs/sets/` exists. If it goes, the scripts are checked on the fixture seed |
| A running job in a frozen seed turns "not responding" | VERIFIED | `ui/lib/job-health.ts:12`; hence the `clock` field in C16 |
| The tablet project matches `pointer: coarse` | ASSUMED | Playwright sets touch; the first mobile spec asserts it. If false, target rules on tablets need another trigger |
| CSSOM writes are allowed under the nonce CSP | ASSUMED | The architect expects a style tag to be refused and CSSOM writes not. If false, calibration uses a context with CSP bypassed |
| A synthesized scroll gesture over CDP works headless | ASSUMED | Standard in Chromium. If false, check 5 falls back to asserting touch-action and overflow styles |
| A larger crawl of the fixture app shows real density | ASSUMED | The fixture app is small. If it stays thin, the worst-case fixture carries the density checks |
| Re-serving a kept build from a frozen seed gives the same pages | ASSUMED | Both are immutable, and the seed is verified against its id on every start |
| Three suite slots suit this host | ASSUMED | `epic-base-and-timing` resets the number from the measured duration |
| Portunus resolves a key with no prompt | RISKY | Unchecked. If wrong, the judging track waits on a person (risk 1) |
| A hosted model can judge a screenshot well enough to meet the bar | RISKY | Unmeasured. If wrong, the grade is advisory-only (risk 2) |
| The whole plan's judging fits under USD 100 | RISKY | Cost per call is unknown, and the calibration set is now about 50 images per candidate. If wrong, fewer stops or asks, decided at C2 |
| Ariadne can crawl its own UI | RISKY | Never tried. `sandbox-self-crawl` tries it in Step 2; if it fails, the contrast report and the stretch story close with the reason |

### What is the simplest version?

**Must have.** The sandbox with its guards, because nothing else is safe without it. The manifest, the sizes table, the sandbox Playwright config and the eleven checks, because they are the gate. `mobile-foundation` and the six view stories with their phone specs, because they are what the owner will see. SimMan PRs 1 to 5, the calibration and one paired session, because the owner asked for a grade from SimMan and done items 1 and 2 cannot be deferred. The four performance fixes with their budgets.

**Should have.** PRs 6 and 7 and the full roster: they add three personas, scroll stops, the dark sweep and the feedback criterion, at the cost of two SimMan stories and the largest session. The keyboard and tree assertions. The viewer and guide fixes. The review reports and `visual-qa-mobile`. Fix round 2.

**Could cut.** The stretch story, at no cost to anything else. `sandbox-self-crawl` and `a11y-contrast-stage-report` together, if the crawl proves hard: the readability cells then show axe's figures only. `perf-lossy-webp-check`, which is conditional already. `polish-non-motion`, which is last on the shell track; the edge hint is no longer in it. The phone profile and the A/B harness, if the count and byte budgets prove enough. Cutting PRs 6 and 7 would leave a two-persona, first-screen grade at both ends; the comparison would still be paired.

### What will we wish we had thought of?

**Technical debt we are taking on.** Known-failure files are a second place where the truth about a view lives, beside the checks. We accept that because the rule cuts both ways and a stale file fails the run. There are now two Playwright configs, and "a full run" means both. The calibration images are regenerated, not stored, so the set is only as stable as rendering on this host; the story commits them if hashes drift. The scorecard is Markdown plus JSON built by a script that only this epic uses.

**Edge cases we are deferring.** Real iOS behaviour. Orientation changes beyond the one landscape target check. Widths between 390 and 720 other than those in the sizes table. Long real-world content beyond the worst-case fixture. A running job is never captured or judged, because a frozen one would misreport itself. Each is deferred because emulation cannot settle it or because the fixture is the agreed bound; the scorecard header says which sizes were tested.

**Integration points not yet validated.** Portunus in an unattended shell. The provider's structured-output mode through SimMan's adapters. `ariadne guide serve` with the fixture app as host. Ariadne's crawler and its contrast stage on Ariadne's own pages. Each is the first acceptance criterion of a named story in Step 1 or Step 2.

**Workflows we have not considered.** A user on a tablet in landscape gets the target-size check and nothing else. A user who zooms a phone is not modelled. Nobody is modelled using the chart viewer or the guide for a task; they get two personas and three criteria. We think coverage is enough because the owner's stated users are an operator and a reviewer, and both have a desktop and a phone persona.

### Where are we over-engineering?

**Seventeen contracts for one epic.** That is a lot, and the reviews added three. We keep them because four consumers read the manifest, two repositories share the judge report, and the architect showed that most would otherwise be built two ways. The version rule is one paragraph and applies to all of them.

**Five asks, fifty calibration images and hashes on every cell.** This is heavy machinery for a grade that does not gate. We keep it because the before-and-after scorecard is the thing the owner asked for by name, and without the spread nobody can say whether a change is real. If C2 shows the judge is steady, three asks is the first thing to cut.

**The interleaved A/B harness.** Acceptance is already on counts and bytes. The harness exists only so the reported timings mean something on a loaded host. It is the first performance instrument to drop.

**A four-verb sandbox with immutable builds, three modes, two stubs and a seed archive.** Two verbs would serve the checks. The rest exists because the re-grade needs the unfixed build served again weeks later with the same data, and because a model clicks inside it. Both requirements came from decisions already made, and they stay.

**One manifest file per view, one known-failure file per view and check, new spec files beside old ones.** Each is more files than the simplest design. Each buys the same thing: two lanes never edit one file. Given the width of Step 6, we think that is cheap.

---

## Part 8: Decision Points for Sign-Off

### Decisions already locked

These were settled by the planner's decisions, confirmations and rulings. They are affirmed as a group and not re-asked.

- The gate is the deterministic checks and tests plus no open confirmed blocker or major finding. The grade advises.
- Five personas; keyboard use as Playwright assertions; dark mode as a capture condition.
- Seven criteria on a 1 to 5 scale with the ui-designer's anchors; applicability fixed in the rubric file by view, page state and persona.
- SimMan from a pinned SHA of one append-only integration branch; seven PRs in stacked order; nothing public shows Ariadne material; no tag.
- Capture once per build with no key; judge stored viewport images, five asks per image; baseline images re-judged beside the final ones in one session.
- The first grade is narrow; the full-width grade arrives at the re-grade from the kept unfixed build and the frozen, archived seed.
- Capture, judging and SimMan instances serve fixtures only; a performance-only instance may serve the local flayr copy; look runs are read-only on a deny-all stub; act runs let writes reach the e2e stub.
- One manifest file per view. One known-failure file per view and check. Keyboard assertions in new spec files. Source guards that walk the tree, including one for the animation rule. Three browser-suite slots to start. Both intake stories serial.
- Performance scope and acceptance on counts and bytes. The animation rule stands. The contrast stage is on and informs the readability cell.
- The spend ledger and the findings file are committed under `docs/ui-quality/`.
- Specialist phases: `security:plan-audit` before execution, `security:impl-audit` beside seven stories, `performance:audit` after execution, and `ui:major` carried as the `mobile-addendum` story with `mobile-foundation` and the six view stories behind it.
- At most two fix rounds. One epic. `version_bump: minor`. `sidecar_retention: committed`.

### Open decisions for the owner

Work proceeds on each default. None blocks a story.

1. **What a visual user is.** Default: a persona that follows authored steps, with its stored screenshots judged from its point of view (it is what SimMan can do, and what the roster and rubric are built on). Override if you meant an agent that explores on its own; that is a different and larger SimMan change.
2. **Who merges the SimMan PRs.** Default: they stay open in stacked order and Ariadne runs from the pin (no merge is needed for this plan). Override by naming a reviewer.
3. **Sign-off of the mobile addendum.** Default: the six mobile fix stories start on the architect's verdict plus the independent design review, while `index.yaml` reads `sign_off: pending`; you sign afterwards and can amend (waiting would idle the widest step). Override to hold the six stories until you have signed.
4. **Reach.** Default: the UI stays loopback-only and the mobile target is emulated phone and tablet plus narrow desktop windows. Override only with a separate security decision; it is out of this plan.
5. ★ **Edits to the approved brief.** Default: they are written into the brief marked "proposed": conditional skeletons, "Other snapshots" on home, the stale graph line, the pointer rule, and the sentence that instant state changes are not animation. The code changes for the Measure action. Override per item when you read the addendum page.
6. ★ **Spend ceiling.** Default: USD 100 for the whole plan; the loop stops and reports before exceeding it. `calibration-run` will state the projected total. Override with another figure at any time.
7. ★ **The chart viewer's colour encoding.** Default: the viewer's digest score takes a neutral five-step ramp labelled "digest score (uncalibrated)", because it is neither a within-set rank nor a calibrated score and so fits neither of brief rule (a)'s palettes. It changes another team's encoding. Override to keep the blue ramp with only the label added.

### Team defaults set in this outline

These are not owner choices. Each is recorded by the story named.

| Default | Value | Status | Recorded by |
|---|---|---|---|
| "Usable" bar for a judge | 80% of seeded images of the judged kinds caught; no judged kind under half; at most 2 false alarms in 20 clean images | Architect's numbers; the ui-designer confirmed the bar on the widened set | `calibration-run` |
| A "real wait" that earns a skeleton | Over one second from navigation start to primary content ready, as the minimum of ten warm loads, on the round-1 build | Both reviewers | `drift-skeletons-error` |
| Reproducing the audit | Structure counts exact; byte differences named | Architect | `perf-scripts-restore` |
| Suite slots | Three, ports 3301 to 3309 | Architect | `epic-base-and-timing`, `e2e-per-lane-ports` |
| Where the generator learns scroll stops | In `roster-full-act-scenarios`, with C2's `stops` field deciding which criteria are asked at each stop | The ui-designer confirmed | `roster-full-act-scenarios` |
| What Step 2 stores per capture | One viewport image at stop 0, which is judged, and one full-page image for the addendum and visual QA, which is not | Set here to reconcile the architect's viewport rule with the addendum's need to see whole pages | `capture-route-views` |
| Which SimMan PR adds colour-scheme emulation | PR 6 | Set here; the architect left the choice between PR 6 and PR 7 | `simman-pr6-look-step` |
| Median of an even number of valid asks | The lower of the two middle values | Set here | `simman-pr5-judge-stored-image` |
| When a finding counts | The same criterion at major or worse in three of five asks | The architect's example, adopted | `simman-pr5-judge-stored-image` |
| Re-judge tolerance | The bar still holds and at most 3 of the calibration images change status | Set here; `calibration-run` may change it and records it | `calibration-run` |
| The phone context bar | A CSS-only wrap in a fixed order, built in `mobile-foundation` | Set here from the two options the ui-designer gave; the addendum may choose the disclosure | `mobile-addendum` |

Net: affirm the locked group, accept the seven defaults, and weigh in on the three ★ items when the addendum page and the calibration table arrive.

---

## Revision record (rev 2)

Where each outline-review comment landed. "A" is the architect, "U" the ui-designer.

| Comment | Where applied |
|---|---|
| A1 version rule | Section 2.1, the version rule; `schema: 1` in every example |
| A2 sizes table | C15; `view-manifest` |
| A3 seed index, home tree, clock states | C16; `sandbox-seed-freeze`; `seed-worst-case-fixture` (3) |
| A4 manifest shape | C1; `view-manifest` |
| A5 rubric shape | C2; `rubric-core-two-personas` |
| A6 persona shape, dark emulation | C3; `simman-pr5-judge-stored-image`; `simman-pr6-look-step` (5) |
| A7 judge report | C4; `simman-pr5-judge-stored-image` |
| A8 run report, capture index, image kind | C5; `simman-pr3-report-evidence` (6); `capture-route-views` (5) |
| A9 state file, modes, ports | C6; `sandbox-start-fail-closed`; `sandbox-build-by-sha` (3); `e2e-per-lane-ports` |
| A10 pin | C7; C13 header; `simman-pr3-report-evidence` (5) |
| A11 known-failure file | C8; `clean-checks-gesture-lazy`; `perf-screenshot-route` |
| A12 thresholds | C9; `mobile-projects-harness` (6); `mobile-foundation` |
| A13 calibration and settings | C10; `calibration-run` |
| A14 budgets | C11; `perf-scripts-restore` (1); `perf-baseline-budgets` (2), (8) |
| A15 finding record | C12; both intake stories |
| A16 scorecard | C13; `scorecard-builder`; `baseline-first-grade` |
| A17 ledger | C14; C17; `proof-grade-home` |
| A18 earlier comments weakened | Skip-verify in PR 3; measured values in C2 and C13; viewport images in C5; seed archive; deny-all stub; agent with read-only tools |
| A19 P0 before the public branch; no tag | `simman-branch-proto-judge`; Part 6 map |
| A20 proof details | `simman-branch-proto-judge` (4); `proof-grade-home` (3), (4) |
| A21 sandbox start | `sandbox-start-fail-closed` (2), (3), (8), (9) |
| A22 slots | `e2e-per-lane-ports` (2), (6) |
| A23 smoke run, base branches | C17; every SimMan story |
| A24 seed stories | The split; `sandbox-seed-freeze`; `seed-worst-case-fixture` |
| A25 capture | `capture-route-views` (4), (5) |
| A26 judge, calibration | `simman-pr5-judge-stored-image` (4); `calibration-set` (2), (4); `calibration-run` (3) |
| A27 session runner | C17; `proof-grade-home` |
| A28 builder, first grade | `scorecard-builder` (6); `baseline-first-grade` (1), (3) |
| A29 intake | Both intake stories; section 2.13 |
| A30 judge bar | C10; Part 8 team defaults |
| A31 real wait | `drift-skeletons-error` (1), (2); `perf-baseline-budgets` no longer lists waits |
| A32 reproduction | `perf-scripts-restore` (4) to (6) |
| A33 contrast stage | `epic-base-and-timing` (2); `sandbox-self-crawl`; `a11y-contrast-stage-report`; Part 7 |
| A34 flayr copy | Decision 5; C6 `data`; `perf-scripts-restore` (2), (3); P0 scope |
| U1 viewer encoding | `viewer-fixes` (1); `mobile-addendum` (6); Part 8 decision 7 |
| U2 two exception rules, `.ov-box` | C1; C9; `clean-checks-geometry` (3) |
| U3 inline-link rule | C9; `clean-checks-geometry` (2) |
| U4 anchors verbatim | C2; `rubric-core-two-personas` (1) |
| U5 Explore switch on tablet | `mobile-app-graph` (3), (4); `clean-checks-gesture-lazy` (2) |
| U6 half-window checked | C9 `check_sizes`; `mobile-projects-harness` (4); `clean-checks-geometry` (6), (7) |
| U7 non-route entries | C1; C2; `rubric-core-two-personas` (5); `roster-full-act-scenarios` (4); `viewer-guide-checks` (3); `viewer-fixes` (2) |
| U8 proposed brief edits | `mobile-addendum` (7); Part 8 decisions 3 and 5 |
| U9 baseline images committed | `final-grade-scorecard` (5) |
| U10 phone spec per view | Six view stories; `mobile-foundation` (11) |
| U11 shared phone patterns | `mobile-foundation` (5), (6), (7) |
| U12 checks 2 and 3 on all 15 views | `mobile-foundation` (2), (3) |
| U13 layout conditions | Conventions; six view stories |
| U14 checks 9, 10, 11; map fraction | C1 `primary`; C9; `clean-checks-geometry`; `mobile-addendum` (5) |
| U15 statements per view | `mobile-addendum` (3); six view stories |
| U16 one DOM; column names announced | `mobile-states-table`, `mobile-flows-table`, `mobile-flow-detail` |
| U17 independent review of the addendum | `mobile-addendum` (9) |
| U18 per-view tasks | C3; `rubric-core-two-personas` (4) |
| U19 no condition on a persona | C3; C2 `conditions`; C5 |
| U20 rubric additions | C2 |
| U21 calibration kinds; clean reference | C10; `calibration-set`; `roster-full-act-scenarios` (7) |
| U22 scorecard keys; header; agent | C13; C12 |
| U23 motion guard | `hive-wiring-and-guards` (6) |
| U24 design-review paths | `design-review-polish-audit` (1), (2) |
| U25 polish audit steering | `design-review-polish-audit` (3), (4) |
| U26 hover, pressed, new components | `polish-non-motion` (1) to (3); `mobile-addendum` (1) |
| U27 mobile visual QA | `visual-qa-mobile`; `fix-round-2-intake` |

---

## Planner rulings after rev 2 (2026-12-01)

These were made while the stories were written and validated. Where this outline and a story differ on
one of these points, the story is right.

| Point | Ruling | Stories changed |
|---|---|---|
| Check-6 known-failure files | The story that makes a check hold deletes that check's known-failure file. `perf-screenshot-route` deletes only the compare view's; each mobile view story deletes its own view's. | `perf-screenshot-route`, `mobile-flow-detail`, `mobile-state-detail`, `clean-checks-gesture-lazy` |
| Measure button label | The shared `MeasureButton` gains an optional `label` prop. The default stays "Measure"; State detail and App overview pass "Measure this snapshot". | `drift-measure-action` |
| Dependency edges added | `a11y-keyboard-specs` → `mobile-projects-harness`; `perf-scripts-restore` → `sandbox-start-fail-closed`; `perf-baseline-budgets` → `mobile-projects-harness`; `roster-full-act-scenarios` → `capture-route-views`. | those four |
| Shared test file | Each sandbox story after `proof-grade-home` has its own test file (`test/ui-sandbox-build.test.ts`, `test/ui-sandbox-seed.test.ts`). | `sandbox-build-by-sha`, `sandbox-seed-freeze` |
| Shared append-only files | `docs/ui-quality/spend-ledger.jsonl` and `scenarios/ui-quality/simman.pin` are marked `shared_append: true`. The orchestrator serialises writes to them; Hive has no such field. | 13 stories |
| Plan audit before Step 1 sandbox work | `sandbox-start-fail-closed` and `proof-grade-home` carry `requires_phase: security:plan-audit`, as well as `simman-branch-proto-judge`. `epic-base-and-timing` and `e2e-per-lane-ports` do not wait. | those two |
| Closed placeholders | A placeholder fix story closed as deferred counts as satisfied for its dependants. | `regrade-round-1`, `final-grade-scorecard`, both intake stories |
| Performance acceptance | Every budget row with a value or reference is asserted; CPU time is otherwise reported beside its baseline; wall time is never asserted. | the `perf-*` stories |
| Heuristics first, the judge last (2026-12-04) | Planner decision 32 (`planner-decisions.md`, row 32 and "Decision 32: projected spend"): order (a) code on every crawled state, (b) the whole pipeline on Ariadne's own UI, (c) public sample sites, (d) flayr last and once; the triage rule for every remaining judge session; grade sessions judge the current build at stop 0 with the two calibrated personas (amends decision 18); roster, dark sweep and three personas deferred; reservation images x 1.5 x the measured cost per image, ceiling USD 100; facts in the crawler's own collect step, sibling `quality-facts.json`; `flayr-judge-once` superseded by `flayr-full`. Projected plan total USD 76.56 (USD 87.48 at every stop line). | 10 new stories (step table above); `baseline-first-grade`, `regrade-round-1`, `final-grade-scorecard` amended; `roster-full-act-scenarios`, `baseline-full-capture` deferred; `flayr-judge-once` superseded |

## Security plan audit (2026-12-02)

The pre-start security audit of this plan (phase P0, `security:plan-audit`) returned **needs_revision**:
0 critical, 4 major, 10 moderate and 5 minor findings, with no redesign. Each finding is closed by acceptance
criteria on named stories. Those criteria have been added to the story files, tagged `[SEC <finding id>]`:
138 criteria across 27 stories. Execution may begin without a second audit; the `security:impl-audit` sidecars
check each criterion against the code.

- Report: `.pHive/specialist-phases/security:plan-audit/ui-quality-passes/audit.md`
- Resolution, with every finding mapped to its stories and criterion numbers, and the audit's two
  "must be in place" lists mapped item by item: `.pHive/specialist-phases/security:plan-audit/ui-quality-passes/resolution.md`

The body of this outline was not rewritten. Where it and a story differ on a point below, the story is right.

| Contract | Change | Stories that carry it |
|---|---|---|
| C6, sandbox state file | New field `content_sha256`: a hash over every file under `<instance>/home` and `<instance>/runs`, computed by `start` after the script itself populated the instance (null on a `local-real` instance). `start` populates a fixture instance itself and has no option that names a source folder for one. `start --data local-real` needs `--mode perf` and `--source <folder>` and writes the marker file `<instance>/REAL-DATA`. `capture.ts`, the session runner and every SimMan wrapper refuse on the marker, on a hash mismatch, and on a `seed_id` other than the one line committed in `scenarios/ui-quality/seed.id`. | `sandbox-start-fail-closed` (owner), `sandbox-seed-freeze`, `proof-grade-home`, `capture-route-views`, `perf-scripts-restore`, `perf-baseline-budgets` |
| C14, spend ledger | The ledger that is summed is one host file outside every worktree, `/pantheon/shared/ariadne/ui-quality/spend-ledger.jsonl` (mode 0600, append only). `docs/ui-quality/spend-ledger.jsonl` becomes a committed copy written at each story's end. A line gains `session_id` and `phase` (`reserved` or `settled`): a session or smoke run reserves its worst case before its first call and settles after, and the sum is every settled line plus every reservation that has no settled line. The runner meters inside a session and stops before the call that would pass the ceiling. The ceiling and the maximum cost per call are read from one committed file, `scenarios/ui-quality/spend-limits.json`, and from no flag or environment variable. A re-judge happens at most once, under a new reservation. | `proof-grade-home` (owner), every story that inlines C14 |
| SimMan PR 2 | An origin allowlist, `simman run --allow-origin <origin>` (repeatable): a request to an unlisted origin is aborted in routing and in the redirect guard and listed in `blocked[]`, and a page or popup on another origin is closed. Every Ariadne wrapper passes exactly the origins of the instance's state file from that pin on. PR 3's run report gains the step field `page_origin`, which the wrappers check. | `simman-pr2-read-only` (owner), `simman-pr3-report-evidence`, `proof-grade-home`, `capture-route-views` |

Three items are the owner's and are recorded as open in `docs/ui-quality/owner-decisions.md`, which
`proof-grade-home` creates: a provider-side budget or a key used only by this plan (the story stops before its
first model call until the owner's answer is recorded; the local spend controls are required either way); an
advisory for the weaknesses the audit names in published SimMan; and a tag ruleset with a protected publish
environment on `firefly-events/simman`. The last two gate nothing: the pre-push hook and the public-content
check are required regardless.
