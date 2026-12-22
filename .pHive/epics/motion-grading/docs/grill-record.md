# Grill Record — motion-grading

**Source draft:** `.pHive/epics/motion-grading/docs/design-discussion.md` (draft 1)
**CONTEXT.md substrate:** present
**inconsistency_risk_signals:** present (`docs/research-brief.md` section 7)
**round_number:** 1
**unresolved_count:** 38
**Generated:** 2026-12-19T17:02:44Z
**Resolved in:** design-discussion rev 2, section 9 (all 38 findings answered; single grill round per `loops.grill` default)

Checked against the worktree at `b7dc333` (= `origin/dev`), the prototype in
`/pantheon/scratch/ariadne/motion-passes/` (`tools/capture.mjs`, `tools/strips.py`, `tools/panel.mjs`,
`panel/*/panel.json`, `capture/p*-strips/digest.json`), and the epic files of `ariadne-calibration`,
`ariadne-distribution` and `ui-quality-passes`. "Draft L" means a line of the design discussion.

## Summary

- Vocabulary mismatches: 6 findings
- Hidden assumptions: 16 findings
- Unresolved tensions: 11 findings
- Convention violations: 3 findings
- Posture mismatches: 2 findings

## Vocabulary mismatches

- **V1** — The draft says "persona" is a taken word (Draft L60) and then uses it for the model panel anyway: "the 30-persona process" (L21), "Personas: `scenarios/motion/personas.yaml`, 30 personas in 6 cohorts" (L126), "flagged with 10 or more personas" (L136).
  - Draft location: lines 21, 60, 126, 136
  - Reference: research brief L96 ("Persona" means a SimMan judge persona, `scenarios/ui-quality/personas/*.yaml`); CONTEXT.md defines no persona term at all.
  - Question for planner: What name does a member of the motion panel get, so that "persona" keeps its SimMan meaning? Does CONTEXT.md need an entry for the panel term?

- **V2** — "`not-run`" (L117) is not a word of the findings contract. `FindingsFile` (Q1) has `facts: 'stored' | 'stored+live'` and `undecided: { check: { missing fact: count } }`. It has no per-check run status (`src/quality/findings.ts:40-42`; `docs/quality.md:152-165`).
  - Draft location: line 117 ("When it is absent the motion checks are `not-run`, not passed")
  - Reference: `src/quality/findings.ts:32-44`, `docs/quality.md` "The findings file (contract Q1)"
  - Question for planner: Is "not-run" a new field or status in Q1 (and so a contract change), or should it be said with the existing `undecided`/`facts` vocabulary, for example `undecided: { motion-slow: { motion.json: n } }` or a third `facts` value?

- **V3** — "new `CHECKS` ids under a `motion` group" (L98). `CHECKS` is one flat, closed tuple. The only split in it is a source comment ("Written only for a run with live facts"). No group concept exists in the code, Q1 or the viewer.
  - Draft location: line 98
  - Reference: `src/quality/rules.ts:83-90`
  - Question for planner: Is "group" only a naming prefix (`motion-*`), or a new field that readers (viewer-findings, triage Q4, the Quality tab) must learn? If it is a field, which contract carries it?

- **V4** — "contract Q-motion" and `kind: 'ariadne-motion'` (L117) depart from the numbered quality contracts (Q1 findings, Q2 quality-facts, Q3 judged, Q4 triage) and from the `ariadne-quality-*` kind pattern (`kind: "ariadne-quality-findings"`).
  - Draft location: line 117
  - Reference: `docs/quality.md:86, 145, 272, 294`; `docs/graph-schema.md:1008` (Q2)
  - Question for planner: Should the artifact be Q5 (or the next free number) with a kind that follows the existing pattern? Or is a separate naming family intended for beta artifacts, and if so, where is that written down?

- **V5** — The draft lists "Budget" as a taken word (L60), then names Ariadne's own UI limit "the UI motion budget guard" (L154). CONTEXT.md's Budget means crawl limits (`maxStates`…`hardMaxStates`).
  - Draft location: lines 60, 154 (also L123 "the motion guard")
  - Reference: `.pHive/CONTEXT.md` "Budget"; research brief L94
  - Question for planner: Should L154 say "motion guard" (as L123 does) so that "budget" keeps its single CONTEXT meaning?

- **V6** — The panel agreement threshold has two definitions. Success criterion 2 says "agree with the panel's **majority** flags" (L25). The calibration test says "flagged with **10 or more** personas" out of 29–30 (L136), which is a third of the panel, not a majority.
  - Draft location: lines 25, 136
  - Reference: same draft
  - Question for planner: Is the label "majority" (15 or more) or "10 or more"? Which one does the beta-exit rule (L171) use?

## Hidden assumptions

- **H1** — The draft assumes an `open` replay in a post-crawl `openProbePage` command can go "through `reach()` and … `liveRefusal()` and politeness like `perform()`" (L72, L144). In the code these are private methods of the `Crawler` class, tied to the live crawl's graph (`src/crawler.ts:3734`, `:4340`, `:4393`). They also write to it: `liveRefusal`'s `blocked()` calls `this.addEdge(...)` (`:3737-3742`), and `reach()` sets `st.entryUrl = null` (`:4376`). The read-only precedent the draft models itself on says: "the pass never clicks, types or selects, so nothing has to pass the crawler's risk checks again" (`src/contrast.ts:12-15`). The probe browser has no collector-based `findControl`, no risk re-check and no replay.
  - Draft location: lines 66, 72, 144
  - Why this matters: If open replays run inside the Crawler (like `probeResults`, `src/crawler.ts:3125`), a refusal can add edges and change `entryUrl` in the graph, which breaks "the crawl, its signatures, its screenshots and schema v2 are untouched" (L66). If they run in the probe browser, the guards the safety argument relies on are not there.
  - Question for planner: Which browser runs open replays: the crawl's, inside `Crawler` after the crawl, or the probe browser? If it is the probe browser, what re-implements or extracts `liveRefusal`, and how is it kept from writing to the graph?

- **H2** — L66 assumes every state can be reopened by its `entryUrl`. States reached by a click (open dialogs, menus, viewers) often have `entryUrl: null` (`src/model.ts:205-206`), and the contrast pass skips them for that reason (`src/contrast.ts:282`, "clicks are never replayed").
  - Draft location: line 66
  - Why this matters: load, hover and focus probes cannot run on the states where motion matters most (dialogs, menus, viewers) unless the replay question in H1 is settled first. Slice 2 (L205) is supposed to work before slice 5 adds replays.
  - Question for planner: What does slice 2 do with a state that has no entry URL (skip and count it, as contrast does?), and how large is that share on the fixture and on flayr signed-out?

- **H3** — L156 treats signed-in filmstrips as waiting on `security_carryover.screenshots` and `ui-per-launch-token`. The real blocker is earlier: `openProbePage` callers refuse any signed-in config (`signedInProbeRefusal`, `src/config.ts:1079-1082`; enforced in `src/contrast.ts:182-184`) because the probe browser "has no live Clerk guard and closes every WebSocket".
  - Draft location: lines 66, 156
  - Why this matters: The motion pass cannot run signed-in at all through the stated architecture, whatever the UI token says. The "flayr dev" allowance (L155) holds only for signed-out configs.
  - Question for planner: Is the beta signed-out only (said explicitly)? Or does signed-in motion need its own decision on the probe browser's auth limits?

- **H4** — "Every page or CDP call is `bounded()`" (L58, L160), guarded by `test/unbounded-calls.test.ts` (L193). The scanner checks only the static import closure of `SESSION_ROOTS` = `crawler.ts`, `crawl/queue.ts`, `crawl/crawl-set.ts`. It names the contrast pass as "outside … and not checked" (`test/unbounded-calls.ts:11-13, 82`). `contrast.ts` itself bounds nothing (e.g. the raw `waitForLoadState` at `:264`). `bounded()` is a private `Crawler` method (`src/crawler.ts:1932`).
  - Draft location: lines 58, 160, 193
  - Why this matters: A command "modelled on `ariadne contrast`" would sit outside the guard the draft cites, so "bounded everywhere" would go unenforced.
  - Question for planner: Does the motion module join `SESSION_ROOTS`, or is it reached from one (because `motion.enabled` runs it after the crawl)? Which bounding helper does it use outside `Crawler` (`boundedStep`/`withTimeout` in `src/crawl/browser-process.ts`)?

- **H5** — The draft assumes seeking is inert: "seeking replaces playing, so the `/v2/stuck/grind` hang cannot recur" (L96). That fixture loops only on `animationcancel`, which `animations: 'disabled'` triggers (`test/fixtures/pages/v2-stuck.ts:21-23, 41`). Setting `currentTime` across phase or iteration boundaries dispatches `animationstart`/`animationiteration`/`animationend`/`transitionend` to the page's listeners under the CSS Animations and Transitions Level 2 event model, even when the seek comes from an isolated world. And page code that waits for `transitionend` (focus after a dialog opens, unmount after a fade) never continues at `playbackRate 0` until a seek reaches the end.
  - Draft location: lines 77-81, 96
  - Why this matters: Page handlers run during measurement, so a seek can trigger side effects, grinding or DOM changes, and frames can show states a real user never sees. A test against the one fixture proves only the `animationcancel` case.
  - Question for planner: Which page events can seeking fire, and does the design need a fixture that grinds or mutates on `animationend`/`transitionend`? Is the `playbackRate` reset to 1 on detach, so that a later probe in the same page is not frozen?

- **H6** — "All of these are computed from declared timing and seeked geometry, never from wall-clock frames. Tests can therefore assert exact values" (L90) includes `layout_shift` (L86). `layout-shift` entries come from the rendering pipeline, one per rendered frame, so the score depends on how many frames are produced between seeks. It is not a function of the declared timing. Separately, `hadRecentInput` is set for shifts within 500 ms of discrete input (keydown, pointerdown/click). Pointer movement does not count as such input. So shifts during a hover are reported as not input-driven, while those after a Tab (`focus`) or a click (`open`) are, and CLS leaves them out.
  - Draft location: lines 86, 90, 108 ("layout-shift score is 0.1 or more … CLS guidance")
  - Why this matters: The 0.1 threshold is borrowed from a metric that leaves out input-driven shifts. Applied per probe, with input-driven shifts either counted or dropped, it means something different on each probe kind, and exact-value tests may be flaky.
  - Question for planner: Does `motion-layout` filter on `hadRecentInput`, and the same way for hover, focus and open? How is a per-probe shift score made reproducible under seeking? Can an isolated-world `PerformanceObserver` see the page's `layout-shift` entries at all?

- **H7** — "Wait for load-time effects to finish before triggering" (L36) conflicts with "never from wall-clock frames" (L90). The prototype waits a fixed 1500 ms (`tools/capture.mjs:31`). Infinite loops never finish. Finished animations with `fill: forwards` are still returned by `getAnimations()`, and `load` "take[s] all of them" (L78), so seeking would rewind entrance effects that have already ended.
  - Draft location: lines 36, 69, 78, 90
  - Why this matters: The `load` probe and every later probe's baseline depend on a settle rule the draft never states. The prototype's pass-1 garbled text decode (brief §4.9) was this exact defect.
  - Question for planner: What is the deterministic settle rule (finite animations settled, a playState filter, a bounded wait counted where)? Which `playState`s does `load` measure?

- **H8** — "keyboard focus via Tab order (no script focus)" (L71) assumes a control can be focused by Tab in a known, repeatable way. To reach control k, the probe must press Tab k times from the document start. Each press fires keydown/focus/blur on the controls in between: `:focus-within` menus open, roving tabindex rewrites the order, skip links appear, focus can enter iframes (the isolated world sees only the main frame, `src/crawl/quality-facts.ts:659-668`). The blur and focus transitions of those controls are frozen at rate 0 and stay in later frames. The per-state cap of 12 probes (L74) does not cap Tab presses.
  - Draft location: lines 71, 74
  - Why this matters: The focus order, the start state of each focus probe and its frames can depend on what earlier presses did. A control's position in the Tab order is not recorded in the snapshot.
  - Question for planner: How is a given control's focus probe reached deterministically (one Tab walk per state? from which starting focus?), what bounds the number of key presses, and what happens when Tab lands in an iframe or a focus trap?

- **H9** — The hover safety argument (L143) rests on "Mouseover prefetch or analytics are GETs. Our interceptor already aborts mutating requests (D3)". That covers mutating methods only. A GET with a side effect still goes out, and sub-resource requests are not checked against `excludeRoutes` (`src/crawl/probe-browser.ts:38`: "Sub-resources … are not origin-checked, as in a crawl"; route confinement applies to main-frame navigations). A hover-intent prefetch of an excluded route, for example a framework link prefetch of a sign-out GET handler, is not covered. The draft also does not say whether hover and focus skip risk-classified controls (D3's `risk`). The planned fixture (L186) tests only a POST, which the probe browser aborts by construction.
  - Draft location: lines 70-71, 143, 186
  - Why this matters: D3 classifies controls before they are pressed. Hover and focus are new actions that no classification covers. "When in doubt, block" (CONTEXT.md, Conventions) asks for an explicit rule.
  - Question for planner: Do hover and focus skip controls with `risk` set, or whose `href` matches `excludeRoutes`? Does the fixture lab need a hover-prefetch-of-an-excluded-route page and a side-effecting GET page, beside the POST one?

- **H10** — "How it measures (the prototype, hardened)" (L76) suggests the measures exist in the prototype. Several do not: `rotate_deg`, `iterations`/`infinite`, `animates_layout`, `layout_shift` and `frequency_class` are not computed in `strips.py`. Overshoot is measured on the Y axis only (`strips.py:43`). Scale is the bounding-box width ratio (`strips.py:38`), which rotation inflates. The prototype also needed a hand-picked `measure` selector for each click interaction (`capture.mjs:15-20`, e.g. `#lightbox .full`). The draft's `open` probe "take[s] all of them" (L78) with no rule for which element's travel is measured.
  - Draft location: lines 76-90
  - Why this matters: Without a selector rule, `travel_px` for an open probe has no defined subject, and `motion-far`'s 160 px open threshold depends on it.
  - Question for planner: For `open` and `load`, which element (or which aggregate over targets) is `travel_px` measured on? Which of the listed measures are new code, not ports, and so need their own fixtures?

- **H11** — `motion-wild` (L106) cites "tilt and bounce rejected 27–30/30". In the prototype, tilt and magnetic hover were `pointer` interactions: the pointer moved along a path and the result was photographed after wall-clock waits (`capture.mjs:12, 21, 56-63`). The draft's probe set has no pointer path. JS-driven tilt or magnetic effects (mousemove handlers writing `style.transform`) create no `Animation` objects, so seeking cannot see them.
  - Draft location: lines 40, 69-72, 106, 146
  - Why this matters: The motivating defect class for `motion-wild` may be one the beta cannot observe. It would then be reported as no finding rather than `not-measurable`.
  - Question for planner: Which tilt or magnetic implementations can `motion-wild` actually detect with a single hover position? Are pointer-driven effects in scope, or listed as not measurable?

- **H12** — `motion-autoplay` (L103) relies on "no pause control found" with no detection rule. Loading spinners and progress bars are infinite, start without user action, and often have no pause control. Ariadne's own UI has one, the `.job-bar .sweep`, which the UI motion guard explicitly allows (`test/ui-motion-guard.test.ts:3-4`). An infinite `total_ms` also exceeds "500 ms any" in `motion-slow` (L104).
  - Draft location: lines 103-104
  - Why this matters: A decisive major finding on every spinner, Ariadne's own included, is a false positive the calibration corpus never tests.
  - Question for planner: How is a "pause control" found deterministically? Are loading indicators exempt, and by what rule? Does an infinite animation also count against `motion-slow`?

- **H13** — `motion-reduced-motion` is "decisive, major" with no size floor: "Still travels, scales or rotates under `reduce`" (L102). It cites WCAG 2.3.3, which is level AAA, makes an exception for essential motion, and can be met by a site's own setting rather than `prefers-reduced-motion`.
  - Draft location: line 102
  - Why this matters: A 1 px lift under `reduce` would be a decisive major finding, stricter than the source it cites. The contrast pass already runs with `reducedMotion: 'reduce'` by default (`src/config.ts:597-604`), which tells us the house already assumes reduce-mode pages render.
  - Question for planner: Is there a size tolerance, an opacity-only exemption, or a lower severity? Should the evidence name AAA?

- **H14** — The cost estimate (L147) lists mitigations without numbers. Every `probe.goto` takes the polite pause, raised by Crawl-delay (`src/crawl/probe-browser.ts:297, 389`). `reducedMotion` is a context option of `openProbePage` (`:121, :505`), so the reduce re-run needs a second probe browser or `emulateMedia`. The draft does not say how hover or focus state is reset between probes on the same state (by reload, or by moving the pointer away, which starts the previous control's exit transition).
  - Draft location: lines 74, 79, 147
  - Why this matters: At 500 states × 12 probes × 2 motion modes, with one reload per probe and politeness of 3000 ms or more on third-party sites, the pass runs for many hours before any frame is taken. Exit transitions, which the request names ("snap where it should glide"), are not measured at all.
  - Question for planner: Is one page load per probe, per state or per mode? What is the projected wall time for the fixture, flayr signed-out and a 500-state set? Are exit (un-hover, close) transitions in scope?

- **H15** — `frequency_class` is said to be "a pure heuristic from the control's role, place and repetition" (L110). Its lists mix three axes: a control kind (rows, nav links, tabs), a destination (dialogs, viewers, menus) and a probe kind (`load` = once). The inputs that exist, `Control.groupId`, `landmark` and `navLandmark` (`src/model.ts:182-186`), are nullable, and in schema v2 null means "not collected" on older snapshots. No precedence is given: a row that opens a viewer, a tab inside nav, a nav button that opens a menu.
  - Draft location: lines 110-115
  - Why this matters: `motion-slow` thresholds (200 / 400 / 500 ms) depend on the class, so an ambiguous class gives a different finding for the same timing.
  - Question for planner: What is the precedence order, which axis wins for an `open` probe on a repeated control, and what class does a control get when `groupId`/`landmark` are null?

- **H16** — The calibration test (L135-L139) does not say what it runs the checks on. The corpus holds "digests, panel aggregates" (L135), which are the prototype's measures: hand-picked selectors, main-world evaluation, and pass 1's known misreads. The product's own `ariadne motion` would have to re-measure the same interactions. Several corpus interactions are kinds the product cannot reproduce: `press` (`ui-btn`, options b1/b4), `pointer` (c3, c5, s5) and the theme toggle (a click that probably creates no new state, so no edge for `open` to replay).
  - Draft location: lines 135-139
  - Why this matters: If the test reads the prototype's digests, it calibrates thresholds against numbers the product never produces. If it re-measures, part of the corpus cannot be re-measured.
  - Question for planner: Does the calibration test evaluate the rules on stored prototype digests or on product re-measurements? How are interactions outside the beta's probe set excluded, and is that exclusion recorded?

## Unresolved tensions

- **U1** — "Screenshots run with `animations: 'disabled'` and must not change" (L59) versus "Frames use the same capture path as state screenshots … `animations` stays enabled here" (L92-96). `captureState` hardcodes `animations: 'disabled'` (`src/crawl/screenshot.ts:438`), a clip anchored at the document origin `{ x: 0, y: 0 }` (`:441`), and the output path `screens/<stateId>.<fmt>` (`:396`, `:485`).
  - Draft location: lines 59, 92-96
  - Tension: The draft can reuse the capture path or leave it untouched, not both.
  - Question for planner: Is a separate frame-capture function that shares only the mask helpers acceptable, or does `captureState` gain options? If it gains options, what test shows state screenshots are byte-for-byte unchanged?

- **U2** — "a whole-pass time cap counted in `CrawlStats`" (L74, L147) versus "schema v2 [is] untouched" (L66, L159). `CrawlStats` is `graph.json`'s `stats` (`src/model.ts:475`; `docs/graph-schema.md:143`), and a new field there is a "founder decision" (`docs/graph-schema.md:20-24`). A standalone `ariadne motion` writing into `graph.json` also breaks the single-writer pattern of sibling artifacts. "a resumable checkpoint" (L147) does not say whose: the crawl's `checkpoint.json` is schema-bound, while contrast resumes from its own artifact.
  - Draft location: lines 66, 74, 147, 159
  - Tension: Time accounting in the snapshot versus a frozen snapshot.
  - Question for planner: Does the pass time go into `motion.json`'s pass stats instead? Does the resume state live in `motion.json`, as contrast's does?

- **U3** — "`LIVE_RULES_VERSION` bumped" (L98). Which version is written is decided by whether `quality-facts.json` is present, not `motion.json`: `live ? buildFindingsFile(..., LIVE_RULES_VERSION, 'stored+live') : buildFindingsFile(..., RULES_VERSION)` (`src/quality/cli.ts:99-101`; `docs/quality.md:163`). `RULES_VERSION` covers stored rules and `LIVE_RULES_VERSION` "any rule" (`src/quality/rules.ts:24-30`). Motion rules are neither stored-data nor live-facts rules.
  - Draft location: lines 98, 117
  - Tension: A run with `motion.json` but no quality facts (`quality.facts: false`) would write motion findings under an unchanged `RULES_VERSION` and `facts: 'stored'`.
  - Question for planner: Do motion checks get their own version counter (with a reader rule), bump both counters, or add a `facts` value such as `stored+motion`? How does a reader tell whether a findings file had motion data?

- **U4** — Thresholds "pinned in `scenarios/ui-quality/thresholds.yaml` (`motion:` block)" (L98), versus "A target config can override them within limits" (L148), versus "Thresholds move only through that test" (L139). That file is contract C9 for Ariadne's own sandbox UI. Its strict reader rejects any unknown key, and any change other than an optional key bumps `schema` (`scripts/ui-quality/thresholds.ts:6-7, 40, 76-77`). `ariadne check`'s thresholds are named constants in `src/quality/rules.ts` (`:32-75`), pinned to C9 by tests (`test/quality-findings.test.ts:301`). Rules are pure functions over the run folder with no crawl config (`src/quality/cli.ts`).
  - Draft location: lines 98, 139, 148
  - Tension: Three homes for the same numbers (a sandbox YAML, rule constants and a target config), with two different rules for how they may change.
  - Question for planner: Where do motion thresholds live (rule constants plus a docs table, a new file, C9 at a schema bump)? Is per-target override in or out of the beta? If it is in, how does `ariadne check` get the config, and is the override recorded in `findings.json` so the result is reproducible?

- **U5** — The beta is "labelled beta everywhere it shows" (L21), but its findings go into `findings.json` (Q1), which has no beta marker (`src/quality/findings.ts:32-44`). Triage (Q4) and the vision judge read Q1. The `ui-quality-passes` gate is "no open confirmed blocker or major finding" (`.pHive/epics/ui-quality-passes/epic.yaml`, description). Two motion checks are "decisive, major" (L102-103).
  - Draft location: lines 21, 98, 102-103, 117
  - Tension: An opt-in beta whose decisive-major findings move non-beta gates and triage once `motion.json` exists.
  - Question for planner: Do motion findings carry a marker in Q1, live in a separate findings file, or stay out of triage and gates while in beta?

- **U6** — Four checks are "judge-confirms" (L104-107). In this codebase that class means "code suspects; the triage step sends the state to the judge" (`src/quality/rules.ts:9-10`). The judge grades still images, and state screenshots are taken with animations disabled. The motion panel is the only thing that sees filmstrips, and it "never changes a finding" (L133).
  - Draft location: lines 104-107, 133
  - Tension: The class promises a confirmation step that has no input able to confirm motion.
  - Question for planner: Who confirms a judge-confirms motion finding? Does the panel become the confirmer for these checks, do they become `decisive`, or is a new class needed?

- **U7** — The calibration gate (L136-L137) cannot pass on its own corpus with the draft's thresholds. `ui-row` measured `total_ms: 220` in passes 1, 2 and 3 (`capture/p1|p2|p3-strips/digest.json`). The panel gave it mean 7.55 with no flags in p1, 5 "too slow" in p2, and 13 "too slow" (mean 7.27) in p3 (`panel/p*/panel.json`). As a list row it is `frequent`, and 220 > 200 ms (L104). Rule 2 ("no check fires where the panel scored 7.5 or higher with no flags") then fails on p1, while rule 1 requires the check to fire on p3, on the same input. `site-link` is the same (240 ms p1 at 8.14, clean; 220 ms p3 at 8.10, clean) if it is classed frequent. `site-theme` at 420 ms drew no "too slow" flag in p2 but 13 in p3.
  - Draft location: lines 104, 136-137
  - Tension: The labels differ while the measures do not, so no deterministic threshold satisfies both rules.
  - Question for planner: Is the test allowed a tolerance (agreement rate, not "every"/"no")? Are the labels pooled across passes, or is pass 1 left out? What happens when the panel contradicts itself on identical measures?

- **U8** — Many of the panel's 10-or-more flags are "too subtle" (p1 `ui-tab` 29, `site-doc-card` 12; p2 `site-theme` 10, `ui-tab` 14; p3 `site-theme` 11; options b2 30, s1 30, b5 11), and none of the seven checks matches "too subtle". Two panel lessons the draft lists, "Pale hover marks under 3:1" and "No-op clicks" (L41-42), also have no check.
  - Draft location: lines 37-42, 100-108, 136
  - Tension: Rule 1 ("every interaction … trips the matching check") either fails on these or quietly skips them.
  - Question for planner: What is the mapping from panel flag (`too_much`/`too_slow`/`too_subtle`) to check, and are unmapped flags reported as gaps in `docs/motion/calibration.md` rather than skipped?

- **U9** — The panel saw the measured numbers alongside the frames ("filmstrips + measured numbers", `tools/panel.mjs:1, 17`), and the draft keeps that design (L127). Pass 1's "20 say too slow" on `site-door` came after the prototype reported a wrong 610 ms (lesson 2 in the brief; the quotes cite "Measured 610 ms versus the 160 ms spec"). The corpus is 12 interactions repeated across 3 passes. Only about 6 positive "too slow"/"too much" labels exist there for `motion-slow` and `motion-far`.
  - Draft location: lines 25, 127, 135-139
  - Tension: The deterministic check is checked against a panel that was partly echoing the deterministic measure, on too few positives to separate threshold choice from noise.
  - Question for planner: Should the calibration panel see frames without numbers (or numbers without stated specs)? Should pass-1 labels made on known-wrong measures be left out? What minimum labelled set makes "thresholds move only through that test" safe against overfitting?

- **U10** — Press is left out because "handlers can act on mousedown, and D3 is fail-closed" (L74). `open` replays a click, which is mousedown + mouseup + click, of an edge the crawl already pressed once. It does so again at least twice per edge (normal and `reduce`, L80), and toggles and counters are not idempotent.
  - Draft location: lines 72, 74, 80, 144
  - Tension: The reason for excluding press also applies to open replays. The only difference is that the edge was pressed once before.
  - Question for planner: What makes a recorded edge safe to press again N more times? Are toggles (no state change, or a state that flips back) excluded from `open`?

- **U11** — The slice order (L204-L209) puts the seven checks, `motion-slow` included, in slice 3, but `frequency_class` arrives in slice 5. "each leaving the product working" (L203) needs `motion-slow` to run without the classes it depends on.
  - Draft location: lines 104, 110, 206, 208
  - Tension: Check thresholds depend on a later slice's heuristic.
  - Question for planner: Does slice 3 ship `motion-slow` with the "500 ms any" rule only, or does `frequency_class` move to slice 2 or 3?

## Convention violations

- **C1** — "`motion: { enabled: false, … }`, left out of `configHash` at its defaults" (L66) departs from the rule for post-crawl readers. `measure`, `contrast`, `guide` and `diff` are "left out entirely … they say how a finished snapshot is read, not what is crawled" (`src/config.ts:1114-1115, 1122`). Hashing `motion.enabled: true` would set off `ariadne diff`'s "different crawl configs" caveat (`src/diff.ts:225`) and the crawl-set "config changed" warning (`src/crawl/crawl-set.ts:338`), though the graph is the same.
  - Draft location: line 66
  - Convention: `src/config.ts` `configHash` doc comment; research brief L57
  - Question for planner: Is `motion` left out entirely, like `contrast`? Or is there a stated reason the motion settings change what is crawled?

- **C2** — The panel's spend: "Each call reserves and settles in the spend ledger" (L129), and "at most $5 per run, inside the shared $100 ceiling" (L170). The ledger is "the spend ledger of plan ui-quality-passes" (contract C14). It reserves once per session, then settles (`scripts/ui-quality/ledger.ts:1-2, 21-24`), and each line carries `story` and `kind (smoke | calibration | judge)`. The $100 ceiling (`scenarios/ui-quality/spend-limits.json`) is the plan budget, with flayr to be judged "once, last" (owner memo "Costly runs once, after cleanup"). The prototype's options round cost $2.31 for 30 calls, $0.077 per call, above `max_cost_per_call_usd: 0.06`, which prices estimated settled lines.
  - Draft location: lines 49, 129, 170
  - Convention: `scripts/ui-quality/ledger.ts` header; `scenarios/ui-quality/spend-limits.json`; owner memo on costly runs
  - Question for planner: Does the motion panel get its own `kind`/`story` values (a C14 change), its own ceiling, or a carve-out the owner approves from the shared $100? Is the reservation per session, as the ledger defines it? How is the per-call cap squared with a filmstrip prompt that costs more than $0.06?

- **C3** — The dependency claims (L154-L157) do not match the other epics' state. `check-live-rules` and `code-calibration` are already merged into `dev` (`9597715`, `194d503`; `LIVE_RULES_VERSION` exists at `src/quality/rules.ts:30`), even though their story YAMLs still say `status: pending` (`.pHive/epics/ui-quality-passes/stories/check-live-rules.yaml:4`, `code-calibration.yaml:4`). `security_carryover.screenshots` is a gate **G3** item, not G2 (`.pHive/epics/ariadne-calibration/epic.yaml:28`). `ui-per-launch-token` exists but "may land in Epic 2 instead" (`.pHive/epics/ariadne-distribution/epic.yaml:22`). `g2-security-plan-audit` exists (`ariadne-calibration/epic.yaml:48`), and `a11y-motion-forced-colors` is pending behind `mobile-foundation` (`ui-quality-passes/epic.yaml:132`).
  - Draft location: lines 155-157
  - Convention: depends_on must name live, open story ids (Hive epic format)
  - Question for planner: Should "coordinate with `check-live-rules` and `code-calibration`" become "build on the merged `ariadne check` live rules"? Which gate (G2 or G3) do signed-in filmstrips wait on, and does the stale `pending` status need fixing in the ui-quality-passes epic?

## Posture mismatches

- **P1** — Open question 3 (L169) rejects SimMan because "SimMan runs flows rather than grading filmstrips", and proposes a new `scripts/motion-panel/` on the judge-session pattern. The `ui-quality-passes` plan built SimMan's judge role for exactly this job: `simman-pr5-judge-stored-image` is "score a stored image against a rubric as a persona", followed by `simman-pr7-personas` ("personas at run time") (`ui-quality-passes/epic.yaml:95, 139`).
  - Draft location: lines 125-131, 169
  - Posture reference: `ui-quality-passes` epic (SimMan as the vision-judge tool); research brief L49 ("judges are dev tooling")
  - Question for planner: Is a second persona-grading runner justified over a SimMan rubric for filmstrip images, given the hardening (read-only, evidence, key handling) already put into SimMan? If it is, what is that justification?

- **P2** — Success criterion 2 (L25) and the calibration gate (L135-L139) make the model panel's flags the ground truth that the deterministic checks must agree with, and the only way thresholds may move. The stated posture is "deterministic first, model last", and the judge "only advises" (L49; brief L57). The draft itself calls the panel "optional, advisory" and "never part of CI" (L21).
  - Draft location: lines 21, 25, 133, 135-139
  - Posture reference: research brief §3 "Deterministic first, model last"; D1 (an LLM never drives the map); the owner's "learn the process and then build that into a feature" (L5)
  - Question for planner: Is the panel advisory, or is it the authority on thresholds? If it is the authority, should that be written into D22 as a deliberate departure, with the owner's sign-off?

## Notes

- D22 is the next free decision number (`docs/decisions.md` ends at D21; no other epic claims D22). No finding.
- The read-API path the draft names (`src/read/*` → `createReadApi` / `ui/lib/read.ts`, contract C11) exists. The screenshot route's hardening (`isSnapshotId`/`isStateId`, `openIn`, plain 404) is as described (`ui/app/api/screenshot/[snapshot]/[state]/route.ts`). The frame route needs id grammars for `probe` and `frame`, and confinement of frame paths read from `motion.json`, which the draft implies but does not spell out.
- `evaluateInIsolatedWorld` works on the main frame only (`src/crawl/quality-facts.ts:665-668`). Motion inside iframes is outside the beta unless this changes.
- `CDP Animation.setPlaybackRate(0)` stops the document timeline, which page scripts can observe (`document.timeline.currentTime` stands still). "Page JS never sees it" (brief L39) holds for the isolated world's globals, not for this effect.

## Out of scope (this pass)

Grill does NOT propose solutions, score quality, gate work, or prioritize findings. Each finding ends with a question for the planner; the planner's job is to revise the draft (or document accepted deviations) before stories are written.
