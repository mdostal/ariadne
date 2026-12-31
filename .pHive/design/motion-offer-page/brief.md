# Design brief: motion offer page

| | |
|---|---|
| Topic | `motion-offer-page` |
| Surface kind | screen |
| Route | `/motion/offer/<snapshot id>` (`ui/app/motion/offer/[id]/page.tsx`), beta. Page `<title>`: "Motion offer · <target> · Ariadne" |
| Linked story | `motion-offer-page` (epic `motion-grading`, slice S8), step `ui-design` |
| Source | standalone `/plugin-hive:design` (Phase 0 inline, sequential; `--include-constraints` off) |
| Renditions | **1, the only rendition.** `selected.txt` holds `1`. |
| Revision | **3.4** (2026-12-31): fold the kinds, orchestrator ruling 2026-12-31 (PR #71; see "Revision 3.4" at the end). **3.3** (2026-12-31): after visual QA `.pHive/audits/visual-qa/2026-12-31T0757/`, the text follows the build: a constant "Pick" label (3.1 O1) with the 3.2 D6 ink fill, the demo embed sized to the 310 px inside the slot's edge (254 px stage + 56 px Play row), and a wider desktop "Your site" box that follows the image. **3.2** (2026-12-31): design critique `.pHive/audits/ui-audit/2026-12-31T065007/03-design.md` D1, D3, D4, D6 and D8, built: one "Your site" figure per kind (whole screenshot, beside the options) in place of the per-card picture and the header thumb; save-state outside-budget copy; a plain Private entries tile; the pressed Pick's ink fill; no empty band under a demo without Play. D2, D5, D7 and D9 wait for the owner. **3** (2026-12-31): matches the build (`ui/app/motion/offer/[id]/page.tsx`, `OfferForm.tsx`, `offer.css`) and the lane's settled decisions, after design review round 2 (`.pHive/audits/design-review/2026-12-31T003931/`; section 0b). Revision 2 (2026-12-31) answered review `2026-12-31T000201` (section 0). Revision 1: 2026-12-30. |
| Sign-off | **Pending with the owner**, for the wireframes and the brief. The designer cannot ask the owner in this run, so the protocol's two blocking touchpoints are recorded as pending in `index.yaml`. |
| Wireframe path | **Fallback.** The Frame0 CLI (`cli-anything-frame-zero`) is not installed, and Frame0 cannot run headless here, so there is no `.f0`. The founder accepted HTML, PNG and ASCII as the wireframe of record for G1, and the same applies here. |
| Files | `wireframe.txt` (ASCII: desktop, the demo slot, mobile, states A to K) · `wireframes.html` (static, no scripts, links `../../brand/tokens.css`) · `v1.png` (whole sheet) · `v1-views/01-desktop-light.png`, `02-desktop-dark.png`, `03-mobile-light.png`, `04-mobile-dark.png`, `05-states.png` |

## 0. Revision 2 decisions

The implementation lane made these decisions after design review 2026-12-31T000201. The body of this brief has been edited to match them.

1. **Embed mode lives in Ariadne's demo host, not dostal-tools.**
   - The host strips every other option server-side. Its own stylesheet hides the catalogue header, nav, footer and card text, so only the option's stage shows, with a Play button below it **when the option has `play()`** (corrected in revision 3).
   - The slot has a fixed height and is never scaled: 312 px at full card width. The frame fills it inside its 1 px border (310 px). With `play()` that is a 254 px stage plus a 56 px Play row. Without it, the whole frame is stage.
   - There is no Replay; Play replays.
   - The stage follows the OS colour scheme live, and the frame background matches it, so there is no white flash. There is no theme query (revision 3).
   - `Access-Control-Allow-Origin: *` is sent on public files.
2. **Reduced motion, per trigger:**
   - (a) A demo with `play()` runs it once. Under reduced motion that is instant and gives the end state.
   - (b) A hover/focus demo gets its hover/focus rules applied as a forced end state.
   - (c) Anything else shows its resting state. Measured on the pinned catalogue, that is 4 of 179 options (`kit-press`, `ha-new-outline-squish`, `kit-navigation-line`, `kit-title-morph`), plus private entries. Scroll reveals have `play()`, so they are case (a). (Corrected in revision 3.)

   The frame tells the page which case applied, through `postMessage`, checked by `event.source`. The card copy then says exactly that: "Reduced motion is on: this shows the end state, without movement." or "Reduced motion is on: this demo has no still end state; it shows its resting state, without movement." The option's `reducedMotion` text is always added. The case chip sits outside the frame.
3. **"Show demos without motion"** starts pressed and disabled when the OS asks for reduced motion, and says why.
4. **Rating chips** get a visible `:focus-visible` outline on the chip (input + span), with a 2 px offset, using the existing focus token.
5. **Pick is one "Pick" button per card** (`aria-pressed`), not a radio group.
   - The picked card uses the house selected style: a `--verdigris-soft` wash plus the thread edge (`.row[aria-current]` in `ui/app/globals.css`: `background: var(--verdigris-soft); box-shadow: inset 3px 0 0 var(--thread)`).
   - Rose Madder is not used for selection.
   - "No pick for this kind" is a button too (revision 3: now a plain "Clear pick" button, 0b.10).
6. **A pick summary sits in each kind's header** ("Picked: Tint and press · fits the budget · default"), announced with `aria-live="polite"`. The budget notice goes there too. On phones, a "Kinds" link sits in the sticky bar.
7. **Unsaved changes:** the save bar shows "Unsaved changes", the page warns on leave (`beforeunload`), and "Saved at" clears after a later edit.
8. **Per-card site screenshots become plain images** (not links, no hover motion). One linked screenshot per kind, in the kind header, opens the state page.
9. **The phone sticky save bar stops being sticky** when the viewport is short (`max-height: 500px`) or zoomed.
10. **Hover demos on touch:** a line in the card, shown only under `(hover: none)` when the trigger has hover. Without `play()` it reads "Hover demo: runs on hover or keyboard focus. A touch screen never shows it, here or on your site." With `play()` it reads "Hover demo: on touch, use Play or focus it with a keyboard." (Revision 3, D2-S3.)
11. **Frames and the embed rules:**
    - Frame attributes (rev 3.4: no `loading="lazy"`; the fold bounds the frames): `title="Demo: <option name>"`, `sandbox="allow-scripts"`, `referrerpolicy="no-referrer"`.
    - No autofocus: the host strips autofocus attributes.
    - Scroll demos: the stage scrolls inside its own box (see §5 for how the wheel behaves over it).
    - No autoplay on load: the host disables `whenVisible` autoplay, and Play starts it.
    - `lang` and `<title>` are on the embed document.
12. **The guard exception** is named `MOTION_DEMO_HOST` in `test/ui-guard-exceptions.ts`. The implementation adds it.
13. **The `pickedBy` select stays**, defaulting to owner.

Section 11 maps every review finding to where it is now handled.

## 0b. Round-2 decisions (revision 3, matches the build)

Settled by the lane after design review round 2 (`ARCH.md` "Open decisions settled" and "After design review round 2", `CONTRACT.md`), and built in `ui/app/motion/offer/`. Where they differ from section 0, this section wins. Two items are review fixes the build has not made yet (as of this revision): 10 ("Clear pick") and 11 (touch copy). `OfferForm.tsx` still renders "No pick for this kind" with `aria-pressed`, and the no-Play touch line "…on touch, focus it with a keyboard, or open it on a device with a pointer." Visual QA should hold the build to this brief.

1. **Embed paths:** `/public/<commit>/embed/<option id>[?motion=reduce]` and, for private entries, `/private/embed/<entry id>`, both on the demo host's own loopback origin.
2. **Play only with `play()`.** The demo target inside the frame stays focusable, as the keyboard twin of hover. The frame's Tab stops are the target, then Play when there is one. Play is never the only stop.
3. **Frame message**, posted in every mode: `{ type: 'ariadne-demo', id, endState: 'played' | 'forced' | 'rest' | 'moving', hasPlay }`. `moving` means motion is allowed and the demo is live. The page accepts a message only when `event.source` is that frame's `contentWindow`, `type` and `id` match, and `endState` is a known value.
4. **Theme:** there is no theme query. The frame's script follows `matchMedia('(prefers-color-scheme: dark)')` live, sets the stage's dark theme and `color-scheme` on `<html>`, and its stylesheet paints the page ground.
5. **Reduced motion, measured** (`end-state-counts.json`, 179 options): 118 `played`, 57 `forced`, 4 `rest`. Before the end-state play, `focus()` is made a no-op and `showModal()` calls `show()`; both are restored after. Hover and focus rules are copied out of their `(hover: hover)` wrappers, so phones get the end state too.
6. **Aside:** sticky, with `max-height: calc(100vh - 5.5rem)` and `overflow: auto`. It scrolls on its own.
7. **axe:** the page scan excludes the demo frames, as a named exception. Each embed document gets its own full axe scan, opened directly at the demo host URL, in its own test.
8. **Private frames:** the package's demo page, served by the demo host from the judge's checkout and framed with `sandbox="allow-scripts allow-same-origin"` on the demo host's origin. With no checkout, the slot reads "No demo: the private package's demo page is not on this machine." A private pick cannot be a house default, because the CLI refuses it.
9. **Pick naming (D2-S2):** the visible label and the accessible name match (WCAG 2.5.3). The visible label is the constant word "Pick" (revision 3.1, O1), and the name is that word plus a hidden " <option>": "Pick Tint and press". There is no `aria-label`. `aria-pressed` is the state (pressed adds the ✓ and the ink fill), the card's "✓ Picked" badge shows it outside the button, and pressing a pressed Pick un-picks.
10. **"No pick for this kind" becomes a plain "Clear pick" button** with a hidden " for <kind>". It has no `aria-pressed`. It is `aria-disabled` when nothing is picked, and focus stays on it.
11. **Touch copy (D2-S3):** see decision 10 in section 0.
12. **Refused `motion-picks.json`:** the page shows the warn notice and Save is off. The CLI refuses to overwrite the file (exit 1, `invalid-config`). Concurrent saves have no lock; each write is atomic and the last one wins.
13. **Catalogue not fetched:** a warn notice, and Save is off ("Changes here cannot be saved until the catalogue is fetched"). **Demo host not running:** each slot reads "Demos are off: the demo host is not running".

## 1. Purpose

A person who has crawled a site opens this page to choose motion for it. For each kind of motion the site has, the page shows up to ten catalogue options. Each has a live neutral demo and the site's own screenshot of that element, so the person can compare them. They rate options from 1 to 5, pick one per kind, add a note and may mark the pick as their house default. Saving writes `motion-picks.json` (Q7) in the run folder, and `house-defaults.yaml` when a default is marked.

The page carries D22 and D24 into the UI. **People choose; the panel advises.** History ranks the options, but only the person's own house defaults are preselected; someone else's pick is a label. The panel mean is labelled "(advice)". This is a beta, outside the score, checks and gates, and the page says so.

## 2. Inputs read

- **Story and contracts:** story `.pHive/epics/motion-grading/stories/motion-offer-page.yaml` (5 ACs); `docs/motion-offer.md` (Q8, Q7, `house-defaults.yaml`); `docs/decisions.md` D22 and D24; the lane's architecture notes.
- **Brand and app code:** `.pHive/brand/{brand-system.yaml,tokens.json,tokens.css}`; `ui/app/globals.css`, `ui/app/motion.css`, `test/ui-motion-guard.test.ts`, `ui/app/components/{Badges,BackLink,ScreenshotThumb,Icon}.tsx`, the snapshot overview page; the G1 brief rules (f) to (j) and the mobile addendum 1.1 to 1.15.
- **Prototype:** the 12/19 options page (`/pantheon/scratch/ariadne/motion-passes/options/`). Its card order, rating chips and stage-above-controls layout are reused, but not its colours or radius.
- **Review:** design review 2026-12-31T000201, including the animations specialist's live probe of the pinned catalogue in a sandboxed frame.
- **Sample data:** the vendored `test/fixtures/motion-catalogue/catalogue.json`.

## 3. Layout

**Desktop (721 px and wider).** The usual shell (`.topbar`, `.page` at max 80rem) holds:

1. **Header.**
   - `.back` to the snapshot's Overview, the `.eyebrow` "Motion grading", and `.title-row` with h1 "Motion offer" and a `.tag` "Beta".
   - Six `.fact-tiles` in a **fixed 3 × 2 grid** (`max-width: 60rem`):
     - Target
     - Snapshot (linked to its overview)
     - Catalogue (tag · short commit)
     - Motion measured: "Yes: n of m states, p probes" from `motion.json` `stats`, or "Not measured"
     - House defaults: "Present (n kinds)" or "None yet"
     - Private entries: "Merged: n named, m spotted here", or "Skipped: no private checkout on this machine" / "Failed: the private checkout could not be read" (3.2, D4: Q8's `reason` is the CLI's message, with paths and a full hash, so the page never shows it; the command prints it). When the checkout is not pinned, " · checkout not pinned" is added.
2. **How this works.** A `.notice`: "You choose. The panel's score is advice only. Only your own house defaults are preselected; someone else's pick is a label."
3. **Two columns** (`15rem | 1fr`):
   - **Left: the aside** (`aside.mo-aside`), sticky at `top: 4.75rem`, with `max-height: calc(100vh - 5.5rem)` and `overflow: auto`, so it scrolls on its own. It holds the jump list, a `<details id="kinds" open>` whose summary shows only on phones, wrapping `nav aria-label="Kinds on this page"`. The jump list has three groups:
     - "Offered · n": each kind with "n options (+ k private)" and "no pick", "picked, not saved" or "picked".
     - "Not offered · n".
     - "Save": "Unsaved changes: n" or "Saved at hh:mm".

     The one "Show demos without motion" toggle sits at the foot of the aside on desktop, and at its top on phones.
   - **Right:** one section per offered kind, then "Not offered here", then the save panel.

**Kind section** (`section aria-labelledby`, a 2 px ink rule on top). This is the kind header:

- h2 `.section-heading` with the kind name, plus `.count` "n of available options · k private".
- "Why it is offered:" in plain words, with no field ids. The raw `from[]` fields sit in a closed `<details>` "Source" after the sentence.
- `.mo-kind-body` holds "Your site", the summary and the option lists (3.2, D1). Up to 1100 px it is a grid (`18rem | 1fr`, one column on phones): the figure beside the summary at the top of the kind, the lists full width below. From 1101 px the figure is a sticky aside (`minmax(13rem, 21rem)`) beside the summary and the lists, and the cards' minimum is 18rem so two still fit beside a 21rem aside (visual QA 2026-12-31T0757, finding 2).
- **"Your site", once per kind:** the whole full-page screenshot of `samples[0].state` via `/api/screenshot/<snapshot>/<state>`, scaled to fit (`object-fit: contain`, never cropped to the top), loaded eagerly while its kind is open (rev 3.4). Up to 1100 px the box is fixed (16rem tall), so the space is held before the image lands. From 1101 px the box is the image at its own aspect ratio (the aside's width, held to the screen's height for a tall page), so no empty band shows; the aside has its own column, so nothing else moves when it lands. Its alt text names the page and the sample. The image links to the full-size screenshot in a new tab (unsaved picks stay); the caption "<role> “<name>” on <path> · first of n samples · Open the state" links to the state page. Plain links, not `.thumb`, so it has no motion. A broken image says "No screenshot for this state."
- **The pick summary**, a `.mo-summary` box with a 3 px thread left rule and `aria-live="polite"`:
  - "Picked <name> · fits the budget | outside the budget · your default · saved | not saved", or "No pick yet".
  - When the pick is outside the budget, the notice line sits inside the box: "Outside the budget: <rules in words>. When you save it, it is marked as outside the budget. It changes no check." Once saved: "… It is saved and marked as outside the budget. It changes no check." (3.2, D3.) A private pick gives "No public budget label; counted as outside the budget."
  - Actions: "Note and default ↓" (a link to the footer) and the plain **"Clear pick"** button (hidden " for <kind>"; `aria-disabled` when nothing is picked; focus stays on it).

Below the header come:

- h3 "Options" with a `.count` explaining the order.
- `ul.cards.cards-2` holding up to 10 option cards.
- h3 "Private" with its cards, when the kind has `private[]`.
- **The kind footer** `.panel`: the note textarea and counter, the "Make it my default" checkbox, and "Next: <next kind> ↓".

**Option card** (`li.card.mo-option`), in this order:

1. **Head:** `.card-rank`, h4 `.card-title`. When picked, a `.badge` "✓ Picked" (or "✓ Picked, not saved"). When `preselected`, a `.badge` "Your house default" (neutral badge, no Rose Madder).
2. **`.badges` row:** a `.tag` for liveliness, the budget badge in words ("✓ Fits the budget" / "! Outside the budget: longer than 320 ms, scales past 0.95-1.05"), and a `.tag` "on <triggers>".
3. **`.card-sub`:** `sees`.
4. **Touch line**, only under `(hover: none)` and only when the trigger has hover. Without `play()`: "Hover demo: runs on hover or keyboard focus. A touch screen never shows it, here or on your site." With `play()`: "Hover demo: on touch, use Play or focus it with a keyboard."
5. **Demo:** the eyebrow "Demo", then the case chip (reduced motion only, outside the frame: `.tag` "End state shown" / "Resting state shown"), then **the frame**:
   - `.mo-demo`, full card width, a fixed 312 px tall (`19.5rem`), 1 px `--field-border` edge. The embed document fills the 310 px inside the edge exactly, with nothing cut and no scroll: with `play()`, a 254 px stage and a 56 px Play row (the demo host's `frame.css` makes the option the frame's height and gives the stage what the row leaves). Without it, there is no Play and the whole frame is stage (the demo host's `frame.css` stretches the stage to the frame, 3.2 D8), so cards stay aligned and no empty band shows.
   - Never `transform: scale` or `zoom`.
   - Behind it, static text "Loading demo…" (no shimmer).
6. **The reduced-motion line**, when it applies (section 6).
7. **Pointer to "Your site"** (3.2, D1; it replaces the per-card picture): the plain line "Compare it with “Your site”, the screenshot shown with this kind's options." Not focusable, no image.
8. **The quiet block** `.mo-second` (on `--paper`, `--hair` border, small type):
   - The spec line (mono, `--steel-text`): "<ms> ms · <easing> · <px> px · scale <a-b> · <properties>". A long `linear()` is shown as "linear(spring)", with the full value as visually hidden text right after it, not in `title`.
   - History: "Picked elsewhere" (site · date · role, or "Not picked elsewhere yet") and "Panel" ("7.9 of 10 (advice)", or "No panel score yet").
9. **Controls** (top hairline):
   - The rating group.
   - The **Pick toggle** (`button type="button" aria-pressed`, `.mo-pick`). Pressed, it takes the chosen rating chip's ink fill with paper text and the ✓ (3.2, D6), the house "a toggle that is on goes ink". Its visible label is the constant word "Pick" (3.1, O1), with the ✓ when pressed; its name is that word plus a hidden " <option>": "Pick <option>". There is no `aria-label`. Pressing a pressed Pick un-picks.

That is seven visible groups per card: head, badges, sees, demo, the pointer line, quiet block, controls.

**Private card:**

- The name (or id) and a `.tag` "Private".
- A warn badge: "No public budget label; counted as outside the budget".
- "Spotted here: n".
- The 312 px demo slot. When the judge's checkout is present, it holds the package's demo page from `/private/embed/<id>` on the demo host, framed with `sandbox="allow-scripts allow-same-origin"`. Under reduced motion it shows "Resting state shown". With no checkout, the dashed slot reads "No demo: the private package's demo page is not on this machine."
- The picture, the rating and Pick.

**Not offered here:**

- `.chip-row` lists: "Ask the person: the crawl cannot see these", "Not seen on this site", and, when `--kinds` left a detected kind out, "Seen here, left out by --kinds".
- The line "To get options for any of these, run the offer again with the kinds you want after the ones offered (this adds the first one), then reload:", then the command, with a Copy command button.

**Save panel**, at the end on desktop:

- h2 "Save picks" with a count.
- "Picking as [owner ▾]" (owner, client, user, team; default owner).
- `.btn-solid` "Save picks".
- A status line (`aria-live="polite"`).
- A line saying what will be written.

**Mobile (≤ 720 px**, the house phone layout; the brief's 640 is inside it):

- Single column. The fact tiles are 2 columns.
- The toggle sits under the notice.
- The jump list is a `<details id="kinds">` "Kinds · n offered, m not offered", open on first load, with a "Save picks" entry.
- Cards take one column. The demo frame is full width and 312 px. "Your site" is at the top of each kind.
- Rating chips and Pick are 44 px. Pick is full width. The footer links are 44 px.
- **The sticky save bar** is the save region itself (`.mo-save`: `position: sticky; bottom: 0`, `--paper-raised`, top hairline, `--shadow-popover`, safe-area padding, its h2 visually hidden). In DOM order it holds `[Kinds]` (opens and jumps to the Kinds disclosure), the Picking as select (`[owner ▾]`, its word visually hidden), and `[Save picks]` (flex 1). Below them come the status line ("● Unsaved changes: n" or "✓ Saved at hh:mm…") and the writes line.
- Only one Save region and one "Save picks" exist in the accessibility tree at any width.
- `scroll-padding-bottom: 9rem` while the bar is sticky (0 once it is static).
- Under `@media (max-height: 500px)`, which covers a zoomed short screen such as 320 × 256 CSS px at 400 %, the bar is static at the end of the page.

## 4. Components: what to reuse

| Need | Reuse (exists today) | New, page-local (`ui/app/motion/offer/offer.css`, no transitions) |
|---|---|---|
| Shell, back link, title | `.topbar`, `.page`, `BackLink`, `.eyebrow`, `h1`, `.title-row` | none |
| Beta label | `.tag` "Beta" | none |
| Run facts | `.fact-tiles`, `.fact-tile` | `.mo-facts-grid` (3 × 2; 2 columns on phones) |
| Notices | `.notice`, `.panel`, `.empty` | `.mo-warn` (warn left rule), `.mo-refused` (crit) |
| Buttons | `.btn`, `.btn[aria-pressed="true"]`, `.btn-solid`, `.btn-quiet`, `.copy-wrap` | none |
| Headings | `.section-heading` + `.count` | `.mo-sub` |
| Jump list | `a.row` (thread edge on hover/focus, motion.css) | `.mo-layout`, `.mo-jump`, `.mo-jump-list`, `.mo-jump-state`, `.mo-jump-phone` |
| Kind header | `/api/screenshot/...`, `.thumb-missing` | `.mo-kind-body`, `.mo-kind-list`, `.mo-site` ("Your site"), `.mo-summary`, `.mo-outside-line`, `.mo-source` |
| Cards | `.cards`, `.cards-2`, `.card`, `.card-title`, `.card-sub`, `.card-rank` | `.mo-option`, `.mo-option[data-picked]` (house selected style), `.mo-option-head`, `.mo-second`, `.mo-spec`, `.mo-history`, `.mo-controls` |
| Badges | `.badges`, `.badge` + `Icon` (`check`, `alert-triangle`), `.tag` | `.badge[data-tone="warn"]` (the `.lead-icon[data-tone]` pattern) |
| Demo | none | `.mo-fig`, `.mo-figcap`, `.mo-demo` (312 px), `.mo-demo-none`, `.mo-case`, `.mo-reduced`, `.mo-touch`, `.mo-pointer` |
| Rating | `fieldset`/`legend` (`.picker-family`), `.field-label`, `.picker-note` | `.mo-rate`, `.mo-chips`, `.mo-chip` (visually hidden radio + square span) |
| Pick | none (deliberately not `.btn`: no sweep beside the demos, and focus never looks like Picked) | `.mo-pick` (still), `.mo-pick[aria-pressed="true"]`, `.mo-nopick` |
| Note, default | `textarea` focus ring, `.field-label`, `.picker-note` | `.mo-note`, `.mo-check`, `.mo-kind-foot`, `.mo-next`, `.mo-error` |
| Not offered | `.chip-row`, `.chip` | `.mo-not-cols`, `.mo-how` |
| Save | `.panel`, `.btn-solid`, `.field` + `select` | `.mo-save`, `.mo-save-row`, `.mo-save-sticky`, `.mo-status`, `.mo-unsaved`, `.mo-writes` |

Key styles (tokens only):

- `.mo-option[data-picked] { background: var(--verdigris-soft); box-shadow: inset 3px 0 0 var(--thread) }`
- `.mo-chip > span[data-on] { background: var(--ink); color: var(--paper-raised); border-color: var(--ink) }`. "Not rated", when chosen, takes the same fill plus a ✓ icon.
- `.mo-chip input:focus-visible + span { outline: var(--focus-ring); outline-offset: var(--focus-ring-offset) }`
- `.mo-pick[aria-pressed="true"] { border: 2px solid var(--ink); background: var(--ink); color: var(--paper-raised) }`, with the check icon in `currentColor` (3.2, D6).

There are no new tokens and no new colours. **Rose Madder stays on primary actions, links, the thread and the logo.** It is not used for the picked card, the chosen rating or the house-default label.

## 5. Interactions and data

**Demo host and embed document** (Ariadne's `src/motion/demo-host.ts`, a loopback origin apart from the app):

- `src = <ARIADNE_MOTION_DEMO_ORIGIN>/public/<commit>/embed/<option id>`, plus `?motion=reduce` under reduced motion. The host builds the embed view from the pinned `catalogue.html`:
  - Every other option is stripped server-side.
  - The host's `/host/frame.css` hides the catalogue's header, nav, budget list, footer, card text and its own "Reduce motion" button.
  - What remains is the option's stage, with its Play row only when the option has `play()`.
- `?motion=reduce` becomes `<html data-motion="reduce">`, because the catalogue does not read the query.
- There is no theme query. The frame's `/host/frame.js` follows `matchMedia('(prefers-color-scheme: dark)')` live (the frame shares the OS scheme), sets the stage's dark theme and `color-scheme` on `<html>`, and `frame.css` paints the ground. The iframe element is transparent over the slot's `--paper`, so there is no white flash.
- `Access-Control-Allow-Origin: *` is sent on public files: the module scripts need it from the opaque sandbox origin.
- The document carries `lang` and a `<title>`.
- The host strips `autofocus` and disables `whenVisible` autoplay (Play starts a demo that has one). Under reduced motion, `frame.js` makes `focus()` a no-op and `showModal()` call `show()` for the end-state play, then restores both, so nothing takes focus or traps it.
- Scroll demos scroll inside their own stage box. With the pointer over one, the wheel scrolls that box first and then the page (browser scroll chaining). The lane has not added more than this (section 12).
- Private entries: `/private/embed/<entry id>` from the judge's checkout, only when it is present, in a frame with `sandbox="allow-scripts allow-same-origin"`.

**The iframe:** `sandbox="allow-scripts"` for public demos (never `allow-same-origin`), `referrerpolicy="no-referrer"`, eager loading (rev 3.4: the fold, not `loading="lazy"`, bounds the frames; lazy frames entering a full-page capture broke Ariadne's own screenshots), `title="Demo: <option name>"`, filling the fixed 312 px slot. Frames mount after hydration, so the message listener is live first and the `src` already carries `motion=reduce` when the OS asks for it. The ids come only from the parsed Q8, and every Q7/Q8 string renders as React text.

**Messages from the frame:**

- The frame posts `{ type: 'ariadne-demo', id, endState: 'played' | 'forced' | 'rest' | 'moving', hasPlay }` in every mode.
- The page accepts it only when `event.source === iframe.contentWindow`, `type` is `ariadne-demo`, `id` is the frame's option id, and `endState` is known. The sandbox origin is `null`, so the origin cannot be the check.
- The first message removes "Loading demo…". With none within 8 s of load, the slot shows "The demo did not load…".
- `endState` picks the reduced-motion copy and chip: `played`/`forced` give the end state and `rest` the resting state. `moving` shows neither. `hasPlay` picks the touch line.

**Rating:**

- One radio group per option: "Not rated" (the default), then 1 to 5.
- The chosen chip has the ink fill, and "Not rated" also carries a ✓.
- Arrow keys move within one option's group only.
- Keyboard focus draws the brass ring on the visible chip with a 2 px offset, so it never touches the ink fill.

**Pick:**

- Each card has one `button type="button" aria-pressed`. Its name is the visible words plus a hidden " (<option name>)", so it starts with what is on screen (WCAG 2.5.3); there is no `aria-label`. Pressing it sets that card pressed and every other card in the kind unpressed, so at most one is pressed per kind. Pressing a pressed Pick again un-picks.
- "Clear pick" (in the kind header) is a plain button that clears the pick. It is `aria-disabled` when nothing is picked, and focus stays on it.
- On load:
  - The saved pick from `motion-picks.json` wins.
  - Otherwise the option with `preselected: true` is pressed.
  - Otherwise nothing is pressed.
  - The panel mean never preselects.
- Each Pick's `aria-describedby` points at its card's budget badge.
- The kind header's summary updates and is announced politely: "Picked: Tint and press · fits the budget · default", plus the outside-budget words when they apply.

**Note:**

- At most 300 characters (`maxlength=300`). Its label carries hidden " for <kind>". It is disabled with no pick, and the counter line starts "Pick an option first.".
- The counter reads "n characters left" ("No characters left" at 300) and is tied with `aria-describedby`. A separate polite live region speaks it near the limit, not on every key.

**Make it my default:**

- Applies to the kind's pick.
- Disabled with no pick ("Pick an option first").
- Disabled for a private pick ("house defaults hold public catalogue options only").

**Unsaved changes:**

- Any change to a rating, pick, note, default or "Picking as" after load or after the last save marks the page dirty:
  - The status line shows "● Unsaved changes: n".
  - The jump list's Save entry and the phone bar mirror it.
  - Each kind's summary says "not saved".
  - Picked cards say "✓ Picked, not saved".
- A dirty page sets `beforeunload` and guards in-app links (`BackLink`, Go to) with the same question.
- "Saved at hh:mm" clears as soon as the page is dirty again.

**Save:**

- `POST /api/motion/picks` with the Q7 body:
  - `outsideBudget` and `trips` come from the option's label. A private pick sends `true` and `[]`.
  - The server sets the date.
  - `pickedBy` comes from "Picking as".
- While saving: "Saving…" (`aria-disabled`, focus kept) and the region is `aria-busy`. The Save button's hover hop settling back over 200 ms as it turns `aria-disabled` is inherited from motion.css and within budget, so visual-qa should not flag it.
- Success: "✓ Saved at hh:mm: n picks, r ratings, d defaults."
- Field errors: `aria-invalid`, a 2 px `--crit` border, and a message tied with `aria-describedby`. Focus moves to the first bad field, and the status names the kind.
- Whole-request failures get one plain line, never a path or stderr.
- ✓, ● and ✕ are `Icon aria-hidden`, so screen readers hear only the words.

**Show demos without motion** (one control: at the foot of the jump aside on desktop, under the notice on phones):

- OS without a reduce preference: a toggle (`aria-pressed`). On, the frames reload with `&motion=reduce`. A ✓ icon is required when pressed, because the outline `.btn` focus sweep alone looks like the pressed fill.
- OS asks for reduced motion: it starts pressed and `aria-disabled`, with "On, because your system asks for reduced motion." beside it. The catalogue's own `prefers-reduced-motion` rules cannot be overridden, so there is no way to un-press it.

## 6. States

| State | What shows |
|---|---|
| No offer | Header and a `.panel`: "No motion offer for this snapshot yet. Ariadne builds it from the stored crawl and the pinned catalogue; nothing is crawled again. Run this, then reload:" `ariadne motion offer <id>`, with a Copy command button. |
| Catalogue not fetched | A warn `.notice` at the top: "…so the demos cannot play. Everything else on this page still works, but picks cannot be saved until it is there. Fetch it once, then reload: `scripts/env.sh scripts/motion-catalogue.sh`". Each slot reads "No demo: the pinned catalogue is not fetched." Save is `aria-disabled`, with "Changes here cannot be saved until the catalogue is fetched". |
| Demo host not running | Each slot reads "Demos are off: the demo host is not running". |
| Refused offer | A crit `.panel`, `role="alert"`: "Could not read this snapshot's motion offer. The file is damaged, too large or from another version, so nothing is shown and nothing was changed. Build it again: `ariadne motion offer <id>`". No paths. |
| Unreadable picks | A **warn** `.notice` (the page still works): "Your saved picks could not be read. The page starts from your house defaults. Changes here cannot be saved until the file is fixed or removed, so it is not overwritten." Save is `aria-disabled`, with "Changes here cannot be saved" beside it. |
| Empty kind | "No catalogue option fits this kind yet. There is nothing to pick here; the kind is left out of your picks." |
| Loading demo | Static "Loading demo…" behind the frame until its first message. |
| Demo did not load | No message within 8 s of load: "The demo did not load. The rest of this card still works; reload the page to try again." |
| Reduced motion, end state | `played` (118 of 179: a `play()` demo run once, instantly, including every scroll reveal) or `forced` (57: hover/focus rules applied as the end state). Chip "End state shown". Copy: "**Reduced motion is on: this shows the end state, without movement.** <reducedMotion>" |
| Reduced motion, resting state | `rest` (4 of 179: `kit-press`, `ha-new-outline-squish`, `kit-navigation-line`, `kit-title-morph`) and private demos. Chip "Resting state shown". Copy: "**Reduced motion is on: this demo has no still end state; it shows its resting state, without movement.** <reducedMotion>". A private entry has no `reducedMotion`, so only the first sentence shows. |
| Unsaved / saving / saved / failed | Section 5. Wireframe states F, H and I. |
| Short or zoomed phone | The save bar is static at the end (wireframe state J). |
| Unknown or malformed id | The house 404. |

## 7. Light, dark and mobile

- **Dark mode** follows the OS through `tokens.css`, and every value is a token. `02-desktop-dark.png` uses the `[data-theme="dark"]` values.
- **The demo frame:** the embed document follows the OS colour scheme live, as the app does (there is no theme query). Its stage is dark in dark mode, `color-scheme` is set on its `<html>`, and its ground matches the theme, so there is no white flash on load. Its edge is 1 px `--field-border`, which keeps the stage bounded in both themes, and the "Demo" caption names it.
- **The picked card** has a `--verdigris-soft` wash and the 3 px thread edge in both themes. Its text, badges, chips and frame edge all keep their contrast on the wash (table below).
- **Mobile:** section 3. 44 px targets at ≤ 720 px or with a coarse pointer. No sideways scroll at 320 px: the spec line and the ids wrap, and the chips wrap.

**Contrast**, computed from `.pHive/brand/tokens.json` (WCAG 2.x; script `/pantheon/scratch/ariadne/motion-intake-1228/offer-page/design/contrast.mjs`):

| Kind | Pair (fg on bg) | Light | Dark | Used for |
|---|---|---|---|---|
| text | ink on paper | 13.51 | 14.77 | h1, h2, page text |
| text | ink on paper-raised | 14.67 | 13.62 | card titles, note text |
| text | ink on verdigris-soft | 12.54 | 11.98 | picked card text |
| text | ink-soft on paper-raised | 7.99 | 8.65 | "what you see", why-offered |
| text | ink-soft on verdigris-soft | 6.83 | 7.60 | picked card body |
| text | ink-soft on paper | 7.36 | 9.38 | Beta tag, quiet block |
| text | steel-text on paper-raised | 5.60 | 6.32 | eyebrows, spec line, counter |
| text | steel-text on verdigris-soft | 4.78 | 5.56 | eyebrows in a picked card |
| text | link on paper-raised | 6.88 | 7.00 | links, "Note and default ↓" |
| text | paper-raised on ink | 14.67 | 13.62 | chosen rating chip |
| text | btn-solid-ink on btn-solid-bg | 7.52 | 7.59 | Save picks |
| text | brass-text on paper-raised | 5.96 | 6.53 | `.btn` labels, Play |
| text | ok-text on paper-raised | 6.35 | 6.47 | "✓ Saved" |
| text | warn-text on paper-raised | 6.13 | 7.62 | "● Unsaved changes" |
| text | ink-soft on neutral-state-bg | 6.98 | 7.84 | budget fit, house default, Picked badges |
| text | warn-text on warn-bg | 5.42 | 6.97 | outside-budget badge and summary line |
| text | crit-text on paper-raised | 6.63 | 5.55 | field errors |
| text | crit-text on crit-bg | 5.68 | 5.37 | refused-offer panel |
| ui | field-border on paper-raised | 4.29 | 4.91 | chips, Pick, textarea, checkbox |
| ui | field-border on verdigris-soft | 3.67 | 4.31 | the same inside a picked card |
| ui | field-border on paper | 3.95 | 5.32 | demo frame edge |
| ui | ink on paper-raised | 14.67 | 13.62 | pressed Pick border (2 px), chip fill edge |
| ui | thread on verdigris-soft | 5.89 | 6.16 | picked card thread edge |
| ui | thread on paper-raised | 6.88 | 7.00 | pick summary rule |
| ui | focus-ring-color on paper-raised | 3.55 | 6.53 | focus ring around chips and Pick |
| ui | focus-ring-color on verdigris-soft | 3.04 | 5.74 | focus ring in a picked card |
| ui | focus-ring-color on paper | 3.27 | 7.08 | focus ring on the page |
| ui | ok-text on neutral-state-bg | 5.55 | 5.87 | Picked badge icon |

Every pair passes (text ≥ 4.5:1, UI ≥ 3:1). The brass ring on the tinted fills passes with thin margins (3.04 on `--verdigris-soft`). Keep the 2 px offset, and do not lighten these fills. `--warn` on paper-raised is 3.02 in light mode, so the warn badge has no border, and its icon and words carry the meaning.

## 8. Accessibility

- **Headings:** h1 → h2 per kind, "Not offered here" and "Save picks" → h3 "Options" and "Private" → h4 per option. Landmarks: skip link, banner, nav Primary, `main`, nav "Kinds on this page". The page title is "Motion offer · <target> · Ariadne".
- **Groups and names:**
  - Each rating is a `fieldset` with `legend` "Rate <option> (1 to 5)", and the chips have hidden "out of 5".
  - Pick is a toggle button, `aria-pressed`. Its visible label is "Pick" and its name is "Pick <option>" (the hidden part is the option). It is described by its budget badge.
  - "Clear pick", "Note on your pick" and "Make it my default" carry the kind name, visible or hidden.
- **Focus order:**
  1. The header and the snapshot link.
  2. The jump list and its toggle.
  3. Per kind: "Your site" (the image link, then "Open the state"), then "Note and default ↓", then "Clear pick".
  4. Per card: the frame (inside it the demo target, then Play when the demo has `play()`), then the rating radios, then Pick. The pointer line is not focusable.
  5. Per kind again: the note, the default checkbox, then "Next: <kind> ↓".
  6. Then "Not offered here", then "Picking as" and Save.

  For a three-kind page that is about 6 stops per card, down from about 10 in revision 1. The jump links focus the section heading (`tabindex="-1"`) with no smooth scroll.
- **Visible focus everywhere:** the brass ring, plus `.mo-chip input:focus-visible + span` for the chips.
- **Frames:** `title="Demo: <option name>"`. The embed document has `lang` and a `<title>`. It never takes focus on load, not even for the reduced-motion play. Its Tab stops are the focusable demo target, then Play when present, and Tab moves on out of it. The frame is never `aria-hidden`.
- **axe:** the page scan excludes the demo frames, as a named exception in the test, never a silent `exclude`. Each embed document gets its own full axe scan at its demo host URL.
- **Live regions:** each kind's summary (polite) and the save status (polite). The refused offer uses `role="alert"`. Errors are tied with `aria-describedby` and `aria-invalid`.
- **Not colour alone:**
  - Picked: the wash and thread, plus the "✓ Picked" badge and the pressed button's ink fill and ✓.
  - Chosen rating: the fill, plus the radio state (and a ✓ on "Not rated").
  - Budget: icon plus words.
  - Toggle: a ✓ plus `aria-pressed`.
  - Unsaved: ● plus the words.
- **Forced colours:** add `.mo-option[data-picked]` (2 px `Highlight` outline), `.mo-chip input:checked + span` and `.mo-pick[aria-pressed="true"]` (`Highlight` / `HighlightText`), and `.mo-chip input:focus-visible + span` (`Highlight` outline) to the forced-colours block.
- **Open question:** whether the axe gate scans inside the frame (section 12, question 1).

## 9. Motion

The chrome adds **no new motion**: `offer.css` holds no `transition`, `animation` or `@keyframes`. It inherits only these:

- `.btn` / `.btn-solid`: the outline sweep (the toggle, Copy command, Kinds), and Save's hop and squash (the owner's `MOTION_PREFERENCES`).
- No `.thumb` on this page (3.2): "Your site" is a plain link around a still image, so no thumbnail moves next to the demos.
- `a.row` in the jump list: the 2 px thread edge.

The option cards have no link inside them, so `.card:has(a[href])`'s hover border fade never applies to them. The Pick button is `.mo-pick`, not `.btn`, so it does not sweep. The picked wash, chips, summary and status all change at once. Under `prefers-reduced-motion`, motion.css already stops all of the above.

The demos move only inside the sandboxed frame, whose document comes from Ariadne's demo host outside `ui/`. The named guard exception is `MOTION_DEMO_HOST` in `test/ui-guard-exceptions.ts`, added by the implementation as its own entry, separate from `MOTION_EXCEPTIONS` (whose entries must be in globals.css). Its reason is D24. Its tests check that:

- the route serves only files from the pinned catalogue checkout and the private demo page;
- its handler lives outside the walked `ui/` tree;
- no `ui/` file imports or inlines catalogue CSS or JS.

The page passes `test/ui-motion-guard.test.ts` unchanged.

## 10. Copy

| Where | Words |
|---|---|
| Title | Motion offer · Beta |
| How it works | You choose. The panel's score is advice only. Only your own house defaults are preselected; someone else's pick is a label. |
| Why offered (no field ids; the ids are in "▸ Source") | buttons on n states (the contrast pass did not run, so both button kinds are offered) · the contrast pass found a primary-styled action on n states · buttons with no primary style in the first screen on n states · links outside navigation on n states · tabs or navigation on n states · menus or dialogs on n states · a form with a submit on n states · 6 or more controls in one group on n states · the crawl found n states · the UI judge named this kind · you asked for it (--kinds) |
| Budget (badge and summary, in words) | Fits the budget · Outside the budget: longer than 320 ms (max-duration) · moves more than 4 px (max-travel) · scales past 0.95-1.05 (scale-range) · animates other properties (properties) · uses keyframes (no-keyframes) · uses view transitions or smooth scrolling (no-view-transitions) · rotates, skews or uses 3D (no-rotate-skew-3d) · hovers where a pointer cannot (hover-media) · no reduced-motion fallback (reduced-motion). Rule ids go in hidden text and in `motion-picks.json`. |
| Pick summary | Picked <name> · fits the budget / outside the budget · your default · saved / not saved · No pick yet · Note and default ↓ · Clear pick |
| Out of budget | Outside the budget: <words>. When you save it, it is marked as outside the budget. It changes no check. · (saved) Outside the budget: <words>. It is saved and marked as outside the budget. It changes no check. · No public budget label; counted as outside the budget. |
| Card | Your house default · ✓ Picked · ✓ Picked, not saved · Pick · Demo · Your site · Open the state · Compare it with “Your site”, the screenshot shown with this kind's options. · Picked elsewhere: <site> · <date> · <role> · Not picked elsewhere yet · Panel: 7.9 of 10 (advice) · No panel score yet |
| Touch | Without Play: Hover demo: runs on hover or keyboard focus. A touch screen never shows it, here or on your site. · With Play: Hover demo: on touch, use Play or focus it with a keyboard. |
| Reduced motion | End state shown · Resting state shown · Reduced motion is on: this shows the end state, without movement. <reducedMotion> · Reduced motion is on: this demo has no still end state; it shows its resting state, without movement. <reducedMotion> |
| Toggle | Show demos without motion · On, because your system asks for reduced motion. |
| Demo slot | Loading demo… · The demo did not load. The rest of this card still works; reload the page to try again. · No demo: the pinned catalogue is not fetched. · Demos are off: the demo host is not running · No demo: the private package's demo page is not on this machine. |
| Note | Note on your pick (optional) · Pick an option first. · n characters left · No characters left |
| Not offered | Ask the person: the crawl cannot see these · Not seen on this site · Seen here, left out by --kinds · To get options for any of these, run the offer again with the kinds you want after the ones offered (this adds the first one), then reload: |
| Save | Save picks · Saving… · ● Unsaved changes: n · ✓ Saved at hh:mm: n picks, r ratings, d defaults. · Not saved: … Nothing was written. · Changes here cannot be saved · This writes motion-picks.json in this run's folder[, and house-defaults.yaml because n picks are marked as your default]. Nothing else changes: a pick changes no check. |

## 11. Design review 2026-12-31T000201: how each finding is handled

| Finding | Where it is now handled |
|---|---|
| Blocking A-B1 (demo slot cannot render; Play clipped; no CORS) | Decision 1. §3 card item 5 and §5 demo host: embed mode in the demo host, a fixed 312 px slot that is never scaled, Play only (no Replay), ACAO. Redrawn in wireframe.txt B and in every card in wireframes.html. Code: the lane, with a Playwright check that `window.catalogue.ready` is true inside a frame. |
| Blocking A-B2 (false "end state") | Decision 2. Per-trigger cases, frame-reported, two copies, the chip outside the frame (§5, §6, wireframe state E). |
| Blocking a11y B1 (chip focus) | Decision 4. §4 key styles, §8, a ring drawn on "5" in the Press card. |
| S1 (radio Pick) | Decision 5. Toggle buttons, "No pick for this kind" button, §8 focus order rewritten. |
| S4 (toggle under OS reduce) | Decision 3. §5; the "un-press" promise is removed. |
| S2/S3/S5 (embed contract, autoplay, axe) | Decisions 1 and 11. §5 demo host and messages, §8 frames. The axe scope is still open (§12, question 1). |
| D-S1 (Rose Madder for selection) | Decision 5. House selected style, ink rating chip, neutral house-default badge, §7 table. |
| D-S3 (unsaved state) | Decision 7. §5 unsaved changes, wireframe states I and A (desktop light drawn dirty). |
| S5/D-S4 (outcome far away) | Decision 6. The kind header summary (live) and Pick described by its badge. The phone "Kinds" link is in the bar. "Next: <kind> ↓" is in the footer. |
| S6/A-S3/D-S5 (linked animated thumbnails) | Decision 8. A plain `img` per card and one linked screenshot per kind. |
| a11y S7 (sticky bar at zoom) | Decision 9. `max-height: 500px` makes it static. "Picking as" is in the bar, with one Save region (wireframe state J). |
| A-S2 (hover demos on touch) | Decision 10. The touch line (mobile frame). |
| A-S4 (frame weight, white flash, same-site) | Decision 1 (one option, theme-matched background). The separate-site question is in §12, question 2. |
| A-S6 (`MOTION_DEMO_HOST` undefined) | Decision 12. §9 says what the entry and its tests check. |
| Cosmetics C1-C7, M1-M7 | Kind names in hidden text (C1). Full easing as hidden text (C2). Icons `aria-hidden` (C3). "Not rated" filled with a ✓ (C4). The `ready` handshake and "Loading demo…" (C5). The page `<title>` (C6). The tinted-fill ring note (C7). The ✓ on the toggle is required (A-M1). The Save hop note (A-M2). Field ids moved into "Source" (D-M1). Budget in words (D-M2). 3 × 2 tiles (D-M3). The toggle in the aside (D-M4). Picks-unreadable as warn (D-M5). The quiet block, now 7 groups (D-M6). The sheet says "abbreviated in this sheet" (D-M7). |

### Design review round 2 (2026-12-31T003931), revision 3

| Finding | Where it is now handled |
|---|---|
| D2-S1 (the brief contradicts the lane) | Section 0b. §3, §5, §6 and §8 edited to match the build. Wireframes regenerated: no Play on frames without `play()` (desktop cards, mobile card, state E), Play kept on state K's `play()` demo, the aside's height limit, the kind-head grid, the phone bar order, private frames, the third not-offered list. |
| D2-S2 (label in name) | Decision 0b.9 (name = visible words + hidden option name, no `aria-label`) and 0b.10 ("Clear pick", plain button). |
| D2-S3 (touch copy) | Decision 10 (section 0) and the mobile render. |
| D2-m3 (state E label vs drawing) | State E now draws "forced" (Tint and press) and "rest" (Press) without Play. State K draws `played`. |
| D2-M1, D2-M2, D2-m1, D2-m2 | Not changed: they are not lane decisions and the build does not do them (section 12). |

## 12. Open questions

Settled by the lane and closed in revision 3: the axe scope (0b.7), the demo target in the Tab order (0b.2), the `reducedMotion` source (read from the pinned catalogue by the page's loader), private picks as house defaults (refused, 0b.8), and a refused `motion-picks.json` (Save off, CLI refuses to overwrite, 0b.12).

Still open (not settled by the lane):

1. **Scroll capture over scroll demos** (motion M-S4): only browser scroll chaining applies today.
2. **Separate site for the demo host.** The review asks for it, for example `127.0.0.1` against `localhost`, so that frames do not share the app's renderer process; otherwise, a measurement showing it does not matter.
3. **Many frames.** With three or more offered kinds, should each kind be a `.fold-panel` with only the first open? Frames are lazy and one option each, so this is less pressing than in revision 1.
4. **Embed contract leftovers from round 2:**
   - Live-region chatter scope (a11y N4).
   - A Tab-in/Tab-out test and the loop grep (a11y S2-rest).
   - Muting in-frame live regions during the reduced play.
   - Timer demos counted as `rest`.
   - Suspending transitions while the forced end state is set (motion M-S1/M-S2 parts).
5. **D2-M1:** the pressed and disabled toggle is drawn, and built, with the solid pressed fill. The review suggests the dashed `aria-disabled` look.
6. **D2-M2:** the footer does not echo the pick's name ("Note on your pick, Tint and press").
7. **D2-m1:** should Pick go on its own row under the chips on desktop?
8. **D2-m2:** cap "Picked elsewhere" at 2 lines plus "+n more".

## 13. Touchpoints and hand-off

- Touchpoint 1 (rendition choice): rendition 1 is the only one, `selected.txt` = `1`. Review by the owner is **pending**.
- Touchpoint 2 (brief sign-off): **pending with the owner**. Revision 3 matches the build after design review round 2. Visual QA of the build against it is the next gate.
- Visual QA after the build: `/plugin-hive:visual-qa` reads `index.yaml`.
- To regenerate: `node /pantheon/scratch/ariadne/motion-intake-1228/offer-page/design/gen.mjs .pHive/design/motion-offer-page/wireframes.html`, then `render.mjs <abs dir>`, both under `scripts/env.sh` with `TMPDIR=/pantheon/scratch/tmp`.

## Revision 3.1 (lane, after design review round 2, 2026-12-31)

- O1: the Pick toggle keeps `aria-pressed` and a constant visible label "Pick" (accessible name "Pick <option name>").
  The picked state shows as a "Picked" badge in the card, outside the button, with the house selected style.
- O3 and O4 are known limits, documented in docs/motion-offer.md:
  - Under reduced motion, a played demo that clears itself (the undo-timer toast) returns to rest after its own timer.
  - A scroll demo's stage scrolls inside its frame, and the browser may chain the wheel to the page at the stage's end.

## Revision 3.4: fold the kinds, orchestrator ruling 2026-12-31

The page was 28k px tall on desktop and 60k px on a phone. The ruling on PR #71 folds each offered kind:

- Each offered kind is a native `<details class="mo-fold">`. Its `<summary>` holds a chevron, the kind's h2 (the
  same heading and id, so the jump list still focuses it and the section keeps its name), and one line: the
  current pick ("Picked: <option>", or "No pick") and that pick's rating ("rated 4" / "not rated"), plus
  "not saved" while the pick is unsaved. The line follows each edit. Enter and Space on the summary toggle it;
  the focus ring is the house `summary:focus-visible` ring, which forced colours keep.
- Open on load: the first offered kind, and any kind with a house default or a saved pick. The rest are closed.
- A closed kind renders no demo `<iframe>` and no "Your site" picture: the frames mount when the kind opens
  (tracked through `onToggle`, not lazy loading) and unmount when it closes; reopening reloads them.
- Opening and closing is instant: no transition or keyframes in `offer.css`. Under reduced motion there is
  nothing to reduce.
- Every pick, rating, note and default lives in React state, so a closed kind's unsaved changes are kept, counted
  in the save bar's "Unsaved changes" and posted with the rest.
- A jump link (the side list, the phone Kinds sheet, "Next: ...") opens a closed kind before focusing its heading.
  A refused field in a closed kind (a note, a rating, a pick, a default) opens that kind and focuses the field.
- Unchanged: Q7/Q8 strings as text, the sandbox and frame contract, the reduced-motion end-state copy while frames
  show, "Pick" and "Clear pick", existing tokens only.
