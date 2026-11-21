# Story curves-lognormal (epic ui-complexity-scoring, step 3a).
# Written from the story's acceptance criteria before implementation. AC numbers follow their order
# in stories/curves-lognormal.yaml. Tests: test/curves.test.ts (new).
# Lighthouse source of truth: v13.6.0 shared/statistics.js and shared/test/statistics-test.js,
# downloaded to /pantheon/scratch/ariadne/curves-lognormal/.
Feature: Scoring curves and the C3 curves store
  src/measure/curves.ts ports Lighthouse getLogNormalScore (Apache-2.0) and inverts it so that a
  higher score means more complex, plus a clamped linear map. src/measure/curves-store.ts holds
  immutable CurvesFile versions and current.json in ARIADNE_HOME/curves/, with the repo's curves/
  as a read-only second source.

  Background:
    Given every test runs under scripts/env.sh (via the lane wrapper)
    And ARIADNE_HOME points at a fresh directory under TMPDIR for each store scenario

  # ---------- AC1: Lighthouse parity ----------
  Scenario Outline: the port matches Lighthouse's 'creates a log normal distribution' examples
    Given params {median: 7300, p10: 3785}
    When getLogNormalScore(params, <value>) runs
    Then the result <assertion> <expected>

    Examples:
      | value   | assertion                | expected |
      | 7300    | equals                   | 0.5      |
      | 3785    | equals                   | 0.9      |
      | 0       | equals                   | 1        |
      | 1000    | is close (2 digits) to   | 1.00     |
      | 2500    | is close (2 digits) to   | 0.98     |
      | 5000    | is close (2 digits) to   | 0.77     |
      | 7500    | is close (2 digits) to   | 0.48     |
      | 10000   | is close (2 digits) to   | 0.27     |
      | 30000   | is close (2 digits) to   | 0.00     |
      | 1000000 | equals                   | 0        |

  Scenario: non-positive values score 1 (Lighthouse 'returns 1 for all non-positive values')
    Given params {median: 1000, p10: 500}
    Then getLogNormalScore at -100000, -1 and 0 each equals 1

  Scenario: invalid parameters throw Lighthouse's messages
    Then {median: 0, p10: 500} and {median: -100} throw 'median must be greater than zero'
    And {median: 500, p10: 0} and {median: 500, p10: -100} throw 'p10 must be greater than zero'
    And {median: 500, p10: 500} and {median: 500, p10: 1000} throw 'p10 must be less than the median'

  Scenario: scores sit on the right side of the thresholds for Lighthouse's nine control points
    Given each control point from Lighthouse's 'score is in correct pass/average/fail range' block
    Then the score at 0 is 1 and at 0+1ulp is <= 1
    And at p10-1ulp it is >= 0.9, at p10 it equals 0.9, at p10+1ulp it is < 0.9
    And at median-1ulp it is >= 0.5, at median it equals 0.5, at median+1ulp it is < 0.5
    And at 1e9, MAX_SAFE_INTEGER and MAX_VALUE it is >= 0

  Scenario: the ported block is Lighthouse's code
    Then src/measure/curves.ts keeps the Apache-2.0 licence header and the attribution to Lighthouse v13.6.0
    And it carries a 'Modified: inverted for Ariadne' notice

  # ---------- AC2: inverted log-normal ----------
  Scenario: complexityScore inverts the log-normal curve
    Given an anchor {curve: 'log-normal', simple: s, typical: t} with 0 < s < t (several pairs)
    When complexityScore(anchor, value) runs
    Then value = s gives 0.1 (within 1e-9) and value = t gives 0.5 (within 1e-9)
    And value 0 and any negative value give 0
    And the score is non-decreasing over 200 sampled values from 0 to 20*t
    And every score lies in [0, 1]

  # ---------- AC3: linear-clamped ----------
  Scenario: an ascending linear-clamped anchor with bounds [0, 1]
    Given an anchor {curve: 'linear-clamped', simple: 0.2, typical: 0.6} and a LeafDef with bounds [0, 1]
    Then simple maps to 0.1 and typical maps to 0.5
    And a value above 1 scores the same as 1 and a value below 0 scores the same as 0
    And every result lies in [0, 1] (a value far beyond typical clamps to 1, far below simple to 0)

  Scenario: a descending linear-clamped anchor maps in reverse
    Given an anchor {curve: 'linear-clamped', simple: 0.9, typical: 0.5} and bounds [0, 1]
    Then 0.9 maps to 0.1, 0.5 maps to 0.5, 0.1 maps to 0.9 and 0 maps to 1
    And the score is non-increasing in value

  Scenario: no bounds means no input clamp, only the output clamp
    Given an anchor {curve: 'linear-clamped', simple: 2, typical: 6} and no LeafDef
    Then 4 maps to 0.3, 10 maps to 0.9 and 100 maps to 1

  # ---------- AC4: validation on load ----------
  Scenario Outline: loadCurves refuses a bad curves file and names what is wrong
    Given a curves file in ARIADNE_HOME/curves/ that is valid except <fault>
    When loadCurves(<name>) runs
    Then it throws an error whose message names the file and <named>

    Examples:
      | fault                                         | named              |
      | a log-normal anchor with simple 0             | the AnchorKey      |
      | a log-normal anchor with simple < 0           | the AnchorKey      |
      | a log-normal anchor with simple == typical    | the AnchorKey      |
      | a log-normal anchor with simple > typical     | the AnchorKey      |
      | a linear-clamped anchor with simple == typical| the AnchorKey      |
      | a contentHash that is not the canonical hash  | both hashes        |
      | a file name that is not `${name}.json`        | the expected name  |

  Scenario: contentHashOf is the canonical hash
    Then contentHashOf(file) is sha256 hex of canonicalJson(file without contentHash)
    And it does not depend on key order or on the contentHash field

  Scenario: a malformed name is refused before any path is built
    Then loadCurves('../x'), loadCurves('scoring-curves@1/../../x') and resolve('nope') throw

  # ---------- AC5: store resolution and the current pointer ----------
  Scenario: an empty store
    Given ARIADNE_HOME has no curves directory
    Then resolve('current') is null, resolve('none') is null and listCurves() is []
    And readCurrent() is {current: null, history: []}
    And nothing was created under ARIADNE_HOME

  Scenario: the test fixture made current
    Given the test fixture copied into ARIADNE_HOME/curves/
    When setCurrent('scoring-curves@0-test', 'test') runs
    Then resolve('current') deep-equals the fixture
    And resolve('scoring-curves@0-test') deep-equals it too, and resolve('none') is still null
    And listCurves() is [{name: 'scoring-curves@0-test', current: true}]
    And current.json has current 'scoring-curves@0-test' and exactly one history entry with acceptedBy 'test'
    And current.json is mode 0600 and ARIADNE_HOME/curves is mode 0700

  Scenario: setCurrent refuses an unknown name
    Then setCurrent('scoring-curves@9', 'test') throws and current.json is not written

  # ---------- AC6: duplicate names across the two sources ----------
  Scenario: the same name with different content is refused
    Given scoring-curves@0-test in ARIADNE_HOME/curves/ and a different valid file of the same name in the repo curves/ dir
    Then listCurves() throws a duplicate-name error naming the curves name
    And loadCurves('scoring-curves@0-test') throws the same error

  Scenario: the same name with identical content is listed once
    Given the same file in both sources
    Then listCurves() lists the name once and loadCurves returns the file

  Scenario: a file only in the repo curves/ dir is readable
    Given a valid file only in the repo curves/ dir
    Then listCurves() lists it and loadCurves returns it

  # ---------- AC7: the test fixture ----------
  Scenario: the fixture is a valid test-only curves file
    When loadCurves reads test/fixtures/curves/scoring-curves@0-test.json
    Then it validates, createdBy is 'test', version 0, treeVersion 'basic-average@1'
    And its anchor keys are exactly the 21 keys from design_decisions (7 per class x desktop, tablet, mobile)
    And no key starts with 'items.inputs@'

  # ---------- AC8: no node:sqlite in the import graph ----------
  Scenario: the curves modules never reach node:sqlite
    When the import graph of src/measure/curves.ts and src/measure/curves-store.ts is walked (static, dynamic and type imports)
    Then no reachable module imports node:sqlite and src/store.ts is not reached

  # ---------- AC9 / AC10: host rule, typecheck, test run ----------
  Scenario: the suite keeps the host rule
    When scripts/env.sh npm test runs
    Then the host-rule guard test passes and the posttest sandbox check passes
    And every curves test writes only under TMPDIR

  Scenario: typecheck and the focused test run pass
    Then scripts/env.sh npm run typecheck exits 0
    And scripts/env.sh node --import tsx --test test/curves.test.ts exits 0
