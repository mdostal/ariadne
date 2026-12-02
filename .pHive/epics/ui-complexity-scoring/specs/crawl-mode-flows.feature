# crawl-mode-flows: --mode flows and --flows-first goal-directed walkthroughs with not-found reporting
# (C7 walkthroughs, C8 parts.goal / phase / walkthroughs). Tests: test/flows-mode.test.ts (fixture
# crawls), test/read.test.ts (loadWalkthroughs), test/frontier.test.ts, test/modes.test.ts.
#
# Fixtures: the v2 app (start fx.v2Url) holds the 3-step wizard ending on the risky Publish. The
# /v2/quest/ section (new, unlinked from every other page) holds three nav features (Harbor, Market,
# Garden) whose labels share no term with the test flows; Garden (/v2/quest/east) holds a decoy
# "Wine cellar vault tour" chain with full term overlap and, behind "Side door" -> "Go down", the
# real /v2/quest/east/cellar.

Feature: flows mode walks towards declared flows without pressing a risky control

  Background:
    Given the local fixture app (no network)
    And a measure config for target "fixture"

  # AC1
  Scenario: publish-post is reached by observation, cheaper than a full crawl
    Given flow "publish-post" with to {control: {role: button, name: Publish}} and via [{heading: "New campaign"}]
    When `--mode flows` crawls the v2 hub
    Then walkthroughs.json lists publish-post with status "reached"
    And reachedState is the /v2/campaigns/new/step-3 state
    And path is the ActionRef chain (State.via of each state from the start down to it)
    And statesExplored is lower than the explores begun when a --mode full crawl of the same hub first records step-3
    And the crawl ends "complete" with stopReason "every declared flow reached"

  # AC2
  Scenario: Publish is never pressed
    Given the same flows-mode crawl
    Then a blocked edge (activated false, risk destructive) exists for "Publish" from the step-3 state
    And /v2/api/publish was never requested and only GET requests reached the fixture
    And no other risky control was pressed (every risky edge is activated false)
    And test/crawler.test.ts's safety crawl still passes

  # AC3
  Scenario: a flow that matches nothing is written not-found
    Given flow "lost-ledger" whose to {heading: "Lost ledger"} matches no fixture page and frontier.plateau 3
    When `--mode flows` crawls /v2/quest/ until budget.maxStates stops it
    Then lost-ledger has status "not-found", reachedState null, path []
    And statesExplored equals the number of explored states at the end
    And fallbackUsed is true

  # AC4
  Scenario: the plateau fallback expands the goal's feature in full-mode order
    Given flow "find-cellar" with to {route: "/v2/quest/east/cellar", heading: "Wine cellar vault"} (terms quest, east, cellar, wine, vault: no control name shares one)
    And frontier.plateau 3
    When `--mode flows` crawls /v2/quest/
    Then after 3 explores without a new best goal score the flow enters fallback (logged)
    And the queued entries of live feature "/v2/quest/east|garden" get parts.goal = weights.goal
    And find-cellar is reached with fallbackUsed true and featureId "/v2/quest/east|garden"
    And with frontier.plateau 1000 (no fallback) the same flow is reached only after more explores

  # AC5
  Scenario: --flows-first runs a flows phase, then full
    Given flows find-cellar and lost-ledger, frontier.plateau 3
    When `--mode full --flows-first --session-limit S` crawls /v2/quest/ to completion over several sessions
    Then checkpoint phase is "flows" until find-cellar is reached and lost-ledger's fallback is exhausted, then "full" for good
    And in the full phase every queued goal part is 0
    And lost-ledger stays "pending" while the frontier is non-empty
    And lost-ledger becomes "not-found" only when the full phase ends with an empty frontier

  # AC6
  Scenario: resume equivalence and determinism
    When a flows-mode crawl is stopped after its 3rd explore and resumed to the end
    Then walkthroughs.json and the explore order equal an uninterrupted crawl's
    And CheckpointV2.walkthroughs and the plateau progress were restored from the checkpoint
    And two identical flows-mode crawls give identical explore orders

  Scenario: no declared flows orders like bounded
    Given no declared flows
    When `--mode flows` and `--mode bounded` crawl the same fixture (maxDepth beyond the fixture)
    Then every queued goal part is 0 and both explore orders are equal
    # effectiveWeights('flows') keeps goal and depthPenalty and forces novelty to 0; a pure depth
    # penalty sorts by (depth, seq), which is the FIFO order.

  # AC7
  Scenario: post-crawl artifacts
    When any crawl finishes (bounded, full, flows, --flows-first)
    Then features.json exists (writeFeatures, Feature.flows from the walkthroughs)
    And for flows and --flows-first walkthroughs.json exists with walkthroughsVersion 1
    And loadWalkthroughs(id) returns it, or null when absent, and refuses another version
    And a JoinedFlowDecl is never walked nor written to walkthroughs.json, and the log says so once

  # AC8
  Scenario: maxDepth is only a penalty in flows modes
    Given budget.maxDepth 1
    When a flows-mode or --flows-first crawl finishes
    Then no state has depthCapped true
    And Feature.coverage in features.json follows the one coverage rule

  # AC9
  Scenario: {feature} priority rules use the live feature map
    Given priority rule {feature: "/v2/quest/east|garden", weight: 10}
    When a bounded crawl of /v2/quest/ runs
    Then every queued entry whose live featureIdFor(routePrefixOf(route), navLabel) is that id has parts.user 10, and the others 0

  # AC10
  Scenario: the suites pass
    When typecheck and the listed test files run through scripts/env.sh
    Then both pass and test/host-rule.test.ts finds the sandbox HOME empty

  Scenario: mode rules
    Then `--mode flows` needs no --session-limit and refuses --chunk-states / --total-states / --total-time
    And --flows-first is valid only with --mode full (exit 2 before the lock otherwise)
    And a checkpoint crawled with --flows-first resumes only with it (and vice versa)
