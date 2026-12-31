## Work Report: design-review round 2, step 2 (animations-critique), motion-offer-page, artifact_target design

Reviewer: animations-specialist (Hive design-review, step 2, re-review of brief revision 2). Date: 2026-12-31.
Worktree: `/pantheon/code/worktrees/ariadne/motion-offer-page` (read only, except this file).

**Verdict: `needs_revision`** (narrow: contract lines and brief edits only, with no redesign and no new chrome motion)

Revision 2 settles both round-1 blockers in principle:
- Embed mode, a fixed 312 px slot that is never scaled, and CORS answer A-B1.
- Per-trigger reduced-motion cases that the frame reports answer A-B2.

The chrome stays still. `offer.css` adds no motion. Thumbnails are plain images, Pick is not `.btn`, and option cards hold no link. The page passes `test/ui-motion-guard.test.ts` unchanged.

I checked the new frame.js and embed contract (ARCH "Revision after research", taken as given) against the pinned catalogue source. Four mechanisms do not do what the brief says they do:
1. Under reduced motion, auto-running `play()` on load moves focus and fills live regions.
2. The forced hover end state does not apply on touch, so "End state shown" is still false on phones.
3. The dark embed leaves `color-scheme: light`, so demos built on `Canvas` paint white rows under light text.
4. Scroll demos still capture the page's scroll.

None of these is blocking alone. Each one is a contract line plus a test.

### What was read

- `brief.md` (rev 2), `wireframe.txt`, `wireframes.html` (no `transition`, `animation` or `@keyframes`; Play is drawn in every frame), `v1-views/05-states.png`, `ui/app/motion.css`, `ui/app/components/SchemeChange.tsx`, `test/ui-guard-exceptions.ts`, `test/ui-motion-guard.test.ts` (`motionBudget`)
- ARCH.md, "Revision after research" and "Open decisions settled"
- Round 1 (`2026-12-31T000201/02-animations.md`, `report.md`) and round 2 step 1 (`01-accessibility.md`)
- The pinned catalogue at `/pantheon/shared/ariadne/home/deps/motion-catalogue/f394dc97…/motion-kit/catalogue/dist/`: `catalogue.html` (setup module 17077-17129, `.cat-stage` line 38, dark stage line 40), `motion-kit.js`, `options.css`, `js/*.js`. This pass read source only. It ran no browser probe.

---

## Round-1 motion findings: status

| Round 1 | Status | Evidence / remainder |
|---|---|---|
| **A-B1** frame shows header, Play clipped, no CORS | **Resolved (design)** | §0.1, §3 item 5, §5: the host strips other options, frame.css hides the header, the slot is 312 px and never scaled, ACAO is sent, and Replay is gone. The `catalogue.ready` Playwright check is in §11. Remainder: Play is drawn on every frame, but the catalogue un-hides it only for options with `play()` (setup module 17112-17116). See N1 below, which agrees with a11y N1. |
| **A-B2** false "end state" | **Resolved in the model**, with new defects in the mechanism | §0.2, §5 messages, §6 two copies, chip outside the frame. The frame.js cases played/forced/rest are right in principle. M-S1 and M-S2 below show where they break. Also see m-1, the brief/runtime mismatch for scroll demos. |
| **A-S1** toggle under OS reduce | **Resolved** | §5: pressed + `aria-disabled` + reason. The host maps `&motion=reduce` to `data-motion`. |
| **A-S2** hover demos silent on touch | **Partly resolved** | A line exists, but its copy ("use Play or focus it with a keyboard") is false: the line shows only when there is no `play()`, and a tap gives no `:focus-visible`. This agrees with a11y N1. |
| **A-S3** card hover fade, ten moving thumbnails | **Resolved** | §0.8, §3 item 7, §9: plain `<img>`, one `ScreenshotThumb` per kind in the kind header, and no `a[href]` inside `.mo-option`. motion.css 134/146 `.card:has(a[href])` no longer matches. The picked wash and edge change at once. |
| **A-S4** weight, white flash, same-site | **Partly resolved** | One option per document is good. Colour scheme: see M-S3. Same-site: ARCH puts the host on `127.0.0.1:<ephemeral>` in the UI process, and the app is also on `127.0.0.1` (topbar "127.0.0.1 only"), so the frames share the app's renderer. Open question 2's example (localhost vs 127.0.0.1) does not match ARCH. See m-4. |
| **A-S5** autoplay, scroll capture, loops | **Partly resolved** | No autoplay on load: resolved. `whenVisible` has one caller (`js/seed-text-effects.js:6`), but how it is disabled matters (m-2). No loops at the pin: there is no `infinite` and no `animation-iteration-count`. The grep test that keeps it that way is not in §9 (agrees with a11y S3). Scroll capture is **not** resolved (M-S4). |
| **A-S6** `MOTION_DEMO_HOST` undefined | **Resolved (spec)** | §9 names a separate entry, gives the reason D24 and lists three checks. The code is in the lane. One added check: frame.css and frame.js must carry no motion of their own (m-5). |
| A-M1 focus sweep looks pressed | Resolved | §5: ✓ required. Pick is `.mo-pick` (still). |
| A-M2 Save hop settles on Saving… | Resolved | §5 note for visual-qa. |
| A-M3 no loading treatment | Resolved | Static "Loading demo…", no shimmer, `ready` handshake. a11y N5 is right that `ready` must be posted under normal motion too. |
| A-M4 catalogue Reduce button in frame | Resolved | Hidden by frame.css. |

## Findings (new or remaining)

### Blocking

None.

### Significant

**M-S1. Under reduced motion, frame.js runs `play()` on load. Several `play()` hooks move focus, open a modal or write to a live region, so every reduced frame that lazy-loads does something no person asked for.** (ARCH frame.js "if hasPlay(id) run play()"; brief §0.2 (a), §6 "Reduced motion, end state", §8 "never takes focus on load"; compounds a11y S2-rest 1 and N4.)
Evidence from the pinned source:
- `js/new-search.js:53`: `new-search-quiet-focus` has `play: () => input.focus()`.
- `js/new-dialogs-menus.js:21`: `open()` calls `dialog.showModal()`, which moves focus into the dialog. The host strips `autofocus`, but `showModal()` still focuses the first focusable control. Its `play` is `open` (lines 60, 143).
- The form, list and toast `play()` hooks write `role="status"` and `aria-live` text, for example `new-loading-*` ("Uploaded.", "Saved"), `new-search` ("n places match"), and toasts that append notices.
- `js/new-toasts-notices.js:176-231`: `new-toasts-undo-timer`'s `play` (archive) starts a 6 s `setTimeout` that dismisses the notice, under reduced motion too. The "end state" disappears 6 s after load, and the inbox count changed with no action.

So a person with OS reduced motion who scrolls through a kind can have focus pulled toward a frame, or a modal open in it, as each frame loads. A screen reader hears status text from each frame. That is the opposite of "Reduced motion is on: this shows the end state, without movement".

*Fix (§5 embed contract, and the lane's frame.js):*
- Run the reduced `play()` silently:
  - During the call, make `HTMLElement.prototype.focus` a no-op, then restore it.
  - Set `aria-live="off"` on the stage's live regions (or `aria-busy="true"` on the stage) until it settles, then restore them.
- Classify options whose `play()` opens a modal (`showModal`) or runs a dismiss timer as `rest`, not `played`. An open modal on load inside a 312 px frame, or a notice that vanishes at 6 s, is not a still end state.
- Add a Playwright check under `reducedMotion: 'reduce'`: after every frame of a kind loads, the parent's `document.activeElement` is not an iframe, and no in-frame live region changed after `ready`.
- State in §6 how many options fall in each case (ARCH already asks the PR to count them).

**M-S2. The forced hover end state does not apply on touch, and it can show the full-motion end state, not the reduced one.** (ARCH frame.js "clone the hover/focus… rules onto a `[data-mk-end]` selector"; brief §0.2 (b), §6; this is A-B2's failure again, on phones.)
- `options.css` holds 71 `@media (hover: hover)` blocks, most of them `(hover: hover) and (pointer: fine)`, for example `.hc-lift:hover` at lines 66-71. A clone that keeps its `@media` context never matches on a phone. frame.js would still report `forced`, so the card says "this shows the end state" over a resting demo on exactly the devices where hover cannot show it either.
- The reduced path changes the hover end state itself. 40 reduce-media rules and 40 `html[data-motion="reduce"]` rules target `:hover`, `:focus` or `:active`. For example, `.hc-lift:hover { transform: none }` under reduce keeps the shadow and drops the 3 px lift (lines 72-86). If the clones are appended out of order, or only the plain `:hover` rules are cloned, the forced state shows a lift the reduced user would never see.
- Some reduced paths keep short colour fades. If `data-mk-end` is set after first paint, those fades run on load with no action.

*Fix (contract lines for frame.js):*
- Clone every rule whose selector contains the pseudo-class, including those inside reduce `@media` and `html[data-motion="reduce"]` rules. Replace `:hover`/`:focus*` with `[data-mk-end]`, which keeps the same specificity.
- Insert each clone directly after its source rule.
- Drop only the `(hover: hover)` and `(pointer: fine)` conditions from the clone's context, and keep `prefers-reduced-motion`.
- Set the attribute with transitions suspended for one frame, the same pattern as `SchemeChange.tsx` and motion.css line 142, before posting `ready`.
- Then confirm by computed style that something changed. If nothing did, report `rest`.
- Add a Playwright check on a coarse-pointer (`hasTouch`, `isMobile`) context: one hover option reports `forced` and differs from rest in computed style.

**M-S3. The dark embed sets the catalogue's dark stage tokens but leaves `color-scheme: light`, so `Canvas`-based demos paint white under light text. The theme is also frozen at load while the app follows the OS live.** (Brief §0.1 "stage is dark… no white flash", §5, §7; ARCH "stage gets `data-cat-theme="dark"`"; compounds a11y S2-rest 3.)
- `catalogue.html:10` sets `:root { color-scheme: light }`. The dark stage rule (line 40) sets `color: #eceae4` and the `--cat-*` tokens, but no `color-scheme`.
- The rows-lists demos use `--nrl-row-bg: Canvas` (`options.css` 4942, 4963 and five more). Swipe uses `var(--mk-swipe-bg, Canvas)` (4924), and 60 rules reference `Canvas`/`CanvasText`. In the dark embed these rows paint white (`Canvas` under a light scheme) with `#eceae4` text, which is about 1.2:1. The motion being judged, for example `new-rows-insert-tint`'s tint mixing `currentColor` into `Canvas`, renders wrongly.
- A frame whose used colour scheme differs from its embedder gets an opaque canvas in Chromium. That is the white flash Decision 1 means to remove.
- The app's theme comes from `prefers-color-scheme` only (no `data-theme` is set; `globals.css` 8, 189, 269), and it reacts live (`SchemeChange.tsx`). A `?theme=` param chosen when `src` is set goes stale when the OS switches at dusk, and every loaded frame stays light on a dark page.

*Fix (§5 and frame.css):* frame.css sets `:root { color-scheme: light dark }` and applies the dark stage tokens under `@media (prefers-color-scheme: dark)` itself, so the frame follows the OS live. Otherwise, the page must re-set each frame's `src` on a `matchMedia` change. Either way the document's scheme must match the page's. Add a Playwright dark-mode check on one `Canvas` demo (rows insert tint): the row background is dark and its text is at least 4.5:1.

**M-S4. "No scroll capture" is not met by "scroll demos scroll inside their own stage box": scrolling inside the stage is the capture.** (Brief §0.11, §5 "keeps scroll demos scrolling inside their own stage box, so the page's wheel and touch scroll are never captured"; wireframe B; round-1 A-S5.)
- `.cat-stage` is `block-size: 16rem; overflow: auto` (`catalogue.html:38`). All 11 scroll-reveal demos use the stage as their scroll container (`js/harvest-scroll-reveals.js`). A wheel or swipe over the frame scrolls the stage until it runs out. Only then does the scroll chain to the page.
- Some stages never chain: `.ntn-spy-scroll` (6277), the `dm-*` dialog bodies (6351-6597) and the inline `ntn-shadow` region (catalogue 11139) set `overscroll-behavior: contain`.
- If the embed document itself overflows 312 px, the frame's own `html` scrolls first.
- On a phone the frame is full width and 312 px tall. Ten of them in a scroll-reveals kind leave only card text as a place to drag the page.

*Fix:*
- frame.css sets `html, body { overflow: hidden }` and overrides `overscroll-behavior: auto` on embed stages and inner scrollers, so the page scroll resumes at the box's end.
- Reword §5 to say exactly that, without claiming "never captured".
- Add a Playwright step: a wheel over a scroll-demo frame at its end scrolls the offer page, and a touch drag over it on a mobile context eventually moves the page.
- If the lane wants zero capture on coarse pointers, the alternative is a stage with `overflow: hidden` under `(pointer: coarse)`, with Play replaying the reveal. The reveal demos already have `play()`.

**N1 (agree with a11y N1, motion angle).** Play exists only for options with `play()`. The wireframes draw "▶ Play" in every frame (`wireframes.html` 274-965, 14 frames), including `05-states.png` E's "Press" card, which is labelled "press-only, no play" and still shows Play. That is self-contradictory.

*Fix:*
- Draw Play only on `play()` options.
- Keep the 312 px slot fixed for all options, so cards in a row stay aligned with no layout jump when a frame loads. Let frame.css paint the empty 56 px row as plain stage.
- Change the touch copy to: "Hover demo: runs on hover or keyboard focus. A touch screen does not show it, here or on your site."

### Minor

- **m-1. The brief and runtime disagree on which case scroll demos fall in.** §3, §6 ("Resting state shown… scroll") and wireframe E say scroll demos show their resting state. All 11 scroll-reveal demos return `play` (`harvest-scroll-reveals.js:47`), so frame.js reports `played`. Under reduce, nothing is hidden (line 25), which is a true end state. The runtime copy will be honest. Correct the brief table and wireframe E so visual-qa does not flag it.
- **m-2. How `whenVisible` is disabled matters.** `motion-kit.js:24-28` runs `fn()` at once when `IntersectionObserver` is missing, and the reveal demos need IO with `root: stage`. Disabling autoplay by stubbing IO would start the decode at once and break the reveals. Write in §5: the host serves a `motion-kit.js` whose `whenVisible` does nothing, or frame.js wraps the one caller, and Play still calls `textDecode`.
- **m-3. Toggle reload blink.** Pressing "Show demos without motion" reloads every loaded frame at once. Each one falls back to "Loading demo…" and repaints, so the whole page blinks. That is not motion and it is acceptable. The optional `postMessage({ motion })` switch from round 1 would avoid it, but frame.js would then have to re-run the case logic. Leave it to the lane.
- **m-4. Same-site.** With the host on `127.0.0.1:<port>` and the app on `127.0.0.1`, frames share the app's renderer process. Each one-option document still links the 253 KB `options.css` and imports all 25 demo modules (setup module 17077-17103), plus any inline `head()` scripts the host does not strip. Before closing open question 2, measure the long tasks while one kind (10 frames) scrolls into view at 4× CPU throttle. If any task exceeds 50 ms beside the page's 140-240 ms transitions, serve the host on `localhost` or `[::1]`, or strip the unused modules and CSS server-side.
- **m-5. The guard for frame.css and frame.js.** Add to §9's `MOTION_DEMO_HOST` tests: the host's own `frame.css` and `frame.js` add no `transition`, `animation` or `@keyframes`, except the one-frame `transition: none` suspend from M-S2. Only catalogue files may carry demo motion. Also add the loop grep from round 1 over the embed output for a sample of options per trigger: `infinite`, `animation-iteration-count`, and `whenVisible` reachable on load. Agrees with a11y S3.
- **m-6. "Tint and press" under reduce.** The forced end state shows the hover half, and the press half stays at rest. The option's `reducedMotion` text covers it ("the button does not shrink"), so the copy holds. Note in §6 that `forced` shows only the hover/focus part of a mixed trigger.

### Accessibility critique cross-check (round 2 step 1)

| a11y | Motion link | Here |
|---|---|---|
| N1 Play missing on CSS-only demos | wireframes draw Play everywhere; the touch copy is false | N1 (agree) |
| N4 live-region chatter | reduced auto-play writes in-frame `role="status"` text as each frame loads | M-S1 |
| N5 `ready` only under reduce | `ready` must be posted in every mode; frame.js runs the case logic only under reduce | agree (A-M3 row) |
| S2-rest 1 no script focus on load | reduced `play()` calls `focus()` / `showModal()` | M-S1 |
| S2-rest 3 stage palette unverified | dark embed keeps `color-scheme: light`; `Canvas` rows go white | M-S3 |
| S3 loop guard missing | still not in §9 | m-5 |
| m1 disabled toggle in full Rose Madder | motion.css already skips the sweep on `aria-disabled`; the visual fix is a11y's | no motion conflict |
| N2 Pick label, N3 sticky aside | no motion involved; the aside scrolling with `overflow-y: auto` adds no motion | no conflict |

## Changes Made

None. This was a read-only critique. The only file written is this report. No probe was run and no scratch was created.

## Remaining Issues

Brief and contract edits (designer plus lane, no owner decision needed):
- M-S1: silent reduced `play()` (focus no-op, live regions muted). Modal and timer demos count as `rest`. Add the focus and live-region Playwright check.
- M-S2: clone rules with media conditions unwrapped and in source order, applied with transitions suspended, verified by computed style. Add the coarse-pointer check.
- M-S3: the embed follows `prefers-color-scheme` with a matching `color-scheme`. Add the dark `Canvas` demo check.
- M-S4: no document scroll in the frame, `overscroll-behavior: auto` on stages, honest §5 wording, and the wheel/touch chaining check.
- N1: Play only on `play()` options, the fixed 312 px slot kept, and new touch copy.
- m-1 to m-6.

Open, already listed: brief §12 question 2 (same-site), to be settled by the measurement in m-4.

## Summary

The page's own motion is right and unchanged from round 1. The chrome stays still beside the demos, and revision 2 removed the last chrome motion near them: the per-card thumbnails' lift and pan, and the card hover fade. The demo contract is now the right shape: embed mode, a fixed unscaled slot, no autoplay, and frame-reported reduced-motion cases.

Four mechanisms still break the contract against the pinned catalogue:
- Reduced auto-play steals focus and talks.
- The forced hover state does not apply on touch, and can show the full-motion pose.
- The dark embed paints `Canvas` demos white and does not follow a live OS switch.
- Scroll demos still hold the page's scroll.

Each one is a frame.js or frame.css line plus a Playwright check. No layout change, new token or chrome motion is needed. Verdict: **needs_revision**.
