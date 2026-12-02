Feature: Suggestions panel (G1 item 11) - ranked, deduped across viewports, Accept / Reject / Priority through the CLI, rejected list
  Story: ui-suggestions-panel (epic ui-complexity-scoring, step 4b).
  /sets/<setId>/suggestions shows crawl set <setId>'s flow suggestions from loadSuggestions (C11, read
  through ui/lib/read.ts): New (ranked by the read library's order, grouped under a feature heading that
  links to Features, the first 25 then "Show all (n)"), Accepted (name, flow id linked to Flow detail,
  priority) and a collapsed Rejected list (name, evidence summary, rejection time, "Accept instead").
  Every write is one same-origin JSON POST to /api/flows, which runs the proxy guard, caps and validates
  the body, and spawns `ariadne flows accept|reject` through runAriadne (argv array, no shell,
  ARIADNE_CALLER=ui). No palette on this view. Spec for ui/e2e/suggestions.spec.ts and
  test/ui-flows-argv.test.ts.

  Background:
    Given the e2e runs root from make-runs.ts
    And the suggestions fixture set "sugview-signed-out-set-20261124T000000Z" (target "sugview") written by ui/e2e/fixtures/make-suggestions-set.ts:
      | member  | suggestions.json                                                                        |
      | desktop | "Publish a post", "Open billing", the hostile suggestion, 26 filler suggestions          |
      | tablet  | "Publish a post", "Log out", 26 filler suggestions                                       |
      | mobile  | "Publish a post", "Log out"                                                              |
    And desktop has a features.json naming the features the suggestions point at
    And the empty fixture set "sugempty-signed-out-set-20261124T000000Z" whose members have no suggestions.json
    And no overlay exists for target "sugview" in ARIADNE_HOME

  # ---------- list (AC1) ----------

  Scenario: Each suggestion appears once, ranked, with viewport badges, evidence and its feature group
    When /sets/<setId>/suggestions loads on the production standalone build
    Then the title reads "Suggested flows" with "n new · 0 accepted · 0 rejected"
    And every suggestion id of the three suggestions.json files appears exactly once on the page (after "Show all")
    And "Publish a post" shows the viewport tags desktop, tablet and mobile
    And each card shows its score as a number, "from -> to" in words and at most 5 evidence lines
    And each evidence line links to the evidence state's detail page
    And the cards keep the read library's order (score descending, then firstSeenAt, then id) within each feature group
    And the feature groups are ordered by their best-ranked suggestion
    And each feature heading links to /sets/<setId>/features?member=<a viewport of its suggestions>
    And the first 25 new suggestions are shown, then a "Show all (n)" button reveals the rest

  Scenario: Within a score tie the order follows firstSeenAt, also across the 25 cut
    Given filler suggestions that tie on score across the top-25 cut, each with a distinct firstSeenAt whose order differs from their id order
    When /sets/<setId>/suggestions loads
    Then the top 25 are the first 25 by score, then firstSeenAt, then id
    And within each feature group, cards with the same score appear in firstSeenAt order
    And no colour scale is used and status badges carry an icon and a word

  # ---------- accept (AC2) ----------

  Scenario: [SEC MOD-2] Accept with priority 3 spawns the pinned argv and the row moves to Accepted
    Given the suggestion "Publish a post" is new
    When the user types 3 into its Priority field and clicks Accept
    Then the stub CLI log gains exactly one line with argv ['flows','accept','--set=<setId>','--priority=3','--json','--','<id>'] and caller "ui"
    And the page refreshes from the read library
    And "Publish a post" is listed under Accepted with the flow id 'sugg-' + id.slice(0, 8) linking to /sets/<setId>/flows/<flowId>
    And its priority reads "priority 3"
    And focus moves to the heading of the next card

  # ---------- reject (AC3) ----------

  Scenario: [SEC MOD-2] Reject spawns the pinned argv and the suggestion appears in Rejected
    When the user clicks Reject on a new suggestion
    Then the stub CLI log gains exactly ['flows','reject','--set=<setId>','--json','--','<id>']
    And the suggestion appears in the "Rejected (n)" details list with its rejection time and "Accept instead"

  Scenario: [SEC MOD-2] A negative priority is sent as one token
    When the user types -3 into a card's Priority field and clicks Accept
    Then the stub CLI argv contains the single token '--priority=-3'

  Scenario: Accept instead on a rejected suggestion
    When the user opens "Rejected (n)" and clicks "Accept instead" on a row
    Then the stub CLI receives ['flows','accept','--set=<setId>','--json','--','<id>'] (no priority)
    And the suggestion is listed under Accepted

  Scenario: An invalid priority is caught in the card before any request
    When the user types 101 (or 2.5, or "abc") into a Priority field and clicks Accept
    Then the field shows "Priority must be a whole number from −100 to 100." linked by aria-describedby
    And no request is sent and the stub CLI log has no new line

  # ---------- CLI error (AC4) ----------

  Scenario: The designed not-found state, never raw stderr
    Given the stub CLI is set to answer {ok: false, error: {code: 'not-found'}} with a raw message
    When Accept is clicked on a card
    Then the card shows "Not found" and "This suggestion no longer exists. Reload the page." in a role=alert region
    And the raw message, stderr and any path are not on the page
    And the New, Accepted and Rejected lists are unchanged

  # ---------- guard and validation (AC5) ----------

  Scenario Outline: [SEC MOD-2] Hostile or malformed POSTs are refused before any spawn
    When a POST to /api/flows is sent with raw node:http with <request>
    Then the response status is <status>
    And a 400 names the field <field>
    And the stub CLI log has no new line

    Examples:
      | request                                       | status | field    |
      | Origin http://evil.example                    | 403    |          |
      | Sec-Fetch-Site cross-site                     | 403    |          |
      | no Origin                                     | 403    |          |
      | Content-Type text/plain                       | 415    |          |
      | Host evil.example:3301                        | 403    |          |
      | id "ABCDEF0123456789" / "../x" / 15 hex       | 400    | id       |
      | priority 101 / -101 / 2.5 / "3" / true        | 400    | priority |
      | action "export" / "rename" / "list"           | 400    | action   |
      | setId not listed / a path                     | 400    | setId    |
      | an extra key                                  | 400    | body     |
      | not JSON / not UTF-8                          | 400    | body     |
      | body over 4096 bytes                          | 413    | body     |
      | priority on a reject                          | 400    | priority |

  # ---------- no tracked writes (AC6) ----------

  Scenario: The UI writes no tracked file and never writes suggestions.json
    When the spec finishes
    Then `git status --porcelain` is what it was before the spec
    And every suggestions.json under the e2e runs root has the bytes it had before the spec

  # ---------- accessibility (AC7) ----------

  Scenario Outline: Zero axe violations in light and dark in every designed state
    Given the page is in the <state> state
    Then an axe scan (wcag2a, wcag2aa, wcag21a, wcag21aa) finds no violation in light and in dark

    Examples:
      | state                                       |
      | empty                                       |
      | list                                        |
      | accepted                                    |
      | rejected (details open)                     |
      | error (card not-found)                      |
      | error (overlay unreadable: "Could not read") |
      | field error (invalid priority)              |

  Scenario: Accept, Reject and Priority work from the keyboard alone
    When the user tabs to a card's Priority field, types a number, tabs to Accept and presses Enter
    Then the suggestion is accepted with that priority
    When the user tabs to another card's Reject and presses Space
    Then it is rejected
    And action buttons name their target ("Accept <name>", "Reject <name>")

  # ---------- hostile data (AC9) ----------

  Scenario: [SEC MOD-1] The hostile suggestion renders as literal text
    Given one suggestion's name holds HOSTILE_TEXT and its evidence detail holds JS_URL
    When the page renders on the production build
    Then window.__xss is undefined and no dialog fired
    And the payloads are visible as literal text
    And no link on the page has a javascript: href

  # ---------- read errors ----------

  Scenario: Unknown or malformed set id is the 404 page
    When /sets/<an unlisted or malformed id>/suggestions loads
    Then the response is 404

  Scenario: An overlay that cannot be read shows the designed error
    Given ARIADNE_HOME/targets/sugview/overlay.json is not valid JSON
    When the page loads
    Then it shows "Could not read suggestions" with a cause and a Retry link, never the parser's message

  # ---------- argv against the real CLI (AC8, node test) ----------

  Scenario: [SEC MOD-2] The route's argv runs against the real CLI
    Given a temp runs root with a crawl set and suggestions, and a temp ARIADNE_HOME
    When the argv built for accept (priority 3), accept (priority -3), accept (no priority) and reject runs as `node --import tsx src/cli.ts <argv>` with ARIADNE_CALLER=ui
    Then each exits 0 and the overlay holds the matching suggestionStatus and accepted flow sugg-<8 hex>
    And an unknown suggestion id answers the 'not-found' envelope
    And `flows export` and `flows rename` are refused by buildArgv before any spawn
