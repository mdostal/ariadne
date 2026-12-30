Feature: D24 and the pinned public motion catalogue (motion grading, beta)
  Ariadne pins the public dostal-tools catalogue (tag motion-catalogue-v1) in configs/motion-catalogue.json,
  vendors catalogue.json and budget.json as test fixtures, reads them with a strict reader, and checks that
  each option's budget label and budget.json agree with its own UI motion guard. motionBudget returns
  { rule, message } items whose rule ids are budget.json's, and keeps its messages and MOTION_PREFERENCES.
  Tests: test/motion-catalogue.test.ts (reader, labels, limits, notice), test/ui-motion-guard.test.ts (refactor).
  The fetch script is checked by running it twice under scripts/env.sh; npm test has no network.

  Scenario: The vendored catalogue is accepted
    Given test/fixtures/motion-catalogue/catalogue.json
    When the reader parses it
    Then it returns kind "dostal-motion-catalogue", schema 1 and 179 options
    And 15 kinds are core, each with at least 10 options
    And unknown fields are dropped from what it returns

  Scenario: Another catalogue kind or schema is refused
    Given a catalogue with schema 2, or a kind other than "dostal-motion-catalogue"
    When it is parsed
    Then the reader throws its Unsupported error
    And the message starts with the file name

  Scenario: A malformed catalogue is refused
    Given a catalogue with no options array, or an option without id, kind or budget.trips,
      or a trip that is not a budget.json rule id, or two options with the same id
    When it is parsed
    Then it is refused with an error that starts with the file name

  Scenario: Real code fields are accepted
    Given an option whose use.css and use.js are multi-line and thousands of characters long
    And the option kit-delete-collapse, whose use.css is ""
    When the catalogue is parsed
    Then both are accepted unchanged

  Scenario: An absent catalogue file means "not fetched"
    Given a path where no catalogue file exists
    When the path-based reader is asked
    Then it returns null, not an error

  Scenario: The embedded budget equals budget.json
    Given the vendored catalogue and budget.json
    When the catalogue's budget is compared with budget.json
    Then they are deep-equal

  Scenario: budget.json limits equal the guard's limits
    Given budget.json and the limits exported from test/ui-motion-guard.test.ts
    When they are compared
    Then the max-duration limit equals MAX_MS (320)
    And the max-travel limit equals MAX_TRAVEL_PX (4)
    And the properties allowed list equals BUDGET_PROPS without "none", in the same order
    And the rule ids motionBudget can emit equal the 9 budget.json rule ids, both ways

  Scenario Outline: The scale range is checked by behaviour
    Given a planted rule with transform <value> inside a valid reduced-motion file
    When motionBudget checks it
    Then scale-range is <result>

    Examples:
      | value                      | result       |
      | scale(0.94)                | reported     |
      | scale(1.06)                | reported     |
      | scaleX(0.5)                | reported     |
      | scale(0.95)                | not reported |
      | scale(1.05)                | not reported |
      | scaleX(0) to scaleX(1)     | not reported |

  Scenario: Every rule the guard finds is in the option's label
    Given every option in the vendored catalogue
    When motionBudget checks its use.css with no preferences
    Then every rule id it returns is in that option's budget.trips
    And motion.catalogue.label_mismatches is 0

  Scenario: A label may name more rules than the guard finds
    Given an option whose budget.trips names a rule that comes from its spec, not its CSS
    When it is checked
    Then it passes

  Scenario: A wrong label is reported, never fixed
    Given an option whose guard finds a rule missing from its budget.trips
    When the label test runs
    Then it fails with a message that names the option id and the missing rule ids
    And the vendored catalogue is not edited

  Scenario: The review UI's own guard result is unchanged
    Given ui/app/motion.css
    When motionBudget checks it with no preferences
    Then the messages equal, in order, the 8 recorded before the refactor
    And their rule ids are max-duration 4 times, scale-range 2 times and properties 2 times
    And with MOTION_PREFERENCES the result is empty
    And every existing guard test keeps its pass or fail

  Scenario: A preference never excuses a whole-file finding
    Given CSS with @keyframes, a view transition, or no reduced-motion block that sets transition: none
    And a preference whose allows matches that message
    When motionBudget checks it with that preference
    Then the no-keyframes, no-view-transitions or reduced-motion finding is still returned

  Scenario: Preferences match message text, not rule ids
    Given a preference whose allows matches a rule id but not the message text
    When motionBudget checks CSS that trips that rule
    Then the finding is still returned

  Scenario: The pin names one commit
    Given configs/motion-catalogue.json
    When it is read
    Then repo is the public dostal-tools repo, tag is "motion-catalogue-v1"
    And commit is "f394dc9760dd8b1c6d5a2bbcb40905fbf4a4b76d", 40 lowercase hex characters
    And neither the pin nor the script names dostal-tools-internal

  Scenario: The script fetches the pinned commit once
    Given ARIADNE_HOME set by scripts/env.sh
    When scripts/motion-catalogue.sh runs twice
    Then <ARIADNE_HOME>/deps/motion-catalogue/<commit> holds motion-kit/catalogue, motion-kit/budget.json and LICENSE
    And HEAD and tag^{} both equal the pinned commit
    And the second run re-checks HEAD and does not fetch again
    And --print echoes the folder and exits

  Scenario: The script refuses a bad pin or a wrong checkout
    Given a pin commit that is not 40 hex characters, or a folder whose HEAD is another commit
    When the script runs
    Then it exits non-zero and names the problem

  Scenario: The fixtures are the pinned files, byte for byte
    Given a fetched copy of the pinned commit is present
    When the fixtures are compared with its catalogue.json and budget.json
    Then they are byte-equal
    But when no fetched copy is present the test is skipped with a reason that names the script

  Scenario: The fixtures name no private package
    Given the vendored catalogue.json
    When it is searched for @dostal/motion-transitions and dostal-tools-internal
    Then neither is found

  Scenario: The notice credits the catalogue
    Given THIRD_PARTY_NOTICES.md
    When the dostal-tools motion catalogue entry is read
    Then it says MIT and "Copyright (c) 2026 Mathew Dostal"
    And it names the tag motion-catalogue-v1 and the commit f394dc9760dd8b1c6d5a2bbcb40905fbf4a4b76d
