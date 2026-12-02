Feature: No request a page can make gets around the crawl safety layer
  D3 says every non-GET/HEAD/OPTIONS request is aborted. Playwright's context.route only sees
  requests it can tie to a frame of a page it controls. With the default config these skip it:
  WebSocket connections and frames, everything a SharedWorker requests, keepalive requests sent
  while a document unloads (sendBeacon, keepalive fetch, from any frame or worker), and
  speculation-rules prefetch and prerender. Each is closed in the crawler's launch():
  - WebSockets: context.routeWebSocket closes every page-frame WebSocket before it connects; the
    browser's proxy rules send every other ws:// and wss:// (workers) to a local listener that
    drops it. Both count in stats.blockedRequests.
  - WebTransport: https goes through a local CONNECT tunnel, and Chromium's WebTransport client
    refuses to connect through any proxy, so no page or worker can open a session.
  - A browser-wide CDP Fetch session (request stage) applies the request-stage safety rules
    (egress, blockRequestPatterns, the mutating block) to every request of every target, so the
    requests Playwright passes on unrouted (no networkId: unload keepalives, SharedWorker, OOPIF
    and worker unload requests) are judged too.
  - An init script in every frame: SharedWorker is an inert stub, navigator.sendBeacon drops a
    beacon the mutating block would refuse (returns false), fetchLater, RTCPeerConnection and
    WebTransport are removed, and speculation-rules scripts are neutralised before the browser
    reads them. Rule sets from a Speculation-Rules header are refused at their fetch, and
    prerendering is disallowed on the crawler's page.

  Background:
    Given the fixture app is running locally (test/fixtures/server.ts)
    And the standard robots.txt (Disallow: /private/)
    And the default safety config (blockMutatingRequests true, mutatingAllowPatterns empty)

  # ---------- AC1: speculation rules ----------

  Scenario: Inline speculation rules never cause a request
    Given /v2/probe/speculation has inline speculationrules with prefetch and prerender lists for
      /private/sp-prefetch, /private/sp-prerender, /_vercel/insights/sp (block-listed) and
      /v2/go-sp-private (a redirect into /private/sp-redirect)
    And document rules with eagerness "immediate" matching /private/sp-doc/*
    And a script-inserted rule set and one inside a script-created closed shadow root
    When it is crawled with maxDepth 0
    Then none of those URLs is requested
    And HTMLScriptElement.supports("speculationrules") is false in the page

  Scenario: A Speculation-Rules response header is refused at its rule-set fetch
    Given /v2/probe/speculation-header answers with "Speculation-Rules: /v2/probe/rules.json"
    When it is crawled
    Then /v2/probe/rules.json and the URLs it lists are never requested
    And the refused rule-set fetch counts in stats.blockedRequests

  Scenario: Speculation rules the first guard missed request nothing (review round 1)
    Given /v2/probe/speculation-variants has rules in an open declarative shadow root
    And scripts inserted as text/plain that a later task retypes to speculationrules and fills
    When it is crawled
    Then none of /private/sv-* or /_vercel/insights/sv-late is requested

  Scenario: Reporting headers are stripped (review round 1)
    Given /v2/probe/reporting answers with Reporting-Endpoints, Report-To and NEL
    When it is crawled
    Then the response the browser gets has none of them and no report is sent

  # ---------- WebTransport (review round 1) ----------

  Scenario: WebTransport sends nothing from any context
    Given /v2/probe/webtransport opens WebTransport sessions to the fixture's UDP listener from the
      page, a blob-URL dedicated worker, a nested worker and a data: worker
    And without the crawler the probe does send UDP datagrams (control)
    When it is crawled
    Then the UDP listener receives no datagram

  # ---------- the tunnel (review round 2) ----------

  Scenario: The tunnel is closed to other local processes and to private networks
    Given a crawl is running
    When another local client sends CONNECT without the per-crawl secret
    Then it gets 407 and the crawl goes on
    And with the secret, a port other than 443 or a crawl origin's, a private IP, or a name that
      resolves to loopback (for a public start origin) gets 403
    And an https crawl works through the tunnel with every safety layer applied

  Scenario: Nothing a local client sends crashes the crawl
    Given malformed CONNECT lines, ports 0, 65536 and 99999, IPv6 literals, a missing port,
      oversized headers, headers that never end, and more tunnels than the cap
    Then each gets an error answer or is closed, and the tunnel goes on serving

  Scenario: The tunnel reaches every checked address and never keeps a dead tunnel (review round 3)
    Given an https site bound only to 127.0.0.1, crawled at https://localhost (::1 resolves first)
    Then the crawl completes through the tunnel
    And a client that half-closes or aborts during a pending connect frees its slot at once
    And an upstream that never connects gets 502 after about 10 s
    And after as many aborted tunnels as the cap, a new tunnel still connects
    And the real secret appears in no launch option, log line, graph or file the crawl writes

  Scenario: Rules in nested open declarative shadow roots request nothing
    Given /v2/probe/speculation-nested has rules at every level of 2- and 3-level nested open roots
    When it is crawled
    Then none of /private/sn-* or /_vercel/insights/sn-* is requested

  # ---------- AC2: WebSocket ----------

  Scenario: A page WebSocket and its "DELETE everything" frame never reach the server
    Given /v2/probe/websocket opens ws://<fixture>/v2/ws and sends "DELETE everything" on open
    When it is crawled with the default config
    Then the fixture records no WebSocket upgrade and no frame
    And stats.blockedRequests counts the WebSocket

  Scenario: A dedicated worker's WebSocket never reaches the server
    Given /v2/probe/websocket also starts a dedicated worker that opens ws://<fixture>/v2/ws-worker
    When it is crawled
    Then the fixture records no upgrade for /v2/ws-worker
    And stats.blockedRequests counts it

  # ---------- AC3: SharedWorker ----------

  Scenario: A SharedWorker never starts, and the page still renders
    Given /v2/probe/shared-worker starts a SharedWorker (blob URL) that POSTs /v2/api/no/shared
    And starts one more through a fresh about:blank iframe's SharedWorker constructor
    When it is crawled
    Then POST /v2/api/no/shared never reaches the fixture
    And the page's state is recorded with its heading "SharedWorker probe" and the text the page
      writes after constructing the worker
    And stats.blockedRequests counts each SharedWorker

  # ---------- AC4: beacons on pagehide and unload ----------

  Scenario: Beacons sent while the page unloads never reach the server
    Given /v2/probe/beacons sends navigator.sendBeacon with a string, a Blob and a FormData on
      pagehide and on unload, through Navigator.prototype.sendBeacon.call and through an
      about:blank iframe's navigator
    And it sends keepalive fetch POSTs on pagehide
    And it links to /v2/dead-end
    When the crawler follows that link (navigating away)
    Then no POST reaches the fixture

  # ---------- AC5: allowlisted beacon ----------

  Scenario: An allowlisted beacon is sent exactly once, through context.route
    Given mutatingAllowPatterns ["/v2/api/ok/beacon"]
    And /v2/probe/beacon-allowed has a button "Send feedback" that calls
      navigator.sendBeacon("/v2/api/ok/beacon", "x=1")
    When it is crawled and the button is pressed
    Then exactly one POST /v2/api/ok/beacon reaches the fixture
    And the crawler's context.route handler saw exactly that one request

  # ---------- AC6: regression pins ----------

  Scenario Outline: Non-GET requests already blocked by the route layer stay blocked
    Given /v2/probe/regressions with <mechanism>
    When it is crawled with the default config (and the crawler navigates away from it)
    Then no non-GET request reaches the fixture

    Examples:
      | mechanism                                                    |
      | a dedicated Worker that fetches POST /v2/api/no/worker        |
      | a keepalive fetch POST on pagehide                           |
      | an <a ping="/v2/api/no/ping"> link the crawler follows        |
      | a CSP violation with report-uri /v2/api/no/csp-report         |
      | fetch POST, PUT, DELETE, PATCH and a custom method            |
      | XHR POST (async and sync)                                     |
      | sendBeacon while the page is open                             |

  Scenario: A prerendered page never runs and never sends anything
    Given /v2/probe/speculation prerenders a page that POSTs /v2/api/no/from-prerender
    When it is crawled
    Then the prerendered URL is never requested and no POST reaches the fixture

  # ---------- AC7: unchanged safety ----------

  Scenario: The existing safety and politeness tests pass unchanged
    Given test/safety.test.ts and test/crawler.test.ts are not modified
    When the full suite runs
    Then both pass, the gaps between requests are still at least actionDelayMs
    And every risky control on the probe pages is mapped as a blocked edge and never activated

  # ---------- AC8: docs ----------

  Scenario: D3 and README list the bypassing request kinds and how each is closed
    Then docs/decisions.md D3 lists WebSocket, SharedWorker, unload keepalives (sendBeacon,
      keepalive fetch, fetchLater), speculation rules and how each is closed, plus the residuals
    And README's safety section says the same in short
