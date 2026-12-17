Feature: Re-baseline UI performance at three data sizes, publish C11 budgets, and add measurement instruments

  Scenario: Disk budget gate before synthetic set generation (AC 1)
    Given the two large synthetic sets (10x and 5,000 states per member) are not yet generated
    When the story begins implementation
    Then a disk budget covering both sets and temporary sandbox instance copies is written in docs/ui-quality/perf-baseline.md
    And free space on /pantheon is checked against that budget before generation starts
    And generation does not proceed if free space is under the budget

  Scenario: Three data sizes built from the frozen fixture seed (AC 2)
    Given the frozen fixture seed (seed_id from scenarios/ui-quality/seed.id)
    When the 1x, 10x, and 5,000-state sets are prepared without reading any flayr copy
    Then 1x uses the frozen fixture seed directly (20 states per seedapp member)
    And 10x has 200 states per member (10 copies, matching the @one-page row count)
    And the top set is named synthetic-5000 with exactly 5,000 states per member across desktop, tablet, and mobile
    And docs/ui-quality/perf-baseline.md records the seed_id, names perf-baseline-budgets as owner, and gives the delete command for synthetic-5000 and rebuild commands for 1x and 10x

  Scenario: Baseline measurements across all C11 rows and data sizes (AC 3)
    Given a perf sandbox instance serving each set (1x, 10x, and synthetic-5000)
    When the baseline measurements run
    Then docs/ui-quality/perf-baseline.md records per C11 row and data size: HTML bytes, DOM nodes, requests, bytes hashed per request, graph parses per view, layout runs, polls per minute, server CPU from process.cpuUsage() (or explicit reason if not measurable without source edits), and browser TaskDuration, ScriptDuration, and LayoutDuration over CDP
    And every timing carries the 1-minute host load average beside it

  Scenario: Phone profile with 4x CPU throttling reported as ratios (AC 4)
    Given scripts/perf/cdp-profile.mjs and the measured views
    When cdp-profile.mjs runs at desktop (1440x900, 1x CPU) and phone (390x844, scale 2, touch, 4x CPU throttling via CDP Emulation.setCPUThrottlingRate)
    Then docs/ui-quality/perf-baseline.md reports each phone timing as a ratio to the corresponding unthrottled desktop value beside the load average

  Scenario: Interleaved A/B wall-time harness (AC 5)
    Given two build directories served side by side on two perf sandbox ports
    When scripts/perf/ab.mjs runs at least 10 alternating A/B pairs of the same request
    Then it prints the median of the per-pair ratios and the minimum ratio, with host load average
    And it asserts no wall-time threshold and exits 0

  Scenario: Task-level states-table measure (AC 6)
    Given scripts/perf/task-measure.mjs running against a perf sandbox instance
    When it performs the defined task: sort across all states by one leaf and reach the state ranked N
    Then it reports the HTTP requests and bytes transferred with browser/client CPU time beside them
    And docs/ui-quality/perf-baseline.md records the chosen leaf, direction, and rank N

  Scenario: C11 budgets file schema and row shape (AC 7)
    Given scripts/perf/budgets.json
    When it is validated by readBudgets (scorecard.ts) and cross-checked by manifest.ts
    Then it has schema 1 and exactly six rows in the C11 single row shape (id, metric, view, comparator, value or reference with optional factor, seed, at_states, asserted_in)
    And progress-polls-per-minute has value null and asserted_in null (reported, not asserted)
    And the five asserted rows each name their ui/e2e/perf/*.spec.ts file
    And a reader rejects an unknown schema or unknown key

  Scenario: Sandbox Playwright perf project resolution against synthetic-5000 (AC 8)
    Given a live perf sandbox instance serving synthetic-5000
    When playwright test --config playwright.sandbox.config.ts --project perf --list runs in ui/ with ARIADNE_SANDBOX_STATE set
    Then the perf project resolves baseURL from state.json and matches e2e/perf/ (where every asserted_in path in budgets.json lies)

  Scenario: Exclusive timing lock around all measurements (AC 9)
    Given /pantheon/scratch/ariadne/ui-quality/timing.lock
    When the baseline, phone profile, task measure, and A/B runs execute
    Then the timing lock is held continuously from the first measurement through the last
    And the lock is released on exit including on failure

  Scenario: Clean scope, tests, typecheck, and host rule (AC 10)
    Given the story changes are complete
    When typecheck and the unit test shards finish
    Then all exit 0
    And no file under src/, ui/, the 12 restored scripts, or scripts/perf/README.md is modified
    And only the five story deliverables (plus BDD spec and episode step markers) are added
    And all generated sets and artifacts remain under /pantheon

  Scenario: Local-real sandbox mode for synthetic sets and fixture mode for 1x (AC 11, SEC MAJ-2)
    Given scripts/ui-sandbox.sh start
    When 10x and synthetic-5000 are served
    Then each is started with --mode perf --data local-real --source <set>, its state.json has data local-real, content_sha256 null, seed_id null, and <instance>/REAL-DATA exists
    And the 1x set is served with --mode perf --data fixture populated from the frozen seed with seed_id matching scenarios/ui-quality/seed.id and no REAL-DATA marker

  Scenario: No trace/screenshot/video and no leaked data text from perf instances (AC 12, SEC MIN-4)
    Given ui/playwright.sandbox.config.ts perf project and scripts/perf/{ab,cdp-profile,task-measure}.mjs
    When their configuration and code are inspected
    Then trace, screenshot, and video are off in the perf project and in all three scripts
    And docs/ui-quality/perf-baseline.md contains only counts, bytes, ratios, and timings for local-real rows with no titles, routes, or URLs from local-real data
    And no capture root is written from any perf instance
