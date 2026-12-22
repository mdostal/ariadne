# Mobile addendum: Ariadne UI, Gate G1

| | |
|---|---|
| Topic | `ariadne-ui-g1` (this file sits beside `brief.md`; it adds to the brief and replaces none of it) |
| Linked story | `mobile-addendum` (epic `ui-quality-passes`, step 5) |
| Status | **Sign-off pending.** The owner signs after the architect's verdict and the independent design review; `index.yaml` records `sign_off.mobile_addendum: pending`. Nothing here is approved yet. |
| Capture root | `/pantheon/scratch/ariadne/ui-quality/captures/5c08ecadcd00be052c0ec42204166fd298a04c7d/` (the root `capture-route-views` stored) |
| `build_sha` | `5c08ecadcd00be052c0ec42204166fd298a04c7d` |
| `seed_id` | `88105fd51c50c4f3bea731cec38141bd0bb05b082609038afc00e3de7708891d` |
| `simman_sha` · `captured_at` | `59fb947feae171adc1a5ac3e1de08cf6cc09f110` · `2026-12-02T15:41:28.870Z` |
| `mode` · `data` | `look` · `fixture` (the in-repo fixture app, worst-case seed; no customer data) |
| Sizes read | `phone` 390x844 scale 2 touch, `tablet` 768x1024 scale 2 touch, `half-window` 720x900 scale 1 mouse, with `desktop` 1440x900 beside them (C15) |
| Image read | the `full.png` of each capture, `<view>/<page_state>/<size>/light/full.png` (C5) |
| Companion page | `mobile-addendum.html`: the twelve layouts as a low-fidelity page, no scripts |
| Shown to the owner | not yet; the integrate step shows the page and writes the date here |
| Revision | 3 (2026-12-05): answers review round 2 (the Flow detail tiles rebuilt and measured, the phone h1 line height 1.2 and a budget measured at it, the set's name in the View options summary and the Flows tab keeping `curves`, the owner's sign-off points in section 12). 2 (2026-12-05): answers the design review (`.pHive/audits/design-review/2026-12-05T020956/report.md`) and the architect review: the `@supports` guard, re-measured positions, the 320px width, the 768 lines, the proposed chrome limit under the planner's three conditions |

Every position under "Seen on the capture" was read from the named `full.png`. Positions are CSS pixels from the top of the page (the phone and tablet images are at scale 2, so a CSS pixel is two image pixels). **How they were measured (revision 2):** a script read each cited image and listed (a) the runs of rows whose dominant colour changes, which give the edges of panels and bands (the top bar, a raised panel, the page background between them), and (b) tesseract's word boxes grouped into lines, each with its top, bottom, left and right; both were divided by the capture's scale. Where a control has no text of its own (tabs, Fit), a ruler crop of the image was read by eye. The first revision's positions were about 20px too low throughout (the phone top bar ends at y 200, not 220); every position below is the re-measured one, and the design review's six spot checks agree with them. The fresh 18-view root `4a8ab681…` (planner decision 24) holds the same route views from a later build; its stable content hash is the same (`e33b371e…`), and spot checks of the app-graph and states-table phone images show the same layouts. The baseline grade judges that root; this addendum cites the root its story names.

**How this was made.** The Hive design skill (`/hive:design`, plugin-hive 2.16.0) was invoked with topic `ariadne-ui-g1`. Phase 0 resolved inline (no `HIVE_*` environment, no mode override). The skill's step 3 spawns a ui-designer subagent; this builder session may start no subagents, so the builder followed `hive/agents/ui-designer.md` and `hive/references/wireframe-protocol.md` itself. Frame0's CLI is absent, so the format is the protocol's fallback and the G1 format: ASCII here, a low-fidelity HTML page beside it. The protocol's two blocking touchpoints (rendition choice, brief sign-off) are replaced by this story's rule: one rendition, sign-off recorded as pending, owner signs afterwards. The skill's step 5 would overwrite `brief.md` and write `selected.txt`; this story forbids that, so the brief gets five edits marked "proposed" instead and `selected.txt` is not touched.

## 0. How to read the statements

- Every statement has a **named assertion**: `<scope>.<size>.<slug>`. Scope is a view id (`app-graph`, `state-detail`, `states-table`, `flows-table`, `viewport-compare`, `flow-detail`) or `shell` for the cross-cutting rules. Size is `phone` (the phone layout), `tablet` (the tablet layout rules), `half` (the half-window case) or `all`. Names are unique; section 12 lists them all.
- `ui/e2e/mobile/<view>.spec.ts` asserts its view's names in the `phone` and `tablet` projects; `ui/e2e/mobile/shell.spec.ts` asserts the `shell.*` names at `phone`, `tablet` and `half-window`; `visual-qa-mobile` reads each name as "matches" or a finding.
- "Today" means the unfixed UI on the cited capture. Selectors in `code` exist in today's markup unless they say "added by the view story" (or "added by mobile-foundation").
- ASCII legend as `wireframe.txt`: `[ Button ]`, `( )` radio, `[x]` checkbox, `[value v]` select, `<text>` input, `{tag}`, `● ◐ ○` coverage, `[Q4 42]` relative chip, `(0.58)` score pill, `:n/a:` no value, `//////` crawled pixels or canvas. `▸`/`▾` a closed/open disclosure. Sample values are the fixture's.

## 1. Cross-cutting rules

### 1.1 Layout conditions

Written one way here and in every story that follows:

| Condition | Text | Assertion |
|---|---|---|
| Phone layout | phone layout at `(max-width: 720px)`, for any pointer | `shell.all.phone-layout-condition` |
| Tablet layout | tablet layout rules from 721px to 1100px | `shell.all.tablet-layout-condition` |
| Target sizes | target sizes at 720px and under, or with a coarse pointer | `shell.all.target-size-condition` |

The two breakpoints stay where `graph.css:84-90` and `ScreenshotOverlay.css:17` put them (1100px and 720px). Nothing new is keyed on 768.

### 1.2 The pointer rule

Layout keys on width; target size keys on width or `pointer: coarse`. So:

- The phone layout appears at 720px and under whatever the pointer (a 720px mouse window gets it, section 9). `shell.all.layout-keys-on-width`
- The 44px target rule applies at 720px and under, and also at any width with a coarse pointer (a 768 or 1024 touch tablet gets 44px targets in the tablet or desktop layout). Today `globals.css:281-284` and `:377-380` key target size on width only, so the 768 touch capture shows 28px tabs and buttons (`app-graph/loaded/tablet/light/full.png`, the snapshot tabs at y 193-221 and Fit at y 459-487). `shell.tablet.targets-44-coarse`
- Hover styles live inside `@media (hover: hover)`, so a touch screen never keeps a stuck hover. `shell.all.hover-only-with-hover`

### 1.3 House style

Stack and wrap, as Portunus does (`/pantheon/code/portunus/ui/app/globals.css:650-655`). No bottom sheet, no off-canvas menu, no drawer that slides. Nothing animates beyond the progress bar: this addendum specifies no transition and no animation, and every disclosure, dialog and toggle below changes state instantly. Hover, pressed and selected are instant state changes, not animation (proposed brief edit, line 283). `shell.all.no-motion` (the tree-walking motion guard of `hive-wiring-and-guards` holds over every new rule).

### 1.4 The phone shell (top bar)

Seen on the capture: at 390 the top bar is 200px tall, 24% of the screen, before any page content (`app-graph/loaded/phone/light/full.png`, y 0-200): the brand (y 11-36), the two 44px primary tabs on their own row (y 66-110), the "3 jobs running" badge on a third row (text y 138-150) and the loopback tag on a fourth (text y 174-184). At 768 it is two rows, 100px (`app-graph/loaded/tablet/light/full.png`, y 0-100).

```
390 · phone shell
+--------------------------------------+
| PANTHEON                             |
| ARIADNE   [CRAWL SETS][PROGRESS · 3] |   row 1: brand and the two primary tabs, 44px
| loopback only · 127.0.0.1:3312       |   row 2: the tag as plain 0.75rem text
+--------------------------------------+
```

| Statement | Assertion |
|---|---|
| From 360px to 720px wide the top bar is two rows: brand and the two primary tabs on row 1, the loopback tag on row 2. Its height is at most 84px. (Row 1 needs 317px: brand 73, "Crawl sets" 106, "Progress · 3" 122 and two 8px gaps, measured in Chromium 156 with the project's font stack; 360px leaves 336px inside 12px gutters.) | `shell.phone.topbar-two-rows` |
| Below 360px (the 320px `reflow` size and the `narrow` member) row 1 is made to wrap: a `@media (max-width: 359px)` rule gives the primary nav `flex-basis: 100%`, so the brand stays on row 1 and the two primary tabs take a row of their own (without the rule row 1, 317px, would still fit down to 341px, 317 plus the two 12px gutters, and wrap by itself only below that), each half the width and 44px tall; the loopback tag is row 3. The top bar is then at most 128px, and nothing in it scrolls sideways or is cut. | `shell.phone.topbar-narrow` |
| The Progress tab's visible text is "Progress · n" with " running" kept as visually hidden text, so the accessible name stays "Progress · n running". | `shell.phone.progress-tab-short` |
| The running-jobs badge ("n jobs running") is not shown in the phone layout: the Progress tab carries the same count and goes to the same page. It stays at 721px and wider. | `shell.phone.running-badge-folded` |
| Primary tabs are 44px tall with at least 8px between them. | `shell.phone.primary-tabs-44` |

### 1.5 Breadcrumb

Seen on the capture: the breadcrumb wraps to two rows at 390, and on State detail its last item (the 120-character route) never breaks, which makes the whole page 956px wide at 390 and 955px wide at 768 (`state-detail/loaded/phone/light/full.png`, the route's line at y 272-284 running to x 954; `state-detail/loaded/tablet/light/full.png`, y 144-156). At 390 the breadcrumb takes two rows on most views (y 220-258) and three on State detail (y 220-284). Its links are about 20px tall.

```
390 · breadcrumb
| Crawl sets › … › desktop 1440×900 · States |    first link, "…", the parent link; 44px links
```

| Statement | Assertion |
|---|---|
| Every breadcrumb item wraps inside the page width (`overflow-wrap: anywhere`), at every width; no breadcrumb makes the page wider than the viewport. | `shell.all.breadcrumb-wraps` |
| In the phone layout, on a page without set tabs, the breadcrumb shows the first link (Crawl sets), an ellipsis item (`aria-hidden`), and the parent link; the middle items and the current-page item (which repeats the h1) are not shown. At 721px and wider the whole trail shows, as today. | `shell.phone.breadcrumb-first-and-parent` |
| In the phone layout, on a page that shows set tabs (Flows table, Flow detail and the other set pages), every breadcrumb link goes where a tab on screen goes: Crawl sets is the primary tab, the set is the Members tab, Flows is the Flows tab, and on Flow detail the Flows tab carries the same `curves` choice as the breadcrumb's Flows link (7.1, a proposed change for the view stories). The set's name (target · role), which only the set link showed, leads the View options summary there (1.7). There the breadcrumb is visually hidden until focus enters it (the `.sr-only` pattern, removed by `:focus-within`), so it costs no height; the `nav` (Breadcrumb) landmark of brief rule (i) stays in the tree, and Tab reaches its links, which then show in place at 44px. At 721px and wider it shows as today. | `shell.phone.breadcrumb-folded-under-set-tabs` |
| Breadcrumb links are standalone controls: 44px tall at the target-size condition, 8px apart. | `shell.phone.breadcrumb-links-44` |
| A page with one breadcrumb link only (a child of Crawl sets) shows that link alone. | `shell.phone.breadcrumb-single` |

### 1.6 Tabs

Primary tabs, set tabs (Members · Features · Flows · Suggestions · Priorities), snapshot tabs (States · App overview · Graph) and member tabs keep the G1 look (square, mono uppercase, brass 3px underline on `aria-current="page"`).

| Statement | Assertion |
|---|---|
| Tabs wrap; they never scroll sideways and never hide behind a "more" menu. | `shell.phone.tabs-wrap` |
| Tabs are 44px tall and 8px apart at the target-size condition (member tabs use 0.4rem today, `states-table.css:7`; it becomes 0.5rem). | `shell.all.tabs-44-gap-8` |
| Set tabs fit in at most two rows at 390; snapshot tabs in one row. | `shell.phone.section-tabs-rows` |
| Member tabs in the phone layout sit inside "View options" (1.7) as a two-column grid of equal tabs; a label may wrap to two lines inside its 44px tab. | `shell.phone.member-tabs-grid` |
| The active tab is marked by `aria-current="page"` and by the underline and weight, never by colour alone. | `shell.all.tab-current-not-colour` |

### 1.7 The phone context bar: a "View options" disclosure

**Decision: the disclosure, not the CSS-only wrap.** The outline's default was a CSS-only wrap in a fixed order. The captures rule it out: at 390 the States table's context bar alone is 560px tall, 66% of the screen (`states-table/loaded/phone/light/full.png`, y 496-1056: member tabs in four rows at y 511-703, then scope, curves, Group by route, Apply, Columns and the legend at about y 935-1045), and the Flows table's is 370px (`flows-table/loaded/phone/light/full.png`, y 490-860). Wrapped with 44px targets, the same controls still need about 470px, so the content could not start on the first screen (check 11, section 2).

```
390 · context bar, closed (default)
+--------------------------------------+
| ▸ VIEW OPTIONS desktop 1440×900 · Above |   <summary>, 44px, full width: label and
|   the fold · none (uncalibrated) · Custom|   choices in one run, two lines at 390
|                                      |   (set pages start with target · role)
+--------------------------------------+
| relative (within-set quantile, not a |   the legend: outside the disclosure,
| score) [Q1][Q2][Q3][Q4][Q5]          |   always visible, as rule (a) requires
| Q1 lowest fifth … Q5 highest fifth · |
| desktop class · Above the fold       |
| :no value: n/a, failed or not meas.  |
+--------------------------------------+

390 · context bar, open
| ▾ View options                       |
|   desktop 1440×900 · …               |
| worstcase · signed-out · desktop …   |   the page's identity line, first in the body
| [DESKTOP 1440×900][HALF-WINDOW 720×9]|   member tabs, two columns (1.6)
| [TABLET 768×1024 ][MOBILE 390×844  ] |
| [NARROW 320×640  ]                   |
| Scope (•) Above the fold ( ) Whole p.|
| Curves [none (uncalibrated)       v] |
| [x] Group by route                   |
| [ APPLY ]          [ COLUMNS · CUSTOM ]|
```

Markup, in the three page files that hold the bar today (`states/page.tsx:462`, `flows/page.tsx:526`, `compare/page.tsx:302`) and in App graph's control bar, adopted by the four view stories:

```html
<section class="context-bar panel" aria-label="View options and legend">
  <details class="view-options">
    <summary><span class="view-options-label">View options</span>
             <span class="view-options-summary">desktop 1440×900 · Above the fold · …</span></summary>
    <div class="view-options-body"> identity line · member tabs · form · Columns </div>
  </details>
  <div class="scale-legend"> … ScoreScale, unchanged … </div>
</section>
```

`mobile-foundation` builds `.view-options`, `.view-options-label`, `.view-options-summary` and `.view-options-body` as shared classes in `globals.css`. The desktop layout (721px and wider) is CSS only and **guarded by `@supports`**, so a browser that cannot show a closed `<details>` body never loses the controls:

```css
@media (min-width: 721px) {
  @supports selector(::details-content) {
    .view-options { display: contents; }                /* the body's controls become items of the bar */
    .view-options > summary { display: none; }
    .view-options::details-content { content-visibility: visible; display: contents; }
    .view-options-body { display: contents; }           /* without it the body is one block item holding the controls */
  }
}
```

- Where `::details-content` is supported (Chromium 156.0.8078.4, the pinned Playwright browser: `CSS.supports("selector(::details-content)")` is true, checked by the design review and again for this revision), a closed disclosure at 721px and wider shows its controls inline, in the bar's own layout, in the tab order and in the accessibility tree, exactly as today's bar. The identity line is the body's first row there.
- Where it is not supported, nothing in the guarded block applies: the summary stays visible at every width and the disclosure works as it does on the phone (closed on load, every control one press away). No client script and no `<details open>` fallback is needed; the first revision's client-effect fallback is withdrawn.
- At 721px and wider the controls sit inside the `<details>` element's unnamed `group` role in the accessibility tree (its summary hidden). This is accepted: it adds one grouping level and hides nothing; removing it would need script.

| Statement | Assertion |
|---|---|
| In the phone layout the view's member tabs, scope, curves, view toggles, Apply and Columns sit inside one `<details class="view-options">`, closed when the page loads. | `shell.phone.view-options-closed` |
| Its `<summary>` is at least 44px tall, full width, reads "View options" and then the current choices (member, scope, curves, column preset) as one run of mono 0.75rem text, line-height 1.4, padding 0.25rem 0.6rem, so it stays 44px for two lines (each further line adds 17px). On a page where the breadcrumb folds under the set tabs (Flows table, Flow detail, 1.5) the choices start with the set's name, target · role ("worstcase · signed-out · desktop 1440×900 · …"), so the closed page still says which set it belongs to. Measured at 390 on the fixture: two lines, 44px, on every view (2.3). | `shell.phone.view-options-summary` |
| The legend (`ScoreScale`) is outside the disclosure and visible with the disclosure closed, directly under it, as brief rule (a) requires. | `shell.phone.legend-outside-visible` |
| The page's identity line (set · role · member · snapshot id · scores status, today a `p.muted` above the bar) moves into the disclosure body as its first row, at every width. At 721px and wider it shows as the first row of the bar's panel. This is a listed desktop difference. | `shell.all.identity-line-in-bar` |
| At 721px and wider, in a browser that supports `::details-content`, the disclosure is not visible as one: no summary row, every control shows inline as today, takes Tab focus and is in the accessibility tree. | `shell.tablet.view-options-inline` |
| Every rule that hides the summary or shows the closed body sits inside `@supports selector(::details-content)` (a CSSOM walk of the built stylesheet finds no such rule outside it), so without support the summary stays visible at every width and opening it reaches every control. | `shell.all.view-options-supports-guard` |
| Opening or closing it changes no URL, starts no network request and moves no focus (focus stays on the summary); values change only on Apply or a tab link, as today. | `shell.phone.view-options-no-request` |

The summary text is plain text built from the same values as the hidden form, so it reads correctly with no script.

### 1.8 Table to card

In the phone layout the data tables of the six views become lists of cards **from one DOM**: the same `<table>` is restyled, never rendered twice (the states byte budget forbids two copies). `mobile-foundation` builds the shared classes in `globals.css`; `mobile-states-table`, `mobile-flows-table` and `mobile-flow-detail` use them and add no card rule of their own; `mobile-viewport-compare` uses the label class only.

| Class (added by mobile-foundation) | Applies to | Phone layout | 721px and wider |
|---|---|---|---|
| `.card-table` | the `<table>` | `display: block`; the header row is `display: none` (out of the tree: its sort buttons are replaced by `.sort-select`), the caption kept | a table, unchanged |
| `.card-table tbody tr` | each data row | a card: `--paper-raised`, 1px `--hair` border, 0.6rem 0.8rem padding, 0.5rem between cards, a grid of label and value | a row |
| `.card-label` (a `<span>` inside each value cell) | every value cell | shown before the value: the column's name in mono 0.75rem uppercase `--steel-text`, with its unit and `relative`/`score` tag | `display: none` |
| `.card-head` | the identity cell (route or name) | the card's first line, full width | a cell |
| `.card-prominent` | the one value a card leads with | full width, value at 1rem | a cell |
| `.card-rest` | the other value cells | hidden until the card's disclosure is open | cells |
| `.card-more` (a `<td>` holding `<details><summary>n more values</summary></details>`) | one per row | shown, 44px summary; `tr:has(> .card-more details[open]) > .card-rest` shows the rest as label/value rows | `display: none` |
| `.card-band` | group rows (Group by route, Group by kind, flow segments) | a full-width band above its cards, `--verdigris-soft` | a group row, unchanged |
| `.sort-select` (a GET form: `<label>Sort by <select name="sort">` plus a Sort button) | above the cards, after the legend | one row, select 44px tall with 16px text, button 44px | `display: none` (the headers sort) |

| Statement | Assertion |
|---|---|
| A view that becomes cards renders its table once; the phone layout restyles it. | `shell.phone.one-dom-cards` |
| Every value on a card carries its column name in a `.card-label`, and that label is the only source of the name at 720px and under: the header row is out of the tree there, so no cell is named by a header as well. In the phone accessibility tree each value cell's text begins with its column name, exactly once, followed by the value's own text (for the States table: "Controls · count · relative", then the chip's text). Whether Chromium keeps table roles under `display: block` does not change this reading. | `shell.phone.card-values-labelled` |
| Cards are separated by at least 8px, have no sideways scroll, and wrap long routes anywhere. | `shell.phone.cards-no-overflow` |
| The "n more values" disclosure is a native `<details>`; opening it shows the rest of that card only and starts no request. | `shell.phone.card-more-native` |
| Sort in the phone layout is the `.sort-select` form; choosing writes the `sort` parameter and the page parameter resets to 1. | `shell.phone.sort-select` |
| Relative chips and score pills keep their shapes, tags and palettes on cards (rule (a)). | `shell.phone.card-palettes-kept` |

### 1.9 One scroll owner

In the phone layout the page is the only vertical scroll owner. The inner regions in use today go: the App graph list (`max-height: 62vh`, `graph.css:104`), the State detail screenshot (`80vh`, `ScreenshotOverlay.css:82-84`) and items list (`60vh`, `:175`), and the Flow detail step thumbnail (`.ov-thumb .shot-scroll`, `flows.css:46`). The six views also lose their sideways table regions in the phone layout, because their tables become cards.

| Statement | Assertion |
|---|---|
| In the phone layout no element of the six views scrolls vertically except the document. | `shell.phone.one-scroll-owner` |
| The one exception is the State detail viewer while it is open: a modal dialog, the page behind it inert; it is its own scroll owner until closed. | `shell.phone.viewer-own-scroll` |
| A sideways scroll region in the phone layout exists only in views outside the six (facts tables and the like), always labelled and focusable, with the edge hint of 1.10. | `shell.phone.sideways-regions-labelled` |

### 1.10 Static edge hint on tables that scroll sideways

Seen on the capture: at 768 the States table, Flows table, Viewport compare and Flow detail steps are cut at the region's right edge with nothing to say more columns exist (`states-table/loaded/tablet/light/full.png`, the Levels column cut at about x 748; `flows-table/loaded/tablet/light/full.png`, one member group of five visible).

The look: on the side where columns are hidden, a 12px band shading from `--hair` to transparent sits over the region's edge. It is drawn with two background layers on the scroll region (`background-attachment: local, scroll`), so it shows only while columns are hidden on that side and disappears at the end of the scroll; it is static (no transition). The region keeps its label and `tabindex="0"`. `mobile-foundation` adds it to `.table-scroll` and to the view regions (`.states-scroll`, `.compare-scroll`, the flows and steps regions).

| Statement | Assertion |
|---|---|
| A table region wider than its box shows the edge band on each side that hides columns, and none on a side with nothing hidden. | `shell.all.edge-hint-shown` |
| The band is a background, not an element: it takes no pointer events and no focus, and it does not move. | `shell.all.edge-hint-static` |

### 1.11 Pressed, hover and selected

Portunus defines hover rules and no `:active` rule, so the pressed state is defined here. All three are instant.

| State | Applies to | Look | Assertion |
|---|---|---|---|
| Pressed (`:active`, while the pointer or key is down) | `.btn`, `.tab`, `.sort-btn`, cards' links, the List / Map switch, the viewer's buttons, `summary` of the disclosures | background `--verdigris-soft`, border colour `--ink`; text colour unchanged (brass text on verdigris-soft 5.10:1 light, 5.74:1 dark; ink 12.5:1 and 12.0:1) | `shell.all.pressed-state` |
| Pressed solid (`:active` on `.btn-solid` or a toggle with `aria-pressed="true"`) | solid buttons | background `--ink`, text `--paper-raised` | `shell.all.pressed-solid` |
| Toggled on (`aria-pressed="true"`) | "Explore map", column presets | today's `.btn[aria-pressed="true"]` (`states-table.css:38`): solid `--btn-solid-bg`, white text (6.51:1; dark 7.08:1), plus a check icon before the label, so the state is not colour alone | `shell.all.toggled-not-colour` |
| Selected (`aria-current="true"`) | list rows, items rows | `--verdigris-soft` and a 3px `--brass` left border, as `.graph-item[aria-current]` today | `shell.all.selected-state` |
| Hover | table rows, cards, list rows; bordered controls (`.btn`, `.tab`, `.sort-btn`, `summary` of the disclosures) | rows, cards and list rows: background `--verdigris-soft` (Portunus `.console-table-row:hover`, `globals.css:235`); bordered controls: border colour `--verdigris` (Portunus `.scope-card:hover`, `:437`); text colour unchanged. All inside `@media (hover: hover)`, so at `half-window` a hovered row's computed background is `--verdigris-soft` and at `phone` (touch) it is unchanged | `shell.all.hover-portunus` |

### 1.12 Page-state notices

The partial, stale, not-measured and curves-failed notices of rule (g) qualify the data, so they sit directly above it and count as the start of the primary content (check 11). `.notice` alone is page-wide (ProgressLive's "not responding" notice uses it too), so each view story adds `data-page-state` (`partial`, `stale`, `not-measured`, `curves-failed`) to the rule (g) notices it renders, and the `primary` lists name `.notice[data-page-state]` only. In the phone layout these notices keep their place and wrap; nothing about them collapses. `shell.phone.notice-before-primary`

### 1.13 Touch type

Form controls (select, text input, search) use 16px text where the pointer is coarse or at 720px and under, so no browser zooms on focus (`control_text_min_px_touch`). No computed text is under 0.75rem anywhere (`text_min_rem`); the 0.7rem sizes at `flows.css:14` and `metric-tree.css:53` become 0.75rem in their view stories. `shell.all.touch-type`

### 1.14 The narrowest width: 320px

The phone layout covers every width from 320px to 720px: C15's `reflow` size (320x844, touch, where check 1 runs) and the fixture's `narrow` member (320x640) are inside it. The layouts below are drawn and budgeted at 390; at 320 the content box is 296px (12px gutters). What changes at 320:

| Statement | Assertion |
|---|---|
| None of the six views scrolls sideways at 320x844 (`document.documentElement.scrollWidth - clientWidth` at most 1px, check 1 at `reflow`). | `shell.phone.reflow-no-sideways` |
| The top bar takes three rows below 360px (1.4); every other shell statement holds at 320 as written. | `shell.phone.reflow-shell` |
| At 320 the member-tab grid keeps two columns (about 144px each), the labels wrapping to two lines inside 44px tabs; cards keep one column; the Flow detail crop stays 16:9 at the card's width (about 272px). | `shell.phone.reflow-grids` |
| Viewport compare keeps up to three members at 320, each column about 95px; "Pick 1 of n" and "no same-route state in <viewport>" wrap inside their column (the chooser button grows past 44px rather than cut its text). | `viewport-compare.phone.reflow-columns` |

The chrome budget (2.3) is checked at `phone` (390x844) only, as check 11's `check_sizes` says; at 320 a title takes about one line more than at 390.

### 1.15 The page title's line height

Today's h1 (1.25rem, the display face, uppercase, `globals.css:167-173`) has no line height of its own and inherits `line-height: 1.5` from `body` (`globals.css:120`): 30px a line. In the phone layout it is set to 1.2, 24px a line, which the chrome budget of 2.3 is measured at. The display face is set in capitals, so its lines carry no descenders; at 1.2 the space between the foot of one line's capitals and the top of the next line's is 10px (the fallback face's capitals measure 14px at 20px, in the same browser; at 1.5 it is 16px). State detail's h1 keeps its own 1.25 at 1rem (4.1). This is a stated phone difference; at 721px and wider the h1 keeps today's 1.5.

| Statement | Assertion |
|---|---|
| In the phone layout every page h1 in the display face has `line-height: 1.2` (24px a line at 1.25rem), set once in `globals.css` by `mobile-foundation`; State detail's compact h1 keeps 1.25 (4.1). At 721px and wider the h1 is unchanged (1.5). | `shell.phone.h1-line-height` |

## 2. Check values, exceptions and primary selectors

### 2.1 Values under their C9 key names

`mobile-foundation` writes these into `scenarios/ui-quality/thresholds.yaml` with `source: mobile-addendum`. Every value but one is the design-discussion value unchanged; the one change, `chrome_max_fraction_phone`, is a proposal under the conditions of 2.3.

| C9 key | Value | Was (design discussion) | Why |
|---|---|---|---|
| `target_min_px` | 44 | 44 | WCAG 2.5.5 size; brief line 281 |
| `target_gap_px` | 8 | 8 | spacing between neighbouring targets |
| `text_min_rem` | 0.75 | 0.75 | the G1 type floor (brief 3.2) |
| `control_text_min_px_touch` | 16 | 16 | no zoom on focus (1.13) |
| `sticky_max_fraction` | `{ phone: 0, tablet: 0.34 }` | same | no sticky column on a phone; at most a third of 768 on a tablet |
| `scroll_owners_max_phone` | 1 | 1 | 1.9 |
| `chrome_max_fraction_phone` | **proposed 0.45** (0.40 stands until `mobile-foundation` applies it, 2.3) | 0.40 | 2.3: State detail's measured header and two-line flow names on Flow detail put the primary content between 40% and 45% of the first screen; 0.45 keeps it in the top half |
| `map_max_fraction_phone` | 0.60 | 0.60 | the Map pane's canvas height, 3.2 |

`lazy_distance_px` (3000) is measured, not designed, and stays as `clean-checks-gesture-lazy` set it. `exception_rules` stay `inline-link` (24px, global) and `equivalent` (measure the mirror, per view).

### 2.2 Exception lists per check

| Check | Global (C9 `exception_rules`, or built into the check where said) | Per view (C1, written by the view story) |
|---|---|---|
| 2 (target size) | `inline-link`: an anchor with `display: inline` whose parent block holds other text takes 24px | `app-graph`: `{ check: 2, selector: ".graph-canvas", rule: equivalent, mirror: ".graph-items .graph-item" }` (unchanged). `state-detail`: `{ check: 2, selector: ".ov-box", rule: equivalent, mirror: ".items-list .item-ref" }` (the mirror moves from `.items-scroll` because the phone layout drops that region's scroll; `.items-list` exists, `ScreenshotOverlay.tsx:331`) and `{ check: 2, selector: ".viewer-dialog .ov-box", rule: equivalent, mirror: ".viewer-dialog .viewer-step" }` (both added by the view story). `states-table`, `flows-table`, `viewport-compare`, `flow-detail`: none. Flow detail's thumbnail boxes stop being buttons (7.1), so the 46x7px `.ov-box` defect of decision 25 is fixed, not excepted. |
| 4 (sticky column) | none | none. Phone: no sticky column in any of the six. Tablet: the States table's State column and the Flows table's name column stay sticky at most 34% of the width; Viewport compare and Flow detail have none. Sticky header rows are not columns. |
| 5 (a swipe moves the page) | none | none. The two things that may take a swipe do so only after an explicit act and the check runs with both off: App graph with "Explore map" on (3.2), and the State detail viewer while open (4.1). |
| 9 (no overlap) | none in C9. Built into the check, not C9 entries (C9's `exception_rules` holds only `inline-link` and `equivalent`): `geometry.spec.ts` exempts `.ov-box` (nested controls) and sticky headers, measuring at scroll position 0 (`CHECK9_EXEMPT`). This addendum adds nothing to either. Since integration-fixes-2 the check also passes a control under fixed chrome that the page can scroll to sit wholly on screen above it (the bottom bar, whose height the body reserves). | none |
| 10 (clipped text) | none on touch; at `half-window` a `title` attribute counts as a way to read clipped text | none |
| 11 (chrome above primary) | none | none; each view's `primary` (2.3) meets the proposed 0.45 on the fixture and with a two-line title, and each view states the title length at which it would fail |

### 2.3 Primary selectors, the chrome limit and the budget

**The principle.** Check 11 takes the top of the topmost rendered element matching `primary` (a selector list is allowed: `geometry.spec.ts` sorts the matches by top). Primary content starts at the first element that is about the data: its rule (g) page-state notice, or its key (the legend) where the view shows a palette, or the data itself. Navigation (breadcrumb, tabs, the List / Map switch), titles and options (View options, the member chooser, the sort form) are chrome.

**The proposal: `chrome_max_fraction_phone` 0.40 → 0.45.** Under the planner's ruling the addendum proposes the value; it does not apply it. Three conditions are part of the proposal:

1. **One change, then 0.45; until then 0.40.** `mobile-foundation` writes `chrome_max_fraction_phone: 0.45` with `source: mobile-addendum` into `scenarios/ui-quality/thresholds.yaml`, updates the threshold test that pins 0.4 (`test/ui-quality-thresholds.test.ts:49`), and re-records the check-11 known-failure files (`ui/e2e/known-failures/geometry/*.check-11.json`) against 0.45, all in one change. Until that change lands, 0.40 stands everywhere: C9, the thresholds file, the test and the known-failure files. Check 11 runs on all 15 route views, so the change is judged on all of them.
2. **The widened `primary` selectors loosen check 11 too, so they are listed together here and checked by a second assertion.** Each of the four views with data tables or cards gets a `<view>.phone.first-data-on-first-screen` assertion (5.1, 6.1, 7.1, 8.1): at 390x844 on the fixture's `loaded` state, the top of the first data card or row is less than 844px from the page top.
3. **The limit does not rest on the fixture's margin.** The budget below is given for the fixture and for a realistic two-line title, and names, per view, the title length at which the view would fail. Flow detail recovers 58px against the first revision (the breadcrumb folds under the set tabs, 1.5), so a two-line flow name passes.

**Widened `primary` selectors (condition 2).** `.notice[data-page-state]` is added by the view stories (1.12); every other selector exists in today's markup.

| View | `primary` today (C1) | Proposed `primary` | What it loosens |
|---|---|---|---|
| `app-graph` | `.graph-columns` | `.notice[data-page-state], .graph-columns` | a page-state notice counts (partial, stale and not-measured states only). The List / Map switch is navigation and sits above `.graph-columns`, so it counts as chrome. |
| `state-detail` | `.state-detail` | `.state-detail` (unchanged) | nothing |
| `states-table` | `.states-table` | `.notice[data-page-state], .context-bar .scale-legend, .states-table` | the legend and a page-state notice count; the first-data assertion of 5.1 keeps the first card on the first screen |
| `flows-table` | `.flows-table` | `.notice[data-page-state], .context-bar .scale-legend, .flows-table` | the same; the first-data assertion of 6.1 |
| `viewport-compare` | `.compare-table` | `.notice[data-page-state], .compare-legend, .compare-table` | the legend (moved above the table, 8.1) and a notice count; the first-data assertion of 8.1 |
| `flow-detail` | `.flow-steps` | `.notice[data-page-state], .flow-not-found, .flow-tiles, .flow-steps` | the flow's fact tiles (its totals) and the not-found panel count; the first-data assertion of 7.1 keeps the first step card on the first screen |

**The budget at 390x844 (revision 3: measured, not computed).** Every number below was measured in Chromium 156.0.8078.4 at 390x844 on a scratch page that builds each view's designed phone chrome from this addendum's statements and lays out the fixture's real text in the project's font stack: the top bar at its 84px bound (1.4), 12px page padding, 8px between regions, 44px breadcrumb links, tab rows, buttons and List / Map switch, the View options summary (1.7, its two lines of choices still 44px; on the Flows table and Flow detail it starts with target · role), set tabs in two 44px rows, and the h1 at the phone line height of 1.15: 1.2, 24px a line (State detail keeps its own 1.25 at 1rem, 4.1). Titles, routes, helper text and Flow detail's status line are laid out by the browser, and the primary start is read with `getBoundingClientRect`. This host lacks Futura, Century Gothic and Avenir Next, so the display face falls back to Noto Sans, which is wider; real titles wrap no later. **Until `mobile-foundation` lands the 1.2 line height, every budget is 6px a line of h1 worse** (today's h1 inherits 1.5, 30px a line); the column "30px lines" is that figure, measured the same way. 0.45 x 844 = 379.8px; 0.40 x 844 = 337.6px.

| View (page state) | Today: current `primary` top, measured on the capture | Designed chrome, top to bottom, as measured | Primary starts, fixture (24px lines) | 30px lines (today's h1) | Two-line title (24px lines) | Fails 0.45 when | Fails 0.40 (stands today) |
|---|---|---|---|---|---|---|---|
| states-table (loaded) | `.states-table` at y 1111, 132% (`states-table/loaded/phone`) | 96 shell, 44 + 8 breadcrumb, 44 + 8 title row (the 44px Re-measure sets its height), 44 + 8 snapshot tabs, 44 + 8 View options | 304, 36.0% | 304 (the button, not the h1, sets the row) | title is fixed ("States · 14") | never on title length (75px spare) | no (33px spare) |
| flows-table (loaded) | `.flows-table` at y 914, 108% (`flows-table/loaded/phone`) | 96 shell, 0 breadcrumb (folded), 24 + 8 h1, 96 + 8 set tabs, 44 + 8 View options | 284, 33.6% | 290, 34.4% | title is fixed ("Flows · 4") | never on title length | no |
| viewport-compare (loaded, `/reports`) | `.compare-table` at y 642, 76% (`viewport-compare/loaded/phone`) | 96 shell, 44 + 8 breadcrumb, 40 + 8 h1 ("Same route" 24, the route on its own mono line 16, 8.1), 45 + 8 helper text (two lines), 44 + 8 View options | 301, 35.7% | 307, 36.4% | the fixture's 120-character route, three mono lines: 333, 39.5% (339, 40.2% at 30px lines) | the route reaches seven mono lines, about 240 characters (249 characters: 381) | at 24px lines from five route lines, about 140 characters (149: 349); at 30px lines the fixture's own 120-character route (339) |
| app-graph (partial) | `.graph-columns` at y 1080, 128% (`app-graph/partial/phone`; the notice above it, y 481-587, is not primary today) | 96 shell, 44 + 8 breadcrumb, 24 + 8 title row, 44 + 8 snapshot tabs; the notice is primary | 232, 27.5% | 238, 28.2% | title is fixed | never | no |
| app-graph (loaded) | `.graph-columns` at y 967, 115% (`app-graph/loaded/phone`) | as partial, then 44 + 8 View options, 44 + 8 List / Map switch | 336, 39.8% | **342, 40.5%** | title is fixed | never on title length (43px spare) | **at 30px lines only (342)**; at 24px lines it passes by 1.6px |
| state-detail (loaded, the fixture's 147-character title and 120-character route) | `.state-detail` at y 680, 81% (`state-detail/loaded/phone`) | 96 shell, 44 + 8 breadcrumb, 132 + 8 h1 (title in mixed case 4 lines of 20 = 80, 4 gap, route 3 mono lines of 16 = 48), 19 + 8 coverage and id row, 44 + 8 Compare viewports | **367, 43.5%** | 367 (its own 1.25, unchanged) | 327, 38.7% (same route) | the title reaches five lines, beyond about 165 characters (387; 160 characters is four lines, 170 five) | **on the fixture (367)**, and from three title lines, about 89 characters, with the three-line route (347); a two-line title passes |
| flow-detail (loaded, "Create a report") | `.flow-steps` at y 1441, 171% (`flow-detail/loaded/phone`) | 96 shell, 0 breadcrumb (folded), 55 + 8 title row (h1 24, then the badge and id wrapping to a 23px line, 8 between), 96 + 8 set tabs, 44 + 8 View options | 315, 37.3% | 321, 38.0% | "Open the quarterly revenue breakdown" (fixture, 36 characters): **339, 40.1%** (351, 41.5% at 30px lines) | at 24px lines the name reaches four lines, about 84 characters (387, 45.8%); at 30px lines three lines, about 57 characters (381) | **any two-line name**, about 30 characters or more (339; 351 at 30px lines); a one-line name passes |

Under the 0.40 that stands today (337.6px), with the 1.2 line height: State detail on the fixture (367, by 30px) and a two-line Flow detail (339, by 1px) fail, and App graph passes by 1.6px. With today's 30px lines App graph (342) and Viewport compare with the fixture's long route (339) fail too. Under the proposed 0.45 every view passes on the fixture. The 44px breadcrumb links and tab rows are fixed costs the 0.40 figure predates, and State detail's header is the fixture's deliberate worst case. `visual-qa-mobile` reports any view within 24px of the limit in force.

**The first data card on the first screen (condition 2).** On the fixture at 390x844, measured on the same page, with today's measured legend heights as fixed blocks:

| View | Primary starts | Then | First data card or row starts (30px lines) | Stated in |
|---|---|---|---|---|
| states-table | 304 | legend 110 (measured at 390, y 935-1045) + 8, sort form 44 + 8, caption 20 + 8 | 502 (502: the h1 does not set the title row) | 5.1 |
| flows-table | 284 (290) | legend 125 (text y 727-842) + 8, sort form 44 + 8, caption 20 + 8 | 497 (503) | 6.1 |
| viewport-compare | 301 (333 with the long route) | legend 233 (measured, y 1891-2124) + 8, member chooser 44 + 8, sticky header row 32 + 8 | 634, 666 with the long route (640, 672) | 8.1 |
| flow-detail | 315 (339 two-line) | tiles 299 + 8 (measured, 7.1), Steps heading 24 + 8, thumbnail legend 40 + 8, caption 20 + 8 | 730, 754 with the two-line name (736, 766) | 7.1 |

## 3. App graph (`/graph/[id]`)

Captures read: `app-graph/{loaded,partial,stale,not-measured,empty,error}/phone/light/full.png`, the same six at `tablet`, `app-graph/loaded/half-window/light/full.png` and `app-graph/loaded/desktop/light/full.png`.

**Seen on the capture (390, loaded).** Page 390x2835. Top bar y 0-200; breadcrumb two rows (text y 220-258); h1 "APP GRAPH 14 states, 13 edges" y 283-298; snapshot tabs y 322-364; identity line two rows (text y 396-427); the control panel y 482-953 (Colour by, Scope, Curves, Filters, Route prefix, Band, "showing 14 of 14", Show inferred edges, Neighbourhood, Fit, "Laid out 14 states in 0.4 s."), with the Colour by and Route prefix selects running past the panel's right edge (x 370) to about x 379, inside the screen; the state list y 967-1655 with its own 62vh scroll; the canvas y 1670-2275, the graph drawn small at its top; "Selected state" and the legends y 2290-2804. The list starts 967px down: the first screen is chrome only.

**Seen on the capture (768, loaded).** Page 768x1808. Top bar two rows y 0-100; control panel y 299-528; the list (about 300px wide, own scroll) and the canvas side by side y 543-1356; Selected state and legends full width below, y 1357-1776. The snapshot tabs (y 193-221) and Fit (y 459-487) are 28px tall although the pointer is coarse.

### 3.1 Phone layout (390)

**Drawn against:** `app-graph/loaded/phone/light/full.png` (view `app-graph`, page state `loaded`, size `phone` 390x844); its other page states against the phone captures named in the page-state table below.

```
390 · App graph · pane=list (default)
+--------------------------------------+
| ARIADNE   [CRAWL SETS][PROGRESS · 3] |
| loopback only · 127.0.0.1:3312       |
+--------------------------------------+
| Crawl sets › … › worstcase · signed-out
| APP GRAPH  14 states, 13 edges       |
| [STATES][APP OVERVIEW][GRAPH]        |
| ▸ View options                       |
|   Colour by: none · Above the fold · |
|   showing 14 of 14                   |
| [      LIST      ][      MAP       ] |   .graph-pane-switch: navigation, so chrome
| STATES (14)                          |
| Search by route or title             |
| <                                  > |   16px text
| /                                    |
| Home {start} ● complete              |   rows 44px+, no inner scroll
| /reports                             |
| Reports ● complete                   |
|  +- selected state ----------------+ |   details inline under the selected row
|  | /reports · Reports              | |
|  | discovery depth 1 · ● complete  | |
|  | [ OPEN STATE ]                  | |
|  +---------------------------------+ |
| /reports/new                         |
| …  (first 50 matches)                |
| [ SHOW 50 MORE · 23 LEFT ]           |   only when more than 50 match
| LEGEND                               |
| ○ neutral fill … ◇ start …           |
+--------------------------------------+

390 · App graph · pane=map
| [      LIST      ][ ✓ MAP          ] |
| [EXPLORE MAP] [FIT] [ + ] [ − ]      |   44px each; Explore only with a coarse pointer
| +----------------------------------+ |
| |//////////////////////////////////| |   canvas: height ≤ 60% of the screen (506px)
| |///////// graph ////////////////// | |   pan and zoom off until Explore map
| +----------------------------------+ |
| Pan and zoom are off. Press Explore map to move the map.  (status text)
|  +- selected state (tapped node) --+ |
| LEGEND …                             |
```

Region order: shell · breadcrumb · title · snapshot tabs · page-state notice (when present) · View options (closed) · List / Map switch · the chosen pane (list, or map toolbar and canvas) · details for a selected state (inline) · legends.

What collapses: the control panel goes into View options (summary: colour by, scope, "showing k of n"); Fit moves from the control bar into the map toolbar; the list loses its 62vh scroll; the three columns become one pane at a time.

| Statement | Assertion |
|---|---|
| The URL parameter is `pane`, values `list` and `map`. Absent or any other value means `list`. It is read in the phone layout only; at 721px and wider the list and canvas both show and `pane` changes nothing. | `app-graph.phone.pane-param` |
| List is the default: with no `pane`, the list shows and the canvas pane is not displayed. | `app-graph.phone.list-default` |
| The switch is a `nav.graph-pane-switch` (`aria-label="Graph pane"`) of two links, "List" and "Map", each 44px tall and half the width; the current one has `aria-current="page"`, the tab underline and a check icon. The links keep every other parameter. | `app-graph.phone.pane-switch` |
| The list has no inner scroll in the phone layout. It shows the first 50 matches of the current search and filters, in today's order, then a button "Show 50 more · n left" (or "Show n more" when fewer than 50 are left) that appends the next 50 in place, keeping focus on the first new row. The count of matches stays in the summary ("showing k of n"). | `app-graph.phone.list-bounded-50` |
| Search filters across all states, not only the rows shown; arrow keys still move through the shown rows and Enter selects (`AppGraph.tsx:616-628`). | `app-graph.phone.list-keyboard` |
| Selecting a row opens its details inline, directly under that row, in the list (`aria-current="true"` on the row, the details as the next list item, with "Open state" as a 44px button). Escape closes them and returns focus to the row. One state's details show at a time. | `app-graph.phone.details-inline` |
| In Map mode, details of a tapped node appear directly under the map. | `app-graph.phone.details-under-map` |
| In Map mode the canvas height is at most `map_max_fraction_phone` (0.60) of the screen height. | `app-graph.phone.map-capped` |
| With a coarse pointer, pan and zoom are off until "Explore map" is pressed: a swipe that starts on the canvas moves the page (check 5). | `app-graph.phone.explore-gates-gestures` |
| "Explore map" is a toggle button (`aria-pressed`). Pressed, it shows the toggled-on look of 1.11 (solid, white text, check icon) and its label stays "Explore map"; the status line under the map changes to "Pan and zoom are on. Press Explore map or Escape to stop." through a polite live region. | `app-graph.phone.explore-pressed-state` |
| Explore mode ends on: pressing "Explore map" again; Escape while focus is in the map pane; switching to List; leaving the page. Nothing else ends it (no timeout, no scroll). It is not in the URL, so a reload starts with it off. | `app-graph.phone.explore-ends` |
| Fit, zoom in and zoom out are 44px buttons in the map toolbar. | `app-graph.phone.map-buttons-44` |
| The canvas is laid out when the Map pane is first shown, not while it is hidden. | `app-graph.phone.layout-on-show` |

Exceptions: check 2, `.graph-canvas` with mirror `.graph-items .graph-item` (2.2). Primary: `.notice[data-page-state], .graph-columns` (2.3); the switch sits above `.graph-columns` and is chrome.

Page states (rule (g)), phone:

| State | On the capture today | Phone layout | Assertion |
|---|---|---|---|
| Loaded | as above | as drawn | `app-graph.phone.state-loaded` |
| Empty | "This snapshot has no states." in a panel after the identity line (`app-graph/empty/phone/light/full.png`, panel y 480-558) | no View options, no switch: the sentence directly under the snapshot tabs | `app-graph.phone.state-empty` |
| Error | "Could not read this snapshot" h1, cause, Retry and Back to Crawl sets (`app-graph/error/phone/light/full.png`, h1 y 258-272, panel y 326-464) | unchanged; Retry and Back are 44px, side by side when they fit | `app-graph.phone.state-error` |
| Partial | the partial notice above the control panel (`app-graph/partial/phone/light/full.png`, y 481-587) | the notice under the snapshot tabs, then View options; the notice is the primary start | `app-graph.phone.state-partial` |
| Stale | "Re-measure needed: graph changed" badge under the h1 (`app-graph/stale/phone/light/full.png`, y 319-341) and the disabled colour note | badge stays under the h1; the note stays inside View options | `app-graph.phone.state-stale` |
| Not measured | Colour by disabled with "Not measured yet. Run ariadne measure …" (`app-graph/not-measured/phone/light/full.png`, text y 611-641) | the note inside View options; the summary reads "Colour by: not measured" | `app-graph.phone.state-not-measured` |
| Laying out | "Laying out n states…" status (brief 18a) | the list is usable at once; the status line sits in the Map pane | `app-graph.phone.state-laying-out` |
| No match | "No states match these filters." with Clear filters | in the List pane in place of rows; Clear filters 44px | `app-graph.phone.state-no-match` |

### 3.2 Tablet layout (768)

**Drawn against:** `app-graph/loaded/tablet/light/full.png` (view `app-graph`, page state `loaded`, size `tablet` 768x1024).

```
768 · App graph
+-------------------------------------------------------------------+
| ARIADNE  [CRAWL SETS][PROGRESS · 3 RUNNING]   (▶ 3 jobs running) {loopback} |
| Crawl sets › worstcase · signed-out › desktop 1440×900 › Graph    |
| APP GRAPH 14 states, 13 edges                                     |
| [STATES][APP OVERVIEW][GRAPH]                                     |
| +- View options (inline, as today) ------------------------------+ |
| | identity line                                                  | |
| | Colour by [None v]  Scope (•)Above ( )Whole  Curves [none v]   | |
| | Filters …  [x] Show inferred edges  Neighbourhood (•)1 ( )2    | |
| +----------------------------------------------------------------+ |
| +- STATES (14) ------+ +- map ------------------------------------+ |
| | <search         >  | | [EXPLORE MAP] [FIT] [+] [−]              | |
| | / Home {start} ●   | | //////////////////////////////////////// | |
| | /reports ●         | | //////////// graph ///////////////////// | |
| | … (own scroll)     | | //////////////////////////////////////// | |
| +--------------------+ +------------------------------------------+ |
| +- Selected state · legends (full width) -------------------------+ |
+-------------------------------------------------------------------+
```

Region order: shell (two rows, as today) · breadcrumb (full trail) · title · snapshot tabs · page-state notice (when present) · View options inline (identity line first, then the controls) · list and map in two columns (the map toolbar above the canvas) · details for the selected state and the legends, full width.

What collapses: nothing collapses at 768. The changes against today: the identity line moves into the bar's panel (1.7), "Explore map", zoom in and zoom out join Fit in a map toolbar, and targets are 44px with a coarse pointer.

Exceptions: check 2, `.graph-canvas` with mirror `.graph-items .graph-item` (2.2); no sticky column (check 4); the canvas takes a swipe only with "Explore map" on (check 5).

| Statement | Assertion |
|---|---|
| The list and the canvas sit in two columns; details and legends span the width below (`graph.css:84-87`, kept). | `app-graph.tablet.two-columns` |
| With a coarse pointer the same Explore switch applies: pan and zoom are off until "Explore map" is pressed, and check 5 holds in the `tablet` project. | `app-graph.tablet.explore-coarse` |
| The list keeps its inner scroll at 768 (one-scroll-owner is a phone rule). | `app-graph.tablet.list-scroll-kept` |
| Tabs, Fit, zoom and "Open state" measure 44px with a coarse pointer (today 28px). | `app-graph.tablet.targets-44` |
| There is no `pane` switch and no "Show 50 more" at 768. | `app-graph.tablet.no-pane-switch` |

Page states at 768 are today's, in the two-column layout (`app-graph/*/tablet/light/full.png`); each keeps its rule (g) pattern. `app-graph.tablet.page-states`

## 4. State detail (`/snapshots/[id]/states/[stateId]`)

Captures read: `state-detail/{loaded,stale,not-measured,error}/phone/light/full.png`, the same four at `tablet`, `state-detail/loaded/half-window/light/full.png` and `state-detail/loaded/desktop/light/full.png`.

**Seen on the capture (390, loaded).** Page 956x5398: the breadcrumb's last item (the route) is one unbroken line (y 272-284) to x 954. h1 (route, then the quoted title, in mixed case at 1.25rem) y 300-570: the route four lines (y 308-418), the title five (y 428-568); coverage and state id text y 589-603; Compare viewports about y 620-662; toolbar panel (Layers, legend, Fit width, 100 %, Jump to fold) y 680-883; the screenshot region (80vh) y 884-1448, the page fitted to about 350px so its controls are a few pixels, the fold line at y 1121 (tag text y 1128-1140); the switcher y 1449-1785 (five entries); Items y 1809-2403 in its own 60vh scroll, its five columns breaking words ("butto n", "repor t"); Facts y 2414-3347; the metric tree from y 3348 with leaf tables running to about x 600. Five vertical scroll owners on one screen at most points.

**Seen on the capture (768, loaded).** Page 955x4007 (the same breadcrumb, route line y 144-156). Already one column (the 1100px breakpoint): h1 y 182-316; toolbar panel y 381-503; screenshot region y 504-1321 with the fold tag at y 984-994; switcher y 1338-1589; Items y 1614-2315 with its 60vh scroll, then Facts and the metric tree.

### 4.1 Phone layout (390)

**Drawn against:** `state-detail/loaded/phone/light/full.png` (view `state-detail`, page state `loaded`, size `phone` 390x844); its other page states against the phone captures named in the page-state table below.

```
390 · State detail
+--------------------------------------+
| ARIADNE   [CRAWL SETS][PROGRESS · 3] |
| loopback only · 127.0.0.1:3312       |
| Crawl sets › … › desktop 1440×900 · States
| Quarterly revenue breakdown by       |   h1: the title, display face 1rem,
| region and product line, with the    |   mixed case (as today's .state-title),
| forecast comparison, the variance    |   wraps, never cut: 4 lines, 80px
| analysis and the customer segments   |
| of every sales team                  |   (5th line here only from ASCII width)
| /reports/quarterlyrevenuebreakdownbyr|   the route, mono 0.8rem, own line:
| egionandproductlinewithforecastcompar|   3 lines, 48px
| isonvarianceanalysisandcustomersegmen|
| tsforalls                            |
| ● complete  {a000000000000003}       |
| [ COMPARE VIEWPORTS ]                |
| Layers [x] C Controls (12)           |   toolbar without zoom buttons
| ▭ link ┅ action ┈ input ▨ risky      |
| +----------------------------------+ |
| | Fixture home                     | |   preview: fit width, cropped to the fold
| | [C1]┅┅ [C2]▨▨ [C3]── [C4]──      | |   boxes stay buttons (mirrored by the list)
| |                                  | |
| |-- fold · 900 px (viewport height)| |   the fold is the preview's bottom edge
| +----------------------------------+ |
| [ OPEN FULL SCREEN ]                 |   44px, opens the viewer
| SAME ROUTE IN OTHER VIEWPORTS        |
| [desktop 1440×900 · this view]       |
| half-window 720×900 →                |   44px rows
| ⊘ no same-route state in tablet      |
| …                                    |
| ITEMS · Controls 12                  |   no inner scroll; two-line rows
| [C1] action · above the fold         |
|      button "Export"                 |
| [C2] risky · above the fold          |
|      button "Delete report"          |
| [C3] link · above the fold           |
|      link "Row 1" → /reports/quarte… |   link target wraps anywhere
| FACTS …                              |
| METRIC TREE                          |
| ▾ Items {not yet calibrated}         |
| items.controls      6 controls {fold}|   leaf: two-line row
|   no curves selected · uncalibrated  |
+--------------------------------------+

390 · the viewer (modal dialog, open)
+--------------------------------------+
| “Reports” · desktop 1440×900 [CLOSE] |   44px close control, top right
| [FIT WIDTH][100 %][JUMP TO FOLD]     |
| [‹ PREV BOX]  C3 of 12  [NEXT BOX ›] |
| +----------------------------------+ |
| |////// screenshot at 100 % ////// | |   native pan and pinch; the dialog's own scroll
| |////// [C3] selected ///////////// | |
| +----------------------------------+ |
+--------------------------------------+
```

Region order: shell · breadcrumb · h1 (title, then route) · status row (coverage, state id) · Compare viewports · toolbar (layers and legend) · preview · Open full screen · viewport switcher · items list · facts · metric tree. This is today's DOM order; nothing moves.

**Changed by owner call (integration-fixes-4, 2026-12-20; finding VQM-07).** `chrome_max_fraction_phone` stays 0.40, and the verdict (`[data-verdict]`) counts as primary. To pay for it, the status row and Compare viewports share one row when they fit (as at the tablet, 4.2), with 8px gaps in the title row and 8px above the verdict. On the fixture at 390 the verdict starts at 321.7px (38.1%), was 369.8px. Nothing is hidden or moved.

What collapses: the 80vh and 60vh regions; Fit width, 100 % and Jump to fold move into the viewer; the items table becomes two-line rows; metric-tree leaves become two-line rows; the h1 takes a smaller face and puts the title before the route.

| Statement | Assertion |
|---|---|
| The page has one vertical scroll owner in the phone layout; the 80vh screenshot and 60vh items regions are gone. | `state-detail.phone.one-scroll-owner` |
| The page is never wider than the viewport (the breadcrumb wraps, 1.5; leaf tables become rows). | `state-detail.phone.no-sideways` |
| The h1 holds the title first, in the display face at 1rem with `text-transform: none` (mixed case, as today's `.state-title`) and line-height 1.25, then the route on its own line in mono 0.8rem, line-height 1.25; both wrap anywhere and neither is clamped or cut (no ellipsis). On the fixture at 390 (measured in Chromium 156.0.8078.4 with the project's font stack): title 4 lines (80px), route 3 lines (48px), 132px with the 4px between them. An uppercase title would take 5 lines (100px); mixed case is the design. | `state-detail.phone.h1-compact` |
| The inline screenshot is a fit-width preview cropped at the member's fold (`viewport.height`), not a scroll region. | `state-detail.phone.preview-fold-crop` |
| The fold line shows: it is the preview's bottom edge, drawn as rule (d)'s dashed line with its tag "fold · 900 px (viewport height)", so the crop reads as "the first screen", not "the whole page". | `state-detail.phone.fold-line-shown` |
| Overlay boxes in the preview stay buttons, mirrored by the items list (check 2 exception, 2.2). | `state-detail.phone.boxes-stay-buttons` |
| "Open full screen" (44px) opens the viewer. | `state-detail.phone.open-full-screen` |
| The viewer is a modal dialog: a 44px close control, Escape closes it, and focus returns to the opener. | `state-detail.phone.viewer-modal` |
| The viewer shows the screenshot at real size with native pan and pinch, and previous and next buttons (44px) that step through the boxes in list order, with "Cn of m" between them. | `state-detail.phone.viewer-steps-boxes` |
| Fit width, 100 % and Jump to fold live in the viewer; the page's toolbar keeps only the layer checkboxes and legends. | `state-detail.phone.zoom-in-viewer` |
| Activating a list row whose box lies below the preview's crop opens the viewer on that box (selected, scrolled into view); a row whose box is inside the crop selects it in the preview, as today. | `state-detail.phone.row-below-fold-opens-viewer` |
| The items list is the primary control: each item is a two-line row, ref button (44px), kind and where on line 1, the item and its link target on line 2, wrapping anywhere. | `state-detail.phone.items-two-line` |
| Metric-tree leaves are two-line rows (name and raw value with scope tag on line 1, anchor and score or label on line 2); `.mt-table` does not overflow at 390; its header size is 0.75rem. | `state-detail.phone.leaves-two-line` |
| "Skip to items list" still precedes the preview. | `state-detail.phone.skip-to-items` |

Exceptions: check 2, `.ov-box` (mirror `.items-list .item-ref`) and `.viewer-dialog .ov-box` (mirror `.viewer-dialog .viewer-step`). Primary: `.state-detail`.

Page states, phone:

| State | On the capture today | Phone layout | Assertion |
|---|---|---|---|
| Loaded | as above | as drawn | `state-detail.phone.state-loaded` |
| Not measured | the metric tree reads "Not measured yet" (`state-detail/not-measured/phone/light/full.png`, page 390x2851, text y 2692-2706) | the same panel at the tree's place; its Measure action is `drift-measure-action`'s | `state-detail.phone.state-not-measured` |
| Stale | the stale notice in the tree (text y 2692-2704); page 586px wide from a leaf table (`state-detail/stale/phone/light/full.png`) | notice kept; leaves as two-line rows, so the page is 390 wide | `state-detail.phone.state-stale` |
| Error | "Could not read this snapshot", cause, Retry, Back (`state-detail/error/phone/light/full.png`, h1 y 258-272, panel y 326-464) | unchanged, 44px buttons | `state-detail.phone.state-error` |
| No screenshot | "No screenshot for this state." (brief item 2) | the placeholder in the preview's place at a 16:9 box, no Open full screen; the list stays | `state-detail.phone.state-no-screenshot` |
| Partial | coverage badge in the status row | unchanged | `state-detail.phone.state-partial` |

### 4.2 Tablet layout (768)

**Drawn against:** `state-detail/loaded/tablet/light/full.png` (view `state-detail`, page state `loaded`, size `tablet` 768x1024).

**Changed by owner call (integration-fixes-2, 2026-12-20).** 2.2 (no check-5 exception) and the story's AC1 win over this section. At 768 the screenshot is the phone's preview: fit width, cut at the fold, "Open full screen" under it, and the zoom buttons only in the viewer. The items list loses its 60vh scroll, so the page is the only vertical scroll owner. The sketch and the statements below about the 80vh region, the toolbar zoom and the fold line inside the frame are replaced; `ui/e2e/mobile/state-detail.spec.ts` asserts the new layout.

Default taken: single column, inner scroll regions kept, viewer available.

```
768 · State detail
| /reports/quarterly… · “Quarterly revenue breakdown …” (h1, today's size) |
| ● complete {a000…003} [COMPARE VIEWPORTS]                                 |
| Layers [x] C · legend · [FIT WIDTH][100 %][JUMP TO FOLD][OPEN FULL SCREEN] |
| +- screenshot region, 80vh, own scroll (as today) -----------------------+ |
| | //////// fold ------------------------------------------------------- | |
| +------------------------------------------------------------------------+ |
| SAME ROUTE IN OTHER VIEWPORTS …                                           |
| ITEMS (60vh, own scroll, five columns as today)                           |
| FACTS · METRIC TREE                                                       |
```

| Statement | Assertion |
|---|---|
| One column (today's 1100px rule); the 80vh screenshot region and the 60vh items region keep their scroll. | `state-detail.tablet.single-column` |
| Fit width, 100 % and Jump to fold stay in the toolbar, and "Open full screen" is added beside them; the viewer is the same modal dialog as on the phone. | `state-detail.tablet.viewer-available` |
| The page is 768 wide (the breadcrumb wraps; today 955). | `state-detail.tablet.no-sideways` |
| Toolbar buttons, the items ref buttons and the switcher links measure 44px with a coarse pointer. | `state-detail.tablet.targets-44` |
| The fold line shows in the screenshot region as today. | `state-detail.tablet.fold-line` |

Region order: shell · breadcrumb (full trail, wrapping) · h1 (today's size and order) · coverage, state id and Compare viewports · toolbar (layers, legends, Fit width, 100 %, Jump to fold, Open full screen) · screenshot region · viewport switcher · items · facts · metric tree. Today's DOM order.

What collapses: nothing; the page only stops being 955px wide (the breadcrumb wraps) and gains "Open full screen".

Exceptions: check 2, `.ov-box` with mirror `.items-list .item-ref`, and `.viewer-dialog .ov-box` with mirror `.viewer-dialog .viewer-step` (2.2). No exception is added for checks 4, 5, 9, 10 or 11; the screenshot and items regions keep their own scroll at 768, as the story's default for the tablet layout says.

Page states at 768 follow 4.1's table in the single column. `state-detail.tablet.page-states`

## 5. States table (`/snapshots/[id]/states`)

Captures read: `states-table/{loaded,partial,stale,not-measured,empty,error}/phone/light/full.png`, the same six at `tablet`, and `states-table/loaded/desktop/light/full.png`. The loaded capture uses `cols=items.controls,groupings.clusters,levels.minSteps,connectivity.outDegree,families,complexity` (the index's `goto_queries`).

**Seen on the capture (390, loaded).** Top bar y 0-200; breadcrumb two rows (text y 220-258); "STATES · 14" with Re-measure (text y 291-306); snapshot tabs y 336-378; identity line three rows (text y 410-460); the context bar y 496-1056 (member tabs four rows y 511-703, scope, curves, Group by route, Apply, Columns, the legend about y 935-1045); the caption y 1090-1102 and the table from y 1111, its sticky State column about 60px wide so routes break every three or four characters ("/repor ts/qua rterlyr …" over 500px of height), Coverage cut at the right edge and every value column beyond the viewport. The image is 1778px wide.

**Seen on the capture (768, loaded).** Top bar y 0-100; context bar y 318-619 (member tabs two rows, text y 339-382); the caption y 652-664 and the table from y 674, the same narrow Route column, Items, Groupings and the start of Levels visible, the rest past the region's edge at about x 748.

### 5.1 Phone layout (390)

**Drawn against:** `states-table/loaded/phone/light/full.png` (view `states-table`, page state `loaded`, size `phone` 390x844); its other page states against the phone captures named in the page-state table below.

```
390 · States table
| ARIADNE   [CRAWL SETS][PROGRESS · 3] |
| loopback only · 127.0.0.1:3312       |
| Crawl sets › … › worstcase · signed-out
| STATES · 14            [↻ RE-MEASURE]|
| [STATES][APP OVERVIEW][GRAPH]        |
| ▸ View options                       |
|   desktop 1440×900 · Above the fold ·|
|   none (uncalibrated) · Custom       |
| relative (within-set quantile, not a |   legend, outside, visible
| score) [Q1][Q2][Q3][Q4][Q5]          |
| Q1 lowest fifth … · desktop class …  |
| :no value: n/a, failed or not meas.  |
| Sort by [Controls · high to low   v] |   .sort-select, 44px, then [SORT]
| [ SORT ]                             |
| 14 states · desktop 1440×900 · Above the fold   (caption)
| +----------------------------------+ |
| | /reports/new                     | |   .card-head: the route (row link)
| | New report                       | |   title
| | ● complete                       | |   coverage
| | CONTROLS · count · relative      | |   .card-prominent: label
| | [Q1 3 controls]                  | |   value at 1rem
| | ▸ 6 more values                  | |   .card-more, 44px
| | Compare viewports →              | |   44px link
| +----------------------------------+ |
| +----------------------------------+ |
| | /reports/quarterlyrevenuebreakdow| |
| | nbyregionandproductlinewith…     | |   wraps anywhere, never cut
| | …                                | |
| [ ‹ PREV ]  page 1 of 1  [ NEXT › ]  |   the pager (perf-states-pagination), 44px
```

Card, opened:

```
| | ▾ 6 more values                  | |
| | CLUSTERS · count · relative      | |
| | [Q1 45 clusters]                 | |
| | MINSTEPS · hops · relative       | |
| | [Q1 57 hops] {whole}             | |
| | …  ITEMS (score) not yet calibrated
| | COMPLEXITY  not yet calibrated   | |
```

Region order: shell · breadcrumb · title row (h1, stale badge, Measure / Re-measure) · inline JobProgress when a job exists · snapshot tabs · View options · legend · page-state notice · sort form · caption · cards · pager.

What collapses: the context bar into View options; the table into cards; the sticky State column (there is none in the phone layout); every value but one behind each card's disclosure.

| Statement | Assertion |
|---|---|
| One DOM serves the table and the cards (1.8). | `states-table.phone.one-dom` |
| Each state is a card: route (the row link) first, then title, then the coverage badge with its word, then the prominent value, then "n more values", then "Compare viewports". | `states-table.phone.card-order` |
| The prominent value is the sorted-by column when the sort is a value column. With no sort, or a sort by route or title, it is the first raw-leaf column in the current column order (Controls in the fixture's view, `items.controls` first under Overview); when the columns hold no raw leaf, it is Complexity. | `states-table.phone.prominent-value` |
| "n more values" counts the other chosen value columns (n = chosen value columns minus one); opened, they show in column order, each with its label, unit and tag. | `states-table.phone.more-values` |
| Sort is the `.sort-select`: one option per sortable column and direction ("Controls · high to low"); choosing and pressing Sort writes `sort` and resets the page to 1. The column headers stay in the DOM for the table layout and the tree. | `states-table.phone.sort-select` |
| "Compare viewports" sits as the last line of every card: a 44px link to the compare view for that state. | `states-table.phone.compare-on-card` |
| "Not measured" state: each card shows route, title and coverage, then the words "Not measured yet" in place of the prominent value, no disclosure, and "Compare viewports". The page-level notice and Measure button stay above. | `states-table.phone.card-not-measured` |
| "Group by route" on: each group starts with a full-width `.card-band` holding the route and its count ("/reports · 2 states"); its cards follow unchanged (they keep the route line, the row link). | `states-table.phone.card-grouped` |
| No sticky column in the phone layout. | `states-table.phone.no-sticky` |
| Relative chips and score pills keep their labels and palettes on cards; a cell with no value shows the dotted "no value" mark and its words. | `states-table.phone.values-keep-encoding` |
| The pager works by touch: previous and next 44px, the page number as text. | `states-table.phone.pager-touch` |
| In the phone accessibility tree each card value's cell text begins with its column name exactly once (its `.card-label`, "Controls · count · relative"), followed by the chip's text; the hidden header row adds no second name (1.8). | `states-table.phone.aria-labelled-values` |
| At 390x844 on the fixture's `loaded` state, the top of the first card is less than 844px from the page top (measured on the designed page: 502px, 2.3). | `states-table.phone.first-data-on-first-screen` |

Exceptions: none. Primary: `.notice[data-page-state], .context-bar .scale-legend, .states-table` (2.3).

Page states, phone:

| State | On the capture today | Phone layout | Assertion |
|---|---|---|---|
| Loaded | as above | as drawn | `states-table.phone.state-loaded` |
| Not measured | notice "Not measured yet. Measure this snapshot to fill the table." then a State-only table with a Compare column (`states-table/not-measured/phone/light/full.png`, notice y 745-806, the table from y 860) | notice, then cards as stated above | `states-table.phone.state-not-measured` |
| Partial | the partial notice under the context bar (`states-table/partial/phone/light/full.png`, text y 1084-1143) | the notice under the legend, before the sort form | `states-table.phone.state-partial` |
| Stale | "Re-measure needed: graph changed" under the h1, Re-measure on its own row (`states-table/stale/phone/light/full.png`, badge y 319-341, Re-measure text y 369-381) | badge and Re-measure stay under the h1; values stay | `states-table.phone.state-stale` |
| Empty | "This snapshot has no states." panel after the bar (`states-table/empty/phone/light/full.png`, panel y 970-1018) | no sort form, no cards; the sentence after the legend | `states-table.phone.state-empty` |
| Error | "Could not read this snapshot", cause, Retry, Back (`states-table/error/phone/light/full.png`) | unchanged, 44px buttons | `states-table.phone.state-error` |

### 5.2 Tablet layout (768)

**Drawn against:** `states-table/loaded/tablet/light/full.png` (view `states-table`, page state `loaded`, size `tablet` 768x1024).

```
768 · States table (table kept)
| +- View options (inline) ------------------------------------------------+ |
| | identity line                                                          | |
| | [DESKTOP 1440×900][HALF-WINDOW 720×900][TABLET 768×1024][MOBILE …]     | |
| | Scope (•)Above ( )Whole  Curves [none v]  [x] Group by route  [APPLY]  | |
| | [COLUMNS · CUSTOM]                       legend →                      | |
| +------------------------------------------------------------------------+ |
| +- table region (own sideways scroll, edge hint on the right) ----------+░ |
| | STATE (sticky, ≤ 34% of the width)  | ITEMS       | GROUPINGS | LEV…  |░ |
| | ROUTE            TITLE    COVERAGE  | CONTROLS    | CLUSTERS  |       |░ |
| | /reports/new     New rep… ● complete| [Q1 3 cont.]| [Q1 45 c] |       |░ |   rows 44px with a coarse pointer
```

| Statement | Assertion |
|---|---|
| The table stays, in its sideways region with the edge hint (1.10). | `states-table.tablet.table-kept` |
| Rows are at least 44px tall where the pointer is coarse; sort buttons in the headers are 44px. | `states-table.tablet.rows-44` |
| The sticky State group takes at most 34% of the region's width (`th[scope="row"]` max 16rem at 768, today 18rem = 37.5%). | `states-table.tablet.sticky-third` |
| The Route column is at least 10rem wide, so a route breaks at most every ten characters or so, not every three (today about 60px). | `states-table.tablet.route-width` |
| No cards, no sort select and no View options disclosure at 768. | `states-table.tablet.no-cards` |
| "Compare viewports" stays the last column. | `states-table.tablet.compare-column` |

Region order: shell · breadcrumb · title row (h1, stale badge, Measure / Re-measure) · inline JobProgress when a job exists · snapshot tabs · View options inline (identity line, member tabs, scope, curves, Group by route, Apply, Columns) with the legend at its end · page-state notice · caption · the table in its sideways region · pager.

What collapses: nothing collapses at 768; the State group narrows to at most 34% (16rem) while the Route column grows to at least 10rem, and the region gains the edge hint.

Exceptions: none for checks 2, 5, 9, 10 and 11; check 4 holds by the 34% cap (no exception).

Page states at 768 keep today's patterns (`states-table/*/tablet/light/full.png`). `states-table.tablet.page-states`

## 6. Flows table (`/sets/[setId]/flows`)

Captures read: `flows-table/{loaded,stale,not-measured,empty}/phone/light/full.png`, the same four at `tablet`, and `flows-table/loaded/desktop/light/full.png`. (`flows-table.error` left the manifest, planner decision 22.)

**Seen on the capture (390, loaded).** Breadcrumb one row (text y 220-232); h1 "FLOWS · 4" y 258-272; set tabs two rows y 296-338 and 348-390; identity line two rows (text y 422-435); context bar y 490-860 (Curves, two toggles, Apply, Columns, legend text y 727-842); the caption y 892-904 and the table y 914-1378: the Flow column about 270px (name, id and kind tag), then the first member's Status cut at x 390 ("✓ resol…", "✕ not fo…"). The table is 5323px wide: five members side by side, each with status and the Flows preset's columns.

**Seen on the capture (768, loaded).** Top bar y 0-100; set tabs one row (text y 203-211); context bar y 299-487; the caption y 520-532 and the table from y 542. The table region shows Flow and the desktop member's Status, Steps, Clicks and Typing; four more member groups lie past the edge. The not-found row reads "✕ not found  no state matches to.route /archive/export" across the member's group.

### 6.1 Phone layout (390)

**Drawn against:** `flows-table/loaded/phone/light/full.png` (view `flows-table`, page state `loaded`, size `phone` 390x844); its other page states against the phone captures named in the page-state table below.

```
390 · Flows table
| (breadcrumb folded: its links repeat   |   1.5: visually hidden until focused;
|  the Crawl sets tab and the set tabs) |   the nav landmark stays
| FLOWS · 4                            |
| [MEMBERS][FEATURES][FLOWS]           |
| [SUGGESTIONS][PRIORITIES]            |
| ▸ View options                       |
|   desktop 1440×900 · none            |
|   (uncalibrated) · Flows             |
| relative within each viewport [Q1…Q5]|   legend outside
| Q1 lowest fifth … · whole flow · …   |
| Sort by [Flow · A to Z            v] |
| [ SORT ]                             |
| 4 flows · desktop 1440×900   (caption: the shown member)
| +----------------------------------+ |
| | Create a report         {config} | |   name link, kind tag
| | create-report                    | |   id
| | ✓ resolved                       | |   the shown member's status
| | STEPS      CLICKS     TYPING     | |   labelled values, two or three per row
| | [Q5 4 st.] [Q5 3 cl.] [Q4 17 ch.]| |
| | A SECONDS · relative             | |
| | [Q3 15.9]                        | |
| | B SECONDS · relative             | |   when the column is chosen
| | engine B not measured            | |
| | SCORES  Path cost: not yet       | |
| | calibrated · Complexity: not yet | |
| | calibrated                       | |
| +----------------------------------+ |
| +----------------------------------+ |
| | Export the archive      {config} | |
| | reach-archive-export             | |
| | ✕ not found                      | |
| | no state matches to.route        | |
| | /archive/export                  | |   reason; no value rows
| | SCORES  Path cost: no value · …  | |
| +----------------------------------+ |
```

View options body (open) holds the member tabs (links writing `member`), Curves, Include auto flows, Group by kind, Apply and Columns.

Region order: shell · breadcrumb (folded under the set tabs, 1.5) · title · set tabs · View options · legend · page-state notice · sort form · caption · cards · pager.

What collapses: the five member groups to one member at a time; the table to cards; the context bar into View options.

| Statement | Assertion |
|---|---|
| One DOM serves the table and the cards. | `flows-table.phone.one-dom` |
| One member shows at a time in the phone layout, chosen by member tabs inside View options. | `flows-table.phone.one-member` |
| The default member is the first member in set order (index 0, desktop in the fixture), the default the `member` parameter already has (`flows/page.tsx:410`). | `flows-table.phone.default-member` |
| How one member shows from one DOM when the URL names none: the server renders every member's cells, as today, whenever there are five members or fewer, and puts `data-phone-member="<i>"` on the table, where `i` is the `member` parameter (now read at every member count) or 0. Each member's cells carry `data-mi="<i>"` (added by the view story). In the phone layout CSS hides the cells whose `data-mi` differs from the table's `data-phone-member` (one rule per index, at most `MAX_SIDE_BY_SIDE` = 5). At 721px and wider every member shows and `member` changes nothing below six members. Above five members the tab behaviour of today is unchanged at every width. | `flows-table.phone.member-from-one-dom` |
| The member tabs inside View options appear in the phone layout at five members or fewer; above five they show at every width, as today. | `flows-table.phone.member-tabs-shown` |
| Each flow is a card: name (link) and the kind tag on line 1 (the tag wraps under the name when it does not fit), id on line 2, then the shown member's status badge, then labelled values, then Scores. | `flows-table.phone.card-order` |
| The kind tag is the square `{config}` / `{joined}` / `{accepted suggestion}` / `{auto}` tag of today, unchanged. | `flows-table.phone.kind-tag` |
| A "not found" member: the card shows the "✕ not found" badge and the reason sentence under it, and no value rows. | `flows-table.phone.card-not-found` |
| Scores: the card's last row, labelled "Scores", holds "Path cost" and "Complexity", each with its rule (c) words or score pill. | `flows-table.phone.card-scores` |
| "B seconds", when chosen in Columns, is a labelled row "B seconds · relative" holding its chip, or the words "engine B not measured" with no chip. | `flows-table.phone.card-b-seconds` |
| Every chosen value shows on the card; there is no "n more values" disclosure here (the Flows preset holds four to six values). | `flows-table.phone.all-values` |
| Sort is the `.sort-select` over the name, the kind and the shown member's columns; it writes `sort` and resets the page. | `flows-table.phone.sort-select` |
| "Group by kind" on: each kind starts with a `.card-band` ("config · 4 flows"). | `flows-table.phone.card-grouped` |
| The 0.7rem header note (`flows.css:14`) becomes 0.75rem. | `flows-table.all.note-075` |
| In the phone accessibility tree each card value's cell text begins with its column name exactly once (its `.card-label`), followed by the value's text (1.8). | `flows-table.phone.aria-labelled-values` |
| At 390x844 on the fixture's `loaded` state, the top of the first card is less than 844px from the page top (measured on the designed page: 497px, 503px at today's 30px h1 lines, 2.3). | `flows-table.phone.first-data-on-first-screen` |

Exceptions: none. Primary: `.notice[data-page-state], .context-bar .scale-legend, .flows-table` (2.3).

Page states, phone:

| State | On the capture today | Phone layout | Assertion |
|---|---|---|---|
| Loaded | as above | as drawn | `flows-table.phone.state-loaded` |
| Not measured | "Not measured yet: mobile. Run ariadne measure …" notice under the context bar (`flows-table/not-measured/phone/light/full.png`, text y 887-921; image 1804px wide) | notice under the legend; cards show name, id, kind and "not measured" status | `flows-table.phone.state-not-measured` |
| Stale | "Re-measure needed: graph changed" under the h1 (`flows-table/stale/phone/light/full.png`, badge y 294-315; image 2201px wide) | the badge stays under the h1; values stay | `flows-table.phone.state-stale` |
| Empty | "No flows declared for this target yet …" (`flows-table/empty/phone/light/full.png`, text y 850-864) | the sentence after the legend; the auto-flows toggle stays in View options | `flows-table.phone.state-empty` |

### 6.2 Tablet layout (768)

**Drawn against:** `flows-table/loaded/tablet/light/full.png` (view `flows-table`, page state `loaded`, size `tablet` 768x1024).

```
768 · Flows table (table kept)
| +- View options (inline): Curves · [x] auto · [x] by kind · APPLY · COLUMNS · legend + |
| +- region (sideways, edge hint) ----------------------------------------------+░ |
| | FLOW (sticky ≤ 34%)        | DESKTOP 1440×900                     | HALF-WI… |░ |
| | Create a report  {config}  | ✓ resolved [Q5 4 st] [Q5 3 cl] …     |          |░ |
```

| Statement | Assertion |
|---|---|
| The table stays with every member side by side, in its region with the edge hint. | `flows-table.tablet.table-kept` |
| The sticky name column takes at most 34% of the width (`th.flow-name` 12rem = 25% at 768; the kind tag stays inside). | `flows-table.tablet.sticky-third` |
| Rows and sort buttons are 44px with a coarse pointer. | `flows-table.tablet.targets-44` |
| No cards, no member-at-a-time at 768 (five members or fewer). | `flows-table.tablet.no-cards` |

Region order: shell · breadcrumb (full trail) · title · set tabs · View options inline (identity line, Curves, the two toggles, Apply, Columns) with the legend at its end · page-state notice · caption · the table in its sideways region (every member side by side) · pager.

What collapses: nothing collapses at 768; the region gains the edge hint and the header note becomes 0.75rem.

Exceptions: none for checks 2, 5, 9, 10 and 11; check 4 holds by the name column's 25% width.

Page states at 768 keep today's patterns. `flows-table.tablet.page-states`

## 7. Flow detail (`/sets/[setId]/flows/[flowId]`)

Captures read: `flow-detail/{loaded,partial,stale,not-found}/phone/light/full.png`, the same four at `tablet`, and `flow-detail/loaded/desktop/light/full.png`. No capture holds a joined flow's seam or a missing step screenshot; those two are drawn from brief view 10b.

**Seen on the capture (390, loaded).** Page 390x2850. Breadcrumb two rows (text y 220-258); h1 "CREATE A REPORT {config}" y 284-298; status line y 318-330; set tabs two rows y 351-393 and 403-445; member tabs three rows y 471-613; tiles y 640-1099, 459px (Engine A, Engine B, Difference, Steps · clicks · typing, Screens · branches · fewest hops, each full width); the engine note text y 1119-1294; "STEPS 4" y 1333-1344; the thumbnail legend y 1365-1404; the steps table y 1441-2600: #, a 240px thumbnail of the from-state (its own 11rem scroll, scrolled to the pressed control "S1") and the Action column cut at x 390 ("click link", "click butt…"); the operators and subtotal past the edge.

**Seen on the capture (768, loaded).** Top bar y 0-100; h1 and status on one line y 156-170; set tabs one row (text y 203-211); member tabs two rows (text y 254-298); tiles (text y 346-661); the engine note (text y 697-770); the table with #, thumbnail (240px), Action, A operators and A subtotal (cut at the edge); B's columns past it.

### 7.1 Phone layout (390)

**Drawn against:** `flow-detail/loaded/phone/light/full.png` (view `flow-detail`, page state `loaded`, size `phone` 390x844); its other page states against the phone captures named in the page-state table below.

```
390 · Flow detail
| (breadcrumb folded under set tabs)   |   1.5
| CREATE A REPORT {config}             |   h1, one line (two for a longer name)
| ✓ resolved  create-report            |
| [MEMBERS][FEATURES][FLOWS]           |
| [SUGGESTIONS][PRIORITIES]            |
| ▸ View options                       |   member tabs only, inside
|   member: desktop 1440×900 · resolved|
| (partial notice here when present)   |   moved above the tiles
| +- ENGINE A -----+ +- ENGINE B -----+ |   tiles: two columns, 299px measured
| | 15.9           | | 14.9           | |   (bound 310); values 1.25rem
| | relative/pred. | | relative/pred. | |   the full rule (c) caption, mono
| | (A klm@1,      | | (B cogulator@  | |   0.75rem, wrapping at spaces
| |  mouse@1)      | |  e1fd3ff,      | |   (abbreviated in this drawing,
| |                | |  mouse@1)      | |   never cut on the page)
| +- DIFFERENCE ------------------------+ |
| | B − A = −1.0     [ About engine B ↓]| |   link 44px, beside the value
| | B / A = 0.94 · same path, two engines |
| +- STEPS · CLICKS · + +- SCREENS ·    + |   count labels wrap to two lines
| |  TYPING           | |  BRANCHES · … | |
| | 4 · 3 · 17 (typing| | 3 · 6 · 4     | |
| |  in characters)   | |               | |
| STEPS 4                              |
| legend: ▭ pressed control ▨ blocked  |
| ol.steps (cards)                     |
| +----------------------------------+ |
| | 1  click link "Reports"          | |   number and action first
| | +------------------------------+ | |
| | |/////// crop, 16:9 ///////////| | |   centred on the pressed control
| | |////////// [S1] ▭ ////////////| | |   one link to State detail
| | +------------------------------+ | |
| | from: Home · /                   | |   the from-state link and route
| | A  M 1.35 · CHOICE 0.42 · P 0.89 | |
| |    · B 0.10 · R 0.00             | |
| | A subtotal 2.76 relative/predicted (A klm@1, mouse@1)
| +----------------------------------+ |
| +- Segment 2 · role member --------+ |   .card-band (joined flows)
| |/// role switch: declared seam, not crawled ///|   full-width hatched band
| +----------------------------------+ |
| | 4  click button "Create report"  | |
| |    Blocked: never pressed (form-submit)
| | +------------------------------+ | |
| | |          No screenshot       | | |   placeholder, 16:9, dashed, static
| | +------------------------------+ | |
| Engine B is a check on engine A's …  |   the engine note, moved below the steps
| Operators: M mental preparation · …  |
```

Region order: shell · breadcrumb (folded under the set tabs, 1.5) · title and status · set tabs · View options (member tabs) · page-state notice (partial) · tiles · Steps heading and legend · steps · engine note · operator key.

What collapses: member tabs into View options; the five full-width tiles (459px today) into a two-column grid of compact tiles, 299px measured (bound 310); the steps table into an ordered list of cards; the thumbnail's scroll region into a static crop; operators and subtotal under each step. The engine note and the partial notice move (below the steps, and above the tiles) at every width, one DOM: listed desktop differences (section 12).

| Statement | Assertion |
|---|---|
| One DOM serves the table and the cards: the steps table with `.card-table`; the step number stays the row header. | `flow-detail.phone.one-dom` |
| The steps are an ordered list of cards; each starts with the number and the action in words. | `flow-detail.phone.step-card-order` |
| The thumbnail is a crop at aspect ratio 16:9, full card width (about 326px at 390, 272px at 320). | `flow-detail.phone.crop-16-9` |
| The crop window, in the screenshot's page pixels, with `W` and `H` the screenshot's width and height and `w` the pressed control's box width: width `cw = min(W, max(480, 4w))`, height `ch = min(H, cw × 9/16)`; its centre is the box's centre, then it is shifted the least distance that puts it inside `[0, W] × [0, H]`. The image is scaled by (thumbnail width ÷ `cw`) and offset so the window's top-left corner meets the thumbnail's; where `ch < cw × 9/16` (a page shorter than the window) the rest of the 16:9 box shows `--paper-raised`. The spec reads the box and `W`, `H` from the graph, computes the window and checks the rendered image's offset and scale to within 1px. Worked: `w` 120, `W` 1440 gives `cw` 480 (the button shows at 81px of a 326px thumbnail); `w` 200 gives 800; on a 390-wide member's page with `w` 120, `cw` is 390. | `flow-detail.phone.crop-window` |
| The crop is a static position of the same image URL as today (`/api/screenshot/…`): no new route parameter, no scroll region per step, an `img[data-thumb]` with `loading="lazy"`, its box reserved by `aspect-ratio`. Positions are applied the way ScreenshotOverlay places boxes today, through React's style prop after mount (no `style` attribute in the server markup; the CSP has no `unsafe-inline` for styles). Before hydration the thumbnail shows the image's top-left at the same scale. The design review's alternative, an inline `<svg viewBox>` with an `<image>`, needs no hydration but is not taken: check 6 counts `img[data-thumb]` with `loading="lazy"`, and an SVG `<image>` has neither the element nor lazy loading. | `flow-detail.phone.crop-static` |
| The thumbnail is a link to State detail of the from-state for pointer and touch, taken out of the tab order and the tree (`tabindex="-1"`, `aria-hidden="true"`), because the from-state link right under it goes to the same page and carries the name (the from-state title). Each step card has one named link to State detail. The pressed control is drawn as an outline inside the thumbnail, not a button (no focus stop of its own). | `flow-detail.phone.thumb-links-state` |
| A missing screenshot shows a placeholder at the same 16:9 box: 1px dashed `--steel` border, `--paper-raised` fill, the words "No screenshot" centred in `--steel-text`; it is not a link; the from-state link below stays. Static, no shimmer. | `flow-detail.phone.thumb-placeholder` |
| Operators and the subtotal sit below the thumbnail; with engine B, B's operators and subtotal follow A's, each prefixed "A" or "B". | `flow-detail.phone.operators-below` |
| The joined-flow seam is a full-width hatched band between two segments' cards, holding "role switch: declared seam, not crawled" on a solid label; each segment starts with a `.card-band` "Segment n · role <role>". | `flow-detail.phone.seam-band` |
| A blocked last control: the crop shows the risky style; the card adds "Blocked: never pressed (<risk kind>)" under the action. | `flow-detail.phone.blocked-step` |
| Member tabs sit inside View options (summary: the set's name, target · role, then the member and its status, 1.7); a member where the flow was not found says so on its tab. | `flow-detail.phone.member-tabs` |
| **Proposed change for the view stories** (`mobile-flow-detail`, passing the page's query to `SetTabs`): on Flow detail the Flows set tab carries the page's `curves` parameter when one is chosen, as the breadcrumb's Flows link does today (`flows/[flowId]/page.tsx:216`), so going back by the tab keeps the curves choice; with the default curves both are a plain `/sets/<id>/flows`. At every width (a listed desktop difference, section 12). | `flow-detail.all.flows-tab-keeps-curves` |
| Tiles: a two-column grid with 0.5rem gaps, Engine A and Engine B side by side, Difference full width, the two count tiles side by side. The phone tile is CSS only on today's markup: padding 0.4rem 0.5rem (today 0.5rem 0.8rem); label and value lines at line-height 1.3; the total on its own line at 1.25rem, line-height 1.2 (today 1.6rem); the engine caption (`.seconds-label`) on its own line under it in mono 0.75rem (today 0.8rem), still the whole rule (c) caption with engine and version (brief view 10c), wrapping at spaces, never cut; on Difference the value and the link share a row and the B / A note follows; the count labels wrap to two lines inside their tile. The Difference tile carries an in-page link "About engine B ↓" to the engine note, right after the value, 44px tall at the target-size condition (in the Engine B tile, whose caption already takes three lines, the 44px link would make the engine row 212px). Measured at 390 on the fixture in Chromium 156.0.8078.4 with the project's font stack, today's tile CSS plus these changes: Engine A and B 104px each (B's caption three lines), Difference 92, the count tiles 87 each, the grid **299px**; the bound is 310px. In the same build today's CSS gives 438px stacked (459 on the capture) and 388px in the two-column grid (432 with the link as a 44px block in the Engine B tile; the design review's build of the same grid: 415). | `flow-detail.phone.tiles` |
| The engine note ("Engine B is a check on engine A's constants …") sits after the steps, at every width (one DOM), with the id the Difference tile's "About engine B" link points to; the partial notice sits above the tiles, at every width (rule (g): a notice at the top). | `flow-detail.all.note-and-notice-order` |
| In the phone accessibility tree each step value's cell text begins with its column name exactly once (its `.card-label`), followed by the value's text (1.8). | `flow-detail.phone.aria-labelled-values` |
| At 390x844 on the fixture's `loaded` state, the top of the first step card is less than 844px from the page top (measured on the designed page: 730px, 754px with the two-line name; 736px and 766px at today's 30px h1 lines; a five-line name, about 117 characters, is still 826px, 2.3). | `flow-detail.phone.first-data-on-first-screen` |

Exceptions: none (the thumbnail boxes are no longer controls). Primary: `.notice[data-page-state], .flow-not-found, .flow-tiles, .flow-steps` (2.3).

Page states, phone:

| State | On the capture today | Phone layout | Assertion |
|---|---|---|---|
| Loaded | as above | as drawn | `flow-detail.phone.state-loaded` |
| Not found | badge "not found", member tabs each "· NOT FOUND", a panel "No path matched this flow at desktop." with the measure's reason (`flow-detail/not-found/phone/light/full.png`, badge text y 317-330, member tabs y 486-697) | the panel after View options; no tiles' timings, no steps | `flow-detail.phone.state-not-found` |
| Partial | "This path was found in a partial crawl; a shorter one may exist." after the engine note, above the steps (`flow-detail/partial/phone/light/full.png`, y 1335-1396) | the notice above the tiles | `flow-detail.phone.state-partial` |
| Stale | "Re-measure needed: graph changed" (`flow-detail/stale/phone/light/full.png`, badge y 344-365) | the badge in the title's status line | `flow-detail.phone.state-stale` |
| Missing screenshot | not on a capture | the placeholder stated above | `flow-detail.phone.state-missing-shot` |

### 7.2 Tablet layout (768)

**Drawn against:** `flow-detail/loaded/tablet/light/full.png` (view `flow-detail`, page state `loaded`, size `tablet` 768x1024).

```
768 · Flow detail (table kept, narrower thumbnails)
| [DESKTOP 1440×900][HALF-WINDOW 720×900][TABLET 768×1024 · NOT FOUND][MOBILE …] |
| tiles in a wrapping row                                                        |
| +- steps region (edge hint when B's columns overflow) ------------------------+ |
| | # | FROM STATE (10rem)   | ACTION              | A OPERATORS       | A SUBT. | |
| | 1 | [crop 16:9, 160px]   | click link "Reports"| M 1.35 · CHOICE … | 2.76    | |
```

| Statement | Assertion |
|---|---|
| The table stays; the thumbnail column narrows from 16rem to 10rem (160px), with the same 16:9 static crop, link and placeholder as the phone. | `flow-detail.tablet.table-narrow-thumbs` |
| No step thumbnail has its own scroll region at any width. | `flow-detail.all.no-thumb-scroll` |
| The region scrolls sideways only when B's columns overflow, with the edge hint. | `flow-detail.tablet.edge-hint` |
| Member tabs show inline (no View options disclosure) and measure 44px with a coarse pointer. | `flow-detail.tablet.member-tabs-inline` |

Region order: shell · breadcrumb (full trail) · title and status · set tabs · member tabs · page-state notice · tiles in a wrapping row · Steps heading and legend · the steps table · engine note · operator key.

What collapses: the thumbnail column narrows from 16rem to 10rem and loses its inner scroll; nothing else collapses.

Exceptions: none; the thumbnail boxes are outlines, not controls (check 2), and the steps table has no sticky column (check 4).

Page states at 768 follow 7.1's table in the table layout. `flow-detail.tablet.page-states`

## 8. Viewport compare (`/sets/[setId]/compare?snapshot=&state=`)

Captures read: `viewport-compare/{loaded,stale,not-measured}/phone/light/full.png`, the same three at `tablet`, and `viewport-compare/loaded/desktop/light/full.png`. (`viewport-compare.error` left the manifest, decision 22.)

**Seen on the capture (390, loaded).** h1 "SAME ROUTE · /reports" y 284-302; helper text two lines y 320-354; the context bar y 368-601 (Scope, Curves, Apply, Columns); the caption y 620-632; the table y 642-1875 in a sideways region: the Leaf column (sticky, about 90px) and one member column (about 212px, desktop) with a sliver of the next; the Screen row alone is y 706-1085; the legend sits after the table, y 1891-2124 (233px). The image is 1043px wide.

**Seen on the capture (768, loaded).** Top bar y 0-100; h1 y 156-174; context bar y 220-314 (one row of controls and Columns); the caption y 334-346; the table y 354-1545: two member columns (desktop, half-window) and a sliver of the third, the Leaf column sticky; legend after the table, y 1562-1695.

**Seen on the capture (1440, loaded).** Five members: desktop ("from here"), half-window, tablet (a chooser "tablet 768×1024 · 2 same-route states ▾" and "Pick one of the 2 same-route states to fill this column.", values "—"), mobile and narrow, the last cut at the region's edge even at 1440.

### 8.1 Phone layout (390)

**Drawn against:** `viewport-compare/loaded/phone/light/full.png` (view `viewport-compare`, page state `loaded`, size `phone` 390x844); its other page states against the phone captures named in the page-state table below.

```
390 · Viewport compare
| Crawl sets › … › worstcase · signed-out
| SAME ROUTE                           |   h1: "Same route", then the route
| /reports                             |   on its own mono 0.8rem line
| Same route, not the same state: a    |
| route can render differently per vp. |
| ▸ View options                       |
|   Above the fold · none (uncal.) ·   |
|   Overview                           |
| relative within each viewport [Q1…Q5]|   legend, moved above the table
| … each viewport ranked only against itself
| ▸ Showing 3 of 5 · Change members    |   .member-chooser (details), 44px
| +- sticky header row ---------------+ |
| | desktop   | half-window | tablet  | |   short headers: viewport name only
| | from here |             |         | |
| +----------------------------------+ |
| | Screen                           | |   leaf name: own full-width row
| | [thumb]   | [thumb]     | Pick 1  | |   three equal columns, ~110px each
| | “Reports” | “Reports”   | of 2 ▾  | |
| | a0000000  | a0000000    |         | |
| | 1440×900  | 720×900     |         | |
| +----------------------------------+ |
| | Items                            | |   group band
| | controls · count · relative      | |
| | [Q4 12]   | [Q1 2]      | —       | |
| | actions · count · relative       | |
| | [Q1 4]    | [Q1 4]      | —       | |
| | …                                | |
```

The "Pick 1 of 2" chooser, open, inside its ~110px column:

```
| [PICK 1 OF 2 ▾] |   44px, text may wrap
| a0000000        |   links, full column width, 44px
| “Reports”       |
| b1000000        |
| “Reports, …”    |
```

Region order: shell · breadcrumb · h1 · helper text · View options · legend · notice · member chooser · table (sticky short header row, then leaf rows by group).

What collapses: five member columns to three; the sideways region (gone); the sticky first column (gone: the leaf name becomes its own row); member headers to the viewport name; thumbnails to small images.

| Statement | Assertion |
|---|---|
| At most three members show at once in the phone and tablet layouts; there is no sideways region. | `viewport-compare.phone.three-members` |
| The URL parameter is `show`: a comma-separated list of one to three distinct member indexes in set order, 0-based (`show=0,2,3`). An invalid, empty or longer value falls back to the default. It is read at 1100px and under; above 1100 every member shows, as today, and `show` changes nothing. | `viewport-compare.phone.show-param` |
| The default when the URL has no valid `show`: the first three members in set order; if the origin member ("from here") is not among them, it replaces the third. | `viewport-compare.phone.show-default` |
| The table renders every member, as today; the table carries `data-show="m0 m1 m2"` (tokens) and each member's cells `data-mi="m<i>"` (added by the view story), and CSS at 1100px and under hides a member whose token is absent (one rule per index). | `viewport-compare.phone.show-one-dom` |
| The chooser is a `<details class="member-chooser">` above the table: summary "Showing 3 of 5 · Change members" (44px); its body a GET form with one checkbox per member (44px rows, labelled "desktop 1440×900", "half-window 720×900" …), the note "Pick up to 3", and a Show button. More than three ticked keeps the first three in set order and says so in the note. Hidden when the set has three members or fewer. | `viewport-compare.phone.member-chooser` |
| Each leaf name has its own full-width row (`th scope="row"`, spanning), with the members' values below it in up to three equal columns. | `viewport-compare.phone.leaf-row` |
| The member header row is sticky to the top and short: the viewport name only ("desktop", "half-window"), plus the "from here" tag and any stale or partial badge on a second line; the size moves into the Screen row's caption. | `viewport-compare.phone.short-headers` |
| No sticky first column. | `viewport-compare.phone.no-sticky-column` |
| Thumbnails are a row of small images, one per shown member, each at most the column's width and 10rem tall, aspect kept; the caption under each ("“Reports” · a0000000 · full page") wraps. | `viewport-compare.phone.thumb-row` |
| The switcher's chooser fits its ~110px column: a full-width 44px disclosure button whose visible text is "Pick 1 of n" and whose accessible name is "Pick 1 of n same-route states in <viewport size>" (the visible text starts the name); opened, its options are full-width 44px links (first 8 characters of the state id, then the title), wrapping anywhere. Picking writes `pick.<snapshotId>=<stateId>` as today. | `viewport-compare.phone.chooser-fits` |
| The switcher's "no match" state in the column: the icon and the full brief text "no same-route state in <viewport>", wrapping over as many lines as it needs, never cut; the values below read "—". "Not crawled": "<viewport>: not crawled", the same way. | `viewport-compare.phone.no-match-fits` |
| The legend moves into the context bar, after View options, at every width (brief rule (h); today it sits after the table). This is a listed desktop difference. | `viewport-compare.all.legend-in-bar` |
| In the phone layout the h1 reads "Same route" in the display face and the route follows on its own line in mono 0.8rem, wrapping anywhere, as State detail's route does; a 120-character route takes three lines (48px) instead of six display-face lines. | `viewport-compare.phone.h1-route-line` |
| At 390x844 on the fixture's `loaded` state, the top of the first leaf row (Screen) is less than 844px from the page top (measured on the designed page: 634px, 666px with the long route, 2.3). | `viewport-compare.phone.first-data-on-first-screen` |

Exceptions: none. Primary: `.notice[data-page-state], .compare-legend, .compare-table` (2.3).

Page states, phone:

| State | On the capture today | Phone layout | Assertion |
|---|---|---|---|
| Loaded | as above | as drawn | `viewport-compare.phone.state-loaded` |
| Not measured | the member's values read "not measured" (`viewport-compare/not-measured/phone/light/full.png`, page 390x2140; the table y 642-1876 as on the loaded capture) | the same words in its column | `viewport-compare.phone.state-not-measured` |
| Stale | "Re-measure needed: graph changed" in the member's header (`viewport-compare/stale/phone/light/full.png`, y 673-694; page 469 wide today) | the badge on the header's second line; page 390 wide | `viewport-compare.phone.state-stale` |
| Several matches | chooser and hint (desktop capture) | as stated above | `viewport-compare.phone.state-several` |
| No leaves chosen | "Choose columns to compare." | the sentence after the legend | `viewport-compare.phone.state-no-leaves` |

### 8.2 Tablet layout (768)

**Drawn against:** `viewport-compare/loaded/tablet/light/full.png` (view `viewport-compare`, page state `loaded`, size `tablet` 768x1024).

```
768 · Viewport compare (three members visible, no sideways region)
| ▸ Showing 3 of 5 · Change members                                     |
| LEAF (9rem) | DESKTOP 1440×900   | HALF-WINDOW 720×900 | TABLET 768×1024 |
|             | {from here}        |                     |                 |
| Screen      | [thumb ≤ 11rem]    | [thumb]             | [Pick 1 of 2 ▾] |
| controls    | [Q4 12 controls]   | [Q1 2 controls]     | —               |
```

| Statement | Assertion |
|---|---|
| At 768, three members are visible without scrolling the region: the leaf column 9rem and three member columns sharing the rest (about 190px each); no sideways region. | `viewport-compare.tablet.three-visible` |
| The same `show` parameter and chooser as the phone (both apply at 1100px and under). | `viewport-compare.tablet.show-chooser` |
| Thumbnails are at most 11rem wide (today 18rem); full headers with size stay. | `viewport-compare.tablet.thumbs-11rem` |
| No sticky column at 768 (nothing scrolls sideways). | `viewport-compare.tablet.no-sticky` |
| Chooser buttons and option links are 44px with a coarse pointer. | `viewport-compare.tablet.targets-44` |

Region order: shell · breadcrumb (full trail) · h1 (today's form, "Same route · /reports") · helper text · View options inline (identity line, scope, curves, Apply, Columns) with the legend at its end · page-state notice · member chooser ("Showing 3 of 5") · the table, three members, no sideways region.

What collapses: five member columns to three (the `show` choice); the sideways region and its sticky Leaf column go; thumbnails shrink to at most 11rem.

Exceptions: none; check 4 holds because nothing is sticky sideways.

Page states at 768 follow 8.1's table in the three-column table. `viewport-compare.tablet.page-states`

## 9. The half-window case (720x900, mouse; C15 `half-window`)

Seen on the capture: at 720 with a mouse today's UI already takes its phone rules: the App graph is one column and tabs and buttons are 44px (`app-graph/loaded/half-window/light/full.png`: top bar y 0-110, the snapshot tabs y 205-249, Fit y 533-577, the control panel y 346-618), and State detail is one column with a 955px page from the breadcrumb (`state-detail/loaded/half-window/light/full.png`).

| Statement | Assertion |
|---|---|
| The phone layout applies at 720 wide whatever the pointer, because layout keys on width: View options, cards, one member at a time, List / Map, the preview and viewer, three compare members. | `shell.half.phone-layout` |
| Target sizes apply at that width (720px and under): 44px and 8px apart, as on a phone. | `shell.half.targets-apply` |
| Hover exists, so the hover states of 1.11 show (they sit inside `@media (hover: hover)`). | `shell.half.hover-shown` |
| A `title` attribute counts as a way to read clipped text (check 10 at `half-window`); on touch it does not. | `shell.half.title-counts` |
| "Explore map" is not shown with a fine pointer; in the Map pane the canvas pans and zooms as on desktop. | `app-graph.half.no-explore-gate` |
| The viewer, the disclosures and the choosers behave as on the phone; the viewer's close control is still 44px. | `shell.half.same-controls` |
| Form controls keep 16px text (the width condition holds). | `shell.half.control-text-16` |

## 10. A neutral ramp for the chart viewer's digest score

The viewer's "Score" is the 0 to 100 digest score in fixed bins (`docs/chart.md:34`, `chart.scoreBins`, default `<20, 20-35, 35-50, 50-65, >=65`). It is neither a within-set rank nor a calibrated score, so it takes neither of rule (a)'s palettes (blue at OKLCH hue 255, orange at hue 50); today it uses a blue ramp (`src/viewer/shared.js:14`), which says "relative" in Ariadne's encoding. `viewer-fixes` replaces `PALETTE.light.bins` and `PALETTE.dark.bins` with these, in the graph, the legend, the PNG and SVG exports and the static SVG, labelled **"digest score (uncalibrated)"**.

The ramp is achromatic (OKLCH chroma 0): neutral grey, one lightness direction per mode, "more" always standing out more from the page. Surfaces are the Pantheon values the viewer takes in `viewer-fixes` (`--paper-raised`, `--paper`).

| Step (bin) | Light | Dark | Ink on the step |
|---|---|---|---|
| 1 (<20) | `#a7a7a7` | `#505050` | light `#1e2225` · dark `#ffffff` |
| 2 (20-35) | `#919191` | `#686868` | light `#1e2225` · dark `#ffffff` |
| 3 (35-50) | `#6f6f6f` | `#898989` | light `#ffffff` · dark `#14171a` |
| 4 (50-65) | `#505050` | `#a8a8a8` | light `#ffffff` · dark `#14171a` |
| 5 (>=65) | `#343434` | `#c7c7c7` | light `#ffffff` · dark `#14171a` |

The inks are rule (a)'s `--scale-ink-a` (steps 1-2) and `--scale-ink-b` (steps 3-5) for each mode. Checks, run as rule (a)'s were (WCAG 2 contrast; OKLab x 100 distances under the Machado 2009 simulation at full severity; the dataviz ordinal-ramp conditions: monotone lightness, adjacent ΔL ≥ 0.06, lightest end ≥ 2:1 on the surface, single hue):

| Check | Light | Dark |
|---|---|---|
| Text on fill, steps 1→5 | 6.66, 5.08, 5.02, 8.06, 12.45 | 8.06, 5.57, 5.14, 7.57, 10.64 |
| Fill on `--paper-raised`, steps 1→5 | 2.20, 2.89, 4.60, 7.38, 11.40 | 2.06, 2.98, 4.74, 6.98, 9.81 |
| Fill on `--paper`, weakest step | 2.03 | 2.23 |
| OKLab L, steps 1→5 | 0.728, 0.657, 0.542, 0.431, 0.325 | 0.431, 0.517, 0.630, 0.732, 0.830 |
| Adjacent ΔL (≥ 0.06) | 0.072, 0.115, 0.110, 0.106 | 0.086, 0.113, 0.102, 0.098 |
| Adjacent-step contrast, 1-2 … 4-5 | 1.31, 1.59, 1.60, 1.54 | 1.45, 1.59, 1.47, 1.41 |
| Smallest adjacent-step distance: normal / protan / deutan / tritan | 7.2 / 7.2 / 7.2 / 7.2 | 8.6 / 8.6 / 8.6 / 8.6 |

Reading the numbers: all text on fills is at least 5.02:1 (AA). Adjacent steps are 7.2 to 8.6 apart in every vision type, because a grey ramp is unchanged by the three simulations. As in rule (a), steps 1 and 2 are 2.0 to 3.0:1 against the page; accepted because the viewer prints the score in the panel and the legend names each bin, so no node depends on its fill. The neutral steps come within 6.0 to 10.1 of single steps of the blue and orange ramps (lightness overlaps); they differ by having no hue at all, by the label, and by never appearing on an Ariadne page beside those palettes. Assertion names for `viewer-fixes`: `viewer.all.digest-ramp-values`, `viewer.all.digest-ramp-label`.

## 11. The five proposed brief edits

Each is written into `brief.md` and marked "proposed"; nothing in the brief is approved by this addendum.

| # | Where in `brief.md` | The proposed change |
|---|---|---|
| 1 | Rule (g), the Loading row (line 263) | Skeletons become conditional: only where a measured wait is real (minimum of ten warm loads over one second), static, in the page below the id check, in a `role="status"` region; no `loading.tsx`. `error.tsx` and image placeholders are code regardless (planner decision 15). |
| 2 | View 1a (from line 366) | "Other snapshots" on home: the section the code already renders (`ui/app/page.tsx:71-125`, shown at `:165` when there are any) for snapshots outside any crawl set, now documented; on a phone it follows the table-to-card rule. |
| 3 | View 18a, the "No scores" state (line 778) | The stale line: without scores the node borders still carry coverage (line 767); "plain borders" is removed. The code follows line 767. |
| 4 | Rule (i), line 283 | One sentence: instant state changes (hover, pressed, selected) are not animation. |
| 5 | Rule (i), lines 281-282 | The pointer rule: 44 x 44 targets at 720px and under or with a coarse pointer; the layout stacks at 720px and under for any pointer (layout keys on width). |

Edits 4 and 5 sit on adjacent lines (281-283), so `git diff -U0` shows them as one hunk; the brief carries five separate "(proposed, mobile addendum)" markers, one per edit.

## 12. Desktop differences, hand-off and the assertion index

**Listed desktop differences** (for `mobile-foundation` criterion 9 and the view stories' "desktop unchanged" criteria): the identity line moves into the context bar's panel as its first row (1.7, three table views and App graph); Viewport compare's legend moves from after the table into the context bar (8.1); breadcrumbs wrap instead of widening the page (1.5); 44px targets with a coarse pointer at any width (1.2); on Flow detail the partial notice moves above the tiles and the engine note below the steps, the Difference tile gains the "About engine B" link, and the Flows set tab keeps the `curves` choice (7.1, the last a proposed change for the view stories); the context-bar controls sit inside the `<details>` element's unnamed group in the accessibility tree (1.7). Nothing else on desktop changes.

**Who builds what.** `mobile-foundation`: 1.1-1.6, 1.8's shared classes, 1.9-1.11, 1.13, 1.15, the `.view-options` classes of 1.7, C9 values of 2.1, `shell.*` assertions in `shell.spec.ts`. `mobile-states-table`, `mobile-flows-table`, `mobile-viewport-compare`, `mobile-app-graph`: the View options markup in their page files (1.7) and their sections. `mobile-state-detail`, `mobile-flow-detail`: their sections. `viewer-fixes`: section 10. `polish-non-motion`: 1.11 (pressed and hover) on the new phone components.

**Risks the reviewers should weigh.** (1) The 0.45 limit is a proposal (2.3); until `mobile-foundation` applies it with its test and known-failure files, check 11 judges at 0.40, where State detail (367px) and a two-line Flow detail (339px) fail with the 1.2 line height of 1.15; with today's 30px h1 lines App graph (342px) and Viewport compare with a long route (339px) fail as well, so until `mobile-foundation` lands 1.15 every budget is 6px a line worse. (2) State detail sits 13px under 0.45 on the fixture's deliberately long title (367 of 379.8); a title of five lines at 390 (about 165 characters) fails, and `visual-qa-mobile` reports any view within 24px. (3) The folded breadcrumb (1.5) shows only on focus; reviewers should confirm it reads as intended with a keyboard on a phone-width window (the 52px jump is listed for the owner below). (4) The Flow detail crop is placed after hydration (7.1); before it the thumbnail shows the image's top-left.

**For the owner at sign-off.** Points that are design choices rather than defects, for the owner to accept or change:

1. On the Flows table and Flow detail the breadcrumb is folded (1.5): when Tab enters it the page moves 52px down (its 44px row and the 8px gap appear), and 52px back up when focus leaves for the set tabs. No WCAG failure (design review round 2), but it is visible.
2. The phone h1 is set at line-height 1.2 (1.15), tighter than today's 1.5; the budgets in 2.3 rest on it. Until `mobile-foundation` lands it, every budget is 6px a line worse.
3. The chrome limit: 0.45 is proposed (2.3). Until `mobile-foundation` lands it, check 11 judges at 0.40: State detail on the fixture and a two-line Flow detail fail, and App graph too while the h1 has 30px lines (2.3).
4. Flow detail's phone tiles (7.1) are a compact two-column grid with smaller values; the engine captions keep the engine and version (brief rule (c)) and wrap to three lines at most.
5. The Flows set tab on Flow detail keeps the `curves` choice (7.1), a proposed change to the view stories that also shows on desktop.
6. The Flow detail thumbnail is a pointer-only link (`tabindex="-1"`, `aria-hidden`), with the named from-state link under it (7.1); the design review accepts it and notes one wrapping link as a possible later change.
7. The Flow detail crop is placed after hydration; before it the thumbnail shows the image's top-left (7.1).

### Assertion index

Shell and cross-cutting (51): `shell.all.phone-layout-condition`, `shell.all.tablet-layout-condition`, `shell.all.target-size-condition`, `shell.all.layout-keys-on-width`, `shell.tablet.targets-44-coarse`, `shell.all.hover-only-with-hover`, `shell.all.no-motion`, `shell.phone.topbar-two-rows`, `shell.phone.topbar-narrow`, `shell.phone.progress-tab-short`, `shell.phone.running-badge-folded`, `shell.phone.primary-tabs-44`, `shell.all.breadcrumb-wraps`, `shell.phone.breadcrumb-first-and-parent`, `shell.phone.breadcrumb-folded-under-set-tabs`, `shell.phone.breadcrumb-links-44`, `shell.phone.breadcrumb-single`, `shell.phone.tabs-wrap`, `shell.all.tabs-44-gap-8`, `shell.phone.section-tabs-rows`, `shell.phone.member-tabs-grid`, `shell.all.tab-current-not-colour`, `shell.phone.view-options-closed`, `shell.phone.view-options-summary`, `shell.phone.legend-outside-visible`, `shell.all.identity-line-in-bar`, `shell.tablet.view-options-inline`, `shell.all.view-options-supports-guard`, `shell.phone.view-options-no-request`, `shell.phone.one-dom-cards`, `shell.phone.card-values-labelled`, `shell.phone.cards-no-overflow`, `shell.phone.card-more-native`, `shell.phone.sort-select`, `shell.phone.card-palettes-kept`, `shell.phone.one-scroll-owner`, `shell.phone.viewer-own-scroll`, `shell.phone.sideways-regions-labelled`, `shell.all.edge-hint-shown`, `shell.all.edge-hint-static`, `shell.all.pressed-state`, `shell.all.pressed-solid`, `shell.all.toggled-not-colour`, `shell.all.selected-state`, `shell.all.hover-portunus`, `shell.phone.notice-before-primary`, `shell.all.touch-type`, `shell.phone.reflow-no-sideways`, `shell.phone.reflow-shell`, `shell.phone.reflow-grids`, `shell.phone.h1-line-height`.

Half-window (7): `shell.half.phone-layout`, `shell.half.targets-apply`, `shell.half.hover-shown`, `shell.half.title-counts`, `shell.half.same-controls`, `shell.half.control-text-16`, `app-graph.half.no-explore-gate`.

The per-view names are the ones in sections 3 to 8; the test step checks that all names in this file are unique and that each statement row has one.
