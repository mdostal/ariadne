Feature: t-038 one graph parse per snapshot behind the screenshot route, and lazy thumbnails that reserve their size

  Scenario Outline: Parses equal distinct snapshots on a view (AC 1)
    Given a perf instance of the frozen fixture seed
    When the <view> view and all its thumbnails have loaded
    And its screenshot requests are replayed through the read library
    Then the graph parses they cause equal the number of distinct snapshots among them
    And ui/e2e/perf/screenshot-budget.spec.ts asserts `screenshot-graph-parses-per-view` against that reference

    Examples:
      | view             |
      | viewport-compare |
      | flow-detail      |

  Scenario: No second parse for a second state of one snapshot (AC 2)
    Given graph.json is unchanged and settled
    When loadScreenshot runs for two states of one snapshot
    Then graph.json is parsed once
    When graph.json is rewritten, by rename or in place
    Then the next call parses it again and serves the new stored path

  Scenario: The header is unchanged (AC 3)
    Then the screenshot route answers `Cache-Control: private, no-store` on 200 and 404

  Scenario: Every refusal still refused on a warm lookup (AC 4)
    Given a lookup kept for the snapshot
    When each refused case of test/read-screenshot.test.ts runs again
    Then it is still NotFoundError: path validation and the descriptor-checked read run on every request

  Scenario: Lazy thumbnails with a reserved box (AC 5, AC 6)
    Given the compare view
    Then every img[data-thumb] carries loading="lazy" inside a frame the SVG spacer sizes
    And check 6 of ui/e2e/mobile/gesture-lazy.spec.ts holds there, and its known-failure file is deleted

  Scenario: Other views' check-6 files stay (AC 7)
    Then flow-detail's and state-detail's check-6 files are unchanged and their checks still fail as the files expect
