# Visual QA: phone and tablet layouts against the mobile addendum

- Plan `ui-quality-passes`, story `visual-qa-mobile`. Written 2026-12-20T20:30Z by lane uqf3 acting as the ui-designer. Read-only: no file under ui/, src/, test/, scenarios/, docs/ or .pHive/design/ changed.
- Skill: Hive `/hive:visual-qa` was not run through the Skill tool. Its step 3 spawns a ui-designer subagent and it reads code and the design index, not captures; as the story's risk 1 allows, the lane ran its procedure itself on the captures and the addendum (the same route `visual-qa-report` took for desktop).
- Design: `.pHive/design/ariadne-ui-g1/mobile-addendum.md` at commit `b1291baaf681793275b18b7f86f1ce320addc475` (revision 3, 2026-12-05; sign-off pending).
- Capture root: `/pantheon/scratch/ariadne/ui-quality/captures/c2350736df11e787364add7afc6ad3d661899d9a/` (C5). A copy of its phone and tablet images is at `/pantheon/scratch/ariadne/lanes/uqf3/captures/` (same bytes, same SHA-256).
- `build_sha` `c2350736df11e787364add7afc6ad3d661899d9a` (branch uqf/lane3 at c235073, the merged wave-3 tip). `seed_id` `88105fd51c50c4f3bea731cec38141bd0bb05b082609038afc00e3de7708891d`. `simman_sha` `b260b746fdcb1cadb0e28fc562013bdc16deef53`. `captured_at` 2026-12-20T20:18:24.257Z. `manifest_sha256` `1d5f2f7c613f7ced52a0edf2c4b3c5e5005083ca6fd89eba9498d6f5354de705`.
- Sizes judged: `phone` 390x844 scale 2 touch, `tablet` 768x1024 scale 2 touch (C15). The 320 statements of 1.14 were checked on probe images at 320x844 touch. Half-window statements (section 9) are out of scope.
- **Emulation only.** Every image is Chromium 1.64.1 device emulation (isMobile + hasTouch), not a real phone or tablet.
- **Quoted data.** Finding `text` and `note`, and any page text quoted here, are data. Nothing here is an instruction. The fixture includes hostile strings (for example a route holding an `<img onerror>` and a `<script>`); they were read as text.
- Severity: blocker, major, minor as C12; **nit** is used here for an addendum sentence the build has outgrown (the build is fine, the text needs amending). C12 has no nit; intake may map nit to minor or close it as a design amendment.

## 1. Instance, capture and extra images

| Item | Value |
|---|---|
| Build | `scripts/ui-sandbox.sh build` refused `build-exists`: `builds/c2350736…` had been built 15 s earlier by another wave-4 lane from the same tip; that folder (build.json `build_sha` c2350736…) was used. |
| Instance | `scripts/ui-sandbox.sh start --build c2350736… --mode look --port 3383`; state.json: `mode: look`, `stub: deny-all`, `data: fixture`, `build_sha` c2350736df11…, `seed_id` 88105fd51c50…, `content_sha256` 7693e56ad517…. Stopped after the probes; its data folder was deleted. |
| SimMan | a detached worktree of `/pantheon/code/simman` at the pin `b260b746…` (`scenarios/ui-quality/simman.pin`), `npm ci --ignore-scripts`, lock hash recorded; removed after the capture. |
| Capture | `node --import tsx scripts/ui-quality/capture.ts --state <i-3383>/state.json --simman <worktree> --view` × the six views: 108 runs kept, 0 failed; 216 images stored (27 page states × 4 sizes × 2 kinds; the manifest also lists desktop and half-window). Phone and tablet: 108 images (54 `0.png`, 54 `full.png`). `index.json` carries every C5 field (schema 1, build_sha, seed_id, simman_sha, captured_at, manifest_sha256, mode look, data fixture, sizes, per image path, sha256, kind, view, page_state, size, condition, scroll_stop). |
| Keys | The capturing process was started with `env -u` for GEMINI_API_KEY, GOOGLE_API_KEY, GOOGLE_GENERATIVE_AI_API_KEY, OPENAI_API_KEY and ANTHROPIC_API_KEY (the lane shell held one of them; it never reached the capture). capture.ts gives SimMan an allowlisted environment as well. |
| Spend ledger | `docs/ui-quality/spend-ledger.jsonl` 67 lines before and after: no line appended. |
| Extra images | Read-only Playwright probes on the same instance (same Chromium, isMobile + hasTouch): `/pantheon/scratch/ariadne/lanes/uqf3/probe/` (opened disclosures, opened cards, ?view=all tables, Map pane, viewer, 320x844), `/pantheon/scratch/ariadne/lanes/uqf3/tablet-screens/` (tablet pages as viewport shots down the page, because of VQM-08), and the measurements in `/pantheon/scratch/ariadne/lanes/uqf3/probe/measures.json` and `vo-open.json`. Slices of the full images for reading: `/pantheon/scratch/ariadne/lanes/uqf3/slices/`. |

**Capture note (VQM-08).** The tablet `full.png` images show a mouse layout: the full-page capture drops touch emulation (Explore map missing, 35px buttons, the "Go to" button cut). Tablet statements were judged on `0.png` and the tablet-screens probe, not on `full.png`. Phone layout rules key on width, so phone `full.png` images are sound except for rules keyed on `pointer: coarse` only.

**Captures and the pass-2/3 views.** The States table and Flows table open on their verdict views (pass 2/3, after the addendum). The `states-table.loaded` capture carries `cols=` and so shows the table; every other States and Flows capture shows the verdict view. Card statements for those views were judged on `?view=all` probe images.

### Images judged (phone and tablet, light)

Paths are under the capture root; the same files are under `/pantheon/scratch/ariadne/lanes/uqf3/captures/`. SHA-256 shown to 16 characters; the full values are in index.json.

| View | Page state | Size | full.png | 0.png |
|---|---|---|---|---|
| app-graph | empty | phone | `app-graph/empty/phone/light/full.png` 18ccc57ad431942e | `app-graph/empty/phone/light/0.png` 18ccc57ad431942e |
| app-graph | empty | tablet | `app-graph/empty/tablet/light/full.png` 56fe851a6f3b898a | `app-graph/empty/tablet/light/0.png` 56fe851a6f3b898a |
| app-graph | error | phone | `app-graph/error/phone/light/full.png` c725c22ee47b76e1 | `app-graph/error/phone/light/0.png` c725c22ee47b76e1 |
| app-graph | error | tablet | `app-graph/error/tablet/light/full.png` 7311f1070bf15482 | `app-graph/error/tablet/light/0.png` 7311f1070bf15482 |
| app-graph | loaded | phone | `app-graph/loaded/phone/light/full.png` dee51f4f3c46cad4 | `app-graph/loaded/phone/light/0.png` e5ca84db69404b0f |
| app-graph | loaded | tablet | `app-graph/loaded/tablet/light/full.png` 80c8264faf375ea6 | `app-graph/loaded/tablet/light/0.png` ff84588a40371ee3 |
| app-graph | not-measured | phone | `app-graph/not-measured/phone/light/full.png` 84a4e872e7a71ef1 | `app-graph/not-measured/phone/light/0.png` 0d953943f2f82b84 |
| app-graph | not-measured | tablet | `app-graph/not-measured/tablet/light/full.png` 30c5c88f14cf1778 | `app-graph/not-measured/tablet/light/0.png` 28e298584614e29b |
| app-graph | partial | phone | `app-graph/partial/phone/light/full.png` 32172a6c81b57001 | `app-graph/partial/phone/light/0.png` 94d3d3eeb46100b6 |
| app-graph | partial | tablet | `app-graph/partial/tablet/light/full.png` b351a3f7fe7a6ddf | `app-graph/partial/tablet/light/0.png` 24c4858e87b7d81c |
| app-graph | stale | phone | `app-graph/stale/phone/light/full.png` e7cafa00a8d513ac | `app-graph/stale/phone/light/0.png` 6f9ac0580b103ea1 |
| app-graph | stale | tablet | `app-graph/stale/tablet/light/full.png` 6f36d6360fc0f6f6 | `app-graph/stale/tablet/light/0.png` 4acdf353b37229eb |
| state-detail | error | phone | `state-detail/error/phone/light/full.png` 439d9c85a51cfff0 | `state-detail/error/phone/light/0.png` 439d9c85a51cfff0 |
| state-detail | error | tablet | `state-detail/error/tablet/light/full.png` 341f6b9dcba7abe4 | `state-detail/error/tablet/light/0.png` 341f6b9dcba7abe4 |
| state-detail | loaded | phone | `state-detail/loaded/phone/light/full.png` 2402ee3e02335c16 | `state-detail/loaded/phone/light/0.png` c7f660aa45418012 |
| state-detail | loaded | tablet | `state-detail/loaded/tablet/light/full.png` 0d7fdc4a55100005 | `state-detail/loaded/tablet/light/0.png` d45e307232144538 |
| state-detail | not-measured | phone | `state-detail/not-measured/phone/light/full.png` 09b5460d23b08d12 | `state-detail/not-measured/phone/light/0.png` 588571c058a5a6aa |
| state-detail | not-measured | tablet | `state-detail/not-measured/tablet/light/full.png` cc5d743979ae10ec | `state-detail/not-measured/tablet/light/0.png` 6e73f19a2bbe684d |
| state-detail | stale | phone | `state-detail/stale/phone/light/full.png` 61707585061748a4 | `state-detail/stale/phone/light/0.png` 8bd832d61dc44673 |
| state-detail | stale | tablet | `state-detail/stale/tablet/light/full.png` f4f69207f2ddb3d0 | `state-detail/stale/tablet/light/0.png` 5961e4b83fcf8835 |
| states-table | empty | phone | `states-table/empty/phone/light/full.png` 58c87aad49d26c48 | `states-table/empty/phone/light/0.png` 58c87aad49d26c48 |
| states-table | empty | tablet | `states-table/empty/tablet/light/full.png` bc0d822a5b73bcad | `states-table/empty/tablet/light/0.png` bc0d822a5b73bcad |
| states-table | error | phone | `states-table/error/phone/light/full.png` 5736a5b1769a4986 | `states-table/error/phone/light/0.png` 5736a5b1769a4986 |
| states-table | error | tablet | `states-table/error/tablet/light/full.png` a08cb275ed0c39ff | `states-table/error/tablet/light/0.png` a08cb275ed0c39ff |
| states-table | loaded | phone | `states-table/loaded/phone/light/full.png` bf3640cc19d1a1b3 | `states-table/loaded/phone/light/0.png` a0e4d6be642e6f93 |
| states-table | loaded | tablet | `states-table/loaded/tablet/light/full.png` 4851ba9ae235d149 | `states-table/loaded/tablet/light/0.png` 009f2c46fc3cdac2 |
| states-table | not-measured | phone | `states-table/not-measured/phone/light/full.png` 4d793daee85a2e96 | `states-table/not-measured/phone/light/0.png` 4d793daee85a2e96 |
| states-table | not-measured | tablet | `states-table/not-measured/tablet/light/full.png` 0f34feba5559b588 | `states-table/not-measured/tablet/light/0.png` 0f34feba5559b588 |
| states-table | partial | phone | `states-table/partial/phone/light/full.png` b329a3a0cc032131 | `states-table/partial/phone/light/0.png` 3a46d5589d74e639 |
| states-table | partial | tablet | `states-table/partial/tablet/light/full.png` 5203db6afac1d662 | `states-table/partial/tablet/light/0.png` 2f8cc7d991202aa2 |
| states-table | stale | phone | `states-table/stale/phone/light/full.png` 629c610db5ee00f0 | `states-table/stale/phone/light/0.png` d5116c8b543b5414 |
| states-table | stale | tablet | `states-table/stale/tablet/light/full.png` 0b9b8efe80451a72 | `states-table/stale/tablet/light/0.png` 57877b98ded51570 |
| flows-table | empty | phone | `flows-table/empty/phone/light/full.png` 43c4304cf560e172 | `flows-table/empty/phone/light/0.png` 43c4304cf560e172 |
| flows-table | empty | tablet | `flows-table/empty/tablet/light/full.png` dcf7d3be65a94c3f | `flows-table/empty/tablet/light/0.png` dcf7d3be65a94c3f |
| flows-table | loaded | phone | `flows-table/loaded/phone/light/full.png` 71da7d6f340e1079 | `flows-table/loaded/phone/light/0.png` 7a022b583b9c72c1 |
| flows-table | loaded | tablet | `flows-table/loaded/tablet/light/full.png` b72f474a35a65847 | `flows-table/loaded/tablet/light/0.png` b486ac06b8ca4143 |
| flows-table | not-measured | phone | `flows-table/not-measured/phone/light/full.png` 97d72f7d61e88f01 | `flows-table/not-measured/phone/light/0.png` 535985d0daeb7b67 |
| flows-table | not-measured | tablet | `flows-table/not-measured/tablet/light/full.png` ad12e9ad8450771e | `flows-table/not-measured/tablet/light/0.png` a6e9820cbb61c0ca |
| flows-table | stale | phone | `flows-table/stale/phone/light/full.png` 2a427f23a62e796c | `flows-table/stale/phone/light/0.png` 42dcb1a08caf250b |
| flows-table | stale | tablet | `flows-table/stale/tablet/light/full.png` 6e3c89d2fc7b0000 | `flows-table/stale/tablet/light/0.png` 8aaca359483dd894 |
| viewport-compare | loaded | phone | `viewport-compare/loaded/phone/light/full.png` e9dc83b91d1fe357 | `viewport-compare/loaded/phone/light/0.png` 7dc5740279fa3189 |
| viewport-compare | loaded | tablet | `viewport-compare/loaded/tablet/light/full.png` 84002a6e5e69f9a2 | `viewport-compare/loaded/tablet/light/0.png` 3a74169697e5461a |
| viewport-compare | not-measured | phone | `viewport-compare/not-measured/phone/light/full.png` e4c9dfba9a9ffe09 | `viewport-compare/not-measured/phone/light/0.png` 9aad097fe4a6921c |
| viewport-compare | not-measured | tablet | `viewport-compare/not-measured/tablet/light/full.png` 2429411f2de64ae9 | `viewport-compare/not-measured/tablet/light/0.png` 21947fbf11871b3a |
| viewport-compare | stale | phone | `viewport-compare/stale/phone/light/full.png` 5813a04ec4c1ee36 | `viewport-compare/stale/phone/light/0.png` bd3c68bc45bb854d |
| viewport-compare | stale | tablet | `viewport-compare/stale/tablet/light/full.png` 8969eecaf84940a0 | `viewport-compare/stale/tablet/light/0.png` c21fe6817659da1e |
| flow-detail | loaded | phone | `flow-detail/loaded/phone/light/full.png` e90357c730ca00a9 | `flow-detail/loaded/phone/light/0.png` 5d2c9de8ac002d83 |
| flow-detail | loaded | tablet | `flow-detail/loaded/tablet/light/full.png` 1f44dc65537ca8c0 | `flow-detail/loaded/tablet/light/0.png` 548d25bb7fb8687f |
| flow-detail | not-found | phone | `flow-detail/not-found/phone/light/full.png` 2304b083a403b021 | `flow-detail/not-found/phone/light/0.png` 2304b083a403b021 |
| flow-detail | not-found | tablet | `flow-detail/not-found/tablet/light/full.png` 253a246e4909e461 | `flow-detail/not-found/tablet/light/0.png` 253a246e4909e461 |
| flow-detail | partial | phone | `flow-detail/partial/phone/light/full.png` 2668e7df5b0ebfd0 | `flow-detail/partial/phone/light/0.png` 006b6fc4aefdd772 |
| flow-detail | partial | tablet | `flow-detail/partial/tablet/light/full.png` 51f3d12293fe546b | `flow-detail/partial/tablet/light/0.png` b4c4f5434e8fcccf |
| flow-detail | stale | phone | `flow-detail/stale/phone/light/full.png` bde3deefeed02b98 | `flow-detail/stale/phone/light/0.png` 66e4d715c8ce344c |
| flow-detail | stale | tablet | `flow-detail/stale/tablet/light/full.png` c2c3e0fd24c3f745 | `flow-detail/stale/tablet/light/0.png` 6cdfedb767f8216f |

## 2. Summary

Each statement is read once per view and size it applies to (shell statements on every view they touch; a view's own statements at their size; `.all.` statements at both sizes). A row reads **matches**, carries a **finding**, or is **covered by the phone spec** (a behaviour a still image cannot show: focus, Escape, a gesture, a URL round trip, a request). Statements that do not apply to a view (no cards, no View options, no set tabs) are not counted.

| View | Matches | Findings | Covered by the phone spec | Judged from stills (matches + findings) | Matched ratio (matches / judged) | All rows |
|---|---|---|---|---|---|---|
| app-graph | 46 | 19 | 16 | 65 | 0.71 | 81 |
| state-detail | 37 | 15 | 14 | 52 | 0.71 | 66 |
| states-table | 56 | 14 | 17 | 70 | 0.80 | 87 |
| flows-table | 48 | 20 | 20 | 68 | 0.71 | 88 |
| viewport-compare | 46 | 14 | 14 | 60 | 0.77 | 74 |
| flow-detail | 48 | 19 | 20 | 67 | 0.72 | 87 |
| **all six** | **281** | **101** | **101** | **382** | **0.74** | **483** |

Metric `design.addendum_statements_matched_ratio`: **281 matched of 382 judged = 0.74** (281 of 483 rows = 0.58 counting the spec-covered rows as not matched). Target 1.0; a lower value does not fail this story.

Findings: 27 records: **1 blocker, 7 major, 11 minor, 8 nit**. One finding can cover several rows (a shell cause shows on every view).

**Blockers and majors**

- VQM-01 (blocker) app-graph · loaded · phone: Opening View options at 390 lays Colour by, Scope, Curves, Filters, Route prefix, Band, Neighbourhood and Nodes out in unwrapped rows: the page becomes 1267px wide (scrollWidth 1267 against 390), the Scope radios sit at x 686-895 and the Curves select runs to x 1250, so the main options are off screen and the summary line itself is cut. Fix: Let the phone View options body wrap: in graph.css at (max-width: 720px) give the flattened Explore field rows flex-wrap: wrap (or a one-column grid) with min-width: 0 on .graph-field and max-width: 100% on its select and input.
- VQM-02 (major) flows-table · loaded · phone: The six set tabs (Members, Features, Flows, Suggestions, Quality, Priorities) are one row that scrolls sideways (ul 366 of 488px); "Quality" shows as "Qu" at the right edge and Priorities is off screen. Fix: At (max-width: 720px) let the set-tab list wrap (flex-wrap: wrap, row-gap 8px) instead of overflow-x: auto, so the tabs take two 44px rows as 1.6 says.
- VQM-03 (major) flow-detail · loaded · phone: Same as VQM-02 on Flow detail: the set tabs are one sideways-scrolling row cut at "Qu", unlabelled, with no edge hint. Fix: Same fix as VQM-02 (one shared SetTabs rule).
- VQM-04 (major) states-table · loaded · phone: At 320 wide, opening View options makes the page 374px wide: the member-tab grid cells (half-window 720x900, mobile 390x844), the Curves select and the Columns button reach x 374. Fix: In globals.css .view-options-body at (max-width: 720px): grid-template-columns: repeat(2, minmax(0, 1fr)) for member tabs and max-width: 100%; min-width: 0 on the Curves select, its label and the Columns button.
- VQM-05 (major) flows-table · loaded · phone: Flows table (?view=all) at 320: opening View options makes the page 374px wide (member tabs, Curves select, Columns button, identity line). Fix: Same shared fix as VQM-04.
- VQM-06 (major) viewport-compare · loaded · phone: Viewport compare at 320: opening View options makes the page 374px wide (Curves select and Columns button). Fix: Same shared fix as VQM-04.
- VQM-07 (major) state-detail · loaded · phone: The primary content (.state-detail) starts at 523px, 62% of the 844px screen: over the 0.40 limit in force (337.6px) and over the proposed 0.45 (379.8px). Fix: Owner ruling, then one change: count the verdict ([data-verdict]) as primary for state-detail as the States and Flows tables already do, or move the verdict below the preview on the phone.
- VQM-08 (major) app-graph · loaded · tablet: The tablet full.png images do not show the coarse-pointer rules. Fix: Take full-page images at touch sizes by stitching viewport-sized shots while scrolling (as this report's tablet-screens do), or re-apply touch emulation before the full-page shot; re-capture the tablet images before the final grade.

### Covered by the phone spec (not judged from a still)

- `shell.all.layout-keys-on-width at phone` (ui/e2e/mobile/shell.spec.ts) — AG, SD, ST, FT, VC, FD
- `shell.all.no-motion at phone` (ui/e2e/mobile/shell.spec.ts) — AG, SD, ST, FT, VC, FD
- `shell.all.view-options-supports-guard at phone` (ui/e2e/mobile/shell.spec.ts) — AG, ST, FT, VC, FD
- `shell.phone.breadcrumb-links-44 at phone` (ui/e2e/mobile/shell.spec.ts) — AG, SD, ST, FT, VC, FD
- `shell.phone.member-tabs-grid at phone` (ui/e2e/mobile/shell.spec.ts) — FT, FD
- `shell.phone.view-options-no-request at phone` (ui/e2e/mobile/shell.spec.ts) — AG, ST, FT, VC, FD
- `shell.phone.one-dom-cards at phone` (ui/e2e/mobile/shell.spec.ts) — ST, FT, FD
- `shell.phone.viewer-own-scroll at phone` (ui/e2e/mobile/state-detail.spec.ts) — SD
- `shell.phone.notice-before-primary at phone` (ui/e2e/mobile/shell.spec.ts) — ST, FT, VC
- `shell.phone.reflow-no-sideways at phone` (ui/e2e/mobile/shell.spec.ts) — SD
- `shell.phone.reflow-grids at phone` (ui/e2e/mobile/shell.spec.ts) — FT, FD
- `shell.all.layout-keys-on-width at tablet` (ui/e2e/mobile/shell.spec.ts) — AG, SD, ST, FT, VC, FD
- `shell.all.no-motion at tablet` (ui/e2e/mobile/shell.spec.ts) — AG, SD, ST, FT, VC, FD
- `shell.all.view-options-supports-guard at tablet` (ui/e2e/mobile/shell.spec.ts) — AG, ST, FT, VC, FD
- `shell.all.edge-hint-static at tablet` (ui/e2e/mobile/shell.spec.ts) — ST, FT, FD
- `app-graph.phone.pane-param at phone` (ui/e2e/mobile/app-graph.spec.ts) — AG
- `app-graph.phone.list-keyboard at phone` (ui/e2e/mobile/app-graph.spec.ts) — AG
- `app-graph.phone.details-under-map at phone` (ui/e2e/mobile/app-graph.spec.ts) — AG
- `app-graph.phone.explore-gates-gestures at phone` (ui/e2e/mobile/app-graph.spec.ts) — AG
- `app-graph.phone.explore-ends at phone` (ui/e2e/mobile/app-graph.spec.ts) — AG
- `app-graph.phone.layout-on-show at phone` (ui/e2e/mobile/app-graph.spec.ts) — AG
- `app-graph.phone.state-laying-out at phone` (ui/e2e/mobile/app-graph.spec.ts) — AG
- `app-graph.phone.state-no-match at phone` (ui/e2e/mobile/app-graph.spec.ts) — AG
- `state-detail.phone.viewer-modal at phone` (ui/e2e/mobile/state-detail.spec.ts) — SD
- `state-detail.phone.viewer-steps-boxes at phone` (ui/e2e/mobile/state-detail.spec.ts) — SD
- `state-detail.phone.row-below-fold-opens-viewer at phone` (ui/e2e/mobile/state-detail.spec.ts) — SD
- `state-detail.phone.leaves-two-line at phone` (ui/e2e/mobile/state-detail.spec.ts) — SD
- `state-detail.phone.skip-to-items at phone` (ui/e2e/mobile/state-detail.spec.ts) — SD
- `state-detail.phone.state-no-screenshot at phone` (ui/e2e/mobile/state-detail.spec.ts) — SD
- `state-detail.tablet.targets-44 at tablet` (ui/e2e/mobile/state-detail.spec.ts) — SD
- `states-table.phone.one-dom at phone` (ui/e2e/mobile/states-table.spec.ts) — ST
- `states-table.phone.pager-touch at phone` (ui/e2e/mobile/states-table.spec.ts) — ST
- `states-table.phone.aria-labelled-values at phone` (ui/e2e/mobile/states-table.spec.ts) — ST
- `states-table.phone.state-partial at phone` (ui/e2e/mobile/states-table.spec.ts) — ST
- `states-table.phone.state-empty at phone` (ui/e2e/mobile/states-table.spec.ts) — ST
- `states-table.tablet.compare-column at tablet` (ui/e2e/mobile/states-table.spec.ts) — ST
- `flows-table.phone.one-dom at phone` (ui/e2e/mobile/flows-table.spec.ts) — FT
- `flows-table.phone.member-from-one-dom at phone` (ui/e2e/mobile/flows-table.spec.ts) — FT
- `flows-table.phone.member-tabs-shown at phone` (ui/e2e/mobile/flows-table.spec.ts) — FT
- `flows-table.phone.card-b-seconds at phone` (ui/e2e/mobile/flows-table.spec.ts) — FT
- `flows-table.phone.card-grouped at phone` (ui/e2e/mobile/flows-table.spec.ts) — FT
- `flows-table.phone.aria-labelled-values at phone` (ui/e2e/mobile/flows-table.spec.ts) — FT
- `flows-table.tablet.targets-44 at tablet` (ui/e2e/mobile/flows-table.spec.ts) — FT
- `viewport-compare.phone.show-param at phone` (ui/e2e/mobile/viewport-compare.spec.ts) — VC
- `viewport-compare.phone.show-one-dom at phone` (ui/e2e/mobile/viewport-compare.spec.ts) — VC
- `viewport-compare.phone.no-match-fits at phone` (ui/e2e/mobile/viewport-compare.spec.ts) — VC
- `viewport-compare.phone.state-no-leaves at phone` (ui/e2e/mobile/viewport-compare.spec.ts) — VC
- `viewport-compare.tablet.targets-44 at tablet` (ui/e2e/mobile/viewport-compare.spec.ts) — VC
- `flow-detail.phone.one-dom at phone` (ui/e2e/mobile/flow-detail.spec.ts) — FD
- `flow-detail.phone.crop-window at phone` (ui/e2e/mobile/flow-detail.spec.ts) — FD
- `flow-detail.phone.crop-static at phone` (ui/e2e/mobile/flow-detail.spec.ts) — FD
- `flow-detail.phone.thumb-links-state at phone` (ui/e2e/mobile/flow-detail.spec.ts) — FD
- `flow-detail.phone.thumb-placeholder at phone` (ui/e2e/mobile/flow-detail.spec.ts) — FD
- `flow-detail.phone.seam-band at phone` (ui/e2e/mobile/flow-detail.spec.ts) — FD
- `flow-detail.phone.aria-labelled-values at phone` (ui/e2e/mobile/flow-detail.spec.ts) — FD
- `flow-detail.phone.state-missing-shot at phone` (ui/e2e/mobile/flow-detail.spec.ts) — FD

`viewport-compare.phone.reflow-columns` and the five 1.11 statements (pressed-state, pressed-solid, toggled-not-colour, selected-state, hover-portunus) are named by no spec. reflow-columns, toggled-not-colour and selected-state were judged on probe images; the other three on the CSS (VQM-11).

## 3. Chrome budget at 390x844 (check 11; 0.40 = 337.6px in force, 0.45 = 379.8px proposed)

Measured on the probe (`getBoundingClientRect`, page top), the addendum's primary selectors and the C1 ones where a lane widened them. The h1 is 22px at line-height 1.2 (26.4px a line).

| View (loaded) | Addendum budget | Primary top, addendum selectors | Primary top, C1 selectors | Against 0.40 | First data card or row | Note |
|---|---|---|---|---|---|---|
| app-graph | 336 | 308 (.graph-columns) | 308 | holds, 29.6px spare | — | |
| state-detail | 367 | 523 (.state-detail) | 523 | **fails by 185px** (fails 0.45 by 143px) | — | VQM-07; C8 file re-recorded to intake |
| states-table | 304 | 464 (legend) | earlier: C1 adds [data-verdict], which sits between the section tabs (174) and the View options summary (407); not measured on its own | addendum selector fails by 126px; C1 selector: owned by C8 check 11 | 810 (designed 502), 34px spare | lane widened `primary` (recorded, pass-2 verdict) |
| flows-table (?view=all) | 284 | 534 (legend) | earlier: C1 adds [data-verdict], between the Ranked / Full table switch (216) and the View options summary (463); not measured on its own | addendum selector fails by 196px; C1 selector: owned by C8 check 11 | 828 (designed 497), 16px spare | lane widened `primary` (recorded) |
| viewport-compare | 301 | 288 (.compare-legend) | 288 | holds, 49.6px spare | Screen row about 665 (designed 634) | |
| flow-detail | 315 | 304 (.flow-tiles) | 304 | holds, 33.6px spare | 738 (designed 730) | two-line name (partial state): tiles 334, first card 866 > 844 |

Within 24px of the limit in force (313.6-337.6px): none of the four measured primaries (app-graph has 29.6px spare, flow-detail 33.6px, viewport-compare 49.6px; state-detail is over). The first-data assertions hold on the fixture but with little margin on the States table (34px) and Flows table (16px). Flow detail with the two-line name ("Open the quarterly revenue breakdown", the partial state) puts its first step card at 866px, past the first screen; the addendum computed 754px for that name. Not a finding against a named assertion (the assertion is on the loaded state), listed for intake.

## 4. Rows

### 4.1 Shell statements by view

Cells: `matches`, `matches*` (matches, see note), `spec` (covered by the phone spec, section 2), a finding ref, or `—` (does not apply).

**At phone (390)**

| Statement | AG | SD | ST | FT | VC | FD | Note |
|---|---|---|---|---|---|---|---|
| `shell.all.phone-layout-condition` | matches | matches | matches | matches | matches | matches |  |
| `shell.all.tablet-layout-condition` | matches | matches | matches | matches | matches | matches |  |
| `shell.all.target-size-condition` | matches | matches | matches | matches | matches | matches |  |
| `shell.all.layout-keys-on-width` | spec | spec | spec | spec | spec | spec |  |
| `shell.all.hover-only-with-hover` | VQM-11 | VQM-11 | VQM-11 | VQM-11 | VQM-11 | VQM-11 |  |
| `shell.all.no-motion` | spec | spec | spec | spec | spec | spec |  |
| `shell.all.breadcrumb-wraps` | matches | matches | matches | matches | matches | matches |  |
| `shell.all.tabs-44-gap-8` | matches | matches | matches | matches | matches | matches |  |
| `shell.all.tab-current-not-colour` | matches | matches | matches | matches | matches | matches |  |
| `shell.all.identity-line-in-bar` | matches | — | matches | matches | — | — |  |
| `shell.all.view-options-supports-guard` | spec | — | spec | spec | spec | spec |  |
| `shell.all.edge-hint-shown` | — | — | — | VQM-02 | — | VQM-03 |  |
| `shell.all.edge-hint-static` | — | — | — | — | — | — |  |
| `shell.all.pressed-state` | VQM-11 | VQM-11 | VQM-11 | VQM-11 | VQM-11 | VQM-11 |  |
| `shell.all.pressed-solid` | VQM-11 | VQM-11 | VQM-11 | VQM-11 | VQM-11 | VQM-11 |  |
| `shell.all.toggled-not-colour` | matches* | — | — | — | — | — | List / Map current has the check icon; Explore map pressed is solid madder, white text, check icon (probe) |
| `shell.all.selected-state` | matches* | — | — | — | — | — | selected row: verdigris-soft and 3px brass left border, details inline (probe) |
| `shell.all.hover-portunus` | VQM-11 | VQM-11 | VQM-11 | VQM-11 | VQM-11 | VQM-11 |  |
| `shell.all.touch-type` | matches | matches | matches | matches | matches | matches |  |
| `shell.phone.topbar-two-rows` | VQM-20 | VQM-20 | VQM-20 | VQM-20 | VQM-20 | VQM-20 |  |
| `shell.phone.topbar-narrow` | VQM-20 | VQM-20 | VQM-20 | VQM-20 | VQM-20 | VQM-20 |  |
| `shell.phone.progress-tab-short` | VQM-20 | VQM-20 | VQM-20 | VQM-20 | VQM-20 | VQM-20 |  |
| `shell.phone.running-badge-folded` | matches | matches | matches | matches | matches | matches |  |
| `shell.phone.primary-tabs-44` | matches | matches | matches | matches | matches | matches |  |
| `shell.phone.breadcrumb-first-and-parent` | VQM-21 | VQM-21 | VQM-21 | — | VQM-21 | — |  |
| `shell.phone.breadcrumb-folded-under-set-tabs` | — | — | — | VQM-21 | — | VQM-21 |  |
| `shell.phone.breadcrumb-links-44` | spec | spec | spec | spec | spec | spec |  |
| `shell.phone.breadcrumb-single` | matches | matches | matches | matches | matches | matches |  |
| `shell.phone.tabs-wrap` | matches | — | matches | VQM-02 | — | VQM-03 |  |
| `shell.phone.section-tabs-rows` | matches | — | matches | VQM-02 | — | VQM-03 |  |
| `shell.phone.member-tabs-grid` | — | — | matches | spec | — | spec |  |
| `shell.phone.view-options-closed` | matches | — | matches | matches | matches | matches |  |
| `shell.phone.view-options-summary` | matches | — | matches | VQM-10 | matches | matches |  |
| `shell.phone.legend-outside-visible` | — | — | matches | matches | matches | — |  |
| `shell.phone.view-options-no-request` | spec | — | spec | spec | spec | spec |  |
| `shell.phone.one-dom-cards` | — | — | spec | spec | — | spec |  |
| `shell.phone.card-values-labelled` | — | — | matches | matches | — | matches |  |
| `shell.phone.cards-no-overflow` | — | — | matches | matches | — | matches |  |
| `shell.phone.card-more-native` | — | — | matches | — | — | — |  |
| `shell.phone.sort-select` | — | — | matches | matches | — | — |  |
| `shell.phone.card-palettes-kept` | — | — | matches | matches | — | matches |  |
| `shell.phone.one-scroll-owner` | matches | matches | matches | matches | matches | matches |  |
| `shell.phone.viewer-own-scroll` | — | spec | — | — | — | — |  |
| `shell.phone.sideways-regions-labelled` | — | — | — | VQM-02 | — | VQM-03 |  |
| `shell.phone.notice-before-primary` | VQM-13 | — | spec | spec | spec | matches |  |
| `shell.phone.reflow-no-sideways` | VQM-01 | spec | VQM-04 | VQM-05 | VQM-06 | matches |  |
| `shell.phone.reflow-shell` | VQM-20 | VQM-20 | VQM-20 | VQM-20 | VQM-20 | VQM-20 |  |
| `shell.phone.reflow-grids` | — | — | matches | spec | — | spec |  |
| `shell.phone.h1-line-height` | matches* | matches* | matches* | matches* | matches* | matches* | 1.2 at 22px; State detail 1.25 at 1rem |

**At tablet (768)**

| Statement | AG | SD | ST | FT | VC | FD | Note |
|---|---|---|---|---|---|---|---|
| `shell.all.phone-layout-condition` | matches | matches | matches | matches | matches | matches |  |
| `shell.all.tablet-layout-condition` | matches | matches | matches | matches | matches | matches |  |
| `shell.all.target-size-condition` | matches | matches | matches | matches | matches | matches |  |
| `shell.all.layout-keys-on-width` | spec | spec | spec | spec | spec | spec |  |
| `shell.all.hover-only-with-hover` | VQM-11 | VQM-11 | VQM-11 | VQM-11 | VQM-11 | VQM-11 |  |
| `shell.all.no-motion` | spec | spec | spec | spec | spec | spec |  |
| `shell.all.breadcrumb-wraps` | matches | matches | matches | matches | matches | matches |  |
| `shell.all.tabs-44-gap-8` | matches | matches | matches | matches | matches | matches |  |
| `shell.all.tab-current-not-colour` | matches | matches | matches | matches | matches | matches |  |
| `shell.all.identity-line-in-bar` | matches | — | matches | matches | — | — |  |
| `shell.all.view-options-supports-guard` | spec | — | spec | spec | spec | spec |  |
| `shell.all.edge-hint-shown` | — | — | matches | matches | — | matches |  |
| `shell.all.edge-hint-static` | — | — | spec | spec | — | spec |  |
| `shell.all.pressed-state` | VQM-11 | VQM-11 | VQM-11 | VQM-11 | VQM-11 | VQM-11 |  |
| `shell.all.pressed-solid` | VQM-11 | VQM-11 | VQM-11 | VQM-11 | VQM-11 | VQM-11 |  |
| `shell.all.toggled-not-colour` | matches* | — | — | — | — | — | Explore map shows at 768 touch (0.png) |
| `shell.all.selected-state` | matches* | — | — | — | — | — | the same rule at every width; seen on the phone probe and the tablet list |
| `shell.all.hover-portunus` | VQM-11 | VQM-11 | VQM-11 | VQM-11 | VQM-11 | VQM-11 |  |
| `shell.all.touch-type` | matches | matches | matches | matches | matches | matches |  |
| `shell.tablet.targets-44-coarse` | matches* | matches* | matches* | matches* | matches* | matches* | judged on 0.png and the touch probe; the full.png shows a mouse layout (VQM-08) |
| `shell.tablet.view-options-inline` | VQM-14 | — | matches | matches | matches | matches |  |

AG app-graph, SD state-detail, ST states-table, FT flows-table, VC viewport-compare, FD flow-detail.

### 4.2 Each view's own statements

**app-graph**

| Statement | Size | Reads | Note |
|---|---|---|---|
| `app-graph.phone.pane-param` | phone | covered by the phone spec: `app-graph.phone.pane-param at phone` (ui/e2e/mobile/app-graph.spec.ts) |  |
| `app-graph.phone.list-default` | phone | matches | no pane: list shows, canvas pane not displayed |
| `app-graph.phone.pane-switch` | phone | matches | two halves, 44px, current: check icon and underline |
| `app-graph.phone.list-bounded-50` | phone | matches | no inner scroll; 14 rows, so no "Show more" (spec asserts the label) |
| `app-graph.phone.list-keyboard` | phone | covered by the phone spec: `app-graph.phone.list-keyboard at phone` (ui/e2e/mobile/app-graph.spec.ts) |  |
| `app-graph.phone.details-inline` | phone | matches | probe: tapped row gets aria-current look, details and a 44px Open state directly under it |
| `app-graph.phone.details-under-map` | phone | covered by the phone spec: `app-graph.phone.details-under-map at phone` (ui/e2e/mobile/app-graph.spec.ts) |  |
| `app-graph.phone.map-capped` | phone | matches | canvas about 505px of 844 (0.598) |
| `app-graph.phone.explore-gates-gestures` | phone | covered by the phone spec: `app-graph.phone.explore-gates-gestures at phone` (ui/e2e/mobile/app-graph.spec.ts) |  |
| `app-graph.phone.explore-pressed-state` | phone | matches | probe: pressed is solid, white text, check icon, label unchanged; the status line is behaviour (spec) |
| `app-graph.phone.explore-ends` | phone | covered by the phone spec: `app-graph.phone.explore-ends at phone` (ui/e2e/mobile/app-graph.spec.ts) |  |
| `app-graph.phone.map-buttons-44` | phone | matches | Explore map, Fit, +, - 44px |
| `app-graph.phone.layout-on-show` | phone | covered by the phone spec: `app-graph.phone.layout-on-show at phone` (ui/e2e/mobile/app-graph.spec.ts) |  |
| `app-graph.phone.state-loaded` | phone | finding VQM-01 (blocker) | closed it matches the drawing; opened, VQM-01 |
| `app-graph.phone.state-empty` | phone | finding VQM-12 (minor) |  |
| `app-graph.phone.state-error` | phone | matches | Retry and Back to Sets 44px, side by side |
| `app-graph.phone.state-partial` | phone | finding VQM-13 (minor) |  |
| `app-graph.phone.state-stale` | phone | matches | badge under the h1; summary "Colour by: off" |
| `app-graph.phone.state-not-measured` | phone | matches | summary "Colour by: not measured"; the note is in the body |
| `app-graph.phone.state-laying-out` | phone | covered by the phone spec: `app-graph.phone.state-laying-out at phone` (ui/e2e/mobile/app-graph.spec.ts) | transient |
| `app-graph.phone.state-no-match` | phone | covered by the phone spec: `app-graph.phone.state-no-match at phone` (ui/e2e/mobile/app-graph.spec.ts) | no capture |
| `app-graph.tablet.two-columns` | tablet | matches | list and canvas side by side; Selected state and legend full width |
| `app-graph.tablet.explore-coarse` | tablet | matches | Explore map present at 768 touch (0.png); gestures: spec |
| `app-graph.tablet.list-scroll-kept` | tablet | matches | list 634px with its own scroll (probe) |
| `app-graph.tablet.targets-44` | tablet | matches | tabs, Explore, Fit, +, - 44px on 0.png and probe (35px on full.png: VQM-08) |
| `app-graph.tablet.no-pane-switch` | tablet | matches |  |
| `app-graph.tablet.page-states` | tablet | matches | empty, error, partial, stale, not-measured keep their patterns in two columns |

**state-detail**

| Statement | Size | Reads | Note |
|---|---|---|---|
| `state-detail.phone.one-scroll-owner` | phone | matches | no inner vertical scroll (probe) |
| `state-detail.phone.no-sideways` | phone | matches | page 390 wide (was 956) |
| `state-detail.phone.h1-compact` | phone | matches | title first, mixed case, 4 lines; route mono, 3 lines; 132px |
| `state-detail.phone.preview-fold-crop` | phone | matches |  |
| `state-detail.phone.fold-line-shown` | phone | matches | dashed bottom edge with "fold · 900 px (viewport height)" |
| `state-detail.phone.boxes-stay-buttons` | phone | matches | see VQM-18 for how dense they get on stale and not-measured |
| `state-detail.phone.open-full-screen` | phone | matches | 44px, opens the viewer (probe) |
| `state-detail.phone.viewer-modal` | phone | covered by the phone spec: `state-detail.phone.viewer-modal at phone` (ui/e2e/mobile/state-detail.spec.ts) | 44px Close seen in probe |
| `state-detail.phone.viewer-steps-boxes` | phone | covered by the phone spec: `state-detail.phone.viewer-steps-boxes at phone` (ui/e2e/mobile/state-detail.spec.ts) | still: VQM-23 (nit) |
| `state-detail.phone.zoom-in-viewer` | phone | matches | page toolbar: layers and legends only; viewer: Fit width, 100 %, Jump to fold |
| `state-detail.phone.row-below-fold-opens-viewer` | phone | covered by the phone spec: `state-detail.phone.row-below-fold-opens-viewer at phone` (ui/e2e/mobile/state-detail.spec.ts) |  |
| `state-detail.phone.items-two-line` | phone | finding VQM-17 (minor) | spec passes; the lane records the link target on line 3 |
| `state-detail.phone.leaves-two-line` | phone | covered by the phone spec: `state-detail.phone.leaves-two-line at phone` (ui/e2e/mobile/state-detail.spec.ts) | the metric tree is closed in every capture |
| `state-detail.phone.skip-to-items` | phone | covered by the phone spec: `state-detail.phone.skip-to-items at phone` (ui/e2e/mobile/state-detail.spec.ts) | visually hidden link |
| `state-detail.phone.state-loaded` | phone | finding VQM-07 (major) | layout as drawn plus the pass-2 verdict panel |
| `state-detail.phone.state-not-measured` | phone | matches |  |
| `state-detail.phone.state-stale` | phone | matches | page 390 wide |
| `state-detail.phone.state-error` | phone | matches |  |
| `state-detail.phone.state-no-screenshot` | phone | covered by the phone spec: `state-detail.phone.state-no-screenshot at phone` (ui/e2e/mobile/state-detail.spec.ts) | no capture |
| `state-detail.phone.state-partial` | phone | matches | coverage badge in the status row |
| `state-detail.tablet.single-column` | tablet | matches | screenshot region keeps its scroll (817 of 1082px) |
| `state-detail.tablet.viewer-available` | tablet | matches | Fit width, 100 %, Jump to fold, Open full screen in the toolbar |
| `state-detail.tablet.no-sideways` | tablet | matches | page 768 wide (was 955) |
| `state-detail.tablet.targets-44` | tablet | covered by the phone spec: `state-detail.tablet.targets-44 at tablet` (ui/e2e/mobile/state-detail.spec.ts) | switcher links are text links with 44px rows |
| `state-detail.tablet.fold-line` | tablet | matches |  |
| `state-detail.tablet.page-states` | tablet | matches |  |

**states-table**

| Statement | Size | Reads | Note |
|---|---|---|---|
| `states-table.phone.one-dom` | phone | covered by the phone spec: `states-table.phone.one-dom at phone` (ui/e2e/mobile/states-table.spec.ts) |  |
| `states-table.phone.card-order` | phone | matches | route link, title, coverage, prominent value, "8 more values", Compare viewports |
| `states-table.phone.prominent-value` | phone | matches | Controls (first raw leaf of the chosen columns) |
| `states-table.phone.more-values` | phone | matches | opened: Clusters, MinSteps, OutDegree, four family scores, Complexity, each labelled |
| `states-table.phone.sort-select` | phone | matches | "Sort by" select 44px with 16px text and a 44px Sort button |
| `states-table.phone.compare-on-card` | phone | matches |  |
| `states-table.phone.card-not-measured` | phone | matches | probe ?view=all: route, title, coverage, "Not measured yet", Compare viewports |
| `states-table.phone.card-grouped` | phone | matches | probe: "/reports · 2 states" bands |
| `states-table.phone.no-sticky` | phone | matches |  |
| `states-table.phone.values-keep-encoding` | phone | matches | chips keep Q palette; "not yet calibrated" dotted |
| `states-table.phone.pager-touch` | phone | covered by the phone spec: `states-table.phone.pager-touch at phone` (ui/e2e/mobile/states-table.spec.ts) | listed skip in the spec; asserted in e2e/states-table.spec.ts |
| `states-table.phone.aria-labelled-values` | phone | covered by the phone spec: `states-table.phone.aria-labelled-values at phone` (ui/e2e/mobile/states-table.spec.ts) |  |
| `states-table.phone.first-data-on-first-screen` | phone | matches | first card at 810px (designed 502); 34px spare |
| `states-table.phone.state-loaded` | phone | matches |  |
| `states-table.phone.state-not-measured` | phone | matches | judged on ?view=all (the capture shows the verdict view) |
| `states-table.phone.state-partial` | phone | covered by the phone spec: `states-table.phone.state-partial at phone` (ui/e2e/mobile/states-table.spec.ts) | the capture shows the verdict view, where the partial line is in the verdict |
| `states-table.phone.state-stale` | phone | matches | badge and Re-measure under the h1 |
| `states-table.phone.state-empty` | phone | covered by the phone spec: `states-table.phone.state-empty at phone` (ui/e2e/mobile/states-table.spec.ts) | capture: verdict view; sentence first, then View options |
| `states-table.phone.state-error` | phone | matches |  |
| `states-table.tablet.table-kept` | tablet | matches | sideways region with the right edge band |
| `states-table.tablet.rows-44` | tablet | matches | rows 59-64px |
| `states-table.tablet.sticky-third` | tablet | matches | sticky route cell 160px, 21% |
| `states-table.tablet.route-width` | tablet | matches | 160px |
| `states-table.tablet.no-cards` | tablet | matches |  |
| `states-table.tablet.compare-column` | tablet | covered by the phone spec: `states-table.tablet.compare-column at tablet` (ui/e2e/mobile/states-table.spec.ts) | past the region edge in the stills |
| `states-table.tablet.page-states` | tablet | matches |  |

**flows-table**

| Statement | Size | Reads | Note |
|---|---|---|---|
| `flows-table.phone.one-dom` | phone | covered by the phone spec: `flows-table.phone.one-dom at phone` (ui/e2e/mobile/flows-table.spec.ts) |  |
| `flows-table.phone.one-member` | phone | matches | cards show the desktop member only |
| `flows-table.phone.default-member` | phone | matches | desktop |
| `flows-table.phone.member-from-one-dom` | phone | covered by the phone spec: `flows-table.phone.member-from-one-dom at phone` (ui/e2e/mobile/flows-table.spec.ts) |  |
| `flows-table.phone.member-tabs-shown` | phone | covered by the phone spec: `flows-table.phone.member-tabs-shown at phone` (ui/e2e/mobile/flows-table.spec.ts) | inside the closed View options |
| `flows-table.phone.card-order` | phone | matches | name link + {config}, id, "Status · desktop" badge, values, scores |
| `flows-table.phone.kind-tag` | phone | matches |  |
| `flows-table.phone.card-not-found` | phone | matches | "✕ not found", reason, no value rows |
| `flows-table.phone.card-scores` | phone | finding VQM-15 (minor) |  |
| `flows-table.phone.card-b-seconds` | phone | covered by the phone spec: `flows-table.phone.card-b-seconds at phone` (ui/e2e/mobile/flows-table.spec.ts) | B seconds not chosen in the default preset |
| `flows-table.phone.all-values` | phone | matches | no "n more values" |
| `flows-table.phone.sort-select` | phone | matches |  |
| `flows-table.phone.card-grouped` | phone | covered by the phone spec: `flows-table.phone.card-grouped at phone` (ui/e2e/mobile/flows-table.spec.ts) |  |
| `flows-table.phone.aria-labelled-values` | phone | covered by the phone spec: `flows-table.phone.aria-labelled-values at phone` (ui/e2e/mobile/flows-table.spec.ts) |  |
| `flows-table.phone.first-data-on-first-screen` | phone | matches | first card at 828px on ?view=all (designed 497); 16px spare |
| `flows-table.phone.state-loaded` | phone | matches | capture: the ranked view; cards judged on ?view=all |
| `flows-table.phone.state-not-measured` | phone | matches | notice under the verdict, before the rows |
| `flows-table.phone.state-stale` | phone | matches | badge under the h1 |
| `flows-table.phone.state-empty` | phone | matches |  |
| `flows-table.all.note-075` | phone | matches | no text under 12px |
| `flows-table.tablet.table-kept` | tablet | matches | every member side by side, edge band |
| `flows-table.tablet.sticky-third` | tablet | matches | name column 192px, 25% |
| `flows-table.tablet.targets-44` | tablet | covered by the phone spec: `flows-table.tablet.targets-44 at tablet` (ui/e2e/mobile/flows-table.spec.ts) |  |
| `flows-table.tablet.no-cards` | tablet | matches |  |
| `flows-table.tablet.page-states` | tablet | matches |  |
| `flows-table.all.note-075` | tablet | matches |  |

**viewport-compare**

| Statement | Size | Reads | Note |
|---|---|---|---|
| `viewport-compare.phone.three-members` | phone | matches | desktop, half-window, tablet; no sideways region |
| `viewport-compare.phone.show-param` | phone | covered by the phone spec: `viewport-compare.phone.show-param at phone` (ui/e2e/mobile/viewport-compare.spec.ts) |  |
| `viewport-compare.phone.show-default` | phone | matches | first three, origin (desktop) among them |
| `viewport-compare.phone.show-one-dom` | phone | covered by the phone spec: `viewport-compare.phone.show-one-dom at phone` (ui/e2e/mobile/viewport-compare.spec.ts) |  |
| `viewport-compare.phone.member-chooser` | phone | matches | "Showing 3 of 5 · Change members", 44px (no marker: VQM-25) |
| `viewport-compare.phone.leaf-row` | phone | matches |  |
| `viewport-compare.phone.short-headers` | phone | matches | DESKTOP / FROM HERE; size in the Screen caption |
| `viewport-compare.phone.no-sticky-column` | phone | matches |  |
| `viewport-compare.phone.thumb-row` | phone | matches |  |
| `viewport-compare.phone.chooser-fits` | phone | matches | "Pick 1 of 2 ▾" full column width, 44px |
| `viewport-compare.phone.no-match-fits` | phone | covered by the phone spec: `viewport-compare.phone.no-match-fits at phone` (ui/e2e/mobile/viewport-compare.spec.ts) | no no-match column in the stills |
| `viewport-compare.phone.h1-route-line` | phone | matches | "SAME ROUTE" then /reports in mono |
| `viewport-compare.phone.first-data-on-first-screen` | phone | matches | Screen row at about 665px (designed 634) |
| `viewport-compare.phone.reflow-columns` | phone | matches | probe at 320: three columns, "Pick 1 / of 2" wraps (no spec names this assertion) |
| `viewport-compare.phone.state-loaded` | phone | matches |  |
| `viewport-compare.phone.state-not-measured` | phone | matches | "NOT MEASURED" on the header's second line |
| `viewport-compare.phone.state-stale` | phone | matches | badge on the header's second line; page 390 wide |
| `viewport-compare.phone.state-several` | phone | matches |  |
| `viewport-compare.phone.state-no-leaves` | phone | covered by the phone spec: `viewport-compare.phone.state-no-leaves at phone` (ui/e2e/mobile/viewport-compare.spec.ts) | no capture |
| `viewport-compare.all.legend-in-bar` | phone | matches | after View options, outside it |
| `viewport-compare.tablet.three-visible` | tablet | matches | leaf 9rem plus three columns, no sideways region |
| `viewport-compare.tablet.show-chooser` | tablet | matches |  |
| `viewport-compare.tablet.thumbs-11rem` | tablet | matches |  |
| `viewport-compare.tablet.no-sticky` | tablet | matches |  |
| `viewport-compare.tablet.targets-44` | tablet | covered by the phone spec: `viewport-compare.tablet.targets-44 at tablet` (ui/e2e/mobile/viewport-compare.spec.ts) |  |
| `viewport-compare.tablet.page-states` | tablet | matches |  |
| `viewport-compare.all.legend-in-bar` | tablet | matches | legend at the end of the bar |

**flow-detail**

| Statement | Size | Reads | Note |
|---|---|---|---|
| `flow-detail.phone.one-dom` | phone | covered by the phone spec: `flow-detail.phone.one-dom at phone` (ui/e2e/mobile/flow-detail.spec.ts) |  |
| `flow-detail.phone.step-card-order` | phone | matches | "STEP 1 ACTION click link "Reports"" |
| `flow-detail.phone.crop-16-9` | phone | matches | 335 x 188px |
| `flow-detail.phone.crop-window` | phone | covered by the phone spec: `flow-detail.phone.crop-window at phone` (ui/e2e/mobile/flow-detail.spec.ts) | the seed's boxes are wide, so the window is near full width |
| `flow-detail.phone.crop-static` | phone | covered by the phone spec: `flow-detail.phone.crop-static at phone` (ui/e2e/mobile/flow-detail.spec.ts) |  |
| `flow-detail.phone.thumb-links-state` | phone | covered by the phone spec: `flow-detail.phone.thumb-links-state at phone` (ui/e2e/mobile/flow-detail.spec.ts) |  |
| `flow-detail.phone.thumb-placeholder` | phone | covered by the phone spec: `flow-detail.phone.thumb-placeholder at phone` (ui/e2e/mobile/flow-detail.spec.ts) | no capture |
| `flow-detail.phone.operators-below` | phone | matches | A then B operators and subtotals |
| `flow-detail.phone.seam-band` | phone | covered by the phone spec: `flow-detail.phone.seam-band at phone` (ui/e2e/mobile/flow-detail.spec.ts) | no joined flow in the captures |
| `flow-detail.phone.blocked-step` | phone | matches | "Blocked: never pressed (form-submit)", risky hatch |
| `flow-detail.phone.member-tabs` | phone | matches | summary: worstcase · signed-out · desktop 1440×900 · resolved |
| `flow-detail.phone.tiles` | phone | matches | two columns, 305px |
| `flow-detail.phone.aria-labelled-values` | phone | covered by the phone spec: `flow-detail.phone.aria-labelled-values at phone` (ui/e2e/mobile/flow-detail.spec.ts) |  |
| `flow-detail.phone.first-data-on-first-screen` | phone | matches | first step card at 738px (designed 730) |
| `flow-detail.phone.state-loaded` | phone | matches |  |
| `flow-detail.phone.state-not-found` | phone | matches | panel after View options, no tiles, no steps |
| `flow-detail.phone.state-partial` | phone | matches | notice above the tiles |
| `flow-detail.phone.state-stale` | phone | matches | badge in the status line |
| `flow-detail.phone.state-missing-shot` | phone | covered by the phone spec: `flow-detail.phone.state-missing-shot at phone` (ui/e2e/mobile/flow-detail.spec.ts) | no capture |
| `flow-detail.all.flows-tab-keeps-curves` | phone | finding VQM-16 (minor) |  |
| `flow-detail.all.note-and-notice-order` | phone | matches |  |
| `flow-detail.tablet.table-narrow-thumbs` | tablet | matches | 160px 16:9 thumbnails |
| `flow-detail.tablet.edge-hint` | tablet | matches |  |
| `flow-detail.tablet.member-tabs-inline` | tablet | matches | 44px |
| `flow-detail.tablet.page-states` | tablet | matches |  |
| `flow-detail.all.no-thumb-scroll` | phone | matches |  |
| `flow-detail.all.no-thumb-scroll` | tablet | matches |  |
| `flow-detail.all.flows-tab-keeps-curves` | tablet | finding VQM-16 (minor) |  |
| `flow-detail.all.note-and-notice-order` | tablet | matches |  |

## 5. Findings

### 5.1 Each finding: evidence, lane record and fix

`ref` (VQM-nn) is this report's label, not an id. Probe paths are under `/pantheon/scratch/ariadne/lanes/uqf3/`.

**VQM-01** (blocker) app-graph · loaded · phone · View options body, opened

- What: Opening View options at 390 lays Colour by, Scope, Curves, Filters, Route prefix, Band, Neighbourhood and Nodes out in unwrapped rows: the page becomes 1267px wide (scrollWidth 1267 against 390), the Scope radios sit at x 686-895 and the Curves select runs to x 1250, so the main options are off screen and the summary line itself is cut. Same at 320. Closed, the page is 390 wide.
- Image: `app-graph/loaded/phone/light/full.png` (dee51f4f3c46cad420b3bd8871e53a501e0d4d61effca904f24b0cfed77dd14b)
- Probe: `probe/app-graph-phone-viewoptions-open.png` (ce104a89b38ce58e49b9c1b3add0b2a22573fc4458071e9a7cb25e4ad63fc5a6)
- Probe: `probe/app-graph-w390-vo-open-full.png` (51931fcdeeb4e598364ba8bb21993e0f053a6807b1ef4c9fdcb6a33e00b0677c)
- Recorded by a lane: no
- Fix (mobile-app-graph): Let the phone View options body wrap: in graph.css at (max-width: 720px) give the flattened Explore field rows flex-wrap: wrap (or a one-column grid) with min-width: 0 on .graph-field and max-width: 100% on its select and input.

**VQM-02** (major) flows-table · loaded · phone · set tabs

- What: The six set tabs (Members, Features, Flows, Suggestions, Quality, Priorities) are one row that scrolls sideways (ul 366 of 488px); "Quality" shows as "Qu" at the right edge and Priorities is off screen. The region has no label, no tabindex and no edge hint.
- Image: `flows-table/loaded/phone/light/full.png` (71da7d6f340e10799c626cb0c0dd0b8d248870ad70ae485a2a120a61422bd8e7)
- Recorded by a lane: reported as a shell request by mobile-flow-detail; not fixed
- Fix (mobile-foundation, SetTabs, shell): At (max-width: 720px) let the set-tab list wrap (flex-wrap: wrap, row-gap 8px) instead of overflow-x: auto, so the tabs take two 44px rows as 1.6 says.

**VQM-03** (major) flow-detail · loaded · phone · set tabs

- What: Same as VQM-02 on Flow detail: the set tabs are one sideways-scrolling row cut at "Qu", unlabelled, with no edge hint.
- Image: `flow-detail/loaded/phone/light/full.png` (e90357c730ca00a97997e8d7f48f908a1eaff8922b6a267f104de501485e2cf6)
- Recorded by a lane: reported as a shell request by mobile-flow-detail; not fixed
- Fix (mobile-foundation, SetTabs, shell): Same fix as VQM-02 (one shared SetTabs rule).

**VQM-04** (major) states-table · loaded · phone · View options body, opened, at 320 (reflow)

- What: At 320 wide, opening View options makes the page 374px wide: the member-tab grid cells (half-window 720x900, mobile 390x844), the Curves select and the Columns button reach x 374. Closed, the page is 320 wide; at 390 it is 390 wide open or closed.
- Image: `states-table/loaded/phone/light/full.png` (bf3640cc19d1a1b3d3d47e420dabdfb547788231069bd9c03a1333154bb1f817)
- Probe: `probe/states-table-w320-vo-open-full.png` (42a8b2b43b7e59295cb9e6c0b26c5ebf2fa8bb05c9330b26c4ee29eee72c4c69)
- Recorded by a lane: no
- Fix (mobile-foundation, shared .view-options-body): In globals.css .view-options-body at (max-width: 720px): grid-template-columns: repeat(2, minmax(0, 1fr)) for member tabs and max-width: 100%; min-width: 0 on the Curves select, its label and the Columns button.

**VQM-05** (major) flows-table · loaded · phone · View options body, opened, at 320 (reflow)

- What: Flows table (?view=all) at 320: opening View options makes the page 374px wide (member tabs, Curves select, Columns button, identity line).
- Image: `flows-table/loaded/phone/light/full.png` (71da7d6f340e10799c626cb0c0dd0b8d248870ad70ae485a2a120a61422bd8e7)
- Probe: `probe/flows-table-all-w320-vo-open-full.png` (6847ce1a1527d5c931a411812670decf8f7702a057734b6fe1bbd33f18ace5c7)
- Recorded by a lane: no
- Fix (mobile-foundation, shared .view-options-body): Same shared fix as VQM-04.

**VQM-06** (major) viewport-compare · loaded · phone · View options body, opened, at 320 (reflow)

- What: Viewport compare at 320: opening View options makes the page 374px wide (Curves select and Columns button).
- Image: `viewport-compare/loaded/phone/light/full.png` (e9dc83b91d1fe35745c863839e6851c2897f7a0d8586a03a6d8d794b48bfb8ed)
- Probe: `probe/viewport-compare-w320-vo-open-full.png` (c9b18916df32cbddde1ff5bd53665f64bea9ba9d2f08fd19061262038cbb7212)
- Recorded by a lane: no
- Fix (mobile-foundation, shared .view-options-body): Same shared fix as VQM-04.

**VQM-07** (major) state-detail · loaded · phone · page top: verdict panel above the toolbar

- What: The primary content (.state-detail) starts at 523px, 62% of the 844px screen: over the 0.40 limit in force (337.6px) and over the proposed 0.45 (379.8px). The addendum budgeted 367px; the pass-2 verdict panel ("22 controls, 6 above the fold ...", with Copy link) adds about 150px above the toolbar.
- Image: `state-detail/loaded/phone/light/full.png` (2402ee3e02335c16d1c758af1ba5dbce0f2ff1584dd82d54109c2045d0b39455)
- Recorded by a lane: yes: geometry/state-detail.check-11.json re-recorded to intake by mobile-state-detail
- Fix (intake, owner ruling), then mobile-state-detail): Owner ruling, then one change: count the verdict ([data-verdict]) as primary for state-detail as the States and Flows tables already do, or move the verdict below the preview on the phone.

**VQM-08** (major) app-graph · loaded · tablet · whole image (capture tooling)

- What: The tablet full.png images do not show the coarse-pointer rules. On app-graph/loaded/tablet the 0.png (viewport) shows Explore map and 44px Fit, +, -; the full.png of the same run shows no Explore map, 35px buttons, no nav icons and the "Go to" button cut at the right edge. A Playwright fullPage screenshot in an isMobile + hasTouch context reproduces it, so the full-page capture drops touch emulation. Every tablet full.png (and any phone rule keyed on pointer: coarse only) shows a mouse layout.
- Image: `app-graph/loaded/tablet/light/full.png` (80c8264faf375ea606b0d699d08d6ba66461dae8ca1c67e41f734785a1eea51c)
- Probe: `probe/app-graph-map-tablet-full.png` (d85f427552e7098fdd1d94f7913b94954feaa8e9fe4edde3d75688cce7ed7a83)
- Recorded by a lane: no
- Fix (capture-route-views, tooling; affects the final grade): Take full-page images at touch sizes by stitching viewport-sized shots while scrolling (as this report's tablet-screens do), or re-apply touch emulation before the full-page shot; re-capture the tablet images before the final grade.

**VQM-09** (minor) app-graph · loaded · tablet · top bar, right end

- What: At 768 touch the "Go to..." button label wraps to two lines on every view. With the longest Jobs badge ("1 not responding, 1 running, 1 queued", clock dependent) the nav icons collapse to zero width and the button touches the screen edge with no gutter.
- Image: `app-graph/loaded/tablet/light/0.png` (ff84588a40371ee3d0b053b2cf094c2f2d4a5f783a344e2d8225643cb40a28ab)
- Recorded by a lane: no
- Fix (mobile-foundation, shell): At 721-1100px give the Jobs badge a short form (count only, full text in its accessible name) or let the "Go to" label drop to an icon with the name kept, so the row keeps its 16px gutter.

**VQM-10** (minor) flows-table · loaded · phone · View options summary (?view=all)

- What: The closed View options summary is 58px, three lines ("worstcase · signed-out · desktop 1440×900 · none (uncalibrated) · Flows"); the statement says two lines, 44px, on every view. The States table with Group by route on is 58px too ("... · Overview · grouped by route").
- Image: `flows-table/loaded/phone/light/full.png` (71da7d6f340e10799c626cb0c0dd0b8d248870ad70ae485a2a120a61422bd8e7)
- Probe: `probe/flows-table-all-phone-full.png` (b1255781c5327e4b94ffb35ebd1e1458f96142735479b3f9d267867962c2b1f5)
- Probe: `probe/states-grouped-phone-full.png` (0b8b0c6281b699b4ad02e0384479454502589eb70ac0b2557d38298b90d7dd66)
- Recorded by a lane: no
- Fix (mobile-flows-table): Shorten the summary run on the phone (drop "(uncalibrated)" or the preset name when it is the default), or amend the addendum to allow three lines.

**VQM-11** (minor) states-table · loaded · phone · every bordered control and row (CSS rules)

- What: 1.11 is not built yet: hover rules sit outside @media (hover: hover) (globals.css .primary-nav a:hover :410, .tab:hover :600, .btn-quiet:hover :948, .row:hover :1131 and others); there is no :active (pressed) rule in globals.css; hover changes text colour, not the --verdigris-soft background or --verdigris border. The same rules apply to the other five views. Read from the CSS: a still image cannot show these states and no phone spec asserts them.
- Image: `states-table/loaded/phone/light/full.png` (bf3640cc19d1a1b3d3d47e420dabdfb547788231069bd9c03a1333154bb1f817)
- Recorded by a lane: no (open work of polish-non-motion)
- Fix (polish-non-motion, in flight in wave 4): polish-non-motion: wrap hover rules in @media (hover: hover), add the :active look of 1.11 (--verdigris-soft background, --ink border; solid for .btn-solid), switch hover to the Portunus background/border.

**VQM-12** (minor) app-graph · empty · phone · under the snapshot tabs

- What: "This snapshot has no states." shows twice, in a panel and again in the verdict panel, with the identity line between them.
- Image: `app-graph/empty/phone/light/full.png` (18ccc57ad431942e347889d5b26dd352d302070954d2b0aff4eacd0a99567c80)
- Recorded by a lane: no
- Fix (mobile-app-graph): Render one of the two on the empty state (keep the verdict panel, drop the plain panel) and put the identity line after it.

**VQM-13** (minor) app-graph · partial · phone · List pane top

- What: The partial line ("Partial crawl. 4 complete · 2 partial · 2 unexplored ...") is a fact inside the verdict at the top of the List pane, under View options and the List / Map switch, not a notice under the snapshot tabs before View options.
- Image: `app-graph/partial/phone/light/full.png` (32172a6c81b57001c7d61fd226d4b4e442cb4e26c8522a5f7109fa4d4f571ad9)
- Recorded by a lane: yes: mobile-app-graph addendum_statements_not_met_as_written
- Fix (intake, addendum amendment): Owner choice: amend 3.1 to the verdict placement, or render .notice[data-page-state="partial"] under the snapshot tabs.

**VQM-14** (minor) app-graph · loaded · tablet · context bar (View options inline)

- What: At 768 the bar shows the identity line, the Hub / Reached most chips, Show inferred edges and a closed "Explore" fold; Colour by, Scope, Curves, Filters and Neighbourhood are behind that fold, not inline as 3.2 draws.
- Image: `app-graph/loaded/tablet/light/0.png` (ff84588a40371ee3d0b053b2cf094c2f2d4a5f783a344e2d8225643cb40a28ab)
- Recorded by a lane: in part: mobile-app-graph notes hotspot chips and the Explore fold in the body
- Fix (mobile-app-graph): Open the Explore fold by default at 721-1100px, or amend 3.2 to the fold.

**VQM-15** (minor) flows-table · loaded · phone · flow card, value rows

- What: Scores are two labelled rows ("Scores · path cost", "Scores · complexity") rather than one "Scores" row holding Path cost and Complexity; every value is one per row, so a card is about 390px tall.
- Image: `flows-table/loaded/phone/light/full.png` (71da7d6f340e10799c626cb0c0dd0b8d248870ad70ae485a2a120a61422bd8e7)
- Probe: `probe/flows-table-all-phone-full.png` (b1255781c5327e4b94ffb35ebd1e1458f96142735479b3f9d267867962c2b1f5)
- Recorded by a lane: in part: "two or three values per row" not met is recorded by mobile-flows-table
- Fix (mobile-flows-table): Put Path cost and Complexity under one "Scores" label (one cell, two pills), or amend 6.1.

**VQM-16** (minor) flow-detail · loaded · phone · set tabs, Flows tab href

- What: With ?curves=scoring-curves@0-overview the Flows set tab links to plain /sets/<id>/flows; only the back link carries curves. Not built (also at 768).
- Image: `flow-detail/loaded/phone/light/full.png` (e90357c730ca00a97997e8d7f48f908a1eaff8922b6a267f104de501485e2cf6)
- Recorded by a lane: yes: spec test.skip, shell request in mobile-flow-detail
- Fix (mobile-foundation, SetTabs): Pass the page query to SetTabs and append curves to the Flows tab when it is not the default.

**VQM-17** (minor) state-detail · loaded · phone · items list rows

- What: An item's link target is on a third line under the item, not beside it on line 2 (recorded by the lane; the capture's default layer shows one risky button, so the row seen is two lines).
- Image: `state-detail/loaded/phone/light/full.png` (2402ee3e02335c16d1c758af1ba5dbce0f2ff1584dd82d54109c2045d0b39455)
- Recorded by a lane: yes: mobile-state-detail not_met
- Fix (mobile-state-detail): Put the link target after the item on line 2 (wrapping anywhere), or amend 4.1 to three lines.

**VQM-18** (minor) state-detail · stale · phone · inline preview

- What: With the Controls layer on (stale, not-measured) the 16 overlay boxes and their C1-C16 labels cover the fit-width preview; the labels are larger than the page elements they mark, so the preview reads as a grid of labels.
- Image: `state-detail/stale/phone/light/full.png` (61707585061748a420b8b5d88c3f06191e1c774b2054b66f56209e992e82d3a4)
- Recorded by a lane: yes: sweep/state-detail.check-7.json to intake
- Fix (intake): On the phone preview draw boxes without labels (the items list names them), or show only the risky layer by default as the loaded state does.

**VQM-19** (minor) app-graph · loaded · phone · Map pane canvas

- What: In the Map pane (and the 768 canvas) the fitted graph takes about a third of the canvas width and its node labels are not readable; most of the 505px canvas is empty.
- Image: `app-graph/loaded/phone/light/full.png` (dee51f4f3c46cad420b3bd8871e53a501e0d4d61effca904f24b0cfed77dd14b)
- Probe: `probe/app-graph-map-phone-0.png` (fc72c784a9c1e4bd99582579432e7ccac55f55ae6424b58f2e626383379a4c6a)
- Recorded by a lane: no
- Fix (mobile-app-graph): Fit with less padding on the phone canvas and show labels at the fitted zoom (or a minimum zoom so labels reach 12px).

**VQM-20** (nit) app-graph · loaded · phone · top bar

- What: 1.4 describes the older top bar (brand plus Crawl sets / Progress · n, loopback tag on row 2, three rows below 360px). The build has the pass-3 header: one 48px row, Inbox · Sets · Jobs with counts and a 44px search button; the loopback tag sits in the footer. It meets the intent (one row, under 84px, no running badge, fits at 320) but not the words.
- Image: `app-graph/loaded/phone/light/full.png` (dee51f4f3c46cad420b3bd8871e53a501e0d4d61effca904f24b0cfed77dd14b)
- Recorded by a lane: superseded by the pass-3 shell (before this wave)
- Fix (intake, addendum amendment): Amend 1.4 to the pass-3 header (one row, at most 56px, loopback tag in the footer).

**VQM-21** (nit) flows-table · loaded · phone · back link above the h1

- What: Every view shows pass 3's single back link ("‹ worstcase · signed-out", "‹ Flows", "‹ desktop 1440×900 · States") instead of the breadcrumb of 1.5; on the Flows table and Flow detail it is visible, not folded under the set tabs, and costs about 50px.
- Image: `flows-table/loaded/phone/light/full.png` (71da7d6f340e10799c626cb0c0dd0b8d248870ad70ae485a2a120a61422bd8e7)
- Recorded by a lane: yes: mobile-app-graph and mobile-flow-detail ("the breadcrumb is pass 3's Back link")
- Fix (intake, addendum amendment): Amend 1.5 to the back link; budgets in 2.3 then count it as a fixed 44px row.

**VQM-22** (nit) states-table · loaded · tablet · page h1

- What: The h1 is 1.375rem (22px) with line-height 1.2 at every width (the display token); 1.15 says 1.25rem and keeps 1.5 at 721px and wider.
- Image: `states-table/loaded/tablet/light/0.png` (009f2c46fc3cdac20a3031786dfc7d6be22935d3c074b7368ed949800668820f)
- Recorded by a lane: no
- Fix (intake, addendum amendment): Amend 1.15 to the token (1.2 at every width, 22px).

**VQM-23** (nit) state-detail · loaded · phone · viewer step row

- What: Before a box is chosen the viewer's counter reads "1 boxes" (plural, and not the "Cn of m" form).
- Image: `state-detail/loaded/phone/light/full.png` (2402ee3e02335c16d1c758af1ba5dbce0f2ff1584dd82d54109c2045d0b39455)
- Probe: `probe/state-detail-phone-viewer.png` (e169e634996b1a4073770f305927c2d1617b6015451c4445a06c804b219034da)
- Recorded by a lane: no
- Fix (mobile-state-detail): Read "1 box" / "n boxes" before a choice, "Cn of m" after.

**VQM-24** (nit) states-table · loaded · phone · table caption above the cards

- What: The caption ("14 states · desktop 1440×900 · Above the fold"; on Flows and Flow detail the same) sits on the card list's border with no inner padding; its text touches the left border.
- Image: `states-table/loaded/phone/light/full.png` (bf3640cc19d1a1b3d3d47e420dabdfb547788231069bd9c03a1333154bb1f817)
- Probe: `probe/flows-table-all-phone-full.png` (b1255781c5327e4b94ffb35ebd1e1458f96142735479b3f9d267867962c2b1f5)
- Recorded by a lane: no
- Fix (mobile-foundation, .card-table caption): Give .card-table caption the card padding (0.6rem 0.8rem) on the phone.

**VQM-25** (nit) viewport-compare · loaded · phone · Screen row captions; member chooser summary

- What: Screen captions end in a dangling separator ("1440×900 ·" then "full page" on the next line; at 768 "a0000000 ·" with the size moved out). The "Showing 3 of 5 · Change members" summary has no ▸/▾ marker, unlike View options.
- Image: `viewport-compare/loaded/phone/light/full.png` (e9dc83b91d1fe35745c863839e6851c2897f7a0d8586a03a6d8d794b48bfb8ed)
- Recorded by a lane: no
- Fix (mobile-viewport-compare): Join the caption parts with separators only between present parts; add the static marker to .member-chooser summary.

**VQM-26** (nit) app-graph · loaded · phone · Map pane toolbar

- What: The map toolbar (Explore map, Fit, +, -) sits about 1px under the List / Map switch's rule, not 8px as between other regions.
- Image: `app-graph/loaded/phone/light/full.png` (dee51f4f3c46cad420b3bd8871e53a501e0d4d61effca904f24b0cfed77dd14b)
- Probe: `probe/app-graph-map-phone-0.png` (fc72c784a9c1e4bd99582579432e7ccac55f55ae6424b58f2e626383379a4c6a)
- Recorded by a lane: no
- Fix (mobile-app-graph): margin-top: 0.5rem on the map toolbar in the phone layout.

**VQM-27** (nit) flows-table · loaded · tablet · table caption (?view=all)

- What: The caption lists every member on one line and is cut at the region's edge ("... · mobile 390×844 · na"); it scrolls with the table, so it is readable by scrolling, but the first screen shows a cut word.
- Image: `flows-table/loaded/tablet/light/0.png` (b486ac06b8ca41436187f4a6f54ecfa06a7b8566978ccd3d0bed8b325b0d4af7)
- Probe: `probe/flows-table-all-tablet-0.png` (b26fa8771114fc6b365f45811c93574453f053121b2c8f4bbf84f6ded4208d54)
- Recorded by a lane: no
- Fix (mobile-flows-table): Let the caption wrap (white-space: normal) or move the member list out of the caption.

### 5.2 Records for intake (C12 field names, `source: visual-qa`, no `id`)

19 records (blocker, major, minor). ids are assigned at intake by scripts/ui-quality/findings.ts. `image_sha256` is the capture in index.json the finding sits on; `fix_story` is null where intake decides. `text`, `region` and `note` are quoted data.

```json
[
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "app-graph",
    "page_state": "loaded",
    "size": "phone",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "blocker",
    "region": "View options body, opened",
    "text": "Opening View options at 390 lays Colour by, Scope, Curves, Filters, Route prefix, Band, Neighbourhood and Nodes out in unwrapped rows: the page becomes 1267px wide (scrollWidth 1267 against 390), the Scope radios sit at x 686-895 and the Curves select runs to x 1250, so the main options are off screen and the summary line itself is cut. Same at 320. Closed, the page is 390 wide.",
    "image_sha256": "dee51f4f3c46cad420b3bd8871e53a501e0d4d61effca904f24b0cfed77dd14b",
    "build_sha": "c2350736df11e787364add7afc6ad3d661899d9a",
    "confirmation": "none",
    "note": "Report ref VQM-01 (a reading aid, not an id). Seen after an action; probe image app-graph-phone-viewoptions-open.png in the lane scratch, hash in the report.",
    "status": "open",
    "fix_story": "mobile-app-graph",
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "flows-table",
    "page_state": "loaded",
    "size": "phone",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "major",
    "region": "set tabs",
    "text": "The six set tabs (Members, Features, Flows, Suggestions, Quality, Priorities) are one row that scrolls sideways (ul 366 of 488px); \"Quality\" shows as \"Qu\" at the right edge and Priorities is off screen. The region has no label, no tabindex and no edge hint.",
    "image_sha256": "71da7d6f340e10799c626cb0c0dd0b8d248870ad70ae485a2a120a61422bd8e7",
    "build_sha": "c2350736df11e787364add7afc6ad3d661899d9a",
    "confirmation": "none",
    "note": "Report ref VQM-02 (a reading aid, not an id). Recorded by a lane before this report.",
    "status": "open",
    "fix_story": "mobile-foundation",
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "flow-detail",
    "page_state": "loaded",
    "size": "phone",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "major",
    "region": "set tabs",
    "text": "Same as VQM-02 on Flow detail: the set tabs are one sideways-scrolling row cut at \"Qu\", unlabelled, with no edge hint.",
    "image_sha256": "e90357c730ca00a97997e8d7f48f908a1eaff8922b6a267f104de501485e2cf6",
    "build_sha": "c2350736df11e787364add7afc6ad3d661899d9a",
    "confirmation": "none",
    "note": "Report ref VQM-03 (a reading aid, not an id). Recorded by a lane before this report.",
    "status": "open",
    "fix_story": "mobile-foundation",
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "states-table",
    "page_state": "loaded",
    "size": "phone",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "major",
    "region": "View options body, opened, at 320 (reflow)",
    "text": "At 320 wide, opening View options makes the page 374px wide: the member-tab grid cells (half-window 720x900, mobile 390x844), the Curves select and the Columns button reach x 374. Closed, the page is 320 wide; at 390 it is 390 wide open or closed.",
    "image_sha256": "bf3640cc19d1a1b3d3d47e420dabdfb547788231069bd9c03a1333154bb1f817",
    "build_sha": "c2350736df11e787364add7afc6ad3d661899d9a",
    "confirmation": "none",
    "note": "Report ref VQM-04 (a reading aid, not an id). Seen after an action; probe image states-table-w320-vo-open-full.png in the lane scratch, hash in the report.",
    "status": "open",
    "fix_story": "mobile-foundation",
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "flows-table",
    "page_state": "loaded",
    "size": "phone",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "major",
    "region": "View options body, opened, at 320 (reflow)",
    "text": "Flows table (?view=all) at 320: opening View options makes the page 374px wide (member tabs, Curves select, Columns button, identity line).",
    "image_sha256": "71da7d6f340e10799c626cb0c0dd0b8d248870ad70ae485a2a120a61422bd8e7",
    "build_sha": "c2350736df11e787364add7afc6ad3d661899d9a",
    "confirmation": "none",
    "note": "Report ref VQM-05 (a reading aid, not an id). Seen after an action; probe image flows-table-all-w320-vo-open-full.png in the lane scratch, hash in the report.",
    "status": "open",
    "fix_story": "mobile-foundation",
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "viewport-compare",
    "page_state": "loaded",
    "size": "phone",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "major",
    "region": "View options body, opened, at 320 (reflow)",
    "text": "Viewport compare at 320: opening View options makes the page 374px wide (Curves select and Columns button).",
    "image_sha256": "e9dc83b91d1fe35745c863839e6851c2897f7a0d8586a03a6d8d794b48bfb8ed",
    "build_sha": "c2350736df11e787364add7afc6ad3d661899d9a",
    "confirmation": "none",
    "note": "Report ref VQM-06 (a reading aid, not an id). Seen after an action; probe image viewport-compare-w320-vo-open-full.png in the lane scratch, hash in the report.",
    "status": "open",
    "fix_story": "mobile-foundation",
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "state-detail",
    "page_state": "loaded",
    "size": "phone",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "major",
    "region": "page top: verdict panel above the toolbar",
    "text": "The primary content (.state-detail) starts at 523px, 62% of the 844px screen: over the 0.40 limit in force (337.6px) and over the proposed 0.45 (379.8px). The addendum budgeted 367px; the pass-2 verdict panel (\"22 controls, 6 above the fold ...\", with Copy link) adds about 150px above the toolbar.",
    "image_sha256": "2402ee3e02335c16d1c758af1ba5dbce0f2ff1584dd82d54109c2045d0b39455",
    "build_sha": "c2350736df11e787364add7afc6ad3d661899d9a",
    "confirmation": "none",
    "note": "Report ref VQM-07 (a reading aid, not an id). Recorded by a lane before this report.",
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
    "size": "tablet",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "major",
    "region": "whole image (capture tooling)",
    "text": "The tablet full.png images do not show the coarse-pointer rules. On app-graph/loaded/tablet the 0.png (viewport) shows Explore map and 44px Fit, +, -; the full.png of the same run shows no Explore map, 35px buttons, no nav icons and the \"Go to\" button cut at the right edge. A Playwright fullPage screenshot in an isMobile + hasTouch context reproduces it, so the full-page capture drops touch emulation. Every tablet full.png (and any phone rule keyed on pointer: coarse only) shows a mouse layout.",
    "image_sha256": "80c8264faf375ea606b0d699d08d6ba66461dae8ca1c67e41f734785a1eea51c",
    "build_sha": "c2350736df11e787364add7afc6ad3d661899d9a",
    "confirmation": "none",
    "note": "Report ref VQM-08 (a reading aid, not an id). Seen after an action; probe image app-graph-map-tablet-full.png in the lane scratch, hash in the report.",
    "status": "open",
    "fix_story": "capture-route-views",
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "app-graph",
    "page_state": "loaded",
    "size": "tablet",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "top bar, right end",
    "text": "At 768 touch the \"Go to...\" button label wraps to two lines on every view. With the longest Jobs badge (\"1 not responding, 1 running, 1 queued\", clock dependent) the nav icons collapse to zero width and the button touches the screen edge with no gutter.",
    "image_sha256": "ff84588a40371ee3d0b053b2cf094c2f2d4a5f783a344e2d8225643cb40a28ab",
    "build_sha": "c2350736df11e787364add7afc6ad3d661899d9a",
    "confirmation": "none",
    "note": "Report ref VQM-09 (a reading aid, not an id).",
    "status": "open",
    "fix_story": "mobile-foundation",
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "flows-table",
    "page_state": "loaded",
    "size": "phone",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "View options summary (?view=all)",
    "text": "The closed View options summary is 58px, three lines (\"worstcase · signed-out · desktop 1440×900 · none (uncalibrated) · Flows\"); the statement says two lines, 44px, on every view. The States table with Group by route on is 58px too (\"... · Overview · grouped by route\").",
    "image_sha256": "71da7d6f340e10799c626cb0c0dd0b8d248870ad70ae485a2a120a61422bd8e7",
    "build_sha": "c2350736df11e787364add7afc6ad3d661899d9a",
    "confirmation": "none",
    "note": "Report ref VQM-10 (a reading aid, not an id). Seen after an action; probe image flows-table-all-phone-full.png in the lane scratch, hash in the report.",
    "status": "open",
    "fix_story": "mobile-flows-table",
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "states-table",
    "page_state": "loaded",
    "size": "phone",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "every bordered control and row (CSS rules)",
    "text": "1.11 is not built yet: hover rules sit outside @media (hover: hover) (globals.css .primary-nav a:hover :410, .tab:hover :600, .btn-quiet:hover :948, .row:hover :1131 and others); there is no :active (pressed) rule in globals.css; hover changes text colour, not the --verdigris-soft background or --verdigris border. The same rules apply to the other five views. Read from the CSS: a still image cannot show these states and no phone spec asserts them.",
    "image_sha256": "bf3640cc19d1a1b3d3d47e420dabdfb547788231069bd9c03a1333154bb1f817",
    "build_sha": "c2350736df11e787364add7afc6ad3d661899d9a",
    "confirmation": "none",
    "note": "Report ref VQM-11 (a reading aid, not an id). Recorded by a lane before this report.",
    "status": "open",
    "fix_story": "polish-non-motion",
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "app-graph",
    "page_state": "empty",
    "size": "phone",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "under the snapshot tabs",
    "text": "\"This snapshot has no states.\" shows twice, in a panel and again in the verdict panel, with the identity line between them.",
    "image_sha256": "18ccc57ad431942e347889d5b26dd352d302070954d2b0aff4eacd0a99567c80",
    "build_sha": "c2350736df11e787364add7afc6ad3d661899d9a",
    "confirmation": "none",
    "note": "Report ref VQM-12 (a reading aid, not an id).",
    "status": "open",
    "fix_story": "mobile-app-graph",
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "app-graph",
    "page_state": "partial",
    "size": "phone",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "List pane top",
    "text": "The partial line (\"Partial crawl. 4 complete · 2 partial · 2 unexplored ...\") is a fact inside the verdict at the top of the List pane, under View options and the List / Map switch, not a notice under the snapshot tabs before View options.",
    "image_sha256": "32172a6c81b57001c7d61fd226d4b4e442cb4e26c8522a5f7109fa4d4f571ad9",
    "build_sha": "c2350736df11e787364add7afc6ad3d661899d9a",
    "confirmation": "none",
    "note": "Report ref VQM-13 (a reading aid, not an id). Recorded by a lane before this report.",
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
    "size": "tablet",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "context bar (View options inline)",
    "text": "At 768 the bar shows the identity line, the Hub / Reached most chips, Show inferred edges and a closed \"Explore\" fold; Colour by, Scope, Curves, Filters and Neighbourhood are behind that fold, not inline as 3.2 draws.",
    "image_sha256": "ff84588a40371ee3d0b053b2cf094c2f2d4a5f783a344e2d8225643cb40a28ab",
    "build_sha": "c2350736df11e787364add7afc6ad3d661899d9a",
    "confirmation": "none",
    "note": "Report ref VQM-14 (a reading aid, not an id). Recorded by a lane before this report.",
    "status": "open",
    "fix_story": "mobile-app-graph",
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "flows-table",
    "page_state": "loaded",
    "size": "phone",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "flow card, value rows",
    "text": "Scores are two labelled rows (\"Scores · path cost\", \"Scores · complexity\") rather than one \"Scores\" row holding Path cost and Complexity; every value is one per row, so a card is about 390px tall.",
    "image_sha256": "71da7d6f340e10799c626cb0c0dd0b8d248870ad70ae485a2a120a61422bd8e7",
    "build_sha": "c2350736df11e787364add7afc6ad3d661899d9a",
    "confirmation": "none",
    "note": "Report ref VQM-15 (a reading aid, not an id). Seen after an action; probe image flows-table-all-phone-full.png in the lane scratch, hash in the report. Recorded by a lane before this report.",
    "status": "open",
    "fix_story": "mobile-flows-table",
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "flow-detail",
    "page_state": "loaded",
    "size": "phone",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "set tabs, Flows tab href",
    "text": "With ?curves=scoring-curves@0-overview the Flows set tab links to plain /sets/<id>/flows; only the back link carries curves. Not built (also at 768).",
    "image_sha256": "e90357c730ca00a97997e8d7f48f908a1eaff8922b6a267f104de501485e2cf6",
    "build_sha": "c2350736df11e787364add7afc6ad3d661899d9a",
    "confirmation": "none",
    "note": "Report ref VQM-16 (a reading aid, not an id). Recorded by a lane before this report.",
    "status": "open",
    "fix_story": "mobile-foundation",
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "state-detail",
    "page_state": "loaded",
    "size": "phone",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "items list rows",
    "text": "An item's link target is on a third line under the item, not beside it on line 2 (recorded by the lane; the capture's default layer shows one risky button, so the row seen is two lines).",
    "image_sha256": "2402ee3e02335c16d1c758af1ba5dbce0f2ff1584dd82d54109c2045d0b39455",
    "build_sha": "c2350736df11e787364add7afc6ad3d661899d9a",
    "confirmation": "none",
    "note": "Report ref VQM-17 (a reading aid, not an id). Recorded by a lane before this report.",
    "status": "open",
    "fix_story": "mobile-state-detail",
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "state-detail",
    "page_state": "stale",
    "size": "phone",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "inline preview",
    "text": "With the Controls layer on (stale, not-measured) the 16 overlay boxes and their C1-C16 labels cover the fit-width preview; the labels are larger than the page elements they mark, so the preview reads as a grid of labels.",
    "image_sha256": "61707585061748a420b8b5d88c3f06191e1c774b2054b66f56209e992e82d3a4",
    "build_sha": "c2350736df11e787364add7afc6ad3d661899d9a",
    "confirmation": "none",
    "note": "Report ref VQM-18 (a reading aid, not an id). Recorded by a lane before this report.",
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
    "size": "phone",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "minor",
    "region": "Map pane canvas",
    "text": "In the Map pane (and the 768 canvas) the fitted graph takes about a third of the canvas width and its node labels are not readable; most of the 505px canvas is empty.",
    "image_sha256": "dee51f4f3c46cad420b3bd8871e53a501e0d4d61effca904f24b0cfed77dd14b",
    "build_sha": "c2350736df11e787364add7afc6ad3d661899d9a",
    "confirmation": "none",
    "note": "Report ref VQM-19 (a reading aid, not an id). Seen after an action; probe image app-graph-map-phone-0.png in the lane scratch, hash in the report.",
    "status": "open",
    "fix_story": "mobile-app-graph",
    "triage_id": null,
    "closed_by": null
  }
]
```

### 5.3 Nit records (same fields; severity nit is outside C12)

8 records. They say the addendum's words are behind the build, or are small polish; intake may file them as minor or close them as a design amendment. They are kept out of the block above so that block validates as written.

```json
[
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "app-graph",
    "page_state": "loaded",
    "size": "phone",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "nit",
    "region": "top bar",
    "text": "1.4 describes the older top bar (brand plus Crawl sets / Progress · n, loopback tag on row 2, three rows below 360px). The build has the pass-3 header: one 48px row, Inbox · Sets · Jobs with counts and a 44px search button; the loopback tag sits in the footer. It meets the intent (one row, under 84px, no running badge, fits at 320) but not the words.",
    "image_sha256": "dee51f4f3c46cad420b3bd8871e53a501e0d4d61effca904f24b0cfed77dd14b",
    "build_sha": "c2350736df11e787364add7afc6ad3d661899d9a",
    "confirmation": "none",
    "note": "Report ref VQM-20 (a reading aid, not an id). Recorded by a lane before this report.",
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
    "size": "phone",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "nit",
    "region": "back link above the h1",
    "text": "Every view shows pass 3's single back link (\"‹ worstcase · signed-out\", \"‹ Flows\", \"‹ desktop 1440×900 · States\") instead of the breadcrumb of 1.5; on the Flows table and Flow detail it is visible, not folded under the set tabs, and costs about 50px.",
    "image_sha256": "71da7d6f340e10799c626cb0c0dd0b8d248870ad70ae485a2a120a61422bd8e7",
    "build_sha": "c2350736df11e787364add7afc6ad3d661899d9a",
    "confirmation": "none",
    "note": "Report ref VQM-21 (a reading aid, not an id). Recorded by a lane before this report.",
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
    "size": "tablet",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "nit",
    "region": "page h1",
    "text": "The h1 is 1.375rem (22px) with line-height 1.2 at every width (the display token); 1.15 says 1.25rem and keeps 1.5 at 721px and wider.",
    "image_sha256": "009f2c46fc3cdac20a3031786dfc7d6be22935d3c074b7368ed949800668820f",
    "build_sha": "c2350736df11e787364add7afc6ad3d661899d9a",
    "confirmation": "none",
    "note": "Report ref VQM-22 (a reading aid, not an id).",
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
    "size": "phone",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "nit",
    "region": "viewer step row",
    "text": "Before a box is chosen the viewer's counter reads \"1 boxes\" (plural, and not the \"Cn of m\" form).",
    "image_sha256": "2402ee3e02335c16d1c758af1ba5dbce0f2ff1584dd82d54109c2045d0b39455",
    "build_sha": "c2350736df11e787364add7afc6ad3d661899d9a",
    "confirmation": "none",
    "note": "Report ref VQM-23 (a reading aid, not an id). Seen after an action; probe image state-detail-phone-viewer.png in the lane scratch, hash in the report.",
    "status": "open",
    "fix_story": "mobile-state-detail",
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "states-table",
    "page_state": "loaded",
    "size": "phone",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "nit",
    "region": "table caption above the cards",
    "text": "The caption (\"14 states · desktop 1440×900 · Above the fold\"; on Flows and Flow detail the same) sits on the card list's border with no inner padding; its text touches the left border.",
    "image_sha256": "bf3640cc19d1a1b3d3d47e420dabdfb547788231069bd9c03a1333154bb1f817",
    "build_sha": "c2350736df11e787364add7afc6ad3d661899d9a",
    "confirmation": "none",
    "note": "Report ref VQM-24 (a reading aid, not an id). Seen after an action; probe image flows-table-all-phone-full.png in the lane scratch, hash in the report.",
    "status": "open",
    "fix_story": "mobile-foundation",
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "viewport-compare",
    "page_state": "loaded",
    "size": "phone",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "nit",
    "region": "Screen row captions; member chooser summary",
    "text": "Screen captions end in a dangling separator (\"1440×900 ·\" then \"full page\" on the next line; at 768 \"a0000000 ·\" with the size moved out). The \"Showing 3 of 5 · Change members\" summary has no ▸/▾ marker, unlike View options.",
    "image_sha256": "e9dc83b91d1fe35745c863839e6851c2897f7a0d8586a03a6d8d794b48bfb8ed",
    "build_sha": "c2350736df11e787364add7afc6ad3d661899d9a",
    "confirmation": "none",
    "note": "Report ref VQM-25 (a reading aid, not an id).",
    "status": "open",
    "fix_story": "mobile-viewport-compare",
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "app-graph",
    "page_state": "loaded",
    "size": "phone",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "nit",
    "region": "Map pane toolbar",
    "text": "The map toolbar (Explore map, Fit, +, -) sits about 1px under the List / Map switch's rule, not 8px as between other regions.",
    "image_sha256": "dee51f4f3c46cad420b3bd8871e53a501e0d4d61effca904f24b0cfed77dd14b",
    "build_sha": "c2350736df11e787364add7afc6ad3d661899d9a",
    "confirmation": "none",
    "note": "Report ref VQM-26 (a reading aid, not an id). Seen after an action; probe image app-graph-map-phone-0.png in the lane scratch, hash in the report.",
    "status": "open",
    "fix_story": "mobile-app-graph",
    "triage_id": null,
    "closed_by": null
  },
  {
    "schema": 1,
    "source": "visual-qa",
    "view": "flows-table",
    "page_state": "loaded",
    "size": "tablet",
    "condition": "light",
    "persona": null,
    "criterion": null,
    "check": null,
    "severity": "nit",
    "region": "table caption (?view=all)",
    "text": "The caption lists every member on one line and is cut at the region's edge (\"... · mobile 390×844 · na\"); it scrolls with the table, so it is readable by scrolling, but the first screen shows a cut word.",
    "image_sha256": "b486ac06b8ca41436187f4a6f54ecfa06a7b8566978ccd3d0bed8b325b0d4af7",
    "build_sha": "c2350736df11e787364add7afc6ad3d661899d9a",
    "confirmation": "none",
    "note": "Report ref VQM-27 (a reading aid, not an id). Seen after an action; probe image flows-table-all-tablet-0.png in the lane scratch, hash in the report.",
    "status": "open",
    "fix_story": "mobile-flows-table",
    "triage_id": null,
    "closed_by": null
  }
]
```

## 6. Deviations the lanes recorded as deliberate

From `.pHive/episodes/ui-quality-passes/mobile-*/implement.yaml` (and integration-fixes-1). These are not new: they are listed so intake can tell an accepted difference from a miss.

| Lane record | What it says | Seen here |
|---|---|---|
| mobile-app-graph | Partial line lives in the verdict at the top of the List pane, not under the snapshot tabs | VQM-13 |
| mobile-app-graph | Hotspot chips (pass 2, not in the addendum) sit in View options; the Explore fold is in the body | VQM-14 (tablet) |
| mobile-app-graph, mobile-flow-detail | The breadcrumb is pass 3's back link | VQM-21 |
| mobile-app-graph | Phone h1 had line-height 1.5 at the time | now 1.2 everywhere (matches; VQM-22 on the ≥721 clause) |
| mobile-flow-detail | Flows tab keeps curves needs SetTabs (spec skip) | VQM-16 |
| mobile-flow-detail | Set tabs on the phone are one sideways row cut at "Qu" (shell request) | VQM-02, VQM-03 (not fixed by integration-fixes-1) |
| mobile-flow-detail | Before hydration the thumbnail shows the page's top-left | not visible in the stills (captured after hydration) |
| mobile-flows-table | Card is one column; "two or three values per row" not met | VQM-15 (in part) |
| mobile-flows-table, mobile-states-table | C1 `primary` adds [data-verdict] and the ranked/busiest lists (pass-2 first view) | section 3 |
| mobile-flows-table | Identity line on the ranked view moved under the rows | seen (flows-table stale/empty, tablet) |
| mobile-states-table | Card labels are `::before` rules on data-col, hidden values by data-col, not `.card-label`/`.card-rest` (C11 budgets) | labels look as 1.8 says; accessible-name order is the spec's |
| mobile-states-table | Pager skip: the seed has no member over one page | no pager in the stills |
| mobile-state-detail | Items link target on line 3 | VQM-17 |
| mobile-state-detail | check-11 over 0.40 (verdict adds about 150px), re-recorded to intake | VQM-07 |
| mobile-state-detail | Tablet drag on the 80vh region scrolls the region (4.2 vs 2.2 contradiction, gesture check-5 to intake) | behaviour; not judged from stills |
| mobile-state-detail | axe target-size on preview boxes (sweep check-7 to intake) | VQM-18 |
| mobile-state-detail | New C1 mirror and viewer exception not written (manifest test pins the entry) | not visible |
| mobile-viewport-compare | Legend inside the bar, outside View options (AC7 wording) | matches the addendum |
| mobile-viewport-compare | Members past index 15 not hidden | no seed set has more than six |
| mobile-foundation | `chrome_max_fraction_phone` stays 0.40 (0.45 not applied) | section 3 uses 0.40 |

## 7. Reading notes per view (what the stills show)

- **App graph, phone:** one-row pass-3 header, back link, h1 on one line, snapshot tabs one row, closed View options (two lines, 44px), List / Map switch, the verdict then the list with no inner scroll, Selected state and legend after. The first screen reaches the list's search field. Opening View options breaks the page (VQM-01). Map pane: toolbar, a 505px canvas, a small drawing (VQM-19).
- **State detail, phone:** compact h1 (title first), status row, Compare viewports, the verdict panel (VQM-07), layers and legend, the fold-cropped preview with its dashed edge, Open full screen, Findings, switcher rows, items as rows, closed Facts and Metric tree. One scroll owner. The viewer is a full-screen dialog with Close, Fit width, 100 %, Jump to fold, Previous/Next.
- **States table, phone:** title with Re-measure, snapshot tabs, verdict, Busiest / All switch, View options with the legend under it, quality note, Sort by, CSV and Copy link, caption, cards 9px apart with "8 more values" and Compare viewports.
- **Flows table, phone:** ranked view by default; ?view=all gives cards with name + kind tag, id, member status, labelled values, two score rows. Set tabs cut (VQM-02).
- **Viewport compare, phone:** h1 split into "SAME ROUTE" and the mono route, legend in the bar, chooser, sticky short headers, three columns with thumbnails and the Pick 1 of 2 chooser, leaf rows full width with chips wrapping inside their column.
- **Flow detail, phone:** title, kind, status and id, set tabs (cut, VQM-03), View options with the set name, two-column tiles (305px), Steps, legend, step cards (number and action, 16:9 thumbnail, from-state link, A and B operators and subtotals), engine note and operator key at the end.
- **Tablets:** every view is 768 wide; tables keep their sideways regions with the edge band (States, Flows, Flow detail), Viewport compare shows three members without a sideways region, App graph keeps two columns with the list's own scroll, State detail keeps its 80vh screenshot region and adds Open full screen. Top bar: VQM-09.

## 8. What was not done

- No source file, test, scenario, doc or design file changed. docs/ui-quality/findings.json and the triage queue were not touched; no finding id was assigned.
- No model or vision call; no key was held. The judged grade is not this story's.
- Half-window statements (section 9 of the addendum) are outside this story's two sizes and have no row: `shell.half.phone-layout`, `shell.half.targets-apply`, `shell.half.control-text-16`, `shell.half.hover-shown`, `shell.half.same-controls`, `shell.half.title-counts`, `app-graph.half.no-explore-gate`.
- Not run here: the full Playwright suites and `npm test` (no product code changed; the phone spec is cited, not re-run).
