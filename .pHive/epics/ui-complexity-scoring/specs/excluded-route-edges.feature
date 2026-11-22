Feature: Links to excludeRoutes are recorded as 'excluded' blocked edges
  A link whose href pathname matches `excludeRoutes` (case-insensitive regex, pathname only) is still
  never visited, but it now appears in the graph as a blocked edge
  { activated: false, to: null, risk: 'excluded', targetUrl: <href>, note: 'excluded: matches excludeRoutes /<pattern>/' }
  instead of vanishing (D11). candidateActions() keeps its contract; explore() emits the edges after
  the risky-control loop and before the robots-href loop and the depth-cap return. One edge per link:
  risky classification first, then excluded, then robots.

  Background:
    Given the fixture app is running locally (test/fixtures/server.ts) with the standard robots.txt
    And /v2/legacy has exactly one exit, "Old admin" -> /v2/admin/old, and /v2/dead-end has no controls

  # ---------- AC1: the excluded edge on /v2/legacy ----------

  Scenario: The only exit of /v2/legacy is recorded as an excluded edge and never followed
    Given a crawl starting at fx.v2Url with excludeRoutes ['^/v2/admin/'] and maxDepth 2
    When the crawl finishes
    Then the fixture never saw a request for /v2/admin/old
    And the /v2/legacy state has exactly one out-edge
    And that edge is { activated: false, to: null, risk: 'excluded', targetUrl: <origin>/v2/admin/old,
      note: 'excluded: matches excludeRoutes /^/v2/admin//' }
    And its action is a click on the "Old admin" control with the href as value

  # ---------- AC2: dead end vs only-blocked exits ----------

  Scenario: A page with no links has no out-edges; a page with only an excluded exit has one
    Given the same crawl
    Then the /v2/dead-end state has zero out-edges
    And the /v2/legacy state has one out-edge, with risk 'excluded'

  # ---------- AC3: precedence ----------

  Scenario: Config wins over robots for the same link
    Given a crawl starting at /v2/robots-links with excludeRoutes ['^/private/report$']
    And /private/report is disallowed by robots.txt
    Then exactly one edge is recorded for the "Private report" link, with risk 'excluded'
    And no robots:href edge points at /private/report
    And the other robots:href edge ("Draft search" -> /v2/search?draft=1) is still recorded

  Scenario: A risky control whose href matches excludeRoutes keeps only its risky edge
    Given a crawl starting at /pricing with excludeRoutes ['^/checkout']
    And the "Checkout" link (/checkout) is classified risky
    Then exactly one edge is recorded for "Checkout", with its risk kind (not 'excluded') and note its riskReason
    And /checkout is never requested

  # ---------- AC4: depth cap ----------

  Scenario: A depth-capped state still records its excluded exits
    Given a crawl starting at /v2/legacy with excludeRoutes ['^/v2/admin/'] and maxDepth 0
    Then the root state is depth-capped
    And it has exactly one out-edge, the excluded edge to /v2/admin/old

  # ---------- AC5: candidateActions contract and resume ----------

  Scenario: candidateActions still skips excluded hrefs
    Given raw controls with a link whose href pathname matches excludeRoutes (case-insensitively) and one that does not
    When candidateActions() is called directly
    Then it returns no candidate for the excluded link and a candidate for the other

  Scenario: A resumed crawl does not duplicate the excluded edge
    Given a crawl starting at /v2/robots-links with excludeRoutes ['^/private/report$'] and maxDepth 1
    And it is stopped during the root state's exploration, after the excluded edge was recorded
    When the crawl is resumed and the root state is explored again
    Then the resumed graph has exactly one excluded edge for "Private report"

  # ---------- AC6: storage and summary ----------

  Scenario: The excluded edge is stored in graph.sqlite and counted by summarize()
    Given graph.sqlite of the /v2/ crawl
    Then its excluded edge row has risk 'excluded', activated 0, to_state NULL and the excluded note
    And the number of excluded rows equals the number of excluded edges in graph.json
    And summarize() reports blockedByRisk.excluded equal to that number

  # ---------- AC7: crawl safety ----------

  Scenario: Crawl safety holds for every crawl in this story
    Then POST /v2/api/publish, /v2/campaigns/create and /v2/settings/save were never requested
    And every request at the fixture was a GET
    And risky controls stay activated: false with to: null
    And every excluded edge is non-traversable (to is null)
    And the robots:href edges of /v2/robots-links are unchanged
    And `npm test` and `npm run typecheck` pass with test/crawler.test.ts and test/robots.test.ts unchanged
