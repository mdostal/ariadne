# Story drift-measure-action: the not-measured notice of State detail and App overview shows the
# existing MeasureButton, labelled "Measure this snapshot", in place of the `ariadne measure` sentence.
# Specs: ui/e2e/app-overview.spec.ts ([drift-measure-action] block and the not-measured test) and
# ui/e2e/metric-tree.spec.ts (State detail's not-measured test). measure.spec.ts and
# states-table.spec.ts run unedited and hold every other use of the button to its present text.

Feature: Measure this snapshot from the not-measured notice

  Background:
    Given a snapshot with no scores.json

  Scenario Outline: The notice holds the Measure action
    When its <page> renders
    Then the [data-not-measured] notice starts "Not measured yet."
    And it does not contain "ariadne measure"
    And it holds [data-measure-button] whose text and accessible name are "Measure this snapshot"

    Examples:
      | page         |
      | State detail |
      | App overview |

  Scenario: Every other use of the button reads as before
    Then the States table reads "Measure" or "Re-measure" and the crawl set page "Measure set" or "Re-measure set"
    And `git grep -n 'label="Measure' -- ui/app` lists only the State detail and App overview pages

  Scenario: Pressing the button sends one guarded write
    When the button is pressed on either page
    Then one same-origin POST goes to /api/measure with Content-Type application/json and body {"id": "<snapshot id>"}
    And the answer is {ok: true, jobId}
    And no other write request is sent, and nothing under ui/app/api or ui/proxy.ts changed

  Scenario: Job states appear inline (brief rule f)
    When the job is queued, running, done or failed
    Then JobProgress shows Queued, Running with progress, Done, or the designed error title and message
    And an "Open job page" link is shown
    And no error.message, stderr or stack trace is shown
    And on done the page refreshes and the notice is gone

  Scenario: An active job at render
    Given an active measure job for the snapshot
    When either page loads
    Then the button is focusable and aria-disabled="true" and the job's progress is shown

  Scenario: Accessibility
    Then axe finds zero violations on both pages, idle and with a job running, in light and dark

  Scenario: Guards unchanged
    Then unknown and malformed ids of both routes are 404
    And the xss-fixture overview still shows [data-not-measured] and runs no script
