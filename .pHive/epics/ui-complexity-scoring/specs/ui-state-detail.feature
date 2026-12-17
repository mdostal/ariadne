Feature: State detail with the screenshot, the control-box overlay, the fold line and the screenshot route (ui-state-detail)
  /snapshots/<id>/states/<stateId> shows one state's facts and its full-page screenshot with a
  keyboard-accessible control-box overlay (ScreenshotOverlay, layer API) and a fold line at
  Snapshot.viewport.height (G1 brief item 2, view 12a, rule (d)). The image comes from
  GET /api/screenshot/<snapshot>/<state>, which resolves the file only through the read library
  (screenshotPath, then the descriptor-verified reader). No scores, metric tree, viewport switcher
  (an empty slot only) or Epic 2 layers.

  Background:
    Given every command runs through the lane wrapper (scripts/env.sh)
    And the e2e runs root from ui/e2e/fixtures/make-runs.ts: set A (fixture at desktop, tablet,
      mobile), set B, and the synthetic xss-fixture snapshot
    And the UI is the production standalone build on 127.0.0.1:3301

  # ---------- read library: loadScreenshot (test/read-screenshot.test.ts) ----------

  Scenario: loadScreenshot returns the bytes and the image type of a stored screenshot
    Given a snapshot whose state has screens/<id>.webp holding a WebP header, and another with a PNG
    When loadScreenshot(snapshotId, stateId) runs
    Then it returns those bytes with contentType image/webp (or image/png)
    And it resolves the file through screenshotPath() and reads it through openIn (O_NOFOLLOW, descriptor checked)

  Scenario Outline: loadScreenshot refuses with NotFoundError
    Given <case>
    When loadScreenshot runs
    Then it throws NotFoundError and never returns bytes

    Examples:
      | case                                                                    |
      | a snapshot id with '..' or a path                                        |
      | a state id that is not 16 lower-case hex                                 |
      | an unknown state                                                         |
      | a state whose screenshot is null                                         |
      | a stored path that leaves screens/                                       |
      | a screens entry that is a symlink (outside the runs root or not)         |
      | a file whose bytes are not the image type its extension names            |

  Scenario: the front door stays id-only
    Then src/read/index.ts exports the same names as before, and createReadApi() gains only
      loadScreenshot(snapshot id, state id), listed in the FRONT_DOOR method allowlist with hostile-input rows

  # ---------- AC2 + SEC MAJ-1: the screenshot route (ui/e2e/state-detail.spec.ts) ----------

  Scenario: a real state's screenshot is served as an image with the full header set
    When GET /api/screenshot/<set A desktop>/<start state> is fetched with raw node:http
    Then the status is 200 and Content-Type is image/webp or image/png
    And the body is the file's bytes
    And it carries X-Content-Type-Options nosniff, Cross-Origin-Resource-Policy same-origin,
      Content-Security-Policy (default-src 'self'), X-Frame-Options DENY and Cache-Control private, no-store
    And it carries no Access-Control-Allow-* header

  Scenario Outline: anything odd is a 404 with the header set, never a 500 and never a path
    When GET /api/screenshot/<snapshot>/<state> is fetched with raw node:http
    Then the status is 404
    And the body names no absolute path
    And the response carries CSP, CORP same-origin and nosniff

    Examples:
      | snapshot                                   | state                  |
      | ..                                         | <start state>          |
      | ..%2F..                                    | <start state>          |
      | <set A desktop>                            | a%2F..%2Fb             |
      | <set A desktop>                            | ..                     |
      | <set A desktop>                            | START-STATE-UPPERCASE  |
      | <set A desktop>                            | 123                    |
      | fixture-signed-out-desktop-19990101T000000Z | <start state>          |
      | <set A desktop>                            | ffffffffffffffff       |
      | <the null-screenshot snapshot>             | <its start state>      |
      | <the symlinked-screenshot snapshot>        | <its start state>      |

  Scenario: a non-loopback Host is refused by the proxy
    When GET /api/screenshot/<set A desktop>/<start state> is sent with Host evil.example
    Then the status is 403

  # ---------- AC1: facts ----------

  Scenario: the facts panel and the screenshot of the start state
    When /snapshots/<set A desktop>/states/<start state> loads
    Then the status is 200 and the h1 holds the route and the title
    And the facts show route, title, headings, dialogs, selected tabs, discovery depth, page height,
      control counts by kind (link, action, input, risky, hidden), coverage, landmarks and step markers
    And the screenshot image loads from /api/screenshot/<snapshot>/<state> with its natural size equal to Screenshot.width/height
    And an empty ViewportSwitcher slot is present

  Scenario: a state with no screenshot
    Given a snapshot copy whose start state has screenshot null
    When its state page loads
    Then "No screenshot for this state." is shown and no image or box is drawn
    And the facts and the controls text list still render

  Scenario: unknown or malformed ids are the 404 page
    Then /snapshots/<set A desktop>/states/ffffffffffffffff, /snapshots/<set A desktop>/states/home and
      /snapshots/nope/states/<start state> answer 404

  # ---------- AC3: alignment ----------

  Scenario: boxes and the fold line align with the rendered image
    Given the overlay on the start state in "Fit width"
    When five visible controls are sampled
    Then each box's rect, relative to the image's rect, equals control.box * (renderedWidth / Screenshot.width) within 2 px
    And the fold line's offset from the image top equals viewport.height * the same scale within 1 px
    And the same holds at "100 %" (scale 1)

  # ---------- AC4: keyboard ----------

  Scenario: tabbing through the overlay follows reading order
    When the user tabs from the scroll region into the overlay
    Then focus visits every drawn box in order of (box.y, then box.x)
    And each box's accessible name is its label, e.g. `link: link "Home"`

  Scenario: selection is shared between a box and its row
    When the user presses Enter on a box
    Then that box is marked selected and its text-list row has aria-current="true"
    When the user presses Space on another box
    Then the selection moves to it and its row
    When the user activates a text-list row's button
    Then its box has focus and is selected, and that row has aria-current="true"

  Scenario: a skip link bypasses the boxes
    Then a "Skip to items list" link precedes the screenshot and moves focus to the items list

  # ---------- AC5: encodings ----------

  Scenario: each kind has its own outline style, never colour alone
    Then link boxes have border style solid, action dashed, input dotted, risky double
    And risky boxes have a hatched (repeating-linear-gradient) fill
    And every box outline uses the one ink colour
    And the Controls legend lists link, action, input and risky, each with a style sample and a word
    And hidden controls have no box and appear in the text list marked "hidden"

  # ---------- AC6: layer API ----------

  Scenario: an extra layer renders without code changes
    Given ScreenshotOverlay rendered (react-dom/server, in a Playwright spec) with the controls layer
      and { id: 'test', name: 'Test layer', legend: [{ kind: 'x', label: 'X', style: 'dotted' }],
      items: [{ box, kind: 'x', label: 'X' }] }
    Then it draws a box named "X" in the test layer, with its own legend entry "X" and its own text-list section "Test layer"

  # ---------- AC7: axe ----------

  Scenario: zero axe violations in light and dark
    When the start state's page, the same page with a box selected, the no-screenshot page and the
      hostile page are scanned with wcag2a, wcag2aa, wcag21a and wcag21aa in light and dark
    Then there are zero violations (the story metric ui.axe_violations.state_detail = 0)

  # ---------- SEC MOD-1 ----------

  Scenario: hostile crawled text is shown literally and crawled URLs are links only for http(s)
    Given armXss(page) before navigation
    When /snapshots/xss-fixture-signed-out-desktop-20261121T000000Z/states/0123456789abcdef loads
    Then window.__xss is undefined, no dialog fired, and expectNoXss passes with the real shown list
      (title, heading, dialog name, control name, route, the javascript: href and targetUrl)
    And no element has an href starting with javascript:
    And every crawled http(s) link carries rel="noopener noreferrer"

  # ---------- AC8: commands ----------

  Scenario: the commands pass and the sandbox HOME stays empty
    Then npm run typecheck (root and ui), the targeted unit tests, the ui build (check-trace) and
      npm --prefix ui run test:e2e pass through the lane wrapper
