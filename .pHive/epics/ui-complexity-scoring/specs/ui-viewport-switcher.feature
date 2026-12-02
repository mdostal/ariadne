Feature: Viewport switcher on State detail: the "same route" in other viewports (ui-viewport-switcher)
  On /snapshots/<id>/states/<stateId>, a ViewportSwitcher at the top of the right column lists every
  member of the state's crawl set, in set order, and jumps to the state with the same route there
  (G1 brief view 3a, rule (e)). "Same route" is the one key of src/measure/same-route.ts
  (sameRouteKey: route + sorted dialogs + sorted selected tabs); the read function sameRoute (C11)
  imports it and buildSameRoute, so the UI and scores-set.json agree by construction. The words are
  "same route", never "same state". No scores, quantiles or score colours; no side-by-side compare.

  Background:
    Given every command runs through the lane wrapper (scripts/env.sh)
    And the e2e runs root from ui/e2e/fixtures/make-runs.ts: set A, set B (mobile pending), the
      synthetic xss-fixture snapshot, and synthetic set C (written by make-runs.ts --set-c)
    And the UI is the production standalone build on 127.0.0.1:3301

  # ---------- read library: sameRoute (test/read-same-route.test.ts) ----------

  Scenario: sameRoute over an unmeasured 3-member set computes the index with buildSameRoute
    Given a hand-built set: desktop, tablet and mobile members, no scores-set.json
    When sameRoute(setId, desktopId, stateId) runs for a desktop state
    Then it returns one key per OTHER member (the desktop snapshot is not a key)
    And each value is the sorted state ids of that member whose sameRouteKey equals the source state's key
    And a member with no such state maps to []
    And the result equals the lookup in buildSameRoute(<every member's states>)

  Scenario: sameRoute reads scores-set.json when it is current, and both sources agree
    Given the same set measured with measureSet (scores-set.json with every member's graphHash)
    When sameRoute runs for every state of every member
    Then each result equals the result computed with scores-set.json removed
    And with scores-set.json's sameRoute replaced by a marked index (hashes untouched), the marked index is what is returned

  Scenario Outline: a scores-set.json that is not current is never used
    Given the measured set and <change>
    When sameRoute runs
    Then it returns the index computed from the member graphs (the marked index is ignored)

    Examples:
      | change                                                                 |
      | one member's graph.json bytes changed after measure                     |
      | scores-set.json names another set id                                    |
      | scores-set.json is malformed                                            |
      | a member crawled after measure is missing from scores-set.json          |
      | scores-set.json is a symlink                                            |

  Scenario: pending and unreadable members are not keys
    Given a set whose mobile member is pending and whose tablet member's graph is unreadable
    When sameRoute runs for a desktop state
    Then the result has no key for either (the page draws "not crawled" from the manifest)

  Scenario Outline: [SEC MOD-4] sameRoute validates its three ids and stays under the runs root
    When sameRoute(<setId>, <snapshotId>, <stateId>) runs
    Then it throws NotFoundError, and nothing outside the runs root is read

    Examples:
      | setId                                | snapshotId            | stateId          |
      | '../x'                               | a member              | a state          |
      | a valid set id whose directory is a symlink resolving outside the runs root | its member | a state |
      | the set                              | '../x'                | a state          |
      | the set                              | a member directory that is a symlink out of the root | a state |
      | the set                              | a snapshot that is not a member | a state |
      | the set                              | a member              | '../x'           |
      | the set                              | a member              | an unknown state |

  Scenario: the front door stays id-only
    Then createReadApi() gains only sameRoute(set id, snapshot id, state id), listed in READ_API_METHODS
    And READ_INPUT_CASES in test/read.test.ts holds its hostile rows
    And nothing reachable from src/read imports node:sqlite, playwright, src/store.ts or the crawler

  # ---------- UI (ui/e2e/viewport-switcher.spec.ts) ----------

  Scenario: several matches and no match (set C, desktop S2 on '/b')
    When S2's detail page loads
    Then the switcher's heading is "Same route in other viewports" with the brief's helper text
    And desktop is shown as "desktop 1440×900 · this view" with aria-current="true" and no link
    And tablet is a disclosure button "tablet 768×1024 · 2 same-route states"
    And opening it lists both tablet states as links (title, dialogs/tabs, first 8 characters of the id)
    And mobile reads "no same-route state in mobile" with no link

  Scenario: one match per member (set C, desktop S1 on '/a')
    When S1's detail page loads
    Then tablet and mobile are each one link labelled "<viewport> <width>×<height>"
    And each opens /snapshots/<memberId>/states/<matchId>
    And following one shows that member's state detail with the switcher again, that member now current

  Scenario: not crawled, and no crawl set
    Given set B (mobile pending)
    When a desktop state's detail page loads
    Then the mobile entry reads "mobile: not crawled"
    And for the xss-fixture snapshot (crawlSet null) no switcher renders

  Scenario: wording
    Then the heading and every entry say "same route" (where they say anything about routes) and never "same state"

  Scenario: keyboard only
    When the user tabs through the switcher
    Then every link and the chooser button are reached
    And Enter (and Space) open the chooser; arrow keys move between its links
    And Escape closes it and returns focus to its button

  Scenario: axe in every switcher state
    When the state detail page is scanned with @axe-core/playwright (wcag2a, wcag2aa, wcag21a, wcag21aa)
      in light and dark, with the switcher showing match, no match, several matches (open and closed)
      and not crawled
    Then there are zero violations

  Scenario: [SEC MOD-1] hostile crawled text in the switcher
    Given set C's desktop S3, whose route and dialog hold the payloads, with two tablet states titled HOSTILE_TEXT
    When its detail page loads and the chooser is opened
    Then window.__xss is undefined, no dialog fired, and the payloads are visible as literal text
    And no link has a javascript: href; every crawled http(s) link has rel="noopener noreferrer"
