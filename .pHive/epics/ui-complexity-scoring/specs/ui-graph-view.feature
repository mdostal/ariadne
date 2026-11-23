Feature: App graph view (ui-graph-view)
  /graph/<snapshotId> draws one snapshot's states and traversable edges with Cytoscape (G1 brief view 18a,
  wireframe frame v18a). Nodes are states nested in one compound parent per State.route; positions come from
  elkjs ('layered', direction DOWN, hierarchyHandling INCLUDE_CHILDREN) running in a Web Worker and are
  applied with Cytoscape's 'preset' layout. Edges follow the one traversable rule of src/measure/graph.ts
  (isTraversable: `to != null` and note null, 'inferred-from-href' or 'new-tab'): performed edges solid,
  inferred-from-href edges dashed and shown by default. A searchable node list and a details panel mirror
  the canvas, so the view works by keyboard and screen reader without it. Read-only.

  Background:
    Given every command runs through the lane wrapper (scripts/env.sh)
    And the UI is the production standalone build on 127.0.0.1:3301
    And global-setup has written the fixture runs (set A desktop: 5 states on 3 routes, 6 performed and
      11 inferred-from-href edges, blocked destructive/outbound/form-submit edges and budget:max-states edges)
      and the synthetic xss-fixture snapshot
    And beforeAll writes the "graph" snapshot, a copy of set A's desktop graph (no crawl set) where:
      | change                                                        | why                                   |
      | one state is unexplored and one is actions-capped (partial)   | coverage border styles                |
      | a 'new-tab' edge between two known states                     | traversable, drawn solid              |
      | a 'left-app' edge, a robots edge and an excluded edge         | never drawn, listed in details        |
      | a traversable edge to a state id that is not in the graph     | dropped, never drawn                  |
    And afterAll removes it

  # ---------- AC1: nodes, compounds, summary, worker ----------

  Scenario: one node per state, one compound per route, the summary and the layout worker
    Given Playwright records page.on('worker')
    When I open /graph/<fixture desktop id>
    Then the canvas reports 5 state nodes and 3 route compound nodes
    And the summary reads "5 states, 17 edges"
    And a Web Worker was created for the elk layout
    And the canvas reports the layout as done with every state node positioned

  # ---------- AC2: edges and the inferred toggle ----------

  Scenario: every traversable edge is drawn; inferred dashed; the toggle hides and shows them
    When I open /graph/<graph snapshot id>
    Then the canvas draws exactly the traversable edges between known states (isTraversable)
    And performed and 'new-tab' edges have line style solid
    And inferred-from-href edges have line style dashed
    And "Show inferred edges" is checked
    When I uncheck "Show inferred edges"
    Then no inferred-from-href edge is visible and every performed edge still is
    When I check it again
    Then every inferred-from-href edge is visible again
    And no blocked, budget:*, left-app or dangling edge is ever drawn

  # ---------- AC3: focus + neighbourhood, details panel, Escape ----------

  Scenario: selecting a node dims everything outside its 1-hop neighbourhood
    When I open /graph/<graph snapshot id> and click a node in the canvas
    Then the canvas reports that node as selected
    And exactly the nodes outside its 1-hop in/out neighbourhood over traversable edges are dimmed
    And the node list marks the same nodes as outside the neighbourhood
    And the details panel lists its route, title, discovery depth, coverage and its blocked edges with risk kinds
    When I choose "2 hops"
    Then exactly the nodes outside its 2-hop neighbourhood are dimmed
    When I press Escape
    Then no node is selected or dimmed and the details panel says to select a state

  Scenario: the neighbourhood counts inferred edges even while they are hidden
    Given "Show inferred edges" is off
    When I select by Enter in the node list a state whose only link to some state is inferred-from-href
    Then that state is still inside the neighbourhood (not dimmed)

  # ---------- AC4: keyboard parity ----------

  Scenario: keyboard only: search, Enter, details, Open state
    When I Tab into the node list's search field and type a route
    Then the list shows only states whose route or title matches
    When I press Enter
    Then the first match is selected, the canvas reports it as selected and centred, and the details panel opens
    And ArrowDown and ArrowUp move between the list's states and Enter selects the focused one
    When I Tab to "Open state" and press Enter
    Then the browser is on /snapshots/<id>/states/<stateId>

  # ---------- AC5: accessibility ----------

  Scenario Outline: axe is clean and the legends are present
    When the graph page is in its <state> state
    Then axe (wcag2a, wcag2aa, wcag21a, wcag21aa) reports zero violations in light and in dark
    And the shape legend (start diamond, dead end octagon, other ellipse), the border legend (complete solid,
      partial dashed, unexplored dotted) and the edge legend (performed solid, inferred dashed) are present
    Examples:
      | state        |
      | loaded       |
      | focused      |
      | inferred-off |

  Scenario: empty and unreadable snapshots are designed states
    Given a snapshot whose graph has no states
    When I open its graph page
    Then it reads "This snapshot has no states." and no canvas or worker is created
    Given a snapshot whose graph.json is not JSON, and one from another schema version
    When I open their graph pages
    Then each answers 200 with "Could not read this snapshot", Retry and "Back to Crawl sets", no worker, and axe clean

  Scenario: past the canvas limit the graph is not drawn
    Given a snapshot with 1,001 states (over the 1,000-state limit)
    When I open its graph page
    Then the status says it is too large to draw, no worker is created, and the list and details still work

  Scenario: Escape with focus in the details panel moves focus back to the list
    Given a state is selected and focus is on "Open state"
    When I press Escape
    Then the details panel is cleared and focus is on that state's list row
    And when a search hides that row, focus goes to the search field instead
    And Escape with focus elsewhere clears the selection and leaves focus where it was

  # ---------- AC6: guards ----------

  Scenario: Host and traversal guards
    When GET /graph/<fixture id> is sent with Host evil.example
    Then the proxy answers 403
    When GET /graph/..%2Fx, /graph/%2E%2E, an unknown id, a 300-character id or /graph/.hidden is sent
    Then each answers 404, never 500, and the id is not echoed

  # ---------- AC7: flayr timing (manual) ----------

  Scenario: flayr desktop timing is recorded
    Given a copy of the flayr signed-out desktop snapshot from set flayr-signed-out-set-20261122T165210Z
    When its graph page is opened on dragon on the production build
    Then node and edge counts, the worker layout time and time to interactive are written to
      docs/runs/<date>-flayr-graph-view.md and indexed in docs/runs/README.md

  # ---------- AC8: gates ----------

  Scenario: typecheck, build and e2e pass; dependencies only in ui/package.json at exact versions
    Then `npm run typecheck` (root and ui), the UI build with check-trace and ui/e2e/graph.spec.ts pass
    And cytoscape and elkjs appear only in ui/package.json, with exact versions
    And `git status` shows no tracked file changed by the e2e run

  # ---------- SEC MOD-1 ----------

  Scenario: the hostile synthetic state renders as text
    Given armXss(page)
    When I open /graph/<xss snapshot id> and select the hostile state in the node list
    Then window.__xss is undefined and no dialog fired
    And the hostile title and route are visible as literal text in the node list and the details panel
    And the blocked edge whose targetUrl is javascript: shows it as plain text, never as a link
    And every crawled URL link in the details panel is http: or https: with rel="noopener noreferrer"

  # ---------- SEC MAJ-1 ----------

  Scenario: the CSP is unchanged except worker-src, and the page raises no CSP violation
    When the graph page's response headers are read
    Then the CSP equals ui-scaffold-guards' policy plus exactly `worker-src 'self' blob:`
    And script-src and style-src carry no 'unsafe-inline' or 'unsafe-eval'
    When the page loads, lays out in the worker, selects a node, toggles inferred edges, fits and the
      window is resized (800, 1920, 800 px wide)
    Then no securitypolicyviolation event, CSP console message or page error is seen
