unresolved_count: 19

# Grill record: motion-grading rev 4 (dostal-tools intake, slice S9), Ariadne 330b5bd

Reviewer: independent grill, read-only, 2026-12-28. Abbreviations: DD = .pHive/epics/motion-grading/docs/design-discussion.md,
VP = docs/vertical-plan.md, st/ = .pHive/epics/motion-grading/stories/. Private code is cited by path only.
Tally: 3 blockers, 16 should-fix, 11 notes.

## Blockers

**B1. motion-detectors-gap cannot be built from stored data as written.** st/motion-detectors-gap.yaml:30-33 and AC 38-40
want detectors for a stats row, an aria-live or status region, a success state after submit, and an avatar group "from a
stored crawl fixture". The private adapter `fromAriadneGraph` (packages/motion-transitions/src/adapters.ts, `AriadneGraphLike`)
reads only `snapshot.viewport.width` and each state's `controls` (key, role, name, tag, visibility, disabled, inDialog, risk,
groupId, navLandmark). Ariadne's graph has no images, no live regions, no non-control text and no edge outcomes in states
(src/model.ts Control and State fields). Four of the five detectors have no input, which leaves only swipe-actions.
Fix: decide per transition: (a) `liveOnly: true` like press-feedback, with no stored-data candidate; (b) a new Ariadne graph
field, which is a schema change (D22/Q1 rules) that belongs in its own Ariadne story before this one; or (c) drop it.
Then rewrite AC1 to match.

**B2. The offer page cannot pass Ariadne's UI motion guard, and the catalogue page cannot be held to it.** st/motion-options-offer.yaml:115
says the page "must pass test/ui-motion-guard.test.ts". That guard walks all of `ui/` and fails on any transition or animation
outside `ui/app/motion.css` (test/ui-motion-guard.test.ts:133-171). `motionBudget` refuses keyframes outright and caps
320 ms, 4 px and 0.95-1.05 (lines 223-225, 270). The page must play ten options per kind live, including bounce, spring zoom
(520 ms) and keyframe loaders. st/motion-option-catalogue.yaml:72 asks the same of catalogue.html in another repo.
Fix: serve the demos from the pinned catalogue checkout in a sandboxed iframe outside `ui/`, keep the review UI's own
chrome inside the guard, and add one named guard exception for the demo host. Remove "Ariadne's UI motion guard" from the
catalogue story's ui-design step and use the kit's accessibility tests there.

**B3. motion-picks-apply was not revised, and it still depends on the unbuilt motion pass.** VP:127 says S8 and S9 "can ship before S2 to S6".
But st/motion-picks-apply.yaml AC 40-41 re-runs `ariadne motion`, which is S2 (motion-pass-capture). There is no `motion` verb
in src/cli.ts. The story still cites design rev 2 (line 45), the base "dev after feat/motion-passes merges" (line 76;
already merged), "push to the epic branch" (line 71, which breaks PR-to-dev), and kinds "buttons" and "viewer" (line 34;
the catalogue ids are solid-buttons, outline-buttons and images-viewer). It also has no files_to_modify. Commit 330b5bd did not touch it.
Fix: revise it to rev 4. Either add `depends_on: motion-pass-capture` and keep it out of the S8/S9 ship claim, or make the
before/after measure optional ("when motion.json exists").

## Should-fix

**S1. PR #16 is already merged, and its CTA word list disagrees with the story's.** `gh pr view 16`: MERGED 2026-12-29T01:08Z (5146d8b).
DD:307 still says "open", and st/motion-intake-docs.yaml:20 and AC 27 say "review, run tests, merge it". PR #16's list is
Get started, Learn more, Sign up, Submit, Click here, Contact us, Book a call, Join now, View pricing. It applies to *primary*
actions and says "plain verbs stay plain on small in-app actions (Save, Next, Cancel)". st/judge-cta-check.yaml:35-38 instead flags
Continue, OK, Go, More, Details on any action, and flags "Get started" only when it repeats. Which list wins?
Fix: take PR #16's list as the source and drop the merge step from intake-docs.

**S2. The CTA "more than one primary action" check already exists elsewhere.** PANT-3229 already measures it: src/ui-laws.ts:4-5 and
src/digest.ts:284 add `primary-actions <theme> <n> > <target>` to `measures.json` (docs/measures.md:310-314). That data comes
from the contrast pass's screenshots, not from graph.json. st/judge-cta-check.yaml:38-39 says "from the stored graph only…
markers that PANT-3229 already records". The judge reads only graph.json (docs/judge.md:35). The story's `judge.cta` config
(line 41) also has no home: `ariadne judge` takes a run dir, not a config (docs/judge.md:8), src/config.ts has no `judge`
section, and config.ts is not in files_to_modify. Fix: read the existing `uiLaws.flags` from measures.json when present
(otherwise "not measured"), or drop that half. Put the word list in a scenarios file or a flag, not in config.

**S3. Writing the CTA check in Ariadne first goes against D23's order.** docs/decisions.md:2154 records the owner's order: "UI tools are built in dostal-tools
first, then wired into Ariadne". judge-cta-check writes the logic in src/judge/cta.ts. J1 also describes the judge as
running "two tools from dostal-tools" (docs/judge.md:3), and `parseJudge` requires exactly those parts (src/judge/tools-judge.ts:150-151).
Question for the owner: is the CTA check an Ariadne-native judge part (record it in D24 and amend J1's prose), or should it be
built in public dostal-tools first? Also state what the cta part does when there is no checkout: docs/judge.md:28 says
"both parts skipped".

**S4. D24 is written last but every story's review step checks against it, and two stories write it.** Every story's review step says "against D22, D23, D24".
D24 is written in wave 4 (st/motion-intake-docs.yaml:24). st/motion-options-offer.yaml:120 also writes D24. intake-docs spans three
repos (Ariadne D24 and CHANGELOG, dostal-tools skills, dostal-tools-internal skill) but its context is dostal-tools only (line 69).
Fix: write D24 in wave 1 as its own small Ariadne PR, covering catalogue location, counting rule, re-slice, Q7 and the CTA ruling.
Split intake-docs into one PR per repo, or list all three.

**S5. Ordering contradicts itself for new-a and new-b, and new-b waits on its siblings.** VP:142 draws `na --> nb`. VP:151 puts both in wave 2 as parallel, and
st/motion-catalogue-new-b.yaml:10-11 depends only on the catalogue. New-b's integrate step "waits for" harvest and new-a (lines 37-39),
and its AC4 (49-50) can only pass after other stories merge. Fix: move the "--min-per-kind 10 default" flip into a small
closing story, or into intake-docs, that depends on all three catalogue stories. Then delete the na→nb edge.

**S6. The offer is missing dependencies.** Offer AC4 (st/motion-options-offer.yaml:50-51) needs `kind` on tools-judge options, which
judge-pin-and-kinds adds. The offer does not depend on it (lines 10-12; VP graph 138-140). Offer AC1 and its metric (ten options
for every detected kind) need new-a and new-b for any site with tabs, dialogs, forms or lists. Fix: add judge-pin-and-kinds,
or map `transition` to kind from the catalogue itself. Then either depend on all catalogue stories or say "shows what exists,
with the count".

**S7. Parallel stories edit the same files.** Harvest owns 8 kind files (st/motion-catalogue-harvest.yaml:15), but its sources hold
options that belong in other stories' files. The 12/19 "Buttons" set has Thread underline (text-links, new-a), and "Instant +
progress line" goes to loading-progress (new-b) (motion-passes/options/options.js). All four catalogue stories also rebuild
catalogue.json and catalogue.html, extend test/catalogue.test.mjs, and edit motion-kit/README.md, so parallel PRs collide.
In Ariadne, judge-cta-check and judge-pin-and-kinds both edit src/judge/tools-judge.ts, docs/judge.md and the judge tests.
judge-pin has no files_to_modify and no edge to cta. Fix: build catalogue.json and catalogue.html in CI or at release, not
committed per PR. Give harvest a "hand-off" list for options in other kinds. Make judge-pin depend on judge-cta-check.

**S8. Fifteen kinds do not fit the transitions that already exist.** Private detectors.json lists toggle-squash, search-expand,
liquid-heart, magnetic-button, velocity-tilt, carousel-depth, avatar-fan, number-odometer and text-decode. None fits the
fifteen kinds cleanly: there are no switches, search, counters, avatar or media groups, text effects or carousels. Detectors-gap AC
(line 44) forces "a kind from the fifteen". Catalogue AC6 (st/motion-option-catalogue.yaml:57) says "exactly one kind", yet
thread underline fits both text-links and outline-buttons. Fix: add `other` or more kinds, or `alsoFits[]`, and decide the
mapping in the catalogue story before detectors-gap (both are in wave 1).

**S9. "Budget fit" names three different budgets, and the check ids it needs do not exist.** Ariadne's guard allows 320 ms, 4 px,
0.95-1.05 and no keyframes (test/ui-motion-guard.test.ts:223-225). motion-vocabulary allows up to 500 ms, 400 ms for travel, and
pop 0.96-1.04 (SKILL.md:103-112). D22 sets runtime thresholds per site. The catalogue's `budget.trips: [check ids]`
(st/motion-option-catalogue.yaml:31) has no ids to use: `motionBudget` returns free text (line 262). New-a AC3 (line 44) copies
motionBudget into dostal-tools, which makes two copies that will drift. Fix: name one budget, give each rule a stable id,
publish the rules as data in motion-kit, and have Ariadne's guard import or mirror that data with a parity test.

**S10. The plan copies private text into the public catalogue without an owner ruling.** DD:321-323 and st/motion-option-catalogue.yaml:112-113 copy
"names, specs and when/when-not" from detectors.json into public dostal-tools. That package is `UNLICENSED`, and part of its text
comes from flayr ports and the founder reel. The rule as given forbids copying its *code*; text is a grey area. Question
for the owner: may summary, when and whenNot text go public, or should each entry hold name, id and a fresh public sentence?
Never copy detector regexes or tokens. Record the answer in D24.

**S11. The harvest's acceptance criteria rest on non-options and evidence nobody wrote down.** The pages include baselines that are not
options: audit's `*-live` (5) and mdostal's `*-none` (5) plus `r-live` (picks-hub/*/index.html radios). Harvest AC1 (line 46)
has only "entry" or "merged" buckets. The owner's mdostal pick `r-live` means "keep the current reveal", so AC3 (52-53) cannot
mark it as an option. The evidence for AC3 includes "the owner's word" (line 43) and two claude-artifacts stores a build
agent may not be able to reach. Fix: add a "baseline, not an option" bucket and an `r-live` rule. Before the story starts,
snapshot the picks db and votes into scratch with dates, and quote the owner's word in harvest-report.md.

**S12. The offer writes Q7 and preferences.yaml before either is defined, against D22.** Q7 exists only as prose (st/motion-options-offer.yaml:36).
src/motion/contract.ts defines only Q5 and Q6. D22 says "Until that story lands there are no preferences" (docs/decisions.md:2149-2150).
The offer writes preferences.yaml "in the S6 format" (DD:330), but no reader or schema exists yet. Where does it live:
`<ARIADNE_HOME>/scenarios/motion/` (offer line 32) or per target (DD:260)? Fix: define Q7 and the preferences schema in
contract.ts, with a strict reader, as part of the offer or of D24. Amend D22's sentence. Otherwise write picks only and let S6
derive preferences.

**S13. Kind detection needs data the snapshot does not have.** The offer finds kinds "from the latest snapshot" (line 30-31). Solid vs
outline buttons, cards, images, live regions and scroll reveals are not in graph.json. Fill style is in contrast.json's uiLaws
ActionFill, and there are no image or live-region facts (see B1). Fix: list, per kind, the field and file it comes from. Mark
kinds the offer cannot detect as "ask the person", or require the contrast pass for button kinds.

**S14. The new field's name collides with `kind`, and the audit schema change is unstated.** The new Option field is called `kind`
(st/judge-pin-and-kinds.yaml:16-17), but J1's top-level `kind` is the contract id (docs/judge.md:48). The audit's top-level
`kind` is also its contract id (src/judge/dostal-tools.ts:90). Fix: call the new field `catalogueKind` everywhere: detectors.json,
the audit, J1 and the summary. Detectors-gap must also state that `dostal-motion-audit` stays schema 1. Ariadne refuses any
other schema (docs/judge.md:64).

**S15. The accessibility floor cannot be tested from the schema.** `hoverTwin?` is optional, and there is no trigger field
(hover, press, enter, load, scroll). The validator cannot tell which options need a focus twin, so catalogue AC5
(st/motion-option-catalogue.yaml:54) cannot be tested. "No layout shift" is in the floor but not in the catalogue's ACs. Fix: add
`trigger: []`, require `hoverTwin` when trigger includes hover, and add a layout-shift AC (a box measured before and after).

**S16. Some stories are too big for one story.** The offer (high) covers the catalogue pin and fetch script, kind detection, judge join,
ranking, house-defaults, a new UI route with live demos, a write API, Q7 and preferences, and a `--panel` hook. That hook has
nothing behind it until motion-panel (S6). New-a builds 40 options and new-b builds 30, each with reduced-motion, keyboard,
touch and layout tests. Harvest re-expresses about 150 demos and also builds new options for viewer, theme and reveals (tools has 3 theme
and 3 viewer options). Fix: split the offer into (a) CLI, detection, ranking and Q7 and (b) UI page and picks write. Split new-a
and new-b two kinds per story, and move harvest's new fills into a new story.

## Notes

- N1. The Ariadne stories (judge-pin:81, judge-cta:107) cite `motion-kit/README.md and docs/motion.md` as cross-cutting docs.
  docs/motion.md exists in neither repo.
- N2. Several plan files are stale:
  - epic.yaml:221-228 still says "twelve kinds, complexity high" for the catalogue.
  - VP:101 still has the twelve-kind metric.
  - VP's traceability and UN-FALSIFIABLE lists omit S9 (CTA, pin, docs).
  - new-b's baseline of 3 (line 21) is wrong: tabs-navigation and dialogs-menus start at 0 public options.
- N3. The word "ten" means three things. motion-kit has its "ten named transitions" (public). The reel has its "ten" (private). Catalogue
  line 37 says "eleven", and intake-docs:23 says "the private ten". Use "reel ten + press feedback = 11 private".
- N4. A public `houseDefault` that is preselected for every user puts the owner's taste first on other products. Consider
  preselecting only the user's own house-defaults.yaml and showing the owner's pick as a label (people choose).
- N5. Private entries have `demo: null` in the catalogue, yet the offer "shows" them live when the checkout is present.
  Say where their demo markup comes from.
- N6. The pin jumps from 0.1.1 to 0.1.5 and skips three releases: React wrapper fixes and the npm route. Re-run the real-package test.
  AC3's "the last test of test/judge.test.ts" is fragile. Name the test instead.
- N7. The offer's write route should reuse the guards of the existing POST routes (ui/app/api/queue, priorities).
- N8. dostal-tools publishes a copy of motion-kit in docs/motion-kit/ for GitHub Pages. Say whether catalogue.html is published there too.
- N9. The offer metric targets "1.0 on the /v2/motion lab" (test/fixtures/pages/v2-motion.ts). Check that the lab has cards, solid
  buttons and image links. If not, add a fixture.
- N10. history[] and `pickedBy` put names, sites and panel scores into a public repo. The sites look public; confirm
  `pickedBy` should be a role ("owner"), not a name.
- N11. Licence check: the cited sources are MIT (Emil Kowalski, Vercel) and the vendor skills are CC0 (SOURCE files), so nothing
  conflicts. Keep MIT notices when code (not ideas) is taken, and keep vendor skills out of public repos as planned.

---

# Round 2: rev 4.1 (Ariadne 84e2d0b)

unresolved_count: 7

Tally: 0 blockers and 7 should-fix. B3, S7 and S9 from round 1 are only partly resolved, and what is left of each is
counted once, as R2-7, R2-4 and R2-6. Abbreviations as above. Story lines refer to the files at 84e2d0b. D24 is
docs/decisions.md:2175 and following.

## Round-1 findings

| # | Status | Where |
|---|---|---|
| B1 | resolved | detectors-gap.yaml:30-36 and AC 41-48: swipe actions from stored data; four live-only detectors through `motion-audit --url` (the bin supports it); text decode recorded as decoration. Note below on what reaches Ariadne. |
| B2 | resolved | offer-page.yaml:26-28 and AC 35-36; catalogue.yaml:55-56; D24 (demos outside the guarded UI). |
| B3 | partly | apply.yaml:26-32 is revised and no longer waits for S2. Its "after" check is still hollow: see R2-7. |
| S1 | resolved | DD:307; cta-check-tool.yaml:33-36 uses PR #16's list; intake-docs.yaml:19. |
| S2 | resolved | cta-check-tool.yaml:37-38; judge-wiring.yaml:29-30 cites measures.json; the word list is data with `--words`. |
| S3 | resolved | D24 (CTA per D23's order); cta-check-tool.yaml:31. |
| S4 | resolved | D24 lands with the plan; intake-docs.yaml:19 opens one PR per repo (its context still names dostal-tools only, line 67). |
| S5 | resolved | release.yaml:10-16 and 32 own the ten-per-kind switch; the new-a→new-b edge is gone from VP. |
| S6 | resolved | offer.yaml:11-13 now depends on motion-catalogue-pin and judge-wiring. |
| S7 | partly | Source folders are split and built files are committed only at release (DD:313-315). What is left: R2-4. |
| S8 | resolved | catalogue.yaml:39-43, 45, 54 add extra kinds and `alsoFits`. |
| S9 | partly | budget.json with rule ids (catalogue.yaml:50-52, D24). The pin check cannot pass as written: R2-6. |
| S10 | resolved | D24: no private entries in the public catalogue, merged at runtime. One new leak path: R2-1. |
| S11 | resolved | harvest-a.yaml:38-45 and AC 53 and 59 add four buckets; harvest-src/picks.json holds the picks, dated, and stays private. |
| S12 | resolved | offer.yaml:38-40; D24 Contracts (Q7 and Q8 in src/motion/; `outsideBudget`; D22's "no preferences" holds until S6). |
| S13 | resolved | offer.yaml:29-34: each kind names its field; kinds the graph cannot show are "ask the person". |
| S14 | resolved | detectors-gap.yaml:35-36 and judge-wiring.yaml:27: `catalogueKind`; both audit schemas stay 1. |
| S15 | resolved | catalogue.yaml:46-48, AC 62 and 71-72: `trigger`, a required `hoverTwin`, box measure. Its floor rule is too strict: R2-5. |
| S16 | resolved | The offer is split into a CLI and a page; the harvest into a and b; the new options into four stories. |

## New should-fix findings

**R2-1. Picking a private entry would put private code in a patch for another site.** The offer page lets people pick private
motion-transitions entries (offer-page.yaml:27-28; offer.yaml:36-37). Apply then builds "one motion stylesheet and script…
for each pick" (apply.yaml:27-28). If the target repo is public, the private package's code lands in it, which breaks the
public/private rule. Fix: for a private pick, the patch names the package import only (as the judge's `use` does:
`HoldToConfirmButton from @dostal/motion-transitions/react`) and inlines nothing. Add an AC: the patch holds no text from the
private checkout.

**R2-2. The CTA tool cannot tell a "main action" from graph.json.** cta-check-tool.yaml:35 flags a generic label only "when they
are the screen's main action", and AC 41-42 needs 'Save' to count as a small action. The graph has no fill or prominence, and
the adapter it copies reads no box. Primary actions are measured in Ariadne's contrast pass (src/ui-laws.ts), not stored in
the graph. Fix: define "main" from stored fields, for example `Control.box` area or position and the `form-submit` risk. Or
flag every generic label except the plain-verb list, and let Ariadne join measures.json's primary actions by name.

**R2-3. The CTA tool's test command and tech stack are wrong.** The story names TypeScript and
`cd packages/motion-transitions && npm test` (cta-check-tool.yaml:88-89). Its files are scripts/ui/*.mjs and
tests/test_cta_check.py (lines 14-16), which that command never runs. Fix: name the real runner, `node --test` for the script
or pytest for the test file. Also have judge-wiring call the tool in graph mode only: the URL mode starts Chromium, and
docs/judge.md:35 promises the judge's motion and option work uses stored data.

**R2-4. The harvest cannot add history to a seed entry without a duplicate id. (What is left of S7.)** The seed (catalogue.yaml:40-43) already holds
bounce, fill sweep, thread edge, door, lift and label, scroll peek, spring zoom, title morph and navigation line. Harvest-a and
-b must merge sightings of those ideas into one option with history (harvest-a.yaml:34), but they own only harvest/<kind>.*.
They must either edit seed/<kind>.json, which is outside their file lists, or re-add the id, which the build refuses
(catalogue AC 66). File names also disagree:
- harvest-b writes `handoff.json` in its description (line 43), which is harvest-a's file, but lists `handoff-b.json` (line 17);
- both harvests' ACs name `harvest-report-…md` (line 53), but their file lists say `report-…md` (line 16);
- new-b2 adds options to toggles-switches and search (line 32), but lists only toasts-notices (line 14).

Fix: a `history/<kind>.json` overlay merged by id at build time, or let each harvest own seed/<its kinds>. Then align the file names.

**R2-5. The no-layout-shift floor fails options that exist to change layout.** "Sibling boxes equal before and after"
(catalogue.yaml:71-72; release AC 41) fails options whose purpose is to change layout:
- seed: delete collapse (the gap closes), drag lift (the list parts) and toast stack;
- new-b1 and new-b2: row insert, inline banner expand and toasts.

Fix: options with `trigger` change, enter or navigate declare `layoutChange: true`. Test those for reserved or announced
space and a smooth move. Keep the equal-boxes rule for hover, focus and press.

**R2-6. The pin's "trips exactly budget.trips" test cannot pass as written. (What is left of S9.)** pin.yaml AC 37 has four problems:
- `motionBudget` returns free text, not rule ids (test/ui-motion-guard.test.ts:262-268);
- it applies Ariadne's own `MOTION_PREFERENCES` by default, which can excuse catalogue selectors;
- a single option's CSS has no reduced-motion block, so that rule always trips (line 309);
- the limits are module-private constants (lines 223-225).

Fix: move the guard's rules into a module that emits rule ids, call it with `prefs = []`, evaluate each option's CSS
together with its kind file's reduced-motion block, and export the limits. Add test/ui-motion-guard.test.ts to the pin
story's files.

**R2-7. Apply's check cannot show that the patch worked. (What is left of B3.)** Apply re-runs `ariadne judge` before and after
(apply.yaml:31-32, AC 41-42). The judge works from stored data, where presence is always "not checked" (docs/judge.md:16;
D23), so the after report cannot show the applied motion. The metric, "0 reduced-motion, layout or focus findings"
(apply.yaml:18), needs D22's checks, which arrive in S2 and S3. AC1 also says the patch holds "nothing else", which excludes
the change-log note the description requires (line 30). Fix: make the check the guard copy plus the catalogue's browser
floor test run on the patched lab page, point the metric there, and show the judge's output as information only.
Add the change-log note to AC1.

## Notes (round 2)

- Live-only detectors never reach Ariadne. `ariadne judge` reads stored data only (docs/judge.md:35), so odometer, toast
  stack, checkmark and avatar fan will never show "spotted here" in the offer. Accept that, or plan a live judge mode later.
- The offer page's frame "is served by a new route outside ui/" (offer-page.yaml:27). Name the process and origin that serve it.
  If its code is outside ui/, the guard never walks it, so say what the "one named exception" in test/ui-guard-exceptions.ts covers.
- Making motion-vocabulary's budget lines equal budget.json (intake-docs AC 29) replaces the published "400 ms for large
  travel, nothing over 500 ms in a working tool" with Ariadne's own 320 ms, no-keyframes UI budget. That changes public
  advice for marketing sites. Record that the owner accepts it in D24, or keep a separate site range in the skill.
- N2 is partly fixed. epic.yaml is updated, but vertical-plan.md:19 and :101-103 still say twelve kinds and keep the old
  metric names. The Ariadne stories pin.yaml:89 and cta-check-tool.yaml:99, and the dostal-tools stories harvest-a/-b:116,
  release:90 and intake-docs:80, still cite `motion-kit/README.md and docs/motion.md`. docs/motion.md exists in neither repo.
- harvest-b.yaml:33 repeats "bounce appears on three", which is a solid-buttons (harvest-a) example.
