Feature: robots.txt respected for every target
  Every crawl honours robots.txt (RFC 9309) on its allowed origins (the start origin and
  safety.allowedOrigins). src/crawl/robots.ts parses and matches it on path plus query. The crawler
  enforces it at three points: the context.route('**/*') interceptor aborts disallowed navigation
  requests, a main-frame navigation that then fails with net::ERR_BLOCKED_BY_CLIENT becomes a robots
  edge, and after every action page.url() is checked for soft navigations. Disallowed targets are
  recorded as blocked edges { activated: false, to: null, risk: 'robots' }. Crawl safety (D3/D4) holds.

  Background:
    Given the fixture app is running locally (test/fixtures/server.ts)
    And the default userAgentSuffix "Ariadne-crawler (+https://github.com/mdostal/ariadne)"

  # ---------- AC1: parser and matcher ----------

  Scenario: The product-token group is chosen over '*', case-insensitively, and same-agent groups merge
    Given a robots.txt with a "User-agent: *" group "Disallow: /" and two "user-agent: ARIADNE-CRAWLER" groups
    When the group for productToken(userAgentSuffix) is selected
    Then the rules of both Ariadne-crawler groups apply and the '*' group does not
    And with no matching group, the '*' group applies; with neither, everything is allowed

  Scenario: The longest match wins and Allow wins a length tie
    Given "Disallow: /private/" and "Allow: /private/public-note"
    Then /private/public-note is allowed and /private/report is disallowed
    And given "Disallow: /page" and "Allow: /page" (same length), /page is allowed

  Scenario: '*' and '$' patterns
    Then "Disallow: /*.pdf$" blocks /a/b.pdf and not /a/b.pdf?x=1
    And "Disallow: /fish*" blocks /fish.html and /fishheads

  Scenario: Matching uses path plus query
    Given "Disallow: /*?draft="
    Then /v2/search?draft=1 is disallowed and /v2/search?q=ok is allowed

  Scenario: Percent-encoding is normalised
    Then a "/%7Efoo" rule blocks /~foo, a "/~bar" rule blocks /%7ebar
    And a "/a%2fb" rule blocks /a%2Fb (hex case normalised)

  Scenario: /robots.txt is always allowed and an empty Disallow allows all
    Given "User-agent: *" with "Disallow: /"
    Then /robots.txt is allowed
    And given "User-agent: *" with an empty "Disallow:", every URL is allowed

  # ---------- AC2: hard navigations, Allow override, sub-resources ----------

  Scenario: A crawl from /v2/robots-links honours the standard robots.txt
    Given the standard robots.txt
    When a crawl starts at /v2/robots-links with budget.maxDepth 1
    Then fx.hits never contains /private/report, /private/js or /v2/search?draft=1
    And fx.hits contains /private/public-note, /v2/search?q=ok and /private/pixel.svg
    And Snapshot.robots is { fetched: true, status: 200, optOut: false, optOutReason: null, crawlDelaySec: null } with disallowedHits >= 1

  # ---------- AC3: robots edges and actionsFailed ----------

  Scenario: Disallowed targets are blocked robots edges, never states
    Given that crawl
    Then there are robots edges { activated: false, to: null, risk: 'robots' } with
      | targetUrl path      | note                      |
      | /private/report     | robots:href               |
      | /v2/search?draft=1  | robots:href               |
      | /private/js         | robots:aborted-navigation |
    And no State has a route under /private/ other than /private/public-note
    And stats.actionsFailed is 0 (the "Open private page" click is not a failure)
    And graph.sqlite holds the same robots edges and robots_json

  # ---------- AC4: soft navigation ----------

  Scenario: A pushState into a disallowed path is discarded and the crawler returns to the source
    Given /v2/robots-links has the button "Show private notes" (history.pushState to /private/soft, rendered client-side)
    When the crawler presses it
    Then a robots edge with targetUrl ending /private/soft and note 'robots:soft-navigation' is recorded
    And no State and no screenshot exist for /private/soft, and /private/soft was never requested
    And the next candidate "Show notes tab" is performed from the source state
    And it yields a normal state at /v2/robots-links?tab=notes whose parent is the source state

  # ---------- AC5: 5xx fails closed, 4xx allows all ----------

  Scenario: robots.txt answering 5xx disallows everything
    Given the robots option 'status-500'
    When a crawl starts
    Then the only request at the fixture is GET /robots.txt
    And the graph has zero states, status 'interrupted', stopReason starting 'robots: start URL disallowed'
    And Snapshot.robots.status is 503
    And the CLI crawl exits non-zero and prints that stopReason

  Scenario: robots.txt answering 4xx allows everything
    Given the robots option 'status-404'
    When a crawl starts at /v2/robots-links with budget.maxDepth 1
    Then the crawl fetches /private/report, and Snapshot.robots.status is 404

  # ---------- AC6: Crawl-delay ----------

  Scenario: Crawl-delay raises the action delay
    Given robots body "User-agent: *" + "Crawl-delay: 2" and actionDelayMs 250
    When a 2-state crawl runs
    Then Snapshot.robots.crawlDelaySec is 2
    And consecutive page requests caused by actions are at least 2000 ms apart

  Scenario: Crawl-delay never lowers the action delay
    Then effectiveActionDelayMs(1000, 0.5) is 1000, effectiveActionDelayMs(250, 2) is 2000, effectiveActionDelayMs(250, null) is 250

  # ---------- AC7: reasoned opt-out ----------

  Scenario: An opt-out without a reason is a config error
    When buildConfig is called with safety.respectRobots false and no robotsOptOutReason
    Then it throws ConfigError naming safety.robotsOptOutReason

  Scenario: A reasoned opt-out skips robots.txt entirely
    Given safety.respectRobots false and robotsOptOutReason "our own staging target"
    When a crawl starts at /v2/robots-links with budget.maxDepth 1
    Then /robots.txt is never requested, /private/report is crawled, and no robots edge exists
    And Snapshot.robots is { fetched: false, status: null, optOut: true, optOutReason: "our own staging target", crawlDelaySec: null, disallowedHits: 0 }
    And configs/flayr-signed-out.json still validates with respectRobots true

  # ---------- AC8: crawl safety ----------

  Scenario: Crawl safety holds in every robots crawl
    Given every crawl in test/robots.test.ts
    Then only GET requests reached the fixture
    And Publish, Create, Save settings, /deleted, /signup-done and /checkout were never requested
    And risky controls that were seen are mapped with activated false
    And the browser context is created with serviceWorkers 'block'
    And test/safety.test.ts and test/crawler.test.ts pass unchanged

  # ---------- AC9: [SEC MIN-1] bounded robots.txt fetch ----------

  Scenario: The robots.txt fetch is bounded
    Then a 5-hop redirect chain is followed and parsed
    And a 6-hop redirect chain is unreachable: disallow all
    And a redirect to a file: URL is unreachable: disallow all
    And a 600 KiB body is parsed up to 500 KiB (a rule in the first 500 KiB applies, one after it does not)
    And the fetch is aborted after 10 s (injected timer) and that is disallow all
    And the request carries User-Agent equal to the crawl's userAgentSuffix
    And every outbound URL passes egressAllowed(url, startOrigin), which allows everything in Epic 1
