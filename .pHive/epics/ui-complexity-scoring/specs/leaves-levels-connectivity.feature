Feature: Levels and Connectivity leaves on the traversable graph, with coverage
  Structural leaves (scope 'whole') read the snapshot's edges. An edge is traversable when
  to != null and its note is null, 'inferred-from-href' or 'new-tab' (activated not required).
  Blocked edges (to: null: risky, robots, excluded), budget:* and left-app edges never are.
  Botafogo, Rivlin & Shneiderman, "Structural analysis of hypertexts", ACM TOIS 10(2), 1992.

  Background:
    Given a hand-built graph start->a (performed), a->b (performed), start->b, b->c (performed)
    And a robots blocked edge a->null and a risky blocked edge c->null

  # AC1: minSteps and discoveryDepth
  Scenario: minSteps is the BFS hop count from the start state
    When minSteps is computed
    Then start is 0, a is 1, b is 1 and c is 2
  Scenario: an inferred-from-href edge is traversable
    Given start->b is recorded only as an inferred-from-href edge with activated false
    When minSteps is computed
    Then b is still 1
  Scenario: an unreachable state has no level
    Given a state x with no traversable path from the start
    Then its minSteps is status 'n/a' with graph coverage set
  Scenario: discoveryDepth is State.depth and informational
    Then levels.discoveryDepth equals State.depth for every state
    And its registry entry is informational: true

  # AC2: degrees
  Scenario: degrees count distinct traversable neighbours
    Given parallel edges a->b (performed and inferred) and a self-loop on c
    And a budget:max-states edge, a left-app edge and an excluded blocked edge from b
    When outDegree and inDegree are computed
    Then parallel edges count once, a self-loop counts its state once
    And blocked, budget:* and left-app edges never count

  # AC3: dead ends
  Scenario: a complete state with no exit is a dead end
    Given a complete state with no traversable out-edge and no robots or excluded blocked edge
    Then its deadEnd is 1
  Scenario: robots, excluded or budget exits explain a dead end
    Given a complete state whose only exits are robots or excluded blocked edges
    Then its deadEnd is 0
    Given a complete state whose only exits are budget:max-states or budget:per-route edges (to: null)
    Then its deadEnd is 0 and its outDegree is 0 (budget edges are not traversable)
  Scenario: an inferred link is an exit
    Given a complete state whose only out-edge is inferred-from-href
    Then its deadEnd is 0
  Scenario: risky and left-app edges are ignored
    Given a complete state whose only out-edges are risky blocked edges, a left-app edge and a new-tab edge (to: null)
    Then its deadEnd is 1
  Scenario: partial and unexplored states are never dead ends
    Given a depth-capped state, an actions-capped state and an unexplored state with no out-edge
    Then their deadEnd is status 'n/a' with their state coverage set, never 1
  Scenario: a suspected reach() failure is flagged, not counted (t-034)
    Given the snapshot records unreachableStates > 0
    And a complete state with no recorded edge of any kind
    Then its deadEnd and outDegree are status 'n/a' with an explanatory error

  # AC4: the partial-crawl fixture
  Scenario: a stopped, depth-capped crawl of fixture-app-v2 never shows a partial dead end
    Given a bounded crawl of /v2/ with maxStates 8 and maxDepth 1, stopped by the injected clock
    When it is measured and scores.json is read
    Then no unexplored or partial (depth-capped) state has deadEnd 1
    And outDegree and deadEnd carry stateCoverage of their state
    And minSteps, discoveryDepth, inDegree, betweenness and every app leaf carry graphCoverage

  # AC5: Botafogo compactness and stratum
  Scenario Outline: compactness and stratum invariants
    Given the 4-node <graph>
    Then compactness is <cp> and stratum is <st>
    Examples:
      | graph            | cp | st |
      | directed chain   |    | 1  |
      | complete digraph | 1  | 0  |
      | isolated nodes   | 0  | 0  |
  Scenario: the paper's 5-node graph (Fig. 15c, p. 162) matches to 1e-9
    Then compactness is 0.5 and stratum is 0.6
  Scenario: the paper's 6-node graph (Fig. 17, p. 166) prestige matches
    Then the prestige is 8, 6, 1, -2, -4, -9 and stratum is 30/54
  Scenario: one or no state
    Then compactness and stratum are status 'n/a'

  # AC6: betweenness
  Scenario: betweenness equals graphology-metrics on the simple view
    Given a hand-built 5-node graph with a bridge node c between {a, b} and {d, e}
    Then betweenness equals betweennessCentrality(simpleGraph, {normalized: true})
    And c is 4 / ((5 - 1) * (5 - 2)) = 1/3 by hand

  # AC7: shareAtLevelK
  Scenario: shareAtLevelK with levelsK 3
    Given levelsK = 3 in the resolved measure config
    Then shareAtLevelK = (# reachable states with minSteps >= 3) / (# reachable states), in [0, 1]

  # AC8: the excluded route
  Scenario: a page whose only exit is an excluded route is not a dead end
    Given a crawl that starts at /v2/legacy with excludeRoutes ^/v2/admin/
    When it is measured
    Then /v2/legacy has deadEnd 0 and outDegree 0

  # AC9: crawl safety
  Scenario: the fixture crawls pressed nothing risky
    Then only GET requests reached the fixture, no risky path was requested
    And every risky edge has activated false

  # AC10: staleness and app block
  Scenario: an older scores.json reads leaves-added
    Given a scores.json with registryVersion 3 and no structural leaves
    Then loadScores reports stale 'leaves-added' and the levels and connectivity families are absent, not failed
  Scenario: app leaves round-trip through scores.sqlite
    Then leaf_values holds level 'app' rows for the three app leaves
