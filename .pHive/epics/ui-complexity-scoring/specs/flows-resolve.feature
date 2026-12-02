Feature: Resolve auto, config and joined flows to one cheapest FlowPath each
  resolveFlows(graph, cfg, opts) turns every flow into one deterministic C5 FlowPath, or 'not-found'.
  Paths are searched over traversable edges only (to != null and note null, 'inferred-from-href' or
  'new-tab'; isTraversable in src/measure/graph.ts), by Dijkstra on an engine-independent approximate
  step cost. Engines never choose paths. Rules: docs/flows.md "Flow resolution".

  # AC1: match precedence
  Scenario: the cheapest of several matching states wins
    Given a hand-built graph where two states match a flow's `to`
    And one is reached by a click and the other by typing 20 characters
    When resolveFlows runs
    Then the path ends at the state reached by the click
  Scenario: equal cost goes to fewer hops
    Given two matching states at the same approximate cost, one over 2 steps and one over 3
    Then the path ends at the state 2 steps away
  Scenario: equal cost and hops go to the lower discovery order
    Given two matching states at the same cost and hop count
    Then the path ends at the one that comes first in graph.states
  Scenario: several states match `from`
    Given two states match `from` and one is nearer the goal
    Then the path starts at the nearer one
  Scenario: equal paths from two `from` states
    Given two `from` states with paths of the same cost and hops to the goal
    Then the path starts at the `from` state discovered first, whatever the states in between

  # AC2: blocked last step (amended in execution review round 1: Publish is recorded as 'destructive';
  # 'form-submit' is proved on Save settings)
  Scenario: `to.control` on the wizard's last step ends with a blocked press
    Given the fixture wizard crawled from step 1 at desktop
    And a config flow whose `to` is control { role: 'button', name: 'Publish' }
    When resolveFlows runs
    Then status is 'resolved'
    And the last PathStep has to null, blocked true and the Publish control
    And control.risk is the risk the crawler recorded, 'destructive'
    And every earlier step is a traversable edge
    And the fixture never received a request for /v2/api/publish
  Scenario: a form submit is a blocked last step with risk 'form-submit'
    Given the fixture settings form crawled at desktop
    And a config flow whose `to` is control { role: 'button', name: 'Save settings' }
    Then the last PathStep has to null, blocked true and control.risk 'form-submit'
  Scenario: a control that was pressed ends the path on its recorded edge
    Given `to.control` names a control with a traversable edge
    Then the last step is that edge, with blocked false
  Scenario: a control that was never pressed and is not risky
    Given `to.control` names a control with no recorded edge and no risk
    Then status is 'not-found' and the error says 'control never pressed'
  Scenario: a control whose press left the graph
    Given `to.control` names a control whose only recorded edge is a budget:* or left-app exit
    Then status is 'not-found'
    And the error says the control was pressed but its result is outside the graph, and names the note

  # AC3: auto flows
  Scenario: one auto flow per non-start state
    Given a measured fixture graph with N states
    When resolveFlows runs
    Then exactly N-1 flows have an id `auto:<stateId>`, none for the start state
    And each is resolved, kind 'auto', named `Reach <title or route>`
    And each fewestHops equals that state's levels.minSteps raw value
    And each path's steps join up from the start state to that state
  Scenario: a state with no traversable path from the start
    Then its auto flow is 'not-found' with path and fewestHops null

  # AC4: via
  Scenario: via legs are visited in order
    Given a config flow with via [m1, m2]
    When resolved
    Then the path reaches a state matching m1, then one matching m2, then the `to` state
    And it is the path with the lowest total cost through the stops, then fewer hops, then discovery order
  Scenario: the nearest stop is a dead end
    Given two states match the stop: A one click from the start with no way on, B two clicks away and leading to the goal
    Then the flow is resolved through B
  Scenario: the nearest stop gives a dearer total
    Given the near stop is 1 click away and 4 from the goal, and the far stop 2 clicks away and 1 from the goal
    Then the path goes through the far stop
  Scenario: a via stop that matches no state
    Then status is 'not-found' and the error names via[i] and its matcher

  # AC5: joined flows
  Scenario: two segments from two crawl sets are joined at a seam
    Given joined-segment-a.json and joined-segment-b.json each crawled as a crawl set at desktop
    And a JoinedFlowDecl whose segments point at those two configs
    When resolveFlows runs on the member crawled with segment 0's config
    Then status is 'resolved' and kind is 'joined'
    And the path holds segment 0's steps then segment 1's, each with its segment index
    And seams equals [index of the first segment-1 step]
    And fewestHops is the sum of the segments' fewest hops
  Scenario: the joined record belongs to segment 0's members
    When resolveFlows runs on a member crawled with another config
    Then the joined flow is not in the output

  # AC6: not-found
  Scenario: `to` matches no state
    Then status is 'not-found', path and fewestHops are null
    And the error names `to` and the matcher
  Scenario: a joined segment's crawl set is missing
    Then status is 'not-found', path and fewestHops are null
    And the error names the segment and its config path
  Scenario: a goal on a partial crawl
    Given a graph with unexplored or partial states
    Then every flow carries coverage 'partial'
    And a not-found error says the crawl is partial, so the goal may still exist

  # AC7: traversable edges only
  Scenario: only traversable edges are used
    Given cheaper routes to the goal over robots, excluded, risky-blocked, budget:* and left-app edges
    And a dearer route over performed and inferred-from-href edges
    When paths are searched
    Then the path uses only edges with to != null and note null, 'inferred-from-href' or 'new-tab'
    And an inferred-from-href edge (activated false) is traversed like a performed one
  Scenario: a blocked press is never a middle step
    Then a step with blocked true is only ever the last step of a config flow or of a joined segment

  # AC8: determinism
  Scenario: the same input gives the same output
    When the same graph and config are resolved twice
    Then the two results are deepStrictEqual
    And neither the graph nor the config was changed

  # Step cost and caps
  Scenario: the approximate step cost uses only the viewport class's preset
    Given the preset named by presetFor[viewport.class]
    Then a click costs M + Pbar + 2B, with Pbar = fitts.a + 2 * fitts.b
    And on a touch preset a click costs M + Pbar, with Pbar = tap.a + 2 * tap.b
    And type costs a click plus K per character, select M + 2 presses, navigate M
  Scenario: no preset for the viewport class
    Then every step costs 1, so the cheapest path is a fewest-hops path
  Scenario: caps
    Given a flow with more than 16 via stops, or a graph over 20,000 states or 400,000 edges
    Then the flow is 'not-found' and the error names the cap
  Scenario: the config caps are refused at validation
    Given a measure config with 17 via stops on a flow or segment, or 9 segments on a joined flow
    Then validateMeasureConfig throws invalid-config naming the field
  Scenario: auto-flow paths are bounded
    Given a graph whose auto-flow paths would hold more than 200,000 steps together
    Then the flows past the total are 'not-found' with an error naming the cap
    And shorter flows after them are still built

  # Joined segments: reading crawl sets
  Scenario: only readable crawl sets are listed
    Given a runs root with a valid set, a symlinked set directory, a directory that is not a set id and broken manifests
    Then segmentReadIn lists only the valid set
