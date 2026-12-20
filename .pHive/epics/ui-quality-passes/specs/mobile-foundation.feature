# Story mobile-foundation (epic ui-quality-passes, step 6, wave 1).
# Written from the story's acceptance criteria and the mobile addendum's shell assertions. AC numbers follow
# their order in stories/mobile-foundation.yaml. Size ids are C15's (scenarios/ui-quality/sizes.yaml).
# Files: ui/app/globals.css, the shared components' stylesheets, states-table.css, flows.css,
# scenarios/ui-quality/thresholds.yaml, ui/e2e/known-failures/geometry/*.json, ui/e2e/mobile/shell.spec.ts.
# The UI was redesigned (pass 3) after the addendum: one Back link stands for the breadcrumb, the Jobs tab
# carries the running count (no running badge), and the header is labelled with a bottom bar from 421 to
# 760 px. The scenarios name today's elements where the addendum's are gone.
Feature: The phone foundation: target sizes on touch, shared phone patterns, and the shell assertions
  Every control that stands alone is at least 44 x 44 px with 8 px to its neighbour wherever the screen is
  720 px or narrower or the pointer is coarse. Phone layouts stay keyed on width alone. The view stories
  of the next wave build their phone markup from shared classes in globals.css.

  Background:
    Given a look instance started with `scripts/ui-sandbox.sh start` from a build of the story's tip
    And ARIADNE_SANDBOX_STATE names its state.json

  # ---------- AC1: the target-size condition ----------
  Scenario: Target sizes sit under the pointer rule, layout under width only
    When globals.css and the shared components' stylesheets are read
    Then every 2.75rem min-height or min-width on a control sits under `(max-width: 720px), (pointer: coarse)`
    And grid columns, margins and stacking stay under width-only conditions

  # ---------- AC2, AC3: checks 2 and 3 ----------
  Scenario Outline: Checks 2 and 3 hold on the 15 route views
    When geometry.spec.ts runs check <check> in the <size> project
    Then it holds on every route view, apart from a view whose own controls a view story owns
    And that view's known-failure file stays and names the view story

    Examples:
      | check | size             |
      | 2     | phone            |
      | 2     | tablet           |
      | 2     | tablet-landscape |
      | 3     | phone            |
      | 3     | tablet           |

  Scenario: A moved small-text rule takes the C9 floor
    Given `.th-note` moves from flows.css to globals.css
    Then its font size is at least text_min_rem (0.75rem)

  # ---------- AC4: check 11 ----------
  Scenario: Views still over the chrome limit are listed
    When check 11 runs at phone on the 15 route views
    Then each view still failing has a known-failure file naming its view story or intake
    And the story report lists it

  # ---------- AC5: touch sizes for links ----------
  Scenario Outline: Links have a touch size
    When <link> is measured at phone and tablet
    Then a standalone link is at least 44 x 44 px with 8 px to its neighbour
    And a link inside a sentence is at least 24 px (C9 inline-link)

    Examples:
      | link                                       |
      | the Back link (pass 3's breadcrumb)        |
      | the Jobs tab with its count (the badge)    |
      | a set link in a list row                   |
      | a link inside a notice                     |

  # ---------- AC6, AC7, AC8: shared phone patterns ----------
  Scenario: Card and sort-select classes are shared
    When globals.css is read
    Then one section, headed by a comment listing each class and its use, holds the card and sort-select rules
    And no per-view stylesheet holds a card or sort-select rule

  Scenario: The context bar is the View options disclosure
    Given the addendum chose the "View options" disclosure
    Then its classes exist in globals.css
    And at 721 px and wider the disclosure lays out as if absent
    And the story report tells mobile-states-table, mobile-flows-table and mobile-viewport-compare to adopt the markup

  Scenario: A wide table shows the static edge hint
    When a `.table-scroll` region holds a table wider than itself at phone or tablet
    Then the region shows the edge hint from background layers, and a table that fits shows none
    And the hint has no transition and no animation

  # ---------- AC9: the move ----------
  Scenario: No cross-page rule is left in the two per-view stylesheets
    When each selector left in states-table.css and flows.css is searched for under ui/app
    Then it is used only by its own page
    And the moved rules sit in globals.css with the same declarations
    And no page.tsx is in the diff

  # ---------- AC10: desktop unchanged ----------
  Scenario: Desktop captures match the baseline
    When the 15 route views are captured at desktop on the baseline build and on the story's tip
    Then the images that differ are exactly those the story report lists, each with its reason

  # ---------- AC11: thresholds ----------
  Scenario: thresholds.yaml takes the addendum's values
    When scenarios/ui-quality/thresholds.yaml is parsed
    Then schema is 1 and source is mobile-addendum
    And the known-failure files are re-recorded in the same change
    And the sandbox run fails neither on a check that holds while its file exists nor on a failing check with no file

  # ---------- AC12: the shell assertions ----------
  Scenario: shell.spec.ts asserts the addendum's named shell assertions
    When ui/e2e/mobile/shell.spec.ts runs in the phone, tablet and half-window projects
    Then each test title carries the assertion's name
    And every test holds

  # ---------- AC13: the gate ----------
  Scenario: The gate holds
    When typecheck, the unit tests the story touches, the guard tests and the sandbox suites run
    Then each exits 0
    And the motion guard finds no transition, animation or smooth scrolling the story added
