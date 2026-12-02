# target-overlay-cli: the uncommitted target overlay (C6), `ariadne priorities list|set|rm`, the
# checkpoint re-read that re-scores the frontier on an overlayHash change (C8 overlayHash), and
# loadOverlay (C11). Tests: test/overlay.test.ts (CLI, module, fixture crawls), test/read.test.ts
# (loadOverlay, READ_INPUT_CASES).
#
# Every test runs with ARIADNE_HOME set to a fresh directory under TMPDIR (/pantheon): the overlay
# lives at ARIADNE_HOME/targets/<target>/overlay.json and never in the repo.

Feature: live priorities through the uncommitted overlay

  Background:
    Given ARIADNE_HOME is an empty directory under /pantheon
    And the local fixture app (no network)

  # AC1
  Scenario: set writes a new overlay with one priority entry
    When `ariadne priorities set --target fixture --route '/about*' --weight 10 --json` runs
    Then it exits 0 and prints {ok: true, data: {id}}
    And ARIADNE_HOME/targets/fixture/overlay.json has overlayVersion 1 and target "fixture"
    And priorities is [{id, match: {route: '/about*'}, weight: 10, source: 'cli', at}]
    And id is 'p-' + the first 8 hex of sha256(canonicalJson({route: '/about*'}))
    And acceptedFlows is [] and suggestionStatus is {}
    And the file is mode 0600 and its directory 0700

  # AC2
  Scenario: set with the same match upserts and preserves the other fields
    Given an overlay whose acceptedFlows and suggestionStatus are not empty
    When `priorities set --target fixture --route=/about* --weight=-5 --source=ui` runs
    Then the entry with the same id has weight -5 and source 'ui', and there is still one entry
    And JSON.stringify(acceptedFlows) and JSON.stringify(suggestionStatus) are unchanged
    And `--weight -5` (two tokens) is refused by the strict parser with exit 2

  # AC3
  Scenario: rm removes, list lists, an unknown id is not-found
    Given an entry with id P
    When `priorities rm --target fixture P` runs and then `priorities list --target fixture --json`
    Then the list is {ok: true, data: []}
    And `priorities rm --target fixture --json p-00000000` prints {ok: false, error: {code: 'not-found'}} and exits non-zero

  # AC4
  Scenario Outline: invalid input exits 2 with invalid-config and writes nothing
    When `priorities set` runs with <input>
    Then it exits 2 with error.code 'invalid-config'
    And no overlay.json (and no target directory) exists
    Examples:
      | input                                   |
      | --target Bad_Target                     |
      | --target ../x                           |
      | a 201-character route                   |
      | a route holding a control character     |
      | --weight=NaN / Infinity / 1e999 / abc   |
      | --weight=1001 / --weight=-1001          |
      | both --route and --feature, or neither  |
      | no --weight                             |
      | --source=bot                            |

  # AC5
  Scenario: a priority written mid-crawl re-scores the frontier at the next checkpoint
    Given a bounded fixture crawl that has explored 3 states
    And route R has a queued entry that is not at the head in the current checkpoint, behind an entry queued before it
    When the test writes {route: R, weight 50} through the overlay module
    Then the next checkpoint's overlayHash equals overlayHash(file)
    And the log says "overlay changed: rescored N entries"
    And the next state popped is R's queued entry with the lowest seq, ahead of entries queued before it

  # AC6
  Scenario: determinism per (configHash, overlayHash)
    Given two crawls with the same config and the same overlay contents from the start
    Then their explore orders (and discovery orders) are identical, and both checkpoints record the same overlayHash
    And with no overlay file the explore order equals the BFS golden (pre-story behaviour) and overlayHash is null

  # AC7
  Scenario: the CLI never takes the crawl lock, and writes are atomic
    Given a held crawl lock (ARIADNE_HOME/crawl.lock held by a live process)
    When `priorities set` runs in another process
    Then it succeeds
    And a reader polling overlay.json while 20 writes land only ever parses whole, valid overlays (atomic rename)

  # AC8
  Scenario: loadOverlay from src/read
    Then loadOverlay(target) is null without a file, the parsed Overlay with one, and throws for overlayVersion 2
    And nothing reachable from src/read imports node:sqlite

  # AC9
  Scenario: crawl safety and a clean repo under a mid-crawl re-score
    Given the AC5 crawl
    Then risky controls are activated:false edges and never pressed
    And the fixture request log holds only GETs
    And `git status --porcelain` shows no change caused by the overlay

  # AC10
  Scenario: suites
    Then typecheck passes and the targeted suites pass, and test/host-rule.test.ts finds the sandbox HOME empty

  # SEC MOD-2
  Scenario: the strict parser takes option-like values literally
    When `priorities set --target=fixture --route=--target=other --weight=-5` runs
    Then the fixture overlay has a rule whose match.route is "--target=other", and no overlay for "other" exists
    When `priorities rm --target=fixture -- --json` runs
    Then it exits non-zero with invalid-config and changes nothing
    And an unknown option exits 2
    And an rm id that does not match ^p-[0-9a-f]{8}$ is invalid-config

  # SEC MOD-9
  Scenario: pattern safety in the overlay
    When `priorities set` gets a route with 9 '*'
    Then it exits 2 with invalid-config
    And an overlay file holding a { re } route (hand-edited) is refused by readOverlay
    And a crawl whose overlay turns invalid mid-run logs "overlay invalid: ignored" and keeps its previous rules

  # SEC MIN-2
  Scenario: concurrent writers lose nothing
    When 20 `priorities set` processes for distinct matches run at once
    Then all 20 entries are present (overlay writes take overlay.lock)

  # SEC MOD-4
  Scenario: loadOverlay is confined to ARIADNE_HOME
    Then loadOverlay('../x') is refused with not-found
    And an overlay.json that is a symlink leaving ARIADNE_HOME is refused with not-found
    And a target directory that is a symlink leaving ARIADNE_HOME is refused with not-found
    And READ_INPUT_CASES has these rows

  # Strict validation (story security notes)
  Scenario: the overlay cannot carry safety or crawl-identity keys
    Given an overlay.json holding an unknown key (safety, startUrl, allowedOrigins), a target other than its directory, or more than 1 MiB
    Then readOverlay refuses it with invalid-config
