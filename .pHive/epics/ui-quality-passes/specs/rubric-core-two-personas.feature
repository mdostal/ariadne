Feature: The rubric (contract C2) and the two first-grade personas (contract C3)
  scenarios/ui-quality/rubric.yaml, scenarios/ui-quality/personas/desktop-operator.yaml and
  scenarios/ui-quality/personas/phone-check-in.yaml. Content only: the schema belongs to SimMan
  (simman-pr5-judge-stored-image); until PR 5 lands the files are checked with the prototype judge's
  loader at the pin, and calibration-run re-checks them after PR 5.

  Background:
    Given the three files, parsed with readYaml from scripts/ui-quality/manifest.ts
    And the view manifest (18 views) and sizes.yaml, read with the manifest loader

  Scenario: The rubric's top level
    Then the rubric has exactly the keys schema, scale, criteria, severity, conditions and applicability
    And schema is 1
    And scale is { min: 1, max: 5 }

  Scenario: Seven criteria with fixed ids and fields
    Then criteria lists exactly clarity, findability, hierarchy-density, cleanliness, readability,
      touch-comfort and feedback-recovery, once each
    And each criterion has exactly the keys id, question, note, needs, stops and anchors
    And each question is one sentence on one line, with no persona named in it
    And each criterion's anchors have the keys 1, 3 and 5 only

  Scenario: The 21 anchors are the design table's cells
    Given the table in .pHive/epics/ui-quality-passes/docs/design-discussion.md section 3.2
    When each row's cells at 1, 3 and 5 are compared with the rubric's anchors of the same criterion
    Then all 21 strings are identical character for character
    And the command and its output are kept in the story's test record

  Scenario: needs and stops
    Then every needs value is single-image, before-after or state-page
    And every stops value is first or all
    And clarity, findability and hierarchy-density have stops first
    And cleanliness, readability, touch-comfort and feedback-recovery have stops all
    And feedback-recovery's needs is [before-after, state-page]
    And every other criterion's needs is [single-image]

  Scenario: Notes say what to ignore, and measured values lead
    Then the readability note and the touch-comfort note each contain
      "do not estimate pixel sizes or contrast ratios; judge truncation, wrapping, crowding and reach"
    And the cleanliness note says to judge as if all text were placeholder
    And the findability note says to judge the first screen only

  Scenario: Severity is tied to the anchors, with no pass line
    Then severity has exactly blocker "evidence for a 1", major "evidence for a 2 or 3" and minor "evidence for a 4"
    And no key in the rubric holds a threshold, a pass score or a minimum

  Scenario Outline: A persona file
    Given personas/<id>.yaml
    Then it has exactly the keys schema, id, who, knowledge, goal, tasks, size, device, point_of_view and storage_state
    And schema is 1, id is "<id>" and knowledge is returning
    And goal is one sentence on one line
    And tasks maps view ids of the manifest to one sentence each
    And size is "<size>", an id of sizes.yaml
    And device is "<device>", whose width, height, scale and touch equal the size's
    And storage_state is null
    And the file names no condition

    Examples:
      | id               | size    | device          |
      | desktop-operator | desktop | 1440x900        |
      | phone-check-in   | phone   | 390x844@2,touch |

  Scenario: The applicability table's keys
    When the applicability table is read
    Then it is keyed by view id, then page-state key, then persona id, each leaf a list of criterion ids
    And every view id is one of the 18 ids of C1
    And every page-state key is one that view's C1 entry lists
    And the only personas are desktop-operator and phone-check-in
    And desktop-operator's criteria are drawn from findability, hierarchy-density, cleanliness and readability
    And phone-check-in's criteria are drawn from those four and touch-comfort
    And no list is empty and no list names a criterion twice

  Scenario: Every captured page state has a row; the one left out is named
    Then every page state of every view has a row for both personas
    Except job.running, which the seed marks clock restamped and capture never stores
    And that exception is written in a comment of the rubric

  Scenario: Findability follows the persona's tasks
    Given a view with no entry in a persona's tasks map
    Then no page state of that view lists findability for that persona
    And every findability entry in the table has a task for its view in the persona file

  Scenario: The three non-route views
    When the rows of viewer-graph, viewer-table and guide-card are read
    Then desktop-operator has cleanliness and readability only
    And phone-check-in has cleanliness, readability and touch-comfort only

  Scenario: Nothing for clarity, feedback-recovery or the dark sweep yet
    Then neither clarity nor feedback-recovery appears in any row
    And conditions is an empty map

  Scenario: SimMan's loader at the pin accepts the files and rejects broken copies
    Given the SimMan worktree at the SHA in scenarios/ui-quality/simman.pin
    When engine/judge.mjs loadRubric and loadPersona read the three files, with no provider call
    Then all three load without error
    And a copy of the rubric with an unknown criterion id is rejected
    And a copy of the rubric with an unknown top-level key is rejected
    And a copy of a criterion with an unknown key is rejected
    And a copy of a persona with an unknown key (a condition) is rejected
    And the command and its output are kept in the story's test record

  Scenario: The designer's verdict is recorded
    When the ui-designer step finishes
    Then its verdict on the questions, notes, tasks and applicability table is in
      .pHive/episodes/ui-quality-passes/rubric-core-two-personas/designer-verdict.yaml
    And each change it asked for is made or answered there

  Scenario: Only the content changed
    When git status --porcelain is read
    Then only the three files under scenarios/ui-quality/ and the story's .pHive records changed
    And scripts/env.sh npm run typecheck exits 0
    And test/ui-quality-manifest.test.ts still holds
    And scripts/env.sh npm test exits 0
