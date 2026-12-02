Feature: Path cost family: re-time resolved flows and store FlowRecords and path.* leaves
  `ariadne measure` fills the C2 `flows` block of scores.json (and the scores.sqlite `flows` table)
  with one FlowRecord per resolved flow: the chosen FlowPath, fewestHops, one timing per engine and
  the raw path.* leaves. Values are raw: no curve and no score is stored.

  Background:
    Given a fixture crawl whose graph holds the publish wizard
    And a measure config with the flow "publish" to the wizard's Publish control

  Scenario: A resolved config flow becomes a FlowRecord
    When `ariadne measure <run-dir>` runs with that measure config
    Then scores.json flows["publish"] has kind "config", status "resolved", its FlowPath and fewestHops
    And timings.A has engine "A" and version "klm@1"
    And every path.* leaf has status "ok"
    And the record has exactly the C2 FlowRecord fields

  Scenario: The leaves equal the hand-counted values
    Given a hand-built graph and a flow with a click over an inferred-from-href edge, a typed value, a select, a control below the fold and a blocked last step
    When the flow records are built
    Then path.steps counts every step, the blocked last step included
    And path.clicks counts the click steps, the inferred-from-href step and the blocked press included
    And path.typing is the number of typed characters
    And path.selects counts the select steps
    And path.scrolls counts the steps where engine A emits a SCROLL
    And path.screens counts the distinct states the path visits
    And path.branches sums, per step, the traversable out-degree of its `from` state minus one (never below 0), with inferred-from-href exits counted and blocked, budget and left-app exits left out
    And path.fewestHops equals FlowRecord.fewestHops
    And path.seconds equals timings.A.seconds

  Scenario: A not-found flow
    Given a flow whose `to` matches no state
    When measured
    Then its FlowRecord has status "not-found", path null, fewestHops null and timings {}
    And every path.* leaf has status "n/a" with value null and the reason in `error`

  Scenario: A timing that throws fails one leaf of one flow
    Given an engine A that throws for one flow
    When measured
    Then that flow's path.seconds has status "failed" with the error message and its timings has no "A"
    And its other path.* leaves are "ok"
    And every other flow is timed as usual
    And measure exits 0

  Scenario: The preset in force
    Given no measure config
    When a desktop snapshot is measured
    Then flows are chosen and timed with the built-in preset mouse@1 (DEFAULT_PRESET_FOR)
    And the embedded measureConfig and its hash are the same as before this story

  Scenario: Scores written before this story read as leaves-added
    Given a scores.json with registryVersion 4 and no flows
    When loadScores reads it
    Then stale is "leaves-added"
    And no flow subject has a path leaf

  Scenario: Scores measured with a measure config file are not stale
    When a run is measured with a measure config file
    Then scores.json embeds that config with its sourcePath
    And the staleness check reads null

  Scenario: The registry holds the Path cost family
    Then the nine path.* leaves are level "flow", scopes ["whole"], curve "log-normal", with the pinned units
    And path.fewestHops is informational and the other eight are not
    And registryVersion is 5 and MEASURE_VERSION is unchanged

  Scenario: configs/flayr.measure.json is valid
    When configs/flayr.measure.json is validated by validateMeasureConfig
    Then it passes with presets mouse@1 and touch@1 equal to DEFAULT_PRESETS, presetFor equal to DEFAULT_PRESET_FOR, levelsK 3 and no flows

  Scenario: scores.sqlite mirrors the flows
    When scores.sqlite is opened after a measure
    Then the flows table has one row per FlowRecord with its path and timings as JSON
    And the leaf_values rows of level "flow" equal the leaves in scores.json

  Scenario: A joined flow is timed across its segments
    Given a joined flow over two crawl sets
    When the set of its first segment is measured
    Then the FlowRecord has kind "joined", one seam, and a CHOICE operator for the steps of both segments
