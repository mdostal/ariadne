## Work Report: design-review step 3 (design-critique), motion-offer-page, artifact_target design

Reviewer: ui-designer (Hive design-review, step 3). Date: 2026-12-31.
Worktree: `/pantheon/code/worktrees/ariadne/motion-offer-page` (read only, except this file).

**Verdict: `needs_revision`**

The layout and the information architecture are right, so no redesign is needed. The page has a header of run facts, a "how this works" notice that states D22/D24 in one sentence, a sticky jump list, one section per kind, the not-offered lists with the CLI route, and Save at the end. It reuses the house shell and components, adds no tokens and no chrome motion, and the copy is plain and honest: "advice", "a pick changes no check", "nothing was written". The states table is complete. The problems are three:
- The demo slot is drawn as something the embed cannot render.
- The reduced-motion promise is still not literal for some options.
- Selection and accent use break the brand and weaken the page's main decision (the pick).

There are also gaps in system status (unsaved work) and in the distance between a pick and its footer. Steps 1 and 2 are not repeated here. Where I take a side on one of their open choices, I say so.

### What was read

- `.pHive/design/motion-offer-page/brief.md` (including "Answers to the open questions"), `wireframe.txt`, `wireframes.html` (CSS), `v1-views/01-desktop-light.png`, `02-desktop-dark.png`, `03-mobile-light.png`, `05-states.png`
- `.pHive/brand/brand-system.yaml` and `tokens.json`, plus `ui/app/globals.css` for the house selection idiom
- The story `motion-offer-page.yaml`, `docs/decisions.md` D22 and D24, and `/pantheon/scratch/ariadne/motion-intake-1228/offer-page/ARCH.md`
- Prior steps `01-accessibility.md` and `02-animations.md`, and the implementation lane's notes on embed mode and reduced motion

### Do the lane notes answer the prior findings?

| Prior finding | Lane note | Enough? |
|---|---|---|
| A-B1 header in frame, CORS | Embed mode shows the stage and Play only, the header/nav/footer are hidden, other options are stripped server-side, and `ACAO: *` is sent | **Mostly.** Slot size and Play placement are still not specified, and the wireframe still draws a 16:10 box with Play overlaid (D-B1). |
| A-S4 cost, dark flash | Small per-option document; the stage is dark when the app is dark | **Mostly.** The embed root also needs `color-scheme: light dark` (or the scheme set server-side), or the canvas around a dark stage flashes white. |
| A-B2 end state | `play()` when the demo has one; otherwise a forced end-state class built from the hover/focus rules | **Partly.** This covers JS demos and hover/focus demos. It does not cover press-only CSS demos (`:active`), change or scroll triggers, or private demos (D-B2). |
| a11y S4 / A-S1 toggle against OS reduce | not addressed | **No** (D-B2) |
| a11y S2/S3, A-S5 frame contract (no autofocus, no Tab trap, focus ring, `lang`/`title`, no autoplay including `whenVisible`, scroll capture) | not addressed | **No** (D-S6) |

---

## Findings

### Blocking

**D-B1. The demo slot, the page's main element, is drawn at a size and layout the embed cannot produce.**
`brief.md` §3 "Option card" item 5 ("aspect-ratio: 16/10", "Play/Replay is inside the frame"), `wireframes.html` `.mo-demo`, and every card in `v1-views/01`, `02`, `03` (Play overlaid at the bottom right of a 16:10 box).
At the desktop slot width (2fr of a card in a 2-up grid, about 290 px), 16:10 is about 180 px tall. The pinned stage is 256 px tall with Play below it (A-B1), and "Replay" does not exist. Embed mode removes the header but does not make the stage fit. The result is a clipped Play, or a scaled demo that misreports its own spec line. The design of record has to show what will ship, because visual-qa will compare against it.
*Fix:*
1. §3/§5: the slot is a fixed height that fits the stage plus Play (for example `min-height: 17rem` on desktop, the same at full width on phone), never `transform: scale`/`zoom`. The embed stage fills the frame width, with Play under the target inside the frame.
2. Change the media row so the "On this site" crop matches the slot height (a 10:16 crop at 1fr becomes about 17rem tall, which is fine), or stack it below the demo when the card is narrower than about 34rem.
3. Redraw the demo slot in `wireframe.txt` A/B/E and `wireframes.html` with Play below the target, and remove "Replay" from §3.

**D-B2. Reduced motion: the card still claims "this shows the end state" for options the host cannot put in an end state, and the toggle model is undecided.**
`brief.md` §6 "Reduced motion", §10 copy, `05-states.png` panel E (an "End state" chip drawn inside the frame), story AC5, and a11y S4 / A-S1.
The lane's forced class comes from hover/focus rules. A press-only option such as "Press" ("on press", its squash on `:active`) has no `play()` and no hover rule, so under reduced motion it shows the rest state under a card that says "end state". The same applies to change and scroll triggers without `play()`, and to private demos. The "End state" chip in panel E is not drawn by the catalogue or the host.
*Fix (write it in §5/§6):*
- **Per-trigger rule.** If the option has `play()`, run it. Otherwise, for hover/focus, force the hover/focus end state. For press, force the `:active` end state (held pressed). If the host can derive no end state, say so in different copy: "Reduced motion is on: this demo changes at once, without moving. <reducedMotion>". The host tells the page which case applied (embed `postMessage` or a per-option flag computed server-side), and the card copy follows it. That keeps AC5 true where it can be and honest where it cannot.
- **The chip.** Draw "End state" as a caption under the frame, outside it, only when an end state is actually shown. Delete it from the frame in panel E.
- **Toggle.** Adopt a11y S4 option (b), as A-S1 recommends. Under an OS reduce setting the toggle starts pressed and `aria-disabled`, with the reason "Your system asks for reduced motion". Delete the "un-press to watch a demo play once" promise in §5.

### Significant

**D-S1. Brand deviation and weak hierarchy: the pick is the quietest of the page's Rose Madder marks.**
`brief.md` §5 "Pick" (`data-picked`: a 1 px thread ring), §3 item 1 ("Your house default" on `--madder-soft`), `wireframes.html` 108, 110, 137 (the chosen rating chip filled with `--btn-solid-bg`), and `v1-views/01-desktop-light.png`.
On one card, Rose Madder marks five different things: the picked ring, the house-default label, the chosen rating chip, links, and (on the page) Save. In the 1440 render, card 2's filled "3" chip is visually heavier than card 1's picked ring. A scan of ten cards finds ten solid madder squares (ratings) before the one card that is picked.
This breaks the brand on three points:
- `brand-system.yaml`: primary is for "solid primary buttons, links, the active tab, the thread", and a chosen rating is none of those.
- `primary_soft` is "Not for selection (that is verdigris_soft)".
- The app's existing selected idiom is `.row[aria-current] { background: var(--verdigris-soft); box-shadow: inset 3px 0 0 var(--thread) }` (globals.css 1144).
*Fix:*
- **Picked card:** use the house selected idiom. The card head gets a `--verdigris-soft` band, the card gets a 3 px inset thread edge on the leading side (plus the existing 1 px border), and the head carries a "✓ Picked" badge (word plus icon, as in the jump list). This makes the decision the strongest mark on the card and keeps it out of the data and status colours.
- **Chosen rating chip:** use an `--ink` fill with `--paper-raised` text (14.67:1 / 13.62:1). This is a neutral "chosen" mark, not a primary action. Keep a11y B1's 2 px focus offset so the brass ring never touches the fill (brass on dark-mode ink fails).
- **"Your house default":** keep the words, but on `--neutral-state-bg` with `--ink-soft` text (6.98 / 7.84, pairs already in the table), or as a plain `.tag`. It is a label, not a selection or a brand callout.
- Update the forced-colours list and the contrast table to match.

**D-S2. Choose the Pick control model now. I take a11y S1's buttons.**
`brief.md` §5 "Pick", §8. A native radio group that spans ten cards gives one Tab stop. Its arrow keys also re-pick across whole cards, re-targeting "Make it my default" and the out-of-budget notice (a11y S1). For a page whose job is "choose one", a control that can be changed by stray arrow presses is the wrong mental model.
*Fix:* each card has `<button type="button" aria-pressed>` with the label "Pick" and hidden text "<option name>". It reads "✓ Picked" when pressed, and at most one per kind is pressed. Use the still `.mo-pick` look, never `.btn`, so there is no sweep beside the demos and focus does not look like Picked (A-M1). The footer's "No pick for this kind" radio becomes a "Clear pick for <kind>" button, shown only when something is picked. Update §8's focus order to match.

**D-S3. No unsaved-changes state: the page can silently lose a whole session of work (Nielsen 1, visibility of status; 5, error prevention).**
`brief.md` §5 "Save" and §10. The phone render shows "· not saved", but the brief defines no rule for it. After a save, "✓ Saved at 14:05" stays on screen while the person keeps rating and picking, so it becomes false. Leaving through the back link, the topbar or "Go to…" discards up to 30 ratings, 3 picks and 3 notes without a word. The jump list shows "✓ Picked" for a pick that was never saved.
*Fix (spec in §5 and the states table):*
- Track a dirty count against the last load or save.
- The save status reads "Unsaved changes: n", and replaces "Saved at…" on the first change after a save.
- The jump list's Save entry and the phone save bar show the same words.
- When dirty, add a native `beforeunload` prompt, plus a guard on in-app navigation.
- A kind whose pick differs from the saved one shows "Picked, not saved" in the jump list.
- With a refused picks file (saving off), say up front "Changes here cannot be saved" next to the controls, not only in the top panel.

**D-S4. The pick and its footer are far apart: the note, the default and the out-of-budget notice sit after up to 12 cards.**
`brief.md` §3 "kind footer", `v1-views/01` (footer about 1,250 px below card 1 with only four cards drawn, so about 3,500 px with ten cards plus private ones) and `03-mobile-light.png` (about 830 px per card on a phone, so about 10,000 px per kind). The person decides on a card, then has to scroll through every remaining card to write the note or set the default, and on a phone they cannot see the outcome (a11y S5 covers announcing it; this is about seeing it).
*Fix:*
- Add a one-line pick summary under each kind's "Why it is offered": "Your pick: Tint and press · ✓ fits the budget · Note and default ↓" (a link to the footer). Make this the per-kind live region a11y S5 asks for. The footer stays where it is.
- Phones have no sticky jump list. Add a "Kinds" link in the sticky save bar that returns to the `<details>` jump list, and end each kind section with "Next: <kind> ↓".

**D-S5. Endorse step 1 S6 and step 2 A-S3, within the story's limit.** The story asks for "the site's screenshot of the element kind beside the neutral demo", so the per-card crop stays, but as a plain `<img alt="">`, not `ScreenshotThumb`. One linked "Open state" thumbnail remains per kind. That removes ten identical links, the card hover fade that fights the picked state (worse once D-S1 adds the verdigris band) and the ten lifting, panning thumbnails. No further critique from me.

**D-S6. The embed contract still lacks its accessibility and no-autoplay terms.**
The lane notes cover what embed mode shows, but not the rules from a11y S2/S3 and A-S5. Write them into §5 as the embed contract, verified on the pinned tag:
- no `autofocus`, no focus on load, no Tab or Escape trap
- a visible focus ring on Play and on the target
- `lang` and a `<title>`
- Play named "Play <option>"
- no motion until the person acts, including `whenVisible` demos
- scroll demos start revealed, so the wheel is not captured on load
- stage contrast in both themes
- a decision on whether the axe gate scans the frame, as a named exception if not

These are brief edits, not design changes. They are listed here because the lane notes are being taken as the answer, and these terms are missing from them.

### Minor

- **D-M1. Raw field ids in user copy.** `v1-views/01`: "Why it is offered: … (contrast.json ActionFill)", "(Control.groupId)", "(graph.states: 14)". §10 already gives plain words, and the brand voice is "Plain words, short sentences". Drop the parenthesised source, or put it in visually hidden text or a `<details>` "Source".
- **D-M2. Budget words differ between badge and footer.** The card badge shows rule ids in mono ("max-duration, scale-range"), while the footer gives words ("longer than 320 ms"). Show the words in the badge, as the footer does, and keep the ids for the spec line or a hidden suffix. The person compares cards by the badge.
- **D-M3. Orphan fact tile.** At 1440 the six tiles wrap 5 + 1 ("Private entries" alone). Use a fixed 3 × 2 grid on desktop (the phone already uses 2 columns).
- **D-M4. The "Show demos without motion" toggle is only at the top.** On desktop, repeat it (the same single control, moved) at the foot of the sticky jump aside, so it can be reached deep in a long page. On phones it stays at the top.
- **D-M5. Refused picks uses the crit treatment for a state that still works.** Panel C shows "Your saved picks could not be read" in the same crit panel as "could not read the offer". The page still works, so use the warn `.notice` for picks and keep crit plus `role="alert"` for the refused offer, so the two read differently at a glance.
- **D-M6. Card density.** A card carries about ten groups (head, badges, sees, spec, demo, crop, picked elsewhere, panel, rating, pick), against the 7-group guide. Keep them all, since D24 wants history visible, but set the spec line and the history `dl` in a quieter secondary block (steel text, smaller gap) so the eye goes name, then demo, then decision. The D-S1 change does most of this already.
- **D-M7. The sheet title says "two kinds folded".** Answer 7 keeps every section open. Retitle `v1-views/01` to "two kinds abbreviated in this sheet", so visual-qa does not expect folds.

### Nielsen's 10, quick pass

| # | Heuristic | State |
|---|---|---|
| 1 | Visibility of status | Gap: dirty state (D-S3), pick outcome far away (D-S4) |
| 2 | Match with the real world | Good. Small gaps: raw field ids and rule ids (D-M1, D-M2) |
| 3 | User control and freedom | Fix: arrow keys re-pick (D-S2), no clear-pick button |
| 4 | Consistency and standards | Gap: selection colour against the house idiom (D-S1) |
| 5 | Error prevention | Gap: leaving loses work (D-S3). Good: refused picks are never overwritten |
| 6 | Recognition over recall | Good: history, budget and "why offered" are shown beside each option |
| 7 | Flexibility | Good: jump list, CLI `--kinds` route, Copy command |
| 8 | Aesthetic, minimalist | Mostly. Accent overload (D-S1), card density (D-M6) |
| 9 | Error recovery | Good: field errors, whole-request lines, nothing written |
| 10 | Help | Good: "How this works" and the "why offered" lines |

## Changes Made

None. This was a read-only critique. The only file written is this report.

## Remaining Issues

- **Owner / AC wording:** D-B2's honest fallback copy for options with no derivable end state. AC5 stays literal wherever the host can show an end state.
- **Catalogue or embed side:** D-B1 stage sizing with Play inside the frame, and the D-S6 contract terms.
- **Brief edits the designer can make directly:** D-B1 (slot and redraw), D-B2 (per-trigger rule, chip, toggle (b)), D-S1 to D-S5, and D-M1 to D-M7. Then regenerate `wireframes.html`, `v1.png` and `v1-views/`.

## Summary

The page's structure, reuse, copy and states are sound, and it carries D22/D24 into the UI faithfully. It is not ready to implement against:
- The demo slot is drawn in a form the embed cannot produce (D-B1).
- The reduced-motion "end state" promise and the toggle model are still not settled for every trigger (D-B2).
- The pick, the page's one decision, is visually quieter than the ratings, and its colour use departs from the brand's selection rule (D-S1).
- The radio model lets arrow keys re-pick (D-S2).
- Unsaved work can be lost silently (D-S3).
- The pick's footer is thousands of pixels from the card (D-S4).

All of these are brief and wireframe revisions, not a new layout. Verdict: **needs_revision**.
