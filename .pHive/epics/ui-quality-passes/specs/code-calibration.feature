# Story: code-calibration (epic ui-quality-passes, decision 32)
# What code alone catches on the calibration pages, and its false alarms, beside the judge's row. The pages are
# rendered live by make-calibration.ts's own renderer and planters, measured by the crawler's in-page modules and
# decided by the live rules of `ariadne check`. No model, no key, no request outside the local look instance.
#
# Test home: test/ui-quality-code-calibration.test.ts (counting, the section, the committed document, refusals).
# The live run and the geometry run are in the story's test record.

Feature: The calibration pages are measured as a crawl would measure them

  Scenario: every seeded and clean page of the set
    Given a look instance of the frozen seed serving the set's build_sha
    When code-calibration.ts run is given its state file
    Then each seeded and clean entry of set.yaml is rendered at the entry's size through make-calibration.ts's renderer
    And quality.js and the isolated axe pass measure the page at scroll position 0, as the crawler does
    And the page's graph.json and quality-facts.json are checked by the code `ariadne check` runs
    And one result per image (findings by check, class and severity) is written under /pantheon/scratch
    And the three injection entries are not rendered

  Scenario: the same page without its defect
    Given a seeded entry
    Then its page is also measured with nothing planted
    And those findings are kept beside the seeded ones, so a finding the page always had is not read as the defect's

  Scenario Outline: the run is refused before a browser starts
    Given <problem>
    Then the exit code is 1 and nothing is written
    Examples:
      | problem                                              |
      | a key variable in the environment                    |
      | an --out that does not resolve under /pantheon/scratch |
      | an instance make-calibration.ts refuses              |
      | an instance of another build than the set's          |

  Scenario: a request to another origin
    Then it is aborted by the renderer and the run fails with no result written

Feature: Counting

  Scenario: caught by a decisive finding
    Given a seeded image with a decisive finding of its kind's check
    Then it counts as caught by a decisive finding, whatever flags it also has
  Scenario: caught by a flag only
    Given a seeded image whose findings of its kind's check are all judge-confirms
    Then it counts as caught by a flag only, and not in the caught fraction of the code-decided kinds
  Scenario: missed
    Given a seeded image with no finding of its kind's check
    Then it counts as missed, even when another check found something
  Scenario: false alarm
    Given a clean image with a decisive finding of severity major
    Then it is a false alarm, counted once per image and listed under each check that raised one
    But a decisive minor or info finding, or a judge-confirms flag, is not one
  Scenario: primary control removed
    Then it is reported as not decidable by code without a declared primary, never as caught or missed
    And it is left out of the caught fraction
  Scenario: a planter whose own check failed
    Then the image is listed and counted neither as seeded, caught nor missed

Feature: The section of docs/ui-quality/calibration.md

  Scenario: generated
    Given the stored results, set.yaml and section 5 of the document
    When code-calibration.ts section --write runs
    Then the text between the code-calibration markers is replaced, or added at the end the first time
    And the rest of the document keeps its bytes
    And it has one row per seeded kind with Hydrogen's caught count read from section 5
    And running it again from the same results gives the same bytes
    And --check exits 4 when the document differs
  Scenario: the summary
    Then it states the caught fraction over the five code-decided kinds and the false alarms against the 0.80 line
    And it says that decision 29 and the judge's eligibility do not change

Feature: The sandbox geometry run uses the shared module

  Scenario: checks 2, 9 and 10
    Given ui/e2e/mobile/geometry.spec.ts
    Then src/browser/quality.js measures checks 2, 9 and 10
    And the scroll reset is in the spec, before the module is called, and never in the module
    And the run gives the same results with the same files under ui/e2e/known-failures/geometry/
