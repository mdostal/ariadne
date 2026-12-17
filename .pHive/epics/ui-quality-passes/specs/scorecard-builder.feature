# Story scorecard-builder (epic ui-quality-passes, step 3).
# Written from the story's acceptance criteria before scorecard.ts and findings.ts exist. AC numbers follow
# their order in stories/scorecard-builder.yaml (AC14 is [SEC MOD-5], AC15 the review of
# design-review-polish-audit). Fixtures live in test/fixtures/ui-quality/; every run writes only under a
# temporary folder below /pantheon (the lane's TMPDIR). Finding text, region and note are quoted data.
Feature: A scorecard built from judge reports, known-failure files and the view manifest, with stable finding ids
  The gate decides whether a view is finished, and it reads only the deterministic checks and tests, the
  suite record and the confirmed findings. Scores advise: they are printed with their spread and a
  paired comparison, and never move a gate.

  Background:
    Given the view manifest loaded through scripts/ui-quality/manifest.ts
    And the fixture judge settings (C10) whose change_rule is "medians differ and ranges do not overlap"
    And the fixture budgets file (C11) and the fixture spend ledger (C14)
    And a build SHA B for the current reports

  # ---------- the gate: met, leftovers, not-evaluated ----------
  Scenario: AC1 a view with every check and test holding is met
    Given a suite record at B that says every Playwright config held
    And no known-failure file for flows-table at B
    And no open finding for flows-table at blocker or major with confirmation check or agent
    When the scorecard is built
    Then flows-table's gate is "met" and its failing list is empty

  Scenario: AC2 a known-failure file present at the build SHA makes leftovers
    Given the same suite record at B
    And the fixture C8 file geometry/flows-table.check-4.json listing sizes [phone] present at B
    When the scorecard is built
    Then flows-table's gate is "leftovers"
    And its failing list is exactly ["check-4@phone"]

  Scenario Outline: AC3 an open confirmed blocker or major finding makes leftovers; anything else does not
    Given a green suite record at B and no known-failure file for flows-table
    And the findings file holds one flows-table finding with severity <severity>, confirmation <confirmation> and status <status>
    When the scorecard is built
    Then flows-table's gate is "<gate>"
    Examples:
      | severity | confirmation | status   | gate      |
      | major    | agent        | open     | leftovers |
      | blocker  | check        | open     | leftovers |
      | major    | none         | open     | met       |
      | major    | agent        | fixed    | met       |
      | major    | agent        | triaged  | met       |
      | major    | agent        | rejected | met       |
      | minor    | agent        | open     | met       |

  Scenario: AC4 no suite record at the build SHA means not-evaluated everywhere
    Given no suite record for B
    When the scorecard is built
    Then every view's gate is "not-evaluated" in the JSON
    And the Markdown prints "not-evaluated" for every view

  Scenario: A suite record that says the suite did not hold also means not-evaluated
    Given a suite record at B with a config that did not hold
    When the scorecard is built
    Then every view's gate is "not-evaluated" and the header says the suite did not hold at B

  # ---------- scores never move a gate ----------
  Scenario: AC5 equal checks and findings give equal gates whatever the scores
    Given two views with the same suite record, no known-failure files and no findings
    And judge reports that give one view medians of 1 and the other medians of 5
    When the scorecard is built
    Then the two gates are equal
    And neither built file holds a mean, an average, a total, a pass mark or a threshold on a score

  # ---------- cells ----------
  Scenario: AC6 across scroll stops a cell reports the lowest per-image median and names its stop
    Given C4 reports for one view, page state, persona, criterion and condition at stops 0, 1 and 2
    And their medians are 4, 2 and 3
    When the cell is built
    Then it reports median 2 with the range of the stop-1 image and stop 1
    And the cell's key in the JSON is view, page state, persona, criterion and condition

  Scenario Outline: AC7 the change rule: medians differ and ranges do not overlap
    Given a baseline cell <baseline> and a current cell <current>
    When the change rule is applied
    Then changed is <changed> and direction is <direction>
    Examples:
      | baseline                       | current                        | changed | direction |
      | { median 2, range [2, 3] }     | { median 4, range [3, 4] }     | false   | none      |
      | { median 2, range [2, 2] }     | { median 4, range [3, 4] }     | true    | better    |
      | { median 4, range [3, 4] }     | { median 2, range [2, 2] }     | true    | worse     |

  Scenario: The builder refuses a change rule it does not know
    Given judge settings whose change_rule is any other text
    When the scorecard is built
    Then it refuses, naming the rule it does not know

  Scenario: AC8 an unscored cell prints as "unscored", never blank or zero
    Given a C4 cell with status unscored
    When the scorecard is built
    Then the Markdown shows the word "unscored" in that cell
    And the JSON carries status "unscored" with a null median
    And neither file shows a blank or a zero for it
    And the header's count of unscored cells includes it

  # ---------- finding ids ----------
  Scenario: AC9 a finding id depends on the seven content fields only
    Given two records with the same source, view, page state, size, condition, criterion or check and build SHA
    And different text, region and note
    When findings.ts computes their ids
    Then the ids are equal and match f- followed by 12 hexadecimal characters
    And changing any one of the seven content fields gives a different id

  Scenario: AC15 audit records (criterion and check null) also hash region and text
    Given the C12 records of the two audit reports under .pHive/audits/
    When findings.ts assigns ids
    Then two records that differ only in region or only in text get different ids
    And the number of distinct ids equals the number of records (the one merge the polish report declares is already applied: 85 - 1)
    And two judge records that differ only in text still share one id

  # ---------- rejection ----------
  Scenario Outline: AC10 a findings file that breaks the contract is rejected naming the record
    Given a findings file with <defect>
    When findings.ts reads it
    Then it is rejected with a message naming the record
    Examples:
      | defect                                  |
      | an unknown key in a record              |
      | an unknown key at the top of the file   |
      | schema 2                                |
      | a source outside its list               |
      | a status outside its list               |
      | a confirmation outside its list         |
      | two records with one id                 |
      | an id that is not its content's id      |

  Scenario Outline: AC10 a contract fixture with an unknown key or schema is rejected
    Given the <contract> fixture with <defect>
    When the builder reads it
    Then it is rejected with a message naming the file
    Examples:
      | contract | defect        |
      | C4       | an unknown key |
      | C4       | schema 2       |
      | C8       | an unknown key |
      | C8       | schema 2       |
      | C10      | an unknown key |
      | C10      | schema 2       |
      | C11      | an unknown key |
      | C11      | schema 2       |

  Scenario Outline: AC14 [SEC MOD-5] the character rule on text, region and note
    Given a record whose <field> holds <bad>
    When findings.ts reads it, or a write function is asked to write it
    Then it is rejected with a message naming the record and the field <field>
    Examples:
      | field  | bad                                   |
      | text   | a control character (U+0007)          |
      | text   | a newline                             |
      | region | a bidirectional control (U+202E)      |
      | region | a bidirectional isolate (U+2066)      |
      | note   | a zero-width space (U+200B)           |
      | note   | 301 characters                        |

  # ---------- the whole scorecard ----------
  Scenario: AC11 a scorecard built from the fixtures
    Given the fixtures of C4, C8, C10 and C11 under test/fixtures/ui-quality/
    When test/ui-quality-scorecard.test.ts builds a scorecard into a temporary folder
    Then the output has at least one unscored cell and one not-evaluated view
    And the header carries the build SHAs, the seed id, the capture and judge SimMan SHAs, the prompt,
      rubric and persona hashes, the reported model version, the judge settings, the suite run at each
      build SHA, the sizes tested with the words "emulation only", the spend to date summed from the
      fixture ledger, and upstream changes as "not this epic's change"
    And each readability and touch-comfort cell shows measured values or the words "not yet measured"

  Scenario: AC12 finding text is quoted data
    Given a finding whose text holds markup and an instruction sentence
    When the Markdown is built
    Then the text appears only inside a quoted block, as literal characters
    And the gates, the cells and the files written equal those of a run where the text is a neutral sentence

  Scenario: AC13 the story's commands
    When scripts/env.sh npm test and scripts/env.sh npm run typecheck run
    Then both exit 0
    And the test wrote only under a temporary folder below /pantheon
    And no file under docs/ and no ledger line was written by the test

  # ---------- write functions ----------
  Scenario: The write functions keep one record per id
    Given an empty findings file in a temporary folder
    When two personas add the same criterion at one size on one image, the second at a higher severity
    Then the file holds one record with the first persona and the higher severity
    And setting confirmation, status, fix_story, triage_id and closed_by goes through findings.ts and validates

  # ---------- review fixes (review of 0c0f866, 2026-12-02) ----------
  Scenario: Fix 1 a findings file that does not exist is refused, never read as "no findings"
    Given a --findings path that does not exist
    When the scorecard is built, of any kind
    Then it is refused naming the file
    And a regrade or final scorecard with no findings file is refused
    And the header prints the findings path and its record count
    And only addFinding starts from an empty list

  Scenario: Fix 2 the character rule covers Unicode Cc and Cf and the two separators
    Given a record whose text, region or note holds a soft hyphen, U+206A to U+206F, U+FFF9 to U+FFFB, a tag character, U+2028 or U+2029
    When findings.ts reads or writes it
    Then it is rejected naming the record and the field

  Scenario: Fix 3 a green suite record evaluates only the views it covers
    Given a suite record that covers every check of flows-table at every size, and its tests, and no other view
    When the scorecard is built
    Then flows-table is evaluated and every other view is not-evaluated, naming what was not covered
    And leaving one check at one size, or one test, out of flows-table's coverage gives not-evaluated naming it

  Scenario: Fix 4 the draft report shape is a baseline-only transition
    Given a judge report with no counted_findings, a null scroll stop or a null build SHA
    When a regrade or final scorecard is built
    Then it is refused
    And a baseline scorecard counts each draft case in its header

  Scenario: Fix 5 a judge finding id includes its image, so each scroll stop has its own record
    Given two judge findings under one criterion on two images of one view
    When findings.ts assigns ids
    Then the ids differ, while two personas on the same image share one

  Scenario: Fix 6 a blocking finding holds only its own view's gate
    Given an open agent-confirmed major finding on flows-table
    When the scorecard is built
    Then flows-table is leftovers and every other view, states-table among them, is met
