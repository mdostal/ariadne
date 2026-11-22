Feature: States table (G1 item 5, view 5a) with family-grouped column picker, presets, relative quantile colour and curves selector
  Story: ui-states-table (epic ui-complexity-scoring, step 3a).
  The minimal states index at /snapshots/<id>/states (ui-crawl-sets-list) is replaced by the States
  table on the same route. It reads only through @ariadne/read: loadScores, the new leafQuantiles and
  loadSetViewports, and the leaf registry. Nothing in ui/ computes a score or a quantile.

  Background:
    Given the e2e runs root from make-runs.ts (set A measured, set B not measured, the xss-fixture snapshot)
    And the table fixture set "table-signed-out-set-20261121T000000Z" written by ui/e2e/fixtures/make-table-set.ts:
      | member  | class   | states | notes                                                                 |
      | desktop | desktop | 3      | items.controls page 4, 9, 9; one n/a leaf; one leaf not measured       |
      | mobile  | mobile  | 5      | items.links 7, 2, n/a, failed, not measured; one state with HOSTILE_TEXT |
    And every fixture scores.json is fresh (graphHash, measureConfigHash, measureVersion, registryVersion match)

  # ---------- read library ----------

  Scenario: leafQuantiles hand-check on a 3-state set (AC2)
    Given a crawl set whose desktop member has items.controls page values 4, 9 and 9
    When leafQuantiles(setId, { viewportClass: "desktop", scope: "page" }) runs
    Then items.controls@state maps "<snapshot>:<s1>" to 1/6, "<snapshot>:<s2>" to 2/3 and "<snapshot>:<s3>" to 2/3
    And the quintile bins are Q1, Q4 and Q4

  Scenario: quantiles are per viewport class and per scope, over ok values only
    Given a set with a desktop and a mobile member
    When leafQuantiles runs for class "mobile"
    Then only mobile members' states appear as keys
    And n/a, failed and absent values have no quantile and are not counted in n
    And a leaf with only a 'whole' value is included under both "fold" and "page"

  Scenario: leafQuantiles caches by content, not by path
    Given leafQuantiles ran once for a set
    When it runs again with the same files
    Then the same frozen result is returned without re-parsing scores.json
    And when a member's scores.json bytes change, the next call returns the new quantiles

  Scenario Outline: [SEC MOD-4] leafQuantiles and loadSetViewports refuse hostile set ids with not-found
    When <fn> is called with <input>
    Then it throws NotFoundError and nothing outside the runs root is read
    Examples:
      | fn               | input                                                             |
      | leafQuantiles    | "../x"                                                            |
      | leafQuantiles    | an absolute path                                                  |
      | leafQuantiles    | a valid set id whose directory is a symlink outside the runs root |
      | loadSetViewports | "../x"                                                            |
      | loadSetViewports | a valid set id whose directory is a symlink outside the runs root |

  Scenario: the front door stays id-only
    Then src/read/index.ts exports exactly the FRONT_DOOR allowlist, each entry with a reason (LEAF_REGISTRY: data, reads nothing)
    And createReadApi() exposes leafQuantiles and loadSetViewports, each with READ_INPUT_CASES rows

  # ---------- the table ----------

  Scenario: relative colouring before calibration (AC1)
    Given the table fixture desktop member and the curves selection "none"
    When /snapshots/<desktop>/states renders
    Then the h1 reads "States · 3"
    And each raw-leaf cell shows its raw value with its unit
    And each ok raw-leaf cell carries the quintile tag of its within-set quantile (Q1..Q5) and the matching relative class
    And every raw-leaf column header carries the "relative" tag and its unit
    And the legend's first line reads exactly "relative (within-set quantile, not a score)"
    And the legend names what it was computed over ("desktop class · Whole page · n = 3 states")

  Scenario: rendered bins match the hand-checked quantiles (AC2)
    Then the items.controls cells of s1, s2 and s3 read Q1 4, Q4 9 and Q4 9

  Scenario: no curves versions (AC3)
    Given a server with no curves source at all (no ARIADNE_HOME/curves, no ARIADNE_CURVES_REPO)
    When the table renders
    Then the curves selector has the single option "none (uncalibrated)"
    And every family and complexity cell reads "not yet calibrated"

  Scenario: selecting the test curves switches calibrated cells to the score palette, no re-measure (AC4)
    Given the test curves file copied into ARIADNE_HOME/curves
    When "scoring-curves@0-test" is selected in the curves selector and applied
    Then items.controls, items.actions and groupings.landmarks cells show a score pill (score palette) next to the raw value
    And their headers carry the "score" tag
    And items.inputs cells stay "relative"
    And the legend shows "score (basic average)" and the curves version
    And the Items family cell shows a 0-1 number, "basic average" and "2 of 13 leaves"
    And the fixture scores.json bytes are identical before and after

  Scenario: column picker (AC5)
    When the Columns disclosure is opened
    Then leaves are listed in one fieldset per family from the leaf registry, each with a "k of n" count
    And presets "Overview", "Items" and "Structure" apply in one click (aria-pressed on the active one)
    And "Flows" is listed disabled with the reason "Flows columns are per flow: open the Flows table"
    And the picker shows "k of 7 groups shown"
    And at 7 groups every control that would add an 8th group is disabled with the visible text "7 groups shown. Remove a group to add another." (pure-logic test; the Epic 1 registry has 2 families, so the e2e cannot reach 7)
    And a cols URL asking for more than 7 groups is clamped by the server to 7

  Scenario: sorting, scope and member toggles (AC6)
    When the items.controls header button is clicked
    Then rows order by raw value ascending and the header has aria-sort="ascending"
    When it is clicked again
    Then rows order descending with aria-sort="descending"
    And for items.links on the mobile member, "n/a", "failed" and "not measured" rows are last in both directions
    When the scope is switched to "Above the fold"
    Then cells show fold values
    When the member tab "mobile" is followed
    Then the mobile member's states show with quantiles over the mobile class

  Scenario: palettes come only from the globals.css tokens (AC7)
    Then ScoreScale.tsx, ColumnPicker.tsx, the states page and their CSS hold no hex or rgb colour literal and no palette constant array
    And every palette colour reference is var(--relative-q1..q5) or var(--score-1..5)
    And ui/app/globals.css declares exactly the ten palette tokens and two scale-ink tokens it had

  Scenario: the minimal index is replaced, not duplicated (AC8)
    Then there is exactly one page file for /snapshots/[id]/states
    And every row's route links to /snapshots/<id>/states/<stateId>
    And "/snapshots/a..b/states", an encoded "..", an unknown id and "/snapshots/sets/states" return 404
    And ui/e2e/crawl-sets.spec.ts passes with its states-index assertions updated only for the table's markup

  Scenario: group by route, coverage and stale badges (AC9)
    When "Group by route" is on
    Then rows are grouped under a row header naming the route and its state count
    And each row shows its coverage as icon plus word
    And set A's tablet member (graph.json rewritten) shows "Re-measure needed: graph changed"

  Scenario: accessibility (AC10)
    Then axe (wcag2a, wcag2aa, wcag21a, wcag21aa) finds zero violations in light and dark for the default, curves-selected and picker-open states
    And every coloured cell also carries its value text and its Q tag or score number

  Scenario: no tracked-file writes (AC11)
    When the e2e run finishes
    Then git status --porcelain is unchanged

  Scenario: [SEC MOD-1] hostile crawled text
    Given armXss(page)
    When the xss-fixture snapshot's table and the table fixture's mobile member (a state titled HOSTILE_TEXT) render, with group-by-route on
    Then window.__xss is undefined, no dialog fired, and both payloads are visible as literal text
    And the table renders no crawled URL as a link (route links are built from validated ids only)
    And hostile cols, sort, scope and curves query values are ignored, never reflected as markup
