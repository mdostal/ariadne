# Viewer findings validation

Validation is complete on the code of `0791d9d`; the results are below.

All Ariadne commands use `/pantheon/scratch/ariadne/execute/lane-env.sh ui3` (abbreviated `W`). Browser commands use `ui/playwright.config.ts`, one worker, local fixtures and the wrapper's allocated slot. Unit shards use one file at a time and run sequentially.

## Acceptance evidence

| AC | Evidence |
|---|---|
| 1 — findings layer | `Findings lists each finding and draws every outlined box`: all text fields, every box, distinct same-ink styles and halo, unboxed row, selection and toggle. |
| 2 — missing/refused artifacts | `missing and unsupported files leave the rest of State detail and States usable`; `quality reader distinguishes absent, unsupported and malformed artifacts` tests both Q1/Q3 schema and kind refusal. Quality summary test also covers unchecked and pending members. |
| 3 — model bands | `model judgement bands use viewport and recorded bottom geometry and explain judging`: tile geometry, scored/unscored criteria, quoted regions, representative/flagged/random and skipped reasons. |
| 4 — column/filter | `States findings filters survive reload, sorting and the column picker`: counts by class, any/class/check filters, URL persistence and existing controls. |
| 5 — Quality summary | `Quality tab, set and one-member summaries show only their run data`: check and screen counts, missing facts, judged states/reasons, sample misses, skipped criteria, spend/model/images/date and absent members. |
| 6 — tab behavior | The Quality summary test tabs from Suggestions to Quality, activates it with Enter and verifies `aria-current`. |
| 7 — text rendering | Both `quality surfaces at ...` tests and `quality reader projects paths and quoted data without private fields`: planted markup remains text, bidi control is visible as an escape, XSS never runs. |
| 8 — desktop/phone | Both quality surfaces tests at 1440 and 390 px (with the two recorded pre-story failures set aside) and the sandbox suite's layout and a11y-tree specs on the changed views; designer-check.md records the inspection. |
| 9 — read-only/private | Quality surfaces tests reject outbound requests and record no non-GET request. Reader projection test verifies input files are unchanged and private fields/query/email/cookie text are omitted. Import-graph guards keep crawler/browser/writer dependencies out of the reader. |
| 10 — run confinement | `quality reader confines both artifacts to the requested member of the runs root`: invalid IDs, missing runs, outside scorecard fixture, symlink refusal and independent artifact handling. Frozen seed, manifest and scorecard inputs are unchanged. |
| 11 — required validation | Three unit shards, root typecheck and complete UI suite; command results follow. |

## Command results

| Command (through `W`) | Exit | Result |
|---|---|---|
| `node scripts/test-shard.mjs 1/3` | 0 | 763 tests, 763 pass |
| `node scripts/test-shard.mjs 2/3` | 0 | 594 tests, 594 pass |
| `node scripts/test-shard.mjs 3/3` | 0 | 511 tests, 510 pass, 1 skipped (t-042, a host-speed skip) |
| `npm run typecheck` | 0 | |
| `npm --prefix ui run typecheck` | 0 | |
| `npm --prefix ui run test:e2e` | 0 | 318 passed; sandbox home empty |
| sandbox build, start and stop of `0791d9d` | 0 | |
| sandbox suite (`playwright.sandbox.config.ts`), `--grep` of the seven changed views | 0 | 210 passed, 5 skipped |
| read of the three stored flayr trial runs through `loadRunQuality` | 0 | 216, 338 and 177 findings; none omitted as private, no path with a query; not judged |

The first full UI run on `23f10c3` exited 1 (298 passed, 7 failed, 13 did not run); `0791d9d` fixes all seven.

## Completion scope

Continued the earlier builders' uncommitted implementation, spec and step markers. No model calls or spend were added. No stored screenshot was opened or copied.

The Quality route stays outside the frozen C1 view manifest and seed, as the story requires; the route-inventory test names that deferred entry.

Not fixed here, because they were recorded before this story and belong to others: State detail's phone scroll and small metric headers (`mobile-state-detail`) and the States table's page scroll (`mobile-states-table`).

For `triage-and-judge`: its writer matches the Q3 shape this reader expects, and stores each member's share in `spend_usd` and `images`, which the set summary adds. Its draft `docs/quality.md` section describes a different shape from its own code, and its writer can emit the reason `untriaged`, which Q3 does not list and this reader refuses.

Review is left to the separate reviewer. Lane commits only; no push or integration merge.
