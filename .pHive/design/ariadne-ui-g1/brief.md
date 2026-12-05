# Design brief: Ariadne UI, Gate G1

| | |
|---|---|
| Topic | `ariadne-ui-g1` |
| Linked story | `ui-design-pass` (epic `ui-complexity-scoring`, step G1) |
| Source | plan-delegated, one `/design` pass for both epics |
| Surface kind | flow / multi-view app |
| Renditions | 1 |
| Status | Draft for the founder's two touchpoints (rendition choice, brief sign-off). `selected.txt` is not written yet. |
| Wireframe path taken | **Fallback.** `/usr/bin/frame0` is the Frame0 desktop app (Electron 31). With no display it exits with "Missing X server or $DISPLAY", and the `cli-anything-frame-zero` CLI is not installed. So there is no `wireframe.f0`. |
| Wireframe files | `wireframe.txt` (ASCII, every view) · `wireframes.html` (static low-fi page, no scripts) · `v1.png` (full-sheet render, 2568 × 8344) · `v1-views/NN-<id>.png` (one image per frame) |

## 1. Purpose and audience

Ariadne's UI is for a person judging how complex an app's UI is. Today that is the founder reviewing flayr; later it is anyone cleaning up a design.

They need to do five things:

1. Rank states, flows and features by any raw metric, per viewport (desktop, tablet, mobile) and per scope (above the fold or the whole page).
2. Open a state and see its full-page screenshot with control boxes drawn on it, plus the "why" behind every number.
3. Compare the same route across viewports.
4. Watch and steer long crawls.
5. Accept or reject suggested flows.

Until Epic 2 derives real anchors, there are no calibrated scores. Family and complexity columns read "not yet calibrated". Colour on raw values is a within-set rank, labelled "relative", and it must never look like a score.

## 2. Inputs, tools and gaps

- **Inputs read:** the story and its acceptance criteria; `structured-outline.md` (Gate G1, contracts C1–C11, Part 4 routes, phases 1d–4b, S1, S3); the vertical plan's 18-item list and Epic 2 steps 6a–6c and S2b; every `ui-*` story's acceptance criteria; `.pHive/CONTEXT.md`; the north star in `project-profile.yaml`; `/pantheon/code/portunus/ui/app` (globals.css, Console, DetailDrawer, the badge components).
- **Tool discovery:** Frame0 CLI absent (see the table above). Playwright 1.63 from `/pantheon/code/portunus/ui/node_modules` with Chromium from `/pantheon/scratch/ms-playwright` rendered `v1.png`. No image-generation tool was needed.
- **Brand gap:** `.pHive/brand/brand-system.yaml` does not exist. This brief uses Portunus's tokens as the Pantheon baseline and adds only what Ariadne needs (two data palettes, text-safe colour variants). Ariadne has no logo, accent or voice of its own yet. A later `/brand-system` pass can replace the baseline without changing any layout here.
- **Contrast gap in the baseline (new finding):** several Portunus light-mode colours fail WCAG AA when used for text, and every Ariadne UI story requires zero axe violations. Section 3 lists the measured ratios and the text-safe variants Ariadne uses instead.
- **Crawl set page has no owner in the stories:** `ui-measure-action` and `ui-features-view` both extend `ui/app/sets/[setId]/page.tsx` "from `ui-crawl-sets-list`", but that story's file list does not create it. This brief designs the page (view 1b) and assigns it to `ui-crawl-sets-list`; the story needs that file added.
- **Snapshots outside a crawl set:** the home view lists crawl sets only (story `ui-crawl-sets-list`). A single snapshot crawled without a set has no entry point in the UI. This brief does not add one; it is listed in section 8 for the founder.

## 3. Visual language (Pantheon baseline)

Ariadne copies Portunus's look: a flat grey "paper" page, raised panels with hairline borders, square corners, uppercase monospace labels, a brass accent for actions and focus, and verdigris for selection and side panels.

### 3.1 Tokens taken from Portunus unchanged

| Token | Light | Dark | Use |
|---|---|---|---|
| `--paper` | `#eaecec` | `#14171a` | page background |
| `--paper-raised` | `#f4f5f5` | `#1b1f22` | panels, tables, topbar |
| `--ink` | `#1e2225` | `#e7e9ea` | body text (13.5–14.8:1) |
| `--ink-soft` | `#454c51` | `#b6bcc0` | secondary text (7.4–9.4:1) |
| `--hair` | `#c7cdd0` | `#30363b` | decorative dividers only |
| `--brass` | `#a8783a` | `#c99a5c` | focus ring, active-tab underline, button border |
| `--verdigris-soft` | `#dbe6e3` | `#202b29` | selected row, right-panel background |
| `--ok-bg` `--warn-bg` `--request-bg` `--neutral-state-bg` `--crit-bg` | as Portunus | as Portunus | badge backgrounds |
| `--font-display` / `--font-body` / `--font-mono` | as Portunus | | page titles / text / labels and data |

Dark mode follows Portunus: it switches on the OS setting (`prefers-color-scheme`), with no theme switcher. "Default theme only" (a locked decision) means no theming work beyond this.

### 3.2 Where Ariadne departs from Portunus, and why

Measured with WCAG 2 contrast. AA needs 4.5:1 for text and 3:1 for control boundaries and focus rings.

| Portunus usage (light) | Measured | Ariadne token | Value | Measured |
|---|---|---|---|---|
| `--steel` text on raised / paper | 4.29 / 3.95 | `--steel-text` | `#5a636c` | 5.60 / 5.15 (4.78 on verdigris-soft) |
| `--brass` text on raised / paper | 3.55 / 3.27 | `--brass-text` | `#7d5622` | 5.96 / 5.49 |
| `--verdigris` text on raised | 4.44 | `--verdigris-text` | `#3c665f` | 5.90 (5.05 on verdigris-soft) |
| `--ok` on `--ok-bg` | 3.74 | `--ok-text` | `#2c6449` | 5.79 |
| `--warn` on `--warn-bg` | 2.67 | `--warn-text` | `#7a5510` | 5.42 |
| `--request` on `--request-bg` | 4.12 | `--request-text` | `#2f5a8c` | 5.62 |
| `--neutral-state` on its bg | 3.03 | `--neutral-text` | `#565e65` | 5.27 |
| `--crit` on `--crit-bg` | 4.28 | `--crit-text` | `#9a342c` | 5.68 |
| `.btn.solid`: raised text on brass | 3.55 | white on `--brass-text` | `#ffffff` on `#7d5622` | 6.51 |
| `.field` border `--steel-faint` on raised | 1.71 | border `--steel` | `#6b7580` | 4.29 |

In dark mode Portunus's own values pass (steel 4.91 on raised; status colours 5.4–7.0 on their backgrounds). One exception: steel on verdigris-soft is 4.31, so dark `--steel-text` is `#98a1a8` (6.32 on raised, 5.56 on verdigris-soft).

`--brass` stays as the focus ring and border colour: 3.55:1 on raised, 3.27:1 on paper, 3.04:1 on verdigris-soft, which meets the 3:1 rule for non-text.

Other departures:

- **Type floor.** Portunus sets labels at 0.62rem (about 9 px). Ariadne's smallest text is 0.75rem (about 11 px); data cells are 0.8rem.
- **Real tables.** Portunus builds its list from grid-styled buttons. Ariadne's data views are `<table>` elements with `<th scope>`, `<caption>` and `aria-sort`, styled to look the same.
- **One h1 per page.** The topbar name "Ariadne" is not a heading. The page title is the h1.
- **Icons.** Inline SVG (Lucide names are given per badge), `aria-hidden`, always next to a text label. The wireframes use text glyphs as stand-ins.

## 4. Cross-view rules

These apply to every view in both epics.

### (a) Two palettes: "relative" and "score"

**What each one means.**

- **Relative** is the pre-calibration colour. For one leaf, at one viewport class and one scope, it is that subject's within-set quantile, cut into five equal bins (Q1 = lowest fifth, Q5 = highest fifth). It is a rank inside this crawl set. It is always labelled "relative".
- **Score** is the calibrated 0–1 complexity score from a selected curves version, cut into five bins (0–0.2, 0.2–0.4, 0.4–0.6, 0.6–0.8, 0.8–1). It is used only for cells whose leaf is `calibrated`, and for family and complexity cells that have a score.

**Hex values.** These are the values `ui-scaffold-guards` puts in `ui/app/globals.css`.

| Token | Bin | Light | Dark |
|---|---|---|---|
| `--relative-q1` | Q1 | `#7caae5` | `#195090` |
| `--relative-q2` | Q2 | `#5c93d9` | `#2e69b2` |
| `--relative-q3` | Q3 | `#2f70bf` | `#4f8bd6` |
| `--relative-q4` | Q4 | `#115096` | `#77abec` |
| `--relative-q5` | Q5 | `#013368` | `#a5cafb` |
| `--score-1` | 0–0.2 | `#e3905f` | `#7c3e15` |
| `--score-2` | 0.2–0.4 | `#d47539` | `#a24e10` |
| `--score-3` | 0.4–0.6 | `#ae520a` | `#cb6d30` |
| `--score-4` | 0.6–0.8 | `#813a02` | `#e88e59` |
| `--score-5` | 0.8–1 | `#552400` | `#fdb48c` |
| `--scale-ink-a` | text on steps 1–2 | `#1e2225` | `#ffffff` |
| `--scale-ink-b` | text on steps 3–5 | `#ffffff` | `#14171a` |

The two `--scale-ink-*` tokens are an addition to the ten fill tokens the stories already name. They are not palette colours; they are the text colours that sit on the fills. `ui-scaffold-guards` defines them alongside the palettes.

Each palette is one hue (blue at OKLCH hue 255°, orange at 50°) with lightness stepping in one direction. In light mode low is light and high is dark. In dark mode low is dim and high is bright, so "more" always means "stands out more from the page".

**How the two are kept apart.** Hue alone is not relied on. Four things differ at once:

| | Relative | Score |
|---|---|---|
| Hue | blue | orange |
| Shape | square-cornered chip | round pill (the Portunus state-pill shape) |
| Text in the mark | quintile tag `Q1`–`Q5` plus the raw value and unit | a 0–1 number with two decimals |
| Label | `relative` tag in the column header and legend | `score` and `basic average` |

A calibrated raw-leaf cell shows the raw value as plain text and the score pill next to it. A cell with no value (n/a, failed, not measured) has no fill: a dotted outline and the words.

**Legend.** `ScoreScale` renders the legend. Every view that shows either palette shows the matching legend in its context bar, and both when both palettes are on screen:

- First line, exactly: `relative (within-set quantile, not a score)`, with the five chips Q1–Q5. Second line: "Q1 lowest fifth … Q5 highest fifth", then what it was computed over (for example "desktop class · above the fold"). On the compare and flows views the first line is `relative within each viewport`.
- `score (basic average)`, with the five pills, then "0.1 = simple anchor · 0.5 = typical anchor · curves: `<version>`".
- "no value" with the dotted sample.

**Checks run.** Contrast is WCAG 2. Colour-vision distances are Euclidean in OKLab × 100 under the Machado 2009 simulation at full severity. Ramps were also run through the dataviz ordinal-ramp validator (monotone lightness, adjacent ΔL ≥ 0.06, lightest end ≥ 2:1 on the surface, single hue): all four ramps pass against both surfaces of their mode.

| Check | Relative light | Score light | Relative dark | Score dark |
|---|---|---|---|---|
| Text on fill, steps 1→5 | 6.67, 5.06, 5.01, 8.04, 12.54 | 6.42, 4.89, 5.24, 8.27, 12.82 | 8.10, 5.56, 5.14, 7.56, 10.66 | 8.21, 5.78, 4.94, 7.23, 10.35 |
| Fill on `--paper-raised`, steps 1→5 | 2.20, 2.90, 4.59, 7.36, 11.48 | 2.28, 3.00, 4.79, 7.57, 11.73 | 2.05, 2.99, 4.74, 6.97, 9.83 | 2.02, 2.87, 4.56, 6.67, 9.55 |
| Fill on `--paper`, weakest step | 2.03 | 2.10 | 2.22 | 2.19 |
| Smallest adjacent-step distance: normal / protan / deutan / tritan | 7.6 / 7.2 / 7.9 / 7.3 | 7.3 / 8.2 / 7.0 / 7.3 | 8.8 / 9.1 / 8.8 / 8.6 | 8.9 / 7.5 / 9.0 / 9.2 |

| Relative against score, closest pair of any two steps | Normal | Protanopia | Deuteranopia | Tritanopia |
|---|---|---|---|---|
| Light | 18.6 | 16.4 | 17.5 | 16.0 |
| Dark | 17.6 | 15.1 | 16.3 | 17.9 |

Reading the numbers:

- All text on fills is at least 4.89:1 (AA).
- The two palettes never come closer than 15.1 to each other under any of the three deficiencies. A distance of 15 is the bar the validator sets for "easy to tell apart" with full colour vision, so the palettes stay distinct for colour-blind readers too.
- Steps 1 and 2 of each ramp are 2.0–3.0:1 against the page, below the 3:1 a stand-alone graphic would need, and adjacent steps are 7–12 apart. That is accepted because no cell depends on its fill: the Q tag or the score number is always printed in the mark. Colour is the quick read; text is the record.

**Where colour is not allowed.** The Priorities editor and the Suggestions panel use neither palette. Crawl progress, Features and App overview show counts and ratios as text; if a later story adds colour to those numbers it may only use the relative palette with its label and legend, never the score palette.

### (b) Column picker and the limit of 7 information groups

`ColumnPicker` is one component used by the States table, Viewport compare, the Flows table and, in single-select mode, the graph's "Colour by".

- **Grouped by family.** Leaves are listed under their family from the leaf registry, each family a collapsible group with a "k of n" count. Fixed groups sit outside the families: the identity group (always shown) and Scores (family columns plus complexity).
- **Presets** apply in one click and can be edited afterwards:

| Preset | Applies to | Columns |
|---|---|---|
| Overview | States table, Compare | `items.controls`, `items.actions`, `items.inputs`, `items.links`, `groupings.clusters`, `groupings.landmarks`, Scores |
| Items | States table, Compare | every Items leaf, Scores |
| Structure | States table, Compare | every registered Groupings, Levels and Connectivity leaf, Scores |
| Flows | Flows table (its default) | status, `path.steps`, `path.clicks`, `path.typing`, `path.seconds`, Scores; the other `path.*` leaves and "B seconds" are optional |

  All four presets are listed in every picker. A preset whose leaves are at another level is shown disabled with a reason and a link: on the States table, Flows reads "Flows columns are per flow: open the Flows table".
- **Information group** means one of: the identity group, one family with at least one visible column, the Scores group, or (Epic 2) the People group. In the Flows table each viewport member's column block is one group.
- **Limit.** At most 7 groups show at once. The picker shows "k of 7 groups shown". At 7, every control that would add an eighth is disabled with the visible text "7 groups shown. Remove a group to add another." Epic 1 has five families, so identity + 5 + Scores is exactly 7.
- **Non-table views** follow the same limit: no page shows more than 7 distinct groups of information. Each view section below lists its groups.
- Column choice lives in the URL (`cols=`), so a view can be shared.

### (c) Calibration wording

These strings are fixed. They are never abbreviated, and never replaced by a blank, a dash or a zero.

| Situation | Text |
|---|---|
| Leaf with no anchor in the selected curves, or no curves selected | `uncalibrated` |
| Family or complexity with no score because nothing is calibrated | `not yet calibrated` |
| Family nulled by a failed leaf | `failed leaf` |
| Family with no applicable leaves | `no applicable leaves` |
| Any family or complexity score | the number plus the tag `basic average` |
| Complexity over a subset of families | `k of n families`, with the left-out families named |
| Leaf not applicable | `n/a (not counted)` |
| Leaf that threw during measure | `failed` plus designed text, never the raw error |
| Leaf newer than the scores file | `not measured` |
| Informational leaf | `not averaged` |
| Curves selector while no versions exist | single option `none (uncalibrated)` |
| Whole-scope leaf shown under a fold or page view | tag `whole` |
| Predicted time | `<n.n> relative/predicted (<engine> <version>, <preset>)`, never a bare "s" |

### (d) ScreenshotOverlay encoding

`ScreenshotOverlay` draws boxes over a full-page screenshot. Boxes are page coordinates, placed as percentages of `Screenshot.width` and `height`.

- **Never colour alone.** Every kind inside a layer has its own outline style. All outlines are one ink colour. Allowed styles (the pinned layer API): `solid`, `dashed`, `dotted`, `double`, `hatched`.
- **Readable on any pixels.** Every stroke is 2 px ink (`#1e2225`) with a 1 px white halo on both sides (4 px double for the `double` style). Ink against white is 16:1, and for any screenshot colour at least one of the two is 3.9:1 or better. The focus ring is 3 px brass with a white halo (brass on white 3.88:1).
- **Controls layer (Epic 1):** link = solid; action = dashed; input = dotted; risky = double outline plus 45° hatched fill. Hidden controls are not drawn and appear in the list marked "hidden".
- **Keyboard-focusable boxes.** Each box is a `<button type="button">`. Tab order is reading order (top, then left). Its accessible name is its label, for example `action: button "Start free trial"`. Enter or Space selects it.
- **Parallel text list.** Beside the image, one list section per visible layer holds the same items in the same order, including the ones not drawn. Selecting a box marks its row `aria-current="true"` and scrolls it into view. Activating a row focuses and selects its box. The view is fully usable from the list alone.
- **Legend per layer.** Each layer shows its own legend: a style sample and a word for every kind.
- **Layers are toggled by checkboxes.** Each has a letter (C controls, A accessibility, K contrast) shown on its box tags (C1, C2 …) and list rows, so a box's layer is readable without colour when several layers are on.
- **Fold line.** A full-width 2 px dashed ink line with a white halo at `viewport.height`, with the text tag "fold · 900 px (viewport height)". A "Jump to fold" button scrolls to it.
- **Image.** Alt text names the viewport and the state title. The image sits in a scroll region with `tabindex="0"` and a label, with "Fit width" and "100 %" zoom. Crawled text is always rendered as text nodes.

### (e) Viewport switcher states

`ViewportSwitcher` is labelled "Same route in other viewports". It never says "same state".

| State | Rendering |
|---|---|
| Current member | "desktop 1440×900 · this view", `aria-current="true"`, not a link |
| Match (exactly one) | one link: viewport name and size, opening that member's state |
| No match | text with an icon, no link: "no same-route state in `<viewport>`", for example "no same-route state in mobile" |
| Several matches | a chooser: disclosure button "`<viewport>` · n same-route states" opening a list of links (title, dialogs or tabs, first 8 characters of the state id) |
| Member not crawled | text: "`<viewport>`: not crawled" |
| Snapshot outside a crawl set | the switcher is not rendered |

Helper text under the heading: "Same route, not the same state: a route can render differently per viewport."

### (f) Long actions

Measure, enqueue (start or resume), cancel, and Epic 2's derive and accept all run as jobs in the jobs registry (C9). One hook (`useJob`) and one component (`JobProgress`) render them everywhere, in two sizes: inline under the button that started the job, and full on `/jobs/[id]`.

| State | Driven by | Label (icon + text) | Message | Action |
|---|---|---|---|---|
| Idle | no job | button only: "Measure", or "Re-measure" when scores exist | the stale reason, if any | start |
| Queued | `state: queued` | Queued (clock) | "Waiting to start." For crawl jobs: "Position n in the queue." | Cancel |
| Running with progress | `state: running` | Running (play) | phase, "done of total" with a progress bar; when `total` is null, "n states explored · frontier m" and an indeterminate bar | Cancel |
| Cancel requested | `running` and `cancelRequested` | Cancel requested (circle-dashed) | "Stopping after the current step." | Cancel shown disabled |
| Cancelled | `state: cancelled` | Cancelled (square) | "You cancelled this job. Nothing partial was saved." | Run again |
| Done | `state: done` | Done (check) | "Finished in n s." The page refreshes its data. | none |
| Failed | `state: failed` + `error.code` | the code's title below (alert-triangle) | the code's message below | the code's action |

One message per `JobErrorCode`. The UI shows only these texts. It never shows `error.message`, stderr or a stack trace.

| Code | Title | Message | Action |
|---|---|---|---|
| `stale-graph` | Snapshot changed during the run | The crawl wrote new states while this job was reading the snapshot. Nothing was saved. Run it again when the crawl chunk has finished. | Run again |
| `lock-held` | Another crawl holds the lock | Only one crawl runs on this machine at a time, and one is running now. This job did not start. | See Crawl progress |
| `invalid-config` | Config or snapshot failed validation | Ariadne could not use the config or snapshot files for this job. Nothing ran. The job log has the details. | Copy log path |
| `not-found` | Not found | The snapshot, crawl set or item this job refers to no longer exists. It may have been deleted or renamed. | Back to Crawl sets |
| `running` | Already running | A job for this is already queued or running, or the job limit is reached. No second job was started. | Open the running job |
| `cancelled` | Cancelled | You cancelled this job. Nothing partial was saved. | Run again |
| `crashed` | Job stopped unexpectedly | The job's process ended before it finished. A crawl can resume from its last checkpoint; a measure can be run again. | Run again (measure) or Resume (crawl) |
| `internal` | Something went wrong in Ariadne | An unexpected error stopped the job. Nothing partial was saved. The job log has the details. | Copy log path |

"Copy log path" copies `jobs/<id>.log` (relative to `ARIADNE_HOME`); the log itself is never rendered.

The same table serves quick CLI writes that return an error envelope without a job (priorities, accept, reject): the code's title and message appear inline next to the control.

Accessibility for every job state: the label is icon plus text; the progress bar is `role="progressbar"` with `aria-valuenow` and `aria-valuemax` (or `aria-valuetext` when there is no total); state changes are announced once through an `aria-live="polite"` region and progress ticks are not; Cancel keeps focus when it becomes disabled.

### (g) Page states every view must cover

| State | Pattern |
|---|---|
| Empty | A sentence saying what is missing and the CLI command that produces it. No illustration. |
| Loading | Pages are server-rendered from local files. (proposed, mobile addendum: skeletons become conditional) A view shows a skeleton only where its measured wait is real (the minimum of ten warm loads is over one second): a static skeleton (grey rows in the final layout, no shimmer) rendered in the page below the id check, so an unknown id still reaches the 404, inside a `role="status"` region with hidden text "Loading `<view>`…"; no route gets a `loading.tsx`. `error.tsx` and image placeholders are built regardless. After a write, the changed region gets `aria-busy="true"` until the refresh lands. |
| Error | A route-level error panel: "Could not read `<artifact>`", a designed cause, and Retry. A version mismatch reads "Re-measure needed" or "Re-derive needed", not an error. Unknown or malformed ids go to the 404 page: "Nothing here: no `<thing>` with this id in the runs root", with a link to Crawl sets. |
| Partial coverage | A notice at the top: "Partial crawl. n complete · n partial · n unexplored." plus what is provisional. Structural values also carry the coverage icon and word per row. |
| Stale | The "Stale scores" badge with its reason: "graph changed", "measure config changed", "measure version changed" (each needs a re-measure), or "new leaves available" (values still valid; new leaves read "not measured"). Old values stay visible. From 3a the badge sits next to a Re-measure button. |

### (h) Shared context and URLs

- **Context bar.** Views that show measurements carry one bar under the title, in this order: member tabs (viewport name and size), scope (radio group: "Above the fold" / "Whole page"), curves selector, Columns, view toggles, then the legend on the right.
- **Everything in the bar is a URL parameter** (`member`, `scope`, `curves`, `cols`, `sort`, plus view-specific ones), so any view can be shared and survives a reload.
- **Scope wording.** The UI says "Above the fold" and "Whole page". The ids `fold`, `page` and `whole` appear only as small tags in leaf rows.
- **Words.** Use the terms in `.pHive/CONTEXT.md`: state, route, crawl set, member, snapshot, leaf, family, complexity, coverage, flow, feature. "Depth" is always "discovery depth"; "levels" is the scored shortest path.

### (i) Accessibility baseline

- WCAG 2.1 AA, with zero axe violations (tags wcag2a, wcag2aa, wcag21a, wcag21aa) on every page in every designed state.
- Everything works by keyboard. Focus is always visible: 2 px brass outline, 2 px offset.
- Landmarks: skip link, `banner`, `nav` (Primary), `nav` (Breadcrumb), `main`, `complementary` for the right panel.
- Sortable headers are buttons inside `<th aria-sort>`. Wide tables sit in a labelled, focusable scroll region with a sticky first column.
- Click targets are at least 24 × 24 CSS px; 44 × 44 at 720 px wide and under, or with a coarse pointer at any width (proposed, mobile addendum: the pointer rule, this line and the next; target size keys on width or `pointer: coarse`, layout keys on width).
- At 720 px wide and under the layout stacks (as Portunus does) and the right panel moves under the main content, for any pointer.
- Nothing animates beyond the progress bar. `prefers-reduced-motion` stops that too. Instant state changes (hover, pressed, selected) are not animation (proposed, mobile addendum).
- Status is never colour alone: every badge is an icon plus a word.

### (j) Badge vocabulary (`Badges`)

| Group | Badges (Lucide icon) |
|---|---|
| Crawl set | Running (play) · Unfinished crawl (circle-dashed) · Stale scores: `<reason>` (refresh-cw) · Not measured (circle) |
| Member crawl status | pending · running · complete · interrupted · budget-exhausted (plain words) |
| Coverage | complete (circle filled) · partial (circle half) · unexplored (circle outline) |
| Walkthrough | Reached (check) · Not found (x) · Pending (ellipsis) |
| Flow | resolved (check) · not found (x); kind tags: config, joined, accepted suggestion, auto |
| Suggestion | New · Accepted (check) · Rejected (x) |
| Job | the states in rule (f) |
| Calibration | the tags in rule (c) |

"Running" replaces "Unfinished crawl" while an active job targets the set.

## 5. Route map (Epic 1 views)

Routes are the outline's Part 4 routes. Three are additions or confirmations, marked ★: Part 4 lists their files loosely or not at all, and stories already use them.

| G1 item · view | Story | Next.js route | Page file under `ui/app/` | Components |
|---|---|---|---|---|
| Shell | `ui-scaffold-guards` | every route | `layout.tsx` | Badges, JobProgress (running-jobs indicator) |
| Job progress page ★ | `ui-scaffold-guards` | `/jobs/[id]` | `jobs/[id]/page.tsx` | JobProgress, Badges |
| 1 · Crawl sets list | `ui-crawl-sets-list` | `/` | `page.tsx` | Badges |
| 1 · Crawl set page ★ | `ui-crawl-sets-list` (hub), `ui-measure-action` (button) | `/sets/[setId]` | `sets/[setId]/page.tsx` | Badges, JobProgress |
| 1 · Minimal states index (until 3a) | `ui-crawl-sets-list` | `/snapshots/[id]/states` | `snapshots/[id]/states/page.tsx` | Badges |
| 2 · State detail | `ui-state-detail` | `/snapshots/[id]/states/[stateId]` | `snapshots/[id]/states/[stateId]/page.tsx` | ScreenshotOverlay, ViewportSwitcher, MetricTree, ScoreScale, Badges |
| 3 · Viewport switcher | `ui-viewport-switcher` | on State detail | same file | ViewportSwitcher |
| 3 · Viewport compare ★ | `ui-viewport-compare` | `/sets/[setId]/compare?snapshot=&state=` | `sets/[setId]/compare/page.tsx` | ViewportSwitcher, ColumnPicker, ScoreScale, Badges |
| 4 · Metric tree panel | `ui-metric-tree-panel` | on State detail | same file as item 2 | MetricTree, ScoreScale, Badges |
| 5 · States table | `ui-states-table` | `/snapshots/[id]/states` | `snapshots/[id]/states/page.tsx` | ColumnPicker, ScoreScale, Badges, JobProgress |
| 5 · Measure / re-measure | `ui-measure-action` | on the States table and the Crawl set page | those two files | JobProgress, Badges |
| 6 · App overview | `ui-app-overview` | `/snapshots/[id]/overview` | `snapshots/[id]/overview/page.tsx` | ScoreScale, Badges |
| 7 · Crawl progress and queue | `ui-crawl-progress` | `/progress` | `progress/page.tsx` | JobProgress, Badges |
| 8 · Priorities editor | `ui-priorities-editor` | `/targets/[target]/priorities` | `targets/[target]/priorities/page.tsx` | Badges |
| 9 · Features table | `ui-features-view` | `/sets/[setId]/features?member=` | `sets/[setId]/features/page.tsx` | Badges |
| 10 · Flows table | `ui-flows` | `/sets/[setId]/flows` | `sets/[setId]/flows/page.tsx` | ColumnPicker, ScoreScale, Badges |
| 10 · Flow detail | `ui-flows` | `/sets/[setId]/flows/[flowId]` | `sets/[setId]/flows/[flowId]/page.tsx` | ScreenshotOverlay, ScoreScale, Badges |
| 10 · Engine A/B columns | `ui-engine-ab` | on both flows routes | those two files | ColumnPicker, ScoreScale, Badges |
| 11 · Suggestions panel | `ui-suggestions-panel` | `/sets/[setId]/suggestions` | `sets/[setId]/suggestions/page.tsx` | Badges |
| 12 · Control-box overlay layer | `ui-state-detail` | on State detail | same file as item 2 | ScreenshotOverlay |
| 18 · App graph view | `ui-graph-view`, `ui-graph-color-filter` | `/graph/[id]` | `graph/[id]/page.tsx` | ScoreScale, ColumnPicker (single-select), Badges |

API routes (unchanged from Part 4): `api/screenshot/[snapshot]/[state]`, `api/jobs/[id]`, `api/measure`, `api/queue`, `api/priorities`, `api/flows`.

Navigation:

- **Primary** (topbar): Crawl sets (`/`), Progress (`/progress`, with a running count).
- **Set tabs** on `/sets/[setId]` and its children: Members · Features · Flows · Suggestions · Priorities (links to the target's editor).
- **Snapshot tabs** on `/snapshots/[id]/…` and `/graph/[id]`: States · App overview · Graph.
- **Breadcrumb** on every page below the home view: Crawl sets › set › member › view › item.

## 6. Views

Each view lists its layout, components, information groups, states, interactions, and keyboard and accessibility notes. "States" refers to the patterns in rule (g) unless it says otherwise.

## Shell — App shell (`ui-scaffold-guards`)

**fidelity: full** · every route · wireframe frame `shell`

- **Layout.** Topbar on `--paper-raised`: eyebrow "Pantheon", the name "Ariadne", primary tabs, then on the right a running-jobs indicator ("1 job running", links to Progress) and a "loopback only · 127.0.0.1:3200" tag. Below it: breadcrumb, page title row (h1, badges, page actions on the right), section tabs, context bar, then main content with an optional right panel 22–35rem wide.
- **Components.** Badges, JobProgress (the indicator reads `listJobs({ active: true })`).
- **Information groups.** Shell chrome is one group; pages add theirs.
- **States.** Empty: no running jobs, the indicator is hidden. Loading and error: rule (g). The host guard's 403 and the 404 are plain pages: one sentence and a link home. Partial and stale: n/a.
- **Interactions.** Tabs are links. The indicator refreshes with the page (GET re-render), not with its own polling.
- **Keyboard and accessibility.** Skip link first. The active primary and section tab has `aria-current="page"`. Tab order follows the visual order above.

## Shell — Job progress page (`ui-scaffold-guards`)

**fidelity: full** · `/jobs/[id]` · wireframe frames `job` and `v5b`

- **Layout.** Breadcrumb "Progress › Job `<id>`". Title: job kind and its target. A full-size JobProgress panel. A facts table: kind, queued, started, finished, exit code, last run (the run id as a link to that snapshot's States).
- **Components.** JobProgress, Badges.
- **Information groups.** Title, progress, facts (3).
- **States.** All of rule (f): queued, running with progress, cancel requested, cancelled, done, and each of the eight error codes. Unknown or malformed id: 404. Loading: skeleton. Stale and partial: n/a.
- **Interactions.** Polls once a second while queued or running and stops at a terminal state. Cancel sends one POST and the button becomes "Cancel requested" (disabled).
- **Keyboard and accessibility.** Rule (f)'s notes. The page title includes the state, so a tab switch tells the user what happened.

## Item 1 — Crawl sets list

### View 1a: Crawl sets list (`ui-crawl-sets-list`)

**fidelity: full** · `/` · wireframe frame `v1a`

- **Layout.** h1 "Crawl sets" and a count. One panel per crawl set, newest first. Panel header: target, role, mode tag, created time, set badges, "Open set". Panel body: a members table with one row per viewport: viewport name, class and size; crawl status; states; coverage counts (complete, partial, unexplored, each icon plus number); chunks completed; scores status; a "States" link.
- **Other snapshots (proposed, mobile addendum: documents what `ui/app/page.tsx` already renders).** After the crawl sets, a section "Other snapshots" with a count lists the snapshots that belong to no crawl set, newest first, one row each: snapshot id; target · role; viewport name and class; crawl status; states; coverage counts; scores status; the snapshot's links. It is absent when there are none. On a phone its table follows the addendum's table-to-card rule.
- **Components.** Badges.
- **Information groups.** Per set: identity, badges, members table (3).
- **States.**
  - Empty: "No crawl sets yet. Run `ariadne crawl --config configs/<target>.json --viewports desktop,tablet,mobile`, then reload."
  - Loading and error: rule (g). A set whose `set.json` cannot be read is listed with "Could not read this set" in place of its table, and the others still render.
  - Unfinished: "Unfinished crawl" on the set; a member not yet crawled shows "pending" and dashes.
  - Running: "Running" replaces "Unfinished crawl".
  - Stale: "Stale scores" on the set; the affected member shows "Stale: `<reason>`".
  - Not measured: a crawled member with no scores shows "Not measured".
  - Partial coverage: the coverage counts are the display; no extra notice here.
- **Interactions.** None beyond links. No sorting, filtering, Measure button or scores here.
- **Keyboard and accessibility.** Each panel is a `<section>` with its heading; each table has a caption naming the set. Coverage icons have text equivalents ("212 complete").

### View 1b: Crawl set page (`ui-crawl-sets-list`, extended by `ui-measure-action`)

**fidelity: full** · `/sets/[setId]` · wireframe frame `v1b`

- **Layout.** Title: target and role, set badges, actions "Re-measure set" (from 3a) and "Resume crawl" (from 2b; opens Crawl progress with the set chosen). Set tabs. Fact tiles: mode, config path (text), breakpoints when the set used `auto`. Members table as in 1a, with an "Open" column: States · App overview · Graph.
- **Components.** Badges, JobProgress (inline under "Re-measure set").
- **Information groups.** Title and actions, facts, members table (3).
- **States.** As 1a, plus the job states of rule (f) under the Measure button. Unknown set id: 404.
- **Interactions.** Links, and the two actions.
- **Keyboard and accessibility.** As 1a.

### View 1c: Minimal states index (`ui-crawl-sets-list`, replaced by item 5)

**fidelity: full** · `/snapshots/[id]/states` until 3a

- **Layout.** One plain table: route (link to State detail), title, dialogs, discovery depth, control count, coverage. No colour, scores, sorting or picker.
- **States.** Empty: "This snapshot has no states." Unknown id: 404. Others: rule (g).

## Item 2 — State detail with screenshot overlay and fold line (`ui-state-detail`)

**fidelity: full** · `/snapshots/[id]/states/[stateId]` · wireframe frame `v2`

- **Layout.** Two columns.
  - Title row: route and title as the h1, coverage badge, state id tag, "Compare viewports" (from 3b).
  - Left, flexible width: a toolbar (layer checkboxes, the legend of each visible layer, Fit width, 100 %, Jump to fold), then the screenshot in a scroll region with the overlay and the fold line.
  - Right, about 35rem: the viewport switcher (item 3), the items list for the visible layers, the facts panel, then the metric tree (item 4, from 3b).
- **Components.** ScreenshotOverlay, ViewportSwitcher, MetricTree, ScoreScale, Badges.
- **Information groups.** Title, switcher, screenshot, layers and legend, items list, facts, metric tree (7).
- **Facts shown.** Route, title, headings, dialogs, selected tabs, discovery depth, page height, control counts by kind, coverage, landmarks, step markers (the last two when present).
- **States.**
  - No screenshot: a placeholder "No screenshot for this state."; facts and the items list still render.
  - Empty layer: "No controls on this state."
  - Loading: skeleton for the panels, a grey block at the screenshot's aspect ratio. Error: rule (g); a broken image shows "Could not load the screenshot" and keeps the list.
  - Partial coverage: the coverage badge, and structural leaves in the tree carry the coverage word.
  - Stale: the tree shows the stale notice; the screenshot and facts are never stale.
  - Tall pages (PNG above 16,383 px): same layout; "Jump to fold" matters more.
- **Interactions.** Toggle layers. Select a box or a list row (they stay in sync). Zoom. Follow a switcher link. Crawled URLs are links only for http and https.
- **Keyboard and accessibility.** Rule (d). The right column comes after the screenshot in tab order; a "Skip to items list" link precedes the screenshot so keyboard users need not tab through every box.

## Item 3 — Viewport switcher and side-by-side compare

### View 3a: Viewport switcher (`ui-viewport-switcher`)

**fidelity: full** · on State detail · wireframe frame `v3a`

- **Layout.** A small panel at the top of State detail's right column: heading "Same route in other viewports", helper text, then one entry per crawl-set member in set order.
- **Components.** ViewportSwitcher.
- **States.** Exactly rule (e): current, match, no match, several matches, not crawled, and not rendered outside a set. Loading: one skeleton line per member. Error: "Could not work out same-route states" with Retry; the rest of the page is unaffected.
- **Interactions.** A match is one click. The chooser opens a list of links.
- **Keyboard and accessibility.** The chooser is a disclosure button (`aria-expanded`, `aria-controls`). Enter or Space opens it, arrow keys move between options, Escape closes it and returns focus to the button. Entries differ by text and icon, not colour.

### View 3b: Viewport compare (`ui-viewport-compare`)

**fidelity: full** · `/sets/[setId]/compare?snapshot=&state=` · wireframe frame `v3b`

- **Layout.** h1 "Same route · `<route>`". Context bar: scope, curves, Columns. One table: rows are leaves, columns are the set's members in set order. The first body row holds, per member, the screenshot thumbnail (a link to that state) or the switcher state for that member. The origin member is tagged "from here". The last rows are the family and complexity cells.
- **Components.** ViewportSwitcher (its three states inside the column headers), ColumnPicker, ScoreScale, Badges.
- **Information groups.** Title and context, one per member column (up to 5), legend (7 at most; beyond five members the columns scroll and the first stays sticky).
- **States.**
  - Match: thumbnail and values.
  - No match: the column shows "no same-route state in `<viewport>`" and dashes for values.
  - Several matches: the chooser sits above the thumbnail; picking writes `pick.<snapshotId>=<stateId>` to the URL and fills the column.
  - Not crawled: "`<viewport>`: not crawled".
  - Empty (no leaves selected): "Choose columns to compare."
  - Stale member: its column header carries the stale badge. Partial: its coverage badge.
  - Unknown set or state id: 404.
- **Interactions.** Preset or column changes apply to every column. No deltas and no cross-viewport colour scale.
- **Keyboard and accessibility.** Legend text: "relative within each viewport". Each thumbnail's alt text names the viewport and state title. Column headers are `<th scope="col">`, leaf names `<th scope="row">`.

## Item 4 — Metric tree panel (`ui-metric-tree-panel`)

**fidelity: full** · on State detail · wireframe frames `v4` and `v2`

- **Layout.** In State detail's right column, on the verdigris panel background. Top row: "Metric tree", the scope radio group, the curves in use. Then a three-level tree:
  1. Complexity: score pill or "not yet calibrated", the "basic average" tag, "k of n families" and the names of families left out.
  2. One row per family: a disclosure button, the family score or its reason from rule (c).
  3. Per family, a table of leaves: name, raw value with unit, scope tag (fold, page or whole), coverage where it applies, anchor ("log-normal · simple 8 · typical 25", or "no anchor in this version"), then the score pill or the rule (c) label. Excluded leaves stay in the table, tagged "excluded".
- **Components.** MetricTree, ScoreScale, Badges. The component takes any `ScoredSubject`, so Epic 2 can reuse it for a flow or the app without a redesign.
- **Information groups.** One (it is a single panel inside State detail's seven).
- **States.**
  - No curves: every leaf "uncalibrated", every family and complexity "not yet calibrated".
  - Curves selected: scores appear for anchored leaves; others are "uncalibrated" and "excluded".
  - Failed leaf: "failed" with the text "This leaf could not be measured. Re-measure; if it repeats, check the job log."; its family reads "failed leaf".
  - n/a leaf: "n/a (not counted)". Informational leaf: value plus "not averaged".
  - Not measured (no scores file): the panel reads "Not measured yet" with the Measure action.
  - Stale: the stale notice above the tree. Partial: the coverage word on structural leaves.
  - Loading: skeleton rows. Error: rule (g), panel-sized.
- **Interactions.** Expand and collapse families (open by default when there are four or fewer). Switch scope. The curves selection is shared with the tables through the URL.
- **Keyboard and accessibility.** Each family row is a `<button aria-expanded aria-controls>`; focus stays on it when toggled. The scope control is a radio group that announces its state. Score numbers are always shown; the pill colour only repeats them.

## Item 5 — States table, with Measure / re-measure action

### View 5a: States table (`ui-states-table`)

**fidelity: full** · `/snapshots/[id]/states` · wireframe frame `v5a`

- **Layout.** Title "States · n", stale badge and Measure button, snapshot tabs. Context bar: member tabs, scope, curves, Columns, "Group by route", legend. Then the table:
  - A two-row header. Row one names the groups (State, each family, Scores). Row two names the columns; each raw-leaf header carries its unit and the `relative` tag (or `score` when that leaf is calibrated).
  - State group, sticky: route (the row link) and title; coverage badge.
  - Family groups: one cell per leaf, per rule (a).
  - Scores group: one cell per family, then complexity, per rule (c).
  - Last column: "Compare viewports" (from 3b).
- **Components.** ColumnPicker, ScoreScale, Badges, JobProgress (through the Measure button).
- **Information groups.** State, up to five families, Scores (7 at most, enforced by the picker).
- **States.**
  - Not measured: the table shows the State group only, with "Not measured yet" and the Measure button.
  - Empty: "This snapshot has no states."
  - No curves: all raw cells relative; Scores cells "not yet calibrated"; the selector shows "none (uncalibrated)".
  - Curves selected: calibrated cells switch to the score pill; the legend shows both palettes.
  - Cells with no value: "n/a", "failed" or "not measured", dotted, sorted last.
  - Partial coverage: the notice of rule (g) above the table.
  - Stale: "Re-measure needed: `<reason>`" beside the title; values stay visible.
  - Loading: skeleton rows. Error: rule (g). Unknown id: 404.
- **Interactions.** Sort by any column (first click ascending, second descending). Switch member (quantiles are recomputed for that viewport class). Switch scope. Open the picker; apply a preset. Group by route (group header: the route and a count). Activate the route to open State detail.
- **Keyboard and accessibility.** Sort buttons in `<th aria-sort>`. The picker is a disclosure panel, not a modal: checkboxes grouped in `<fieldset>`s by family, presets as buttons with `aria-pressed`. A cell's accessible text reads, for example, "61 controls, relative quintile 5 of 5".

### View 5b: Measure / re-measure action states (`ui-measure-action`)

**fidelity: full** · on the States table and the Crawl set page · wireframe frame `v5b`

- **Layout.** A button beside the stale badge: "Measure" when there are no scores, "Re-measure" when there are. When a job exists, an inline JobProgress block appears directly under the title row and the button is disabled.
- **Components.** JobProgress, Badges.
- **States.** One per row, each drawn in the wireframe:
  1. Idle, not measured
  2. Idle, stale (reason shown)
  3. Queued
  4. Running with progress ("120 of 480 states", total = members × states)
  5. Cancel requested
  6. Cancelled
  7. Done (the page refreshes and the stale badge clears)
  8. Failed: `stale-graph`
  9. Failed: `lock-held`
  10. Failed: `invalid-config`
  11. Failed: `not-found`
  12. Failed: `running` (also shown at once if the POST is refused because a measure is already active)
  13. Failed: `crashed`
  14. Failed: `internal`

  The eighth code, `cancelled`, is what a cancelled job carries; it renders as state 6.

  Titles, messages and actions are rule (f)'s tables. Measure never takes the crawl lock, so `lock-held` is not expected here, but it has its message because the component is shared.
- **Interactions.** Press, watch, optionally cancel. "Open job page" links to `/jobs/[id]`.
- **Keyboard and accessibility.** Focus stays on the button when it disables. Rule (f)'s live-region rule applies.

## Item 6 — App overview (`ui-app-overview`)

**fidelity: full** · `/snapshots/[id]/overview` · wireframe frame `v6`

- **Layout.** Title, curves selector. A row of four stat tiles: App complexity ("not yet calibrated · basic average · k of n families", with one line per family: "Levels: not yet calibrated · Connectivity: not yet calibrated"); Compactness; Stratum; "Share of states at levels >= k" (k from the measure config; the label uses ">=" as the story's test expects). Each structural tile shows the raw value, its unit or range, the coverage badge and "uncalibrated". Then a coverage line (complete, partial, unexplored counts). Then "Completeness by feature": a table of feature, complete, partial, unexplored, ratio, lowest ratio first, with a "Per viewport" toggle that turns the count columns into one column group per member.
- **Components.** ScoreScale, Badges.
- **Information groups.** Title and context, app complexity, structure figures, coverage, completeness table (5).
- **States.**
  - Empty feature inventory: "No feature inventory for this snapshot." The tiles still render.
  - Feature id with no name: the id plus the tag "unnamed feature".
  - Partial coverage: the notice of rule (g), placed next to the structure tiles.
  - Not measured: tiles read "Not measured yet" with the Measure action. Stale: the badge.
  - Loading, error, 404: rule (g).
- **Interactions.** Curves selector, the per-viewport toggle, links from a feature to the Features view.
- **Keyboard and accessibility.** Tiles are a `<dl>`. The toggle is a checkbox. In per-viewport mode the header has a group row naming each member.

## Item 7 — Crawl progress and queue, with start/resume (`ui-crawl-progress`)

**fidelity: full** · `/progress` · wireframe frame `v7`

- **Layout.** Four blocks, top to bottom.
  1. **Running now.** A JobProgress card: set, job id, member viewport, cycle, phase, states explored, frontier size, coverage counts, Cancel.
  2. **Members.** For the running job's set: member, chunks completed (read from the checkpoint, never counted by the UI), coverage counts, crawl status.
  3. **Queue and recent.** The queue in first-in-first-out order (position, set, repeat rule, queued time, Cancel). Then recent finished and failed jobs, each failed one showing its code's title from rule (f).
  4. **Start or resume.** A form: set (a select of existing crawl sets), a radio choice ("Resume this set" / "Start a new set from this set's config"), session limit in seconds (60–14400), "Stop after n chunks" (1–100, default 20), "Add to queue".
- **Components.** JobProgress, Badges.
- **Information groups.** Running now, members, queue, recent, start or resume (5).
- **States.**
  - Idle, empty queue: "Nothing is running and the queue is empty."
  - Running. Queued backlog. Finished. Each error code (rule (f)).
  - Queued but nothing running: "Queued jobs wait for the worker. Start it with `ariadne queue run --watch`." The UI cannot start the worker.
  - Refused enqueue (the set already has a job, or 10 jobs are queued): the `running` message next to the form.
  - Loading, error: rule (g). Partial coverage is the coverage counts themselves. Stale: n/a.
- **Interactions.** Cancel a job. Enqueue. The running card polls through `useJob`; the lists refresh on the same beat by a GET re-render.
- **Keyboard and accessibility.** The form uses native controls with visible labels and the allowed range in the label text. Field errors are linked with `aria-describedby`. A running job with no fixed total uses `aria-valuetext` ("212 states explored, frontier 48").

## Item 8 — Priorities editor (`ui-priorities-editor`)

**fidelity: full** · `/targets/[target]/priorities` · wireframe frame `v8`

- **Layout.** Title "Priorities · `<target>`". One line of explanation: "Higher weight is explored sooner. Changes apply to a running crawl at its next checkpoint." A table of overlay rules in overlay order: match type (route or feature), pattern or feature name, weight, source (cli or ui), set time, actions (Edit weight, Remove). Below it an "Add a rule" form: match type (radio), pattern or feature, weight, "Add rule".
- **Components.** Badges. No palette on this view.
- **Information groups.** Explanation, rules table, add form (3).
- **States.**
  - Empty: "No priority rules for `<target>` yet." plus a note that baseline rules in `configs/<target>.priorities.json` are not shown here, with a README link.
  - Populated.
  - Saving: the form or row is disabled and reads "Saving…".
  - Field error: under the field, for example "Weight must be a number between −1000 and 1000." or "Pattern is required (1–200 characters)."
  - CLI error: the code's title and message from rule (f) under the form; the table is unchanged.
  - Loading, error, unknown target (404): rule (g). Partial and stale: n/a.
- **Interactions.** Add. Edit a weight in place (the cell becomes a number field with Save and Cancel). Remove asks in the row: "Remove this rule? Remove / Keep". No modal.
- **Keyboard and accessibility.** Weight sign is carried by "+" or "−" and an up or down icon, never colour. After a remove, focus moves to the next row's first action (or the add form if the table is empty). Errors are announced through `role="alert"`.

## Item 9 — Features table with flows-mode results, including not-found (`ui-features-view`)

**fidelity: full** · `/sets/[setId]/features?member=` · wireframe frame `v9`

- **Layout.** Title "Features · n", member tabs, and "unassigned states: n" on the right. A table: feature name, route prefix, nav label, state count, coverage counts, ratio as a percentage, and a Flows cell listing each declared flow tied to the feature with its badge. Below the table, a second section "Flows not tied to a feature" listing the remaining walkthroughs.
- **Components.** Badges.
- **Information groups.** Title and members, features table, untied flows (3).
- **States.**
  - Reached: badge plus the flow id as a link to the reached state.
  - Not found: badge plus "explored n states" and "fallback used" when it was.
  - Pending: badge only.
  - No feature inventory: "No feature inventory yet: run `ariadne features <run-dir>`."
  - No walkthroughs: "No walkthroughs: crawl with `--mode flows`." The features table still renders.
  - Version mismatch: "Re-derive needed: the feature file is from another version."
  - Unknown member: "No member named `<x>` in this set." with the member tabs. Unknown set: 404.
  - Partial coverage: the coverage columns are the display. Stale: n/a. Loading, error: rule (g).
- **Interactions.** Sort by state count or by ratio. Switch member. Read-only.
- **Keyboard and accessibility.** Sort buttons with `aria-sort`. Every walkthrough appears exactly once on the page.

## Item 10 — Flows table and Flow detail, including the joined-flow seam

### View 10a: Flows table (`ui-flows`)

**fidelity: full** · `/sets/[setId]/flows` · wireframe frame `v10a`

- **Layout.** Title "Flows · n". Context bar: curves, Columns (preset Flows), "Include auto flows (n)", "Group by kind", legend. A table with one row per flow: name (link) and id, kind tag, then one column group per viewport member holding the same columns (status, then the chosen `path.*` leaves), then the Scores group (Path cost family and complexity).
- **Components.** ColumnPicker, ScoreScale, Badges.
- **Information groups.** Flow identity, one per member (up to 5), Scores (7 at most). With more than five members, member tabs replace the side-by-side groups.
- **States.**
  - Resolved: status "resolved" and values. Not found: "not found" spanning that member's group, no values.
  - No declared flows: "No flows declared for this target yet. Accept a suggestion or add one to the measure config."; the auto-flows toggle still works.
  - No curves: raw cells relative; Scores "not yet calibrated". Curves selected: only calibrated path cells switch to the score pill.
  - Not measured, stale, loading, error, 404: as the States table.
- **Interactions.** Sort by any column, group by kind, toggle auto flows, open a flow.
- **Keyboard and accessibility.** The header's first row names each member (`<th scope="colgroup">`). Seconds columns are headed "A seconds" with the `relative` tag, and the legend names the engine and preset. Legend wording: "relative within each viewport".

### View 10b: Flow detail, including the joined-flow seam (`ui-flows`)

**fidelity: full** · `/sets/[setId]/flows/[flowId]` · wireframe frame `v10b`

- **Layout.** Title: flow name, kind tag, status badge, id. Member tabs (a member where the flow was not found says so on its tab). Summary tiles: the total in the format of rule (c); steps, clicks, typing, screens, branches, fewest hops. Then the steps as an ordered table: number, a thumbnail of the step's from-state with the pressed control outlined, the action in words, the operators with their relative seconds, and a subtotal.
- **Joined-flow seam.** Steps are grouped by segment under "Segment n · role `<role>`". Between two segments a full-width hatched band reads "role switch: declared seam, not crawled". The total is the sum across segments.
- **Blocked last control.** In the thumbnail the control has the risky style (double outline, hatched). The action cell adds "Blocked: never pressed (`<risk kind>`)".
- **Components.** ScreenshotOverlay (thumbnails with a one-item layer), ScoreScale, Badges.
- **Information groups.** Title, members, summary, steps (4).
- **States.** Resolved. Not found: the badge, "No path matched this flow at `<viewport>`.", no thumbnails and no timings. Missing thumbnail: "No screenshot". Loading, error, unknown flow id (404): rule (g). Stale: the badge. Partial coverage: a note "This path was found in a partial crawl; a shorter one may exist."
- **Interactions.** Switch member. Open a step's state. Read-only.
- **Keyboard and accessibility.** Steps are a table with the step number as row header. Thumbnail alt text: "Step n: `<state title>`, `<control label>` outlined". The seam band is a full-width table row holding its text, so a screen reader meets it between the two segments.

### View 10c: Engine A/B columns (`ui-engine-ab`, stretch S1)

**fidelity: full** · on Flow detail and the Flows table · wireframe frame `v10c`

- **Layout.**
  - Flow detail: the single total tile becomes three: Engine A, Engine B (each in the rule (c) format with its engine and version), and Difference ("B − A = +2.6", "B / A = 1.14", and the note "same path, two engines"). The steps table gains B's operators and subtotal beside A's, aligned by step.
  - Flows table: an optional column "B seconds" (tag `relative`) in each member's group, added from the picker's Path cost group.
- **Components.** ColumnPicker, ScoreScale, Badges.
- **States.** B present. B missing: "engine B not measured" in B's cells, no error. A step with no B operators: a dash. Others as 10a and 10b.
- **Interactions.** None new.
- **Keyboard and accessibility.** The difference is text with an explicit sign. There is no colour scale for A against B.

## Item 11 — Suggestions panel, including rejected suggestions (`ui-suggestions-panel`)

**fidelity: full** · `/sets/[setId]/suggestions` · wireframe frame `v11`

- **Layout.** Title "Suggested flows" with counts. Three sections.
  1. **New.** Ranked by score, grouped under a feature heading that links to Features. Each suggestion is a card: name, score as a number, one tag per viewport it was seen in, "from → to" in words, up to five evidence lines (rule, detail, link to the evidence state), and the actions: an optional Priority number (−100 to 100), Accept, Reject. The first 25 show; "Show all (n)" reveals the rest.
  2. **Accepted.** Rows with the suggestion name, its `sugg-` flow id as a link to Flow detail, and its priority.
  3. **Rejected.** A collapsed list by default ("Rejected (n)"). Rows with name, evidence summary, rejection time, and "Accept instead".
- **Components.** Badges. No palette on this view.
- **Information groups.** Title, new, accepted, rejected (4).
- **States.**
  - Empty: "No suggestions yet. The crawler writes them as it explores."
  - List, accepted, rejected.
  - Saving: the card's actions are disabled and read "Saving…".
  - Error: the code's title and message from rule (f) inside the card (for example "Not found. This suggestion no longer exists. Reload the page."); the list is unchanged.
  - Loading, error, unknown set (404): rule (g). Partial and stale: n/a.
- **Interactions.** Accept (with or without a priority), Reject, Accept instead. These are quick CLI writes; no job is shown. The UI offers no export or rename.
- **Keyboard and accessibility.** Each card is an `<article>` with its name as heading. Action buttons name their target ("Accept Publish a post"). After a write, focus moves to the next card's heading. The Rejected section is a `<details>` element.

## Item 12 — Screenshot overlay layers: control boxes, accessibility, contrast

### View 12a: Control-box overlay layer (`ui-state-detail`)

**fidelity: full** · ScreenshotOverlay layer "Controls" · wireframe frames `v12a` and `v2`

- **Layout.** The layer inside State detail's screenshot region, with its legend in the toolbar and its section in the items list.
- **Encoding.** Rule (d). Kinds: link (solid), action (dashed), input (dotted), risky (double plus hatched), hidden (listed only).
- **Box states.** Rest. Keyboard focus (brass ring with white halo). Selected (thicker ring; the box's tag is inverted; its list row is `aria-current`).
- **Components.** ScreenshotOverlay.
- **States.** Empty layer: "No controls on this state." No screenshot: boxes are not drawn, the list remains. A box outside the image bounds is clamped and its list row is tagged "outside image".
- **Interactions and accessibility.** Rule (d).

### View 12b: Accessibility overlay layer (Epic 2)

**fidelity: wireframe** · ScreenshotOverlay layer "A" · wireframe frame `v12b`

- **Structure.** A second layer through the same layer API. One box per violating element. Legend by impact: critical (double plus hatched), serious (solid), moderate (dashed), minor (dotted). The items list gives impact, engine and rule id, and element count, grouped by rule.
- **Open questions for Epic 2's gate.**
  1. Is impact the right primary encoding, or should the engine (axe, IBM) be?
  2. One box per element can mean hundreds of boxes. Should the layer draw only the rule selected in the list?
  3. Rules where the two engines disagree: one row or two?
  4. Violations with no box (page-level rules): list-only, like hidden controls?
  5. The raw engine output (`rawPath`) is not shown. Is a "copy path" enough?

### View 12c: Contrast overlay layer (Epic 2)

**fidelity: wireframe** · ScreenshotOverlay layer "K" · wireframe frame `v12c`

- **Structure.** A third layer. One box per failing contrast sample. Legend: fails WCAG 2 (solid), fails APCA only (dotted). The items list gives foreground and background hex, font size and weight, the WCAG ratio and the APCA value.
- **Open questions for Epic 2's gate.**
  1. Which threshold set decides "fails" for APCA?
  2. Should passing samples be listable (off by default)?
  3. Colour swatches in the list need their own text labels; is hex text enough?
  4. With A and K both on, boxes overlap. Is "one interactive layer at a time" acceptable?

## Item 13 — Calibration-set inspector (Epic 2)

**fidelity: wireframe** · proposed route `/calibration/sets` · wireframe frame `v13`

- **Structure.** A summary line from the batch manifest (done, failed, robots-skipped). A filter row (status, category, exemplar tag, viewport). A table of sites: site, category, tag (exemplar: good, or broad set), status, viewports crawled, states, audits run. Failed rows show the code's title from rule (f). Each done site links to its crawl set.
- **Open questions for Epic 2's gate.**
  1. Does this live under a new primary tab "Calibration", or under Crawl sets as a filter?
  2. Third-party screenshots are local-only (G2). Should this view link to their State detail at all?
  3. Is the per-site rationale from the exemplar config shown here?
  4. Should the exit criterion (30 sites done at 3 viewports) be shown as a progress figure?

## Item 14 — Calibration review, with derive and accept (Epic 2)

**fidelity: wireframe** · proposed route `/calibration/review` · wireframe frame `v14`

- **Structure.** Four steps on one page, in order: Derive (choose source sets and a name, start a job), Review anchors (a table per leaf × viewport class × scope: simple, typical, n, sources, statistic, flags such as "exemplar-thin", with a distribution sketch per anchor), Re-grade diff (candidate against current: how many subjects change band, the biggest movers), Accept (make the version current). Derive and accept are long actions and use rule (f). "Freeze" in older documents means "accept".
- **Open questions for Epic 2's gate.**
  1. Stepper or one long page?
  2. How are distributions drawn (histogram, strip plot), and with which palette? Neither data palette fits a distribution.
  3. What does the re-grade diff rank by, and how many rows does it show?
  4. Is there a confirmation step before Accept, given it changes every score in the UI at once?
  5. Where does the user switch back to an older version: here, or only in each view's curves selector?
  6. Inverted anchors are refused by the CLI. Where is that reported?

## Item 15 — SEQ rating prompt (Epic 2)

**fidelity: wireframe** · component on Flow detail, Features and State detail · wireframe frame `v15`

- **Structure.** A panel: the question "Overall, how easy was this `<flow | feature | state>`?", the subject's name, a 1–7 radio group anchored "very difficult" and "very easy", an optional comment, a rater name remembered in the browser, "Save rating", and the running mean and n. It writes through the CLI as a quick write.
- **Open questions for Epic 2's gate.**
  1. Inline panel, or behind a "Rate this" button?
  2. Is the current mean shown before the person rates (it may bias them)?
  3. Comment length limit and the wording of its error.
  4. Can a rater change or withdraw a rating? The store is append-only.
  5. Free text is a write path with user input: the security gate for Epic 2 must sign off the field rules.

## Item 16 — People's-ease columns (Epic 2)

**fidelity: wireframe** · a column group on the States, Flows and Features tables · wireframe frame `v16`

- **Structure.** A "People" group in the column picker with two columns: "Ease (SEQ mean)" shown as "3.5 of 7", and n. "not rated" when n is 0. It sits beside Scores so complexity and ease can be read together.
- **Open questions for Epic 2's gate.**
  1. People counts as an information group. Epic 2 also adds three families, so the limit of 7 will bind. Is 7 still right?
  2. Ease runs the opposite way to complexity (high is good). Should it get any colour? This brief says no.
  3. A minimum n before a mean is shown?
  4. Does the group appear in presets, or only by choice?

## Item 17 — Ratings and comments list, including orphaned ratings (Epic 2)

**fidelity: wireframe** · proposed route `/ratings?target=` · wireframe frame `v17`

- **Structure.** Filters (subject kind, rater). A table of ratings: subject (linked), SEQ, comment, rater, time, and how it is attached ("id", or "route + title (re-attached)"). A separate section "Orphaned ratings (n)" lists ratings with no match in the latest snapshot, with the route and title they were given for. Orphans are never hidden or dropped.
- **Open questions for Epic 2's gate.**
  1. Can an orphan be re-attached by hand from this view?
  2. Are rater names shown to everyone who opens the UI?
  3. Default sort: newest first, or lowest ease first?
  4. Does "export" appear here? The UI must not write tracked files, so it would only show the CLI command.

## Item 18 — Stretch: Visual A/B and App graph

### View 18a: App graph view with colour-by and filters (`ui-graph-view`, `ui-graph-color-filter`, stretch S3)

**fidelity: full** · `/graph/[id]` · wireframe frame `v18a`

- **Layout.** Title with the summary "n states, m edges" and, when filtered, "showing k of n". A control bar: Colour by, scope, curves, the three filters (coverage; route prefix; quantile band: all, top 25 %, top 10 %), "Show inferred edges", neighbourhood (1 hop or 2 hops), Fit. Then three columns:
  - Left: a searchable node list (route, title, the coloured-by value as a chip).
  - Centre: the canvas. States are nodes inside one compound box per route.
  - Right: the details panel for the selected node (route, title, discovery depth, coverage, the coloured-by value as text, blocked edges with their risk kinds, "Open state"), then the legends.
- **Encodings (never colour alone).**
  - Node shape: start = diamond, dead end = octagon, other = ellipse.
  - Node border: solid = complete, dashed = partial, dotted = unexplored.
  - Edge: solid = performed, dashed = inferred ("link seen, not clicked by the crawler").
  - Node fill: neutral until a leaf is chosen; then the relative palette by quintile, or the score palette for a family or complexity once curves are selected; no value = neutral fill with a dotted outline, legend entry "no value". The value is printed in the node when zoom allows, and always in the list and the details panel.
  - Outside the focused neighbourhood: reduced opacity plus a dashed ring.
  - Blocked, budget and left-app edges are not drawn; they are listed in the details panel.
- **Components.** ScoreScale, ColumnPicker (single-select, grouped by family; family and complexity options disabled with "not yet calibrated" until curves resolve), Badges.
- **Information groups.** Title, controls, node list, canvas, details, legends (6).
- **States.**
  - Empty graph: "This snapshot has no states."
  - Laying out: "Laying out n states…" in a status region; the list is usable meanwhile.
  - Filter matches nothing: "No states match these filters." with "Clear filters".
  - No scores: Colour by is disabled with "Not measured yet"; shapes and the coverage borders still render (proposed, mobile addendum: replaces "plain borders", which contradicted the node-border encoding above).
  - Partial coverage: the border styles are the display, plus the rule (g) notice. Stale: the badge.
  - Error, 404: rule (g).
- **Interactions.** Select a node from the canvas or the list. Toggle inferred edges. Change colour-by, scope, filters (filters hide nodes and their edges). Escape clears the selection.
- **Keyboard and accessibility.** The canvas is not required: the list is searchable, arrow keys move through it, Enter selects and opens details, and "Open state" navigates. The canvas has a text alternative naming the counts. Every colour mode shows its legend.

### View 18b: Visual A/B (Epic 2, stretch S2b)

**fidelity: wireframe** · proposed as a tab on State detail · wireframe frame `v18b`

- **Structure.** A crop selector (above the fold or whole page), the screenshot crop, and a table of visual leaves with one column per implementation (A = the AIM port, B = visual-clutter) and a "B − A" column as signed text. "engine B not measured" where B is absent. It follows the engine A/B pattern of view 10c. Visual leaves stay "uncalibrated" until a later curves version.
- **Open questions for Epic 2's gate.**
  1. A tab on State detail, or a table across states like the States table?
  2. Are heat-map images from the metrics shown over the crop? That would be a new overlay layer kind (an image, not boxes).
  3. Which leaves have a B at all?
  4. Does the Visual family join the column picker before it is calibrated?

## 7. Flows between views

| From | Action | To |
|---|---|---|
| Crawl sets list | "States" on a member | States table for that snapshot |
| Crawl sets list | "Open set" | Crawl set page |
| Crawl set page | set tabs | Features · Flows · Suggestions · Priorities |
| States table | a route | State detail |
| State detail | switcher link or chooser | State detail in another member |
| State detail or States table | "Compare viewports" | Viewport compare |
| States table | a column of interest → open a state | Metric tree panel explains the number |
| States table or Crawl set page | Measure | inline JobProgress → optional `/jobs/[id]` → refreshed table |
| Crawl set page | "Resume crawl" | Crawl progress with the set chosen |
| Crawl progress | a job | Job progress page |
| Features | a reached flow | State detail of the reached state |
| Suggestions | Accept | the flow appears in the Flows table as `sugg-…` |
| Flows table | a flow | Flow detail |
| Flow detail | a step thumbnail | State detail |
| App graph | "Open state" | State detail |
| Any snapshot view | snapshot tabs | States · App overview · Graph |

## 8. Decisions for the founder at sign-off

1. **Palettes.** Relative = blue ramp in square chips with a Q tag; score = orange ramp in round pills with the number. Hex values and checks are in rule (a).
2. **Dark mode.** Ariadne follows Portunus and switches with the OS, with its own dark palette steps. The alternative is light only.
3. **Departing from Portunus for contrast.** Text-safe colour variants, darker field borders and an 11 px type floor (section 3.2). Without them the UI stories cannot pass their axe criteria. Portunus itself is not changed.
4. **Routes.** Part 4's routes, plus `/jobs/[id]` and `/sets/[setId]/compare`, with `/sets/[setId]` as the hub for a set. Set tabs and snapshot tabs as in section 5.
5. **Column picker.** The definition of an information group, the four presets, and the behaviour at 7 groups. Flows shown as a disabled preset outside the Flows table.
6. **Job messages.** The eight error texts in rule (f). The log is never shown, only its path.
7. **Overlay.** One ink colour for all outlines with a white halo; styles carry meaning; a letter per layer.
8. **State detail layout.** Screenshot on the left; switcher, items list, facts and metric tree stacked on the right (seven groups, at the limit).

Also for the record: no brand system exists; snapshots outside a crawl set have no entry point in the UI; and the Crawl set page (`/sets/[setId]`) needs adding to `ui-crawl-sets-list`'s file list.

## 9. Handoff

- **Payload.** `v1.png` (wireframe render) and `wireframe.txt` in place of `wireframe.f0`, with `wireframes.html` as the source of the render. `constraints.md` is not part of this run (`--include-constraints` was not set).
- **Re-export command** (no Frame0 involved):

  ```
  cd /pantheon/code/ariadne && PLAYWRIGHT_BROWSERS_PATH=/pantheon/scratch/ms-playwright \
    node -e "const {chromium}=require('/pantheon/code/portunus/ui/node_modules/playwright');(async()=>{const b=await chromium.launch();const p=await b.newPage({viewport:{width:2568,height:1400}});await p.goto('file://'+process.cwd()+'/.pHive/design/ariadne-ui-g1/wireframes.html');await p.screenshot({path:'.pHive/design/ariadne-ui-g1/v1.png',fullPage:true});await b.close()})()"
  ```
- **Not written by this pass:** `selected.txt` (the founder selects), `.pHive/design/index.yaml` (orchestrator), `security-recheck.md` (security reviewer). Nothing under `ui/`, `src/` or `docs/` was touched.
- **For `ui-scaffold-guards`:** put the twelve tokens of rule (a) and the text-safe tokens of section 3.2 in `ui/app/globals.css`; build JobProgress from rule (f).
- **For Epic 2's planning gate:** re-review views 12b, 12c, 13, 14, 15, 16, 17 and 18b against their open questions.
