# Horizontal Plan: ui-quality-passes

> **Note, 2026-12-01.** The structured outline (rev 2, `structured-outline.md`) is the source of truth; where this plan differs, the outline wins. The plan now has 63 stories written up front plus 14 placeholder fix stories. Since this plan was written, `sandbox-build-seed` was split in two (`sandbox-build-by-sha` and `sandbox-seed-freeze`), and `sandbox-self-crawl` and `visual-qa-mobile` were added. The body below is unchanged.

**Epic:** ui-quality-passes · **Branch:** `feat/ui-quality-passes` · **Base:** commit `7567073` on `lane/merge-main`
**Inputs:** design-discussion.md rev 2, research-brief.md, grill-record.md round 1, `planner-decisions.md`, the architect's and ui-designer's reviews, the Ariadne tree at `7567073` and SimMan at `c7d8643`.

This is the map: what each layer needs overall. It gives no order. The vertical plan cuts it into steps.

The words "pass", "gate", "result", "view", "device size", "page state", "look" and "cell" keep the single meanings the design discussion gives them. Ariadne paths are relative to the repository root. SimMan paths are relative to `/pantheon/code/simman/`. "New" marks a file or folder that does not exist yet; its name is a proposal the story may change.

---

## 1. Layer Inventory

The work spans two repositories and twelve layers.

| Layer | Where | Today | What this epic does |
|---|---|---|---|
| L1 SimMan engine | `engine/` (SimMan) | Runs authored steps and returns ok or failed per step | Gains a rubric judge for stored images, a look step, personas, a read-only rule and evidence |
| L2 SimMan CLI, report, tests, docs | `cli/`, `docs/`, `*/__tests__/` (SimMan) | Prints a report to stdout; only Gemini is proven | Gains `--read-only`, `--report`, `simman judge`, a `judge` role, a provider fix and seven stacked PRs |
| L3 Sandbox and e2e harness | `scripts/`, `ui/e2e/env.ts`, `ui/playwright.config.ts`, `ui/e2e/fixtures/` | One browser suite on fixed ports 3301 to 3303 with a stub CLI | Gains `scripts/ui-sandbox.sh`, per-lane ports and roots, a frozen seed and a worst-case fixture |
| L4 Manifest and grading assets | `scenarios/ui-quality/` (new), `scripts/ui-quality/` (new), `docs/ui-quality/` (new) | Nothing | The manifest of 18 views, rubric, personas, calibration set, capture and scorecard tools, the SimMan pin |
| L5 Deterministic checks | `ui/e2e/`, `test/ui-*.test.ts` | Desktop only, 1280x720, axe at WCAG 2.1 AA | Phone and tablet projects, the eleven "clean" checks, keyboard and tree assertions, count and byte budgets |
| L6 UI shell and shared pieces | `ui/app/globals.css`, `ui/app/layout.tsx`, shared components and stylesheets | Mobile rules key on `max-width: 720px` only | The pointer rule, the cross-cutting phone rules, forced colors, reduced motion, polish |
| L7 UI views | `ui/app/**/page.tsx` and each view's components and stylesheet | 14 routes and a 404, desktop-tested | New phone layouts for six views; leftovers on the other nine; two drift fixes |
| L8 Read library and server routes | `src/read/`, `ui/app/api/screenshot/`, `src/crawl/screenshot.ts` | Unpaginated states table, hashing on every request, a graph parse per thumbnail | t-049, t-048, t-038; t-051 only if its check holds |
| L9 Performance instruments | `scripts/perf/` (new) | The audit's 12 scripts exist only as text in `audit.md:294-704` | Restored scripts, a re-baseline at three data sizes, an interleaved A/B harness |
| L10 Chart viewer and guide client | `src/viewer/`, `src/guide-client/guide.js`, `test/chart-site.test.ts`, `test/guide-client.test.ts` | Own tokens, no axe test, an inverted colour rule | Narrow accessibility, phone and colour fixes; no rebuild |
| L11 Design brief and mobile addendum | `.pHive/design/ariadne-ui-g1/` | The mobile specification is two bullets (`brief.md:281-282`) | The mobile addendum, four brief edits, the mobile design of record |
| L12 Hive state, reports and triage | `.pHive/project-profile.yaml`, `.pHive/cross-cutting-concerns.yaml`, `.pHive/audits/`, `.pHive/triage/queue.yaml` | The profile says the UI is not built; no `ui-audit/latest.yaml` | Refreshed profile, new concerns, four reports, triage of leftovers |

No layer of the crawler, the measure step or the queue is touched, apart from the one conditional capture-format change in L8 (t-051).

---

## 2. Per-Layer Requirements

### Layer L1: SimMan engine

RESPONSIBILITY: drive a browser through authored steps, ask a vision model about a screenshot, and decide each step's result.

KEY FILES AND SEAMS:
- `engine/providers.mjs` (200 lines): `askVision` at `:165`. Every adapter returns a bare string and hardcodes `temperature: 0`. Anthropic and OpenAI-compatible adapters default to 300 output tokens.
- `engine/browser-context.mjs`: `installBlockRouting` at `:76` returns early when there are no patterns; `matchesBlockPattern` at `:38` matches by URL only.
- `engine/flow-runner.mjs` (826 lines): `verify` at `:151`, `native` at `:338` (its `capture` act writes one full-page PNG), `runFlow` at `:566` and its report object from `:657`. Every native step except `capture` makes one vision call to `verify` (`:614-625`), so a capture run of `goto` plus `capture` spends about one call per image.
- `engine/scenario.mjs:42` (`ACT_KEYS`) and `engine/bindings.mjs` (`KNOWN_ACT_VALUES`).
- There is no `engine/judge.mjs` and no persona code.

NEEDS:
- **Providers.** Output tokens raised for every adapter. Temperature and thinking configurable. A return shape that carries the text, token usage and the model version the provider reports, used by locate, verify and synthesize. Structured-output mode for the judge.
- **Read-only rule.** A method-aware block rule. It stops POST, PUT, PATCH and DELETE, including the cancel POST on `/api/jobs/<id>`, while GET polling continues.
- **Evidence.** Per-step screenshots, console and page errors, failed requests and timings, with the query redaction `recordBlocked` already applies.
- **Judge.** New `engine/judge.mjs`: a stored image, a rubric and a persona go in; strict JSON comes out, findings before the number, each finding naming a region. A reply that does not parse becomes "unscored", never a number. Three retries with backoff, five asks per image, median and range per cell. Every report records the SimMan SHA, the prompt hash, the rubric hash and the model version.
- **Look step.** A third `how`. It stores one image per fixed scroll stop and calls the judge. A low score never changes `flowPassed` or the exit code.
- **Personas.** Data plus a prompt header, with device and storage-state precedence.

DEPENDS ON: L3 for every live smoke run (SimMan's CI has no browser and no key). L4 supplies rubric and persona content; the schema for both lives here.

### Layer L2: SimMan CLI, report, tests and docs

RESPONSIBILITY: flags, configuration, the report a run leaves behind, and the public face of the repository.

KEY FILES AND SEAMS:
- `cli/run.mjs`: commands at `:20-49`, the flag table at `:62-82`, the report printed to stdout at `:150`. `run` refuses to start without a key for the grounding and verify roles (`:118-123`), even for a scenario that only navigates and captures.
- `cli/config.mjs`: `resolveProviders` at `:65` puts `apiKey` into each role's config; `:77` gives every hosted role the Gemini model name; `resolveBrowserOptions` at `:93`. The roles are grounding, verify and synth.
- `cli/doctor.mjs:58` knows two Gemini variables and never contacts the model.
- `cli/synthesize.mjs` (`replayCommand`), `cli/report.mjs`, `docs/providers.md`, `CHANGELOG.md`.
- `.github/workflows/ci.yml`: unit tests only, on Node 20.19 and 22.

NEEDS:
- A default model per provider and a provider-aware `doctor`.
- `--read-only`, also emitted by `replayCommand`.
- `--report <file>` with an allowlist of fields and a unit test that plants a canary key and looks for it in the report.
- A `judge` role, pinned and reported apart from the grounding model.
- `simman judge <image> --rubric --persona`, and `--persona` on `run`.
- Unit tests on fakes for every change; provider and judge docs.
- One integration branch in `firefly-events/simman`, with seven PRs opened in stacked order. Nothing public may show an Ariadne screenshot, a `/pantheon` path or a vault entry name.

DEPENDS ON: L1.

### Layer L3: Sandbox and e2e harness

RESPONSIBILITY: serve Ariadne's UI on fixture data with a stub CLI, safely, to more than one consumer at once.

KEY FILES AND SEAMS:
- `ui/e2e/env.ts:8-14` fixes ports 3301, 3302 and 3303, and the root at `$TMPDIR/ariadne-ui-e2e`.
- `ui/playwright.config.ts` deletes that root when it loads, has one project (`Desktop Chrome`), one worker, and runs `npm ci`, a build and the standalone server on every run.
- `ui/e2e/global-setup.ts` wipes and regenerates the runs.
- `scripts/env.sh` defaults `ARIADNE_HOME` to the real home, `/pantheon/shared/ariadne/home`.
- `ui/e2e/fixtures/bin/ariadne` is the stub CLI. On a `done` outcome it runs the real `ariadne measure` on the fixture run directory (near `:130`).
- `ui/e2e/fixtures/make-*.ts`: nine fixture generators. `test/fixtures/` holds the fixture app.
- `src/cli/chart.ts` and `src/cli/guide.ts` produce the chart site and the guide server; the flags the sandbox needs are unverified.

NEEDS:
- `scripts/ui-sandbox.sh` (new) with four verbs:
  - `build`: once per commit into an immutable directory keyed by SHA.
  - `seed`: every generator plus a larger crawl of the fixture app in three viewports, frozen.
  - `start`: a per-instance home and runs directory, a port from 3310 to 3399 under a lock, a state file with the base URL. It refuses unless `ARIADNE_BIN` is the stub and both directories are inside the instance directory. It is launched from a process that does not hold the vision key.
  - `stop`: kills the process group, because the stub's workers are detached.
- The browser suite takes its ports and root from the environment, with today's values as defaults (triage t-015, and the port-free check of t-014).
- A worst-case fixture: a 120-character route, five members, seven groups, missing screenshots and each empty state.
- The chart site built by the real `ariadne chart` and served over HTTP; `ariadne guide serve` against the same snapshot with the fixture app as host page.
- Guard tests: `start` refuses a non-stub binary or a home outside the instance; a run leaves the real `ARIADNE_HOME` untouched.

DEPENDS ON: nothing in this epic. Every other layer that runs a browser depends on it.

### Layer L4: Manifest and grading assets

RESPONSIBILITY: say what the views are, how they are captured and judged, and what the grade was.

KEY FILES AND SEAMS: none exist. `scenarios/` is absent from the Ariadne tree.

NEEDS:
- **Manifest of views** (`scenarios/ui-quality/views/`, new): 18 entries. That is 15 route views, the chart viewer's graph and table, and the guide client's card. Each entry holds route, seed set, page states, scroll stops, the checks and personas that apply, and written exceptions. One file per view, so two stories working on different views never edit the same file.
- **A loader** with a schema test, used by the capture tool, the mobile sweep, the performance scripts and the scorecard.
- **Rubric** (`rubric.yaml`): seven criteria on a 1 to 5 scale with the ui-designer's anchors, and the fixed table of which criteria apply to which view and persona.
- **Personas**: five files, plus the dark sweep and the zoom stand-in as conditions.
- **Scenarios**: capture scenarios generated from the manifest (native navigation only), and hand-written act scenarios for measure, queue, priorities, accept and reject.
- **Calibration set**: about 20 images, clean references plus seeded defects, each with the ui-designer's expected result and an image hash.
- **Judge settings**: the chosen model, the retry, valid-ask and re-judge numbers, and the rule for a grade change, all recorded by the calibration story.
- **SimMan pin**: `scenarios/ui-quality/simman.pin`, one SHA.
- **Tools** (`scripts/ui-quality/`, new): capture runner, calibration image maker, scorecard builder, spend ledger.
- **Scorecards** under `docs/ui-quality/` (new): baseline, re-grade and final, with image hashes, medians, ranges, unscored cells and the gate per view. One final screenshot per view per size is committed as the mobile design of record.

DEPENDS ON: L1 and L2 for the judge and its schemas; L3 for the pages to capture; L11 for check thresholds that are design decisions.

### Layer L5: Deterministic checks

RESPONSIBILITY: the assertions that decide the gate.

KEY FILES AND SEAMS:
- `ui/e2e/*.spec.ts`: 20 spec files and about 150 `expectAxeClean` call sites, all at 1280x720.
- `ui/e2e/helpers.ts:110-112`: the axe helper, tagged up to WCAG 2.1 AA.
- `test/ui-source-guards.test.ts`, `test/ui-states-columns.test.ts:94` (`TABLE_SOURCES`) and `test/ui-graph-color-filter.test.ts`: source guards that work from named file lists, so a new file is unguarded until someone names it.

NEEDS:
- Phone (390x844 touch) and tablet (768x1024 touch) Playwright projects limited to `ui/e2e/mobile/` (new), plus runs at 320 wide, 1024x768 touch and 720 wide with a mouse.
- The eleven "clean" checks of design section 3.5, driven by the manifest, on the worst-case fixture. Geometry checks run once per size; axe runs in light and dark with the WCAG 2.2 AA tag.
- A first assertion that the tablet project matches `pointer: coarse`.
- A way to land a failing check without breaking the suite: a small known-failure file per check family and view, naming the fix story. The check is expected to fail while the file exists and must hold once it is removed.
- Keyboard assertions for the states table, flows, compare, overview, crawl sets, engine A/B and measure.
- Aria-snapshot assertions per view, labelled as a tree review.
- Reduced-motion and forced-colors assertions (focus outline present, chips keep their text).
- Count and byte budgets asserted for t-049, t-047, t-048, t-038 and polling.
- Source guards that find `ui/` files by walking the tree, with a written exception list.

DEPENDS ON: L3 (ports, seed, worst-case fixture), L4 (manifest), L11 (thresholds for checks 2, 4, 5 and 11).

### Layer L6: UI shell and shared pieces

RESPONSIBILITY: everything more than one view uses.

KEY FILES AND SEAMS:
- `ui/app/globals.css` (380 lines): tokens `:4-109`, the 44px rules at `:281-284` and `:377-380` keyed on width only, the one reduced-motion rule at `:303`.
- `ui/app/layout.tsx` and `ui/app/components/PrimaryNav.tsx`: the shell.
- Shared components: `Badges.tsx` (11 pages), `ScoreScale.tsx` (5), `SetTabs.tsx` (5), `LeafCells.tsx` and `ColumnPicker.tsx` (states table, flows table, compare), `ViewportSwitcher.tsx` (state detail, compare), `ScreenshotOverlay.tsx` (state detail, flow detail), `MeasureButton.tsx`, `MembersTable.tsx`, `ScreenshotThumb.tsx`.
- Two stylesheets are shared without looking shared. `ui/app/snapshots/[id]/states/states-table.css` is imported by the states table, the flows table, compare and flow detail (context bar, member tabs, view form, sort button, table cells). `ui/app/sets/[setId]/flows/flows.css` is imported by the flows table and flow detail.

NEEDS:
- Target size keyed on width or `pointer: coarse`; layout keyed on width.
- The addendum's cross-cutting rules: breakpoints, the context bar on a phone, tabs, breadcrumb, table-to-card, one scroll owner.
- Rules used by more than one view moved out of `states-table.css` and `flows.css` into the shell stylesheet, so each view's stylesheet belongs to one view.
- Phone variants of the shared components (labelled values in `LeafCells`, a sort select, tabs).
- Forced-colors and reduced-motion rules.
- The non-motion polish list: hover and pressed states, static edge hints on tables that scroll sideways, right-aligned tabular numbers, `scroll-margin` under sticky headers, one shared snapshot-tabs component in place of three.
- No type under 0.75rem (two 0.7rem sizes exist, in `flows.css:14` and `metric-tree.css:53`).

DEPENDS ON: L11 (the addendum), L5 (the checks that prove a rule).

### Layer L7: UI views

RESPONSIBILITY: the 15 route views.

| View | Page file under `ui/app/` | Own components and stylesheet | Needs |
|---|---|---|---|
| App graph | `graph/[id]/page.tsx` | `AppGraph.tsx`, `GraphFilters.tsx`, `GraphColorControls.tsx`, `graph.css` | New phone layout (list first, capped map); layout cached by `graphHash` (t-047) |
| State detail | `snapshots/[id]/states/[stateId]/page.tsx` | `ScreenshotOverlay.*`, `MetricTree.tsx`, `metric-tree.css` | New phone layout (one scroll owner, full-screen viewer); Measure button in place of CLI text |
| States table | `snapshots/[id]/states/page.tsx` | `states-table.css` | Pagination (t-049), then ranked cards on a phone |
| Flows table | `sets/[setId]/flows/page.tsx` | `flows.css` | Cards per member on a phone; sticky column at most a third on a tablet |
| Viewport compare | `sets/[setId]/compare/page.tsx` | `compare.css` | Leaf name on its own row, no sticky first column on a phone |
| Flow detail | `sets/[setId]/flows/[flowId]/page.tsx` | `FlowSteps.tsx`, `OperatorBreakdown.tsx`, `EngineAB.tsx` | Steps as cards with cropped, lazy thumbnails |
| App overview | `snapshots/[id]/overview/page.tsx` | `overview.css` | Measure button in place of CLI text; leftovers |
| Home, set page, features, suggestions, progress, job page, priorities, 404 | `page.tsx`, `sets/[setId]/page.tsx`, `sets/[setId]/features/`, `sets/[setId]/suggestions/`, `progress/`, `jobs/[id]/`, `targets/[target]/priorities/`, `not-found.tsx` | `features.css`, `suggestions.css`, `progress.css`, `PrioritiesEditor.*` | Whatever the checks and the grade find; "Other snapshots" on home documented in the brief |

Also needed across views: `ui/app/error.tsx` (new), conditional static skeletons placed below the id check so a 404 stays a 404, static image placeholders that reserve their aspect ratio, and per-page titles.

DEPENDS ON: L6 (shared rules first), L8 (pagination before the states table's phone layout), L11 (the addendum), L5 (checks).

### Layer L8: Read library and server routes

RESPONSIBILITY: what the server reads, hashes and sends for each request.

KEY FILES AND SEAMS (line numbers are from `54d23a7`; each story re-pins them):
- `ui/app/snapshots/[id]/states/page.tsx:566`: the unpaginated table (t-049).
- `src/read/scores.ts:372`, `src/read/sets.ts:207` and `:292-309`: caches that hash whole files on every request (t-048).
- `ui/app/api/screenshot/[snapshot]/[state]/route.ts:17` and `:31`: `no-store`, and a graph parse per thumbnail (t-038). `src/read/screenshot.ts` and `src/read/graph-json.ts` sit behind it.
- `src/crawl/screenshot.ts:273-277`: lossless WebP at `quality: 100` (t-051).
- `ui/lib/use-job.ts:10` and `ui/app/progress/ProgressLive.tsx:27`: one-second polling.
- `src/config.ts:72`: the 5,000-state cap, which sets the top data size.

NEEDS:
- States table: HTML bytes and DOM nodes at 5,000 states within 10% of one page of rows, plus a task-level measure (sort across all states, reach state N) so pagination is not credited for moving cost.
- Read caches: zero bytes hashed on a warm request with unchanged files.
- Screenshot route: one graph parse per snapshot on a compare or flow-detail view.
- Polling: a polls-per-minute budget set by the baseline.
- t-051: lossy WebP only if mask verification gives identical results and the overlay specs hold on re-encoded fixture images; otherwise triage.

DEPENDS ON: L9 (baseline and budgets before any fix), L5 (where budgets are asserted).

### Layer L9: Performance instruments

RESPONSIBILITY: numbers a loaded host cannot move.

KEY FILES AND SEAMS: `.pHive/specialist-phases/performance-audit/ui-complexity-scoring/audit.md:294-704` holds the 12 scripts as text; commands at `:234-288`; baselines B7 to B15 at `:166-191`. `ui/app/components/AppGraph.tsx:773-790` already exposes `data-layout-ms`, `data-layout-runs` and two more timing attributes.

NEEDS:
- The scripts restored into `scripts/perf/` (new) and shown to reproduce the audit's rows.
- Synthetic sets at 1x, 10x and exactly 5,000 states per member, with a disk budget (36 GB were free on `/pantheon` when this plan was written).
- Counts and bytes as acceptance; server CPU through `process.cpuUsage()` and browser task, script and layout time over CDP as reported values.
- A phone profile: the same rows at 390x844 with 4x CPU throttling, reported as a ratio.
- An interleaved A/B harness: two builds served side by side, at least 10 alternating pairs, median ratio and minimum.
- Every budget written to the scorecard before any fix starts.

DEPENDS ON: L3 (two immutable builds side by side), L4 (the manifest names the views to measure).

### Layer L10: Chart viewer and guide client

RESPONSIBILITY: two interfaces that are not part of `ui/`. Changes go to the same repository's `main` and are described in the pull request.

KEY FILES AND SEAMS:
- `src/viewer/`: `index.html`, `viewer.js`, `shared.js`, `viewer.css`. The "Score" ramp is blue at `shared.js:14`; `cy.animate` runs for 250 ms at `viewer.js:315` and `:445`; buttons are 32px at `viewer.css:34`; the look runs through ten custom properties.
- `src/guide-client/guide.js`: `transition:all .15s` at `:147`, a "Stop" button with zero padding, inline `cssText`.
- `test/chart-site.test.ts` (1280x800 and 390x844 touch, no axe) and `test/guide-client.test.ts` (desktop only).

NEEDS:
- Chart viewer: an axe test, phone-size targets, a reduced-motion check on `cy.animate`, Pantheon token values through the ten properties, square corners, and the "Score" ramp changed to follow brief rule (a). The Dark toggle stays.
- Guide client: no transition under reduced motion, a real hit area on "Stop", a visible focus style, card width clamped to the screen, a phone-size test. Its neutral look stays.
- Neither is put under Epic 1's source guards; the guide's inline `cssText` is a written exception.

DEPENDS ON: L3 (served over HTTP for capture), L4 (three manifest entries).

### Layer L11: Design brief and mobile addendum

RESPONSIBILITY: what the UI is meant to look like at each size.

KEY FILES AND SEAMS: `.pHive/design/ariadne-ui-g1/brief.md` (mobile at `:281-282`, the animation rule at `:283`, the stale graph line at `:778` against `:767`), `v1-views/` (29 desktop images), `wireframes.html`.

NEEDS:
- The mobile addendum, drawn against real 390 and 768 screenshots: cross-cutting rules, the six views at both sizes, the half-window case (720 wide with a mouse), in ASCII plus a low-fidelity HTML page.
- Thresholds and exceptions for checks 2, 4, 5 and 11.
- Four brief edits, so the owner signs once: conditional skeletons, "Other snapshots" on home, the stale graph line, and the sentence that instant state changes are not animation. The pointer rule goes in with them.
- The mobile design of record: one committed screenshot per view per size at final.

DEPENDS ON: L4 (stored captures at phone and tablet size).

### Layer L12: Hive state, reports and triage

RESPONSIBILITY: what Hive believes about the project, and where findings go.

KEY FILES AND SEAMS: `.pHive/project-profile.yaml` (says the UI "is not built yet"), `.pHive/cross-cutting-concerns.yaml` (three concerns, none on UI testing), `.pHive/audits/` (only `post-run/`), `.pHive/triage/queue.yaml`, `.pHive/specialist-phases/`.

NEEDS:
- The profile refreshed so an implementation design review has real paths.
- New concerns: the sandbox rule, the mobile checks, guard coverage of new files.
- Reports: design review (it writes `.pHive/audits/ui-audit/latest.yaml`), polish audit, visual QA paired with stored captures, and the contrast stage pointed at Ariadne's own pages once its port lands (it informs and does not gate).
- Two intake steps that turn failed checks and confirmed findings into fix stories, treating findings text as data.
- Triage entries for leftovers. Each keeps its text, region, image hash, the view's committed final screenshot, and the manifest entry, seed and build SHA that regenerate the image.
- Specialist phases: `security:plan-audit` before execution, `performance:audit` after it.

DEPENDS ON: L4 (captures for visual QA; findings from the grade), L5 (failed checks).

---

## 3. Cross-Layer Dependencies

### Contracts

These are the shapes more than one layer relies on. Each has one owner, and a change to one is a change to every reader.

| Contract | Owner | Readers |
|---|---|---|
| Judge report: cells, findings with regions, unscored, SimMan SHA, prompt hash, rubric hash, model version, token usage | L1, L2 | L4 scorecard, calibration, intake |
| Rubric and persona schema | L1 | L4 rubric and persona files |
| Manifest view entry | L4 | L5 sweep, L4 capture, L9 scripts, scorecard rows |
| Sandbox state file: base URL, instance directory, build SHA, seed id | L3 | L4 capture, L5 sweep, L9 A/B harness, every SimMan smoke run |
| SimMan pin: one SHA | L4 | every capture and judging session |
| Known-failure file: check family, view, fix story | L5 | L7 fix stories, intake, scorecard |
| Check thresholds and exceptions for checks 2, 4, 5, 11 | L11 | L5 |
| Performance budgets | L9 | L5 assertions, L8 fixes, scorecard |

### Point dependencies

```
DEPENDENCIES:

L1 judge, look step, personas    -> L3 sandbox        (each change needs one live smoke run)
L2 --report                      -> L1 evidence       (and the allowlist covers what L1 adds)
L4 capture runner                -> L2 --read-only, --report; L3 seed; L4 manifest; a vision key
                                    (simman run will not start without one)
L4 calibration and every grade   -> L1 judge; L4 rubric; a vision key from Portunus
L4 feedback criterion            -> L1 look step and personas; L4 act scenarios; L3 stub CLI
L4 scorecard                     -> L1/L2 judge report; L5 check results; L9 budgets
L5 mobile sweep                  -> L3 per-lane ports, seed, worst-case fixture; L4 manifest
L5 checks 2, 4, 5, 11 (final)    -> L11 addendum
L5 budgets asserted              -> L9 baseline
L6 cross-cutting phone rules     -> L11 addendum
L7 six phone layouts             -> L6 shared rules; L11 addendum; L5 checks to turn green
L7 states table on a phone       -> L8 pagination
L7 app graph on a phone          -> L7 layout cache (same component, AppGraph.tsx)
L7 flow detail on a phone        -> L7 state detail (ScreenshotOverlay) and flows table (flows.css)
L7 skeletons                     -> L9 baseline (only where a real wait is measured)
L8 fixes                         -> L9 baseline and budgets
L9 A/B harness                   -> L3 immutable builds
L10 capture                      -> L3 chart site and guide server over HTTP
L11 addendum                     -> L4 phone and tablet captures
L12 visual QA                    -> L4 desktop captures
L12 polish audit                 -> L12 design review (ui-audit/latest.yaml)
L12 intake                       -> L4 grade findings; L5 known-failure files; L12 reports
```

Two dependencies run between the repositories. SimMan stories need Ariadne's sandbox for their smoke run. Ariadne's capture and judging need the SimMan integration branch at the pinned SHA. Nothing depends on a merge to SimMan `main`.

---

## 4. Layer Map Diagram

Use standard fenced ` ```mermaid ``` ` blocks per `hive/references/planning-format-contract.md §3`. `A --> B` means B depends on A.

```mermaid
graph TD
accTitle: Layer Map Diagram
accDescr: The twelve layers of the ui-quality-passes epic across two repositories. An arrow from A to B means B depends on A. The sandbox and the manifest are the hubs. SimMan and the grading assets depend on each other through the sandbox and the pinned SHA. The mobile addendum sits between the captures and the UI fixes.
  L3["L3 Sandbox and e2e harness<br/>ui-sandbox.sh, per-lane ports, seed, worst-case fixture"]
  L1["L1 SimMan engine<br/>providers, read-only rule, evidence, judge, look step, personas"]
  L2["L2 SimMan CLI, report, tests, docs<br/>--read-only, --report, simman judge, seven PRs"]
  L4["L4 Manifest and grading assets<br/>18 views, rubric, personas, calibration, pin, scorecards"]
  L5["L5 Deterministic checks<br/>phone and tablet projects, eleven clean checks,<br/>keyboard, tree, budgets, guards"]
  L9["L9 Performance instruments<br/>restored scripts, baseline, A/B harness"]
  L11["L11 Design brief and mobile addendum<br/>rules, six views at 390 and 768, brief edits"]
  L6["L6 UI shell and shared pieces<br/>globals.css, layout, shared components"]
  L7["L7 UI views<br/>15 route views, six new phone layouts"]
  L8["L8 Read library and server routes<br/>t-049, t-048, t-038, t-051 if it holds"]
  L10["L10 Chart viewer and guide client<br/>narrow accessibility, phone and colour fixes"]
  L12["L12 Hive state, reports and triage<br/>profile, concerns, four reports, intake"]

  L3 --> L1
  L1 --> L2
  L2 --> L4
  L3 --> L4
  L3 --> L5
  L4 --> L5
  L3 --> L9
  L4 --> L9
  L4 --> L11
  L11 --> L5
  L11 --> L6
  L5 --> L6
  L6 --> L7
  L11 --> L7
  L8 --> L7
  L9 --> L8
  L9 --> L5
  L3 --> L10
  L4 --> L10
  L4 --> L12
  L5 --> L12
  L12 --> L7
  L12 --> L6
```

---

## 5. Scope Summary

```
HORIZONTAL SCOPE:
  Layers affected: 12, in two repositories (Ariadne and firefly-events/simman)
  Total items: about 140
    SimMan changes                         ~20  (seven PRs)
    Sandbox and harness                    ~12
    Manifest and grading assets            ~20  (18 view entries count as one)
    Deterministic checks                   ~25  (eleven clean checks, keyboard in seven views,
                                                 tree assertions, five budgets, guards)
    UI shell and shared pieces             ~15
    UI views                               ~25  (six phone layouts at two sizes, two drift fixes,
                                                 leftovers on nine views)
    Read library and routes                 5
    Performance instruments                 6
    Chart viewer and guide client          11
    Brief and addendum                      6
    Hive state and reports                  8
  New vs modified: about 60% new files (SimMan judge, sandbox script, scenarios/, scripts/ui-quality,
                   scripts/perf, ui/e2e/mobile and its sibling folders, addendum, scorecards),
                   about 40% changes to existing files (mostly ui/ stylesheets, pages and components)
  Files affected: about 120 (the design discussion's count)
  Estimated total effort: xlarge

  LARGEST LAYER: L7 UI views, with L5 checks close behind. Six views get new phone layouts, and
                 the size of the leftovers on the other nine is unknown until the first sweep.
  RISKIEST LAYER: L1 and L2 (SimMan). No live run on Linux exists, only one provider is proven,
                  and whether a rubric judge is steady enough to use is unmeasured.
  MOST SHARED: L6. `ui/app/globals.css` and the shared components are touched by the mobile
               rules, the accessibility rules and the polish list, so they need one writer at a time.
  HUBS: L3 (every browser consumer) and L4's manifest (four consumers).
```

Three facts from the code shape the vertical plan more than the counts do:

1. **The browser suite cannot run twice at once today.** Ports and root are fixed in `ui/e2e/env.ts`. Until that changes, every lane that touches `ui/` queues for one suite.
2. **The six views with new phone layouts do not own disjoint files today.** `states-table.css` serves four of them, `flows.css` two, `ScreenshotOverlay.*` two, and `LeafCells.tsx` and `ColumnPicker.tsx` three. The shared rules have to move first.
3. **The source guards work from named file lists.** Every new `ui/` file would otherwise mean an edit to the same test file from every lane.
