# Story mobile-flow-detail (epic ui-quality-passes, step 6, wave 3).
# Written from the story's acceptance criteria and the mobile addendum's Flow detail assertions (7.1, 7.2).
# Each named assertion is a test of ui/e2e/mobile/flow-detail.spec.ts with the name in its title. The joined
# flow's seam and a missing screenshot are on no capture; they are read on the seed's flows fixture
# (invite-accept), the engine B and blocked-step cases on its wizard flow (publish-campaign).
Feature: Flow detail on a phone: steps as cards with a static, lazy crop that links to State detail

  Background:
    Given a look instance started from a build of the story's tip, seeded with the worst-case set

  Scenario: One DOM serves the table and the cards (flow-detail.phone.one-dom)
    When the served HTML is read at any size
    Then it holds one steps table and each step once, with the step number as the row header
    And at 720 px and under the same table is restyled by the shared .card-table classes

  Scenario: Cards in step order, number and action first (flow-detail.phone.step-card-order)
    Given the phone size
    Then each step is a card, in step order
    And its first line is "Step n" and the action in words; the thumbnail, the state link and the operators follow

  Scenario: A static, lazy 16:9 crop of the same image (crop-16-9, crop-window, crop-static)
    Then each thumbnail is 16:9 at the card's width
    And it shows the window cw = min(W, max(480, 4w)), ch = min(H, cw x 9/16) centred on the pressed control,
      moved inside the page, to within 1 px, with the outline on the control
    And its <img data-thumb> has loading="lazy" and src /api/screenshot/<snapshot>/<state> with no parameter
    And no thumbnail has a scroll region, a focus stop or a server-rendered style attribute

  Scenario: The thumbnail links to State detail (flow-detail.phone.thumb-links-state)
    Then the thumbnail is a link to the from-state's State detail, tabindex -1 and aria-hidden
    And the pressed control inside it is an outline, not a button
    And each card has one named link to State detail, the from-state link
    When the thumbnail is activated
    Then State detail of the from-state opens

  Scenario: A missing screenshot (flow-detail.phone.thumb-placeholder, state-missing-shot)
    Given a step whose state is in another crawl set
    Then the placeholder reads "No screenshot…", has the crop's size, a 1px dashed border, and is not a link
    And the from-state text stays under it

  Scenario: Operators and subtotals below, A then B (flow-detail.phone.operators-below)
    Then A's operators and subtotal sit below the thumbnail, then B's, each cell named "A …" or "B …"
    And every seconds figure keeps its relative/predicted label, and the operator key stays under the steps

  Scenario: The joined flow (flow-detail.phone.seam-band)
    Then each segment starts with a .card-band "Segment n · role <role>"
    And between the segments a full-width hatched band reads "role switch: declared seam, not crawled"

  Scenario: A blocked step (flow-detail.phone.blocked-step)
    Then the card reads "Blocked: never pressed (<risk kind>)" under the action
    And the crop draws the control in the risky style (double outline, hatched)

  Scenario: Member tabs and tiles (flow-detail.phone.member-tabs, flow-detail.phone.tiles)
    Then the member tabs sit in View options, closed on load, its summary the set's target · role, the member and its status
    And the tiles are two columns: Engine A and B side by side, Difference full width with "About engine B ↓" (44 px), the counts side by side

  Scenario: Notice and note order (flow-detail.all.note-and-notice-order)
    Then the partial notice sits above the tiles and the engine note after the steps, before the operator key, at every width

  Scenario: Labelled values (flow-detail.phone.aria-labelled-values)
    When an aria snapshot of a step card is taken at phone
    Then the row header reads "Step n" and each value cell begins with its column name once:
      From state, Action, A operators, A subtotal, B operators, B subtotal

  Scenario: First data and page states (first-data-on-first-screen, state-loaded, -not-found, -partial, -stale)
    Then the first step card starts within 844 px of the page top
    And each page state renders in the addendum's region order with no sideways scroll

  Scenario: Tablet (flow-detail.tablet.*, flow-detail.all.no-thumb-scroll)
    Given the tablet size
    Then the steps table stays with a 10rem thumbnail column, the same crop, link and placeholder
    And no thumbnail scrolls at any width; the region scrolls sideways only for B's columns, with the edge hint
    And the member tabs show inline at 44 px with the coarse pointer

  Scenario: The Flows tab keeps the curves choice (flow-detail.all.flows-tab-keeps-curves)
    Then this is a listed skip: SetTabs is a shared component, the change is asked for in the story report
