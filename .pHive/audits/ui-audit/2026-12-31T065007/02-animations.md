## Work Report: animations critique of the running motion offer page (design-review step 2, implementation target)

- Role: Hive animations-specialist. Record type: ui-audit.
- Target: http://127.0.0.1:3417/motion/offer/ariadne-ui-local-desktop-20261202T144745Z. It runs live, with the real pinned catalogue `f394dc9`, 6 kinds and 60 demo frames.
- Judged against two rules, without overriding them:
  - Chrome motion lives only in `ui/app/motion.css`, inside `motionBudget` and `MOTION_PREFERENCES` (`test/ui-motion-guard.test.ts`).
  - The demos are the catalogue's own motion, shown in sandboxed frames from the demo host (`MOTION_DEMO_HOST`, D24).
- Read: `ui/app/motion/offer/{[id]/page.tsx,OfferForm.tsx,offer.css}`, `ui/app/motion.css`, `src/motion/demo-host.ts`, `src/motion/demo-host/frame.{js,css}`, brief rev 3 §0, §0b, §5, §6 and §9, and the self-judge `README.md` and `end-state-counts.json`.
- Cross-referenced: `01-accessibility.md` (same audit folder).
- Mode: audit only. Nothing in the worktree changed except this file. "Save picks" was never pressed, and the server was not restarted.

**Verdict: `needs_optimization`.**

- Nothing blocks. Chrome motion stays inside motion.css and its budget. The frames load and report. No frame autoplays, no frame takes focus, and the demos move on hover, press and Play.
- Under reduced motion, every one of the 60 cards shows the chip and copy that match its frame's end state: 24 played, 32 forced, 4 rest.
- There is 1 minor finding: content shifts when the reduced-motion copy arrives (M1). There is 1 optimization (O1) and 3 nits.

## Evidence (how it was checked)

Everything ran in Playwright Chromium at 1280 × 900. The scripts and their raw JSON and PNG output are in `/pantheon/scratch/ariadne/motion-intake-1228/offer-page/dr-impl/`:

- `motion-probe.mjs full|reduce|toggle` → `motion-{full,reduce,toggle}.json`. These are the main runs: motion allowed, OS reduced motion emulated, and the page toggle.
- `motion-probe2.mjs` → `motion-followups.json`: time to report, slot geometry, click demos, toggle off.
- `motion-probe3.mjs` → `motion-followups2.json`: the toggle pressed mid-page.
- `motion-probe4.mjs` → `motion-followups3.json`: layout shift under reduced motion, live scheme switch.
- `motion-probe5.mjs` → `motion-followups4.json`: whether scheme-change fades are cancelled, and frames below the fold.
- `motion-probe6.mjs` → `endstate-*.png`, `endstate-sheet.png`: the real end next to the end state shown.

| Check | Result |
|---|---|
| Frames load and report (Loading → live) | **Pass.** At DOMContentLoaded (about 200 ms) and at load (about 420 ms), all 60 slots are `loading` and each shows the static "Loading demo…". Frames in view report about **1.0 s** after they are scrolled to. After a scroll through the page, all 60 are `ready` in every mode: 0 timeouts, 0 "did not load", and no console errors or warnings on the page. The slot is 312 px before and after it reports, and card tops did not move when motion is allowed, so Loading → live causes no layout shift. "Loading demo…" is plain text. The page's stylesheets have no shimmer, keyframes or transition for it. |
| No autoplay on load | **Pass.** After each frame reported, `document.getAnimations()` inside it showed **0 running** animations in all 60 frames, in every mode. Two shots of each frame 600 ms apart, with the pointer away, showed **0 of 60 frames changing pixels**. This covers JS- and rAF-driven motion that `getAnimations` cannot see. The IntersectionObserver stub and the `still` style in frame.js do their job. |
| Hover and press demos move when motion is allowed | **Pass.** All 8 hover demos sampled started their own transitions on a real pointer hover. Examples: `kit-bounce` transform 380 ms plus shadow 200 ms; `h-solid-lift` transform and shadow 160 ms; `h-solid-spring-grow` transform 320 ms; `h-solid-shine` transform 420 ms. Press: `kit-press` transform 80 ms on pointer-down. Click: `kit-delete-collapse` runs a 340 ms WAAPI collapse on "Delete". `new-rows-insert-tint` changed pixels at once on "Add a row" with no animation sampled. That is a catalogue matter, not the host's. |
| Play | **Pass.** Six `play()` demos (`h-pages-*`) each ran their view transitions, from 100 to 400 ms. After 3 s nothing was still running, and the frame held the changed end. Focus stayed on the frame's Play button, and the page's active element was the iframe. Nothing was pulled away. |
| Reduced motion, emulated OS setting | **Pass.** The toggle is `aria-pressed=true` and `aria-disabled=true`. All 60 frame `src` values carry `motion=reduce`, and `<html data-motion="reduce">` is set in each frame. Each frame reported (`data-ariadne-end`) and each card's chip and copy matched: forced → "End state shown" (32), played → "End state shown" (24), rest → "Resting state shown" (4: `kit-press` ×2, `kit-title-morph`, `kit-navigation-line`). **0 mismatches.** Nothing was running in any frame after it reported. Hovering the 8 hover demos started **no** animation and changed **no** pixels, because the forced end state is already showing. Pressing gave instant state changes with no animation. **Play** in all 6 `h-pages-*` demos jumped straight to the end, with no animation sampled. In every frame `activeElement` stayed on `BODY` and no `dialog[open]` was left behind, so the restore of `focus()` and `showModal()` in `playQuietly` holds. |
| Reduced motion, page toggle (OS allows motion) | **Pass.** One click reloads the 60 frames with `motion=reduce`. The same tallies follow (24 / 32 / 4), with **0 mismatches** and nothing running after the report. Hover, press and Play behaved exactly as under the OS setting. The catalogue's `html[data-motion="reduce"]` rules carry the reduced state even with no OS preference, so the toggle really does stop the demos. Toggling off reloads all frames without `motion=reduce`, removes the chips, sets `aria-pressed=false` and keeps focus on the toggle. |
| Real end against the end state shown (`endstate-sheet.png`) | Glow ring and `h-pages-rise` (played) are identical in both. `h-solid-lift` keeps its shadow but drops the 2 px rise, and `h-solid-arrow-nudge` keeps the arrow still. That is the catalogue's own reduced design ("without movement"), so the copy is honest. |
| Focus not stolen | **Pass.** The keyboard focus was put on the toggle and then 60 frames lazy-loaded while scrolling, in all three modes. The page's `focusin` log has exactly **1 entry**, the toggle, and focus was still there at the end. This agrees with a11y's keyboard walk and its jump-link check 2.5 s after load. |
| Nothing in the chrome moves outside motion.css | **Pass.** These are every rule in the page's loaded stylesheets that declares a transition or animation: the `.job-bar .sweep` keyframes (the named globals.css exception; there is no job bar on this page), `.viewer-dialog`, `.btn`, `.btn::before`, `.btn-solid` (with its hover and press), `.row`, `.row::before`, `.thumb*`, `.tab`, `.set-row-name a` and `a.item-title`, and the polish `:is(...)` group. **All are motion.css selectors.** offer.css declares none. Over the whole session, the chrome's `transitionrun` events came only from `a.row` (thread and tint), `.btn` (sweep and colours), the toggle, and the one `.thumb` per kind (lift, label, 2.2 s pan). `.mo-pick`, `.mo-chip` and `.mo-next` have `transition-duration: 0s`. Under emulated reduced motion the chrome fired **0** transition events, and every probed control read 0 s. |
| Guard | `node --import tsx --test test/ui-motion-guard.test.ts test/ui-motion-demo-host-guard.test.ts`: **10 of 10 pass**, walking 244 files under `ui/`. Text search of `ui/app/motion/offer/` finds 0 transitions, animations, keyframes, `scroll-behavior` or `.animate(`. The one hit is the comment "No requestAnimationFrame". |
| Live colour-scheme switch | Frames in view switch the stage to dark with **no** animation running in the frame. Frames below the fold switch once they are scrolled in (checked at frames 0, 10, 25, 40 and 59). In the chrome, 52 colour transitions start and all 52 are **cancelled within 55 to 92 ms**, by the house `SchemeChange` and `data-scheme-change`. None ran to its end. This is house behaviour, not new on this page. |

## Findings

### Minor

- **M1. Under reduced motion, content shifts when each frame reports.**
  - Where: `OfferForm.tsx`, `reducedCase()` and the card figure. The chip sits in `.eyebrow.mo-figcap`, before the frame. `p.mo-reduced[data-reduced]` sits after the frame. Both render only once `status.kind === "ready"`.
  - Measured (`motion-followups3.json`): each frame moves down **4 px** when its 22 px chip lands in the caption row. The next row of cards moves down **55 px** when the copy line appears in the row above, about 1.0 to 1.4 s after load. There are three layout-shift entries (0.0096, 0.0094, 0.0085) with no recent input.
  - The CLS is small (well under 0.1). Still, these are jumps the user did not cause, in exactly the mode that asked for stillness, and they repeat as each row of frames reports while the user scrolls.
  - Fix, in page-local CSS and markup, with no motion added:
    - Give `.mo-figcap` a `min-block-size` equal to the chip's height, so the frame never moves.
    - While `reduce` is true and the slot is `loading`, render the `[data-reduced]` paragraph with a neutral holding sentence (for example "Reduced motion is on: loading this demo's still state."). Replace its text in place once the report arrives, keeping one line where it can. The option's own `reducedMotion` sentence does not depend on the report, so it can be there from the first paint.

### Optimization

- **O1. Pressing the toggle reloads all 60 frames at once.**
  - In-view frames go `ready → loading` (stage blank, "Loading demo…") and back to `ready+chip` in **1 to 3 s** (`motion-followups2.json`), against about 1 s on first load.
  - This works and is honest, but every stage on screen flashes to the static text.
  - Choices:
    - Keep the reload, because it is simple and the URL stays the source of truth.
    - Or let `frame.js` accept a parent message (`{type:'ariadne-motion', reduce:true}`, checked against `parent`) that sets `data-motion="reduce"` and re-runs `settle()` in place.
  - The second choice is a contract change to §0b.3, so it is not a review blocker. It is the lane's call.

### Nits

- **n1. The toggle's scope covers the demos only.**
  - While "Show demos without motion" is pressed, the chrome still moves as motion.css allows: the row thread, the button sweep, and the one thumbnail per kind (its lift and the owner's 2.2 s long-page pan).
  - The label says "demos", and the chrome correctly follows the OS setting, so this is within contract.
  - If the owner wants the toggle to quiet the page too, that is a new `MOTION_PREFERENCES` decision. It is not a fix.
- **n2. The self-judge README's off-screen check (`frames60`: 49 / 9 / 2) is not the live page's set of 60.** The live page's 60 are 24 played / 32 forced / 4 rest, which matches a11y's 56 + 4. A line naming which 60 options `frames60` used would stop a reader comparing the wrong numbers.
- **n3. Out of lane, for visual-qa.** In a frame without Play, the 256 px stage leaves a 56 px band of page paper below it (visible in `endstate-sheet.png`, rows 1 to 3). Brief §0.1 says "Without it, the whole slot is stage". This is not a motion issue.

### Not findings (checked, within contract)

- Some demos run past the house budget: `kit-bounce` 380 ms, `h-solid-shine` 420 ms, `h-pages-picture` 400 ms. They are the catalogue's own motion in sandboxed frames (D24, `MOTION_DEMO_HOST`), and each card's budget badge says so.
- `h-solid-lift` and `h-solid-arrow-nudge` drop their travel in the end state. That is the catalogue's reduced design, and the card shows the option's `reducedMotion` sentence.
- The scheme-switch fades that start and are cancelled within about 90 ms are house behaviour (`SchemeChange`), not this page's.

## Accessibility critique cross-reference (`01-accessibility.md`)

- Agrees on the motion-related checks:
  - With the OS setting, the toggle is pressed and disabled, and Space does not change it.
  - All 60 frames load with `motion=reduce`, giving 56 "End state shown" and 4 "Resting state shown", with no timeouts.
  - No frame takes focus during lazy load.
  - Tab moves in and out of frames (target, then Play) with no trap.
- a11y's S1 (forced colours) and S2 (the phone Save bar covering focus) are not motion issues and do not change this verdict. Neither fix should add a transition. S1 touches the house `.btn[aria-pressed]` rule, which lives in globals.css (not motion.css), so the motion guard is unaffected.
- a11y m2 (two live regions announcing on each edit) is unrelated to motion.
- M1 here (the reduced-motion layout shift) is also a stability concern for vestibular users. a11y did not measure it.

## Changes Made

- None. This is an audit-only step. The only file written in the worktree is this report. Probe scripts and output are in the scratch folder above.

## Remaining Issues

- Not checked:
  - Real touch hardware. A 390 px touch layout and the `(hover: none)` touch line were covered by a11y.
  - Private-entry frames: none on this host, because there is no dostal-tools-internal checkout.
  - Frame rate on a mid-range device. The demos are the catalogue's, and the chrome animates only transform, opacity, colours and shadows, apart from the existing owner-picked `object-position` pan.
- Harness note: twice, the Playwright page closed when `emulateMedia({colorScheme})` was called while rAF sampling loops were running inside frames. It did not happen with the same switch and no samplers (`motion-probe4.mjs`, `motion-probe5.mjs`). No crash event fired. I treat it as a harness artefact, not a product finding.

## Summary

The page's motion matches its constraint:

- The chrome adds nothing. Every transition on the page is a motion.css selector, offer.css has none, the guard is 10 of 10, and under reduced motion the chrome fires no transitions at all.
- The demos are live where they should be and still where they should be. Nothing autoplays on load (0 of 60 by animations and by pixels). Hover, press, click and Play each run the catalogue's motion. Focus never leaves the user's control.
- Both reduced-motion paths (OS setting and page toggle) give the right end state with the right chip and copy on all 60 cards. Play jumps to the end, and no dialog or focus is left behind.

The verdict is **`needs_optimization`** for one small fix: M1, reserve the chip and copy space so reduced-motion users see no late shifts. O1 (reload or message on toggle) and the nits are the lane's call.
