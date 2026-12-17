Feature: Engine A/B in Flow detail and an engine B column in the Flows table
  Flow detail (G1 brief view 10c) shows engine A's and engine B's timings of the same stored FlowPath
  side by side: three tiles (Engine A, Engine B, Difference) and the steps table with each engine's
  operators and subtotal, aligned by Operator.step. The Flows table offers "B seconds (relative)" as an
  optional column in the ColumnPicker's Path group (Flows preset). Engine B is a check on engine A's
  constants, not an independent model (docs/decisions.md D12): the view says so in text. Everything
  comes through src/read (loadScores, flowQuantiles, flowTimingLabel); the UI computes no timing and no
  quantile, only the B - A and B / A of the two stored totals, as text.

  Background:
    Given the production standalone build is serving the e2e runs root
    And the flows fixture set "flw" is written by ui/e2e/fixtures/make-flows-set.ts, every timing made by
      the engines measure runs (ENGINES in src/measure/leaves/path-cost.ts), not written by hand:
      | member  | preset  | engines                                                                       |
      | desktop | mouse@1 | A and B; on "sugg-4be1a09c" engine B failed (timingErrors), A timed it        |
      | tablet  | touch@1 | A only: a scores.json written before engine B                                 |
      | mobile  | touch@1 | A and B                                                                       |

  # AC1
  Scenario: both totals with their labels, and the difference as text
    When I open Flow detail of "publish-campaign" at desktop
    Then the Engine A tile shows timings.A.seconds to 0.1 and "relative/predicted (A klm@1, mouse@1)"
    And the Engine B tile shows timings.B.seconds to 0.1 and "relative/predicted (B <timings.B.version>, mouse@1)",
      with the version read from the stored timing (today cogulator@e1fd3ff), never hard-coded
    And the Difference tile reads "B − A = <signed value to 0.1>" and "B / A = <ratio to 0.01>"
      and the note "same path, two engines"
    And a note says that engine B is a check on engine A's constants: no pointing geometry, A's scroll
      counts and choice time, so B − A is not a measurement
    And no figure on the page carries a bare "s"

  # AC2
  Scenario: the operator breakdown has one column per engine, aligned by step
    When the steps table of "publish-campaign" at desktop renders
    Then the header has "A operators", "A subtotal", "B operators", "B subtotal", each operators header
      carrying its engine's label
    And each step row lists A's operators whose step is that row's index in the A column and B's in the
      B column, each B operator with its Cogulator note ("Look", "Click; blocked", "Type; 11 characters")
    And the A subtotals sum to the A total and the B subtotals to the B total (to 0.1)
    And operators are never paired row by row across engines

  Scenario: a step with no B operators shows a dash
    Given engine B has no operator for a step that engine A timed
    When the B cells of that step render
    Then the B operators and B subtotal cells read "—"

  # AC3
  Scenario: scores without timings.B (an older measure) in Flow detail
    When I open Flow detail of "publish-campaign" at tablet
    Then the Engine B tile reads "engine B not measured"
    And every step's B operators cell reads "engine B not measured"
    And the Difference tile says it needs both engines, with no number
    And no error panel or raw error text is shown

  Scenario: engine B failed on one flow (timingErrors) in Flow detail
    When I open Flow detail of "sugg-4be1a09c" at desktop
    Then the Engine B tile reads "engine B not measured" with the designed reason
      "Engine B could not time this path; engine A is unaffected."
    And the raw reason stored in scores.json timingErrors is not on the page

  Scenario: scores without timings.B in the Flows table
    When I open the Flows table with the "B seconds (relative)" column
    Then every resolved flow's B cell at tablet reads "engine B not measured", with no colour
    And "sugg-4be1a09c" at desktop reads "engine B not measured"
    And no error is shown

  # AC4
  Scenario: the user adds "B seconds (relative)" from the ColumnPicker
    Given the Flows table with the default Flows preset (no B column)
    When I open Columns, tick "B seconds (relative)" in the Path group and apply
    Then the URL's cols holds "timings.B" and each member group gains a "B seconds" column tagged
      "relative", its header naming engine B's label
    And each B cell shows timings.B.seconds to 0.1 with "relative/predicted", in the relative palette
      at the quintile of flowQuantiles' "timings.B@flow" key for that member's class
    And the legend reads "relative within each viewport"
    And the B column sorts like the other columns

  Scenario: the read library ranks engine B's seconds within the set
    Given members of one class with timings.B on some resolved flows
    When flowQuantiles runs for that class
    Then "timings.B@flow" holds the mid-rank quantile of each finite timings.B.seconds,
      keyed "<snapshotId>:<flowId>", and flows without timings.B get no quantile

  # AC5
  Scenario: axe and non-colour cues
    When the e2e scans Flow detail (A and B, B missing, B failed) and the Flows table with the B column,
      in light and dark
    Then there are zero violations
    And the A/B difference is text with an explicit sign and value, with no colour scale

  # SEC (binding rules)
  Scenario: the hostile flow with engine B
    When Flow detail of "hostile-flow" and the Flows table with the B column load
    Then the XSS harness finds no script run and the hostile strings are literal text

  Scenario: engine B's code is never reachable from the UI
    When the import walk runs from src/read/index.ts
    Then src/measure/engines/cogulator.ts and cogulator-operators.ts are not reached
    And no file under ui/app or ui/lib imports them

  # AC6
  Scenario: typecheck, build and e2e pass and write no tracked file
    When typecheck (root and ui), the UI build with check-trace, and the e2e (flows and engine-ab) run
    Then all pass and git status shows no tracked file changed by the e2e run
