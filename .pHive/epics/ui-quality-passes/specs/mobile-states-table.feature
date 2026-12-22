Feature: States table in the phone layout (story mobile-states-table)
  One render of the rows serves the table and the phone cards. Phone layout at (max-width: 720px); tablet
  layout from 721px to 1100px; target sizes at (max-width: 720px), (pointer: coarse).
  Tests: ui/e2e/mobile/states-table.spec.ts (sandbox config, phone and tablet projects, look instance on the
  worst-case seed), ui/e2e/states-table.spec.ts ("phone layout (mobile-states-table)") and
  ui/e2e/perf/states-budget.spec.ts (perf project, synthetic-5000).

  Scenario: one DOM and the two budgets (AC1)
    Given the States table at any size
    When the served HTML is read
    Then each state's row appears once, and no second list of the rows exists
    And states-html-bytes and states-dom-nodes hold at 5,000 states within 10% of one page of rows

  Scenario: a measured member's cards (AC2, states-table.phone.card-order, prominent-value, more-values)
    Given a measured member at phone size with the loaded columns
    When the table view renders
    Then each row is a card: the route link first, then coverage, then one prominent value
    And with a sort on a value column, the sorted-by value is prominent
    And with no sort, the prominent value is the first chosen leaf, as the addendum states
    And the other values sit behind "n more values", where n is the number of values it shows when opened

  Scenario: the sort select (AC3, states-table.phone.sort-select)
    Given the phone layout on page 2 of a sorted table
    When an entry of the "Sort by" select is chosen and the form is sent
    Then the URL carries sort=<col>:<asc|desc>, keeps scope, curves, columns and grouping, and has no page
    And the select lists route, title and every value column the headers can sort, each in both directions
    And the order is that of sorting all states, and focus returns to the select

  Scenario: not measured, grouped, and Compare viewports (AC4)
    Given a member that is not measured, a table grouped by route, and a member of a crawl set
    When each renders at phone size
    Then a not-measured card says "Not measured yet" in place of values (states-table.phone.card-not-measured)
    And the route groups are bands above their cards (states-table.phone.card-grouped)
    And "Compare viewports" is the last line of a card, 44px high, 8px below the values (states-table.phone.compare-on-card)

  Scenario: no sticky column on phone; the table on tablet (AC5)
    Given phone size, when check 4 runs, then no rendered cell is sticky (states-table.phone.no-sticky)
    Given tablet size, then the table stays (states-table.tablet.table-kept, no-cards)
    And rows are at least 44px high with a coarse pointer (states-table.tablet.rows-44)
    And the sticky State column is at most sticky_max_fraction.tablet of the region (states-table.tablet.sticky-third)

  Scenario: labels and palettes kept (AC6, states-table.phone.values-keep-encoding)
    Given cards with relative and score values
    Then a relative value keeps its square chip, quintile tag and "relative" label
    And a score keeps its round pill and "score" label
    And the legend is visible outside the View options disclosure

  Scenario: the pager by touch (AC7, states-table.phone.pager-touch)
    Given a member with more than one page of states at 390x844 with touch
    Then Previous and Next measure at least 44x44 with 8px between them
    And a tap on Next opens page 2 with sort, columns and scope kept

  Scenario: each value announced with its column name (AC8, states-table.phone.aria-labelled-values)
    Given a card at phone size
    When its aria snapshot is taken
    Then each value is preceded by its column name (a leaf: short name and unit), in table column order

  Scenario: checks 3 and 10 (AC9)
    When checks 2, 3, 9 and 10 run on the table view at phone and tablet size
    Then no form control text is under control_text_min_px_touch and no card text is clipped

  Scenario: the desktop suite (AC10)
    Given /snapshots/<id>/states at 1280x720
    Then the table, its sort buttons, the picker, the hostile-data and the pagination tests hold

  Scenario: page states at phone size (states-table.phone.state-*)
    Then loaded, not-measured, partial, stale, empty and error each render their notice or table at 390
