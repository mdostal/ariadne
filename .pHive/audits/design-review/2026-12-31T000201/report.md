## Work Report: Design Review — 2026-12-31T000201

Synthesis (step 4) by the ui-designer, /plugin-hive:design-review, artifact_target: `design`. Subject: the motion offer page (`.pHive/design/motion-offer-page/`: `brief.md`, `wireframe.txt`, `wireframes.html`, `v1.png`, `v1-views/01` to `05`, `selected.txt` = 1). Inputs: `01-accessibility.md` (accessibility-specialist), `02-animations.md` (animations-specialist, with a live probe of the pinned catalogue in a sandboxed frame), `03-design.md` (ui-designer). All three specialists returned `needs_revision`, and none asked for a redesign.

I checked the main citations against the worktree before merging: `wireframes.html` 134 (`.mo-chip input{…opacity:0…}`), `brief.md` 70 (`aspect-ratio: 16/10`, "Play/Replay"), 142 (`name="pick-<kind>"`), 145 (`data-picked` 1 px ring), 157 ("A person may un-press it"), 247 (`MOTION_DEMO_HOST`) and 269 (open question 2). They all hold.

Each finding names how it gets resolved:
- **Decision**: a person (the owner, or the owner plus the designer) has to choose. Where the specialists agree, the recommended choice is given.
- **Brief**: the designer edits the brief or wireframe directly.
- **Code**: work in the implementation lane, or catalogue-side work in dostal-tools.

Findings that the specialists raised more than once are merged. The source ids are kept in brackets so the critiques can be traced.

## Findings

### Blocking

- `brief.md:§3 Option card item 5, §5 Iframe; wireframes.html:.mo-demo; v1-views/01,02,03` — **The demo slot, which is the main element on the page, cannot render as drawn.** [A-B1, D-B1, A-M4, part of a11y S2] The live probe of the pinned catalogue (`catalogue.html?only=<id>` in a 320×200 `sandbox="allow-scripts"` frame) shows the catalogue's own header (h1, intro, its "Reduce motion" button, the budget list). The option's stage starts 1,000 to 3,900 px down the page. Scrolled into view, the 256 px stage overflows a 16:10 slot of about 180 px, and Play is clipped below it. "Replay" does not exist, and Play is `hidden` on every CSS-only hover or press demo. Without `Access-Control-Allow-Origin`, all 26 module scripts fail in the null-origin frame (440 errors) and no demo starts. Resolution:
  - **Code** (dostal-tools or the demo host): an embed mode, either `?only=<id>&embed=1` or a per-option document, showing the stage only with Play inside the frame. It needs `lang`, a `<title>`, a server-set `color-scheme`, a CORS header, and no catalogue "Reduce motion" button.
  - **Brief**: a fixed slot height of about 17rem that fits the stage plus Play. Never `transform: scale` or `zoom`, because scaling misreports the printed spec. Match or stack the "On this site" crop to that height, remove "Replay", and redraw the slot in `wireframe.txt` A/B/E and `wireframes.html`.
  - **Code**: a Playwright `frame.evaluate` check that `window.catalogue.ready` is true. [severity: blocking] [domain: motion]
- `brief.md:§6 Reduced motion, §10 copy; wireframe.txt:E 160-164; v1-views/05-states.png:panel E; story AC5` — **Under reduced motion, the card says "this shows the end state" for options that show their rest state.** [A-B2, D-B2] The catalogue's reduced path makes a triggered change land at once. It does not put the demo in its end state on load. The lane's forced class from hover and focus rules covers JS `play()` and hover/focus demos. It does not cover press-only (`:active`), change, scroll or private demos. The "End state" chip in panel E is drawn by neither the catalogue nor the host. Resolution:
  - **Brief**: a per-trigger rule. Run `play()` if the option has one. Otherwise force the hover/focus end state, or the held `:active` state for press. When no end state can be derived, use the copy "Reduced motion is on: this demo changes at once, without moving. <reducedMotion>". The host reports which case applied (a server-side flag or `postMessage`), and the card copy follows it. Move the "End state" caption outside the frame and show it only when an end state is actually shown.
  - **Decision**: the owner approves AC5's wording for the fallback case. [severity: blocking] [domain: motion]
- `wireframes.html:133-138 (.mo-chip input{opacity:0}); brief.md:§8 Focus order, §4` — **Rating chips show no keyboard focus (WCAG 2.4.7, G1 rule (i)).** [a11y B1] The global brass ring draws on the input, which has `opacity:0`. Nothing marks focus on the visible `span` across 14+ rating groups. Resolution, **Brief**: add `.mo-chip input:focus-visible + span { outline: 2px solid var(--focus-ring-color); outline-offset: 2px }`, plus a forced-colours twin with `Highlight`. Keep the 2 px offset so the ring never touches a chosen chip's fill. Brass on `--btn-solid-bg` is 1.94:1 light and 1.07:1 dark. Brass on `--ink` (the new chosen fill, see D-S1) also fails in dark. [severity: blocking] [domain: accessibility]

### Significant

- `brief.md:§5 Pick, §8 Groups and Focus order item 3` — **The per-kind Pick radio group spans ten cards, so Tab skips most "Pick this" controls, and arrow keys re-pick across whole cards.** [a11y S1, D-S2, A-M1] Arrow keys re-target "Make it my default" and toggle the out-of-budget notice as they move. The group has no legend, so the footer "No pick for this kind" carries no kind name. Resolution, **Decision**, with all three specialists recommending the same option: each card gets `<button type="button" aria-pressed>` "Pick" with hidden text naming the option, reading "✓ Picked" when pressed, and at most one pressed per kind. Use the still `.mo-pick` style, never `.btn`, so it does not sweep beside the demos and focus does not look like Picked. Replace the footer radio with "Clear pick for <kind>". Rewrite §8's focus order to match. [severity: significant] [domain: accessibility]
- `brief.md:§5 Show demos without motion (line 157), Answer 2` — **"Show demos without motion" cannot restore motion under an OS reduce setting, so its pressed state would be false.** [a11y S4, A-S1, toggle part of D-B2] The catalogue's 243 `@media (prefers-reduced-motion)` blocks and its inline `matchMedia` checks ignore `data-motion="full"`, so a11y option (a) would leave frames half-moving. Resolution, **Decision**, all three recommending a11y option (b): under OS reduce, the toggle starts pressed and `aria-disabled`, with the reason "Your system asks for reduced motion". Delete the "un-press to watch a demo play once" promise. **Brief**: state that the demo host turns `&motion=reduce` into `<html data-motion="reduce">`, because the catalogue does not read the query. [severity: significant] [domain: motion]
- `brief.md:§5 Iframe, §9 last paragraph, Answers 2-3, open question 2` — **The embed has no written accessibility and no-autoplay contract, and the axe gate reaches inside the frame.** [a11y S2, a11y S3, A-S5, D-S6] At the pinned tag there are no loops, but `kit-text-decode` starts itself through `whenVisible` on lazy load, and the 13 scroll demos capture the page's wheel. The lane notes do not cover any of this. Resolution, **Brief** plus **Code** (dostal-tools), verified on the pinned tag:
  - no `autofocus`, no focus on load, no Tab or Escape trap
  - a visible focus ring on Play and on the target, plus `.mo-demo:focus-within` on the parent
  - `lang` and a `<title>`, and Play named "Play <option>"
  - no motion until the person acts, `whenVisible` demos included, and a Pause control for anything that loops
  - scroll demos load already revealed
  - stage contrast of 4.5:1 for text and 3:1 for UI, in both themes
  - a Playwright Tab-in/Tab-out check, and a grep of the embed output for `infinite`, `animation-iteration-count` and `whenVisible`

  **Decision**: whether the axe gate scans the frame. If it does not, that has to be a named exception, never a silent `exclude`. [severity: significant] [domain: accessibility]
- `brief.md:§5 Pick (data-picked), §3 item 1 (.mo-house); wireframes.html:108,110,137; v1-views/01-desktop-light.png` — **Rose Madder is overused, against the brand rule, and the pick is the quietest mark on the card.** [D-S1] Madder marks the picked ring, the house-default label, the chosen rating chip, links and Save. `brand-system.yaml` keeps primary for buttons, links, the active tab and the thread, and says `primary_soft` is "Not for selection". In the 1440 render, a filled rating chip outweighs the picked ring. Resolution, **Brief**:
  - Picked card: use the house selected idiom (globals.css 1144): a `--verdigris-soft` head band, a 3 px inset `--thread` edge and a "✓ Picked" badge.
  - Chosen rating: an `--ink` fill with `--paper-raised` text (14.67 / 13.62).
  - "Your house default": `--neutral-state-bg` with `--ink-soft` text, or a plain `.tag`.
  - Update the forced-colours list and the contrast table. [severity: significant] [domain: design]
- `brief.md:§5 Save, §10; states table; v1-views/03-mobile-light.png ("· not saved")` — **There is no unsaved-changes state, so a session of ratings, picks and notes can be lost without warning (Nielsen 1 and 5).** [D-S3] "✓ Saved at…" stays on screen after later edits, the jump list shows "✓ Picked" for picks that were never saved, and leaving the page gives no warning. Resolution, **Brief**:
  - Track a dirty count, and replace "Saved at…" with "Unsaved changes: n", mirrored in the jump list Save entry and the phone bar.
  - Add a `beforeunload` prompt and an in-app navigation guard.
  - Show "Picked, not saved" per kind.
  - When picks cannot be saved, say "Changes here cannot be saved" next to the controls. [severity: significant] [domain: design]
- `brief.md:§3 kind footer, §5 Out-of-budget notice; v1-views/01, 03; 05-states.png panel G` — **The outcome of a pick is far from the card and is not announced.** [a11y S5, D-S4] The note, the default and the out-of-budget notice sit in the kind footer, about 3,500 px below on desktop and up to about 10,000 px on a phone. Screen readers hear nothing when the notice or the "Your pick" line changes. Resolution, **Brief**:
  - Add a one-line pick summary under each kind's "Why it is offered" ("Your pick: <name> · ✓ fits the budget · Note and default ↓"), as a per-kind `aria-live="polite"` region that carries the out-of-budget words.
  - Point each Pick's `aria-describedby` at its card's budget badge.
  - On phones, add a "Kinds" link in the sticky bar and a "Next: <kind> ↓" link at the end of each section. [severity: significant] [domain: accessibility]
- `brief.md:§3 Option card item 5, §4 Screenshots, §9; globals.css 1170; motion.css .card:has(a[href]), .thumb` — **Each card has its own linked, animated thumbnail, which adds identical links, extra Tab stops and chrome motion beside the demos.** [a11y S6, A-S3, D-S5] The thumbnails are ten identical "Open state" links per kind, and a three-kind page has about 150 Tab stops before Save. Every card matches `.card:has(a[href])`, so it fades its border on hover as if it were a link. The 120 ms border fade lags the picked ring, and hover overrides the picked border. Ten thumbnails lift 3 px and pan for 2.2 s next to the motion being judged. Resolution, **Brief**:
  - Make the per-card crop a plain `<img alt="">`. The story requires the crop, not the link.
  - Keep one linked thumbnail per kind.
  - Keep the demo target out of the Tab order unless its trigger is focus.
  - Add "Save picks" to the mobile `<details>` jump list.
  - If a card ever needs a link, add `:not(.mo-option)` to the motion.css and globals.css rules. [severity: significant] [domain: motion]
- `brief.md:§3 Mobile; wireframes.html:163; v1-views/03-mobile-light.png` — **The sticky phone save bar, about 100 px tall, covers about 40 % of a zoomed short viewport (WCAG 1.4.10).** [a11y S7] At 400 % zoom a 1280×1024 screen becomes 320×256 CSS px, and the bar covers about 40 % of it. The phone layout also does not say where "Picking as" goes, or that only one Save region is exposed. Resolution, **Brief**: under `@media (max-height: 32rem)`, drop `sticky` or shrink the bar to the button and status. Place "Picking as" in the phone layout. State that only one "Save picks" and one Save region exist in the accessibility tree at any width. [severity: significant] [domain: accessibility]
- `brief.md:§3 Mobile, §5 Iframe; story AC1` — **On touch screens, hover-only demos never move and nothing says why.** [A-S2] 46 hover/focus options, plus the hover parts of 8 more, gate their motion behind `(hover: hover)` and have no Play. Resolution, **Brief**: under `(hover: none)`, add the static line "Runs on hover. A touch screen never shows it, here or on your site.", taken from the option's catalogue `Touch` field. **Code** (optional): a held "Show hover" Play in embed mode. [severity: significant] [domain: motion]
- `brief.md:§5 Iframe (loading="lazy"), §5 toggle (reloads every frame), §7 dark, Answers 3 and 7` — **20 to 30 frames each parse the whole 1 MB catalogue, can share the page's main thread, and flash white in dark mode.** [A-S4] Each frame runs every `head()` hook and fetches 26 modules before it strips 178 cards. A `localhost` demo host is same-site, so its frames share the parent's process and can make the page's own transitions stutter. The catalogue's `color-scheme: light` paints white around a dark stage. The toggle reloads every frame at once. Resolution:
  - **Code**: embed mode serves one option's markup, CSS and module, with the scheme set on the server.
  - **Brief**: the demo host is a different site (for example `127.0.0.1` against `localhost`), or there is a measurement showing it does not matter.
  - Optional: the toggle sends `postMessage` to each frame instead of reloading it. [severity: significant] [domain: motion]
- `brief.md:§9 last paragraph (line 247); story description; test/ui-guard-exceptions.ts` — **The "named guard exception `MOTION_DEMO_HOST` (D24)" does not exist, and nothing says what it checks.** [A-S6] It cannot go into `MOTION_EXCEPTIONS`, because that list's first test requires its entries to be in globals.css. Resolution, **Brief** then **Code**: a separate named entry in `test/ui-guard-exceptions.ts`, with a reason, and tests that check three things:
  - the route serves only files from the pinned checkout and the private demo page
  - its handler lives outside the walked `ui/` tree, or is excused line by line
  - no `ui/` file imports or inlines catalogue CSS or JS [severity: significant] [domain: motion]

### Cosmetic

- `brief.md:§3 kind footer, §8 Groups` — "Note on your pick (optional)" and "No pick for this kind" repeat with the same name on each kind. Add the kind name as hidden text (2.4.6). [a11y C1] **Brief**. [severity: cosmetic] [domain: accessibility]
- `brief.md:§3 Option card item 4` — The full `linear()` easing is only in `title`, which keyboard and touch users cannot reach. Use hidden text or a `<details>`. [a11y C2] **Brief**. [severity: cosmetic] [domain: accessibility]
- `brief.md:§5 Save, §10` — Screen readers read the "✓" and "✕" in the live status and error text aloud as symbols. Render them as `Icon aria-hidden`. [a11y C3] **Brief**. [severity: cosmetic] [domain: accessibility]
- `wireframes.html:138; brief.md:§5 Rating` — When "Not rated" is chosen, only a dashed border instead of a solid one marks it. Add an icon or the filled chosen treatment. [a11y C4] **Brief**. [severity: cosmetic] [domain: accessibility]
- `brief.md:§6 Demo did not load` — A sandboxed cross-origin frame fires `load` even for an error page, so the slot cannot detect a failure. Add a `postMessage` "ready" handshake with a timeout, and a static "Loading demo…" label behind the frame (text only, no shimmer). [a11y C5, A-M3] **Brief** plus **Code**. [severity: cosmetic] [domain: accessibility]
- `brief.md:(unspecified)` — The page `<title>` is not specified (2.4.2). Suggested: "Motion offer · <target> · Ariadne". [a11y C6] **Brief**. [severity: cosmetic] [domain: accessibility]
- `brief.md:§7 contrast table` — The brass ring on the tinted fills (`--verdigris-soft`, `--neutral-state-bg`, `--madder-soft`, `--warn-bg`, `--crit-bg`) passes with thin margins, 3.04 to 3.14:1. Do not lighten these fills, and keep the 2 px offset. [a11y C7] **Brief** (note). [severity: cosmetic] [domain: accessibility]
- `brief.md:§8 Toggle` — The outline `.btn` sweep on focus looks the same as `[aria-pressed="true"]`, so the ✓ icon on "Show demos without motion" is the only cue and must be required, not optional. [A-M1] **Brief**. [severity: cosmetic] [domain: motion]
- `brief.md:§5 Save` — The Save button's 2 px hover hop drops back over 200 ms when the button becomes `aria-disabled` during "Saving…". This is inherited and within budget. Note it so visual-qa does not flag it. [A-M2] **Brief** (note). [severity: cosmetic] [domain: motion]
- `v1-views/01-desktop-light.png:Why it is offered` — Raw field ids appear in user copy, for example "(contrast.json ActionFill)" and "(graph.states: 14)". Drop them, or move them into a "Source" `<details>`. [D-M1] **Brief**. [severity: cosmetic] [domain: design]
- `brief.md:§3 budget badge` — The badge shows rule ids ("max-duration, scale-range") while the footer uses words. Use the words in the badge too. [D-M2] **Brief**. [severity: cosmetic] [domain: design]
- `v1-views/01-desktop-light.png:fact tiles` — At 1440 px the six tiles wrap 5 + 1, leaving "Private entries" alone. Use a fixed 3 × 2 grid on desktop. [D-M3] **Brief**. [severity: cosmetic] [domain: design]
- `brief.md:§5 Show demos without motion` — On desktop the toggle is only at the top of the page. Move the single control to the foot of the sticky jump aside. [D-M4] **Brief**. [severity: cosmetic] [domain: design]
- `v1-views/05-states.png:panel C` — "Saved picks could not be read" uses the crit treatment, though the page still works. Use the warn `.notice`, and keep crit plus `role="alert"` for a refused offer. [D-M5] **Brief**. [severity: cosmetic] [domain: design]
- `brief.md:§3 Option card` — Each card has about ten groups, against a guide of 7. Set the spec line and the history in a quieter secondary block. [D-M6] **Brief**. [severity: cosmetic] [domain: design]
- `v1-views/01-desktop-light.png:sheet title` — The sheet title says "two kinds folded", but Answer 7 keeps every section open. Retitle it "abbreviated in this sheet". [D-M7] **Brief**. [severity: cosmetic] [domain: design]

## Changes Made

## Remaining Issues

**Decisions for a person** (owner, or owner plus designer). Each has a recommended choice where the specialists agree:
1. AC5 wording for options with no end state the host can derive (blocking item 2). Recommended: keep AC5 literal where an end state can be shown, and use the honest fallback copy elsewhere.
2. The Pick control model (significant). All three recommend `aria-pressed` buttons.
3. The toggle under an OS reduce setting (significant). All three recommend a11y (b): start pressed and `aria-disabled`, and drop "un-press to watch".
4. Whether the axe gate scans the demo frame (significant, embed contract). If it does not, it needs a named exception.
5. Reopen open question 2 (`brief.md` line 269). The pinned catalogue does not support the assumed `?only=` embed. Decide whether embed mode lives in dostal-tools (a new pin) or in the demo host (a per-option document).

**Brief and wireframe fixes the designer can make now:**
- Blocking items 1 (slot size and redraw) and 3 (chip focus), and the brief half of blocking item 2.
- Every significant item, once decisions 2 to 4 are settled: brand selection idiom, unsaved state, pick summary and live region, thumbnails as `<img>`, short-viewport save bar, touch copy, demo host on a different site, spec for `MOTION_DEMO_HOST`.
- All cosmetic items.
- Then regenerate `wireframes.html`, `v1.png` and `v1-views/01` to `05`.

**Code (implementation lane, or catalogue-side in dostal-tools):**
- Embed mode: the stage only, Play inside it, CORS header, server-set colour scheme, no autoplay including `whenVisible`, scroll demos already revealed, focus ring, `lang`/`title`.
- A per-option end-state hook, or a server-side flag saying which reduced-motion case applies.
- The `ready` `postMessage` handshake.
- The `MOTION_DEMO_HOST` guard entry and its tests.
- Playwright checks: `catalogue.ready` inside the frame, Tab in and Tab out, the axe frame scope, and a grep of the embed output for loops.

## Summary

The page's structure is sound:
- Run facts, a one-line D22/D24 notice, a sticky jump list, one section per kind, not-offered lists with the CLI route, and Save at the end.
- It reuses the house shell and components, adds no tokens and no chrome motion, and passes the motion guard unchanged.
- The copy is plain and honest, and the states table is complete.
- Every contrast pair in the brief reproduces exactly.

It is not ready for `implement`. The demo frame is the reason the page exists, and the live probe shows it cannot work as drawn against the pinned catalogue: the frame shows the catalogue header, Play is clipped, and without CORS no demo starts. The reduced-motion "end state" promise is false for press, change and scroll demos. Rating chips have no visible focus.

Eleven significant gaps follow. Most are about the embed contract (accessibility, autoplay, load cost, the guard exception) and the pick: a radio model that arrow keys can re-pick, a brand-breaking selection colour that leaves the pick weaker than the ratings, a footer thousands of pixels away, and no unsaved-changes state.

None of this needs a new layout or new chrome motion. It needs a written embed contract, three owner decisions where the specialists already agree on the answer, brief and wireframe edits, and catalogue-side work.

## Verdict

needs_revision
