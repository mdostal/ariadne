## Work Report: accessibility critique of the running motion offer page (design-review step 1, implementation target)

- Role: Hive accessibility-specialist. Record type: ui-audit. Standard: WCAG 2.1 AA.
- Target: http://127.0.0.1:3417/motion/offer/ariadne-ui-local-desktop-20261202T144745Z (live, real pinned catalogue `f394dc9`, 6 offered kinds, 60 demo frames).
- Read against: `ui/app/motion/offer/[id]/page.tsx`, `OfferForm.tsx`, `offer.css`, `ui/lib/motion-offer*.ts`, `src/motion/demo-host/frame.{js,css}`, the forced-colours block in `ui/app/globals.css`, and the brief `.pHive/design/motion-offer-page/brief.md` (rev 3 §7 and §8, rev 3.1 O1).
- Mode: audit only. Nothing in the worktree was changed and "Save picks" was never pressed.

**Verdict: `needs_optimization`.** Nothing blocks WCAG 2.1 AA in the default light or dark themes, at 390 px, at 200 % or 400 % zoom, or under reduced motion. There are 2 significant findings:

1. In forced colours (Windows High Contrast), the chosen rating, the pressed Pick and the rating focus ring cannot be seen.
2. On phones, the sticky Save bar partly covers the control that has focus.

There are also 5 minor findings and 3 nits.

## Evidence (how it was checked)

Everything ran in Playwright Chromium. The scripts and their raw JSON and PNG output are in `/pantheon/scratch/ariadne/motion-intake-1228/offer-page/dr-impl/`:

- `a11y-axe.mjs`: axe scans
- `a11y-contrast.mjs`: contrast
- `a11y-keys.mjs light|dark`: keyboard walk
- `a11y-layout.mjs`: mobile, zoom, text spacing, reduced motion
- `a11y-extra.mjs`, `a11y-forced.mjs`, `a11y-forced2.mjs`: frames and forced colours

| Check | Result |
|---|---|
| axe, page with frames excluded (tags wcag2a/aa and wcag21a/aa) | **0 violations** in desktop light, desktop dark, 390 light, 390 dark and desktop reduced motion. Each run passed 29 rules. 52 colour-contrast nodes came back "incomplete" (66 at 390 px): 48 for bgOverlap (the transparent radio laid over each chip), 3 for pseudoContent and 1 for partial obscuring. I re-measured them by hand (computed text colour against the first opaque background) in both themes, with one card picked: **0 below 4.5:1 / 3:1**. |
| axe, embed documents opened directly | 6 documents × light and dark (`kit-bounce`, `h-solid-tint-press`, `h-solid-lift`, `h-outline-ring`, `kit-title-morph`, `new-rows-first-stagger`): **0 violations**. Each document has `lang="en"` and a title of the form "Demo: <option>". None has `[autofocus]`, and focus stays on `body` when the document loads. |
| All 60 embeds at 270 px (a 320 px page's card), light and dark | No sideways scroll in any frame. Every element that can take focus shows a ring; the weakest ring is 5.61:1. |
| Non-text contrast (light / dark) | Focus ring on a card 3.55 / 6.53, on a picked card **3.04** / 5.74, on the page 3.27 / 7.08. Chip and Pick borders 4.29 / 4.91, and 3.67 / 4.31 on a picked card. Pressed Pick border and chosen chip fill 12.54 / 11.98. Demo frame edge and note border 4.29 / 4.91. All pass 3:1. These match the brief's §7 table. |
| Semantics | Title "Motion offer · ariadne-ui · Ariadne", `lang=en`, a skip link to `#main`. Landmarks: header, nav "Primary", main, aside, nav "Kinds on this page", footer. Headings run h1 → h2 (each kind, "Not offered here", "Save picks") → h3 ("Options", "Private", the not-offered lists) → h4 (each option), 78 headings in all, none skipped. Each kind is a `region` named by its heading. |
| Names and states | Each rating is a `group` named "Rate <option> (1 to 5)", with radios "Not rated" and "1 out of 5" to "5 out of 5". Pick is a `button` named "Pick <option>" (WCAG 2.5.3 is met because the name starts with the visible word) with `aria-pressed` and `aria-describedby` pointing at the budget badge. "Clear pick for <kind>" uses `aria-disabled`, and focus stays on it when it is pressed while disabled. The note is labelled "Note on your pick (optional) for <kind>" and described by its counter. The default checkbox is labelled "Make it my default for <kind>" and described by its reason. Frames have `title="Demo: <option>"` and are never `aria-hidden`. Picked is never shown by colour alone: there is a "Picked, not saved" badge, `aria-pressed`, and a summary line. |
| Keyboard walk, 140 Tab stops, light and dark | The order matches brief §8: header → back link → snapshot link → reduced-motion toggle → 8 jump rows → per kind (Source, linked screenshot, "Note and default ↓", Clear pick) → per card (the frame's demo target, then Play if the demo has one, then the rating radio group as 1 stop, then Pick) → "Next: <kind> ↓". **Every stop had a visible 2 px outline, both on the page and inside frames. No stop was off screen and no trap was found.** Tab and Shift+Tab move into and back out of frames, including the 3-stop Play frame `new-rows-first-stagger` (target, Play, out). |
| Interactions | Enter on a jump row focuses its h2 (`tabindex=-1`, `:focus-visible`), and the next Tab moves on inside that section. Focus was still there 2.5 s later, so the late load of the frames did not pull it back. Arrow keys on the radios change the rating, and the status reads "Unsaved changes: 1". Space on Pick sets `aria-pressed=true` and `data-picked`, shows the badge "Picked, not saved", and updates the live summary to "Picked Bounce · outside the budget · not saved". Typing in the note updates "14 of 300 characters". Space ticks the default checkbox. The note and default of a kind with no pick are `disabled`. Save takes focus and its status line has `role=status` (it was not pressed). No `beforeunload` or confirm dialog fired during the walk. |
| Reduced motion (emulated by the OS) | The toggle is `aria-pressed=true` and `aria-disabled=true`, described by "On, because your system asks for reduced motion.", and Space does not change it. All 60 frames loaded with `?motion=reduce`. 56 show the chip "End state shown" with the end-state copy and 4 show "Resting state shown" with the resting copy. All 60 are `ready`, none timed out. While all frames lazy-loaded during a scroll through the page, **no frame took focus**; it stayed on the toggle. With no OS preference, the toggle presses and the frames reload with `motion=reduce`. |
| 390 px phone (touch) | No sideways scroll. 535 controls were measured: every chip, Pick, Clear pick, select and footer link is at least 44 px. The exceptions are listed under m3 and m4. The touch line shows under `(hover: none)`. |
| 200 % zoom (640 × 450) | No sideways scroll. The Save bar is `static` (brief decision 9) and the frame stays 312 px tall without scaling. Every focused stop stayed in view. |
| 400 % zoom (320 × 225) | No sideways scroll. The site header and the Save bar are both `static`. The one box that runs past the right edge is the visually hidden "Save picks" count inside `.mo-save-title`, which is intended and not visible. |
| Text spacing (1.4.12, with line-height 1.5, letter-spacing 0.12em, word-spacing 0.16em, paragraph spacing 2em) | No clipped text and no sideways scroll. |
| Forced colours (emulated) | The picked card's 2 px Highlight outline works. **The chosen chip, the pressed Pick and the chip focus ring fail** (finding S1). |

## Findings

### Significant (should fix before ship; not WCAG 2.1 AA blockers in default modes)

- **S1. Forced colours: the chosen rating number, the pressed Pick label and the reduced-motion toggle's pressed label are unreadable, and the rating focus ring cannot be seen.**
  - Where: `ui/app/globals.css:1752` and `:1753`, with `ui/app/motion/offer/offer.css:126`. The house rule at `globals.css:1744` (`.btn[aria-pressed="true"]`) has the same problem.
  - The labels:
    - These rules set `background-color: Highlight; color: HighlightText`.
    - With `forced-color-adjust: auto`, Chromium paints its Canvas-coloured text backplate behind the label.
    - HighlightText is the same colour as Canvas: white on white in the light scheme, black on black in the dark scheme. The text therefore disappears.
    - Screenshots: `forced-controls-light.png`, `forced-controls-dark.png`, `forced-toggle.png`. The chosen "1" and "Pick" show as blank bars.
  - The focus ring:
    - `offer.css:126` has the same specificity as the forced rule in `globals.css:1753` and loads later, so it wins.
    - Its brass outline colour is then forced to the chip's text colour, HighlightText.
    - Measured: `solid 2px rgb(255,255,255)` on the white Canvas (light) and black on black (dark).
    - In a radio group, focus always sits on the checked chip, so **keyboard focus in the rating group is never visible in forced colours**. That fails 2.4.7 for High Contrast users.
  - This also means the brief §8 forced-colours rule is not met.
  - Fix:
    - Put `forced-color-adjust: none` on `.mo-chip input:checked + span`, `.mo-pick[aria-pressed="true"]` and the house `.btn[aria-pressed="true"]`. The alternative is to drop the fill and use a 3 px `Highlight` outline with `CanvasText` text.
    - Make the forced chip focus rule win, for example `.mo-chip.mo-chip input:focus-visible + span { outline: 2px solid CanvasText; outline-offset: 2px; }`. It needs a colour that differs from the Highlight fill.
- **S2. Phones: the sticky Save bar partly covers the control that has focus.**
  - Where: `offer.css:205`, `html:has(.mo-save) { scroll-padding-bottom: 9rem }`, which is 144 px.
  - At 390 × 844 the bar is **161 px** tall. The Kinds, select and Save row, the status line and the 3-line "This writes motion-picks.json…" note make up that height.
  - The browser scrolls a focused element so it ends at 700 px, but the bar starts at 683 px.
  - Measured: "Note and default ↓", "Clear pick for <kind>" and "Next: <kind> ↓" each have 17 of their 44 px and the lower half of the focus ring under the bar (`m390.png`).
  - This is not "entirely hidden", but the focus ring is clipped and the bar covers about 19 % of the viewport.
  - Fix: either make `scroll-padding-bottom` at least the bar's real height (11 rem, or set from a CSS variable), or take the `.mo-writes` note out of the sticky bar on phones so the bar stays at about 100 px.

### Minor

- **m1. The focus ring on a picked card is at the 3:1 floor.** In the light theme the brass ring on `--verdigris-soft` measures 3.04:1. It passes, but has no margin, as the brief's §7 table also says. Any lighter tint or ring colour would fail 1.4.11. A test should pin these token pairs.
- **m2. Two live regions announce on every edit.**
  - Where: `OfferForm.tsx:848` (each kind's summary, `aria-live=polite`) and `:1044` (Save status, `role=status`).
  - One Pick announces both the summary and "Unsaved changes: n", and every arrow press in a rating group announces "Unsaved changes: n".
  - This is chatty but not a failure; the brief's §12 open question 4 (a11y N4) still applies.
  - Fix: let the status line speak only on Saving, Saved and Failed, and render the unsaved count outside the live region.
- **m3. The default checkbox is a 16 × 16 px target on phones** (`offer.css:157`). The 44 px rule of the brief's mobile addendum (`offer.css:213-217`) does not cover it. The adjacent `<label for>` widens the clickable area, so WCAG 2.1 is met, but the checkbox misses the house 44 px rule. Fix: put the checkbox inside a 44 px min-height label row.
- **m4. The "Source" summary is 38 × 44 px on phones** (`offer.css:48`, `:216`). It has height but no min-width. Fix: add `min-width: 2.75rem`, or padding.
- **m5. On phones, "Picking as" is visually hidden** (`offer.css:204`). The select shows only "owner", with no visible label. Its accessible name is intact, but sighted users lose the context (3.3.2, in spirit). Fix: keep a short visible label such as "As", or put the role inside each option, for example "Picking as owner".

### Nits

- **n1.** The card rank (`OfferForm.tsx:457`, `<span class="card-rank">1</span>`) is read as a bare "1" before the h4. Add hidden text, for example "Rank 1", or `aria-hidden` the number because the list order already gives the rank.
- **n2.** Each card's `<figure>` "On this site (picture only)" (`OfferForm.tsx:408-411`) holds only an `alt=""` image. Screen readers announce an empty figure 60 times. The kind-level linked screenshot already has alt text, so `aria-hidden="true"` on this figure is enough.
- **n3.** The spec line's hidden full easing (`OfferForm.tsx:488`) reads a long `linear(0, 0.21 6%, …)` list aloud for spring options. Consider leaving the full value out of the hidden text.

## Changes Made

- None. This is an audit-only step of design-review. The only file written is this report.

## Remaining Issues

- S1 and S2 are code-level fixes; neither needs a design decision. S1 also touches the house `.btn[aria-pressed]` rule, which is shared beyond this page.
- These were not checked: a real screen reader (NVDA or VoiceOver) and Windows High Contrast on real hardware. Forced colours were emulated in Chromium only.
- Not checked in the live run:
  - The error, refused, no-offer and catalogue-not-fetched states. I reviewed their code; their markup uses `role=alert`, `aria-invalid` and `aria-describedby` correctly.
  - The Save success and failure paths, because Save was not pressed.
- Scroll demos chaining the wheel to the page and timer demos resetting under reduced motion (rev 3.1 O3 and O4) are known limits documented outside this audit.

## Summary

The page is well built for accessibility:

- axe finds no violations on the page or the embed documents, in light, dark, phone and reduced-motion runs.
- Every element that takes focus has a visible ring, the Tab order matches the brief, and frames can be entered and left with no trap.
- Names, states, descriptions, headings and landmarks are correct. The page reflows at 200 % and 400 % zoom and survives text spacing.
- Under reduced motion the toggle state and the copy for all 60 demos are right, and no frame takes focus.

Two significant issues keep the verdict at **`needs_optimization`**:

- S1: forced colours hide the chosen rating, the pressed Pick and the toggle's labels behind the backplate, and hide the rating focus ring.
- S2: the phone Save bar is taller than its scroll padding, so it clips focused controls near the bottom of the screen.

Both fixes are small CSS changes. Neither blocks WCAG 2.1 AA in the default modes.
