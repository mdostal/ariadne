# Story clean-checks-geometry (epic ui-quality-passes, step 4).
# Written from the story's acceptance criteria before implementation. AC numbers follow their order in
# stories/clean-checks-geometry.yaml. Size ids are C15's (scenarios/ui-quality/sizes.yaml); every
# threshold is named by its C9 key (scenarios/ui-quality/thresholds.yaml), never by its value.
# File: ui/e2e/mobile/geometry.spec.ts. Known-failure files: ui/e2e/known-failures/geometry/<view>.<check-id>.json.
Feature: Clean checks 2, 3, 4, 9, 10 and 11 as geometry assertions on every view
  ui/e2e/mobile/geometry.spec.ts walks the view manifest (C1) through the loader and runs each check a
  view's entry lists, at the sizes C9 gives for it, against a sandbox instance served from the frozen
  seed. Every number comes from C9. Each failure at landing is recorded in a C8 file of family
  geometry naming its fix story; nothing is repaired.

  Background:
    Given a look instance started with `scripts/ui-sandbox.sh start --build <sha> --mode look`
    And ARIADNE_SANDBOX_STATE names its state.json
    And the spec runs through ui/playwright.sandbox.config.ts
    And each test visits every page state of the entry whose seed-index entry is clock: static

  # ---------- which tests exist (AC9, AC11) ----------
  Scenario: One named test per view, check and size, never per colour scheme
    When the sandbox config lists the geometry tests
    Then each test is titled "<view> check-<n> at <size>" and tagged @<size>
    And it is listed only in the project of that size
    And check 2, 9, 10 and 11 tests exist at C9 check_sizes for that check
    And check 3 tests exist at every size the view's entry lists
    And check 4 tests exist at the size ids that are keys of sticky_max_fraction (phone, tablet)
    And no test title or project names a colour scheme, and the page is not switched to dark

  Scenario: A check runs only on a view whose entry lists it
    Given a view whose entry does not list check 4 (home)
    When the geometry tests are listed
    Then no "home check-4" test exists

  Scenario: The spec holds no threshold number
    When ui/e2e/mobile/geometry.spec.ts is searched for the values of target_min_px, target_gap_px,
      text_min_rem, control_text_min_px_touch, sticky_max_fraction, chrome_max_fraction_phone and
      exception_rules.inline-link.min_px
    Then none of them appears as a literal
    And each is read from thresholds.yaml through ui/e2e/mobile/inputs.ts

  Scenario: A null threshold skips the test and lists it
    Given a threshold a check needs is null in thresholds.yaml
    When that check's test runs
    Then it is skipped with a null-threshold annotation naming the threshold
    And it never counts as holding, and no C8 file is satisfied by it

  Scenario: A view the instance does not serve is skipped and named
    Given the state file's viewer_url or guide_host_url is null
    When a geometry test of viewer-graph, viewer-table or guide-card runs
    Then it is skipped with a not-served annotation and never counts as holding

  # ---------- check 2: target size and gap (AC1) ----------
  Scenario: Check 2 measures every standalone control at target_min_px
    Given a view whose entry lists check 2
    When geometry.spec.ts runs in the phone, tablet and tablet-landscape projects
    Then every rendered standalone control (a[href], button, input, select, textarea, summary, or an
      element with an interactive role, that is not an inline link and not excepted for the view)
      measures at least target_min_px in width and in height
    And a checkbox or radio inside a label is measured by its label's box
    And every two standalone controls whose visible boxes are not nested are at least target_gap_px apart

  # ---------- check 2: the inline-link rule (AC2) ----------
  Scenario: An inline link takes the inline-link minimum
    Given an anchor whose computed display is inline
    And its nearest block ancestor holds other text (a letter or a digit outside every control)
    When check 2 measures it
    Then it must measure at least exception_rules.inline-link.min_px in width and in height
    And it is not held to target_min_px nor counted for target_gap_px

  Scenario: The inline-link rule is defined once and listed nowhere per view
    When the spec's source is searched
    Then the inline-link rule is one function, used by check 2 only
    And no file under scenarios/ui-quality/views/ lists an inline-link exception

  Scenario: A link alone in its block is a standalone control
    Given an anchor with display inline that is the only text of its table cell
    When check 2 measures it
    Then it is held to target_min_px

  # ---------- check 2: the equivalent exception (AC3) ----------
  Scenario: An equivalent exception measures its mirror in place of its targets
    Given the C1 exception {check: 2, selector: ".ov-box", rule: equivalent, mirror: ".items-scroll .item-ref"} of state-detail
    When check 2 runs on state-detail
    Then no control matching .ov-box (or inside it) is measured
    And every control matching .items-scroll .item-ref is measured at target_min_px

  Scenario: The canvas of the graph is excepted the same way
    Given the C1 exception {check: 2, selector: ".graph-canvas", rule: equivalent, mirror: ".graph-items .graph-item"} of app-graph
    When check 2 runs on app-graph
    Then nothing inside .graph-canvas is measured
    And every control matching .graph-items .graph-item is measured at target_min_px

  Scenario: An equivalent exception whose mirror is missing fails
    Given a page state where the excepted selector matches a rendered element
    And the mirror selector matches no rendered control
    When check 2 runs
    Then the check fails and names the missing mirror

  Scenario: Only the equivalent rule excepts targets
    Given a C1 exception whose rule is not equivalent, or whose check is not 2
    When check 2 runs
    Then the exception excepts nothing in check 2

  # ---------- check 3: text and control text size (AC4) ----------
  Scenario: Check 3 finds no text under text_min_rem
    Given a view whose entry lists check 3
    When the spec reads the computed font size of the parent of every rendered, non-blank text node
    Then none is under text_min_rem times the root element's computed font size

  Scenario: Check 3 finds no small form control on touch
    Given a touch project (C15 touch: true: phone, tablet)
    When the spec reads the computed font size of every rendered text-entry input, select and textarea
    Then none is under control_text_min_px_touch
    And in a project with a mouse (desktop, half-window) the form-control rule is not applied

  Scenario: The 0.7rem metric-tree header is an expected failure
    Given metric-tree.css:53 sets .mt-table th to 0.7rem
    When check 3 runs on a view that renders the metric tree
    Then the check fails, and a C8 file records it

  # ---------- check 4: sticky columns (AC5) ----------
  Scenario: Check 4 finds no sticky column on a phone
    Given a view whose entry lists check 4
    When the spec runs in the phone project
    Then no rendered element with computed position sticky and a set left or right is found
      (sticky_max_fraction.phone is 0: any width is over it)

  Scenario: Check 4 bounds the sticky column on a tablet
    Given a view whose entry lists check 4
    When the spec runs in the tablet project
    Then the horizontal extent of the sticky cells of each table takes at most
      sticky_max_fraction.tablet of the viewport width

  # ---------- check 9: no overlapping controls (AC6) ----------
  Scenario: Check 9 finds no two overlapping controls
    Given a view whose entry lists check 9
    When the spec runs in the phone, tablet and half-window projects, at scroll position 0
    Then no two interactive elements that are not nested have visible boxes that overlap
    And a box is clipped to every ancestor that clips its overflow before it is compared

  Scenario: Overlay boxes are exempt from check 9
    Given state-detail renders .ov-box buttons over the screenshot, nested inside one another
    When check 9 runs
    Then no .ov-box element takes part in any compared pair

  Scenario: Sticky headers are measured at scroll position 0
    Given a sticky header that covers content once the page scrolls
    When check 9 runs
    Then the window and every scroll container are at position 0
    And the header is compared in its flow position only

  # ---------- check 10: no clipped text without a way to read it (AC7) ----------
  Scenario: Check 10 finds no clipped text on touch
    Given a view whose entry lists check 10
    When the spec runs in the phone and tablet projects
    Then no element that clips its overflow (overflow hidden or clip) cuts off any of its text
    And a title attribute does not excuse a clipped text there (no hover with a coarse pointer)

  Scenario: Check 10 accepts a title at half-window
    Given the half-window project (a fine pointer)
    And an element whose text is clipped
    When the nearest element carrying a title on the text's path holds the element's full text
    Then that clipped text passes
    And without such a title it fails

  Scenario: Visually hidden text is not clipped text
    Given a screen-reader-only element (one CSS pixel or less in each direction)
    When check 10 runs
    Then it is not reported

  # ---------- check 11: chrome above the primary content (AC8) ----------
  Scenario: Check 11 bounds the chrome above the primary content
    Given a view whose entry lists check 11
    When the spec runs in the phone project at scroll position 0
    Then the top of the first rendered element matching the entry's primary selector
      (or, where none matches, of #main, manifest.ts PRIMARY_FALLBACK) is at most
      chrome_max_fraction_phone of the viewport height from the top of the page

  # ---------- the C8 rule (AC10) ----------
  Scenario: A failing check with a C8 file holds
    Given ui/e2e/known-failures/geometry/<view>.<check-id>.json lists the size, family geometry, scheme null
    When the check fails there
    Then the test passes and carries a known-failure annotation naming the file

  Scenario: A holding check with a C8 file fails the run
    Given a C8 file of family geometry that lists a size
    When the check holds at that size
    Then the test fails and names the file to delete

  Scenario: A failing check with no C8 file fails the run
    Given no C8 file for a view and check
    When the check fails
    Then the test fails, naming the missing file

  Scenario: Deleting any one C8 file makes the run fail
    Given the sandbox run holds with every geometry C8 file in place
    When any one of them is removed and the run is repeated
    Then the run fails on that view and check

  Scenario: A stale or malformed geometry file fails at load, under any filter
    Given a geometry C8 file that lists a size where no check of its view runs, names a check the
      spec does not run, sets a scheme, or names a fix story outside Step 6 and intake
    When the spec file is loaded, in any project and under any --grep or --project filter
    Then loading fails before any test and names the file and the reason

  Scenario: Every failure at landing has one C8 file
    Given the first sandbox run with no geometry files
    When each failing view and check is recorded
    Then there is one file <view>.<check-id>.json per failing view and check, listing every size it fails
      at, with family geometry, scheme null, the date, a note and a fix_story: mobile-foundation for
      check 2 and 3 failures on shared controls, the view's own Step 6 story for app-graph,
      state-detail, states-table, flows-table, viewport-compare and flow-detail, and intake otherwise

  # ---------- scope (AC12) ----------
  Scenario: The story touches only its own files
    When the story's changes are listed with git status --porcelain
    Then only ui/e2e/mobile/geometry.spec.ts and files under ui/e2e/known-failures/geometry/ appear
    And no run writes under ui/ (output goes to $TMPDIR/ariadne-ui-sandbox-results)
    And scripts/env.sh npm test, scripts/env.sh npm run typecheck and the sandbox run each exit 0
