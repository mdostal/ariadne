Feature: Engine A times a resolved FlowPath (KLM / touch-KLM, Fitts, scroll, M, choice)
  Engine A (id 'A', version 'klm@1') is a pure C5 PathCostEngine. It never chooses or changes a path.
  Every number below is hand-computed from the preset constants; seconds are relative predictions.

  Background:
    # Constants amended in execution review round 1: fitts 0.1/0.15 -> 0.37/0.13 (Cockburn 2007), tap 0.15/0.2 -> 0.2922/0.0524 (Bi, Li and Zhai 2013).
    Given the built-in presets mouse@1 (K 0.28, B 0.1, H 0.4, M 1.35, R 0, fitts a 0.37 b 0.13, scroll 1.0 s per viewport)
    And touch@1 (touch, tap a 0.2922 b 0.0524, the same klm and scroll)
    And Fitts seconds = a + b * log2(D / W + 1), W = max(1, min(box.width, box.height))
    And the pointer starts at the viewport centre

  Scenario: Click then type on a mouse preset
    Given a 2-step FlowPath at desktop 1440x900: click a control at box (670, 430, 100, 40) leading to another state, then type 'abc' into a control at box (300, 200, 200, 30) staying on the same state
    And choiceSec returns a value for both `from` states
    When engine A times it with mouse@1
    Then the operators are [M, CHOICE, P, B, B, R, M, CHOICE, P, B, B, H, K, K, K]
    And the first P is 0.37 + 0.13 * log2(0 / 40 + 1) and the second P is 0.37 + 0.13 * log2(hypot(320, 235) / 30 + 1)
    And seconds equals the sum of the operator seconds to within 1e-9

  Scenario: A target below the fold costs a SCROLL
    Given a click on a control whose box is (100, 2000, 200, 50) at a 900 px tall viewport
    When timed with mouse@1
    Then a SCROLL operator precedes its P with seconds 1.0 * ceil((2000 + 50 - 900) / 900) = 2 and note 'scroll 2 viewports'
    And the Fitts distance of the P is measured from the pointer to (200, 450), the viewport's vertical centre

  Scenario: A target in the fold costs no SCROLL
    Given a click on a control whose box starts inside the first viewport
    When timed
    Then no SCROLL operator is emitted

  Scenario: The same path on a touch preset
    Given the click-then-type path at mobile 390x844
    When timed with touch@1
    Then no P, B or H operator appears
    And each press is one TAP with seconds = tap.a + tap.b * log2(D / W + 1)
    And three K operators remain for the typed characters

  Scenario: Select opens the list, then picks the option
    Given a select step on a control with box height 30
    When timed with mouse@1
    Then the press operators are P, B, B, P, B, B and the second P uses D = 60 and W = 30
    When timed with touch@1
    Then the press operators are TAP, TAP and the second TAP uses D = 60 and W = 30

  Scenario: Navigate has no human press
    Given a navigate step that changes state
    When timed
    Then its operators are M, CHOICE (when available) and R only

  Scenario: The hand homes back to the mouse after typing
    Given a type step followed by a click step on a mouse preset
    When timed
    Then an H operator precedes the P of the click step

  Scenario: A type step with an empty value (amended in execution review round 1)
    Given a type step whose value is '' or null, followed by a click step, on a mouse preset
    When timed
    Then the type step's press operators are P, B, B with no H and no K
    And no H precedes the P of the click step

  Scenario: A blocked last step
    Given a path whose last step is blocked (to null)
    When timed
    Then the press operators of that step are present, its B (or TAP) operators carry note 'blocked'
    And no R operator follows it

  Scenario: A blocked step in the middle of a joined path (carryover from flows-resolve)
    Given a joined FlowPath whose step 1 is blocked (to null) and ends segment 0
    When timed
    Then step 1 has its press operators and no R, and the steps after it are timed

  Scenario: Choice time is missing for one state
    Given choiceSec returns 1.7 for the first step's `from` state and null for the second's
    When timed
    Then the first step has CHOICE 1.7
    And the second step has no CHOICE operator and its M carries note 'choice n/a'

  Scenario: A seam resets the pointer
    Given a joined FlowPath with seams [3]
    When timed
    Then the Fitts distance of step 3 is measured from the viewport centre
    And no operator is emitted for the seam itself

  Scenario: A step without a stored control
    Given a click step whose control is null
    When timed
    Then its pointing operator costs a + 2 * b with note 'no box', no SCROLL is emitted and the pointer does not move

  Scenario: The pointing constants are checked by one rule (amended in execution review round 1)
    Given a preset whose pointing pair has a < 0 or b <= 0
    Then flows-resolve's stepPreset refuses it with a ConfigError naming the field
    And engine A rejects it with a TypeError naming the field
    And a pair with a = 0 and b > 0 is accepted by both

  Scenario: Deterministic and labelled
    Given the same FlowPath and preset
    When timed twice
    Then both PathTiming objects are deepStrictEqual, engine is 'A' and version is 'klm@1'
    And the path and the preset are unchanged
    And timingLabel reads 'relative/predicted (A klm@1, mouse@1)'

  Scenario: The engine module is pure
    Given src/measure/engines/klm.ts and everything it imports
    Then none of it imports node:fs, node:sqlite, playwright or src/store.ts, and klm.ts does not use import.meta
