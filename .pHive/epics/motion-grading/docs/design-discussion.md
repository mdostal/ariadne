# Design Discussion: motion-grading (rev 4: rev 3 plus the dostal-tools intake of 2026-12-28, §3.12)

Inputs:
- the research brief (`docs/research-brief.md`);
- the grill record (`docs/grill-record.md`, round 1, 38 findings, each answered in §9);
- the owner's request of 2026-12-19: "a backlog with a deep plan cycle for some epics around how we also grade motion and interaction so that it's not too excessive or too fast or too wild… that'll be kind of a beta feature in ariadne… then we can do that with the 30 agents as well so that we can learn the process and then build that into a feature";
- the three graded motion passes on `feat/motion-passes`;
- the owner's judgement of the five option sets and request of 2026-12-19 (rev 3, sections 3.10 and 3.11): "we will OFFER these motion options… WITH ariadne with judgement and things built in to run those tools, but even the founder chose exact opposite the AI judges, so this is a solid case of why human engagement does matter and there can be preference", and "do this entire offering with full options… FOR sites when they ask to run a motion improvement — it should default to 10 options per thing but they can choose and default etc across".

Target: backlog.

## 1. What Are We Doing?

Ariadne maps and grades a target app's screens, but it is blind to motion. A screen can pass every check and still:
- make a person wait 600 ms for every row hover;
- fling a picture 800 px;
- snap where it should glide;
- keep moving under reduced motion;
- loop with no pause;
- give no sign at all that a control is live.

This epic teaches Ariadne to measure the motion it can safely provoke or already sees, to flag motion that is too slow, too far, too wild, missing a reduced-motion fallback, moving layout, or absent where feedback is due, and to show the evidence as filmstrips in the review UI.

It is a **beta**:
- off by default;
- labelled beta wherever it shows;
- outside the complexity score;
- outside `ariadne check`'s findings, triage and quality gates;
- deterministic.

The **motion panel**, the 30-judge process the owner wants to learn, is an optional, costed, advisory layer. It reports alongside the checks and never sets them.

**People choose; the panel advises** (rev 3). Taste differs by person, product and audience: the owner agreed with the panel on two of five option sets and chose against it on three. A person's pick is the decision, recorded as a named preference beside the panel's view (3.10). For a site that asks for motion improvement, Ariadne offers option sets per element kind, ten by default, from a public catalogue, and writes a patch from the picks (3.11).

Success:
1. On the fixture motion lab, every planted defect is found, nothing good is flagged, and no probe makes a request the lab forbids.
2. Re-measuring Ariadne's own site and review UI at the three pass commits gives the measures the passes recorded (after the prototype's known misreads are fixed). The calibration report shows where checks and the panel agree and disagree.
3. A person opens a state in the UI and sees what moved, how much, and why it was flagged.

## 2. What I Found

The prototype in `/pantheon/scratch/ariadne/motion-passes/tools/` shows multi-frame observation works:
1. CDP `Animation.setPlaybackRate(0)`;
2. trigger;
3. seek `document.getAnimations()`;
4. 30 samples and 6 frames;
5. a `reduce` re-run.

The three passes fixed how to measure: relative to rest, scoped to the target, by centre, with snaps as a defect class.

The panel showed what people object to:
- slowness weighted by frequency;
- flights over about 125 px;
- tilt and bounce in a tool;
- faint feedback;
- no-op clicks.

It also showed its limits. It contradicted itself on identical measures (the 220 ms row: clean in pass 1, 13 "too slow" in pass 3). It echoed the numbers it was shown. It asked for features it could not see.

Ariadne has the slots:
- a post-crawl revisit with its own artifact (`ariadne contrast` on `openProbePage`);
- an isolated, always-detached CDP session (`evaluateInIsolatedWorld`);
- a hardened screenshot route and read layer;
- SimMan's stored-image judge (`simman-pr5-judge-stored-image`, `simman-pr7-personas`) for grading images as a persona.

The limits:
- **The probe browser never clicks** and refuses signed-in configs (`signedInProbeRefusal`, `src/config.ts:1165-1168` after motion-d22-contracts; 1079-1082 on dev 0856b3c).
- **`reach`, `perform` and `liveRefusal` are private** to the crawler and change the graph.
- **The snapshot contract is frozen.** Schema v2 and `CrawlStats` are part of it.
- **Seeking fires the page's own end events.**
- **`layout-shift` is per rendered frame**, not exact.

## 3. My Proposed Approach

**Decision D22: motion grading (beta).**

### 3.1 Two sources, no new presses

**A. The motion pass** (`ariadne motion <run-dir | set>`) is a post-crawl revisit modelled on `ariadne contrast`.
- **Scope:** signed-out configs only, as `openProbePage` requires. States with an `entryUrl` only; the rest are listed as `not-reachable`.
- **Probes:** `load`, `hover` and `focus`. No clicks.

**B. Crawl observation** (`motion.observeCrawl`) runs inside `Crawler.perform()`. For presses the crawler makes anyway, it records what started animating: declared timing, properties and keyframe extents, from `Animation.animationStarted` and the effects' `getTiming()`/`getKeyframes()` read in an isolated world.
- No playback-rate change, no frames, no new action.
- It works signed-in, because it adds nothing the crawl does not already do.

The crawler writes it to its own sibling artifact. Open, close and click transitions therefore come from real crawl presses, never from replays (grill H1, H2, U10).

**Config.** `motion: { enabled: false, observeCrawl: false, maxProbesPerState: 12, maxStates: 200, settleCapMs: 3000 }`. It is left out of `configHash` entirely, like `contrast`, because it describes how a snapshot is read or observed, not what is crawled (C1). The section is the beta switch.

### 3.2 Probe safety (H9, H5)

- Probes target only visible controls with `risk === null` whose href is not under `excludeRoutes`.
- The probe interceptor is stricter than the crawl's. Besides non-GET/HEAD/OPTIONS, it aborts:
  - document, fetch and XHR GETs to `excludeRoutes`;
  - GETs to URLs the safety classifier rates risky or outbound.

  Images, styles and fonts pass.
- The page's end events (`transitionend`, `animationend`) may fire, as they do for a real pointer. Their requests meet the same interceptor.
- The fixture lab has:
  - a hover that prefetches an excluded route;
  - a hover that POSTs;
  - a `transitionend` handler that fetches a risky URL.

  A test asserts each request was blocked and the page unchanged.

### 3.3 Settling and measuring (H7, H8, H6, H11, H14)

**Settle (deterministic, bounded).** After load:
- wait until every finite animation's `playState` is `finished`, bounded by `settleCapMs`;
- record the wait in `motion.json` pass stats, never `CrawlStats` (U2);
- `load` measures the animations still `running` at settle (loops, late entrances) and lists finished ones by declared timing only, never rewinding them.

**Per state:**
- one page load per mode: normal, then `reduce` via `page.emulateMedia` and one reload;
- probes run in sequence on the loaded page.

**Per probe:**
1. Open a CDP session and call `Animation.enable` and `setPlaybackRate(0)`.
2. **Enter.**
   - Hover: pointer to the control's centre.
   - Focus: one Tab press on `body` sets keyboard modality, then CDP `DOM.focus` on the node. A fixture asserts `:focus-visible` matches; otherwise the probe is `not-measurable`.
3. Collect the target's own animations (target or descendant).
4. Seek 0 … `total−1 ms` (30 samples); take 6 frames.
5. **Exit.** Move the pointer to a neutral point (or blur), collect and seek the exit animations the same way.
6. Restore `playbackRate 1` and wait out the exit, bounded.
7. Detach.

A second hover point (80 %, 30 %) detects pointer-tracking transforms (tilt, magnetic): the end transform differs between the two points.

**Measures:**
- carried from the prototype: `total_ms`, properties, easings, `travel_px` (centre, from rest), `snap_px`, `overshoot_px`, `scale_range` (rest-relative), `opacity_range`;
- new in the product (H10):
  - `iterations`/`infinite`;
  - `rotate_deg`/`skew`/`3d`;
  - `pointer_tracking`;
  - `animates_layout`: a keyframe or transition property among width, height, top, left, right, bottom, margin*, padding*, inset*;
  - `neighbour_shift_px`: the largest non-transform box change of any other visible element between rest and the settled end state, a deterministic stand-in for layout shift;
  - `feedback`: whether enter changed anything visible on the target: any animation, or a computed change of colour, background, border, outline, box-shadow, text-decoration or opacity;
  - reduced-motion numbers.

No measure uses wall-clock frames. Tests assert exact values on lab pages with declared timing.

**Frames.** A new function in `src/crawl/screenshot.ts` shares the mask resolution and the private writer with state screenshots: `ALWAYS_MASK`, fail closed, 0600 under `confine()`, an element clip plus padding. It does **not** pass `animations: 'disabled'`. The state screenshot path is unchanged; its tests are the guard (U1).

**Cost** (H14). A state costs 2 polite page loads plus about 0.9 s per probe with motion. Frames are taken only for probes that moved.

| Case | Estimate |
|---|---|
| Lab, about 20 states | Under 2 min |
| flayr signed-out set, about 150 states, 3 s politeness | About 45 min |
| A 500-state set | Capped by `maxStates` (200, one state per route first) at about 1.2 h |

Resume reads `motion.json`, as contrast does.

### 3.4 Frequency class (H15, U11)

Precedence, first match wins. It arrives with the measures in slice 2.

| # | Condition | Class |
|---|---|---|
| 1 | Probe `load` | once |
| 2 | Role row, listitem, gridcell, tab, option or menuitem | frequent |
| 3 | Control inside a nav landmark (`navLandmark`) | frequent |
| 4 | Three or more visible siblings with the same `groupId` and role | frequent |
| 5 | `aria-haspopup`, or an edge from it that opens a dialog | occasional |
| 6 | Anything else, including null `groupId`/`landmark` (older snapshots) | occasional |

### 3.5 Checks (U3–U6, H12, H13, U8)

Motion findings live in `motion.json`'s own `findings[]`:
- **versioning:** `MOTION_RULES_VERSION` (semver), with thresholds in `scenarios/motion/thresholds.yaml` behind their own strict reader;
- **classes:** `decisive` (rule-determined) and `advisory` (shown, needs a person). No judge class;
- **while in beta:** nothing goes to `findings.json`, triage or any gate. A beta-exit story moves the checks into `ariadne check`.

| Check | Class / severity | Default |
|---|---|---|
| `motion-reduced-motion` | decisive. Major for `load` and loops; minor for hover and focus | Under `reduce`, travel over 1 px, scale outside 0.99–1.01, or any rotate. Opacity-only is exempt. The evidence names WCAG 2.3.3 (AAA) and the site-setting alternative |
| `motion-autoplay` | decisive, major | Motion running over 5 s or infinitely at settle, no user action. Exempt: role `progressbar` or `status`, `aria-busy=true`, or a box of 48×48 px or less. A pause control is a button or switch in the same landmark named /pause\|stop/i, or one with `aria-pressed`, and its presence downgrades to info. WCAG 2.2.2 (A) |
| `motion-slow` | advisory, minor | Over 200 ms frequent, 400 ms occasional, 500 ms once. Infinite is excluded (autoplay owns it) |
| `motion-far` | advisory, minor | Hover or focus travel over 8 px |
| `motion-wild` | advisory, minor | Rotate, skew or 3D on hover or focus; `pointer_tracking`; overshoot over 4 px; hover scale outside 0.9–1.1 |
| `motion-snap` | advisory, info | Transform or opacity jumps with no transition (`snap_px` over 0.5) while other properties of the same control transition |
| `motion-layout` | decisive, minor | `animates_layout`, or `neighbour_shift_px` over 4 |
| `motion-no-feedback` | advisory, minor | A frequent or occasional control whose hover **and** focus produce no visible change |
| `motion-flight` (crawl observation) | advisory, minor | An opening element's declared translate over 160 px, or scale under 0.5 |

Known gaps, listed in the docs:
- faint feedback under 3:1;
- no-op clicks;
- rAF or canvas motion, reported `not-measurable`.

### 3.6 Artifacts

| File | Contract | Writer | Holds |
|---|---|---|---|
| `motion.json` | Q5 (`kind: 'ariadne-quality-motion'`, `schema: 1`) | `ariadne motion` | Probes, measures, frame paths, findings, pass stats |
| `motion-edges.json` | Q6 (`kind: 'ariadne-quality-motion-edges'`, `schema: 1`) | The crawler, only when observing | One record per pressed edge |

Both are written atomically and documented in `docs/graph-schema.md` §Sibling artifacts. Readers refuse an unknown schema or kind. An absent file reads as "motion not measured" in the UI.

### 3.7 The UI (beta)

Data flows from `src/read/motion.ts` through `ReadApi` to `ui/lib/read.ts`. Frames are served by `ui/app/api/motion-frame/[snapshot]/[state]/[probe]/[frame]/route.ts`, with the screenshot route's hardening.

- **State detail:** a "Motion (beta)" panel with each probe's filmstrip as a still row of frames, its numbers, findings and advisory notes.
- **Set Quality tab:** a "Motion (beta)" section listing findings by check.
- **Edge records:** shown on the state's outgoing edges.

The filmstrip never animates. It fits the UI motion guard on its base.

### 3.8 The motion panel (advisory, bring your own key; P1, C2, U9)

Owner decision 2026-12-19: the panel sits separate from the motion pass and runs on the user's own API key. Users can bring their own judges or their own panel and work out their own pieces.

- **Separate:** `ariadne motion panel`, opt-in, run on stored frames after the pass. Never part of the pass, `npm test` or CI.
- **Key:** the user's own, from the variable named by `motion.panel.keyEnv` (default `ANTHROPIC_API_KEY`) or a key file. It is held only in the child process env and never logged. Ariadne ships no key and spends nothing of its own; Ariadne's own runs put the Portunus key into the same variable.
- **Runner:** the built-in runner, SimMan's stored-image judge with run-time personas (the tool ui-quality-passes hardened for this job). Or `motion.panel.command`: the user's own program, which gets the frames and context as JSON on stdin and must write `motion-panel.json` in the published schema.
- **Judges:** 30 default judges in 6 cohorts, in `scenarios/motion/judges.yaml`. `motion.panel.judges` points at the user's own file instead, checked by the same strict reader.
- **First story, read-only:** checks that SimMan can take a filmstrip image (or a set of frames) with a cached shared prefix. If it can't, the change goes in as a SimMan PR, not a second runner.
- **Prompt rules:**
  - the judges see frames and the probe's context, **not** the measured numbers;
  - the prompt names the conditions not shown (touch, dark, reduced motion).
- **Output:** `motion-panel.json`, advisory, shown beside the findings and never changing one.
- **Spend:** the user's.
  - `motion.panel.maxUsd` is required to run; there is no default.
  - A per-call cap is set from the prototype's measured cost ($0.08 per filmstrip call) plus margin.
  - The ledger module keeps its own file, under kind `motion-panel`, reserved per session.
  - The prototype's cost was about $1.6 per 12 interactions × 30 judges.
- **Without a key or a limit:** it skips or refuses with a reason naming what is missing.

### 3.9 Calibration (P2, U7, U9, H16)

The calibration report (`docs/motion/calibration.md`) informs; it is not a gate. The panel is advisory. Thresholds are set by D22 and changed only by an owner decision recorded there, with the report as evidence.

The corpus is **re-measured by the product**: `ariadne motion` over Ariadne's own site and review UI at the pass commits `36c5157`, `3baff2c`, `78b514b` and `a87c061`, in a sandbox.
- Interactions the beta cannot reproduce are listed as excluded: press, pointer paths, and the theme toggle (a click with no new state).
- Panel labels come from a **fresh numbers-free panel** run on those captures. Pass 1's labels, made on known-wrong measures, are left out.

The report shows per check:
- agreement rate, precision and recall against the panel's majority flags (`too_slow` → slow; `too_much` → far, wild, flight; `too_subtle` → no-feedback);
- unmapped flags as gaps;
- identical measures labelled differently, as panel noise.

### 3.10 People choose; the panel advises (rev 3, owner decision 2026-12-19)

The evidence. The owner rated the 25 options of the five sets and picked one per set:

| Set | Owner's pick | Panel on that pick | Panel's pick |
|---|---|---|---|
| Cards | Thread edge | 8.07, 23 picks | Same |
| Thumbnails | Lift and label, plus the scroll peek on long ones | Lift 8.4, 30 picks; peek 3.47, all 30 "too slow" | Lift and label alone |
| Buttons | Bounce (solid), fill sweep with a light press (outline) | Bounce 3.13, all 30 "too much"; sweep 4.83 | Thread underline (7.13) |
| Viewer | Spring zoom | 3.63, all 30 "too much" and "too slow" | Plain zoom (8.03) |
| Into the docs | Title morph, with the thread line as a loader | 6.37, 3 picks | Thread line alone (7.9) |

Two of five agree. The picks are built (`feat/motion-passes` pass 4, dostal-tools `7162ca9`).

What changes:
- **Preferences.** `scenarios/motion/preferences.yaml` per target, with a strict reader. Each entry names what it matches (a probe selector pattern or a catalogue option), the checks it allows, who picked it, when, the panel's view and the reason.
- **Checks.** A finding that a preference names, of a check it allows, is reported with class `preference` ("Owner's pick"). It is shown but not counted with the decisive findings.
- **Accessibility is not a preference.** No entry may allow `motion-reduced-motion`, `motion-layout` or focus parity; the reader refuses it.
- **UI.** The pick and the panel's view sit side by side.
- **Calibration.** The report gains a divergence section, person against panel, per option set. Agreement there is an observation about taste, not a target.
- **Precedent.** Ariadne's own UI guard already works this way: `MOTION_PREFERENCES` in `test/ui-guard-exceptions.ts`, pass 4.
- **D22 amendment.** The thresholds are defaults. A named preference may override them for what it names; it never does for accessibility.

Story: `motion-human-preference` (S6).

### 3.11 Offering motion options for any site (rev 3)

When a site feels flat or asks for a motion improvement, Ariadne offers choices rather than applying its own taste.

- **Catalogue** (dostal-tools motion kit, public): at least ten built options for each of twelve kinds, tested to the accessibility floor:
  - cards, buttons, text links, images and the viewer;
  - page changes, thumbnails, loading and progress, rows and lists;
  - tabs and navigation, dialogs and menus, form feedback, toasts and notices.

  Each option carries its spec, liveliness (calm, lively, playful) and budget fit. Story: `motion-option-catalogue`.
- **Offer:** `ariadne motion offer`.
  - It finds which kinds the site has from its snapshot and shows ten options per kind by default; `--per-kind` and `--kinds` change that.
  - Each option runs live on a sample of the site's own element, with measures and, with `--panel`, the panel as advice.
  - People rate, pick, note, and mark defaults. House defaults across sites come first and are preselected.
  - Picks go to `motion-picks.json` (Q7); an out-of-budget pick also becomes a preference.
  - Story: `motion-options-offer`.
- **Apply:** `ariadne motion apply` writes a patch from the picks for a person to apply. The patch holds:
  - the stylesheet and script;
  - the class map;
  - a reduced-motion block;
  - a guard copy naming the preferences;
  - a change-log note of whose pick each was.

  It then reports before and after measures. It never pushes or edits another repository. Story: `motion-picks-apply`.

The 2026-12-19 options page (`/pantheon/scratch/ariadne/motion-passes/options/`) is the prototype: sections, live demos, ratings, pick and note per set.

### 3.12 Intake from dostal-tools, 2026-12-28 (rev 4)

The owner asked (2026-12-28) to pull in the new motion and UI-judging work in dostal-tools, so Ariadne can suggest
good motion pieces on any product, and to plan, build and ship it. What is there:

| Source | Repo (visibility) | What it gives Ariadne |
|---|---|---|
| `@dostal/motion-transitions` 0.1.4: the ten reel transitions plus press feedback, `detectors.json` (21 catalogue entries, 15 with detectors) | dostal-tools-internal (private) | Already used by `ariadne judge` (D23), pinned at 0d9bfc4 (0.1.1). Six entries have no detector: odometer, toast stack, checkmark draw, swipe actions, avatar fan, text decode. |
| motion-kit: the 10 other named transitions and the page pieces (bounce, fill sweep, spring zoom, scroll peek, title morph, thread edge and underline, door, navigation line, image viewer) | dostal-tools (public) | Built and tested demos, no catalogue file yet. |
| motion-vocabulary skill: budget, library choices, "people choose; the panel advises" | dostal-tools (public) | The rules the catalogue labels follow. |
| PR #16 (open, docs only): reference shelves, CTA check, seven UI/UX laws mapped to Ariadne measures | dostal-tools (public) | The CTA check is not in Ariadne; the laws are (PANT-3229). |
| The options pages of 2026-12-19 (Ariadne, 25 options) and 2026-12-22 (tools hub 34, audit 39, mdostal.com 52 motion options), each with panel scores and the owner's picks | scratch, picks artifact | About 150 built option demos in 8 kinds, plus the record of what people picked and what the panel said. |
| ui-qa-oss, impact-choreography, vendor motion skills | dostal-tools-internal | Nothing new to build: Ariadne already covers pixel diff and axe; impact choreography is for video; the vendor skills are third-party and may not be copied into a public repo. |

What changes:

- **One public catalogue, fed by everything above.** `motion-kit/catalogue/` in public dostal-tools: one JSON
  file per kind plus its demo CSS, built into `catalogue.json` (kind `dostal-motion-catalogue`, schema 1) and shown
  on `catalogue.html`. Fifteen kinds: cards, solid buttons, outline buttons, text links, images and the viewer,
  page changes, thumbnails, scroll reveals, theme switch, loading and progress, rows and lists, tabs and
  navigation, dialogs and menus, form feedback, toasts and notices. (Rev 3 said twelve; buttons split into solid
  and outline as on every options page, and reveals and theme switch were asked about on real sites.)
- **Each kind has at least ten options with a public demo.** The harvest gives most of them for the first eight
  kinds; the other seven need new options. Those are the "new ones" the owner asked for.
- **Private transitions are named, never copied.** An entry may point to `@dostal/motion-transitions` (`source:
  motion-transitions`). It carries the name, spec and when/when-not, and no code. Its demo shows only where the
  private package is present (as `ariadne judge` does). Such entries do not count toward the ten.
- **History travels with each option.** `history[]`: where it was offered (site, date), the panel's mean and
  flags, and whether a person picked it. `houseDefault` marks the option the owner keeps picking across sites.
  The offer ranks with these: house default first, then options people picked, then the panel's scores, then
  liveliness. The panel's history ranks; it never removes an option.
- **The offer no longer waits for slices S2 to S6.** `ariadne motion offer` needs only a snapshot and the pinned
  catalogue. Motion measures (`motion.json`) and the panel are shown when present and skipped when not. An
  out-of-budget pick is written to `preferences.yaml` in the S6 format; S6's strict reader validates it later.
- **The judge feeds the offer.** `ariadne judge`'s motion options (per control, from the private detectors) carry
  the catalogue kind, so the offer can say "spotted here: 3 destructive buttons" beside the dialogs-and-menus or
  form-feedback set.
- **Detectors for the six.** In dostal-tools-internal, released as motion-transitions 0.1.5; Ariadne bumps its pin.
- **CTA check in the judge.** Generic labels ("Learn more", "Click here", "Submit", repeated "Get started") with a
  rewrite hint toward the outcome, and more than one primary-styled action per screen. Advice, like the motion
  options; never a finding of `ariadne check`.
- **Docs.** PR #16 is reviewed and merged. motion-vocabulary, ariadne-ui-overhaul and motion-transitions' skill
  point to the catalogue, the offer and apply. D24 records the catalogue and the re-slice.

Stories (slice S9 and a revised S8): `motion-option-catalogue` (schema, validator, page; revised),
`motion-catalogue-harvest`, `motion-catalogue-new-a`, `motion-catalogue-new-b`, `motion-detectors-gap`,
`judge-pin-and-kinds`, `judge-cta-check`, `motion-options-offer` (revised), `motion-picks-apply`,
`motion-intake-docs`. Task tracking: Multica was unreachable on 2026-12-28 (hermes-multica connection closed), so
the stories here are the record.

## 4. What Could Go Wrong

- **A probe causes a side effect.** The probe interceptor blocks it (3.2), the lab proves it, and probes never press.
- **Frames leak masked content.** The shared mask path fails closed; the lab plants an OTP inside a probed card.
- **Unmeasurable motion.** rAF, canvas and JS-tweened motion are invisible to `getAnimations()`. It is reported `not-measurable`, never "no motion".
- **The pass is slow.** Caps, route-first sampling, frames only on motion, resume, and the numbers in 3.3.
- **Thresholds encode one taste.** They are pinned, documented, owner-changed, with the evidence in the report. Exemplar calibration comes with the calibration epic.
- **The panel is noisy.** It is advisory, numbers-free, and its noise is reported.
- **The UI motion guard on `dev`** still bans all motion. This epic starts after `feat/motion-passes` merges.

## 5. Dependencies and Constraints

- `feat/motion-passes` merged to `dev` (UI motion guard, kit, the pass commits).
- `ariadne check` live rules are already on `dev` (`9597715`, `194d503`). This epic stays beside them, labelled beta, for as long as the owner keeps the label (there is no exit bar).
- Third-party motion passes wait for `ariadne-calibration` gate `g2-security-plan-audit` (third-party crawling). Signed-in frames are out of the beta (the probe browser refuses signed-in). Signed-in crawl observation records no images.
- SimMan judge stories `simman-pr5-judge-stored-image` and `simman-pr7-personas` (ui-quality-passes) for the panel.
- Constraints:
  - schema v2 frozen; nothing goes into `graph.json` or `CrawlStats`;
  - `bounded()` everywhere, with `src/motion/` added to the unbounded-call scanner's roots (H4);
  - no LLM in `src/` or CI;
  - `/v2/` fixtures only;
  - the UI reads only.

## 6. Open Questions (for the owner)

None open.

Decided by the owner on 2026-12-19:
- **flayr:** when flayr v3 is done, Ariadne runs two more passes on it. Crawl observation (`motion.observeCrawl`) is turned on for the **final** pass only, not for every flayr dev crawl. S1 and S5 must have landed by then; S5 depends only on S1, so it can be built ahead of the rest of the epic.
- **Beta:** no exit bar. The beta flag stays while we play with it, maybe for good, and comes off only if the owner decides so. `motion-beta-exit` is parked. The calibration report informs; it gates nothing.
- **Panel:** it sits separate and runs on the user's own API key and spend limit, with their own judges or panel if they like (3.8).
- **People choose and the panel advises.** Motion improvement is offered as option sets: ten per kind by default, adjustable, with defaults across sites (3.10, 3.11).

## 7. Verification Strategy

- **Fixture motion lab** (`/v2/motion/*`):
  - good lift;
  - slow row list;
  - far hover;
  - tilt (pointer-tracking);
  - bounce overshoot;
  - snap;
  - no reduced-motion;
  - loop without pause, loop with pause, spinner (exempt);
  - width animation;
  - neighbour shift on hover;
  - no feedback;
  - hover prefetch of an excluded route;
  - hover POST;
  - risky `transitionend` fetch;
  - OTP in a probed card;
  - rAF-only motion;
  - dialog opened by a crawl press (observation).

  Expected measures are exact.
- **Unit tests** for:
  - the measure math (rest scale, centre travel, snap, overshoot, neighbour shift);
  - frequency precedence;
  - every check's threshold edges;
  - the settle rule.
- **Contract tests** for Q5 and Q6: round trip, unknown schema refused, absent reads "not measured".
- **Guards:**
  - unbounded calls (scanner roots extended);
  - the screenshot tests unchanged;
  - the UI motion guard;
  - the read bridge;
  - `configHash` unchanged with `motion` set.
- **Calibration:** the re-measure test on the pass commits (sandbox), then the report.
- **Sandbox e2e** of the beta panel and set section, including reduced motion.

## 8. Scale Assessment

**Medium**, with H/V and full story YAMLs, and no structured outline while it sits in the backlog. It touches a new pass, a crawler hook, two contracts, a findings model, the read layer and UI, a SimMan-based panel and a calibration corpus. Each slice leaves the product working.

| Slice | Contents |
|---|---|
| S1 Lab and contracts | D22, `/v2/motion` lab, Q5/Q6 schemas and readers, `motion` config |
| S2 Motion pass | `ariadne motion` with load, hover and focus probes, the probe interceptor, settle, measures, frequency class, frames |
| S3 Checks | The nine motion checks, `MOTION_RULES_VERSION`, thresholds file |
| S4 UI | Reader, frame route, state panel, set section (beta) |
| S5 Crawl observation | `motion.observeCrawl`, `motion-edges.json`, `motion-flight`, edge display |
| S6 Panel, calibration, docs | SimMan fit check, the panel, the re-measure corpus and report, `docs/motion.md`, skill update |

## 9. Grill record: where each finding was resolved

| Finding | Resolution |
|---|---|
| V1 persona | "Motion panel" of "judges" (3.8); "persona" stays SimMan's |
| V2, V3 not-run, group | Motion findings live in `motion.json` with their own model (3.5); absent file = "not measured" (3.6) |
| V4 contract naming | Q5/Q6, `ariadne-quality-motion[-edges]` (3.6) |
| V5 budget | "UI motion guard" for Ariadne's own UI; "thresholds" for targets |
| V6 two agreement definitions | One definition: majority flags, agreement rate (3.9) |
| H1, H2, U10 open replay | Dropped. Click transitions come from crawl observation of real presses (3.1 B) |
| H3 signed-in | The motion pass is signed-out only; observation works signed-in without images (3.1, 5) |
| H4 scanner | `src/motion/` added to the scanner roots (5) |
| H5 end events | Accepted as real-pointer behaviour; requests meet the probe interceptor; lab proves it (3.2) |
| H6 layout shift | Replaced by `animates_layout` + `neighbour_shift_px` (3.3) |
| H7 settle | Finite animations finished or `settleCapMs`; running ones measured, finished never rewound (3.3) |
| H8 Tab | Keyboard modality + CDP `DOM.focus`, `:focus-visible` asserted (3.3) |
| H9 GET side effects | Probe interceptor blocks excluded and risky GETs; probes skip risky controls (3.2) |
| H10 new measures | New ones named (3.3) |
| H11 tilt | `pointer_tracking` from a second hover point (3.3) |
| H12 autoplay | Exemptions and a pause-control rule (3.5) |
| H13 reduced motion | Tolerance, opacity exempt, severity by probe, AAA named (3.5) |
| H14 cost, exit | Loads per mode, exit measured, numbers (3.3) |
| H15, U11 frequency | Precedence table, slice 2 (3.4) |
| H16 corpus | Product re-measures at the pass commits; exclusions listed (3.9) |
| U1 screenshots | A separate frame function sharing masks; state path unchanged (3.3) |
| U2 CrawlStats | Pass stats and resume in `motion.json` (3.3) |
| U3–U6 checks home | Own rules version, thresholds, classes; out of findings, triage and gates in beta (3.5) |
| U7–U9 calibration | A report, not a gate; numbers-free panel; pass-1 labels left out; noise reported (3.9) |
| U8 too subtle | `motion-no-feedback`; faint and no-op listed as gaps (3.5) |
| C1 configHash | Left out entirely, like contrast (3.1) |
| C2 spend | Own limits and ledger file, kind `motion-panel`, per-session reservation (3.8) |
| C3 dependencies | Corrected (5) |
| P1 SimMan | SimMan is the runner; changes go as SimMan PRs (3.8) |
| P2 authority | Panel advisory; thresholds by D22 and the owner (3.9) |

Team review: run as the grill pass above, by an independent agent against the code. A separate persona review was not run for this backlog plan.
