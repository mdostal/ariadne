# Design Discussion: ui-quality-passes (rev 2, after grill round 1 and team review)

Revision 2 folds in the planner's decisions, the 31 grill findings (mapped in section 9) and the architect's and ui-designer's reviews (section 10). Stories build on the merged tree, commit `7567073` on `lane/merge-main`. `ui/` is identical at `54d23a7` and `7567073`, so the `ui/` citations below hold; `src/` citations are re-pinned by each story. Nobody has yet run SimMan live or rendered the UI at phone size, so the phone layouts are design positions and the timings are estimates. The first slice (section 3.9) replaces both with measurements.

**Words used one way only.**

| Word | Meaning here |
|---|---|
| pass | One kind of review of Ariadne's UI: SimMan grading, mobile, performance, accessibility, design review, visual QA, polish. Nothing else is called a pass. |
| gate | What must hold for a view to count as finished (section 3.2). |
| result | SimMan's own outcome for a step or flow (ok or failed). |
| contrast stage | `src/contrast.ts` and `ariadne contrast`, which measure a crawled app. |
| view | One entry in the manifest of views (section 3.5): 15 route views in `ui/` (14 routes and the 404), 2 chart viewer views (graph, table) and 1 guide client view (its card over a fixture host page). 18 in all. |
| device size | What a test emulates. "Viewport" and "state" keep their product meanings from `.pHive/CONTEXT.md`. |
| page state | The brief's empty, loading, error, partial and stale conditions. |
| look | Stored screenshots of one view in one page state at one device size, one image per fixed scroll stop. |
| cell | One view, one persona, one criterion. |

## 1. What Are We Doing?

The product owner asked for a full plan-and-execute loop that puts Ariadne's own UI through every quality pass and grades it: a "detailed dive into and usage of" SimMan "to do UI testing, pull in the visual users", PRs against SimMan where it falls short ("we built it"), "grade with it as a pass as well", "a mobile pass across everything as well for usability and cleanliness", and "the performance and other UI passes". It is one epic over three interfaces: the Next.js app in `ui/`, the static chart viewer (`src/viewer`) and the embeddable guide client (`src/guide-client`).

SimMan today reports only whether a flow succeeded. It has no personas and no scores, and "visual user" appears nowhere in its 45 commits, so there is nothing to pull in; we build it. The plan therefore has a tool half (SimMan learns to judge a stored screenshot against a rubric from a persona's point of view) and a product half (use that, beside deterministic checks, to find and fix what is wrong).

Done, after at most two fix rounds:

1. **Capability.** SimMan judges a stored image against a rubric as a persona. The code sits on one integration branch in `firefly-events/simman`, pinned by SHA in Ariadne, with PRs open in stacked order. Merging and releasing are not part of done.
2. **Scorecard.** One committed scorecard shows baseline and final grades for every view, per persona and criterion, with the measured spread.
3. **Clean.** Every view meets the deterministic "clean" checks of section 3.5 at phone and tablet size, or its failing checks are in triage and named on the scorecard.
4. **Performance.** t-038, t-047, t-048 and t-049 meet count, byte and CPU budgets, or are deferred in writing. t-051 ships only if its check succeeds.
5. **Reports.** Design review, accessibility, visual QA and polish reports sit under `.pHive/audits/`, each finding fixed or triaged.

Items 1 and 2 cannot be deferred. Items 3 to 5 can: the epic ends after the final grade either way, and the scorecard records "gate met" or "ended with leftovers" per view.

Out of scope: SimMan as a scoring family for other apps, access from a real phone (the UI stays loopback-only), the crawler and queue items t-045, t-046 and t-050, the Epic 2 wireframe-only views, rebuilding the chart viewer, and merging the two graph interfaces.

## 2. What I Found

**SimMan is a flow runner, not a grader.** Its judge returns `{"pass", "why"}` in one tester voice (`engine/flow-runner.mjs:151-176`). `simman run` executes authored steps only, so a persona can change the device and the judge's point of view and nothing else. The report goes to stdout with no screenshots, console errors, timings or token counts. Every adapter returns a bare string, hardcodes `temperature: 0`, and only Google gets 2048 output tokens (Anthropic and OpenAI-compatible default to 300). The report's `model` field names the grounding model only.

**SimMan's report can leak a key.** `cli/config.mjs` puts `apiKey` into each role's config and `cli/run.mjs` passes it into the run options. A report that writes its run config writes the key.

**SimMan is ours to change.** This account has admin on `firefly-events/simman` and `main` is unprotected. The repository is public and publishes to npm on a `v*` tag, so anything in a PR is public.

**Only Gemini is proven.** `gemini-2.5-flash` is the default; other adapters are "untested live" (`docs/providers.md:60-63`); `--provider anthropic` alone resolves to a Gemini model name (`cli/config.mjs:77`). No live run on Linux is recorded, and whether Portunus resolves a key without a prompt is unchecked.

**The e2e setup is the safe target, with three traps.** It serves the standalone build with a stub CLI and a throwaway home. But `ui/e2e/env.ts` fixes both the ports and the root (`$TMPDIR/ariadne-ui-e2e`), `ui/playwright.config.ts` deletes that root when it loads, and `scripts/env.sh` defaults `ARIADNE_HOME` to the real home. Also, on a `done` outcome the stub runs the real `ariadne measure` on the fixture run directory (`ui/e2e/fixtures/bin/ariadne:130`).

**The UI is desktop-tested only.** One Playwright project at 1280x720 (`ui/playwright.config.ts:34`); no spec asserts target size or overflow. The mobile CSS is a `max-width: 720px` block raising controls to 44px, so a 768px touch tablet gets 24 to 28px targets. The brief's mobile specification is two bullets (`brief.md:281-282`). Six views are likely to break on a phone (unverified, from the CSS): App graph, State detail, Flows table, States table, Viewport compare, Flow detail. No duration is recorded anywhere for the current browser suite.

**Accessibility is good at desktop width and untested elsewhere.** About 154 axe call sites assert zero violations in light and dark. Missing: phone and tablet sizes, WCAG 2.2, reduced motion, forced colors, keyboard assertions in seven specs, `error.tsx`, and any reading of the accessibility tree. The merged tree also carries Ariadne's own contrast stage (axe `color-contrast` per theme with WCAG ratio and APCA). It is switched off while it is ported onto the guarded probe browser on `lane/contrast-port`.

**Performance is fine today and degrades with data.** The audit measured 44 MB of HTML at 5,049 states, graph layout on every visit, and 515 + 272 ms of hashing per request. The per-member cap is now 5,000 (`src/config.ts:72`), so 5,000 is the top data size. The audit's host load moved between 2.4 and 30 and doubled one timing; load during the architect's review was 24 to 31 on 32 cores.

**The chart viewer inverts the product's main colour rule.** It colours "Score" with a blue ramp (`shared.js:14`) and uses orange as its accent; in Ariadne blue means "relative, not a score" (brief rule (a)). It animates with `cy.animate` at 250 ms (`viewer.js:315`, `:445`) with no reduced-motion check. Its look runs through ten custom properties. The guide client has `transition:all .15s` (`guide.js:147`), no reduced-motion fallback, and a "Stop" button with zero padding.

**Hive state is stale in places.** `project-profile.yaml` says the UI "is not built yet"; `/hive:polish-audit` waits on a `ui-audit/latest.yaml` that does not exist; Hive 2.16.0 logs `ui:major` and skips it.

## 3. My Proposed Approach

### 3.1 Visual users

A visual user is a persona with five parts: who they are, prior knowledge (new or returning), goal, device size, and the point of view the judge takes. It follows authored steps and its screenshots are judged against the rubric from that point of view. It is not an autonomous explorer: it cannot take a wrong tap or give up. "Patience" survives only as prompt text.

| Persona | Who, knowledge, goal | Device size | Criteria it scores (starting matrix) |
|---|---|---|---|
| `desktop-operator` | Returning operator; queues a crawl, watches progress, measures, sets a priority | 1440x900, mouse | findability, hierarchy and density, cleanliness, readability, feedback |
| `first-visit-reviewer` | New; a designer who has never seen Ariadne and wants the most complex screens and the reason | 1440x900, mouse | clarity, findability, hierarchy and density |
| `phone-check-in` | Returning operator away from the desk; checks a crawl, cancels or requeues, opens the top-ranked state | 390x844 touch | findability, hierarchy and density, cleanliness, readability, touch comfort, feedback |
| `tablet-reviewer` | Returning, hurried; accepts and rejects suggested flows, compares viewports | 768x1024 touch | findability, cleanliness, readability, touch comfort, feedback |
| `low-vision` | Returning; reads a metric tree at 200% zoom | 720x450@2 (a stand-in for 200% on 1440x900; my inference) | readability, cleanliness, hierarchy and density |

Three things that were personas in the draft are not:

- **Keyboard use** is deterministic, so it becomes Playwright assertions in the seven specs that lack them.
- **Dark mode** is a rendering condition: one dark sweep with `desktop-operator`, scored on cleanliness and readability.
- **A half-width desktop window** (720px, mouse) is a layout case in the mobile addendum.

The matrix above is my starting proposal; the rubric story fixes it with the ui-designer. It lives in the rubric file and the model never chooses it.

**Where it lives.** The persona mechanism, the judge and the rubric schema go into SimMan by PR. The roster, rubric content, scenarios and the SimMan pin live in Ariadne under `scenarios/ui-quality/`. Hive's own scenario loader rejects the SimMan format, so nothing goes in `.pHive/test-scenarios/`.

### 3.2 The rubric, the grade and the gate

Seven criteria on a 1 to 5 scale, with the ui-designer's behavioural anchors. 2 and 4 fall between.

| Criterion | 1 | 3 | 5 |
|---|---|---|---|
| Clarity | Cannot say what the screen is for, or reads a relative chip as a score, or "not yet calibrated" as zero or broken | Purpose is right, but a number on the first screen has no unit, label or legend where it is read | Purpose, every visible number (unit, relative or score, scope) and every no-value state can be stated from the screenshot alone |
| Findability | The next step toward the goal is absent or not recognisable as a control | It is there but needs a scroll, a disclosure, or a choice between two similar controls | On the first screen, worded like the goal, and the most prominent control of its kind |
| Hierarchy and density | Chrome and controls fill the first screen; content starts below it | Primary content is on the first screen but at equal weight with secondary; a row needs every value read | The eye lands on the title, then the primary content; one value per row or card dominates |
| Cleanliness (judge as if all text were placeholder) | Content cut by the screen edge, elements overlapping, or sideways page scroll | Nothing cut or overlapping, but misalignment, uneven gaps, an orphaned wrapped control, or a scroll region inside another | One grid, even gutters, wrapping that looks deliberate, one scroll owner |
| Readability (text only) | Needed text too small, too faint, or truncated so meaning is lost | All readable, but long runs at the size floor, mid-token wraps, or truncation with meaning recoverable | Comfortable at this size and zoom, nothing truncated, numbers aligned for comparison |
| Touch comfort (touch personas only) | A needed target cannot be hit reliably, or a swipe is captured by the map or screenshot | All hittable, but packed tight, at the screen edge, or a small text link where a button is expected | Every needed target plainly finger-sized and separated; the primary action in thumb reach |
| Feedback and recovery | Screen looks unchanged, or shows a raw error; cannot tell if it worked | Outcome shown, but away from the control or with no retry or undo offered | Outcome in words beside the control, saying what was saved or not, with the next action offered |

Rules for the judge:

- **Findings first.** The model writes findings before the number, in a fixed order, each naming a region of the screenshot. Criterion questions are identical across personas; the persona is a header only.
- **Feedback** is scored only from a before-and-after pair on an act run, or from a look at an empty, error, stale or job page state.
- **Measured values lead.** Touch comfort and readability take size and contrast from measurement (target sizes, computed type sizes, axe, and the contrast stage once its port lands). The model judges crowding, reach and truncation; it cannot measure pixels.
- **Fixed applicability.** Which criteria apply to which view and persona, including every "n/a", is written in the rubric file.

**Capture once, judge stored images.** Each build is captured once by generated scenarios that use native navigation only. `simman judge <image> --rubric --persona` then scores the stored PNGs, using the provider's structured-output mode and recording the model version the provider reports. Each image is asked five times; a cell is the median with its range. Baseline images are re-judged beside the final ones in one session, with one model snapshot, one prompt and one SimMan SHA, so the comparison is paired. Every report records the SimMan SHA, the prompt hash and the rubric hash.

**When a cell cannot be scored.** The judge parses strict JSON and fails to "unscored", never to a number. A failed ask is retried three times with backoff. A cell with fewer than three valid asks is "unscored" and shown as such. A session with more than 5% unscored cells is re-judged, which costs no browser time. These three numbers are defaults; the calibration story may change them and records them in the scorecard.

**Calibration picks the judge.** About 20 images: clean references plus seeded defects (clipped text, sideways overflow, 20px targets, overlapping controls, low contrast). The ui-designer writes the expected result for each image. Candidate models are ranked by defects caught, then by false alarms on clean images, then by cost. No person is needed for that decision. The set is re-judged in every graded session to show the judge has not moved, and it yields the measured cost per judged image.

**Expect the grade to be noisy** (the architect's expectation, unmeasured): 15 to 35% of cells move a point between two asks, a view mean moves about ±0.2, and a rule like "no cell at 1 or 2" would fail by chance about seven times in 750 cells. That is why there is no numeric line.

**The gate, per view:**

1. Every deterministic check listed for the view in the manifest holds.
2. No confirmed blocker or major finding is open.

The grade advises: it is reported with its spread and the paired comparison, and a change counts only when the two medians differ and their ranges do not overlap (default; the calibration story records the final rule). A finding is **confirmed** when a deterministic check reproduces it, or when the ui-designer agent confirms it against the stored image and the addendum. The second route is a model checking a model, and the scorecard labels it "agent-confirmed". What is not model-on-model: the checks, the measured values, the seeded-defect calibration, and the owner's reading of the scorecard, which can overrule any finding. Fix round 2 takes failed checks and open confirmed blocker and major findings, nothing selected by score.

This follows the project's posture that an LLM judge is "never the baseline" (Epic 1 research brief, section 3). Ariadne's own complexity values for its own UI sit beside the grade as one stretch story, last in order.

### 3.3 SimMan changes

One integration branch in `firefly-events/simman` (no fork). Ariadne pins its SHA in `scenarios/ui-quality/simman.pin` and runs from a detached worktree at that SHA under `/pantheon/code/worktrees/simman/`. PRs 2, 3 and 4 all edit `runFlow`, its report object and the flag table in `cli/run.mjs`, so the PRs are stacked in this order:

| # | PR | Notes |
|---|---|---|
| 1 | Provider fix | Default model per provider; provider-aware `doctor`; `maxTokens` raised for every adapter; temperature and thinking made configurable |
| 2 | `--read-only` | A method-aware block rule in `engine/browser-context.mjs`, with `--read-only` as shorthand. Covers the cancel POST. `replayCommand` in `cli/synthesize.mjs` emits the flag |
| 3 | Report file and evidence | `--report <file>`, per-step screenshots, console and page errors, failed requests, timings. A field allowlist, a unit test with a canary key, and the same query redaction `recordBlocked` applies |
| 4 | Provider return shape and a `judge` role | Token usage and the resolved model version returned by every adapter; the judge model pinned and reported separately |
| 5 | Judge a stored image | New `engine/judge.mjs` and `simman judge`. Does not extend `verify()`, whose regex fallbacks would misread findings text |
| 6 | Look step | A third `how`, added to `ACT_KEYS` and `KNOWN_ACT_VALUES`. Stores one image per fixed scroll stop and calls the judge. A low score never changes `flowPassed` or the exit code |
| 7 | Personas | Data plus prompt text, with device and storage-state precedence in `resolveBrowserOptions` |

Not needed for this plan: a key-press act (keyboard use is Playwright), an opt-in flag to skip the judge on native steps (its own PR, never a default, because `flow-runner.mjs` lists "vision recorded alongside" as locked), a suite runner, gestures, WebKit, named devices, trace and video.

**What a SimMan PR may show.** No Ariadne screenshots, no `/pantheon` paths, no vault entry names. Public evidence uses SimMan's own fixtures; smoke evidence against Ariadne stays in `/pantheon` scratch.

**How a SimMan story is tracked.** Its story file, review verdict and done state live in Ariadne's `.pHive/`; its code lives on a branch in the SimMan repository. Done means: SimMan's unit tests hold, one live smoke run against Ariadne's sandbox succeeded, the change is on the integration branch, and Ariadne's pin commit points at it. The sandbox story therefore comes first. Nobody's merge to SimMan `main` gates anything.

### 3.4 The sandbox

One script, `scripts/ui-sandbox.sh`, with four verbs:

| Verb | What it does |
|---|---|
| `build` | Builds once per commit into an immutable directory keyed by SHA. Today `npm run build` rewrites `ui/.next` under any running server |
| `seed` | Runs every `ui/e2e/fixtures/make-*.ts` generator outside Playwright into a frozen directory, plus a larger crawl of the in-repo fixture app in three viewports. Ids carry timestamps, so regenerating would change URLs and break "same data" |
| `start` | Copies the seed into a per-instance home and runs directory, allocates a port from 3310 to 3399 under a lock, writes a state file with the base URL |
| `stop` | Kills the process group. The stub's workers are detached and survive a stop by PID |

**Fail closed.** `start` refuses unless `ARIADNE_BIN` is the stub and the home and runs directories are inside the instance directory. Consumers read the base URL only from the state file and never use port 3200. The server is started from a process that does not hold the vision key, because it hands its environment to the stub and its workers.

**The existing suite keeps its own instance.** Specs seed their own fixtures and steer the stub through files in the home, so we share the script, not the server. `ui/e2e/env.ts` takes its root and ports from the environment, with today's values as defaults.

**Fixtures only.** The default data is the in-repo fixture app crawled at a larger budget, because fixtures of 3 to 5 states cannot show the density problems ranked below. No copy of flayr data is used in this plan, so no real screenshot goes to a hosted model.

**Viewer and guide.** `seed` also runs the real `ariadne chart` on the fixture snapshot and the script serves that static site over HTTP. `ariadne guide serve` runs against the same snapshot with the fixture app as its host page. The exact flags are unverified. Neither has a persona goal: the viewer gets looks from `desktop-operator` and `phone-check-in` on its two views, and the guide gets two looks (phone and desktop).

**Look runs and act runs.** A look run is `--read-only` and may visit everything. An act run covers the named write flows (measure, queue, priorities, accept, reject) and lets writes reach the stub, on fixture data only, so feedback can be judged. One disclosure: on a `done` outcome the stub runs the real `ariadne measure` on the fixture run directory, as e2e does today. The planner's blocking constraint exists so that no real crawl or measure job starts; a write that reaches only the stub on fixtures meets that purpose.

### 3.5 The manifest and the mobile pass

**One manifest of views** holds, per view: route, seed set, page states, scroll stops, which checks and personas apply, and written exceptions. It feeds the Playwright sweep, the generated SimMan scenarios, the performance scripts and the scorecard rows. Chart viewer and guide client entries list only the checks that apply to them.

**Device sizes checked.** 390x844 touch and 768x1024 touch for everything; 320 wide for overflow (the WCAG reflow width); 1024x768 touch for target sizes; 720 wide with a mouse as the half-window layout case.

**Phone pattern per view** (the ui-designer's position, not yet rendered). House style is stack and wrap, as Portunus does: no bottom sheets, no off-canvas menus.

| View | Phone (720px and under) | Tablet 768 touch |
|---|---|---|
| App graph | List first, with a "List / Map" switch in the URL. Map capped at about 60% of screen height, pan and zoom off until "Explore map" is pressed; Fit and zoom buttons at 44px | List and canvas in two columns, details below |
| State detail | One scroll owner. Inline screenshot is a fit-width preview cropped to the fold; the items list is the primary control; "Open full screen" gives a real-size viewer with previous and next. Metric-tree leaves become two-line rows | Single column, same viewer |
| Flows table | One member at a time by member tabs; each flow a card with labelled values; sort by a select | Keep the table; sticky column at most a third of the width |
| States table | After pagination: ranked cards with route, coverage and the sorted-by value prominent; other columns behind "n more values" | Keep the table, 44px rows |
| Viewport compare | Leaf name on its own row, values below in up to three equal columns, short sticky member headers, small thumbnails. No sticky first column | As desktop |
| Flow detail | Steps as ordered cards: number and action first, thumbnail cropped around the pressed control and lazy-loaded; the seam as a full-width band | Keep the table; narrower thumbnail column |

**"Clean" is deterministic only.** Every item is a Playwright assertion, run on a worst-case fixture (a 120-character route, five members, seven groups, missing screenshots, each empty state):

1. No sideways page scroll, with 1px tolerance, at 390, 768 and 320 wide, including after opening pickers.
2. Standalone controls measure at least 44x44 with 8px between neighbours, where the width is 720 or under or the pointer is coarse. Written exceptions take the 24px rule: overlay boxes, graph nodes (canvas, not measurable from the DOM) and links inside a sentence. This is its own measurement; axe's target-size rule tests 24px only.
3. No computed text under 0.75rem; no form control under 16px on touch.
4. No sticky column on a phone; at most a third of the width on a tablet.
5. At most one vertical scroll owner per phone screen (the full-screen viewer excepted), and a synthesized scroll gesture starting on the map or the screenshot moves the page. The gesture goes over CDP and the test polls for the scroll position, because it is time-based.
6. Thumbnails carry `loading="lazy"`, images beyond a stated distance are not requested on first load, and placeholders reserve their aspect ratio. The sweep story sets the distance after confirming Chromium's lazy-load margin (the architect recalls about 1,250px; unverified).
7. axe reports zero violations in light and dark, with the WCAG 2.2 AA tag.
8. No console error and no failed request.
9. No two interactive elements overlap.
10. No clipped text without a way to read it in full.
11. Chrome above the primary content takes at most 40% of the phone screen height.

Checks 2, 4, 5 and 11 take their exceptions and thresholds from the addendum and are final once it is agreed. Forced colors gets named assertions (focus outline present, chips keep their text). The first spec confirms the tablet project matches `pointer: coarse`; if it does not, check 2 tests nothing there. Layout keys on width; target size keys on width or `pointer: coarse`.

**Running cost.** Phone and tablet projects share the one `webServer` and are restricted to `e2e/mobile/` with `testMatch`. Geometry does not change with colour scheme, so checks 1 to 6 and 9 to 11 run once per size and only axe runs in both. The sweep is read-only, so it runs as its own invocation against its own instance with several workers.

**The mobile addendum.** The ui-designer writes it after the phone and tablet capture story, against real screenshots: cross-cutting rules (breakpoints, the pointer rule, the context bar on a phone, tabs, breadcrumb, table-to-card, one scroll owner), the six views at 390 and 768, the half-window case, and the brief edits so the owner signs once (the three drift edits and the animation sentence of section 3.7, and the pointer rule). Format as G1: ASCII plus a low-fidelity HTML page. The six mobile fix stories start once the architect and the ui-designer agree it; the owner sees it as a page and can amend afterwards.

### 3.6 The performance pass

In scope: t-049, t-047, t-048, t-038. t-051 changes the crawler's capture format, so it ships only if mask verification gives identical results and the overlay specs hold on re-encoded fixture images; otherwise it goes to triage. Out: t-045, t-046, t-050.

Method: restore the audit's scripts from `audit.md:294-704` into `scripts/perf/`, check they reproduce the audit's rows, then re-baseline on the merged tree at 1x, 10x and a top set of exactly 5,000 states per member. The baseline story sets a disk budget for the two large sets and records every budget in the scorecard before any fix story starts.

| Item | Asserted in e2e (counts, bytes) | Reported, never asserted |
|---|---|---|
| States table (t-049) | HTML bytes and DOM nodes at 5,000 states stay within 10% of one page of rows (my proposed rule) | Server CPU per request; browser task, script and layout time |
| Task-level measure | Requests and bytes to sort across all states and reach state N | CPU for the same task, so pagination is not credited for moving cost |
| Graph (t-047) | Layout runs on a second visit with an unchanged `graphHash`: 0 | Script time, first and second visit |
| Read caches (t-048) | Bytes hashed per warm request with unchanged files: 0 | `process.cpuUsage()` per request |
| Screenshot route (t-038) | Graph parses per compare or flow-detail view: one per snapshot, not one per thumbnail | Bytes and requests per view |
| Polling | Polls per minute on `/progress` with an active job (budget from the baseline) | Main-thread task time per minute |
| Phone profile | none | The rows above at 390x844 with 4x CPU throttling, as a ratio |

Wall time is taken only as an interleaved A/B: baseline and candidate builds served side by side, at least 10 alternating pairs, median ratio and minimum reported. Both sides see the same load, so a loaded host does not void the pair.

### 3.7 The other passes

- **Design review.** Refresh `project-profile.yaml`, then `/hive:design-review --artifact-target implementation` with explicit paths. It writes the `ui-audit/latest.yaml` that the polish audit needs.
- **Accessibility.** axe at phone and tablet with WCAG 2.2 AA; reduced motion; forced colors with named assertions; keyboard assertions in states-table, flows, compare, overview, crawl-sets, engine-ab and measure; `error.tsx`; an axe test for the viewer and the guide. The contrast stage adds WCAG ratio and APCA for Ariadne's own pages once its port lands; how it is pointed at them is unverified, so it informs and does not gate. The accessibility tree is reviewed as Playwright aria-snapshot assertions, labelled in every report as a tree review, not a screen-reader pass.
- **Visual QA.** `/hive:visual-qa` reads code, so it is paired with the stored captures beside `v1-views/*.png`. The four known drifts are decided:

| Drift | Change | How |
|---|---|---|
| Loading skeletons | Brief, then code where it applies | Skeletons become conditional on a measured wait: an in-page static skeleton below the id check, so 404s stay 404s. `error.tsx` and image placeholders are code regardless |
| Snapshots outside a set on home | Brief | Document "Other snapshots" in view 1a, with the phone card rule |
| Missing Measure action | Code | Replace the CLI text on State detail and App overview with the existing button, labelled "Measure this snapshot" |
| Stale graph line | Brief | Brief line 778 contradicts its own line 767; the code follows 767 |

- **Polish.** "Nothing animates beyond the progress bar" stands. The brief gains one sentence: instant state changes (hover, pressed, selected) are not animation. The polish list is non-motion: hover and pressed states copied from Portunus, static edge hints on tables that scroll sideways, right-aligned tabular numbers, per-page titles, `scroll-margin` under sticky headers, static image placeholders, and one shared snapshot-tabs component in place of three.

### 3.8 The chart viewer and the guide client

| Interface | In this epic | Left alone |
|---|---|---|
| Chart viewer | axe test; phone-size targets; reduced-motion check on `cy.animate`; Pantheon token values through its ten custom properties; square corners; the "Score" ramp changed to follow brief rule (a) | The Dark toggle (it starts from the OS setting and sets the export theme); any rebuild; merging with the App graph page |
| Guide client | No transition under reduced motion; a real hit area on "Stop"; a visible focus style; card width clamped to the screen; a phone-size test | Its neutral look. It is a guest in another app |

Epic 1's source guards stay scoped to `ui/`. The viewer takes token values but is not put under those guards; the guide client's inline `cssText` is a written exception. New files this epic adds under `ui/` are added to the guards' file lists. The changes are described in the PR for whoever owns these two interfaces.

### 3.9 Order and loop

1. **Proof slice.** `ui-sandbox.sh start` (fail closed) and one hand-written scenario: `desktop-operator` scores the home view end to end with a prototype judge on the integration branch. It also checks that Portunus resolves a vision key without a prompt, records the current browser-suite duration, and re-pins `src/` citations. This is the first live SimMan run on Linux and the first cost figure; the judge design, the provider choice and the cost projection all rest on it.
2. **Instruments.** The rest of the sandbox script; the manifest; SimMan PRs 1 to 4; the phone and tablet projects with the "clean" checks, failures recorded against fix stories; the performance baseline; the design-review and visual-QA reports.
3. **Capture and calibrate.** SimMan PRs 5 to 7, the rubric file, the roster, the calibration set. The calibration story picks the judge and states the projected spend.
4. **Baseline grade**, then the **mobile addendum**, drawn against the captures.
5. **Fix round 1.** Mobile first, then accessibility, performance, drift and polish. The states table is paginated before its mobile fix.
6. **Re-grade.** Fresh samples; every cell reported.
7. **Fix round 2** (failed checks and open confirmed blocker and major findings), then the **final grade**, with baseline images re-judged in the same session.
8. **Stretch.** Ariadne's own values for its own UI.

Each fix round begins with an intake story that turns failing checks and confirmed findings into fix stories. Findings text is treated as data, not instructions. The loop stops after the final grade, or after the re-grade if every view meets the gate. Leftovers go to triage.

**Wall-clock estimates**, to be replaced by the proof slice and the first sweep:

| Unit | Estimate | Based on |
|---|---|---|
| Capture of one build | 20 to 30 minutes | About 270 images at SimMan's 1.7 s fixed wait per step plus navigation |
| One judging session | 30 minutes to 2 hours | About 1,600 calls at an assumed 5 to 15 s each, four to eight at a time; rate limits on the shared key are unknown |
| Mobile sweep | 5 to 10 minutes | About 27 view and page-state pairs at four sizes, axe in two schemes |
| Existing browser suite | 10 to 20 minutes (a guess; nothing is recorded) | 265 tests, one worker, install and build each run |
| Fix round 1 | 1 to 2 days | 15 to 20 fix stories, lanes limited by the suite |
| Fix round 2 | half a day to a day | Leftovers only |

### 3.10 Cost, keys and security

**Calls.** My arithmetic until the calibration story measures it: 18 views at about three images each is roughly 54 images per condition. Six conditions (two desktop personas, the dark sweep, phone, tablet, zoom) give about 320 image and persona pairs, so about 1,600 judge calls per session at five asks. Three sessions, with the baseline re-judged in the last, come to about 6,400 calls, plus about 500 for calibration. The applicability matrix will lower this.

**Spend.** Default ceiling USD 100 for the whole plan. The calibration story states the projected total; if it exceeds the ceiling, the loop reports the options (fewer scroll stops, fewer asks) and carries on with deterministic work, which needs no key. It stops and reports before exceeding the ceiling.

**Keys.** Resolved from Portunus at run time into the judging process only. If a key cannot be resolved, the judging session does not start and the loop reports.

**Security points.**

- The report allowlist and canary-key test (PR 3) close the known leak path.
- Text in a screenshot is untrusted input. It reaches the judge and, on vision steps, the click locator, and the e2e seed already includes a hostile fixture. Captures use native navigation; vision clicks happen only on fixtures inside the sandbox, never on real data.
- The provider's data terms for the key's tier are checked before any non-fixture image could leave the host. None is planned.
- Escalations recorded: `security:plan-audit` (pre-exec, moderate), `performance:audit` (post-exec, moderate), and `ui:major` (pre-exec, major), carried as the mobile addendum story because this Hive version has no specialist phase for it.

## 4. What Could Go Wrong

- **The grade misleads** (medium). It does not gate, the calibration set measures what it catches and what it invents, and the paired comparison is steadier than absolute scores. Residual: nothing shows the grade matches the owner's judgement unless the owner reads the scorecard.
- **Agent-confirmed findings are wrong** (medium). Labelled on the scorecard and open to the owner's overrule.
- **No unattended key** (medium). If Portunus prompts, judging cannot run unattended. The proof slice finds out first.
- **Spend passes the ceiling** (medium). About 6,900 calls under USD 100 needs under 1.5 cents a call; unknown until calibration.
- **Mobile fixes turn into redesigns** (medium). Six views get new phone layouts. The addendum bounds it.
- **Emulation hides real problems** (medium). Chromium only, so iOS focus zoom is checked as a computed size.
- **The suite grows too slow** (medium). Its duration is recorded first and the sweep gets a budget.
- **Gesture and lazy-load checks flake** (medium). They are time-based on a loaded host; hence polling and a stated distance.
- **A provider drops or rejects a setting** (medium). The architect recalls a Claude model rejecting non-default temperature and doubts `gemini-2.5-flash` is still served; neither is verified. PR 1 and the proof slice settle it.
- **A missed override serves real data** (low after fail-closed start).
- **SimMan PRs stall** (low). The pin means nothing waits on a merge.
- **Lossy WebP hurts the overlay** (low). t-051 is conditional.
- **Disk** (low). The top synthetic sets are large; the audit had 13 GB free.

## 5. Dependencies and Constraints

- **Base.** Commit `7567073` on `lane/merge-main`. Reaching `dev` matters only when this epic ships.
- **SimMan.** Admin on `firefly-events/simman`; Node 20.19 or later; `playwright ~1.64.1`, matching Ariadne and the `chromium-1248` build in `/pantheon/scratch/ms-playwright`.
- **Contrast stage.** Depends on the port on `lane/contrast-port`; not gating.
- **Portunus** for vision keys. No local model is possible on this host.
- **Host rule.** Everything under `/pantheon`; `TMPDIR=/pantheon/scratch/tmp`; commands through `scripts/env.sh`; no `npm link`, `npm i -g` or `npx simman`.
- **Loopback only.** `ui/lib/host-guard.ts:5` and the CSP stay as they are.
- **Epic 1's rules** hold in `ui/`: no inline styles, palette tokens only, the read-library import rule, the proxy guard, the configHash pin, axe-clean in light and dark.
- **Hive.** SimMan runs directly, not through `/hive:test` in `actual` mode. `cross-cutting-concerns.yaml` gains concerns for the sandbox rule, mobile checks and the guard file lists.
- **Evidence.** Scorecards are committed under `docs/` with image hashes. One screenshot per view per size at final is committed as the mobile design of record. Other images stay in `/pantheon` scratch until the owner signs the final scorecard. After clean-up, a triaged finding keeps its text, region, image hash, its view's committed final screenshot, and the manifest entry, seed and build SHA that regenerate the image.
- **Release.** `version_bump: minor`; `sidecar_retention: committed`.

## 6. Open Questions

Everything else is decided above. These six go to the owner. Work proceeds on each default and none blocks a story.

1. **Visual user.** Default: a persona that follows authored steps and whose stored screenshots are judged from its point of view; not an autonomous explorer.
2. **Who merges SimMan PRs to `main`.** Default: the PRs stay open in stacked order and Ariadne runs from the pinned integration branch.
3. **Mobile addendum.** Default: the six mobile fix stories start once the architect and the ui-designer agree it; the owner amends afterwards.
4. **Reach.** Default: the UI stays loopback-only; the mobile target is emulated phone and tablet plus narrow desktop windows.
5. **Brief drift.** Default: change the code for the Measure action; change the brief for skeletons, snapshots outside a set and the stale graph line.
6. **Spend ceiling.** Default: USD 100 for the whole plan; the loop stops and reports before exceeding it.

## 7. Verification Strategy

Each pass is itself verification, so this section says how we know a pass did its job. Deterministic checks run in the browser suite and must hold. Performance acceptance is on counts and bytes asserted in e2e, with CPU and interleaved wall time reported. The grade is compared only as a paired re-judging of stored images in one session. SimMan changes are covered by its unit tests on fakes plus one live smoke run each against the sandbox, because its CI has no browser and no key.

```
VERIFICATION PLAN:
  Tools: Playwright Test 1.64.1 (existing suite; new phone and tablet projects under e2e/mobile);
         @axe-core/playwright 4.14.0; node:test via tsx (source guards, argv pins); SimMan at the
         pinned SHA (capture, judge); scripts/perf (restored audit scripts, CDP CPU time,
         process.cpuUsage); Hive design-review, visual-qa, polish-audit; SimMan unit tests
  Platforms: headless Chromium on dragon at 1440x900, 1280x720, 1024x768 touch, 768x1024 touch,
             720 wide, 390x844 touch, 320 wide and 720x450@2; light and dark; sandbox instances
             on ports 3310 to 3399 with the stub CLI and fixture data
  Automated:
    - the eleven "clean" checks per the manifest, on the worst-case fixture
    - axe with WCAG 2.2 AA at all sizes; reduced motion; forced colors (named assertions)
    - keyboard assertions in seven specs; aria-snapshot tree assertions
    - count and byte budgets for t-038, t-047, t-048, t-049 and polling
    - sandbox guards: start refuses a non-stub binary or a home outside the instance; a run
      leaves the real ARIADNE_HOME untouched
    - SimMan: report allowlist with a canary key; strict-JSON judge fails to "unscored"
    - calibration set re-judged in every graded session
    - Epic 1 guards still hold, with new ui/ files added to their lists
  Agent review (a model, labelled as such):
    - ui-designer confirms findings no check can express; writes calibration expectations
    - architect and ui-designer agree the mobile addendum
  Owner (non-blocking):
    - reads the addendum page and the final scorecard; can overrule findings and defaults
  Not verifying:
    - real phones, iOS Safari and WebKit (loopback-only UI; Chromium only)
    - a real screen reader (none on this host; the tree review is labelled as such)
    - real crawl jobs from the UI (stub CLI; the stub's fixture measure is the one exception)
    - wall-time budgets (reported, never asserted)
    - crawler and queue performance (t-045, t-046, t-050); Epic 2 wireframe-only views
```

## 8. Scale Assessment

Large, and it stays one epic. It spans two repositories with seven stacked PRs in one of them, touches 18 views across three interfaces, gives six views new phone layouts, changes the read library and the screenshot route, adds a sandbox, a manifest and two Playwright projects, and runs a grading loop of three sessions. The SimMan track runs beside the epic and never gates, because of the pin.

I count 48 to 50 stories written up front: proof slice and first measurements (2), sandbox (2), manifest (1), SimMan PRs (7), rubric, roster and scenarios (2), calibration (1), capture, baseline and scorecard (2), phone and tablet projects and checks (2), mobile addendum (1), mobile fixes (7), accessibility (4), performance (6), design review, visual QA and polish (3 to 4), viewer and guide (2 to 3), Hive wiring (1), re-grade and final grade (2), fix-round intake (2), stretch (1). The count leaves out the fix stories each intake story produces. Their content exists only after the baseline and the re-grade, and they are bounded by the two-round cap, not by a number.

The order matters more than the count: proof before PRs, sandbox before any SimMan smoke run, capture before the addendum, the addendum before the six mobile fixes, pagination before the states table's mobile fix, design review before polish. That needs a structured outline and then the horizontal and vertical plans.

```
SCALE ASSESSMENT:
  Files affected: ~120 (SimMan engine, cli, tests, docs ~20; ui stylesheets ~20; ui pages and
                  components ~25; ui/e2e config, env, mobile specs, fixtures ~15; scenarios,
                  rubric, roster, manifest, pin ~10; scripts/ui-sandbox and scripts/perf ~12;
                  src/read and screenshot route ~4; src/viewer and src/guide-client ~6; brief
                  addendum, docs scorecards, Hive config and concerns ~8)
  Subsystems: SimMan (providers, judge, report, block rules); Ariadne UI app; read library;
              e2e harness and sandbox; manifest; performance scripts; chart viewer; guide
              client; design brief; Hive config
  Migration required: no
  Cross-team coordination: light (public SimMan PRs under our own admin; the viewer and guide
                           changes are described in the PR for their owners)
  Unknowns: 7 (unattended key resolution; live SimMan behaviour on Linux; cost per judged image;
            grade spread; depth of the phone layouts; provider settings; whether Ariadne can
            crawl its own UI)

  RECOMMENDATION: Needs structured outline (Large)
  RATIONALE: Two repositories, 48 to 50 stories before fix-round stories, a strict order from
             proof to final grade, and seven unknowns the first slice is built to resolve.
```

SCOPE_CLASS: single-epic

## 9. Grill record: where each finding was resolved

| Id | Resolution | Where |
|---|---|---|
| V1 | "pass" keeps one meaning; gate, result and contrast stage name the others | Words table |
| V2 | A view is a manifest entry: 15 + 2 + 1; each entry lists its own checks | Words table, 3.5 |
| V3 | Authored steps, judged from a persona's point of view; patience is prompt text | 3.1 |
| V4 | "Agent-confirmed" is labelled as a model; what is not model-on-model is listed | 3.2, 7 |
| V5 | No numeric line; fix round 2 takes failed checks and open confirmed findings | 3.2, 3.9 |
| H1 | Stories build on `7567073`; `dev` matters only for shipping | Header, 5 |
| H2 | Top data size is 5,000; the contrast stage is named and placed | 2, 3.6, 3.7 |
| H3 | Admin confirmed; the stall risk is low; unit tests, a smoke run and Hive review per PR | 2, 3.3, 4 |
| H4 | Rules for what a public PR may show; skip-judge is an opt-in flag in its own PR | 3.3 |
| H5 | One integration branch, a pinned SHA, hashes in every report; no key-press PR | 3.2, 3.3 |
| H6 | Applicability matrix; call count redone; first measured cost at calibration | 3.1, 3.10 |
| H7 | Wall-clock estimates given and marked as estimates | 3.9 |
| H8 | Five asks per stored image; seeded-defect calibration. Residual accepted below | 3.2 |
| H9 | Key check in the proof slice; retry, "unscored" and re-judge rules | 3.2, 3.9, 3.10 |
| H10 | Story state in Ariadne's `.pHive/`, code in SimMan, done defined; sandbox first | 3.3 |
| H11 | Real `ariadne chart` and `ariadne guide serve` on fixtures; looks, not goals | 3.4 |
| U1 | Condition 9 removed; the gate's two parts stated, with the model part labelled | 3.2, 3.5 |
| U2 | Done items 3 to 5 allow deferral; both end states are recorded | 1 |
| U3 | Six owner questions, each with a default; the rest decided | 6 |
| U4 | No approval is on the critical path | 3.5, 3.10, 6 |
| U5 | Done item 1 is the pinned branch with open PRs; judging stored images is the main path | 1, 3.2 |
| U6 | 48 to 50 stories up front; fix stories come from two intake stories | 3.9, 8 |
| U7 | Counts, bytes and CPU asserted; wall time only as interleaved A/B | 3.6 |
| U8 | Each threshold has a rule and a named story that sets and records it | 3.2, 3.5, 3.6 |
| U9 | What a triaged finding keeps after clean-up | 5 |
| C1 | Live state checked where it could be; the rest goes to the proof slice | Header, 3.9 |
| C2 | Guards stay scoped to `ui/`; new files join the lists. Residual accepted below | 3.8 |
| C3 | The constraint's purpose is met by stub-only writes on fixtures; stub measure disclosed | 3.4 |
| P1 | The grade advises; vision clicks only on fixtures, never in a crawl | 3.2, 3.10 |
| P2 | Accepted below | 3.2, 3.9 |
| P3 | A proof slice comes first and the order depends on it | 3.9 |

**Grill findings accepted as they stand**

- **H8 (residual).** Nothing in the plan proves the grade matches the owner's judgement. Accepted because the grade does not gate and the owner can overrule on the scorecard.
- **C2 (residual).** The team that owns the viewer and guide client is not named in any input. Accepted: the changes are narrow and described in the PR.
- **P2.** Ariadne scoring its own UI stays one stretch story, last in order, by the planner's decision. This departs from the profile's "should also be able to crawl and score its own UI", and whether it works stays unverified until that story.

## 10. TEAM REVIEW SUMMARY

- **Architect (verdict: flag).** Asked for capture to be separated from judging, with `simman judge` on stored images, five asks per image and a seeded-defect calibration set. Adopted in 3.2.
- **Architect.** A numeric line is not defensible as a gate. Adopted: checks plus confirmed findings gate, the grade advises (3.2).
- **Architect.** Pin one integration branch, stack the PRs, keep Ariadne material out of a public repository. Adopted in 3.3.
- **Architect.** The sandbox needs four verbs, a fail-closed start, per-instance roots and an allowlisted report with a canary test; screenshots are untrusted input. Adopted in 3.4 and 3.10.
- **Architect.** One manifest of views, and performance acceptance on counts, bytes and CPU with a task-level measure. Adopted in 3.5 and 3.6.
- **UI designer (verdict: approve with escalation).** Split the phone persona, add prior knowledge, add "hierarchy and density", and use behavioural anchors. Adopted in 3.1 and 3.2. Keyboard-only is dropped as a persona by the planner's decision, against the designer's wish to keep it on two criteria.
- **UI designer.** Wrote the phone pattern per view, the revised "clean" checks, the drift table, the non-motion polish list, and the viewer's inverted colour encoding. Adopted in 3.5, 3.7 and 3.8.
- **Escalations.** `security:plan-audit` and `performance:audit` (architect, moderate) and `ui:major` (ui-designer, major), the last carried as the mobile addendum story.
