# motion-offer-page: scenario to test map (test swarm step 2, test-architect)

The contract is `.pHive/epics/motion-grading/specs/motion-offer-page.feature`, with 84 scenarios. This map was written
on 2026-12-31 at `acfdcd0`, branch `motion-offer-page`. Logs are in `/pantheon/scratch/ariadne/motion-intake-1228/offer-page/test/`.

## Summary

| Status | Scenarios | Meaning |
|---|---|---|
| Covered | 38 | The developers' tests cover the scenario. |
| Newly covered | 31 | This swarm's tests close what was missing. |
| Partial | 14 | Some lines are tested. The table says which lines are open and why. |
| Uncovered | 1 | No test, for the reason given in the table. |

- **Product bugs found:** none. No product code was changed.
- **Spec drift:** the feature's wording is older than the settled design in places. The list is below, and the feature file needs an edit to match.
- **Story metric `motion.offer.page_saves`:** 2 of 2 offered kinds saved, which meets the target "all offered kinds". The value comes from `test/motion-offer-page.test.ts` (log `node-metric.log`).

### Runs (local, through scripts/env.sh)

| Command | Result | Log |
|---|---|---|
| `scripts/env.sh npm --prefix ui run build` (step 0) | pass, exit 0. One Turbopack warning, see scout.yaml. | `ui-build.log` |
| `scripts/env.sh node --import tsx --test test/motion-offer-page.test.ts` | 1/1 pass | `node-metric.log` |
| The story's node files plus the four guards the spec names (10 files) | 92/93 at first. The one failure came from my new spec, which named a `data-cat-` attribute; the guard caught it. Fixed, re-run 4/4, then 17/17 with the motion and source guards. | `node-story.log`, `node-guard-rerun.log`, `node-guards-2.log` |
| `scripts/env.sh npm run typecheck` and `npm --prefix ui run typecheck` | pass | `typecheck-*.log` |
| `ARIADNE_E2E_SLOT=3 scripts/env.sh npm --prefix ui run test:e2e -- e2e/motion-offer.spec.ts` (baseline) | 28/28 | `e2e-baseline.log` |
| The same with `e2e/motion-offer-ac.spec.ts` added (all 32 new tests) | **60/60** at `acfdcd0` (3.7 min). Before that: 58/58 at `1af00d4`. | `e2e-final-3.log`, `e2e-final-2.log` |

Every e2e run passes its tests and then exits 1 in `posttest:e2e`. The cause is that `check-sandbox-home` finds `.local` and `.config` in
`/pantheon/scratch/ariadne/sandbox-home`. They are dated 2026-12-09 and 2026-12-18, so they predate this run. They were not removed, and
the cause is a host-setup problem, not this story.

### Spec drift (the build follows newer settled decisions; the tests check the build)

| Feature says | Build (source of the decision) | Scenarios |
|---|---|---|
| The frame src carries `theme=light\|dark` | There is no theme query. frame.js follows `prefers-color-scheme` live (brief 0b.4, `page.tsx` header). | 2, 80, 81 |
| The demo host's `frame-ancestors` includes `http://[::1]:*` | Left out: CSP has no IPv6 literal source, and the UI binds 127.0.0.1 only (D8 2026-12-31). | 33 |
| "Pick this", "✓ Picked", accessible name "Pick this (<name>)" | The label is always "Pick", the name is "Pick <name>", the state is `aria-pressed`, and a "Picked" badge sits on the card (brief 0b.9, rev 3.1 O1). | 10, 43, 76 |
| "No pick for this kind" is a pressed toggle | A plain "Clear pick" button, `aria-disabled` when nothing is picked (brief 0b.10). | 10, 43 |
| The route answers 400 for a refused motion-picks.json or house-defaults.yaml | 409 with `field` (CONTRACT.md, docs/motion-offer.md:317). Other invalid-config answers stay 400. | 49, 61 |
| A private frame has "the same sandbox ... as a public frame" | `allow-scripts allow-same-origin` on the demo host's own origin (D8 amendment, brief 0b.8). | 17 |
| Message `{type, id, endState}` | `endState` may also be `moving`, plus `hasPlay` (brief 0b.3). | 3, 4 |

### Notes for the reviewer

- `ui/e2e/motion-offer.spec.ts:531` says "test/motion-demo-host.test.ts covers the script" for frame.js's live
  `prefers-color-scheme` listener. No such test was found, so scenario 81 is marked partial.
- With Node's http client, a DELETE with a body goes out unframed, and the server reads the leftover bytes as a second,
  malformed request (400). The new test sets Content-Length itself. The standalone server answers 405, as I checked by hand.
- The fixture states have `screenshot: null`. The screenshot test gives one state a `screens/<id>.png` (the reader's
  rule) for its own duration.

## Legend

- E: `ui/e2e/motion-offer.spec.ts` (developers). A: `ui/e2e/motion-offer-ac.spec.ts` (new).
- DH: `test/motion-demo-host.test.ts`. PC: `test/motion-picks-cli.test.ts`. UP: `test/ui-motion-picks.test.ts`.
- G: `test/ui-motion-demo-host-guard.test.ts`. AR: `test/ui-ariadne-argv.test.ts`. MP: `test/motion-offer-page.test.ts` (new).
- The numbers are line numbers in each file at `acfdcd0`.

## Map

| # | Scenario (feature line) | Status | Tests |
|---|---|---|---|
| 1 | Each offered kind shows its options, each with a live demo in a sandboxed frame (71) | Newly covered | E:93 "the page shows the offered kinds, their options in rank order and a sandboxed frame per option on the demo origin" (title, Beta, kind and rank order, one iframe); A:113 "AC1: each option card shows its facts and each demo frame's document reports window.catalogue.ready" (name, sees, liveliness, triggers, budget, spec, history, panel, `catalogue.ready`) |
| 2 | Every demo frame is sandboxed with scripts only and points at the demo host origin (82) | Covered (drift: no theme) | E:93 (sandbox exactly `allow-scripts`, referrerpolicy, lazy, title `Demo: `, demo origin, path `/public/<pin>/embed/<id>`, ids from the offer, not the app origin) |
| 3 | The demo frame loads, then reports its state to its own card only (93) | Partial | E:138 "a frame's message counts only from its own frame; a silent frame times out and the card still works" (`data-demo-status` loading, then ready). The literal "Loading demo…" text is not asserted. |
| 4 | Outline: a message not from that card's own frame, or not well formed, is ignored (99), 5 rows | Newly covered | Row 1: E:138 and A:131. Rows 2 to 5: A:131 "AC1 @edge @security: a message from another card's frame, or one not well formed, changes no card" (with a positive control) |
| 5 | A demo that never reports says so and the card still works (113) | Covered | E:138 |
| 6 | Kinds without options are listed, not offered (120) | Newly covered | E:93 (counts, command); A:161 "AC1: kinds without options are listed under Not offered here, with the command and no cards" (headings, no cards or frames, Copy command) |
| 7 | An offered kind with no fitting option says there is nothing to pick (128) | Newly covered | A:345 "AC1 @edge: an offered kind with no fitting option says there is nothing to pick" |
| 8 | The page states the beta posture and that people choose (135) | Newly covered | A:173 "AC1: the page states the beta posture and its fact tiles reflect the offer" |
| 9 | Outline: the fact tiles reflect the offer (142), 7 rows | Newly covered | A:173 (Not measured, Present (1 kind), None yet, Merged: 1 named, 1 spotted here); A:381 "AC1: the fact tiles read a measured offer, a skipped private merge and an unpinned one; a nameless private entry shows its id" (Yes: 2 of 2 states, 0 probes; Skipped: <reason>; · checkout not pinned) |
| 10 | Only the person's own house defaults are preselected (160) | Covered (drift: Pick, Clear pick) | E:156 "preselection comes only from the user's own house defaults; a pick elsewhere is a label"; E:248 "Clear pick is a plain button..." |
| 11 | The panel mean never preselects, whatever its value (171) | Partial | E:156 (MO_PLAIN: no house defaults, an option picked elsewhere, nothing pressed). The fixture has no option with panelMean 10 or three picked-elsewhere labels. |
| 12 | A saved pick wins over a house default on load (178) | Covered | E:187 "saved picks win over house defaults and show who picked them" |
| 13 | History is shown beside each option as labels and advice (185) | Newly covered | E:93 (Picked elsewhere label, "of 10 (advice)"); A:191 "AC1: history is shown as labels and advice, with roles and never names" (Not picked elsewhere yet, No panel score yet, roles only) |
| 14 | Each kind shows the site's own screenshot through the existing screenshot route (197) | Newly covered | A:203 "AC1: each kind shows the site's screenshot through the screenshot route; option cards hold a plain picture and no link" |
| 15 | A sample state that is not a state id builds no screenshot URL (206) | Newly covered | A:361 "AC1 @edge @security: a sample state that is not a state id builds no screenshot URL" |
| 16 | Private entries are listed under their kind with what is known about them (215) | Newly covered | A:240 "AC1: a private entry is listed under its kind with what is known about it" (the fixture puts the entry in rows-lists); A:381 (a null name is shown by its id) |
| 17 | A private demo frame appears only when the judge's checkout is present (226) | Partial (drift: sandbox) | No checkout: E:93. Checkout present: node only, DH:308 "private demo files are served only while the judge's checkout is present, read in place" and DH:365 `privateDemoAvailable`. The e2e server's env is fixed in `ui/playwright.config.ts`, so the page's private frame is not tested end to end. |
| 18 | Outline: every Q7 and Q8 string is rendered as text (237), 9 rows | Newly covered | E:199 "every offer string is shown as text, never as markup" (option name, sees, sample name and path, private name, picked-elsewhere site); A:415 "AC1 @security: a kind name, private.reason and the target holding markup are shown as text"; A:253 "AC1 @security: a saved note holding markup is shown as text". The sample css is not on the page, so only its JSON is hostile-free. |
| 19 | No offer yet (259) | Partial | E:548 "no offer yet: the page names the command" (the command, no Save). "Copy command", no frame or rating, and nothing spawned are not asserted. |
| 20 | The pinned catalogue was never fetched (268) | Partial | E:575 "without the fetched catalogue the page still reads the offer, with no demos and no save". "Fetches nothing from the network, never runs the fetch script" is not asserted. |
| 21 | Outline: a refused offer file shows the refusal and no paths (276), 6 rows | Newly covered | E:555 (another catalogue commit); A:271 "AC1 @security: a refused offer file shows the refusal and no paths, and the file is unchanged" (symlink, over 8 MiB, not JSON, schema 2, another run id; role alert, command, no paths, file unchanged, nothing spawned) |
| 22 | Saved picks that cannot be read keep the page usable but turn Save off (295) | Newly covered | E:564 "an unreadable picks file is never overwritten: Save is off and says why"; A:450 "AC1: saved picks that cannot be read say so, and ratings and picks still change" |
| 23 | Outline: an unknown or malformed snapshot id is the house 404 (303), 3 rows | Newly covered | E:555 (unknown); A:460 "AC1 @edge: an unknown or malformed snapshot id is the house 404, and nothing is spawned" (all three, nothing spawned) |
| 24 | The page's own CSS and markup pass the UI motion guard unchanged (317) | Covered | test/ui-motion-guard.test.ts, test/ui-source-guards.test.ts ("ui/ has exactly the top-level source folders" app, e2e, lib, scripts), test/ui-network-surface-guard.test.ts, test/ui-read-bridge.test.ts, all passing (`node-story.log`, `node-guards-2.log`) |
| 25 | No file under ui/ imports or inlines the catalogue's CSS or JS (326) | Covered | G:70 "no file under ui/ mentions motion-kit, options.css, catalogue.html or a data-cat- attribute"; G:59 |
| 26 | The named guard exception MOTION_DEMO_HOST exists and is checked (332) | Covered | G:59, G:83 "the host serves the pinned dist and LICENSE, the embed view, its frame assets and the private demo files only", G:93 "the app's CSP frame-src is exactly the demo host origin" |
| 27 | The app's CSP gains frame-src for the demo origin only (341) | Newly covered | UP:178 "D8: the app's CSP gains frame-src for the demo host origin only..."; A:469 "AC1 @security: the app's CSP frames the demo origin only; frame-ancestors and X-Frame-Options are unchanged" (live headers on the page and on /) |
| 28 | The demo host listens on 127.0.0.1 only, on its own port (350) | Covered | DH:75 "listens on 127.0.0.1 only, on its own ephemeral port, and publishes its origin" (/proc/net/tcp, tcp6); DH:410 "ensureDemoHost starts one host per process"; E:93 (the standalone server's frames come from that origin) |
| 29 | Outline: the demo host answers GET and HEAD only (357), 5 rows | Covered | DH:107 |
| 30 | Outline: the demo host answers only a loopback Host with its own port (371), 7 rows | Covered | DH:116 |
| 31 | Outline: the demo host serves only allowlisted paths (386), 13 rows | Covered | DH:124 (every row and more) |
| 32 | The demo host serves the pinned public files (407) | Covered | DH:170 |
| 33 | Every demo host response carries the strict headers (414) | Covered (drift: [::1]) | DH:196 |
| 34 | Access-Control-Allow-Origin is sent on public files only (424) | Covered | DH:228; DH:308 (private: never ACAO) |
| 35 | The embed view shows one option only, with no autofocus and no autoplay (430) | Newly covered | DH:240 "the embed view holds one option only, no autofocus, the frame assets, and the pinned inline scripts"; A:611 "AC5: without reduced motion the demos wait for Play..." (no animation runs: autoplay is off) |
| 36 | Outline: the embed view follows the theme and reduced-motion query (441), 4 rows | Covered | DH:267 |
| 37 | Private demo files are served only while the judge's checkout is present (453) | Covered | DH:308; DH:405 "the host imports no module that computes a path from import.meta.url at load" |
| 38 | A save writes motion-picks.json with ratings, one pick per kind and a note per kind (463) | Newly covered | PC:135 "AC2: a save writes motion-picks.json with ratings, one pick per kind, a note per kind, the role and the CLI's date"; MP "AC2 (metric motion.offer.page_saves): a save from the offer page holds a pick for every offered kind" (route parse, picksCall, runAriadne with the real CLI on stdin; metric 2 of 2) |
| 39 | Outline: outsideBudget and trips come from the option's budget label (477), 3 rows | Covered | PC:162 |
| 40 | Outline: a body whose budget fields disagree with the label is refused (489), 4 rows | Covered | PC:178 |
| 41 | The page saves through the route and shows history beside each pick (503) | Covered | E:208 "Save posts the Q7 body to the CLI on stdin and says Saved"; E:187 |
| 42 | An out-of-budget pick says so before and after saving (514) | Partial | E:187 (outside line "...It changes no check."), E:266 (the private copy). The rule words "longer than 320 ms" are not asserted. |
| 43 | One pick per kind, and a kind may have none (520) | Partial (drift) | E:156 (B pressed, then A not), E:248 (Clear pick). "A save then holds no pick for that kind, while its ratings are still saved" is not asserted. |
| 44 | Unsaved changes are shown and guarded (529) | Partial | E:208 ("Unsaved changes:" status), E:156 ("Picked, not saved" badge). The mirrors in the jump list and phone bar, "Saved at" hidden, and the beforeunload and in-app link guard are not tested. |
| 45 | While saving the control stays put and busy (538) | Covered | E:279 "while saving the button says Saving... and a second press sends nothing" |
| 46 | Outline: invalid input is refused with a field-level 400 and nothing is written (544), 15 rows | Covered | PC:197, PC:245 (CLI, every row); UP:79 (the route's own parse before any spawn); E:294 (on the page: the note row gets aria-invalid, its message and focus) |
| 47 | A note of exactly 300 characters is saved (571) | Covered | PC:266 |
| 48 | The picks file is written atomically and privately (577) | Partial | PC:273 (replaced whole, 0600, no temporary file). "The writer checked its text with parseMotionPicks before renaming it" cannot be seen from outside and is not tested. |
| 49 | Outline: an existing picks file the reader refuses is never overwritten (585), 5 rows | Newly covered (drift: 409) | PC:283 (all 5 rows: CLI exit 1, invalid-config, byte-identical, no house-defaults); A:432 "AC2 AC3 @edge: a picks or house-defaults file the CLI refuses to replace is a 409 naming the file" (the route's answer) |
| 50 | A save for a snapshot that does not exist is not found (601) | Newly covered | PC:310 (CLI not-found, nothing written); A:485 "AC2: a save for a snapshot with no offer is not found" (route 404) |
| 51 | The CLI takes an id only, bounds stdin, and never echoes it (606) | Covered | PC:475 "@security: the real CLI reads the body from stdin, bounds it at 1 MiB, and never echoes it"; PC:197 (no echo); UP:160 (no CLI message in the route); E:294 |
| 52 | The UI's CLI allowlist grows by exactly one pair and stdin is bounded (614) | Covered | AR:57; UP:114, UP:135; PC:333 (`help motion` starts with the offer line, no --json gives exit 2) |
| 53 | Two saves at once leave a complete, valid file (622) | Covered | PC:499 |
| 54 | 'my default' on a pick names it first for that kind (631) | Covered | PC:352 |
| 55 | Other kinds and other entries are kept (642) | Covered | PC:374 |
| 56 | Ids and kinds that look like YAML scalars round-trip as strings (650) | Covered | PC:383 |
| 57 | A save without 'my default' leaves house-defaults.yaml alone (657) | Covered | PC:393 |
| 58 | Only the two named files are written (663) | Covered | PC:404 |
| 59 | A private pick cannot be a house default (670) | Covered | PC:414 |
| 60 | The default checkbox is only offered for a public pick (677) | Newly covered | A:492 "AC3: the default checkbox is offered only once a public option is picked" ("Pick an option first"); E:266 (private); E:208 (save line, "1 default") |
| 61 | Outline: an existing house-defaults.yaml that is refused is never overwritten (686), 5 rows | Newly covered (drift: 409) | PC:423 (all 5 rows, named by file, never by path); A:432 (route 409 with field house-defaults.yaml) |
| 62 | A write that would exceed the house-defaults limits is refused (702) | Covered | PC:443 |
| 63 | Outline: a write that fails a proxy check is refused like the existing POST routes (710), 9 rows | Newly covered | E:318 (Origin evil, null, none, Sec-Fetch-Site, text/plain); A:546 "AC4 @security: the proxy refusals the offer spec does not send are refused too, and nothing is spawned or written" (form-urlencoded, Host evil plus Origin evil, Host evil:<port>, Forwarded, X-Forwarded-Host) |
| 64 | A demo frame cannot write (730) | Newly covered | A:566 "AC4 @security: a demo frame cannot write" (fetch from inside the frame is blocked; Origin null gets 403; nothing spawned) |
| 65 | An oversized body is refused before any spawn (737) | Newly covered | A:586 "AC4 @security: an oversized body is refused with 413 before any spawn" (a body over the cap; a Content-Length larger than the body sent is not tested); UP:160 (`readCappedJson(req, MAX_BODY)`) |
| 66 | Outline: other methods on the save route do nothing (743), 3 rows | Newly covered | A:596 "AC4 @edge: GET, PUT and DELETE on the save route do nothing" |
| 67 | Every write route passes the same proxy checks, so the save route will get the UI token with them (755) | Covered | UP:160 "AC4: /api/motion/picks is a write route under ui/proxy.ts like the others, with no check of its own" |
| 68 | Outline: under the OS reduced-motion setting each demo shows its end state, or says it has none (767), 4 rows | Partial | E:360 (motion=reduce src, forced chip), E:340; A:621 "each frame is in reduce mode, shows its end state with nothing running, and the card says so with the option's own text" (played, forced and press-only rest: data-motion, no running animation, chip, copy plus reducedMotion text). The scroll-option row is open: the fixture catalogue has no scroll option. |
| 69 | A forced end state applies the hover and focus rules without hovering (785) | Partial | A:639 "a forced end state marks the hover demo's target with data-mk-end". Computed style equal to hovered or focused with motion off is not tested. |
| 70 | A private demo under reduced motion shows its resting state, with no reducedMotion text (793) | Uncovered | This needs the judge's checkout in the e2e server's env, which ui/playwright.config.ts fixes (see 17). The page's copy for private cards is the constant REST_COPY in OfferForm.tsx. |
| 71 | The page toggle turns the demos to their end states (800) | Covered | E:340 "the toggle shows every demo without motion, with the end-state copy" (the ✓ icon is not asserted) |
| 72 | Under the OS setting the toggle is pressed, disabled and says why (810) | Covered | E:360 |
| 73 | Without reduced motion the demos wait for Play (818) | Newly covered | A:611 |
| 74 | Keyboard reaches every control in a sensible order (827) | Partial | E:374 "Tab goes from the control before a demo into the frame (its target or Play) and out to the next control, both ways"; E:437 "every control is reached by keyboard..." The full order, "no frame takes focus on load" and "the per-card picture is not a tab stop" are not asserted. |
| 75 | Rating chips are a radio group with a visible focus ring (839) | Newly covered | A:500 "AC2 @a11y: a rating group is a radio group, Not rated by default, arrow keys stay in it, and focus shows the ring" |
| 76 | "Pick this" is a toggle button with a full name (846) | Newly covered (drift: Pick) | E:156 (name "Pick <name>", aria-pressed); A:519 "AC2 @a11y: Pick is a toggle button described by the card's budget badge, and the summary announces the pick" |
| 77 | Outline: the page has no axe violations, with the demo frames excluded by name (854), 3 rows | Newly covered | E:467 (light and dark, every state); A:648 "axe finds nothing on the page in light and dark (frames excluded)" (reducedMotion reduce) |
| 78 | Outline: the embed document passes its own axe scan (866), 2 rows | Covered | E:419 "each embed document has its own axe scan, opened at the demo host"; DH:240 (lang, title) |
| 79 | Errors and states are announced without relying on colour (877) | Newly covered | E:555 (role alert); A:535 "AC1 @a11y: states are announced in words, and icons are hidden from screen readers" (role status, aria-live polite summaries, every icon aria-hidden) |
| 80 | Outline: the page and its frames follow the colour scheme (887), 2 rows | Partial (drift: no theme) | E:533 "each frame follows the colour scheme: dark, then light after a reload"; A:661 "AC1 @theme: the picked card shows the --verdigris-soft wash in light and dark". "No white flash from the first paint" and the visual-QA screenshot are not tested. |
| 81 | Changing the colour scheme while the page is open updates the frames (901) | Partial (drift) | E:533 checks after a reload: Playwright's emulateMedia does not reach an open cross-origin frame. frame.js's live listener has no unit test (see the reviewer notes). |
| 82 | Outline: the page works on a phone (907), 3 rows | Covered | E:485 (390 light, 390 dark, 320 light) |
| 83 | On a short or zoomed screen the save bar is not sticky (924) | Covered | E:523 |
| 84 | On desktop the demo slot is a fixed 312 px at full card width (930) | Newly covered | A:682 "AC1: each demo slot is 312 px tall at the card's full width, with no transform or zoom" (1440 px) |

## Test manifest (new tests)

```yaml
test_manifest:
  story_id: motion-offer-page
  generated_at: "2026-12-31"
  frameworks_used:
    - { name: "node:test (tsx)", config_path: package.json }
    - { name: Playwright, config_path: ui/playwright.config.ts }
  tests:
    - { test_id: mop-metric, requirement_ref: AC2, type: happy_path, framework: "node:test", script_path: test/motion-offer-page.test.ts, platform: node, regression_candidate: true }
    - { test_id: mop-e2e-ac1, requirement_ref: AC1, type: "happy_path, edge_case, error_state", framework: Playwright, script_path: ui/e2e/motion-offer-ac.spec.ts, platform: web, count: 19, regression_candidate: true }
    - { test_id: mop-e2e-ac2-ac3, requirement_ref: "AC2, AC3", type: "edge_case, error_state", framework: Playwright, script_path: ui/e2e/motion-offer-ac.spec.ts, platform: web, count: 5, regression_candidate: false }
    - { test_id: mop-e2e-ac4, requirement_ref: AC4, type: error_state, framework: Playwright, script_path: ui/e2e/motion-offer-ac.spec.ts, platform: web, count: 4, regression_candidate: true }
    - { test_id: mop-e2e-ac5, requirement_ref: AC5, type: "happy_path, edge_case", framework: Playwright, script_path: ui/e2e/motion-offer-ac.spec.ts, platform: web, count: 4, regression_candidate: true }
  coverage_summary:
    total_criteria: 5
    criteria_with_tests: 5
    total_scenarios: 84
    covered: 38
    newly_covered: 31
    partial: 14
    uncovered: 1
    new_tests: 33   # 1 node + 32 e2e
```
