---
name: measure-ui-change
description: Measure a UI change using Ariadne before-and-after crawls. Report heavier screens, longer flows, contrast failures and features no longer observed. Use for regression measurement of a running web app or two saved snapshots.
---

# Measure a UI change

Use the installed Ariadne CLI to collect evidence before and after the requested
change. This skill measures the UI; it does not authorize redesigning it or
publishing reports. Node 24+ and Ariadne's matching Playwright Chromium are
required. Resolve the user's installed `ariadne` executable (or their explicit
local package CLI path). Do not run bare `npx ariadne`: that registry name belongs
to another package. If the dependency is absent, stop and explain what is missing;
do not guess a package scope or install an unrelated package.

For a first-run sample, run `node scripts/sample.mjs --cli /absolute/path/to/ariadne
--out /absolute/path/to/new-output` from this skill directory. A checkout's
`bin/ariadne.js` is also accepted. This uses only a bundled loopback fixture and
creates desktop/mobile reports. No app checkout or private accounts are needed.

## Capture comparable evidence

1. Establish the before and after app versions, target URL, test role, routes,
   viewports and themes. Use the same data, auth role, crawl budget, signature
   settings and measurement weights on both sides. Preserve the user's uncommitted
   work; use separate worktrees or deployments when a baseline must be rebuilt.
   If there is no baseline, report that and collect one; never invent a delta.
2. Create a config in the user's output directory. Keep safety defaults, including
   blocked mutating requests; use test accounts only where authorized. Set finite
   crawl and contrast limits. Include expected routes and declared flows when the
   user wants feature or journey coverage. Use desktop and mobile by default.
3. While the **before app is still served**, run, replacing the uppercase paths:

   ```sh
   ariadne crawl --config CONFIG --viewports desktop,mobile --app-version BEFORE_VERSION
   ariadne contrast --config CONFIG BEFORE_RUN
   ariadne features BEFORE_RUN
   ariadne digest --config CONFIG BEFORE_RUN --md BEFORE_DIGEST
   ```

   Record the exact returned set and member run directories. Run contrast,
   features and digest for **each** viewport member; these commands above take
   individual run directories. Inspect `graph.json` and `contrast.json` for
   completion and coverage. Contrast revisits the live app, so running the before
   contrast pass after deploying the after version would invalidate the baseline.
4. Serve the after version, repeat the same commands into fresh runs, and pair
   explicit before/after directories by target, role and viewport. Never select
   the newest directory globally or use an unrelated automatic baseline.
5. For each pair:

   ```sh
   ariadne diff --config CONFIG BEFORE_RUN AFTER_RUN --md REPORT --fail-on-notable
   ```

   Exit 3 means a report was written with notable changes, not an execution error.
   Exit 4 with `--previous` means no baseline for at least one member. Contrast's
   exit 0 only means a report was written; it can still contain failures or skips.

## Read and report

Read the full `diff.json`, both `features.json` files and both `contrast.json`
files, not only the CLI headline or truncated Markdown tables.

- Give app versions, snapshot IDs, config, viewport dimensions, role and coverage.
  Call out incomplete crawls, different configs, missing routes and skipped themes.
- Report mean complexity and each heavier screen's route, score/control delta;
  list longer or lost declared flows. Scores are structural complexity, not page
  bytes or load time. Large structural changes can change state IDs: compare the
  added/removed screens on the same route rather than claiming no regression.
- List **all current** contrast failures by route, theme, selector, measured ratio
  and required ratio where available, plus which are new or fixed. Give audited
  states over total states per theme and manual-review counts. Missing or skipped
  checks are unknown, never passing. Themes must actually match the app's theme
  mechanism; configure classes/storage when color-scheme alone is insufficient.
- Compare feature IDs and route prefixes from the inventories. Report missing
  entries as **no longer observed**, with route, navigation label and coverage.
  A renamed label, changed signature or incomplete crawl is not proof a feature
  was deleted. Corroborate against expected routes, actions and flows; mark
  uncertain losses explicitly. A smaller UI is not an improvement if it lost
  required capabilities. The inventory describes navigable areas, not every
  business capability or successful backend operation.

Save the before-and-after Markdown and supporting JSON where requested, then
summarize regressions and gaps. Keep screenshots, authentication state and real
app content private; share artifacts only through the user's requested surface.
