# Design Review: mobile addendum, Ariadne UI G1

- Procedure: Hive 2.16.0 `/hive:design-review --artifact-target design --skip animations`, as the story's
  design-review step names it. The skill spawns one subagent per step; this reviewer may start no subagents,
  so the reviewer ran the skill's procedure by hand from the plugin files (`skills/design-review/SKILL.md`,
  `hive/workflows/design-review.workflow.yaml`, `hive/agents/accessibility-specialist.md`,
  `hive/agents/ui-designer.md`, `hive/references/ui-prompts/design-review-design-critique.md` and
  `design-review-synthesis.md`). The skill was not invoked through the Skill tool.
- Target `design`, verdict vocabulary `approved | needs_revision | needs_redesign`. Dispatch: inline (no
  multica or cc-workflows mode).
- Participants: step 1 accessibility-specialist (run); step 2 animations-specialist SKIPPED (`--skip
  animations`; the rule is that nothing animates); step 3 ui-designer critique (run); step 4 synthesis (run).
- Independence: the reviewer is not the addendum's author and did not take part in writing it.
- Artifacts reviewed (worktree `lane-ui3`, branch `uq/mobile-addendum`, commit `06762e6` on `124ba2b`):
  `.pHive/design/ariadne-ui-g1/mobile-addendum.md`, `.pHive/design/ariadne-ui-g1/mobile-addendum.html`, the
  five proposed edits in `.pHive/design/ariadne-ui-g1/brief.md`, `.pHive/design/index.yaml`. There is no
  `.pHive/brand/brand-system.yaml`; the brand reference is the brief's rule (a) and the G1 tokens.
- Evidence the reviewer gathered itself: the cited `full.png` captures (six opened at 390 and 768, with rulers),
  a Chromium 156.0.8078.4 probe of the `::details-content` layout and of the page at 390x844 and 768x1024, a
  measurement of the State detail h1 at 390 with the project's font stack, the ramp contrasts recomputed, and
  a pixel comparison of the 5c08eca and 4a8ab68 capture roots.

## Findings

- `mobile-addendum.md:147` (1.7, desktop layout of View options) — The desktop layout hides the `<summary>`
  and shows a closed `<details>` body through `::details-content`. In a browser without `::details-content`
  the body stays hidden and the summary is gone, so at 721px and wider every context-bar control (member tabs,
  scope, curves, Apply, Columns) is unreachable by mouse, keyboard and screen reader. The pinned Chromium
  156.0.8078.4 supports it (probe: `CSS.supports("selector(::details-content)")` true; with the body shown
  the controls are inline, tabbable and in the tree), but the owner's own browser may not. The stated fallback
  (render `<details open>`, close it in a client effect) only runs if the builder picks it. [severity:
  blocking] [domain: accessibility]
- `mobile-addendum.md:1.4, 2.3, 4.1` (phone shell at 320) — The phone layout applies at every width up to
  720px, including C15's `reflow` size (320x844, touch; check 1 runs there) and the fixture's `narrow` member
  (320x640). The addendum draws and budgets 390 only. `shell.phone.topbar-two-rows` ("two rows, at most
  84px") cannot hold at 320: brand (about 75px) plus "CRAWL SETS" (106px) plus "PROGRESS · 3" (about 125px)
  plus gaps is about 326px against 296px of content width, so row 1 wraps. The member-tab grid, the three
  compare columns (about 95px each) and the 16:9 crop are not stated at 320 either. [severity: significant]
  [domain: accessibility]
- `mobile-addendum.md:1.8` (card labels) — The cards keep one DOM and add a `.card-label` text span to every
  value cell, while the header rows stay in the tree. Whether Chromium keeps table semantics under
  `display: block` is not stated, so the phone tree may read each column name twice (header association plus
  the label text), and `states-table.phone.aria-labelled-values` gives one exact string. State which one
  carries the name at 720px and under (for example the label, with the cells exposed as plain text), so the
  view stories build one reading and the assertion matches it. [severity: significant] [domain:
  accessibility]
- `mobile-addendum.md:826` (Flow detail thumbnail) — The thumbnail is "one link to State detail of the
  from-state", and the from-state link and route sit right under it, so each step card has two adjacent links
  to the same page and the thumbnail link's name is not given. Give the thumbnail link its name (the
  from-state title) or take it out of the tab order (`tabindex="-1"`, `aria-hidden`) and keep one link.
  [severity: cosmetic] [domain: accessibility]
- `mobile-addendum.md:156` (`shell.phone.view-options-no-request`) — "Opening or closing it moves nothing
  else" is false as written: opening a disclosure pushes the legend and the content below it down. The intent
  is "changes no URL, starts no request, moves no focus". [severity: cosmetic] [domain: accessibility]
- At desktop the controls end up inside an unnamed `group` (the `<details>` role, with its summary hidden).
  This is harmless but noisy; `role="none"` on the details at 721px and wider would need script, so the
  addendum may simply accept it. [severity: cosmetic] [domain: accessibility]
- `mobile-addendum.md:278, 430-433, 484` (State detail h1) — The chrome budget gives the h1 137px as "title
  three lines and route three lines". The drawing shows an uppercase title cut with "…" after two lines. The
  statement says both wrap anywhere, and today's `.state-title` is `text-transform: none`. Measured at 390 in
  Chromium with the project's font stack: an uppercase title takes 5 lines (90px) and the route 3 lines (45px),
  135px in all; mixed case takes 4 lines (72px), 117px in all. So the 137px figure matches an uppercase,
  five-line title, not the description, and the "…" in the drawing contradicts the wrap rule (a clamp would be
  clipped text on touch, check 10). Make the drawing, the case and the description agree. [severity:
  significant] [domain: design]
- `mobile-addendum.md:2.3` (primary principle) — The principle says "navigation, titles and options are
  chrome", but App graph's `primary` includes `.graph-pane-switch`, which is a navigation control. At the
  same time, counting the legend and notices as primary on four views, and raising the limit to 0.45, both
  loosen check 11. The fixture's first data card still lands on the first screen (states-table: legend at
  304px plus about 130px of legend and about 100px of sort form, so the first card is near 540px), but
  nothing asserts that. Drop `.graph-pane-switch` from the list (App graph stays at 290px for `loaded`) or
  state the exception, and add one assertion per card view that the first data row or card starts inside the
  first screen. [severity: significant] [domain: design]
- `mobile-addendum.md:2.3, 7.1` (flow-detail headroom) — Flow detail clears 0.45 by 5.8px on the fixture's
  "Create a report". The fixture's own "Open the quarterly revenue breakdown" wraps to two lines (about
  +24px, so 398px, 47%). Check 11 runs only on the manifest's page state, so it will not catch this. Either
  recover the space in the design (for example the title and its status on one line where they fit) or state
  plainly that the limit is tuned to the fixture's shortest flow name. [severity: significant] [domain:
  design]
- `mobile-addendum.md:57, 287, 289, 416, 543, 545` ("Seen on the capture") — Every absolute y the addendum
  states is about 20px too low on the cited images. At 390 the top bar ends at y 200, not 220, which matches
  the known-failure files' "top bar alone is 201px", so 24% of the screen, not 26%. App graph's control panel
  runs y 482-952 (stated 500-980), its list y 966-1655 (985-1720) and its canvas y 1670-2275 (1740-2295). The
  States table's bar runs y 495-1057 (stated 515-1077; the 562px height is right) and State detail's h1 y
  300-570 (320-590). At 768 the top bar is 100px, not 120, and App graph's control panel runs y 298-528
  (318-548). Heights, order and widths are right, and no design decision depends on the offset, but
  `visual-qa-mobile` will use these as the before-state. App graph's selects run past the panel's edge to x
  380, not past the screen to x 395. The States table at 768 is cut at x 748, not x 760. [severity: cosmetic]
  [domain: design]
- `mobile-addendum.md:824` (`flow-detail.phone.crop-window`) — "`clamp(4 × the box's width, 480, the
  screenshot's width)`" read in CSS order (min, value, max) is `max(4w, min(480, W))`. That never caps the
  crop at the image width when 4w > W. The intent is `min(W, max(480, 4w))`. [severity: significant] [domain:
  design]
- `mobile-addendum.md:825` and risk (3) at line 1039 (flow-detail crop after hydration) — The crop is placed
  through React's style prop after mount, as ScreenshotOverlay does, so before hydration every step shows the
  image's top, which is the wrong region. A server-rendered crop that needs no `style` attribute exists: an
  inline `<svg viewBox="x y w h">` holding `<image href="/api/screenshot/…" width="W" height="H">`. The window
  is plain attributes, so the CSP's `style-src` is not involved; `img-src` governs the image. That removes the
  hydration dependency. Optional; the stated mechanism works after hydration. [severity: cosmetic] [domain:
  design]
- Tablet sections 4.2, 5.2, 6.2, 7.2 and 8.2 — Only App graph's 768 section has a "Region order" line. The
  other five give the order only through the ASCII drawing, and none of the 768 sections states its exceptions
  or what collapses on its own line. The story's criterion 4 and its metric count "region order, collapses,
  exceptions, page states" for each of the twelve layouts. Add one line each. [severity: significant]
  [domain: design]
- `mobile-addendum.md:216` (`shell.all.hover-portunus`) — "copied from Portunus (`console-table-row:hover`,
  `scope-card:hover`)" gives no values, so a spec cannot assert it. Give the colours or tokens. [severity:
  cosmetic] [domain: design]
- `mobile-addendum.md:252` (check 9) — The table lists `.ov-box` and sticky headers under "Global (C9)", but
  C9's `exception_rules` holds only `inline-link` and `equivalent`. These two are built into
  `geometry.spec.ts` (`CHECK9_EXEMPT`, scroll position 0). Label them as built into the check so nobody tries
  to add them to C9's shape. [severity: cosmetic] [domain: design]
- `mobile-addendum.md:264-267` (`.notice` in four `primary` lists) — `.notice` is a page-wide class.
  ProgressLive uses it for "Not responding", and any notice that lands in the chrome (an inline job message,
  say) would count as primary. Scope it to the page-state notice (for example `main > .notice` or a
  `data-page-state` attribute). [severity: cosmetic] [domain: design]

What holds up, checked:
- The three layout conditions, the pointer rule, house style, no motion, no bottom sheet and no off-canvas menu
  are stated as the story words them.
- The ramp: every contrast in section 10 recomputes exactly (text on fill, light 6.66 / 5.08 / 5.02 / 8.06 /
  12.45 and dark 8.06 / 5.57 / 5.14 / 7.57 / 10.64; adjacent steps light 1.31 / 1.59 / 1.60 / 1.54 and dark
  1.45 / 1.59 / 1.47 / 1.41), with no hue and the required label.
- Pressed, toggled and selected states never rely on colour alone.
- The viewer is a modal dialog with a 44px close control, Escape and focus return.
- The "Pick 1 of n" accessible name begins with its visible text, and so does the Progress tab's.
- Sort is a GET form with a button (no change-triggered navigation).
- Explore mode is announced through a polite live region.
- "Show 50 more" keeps focus on the first new row.
- The HTML page has no sideways scroll at 390x844 (scrollWidth 390, clientWidth 390) or 768x1024 (768, 768),
  and holds the twelve view layouts plus the two shell frames.

## Recommended Changes

- Wrap the desktop rules of 1.7 in `@supports selector(::details-content)`. Without support the summary stays
  visible and the disclosure works as on the phone. Record that Chromium 156.0.8078.4 supports it, so the
  client-effect fallback is not needed for the pinned browser. At 721px and wider also set `.view-options`
  itself to `display: contents`, so the body's controls are items of the bar's own layout. The reviewer's
  probe used that combination.
- State the 320 case: which shell statements hold at 320 (or let row 1 wrap below 360px). Say that cards, the
  member grid and the compare columns keep no sideways scroll at `reflow`.
- Fix the State detail h1: one case, no ellipsis, and the budget described as measured (5 + 3 lines, 135px on
  this host's fonts).
- Fix the crop formula; add the missing 768 lines; correct the "seen" y values by about −20px (top bar 200px,
  24%).
- Reword `shell.phone.view-options-no-request`; give hover values; label the check 9 exemptions; scope
  `.notice`; drop or justify `.graph-pane-switch` in `primary`; add the "first data card on the first screen"
  assertions.
- Optionally specify the SVG `viewBox` crop for Flow detail.

## Remaining Questions

- `chrome_max_fraction_phone` 0.40 → 0.45: the addendum may change the design-discussion figure (the
  mobile-foundation contract says so), but it loosens a gate value for all 15 route views, and two of the six
  pass by 6 and 11px. The planner and the owner should rule on it explicitly, together with the redefinition
  of `primary` to start at the legend or notice.
- The identity line moving into the context bar at desktop, and Viewport compare's legend moving above its
  table (which brings it into line with rule (h)), are listed desktop differences for the owner's sign-off.

## Summary

The addendum is thorough and buildable. It answers every statement the two ui-designer reviews listed, picks
the disclosure for a measured reason, keeps one DOM throughout, stays inside the house style and the no-motion
rule, and its colour work checks out exactly. One accessibility gap blocks it as written: the desktop layout
of View options hides every context-bar control in any browser without `::details-content`, and a one-line
`@supports` guard fixes that. The rest are corrections a builder would otherwise trip on: the 320 width, the
State detail h1, the crop formula, the 768 lines, the "seen" offsets and wording. The chrome limit is a
ruling for the planner and the owner, not for this review.

## Verdict

needs_revision
