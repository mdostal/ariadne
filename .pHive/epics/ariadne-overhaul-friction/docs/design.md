# Overhaul friction: design notes

Program view: `.pHive/roadmap/ariadne-god.md`. Stories: `../epic.yaml`.

## Where the friction list comes from

On 2026-12-17/19, agents ran the dostal-tools `ariadne-ui-overhaul` kit on 23 repositories: three app
passes, three Pages passes, a 30-persona panel and a case study each. The kit wraps Ariadne in shell
and Python (`kit/pass.sh`, `summarize.py`, `route_compare.py`, `make_pack.py`, `case_to_ariadne.py`,
`check_case.mjs`). The sources are the children's PR bodies, the program brief, its follow-ups and
motion-rollout notes, and the kit README.

## Every friction item and where it goes

| # | Friction | Goes to |
|---|---|---|
| 1 | Shared Playwright store: an install deleted another tool's Chromium revision; a home cache lost one | `ariadne-standalone` `sa-browsers` |
| 2 | ARIADNE_HOME (data) versus ARIADNE_REPO (code) confusion | `fr-where-and-env-names` |
| 3 | `scripts/env.sh` assumes the owner's host layout (`/pantheon` when it exists) | `ariadne-standalone` `sa-portable-roots` |
| 4 | A stale default checkout without result goals | `fr-version-gate` |
| 5 | Node version disagreement; ui-sandbox tests run /usr/bin/node v22 | `fr-ui-sandbox-node`, `sa-doctor` |
| 6 | In-place flows unmeasurable | Shipped (ariadne#32, result goals) |
| 7 | Hash routes invisible (`src/crawler.ts:548`) | `fr-hash-routes` |
| 8 | Route comparison merged `/#/x` into `/` | `ariadne-case-pipeline` `case-compare` |
| 9 | Image links used up the state budget | `fr-non-html-links` |
| 10 | Magenta password mask read as a bug by judges | `fr-mask-style` |
| 11 | Write flows impossible under `blockMutatingRequests` | `fr-write-flows` |
| 12 | Config merge replaces arrays (dropped safety defaults) | `fr-config-extend` |
| 13 | Toggle before nav stalled a crawl | `fr-stall-detect` |
| 14 | Mid-load captures and click timeouts under host load | `fr-settle-under-load` |
| 15 | Host load and queueing (an external FIFO ticket script, 13 deep) | `ariadne-standalone` `sa-load-default`, `sa-host-slots` |
| 16 | `pass.sh` fragile (log grep, `find -newer`, errors to /dev/null, half-built packs) | `ariadne-case-pipeline` `case-pass-command` |
| 17 | Contrast reused old results | `fr-contrast-fresh` |
| 18 | States without an entry URL skipped by contrast | `fr-contrast-replay` |
| 19 | finalAction label matching too strict | `fr-final-action-match` |
| 20 | Dead ends that are crawl artifacts | `fr-dead-end-causes` |
| 21 | Mean complexity rises with coverage | `ariadne-case-pipeline` `case-compare` (first-arrival and matched-route figures) |
| 22 | Judge packs full of near-duplicates on per-id routes | `ariadne-case-pipeline` `case-pack` |
| 23 | Panel scale label said 1 to 7 | Fixed in the kit; the scale becomes schema in `case-panel-module` |
| 24 | Judges cannot see motion | `ariadne-case-pipeline` `case-motion-evidence` |
| 25 | Judge prompt asks for a write the judge cannot make | `case-panel-module` (prompt owned by Ariadne) |
| 26 | `hashedConfigFields` oracle broke CI on new fields | `fr-hashed-config-fields` |
| 27 | Worktrees deleted under running jobs | Out of scope here: Vulcan reap rules (mdostal/vulcan#55); `sa-doctor` reports a missing install dir clearly |
| 28 | Case checker defaulted to a scratch path | `ariadne-case-pipeline` `case-check` |
| 29 | Case builder defaults gave wrong summaries and a private repo URL | `ariadne-case-pipeline` `case-build` (`--private`) |
| 30 | Crawl and judge cost led agents to skip steps | `sa-host-slots`, `case-pass-command` (`--only-changed`) |

## Design rules for these fixes

- **Defaults never get less safe.** `fr-config-extend` makes it harder, not easier, to drop a safety
  default; `fr-write-flows` records the attempted write but still blocks it; `fr-mask-style` changes
  only how a mask looks.
- **Old snapshots stay readable.** New fields are optional and absent from `configHash` when unset,
  following the pattern of `fakeMediaDevices`.
- **Each new config field updates the oracle in one place** (`fr-hashed-config-fields` lands first in
  its lane, so the other stories do not each touch `test/helpers.ts`).

## Risks

- `fr-hash-routes` changes route identity for apps that opt in; compare tooling must treat a
  hash-route snapshot and a path-route snapshot of the same app as different route spaces.
- `fr-mask-style` changes screenshots, so before/after pairs taken across the change differ in masked
  regions only. Case studies should note it when they straddle the release.
