# Story feature-inventory (epic ui-complexity-scoring, step 2c).
# Written from the story's acceptance criteria before implementation. AC numbers follow their order
# in stories/feature-inventory.yaml. Tests: test/features.test.ts (new) and test/read.test.ts.
# PLANNER DECISION 2026-11-21: route prefixes are taken relative to the start URL's path (the base),
# so a crawl started at /v2/ gets /v2/campaigns, /v2/audience, /v2/settings and /v2/help.
Feature: Feature inventory (C7)
  A feature is a navigable area: a top-level navigation entry (a control inside a navigation
  landmark), its route-prefix subtree, and any dialog or wizard reached from it. deriveFeatures is
  pure; writeFeatures writes runs/<id>/features.json atomically; `ariadne features` re-derives it
  without the crawl lock; the read lib reads it back with loadFeatures(id).

  Background:
    Given every command runs through scripts/env.sh (the lane wrapper), with TMPDIR under /pantheon

  # ---------- AC1: the one id function ----------
  Scenario: featureIdFor joins the route prefix and the normalized nav label
    When featureIdFor('/pricing', 'Pricing & Plans 2026') is called
    Then it returns '/pricing|pricing & plans #'
    And featureIdFor('/pricing', null) returns '/pricing|'

  Scenario: routePrefixOf is relative to the start URL's path
    Given the base '/v2/' (a start URL of /v2/ or /v2)
    Then routePrefixOf('/v2/campaigns/new/step-1', base) is '/v2/campaigns'
    And routePrefixOf('/v2/settings?tab=a#x', base) is '/v2/settings'
    And routePrefixOf('/v2', base) is '/v2' (a route equal to the base gives the base)
    And a route outside the base falls back to '/' plus its first segment ('/private/report' -> '/private')
    And with the root base '/', routePrefixOf('/pricing/yearly', '/') is '/pricing' and routePrefixOf('/', '/') is '/'

  # ---------- AC2: the hand-written feature list on the fixture ----------
  Scenario: the fixture-app-v2 desktop crawl yields one feature per top-level nav entry
    Given a desktop crawl of the fixture from fx.v2Url (v1 routes excluded, as collector-structure-facts does)
    When deriveFeatures(graph, null) runs
    Then the features (id, name, routePrefix, navLabel), in order, equal:
      | id                       | name      | routePrefix   | navLabel  |
      | /v2/campaigns\|campaigns | Campaigns | /v2/campaigns | Campaigns |
      | /v2/audience\|audience   | Audience  | /v2/audience  | Audience  |
      | /v2/settings\|settings   | Settings  | /v2/settings  | Settings  |
      | /v2/help\|help           | Help      | /v2/help      | Help      |
    And the nested nav links (Spring sale, Campaign wizard, Segments, Profile, FAQ) fold into their parent entry's feature
    And the banner link "Fixture v2" (not in a navigation landmark) makes no feature

  # ---------- AC3: dialogs and wizards inherit through the parent chain ----------
  Scenario: the Create dialog and the 3 wizard steps belong to the feature they were reached from
    Given the fixture crawl
    Then the state with dialog "Create campaign" and the states of /v2/campaigns/new/step-1..3 are in feature '/v2/campaigns|campaigns'
    And none of them is in unassigned

  Scenario: a dialog and a wizard whose routes match no prefix inherit via State.parent
    Given a stored graph where /campaigns (nav entry "Campaigns") opens a dialog at route /modal/create and a wizard /wizard/step-1 -> step-2 -> step-3
    When features are derived
    Then the dialog state and the 3 wizard step states are in feature '/campaigns|campaigns'

  # ---------- AC4: unassigned ----------
  Scenario: a state that matches no prefix and has no assigned ancestor is unassigned
    Given a stored graph with a state at /orphan whose parent chain is the start state at '/' with no '/' feature
    When features are derived
    Then FeaturesFile.unassigned lists its id (and the start state's id)
    And on the fixture crawl the hub (/v2) and the states reached only from it outside any feature (/v2/dead-end, /v2/legacy, ...) are unassigned
    And every state id is in exactly one feature or in unassigned

  Scenario: assignment is prefix equality (PLANNER DECISION 2026-11-22, feature-inventory review)
    Given the base '/a/b/' and features '/a/b/x', '/a' (from a nav link to /a/c), '/a/b/xy' and '/a/b'
    Then route '/a/b/x/1' goes to '/a/b/x', '/a/c/2' to '/a', '/a/b/xy?tab=1' to '/a/b/xy', '/a/b?tab=2' to '/a/b'
    And '/a/b/y' and '/ab' have no feature of their own: they inherit from an assigned parent, else are unassigned
    And '/a' (outside the base) never takes a page inside the base

  Scenario: routeBaseOf treats a file-like last segment as a file
    Then '/v2' -> '/v2/', '/v2/' -> '/v2/', '/app/index.html' -> '/app/', '/' -> '/', ignoring query and hash

  Scenario: hostile snapshotIds in set.json
    Given set.json members '../outside/evil', '/abs', null, and a member directory symlinked outside the runs root
    When `ariadne features <setId> --json` runs
    Then each is skipped with its reason, and nothing outside the runs root is read or written

  # ---------- AC5: stable across crawls ----------
  Scenario: two crawls of the unchanged fixture give the same ids and state sets
    Given two desktop crawls of the unchanged fixture
    When features are derived for each
    Then the feature id sets are identical
    And each feature's state set (by state id) is identical
    And so is the unassigned set

  # ---------- AC6: the coverage rule ----------
  Scenario: coverage per feature follows the one rule
    Given a feature whose states are unexplored, explored with actionsCapped > 0, explored and depthCapped, and explored with neither
    Then coverage is { complete: 1, partial: 2, unexplored: 1, ratio: 0.25 }
    And an unexplored state with caps counts as unexplored
    And a feature with no states has ratio 0

  # ---------- AC7: the CLI, without the lock ----------
  Scenario: `ariadne features <run-dir> --json` while another process holds the crawl lock
    Given another process holds the crawl lock (ARIADNE_LOCK)
    When `scripts/env.sh ariadne features <run-dir> --json` runs
    Then it exits 0 and prints {ok: true, data: {features: N}}
    And <run-dir>/features.json has featuresVersion 1 and graphHash = sha256(graph.json bytes)
    And the lock file is untouched, and nothing on the features path imports the lock module

  Scenario: the CLI refuses what it cannot derive
    Given a directory with no graph.json, or no argument
    Then `ariadne features ... --json` prints {ok: false, error: {code: 'not-found' | 'invalid-config'}} with a non-zero exit

  Scenario: a crawl set id derives every member
    Given runs/sets/<setId>/set.json listing two members with run directories
    When `ariadne features <setId> --json` runs
    Then each member's features.json is written and data.features is the total

  # ---------- AC8: loadFeatures ----------
  Scenario: loadFeatures reads features.json through the read lib
    Given a snapshot with no features.json
    Then loadFeatures(id) returns null
    Given one with a valid features.json
    Then loadFeatures(id) returns the parsed FeaturesFile
    Given one whose featuresVersion is 2
    Then loadFeatures(id) throws UnsupportedFeaturesError (a version error)
    And test/read.test.ts still proves nothing reachable from src/read/index.ts imports node:sqlite

  # ---------- AC9: full suite ----------
  Scenario: the suite and the typecheck pass
    When `scripts/env.sh npm test` and `scripts/env.sh npm run typecheck` run
    Then both pass, and test/host-rule.test.ts still finds the sandbox HOME empty

  # ---------- AC10: [SEC MOD-4] ----------
  Scenario: loadFeatures validates its id and confines what it reads
    Given READ_INPUT_CASES rows for loadFeatures
    Then '../x', an absolute path, a symlinked snapshot directory leaving the runs root, and a features.json that is a symlink out of the runs root are all not-found
    And nothing outside the runs root is read
