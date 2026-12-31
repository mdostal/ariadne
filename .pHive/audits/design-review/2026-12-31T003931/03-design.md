## Work Report: design-review round 2, step 3 (design-critique), motion-offer-page, artifact_target design

Reviewer: ui-designer (Hive design-review, step 3, re-review of brief revision 2). Date: 2026-12-31.
Worktree: `/pantheon/code/worktrees/ariadne/motion-offer-page` (read only, except this file).

**Verdict: `needs_revision`** (narrow: a revision-3 sync pass on the brief and wireframes, with no new layout, no new tokens and no new motion)

Revision 2 fixes the design. Both round-1 design blockers (D-B1 slot, D-B2 end-state honesty) and all six significant items are resolved in substance. The renders show this:
- The pick is now the strongest mark on its card: verdigris wash, thread edge and a "✓ Picked" badge.
- Rose Madder is back on actions, links and the thread only.
- The rating chip uses a neutral ink fill.
- An unsaved state exists, and the pick outcome sits in the kind header.

What keeps this from `approved` is not the layout. The **design of record no longer matches the implementation decisions** the lane made after round 2. Visual-qa will compare the build against this brief and these PNGs. In about ten places they now describe something the lane will not build, or something the lane has already ruled out. Two of the lane's decisions also need a small correction: the Pick label and the touch copy.

### What was read

- `.pHive/design/motion-offer-page/brief.md` (rev 2), `wireframe.txt`, `wireframes.html` (CSS and markup), `v1-views/01-desktop-light.png` and `02-desktop-dark.png` (cropped into tiles to read at full size), `03-mobile-light.png`, `05-states.png`
- `.pHive/brand/brand-system.yaml`, `tokens.json`, and `ui/app/globals.css` (`.badge svg`, `.row[aria-current]`)
- Round 1: `2026-12-31T000201/03-design.md` and `report.md`
- Round 2: `01-accessibility.md` (a11y) and `02-animations.md` (motion)
- `/pantheon/scratch/ariadne/motion-intake-1228/offer-page/ARCH.md`: "Revision after research", "Open decisions settled" and "After design review round 2", taken as given

---

## Round-1 design findings: status

| Round 1 | Status | Evidence / remainder |
|---|---|---|
| **D-B1** slot cannot render | **Resolved** | §0.1, §3 item 5: a fixed 312 px slot (256 stage + 56 Play row), never scaled, full card width. The picture moved below the demo at 6rem. Drawn in every card. Remainder: Play is drawn on every frame (see D2-S1). |
| **D-B2** false "end state"; toggle model | **Resolved** | §0.2, §6: three cases reported by the frame, two honest copies, the case chip outside the frame (`05-states` E). The toggle takes option (b). Press-only demos use `rest`, not the held `:active` I suggested in round 1. That is acceptable because the copy says so. |
| **D-S1** Rose Madder for selection | **Resolved** | §4 key styles, `wireframes.html:119`. In `01-desktop-light` the picked card now outweighs the ink "4" chip on the next card. "Your house default" is a neutral badge. The ✓ on "Fits the budget" is madder, but that comes from the house rule `.badge svg { color: var(--madder-text) }` (globals.css 562), not from this page. No action. |
| **D-S2** Pick model | **Resolved as a model** | `aria-pressed` buttons, `.mo-pick` (not `.btn`). The naming is not finished (D2-S2). |
| **D-S3** unsaved state | **Resolved** | §5 "Unsaved changes", states I and A, `beforeunload` and an in-app guard, "picked, not saved" in the jump list and summary. a11y N4 (live-region chatter) is a scoping refinement. |
| **D-S4** outcome far from card | **Resolved** | The `.mo-summary` in the kind header, "Next: <kind> ↓", and the phone `[Kinds]` in the bar. |
| **D-S5** thumbnails | **Resolved** | A plain `img` per card, one `ScreenshotThumb` per kind. |
| **D-S6** embed contract | **Partly resolved** | Most terms are written in §0.11, §5 and §8. The rest is in a11y S2-rest and motion M-S4. |
| D-M1 … D-M7 | **Resolved** | "▸ Source" details, budget in words, 3 × 2 tiles, the toggle at the aside foot, picks-unreadable as warn (`05-states` C), the quiet `.mo-second` block (7 groups), and "abbreviated in this sheet". |

## Do the lane's round-2 decisions answer steps 1 and 2?

| Round-2 finding | Lane decision (ARCH) | Enough? |
|---|---|---|
| a11y N1 / motion N1: Play missing on CSS-only demos; target not focusable | "Target stays focusable; Play is not the only stop"; "Play shown only for demos that have play()" | **Yes** for the build. The brief and wireframes still say the opposite (D2-S1). |
| a11y N2: Pick label changes | "Pick this" → "Picked", `aria-label` "Pick <name>" kept, re-press un-picks | **No.** The visible "Picked" is not in the accessible name (D2-S2). |
| a11y N3: sticky aside height | `max-height`, `overflow: auto` | **Yes.** Not yet in §3 item 3. |
| a11y open question (a): axe | The page excludes the frames, and the embed gets its own full axe scan | **Yes**, if the exclusion is a named exception (a11y). §12 Q1 still lists it as open. |
| motion M-S1: reduced `play()` steals focus, opens a modal | `focus` made a no-op, `showModal` → `show`, both restored | **Mostly.** Two parts are not covered: muting in-frame live regions during the reduced play, and the 6 s dismiss-timer demos (`new-toasts-undo-timer`), which should count as `rest`. |
| motion M-S2: forced hover end state on touch / reduce pose | Rules copied out of `(hover: hover)`, and `no-preference` rules skipped | **Mostly.** Missing: suspending transitions while `data-mk-end` is set, and checking by computed style that something changed, falling back to `rest` if nothing did. |
| motion M-S3: dark `Canvas`, frozen theme | frame.js follows `matchMedia` live and sets `color-scheme` | **Yes.** §5 and §7 still say "follows the app", with a theme query. |
| motion M-S4: scroll capture | not addressed | **No.** §5 still claims "never captured". |
| a11y N4: live-region chatter | not addressed | **No.** |
| a11y N5: `ready` in every mode, message names, dead frame out of Tab order | not addressed in round 2. ARCH's message is `{type:'ariadne-demo', id, endState}`, posted "under reduced motion". | **No.** |
| a11y S2-rest, loop grep (a11y S3, motion m-5) | partly covered by the full axe scan of the embed | **Partly.** Missing: the Tab-in/Tab-out check, the focus-ring guarantee in frame.css, and the `infinite` / `whenVisible` grep. |

Taking the lane's decisions as given, steps 1 and 2 still have **four uncovered contract items**: M-S4, N4, N5, and the two parts of M-S1. None of them changes the design. All of them are §5 lines plus tests.

---

## Findings (new in round 2)

### Blocking

None.

### Significant

**D2-S1. The design of record contradicts the lane's settled decisions in about ten places, so visual-qa and the implementer would work from a false spec.**
The brief is the artifact `/plugin-hive:visual-qa` compares against (§13). Each place below is cited, with the lane decision it now contradicts:

| Brief / wireframe | Says | Lane (ARCH) says |
|---|---|---|
| §8 "Frames" ("Play is its only stop"), §8 focus order item 4, §12 Q3 ("The brief assumes yes") | the target stays out of the Tab order | the target stays focusable; the frame's stops are the target, then Play when present |
| `wireframes.html` (15 "Play" rows), `03-mobile` right card, `05-states` E "Press" card (labelled "press-only, no play") | Play drawn in every frame | Play only on `play()` options. Keep the 312 px slot and paint the empty row as stage (motion N1) |
| §0.10, §3 item 4, §10 "Touch", `wireframe.txt:125`, `03-mobile` | "Hover demo: on touch, use Play or focus it with a keyboard." | no Play exists exactly when this line shows. The copy is fixed in D2-S3 |
| §5 "Messages from the frame" | `{ ready, reducedCase: "end" \| "rest" }` | `{type:'ariadne-demo', id, endState: played\|forced\|rest}`, posted in every mode (a11y N5) |
| §5 demo host | `src = …/catalogue.html?only=<id>` | `/public/<commit>/embed/<id>[?motion=reduce]` |
| §0.1, §5, §7 "the theme follows the app" | a theme chosen when `src` is set | the frame follows `prefers-color-scheme` live, with `color-scheme` set on `<html>` |
| §6 "Reduced motion, resting state", `wireframe.txt:176-177` | scroll demos show "Resting state shown" | scroll reveals have `play()`, so they report `played` and show "End state shown" (motion m-1) |
| §3 item 3, `wireframes.html:89` | sticky aside with no height limit | `max-height` with `overflow: auto` |
| §12 Q1 (axe), Q3 (target) | open | settled |
| §3 item 9, §5 Pick, §8 names | "Pick this" plus hidden "(<option>)"; pressed reads "✓ Picked" | `aria-label` "Pick <name>"; re-press un-picks. Correct both to D2-S2 |

*Fix:* write revision 3 of the brief. Add a "§0b Round-2 decisions" block, edit the body to match, and close §12 Q1 and Q3. Then regenerate `wireframes.html`, `v1.png` and `v1-views/` with `gen.mjs` / `render.mjs` (§13). Remove Play from the non-`play()` frames (cards 1 and 2, `05-states` E, the mobile card), and leave the 56 px row as plain stage so cards stay aligned.

**D2-S2. Pick naming: the lane's hybrid fails Label in Name (WCAG 2.5.3, level A) and still says "picked" twice.**
In ARCH, the visible text changes from "Pick this" to "Picked", the `aria-label` stays "Pick <name>", and `aria-pressed` is kept. On a picked card:
- The visible word "Picked" is not in the accessible name "Pick Tint and press". A speech-input user who says "click Picked" gets no match.
- A screen reader says "Pick Tint and press, toggle button, pressed", while the screen shows a different word.
- Visually the card already says "Picked" three times: the badge, the button, and the kind summary.

The design as drawn ("Pick this" / "✓ Picked" with a 2 px ink border, `01-desktop-light`, `03-mobile`) is right, so keep the visuals. Fix the semantics. Recommended: a11y N2 option (ii).
- Drop `aria-pressed` and `aria-label`. The accessible name is the visible text plus a hidden suffix: "Pick this: <name>" / "Picked: <name>".
- The kind summary's live region announces the change.
- Pressing "Picked" un-picks it, as the lane decided, and the summary then reads "No pick yet".
- The kind header's "No pick for this kind" becomes a plain **"Clear pick"** button with a hidden " for <kind>". It is `aria-disabled` when nothing is picked, and focus stays on it.

Today it is drawn as an equal-weight button beside "Note and default ↓" even while a pick exists. Its label reads like a status, not an action, which is a Nielsen 2 mismatch. If the lane keeps `aria-pressed`, then the visible label must stay constant ("Pick", with the ✓ and the border as the pressed look), and the badge carries the word.

**D2-S3. The touch copy should state the fact that matters for the decision, not an action the touch user cannot take.**
The lane's line is "…focus it, or open it on a device with a pointer". "Focus it" is jargon, and a tap gives no `:focus-visible`. The line also drops the one thing a person choosing motion needs to know: **this motion never shows to the site's own touch visitors**. That fact is a choosing aid. It fits the D22 spirit of "you choose, informed", and it is the reason the A-S2 copy said "on your site".
*Fix (§3 item 4, §10, the mobile render):* "Hover demo: runs on hover or keyboard focus. A touch screen never shows it, here or on your site." Steps 1 and 2 recommend the same words. Keep the condition: it shows only under `(hover: none)`, when the trigger has hover and there is no `play()`.

### Moderate

**D2-M1. The disabled toggle is drawn as the strongest control on the page.** `05-states` E draws "✓ Show demos without motion" (pressed + `aria-disabled`) as a solid Rose Madder fill. That makes the one control the person cannot use the loudest primary-looking mark on the page, against the brand rule that primary means "solid primary buttons". I endorse a11y m1: keep the ✓ and the pressed state, and use the house `aria-disabled` treatment (the dashed edge, as on "Save picks" in state C and "Saving…" in state H). Tie the reason line with `aria-describedby`.

**D2-M2. The kind footer does not say which pick its note and default belong to.** The footer is still up to about 3,500 px (desktop) or about 10,000 px (phone) below the card where the pick was made (`01-desktop-light` tile 4, `03-mobile`). "Note on your pick (optional)" and "Make it my default for solid buttons" do not name the pick. Echo it: "Note on your pick, Tint and press (optional)". With no pick, show "Pick an option first" as the disabled reason (§5 already has this for the checkbox), and say it once at the top of the footer.

### Minor

- **D2-m1. On desktop, Pick reads as a seventh rating chip.** In `01-desktop-light`, "Pick this" sits on the chip row, right-aligned, with the same 1 px border and similar size as "Not rated" and 1-5. When the row wraps (card 2, with the focus caption) it drops lower and the cards misalign. Put Pick on its own row under the rating group on desktop, as the phone layout already does, or separate it from the chips with a gap of at least `--space-4` and a minimum width. That keeps the decision distinct from the score.
- **D2-m2. "Picked elsewhere" lines can wrap to two entries** (card 2: flayr.app, tools site). That is fine. Cap it at 2 with "+n more" so the quiet block does not grow on popular options.
- **D2-m3. The state-E sheet label and the rendered cases disagree.** The header says "resting state (press-only, no play)", but the drawn "Press" card has Play. This is fixed by D2-S1. It is listed so the regenerated sheet is checked for it.

### Brand check

- No new tokens or colours.
- Rose Madder is used only for Save, links, the thread edge or rule, the topbar tab and the logo (plus the house badge icon, D-S1 row).
- Selection uses the house verdigris idiom.
- Warn tone is used for "outside the budget" and for unreadable picks; crit is used only for a refused offer and field errors.
- Dark mode (`02-desktop-dark`) keeps the same hierarchy.
- The only deviation is the disabled toggle fill (D2-M1).

### Nielsen's 10, quick pass (revision 2)

| # | Heuristic | State |
|---|---|---|
| 1 | Visibility of status | Good: unsaved count, per-kind summary, jump-list states. Refine: live-region scope (a11y N4) |
| 2 | Match with the real world | Good. Gaps: "No pick for this kind" reads as a status, not an action (D2-S2); "focus it" (D2-S3) |
| 3 | User control and freedom | Good: re-press un-picks, Clear pick, `beforeunload` |
| 4 | Consistency and standards | Good: house selected idiom, ink chip, `.badge`. Gap: the disabled toggle fill (D2-M1) |
| 5 | Error prevention | Good: unsaved guard, refused picks never overwritten |
| 6 | Recognition over recall | Good. The footer should echo the pick name (D2-M2) |
| 7 | Flexibility | Good: jump list, phone Kinds link, Next links, CLI `--kinds` |
| 8 | Aesthetic, minimalist | Good: 7 groups per card, quiet block. Minor: three "Picked" marks per card (D2-S2) |
| 9 | Error recovery | Good: field errors, whole-request line, demo did not load |
| 10 | Help | Good: "How this works", why offered, reduced-motion copy |

## Changes Made

None. This was a read-only critique, and the only file written in the worktree is this report. Crops of the tall renders were made under `/pantheon/scratch/ariadne/dr-r2-design-crops/` to read them at full size, and were removed afterwards.

## Remaining Issues

**Brief and wireframe edits (designer, revision 3; no owner decision needed):**
- D2-S1: the sync table above, then regenerate the wireframes and PNGs.
- D2-S2: Pick naming and Clear pick.
- D2-S3: touch copy.
- D2-M1, D2-M2, D2-m1 to D2-m3.

**Contract lines plus tests (lane), still open from steps 1 and 2 after the lane's round-2 decisions:**
- motion M-S4 (no document scroll in the frame, `overscroll-behavior: auto`, honest §5 wording)
- a11y N4 (live-region scope)
- a11y N5 (`ready` in every mode, ARCH message names in the brief, a timed-out frame taken out of the Tab order)
- M-S1 remainder (mute in-frame live regions during the reduced play; dismiss-timer demos count as `rest`)
- M-S2 remainder (suspend transitions, verify by computed style)
- the a11y S2-rest checks (Tab in and out, the frame.css focus ring) and the loop grep

**Owner:** brief sign-off (touchpoint 2) is still pending. Nothing here needs an owner decision.

## Summary

The page's design is now sound:
- The pick is the clearest mark on its card.
- The brand's selection and accent rules hold.
- Unsaved work is visible and guarded.
- The outcome of a pick sits next to the cards.
- The demo slot is drawn as the embed will render it.

No redesign is needed, and none of the round-1 design findings remains open in substance. Revision 2 is not yet the design of record the build can be checked against: in about ten places it contradicts what the lane has settled (the Play row, the focus model, the frame messages, the theme, scroll cases, the aside, the open questions). Two of the lane's own choices need a small correction: the Pick label fails 2.5.3, and the touch copy hides the "never on your site's touch screens" fact. A revision-3 sync pass with a regenerated sheet, plus the four contract lines steps 1 and 2 still lack, should reach `approved`. Verdict: **needs_revision**.
