Feature: Features view (G1 item 9) - features ranked with flows-mode walkthrough results, including not-found
  Story: ui-features-view (epic ui-complexity-scoring, step 2c).
  /sets/<setId>/features?member=<viewportName> shows one crawl-set member's features.json (loadFeatures, C7)
  as a sortable table, and every walkthrough of its walkthroughs.json (loadWalkthroughs, C7) with a status
  badge: on its feature's row when Walkthrough.featureId equals a Feature.id, otherwise under "Flows not
  tied to a feature". The view is read-only (no API route, no CLI spawn) and computes no coverage: the
  counts and the ratio come from features.json. Spec for ui/e2e/features.spec.ts.

  Background:
    Given the e2e runs root from make-runs.ts
    And the features fixture set "featview-signed-out-set-20261123T000000Z" written by ui/e2e/fixtures/make-features-set.ts:
      | member    | features.json                                              | walkthroughs.json                                                    |
      | desktop   | 5 features (ties on state count and on ratio; one hostile) | reached, pending, not-found (featureId null, fallback used), not-found tied, reached with an unknown featureId, hostile reached |
      | tablet    | 2 features                                                 | none                                                                 |
      | mobile    | none                                                       | not-found (featureId null, no fallback), pending with a featureId    |
      | 1920x1080 | featuresVersion 2 (another version)                        | none                                                                 |

  # ---------- table contents ----------

  Scenario: The table shows every feature of the member with its figures
    When /sets/<setId>/features loads on the production standalone build
    Then the default member is the first crawled member, desktop
    And the table has one row per feature in desktop's features.json (5 rows)
    And each row shows name, routePrefix, navLabel ("none" when null), the state count (states.length)
    And each row shows the coverage counts complete / partial / unexplored, each as an icon plus a number with the word as text
    And each row shows coverage.ratio as a whole percentage ("75 %")
    And the title reads "Features · 5" and "unassigned states: <unassigned.length>" is shown

  # ---------- sorting ----------

  Scenario Outline: Sorting by state count and by coverage ratio, ties broken by feature id
    Given the Features table for desktop
    When the user sorts by <column> <direction>
    Then the row order equals the same sort computed in the test from features.json, ties by feature id ascending
    And the sorted header has aria-sort="<aria>" and the other sortable header aria-sort="none"
    And the URL's ?sort= is "<param>" and a reload keeps the order
    Examples:
      | column      | direction  | aria       | param       |
      | state count | descending | descending | states:desc |
      | state count | ascending  | ascending  | states:asc  |
      | ratio       | descending | descending | ratio:desc  |
      | ratio       | ascending  | ascending  | ratio:asc   |

  Scenario: Sorting is operable by keyboard and announced
    Given the Features table
    When the user tabs to a sort button and presses Enter
    Then the order changes, aria-sort changes, and a polite live region announces the new sort

  Scenario: A malformed ?sort= falls back to the default and is never echoed
    When the page loads with ?sort=<script>
    Then the rows are in the default order (state count descending) and the value appears nowhere on the page

  # ---------- walkthrough badges ----------

  Scenario: A reached flow on its feature's row
    Then the Publish row's Flows cell shows a "Reached" badge (check icon + word) and the flow id "publish-post"
    And the flow id links to /snapshots/<desktopId>/states/<reachedState>

  Scenario: A pending flow shows its badge only
    Then the Settings row shows a "Pending" badge (ellipsis icon + word) with "change-email" and no link

  Scenario: A not-found flow with featureId null is listed under "Flows not tied to a feature"
    Then "export-data" appears in the "Flows not tied to a feature" section with a "Not found" badge (x icon + word)
    And it reads "explored 64 states" and "fallback used"
    And a not-found flow tied to a feature shows "explored <n> states" on its row and no "fallback used" when fallbackUsed is false
    And a walkthrough whose featureId matches no feature is listed in the untied section too

  Scenario: No walkthrough is ever hidden
    Then every walkthrough in walkthroughs.json appears exactly once on the page (by flow id and position)

  Scenario: Status is never colour alone and no score palette is used
    Then every walkthrough badge holds an aria-hidden icon and a word
    And no element on the page uses the score palette or a relative chip (counts and ratios are text)

  # ---------- members ----------

  Scenario: Switching member
    Given the member tabs, named from listCrawlSets()
    When the user follows "tablet 768×1024"
    Then the URL's ?member= is "tablet" and the table shows tablet's features
    And the current member tab has aria-current="page"

  Scenario: An unknown member and an unknown set
    When ?member=nope (or a malformed value) is requested
    Then the designed not-found state "No member with this name in this set." renders with the member tabs, and the value is never echoed
    And /sets/<unknown or malformed setId>/features is the 404 page

  # ---------- empty and version states ----------

  Scenario: A member with no features.json
    When ?member=mobile loads
    Then it reads "No feature inventory yet: run ariadne features <run-dir>"
    And mobile's walkthroughs still appear, all under "Flows not tied to a feature"

  Scenario: A member with features.json but no walkthroughs.json
    When ?member=tablet loads
    Then the features table renders and the walkthroughs notice reads "No walkthroughs: crawl with --mode flows"

  Scenario: A featuresVersion mismatch
    When ?member=1920x1080 loads
    Then it reads "Re-derive needed: the feature file is from another version." naming ariadne features <run-dir>, with HTTP 200 and no crash

  # ---------- accessibility, security, read-only ----------

  Scenario Outline: axe is clean in light and dark in every designed state
    When the page is in the <state> state
    Then @axe-core/playwright reports zero violations (wcag2a, wcag2aa, wcag21a, wcag21aa) in light and in dark
    Examples:
      | state            |
      | populated        |
      | sorted           |
      | empty            |
      | no walkthroughs  |
      | version mismatch |
      | unknown member   |

  Scenario: [SEC MOD-1] Hostile feature text renders as literal text
    Given desktop's features.json has HOSTILE_TEXT in one feature name and nav label and SCRIPT_PAYLOAD in its route prefix
    And a walkthrough flow id holds HTML_PAYLOAD and its reachedState is a javascript: URL
    When the page renders on the production build
    Then window.__xss is undefined, no dialog fired, and both payloads are visible as literal text
    And the malformed reachedState is plain text, never a link, and no anchor has a javascript: href

  Scenario: The page is read-only
    Then no API route was added, the stub CLI was not called, and git status --porcelain is unchanged after the e2e
