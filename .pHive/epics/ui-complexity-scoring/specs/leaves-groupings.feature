# Story leaves-groupings (epic ui-complexity-scoring, step 3a).
# Written from the story's acceptance criteria before implementation. AC numbers follow their order
# in stories/leaves-groupings.yaml. Tests: test/leaves-groupings.test.ts (new). The registry is pinned
# entry by entry there (registryVersion 3); test/leaves-items.test.ts and test/measure.test.ts keep
# pinning their own entries and move to registryVersion 3.
Feature: Groupings leaves
  Measure fills the Groupings family: five state leaves with raw values at fold and page scope
  (page only for headingsPerSection), computed from the structure facts (State.landmarks,
  Control.groupId) and a deterministic geometric clustering of control boxes. No scoring.

  Background:
    Given in-scope controls: page = controls with visibility !== 'hidden'; fold = page set filtered by inFold()
    And a landmark is in the fold when its box passes the same box test (box.y < viewport.height && box.x < viewport.width)
    And CLUSTER_GAP_PX = 24, an algorithm constant (not target config)
    And gap(a, b) = max(dx, dy), dx = max(0, b.x - (a.x + a.width), a.x - (b.x + b.width)), dy likewise
    And two in-scope boxes link when gap <= CLUSTER_GAP_PX; clusters are the connected components (union-find)
    And the fixture crawl (desktop 1280x800) starts at the v2 hub and excludes /pricing, /about,
      /private/, /v2/robots-links, /v2/search, /v2/legacy, /v2/admin, /v2/help and /v2/campaigns/<n>,
      into a fresh outDir under TMPDIR, then measureRun writes scores.json

  # ---------- AC1: the hand-written table, fold and page ----------
  Scenario Outline: every Groupings leaf equals the hand count on a fixture page
    Given the state <state> of the fixture crawl
    When scores.json is read
    Then groupings.landmarks, clusters, listTableGroups and maxGroupSize equal the table row at fold and at page
    And groupings.headingsPerSection equals the row at page and has no fold key
    And every value has status 'ok', coverage null and error null

    Examples:
      | state                                                    |
      | home: '/' with the menu closed, no dialog                |
      | tall page: /tall (a cluster below the fold)              |
      | hub: /v2 (7 landmarks)                                   |
      | landmarks/lists/tables page: /v2/campaigns, no dialog    |
      | Create dialog: /v2/campaigns with "Create campaign" open |
      | wizard step 1                                            |
      | wizard step 2                                            |
      | wizard step 3                                            |
      | required-field form: /v2/settings                        |
      | audience: /v2/audience                                   |
      | grid page: /v2/audience/segments (grid:0)                |
      | dead end: /v2/dead-end (landmarks [])                    |

  Scenario: scores.sqlite mirrors the Groupings values
    Then every state has the five Groupings leaves after the Items leaves, all 'ok'
    And scores.sqlite holds one row per (state, leaf, scope) equal to scores.json

  # ---------- AC2: clustering ----------
  Scenario: two near boxes cluster, a far one does not
    Given boxes A(0,0,10,10), B(30,0,10,10), C(100,0,10,10)
    When clusterBoxes runs
    Then A and B are one cluster (gap 20) and C is another
    And groupings.clusters = 2 and groupings.maxGroupSize = 2 on a state with those controls
  Scenario: order independence
    Given the same controls in reversed and in shuffled order
    Then clusterBoxes returns the identical clusters and both leaves give identical values
  Scenario: the gap edge and the max rule
    Then gap exactly 24 links and gap 25 does not
    And dx 30 with dy 0 does not link (max, not min), nor does a diagonal dx 20 dy 30
    And overlapping boxes have gap 0
    And the link is transitive (single linkage): a chain of boxes 20 px apart is one cluster
  Scenario: no controls
    Then groupings.clusters = 0 and groupings.maxGroupSize = 0
  Scenario: fold clusters use only fold controls
    Given one cluster above the fold and one control below it, and a hidden control between two boxes
    Then fold clusters = 1, page clusters = 2, and the hidden control never bridges two clusters

  # ---------- AC3: landmarks fold ----------
  Scenario: a landmark below the fold
    Given a state with 3 landmarks, one with box.y >= viewport.height
    When groupings.landmarks is computed
    Then fold = 2 and page = 3
    And a landmark with box.x >= viewport.width is not in the fold either

  # ---------- AC4: list/table groups ----------
  Scenario: distinct non-null groupIds
    Given in-scope controls with groupId ['list:0','list:0','table:1', null]
    Then groupings.listTableGroups = 2
    And a hidden control's groupId never counts, and a below-the-fold control's counts at page only

  # ---------- AC5: headings per section ----------
  Scenario: headings over landmarks
    Given 4 headings and 2 landmarks
    Then groupings.headingsPerSection page = 2.0
    And with 0 landmarks the divisor is 1 (4 headings -> 4)
    And the leaf has no fold key

  # ---------- AC6: missing structure facts ----------
  Scenario: a state from before the structure facts
    Given a state with State.landmarks === null (and every groupId null)
    When measure runs
    Then groupings.landmarks, groupings.headingsPerSection and groupings.listTableGroups are 'failed'
      with error 'missing structure facts: re-crawl' at every scope
    And groupings.clusters and groupings.maxGroupSize still have values
    And `ariadne measure` exits 0
  Scenario: no lists is not missing facts
    Given a state with landmarks [] and every groupId null
    Then groupings.listTableGroups = 0 'ok' and groupings.landmarks = 0 'ok'

  # ---------- AC7: crawl safety of the test crawl ----------
  Scenario: the hand-count crawl pressed nothing risky
    Then the wizard Publish edge has activated false and no Publish edge was activated
    And no non-GET/HEAD/OPTIONS request reached the fixture, and no mutating endpoint was requested
    And /v2/audience's "Refresh list" POST was aborted (blockedRequests >= 1)

  # ---------- AC8: leaves-added ----------
  Scenario: an older scores.json
    Given scores.json written at registryVersion 2 (Items leaves only)
    When loadScores reads it
    Then stale is 'leaves-added' and the Groupings family is absent, not failed
    And re-measured, the Groupings family is present with groupings.landmarks calibrated (the test curves anchor it)

  # ---------- AC9: suite, typecheck, host rule ----------
  Scenario: suite
    Then `npm test`, `npm run typecheck` and `node --import tsx --test test/leaves-groupings.test.ts` exit 0 via the lane wrapper
    And every directory the test made is under TMPDIR, under /pantheon
