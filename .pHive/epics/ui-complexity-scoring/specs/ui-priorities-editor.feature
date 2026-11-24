Feature: Priorities editor writing the target overlay through the CLI (G1 item 8, wireframe frame v8)
  Story: ui-priorities-editor (epic ui-complexity-scoring, step 2b).
  /targets/<target>/priorities lists the overlay's priority rules (loadOverlay, C11) and lets the user
  add a rule, change a rule's weight, or remove one. Every write is browser fetch -> /api/priorities ->
  proxy.ts (loopback Host, same-origin, JSON) -> schema validation -> runAriadne(['priorities', verb],
  options, positionals): an argv array of `--name=value` tokens, `--json`, then `--` and the id. No shell,
  no file written by the UI. A running crawl picks the change up at its next checkpoint.

  Background:
    Given the production standalone build runs with ARIADNE_BIN set to the stub CLI
    And ARIADNE_HOME is the e2e home under /pantheon (TMPDIR from scripts/env.sh)

  # ---------- list (AC1) ----------
  Rule: the table shows the overlay's rules in overlay order

  Scenario: three rules are listed with match, pattern or feature, signed weight, source and time (AC1)
    Given the overlay of target "fixture" holds 3 priority rules (route /compose* +10 cli, feature Settings +5 ui, route /about* -5 cli)
    When /targets/fixture/priorities loads
    Then the table shows 3 rows in overlay order
    And each row shows its match type, pattern or feature, weight "+10" / "+5" / "−5", source and set time
    And the line "Changes apply to a running crawl at its next checkpoint." is shown

  Scenario: an unknown or malformed target is the 404 page
    When /targets/NOT_A_SLUG/priorities or /targets/no-such-target/priorities loads
    Then the response is 404 with the designed not-found page, and the value is not echoed

  Scenario: an overlay that fails validation renders the designed error, never the validator's text
    Given the overlay of a target is not valid JSON or has another overlayVersion
    When its priorities page loads
    Then the page says "Could not read the overlay" with a designed cause and a Retry link, and no add form

  # ---------- add (AC2) ----------
  Rule: Add a rule spawns exactly the pinned set argv

  Scenario: add route /help* weight -20 (AC2, SEC MOD-2)
    When the add form is filled with route "/help*" and weight "-20" and submitted
    Then the stub receives exactly ['priorities','set','--target=fixture','--route=/help*','--weight=-20','--source=ui','--json'] with ARIADNE_CALLER=ui
    And the table re-renders with the new row "/help*" "−20" "ui"

  Scenario: an option-like pattern stays one token (SEC MOD-2)
    When a rule with route "--target=other" is posted
    Then the stub receives the single token '--route=--target=other' and no overlay exists for "other"

  Scenario: Saving state
    Given the stub answers slowly
    When a rule is submitted
    Then the form is disabled and reads "Saving…" until the answer lands

  # ---------- edit weight ----------
  Rule: Edit weight in place re-sets the same match

  Scenario: edit the weight of a row
    When "Edit weight" is pressed on a row, the weight changed to 25 and Save pressed
    Then the stub receives the set argv for that row's match with --weight=25 and --source=ui
    And the row keeps its place and shows "+25" and source "ui"
    And Cancel (or Escape) leaves the row unchanged without a spawn

  # ---------- remove (AC3) ----------
  Rule: Remove asks in the row, then spawns the pinned rm argv

  Scenario: remove a row (AC3, SEC MOD-2)
    When "Remove" is pressed on a row, the row asks "Remove this rule?" and "Remove" is confirmed
    Then the stub receives exactly ['priorities','rm','--target=fixture','--json','--','<id>']
    And the row disappears and focus moves to the next row's first action (or the add form)

  Scenario: Keep cancels the removal without a spawn

  Scenario: the CLI answers not-found (AC3)
    Given the rule was removed outside the UI after the page loaded
    When its removal is confirmed
    Then the CLI envelope {ok: false, error: {code: 'not-found'}} renders "Not found" and its designed message in a role=alert region
    And the stub's raw message is never shown, and the table is unchanged

  Scenario: any other CLI error renders its designed title and message
    Given the stub answers {ok: false, error: {code: 'lock-held', message: <raw>}}
    When a rule is added
    Then the designed title and message for lock-held show under the form, never <raw>

  # ---------- validation (AC4, AC10) ----------
  Rule: invalid input is refused with 400 before any spawn, and the form shows the field error

  Scenario Outline: invalid input (AC4)
    When <body> is posted to /api/priorities
    Then the response is 400 with error code invalid-config and field <field>
    And the stub was not spawned
    Examples:
      | body                                     | field  |
      | empty pattern                            | match  |
      | pattern of 201 characters                | match  |
      | pattern with a control character         | match  |
      | pattern with an invisible format char    | match  |
      | pattern with 9 '*'                       | match  |
      | weight "abc" (not a number)              | weight |
      | weight 1001 / -1001                      | weight |
      | target "Not_A_Slug" / "../x"             | target |
      | extra body key                           | body   |

  Scenario: the form shows the field error from the API (AC4)
    When the add form is submitted with an empty pattern, a 201-character pattern, or weight "abc" / 5000
    Then the API answered 400, nothing was spawned
    And the field shows "Pattern is required (1–200 characters)." or "Weight must be a number between −1000 and 1000." linked by aria-describedby

  Scenario: a DELETE with a malformed id is refused (AC10)
    When a DELETE with id "p-1234567", "../p-12345678" or "--json" is sent
    Then the response is 400 and nothing was spawned

  # ---------- guards (AC5) ----------
  Rule: proxy.ts guards both methods before the route runs

  Scenario Outline: guard rejections (AC5)
    When a <method> to /api/priorities is sent <how>
    Then it gets <status> and the stub is never spawned
    Examples:
      | method | how                                   | status |
      | POST   | with a cross-origin Origin            | 403    |
      | POST   | with Content-Type text/plain          | 415    |
      | POST   | with Host evil.example                | 403    |
      | DELETE | with a cross-origin Origin            | 403    |
      | DELETE | with Content-Type text/plain          | 415    |
      | DELETE | with Host evil.example                | 403    |

  # ---------- concurrency ----------
  Rule: two concurrent saves do not lose an update

  Scenario: two saves at once both land
    When two rules are posted at the same time
    Then both rules are in the overlay (each spawn holds the overlay lock for its read-modify-write)

  # ---------- no tracked writes (AC6) ----------
  Scenario: the run leaves the repo clean (AC6)
    When the priorities e2e has finished
    Then `git status --porcelain` equals its value before the run
    And the only overlay written is under the e2e ARIADNE_HOME (TMPDIR under /pantheon)

  # ---------- a11y and encoding (AC7, AC8) ----------
  Scenario: axe in every designed state, light and dark (AC7)
    Then axe finds zero violations for: empty, populated, saving, field error, CLI error, remove confirm, edit weight

  Scenario: keyboard only (AC7)
    When a rule is added, edited and removed with the keyboard only
    Then every control is reachable by Tab and operable with Enter, Space, arrows and Escape

  Scenario: sign never by colour alone (AC8)
    Then each weight shows "+" or "−" text and an up or down icon
    And no relative or score palette element (data-palette, .score-pill, .relative-chip) is on the page

  Scenario: crawled text is literal (XSS harness)
    Given a rule whose route and feature hold the hostile payloads
    When the page loads
    Then no payload runs and the shown list (route and feature) is visible as literal text

  # ---------- the real CLI (AC11) ----------
  Rule: the route's argv is run against the real CLI, not only the stub

  Scenario: set with weight -20 and an option-like route, then rm with -- <id> (AC11, test/ui-priorities-argv.test.ts)
    Given a temp ARIADNE_HOME
    When the argv arrays the route builds run as `node --import tsx src/cli.ts ...`
    Then `priorities set` with weight -20 writes the rule, '--route=--target=other' stays a literal route
    And `priorities rm --target=fixture --json -- <id>` removes it
    And two concurrent runAriadne set calls against the real CLI both land
