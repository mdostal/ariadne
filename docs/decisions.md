# Decisions

## D0: Build vs buy (PANT-1393, 2026-11-16)

**Decision.** Build the core and wrap commodity open-source pieces. The full evidence and per-part table are in [research/README.md](research/README.md).

**We build:**
- the crawler loop
- the state identity and graph model (JSON plus SQLite)
- the measures
- the chart viewer app
- guide routing and the guide API (MCP and HTTP)
- the graph diff

**We use and wrap:**

| Need | Tool | Licence |
|---|---|---|
| Browser driver, accessibility tree with boxes | Playwright | Apache-2.0 |
| Accessibility checks | `@axe-core/playwright` | MPL-2.0 |
| Accessibility checks, second engine | IBM `accessibility-checker` | Apache-2.0 |
| Contrast maths | colorjs.io | MIT |
| Graph viewer and layout | Cytoscape.js + elkjs | MIT; EPL-2.0 |
| On-page highlight | Driver.js | MIT |
| Agent-driven browser sessions | Playwright MCP | Apache-2.0 |
| Real-traffic edge weights (later) | PostHog API | n/a |

**Why:**
- No maintained open crawler produces a per-role and per-viewport state graph with control geometry. Crawljax has been inactive since 2023, and Screen Map is a single-author skill with no geometry.
- The commercial explorers (TestMu Kane, QA.tech, Frigade) keep their maps internal and offer no export. Octomind shut down in 2026.
- No tool computes UI complexity or diffs an app graph.

**Rejected:**
- Shepherd.js and Intro.js: AGPL plus a commercial licence.
- Skyvern: AGPL.
- Crawljax as a base: Java/WebDriver and unmaintained.
- Any hosted QA product as the graph source: lock-in.
- Mermaid as the main chart: limit of 500 edges.

**Still open:**
- No trial installs ran (no dragon access from this run; load above 30). PANT-1387 must confirm the Playwright `ariaSnapshot` + `boxes` approach on flayr.social with a short spike before building on it. *Resolved 2026-11-17 by the spike in D5.*
- A paid benchmark of TestMu Kane Exploration or Frigade needs the founder.

## D1. Crawler design on the D0 base (2026-11-16, PANT-1387)

D0 settled the base: **Playwright from scratch, Crawljax for ideas only** (it has been unmaintained
since 2023 and is Java/WebDriver). D1 does not reopen that question. It records how the crawler
applies D0, in TypeScript run with `tsx` (no build step).

**Ideas taken from Crawljax and adapted:**

| Crawljax idea | Ariadne |
|---|---|
| DOM state + comparators | State = normalized route + dialogs + selected tabs + the set of (role, normalized accessible name) of visible controls; sha256 → 16 hex chars. Near-duplicates on the same route merge (Jaccard ≥ 0.85, both sides changed); a strict superset (an opened menu) stays its own state. We do not hash DOM strings: on React/Next.js, class names, carousels and counters make them unstable. |
| Candidate clickables | Every interactive element from the in-page collector (native controls plus ARIA roles), outermost only. See D5 for why the collector, not `ariaSnapshot`, does the capture. |
| Crawl conditions | `excludeRoutes`, safety classification (risky controls become edges but are never pressed), and per-route and per-state caps. |
| Back-tracking via index reload | `reach(state)`: go to the state's entry URL; if that does not reproduce the signature, reach the parent and replay the action that first led there. |
| Budgets | `maxStates`, `maxDepth`, `timeLimitSec`, `perRouteCap`, `maxActionsPerState`, plus a resumable checkpoint after every state. |

Playwright supplies what D0 asked for: role+name locators (`getByRole`), phone and touch
emulation, request interception (to block analytics and every mutating request), and
`storageState` for the Clerk test roles on dev.flayr.social.

As D0 says, an LLM may later label states or fill forms. It never drives the crawl, because the
map must be repeatable so that we can diff it over time.

## D2. Storage: one JSON file plus one SQLite file per snapshot

JSON is the canonical, diffable artifact, and it is what the crawler resumes from. SQLite (via
`node:sqlite`, no native dependency) is the queryable copy for the Measure and Chart stages. Both
are written atomically (temp file plus rename). Schema: [graph-schema.md](graph-schema.md).

The JSON readers live in `src/read` (`readGraphJson` is in `src/read/graph-json.ts`, and
`src/store.ts` re-exports it for existing callers). Nothing under `src/read` imports `node:sqlite`
or `src/store.ts`, so the UI, which reads only through `src/read`, never pulls `node:sqlite` into
its bundle; `test/read.test.ts` walks the import graph and fails if it becomes reachable. SQLite
stays the queryable copy, written by `src/store.ts`.

`src/read` trusts its roots and nothing a caller passes. Ids are validated (`src/read/validate.ts`),
paths are confined to the runs root, and nothing below the root is reached through a symlink: a
symlinked run directory or graph file is not found, whether it points outside or inside the root.
Each file is read through one descriptor that is checked after the open (same device and inode as
the expected path, and on Linux the path `/proc/self/fd` reports), so a link swapped in between the
path check and the open is refused. The trust assumption that remains is write access to the runs
root as the same user: whoever has it can change what a snapshot says (edit `graph.json`, replace a
screenshot file), but cannot make the library return a file from outside the root. Two limits are
known. `screenshotPath()` returns a path, not a descriptor, so a caller that opens that path later
relies on the same assumption for the time in between. The UI is not such a caller: its screenshot
route (`ui-state-detail`) reads only through `loadScreenshot()`, which resolves the file with
`screenshotPath()` and then reads it through `openIn()` (O_NOFOLLOW, descriptor checked, size taken
with fstat on that descriptor and capped at 64 MiB), so for the UI the gap is closed. On a platform without `/proc`, only the device and
inode comparison runs, and a second swap timed inside that comparison could defeat it.

## D3. Safety is a classification, not a hope

Before acting, every control is classified (`src/safety.ts`): session, download, outbound link,
outbound auth, destructive name, form submit, or action verb on a button. Classified controls are
recorded as blocked edges (`activated: false`) and never pressed. A second net sits in the
network layer: every non-GET/HEAD/OPTIONS request is aborted (`blockMutatingRequests`), as are
third-party analytics and ad pixels. Typing never presses Enter. Native dialogs are dismissed,
downloads are refused, and service workers are blocked. When in doubt, the rules block: a missed
edge is cheap, while a real post or payment is not.

**Amended 2026-11-22 (crawl-unrouted-request-block): requests that skip `context.route`.** The
network net is only as good as what it sees, and Playwright's `context.route` does not see
everything a page can send. With the default config these reached the fixture on every load
(probes in `test/unrouted-requests.test.ts`, all failing on the earlier crawler): a WebSocket
upgrade and its "DELETE everything" frame (from the page, an about:blank frame and a dedicated
worker), a WebTransport session (QUIC over UDP, from a worker; found by the first review),
everything a SharedWorker requests, `sendBeacon` (string, Blob, FormData) and keepalive
`fetch` sent on pagehide or unload, and speculation-rules prefetch and prerender (into a
robots-disallowed path, a block-listed path and a redirect into `/private/`). The cause is the same
for most: Playwright passes on unrouted any request it cannot tie to a frame it knows. Requests
without a CDP `networkId` (an unloading document's keepalives, a SharedWorker's, an out-of-process
frame's or a worker's at unload) are continued at once, and SharedWorkers and speculation preloads
are not attached at all. Each kind is now closed in `launch()` (`src/crawler.ts`,
`src/crawl/unrouted.ts`, `src/browser/guard.js`), and each block counts in `stats.blockedRequests`
(except WebTransport, which fails inside the browser before anything is sent, and WebSockets
dropped by the black hole, which any local process can reach, so its connections are not counted):

| Request kind | How it is closed |
| --- | --- |
| WebSocket from a page frame (any frame, about:blank too) | `context.routeWebSocket` closes it (1008) before it connects: nothing leaves the browser. No allowlist in Epic 1. D16: a socket whose URL matches a `safety.webSocketBlock` rule is still never connected by the browser; the crawler opens it from Node (wss, port 443, public addresses only, to the address it checked) and relays only page frames that are one JSON object whose string `type` is in the rule's `allowTypes`; the Node side closes with the page's document, the page, the context and the session. |
| WebSocket from anywhere else (dedicated worker, `WebSocketStream`) | Launch flags send every `ws://` and `wss://` connection to a SOCKS "proxy" on 127.0.0.1 that the crawler owns and that drops each connection unread (`--proxy-server=http=direct://;https=127.0.0.1:<tunnel>;socks=socks5://127.0.0.1:<black hole>`, `--proxy-bypass-list=<-loopback>`; Chromium picks the SOCKS entry for WebSocket URLs before the https one). |
| WebTransport, from any context (page, dedicated, nested, blob: and data: workers) | The same flags send every https connection through a CONNECT tunnel on 127.0.0.1 that the crawler owns; it pipes bytes unread (TLS stays end to end), and the route layer and CDP sessions see https requests as before. Chromium's WebTransport client refuses to connect unless its proxy resolution is DIRECT, so every WebTransport session fails with `net::ERR_TUNNEL_CONNECTION_FAILED` before a single packet (tested: a worker's session to the fixture's UDP listener sends 0 datagrams, 5 to 15 without the tunnel). This holds in every worker, which an init script cannot reach. Rejected: `--disable-quic`, `--disable-features=WebTransport` and `--disable-blink-features=WebTransport` leave it working; stubbing it per worker through CDP auto-attach loses the race, because Playwright resumes each worker (`Runtime.runIfWaitingForDebugger` from any client releases it) and an http(s) worker's target only attaches after its script has loaded. The init script still removes the constructor from windows. |
| Anything Playwright passes on unrouted: unload keepalives (`sendBeacon`, keepalive `fetch`) from any frame or worker, SharedWorker requests, a GET sub-resource's redirect hops | A browser-wide CDP Fetch session (`newBrowserCDPSession`, request stage, every target) applies the request-stage rule (`requestBlock`: egress, `blockRequestPatterns`, the mutating block) to every request and every redirect hop. A routed request gets the same verdict from both layers and is counted once, by whichever refuses it; robots.txt stays with the route layer and the page's response-stage session (D11). |
| SharedWorker | The init script replaces it with an inert stub (an EventTarget with an unconnected port that fires `error`), so none ever starts; the page goes on rendering. |
| `navigator.sendBeacon` | The init script drops (returns false) a beacon outside `mutatingAllowPatterns`, from any frame and through any reference (`Navigator.prototype` is patched). An allowlisted one goes to the native `sendBeacon`: the route layer sees it while the page is open (and sends it once), the browser-wide session judges it while the page unloads. The story suggested re-sending it as a keepalive `fetch`; the probes showed that is no more visible to the route layer at unload, and the native call keeps the beacon's CORS and content-type rules. |
| `fetchLater`, `RTCPeerConnection` | Removed by the init script (sent after the page is gone; not HTTP). |
| Speculation rules (`<script type="speculationrules">`) | The init script makes `HTMLScriptElement.supports('speculationrules')` false and a MutationObserver retypes and removes each rules script before the browser reads it: the parser runs a microtask checkpoint before preparing a script, and a script-inserted rule set is only read in a later microtask. The observer watches the document, every shadow root a script attaches and the open shadow root (declarative ones too) of every element it sees added, for inserted scripts, a script's `type` changing and a script's text changing, so a script inserted inert and later retyped and filled is caught too. No Chromium flag or CSP turns preloading off (checked: `--disable-features=Prerender2,SpeculationRules`, data-saver emulation, `script-src` with `'unsafe-inline'`). |
| `Speculation-Rules`, `Reporting-Endpoints`, `Report-To` and `NEL` response headers | Only an outermost main frame's speculation header counts, and the page's response-stage session pauses those responses anyway: it continues them without these headers (`Fetch.continueResponse`, headers only; the body still streams), so no rule set is fetched and no report can be configured. A dropped `Speculation-Rules` header counts as a blocked request; reporting headers do not. |
| Prerendering | `Page.setPrerenderingAllowed(false)` on the crawler's page, so a prerendered page never activates or runs. |

Already blocked by the route layer, and now pinned by tests: fetch with every mutating method,
XHR (async and sync), `sendBeacon` and keepalive `fetch` while the page is open, a dedicated
worker's POST, a srcdoc frame's POST, `a[ping]`, a CSP `report-uri` report. A keepalive `fetch` POST
on pagehide was *not* blocked before (earlier reviews thought it was): it is now. Reports to
`report-to` / `Reporting-Endpoints` endpoints were never delivered from Playwright's contexts, even
with `--short-reporting-delay`.

Every layer fails closed: if either local proxy, either CDP session or an init script cannot be
set up, `launch()` closes the browser and the crawl stops before its first request. If the tunnel
dies, https and WebTransport fail; nothing falls back to DIRECT.

**The tunnel is closed to other local processes and to private networks** (dragon is a shared
host; `startTunnel` in `src/crawl/unrouted.ts`). Both proxies listen on 127.0.0.1 only and are
closed with the browser.
- *Authentication.* Each crawl draws a random secret (`crypto.randomBytes`), held only in
  `launch()`'s closure and Chromium's auth cache: never logged, written to disk, or put in the
  config, stats or graph. A CONNECT without `Proxy-Authorization: Basic ariadne:<secret>` gets 407
  and is closed. Chromium learns the secret from the browser-wide Fetch session
  (`handleAuthRequests: true`): a `Fetch.authRequired` whose source is `Proxy` and whose origin is
  the tunnel gets `ProvideCredentials` once per request; every other challenge (a server's own 401)
  gets `Default`, as before, so the secret never goes to a server. Chromium then sends it with every
  later CONNECT by itself. (Playwright's `proxy` launch option cannot express the http/https/socks
  split, so it is not used.)
- *Destinations, whatever the credentials.* Port 443 or a crawl origin's port only (403 otherwise).
  The host is resolved inside the tunnel (`dns.lookup`, all addresses); if any address is
  loopback, RFC 1918, link-local, CGNAT (100.64/10), 192.0.0.0/24, benchmarking (198.18/15), a
  TEST-NET, unspecified, multicast or reserved, or IPv6 loopback, ULA, link-local (any address with
  a zone id), multicast, IPv4-mapped, or NAT64 (64:ff9b::/96) or 6to4 (2002::/16) carrying a refused
  IPv4 address (`isPrivateAddress`), the tunnel answers 403, unless host:port is exactly a crawl
  origin's (the start origin or a `safety.allowedOrigins` entry; the fixture runs on 127.0.0.1).
  It then connects to the addresses it checked, in order until one answers (2.5 s per address
  while others are left; `localhost` resolves to ::1 first, and a server on 127.0.0.1 only is still
  reached), never to the name again, so DNS rebinding cannot swap them.
- *Robustness.* Host and port are validated (port 1 to 65535, IPv6 literals in brackets; 400
  otherwise), a failed lookup or connect answers 502, and an upstream that has not connected
  within 10 s gets 502 too. More than 256 open tunnels get 503. Each tunnel's slot is freed exactly
  once, as soon as either side hangs up: the client's `end` (http.Server sockets stay half-open, so
  `close` alone never comes), `close` or `error`, before or after the tunnel is up, the upstream
  closing, or the timeout. A page that aborts fetches to hosts that never answer therefore cannot
  fill the slots. Request headers must arrive within 10 s and fit in 16 KiB, bytes a client sends
  before the tunnel is up are held (at most 64 KiB), and every socket has an error handler. Nothing
  a local client sends can throw out of a handler (fuzz-tested), so it cannot crash a crawl.
- *The WebSocket sink* cannot take credentials (Chromium sends none to a SOCKS proxy), so anything
  local may connect to it; it only drops connections, and they are not counted in
  `stats.blockedRequests` (page-frame WebSockets are counted by the WebSocket route).

Residuals: a speculation rule set the parser puts in a declarative shadow root the guard cannot
reach in time can still start a GET prefetch, or a prerender's GET of its first URL. Open roots are
walked at every depth (2- and 3-level nesting tested, as Lit SSR and nested components render
them), so this is any closed root (`<template shadowrootmode="closed">`; no script can reach it),
and an open one whose host was already reported to the observer before its root was attached, with
nothing else added to an observed tree before the rules script ends (a script inside the host ahead
of the template, written with no whitespace). No script runs, since prerendering is disallowed, and nothing but that
GET is sent. Only a page that hides rules there on purpose does it. `<link rel="prefetch">` is a
routed GET sub-resource, so the block list applies and robots.txt does not (as for images, D11).

## D4. Politeness is enforced in code

There is one crawl per machine (a lock file) and one browser and page per crawl. A delay of at
least 250 ms between actions is enforced by validation (flayr uses 1000 ms). The crawler pauses
while the host's 1-minute load average is above `maxLoadAvg` (30 on dragon); pause time does not
count against the time budget. `--session-limit` lets a long crawl run as several short, resumable
invocations.

**Amended 2026-11-23 (the run queue, crawl-run-queue).** Only crawls take the lock, and long crawls
are serialized through one run queue. `ariadne queue add` writes an immutable QueueJob
(`ARIADNE_HOME/queue/<id>.json`) and its JobStatus; ONE hand-started worker, `ariadne queue run
[--watch]`, runs them, and a second worker is refused (`queue/worker.lock`, 'lock-held'). The worker is
the single lock owner of each cycle: it calls `acquireLockHandle()` exactly once per cycle, passes the
`LockHandle` to `runCrawlSet({ lockHeld })`, which never acquires again (R22), and releases it at the
end of the cycle, so a manual crawl or another job can run between cycles and the lock is never held
while the worker sleeps. It never spawns `ariadne crawl`; it runs the set runner in-process, so every
D3/D4/D11 guard of a manual crawl applies. A cycle advances one crawl-set member by one session
(`--session-limit`, `--chunk-states`), rotating through the set's viewports in order (desktop -> tablet
-> mobile) and skipping finished members. A repeating job goes back to the queue as a new status cycle
(cycle + 1, a new `queuedAt`) under the same id: round-robin, FIFO by `queuedAt`, then id. The job's
caps (mode, totals, chunk states, session limit) live in `QueueJob.args` and go with every chunk;
completed chunks are read only from `CheckpointV2.chunk.completed`. Queue files are untrusted (SEC
MOD-5: owner, mode, schema, the `crawl` argv validator, the set's config path, all checked before a
browser starts); the worker keeps a free-space floor (`queue.minFreeBytes`, SEC MOD-7); a stale lock
is taken over only inside a short-lived exclusive `<lock>.takeover` file, owners are told apart by a
random token and a pid's boot id and start time, and a live lock is never moved (SEC MIN-2). Inside
the takeover file the stale lock is removed only after re-checking that the takeover file still holds
this process's token; an unreadable takeover file is a LockError, and waits for it are at most 250 ms.
Residual race, accepted: if a process dies while holding `<lock>.takeover` (a section of microseconds)
and two others judge that file abandoned at the same instant, the second can remove the first's fresh
takeover file between its check and its removal, and both may then act on the stale lock. It needs a
crash inside that section plus two contenders within microseconds of each other. The queue never loops
unattended: a member stopped for any reason but its session's end (robots.txt, a Crawl-delay over the
cap, a blocked start) fails the job `invalid-config`, and cycles that make no progress while the host
load allowed work back off exponentially and fail at the third, naming the session limit. The host load
never fails a job: the worker waits for it before taking the crawl lock, and a session the crawler
still spent load-paused (the crawler paused for at least half the session limit or half the session's
wall time; only when that is unknown, the load was over the ceiling in at least half of the worker's samples)
only backs off, doubling up to 10 minutes; 24
hours of that in a row without progress fails it ("no progress under sustained load").
Before each chunk the worker waits for the host load, then reads the app version the member's start
page reports (a read-only probe page) and warns about, or refuses (`queue.appVersionChange`), a change
since the member's previous chunk (triage t-031). Reading it from the crawler's own start-page load
instead is a follow-up.
Triage t-044 (2026-11-30): the crawler also reads it during the session, with the same page script:
on every page it records from (the same version confirms the build; another one is checked on the
start page, which tells a redeploy from a second app on the origin), on the start page every 10
unconfirmed states and at session end. Under `refuse` the session ends before anything of the new
build is recorded and the job fails `stale-graph`; states recorded without a version of their own since
the last confirmation are marked in `snapshot.appVersionChanges`, not rolled back (a rollback would
have to undo the frontier, depths, suggestions and walkthroughs). Triage t-042 (same day): a page
timeout (a load, a replay or a screenshot) is recorded against its state or edge and the session goes
on in a fresh page; five in a row end it resumably and the job fails `internal`. Fix round 3
(2026-12-01): the attempts charged during those five are refunded (no page loaded after them, so the
app is the likelier cause than the state), and a retry waits for 3 other states' turns rather than
running back to back at the head. Final review (2026-12-01): five in a row no longer mean "down" by
themselves, because one state three levels into a hanging section spends all five in a single attempt
(2 + 2 + 1) and stopped every session uncharged. The start page is loaded once, in a fresh page: if it
loads the session goes on and the attempt is charged, confirmed (the state is given up after 3); if
not, the session stops and refunds as before. Only confirmed attempts are written to the checkpoint,
and when every queued state is waiting the one whose wait ends first is next. A manual resume from a checkpoint without `appVersion` seeds its
reference from the start page, never from `snapshot.appVersion`, which may be an `--app-version` label.
Triage t-056 (2026-12-01): flayr redeployed during a chunk, its pages reloaded themselves onto the
new build, and the next page call (the control lookup of an action) failed with Playwright's
"Execution context was destroyed, most likely because of a navigation": the chunk ended as an error
before the t-044 checks had their turn. A page that reloads or navigates by itself under a page call
is now recorded as its own kind (`stats.pageReloads`, `stats.pageReloadLog`), the crawl goes on in a
fresh page, and the action is tried again up to 2 more times before the attempt at the state is over
(it then stays queued like a state lost to a timeout, and is given up after 3 attempts). The start
page's version is read at once after every such reload, and after a screenshot dropped because the
main document was replaced during the capture (a mask that merely moved is not a reload), since a
self-reload is what a redeploy looks like from inside the page. A reload does not count toward the 5
page timeouts in a row: that stop asks whether the app is down, and a page that was just served again
says it is up. A closed page, context or browser stays an error.
Review of t-056 (2026-12-01): the retry pressed a stale action. Candidates are judged when a state
is collected, and the lookup of a recorded control falls back to the same CSS path and role, so on a
page loaded again (the reload retry, the t-044 repeat after a version check, any action after the
state was reached again, the replay that leads to a state) a control that had become "Delete account"
on a new build was clicked. `perform`, the one place that presses anything, now gets the element with
its control record as it is at that moment and applies the first attempt's rules to it (safety,
excludeRoutes, robots.txt, still a candidate), and refuses a fallback match under another name. A
risky control found that way is mapped as a blocked edge, never pressed. Also from that review: a
child frame that detaches during a capture is not a reload (only the main document counts), a page
that would not close is asked again between two states, and a version read that failed after a reload
is made again instead of being dropped.
Planner ruling (same day): the name rule is kept off ordinary first presses, where a label that
changes between the collect and the press would cost the control, and on retries, repeats and replays
names are compared without their numbers ("Inbox (3)" is "Inbox (12)"). The risk check stays on
every press.
Dead-page triage (2026-12-03): a full-mode tablet session hung for good on flayr's /docs/ai-assistants.
The page's renderer was gone, and the crawler waited on the screenshot's mask check, a raw DevTools
send (DOM.getDocument) that never answers once its renderer is dead; every Playwright page call
settles then ("Target crashed"), but a CDP session send does not. Stop, cancel and the session limit
were flags read between steps, and the worker's own SIGTERM handler only asked for a stop, so none of
them ended it. Every page call is now raced against the page dying, a bound (its own timeout plus
15 s, or 60 s) and a stop; a page that dies (`crashed`), closes by itself while the browser is up
(`closed`, which amends "a closed page stays an error" above), or wedges (`stuck`) is a page timeout
with that `cause`, so the t-042 rules apply: the state is kept or stays queued, a fresh page is
opened, 3 attempts then given up. A fresh page that does not open ends the session `interrupted`
(resumable, nothing charged). A stop or the session limit during a step cuts it within 250 ms. The
queue marks a job left `running` by a dead worker failed when a worker starts or the queue is
listed, and logs a line for every failed cycle. SIGTERM still re-queues the job (resumable, as
decided for the run queue): it ends `queued`, never `running`.
Review of that change (same day, NEEDS_FIXES), amended: (1) the queue's pre-chunk version probe had
no bound and ignored a cancel (a start page that never yields hung the worker with a fresh heartbeat):
every probe step is now raced against its bound and the worker's stop, and a cut probe is a version
that could not be read. Under `queue.appVersionChange: "refuse"`, with a previous version to compare,
such a chunk is not run and the job backs off like a cycle without progress (3 in a row fail it,
`internal`); under `warn` the chunk runs and the crawler compares what its pages report. A start page
that reports no version is unchanged: nothing to compare. (2) The browser is launched without
Playwright's own SIGINT/SIGTERM/SIGHUP handlers (they closed the browser under the step in flight and
the page's close was recorded as `cause: "closed"`); the crawler, `runCrawlSet` and the queue worker
take SIGHUP like SIGTERM, and a page that fails while a stop is due records nothing. A process killed
outright takes its browser with it (Chromium exits when its DevTools pipe closes), checked per signal.
(3) The 16000 px "very tall text" rule is gone: it could not be reproduced inside the crawler (27,000
to 60,000 px pages shot in 1.4 to 4 s) and cut most of the image off pages that shot fine. Every page
is shot full page; only a shot that times out gets a viewport-height shot after it, with a note
(graph-schema.md, "Full-page timeout"). (4) The session-end version check runs on a fresh page when
the limit cut a step, instead of being skipped. (5) A browser that does not close within 30 s has its
process killed by the pid it reported (still this process's child), and that is logged. (6) "No page
call outside a bound" is checked by test/unbounded-calls.ts, which parses src/ with the TypeScript
checker; each Playwright call that returns a promise must be inside a bounding helper, a handler,
`void`, or carry an `unbounded-ok:` reason. (7a) `queue list` marks a running job orphaned only when
its pid is dead here and its heartbeat is over 30 s old (`ORPHAN_HEARTBEAT_SEC`): from another pid
namespace a live worker's pid looks dead.
Round 2 of that review (2026-12-04, NEEDS_FIXES), amended: (N1) the viewport-height shot after a full-page
timeout used to run in the renderer that had just timed out; on a page that really grinds it timed out
too and the state was stored with no `screenshot` key, which broke `graph.sqlite` at every session end and
resume, for good. Now `screenshot` is an image or null at every layer (the capture, `graph.sqlite`
storing a missing value as NULL, a checkpoint loaded with a missing one), and (N3) the second shot is
taken in the fresh page the crawler opens after the timeout, with the state's URL loaded again and only
when it shows the same state; the note says what happened. Its cost per grinding state is in
graph-schema.md ("What a grinding page costs a chunk"). (N2) Under `queue.appVersionChange: "refuse"`, a
version that cannot be read no longer counts as a stall (3 of which failed the job in 3 to 5 minutes
for a late `load` event or a short outage): the probe loads the start page as the crawler does
(`domcontentloaded`, then an optional `load` wait), and an unread version has its own counter, a backoff
of 60 s doubling to at most 10 minutes, and a limit in time, `queue.appVersionUnknownLimitSec` (default
4 hours), after which the job fails `internal` with "start page unreadable: ..." (JobErrorCode gains no
member, as for the disk floor). The planner ruled on N7 that a start page that cannot be read on a
member's first chunk is handled the same way, in either mode, rather than failing the job after about 2
minutes in the crawler's first collect. (N4) The unbounded-call scanner checks the modules a session or
a queue cycle can load (their import closure) instead of exempting two files, flags indirect uses of
Playwright methods (`.bind`/`.call`/`.apply`, assignment, `page['evaluate']`), closures run outside the
guard they were made in and promises that wait on a Playwright event, stops a function's justification
at nested functions, and checks every caller of a function justified as a whole; its own fixtures hold
the eight calls the review added (test/unbounded-calls.test.ts). (Round-1 point 4) A running job records
its worker's boot id, pid start time and pid namespace: a reused pid is no longer taken for the worker,
and a worker in another namespace or boot, which cannot be seen from here, is left to the 10-minute
stale rule however long it is quiet. (N6) A state a stop drops while it is being added leaves no image.
For code that runs a browser inside a queue cycle (the sign-in branch builds on this),
src/crawl/browser-process.ts exports `launchChromium` / `OWN_SIGNALS` (Playwright's signal handlers off,
as the crawler and the probe launch), `stopCheck` (a stop check to run before a long step, throwing
`StepCutError('stopped')`) and `boundedStep` (a step raced against its time limit and a stop, which the
scanner treats as a bound), next to `withTimeout`. `openProbePage`'s justification holds only while every
caller bounds the open, so a new unbounded caller is flagged by the scanner.

**Amended 2026-11-23 (measure jobs, ui-measure-action).** Measure registers a job and never locks.
`ariadne measure --background` writes a `kind: 'measure'` JobStatus in `ARIADNE_HOME/jobs` and runs
the measure in a detached worker; neither it nor the worker takes the crawl lock, and measure jobs
are not on the run queue, so a measure runs while a crawl holds the lock. Measure jobs are bounded
instead (SEC MOD-7): one active job per snapshot or set and two in all, checked under a short
registration lock file that is not the crawl lock. A cancel is honoured between states and members,
and scores files are written only at the end, so a cancelled measure leaves the old scores in place.

**Amended 2026-11-22 (crawl sets, D9).** The lock is taken once per unit of work, by the crawl-set
runner, not by the CLI: `runCrawlSet` calls `acquireLockHandle()` exactly once for the whole set and
releases it at the end, so a three-viewport crawl is one acquisition. A caller that already holds the
lock passes its `LockHandle` (`{ readonly path; release() }`, `src/lock.ts`) as `lockHeld`; the
runner then never acquires and never releases it. That is how the run-queue worker
(`crawl-run-queue`) will call it, and the worker must import `LockHandle` and `acquireLockHandle`
from `src/lock.ts`. `acquireLock` stays non-re-entrant: a second acquisition from the same process
throws `LockError` like any other holder would (R22), which surfaces double acquisition instead of
hiding it. The CLI takes no lock itself; config, viewport and `--resume` errors stop it before the
lock is taken, and a held lock stops it before set.json or any run directory is written.

**Amended 2026-11-21 (screenshots).** The delay is a pause before each action and each navigation
(`politePause()` in `src/crawler.ts`), no longer a sleep after the page settles. Its length is
unchanged. A new state is now shot at the moment of its final collect, and a sleep in between would
let the page drift away from the recorded boxes. Screenshot and checkpoint time are crawl time and
count against the time budget; only the host-load pause does not.

**Amended 2026-11-20 (host rule).** The lock path resolves in this order: `ARIADNE_LOCK`, then
`ARIADNE_HOME/crawl.lock`, then `~/.ariadne/crawl.lock` (`defaultLockPath()` in `src/lock.ts`).
The lock is still not re-entrant; only its default path moved. Only crawls take it: Measure, the
read library and the UI never do. The lock is machine-wide only among crawls that resolve the same
lock path: a crawl started without `scripts/env.sh` (or without `ARIADNE_HOME`) falls back to
`~/.ariadne/crawl.lock` and would not exclude one that uses the `/pantheon` path, so on dragon
always run through `scripts/env.sh`.

On dragon, agents run Ariadne only through `scripts/env.sh <command>`. It exports `TMPDIR`,
`ARIADNE_HOME`, `PLAYWRIGHT_BROWSERS_PATH`, `npm_config_cache`, `UV_CACHE_DIR` and a sandbox `HOME`,
all under `/pantheon`, and refuses any of them, and `ARIADNE_LOCK` or `ARIADNE_RUNS`, pre-set to a
path outside `/pantheon/`.
`ARIADNE_HOME` is one fixed path (`/pantheon/shared/ariadne/home`), never per checkout, so every
checkout shares one lock and the one-crawl-per-machine rule holds. When `HOME` or `TMPDIR` is
outside `/pantheon`, `npm test` stops before any test file runs with "run tests via scripts/env.sh"
(`scripts/check-test-env.mjs` as `pretest`; the first host-rule test makes the same check). It ends
by checking that the sandbox `HOME` is still empty (`scripts/check-sandbox-home.mjs`).

`src/paths.ts` resolves the roots (`ARIADNE_HOME`; the runs root is `ARIADNE_RUNS`, else the
config's `outDir`, else `runs`) and is the only place that creates Ariadne's files:

- `target`, `role.name` and viewport names must match `^[a-z0-9][a-z0-9-]{0,63}$` (`SLUG_RE`),
  checked when the config loads. Paths built from them go through `confine(root, path)`, which
  follows `..` and symlinks and throws when the result is outside the root. A `--resume` directory
  is confined to the runs root the same way, before the lock is taken.
- Directories are created 0700 (`ensurePrivateDir`) and files 0600 (`writePrivateAtomic`), with the
  mode set explicitly so the umask does not matter. This covers `ARIADNE_HOME`, the lock, each run
  directory and the files in it. `ARIADNE_HOME/secrets/` is 0700 from its first use.

## D5. State capture: keep the in-page collector; `ariaSnapshot` agrees with it (2026-11-17, PANT-1387)

**Open item from D0.** Confirm `page.ariaSnapshot({ mode: 'ai', boxes: true })` on flayr.social
before building on it.

**Spike.** `spikes/aria-snapshot.ts` (Playwright 1.64.1, run on dragon 2026-11-17, load < 30, one
browser, mutating requests blocked, nothing clicked) loads four flayr.social signed-out pages at
both viewports. On each page it runs the collector, `ariaSnapshot` (YAML) and `ariaSnapshotJSON`
(same tree as JSON), then compares the sets of (role, normalized name). Raw output:
`spikes/aria-snapshot-result.json`.

| Page | Viewport | Collector visible+folded | `ariaSnapshot` interactive | Same (role, name) keys | Collector ms | ariaSnapshot JSON ms / YAML ms |
|---|---|---|---|---|---|---|
| `/` | desktop | 97 | 97 | 72 / 72 | 294 | 324 / 690 |
| `/help/features` | desktop | 220 | 220 | 144 / 144 | 496 | 497 / 811 |
| `/help/features/connect-accounts` | desktop | 114 | 113 | 99 / 100 | 512 | 304 / 589 |
| `/pricing` | desktop | 57 | 57 | 44 / 44 | 501 | 988 / 2299 |
| `/` | phone | 82 | 82 | 63 / 63 | 1199 | 1307 / 1996 |
| `/help/features` | phone | 212 | 212 | 143 / 143 | 406 | 404 / 604 |
| `/help/features/connect-accounts` | phone | 104 | 103 | 96 / 97 | 599 | 290 / 506 |
| `/pricing` | phone | 49 | 49 | 41 / 41 | 116 | 503 / 682 |

**What the spike confirmed.** `ariaSnapshot` works on flayr. Every interactive node had a `ref` and
a `box`, every link had its `url`, and all 10 sampled refs resolved through
`page.locator('aria-ref=…')`. Its control set matches the collector's: same counts, and the same
(role, name) keys on 7 of 8 pages. The one difference is a "Read the full guide" disclosure
(`<summary>`). The collector records it as a button. `ariaSnapshot` shows it only as a pointer
`generic`, so it is not a candidate action there. Because the two agree, the collector's accessible
names are the ones Playwright itself computes, and the role+name selectors are sound.

**Why the collector stays the capture source:**

- **Safety needs DOM facts that `ariaSnapshot` does not expose.** These are `inForm`, `isSubmit`,
  input `type`, link `target` and `download` (D3). Fail-closed classification would need a second
  DOM pass anyway.
- **Hidden controls.** `/help/features/connect-accounts` has 277 controls, and 163 of them are
  hidden (collapsed sections). `ariaSnapshot` leaves those out. The map records them as
  `visibility: hidden`, which Measure will need.
- **Fallback selectors and signature tuning.** `data-testid` (237 on connect-accounts) and the CSS
  path are fallbacks after role+name. `ignoreSelectors` regions (carousels) need DOM ancestry.
- **Cost.** `settle()` collects several times per state until two signatures match. Against
  `ariaSnapshotJSON`, the collector was faster on 5 of 8 pages, tied on 1 and slower on 2. YAML
  `ariaSnapshot` was slower than the collector on 7 of 8 pages, up to 4.6× (desktop `/pricing`).
  Running both on every settle would roughly double capture time.

**Where `ariaSnapshot` comes in.** The Guide stage, through Playwright MCP refs, which D0 already
lists. Per-screen structural diffs, through `toMatchAriaSnapshot`, in the Diff stage. To revisit:
if a later Playwright adds the DOM facts above, switch the capture to `ariaSnapshotJSON` and keep
the collector only for safety facts. Re-run `npx tsx spikes/aria-snapshot.ts <urls>` to check
that the two still agree.

## D6. Screen Map and FragGen: what was taken (2026-11-17, PANT-1387)

- **Screen Map** (MIT, `555cider/agent-skills`). We took the ideas and no code. Taken: a route
  template plus a structural signature (`normalizeRoute` turns id segments into `:id`), overlays
  (dialogs, menus, tabs) as their own states, and fail-closed safety classes (D3). We did not
  adopt its `map.json` schema: it has no role, viewport or box, which are core to Ariadne.
  `docs/graph-schema.md` adds them and keeps a similar states/edges shape, so an exporter to
  `map.json` stays cheap if we ever want one.
- **FragGen** (fragment-based state equivalence). Not adopted yet. Ariadne gets a similar effect
  in two cheaper ways. The signature is a set of controls rather than a DOM tree, so shared
  Next.js layout chrome adds the same keys to every state on a route. Near-duplicate merging
  (Jaccard ≥ 0.85) and `ignoreSelectors` absorb regions that rotate. Revisit if the signed-in
  dev.flayr.social crawl shows state blow-up from shared layouts.

## D7. Metric tree, part 1: scoring curves, the curves store and the `current` pointer (2026-11-21)

Part 1 covers the curves and their store (story `curves-lognormal`). The read-time tree and its
roll-up rules are part 2 (`metric-tree-rollup`, below). Format: `docs/measure.md` "Scoring curves".

- **Calibration is continuous, so scores are read-time.** `scores.json` holds raw values only (C2).
  A leaf score is computed when the snapshot is read, from the raw value plus a selected curves
  version, so a new curves version re-grades every snapshot without a re-measure and never makes
  `scores.json` stale.
- **Log-normal curve: Lighthouse's, inverted.** `src/measure/curves.ts` ports `getLogNormalScore`
  and `erf` from Lighthouse v13.6.0 `shared/statistics.js` (Apache-2.0). The licence header and an
  attribution are kept, and the ported block is unchanged apart from TypeScript types. Ariadne
  uses `1 - getLogNormalScore({ median: typical, p10: simple }, value)`, so higher means more
  complex, an anchor's `simple` value scores 0.1, its `typical` value scores 0.5, and Lighthouse's
  clamping bands carry over. A parity table in `test/curves.test.ts` checks the port against
  Lighthouse's own test examples.
- **Linear curve for bounded ratios.** `linear-clamped` is the line through (simple, 0.1) and
  (typical, 0.5): the input is clamped to `LeafDef.bounds` and the result to [0, 1]. It also handles
  leaves where fewer is more complex (`simple > typical`), which log-normal cannot.
- **Bad anchors fail at load time.** A log-normal anchor needs `0 < simple < typical` (Lighthouse
  throws otherwise), and a linear anchor needs `simple !== typical`. `loadCurves` refuses a file
  that breaks either rule, naming the file and the `AnchorKey`, so a bad derive never yields silent
  NaN scores. A leaf whose exemplar `simple` statistic is 0 (e.g. `items.riskyActions`) must be
  anchored `linear-clamped`. Epic 2's derive has to choose the curve accordingly.
- **Curves files are immutable, and the name is their identity.** `scoring-curves@N[-suffix].json`
  holds `contentHash`, the sha256 of its canonical JSON (keys sorted, no whitespace, `contentHash`
  left out). A file whose hash does not match was edited, and it is refused.
- **Where they live (Decision 1).** `ARIADNE_HOME/curves/` holds the versions and `current.json`
  (`{ current, history }`). The repo's `curves/` is a second, read-only source, filled by Epic 2's
  `ariadne curves export` for committing; its location is supplied at run time
  (`ARIADNE_CURVES_REPO`, D7 part 2). Lookup tries `ARIADNE_HOME` first, then `curves/`. One name
  in both places with different content is refused (a duplicate-name error), and with the same
  content it is listed once. The UI never writes tracked files. The pointer is global, not per
  target.
- **Selection.** `resolve('current' | 'none' | name)` returns a `CurvesFile` or null. `'current'` while
  the pointer is null is null, so every leaf is uncalibrated.
- **No production curves in Epic 1.** Anchors are derived, never hand-seeded. The only curves file
  is `test/fixtures/curves/scoring-curves@0-test.json` (`createdBy: 'test'`), which proves the
  mechanism and is never a production curve. `setCurrent()` exists for tests only. Epic 2 adds
  derive, then the re-grade diff, then accept (which moves the pointer and appends `history`),
  then export.

## D7. Metric tree, part 2: read-time scoring and the D2 roll-up (2026-11-21, metric-tree-rollup)

Part 2 covers the read-time tree (`src/measure/tree.ts`) and `loadScores` (`src/read/scores.ts`).
Format: `docs/measure.md` "Metric tree".

- **Scoring happens when scores are read.** `loadScores(id, { curves })` reads the raw
  `scores.json`, resolves the selection (`'current'` by default, `'none'`, or a version name)
  through the curves store, and applies the tree. Nothing is written: switching curves re-grades
  with no re-measure, and the result carries `raw` (the file as parsed) for drill-down.
- **The tree is pure.** `scoreSubject(input, curves)` and `scoreSnapshot(raw, curves, sel)` do no I/O
  and read no clock, so Epic 2's re-grade diff can score one snapshot under two versions and
  compare. Both take an optional registry (default `REGISTRY`) for the informational flag and
  `LeafDef.bounds`.
- **Roll-up (Decision 2, as the founder set it).** A family's score is the unweighted mean of its
  applicable, non-informational, calibrated leaves (`n/a` weighs 0). A leaf with no anchor in the
  selected version is `uncalibrated`: it is listed in `excludedLeaves` and does **not** null its
  family. A failed non-informational leaf nulls its family (`failed-leaf`), anchored or not. Reason
  precedence: `failed-leaf` > `no-applicable-leaves` > `uncalibrated`. Informational leaves
  (e.g. `levels.discoveryDepth`) are shown and never averaged. Everything is labelled
  `basic-average`; there are no weights.
- **Complexity is "k of n families".** It is the unweighted mean of the families that score
  (`included`); the others are in `excluded` with their reason. n counts only the families that
  have a leaf in that subject, so a family with no registered leaf at that level is not shown as
  missing, and Epic 2 families appear once their leaves are registered.
- **Scopes.** A state has a fold and a page subject; its `whole` leaves join both and are anchored
  at scope `whole`. Flows and the app are scope `whole`.
- **No curves.** With `'none'`, or `'current'` while the pointer is null, every leaf is
  uncalibrated and every family and complexity is null. Because the default is `'current'`, every
  view becomes calibrated the moment Epic 2 accepts a version, with no code change.
- **Cache.** The scored result is cached in-process, LRU of 32, keyed by
  `sha256(scores.json bytes)|curves name|contentHash` (`none` without curves). The key is the content,
  so nothing invalidates it; cached results are deep-frozen because callers share them. Staleness is
  recomputed on every call (a graph.json hash compare) and is never cached. A missing graph.json reads
  as `graph-changed`.
- **The repo `curves/` is a runtime root, never a build-time path (fix-loop 1).** Code reachable from
  `src/read/index.ts` never derives a path from `import.meta.url`: the UI's Turbopack build treats
  `new URL('../../curves', import.meta.url)` as an asset to bundle (the build failed with "Can't
  resolve '../../curves'"), and even when it builds it rewrites the URL into the standalone tree,
  where the repo's `curves/` is never shipped. So the repo source is a root the caller supplies:
  `ReadRoots.curvesRepo`, omitted or null meaning no repo source. The default roots of
  `createReadApi()` (what the UI facade calls, with no arguments) read `ARIADNE_CURVES_REPO` at run
  time through `curvesRepoDir()` in `src/paths.ts`, with the same `turbopackIgnore` pattern as
  `ARIADNE_RUNS` (D8, packaging half). Only an absolute path to an existing directory counts;
  unset, relative, missing or not a directory means no repo source: fail closed, never a crash.
  `ariadne ui` (the CLI, which is never bundled) computes `<repo>/curves` from its own location and
  passes it to the standalone server as `ARIADNE_CURVES_REPO`, unless an absolute path is already set
  (`src/cli/ui-env.ts`). Epic 2's CLI curves commands pass `curvesRepo` the same way. Request input
  still never selects a root.
- **Curves errors are UI-safe.** `CurvesFileError` (`code: 'corrupt-curves'`) and
  `DuplicateCurvesError` (`code: 'duplicate-curves'`) carry no directory in `message` (a file is
  named by its base name, a source as "ARIADNE_HOME/curves" or "the repo curves/"); the full paths are
  in `path` / `paths`, for logs. The home page shows a curves or scores read failure as
  "unavailable", never an error page.
- **Coverage (coverage-flags, 2026-11-22).** Structural leaves carry `LeafValue.coverage` from the one
  rule in `src/measure/coverage.ts` (`unexplored` = `!explored`; `partial` = explored with
  `actionsCapped > 0` or `depthCapped`; else `complete`), and a dead end counts only on a complete
  state: an unexplored or depth-capped state has no traversed out-edges, which says nothing about
  the app.
- **Traversability and dead ends (leaves-levels-connectivity, 2026-11-22).** The Levels and
  Connectivity leaves read only traversable edges. An edge is traversable when `to != null` and its
  `note` is null, `'inferred-from-href'` or `'new-tab'`; `activated` is **not** required (planner
  decision A, superseding the outline's "activated and to != null"): an inferred-from-href edge is
  a link to a known state that a user can click, and excluding it would undercount degree and invent
  dead ends on every nav page. Blocked edges (`to: null`: risky, `robots`, `excluded`), `budget:*`
  and `left-app` edges are never traversable. `isTraversable()` in `src/measure/graph.ts` is the only
  definition; later stories (flows, path selection, the graph view) reuse it. `connectivity.deadEnd`
  is 1 only on a **complete** state with no traversable exit to another state and no explained exit:
  a `robots` or `excluded` blocked edge, or a `to: null` `budget:*` edge (exits the crawl chose not
  to follow, so the dead end is explained: 0). A budget edge reached a new state that only the
  budget kept out of the graph, so counting it as an exit keeps budget-exhausted crawls (flayr
  included) free of false dead ends (planner decision, review round 1). Explained exits stay
  non-traversable: they never count toward `outDegree` or the distances. Risky blocked edges and
  `left-app` edges neither count as exits nor explain a dead end. Partial and unexplored states are `n/a` with their coverage, never 1. Until
  t-034 lands, an explored state with no edge of any kind in a snapshot that logged unreachable
  states is `n/a` with a note (its `reach()` probably failed). Graph algorithms are written in house
  (BFS, Brandes, Botafogo): no runtime dependency, so `graph.ts` stays safe to bundle;
  graphology + graphology-metrics are pinned dev dependencies, used only as the test oracle for
  betweenness. Formulas: `docs/measure.md` "Levels" and "Connectivity".
- **Read-library rules hold.** `loadScores`, `listCurves` and `loadCurves` are `createReadApi()`
  methods: the snapshot id and curves name are checked with the shared validators (`isCurvesName`
  now lives in `src/read/validate.ts`; `curves-store.ts` re-exports it), files are read
  through `openIn()`/`confine()`, and a symlink out of the runs root, `ARIADNE_HOME/curves` (file or
  directory) or the repo `curves/` is not-found. Nothing under `src/read` reaches `node:sqlite`.

## D8. The UI: loopback only, guarded, writes only through the CLI (2026-11-21, ui-scaffold-guards)

This is the security half of D8. `ui-read-lib-bridge` adds the packaging half (tracing, the
server-only facade, the `packages/read` fallback). The UI (`ui/`, Next.js standalone) reads
through `src/read` and writes only by spawning the `ariadne` CLI. Every rule below has a test;
the pre-exec security verdict
(`.pHive/specialist-phases/security:plan-audit/ui-complexity-scoring/verdict.md`) assigned them.

- **Loopback only, with no rebind option.** Every way of starting the UI binds 127.0.0.1:
  `npm start` and `npm run dev` pass `-H 127.0.0.1`, `start:standalone` sets `HOSTNAME=127.0.0.1`,
  and `ariadne ui [--port N]` (default 3200) starts the standalone server with
  `HOSTNAME=127.0.0.1` and `PORT` set in the child's environment. It removes `HOST` and
  `ARIADNE_UI_HOST` from that environment and ignores its own `HOST`/`HOSTNAME`, because Next's
  standalone server binds every interface when `HOSTNAME` is unset. `--host` and `--hostname`
  are unknown options (exit 2). No option or environment variable changes the bind address
  (there is no `ARIADNE_UI_HOST` in Epic 1). `ui/scripts/check-bind.mjs` proves this for
  `npm start`, `npm run dev`, `npm run start:standalone` and `ariadne ui`, once with ambient
  `HOSTNAME`/`HOST`/`ARIADNE_UI_HOST=0.0.0.0` and once with them unset. It reads the kernel's
  LISTEN sockets from `/proc/net/tcp` and `/proc/net/tcp6` and requires exactly 127.0.0.1. A
  successful connect to 127.0.0.1 proves nothing, because a wildcard bind passes it too.
- **Host check on every method and path** (`ui/proxy.ts`, matcher `/:path*`). This departs from
  Portunus on purpose: GET serves screenshots, so a DNS-rebinding page must not read them (grill
  H6). Only `localhost`, `127.0.0.1` and `[::1]` pass, with any port. The proxy is an ordered list
  of independent checks, and the first failure answers:
  1. A `Forwarded` header, or an `X-Forwarded-Host` other than the Host itself, gets 403. Nothing
     proxies this UI. Next's own server sets `X-Forwarded-Host` to the Host before the proxy runs
     (when the request has none), so a client-sent one is visible only when it differs; one equal
     to the Host changes nothing. A duplicated `X-Forwarded-Host` arrives joined (`a, b`), never
     equals the Host, and is refused.
  2. A non-loopback Host gets 403.
  3. For writes (anything but GET/HEAD), a missing `Origin`, an `Origin` that is not this origin,
     or a `Sec-Fetch-Site` other than `same-origin` (when the header is present) gets 403. The
     app's own `fetch()` calls always send both, so only non-browser clients ever lacked them.
  4. For writes, a `Content-Type` other than `application/json` gets 415.
  Epic 2's per-launch token check (a one-time URL exchanged for an HttpOnly, SameSite=Strict
  cookie) slots in after check 2 without restructuring.
- **Headers on every response, the proxy's own 403 and 415 included** (`ui/lib/security-headers.ts`,
  the one place they are defined; `next.config.mjs` has no `headers()` block). The CSP is
  `default-src 'self'; script-src 'self' 'nonce-<per request>'; style-src 'self' 'nonce-<…>';
  img-src 'self'; font-src 'self'; connect-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'none';
  form-action 'self'; frame-ancestors 'none'` (`worker-src 'self'` added by ui-graph-view, below). The other headers are `X-Frame-Options: DENY`,
  `Cross-Origin-Resource-Policy: same-origin`, `X-Content-Type-Options: nosniff` and
  `Referrer-Policy: no-referrer`. No `Access-Control-Allow-*` header is ever sent. script-src
  never gets `'unsafe-inline'` or `'unsafe-eval'`. The nonce reaches Next through the request's
  `Content-Security-Policy` header (and `x-nonce`), and Next puts it on its own scripts. So every
  page renders dynamically. Framing is the write guard's only bypass: a click inside a framed
  copy passes the Origin, Host and JSON checks. That is why `frame-ancestors 'none'` and
  `X-Frame-Options: DENY` are required, and an e2e frames the UI from a second local origin.
  Views draw bars with SVG attributes rather than inline `style` attributes, so `style-src` needs
  no `'unsafe-inline'`. A later story that needs `style-src-attr 'unsafe-inline'` (styles only,
  never scripts) adds it in `security-headers.ts` with its reason here.
- **Requests Next answers before the proxy.** `next.config.mjs` sets
  `skipTrailingSlashRedirect: true`, so a trailing slash (`/jobs/`, `/api/jobs/<id>/`) reaches
  the proxy and gets its checks and the full header set (a 404, never a redirect). One shape
  still does not: a request target containing `//` or `\` (for example `//`, `//evil.example`,
  `/jobs//x`, `/\x`) and an absolute-form request line (`GET http://evil.example/ HTTP/1.1`).
  Next 16.4 answers these with an unconditional 308 in `base-server.js` and
  `router-utils/resolve-routes.js` (`normalizeRepeatedSlashes`), before the proxy and before the
  Host check, and no config option turns that off (`skipProxyUrlNormalize` covers only
  `/_next/data` normalization). These 308s carry no CSP, X-Frame-Options or CORP. That is
  acceptable for three reasons:
  - Their body is the normalized URL as plain text: no app content, script or data, so nothing to
    frame, embed or read.
  - For every shape a browser can send, the `Location` is a path on the same origin (repeated
    slashes collapse to one, so it is never scheme-relative). Following it goes through the proxy,
    which applies the Host check and every header. A framed or rebound request therefore ends at a
    403 or at a response with `frame-ancestors 'none'`.
  - Only the absolute-form request line produces an off-origin `Location` (it echoes the request
    target's host). Browsers send absolute-form only to a configured forward proxy, never to an
    origin server, so only a raw client already on this machine can get it, and all it gets is
    that header.
  `ui/e2e/headers.spec.ts` checks all of this: the trailing slash, the `//` and `\` Locations, and
  the absolute-form case serving no app content. A Next upgrade that changes it fails there.
- **No Server Actions.** There is no `'use server'` anywhere under `ui/`. Writes are `fetch()`
  calls to route handlers; refreshes are GET re-renders. The proxy never treats a `Next-Action`
  request specially: such a POST is `text/plain` or multipart, so it gets 415.
  `test/ui-source-guards.test.ts` also fails on `dangerouslySetInnerHTML`, on assignments to
  `innerHTML`/`outerHTML`, and on calls to `eval` or the `Function` constructor in `ui/app` and
  `ui/lib`.
- **The argv convention** (`ui/lib/ariadne.ts`, R15). `buildArgv()` alone builds the argv:
  `[subcommand, verb, --name=value per option (a boolean as bare --name), --json, then -- and the
  positionals]`. A value that starts with `-` is never read as another option, and a positional is
  never read as an option at all. The allowlist is a table of (subcommand, verb) pairs. This
  story adds `jobs cancel`. Each later story appends exactly its own pairs (`measure`,
  `priorities set|rm`, `flows accept|reject`, `queue add`, and in Epic 2 `curves derive|accept`)
  and never widens an entry. Every argument is at most 512 characters, with no control
  characters. The executable is the absolute path in `ARIADNE_BIN`: `ariadne ui` sets it to its
  own entry (`bin/ariadne.js`), and the e2e sets it to the stub. There is no PATH lookup, and
  when `ARIADNE_BIN` is unset or relative nothing is spawned. The spawn uses `shell: false`.
  Every spawn sets `ARIADNE_CALLER=ui`, so the CLI can refuse person-only verbs. stderr is
  dropped; the UI shows only the designed text for an error code. Each write route's argv also
  runs against the real CLI in a node:test (`test/ui-ariadne-argv.test.ts`).
- **Read projections.** `GET /api/jobs/<id>` (and the job page) send `toPublicJob(status)`:
  `error.message` is dropped and `lastRunDir` is reduced to the run id. Job ids must match
  `JOB_ID_RE` (`src/read/validate.ts`) before any read; a malformed id is a 404.
- **Rejection logging.** Each proxy rejection writes one stderr line with the ISO time, status,
  method, path, Host, Origin and reason (values quoted, at most 200 characters each). The request
  body is never logged.
- **No image optimizer.** `next.config.mjs` sets `images.unoptimized: true`, so `/_next/image`
  is a 404.
- **Dependency policy.** `next`, `react` and `react-dom` are pinned to exact versions (as are the
  dev dependencies; `playwright-core` is held at the `@playwright/test` version through
  `overrides`). `ui/package-lock.json` is committed. Every scripted install (README, the Playwright
  `webServer`, `check-bind`) uses `npm ci`. `npm --prefix ui run test:audit`
  (`npm audit --omit=dev --audit-level=high`) is a test gate. **A Next.js or React security
  release is applied before the next UI story starts.** Next.js is the whole trust boundary of
  the UI and has a history of middleware-bypass and RSC bugs.
- **Host rule.** `NEXT_TELEMETRY_DISABLED=1` in every script. Next's `conf` store would otherwise
  create `~/.config/nextjs-nodejs` even with telemetry off, so `XDG_CONFIG_HOME` points into
  `ui/.next/cache/config`. The e2e keeps `ARIADNE_HOME`, `ARIADNE_RUNS`, its logs and the stub log
  under `$TMPDIR`, and the sandbox HOME stays empty.

### D8, the motion offer page: the demo host, frame-src and a stdin body (2026-12-31, motion-offer-page)

- **The demo host is a second listener in the UI server process.** `ui/instrumentation.ts` (Next's `register()`,
  nodejs runtime only) starts `src/motion/demo-host.ts` on `127.0.0.1` with an ephemeral port, however the server is
  started. Its origin, `http://127.0.0.1:<port>`, is a different origin from the app; it is published in
  `ARIADNE_MOTION_DEMO_ORIGIN` (`src/motion/demo-origin.ts`). It answers GET and HEAD only (405), a loopback Host with
  its own port only (403), and only the pinned public catalogue's dist files and `LICENSE`, the one-option embed view,
  `/host/frame.css`, `/host/frame.js` and, while the judge's checkout is present, the private package's demo page
  (`demo/index.html`, served at `/private/embed/<entry id>` for every entry) and its `demo/` and `dist/` files, read
  in place (404 otherwise; no dotfile, no `.git`, no `%`, no symbolic link below a served folder).
  Every response has `default-src 'none'`, `script-src 'self'` plus the sha256 of the served document's inline
  scripts, `connect-src 'none'`, `form-action 'none'`, `base-uri 'none'`,
  `frame-ancestors http://127.0.0.1:<app port> http://localhost:<app port>` and a `sandbox` directive, with nosniff
  and no-referrer. frame-ancestors names the app's own origin only (the UI answers both Host names), never another
  loopback port: the app port is PORT (`ariadne ui`, `npm run start:standalone` and the e2e server set it, and Next's
  start-server sets it to the listening port before `register()`). With no known app port it is `'none'` and the
  host logs a warning: it fails closed, never to a wildcard (review 2026-12-31, N1).
  `[::1]` is not in frame-ancestors: CSP has no IPv6 literal source and the UI binds 127.0.0.1 only.
- **Public and private answers differ in three headers.**
  - Public (`/public/`, `/host/`): `sandbox allow-scripts`, so a public document always has an opaque origin.
    `Access-Control-Allow-Origin: *` on the pinned dist files and `LICENSE` only (the opaque frames load the
    catalogue's modules and stylesheets in CORS mode). Those files are fixed per pinned commit, so they carry
    `Cache-Control: private, max-age=86400, immutable` and every frame shares one copy; the embed HTML, `/host/*` and
    every refusal are `no-store`. With `no-store` on everything, 179 frames on one page made Chromium refuse over
    6000 loads (`net::ERR_INSUFFICIENT_RESOURCES`); cached, all 179 report in under a second.
  - Private (every `/private/*` answer, refusals included): `sandbox allow-scripts allow-same-origin`, so the private
    demo page runs with the demo host's own origin (never the app's, which the story allows) and loads its modules
    same-origin; `Cross-Origin-Resource-Policy: same-origin` (so no other loopback port, which is the same site, can include a private file); `no-store`; and never `Access-Control-Allow-Origin`.
    With ACAO, any website could create a sandboxed (origin `null`) frame and read the private code from the
    loopback port. The page uses `privateDemoSandbox` (`src/motion/demo-origin.ts`) for private frames only and asks
    `privateDemoAvailable()` (synchronous: the checkout is found and holds `demo/index.html`) before it shows one.
- `ariadne ui` passes `ARIADNE_REPO_ROOT` so the host finds `configs/` and its frame assets without any path computed
  from `import.meta.url` in the bundle.
- **frame-src.** The app's CSP (`ui/lib/security-headers.ts`, still the one place) gains `frame-src <demo origin>`,
  read per request, or `frame-src 'none'` when no host runs. Every other directive is unchanged, the app's own
  `frame-ancestors 'none'` and `X-Frame-Options: DENY` included. The page's public frames are
  `sandbox="allow-scripts"` without `allow-same-origin`: a frame cannot read the app, and a POST it sends carries
  `Origin: null`, which the proxy refuses. A private frame adds `allow-same-origin` and so runs with the demo host's
  origin: a different origin from the app (another port), so it cannot read the app either, and its POST carries the
  demo origin, which the proxy refuses as cross-origin.
- **stdin carries the body for one verb.** `POST /api/motion/picks` runs `ariadne motion picks --json -- <snapshot
  id>` with the JSON body on stdin: `runAriadne` takes an optional `stdin` (at most 1 MiB, a pipe only when given;
  every other call keeps stdin ignored). The argv rules (pair allowlist, `--name=value`, `--json`, `--` then the
  positionals) do not change, and `ALLOWED_COMMANDS` grows by `["motion", "picks"]` only. The route reads at most
  256 KiB, checks the body's shape before any spawn, and answers with the envelope's code and field only. The CLI
  reads at most 1 MiB, takes an id only, checks everything again and never echoes stdin.

### D8, packaging half: the read library in the standalone build (2026-11-21, ui-read-lib-bridge)

- **Path taken: Turbopack tracing config. No `packages/read` workspace.** The UI imports the read
  library (`src/read/index.ts`, contract C11) as `@ariadne/read`, a tsconfig path to
  `../src/read/index.ts`. `ui/next.config.mjs` sets `output: 'standalone'`,
  `outputFileTracingRoot` and `turbopack.root` at the repo root, and `experimental.externalDir:
  true`. Turbopack compiles `src/read` (`.ts` import specifiers, no build step of its own)
  straight into the server chunks, so nothing under `src/` has to be copied into
  `.next/standalone` at all. The pinned fallback was never needed: `next build` resolved and
  compiled `@ariadne/read`, and `check-trace.mjs` passed.
- **Only what the server needs is traced.** `src/paths.ts` builds the two roots from the
  environment (`resolve(process.env.ARIADNE_HOME || …)`, `resolve(process.env.ARIADNE_RUNS || …)`).
  Turbopack cannot scope those paths, warned "Dynamic filesystem access causes tracing of the
  whole project", and copied all of `ui/` (sources, e2e, scripts) into the standalone output. The
  two calls now carry `/*turbopackIgnore: true*/`: they are runtime data roots, never code. The
  comment changes nothing for tsx or the CLI. The build prints no warning, and the standalone
  output holds Next's server, the chunks and the traced `node_modules` only.
- **One server-only door.** `ui/lib/read.ts` starts with `import "server-only"`, so `next build`
  fails when a client component imports it (the e2e proves this with a planted `'use client'`
  page in a scratch copy). Every server component and route imports the read library through it;
  nothing else under `ui/` imports `@ariadne/read` or `src/read`. The facade hands the whole module
  namespace to its version check (`READ_API_VERSION`, expected 1), which keeps the library's export
  table, sentinel included, in the minified chunks.
- **Roots come only from `src/paths.ts`.** The facade calls `createReadApi()` with no arguments,
  so the roots are `ARIADNE_RUNS` and `ARIADNE_HOME` from the server's environment (`ariadne ui` or
  the e2e sets them). No root, path or file name ever comes from request input; requests carry ids
  only, checked by the validators in `src/read/validate.ts`.
- **The trace check** (`ui/scripts/check-trace.mjs`, run by `postbuild` after the static assets
  are copied, so a failure fails the build). It fails unless:
  1. the read library is in the output: `"READ_API_VERSION"` (quoted, an export-table entry) is in
     a server chunk, or `READ_API_VERSION` is in a traced `src/read` file;
  2. no file anywhere under `.next/standalone` contains `node:sqlite` (symlinks followed);
  3. none of `ui/app`, `ui/lib`, `ui/e2e`, `ui/scripts`, `ui/proxy.ts`, `src/store.ts`,
     `src/crawler.ts`, `src/cli.ts` or `test` is in the output (a whole-project trace);
  4. the facade is server-only and the only door (a static check of the UI sources).
  `test/ui-read-bridge.test.ts` and `ui/e2e/read-bridge.spec.ts` plant each fault in a scratch
  copy and see it fail.
- **Commands.**

  ```
  scripts/env.sh npm --prefix ui run build        # next build, copy-standalone-assets, check-trace
  node ui/scripts/check-trace.mjs                 # the trace check on its own
  scripts/env.sh npm --prefix ui run test:e2e     # production standalone build only, never next dev
  ```
- **The e2e data.** Playwright's global setup (`ui/e2e/global-setup.ts`) wipes
  `$TMPDIR/ariadne-ui-e2e/runs` and runs `ui/e2e/fixtures/make-runs.ts` with `node --import tsx`.
  That crawls the fixture app (`test/fixtures/server.ts`) at desktop with `maxStates` 5, then
  writes a separate synthetic snapshot, target `xss-fixture`, that holds the SEC MOD-1 hostile
  strings (`ui/e2e/fixtures/hostile.ts`). The production server reads that root from
  `ARIADNE_RUNS`. Later UI stories extend `make-runs.ts`, and every view spec ends with
  `expectNoXss(page)`. `ui/app/components/CrawledLink.tsx` is the only component that turns a
  crawled URL into a link: http: and https: only, with `rel="noopener noreferrer"`.
- **Read-lib additions for the States table (2026-11-22, ui-states-table).** Three additions to the
  front door, each id-only, each with its allowlist reason in `test/read.test.ts`:
  `leafQuantiles(setId, { viewportClass, scope })` (a createReadApi() method: within-set mid-rank
  quantiles per state leaf, for the "relative" colour; C11 did not name it, so it is additive),
  `loadSetViewports(setId)` (a method: a set's target, role and viewport rows from `set.json` only,
  for the member tabs, because `listCrawlSets()` reads every member graph of every set) and
  `LEAF_REGISTRY` (a frozen copy of the leaf registry, data, for the column picker). Both methods check
  the set id with `isSetId` (now re-exported from `src/read/validate.ts`), read `set.json` and member
  `scores.json` files through `openIn()`, and turn every refusal into `NotFoundError`; both have
  `READ_INPUT_CASES` rows. The UI computes no score and no quantile; it only bins the values it is
  given (`ui/lib/scale.ts`). The palette classes in `ui/app/components/score-scale.css` reference the
  globals.css tokens and define no colour. The tree's "k of n" rules (`familiesCounted`, and
  `leavesCounted`, added beside it in `src/measure/tree.ts`) are re-exported as pure functions, so
  the table's counts come from the tree, not from the UI.
- **Member tabs link to the other member's own route (design deviation, ui-states-table).** The G1
  brief (rule (h)) lists `member` as a context-bar URL parameter. The States table lives on
  `/snapshots/<snapshot-id>/states`, where the snapshot id already names the member, so its member
  tabs link to `/snapshots/<other member's id>/states` with the same `scope`, `curves`, `cols`,
  `sort` and `group` parameters instead of adding a `member` parameter. A view stays shareable by URL,
  and there is one route per member, as State detail links already assume. Views keyed by a set
  (`/sets/<id>/compare`, flows) can still use `member=`.
- **sameRoute: one rule, two sources, a content-keyed cache (2026-11-23, ui-viewport-switcher).**
  `sameRoute(setId, snapshotId, stateId)` (C11, a createReadApi() method) checks all three ids with
  their validators before any read, reads `set.json`, each crawled member's `graph.json` (or
  `checkpoint.json` while it runs) and `scores-set.json` through `openIn()`, and imports
  `sameRouteKey`/`buildSameRoute` from `src/measure/same-route.ts`. It uses `scores-set.json`'s index
  only when the file is this set's, lists exactly the crawled members, and every recorded `graphHash`
  is the sha256 of that member's `graph.json` now; otherwise it builds the index from the member
  graphs with measureSet's member rules. The story asked for parsed graphs cached by file mtime and
  size; the cache is keyed by the sha256 of the bytes instead (the member bytes are read anyway to
  check the hashes), the rule every `src/read` cache follows, so it can never serve a stale graph.
  It holds only each state's id, route, dialogs and tabs, and at most 16 graphs. Members whose graph
  cannot be read (a symlink, corrupt, another set's) are not keys; the switcher says "could not read
  its snapshot" for them. Synthetic e2e set C is written by `make-runs.ts --set-c` from
  `viewport-switcher.spec.ts`'s beforeAll and removed in afterAll, so the other specs still see two
  sets on `/`.
- **Fallback trigger (unchanged, still pinned).** Switch to a `packages/read` npm workspace
  compiled by tsc, with `@ariadne/read` resolving to its build output, only if `next build`
  cannot resolve or compile `@ariadne/read` with this config, or `check-trace.mjs` fails. The
  fallback changes no C11 signature. If it happens, record the failure that triggered it here.

### D8, the App graph: a layout worker under the same CSP (2026-11-23, ui-graph-view)

`/graph/<snapshot-id>` draws a snapshot with Cytoscape 3.35.0, laid out by elkjs 0.12.1 in a Web
Worker. Both are pinned exactly in `ui/package.json` only (the root package has neither), bundled
into the standalone build's `/_next/static` chunks, and loaded from no CDN. Licences: Cytoscape is
MIT; elkjs is EPL-2.0 OR GPL-3.0-or-later, used unmodified from npm (`THIRD_PARTY_NOTICES.md` at the
repo root has both).

- **The one CSP change: `worker-src 'self'`.** The story allowed `worker-src 'self' blob:`. The
  production build showed it needs less: Next 16.4 (Turbopack) compiles
  `new Worker(new URL("./elk-layout.worker.ts", import.meta.url))` into
  `new Worker(<same-origin>/_next/static/chunks/turbopack-worker-*.js#params=…)`, and that bootstrap
  `importScripts()` same-origin chunks only (it refuses a foreign origin). No `blob:` or `data:`
  worker is ever created, so `blob:` was left out. Workers would fall back to `script-src 'self'`
  anyway; the explicit directive keeps them same-origin if `script-src` ever gains a source. The
  worker's own response carries the full policy too (the proxy matches every path). Neither library
  needs `'unsafe-eval'` or `'unsafe-inline'`: `elk-worker.min.js` (GWT output) contains no `eval` or
  `Function` call, and Cytoscape's only dynamic-code site is lodash's global lookup
  (`Function('return this')`), which is never reached in a browser because `self` exists first.
  script-src and style-src are unchanged. `ui/e2e/graph.spec.ts` asserts the exact directive set and
  a load-select-toggle-fit run with no `securitypolicyviolation`, CSP console message or page error.
- **The worker's source is also published (harmless).** Besides the worker chunk, Turbopack treats
  the `new URL("./elk-layout.worker.ts", import.meta.url)` literal as an asset and copies the raw
  source to `/_next/static/media/elk-layout.worker.<hash>.ts`, referenced only by an unused module.
  The file is the one-line `import "elkjs/lib/elk-worker.min.js"` plus comments: no data, no secret,
  nothing the worker chunk does not already serve. Making the worker a module worker
  (`type: "module"`) did not stop it, and removing it would mean a postbuild step that edits Next's
  output, so it stays.
- **Cytoscape's stylesheet.** Cytoscape's renderer inserts one `<style>` element
  (`.__________cytoscape_container { position: relative; }`) unless an element with the id
  `__________cytoscape_stylesheet` already exists. That element has no nonce, so the CSP would block
  it (and report a violation). `AppGraph` renders an empty, hidden `<span>` with that id, and the
  rule lives in `ui/app/components/graph.css`. Every other DOM write Cytoscape makes goes through the
  CSSOM (`element.style.x = …`), which `style-src` does not govern. Its styles are JSON handed to the
  library, and node labels are drawn on the canvas with `fillText`, so crawled text never becomes
  markup; the list and details panel are React text and crawled URLs go through `CrawledLink`.
- **One traversable rule.** The page imports `isTraversable`, `buildTraversableGraph` and
  `simpleView` from `src/measure/graph.ts` and `deadEnd` from `src/measure/leaves/connectivity.ts`
  (both pure, type-only imports otherwise) through `ui/lib/graph-view.ts`, so the graph draws
  exactly the edges the Levels and Connectivity leaves count and marks the same dead ends (with the
  same t-034 guard). Coverage is `scores.json`'s per-state class when the scores were measured on
  this graph (not stale with "graph changed"), else `stateCoverage()` on the graph's facts; the brief
  asked for plain borders without scores, but the class comes from the same rule either way, so the
  borders always show it.
- **Limits.** Past 1,000 states or 4,000 traversable edges the canvas is not drawn, and a layout still
  running after 60 s is stopped (its worker terminated); the state list and details panel work in
  every case. ELK lays out the simple graph (parallel edges merged, self-loops dropped); Cytoscape
  draws every edge. Timings on a flayr member are in `docs/runs/2026-11-23-flayr-graph-view.md`.

### D8, the App graph: colour by and filters without a re-layout (2026-11-23, ui-graph-color-filter)

- **Data stays on the server.** The page reads `loadScores(id, { curves })` and, for a leaf colour,
  `leafQuantiles(set, { viewportClass, scope })`, and `ui/lib/graph-color.ts` turns them into one mark per
  node for the chosen colour only (raw value text, quantile, or score, or the rule (c) words), using
  `leafCell`/`leavesOf` (ui/lib/leaf-cells.ts) and `leavesCounted`/`familiesCounted`. The browser bins
  what it got (`ui/lib/scale.ts`); it computes no quantile or score. The quantile band filter compares
  that quantile with 0.75 (top 25 %) or 0.9 (top 10 %) (`ui/lib/graph-filter.ts`).
- **Parameters.** `color` must be an option of the menu (a registry state leaf, or `family:<id>` /
  `complexity` only while the curves resolve to a version, else it falls back to none); `scope` and
  `curves` are the States table's (`curvesParam`, `viewQuery`); `cov`, `band` are fixed lists; `prefix`
  must be one of the graph's own route prefixes. Anything else is the default and is never echoed.
- **No re-layout.** Colour, scope and curves change the data, so they are a `router.replace()`: the
  server renders new marks while `AppGraph` stays mounted, and its layout effect is keyed by the graph's
  structure (state ids, routes, edges), not by the props object, so the canvas and its positions are
  kept. Filters are applied on the client at once and written to the URL with `history.replaceState`.
  Both are class changes in one `cy.batch()`: fills are classes whose colours are the globals.css
  palette tokens read through `getComputedStyle` into Cytoscape's stylesheet (never a DOM style, no
  CSP change), and a filter is a `display: none` class (Cytoscape then hides the edges of a hidden
  node). Cytoscape applies class styles lazily, so the canvas probe reads each element's `display`
  first. Cost at the canvas limit (headless Cytoscape 3.35.0, 1,000 states in 50 routes, 4,000 edges,
  median of 7 on dragon under load): a recolour (class + label per node) about 22 ms for the batch and
  about 50 ms with every style applied; a filter about 10 ms and 40 ms; plus one canvas frame. The
  e2e prints `data-recolor-ms` / `data-filter-ms` on the 15-state fixture.
- **Colour by is a native `<select>`, not ColumnPicker (a deviation from brief rule (b)).** The brief
  names ColumnPicker in single-select mode for the graph's "Colour by". The graph uses a native
  `<select>` instead, with one `<optgroup>` per family (registry order), then Scores (each family and
  complexity, disabled with "(not yet calibrated)" until a curves version resolves). Reason: a single
  choice needs none of ColumnPicker's machinery (presets, the 7-group limit, draft state, the `cols`
  serialisation), and a native select is keyboard and screen-reader accessible as it is, with no
  disclosure panel to manage; the grouping by family and the rule (c) wording are kept. The options
  and their allowlist come from `colorGroups()` / `colorParam()` in `ui/lib/graph-color.ts`.
- **A filter changed mid-navigation is kept.** A colour, scope or curves change is a transition; a
  filter changed while it is pending applies at once, but its URL write waits: Next treats a
  `history.replaceState()` as a navigation and would drop the pending one (the e2e showed the new
  colour lost). When the transition settles, `AppGraph` writes the URL from the current colour and
  filter state (the navigation itself lands on the URL it started with). `ui/e2e/graph.spec.ts`
  covers it, with the server render held back so the filter change lands mid-flight.
- **Missing values** keep the neutral fill with a dotted Cytoscape outline (listed as "no value" by
  ScoreScale). The selected (solid brass) and outside-the-neighbourhood (dashed) outlines take
  precedence on the canvas; the value words stay in the list and the details panel.

## D9. Viewports, presets and crawl sets (2026-11-22, viewport-presets-crawl-sets)

**Presets.** `DEFAULT_VIEWPORTS` (`src/config.ts`) is desktop 1440x900, tablet 768x1024 (isMobile,
hasTouch) and mobile 390x844 (isMobile, hasTouch); `phone` is an alias for `mobile`. The old desktop
1280x800 is gone from the defaults: a target that wants it sets `viewports.desktop` in its config.

**Specs (C10).** A viewport spec is a preset, `phone`, a name from the config's `viewports`, `WxH`,
`WxH,touch` or `auto`. `resolveViewport` looks a name up in the config first, then in the presets,
so a target config can change a preset's size and keep its class (curves are keyed by class). The
class is the preset name (`phone` → `mobile`); a config-only name and every `WxH` are `custom`.
`WxH` is a pair of integers 1–10000 without a leading zero; `WxH,touch` adds isMobile and hasTouch
and is named `WxH-touch`, because the viewport name becomes part of the snapshot id and must be a
slug. `--viewports` is split on commas and a bare `touch` folds into the `WxH` before it; a leading
`touch`, a `touch` after a name, an unknown name, a size out of range and a name listed twice are
ConfigErrors, raised before the lock, a browser or any write. `auto` expands into one member per
breakpoint band (see **`auto`** below); `resolveViewports` without a resolver still refuses it, and
the crawl-set runner supplies one.

**User agent.** The context's user-agent base follows the class: tablet → Playwright's
`iPad (gen 7)`, mobile and touch custom sizes → `iPhone 13`, desktop and other custom sizes →
`Desktop Chrome` (`uaDeviceFor` in `src/crawler.ts`). Size, isMobile and hasTouch come from the
viewport, never from the device. The class comes from the spec, not from the layout the site serves:
a site that serves its phone layout to an iPad agent still records a `tablet` snapshot. Touch
contexts add no tap actions; the crawl loop and every safety rule are the same at each viewport.

**Crawl sets.** Every `ariadne crawl` is a crawl set, run by `runCrawlSet` (`src/crawl/crawl-set.ts`);
a single `--viewport x` is a set of one. Members run in the given order, each as a full, separate
crawl: its own browser, safety layers, CONNECT tunnel and WebSocket sink, all closed before the next
member starts. Each member snapshot keeps today's id and run directory
(`${target}-${role}-${viewport}-${stamp}` under the runs root) and carries `crawlSet` and
`viewport.class`. The set id is `${target}-${role}-set-${stamp}`, and the manifest is
`<runs root>/sets/<setId>/set.json` (format in docs/graph-schema.md), rewritten atomically after
every member transition. `--session-limit` bounds each member's session. A member that ends
interrupted (signal, session limit, robots.txt refusing the start URL) stops the set and later
members stay pending. A set is `complete` when every member is complete or budget-exhausted, and
`unfinished` otherwise once the runner exits. `--resume-set <setId>` resumes the interrupted member
from its checkpoint and then runs the pending ones; `--member <viewport>` runs only that member (the
queue's one-member chunks, C9). `--resume <runDir>` still works: a member of a set resumes as
`--resume-set` of its set and `--member` of its viewport, and a snapshot from before crawl sets resumes
as a new set of one that it joins, at the viewport stored in its own checkpoint (an old `phone` or
1280x800 desktop stays what it was). With `--resume`, `--viewports` is refused, and a `--viewport` or
`--member` that is not the checkpoint's viewport is a ConfigError naming both, before the lock; a
stored class outside the four falls back to the name rule, with a warning. The crawler refuses to resume a checkpoint at another size
(width, height, mobile, touch): one snapshot is crawled at one size. An interrupted member whose
checkpoint is gone restarts as a new snapshot; the runner logs a warning and records it in the
member's `note` in set.json. Mode is always `bounded` and `totals` must be null until 2a (`mode`,
`flowsFirst` or non-null `totals` are ConfigErrors; the budget comes from the config and the CLI
flags). `breakpoints` is null unless the set was created with `auto`.

The contract types (`CrawlSetManifest`, `CrawlSetOptions`, `BreakpointReport`, `SET_ID_RE`) live in
`src/crawl/crawl-set-types.ts` (type-only imports) and the set.json reader in `src/read/sets.ts`
(descriptor-checked, validates sizes, statuses and ids, and turns a corrupt file into a ConfigError
naming it), so src/read and the UI import them without Playwright or node:sqlite.

**`auto` (2026-11-22, breakpoints-auto).** `src/crawl/breakpoints.ts` finds the app's CSS
breakpoints on one page and the runner turns them into members.

- *Sheet pass.* After the page loads and settles (network idle, at most `settleTimeoutMs`), an
  in-page script walks `document.styleSheets`: each sheet's own media list, `@import` rules (and
  their sheets), `CSSMediaRule.media` and every nested rule list. A sheet whose `cssRules` throws
  (cross-origin without CORS) counts in `unreadableSheets`. `min-width: W` and `width >= W` give
  ceil(W); `max-width: W`, `width <= W` and `width > W` give floor(W)+1 (the first width of the next
  band); `width < W` gives ceil(W); em and rem count 16 px; device widths, heights and other features
  give nothing. Widths are de-duplicated, sorted and kept within 200–2560.
- *Probe fallback*, only when `unreadableSheets > 0`. The viewport steps through 320, 360, 390, 414,
  480, 600, 640, 720, 768, 820, 900, 960, 1024, 1180, 1280, 1366, 1440, 1600, 1920 (height 900) and
  takes a layout fingerprint after two animation frames at each. Where two neighbours differ, both are
  taken again (a flicker is not a breakpoint), then the bracket is bisected to 1 px (at most 10 more
  resizes); the first width whose fingerprint differs from the lower one is the breakpoint. Detection
  never fetches CSS text itself. **Deviation from the story's fingerprint:** it pinned each box's
  left/width as a fraction of the viewport rounded to 0.05, but a fixed-width box's fraction drifts
  with every width (the fixture's 220 px side nav flips from 0.25 to 0.20 at 978 px), which invents
  breakpoints where no media query exists. The fingerprint is instead, for every rendered nav, header,
  main, aside, button, a, input, select and `[role]` element (display not none, visibility not hidden,
  with a box), its tag, display, position, float and flex-direction and its parent's display and
  flex-direction: the discrete properties media queries switch. Limit: a query that only changes
  sizes (a grid's column count, a width) is not seen by the probe; track counts were left out because
  `repeat(auto-fill, …)` grids change them at every width.
- *Source.* `stylesheets` when no sheet was unreadable; `matchMedia` (the C10 value for probe-found
  widths) when some were and the readable sheets named no width; `mixed` otherwise.
- *Bands.* Widths w1..wn give [0, w1−1], [w1, w2−1], …, [wn, null]. A closed band picks the largest of
  390, 768 and 1440 inside it, else floor((min+max)/2); the open band picks max(min, 1440). More than 6
  bands keep the 6 widest (the open band counts as widest, a tie keeps the lower band), in order.
- *Members.* One per band, named `auto-<pick>`, source `auto`; class by pick width: below 600 mobile
  (isMobile, hasTouch, height 844), 600–1023 tablet (isMobile, hasTouch, height 1024), 1024 and up
  desktop (height 900).
- *In a set.* A new set whose specs include `auto` (and no fixed resolver, `CrawlSetExtras.auto`)
  checks its other specs before the lock, then runs detection exactly once on `startUrl` after the
  lock is taken (or under the caller's `lockHeld`) and before the manifest is written or any member
  starts, and records the report in `set.json.breakpoints`. A `--member` is checked against the
  detected bands. A resumed set keeps its stored viewports and report: detection never runs again.
  `auto` listed twice, or next to a configured viewport named `auto-<width>` (it could collide with a
  detected member), is a ConfigError before the lock. SIGINT or SIGTERM during detection aborts it
  (its browser closes at once), and a signal during or right after it stops the runner with
  `CrawlSetStoppedError` before the set exists: no set.json with every member pending is written, and
  since no member ran there is nothing to resume. A stop between members still leaves a resumable set.
- *Deadline and caps.* Detection has one deadline (`detectTimeoutMs`: two robots.txt fetches at their
  10 s timeout and two polite pauses at the 60 s Crawl-delay cap, plus `navigationTimeoutMs`,
  `settleTimeoutMs` and 60 s for the page phase). The host-load wait (D4) comes first and is not
  counted. Past the deadline the probe browser is closed and `BreakpointsTimeoutError` (reported as
  `not-found`) is thrown, so a page that blocks its own main thread cannot hold the set's lock.
  The in-page scripts cap what they return using only what a page cannot redefine (`typeof`, a
  primitive string's `length`, reading an index, comparisons). They build no array or object (an
  index or property write would run a setter the page installed on `Array.prototype` or
  `Object.prototype`) and each returns one string, built by primitive concatenation: the sheet pass
  `<unreadable>,<readable>` and its media texts after U+001F separators (split in Node), the
  fingerprint its pieces after `|`. Caps: at most 2000 media texts of at most 1000 characters, 50 000
  style rules visited, 5000 fingerprint elements and 400 000 fingerprint characters. The results are
  checked against the same caps again on the Node side (`sheetResultOf`, `fingerprintOf`).
- *Standalone.* `ariadne breakpoints <url> [--config <file>] [--json]` takes no crawl lock (one page
  load, not a crawl). Exit 2 with `invalid-config` for a usage error, a bad config or a URL that is
  not http(s) ([SEC MIN-1], checked before the config is read, robots.txt is fetched or Chromium
  starts); exit 1 with `invalid-config` when robots.txt (or safety, at a redirect hop) refuses the
  URL, `not-found` when it does not load (no answer, or HTTP 400 and up), `internal` otherwise.
- *Safety: the probe browser* (`src/crawl/probe-browser.ts`). Detection loads real third-party pages
  in Epic 2, so it runs with the crawl's D3/D11 layers, built from the same pieces
  (`src/crawl/unrouted.ts`, `src/crawl/robots.ts`): WebSocket black hole, authenticated https CONNECT
  tunnel, browser-wide CDP Fetch session at the request stage, guard init script, `routeWebSocket`,
  the `context.route` interceptor, document redirect hops checked at the response stage (safety and
  robots) with the unrouted headers stripped, service workers blocked, prerendering off, dialogs
  dismissed, `userAgentSuffix` on a Desktop Chrome agent, `storageState` of the role. It is stricter
  than a crawl: every non-GET/HEAD/OPTIONS request is aborted whatever `mutatingAllowPatterns` says
  (no request is ever sent on the page's behalf), every popup and sub-frame navigation is aborted,
  and robots.txt is fetched on first use for the origin of every main-frame navigation and redirect
  hop, after the polite pause (raised by Crawl-delay; one above 60 s refuses). A robots.txt that gets
  no answer at all fails closed and is reported as unreachable. A reasoned opt-out
  (`respectRobots: false`) applies only to the config's start origin and `safety.allowedOrigins`, the
  targets it was written for; `ariadne breakpoints <url> --config <opted-out cfg>` still honours
  robots.txt on any other origin. Since 2026-12-01 (D13) a main-frame navigation, redirect hop
  included, is also refused before any request unless its origin is the probe's first URL's, the
  config's start origin or one of `safety.allowedOrigins`, and its pathname is on no `excludeRoutes`
  pattern (`test/probe-browser.test.ts`). Detection passes `startUrlAsRoot`, so the URL it was
  asked to detect and that URL's redirect hops are judged as `Crawler.root()` judges a start URL
  (request block and robots.txt only); only navigations the page starts itself are confined. That
  covers `ariadne breakpoints <url>` and the `auto` viewport of `ariadne crawl --viewports auto`,
  which detects on `cfg.startUrl` under the set's lock. The probe never clicks, types or
  follows a link. Its wiring mirrors `Crawler.launchLayers` and friends (named in the file's header)
  because `src/crawler.ts` could not be edited while the crawler chain was busy;
  `test/breakpoints.test.ts` runs it against every hostile `/v2/probe/*` fixture page (a table that
  fails when a new probe page has no row), and a follow-up extracts one shared launch module.

Known limit: each member is a new snapshot with its own `robots.json`, so it fetches robots.txt
again, after the configured `actionDelayMs` rather than the Crawl-delay the previous member learned.
Carrying the delay across members needs a new crawler option; it is left for the run queue, where
members of one set run cycles apart anyway.

**How the UI pairs states across viewports (2026-11-23, ui-viewport-compare).** The UI never pairs
states by id, title or URL: two states of different members are shown side by side (the viewport
switcher, `/sets/<setId>/compare`) only when they share the same-route key, route plus sorted dialogs
plus sorted selected tabs (`sameRouteKey`, answered by the read library's `sameRoute`), and the UI
calls them "same route", never "same state". A member with several states under one key shows a
chooser and the compare view records the choice as `pick.<snapshotId>=<stateId>` in its URL. Raw
values are never combined across viewports: relative colour comes from `leafQuantiles` for each
column's own viewport class, and there are no deltas.

**Brief conflict: where the compare view's switcher states sit (2026-11-23, ui-viewport-compare).** The
G1 brief's view 3b disagrees with itself: its components line puts the ViewportSwitcher's states "inside
the column headers", while its layout line ("the first body row holds, per member, the screenshot
thumbnail ... or the switcher state for that member") and wireframe frame v3b put them in the first body
row, under a header that holds only the viewport name and size. The compare view follows the layout line
and the wireframe: column headers carry the viewport name and size, "from here", and the stale, not
measured and coverage badges; the first row (row header "Screen") holds the thumbnail or the switcher
state (no match, not crawled, could not read, or the chooser above the picked thumbnail).

## D10. The priority frontier, part 1: the formula, the tie-break, bounded == BFS (2026-11-22, priority-frontier)

**Amends D1**, under which the crawler explored states breadth-first in FIFO order. The crawler no longer keeps a FIFO `queue: string[]`. It keeps a
frontier (`src/crawl/frontier.ts`, contract C8) and always explores the entry that sorts first by
**(priority descending, seq ascending)**. `seq` is a per-snapshot counter assigned when a state is
queued and persisted in the checkpoint (`frontier.nextSeq`). Entries live in a sorted array with
binary-search insertion. No heap, no Map iteration order and no clock enters the order (R2), and the
array serialises in order.

```
priority = user + goal + novelty - depthPenalty
  user         = sum of the weights of every priority route rule whose pattern matches the state's route
  goal         = frontier.goal x goalScorer(state)              (the scorer returns 0 until crawl-mode-flows)
  novelty      = frontier.novelty if the route template was not yet in seenRouteTemplates, else 0
  depthPenalty = frontier.depthPenalty x depth
```

- **Weights** are config: `frontier: { goal: 1, novelty: 0.5, depthPenalty: 0.1 }` by default (plus
  `plateau: 25`, the walkthrough plateau of part 4, which is not a weight). Each
  must be finite and at most 1e6 in absolute value (`MAX_PRIORITY_WEIGHT`), as must every rule
  weight, so a priority sum stays far from overflow. A push whose priority is not finite (a goal
  scorer returning NaN or an infinity) throws instead of corrupting the order. `effectiveWeights(mode, w)` gives the weights a mode really uses. `bounded` keeps
  `goal` and forces `novelty` and `depthPenalty` to 0; `full` uses all three as configured (part 3);
  `flows` keeps `goal` and `depthPenalty` and forces `novelty` to 0 (part 4).
  Novelty is still tracked (`seenRouteTemplates`), so a later mode starts from a correct set.
- **User rules** (`cfg.priorityRules`, the C4 PrioritiesFile rule shape) come from
  `<configDir>/<target>.priorities.json` (or `--priorities <file>`), then from each repeatable
  `--priority <pattern=weight>` flag, in that order. Patterns are matched by `matchText(pattern,
  route, 'route')`. Globs use a linear scan. `{ re }` is allowed only in tracked files and runs on
  the linear engine. A flag never takes `{ re }`, and no RegExp is ever built from user input. A
  weight may be negative (within +-1e6). `{ feature }` rules match the state's live feature id
  (part 4).
- **Bounded == BFS.** With no priorities and no flows every part is 0, so the order is pure `seq`:
  the old FIFO exactly. `test/fixtures/golden/bfs-order.json` was captured from the unchanged FIFO
  crawler before the edit, and `test/crawler.test.ts` checks discovery and explore order against it.
- **An interrupted head stays the head.** When a state's exploration is cut short (time or session
  limit), the states it queued may outrank it. `keepAtHead` raises its priority to the frontier's
  highest (its parts stay as scored), so a resume re-explores it first, as an uninterrupted run
  would have finished it first. A finished state is removed by id, not by position.
- **configHash.** `priorityRules` and `frontier` count by content. As with a null `measureConfig`,
  empty `priorityRules` and `frontier` weights equal to the defaults are left out, so a default
  crawl keeps the hash it had before the frontier existed. Any rule or weight change counts.
- **Resume.** Stored entries keep the parts they were scored with. The rules in force at resume
  score only what is queued after it. The two hashes split. `Snapshot.configHash` keeps its
  first-run value, as statematcher-flow-config settled, while `CheckpointV2.configHash` is always
  `configHash(cfg)` of the session that wrote it. A resume compares its config with the
  checkpoint's hash, so a change logs `warning: config changed since checkpoint (configHash <old>
  -> <new>)` once, in the first session under it, and later chunks under the same config are quiet.
  The crawl continues either way. The measure-config warning follows the same once-per-change rule
  through `CheckpointV2.measureConfigHash` (part 3). A checkpoint written before that field falls
  back to: logged only when configHash changed since the checkpoint and the measure config differs
  from the snapshot's first-run one.
- **Checkpoint v2.** `checkpoint.json` is `CheckpointV2`, with `checkpointVersion` as the first key
  (readers sniff the first 64 bytes). A v1 checkpoint (`{ graph, queue, sigParts }`) has no frontier,
  seq or seen set to continue the same order from. `--resume` refuses it with `checkpoint v1 is not
  resumable; re-crawl` before the lock, a set or any write. See docs/graph-schema.md, "Checkpoint
  v2".

Modes are D10 part 3 (crawl-mode-full) and part 4 (crawl-mode-flows), below.

### D10, part 2: depth under best-first order (2026-11-22, depth-semantics-best-first)

Under the FIFO crawler (D1) `State.depth` was the BFS depth at first discovery. Best-first order can
find a state by a long path before a short one, so:

- **`State.depth` is the min hops from the start found so far over traversable edges.** An edge is
  traversable when `to != null` and its note is null (performed), `'inferred-from-href'` or
  `'new-tab'` (planner decision A, the rule the levels graph uses). `activated` is not required, so
  a link to an already-known entry URL counts. Blocked edges (risky, robots, excluded: `to` null)
  and `budget:*` / `left-app` edges never count.
- **Relaxation.** Whenever the crawler records a traversable edge `from -> to` (`addEdge`: the
  performed edge and the inferred-from-href edge), it adds it to a traversable adjacency (rebuilt
  from the edges on `--resume`) and calls `relaxDepths` (`src/crawl/depth.ts`, pure). If
  `from.depth + 1 < to.depth`, `to` is lowered and the decrease propagates breadth-first through
  the known traversable edges, in insertion order (R2). Each lowering logs `depth lowered: <id>
  d<new> <route>`.
- **Re-keying.** Every lowered state that is still queued is re-keyed (`Frontier.rekey`): its
  `depth`, `parts.depthPenalty` and priority are recomputed and its `seq` stays.
- **No re-explore.** An explored state whose depth falls is not queued again. Its `depthCapped`
  stays as written: a state the hard prune stopped was never expanded, so it stays partial even if
  its depth is now below `maxDepth`. `relaxDepths` never writes `depthCapped`, `explored`, `parent`
  or `via`.
- **`parent` and `via` keep the first discovery path.** It is the path known to replay, and reach()
  depends on it. Depth is a measurement; the replay path is navigation.
- **Bounded mode.** `maxDepth` stays a hard prune on the depth as it stands when the state is
  explored. A bounded crawl with no priorities is BFS, which never finds a shorter path later, so no
  depth is lowered and the order and output are unchanged (the golden still passes). With
  priorities a bounded crawl can lower depths (the `/depth` fixture test).
- **`budget.replayChainLimit`** (default 10) replaces reach()'s `maxDepth + 2` guard: a state whose
  replay chain (parent, its parent, ...) needs more replays than the limit is unreachable. A replay
  chain can be longer than `depth` once depths fall, and a soft `maxDepth` (full mode) bounds
  nothing, so outside bounded mode the limit is independent of `maxDepth`. **Bounded mode floors it
  at the old guard**: the effective limit is `max(replayChainLimit, maxDepth + 2)`
  (`effectiveReplayChainLimit`, `src/crawl/depth.ts`). A flat 10 would silently make a bounded crawl
  with `maxDepth >= 9` mark deep states unreachable that it used to reach; with the floor, bounded
  output is unchanged for every `maxDepth`. A lower `replayChainLimit` cannot cut a bounded crawl
  below its old reach either. At its default the field is left out of `configHash`, so existing
  crawl sets keep their hashes; any other value counts.

### D10, part 3: modes, budgets and the one chunk counter (2026-11-23, crawl-mode-full)

`ariadne crawl --mode bounded|full` (default `bounded`). The mode is chosen per crawl set and
recorded in `Snapshot.mode`, `CheckpointV2.mode` and `set.json`'s `mode`.

| Mode | Budget | `maxDepth` | Ends when |
|---|---|---|---|
| `bounded` (default; the crawl before this story) | `maxStates` and `timeLimitSec` are hard overall caps, counted across resumes. `--session-limit` is optional and only splits the run. | Hard prune: a state at `depth >= maxDepth` is not expanded and gets `depthCapped: true`. | The frontier is empty (`complete`, or `budget-exhausted` "caps hit" when `budgetSkips` or `actionsCapped` kept something out) or a budget is spent (`budget-exhausted`). |
| `full` | `maxStates`, `maxDepth` and `timeLimitSec` (DEFAULTS 200 / 6 / 1800) are ignored. Per chunk: `chunk.timeSec` = `--session-limit` (required, wall time, `sessionOver()`) and optional `chunk.maxNewStates` = `--chunk-states`. Overall, optional: `--total-states` and `--total-time` (crawl time, `elapsedSec`, counted across sessions), and always `budget.hardMaxStates` (default and maximum 5000 per member, SEC MOD-7 and the size limit below). | Soft: only `frontier.depthPenalty x depth` in the priority (`effectiveWeights('full')` returns the configured weights, novelty included). Never prunes, never sets `depthCapped`. | The frontier is empty (`complete`) or an overall cap is reached (`budget-exhausted`, stopReason `total states N`, `total time Ns` or `hard state ceiling`), or the size ceiling (`size-ceiling: ...`, every mode). A chunk that ends with work left is `interrupted` (resumable). |
| `flows` | As `bounded`: `maxStates` and `timeLimitSec` are hard overall caps, counted across resumes; `--session-limit` is optional and only splits the run; no chunks are counted. New states stop at `min(maxStates, budget.hardMaxStates)`, so flows mode has the SEC MOD-7 ceiling too. | Soft: `frontier.depthPenalty x depth` only (`effectiveWeights('flows')` keeps goal and depthPenalty, zeroes novelty). Never prunes, never sets `depthCapped`. | Every declared flow is reached (`complete`, stopReason `every declared flow reached`), or the frontier is empty or a budget is spent (as `bounded`). Part 4. |
| `full --flows-first` | As `full` (it is a full-mode crawl): a `flows` phase, then `full`. | Soft, as `full`. | As `full`. Part 4. |

- **What every mode keeps.** `perRouteCap`, `maxActionsPerState`, `maxSelectOptions`,
  `excludeRoutes`, robots.txt (D11) and every D3/D4 rule: risky controls are never pressed,
  mutating requests stay aborted, the unrouted-request block, the tunnel, `guard.js`,
  `actionDelayMs`, `maxLoadAvg` and the lock. Full mode removes caps, never safety.
- **Full mode is never unbounded (SEC MOD-7).** `budget.hardMaxStates` is a positive integer up
  to 5,000 (null, 0, `"unlimited"` and anything larger fail validation, `invalid-config`) with no
  CLI flag. A library caller whose config skipped `validate()` and has no `hardMaxStates` gets the
  default ceiling; an invalid one is refused when the `Crawler` is built. A `--total-states` above it is
  held to it. On third-party sites it is a safety control against crawler traps: Epic 2 may lower
  it per target but may not remove it. At its default it is left out of `configHash`.
- **The size limit (performance audit, Epic 1, 2026-11-30).** graph.json and checkpoint.json are
  each one JSON string, and V8 caps a string at 2^29-24 characters (and `readFileSync(path, 'utf8')`
  a file at as many UTF-8 bytes, so readers decode from a Buffer). At flayr desktop density
  graph.json (pretty) throws between 8,200 and 8,500 states and checkpoint.json between 13,600 and
  13,750, both below the old 20,000 default, so a full or queued crawl past them threw at every
  session end and then wedged. Decided: `hardMaxStates` defaults to 5,000 and may not exceed it
  (`MAX_HARD_MAX_STATES`; graph.json 59% and the checkpoint 37% of the limit there), and every mode
  stops `budget-exhausted` at a size ceiling (`size-ceiling: ...`) once the last checkpoint reaches
  80% of the limit in characters or UTF-8 bytes, so the final checkpoint and graph.json (compact when
  the pretty form would not fit) are still written. A write that would pass the limit is never
  written or thrown. A resume of a member that stopped at 80% stops at once; one whose last write was
  refused redoes that one step and stops again, `budget-exhausted` each time, never a loop. The default moved, so a default config keeps its
  `configHash`; a config that set `hardMaxStates: 5000` explicitly now hashes as the default (it
  logs the "config changed since checkpoint" warning once), and one above 5,000 is refused.
  Streaming the writes, which would lift the cap, is triage t-046. Details: docs/graph-schema.md,
  "Size limit".
- **Checks before the lock** (exit 2, `CrawlModeError`, code `invalid-config`): `--mode full`
  without `--session-limit` (`--mode full requires --session-limit`); `--chunk-states`,
  `--total-states` or `--total-time` without `--mode full`; `--max-states`, `--max-depth` or
  `--time-limit` with it (they do not apply); a value that is not positive; and a checkpoint or
  crawl set written in the other mode (`checkpoint mode bounded does not match --mode full`).
  `runCrawlSet` and the `Crawler` apply the same rules (`checkModeOptions`).
- **An overall cap holds across resumes.** A resumed full-mode member whose cap was already
  reached stops at once, before a browser starts or any request is sent, with the same status and
  stopReason, and counts no chunk. A crawl set treats a `budget-exhausted` member as finished:
  `crawl --resume <its runDir>` prints `member <viewport> is already budget-exhausted (<stopReason>):
  nothing to resume` and runs nothing.
- **`--chunk-states N`** caps `chunk.usage.newStates`, which in a new snapshot's first session
  includes the start state. The check runs before every action, so a session adds exactly N.
- **A cut-short state stays the head.** A chunk that ends mid-state (the session limit, the chunk
  cap or an overall cap at the check before an action, or a pause cut short by any of them) keeps
  that state at the head (`keepAtHead`), so a resumed run explores in the uninterrupted order. The
  resume-equivalence test runs the fixture in three forced sessions and compares the graph, minus
  timestamps, with one uninterrupted full crawl (R2).

**Chunks and the one chunk counter.** A chunk is one full-mode member's session: one `crawl`
invocation, or one queue cycle (crawl-run-queue). `CheckpointV2.chunk` counts them in full mode; a
bounded checkpoint keeps `index` and `completed` at 0 (a bounded crawl is not chunked work, and the
crawl-sets view shows 0 chunks for it):

- `chunk.index` rises by one when each session starts (1 for a new snapshot).
- `chunk.completed` rises by one, once, when a session **finishes**: it ended by the session limit,
  the chunk state cap, an empty frontier or an overall cap. A stop request
  (SIGINT, SIGTERM, `requestStop`, a queue cancel), a robots stop and a thrown error do not count.
  Nor does a session that did no work, one that explored no state and found none: a resume that
  finds an overall cap already reached, or a host overloaded until the session limit. It is
  incremented in one place, `finish()`, behind a per-session guard, so a session that ends by its
  limit as the frontier empties counts once.
- `chunk.completed` is the ONE chunk counter (C9). The queue, the read library
  (`SnapshotSummary.chunksCompleted`) and the progress view read it and keep no count of their own.
  Decision 8's "5 completed chunks" is `chunk.completed >= 5` on every member (or an empty frontier).
- `chunk.usage` (`timeSec`, `newStates`) is this session's; `totals` (`states`, `timeSec`) the
  snapshot's so far, across sessions.

**Checkpoint measure hash.** `CheckpointV2.measureConfigHash` (additive to C8) records the measure
config of the session that wrote the checkpoint, as `configHash` does for the crawl config. A resume
warns `the measure config changed since snapshot <id> was checkpointed` once, in the first session
under a new measure config, however many chunks follow and whatever else changes in them. A
checkpoint written before the field falls back to the D10 part 1 rule.

**Sizing a chunk.** flayr signed-out costs about 15 s of crawl time per state (docs/runs, 2026-11-22:
1800 s for 115-122 states per viewport), so `--session-limit 1800` is roughly 120 states per chunk.
`stats.checkpointSec` is cumulative per snapshot; if its per-chunk share passes 10% of the chunk on
flayr (R3), the frontier-only checkpoint step is inserted (flayr-signed-out-full-chunks decides).

### D10, part 4: flows mode, --flows-first and walkthroughs (2026-11-23, crawl-mode-flows)

`ariadne crawl --mode flows` walks towards each `FlowDecl` of the measure config (C4) and records a
walkthrough per flow (C7) in `walkthroughs.json` and `CheckpointV2.walkthroughs`.
`--mode full --flows-first` runs a flows phase first, then full mode (`CheckpointV2.phase` `'flows'`
-> `'full'`). The search only reorders the frontier: it never chooses an action, presses anything
or fills a form, and every rule of part 3's "What every mode keeps" applies unchanged.
`src/crawl/walkthrough.ts` holds the heuristic; the crawler plugs it in as the frontier's goal scorer.

- **Goal terms.** `termsOf(flow)` = the tokens of every string TextPattern in `to` and each `via`
  stop (route, title, heading, dialog, control name): `*` stripped, `normalizeName`, split on
  non-alphanumerics, tokens under 3 characters dropped, deduplicated. `{ re }` patterns give none.
  A state's tokens are the same tokenisation of its route, title, headings and the name of the
  control that discovered it (`State.via` on its parent).
- **Goal score.** `goalScore(state)` = max over unreached flows of `|terms ∩ stateTokens| / |terms|`
  (0 without terms), `+ 0.5` when `to.route` is a string pattern and `routePrefixOf(state.route)`
  equals `routePrefixOf` of its literal part (the text before the first `*`). `parts.goal =
  frontier.goal x goalScore`, scored at push and re-scored (`Frontier.rescore`) when a flow is
  reached, falls back, or the phase turns `full` (goal 0 from then on). Re-scoring changes only the
  user and goal parts; `seq`, depth and novelty stay. All of it is a pure function of the state, the
  flows and their status (R2).
- **Flows mode with no flows orders like bounded.** `effectiveWeights('flows')` keeps goal and
  depthPenalty (the soft `maxDepth`) and forces novelty to 0. With every goal part 0 the order is
  then (depth, seq), and the FIFO queue is already sorted by depth, so the explore order is
  bounded's (BFS) whenever bounded's hard prune does not bite. The flows phase of `--flows-first` is a
  full-mode crawl and keeps full's weights.
- **Reached.** A flow is reached by the first new state that matches `to` (`matches()`) and whose
  discovery chain (start ... state, via `State.parent`) passes the flow's stops in order (a state
  may pass several, the start and the state itself included). A declared `from` is an implicit
  first stop: the walk starts at the start state and must pass a `from` state before the `via`
  stops (C4: a flow runs from `from`). Without `from` the stops are the `via` list. A `to.control` that is risky (the wizard's Publish) is reached by being
  present: it is never pressed. The reaching state's risky controls are mapped as blocked edges at
  once, so the edge exists even when the crawl ends before that state is explored. `path` is the
  `via` chain from the start; `statesExplored` the explores begun at that moment.
- **Plateau fallback.** Per unreached flow, an explore that added a state with a better plain score
  than any state before it resets a count; any other explore adds one. At `frontier.plateau`
  (config only, default 25, `1..1e6`; left out of `configHash` at its default) the flow falls back
  (`fallbackUsed`): its feature is the route prefix of `to.route`'s literal part, else the prefix of
  its best-scoring state so far. A state in that prefix then scores 1 for the flow (`parts.goal =
  frontier.goal`), others keep their scores, so the feature is expanded in full-mode order. The
  count lives in `CheckpointV2.flowProgress` (additive); the best scores are rebuilt from the
  states' discovery order on resume, so a resumed crawl counts as an uninterrupted one.
- **Status.** `pending` while the crawl can still reach the flow (and in any interrupted session).
  `not-found` when the crawl ends `complete` or `budget-exhausted` without reaching it: in flows mode
  on its budget or an empty frontier, with `--flows-first` when the full phase ends with an empty
  frontier or an overall cap. `statesExplored` is then the explores at the end. A not-found flow is
  always written (R7).
- **Flows mode ends** at the explore boundary after every declared flow is reached: status
  `complete`, stopReason `every declared flow reached; N states left unexplored`. That `complete`
  means the walkthroughs are done, **not that the app is fully mapped**: states are usually left
  unexplored (the stopReason counts them, and their coverage is `unexplored`). A full map is
  `--mode full` (or `--flows-first`). With no declared flow it crawls like bounded (logged once).
- **The heuristic's limit.** Term overlap only helps when the goal's words appear along the way (in
  routes, titles, headings or link names before the goal). A flow whose `to` words show up only on
  the goal page itself (the wizard's "Publish", which no route, heading or link names before step
  3) gets no signal: the search runs in plain (depth, seq) order until the plateau fallback, and can
  cost as much as a full crawl. A `via` stop that names a page on the way (`{ heading: 'New
  campaign' }`) gives it the words. The fixture's publish-post test declares one (AC1 amended in
  execution review, planner decision); a better heuristic is a triage ticket.
- **`--flows-first` phases.** Phase `flows` until every flow is reached or every unreached flow is
  in fallback with nothing of its feature left in the frontier, checked at explore boundaries; then
  `full` for good. A flow still unreached is still detected in the full phase. `--flows-first` needs
  `--mode full`, and a checkpoint resumes only with the flag it was started with (exit 2 otherwise,
  before the lock).
- **The run queue.** `--mode flows` and `--flows-first` go through the one crawl argv validator
  (`src/cli/crawl-args.ts`), so `ariadne crawl`, `queue add` and the worker accept and check them
  alike. The canonical stored argv writes `--flows-first` bare; the worker passes the job's
  `flowsFirst` on every cycle, so a member's checkpoint always resumes with the flag it started with.
- **Joined flows** (`JoinedFlowDecl`) are measured by joining crawl sets (4a) and never walked or
  written to `walkthroughs.json`; the log says so once per session.
- **Live features and `{ feature }` rules.** In every mode the crawler keeps a live feature map:
  the nav links of states at depth <= 1, in state order (first label per prefix wins), give
  `routePrefix -> navLabel`; `liveFeatureOf(state) = featureIdFor(routePrefixOf(route, base),
  navLabel or null)`, the one id function of features.json (R13). A `{ feature }` priority rule adds
  its weight to the user part of every state whose live feature is its id; entries are re-scored
  when the map learns a prefix. Nav buttons without an href are left to features.json.
- **At every finish** (any mode, interrupted sessions too) the crawler writes `features.json`
  (`writeFeatures`, `Feature.flows` from the walkthroughs, `featureId` reconciled to the derived
  feature holding the reached state) and, in the flows modes, `walkthroughs.json`. Coverage is
  feature-inventory's one rule; flows modes never set `depthCapped`.

### D10, part 5: the target overlay, re-read at every checkpoint (2026-11-24, target-overlay-cli)

**Decision (design discussion §3b #8).** Live priorities, and later accepted flows and suggestion
statuses (flows-accept-cli), live in an uncommitted overlay,
`ARIADNE_HOME/targets/<target>/overlay.json` (C6), never in the git-tracked config. The UI never
writes a tracked file: it calls the CLI, and the CLI writes only the overlay. `ariadne flows export`,
run by a person, is the only path from the overlay into `configs/<target>.measure.json`.

- **Who writes it.** Only the CLI: `ariadne priorities list|set|rm --target=<t>` now, `ariadne flows`
  later. Every read-modify-write holds `overlay.lock` in the target directory (taken with
  `acquireLock`, retried for up to 15 s, released in finally; SEC MIN-2), and every write is
  `writePrivateAtomic` (0600, atomic rename, R11). The crawl lock is never taken: a priority can be
  set while a crawl runs, and the crawler, which only reads, never sees a partial file. Only a
  missing `overlay.json` is "no overlay": a file that exists but cannot be opened (EACCES, EMFILE,
  a directory) is an error, so a writer never starts from an empty overlay and erases accepted flows
  or suggestion statuses.
- **Entries.** A priority entry's id is `'p-' + sha256(canonicalJson(match)).slice(0, 8)`, so one
  match maps to one entry and `set` upserts by id (in place, keeping its position). `priorities`
  edits only `priorities` and `updatedAt`; `acceptedFlows` and `suggestionStatus` are written back as
  read.
- **Validation (the CLI is the trust boundary, R15).** The target is a slug; a route pattern is 1-200
  characters with no control or invisible format character (Unicode Cc and Cf: U+200B, U+202E, ...), at most 8 `*` counted as written, and never `{ re }` (SEC
  MOD-9: only tracked files carry regexes); a feature id is 1-300 characters; a weight is a finite
  number with |w| <= 1000 (tracked files allow 1e6); `rm` ids match `^p-[0-9a-f]{8}$`. The file is
  validated again on every read: exactly the C6 keys (so no safety key, start URL or allowed origin
  can ride in it), its own target, ids derived from their matches, at most 1 MiB and 1000 entries per
  list, accepted flows with `{ re }`-free matchers. No path from it is ever opened.
- **Strict argv (SEC MOD-2).** `node:util` `parseArgs` with `strict: true`: an unknown option exits
  2; every option works as one `--name=value` token, which a value starting with `-` requires
  (`--weight=-5`; `--weight -5` is refused); tokens after `--` are positionals, never options.
- **overlayHash.** sha256 of the overlay's canonical JSON; null when there is no file. It is not
  part of `configHash`: determinism is defined per (configHash, overlayHash) (R2).
- **The crawler.** At start it reads the overlay: user rules = `cfg.priorityRules` (file, then
  `--priority`) followed by the overlay's priorities; walked flows = the measure config's FlowDecls
  followed by the overlay's accepted flows (deduped by id, the file wins). At **every checkpoint**
  it re-reads the file before writing; when the hash differs from the one in force it replaces the
  rules, adds new accepted flows to the walkthroughs (a flow an existing state already reaches is
  reached at once), re-scores the whole frontier (`Frontier.rescore`: user and goal parts; `seq`
  never changes), records the new hash in `CheckpointV2.overlayHash` and logs `overlay changed:
  rescored N entries`. An unchanged hash re-scores nothing. A cut-short head (its explore was
  interrupted) stays pinned through any overlay re-score until it is popped again, at the checkpoint
  that cut it short and on resume (`keepAtHead` after the re-score), so it stays ahead of what it
  queued. An overlay that fails validation (a hand-edited `{ re }`, a tenth `*`) or cannot be read is
  ignored with one `overlay invalid: ignored` line; a read that kept losing the race to a writer's
  rename logs `overlay busy: kept previous rules`. Either way the crawl keeps its rules. Chunked runs pick a change up at the next checkpoint, and at the latest at
  the next chunk.
- **Resume.** A checkpoint head that was cut short (its priority raised above its parts, or states
  it queued in the graph) is pinned as above. An overlay that changed between sessions re-scores the restored frontier once, logged
  `overlay changed since checkpoint: rescored N entries`; the next checkpoint records the new hash,
  so later chunks under the same overlay are quiet (as a changed `configHash` is warned about once).
  It is not a config change: no `config changed` warning.
- **Measure is untouched.** Priorities only order the frontier; they are not part of the measure
  config (C2 `ResolvedMeasureConfig` holds flows and presets), so a priorities edit never makes
  scores stale. Accepted flows enter measure only through flows-accept-cli (C2: "file flows +
  overlay-accepted flows at measure time"); surfacing `measure-config-changed` and offering
  Re-measure moves with them to that story.
- **Reading it.** `src/crawl/overlay-format.ts` holds the types, validation, parse, hash and the
  confined read, with no writer and no lock, so src/read never reaches `src/lock.ts`;
  `src/crawl/overlay.ts` adds the writers and `overlay.lock`. `loadOverlay(target)` (C11, `src/read`): null without a file, the validated
  Overlay with one; `UnsupportedOverlayError` for another `overlayVersion`. The target goes through
  `isTargetSlug` and the file through `openIn()` under ARIADNE_HOME, so a symlinked target directory
  or overlay.json, or anything outside ARIADNE_HOME, is `not-found` (SEC MOD-4).

## D11. robots.txt is honoured for every target (2026-11-21, robots-txt-respect)

Extends D3 (safety) and D4 (politeness). Every crawl reads robots.txt (RFC 9309) for each allowed
origin, the start origin and `safety.allowedOrigins`, before its first page, and never visits what
it disallows. Off-origin pages are never crawled anyway, so robots.txt is not consulted for them.

- **Parsing and matching** (`src/crawl/robots.ts`, no browser, no node:sqlite). The group is the
  one naming the first token of `userAgentSuffix` (`Ariadne-crawler`), compared case-insensitively,
  with all such groups merged; else the `*` groups; else none. `*` and a trailing `$` are
  supported, the longest matching pattern wins and an `Allow` wins a tie. A pattern is split at its
  wildcards and each literal segment placed at its leftmost occurrence (exact for `*`-only
  patterns, at most one `indexOf` per segment, checked against Google's position-set matcher by a
  fuzz test), after two cheap necessary checks (minimum length, longest segment present); duplicate
  rules are kept once and the crawler caches each URL's verdict for the snapshot. Literal `*` and
  `$` (written `%2A` / `%24` in a pattern, RFC 9309 section 2.2.3) match literally, an empty query
  (`/a?`) is kept for matching though the URL parser drops it, and `"`, `<`, `>`, the backtick, `{` and `}` are compared
  percent-encoded on both sides. No RegExp is ever
  built from robots.txt, so a file full of wildcards cannot stall the crawl. Rules match the URL's
  path plus query with percent-encoding normalised (`%7E` = `~`, hex case ignored). That is why
  robots cannot reuse the `excludeRoutes` check, which tests the pathname only. `/robots.txt` is
  always allowed; an empty `Disallow` allows everything.
- **Access results.** 2xx: the file's rules. 4xx other than 429: everything allowed. 429, 5xx, a network error, the
  10 s timeout, more than 5 redirects or a redirect to a non-http(s) URL: everything disallowed
  (fail closed). At most 500 KiB of the body is parsed (a line cut by the cap is dropped). The
  fetch sends the crawl's `userAgentSuffix` as User-Agent and, being the crawl's first request,
  waits for the D4 pause like a navigation. Decisions are cached in
  `<runDir>/robots.json` with their fetch time; a resume reuses 2xx and 4xx (not 429) answers younger
  than 24 hours (RFC 9309 section 2.4) and asks again otherwise.
- **Three enforcement points** in `src/crawler.ts`. (1) The `context.route('**/*')` interceptor,
  after the analytics and mutating-request checks, aborts *navigation* requests (any frame) to a
  disallowed URL with `blockedbyclient` and counts them in `Snapshot.robots.disallowedHits`;
  sub-resources (images, styles, scripts, fetches) are never robots-checked: robots governs
  crawling, not rendering. (2) A main-frame navigation that then fails with
  `net::ERR_BLOCKED_BY_CLIENT` (seen through `page.on('requestfailed')` and the per-action set of
  robots-aborted URLs) is a `robots` edge, note `robots:aborted-navigation`, not a failed action.
  (3) pushState and client-side routing send no navigation request, so `page.url()` is checked
  right after every action and again after the page settles; a disallowed URL gives a `robots`
  edge, note `robots:soft-navigation`, the new state is never recorded or shot, and the crawler
  returns to the source state at once (R23). Links whose href is disallowed are mapped as `robots`
  edges, note `robots:href`, beside the risky-control edges, and are never candidates; `goto()`
  refuses a disallowed URL.
- **Redirects, without buffering.** Playwright's route layer sees only the first request of a
  redirect chain; later hops reach the network without it. A first version fetched navigations in
  Node and walked the chain there, which buffered every navigation's whole body (a 1.5 GB download,
  a streamed Next.js page that never arrived). Navigations now stream, and their hops are checked
  at the response-headers stage instead, through a CDP session on the crawler's page
  (`Fetch.enable`, Document requests, `requestStage: 'Response'`; Chromium pauses every hop of a
  chain there, checked on Playwright 1.64.1). The layers split the work:
  - `context.route` (Playwright, request stage): egress, `blockRequestPatterns`, the mutating
    block, robots.txt for a navigation's first URL, popups (below), and allowlisted non-GET
    fetch/XHR requests (below). Every other navigation gets `route.continue()`.
  - The CDP session (`onPausedResponse`, response stage, this page's main frame and its in-process
    frames): every document response. A 3xx is judged before the browser requests its `Location`:
    a non-GET navigation answered with 307/308 is refused outright (the browser would re-send it),
    then safety (`egressAllowed`, `blockRequestPatterns`, whatever `respectRobots` says) and
    robots.txt judge the `Location`. The first refused hop fails with `BlockedByClient`, so it is
    never requested; anything else continues at once and the browser reads the body itself. No
    request is handled twice: the route layer never sees a redirected hop, and the CDP session
    never sees a request before its response.
  - A safety refusal is an `outbound` blocked edge, note `blocked:redirect`, counted in
    `stats.blockedRequests`; a robots refusal a `robots` edge, note `robots:redirect`, counted in
    `disallowedHits`; `targetUrl` is the refused `Location`. A start URL refused either way ends
    cleanly with zero states, `interrupted`, stopReason `robots: start URL disallowed (...)` or
    `blocked: start URL redirect refused (...)`, and `ariadne crawl` exits 1.
  - **Popups** (a navigation in any page but the crawler's own) are never loaded: they were never
    crawled, and their hops would not pass the CDP session. The new-tab edge's `targetUrl` is the
    URL the popup tried to open; a disallowed one is a `robots` edge instead.
  - An allowed non-GET request that is not a navigation (fetch, XHR) is sent once by the route
    layer (`route.fetch`, whose small body is buffered); its hops are checked the same way and
    followed there as the browser would (307/308 re-send it, but only to a `mutatingAllowPatterns`
    URL; others become a GET through a request client with its own cookie jar), and the browser
    gets the final response, so it never follows a hop itself.
  - Known gaps: navigations inside an out-of-process (cross-site) iframe are not paused by the
    page's CDP session, so on a public target a redirect there back into a disallowed path is
    fetched (only its first URL is robots-checked). Since crawl-unrouted-request-block the
    browser-wide Fetch session applies the request-stage rule (egress, block list, mutating
    block) to every request of every target, so only the robots.txt check of such hops is
    missing. For Epic 2 (G2). SharedWorker requests, unload beacons,
    WebSockets, speculation rules and the redirect hops of GET sub-resources were closed by
    `crawl-unrouted-request-block` (D3, amended 2026-11-22). The post-action `page.url()` check
    stays as a backstop.
- **Recording.** Every robots edge has `activated: false`, `to: null` and `risk: 'robots'`, so it is
  never traversable. A start URL that robots.txt disallows leaves a zero-state snapshot with status
  `interrupted` and stopReason `robots: start URL disallowed (<reason>)`, resumable once robots.txt
  recovers; `ariadne crawl` then exits 1.
- **Crawl-delay** only raises `politeness.actionDelayMs` (the largest delay of the allowed origins);
  it never lowers it. It is capped at 60 s (`ROBOTS_MAX_CRAWL_DELAY_SEC`): a robots.txt asking for
  more stops the crawl, resumably, with status `interrupted` and stopReason
  `robots: Crawl-delay <N>s exceeds cap 60s`, rather than shortening the delay (an unbounded delay
  would also overflow Node's timer, which clamps to 1 ms). Every pause (`politePause()`) sleeps in
  250 ms slices and wakes for a stop request (SIGINT/SIGTERM, handled from the start of the run,
  so the robots.txt and start-page pauses wake too), the session limit and the time limit; the
  action it preceded is then not taken, and the stop is recorded as at the top of the loop: a stop
  request or the session limit gives `interrupted` (resumable), the time limit `budget-exhausted`.
- **Reasoned opt-out, for our own targets only** (flayr, the Pantheon UIs):
  `safety.respectRobots: false` requires a non-empty `safety.robotsOptOutReason` (a config error
  otherwise). robots.txt is then not fetched at all, and `Snapshot.robots` records
  `{ fetched: false, optOut: true, optOutReason }`.
- **Egress hook (SEC E2, for Epic 2).** The interceptor and the robots.txt fetch share one hook,
  `egressAllowed(url, startOrigin)`. Epic 1 allows everything; G2 fills it so that a crawl of a
  public origin cannot reach loopback, RFC 1918 or link-local addresses. WebSockets never connect
  at all (D3, amended 2026-11-22); an allowlist for them would need its own egress decision.
  Since crawl-unrouted-request-block the rule is already enforced for https where resolved
  addresses are visible: the CONNECT tunnel refuses private addresses unless host:port is a crawl
  origin's, and connects to the address it checked (D3). The split: the tunnel judges https by the
  resolved IP, `egressAllowed()` judges URLs (and still allows everything for plain http, and in
  the route and browser-wide Fetch layers) until G2 fills it with the same `isPrivateAddress` rule.
- **Excluded routes are recorded, not dropped** (2026-11-22, excluded-route-edges). A link whose
  href pathname matches `excludeRoutes` (the same case-insensitive, pathname-only regex test as
  before) is still never a candidate, never fetched and never traversed, but `explore()` now maps
  it as a blocked edge: `activated: false`, `to: null`, `risk: 'excluded'`, `targetUrl` the href,
  note `excluded: matches excludeRoutes /<pattern>/` (the first pattern that matches). Before, it
  vanished, so a page whose only exit was excluded looked like an unexplained dead end. The edges
  are emitted beside the risky-control and `robots:href` edges, before the depth-cap return, so a
  depth-capped state shows them too. One edge per link: a risky control keeps only its risky edge,
  and a link that is both excluded and robots-disallowed is one `excluded` edge (config wins over
  the site's policy). In-page anchors (same URL up to the hash) only scroll and get no edge, as in
  `candidateActions()`. A JS (non-href) navigation into an excluded route is still followed, as
  before; out of scope.
- **Residuals.** Sub-resources (images, fetch/XHR) on disallowed paths are still requested, by
  design; the G2 security gate (Epic 2) revisits them. `serviceWorkers: 'block'` stays: route interception, and so both the mutating-request block and
  the robots aborts, is only complete while service workers are blocked.

## D12. Cogulator engine B spike (2026-11-23, cogulator-engine-b-spike)

**Decision: GO, without the dependency** (amended in execution review, planner decision). Engine B
ships: `src/measure/engines/cogulator.ts`, id `B`, version `cogulator@e1fd3ff`. It is the second
entry of `ENGINES`, so `ariadne measure` writes `FlowRecord.timings.B` beside `timings.A` for every
resolved flow, both from the one stored `FlowPath`. `path.seconds` stays engine A's. It writes the
path as a Cogulator model and times it with a copy of eleven rows of Cogulator's operator table.
Cogulator is **not** a dependency and none of its code runs in Ariadne. Rules and the operator
mapping: [docs/flows.md](flows.md#engine-b-cogulator).

**What the table was copied from.** <https://github.com/Cogulator/Cogulator> (The MITRE
Corporation), commit `e1fd3ff4b0ebb69ec2e3bcaa3f93322caab101b0` (the head of `master`, committed
2026-10-06, app version 5.0.1), file `packages/modeling-engine/src/default-operators.js`.
**Licence: Apache-2.0**, copyright 2014 The MITRE Corporation (the repository's `LICENSE`, the root
`package.json` and `packages/modeling-engine/package.json` all say so). The copy is
`src/measure/engines/cogulator-operators.ts`, with the attribution in its header and in
[THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md); upstream has no NOTICE file. The source was
read from a clone of that commit, not from memory.

**What Cogulator offers.** The repository is an Electron app, but since `2038e21` its model
processor is a plain CommonJS package inside it, `packages/modeling-engine` (`0.1.0`, `private`,
not on npm). `profileModel({ source })` takes a model in Cogulator's GOMS text and returns the total
task time and one record per operator (`operator`, `resource`, `time`, `lineNo`), synchronously.

### Wrap or copy the table: first wrapped, then amended

The spike first wrapped the real processor as a git dependency pinned to the SHA, as the story
asked, and all four go criteria passed that way (below). The execution review then weighed what the
wrapper cost against what it bought, and the planner chose the copy:

- **No runtime gain.** The models engine B writes are one serial thread with no working-memory
  chunks. For such a model Cogulator's task time is exactly the sum of its operator times, so the
  processor computes nothing a table and a sum do not.
- **About 80 unused, network-capable packages.** npm cannot install a sub-directory of a git
  repository, so the dependency was the whole Cogulator app: its seven runtime dependencies
  (`electron-json-config`, `electron-squirrel-startup`, `groq-sdk`, `jquery`, `node-fetch`, `trash`,
  `update-electron-app`) and their trees, 80 packages besides Cogulator, 929 lockfile lines, about
  23 MB. None was ever loaded, but all had to be audited.
- **An install that depends on GitHub.** `npm ci` had to clone the repository (and npm records the
  pin as `git+ssh` in the lockfile, relying on its https fallback).
- **Every CLI command broke without it.** `src/cli.ts` reaches `measure`, which imported the
  package at load time, so a checkout without the dependency could not run `crawl` or `ui` either.

So: `package.json` and `package-lock.json` are back to what they were before this story, the table
is copied with attribution, and the real processor is kept as an **on-demand equivalence check**,
`spikes/cogulator-engine-b.ts`, which runs Cogulator from a scratch clone and fails on any
difference. It is not part of `npm test`. The story's "do not vendor Cogulator source into `src/`"
line, AC4 and SEC MOD-8 were amended to match (the story file marks each).

```sh
mkdir -p /pantheon/scratch/ariadne/cogulator-spike
git clone https://github.com/Cogulator/Cogulator.git /pantheon/scratch/ariadne/cogulator-spike/repo
git -C /pantheon/scratch/ariadne/cogulator-spike/repo checkout e1fd3ff4b0ebb69ec2e3bcaa3f93322caab101b0
scripts/env.sh npx tsx spikes/cogulator-engine-b.ts --cogulator /pantheon/scratch/ariadne/cogulator-spike/repo \
  --out spikes/cogulator-engine-b-result.json        # add scores.json files to check stored flows
rm -rf /pantheon/scratch/ariadne/cogulator-spike
```

Run on 2026-11-23 after the amendment: the eleven rows equal Cogulator's, and on both hand-built
joined paths Cogulator reported the same operator and the same milliseconds on every line (38
operators on `mouse@1`, 24 on `touch@1`) and the same total (17,390 ms and 12,240 ms). Output:
`spikes/cogulator-engine-b-result.json`.

**What is copied, exactly.** The resource, name and milliseconds of Look, Think,
Cognitive_processor, Click, Hands, Point, Swipe, Tap, Touch, Type and Wait, and one rule of the
processor (`GomsProcessor.js` `getOperatorTime`): Type and Tap are timed per character of their
label, and a line's `(n ms)` modifier replaces the operator's time. `test/engine-b.test.ts` pins
every number.

### Go criteria (as written in the story, for the wrapped engine)

| # | Criterion | Result | Evidence, before the amendment |
|---|---|---|---|
| 1 | Installs from a pinned git SHA under `scripts/env.sh` with `--ignore-scripts`, with no build step, lifecycle script, native module or Electron download | passed, at the cost listed above; **now moot: nothing is installed** | `npm ci --ignore-scripts`: 81 packages in 4 s with an empty npm cache and ssh disabled. No added package had `hasInstallScript`; no `*.node` or `binding.gyp`; `electron` is a devDependency of Cogulator and was not installed. `npm audit --omit=dev`: 0 vulnerabilities |
| 2 | The model runs under tsx with no Electron and at most a 50-line shim | **pass, 0 shim lines** | The spike script traps `window`, `document`, `G`, `$`, `jQuery`, `navigator`, `localStorage`, `electron` and `ipcRenderer` on `globalThis` while Cogulator profiles: none is touched. Still checked by the on-demand script |
| 3 | It times the shared FlowPaths deterministically | **pass** | Two runs of each path are `deepStrictEqual` (`test/engine-b.test.ts`). On the fixture crawl every resolved flow, the joined one included, has `timings` keys `A` and `B`, and `timings.B` equals engine B run again on the stored path (`test/flows.test.ts`) |
| 4 | Its operators map onto C5 ops, unmapped ones listed | **pass** | Table below. Nine map directly; Look and Cognitive_processor have no C5 op and become `M`. Every `Operator.note` starts with the Cogulator operator's name |

### Synchronous, not async

The carryover from path-selection-leaves: measure calls engines synchronously, and C5's
`PathCostEngine.time()` is async. Engine B sums constants, so it is a synchronous `FlowEngine`
(`timeCogulator`) and measure stays synchronous. As with engine A, the C5 form
(`createCogulatorEngine(ctx).time()`) and the synchronous form call one `timePath`. No engine needs
awaiting; one that does would still need measure made async first.

### How a path becomes a Cogulator model

One goal per flow, per segment and per step; under each step the operators a person performs, in
the patterns of Cogulator's own example models (`file_save.goms`: Look, Point, Cognitive_processor,
Click; `enter_one_time_code.goms`: Look, Touch; Hands before Type). Labels are generated (`target
3`, and `x` repeated for a typed value, because Cogulator times Type and Tap by label length), so
the model is valid Cogulator text whatever the crawled app contains. `cogulatorModel()` returns it.

| Cogulator operator | ms | C5 op | Used for |
|---|---|---|---|
| Look | 550 | `M` (no C5 counterpart) | Acquiring the target, once per press |
| Think, with an explicit time | the choice time (table: 1250, never charged) | `CHOICE` | `ctx.choiceSec(step.from)`, rounded to the millisecond |
| Swipe | 170 | `SCROLL` | One per viewport scrolled (engine A's scroll rule decides how many) |
| Hands | 450 | `H` | Mouse to keyboard and back (mouse presets) |
| Point | 950 | `P` | Moving the cursor (mouse presets) |
| Cognitive_processor | 70 | `M` (no C5 counterpart) | Verifying the cursor is over the target (mouse presets) |
| Click | 320 | `B` | One click; a blocked press is noted `Click; blocked` |
| Type | 280 per character | `K` | One operator for the whole value (mouse presets) |
| Touch | 490 | `TAP` | One press (touch presets); a blocked press is noted `Touch; blocked` |
| Tap | 450 per character | `TAP` | Typing on a touch preset, one operator for the whole value |
| Wait, with an explicit time | `klm.R` (table: 1000, never charged) | `R` | The system response, on a step that changes state |

**Joined flows** are handled as in engine A: a blocked press in the middle of the path is timed and
marked, the hand is off the keyboard again at every seam, and a step's choice time comes from the
graph of its own segment, because `ENGINES` hands A and B the same `ctx`.

**Preset fields.** Engine B gets the same `EnginePreset` as A and runs the same validator. It reads
`touch` and `klm.R`. It ignores `klm.K`, `klm.B`, `klm.H`, `klm.M`, `fitts`, `tap`,
`scroll.perViewportSec` and `choice.model`: those times are Cogulator's constants.

**A failing engine is recorded** (execution review). An engine that throws on a flow is left out of
that flow's `timings`, and its reason is logged and written to `scores.json` `timingErrors`
(`flow id -> engine id -> reason`), an optional field additive to C2 in the way `flowsError` is.
Engine A's reason was already the error of `path.seconds`; engine B's had nowhere to go.

### What the comparison does and does not show

**B is a check on A's constants, not an independent model.** It walks the same steps, takes its
scroll counts from A's scroll rule and its choice times from the leaf A uses, and replaces only the
per-operator times with Cogulator's fixed ones.

On the spike's hand-built joined path (five steps: click, type five characters two viewports down,
select, a blocked press, a click after the seam):

| Preset | A `klm@1` | B `cogulator@e1fd3ff` | B - A | B / A |
|---|---|---|---|---|
| `mouse@1` | 19.94 | 17.39 | -2.55 | 0.87 |
| `touch@1` | 16.11 | 12.24 | -3.87 | 0.76 |

Both are relative predictions (R18) and neither was checked against people.

- **B has no geometry.** Point is 950 ms and Touch 490 ms whatever the distance and target size, so
  B cannot tell a small far target from a large near one. A's Fitts terms can.
- **The choice time is shared.** Cogulator has no model of choosing among N items, so the two
  engines do not differ on choice, and a change to that leaf moves both.
- **Scroll is Swipe on both presets.** Cogulator has no scroll-wheel operator; Swipe (a touch flick)
  is the nearest it has.
- **Look plus Think may double-count**, as M plus CHOICE may in engine A.
- **Limits.** A Cogulator time modifier is at most 99,999 ms, so a choice time or `klm.R` above
  99.999 s makes engine B fail for that flow (recorded in `timingErrors`; A is unaffected). Choice
  times are rounded to the millisecond, so B's `CHOICE` can differ from A's by under 0.5 ms.
- Cogulator's working-memory and workload models are not used: the model has no chunks.

**Cost.** The wrapped engine measured about 2.9 ms per 10-step flow in review, roughly 50 s at the
auto-flow cap of 200,000 steps. The table engine measures about 0.02 ms per 10-step flow on dragon
(the spike script prints it), under half a second at the cap.

**Not verified:** Cogulator's correctness as a model of people (outline, part 3). Equivalence with
Cogulator is verified only when someone runs the on-demand script; `npm test` pins our numbers, not
theirs.

**Moving to a newer Cogulator.** Clone it, set `COGULATOR_COMMIT` and any changed row in
`cogulator-operators.ts`, update `THIRD_PARTY_NOTICES.md` and the numbers in
`test/engine-b.test.ts`, and run the script against the clone. The version string follows the
commit, so stored timings say which table produced them.

**Time spent:** about 1.3 hours of agent time in all (2026-11-23: 19:36Z to 20:14Z for the spike,
then the amendment after the execution review), under 0.1 day of the 2-day timebox.
## D13. The digest (`ariadne digest`) and the contrast pass (2026-11-24, PANT-1388)

Written on main as D7, where the command was `ariadne measure`. Renumbered and renamed when main
was merged into `ui-complexity-scoring` (2026-12-01): D7 here is the metric tree, and
`ariadne measure` is `src/measure` (raw leaves in `scores.json`, scored at read time). The two
score models stay side by side for now: the digest is one weighted 0-100 number per screen, in
`measures.json`. What the merge changed:

- **The command is `ariadne digest`** (`src/digest.ts`, `src/digest-out.ts`, `src/cli/digest.ts`).
  Its settings keep the `measure` config key, its output stays `measures.json`, and
  `docs/measures.md` is still its reference. `measure`, `contrast` and `guide` are left out of
  `configHash`: they say how a finished snapshot is read, not what is crawled.
- **One `required`.** `Control.required` is the collector's `boolean | null` (true or false on a
  form field, null on anything else); main's `boolean` is gone. The digest counts a field as
  required when it is true.
- **`wordCount` and `sectionCount` are optional v2 fields** of `State` (columns `word_count`,
  `section_count`). The collector reports both on every page.
- **The digest reuses the two graph rules of `src/measure`.** A dead end is judged only on a state
  whose coverage is complete (`stateCoverage`), and flows follow only traversable edges
  (`isTraversable`). On main the depth cap was read as `depth >= maxDepth`; schema v2 lowers
  `depth` after discovery and records the cap in `State.depthCapped`.
- **The contrast pass runs inside the crawl safety layers** (2026-12-01). As merged it loaded the
  target in a plain Chromium behind the pre-D3 request guards only (no robots.txt check, no
  allowed-origin check, no WebSocket block, no proxy black hole), so the merge switched it off. It
  is on again, ported onto the probe browser (`openProbePage`, D3 and D11):
  - *One way to open a page.* Every page of the pass is a probe page, one probe per theme. The
    pass launches no browser and opens no context or page; axe runs in the probe page in legacy
    mode, because its default mode opens a second, blank page in the context. `src/actions.ts`
    keeps only the collector; main's `installRequestGuards`, `findControl` and `performAction`
    are deleted.
  - *Entry URLs only, never a click.* On main the pass replayed the recorded actions to reach a
    state without an entry URL. A replay presses controls, and a control that was safe when the
    crawler classified it need not be safe on today's page; pressing it again would have to go
    through `makeSafety` and the crawler's own checks, which the pass does not have. So it never
    clicks, types or selects. A state without an entry URL is `skipped` (`no-entry-url`) and
    counted in the report. Rejected: replaying through a second copy of the crawler's risk checks
    (two copies drift), and driving the crawler's `reach()` from the pass (it would turn a
    read-only tool into a second crawler).
  - *The probe gained the two config rules a revisit needs, for every caller.* A crawl never
    follows a link off its allowed origins or onto `excludeRoutes`, and records nothing from a
    page that left them. The probe follows no links, so it now applies both to every main-frame
    navigation: `goto`, each redirect hop, and a navigation the page starts itself are refused
    before any request (robots.txt included) unless the origin is the probe's first URL's, the
    config's start origin or one of `safety.allowedOrigins`, and the pathname matches no
    `excludeRoutes` pattern. `ProbeRefusedError.kind` gains `origin` and `excluded`.
    Sub-resources are not origin-checked, as in a crawl.
  - *The start URL is judged as the crawler judges it* (`ProbeOptions.startUrlAsRoot`).
    `Crawler.root()` loads the start URL and follows its redirects whatever `allowedOrigins` and
    `excludeRoutes` say (request block and robots.txt only): a start URL on an excluded route is
    accepted by design, and one that redirects from `http:` to `https:` or from the apex to `www`
    is followed. Three callers read that same page and must load what the crawl loads:
    `ariadne crawl --viewports auto` (`runCrawlSet` in `src/crawl/crawl-set.ts` calls
    `detectBreakpoints(cfg.startUrl, cfg)` before the set is created), `ariadne breakpoints <url>`
    (the same `detectBreakpoints`), and the run queue's app-version probe (`probeAppVersion` in
    `src/crawl/queue.ts`). They pass the flag, so `goto(opts.url)` and its redirect hops are
    exempt from the two rules above; the first version of this port confined them too, which
    would have stopped an `auto` set before it was created and made the queue read the version as
    unknown on every chunk. A navigation the page starts itself, and `goto` of any other URL, stay
    confined. The exemption ends with the chain: it follows one URL at a time and is dropped when
    that URL answers with anything but a redirect, a response the probe sees before any script of
    the new page runs. So a start page that navigates to itself before `load`, and is then
    redirected to another origin, is refused like any other page-started navigation. The contrast pass does not pass the flag: it revisits recorded states, not the start
    of a crawl.
  - *Probe options* for the pass: `colorScheme`, `reducedMotion`, `initScript` (a function body
    appended to the guard in one init script, so the order is fixed and it cannot undo a guard; a
    body that does not parse is refused before any browser starts), `viewport.isMobile` /
    `viewport.hasTouch` and `device` (the user-agent class a crawl picks, D9). `refusalFor(url)` and `navigationRefused` let a caller
    judge where a page ended up: a client-side route change sends no request.
  - *Stricter than a crawl:* GET, HEAD and OPTIONS only, whatever `mutatingAllowPatterns` and
    `blockMutatingRequests` say; popups and sub-frame navigations are never loaded, so the text of
    an iframe loaded from a URL is not audited.
  - *The report* (`contrast.json`, `contrastVersion` 2, written with `writeFileAtomic`, mode 0600)
    adds `status: skipped` with a `skip` reason, `skipped` (states per reason) and
    `blockedRequests`. A version 1 report is not resumed. `contrast.maxStates` goes to states with
    an entry URL first, so states that can only be skipped do not use up the budget.
  Whether the `contrast.json` sidecar replaces the in-crawl contrast samples planned for Epic 2
  (`State.contrastSamples`, `StateAudits.contrast`) is open.

The decisions as written on main:

- **Measure is a pure function of a snapshot.** `measure(graph, config, contrast?)` needs no
  browser, so weights and thresholds can be retuned and rerun on old snapshots in milliseconds.
  The crawl now records the three facts it can only get from the live page: `wordCount`,
  `sectionCount`, and `required` on fields. Snapshots without them still measure: words are
  estimated from `textLength`, and sections are left out of the score.
- **Contrast is a separate pass, not part of the crawl.** Each state costs a fresh load, a replay and an axe run per
  theme, and themes need their own browser context (the init script and `colorScheme` are fixed
  per context). Keeping it out of the crawl keeps the crawl fast and lets contrast run, resume and
  be capped (`contrast.maxStates`) on its own. It reaches states only by replaying actions the
  crawler already performed safely, with the same request guards. It refuses to report a pass
  unless the page matches the recorded state and the theme class is really on `<html>`.
  (Superseded on 2026-12-01 where it says replay and request guards: see "The contrast pass runs
  inside the crawl safety layers" above.)
- **flayr themes from the source, not the browser.** flayr uses next-themes with
  `enableSystem={false}`, `defaultTheme="flare"` and storage key `theme`
  (`apps/dashboard/src/app/layout.tsx`, `providers/theme.tsx`). Emulating `prefers-color-scheme`
  alone would audit dark twice. So the config writes `localStorage.theme` (twilight for light,
  flare for dark) in an init script, as D0 planned.
- **WCAG 2 decides and APCA informs.** Failures are axe's WCAG 2 AA verdicts. Each failing
  element also gets its APCA Lc from colorjs.io (not apca-w3, per D0), so the WCAG 3 picture is
  there when it is wanted.
- **Score: squashed, weighted mean over present measures.** `n = x/(x+scale)` bounds every
  measure, so one runaway count cannot swamp the rest. Missing measures leave the denominator
  instead of counting as zero. Every screen stores each term's points, so the score is always
  explainable. Rejected: z-scores per snapshot. They would make scores incomparable across
  snapshots, which the Diff stage needs.
- **Dead end.** A completely explored state with no edge onward except to itself.
  Mapped-but-unpressed edges count as onward, because a user can take them. Unexplored,
  depth-capped and action-capped states are not judged, so the crawl budget does not create false
  dead ends.

## D14. Chart viewer (2026-11-24, PANT-1389)

Written on main as D8; renumbered in the merge (D8 here is the UI). Screenshots in the chart are
the crawler's masked full-page images (`State.screenshot.path`, `screens/<id>.webp|png`, D8): main's
unmasked JPEG capture and its `screenshots: boolean` and `screenshot` config keys were dropped, so
"a stored image is always masked" still holds. The site builder copies an image only through the
read library's confined reader.

- **One static site per build, no server.** `ariadne chart` writes HTML, plain JS, vendored
  libraries and a `data.js` that sets `window.ARIADNE_DATA`. It is a script rather than JSON
  because `fetch()` is blocked on `file://`. So the same folder opens from disk, attaches to a
  ticket, or publishes to any static host.
- **Cytoscape.js with ELK, as D0 planned.** ELK layered runs at build time in Node, so the page
  opens laid out, and the same options run again in the browser on Re-layout. That runs in a Web
  Worker over http(s), and on the main thread with `elk.bundled.js` from `file://`, where browsers
  refuse workers. Sections (nav areas) are compound nodes.
- **Our own SVG exporter instead of cytoscape-svg.** cytoscape-svg is GPL-3.0, which we do not
  want in a vendored, published bundle. `shared.js` draws the SVG from node positions (about 100
  lines). The build uses the same code for report SVGs, so Graphviz (`@hpcc-js/wasm`) is not
  needed yet. PNG uses Cytoscape's own renderer.
- **One scoring model.** The chart reads `measures.json` from `ariadne digest` (D13). When that is
  missing, it calls the same pure `measure()` at build time with the target config's `measure`
  block. It does not keep a second, graph-only score. A first draft did, and it disagreed with D13
  on dead ends. Computed snapshots have no contrast audit, and the viewer labels them "computed".
- **Colour is a single-hue ordinal ramp in 5 bins, with separate light and dark steps**, checked
  with the dataviz validator (docs/chart.md, Palette). Heavy, dead end and highlight are rings, not
  colours. A sortable table view carries the same data, so nothing depends on colour alone.
- **Filters are a small text language plus chips**, not a query builder. "controls > 100", "flows
  > 10 steps" and "dead ends" read the way the ticket wrote them, and they fit on a phone. Role and
  viewport are pickers, because each snapshot is one role and one viewport.
- **Deferred:** Sigma.js with Graphology (D0's fallback past about 5k nodes; flayr signed-out is
  far below that), and React Flow drill-downs for a single flow (the Flows panel highlights the
  path in place for now). The Guide stage can add React Flow when it needs step-by-step views.

## D15. Guide API (2026-11-24, PANT-1391)

Written on main as D10; renumbered in the merge (D10 here is the priority frontier). Two points are
left as main had them and are open for the owner: `ariadne guide serve --host` can bind a
non-loopback address (the UI of D8 has no such option), and the drift log is appended at
`guide.server.driftLog` relative to the working directory, not through `src/paths.ts`.

- **Routes come from the snapshot, not from a live crawl.** BFS gives the fewest steps over edges
  that lead to a known state. When two routes are equally short, the one that was performed beats
  one inferred from an href, because it was seen to work. The answer is a plain JSON
  `RouteAnswer`, and the HTTP API, the MCP tool, the CLI and the client all share it.
- **Goal matching is ours and boring on purpose.** It checks configured goals and aliases first,
  then key flows (`measure.flows`, so a flow is defined once), then word overlap with screens and
  controls, with stop words and light stemming. There is no embedding model. Answers are
  explainable, cheap and testable, and an agent in chat can rephrase. Anything below `minScore`
  comes back as "did you mean".
- **`from` maps to the base state of a route.** A URL cannot tell which menu or dialog is open.
  The base state (no dialog, default tab) is what the person sees after a page load, and the
  client re-routes from the live URL if that guess is wrong.
- **The live check reuses the crawler's collector.** The client bundles `collect.js`, so roles and
  accessible names are computed exactly as they were at crawl time. The fallback ladder runs
  key → test id → CSS path → role+name → href → loose name. Anything past the test id is drift, and
  no match is a break. Both go to a JSON-lines log that becomes the re-crawl list.
- **Driver.js for highlighting, wrapped, with a built-in fallback (D0).** Driver.js `highlight()`
  takes `element` as a function, so it draws around the element we resolved; we never hand it our
  selectors. The built-in ring lets clicks through and needs no dependency, so the client works on
  pages that do not ship Driver.js. Shepherd.js and Intro.js are AGPL and are not used.
- **The guide never presses anything.** The client highlights and waits for the person's own click
  or change. Risky controls stay mapped but never pressed (D3). When one finishes a route, the
  step says `agentMayActivate: false`, so an agent using Playwright MCP must leave it to the
  person.
- **A hand-rolled MCP stdio server, not the SDK.** Three tools and four methods fit in under 200
  lines and add no dependency. If we need resources, prompts or HTTP transport, switch to
  `@modelcontextprotocol/sdk`.
- **The server binds to localhost, has an explicit CORS list, and stores no personal data.** Drift
  reports are reduced to known fields with bounded strings, and the URL keeps only origin and
  path, because query strings can carry personal data.
- **Deferred:** a step-by-step flow view in the chart, ranking with drift history, and guide
  answers across roles (for example, "sign in first"). Today each answer comes from one snapshot.

## D16. Signed-in crawls on the D3 layers (2026-12-03)

PR #7 (`pant-1574-flayr-signed-in-crawls`) built test-user sign-in, the org guard and a WebSocket
block on a crawler older than D3. Its sign-in, its `role.signIn` config, its testing-token handling
and its org-guard rule are ported as they were (`src/clerk.ts`, `src/auth.ts`, docs/auth.md). Where
its design did not fit the dev crawler, the port chose:

- **WebSockets: an allowlist relay, not a frame filter in the browser.** On dev every page socket is
  closed (D3), so PR #7's "block frames that match" became "keep the sockets a rule names, through a
  Node relay, and drop every frame that matches the rule's `message`, is binary, or is not JSON". The
  browser never connects any socket. The relay connects only wss on port 443 to public addresses.
  PR #7's built-in Convex rule is not a default (it would change every config's hash); the
  signed-in configs name it. Default `[]`: dev's behaviour.
- **Sign-in runs in the probe browser with every D3 layer and one narrow allowance.** PR #7 turned the
  mutation guard off during sign-in and left WebSockets open. Its `installRequestGuards` does not
  exist on dev. Here the only writes are non-navigation requests to `<frontend API>/v1/`, the host
  the app's own development key decodes to, so `after` steps cannot write to the app or to Convex.
  The sign-in browser starts without the old session every time. An app on `@clerk/nextjs`
  finishes `setActive` with a server action (a POST to the app), which stays refused. Sign-in loads
  the sign-in page again, which picks up the session the Frontend API already holds (found live on
  the flayr preview). Every refused write is logged by method and path, and errors are redacted
  (no Playwright call log, no testing token or session ids).
- **The org guard stops the session instead of throwing.** PR #7 threw `OrgGuardError` out of the
  crawl. On dev the guard ends the session as `interrupted` with a stop reason (`signed out:`,
  `org guard:`, `blocked:`). The queue can then tell a session that expired (sign in again and go on)
  from the wrong organization (fail the job). Nothing of the offending page is recorded. A role with
  `signIn` and no `orgGuard` still checks that each page is signed in.
- **Re-sign-in belongs to the queue worker.** Before a chunk, under the crawl lock the cycle already
  holds, the worker signs in again when the storageState is missing or older than
  `role.signIn.maxAgeSec` (new; default 6 h). The sign-in has a total deadline
  (`role.signIn.totalTimeoutMs`, new; default 5 min), so a stuck sign-in fails the cycle instead of
  hanging the queue. No new `JobErrorCode`: a refused sign-in is `invalid-config`, any other failure
  is `internal`.
- **The session-token refresh is the only write a signed-in crawl allows,** by URL and anchored to
  the Frontend API host (`/v1/client/sessions/<id>/tokens`). PR #7's `(tokens|touch)` became tokens
  only. `touch` records activity and does not renew the token, so it stays blocked.
- **storageState lives under `$ARIADNE_HOME/auth/` only** (0700; files 0600). A signed-in role's path
  anywhere else is a config error. `$ARIADNE_HOME` at the start of a config path is expanded.
- **The Clerk dev-browser handshake is allowed explicitly (`safety.clerkDevHandshake`).** A fresh
  browser on a Clerk development instance is redirected to `<frontend API>/v1/client/handshake`
  first. The crawler reads the app's key before the first navigation (a plain GET of `keyPaths` with
  `Accept: */*`, which Clerk answers with the page) and allows exactly that hop: decoded host,
  handshake path, one `redirect_url` back to an allowed origin. With the setting, every other
  off-origin hop is refused, which is stricter than dev's default (follow, record left-app). Found on
  the way: Clerk's 307 is an HTTP/2 response with no status text and Cloudflare's Report-To and NEL
  headers. When dev stripped those headers it continued the paused response with an empty phrase,
  Chromium rejected that, the error was swallowed, and the navigation hung until its timeout. The
  phrase is now the standard one (`responsePhrase`), and a response that cannot be continued fails
  closed (crawler and probe).
- **Not ported:** per-viewport `device` overrides (dev maps the user agent by viewport class, D9).
  Also not ported: the production ticket sign-in, `ariadne diff`, the signed-in report and
  `recrawl-signed-in.sh`.

Review of the port (2026-12-04, `signed-in-review.md`), and the first live sessions on the pin:

- **A page the guard cannot check is not recorded.** The guard waits (bounded) for Clerk to load, and
  a page where it cannot read a signed-in user stops the session with `signed out: unverified: ...`,
  handled as signed out by the queue. Only pages named in `role.signIn.noClerkPaths` may be recorded
  without a check. Each state carries `authCheck`, and the snapshot counts checked states against all
  states. Under `--repeat once` (or on a job's last chunk) a signed-out stop fails the job: no further
  cycle can sign in again, and a `done` job must not hide it.
- **The relay is an allow-list of frame types** (`allowTypes`, replacing `message`): a deny pattern
  over JSON text missed equivalent spellings. Its upstream sockets close with the page's document,
  the page, the context, the browser and the session; it connects to the checked address, gives up
  after 10 s and buffers at most 256 frames or 1 MB.
- **Everything sign-in adds is bounded** with the hang fix's helpers, and the queue bounds its call
  while it holds the crawl lock. A stop during sign-in puts the job back to `queued`.
- **No redirect is followed in Node** for the testing-token route or the tier write.
- **clerk-js's environment touch is a second allowed write, opt-in** (`clerkDevHandshake.allowEnvironmentTouch`).
  Refusing it made clerk-js fall back to a default environment with Organizations off and cover every
  page with a development prompt. It is matched narrowly (POST, the decoded development host,
  `/v1/environment`, `_method=PATCH` only), and the guard now stops on any such prompt (`blocked:`).
- **Hosts are strict:** the Frontend API must be `*.clerk.accounts.dev` (loopback only behind a
  test-only switch), and every sign-in path, `after.goto` and `tier.endpoint` must be a same-origin path.

Round-2 review (2026-12-04):

- **The guard reads Clerk twice per state:** before the capture (at the end of the settle) and once
  after it. A state is recorded only when both agree; a page that signs out (or changes user or
  organization) during its capture loses its image and stops the session. The first signed-in user
  of a snapshot is pinned (`orgGuard.user`), like the organization. `noClerkPaths` entries are anchored
  and matched against the whole path.
- **The environment touch is a write to the development instance**, and docs/auth.md says what is
  known of it. It is narrowed further: an empty body only, and only clerk-js's four query keys.
- **What left the browser and what was refused is logged by method, host and path pattern** (ids as
  `:id`, never a query), writes first, and every refusal is attributed. Log-only: no snapshot or
  checkpoint field.
- **Named read-only actions** (`safety.webSocketAllowActions`): exact Convex function names, each with
  the reason it changes nothing, read from the app's source; only `Action` frames, never a mutation.
  Frames with a key twice are dropped (parsers disagree on which one counts).
- **The probe browser refuses signed-in configs** (contrast, breakpoints, `auto`): it has neither the
  guard nor the relay. A signed-in crawl set lists its viewports.

## D17. Pinned previews (2026-12-03)

A crawl of a moving development deployment mixes builds (t-044). D17 adds pins: a record of one
immutable preview deployment (`$ARIADNE_HOME/pins/<name>.json`: repo, PR, branch, commit, deployment
id, URL, time), written by `ariadne pin record` from read-only `gh` calls, and a config `pin` block
that names it.

- **One place names the deployment.** A pinned config has no `startUrl`. `loadConfig` sets it from
  the pin, adds the pin's origin to `role.signIn.allowedOrigins`, and forces
  `queue.appVersionChange: "refuse"`. A literal start URL or `"warn"` next to a pin is a config error.
  `ARIADNE_PIN` picks another record; `ARIADNE_PIN_URL` may only repeat the URL a record holds (review
  of 2026-12-04: an unrecorded URL could be a production deployment).
- **The host is checked against the config.** `pin.hostPattern` must match the pinned host, so a
  wrong record cannot send the config, or its sign-in, to another project. Vercel production
  deployments have immutable URLs of the same shape, so the record must also be of a **Preview**
  deployment (its GitHub deployment environment; `pin record` skips others). This protects the
  signed-out config as well.
- **Every snapshot cites the pin** (`snapshot.pin`). The `pin` block is out of `configHash`: the start
  URL it sets is in the hash, and the record's time is not what was crawled. A resume against a
  different pinned URL is refused.
- **The process is documented, not automated** (docs/pinned-crawls.md). Ariadne never pushes to the
  target's repository; a person or agent with that permission opens and closes the draft PR.

## D18. Crawl follow-ups: waits, sign-in retries and host pauses (2026-12-04)

The follow-up findings of two passed reviews (crawl-hang-fix review 3, F1-F10; signed-in review 3, A-1
and B-1 to B-7), fixed so a 12-hour unattended signed-in job is not ended early by something transient.

- **Waits are not chunks** (F1). `repeat.maxChunks` counts the cycles that ran a chunk
  (`JobStatus.chunksRun`); a cycle that only waited (an unreadable version, a sign-in to retry, the host
  load) does not. Before, a 4-hour outage could use up 28 cycles and end the job `done` with work left.
  A job file without `chunksRun` counts every cycle so far, as it did.
- **A refusal fails at once, an outage waits** (F2, B-2). The version probe's refusals (robots.txt, a
  refused redirect, an excluded start) fail the job `invalid-config` at once, as the member would; only
  "robots.txt did not answer" is waited out. A sign-in that fails for any reason but a refusal (a
  network error, a timeout, no Clerk key page answering at all: `ClerkKeyUnreachable`, new) waits with
  the version wait's back-off and limit, for the first sign-in and the renewal alike.
- **Their own codes** (F3). The two limits fail `app-unreachable` and `sign-in-failed`, so an outage is
  told from a bug in the job list and the UI. JobErrorCode gains two members; the UI has designed texts
  for both.
- **What a queued job waits for** (F4) is `JobStatus.waitingFor`, structured (`reason`, `since`,
  `member`, `notBefore`), at the top level so the UI's public job carries it; `backoff.waitingFor` (words)
  is read in old files only.
- **One transient unverified stop** (B-1). Right after a fresh sign-in, `signed out: unverified` signs in
  again once; a second in a row, or a real sign-out, fails the job. No back-off for that one retry: the
  sign-in itself is the pause.
- **A host pause is paused time** (A-1). The host's pause tool freezes the agents' cgroups for minutes
  or hours. A timer that fires far later than due (30 s), with the two clocks in step and almost no CPU
  used, is taken as a pause (`src/crawl/host-pause.ts`): counted like a load wait (out of crawl time and
  the time budget, in `stats.hostPausedSec`), and a page step whose own timer ran out across it is tried
  again in a fresh page instead of recorded as a page timeout. The session limit stays wall time: a
  session frozen past it ends as one that waited for the load would.
- **The summaries say what is missing** (F5): states without an image, with a viewport-height image only,
  page timeouts and paused time, at the end of each session and after each queued chunk.
- **A viewport-height image says so** (F7): `Screenshot.kind` is `'viewport'` for it; old snapshots keep
  `'full-page'` and are read by their note.
- **Smaller ones.** B-3: no read after a capture that left no image on a page that reloaded under it.
  B-4: when the queue's own sign-in bound fires, the sign-in's browser is killed by its pid before the
  lock is released. B-5: the relay listens for its page socket's close before its DNS lookup. F6: a
  worker seen from another pid namespace or boot is left to the 10-minute heartbeat rule (code, not
  docs: its pid means nothing here). F8: the scanner knows guards by declaration and flags casts to
  `any`/`unknown`; node-side waits stay out of its scope. F9: a page timeout of a state a stop dropped
  is taken back. t-042's screenshot test is deterministic on `/v2/stuck/grind` and never skips itself.
- **A document that is not HTML is not a page** (F11). A signed-in crawl's guard found no Clerk on a
  linked Markdown file and signed the whole member out. The main frame's response decides, at the
  response-headers stage where redirect hops are already judged: a Content-Type that is set and is
  neither `text/html` nor `application/xhtml+xml` is refused before the browser loads it (failed like a
  refused hop), in every crawl, signed in or not. No state, no guard verdict, no sign-out; the edge
  (`non-html: <type> <path>`, `risk: 'outbound'`, activated) is recorded like `left-app`. Rejected:
  judging by the URL's extension (a `.md` route can serve HTML), and letting the document load then
  skipping the guard (the guard would have to trust a page it did not verify). A response without a
  Content-Type is judged as a page, so the guard's rule (no HTML page recorded unverified) is unchanged.
  Snapshots crawled before this keep any such state they recorded; a resume that reaches one by its URL
  finds it blocked and falls back to its replay.

## D19. Release diff (2026-12-05, PANT-1392)

- **Built, per D0:** the graph diff (screens, routes and edges added or removed, controls and
  digest score per screen, steps per declared flow) and the release report (`src/diff.ts`,
  `ariadne diff`, [diff.md](diff.md)). Ported from PR #7's `src/diff.ts` (old types; D16 left it
  unported) onto the dev schema, and extended with contrast, flows, dead ends and risky controls.
- **Screens match by state id** (the signature). No fuzzy matching: a screen whose structure changed
  shows as removed plus added, and the route lists tell a moved page from a changed one. To revisit if
  that turns out noisy on real releases.
- **Both sides are re-scored under one config.** The diff calls `measure()` itself and ignores stored
  `measures.json`, so a change of weights never reads as a change in the release.
- **Contrast compares only pairs audited `ok` on both sides.** A skipped state on either side is not a
  fix or a regression.
- **No new baselines of our own for pixels or aria.** Playwright `toHaveScreenshot` /
  `toMatchAriaSnapshot` and IBM checker baselines stay the wrap option for per-screen detail when a
  release diff points at a screen. Argos is optional. Lost Pixel and Applitools are avoided (D0).
  - **Amended 2026-12-26 (PANT-3584): pixel change between the two runs' own screenshots.** Every
    run already stores one screenshot per state (`screens/<stateId>.webp`), so comparing the old
    run's image of a matched screen with the new run's needs no baseline store, and none is added.
    `ariadne diff` counts changed pixels with odiff (`odiff-bin`, MIT, SIMD; pixelmatch was the
    alternative) on the states the diff lists as more complex or simpler (`diff.pixels.scope`
    `changed`), or on every matched state (`all`). It writes the diff image into the new run's
    `pixel-diff/` (dir 0700, files 0600) and reports a "Looks different" section in the markdown.
    It is a report only, like motion (D22): not in the score, the headline, "notable" or
    `--fail-on-notable`. Masking stays at capture (D8): `screenshots.maskSelectors`,
    `signature.ignoreSelectors` and the always-masked fields are painted over in both runs' images
    before they are stored, so clocks and avatars are already masked; a files-only diff cannot
    resolve selectors and masks nothing itself. Snapshots with a different target, role or
    viewport, or images of different width or kind (full page vs viewport), are reported as not
    comparable; a height change on a full-page shot is reported as resized. Playwright and IBM
    baselines stay the per-screen wrap option as above.
- **Scheduling is a board ticket per release, run by a Pantheon agent on dragon, never a cron.**
  How flayr announces a release is not settled (no GitHub releases or tags on 2026-12-05). An
  autopilot that opens the ticket is the operator's call; until then the ticket is opened from the
  template in diff.md.
- **`diff` config** (thresholds, `maxListed`, `expectRoutes`) is post-crawl, so it is left out of
  `configHash`.

## D20. Feature parity from source (2026-12-13)

- **The question:** a redesign moves most of an app. Is every feature still there? `ariadne diff`
  compares what two crawls saw, and a crawl never sees everything, so a feature missing from it may only
  be hidden. `ariadne parity` ([parity.md](parity.md), `src/parity/`) reads the source instead.
- **Deterministic, no model.** AI readers made a good map of one app's features but left 450 of its
  1,789 interactive files uncited, and two runs would not agree. The TypeScript parser finds every
  control every time. A map made by readers is still useful for names and areas (`--map`).
- **Reachability per declaration, not per file.** A refactor rarely deletes code: it stops rendering it.
  A file-level or text check passes then. `typescript` becomes a runtime dependency for this; the parser
  is used alone, with no type checker and no `node_modules` of the scanned app, so a bare clone works.
- **One-to-one matching.** Without it, one surviving "Save" would answer for ten.
- **A lost server call is the strongest signal** and is never matched by label.
- **The register is updated only through a passing check**, so the baseline cannot absorb a loss.
- **Rejected:** ids written into the app's source (`data-feature`): they need a change to every control
  first, and a copied id proves nothing. Type-checked reference search: minutes instead of seconds, and
  it needs the app's dependencies installed.
- **Scope:** Next.js App Router with Convex or HTTP calls. Another router needs its own entry points in
  `scan.ts`; the rest is React in general.

## D21. Forecast scores before a change is built (2026-12-13)

`ariadne forecast` states the complexity scores a planned change should lead to, and compares the
new run with them afterwards ([forecast.md](forecast.md)).

- **Counts are planned, scores are computed.** A plan changes measures (controls, words, sections,
  fields) and the digest's `scoreTerms` and `heavyFor` do the rest. Nobody writes down a score, so a
  forecast and a measurement cannot drift apart.
- **Ranges and a basis, not one number.** Each change says whether it was counted, measured on a
  sample or estimated, and a screen shows the weakest of them.
- **Gaps are listed.** Screens without a usable baseline are named in the report, not scored.
- **A page that looks empty is not an improvement.** Under 75% of the fewest expected controls, the
  new run's screen is marked `looks empty` and left out of the average. The 13 December crawl of
  flayr captured four pages before they had loaded, and each would have passed as better.
- **Only worse fails.** Exit 1 is for a screen above its range. Better than expected is reported.

## D22. Motion grading, beta (2026-12-22, epic motion-grading)

Ariadne measures the motion it can safely provoke or already sees, and flags motion that is too slow,
too far, too wild, missing a reduced-motion fallback, moving layout, or absent where feedback is due.
The plan, the grill and every owner decision are in `.pHive/epics/motion-grading/` (design discussion
rev 3, sections 1, 3.1, 3.5, 3.6, 3.9 and 3.10).

- **A beta, with a fixed boundary.** Motion grading is off by default and labelled beta wherever it
  shows. It stays outside the complexity score, and outside `ariadne check`'s findings, triage and
  quality gates: nothing it finds goes to `findings.json`, `triage.json` or a gate. It is
  deterministic: no model runs in `src/` or CI, and every measure comes from declared timing and
  seeking, never wall-clock frames. There is no exit bar. The label comes off only if the owner
  decides so (story `motion-beta-exit`, parked).
- **Two sources, no new presses.** `ariadne motion` is a post-crawl revisit modelled on `ariadne
  contrast`. It is signed-out only, as the probe browser requires, and probes `load`, `hover` and
  `focus` on states with an entry URL; it never clicks. `motion.observeCrawl` records what the
  crawler's own presses start animating (declared timing, properties and keyframe extents) with no
  playback-rate change, no frames and no new action, so it works signed-in too. Open, close and click
  transitions come only from real crawl presses, never from replays.
- **Its own artifacts, not the snapshot.** `motion.json` (contract Q5, `kind:
  'ariadne-quality-motion'`, `schema: 1`) holds probes, measures, frame paths, findings, pass stats
  and the not-reachable and not-measurable lists. `motion-edges.json` (contract Q6, `kind:
  'ariadne-quality-motion-edges'`, `schema: 1`) holds one record per observed press. Both are written
  atomically, mode 0600, and documented in [graph-schema.md](graph-schema.md#sibling-artifacts).
  Readers refuse an unknown schema or kind. An absent file reads as "motion not measured". graph.json,
  `SQL_SCHEMA`, `SCHEMA_VERSION` and `CrawlStats` do not change: pass and observation stats live in
  the two files. Types and readers: `src/motion/contract.ts`.
- **One config section, the beta switch, left out of `configHash`.** `motion: { enabled: false,
  observeCrawl: false, maxProbesPerState: 12, maxStates: 200, settleCapMs: 3000, panel: { keyEnv:
  'ANTHROPIC_API_KEY', maxUsd: null, judges: null, command: null } }`. Every key is checked, and an
  unknown one is refused with the known ones named. `observeCrawl` needs `enabled`. Like `contrast`,
  the whole section is left out of `configHash`: it says how a snapshot is read or observed, not what
  is crawled, so turning it on never sets off the diff's or the crawl set's "config changed" warning.
- **Checks have their own home and version.** Motion findings live in `motion.json`'s `findings[]`,
  with `MOTION_RULES_VERSION` (semver) and thresholds in `scenarios/motion/thresholds.yaml` behind a
  strict reader. The classes are `decisive` (rule-determined) and `advisory` (shown, needs a person);
  there is no judge class. The checks are `motion-reduced-motion`, `motion-autoplay`, `motion-slow`,
  `motion-far`, `motion-wild`, `motion-snap`, `motion-layout`, `motion-no-feedback` and, from crawl
  observation, `motion-flight`. The known gaps (faint feedback under 3:1, no-op clicks, rAF and canvas
  motion, reported `not-measurable` and never "no motion") are listed in the docs.
- **The panel advises; it never sets a check.** The motion panel (`ariadne motion panel`) is
  opt-in, separate from the pass, and never part of `npm test` or CI. It runs on the user's own API
  key (the variable `motion.panel.keyEnv` names; the config holds only the name) and the user's own
  spend limit (`motion.panel.maxUsd`, required to run, no default). Users may bring their own judges
  (`motion.panel.judges`) or their own panel program (`motion.panel.command`, an argv array). Ariadne
  ships no key and spends nothing of its own. Its output, `motion-panel.json`, sits beside the
  findings and never changes one.
- **Thresholds change only by an owner decision recorded here.** The thresholds are set by this
  decision. The calibration report (`docs/motion/calibration.md`, re-measured by the product at the
  pass commits, with a fresh numbers-free panel) is evidence for such a decision. It informs and gates
  nothing, and panel agreement is not a target.
- **People choose; the panel advises (owner, 2026-12-19).** A person's pick is a named preference beside
  the panel's view. Story `motion-human-preference` amends this decision with the preference file. A
  preference may stand in for a threshold for what it names, and is reported as class `preference`. It
  never does so for accessibility (`motion-reduced-motion`, `motion-layout`, focus parity). Until that
  story lands there are no preferences.

## D23. The dostal-tools UI judge (2026-12-28)

The owner's order (12/28): UI tools are built in dostal-tools first, then wired into Ariadne as a UI-judge check
and as motion options, and only then used by apps. `ariadne judge` ([judge.md](judge.md)) is that wiring.

- **A dependency, not a copy.** `configs/dostal-tools.json` pins mdostal/dostal-tools-internal by full commit
  SHA. `scripts/dostal-tools.sh` fetches it into `<ARIADNE_HOME>/deps/`, or `ARIADNE_DOSTAL_TOOLS_DIR` names a
  checkout. Ariadne imports the motion package's built ESM and runs the compliance script from there. The repo
  is private, so a missing checkout skips the part with its reason. Nothing in `npm test` or CI needs it: one
  test runs against it only when `ARIADNE_DOSTAL_TOOLS_DIR` is set.
- **Its own file, outside the score.** `tools-judge.json` (contract J1) sits beside `graph.json`. It is not
  `findings.json`, triage, a gate or part of the score, and it changes no other file. `ariadne summarize` shows it
  after the dead clicks.
- **Motion options are suggestions.** They come from the package's detector specs over the stored graph. They are
  ranked by impact × confidence, and presence is `not-checked` because stored data cannot show a class or a
  computed transition. They complement D22's motion grading, which measures motion that exists; these options
  name motion that is missing.
- **Compliance runs outside the crawl safety layers, and only when asked.** No crawl or default path runs it:
  only the explicit `ariadne judge` verb does, and `--no-compliance` turns it off. It renders the site signed out
  in its own headless Chromium. It sends GETs only, never fills or submits, never renders social platforms, and
  follows the site's legal links across domains. These are the tool's own rules (its SKILL.md). It is not legal
  advice.

## D24. The motion option catalogue and the offer (2026-12-28, epic motion-grading rev 4.1)

The owner asked (12/28) to pull the new dostal-tools motion and UI-judging work into Ariadne so it can suggest good
motion pieces on any product, with new options where a kind has few. Plan: design discussion 3.12, slice S9.

- **One public catalogue, pinned.** The option sets live in public dostal-tools, `motion-kit/catalogue/` (MIT),
  built into `catalogue.json` (kind `dostal-motion-catalogue`, schema 1) and tagged. Ariadne pins it by tag and
  commit (`configs/motion-catalogue.json`) and keeps a vendored copy only for tests. Fifteen core kinds hold at
  least ten options with a public demo each; extra kinds (toggles, search, counters, avatars, carousels, text
  effects) have no minimum.
- **Private transitions are named at runtime, never copied.** The eleven `@dostal/motion-transitions` transitions
  (dostal-tools-internal, private) have no entry in the public catalogue, neither code nor text. When the judge's
  pinned checkout is present, the offer adds them from that checkout beside the public options, with "spotted
  here" counts from `tools-judge.json`; they never count toward the ten.
- **One budget.** `motion-kit/budget.json` holds the rules and limits of Ariadne's UI motion guard as data, with a
  stable id per rule. An option's `budget.trips` names those ids. Ariadne tests that the limits are equal and that
  each label is true: every rule `motionBudget` finds in the option's CSS is in `trips`, and `trips` may add rules
  from the option's spec for motion a script drives (owner decision 2026-12-28, after review of dostal-tools #21).
- **History ranks; the person decides.** Each option keeps where it was offered, the panel's mean and whether it was
  picked, with `pickedBy` as a role ("owner"), never a name. The offer ranks by the user's own
  `house-defaults.yaml`, then picks elsewhere, then panel means, then liveliness. Only the user's own defaults are
  preselected; someone else's pick is a label.
- **Contracts.** Q7 `motion-picks.json` (kind `ariadne-motion-picks`) and Q8 `motion-offer.json` (kind
  `ariadne-motion-offer`), schema 1, strict readers, in `src/motion/`. An out-of-budget pick is marked
  `outsideBudget`; it becomes a named preference only when `motion-human-preference` (S6) lands. Until then D22's
  "there are no preferences" holds. `ariadne motion apply` writes public catalogue code only; a private pick is
  written as its package import and class names, never its code.
- **The offer does not wait for S2 to S6.** It needs a snapshot and the pinned catalogue. Motion measures
  (`motion.json`) and the panel are shown when present. Kinds the stored graph cannot show (cards, thumbnails,
  images, reveals, theme, toasts) are offered when the person names them. The live-only detectors (odometer, toast
  stack, checkmark draw, avatar fan) reach people through `motion-audit --url` in dostal-tools-internal; `ariadne
  judge` reads stored data and does not see them until it gains a live mode.
- **The house budget is the strict one.** The catalogue's labels use Ariadne's UI guard limits (320 ms, 4 px, no
  keyframes). motion-vocabulary keeps its wider advice for marketing pages and marks the difference.
- **The offer page's demos run outside the guarded UI.** The review UI's own chrome stays inside the UI motion
  guard. The demos play in a sandboxed frame served by a route outside `ui/` from the pinned catalogue, with one
  named exception in `test/ui-guard-exceptions.ts`.
  Built (motion-offer-page, 2026-12-31): the route is the demo host, `src/motion/demo-host.ts`, a second loopback
  listener inside the UI server process on its own origin (D8 amendment above); the named exception is
  `MOTION_DEMO_HOST`, checked by `test/ui-motion-demo-host-guard.test.ts`. Each frame shows one option (the embed
  view). Under reduced motion the frame shows the option's end state: `played` (its `play()` run once, focus moves
  and modal traps off), `forced` (a hover or focus option's hover and focus rules copied onto the target) or `rest`
  (press, change and scroll demos, and private demos, show their resting state). At the pin, 118 of the 179 options
  are played, 57 forced and 4 rest. A frame reports whether or not it is in view (Chromium runs no animation frames
  in an out-of-view cross-origin frame, so frame.js waits two frames or 100 ms). A private entry's frame is the
  package's one demo page at `#<entry id>`, in the private sandbox (D8 amendment).
- **The CTA check follows D23's order.** It is built in dostal-tools-internal (`scripts/ui/cta_check.mjs`,
  `dostal-cta-result` schema 1) and wired into `ariadne judge` as a third part of J1 (an added optional part).
  "More than one primary action" is not re-measured: the summary cites `measures.json` (PANT-3229).
