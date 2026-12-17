# Story: check-stored-rules (epic ui-quality-passes, decision 32 ruling 1a)
# `ariadne check <run folder | set id>` reads graph.json (and measures.json when present) and writes
# findings.json (contract Q1) beside it, one per member run. No browser, no network, no model call.
#
# Test homes:
#   test/quality-rules.test.ts      one scenario per rule: the hit and the stated exclusion, on small sample graphs
#   test/quality-findings.test.ts   the file shape, determinism, the character rule, the SEC refusals, no network,
#                                   nothing written but findings.json, the C9 and C12 pins
#   story test step (recorded in the story's test record): the three stored runs, read-only copies, against the
#   research's known answers

Feature: The check verb writes findings.json per member run

  Scenario: a run folder is checked
    Given a run folder holding a schema-2 graph.json
    When `ariadne check <run folder>` runs
    Then findings.json is written in the run folder by an atomic rename
    And one summary line is printed: states, findings by class, undecided by fact
    And the exit code is 0

  Scenario: a crawl set is checked member by member
    Given a crawl set whose members are run folders with graph.json
    When `ariadne check <set id>` runs
    Then each member's run folder gets its own findings.json and its own summary line
    And a member with no snapshot or no graph.json yet is listed as skipped

  Scenario Outline: a folder that cannot be checked writes nothing
    Given a folder <problem>
    When `ariadne check <folder>` runs
    Then the exit code is non-zero and the message names <reason>
    And no file is written
    Examples:
      | problem                          | reason            |
      | with no graph.json               | no graph.json     |
      | whose graph.json has schema 1    | the schemaVersion |

Feature: The findings file (contract Q1)

  Scenario: the shape
    When findings.json is parsed
    Then it has schema 1, kind "ariadne-quality-findings", rules_version, run, target, member {name, width, height},
         signed_in, facts "stored", findings[], undecided and excluded[]
    And each finding has id "q-<12 hex>" (sha256 of target, run, state, check and the sorted control keys), state,
        path (the route with its query dropped), check, class, severity, boxes, tiles (floor of box top over the
        viewport height), controls and evidence

  Scenario: evidence obeys the C12 character rule
    Given a control whose name holds a zero-width space, a newline and a bidi control
    When a finding quotes the name
    Then the evidence holds no Cc or Cf character and no U+2028 or U+2029, and is at most 300 characters

  Scenario: the same run gives the same bytes
    When the check runs twice on the same run folder
    Then the two findings.json files are byte-identical

Feature: The stored-data rules

  Scenario: page overflow (decisive, major)
    Given a state whose screenshot is 444 px wide on a 390 px viewport
    Then a page-overflow finding "document 444 px wide on a 390 px viewport" is written
  Scenario: page overflow spares a text document laid out at 980 px
    Given a state at route /docs.md (or .txt, .json, .xml, .csv, .yaml, .yml, .pdf) whose screenshot is 980 px wide
    Then no finding is written and excluded[] lists it with reason non-html-document
  Scenario: page overflow within 1 px is not overflow
    Given a screenshot 1 px wider than the viewport
    Then no finding is written
  Scenario: a state without a screenshot is undecided for page overflow (fact screenshot)

  Scenario: target size, both dimensions under 24 px (decisive, major)
    Given a rendered, enabled button 22x22
    Then a target-size finding with severity major is written
  Scenario: a native checkbox or radio under 24 px is undecided (fact label)
  Scenario: a control under 24 px in one dimension only is undecided (fact inline)
  Scenario: a hidden, disabled or 2x2 visually-hidden control is not judged
  Scenario: touch targets on a narrow member (minor)
    Given a member 390 px wide and a button 30x30
    Then a target-size finding with severity minor is written
    And on a member 1440 px wide the same button gives none

  Scenario: chrome share (decisive where a main landmark exists)
    Given a main landmark whose top is at 0.5 of the viewport height
    Then a chrome-share finding with both figures is written
    And given banner and navigation landmarks covering more than 0.40 of the first viewport (their union), the same
  Scenario: no main landmark: the judge confirms
    Given a state with landmarks and no main
    Then a judge-confirms flag chrome-no-main is written and an info finding missing-main
  Scenario: landmarks not collected (an older crawler)
    Given a state whose landmarks are null
    Then chrome-share, missing-main and nav-drift are undecided with fact landmarks

  Scenario: unnamed control (decisive, major)
    Given a rendered, enabled button with a blank name
    Then a finding names its role and box

  Scenario: ambiguous link names (decisive, minor)
    Given two links named "Help" and "help " to /help and /support
    Then one ambiguous-link finding lists both paths
    And two links named "Docs" to /docs?a=1 and /docs#x give none (same path)
    And mailto links are left out (their path is an address)

  Scenario: missing-h1 (info)
    Given a state with no stored headings
    Then an info finding missing-h1 is written
    And given a state with stored headings (h1 and h2 texts with no level), missing-h1 is undecided with fact heading-level

  Scenario: navigation drift (decisive, minor)
    Given four states whose navigation controls are {Home, Docs} on three and {Home, Blog} on one
    Then the one state gets a nav-drift finding naming "Blog" added and "Docs" missing
    And a state with no navigation landmark is not compared

  Scenario Outline: error and empty pages are flagged for the judge
    Given a state whose <where> is "<text>"
    Then a judge-confirms flag <check> is written
    Examples:
      | where    | text                     | check       |
      | title    | Page not found           | error-page  |
      | heading  | Something went wrong     | error-page  |
      | heading  | No results               | empty-state |
  Scenario: whole words only
    Given a heading "Errors and terrors"
    Then no error-page flag is written

  Scenario: overlap (stored form, judge-confirms)
    Given two rendered controls whose boxes overlap by 30% of the smaller
    Then an overlap flag names the pair
    And no flag when the overlap is under 20%, when one box contains the other (0.5 px tolerance), when both sit in a
        navigation landmark, or when one lies wholly outside the viewport horizontally (an off-canvas drawer)

  Scenario: edge overflow (stored form, judge-confirms)
    Given a content control whose box runs past the right edge
    Then an edge-overflow flag is written
    And a row of three or more controls with the same top and height at an equal step (an inner scroller) is listed
        in excluded[] with reason inner-scroller, not flagged
    And a control in a navigation landmark is not flagged

  Scenario: measure findings
    Given a complete-coverage state with no exit
    Then a minor decisive finding dead-end is written
    And a state the digest marks heavy gets an info finding heavy-screen
    And with measures.json present its heavy screens are used

Feature: Constants

  Scenario: every threshold is a named constant
    Then 1 px, 24 px, 44 px, 720 px, 0.40, 20%, 0.5 px, 2 px and three controls are named constants in
         src/quality/rules.ts and documented in docs/quality.md
    And a test fails when 44, 24 or 0.40 differ from scenarios/ui-quality/thresholds.yaml

Feature: Security

  Scenario: no network, no browser
    Given fetch, node:http, node:https and node:net connections stubbed to throw
    When the check runs on a run folder
    Then it completes
    And every other file in the run folder hashes the same before and after; only findings.json is new

  Scenario Outline: the writer refuses a finding that carries a secret
    Given a control whose name holds <planted>
    When the check runs
    Then it exits non-zero and writes nothing
    Examples:
      | planted                         |
      | a query "/x?token=abc"          |
      | an email "someone@example.com"  |
      | the run's sign-in address       |
      | "Set-Cookie"                    |
      | "Cookie: a=b"                   |
      | "__session"                     |
      | "__clerk_db_jwt"                |

  Scenario: the sign-in address is never written
    Given a graph whose snapshot.signIn holds an address
    When findings.json is written
    Then the address appears nowhere in it

  Scenario: a target's findings stay in its run folders
    When the check runs
    Then nothing is written to docs/ui-quality/findings.json, a scorecard or ui/e2e/known-failures/
