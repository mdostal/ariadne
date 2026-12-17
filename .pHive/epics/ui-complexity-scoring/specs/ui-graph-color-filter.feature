Feature: App graph colour-by and filters (ui-graph-color-filter, stretch S3)
  /graph/<snapshotId> (ui-graph-view) gains a "Colour by" control (any state-level raw leaf, grouped by
  family; family and complexity once a curves version resolves), the scope toggle and the curves selector
  (the States table's URL parameters, `scope` and `curves`, checked by curvesParam), three filters
  (coverage, route prefix, leaf quantile band) with "showing k of n", and a fill legend (ScoreScale).
  The server page reads loadScores(id, { curves }) and leafQuantiles(set, { viewportClass, scope }); it
  sends each node's mark (raw value, quantile, score or the designed words) for the chosen colour only.
  The browser bins what it was given (ui/lib/scale.ts) and computes no score or quantile.
  Recolouring and filtering restyle the Cytoscape canvas in place (classes in its stylesheet); the elkjs
  layout runs once per graph, never again for a colour, scope, curves or filter change.

  Background:
    Given every command runs through the lane wrapper (scripts/env.sh)
    And the UI is the production standalone build on 127.0.0.1:3301
    And beforeAll writes the colour fixture set "graphcolor-signed-out-set-20261123T000000Z" with
      ui/e2e/fixtures/make-graph-color-set.ts: one desktop member with 15 states and hand-written scores.json:
      | state | route             | coverage   | items.controls fold | items.controls page |
      | s1    | /                 | complete   | 3                   | 10                  |
      | s2    | /compose          | complete   | 9                   | 80                  |
      | s3    | /compose/review   | complete   | 4                   | 95                  |
      | s4    | /compose          | partial    | 12                  | 120                 |
      | s5    | /settings         | complete   | 7                   | 30                  |
      | s6    | /settings/profile | unexplored | 2                   | 18                  |
      | s7    | /settings/billing | complete   | 11                  | 45                  |
      | s8    | /help             | complete   | 5                   | 22                  |
      | s9    | /help/faq         | complete   | 1                   | 60                  |
      | s10   | /about            | complete   | 6                   | 12                  |
      | s11   | /blog             | complete   | 10                  | 70                  |
      | s12   | /blog/post        | complete   | 8                   | 50                  |
      | s13   | /status           | complete   | n/a                 | n/a                 |
      | s14   | /xss/<payload>    | complete   | failed              | failed              |
      | s15   | /legal            | complete   | (absent)            | (absent)            |
    And s14's title is HOSTILE_TEXT and its route carries the HTML and script payloads
    And afterAll removes the set and its member, and `git status` is what it was before

  # ---------- AC1: relative colour before calibration ----------

  Scenario: colour by items.controls at "Whole page" with curves none uses the relative palette
    Given curves "none"
    When I open the graph and pick "items.controls" in "Colour by" with scope "Whole page"
    Then every ok node's canvas fill equals var(--relative-q<bin>) where bin is the quintile of its
      within-set mid-rank quantile (hand-computed: s1 Q1, s10 Q1, s6 Q2, s8 Q2, s5 Q2, s7 Q3, s12 Q3,
      s9 Q4, s11 Q4, s2 Q4, s3 Q5, s4 Q5), the same quantiles src/read/scores.ts quantilesOf returns
    And each list row shows the value as a relative chip ("Q5 … 120 controls")
    And the legend reads "relative (within-set quantile, not a score)" with what it was computed over
    And the elkjs layout ran once: the node positions did not change and no new layout started

  # ---------- AC2: family and complexity disabled until calibrated ----------

  Scenario: family and complexity options read "not yet calibrated" with curves none
    Given curves "none"
    When the "Colour by" menu opens
    Then every family option and the complexity option is disabled and its text ends "not yet calibrated"
    And a URL asking for color=family:items under curves none falls back to no colour

  # ---------- AC3: the calibrated switch ----------

  Scenario: with the test curves, the Items family uses the score palette and an uncalibrated leaf stays relative
    Given curves "scoring-curves@0-test" (the repo test curves file)
    When I colour by the Items family
    Then each node with an Items score is filled var(--score-<step>) for its score, the list shows a score pill
      with "basic average", and the legend shows "score (basic average)" with the curves name
    And s14 (a failed Items leaf) reads "failed leaf" with the no-value style
    When I colour by items.inputs (no anchor in that file)
    Then the nodes use the relative palette and the legend reads "relative"

  # ---------- AC4: missing values ----------

  Scenario: n/a, failed and not measured get the neutral fill with a dotted outline
    When I colour by items.controls
    Then s13 ("n/a (not counted)"), s14 ("failed") and s15 ("not measured") have the neutral fill and a dotted outline
    And the legend lists "no value"

  # ---------- AC5: filters ----------

  Scenario: coverage complete and top 25 % on items.controls (Whole page)
    Given colour by items.controls at "Whole page"
    When I set coverage "complete" and band "top 25 %"
    Then only s2 and s3 remain (s4 is in the top 25 % but partial): the text reads "showing 2 of 15"
    And the canvas shows 2 state nodes and exactly the drawn edges between s2 and s3
    And the node list shows the same 2 states with their values
    And the URL carries cov=complete and band=25 and a reload restores them
    When I set band "top 10 %"
    Then no state matches: "No states match these filters." with a "Clear filters" button that restores all 15
    When I pick route prefix "/settings"
    Then only the /settings, /settings/profile and /settings/billing states remain

  Scenario: filter parameters are allowlisted and never echoed
    When the URL carries an unknown cov, band, prefix, color or scope value
    Then each falls back to its default and the value does not appear in the page

  # ---------- AC6: scope ----------

  Scenario: the scope toggle switches a fold/page leaf; a whole-scope leaf ignores it
    Given colour by items.controls
    When I toggle "Above the fold" and "Whole page"
    Then the values and bins switch to that scope's raw values and quantiles (s3: 4 controls Q2 fold, 95 controls Q5 page)
    When I colour by connectivity.betweenness and toggle the scope
    Then every node keeps the same value and fill, tagged "whole"

  # ---------- AC7: accessibility and legends ----------

  Scenario: axe is clean in each colour mode and with filters, light and dark; every mode has a legend
    When the page shows no colour, a relative leaf, a calibrated family, and a filtered view
    Then axe reports zero violations in light and dark for each
    And each mode shows a fill legend
    And the selected node's coloured-by value is printed as text in the details panel

  # ---------- AC8 and guards ----------

  Scenario: [SEC MAJ-1] colour and filter changes raise no CSP violation and render no inline style
    When I change colour, scope, curves and filters
    Then no securitypolicyviolation, CSP console message or page error is seen
    And the new sources hold no inline style prop and no colour literal (unit guard); fills come from the
      globals.css palette tokens through Cytoscape's stylesheet

  Scenario: [SEC MOD-1] crawled text in the list, details, route prefixes and values stays literal
    Given armXss and the hostile state s14
    When I colour by items.controls and select s14
    Then the hostile title and route render as literal text and expectNoXss passes with them in `shown`

  Scenario: the e2e writes no tracked file
    Then `git status --porcelain` after the run equals the one before it
