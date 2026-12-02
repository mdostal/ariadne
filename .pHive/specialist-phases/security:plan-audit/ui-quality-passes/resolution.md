# Resolution: security:plan-audit findings for ui-quality-passes

- Report resolved: `.pHive/specialist-phases/security:plan-audit/ui-quality-passes/audit.md` (needs_revision; 0 critical, 4 major, 10 moderate, 5 minor; no redesign)
- Date: 2026-12-02
- Scope of this resolution: plan only. Story files under `.pHive/epics/ui-quality-passes/stories/`, `epic.yaml` (one title), `docs/structured-outline.md` (one appended section) and `.pHive/cycle-state/ui-quality-passes.yaml` were edited. No code exists for the stories changed.
- 138 acceptance criteria were added across 27 stories. Each is prefixed `[SEC <finding id>]` and written as Given / When / Then with a test or a command. "AC n" below is the 1-based position in that story's `acceptance_criteria` list. 14 existing criteria were reworded where they contradicted a finding (listed under "Existing story text corrected").
- Every story that gained a criterion also has a `design_decisions` entry for the finding and a `cross_cutting` line with `concern: security`. The seven stories with `security:impl-audit` keep their sidecar; the others say that their review step checks the criteria.
- No `depends_on`, step, size or parallel marker changed. `epic.yaml` was regenerated and agrees with the stories; the validator passes (see the end).
- `epic-base-and-timing` and `e2e-per-lane-ports` are being built and were not edited. No finding adds a criterion to either.

## Findings

| finding id | severity | story file(s) | AC ids added | status |
|---|---|---|---|---|
| MAJ-1 | major | `simman-pr2-read-only`, `simman-pr3-report-evidence`, `proof-grade-home`, `capture-route-views` | simman-pr2-read-only AC 10, 11; simman-pr3-report-evidence AC 15; proof-grade-home AC 14, 15; capture-route-views AC 13 | applied |
| MAJ-2 | major | `sandbox-start-fail-closed`, `proof-grade-home`, `capture-route-views`, `sandbox-seed-freeze`, `perf-scripts-restore`; placed by the planner: `simman-pr2-read-only`, `sandbox-viewer-guide`, `calibration-set`, `calibration-run`, `perf-baseline-budgets` | sandbox-start-fail-closed AC 15, 16, 17; proof-grade-home AC 16, 17; capture-route-views AC 14, 15; sandbox-seed-freeze AC 12, 13; perf-scripts-restore AC 10; simman-pr2-read-only AC 12; sandbox-viewer-guide AC 11; calibration-set AC 12; calibration-run AC 18; perf-baseline-budgets AC 11; text only (no new AC): `seed-worst-case-fixture`, `mobile-projects-harness` | applied |
| MAJ-3 | major | `simman-branch-proto-judge`, `simman-pr5-judge-stored-image`, `proof-grade-home`, `simman-pr1-provider-fix`, `simman-pr4-provider-shape-judge-role` | simman-branch-proto-judge AC 8, 9, 10; simman-pr5-judge-stored-image AC 15, 16, 17; proof-grade-home AC 18, 19; simman-pr1-provider-fix AC 10; simman-pr4-provider-shape-judge-role AC 11 | applied |
| MAJ-4 | major | `proof-grade-home`, `simman-pr5-judge-stored-image`, `calibration-run`, `baseline-first-grade`, `regrade-round-1`, `final-grade-scorecard` | proof-grade-home AC 20, 21, 22, 23, 24; simman-pr5-judge-stored-image AC 18; calibration-run AC 16, 17; baseline-first-grade AC 13, 14; regrade-round-1 AC 13, 14; final-grade-scorecard AC 15, 16; C14 block replaced in 13 stories (no new AC in `roster-full-act-scenarios`, `scorecard-builder`, `simman-pr6-look-step`, `simman-pr7-personas` for this finding) | applied; the provider-side budget is an owner decision recorded as open |
| MOD-1 | moderate | `proof-grade-home` | proof-grade-home AC 25, 26, 27 | applied |
| MOD-2 | moderate | `simman-pr3-report-evidence`, `proof-grade-home`; residual recorded in `simman-pr1-provider-fix`, `simman-pr2-read-only` | simman-pr3-report-evidence AC 16; proof-grade-home AC 28; simman-pr1-provider-fix AC 11; simman-pr2-read-only AC 13 | applied |
| MOD-3 | moderate | `proof-grade-home`, `simman-branch-proto-judge`, the seven PR stories, `capture-route-views` | proof-grade-home AC 29, 30, 31, 32; simman-branch-proto-judge AC 15; simman-pr1-provider-fix AC 12; simman-pr2-read-only AC 14; simman-pr3-report-evidence AC 19; simman-pr4-provider-shape-judge-role AC 12; simman-pr5-judge-stored-image AC 21; simman-pr6-look-step AC 10; simman-pr7-personas AC 11; capture-route-views AC 16 | applied |
| MOD-4 | moderate | `proof-grade-home`, `simman-pr7-personas` | proof-grade-home AC 33, 34; simman-pr7-personas AC 10 | applied |
| MOD-5 | moderate | `fix-round-1-intake`, `fix-round-2-intake`, `simman-pr5-judge-stored-image`, `simman-pr3-report-evidence`; placed by the planner: `scorecard-builder` | fix-round-1-intake AC 14, 15, 16, 17; fix-round-2-intake AC 14, 15, 16, 17; simman-pr5-judge-stored-image AC 19; simman-pr3-report-evidence AC 17; scorecard-builder AC 14 | applied |
| MOD-6 | moderate | `calibration-set`, `calibration-run`, `baseline-first-grade`, `regrade-round-1`, `final-grade-scorecard` | calibration-set AC 3 (rewritten, tagged); calibration-run AC 14, 15; baseline-first-grade AC 15; regrade-round-1 AC 15; final-grade-scorecard AC 17; `simman-pr5-judge-stored-image` keeps its fake-provider case (its AC 14, unchanged) | applied |
| MOD-7 | moderate | `simman-branch-proto-judge`, the seven PR stories, `proof-grade-home` (the owner entry) | simman-branch-proto-judge AC 11, 12; simman-pr1-provider-fix AC 13; simman-pr2-read-only AC 15; simman-pr3-report-evidence AC 20; simman-pr4-provider-shape-judge-role AC 13; simman-pr5-judge-stored-image AC 22; simman-pr6-look-step AC 11; simman-pr7-personas AC 12; proof-grade-home AC 39 | applied; the tag ruleset and protected publish environment are an owner decision recorded as open |
| MOD-8 | moderate | `simman-branch-proto-judge`, the seven PR stories | simman-branch-proto-judge AC 13, 14; simman-pr1-provider-fix AC 14, 15; simman-pr2-read-only AC 16, 17; simman-pr3-report-evidence AC 21, 22; simman-pr4-provider-shape-judge-role AC 14, 15; simman-pr5-judge-stored-image AC 23, 24; simman-pr6-look-step AC 12, 13; simman-pr7-personas AC 13, 14 | applied |
| MOD-9 | moderate | `proof-grade-home`, `capture-route-views`, `simman-pr5-judge-stored-image` | proof-grade-home AC 35, 36; capture-route-views AC 17; simman-pr5-judge-stored-image AC 20 | applied |
| MOD-10 | moderate | `sandbox-start-fail-closed`, `sandbox-viewer-guide`, `proof-grade-home` | sandbox-start-fail-closed AC 18, 19, 20; sandbox-viewer-guide AC 10; proof-grade-home AC 37 | applied |
| MIN-1 | minor | `sandbox-start-fail-closed`, `proof-grade-home`, `simman-pr3-report-evidence`; placed by the planner: `capture-route-views` | sandbox-start-fail-closed AC 21; proof-grade-home AC 38; simman-pr3-report-evidence AC 18; capture-route-views AC 18 | applied |
| MIN-2 | minor | `sandbox-start-fail-closed`, `sandbox-seed-freeze` | sandbox-start-fail-closed AC 22; sandbox-seed-freeze AC 14 | applied |
| MIN-3 | minor | `view-manifest` | view-manifest AC 10 | applied |
| MIN-4 | minor | `perf-scripts-restore`, `perf-baseline-budgets`; placed by the planner: `mobile-projects-harness`, `visual-qa-report`, `design-review-polish-audit`, `fix-round-1-intake`, `fix-round-2-intake` | perf-scripts-restore AC 11; perf-baseline-budgets AC 12; mobile-projects-harness AC 13; visual-qa-report AC 5; design-review-polish-audit AC 7; fix-round-1-intake AC 17; fix-round-2-intake AC 17 | applied |
| MIN-5 | minor | the seven PR stories, `proof-grade-home` (the owner entry) | simman-pr1-provider-fix AC 16; simman-pr2-read-only AC 18; simman-pr3-report-evidence AC 23; simman-pr4-provider-shape-judge-role AC 16; simman-pr5-judge-stored-image AC 25; simman-pr6-look-step AC 14; simman-pr7-personas AC 15; proof-grade-home AC 39 | applied for the PR-text rule; the advisory is an owner decision recorded as open |

Criteria added per story: proof-grade-home 26; simman-pr5-judge-stored-image 11; simman-pr2-read-only 9; simman-pr3-report-evidence 9; sandbox-start-fail-closed 8; simman-branch-proto-judge 8; simman-pr1-provider-fix 7; capture-route-views 6; simman-pr4-provider-shape-judge-role 6; simman-pr7-personas 6; calibration-run 5; simman-pr6-look-step 5; fix-round-1-intake 4; fix-round-2-intake 4; baseline-first-grade 3; regrade-round-1 3; final-grade-scorecard 3; sandbox-seed-freeze 3; sandbox-viewer-guide 2; perf-scripts-restore 2; perf-baseline-budgets 2; calibration-set 1; scorecard-builder 1; view-manifest 1; mobile-projects-harness 1; visual-qa-report 1; design-review-polish-audit 1.

## Owner decisions recorded as open

These are the audit's "owner action, not an AC" items. `docs/ui-quality/owner-decisions.md` is created by `proof-grade-home` (AC 39) with one entry for each; `epic-base-and-timing` was already being built, so the file could not be given to it. Until that file exists, this section is the record.

| decision | from | state | what it gates |
|---|---|---|---|
| A budget or quota on the provider side, or a key used only by this plan | MAJ-4 | open | Only the first model call: `proof-grade-home` AC 24 stops the story and reports before it resolves a key until the owner's answer is in the file. "Proceed on the local controls" is an answer. The local controls (AC 20 to 23) are required whatever the answer is, and `proof.md` records which answer applied. |
| An advisory for the weaknesses the audit names in published SimMan (MOD-2, MOD-3, MOD-4) | MIN-5 | open | Nothing. The PR-text rule (the `[SEC MIN-5]` criterion of each PR story) applies regardless. |
| A tag ruleset for `v*` on `firefly-events/simman` and a protected environment on its publish job | MOD-7 | open | Nothing. The pre-push hook and the public-content check are required regardless. |

One default the owner may lift, not a decision that is waited for: `simman-public-check.ts` refuses the word `ariadne` in any case in anything pushed to SimMan (MOD-8).

## Contract changes

| contract | change | owner story | where it is written |
|---|---|---|---|
| C6, sandbox state file | New field `content_sha256` (64 hexadecimal characters on a fixture instance, null on a local-real one), computed by `start` after the script itself populated the instance. `start` populates a fixture instance itself and has no option that names a source folder for one. `start --data local-real` needs `--mode perf` and `--source <folder>` and writes the marker file `<instance>/REAL-DATA`. Consumers refuse on the marker, on a hash mismatch, and on a `seed_id` other than the line committed in `scenarios/ui-quality/seed.id`. | `sandbox-start-fail-closed` | its C6 design decision and AC 8, 15 to 17; the field list inlined in `mobile-projects-harness`; the C6 text of `perf-scripts-restore`, `perf-baseline-budgets` and `simman-pr2-read-only` |
| C14, spend ledger | The ledger that is summed is the host file `/pantheon/shared/ariadne/ui-quality/spend-ledger.jsonl` (mode 0600, append only, outside every worktree). `docs/ui-quality/spend-ledger.jsonl` is a committed copy written at each story's end. Lines gain `session_id` and `phase` (reserved or settled). A run reserves its worst case before its first call and settles after; the sum is every settled line plus every unsettled reservation. The runner meters inside a session. The ceiling and the maximum cost per call come from one committed file, `scenarios/ui-quality/spend-limits.json`, and from no flag or environment variable. An estimated line is never zero when it has calls. A re-judge happens at most once, under a new reservation. | `proof-grade-home` | its C14 design decision and AC 8, 11, 20 to 23; the C14 block of `baseline-first-grade`, `calibration-run`, `final-grade-scorecard`, `regrade-round-1`, `roster-full-act-scenarios`, `scorecard-builder` and the seven PR stories |
| SimMan PR 2, origin allowlist | `simman run --allow-origin <origin>` (repeatable): a request to an unlisted origin is aborted in routing and in the redirect guard and listed in `blocked[]`; a page or popup on another origin is closed. Every Ariadne wrapper passes exactly the instance's origins from that pin on. | `simman-pr2-read-only` | its AC 10, 11 and file list; wrappers: `proof-grade-home` AC 14, `capture-route-views` AC 13 |
| C5, run report and capture index | The run report gains the step field `page_origin` (scheme, host and port; no path, no query), and console and page-error entries are bounded and cleaned. The capture index gains `content_sha256` beside `seed_id`. | `simman-pr3-report-evidence`, `capture-route-views` | simman-pr3-report-evidence AC 2, 15, 17 and its C5 block; capture-route-views AC 15 |
| C4, judge report | No new key. The key sets are exact; `usage.output_tokens` includes thinking tokens; `usage.calls + usage.retries` is at most `asks` x 4; `text` and `region` follow the character rule; of `--context` only `size`, `scroll_stop` and `condition` can change the prompt. | `simman-pr5-judge-stored-image` | its C4 block and AC 17 to 20 |
| C10, calibration set | Three injection pairs instead of one; the token of the second is recorded on its entry as `token`; the pairs decide a judge's eligibility. | `calibration-set`, `calibration-run` | calibration-set AC 3; calibration-run AC 14, 15 |

## New files the criteria need

| file | created by | for |
|---|---|---|
| `/pantheon/shared/ariadne/ui-quality/spend-ledger.jsonl` (host, not in the repository) | `proof-grade-home` | MAJ-4 |
| `scenarios/ui-quality/spend-limits.json` | `proof-grade-home` | MAJ-4 |
| `docs/ui-quality/owner-decisions.md` | `proof-grade-home` | MAJ-4, MOD-7, MIN-5 |
| `test/ui-quality-scenario-lint.test.ts` | `proof-grade-home` | MOD-4 |
| `scenarios/ui-quality/page-text-deny.txt` | `proof-grade-home` | MOD-9 |
| `scripts/ui-quality/simman-public-check.ts`, `scripts/ui-quality/simman-pre-push.sh`, `test/ui-quality-simman-public.test.ts` | `simman-branch-proto-judge` | MOD-8, MOD-7 |
| `scenarios/ui-quality/seed.id` | `sandbox-seed-freeze` | MAJ-2 |
| `scenarios/ui-quality/fix-story-template.yaml`, `scenarios/ui-quality/protected-paths.txt`, `test/ui-quality-intake-guards.test.ts` (and an edit to `scripts/ui-quality/findings.ts`) | `fix-round-1-intake` | MOD-5 |

The host ledger is listed only in `proof-grade-home`'s `files_to_modify`. It is outside every worktree, so it cannot clash in a merge, and the other stories keep their `shared_append` entry for the committed copy.

## Existing story text corrected

- MAJ-2: `sandbox-start-fail-closed` AC 6 (local-real needs `--source`) and AC 8 (`content_sha256` in the field list); `proof-grade-home` AC 4 (`start` populates the instance; the story runs no generator); `perf-scripts-restore` AC 3 (the flayr copy enters through `--source`); `seed-worst-case-fixture` AC 7 and its test step (`start` already ran make-runs.ts; the generator then runs into the instance, which no wrapper will accept afterwards).
- MAJ-3: `proof-grade-home` AC 2 keeps its first half; its canary test with a well-behaved stand-in is replaced by AC 18, where the stand-in leaks on purpose.
- MAJ-4: `proof-grade-home` AC 8, 10 and 11 (host ledger, reserve and settle, the limits file, the new line fields); the design decision that let `ledger.ts` accept a ceiling override and take a projected cost from the caller is replaced. `baseline-first-grade` AC 2 (re-judged at most once).
- MAJ-1: `simman-pr3-report-evidence` AC 2 names `page_origin` among the step keys.
- MOD-3: `npm --prefix <worktree> ci` reads `ci --ignore-scripts` in all eight SimMan stories (`simman-branch-proto-judge` AC 6 and the test steps).
- MOD-6: `calibration-set`'s title, description, AC 3, C10 text, one decision and one risk say three pairs; `calibration-run` AC 3, its description and its eligibility decision follow. The title change is the one line that differs in `epic.yaml`.
- MOD-7: `simman-branch-proto-judge`'s integrate step pushes with the refspec in full after the hook and the check, not with a plain `git push`.
- Prose that says "a ledger line is appended to docs/ui-quality/spend-ledger.jsonl" was not rewritten sentence by sentence. Each story's C14 block now ends with the rule for reading it: the settled line, in the host ledger, after its reservation; the committed file is the copy.

## Rulings the stories asked for (audit section of that name)

| ruling | where it is recorded |
|---|---|
| 1. The home rule: the story's reading stands | `sandbox-start-fail-closed`, the risk on the two readings |
| 2. `--port N` stays inside 3310 to 3399 | `sandbox-start-fail-closed`, the `--port` decision |
| 3. Console text in the run report is bounded, cleaned and redacted | `simman-pr3-report-evidence` AC 17, its C5 block and its console risk |
| 4. The quoting test compares strings of 16 characters or more, whitespace collapsed, case ignored | `fix-round-1-intake`, the quoting-test decision (`fix-round-2-intake` uses the same test) |

## Decisions taken while applying the audit (the orchestrator or the owner may overrule before the story starts)

- **Where MAJ-2's label rule meets data that `start` did not write.** Three stories write into an instance after `start` or serve a set `start` cannot generate. (a) `simman-pr2-read-only`'s smoke run writes one running-job file: the smoke script verifies the marker and hash first and then exempts exactly that file (its AC 12). (b) `perf-baseline-budgets` serves the 10x set and `synthetic-5000`: they enter through `--data local-real --source`, so their instances carry the `local-real` label and the marker although the data is synthetic (its AC 11). (c) `seed-worst-case-fixture`'s check instance no longer matches its hash once the generator has run; that instance is used only by the story's own check. The audit addressed none of the three.
- **Calibration images.** They reach the hosted model like captured ones, so `make-calibration.ts` checks its instance as the wrappers do (`calibration-set` AC 12) and `judge-session.ts` re-hashes each image against `set.yaml` before upload (`calibration-run` AC 18). The audit states this for a capture index only.
- **`simman-pr2-read-only`'s smoke run holds a key and clicks before PR 3 exists.** The audit's MOD-2 criterion for `proof-grade-home` says a keyed run before the PR 3 pin holds only `goto` and `capture`; PR 2's own truth needs a Cancel press. The proof-grade-home criterion is scoped to that story's run (AC 28) and to PR 1's (its AC 11); PR 2 records the residual and runs under `--read-only` and `--allow-origin` (its AC 13).
- **`findings.ts`'s character rule sits in `scorecard-builder`** (AC 14), which writes the validator; the two intake stories test it on real records (their AC 16). `fix-round-1-intake` now also modifies `findings.ts` for the placeholder renderer and the serializer writers.
- **MIN-4's third clause** (agents see fixture capture roots only) is placed on the stories that start those agents: `visual-qa-report`, `design-review-polish-audit` and the two intake stories. `visual-qa-mobile` was not edited: its capture runner already refuses a non-fixture instance and its index is written `data: fixture`. The `perf` project's trace, screenshot and video settings are placed on `mobile-projects-harness`, which writes that config.
- **Names the audit left open:** `scenarios/ui-quality/spend-limits.json` with `ceiling_usd` and `max_cost_per_call_usd`; the canary test's fixed name `judge canary: the key reaches no output`; `node_modules/.uiq-package-lock.sha256` for the lock-file hash (inside `node_modules/` so the ignored-files check still lists only that folder); the placeholder URL `http://127.0.0.1:__LISTENER_PORT__/` in the PR 2 smoke scenario; the hook's source kept in Ariadne and installed into SimMan's common git directory; the `vision`-step allowlist of the scenario lint fixed up front (the PR 4 smoke file and the five act scenarios) so that later stories do not edit the test.
- **How the wrapper knows the pinned SimMan has `--allow-origin`:** from its usage text, not from a list of SHAs (`proof-grade-home` AC 14).
- **Metering grain.** The runner meters after each `simman judge` invocation, which is the finest grain it sees; `simman-pr5-judge-stored-image` AC 18 bounds one invocation.
- **MIN-5's record.** The audit asks for the owner's decision "in Ariadne's `.pHive/`"; the planner ruled it goes to `docs/ui-quality/owner-decisions.md`. This file's section above is the `.pHive/` record until `proof-grade-home` creates that document.

## Points for the orchestrator

- `proof-grade-home` is sized medium in the outline and now holds 39 criteria and 14 files. Its size was not changed, because the outline's index fixes it. A risk entry in the story tells the builder to report rather than trim a criterion.
- A reservation is four times a session's projected calls at the committed maximum cost per call. A large session can therefore be refused although its projected cost fits under USD 100. `calibration-run` AC 17 puts each remaining session's worst case beside the headroom in `calibration.md`, so this is seen at checkpoint C2.
- Each fixture `start` in Step 1 runs the fixture generator (a browser crawl of the fixture app) until `sandbox-seed-freeze` replaces it with a copy of the frozen seed.
- The first push (`simman-branch-proto-judge`) happens before `proof-grade-home` creates `owner-decisions.md`. The two publication decisions do not gate it.
- The index writer's header carried an older `planned_base_ref` line than the committed `epic.yaml`. The writer at `/pantheon/scratch/ariadne/plan-ui-quality/validate/write_epic_index.py` was brought in line with the committed line, so regenerating no longer reverts the reconciliation note.

## Must be in place before the first model call (audit list; the first model call is in proof-grade-home)

| # | item | enforced by |
|---|---|---|
| 1 | `sandbox-start-fail-closed` done with: the instance populated by `start`, `content_sha256`, `--source` and the `REAL-DATA` marker (MAJ-2); `stop` verifies process identity and every listener is on 127.0.0.1 (MOD-10); umask 077 and modes (MIN-1); the arbitrary-name canary (MIN-2) | sandbox-start-fail-closed AC 15, 16, 17; AC 18, 19, 20; AC 21; AC 22. `proof-grade-home` depends on that story. |
| 2 | `judge-session.ts` and `simman-smoke.ts` refuse on the marker and on a content-hash mismatch, before key resolution | proof-grade-home AC 16 (and AC 9, the label refusals) |
| 3 | The prototype judge has the named canary test, sends the key only in a header to a fixed https host, and the smoke procedure fails if that test did not run | simman-branch-proto-judge AC 8, 9; proof-grade-home AC 19 |
| 4 | The runner keeps the child's output in 0600 files, searches everything the session wrote for the key value, and fails closed on a hit | proof-grade-home AC 18 |
| 5 | The judging child's environment is an allowlist with one key variable; the key is in no argument vector; no vault form writes the value to a file or a terminal; core dumps are off | proof-grade-home AC 25, 26, 27 |
| 6 | The ledger reserves before the first call and settles after; the runner meters inside the session; the summed ledger is one host path outside every worktree; the ceiling comes from one committed file; an estimated line is never zero | proof-grade-home AC 20; AC 21; AC 22; AC 23 |
| 7 | The pin check sees ignored files, SimMan runs from an empty working directory, and `node_modules` came from `npm ci --ignore-scripts` at the pinned SHA | proof-grade-home AC 29; AC 30; AC 31 (AC 32 for the pin move) |
| 8 | The scenario lint holds, and the proof scenario is a relative `goto` and a `capture` only | proof-grade-home AC 33, 28 (and AC 5) |
| 9 | `proof.md` records the provider's terms and the key's tier before the call, and the page text of the proof image passed the deny list | proof-grade-home AC 35; AC 36 |
| 10 | Owner: a budget or quota on the provider side, preferably on a key used only by this plan | owner decision recorded as open; proof-grade-home AC 24 stops the story before the first model call until the owner's answer is recorded, and AC 39 creates the record |

Not needed for the first call, but before the first run that clicks or holds a key in a browser:

| item | enforced by |
|---|---|
| The origin allowlist of MAJ-1, used from PR 2's own smoke run on | simman-pr2-read-only AC 10, 11; wrappers: proof-grade-home AC 14, 15; capture-route-views AC 13 |
| The browser environment rule of MOD-2 | simman-pr3-report-evidence AC 16; until then the residual is recorded: proof-grade-home AC 28, simman-pr1-provider-fix AC 11, simman-pr2-read-only AC 13 |

## Must be in place before anything is pushed to the public repository (audit list; the first push is in simman-branch-proto-judge)

| # | item | enforced by |
|---|---|---|
| 1 | The criteria of MAJ-3, MOD-7 and MOD-8 are in `simman-branch-proto-judge`, and the public-repository criteria are in each of the seven PR stories | simman-branch-proto-judge AC 8 to 14; in each PR story the criteria tagged MOD-3, MOD-7, MOD-8 (two) and MIN-5: simman-pr1-provider-fix AC 12 to 16; simman-pr2-read-only AC 14 to 18; simman-pr3-report-evidence AC 19 to 23; simman-pr4-provider-shape-judge-role AC 12 to 16; simman-pr5-judge-stored-image AC 21 to 25; simman-pr6-look-step AC 10 to 14; simman-pr7-personas AC 11 to 15 |
| 2 | A pre-push hook in the SimMan repository refuses every tag ref and every push to `main`; pushes name their full refspec; the hook is tested against a local bare clone | simman-branch-proto-judge AC 11 |
| 3 | `version` in package.json stays `0.2.0`; the remote tag list is read before and after each push | simman-branch-proto-judge AC 12 (and AC 2); the MOD-7 criterion of each PR story |
| 4 | `scripts/ui-quality/simman-public-check.ts` exists in Ariadne with its planted-string test, and runs on the outgoing range before every push and on the body file before every PR is created or edited | simman-branch-proto-judge AC 13, 14; the first MOD-8 criterion of each PR story |
| 5 | The prototype's diff is the three named files only, with inline generic fixtures, no image, no change to dependencies, `files`, `bin` or `scripts`, and nothing added under `scenarios/` or `docs/` | simman-branch-proto-judge AC 15 (and AC 7) |
| 6 | The prototype's provider call follows the header-only, fixed-host rule and carries the canary test | simman-branch-proto-judge AC 8, 9 (AC 10 for the output's key set) |
| 7 | The owner's decision on an advisory for the weaknesses named in MIN-5 is recorded | owner decision recorded as open, in the section above and, once `proof-grade-home` has run, in `docs/ui-quality/owner-decisions.md` (proof-grade-home AC 39); the MIN-5 criterion of each PR story reads the entry before `gh pr create` |
| 8 | Owner, recommended: a tag ruleset for `v*` and a protected environment on the publish job | owner decision recorded as open; items 2 and 3 are required regardless |

## Not applied

- Nothing was left unplaced: each of the 19 findings has at least one criterion in a story.
- `epic-base-and-timing` and `e2e-per-lane-ports`: no criterion lands on either, and neither file was edited.
- The body of the outline (its C5, C6 and C14 definitions and the per-story acceptance lines) was not rewritten. The appended section "Security plan audit (2026-12-02)" records the changes, and where the outline and a story differ on them the story is right. Quotations of the outline inside stories' `references` are unchanged for the same reason.
- `visual-qa-mobile` and `stretch-self-complexity` were not edited (see MIN-4 above; the stretch story makes no model call).

## Validation

`python3 /pantheon/scratch/ariadne/plan-ui-quality/validate/validate_stories.py` after the edits and after `write_epic_index.py`: exit 0, 63 of 63 stories on every hard check (parse, required fields, dependencies and cycle, agreement with the outline's index, parallel fields, shared-append marks, the three disjointness checks, the metric block, the security sidecar, the agent-ready points, and `epic.yaml` against the stories). The two soft notes are the ones present before this resolution: `requires_phase` on the two Step 1 sandbox stories, and three stories over the advisory file count (`hive-wiring-and-guards`, `polish-non-motion`, `view-manifest`).

Plan-level resolution: every major finding has acceptance criteria in its owning stories, and execution of `sandbox-start-fail-closed`, `simman-branch-proto-judge` and `proof-grade-home` may begin without a second audit, as the report says. The `security:impl-audit` sidecars check each criterion against the code.
