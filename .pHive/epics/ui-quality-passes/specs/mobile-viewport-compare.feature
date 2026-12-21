# Story mobile-viewport-compare (epic ui-quality-passes, step 6, wave 2).
# Written from the story's acceptance criteria and the mobile addendum, section 8 (Viewport compare).
# Each named assertion is one test of ui/e2e/mobile/viewport-compare.spec.ts, titled with its name.
# Sets: the worst-case set (five members) and the seed's three-member compare set (cmp, /a /b /c).
Feature: Viewport compare keeps the comparison on a phone and a tablet
  At 1100 px and under at most three members show, chosen in the URL, and the table never scrolls
  sideways. In the phone layout each leaf name has its own row with up to three equal value columns
  under it, the member headers are short and sticky, and no column is sticky.

  Background:
    Given a look instance started with `scripts/ui-sandbox.sh start --mode look` from a build of the story's tip
    And ARIADNE_SANDBOX_STATE names its state.json

  Scenario: Three members of five at phone, no sideways region (viewport-compare.phone.three-members)
    When the worst-case set's compare view opens at phone
    Then desktop, half-window and tablet show
    And .compare-scroll and the page scroll sideways by at most 1px

  Scenario: The show parameter is checked and never echoed (viewport-compare.phone.show-param)
    When the view opens with show=0,3,4
    Then desktop, mobile and narrow show, after a reload too, and the pick links keep show
    When show is empty, repeats an index, is out of range, longer than three or not a number
    Then the default members show and the value appears nowhere in the markup

  Scenario: The default members (viewport-compare.phone.show-default)
    When the view opens from the narrow member's state with no show
    Then desktop, half-window and narrow show (the origin takes the third place)

  Scenario: One DOM (viewport-compare.phone.show-one-dom)
    When the view opens with show=1,2,4
    Then the one table carries data-show="m1 m2 m4", every member's cells carry data-mi, and only the shown ones render

  Scenario: The member chooser (viewport-compare.phone.member-chooser)
    Given five members
    Then a closed "Showing 3 of 5 · Change members" disclosure of at least 44px sits above the table
    When it is opened, members are ticked and Show is pressed
    Then the URL carries show and those members show
    When four are ticked
    Then the first three in set order show and the note says so
    And with three members there is no chooser

  Scenario: Leaf name on its own row (viewport-compare.phone.leaf-row)
    Then the leaf's row header spans the table and the three values sit below it in equal columns
    And the table keeps its table, row, rowheader, columnheader and cell roles

  Scenario: Short sticky headers, no sticky column (viewport-compare.phone.short-headers, no-sticky-column)
    Then each member header reads the viewport name, "from here" on a second line, the size in the Screen caption
    And the header row stays at the top when the page scrolls into the table
    And nothing in the table is sticky to a side

  Scenario: Thumbnails (viewport-compare.phone.thumb-row)
    Then each shown member's thumbnail is within its column, at most 10rem tall, aspect kept, linked to its state
    And a state with no screenshot reads "No screenshot for this state."

  Scenario: The switcher fits its column (viewport-compare.phone.chooser-fits, no-match-fits)
    Then the chooser button is the column's width, at least 44px, and its text wraps without clipping
    And its options are full-width links of at least 44px
    And picking an option writes pick.<snapshotId>=<stateId>
    And "no same-route state in mobile" wraps without clipping and the values below read "—"

  Scenario: The legend in the bar (viewport-compare.all.legend-in-bar)
    Then the legend follows View options inside the context bar, outside the disclosure, above the table
    And it reads "relative within each viewport" and "No deltas and no cross-viewport colour scale"

  Scenario: The title and the first screen (viewport-compare.phone.h1-route-line, first-data-on-first-screen)
    Then the h1 reads "Same route" with the route on its own mono 0.8rem line
    And the Screen row starts within the first 844px

  Scenario: Page states at phone and tablet (state-loaded, state-not-measured, state-stale, state-several, state-no-leaves, tablet.page-states)
    Then each state keeps its words in its column with no sideways scroll

  Scenario: Tablet (viewport-compare.tablet.three-visible, show-chooser, thumbs-11rem, no-sticky, targets-44)
    When the view opens at 768x1024
    Then three equal member columns sit beside a 9rem leaf column inside the region
    And thumbnails are at most 11rem wide, headers keep the size, nothing is sticky sideways
    And the chooser, its options and the member chooser are at least 44px
