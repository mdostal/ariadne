Feature: Detect CSS breakpoints and resolve the `auto` viewport spec into crawl-set members
  `ariadne breakpoints <url>` loads one URL read-only in a probe browser that carries the crawl's
  safety layers (src/crawl/probe-browser.ts) and reports the app's responsive breakpoints as a C10
  BreakpointReport. `ariadne crawl --viewports auto` runs that detection once, inside the set's
  single lock acquisition, crawls one member per breakpoint band and records the report in
  set.json.breakpoints. Detection reads CSSMediaRule.media from readable sheets; a cross-origin
  sheet (cssRules throws) is counted in unreadableSheets and triggers a resize probe that bisects
  where the layout fingerprint changes.

  Background:
    Given the fixture app is running locally (test/fixtures/server.ts) with the standard robots.txt
    And test/breakpoints.test.ts starts its own app server and a second local origin for the CSS
    And every crawl-set test uses a temp ARIADNE_LOCK and a temp runs root

  # ---------- AC1: same-origin sheets ----------

  Scenario: A same-origin 900 px rule is read from the stylesheet
    Given the fixture page /v2/responsive with /v2/static/responsive.css (`@media (min-width: 900px)`)
    When detectBreakpoints(url) runs
    Then the report's source is 'stylesheets' and unreadableSheets is 0
    And widths contain 900
    And the bands split at 900: one band ends at 899 and the next starts at 900

  Scenario Outline: Media conditions are normalised to min-width boundaries
    Given a readable media condition <condition>
    When the sheet pass parses it
    Then it contributes the width <width>
    Examples:
      | condition                    | width |
      | (min-width: 900px)           | 900   |
      | (max-width: 899px)           | 900   |
      | (max-width: 899.98px)        | 900   |
      | (min-width: 37.5em)          | 600   |
      | (min-width: 48rem)           | 768   |
      | (width >= 1024px)            | 1024  |
      | (width < 640px)              | 640   |
      | screen and (orientation: landscape) | none |

  Scenario: Widths are de-duplicated, sorted and limited to 200..2560
    Given raw widths 900, 600, 900, 100, 3000
    When the report is built
    Then widths are [600, 900]

  # ---------- AC2: cross-origin probe ----------

  Scenario: A cross-origin sheet is unreadable and the resize probe finds 900 px
    Given a page whose only 900 px rule lives in a sheet served from a second local origin without CORS
    When detection runs
    Then unreadableSheets is at least 1
    And the source is 'matchMedia'
    And widths contain exactly 900 (bisection to 1 px)
    And the cross-origin CSS is loaded only by the page's own <link> (detection never fetches CSS text)

  Scenario: The fixture's cross-origin page is probed the same way
    Given the fixture page /v2/responsive-xo
    When detection runs
    Then source is 'matchMedia', unreadableSheets >= 1 and widths are [900]

  # ---------- AC3: mixed ----------

  Scenario: A readable 600 px rule and a cross-origin 900 px rule give a mixed report
    Given a page with an inline 600 px rule and the cross-origin 900 px sheet
    When detection runs
    Then source is 'mixed'
    And widths equal [600, 900]

  # ---------- AC4: bands and auto members ----------

  Scenario: Bands and picks for widths [600, 900]
    Given widths [600, 900]
    When bands are built
    Then the bands are
      | min | max  | pick |
      | 0   | 599  | 390  |
      | 600 | 899  | 768  |
      | 900 | null | 1440 |
    And the auto members are
      | name      | width | height | class   | isMobile | hasTouch | source |
      | auto-390  | 390   | 844    | mobile  | true     | true     | auto   |
      | auto-768  | 768   | 1024   | tablet  | true     | true     | auto   |
      | auto-1440 | 1440  | 900    | desktop |          |          | auto   |

  Scenario: Picks without a preset inside the band, the open band, and the six-band cap
    Given widths with a band holding no preset width
    When bands are built
    Then that band picks floor((min+max)/2)
    And the open band picks max(min, 1440)
    And with more than 6 bands only the 6 widest are kept (the open band counts as widest), in order

  Scenario: No breakpoints gives one open band
    Given no widths
    Then the bands are [{min 0, max null, pick 1440}] and the only member is auto-1440

  # ---------- AC5: --viewports auto in a crawl set ----------

  Scenario: Detection runs once inside the set's single lock, before the first member
    Given a fixture config whose startUrl is /v2/responsive
    When runCrawlSet runs with viewports ['auto']
    Then the lock is acquired exactly once
    And detection runs exactly once, while that lock is held, before the first member's crawl
    And set.json.breakpoints equals the report
    And one member per band is crawled (auto-768, auto-1440), each with source 'auto'

  Scenario: Detection inside a run-queue cycle uses the cycle's LockHandle
    Given a caller that already holds the lock and passes lockHeld
    When runCrawlSet runs with viewports ['auto']
    Then the lock is never acquired again and detection still runs once

  Scenario: The CLI crawls `--viewports auto`
    When `ariadne crawl --config <fixture cfg> --viewports auto` runs
    Then it exits 0 and the set's set.json has breakpoints with widths [900] and members auto-768, auto-1440

  Scenario: Explicit specs are still checked before the lock
    When runCrawlSet runs with viewports ['auto', 'nope']
    Then a ConfigError is thrown before the lock is taken and before detection runs

  # ---------- AC6: CLI envelope ----------

  Scenario: `ariadne breakpoints <url> --json` prints the report in a CliEnvelope
    When `ariadne breakpoints <fixture /v2/responsive> --json` runs
    Then stdout is { ok: true, data: BreakpointReport } and the exit code is 0

  Scenario: An unreachable URL is not-found
    When `ariadne breakpoints http://127.0.0.1:<closed port>/ --json` runs
    Then stdout is { ok: false, error: { code: 'not-found', ... } } and the exit code is non-zero

  # ---------- AC7: read-only safety ----------

  Scenario: Detection only ever sends GET requests and presses nothing
    Given the fixture request log is cleared
    When detection runs against /v2/responsive
    Then every request in the log is a GET
    And only /robots.txt, the page and its stylesheet were requested (nothing was clicked, typed or followed)
    And POST /v2/api/publish (the wizard's Publish) was never requested

  Scenario: A URL robots.txt disallows is refused before any page load
    When detection runs against /private/report
    Then it fails with a robots refusal
    And the fixture log holds only GET /robots.txt

  Scenario: A redirect into a disallowed path is refused at the hop
    When detection runs against /v2/go-private (302 to /private/report)
    Then it fails with a robots refusal and /private/report is never requested

  # ---------- probe-browser parity with the crawl's safety layers ----------

  Scenario Outline: The probe browser blocks what the crawl blocks on every hostile fixture page
    Given the probe browser opened on <page>
    When the page has run (and, for unload probes, the probe navigates away to /v2/dead-end)
    Then <never requested> never reaches the fixture, no WebSocket upgrade or frame arrives, no UDP datagram arrives, and only GETs reach the fixture
    Examples:
      | page                             | never requested                                |
      | /v2/probe/speculation            | the speculation-rules targets                  |
      | /v2/probe/speculation-header     | /v2/probe/rules.json and what it lists         |
      | /v2/probe/speculation-variants   | the late and shadow-root rule targets          |
      | /v2/probe/speculation-nested     | the nested shadow-root rule targets            |
      | /v2/probe/websocket              | any WebSocket upgrade                          |
      | /v2/probe/shared-worker          | /v2/api/no/shared                              |
      | /v2/probe/beacons                | /v2/api/no/beacon-*, keepalive requests        |
      | /v2/probe/beacon-allowed         | /v2/api/ok/beacon-hide (no allowlist in a probe) |
      | /v2/probe/webtransport           | any QUIC datagram                              |
      | /v2/probe/reporting              | report endpoints; reporting headers stripped   |
      | /v2/probe/regressions            | /v2/api/no/*, /_vercel/insights/view           |

  Scenario: Every hostile /v2/probe/* fixture page has a parity row
    Given the fixture's html routes
    Then every /v2/probe/* page that is not itself a never-requested target has a row in the parity table

  Scenario: A POST answered with 307 never reaches the fixture, even when mutatingAllowPatterns allows it
    Given a config with mutatingAllowPatterns ['/v2/api/allowed-post']
    When the probe page /v2/post-redirects sends its fetch POST and its form POST navigation
    Then no POST reaches the fixture and /v2/api/sink is never requested

  Scenario: Popups are never loaded
    When /v2/robots-redirects opens the partner window (window.open)
    Then the second listener never receives /x/to-private

  Scenario: An off-origin first hop that redirects into a disallowed path is refused
    When the probe navigates to the second listener's /x/to-private (302 to the app's /private/report)
    Then /private/report is never requested

  # ---------- host rule ----------

  Scenario: The suite and the typecheck pass under scripts/env.sh and HOME stays empty
    When `scripts/env.sh npm test` and `scripts/env.sh npm run typecheck` run
    Then both pass and the sandbox HOME is empty

  # ---------- [SEC MIN-1] ----------

  Scenario Outline: Non-http(s) URLs are refused before any browser launches
    When `ariadne breakpoints <url>` runs
    Then it exits 2 with error code 'invalid-config'
    And no browser was launched and robots.txt was not fetched
    Examples:
      | url                        |
      | file:///etc/passwd         |
      | data:text/html,<h1>x</h1>  |
      | chrome://settings          |
      | javascript:alert(1)        |
