# Reconciliation: ui-quality-passes against ui-complexity-scoring

- planned_base_ref: 7567073 (merge of origin/main on the lane, before it landed)
- current_base_ref: f73e63a (feat/ui-complexity-scoring, pushed; PR #8 to dev)
- written: 2026-12-02T00:45:00Z

## Deltas

| Planned | Actual | Stories touched |
|---|---|---|
| The contrast pass is on, ported onto the guarded probe browser (commit 89f0e44 "or its landed equivalent"). | Landed as three commits (89f0e44, d8c857b, c41b5d2). The probe gained an allowed-origin rule, an excluded-routes rule and `startUrlAsRoot` for breakpoints and the version probe. `initScript` is a function body. | `a11y-contrast-stage-report`, `sandbox-self-crawl` (they call `ariadne contrast`; no change to their criteria) |
| Crawler timeout handling as at 5b35f00. | A start-page check before the 5-timeout stop landed (248b080). New fixture routes under `/v2/hang/deep/` and `/v2/hang/pair/`. | none; `seed-worst-case-fixture` must not reuse those route names |
| Guide client test at main's 1280x800. | It opens pages at the snapshot's viewport (3726f25). | `viewer-guide-checks`, `guide-fixes` (new tests sit beside it; no edit to it) |
| `.pHive/CONTEXT.md` without digest, chart or guide. | Entries added (c05044e). | `hive-wiring-and-guards` (docs only) |
| No reload handling in the crawler. | Triage t-056 is in review on `lane/crawler` and will land on the base after this plan starts: `stats.pageReloads`, risk re-check on retried actions. | `stretch-self-complexity`, `sandbox-self-crawl` (they crawl the sandbox; behaviour only improves) |

No delta changes a story's acceptance criteria. Line-number citations are re-pinned by `epic-base-and-timing`, as planned.
