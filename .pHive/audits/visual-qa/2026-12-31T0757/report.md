## Work Report: Visual QA — motion-offer-page

| | |
|---|---|
| Story | `motion-offer-page` (epic `motion-grading`, S8) |
| Brief | `.pHive/design/motion-offer-page/brief.md`, revision 3 + 3.1 + 3.2 (commit 2dcc0d7: one "Your site" figure per kind) |
| Wireframes | `v1.png`, `v1-views/01..05`, `wireframes.html`, `wireframe.txt` (all 02:03–02:09, so they predate rev 3.2; see Remaining Issues) |
| Build | worktree `/pantheon/code/worktrees/ariadne/motion-offer-page` @ `52e0e31`; `ui/app/motion/offer/[id]/page.tsx`, `OfferForm.tsx`, `offer.css`, `ui/lib/motion-offer*.ts`, `ui/app/globals.css` (forced colours), `src/motion/demo-host/frame.css`, `frame.js` |
| Live | `http://127.0.0.1:3417/motion/offer/ariadne-ui-local-desktop-20261202T144745Z` (6 offered kinds, 60 cards, no house defaults, private skipped). Playwright Chromium: 1440×900 desktop and 390×844 touch phone (isMobile, hasTouch), light and dark through emulated `prefers-color-scheme`, plus one desktop run with `reducedMotion: reduce`. I pressed Pick and rating chips but never Save picks |
| Evidence | Screenshots, scripts and the measurement JSON are in `/pantheon/scratch/ariadne/motion-intake-1228/offer-page/vqa/` (`shoot.mjs`, `interact.mjs`, `play.mjs`, `measure.json`, `interact.json`) |
| Tool note | The Frame0 CLI is not installed, so the HTML/PNG/ASCII fallback is the wireframe of record (brief header) |

**Verdict: fidelity-acceptable.** 0 blocking, 2 significant, 10 cosmetic.

## Findings

### Blocking

None.

### Significant

1. **The Play row overflows the demo slot by 6 px, and the frame document scrolls.**
   - Where: `ui/app/motion/offer/offer.css:113`, together with `src/motion/demo-host/frame.css:13` and `src/motion/demo-host/frame.css:15`.
   - Brief: `brief.md:§0 decision 1` and `§3 Option card item 5`. These say the slot is a fixed 312 px: a 256 px stage plus a 56 px Play row, never scaled, with nothing clipped.
   - What the build does: `.mo-demo` is `height: 19.5rem` with a 1 px border inside that height, so the iframe gets 310 px. The embed lays out a 256 px stage, then the `.cat-option` gap of 0.5rem, then `.cat-controls`, which has 0.75rem of bottom padding. That makes the document 316 px tall.
   - Measured live on all 8 Page-changes demos that have `play()` (`h-pages-crossfade`, `-rise`, `-picture`, `-settle`, `-stagger`, `-blur`, `-slide`, `-wipe`), at both 1440 and 390: `innerHeight 310`, `scrollHeight 316`, controls bottom at 316.
   - Effect: the Play button stays visible, about 6 px from the frame edge. Its row's bottom padding is cut off, and the frame can be wheel- or touch-scrolled by 6 px. This is the same family as the earlier A-B1 "Play clipped" finding, now only marginal.
   - Fix: any one of these works. Make the slot's inner box 312 px (`box-sizing: content-box`, or `height: calc(19.5rem + 2px)`). Or size the Play row so that stage + gap + row equals `100vh`. Or set `overflow: hidden` on the embed's `html`.
   - Screenshots: `desktop-light-play-card.png`, `mobile-dark-play-card.png`.

2. **On desktop, "Your site" is a mostly empty box, and the element is too small to compare.**
   - Where: `ui/app/motion/offer/offer.css:71`, `ui/app/motion/offer/offer.css:76` and `ui/app/motion/offer/offer.css:66`.
   - Brief: `brief.md:§3 Kind section, "Your site", once per kind` and `§1 Purpose`. The first says the whole screenshot is "scaled to fit a fixed box (`object-fit: contain`…)". The second says the site's own screenshot is there "so the person can compare them".
   - What the build does: from 1101 px the figure is 13rem (208 px) wide. Its box is `clamp(12rem, 100vh - 14rem, 36rem)`, which is 576 px at 1440×900. A landscape full-page screenshot that is contained and top-aligned fills about 208×170 px, roughly 30 %. Below it are about 400 px of empty bordered box.
   - At that scale the sampled element (button "Cancel" on /progress) cannot be seen, so the figure works as a pointer, not as something to compare against.
   - Phones are fine: the box is 366×256 and the shot is legible (`dark-mobile-kind-head.png`).
   - The brief gives no box height, so this is partly a gap in the brief. Still, the empty band goes against the "no empty band" rule of D8.
   - Fix ideas: size the box from the image's aspect ratio (cap the height and drop the empty band). Or give the figure more width at ≥1101 px. Or crop or mark the sampled element, which needs an owner call because the brief says "never cropped to the top".
   - Screenshots: `desktop-light-kind1.png`, `desktop-dark-kind1.png`, `light-desktop-picked-kind.png`.

### Cosmetic

3. **The Pick button's visible label is the constant word "Pick".**
   - Where: `ui/app/motion/offer/OfferForm.tsx:367`–`368`.
   - Brief: `brief.md:§3 Option card item 9`, `§5 Pick`, `§8 Groups and names` and `§10 Card`. These ask for "Pick this (<option>)" and "✓ Picked (<option>)".
   - The build follows `brief.md:Revision 3.1 O1` instead: a constant "Pick", the accessible name "Pick <option>", and a "Picked" badge outside the button. The label still makes up the accessible name (WCAG 2.5.3), and pressed shows the ✓ plus the ink fill.
   - The two parts of the brief contradict each other (see Remaining Issues). I counted this as cosmetic, not as a failure.
   - Screenshots: `light-desktop-picked-card.png`, `dark-desktop-picked-card.png`.

4. **The note counter wording differs.**
   - Where: `ui/app/motion/offer/OfferForm.tsx:1000`.
   - Brief: `brief.md:§5 Note` and `§10 Note` ask for "n characters left" and "No characters left".
   - The build shows "0 of 300 characters". The polite live region near the limit does use "n characters left" (`OfferForm.tsx:729`).
   - Screenshot: `desktop-light-save.png`.

5. **The pick summary adds a phrase the brief does not have.**
   - Where: `ui/app/motion/offer/OfferForm.tsx:916`.
   - Brief: `brief.md:§3 The pick summary` and `§10 Pick summary`.
   - Once a pick is saved, the build appends " · picked as <role> on <date>". I read this in the code only; I did not save live.

6. **A reduced-motion "hold" line that is not in the copy table.**
   - Where: `ui/app/motion/offer/OfferForm.tsx:291` and `:502`.
   - Brief: `brief.md:§6 States` and `§10 Reduced motion`.
   - While a frame is still loading under reduced motion, the build shows "Reduced motion is on: loading this demo's still state." It is there for layout stability, so the cards don't drop when the frame reports.

7. **The forced-colours focus ring on a rating chip uses CanvasText.**
   - Where: `ui/app/globals.css:1762`.
   - Brief: `brief.md:§8 Forced colours` asks for a `Highlight` outline.
   - The build uses a CanvasText outline. The reason is in the code comment: focus sits on the checked chip, which is already filled with Highlight. This is a reasoned deviation; I did not check it in a forced-colours emulation.

8. **The phone's bottom scroll padding is measured, not a fixed 9rem.**
   - Where: `ui/app/motion/offer/offer.css:229`.
   - Brief: `brief.md:§3 Mobile` says `scroll-padding-bottom: 9rem`.
   - The build uses the bar's measured height plus a gap, which came to 169 px live. That works better than the brief's value; the brief should take it up.

9. **The phone Save bar is not on the first screen, and it is tall.**
   - Where: `ui/app/motion/offer/offer.css:213`–`221`.
   - Wireframe: `v1-views/03-mobile-light.png`, panel "Top of page".
   - The bar is sticky inside `.mo-main`, so it shows up only after about 600 px of scrolling (measured: off screen at scrollY 0 and 400, on screen from 800). The wireframe draws it on the first screen. The brief text does not require that, and the jump list already has a Save entry.
   - The bar is also 161 px tall, 19 % of an 844 px viewport, because the writes line wraps to 3 mono lines. The wireframe's bar is about 100 px.
   - Screenshots: `mobile-light-top.png`, `light-mobile-picked.png`.

10. **On phones, the "Offered · n" eyebrow touches the Kinds summary.**
    - Where: `ui/app/motion/offer/offer.css:34`.
    - Brief and wireframe: `brief.md:§3 Mobile` (jump list) and `v1-views/03-mobile-light.png`.
    - `.mo-jump-group:first-child { margin-top: 0 }` leaves a 0 px gap under the summary's border.
    - Screenshot: `light-mobile-jump.png`.

11. **"Clear pick" is a `.btn`, so it inherits the outline sweep.**
    - Where: `ui/app/motion/offer/OfferForm.tsx:940`.
    - Brief: `brief.md:§9 Motion` lists the `.btn` sweep only for the toggle, Copy command and Kinds. `§3 The pick summary` calls Clear pick "plain".
    - This motion is within budget, but it is not listed. Either add it to §9 or move the button to a still class.

12. **frame.js still supports a theme query.**
    - Where: `src/motion/demo-host/frame.js:47`.
    - Brief: `brief.md:§0b.4` and `§5` say there is no theme query.
    - The page never sends `?theme=` (`ui/lib/motion-offer.ts:192`), so this path is dead code and does no harm. Remove it, or note it in the brief.

### Checked and matching the brief (live)

- **Page title and header facts.**
  - The title is "Motion offer · ariadne-ui · Ariadne".
  - The facts are 3×2 at a 60rem maximum on desktop and 2 columns on phones.
  - The private-entries tile reads "Skipped: no private checkout on this machine", with no path.
  - The How-this-works notice is word for word.
- **Layout and the aside.**
  - Desktop columns are `240px | 1fr`. The aside is sticky with its own scroll.
  - The toggle sits at the aside's foot on desktop (`order: 2`) and at its top on phones (`order: -1`).
  - On phones the Kinds disclosure reads "Kinds · 6 offered, 15 not offered".
- **The kind body.** From 1101 px "Your site" is a sticky 13rem aside and the cards are 2-up (358 px each). Kinds without a figure use the full width (470 px each). On phones everything is one column.
- **Demo frames.**
  - All 60 frames are `sandbox="allow-scripts"`, `loading="lazy"`, `referrerpolicy="no-referrer"`, titled "Demo: <name>".
  - Each embed has `lang="en"` and a `<title>`.
  - All 60 slots reached `ready`. There were no console errors in any run.
- **The stage without Play** fills the whole 310 px frame, so there is no empty band (3.2 D8; `desktop-light-kind1.png`).
- **Theme.**
  - In dark mode the embed sets `color-scheme: dark` and `data-cat-theme="dark"` on the stage.
  - The embed body is transparent over `--paper`, so there is no white flash.
  - The slot edge is `--field-border` in both themes.
- **The picked card.**
  - It has the `--verdigris-soft` wash and the 3 px inset thread in both themes (light `rgb(219,230,227)`, dark `rgb(32,43,41)`), plus the "✓ Picked, not saved" badge.
  - The pressed Pick takes the ink fill with paper text in both themes (3.2 D6).
  - The chosen chip is ink-filled, and "Not rated" carries a ✓.
  - The keyboard ring on a chip is the brass 2 px ring with a 2 px offset (`light-desktop-chip-focus.png`, `dark-desktop-chip-focus.png`).
- **The outside-budget summary** is word for word: "Outside the budget: longer than 320 ms, scales past 0.95-1.05. When you save it, it is marked as outside the budget. It changes no check."
- **Unsaved changes.** The jump list shows "picked, not saved", and the jump list and status both show "Unsaved changes: n". Clear pick is `aria-disabled` only when there is no pick. The note and the default checkbox stay off until there is a pick.
- **Touch targets.** On the phone every touch target is 44 px: chips, Pick (full width, 332 px), Clear pick, Kinds, Save, and the Next and Note links. There is no sideways scroll at 1440 or 390.
- **The touch line** appears only under `(hover: none)`, with the exact no-Play copy.
- **Reduced motion.**
  - Every `src` carries `?motion=reduce`.
  - The chips read "End state shown" or "Resting state shown", with the exact §6 copy plus the option's `reducedMotion` text (`desktop-reduced-card1.png`).
  - The toggle is pressed and `aria-disabled`, with "On, because your system asks for reduced motion."

### Open owner decisions (noted, not counted)

- **D2, page length:** the live page is about 27,600 px tall at desktop 1440 and about 48,000 px on the phone (6 kinds × 10 cards).
- **D5, the "Not rated" chip:** it is drawn ink-filled with a ✓ when chosen, as `brief.md:§4` says.
- **D7, Rose Madder rule on each summary:** the live `.mo-summary` carries the 3 px `--thread` left rule (`offer.css:85`), which is Rose Madder in both themes.

## Changes Made

None. This was a QA pass; the only write is this report.

## Remaining Issues

- **The brief contradicts itself on Pick.**
  - `§3 item 9`, `§5`, `§8` and `§10` (revision 3.2 body) say "Pick this" and "✓ Picked".
  - `Revision 3.1 O1` at the foot of the brief says a constant "Pick" plus a Picked badge outside the button.
  - `§4 Key styles` still lists the revision 3 pressed style (`background: var(--paper-raised)` with an `--ok-text` check), which `§3 item 9` (3.2 D6) replaced with the ink fill.
  - The build follows 3.1 O1 and 3.2 D6. The brief should be brought into line in one place.
- **The wireframes predate revision 3.2.** `v1-views/*` and `wireframes.html` still draw a per-card "On this site (picture only)" image, the old header thumb, "Pick this" / "✓ Picked", and a phone bar on the first screen. I held the build to the brief text and used the PNGs for layout intent only. They should be regenerated (`brief.md:§13`) before owner sign-off.
- **Kinds with no sample get no "Your site" figure and no pointer line.** This happens live for Page changes and Rows and lists. The brief does not say what to show then. A one-line "No sample on this site" may be worth adding.
- **Not exercised live:** saved, failed and field-error states, because Save was not clicked; private frames, because the private checkout is skipped here; the catalogue-not-fetched and demo-host-off states; forced-colours emulation; and the short or zoomed phone bar (state J).
- **Sign-off on the brief and wireframes is still pending with the owner** (`index.yaml`).

## Summary

The build matches the brief closely. Every structural, copy, accessibility, theme and reduced-motion requirement I could exercise holds in light and dark, at 1440 and at 390 on touch. Picked state, chip focus, touch line and the reduced-motion cases are all verified live.

There are two significant gaps:
- The Play row overflows the 310 px inner frame by 6 px, so the embed scrolls slightly.
- On desktop the "Your site" figure is a 576 px box about 70 % empty, and the sampled element cannot be read in it.

The other ten items are cosmetic copy or styling differences, most of them deliberate and documented in code. None blocks.

Verdict: **fidelity-acceptable**.
