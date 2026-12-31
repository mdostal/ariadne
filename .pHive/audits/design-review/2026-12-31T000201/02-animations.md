## Work Report: design-review step 2 (animations-critique), motion-offer-page, artifact_target design

Reviewer: animations-specialist (Hive design-review, step 2). Date: 2026-12-31.
Worktree: `/pantheon/code/worktrees/ariadne/motion-offer-page` (read only, except this file).

**Verdict: `needs_revision`**

The page's own motion is right. `offer.css` adds no transitions, so the chrome stays still next to the demos the person is judging. Every inherited effect the brief lists in §9 matches `ui/app/motion.css` exactly: the row thread at 140 ms, the 3 px thumbnail lift with its label and pan, the outline button's sweep, and the solid button's hop and squash (owner `MOTION_PREFERENCES`). Each one is switched off in motion.css's reduced-motion block. Jump links move focus with no smooth scroll. State changes (picked ring, rating chip, counter, notices) happen at once. The page will pass `test/ui-motion-guard.test.ts` unchanged.

The problem is the **frame**. I loaded the pinned catalogue (`f394dc97…/catalogue/dist/catalogue.html?only=<id>`) in a cross-origin `sandbox="allow-scripts"` iframe at card size. It does not show what the brief and wireframes draw. There are two blocking gaps, both about the demo contract and not the page layout. No redesign is needed.

### What was read and run

- `brief.md`, `wireframe.txt`, `wireframes.html` (CSS and markup), `v1-views/05-states.png`, story `motion-offer-page.yaml` (AC1, AC5), `ui/app/motion.css`, `ui/app/globals.css` (hover rules at 1166-1172, `.btn[aria-pressed]` at 1430), `test/ui-motion-guard.test.ts`, `test/ui-guard-exceptions.ts`, `docs/decisions.md` D24, and step 1's `01-accessibility.md`.
- The pinned catalogue: `catalogue.html` (its `?only=` script at lines 17060-17075, its setup module at 17077+), `motion-kit.js` (`reducedMotion()`, `whenVisible()`), and `js/*.js`.
- A live probe (Playwright Chromium, scratch under `/pantheon/scratch/ariadne/`, removed afterwards). The parent page was on `localhost:<p1>`. The catalogue was served from `127.0.0.1:<p2>`. The iframe was 320 px wide at 16:10 (200 px tall), the size of the wireframe's desktop demo slot. It ran with and without `reducedMotion: 'reduce'`, and with and without an `Access-Control-Allow-Origin` header.

---

## Findings

### Blocking

**A-B1. At card size the frame shows the catalogue's page header, not the demo. The Play button is clipped, and without CORS no demo starts at all.** (Brief §3 "Option card" item 5, §5 "Iframe", Answer 2; wireframes.html 115-119 and 251-254; story AC1 "live demos in the sandboxed frame".)

Measured in the 320×200 frame:

- `?only=` removes the other 178 cards but keeps the page's `<header>`: the h1 "Motion option catalogue", the intro paragraph, the catalogue's own "Reduce motion" button and the budget `<details>`. The kept card's stage starts at y = 1082 px (kit-thread-edge), 1967 px (h-reveal-fade), 2246 px (new-loading-stepped-bar) and 3878 px (kit-text-decode). The document is about 4,100 px tall. Every frame shows only the heading and intro text (probe screenshot: four identical "Motion option catalogue" frames).
- Scrolled to the stage, the stage is 256 px tall in a 200 px frame. The Play button sits in `.cat-controls` below the stage, so it is off-frame. The stage is also inset by the page's side padding and margins.
- The wireframe draws the target centred with "▶ Play" overlaid bottom-right in a 16:10 box. Nothing in the pinned page lays out that way. "Replay" (brief §3 item 5) does not exist. Play is `hidden` for every option without a JS `play()`, which covers all CSS-only hover and press demos (`data-cat-play="kit-thread-edge" hidden`).
- A sandboxed frame without `allow-same-origin` has origin `null`. The page loads `motion-kit.js` and 25 demo modules as `type="module"`, which are CORS fetches. Without `Access-Control-Allow-Origin` on the demo host, all of them fail (440 console errors, `window.catalogue.ready` false, no demo set up). That includes the `blocking="render"` module in `<head>`. With the header sent, every demo initialises.

*Fix (brief §5 and the catalogue contract; this also covers a11y S2):*

1. Specify an **embed mode** for the demo document: either `catalogue.html?only=<id>&embed=1` in dostal-tools, or a per-option document the demo host serves. It shows the stage alone, filling the frame, with its Play control inside the stage box, plus `lang`, a `<title>`, and `color-scheme` set to the app's scheme. There is no header, no budget list, no spec `<dl>`, no code and no catalogue "Reduce motion" button (the page's toggle owns that).
2. Size the slot to the stage, **never scale it**. Use a fixed slot height that fits stage plus Play (about 16-17rem at the desktop slot width, about 290 px wide by the brief's grid), not a 16:10 ratio that comes out about 180 px tall. Do not shrink the iframe with `transform: scale()` or `zoom`. A demo shown at 0.6× turns 4 px of travel into 2.4 px and misreports the very spec line (`… · 2 px · …`) printed above it.
3. The demo host sends `Access-Control-Allow-Origin: *` (or `null`) on the catalogue's JS and CSS. Add a Playwright check that `window.catalogue.ready` is true inside a frame. The parent cannot read it cross-origin, so use `frame.evaluate`, which Playwright allows.
4. Correct the wireframe's demo slot to what embed mode draws.

**A-B2. With reduced motion on, the frame shows the rest state, not the end state, so the card's "this shows the end state" line is false for most options.** (Brief §6 "Reduced motion" row, §10 "Reduced motion" copy, wireframe.txt E line 160-164, `05-states.png` panel E with its "End state" chip; story AC5 "it shows its end state and says so".)

Under `reducedMotion: 'reduce'`, scrolled to the stage at rest:

- kit-thread-edge shows no thread and no lift, its rest state.
- h-solid-tint-press shows the plain button.
- new-loading-stepped-bar shows "0 % · Ready to upload."

The catalogue's reduced path (`html[data-motion="reduce"]` rules, 461 of them, plus 243 `@media (prefers-reduced-motion: reduce)` blocks) makes a triggered change land **at once**. It does not put the demo in its end state on load. That matters because 46 options trigger on "hover focus", 49 on "press", and most of the rest on change or scroll. A reduced frame looks the same as the moving one until the person acts, and then it changes in a snap. The wireframe's "End state" chip is not something the catalogue has.

*Fix (choose one and write it in §5/§6; the AC wording may need the owner):*

- (a) Embed mode, under reduce, applies each option's triggered end state on load (hover, pressed or played state held). The card line stays "this shows the end state". This needs a per-option "end" hook in the catalogue.
- (b) Keep the rest state, change the card copy to "Reduced motion is on: the demo changes at once, without moving. <reducedMotion>", and drop the "End state" chip from the wireframe. Then amend AC5's wording with the owner, since "shows its end state" would no longer be literal.

(a) matches AC5 as written. (b) is honest at the pinned tag with no catalogue work.

### Significant

**A-S1. Agree with a11y S4, with evidence: un-pressing "Show demos without motion" cannot restore motion under an OS reduce setting. Choose a11y option (b).** (Brief §5 last bullet.)
`motion-kit.js` `reducedMotion()` does honour `data-motion="full"` (lines 16-21). But the per-option CSS reduces through 243 `@media (prefers-reduced-motion: reduce)` blocks the demo host cannot override, and the inline demo scripts test `matchMedia(…) || dataset.motion === "reduce"` (e.g. catalogue.html 382, 453). So a11y option (a), a `data-motion="full"` override, would work only for kit-driven JS demos and would leave a mixed, half-moving frame. Write a11y (b) into §5: under OS reduce the toggle starts pressed and `aria-disabled`, with the reason "Your system asks for reduced motion". Toggle-on under OS no-preference does work through `html[data-motion="reduce"]`. The demo host must turn the brief's `&motion=reduce` query into that attribute, because the catalogue does not read the query. Say so in §5, where Answer 2 implies it but the iframe `src` line does not.

**A-S2. Hover-only demos do nothing on a phone, so on touch the "live demo" is a still picture with no explanation.** (Brief §3 "Mobile", §5 "Iframe"; story AC1.)
Every hover option gates its motion behind `@media (hover: hover)` (the catalogue's own Touch line: "Hover parts run only where a real pointer can hover"), and these options have no Play. A tap does not give `:focus-visible`, so the keyboard twin does not fire either. On the phone layout, 46 "hover focus" options and the hover parts of 8 more show their rest state and never move. That matches how the option would behave on the person's own site, which is useful information, but the page has to say it. Adding motion is not the answer.
*Fix:* under `(hover: none)`, a card whose triggers are hover-only adds one static line: "Runs on hover. A touch screen never shows it, here or on your site." Take the text from the option's catalogue `Touch` field. Optionally ask embed mode for a "Show hover" Play that holds the hover state (catalogue side, same as A-B2 (a)).

**A-S3. Inherited chrome motion right next to the demos: each option card gets the linked-card hover fade, and every card has a lifting, panning thumbnail.** (Brief §3 item 5 and §9; `globals.css` 1170 `.card:has(a[href]):hover { border-color: var(--verdigris) }` and motion.css `.card:has(a[href])` 120 ms colour fade; motion.css `.thumb` lift and 2.2 s `object-position` pan.)
§9 lists the `.thumb` motion but not the card rule. Because each `li.card.mo-option` holds the per-card `ScreenshotThumb` link, every option card matches `.card:has(a[href])`. This has three effects:

- **The whole card looks clickable.** Its border fades to verdigris on hover, but the card is not a link.
- **The picked state does not change at once.** `[data-picked]` changes `border-color` (to `--thread`), which now fades over 120 ms while its `box-shadow` ring snaps. That breaks §9's "the picked ring … change[s] at once", and in forced colours the two parts arrive at different times.
- **Hover replaces the picked border.** `.card:has(a[href]):hover` outranks `.mo-option[data-picked]`, so a hovered picked card shows a verdigris border inside a thread ring.

The ten thumbnails also lift 3 px and pan for 2.2 s as a pointer crosses the grid. That is chrome motion beside the motion the person is trying to judge, and the 10:16 crop is meant to show the element, so panning to the page's bottom moves away from it.
*Fix:* adopt a11y S6. Render the per-card "On this site" crop as a plain `<img>`, not `ScreenshotThumb`, and keep one linked thumbnail per kind. That removes the `a[href]`, the card fade, the lift and the pan all at once, with no change to motion.css. If a card ever has to hold a link, scope it out with `:not(.mo-option)` in motion.css and globals.css. That removes motion and adds none, so it stays inside the constraint.

**A-S4. Frame load cost and a white flash in dark mode, on every lazy load and every press of the toggle.** (Brief §5 "Iframe" `loading="lazy"`, §5 toggle "reloads every frame", §7 dark, Answer 3, Answer 7.)

- Each frame parses the whole 1 MB `catalogue.html` (179 cards), runs every demo's `head()` hook (the `?only=` comment says so), fetches 26 modules, and only then deletes 178 cards. That is 10 frames per kind, and 20-30 on a typical page.
- If the demo host is on `localhost:<port>` beside the app, it is **same-site**, so Chromium keeps it in the parent's process. Scrolling a kind into view then parses several MB on the same main thread as the page's own 140-240 ms transitions, and they will stutter.
- The catalogue's `:root { color-scheme: light }` and light `--cat-bg` stay light around a dark `.cat-stage` (the probe showed the light page bands beside the stage). A frame whose scheme differs from a dark parent paints an opaque white canvas until `blocking="render"` clears.
- The toggle reloads every frame at once, so all of that repeats on each press.

*Fix:* embed mode (A-B1) serves only the one option's markup, CSS and module, with `color-scheme` and the stage theme set **server-side** from the app's scheme, so the first paint is already the right colour. State in §5 that the demo host is a different *site* (for example `127.0.0.1` against the app's `localhost`) so frames get their own process, or measure that it does not matter. Optionally, switch the toggle with a `postMessage({ motion: "reduce" | "" })` to each frame instead of a reload. `allow-scripts` permits it, the catalogue's own `#cat-reduce` handler already shows the attribute flip is enough, and there would be no reload flash.

**A-S5. Agree with a11y S3, with evidence: the pinned tag has no loops, but one demo autoplays and the scroll demos capture the page's wheel.** (Brief §5, §9.)

- At `f394dc97` the catalogue has no `infinite` and no `animation-iteration-count`. Its 50 `@keyframes` are one-shot. So WCAG 2.2.2 is met today.
- `kit-text-decode` starts itself through `kit.whenVisible()` (a glyph scramble on rAF) as soon as its frame scrolls 40 % into view. In embed mode, where the stage is visible, that happens on lazy load.
- The 13 "scroll" options use the stage as their scroll container. With the pointer over one of those frames, the wheel scrolls the demo, not the offer page, until the stage runs out. A kind of ten scroll-reveal frames will keep catching the page scroll.

*Fix:* the embed contract says no demo moves until the person acts inside its frame (Play, hover, focus or press), including `whenVisible` demos. Scroll demos start with their content revealed and replay through Play, which they already expose through `play()`. Add a test step that greps the pinned embed output for `infinite`, `animation-iteration-count` and `whenVisible` on load, so a later catalogue pin cannot slip a loop in.

**A-S6. The "one named guard exception (`MOTION_DEMO_HOST`, D24)" does not exist, and the brief does not say what it checks.** (Brief §9 last paragraph; story description "with one named guard exception for that route".)
`MOTION_DEMO_HOST` appears nowhere in `test/`, `docs/decisions.md` or `docs/motion-offer.md`. `ui-motion-guard.test.ts` walks only `ui/`. Its first test also asserts that every `MOTION_EXCEPTIONS` entry is in `app/globals.css` and matches the job-bar sweep, so the demo host cannot be added to that list. Specify it in §9 as a separate named entry in `test/ui-guard-exceptions.ts` with a reason, and a test that checks:

1. The demo route serves only files from the pinned checkout (and the private package's demo page).
2. Its handler lives outside the walked `ui/` tree, or is excused line by line.
3. No `ui/` file imports or inlines catalogue CSS or JS, so demo motion cannot leak into chrome.

### Minor

- **A-M1. A focused toggle looks pressed (compounds a11y S4, and a11y S1 if Pick becomes a button).** The outline `.btn` sweep fills with `--btn-solid-bg` and `--btn-solid-ink` on `:focus-visible` and hover (motion.css), which is exactly the `.btn[aria-pressed="true"]` look (globals 1430). On "Show demos without motion", the ✓ icon is the only difference between "focused, off" and "on". The brief already requires the icon (§8 "Toggle: a check icon"), so keep it non-optional. If a11y S1's `<button aria-pressed>` is adopted for Pick, do **not** give it `.btn`. Keep the still `.mo-pick` look so ten Pick buttons do not each sweep beside the demos, and "focused" cannot be mistaken for "Picked".
- **A-M2. "Saving…" drops the hop.** When Save becomes `aria-disabled` under a resting pointer, `.btn-solid:hover:not([aria-disabled="true"])` stops matching, and the 2 px hop settles back over 200 ms. That is inherited and within budget. Note it in §5 so visual QA does not report it as a bug.
- **A-M3. No loading treatment for the demo slot.** Between `src` and first paint the slot is empty. Give `.mo-demo` a static centred "Loading demo…" label behind the iframe (text only, no shimmer: the budget allows none and the chrome must stay still), which the frame's first paint covers. This pairs with a11y C5's `postMessage` "ready" handshake and timeout for the "did not load" state.
- **A-M4. Catalogue button inside the frame.** The catalogue's own "Reduce motion" toggle (`#cat-reduce`) would sit inside every frame beside the page's toggle and could disagree with it. Embed mode drops it (A-B1).

### Accessibility-critique cross-check (animations that compound step 1's issues)

| a11y | Motion link | Here |
|---|---|---|
| B1 chip focus | none: chips have no transition, so the fix (`input:focus-visible + span` outline) appears at once | no conflict |
| S1 Pick group | moving the pick with arrow keys changes `data-picked`; with the inherited card fade (A-S3) the border trails the ring | A-S3, A-M1 |
| S2 frame contract | the frame shows the header, not the demo; CORS; Play clipped | A-B1, A-S4 |
| S3 autoplay | no loops at the pin; one `whenVisible` autoplay; scroll capture | A-S5 |
| S4 toggle vs OS | confirmed from catalogue source; choose (b) | A-S1, A-M1 |
| S6 thumbnails | removing them also removes 10× lift and pan and the card hover fade | A-S3 |
| C5 load detection | the slot needs a static loading label as well | A-M3 |

## Changes Made

None. This was a read-only critique. The only file written is this report. The probe script and screenshots lived in `/pantheon/scratch/ariadne/` and were removed.

## Remaining Issues

Owner or catalogue-side decisions:
- **A-B1 / A-S4 / A-S5:** an embed mode for the pinned catalogue page (dostal-tools) or a per-option document from the demo host: the stage only, Play inside it, no autoplay, scroll demos pre-revealed, server-side colour scheme, and a CORS header. Reopen open question 2. Until it exists, the page cannot show live demos at card size.
- **A-B2:** AC5's "end state" means either a catalogue "end" hook, (a), or a copy change plus an AC amendment, (b). The owner decides the AC wording.
- **A-S1:** confirm a11y S4 option (b), a disabled toggle under OS reduce.

Brief edits the designer can make directly: A-S2 (touch copy), A-S3 (adopt a11y S6), A-S6 (spec the guard entry), A-M1 to A-M4.

## Summary

The chrome motion holds the project rule. `offer.css` has no motion. The page inherits only motion.css's existing, budgeted effects and the owner's named picks, all of which reduced motion stops. The page stays still beside the demos, which is the right stance for a page where people judge motion.

The demo frame, which is the reason the page exists, does not work as designed against the pinned catalogue:
- In a card-sized sandboxed frame it shows the catalogue's header, the stage overflows the slot and Play is clipped.
- With no CORS header, no demo starts.
- Under reduced motion it shows the rest state, not the "end state" the card claims, so AC5 is not met.

Smaller gaps:
- The toggle cannot override OS reduce.
- Hover demos are silent on touch.
- An inherited card hover fade disturbs the picked ring.
- Thirty full-catalogue frames are expensive and flash white in dark mode.
- The named demo-host guard exception does not exist yet.

None of these needs a new layout or new chrome motion. They need a written embed contract for the frame and some brief edits. Verdict: **needs_revision**.
