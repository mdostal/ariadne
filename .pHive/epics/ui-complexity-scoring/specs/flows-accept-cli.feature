# flows-accept-cli: `ariadne flows list|accept|reject|rename|export`, the overlay accept loop (C6
# acceptedFlows / suggestionStatus, written through src/crawl/overlay.ts inside withOverlayLock),
# C11 loadSuggestions(setId), and the measure-config merge of overlay.acceptedFlows.
# Tests: test/flows-cli.test.ts (CLI, overlay helpers, loadSuggestions, export, single writer, live
# crawl, measure merge), test/read.test.ts (READ_INPUT_CASES rows, front door).
#
# Every test runs with ARIADNE_HOME and ARIADNE_RUNS set to fresh directories under TMPDIR (/pantheon).

Feature: accept, reject, rename and export suggested flows through the uncommitted overlay

  Background:
    Given ARIADNE_HOME and the runs root are empty directories under /pantheon
    And a crawl set <setId> of target "fixture" whose members' suggestions.json hold suggestion S (16 hex)

  # AC1
  Scenario: accept writes a sugg- FlowDecl and the status
    When `ariadne flows accept S --set <setId> --priority 3 --json` runs
    Then it exits 0 and prints {ok: true, data: {flowId: 'sugg-' + S[0..8], ...}}
    And overlay.acceptedFlows holds one flow with id 'sugg-' + S.slice(0, 8), fromSuggestion S, priority 3,
      and S's name, from and to
    And overlay.suggestionStatus[S] is {status: 'accepted', priority: 3, at}

  # AC2
  Scenario: reject removes the flow; accept is idempotent
    Given S accepted
    When `ariadne flows reject S --set <setId>` runs
    Then suggestionStatus[S].status is 'rejected' and no accepted flow has fromSuggestion S
    When accept S runs twice
    Then exactly one sugg- entry exists for S

  # AC3
  Scenario: loadSuggestions dedupes across viewports and joins the overlay status
    Given members at desktop, tablet and mobile whose suggestions.json all hold S
    And a rejected suggestion R in the overlay
    When loadSuggestions(setId) is called
    Then S appears once with viewports ['desktop', 'tablet', 'mobile'] and status 'new'
    And R appears with status 'rejected'; an accepted one with status 'accepted'

  # AC4
  Scenario: rename while unrated
    Given an accepted flow sugg-xxxxxxxx and no ARIADNE_HOME/ratings/<target>.jsonl
    When `ariadne flows rename sugg-xxxxxxxx signup-start --target <t>` runs
    Then the overlay entry's id is 'signup-start' and its fromSuggestion is kept
    And an invalid slug, an id already taken (file or overlay), a 'sugg-' or 'auto:' id is refused with invalid-config
    And when the ratings file has a line whose subjectId is the old id, the rename is refused

  # AC5
  Scenario: export appends accepted flows to a measure config
    Given accepted flows in the overlay and a copy of a measure config at <tmp>/t.measure.json
    When `ariadne flows export --target <t> --out <tmp>/t.measure.json` runs
    Then the file is the measure config plus the accepted flows, sorted by id, without fromSuggestion, priority or acceptedAt
    And it validates with validateMeasureConfig, and the overlay is unchanged
    And an id clash with different content fails with invalid-config and the file's bytes are unchanged

  # AC6
  Scenario: single writer
    Given the bytes of every member's suggestions.json
    When accept, reject, rename and export have all run
    Then every suggestions.json is byte-for-byte unchanged

  # AC7 (crawl safety)
  Scenario: an accept during a running fixture crawl changes the frontier at the next checkpoint
    Given a flows-mode crawl of the v2 fixture app (bounded by budget.maxStates) with no declared flow
    When `ariadne flows accept S --set <setId>` runs after the 2nd explore, S being the wizard's Publish suggestion
    Then the next checkpoint's overlayHash is the new file's hash and the crawler logs the accepted flow joining
    And the explore order after that point differs from the same crawl without the accept
    And /v2/api/publish is never requested, every request that reached the server is a GET, and Publish is never pressed

  # AC8
  Scenario: measure picks accepted flows up
    Given an accepted flow in the overlay of the snapshot's target
    When `ariadne measure <run-dir>` runs
    Then scores.json measureConfig.flows contains the sugg- flow and flows[<sugg-id>] is a config flow record
    And a scores.json measured before the accept reads as 'measure-config-changed' (loadScores, measure --show)
    And a scores.json measured after it, with no measure config file, is not stale

  # AC9
  Scenario Outline: unknown ids are not-found
    When `ariadne flows <command> --json` runs with an unknown suggestion id or set
    Then it prints {ok: false, error: {code: 'not-found'}} and exits non-zero
    Examples:
      | command                                   |
      | list --set <unknown set>                  |
      | accept <unknown S> --set <setId>          |
      | reject S --set <unknown set>              |
      | rename sugg-00000000 x-y --target fixture |
      | export --target fixture --out <missing>   |

  # AC10
  Scenario: tests leave the repo untouched
    Then the overlay is written only under ARIADNE_HOME (/pantheon) and `git status` is unchanged

  # [SEC MOD-2]
  Scenario: person-only verbs are refused for the UI; option-like values parse as values
    Given ARIADNE_CALLER=ui
    When `flows export` or `flows rename` runs
    Then it exits 2 with invalid-config and writes nothing (no ARIADNE_HOME, no output file)
    When `flows accept --set=<setId> --priority=-3 --json -- <S>` runs
    Then it is accepted with priority -3
    And an unknown option exits 2, `--priority 101` or `--priority 1.5` exits 2, a malformed suggestion id exits 2

  # [SEC MOD-4]
  Scenario: loadSuggestions refuses hostile set ids and skips escaping members
    When loadSuggestions is called with '../x', an absolute path, a symlinked set directory or a 300-character id
    Then it throws NotFoundError
    And a member run directory or suggestions.json that is a symlink resolving outside the runs root is skipped
