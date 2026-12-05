Feature: Read stored quality results in the viewer

  Scenario: See each deterministic finding and its screenshot boxes
    Given a checked member with boxed and unboxed findings on a state
    When I open the state
    Then Findings lists each check, classification, severity and evidence once
    And each box has a distinct check outline and a white halo
    And an unboxed finding is only in the list

  Scenario: See the model judgement of a state
    Given a judged state with a top tile and a bottom-aligned tile
    When I open the state
    Then each band spans the recorded viewport tile
    And each tile lists the criteria asked, median and range or unscored, and quoted findings
    And the page shows why the state was judged or skipped

  Scenario: Distinguish missing and refused files
    Given members with missing and unsupported quality files
    When I open their States, State detail and Quality views
    Then missing findings say Not checked and never show a zero count
    And refusals name the file and reason while the rest of the page renders

  Scenario: Filter the States table with a shareable URL
    Given a checked member with both finding classes
    When I filter by any finding, by class or by check
    Then only matching states appear
    And sorting, columns and reload preserve the filter

  Scenario: Read the Quality summary for a set or a single member
    When I open Quality using the set tabs
    Then it follows the other tabs' active and keyboard behavior
    And the set and member summaries show counts by check and path, separated by class
    And they show undecided facts, judged states and reasons, and criteria skipped
    And they show misses over random tiles and the session's spend, images, model and date

  Scenario: Keep hostile data inert and quality views read-only
    Given local fixtures with markup, bidirectional controls and planted private fields
    When I open quality surfaces at desktop and at 390 pixels
    Then markup and bidirectional characters are visible as text
    And routes show only paths and the planted secrets are absent
    And quality reads stay inside the member run folders without writes or target requests
    And focus is visible, touch controls are at least 44 pixels and the page does not scroll sideways
