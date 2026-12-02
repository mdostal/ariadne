# Story metric-tree-rollup (epic ui-complexity-scoring, step 3a).
# Written from the story's acceptance criteria before implementation. AC numbers follow their order
# in stories/metric-tree-rollup.yaml. Tests: test/tree.test.ts (new) and rows in test/read.test.ts.
#
# Research notes:
# - The staleness check (staleness() in src/measure/scores.ts) is already sqlite-free; nothing moves.
# - curves-store.ts parseIn() lets PathEscapeError escape for a symlinked curves file, so the read
#   library converts it to NotFoundError. A symlinked ARIADNE_HOME/curves directory is checked with
#   resolveIn(home, 'curves') before the store is used.
# - Only items.controls is registered today, so scoreSubject/scoreSnapshot take an optional
#   registry (default REGISTRY) and the tests pass their own (levels.discoveryDepth informational).
Feature: The read-time metric tree (C3) and loadScores (C11)
  src/measure/tree.ts turns raw LeafValues plus a selected curves version into scored subjects with
  the Decision D2 roll-up. It is pure: no fs, no clock. src/read/scores.ts loadScores reads
  scores.json by snapshot id, resolves the curves selection, applies the tree and attaches staleness.

  Background:
    Given every test runs under scripts/env.sh (via the lane wrapper)
    And a curves file is a CurvesFile whose anchors are keyed `${leafId}@${level}|${viewportClass}|${scope}`

  # ---------- AC1: unweighted mean, n/a weight 0 ----------
  Scenario: two calibrated ok leaves and one n/a leaf
    Given a state fold subject with family items holding leaves scoring 0.2 and 0.6 and one leaf with status 'n/a'
    When scoreSubject runs
    Then the items family score is 0.4
    And its label is 'basic-average' and its reason is null
    And the n/a leaf has calibration 'n/a' and score null and is not in excludedLeaves

  # ---------- AC2: a missing anchor excludes, never nulls ----------
  Scenario: an applicable ok leaf with no anchor is excluded from its family
    Given family items with ok leaves A (anchored, 0.2), B (anchored, 0.6) and C (no anchor)
    When scoreSubject runs
    Then C has calibration 'uncalibrated' and score null and is listed in excludedLeaves
    And the items score is 0.4, the mean of A and B, not null

  # ---------- AC3: failed, uncalibrated, no applicable leaves ----------
  Scenario Outline: a failed non-informational leaf nulls its family whether or not it is anchored
    Given family items with an anchored ok leaf and a <anchoring> leaf with status 'failed'
    When scoreSubject runs
    Then the items score is null with reason 'failed-leaf'

    Examples:
      | anchoring  |
      | anchored   |
      | unanchored |

  Scenario: failed beats every other reason
    Given family items whose only other leaves are n/a or unanchored, plus one failed leaf
    Then the reason is 'failed-leaf'

  Scenario: all applicable leaves unanchored
    Given family items whose ok leaves have no anchor (and possibly n/a leaves)
    Then the items score is null with reason 'uncalibrated' and every ok leaf is in excludedLeaves

  Scenario: only n/a leaves
    Given family items whose leaves are all 'n/a'
    Then the items score is null with reason 'no-applicable-leaves'

  # ---------- AC4: informational leaves ----------
  Scenario: an informational leaf is listed but never averaged
    Given a registry where levels.discoveryDepth is informational
    And family levels holds levels.discoveryDepth (ok, raw 4, anchored) and a calibrated leaf scoring 0.3
    When scoreSubject runs
    Then levels.discoveryDepth is listed with raw value 4
    And the levels score is 0.3
    And a failed informational leaf does not null its family
    And a family holding only informational leaves is null with reason 'no-applicable-leaves'

  # ---------- AC5: complexity, k of n ----------
  Scenario: complexity is the mean of the families that score
    Given families items = 0.3 and groupings = 0.5 score and levels is null (failed-leaf)
    When scoreSubject runs
    Then complexity is 0.4 with label 'basic-average'
    And included is ['items', 'groupings']
    And excluded is [{family: 'levels', reason: 'failed-leaf'}]
    And familiesCounted gives k = 2 of n = 3

  Scenario: no family scores
    Given every family is null
    Then complexity is null and included is empty

  # ---------- AC6: scope joining ----------
  Scenario: whole leaves join both the fold and the page subject
    Given a state with leaves at fold, page and whole scope
    When scoreSnapshot runs
    Then the fold subject holds the fold and whole leaves only
    And the page subject holds the page and whole leaves only
    And a whole leaf's anchor is looked up at `${id}@state|${viewportClass}|whole` in both subjects
    And flow subjects use level 'flow' and scope 'whole', and the app subject level 'app' and scope 'whole'

  # ---------- AC7: no curves ----------
  Scenario Outline: no curves means every family is null
    Given a fixture snapshot with scores.json and <setup>
    When loadScores(id, { curves: <selection> }) runs
    Then every leaf is 'uncalibrated' or 'n/a', every family and complexity is null
    And curves is null, the selection is reported
    And raw deep-equals JSON.parse of the scores.json bytes

    Examples:
      | setup                         | selection |
      | no current.json               | 'current' |
      | current.json with current null | 'current' |
      | no current.json               | 'none'    |
      | the test curves as current     | 'none'    |

  Scenario: the default selection is 'current'
    Given the test curves file is current
    When loadScores(id) runs with no options
    Then curves is 'scoring-curves@0-test' and selection is 'current'

  # ---------- AC8: curves switch without re-measure ----------
  Scenario: switching curves re-grades without touching scores.json
    Given a fixture scores.json and the test curves file in a temp ARIADNE_HOME
    When loadScores(id, {curves: 'none'}) and then loadScores(id, {curves: 'scoring-curves@0-test'}) run
    Then the items.controls fold leaf score goes from null to complexityScore(anchor, raw)
    And scores.json mtime and bytes are unchanged
    And items.inputs stays 'uncalibrated' and is listed in the items family's excludedLeaves

  # ---------- AC9: errors and staleness ----------
  Scenario: an unknown curves name
    When loadScores(id, {curves: 'scoring-curves@7'}) runs with no such file
    Then it throws NotFoundError whose message names 'scoring-curves@7'

  Scenario: the graph changed
    Given graph.json no longer hashes to scores.json graphHash
    Then loadScores returns stale 'graph-changed' (also on a cache hit: staleness is never cached)

  Scenario: leaves were added
    Given scores.json has a registryVersion older than the registry's
    Then loadScores returns stale 'leaves-added'

  Scenario: fresh scores
    Then loadScores returns stale null

  # ---------- cache ----------
  Scenario: cache hit and miss
    When loadScores runs twice on the same scores.json bytes and the same curves
    Then the second result reuses the scored states (same object)
    When the curves selection changes, or the scores.json bytes change
    Then the result is scored again
    And 'current' and the name of the current file share one cache entry but report their own selection
    And the cache holds at most 32 entries, evicting the least recently used

  # ---------- AC10: no sqlite, commands ----------
  Scenario: the import graph
    When the no-sqlite walk runs from src/read/index.ts and src/read/scores.ts
    Then node:sqlite and src/store.ts are never reached, and tree.ts imports no fs and no clock
    And npm test, npm run typecheck and node --import tsx --test test/tree.test.ts exit 0 via scripts/env.sh

  # ---------- AC11: SEC MOD-4 ----------
  Scenario Outline: hostile ids and names are not-found (READ_INPUT_CASES rows)
    When <fn> is called with <input>
    Then it throws NotFoundError and nothing outside the runs root, ARIADNE_HOME/curves or the repo curves/ is read

    Examples:
      | fn         | input                                                          |
      | loadScores | '../outside'                                                   |
      | loadScores | an absolute path to a snapshot with a valid scores.json         |
      | loadScores | a symlinked snapshot directory                                 |
      | loadScores | a snapshot whose scores.json is a symlink out of the runs root |
      | loadScores | 'snap-a' with curves '../x'                                    |
      | loadScores | 'snap-a' with a curves file that is a symlink out of ARIADNE_HOME/curves |
      | loadCurves | '../x'                                                         |
      | loadCurves | an absolute path to a valid curves file                        |
      | loadCurves | a curves file that is a symlink out of ARIADNE_HOME/curves     |

  Scenario: a symlinked curves directory
    Given ARIADNE_HOME/curves is a symlink to a directory outside ARIADNE_HOME holding valid curves
    Then listCurves, loadCurves(name) and loadScores(id, {curves: name}) throw NotFoundError
    And a curves file in the repo curves/ that is a symlink out of it is not listed and not loaded

  # ---------- fix-loop 1: the repo curves source is a runtime root ----------
  Scenario: the UI production build never resolves the repo curves/ at build time
    Given code reachable from src/read/index.ts
    Then none of it uses import.meta.url
    And npm --prefix ui run build passes, check-trace included

  Scenario Outline: ARIADNE_CURVES_REPO is read at run time and fails closed
    Given ARIADNE_CURVES_REPO is <value>
    When createReadApi() (no arguments) lists curves
    Then the repo source is <source>

    Examples:
      | value                          | source                    |
      | an absolute path to a directory | that directory            |
      | unset or empty                 | absent                    |
      | a relative path                | absent                    |
      | a missing path or a file       | absent                    |

  Scenario: ariadne ui hands the server ARIADNE_CURVES_REPO
    Then the server gets <repo>/curves, or the absolute path already set

  Scenario: listCurves and loadScores in the running standalone server (e2e, scores-curves.spec.ts)
    Given a measured snapshot and the main server with ARIADNE_CURVES_REPO = test/fixtures/curves
    Then '/' lists scoring-curves@0-test and the snapshot's Scores cell is "uncalibrated"
    When the test curves are made current
    Then the Scores cell names scoring-curves@0-test (graded with a repo-only version)
    Given a second standalone server without ARIADNE_CURVES_REPO
    Then '/' answers 200, lists "none (uncalibrated)" and shows "unavailable" for a current version it cannot find

  Scenario: curves errors are UI-safe
    Then CurvesFileError and DuplicateCurvesError carry a stable code, a message with no directory, and the full paths apart
