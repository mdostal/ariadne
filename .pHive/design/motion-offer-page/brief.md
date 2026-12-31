# Design brief: motion offer page

| | |
|---|---|
| Topic | `motion-offer-page` |
| Surface kind | screen |
| Route | `/motion/offer/<snapshot id>` (`ui/app/motion/offer/[id]/page.tsx`), beta |
| Linked story | `motion-offer-page` (epic `motion-grading`, slice S8), step `ui-design` |
| Source | standalone `/plugin-hive:design` (Phase 0 inline, sequential; `--include-constraints` off) |
| Renditions | **1, the only rendition.** `selected.txt` holds `1`. |
| Sign-off | **Pending with the owner**, wireframes and brief alike. The designer could not ask the owner (no touchpoint in this run), so the protocol's two blocking touchpoints are recorded as pending in `index.yaml`. |
| Wireframe path | **Fallback.** The Frame0 CLI (`cli-anything-frame-zero`) is not installed and Frame0 cannot run headless here, so there is no `.f0`. The founder accepted HTML/PNG/ASCII as the wireframe of record for G1; the same applies here. |
| Files | `wireframe.txt` (ASCII: desktop, mobile, states) · `wireframes.html` (static, no scripts, links `../../brand/tokens.css`) · `v1.png` (whole sheet) · `v1-views/01-desktop-light.png`, `02-desktop-dark.png`, `03-mobile-light.png`, `04-mobile-dark.png`, `05-states.png` |

## 1. Purpose

A person who has crawled a site opens this page to choose motion for it. For each kind of motion the site has, the page shows up to ten catalogue options. Each option has a live neutral demo and the site's own screenshot of that element, so the person can compare. They rate options from 1 to 5, pick one per kind, add a note and may mark the pick as their house default. Saving writes `motion-picks.json` (Q7) in the run folder, and `house-defaults.yaml` when a default is marked.

The page carries D22 and D24 into the UI. **People choose; the panel advises.** History ranks the options, but only the person's own house defaults are preselected. Someone else's pick is a label, and the panel mean is labelled "(advice)". It is a beta, outside the score, checks and gates, and it says so.

## 2. Inputs read

- Story `.pHive/epics/motion-grading/stories/motion-offer-page.yaml` (5 ACs), `docs/motion-offer.md` (Q8, Q7, house-defaults.yaml, statuses, ranking, private entries), `docs/decisions.md` D22 and D24, the implementation lane's architecture notes (demo host on its own loopback origin, `sandbox="allow-scripts"`, save through `POST /api/motion/picks`).
- Brand: `.pHive/brand/brand-system.yaml`, `tokens.json`, `tokens.css`. The live UI: `ui/app/globals.css`, `ui/app/motion.css`, `test/ui-motion-guard.test.ts` (`motionBudget`, `BUDGET_RULES`), `ui/app/components/{Badges,BackLink,ScreenshotThumb,Icon}.tsx`, `ui/app/snapshots/[id]/overview/page.tsx`.
- G1 conventions: `.pHive/design/ariadne-ui-g1/brief.md` rules (f) to (j), and `mobile-addendum.md` 1.1 to 1.15.
- The 12/19 prototype `/pantheon/scratch/ariadne/motion-passes/options/` (index.html, options.css). From it this page reuses the card layout (head, spec chips, why line, stage, rating row and Pick), the rating chips (squares, the chosen one filled) and the picked card's thread ring. It does not reuse the prototype's colours, its 8 px radius or its sticky blurred jump bar.
- Data: the vendored `test/fixtures/motion-catalogue/catalogue.json` gave real option names, specs, `sees` and `reducedMotion` texts for the samples.

## 3. Layout

**Desktop (721 px and wider).** This is the usual shell (`.topbar`, `.page` at max 80rem) with:

1. **Header.** `.back` to the snapshot's Overview, then the `.eyebrow` "Motion grading", then `.title-row` with h1 "Motion offer" and a `.tag` "Beta". Six `.fact-tiles` (a `dl`):
   - **Target:** target · role.
   - **Snapshot:** the id, linked to `/snapshots/<id>/overview`.
   - **Catalogue:** tag · first 7 characters of the commit.
   - **Motion measured:** "Yes: n of m states, p probes" from `motion.json` `stats` when `offer.measured`, else "Not measured".
   - **House defaults:** "Present" or "None yet".
   - **Private entries:** "Merged: n named, m spotted here", or "Skipped: reason" / "Failed: reason". When `pinned` is false, add " · checkout not pinned".
2. **How this works.** A `.notice`: "You choose. The panel's score is advice only. Only your own house defaults are preselected; someone else's pick is a label." Beside it is the page toggle `.btn` "Show demos without motion" (`aria-pressed`).
3. **Two columns** (`15rem | 1fr`, gap 24 px):
   - **Left: the jump list**, `nav aria-label="Kinds on this page"`, sticky at `top: 4.75rem` like `.inbox-aside`. It has three groups, each under an `.eyebrow`:
     - "Offered · n" lists offered kinds first, in offer order, each with "n options (+ k private)" and "✓ Picked" or "not picked".
     - "Not offered · n" links to the two lists.
     - "Save" links to the save panel and shows "x of n kinds picked".
   - **Right:** one section per offered kind, then "Not offered here", then the save panel.

**Kind section** (`section aria-labelledby`, a 2 px ink rule on top):

- h2 `.section-heading`: kind name, with `.count` "n of available options · k private".
- "Why it is offered:" the `from[]` fields in plain words (copy table in section 9), with the number of states.
- The kind's screenshot: `ScreenshotThumb` of `samples[0].state` through `/api/screenshot/<snapshot>/<state>`. Caption: "On this site: <role> “<name>” on <path> · first of n samples".
- h3 "Options", with a `.count` explaining the order ("ranked: your house defaults, picks elsewhere, panel, liveliness").
- The option cards: `ul.cards.cards-2`, up to 10.
- h3 "Private" with `.count` "n entries · they never count toward the 10", then the private cards. Shown only when the kind has `private[]`.
- The kind footer, a `.panel`:
  - "Your pick: <name>" with its budget word.
  - "( ) No pick for this kind".
  - The note textarea and its counter.
  - The "Make it my default" checkbox.
  - The out-of-budget notice when it applies.

**Option card** (`li.card.mo-option`, in this order):

1. Head: `.card-rank` (1 to 10), h4 `.card-title` name, and "Your house default" (`--madder-soft` fill, `--madder-text`) only when `preselected`.
2. `.badges` row: `.tag` liveliness (calm, lively, playful), the budget badge, and `.tag` "on <trigger list>".
3. `.card-sub`: `sees`.
4. `.mo-spec` (mono, `--steel-text`): "<durationMs> ms · <easing> · <travelPx> px · scale <a-b> · <properties>". A null scale is left out. Long `linear()` easings are shown as "linear(spring)", with the full value in a `title`.
5. Media row, `grid 2fr | 1fr`:
   - **"Neutral demo"**: the iframe, `aspect-ratio: 16/10`, 1 px `--field-border` edge. The catalogue page's own Play/Replay is inside the frame.
   - **"On this site"**: a small `ScreenshotThumb` of the same sample state, 10:16 crop.
6. With reduced motion only: the `.mo-reduced` line (section 6).
7. History, a `dl`:
   - **"Picked elsewhere":** one line per `picked[]` entry, "site · date · role". With none: "Not picked elsewhere yet".
   - **"Panel":** "7.9 of 10 (advice)", or "No panel score yet".
8. Controls row, with a top hairline: the rating group, then "Pick this".

**Private card:**

- Name (or the id when the name is null) with a `.tag` "Private".
- The warn badge "No public budget label; counted as outside the budget".
- "Spotted here: n". When `private.note` explains a 0, its text follows.
- The demo slot holds the private package's demo page when present. Otherwise it shows the dashed "No demo: the private package's demo page is not on this machine."
- The same rating and Pick controls. There is no spec and no history: Q8 has neither for private entries.

**Not offered here.** Two columns of `.chip-row` lists:

- "Ask the person: the crawl cannot see these" (status `ask-the-person`).
- "Not seen on this site" (`not-seen`).

Then one line: "To get options for any of these, run `ariadne motion offer <id> --kinds <offered>,<kind>` and reload this page", with a "Copy command" (`.copy-wrap`). The page has no include buttons: the CLI's `--kinds` does that.

**Save panel**, at the end of the page on desktop, a `.panel`:

- h2 "Save picks" with `.count` "x of n kinds picked · r ratings".
- Row: "Picking as [owner ▾]" (a `select` of owner, client, user, team: Q7's `pickedBy`), `.btn.btn-solid` "Save picks", and the status line (`aria-live="polite"`).
- Below it, what will be written: "This writes `motion-picks.json` in this run's folder". Add ", and `house-defaults.yaml` because n picks are marked as your default" only when a default is marked. End with "Nothing else changes: a pick changes no check." No absolute paths are shown.

**Mobile (720 px and under,** the house phone layout of the mobile addendum 1.1. The task brief said 640. 720 covers it and matches every other page):

- Single column, `.page` padding `1rem .75rem`.
- Fact tiles go to a 2-column grid.
- The jump list becomes a `<details>` "Kinds · n offered, m not offered", open on first load and not sticky (the addendum's View options pattern).
- Cards take one column. The media stacks: the demo first at full width (16:10), then "On this site" at 16:9.
- Rating chips and the Pick control are 44 px. Pick spans the full width.
- The save bar is `position: sticky; bottom: 0` (`--z-sticky`, `--paper-raised`, top hairline, `--shadow-popover`, safe-area padding). It holds "Save picks" (44 px, flex 1), the status and one short "Writes motion-picks.json · and house-defaults.yaml (n default)" line.
- `scroll-padding-bottom` equals the bar's height, so focus is never hidden under it (WCAG 2.4.11).
- Text fields use 16 px text (addendum 1.13).

## 4. Components: what to reuse

| Need | Reuse (exists today) | New, page-local (`ui/app/motion/offer/offer.css`, no transitions) |
|---|---|---|
| Shell, back link, title | `.topbar`, `.page`, `BackLink` (`.back`), `.eyebrow`, `h1`, `.title-row` | none |
| Beta label | `.tag` with the word "Beta" (the UI has no beta class today) | none |
| Run facts | `.fact-tiles`, `.fact-tile` (dl/dt/dd) | `.fact-tiles-phone` grid at ≤ 720 px |
| How it works, notices | `.notice` (brass left rule), `.panel`, `.empty` | none |
| Toggles, buttons | `.btn`, `.btn[aria-pressed="true"]` (from the column picker), `.btn-solid`, `.btn-quiet`, `.copy-wrap` | none |
| Headings | `.section-heading` + `.count` | `.mo-sub` (h3 with a count) |
| Jump list | `a.row` (motion.css draws the thread edge on hover and focus) | `.mo-layout`, `.mo-jump`, `.mo-jump-list`, `.mo-jump-state`, `.mo-jump-phone` |
| Cards | `.cards`, `.cards-2`, `.card`, `.card-title`, `.card-sub`, `.card-rank` | `.mo-option`, `[data-picked]` ring, `.mo-option-head`, `.mo-house`, `.mo-spec`, `.mo-history`, `.mo-controls`, `.mo-private` |
| Budget fit, liveliness | `.badges`, `.badge` + `Icon` `check` / `alert-triangle`; `.tag` | `.badge[data-tone="warn"]` (`--warn-bg`, `--warn-text`: the `.lead-icon[data-tone]` pattern) |
| Screenshots | `ScreenshotThumb` (`.thumb`, `.thumb-frame`, "Open state" label), `/api/screenshot/<snapshot>/<state>` | `.mo-kind-shot`, `.mo-thumb` crops |
| Demo frame | none | `.mo-media`, `.mo-fig`, `.mo-demo` (16:10, `--field-border`), `.mo-demo-none` (dashed), `.mo-reduced` |
| Rating, pick | `fieldset`/`legend` pattern of `.picker-family`, `.radio`, `.field-label`, `.picker-note` | `.mo-rate`, `.mo-chips`, `.mo-chip` (visually hidden radio + square label), `.mo-pick` |
| Note, default | `textarea` focus ring (globals), `.field-label`, `.picker-note` | `.mo-note`, `.mo-check`, `.mo-kind-foot`, `.mo-error` (`--crit-text`) |
| Not offered | `.chip-row`, `.chip` | `.mo-not-cols`, `.mo-how` |
| Save | `.panel`, `.btn-solid`, `.field` + `select` | `.mo-save`, `.mo-save-row`, `.mo-save-sticky`, `.mo-status`, `.mo-writes` |
| Refused file | `.panel` + `role="alert"` | `.mo-refused` (`--crit` left rule, `--crit-bg`) |

No new tokens and no new colours. The new classes use only existing custom properties.

## 5. Interactions and data

- **Iframe:** `src = <ARIADNE_MOTION_DEMO_ORIGIN>/public/<commit>/catalogue.html?only=<option id>`, plus `&motion=reduce` when reduced motion is on.
  - Attributes: `sandbox="allow-scripts"` (never `allow-same-origin`), `referrerpolicy="no-referrer"`, `loading="lazy"`.
  - Title: `title="Neutral demo: <option name> (<kind name>)"`.
  - For private entries, `/private/...` when the checkout is there.
  - Ids come from the parsed Q8 only. All Q7/Q8 strings render as React text, never as HTML.
- **Rating:** one radio group per option: "Not rated" (default, dashed when chosen), then 1 to 5. Arrow keys move and choose within the group, as native radios do. "Not rated" means no `ratings[]` entry.
- **Pick:**
  - One native radio group per kind (`name="pick-<kind>"`): "Pick this" on each card plus "No pick for this kind" in the footer.
  - On load the checked radio is the saved pick from `motion-picks.json` when present. Otherwise it is the option with `preselected: true`, else "No pick".
  - The panel mean never preselects.
  - The chosen card gets `data-picked` (a 1 px thread ring over its border, plus the radio's label changing to "Picked"), so colour is not the only cue.
- **Note:** optional, at most 300 characters, with `maxlength=300`. The counter "n of 300 characters" is tied by `aria-describedby`. The live counter is not announced on each key. A polite announcement fires once at 280 and once at 300.
- **Make it my default:**
  - Applies to the kind's current pick. It is off when the kind has no pick, with the reason "Pick an option first".
  - It is off for a private pick: "house defaults hold public catalogue options only". `house-defaults.yaml` skips ids the catalogue does not hold (docs/motion-offer.md), so a private default would be silently dropped.
- **Out-of-budget notice:** shown in the footer as soon as the pick is outside the budget, before any save.
- **Save:**
  - `POST /api/motion/picks` with the Q7 body. `outsideBudget` and `trips` are copied from the option's label. A private pick gets `true` and `[]`. The date is set by the server. `pickedBy` comes from "Picking as".
  - While saving, the button reads "Saving…" (`aria-disabled`, focus kept) and the panel is `aria-busy`.
  - On success: "✓ Saved at hh:mm: n picks, r ratings, d defaults."
  - On a field error (the CLI names the field), the textarea gets `aria-invalid`, a 2 px `--crit` border and its own message tied by `aria-describedby`. The status line names the kind, and focus moves to the first bad field.
  - A whole-request failure gives one plain line ("Ariadne did not answer", "open this page from Ariadne's own address"). Never a path, stderr or stack.
- **Show demos without motion:** toggles `aria-pressed` and reloads every frame with `&motion=reduce`. When the OS asks for reduced motion, the button starts pressed. A person may un-press it to watch a demo play once: the demo is content they asked to see, not chrome. The OS default still decides on load.

## 6. States

| State | What shows |
|---|---|
| No offer (`motion-offer.json` absent) | Header (h1 + Beta) and a `.panel`: "No motion offer for this snapshot yet. Ariadne builds it from the stored crawl and the pinned catalogue; nothing is crawled again. Run this, then reload:" `ariadne motion offer <id>` + Copy command. |
| Catalogue not fetched | A `.notice` at the top: "The motion catalogue is not on this machine, so the demos cannot play. Everything else on this page still works. Fetch it once, then reload: `scripts/env.sh scripts/motion-catalogue.sh`". Each demo slot shows "No demo: the pinned catalogue is not fetched." (dashed box, no iframe). |
| Refused offer file | `role="alert"` panel: "Could not read this snapshot's motion offer. The file is damaged, too large or from another version, so nothing is shown and nothing was changed. Build it again: `ariadne motion offer <id>`". No path and no reader message. |
| Refused picks file | A panel: "Your saved picks could not be read. The page starts from your house defaults. Saving is off until the file is fixed or removed, so it is not overwritten." Save is `aria-disabled`. |
| Empty kind | "No catalogue option fits this kind yet. There is nothing to pick here; the kind is left out of your picks." |
| Demo failed to load | The slot reads "The demo did not load. The rest of this card still works; reload the page to try again." |
| Reduced motion | Each frame loads with `&motion=reduce` and shows its end state. The card adds: "**Reduced motion is on: this shows the end state.** <reducedMotion>". `reducedMotion` comes from the pinned catalogue by option id (Q8 does not carry it). |
| Saved / failed | See section 5. |
| Unknown or malformed id | The house 404 (G1 rule (g)). |

## 7. Light, dark and mobile

- **Dark** follows the OS through `tokens.css` (`prefers-color-scheme`), as on every page. All values are tokens. `v1-views/02-desktop-dark.png` uses the same values through `[data-theme="dark"]`.
- **The demo stage stays a neutral stage.** The frame is the catalogue's own document on another origin, so the page cannot style its inside. Its edge is 1 px `--field-border` (3.95:1 on paper light, 5.32:1 dark), so the stage reads as a framed box in both themes. The "Neutral demo" caption tells it apart from "On this site".
  - In dark mode the frame inherits the OS colour scheme. If the catalogue page honours `prefers-color-scheme`, it goes dark with the page.
  - If it does not, it shows as a light panel inside the frame's edge on the dark page. That is acceptable because it is labelled and bounded, but see open question 3.
  - Nothing on the page relies on the frame's colours.
- **Mobile:** section 3. The targets are 44 px at ≤ 720 px or with a coarse pointer (addendum 1.2). No sideways scroll at 320 px: the spec line and the snapshot id wrap (`overflow-wrap: anywhere`), and the chips wrap.

**Contrast**, computed from `.pHive/brand/tokens.json` (WCAG 2.x; script `/pantheon/scratch/ariadne/motion-intake-1228/offer-page/design/contrast.mjs`):

| Kind | Pair (fg on bg) | Light | Dark | Used for |
|---|---|---|---|---|
| text | ink on paper | 13.51 | 14.77 | h1, h2, page text |
| text | ink on paper-raised | 14.67 | 13.62 | card titles, note text |
| text | ink-soft on paper-raised | 7.99 | 8.65 | "what you see", why-offered |
| text | ink-soft on paper | 7.36 | 9.38 | Beta tag, `.tag` |
| text | steel-text on paper-raised | 5.60 | 6.32 | eyebrows, spec line, counter |
| text | steel-text on paper | 5.15 | 6.85 | jump-list states, captions |
| text | link on paper | 6.34 | 7.59 | snapshot link, back link |
| text | link on paper-raised | 6.88 | 7.00 | links in cards and tiles |
| text | btn-solid-ink on btn-solid-bg | 7.52 | 7.59 | Save picks, chosen rating chip |
| text | brass-text on paper-raised | 5.96 | 6.53 | `.btn` (outline) labels |
| text | ok-text on paper-raised | 6.35 | 6.47 | "✓ Saved", "✓ Picked" |
| text | ink-soft on neutral-state-bg | 6.98 | 7.84 | "Fits the budget" badge |
| text | warn-text on warn-bg | 5.42 | 6.97 | "Outside the budget" badge |
| text | crit-text on paper-raised | 6.63 | 5.55 | field errors |
| text | crit-text on crit-bg | 5.68 | 5.37 | refused-file panel |
| text | madder-text on madder-soft | 6.08 | 6.78 | "Your house default" |
| ui | field-border on paper-raised | 4.29 | 4.91 | radios, chips, textarea, checkbox |
| ui | field-border on paper | 3.95 | 5.32 | demo frame edge |
| ui | focus-ring-color on paper-raised | 3.55 | 6.53 | focus ring in cards |
| ui | focus-ring-color on paper | 3.27 | 7.08 | focus ring on the page |
| ui | thread on paper-raised | 6.88 | 7.00 | picked-card ring |
| ui | btn-solid-bg on paper-raised | 6.88 | 7.00 | chosen rating chip fill |
| ui | madder-text on neutral-state-bg | 6.01 | 6.35 | badge icon |

All pass (text ≥ 4.5:1, UI ≥ 3:1). `--warn` on paper-raised is 3.02:1 in light, so the warn badge has no border: its icon and words carry the meaning, and its fill is decoration. `--hair` stays decorative only.

## 8. Accessibility

- **Headings:** h1 "Motion offer", then h2 per kind and for "Not offered here" and "Save picks", then h3 "Options" and "Private", then h4 per option name. Landmarks: skip link, banner, nav Primary, `main`, nav "Kinds on this page".
- **Groups:**
  - Each option's rating is a `fieldset` with `legend` "Rate <option name> (1 to 5)". Visually it is the small mono label; the option name keeps each legend unique.
  - The 1 to 5 labels have hidden text "out of 5".
  - The kind's pick is one native radio group named per kind. Each "Pick this" label gets hidden text naming the option ("Pick Tint and press").
  - The checkbox and textarea have real `label`s.
- **Focus order** follows the DOM:
  1. Header and snapshot link, then the toggle.
  2. The jump list.
  3. Per kind: the screenshot link, then per card the iframe (its own Play inside), the thumbnail link, the rating radios and Pick.
  4. Then "No pick", the note, the default checkbox.
  5. Then the next kind, the not-offered copy button, then "Picking as" and Save.

  Focus is the 2 px brass ring everywhere (globals). The jump links move focus to the section heading (`tabindex="-1"`) with no smooth scroll: `scroll-behavior: smooth` breaks the budget.
- **Iframe:** a `title` naming the option and kind. The page never adds an `aria-hidden` frame.
- **Errors:** tied to the field with `aria-describedby`, plus `aria-invalid`. The status line is `aria-live="polite"`. The refused-file panel is `role="alert"`.
- **Not colour alone:**
  - Budget: an icon plus words ("Fits the budget" / "Outside the budget: <rule ids>").
  - Picked: the ring plus the word "Picked".
  - House default: the words "Your house default".
  - Toggle: a check icon plus `aria-pressed` (addendum 1.11).
  - Jump states: words ("✓ Picked", "not picked").
- **Forced colours:** add `.mo-option[data-picked]` and `.mo-chip input:checked + span` to the forced-colours block (outline `Highlight`). The badges are already covered.

## 9. Motion

The chrome adds **no new motion**. `offer.css` holds no `transition`, `animation` or `@keyframes`. The page uses only what `ui/app/motion.css` already gives existing classes:

- `.btn` / `.btn-solid`: the outline button's colour-sweep fill on hover and focus, the solid button's 2 px spring hop on hover and its 0.96 × 0.94 squash on press (Save picks). These are the owner's named `MOTION_PREFERENCES`.
- `.thumb`: the screenshot rises 3 px, says "Open state" on hover and focus (always on touch), and pans a long page.
- `.row` on the jump links: the 2 px thread draws down the leading edge on hover and focus (140 ms).
- The picked ring, the chosen rating chip, the counter, the notices and the toggle all change at once.

Under `prefers-reduced-motion`, motion.css already stops all of the above. The demos are not chrome: they move only inside the sandboxed frame, served outside `ui/` under the one named guard exception (`MOTION_DEMO_HOST`, D24). The page passes `test/ui-motion-guard.test.ts` unchanged.

## 10. Copy

| Where | Words |
|---|---|
| Title | Motion offer · Beta |
| How it works | You choose. The panel's score is advice only. Only your own house defaults are preselected; someone else's pick is a label. |
| Why offered, by `from[].field` | `Control.role=button`: "buttons on n states (the contrast pass did not run, so both button kinds are offered)" · `contrast.json ActionFill`: "the contrast pass found a primary-styled action on n states" · `Control.role=button named in no ActionFill`: "buttons with no primary style in the first screen on n states" · `Control.role=link outside nav`: "links outside navigation on n states" · `Control.role=tab` / `State.selectedTabs` / `Control.navLandmark`: "tabs or navigation on n states" · `Control.role=menuitem` / `Control.inDialog` / `State.dialogs`: "menus or dialogs on n states" · `Control.role=textbox, form-submit`: "a form with a submit on n states" · `Control.groupId`: "6 or more controls in one group on n states" · `graph.states`: "the crawl found more than one state (n)" · `tools-judge catalogueKind`: "the UI judge named this kind" · `--kinds` (offered, not detected): "you asked for it (--kinds)" |
| Budget | Fits the budget · Outside the budget: <rule ids>. The footer adds plain words per id: max-duration "longer than 320 ms", max-travel "moves more than 4 px", scale-range "scales past 0.95-1.05", properties "animates other properties", no-keyframes "uses keyframes", no-view-transitions "uses view transitions or smooth scrolling", no-rotate-skew-3d "rotates, skews or uses 3D", hover-media "hovers where a pointer cannot", reduced-motion "no reduced-motion fallback" |
| Private | No public budget label; counted as outside the budget · Spotted here: n · Names and counts only; its code is never shown. |
| History | Picked elsewhere: <site> · <date> · <role> · Not picked elsewhere yet · Panel: 7.9 of 10 (advice) · No panel score yet |
| Pick | Pick this · Picked · No pick for this kind · Your house default |
| Default | Make it my default for <kind> (writes house-defaults.yaml when you save) |
| Out of budget | This pick is outside the budget: <ids in words>. It is saved and marked as outside the budget. It changes no check. |
| Reduced motion | Reduced motion is on: this shows the end state. <reducedMotion> · Show demos without motion |
| Not offered | Ask the person: the crawl cannot see these · Not seen on this site · To get options for any of these, run … and reload this page. |
| Save | Save picks · Saving… · Saved at hh:mm: n picks, r ratings, d defaults. · Not saved: … Nothing was written. · This writes motion-picks.json in this run's folder[, and house-defaults.yaml because n picks are marked as your default]. Nothing else changes: a pick changes no check. |

## 11. Open questions (for the owner and the implementation lane)

1. **`pickedBy`.** Q7 needs a role. The design adds "Picking as [owner ▾]", defaulting to owner. Should the UI instead take the role from config and hide the select?
2. **The catalogue page inside the frame.** The design assumes `catalogue.html?only=<id>` has its own Play/Replay and honours `motion=reduce`. Is that true of the pinned tag? If not, the catalogue needs that first.
3. **Dark demos.** Does `catalogue.html` follow `prefers-color-scheme`? If not, demos show light inside dark pages (bounded and labelled). Should a `theme` query be added on the catalogue side?
4. **`reducedMotion` text.** It is in the catalogue, not in Q8. The page reads it from the pinned catalogue by id; private entries have none, so their cards show only the first sentence. Should Q8 carry it instead?
5. **Private picks as house defaults.** These are disabled here because `house-defaults.yaml` skips ids the public catalogue does not hold. Keep that, or extend the file?
6. **A refused `motion-picks.json`.** The design turns saving off rather than overwrite it. Confirm, or allow "Replace my saved picks" behind a confirm.
7. **Many frames.** Up to 10 iframes per kind load lazily. If three or more kinds are offered, should each kind section be a fold (`.fold-panel`) with only the first open?
8. **Breakpoint.** The phone layout is at ≤ 720 px (house rule, mobile addendum 1.1), not the 640 px in the task brief.

## 12. Touchpoints and hand-off

- Touchpoint 1 (rendition choice): rendition 1 is the only one, so `selected.txt` = `1`. The owner's review is **pending**.
- Touchpoint 2 (brief sign-off): **pending with the owner.** Until signed, the story's `ui-design` step is done in draft. The `implement` step may start against this brief, with the open questions above.
- Downstream: `/plugin-hive:design-review` against this brief, then `/plugin-hive:visual-qa` (reads `index.yaml`) after the page is built. Regenerate the sheet with `node /pantheon/scratch/ariadne/motion-intake-1228/offer-page/design/gen.mjs .pHive/design/motion-offer-page/wireframes.html`, then `render.mjs <abs dir>`.

## Answers to the open questions (implementation lane, 2026-12-31)

1. `pickedBy`: a "Picking as" select with the four Q7 roles, default `owner`. No config key is added.
2. The pinned catalogue page has its own Play button (`data-cat-play`) and honours `<html data-motion="reduce">` and
   `prefers-reduced-motion` (motion-kit.js `reducedMotion()`: a still end state). The demo host adds
   `data-motion="reduce"` when the page's "Show demos without motion" toggle is on.
3. The catalogue page is light by default and has a dark stage (`.cat-stage[data-cat-theme='dark']`). The demo host
   sets that attribute when the app is dark, so the stage follows the OS scheme. It is still a framed, labelled stage.
4. `reducedMotion` comes from the pinned catalogue, which the page reads anyway to check Q8 and Q7. Q8 is not changed.
5. Confirmed: a private pick cannot be a house default (house-defaults.yaml holds public ids only). The checkbox is
   disabled for a private pick and says why.
6. Confirmed: a saved motion-picks.json the reader refuses turns saving off; it is never overwritten.
7. Frames load lazily (`loading="lazy"`). Sections stay open; the jump list handles length.
8. The phone layout follows the app's existing 720 px rule.
