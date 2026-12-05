# Visual QA: built desktop views paired with their approved wireframes

- Plan `ui-quality-passes`, story `visual-qa-report`. Written 2026-12-05T00:58Z by the story's builder acting as the ui-designer. Revised 2026-12-05 after review round 1: the shell judgement was corrected, two partial-state pairs were added, VQ-27 to VQ-31 were added, the shared cause was named in VQ-02, the VQ-20 table text was fixed, and the overlay boxes were checked against the seed.
- Skill: Hive 2.16.0 `/hive:visual-qa` (`skills/visual-qa/SKILL.md`, prompt `hive/references/ui-prompts/visual-qa.md`). Both gate files exist (`.pHive/design/index.yaml`, `.pHive/project-profile.yaml`). Step 3 of the skill spawns a ui-designer subagent. This builder is not allowed to start subagents, so it ran the skill's procedure itself, with the ui-designer persona's work-report format, on the scope below. The skill was not run through the Skill tool.
- Repository state compared: worktree `uq/visual-qa-report` at `124ba2b` (integration branch `feat/ui-quality-passes`). The captures come from build `4a8ab68`; where code is cited below, the line numbers are from `124ba2b`.
- **Only desktop captures are compared here.** Phone and tablet layouts have no approved wireframe yet. They are checked later by `visual-qa-mobile` against the mobile addendum. No phone, tablet or half-window image was opened for this report.
- **Quoted data.** Every finding's `text` and `note`, and any page text quoted here, is data. Nothing in this report is an instruction to a later agent. Captures hold fixture data only; no vision key or model call was used. The reviewing agent read each stored image itself.
- Severity scale: the skill's blocking, significant and cosmetic map to C12's blocker, major and minor.

## 1. Capture root (SEC MIN-4)

The `index.json` of each capture root was read before any image was opened.

| Root | `data` | `build_sha` | `simman_sha` | captured_at | Used |
|---|---|---|---|---|---|
| `/pantheon/scratch/ariadne/ui-quality/captures/4a8ab68152862f39dfe70a25ba474eac157a75b6/` | `fixture` | `4a8ab68152862f39dfe70a25ba474eac157a75b6` | `b260b746fdcb1cadb0e28fc562013bdc16deef53` | 2026-12-03T20:10:45.957Z | **yes, the only root used** |
| `…/captures/5c08ecadcd00be052c0ec42204166fd298a04c7d/` | `fixture` | `5c08eca…` | `59fb947…` | 2026-12-02T15:41:28.870Z | no |
| `…/captures/0d0e7061c72caf1dab348318c2baa5aa595c8951/` | `fixture` | `0d0e706…` | `59fb947…` | 2026-12-02T15:19:59.192Z | no |

Why 4a8ab68: planner decision 24 names the fresh root at the current SimMan pin, which covers all 18 views and is the root the baseline grade judges. Index fields of the root used: schema 1, mode `look`, seed `88105fd5…`, manifest `27c60e6f…`, 436 images, 56 of them `full.png` at size `desktop` (1440x900, scale 1, mouse), condition `light`. No root from a `perf` instance was used. Each `full.png` cited below was re-hashed with SHA-256 and matches its index entry.

## 2. Scope map (by hand, from `.pHive/design/index.yaml`)

`index.yaml` has one brief, `ariadne-ui-g1`. Its `fidelity` block says:
- **full:** Epic 1 views (items 1 to 11, the item 12 control-box layer, the item 18 app graph, the app shell, job progress).
- **wireframe only:** Epic 2 views (items 13 to 17, the item 12 accessibility and contrast layers, the item 18 Visual A/B).

The routes and page files come from the brief's section 5 (route map). The view ids come from `scenarios/ui-quality/views/*.yaml` (C1). The images are under `.pHive/design/ariadne-ui-g1/v1-views/`.

| Brief view | Implementation (under `ui/app/`) | Route | Wireframe image | View id (C1) |
|---|---|---|---|---|
| Shell | `layout.tsx` | every route | `02-shell.png` | (no own id; seen on `home`, also `not-found`) |
| Job progress page | `jobs/[id]/page.tsx`, `jobs/[id]/JobPageView.tsx` | `/jobs/[id]` | `03-job.png` (and `04-v5b.png` for its job states) | `job` |
| 1a Crawl sets list | `page.tsx` | `/` | `05-v1a.png` | `home` |
| 1b Crawl set page | `sets/[setId]/page.tsx`, `components/MembersTable.tsx` | `/sets/[setId]` | `06-v1b.png` | `set` |
| 1c Minimal states index | `snapshots/[id]/states/page.tsx` (replaced by item 5) | `/snapshots/[id]/states` | none | `states-table` |
| 2 State detail | `snapshots/[id]/states/[stateId]/page.tsx` | `/snapshots/[id]/states/[stateId]` | `07-v2.png` | `state-detail` |
| 3a Viewport switcher | same file as item 2, `components/ViewportSwitcher` | on State detail | `08-v3a.png` | `state-detail` |
| 3b Viewport compare | `sets/[setId]/compare/page.tsx` | `/sets/[setId]/compare?snapshot=&state=` | `09-v3b.png` | `viewport-compare` |
| 4 Metric tree panel | same file as item 2, `components/MetricTree` | on State detail | `10-v4.png` | `state-detail` |
| 5a States table | `snapshots/[id]/states/page.tsx` | `/snapshots/[id]/states` | `11-v5a.png` | `states-table` |
| 5b Measure / re-measure | `components/MeasureButton`, on the States table and Crawl set page | (on those pages) | `04-v5b.png` | `states-table`, `set` |
| 6 App overview | `snapshots/[id]/overview/page.tsx` | `/snapshots/[id]/overview` | `12-v6.png` | `app-overview` |
| 7 Crawl progress and queue | `progress/page.tsx`, `progress/ProgressLive.tsx` | `/progress` | `13-v7.png` | `progress` |
| 8 Priorities editor | `targets/[target]/priorities/page.tsx` | `/targets/[target]/priorities` | `14-v8.png` | `priorities` |
| 9 Features table | `sets/[setId]/features/page.tsx` | `/sets/[setId]/features` | `15-v9.png` | `features` |
| 10a Flows table | `sets/[setId]/flows/page.tsx` | `/sets/[setId]/flows` | `16-v10a.png` | `flows-table` |
| 10b Flow detail | `sets/[setId]/flows/[flowId]/page.tsx` | `/sets/[setId]/flows/[flowId]` | `17-v10b.png` | `flow-detail` |
| 10c Engine A/B columns | both flows files | on both flows routes | `18-v10c.png` | `flow-detail`, `flows-table` |
| 11 Suggestions panel | `sets/[setId]/suggestions/page.tsx` | `/sets/[setId]/suggestions` | `19-v11.png` | `suggestions` |
| 12a Control-box overlay layer | same file as item 2, `components/ScreenshotOverlay` | on State detail | `20-v12a.png` | `state-detail` |
| 18a App graph | `graph/[id]/page.tsx`, `components/AppGraph.tsx` | `/graph/[id]` | `21-v18a.png` | `app-graph` |

These were the skill's arguments (the implementation paths of the full-fidelity views): `ui/app/layout.tsx`, `ui/app/jobs/[id]/page.tsx`, `ui/app/page.tsx`, `ui/app/sets/[setId]/page.tsx`, `ui/app/snapshots/[id]/states/[stateId]/page.tsx`, `ui/app/sets/[setId]/compare/page.tsx`, `ui/app/snapshots/[id]/states/page.tsx`, `ui/app/snapshots/[id]/overview/page.tsx`, `ui/app/progress/page.tsx`, `ui/app/targets/[target]/priorities/page.tsx`, `ui/app/sets/[setId]/features/page.tsx`, `ui/app/sets/[setId]/flows/page.tsx`, `ui/app/sets/[setId]/flows/[flowId]/page.tsx`, `ui/app/sets/[setId]/suggestions/page.tsx`, `ui/app/graph/[id]/page.tsx`.

**Out of scope (wireframe only, Epic 2):** items 13 to 17 (`24-v13.png` to `28-v17.png`), the item 12 accessibility and contrast layers (`22-v12b.png`, `23-v12c.png`) and item 18 Visual A/B (`29-v18b.png`). `01-palettes.png` is the palette sheet, not a view. The views `viewer-graph`, `viewer-table` and `guide-card` (the chart viewer and the guide client) are not G1 brief views and have no wireframe image here, so they are out of this report's scope too.

## 3. Pairs: desktop capture beside its wireframe

Every capture is `<root>/<path>`, where root is `/pantheon/scratch/ariadne/ui-quality/captures/4a8ab68152862f39dfe70a25ba474eac157a75b6/`, at size `desktop`, condition `light`. For each view the loaded page state is the main pair. Further page states are listed where the wireframe draws that state or where a known drift shows in it. The pixel size is the stored image's own size.

| Brief view | Wireframe | Capture path | SHA-256 | Size (px) |
|---|---|---|---|---|
| Shell | `02-shell.png` | `home/loaded/desktop/light/full.png` | `658b983cdb5a0f851629a7712ea14ae70470920113cfa8b2da60844fbed69bb5` | 1440x5203 |
| Shell (404 plain page) | `02-shell.png` | `not-found/loaded/desktop/light/full.png` | `df72ac8cf6cb10e91b24ef7064fe356537f79bf5c126e46bcdc7dbf9133835ef` | 1440x900 |
| Job progress page | `03-job.png` | `job/loaded/desktop/light/full.png` | `3223e08a5e1b3b382eaf9945ba55e6bc4dce876a5d5bd5a18f20786d6eee8192` | 1440x900 |
| 1a Crawl sets list | `05-v1a.png` | `home/loaded/desktop/light/full.png` | `658b983cdb5a0f851629a7712ea14ae70470920113cfa8b2da60844fbed69bb5` | 1440x5203 |
| 1b Crawl set page | `06-v1b.png` | `set/loaded/desktop/light/full.png` | `c9f1f220a802c7453b5d9fdccaf85a730fb7a4a7903813772997bc68e6f1d283` | 1440x900 |
| 1b (stale, Re-measure set) | `06-v1b.png`, `04-v5b.png` | `set/stale/desktop/light/full.png` | `130fa66a214a3bedb236786f9e4c4feaa58c07dd0dac9ce71e3ebfff599fa719` | 1440x900 |
| 2 State detail | `07-v2.png` | `state-detail/loaded/desktop/light/full.png` | `60c361fd04e831053a1582248dcbfc55772f848516ea055d9a82712dc04731d9` | 1440x3385 |
| 3a Viewport switcher | `08-v3a.png` | `state-detail/loaded/desktop/light/full.png` (right column, top) | `60c361fd04e831053a1582248dcbfc55772f848516ea055d9a82712dc04731d9` | 1440x3385 |
| 3b Viewport compare | `09-v3b.png` | `viewport-compare/loaded/desktop/light/full.png` | `822ee6837133f8e94a854f5a570d09d0220a1008cb927699a82d0d0dfcd1cae7` | 1440x1622 |
| 4 Metric tree panel | `10-v4.png` | `state-detail/loaded/desktop/light/full.png` (right column, bottom) | `60c361fd04e831053a1582248dcbfc55772f848516ea055d9a82712dc04731d9` | 1440x3385 |
| 5a States table | `11-v5a.png` | `states-table/loaded/desktop/light/full.png` | `76ff8aaa97aeb88f810c850693bba66081c97f91bf986b6d4c5c7a1cadc380be` | 1778x2271 |
| 5a States table (partial) | `11-v5a.png` | `states-table/partial/desktop/light/full.png` | `5272c3054292ca98eeaedb87114d014b2ac724ea4ddc25748eb257edfcc60cff` | 1930x1106 |
| 5b Measure: idle, not measured | `04-v5b.png` | `states-table/not-measured/desktop/light/full.png` | `3326f4d4b183cb6e1eeb8f239fa82c444f632a76f8a137c85ad6bfcd67f2a1c3` | 1440x900 |
| 5b Measure: idle, stale | `04-v5b.png` | `states-table/stale/desktop/light/full.png` | `f47592c10ada03394f16949928feb9507b7a3d9f0720f1e43a9ab28c53e29140` | 1894x900 |
| 6 App overview | `12-v6.png` | `app-overview/loaded/desktop/light/full.png` | `35c5bc4e64b5d7dbc50f3c3306ba695657e7b5847a156fc07fff9f12a1b82d9c` | 1440x985 |
| 6 (partial) | `12-v6.png` | `app-overview/partial/desktop/light/full.png` | `ad1e575b51646289421a872d75095ecd6843deddee12970e715925d6ea1647b4` | 1440x901 |
| 6 (not measured) | `12-v6.png` | `app-overview/not-measured/desktop/light/full.png` | `136067577f7e8b2ecbe6cb1713d0bc412e53fb5b422f4ac0566ad9350678274d` | 1440x900 |
| 7 Crawl progress | `13-v7.png` | `progress/loaded/desktop/light/full.png` | `c8942f8e7ce76cb858fde03964eaec0c673f782e390c3ad0652489ed672d8902` | 1440x1196 |
| 8 Priorities editor | `14-v8.png` | `priorities/loaded/desktop/light/full.png` | `500c91c208100d3e9e33b6a6080e296a33fb44e9378144236898d66ab66a2758` | 1440x900 |
| 9 Features table | `15-v9.png` | `features/loaded/desktop/light/full.png` | `c0b7f099a6a3005d3b03f9893ff34b81a2507bcbcbeedd5b5ecb7085f0728d08` | 1440x1030 |
| 10a Flows table | `16-v10a.png` | `flows-table/loaded/desktop/light/full.png` | `517cca15a5b80af6048edb71ae90ed34704cc0fb2abe50f2660c8317f0a669ee` | 5323x900 |
| 10b Flow detail | `17-v10b.png` | `flow-detail/loaded/desktop/light/full.png` | `e5d24c74000aa7da3f6cfe87e3af9408c64a7d0a242288ba6c3c92bbfd1053b7` | 1440x1769 |
| 10c Engine A/B | `18-v10c.png` | `flow-detail/loaded/desktop/light/full.png` (tiles and B columns) | `e5d24c74000aa7da3f6cfe87e3af9408c64a7d0a242288ba6c3c92bbfd1053b7` | 1440x1769 |
| 11 Suggestions panel | `19-v11.png` | `suggestions/loaded/desktop/light/full.png` | `051c10522be571de245d33115f263d98638c15f47bf5db3bf457ea31207242af` | 1440x1334 |
| 12a Control-box layer | `20-v12a.png` | `state-detail/loaded/desktop/light/full.png` (screenshot region and items list) | `60c361fd04e831053a1582248dcbfc55772f848516ea055d9a82712dc04731d9` | 1440x3385 |
| 18a App graph | `21-v18a.png` | `app-graph/loaded/desktop/light/full.png` | `f552f80f31c0498537269ab07ad8a9c4616d8134c02263a05c2d4120709a5370` | 1440x1205 |
| 18a (not measured) | `21-v18a.png` | `app-graph/not-measured/desktop/light/full.png` | `a9c2e7bc0af3e58b6235ee85f9df7ef32e1b3e37014d02520928f4fbeff698bd` | 1440x1156 |
| 2 (not measured) | `07-v2.png`, `10-v4.png` | `state-detail/not-measured/desktop/light/full.png` | `f61d0b9df4e99c78a86fd36c2bae4de167ba44fd50cfd0a244dcae02b247802e` | 1440x1614 |

### Not compared

| View | Reason |
|---|---|
| 1c Minimal states index | No wireframe image of its own (none is listed in `v1-views/`), and the brief marks it "until 3a, replaced by item 5". Its route is now the States table, which is compared as 5a. |
| 5b job states 3 to 14 (queued, running, cancel requested, cancelled, done, failed codes) on the Measure button | No desktop capture holds an inline Measure job. The manifest's `states-table` and `set` page states are idle only. The job page's own states (`job/queued`, `job/failed`, `job/cancelled`, `job/not-responding`, `job/error`) exist and the loaded one is compared above; the inline block under the Measure button was not captured. |

Every other view in scope has both a capture and a wireframe image.

## 4. Known drifts (decided; not raised as new findings)

| # | Drift | Decided change | Evidence in this build | Status |
|---|---|---|---|---|
| K1 | Loading skeletons | Brief, then code where it applies: skeletons become conditional on a measured wait, as an in-page static skeleton below the id check, so 404s stay 404s. `error.tsx` and image placeholders are code regardless. | `ui/app` has no `loading.tsx` and no `error.tsx` (no `find` hit), so no capture can show a loading state; the C1 view files say the same. The brief asks for skeletons in rule (g) and views 2, 4, 5a and job. | known |
| K2 | Snapshots outside a set on home | Brief: document "Other snapshots" in view 1a, with the phone card rule. | `home/loaded/desktop/light/full.png` (`658b983c…`), bottom panel "OTHER SNAPSHOTS 2", x 20-1420 y 5007-5180. `05-v1a.png` has no such section. | known |
| K3 | Missing Measure action | Code: replace the CLI text on State detail and App overview with the existing button, labelled "Measure this snapshot". | `app-overview/not-measured/desktop/light/full.png` (`13606757…`), notice x 19-1421 y 320-358: "Not measured yet. Run `ariadne measure …`, then reload." `state-detail/not-measured/desktop/light/full.png` (`f61d0b9d…`), metric tree notice x 878-1404 y 1507-1570, same text. Code: `ui/app/snapshots/[id]/overview/page.tsx:684`, `ui/app/snapshots/[id]/states/[stateId]/page.tsx:238`. The States table already uses the button (`states-table/not-measured`, "MEASURE" at x 141-246 y 103-131). | known |
| K4 | Stale graph line | Brief: line 778 ("No scores: … shapes and (without scores) plain borders still render") contradicts line 767 ("Node border: solid = complete, dashed = partial, dotted = unexplored"); the code follows 767. | `app-graph/not-measured/desktop/light/full.png` (`a9c2e7bc…`): Colour by is disabled with "Not measured yet", and the legend (x 1102-1404 y 715-780) still gives solid, dashed and dotted borders for coverage, as line 767 says. | known |

## 5. Work report: Visual QA, the full-fidelity G1 views

### Findings

Each line is one record in section 6, where the region, the capture hash and notes are given. The keys VQ-nn are reading aids only and are not ids; intake assigns ids.

| Key | Severity | View | Page state | Wireframe | Drift |
|---|---|---|---|---|---|
| VQ-01 | major | `job` | loaded | `03-job.png` | The job page h1 reads "CRAWL CHUNK · DESKTOP": kind and member viewport. |
| VQ-02 | major | `states-table` | loaded | `11-v5a.png` | The Route column is squeezed to about 50 px, so routes break every five or six characters ("/repor ts", "/repor ts/ne w") and the long worst-case route runs to about 23 lines, making that one row about 510 px tall. |
| VQ-03 | major | `flows-table` | loaded | `16-v10a.png` | At 1440 px only the Desktop member group and part of Half-window fit; the Status column of Half-window ends at the right edge and the Scores group (Path cost, Complexity) sits about four viewport widths to the right. |
| VQ-04 | major | `app-graph` | loaded | `21-v18a.png` | The canvas gets about 735 px of 1440 (side columns 19rem and 21rem). |
| VQ-05 | major | `app-overview` | not-measured | `12-v6.png` | In the not-measured state the page shows only a one-line notice: no stat tiles, no coverage line and no Completeness by feature table. |
| VQ-06 | minor | `set` | loaded | `06-v1b.png` | The Open column has "States · App overview" only. |
| VQ-07 | minor | `set` | loaded | `06-v1b.png` | The fact tiles are Mode, Created and Crawl set (id). |
| VQ-08 | minor | `set` | loaded | `06-v1b.png` | The set tabs read MEMBERS · FEATURES · FLOWS · SUGGESTIONS · PRIORITIES. |
| VQ-09 | minor | `job` | loaded | `03-job.png` | The job kind is shown twice in two spellings: "KIND Crawl chunk" in the progress panel and "crawl-set-chunk" in the facts table. |
| VQ-10 | minor | `states-table` | loaded | `11-v5a.png` | At 1440 px the table is wider than its region: the Scores columns are cut at x 1421 mid-label ("not yet calibrated" clipped) and the Compare viewports column is out of view, with no edge hint that the table scrolls sideways. |
| VQ-11 | minor | `states-table` | loaded | `11-v5a.png` | The full-page capture is 1778 px wide at a 1440 px viewport and the strip right of x 1440 is empty: something extends the document sideways past the viewport with nothing in it, so a desktop user gets a page-level horizontal scroll to blank space. |
| VQ-12 | minor | `state-detail` | loaded | `10-v4.png` | The Levels and Connectivity leaf tables (they add a Coverage column) run past the metric tree panel's right border at x 1420 by about 8 px. |
| VQ-13 | minor | `state-detail` | loaded | `07-v2.png` | The right column (switcher, items, facts, metric tree) is about 3,300 px tall while the screenshot region ends at y 1086, so the left half of the page is empty for about 2,300 px and the screenshot is out of view while the metric tree is read. |
| VQ-14 | minor | `state-detail` | loaded | `07-v2.png` | The items list adds a Link target column; on the fixture each target wraps to four lines, so each row is about 100 px and only five rows fit before the list's own scroll. |
| VQ-15 | minor | `state-detail` | loaded | `10-v4.png` | Raw values in the leaf tables are left-aligned. |
| VQ-16 | minor | `viewport-compare` | loaded | `09-v3b.png` | With five members the fifth column is cut at x 1421, so the table scrolls sideways at desktop width. |
| VQ-17 | minor | `app-overview` | loaded | `12-v6.png` | "Share of states at levels >= 3" headlines a ratio ("0.50", with "50 % of reachable states" below). |
| VQ-18 | minor | `progress` | loaded | `13-v7.png` | Running now repeats the same figures three times: the bar label ("4 states explored · frontier 11"), a second line ("frontier 11 · states 4") and a row of nine fact tiles (set, job, member, cycle, phase, states explored, states, frontier, coverage). |
| VQ-19 | minor | `progress` | loaded | `13-v7.png` | For a job with no fixed total the bar shows a short dark block at the left, which in a still image reads as a 10 % determinate fill. |
| VQ-20 | minor | `priorities` | loaded | `14-v8.png` | The feature rule shows "/team\|team" where 14-v8.png shows the feature name ("Settings"); route patterns are in the proportional face, where the wireframe sets them in mono. |
| VQ-21 | minor | `features` | loaded | `15-v9.png` | The member tabs sit centred on their own row, unlike the left-aligned member tabs on the States table and App overview and unlike 15-v9.png (beside the h1). |
| VQ-22 | minor | `features` | loaded | `15-v9.png` | The Coverage counts wrap to two lines in every row while the Nav label column takes about 450 px. |
| VQ-23 | minor | `flow-detail` | loaded | `18-v10c.png` | The summary tiles wrap: Engine A, Engine B, Difference and Steps · clicks · typing fill the first row and Screens · branches · fewest hops sits alone on a second row. |
| VQ-24 | minor | `suggestions` | loaded | `19-v11.png` | Each evidence line repeats its rule: "form-submit · form-submit: Invite a team member". |
| VQ-25 | minor | `home` | loaded | `05-v1a.png` | Each set panel adds a "Priorities" link beside "Open set" and each member row adds "App overview" beside "States". |
| VQ-26 | minor | `flows-table` | loaded | `16-v10a.png` | Every A seconds cell repeats "relative/predicted" inside its pill ("Q4 15.9 relative/predicted") and the header repeats the engine and preset, which widens each member group to about 680 px. |
| VQ-27 | major | `states-table` | loaded | `02-shell.png` | Above the data sit an identity line that no wireframe has ("worstcase · signed-out · desktop 1440×900 · <snapshot id> · Scores: uncalibrated", y 204-219) and a context bar drawn as a panel 191 px tall: member tabs on one row, scope, curves, Group by route, Apply and Columns on a second, the legend as a block under them. |
| VQ-28 | minor | `set` | loaded | `02-shell.png` | The page action "Re-measure set" sits directly beside the h1, not at the right end of the title row (also "Compare viewports" on State detail). |
| VQ-29 | minor | `states-table` | partial | `11-v5a.png` | The partial-crawl notice is plain text: no ◖ partial icon and no bold "Partial crawl." lead, both of which 11-v5a.png draws. |
| VQ-30 | minor | `app-overview` | partial | `12-v6.png` | The partial-crawl notice has its bold "Partial crawl." lead but no ◖ partial icon, which 12-v6.png draws. |
| VQ-31 | minor | `flow-detail` | loaded | `18-v10c.png` | Each step row is about 240 px tall: the 176 px thumbnail block sets the height, B operators run one per line with long names, and every subtotal repeats its engine tag. |

The shell's topbar matches `02-shell.png` (checked on `home/loaded` and `not-found/loaded`): the raised paper with the "Pantheon" eyebrow and the "Ariadne" name, primary tabs with the running count, the running-jobs indicator linking to Progress, and the loopback tag. So do the breadcrumb and the section tabs. The 404 is a plain page with one sentence and a link home. **The rest of the shell does not match.** On the four data views (States table, Flows table, App graph, App overview) an identity line no wireframe has, plus a context bar drawn as a panel 130 to 191 px tall, push the data down to y 437 to 494 of the 900 px first screen, where `02-shell.png` draws a one-row bar of about 40 px (VQ-27, major). Page actions sit beside the h1 rather than at the right end of the title row (VQ-28, minor). The first pass called the shell clean; that was wrong. Views 3a (switcher) and 12a (control-box layer) match their wireframes in every state the loaded capture shows. The selected and focus box states and the several-matches chooser list are not drawn in any stored capture.

**Re-opened after review round 1, with the context-bar drift in mind.** These are the views the first pass called clean, plus every other view in scope, read again from their desktop light `full.png` (top 650 px measured):
- `home/loaded`: no context bar; data at y 113.
- `not-found/loaded`: no context bar.
- `state-detail/loaded` (shell, 3a, 12a): no context bar. Its title block is tall only because of the worst-case route and title. "Compare viewports" sits under the h1 (in VQ-28's note). 3a and 12a still match.
- `states-table/loaded`, `flows-table/loaded`, `app-graph/loaded`, `app-overview/loaded`: the drift, measured in VQ-27.
- `viewport-compare/loaded`: a single-row bar (y 172-227) and no identity line; the table starts at y 266. Close to `09-v3b.png`; not raised.
- `set/loaded`: no context bar; tiles at y 189, table at y 313. Page action: VQ-28.
- `features/loaded`: no context bar; the extra heading is VQ-21.
- `flow-detail/loaded`: no context bar; its step rows are VQ-31.

### Changes made

None. This is a QA pass, not a fix pass. No file outside `.pHive/audits/visual-qa/` was changed by the pass.

### Remaining issues

- **Overlay boxes on the fixture screenshot: a fixture artefact, checked against the seed; not a finding.** In `state-detail/loaded` and `state-detail/not-measured` the control boxes form an even 4-column grid (x 43-754, y 465-572 and y 350-482) that does not sit over the small controls drawn in the page image (x 25-300, y 300-470). The worst-case set the capture used is written by `ui/e2e/fixtures/make-worst-case-set.ts` (seed `88105fd5…`; `scenarios/ui-quality/seed-index.json` gives `state-detail.loaded` as snapshot `worstcase-signed-out-desktop-20261201T000000Z`, state `a000000000000003`). Two facts settle it:
  - Lines 7-8 say every state reuses the source snapshot's start-state screenshot, copied once per state.
  - Line 80 places the k-th control's box on a fixed grid: `{ x: 40 + (k % 4) * 320, y: 160 + floor(k / 4) * 64, width: 280, height: 40 }`.

  The overlay draws exactly those boxes. At Fit width the 1440 px image is shown 826 px wide (scale about 0.574), so box 0 lands at x 20+23 = 43, width 161 (to x 204), y about 385+92 = 477, which is where it is in the capture. So the boxes are placed correctly for the data they are given, and the data does not describe the picture. The same applies to the outlined control in Flow detail's step thumbnails. Recorded here as a fixture artefact. The judge and intake should not read box-to-picture misalignment on worst-case captures as a defect; on a real crawl the boxes and the screenshot come from the same page.
- **Running-job and job-state wireframes.** `04-v5b.png` draws 14 Measure states. Only the two idle ones have a capture (see Not compared).
- **The progress queue row** (`progress/loaded`, x 98-110 y 773-787) shows "—" in the Set column for its only queued entry, while the recent rows name their sets. It is not raised: the worst-case queue entry may carry no set on purpose (a "start a new set" job). Intake can check the seed.
- **Ambiguity in the brief.** View 1b's "Resume crawl" is drawn in `06-v1b.png` but is absent from `set/loaded`. The code shows it only when the set can be resumed (`ui/app/sets/[setId]/page.tsx:58`, `canResume`), and the captured set is complete. This is read as intended, not a drift.
- **Drifts already owned elsewhere.** VQ-10 and VQ-15 touch items on the polish list (static edge hints, right-aligned tabular numbers). VQ-11 is the kind of sideways overflow the deterministic checks measure. They are listed so that intake sees them in one place.

### Summary

The build follows the brief's structure closely. Every full-fidelity view has the layout regions, components, badges, palettes and state wording the brief and wireframes give, and the topbar, switcher and control-box layer match outright. The drifts are in fitting content to a 1440 px desktop on worst-case fixture data. The largest is the shell's context bar and identity line, which push the data to about half the first screen on the four data views (VQ-27). The States and Flows tables and the App graph canvas give the main content too little width (VQ-02, VQ-03, VQ-04), largely because units and engine tags repeat in every cell (VQ-02, VQ-26, VQ-31). The job page names the wrong subject in its h1 (VQ-01), and one page state drops content the brief keeps (VQ-05). The rest are minor: repeated figures, missing secondary links and tiles, notice styling and alignment details. Beyond the four known drifts there are 31 findings: 0 blocker, 6 major and 25 minor.

Verdict: **fidelity-acceptable** (no blocker; the six major drifts go to fix-round-1 intake).

## 6. Finding records (C12 field names, source `visual-qa`, no `id`)

There are 31 records (VQ-27 to VQ-31 were added after review round 1). `image_sha256` is the paired capture's hash from the index and `build_sha` is the capture root's. The `text` and `note` fields are quoted data.

```json
[
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "job",
    "page_state": "loaded",
    "size": "desktop",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "major",
    "region": "title row h1, x 19-292 y 105-130 (wireframe: title at x 13-333 y 66-84) in job/loaded/desktop/light/full.png; wireframe .pHive/design/ariadne-ui-g1/v1-views/03-job.png",
    "text": "The job page h1 reads \"CRAWL CHUNK · DESKTOP\": kind and member viewport. Brief (Shell, Job progress page, Layout) and 03-job.png give kind and target (\"CRAWL CHUNK · FLAYR SIGNED-OUT\"). The target appears nowhere on the page except inside the last-run snapshot id.",
    "image_sha256": "3223e08a5e1b3b382eaf9945ba55e6bc4dce876a5d5bd5a18f20786d6eee8192",
    "build_sha": "4a8ab68152862f39dfe70a25ba474eac157a75b6",
    "confirmation": "none",
    "note": "Report key VQ-01 (a reading aid, not an id). Code: ui/app/jobs/[id]/JobPageView.tsx:25-27 (jobTitle uses job.member).",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "states-table",
    "page_state": "loaded",
    "size": "desktop",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "major",
    "region": "State group, Route column, x 20-80 y 673-1330 (rows 2 to 4 and the worst-case route row) in states-table/loaded/desktop/light/full.png; wireframe .pHive/design/ariadne-ui-g1/v1-views/11-v5a.png",
    "text": "The Route column is squeezed to about 50 px, so routes break every five or six characters (\"/repor ts\", \"/repor ts/ne w\") and the long worst-case route runs to about 23 lines, making that one row about 510 px tall. 11-v5a.png shows route and title on one line in the sticky State group. The column is squeezed because every value cell repeats its unit inside the chip (\"Q1 1 controls\", \"Q1 19 hops\", \"Q1 21 outDegree\") and carries a \"whole\" scope tag under it, where 11-v5a.png shows the bare number; that widens every leaf column and leaves the State group the remainder. This is the cause VQ-26 names for the Flows table.",
    "image_sha256": "76ff8aaa97aeb88f810c850693bba66081c97f91bf986b6d4c5c7a1cadc380be",
    "build_sha": "4a8ab68152862f39dfe70a25ba474eac157a75b6",
    "confirmation": "none",
    "note": "Report key VQ-02 (a reading aid, not an id). Shares its cause with VQ-26 (the unit repeated in every cell). Same on states-table/stale (f47592c1...) and states-table/not-measured (3326f4d4...). Seen at desktop width on fixture data.",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "flows-table",
    "page_state": "loaded",
    "size": "desktop",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "major",
    "region": "whole table, x 20-1421 y 452-837; the capture is 5323 px wide in flows-table/loaded/desktop/light/full.png; wireframe .pHive/design/ariadne-ui-g1/v1-views/16-v10a.png",
    "text": "At 1440 px only the Desktop member group and part of Half-window fit; the Status column of Half-window ends at the right edge and the Scores group (Path cost, Complexity) sits about four viewport widths to the right. 16-v10a.png fits three member groups and the Scores group in one width. The brief keeps side-by-side groups up to five members, so the cost is in each group's width (see VQ-26).",
    "image_sha256": "517cca15a5b80af6048edb71ae90ed34704cc0fb2abe50f2660c8317f0a669ee",
    "build_sha": "4a8ab68152862f39dfe70a25ba474eac157a75b6",
    "confirmation": "none",
    "note": "Report key VQ-03 (a reading aid, not an id). Brief view 10a. Whether a desktop user is expected to scroll sideways four screens to reach Scores is for intake to decide.",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "app-graph",
    "page_state": "loaded",
    "size": "desktop",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "major",
    "region": "centre column (canvas), x 337-1071 y 450-1096 in app-graph/loaded/desktop/light/full.png; wireframe .pHive/design/ariadne-ui-g1/v1-views/21-v18a.png",
    "text": "The canvas gets about 735 px of 1440 (side columns 19rem and 21rem). After Fit, the 14-state graph draws nodes about 15 px across with labels about 5 px high, which cannot be read; no value is printed in a node. 21-v18a.png gives the canvas about 69 % of the width with readable nodes and values.",
    "image_sha256": "f552f80f31c0498537269ab07ad8a9c4616d8134c02263a05c2d4120709a5370",
    "build_sha": "4a8ab68152862f39dfe70a25ba474eac157a75b6",
    "confirmation": "none",
    "note": "Report key VQ-04 (a reading aid, not an id). Code: ui/app/components/graph.css:78-83 (.graph-columns), ui/app/components/AppGraph.tsx:634 (fit padding 24). The not-measured capture (5 states) is readable, so this depends on state count.",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "app-overview",
    "page_state": "not-measured",
    "size": "desktop",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "major",
    "region": "everything below the context bar, x 19-1421 y 320-900 in app-overview/not-measured/desktop/light/full.png; wireframe .pHive/design/ariadne-ui-g1/v1-views/12-v6.png",
    "text": "In the not-measured state the page shows only a one-line notice: no stat tiles, no coverage line and no Completeness by feature table. Brief item 6 (States): \"Not measured: tiles read 'Not measured yet' with the Measure action\"; Compactness, Stratum and coverage are graph figures that do not need scores.",
    "image_sha256": "136067577f7e8b2ecbe6cb1713d0bc412e53fb5b422f4ac0566ad9350678274d",
    "build_sha": "4a8ab68152862f39dfe70a25ba474eac157a75b6",
    "confirmation": "none",
    "note": "Report key VQ-05 (a reading aid, not an id). The CLI text in the notice is known drift 3 (Missing Measure action) and is not counted here; this finding is the missing tiles and tables. Code: ui/app/snapshots/[id]/overview/page.tsx:684.",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "set",
    "page_state": "loaded",
    "size": "desktop",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "members table, Open column, x 1163-1303 y 355-530 in set/loaded/desktop/light/full.png; wireframe .pHive/design/ariadne-ui-g1/v1-views/06-v1b.png",
    "text": "The Open column has \"States · App overview\" only. Brief view 1b and 06-v1b.png give \"States · App overview · Graph\"; /graph/[id] exists in the build.",
    "image_sha256": "c9f1f220a802c7453b5d9fdccaf85a730fb7a4a7903813772997bc68e6f1d283",
    "build_sha": "4a8ab68152862f39dfe70a25ba474eac157a75b6",
    "confirmation": "none",
    "note": "Report key VQ-06 (a reading aid, not an id). Code: ui/app/components/MembersTable.tsx:20-29; the comment at ui/app/sets/[setId]/page.tsx:5 says the Graph link is added \"when its route exists\".",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "set",
    "page_state": "loaded",
    "size": "desktop",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "fact tiles, x 19-741 y 189-251 in set/loaded/desktop/light/full.png; wireframe .pHive/design/ariadne-ui-g1/v1-views/06-v1b.png",
    "text": "The fact tiles are Mode, Created and Crawl set (id). Brief view 1b and 06-v1b.png give Mode, Config (path) and Breakpoints (when the set used auto); the config path tile is missing.",
    "image_sha256": "c9f1f220a802c7453b5d9fdccaf85a730fb7a4a7903813772997bc68e6f1d283",
    "build_sha": "4a8ab68152862f39dfe70a25ba474eac157a75b6",
    "confirmation": "none",
    "note": "Report key VQ-07 (a reading aid, not an id).",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "set",
    "page_state": "loaded",
    "size": "desktop",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "set tabs, x 19-508 y 146-174 in set/loaded/desktop/light/full.png; wireframe .pHive/design/ariadne-ui-g1/v1-views/06-v1b.png",
    "text": "The set tabs read MEMBERS · FEATURES · FLOWS · SUGGESTIONS · PRIORITIES. 06-v1b.png shows \"SUGGESTIONS · 12 NEW\" and \"PRIORITIES (FLAYR)\": the new-suggestion count and the target the priorities link opens are not shown.",
    "image_sha256": "c9f1f220a802c7453b5d9fdccaf85a730fb7a4a7903813772997bc68e6f1d283",
    "build_sha": "4a8ab68152862f39dfe70a25ba474eac157a75b6",
    "confirmation": "none",
    "note": "Report key VQ-08 (a reading aid, not an id). Same tabs on features, flows-table, flow-detail and suggestions captures.",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "job",
    "page_state": "loaded",
    "size": "desktop",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "progress panel x 36-160 y 162-180 and facts table x 30-152 y 286-303 in job/loaded/desktop/light/full.png; wireframe .pHive/design/ariadne-ui-g1/v1-views/03-job.png",
    "text": "The job kind is shown twice in two spellings: \"KIND Crawl chunk\" in the progress panel and \"crawl-set-chunk\" in the facts table. 03-job.png has kind only in the facts table.",
    "image_sha256": "3223e08a5e1b3b382eaf9945ba55e6bc4dce876a5d5bd5a18f20786d6eee8192",
    "build_sha": "4a8ab68152862f39dfe70a25ba474eac157a75b6",
    "confirmation": "none",
    "note": "Report key VQ-09 (a reading aid, not an id).",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "states-table",
    "page_state": "loaded",
    "size": "desktop",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "table right edge, x 1280-1421 y 494-1100 in states-table/loaded/desktop/light/full.png; wireframe .pHive/design/ariadne-ui-g1/v1-views/11-v5a.png",
    "text": "At 1440 px the table is wider than its region: the Scores columns are cut at x 1421 mid-label (\"not yet calibrated\" clipped) and the Compare viewports column is out of view, with no edge hint that the table scrolls sideways. 11-v5a.png fits the table and ends it with Compare viewports.",
    "image_sha256": "76ff8aaa97aeb88f810c850693bba66081c97f91bf986b6d4c5c7a1cadc380be",
    "build_sha": "4a8ab68152862f39dfe70a25ba474eac157a75b6",
    "confirmation": "none",
    "note": "Report key VQ-10 (a reading aid, not an id). Static edge hints are already on the polish list (design discussion 3.7); listed so intake can tie it to that work. The width comes from the repeated units and scope tags named in VQ-02.",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "states-table",
    "page_state": "loaded",
    "size": "desktop",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "the strip right of the viewport, x 1440-1778 y 0-2271 in states-table/loaded/desktop/light/full.png; wireframe .pHive/design/ariadne-ui-g1/v1-views/11-v5a.png",
    "text": "The full-page capture is 1778 px wide at a 1440 px viewport and the strip right of x 1440 is empty: something extends the document sideways past the viewport with nothing in it, so a desktop user gets a page-level horizontal scroll to blank space.",
    "image_sha256": "76ff8aaa97aeb88f810c850693bba66081c97f91bf986b6d4c5c7a1cadc380be",
    "build_sha": "4a8ab68152862f39dfe70a25ba474eac157a75b6",
    "confirmation": "none",
    "note": "Report key VQ-11 (a reading aid, not an id). Also states-table/stale (1894 px wide, f47592c1...), states-table/partial (1930 px wide, 5272c305...) and flows-table/loaded (5323 px wide, 517cca15...). Read from image width only; the element that causes it was not identified.",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "state-detail",
    "page_state": "loaded",
    "size": "desktop",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "metric tree, Levels and Connectivity leaf tables, x 1400-1428 y 2820-3285 in state-detail/loaded/desktop/light/full.png; wireframe .pHive/design/ariadne-ui-g1/v1-views/10-v4.png",
    "text": "The Levels and Connectivity leaf tables (they add a Coverage column) run past the metric tree panel's right border at x 1420 by about 8 px. 10-v4.png keeps every leaf table inside the panel.",
    "image_sha256": "60c361fd04e831053a1582248dcbfc55772f848516ea055d9a82712dc04731d9",
    "build_sha": "4a8ab68152862f39dfe70a25ba474eac157a75b6",
    "confirmation": "none",
    "note": "Report key VQ-12 (a reading aid, not an id).",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "state-detail",
    "page_state": "loaded",
    "size": "desktop",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "left column below the screenshot region, x 20-845 y 1086-3385 in state-detail/loaded/desktop/light/full.png; wireframe .pHive/design/ariadne-ui-g1/v1-views/07-v2.png",
    "text": "The right column (switcher, items, facts, metric tree) is about 3,300 px tall while the screenshot region ends at y 1086, so the left half of the page is empty for about 2,300 px and the screenshot is out of view while the metric tree is read. 07-v2.png gives the screenshot most of the width and a right column of about the screenshot's height.",
    "image_sha256": "60c361fd04e831053a1582248dcbfc55772f848516ea055d9a82712dc04731d9",
    "build_sha": "4a8ab68152862f39dfe70a25ba474eac157a75b6",
    "confirmation": "none",
    "note": "Report key VQ-13 (a reading aid, not an id). The brief sets the right column at about 35rem and says nothing about stickiness; intake decides whether this is layout or acceptable.",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "state-detail",
    "page_state": "loaded",
    "size": "desktop",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "items list table, x 878-1403 y 625-1160 in state-detail/loaded/desktop/light/full.png; wireframe .pHive/design/ariadne-ui-g1/v1-views/07-v2.png",
    "text": "The items list adds a Link target column; on the fixture each target wraps to four lines, so each row is about 100 px and only five rows fit before the list's own scroll. 07-v2.png and brief item 2 give #, kind, role and name, where.",
    "image_sha256": "60c361fd04e831053a1582248dcbfc55772f848516ea055d9a82712dc04731d9",
    "build_sha": "4a8ab68152862f39dfe70a25ba474eac157a75b6",
    "confirmation": "none",
    "note": "Report key VQ-14 (a reading aid, not an id).",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "state-detail",
    "page_state": "loaded",
    "size": "desktop",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "metric tree leaf tables, Raw column, x 1000-1140 y 1960-3285 in state-detail/loaded/desktop/light/full.png; wireframe .pHive/design/ariadne-ui-g1/v1-views/10-v4.png",
    "text": "Raw values in the leaf tables are left-aligned. 10-v4.png right-aligns them (\"22 controls\", \"9 actions\").",
    "image_sha256": "60c361fd04e831053a1582248dcbfc55772f848516ea055d9a82712dc04731d9",
    "build_sha": "4a8ab68152862f39dfe70a25ba474eac157a75b6",
    "confirmation": "none",
    "note": "Report key VQ-15 (a reading aid, not an id). Right-aligned tabular numbers are on the polish list (design discussion 3.7).",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "viewport-compare",
    "page_state": "loaded",
    "size": "desktop",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "fifth member column (narrow 320x640), x 1346-1421 y 267-1100 in viewport-compare/loaded/desktop/light/full.png; wireframe .pHive/design/ariadne-ui-g1/v1-views/09-v3b.png",
    "text": "With five members the fifth column is cut at x 1421, so the table scrolls sideways at desktop width. Brief view 3b: up to five member columns side by side, scrolling only beyond five. The several-matches chooser in the Tablet header also wraps to two lines (x 742-1030 y 307-344).",
    "image_sha256": "822ee6837133f8e94a854f5a570d09d0220a1008cb927699a82d0d0dfcd1cae7",
    "build_sha": "4a8ab68152862f39dfe70a25ba474eac157a75b6",
    "confirmation": "none",
    "note": "Report key VQ-16 (a reading aid, not an id).",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "app-overview",
    "page_state": "loaded",
    "size": "desktop",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "fourth stat tile, x 948-1261 y 437-571 in app-overview/loaded/desktop/light/full.png; wireframe .pHive/design/ariadne-ui-g1/v1-views/12-v6.png",
    "text": "\"Share of states at levels >= 3\" headlines a ratio (\"0.50\", with \"50 % of reachable states\" below). 12-v6.png headlines the percentage (\"37 %\").",
    "image_sha256": "35c5bc4e64b5d7dbc50f3c3306ba695657e7b5847a156fc07fff9f12a1b82d9c",
    "build_sha": "4a8ab68152862f39dfe70a25ba474eac157a75b6",
    "confirmation": "none",
    "note": "Report key VQ-17 (a reading aid, not an id).",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "progress",
    "page_state": "loaded",
    "size": "desktop",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "Running now panel, x 36-1404 y 232-450 in progress/loaded/desktop/light/full.png; wireframe .pHive/design/ariadne-ui-g1/v1-views/13-v7.png",
    "text": "Running now repeats the same figures three times: the bar label (\"4 states explored · frontier 11\"), a second line (\"frontier 11 · states 4\") and a row of nine fact tiles (set, job, member, cycle, phase, states explored, states, frontier, coverage). The job tile truncates the id (\"20261201T001400Z-stal\"). 13-v7.png puts them on one line.",
    "image_sha256": "c8942f8e7ce76cb858fde03964eaec0c673f782e390c3ad0652489ed672d8902",
    "build_sha": "4a8ab68152862f39dfe70a25ba474eac157a75b6",
    "confirmation": "none",
    "note": "Report key VQ-18 (a reading aid, not an id). Code: ui/app/progress/ProgressLive.tsx:103-134 (fact tiles).",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "progress",
    "page_state": "loaded",
    "size": "desktop",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "progress bar, x 53-469 y 281-294 in progress/loaded/desktop/light/full.png; wireframe .pHive/design/ariadne-ui-g1/v1-views/13-v7.png",
    "text": "For a job with no fixed total the bar shows a short dark block at the left, which in a still image reads as a 10 % determinate fill. 13-v7.png draws a full-width hatched bar for \"no fixed total\".",
    "image_sha256": "c8942f8e7ce76cb858fde03964eaec0c673f782e390c3ad0652489ed672d8902",
    "build_sha": "4a8ab68152862f39dfe70a25ba474eac157a75b6",
    "confirmation": "none",
    "note": "Report key VQ-19 (a reading aid, not an id). Code: ui/app/components/JobProgress.tsx:65-77 and ui/app/globals.css:301 (the moving sweep). The sweep is the allowed progress-bar animation; the finding is how it reads when not moving (reduced motion, screenshots).",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "priorities",
    "page_state": "loaded",
    "size": "desktop",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "rules table, row 3 (feature), x 111-184 y 330-346; Pattern column x 111-743 in priorities/loaded/desktop/light/full.png; wireframe .pHive/design/ariadne-ui-g1/v1-views/14-v8.png",
    "text": "The feature rule shows \"/team|team\" where 14-v8.png shows the feature name (\"Settings\"); route patterns are in the proportional face, where the wireframe sets them in mono.",
    "image_sha256": "500c91c208100d3e9e33b6a6080e296a33fb44e9378144236898d66ab66a2758",
    "build_sha": "4a8ab68152862f39dfe70a25ba474eac157a75b6",
    "confirmation": "none",
    "note": "Report key VQ-20 (a reading aid, not an id). If \"/team|team\" is the fixture's stored feature key, the view prints the key rather than the name; intake to confirm against the seed.",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "features",
    "page_state": "loaded",
    "size": "desktop",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "member tabs x 328-1112 y 205-232; section heading y 296-313 in features/loaded/desktop/light/full.png; wireframe .pHive/design/ariadne-ui-g1/v1-views/15-v9.png",
    "text": "The member tabs sit centred on their own row, unlike the left-aligned member tabs on the States table and App overview and unlike 15-v9.png (beside the h1). Under the h1 \"FEATURES · 6\" a second heading \"FEATURES 6\" and a caption repeat the title.",
    "image_sha256": "c0b7f099a6a3005d3b03f9893ff34b81a2507bcbcbeedd5b5ecb7085f0728d08",
    "build_sha": "4a8ab68152862f39dfe70a25ba474eac157a75b6",
    "confirmation": "none",
    "note": "Report key VQ-21 (a reading aid, not an id).",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "features",
    "page_state": "loaded",
    "size": "desktop",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "Coverage column, x 1036-1140 y 402-890 in features/loaded/desktop/light/full.png; wireframe .pHive/design/ariadne-ui-g1/v1-views/15-v9.png",
    "text": "The Coverage counts wrap to two lines in every row while the Nav label column takes about 450 px. 15-v9.png keeps the three counts on one line.",
    "image_sha256": "c0b7f099a6a3005d3b03f9893ff34b81a2507bcbcbeedd5b5ecb7085f0728d08",
    "build_sha": "4a8ab68152862f39dfe70a25ba474eac157a75b6",
    "confirmation": "none",
    "note": "Report key VQ-22 (a reading aid, not an id).",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "flow-detail",
    "page_state": "loaded",
    "size": "desktop",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "summary tiles, x 19-1419 y 251-421 in flow-detail/loaded/desktop/light/full.png; wireframe .pHive/design/ariadne-ui-g1/v1-views/18-v10c.png",
    "text": "The summary tiles wrap: Engine A, Engine B, Difference and Steps · clicks · typing fill the first row and Screens · branches · fewest hops sits alone on a second row. 18-v10c.png and 17-v10b.png keep the summary in one row.",
    "image_sha256": "e5d24c74000aa7da3f6cfe87e3af9408c64a7d0a242288ba6c3c92bbfd1053b7",
    "build_sha": "4a8ab68152862f39dfe70a25ba474eac157a75b6",
    "confirmation": "none",
    "note": "Report key VQ-23 (a reading aid, not an id).",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "suggestions",
    "page_state": "loaded",
    "size": "desktop",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "evidence lines in each card, e.g. x 54-509 y 452-497 in suggestions/loaded/desktop/light/full.png; wireframe .pHive/design/ariadne-ui-g1/v1-views/19-v11.png",
    "text": "Each evidence line repeats its rule: \"form-submit · form-submit: Invite a team member\". 19-v11.png gives rule, then detail, then the state link once.",
    "image_sha256": "051c10522be571de245d33115f263d98638c15f47bf5db3bf457ea31207242af",
    "build_sha": "4a8ab68152862f39dfe70a25ba474eac157a75b6",
    "confirmation": "none",
    "note": "Report key VQ-24 (a reading aid, not an id).",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "home",
    "page_state": "loaded",
    "size": "desktop",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "set panel headers x 1275-1404 (\"Priorities\") and member rows x 1145-1404 (\"App overview\"), from y 130 in home/loaded/desktop/light/full.png; wireframe .pHive/design/ariadne-ui-g1/v1-views/05-v1a.png",
    "text": "Each set panel adds a \"Priorities\" link beside \"Open set\" and each member row adds \"App overview\" beside \"States\". Brief view 1a and 05-v1a.png give \"Open set\" and \"States\" only.",
    "image_sha256": "658b983cdb5a0f851629a7712ea14ae70470920113cfa8b2da60844fbed69bb5",
    "build_sha": "4a8ab68152862f39dfe70a25ba474eac157a75b6",
    "confirmation": "none",
    "note": "Report key VQ-25 (a reading aid, not an id). The brief allows links (\"None beyond links\") and forbids only sorting, filtering, Measure and scores; intake may close this as an accepted addition.",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "flows-table",
    "page_state": "loaded",
    "size": "desktop",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "A seconds cells and header, x 752-962 y 495-760 in flows-table/loaded/desktop/light/full.png; wireframe .pHive/design/ariadne-ui-g1/v1-views/16-v10a.png",
    "text": "Every A seconds cell repeats \"relative/predicted\" inside its pill (\"Q4 15.9 relative/predicted\") and the header repeats the engine and preset, which widens each member group to about 680 px. 16-v10a.png shows the number in the cell and the relative tag in the header only.",
    "image_sha256": "517cca15a5b80af6048edb71ae90ed34704cc0fb2abe50f2660c8317f0a669ee",
    "build_sha": "4a8ab68152862f39dfe70a25ba474eac157a75b6",
    "confirmation": "none",
    "note": "Report key VQ-26 (a reading aid, not an id). Cause of most of VQ-03's width.",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "states-table",
    "page_state": "loaded",
    "size": "desktop",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "major",
    "region": "identity line y 204-219 and context bar panel y 249-439 (191 px), table header from y 494, first data row y 611; wireframe context bar 02-shell.png y 137-177 in states-table/loaded/desktop/light/full.png; wireframe .pHive/design/ariadne-ui-g1/v1-views/02-shell.png",
    "text": "Above the data sit an identity line that no wireframe has (\"worstcase · signed-out · desktop 1440×900 · <snapshot id> · Scores: uncalibrated\", y 204-219) and a context bar drawn as a panel 191 px tall: member tabs on one row, scope, curves, Group by route, Apply and Columns on a second, the legend as a block under them. 02-shell.png (and 11-v5a.png, 16-v10a.png, 21-v18a.png) draws the context bar as one row of about 40 px with the legend at the right end. The table header starts at y 494 and the first data row at y 611, so more than half of the 900 px first screen is chrome before any state is listed.",
    "image_sha256": "76ff8aaa97aeb88f810c850693bba66081c97f91bf986b6d4c5c7a1cadc380be",
    "build_sha": "4a8ab68152862f39dfe70a25ba474eac157a75b6",
    "confirmation": "none",
    "note": "Report key VQ-27 (a reading aid, not an id). The same drift on the other three data views, measured on their desktop light full.png: flows-table/loaded (517cca15a5b80af6048edb71ae90ed34704cc0fb2abe50f2660c8317f0a669ee): identity line y 204-219, bar y 249-398 (150 px, two rows plus legend block), table from y 452, first data row y 570. app-graph/loaded (f552f80f31c0498537269ab07ad8a9c4616d8134c02263a05c2d4120709a5370): identity line y 204-219, bar y 249-435 (187 px, four rows: colour by/scope/curves, filters, showing count, inferred edges/neighbourhood/Fit, plus a layout status line), columns and canvas from y 449. app-overview/loaded (35c5bc4e64b5d7dbc50f3c3306ba695657e7b5847a156fc07fff9f12a1b82d9c): identity line y 204-219 (with a Flows link), bar y 249-378 (130 px), a STRUCTURE heading y 396-413, tiles from y 437. Views re-opened that have no such bar: home, set, features, flow-detail, state-detail; viewport-compare has a single-row bar (y 172-227) and no identity line, close to the wireframe. The mobile addendum already treats this bar as the main phone problem; this record is the desktop side.",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "set",
    "page_state": "loaded",
    "size": "desktop",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "title row, \"RE-MEASURE SET\" x 314-476 y 103-131; wireframe page action 02-shell.png x 1118-1212 y 106-126 and 06-v1b.png x 988-1212 y 66-86 in set/loaded/desktop/light/full.png; wireframe .pHive/design/ariadne-ui-g1/v1-views/02-shell.png",
    "text": "The page action \"Re-measure set\" sits directly beside the h1. 02-shell.png puts page actions (\"PAGE ACTION\") at the right end of the title row, and 06-v1b.png draws \"RE-MEASURE SET\" and \"RESUME CRAWL\" there.",
    "image_sha256": "c9f1f220a802c7453b5d9fdccaf85a730fb7a4a7903813772997bc68e6f1d283",
    "build_sha": "4a8ab68152862f39dfe70a25ba474eac157a75b6",
    "confirmation": "none",
    "note": "Report key VQ-28 (a reading aid, not an id). Same placement on state-detail/loaded (60c361fd...): \"Compare viewports\" at x 252-418 y 230-258, under the h1 beside the badges, where 07-v2.png puts it at the right end of the title row. Not raised for the States table: brief view 5b places that Measure button \"beside the stale badge\", and 11-v5a.png draws it there.",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "states-table",
    "page_state": "partial",
    "size": "desktop",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "partial-crawl notice, x 19-1421 y 455-493; wireframe 11-v5a.png notice y 149-180 in states-table/partial/desktop/light/full.png; wireframe .pHive/design/ariadne-ui-g1/v1-views/11-v5a.png",
    "text": "The partial-crawl notice reads \"Partial crawl. 4 complete · 2 partial · 2 unexplored. …\" in plain text, with no ◖ partial icon and no bold \"Partial crawl.\" lead. 11-v5a.png draws both. It is placed above the table as the wireframe draws it.",
    "image_sha256": "5272c3054292ca98eeaedb87114d014b2ac724ea4ddc25748eb257edfcc60cff",
    "build_sha": "4a8ab68152862f39dfe70a25ba474eac157a75b6",
    "confirmation": "none",
    "note": "Report key VQ-29 (a reading aid, not an id). This capture shows the tablet member (the page's partial seed is the tablet crawl) at desktop size.",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "app-overview",
    "page_state": "partial",
    "size": "desktop",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "partial-crawl notice, x 19-1421 y 437-475; wireframe 12-v6.png notice y 76-111 in app-overview/partial/desktop/light/full.png; wireframe .pHive/design/ariadne-ui-g1/v1-views/12-v6.png",
    "text": "The partial-crawl notice has its bold \"Partial crawl.\" lead but no ◖ partial icon, which 12-v6.png draws. It sits under the context bar and a STRUCTURE heading (y 396-413), directly above the tiles; brief item 6 places it \"next to the structure tiles\", so the placement matches the brief, while 12-v6.png draws it straight under the title.",
    "image_sha256": "ad1e575b51646289421a872d75095ecd6843deddee12970e715925d6ea1647b4",
    "build_sha": "4a8ab68152862f39dfe70a25ba474eac157a75b6",
    "confirmation": "none",
    "note": "Report key VQ-30 (a reading aid, not an id). This capture shows the tablet member at desktop size.",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "flow-detail",
    "page_state": "loaded",
    "size": "desktop",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "steps table rows, x 20-1420 y 701-1653 (row 1 y 701-940, about 240 px each) in flow-detail/loaded/desktop/light/full.png; wireframe .pHive/design/ariadne-ui-g1/v1-views/18-v10c.png",
    "text": "Each step row is about 240 px tall. The from-state thumbnail block (240x176 px plus the state link and route under it) sets the height. B's operators run one per line with their long names (\"CHOICE 0.42 (Think; choice time)\", six lines per step), and every A and B subtotal repeats its engine tag (\"relative/predicted (A klm@1, mouse@1)\", \"relative/predicted (B cogulator@e1fd3ff, mouse@1)\"). 18-v10c.png and 17-v10b.png give operators on one line and a bare subtotal, with rows of about 25 to 70 px. Four steps take about 950 px.",
    "image_sha256": "e5d24c74000aa7da3f6cfe87e3af9408c64a7d0a242288ba6c3c92bbfd1053b7",
    "build_sha": "4a8ab68152862f39dfe70a25ba474eac157a75b6",
    "confirmation": "none",
    "note": "Report key VQ-31 (a reading aid, not an id). The engine and preset are already named once in the column headers (y 643-693).",
    "status": "open",
    "fix_story": null,
    "triage_id": null,
    "closed_by": null
  }
]
```
