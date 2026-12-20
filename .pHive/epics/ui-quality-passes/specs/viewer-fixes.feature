# Story viewer-fixes (epic ui-quality-passes, step 6). Written from the story's acceptance criteria.
# Tests: test/chart-site-quality.test.ts (with test/chart-site.test.ts and test/chart.test.ts unchanged).
# Sizes are C15 ids: desktop-suite 1280x720 mouse; phone 390x844 touch; tablet and tablet-landscape touch.
Feature: Chart viewer fixes: a neutral digest-score ramp, type and target sizes, reduced motion, Pantheon tokens

  Background:
    Given a chart site built with buildSite from two synthetic runs, one with a flow named "help"

  Scenario Outline: The digest score takes the addendum's neutral ramp in the graph, legend and exports
    Given the viewer opened at desktop-suite in the <scheme> colour scheme
    Then every screen node is filled with the <scheme> step of its score's bin
    And the legend reads "digest score (uncalibrated)" followed by one swatch per step
    And a build-time-computed score keeps its suffix after the label
    And the exported SVG and the exported PNG use the same steps
    Examples:
      | scheme |
      | light  |
      | dark   |

  Scenario: The ramp is the addendum's and in neither rule (a) palette
    When PALETTE.bins is read for light and dark
    Then it equals the mobile addendum's ten values
    And none is a --relative-q or --score- value of ui/app/globals.css
    And no old blue value is left in src/viewer

  Scenario: The static SVG
    When svg/<snapshotId>.svg is read
    Then its legend names "digest score (uncalibrated)", its fills are light ramp steps, and the legend fits

  Scenario: Text sizes (check 3)
    Given the graph and table views at desktop and phone
    Then no text is under 0.75rem and at phone no text field is under 16px

  Scenario: Target sizes (check 2)
    Given the graph and table views at phone, tablet and tablet-landscape (720px and under, or touch)
    Then every control and sortable header is at least 44x44 and neighbours are at least 8px apart
    But at desktop-suite with a fine pointer the control sizes and field text are unchanged

  Scenario Outline: Reduced motion
    Given the viewer with reduced motion <setting>
    When a node is selected and centred and a flow is fitted
    Then each cy.animate call runs for <ms> ms
    Examples:
      | setting     | ms  |
      | emulated    | 0   |
      | not emulated | 250 |

  Scenario: Pantheon token values and square corners
    When viewer.css and PALETTE are read
    Then the eight custom properties per theme and PALETTE's surface, text, muted, edge, section and accent are Pantheon token values
    And every border-radius is 0 but the legend's round swatches

  Scenario Outline: The Dark toggle is unchanged
    Given the OS colour scheme <scheme>
    Then the viewer starts in <scheme>, the button switches the theme and its label between "Dark" and "Light", and the SVG export follows it
    Examples:
      | scheme |
      | light  |
      | dark   |

  Scenario: Axe and the known-failure files
    When axe scans both views in both themes at desktop-suite and phone
    Then it reports zero violations
    And no viewer-graph or viewer-table file is left under ui/e2e/known-failures/viewer-guide/
