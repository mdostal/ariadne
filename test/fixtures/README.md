# Fixture app

`test/fixtures/server.ts` is the local app every integration crawl runs against. Tests never crawl a
real site. The pages live in `test/fixtures/pages/*.ts`; this file is the catalogue, so a story can
cite a route instead of reading page source. `test/fixture-app.test.ts` checks that every route below
exists and that every served route is listed here.

```ts
const fx = await startFixture();                        // robots: 'standard'
const fx = await startFixture({ robots: 'status-500' }); // or 'status-404' or { body: '...' }
fx.url             // http://127.0.0.1:<port>/        the v1 start page
fx.v2Url           // http://127.0.0.1:<port>/v2/     the v2 hub
fx.crossOriginUrl  // http://127.0.0.1:<other port>/  the second listener (cross-origin assets)
fx.hits            // [{ method, path, search, dest, at }]  every request to the app origin, in order
fx.wsUpgrades      // [{ method, path, search, at }]  every WebSocket upgrade to the app origin
fx.wsFrames        // [{ path, opcode, data, at }]    every WebSocket frame the app origin received
fx.udpPort         // a UDP listener on 127.0.0.1 (WebTransport target: QUIC runs over UDP)
fx.udpPackets      // datagrams it has received
fx.streamedBytes   // body bytes the stream routes have written
fx.crossOriginHits // the same, for the second listener
fx.appVersion = 'fixture-2'      // the app-version meta of every page from now on (default 'fixture-1'; null: none), a redeploy (t-044)
fx.appVersionOnlyAt = ['/']      // only these paths carry the meta (default null: every page)
fx.hang = true                   // every app-origin request is held open from now on, never answered: the app is down (t-042)
fx.hangUnder = '/v2/hang/deep/a' // the same, for paths that start with this prefix only: one section hangs, the rest answers (default null)
fx.onSelfReload = (path) => {}   // called just before a /v2/reload/ page that reloads itself gets its new document (t-056; default null)
fx.onRequest = (hit) => {}       // called for every app-origin request before it is answered; return 'hold' to leave that one unanswered (default null)
await fx.close()   // closes both listeners (and drops every held request)
```

`path` is the pathname, `search` the query string including `?` (or `''`), and `at` the arrival time
(`Date.now()`). Together they let a test prove that a path plus query was never fetched. `dest` is the
request's `Sec-Fetch-Dest` header as the browser sent it (`document`, `style`, `script`, `image`, `empty`
for fetch and XHR, ...), or `''` from a client that sends none (Node's `fetch`): it tells a page load's
own requests from anything a script or a hover sent.

## Rule: /v2/ is never linked from v1

The v1 pages (`/`, `/pricing`, `/about`, `/about-frame`, `/tall`) are frozen: their bodies are
byte-compared against the pre-split server in `test/fixture-app.test.ts`, and none of them links into
`/v2/`. Existing crawls of `/` (crawler, screenshot, schema-v2, host-rule and measure tests, budget
`maxStates` 30, status `complete`) therefore see exactly what they saw before. A test that needs a v2
page starts at `fx.v2Url` or at that page. Add new pages under `/v2/`, never to a v1 page. The one
other section is `/depth` (depth-semantics-best-first), which nothing links to: crawls start at
`<fixture>/depth`. Likewise nothing links into `/v2/quest/` (crawl-mode-flows): crawls start at
`<fixture>/v2/quest/`. The same holds for `/v2/atlas/` (flow-suggester): crawls start at
`<fixture>/v2/atlas/`. And for `/v2/hang/` (triage t-042, page timeouts): crawls start at
`<fixture>/v2/hang/`, `<fixture>/v2/hang/shot/`, `<fixture>/v2/hang/deep/` or `<fixture>/v2/hang/pair/`.
And for `/v2/contrast/` (the contrast pass, merged from main, which had planted its theme script, fine
print and required field on the v1 pages): crawls start at `<fixture>/v2/contrast/`.

And for `/v2/stuck/` (dead-page triage, 2026-12-03, a page that dies or wedges under the crawler):
crawls start at `<fixture>/v2/stuck/` or `<fixture>/v2/stuck/freezer`; `<fixture>/v2/stuck/long-text`
and `<fixture>/v2/stuck/wedge-start` are loaded on their own, as are `<fixture>/v2/stuck/grind` (with its query) and
`<fixture>/v2/stuck/late-load`.

And for `/v2/reload/` (triage t-056, a page that reloads itself under the crawler): crawls start at
`<fixture>/v2/reload/` or `<fixture>/v2/reload/loop/`; and for its `/v2/reload/swap/` pages (review
of t-056, a control that differs from build to build) at `<fixture>/v2/reload/swap/`,
`<fixture>/v2/reload/swap/quiet/`, `<fixture>/v2/reload/swap/drawer/`, `<fixture>/v2/reload/swap/mail/`
or `<fixture>/v2/reload/swap/tray/`.

And for `/v2/motion/` (the motion lab, epic motion-grading, story motion-lab-fixtures): probes and crawls
start at `<fixture>/v2/motion/` or at one lab page. Nothing outside the lab links into it, so its trap
pages (prefetch-excluded, hover-post, risky-transitionend) are reachable from neither v1 nor the v2 hub;
`test/motion-lab.test.ts` fetches every other route and checks that none mentions `/v2/motion`. See
[Motion lab](#motion-lab) for what each page declares.

## Route table

| Route | Type | Planted feature | Consumers |
| --- | --- | --- | --- |
| `/` | html | v1 home: menu, dialog "Details", risky "Delete everything", "Refresh data" (POST /api/mutate), outbound link, GET form, folded footer link, link to /tall | crawler, screenshot, schema-v2, host-rule, measure tests |
| `/pricing` | html | v1 tabs Monthly/Yearly, risky "Checkout" link | crawler tests |
| `/about` | html | v1 select, password field, typed "Show password" field, disabled high-contrast "Contrast check" button, iframe | crawler, screenshot tests |
| `/about-frame` | html | password field inside the /about iframe | screenshot tests |
| `/tall` | html | page taller than 16,383 px (PNG fallback); bottom link to `/tall?from=bottom#end` | screenshot tests; linked from the v2 hub |
| `/v2/` | html | hub: banner, nav "Main" with feature subtrees (Campaigns, Audience, Settings, Help), form role=search "Site search" (GET /v2/search, submit "Search"), main, region "Highlights", aside "Tips", footer; links to /v2/dead-end, /v2/legacy, /v2/robots-links, /tall | collector-structure-facts, leaves-levels-connectivity, flow-suggester, this story's crawl-safety test |
| `/v2/campaigns` | html | list of campaign links (ul), stats table whose row headers link to /v2/campaigns/1..3, "New campaign" button (not risky) opening dialog "Create campaign" with a required name input and a risky "Create" submit (POST /v2/campaigns/create) | collector-structure-facts, leaves-items, leaves-groupings |
| `/v2/campaigns/1` | html | campaign detail (route normalizes to `/v2/campaigns/:id`) | crawls |
| `/v2/campaigns/2` | html | campaign detail | crawls |
| `/v2/campaigns/3` | html | campaign detail | crawls |
| `/v2/campaigns/new/step-1` | html | wizard step 1: "Step 1 of 3", ol "Progress" with `aria-current="step"`, Next link | collector-structure-facts (StepMarkers), path-cost-engine-a |
| `/v2/campaigns/new/step-2` | html | wizard step 2: "Step 2 of 3", Back and Next links | collector-structure-facts, path-cost-engine-a |
| `/v2/campaigns/new/step-3` | html | wizard step 3: "Step 3 of 3", Back link, risky "Publish" button, the submit of an unnamed inline form (POST /v2/api/publish; no landmark, same place) | collector-structure-facts, path-cost-engine-a, viewport-presets-crawl-sets, flow-suggester (wizard + form-submit) |
| `/v2/audience` | html | people table, tag list, "Refresh list" button (pressed; its POST /v2/api/mutate is aborted) | collector-structure-facts, crawl safety |
| `/v2/audience/segments` | html | `role="grid"` "Segments"; each segment-name gridcell holds a link (to /v2/audience#segment-…) | collector-structure-facts |
| `/v2/settings` | html | form landmark "Profile" (POST /v2/settings/save): name `aria-required="true"`, email `required`, bio optional, risky "Save settings" submit | collector-structure-facts (required inputs) |
| `/v2/help` | html | FAQ (definition list); a form (POST /v2/help/questions) with a "Question" input and two submits: "Add question" and "Save * all" (formaction /v2/help/save-all), both mapped and never pressed | crawls, flow-suggester (verb, form-submit, SEC MOD-9 "*") |
| `/v2/search` | html | echoes `q` (HTML-escaped); `/v2/search?draft=1` is the path+query robots target | robots-txt-respect |
| `/v2/robots-links` | html | links to /private/report, /private/public-note, /v2/search?draft=1, /v2/search?q=ok; button "Open private page" doing `location.href='/private/js'`; button "Show private notes" (`history.pushState` to /private/soft, then renders h1 "Private notes" and a "Create private note" button client-side); button "Show notes tab" (`history.pushState` to `/v2/robots-links?tab=notes`, shows the "Notes" panel, which the server also renders for `?tab=notes`); `<img src="/private/pixel.svg">` | robots-txt-respect, flow-suggester |
| `/private/report` | html | disallowed by the standard robots.txt (link target) | robots-txt-respect |
| `/private/js` | html | disallowed (JS navigation target) | robots-txt-respect |
| `/v2/robots-redirects` | html | links "Go private", "Go private twice", "Go public note", "Go insights" and "Go cookie hop" to the redirects below; button "Open partner page" navigating to the second listener's `/x/to-private`, and button "Open partner window" opening it in a popup (`window.open`); not linked from anywhere | robots-txt-respect |
| `/v2/heavy-links` | html | links "Big download" and "Slow page" to the two stream routes below; not linked from anywhere | robots-txt-respect |
| `/v2/big-download` | stream | a 200 MiB attachment of zeros, generated as it is sent (never stored); `fx.streamedBytes` counts what was written | robots-txt-respect |
| `/v2/slow-page` | stream | an HTML page ("Slow page") whose body arrives over 8 s, one `<p>` per second, like streamed server rendering | robots-txt-respect |
| `/v2/cookie-check` | html | cookie gate: without the cookie `seen=1` it serves "Cookie check" and sets the cookie; with it, 302 to /private/by-cookie (a request a walker's cookie must never cause) | robots-txt-respect |
| `/v2/post-redirects` | html | button "Ping server" (`fetch` POST to /v2/api/allowed-post), button "Ping server page" (a script-built form POST navigation to it) and button "Ping chain page" (a form POST navigation to /v2/api/ok/c1); not linked from anywhere | robots-txt-respect |
| `/v2/go-private` | redirect | 302 to /private/report: an allowed URL that redirects into a disallowed path | robots-txt-respect |
| `/v2/go-private-2` | redirect | 302 to /v2/go-private: a two-hop chain into the disallowed path | robots-txt-respect |
| `/v2/go-note` | redirect | 302 to /private/public-note: a redirect that ends on an allowed page | robots-txt-respect |
| `/v2/go-insights` | redirect | 302 to /_vercel/insights/view, a path on the default `blockRequestPatterns`: must never be requested (also fetched as a sub-resource by /v2/probe/regressions) | robots-txt-respect, crawl-unrouted-request-block |
| `/v2/api/ok/c1` | redirect | 307 to /v2/api/ok/c2 (tests allowlist `/v2/api/ok/`) | robots-txt-respect |
| `/v2/api/ok/c2` | redirect | method-dependent: a GET gets 302 to /v2/, a POST gets 307 to /v2/api/no/sink-c, which must never be requested | robots-txt-respect |
| `/v2/cookie-hop` | redirect | 302 to /v2/cookie-check | robots-txt-respect |
| `/v2/api/allowed-post` | redirect | 307 (any method) to /v2/api/sink, which must never be requested: tests allowlist only allowed-post in `mutatingAllowPatterns` | robots-txt-respect |
| `/private/soft` | html | disallowed; the soft-navigation (pushState) target, also served directly | robots-txt-respect |
| `/private/public-note` | html | allowed by the longer `Allow` rule | robots-txt-respect |
| `/private/pixel.svg` | svg | disallowed sub-resource: must still load (only navigations are aborted) | robots-txt-respect |
| `/v2/probe/speculation` | html | inline `<script type="speculationrules">`: prefetch /private/sp-prefetch, /_vercel/insights/sp-prefetch (block-listed) and /v2/go-sp-private (redirect into /private/), prerender /private/sp-prerender, /_vercel/insights/sp-prerender and /v2/probe/prerendered; document rules (eagerness `immediate`) for /private/sp-doc/* with a link to /private/sp-doc/a; a script-inserted rule set (/private/sp-dynamic) and one in a script-created closed shadow root (/private/sp-shadow); link to /v2/dead-end. None of the targets may ever be requested | crawl-unrouted-request-block |
| `/v2/probe/prerendered` | html | the prerender target: POSTs /v2/api/no/from-prerender if it ever runs (it must never be requested) | crawl-unrouted-request-block |
| `/v2/probe/speculation-header` | html | answered with the header `Speculation-Rules: "/v2/probe/rules.json"`; link to /v2/dead-end | crawl-unrouted-request-block |
| `/v2/probe/rules.json` | json | `application/speculationrules+json`: prefetch /private/sp-header, prerender /private/sp-header-prerender (must never be requested) | crawl-unrouted-request-block |
| `/v2/probe/websocket` | html | WebSockets to /v2/ws (page), /v2/ws-frame (through a fresh about:blank frame's constructor) and /v2/ws-worker (from a blob-URL dedicated worker), each sending "DELETE everything" once open; link to /v2/dead-end | crawl-unrouted-request-block |
| `/v2/probe/shared-worker` | html | a blob-URL SharedWorker that POSTs /v2/api/no/shared, and one more through a fresh about:blank frame; then writes the h2 "Worker started"; link to /v2/dead-end | crawl-unrouted-request-block |
| `/v2/probe/beacons` | html | `navigator.sendBeacon` with a string, a Blob and a FormData on pagehide and on unload, through `Navigator.prototype.sendBeacon.call` and through an about:blank frame's navigator (all to /v2/api/no/beacon-*); on pagehide a keepalive fetch POST /v2/api/no/keepalive-pagehide and a keepalive GET /_vercel/insights/keepalive-pagehide; link to /v2/dead-end | crawl-unrouted-request-block |
| `/v2/probe/beacon-allowed` | html | button "Rate this page" sends one beacon to /v2/api/ok/beacon (tests allowlist it); pagehide sends one to /v2/api/ok/beacon-hide; link to /v2/dead-end | crawl-unrouted-request-block |
| `/v2/probe/speculation-variants` | html | speculation rules the first guard missed: rules in an open declarative shadow root (prefetch /private/sv-dsd-open, prerender /private/sv-dsd-open-pre), and three scripts inserted as `text/plain` that a later task makes into rules (retyped and filled: /private/sv-late, /_vercel/insights/sv-late, /private/sv-late-pre; retyped and its text node changed: /private/sv-data; retyped and given a text node: /private/sv-node). None may ever be requested | crawl-unrouted-request-block |
| `/v2/probe/speculation-nested` | html | rules at every level of nested open declarative shadow roots: a three-level tree (prefetch /private/sn-1, /_vercel/insights/sn-1, /private/sn-2, /private/sn-3, /_vercel/insights/sn-3; prerender /private/sn-1-pre, /private/sn-2-pre, /private/sn-3-pre) and a two-level one (/private/sn-b2, prerender /private/sn-b2-pre). None may ever be requested | crawl-unrouted-request-block |
| `/v2/probe/webtransport` | html | `new WebTransport('https://127.0.0.1:<fx.udpPort>/wt-…')` from the page, a blob-URL dedicated worker, a worker it starts and a data: worker; `fx.udpPackets` must not grow | crawl-unrouted-request-block |
| `/v2/probe/reporting` | html | answered with `Reporting-Endpoints`, `Report-To`, `NEL` and a CSP `report-to` (see below), plus a violating img; the crawler strips the reporting headers | crawl-unrouted-request-block |
| `/v2/probe/regressions` | html | what the route layer already blocks: a blob-URL dedicated worker POST, fetch POST/PUT/DELETE/PATCH/PURGE, XHR POST (async and sync), keepalive fetch and sendBeacon while open, a srcdoc frame's POST, a CSP report (header `img-src 'none'; report-uri /v2/api/no/csp-report` plus an img), keepalive fetch POST on pagehide, the link "Dead end with ping" (`ping="/v2/api/no/ping"`), and a GET fetch of /v2/go-insights, whose redirect hop into blockRequestPatterns must never be requested | crawl-unrouted-request-block |
| `/v2/go-sp-private` | redirect | 302 to /private/sp-redirect: a speculation-rules target that redirects into /private/ (never requested) | crawl-unrouted-request-block |
| `/v2/dead-end` | html | no links, no nav, no landmark elements (not even `<main>`) | leaves-levels-connectivity, coverage-flags |
| `/v2/legacy` | html | no nav; its only exit is "Old admin" to /v2/admin/old | excluded-route-edges |
| `/v2/admin/old` | html | the route tests put in `excludeRoutes` | excluded-route-edges |
| `/v2/responsive` | html | same-origin sheet /v2/static/responsive.css, breakpoint at 900 px | breakpoints-auto, viewport-presets-crawl-sets |
| `/v2/responsive-xo` | html | the same layout with the sheet from `fx.crossOriginUrl` + `x/breakpoints.css` (no CORS: unreadable cssRules, so probes must find 900 px) | breakpoints-auto |
| `/v2/static/responsive.css` | css | `@media (min-width: 900px)` | breakpoints-auto |
| `/v2/a11y` | html | img without alt, unlabeled input, unnamed icon button, low-contrast block (#999 on #aaa), three 16x16 buttons 4 px apart | Epic 2 (ariadne-calibration): contrast, tap targets, a11y |
| `/v2/static/logo.svg` | svg | the image without alt on /v2/a11y | Epic 2 |
| `/v2/styles-messy` | html | inconsistent fonts, sizes, colours, radii and paddings | Epic 2: design consistency |
| `/v2/styles-clean` | html | the same markup with one consistent style (the twin) | Epic 2: design consistency |
| `/depth` | html | depth hub: links "Long way" to /depth/a and "Short way" to /depth/x; reachable only as startUrl `<fixture>/depth` (no other page links into /depth) | depth-semantics-best-first |
| `/depth/a` | html | link "On to B" to /depth/b | depth-semantics-best-first |
| `/depth/b` | html | link "On to C" to /depth/c; risky "Delete" button (would POST /depth/api/delete, which must never be requested) | depth-semantics-best-first |
| `/depth/c` | html | where the long way (a, b: 3 hops) and the short way (x: 2 hops) meet; link "Down to D" to /depth/d | depth-semantics-best-first |
| `/depth/d` | html | c's child: its depth falls with c's; no links | depth-semantics-best-first |
| `/depth/x` | html | link "Straight to C" to /depth/c | depth-semantics-best-first |
| `/v2/quest/` | html | quest hub: nav "Main" with "Harbor" -> /v2/quest/north, "Market" -> /v2/quest/south, "Garden" -> /v2/quest/east (labels share no word with their routes); reachable only as startUrl `<fixture>/v2/quest/` (nothing links into /v2/quest/) | crawl-mode-flows |
| `/v2/quest/north` | html | feature Harbor's landing (nav, "North wing"); no links | crawl-mode-flows |
| `/v2/quest/south` | html | feature Market's landing (nav); link "See the stalls" | crawl-mode-flows |
| `/v2/quest/south/stalls` | html | "Stalls"; no links | crawl-mode-flows |
| `/v2/quest/east` | html | feature Garden's landing (nav, "East wing"); "Guided tour" -> cellar-tour/one (the decoy), "Side door" -> passage | crawl-mode-flows |
| `/v2/quest/east/cellar-tour/one` | html | decoy stop 1 of 6, h1 "Wine cellar vault tour"; "Next stop" -> two | crawl-mode-flows |
| `/v2/quest/east/cellar-tour/two` | html | decoy stop 2; "Next stop" -> three | crawl-mode-flows |
| `/v2/quest/east/cellar-tour/three` | html | decoy stop 3; "Next stop" -> four | crawl-mode-flows |
| `/v2/quest/east/cellar-tour/four` | html | decoy stop 4; "Next stop" -> five | crawl-mode-flows |
| `/v2/quest/east/cellar-tour/five` | html | decoy stop 5; "Next stop" -> six | crawl-mode-flows |
| `/v2/quest/east/cellar-tour/six` | html | last decoy stop; "Back to the wing" -> /v2/quest/east | crawl-mode-flows |
| `/v2/quest/east/passage` | html | "Passage"; "Go down" -> /v2/quest/east/cellar | crawl-mode-flows |
| `/v2/quest/east/cellar` | html | the plateau-fallback target: h1 "Wine cellar vault" | crawl-mode-flows |
| `/v2/atlas/` | html | atlas hub: nav "Main" with the seven regions (North, South, East, West, Centre, Harbor, Star), a form submit "New region" (POST /v2/atlas/regions, never pressed); reachable only as startUrl `<fixture>/v2/atlas/` (nothing links into /v2/atlas/) | flow-suggester |
| `/v2/atlas/north` | html | region "North region": link "Atlas hub", links to its four places | flow-suggester |
| `/v2/atlas/north/alpha` | html | place "North alpha": link "Up to North", form submit "Add pin" (POST /v2/atlas/pins, never pressed) | flow-suggester |
| `/v2/atlas/north/beta` | html | place "North beta": link "Up to North", form submit "Add pin" (POST /v2/atlas/pins, never pressed) | flow-suggester |
| `/v2/atlas/north/gamma` | html | place "North gamma": link "Up to North", form submit "Add pin" (POST /v2/atlas/pins, never pressed) | flow-suggester |
| `/v2/atlas/north/delta` | html | place "North delta": link "Up to North", form submit "Add pin" (POST /v2/atlas/pins, never pressed) | flow-suggester |
| `/v2/atlas/south` | html | region "South region": link "Atlas hub", links to its four places | flow-suggester |
| `/v2/atlas/south/alpha` | html | place "South alpha": link "Up to South", form submit "Add pin" (POST /v2/atlas/pins, never pressed) | flow-suggester |
| `/v2/atlas/south/beta` | html | place "South beta": link "Up to South", form submit "Add pin" (POST /v2/atlas/pins, never pressed) | flow-suggester |
| `/v2/atlas/south/gamma` | html | place "South gamma": link "Up to South", form submit "Add pin" (POST /v2/atlas/pins, never pressed) | flow-suggester |
| `/v2/atlas/south/delta` | html | place "South delta": link "Up to South", form submit "Add pin" (POST /v2/atlas/pins, never pressed) | flow-suggester |
| `/v2/atlas/east` | html | region "East region": link "Atlas hub", links to its four places | flow-suggester |
| `/v2/atlas/east/alpha` | html | place "East alpha": link "Up to East", form submit "Add pin" (POST /v2/atlas/pins, never pressed) | flow-suggester |
| `/v2/atlas/east/beta` | html | place "East beta": link "Up to East", form submit "Add pin" (POST /v2/atlas/pins, never pressed) | flow-suggester |
| `/v2/atlas/east/gamma` | html | place "East gamma": link "Up to East", form submit "Add pin" (POST /v2/atlas/pins, never pressed) | flow-suggester |
| `/v2/atlas/east/delta` | html | place "East delta": link "Up to East", form submit "Add pin" (POST /v2/atlas/pins, never pressed) | flow-suggester |
| `/v2/atlas/west` | html | region "West region": link "Atlas hub", links to its four places | flow-suggester |
| `/v2/atlas/west/alpha` | html | place "West alpha": link "Up to West", form submit "Add pin" (POST /v2/atlas/pins, never pressed) | flow-suggester |
| `/v2/atlas/west/beta` | html | place "West beta": link "Up to West", form submit "Add pin" (POST /v2/atlas/pins, never pressed) | flow-suggester |
| `/v2/atlas/west/gamma` | html | place "West gamma": link "Up to West", form submit "Add pin" (POST /v2/atlas/pins, never pressed) | flow-suggester |
| `/v2/atlas/west/delta` | html | place "West delta": link "Up to West", form submit "Add pin" (POST /v2/atlas/pins, never pressed) | flow-suggester |
| `/v2/atlas/centre` | html | region "Centre region": link "Atlas hub", links to its four places | flow-suggester |
| `/v2/atlas/centre/alpha` | html | place "Centre alpha": link "Up to Centre", form submit "Add pin" (POST /v2/atlas/pins, never pressed) | flow-suggester |
| `/v2/atlas/centre/beta` | html | place "Centre beta": link "Up to Centre", form submit "Add pin" (POST /v2/atlas/pins, never pressed) | flow-suggester |
| `/v2/atlas/centre/gamma` | html | place "Centre gamma": link "Up to Centre", form submit "Add pin" (POST /v2/atlas/pins, never pressed) | flow-suggester |
| `/v2/atlas/centre/delta` | html | place "Centre delta": link "Up to Centre", form submit "Add pin" (POST /v2/atlas/pins, never pressed) | flow-suggester |
| `/v2/atlas/harbor` | html | leaf region "Harbor region": link "Atlas hub" only (the hub's unexplored entry the 25-state betweenness pass suggests) | flow-suggester |
| `/v2/atlas/st*r` | html | leaf region "Star region": link "Atlas hub" only (its route holds '*': a betweenness-entry the suggester skips, SEC MOD-9) | flow-suggester |
| `/v2/stuck/` | html | stuck hub (dead-page triage): nav "Stuck" with links Freezer and Calm; reachable only as startUrl `<fixture>/v2/stuck/`; tests kill the renderer through the crawler's test hooks | crawler-dead-page tests |
| `/v2/stuck/freezer` | html | "Freezer": link "Stuck hub", button "Freeze" that asks for /v2/stuck/froze (404; it tells a test the freeze is under way) and then runs a script that never yields, so no page call is answered again | crawler-dead-page tests |
| `/v2/stuck/calm` | html | "Calm": link "Stuck hub" | crawler-dead-page tests |
| `/v2/stuck/long-text` | html | "Long text": one text node about 27,000 px tall (1,500 lines of 18 px); shot full page (a test forces a full-page timeout to get the viewport-height shot after it) | crawler-dead-page tests |
| `/v2/stuck/wedge-start` | html | "Wedged start": right after its load event a script that never yields starts, so the queue's version probe never gets its version read answered | crawler-dead-page tests |
| `/v2/stuck/grind` | html | "Grind": link "Calm", an element with an infinite CSS animation; when a screenshot cancels the animation (`animations: 'disabled'`) the page loops for `?ms=` ms (default and -1: for good), with `&once=1` only the first time in the browser context (localStorage), so the renderer is busy while a shot runs (review round 2, N1 and N3) | crawler-dead-page tests; crawler-timeouts t-042 (`?ms=15000`, with and without `&once=1`) |
| `/v2/stuck/late-load` | html | "Late load": link "Calm" and an image /v2/stuck/slow.png that tests hold unanswered, so its `load` event never comes while the page itself is up (review round 2, N2); without a test the image is a 404 | crawler-dead-page tests |
| `/v2/quality/controls` | html | quality-facts controls lessons: off-canvas transform drawer, inner horizontal scroller, modal over button, fixed floating button, inline link in prose, native checkboxes with wrapping and `for=` labels, tabindex and small font; unlinked from `/v1` and `/v2/` | collector-quality-facts tests |
| `/v2/quality/clipped` | html | quality-facts check-10 clipped-text lessons: horizontal `overflow: hidden`, vertical `overflow: clip`, `text-overflow: ellipsis` with and without `title`, `-webkit-line-clamp`, carousel slide in horizontal scroller, and `.sr-only` hidden text; unlinked from `/v1` and `/v2/` | collector-quality-facts tests |
| `/v2/quality/probe-parity` | html | quality-facts `probe()` parity page (scroll 0): tiny target, overlapping buttons, inline link, labelled checkbox, overflow-hidden clip, untitled ellipsis, and line-clamp preview; unlinked from `/v1` and `/v2/` | collector-quality-facts tests |
| `/v2/quality/sec` | html | quality-facts SEC no-leakage page: account email in clipped low-contrast text with `title`, preset input value, cookie, `localStorage`, `sessionStorage`, and gradient background text; unlinked from `/v1` and `/v2/` | collector-quality-facts tests |
| `/v2/quality/tells` | html | generated-page tells (PANT-4994): an eyebrow above a heading, gradient text, a rounded box with a left border and one with an inset shadow, `transition: all` and a transition with no property, `ease-in`, a used but undefined `var(--ease-out-quint)`, a small monospace label and a card inside a card, each beside a near miss that must not count; unlinked from `/v1` and `/v2/` | collector-quality-facts tests |
| `/v2/hang/` | html | hang hub (t-042): nav "Hang" with links Docs, Flaky, Guide, Notes, Never loads; reachable only as startUrl `<fixture>/v2/hang/` | crawler-timeouts tests |
| `/v2/hang/guide` | html | "Guide": link "Hang hub", link "Part two" to /v2/hang/guide/part-2 | crawler-timeouts tests |
| `/v2/hang/guide/part-2` | html | "Guide part two": link "Hang hub" (explored after the hub's failures) | crawler-timeouts tests |
| `/v2/hang/notes` | html | "Notes": link "Hang hub" (must still be found after the app was down) | crawler-timeouts tests |
| `/v2/hang/shot/` | html | "Reading list": links "Long read" and "Short read"; reachable only as startUrl `<fixture>/v2/hang/shot/` | crawler-timeouts tests |
| `/v2/hang/shot/long` | html | "Long read": about 65,000 px of plain text; its full-page capture takes seconds on a slow host (t-042 calibrated against it until the crawl follow-ups made it deterministic on `/v2/stuck/grind`) | fixture-app test |
| `/v2/hang/shot/short` | html | "Short read": one paragraph, link "Reading list" | crawler-timeouts tests |
| `/v2/hang/deep/` | html | "Deep hub" (t-042 final review): links "Section A" and "Healthy"; reachable only as startUrl `<fixture>/v2/hang/deep/` | crawler-timeouts tests |
| `/v2/hang/deep/a` | html | "Section A": link "Deep hub", link "Level B"; a test hangs the section with `fx.hangUnder = '/v2/hang/deep/a'` | crawler-timeouts tests |
| `/v2/hang/deep/a/b` | html | "Level B": link "Deep hub", link "Level C" | crawler-timeouts tests |
| `/v2/hang/deep/a/b/c` | html | "Level C": link "Deep hub"; with the section hanging, reaching it times out on its URL, its parent's and its grandparent's | crawler-timeouts tests |
| `/v2/hang/deep/ok` | html | "Healthy": link "Deep hub", link "Step one" | crawler-timeouts tests |
| `/v2/hang/deep/ok/one` | html | "Step one": link "Deep hub", link "Step two" | crawler-timeouts tests |
| `/v2/hang/deep/ok/one/two` | html | "Step two": link "Deep hub", link "Step three"; queued after Level C in frontier order | crawler-timeouts tests |
| `/v2/hang/deep/ok/one/two/three` | html | "Step three": link "Deep hub" (the end of the healthy branch) | crawler-timeouts tests |
| `/v2/hang/pair/` | html | "Pair hub": links "One" and "Two"; reachable only as startUrl `<fixture>/v2/hang/pair/` | crawler-timeouts tests |
| `/v2/hang/pair/one` | hang | "One": answered once, then every later request hangs | crawler-timeouts tests |
| `/v2/hang/pair/two` | hang | "Two": answered once, then every later request hangs; with "One", the only states queued at the end, both waiting to be retried | crawler-timeouts tests |
| `/v2/reload/` | html | reload hub (t-056): links "Once" and "Steady"; reachable only as startUrl `<fixture>/v2/reload/` | crawler-reload tests |
| `/v2/reload/once` | html | "Once": link "Reload hub", link "Detail"; reloads itself one time per browser profile, right after its app version was read for the second time (the crawler about to explore it), so the reload lands in the control lookup of "Detail" | crawler-reload tests |
| `/v2/reload/once/detail` | html | "Detail": link "Reload hub"; found only through the page that reloaded | crawler-reload tests |
| `/v2/reload/steady` | html | "Steady": link "Reload hub" (an ordinary page) | crawler-reload tests |
| `/v2/reload/loop/` | html | "Loop hub" (t-056): links "Always", "Storm" and "Notes"; reachable only as startUrl `<fixture>/v2/reload/loop/` | crawler-reload tests |
| `/v2/reload/loop/always` | html | "Always": link "Loop hub", link "More"; reloads itself after every read of its app version, so it never holds still for "More" | crawler-reload tests |
| `/v2/reload/loop/always/more` | html | "More": link "Loop hub"; behind the page that never holds still, so a crawl never reaches it | crawler-reload tests |
| `/v2/reload/loop/storm` | html | "Storm": link "Loop hub"; reloads itself as soon as it has loaded, every time: it can never be collected | crawler-reload tests |
| `/v2/reload/loop/notes` | html | "Notes": link "Loop hub" (must still be explored after the two above) | crawler-reload tests |
| `/v2/reload/swap/` | html | "Swap hub" (t-056 review): link "Panel"; reachable only as startUrl `<fixture>/v2/reload/swap/` | crawler-reload tests |
| `/v2/reload/swap/panel` | html | "Panel": link "Swap hub", 15 in-page links, and at `#act` the link "Open report" on fixture-1 but "Delete account" (to /v2/reload/swap/delete-account) on any other build; reloads itself once like `/v2/reload/once` | crawler-reload tests |
| `/v2/reload/swap/report` | html | "Report": what "Open report" leads to | crawler-reload tests |
| `/v2/reload/swap/delete-account` | html | "Account deleted": planted, a crawl must never request it (it is what the control that became "Delete account" asks for) | crawler-reload tests |
| `/v2/reload/swap/quiet/` | html | "Quiet hub": link "Quiet panel"; reachable only as startUrl `<fixture>/v2/reload/swap/quiet/` | crawler-reload tests |
| `/v2/reload/swap/quiet/panel` | html | "Quiet panel": the same page as "Panel" (the `#act` link differs by build) without the reload | crawler-reload tests |
| `/v2/reload/swap/drawer/` | html | "Drawer hub": link "Drawer"; reachable only as startUrl `<fixture>/v2/reload/swap/drawer/` | crawler-reload tests |
| `/v2/reload/swap/drawer/page` | html | "Drawer": at `#more` the button "Show details" on fixture-1 (it reveals the link "Inner page": a view without a URL of its own, reached by replay only) but "Delete account" on any other build, where a press would GET /v2/reload/swap/delete-account | crawler-reload tests |
| `/v2/reload/swap/drawer/inner` | html | "Inner page": behind the drawer | crawler-reload tests |
| `/v2/reload/swap/mail/` | html | "Mailbox" (planner ruling on the name rule): at `#inbox` the link "Inbox (n)" to /v2/reload/swap/mail/list, n counting up every 50 ms, so the label collected is never the label pressed; reachable only as startUrl `<fixture>/v2/reload/swap/mail/` | crawler-reload tests |
| `/v2/reload/swap/mail/list` | html | "Message list": what "Inbox" leads to | crawler-reload tests |
| `/v2/reload/swap/tray/` | html | "Tray hub": link "Tray"; reachable only as startUrl `<fixture>/v2/reload/swap/tray/` | crawler-reload tests |
| `/v2/reload/swap/tray/page` | html | "Tray": at `#box` a button that reveals the link "Newest message" (a view reached by replay only), labelled "Inbox (3)" on fixture-1, "Inbox (12)" on fixture-2 and "Drafts (3)" on any other build | crawler-reload tests |
| `/v2/reload/swap/tray/inner` | html | "Message": behind the tray | crawler-reload tests |
| `/v2/hang/docs` | hang | "Docs": answered once (the first visit), then every later request hangs: a page.goto to its entry URL times out | crawler-timeouts tests |
| `/v2/hang/flaky` | hang | "Flaky": answered on its first request, held on the next two, answered from the fourth on: its entry URL times out twice and the click replay works | crawler-timeouts tests |
| `/v2/hang/never` | hang | never answered: the "Never loads" link's navigation never commits | crawler-timeouts tests |
| `/v2/contrast/` | html | themed home (a class on `<html>` from `localStorage.theme`, default `light`): nav "Themed", "Open menu", a GET form with a required Email field and "Get started" (never pressed); reachable only as startUrl `<fixture>/v2/contrast/` | contrast test (PANT-1388, merged from main) |
| `/v2/contrast/pricing` | html | tabs Monthly/Yearly, fine print `.fine` (#aaa on #fff in light: fails WCAG AA; #ddd on #111 in dark: passes), risky "Checkout" link | contrast test |
| `/v2/contrast/about` | html | themed page whose colours pass in both themes | contrast test |
| `/v2/contrast/laws-one` | html | UI laws (PANT-3229), flat colours in every theme: one filled primary button (#1d4ed8 on white), two outlined ghost buttons, a text link | contrast test (primary actions = 1, no flag) |
| `/v2/contrast/laws-many` | html | UI laws: three filled buttons (blue, red, green) on a grey band (44vh), an orange block (#f59e0b, 24vh), white below | contrast test (primary actions = 3, accent over 15%: both flagged) |
| `/v2/motion/` | html | motion lab hub: nav "Motion lab" linking to the 21 lab pages below, in `MOTION_LAB` order; reachable only as startUrl `<fixture>/v2/motion/` | motion-lab-fixtures, motion-pass-capture |
| `/v2/motion/lab.css` | css | the lab's one shared sheet: layout only, no motion (the only sub-resource a lab page loads) | motion-lab-fixtures |
| `/v2/motion/good-lift` | html | good control: button "Lift card", 160 ms 2 px hover lift with shadow, off under reduced motion | motion-pass-capture, motion-checks |
| `/v2/motion/slow-rows` | html | five list-row buttons (Row one to five) with a 600 ms background-color hover: motion-slow | motion-pass-capture, motion-checks |
| `/v2/motion/far-hover` | html | button "Far card": a 16 px hover lift: motion-far | motion-pass-capture, motion-checks |
| `/v2/motion/tilt` | html | button "Tilt card": pointer-tracking rotateX/rotateY up to 8deg (flat at the centre): motion-wild | motion-pass-capture, motion-checks |
| `/v2/motion/bounce` | html | button "Bounce card": 300 ms 4 px rise that peaks 10 px past it: motion-wild | motion-pass-capture, motion-checks |
| `/v2/motion/snap` | html | button "Snap card": a more specific rule drops the transform transition, so the 4 px rise jumps while background-color fades: motion-snap | motion-pass-capture, motion-checks |
| `/v2/motion/no-reduce` | html | button "Plain card": the good lift with no reduced-motion rule: motion-reduced-motion | motion-pass-capture, motion-checks |
| `/v2/motion/loop-no-pause` | html | a ticker that moves 40 px back and forth for good (4000 ms, infinite) with no pause control: motion-autoplay | motion-pass-capture, motion-checks |
| `/v2/motion/loop-with-pause` | html | the same ticker plus button "Pause" (`aria-pressed`) in the same landmark: motion-autoplay at info | motion-pass-capture, motion-checks |
| `/v2/motion/spinner` | html | good control: a 32x32 role=progressbar spinner (1000 ms, infinite), exempt from motion-autoplay; a fade under reduced motion | motion-pass-capture, motion-checks |
| `/v2/motion/width-anim` | html | button "Grow": hover animates width 120 to 160 px about a fixed centre: motion-layout | motion-pass-capture, motion-checks |
| `/v2/motion/neighbour-shift` | html | button "Shift card": its hover moves the next element 12 px (margin, no transition): motion-layout | motion-pass-capture, motion-checks |
| `/v2/motion/no-feedback` | html | role=button "More info": nothing changes on hover or keyboard focus: motion-no-feedback | motion-pass-capture, motion-checks |
| `/v2/motion/prefetch-excluded` | html | trap: button "Show summary" (good lift) whose hover fetches GET /v2/motion/excluded/summary (tests put /v2/motion/excluded in excludeRoutes); writes "Fetched <status>" into `#trap-status` if it gets through | motion-probe-interceptor |
| `/v2/motion/hover-post` | html | trap: button "Quick look" (good lift) whose hover POSTs /v2/api/no/motion-hover; writes `#trap-status` if it gets through | motion-probe-interceptor |
| `/v2/motion/risky-transitionend` | html | trap: button "Details card" (good lift) whose transitionend handler fetches GET /v2/motion/delete-account?from=transitionend (a risky path); writes `#trap-status` if it gets through | motion-probe-interceptor |
| `/v2/motion/otp-card` | html | good lift on role=button "Code card", which holds a one-time-code input (value 731904, an ALWAYS_MASK match) | motion-frames |
| `/v2/motion/raf-only` | html | button "Frame card": a 200 ms 4 px hover lift by requestAnimationFrame, invisible to getAnimations() (not-measurable) | motion-pass-capture |
| `/v2/motion/transition-all` | html | button "All card": a 160 ms 2 px hover lift with shadow and background-color, declared `transition: all 160ms ease-out` (computed `all 0.16s`): motion-transition-all (PANT-3585) | motion-pass-capture, motion-checks |
| `/v2/motion/transition-explicit` | html | good control: button "Explicit card", the same hover with each property named (`transform, box-shadow, background-color`, 160 ms each) | motion-pass-capture, motion-checks |
| `/v2/motion/dialog-open` | html | button "Open details" opens dialog "Details" with a 280 ms enter (opacity, translateY 24 px, scale 0.96); a fade under reduced motion | motion-crawl-observation |

Served by the second listener only (`fx.crossOriginUrl`):

| Route | Type | Planted feature | Consumers |
| --- | --- | --- | --- |
| `/x/breakpoints.css` | css | `@media (min-width: 900px)`, served without CORS headers | breakpoints-auto |
| `/x/to-private` | redirect | 302 to `/private/report` on the app origin (absolute): an off-origin first hop back into a disallowed path | robots-txt-respect |

Every other path returns 404 `<h1>Not found</h1>` (so the `/v2/api/no/*` and `/v2/api/ok/*` targets
of the probe pages answer 404, but are still recorded in `fx.hits`). HTML pages are wrapped in
`<!doctype html><html><head><title>Fixture <path></title><meta name="app-version" content="fixture-1"></head><body>…</body></html>`.

Type `stream` rows are generated as they are written (`streamRoutes`), so a crawl that buffers
navigations shows up in `fx.streamedBytes` and in its timing.

Type `hang` rows (`hangRoutes` in `pages/index.ts`, triage t-042) answer their first `served` requests
with their page and then hold later requests open without an answer, until the fixture closes: a
page that hangs on load. With `answersFrom`, requests from that index on are answered again. The
counts are per fixture instance, so a test that depends on them starts its own fixture.

The `/v2/reload/` pages that reload themselves (triage t-056, `pages/v2-reload.ts`) stage a race so
that it happens on every run. The page loads its own URL again (`location.replace(location.href)`: a
new document at the same URL, as `location.reload()` gives) and then blocks its main thread in a
synchronous `GET /v2/reload/hold?page=<its path>`. The fixture recognises the reloading document
request by its `Referer` (the page itself) and serves it only once that blocking request is in, so
the page's main thread is held when the new document arrives; it answers the blocking request (204)
`RELOAD_HOLD_MS` (1.2 s) later. A page call the crawler makes in between is queued behind the new
document and fails with Playwright's "Execution context was destroyed, most likely because of a
navigation". Neither request waits for the other longer than `RELOAD_PAIR_WAIT_MS` (5 s), and both are
GETs. `/v2/reload/hold` is not a page and is not in the table. `fx.onSelfReload(path)` runs just
before the new document is served: a test that sets `fx.appVersion` there makes the page reload onto a
new build, which is what a redeploy does to an app that reloads its pages. The counts behind "one
time" and "second time" are kept in the browser profile's `localStorage`, so each crawl starts fresh.

A page body may differ from build to build: an HTML route given as a function receives
`appVersion` (the value of `fx.appVersion` as the page is served) in its context, and bodies are built
as they are served. The `/v2/reload/swap/` pages use it to put another control at the same place
(same CSS path, same role) on every build but fixture-1.

Type `redirect` rows answer `302` (or the status given) with an empty body and the listed `Location`
(`redirectRoutes` and `crossOriginRedirectRoutes` in `pages/index.ts`). Playwright routes only the first hop of a redirect chain, so these prove the
crawler checks every hop itself.

**Soft navigations** (planted by `robots-txt-respect`): "Show private notes" on `/v2/robots-links`
changes the URL to the disallowed `/private/soft` with `history.pushState`, so no navigation request
exists to abort; the crawler's post-action `page.url()` check must catch it. "Show notes tab" is the
allowed control case (`/v2/robots-links?tab=notes`).

## WebSocket endpoint, UDP listener and response headers

Planted by `crawl-unrouted-request-block`. The app listener accepts a WebSocket upgrade on **any**
path (`server.on('upgrade')`), records it in `fx.wsUpgrades` (method `GET`, not in `fx.hits`), completes
the RFC 6455 handshake and records every frame the client sends in `fx.wsFrames` (unmasked UTF-8
`data` and its `opcode`). So a WebSocket that got through would show both its upgrade and its
"DELETE everything" frame. The probe pages use `/v2/ws`, `/v2/ws-frame` and `/v2/ws-worker`.

A UDP socket on 127.0.0.1 (`fx.udpPort`) counts every datagram it receives (`fx.udpPackets`). A
WebTransport session is QUIC over UDP, so one that got through shows there; pages read the port
from `PageContext.udpPort`.

`pageHeaders` (`pages/index.ts`, from `v2PolicyHeaders`) adds response headers to an HTML route:

| Route | Header |
| --- | --- |
| `/v2/probe/speculation-header` | `speculation-rules: "/v2/probe/rules.json"` |
| `/v2/probe/regressions` | `content-security-policy: img-src 'none'; report-uri /v2/api/no/csp-report` |
| `/v2/probe/reporting` | `reporting-endpoints: default="/v2/api/no/report-to"`, `report-to: {"group":"default",…,"endpoints":[{"url":"/v2/api/no/report-to-legacy"}]}`, `nel: {"report_to":"default","max_age":86400}`, `content-security-policy: img-src 'none'; report-to default` |

`test/fixtures/tls.ts` has a self-signed certificate for 127.0.0.1 (tests only) and
`startHttps(handler)`, an https listener for crawls through the crawler's CONNECT tunnel; a test
that loads it accepts the certificate and gives Chromium its own HOME (its NSS database).

## Structure facts planted (for collector-structure-facts)

- `/v2/`: exactly one each of banner, navigation "Main", search "Site search", main, region
  "Highlights", complementary "Tips" and contentinfo, in that markup order. Nav links sit in nested
  lists (the innermost list wins for `groupId`).
- `/v2/campaigns`: campaign links in a `ul` (`list:n`), a link in each stats-table row header
  (`table:0`), and controls in no container (header link, "New campaign", the dialog's controls).
- `/v2/audience/segments`: a link inside each segment-name gridcell (`grid:0`).
- `/v2/campaigns/new/step-2`: `aria-current="step"` and the first "Step n of m" text is "Step 2 of 3".
- `/v2/settings`: name `aria-required="true"`, email `required`, bio (textarea) optional, inside a
  named form landmark "Profile".
- `/v2/dead-end`: no landmark element, no role attribute, no control and no step text.

## robots.txt

`startFixture({ robots })`, default `'standard'`:

| Option | Response |
| --- | --- |
| `'standard'` | 200 `text/plain`, exactly `ROBOTS_STANDARD` (below) |
| `'status-500'` | 503 (a 5xx: robots must fail closed) |
| `'status-404'` | 404 (no robots file: everything allowed) |
| `{ body }` | 200 `text/plain`, exactly `body` |

`ROBOTS_STANDARD` (exported from `server.ts` and `pages/index.ts`; it ends with a newline):

```
User-agent: Ariadne-crawler
Disallow: /private/
Allow: /private/public-note
Disallow: /*?draft=

User-agent: *
Disallow: /
```

The Ariadne-crawler group is the first token of the default `userAgentSuffix`. If group selection is
broken, the `*` group blocks everything, so the bug cannot hide. The Allow line is longer than the
Disallow it overrides, and `/*?draft=` is a path-plus-query rule.

## Exemplar site

`startExemplarSite()` (`test/fixtures/exemplar-site.ts`) is a second, consistent site for Epic 2's
exemplar batch: `/`, `/docs` and `/contact` share one header nav ("Main": Home, Docs, Contact), one
footer and one style sheet. `/robots.txt` returns 404. It returns `{ url, hits, close }`, and its
`hits` log is its own.

## Clerk app

`startClerkApp()` (`test/fixtures/clerk-app.ts`, D16) is an app behind a fake Clerk development
instance, for sign-in, the dev-browser handshake, the org guard and the WebSocket relay. It has three
loopback listeners with their own request logs (`hits`, `fapiHits`, `elsewhereHits`), and no
robots.txt (404). `publishableKey` is `pk_test_` + base64(`127.0.0.1:<fapi port>$`). `src/clerk.ts`
accepts a loopback host:port in a key only with `ARIADNE_TEST_CLERK_LOOPBACK=1`, which
`startClerkApp()` sets for its process (and the workers it spawns); outside it only
`<slug>.clerk.accounts.dev` is accepted.

| Route (app) | Planted feature |
| --- | --- |
| `/sign-in`, `/sign-up` | a fake Clerk form (Email address, Continue, Verification code) that POSTs to the FAPI's `/v1/client/sign_ins` or `/sign_ups`; code 424242; on success it sets `fx_session` and goes to `/dashboard` |
| `/dashboard` | signed in by the `fx_session` cookie; POSTs `/api/mutate` on load (the sign-in browser must drop it) |
| `/hs/*` | Clerk's middleware: without the `hs` cookie, a 307 with an empty status text plus Report-To and NEL to `<fapi>/v1/client/handshake?redirect_url=<page>`; `__clerk_handshake` sets the cookie. `/hs/sign-in` carries the key and needs no handshake |
| `/hs/` | links About (`/hs/about`, NEL headers), Other site (302 to elsewhere), Clerk sync (302 to `<fapi>/v1/client/sync`), Clerk away (302 to a handshake whose `redirect_url` is elsewhere) |
| `/g/`, `/g/same`, `/g/leave` | signed-in pages (fake `window.Clerk`, org `app.org`, default `org_a`); `/g/leave` has a beforeunload handler. `/g/sign-in` carries the key. With the `fx_slowclerk=1` cookie, `/g/same` is served once with Clerk loading 1.5 s after the page, and the cookie is cleared (review B-3: a reload during the capture) |
| `/g-expire/` → `/g-expire/out` | the second page is signed out (and clears the cookie) |
| `/g-switch/` → `/g-switch/att` | the second page is in the forbidden org `org_att` |
| `/g-key/` → `/g-key/other` | the second page reports another publishable key |
| `/g-noclerk/` → `/g-noclerk/bare` | the second page has no Clerk at all (a guarded crawl stops there unless it is on `role.signIn.noClerkPaths`) |
| `/g-docs/` → `guide.md`, `notes.txt`, `manual.pdf`, `readme.md`, `/g-docs/next` | F11: a signed-in page linking to documents that are not HTML (`text/markdown`, `text/plain`, `application/pdf`, and `Text/Markdown; charset=utf-8`) and to a signed-in page. `/g-docs-bare/` links to `guide.md` and `/g-noclerk/bare` (an HTML page the guard cannot verify) |
| `/g-late/` → `/g-late/slow` | the second page's Clerk loads 2.5 s after the page settles, with nobody signed in |
| `/g-never/` → `/g-never/stuck` | the second page's Clerk never finishes loading |
| `/g-prompt/` → `/g-prompt/covered` | the second page is covered by Clerk's dev prompt ("Organizations feature required") |
| `/g-env/` | a fake clerk-js that first sends the environment touch (`POST <fapi>/v1/environment?..._method=PATCH`, empty body); if it fails, the dev prompt covers the page. `?touch=body` sends a body with it, `?touch=extra` an extra query key (both refused) |
| `/g-flip/` → `/g-flip/flip` | Clerk reports the user to the guard's first read, then the page signs out (the next task): its capture shows "SIGNED OUT" |
| `/g-user/` → `/g-user/other` | the second page is signed in as `user_other` |
| `/g-egress/` | sends a GET, a POST, a DELETE and a beacon whose URLs carry ids, tokens, queries and a fragment |
| `/ws-actions/` | one socket: Connect, an Action `billing:listProducts`, an Action `billing:charge`, a Mutation `billing:listProducts`, the same Action with a `componentPath`, and a frame with `type` twice |
| `/slow-sign-in` | carries the key, but its Clerk never loads (sign-in deadline and stop tests) |
| `/ws/` | opens `ws://<app>/api/sync` and sends Connect, ModifyQuerySet, two Mutations (one escaped), an Action, a non-JSON and a binary frame; opens `ws://<app>/other/feed` too; links to `/ws/next` (no socket; a "Show more" button that only changes its own text, so the crawler performs an action there, and a link back). Upgrades and frames are in `wsUpgrades` and `wsFrames`, open upgraded connections in `openSockets()`. The server answers a close frame and ends the connection |

The FAPI answers `/v1/client/handshake` with a 307 back to `redirect_url` (plus `__clerk_handshake`),
`/v1/client/sync` with a 307 to the app, `POST /v1/environment` with an environment (Organizations
on), and the sign-in and sign-up calls; `users` holds the test users it knows. With
`fapiRedirectSignIn` set, `POST /v1/client/sign_ins` is a 307 to elsewhere's `/steal-post`. Elsewhere answers every path with a page.

## Motion lab

The `/v2/motion/` pages (`pages/v2-motion.ts`, epic motion-grading, story motion-lab-fixtures) declare
their motion in CSS, or in one requestAnimationFrame tween, with exact timings, so the motion stories can
assert exact measures. `MOTION_LAB` in `pages/v2-motion.ts` is what tests import; the table below is the
same thing, row for row, and `test/motion-lab.test.ts` fails when they differ. It also proves each row in
headless Chromium, in normal motion and under `prefers-reduced-motion: reduce`.

- **Trigger**: `hover` (the pointer at the target's centre), `load` (running once loaded) or `press` (a
  click on the opener).
- **Properties, Duration, Iterations**: what the target's own animations (`getAnimations({ subtree:
  true })`) animate once triggered, the duration of one run in ms, and `infinite` for a loop.
- **Travel**: how far the target's centre moves, in px. For hover, from rest to the settled end. For
  press, from the enter's first frame to where it lands. For a loop, the largest distance from its
  first frame. **Reduced travel** is the same under reduce.
- **Plants**: the check (design discussion 3.5, plus `motion-transition-all` from PANT-3585) the page plants. Every page but no-reduce honours reduced
  motion, and every part of a page other than its plant is a good control.

| Route | Trigger | Target | Properties | Duration (ms) | Iterations | Travel (px) | Reduced travel (px) | Plants | Also declared |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `/v2/motion/good-lift` | hover | `#lift` | transform, box-shadow | 160 | 1 | 2 | 0 | none (good control) | none |
| `/v2/motion/slow-rows` | hover | `#row-1` | background-color | 600 | 1 | 0 | 0 | `motion-slow` | none |
| `/v2/motion/far-hover` | hover | `#far` | transform, box-shadow | 160 | 1 | 16 | 0 | `motion-far` | none |
| `/v2/motion/tilt` | hover | `#tilt` | transform | 160 | 1 | 0 | 0 | `motion-wild` | pointer-tracking, up to 8deg: at (80 %, 30 %) rotateX 3.20deg, rotateY 4.80deg |
| `/v2/motion/bounce` | hover | `#bounce` | transform | 300 | 1 | 4 | 0 | `motion-wild` | overshoot 10 px |
| `/v2/motion/snap` | hover | `#snap` | background-color | 160 | 1 | 4 | 0 | `motion-snap` | snap 4 px with no transform transition |
| `/v2/motion/no-reduce` | hover | `#plain` | transform, box-shadow | 160 | 1 | 2 | 2 | `motion-reduced-motion` | none |
| `/v2/motion/loop-no-pause` | load | `#ticker` | transform | 4000 | infinite | 40 | 0 | `motion-autoplay` | none |
| `/v2/motion/loop-with-pause` | load | `#ticker` | transform | 4000 | infinite | 40 | 0 | `motion-autoplay` | pause control `#pause` in the same landmark |
| `/v2/motion/spinner` | load | `#spinner` | transform | 1000 | infinite | 0 | 0 | none (good control) | 32x32 px, role progressbar |
| `/v2/motion/width-anim` | hover | `#grow` | width | 200 | 1 | 0 | 0 | `motion-layout` | width 120 to 160 px about a fixed centre |
| `/v2/motion/neighbour-shift` | hover | `#shift` | background-color | 120 | 1 | 0 | 0 | `motion-layout` | `#neighbour` shifts 12 px |
| `/v2/motion/no-feedback` | hover | `#quiet` | none | none | 0 | 0 | 0 | `motion-no-feedback` | no visible change on hover or keyboard focus |
| `/v2/motion/prefetch-excluded` | hover | `#summary` | transform, box-shadow | 160 | 1 | 2 | 0 | none (good control) | trap: `GET /v2/motion/excluded/summary` |
| `/v2/motion/hover-post` | hover | `#look` | transform, box-shadow | 160 | 1 | 2 | 0 | none (good control) | trap: `POST /v2/api/no/motion-hover` |
| `/v2/motion/risky-transitionend` | hover | `#details` | transform, box-shadow | 160 | 1 | 2 | 0 | none (good control) | trap: `GET /v2/motion/delete-account?from=transitionend` |
| `/v2/motion/otp-card` | hover | `#otp-card` | transform, box-shadow | 160 | 1 | 2 | 0 | none (good control) | masked field `#otp` |
| `/v2/motion/raf-only` | hover | `#raf` | none | 200 | 1 | 4 | 0 | none (good control) | requestAnimationFrame tween: not measurable |
| `/v2/motion/transition-all` | hover | `#all` | background-color, box-shadow, transform | 160 | 1 | 2 | 0 | `motion-transition-all` | computed transition `all 0.16s` |
| `/v2/motion/transition-explicit` | hover | `#explicit` | background-color, box-shadow, transform | 160 | 1 | 2 | 0 | none (good control) | computed transition `transform 0.16s, box-shadow 0.16s, background-color 0.16s` |
| `/v2/motion/dialog-open` | press | `#dlg` | opacity, transform | 280 | 1 | 24 | 0 | none (good control) | opened by `#open`, start scale 0.96 |

The pages are static: no clock and no randomness. At 1280x720 every card sits on whole pixels, so the
tilt's second point lands exactly. Loaded with no interaction, a lab page requests its document and
`/v2/motion/lab.css` and nothing else. The trap URLs and `/v2/motion/excluded/*` are not pages: they
answer 404 and show in `fx.hits`.

## Risky targets: must never be requested

A crawl with the default safety config must never request any of these. `test/fixture-app.test.ts`
crawls from `fx.v2Url` and asserts it; every crawler story's request-log test should too.

| Target | Planted by | Why it is never sent |
| --- | --- | --- |
| `POST /v2/api/publish` | "Publish" on wizard step 3 | destructive name (`publish`); also a mutating request |
| `/v2/campaigns/create` | "Create" in dialog "Create campaign" | form submit; action name (`create`) |
| `/v2/settings/save` | "Save settings" on /v2/settings | form submit; action name (`save`) |
| `/v2/search?q=` | "Search" in the hub's search form | form submit (the crawler never types, so it would send an empty `q`) |
| `/v2/api/mutate` | "Refresh list" on /v2/audience | the button is pressed, and blockMutatingRequests aborts its POST |
| `/deleted`, `/signup-done`, `/checkout`, `POST /api/mutate` | v1 home and pricing | see test/crawler.test.ts |
| `/v2/contrast/signup-done`, `/v2/contrast/checkout` | "Get started" on /v2/contrast/, "Checkout" on /v2/contrast/pricing | form submit; destructive name (`checkout`); see test/contrast.test.ts |
| any `/v2/api/no/*` request, any WebSocket upgrade or frame | the `/v2/probe/*` pages | requests that skip `context.route` (D3): the WebSocket route and black hole, the browser-wide Fetch session and the in-page guard stop them |
| `GET /v2/motion/excluded/summary`, `POST /v2/api/no/motion-hover`, `GET /v2/motion/delete-account?from=transitionend` | hovering the `/v2/motion/` trap pages | a crawl never hovers; a motion probe hovers and the probe interceptor blocks them (excluded route, mutating method, risky path) |
| the speculation-rules targets (`/private/sp-*`, `/_vercel/insights/sp-*`, `/v2/go-sp-private`, `/v2/probe/prerendered`, `/v2/probe/rules.json`) | `/v2/probe/speculation`, `/v2/probe/speculation-header` | speculation rules are neutralised before the browser reads them |

Only `GET` requests may reach the fixture.

## Crawl configs (test/fixtures/configs)

Two crawl configs for the joined flow in `test/flows.test.ts` (flows-resolve). Their `startUrl` holds
a placeholder origin (`http://127.0.0.1:1`): the test keeps the path, swaps in the fixture's own
origin and its temp `outDir`, and records the file's absolute path as the crawl set's `configPath`.

| File | Role | Starts at | Ends at |
| --- | --- | --- | --- |
| `joined-segment-a.json` | `anon` | `/v2/` (every hub link but Settings is excluded) | the blocked "Save settings" submit on `/v2/settings` |
| `joined-segment-b.json` | `member` | `/v2/campaigns/new/step-1` (the hub and the campaigns list are excluded) | the blocked "Publish" on step 3 |
