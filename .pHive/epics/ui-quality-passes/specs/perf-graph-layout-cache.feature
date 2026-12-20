# Story perf-graph-layout-cache (t-047): the App graph keeps its laid-out positions in the browser
# (IndexedDB), keyed by a SHA-256 of the graph's structure, so a second visit runs no layout.
# Specs: ui/e2e/graph.spec.ts (existing suite) and ui/e2e/perf/graph-budget.spec.ts (sandbox `perf`
# project, C11 row graph-second-visit-layout-runs).

Feature: Cached App graph layout

  Background:
    Given a snapshot whose graph has states and traversable edges

  Scenario: A first visit runs one layout and stores the positions in the browser only
    Given a fresh browser context
    When /graph/<id> reaches data-layout="ready"
    Then data-layout-runs is 1
    And a worker named "elk-layout" was started
    And the positions are stored in IndexedDB under a key that holds the graph's hash
    And the page sent no request with a method other than GET for it
    And no file under ui/app/api changed

  Scenario: A second visit with the same graph runs no layout
    Given the first visit stored its positions (data-layout-cache="stored")
    When the same /graph/<id> is opened again in the same browser context
    Then data-layout-runs is 0
    And no worker named "elk-layout" was started on that visit
    And data-node-positions equals the value read on the first visit
    And the C11 row graph-second-visit-layout-runs (<= 0) holds

  Scenario: A changed graph runs the layout again
    Given stored positions for one graph
    When a state is added to the graph, so its hash changes
    Then the next visit runs the layout (data-layout-runs is 1)
    And the new positions are stored under the new hash

  Scenario Outline: Stored positions that cannot be used fall back to the layout
    Given <problem>
    When the page loads
    Then the layout runs as today (data-layout-runs is 1)
    And the page shows no error
    And no stored value is rendered as markup

    Examples:
      | problem                                               |
      | IndexedDB is unavailable                              |
      | the stored entry is malformed (text, not numbers)     |
      | the stored entry has fewer positions than nodes       |

  Scenario: The 4,000-edge cap is recorded
    When the story is done
    Then inferred edges are left out of the ELK input and still drawn
    And MAX_EDGES counts the edges the layout uses, with the new ceiling measured and reported
    And the "too large" test still holds

  Scenario: The CSP is unchanged
    Then the graph page's policy is ui-scaffold-guards' policy plus worker-src 'self' only
    And load, layout, select, colour, filter and a cached second visit raise no securitypolicyviolation

  Scenario: Timings are reported, never asserted
    When the budget spec runs
    Then script time for both visits and the load average are written to the report
    And only counts are asserted
