Feature: Metric tree panel on State detail (ui-metric-tree-panel)
  On /snapshots/<id>/states/<stateId>, the right column ends with the Metric tree panel (G1 brief item 4):
  complexity -> families -> leaves, for the selected scope ("Above the fold" / "Whole page") and the
  selected curves version. Every number comes from loadScores (C3/C11); the UI bins and formats only.
  Wording follows brief rule (c): "uncalibrated", "not yet calibrated", "failed leaf", "no applicable
  leaves", "basic average", "k of n families", "n/a (not counted)", "not averaged", tag "whole".
  The panel shares the `scope` and `curves` URL parameters, and their fallback, with the States table.

  Background:
    Given every command runs through the lane wrapper (scripts/env.sh)
    And the UI is the production standalone build on 127.0.0.1:3301 (ARIADNE_CURVES_REPO = test/fixtures/curves)
    And ui/e2e/fixtures/make-tree-snapshot.ts has written the tree snapshot (desktop class, no crawl set) with
      a graph.json and a fresh scores.json holding three states:
      | state   | what it holds                                                                                   |
      | clean   | items.controls 22/40, items.actions 9/15, items.inputs 5/6, items.openDialogs n/a; every other leaf ok; whole leaves with coverage (levels.minSteps partial) |
      | failed  | as clean, but groupings.clusters failed at fold and page (error text in scores.json)           |
      | hostile | route and title HOSTILE_TEXT, plus two ok leaves whose ids carry HTML_PAYLOAD and SCRIPT_PAYLOAD |
    And afterAll removes the tree snapshot

  # ---------- AC1: no curves ----------

  Scenario: selection 'none' shows everything uncalibrated
    When I open the clean state with ?curves=none
    Then the panel "Metric tree" is in the right column after the facts
    And complexity reads "not yet calibrated" with the "basic average" tag and "0 of 4 families"
    And the families Items, Groupings, Levels and Connectivity each read "not yet calibrated"
    And every leaf row shows its raw value with unit (e.g. "22 controls"), a scope tag (fold or whole) and "uncalibrated"
    And items.openDialogs reads "n/a (not counted)"
    And the anchor column reads "no curves selected"

  # ---------- AC2: test curves ----------

  Scenario: the test curves grade the anchored leaves
    When I open the clean state with ?curves=scoring-curves@0-test
    Then items.controls shows the anchor "log-normal · simple 8 · typical 25", scope tag "fold" and a score pill
    And items.inputs shows "no anchor in this version", "uncalibrated" and the tag "excluded"
    And the Items family lists items.inputs among its excluded leaves (uncalibrated)
    And the Items family shows a score pill, the tag "basic average" and "2 of 8 leaves" (fold: 9 Items leaves, openDialogs n/a)
    And complexity shows a score pill, "basic average" and "3 of 4 families" with "left out: Levels (not yet calibrated)"
    And the score legend reads "score (basic average)" and names the curves version

  Scenario: a corrupt or unreadable curves version falls back to uncalibrated values with a notice
    Given ARIADNE_HOME/curves/current.json is not JSON
    When I open the clean state with the default selection ('current')
    Then the panel shows every leaf "uncalibrated" and its families "not yet calibrated"
    And the note "Could not read the selected scoring curves, so every value is shown uncalibrated." shows
    Given instead a curves file "scoring-curves@7-broken" in ARIADNE_HOME/curves that is not JSON
    When I open the clean state with ?curves=scoring-curves@7-broken
    Then the note "Could not list the scoring curves." shows and the values still show, uncalibrated
    And an unknown curves name in the URL is treated as the default ('current'), never echoed

  # ---------- AC3: failed and n/a (amended in execution review round 1: designed text per G1 rule (c)) ----------

  Scenario: a failed leaf nulls its family; an n/a leaf is not counted
    When I open the failed state with ?curves=scoring-curves@0-test
    Then groupings.clusters reads "failed" with the designed text (G1 brief rule (c): never the raw error)
      "This leaf could not be measured. Re-measure; if it repeats, check the job log."
    And the raw error text from scores.json is not on the page
    And groupings.clusters carries no "excluded" tag and is not in the Groupings excluded list
    And the Groupings family reads "failed leaf" with no score pill
    And complexity names Groupings among the families left out, "(failed leaf)"
    And items.openDialogs reads "n/a (not counted)"

  # ---------- AC4: informational and whole ----------

  Scenario: informational and whole-scope leaves
    When I open the clean state at scope fold and then at scope page
    Then levels.discoveryDepth shows its value ("hops") and "not averaged" at both scopes
    And every Levels and Connectivity leaf carries the tag "whole" at both scopes
    And levels.minSteps shows its coverage "partial" as icon plus word
    And items.textLength (page only) is listed at scope page and not at scope fold

  # ---------- AC5: keyboard ----------

  Scenario: family rows are disclosure buttons
    When I Tab to the Items family button
    Then it is a button with aria-expanded="true" (four families or fewer open by default) and aria-controls naming its leaf region
    When I press Enter
    Then aria-expanded is "false", the region is hidden, and focus stays on the button
    When I press Space
    Then aria-expanded is "true" and the region is visible again
    And the scope control is a radio group labelled "Scope" whose checked radio is announced,
      reachable by Tab, and changing it with the arrow keys then Apply navigates with scope=page

  # ---------- AC6: value parity ----------

  Scenario Outline: every number on the panel matches loadScores
    Given loadScores(<snapshot>, { curves: <curves> }) run node-side (createReadApi over the e2e roots)
    When I open the <state> state with ?curves=<curves>&scope=<scope>
    Then complexity, every family score and every leaf score match the node result to two decimals
    And each family's "Excluded, uncalibrated" list equals its excludedLeaves minus failed leaves (none with no curves),
      the same leaves that carry the "excluded" tag
    And every raw value matches to the displayed precision, and every leaf the node result lists is shown

    Examples:
      | state  | curves                 | scope |
      | clean  | scoring-curves@0-test  | fold  |
      | clean  | scoring-curves@0-test  | page  |
      | failed | scoring-curves@0-test  | fold  |
      | clean  | none                   | fold  |

  # ---------- AC7: axe ----------

  Scenario Outline: axe in light and dark
    When I open <view>
    Then @axe-core/playwright (wcag2a, wcag2aa, wcag21a, wcag21aa) reports zero violations in light and in dark
    And every score pill prints its number (colour is never the only encoding)

    Examples:
      | view                                          |
      | the clean state, collapsed (every family closed) |
      | the clean state, expanded                     |
      | the clean state with the test curves          |
      | the failed state with the test curves         |

  # ---------- states the panel must cover ----------

  Scenario: a state of an unmeasured snapshot
    When I open a state of set B's desktop member (no scores.json)
    Then the panel reads "Not measured yet" with the measure command, and the rest of the page renders

  Scenario: crawled and file-read text is inert
    When I open the hostile state
    Then the leaf ids carrying HTML_PAYLOAD and SCRIPT_PAYLOAD show literally inside the panel
    And the long ids wrap inside the panel (no horizontal overflow)
    And no script ran and no dialog fired (expectNoXss with both text payloads shown)

  # ---------- links keep the view (ui/e2e/states-table.spec.ts) ----------

  Scenario: opening a state keeps the scope and curves the link's view was showing
    Given the States table fixture set, with the table open at ?scope=page&curves=scoring-curves@0-test&sort=route:asc
    Then every row link is /snapshots/<id>/states/<stateId>?scope=page&curves=scoring-curves%400-test (no cols, sort or group)
    When I follow the first row link
    Then the Metric tree panel shows "Whole page" checked and the test curves selected and in use
    And the viewport switcher's same-route link to mobile carries the same query
    When I follow it
    Then the mobile state's panel keeps "Whole page" and the test curves
    And with the default scope and curves the row links carry no query

  # ---------- AC8: no writes ----------

  Scenario: the run leaves the checkout clean
    When the spec finishes
    Then `git status --porcelain` is what it was before the spec
    And scripts/env.sh npm run test:ui and scripts/env.sh npm run typecheck exit 0 with caches under /pantheon
