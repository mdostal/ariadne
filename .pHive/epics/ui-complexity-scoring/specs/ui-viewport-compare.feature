Feature: Viewport compare - the same route side by side at every crawl-set member
  /sets/<setId>/compare?snapshot=<snapshotId>&state=<stateId> (G1 brief view 3b) shows one column per
  member of the crawl set, in set order, for the state's same route (route + sorted dialogs + sorted
  selected tabs, sameRoute in the read library). It says "same route", never "same state". Values are
  never compared across columns: relative colour is per viewport class and there are no deltas.

  Background:
    Given the production standalone build is serving the e2e runs root
    And the compare fixture set (ui/e2e/fixtures/compare-set.ts) is written: a measured crawl set with
      desktop 1440x900, tablet 768x1024 and mobile 390x844 members, each with a screenshot per state
    And in that set desktop state A '/a' has exactly one same-route state in tablet and in mobile
    And desktop state B '/b' has two same-route states in tablet and none in mobile

  # AC1
  Scenario: one match in every member shows three filled columns under the heading "same route"
    When I open /sets/<set>/compare?snapshot=<desktop>&state=<A>
    Then the response is 200
    And the h1 reads "Same route · /a"
    And there are three member columns in set order: desktop, tablet, mobile
    And each column header shows the viewport name and size ("desktop 1440×900", "tablet 768×1024", "mobile 390×844")
    And the desktop column header is tagged "from here"
    And each column shows a screenshot thumbnail served by /api/screenshot/<snapshot>/<state>, linking to that state
    And each column shows the selected leaf values with their units (for example "4 controls")
    And no text on the page says "same state"

  # AC2
  Scenario: a member with no same-route state shows the designed no-match state and no values
    When I open the compare view for desktop state B
    Then the mobile column shows "no same-route state in mobile"
    And the mobile column has no thumbnail and no value marks, only dashes

  # AC3
  Scenario: a member with two same-route states shows the chooser; picking fills the column and the URL
    When I open the compare view for desktop state B
    Then the tablet column shows the chooser "tablet 768×1024 · 2 same-route states"
    And opening it lists both states by title and the first 8 characters of their ids
    And the tablet column has no values until one is picked
    When I pick the second state
    Then the URL carries pick.<tabletSnapshotId>=<thatStateId>
    And the tablet column shows that state's thumbnail and values
    And reloading that URL shows the same column (the view is shareable)
    And a pick that is not one of the column's same-route states is ignored

  # AC4
  Scenario: relative colour is per viewport class, with the "relative within each viewport" legend
    When I open the compare view for desktop state A with curves=none
    Then every raw-leaf mark is in the relative palette with its Q tag
    And each column's quintile equals leafQuantiles for that member's own viewport class
    And the legend's first line reads "relative within each viewport"
    And the leaf row headers carry the "relative" tag
    When I select the test curves (scoring-curves@0-test)
    Then the calibrated leaves (items.controls, items.actions, groupings.landmarks) show the score pill
    And the score legend names the curves version

  # AC5
  Scenario: a ColumnPicker preset applies to every column and at most 7 information groups show
    When I open the column picker on the compare view and apply the "Items" preset
    Then the URL carries cols= with the Items leaves
    And every member column shows a cell for each Items leaf, and no other family's leaves
    And the picker reports at most "7 of 7 groups shown"
    And the page shows at most 7 information groups (title and context, one per member column, legend)
    When the selection has no leaves and no scores
    Then the view says "Choose columns to compare."

  # AC6
  Scenario Outline: "Compare viewports" opens the compare view for that snapshot and state
    Given <where>
    When I activate "Compare viewports"
    Then the compare view opens for that snapshot and state, keeping scope and curves
    Examples:
      | where                                        |
      | a States table row of a crawl-set member     |
      | State detail of a crawl-set member           |

  Scenario: a snapshot outside a crawl set has no "Compare viewports" link
    When I open State detail of the xss-fixture snapshot (no crawl set)
    Then there is no "Compare viewports" link

  # AC7
  Scenario: axe is clean in light and dark, and thumbnails name viewport and state title
    When axe scans the match, no-match and several-matches states (chooser closed and open)
    Then there are zero violations in both colour schemes
    And every thumbnail's alt text names its viewport and the state's title

  # AC8
  Scenario Outline: unknown or malformed ids are a 404
    When I request <url>
    Then the response is 404
    Examples:
      | url                                                           |
      | /sets/no-such-set-20261121T000000Z/compare?snapshot=<d>&state=<A> |
      | /sets/<set>/compare?snapshot=<d>&state=..%2F..%2Fetc          |
      | /sets/<set>/compare?snapshot=<d>&state=ffffffffffffffff       |
      | /sets/<set>/compare?snapshot=<other set's snapshot>&state=<A> |
      | /sets/<set>/compare (no snapshot or state)                    |

  Scenario: the e2e writes no tracked file
    Then after the run `git status --porcelain` is unchanged

  # SEC MOD-1
  Scenario: the hostile state renders as literal text
    Given a compare fixture state whose route, title and dialog hold the HTML and script payloads,
      with two hostile-titled same-route states in tablet
    When I open its compare view and open the chooser
    Then window.__xss is undefined and no dialog fired
    And both payloads are visible as literal text
    And no crawled URL is rendered as a link on the page (none is shown), so no javascript: link exists
