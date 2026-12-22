# Story a11y-motion-forced-colors: forced colours and reduced motion on the route views.
# Spec: ui/e2e/a11y-modes/modes.spec.ts, run through ui/playwright.sandbox.config.ts, desktop project
# (C15 desktop, 1440x900, a mouse), against a look instance served from the frozen seed. The views are the
# manifest's (C1) entries with kind route; each test visits every page state of its view marked clock:
# static (C16). A test is named "<view> modes.<assertion> at desktop". Forced colours are Chromium's
# emulation only.

Feature: Forced colours and reduced motion, named assertions on every route view

  Background:
    Given a look instance of the frozen seed, opened through the sandbox config's desktop project
    And the route views of the view manifest, each with its static page states

  Scenario Outline: modes.forced-colors-focus, every focusable control type keeps a focus outline
    Given forced colours are emulated on <view>
    And every fold of the main region is open, the "?" explainers excepted
    When one enabled, rendered control of each focusable type is focused from the keyboard
    Then its outline style is not none and its outline width is at least 2px
    Examples:
      | view                                  |
      | each route view listed in the manifest |

  Scenario: modes.forced-colors-marks, relative chips and score pills keep text, shape and label
    Given forced colours are emulated on a view that shows .scale-chip or .scale-pill
    When the marks render
    Then each one's visible text reads on its background at 4.5:1 or more
    And each one has a border or an outline
    And its "relative" or "score" label is in it or in its legend row

  Scenario: modes.forced-colors-badges, badges keep icon and word
    Given forced colours are emulated on a view that shows .badge
    When the badges render
    Then each badge has a word, a border or an outline, and an svg icon with a box
    And the icon draws a stroke or fill that reads on the background at 3:1 or more

  Scenario: modes.forced-colors-states, current and pressed states keep a mark that is not a fill
    Given forced colours are emulated
    When a tab, a row or an option is current, or a button is pressed
    Then it keeps an underline, an outline, a border side of 3px or more, or the system highlight

  Scenario: modes.forced-colors-axe and modes.reduced-motion-axe
    Given forced colours, then reduced motion, are emulated on a route view
    When axe runs with the WCAG 2.2 AA tags on each page state
    Then it reports zero violations in both

  Scenario: modes.reduced-motion-still, nothing moves under reduced motion
    Given reduced motion is emulated on a route view
    When the page has loaded
    Then document.getAnimations() is empty
    And it stays empty while the pointer rests on and leaves an outline button, a solid button, a row, a thumbnail, a tab and a title link
    And while an outline button, a row and a thumbnail take and lose keyboard focus

  Scenario: modes.reduced-motion-bar, the indeterminate progress bar stands still
    Given a page state that renders .job-bar .sweep (job.not-responding: a running job with no total)
    And reduced motion is emulated
    When the sweep's animations are read
    Then its computed animation name is none and getAnimations() on it is empty
    And the bar keeps role="progressbar" and its aria-valuetext
    And without the emulation the same element runs the job-sweep animation

  Scenario: a page state that does not open fails the run
    Given a page state answers with no response, a status other than 200 (404 for a not-found state) or no main#main
    When its view's test opens it
    Then the test fails; it is never skipped
