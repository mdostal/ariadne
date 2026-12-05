Feature: mobile-addendum: the phone and tablet design for the six route views, drawn from stored captures
  A design step. .pHive/design/ariadne-ui-g1/mobile-addendum.md (ASCII) and mobile-addendum.html (low
  fidelity) add the phone layout (720px and under, any pointer) and the tablet layout rules (721px to 1100px)
  to the G1 brief, drawn against the capture root capture-route-views stored. brief.md gets five edits marked
  "proposed"; index.yaml records the addendum with sign-off pending. No file under ui/, src/, test/ or
  scenarios/ changes. Checks are reading checks plus one Chromium page load of the HTML file (no server, no
  real site, no key).

  Background:
    Given the capture root /pantheon/scratch/ariadne/ui-quality/captures/5c08ecadcd00be052c0ec42204166fd298a04c7d/
    And its index.json records build_sha 5c08ecadcd00be052c0ec42204166fd298a04c7d and its seed_id

  Scenario: every layout names its capture
    When mobile-addendum.md is read
    Then build_sha and seed_id appear in its header
    And each of the twelve layouts (six views at phone and tablet) names a full.png by view, page state and size
    And every named capture file exists under the root

  Scenario: the cross-cutting rules
    When section 1 is read
    Then the three layout conditions appear word for word
    And the pointer rule, tabs, breadcrumb, table-to-card with its shared classes, one scroll owner, the phone context bar, the edge hint and the pressed state are each stated

  Scenario: the phone context bar chooses
    When section 1.7 is read
    Then it chooses the "View options" disclosure, says why from a measured capture, and keeps the legend outside and visible

  Scenario Outline: each view at 390 and 768
    When the <view> section is read
    Then it gives at 390 and at 768 the region order, what collapses, the exceptions and the rule (g) page states
    And every statement row carries a named assertion
    And mobile-addendum.html holds the same view at both sizes

    Examples:
      | view             |
      | app-graph        |
      | state-detail     |
      | states-table     |
      | flows-table      |
      | flow-detail      |
      | viewport-compare |

  Scenario: the view-specific questions are answered
    Then App graph states pane=list|map with List the default, what ends Explore mode, the pressed look of "Explore map", the 50-row bound and inline details
    And State detail states the tablet layout, the fold line in the preview, and the viewer statements unchanged
    And States table states the prominent value without a sort, the not-measured card, the grouped card, where Compare viewports sits, sort and page reset, and one DOM
    And Flows table states the default member and how one member shows from one DOM, and the not-found, kind tag, Scores and B seconds on a card
    And Viewport compare states the show parameter and its values, the short header, the chooser and no-match in a 110px column, and three members at 768
    And Flow detail states the 16:9 crop, the missing-screenshot placeholder, the static crop of the same URL and the link to State detail

  Scenario: half-window
    When section 9 is read
    Then the phone layout applies at 720 with a mouse, target sizes apply, and hover and the title attribute are the differences

  Scenario: the check table
    When section 2 is read
    Then checks 2, 4, 5, 9, 10 and 11 each have a value under a C9 key and an exception list
    And each view's primary selector exists in today's markup or says "added by the view story"

  Scenario: the neutral ramp
    When section 10 is read
    Then it gives five light and five dark steps with zero chroma, text and adjacent-step contrasts, and the label "digest score (uncalibrated)"

  Scenario: five proposed brief edits
    When git diff of brief.md against the base is read
    Then it holds the five edits, each marked "proposed", and no other changed line

  Scenario: the index entry
    When .pHive/design/index.yaml is parsed
    Then the ariadne-ui-g1 entry names both addendum files and sign_off.mobile_addendum is "pending"
    And sign_off.wireframes and sign_off.brief are byte-identical to commit 7567073

  Scenario: no sideways scroll on the page
    Given the 1-minute load is 22 or less
    When mobile-addendum.html is opened from disk in Chromium at 390x844 and at 768x1024
    Then scrollWidth minus clientWidth is at most 1px at both sizes

  Scenario: no code changes
    When git diff --stat <base>..HEAD -- ui/ src/ test/ scenarios/ runs
    Then it prints nothing

  # ---- revision 2 (design review and architect review, 2026-12-05)

  Scenario: the desktop View options layout is guarded
    When section 1.7 is read
    Then every rule that hides the summary or shows the closed body sits inside @supports selector(::details-content)
    And without support the summary stays visible at every width
    And mobile-addendum.html shows the same markup as a disclosure in a narrow frame and inline in a wide one, with no script

  Scenario: positions are re-measured
    When a "Seen on the capture" position is compared with its cited image
    Then it matches within a few CSS px, and the header says how positions were measured

  Scenario: the chrome limit is a proposal with its conditions
    When section 2.3 is read
    Then 0.45 is proposed for mobile-foundation to apply with its source, threshold test and check-11 known-failure files in one change, and 0.40 stands until then
    And the widened primary selectors are listed in one table
    And each of the four table and card views has a first-data-on-first-screen assertion
    And each view's budget is given for the fixture and a two-line title, with the title length at which it fails

  Scenario: 320px
    When section 1.14 is read
    Then the phone layout is stated to cover 320px, and the top bar takes three rows below 360px

  # ---- revision 3 (review round 2, 2026-12-05)

  Scenario: the Flow detail tiles bound is measured
    Given the 1-minute load is 22 or less
    When today's tile markup and CSS plus the phone tile changes stated in 7.1 are built at 390x844 in Chromium
    Then the grid's height is at most the bound in flow-detail.phone.tiles
    And the first step card's top in 2.3's first-data table is less than 844px

  Scenario: the budget is measured at the designed phone h1 line height
    When section 1.15 and section 2.3 are read
    Then shell.phone.h1-line-height sets the phone h1 at line-height 1.2
    And every budget row was measured in Chromium at 390 with real titles, and 2.3 says the budgets are 6px a line worse until mobile-foundation lands it
    And 2.3 names each view that fails 0.40 and each view's title length that fails 0.45

  Scenario: the folded breadcrumb keeps the set's name and the curves choice
    When sections 1.5, 1.7 and 7.1 are read
    Then the View options summary starts with target · role where the breadcrumb folds
    And flow-detail.all.flows-tab-keeps-curves is marked a proposed change for the view stories
    And the owner's sign-off points in section 12 list the 52px jump on focus
