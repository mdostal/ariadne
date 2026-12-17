# Story a11y-keyboard-specs: keyboard assertions for the seven views that lack them.
# Seven new files under ui/e2e/keyboard/, run in the existing config (ui/playwright.config.ts, the
# chromium project, 1280x720 with a mouse: C15 size desktop-suite). The seven existing specs of the same
# names are not edited. Failures are recorded, not repaired: one C8 file per view and test id under
# ui/e2e/known-failures/keyboard/, applied by ui/e2e/mobile/known-failures.ts.
#
# Test ids (the C8 `check`): keyboard.tab-order, keyboard.focus-visible, keyboard.no-trap,
# keyboard.focus-after-action. A test is named "<view> <test id>: <what it asserts>".
#
# Runs, by spec file and C1 view (ui/e2e/keyboard/keyboard.ts KEYBOARD_RUNS):
#   states-table.spec.ts      states-table        the table fixture set's desktop member, ?scope=page
#   flows.spec.ts             flows-table         /sets/flw…/flows
#   viewport-compare.spec.ts  viewport-compare    the several-matches state (desktop "/b"), curves none
#   app-overview.spec.ts      app-overview        the overview fixture's desktop member, curves none
#   crawl-sets.spec.ts        home, set           '/' and set A's page (set: three test ids; its write is
#                                                 the Measure set write, owned by measure.spec.ts)
#   engine-ab.spec.ts         flow-detail         /sets/flw…/flows/publish-campaign (engine A and B)
#   measure.spec.ts           states-table, set   a stale snapshot's table (Re-measure) and set B's page
#                                                 (Measure set); states-table: three test ids, since its
#                                                 focus-after-action run is the sort's (one C8 file per
#                                                 view and test id); the Re-measure write is asserted in a
#                                                 plain test beside it; set: focus-after-action is Cancel
#                                                 only, and Measure set is a plain test beside it

Feature: Keyboard use of the seven views, asserted in Playwright, failures recorded in C8 files

  Background:
    Given the existing browser suite's server, fixtures and chromium project at 1280x720
    And each keyboard spec has written its sibling's fixture set in beforeAll
    And the C8 files of family keyboard have been read and validated when the spec file loads

  # ---------- criterion 1: keyboard.tab-order ----------

  Scenario Outline: Tab from the top reaches every control in reading order
    Given the <view> page <page> freshly opened, focus on the document
    When the spec lists the interactive controls in document order
    Then the list equals the one the spec writes down for <page>, as `<role> "<name>"` entries
    When Tab is pressed once per control
    Then press k focuses control k of that list, and every control is reached once

    Examples:
      | view             | page                                   |
      | states-table     | the table set's desktop member         |
      | flows-table      | the flw set's Flows table              |
      | viewport-compare | the several-matches compare state      |
      | app-overview     | the overview set's desktop member      |
      | home             | '/'                                    |
      | set              | set A's page                           |
      | flow-detail      | the publish-campaign flow              |
      | states-table     | the stale snapshot's table (measure)   |
      | set              | set B's page (measure)                 |

  Scenario: A control counts once, as a Tab stop
    Given a link with href, a button, an input other than hidden, a select, a textarea, a details' first
      summary, or any element with tabindex 0 or more
    When it is enabled, rendered, not inert and not inside a closed details
    Then it is a control of the page
    And of a radio group only the checked radio (else the first) is listed, since Tab stops once per group

  Scenario Outline: Each control is activated by the key its role requires
    Given every event is stopped at the window in the capture phase and every click and submit is
      prevented, so the page neither navigates nor writes
    When <key> is pressed on a focused <role>
    Then <effect>

    Examples:
      | role                 | key                 | effect                                       |
      | link                 | Enter               | a click is dispatched on it                  |
      | button               | Enter, then Space   | a click is dispatched on it for each key     |
      | summary              | Enter, then Space   | a click is dispatched on it for each key     |
      | checkbox             | Space               | a click is dispatched on it                  |
      | radio group's stop   | ArrowDown           | a click is dispatched on a radio of its group|
      | text field           | a typed character   | its value changes                            |
      | scroll region        | ArrowRight, ArrowDown | it scrolls along each axis it overflows    |

  Scenario: Controls the browser operates, and focus stops that are not controls
    Given a combobox
    Then it is a native select (its list is the browser's, outside the page, so its keys are not simulated)
    Given a focusable element that is not a control
    Then it is a labelled region or group (a scroll region); one that fits has nothing to scroll and
      passes, and anything else that takes focus fails as a stray Tab stop

  # ---------- criterion 2: keyboard.focus-visible ----------

  Scenario Outline: Every control Tab reaches shows an outline
    Given the <view> page <page> walked with Tab from the top
    When the computed style of each focused control is read
    Then its outline-style is not none and its outline-width is above 0

    Examples:
      | view             | page                                   |
      | states-table     | the table set's desktop member         |
      | flows-table      | the flw set's Flows table              |
      | viewport-compare | the several-matches compare state      |
      | app-overview     | the overview set's desktop member      |
      | home             | '/'                                    |
      | set              | set A's page                           |
      | flow-detail      | the publish-campaign flow              |
      | states-table     | the stale snapshot's table (measure)   |
      | set              | set B's page (measure)                 |

  # ---------- criterion 3: keyboard.no-trap ----------

  Scenario Outline: No keyboard trap
    Given the <view> page <page> walked with Tab from the top to the last control
    When Tab is pressed once more
    Then focus leaves the page content (the document body holds it)
    And the next Tab focuses the first control
    When Shift+Tab is pressed on the first control
    Then focus leaves the page content
    And the next Shift+Tab focuses the last control, and further presses walk the list in reverse
    And on no press, forward or back, does a control keep focus it already had

    Examples:
      | view             | page                                   |
      | states-table     | the table set's desktop member         |
      | flows-table      | the flw set's Flows table              |
      | viewport-compare | the several-matches compare state      |
      | app-overview     | the overview set's desktop member      |
      | home             | '/'                                    |
      | set              | set A's page                           |
      | flow-detail      | the publish-campaign flow              |
      | states-table     | the stale snapshot's table (measure)   |
      | set              | set B's page (measure)                 |

  # ---------- criterion 4: keyboard.focus-after-action (the target is named in the test title) ----------

  Scenario: States table sort
    Given the table set's desktop member with focus moved by Tab to the items.controls sort button
    When Enter is pressed and the sorted table has loaded
    Then focus is on the items.controls column's sort button

  Scenario: Flows table sort
    Given the flw Flows table with focus moved by Tab to the path.steps sort button
    When Enter is pressed and the sorted table has loaded
    Then focus is on the path.steps column's sort button

  Scenario: Viewport compare pick (a page change)
    Given the several-matches compare state with focus moved by Tab to the tablet column's chooser button
    When Enter opens the chooser, Tab reaches the second same-route state and Enter picks it
    Then the URL carries pick.<tablet snapshot>=<state>
    And focus is on the tablet column's chooser button

  Scenario: App overview per-viewport change (a page change)
    Given the overview set's desktop member with focus moved by Tab to the "Per viewport" checkbox
    When Space ticks it and Enter on its form's Apply button reloads the view with per=viewport
    Then focus is on that Apply button

  Scenario: Flow detail member change (a page change)
    Given the publish-campaign flow on the desktop member with focus moved by Tab to the tablet tab
    When Enter is pressed and the tablet member's detail has loaded
    Then focus is on the tablet tab

  Scenario: '/' owes no focus target (a structural guard)
    Given '/'
    Then every control in its document-order list is a link or a scroll region and main holds no form
    # A control that sorts, pages or writes fails this test until a target is stated for it.

  Scenario: Re-measure on a stale table (a write; a plain assertion, not a C8 run)
    Given the stale snapshot's table with focus moved by Tab to Re-measure and a stub job planned to end done
    When Enter is pressed and the job is shown
    Then focus is on the Re-measure button
    When the job ends and the table refreshes
    Then focus is still on the Re-measure button

  Scenario: Measure set on set B's page (a write; a plain assertion, not a C8 run)
    Given set B's page with focus moved by Tab to Measure set and a stub job planned to run long
    When Enter is pressed and the job is shown
    Then focus is on the Measure set button
    # Review finding 3: kept out of set keyboard.focus-after-action, whose C8 file expects Cancel to
    # fail, so a regression here fails the run whatever the files say.

  Scenario: Cancel on set B's page (a write; set keyboard.focus-after-action)
    Given set B's page with a Measure set job started by Enter and shown
    When Tab reaches the job's Cancel button and Enter is pressed, and the job reads Cancelled
    Then focus is on the Run again button

  # ---------- the C8 rule (ui/e2e/mobile/known-failures.ts) ----------

  Scenario: A failing check with its known-failure file holds
    Given ui/e2e/known-failures/keyboard/<view>.<test id>.json with family keyboard, a C1 view, sizes
      [desktop-suite], scheme null and a fix_story that is a Step 6 story or intake
    When the check fails
    Then the test passes with a known-failure annotation naming the file

  Scenario: A held check with its file present fails the run
    Given a keyboard C8 file for a view and test id
    When that check holds
    Then the test fails and names the file to delete

  Scenario: A failing check with no file fails the run
    Given no keyboard C8 file for a view and test id
    When that check fails
    Then the test fails with the measured problems

  Scenario: A stale or malformed file fails the spec's load under any filter
    Given a keyboard C8 file whose test id, view, size, scheme or fix_story is not one the keyboard
      specs run, or whose run no keyboard spec plans
    When any keyboard spec file loads, whatever --grep or --project is given
    Then the load fails naming the file and the rule it breaks

  Scenario: Only a measured failure counts as the check failing
    Given a timeout, a navigation error or a crashed page during a check
    Then the test fails whatever the files say

  Scenario: A tab-order run whose controls change between two loads measured nothing
    Given the controls listed on the walk's load differ from those on the activation load
    Then activation is not measured, the error is not a check failure
    And the test fails whatever the files say, even with a keyboard.tab-order C8 file present

  # ---------- placement ----------

  Scenario: The keyboard specs are part of the existing suite
    When `scripts/env.sh npm --prefix ui run test:e2e -- --list` runs
    Then the tests under ui/e2e/keyboard/ are listed in the chromium project (1280x720)
    And `git diff --stat` shows no change to the seven existing specs of the same names
    And each keyboard spec removes the fixture set it wrote, leaving the runs root as it found it
