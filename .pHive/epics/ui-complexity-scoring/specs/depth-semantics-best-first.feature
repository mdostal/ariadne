Feature: State.depth is the min hops found so far, with frontier re-keying and a separate replay-chain limit (D10)
  Under best-first order a state can be found by a long path before a short one. State.depth is the
  minimum number of hops from the start found so far over traversable edges (to != null and note
  null, 'inferred-from-href' or 'new-tab'). A shorter path lowers the depth and propagates through
  known traversable edges; queued entries are re-keyed, explored states are never re-explored, and
  parent/via keep the first discovery path. reach()'s replay guard is budget.replayChainLimit.

  # ---------- relaxDepths (unit, src/crawl/depth.ts) ----------

  Scenario: a shorter path lowers the target and propagates to its known children
    Given the hand graph start->a->b->c and start->x, with c's child d, explored in the order start, a, b, x
    And depths start 0, a 1, b 2, c 3, x 1, d 4
    When the edge x->c is recorded and relaxDepths runs for it
    Then c.depth is 2 and d.depth is 3
    And relaxDepths returns [c, d]

  Scenario: an edge that is not shorter changes nothing
    Given the same hand graph
    When relaxDepths runs for the edge a->b
    Then it returns [] and no depth changes

  Scenario: only traversable edges count
    Then an edge with to null is not traversable
    And an edge with note null, 'inferred-from-href' or 'new-tab' and a target is traversable
    And an edge with note 'left-app', 'budget:max-states', 'budget:per-route', 'robots:href' or 'excluded: ...' is not

  # ---------- re-keying (unit, Frontier + relaxDepths) ----------

  Scenario: a queued entry whose depth fell is re-keyed with its seq unchanged
    Given a frontier with depthPenalty weight 0.1 (a non-bounded mode) holding c at depth 3
    When relaxDepths lowers c to 2 and the crawler re-keys every changed id
    Then the next pop returns c with depth 2, parts.depthPenalty 0.2 and its original seq

  Scenario: an explored state is never pushed again by a re-key
    Given a state that is not in the frontier (already explored)
    When its depth is lowered and it is re-keyed
    Then the frontier is unchanged

  # ---------- crawler on the /depth fixture ----------

  Scenario: a priority crawl of /depth lowers /depth/c from 3 to 2
    Given the fixture section /depth, reachable only from startUrl <fixture>/depth
    And --priority '/depth/a*=10' --priority '/depth/b*=9'
    When the crawl runs
    Then /depth/c is first recorded with depth 3
    And /depth/x's link to /depth/c is an inferred-from-href edge
    And /depth/c finishes with depth 2
    And every state's depth equals its BFS min hops over the recorded traversable edges
    And parent and via of /depth/c still name /depth/b and its link

  Scenario: a state lowered after it was explored is not explored again
    Given budget.maxDepth 3 and --priority '/depth/a*=10' --priority '/depth/b*=9' --priority '/depth/c*=8'
    When the crawl runs
    Then /depth/c is explored once, at depth 3, and is depth-capped
    And x's edge later lowers its depth to 2
    And the explore log contains /depth/c exactly once
    And /depth/c keeps depthCapped true and explored true

  Scenario: bounded BFS is unchanged and never lowers a depth
    Given bounded mode with no priorities
    When the main fixture crawl runs
    Then discovery and explore order equal test/fixtures/golden/bfs-order.json
    And no "depth lowered" log line is written

  Scenario: the bounded hard prune marks exactly the states it stopped
    Given a bounded crawl of /depth with budget.maxDepth 2 and no priorities
    When it finishes
    Then /depth/b and /depth/c have depthCapped true and explored true
    And /depth, /depth/a and /depth/x have depthCapped false

  # ---------- replay-chain limit ----------

  Scenario: reach() gives up past budget.replayChainLimit, independent of maxDepth
    Given a state whose replay chain is 3 deep with no entry URL
    And budget.replayChainLimit 2 and budget.maxDepth 6
    When reach() runs for it
    Then it returns null without navigating, and exploring it counts one unreachable state
    When budget.replayChainLimit is the default 10 and budget.maxDepth is 0
    Then the same state is reached

  Scenario: bounded mode floors the replay-chain limit at maxDepth + 2 (optimize round)
    Given bounded mode, the default replayChainLimit 10 and budget.maxDepth 9
    When reach() runs for a state whose replay chain is 11 deep
    Then it is reached, as under the old maxDepth + 2 guard, and a 12-deep chain is not
    And in full or flows mode the limit is replayChainLimit alone, whatever maxDepth is

  Scenario: a depth lowered after --resume reaches descendants recorded before it (optimize round)
    Given a /depth crawl with c prioritised that records c's child /depth/d at depth 4 and stops as x's explore begins
    When it is resumed and x's link lowers c to 2
    Then d is lowered to 3 through the c -> d edge stored in the checkpoint
    And d is explored at depth 3, not depth-capped, and c is not explored again

  Scenario: one traversable rule (optimize round)
    Then src/crawl/depth.ts's isTraversable is src/measure/graph.ts's isTraversable

  Scenario: replayChainLimit is config with a default that stays out of configHash
    Then buildConfig gives budget.replayChainLimit 10
    And a negative or non-finite replayChainLimit is refused
    And the default config keeps its pinned configHash, while a non-default limit changes it

  # ---------- crawl safety ----------

  Scenario: the depth fixture crawl stays safe
    When the /depth priority crawl finishes
    Then the planted 'Delete' button on /depth/b is an activated:false edge with to null
    And the fixture request log shows only GETs and nothing under /depth/api/
    And the main fixture's crawl-safety test still passes
