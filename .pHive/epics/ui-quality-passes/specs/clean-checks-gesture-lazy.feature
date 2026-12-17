# Story clean-checks-gesture-lazy (epic ui-quality-passes, step 4).
# Written from the story's acceptance criteria before implementation. AC numbers follow their order in
# stories/clean-checks-gesture-lazy.yaml. Size ids are C15's; thresholds are C9's
# (scenarios/ui-quality/thresholds.yaml); views and their checks are C1's.
# Files: ui/e2e/mobile/gesture-lazy.spec.ts, ui/e2e/known-failures/gesture-lazy/<view>.check-<5|6>.json,
# the one key lazy_distance_px in scenarios/ui-quality/thresholds.yaml.
Feature: Clean checks 5 and 6, the two time-based ones
  Check 5: at most one vertical scroll owner on a phone's first screen, and a scroll gesture that starts
  on the map or on the screenshot moves the page. Check 6: thumbnails load lazily, images far below the
  viewport are not requested on first load, and placeholders reserve their aspect ratio. Nothing is
  repaired; each failure at landing is recorded in a C8 file of family gesture-lazy.

  Background:
    Given a look sandbox instance (fixture data) started with `scripts/ui-sandbox.sh start`
    And ARIADNE_SANDBOX_STATE names its state.json
    And the spec runs through ui/playwright.sandbox.config.ts with no retries

  # ---------- registration ----------
  Scenario: One test per view, check and size, listed only in that size's project
    Given the views whose C1 entry lists check 5 or check 6
    When the spec registers its tests
    Then there is one test "<view> check-5 at <size>" for each size C9 check_sizes gives check-5 (phone, tablet)
    And one test "<view> check-6 at <size>" for each size the view's entry lists (C9 is silent on check 6)
    And each is tagged @<size>
    And each run is planned with the C8 helper when the test is registered

  # ---------- AC1: check 5, the owner count ----------
  Scenario: A vertical scroll owner is measured, not listed
    Given a page state of the view, loaded at scroll position 0
    When the spec counts vertical scroll owners on the first screen
    Then it counts the document when the page is taller than the screen: its scrolling element's scrollHeight exceeds the visual viewport's height by more than 1 px
    And it counts each element whose computed overflow-y is auto, scroll or overlay, whose scrollHeight exceeds its clientHeight by more than 1 px, and whose box intersects the first screen (the visual viewport's rectangle at load, planner decision 26)

  Scenario: On a page that overflows sideways, check 5 reads the screen, not the layout viewport
    Given a phone page at initial scale 1 with content wider than the screen, so the layout viewport grows past the 390x844 visual viewport
    When the spec counts owners and drags a finger on a plain block
    Then an inner scroll region below the screen but inside the layout viewport is not counted
    And the drag counts as moving the page, because visualViewport.pageTop changes, while window.scrollY stays 0
    And it does not count an element inside an open full-screen viewer (an open dialog element, or role="dialog" with aria-modal="true")

  Scenario: The count holds at most scroll_owners_max_phone in the phone project
    Given scroll_owners_max_phone is 1
    When a check-5 view's static page states are measured in the phone project
    Then check 5 fails at phone when any page state has more than 1 owner, naming the page state and the owners

  Scenario: A null scroll_owners_max_phone skips the phone test and lists it
    Given scroll_owners_max_phone is null
    When the phone check-5 test runs
    Then it is skipped with a null-threshold annotation naming scroll_owners_max_phone, never counted as holding

  # ---------- AC2: check 5, the gesture ----------
  Scenario Outline: A scroll gesture synthesized over CDP that starts on <start> moves the page
    Given the <view> view in the <size> project
    And a static page state that shows <start>
    When the start element is brought to the middle of the screen
    And a touch drag upward is sent over a CDP session of the page (Input.dispatchTouchEvent), starting at the centre of the start element's visible part, ending still
    Then the page's position as the screen shows it (visualViewport.pageTop; criterion 2's window.scrollY, decision 26) changes, polled with expect.poll and never awaited with a fixed sleep

    Examples:
      | view         | size   | start                                   |
      | app-graph    | phone  | the graph canvas [data-graph-canvas]    |
      | app-graph    | tablet | the graph canvas [data-graph-canvas]    |
      | state-detail | phone  | the screenshot .shot-scroll             |
      | state-detail | tablet | the screenshot .shot-scroll             |

  Scenario: A view with no map and no screenshot has nothing to start a gesture on
    Given a check-5 view none of whose static page states shows a graph canvas or a screenshot
    When its check-5 test runs at tablet, where there is no owner count
    Then the test is skipped with a nothing-measured annotation and reason, never counted as holding (decision 26)
    And at phone only the owner count is measured, with the gesture noted as having no start element

  Scenario: The two named views must offer their start element
    Given app-graph (the canvas) or state-detail (the screenshot)
    When no static page state of it shows that start element
    Then the test errors (not a check failure), so the gesture can never vanish silently

  Scenario: A gesture that leaves the page still fails check 5 at that size
    When the poll times out with visualViewport.pageTop unchanged
    Then check 5 fails at that size, naming the page state, the start element and the scroll position

  # ---------- AC3: check 6, the attribute and the reserved ratio ----------
  Scenario: Every thumbnail image carries loading="lazy"
    Given a check-6 view's static page states (images: img[data-thumb] and img[data-shot])
    When each page loads
    Then every such image has the attribute loading="lazy", else check 6 fails naming the page state and the count

  Scenario: A check-6 view with no image measured nothing
    Given a check-6 view none of whose static page states shows a check-6 image at domcontentloaded
    When its check-6 test runs
    Then the test errors (not a check failure), so check 6 can never hold with nothing measured

  Scenario: Every placeholder reserves its aspect ratio before the image arrives
    Given every image request of the page held by page.route
    When the DOM is loaded and fonts are ready, and each image's box is measured
    And the requests are released, and each image is brought into view and has decoded
    Then each image's box is not empty before the image arrives
    And its width and height after the image arrives are within 1 px of those before

  # ---------- AC4: check 6, the distance ----------
  Scenario: No image further below the viewport than lazy_distance_px is requested on first load
    Given lazy_distance_px in C9
    And a fresh load of a check-6 page state at scroll position 0, with image requests recorded until load and network idle
    When each image's top edge is measured against the viewport's bottom edge
    Then no image whose top is more than lazy_distance_px below the viewport was requested

  Scenario: A null lazy_distance_px: the distance test is skipped and listed
    Given lazy_distance_px is null
    When check 6 runs and its attribute and ratio parts hold
    Then the test is skipped with a null-threshold annotation naming lazy_distance_px, never counted as holding
    But when the attribute or ratio part fails, check 6 is judged failing under the C8 rule, with the distance noted as not measured

  # ---------- AC5: the measured margin ----------
  Scenario: lazy_distance_px is Chromium's lazy-load margin on this build
    Given this build's Chromium (Playwright 1.64.1, Chromium 156.0.8078.4)
    And a page served by page.route on a host that never reaches the network, with loading="lazy" images whose tops lie just inside and just outside lazy_distance_px below the viewport
    When the page first loads (load, then network idle)
    Then an image whose top is less than lazy_distance_px below the viewport is requested
    And one whose top is lazy_distance_px or more below it is not
    And thresholds.yaml carries the measured value, the Chromium build and the method in a comment, and no other key changes

  # ---------- AC6: stability ----------
  Scenario: Twenty runs on the loaded host give the same result
    Given one sandbox instance
    When the spec runs with --repeat-each 20
    Then each test has the same result in all 20 runs, and the load average is recorded
    But a test whose result differs is named for triage, skipped with the reason "unstable, sent to triage", and never retried until it holds

  # ---------- AC7: the C8 files ----------
  Scenario: Each failure at landing has one C8 file per view and check
    Given the failures found at landing
    Then each has one file ui/e2e/known-failures/gesture-lazy/<view>.check-5.json or <view>.check-6.json
    And no file names both checks
    And fix_story is the view's Step 6 story for check 5 (mobile-app-graph, mobile-state-detail, mobile-flow-detail, mobile-viewport-compare), for check 6 perf-screenshot-route (viewport-compare), mobile-flow-detail or mobile-state-detail, else intake
    And the sandbox run holds with the files in place

  Scenario: A stale or malformed gesture-lazy file fails the run at load, under any filter
    Given a gesture-lazy file naming a check other than check-5 or check-6, a fix_story outside that rule, a scheme, or a size where no run of that view and check is planned
    When the spec file is loaded in any project and under any --grep or --project filter
    Then loading fails before any test and names the file and the problem

  # ---------- AC8: what changes ----------
  Scenario: Only the story's files change
    When the story's changes are made
    Then npm test, npm run typecheck and the sandbox config's run each exit 0
    And no file under ui/app or ui/lib changes, and no key of thresholds.yaml but lazy_distance_px
