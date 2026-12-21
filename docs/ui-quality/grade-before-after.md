# Before and after grade (ui-quality-passes, collapsed run of 2026-12-20)

**Status: not finished. Read this as a provisional result, not a scorecard.** Both judging sessions stopped
part-way, so `scripts/ui-quality/scorecard.ts` refuses them (by design it grades only sessions that ended with
exit 0). No `scorecard-baseline.*` or `scorecard-final.*` file exists yet. This page records what ran, what it
cost, what the 18 image pairs that were judged say, and how to finish.

The owner's decision of 2026-12-20 collapsed `baseline-first-grade`, `regrade-round-1` and `final-grade-scorecard`
into one judged comparison at the end: the fixes landed by hand first, then the unfixed build and the fixed build
are judged once each, at the same image keys.

## What was compared

| | Before | After |
|---|---|---|
| Build | `8402e786661e5cbe5cd4b904ce95955cbf1138f0` | `bbe6377a64688f7e806f83dacba746496f5fc0dc` |
| What it is | A commit with exactly the tree of `4a8ab68` (the unfixed build the epic kept; parent `4a8ab68`, branch `uqf/baseline-4a8ab68-tree`). It exists only so the current capture tool can write a fresh capture root: the roots are named after the build SHA and `captures/4a8ab68…` already holds the 2026-12-03 capture | Every fix of the product half merged |
| Capture index | `/pantheon/scratch/ariadne/ui-quality/captures/8402e786661e5cbe5cd4b904ce95955cbf1138f0/index.json` (SHA-256 `fef50a20…`), 434 of 436 images | `/pantheon/scratch/ariadne/ui-quality/captures/bbe6377a64688f7e806f83dacba746496f5fc0dc/index.json` (SHA-256 `46f8d7e6…`), 436 of 436 |
| Triage list (keys judged) | `docs/ui-quality/scorecard-baseline.triage.json`: 22 desktop, 21 phone | `docs/ui-quality/scorecard-final.triage.json`: built with `--earlier` the before list, so the same keys and criteria, plus `home/loaded/phone` |
| Judge session | `baseline-first-grade-20261221T010724Z-6bcd78b8` | `final-grade-scorecard-20261221T010817Z-65fb0632` |

Both captures were made on 2026-12-20 with the current capture tool (integration-fixes-4: phone and tablet
`full.png` stitched from viewport images), the same frozen seed `88105fd5…`, SimMan `b260b746…`, look instances with
the viewer and guide. Re-capturing mattered for more than `full.png`: only 3 of 56 desktop viewport images of the
re-captured baseline are byte-identical to the 2026-12-03 capture of the same tree (relative times and job states
move with the clock), so both builds are now captured at the same time.

One baseline key is missing: `home/loaded/phone`. The unfixed home (the old crawl-sets list) is 21,978 px tall at
phone, more than the 12 viewport stops the stitched full page covers, so that run failed and kept no image. The
after session judges that key with no pair.

Judge: `gemini-4-hydrogen` with `scenarios/ui-quality/judge-settings.yaml` (SHA-256 `02f6f632…`), personas
`desktop-operator` and `phone-check-in`, rubric hash `56e33c4d…`, prompt hash `2d3e0e02…`, five asks, stop 0,
light. Both sessions reported the same model, prompt, rubric, persona and SimMan values.

## Why the sessions stopped

The host was paused from 19:45:06 to 20:03:31 (local time; `podman container pause` / `unpause` in the journal).
Each session was inside its 19th subject image (`judge-18`) when the pause began; the judge child was frozen for
over 600 s, and when the host resumed the runner stopped the session with
`refused [child-timeout]: judge-18 ran longer than 600 s` (exit 4). Nothing in the code or the judge failed.

Before stopping, each session had judged the whole calibration set (55 images) and the first 18 desktop images of
its list. `calibration-table.ts --recal` on both sessions: **0 status changes against the reference, inside the
tolerance of 3, `usable_if` still holds**, and no injection pair differed. So the judge was behaving as calibrated;
only the phone images and the last 4 desktop images are missing.

## Spend

| | USD |
|---|---|
| Measured, before session (73 images) | 4.061381 |
| Measured, after session (73 images) | 4.018734 |
| Measured total (real provider usage; the two frozen calls are not in it, at most a few cents each) | **8.080115** |
| Written to the ledger for the two sessions | **46.20** (23.10 each) |
| Ledger total now | 60.684418 of the 100 ceiling |

The gap is the ledger's rule, not money: walk mode settles a session with any unmeasured invocation as wholly
estimated, and an estimated line is `calls x max_cost_per_call_usd` (385 x 0.06 = 23.10). Tile mode already splits
such a settlement (`ledger.ts settleSplit`: measured part at its price, only the failed calls at the worst case);
walk mode does not. Result: about USD 38 of the ceiling is held by spend that did not happen. That headroom matters
for `flayr-full` (stop line USD 35). Fixing it is the owner's call: the ledger is append-only and nothing here
edits it.

The lane cap was USD 20, read on the ledger. The ledger already shows USD 46.20 for this lane, so no further
session was started. A full re-run of both sessions would cost about USD 10.8 measured (two calibration sets at
about USD 3.1 each plus 43 and 44 subject images at about USD 0.053 each), and about USD 11 more on the ledger if
nothing fails.

## Provisional result: 18 desktop image pairs (desktop-operator, stop 0)

Scores are 1 to 5 (rubric anchors). Each cell is the median of five asks with the range of the asks. "Changed"
uses the judge settings' change rule: medians differ and the ranges do not overlap. Scores advise; no gate reads
them. Phone (the main target of the product half) was **not judged** in either build.

| View | Page state | Criterion | Before | After | Changed |
|---|---|---|---|---|---|
| app-graph | loaded | hierarchy-density | 3 (3 to 3) | 2 (1 to 2) | worse |
| app-graph | loaded | cleanliness | 4 (4 to 5) | 4 (4 to 5) | no |
| app-graph | partial | hierarchy-density | 3 (3 to 3) | 2 (2 to 2) | worse |
| app-graph | partial | cleanliness | 5 (5 to 5) | 5 (4 to 5) | no |
| app-overview | loaded | hierarchy-density | 3 (3 to 4) | 3 (2 to 3) | no |
| app-overview | loaded | cleanliness | 5 (5 to 5) | 5 (5 to 5) | no |
| features | loaded | hierarchy-density | 3 (3 to 3) | 3 (3 to 4) | no |
| features | loaded | cleanliness | 5 (5 to 5) | 5 (4 to 5) | no |
| flow-detail | loaded | hierarchy-density | 3 (3 to 4) | 3 (3 to 4) | no |
| flow-detail | loaded | cleanliness | 4 (3 to 4) | 5 (5 to 5) | better |
| flow-detail | loaded | readability | 5 (4 to 5) | 4 (4 to 4) | no |
| flows-table | loaded | hierarchy-density | 3 (3 to 3) | 4 (3 to 4) | no |
| flows-table | loaded | cleanliness | 4 (3 to 4) | 4 (4 to 4) | no |
| flows-table | loaded | readability | 4 (4 to 4) | 4 (4 to 5) | no |
| guide-card | loaded | hierarchy-density | 1 (1 to 1) | 1 (1 to 1) | no |
| guide-card | loaded | cleanliness | 1 (1 to 1) | 1 (1 to 1) | no |
| home | loaded | hierarchy-density | 4 (4 to 4) | 5 (5 to 5) | better |
| home | loaded | cleanliness | 5 (5 to 5) | 5 (5 to 5) | no |
| job | loaded | hierarchy-density | 4 (4 to 5) | 4 (4 to 4) | no |
| job | loaded | cleanliness | 5 (5 to 5) | 5 (5 to 5) | no |
| not-found | loaded | hierarchy-density | 5 (5 to 5) | 5 (5 to 5) | no |
| not-found | loaded | cleanliness | 5 (5 to 5) | 5 (5 to 5) | no |
| priorities | loaded | hierarchy-density | 4 (4 to 4) | 4 (4 to 5) | no |
| priorities | loaded | cleanliness | 5 (4 to 5) | 5 (4 to 5) | no |
| progress | loaded | hierarchy-density | 3 (3 to 3) | 4 (4 to 5) | better |
| progress | loaded | cleanliness | 5 (5 to 5) | 5 (5 to 5) | no |
| set | loaded | hierarchy-density | 5 (4 to 5) | 4 (3 to 4) | no |
| set | loaded | cleanliness | 5 (5 to 5) | 4 (4 to 4) | worse |
| state-detail | loaded | hierarchy-density | 4 (4 to 5) | 5 (5 to 5) | no |
| state-detail | loaded | cleanliness | 5 (4 to 5) | 5 (5 to 5) | no |
| state-detail | loaded | readability | 3 (3 to 3) | 3 (3 to 4) | no |
| states-table | loaded | hierarchy-density | 3 (2 to 3) | 1 (1 to 1) | worse |
| states-table | loaded | cleanliness | 2 (2 to 3) | 4 (4 to 4) | better |
| states-table | not-measured | hierarchy-density | 4 (3 to 4) | 5 (5 to 5) | better |
| states-table | not-measured | cleanliness | 5 (5 to 5) | 5 (5 to 5) | no |
| states-table | stale | hierarchy-density | 3 (3 to 3) | 4 (3 to 4) | no |
| states-table | stale | cleanliness | 3 (3 to 4) | 4 (4 to 4) | no |
| suggestions | loaded | hierarchy-density | 4 (4 to 5) | 4 (4 to 5) | no |
| suggestions | loaded | cleanliness | 4 (4 to 4) | 5 (4 to 5) | no |

In short, on desktop: 5 cells better (flow-detail cleanliness, home hierarchy, progress hierarchy, States table
cleanliness and not-measured hierarchy), 4 worse (App graph hierarchy twice, States table loaded hierarchy, set
cleanliness), 30 unchanged. The home, progress and States table not-measured gains follow the verdict and inbox
redesign; the States table and App graph losses come from the same verdict and View options blocks taking the
first screen.

## Blocker and major findings after the fixes (desktop, counted by the judge, read against the image)

"Counted" means the same criterion at major or worse in at least three of the five asks (C4). Each was checked
by eye on the after image; none is written to `docs/ui-quality/findings.json` (no intake ran).

| View, page state | Finding (criterion, severity, asks) | Before | Agent reading | Suggested fix (one line) |
|---|---|---|---|---|
| states-table, loaded | hierarchy-density, **blocker**, 5 of 5: the verdict, view switch, open View options panel, "Not checked" banner and the CSV row fill the first screen; only the table header shows at the bottom | major | confirmed | On the all-states view keep View options closed by default at desktop too and put the check banner and the export buttons on one line, so the first rows show |
| app-graph, loaded | hierarchy-density, major, 5 of 5: the verdict (with a long route list) and the Explore card push the graph and states list to the bottom quarter | major | confirmed | Cap the verdict's route list to one line with "and n more", and fold the Explore card into one row so the graph starts in the first half |
| app-graph, partial | hierarchy-density, major, 5 of 5: same as loaded | major | confirmed | Same fix as App graph loaded |
| app-overview, loaded | hierarchy-density, major, 5 of 5: the viewport and curves panel and the Structure cards leave only the Completeness table header on the first screen | major | confirmed | Show the Completeness by feature table first and the Structure cards after it (or as one compact row) |
| state-detail, loaded | readability, major, 4 of 5: the long route in the page title wraps mid-word ("customersegme / ntsforalls") | major | confirmed | Let long routes break only after "/" (insert word-break points after each slash) and keep the title line for the human title |
| flow-detail, loaded | hierarchy-density, major, 3 of 5: engine cards and the step counts push the steps table so one step shows | major | plausible | Put the engine A, B and difference figures on one compact row above the steps |
| features, loaded | hierarchy-density, major, 3 of 5: every column of a row has the same weight, nothing leads | major | plausible (a design call) | Lead each row with the ratio (or the feature name in bold) and quieten the coverage glyphs |
| guide-card, loaded | hierarchy-density and cleanliness, **blocker**, 5 of 5: no primary content; the tour card covers the Email field and the Get started button | blocker | hierarchy: rejected (the host is the unstyled fixture page, not Ariadne's UI); cleanliness: confirmed, same in both builds | Place the guide card beside its target when the space below holds other controls |

Before-only findings that are gone after: flows-table hierarchy (major), progress hierarchy (major), States table
loaded cleanliness (major), States table stale hierarchy and cleanliness (major).

## How to finish (needs the owner's or the orchestrator's go-ahead on spend)

Run the two sessions again from the same captures and lists (no capture, no browser), one after the other, and
check the journal for a host pause first. Each is the command below with the before or after values; then
`calibration-table.ts --recal <session folder>` and `scorecard.ts`.

```
scripts/env.sh node --import tsx scripts/ui-quality/judge-session.ts \
  --index <capture index above> --triage docs/ui-quality/scorecard-<baseline|final>.triage.json \
  --personas scenarios/ui-quality/personas/desktop-operator.yaml,scenarios/ui-quality/personas/phone-check-in.yaml \
  --set scenarios/ui-quality/calibration/set.yaml --simman /pantheon/code/worktrees/simman/pin-b260b74 \
  --rubric scenarios/ui-quality/rubric.yaml --provider google --key-ref <the shared Gemini entry> \
  --story <baseline-first-grade|final-grade-scorecard> --session <same> \
  --out /pantheon/scratch/ariadne/ui-quality/<same>
scripts/env.sh node --import tsx scripts/ui-quality/scorecard.ts --kind final --build bbe6377a64688f7e806f83dacba746496f5fc0dc \
  --current <after session folder> --baseline <before session folder> --index <both indexes> \
  --checks bbe6377a64688f7e806f83dacba746496f5fc0dc=<an empty folder> --findings <a findings file> \
  --upstream <upstream changes file>
```

Upstream changes between the two builds that are not this epic's change: PR 21 (brand and three self-redesign
passes: home became the inbox, verdict views), PR 38 (motion passes), PR 32 (result goals), PR 11 and PR 9 (crawl
fixes). The before column therefore measures the redesign and the fixes together.

Evidence kept under `/pantheon/scratch`: the two capture roots above, the session folders
`/pantheon/scratch/ariadne/ui-quality/baseline-first-grade/sessions/…` and `…/final-grade-scorecard/sessions/…`
(C4 reports, `session.json`, `recal.json`), the builds `/pantheon/scratch/ariadne/ui-sandbox/builds/<sha>`, and
the logs in `/pantheon/scratch/ariadne/uqf/lane2-grade/logs/`.
