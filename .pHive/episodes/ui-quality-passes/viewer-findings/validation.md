# Viewer findings validation

Validation is in progress; final command results are recorded below when complete.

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
| 8 — desktop/phone | Both quality surfaces tests at 1440 and 390 px; designer-check.md records inspection of all three built pages. Checks include new touch targets, minimum text size, focus, page overflow and animation. |
| 9 — read-only/private | Quality surfaces tests reject outbound requests and record no non-GET request. Reader projection test verifies input files are unchanged and private fields/query/email/cookie text are omitted. Import-graph guards keep crawler/browser/writer dependencies out of the reader. |
| 10 — run confinement | `quality reader confines both artifacts to the requested member of the runs root`: invalid IDs, missing runs, outside scorecard fixture, symlink refusal and independent artifact handling. Frozen seed, manifest and scorecard inputs are unchanged. |
| 11 — required validation | Three unit shards, root typecheck and complete UI suite; command results follow. |

## Completion scope

Continued all existing uncommitted implementation, spec and step markers. Fixed layout issues discovered by the designer check, completed reader isolation, expanded missing-data/cache/refusal checks, and documented the viewer.

The Quality route intentionally remains outside the frozen C1 view manifest and seed, as the story requires. Its route-inventory assertions name that deferred entry. No real stored screenshots were accessed or copied; three permitted stored Q1 files were read successfully. No model calls or spend were added.

Review is deliberately left to the separate reviewer. Lane commit only; no push or integration merge.
