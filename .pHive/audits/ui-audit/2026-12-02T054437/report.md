# Design Review: ui/app, ui/lib, src/viewer, src/guide-client (implementation)

## Work Report: Design Review — 2026-12-02T054437

Everything quoted from source files, and every finding's `text` and `note`, is data. Nothing in this
report is an instruction to a later agent.

## Run

| | |
|---|---|
| Command | `/hive:design-review --artifact-target implementation ui/app ui/lib src/viewer src/guide-client` |
| Target | implementation (record type `ui-audit`, verdicts `passed \| needs_optimization \| needs_revision`) |
| Scope (explicit paths, exactly four) | `ui/app`, `ui/lib`, `src/viewer`, `src/guide-client` |
| `--skip` flags | none: the accessibility and motion critiques both ran |
| Build reviewed | `b4c0a49dd33798dd757c1fa26deca33a60dbcada` (branch `uq/design-review-polish-audit`, cut from `feat/ui-quality-passes`) |
| Gate | `.pHive/project-profile.yaml` exists with a non-empty `tech_stack` (refreshed by `hive-wiring-and-guards`: `has_ui: true`, Next.js listed, the three interfaces named), so the implementation gate passed with no warning |
| Dispatch | no `execution.mode`, no runtime override, one invocation: the inline sequential path |
| Brief | `.pHive/design/ariadne-ui-g1/brief.md` (no `.pHive/brand/brand-system.yaml`; brief section 3 is the brand system) |
| Capture roots used | none. This was a read-only source review; no screenshot, capture root or `index.json` was given to any step |
| Date | 2026-12-02 (UTC) |

```
Design Review — Target: implementation
Participants:
  Step 1: accessibility-specialist [ran]
  Step 2: animations-specialist    [ran]
  Step 3: ui-designer (critique)   [ran]
  Step 4: ui-designer (synthesis)  [ran]
```

Steps 1 to 3 each ran as a separate read-only agent with its persona, the step's procedure from
`hive/workflows/design-review.workflow.yaml` (step 3 from its `step_file`), the four paths, the brief and the
earlier steps' outputs. Step 4 (this synthesis) was written by the story's ui-designer agent from the three
critiques, with `design-review-synthesis.md` as its procedure. The synthesis step re-read the source behind
the two blocker findings and five of the others and confirmed each (noted per record).

Severity: the skill ranks blocking, significant and cosmetic; the plan's finding record (C12) uses blocker,
major and minor. They map one to one. The synthesis promoted two findings from significant to blocking (both
confirmed Level A WCAG failures with no workaround in the component) and merged three duplicate findings
across the steps.

## Motion: brief 4(i), "Nothing animates beyond the progress bar"

The animations critique checked every interface for compliance (brief line 283). Searches: CSS `transition`,
`animation`, `@keyframes`, `scroll-behavior`, `will-change`; JS `.animate(`, `animate:`, `behavior:`,
`smooth`, `requestAnimationFrame`, `scrollIntoView`, `scrollTo`/`scrollBy`, `prefers-reduced-motion`, SMIL,
view transitions, and the library defaults of Cytoscape 3.35.0 and Driver.js 1.14.0.

| Interface | Complies? | Evidence |
|---|---|---|
| ui/ (`ui/app`, `ui/lib`) | **Complies** | The only motion is `.job-bar .sweep` (`ui/app/globals.css:301-302`), stopped under `prefers-reduced-motion` at `:303`, drawn only for an indeterminate bar (`JobProgress.tsx:74`). The two `scrollIntoView` calls (`AppGraph.tsx:604`, `ScreenshotOverlay.tsx:277`) pass no `behavior` and ui/ sets no `scroll-behavior`. App graph uses Cytoscape's `preset` layout (default `animate: false`) and instant `center`/`fit`. `test/ui-motion-guard.test.ts` guards ui/. |
| Chart viewer (`src/viewer`) | **Does not comply** | `src/viewer/viewer.js:315` and `:445`: `cy.animate` pans and zooms for 250 ms, with no reduced-motion check, also on page load from a shared link. |
| Guide client (`src/guide-client`) | **Does not comply** | `guide.js:147` `transition: all .15s` on the ring; `guide.js:96-102` leaves Driver.js at its default `animate: true` (a 400 ms overlay and popover fade); `guide.js:273` inherits the host's smooth scrolling. No `prefers-reduced-motion` check anywhere. |

The brief does not name the chart viewer or the guide; the two "does not comply" verdicts apply 4(i) because
this plan's 18 views include `viewer-graph`, `viewer-table` and `guide-card`. Whether 4(i) covers them is
listed under Remaining Questions. Either way, the motion findings stand as missing reduced-motion handling.

### Not built

Proposals to add motion. None is a finding to fix; the locked rule excludes each one.

- A shimmer on the static grey skeleton rows.
- A slide or fade for the right details panel (ui/ and the viewer panel, including a phone bottom sheet).
- An animated width change on the determinate progress fill.
- A fade in and out for the "Copied …" status and the enqueue result.
- Row reordering animation on sort (States table, Flows table, Features, the viewer table).
- Route view transitions between list and detail views.
- An animated open and close for the Columns disclosure and the viewer's phone Filters panel.
- A pulse on a queue or job row whose state just changed.
- An animated pan or zoom to the selected node in the App graph.
- A cross-fade between the viewer's graph and table views.
- The guide ring travelling between targets, or an attention pulse on the target.
- An animated hand-off when the guide card moves from a navigate step to the next control.
- Press and hover micro-interactions on buttons. (Instant hover and pressed states are not animation; they are in the polish audit's scope.)

## Known drifts (decided; not new findings)

Seen by the review and not raised:

1. **Loading skeletons.** No route has a `loading.tsx`. Decided change: brief, then code where it applies (conditional on a measured wait).
2. **Snapshots outside a set on home.** Decided change: the brief documents "Other snapshots" in view 1a.
3. **The missing Measure action** on State detail and App overview. Decided change: code, the existing `MeasureButton` labelled "Measure this snapshot". (Finding 25 is the same gap on three *other* views, Flows table, Flow detail and App graph, so it is reported.)
4. **The stale graph line.** Brief line 778 contradicts line 767 and the code follows 767. Decided change: brief.

## Findings

Totals: 2 blocker, 26 major, 32 minor (60 in all); by domain: 27 accessibility, 26 design, 7 motion.

Each record names exactly one of the 18 view ids. A finding in the shell or a shared component is filed once,
under the view where it is most visible, and its `region` names the other views it reaches.

### blocker (blocking): 2

1. `src/viewer/viewer.js:646` — Pressing '/' anywhere outside an INPUT moves focus to search: a single-character shortcut with no way to turn it off or remap it. WCAG 2.1.4 Character Key Shortcuts (Level A). [severity: blocking / blocker] [domain: accessibility] [view: viewer-graph] [page_state: loaded] (from a11y #15)

2. `src/viewer/index.html:47`, `src/viewer/viewer.js:560` — The theme button's visible text switches between 'Dark' and 'Light', but its aria-label is always 'Toggle dark mode', so in dark mode the visible word is not in the accessible name. WCAG 2.5.3 Label in Name (Level A). [severity: blocking / blocker] [domain: accessibility] [view: viewer-graph] [page_state: loaded] [condition: dark] (from a11y #16)


### major (significant): 26

3. `src/viewer/viewer.js:315`, `src/viewer/viewer.js:445` — Existing motion against brief 4(i): cy.animate pans and zooms the whole canvas over 250 ms on select and on show-flow, with no prefers-reduced-motion check; it also runs on page load from a shared link, which the person did not start. It compounds the focus and announcement gaps of the search, panel and table. The instant cy.center / cy.zoom / cy.fit remove it. [severity: significant / major] [domain: motion] [view: viewer-graph] [page_state: loaded] [condition: reduced-motion] (from motion M1 + a11y #24)

4. `src/guide-client/guide.js:285-291`, `src/guide-client/guide.js:114-131`, `src/guide-client/guide.js:147` — After the person presses the highlighted control, the ring and card stay for settleMs plus up to resolveTimeoutMs (about 4.4 s) while the next control is awaited. If the pressed control detaches, its rect is zero and the ring slides (transition) to a 12x12 box at the page's top-left with the previous step's text. No static 'finding the next step' state exists. Nielsen 1; motion against 4(i). [severity: significant / major] [domain: motion] [view: guide-card] [page_state: loading] (from motion M2)

5. `ui/app/components/ColumnPicker.tsx:165`, `ui/app/components/ColumnPicker.tsx:43-47` — Close hides the panel that holds the focused Close button, and Apply or a preset remounts the picker through its key, so focus drops to <body> after every column change. It should return to the 'Columns' toggle. WCAG 2.4.3; brief 4(i). [severity: significant / major] [domain: accessibility] [view: states-table] [page_state: loaded] (from a11y #1)

6. `ui/app/components/JobProgress.tsx:182-184`, `ui/app/components/JobProgress.tsx:232-245` — The Cancel button unmounts once the job is cancelled, done or failed (at once for a queued job), and focus falls to <body> instead of moving to Run again or Resume. Brief 4(f) 'Cancel keeps focus'. WCAG 2.4.3. [severity: significant / major] [domain: accessibility] [view: job] [page_state: cancelled] (from a11y #2)

7. `ui/app/progress/ProgressLive.tsx:223` — QueueCancel replaces the focused Cancel button with a badge span as soon as the job leaves 'queued'; focus is lost and the change is not announced (no live region), then the 1 s refresh moves the row. WCAG 2.4.3, 4.1.3; brief 4(f). [severity: significant / major] [domain: accessibility] [view: progress] [page_state: cancelled] (from a11y #3)

8. `ui/app/components/JobProgress.tsx:255-257`, `ui/app/components/MeasureButton.tsx:408-417`, `ui/app/progress/EnqueueForm.tsx:50-60` — The aria-live region mounts already holding 'Job queued' or 'Job running', so the first state after the press is not reliably announced; the 'Copied jobs/<id>.log' status span is inserted with its text too. One empty live region should stay mounted. WCAG 4.1.3; brief 4(f). [severity: significant / major] [domain: accessibility] [view: states-table] [page_state: queued] (from a11y #4)

9. `ui/app/components/PrioritiesEditor.tsx:374`, `ui/app/components/PrioritiesEditor.tsx:152-172` — <fieldset disabled={adding}> disables the focused Add rule button; focus is restored on success and field errors but not on a form-level error or a CLI error code, so the person is left at <body>. WCAG 2.4.3. [severity: significant / major] [domain: accessibility] [view: priorities] [page_state: error] (from a11y #5)

10. `ui/app/components/SuggestionList.tsx:105-110`, `ui/app/components/SuggestionList.tsx:245-249` — An invalid priority sets aria-invalid and shows an error paragraph with no live role, and focus stays on Accept, so a screen-reader user hears nothing and Accept seems to do nothing. WCAG 3.3.1, 4.1.3. [severity: significant / major] [domain: accessibility] [view: suggestions] [page_state: error] (from a11y #6)

11. `ui/app/progress/EnqueueForm.tsx:124-128`, `ui/app/progress/EnqueueForm.tsx:207`, `ui/app/progress/EnqueueForm.tsx:230` — Out-of-range session limit or chunk count errors are not announced and focus is not moved to the first invalid field. WCAG 3.3.1, 4.1.3. [severity: significant / major] [domain: accessibility] [view: progress] [page_state: error] (from a11y #7)

12. `ui/app/components/ScreenshotOverlay.css:135-140` — The box focus ring is 3 px var(--brass) with a fixed white halo; in dark mode brass is #c99a5c, 2.54:1 against the halo, below 3:1. Brief 4(d) assumes light brass (3.88:1). Pin the ring colour as --ov-ink is pinned. WCAG 1.4.11, 2.4.7. [severity: significant / major] [domain: accessibility] [view: state-detail] [page_state: loaded] [condition: dark] (from a11y #8)

13. `ui/app/components/ScreenshotOverlay.tsx:216-229`, `ui/app/components/ScreenshotOverlay.tsx:178-193` — In the thumb variant each step adds a focusable scroll region and a box button that only toggles an outline (there are no rows to reveal), about 30 extra tab stops on a 15-step flow, and the region label repeats the image alt. WCAG 2.4.3, 4.1.2. [severity: significant / major] [domain: accessibility] [view: flow-detail] [page_state: loaded] (from a11y #9)

14. `ui/app/components/graph.css:26`, `ui/app/components/graph.css:51`, `ui/app/components/graph.css:88-102` — Graph checkboxes, radios, fields, select and search are 24-30 px tall at phone width; the only <=720 px rule changes grid columns. Brief 4(i): 44 x 44 below 720 px. Every other view raises its controls to 2.75rem. [severity: significant / major] [domain: accessibility] [view: app-graph] [page_state: loaded] [size: phone] (from a11y #10)

15. `ui/app/globals.css:225`, `ui/app/globals.css:356`, `ui/app/globals.css:377-380` — Breadcrumb links are about 19 px tall and the <=720 px rule does not raise .breadcrumb a, .set-link or the stand-alone Open job page link. Brief 4(i): 24 x 24, and 44 x 44 below 720 px. [severity: significant / major] [domain: accessibility] [view: set] [page_state: loaded] [size: phone] (from a11y #11)

16. `src/viewer/viewer.js:474-478`, `src/viewer/viewer.js:486` — Sortable headers are <th tabindex=0> with key handlers, announced as headers not buttons, and each sort rebuilds the table with innerHTML so focus drops to <body>. WCAG 4.1.2, 2.4.3. [severity: significant / major] [domain: accessibility] [view: viewer-table] [page_state: loaded] (from a11y #12)

17. `src/viewer/viewer.js:482` — A row opens its screen only through a click listener on <tr>; no link, button or key handler, though the caption says to choose a row. Keyboard users can reach the screen only through search. WCAG 2.1.1. [severity: significant / major] [domain: accessibility] [view: viewer-table] [page_state: loaded] (from a11y #13)

18. `src/viewer/index.html:23-24`, `src/viewer/viewer.js:294-297`, `src/viewer/viewer.js:614-626` — The search box drives a role=listbox without combobox semantics (aria-expanded, aria-controls, aria-activedescendant) and options have no ids, so the highlighted option is never announced; 'No screen matches' is a bare li inside the listbox. WCAG 4.1.2. [severity: significant / major] [domain: accessibility] [view: viewer-graph] [page_state: loaded] (from a11y #14)

19. `src/viewer/viewer.js:321-326`, `src/viewer/viewer.js:330`, `src/viewer/viewer.js:336-338` — Closing the panel (x or Escape) hides the focused button without returning focus; in-panel links rebuild the panel with innerHTML and destroy the focused link; opening a screen from search does not move focus to the panel; Re-layout disables itself while focused. WCAG 2.4.3. [severity: significant / major] [domain: accessibility] [view: viewer-graph] [page_state: loaded] (from a11y #17)

20. `src/guide-client/guide.js:133-138`, `src/guide-client/guide.js:148-152` — Each step removes the card and inserts a new role=status card already holding the step text, which is not reliably announced; the card has no programmatic link to the highlighted element. WCAG 4.1.3. [severity: significant / major] [domain: accessibility] [view: guide-card] [page_state: loaded] (from a11y #18)

21. `src/guide-client/guide.js:158-167` — The card is appended at the end of <body>, so Stop comes after every host control in tab order; its inline style sets no focus style, so a host 'outline: none' reset hides focus; a focused Stop loses focus on teardown. WCAG 2.4.3, 2.4.7 (host-dependent). [severity: significant / major] [domain: accessibility] [view: guide-card] [page_state: loaded] (from a11y #19)

22. `ui/app/sets/[setId]/page.tsx:24-26`, `ui/app/sets/[setId]/suggestions/page.tsx:32-34`, `ui/app/sets/[setId]/features/page.tsx:59-61`, `ui/app/jobs/[id]/page.tsx:25` — No route has an error.tsx or global-error.tsx. findSet() reads the runs root with no try/catch (home wraps the same read), so a read error reaches Next's default error screen, with no 'Could not read <artifact>', designed cause or Retry. Brief 4(g) Error; Nielsen 9. [severity: significant / major] [domain: design] [view: set] [page_state: error] (from design S1)

23. `ui/app/snapshots/[id]/states/page.tsx:482-511`, `ui/app/snapshots/[id]/states/page.tsx:398`, `ui/app/components/ColumnPicker.tsx:43-47` — Scope, curves and Group by route apply only on Apply, so the controls can show a choice the table does not; the column picker builds its URL from the server-side params and silently drops an unapplied scope or curves change. App graph applies the same controls at once (GraphColorControls.tsx:59-69), so identical controls behave two ways. Nielsen 1, 4, 5; brief 4(h). [severity: significant / major] [domain: design] [view: states-table] [page_state: loaded] (from design S2)

24. `ui/app/snapshots/[id]/states/page.tsx:438-456`, `ui/app/snapshots/[id]/overview/page.tsx:503-524`, `ui/app/graph/[id]/page.tsx:98-119` — The snapshot tabs are copied inline three times and disagree on parameters: links to and from Graph drop curves and scope although /graph/[id] reads both, so opening Graph after choosing a curves version silently switches curves. State detail has no snapshot tabs. Brief 4(h), brief section 5; Nielsen 4. [severity: significant / major] [domain: design] [view: states-table] [page_state: loaded] (from design S3)

25. `ui/app/sets/[setId]/flows/page.tsx:517-520`, `ui/app/sets/[setId]/flows/page.tsx:593-597` — The Flows table shows the 'Re-measure needed' stale badge with no Re-measure button, and its not-measured notice gives only a CLI command; the States table pairs both with MeasureButton. Brief 4(g) Stale ('the badge sits next to a Re-measure button'), brief 10a; Nielsen 3, 7. [severity: significant / major] [domain: design] [view: flows-table] [page_state: stale] (from design S4)

26. `ui/app/jobs/[id]/JobPageView.tsx:25-28`, `ui/app/jobs/[id]/JobPageView.tsx:76-79`, `ui/app/jobs/[id]/JobPageView.tsx:105` — The job page title is 'kind · member' and nothing names the crawl set or snapshot the job belongs to, though the set is known on the server for crawl jobs; the kind appears three ways (h1 label, JobProgress Kind, raw id in the facts table). Brief Shell 'Job progress page' (title: kind and target); Nielsen 1, 4, 6. [severity: significant / major] [domain: design] [view: job] [page_state: loaded] (from design S5)

27. `src/viewer/shared.js:9-20`, `src/viewer/viewer.js:500-502`, `src/viewer/viewer.js:453`, `src/viewer/viewer.js:150` — The viewer's 'Score' is a 0-100 value drawn in a blue ramp, while in ui/ blue means 'relative (not a score)' and score is a 0-1 orange pill; it also says 'screens' and 'Depth' where ui/ says 'state' and 'discovery depth'. The same word and hue mean opposite things across the two tools. Brief 4(a), 4(h) Words; Nielsen 2, 4. [severity: significant / major] [domain: design] [view: viewer-graph] [page_state: loaded] [condition: light] (from design S6)

28. `src/guide-client/guide.js:259-263`, `src/guide-client/guide.js:372-378` — A navigate step (or a step with no control) shows a card but never advances the index, and save() stores that index; after navigating, resume() restores the same step, and on a single-page host the card stays forever. The URL in the card is plain text. Only Stop gets out. Nielsen 1, 3. [severity: significant / major] [domain: design] [view: guide-card] [page_state: loaded] (from design S7)


### minor (cosmetic): 32

29. `src/guide-client/guide.js:147` — Existing motion: the ring's 'transition: all .15s' (width and height included) chases a moving target every frame with no reduced-motion handling, and the card, which has no transition, drifts apart from it. Removing the declaration fixes it. [severity: cosmetic / minor] [domain: motion] [view: guide-card] [page_state: loaded] [condition: reduced-motion] (from motion M3 + a11y #27)

30. `src/guide-client/guide.js:96-102` — Existing motion from a library default: the Driver.js config omits animate:false, and Driver 1.14.0 defaults to animate:true (400 ms fade of overlay and popover, driver.css @keyframes animate-fade-in), also under reduced motion; the instance is rebuilt every step, so the page dims and clears at each step. [severity: cosmetic / minor] [domain: motion] [view: guide-card] [page_state: loaded] [condition: reduced-motion] (from motion M4 + a11y #27)

31. `src/guide-client/guide.js:273` — scrollIntoView without a behavior inherits the host's scroll-behavior, so on a host with smooth scrolling every step smooth-scrolls, also under reduced motion; Driver's own scroll does the same. [severity: cosmetic / minor] [domain: motion] [view: guide-card] [page_state: loaded] [condition: reduced-motion] (from motion M5)

32. `ui/app/components/JobProgress.tsx:74`, `ui/app/globals.css:303` — Under reduced motion the stopped indeterminate sweep is a static ink block over 0-30 % of the track, the same as a determinate bar at 30 %. Brief 4(f) asks for an indeterminate bar; the text and aria-valuetext carry the truth, the visual misleads. A static full-width hatched track would fix it. [severity: cosmetic / minor] [domain: motion] [view: job] [page_state: loading] [condition: reduced-motion] (from motion M6)

33. `src/guide-client/guide.js:114-131` — The per-frame loop writes left/top/width/height and then reads card.offsetHeight and the target's rect every frame for the whole walk, forcing layout even when nothing moves. [severity: cosmetic / minor] [domain: motion] [view: guide-card] [page_state: loaded] (from motion M7)

34. `ui/app/snapshots/[id]/overview/overview.css:57` — The widest non-States table keeps its Feature row header non-sticky; brief 4(i) asks for a sticky first column on wide tables (the regions are labelled and focusable). [severity: cosmetic / minor] [domain: accessibility] [view: app-overview] [page_state: loaded] [size: phone] (from a11y #20)

35. `ui/app/snapshots/[id]/states/states-table.css:55-61`, `ui/app/snapshots/[id]/states/page.tsx:265` — Only body row headers are sticky; the Route and State column headers scroll away sideways. Sorting is a full GET reload, so keyboard focus returns to the document start after each sort. [severity: cosmetic / minor] [domain: accessibility] [view: states-table] [page_state: loaded] (from a11y #21)

36. `ui/app/components/metric-tree.css:53`, `ui/app/sets/[setId]/flows/flows.css:14` — 0.7rem text is below the brief 3.2 type floor of 0.75rem. [severity: cosmetic / minor] [domain: accessibility] [view: state-detail] [page_state: loaded] (from a11y #22)

37. `ui/app/snapshots/[id]/states/states-table.css:39`, `ui/app/components/AppGraph.tsx:680`, `ui/app/components/GraphColorControls.tsx:316`, `ui/app/components/GraphColorControls.tsx:327` — .btn:disabled is defined only in the States table stylesheet, so App graph's disabled Fit and Priorities' disabled Cancel and Keep look enabled; disabled Scope and Curves do not point at the explanatory note that Colour by uses. [severity: cosmetic / minor] [domain: accessibility] [view: app-graph] [page_state: loading] (from a11y #23)

38. `src/viewer/shared.js:12-19`, `src/viewer/viewer.js:138-156` — Edges are about 1.96:1 (light) and 2.23:1 (dark); the lightest score node is 2.06:1 with no border, so score is fill alone on the canvas. Text equivalents exist in the table and panel. WCAG 1.4.11, 1.4.1. [severity: cosmetic / minor] [domain: accessibility] [view: viewer-graph] [page_state: loaded] [condition: light] (from a11y #25)

39. `src/viewer/index.html:52` — role=application sits on a non-focusable canvas with no keyboard handling; role=img with the existing label fits. [severity: cosmetic / minor] [domain: accessibility] [view: viewer-graph] [page_state: loaded] (from a11y #26)

40. `src/guide-client/guide.js:243-244` — A capture-phase Escape listener stops the walk on any Escape, including one meant to close a host dialog that is a step of the flow. [severity: cosmetic / minor] [domain: accessibility] [view: guide-card] [page_state: loaded] (from a11y #28)

41. `src/guide-client/guide.js:146-147` — The ring is #2563eb with a same-hue halo, 1.41:1 on a mid-blue host background; ui/'s overlay uses ink with a white halo to read on any pixels. WCAG 1.4.11, host-dependent. [severity: cosmetic / minor] [domain: accessibility] [view: guide-card] [page_state: loaded] (from a11y #29)

42. `ui/app/snapshots/[id]/states/[stateId]/page.tsx:48` — Detail pages have a static title ('State · Ariadne', 'Flow · Ariadne', 'Crawl set · Ariadne'), so open tabs cannot be told apart; the job page already builds its own. WCAG 2.4.2; Nielsen 6. [severity: cosmetic / minor] [domain: design] [view: state-detail] [page_state: loaded] (from design C1)

43. `ui/app/not-found.tsx:5-8` — The 404 says 'no page, job or snapshot with this id' for every kind of thing; brief 4(g) asks for 'no <thing> with this id in the runs root', and the job page's own missing state words it differently. Brief 4(g); Nielsen 4, 9. [severity: cosmetic / minor] [domain: design] [view: not-found] [page_state: error] (from design C2)

44. `ui/app/progress/ProgressLive.tsx:95`, `ui/app/progress/ProgressLive.tsx:103-142`, `ui/app/components/JobProgress.tsx:358-395` — Running now shows the same facts two or three times (member, cycle, phase, frontier, states, coverage in the meta line, the progress text and the tiles). Brief item 7; Nielsen 8. [severity: cosmetic / minor] [domain: design] [view: progress] [page_state: running] (from design C3)

45. `ui/app/progress/page.tsx:259` — Product copy says the worker is 'started by hand on dragon', naming one machine. Nielsen 2. [severity: cosmetic / minor] [domain: design] [view: progress] [page_state: loaded] (from design C4)

46. `ui/app/components/JobProgress.tsx:285-290`, `ui/app/components/MeasureButton.tsx:148-153` — 'Open the running job' goes to /progress from JobProgress but to /jobs/<id> from the MeasureButton refusal: one label, two places. Nielsen 4; brief 4(f). [severity: cosmetic / minor] [domain: design] [view: states-table] [page_state: error] (from design C5)

47. `ui/app/sets/[setId]/flows/[flowId]/page.tsx:188`, `ui/app/sets/[setId]/flows/[flowId]/page.tsx:260-263` — A not-found flow prints 'Reason recorded by measure:' and the stored error text (up to 400 characters, possibly a ConfigError message); brief 10b specifies only the badge and 'No path matched this flow at <viewport>.' Spirit of 4(c)/(f): never the raw error. [severity: cosmetic / minor] [domain: design] [view: flow-detail] [page_state: error] (from design C6)

48. `ui/app/sets/[setId]/page.tsx:65-86`, `ui/app/components/MembersTable.tsx:116-128` — The fact tiles omit the config path the brief lists, and the Open column lists States and App overview but not Graph. Brief 1b. [severity: cosmetic / minor] [domain: design] [view: set] [page_state: loaded] (from design C7)

49. `ui/app/sets/[setId]/compare/page.tsx:489-507` — The legend sits in a panel below the table, not in the context bar as on the States table, so on a long table the key is far from the coloured cells. Brief 4(a)/4(h); Nielsen 4, 6. [severity: cosmetic / minor] [domain: design] [view: viewport-compare] [page_state: loaded] (from design C8)

50. `ui/app/components/SetTabs.tsx:132-137`, `ui/app/targets/[target]/priorities/page.tsx:34-45` — Priorities sits in the set tabs but leaves the set: the page has no set tabs and its breadcrumb has no set, so there is no way back. Nielsen 3, 4. [severity: cosmetic / minor] [domain: design] [view: priorities] [page_state: loaded] (from design C9)

51. `ui/app/components/graph.css:10-11`, `ui/app/components/graph.css:20-21`, `ui/app/components/AppGraph.tsx:158-159` — Edge kinds use blue (performed) and orange (inferred), the two hues reserved for the relative and score palettes; with Colour by on, orange edges sit beside orange score nodes. The dash already carries the meaning. Brief 4(a); Nielsen 4. [severity: cosmetic / minor] [domain: design] [view: app-graph] [page_state: loaded] [condition: light] (from design C10)

52. `ui/app/sets/[setId]/features/page.tsx:167-169`, `ui/app/sets/[setId]/features/page.tsx:204-209` — The h1 'Features · n' is followed at once by an h2 'Features n', and the empty state prints the placeholder 'ariadne features <run-dir>' although the run id is known. Brief 4(g) Empty; Nielsen 6, 8. [severity: cosmetic / minor] [domain: design] [view: features] [page_state: empty] (from design C11)

53. `ui/app/snapshots/[id]/states/[stateId]/page.tsx:346-348` — A state with no title renders empty quotes in the h1; compare falls back to '(no title)'. Nielsen 4. [severity: cosmetic / minor] [domain: design] [view: state-detail] [page_state: loaded] (from design C12)

54. `ui/app/components/SuggestionList.tsx:170-171`, `ui/app/components/Badges.tsx:200-204` — A suggestion shows 'score n', an integer evidence rank, reusing the word kept for the calibrated 0-1 score; 'Rejected', a user decision, gets the failure tone. Brief 4(h) Words, 4(j); Nielsen 2. [severity: cosmetic / minor] [domain: design] [view: suggestions] [page_state: loaded] (from design C13)

55. `ui/app/components/ColumnPicker.tsx:101-131` — Each family is a plain, always-open fieldset rather than the collapsible group with a 'k of n' count the brief specifies. Brief 4(b); progressive disclosure. [severity: cosmetic / minor] [domain: design] [view: states-table] [page_state: loaded] (from design C14)

56. `src/viewer/viewer.js:340-345`, `src/viewer/viewer.js:452-455` — One measure has different names in the panel and the table ('Clicks from start' / 'Depth', 'Above the fold' / 'Above fold', 'Open dialogs' / 'Dialogs', 'Form fields' / 'Fields'). Nielsen 4. [severity: cosmetic / minor] [domain: design] [view: viewer-table] [page_state: loaded] (from design C15)

57. `src/viewer/viewer.js:567-575` — The shareable hash keeps run, query, node and flow but drops the quick-filter chips, Hide others, Table mode and the sort, so a shared link shows different matches. Nielsen 6; by analogy with brief 4(h). [severity: cosmetic / minor] [domain: design] [view: viewer-graph] [page_state: loaded] (from design C16)

58. `src/viewer/viewer.js:482`, `src/viewer/viewer.js:489-493`, `src/viewer/index.html:38-48` — In table mode Fit, Re-layout, Show not-pressed, PNG and SVG stay enabled and act on the hidden graph; clicking a row leaves table mode and loses the scroll position; eight buttons and a checkbox share one ungrouped row. Nielsen 1, 3, 8. [severity: cosmetic / minor] [domain: design] [view: viewer-table] [page_state: loaded] (from design C17)

59. `src/viewer/viewer.js:275` — A layout failure writes 'Layout failed: ' and the raw error message into the filter-expression error slot, so it reads as a filter syntax problem. Nielsen 9. [severity: cosmetic / minor] [domain: design] [view: viewer-graph] [page_state: error] (from design C18)

60. `src/guide-client/guide.js:33`, `src/guide-client/guide.js:317-334`, `src/guide-client/guide.js:355-357` — The default 'Done.' text is never shown (finish removes the card silently); the not-found card has an empty title line and only Stop; the lost card offers no retry; the Driver path shows 'x' where the built-in card shows 'Stop'. Nielsen 1, 4, 9. [severity: cosmetic / minor] [domain: design] [view: guide-card] [page_state: empty] (from design C19)


### Verified as passing (no finding)

- Skip link to `main#main` (`layout.tsx:34`, `:54`); landmarks banner, nav Primary, nav Breadcrumb, main, complementary; one h1 per route.
- `<th scope>`, `<caption>` and `aria-sort` with buttons in sortable headers on the States table, Flows table and Features; labelled, focusable scroll regions; sticky first column on States, Flows and Compare.
- Focus ring 2 px brass, 2 px offset (`globals.css:127-130`). Badges are always an icon plus a word.
- ScreenshotOverlay, full variant, matches brief 4(d).
- The ViewportSwitcher chooser handles Escape and arrow keys. The Features sort is announced. Suggestions and Priorities move focus after row writes.
- Every ui/ text and token pair computed is at least 4.5:1 in both themes (lowest 4.78:1). Borders are at least 3:1.
- Calibration wording 4(c), the job texts of 4(f), the badge vocabulary 4(j), the coverage notices and the 7-group limit hold on the views read.

## Recommended Changes

- **Chart viewer, the two Level A failures:** give the `/` shortcut an off switch or limit it to when the canvas region has focus; put the visible word in the theme button's accessible name, or keep the label and the text the same.
- **Focus management after client-side changes:** ColumnPicker, JobProgress and QueueCancel Cancel, the Priorities add form, the viewer panel and table. Return focus to the control that opened the change, or to its replacement. Keyboard and screen-reader users currently restart from the top of the document.
- **Live regions:** keep one live region mounted and empty for the life of the Measure / Add to queue block and of the guide card, then update its text. A region inserted already holding text is not reliably announced.
- **Viewer and guide motion:** use instant `cy.center`/`cy.fit` in place of `cy.animate`; pass `animate: false` to Driver.js; drop the ring's transition; scroll with `behavior: 'instant'`. Each change removes motion; none adds any.
- **An `error.tsx`** for the route segments (and `global-error.tsx`) carrying the brief 4(g) panel: "Could not read `<artifact>`", a cause and Retry.
- **One shared SnapshotTabs component** that carries `curves` and `scope` to every tab. It removes the three copies that drifted (finding 24).
- **One commit model for the context bar.** Either apply on change everywhere, as the App graph does, or have one Apply that also carries pending scope and curves into the column picker.
- **Re-measure next to every "Re-measure needed" badge** (Flows table, Flow detail, App graph), as on the States table.
- **Phone targets:** raise the App graph controls, breadcrumb links and stand-alone links to 2.75rem below 720 px, as the other views do.

## Changes Made

(Left empty: this is an audit, not a fix pass. No source file was changed.)

## Remaining Questions

- **Scope of the animation rule.** Does brief 4(i), and the rest of section 4 (44 px targets, the brass focus ring), cover the chart viewer and the guide client? Their motion findings stand either way. Severity and fix wording depend on the answer. The motion guard walks ui/ only.
- **Viewer vocabulary.** The viewer's "Score" (0–100, blue) and "screens" contradict ui/'s palettes and words (finding 27). Re-palette and rename the viewer, or declare the chart site a separate product with its own vocabulary?
- **`/progress` refreshes every second** with no pause. WCAG 2.2.2 applies unless live updating is essential to a progress monitor. The infinite sweep can also run longer than 5 s; the brief allows it.
- **Guide card interaction model.** Should the card take focus, sit next to its target in DOM order, or point at it with `aria-describedby`?
- **Job target on the job page** (finding 26) may need a field on the job projection. That is a data-contract decision.
- **Not checked at runtime:** zero axe violations, screen-reader announcements, Next's production error screen, the guide's navigate loop in a single-page host. All need a browser; this was a source review.

## Summary

ui/ is in good shape:

- It is visibly in the Portunus family, follows its section-6 specs closely on content and wording, passes AA text contrast throughout, and complies with the animation rule.
- Its weaknesses are in how the views fit together: no route error boundary, two commit models for the same context-bar controls, snapshot tabs copied three times that drop the curves choice, and Re-measure badges without the action.
- Its accessibility gaps are mostly focus loss and late announcements after client-side changes, plus phone target sizes on the App graph and breadcrumbs.

The chart viewer and the guide card sit outside ui/'s design system and carry the weakest work:

- the only two Level A failures;
- mouse-only table rows and a search with no combobox semantics;
- motion that breaks the locked rule with no reduced-motion handling;
- a viewer vocabulary that contradicts ui/'s palettes;
- a guide that can stall on a navigate step and leaves a stale ring sliding into the page corner.

There are 60 findings, none of which needs a redesign.

## Verdict

needs_revision

Two findings are blocking (`viewer-graph`: WCAG 2.1.4 and 2.5.3, both Level A). Under the synthesis criteria,
one blocking finding is enough for `needs_revision`; without those two the verdict would be
`needs_optimization`.

## Finding records (C12 shape)

Source `design-review`. No record carries an `id`: `fix-round-1-intake` assigns ids in
`scripts/ui-quality/findings.ts`. Each record has `persona`, `criterion`, `check` and `image_sha256` null,
`confirmation` `none` and `status` `open`. `text` and `note` are quoted data.

```json
[
  {
    "schema": 1,
    "source": "design-review",
    "view": "viewer-graph",
    "page_state": "loaded",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "blocker",
    "region": "document-level keydown",
    "text": "Pressing '/' anywhere outside an INPUT moves focus to search: a single-character shortcut with no way to turn it off or remap it. WCAG 2.1.4 Character Key Shortcuts (Level A).",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "a11y #15; src/viewer/viewer.js:646; Verified in source by the synthesis step. Promoted from significant: a confirmed Level A failure with no workaround in the component.",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "viewer-graph",
    "page_state": "loaded",
    "size": null,
    "condition": "dark",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "blocker",
    "region": "filters bar, theme button",
    "text": "The theme button's visible text switches between 'Dark' and 'Light', but its aria-label is always 'Toggle dark mode', so in dark mode the visible word is not in the accessible name. WCAG 2.5.3 Label in Name (Level A).",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "a11y #16; src/viewer/index.html:47; src/viewer/viewer.js:560; Verified in source by the synthesis step. Promoted from significant: a confirmed Level A failure.",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "viewer-graph",
    "page_state": "loaded",
    "size": null,
    "condition": "reduced-motion",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "major",
    "region": "graph canvas; triggered from viewer-table rows, search, panel links, flow buttons and on load from #n= / #flow=",
    "text": "Existing motion against brief 4(i): cy.animate pans and zooms the whole canvas over 250 ms on select and on show-flow, with no prefers-reduced-motion check; it also runs on page load from a shared link, which the person did not start. It compounds the focus and announcement gaps of the search, panel and table. The instant cy.center / cy.zoom / cy.fit remove it.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "motion M1 + a11y #24; src/viewer/viewer.js:315; src/viewer/viewer.js:445; Whether 4(i) covers the chart viewer is an open scope decision (the brief does not name it); without 4(i) this still stands as missing reduced-motion handling.",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "guide-card",
    "page_state": "loading",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "major",
    "region": "built-in ring and card between steps",
    "text": "After the person presses the highlighted control, the ring and card stay for settleMs plus up to resolveTimeoutMs (about 4.4 s) while the next control is awaited. If the pressed control detaches, its rect is zero and the ring slides (transition) to a 12x12 box at the page's top-left with the previous step's text. No static 'finding the next step' state exists. Nielsen 1; motion against 4(i).",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "motion M2; src/guide-client/guide.js:285-291; src/guide-client/guide.js:114-131; src/guide-client/guide.js:147; Fix is static: clear or show a waiting card in the listen handler and hide the ring when the target has no box.",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "states-table",
    "page_state": "loaded",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "major",
    "region": "context bar, Columns disclosure; same component on viewport-compare and flows-table",
    "text": "Close hides the panel that holds the focused Close button, and Apply or a preset remounts the picker through its key, so focus drops to <body> after every column change. It should return to the 'Columns' toggle. WCAG 2.4.3; brief 4(i).",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "a11y #1; ui/app/components/ColumnPicker.tsx:165; ui/app/components/ColumnPicker.tsx:43-47",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "job",
    "page_state": "cancelled",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "major",
    "region": "JobProgress actions row; also progress Running now, inline Measure on set and states-table, enqueue result",
    "text": "The Cancel button unmounts once the job is cancelled, done or failed (at once for a queued job), and focus falls to <body> instead of moving to Run again or Resume. Brief 4(f) 'Cancel keeps focus'. WCAG 2.4.3.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "a11y #2; ui/app/components/JobProgress.tsx:182-184; ui/app/components/JobProgress.tsx:232-245",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "progress",
    "page_state": "cancelled",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "major",
    "region": "Queue table, last column",
    "text": "QueueCancel replaces the focused Cancel button with a badge span as soon as the job leaves 'queued'; focus is lost and the change is not announced (no live region), then the 1 s refresh moves the row. WCAG 2.4.3, 4.1.3; brief 4(f).",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "a11y #3; ui/app/progress/ProgressLive.tsx:223",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "states-table",
    "page_state": "queued",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "major",
    "region": "inline progress under Measure / Re-measure; also set (Re-measure set) and progress (Add to queue result)",
    "text": "The aria-live region mounts already holding 'Job queued' or 'Job running', so the first state after the press is not reliably announced; the 'Copied jobs/<id>.log' status span is inserted with its text too. One empty live region should stay mounted. WCAG 4.1.3; brief 4(f).",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "a11y #4; ui/app/components/JobProgress.tsx:255-257; ui/app/components/MeasureButton.tsx:408-417; ui/app/progress/EnqueueForm.tsx:50-60; Not verified with assistive technology.",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "priorities",
    "page_state": "error",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "major",
    "region": "Add a rule panel",
    "text": "<fieldset disabled={adding}> disables the focused Add rule button; focus is restored on success and field errors but not on a form-level error or a CLI error code, so the person is left at <body>. WCAG 2.4.3.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "a11y #5; ui/app/components/PrioritiesEditor.tsx:374; ui/app/components/PrioritiesEditor.tsx:152-172",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "suggestions",
    "page_state": "error",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "major",
    "region": "New section, card, Priority field",
    "text": "An invalid priority sets aria-invalid and shows an error paragraph with no live role, and focus stays on Accept, so a screen-reader user hears nothing and Accept seems to do nothing. WCAG 3.3.1, 4.1.3.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "a11y #6; ui/app/components/SuggestionList.tsx:105-110; ui/app/components/SuggestionList.tsx:245-249",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "progress",
    "page_state": "error",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "major",
    "region": "Start or resume a crawl form",
    "text": "Out-of-range session limit or chunk count errors are not announced and focus is not moved to the first invalid field. WCAG 3.3.1, 4.1.3.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "a11y #7; ui/app/progress/EnqueueForm.tsx:124-128; ui/app/progress/EnqueueForm.tsx:207; ui/app/progress/EnqueueForm.tsx:230",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "state-detail",
    "page_state": "loaded",
    "size": null,
    "condition": "dark",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "major",
    "region": "screenshot boxes when focused; same CSS on flow-detail thumbnails",
    "text": "The box focus ring is 3 px var(--brass) with a fixed white halo; in dark mode brass is #c99a5c, 2.54:1 against the halo, below 3:1. Brief 4(d) assumes light brass (3.88:1). Pin the ring colour as --ov-ink is pinned. WCAG 1.4.11, 2.4.7.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "a11y #8; ui/app/components/ScreenshotOverlay.css:135-140",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "flow-detail",
    "page_state": "loaded",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "major",
    "region": "Steps table, From state thumbnails",
    "text": "In the thumb variant each step adds a focusable scroll region and a box button that only toggles an outline (there are no rows to reveal), about 30 extra tab stops on a 15-step flow, and the region label repeats the image alt. WCAG 2.4.3, 4.1.2.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "a11y #9; ui/app/components/ScreenshotOverlay.tsx:216-229; ui/app/components/ScreenshotOverlay.tsx:178-193",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "app-graph",
    "page_state": "loaded",
    "size": "phone",
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "major",
    "region": "Graph options bar and the state-list search",
    "text": "Graph checkboxes, radios, fields, select and search are 24-30 px tall at phone width; the only <=720 px rule changes grid columns. Brief 4(i): 44 x 44 below 720 px. Every other view raises its controls to 2.75rem.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "a11y #10; ui/app/components/graph.css:26; ui/app/components/graph.css:51; ui/app/components/graph.css:88-102",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "set",
    "page_state": "loaded",
    "size": "phone",
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "major",
    "region": "breadcrumb on every view below home; home's per-set Priorities link; Open job page links (MeasureButton.css:5, progress.css:27)",
    "text": "Breadcrumb links are about 19 px tall and the <=720 px rule does not raise .breadcrumb a, .set-link or the stand-alone Open job page link. Brief 4(i): 24 x 24, and 44 x 44 below 720 px.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "a11y #11; ui/app/globals.css:225; ui/app/globals.css:356; ui/app/globals.css:377-380",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "viewer-table",
    "page_state": "loaded",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "major",
    "region": "table header row",
    "text": "Sortable headers are <th tabindex=0> with key handlers, announced as headers not buttons, and each sort rebuilds the table with innerHTML so focus drops to <body>. WCAG 4.1.2, 2.4.3.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "a11y #12; src/viewer/viewer.js:474-478; src/viewer/viewer.js:486",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "viewer-table",
    "page_state": "loaded",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "major",
    "region": "table body rows",
    "text": "A row opens its screen only through a click listener on <tr>; no link, button or key handler, though the caption says to choose a row. Keyboard users can reach the screen only through search. WCAG 2.1.1.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "a11y #13; src/viewer/viewer.js:482",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "viewer-graph",
    "page_state": "loaded",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "major",
    "region": "filters bar, search",
    "text": "The search box drives a role=listbox without combobox semantics (aria-expanded, aria-controls, aria-activedescendant) and options have no ids, so the highlighted option is never announced; 'No screen matches' is a bare li inside the listbox. WCAG 4.1.2.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "a11y #14; src/viewer/index.html:23-24; src/viewer/viewer.js:294-297; src/viewer/viewer.js:614-626",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "viewer-graph",
    "page_state": "loaded",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "major",
    "region": "Screen details panel; Re-layout button (viewer.js:262)",
    "text": "Closing the panel (x or Escape) hides the focused button without returning focus; in-panel links rebuild the panel with innerHTML and destroy the focused link; opening a screen from search does not move focus to the panel; Re-layout disables itself while focused. WCAG 2.4.3.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "a11y #17; src/viewer/viewer.js:321-326; src/viewer/viewer.js:330; src/viewer/viewer.js:336-338",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "guide-card",
    "page_state": "loaded",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "major",
    "region": "built-in card",
    "text": "Each step removes the card and inserts a new role=status card already holding the step text, which is not reliably announced; the card has no programmatic link to the highlighted element. WCAG 4.1.3.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "a11y #18; src/guide-client/guide.js:133-138; src/guide-client/guide.js:148-152; Not verified with assistive technology.",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "guide-card",
    "page_state": "loaded",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "major",
    "region": "built-in card, Stop button",
    "text": "The card is appended at the end of <body>, so Stop comes after every host control in tab order; its inline style sets no focus style, so a host 'outline: none' reset hides focus; a focused Stop loses focus on teardown. WCAG 2.4.3, 2.4.7 (host-dependent).",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "a11y #19; src/guide-client/guide.js:158-167",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "set",
    "page_state": "error",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "major",
    "region": "whole page; also features, suggestions, job and any route whose read throws outside its own try",
    "text": "No route has an error.tsx or global-error.tsx. findSet() reads the runs root with no try/catch (home wraps the same read), so a read error reaches Next's default error screen, with no 'Could not read <artifact>', designed cause or Retry. Brief 4(g) Error; Nielsen 9.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "design S1; ui/app/sets/[setId]/page.tsx:24-26; ui/app/sets/[setId]/suggestions/page.tsx:32-34; ui/app/sets/[setId]/features/page.tsx:59-61; ui/app/jobs/[id]/page.tsx:25; Absence of error.tsx and global-error.tsx confirmed by the synthesis step.",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "states-table",
    "page_state": "loaded",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "major",
    "region": "context bar; also viewport-compare, flows-table, app-overview and the state-detail metric tree",
    "text": "Scope, curves and Group by route apply only on Apply, so the controls can show a choice the table does not; the column picker builds its URL from the server-side params and silently drops an unapplied scope or curves change. App graph applies the same controls at once (GraphColorControls.tsx:59-69), so identical controls behave two ways. Nielsen 1, 4, 5; brief 4(h).",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "design S2; ui/app/snapshots/[id]/states/page.tsx:482-511; ui/app/snapshots/[id]/states/page.tsx:398; ui/app/components/ColumnPicker.tsx:43-47",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "states-table",
    "page_state": "loaded",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "major",
    "region": "snapshot tabs under the title; also app-overview and app-graph; state-detail has none",
    "text": "The snapshot tabs are copied inline three times and disagree on parameters: links to and from Graph drop curves and scope although /graph/[id] reads both, so opening Graph after choosing a curves version silently switches curves. State detail has no snapshot tabs. Brief 4(h), brief section 5; Nielsen 4.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "design S3; ui/app/snapshots/[id]/states/page.tsx:438-456; ui/app/snapshots/[id]/overview/page.tsx:503-524; ui/app/graph/[id]/page.tsx:98-119",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "flows-table",
    "page_state": "stale",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "major",
    "region": "title row and notices; also flow-detail (flows/[flowId]/page.tsx:228) and app-graph (graph/[id]/page.tsx:217)",
    "text": "The Flows table shows the 'Re-measure needed' stale badge with no Re-measure button, and its not-measured notice gives only a CLI command; the States table pairs both with MeasureButton. Brief 4(g) Stale ('the badge sits next to a Re-measure button'), brief 10a; Nielsen 3, 7.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "design S4; ui/app/sets/[setId]/flows/page.tsx:517-520; ui/app/sets/[setId]/flows/page.tsx:593-597; Known drift 3 covers only State detail and App overview; this is the same gap on three other views, so it is reported.",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "job",
    "page_state": "loaded",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "major",
    "region": "title row and facts table",
    "text": "The job page title is 'kind · member' and nothing names the crawl set or snapshot the job belongs to, though the set is known on the server for crawl jobs; the kind appears three ways (h1 label, JobProgress Kind, raw id in the facts table). Brief Shell 'Job progress page' (title: kind and target); Nielsen 1, 4, 6.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "design S5; ui/app/jobs/[id]/JobPageView.tsx:25-28; ui/app/jobs/[id]/JobPageView.tsx:76-79; ui/app/jobs/[id]/JobPageView.tsx:105; Not verified whether a measure job's target is derivable from the job projection.",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "viewer-graph",
    "page_state": "loaded",
    "size": null,
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "major",
    "region": "canvas node fills, legend, search results, details panel; also the viewer-table Score column",
    "text": "The viewer's 'Score' is a 0-100 value drawn in a blue ramp, while in ui/ blue means 'relative (not a score)' and score is a 0-1 orange pill; it also says 'screens' and 'Depth' where ui/ says 'state' and 'discovery depth'. The same word and hue mean opposite things across the two tools. Brief 4(a), 4(h) Words; Nielsen 2, 4.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "design S6; src/viewer/shared.js:9-20; src/viewer/viewer.js:500-502; src/viewer/viewer.js:453; src/viewer/viewer.js:150; Needs a decision: re-palette or rename in the viewer, or declare the chart site a separate vocabulary.",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "guide-card",
    "page_state": "loaded",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "major",
    "region": "built-in card or Driver popover on a navigate step",
    "text": "A navigate step (or a step with no control) shows a card but never advances the index, and save() stores that index; after navigating, resume() restores the same step, and on a single-page host the card stays forever. The URL in the card is plain text. Only Stop gets out. Nielsen 1, 3.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "design S7; src/guide-client/guide.js:259-263; src/guide-client/guide.js:372-378; Index handling confirmed in source by the synthesis step; not run in a browser.",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "guide-card",
    "page_state": "loaded",
    "size": null,
    "condition": "reduced-motion",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "highlight ring",
    "text": "Existing motion: the ring's 'transition: all .15s' (width and height included) chases a moving target every frame with no reduced-motion handling, and the card, which has no transition, drifts apart from it. Removing the declaration fixes it.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "motion M3 + a11y #27; src/guide-client/guide.js:147",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "guide-card",
    "page_state": "loaded",
    "size": null,
    "condition": "reduced-motion",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "Driver overlay and popover",
    "text": "Existing motion from a library default: the Driver.js config omits animate:false, and Driver 1.14.0 defaults to animate:true (400 ms fade of overlay and popover, driver.css @keyframes animate-fade-in), also under reduced motion; the instance is rebuilt every step, so the page dims and clears at each step.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "motion M4 + a11y #27; src/guide-client/guide.js:96-102; Driver default read from node_modules/driver.js/dist/driver.js.mjs (animate:!0).",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "guide-card",
    "page_state": "loaded",
    "size": null,
    "condition": "reduced-motion",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "host page scroll at each step",
    "text": "scrollIntoView without a behavior inherits the host's scroll-behavior, so on a host with smooth scrolling every step smooth-scrolls, also under reduced motion; Driver's own scroll does the same.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "motion M5; src/guide-client/guide.js:273; Not verified across browsers.",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "job",
    "page_state": "loading",
    "size": null,
    "condition": "reduced-motion",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "JobProgress bar; also progress, enqueue result, inline Measure",
    "text": "Under reduced motion the stopped indeterminate sweep is a static ink block over 0-30 % of the track, the same as a determinate bar at 30 %. Brief 4(f) asks for an indeterminate bar; the text and aria-valuetext carry the truth, the visual misleads. A static full-width hatched track would fix it.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "motion M6; ui/app/components/JobProgress.tsx:74; ui/app/globals.css:303",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "guide-card",
    "page_state": "loaded",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "ring and card positioning",
    "text": "The per-frame loop writes left/top/width/height and then reads card.offsetHeight and the target's rect every frame for the whole walk, forcing layout even when nothing moves.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "motion M7; src/guide-client/guide.js:114-131; Not measured.",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "app-overview",
    "page_state": "loaded",
    "size": "phone",
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "Completeness by feature (per viewport); also features.css:24, flows.css:34-37, home Other snapshots",
    "text": "The widest non-States table keeps its Feature row header non-sticky; brief 4(i) asks for a sticky first column on wide tables (the regions are labelled and focusable).",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "a11y #20; ui/app/snapshots/[id]/overview/overview.css:57",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "states-table",
    "page_state": "loaded",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "table header; flows-table shares the CSS",
    "text": "Only body row headers are sticky; the Route and State column headers scroll away sideways. Sorting is a full GET reload, so keyboard focus returns to the document start after each sort.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "a11y #21; ui/app/snapshots/[id]/states/states-table.css:55-61; ui/app/snapshots/[id]/states/page.tsx:265",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "state-detail",
    "page_state": "loaded",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "metric tree leaf table headers; flows-table and flow-detail header notes",
    "text": "0.7rem text is below the brief 3.2 type floor of 0.75rem.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "a11y #22; ui/app/components/metric-tree.css:53; ui/app/sets/[setId]/flows/flows.css:14",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "app-graph",
    "page_state": "loading",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "Graph options bar; Priorities rule rows (PrioritiesEditor.tsx:318, 339)",
    "text": ".btn:disabled is defined only in the States table stylesheet, so App graph's disabled Fit and Priorities' disabled Cancel and Keep look enabled; disabled Scope and Curves do not point at the explanatory note that Colour by uses.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "a11y #23; ui/app/snapshots/[id]/states/states-table.css:39; ui/app/components/AppGraph.tsx:680; ui/app/components/GraphColorControls.tsx:316; ui/app/components/GraphColorControls.tsx:327",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "viewer-graph",
    "page_state": "loaded",
    "size": null,
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "graph canvas nodes and edges",
    "text": "Edges are about 1.96:1 (light) and 2.23:1 (dark); the lightest score node is 2.06:1 with no border, so score is fill alone on the canvas. Text equivalents exist in the table and panel. WCAG 1.4.11, 1.4.1.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "a11y #25; src/viewer/shared.js:12-19; src/viewer/viewer.js:138-156",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "viewer-graph",
    "page_state": "loaded",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "graph canvas",
    "text": "role=application sits on a non-focusable canvas with no keyboard handling; role=img with the existing label fits.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "a11y #26; src/viewer/index.html:52",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "guide-card",
    "page_state": "loaded",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "document-level keydown",
    "text": "A capture-phase Escape listener stops the walk on any Escape, including one meant to close a host dialog that is a step of the flow.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "a11y #28; src/guide-client/guide.js:243-244",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "guide-card",
    "page_state": "loaded",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "highlight ring",
    "text": "The ring is #2563eb with a same-hue halo, 1.41:1 on a mid-blue host background; ui/'s overlay uses ink with a white halo to read on any pixels. WCAG 1.4.11, host-dependent.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "a11y #29; src/guide-client/guide.js:146-147",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "state-detail",
    "page_state": "loaded",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "document title; every dynamic route except job",
    "text": "Detail pages have a static title ('State · Ariadne', 'Flow · Ariadne', 'Crawl set · Ariadne'), so open tabs cannot be told apart; the job page already builds its own. WCAG 2.4.2; Nielsen 6.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "design C1; ui/app/snapshots/[id]/states/[stateId]/page.tsx:48",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "not-found",
    "page_state": "error",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "page body",
    "text": "The 404 says 'no page, job or snapshot with this id' for every kind of thing; brief 4(g) asks for 'no <thing> with this id in the runs root', and the job page's own missing state words it differently. Brief 4(g); Nielsen 4, 9.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "design C2; ui/app/not-found.tsx:5-8",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "progress",
    "page_state": "running",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "Running now card",
    "text": "Running now shows the same facts two or three times (member, cycle, phase, frontier, states, coverage in the meta line, the progress text and the tiles). Brief item 7; Nielsen 8.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "design C3; ui/app/progress/ProgressLive.tsx:95; ui/app/progress/ProgressLive.tsx:103-142; ui/app/components/JobProgress.tsx:358-395",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "progress",
    "page_state": "loaded",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "Start or resume panel footer",
    "text": "Product copy says the worker is 'started by hand on dragon', naming one machine. Nielsen 2.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "design C4; ui/app/progress/page.tsx:259",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "states-table",
    "page_state": "error",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "inline Measure progress; also set and job",
    "text": "'Open the running job' goes to /progress from JobProgress but to /jobs/<id> from the MeasureButton refusal: one label, two places. Nielsen 4; brief 4(f).",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "design C5; ui/app/components/JobProgress.tsx:285-290; ui/app/components/MeasureButton.tsx:148-153",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "flow-detail",
    "page_state": "error",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "not-found panel",
    "text": "A not-found flow prints 'Reason recorded by measure:' and the stored error text (up to 400 characters, possibly a ConfigError message); brief 10b specifies only the badge and 'No path matched this flow at <viewport>.' Spirit of 4(c)/(f): never the raw error.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "design C6; ui/app/sets/[setId]/flows/[flowId]/page.tsx:188; ui/app/sets/[setId]/flows/[flowId]/page.tsx:260-263",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "set",
    "page_state": "loaded",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "fact tiles; members table Open column",
    "text": "The fact tiles omit the config path the brief lists, and the Open column lists States and App overview but not Graph. Brief 1b.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "design C7; ui/app/sets/[setId]/page.tsx:65-86; ui/app/components/MembersTable.tsx:116-128",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "viewport-compare",
    "page_state": "loaded",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "legend panel after the table",
    "text": "The legend sits in a panel below the table, not in the context bar as on the States table, so on a long table the key is far from the coloured cells. Brief 4(a)/4(h); Nielsen 4, 6.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "design C8; ui/app/sets/[setId]/compare/page.tsx:489-507",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "priorities",
    "page_state": "loaded",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "breadcrumb; no set tabs",
    "text": "Priorities sits in the set tabs but leaves the set: the page has no set tabs and its breadcrumb has no set, so there is no way back. Nielsen 3, 4.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "design C9; ui/app/components/SetTabs.tsx:132-137; ui/app/targets/[target]/priorities/page.tsx:34-45",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "app-graph",
    "page_state": "loaded",
    "size": null,
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "canvas edges and edge legend",
    "text": "Edge kinds use blue (performed) and orange (inferred), the two hues reserved for the relative and score palettes; with Colour by on, orange edges sit beside orange score nodes. The dash already carries the meaning. Brief 4(a); Nielsen 4.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "design C10; ui/app/components/graph.css:10-11; ui/app/components/graph.css:20-21; ui/app/components/AppGraph.tsx:158-159",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "features",
    "page_state": "empty",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "title and Features section; also overview/page.tsx:765",
    "text": "The h1 'Features · n' is followed at once by an h2 'Features n', and the empty state prints the placeholder 'ariadne features <run-dir>' although the run id is known. Brief 4(g) Empty; Nielsen 6, 8.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "design C11; ui/app/sets/[setId]/features/page.tsx:167-169; ui/app/sets/[setId]/features/page.tsx:204-209",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "state-detail",
    "page_state": "loaded",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "title row",
    "text": "A state with no title renders empty quotes in the h1; compare falls back to '(no title)'. Nielsen 4.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "design C12; ui/app/snapshots/[id]/states/[stateId]/page.tsx:346-348",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "suggestions",
    "page_state": "loaded",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "New cards' score tag; Rejected section badges",
    "text": "A suggestion shows 'score n', an integer evidence rank, reusing the word kept for the calibrated 0-1 score; 'Rejected', a user decision, gets the failure tone. Brief 4(h) Words, 4(j); Nielsen 2.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "design C13; ui/app/components/SuggestionList.tsx:170-171; ui/app/components/Badges.tsx:200-204",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "states-table",
    "page_state": "loaded",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "Columns panel; also viewport-compare and flows-table",
    "text": "Each family is a plain, always-open fieldset rather than the collapsible group with a 'k of n' count the brief specifies. Brief 4(b); progressive disclosure.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "design C14; ui/app/components/ColumnPicker.tsx:101-131",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "viewer-table",
    "page_state": "loaded",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "table header vs details panel Measures",
    "text": "One measure has different names in the panel and the table ('Clicks from start' / 'Depth', 'Above the fold' / 'Above fold', 'Open dialogs' / 'Dialogs', 'Form fields' / 'Fields'). Nielsen 4.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "design C15; src/viewer/viewer.js:340-345; src/viewer/viewer.js:452-455",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "viewer-graph",
    "page_state": "loaded",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "URL hash; filters bar",
    "text": "The shareable hash keeps run, query, node and flow but drops the quick-filter chips, Hide others, Table mode and the sort, so a shared link shows different matches. Nielsen 6; by analogy with brief 4(h).",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "design C16; src/viewer/viewer.js:567-575",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "viewer-table",
    "page_state": "loaded",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "filters bar actions",
    "text": "In table mode Fit, Re-layout, Show not-pressed, PNG and SVG stay enabled and act on the hidden graph; clicking a row leaves table mode and loses the scroll position; eight buttons and a checkbox share one ungrouped row. Nielsen 1, 3, 8.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "design C17; src/viewer/viewer.js:482; src/viewer/viewer.js:489-493; src/viewer/index.html:38-48",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "viewer-graph",
    "page_state": "error",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "filters bar, query error slot",
    "text": "A layout failure writes 'Layout failed: ' and the raw error message into the filter-expression error slot, so it reads as a filter syntax problem. Nielsen 9.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "design C18; src/viewer/viewer.js:275",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "design-review",
    "view": "guide-card",
    "page_state": "empty",
    "size": null,
    "condition": null,
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "card at finish, not found and break",
    "text": "The default 'Done.' text is never shown (finish removes the card silently); the not-found card has an empty title line and only Stop; the lost card offers no retry; the Driver path shows 'x' where the built-in card shows 'Stop'. Nielsen 1, 4, 9.",
    "image_sha256": null,
    "build_sha": "b4c0a49dd33798dd757c1fa26deca33a60dbcada",
    "confirmation": "none",
    "note": "design C19; src/guide-client/guide.js:33; src/guide-client/guide.js:317-334; src/guide-client/guide.js:355-357",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  }
]
```
