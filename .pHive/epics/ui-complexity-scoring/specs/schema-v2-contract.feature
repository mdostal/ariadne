# Story schema-v2-contract (epic ui-complexity-scoring, step 1a).
# Written from the story's acceptance criteria before implementation. AC numbers follow their order
# in stories/schema-v2-contract.yaml. Tests: test/schema-v2.test.ts (new), test/store.test.ts,
# test/crawler.test.ts, test/safety.test.ts and test/signature.test.ts (the last two unchanged).
Feature: Schema v2 contract
  One schema bump carries every field both epics need (contract C1 plus State.depthCapped). Fields are
  present and null until the story that fills them; src/model.ts, SQL_SCHEMA and docs/graph-schema.md
  agree; readers reject every other version; the crawler writes valid v2 snapshots and still never
  presses a risky control.

  # ---------- AC1: C1 type parity ----------
  Scenario: src/model.ts carries every pinned C1 type and field
    Given src/model.ts
    When it is compared with contract C1 (structured-outline.md, section C1)
    Then SCHEMA_VERSION is 2
    And RiskKind includes 'robots' and 'excluded'
    And ViewportClass, CrawlMode, Screenshot, Landmark, StepMarkers, StyleSample, ContrastSample, AuditViolation, AuditEngineResult (with rawPath and error), StateAudits and RobotsMeta exist with the pinned field names and types
    And RawControl and Control have required, groupId, landmark and navLandmark, each nullable
    And RawPage has landmarks, stepMarkers, styles and contrastSamples, each nullable
    And State has screenshot, landmarks, stepMarkers, styles, contrastSamples and audits, each nullable
    And State has depthCapped: boolean, not nullable (planner decision B)
    And SnapshotMeta has viewport.class, crawlSet, mode, theme, configHash, measureConfigHash, exemplar and robots
    And CrawlStats has screenshotSec, auditSec, styleSec and checkpointSec

  Scenario: A sample graph that uses every C1 field compiles
    Given test/schema-v2.test.ts builds a fully populated v2 Graph and an all-null v2 Graph typed as Graph, with no casts
    When "scripts/env.sh npm run typecheck" runs
    Then it exits 0

  # ---------- AC2: JSON round-trip ----------
  Scenario Outline: A v2 graph round-trips through graph.json
    Given a v2 sample graph in which <population>
    When it is written with writeGraphJson and read with readGraphJson
    Then the result deepEquals the input

    Examples:
      | population                                                                 |
      | every new field has a non-null value and one state has depthCapped true    |
      | every nullable new field is null and every state has depthCapped false     |

  # ---------- AC3: SQLite round-trip ----------
  Scenario: The v2 columns exist
    Given a graph written with writeGraphSqlite
    When the test reads PRAGMA table_info for snapshots, states and controls
    Then states has screenshot_json, landmarks_json, step_markers_json, styles_json, contrast_samples_json and audits_json
    And states has depth_capped, declared INTEGER NOT NULL
    And controls has required, group_id, landmark and nav_landmark
    And snapshots has viewport_class, crawl_set, theme, mode, config_hash, measure_config_hash, exemplar and robots_json

  Scenario: A fully populated v2 graph round-trips through graph.sqlite
    Given the populated sample written with writeGraphSqlite
    When the test selects every new column by name and parses the *_json columns
    Then each state's screenshot, landmarks, stepMarkers, styles, contrastSamples and audits equal the input
    And depth_capped is 1 for the state with depthCapped true and 0 for the state with depthCapped false
    And each control's required (1 for true, 0 for false), group_id, landmark and nav_landmark equal the input
    And the snapshot's viewport_class, crawl_set, theme, mode, config_hash, measure_config_hash, exemplar and parsed robots_json equal the input
    And the parsed stats_json carries screenshotSec, auditSec, styleSec and checkpointSec as written
    And an edge with risk 'robots' and an edge with risk 'excluded' are stored with activated 0 and to_state NULL

  Scenario: An all-null v2 graph stores NULL
    Given the all-null sample written with writeGraphSqlite
    When the test selects every new column by name
    Then every nullable new column is NULL on every row
    And depth_capped is 0 on every state
    And viewport_class, theme, mode and config_hash hold their non-null inputs

  # ---------- AC4: other versions rejected ----------
  Scenario Outline: readGraphJson rejects a graph.json of another schema version
    Given a graph.json whose snapshot.schemaVersion is <version>
    When readGraphJson reads it
    Then it throws an error that matches /schemaVersion/ and names "expected 2"

    Examples:
      | version |
      | 1       |
      | 999     |

  # ---------- AC5: the crawler writes v2 defaults ----------
  Scenario: A fixture crawl produces a valid v2 snapshot
    Given the fixture app (test/fixtures/server.ts) and the default desktop viewport
    When crawl() finishes
    Then graph.snapshot.schemaVersion is 2
    And mode is 'bounded', theme is 'default', crawlSet is null, measureConfigHash is null, exemplar is null and robots is null
    And viewport.class is 'desktop'
    And configHash is a 64-character lower-case hex string
    And every State has screenshot, landmarks, stepMarkers, styles, contrastSamples and audits === null and a boolean depthCapped
    And every Control has required, groupId, landmark and navLandmark === null
    And stats has screenshotSec 0, auditSec null, styleSec null and checkpointSec 0
    And the graph.json written to the run directory reads back equal to the returned graph

  Scenario: The phone viewport is classed mobile
    Given the fixture app and the default phone viewport
    When crawl() finishes
    Then viewport.class is 'mobile'

  Scenario Outline: The interim viewport class rule goes by name
    Given a viewport named <name>
    Then its class is <class>

    Examples:
      | name    | class   |
      | desktop | desktop |
      | tablet  | tablet  |
      | phone   | mobile  |
      | mobile  | mobile  |
      | kiosk   | custom  |

  Scenario: configHash identifies the crawl config, not the run
    Given two crawls of the same config into different outDir directories
    Then both snapshots carry the same configHash
    And a crawl whose budget.maxStates differs carries a different configHash

  Scenario: configHash ignores outDir, role.storageState and key order only
    Given a resolved CrawlConfig
    Then configHash(cfg) equals sha256(canonicalJson(cfg without outDir and role.storageState)) in hex
    And changing outDir or role.storageState does not change it
    And building the same config with its keys in another order does not change it
    And changing any other value (budget.maxStates, a safety pattern, the order of an array) changes it
    And canonicalJson sorts object keys recursively and keeps arrays in order

  # ---------- AC6: State.depthCapped ----------
  Scenario: Bounded mode's depth cap marks the states it stopped
    Given a bounded fixture crawl with budget.maxDepth 1
    When it finishes
    Then at least one state has depth >= 1
    And every reachable state with depth >= maxDepth has depthCapped true, explored true and actionsCapped 0
    And every other state has depthCapped false
    And graph.sqlite states.depth_capped holds 1 for the depth-capped states and 0 for the others

  Scenario: A new state starts with depthCapped false
    Given a crawl stopped before its queued states are explored
    Then each state addState() created that explore() has not reached has depthCapped false and explored false

  Scenario: A crawl that never hits the depth cap sets no flag
    Given the full fixture crawl with maxDepth 4
    Then no state deeper than the cap exists and every state shallower than maxDepth has depthCapped false

  # ---------- AC7: crawl safety unchanged ----------
  Scenario: Risky controls stay unpressed and mutating requests stay aborted
    Given the fixture crawls above, with the request log cleared before each
    When each request log is checked
    Then /deleted, /signup-done and /checkout were never requested
    And every request that reached the fixture was GET
    And the risky controls (Delete everything, Partner site, Get started, Checkout) are blocked edges with activated false and to null
    And stats.blockedRequests is at least 1 (the POST behind "Refresh data" was aborted)

  # ---------- AC8: R1 probe ----------
  Scenario: axe-core and the IBM engine both fit AuditEngineResult
    Given axe-core and accessibility-checker-engine injected once into a fixture page in /pantheon/scratch/ariadne/schema-v2-probe/
    When each raw output is mapped
    Then each fits { engine, version, sec, violations[{ rule, impact, count, boxes }], rawPath, error }
    And nothing the Accessibility family needs (violation counts by rule and impact, element boxes) is lost
    And docs/graph-schema.md contains the mapping table for both engines
    But if a result does not fit, the story stops and escalates to the founder instead of changing C1

  # ---------- AC9: docs ----------
  Scenario: docs/graph-schema.md documents schema v2
    Given docs/graph-schema.md
    When it is read
    Then its title says schemaVersion 2
    And every C1 field has a row with its meaning and the story that fills it
    And State.depthCapped has a row (true when bounded mode's maxDepth stopped expansion of the state; never set in full or flows mode; filled by this story)
    And the one coverage rule is stated: unexplored = !explored; partial = explored && (actionsCapped > 0 || depthCapped); complete = explored && actionsCapped == 0 && !depthCapped
    And the pinned fold rule is documented, with Control.visibility 'folded' as the collector's legacy flag that no leaf reads
    And 'robots' and 'excluded' are documented as blocked-edge RiskKinds that are never fetched or traversed
    And the Edge.action row says a typed secret is stored as value null [SEC E2 typed values]
    And the Screenshot section says there is no masked or truncated field and why [SEC E2 screenshots]
    And the SQLite section lists every v2 column

  Scenario: The docs name every model field (schema sync)
    Given the field names of every interface in src/model.ts and the column names in SQL_SCHEMA
    Then each one appears in docs/graph-schema.md

  Scenario: Existing safety and signature tests pass unchanged
    Given test/safety.test.ts and test/signature.test.ts are not modified
    When "scripts/env.sh npm test" runs
    Then both files pass
