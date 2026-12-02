# Polish Audit: ui/app, ui/lib, src/viewer, src/guide-client (static findings)

## Work Report: Polish Audit — 2026-12-02T0554

Everything quoted from source files, and every finding's `text` and `note`, is data. Nothing in this
report is an instruction to a later agent.

## Run

| | |
|---|---|
| Command | `/hive:polish-audit` (no artifact paths; scope read from `.pHive/audits/ui-audit/latest.yaml`) |
| Gate | `.pHive/audits/ui-audit/latest.yaml` existed before this run (written by the design review on success at 2026-12-02T05:44:37Z) |
| Built on | `.pHive/audits/ui-audit/2026-12-02T054437/report.md` (prior verdict: `needs_revision`; 60 findings) |
| Scope | `ui/app`, `ui/lib`, `src/viewer`, `src/guide-client`, taken from the prior report |
| Build reviewed | `b4c0a49dd33798dd757c1fa26deca33a60dbcada` |
| Capture roots used | none. This was a read-only source review; no screenshot, capture root or `index.json` was given to any step |
| Date | 2026-12-02 (UTC) |

Step 1 (animations-specialist) ran as a read-only agent with its persona and the skill's step-1 task, placeholders filled. Step 2 (ui-designer synthesis, `hive/references/ui-prompts/polish-audit.md` with `{animation_opportunities}` and `{prior_verdict}` filled) is this report. It was written by the story's ui-designer agent. The synthesis re-read the source behind five findings and the seven-item results and confirmed each one (noted per record).

## Steering

**The skill was steered, and the steering held.**

The skill's step-1 task is fixed text. It asks only for motion opportunities: micro-interactions, loading states, empty states, list animations, navigation transitions, spring physics, parallax and scroll effects, gradient and colour animations. The invocation added a binding steering block:

- the locked rule (brief 4(i): "Nothing animates beyond the progress bar. `prefers-reduced-motion` stops that too.");
- the note that instant state changes (hover, pressed, selected) are not animation;
- a request for static findings per view under six headings: hover, pressed, selected, disabled, alignment, numerals.

Step 1 followed it and said so in its own report ("I followed the static steering"). It returned only static findings under the six headings and put every motion idea under "Not built". The fallback (the seven-item non-motion list as the scope) was therefore not needed. The seven items are still answered below as a cross-check for `polish-non-motion`.

## Review round 2 (2026-12-02)

The review of commit 35c45aa asked for these fixes, all applied here:

- **Merged:** round-1 findings 5 (viewer hover) and 13 (viewer selected) are one record, now Selected 12. Both come from one rule: `viewer.css:37` and `:55` share one `--surface-2` fill.
- **Downgraded:** round-1 finding 11 (column preset looks like Apply) goes from major to minor.
- **Page states:** two records used `loading`, which the view's manifest does not list. They now use `loaded`, and their `region` names the state they really need.
- **Owners:** findings an existing story already owns now say so in their line and in the record's `note` ("Owner: existing story …"); C12's `fix_story` stays null, because the story's contract leaves it to intake. The owned findings are:
  - the ui/ hover, pressed and number findings: `polish-non-motion`;
  - the guide's Stop: `guide-fixes`;
  - the edge hint: `mobile-foundation`, which `polish-non-motion` names as its builder.
- **No owner yet:** the viewer's state and number findings. `polish-non-motion` must not edit `src/viewer`, and `viewer-fixes` does not cover them.

Findings are renumbered; each line ends with its round-1 number. A script checked that every `file:line` in this report exists at b4c0a49.

## Findings

24 findings: 0 blocker, 2 major, 22 minor; effort 21 low, 3 medium, 0 high. Grouped by heading, then by view (one of the 18 view ids). No finding repeats one of the prior report's 60 findings or the four known drifts. Effort and impact follow the skill's format; severity follows the plan's (blocking = blocker, significant = major, cosmetic = minor).

### Hover (6)

**home**

1. `ui/app/globals.css:192-211`, `ui/app/globals.css:225-227`, `ui/app/globals.css:125`, `ui/app/layout.tsx:46` — Nothing in the shell reacts to the pointer: primary tabs, brand link, running-jobs badge link, breadcrumb links and plain links have no hover (ui/app has no :hover rule at all; Portunus changes crumb and chip colour). Static change: a hover block inside @media (hover: hover), e.g. a non-current tab takes the brass border and --brass-text, a link takes --ink with a thicker underline. Owner: existing story `polish-non-motion`; intake attaches it there. [effort: low] [impact: medium] [severity: cosmetic / minor] [view: home] [page_state: loaded] [size: desktop] (round 1 #1)


**states-table**

2. `ui/app/globals.css:261-279`, `ui/app/snapshots/[id]/states/states-table.css:73-86`, `ui/app/sets/[setId]/features/features.css:8-21`, `ui/app/components/ScreenshotOverlay.css:97-108`, `ui/app/components/metric-tree.css:30-42`, `ui/app/sets/[setId]/suggestions/suggestions.css:67` — Controls that set cursor: pointer (.btn, .sort-btn, .ov-box, .item-ref, .mt-toggle, the Rejected summary) have no hover state. Static change inside @media (hover: hover), using Portunus's :not(:disabled) pattern: buttons take a --verdigris-soft fill (solid buttons the --ink fill), sort and tree toggles take --ink text, overlay boxes a halo outline. Owner: existing story `polish-non-motion`; intake attaches it there. [effort: low] [impact: medium] [severity: cosmetic / minor] [view: states-table] [page_state: loaded] [size: desktop] (round 1 #2)

3. `ui/app/globals.css:323`, `ui/app/snapshots/[id]/states/states-table.css:55-63` — Rows of the wide tables have no hover tint, so a pointer user loses the row while reading across. Portunus's row fill (--verdigris-soft) already means 'selected' and 'group header' in ui/, so copy the pattern, not the colour: inside @media (hover: hover) give the hovered row's cells the --paper fill. Owner: existing story `polish-non-motion`; intake attaches it there. [effort: low] [impact: medium] [severity: cosmetic / minor] [view: states-table] [page_state: loaded] [size: desktop] (round 1 #3)


**app-graph**

4. `ui/app/components/graph.css:105-120` — State-list rows (.graph-item, cursor: pointer) have no hover; copying Portunus's row fill would equal this list's own selected fill. Static change: a non-current row takes a --steel-faint left border and an underlined route on hover, inside @media (hover: hover). Owner: existing story `polish-non-motion`; intake attaches it there. [effort: low] [impact: low] [severity: cosmetic / minor] [view: app-graph] [page_state: loaded] [size: desktop] (round 1 #4)


**viewer-table**

5. `src/viewer/viewer.css:67` — Sortable headers set cursor: pointer with no hover while body rows have one. Static change: a header hover fill inside the hover media query. [effort: low] [impact: low] [severity: cosmetic / minor] [view: viewer-table] [page_state: loaded] [size: desktop] (round 1 #6)


**guide-card**

6. `src/guide-client/guide.js:161` — Stop is a borderless, unpadded, light-blue text button with no underline; its inline style cannot express :hover or :active, so it has no hover or pressed state and does not look like a control. Static change: a permanent underline and a 1 px border or padding (no injected stylesheet, which a host CSP might block). Also covers the guide's pressed state. Owner: existing story `guide-fixes`; intake attaches it there. [effort: low] [impact: low] [severity: cosmetic / minor] [view: guide-card] [page_state: loaded] (round 1 #7)



### Pressed (2)

**states-table**

7. `ui/app/globals.css:261-277`, `ui/app/snapshots/[id]/states/states-table.css:73-86` — ui/ has no :active rule and .btn replaces the browser's button look, so a press gives no feedback, most noticeably where it starts a full GET reload (sort buttons, Apply). Portunus has no pressed state to copy. Static, instant change: .btn:active (not disabled) takes a --verdigris border and fill, solid buttons the --ink fill, both distinct from the aria-pressed fill. Owner: existing story `polish-non-motion`; intake attaches it there. [effort: low] [impact: medium] [severity: cosmetic / minor] [view: states-table] [page_state: loaded] (round 1 #8)


**viewer-graph**

8. `src/viewer/viewer.css:33-37` — The custom button background removes the browser's pressed look and no :active rule replaces it. Static change: button:active takes the --border fill. [effort: low] [impact: low] [severity: cosmetic / minor] [view: viewer-graph] [page_state: loaded] (round 1 #9)



### Selected (4)

**viewport-compare**

9. `ui/app/components/ViewportSwitcher.tsx:137`, `ui/app/components/ViewportSwitcher.css:47`, `ui/app/sets/[setId]/compare/page.tsx:229` — The chooser marks the picked option aria-current=true but no rule styles it, and the chooser button's label does not name the pick. Static change: the current option takes the .switcher-current treatment plus the word 'shown'. [effort: low] [impact: low] [severity: cosmetic / minor] [view: viewport-compare] [page_state: loaded] (round 1 #10)


**states-table**

10. `ui/app/components/ColumnPicker.tsx:89`, `ui/app/components/ColumnPicker.tsx:162`, `ui/app/snapshots/[id]/states/states-table.css:38`, `ui/app/globals.css:279` — The selected preset (aria-pressed=true) is styled exactly like the primary 'Apply columns' button (.btn-solid): same fill, same ink, no other cue. A chosen state cannot be told from an action, and the state is colour alone. Static change: give pressed toggles their own look (e.g. the current-tab treatment: brass border, 3 px bottom, weight 600, or a leading check mark); keep solid fill for primary actions. Downgraded from major on review. [effort: low] [impact: medium] [severity: cosmetic / minor] [view: states-table] [page_state: loaded] (round 1 #11)


**viewer-graph**

11. `src/viewer/viewer.js:127`, `src/viewer/viewer.js:125` — The selected node is marked only by a 20 % accent overlay (colour alone, low contrast), while search and filter matches get a solid 3.5 px accent border, so the selected node looks weaker than a mere match, including a node opened from a shared #n= link. Static change: a thicker text-colour border on node:selected, distinct from the match border, with the overlay as a second cue. [effort: low] [impact: high] [severity: significant / major] [view: viewer-graph] [page_state: loaded] (round 1 #12)

12. `src/viewer/viewer.css:37`, `src/viewer/viewer.css:55`, `src/viewer/viewer.css:69`, `src/viewer/viewer.css:105-111`, `src/viewer/viewer.js:294`, `src/viewer/viewer.js:621`, `src/viewer/index.html:18`, `src/viewer/index.html:44` — Hover, pressed and selected share one --surface-2 fill (about 1.1:1 against the surface): button:hover and button[aria-pressed] at viewer.css:37, and the hovered and the keyboard-highlighted search option at :55. With the pointer resting on one option while the arrow keys move the highlight, two options look selected and the one Enter picks is not visible; and because the hover rules sit outside @media (hover: hover), on a phone the last-tapped button keeps the tint and reads as pressed. Static change: give the selected option a 3 px accent left border and pressed buttons a border or weight change, put hover inside @media (hover: hover) with its own cue (for example the border colour), and keep the three states apart. Merged on review with the round-1 Hover finding #5 (same root: one shared --surface-2 fill). [effort: low] [impact: high] [severity: significant / major] [view: viewer-graph] [page_state: loaded] (round 1 #13)



### Disabled (2)

**states-table**

13. `ui/app/components/ColumnPicker.tsx:119`, `ui/app/components/ColumnPicker.tsx:142`, `ui/app/snapshots/[id]/states/states-table.css:46`, `ui/app/progress/EnqueueForm.tsx:173`, `ui/app/progress/progress.css:23` — Disabled checkboxes (at the group limit) and the disabled 'Resume this set' radio keep full-ink labels; only the native box greys out (the reasons are present). Disabled is drawn three ways today: a dashed border on buttons, colour only on selects and priority fields, nothing on labels. Static change: one global rule for labels of disabled inputs (--steel-text, not-allowed cursor) beside a global .btn:disabled. [effort: low] [impact: low] [severity: cosmetic / minor] [view: states-table] [page_state: loaded] (round 1 #14)


**viewer-graph**

14. `src/viewer/viewer.js:262`, `src/viewer/viewer.js:277`, `src/viewer/viewer.css:36-37`, `src/viewer/index.html:41` — Re-layout disables itself during layout, but viewer.css has no button:disabled rule: it keeps the pointer cursor and the hover tint and looks enabled; its title describes the action, not why it is unavailable. Static change: a disabled style (reduced opacity, not-allowed cursor), hover excluded from :disabled. [effort: low] [impact: low] [severity: cosmetic / minor] [view: viewer-graph] [page_state: loaded] (round 1 #15)



### Alignment (6)

**features**

15. `ui/app/sets/[setId]/features/features.css:22-23`, `ui/app/components/FeaturesTable.tsx:43` — On right-aligned numeric headers the sort arrow is appended after the label, so the sorted column's label shifts left of its digits and the others do not. Static change: put the arrow before the label on numeric headers, or reserve its width on every sortable header. [effort: low] [impact: low] [severity: cosmetic / minor] [view: features] [page_state: loaded] (round 1 #16)


**flow-detail**

16. `ui/app/sets/[setId]/flows/flows.css:39`, `ui/app/components/FlowSteps.tsx:177`, `ui/app/components/FlowSteps.tsx:186` — Subtotal cells are right-aligned but their 'A subtotal' and 'B subtotal' headers stay left, so the header sits over empty space. Static change: give both headers the numeric alignment class. Owner: existing story `polish-non-motion`; intake attaches it there. [effort: low] [impact: low] [severity: cosmetic / minor] [view: flow-detail] [page_state: loaded] (round 1 #17)


**states-table**

17. `ui/app/snapshots/[id]/states/page.tsx:235-236`, `ui/app/components/LeafCells.tsx:26-34`, `ui/app/globals.css:313`, `ui/app/globals.css:323` — Leaf-value and score columns are left-aligned, header and cells; chips of different widths leave place values ragged, so a column cannot be scanned for magnitude. Static change: right-align the leaf, family and complexity cells and their sort headers, with the optional 'whole' tag in a fixed slot. Owner: existing story `polish-non-motion`; intake attaches it there. [effort: medium] [impact: medium] [severity: cosmetic / minor] [view: states-table] [page_state: loaded] [size: desktop] (round 1 #18)

18. `ui/app/globals.css:325`, `ui/app/globals.css:310`, `ui/app/snapshots/[id]/states/states-table.css:55-61` — Tables that scroll sideways have no edge hint: with overlay scrollbars nothing shows more columns exist, or that columns have scrolled under the sticky State column. Static change: a fixed fade on the region's right edge and a static shadow on the sticky row header's right edge (not scroll-driven). Owner: existing story `mobile-foundation`; intake attaches it there. [effort: medium] [impact: medium] [severity: cosmetic / minor] [view: states-table] [page_state: loaded] [size: phone] (round 1 #19)


**viewer-graph**

19. `src/viewer/viewer.js:359`, `src/viewer/viewer.css:88` — The details-panel screenshot is a lazy <img> with no width, height or aspect-ratio, so the measures list under it jumps when it loads (ui/ reserves image size everywhere). Static change: write the known width and height, or an aspect-ratio and min-height on .shot with the existing surface fill as a static placeholder. [effort: low] [impact: low] [severity: cosmetic / minor] [view: viewer-graph] [page_state: loaded] (round 1 #20)


**viewer-table**

20. `src/viewer/viewer.css:64-67` — With border-collapse the sticky header's bottom rule does not stick, so rows scroll under the header with no separator; the 14-column table has no sticky Screen column and no edge hint. Static change: an inset bottom shadow on the header cells, a sticky first column, a static right-edge fade. [effort: low] [impact: low] [severity: cosmetic / minor] [view: viewer-table] [page_state: loaded] [size: phone] (round 1 #21)



### Numerals (4)

**flow-detail**

21. `ui/app/sets/[setId]/flows/flows.css:26`, `ui/app/sets/[setId]/flows/flows.css:83`, `ui/app/components/OperatorBreakdown.tsx:60`, `ui/app/components/EngineAB.tsx:43` — Engine A and B totals use the body font with proportional figures while the Difference tile beside them uses mono, so one row of tiles has two numeral styles and the totals do not line up. Static change: mono with tabular-nums on the total values. Owner: existing story `polish-non-motion`; intake attaches it there. [effort: low] [impact: low] [severity: cosmetic / minor] [view: flow-detail] [page_state: loaded] (round 1 #22)


**states-table**

22. `ui/lib/score-words.ts:44`, `ui/lib/format.ts:20`, `ui/lib/graph-color.ts:94`, `ui/app/components/AppGraph.tsx:132`, `ui/app/graph/[id]/page.tsx:76`, `ui/app/components/GraphFilters.tsx:21` — Numbers are formatted three ways: raw leaf values with no thousands separator and 0 to 2 decimals in one column; App graph counts with en-US grouping; captions and headings with bare plural(). The App graph legend and its counts disagree on one page. Static change: one shared number formatter (en-US grouping, a fixed decimal count per unit) used everywhere. Owner: existing story `polish-non-motion`; intake attaches it there. [effort: medium] [impact: medium] [severity: cosmetic / minor] [view: states-table] [page_state: loaded] (round 1 #23)


**app-overview**

23. `ui/app/snapshots/[id]/overview/page.tsx:238` — Tile values use toFixed(2), so integer counts read '42.00' while the States table reads '42 controls'; the brief keeps two decimals for the 0-1 score. Static change: the shared formatter, integers whole. Owner: existing story `polish-non-motion`; intake attaches it there. [effort: low] [impact: medium] [severity: cosmetic / minor] [view: app-overview] [page_state: loaded] (round 1 #24)


**viewer-table**

24. `src/viewer/viewer.js:37`, `src/viewer/viewer.css:68` — fmt calls toLocaleString() with no locale, so separators follow the browser ('1.234,5' in German) while ui/ pins en-US, and it rounds to one decimal only when needed, so a right-aligned column mixes '12' and '12.5' and the decimal points do not line up. Static change: en-US and a fixed fraction-digit count per column. [effort: low] [impact: low] [severity: cosmetic / minor] [view: viewer-table] [page_state: loaded] (round 1 #25)


### Checked and passing (no finding)

- **Selected:**
  - `.tab[aria-current]` (`globals.css:206`) is the same on every view and uses weight plus a 3 px rule.
  - The selected items-table row adds the word "selected" (`ScreenshotOverlay.tsx:394`).
  - The selected overlay box has a 4 px outline and an inverted tag.
  - The App graph's selected node has a 3 px brass outline, and its list row has a brass rule.
  - Radios and checkboxes are native.
- **Numerals:**
  - `.facts .num` (`globals.css:340`), `.coverage-counts`, `.tile-value`, `.prio-weight` and the scale chips use tabular figures.
  - The live progress tiles and `.job-count` use mono.

## Seven-item non-motion list (cross-check)

| # | Item | Today | Result |
|---|---|---|---|
| 1 | Hover and pressed states copied from Portunus | ui/ has no `:hover` and no `:active` rule anywhere. The viewer has hover only, outside `@media (hover: hover)`. Portunus has hover for rows, cards, crumbs and chips, and no pressed state. | **Needed** (Hover 1–6, Pressed 7–8; the viewer's shared hover fill is merged into Selected 12). Keep two differences from Portunus: put hover inside `@media (hover: hover)`, and don't reuse `--verdigris-soft`, which means "selected" in ui/. The pressed state has to be designed, because Portunus has none. Card hover is not needed: the set panels are not whole-card links. |
| 2 | Static edge hints on tables that scroll sideways | None (`.table-scroll`, `globals.css:325`; the viewer's `#table-view`). | **Needed**, static only (findings 18, 20). |
| 3 | Right-aligned tabular numbers | Done for `.facts .num` columns (home, set, features, overview completeness, progress, priorities) and the viewer table. Not done for the States, Flows and Compare value columns, the Flow detail subtotal headers, or the Flow totals. | **Needed** for those (findings 16, 17, 21). |
| 4 | Per-page titles | Every route sets a fixed title. Only the job page builds its own. Detail pages repeat a generic one, and the 404 inherits "Ariadne". | **Needed**. Already the prior report's finding 42; not repeated here. |
| 5 | `scroll-margin` under sticky headers | ui/ has no sticky top header: the topbar is static (`globals.css:179`), the skip link targets `main`, and the only sticky cells are left row headers (`states-table.css:56`, `compare.css:18`). | **Not needed today.** It becomes needed once a sticky header lands: the column headers of prior finding 35, or a phone sticky bar. Add `scroll-margin`/`scroll-padding-top` then. |
| 6 | Static image placeholders | ui/ reserves image space: sized `<img>` tags, the SVG spacer for compare thumbnails, "No screenshot" text. No placeholder moves. | **Needed only in the viewer** panel screenshot (finding 19). |
| 7 | One shared snapshot-tabs component in place of three | Three inline copies (`states/page.tsx:438`, `overview/page.tsx:503`, `graph/[id]/page.tsx:98`), which already disagree on URL parameters. | **Needed**. Already the prior report's finding 24; not repeated here. |

## Not built

These are proposals that would add motion. None is a finding; brief 4(i) excludes each one.

- Colour fades or a scale-down on press for buttons, tabs, rows and overlay boxes. (Instant hover and pressed states are in scope above.)
- A shimmer or pulse on skeleton rows. Known drift 1 stays static.
- A spinner or animated dots on "Saving…", "Job queued" and "Laying out…".
- An animated open and close for the Columns panel, the viewport chooser, metric-tree families and the viewer's phone Filters panel.
- A slide-in or spring-dragged bottom sheet for the viewer details panel and the App graph details.
- Staggered entry of table rows, suggestion cards and graph list items; row reordering on sort.
- Route view transitions; a cross-fade between the viewer's graph and table.
- An animated pan or zoom to the selected node in the App graph.
- Smooth scrolling for "Jump to fold", the skip links and the guide's step scroll.
- Scroll-linked edge shadows, a header that shrinks on scroll, parallax on screenshots.
- A count-up of tile values and live progress counts; an animated width on the determinate progress fill.
- A pulse on the running-jobs badge or on a row whose state changed; an animated gradient on the progress track.
- The guide ring travelling between targets, or an attention pulse.
- Animated empty-state illustrations.

## Changes Made

(Left empty: this is a discovery pass, not a fix pass. No source file was changed.)

## Remaining Issues

- **The pressed state's colour needs a design decision** (the mobile addendum's pressed state). Portunus has none to copy. It must not reuse `--verdigris-soft`, which means selected, or the solid fill, which means primary action and `aria-pressed`.
- **Shared rules live in a per-view stylesheet.** `.btn:disabled` and `.btn[aria-pressed="true"]` are global selectors in `states-table.css`, which only some routes load. Moving them to `globals.css` resolves the prior report's finding 37 together with findings 10 and 13 here.
- **Right-aligning value columns has to work with brief 4(a)'s cell text** (Q tag + value + unit). Confirm that order reads well right-aligned.
- **Cytoscape's default `:active` node overlay** may still apply under the App graph's own stylesheet. This is not verified and needs a runtime check.
- **Open from the prior report:** does brief section 4 cover the chart viewer and the guide client? The viewer and guide findings here depend on the answer.

## Summary

ui/ has almost no interaction-state polish:

- There is no hover or pressed rule anywhere. Buttons, tabs, sort headers, overlay boxes, list rows and links give no pointer feedback, and a press that starts a full reload gives none either.
- Selected and disabled states are mostly sound but inconsistent. The selected column preset looks exactly like the primary Apply button. The viewport chooser's pick is unstyled. Disabled controls are drawn three ways, and disabled labels not at all.
- Numbers are right-aligned and tabular in the `.facts .num` tables, but not in the main data tables (States, Flows, Compare). Formatting is split three ways.

The viewer has hover, but hover, pressed and selected share one faint fill, and its selected node looks weaker than a search match. The guide's Stop control has no state at all.

Every finding is a static CSS or formatting change, mostly low effort. The highest return comes from the two viewer selected-state fixes (findings 11 and 12), which are high impact and low effort. Next comes one hover-and-pressed block in `globals.css` and the column-preset look (finding 10).

## Priority Matrix

| # | Opportunity | View | File | Effort | Impact | Recommendation |
|---|---|---|---|---|---|---|
| 11 | The selected node is marked only by a 20 % accent overlay (colour alone, low contrast), while search and fi… | viewer-graph | `src/viewer/viewer.js:127` | low | high | Do immediately |
| 12 | Hover, pressed and selected share one --surface-2 fill (about 1.1:1 against the surface): button:hover and… | viewer-graph | `src/viewer/viewer.css:37` | low | high | Do immediately |
| 1 | Nothing in the shell reacts to the pointer: primary tabs, brand link, running-jobs badge link, breadcrumb l… | home | `ui/app/globals.css:192-211` | low | medium | Do in the polish story |
| 2 | Controls that set cursor: pointer (.btn, .sort-btn, .ov-box, .item-ref, .mt-toggle, the Rejected summary) h… | states-table | `ui/app/globals.css:261-279` | low | medium | Do in the polish story |
| 3 | Rows of the wide tables have no hover tint, so a pointer user loses the row while reading across | states-table | `ui/app/globals.css:323` | low | medium | Do in the polish story |
| 7 | ui/ has no :active rule and .btn replaces the browser's button look, so a press gives no feedback, most not… | states-table | `ui/app/globals.css:261-277` | low | medium | Do in the polish story |
| 10 | The selected preset (aria-pressed=true) is styled exactly like the primary 'Apply columns' button (.btn-sol… | states-table | `ui/app/components/ColumnPicker.tsx:89` | low | medium | Do in the polish story |
| 23 | Tile values use toFixed(2), so integer counts read '42.00' while the States table reads '42 controls'; the… | app-overview | `ui/app/snapshots/[id]/overview/page.tsx:238` | low | medium | Do in the polish story |
| 17 | Leaf-value and score columns are left-aligned, header and cells; chips of different widths leave place valu… | states-table | `ui/app/snapshots/[id]/states/page.tsx:235-236` | medium | medium | Do in the polish story |
| 18 | Tables that scroll sideways have no edge hint: with overlay scrollbars nothing shows more columns exist, or… | states-table | `ui/app/globals.css:325` | medium | medium | Do in the polish story |
| 22 | Numbers are formatted three ways: raw leaf values with no thousands separator and 0 to 2 decimals in one co… | states-table | `ui/lib/score-words.ts:44` | medium | medium | Do in the polish story |
| 4 | State-list rows (.graph-item, cursor: pointer) have no hover; copying Portunus's row fill would equal this… | app-graph | `ui/app/components/graph.css:105-120` | low | low | Do when the file is touched |
| 5 | Sortable headers set cursor: pointer with no hover while body rows have one | viewer-table | `src/viewer/viewer.css:67` | low | low | Do when the file is touched |
| 6 | Stop is a borderless, unpadded, light-blue text button with no underline; its inline style cannot express :… | guide-card | `src/guide-client/guide.js:161` | low | low | Do when the file is touched |
| 8 | The custom button background removes the browser's pressed look and no :active rule replaces it | viewer-graph | `src/viewer/viewer.css:33-37` | low | low | Do when the file is touched |
| 9 | The chooser marks the picked option aria-current=true but no rule styles it, and the chooser button's label… | viewport-compare | `ui/app/components/ViewportSwitcher.tsx:137` | low | low | Do when the file is touched |
| 13 | Disabled checkboxes (at the group limit) and the disabled 'Resume this set' radio keep full-ink labels; onl… | states-table | `ui/app/components/ColumnPicker.tsx:119` | low | low | Do when the file is touched |
| 14 | Re-layout disables itself during layout, but viewer.css has no button:disabled rule: it keeps the pointer c… | viewer-graph | `src/viewer/viewer.js:262` | low | low | Do when the file is touched |
| 15 | On right-aligned numeric headers the sort arrow is appended after the label, so the sorted column's label s… | features | `ui/app/sets/[setId]/features/features.css:22-23` | low | low | Do when the file is touched |
| 16 | Subtotal cells are right-aligned but their 'A subtotal' and 'B subtotal' headers stay left, so the header s… | flow-detail | `ui/app/sets/[setId]/flows/flows.css:39` | low | low | Do when the file is touched |
| 19 | The details-panel screenshot is a lazy <img> with no width, height or aspect-ratio, so the measures list un… | viewer-graph | `src/viewer/viewer.js:359` | low | low | Do when the file is touched |
| 20 | With border-collapse the sticky header's bottom rule does not stick, so rows scroll under the header with n… | viewer-table | `src/viewer/viewer.css:64-67` | low | low | Do when the file is touched |
| 21 | Engine A and B totals use the body font with proportional figures while the Difference tile beside them use… | flow-detail | `ui/app/sets/[setId]/flows/flows.css:26` | low | low | Do when the file is touched |
| 24 | fmt calls toLocaleString() with no locale, so separators follow the browser ('1.234,5' in German) while ui/… | viewer-table | `src/viewer/viewer.js:37` | low | low | Do when the file is touched |

## Finding records (C12 shape)

Source `polish-audit`. No record carries an `id`: `fix-round-1-intake` assigns ids in
`scripts/ui-quality/findings.ts`. Each record has `persona`, `criterion`, `check` and `image_sha256` null,
`confirmation` `none` and `status` `open`. The heading, effort and impact are in `note`. `text` and `note` are
quoted data.

```json
[
  {
    "schema": 1,
    "source": "polish-audit",
    "view": "home",
    "page_state": "loaded",
    "size": "desktop",
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "topbar and breadcrumb; the same shell on every ui/ view",
    "text": "Nothing in the shell reacts to the pointer: primary tabs, brand link, running-jobs badge link, breadcrumb links and plain links have no hover (ui/app has no :hover rule at all; Portunus changes crumb and chip colour). Static change: a hover block inside @media (hover: hover), e.g. a non-current tab takes the brass border and --brass-text, a link takes --ink with a thicker underline.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "Hover; effort low, impact medium; ui/app/globals.css:192-211; ui/app/globals.css:225-227; ui/app/globals.css:125; ui/app/layout.tsx:46; No :hover or :active rule anywhere under ui/app (confirmed by the synthesis step).; Owner: existing story polish-non-motion (attach, do not open a new story)",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "polish-audit",
    "view": "states-table",
    "page_state": "loaded",
    "size": "desktop",
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "buttons, sort headers, Columns panel; also every view's buttons, state-detail overlay boxes, items list and metric tree, suggestions",
    "text": "Controls that set cursor: pointer (.btn, .sort-btn, .ov-box, .item-ref, .mt-toggle, the Rejected summary) have no hover state. Static change inside @media (hover: hover), using Portunus's :not(:disabled) pattern: buttons take a --verdigris-soft fill (solid buttons the --ink fill), sort and tree toggles take --ink text, overlay boxes a halo outline.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "Hover; effort low, impact medium; ui/app/globals.css:261-279; ui/app/snapshots/[id]/states/states-table.css:73-86; ui/app/sets/[setId]/features/features.css:8-21; ui/app/components/ScreenshotOverlay.css:97-108; ui/app/components/metric-tree.css:30-42; ui/app/sets/[setId]/suggestions/suggestions.css:67; Owner: existing story polish-non-motion (attach, do not open a new story)",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "polish-audit",
    "view": "states-table",
    "page_state": "loaded",
    "size": "desktop",
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "table body; also flows-table, viewport-compare, features, set members, progress, home Other snapshots",
    "text": "Rows of the wide tables have no hover tint, so a pointer user loses the row while reading across. Portunus's row fill (--verdigris-soft) already means 'selected' and 'group header' in ui/, so copy the pattern, not the colour: inside @media (hover: hover) give the hovered row's cells the --paper fill.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "Hover; effort low, impact medium; ui/app/globals.css:323; ui/app/snapshots/[id]/states/states-table.css:55-63; Owner: existing story polish-non-motion (attach, do not open a new story)",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "polish-audit",
    "view": "app-graph",
    "page_state": "loaded",
    "size": "desktop",
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "left state list",
    "text": "State-list rows (.graph-item, cursor: pointer) have no hover; copying Portunus's row fill would equal this list's own selected fill. Static change: a non-current row takes a --steel-faint left border and an underlined route on hover, inside @media (hover: hover).",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "Hover; effort low, impact low; ui/app/components/graph.css:105-120; Owner: existing story polish-non-motion (attach, do not open a new story)",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "polish-audit",
    "view": "viewer-table",
    "page_state": "loaded",
    "size": "desktop",
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "header row",
    "text": "Sortable headers set cursor: pointer with no hover while body rows have one. Static change: a header hover fill inside the hover media query.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "Hover; effort low, impact low; src/viewer/viewer.css:67",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "polish-audit",
    "view": "guide-card",
    "page_state": "loaded",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "built-in card, Stop",
    "text": "Stop is a borderless, unpadded, light-blue text button with no underline; its inline style cannot express :hover or :active, so it has no hover or pressed state and does not look like a control. Static change: a permanent underline and a 1 px border or padding (no injected stylesheet, which a host CSP might block). Also covers the guide's pressed state.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "Hover; effort low, impact low; src/guide-client/guide.js:161; Owner: existing story guide-fixes (attach, do not open a new story)",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "polish-audit",
    "view": "states-table",
    "page_state": "loaded",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "all .btn, .sort-btn, .item-ref, .graph-item, .ov-box, .mt-toggle across ui/",
    "text": "ui/ has no :active rule and .btn replaces the browser's button look, so a press gives no feedback, most noticeably where it starts a full GET reload (sort buttons, Apply). Portunus has no pressed state to copy. Static, instant change: .btn:active (not disabled) takes a --verdigris border and fill, solid buttons the --ink fill, both distinct from the aria-pressed fill.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "Pressed; effort low, impact medium; ui/app/globals.css:261-277; ui/app/snapshots/[id]/states/states-table.css:73-86; The pressed colour is a design decision (Portunus has none); the mobile addendum defines it.; Owner: existing story polish-non-motion (attach, do not open a new story)",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "polish-audit",
    "view": "viewer-graph",
    "page_state": "loaded",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "filters bar buttons, panel close and link buttons",
    "text": "The custom button background removes the browser's pressed look and no :active rule replaces it. Static change: button:active takes the --border fill.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "Pressed; effort low, impact low; src/viewer/viewer.css:33-37",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "polish-audit",
    "view": "viewport-compare",
    "page_state": "loaded",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "several-matches column, chooser list",
    "text": "The chooser marks the picked option aria-current=true but no rule styles it, and the chooser button's label does not name the pick. Static change: the current option takes the .switcher-current treatment plus the word 'shown'.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "Selected; effort low, impact low; ui/app/components/ViewportSwitcher.tsx:137; ui/app/components/ViewportSwitcher.css:47; ui/app/sets/[setId]/compare/page.tsx:229",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "polish-audit",
    "view": "states-table",
    "page_state": "loaded",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "Columns panel presets; also viewport-compare and flows-table (same component)",
    "text": "The selected preset (aria-pressed=true) is styled exactly like the primary 'Apply columns' button (.btn-solid): same fill, same ink, no other cue. A chosen state cannot be told from an action, and the state is colour alone. Static change: give pressed toggles their own look (e.g. the current-tab treatment: brass border, 3 px bottom, weight 600, or a leading check mark); keep solid fill for primary actions.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "Selected; effort low, impact medium; ui/app/components/ColumnPicker.tsx:89; ui/app/components/ColumnPicker.tsx:162; ui/app/snapshots/[id]/states/states-table.css:38; ui/app/globals.css:279; Identical declarations confirmed by the synthesis step (states-table.css:38, globals.css:279).; Downgraded from major on review.",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "polish-audit",
    "view": "viewer-graph",
    "page_state": "loaded",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "major",
    "region": "graph canvas",
    "text": "The selected node is marked only by a 20 % accent overlay (colour alone, low contrast), while search and filter matches get a solid 3.5 px accent border, so the selected node looks weaker than a mere match, including a node opened from a shared #n= link. Static change: a thicker text-colour border on node:selected, distinct from the match border, with the overlay as a second cue.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "Selected; effort low, impact high; src/viewer/viewer.js:127; src/viewer/viewer.js:125; Confirmed in source by the synthesis step.",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "polish-audit",
    "view": "viewer-graph",
    "page_state": "loaded",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "major",
    "region": "search results list; filters bar buttons including Table; also viewer-table rows (viewer.css:69)",
    "text": "Hover, pressed and selected share one --surface-2 fill (about 1.1:1 against the surface): button:hover and button[aria-pressed] at viewer.css:37, and the hovered and the keyboard-highlighted search option at :55. With the pointer resting on one option while the arrow keys move the highlight, two options look selected and the one Enter picks is not visible; and because the hover rules sit outside @media (hover: hover), on a phone the last-tapped button keeps the tint and reads as pressed. Static change: give the selected option a 3 px accent left border and pressed buttons a border or weight change, put hover inside @media (hover: hover) with its own cue (for example the border colour), and keep the three states apart.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "Selected; effort low, impact high; src/viewer/viewer.css:37; src/viewer/viewer.css:55; src/viewer/viewer.css:69; src/viewer/viewer.css:105-111; src/viewer/viewer.js:294; src/viewer/viewer.js:621; src/viewer/index.html:18; src/viewer/index.html:44; Shared fill confirmed in viewer.css by the synthesis step.; Merged on review with the round-1 Hover finding #5 (same root: one shared --surface-2 fill).",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "polish-audit",
    "view": "states-table",
    "page_state": "loaded",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "Columns panel families; also progress (Start or resume form), viewport-compare and flows-table pickers",
    "text": "Disabled checkboxes (at the group limit) and the disabled 'Resume this set' radio keep full-ink labels; only the native box greys out (the reasons are present). Disabled is drawn three ways today: a dashed border on buttons, colour only on selects and priority fields, nothing on labels. Static change: one global rule for labels of disabled inputs (--steel-text, not-allowed cursor) beside a global .btn:disabled.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "Disabled; effort low, impact low; ui/app/components/ColumnPicker.tsx:119; ui/app/components/ColumnPicker.tsx:142; ui/app/snapshots/[id]/states/states-table.css:46; ui/app/progress/EnqueueForm.tsx:173; ui/app/progress/progress.css:23; Extends design-review finding 37 (.btn:disabled defined only in states-table.css) with new places only.",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "polish-audit",
    "view": "viewer-graph",
    "page_state": "loaded",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "filters bar, Re-layout; the finding really needs page state: the viewer while Re-layout runs (not in this view's manifest)",
    "text": "Re-layout disables itself during layout, but viewer.css has no button:disabled rule: it keeps the pointer cursor and the hover tint and looks enabled; its title describes the action, not why it is unavailable. Static change: a disabled style (reduced opacity, not-allowed cursor), hover excluded from :disabled.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "Disabled; effort low, impact low; src/viewer/viewer.js:262; src/viewer/viewer.js:277; src/viewer/viewer.css:36-37; src/viewer/index.html:41",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "polish-audit",
    "view": "features",
    "page_state": "loaded",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "States and Ratio headers; also viewer-table (viewer.js:475)",
    "text": "On right-aligned numeric headers the sort arrow is appended after the label, so the sorted column's label shifts left of its digits and the others do not. Static change: put the arrow before the label on numeric headers, or reserve its width on every sortable header.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "Alignment; effort low, impact low; ui/app/sets/[setId]/features/features.css:22-23; ui/app/components/FeaturesTable.tsx:43",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "polish-audit",
    "view": "flow-detail",
    "page_state": "loaded",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "steps table header",
    "text": "Subtotal cells are right-aligned but their 'A subtotal' and 'B subtotal' headers stay left, so the header sits over empty space. Static change: give both headers the numeric alignment class.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "Alignment; effort low, impact low; ui/app/sets/[setId]/flows/flows.css:39; ui/app/components/FlowSteps.tsx:177; ui/app/components/FlowSteps.tsx:186; Owner: existing story polish-non-motion (attach, do not open a new story)",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "polish-audit",
    "view": "states-table",
    "page_state": "loaded",
    "size": "desktop",
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "leaf and score columns; also flows-table and viewport-compare (same LeafValue)",
    "text": "Leaf-value and score columns are left-aligned, header and cells; chips of different widths leave place values ragged, so a column cannot be scanned for magnitude. Static change: right-align the leaf, family and complexity cells and their sort headers, with the optional 'whole' tag in a fixed slot.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "Alignment; effort medium, impact medium; ui/app/snapshots/[id]/states/page.tsx:235-236; ui/app/components/LeafCells.tsx:26-34; ui/app/globals.css:313; ui/app/globals.css:323; Brief 4(a) fixes the cell text as Q tag + value + unit; confirm that order right-aligned.; Owner: existing story polish-non-motion (attach, do not open a new story)",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "polish-audit",
    "view": "states-table",
    "page_state": "loaded",
    "size": "phone",
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "table scroll region; also flows-table, viewport-compare, app-overview, features, set, progress, job, flow-detail steps",
    "text": "Tables that scroll sideways have no edge hint: with overlay scrollbars nothing shows more columns exist, or that columns have scrolled under the sticky State column. Static change: a fixed fade on the region's right edge and a static shadow on the sticky row header's right edge (not scroll-driven).",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "Alignment; effort medium, impact medium; ui/app/globals.css:325; ui/app/globals.css:310; ui/app/snapshots/[id]/states/states-table.css:55-61; Owner: existing story mobile-foundation (attach, do not open a new story)",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "polish-audit",
    "view": "viewer-graph",
    "page_state": "loaded",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "details panel, screenshot; the finding really needs page state: the details panel before its screenshot has loaded (not in this view's manifest)",
    "text": "The details-panel screenshot is a lazy <img> with no width, height or aspect-ratio, so the measures list under it jumps when it loads (ui/ reserves image size everywhere). Static change: write the known width and height, or an aspect-ratio and min-height on .shot with the existing surface fill as a static placeholder.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "Alignment; effort low, impact low; src/viewer/viewer.js:359; src/viewer/viewer.css:88",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "polish-audit",
    "view": "viewer-table",
    "page_state": "loaded",
    "size": "phone",
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "table header and first column",
    "text": "With border-collapse the sticky header's bottom rule does not stick, so rows scroll under the header with no separator; the 14-column table has no sticky Screen column and no edge hint. Static change: an inset bottom shadow on the header cells, a sticky first column, a static right-edge fade.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "Alignment; effort low, impact low; src/viewer/viewer.css:64-67",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "polish-audit",
    "view": "flow-detail",
    "page_state": "loaded",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "summary tiles",
    "text": "Engine A and B totals use the body font with proportional figures while the Difference tile beside them uses mono, so one row of tiles has two numeral styles and the totals do not line up. Static change: mono with tabular-nums on the total values.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "Numerals; effort low, impact low; ui/app/sets/[setId]/flows/flows.css:26; ui/app/sets/[setId]/flows/flows.css:83; ui/app/components/OperatorBreakdown.tsx:60; ui/app/components/EngineAB.tsx:43; Owner: existing story polish-non-motion (attach, do not open a new story)",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "polish-audit",
    "view": "states-table",
    "page_state": "loaded",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "leaf cells and caption; also viewport-compare, flows-table, app-graph legend, home and set counts",
    "text": "Numbers are formatted three ways: raw leaf values with no thousands separator and 0 to 2 decimals in one column; App graph counts with en-US grouping; captions and headings with bare plural(). The App graph legend and its counts disagree on one page. Static change: one shared number formatter (en-US grouping, a fixed decimal count per unit) used everywhere.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "Numerals; effort medium, impact medium; ui/lib/score-words.ts:44; ui/lib/format.ts:20; ui/lib/graph-color.ts:94; ui/app/components/AppGraph.tsx:132; ui/app/graph/[id]/page.tsx:76; ui/app/components/GraphFilters.tsx:21; Owner: existing story polish-non-motion (attach, do not open a new story)",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "polish-audit",
    "view": "app-overview",
    "page_state": "loaded",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "stat tiles",
    "text": "Tile values use toFixed(2), so integer counts read '42.00' while the States table reads '42 controls'; the brief keeps two decimals for the 0-1 score. Static change: the shared formatter, integers whole.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "Numerals; effort low, impact medium; ui/app/snapshots/[id]/overview/page.tsx:238; toFixed(2) confirmed by the synthesis step.; Owner: existing story polish-non-motion (attach, do not open a new story)",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "polish-audit",
    "view": "viewer-table",
    "page_state": "loaded",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "numeric columns; also the details-panel measures",
    "text": "fmt calls toLocaleString() with no locale, so separators follow the browser ('1.234,5' in German) while ui/ pins en-US, and it rounds to one decimal only when needed, so a right-aligned column mixes '12' and '12.5' and the decimal points do not line up. Static change: en-US and a fixed fraction-digit count per column.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "Numerals; effort low, impact low; src/viewer/viewer.js:37; src/viewer/viewer.css:68",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  }
]
```
