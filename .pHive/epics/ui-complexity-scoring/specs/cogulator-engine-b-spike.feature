# Story cogulator-engine-b-spike. Written before the implementation, for both outcomes.
# Timebox clock started 2026-11-23T19:36Z (research step).
Feature: Cogulator as engine B behind the C5 PathCostEngine

  Background:
    Given the operator table is copied from one full 40-character commit SHA of github.com/Cogulator/Cogulator
    And flows-resolve has chosen one FlowPath per flow, and engines never pick their own path

  # ---------- either outcome ----------

  Scenario: The decision is recorded
    When the spike ends
    Then docs/decisions.md has an entry "D12. Cogulator engine B spike"
    And it states GO or NO-GO, the pinned commit SHA, the licence, pass/fail evidence for each of the four go criteria and the time spent
    And it records whether engine B is a synchronous FlowEngine or measure became async

  Scenario: Engine A is untouched
    When test/engine-a.test.ts runs
    Then every engine A test passes with src/measure/engines/klm.ts and types.ts unchanged

  # ---------- GO ----------

  Scenario: Measure writes two timings from one path
    Given a GO
    When measure runs on a graph with a resolved flow
    Then that flow's FlowRecord.timings has exactly the keys "A" and "B"
    And timings.B equals engine B run directly on the stored FlowRecord.path with the preset in force (deepStrictEqual)
    And timings.B.engine is "B" and timings.B.version is "cogulator@" followed by the first 7 characters of the pinned SHA
    And path.seconds is still timings.A.seconds

  Scenario: Engine B is deterministic and leaves its inputs alone
    Given a GO
    When engine B times the same FlowPath twice with the same preset
    Then both PathTiming results are deepStrictEqual
    And the path and the preset are unchanged
    And the synchronous form and the C5 async form return the same PathTiming

  Scenario: Every Cogulator operator maps to a C5 op
    Given a GO
    When engine B times a path with click, type, select and navigate steps on a mouse preset and on a touch preset
    Then every operator's op is one of K, P, B, H, M, TAP, SCROLL, CHOICE, R
    And every operator's note starts with the name of the Cogulator operator it came from
    And Look and Cognitive_processor, which C5 has no op for, are op "M"
    And seconds equals the sum of the operators

  Scenario: Choice time comes from the same source as engine A
    Given a GO and a joined flow whose later segment leaves a state of another graph
    When engine B times it
    Then each step's CHOICE seconds is ctx.choiceSec(step.from) rounded to the millisecond, the value engine A used
    And a step whose choice time is null has no CHOICE and its first Look is noted "choice n/a"

  Scenario: A blocked press and a seam are handled as in engine A
    Given a GO and a joined path with a blocked press in the middle and a seam after it
    When engine B times it
    Then the blocked step's press is timed and noted "blocked", and it has no R
    And the hand is off the keyboard again at the seam

  Scenario: Text from the app never reaches the Cogulator model
    Given a GO and a path whose control names and typed values contain "*", "(", "<" and newlines
    When engine B builds its script
    Then the script holds only generated labels, and the typed value appears as a placeholder of the same length

  Scenario: A preset engine A refuses is refused by engine B
    Given a GO
    When engine B is given a preset that presetProblem rejects
    Then it throws a TypeError naming the field

  # Amended in execution review (planner decision, D12): the git dependency is dropped and the
  # operator table is copied with attribution. The scenario this replaces: "The dependency is
  # pinned and needs no script".
  Scenario: Cogulator is not a dependency; its operator table is copied with attribution
    Given a GO
    Then package.json and package-lock.json have no Cogulator dependency and no git dependency
    And src/measure/engines/cogulator-operators.ts holds the eleven operator rows and names Cogulator, default-operators.js, the full commit SHA, Apache-2.0 and "Copyright 2014 The MITRE Corporation" with a link to the LICENSE
    And THIRD_PARTY_NOTICES.md at the repository root carries the same attribution
    And engine B loads relative modules only, with no node: module and no build-time path

  Scenario: Equivalence with Cogulator is checked on demand
    Given a clone of Cogulator at the pinned commit under /pantheon/scratch
    When spikes/cogulator-engine-b.ts runs with --cogulator <clone>
    Then Cogulator's processor reports the same operator and milliseconds on every line of every model, and the same total
    And no npm script runs it

  Scenario: An engine B failure is logged and recorded
    Given a GO and a flow engine B cannot time
    When measure runs
    Then that flow has timings.A and no timings.B, and every leaf is as engine A alone gives it
    And scores.json timingErrors[flowId].B holds the reason, and the same reason is logged

  # ---------- NO-GO ----------

  Scenario: Nothing ships on a NO-GO
    Given a NO-GO
    Then src/measure/engines/cogulator.ts does not exist and package.json has no Cogulator dependency
    And spikes/cogulator-engine-b.ts records how far the attempt got
    And ui-engine-ab.yaml carries a "deferred:" block citing the decision entry
