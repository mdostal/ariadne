## Work Report: Design Review — 2026-12-31T003931

Design review round 2, step 4 (synthesis) by the ui-designer. Story `motion-offer-page`, epic `motion-grading`, artifact_target **design**. Date: 2026-12-31.

**Artifacts reviewed:** `.pHive/design/motion-offer-page/brief.md` **revision 3** (commit `087e9dc`), with the regenerated `wireframe.txt`, `wireframes.html`, `v1.png` and `v1-views/`.

**Inputs:**
- Step 1, `01-accessibility.md` (needs_revision, 0 blocking).
- Step 2, `02-animations.md` (needs_revision, 0 blocking).
- Step 3, `03-design.md` (needs_revision, 0 blocking).
- The lane's ARCH.md, sections "Open decisions settled" and "After design review round 2", taken as given.
- `/pantheon/scratch/ariadne/motion-intake-1228/offer-page/end-state-counts.json`. These are measured on catalogue pin `f394dc97`, 179 options: under reduced motion, 118 `played`, 57 `forced` and 4 `rest`. No animation is still running after the report, under reduce or under full motion. All 179 frames post with the public files cached.

**Spot checks of the build:** `ui/app/motion/offer/OfferForm.tsx` and `offer.css` (read only). They confirm what revision 3 says the build does and does not do yet.

The design critiques were written against revision 2. Every round-2 finding was checked against revision 3 and marked **resolved** or **open** below. Each open item is tagged with its kind:
- **design decision**: the brief or wireframes must change, or a choice must be made.
- **code fix**: the lane's frame.js, frame.css or OfferForm, or a test. The brief needs no change.

## Findings

### Round-2 findings resolved by revision 3 (15)

| Round-2 finding (source) | Status | Evidence in revision 3 |
|---|---|---|
| Play drawn on every frame; the demo target is out of the Tab order (a11y N1, motion N1, D2-S1 rows 1-2) | **Resolved** | §0b.2, §3 item 5, §8 focus order item 4: the target, then Play when there is one. In `wireframes.html` the only "▶ Play" is on state K's `play()` demo (line 1058). The 312 px slot is kept, and the whole slot is stage when there is no Play. |
| Touch copy points to a missing Play and hides the "never on your site" fact (a11y N1, motion A-S2, D2-S3) | **Resolved in the design** | §0.10, §3 item 4, §10 Touch, `wireframe.txt` 141/167: "Hover demo: runs on hover or keyboard focus. A touch screen never shows it, here or on your site." The build is still behind; see O2. |
| Frame messages and paths differ from ARCH; `ready` is posted only under reduced motion (a11y N5 parts 1-2, D2-S1 rows 4-5) | **Resolved** | §0b.1, §0b.3, §5: `{type:'ariadne-demo', id, endState: played\|forced\|rest\|moving, hasPlay}` in every mode, checked by `event.source`, `type`, `id` and a known `endState`. This matches `OfferForm.tsx` 25, 212-214. |
| A timed-out frame stays in the Tab order (a11y N5 part 3) | **Resolved in the build** | `OfferForm.tsx` 254-258: on timeout the iframe is unmounted and the note replaces it. The brief does not say so (O21). |
| The theme is frozen at load; the dark embed keeps `color-scheme: light`, so `Canvas` rows paint white (motion M-S3, D2-S1 row 6) | **Resolved** | §0b.4, §5, §7: there is no theme query. frame.js follows `prefers-color-scheme` live and sets `color-scheme` on `<html>`, and frame.css paints the ground. |
| Scroll reveals listed as "Resting state shown" (motion m-1, D2-S1 row 7) | **Resolved** | §0.2(c), §6: reveals are `played`. `rest` is exactly the 4 measured ids. The case counts in §6 match `end-state-counts.json`. |
| The sticky aside has no height limit (a11y N3, D2-S1 row 8) | **Resolved** | §0b.6, §3 item 3: `max-height: calc(100vh - 5.5rem); overflow: auto`. It is drawn in the regenerated wireframes. |
| §12 Q1 (axe) and Q3 (target) still open (D2-S1 row 9, a11y open questions (a) and (b)) | **Resolved** | §0b.7 and §8: a named axe exception and a full axe scan per embed document. §0b.2: the target stays focusable. §12 lists both as closed. |
| Reduced `play()` moves focus or opens a modal (motion M-S1, focus part) | **Resolved** | §0b.5, §5: `focus()` is a no-op and `showModal()` calls `show()` during the end-state play, and both are restored. §8: "never takes focus on load". |
| The forced hover end state does not apply on touch (motion M-S2, wrapper part) | **Resolved** | §0b.5: rules are copied out of `(hover: hover)`, and ARCH skips the `no-preference` rules. |
| Visible "Picked" is not in the accessible name (WCAG 2.5.3) (D2-S2, the label-in-name part of a11y N2) | **Resolved** | §0b.9, §3 item 9, §8: the name is the visible words plus a hidden " (<option>)", with no `aria-label`. Pressing "Picked" un-picks. This matches `OfferForm.tsx` 341-360. |
| "No pick for this kind" is a toggle that cannot toggle (a11y N2, D2-S2) | **Resolved in the design** | §0b.10, §3 kind header, §5 Pick: a plain "Clear pick" with a hidden " for <kind>", `aria-disabled` when nothing is picked, and focus kept on it. It is drawn in `wireframe.txt` 35 and 209. The build is still behind; see O2. |
| Summary live region wraps its links and buttons (a11y N4, second half) | **Resolved in the build** | `OfferForm.tsx` 840: `aria-live` is on the summary `<p>` only. |
| The state-E sheet label and the drawing disagree (D2-m3) | **Resolved** | State E draws `forced` (Tint and press) and `rest` (Press) with no Play. State K draws `played`. |
| "Picking as" select has no programmatic label (a11y m2) | **Resolved** | §3 Mobile: "its word visually hidden". |

### Open findings (21), merged and deduplicated, ranked

#### Blocking

None. No reviewer raised a blocking finding in round 2, and revision 3 adds none.

#### Significant

- **O1** `brief.md:§0b.9, §5 Pick, §8`: the Pick button keeps `aria-pressed` **and** changes its visible label ("Pick this" → "Picked"). [severity: significant] [domain: accessibility] [kind: **design decision**]
  - A screen reader says "Picked (Tint and press), toggle button, pressed". The state is spoken twice, and the name changes with the state, against the ARIA APG toggle-button rule.
  - D2-S2 said that if `aria-pressed` is kept, the label must stay constant. a11y N2 gave the same two options. Revision 3 took neither.
  - This is not a WCAG A/AA failure: 2.5.3 and 4.1.2 now pass. That is why it is significant and not blocking.
  - Choose one:
    - (i) a constant visible "Pick", with the pressed look from the 2 px ink border plus ✓, and the badge carrying "Picked";
    - (ii) drop `aria-pressed`, and let the label carry the state.
- **O2** `ui/app/motion/offer/OfferForm.tsx:869-870, 392`: the build does not yet match revision 3 in two places that §0b itself names. [severity: significant] [domain: accessibility, design] [kind: **code fix**]
  - "No pick for this kind" is still an `aria-pressed` `.mo-pick` toggle. It should be the "Clear pick" plain button.
  - The no-Play touch line is still "…focus it with a keyboard, or open it on a device with a pointer." It should be the "A touch screen never shows it, here or on your site" copy.
  - `/plugin-hive:visual-qa` will fail both.
- **O3** `brief.md:§12 Q4`, frame.js: the reduced end-state `play()` still has side effects. [severity: significant] [domain: motion, accessibility] [kind: **code fix**]
  - In-frame `role="status"` and `aria-live` regions are not muted during the reduced play. A screen reader hears "Uploaded.", "Saved", "n places match" and similar as each frame loads.
  - `new-toasts-undo-timer` is counted as `played`. It is not among the 4 `rest_ids` in `end-state-counts.json`. Its 6 s dismiss timer removes the "end state" with no action, so the "shows the end state" copy is false for it.
  - Fix:
    - Mute the stage's live regions until the reduced play settles.
    - Classify demos with a dismiss timer or a modal `play()` as `rest`.
    - Add the Playwright check from M-S1 (parent `activeElement` is not an iframe, and no in-frame live region changes after the first message).
- **O4** `brief.md:§5 scroll demos, §12 Q1`: scroll capture over scroll demos (motion M-S4). [severity: significant] [domain: motion] [kind: **code fix**]
  - §5 is now honest (the box scrolls first, then the page). The mechanism is unchanged.
  - The stages that set `overscroll-behavior: contain` (`.ntn-spy-scroll`, `dm-*`, `ntn-shadow`) never chain. On phones, a scroll-reveals kind is a stack of full-width 312 px frames.
  - Fix:
    - frame.css sets `html, body { overflow: hidden }` and overrides `overscroll-behavior: auto` on stages and inner scrollers.
    - Add a wheel test and a touch-drag test.
- **O5** `brief.md:§8 Frames`, frame.css, e2e: the embed focus contract is not complete (a11y S2-rest 2 and 4). [severity: significant] [domain: accessibility] [kind: **code fix**]
  - Missing:
    - a guaranteed visible focus ring in frame.css, at least 3:1 on the target and on Play, in both stage themes;
    - a Playwright check that Tab enters the frame, reaches the target and then Play, and the next Tab leaves to the rating group;
    - a `.mo-demo:focus-within` outline on the slot, so a sighted keyboard user sees which card's frame holds focus.
  - The full axe scan per embed (§0b.7) covers contrast and names, but not these items.

#### Moderate (follow-up; below significant, above cosmetic)

- **O6** frame.js: the forced end-state mechanism is unverified (motion M-S2 remainder). [severity: moderate] [domain: motion] [kind: **code fix**]
  - Suspend transitions for one frame while `data-mk-end` is set.
  - Confirm by computed style that something changed, and fall back to `rest` if nothing did.
  - Add the coarse-pointer (`hasTouch`, `isMobile`) check.
  - `animations_running_after_report: []` is partial evidence that no fade is still running at report time. It does not show that the 57 `forced` frames differ from rest.
- **O7** `brief.md:§9`, `test/ui-guard-exceptions.ts`: there is no loop guard and no frame.css/frame.js motion guard (a11y S3, motion m-5). [severity: moderate] [domain: motion] [kind: **code fix**]
  - Add to the `MOTION_DEMO_HOST` tests:
    - a grep of embed output for `infinite`, `animation-iteration-count` and `whenVisible` reachable on load;
    - an assertion that frame.css and frame.js add no `transition`, `animation` or `@keyframes`, except the one-frame suspend.
  - The measured counts show no running animations at the current pin. The guard keeps a later pin honest.
- **O8** `OfferForm.tsx:1027-1040`: the save status (`role="status"`) announces "Unsaved changes: n" on every rating arrow-key press (a11y N4, first half). [severity: moderate] [domain: accessibility] [kind: **code fix**]
  - Announce only Saving…, Saved at… and Not saved…, or only the first change to dirty. Update the count silently.
- **O9** `brief.md:§12 Q5`, `05-states` E: the pressed and `aria-disabled` "Show demos without motion" is drawn and built as a solid Rose Madder fill, the loudest mark on the page for a control the person cannot use (D2-M1, a11y m1). [severity: moderate] [domain: design, accessibility] [kind: **design decision**]
  - Keep the ✓ and the pressed state.
  - Use the house `aria-disabled` dashed edge.
  - Tie the reason line with `aria-describedby`.
- **O10** `brief.md:§12 Q6`, kind footer: "Note on your pick" and "Make it my default" do not name the pick (D2-M2). [severity: moderate] [domain: design] [kind: **design decision**]
  - The footer sits about 3,500 px (desktop) or about 10,000 px (phone) from the card where the pick was made.
  - Echo the pick name, for example "Note on your pick, Tint and press (optional)".
- **O11** `brief.md:§12 Q2`: same-site renderer. The frames share the app's `127.0.0.1` renderer (motion m-4). [severity: moderate] [domain: motion] [kind: **code fix** (measure)]
  - `offscreenCheck` measures load (179 frames in 688 ms) but not long tasks during scroll.
  - Measure long tasks with 10 frames entering view at 4× CPU throttle before closing Q2.

#### Cosmetic

- **O12** `brief.md:§12 Q7`: on desktop, Pick reads as a seventh rating chip on the chip row (D2-m1). [design: **design decision**] Give it its own row, or a gap of at least `--space-4`.
- **O13** `brief.md:§12 Q8`: "Picked elsewhere" has no cap (D2-m2). [**design decision**] Show 2 lines plus "+n more".
- **O14** `brief.md:§3 Mobile`: the 44 px coarse-pointer list leaves out several controls (a11y m3). [accessibility: **design decision**] Add the "Make it my default" row, "▸ Source", Copy command, "Note and default ↓" and "Clear pick".
- **O15** `brief.md:§5 Pick, §10 Budget`: Pick's `aria-describedby` points at the budget badge, which holds the rule ids as hidden text (a11y m4). Every Pick would read "max-duration" and similar. [accessibility: **design decision**] Keep the ids in `motion-picks.json` only.
- **O16** frame: Play is named only "Play" (a11y m6). [accessibility: **code fix**] Use `aria-label="Play <option>"` from the host.
- **O17** `brief.md:§5`: the brief does not say how `whenVisible` is disabled (motion m-2). [motion: **code fix**] Do not stub `IntersectionObserver`; the reveals need it. A press-only target must be a native `button`, so that holding Space gives `:active` (a11y N1 rider).
- **O18** `brief.md:§6`: no note that `forced` shows only the hover/focus half of a mixed trigger, for example "Tint and press" (motion m-6). [motion: **design decision**] Add one line.
- **O19** `brief.md:§8` line 380 and `§11` row S2/S3/S5: these still say the axe scope is "open (section 12, question 1)". §12 Q1 is now scroll capture, and axe is settled in §0b.7. [design: **design decision**] Delete or update the two stale pointers.
- **O20** `brief.md:§5, §6 "Demo did not load"`: the brief says "within 8 s of load". The build counts the 8 s only while the frame is loaded **and on screen** (`OfferForm.tsx` 234-237, commit `f7fa2f5`), and unmounts the iframe on timeout. [design: **design decision**] Make the brief match, so visual-qa does not flag it.
- **O21** `brief.md:§5`: say that a timed-out frame is removed, so Tab never enters a dead document. [accessibility: **design decision**] The build already does this; it is the documentation half of the resolved a11y N5 part 3.

**Tally (open):** 0 blocking · 5 significant (O1-O5) · 6 moderate (O6-O11) · 10 cosmetic (O12-O21). By kind: 10 design decisions, 11 code fixes.

## Changes Made

## Remaining Issues

**Design decisions (designer; one owner-facing choice):**
- O1: the Pick toggle model. Choose a constant label with `aria-pressed`, or a changing label without it. This is the only open item that touches the design of record's semantics. It is a one-line brief edit either way.
- O9, O10: the disabled-toggle look and the footer echoing the pick name.
- O12-O15, O18-O21: brief wording edits. No new layout, no new tokens, no new motion.

**Code fixes (lane; tracked in brief §12 Q4 and the ARCH contract):**
- O2: bring "Clear pick" and the touch copy in `OfferForm.tsx` up to revision 3 before visual-qa.
- O3-O8, O11, O16, O17: the frame.js and frame.css contract lines plus their Playwright and guard tests. None of them changes layout or copy.

**Owner:**
- Touchpoints 1 and 2 (rendition and brief sign-off) are still **pending** in `index.yaml`.
- §12 Q3 (fold kinds behind `.fold-panel` when three or more are offered) is the one product question still open.

## Summary

Revision 3 does what step 3 asked: it is now the design of record the build can be checked against.
- All ten D2-S1 contradictions with the lane are gone. Play appears only with `play()`, the target is focusable, the messages and paths match the lane, the theme follows the OS live, the scroll cases are right, the aside has a height limit, and axe and the target are settled.
- The regenerated sheet draws each case honestly.
- The measured case counts (118/57/4 of 179) sit in §6, so AC5's honesty rests on evidence.
- The label-in-name failure is fixed in both the brief and the build.
- "Clear pick" and the touch copy are designed correctly.

No reviewer found a blocking problem in round 2, and revision 3 adds none. The layout, brand use (Rose Madder on actions and thread only, verdigris selection), still chrome and contrast all held from revision 2.

What remains is:
- one semantic choice on the Pick toggle (O1);
- two moderate design polish items (O9, O10);
- brief wording cleanups;
- a set of embed-contract hardening items. These are reduced-play side effects, scroll chaining, the focus ring and Tab test, forced-state verification and the loop guard. They are frame.js, frame.css and test work for the lane, and the brief already lists them.

The build must also catch up to revision 3 on "Clear pick" and the touch copy before visual-qa. None of this needs a redesign or a re-review of the design. Per the verdict criteria (no blocking findings; significant findings documented for follow-up), the design is approved to proceed to visual-qa. O1 should be decided, and O2 fixed, before that gate.

## Verdict

**approved**
