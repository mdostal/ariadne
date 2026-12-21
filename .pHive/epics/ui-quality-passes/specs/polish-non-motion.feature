Feature: The non-motion polish list (story polish-non-motion; mobile addendum 1.11)
  Hover and pressed states, tabular numbers, per-page titles, scroll room under sticky bars, static image
  placeholders and one shared SnapshotTabs. Instant state changes only: nothing here sets a transition or
  an animation (the owner's motion lives in ui/app/motion.css and is kept).
  Tests: ui/e2e/mobile/polish.spec.ts (sandbox config, desktop, half-window, phone and tablet projects, look
  instance on the worst-case seed), test/ui-motion-guard.test.ts.

  Scenario: hover where a pointer can hover (AC1, polish.hover-portunus)
    Given the desktop or half-window project, whose pointer can hover
    When the pointer rests on a table row that links somewhere, a card, a plain link or the back link
    Then the row takes the soft verdigris fill (a card at 720 px and under: the verdigris border)
    And a card takes the verdigris border, a link the text-safe brass, the back link an underline
    And the change is instant (transition-duration 0s on each)

  Scenario: no stuck hover on touch (AC2, polish.no-stuck-hover, polish.hover-only-with-hover)
    Given the phone or tablet project, whose pointer cannot hover
    When a row or a card is tapped
    Then its fill and border are what they were before the tap
    And every :hover rule the pages load sits inside @media (hover: hover)
      (a reduced-motion block may name a hover selector only to stop its motion)

  Scenario: the pressed state (AC3, AC4, polish.pressed-state)
    Given a tab, a button, a sort button, a card's link, a disclosure, the List / Map switch or the viewer's buttons
    When it is held down with the pointer, at desktop, half-window, phone and tablet alike
    Then its fill is --verdigris-soft, its border --ink and its text colour unchanged
    And a solid button or a toggle that is on goes --ink with --paper-raised text

  Scenario: the motion guard (AC5)
    When test/ui-motion-guard.test.ts runs
    Then it holds with no exception added

  Scenario: numbers (AC6, polish.numbers)
    Given the States, Set, Flows, Viewport compare and Jobs tables, and the cards
    Then every value cell uses tabular numerals, and in a table it is right-aligned

  Scenario: titles (AC7, polish.titles, polish.titles-not-found, polish.titles-hostile)
    Given the 15 route views on the seed
    Then each title names the view and, with an id, the thing shown, and ends in "· Ariadne"
    And two snapshots' States pages have different titles
    And the 404, and a page that is the 404 because its id names nothing, read "Not found · Ariadne"
    And the hostile fixture state's title holds its ids as text and runs no script

  Scenario: scroll room (AC8, polish.scroll-room)
    Given the top bar, the compare view's sticky member headers on a phone and the States table's sticky column
    When an in-page jump or a keyboard move scrolls a target into view
    Then the target lands below every bar stuck to the top, and right of the sticky column

  Scenario: static placeholders (AC9, polish.placeholders-static)
    Given every img[data-thumb] and img[data-shot] and the frame its fill is painted on
    Then none has an animation; on touch none has a transition, and with a hovering pointer the fill never fades

  Scenario: one SnapshotTabs (AC10, polish.snapshot-tabs)
    Given the States table, App overview and App graph pages
    Then each renders ui/app/components/SnapshotTabs.tsx and none defines tabs of its own
    And the three tabs, the current tab and every href are what the page rendered before

  Scenario: axe while hovering and pressing (AC11, polish.axe-hover-pressed)
    Given every route view at desktop and phone, in light and in dark
    When a row (or a link) is hovered, and when a control is held down
    Then axe (WCAG 2.2 AA tags) finds no violation
