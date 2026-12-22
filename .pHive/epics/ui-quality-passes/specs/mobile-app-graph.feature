# Story mobile-app-graph (epic ui-quality-passes, step 6, wave 2).
# Written from the story's acceptance criteria and the App graph section of the mobile addendum (3.1, 3.2,
# 9). Size ids are C15's. Each scenario names the assertion ui/e2e/mobile/app-graph.spec.ts carries.
# The page changed after the addendum (passes 2 and 3: verdict, hotspots, the Explore fold, the Routes
# graph); where a statement names a part that moved, the scenario says where it is now.
Feature: The App graph in the phone and tablet layouts
  On a phone the list comes first and the map is one tap away, capped, and still until Explore map is
  pressed; on a touch tablet the same Explore switch applies; the desktop keeps its three columns.

  Background:
    Given a look instance started with `scripts/ui-sandbox.sh start --mode look` from a build of the story's tip
    And ARIADNE_SANDBOX_STATE names its state.json

  Scenario: List is the default pane (app-graph.phone.list-default, pane-param)
    Given /graph/<id> at phone with no `pane` parameter
    Then the state list shows and the map pane is not displayed
    And `pane=map` shows the map pane and hides the list
    And any other value of `pane` is the list, and it is never echoed

  Scenario: The List / Map switch (app-graph.phone.pane-switch)
    Then `nav.graph-pane-switch` named "Graph pane" holds two links, List and Map, 44 px tall, half the width
    And the current one has aria-current="page", the tab underline and a check icon
    And each link keeps every other parameter of the page

  Scenario: The map is capped (app-graph.phone.map-capped)
    Given the Map pane at phone
    Then the canvas is at most map_max_fraction_phone of the screen height

  Scenario: Pan and zoom wait for Explore map (explore-gates-gestures, explore-pressed-state, explore-ends, tablet.explore-coarse)
    Given a coarse pointer (phone and tablet)
    Then Cytoscape's user panning and zooming are off and a drag that starts on the canvas moves the page
    When Explore map is pressed
    Then it reads aria-pressed="true", looks solid with a check icon, and the polite status line says how to stop
    And a second press, Escape with focus in the map pane, or switching to List ends it; nothing else does

  Scenario: The list is bounded and has no inner scroll (list-bounded-50, tablet.list-scroll-kept)
    Then at phone `.graph-items` has no max-height and no vertical overflow
    And more than 50 matches show as the first 50 and "Show 50 more · n left" (or "Show n more")
    And at tablet the list keeps its inner scroll and there is no "Show more"

  Scenario: Details where the addendum puts them (details-inline, details-under-map)
    When a row is selected in the List pane at phone
    Then its details are the next list item, with a 44 px Open state, and Escape closes them and returns focus to the row
    When a node is tapped in the Map pane
    Then its details sit directly under the map

  Scenario: The map toolbar (map-buttons-44, tablet.targets-44)
    Then Explore map, Fit, zoom in and zoom out are 44 px and 8 px apart at phone and tablet
    And a press changes the view at once, with no animation

  Scenario: Layout on show (layout-on-show)
    Given the List pane at phone
    Then the canvas is not laid out (data-layout "idle", data-layout-runs 0) until the Map pane shows

  Scenario: Two columns at 721 to 1100 px (tablet.two-columns, tablet.no-pane-switch)
    Then the list and the canvas sit side by side and the details span below them
    And `pane` changes nothing

  Scenario: The keyboard still drives the graph (list-keyboard)
    Then arrows, Home and End move through the shown rows and Enter selects, in every layout

  Scenario: Fine pointer (app-graph.half.no-explore-gate)
    Given half-window (720 x 900, mouse) in the Map pane
    Then there is no Explore map and the canvas pans and zooms as on desktop

  Scenario: Desktop is unchanged where it counts
    Then ui/e2e/graph.spec.ts holds (three columns, data-layout, data-layout-runs, data-state-nodes, CSP)
    And ui/e2e/perf/graph-budget.spec.ts reports 0 layout runs on a second visit

  Scenario: The clean checks hold with the C8 files deleted
    Then geometry checks 2, 3, 9, 10 and 11, sweep checks 1, 7 and 8 and gesture-lazy check 5 hold for app-graph
    And no known-failure file for app-graph names mobile-app-graph
