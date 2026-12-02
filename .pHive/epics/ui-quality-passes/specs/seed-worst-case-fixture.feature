# Story: seed-worst-case-fixture (epic ui-quality-passes, step 2)
# The synthetic crawl set `worst-case` and its home tree: data built to break layouts (a 120-character
# route, five members, every information group the tables have, missing screenshots) and one stored page
# state per page-state key of the view manifest's 15 `worst-case` entries.
#
# Files:
#   ui/e2e/fixtures/worst-case-set.ts        ids, values, page-state keys (data only)
#   ui/e2e/fixtures/make-worst-case-set.ts   writes runs/ and home/, prints the page-state summary
#
# Test homes (story test step, scripted, recorded in the story report; no spec file is added, because the
# browser suite and its global setup must stay unchanged):
#   two runs into two scratch instances, compared byte for byte; a source grep for clock and random calls;
#   the summary line parsed and cross-referenced with scripts/ui-quality/manifest.ts; a look instance
#   (scripts/ui-sandbox.sh start --mode look) into which the generator is run, every key opened at 1280x720.

Feature: The worst-case set stresses every layout

  Background:
    Given a runs root that holds a crawled fixture snapshot <from> with a screenshot on its start state
    And an empty home folder
    When `node --import tsx ui/e2e/fixtures/make-worst-case-set.ts <runsDir> <homeDir> <from>` runs

  Scenario: the main set has five members of distinct widths, each with a graph
    Then runs/sets/<worst-case set id>/set.json lists five viewports with five different widths
    And each member's run directory holds a graph.json

  Scenario: one route is exactly 120 characters of unbroken text
    Then one state of the main set has a route of exactly 120 characters
    And after its first path segment the route has no space, hyphen or slash

  Scenario: the hostile text is in one state title
    Then one state title of the main set is HOSTILE_TEXT from ui/e2e/fixtures/hostile.ts

  Scenario: every member has states with and without a screenshot (t-032)
    Then every member of the main set has at least one state whose screenshot is null
    And every member has at least one state whose screenshot file exists

  Scenario: the scores fill every information group the tables have
    Then every state of every measured member has every state-level leaf of the registry at its scopes
    And the States table can show the State group, the four state-level families and the Scores group
    And the Flows table of the main set shows the Flow group, five member groups and the Scores group side by side

Feature: Page-state keys

  Scenario: the summary is the last line of stdout and lists every key with params and a clock
    When the generator's stdout is read
    Then its last line parses as JSON
    And every entry of its page-state map has `params` (snapshotId, setId, stateId, flowId, target or id, as the view's route needs) and `clock`
    And `clock` is "static" for every key except job.running, which is "restamped"

  Scenario: the summary provides every page-state key of the 15 worst-case manifest entries
    Given the view manifest loaded through scripts/ui-quality/manifest.ts
    And a scratch seed index whose sets.worst-case is the summary's page-state map
    When crossReferences() runs over the manifest entries
    Then no page-state reference of an entry whose seed is worst-case is "invalid"
    And there are 54 such references

  Scenario Outline: a key's params select its page state
    Given a look instance into which make-runs.ts and then the generator have written
    When the route of <view> is filled with the params of <key> and opened at 1280x720
    Then the page shows <marker>
    Examples:
      | key                          | view             | marker                                                     |
      | set.loaded                   | set              | the members table, no set badge                            |
      | set.stale                    | set              | the Stale badge                                            |
      | set.not-measured             | set              | the Not measured badge                                     |
      | features.loaded              | features         | the features table                                         |
      | features.empty               | features         | "No feature inventory yet"                                 |
      | features.error               | features         | "Could not read features.json"                             |
      | flows-table.loaded           | flows-table      | the flows table                                            |
      | flows-table.empty            | flows-table      | "No declared flows to list"                                |
      | flows-table.stale            | flows-table      | the Stale badge beside listed flows                        |
      | flows-table.not-measured     | flows-table      | "Not measured yet" beside listed flows                     |
      | flow-detail.loaded           | flow-detail      | the steps table, no partial-path notice                    |
      | flow-detail.partial          | flow-detail      | the partial-path notice                                    |
      | flow-detail.stale            | flow-detail      | the Stale badge                                            |
      | flow-detail.not-found        | flow-detail      | "No path matched this flow"                                |
      | suggestions.loaded           | suggestions      | suggestion cards                                           |
      | suggestions.empty            | suggestions      | "No suggestions yet"                                       |
      | suggestions.error            | suggestions      | "Could not read suggestions"                               |
      | viewport-compare.loaded      | viewport-compare | the compare table                                          |
      | viewport-compare.stale       | viewport-compare | the Stale badge                                            |
      | viewport-compare.not-measured| viewport-compare | the Not measured badge in a column                         |
      | states-table.loaded          | states-table     | the states table, no notice                                |
      | states-table.empty           | states-table     | "This snapshot has no states"                              |
      | states-table.partial         | states-table     | "Partial crawl"                                            |
      | states-table.stale           | states-table     | the Stale badge                                            |
      | states-table.not-measured    | states-table     | "Not measured yet"                                         |
      | states-table.error           | states-table     | "Could not read this snapshot"                             |
      | state-detail.loaded          | state-detail     | the state facts                                            |
      | state-detail.stale           | state-detail     | the stale notice                                           |
      | state-detail.not-measured    | state-detail     | "Not measured yet"                                         |
      | state-detail.error           | state-detail     | "Could not read this snapshot"                             |
      | app-overview.loaded          | app-overview     | the structure tiles, no partial notice                     |
      | app-overview.partial         | app-overview     | "Partial crawl"                                            |
      | app-overview.stale           | app-overview     | the Stale badge                                            |
      | app-overview.not-measured    | app-overview     | "Not measured yet"                                         |
      | app-overview.error           | app-overview     | "Could not read this snapshot"                             |
      | app-graph.loaded             | app-graph        | the graph, no partial notice                               |
      | app-graph.empty              | app-graph        | "This snapshot has no states"                              |
      | app-graph.partial            | app-graph        | "Partial crawl"                                            |
      | app-graph.stale              | app-graph        | the Stale badge                                            |
      | app-graph.not-measured       | app-graph        | "Not measured yet"                                         |
      | app-graph.error              | app-graph        | "Could not read this snapshot"                             |
      | priorities.loaded            | priorities       | the rules of the fixture's target                          |
      | priorities.empty             | priorities       | "0 rules"                                                  |
      | priorities.error             | priorities       | "Could not read the overlay"                               |
      | job.loaded                   | job              | the done job                                               |
      | job.queued                   | job              | the queued job                                             |
      | job.failed                   | job              | the failed job                                             |
      | job.cancelled                | job              | the cancelled job                                          |
      | job.not-responding           | job              | "not responding"                                           |
      | job.error                    | job              | "Could not read job status"                                |
      | home.loaded                  | home             | the crawl sets of the instance                             |
      | progress.loaded              | progress         | the running, queue and recent blocks                       |
      | not-found.loaded             | not-found        | "Not found" (status 404 by design)                         |

  Scenario: the job.running key is restamped and never captured
    Then job.running names a running job with no queue file, whose clock is "restamped"

  Scenario: damaged files serve only their own keys
    Then the summary names each damaged file and the keys it serves
    And the home view lists every readable set, the progress view lists no damaged job, and every other key keeps its page state

  Scenario: the two root-wide empty states are named as not provided
    Then the summary names home.empty ("No crawl sets yet") and progress.empty ("Nothing is running and the queue is empty")
    And gives the reason: they show only when the whole runs root or home is empty, which no route parameter selects

  Scenario: the Flows table and the compare view have no error page state (planner ruling)
    Then the manifest lists no flows-table.error and no viewport-compare.error, and the summary provides neither
    Because a damaged set.json reads as not-found and a damaged member graph is skipped; their error panels need an I/O error inside the reader, which no stored file causes

Feature: Determinism and the home tree

  Scenario: two runs write identical files
    Given two empty instances with the same source snapshot
    When the generator runs into each
    Then the two runs/sets/<id> trees, every member's graph.json and scores.json, and the two home/ trees are byte-identical
    And the generator's source contains no `Date.now`, no `new Date()` without an argument and no `Math.random`

  Scenario: the home tree holds the jobs, the queue and the priorities
    Then home/jobs holds a done, a failed, a cancelled and a stale running job, and a queued job
    And home/queue holds the queued job's entry
    And home/targets/<target>/overlay.json holds the fixture target's priority rules
    And every folder is mode 0700 and every file mode 0600

  Scenario: the existing suite is unchanged
    Then ui/e2e/global-setup.ts and every file under ui/e2e other than the two new ones are unchanged
    And `scripts/env.sh npm --prefix ui run test:e2e` exits 0
