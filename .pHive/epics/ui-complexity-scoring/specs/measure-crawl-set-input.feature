# Story measure-crawl-set-input (epic ui-complexity-scoring, step 1c).
# Written from the story's acceptance criteria before implementation. AC numbers follow their order
# in stories/measure-crawl-set-input.yaml. Tests: test/measure-set.test.ts (new).
Feature: Measure a crawl set
  `ariadne measure <crawl-set>` measures every crawled member of a crawl set with the member measure
  (scores.json + scores.sqlite) and writes runs/sets/<setId>/scores-set.json (C2 SetScoresFile):
  member hashes, the cross-viewport same-route index and featureCompleteness ({} for now).

  Background:
    Given a fresh runs root under os.tmpdir()
    And a "hand-built 3-member set": three run dirs <runsRoot>/<snapshotId>/graph.json written with
      writeGraphJson (viewports desktop, tablet, mobile; the snapshot's crawlSet is the set id), and
      <runsRoot>/sets/<setId>/set.json listing them in order with status 'complete'
    And every CLI call is `node --import tsx src/cli.ts measure ...` with ARIADNE_LOCK in a temp dir

  # ---------- AC1: set by path, hashes ----------
  Scenario: measure a set by its directory
    When `ariadne measure <runsRoot>/sets/<setId>` runs
    Then it exits 0
    And each member run dir has a scores.json (and scores.sqlite)
    And <runsRoot>/sets/<setId>/scores-set.json exists, mode 0600
    And it has exactly the keys scoresVersion, setId, measuredAt, members, sameRoute, featureCompleteness
    And scoresVersion is 1, setId is the set id and measuredAt is an ISO 8601 time
    And members lists the three members in manifest order with snapshotId, viewportName, viewportClass,
      scoresHash and graphHash only
    And each scoresHash is the sha256 hex of that member's scores.json bytes
    And each graphHash is the sha256 hex of that member's graph.json bytes
    And featureCompleteness is {}
    And no object in scores-set.json has a key named "curves", "score" or "scores"

  # ---------- AC2: set by bare id ----------
  Scenario: measure a set by its bare id
    Given ARIADNE_RUNS is the runs root
    When `ariadne measure <setId>` runs from a cwd that is not the runs root
    Then it exits 0 and resolves the set under the runs root from src/paths.ts
    And scores-set.json equals the by-path output apart from measuredAt and the scoresHash values,
      which change only because each member scores.json carries the new measuredAt
    And each member scores.json equals the by-path one apart from measuredAt

  Scenario: by path and by id with the same clock give byte-identical files
    When measureSet(<set dir>, { now }) and measureSet(<setId>, { now, runsRoot }) run
    Then the two scores-set.json files are byte-identical

  # ---------- AC3: same-route key ----------
  Scenario: states that share route, dialogs and tabs across viewports
    Given desktop and mobile each have a state with route '/pricing', dialogs [] and selectedTabs ['Yearly']
    And tablet has a '/pricing' state with selectedTabs ['Monthly'] only
    When scores-set.json is written
    Then sameRoute['/pricing||Yearly'] maps the desktop and mobile snapshot ids to their state ids
    And it has no tablet entry

  Scenario: two matching states in one member are both listed, sorted
    Given desktop has two states with route '/' and no dialogs or tabs, ids "ff…" before "aa…" in graph order
    Then sameRoute['/||'][desktop snapshot id] is both ids sorted ascending

  Scenario: the key ignores dialog and tab order
    Then sameRouteKey({ route: '/x', dialogs: ['B','A'], selectedTabs: ['T2','T1'] }) is '/x|A,B|T1,T2'
    And sameRouteKey of the same state with the lists reversed is the same key

  Scenario: the same-route module is pure
    Then src/measure/same-route.ts imports types only (no fs, no node:sqlite, no Playwright)

  # ---------- AC4: pending member ----------
  Scenario: a member still pending is skipped
    Given the set's tablet member is 'pending' with snapshotId null and runDir null
    When `ariadne measure <set dir>` runs
    Then it logs `skipped tablet: not crawled`
    And desktop and mobile get scores.json
    And scores-set.json lists only desktop and mobile, and sameRoute has no key for a tablet snapshot
    And the exit code is 0

  # ---------- AC5: run dir unchanged ----------
  Scenario: a run dir is still measured as a member only
    When `ariadne measure <member run dir>` runs
    Then it exits 0, prints the measure-skeleton ranking, writes the member scores.json
    And no scores-set.json is written anywhere under the runs root

  # ---------- AC6: no lock ----------
  Scenario: measure runs while another process holds the crawl lock
    Given the test process holds the crawl lock at ARIADNE_LOCK
    When `ariadne measure <set dir> --json` runs
    Then it exits 0 and writes scores-set.json
    And the lock file is unchanged (same bytes, still this process's pid)
    And src/measure/index.ts and src/measure/same-route.ts do not reach src/lock.ts

  # ---------- AC7: JSON envelope ----------
  Scenario: --json on a set
    When `ariadne measure <set dir> --json` runs
    Then stdout is exactly one CliEnvelope line { ok: true, data: { setId, members: [...] } }
    And data.members equals scores-set.json's members

  Scenario: --json on a missing set
    When `ariadne measure <well-formed set id that does not exist> --json` runs
    Then stdout is { ok: false, error: { code: 'not-found', message } } and the exit code is non-zero

  # ---------- AC8: end to end on the fixture ----------
  Scenario: a fixture crawl set measured end to end
    Given runCrawlSet on the local fixture app with viewports desktop, tablet, mobile and maxStates 5
    When measureSet runs on the resulting set
    Then scores-set.json passes the SetScoresFile validator (setScoresFileError returns null)
    And members lists all three snapshot ids with hashes of their files
    And each member's start state ('/') is listed in sameRoute under its own same-route key
    And the route '/' entries of sameRoute cover all three snapshot ids

  # ---------- AC9: host rule ----------
  Scenario: suite and typecheck
    When `scripts/env.sh npm test` and `scripts/env.sh npm run typecheck` run
    Then both pass and the sandbox HOME stays empty
