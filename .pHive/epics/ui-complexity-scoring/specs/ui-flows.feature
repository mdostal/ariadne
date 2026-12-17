Feature: Flows table across viewports and Flow detail
  /sets/<setId>/flows (G1 brief view 10a) lists every flow of a crawl set with one column group per
  viewport member; /sets/<setId>/flows/<flowId> (view 10b) shows one flow's path per member: step
  thumbnails, the engine A operator breakdown in relative/predicted seconds, the blocked last control
  and the joined-flow seam. Read-only: everything comes through src/read (loadScores, flowQuantiles,
  loadSetViewports, loadGraph, flowTimingLabel); the UI computes no score, quantile or timing.

  Background:
    Given the production standalone build is serving the e2e runs root
    And the flows fixture set (ui/e2e/fixtures/flows-set.ts) is written: a crawl set with desktop
      1440x900, tablet 768x1024 and mobile 390x844 members, measured with a measure config that
      declares a config flow to the wizard's Publish ("publish-campaign"), a joined two-segment flow
      ("invite-accept", roles admin then member), an accepted suggestion ("sugg-4be1a09c"), a flow
      with no path ("nowhere") and a flow whose name and steps hold the hostile strings, plus one
      auto flow per non-start state
    And presetFor names mouse@1 for desktop and touch@1 for tablet and mobile

  # AC1
  Scenario: one row per declared flow with each viewport's status and raw path values with units
    When I open /sets/<set>/flows with curves "none"
    Then the response is 200 and the title reads "Flows · 5"
    And the header's first row names each member as a column group: desktop 1440×900, tablet 768×1024, mobile 390×844
    And each declared flow has one row with its name (a link to Flow detail), its id and its kind tag
    And in each member group the row shows that member's status and its path.steps, path.clicks,
      path.typing and path.seconds values with their units ("4 steps", "4 clicks", "0 chars",
      "<n.n> relative/predicted")
    And no auto flow is listed

  Scenario: auto flows appear only after enabling "Include auto flows"
    Given the toggle reads "Include auto flows (n)" with n the number of auto flows
    When I enable it and apply
    Then the URL carries auto=1 and each auto:<stateId> flow has a row tagged "auto"
    And its link to Flow detail round-trips the encoded id

  # AC2
  Scenario: raw cells are coloured by within-set quantile in the relative palette, never as scores
    When the table renders with curves "none"
    Then each raw path cell's quintile tag equals quintileBin of flowQuantiles for that leaf, flow and
      member (computed node-side through the read library over the set's flows of that viewport class)
    And every raw cell is a square relative chip, not a score pill
    And the legend's first line reads "relative within each viewport"
    And the Path cost and Complexity cells read "not yet calibrated"

  # AC3
  Scenario: the test curves file calibrates no path leaf, so every path cell stays relative
    When I select scoring-curves@0-test
    Then no path cell is a score pill and every coloured raw cell stays relative
    And the legend shows the score palette with "curves: scoring-curves@0-test"

  Scenario: a curves version that anchors one path leaf switches only those cells to the score palette
    Given a curves version in ARIADNE_HOME/curves anchors path.steps@flow at desktop only
    When I select it
    Then the desktop path.steps cells show the raw value as plain text plus a score pill
    And the tablet and mobile path.steps cells, and every other path cell, stay relative

  # AC4
  Scenario: Flow detail of the wizard flow shows thumbnails, the blocked Publish and relative seconds
    When I open /sets/<set>/flows/publish-campaign
    Then each step row has a thumbnail of its from-state served by /api/screenshot/<snapshot>/<state>
    And each thumbnail's alt text reads "Step n: <state title>, <control label> outlined"
    And the last step's control is drawn with the "blocked" kind in the hatched (double outline) style
    And the last step's action reads "Blocked: never pressed (<the risk the crawler recorded>)", here
      "Blocked: never pressed (destructive)" (AC4 amended in execution review round 1, as flows-resolve)
    And every seconds figure on the page is labelled "relative/predicted (A klm@1, mouse@1)"
    And no seconds figure carries a bare "s" unit
    And the total tile equals the sum of the operators rounded to 0.1

  Scenario: switching member keeps the preset of that member in the label
    When I open the tablet tab
    Then every seconds label reads "relative/predicted (A klm@1, touch@1)"

  # AC5
  Scenario: the joined flow shows a seam between its two segments and one total across them
    When I open /sets/<set>/flows/invite-accept at desktop
    Then the steps are grouped under "Segment 1 · role admin" and "Segment 2 · role member"
    And a full-width row "role switch: declared seam, not crawled" sits between the last segment-0
      step and the first segment-1 step
    And the total equals the sum of every step's operators across both segments
    And the mid-path blocked step of segment 0 reads "Blocked: never pressed (form-submit)"
    And segment 1's blocked step reads "Blocked: never pressed (destructive)"

  Scenario: a corrupt segment number never makes the page throw or allocate
    Given a flow record whose step carries segment 1e10
    When its Flow detail renders
    Then the segment count is bounded by the declared segments (or the seams + 1) and the steps, the page
      answers 200, and the step shows in segment 0 with no seam

  # AC6
  Scenario: a not-found flow shows a text badge and its error, with no thumbnails or timings
    When the table lists "nowhere"
    Then each member's group reads "not found" with an icon and the word (not colour alone)
    When I open its Flow detail
    Then it shows the "Not found" badge, "No path matched this flow at desktop." and the resolver's reason as text
    And there are no thumbnails, no operators and no seconds figures

  Scenario: a member where the joined flow was not found says so on its tab
    When I open invite-accept
    Then the tablet and mobile tabs read "tablet · not found" and "mobile · not found"

  Scenario: one engine failed on a flow at one member
    When the accepted suggestion's engine A timing failed at mobile
    Then its mobile path.seconds cell reads "failed" (dotted, no colour)
    And its mobile Flow detail says "Engine A could not time this path" in designed words, never the raw error

  Scenario: the whole flows pass failed for a member (carryover from path-selection-leaves)
    Given a crawl set whose measured member has flowsError and flows {}
    When I open its Flows table
    Then it shows "Flows not measured" with the designed reason class, not an empty table and not the raw error text

  # AC7
  Scenario: every flows page is axe-clean in light and dark, and every colour has a legend and a non-colour cue
    When the Playwright e2e scans the Flows table (default, auto flows on, test curves) and Flow detail
      (wizard, joined, not-found) in light and dark
    Then there are zero violations
    And every relative chip carries its Q tag, every score pill its number, and every status badge an icon plus a word

  # AC8
  Scenario: the proxy guards the flows pages and the flow id is checked
    When a GET to /sets/<set>/flows or a Flow detail is sent with a non-loopback Host
    Then the proxy returns 403
    When a Flow detail is requested with a flow id holding "../" (encoded) or an unknown id
    Then the response is 404, and an unknown set id is 404 too

  # AC9
  Scenario: the run writes no tracked file
    When the flows spec has run
    Then git status is unchanged

  # AC10 SEC MOD-1
  Scenario: hostile crawled text renders literally on both pages
    Given the hostile flow's name, step control label, state title and route hold the payloads
    When the Flows table and the hostile flow's Flow detail render
    Then window.__xss is undefined, no dialog fired, and the payloads are visible as literal text
    And a navigate step to a javascript: URL is plain text while an http: URL is a link with rel="noopener noreferrer"

  Scenario: a measured set with no declared flows says so, and its auto-flows toggle still works
    Given a crawl set measured with auto flows only
    When I open its Flows table
    Then it reads "No flows declared for this target yet. Accept a suggestion or add one to the measure config."
    And "Include auto flows" lists them

  Scenario: with more than five members, member tabs replace the side-by-side groups
    Given a crawl set with six members
    When I open its Flows table
    Then a "Members" tab list names all six, the first is current, and the table has one member group
    When I open the fourth tab
    Then the URL carries member=3 and the table's one member group is that member

  # Read library (node:test)
  Scenario: flow quantiles are within-set, per leaf, per viewport class, over every flow
    Given two members of one class and one of another
    Then flowQuantiles keys are "<leafId>@flow" then "<snapshotId>:<flowId>", mid-rank over ok values
    And n/a and failed values get no quantile, and members of another class or set are left out
    And a malformed set id or class is NotFoundError, and results are cached by content

  Scenario: flow ids are checked against both forms
    Then isFlowId accepts a declared slug ("publish-campaign", "sugg-4be1a09c") and "auto:<16 hex>"
    And refuses "../x", "auto:../x", "", over-long ids and non-strings

  Scenario: the seconds label comes from the read library
    Then flowTimingLabel(scores, timing) reads "relative/predicted (A klm@1, <preset in force>)"
