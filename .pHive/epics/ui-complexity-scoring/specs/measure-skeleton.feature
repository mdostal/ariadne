# Story measure-skeleton (epic ui-complexity-scoring, step 1a).
# Written from the story's acceptance criteria before implementation. AC numbers follow their order
# in stories/measure-skeleton.yaml. Tests: test/measure.test.ts (new); test/read.test.ts keeps its
# import-graph walk and now also reaches src/read/scores.ts.
Feature: Measure skeleton
  `ariadne measure <run-dir>` reads a v2 snapshot, measures the one registered leaf
  (items.controls) at fold and page scope for every state, writes raw values to scores.json and its
  scores.sqlite mirror, and prints states ranked by the leaf, read back through src/read.

  Background:
    Given a fixture crawl (test/fixtures/server.ts, desktop 1280x800) into a fresh outDir under os.tmpdir()
    And "the run dir" is the crawl's run directory holding graph.json
    And every CLI call is `node --import tsx src/cli.ts measure ...` under the test's environment (scripts/env.sh)

  # ---------- AC1: scores.json shape, raw only ----------
  Scenario: measure writes a raw member scores.json
    When `ariadne measure <run-dir>` runs
    Then it exits 0 and <run-dir>/scores.json exists
    And scoresVersion is 1, registryVersion is 1, measureVersion is MEASURE_VERSION
    And snapshotId, crawlSet and viewportClass equal the snapshot's id, crawlSet and viewport.class
    And graphHash is the sha256 hex of the graph.json bytes
    And measureConfig is { measureConfigVersion: 1, target, sourcePath: null, flows: [], presets: {}, presetFor: all 'none', levelsK: 3 }
    And measureConfigHash is sha256(canonicalJson(measureConfig without sourcePath))
    And measuredAt is an ISO 8601 timestamp
    And states has exactly one entry per graph state, keyed by state id, with route, title, coverage and leaves['items.controls'].fold and .page
    And flows is {} and app is { leaves: {}, completenessByFeature: {} }
    And no object anywhere in the file has a key named "curves", "score" or "scores"

  Scenario: state coverage follows the one coverage rule
    Given states that are unexplored, explored with actionsCapped > 0, explored and depthCapped, and explored with neither
    When measureGraph runs
    Then their coverage is unexplored, partial, partial and complete
    And an unexplored state with caps is still unexplored

  # ---------- AC2: items.controls hand counts and the fold rule ----------
  Scenario: items.controls equals a hand count on every fixture state
    Given each state of the fixture crawl
    Then leaves['items.controls'].page.value = the number of its controls with visibility !== 'hidden'
    And leaves['items.controls'].fold.value = the number of those with box.y < 800 and box.x < 1280
    And both values have status 'ok', coverage null and error null
    And on the start state (route '/', depth 0) page is one more than fold: "Footer about" is below the fold

  Scenario: the fold rule reads geometry, never visibility 'folded'
    Given a synthetic state whose controls are
      | visibility | box.x | box.y | in fold |
      | visible    | 0     | 0     | yes     |
      | folded     | 10    | 10    | yes     |
      | visible    | 10    | 800   | no      |
      | visible    | 1280  | 10    | no      |
      | hidden     | 0     | 0     | no      |
    When items.controls is measured with viewport 1280x800
    Then page is 4 and fold is 2

  # ---------- AC3: ranking via src/read ----------
  Scenario: the CLI prints states ranked by items.controls page value
    When `ariadne measure <run-dir> --json --top 1000` runs
    Then stdout is one CliEnvelope { ok: true, data: { snapshotId, ranking } }
    And ranking is every state ordered by page value descending, then route ascending, then state id ascending
    And it equals a list hand-ranked from graph.json
    And the plain (non --json) output lists the same states in the same order
    And the ranking is built from readScoresFile() (src/read/scores.ts), not from the in-memory result

  # ---------- AC4: failed-leaf isolation ----------
  Scenario: a throwing leaf fails alone
    Given an injected state leaf "items.boom" (scopes fold, page) whose measure throws "boom"
    When measureGraph runs with [items.controls, items.boom]
    Then every state's items.boom fold and page are { value: null, status: 'failed', coverage: null, error: 'boom' }
    And every state's items.controls is still status 'ok'
    And writing the result still produces scores.json

  # ---------- AC5: staleness and --show ----------
  Scenario: rewriting graph.json makes scores graph-changed and --show refuses
    Given a run dir measured once
    When graph.json is rewritten (the same graph, as `crawl --resume` would, with any byte changed)
    Then scoresStaleness(run dir) is 'graph-changed'
    And `ariadne measure <run-dir> --show --json` exits non-zero with envelope { ok: false, error: { code: 'stale-graph' } } and no data
    And `ariadne measure <run-dir> --show` prints no ranking

  Scenario: an older registryVersion is leaves-added and --show still prints with a warning
    Given a run dir whose scores.json registryVersion is 0 (older than the registry's 1)
    Then scoresStaleness(run dir) is 'leaves-added'
    And `ariadne measure <run-dir> --show` exits 0, prints the ranking, and warns about leaves-added on stderr

  Scenario: precedence of stale reasons
    Given scores whose graphHash, measureConfigHash, measureVersion and registryVersion each may differ
    Then staleness() returns the first that differs in the order graph-changed > measure-config-changed > measure-version-changed > leaves-added
    And null when none differ

  Scenario: re-measuring fixes staleness
    Given a graph-changed run dir
    When `ariadne measure <run-dir>` runs again
    Then scoresStaleness(run dir) is null

  # ---------- AC6: scores.sqlite mirror ----------
  Scenario: scores.sqlite mirrors scores.json
    Given a measured run dir
    When scores.sqlite is opened
    Then table leaf_values has columns snapshot_id, level, subject_id, leaf_id, scope, value, status, coverage, error
    And it has one row per (state, leaf, scope), level 'state', subject_id = state id, matching scores.json
    And table flows exists and is empty
    And the writer builds it under a temp name in the run dir and renames it (no temp file is left)

  # ---------- AC7: lock independence, not-found ----------
  Scenario: measure runs while a crawl holds the lock
    Given this process holds the crawl lock at a temp ARIADNE_LOCK (acquireLock)
    When `ariadne measure <run-dir>` runs with that ARIADNE_LOCK
    Then it exits 0 and writes scores.json
    And src/cli.ts's measure path and src/measure never call acquireLock

  Scenario: a run dir without graph.json is not found
    Given an empty directory
    When `ariadne measure <dir> --json` runs
    Then it exits non-zero with envelope error code 'not-found'
    And `ariadne measure <dir> --show --json` does the same

  # ---------- AC8: suite, typecheck, import graph ----------
  Scenario: the read lib still has no path to node:sqlite
    Given the import walk from src/read/index.ts
    Then it reaches src/read/scores.ts, src/measure/scores.ts and src/measure/leaves/registry.ts
    And it never reaches src/measure/index.ts, src/store.ts or node:sqlite
    And src/read/scores.ts imports from src/measure only scores.ts and leaves/registry.ts
    And StaleReason and CoverageCounts have exactly one declaration each (src/measure/scores.ts)
