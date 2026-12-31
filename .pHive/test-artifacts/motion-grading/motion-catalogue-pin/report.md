# Test session report: motion-catalogue-pin (epic motion-grading)

Local path. The Multica binding is down, so the tracker and dispatch steps were skipped. There are no devices: this is a Node/TypeScript library. Story and epic status were not written.

## Executive Summary

**Story:** motion-catalogue-pin. Ariadne pins the public catalogue (motion-catalogue-v1) and checks that every option's budget label, and budget.json, match its own UI motion guard.
**Verdict:** PASS
**Date:** 2026-12-30. Branch `motion-catalogue-pin` at 13e6afc (implementation head a8035e6 plus 2 test commits).

| Metric | Value |
|--------|-------|
| Tests executed (targeted) | 33 (27 distinct; the 6 guard tests run twice because the catalogue test imports them) |
| Pass rate | 100% (33/33, 0 skipped) |
| Typecheck | pass |
| Lint | n/a: package.json has no `lint` script (pre-existing) |
| AC coverage | 3/3 |
| Scenario coverage | 20/20 |
| Story metric `motion.catalogue.label_mismatches` | 0 of 179 (target 0) |
| Bugs filed | 0 (H:0 M:0 L:0) |
| Human escalations | 0 |
| Gaps left | 3, all low |

**Recommendations:**
1. Accept for review. Both test additions are pushed (e1f62f8, 13e6afc).
2. Optional follow-up (G2): have `readMotionCatalogue` prefix non-ENOENT read errors with the path. Today a directory gives `Error: EISDIR: illegal operation on a directory, read` with no path in it.
3. Fix the story template's tech_stack: it names `npm run lint`, which this repo does not have.

## Scout

- Framework: `node:test` through tsx (`"test": "node --import tsx --test --test-concurrency=1 'test/**/*.test.ts'"`), with `node:assert/strict`. No jest, vitest or playwright config is relevant here. There is no `.pHive/test-baseline/`, so this context came from a direct scan.
- Relevant tests: `test/motion-catalogue.test.ts` (new) and `test/ui-motion-guard.test.ts` (refactored to `{ rule, message }`, with exported `BUDGET_PROPS`, `MAX_MS`, `MAX_TRAVEL_PX` and `BUDGET_RULES`).
- Code under test: `src/motion/catalogue.ts`, `scripts/motion-catalogue.sh`, `configs/motion-catalogue.json`, `test/fixtures/motion-catalogue/*` and `THIRD_PARTY_NOTICES.md`.
- The guard tests' ui/ copies go to `$TMPDIR` (mkdtemp), so running the targeted tests beside the orchestrator's full suite does not collide.

## Architect: requirement traceability

| AC | Tests (test/motion-catalogue.test.ts) | Mutation probe | Result |
|----|----|----|----|
| AC-1 reader accepts; other kind/schema refused | vendored catalogue accepted…; another kind or schema is refused…; malformed refused…; real code fields…; absent file = not fetched | c-schema, c-kind, c2-budget-kind | PASS |
| AC-2 every limit equal | budget.json limits equal the guard's limits… (tightened); embedded budget equals budget.json; scale range checked by behaviour | b-limit, b2-props, b3-guard-limit, e-limit-* | PASS |
| AC-3 every found rule is in budget.trips | every rule the guard finds…(label_mismatches); a label may name more…; a wrong label is reported… | a-label | PASS |

All 20 spec scenarios map one-to-one to the tests listed in `results.yaml`. Scenario 12 also uses the 6 tests in `ui-motion-guard.test.ts`. Scenario 16 uses the new test plus the script run. Scenario 18 ran here because the fetched copy is present.

### Tests authored (pushed)

- **e1f62f8**: `the script fetches the pinned commit once, checks that the tag peels to it, and leaves nothing when a fetch fails`. Before this, scenario 16 was covered only by the implementer's manual fetch.log. The new test runs offline: the remote is a bare `file://` clone of the host's fetched copy, with an annotated tag `motion-catalogue-v1`. It checks five things:
  - Run 1 fetches. The three paths are present, HEAD is the pin, and no `.fetch-*` folder is left behind.
  - Run 2 prints "(not fetched again)" and leaves `.git/FETCH_HEAD`'s mtime unchanged.
  - A tag moved to another commit is refused with `tag motion-catalogue-v1^{} is <other> … not the pinned commit`.
  - A deleted tag is refused with `is not on`.
  - A pinned commit the remote lacks fails, and `deps/motion-catalogue/` stays empty.

  The test skips, like the byte test, when no fetched copy exists. The byte test now reuses the same `FETCHED` constant.
- **13e6afc**: the limits test also deep-equals every budget.json limit as a whole against the guard's values. Before this, adding a field in both budget files went unnoticed (probes `e-limit-empty-old` and `e-limit-extra-old` passed). Examples are `no-keyframes: {allowed:['spin']}` and `max-duration: {maxMsHover: 500}`. Both now fail.

### Mutation probes (how)

1. For each probe, `mut/tools/setup.sh <name>` builds `/pantheon/scratch/ariadne/motion-intake-1228/catalogue-pin/mut/<name>/repo`. It holds a real copy of `test/` (fixtures included) and symlinks for `src`, `ui`, `scripts`, `configs`, `node_modules`, `package.json`, `tsconfig.json` and `THIRD_PARTY_NOTICES.md`.
2. `mut/tools/edit.mjs` or `edit-both.mjs` changes only the copied fixture. For the `b3` and `d-*` probes, sed edits a copied `ui-motion-guard.test.ts` or a copied `scripts/` instead.
3. Each probe ran `scripts/env.sh node --import tsx --test --test-name-pattern=… test/motion-catalogue.test.ts` from that copy. The worktree's committed files were never edited.

| Probe | Mutation | Caught by (message) |
|---|---|---|
| (a) a-label | fixture copy: `h-viewer-sheet` trips `[max-travel]`→`[]` (fits true); `kit-bounce` without `scale-range` | label test: `budget labels that miss a rule the guard finds…:\n kit-bounce: scale-range\n h-viewer-sheet: max-travel`; also the sha256 and byte tests |
| (b) b-limit | budget.json copy: max-duration `maxMs` 320→300 | limits test `300 !== 320`; embedded-budget test; byte test |
| b2-props | budget.json copy: `properties.allowed` reversed | limits test (deep-equal diff); embedded; byte |
| b3-guard-limit | guard copy: `MAX_TRAVEL_PX = 6` | limits test `6 !== 4` |
| (c) c-schema / c-kind | catalogue.json copy: `schema: 2` / `kind: dostal-motion-options` | file fails at load: `UnsupportedMotionCatalogueError: <path>: unsupported schema 2 (expected 1)` / `unsupported kind …` |
| c2-budget-kind | budget.json copy: kind changed | `UnsupportedMotionBudgetError: <path>: unsupported kind …` |
| d-always-fetch | script copy: skip the existing-folder branch | new fetch test (second run fetched again) and the wrong-checkout test |
| d-no-tag-check | script copy: tag peel comparison disabled | new fetch test (`0 !== 1`: moved tag accepted) |
| d-no-trap | script copy: no cleanup trap | new fetch test (`no folder, finished or not`) |
| e-limit-{empty,extra}-{old,new} | both budget files get an extra limit field | old test: passes (gap); new test: fails |

## Worker: execution

- `scripts/env.sh node --import tsx --test --test-concurrency=1 test/motion-catalogue.test.ts test/ui-motion-guard.test.ts`: 33 pass, 0 fail, 0 skipped, 16.1 s. Before the new tests it was 32/32 pass.
- `scripts/env.sh npm run typecheck`: exit 0.
- `scripts/env.sh npm run lint`: `Missing script: "lint"`. There is nothing to run, and the gap predates this story.
- `scripts/env.sh scripts/motion-catalogue.sh` (second run, online tag check) gave exit 0 and "(not fetched again)". FETCH_HEAD's mtime stayed 16:27:22. `--print` echoed the folder. `ls-remote` shows `motion-catalogue-v1^{}` = f394dc97…. `cmp` shows the fixtures are byte-equal to the fetched files.
- The full suite is the orchestrator's run (scratch `logs/full-suite.txt`), not this one. The two test commits landed while it was running, so it may or may not include them, depending on when it reaches `test/motion-catalogue.test.ts`.

## Inspector: coverage

- Criteria: 3 total, 3 fully covered, each with happy-path and error-state tests and a mutation probe that shows the check has teeth.
- Scenarios: 20/20 covered.
- **Gaps (all low):**
  - G1: scenarios 16 and 18 skip on a host with no fetched copy. This is by spec design, and the skip reason names the script.
  - G2: `readMotionCatalogue` rethrows non-ENOENT errors raw, without the path. Confirmed: a directory gives `Error: EISDIR: illegal operation on a directory, read`. This case is not in the spec.
  - G3: the story's tech_stack names `npm run lint`, but the repo has no lint script.
- Scenario 12's "every existing guard test keeps its pass or fail": all 6 pass now. The "before" side comes from the implementer's recorded capture (`guard-before.*`, `guard-diff.txt`: identical messages and results).

## Sentinel / Triage

No failures, so no bug tickets. Routing: transient 0, story issue 0 (no `markNeedsRework`), human blocker 0. G2 and G3 are low-severity observations for the reviewer, not failures.

## Artifacts

- Results: `.pHive/test-artifacts/motion-grading/motion-catalogue-pin/results.yaml`
- Logs: `.pHive/test-artifacts/motion-grading/motion-catalogue-pin/logs/` (`targeted-tests.txt`, `targeted-tests.before-new-test.txt`, `typecheck.txt`, `lint.txt`, `script-check.txt`)
- Mutation evidence: `.pHive/test-artifacts/motion-grading/motion-catalogue-pin/logs/mutation/` (`summary.txt`, `*.run.txt`, `*.script.diff`, `tools/`)
- Screenshots: none (no UI).
