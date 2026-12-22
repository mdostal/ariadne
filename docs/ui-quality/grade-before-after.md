# Before and after grade (ui-quality-passes)

**Status: done (2026-12-21).** Both builds were judged in full, on desktop and on phone, and
`scripts/ui-quality/scorecard.ts` built `scorecard-baseline.md` and `scorecard-final.md` (with their `.json`). The
first attempt on 2026-12-20 stopped when the host was paused; it is described at the end.

The owner's decision of 2026-12-20 collapsed `baseline-first-grade`, `regrade-round-1` and `final-grade-scorecard`
into one judged comparison at the end: the fixes landed first, then the unfixed build and the fixed build were
judged once each, at the same image keys.

## What was compared

| | Before | After |
|---|---|---|
| Build | `8402e786661e5cbe5cd4b904ce95955cbf1138f0`: the tree of `4a8ab68`, the unfixed build (branch `uqf/baseline-4a8ab68-tree`) | `761e2d2f97c354f632eda86ecfe988ea5f7646af`: `dev` after PR 39, every fix of the product half and fix round 2 |
| Capture | 434 of 436 images (2026-12-20) | 436 of 436 images (2026-12-21) |
| Keys judged | `scorecard-baseline.triage.json`: 22 desktop, 21 phone | `scorecard-final.triage.json`: built with `--earlier` the before list, so the same keys and criteria, plus `home/loaded/phone` |
| Session | `baseline-first-grade-20261222T005609Z-62995b8f`, 98 reports | `final-grade-scorecard-20261222T005655Z-2ec0dbdd`, 99 reports |
| Calibration re-check | 2 status changes, inside the tolerance of 3, bar holds | 2 status changes, inside the tolerance of 3, bar holds |

Both captures used the same frozen seed `88105fd5…` and SimMan `b260b746…`, on look instances with the viewer and
guide. Later motion-only commits (transitions; no still image changes) are not part of the after build. The
before key `home/loaded/phone` has no image: the unfixed home is 21,978 px tall at phone, past the 12 stitched
stops.

Judge: `gemini-4-hydrogen` with `scenarios/ui-quality/judge-settings.yaml`, personas `desktop-operator` and
`phone-check-in`, five asks. Only desktop and phone are judged (the two personas); tablet and the other sizes are
covered by the deterministic checks.

## Result

Scores are 1 to 5 (rubric anchors). Each cell is the lowest per-image median across scroll stops, with the range of
the asks. "Changed" uses the judge settings' rule: medians differ and the ranges do not overlap. Scores advise;
no gate reads them.

| | Better | Worse | Same | After only |
|---|---|---|---|---|
| Phone | **18** | 2 | 36 | 2 |
| Desktop | 4 | 2 | 41 | 0 |

Counted findings (the same criterion at major or worse in at least three of five asks): phone 35 before (14
blockers), 23 after (5 blockers); desktop 15 before (1 blocker), 12 after (3 blockers, two of them the guide card's
fixture host page).

The four worse cells: App graph partial (desktop, cleanliness: the hub label overlaps the root node, t-069), Set
(desktop, cleanliness 5 to 4, no counted finding), Suggestions (phone, readability 5 to 4, no counted finding) and
viewport compare (phone, cleanliness: the Q5 badge wraps alone, t-067).

| View | Page state | Size | Criterion | Before | After | Changed |
|---|---|---|---|---|---|---|
| app-graph | loaded | desktop | cleanliness | 4 (3 to 4) | 5 (4 to 5) | no |
| app-graph | loaded | desktop | hierarchy-density | 3 (3 to 3) | 3 (2 to 3) | no |
| app-graph | partial | desktop | cleanliness | 5 (5 to 5) | 3 (3 to 3) | worse |
| app-graph | partial | desktop | hierarchy-density | 3 (3 to 3) | 3 (3 to 3) | no |
| app-overview | loaded | desktop | cleanliness | 5 (5 to 5) | 5 (5 to 5) | no |
| app-overview | loaded | desktop | hierarchy-density | 4 (3 to 5) | 4 (3 to 4) | no |
| features | loaded | desktop | cleanliness | 5 (4 to 5) | 5 (4 to 5) | no |
| features | loaded | desktop | hierarchy-density | 3 (3 to 4) | 3 (3 to 4) | no |
| flow-detail | loaded | desktop | cleanliness | 4 (4 to 5) | 5 (5 to 5) | no |
| flow-detail | loaded | desktop | hierarchy-density | 3 (3 to 4) | 4 (3 to 4) | no |
| flow-detail | loaded | desktop | readability | 5 (5 to 5) | 4 (4 to 5) | no |
| flows-table | loaded | desktop | cleanliness | 4 (3 to 4) | 4 (4 to 5) | no |
| flows-table | loaded | desktop | hierarchy-density | 3 (3 to 3) | 4 (3 to 4) | no |
| flows-table | loaded | desktop | readability | 4 (4 to 4) | 4 (4 to 5) | no |
| guide-card | loaded | desktop | cleanliness | 1 (1 to 1) | 1 (1 to 1) | no |
| guide-card | loaded | desktop | hierarchy-density | 2 (1 to 2) | 1 (1 to 1) | no |
| home | loaded | desktop | cleanliness | 5 (5 to 5) | 5 (5 to 5) | no |
| home | loaded | desktop | hierarchy-density | 4 (4 to 4) | 5 (5 to 5) | better |
| job | loaded | desktop | cleanliness | 5 (5 to 5) | 5 (5 to 5) | no |
| job | loaded | desktop | hierarchy-density | 4 (4 to 5) | 4 (4 to 4) | no |
| not-found | loaded | desktop | cleanliness | 5 (5 to 5) | 5 (5 to 5) | no |
| not-found | loaded | desktop | hierarchy-density | 5 (5 to 5) | 5 (5 to 5) | no |
| priorities | loaded | desktop | cleanliness | 5 (5 to 5) | 5 (4 to 5) | no |
| priorities | loaded | desktop | hierarchy-density | 5 (4 to 5) | 4 (4 to 5) | no |
| progress | loaded | desktop | cleanliness | 5 (5 to 5) | 5 (4 to 5) | no |
| progress | loaded | desktop | hierarchy-density | 3 (3 to 4) | 4 (4 to 5) | no |
| set | loaded | desktop | cleanliness | 5 (5 to 5) | 4 (4 to 4) | worse |
| set | loaded | desktop | hierarchy-density | 5 (4 to 5) | 4 (3 to 4) | no |
| state-detail | loaded | desktop | cleanliness | 5 (4 to 5) | 5 (5 to 5) | no |
| state-detail | loaded | desktop | hierarchy-density | 4 (4 to 5) | 5 (4 to 5) | no |
| state-detail | loaded | desktop | readability | 3 (3 to 3) | 5 (5 to 5) | better |
| states-table | loaded | desktop | cleanliness | 2 (2 to 3) | 4 (4 to 4) | better |
| states-table | loaded | desktop | hierarchy-density | 2 (2 to 2) | 2 (2 to 2) | no |
| states-table | not-measured | desktop | cleanliness | 4 (4 to 5) | 5 (5 to 5) | no |
| states-table | not-measured | desktop | hierarchy-density | 4 (3 to 4) | 5 (5 to 5) | better |
| states-table | stale | desktop | cleanliness | 3 (3 to 4) | 4 (3 to 5) | no |
| states-table | stale | desktop | hierarchy-density | 3 (3 to 3) | 3 (3 to 4) | no |
| suggestions | loaded | desktop | cleanliness | 4 (4 to 5) | 5 (4 to 5) | no |
| suggestions | loaded | desktop | hierarchy-density | 4 (4 to 5) | 4 (4 to 5) | no |
| viewer-graph | loaded | desktop | cleanliness | 5 (5 to 5) | 4 (4 to 5) | no |
| viewer-graph | loaded | desktop | hierarchy-density | 4 (4 to 5) | 4 (4 to 4) | no |
| viewer-table | loaded | desktop | cleanliness | 5 (5 to 5) | 5 (4 to 5) | no |
| viewer-table | loaded | desktop | hierarchy-density | 3 (3 to 3) | 3 (3 to 3) | no |
| viewport-compare | loaded | desktop | cleanliness | 2 (2 to 3) | 1 (1 to 2) | no |
| viewport-compare | loaded | desktop | hierarchy-density | 4 (4 to 5) | 3 (3 to 4) | no |
| viewport-compare | stale | desktop | cleanliness | 5 (5 to 5) | 5 (5 to 5) | no |
| viewport-compare | stale | desktop | hierarchy-density | 5 (4 to 5) | 3 (3 to 4) | no |
| app-graph | loaded | phone | cleanliness | 2 (1 to 2) | 4 (4 to 5) | better |
| app-graph | loaded | phone | hierarchy-density | 1 (1 to 1) | 3 (2 to 4) | better |
| app-graph | loaded | phone | readability | 4 (3 to 4) | 3 (3 to 3) | no |
| app-graph | partial | phone | cleanliness | 2 (2 to 3) | 5 (4 to 5) | better |
| app-graph | partial | phone | hierarchy-density | 1 (1 to 1) | 4 (4 to 4) | better |
| app-graph | partial | phone | readability | 4 (3 to 5) | 4 (4 to 4) | no |
| app-overview | loaded | phone | cleanliness | 3 (3 to 4) | 5 (5 to 5) | better |
| app-overview | loaded | phone | hierarchy-density | 1 (1 to 1) | 5 (4 to 5) | better |
| app-overview | loaded | phone | readability | 4 (4 to 5) | 5 (5 to 5) | no |
| features | loaded | phone | cleanliness | 1 (1 to 1) | 3 (3 to 3) | better |
| features | loaded | phone | hierarchy-density | 1 (1 to 1) | 3 (3 to 3) | better |
| flow-detail | loaded | phone | cleanliness | 3 (3 to 3) | 5 (4 to 5) | better |
| flow-detail | loaded | phone | hierarchy-density | 2 (2 to 2) | 4 (4 to 4) | better |
| flow-detail | loaded | phone | readability | 4 (4 to 5) | 5 (4 to 5) | no |
| flows-table | loaded | phone | cleanliness | 3 (3 to 4) | 5 (5 to 5) | better |
| flows-table | loaded | phone | hierarchy-density | 1 (1 to 1) | 3 (3 to 4) | better |
| flows-table | loaded | phone | readability | 3 (3 to 4) | 5 (4 to 5) | no |
| guide-card | loaded | phone | cleanliness | 1 (1 to 1) | 1 (1 to 1) | no |
| guide-card | loaded | phone | hierarchy-density | 1 (1 to 1) | 1 (1 to 1) | no |
| home | loaded | phone | cleanliness | none | 5 (5 to 5) | after only |
| home | loaded | phone | hierarchy-density | none | 5 (4 to 5) | after only |
| job | loaded | phone | cleanliness | 1 (1 to 2) | 5 (5 to 5) | better |
| job | loaded | phone | hierarchy-density | 3 (3 to 3) | 4 (3 to 4) | no |
| not-found | loaded | phone | cleanliness | 5 (5 to 5) | 5 (5 to 5) | no |
| not-found | loaded | phone | hierarchy-density | 4 (4 to 5) | 5 (5 to 5) | no |
| priorities | loaded | phone | cleanliness | 1 (1 to 1) | 1 (1 to 2) | no |
| priorities | loaded | phone | hierarchy-density | 3 (3 to 3) | 3 (3 to 3) | no |
| priorities | loaded | phone | readability | 3 (2 to 3) | 2 (1 to 2) | no |
| progress | loaded | phone | cleanliness | 4 (4 to 5) | 5 (5 to 5) | no |
| progress | loaded | phone | hierarchy-density | 4 (3 to 4) | 5 (4 to 5) | no |
| progress | loaded | phone | readability | 5 (4 to 5) | 5 (5 to 5) | no |
| set | loaded | phone | cleanliness | 4 (4 to 5) | 5 (4 to 5) | no |
| set | loaded | phone | hierarchy-density | 2 (2 to 2) | 3 (3 to 3) | better |
| state-detail | loaded | phone | cleanliness | 1 (1 to 1) | 3 (3 to 4) | better |
| state-detail | loaded | phone | hierarchy-density | 3 (2 to 4) | 2 (2 to 3) | no |
| state-detail | loaded | phone | readability | 3 (3 to 3) | 3 (2 to 3) | no |
| states-table | loaded | phone | cleanliness | 3 (3 to 3) | 3 (3 to 4) | no |
| states-table | loaded | phone | hierarchy-density | 1 (1 to 1) | 1 (1 to 1) | no |
| states-table | loaded | phone | readability | 4 (3 to 5) | 4 (4 to 5) | no |
| states-table | not-measured | phone | cleanliness | 5 (4 to 5) | 3 (3 to 4) | no |
| states-table | not-measured | phone | hierarchy-density | 1 (1 to 1) | 3 (3 to 4) | better |
| states-table | not-measured | phone | readability | 4 (4 to 5) | 5 (4 to 5) | no |
| states-table | stale | phone | cleanliness | 5 (5 to 5) | 5 (5 to 5) | no |
| states-table | stale | phone | hierarchy-density | 1 (1 to 1) | 3 (3 to 3) | better |
| states-table | stale | phone | readability | 5 (5 to 5) | 5 (5 to 5) | no |
| suggestions | loaded | phone | cleanliness | 5 (5 to 5) | 4 (4 to 5) | no |
| suggestions | loaded | phone | hierarchy-density | 2 (2 to 2) | 3 (3 to 3) | better |
| suggestions | loaded | phone | readability | 5 (5 to 5) | 4 (3 to 4) | worse |
| viewer-graph | loaded | phone | cleanliness | 4 (3 to 5) | 4 (3 to 5) | no |
| viewer-graph | loaded | phone | hierarchy-density | 3 (2 to 3) | 3 (2 to 3) | no |
| viewer-table | loaded | phone | cleanliness | 1 (1 to 1) | 1 (1 to 1) | no |
| viewer-table | loaded | phone | hierarchy-density | 3 (3 to 4) | 3 (3 to 3) | no |
| viewport-compare | loaded | phone | cleanliness | 5 (4 to 5) | 3 (3 to 3) | worse |
| viewport-compare | loaded | phone | hierarchy-density | 2 (2 to 2) | 2 (2 to 3) | no |
| viewport-compare | loaded | phone | readability | 5 (4 to 5) | 4 (3 to 4) | no |
| viewport-compare | stale | phone | cleanliness | 2 (1 to 4) | 3 (3 to 3) | no |
| viewport-compare | stale | phone | hierarchy-density | 2 (2 to 2) | 3 (2 to 3) | no |
| viewport-compare | stale | phone | readability | 5 (3 to 5) | 4 (4 to 4) | no |

## Findings after the fixes

`docs/ui-quality/findings.json` holds the 39 counted findings of the after session (C12, written through
`findings.ts`). None is open: 38 are triaged into the queue (`.pHive/triage/queue.yaml`), 1 is rejected. Nine were
checked by eye on the image (`confirmation: agent`); the rest carry the judge's word only.

| Triage | What | Findings |
|---|---|---|
| t-063 | First screen mostly chrome and controls (States table phone is the blocker) | 18 |
| t-064 | Table rows give every value the same weight | 4 |
| t-065 | Content cut at the right edge: priorities actions (phone), chart viewer table (phone), viewport compare (desktop); all three blockers, confirmed | 3 |
| t-066 | Long routes and patterns wrap mid-token on phone | 4 |
| t-067 | Quantile legend wraps with orphaned badges on phone | 3 |
| t-068 | Guide card ring overlaps neighbours on a dense host page (the card no longer covers them); the two hierarchy findings on the fixture host are rejected | 4 |
| t-069 | Small overlaps and wraps: graph label over node, preview badge, not-measured summary | 3 |

## Gates

The scorecard's gate column reads `not-evaluated` for every view: it needs a browser-suite record per build (C13),
and no producer of that record exists yet. None was hand-written. The deterministic suites ran separately on the
build with the motion fixes (see the PR), and no confirmed blocker or major finding is open.

## Spend

| | USD |
|---|---|
| Before session (measured) | 5.378609 |
| After session (measured) | 5.360590 |
| The stopped 2026-12-20 sessions, after `ledger.ts correct` (measured part plus one cut-off invocation each at the worst case) | 10.480081 |
| Ledger total | 35.703698 of the 100 ceiling |

## The first attempt (2026-12-20)

The host was paused from 19:45 to 20:03 (local time) while both sessions were inside their 19th subject image; the
runner stopped them with `child-timeout` (exit 4). They had judged the calibration set and 18 desktop images each.
Walk mode settled them whole at the worst case (23.10 each); `ledger.ts correct` (2026-12-21, owner's go-ahead)
repriced them from their measured tokens and charged the one cut-off invocation of each at the worst case as
`<session>-worst`. Their folders stay under `/pantheon/scratch/ariadne/ui-quality/<story>/sessions/`.

## Upstream changes between the builds (not this epic's change)

PR 21 (brand and three self-redesign passes: home became the inbox, verdict views), PR 38 (motion passes), PR 32
(result goals), PR 11 and PR 9 (crawl fixes). The before column therefore measures the redesign and the fixes
together.
