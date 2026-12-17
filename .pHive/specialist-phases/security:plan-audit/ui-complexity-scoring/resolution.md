# Resolution: security:plan-audit findings for ui-complexity-scoring (Epic 1)

- Verdict resolved: `.pHive/specialist-phases/security:plan-audit/ui-complexity-scoring/verdict.md` (needs_revision; 2 major, 9 moderate, 4 minor), detail in `security-critique.md` beside it
- Date: 2026-11-20
- Scope of this resolution: plan only. Story YAMLs under `.pHive/epics/ui-complexity-scoring/stories/` and `.pHive/epics/ariadne-calibration/epic.yaml` were edited; no code exists yet.
- Every acceptance criterion added or rewritten for a finding is prefixed `[SEC <finding-id>]` in its story (66 in total). "AC n" below is the 1-based position in that story's `acceptance_criteria` list. Each touched story also has a `cross_cutting` entry with `concern: security`.
- No story-level `depends_on` changed: every ordering the fixes rely on already holds through existing dependencies (host-rule-env before every writer; ui-scaffold-guards and ui-read-lib-bridge before every view; crawl-run-queue and crawl-mode-full before flayr-signed-out-full-chunks).

## Findings

| finding id | severity | story file(s) | AC ids added | status |
|---|---|---|---|---|
| MAJ-1 | major | `ui-graph-view.yaml`, `ui-scaffold-guards.yaml`, `ui-state-detail.yaml` | ui-graph-view AC 10; ui-scaffold-guards AC 11, 12; ui-state-detail AC 10 | resolved-in-plan |
| MAJ-2 | major | `ui-scaffold-guards.yaml` | ui-scaffold-guards AC 13, 14 | resolved-in-plan |
| MOD-1 | moderate | `ui-app-overview.yaml`, `ui-features-view.yaml`, `ui-flows.yaml`, `ui-graph-view.yaml`, `ui-read-lib-bridge.yaml`, `ui-scaffold-guards.yaml`, `ui-state-detail.yaml`, `ui-states-table.yaml`, `ui-suggestions-panel.yaml`, `ui-viewport-compare.yaml`, `ui-viewport-switcher.yaml` | ui-app-overview AC 9; ui-features-view AC 10; ui-flows AC 10; ui-graph-view AC 9; ui-read-lib-bridge AC 8; ui-scaffold-guards AC 15; ui-state-detail AC 9; ui-states-table AC 12; ui-suggestions-panel AC 9; ui-viewport-compare AC 9; ui-viewport-switcher AC 9 | resolved-in-plan |
| MOD-2 | moderate | `flows-accept-cli.yaml`, `target-overlay-cli.yaml`, `ui-crawl-progress.yaml`, `ui-measure-action.yaml`, `ui-priorities-editor.yaml`, `ui-scaffold-guards.yaml`, `ui-suggestions-panel.yaml` | flows-accept-cli AC 11; target-overlay-cli AC 11; ui-crawl-progress AC 4, 5; ui-measure-action AC 9; ui-priorities-editor AC 2, 3, 10, 11; ui-scaffold-guards AC 16; ui-suggestions-panel AC 2, 3 | resolved-in-plan |
| MOD-3 | moderate | `ui-crawl-progress.yaml`, `ui-scaffold-guards.yaml` | ui-crawl-progress AC 11; ui-scaffold-guards AC 17 | resolved-in-plan |
| MOD-4 | moderate | `feature-inventory.yaml`, `flows-accept-cli.yaml`, `host-rule-env.yaml`, `metric-tree-rollup.yaml`, `read-lib-core.yaml`, `target-overlay-cli.yaml`, `ui-crawl-progress.yaml`, `ui-scaffold-guards.yaml`, `ui-states-table.yaml`, `ui-viewport-switcher.yaml` | feature-inventory AC 10; flows-accept-cli AC 12; host-rule-env AC 9; metric-tree-rollup AC 11; read-lib-core AC 8; target-overlay-cli AC 14; ui-crawl-progress AC 13; ui-scaffold-guards AC 18; ui-states-table AC 13; ui-viewport-switcher AC 10 | resolved-in-plan |
| MOD-5 | moderate | `crawl-run-queue.yaml`, `host-rule-env.yaml`, `screenshot-capture.yaml`, `target-overlay-cli.yaml` | crawl-run-queue AC 11; host-rule-env AC 10; screenshot-capture AC 9; text/decision only (no new AC): target-overlay-cli | resolved-in-plan |
| MOD-6 | moderate | `screenshot-capture.yaml` | screenshot-capture AC 10, 11, 12 | resolved-in-plan |
| MOD-7 | moderate | `crawl-mode-full.yaml`, `crawl-run-queue.yaml`, `ui-crawl-progress.yaml`, `ui-measure-action.yaml` | crawl-mode-full AC 11; crawl-run-queue AC 12; ui-crawl-progress AC 12; ui-measure-action AC 10 | resolved-in-plan |
| MOD-8 | moderate | `cogulator-engine-b-spike.yaml`, `ui-scaffold-guards.yaml` | cogulator-engine-b-spike AC 7; ui-scaffold-guards AC 19 | resolved-in-plan |
| MOD-9 | moderate | `flow-suggester.yaml`, `statematcher-flow-config.yaml`, `target-overlay-cli.yaml`, `ui-priorities-editor.yaml` | flow-suggester AC 11; statematcher-flow-config AC 11; target-overlay-cli AC 12; text/decision only (no new AC): ui-priorities-editor | resolved-in-plan |
| MIN-1 | minor | `breakpoints-auto.yaml`, `robots-txt-respect.yaml` | breakpoints-auto AC 9; robots-txt-respect AC 9 | resolved-in-plan |
| MIN-2 | minor | `crawl-run-queue.yaml`, `target-overlay-cli.yaml`, `flows-accept-cli.yaml`, `ui-measure-action.yaml` | crawl-run-queue AC 13; target-overlay-cli AC 13; text/decision only (no new AC): flows-accept-cli, ui-measure-action | resolved-in-plan |
| MIN-3 | minor | `ui-measure-action.yaml`, `ui-scaffold-guards.yaml` | ui-measure-action AC 11; ui-scaffold-guards AC 20 | resolved-in-plan |
| MIN-4 | minor | `ui-design-pass.yaml`, `ui-scaffold-guards.yaml` | ui-design-pass AC 6, 7; ui-scaffold-guards AC 21, 22 | resolved-in-plan |

## Existing story text corrected

- MOD-2: `ui-priorities-editor` no longer pins `'--weight', '-20'` as two tokens or a positional id without `--`; its two argv ACs are rewritten (AC 2, 3). `target-overlay-cli` AC 2 uses `--weight=-5 --source=ui`. The pinned argv ACs of `ui-suggestions-panel` (AC 2, 3) and `ui-crawl-progress` (AC 4, 5) and the cancel argv in `ui-scaffold-guards` use `--name=value` tokens and `--` before positionals. `ui-measure-action` pins `['measure','--background','--json','--','<id>']`.
- MOD-2: `ui-scaffold-guards` spawns the absolute `ARIADNE_BIN` instead of resolving `ariadne` through PATH; the allowlist is (subcommand, verb) pairs, not first arguments.
- MOD-3: `ui-crawl-progress` refreshes through a GET re-render (`router.refresh()`) only; the words 'server action' are gone.
- MOD-4: `target-overlay-cli` uses the shared slug rule `^[a-z0-9][a-z0-9-]{0,63}$` instead of its own unbounded regex; `ui-measure-action`'s id regex forbids a leading '-' or '.'.
- MOD-6: `screenshot-capture` config shape is `{ enabled, maskSelectors, maxHeightPx }` (the normalisation AC and the description are updated).
- MOD-7: `crawl-mode-full` no longer says 'unset = unlimited'; `ui-crawl-progress`'s enqueue body gains `maxChunks` and rejects unknown keys.
- MOD-8: `ui-scaffold-guards` pins react and react-dom exactly (was `^19`); `cogulator-engine-b-spike` installs with `--ignore-scripts`.
- MOD-9: `statematcher-flow-config` matches globs with a linear segment scan instead of converting `*` to `.*`.
- MIN-2: `crawl-run-queue`'s staleness rule adds the 10-minute heartbeat age; `flows-accept-cli`'s lost-update risk now points at `overlay.lock`.
- MIN-3: `ui-measure-action`'s job log is written by the child (0600, 1 MiB cap) instead of unbounded stdio redirection.
- MIN-4: `ui-scaffold-guards` and `ui-design-pass` reference `.pHive/specialist-phases/security:plan-audit/ui-complexity-scoring/verdict.md`. `ui-design-pass` records only the UI-scope re-check (`.pHive/design/ariadne-ui-g1/security-recheck.md`) that the `[SEC MAJ-1]` and `[SEC MAJ-2]` ACs are present in `ui-scaffold-guards`; it no longer produces a verdict of its own.

## Epic 2 items settled now (verdict, "For Epic 2 (gates G2 and G3)")

| item | Epic 1 story with the design decision | tag | carried in `ariadne-calibration/epic.yaml` `security_carryover` as |
|---|---|---|---|
| Per-launch token before signed-in screenshots; proxy.ts keeps a slot after the Host check | ui-scaffold-guards | `[SEC E2 auth]` | `auth` (G2) |
| secrets/ 0700; storageState never in QueueJob.args, JobStatus, set.json or logs | host-rule-env, crawl-run-queue | `[SEC E2 secrets]` | `secrets` (G2) |
| Sign-in values from the secret store, never in config or graph.json | schema-v2-contract | `[SEC E2 typed values]` | `typed-values` (G2) |
| Mask set and height cap are inherited defaults; no masked/truncated flag in C1 | screenshot-capture, schema-v2-contract | `[SEC E2 screenshots]` | `screenshots` (G3) |
| Abort loopback, RFC 1918 and link-local requests for public targets; WebSocket decision | robots-txt-respect | `[SEC E2 egress]` | `egress` (G2) |
| Epic 2 write paths inherit MAJ-1, MOD-2, MOD-3; allowlist grows one pair at a time | ui-scaffold-guards | `[SEC E2 auth]` | `ui-write-paths` (G2) |
| MOD-7 ceilings are safety controls against crawler traps | crawl-mode-full, crawl-run-queue, ui-crawl-progress | `[SEC MOD-7]` | `ceilings` (G2) |
| Dedicated JobErrorCode for the disk floor (verdict recommended change 7) | crawl-run-queue | `[SEC MOD-7]` | `disk-floor-code` (planning) |

## Decisions taken while applying the verdict (planner or founder may overrule before the story starts)

- MOD-9: `matcher.ts` folds a literal '*' in the subject of name fields (`literalText`), so a suggestion whose crawled name had its '*' replaced by a space still matches its own control. The verdict asked only for the replacement.
- MOD-7: the disk-floor stop keeps JobErrorCode 'internal' with message 'disk floor' (no C9 change, verdict recommended change 7 left open for Epic 2); `queue.minFreeBytes` lives in the crawl config.
- Epic 2 screenshots: no 'masked' or 'truncated' field on C1 Screenshot (derivable). An explicit flag would have to be added in `schema-v2-contract` before it starts.
- MOD-1: the hostile data is a separate synthetic snapshot (`xss-fixture`), and `ui-read-lib-bridge` also owns the shared `CrawledLink` component and `expectNoXss()` helper, because it is the common ancestor of every view.
- MAJ-1: the baseline CSP also pins `style-src 'self' 'nonce-...'` and `img-src 'self'`; a risk entry covers server-rendered inline style attributes.

## Not applied (outside the files this resolution may edit, or no owner)

- MOD-4: `loadSetScores` is in the verdict's list of loaders but no story's `files_to_modify` implements it (a plan gap that predates the audit). `read-lib-core`'s READ_INPUT_CASES guard will fail until whichever story adds it also adds its row; an owner still has to be named.
- MOD-4: `crawl-mode-flows` (loadWalkthroughs) and `ui-crawl-sets-list` (listCrawlSets) were not named by the verdict and were not edited; the same guard covers them.
- MOD-1: view stories the verdict did not name (`ui-crawl-sets-list`, `ui-metric-tree-panel`, `ui-engine-ab`, `ui-graph-color-filter`, `ui-priorities-editor`, `ui-crawl-progress`, `ui-measure-action`) did not get the hostile-state AC. The source guard and the CSP in `ui-scaffold-guards` still apply to them.
- Planning docs were not edited: `docs/structured-outline.md` (R15 mitigation still shows `spawn('ariadne', [...args])`, quoted in several stories' `references`), `docs/horizontal-plan.md:252` (stub `ariadne` on PATH), and the `ui-design-pass` title in the story and in `epic.yaml` still reads 'plus the security:plan-audit UI-scope sign-off'.
- `flayr-signed-out-full-chunks` was not edited: verdict recommended change 4 (disk floor and finite chunk limits before it runs unattended) is met through its existing dependency on `crawl-run-queue`.

Plan-level resolution: all major findings have acceptance criteria in their owning stories; execution of 1d is gated on those ACs passing.
