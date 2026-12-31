## Work Report: design-review round 2, step 1 (accessibility-critique), motion-offer-page, artifact_target design

Reviewer: accessibility-specialist (Hive design-review, step 1, re-review of brief revision 2). Date: 2026-12-31.
Worktree: `/pantheon/code/worktrees/ariadne/motion-offer-page` (read only, except this file).

**Verdict: `needs_revision`** (narrow, with brief edits only and no redesign)

Revision 2 fixes the round-1 blocking item. Rating chips now have a specified, drawn focus ring with a forced-colours twin. It also resolves S4, S5, S6 (thumbnails), S7 and all seven cosmetics in the brief. Every contrast pair in the new §7 table reproduces exactly. Three new significant problems remain, plus the rest of S2. Each is a small brief or wireframe edit:
- the "Play is the frame's only stop" premise is false for CSS-only demos, which leaves hover demos unreachable by keyboard;
- the Pick toggle changes its own label;
- the sticky desktop aside now ends with the only desktop toggle, which can be pushed out of view.

### What was read

- `.pHive/design/motion-offer-page/brief.md` (revision 2), `wireframe.txt`, `wireframes.html` (markup and CSS), `v1-views/03-mobile-light.png`, `05-states.png`
- `.pHive/brand/tokens.css` / `tokens.json`. Contrast was recomputed with the WCAG 2.x formula.
- `.pHive/design/ariadne-ui-g1/mobile-addendum.md` (the 44 px coarse-pointer rule)
- Round 1: `.pHive/audits/design-review/2026-12-31T000201/01-accessibility.md`, `report.md`, and `02-animations.md` (the live probe: "Play is `hidden` for every option without a JS `play()`")
- `/pantheon/scratch/ariadne/motion-intake-1228/offer-page/ARCH.md`, "Revision after research", taken as given

---

## Round-1 findings: status

| Round 1 | Status | Evidence / remainder |
|---|---|---|
| **B1** chip focus invisible | **Resolved** | brief §4 `.mo-chip input:focus-visible + span { outline: var(--focus-ring); outline-offset: var(--focus-ring-offset) }`, §8 forced-colours `Highlight`, drawn on "5" in `05-states.png` E. Chip gap is 6 px (`wireframes.html:147`), so the 2 px ring plus 2 px offset sits in the gap. The offset carries weight: brass on the new `--ink` chip fill is 4.13 light but **2.09 dark**. Keep the gap at ≥ 4 px at the 44 px phone size too. |
| **S1** radio Pick across cards | **Resolved as a model**; new issues in N2 | §5 Pick, §8: one `aria-pressed` button per card, described by its budget badge. |
| **S2** embed accessibility contract / axe | **Partly resolved** | Written: no autofocus, `lang` + `<title>`, frame `title`, no autoplay, no scroll capture, never `aria-hidden`. Missing: see S2-rest below and open question (a). |
| **S3** autoplay / loops | **Mostly resolved** | `whenVisible` is disabled and Play starts demos. Missing: a rule for demos that loop *after* Play (stop within 5 s or a Pause control) and the grep test for `infinite` / `animation-iteration-count`, so a later pin cannot add a loop. Moderate. |
| **S4** toggle under OS reduce | **Resolved** | §5: pressed + `aria-disabled` + "On, because your system asks for reduced motion." Minor items in m1. |
| **S5** outcome not announced | **Resolved**; refinement in N4 | Per-kind `.mo-summary` `aria-live="polite"`, with Pick `aria-describedby` → badge. |
| **S6** tab-stop load / identical links | **Resolved** for thumbnails (plain `<img alt="">`, one linked shot per kind). The demo-target half is reopened by open question (b), and I agree with (b). | |
| **S7** sticky phone bar at zoom | **Resolved** | `@media (max-height: 500px)` static bar (state J). "Picking as" is in the bar. One Save region in the tree. |
| C1 kind names hidden | Resolved in the brief | `wireframes.html:257` still shows "No pick for this kind" with no hidden kind (the wireframe is behind the brief). |
| C2 easing in `title` | Resolved | |
| C3 glyphs spoken | Resolved | |
| C4 "Not rated" chosen | Resolved | Ink fill plus ✓. |
| C5 load detection | Resolved in the brief; see N5 | It conflicts with ARCH. |
| C6 page title | Resolved | |
| C7 thin ring margins | Resolved (noted) | 3.04 on `--verdigris-soft` light. |

## Findings (new or remaining)

### Blocking

None.

### Significant

**N1. Hover and press demos without `play()` have no Play button. With the brief as written, keyboard users cannot reach them, and the touch copy points to a control that is not there (WCAG 2.1.1 Keyboard, 3.3.2 / honest instructions).**
`brief.md` §8 "Frames" ("Play is its only stop"), §8 "Focus order" item 4, §12 Q3 ("the brief assumes yes", meaning the target stays out of Tab order), §3 item 4 / §10 "Touch" ("Hover demo: on touch, use Play or focus it with a keyboard."), and the wireframes, which draw "▶ Play" in every frame, including "Tint and press" (hover, press, CSS-only) in `03-mobile-light.png` and `05-states.png` E.
The round-1 probe found that the catalogue hides Play on every option without a JS `play()`. That covers all CSS-only hover and press demos (46 hover/focus options, plus the hover parts of 8 more). For those options:
- Play does not exist.
- If the target is also taken out of the Tab order, the frame has no stop at all.
- A keyboard user then never sees the motion they are asked to rate.

The touch line appears exactly when there is no `play()`, so "use Play" is false every time it shows.
*Fix:*
- Adopt open question (b) (see below).
- Rewrite §8: the frame's stops are the demo target, then Play when the option has one.
- Draw Play only on options with `play()`.
- Make the touch copy honest. A tap does not give `:focus-visible`, so the keyboard twin will not fire on touch. Suggested copy: "Hover demo: runs on hover or keyboard focus. A touch screen does not show it, here or on your site." This matches the animations specialist's A-S2 wording.
- For press-only demos, the target must be a native `button`, so that holding Space gives `:active`.

**N2. The Pick toggle changes its own label, and re-pressing is not defined (ARIA APG button pattern; WCAG 4.1.2, 2.5.3).**
`brief.md` §3 item 9 ("Pressed, it reads '✓ Picked'"), §5 Pick, §8. `wireframes.html:292` names the pressed button "Picked (Tint and press)", and `:325` names an unpressed one "Pick this (Press)".
- With `aria-pressed`, a screen reader says "Picked (Tint and press), toggle button, pressed". The state is spoken twice and the name changes. The APG says a toggle's label must not change when its state changes. A speech-input user who says "click Pick this" on the picked card gets no match.
- §5 does not say what pressing an already pressed Pick does. A user expects toggle semantics, so pressing it should un-press it.
- "No pick for this kind" is specified as a toggle that is "pressed when nothing is picked". Its pressed state only reflects other buttons, and pressing it again does nothing. That is not a toggle.

*Fix (pick one and write it in §5 and §8):*
- (i), recommended: keep `aria-pressed`. Use a constant visible "Pick", with the accessible name "Pick <option>". Show the pressed look with the 2 px ink border and an `aria-hidden` ✓. The card head's "✓ Picked" badge already carries the words. Pressing a pressed Pick un-picks it.
- (ii): drop `aria-pressed`. Use a plain button whose text changes from "Pick <option>" to "Picked: <option>". The kind summary's live region announces the change.

For both options, make "No pick for this kind" a plain button, "Clear pick for <kind>", that is `aria-disabled` when nothing is picked, with focus kept on it.

**N3. The sticky desktop aside has no height limit, and revision 2 moved the only desktop "Show demos without motion" toggle to its foot (WCAG 2.4.7, 1.4.10 spirit).**
`brief.md` §3 item 3 ("sticky at `top: 4.75rem`", "the toggle sits at the foot of the aside on desktop"). `wireframes.html:89` `.mo-jump{position:sticky;top:4.75rem}`, with no `max-height` or `overflow`.
With three offered kinds, the aside is three eyebrows, six 44-52 px rows, the toggle and the gaps, about 530 px. It grows by about 52 px per extra offered kind.
- A 1366×768 laptop at the common 125 % scaling gives about 1093 × 510 CSS px. That is desktop layout (> 720 px wide) but not short enough for the 500 px phone-bar rule.
- A sticky box taller than the space under the top bar keeps its foot clipped until the end of the page. The Save entry and the toggle are off-screen. A keyboard user who tabs to the toggle has focus on something they cannot see, because scrolling the page does not move a stuck box.

*Fix:* `.mo-jump { max-height: calc(100dvh - 4.75rem - var(--space-4)); overflow-y: auto }`. Its links are focusable, so Tab scrolls the box. Add `@media (max-height: 40rem) { .mo-jump { position: static } }`. Or put the toggle at the top of the aside.

**S2-rest. The embed contract is still missing four items** (round-1 S2, carried into open question (a)):
1. The embed document has no keydown handler that swallows Tab or Escape, and calls no `focus()` on load. Stripping `autofocus` attributes does not cover script focus.
2. The host's `/host/frame.css` guarantees a visible focus ring, 3:1 against the stage, on the target and on Play in both stage themes. Today §8 says only "drawn by the embed document".
3. Stage and Play contrast in the catalogue's own palette, light and dark: 4.5:1 for text and 3:1 for UI. This is outside `tokens.json`, and the §7 table does not cover the frame's content.
4. A Playwright check from the parent: Tab enters the frame, reaches the target and Play, and the next Tab leaves to the next parent control (the picture is not focusable, so the next stop is the rating group).

Also, still not specified and wanted (moderate): `.mo-demo:has(iframe:focus)` / `:focus-within` outline on the slot, so a sighted keyboard user sees which card's frame holds focus. The iframe is the parent's `activeElement`, so this matches cross-origin.

### Moderate

**N4. Live-region chatter.**
- The save status (`wireframes.html:441`, `:736`) is `aria-live="polite"` and holds "● Unsaved changes: n". Arrow keys in a rating group change the rating on every press, so each press can announce a new count on top of the kind summary.
  *Fix:* only Saving…, Saved at… and Not saved… go in the live region. Update the dirty count silently, or announce only the first change to dirty.
- `aria-live` sits on the whole `.mo-summary` box, which contains the "Note and default ↓" link and the No-pick button (`wireframes.html:255-257`).
  *Fix:* put `aria-live="polite" aria-atomic="true"` on the summary `<p>` only, and do not announce the state applied on load.

**N5. The brief and ARCH disagree on the frame messages, and the failure state stays focusable.**
- The brief (§5) says `{ ready, reducedCase: "end"|"rest" }` with `src … catalogue.html?only=`. ARCH says `/public/<commit>/embed/<id>?theme&motion=reduce`, and frame.js posts `{type:'ariadne-demo', id, endState: played|forced|rest}` under reduced motion.
- If frame.js posts only under reduced motion, every frame under normal motion times out to "The demo did not load". The `ready` message must be posted in every case. The brief must use ARCH's names, and the listener must check `event.source` and `type`.
- On timeout, remove the iframe, or make it `tabindex="-1"` inside an `inert` wrapper. Otherwise Tab enters a broken document that is still titled "Demo: …".

### Minor

- **m1.** Toggle under OS reduce: tie "On, because your system asks…" to the button with `aria-describedby`. `05-states.png` E draws the pressed and disabled toggle as a full Rose Madder fill, which looks like an active primary control. Use the house `aria-disabled` treatment (pressed ✓ kept, dimmed or dashed edge).
- **m2.** The phone bar's `[as owner ▾]` select needs a programmatic label "Picking as". The visible "as" is in that name, so 2.5.3 holds.
- **m3.** The 44 px coarse-pointer list in §3 Mobile names chips, Pick and footer links. Add the "Make it my default" checkbox row (`.mo-check` is `min-height: 1.5rem`, `wireframes.html:160`), "▸ Source", Copy command, "Note and default ↓" and the No-pick button (mobile addendum `targets-44-coarse`).
- **m4.** Pick's `aria-describedby` points at the budget badge, and §10 puts the rule ids in that badge's hidden text. Every Pick would then read jargon such as "max-duration". Keep the ids out of the described element (for example, keep them in `motion-picks.json` only).
- **m5.** The picked-card wash on the card is 1.17 light and 1.14 dark, so it is not a cue by itself. The thread edge, the "✓ Picked" badge and the button carry it, so this passes 1.4.1. Never drop the badge.
- **m6.** Optional: the in-frame Play is named only "Play". The frame `title` gives context. `aria-label="Play <option>"` from the host is better.

### Contrast check (recomputed from `tokens.css`)

All revision 2 pairs reproduce. Light / dark:

| Pair | Light | Dark | Use |
|---|---|---|---|
| ink on verdigris-soft | 12.54 | 11.98 | picked card text |
| steel-text on verdigris-soft | 4.78 | 5.56 | eyebrows in a picked card |
| field-border on verdigris-soft | 3.67 | 4.31 | chips and Pick in a picked card |
| focus-ring on verdigris-soft | 3.04 | 5.74 | ring in a picked card (thin margin, passes) |
| thread on verdigris-soft | 5.89 | 6.16 | picked edge |
| paper-raised on ink | 14.67 | 13.62 | chosen chip text |
| focus-ring on paper-raised / paper | 3.55 / 3.27 | 6.53 / 7.08 | ring |
| field-border on paper | 3.95 | 5.32 | frame edge, unchosen chip edge |
| **focus-ring on ink** | 4.13 | **2.09** | must never touch: the 2 px offset plus the ≥ 4 px chip gap are required |
| verdigris-soft on paper-raised | 1.17 | 1.14 | the wash is not a cue alone (m5) |

The brand palette creates no text-contrast failure on this page. The frame's inner palette is unverified (S2-rest 3).

## Open questions: recommendations

**(a) Axe scans the page with the demo frames excluded, and the embed document gets its own smaller check (lang, title, named Play, no autofocus). Agree in structure, not in size.**
- Excluding the frames from the page scan is reasonable: 20-30 frames, nondeterministic catalogue markup. It must be a **named exception** in the test, with a reason and a pointer to the embed test, never a silent `exclude`.
- The frames are still part of the page for WCAG conformance. So the embed check cannot be just four assertions. Run the **full axe rule set** on the embed document, which is small and cheap. Cover at least one option per trigger type (play, hover/focus, press, scroll, private), in light and dark, with and without `motion=reduce`. That gives contrast, names and `lang` for free.
- Add the non-axe checks: no autofocus and no script focus on load; Tab in and out from the parent (S2-rest 4); a visible focus ring on the target and Play; no Tab or Escape trap; no loop on load (grep `infinite`, `animation-iteration-count`, `whenVisible`).

**(b) The demo target inside the frame stays focusable, as the keyboard twin of hover. Agree: it is required, not optional (see N1).**
Conditions:
- The target has an accessible name.
- Activating it does nothing beyond the demo: no navigation, no submit.
- It shows the brass-equivalent focus ring (S2-rest 2).
- A press demo's target is a native `button`.
- A target that is not natively focusable gets `tabindex="0"` only when focusing it shows something. frame.js already clones the hover rules for the reduced-motion end state, and the same clone can apply on `:focus-visible`. Otherwise leave it out and say "hover only" honestly.
- Update §8 focus order (target, then Play when present), §12 Q3, the touch copy, and the wireframes (Play only on `play()` options).
- This costs one Tab stop per card. The total stays near round 1's target of about 6-7 per card.

## Changes Made

None. This was a read-only design critique. The only file written is this report.

## Remaining Issues

Brief and wireframe edits for the ui-designer (no owner decision needed, except accepting (a) and (b)):
- N1: §8, Q3, touch copy, Play drawn only on `play()` options.
- N2: Pick label and re-press semantics; No-pick as a plain "Clear pick" button.
- N3: height limit on the sticky aside, or move the toggle.
- S2-rest: four contract lines, plus the focus outline on the slot.
- N4: live-region scope.
- N5: align with ARCH message names, `ready` always sent, broken frame taken out of Tab order.
- m1 to m6.

## Summary

Revision 2 is a real improvement. The round-1 blocking chip-focus failure is fixed and drawn. The Pick radio group is gone, the reduced-motion toggle is honest, outcomes are announced in the kind header, thumbnails no longer multiply links and motion, and the phone bar stops being sticky at zoom. All contrast pairs reproduce. Three new significant gaps remain:
- The brief assumes Play exists in every frame, but the pinned catalogue hides it on CSS-only demos. Taking the target out of Tab order would lock keyboard users out of the hover demos, and the touch line points to a missing button.
- The Pick toggle changes its own label.
- The sticky aside can push the only desktop toggle out of view at common laptop zoom.

With four missing lines in the embed contract, these are all brief edits. Accept (a) with a full axe run on the embed document, and accept (b) as required. Verdict: **needs_revision**.
