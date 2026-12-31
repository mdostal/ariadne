## Work Report: Design Review — 2026-12-31T065007

- Story: motion-offer-page. Target: `implementation`. Record type: `ui-audit`. Verdict vocabulary: `passed | needs_optimization | needs_revision`.
- Artifact reviewed: the running offer page at http://127.0.0.1:3417/motion/offer/ariadne-ui-local-desktop-20261202T144745Z (pinned catalogue `f394dc9`, 6 kinds, 60 cards, 60 demo frames), the code in `ui/app/motion/offer/{[id]/page.tsx,OfferForm.tsx,offer.css}`, `ui/app/globals.css`, `ui/app/motion.css`, `src/motion/demo-host/frame.{js,css}`, against brief `.pHive/design/motion-offer-page/brief.md` (rev 3 and 3.1) and `.pHive/brand/`.
- Participants:
  - Step 1: accessibility-specialist, ran: `01-accessibility.md` (`needs_optimization`: 2 significant, 5 minor, 3 nits).
  - Step 2: animations-specialist, ran: `02-animations.md` (`needs_optimization`: 1 minor, 1 optimization, 3 nits).
  - Step 3: ui-designer critique, ran: `03-design.md` (`needs_optimization`: 2 significant, 7 minor, 3 nits).
  - Step 4: ui-designer synthesis: this report.
- Build note: steps 1 to 3 audited build `2b86ed3`. Commit `3443255`, made after the audit, addresses a11y S1, S2, m2, m3, m4 and motion M1. These are listed under Remaining Issues as "fixed in 3443255, pending re-check". They are not open, and they are not confirmed either: nobody has re-run the checks on `3443255`. File and line references below are to `2b86ed3`.
- Merge rules: a11y S2 and design D9 are the same Save bar but different fixes, so they stay separate. Motion n3 and design D8 are the same band, merged into D8. Specialist "minor", "optimization" and "nit" map to `cosmetic`. Specialist "significant" maps to `significant`. No finding was rated blocking by any step, and none is raised to blocking here.
- Each finding is tagged with its kind of fix: `[fix: code]`, `[fix: owner decision]`, `[fix: lane decision]`, or `[fixed in 3443255, pending re-check]`.

## Findings

### Blocking

- None.

### Significant

- `ui/app/globals.css:1744,1752-1753` + `ui/app/motion/offer/offer.css:126` — (a11y S1) In forced colours, the chosen rating number, the pressed Pick label, the pressed reduced-motion toggle and the house `.btn[aria-pressed="true"]` disappear. HighlightText sits on Chromium's Canvas backplate, white on white or black on black. The rating focus ring is also forced to HighlightText, so keyboard focus in a rating group cannot be seen (WCAG 2.4.7 for High Contrast users, brief §8). [severity: significant] [domain: accessibility] [fixed in 3443255, pending re-check]
- `ui/app/motion/offer/offer.css:205` — (a11y S2) On a 390 × 844 phone the sticky Save bar is 161 px tall, but `scroll-padding-bottom` is 144 px (9 rem). The focused "Note and default ↓", "Clear pick" and "Next ↓" each have 17 of their 44 px, and half their focus ring, under the bar. [severity: significant] [domain: accessibility] [fixed in 3443255, pending re-check]
- `ui/app/motion/offer/OfferForm.tsx:407-412` + `offer.css` `.mo-crop` — (design D1) The per-card "On this site (picture only)" image is the same top 6 rem of the full-page screenshot on every card of a kind. For buttons, that is Ariadne's own "Crawl progress" header, not the element the caption names. So the comparison the brief promises in §1 never happens. It costs about 120 px per card (about 600 px per kind), and in dark mode it puts 60 bright light-theme strips between dark stages. The data has no element box to crop to (`ui/lib/motion-offer*.ts` has no rect). [severity: significant] [domain: design] [fix: owner decision — (a) drop the picture now, card goes from 7 groups to 6, or (b) crop to the element's box once the crawl sample has one; either way edit brief §3 item 7]
- `ui/app/motion/offer/` page layout — (design D2) On real data the page is too long to compare options, which is its one job. Desktop: 28,207 px, the first demo at 1,115 px (below the fold), at most 2 demos in view, about 4,500 px per kind. Phone: 60,313 px, the first demo after 2.8 screens, about 12 screens per kind. The brief sized the page for three kinds; this snapshot offers six (brief §12 q3). [severity: significant] [domain: design] [fix: code for D1 (a), a 2-line "+n more" cap on "Picked elsewhere" (D2-m2) and a shorter Private tile (D4); fix: owner decision for folding each kind into a disclosure, first open and the rest closed, with frames loaded only on open]

### Cosmetic

- `ui/app/motion/offer/OfferForm.tsx` `reducedCase()` + card figure — (motion M1) Under reduced motion, each frame moves 4 px when its chip arrives and the next card row moves 55 px when the copy line appears, about 1.0 to 1.4 s after load. The user did not cause these jumps, and they happen in the mode that asked for stillness. Three layout-shift entries of about 0.009 each. [severity: cosmetic] [domain: motion] [fixed in 3443255, pending re-check]
- `ui/app/motion/offer/OfferForm.tsx:848,1044` — (a11y m2) Two live regions speak on every edit. Each kind's summary and the Save status both announce, and every arrow press in a rating group reads "Unsaved changes: n". [severity: cosmetic] [domain: accessibility] [fixed in 3443255, pending re-check]
- `ui/app/motion/offer/offer.css:157` — (a11y m3) On phones the default checkbox is a 16 × 16 px target, below the house 44 px rule. WCAG 2.1 is met because of the adjacent label. [severity: cosmetic] [domain: accessibility] [fixed in 3443255, pending re-check — the commit makes the box 24 px; the re-check must confirm the label row gives a 44 px hit area]
- `ui/app/motion/offer/offer.css:48,216` — (a11y m4) On phones the "Source" summary is 38 × 44 px, with no min-width. [severity: cosmetic] [domain: accessibility] [fixed in 3443255, pending re-check]
- `ui/app/motion/offer/offer.css` focus ring on `--verdigris-soft` — (a11y m1) In light mode the focus ring on a picked card measures 3.04:1, just above the 3:1 floor. Any lighter tint or ring colour would fail WCAG 1.4.11. [severity: cosmetic] [domain: accessibility] [fix: code — a test that pins the brief §7 token pairs]
- `ui/app/motion/offer/offer.css:204` — (a11y m5) On phones the "Picking as" label is visually hidden, so the select shows only "owner" with no visible context. [severity: cosmetic] [domain: accessibility] [fix: code — a short visible "As", which fits once D9 slims the bar]
- `ui/app/motion/offer/OfferForm.tsx:883` — (design D3) The outside-budget line says "It is saved and marked as outside the budget" next to "not saved". [severity: cosmetic] [domain: design] [fix: code — "If you save it, it is marked as outside the budget. It changes no check." and the matching edit to brief §3 and §10]
- Private entries tile (fact tiles) — (design D4) The tile shows a developer error: the commit hash, a script path and an env var. That is 5 lines on desktop and 11 on a phone, and it stretches its row partner. Brief §5 and §6 keep paths out of state copy, and the brand voice asks for plain words. [severity: cosmetic] [domain: design] [fix: code — "Skipped: no private checkout here", with the how-to in a closed `<details>` or the docs]
- Rating chips, chosen "Not rated" (brief C4) — (design D5) With an ink fill, the chosen "Not rated" is the darkest thing on all 60 unrated cards, darker than the demo, the title and Pick. [severity: cosmetic] [domain: design] [fix: owner decision — this reverses settled cosmetic C4; the proposal is a ✓ with a 2 px ink border on `--paper-raised`, keeping the ink fill for a chosen 1 to 5]
- `.mo-controls` Pick button — (design D6) Pressing Pick changes the button only from a 1 px to a 2 px border and adds a ✓. The "✓ Picked, not saved" badge appears 400 to 750 px above, usually off screen, and the wash is 1.14 to 1.17:1 (heuristic 1). [severity: cosmetic] [domain: design] [fix: code — recommended: an `aria-hidden` "Picked" `.badge` next to the button; the other choice is a `--verdigris-soft` fill on the pressed button. No new token. The "Pick" label stays (3.1 O1).]
- `ui/app/motion/offer/offer.css` `.mo-summary` — (design D7) The Rose Madder thread rule is drawn on all 6 kind summaries, including "No pick yet". Brief §3 asks for it, but the brand motif says the thread appears once per view to mean "the way through". [severity: cosmetic] [domain: design] [fix: owner decision — brief against brand; the proposal is `--steel` while there is no pick and `--thread` once the kind has one, changing at once with no motion]
- `src/motion/demo-host/frame.css` `.cat-stage` — (design D8 = motion n3) In frames with no Play, a 256 px stage in a 310 px document leaves a 56 px band of page paper. It reads as an empty Play row. Brief §0.1 says "Without it, the whole slot is stage". [severity: cosmetic] [domain: design] [fix: code — let the stage fill the frame when there is no Play, or paint the band with the stage ground]
- `ui/app/motion/offer/` phone Save bar — (design D9) The 161 px bar is about 19 % of the phone screen. It holds a status row that is empty until the first change and a 3-line mono "This writes motion-picks.json…" note that is needed once, not on every screen. The `3443255` scroll padding fixes S2's focus clipping but not the bar's height. [severity: cosmetic] [domain: design] [fix: code — on phones keep the action row and the status only when it has text, and move "This writes…" to the end of the page]
- `src/motion/demo-host/frame.js` + `OfferForm.tsx` toggle — (motion O1) Pressing "Show demos without motion" reloads all 60 frames. The stages on screen flash to "Loading demo…" for 1 to 3 s. [severity: cosmetic] [domain: motion] [fix: lane decision — keep the reload (simple, the URL stays the source of truth), or add a checked parent message that sets `data-motion="reduce"` in place, which changes contract §0b.3. Folding kinds (D2) shrinks the cost.]
- `ui/app/motion/offer/OfferForm.tsx:457` — (a11y n1) Screen readers hear the card rank as a bare "1" before the h4. [severity: cosmetic] [domain: accessibility] [fix: code — hidden "Rank" text, or `aria-hidden` on the number]
- `ui/app/motion/offer/OfferForm.tsx:408-411` — (a11y n2) Each card's figure holds only an `alt=""` image, so screen readers announce an empty figure 60 times. [severity: cosmetic] [domain: accessibility] [fix: code — `aria-hidden="true"` on the figure; this goes away if D1 (a) is chosen]
- `ui/app/motion/offer/OfferForm.tsx:488` — (a11y n3) The hidden spec text reads the full `linear(…)` easing list aloud for spring options. [severity: cosmetic] [domain: accessibility] [fix: code — leave the full value out of the hidden text]
- Reduced-motion toggle scope — (motion n1) The toggle quiets the demos only. The chrome still moves as motion.css allows: the row thread, the button sweep and the thumbnail lift and pan. This is within contract, because the label says "demos". [severity: cosmetic] [domain: motion] [fix: owner decision, optional — only if the owner wants the toggle to quiet the page too, which is a new `MOTION_PREFERENCES` entry]
- `.pHive/test-artifacts/motion-grading/motion-offer-page/self-judge/README.md` — (motion n2) The README's `frames60` tally (49 / 9 / 2) is a different set from the live page's 60 (24 played / 32 forced / 4 rest). [severity: cosmetic] [domain: motion] [fix: code (docs) — one line naming which 60 options `frames60` used]
- h3 "Options" per kind — (design n1) The rating has no anchors, so "Rate Bounce (1 to 5)" does not say which end is good. [severity: cosmetic] [domain: design] [fix: code — one hint per kind, for example "1 = wrong for this site, 5 = right"]
- Kind header "Source" — (design n2) "Source" sits alone on its own line under "Why it is offered". The wireframe puts it inline. [severity: cosmetic] [domain: design] [fix: code]
- Kind header "Why it is offered" — (design n3) Solid buttons and Outline buttons show the same sentence and the same screenshot. [severity: cosmetic] [domain: design] [fix: code (content) — "Same reason as Solid buttons" on the second]

Totals: 26 findings. Blocking 0, significant 4, cosmetic 22. Of these, 6 are fixed in `3443255` pending re-check (S1, S2, M1, m2, m3, m4) and 20 are open.

## Changes Made

## Remaining Issues

- **Fixed in 3443255, pending re-check** (re-run the step 1 and step 2 probes in `/pantheon/scratch/ariadne/motion-intake-1228/offer-page/dr-impl/` on `3443255`):
  - a11y S1, forced colours. Run `a11y-forced.mjs` and `a11y-forced2.mjs` again. The chosen chip, pressed Pick, pressed toggle and pressed `.btn` must be legible, and the chip focus ring must be visible in both schemes. The `.btn` rule is shared by every page, so take one forced-colours look at another page as well.
  - a11y S2, phone focus under the Save bar. Run `a11y-layout.mjs` at 390 × 844. No focused control may sit under the bar.
  - motion M1, reduced-motion layout shift. Run `motion-probe4.mjs`. There must be no layout-shift entries without input and no frame or row movement when frames report.
  - a11y m2, one live announcement. Check that the unsaved count is outside the live region and the status speaks only on Saving, Saved and Failed.
  - a11y m3, phone checkbox. The commit makes the box 24 px. Confirm the label row gives a 44 px hit area, which is the house rule. Otherwise reopen it.
  - a11y m4, Source summary width 44 px or more on phones.
- **Owner design decisions** (people choose; this panel only advises):
  - D1: drop the per-card picture now, or keep it and crop to the element once the crawl sample has the element's box. The recommendation is (a) now and (b) later. Either way edit brief §3 item 7.
  - D2: fold each kind into a disclosure (brief §12 q3). The code-level parts of D2 do not need this decision.
  - D5: reverse C4, so the chosen "Not rated" gets a border instead of a fill.
  - D7: thread rule only on kinds with a pick (brief §3 against the brand motif).
  - motion n1 (optional): should the toggle also quiet the page.
- **Lane decision**: motion O1, reload against an in-place message (contract §0b.3).
- **Code fixes, no decision needed**: the code-level parts of D2, a11y m1, m5, n1, n2, n3; design D3, D4, D6, D8, D9, n1, n2, n3; motion n2. None needs a new token or adds motion. D3 also needs the matching brief §3 and §10 copy edit.
- **Not checked by any step**: a real screen reader (NVDA or VoiceOver); Windows High Contrast on real hardware (forced colours were only emulated in Chromium); real touch hardware; private-entry cards (no dostal-tools-internal checkout on this host); Save success and failure (Save was never pressed); the no-offer, refused, catalogue-not-fetched, demo-host-down and unreadable-picks states, which were only read in code; frame rate on a mid-range device.

## Summary

The offer page is a faithful, on-brand build of brief rev 3 and 3.1. axe finds 0 violations in light, dark, phone and reduced-motion runs. Every Tab stop has a visible ring and there are no traps. The chrome adds no motion outside motion.css (guard 10 of 10). No frame autoplays or takes focus. Both reduced-motion paths show the right end state on all 60 cards.

Nothing blocks. Two kinds of issue keep the page from `passed`. The first was accessibility: forced colours and phone focus under the Save bar. Both are fixed in `3443255` but nobody has re-checked them. The second is comparison on real data, which is still open. The per-card picture is the same page-top crop 60 times (D1), and with six kinds the page runs 28k px on desktop and 60k px on a phone, with no demo above the fold (D2). The code-level trims recover about 15 % of each kind. The bigger gains need the owner to decide on D1 and on folding the kinds. The remaining issues are copy, visual weight and nits. Of these, D5 and D7 need the owner's pick, motion n1 is an optional owner call, O1 is the lane's call, and the rest are small code fixes.

The page is ready to proceed to `/plugin-hive:polish-audit` once the six `3443255` fixes are re-checked.

## Verdict

needs_optimization
