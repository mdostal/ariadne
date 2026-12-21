# Story mobile-flows-table (epic ui-quality-passes, step 6, wave 2).
# Written from the story's acceptance criteria and the mobile addendum's Flows table assertions (6.1, 6.2).
# Each named assertion is a test of ui/e2e/mobile/flows-table.spec.ts with the name in its title. The route
# opens on the ranked first view (pass 2), which the addendum predates; the addendum's layouts are the full
# table's (`?view=all`), and checks 1-11 at the C1 route measure the ranked view.
Feature: The Flows table on a phone: one member at a time, a card per flow, sort as a select

  Background:
    Given a look instance started from a build of the story's tip, seeded with the worst-case set (five members)

  Scenario: One DOM serves the table and the cards (flows-table.phone.one-dom)
    When the full table's served HTML is read at any size
    Then it holds one table, each flow once, at most FLOWS_PAGE_SIZE flows
    And at 720 px and under the same table is restyled by the shared .card-table classes

  Scenario: One member at a time, chosen by member tabs inside View options
    Given the phone size and a URL with curves, grouping, auto flows and a sort
    When the page renders
    Then only the cells whose data-mi equals the table's data-phone-member show
    And with no `member` in the URL that is member 0, the first in set order (flows-table.phone.default-member)
    And each member tab keeps curves, columns, grouping, auto flows and the sort (carried to its member), resets page
    And the current tab has aria-current="page" (flows-table.phone.one-member)
    And every member's cells are still served at five members or fewer (flows-table.phone.member-from-one-dom)

  Scenario: A card per flow with labelled values
    Then the name link and the kind tag are line 1, the id line 2, then the shown member's status, values and Scores
    And every value cell begins with its card label: column name, unit when it adds one, relative/score tag
    And a "not found" member shows the badge, the reason under it and no value rows
    And Scores is the last row: "Scores · Path cost" and "Scores · Complexity"
    And "B seconds" is labelled "B seconds · relative" and never takes the score palette
    And every chosen value shows, with no "n more values" disclosure
    And "Group by kind" starts each kind with a .card-band

  Scenario: The sort select (flows-table.phone.sort-select)
    When an entry of the .sort-select is chosen and Sort is pressed
    Then the URL's `sort` is that entry, every other parameter stays and `page` is gone
    And the select lists the name, the kind and the shown member's columns only
    And after the reload the select has focus

  Scenario: Each value is announced with its column name (flows-table.phone.aria-labelled-values)
    When an aria snapshot of a card is taken at phone
    Then each value cell's name begins with its card label exactly once, and the status label names the member

  Scenario: The first card is on the first screen (flows-table.phone.first-data-on-first-screen)
    Then the first card's top is less than the phone viewport's height from the page top

  Scenario: Page states and no sideways scroll at phone
    When the full table renders in its loaded, empty, stale and not-measured states
    Then there is no sideways page scroll, also with View options and Columns open, and check 10 holds
    And the not-measured notice carries data-page-state and its member's cards read "not measured"

  Scenario: Tablet keeps the table
    Given the tablet size
    Then the table and every member group stay, in their region with the edge hint
    And the sticky name column takes at most sticky_max_fraction.tablet of the width (check 4)
    And sort buttons and rows are at least target_min_px tall
    And no card label, sort select or member tabs show, and `member` changes nothing

  Scenario: The 0.75rem note (flows-table.all.note-075)
    Then no 0.7rem size is left in the stylesheets and check 3 holds on the full table at phone and tablet

  Scenario: The ranked first view meets check 11 at phone
    When check 11 runs at the C1 route with the primary selector of the C1 entry
    Then the verdict starts within chrome_max_fraction_phone of the screen in every page state
