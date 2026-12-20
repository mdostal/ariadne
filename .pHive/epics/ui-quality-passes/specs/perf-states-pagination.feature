Feature: States table pages (t-049, story perf-states-pagination)
  The States table renders one page of STATES_PAGE_SIZE (200) rows, chosen by the `page` URL parameter.
  Tests: ui/e2e/states-table.spec.ts ("pages (t-049)") and ui/e2e/perf/states-budget.spec.ts.

  Background:
    Given a measured snapshot with 437 states (two full pages and a short third)

  Scenario: page one by default and for old URLs (AC1)
    When /snapshots/<id>/states?view=all, ?scope=page or ?view=all&page=1 is opened
    Then the table body holds 200 state rows and the pager reads "States 1–200 of 437"
    And the h1 reads "States · 437", the caption says "page 1 of 3", and the partial-crawl counts count all 437 states
    And there is no Previous page link, and Next page links to page=2

  Scenario Outline: an invalid or too-large page (AC2)
    When the table is opened with page=<value>
    Then the response is 200, the page shown is <shown>, and <value> is not in the markup
    Examples:
      | value         | shown |
      | 0             | 1     |
      | -1            | 1     |
      | abc           | 1     |
      | 1.5           | 1     |
      | zzpage<b>x</b> | 1    |
      | 1234567       | 1     |
      | 4             | 3     |
      | 999999        | 3     |

  Scenario: an unknown or malformed snapshot id stays 404 with a page (AC2)
    When an unknown id, "..%2Fx" or ".hidden" is opened with page=2
    Then the response is 404

  Scenario: a page change keeps every other parameter (AC3)
    Given the table sorted by items.links descending, custom cols, scope page, curves none, grouped by route
    When Next page and then Previous page are followed
    Then each URL differs from the first only in `page`, and the columns and sort are the same
    And group by route groups only the rows of the page
    When a header sort is used on page 2
    Then page one of the new order opens

  Scenario: order across pages equals the order of sorting all states (AC4)
    When pages 1, 2 and 3 sorted by items.links (ascending, then descending) are read in order
    Then the concatenated rows equal the order of sorting all 437 states
    And the rows with no value ('n/a', 'failed', 'not measured') are last overall, starting on page 2

  Scenario: the budget rows read from budgets.json (AC5, AC9)
    Given a perf sandbox instance serving synthetic-5000
    When ui/e2e/perf/states-budget.spec.ts runs in the perf project
    Then every budgets.json row asserted in that spec with a value or reference is asserted
    And states-html-bytes and states-dom-nodes are at or under 1.10 times their @one-page baseline (200 rows)
    And a row whose value is null is reported, not asserted, and no wall time is asserted

  Scenario: the task-level measure (AC6)
    When scripts/perf/task-measure.mjs sorts by items.controls ascending and reaches rank 250 on synthetic-5000
    Then its requests and bytes are no worse than the baseline in docs/ui-quality/perf-baseline.md

  Scenario: the pager by keyboard and axe (AC7)
    Given page 2
    When Tab moves on from the last row link of the table
    Then Previous page, then Next page take focus with a visible outline, and Enter follows each
    And the pager is a nav named "States pages", and axe reports no violation in light and in dark

  Scenario: what is reported, not asserted (AC8)
    When scripts/perf/ab.mjs runs at least 10 alternating pairs of the baseline and the paged build
    Then the report gives the median and minimum ratio, server CPU, browser task, script and layout time and the load average
