Feature: Deterministic priority frontier and checkpoint v2 replace the FIFO queue (C8, D10)
  The crawler explores known states in (priority desc, seq asc) order. priority = user + goal +
  novelty - depthPenalty. In this story only `user` is live (route rules from
  configs/<target>.priorities.json and --priority flags); the goal scorer returns 0, and `bounded`
  forces novelty and depthPenalty to 0, so bounded with no priorities is exactly the old BFS.
  checkpoint.json becomes CheckpointV2; a v1 checkpoint is refused on --resume.

  # ---------- Frontier (unit) ----------

  Scenario: entries order by priority descending, then seq ascending
    Given an empty frontier
    When states a (priority 0), b (priority 5), c (priority 0), d (priority 5) are pushed in that order
    Then pop() returns b, d, a, c
    And each entry's seq is its push index and nextSeq is 4

  Scenario: a state is pushed once
    Given a frontier holding a
    When a is pushed again
    Then the frontier still holds one entry for a and nextSeq is unchanged

  Scenario: rekey changes an entry's depth and depthPenalty and moves it, keeping its seq
    Given weights { depthPenalty: 1 } in a non-bounded mode and entries a (depth 3) and b (depth 1)
    When a is rekeyed to depth 0
    Then a comes before b and a keeps its seq

  Scenario: rescore recomputes every entry's parts and re-sorts
    Given entries a and b with priority 0
    When rescore gives b user 2
    Then b is the head

  Scenario: toJSON/fromJSON round-trips entries, nextSeq and seenRouteTemplates exactly
    Given a frontier with entries, a nextSeq and seen routes
    When it is serialised and restored
    Then the restored frontier serialises to identical JSON and pops in the same order

  Scenario: effectiveWeights in bounded mode zeroes novelty and depthPenalty
    Given weights { goal: 1, novelty: 0.5, depthPenalty: 0.1 }
    Then effectiveWeights('bounded', w) is { goal: 1, novelty: 0, depthPenalty: 0 }
    And effectiveWeights('full', w) is w

  Scenario: user part sums every matching route rule; feature rules score 0
    Given rules [{ route: '/about*', weight: 10 }, { route: '/about', weight: -3 }, { feature: 'billing', weight: 99 }]
    Then the user part of route '/about' is 7, of '/about?from=menu' is 10, of '/' is 0

  # ---------- crawler ----------

  Scenario: bounded with no priorities reproduces the BFS golden
    Given test/fixtures/golden/bfs-order.json captured from the unchanged crawler
    When the new crawler crawls the fixture (desktop, cfgFor) in bounded mode with no priorities and no flows
    Then the state discovery order and the explore order equal the golden

  Scenario: two identical crawls give the same order
    Given the same config and priorities
    When the fixture is crawled twice
    Then both discovery orders and both explore orders are identical

  Scenario: --priority '/about*=10' explores /about states first
    Given the CLI rule --priority '/about*=10'
    When the fixture crawl runs
    Then every /about state is explored before any lower-priority state that was queued at the same time
    And FrontierEntry.parts.user is 10 for those entries in checkpoint.json

  Scenario: a negative-weight rule from configs/fixture.priorities.json explores its states last
    Given configs/fixture.priorities.json with { route: '/pricing*', weight: -5 } and a { feature: 'x' } rule
    When the config is loaded and the crawl runs
    Then the feature rule validates and contributes 0
    And every /pricing state is explored after all zero-priority states

  Scenario: an interrupted crawl resumes into the same graph and explore order
    Given a crawl interrupted after its 3rd explore
    When it is resumed with --resume and finishes
    Then its graph minus timestamps and its explore order equal an uninterrupted run
    And checkpoint.json carries checkpointVersion 2, frontier.entries, frontier.nextSeq and frontier.seenRouteTemplates

  Scenario: checkpoint.json starts with checkpointVersion (ui-crawl-sets-list reads its first 64 bytes)
    When any crawl checkpoints
    Then the first key of checkpoint.json is checkpointVersion
    And its first 64 bytes match /^\s*\{\s*"checkpointVersion"\s*:\s*2\s*[,}]/
    And chunk.completed is a number

  Scenario: a v1 checkpoint is not resumable
    Given a run directory whose checkpoint.json is { graph, queue, sigParts } without checkpointVersion
    When `ariadne crawl --resume <dir>` runs
    Then it exits non-zero with "checkpoint v1 is not resumable; re-crawl"
    And nothing is written (no set, no request, the checkpoint unchanged)

  Scenario: configHash is the config's content hash and covers priority rules
    When a crawl checkpoints
    Then CheckpointV2.configHash and Snapshot.configHash equal configHash(cfg)
    And a changed priority rule changes configHash
    And stats.checkpointSec grows by the measured write time

  Scenario: a resume under a changed config warns and continues
    Given a checkpoint written under one priority rule
    When the crawl is resumed under another
    Then it logs "config changed since checkpoint" and finishes
    And Snapshot.configHash keeps its first-run value (statematcher-flow-config settled resume this way)

  Scenario: crawl safety under the new frontier
    When the fixture is crawled with priorities
    Then risky controls are activated:false edges and never pressed
    And the fixture request log shows only GET requests
