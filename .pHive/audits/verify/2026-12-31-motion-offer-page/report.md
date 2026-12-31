# Verify: motion-offer-page (epic motion-grading)

- Skill: `skills/verify/SKILL.md` (plugin-hive 2.16.0), persona `hive/agents/reviewer.md`. Evidence only. This report gives no verdict.
- Target: branch `motion-offer-page`, head `31b11cc`, diff `git diff origin/dev...HEAD` (132 files).
- Where the evidence was run: no file under `src/`, `ui/`, `test/` or `package.json` changed after `14befd4` (08:33). `git diff --stat 14befd4 HEAD -- src ui test package.json` is empty. The commits after it (`b67dedc`, `aa33b45`, `380b5bb`, `31b11cc`) change only `.pHive/` records, the feature file and the ui-audit pointer. So the build-5 run (08:39), the e2e-full-3 run (ended 08:52) and the node suite (head `aa33b45`) all tested the same code as HEAD. The one exception is the `.pHive` pointer that `test/ui-quality-scorecard.test.ts` reads (see C8).
- Tests were not re-run, as the caller asked. Command claims use the logs in `/pantheon/scratch/ariadne/motion-intake-1228/offer-page/test/` (shortened to `T/` below). Test line numbers are those at HEAD. `ac-map.md` dates from `acfdcd0`, and its numbers have moved since.
- Short names: E = `ui/e2e/motion-offer.spec.ts`, A = `ui/e2e/motion-offer-ac.spec.ts`, DH = `test/motion-demo-host.test.ts`, PC = `test/motion-picks-cli.test.ts`, UP = `test/ui-motion-picks.test.ts`, G = `test/ui-motion-demo-host-guard.test.ts`, MP = `test/motion-offer-page.test.ts`.

## Verify Evidence

### Acceptance Criteria

- **[supported]** AC-1: Given an offer, when the page opens, then each offered kind shows its options with live demos in the sandboxed frame and the page passes test/ui-motion-guard.test.ts
  Artifact: `ui/app/motion/offer/OfferForm.tsx:283` (`sandbox={demo?.sandbox ?? "allow-scripts"}`), `ui/lib/motion-offer.ts:192,200`. Tests: E:96 ("the page shows the offered kinds, their options in rank order and a sandboxed frame per option on the demo origin") and A:113 (each demo frame's document reports `window.catalogue.ready`). Both pass in `T/e2e-full-3.log`. The guard is `test/ui-motion-guard.test.ts`: 6/6 pass in `T/final-p4.txt` (FILE at line 612).

- **[supported]** AC-2: Given ratings, a pick and a note per kind, when saved, then motion-picks.json holds them with history beside each pick and outsideBudget where it applies
  Artifact: `src/motion/cli.ts:398-414`. Each pick carries `pickedBy` and `date`, and the budget label is set by `publicPick`, or for a private pick by `outsideBudget: true, trips: []`. The file is written at `src/motion/cli.ts:462`. Tests: PC:135 (ratings, one pick per kind, a note per kind, the role and the CLI's date), PC:162 (outsideBudget and trips: public fits, public trips, private), PC:178 (budget fields that disagree are refused), MP:53 (metric: 2 of 2 offered kinds saved), and E:227 and E:206 (Save posts the Q7 body; saved picks show who picked them). Node results: PC 26/26 in `T/final-p3.txt`, MP 1/1 in `T/final-p2.txt`. The e2e tests pass in `T/e2e-full-3.log`.

- **[supported]** AC-3: Given 'my default' on a pick, when saved, then house-defaults.yaml names it for that kind
  Artifact: `src/motion/cli.ts:433-443,466` (`withHouseDefault`, then `writeHouseDefaults`) and `src/motion/house-defaults.ts:139-153`. Tests: PC:367 (my default names the pick first for its kind, the file is 0600, and the offer preselects it), PC:389, PC:398, PC:429 (a private pick cannot be a default), A:514. All pass (`T/final-p3.txt`, `T/e2e-full-3.log`).

- **[supported]** AC-4 (origin half): Given a POST from another origin, when sent, then it is refused like the existing routes
  Artifact: `ui/proxy.ts:12-14,41-50` (no Origin gives 403, a cross-origin request gives 403, Sec-Fetch-Site other than same-origin gives 403) and `ui/proxy.ts:110` (`matcher: "/:path*"`). The branch does not change `ui/proxy.ts`. The route itself (`ui/app/api/motion/picks/route.ts:23-32`) adds no check of its own and no bypass. Tests: UP:215 ("a write route under ui/proxy.ts like the others, with no check of its own"), E:357 (cross-origin and wrong-type POSTs are refused before any spawn), A:568 (form-urlencoded, Host evil, Forwarded, X-Forwarded-Host), A:588 (a demo frame cannot write: Origin null gets 403). UP passes 12/12 in `T/final-p4.txt`. The e2e tests pass in `T/e2e-full-3.log`.

- **[absent]** AC-4 (token half): Given a POST without the UI's token, when sent, then it is refused like the existing routes
  Artifact: `ui/proxy.ts:7` ("Epic 2's per-launch token check slots in after the Host check"). `ui/app/api/motion/picks/route.ts:5` says "the per-launch UI token will be checked there too". No token exists, so neither code nor a test refuses a token-less POST. The work is in backlog story `ui-per-launch-token`. UP:215 shows only that the route sits under the proxy, so it will get the check once that story adds it. That is a promise, not evidence that the check exists.

- **[supported]** AC-5: Given reduced motion, when a demo shows, then it shows its end state and says so
  Artifact: `src/motion/demo-host/frame.js:9-18,60-64` (reduce mode: the end state is played or forced; otherwise it reports `rest`), `ui/app/motion/offer/OfferForm.tsx:295-304` (END_COPY and REST_COPY with their chips), and `ui/app/motion/offer/OfferForm.tsx:537-539` (the option's own reducedMotion text). Tests: A:643 (each frame is in reduce mode, shows its end state with nothing running, and the card says so), A:661 (data-mk-end), A:633 (without reduced motion the demos wait for Play), E:399 (under the OS setting every frame loads with motion=reduce), E:379 (the page toggle). DH:267 covers the embed's reduce query. All pass. Gaps the tests leave (from ac-map scenarios 68 and 70): there is no test for a scroll-option row, and the private-demo case is not tested end to end. For that case only the code (REST_COPY at `OfferForm.tsx:586`) is evidence.

### Fallback Claims

- **[supported]** The demo document is served by a route outside ui/, with one named guard exception (MOTION_DEMO_HOST in test/ui-guard-exceptions.ts)
  Artifact: `test/ui-guard-exceptions.ts:207-213`. It names `src/motion/demo-host.ts`, `frame.css` and `frame.js`, with reason D24. This is the only exception the diff adds. `ui/instrumentation.ts:7-15` starts `ensureDemoHost`. Tests: G:59 (its own entry, not in MOTION_EXCEPTIONS, files outside ui/), G:70 (no file under ui/ mentions motion-kit, options.css, catalogue.html or data-cat-), G:83. G passes 4/4 in `T/final-p1.txt`.

- **[supported]** The iframe sandbox is never allow-same-origin plus allow-scripts on the app's origin (a separate demo-host origin with a strict CSP)
  Artifact: `src/motion/demo-origin.ts:23-30,49,55`. A public frame gets `allow-scripts` only. A private frame gets `allow-scripts allow-same-origin`, but only on the demo host's origin, and `demoHostOrigin()` returns null when that origin is on the app's own PORT. The host listens on `127.0.0.1` on an ephemeral port (`src/motion/demo-host.ts:582`). Its CSP (`src/motion/demo-host.ts:109-120`) is `default-src 'none'`, `script-src 'self'` plus pinned hashes, a CSP `sandbox` and limited frame-ancestors. The app's frame-src is `ui/lib/security-headers.ts:47`. Tests: UP:261 (a demo origin on the app's own port is never used; frame-src stays `'none'`), UP:233, DH:75, DH:196 (strict headers on every response), G:93, A:491. All pass.

- **[supported]** Q7 and Q8 strings are rendered as text
  Artifact: `grep dangerouslySetInnerHTML|innerHTML` over `ui/app/motion/offer/`, `src/motion/demo-host.ts` and `frame.js` finds nothing, so React's text escaping applies. Tests: E:218 (every offer string is shown as text), A:274 (a saved note holding markup), A:437 (a kind name and target holding markup; private.reason is never shown), DH:288 (the embed title escapes text). All pass.

- **[supported]** The save POST reuses the proxy.ts guards and writes motion-picks.json atomically, mode 0600, through the Q7 writer
  Artifact: `ui/app/api/motion/picks/route.ts:23-32` (no guard of its own; `readCappedJson` at line 24; spawns the CLI on stdin at line 29). Then `src/motion/cli.ts:462` calls `writeMotionPicks`, the existing Q7 writer, unchanged on this branch (`src/motion/picks.ts:235-238`). That writer re-parses the text with `parseMotionPicks` and then calls `writePrivateAtomic` (`src/paths.ts:187-214`: a temporary file opened `wx` with mode 0600 and `fchmod` 0600, then a rename). Tests: UP:215, PC:273 (replaced whole, mode 0600, no temporary file left), PC:589 (two saves at once).

- **[supported]** 'my default' writes only <ARIADNE_HOME>/scenarios/motion/house-defaults.yaml
  Artifact: `src/motion/house-defaults.ts:43-45` (`homePath('scenarios','motion','house-defaults.yaml')`) and `src/motion/cli.ts:452,466`. Tests: PC:419 ("only the two named files are created or changed"), PC:408 (a save without my default leaves the file byte-identical), PC:429.

- **[supported]** outsideBudget is set where it applies, and always for a private pick
  Artifact: `src/motion/cli.ts:403-412` and the reader's rules at `src/motion/picks.ts:147-163` (public: outsideBudget equals trips being non-empty; private: must be true with trips []). Tests: PC:162, PC:178. E:288 checks that a private pick is counted outside the budget.

- **[supported]** The panel mean is advice only, and only house defaults are preselected
  Artifact: `ui/app/motion/offer/OfferForm.tsx:76-97` (saved picks first, then `preselected` house defaults, never the panel), `ui/app/motion/offer/OfferForm.tsx:550` ("of 10 (advice)") and `src/motion/offer-file.ts:200-202` (the reader refuses `preselected` unless it is a house default). Tests: E:159, E:206, A:191. ac-map scenario 11 is partial: no fixture has a high panelMean.

- **[supported]** Reduced motion shows the end state and says so
  Artifact: the same as AC-5. `frame.js:9-18`, `OfferForm.tsx:295-304,537-539,584-586`, and tests A:643, E:399, E:379, all passing in `T/e2e-full-3.log`. The private-demo case is code only (see AC-5).

- **[supported]** The page chrome passes test/ui-motion-guard.test.ts
  Artifact: `T/final-p4.txt`: `test/ui-motion-guard.test.ts` passes 6/6, along with `test/ui-source-guards.test.ts` 7/7 (p4) and `test/ui-network-surface-guard.test.ts` 2/2 (p3). `self-judge/README.md` reports 0 motion patterns in offer.css, OfferForm.tsx and page.tsx, and `motionBudget` gives 0 findings.

- **[supported]** Each kind shows the site's screenshot through the existing screenshot route
  Artifact: `ui/lib/motion-offer.ts:259-266` (`src: /api/screenshot/<snap>/<state>`, built only when `isStateId`). The route `ui/app/api/screenshot/[snapshot]/[state]/route.ts` is unchanged on this branch. Tests: A:203 (once per kind, through the screenshot route), A:382 (a non-state id builds no URL). Both pass.

### Command/Test Results

- **[supported]** C1: build-5. Root `npm run typecheck`, `ui` typecheck and `ui` build all pass.
  Artifact: `T/build-5.log` (three `tsc --noEmit` runs with no errors, `next build` "Compiled successfully", the route list includes `/api/motion/picks` and `/motion/offer/[id]`, check-trace ok, `build exit 0`). The log records no commit. Its time (08:39) is after the last code commit (`14befd4`, 08:33), so it covers HEAD's code. The repo has no `lint` script in `package.json` or `ui/package.json`, so lint was not run.

- **[supported]** C2: e2e-full-3. 457/458 pass. The 1 failure, `measure.spec.ts:250`, was a git-status change from a commit made during the run.
  Artifact: `T/e2e-full-3.log`: "1 failed … 457 passed (12.8m)", exit 1. At log line 275-283, `expect(gitStatus()).toBe(gitBefore)` expected `?? .pHive/episodes/review/2026-12-31T0830/`, which is the review-record folder that `aa33b45` (08:46) committed during the run. All 61 offer specs at HEAD's line numbers pass in this run. That includes E:340 (partial save), which was added after e2e-offer-4.

- **[supported]** C3: e2e-measure-alone. `measure.spec.ts` passes 6/6 when re-run on its own.
  Artifact: `T/e2e-measure-alone.log` ("6 passed (2.9m)", and `[6/6] measure.spec.ts:250:5` is included). The log records no commit.

- **[supported]** C4: e2e-offer-4. The offer specs pass 60/60.
  Artifact: `T/e2e-offer-4.log` ("60 passed (3.6m)"). Its line numbers (for example `motion-offer.spec.ts:489`, `:507`) are older than HEAD's (`:506`, `:524`), so it ran on a head before `abdbfb0` and `5b49811` (08:26). For HEAD, C2 is the evidence.

- **[supported]** C5: the node suite's 143 files are split so that each file is in exactly one part.
  Artifact: `T/final/p1..p4-files.txt` hold 56+28+29+30 = 143 lines, and `sort | uniq -d` finds 0 duplicates. Their union equals `T/final/all-files.txt` (diff is empty). Every part log has `head=aa33b45…`.

- **[supported]** C6: node suite totals are 2729 tests, 2676 pass, 39 fail, 11 cancelled, 3 skipped.
  Artifact: the sums of the `ℹ` lines in `T/final-p1..p4.txt`. p1 has 681/664/17/0/0, p2 724/721/1/0/2, p3 755/728/16/11/0, p4 569/563/5/0/1.

- **[supported]** C7: 38 failures and 11 cancelled tests are all in known host files (ui-sandbox* and host-rule).
  Artifact: `ui-sandbox-build` 6 and `ui-sandbox-seed` 11 (p1), `ui-sandbox` 15 fail plus 11 cancelled, and `host-rule` 1 (p3), `ui-sandbox-viewer-guide` 5 (p4). That makes 38. The causes logged are host environment. The ui-sandbox files fail with "refused [no-node-on-path]: no node 24 or later on the server's PATH /usr/bin:/bin" (29 hits across p1, p3 and p4), and the cancelled tests show "did not finish before its parent". `host-rule.test.ts:295` fails because `PLAYWRIGHT_BROWSERS_PATH` is `/pantheon/scratch/cardea/browsers` where `/pantheon/scratch/ms-playwright` was expected. The branch changes no files under `scripts/`, and no `test/ui-sandbox*` or `host-rule` file. No dev-base run of these files was supplied to compare against.

- **[supported]** C8: the 1 `ui-quality-scorecard` failure is fixed in `31b11cc`, and the re-run passed 48/48.
  Re-run added after this report was first written (lane, at head 31b11cc): `T/node-scorecard-after-fix.log` (head=31b11cc…, tests 48, pass 48, fail 0).
  Artifact: the failure is recorded in `T/final-p2.txt:847-849` ("AC15 … `.pHive/audits/ui-audit/2026-12-31T065007/report.md` has a finding-records section", 47/48). The fix is in the diff: `31b11cc` points `.pHive/audits/ui-audit/latest.yaml` back at `2026-12-02T054437/report.md` and adds `motion-offer-page-latest.yaml`. When first written, no log of the 48/48 re-run existed; the lane then re-ran it with a log (above).

- **[absent]** C9: the p1 post-test spill (`/tmp/playwright-artifacts-NfD7je`) was not created by this lane.
  Artifact: `T/final-p1.txt:1680-1682` records spill=1, with the entry created at 15:30:21Z (09:30:21 local). That is during this lane's p1 run, while `test/ui-sandbox-build.test.ts` ran (09:30:09 to 09:31:19). No evidence names who created it, either way. A `playwright-artifacts-*` folder comes from a Playwright Test runner, and `run-part.sh:6` set `TMPDIR` under `/pantheon/scratch/tmp`. That points away from this lane but does not prove it.

- **[supported]** C10: the spill folder is gone.
  Artifact: `test -e /tmp/playwright-artifacts-NfD7je` printed "gone" during this verify (2026-12-31).

- **[supported]** C11: review records. Iteration 2 is needs_optimization, and the security lane passed.
  Artifact: `.pHive/audits/review/2026-12-31T0830/review-2.md` ("## Verdict: needs_optimization", 0 critical, the iteration 1 critical fixed) and `.pHive/episodes/review/2026-12-31T0830/review-iter2.yaml`. `.pHive/audits/review/2026-12-31T0830/security.md` ("Security Review Verdict: passed", 0 critical) and `dimension-security.yaml`. Iteration 2's one improvement, the feature's CORP wording and its partial-save scenario, is changed in `b67dedc`.

- **[supported]** C12: the ui-audit was recorded.
  Artifact: `.pHive/audits/ui-audit/2026-12-31T065007/report.md` (its verdict section says needs_optimization, with 26 findings). It marks significant a11y S1 and the others "fixed in 3443255, pending re-check", and lists what no step checked (a real screen reader, Save pressed, private cards).

- **[supported]** C13: visual-qa says fidelity-acceptable.
  Artifact: `.pHive/audits/visual-qa/2026-12-31T0757/report.md` ("Verdict: fidelity-acceptable. 0 blocking, 2 significant, 10 cosmetic").

- **[supported]** C14: self-judge contrast. 0 elements fail in light and dark, on desktop and mobile.
  Artifact: `/pantheon/scratch/ariadne/motion-intake-1228/offer-page/judge/runs/ariadne-motion-offer-local-desktop-20261231T141146Z.contrast.log` ("light: 0 failing … dark: 0 failing", 1 of 2 states audited) and `…-mobile-20261231T141314Z.contrast.log` (0 failing in both themes, 1 of 3 states audited). The states not audited were reached by a click, so contrast did not check them. The results agree with `self-judge/README.md`.

- **[supported]** C15: the self-judge crawl is complete.
  Artifact: `/pantheon/scratch/ariadne/motion-intake-1228/offer-page/judge/crawl-2.log` (set `ariadne-motion-offer-local-set-20261231T141146Z` complete, both viewports budget-exhausted, 0 requests refused, `crawl exit 0`).

## Summary

29 supported, 0 failed, 2 absent (AC-4 token half, C9 spill attribution). C8 moved from absent to supported after the logged re-run. Evidence only, no verdict.
