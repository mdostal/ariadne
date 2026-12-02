# Story viewer-guide-checks (epic ui-quality-passes, step 4).
# Written from the story's acceptance criteria before implementation. AC numbers follow their order in
# stories/viewer-guide-checks.yaml. Sizes are C15 ids: desktop-suite is 1280x720 with a mouse, phone is
# 390x844 at scale 2 with touch, reflow is 320x844 at scale 2 with touch.
# Tests: test/chart-site-quality.test.ts, test/guide-client-quality.test.ts; reader: test/known-failures.ts.
# Known-failure files: ui/e2e/known-failures/viewer-guide/<view>.<check-id>.json (contract C8).
Feature: Axe, size and reduced-motion checks for the chart viewer and the guide client
  The chart viewer (graph and table views) and the guide card get deterministic checks under
  `npm test`. Every check that fails at landing is recorded in a C8 file naming the story that will
  fix it. Nothing under src/ changes.

  Background:
    Given a chart site built with buildSite from two synthetic runs made with test/chart-helpers.ts,
      one with a measures.json that holds a flow named "help"
    And a host page served on 127.0.0.1 that has the controls guideGraph recorded on its home screen
    And the guide client bundle served beside it

  # ---------- AC1: axe on the viewer ----------
  Scenario Outline: Axe scan of a viewer view
    Given the viewer opened from file:// at <size> size with the colour scheme <scheme> emulated
    And the <view> is showing (the graph with a node's details panel open, or the table)
    When @axe-core/playwright scans the page with the tags wcag2a, wcag2aa, wcag21a, wcag21aa and wcag22aa
    Then it reports zero violations
    Or a C8 file viewer-guide/<view>.viewer.axe.json lists <size> and a scheme of null or <scheme>

    Examples:
      | view         | size          | scheme |
      | viewer-graph | desktop-suite | light  |
      | viewer-graph | desktop-suite | dark   |
      | viewer-graph | phone         | light  |
      | viewer-graph | phone         | dark   |
      | viewer-table | desktop-suite | light  |
      | viewer-table | desktop-suite | dark   |
      | viewer-table | phone         | light  |
      | viewer-table | phone         | dark   |

  Scenario: The theme really follows the emulated colour scheme
    Given the viewer opened with the colour scheme dark emulated
    Then the html element has data-theme "dark"
    And with light emulated it has data-theme "light"

  # ---------- AC2: target size on the viewer ----------
  Scenario Outline: Every viewer control is at least 44x44 at phone size
    Given the viewer at phone size with the filters opened
    And the <view> is showing
    When every visible button, link, select, text or number input, chip (the label that is a checkbox's
      hit area), element with a button or option role and element in the tab order (the sortable table
      headers among them) is measured, the close button and the panel's route link included
    Then each is at least 44px wide and 44px high
    Or a C8 file viewer-guide/<view>.check-2.json lists phone

    Examples:
      | view         |
      | viewer-graph |
      | viewer-table |

  # ---------- AC3: check 3 on the viewer ----------
  Scenario Outline: No viewer text under 0.75rem
    Given the viewer at <size> size
    And the <view> is showing (the graph with a node's panel open, so its tags render)
    When the computed font size of every visible element that holds text is read
    Then none is under 0.75 times the root font size
    But at landing this fails on the legend (11px, 10px on a phone), the tags (11px) and the footer (11px)
    And that failure is recorded in viewer-guide/<view>.check-3.json naming viewer-fixes

    Examples:
      | view         | size          |
      | viewer-graph | desktop-suite |
      | viewer-graph | phone         |
      | viewer-table | desktop-suite |
      | viewer-table | phone         |

  # ---------- AC4: reduced motion ----------
  Scenario: The viewer runs no animation under reduced motion
    Given the viewer at desktop-suite size in a context with reduced motion emulated
    And cy.animate, cy.animation and the collection's animate and animation wrapped to record each
      animation's duration, and cy.animated() and every element's animated() sampled on every frame
    When a node is found by search and opened (it is selected and centred)
    And the flow "help" is chosen from the Flows panel (the graph fits the flow)
    Then the node is selected and the flow is highlighted
    And no recorded animation has a duration above zero (one with no duration counts as Cytoscape's
      default, which is above zero)
    And nothing is animating on the frame after either action, nor on two frames in a row at any point
    Or viewer-guide/viewer-graph.viewer.reduced-motion.json lists desktop-suite

  Scenario: The reduced-motion check catches a viewer that animates another way
    Given a scratch copy of the site whose viewer.js starts both animations with
      cy.animation({..., duration: 250}).play() instead of cy.animate
    When the same actions run under reduced motion
    Then the recorder sees two cy.animation calls at 250 ms, the frame sampler sees motion on its own,
      and the check fails with an assertion error

  Scenario: The guide card has no transition under reduced motion
    Given the guide card shown on the host page at phone size with reduced motion emulated
    When the computed transition durations of the ring and the card are read
    Then every duration of both is zero
    Or viewer-guide/guide-card.guide.reduced-motion.json lists phone

  # ---------- AC5: the guide card ----------
  Scenario: The Stop control has a 44x44 hit area
    Given the guide card on the host page at phone size
    When the Stop button is measured
    Then it is at least 44px wide and 44px high
    Or viewer-guide/guide-card.check-2.json lists phone

  Scenario: The Stop control shows a visible focus style
    Given the guide card on the host page at phone size
    When the Stop button is reached with the Tab key
    Then it is the focused element and matches :focus-visible
    And its computed outline is drawn (style not none, width at least 1px, colour not transparent),
      or its box shadow, border colour or background differs from the unfocused button
    Or viewer-guide/guide-card.guide.stop-focus.json lists phone

  Scenario: The Stop control shows its own focus style when the host page removes outlines
    Given the guide card on a host page whose stylesheet has ":focus { outline: none }", at phone size
    When the Stop button is reached with the Tab key
    Then it shows a visible focus style as above
    But at landing it shows none, recorded in viewer-guide/guide-card.guide.stop-focus-reset.json naming guide-fixes

  Scenario Outline: The card lies inside the viewport
    Given the guide card on the host page at <size> size (<width> wide)
    When the card's box is read after it is placed
    Then its left and top are at least 0 and its right and bottom are at most the viewport's width and height
    Or viewer-guide/guide-card.guide.card-width.json lists <size>

    Examples:
      | size  | width |
      | phone | 390   |
      | reflow| 320   |

  Scenario Outline: Axe scan of the guide card
    Given the guide card on the host page at phone size with the colour scheme <scheme> emulated
    When @axe-core/playwright scans the card and its ring with the same tags as the viewer
    Then it reports zero violations
    Or viewer-guide/guide-card.guide.axe.json lists phone and a scheme of null or <scheme>

    Examples:
      | scheme |
      | light  |
      | dark   |

  # ---------- AC6: the recorded failures ----------
  Scenario: Each failure found at landing has exactly one C8 file
    Given the checks above run at landing
    Then each failing view and check has one file ui/e2e/known-failures/viewer-guide/<view>.<check-id>.json
    And it has schema 1, family viewer-guide, view one of viewer-graph, viewer-table and guide-card,
      the check id of its file name, the sizes where it fails, a scheme, fix_story viewer-fixes (viewer)
      or guide-fixes (guide card), the date recorded and a note naming what fails
    And no other file is in that folder

  Scenario: No known-failure file is stale, whatever subset of tests runs
    Given each test file plans the (view, check, size, scheme) runs of its checks as it registers them
    When the first test of the file starts, under any --test-name-pattern
    Then every file of the views it owns is covered by a planned run at every size it lists, in its scheme
    And a file in viewer-guide for any view but viewer-graph, viewer-table and guide-card is rejected

  Scenario: Only an assertion failure is a check failing
    Given a check whose known-failure file exists
    When the check throws an error that is not an assertion failure (an axe crash, a closed page)
    Then the error is rethrown and the test fails, file or no file
    And the axe scans run outside the check, which only asserts their result

  Scenario: No request leaves the host
    Given every browser context of both files
    When a request is made to anything but file:, data:, blob: or http://127.0.0.1
    Then it is aborted and the test fails, naming it

  # ---------- AC7: the C8 rule for node:test ----------
  Scenario: A check that fails with its file present passes
    Given a temporary folder with viewer-guide/viewer-graph.check-3.json listing phone
    When check-3 on viewer-graph fails at phone
    Then the test passes and notes the expected failure

  Scenario: A check that holds with its file present fails and names the file
    Given the same temporary folder
    When check-3 on viewer-graph holds at phone
    Then the test fails with a message that names viewer-graph.check-3.json and says to delete it

  Scenario: A check that fails with no file fails
    Given a temporary folder with no file for viewer-table check-3
    When check-3 on viewer-table fails at phone
    Then the test fails with the check's own error

  Scenario: A file outside its sizes or scheme does not excuse a failure
    Given viewer-graph.viewer.axe.json listing phone and scheme dark
    When the axe check fails at phone in light, or at desktop-suite in dark
    Then the test fails

  Scenario: The reader rejects a malformed file
    When a file has an unknown schema, an unknown key, a missing key, a size that is not a C15 id,
      a family other than its folder's, or a name other than <view>.<check>.json
    Then reading the folder fails and names the file

  # ---------- AC8: the run ----------
  Scenario: The suites hold and nothing else changed
    When `scripts/env.sh npm test` and `scripts/env.sh npm run typecheck` finish
    Then both exit 0
    And test/chart-site.test.ts and test/guide-client.test.ts pass unchanged
    And outside .pHive the change is the three new files under test/ and ui/e2e/known-failures/viewer-guide/
    And nothing under src/ changed
