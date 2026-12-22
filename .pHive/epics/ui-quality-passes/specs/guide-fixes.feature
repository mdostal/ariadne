# Story guide-fixes (epic ui-quality-passes, step 6). Written from the story's acceptance criteria.
# Tests: test/guide-client-quality.test.ts (test/guide-client.test.ts unchanged). The built-in card is shown
# on a small host page served on 127.0.0.1; sizes are C15 ids (phone 390x844 touch, reflow 320x844 touch).
Feature: Guide card fixes: reduced motion, a 44x44 Stop with a focus style, a card clamped to the screen

  Scenario Outline: The ring's transition follows the reduced-motion setting
    Given the built-in card at phone size with reduced motion <setting>
    Then the ring's transition-duration is <ring> and the card's is 0s
    Examples:
      | setting      | ring  |
      | emulated     | 0s    |
      | not emulated | 0.15s |

  Scenario: Stop's hit area
    Given the card at phone size
    Then Stop measures at least 44x44 (check 2 inside the card at phone, tablet and tablet-landscape)
    And a tap at its top-left or bottom-right corner stops the walk

  Scenario: Stop's focus style does not depend on the host page
    Given a host page with ":focus { outline: none }"
    When Tab reaches Stop
    Then it shows an outline of at least 2px in a colour unlike the card's background
    And the outline is absent before and after focus

  Scenario Outline: The card fits the screen
    Given a host page <width>px wide
    When the card is shown for a control at the left edge, at the right edge and with no target
    Then the card lies inside the viewport and the page does not scroll sideways
    Examples:
      | width |
      | 390   |
      | 320   |

  Scenario: Escape still stops the walk
    When Escape is pressed during a walk
    Then onStop is called with "escape" and the ring and the card are removed

  Scenario: The neutral look is unchanged
    Given the card at desktop size without reduced motion
    Then its background, text colour, font, padding, radius, shadow, z-index and 320px max width are as before
    And the ring's outline, shadow, radius and z-index are as before

  Scenario: Axe and the known-failure files
    Then axe finds nothing in the card in light and dark
    And no guide-card file is left under ui/e2e/known-failures/viewer-guide/
