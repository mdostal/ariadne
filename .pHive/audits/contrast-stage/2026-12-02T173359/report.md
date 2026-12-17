# Contrast stage on Ariadne's own UI (2026-12-02T173359)

**measured; informs, does not gate.** These figures come from Ariadne's own contrast stage (`src/contrast.ts`: axe `color-contrast` per theme, WCAG 2 ratio and APCA Lc per failing element). They inform the readability cells of the scorecard and gate nothing: no known-failure file, finding or gate result is written from them. Axe's colour-contrast rule gates through check 7 on its own.

Story `a11y-contrast-stage-report` (plan `ui-quality-passes`). Machine-readable figures: `contrast.json` beside this file, per member. `measured.json` holds the same per-view figures in the scorecard builder's `--measured` format.

## How it ran

| Field | Value |
|---|---|
| Commit (lane) | `2a5b2fc20e8150e76222eb83e24d6d9cb574f219` |
| Command, once per member | `ariadne contrast --config configs/ariadne-ui-sandbox.json <runDir> --out <scratch file>` (through `scripts/env.sh`) |
| Crawl set | `ariadne-ui-local-set-20261202T144615Z`, kept in `/pantheon/shared/ariadne/ui-quality/self-crawl` (read in place; `sha256sum -c SHA256SUMS` passes before and after) |
| Instance | `scripts/ui-sandbox.sh start --build 0d0e7061c72caf1dab348318c2baa5aa595c8951 --mode look --port 3390`; `http://127.0.0.1:3390` |
| State file | mode `look`, stub `deny-all`, data `fixture`, port `3390` (equals the config's `startUrl`), seed_id `88105fd51c50c4f3bea731cec38141bd0bb05b082609038afc00e3de7708891d` (equals HEAD's `scenarios/ui-quality/seed.id`), no TEST-SEED, BUILD-OVERRIDE or REAL-DATA marker |
| Lock | `ARIADNE_LOCK` = `/pantheon/scratch/ariadne/uq/a11y-contrast-stage-report/crawl.lock` (scratch), home `/pantheon/scratch/ariadne/lanes/ui2/home`. In 157 samples taken every 5 s, the scratch lock was held in 113 and the machine-wide `crawl.lock` existed in 0 |
| Themes | `light` and `dark`, by `prefers-color-scheme` (the config's `contrast.themes`); contrast version 2 |

| Member | Size | States | Exit | Audited (light / dark) | Skipped | Requests blocked |
|---|---|---|---|---|---|---|
| `ariadne-ui-local-desktop-20261202T144745Z` | desktop | 30 | 0 | 29 / 29 | 1 no-entry-url | 0 |
| `ariadne-ui-local-tablet-20261202T145612Z` | tablet | 30 | 0 | 29 / 29 | 1 no-entry-url | 0 |
| `ariadne-ui-local-mobile-20261202T150533Z` | phone | 30 | 0 | 29 / 29 | 1 no-entry-url | 0 |

## What the figures say

| Member | Light: failing | Light: to review | Dark: failing | Dark: to review |
|---|---|---|---|---|
| desktop | 0 | 0 | 0 | 0 |
| tablet | 0 | 42 | 0 | 42 |
| phone | 0 | 86 | 0 | 86 |

- **No element failed axe's `color-contrast` rule** in any audited state, at any size, in either theme. Every reached view therefore reads "no failing element" below.
- The stage keeps a WCAG 2 ratio and an APCA Lc only for a **failing** element (`src/contrast.ts`: axe violations). With no failure there is no ratio to print: a view's figure is "no failing element", not a lowest passing ratio. A per-element ratio of passing text is not something this stage records.
- "To review" is axe's `incomplete` count for the rule: text it could not decide (an image, gradient or overlapping element behind it). Those elements are not measured here; they are counted so the readability cell does not read them as passing.
- Every state with an entry URL matched its recorded signature exactly on revisit (`match: exact`), so each figure is the state the crawl saw. The one state per member without an entry URL (a second `/targets/seedapp/priorities` state reached by an in-page action) was skipped as the stage skips it by design.
- The dark theme was applied: the UI themes by `prefers-color-scheme` and the config sets it per theme (no class to check). A separate GET of `/` and `/progress` on the same instance read the body as rgb(234, 236, 236) on rgb(30, 34, 37) text in light and rgb(20, 23, 26) with rgb(231, 233, 234) text in dark.
- No request was blocked (each member's `blockedRequests` is 0), the deny-all stub's log stayed empty (0 bytes), and the instance was stopped with no process of its group left.

## Per view

Per route view the self-crawl reached, per size and theme: the failing elements over every audited state of that view, and where there are any, the lowest WCAG 2 ratio (with the ratio that text needs) and the APCA Lc of that same element. A view is matched by its manifest route pattern (`{param}` is one path segment).

### features (`/sets/{setId}/features`)

| Size | States audited (light / dark) | Light: failing | Light: lowest WCAG 2 ratio | Light: APCA Lc | Light: to review | Dark: failing | Dark: lowest WCAG 2 ratio | Dark: APCA Lc | Dark: to review |
|---|---|---|---|---|---|---|---|---|---|
| desktop | 1 / 1 of 1 | 0 | no failing element | no failing element | 0 | 0 | no failing element | no failing element | 0 |
| tablet | 1 / 1 of 1 | 0 | no failing element | no failing element | 0 | 0 | no failing element | no failing element | 0 |
| phone | 1 / 1 of 1 | 0 | no failing element | no failing element | 0 | 0 | no failing element | no failing element | 0 |

### flows-table (`/sets/{setId}/flows`)

| Size | States audited (light / dark) | Light: failing | Light: lowest WCAG 2 ratio | Light: APCA Lc | Light: to review | Dark: failing | Dark: lowest WCAG 2 ratio | Dark: APCA Lc | Dark: to review |
|---|---|---|---|---|---|---|---|---|---|
| desktop | 1 / 1 of 1 | 0 | no failing element | no failing element | 0 | 0 | no failing element | no failing element | 0 |
| tablet | 1 / 1 of 1 | 0 | no failing element | no failing element | 0 | 0 | no failing element | no failing element | 0 |
| phone | 1 / 1 of 1 | 0 | no failing element | no failing element | 0 | 0 | no failing element | no failing element | 0 |

### home (`/`)

| Size | States audited (light / dark) | Light: failing | Light: lowest WCAG 2 ratio | Light: APCA Lc | Light: to review | Dark: failing | Dark: lowest WCAG 2 ratio | Dark: APCA Lc | Dark: to review |
|---|---|---|---|---|---|---|---|---|---|
| desktop | 1 / 1 of 1 | 0 | no failing element | no failing element | 0 | 0 | no failing element | no failing element | 0 |
| tablet | 1 / 1 of 1 | 0 | no failing element | no failing element | 23 | 0 | no failing element | no failing element | 23 |
| phone | 1 / 1 of 1 | 0 | no failing element | no failing element | 51 | 0 | no failing element | no failing element | 51 |

### job (`/jobs/{id}`)

| Size | States audited (light / dark) | Light: failing | Light: lowest WCAG 2 ratio | Light: APCA Lc | Light: to review | Dark: failing | Dark: lowest WCAG 2 ratio | Dark: APCA Lc | Dark: to review |
|---|---|---|---|---|---|---|---|---|---|
| desktop | 1 / 1 of 1 | 0 | no failing element | no failing element | 0 | 0 | no failing element | no failing element | 0 |
| tablet | 1 / 1 of 1 | 0 | no failing element | no failing element | 0 | 0 | no failing element | no failing element | 0 |
| phone | 1 / 1 of 1 | 0 | no failing element | no failing element | 0 | 0 | no failing element | no failing element | 0 |

### priorities (`/targets/{target}/priorities`)

| Size | States audited (light / dark) | Light: failing | Light: lowest WCAG 2 ratio | Light: APCA Lc | Light: to review | Dark: failing | Dark: lowest WCAG 2 ratio | Dark: APCA Lc | Dark: to review |
|---|---|---|---|---|---|---|---|---|---|
| desktop | 9 / 9 of 10 | 0 | no failing element | no failing element | 0 | 0 | no failing element | no failing element | 0 |
| tablet | 9 / 9 of 10 | 0 | no failing element | no failing element | 0 | 0 | no failing element | no failing element | 0 |
| phone | 9 / 9 of 10 | 0 | no failing element | no failing element | 0 | 0 | no failing element | no failing element | 0 |

Lowest element and states not audited:

- desktop, light: state `324a40c5a8b32147` not audited (skipped, no-entry-url)
- desktop, dark: state `324a40c5a8b32147` not audited (skipped, no-entry-url)
- tablet, light: state `324a40c5a8b32147` not audited (skipped, no-entry-url)
- tablet, dark: state `324a40c5a8b32147` not audited (skipped, no-entry-url)
- phone, light: state `324a40c5a8b32147` not audited (skipped, no-entry-url)
- phone, dark: state `324a40c5a8b32147` not audited (skipped, no-entry-url)

### progress (`/progress`)

| Size | States audited (light / dark) | Light: failing | Light: lowest WCAG 2 ratio | Light: APCA Lc | Light: to review | Dark: failing | Dark: lowest WCAG 2 ratio | Dark: APCA Lc | Dark: to review |
|---|---|---|---|---|---|---|---|---|---|
| desktop | 1 / 1 of 1 | 0 | no failing element | no failing element | 0 | 0 | no failing element | no failing element | 0 |
| tablet | 1 / 1 of 1 | 0 | no failing element | no failing element | 0 | 0 | no failing element | no failing element | 0 |
| phone | 1 / 1 of 1 | 0 | no failing element | no failing element | 0 | 0 | no failing element | no failing element | 0 |

### set (`/sets/{setId}`)

| Size | States audited (light / dark) | Light: failing | Light: lowest WCAG 2 ratio | Light: APCA Lc | Light: to review | Dark: failing | Dark: lowest WCAG 2 ratio | Dark: APCA Lc | Dark: to review |
|---|---|---|---|---|---|---|---|---|---|
| desktop | 14 / 14 of 14 | 0 | no failing element | no failing element | 0 | 0 | no failing element | no failing element | 0 |
| tablet | 14 / 14 of 14 | 0 | no failing element | no failing element | 19 | 0 | no failing element | no failing element | 19 |
| phone | 14 / 14 of 14 | 0 | no failing element | no failing element | 35 | 0 | no failing element | no failing element | 35 |

### suggestions (`/sets/{setId}/suggestions`)

| Size | States audited (light / dark) | Light: failing | Light: lowest WCAG 2 ratio | Light: APCA Lc | Light: to review | Dark: failing | Dark: lowest WCAG 2 ratio | Dark: APCA Lc | Dark: to review |
|---|---|---|---|---|---|---|---|---|---|
| desktop | 1 / 1 of 1 | 0 | no failing element | no failing element | 0 | 0 | no failing element | no failing element | 0 |
| tablet | 1 / 1 of 1 | 0 | no failing element | no failing element | 0 | 0 | no failing element | no failing element | 0 |
| phone | 1 / 1 of 1 | 0 | no failing element | no failing element | 0 | 0 | no failing element | no failing element | 0 |

## Views not reached: not measured

The self-crawl reached 8 of 15 route views. These were not reached, so the contrast stage, which revisits only the crawl's states, has no figure for them: **not measured**.

| View | Route | Light | Dark |
|---|---|---|---|
| app-graph | `/graph/{snapshotId}` | not measured | not measured |
| app-overview | `/snapshots/{snapshotId}/overview` | not measured | not measured |
| flow-detail | `/sets/{setId}/flows/{flowId}` | not measured | not measured |
| not-found | `/ui-quality/no-such-view` | not measured | not measured |
| state-detail | `/snapshots/{snapshotId}/states/{stateId}` | not measured | not measured |
| states-table | `/snapshots/{snapshotId}/states` | not measured | not measured |
| viewport-compare | `/sets/{setId}/compare?snapshot={snapshotId}&state={stateId}` | not measured | not measured |

## Per state

Each crawled state, with the manifest page state its route parameters name in the view's seed set (`worst-case`), or `-` when they name none (the crawl also reached sets of the default seed). Failing elements light / dark, per size.

| State | Route | View | Page state | desktop light / dark | tablet light / dark | phone light / dark |
|---|---|---|---|---|---|---|
| `4b81544e68fb8658` | `/` | home | loaded | 0 / 0 | 0 / 0 | 0 / 0 |
| `cc113980666d958b` | `/progress` | progress | loaded | 0 / 0 | 0 / 0 | 0 / 0 |
| `b49486bc97009eab` | `/sets/seedapp-signed-out-set-20261202T093015Z` | set | - (default seed: loaded) | 0 / 0 | 0 / 0 | 0 / 0 |
| `e7f43e1977023af2` | `/targets/seedapp/priorities` | priorities | - | 0 / 0 | 0 / 0 | 0 / 0 |
| `722bc9258fcfc5d9` | `/sets/fixture-signed-out-set-20261202T092913Z` | set | - (default seed: not-measured) | 0 / 0 | 0 / 0 | 0 / 0 |
| `3281de6a7105bd3f` | `/targets/fixture/priorities` | priorities | - | 0 / 0 | 0 / 0 | 0 / 0 |
| `00b5c46c20c69c8d` | `/sets/fixture-signed-out-set-20261202T092618Z` | set | - (default seed: stale) | 0 / 0 | 0 / 0 | 0 / 0 |
| `49abcd48884157fc` | `/sets/worstcase-signed-out-set-20261201T000000Z` | set | loaded | 0 / 0 | 0 / 0 | 0 / 0 |
| `9e9b80634d20e786` | `/targets/worstcase/priorities` | priorities | loaded | 0 / 0 | 0 / 0 | 0 / 0 |
| `140482c75e175215` | `/sets/worstcase-stale-set-20261201T000000Z` | set | stale | 0 / 0 | 0 / 0 | 0 / 0 |
| `64322cf8db0e07a2` | `/sets/worstcase-unmeasured-set-20261201T000000Z` | set | not-measured | 0 / 0 | 0 / 0 | 0 / 0 |
| `72d98c8456f6b90c` | `/sets/worstcase-mixed-set-20261201T000000Z` | set | - | 0 / 0 | 0 / 0 | 0 / 0 |
| `e6dc8d6e4380ec6c` | `/sets/worstcase-empty-signed-out-set-20261201T000000Z` | set | - | 0 / 0 | 0 / 0 | 0 / 0 |
| `cdaa67b376531016` | `/targets/worstcase-empty/priorities` | priorities | empty | 0 / 0 | 0 / 0 | 0 / 0 |
| `df2bbeb15c1a940a` | `/sets/worstcase-damaged-signed-out-set-20261201T000000Z` | set | - | 0 / 0 | 0 / 0 | 0 / 0 |
| `bd23585b8203ce13` | `/targets/worstcase-damaged/priorities` | priorities | error | 0 / 0 | 0 / 0 | 0 / 0 |
| `b1c89ddd64e8a71d` | `/sets/worstcase-queue-set-20261201T000000Z` | set | - | 0 / 0 | 0 / 0 | 0 / 0 |
| `356d2019ec24d417` | `/sets/sugempty-signed-out-set-20261124T000000Z` | set | - | 0 / 0 | 0 / 0 | 0 / 0 |
| `ce9c24094f3c7607` | `/targets/sugempty/priorities` | priorities | - | 0 / 0 | 0 / 0 | 0 / 0 |
| `8563b4152ddf75ea` | `/sets/sugview-signed-out-set-20261124T000000Z` | set | - | 0 / 0 | 0 / 0 | 0 / 0 |
| `8095974c169e88de` | `/targets/sugview/priorities` | priorities | - | 0 / 0 | 0 / 0 | 0 / 0 |
| `7e54957fca866b50` | `/sets/featview-signed-out-set-20261123T000000Z` | set | - | 0 / 0 | 0 / 0 | 0 / 0 |
| `cafb6b542ed5da35` | `/targets/featview/priorities` | priorities | - | 0 / 0 | 0 / 0 | 0 / 0 |
| `946e2ef128a4b47d` | `/sets/fl6-signed-out-set-20261123T000000Z` | set | - | 0 / 0 | 0 / 0 | 0 / 0 |
| `4569e23e320aa33d` | `/targets/fl6/priorities` | priorities | - | 0 / 0 | 0 / 0 | 0 / 0 |
| `67fd7b2a7ea77ae6` | `/jobs/20261201T001400Z-stal` | job | not-responding | 0 / 0 | 0 / 0 | 0 / 0 |
| `b67afed6373d16e3` | `/sets/seedapp-signed-out-set-20261202T093015Z/features` | features | - | 0 / 0 | 0 / 0 | 0 / 0 |
| `3c94c93b04b5f96d` | `/sets/seedapp-signed-out-set-20261202T093015Z/flows` | flows-table | - | 0 / 0 | 0 / 0 | 0 / 0 |
| `3236750afb0cea4e` | `/sets/seedapp-signed-out-set-20261202T093015Z/suggestions` | suggestions | - | 0 / 0 | 0 / 0 | 0 / 0 |
| `324a40c5a8b32147` | `/targets/seedapp/priorities` | priorities | - | no-entry-url / no-entry-url | no-entry-url / no-entry-url | no-entry-url / no-entry-url |

## For the scorecard

The scorecard builder (`scripts/ui-quality/scorecard.ts`) does not read this folder by itself. It takes measured values through `--measured <file>`, so a grade story passes `--measured .pHive/audits/contrast-stage/2026-12-02T173359/measured.json`. Each value there is keyed by view, page state, size and condition (light or dark) and is named with the label "measured; informs, does not gate". Only states whose route parameters name a `worst-case` page state of the view are in it; a cell with no such state keeps "not yet measured". So `features`, `flows-table` and `suggestions`, reached only on a default-seed set, and the `priorities` states of other targets, are in `contrast.json` and in this report but not in `measured.json`.
