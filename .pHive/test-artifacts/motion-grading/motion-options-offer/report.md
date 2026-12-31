# Test session report: motion-options-offer (epic motion-grading)

Local path. The Multica binding is down, so the tracker and dispatch steps were skipped. There are no devices: this is a Node/TypeScript library. Story and epic status were not written, and neither was the test.yaml episode marker (the orchestrator writes it after the full suite).

## Executive Summary

**Story:** motion-options-offer. `ariadne motion offer` (beta, CLI) finds which kinds of motion a stored crawl shows and offers N options per kind from the pinned catalogue. The ranking is house defaults first, then picks elsewhere, then panel mean, then liveliness. Private entries are listed apart with "spotted here". It defines the Q8 and Q7 contracts.
**Verdict:** PASS (full suite: see below)
**Date:** 2026-12-30. Branch `motion-options-offer` at 3c0dbcf (implementation head c5d4286, plus 1 test commit).

| Metric | Value |
|--------|-------|
| Story file `test/motion-offer.test.ts` | 116/116 pass, 0 skipped, 86.4 s (lab crawl included) |
| Related files (judge, judge-cta, motion-catalogue, cli-help, motion-contract) | 137/138 pass, 0 fail, 1 skipped (the gated real-package test, by design) |
| Typecheck | pass |
| Lint / build | n/a: package.json has no `lint` or `build` script (pre-existing) |
| Full suite (`scripts/env.sh npm test`, split) | 138/138 files at ae26a6b in split parts (scratch logs/part2-5.txt, rerun-alone.txt, suite-summary.txt): 2658 tests, 2587 pass, 57 fail, 3 skipped; every failure is a known host failure (ui-sandbox* x4 no node 24 on /usr/bin, host-rule env.sh defaults); modes, queue, ui-quality-capture failed only under load and pass alone |
| AC coverage | 7/7 |
| Scenario coverage | 48/48 |
| Story metric `motion.offer.detected_kinds_with_full_set` | **1.0** (6 of 6 detected lab kinds have ten options; target 1.0) |
| Mutation probes | 21 mutations, 27 runs. The committed tests caught 15. 5 survived and are caught after 3c0dbcf. 1 survives (equivalent, G1). |
| Public/private check | clean: the only private id is `hold-to-confirm`, and its only name is invented |
| Bugs filed | 0 (H:0 M:0 L:0) |
| Human escalations | 0 |
| Gaps left | 4, all low |

**Recommendations:**
1. Accept for review once the orchestrator's full suite is in. The test commit 3c0dbcf is pushed.
2. Reviewer: the AC3 headline ("that option is first in its kind") was not proven before 3c0dbcf. The committed house-default tests used rows-lists, and its vendored options have no picks and no panel means. A ranking that put house defaults after picks and panel passed every test. It is pinned now.
3. Optional (G1): if decision O3 must hold for hand-made tools-judge.json files, add a case with one transition listed twice on one screen. Today "count screens" and "count entries" agree on everything the judge writes.

## Scout

- Framework: `node:test` through tsx with `node:assert/strict` (`npm test` = `node --import tsx --test --test-concurrency=1 'test/**/*.test.ts'`). Playwright Chromium runs the in-test crawl of the AC1 lab. There is no jest, vitest or playwright config for root tests. The baseline `.pHive/test-baseline/ariadne/baseline-knowledge.md` is current: same patterns (injected deps, fake checkouts, `finally` cleanup, scenario-titled tests).
- Code under test: `src/motion/{offer,kinds,picks,house-defaults,cli,usage}.ts`, plus additions in `src/motion/catalogue.ts` (pin reader, `pinnedCataloguePath`) and `src/judge/dostal-tools.ts` (`names` from `loadMotion`), and the `src/cli.ts` wiring.
- Tests: `test/motion-offer.test.ts`, one file. AC1 crawls the local `/v2/motion` fixture lab once, because no stored snapshot exists (decision O4). The rest uses synthetic graphs, the vendored catalogue through an injected loader, and fake private checkouts.
- Cross-cutting: `docs/motion-offer.md`, `docs/reference.md` and CHANGELOG changed. No fixture under `test/fixtures/` changed, so the lab is untouched.

## Architect: requirement traceability

| AC | Main tests (test/motion-offer.test.ts) | Probes | Result |
|----|----|----|----|
| AC-1 kinds from stored data; ten each; ask the person | AC1 (metric) lab crawl; 14 field cases; 6 near misses; judge kinds; one status each; samples scrubbed; 3 contrast tests | kinds-adds-instead-of-replaces | PASS |
| AC-2 `--kinds cards --per-kind 5` | cards gets 5 and `--kinds` replaces the offered set; mixed kinds; unknown id is exit 2; per-kind 0/51/-1/2.5/abc/1/50; fewer than asked | kinds-adds-instead-of-replaces | PASS |
| AC-3 house default first; else history, panel, liveliness | first and only preselected; file order; **outranks picks and panel (NEW)**; c,d,e,b,a,f; **calm, lively, playful (NEW)**; 3 picks; byte-equal; house-defaults reader cases | rank-hd-after-picked-and-panel, rank-liveliness-…, rank-panel-none-first, rank-picked-ascending, house-defaults-file-order-lost | PASS |
| AC-4 hold-to-confirm "spotted here: 3" outside the ten | outside 10; outside 5; **counts only that transition's per-screen entries (NEW)**; offered kinds only; spotted 0 with a note; name order; real loadMotion names; no code | private-counted-toward-n, private-listed-under-unoffered-kind, spotted-counts-every-option, spotted-adds-ranked, spotted-counts-screens | PASS |
| AC-5 no checkout: public only, says why | skipped with a reason and no home path; a load failure is a note | — | PASS |
| AC-6 Q7 of another kind or schema refused | UnsupportedMotionPicksError; 23 rule cases; **trips must equal the option's label (NEW)** | q7-kind/schema-not-checked, q7-public/private-outsideBudget-not-checked, q7-trips-label-not-checked | PASS |
| AC-7 no network call | fetch, http(s).request/get, net, tls, child_process and chromium.launch stubbed; run folder and set | network-fetch-in-offer, network-https-get-in-offer | PASS |

All 48 scenarios map to tests (see `results.yaml`). Outlines are split finer than their examples: 14 field cases for 12 examples, 6 near misses for 5, 23 Q7 rules for 18, 8 Q8 rules for 4.

### Tests authored (pushed, 3c0dbcf)

1. `AC3 A house default outranks picks elsewhere, panel means and liveliness (pure, and through the offer)`. On the six-option table, `['f']` gives f,c,d,e,b,a and `['f','a']` gives f,a,c,d,e,b. Through the CLI on solid-buttons, the option that ranks last without the file (never picked) becomes first, ahead of an option picked 4 times, and the rest keep their order. The test asserts both preconditions, so it cannot pass vacuously.
2. `AC3 Liveliness orders calm, lively, playful when picks and panel means tie`. Options p, l, k, l2 give k, l, l2, p.
3. `AC4 "spotted here" counts the screens[].options[] entries for that transition only (not screens, other options or ranked)`. Screens hold [hold, other], [other] and [hold], plus three ranked entries for hold. The expected count is 2.
4. `Q7 A public pick whose trips are not its option's budget label is refused`. The cases are another rule, and the label plus another rule. The reader and the writer both refuse. The same ids in another order are accepted.

### Mutation probes (how)

`logs/mutation/tools/setup.sh <probe>.<old|new>` builds `/pantheon/scratch/ariadne/motion-intake-1228/options-offer/mut/<probe>.<v>/repo`. It holds real copies of `src/` and `test/`, and symlinks for `bin ui scripts configs docs node_modules package.json tsconfig.json THIRD_PARTY_NOTICES.md CHANGELOG.md`. `old` puts back the test file as committed at c5d4286. `edit.mjs` changes the copied source file, and each find must match exactly once. `run.mjs` runs the story file through the copy's `scripts/env.sh`, skipping only the lab crawl test (`--test-skip-pattern='AC1 \(metric\)'`). None of the probed rules runs in the lab test. The worktree was never edited. Controls with no mutation: old 111/111, new 115/115.

| Probe | Mutation | Committed tests (c5d4286) | With 3c0dbcf |
|---|---|---|---|
| rank-hd-after-picked-and-panel | sort keys: picks, panel, then house default | **survived** | caught (outranks test) |
| rank-liveliness-lively-playful-swapped | lively 2, playful 1 | **survived** | caught (liveliness test) |
| rank-panel-none-first | no panel mean sorts first | caught (c,d,e,b,a,f) | — |
| rank-picked-ascending | fewer picks first | caught (2 tests) | — |
| house-defaults-file-order-lost | reader sorts the ids | caught (file's order) | — |
| private-counted-toward-n | slice(perKind − private) | caught (outside 10, outside 5) | — |
| private-listed-under-unoffered-kind | drop `&& offered` | caught | — |
| spotted-counts-every-option | spotted = all judge options | **survived** | caught (spotted test) |
| spotted-adds-ranked | spotted also counts ranked[] | **survived** | caught (spotted test) |
| spotted-counts-screens | spotted = screens holding the id | **survived** | **survived** (equivalent, G1) |
| q7-kind-not-checked / q7-schema-not-checked | Q7 version checks off | caught (AC6) | — |
| q8-kind-not-checked | Q8 kind check off | caught (Q8 reader) | — |
| q7-public-outsideBudget-not-checked | public outsideBudget vs trips off | caught (2 rule cases) | — |
| q7-trips-label-not-checked | trips vs label off | **survived** | caught (label test) |
| q7-private-outsideBudget-not-checked | private must be outsideBudget, off | caught | — |
| network-fetch-in-offer / network-https-get-in-offer | a fetch / `https.get` inside offerCommand | caught (AC7 stubs) | — |
| q8-written-without-0600 / q7-written-without-0600 | writeFileSync instead of writePrivateAtomic | caught (mode 0600) | — |
| kinds-adds-instead-of-replaces | `--kinds` added to the detected kinds | caught (2 AC2 tests) | — |

## Worker: execution

- `scripts/env.sh node --import tsx --test --test-concurrency=1 test/motion-offer.test.ts`: 116 pass, 0 fail, 0 skipped, 86.4 s. The AC1 lab crawl took 80.2 s.
- `scripts/env.sh node --import tsx --test --test-concurrency=1 test/judge.test.ts test/judge-cta.test.ts test/motion-catalogue.test.ts test/cli-help.test.ts test/motion-contract.test.ts`: 137 pass, 0 fail, 1 skipped, 58.5 s. The skip is `real package at the pin` (ARIADNE_DOSTAL_TOOLS_DIR not set). It is gated by design and pre-existing.
- `scripts/env.sh npm run typecheck`: exit 0. tsconfig covers the test file with the new tests.
- `scripts/env.sh npm run lint`: `Missing script: "lint"`. There is nothing to run.
- Metric: `logs/metric/metric.mts` crawls the lab as the test does and prints the parts. 6 kinds are detected (solid-buttons, outline-buttons, text-links, tabs-navigation, rows-lists, page-changes), each with 10 options. dialogs-menus and form-feedback are not-seen, and 13 kinds are ask-the-person. So `motion.offer.detected_kinds_with_full_set` = 6/6 = **1.0**.
- Full suite: 138/138 files at ae26a6b in split parts (scratch logs/part2-5.txt, rerun-alone.txt, suite-summary.txt): 2658 tests, 2587 pass, 57 fail, 3 skipped; every failure is a known host failure (ui-sandbox* x4 no node 24 on /usr/bin, host-rule env.sh defaults); modes, queue, ui-quality-capture failed only under load and pass alone. One `scripts/env.sh npm test` run (load 60-110) reached only file 21 of 138 in an hour, so it was stopped (`logs/full-suite-stopped-at-file21.txt`) and the 138 files were split into parts, one `node --import tsx --test --test-concurrency=1 <file>` per file, with the pretest/posttest checks around each part (`logs/run-part.sh`, file lists `part*-files.txt`). `check-sandbox-home` reports `.config` and `.local` in the shared sandbox HOME, dated 2026-12-09 and 2026-12-18 (before this run; the motion-catalogue-pin lane logged the same). `check-tmp-spill`: no new entries. `test/motion-offer.test.ts` at ae26a6b: 124/124.

## Inspector: coverage

- Criteria: 7 total, 7 fully covered. Each has happy-path and edge or error tests, and AC-1, 2, 3, 4, 6 and 7 have probes that show the checks have teeth.
- Scenarios: 48/48 covered.
- **Public/private check (step 4):** I compared the added lines of `git diff origin/dev...HEAD` and 3c0dbcf against the private package's catalogue ids (21), names (21) and CSS custom properties, keyframes and classes (54). I read these from a local private checkout, only to compare, and the lists stayed in scratch. The only match is `hold-to-confirm`, which the public AC names. Its only name is the invented "Invented hold". No private source path or code appears. The artifacts in this folder were checked the same way: 0 private matches and no home paths.
- **Gaps left (all low):**
  - G1: "spotted here" counting screens that hold the transition passes every test. It differs from counting entries (decision O3) only when one screen lists the same transition twice, which the judge does not write.
  - G2: AC1 names a stored `/v2/motion` lab snapshot, but none exists (O4). The test crawls the local fixture lab instead (about 80 s, Chromium). The metric covers the 6 kinds the lab shows.
  - G3: the story's tech_stack names `npm run lint` and `npm run build`. package.json has neither (pre-existing).
  - G4: the real private package is never loaded. The tests use fake modules and a fake on-disk checkout for the real `loadMotion`. The gated real-package judge test skips without `ARIADNE_DOSTAL_TOOLS_DIR`.

## Sentinel / Triage

No test failed, so there are no bug tickets. Routing: transient 0, story issue 0 (no `markNeedsRework`), human blocker 0. The four surviving-mutant gaps were test gaps, not code bugs: the code already did the right thing. They are closed in 3c0dbcf. G1 to G4 are low-severity notes for the reviewer.

## Artifacts

- Results: `.pHive/test-artifacts/motion-grading/motion-options-offer/results.yaml`
- Logs: `.pHive/test-artifacts/motion-grading/motion-options-offer/logs/` (`motion-offer-test.txt`, `related-tests.txt`, `typecheck.txt`, `lint.txt`, `metric/metric.mts`, `metric/metric.txt`)
- Mutation evidence: `.pHive/test-artifacts/motion-grading/motion-options-offer/logs/mutation/` (`summary.txt`, `*.diff`, `tools/`)
- Screenshots: none (no UI).
