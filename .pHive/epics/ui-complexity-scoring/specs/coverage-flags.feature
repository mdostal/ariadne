# Story coverage-flags (epic ui-complexity-scoring, step 3b).
# Written from the story's acceptance criteria before implementation. AC numbers follow their order
# in stories/coverage-flags.yaml. Tests: test/coverage.test.ts (new); the pinned "one coverage rule"
# check in test/measure.test.ts moves from scores.ts to coverage.ts.
Feature: Per-state coverage and completeness by feature
  Coverage is computed from three stored snapshot facts only (State.explored, State.actionsCapped,
  State.depthCapped) by one rule in src/measure/coverage.ts:
    unexplored = !explored
    partial    = explored && (actionsCapped > 0 || depthCapped)
    complete   = explored && actionsCapped == 0 && !depthCapped
  measure fills ScoresFile.states[id].coverage, ScoresFile.app.completenessByFeature (from
  features.json) and SetScoresFile.featureCompleteness (per member snapshot id).

  # ---------- AC1: the rule, and the fields it may read ----------
  Scenario Outline: stateCoverage classes one state
    Given a state with explored <explored>, actionsCapped <capped> and depthCapped <depth>
    When stateCoverage runs
    Then it returns '<coverage>'

    Examples:
      | explored | capped | depth | coverage   |
      | false    | 0      | false | unexplored |
      | true     | 3      | false | partial    |
      | true     | 0      | true  | partial    |
      | true     | 0      | false | complete   |
      | false    | 2      | true  | unexplored |

  Scenario: stateCoverage reads only explored, actionsCapped and depthCapped
    Given each state above wrapped in a Proxy whose get/has/ownKeys traps throw for any other property
    When stateCoverage runs on it
    Then it returns the same class and the Proxy never throws

  # ---------- AC2: the depth cap is partial on a real crawl ----------
  Scenario: a maxDepth 1 fixture crawl never marks a depth-capped state complete
    Given a bounded crawl of fixture-app-v2 (start /v2/) with budget.maxDepth 1, into a TMPDIR run dir
    When the run directory is measured
    Then at least one state has depthCapped true
    And every state with depthCapped true has scores.json coverage 'partial', never 'complete'

  # ---------- AC3: graph coverage and counts ----------
  Scenario Outline: graphCoverage summarises a state list
    Given the states <states>
    When graphCoverage runs
    Then it returns '<coverage>'
    And coverageCounts returns the per-class counts, which sum to the number of states

    Examples:
      | states                              | coverage   |
      | complete, complete                  | complete   |
      | unexplored, unexplored              | unexplored |
      | complete, partial                   | partial    |
      | complete, unexplored                | partial    |
      | partial, unexplored                 | partial    |
      | (depth-capped) partial only         | partial    |

  # ---------- AC4: the partial-crawl fixture ----------
  Scenario: a partial crawl measured carries stateCoverage per state
    Given a bounded crawl of fixture-app-v2 with a small maxStates, stopped before its queue drained,
      into a TMPDIR run dir (maxStates alone never stops a crawl: the crawler skips new states but
      explores all it queued, so the test stops it with the injectable clock: a time-limit stop)
    When the run directory is measured
    Then scores.json lists every graph state, and each state's coverage equals stateCoverage of its
      graph state
    And at least one state is 'unexplored' and is listed as such
    And the fixture request log shows only GET requests and no risky target, and every risky edge is
      activated: false

  # ---------- AC5: completeness by feature ----------
  Scenario: features.json present
    Given a run directory whose graph has states a (complete), b (partial) and c (unexplored)
    And features.json for that graph (same graphHash) with feature F covering states [a, b, c]
    When measure runs
    Then scores.json app.completenessByFeature[F] is {complete: 1, partial: 1, unexplored: 1}

  Scenario: features.json absent
    Given the same run directory without features.json
    When measure runs
    Then scores.json app.completenessByFeature is {}

  Scenario: features.json that does not describe this graph is not used
    Given features.json whose graphHash is not the sha256 of graph.json (stale), or whose
      featuresVersion is another version, or which is a symlink
    When measure runs
    Then scores.json app.completenessByFeature is {}

  # ---------- AC6: set completeness ----------
  Scenario: featureCompleteness across a 3-member crawl set
    Given a hand-built crawl set of 3 members, each with graph.json and a matching features.json
    When `ariadne measure <crawl-set>` runs
    Then scores-set.json featureCompleteness[F][snapshotId] equals each member's
      scores.json app.completenessByFeature[F], for every member and feature
    And no other (feature, snapshot) pair is present
    And scores-set.json passes setScoresFileError

  # ---------- AC7: one definition ----------
  Scenario: one coverage definition repo-wide
    When src/ is searched for a function named stateCoverage or coverageOf
    Then exactly one declaration exists, in src/measure/coverage.ts
    And src/measure/features.ts and src/read/index.ts import stateCoverage/coverageCounts from it
    And test/features.test.ts passes unchanged

  # ---------- AC8: staleness ----------
  Scenario: an older scores.json is measure-version-changed
    Given a scores.json measured before this story (measureVersion 'measure@1')
    When loadScores reads it (and scoresStalenessAtPath checks it)
    Then stale is 'measure-version-changed' and requiresRemeasure is true

  # ---------- AC9: gates ----------
  Scenario: suites and safety
    When typecheck and the targeted test files run through the lane wrapper
    Then all exit 0, the host-rule guard test still passes, and the partial-crawl fixture shows risky
      controls unpressed and mutating requests never reaching the server
