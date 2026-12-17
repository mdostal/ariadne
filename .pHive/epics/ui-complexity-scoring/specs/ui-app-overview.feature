Feature: App overview (G1 item 6) - compactness, stratum, share at levels >= k, coverage and completeness by feature
  Story: ui-app-overview (epic ui-complexity-scoring, step 3b).
  /snapshots/<id>/overview shows one crawl-set member's app block from scores.json (C2), read through
  loadScores (C3/C11): the app ScoredSubject, the app leaves by registry family, the coverage counts
  across states, and a completeness-by-feature table joined with features.json names (loadFeatures, C7)
  and, per viewport, scores-set.json featureCompleteness (loadSetScores, C11). Nothing in ui/ computes a
  leaf, a score or a coverage class; the only arithmetic is the pinned display ratio
  complete / (complete + partial + unexplored).

  Background:
    Given the e2e runs root from make-runs.ts (set A measured as a set, set B not measured, the xss-fixture snapshot)
    And the overview fixture set "overview-signed-out-set-20261122T000000Z" written by ui/e2e/fixtures/make-overview-set.ts:
      | member  | states (complete/partial/unexplored) | app leaves                                                    | features.json                    |
      | desktop | 3 / 1 / 1                            | compactness 0.41666, stratum 0.18333, shareAtLevelK 0.33333   | Publish, HOSTILE_TEXT            |
      | mobile  | 4 / 0 / 0                            | compactness n/a, stratum failed, shareAtLevelK absent         | Publish, HOSTILE_TEXT (no /legal) |
    And its scores-set.json featureCompleteness holds Publish and the hostile feature for both members and "/legal|" for mobile only
    And every fixture scores.json is fresh, with measureConfig.levelsK = 3

  # ---------- read library ----------

  Scenario: loadSetScores returns the crawl set's validated scores-set.json
    Given a crawl set whose scores-set.json is a valid SetScoresFile for that set
    When loadSetScores(setId) runs
    Then it returns the parsed file, featureCompleteness keyed by FeatureId then member snapshot id

  Scenario: loadSetScores distinguishes "not measured as a set" from a damaged file
    Given a crawl set with no scores-set.json
    When loadSetScores(setId) runs
    Then it throws NoScoresError (a NotFoundError)
    And for a scores-set.json that is not JSON, not a SetScoresFile, or another set's file it throws an error that is not a NotFoundError

  Scenario Outline: [SEC MOD-4] loadSetScores refuses hostile set ids with not-found
    When loadSetScores is called with <input>
    Then it throws NotFoundError and nothing outside the runs root is read
    Examples:
      | input                                                               |
      | "../x"                                                              |
      | an absolute path to a valid set directory                           |
      | a valid set id whose directory is a symlink outside the runs root   |
      | a valid set id whose scores-set.json is a symlink outside the root  |

  # ---------- figures (AC1, AC2) ----------

  Scenario: each structure figure equals the scores.json app value (AC1)
    When /snapshots/<desktop>/overview renders
    Then the tiles are a <dl> with Compactness, Stratum and "Share of states at levels >= 3"
    And each tile shows the app value to two decimals ("0.42", "0.18", "0.33"), its unit "ratio", its range "0–1" and the coverage badge "partial"
    And the share tile also reads "33 % of reachable states"
    And the k in the label comes from scores.json measureConfig.levelsK
    And the same parity holds for set A's desktop member, read from its real scores.json

  Scenario: no-value app leaves use the designed words (rule (c))
    When /snapshots/<mobile>/overview renders
    Then Compactness reads "n/a (not counted)", Stratum reads "failed" and the share tile reads "not measured"

  Scenario: calibration wording before and after selecting curves (AC2)
    Given curves=none
    When the desktop overview renders
    Then App complexity reads "not yet calibrated", "basic average · 0 of 2 families", "Levels: not yet calibrated" and "Connectivity: not yet calibrated"
    And every structure tile says "uncalibrated"
    When curves=scoring-curves@0-test is selected (it anchors no app leaf)
    Then every structure tile still says "uncalibrated" and App complexity shows "0 of 2 families"
    And the score legend names the curves version

  # ---------- coverage and the partial notice (AC6) ----------

  Scenario: a partial crawl shows the rule (g) notice next to the structure figures
    When the desktop overview renders
    Then a note reads "Partial crawl. 3 complete · 1 partial · 1 unexplored." and says the structure figures are provisional
    And the coverage line reads "5 states" with 3 complete, 1 partial, 1 unexplored
    When the mobile overview renders (every state complete)
    Then there is no partial-crawl note

  # ---------- completeness by feature (AC3, AC4, AC5) ----------

  Scenario: the completeness table, lowest ratio first (AC3)
    When the desktop overview renders
    Then the table has one row per app.completenessByFeature entry: the hostile feature (1/1/1, 33 %) then Publish (2/0/0, 100 %)
    And each row shows the feature name from features.json and its route prefix, with counts equal to the app block

  Scenario: a feature id with no features.json entry (design decision)
    When the mobile overview renders
    Then the "/legal|" row shows its id and the tag "unnamed feature"

  Scenario: per-viewport columns from scores-set.json (AC4)
    When the desktop overview renders with per=viewport
    Then the header has a group row naming each member by viewportName ("desktop", "mobile")
    And each member's group shows that member's counts from featureCompleteness[F][snapshotId] and its ratio
    And a feature a member does not have reads "not in this member" in that member's group
    And the toggle is a checkbox, checked

  Scenario: no feature inventory (AC5)
    Given set A's desktop member, which has no features.json and an empty completenessByFeature
    When its overview renders
    Then the table area reads "No feature inventory for this snapshot." with the command that produces one
    And the app figures still render

  # ---------- states, axe, security (AC7, AC8, MOD-1) ----------

  Scenario: not measured, stale and entry links
    Given set B's desktop member (no scores.json)
    Then its overview reads "Not measured yet" with the measure command, and no tiles
    And the crawl-set list and the set page link each crawled member to its App overview
    And the States table's snapshot tabs link to the App overview, which marks itself aria-current

  Scenario: axe in light and dark (AC7)
    When @axe-core/playwright scans the default, per-viewport, curves-selected and empty states in light and dark
    Then there are zero violations, and every coverage badge is an icon plus a word

  Scenario: unknown and hostile ids, hostile params, no writes (AC8)
    When /snapshots/../x/overview, /snapshots/nope/overview or a '..' encoded id is requested
    Then the response is 404
    And hostile curves and per parameters are ignored and never echoed
    And git status --porcelain is unchanged after the run

  Scenario: [SEC MOD-1] hostile crawled text renders as text
    When the desktop overview renders a feature named HOSTILE_TEXT with a route prefix holding the script payload
    Then window.__xss is undefined, no dialog fired, and both payloads are visible as literal text
    And every link on the page is a same-origin path (no crawled URL is linked; none is javascript:)
    And the xss-fixture snapshot's overview (not measured) runs no script either
