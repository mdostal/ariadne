Feature: State detail in the phone and tablet layouts (story mobile-state-detail; mobile addendum 4)
  The tests are ui/e2e/mobile/state-detail.spec.ts (titled with the addendum's assertion names), the
  check specs (geometry, sweep, gesture-lazy) for state-detail, and ui/e2e/state-detail.spec.ts and
  ui/e2e/metric-tree.spec.ts at desktop.

  Background:
    Given a sandbox look instance seeded with the worst-case set

  Scenario: One scroll owner on the phone
    Given State detail at phone
    When the vertical scroll owners are counted
    Then the document is the only one: the screenshot region and the items list do not scroll on their own

  Scenario: The cut preview
    Given a state whose page is taller than its fold, at phone
    Then the screenshot is fit width and cut at the fold, not a scroll region
    And the fold line is the preview's bottom edge with its tag "fold · <n> px (viewport height)"
    And the boxes in the preview are buttons named by their labels, each mirrored by an items row

  Scenario: The viewer is a modal dialog
    Given the preview at phone
    When "Open full screen" (44px) is activated
    Then a modal dialog named for the screenshot opens and focus moves into it
    And Tab and Shift+Tab stay inside it, its Close control is at least 44x44
    And Escape or Close closes it and focus returns to the opener
    And the page behind does not scroll while it is open

  Scenario: Using the viewer
    Given the open viewer
    Then the screenshot shows at 100 % in the viewer's own scroll region, with the browser's pan and pinch
    And Previous box and Next box (44px) step through the boxes in list order, "Cn of m" between them,
      each brought into view at once
    And Fit width, 100 % and Jump to fold are in the viewer and not in the page's toolbar

  Scenario: A row whose box is below the preview
    Given a state with a control below the fold, at phone
    When that row's reference button is activated
    Then the viewer opens with the box selected, focused and in view
    And a row whose box is inside the preview selects and focuses it there, as before

  Scenario: Two-line rows
    Given State detail at phone
    Then each items row shows ref (44px), kind and where on line 1 and the item below
    And each metric-tree leaf shows name, raw value and scope on line 1, anchor and score on line 2
    And .mt-table does not overflow, its header is 0.75rem, and the header cells stay in the tree

  Scenario: The tablet layout
    Given State detail at tablet
    Then it is one column, the 80vh screenshot region and 60vh items region keep their scroll
    And Fit width, 100 %, Jump to fold and Open full screen sit in the toolbar, each 44px with a coarse pointer
    And the page is no wider than the screen

  Scenario: Page states
    Then loaded, stale, not-measured, error and a state with no screenshot each render as 4.1 states
    And "Measure this snapshot" is 44x44 and the page does not scroll sideways

  Scenario: Desktop is unchanged
    Given State detail at desktop
    Then the two columns, the overlay alignment at Fit width and 100 %, the keyboard path, the layer API and
      the CSP tests hold, and "Open full screen" is not rendered into the tree
