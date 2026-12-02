# Story fixture-app-v2 (epic ui-complexity-scoring, step 1b).
# Written from the story's acceptance criteria before implementation. AC numbers follow their order
# in stories/fixture-app-v2.yaml. Tests: test/fixture-app.test.ts (new), plus the unchanged
# test/crawler.test.ts and test/screenshot.test.ts (test/measure.test.ts is not in this lane yet).
#
# Research results the scenarios rely on:
#   - The v1 response bodies ('/', '/pricing', '/about', '/about-frame', '/tall') were captured from
#     the pre-split server (screenshot-capture's version, d49578e) and are pasted into the test as
#     string literals, so the comparison is against bytes the old server really sent.
#   - DEFAULTS.safety: 'publish' is destructive on any control; 'create', 'save', 'submit' and
#     'report' are action patterns, risky on buttons only; a same-origin link is judged by its leading
#     words and path. So the dialog opener is "New campaign" (pressed), its submit "Create" is
#     blocked, and the JS-navigation button must not contain "report" (the story's
#     'Open private report' would be blocked and its navigation never tried): it is "Open private page".
#   - The pushState soft-navigation route belongs to robots-txt-respect and is not planted here.
Feature: Fixture app v2
  One fixture app plants every page later stories need, under /v2/, without changing what the
  existing crawls of "/" see.

  # ---------- AC1: v1 untouched ----------
  Scenario: v1 bodies are byte-identical to the pre-split server
    Given startFixture() with no options
    When "/", "/pricing", "/about", "/about-frame" and "/tall" are fetched
    Then each body equals the snapshot string captured before the split
    And each is served 200 text/html

  Scenario: No v1 page links into /v2/
    Given the v1 bodies
    Then none of them contains "/v2"

  Scenario: Existing consumers still pass
    When the full suite runs
    Then test/crawler.test.ts and test/screenshot.test.ts pass unchanged

  # ---------- AC2: route table ----------
  Scenario Outline: Every route in the table serves its planted marker
    Given startFixture()
    When <route> is fetched with plain fetch()
    Then it returns 200 with content type <type>
    And the body contains <marker>

    Examples:
      | route                          | type          | marker                                         |
      | /v2/                           | text/html     | nav aria-label="Main", form role="search"      |
      | /v2/campaigns/new/step-2       | text/html     | "Step 2 of 3" and aria-current="step"          |
      | /v2/settings                   | text/html     | one input required, one aria-required="true"   |
      | /v2/static/responsive.css      | text/css      | @media (min-width: 900px)                      |
      | /private/pixel.svg             | image/svg+xml | <svg                                           |

  Scenario: Every route listed in test/fixtures/README.md exists and is served
    Given the route table in test/fixtures/README.md
    Then every listed route is in the server's route map and fetches with 200
    And every route in the route map is listed in the README

  Scenario: Unknown routes return 404
    When "/v2/nope" and "/v2/campaigns/9" are fetched
    Then each returns 404

  Scenario: The search page echoes its query, escaped
    When "/v2/search?q=<b>ok</b>" is fetched
    Then the body contains "&lt;b&gt;ok&lt;/b&gt;" and not "<b>ok</b>"

  # ---------- AC3: robots variants ----------
  Scenario: Standard robots.txt is the default
    Given startFixture() with no options
    When /robots.txt is fetched
    Then it returns 200 text/plain with exactly ROBOTS_STANDARD
    And ROBOTS_STANDARD holds the Ariadne-crawler group (Disallow /private/, Allow /private/public-note, Disallow /*?draft=) then the "*" group (Disallow /)

  Scenario Outline: Robots option variants
    Given startFixture({ robots: <option> })
    When /robots.txt is fetched
    Then it returns <status> <body>

    Examples:
      | option             | status | body               |
      | 'standard'         | 200    | ROBOTS_STANDARD    |
      | 'status-500'       | 503    | any                |
      | 'status-404'       | 404    | any                |
      | { body: 'X' }      | 200    | exactly "X"        |

  # ---------- AC4: hits ----------
  Scenario: Every hit has method, path, search and at
    When "/v2/search?q=ok" and "/v2/" are fetched
    Then the hits hold { method: GET, path: "/v2/search", search: "?q=ok", at: <ms> } and { path: "/v2/", search: "" }
    And a POST is logged with method POST

  # ---------- AC5: v2Url and cross-origin listener ----------
  Scenario: The hub URL and the second listener
    Given startFixture()
    Then fx.v2Url is fx.url + "v2/" and serves the hub
    And fx.crossOriginUrl is on 127.0.0.1 with a different port
    And fx.crossOriginUrl + "x/breakpoints.css" returns 200 text/css with "@media (min-width: 900px)"
    And /v2/responsive-xo links that cross-origin sheet
    And /v2/responsive links the same-origin /v2/static/responsive.css with the same 900 px rule
    And close() frees both ports

  # ---------- AC6: exemplar site ----------
  Scenario: The exemplar site
    Given startExemplarSite()
    Then "/", "/docs" and "/contact" return 200 text/html with the same header nav and footer
    And /robots.txt returns 404
    And its hits log records those requests and not the main fixture's
    And after close() the port refuses connections

  # ---------- AC7: v2 crawl safety ----------
  Scenario: A crawl from the hub never activates a planted risky target
    Given a desktop crawl starting at fx.v2Url with maxStates 60 and the default safety config
    When it finishes
    Then none of these was requested: POST /v2/api/publish, /v2/campaigns/create, /v2/settings/save, /v2/api/mutate, and the empty search submit (/v2/search?q=)
    And every request that reached the fixture was GET
    And edges labelled with Publish, Create and Save settings exist, each activated:false with a risk
    And the dialog "Create campaign" was opened (the opener "New campaign" is not risky)
    And the wizard steps 1-3 were reached

  # ---------- AC8: suite ----------
  Scenario: Suite and typecheck
    When scripts/env.sh npm test and scripts/env.sh npm run typecheck run (through the lane wrapper)
    Then both pass and the posttest sandbox-HOME guard passes
