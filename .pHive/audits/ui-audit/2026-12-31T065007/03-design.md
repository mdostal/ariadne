## Work Report: design critique of the running motion offer page (design-review step 3, implementation target)

- Role: Hive ui-designer. Record type: ui-audit. Procedure: `hive/references/ui-prompts/design-review-design-critique.md`: visual hierarchy and information architecture, brand fit, Nielsen's 10, cognitive load, interaction design.
- Target: http://127.0.0.1:3417/motion/offer/ariadne-ui-local-desktop-20261202T144745Z. It runs live with the real pinned catalogue `f394dc9`, 6 offered kinds, 60 option cards and 60 demo frames.
- Read against:
  - The brief `.pHive/design/motion-offer-page/brief.md` (rev 3 and 3.1) and its wireframes `v1-views/01..05`.
  - The brand files `.pHive/brand/brand-system.yaml` and `tokens.json`.
  - The code `ui/app/motion/offer/{[id]/page.tsx,OfferForm.tsx,offer.css}`.
  - The self-judge shots `.pHive/test-artifacts/motion-grading/motion-offer-page/self-judge/`.
- Prior steps in this folder: `01-accessibility.md` and `02-animations.md`. Their findings are cross-referenced below and not repeated.
- Mode: audit only. "Save picks" was never pressed and the server was not restarted. One card was picked and rated in a throwaway browser context and never saved.

**Verdict: `needs_optimization`.**

- The build matches the brief's structure, copy and settled decisions:
  - Fixed 3 × 2 fact tiles.
  - A sticky aside with its own scroll.
  - A kind header with the live summary and the plain "Clear pick" button (0b.10).
  - Seven groups per card.
  - A constant "Pick" label with a separate "Picked" badge (3.1 O1).
  - No Rose Madder on selection.
  - The house selected style.
  - The touch copy (D2-S3).
- Type, tokens and square corners are on brand in light and dark.
- Two significant findings keep it from `passed`:
  - **D1.** The per-card picture repeats the same page-top crop 60 times and never shows the element.
  - **D2.** On real data the page is too long to compare options: the first demo sits below the fold, you can see at most 2 demos at once, and the page is 28,207 px on desktop and 60,313 px on a phone.
- There are 7 minor findings and 3 nits.
- None of them needs a new token or adds motion.

## Evidence (how it was checked)

Everything ran in Playwright Chromium. The scripts and their output are in `/pantheon/scratch/ariadne/motion-intake-1228/offer-page/dr-impl/`:

- `design-probe.mjs` → `design/design-probe.json`. Layout metrics, copy, Rose Madder usage, frame stage sizes, and the picked state, in desktop light and dark (1440 × 900) and at 390 px light and dark.
- `design-top.mjs` → `design/*-top0.png` and `design/m-light-card2*.png`. The first viewport, and a phone card under the sticky bar.
- Screenshots: `design/d-{light,dark}-{top0,kind,cards,foot,end}.png` and `design/m-{light,dark}-{top0,kind,cards,foot,end}.png`.

| Check | Result |
|---|---|
| Structure against the wireframe (`01-desktop-light.png`) | **Matches.** The order is back link, eyebrow, title + Beta, 3 × 2 tiles, the "How this works" notice, then two columns (a 15 rem aside and the kinds). Each kind has a 2 px ink rule, an h2 + count, "Why it is offered" + Source, the 18 rem screenshot beside the summary box, h3 Options with its order line, 2-up cards, and the footer panel with note, default and Next. Then come "Not offered here" (three lists and Copy command) and the Save panel. The card order is head, badges, sees, touch line, demo, picture, quiet block, controls. |
| Brand: type | h1 and h2 are Jost Variable in uppercase. Body and h4 are Source Sans 3 at 15 px. Eyebrows, counts, the spec line and tags are Source Code Pro in uppercase with tracking. Nothing is below 12 px. On brand. |
| Brand: colour | Rose Madder appears on links (back link, snapshot, Source, "Note and default ↓", "Next ↓"), the single `.btn-solid` "Save picks", the picked card's thread edge, and the 3 px rule of **all 6** kind summaries. It is never used for the picked wash, the chosen chip or the house-default badge. The verdigris-soft wash is 1.17:1 against an unpicked card in light and 1.14:1 in dark; the thread edge and the "✓ Picked, not saved" badge carry the state. See D7 on the summary rule. |
| Brand: shape | Cards, tiles, panels and chips are square (radius 0, the house `.card`). Pick has the 2 px button radius. Hairline borders throughout. On house style. |
| Picked state (Bounce, rated 4, not saved) | The card gets the wash, the thread edge and the "✓ Picked, not saved" badge. Pick gains a ✓ and a 2 px ink border. The summary reads "Picked Bounce · outside the budget · not saved" with the warn line. The jump row reads "picked, not saved". Status, aside and phone bar all read "Unsaved changes: 2". The footer enables the note and the default, and the default's hint changes to "(writes house-defaults.yaml when you save)". Everything updates at once, as the brief asks. |
| Page length and density | Desktop 1440 × 900: the document is **28,207 px**. The first kind starts at 510 px and the **first demo frame at 1,115 px, below the fold**. Cards are 660 to 891 px tall, so one row of two cards nearly fills the viewport. Each kind runs 3,909 to 4,741 px. Phone 390 × 844: **60,313 px**. The first kind starts at 1,537 px, the first demo at 2,382 px, cards are 746 to 1,036 px, and each kind is about 10,000 px. |
| Frames | All stages measured 256 px inside a 310 px frame, with no Play on these 8 options. The 56 px under the stage shows the page paper, a visibly different ground (`d-light-cards.png`, the band under "Continue"). |

## Findings

### Significant (should fix before ship; neither is a blocker)

- **D1. The per-card "On this site (picture only)" image says nothing, and it is repeated 60 times.**
  - Where: `OfferForm.tsx:407-412` (`<img className="mo-crop" src={kind.shot.src}>`) and `offer.css` `.mo-crop { height: 6rem; object-fit: cover; object-position: top }`.
  - Every card in a kind shows **the same** image: the top 6 rem of the full-page state screenshot. For Solid buttons and Outline buttons alike, that is Ariadne's own "Crawl progress" header, not the "Cancel" button the caption names.
  - The wireframe draws the site's element in the crop (a "Start a crawl" button highlighted). The build has no element box to crop to: `ui/lib/motion-offer*.ts` carries no rect.
  - Costs:
    - About 120 px per card, so about 600 px per kind.
    - 60 identical thumbnails, which work against the brief's own goal of "no ten thumbnails next to the demos" (§9).
    - In dark mode, 60 bright light-theme strips between the dark stages (`d-dark-cards.png`).
  - The comparison it promises ("the site's own screenshot of that element, so the person can compare them", §1) does not happen. The kind header's linked screenshot already gives the same picture once.
  - Fix, either of:
    - (a) Drop the per-card picture until the crawl sample carries the element's box. The kind header keeps the one linked screenshot, and the card goes from 7 groups to 6.
    - (b) Crop to the sample element's bounding box when it exists, and render nothing when it does not.
  - Either way, update brief §3 item 7 to match.
- **D2. On real data, comparing options takes too much scrolling.**
  - Comparison is the page's one job, and the layout spends most of the screen on other things:
    - Desktop: the first viewport holds no demo (the first frame is at 1,115 px, `d-light-top0.png`). After that you see at most two demos at once, side by side. Each kind is about 4,500 px, or 5 viewports.
    - Phone: the first viewport is entirely fact tiles (`m-light-top0.png`). The first demo comes after 2.8 screens, and each kind is about 12 screens.
  - The brief sized this for three kinds (§8, "for a three-kind page"). This snapshot offers six, which is the open question in brief §12 q3, now answered by data.
  - Contributors, largest first:
    - D1, about 600 px per kind.
    - The quiet block's "Picked elsewhere" runs to 4 lines on Bounce (open question D2-m2).
    - The Private entries tile (D4) makes the second tile row 150 px tall.
    - Each card is a tall stack: 312 px of demo and about 450 px of text and controls.
  - Fix, in order of cost:
    - D1 (a).
    - Cap "Picked elsewhere" at 2 lines plus "+n more" (D2-m2).
    - Shorten the Private tile (D4).
    - Make each kind a disclosure, with the first open and the rest closed. Their summaries keep "n options · no pick / picked", and the jump list opens the one it targets. Frames inside closed kinds never load, which also reduces the cost of 60 live frames.
  - The last item is a design decision (§12 q3). The first three are code-level.

### Minor

- **D3. The outside-budget line says "It is saved" while the pick is not saved.**
  - Where: `OfferForm.tsx:883`. Measured summary: "Picked Bounce · outside the budget · **not saved** / Outside the budget: … **It is saved** and marked as outside the budget. It changes no check."
  - The copy follows brief §10, but next to "not saved" it reads as a contradiction (heuristic 2, match the real world).
  - Fix: "If you save it, it is marked as outside the budget. It changes no check." Update the brief's §3 and §10 to match.
- **D4. The Private entries tile shows a developer error.**
  - Measured: "Skipped: no dostal-tools-internal checkout at e787555ea09d240089e744d5979bcf63c160ef10 (run scripts/dostal-tools.sh, which needs access to the private repo, or set ARIADNE_DOSTAL_TOOLS_DIR)".
  - That is 5 lines on desktop and 11 on a phone, where it also stretches its row partner "House defaults: None yet" into a tall empty box.
  - The brief keeps paths and raw output out of its other state copy (§5 "never a path or stderr", §6 "No paths"), and the brand voice asks for "plain words, short sentences". This tile does neither.
  - Fix: the tile says "Skipped: no private checkout here" (brief §3: "Skipped: reason"). Move the how-to into a closed `<details>` "How to add it" under the tiles, or into the docs. Keep the hash out of the visible text.
- **D5. "Not rated" is the loudest element on every unrated card.**
  - Brief C4 gives the chosen "Not rated" chip the same ink fill as a chosen score, plus a ✓.
  - On first load that puts 60 solid black (or, in dark, solid white) chips down the page (`d-light-foot.png`, `d-dark-cards.png`). The darkest thing on each card is the absence of a rating, which outweighs the demo, the title and Pick.
  - Fix, without losing "not colour alone":
    - Draw the chosen "Not rated" as the ✓ plus a 2 px ink border on `--paper-raised`, the same treatment as the pressed Pick.
    - Keep the ink fill for a chosen 1 to 5.
  - This reverses a settled cosmetic (C4), so it needs the owner's nod.
- **D6. Pick gives little feedback where you pressed it.**
  - After 3.1 O1, pressing Pick changes the button only from a 1 px to a 2 px border and adds a ✓. The label stays "Pick".
  - The "✓ Picked, not saved" badge appears in the card head, about 400 px above on desktop and about 750 px above on a phone, usually off screen from the button.
  - The wash is low contrast (1.14 to 1.17:1), so near the button there is little to see (heuristic 1, visibility of status).
  - Fix, either of:
    - Keep the label "Pick" and add a small `.badge` "Picked" right beside the button in `.mo-controls`. Make it `aria-hidden`, because `aria-pressed` already announces the state.
    - Fill the pressed button with `--verdigris-soft`.
  - Either way, there is no new token.
- **D7. The thread rule is on every kind summary, picked or not.**
  - `.mo-summary { border-left: 3px solid var(--thread) }` draws Rose Madder on all 6 summaries, including "No pick yet".
  - The brand motif says the thread is "used once per view, so it always means 'the way through'" (`brand-system.yaml` motif.thread).
  - Six static thread rules plus the picked card's edge dilute it. This is a brief-versus-brand deviation (§3 asks for the thread rule).
  - Fix: use a `--steel` (or `--hair`) rule while there is no pick, and switch to `--thread` once the kind has a pick. The thread then marks the route you chose, which is the motif's meaning. This adds no motion, because it changes at once.
- **D8. A 56 px band under stages without Play.**
  - All 8 sampled frames have a 256 px stage in a 310 px document with no Play row. The band under the stage shows the page paper, a different ground from the catalogue's warm stage, so it looks like an empty Play row (`d-light-cards.png`, `m-light-card2.png`).
  - Brief §0.1 and §3: "Without it, the whole slot is stage, so cards stay aligned."
  - This agrees with `02-animations.md` n3 and is raised here as a fidelity finding.
  - Fix: in the demo host's `frame.css`, let the stage fill the frame when there is no Play (`min-height: 100vh` on `.cat-stage` when the document has no Play). The alternative is to paint the band with the stage ground.
- **D9. The phone save bar spends its height on low-value lines.**
  - This is a design view of `01-accessibility.md` S2. The 161 px bar is about 19 % of an 844 px screen.
  - It holds a status row that is empty until the first change (a 1.5 rem reserved gap), and three lines of mono "This writes motion-picks.json in this run's folder. Nothing else changes: a pick changes no check." (`m-light-card2.png`). That sentence matters once, not on every screen.
  - Fix: on phones, keep the bar to the action row plus the status line. Show the status only when it has text, as "● Unsaved changes: n" inline after Save if it fits. Move "This writes…" to the static end of the page. This also fixes S2.

### Nits

- **n1.** The rating has no anchors. "Rate Bounce (1 to 5)" does not say which end is good. A short hint once per kind under h3 Options, such as "1 = wrong for this site, 5 = right", would help (heuristic 6, recognition rather than recall). The hint is not needed on every card.
- **n2.** "Source" sits alone on its own line, with a full line of space under "Why it is offered" (`d-light-kind.png`). Put it inline after the sentence, as the wireframe draws it ("▸ Source").
- **n3.** Solid buttons and Outline buttons show the same "Why it is offered" sentence and the same screenshot, because the contrast pass did not run. When two kinds share one reason, the second could say "Same reason as Solid buttons" so the person does not read it twice. This is content, not layout.

### Not findings (checked, within the brief)

- The catalogue's own blue demo buttons on its warm stage, inside Ariadne's cool paper chrome. The demos are the catalogue's neutral design (D24), and the frame edge and the "Demo" caption bound them.
- The 3 × 2 tiles leave the right quarter empty at 1440 px (`max-width: 60rem`). This is the brief's choice (D-M3), and it reads as intended.
- The picked wash is subtle. The house selected style is by design, and the thread edge and badge carry the state, so colour is not the only cue.
- The Pick label stays "Pick" when pressed (3.1 O1). That is a settled lane decision. D6 only asks for a nearby cue.

## Cross-reference with steps 1 and 2

- `01-accessibility.md`:
  - S1 (forced colours) is code-level and not repeated here.
  - S2 (the phone bar covers focus) is the same bar as D9; one fix covers both.
  - m5 (no visible "Picking as" label on phones) fits D9's slimmer bar: a visible "As" fits if the writes line moves out.
- `02-animations.md`:
  - M1 (the reduced-motion copy shifts the layout) stands. D1 (a) removes 120 px per card but does not fix M1.
  - n3 is the same as D8.
  - O1 (the toggle reloads 60 frames) gets smaller with D2's folded kinds, because closed kinds have no frames.
- No finding here adds motion or a token, so the motion guard and the contrast table in brief §7 are unaffected. The exception is D5, which needs the owner's nod because it revises C4.

## Changes Made

- None. This is an audit-only step. The only file written in the worktree is this report. The probe scripts and screenshots are in the scratch folder above.

## Remaining Issues

- These need a human decision:
  - D2's folded kinds (brief §12 q3).
  - D5, which reverses cosmetic C4.
  - D7, which edits the brief's §3 rule against the brand motif.
- These were not checked live: the no-offer, refused, catalogue-not-fetched, demo-host-down and unreadable-picks states, the private cards (there is no checkout on this host), and Save's success and failure states (Save was not pressed). The code and brief copy for these were read and look consistent.
- D1 (b) needs the crawl sample to carry the element's bounding box. That is a data change outside `ui/`.

## Summary

The implementation is a faithful build of brief rev 3 and 3.1, and it is on brand:

- Jost and Source type, mono eyebrows, square hairline cards.
- Rose Madder only on links, Save and the thread, never on selection.
- A clear kind header with a live summary.
- Picked, unsaved and saved states that update together in the aside, the header, the card and the save bar.

The verdict is **`needs_optimization`**:

- **D1.** The per-card picture is the same page-top crop on all 60 cards, so it neither shows the element nor helps comparison.
- **D2.** With six real kinds the page runs 28k px on desktop and 60k px on a phone, with no demo above the fold. Removing the picture, capping history and shortening the Private tile recover about 15 % of each kind with code-level fixes. Folding the kinds is the owner's call.
- Minor: the copy fixes D3 and D4, the visual-weight fixes D5 to D7, and D8 and D9.
