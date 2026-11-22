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
fx.hits            // [{ method, path, search, at }]  every request to the app origin, in order
fx.streamedBytes   // body bytes the stream routes have written
fx.crossOriginHits // the same, for the second listener
await fx.close()   // closes both listeners
```

`path` is the pathname, `search` the query string including `?` (or `''`), and `at` the arrival time
(`Date.now()`). Together they let a test prove that a path plus query was never fetched.

## Rule: /v2/ is never linked from v1

The v1 pages (`/`, `/pricing`, `/about`, `/about-frame`, `/tall`) are frozen: their bodies are
byte-compared against the pre-split server in `test/fixture-app.test.ts`, and none of them links into
`/v2/`. Existing crawls of `/` (crawler, screenshot, schema-v2, host-rule and measure tests, budget
`maxStates` 30, status `complete`) therefore see exactly what they saw before. A test that needs a v2
page starts at `fx.v2Url` or at that page. Add new pages under `/v2/`, never to a v1 page.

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
| `/v2/campaigns/new/step-3` | html | wizard step 3: "Step 3 of 3", Back link, risky "Publish" button (POST /v2/api/publish) | collector-structure-facts, path-cost-engine-a, viewport-presets-crawl-sets |
| `/v2/audience` | html | people table, tag list, "Refresh list" button (pressed; its POST /v2/api/mutate is aborted) | collector-structure-facts, crawl safety |
| `/v2/audience/segments` | html | `role="grid"` "Segments"; each segment-name gridcell holds a link (to /v2/audience#segment-…) | collector-structure-facts |
| `/v2/settings` | html | form landmark "Profile" (POST /v2/settings/save): name `aria-required="true"`, email `required`, bio optional, risky "Save settings" submit | collector-structure-facts (required inputs) |
| `/v2/help` | html | FAQ (definition list) | crawls |
| `/v2/search` | html | echoes `q` (HTML-escaped); `/v2/search?draft=1` is the path+query robots target | robots-txt-respect |
| `/v2/robots-links` | html | links to /private/report, /private/public-note, /v2/search?draft=1, /v2/search?q=ok; button "Open private page" doing `location.href='/private/js'`; button "Show private notes" (`history.pushState` to /private/soft, then renders h1 "Private notes" client-side); button "Show notes tab" (`history.pushState` to `/v2/robots-links?tab=notes`, shows the "Notes" panel, which the server also renders for `?tab=notes`); `<img src="/private/pixel.svg">` | robots-txt-respect |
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
| `/v2/go-insights` | redirect | 302 to /_vercel/insights/view, a path on the default `blockRequestPatterns`: must never be requested | robots-txt-respect |
| `/v2/api/ok/c1` | redirect | 307 to /v2/api/ok/c2 (tests allowlist `/v2/api/ok/`) | robots-txt-respect |
| `/v2/api/ok/c2` | redirect | method-dependent: a GET gets 302 to /v2/, a POST gets 307 to /v2/api/no/sink-c, which must never be requested | robots-txt-respect |
| `/v2/cookie-hop` | redirect | 302 to /v2/cookie-check | robots-txt-respect |
| `/v2/api/allowed-post` | redirect | 307 (any method) to /v2/api/sink, which must never be requested: tests allowlist only allowed-post in `mutatingAllowPatterns` | robots-txt-respect |
| `/private/soft` | html | disallowed; the soft-navigation (pushState) target, also served directly | robots-txt-respect |
| `/private/public-note` | html | allowed by the longer `Allow` rule | robots-txt-respect |
| `/private/pixel.svg` | svg | disallowed sub-resource: must still load (only navigations are aborted) | robots-txt-respect |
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

Served by the second listener only (`fx.crossOriginUrl`):

| Route | Type | Planted feature | Consumers |
| --- | --- | --- | --- |
| `/x/breakpoints.css` | css | `@media (min-width: 900px)`, served without CORS headers | breakpoints-auto |
| `/x/to-private` | redirect | 302 to `/private/report` on the app origin (absolute): an off-origin first hop back into a disallowed path | robots-txt-respect |

Every other path returns 404 `<h1>Not found</h1>`. HTML pages are wrapped in
`<!doctype html><html><head><title>Fixture <path></title><meta name="app-version" content="fixture-1"></head><body>…</body></html>`.

Type `stream` rows are generated as they are written (`streamRoutes`), so a crawl that buffers
navigations shows up in `fx.streamedBytes` and in its timing.

Type `redirect` rows answer `302` (or the status given) with an empty body and the listed `Location`
(`redirectRoutes` and `crossOriginRedirectRoutes` in `pages/index.ts`). Playwright routes only the first hop of a redirect chain, so these prove the
crawler checks every hop itself.

**Soft navigations** (planted by `robots-txt-respect`): "Show private notes" on `/v2/robots-links`
changes the URL to the disallowed `/private/soft` with `history.pushState`, so no navigation request
exists to abort; the crawler's post-action `page.url()` check must catch it. "Show notes tab" is the
allowed control case (`/v2/robots-links?tab=notes`).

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

Only `GET` requests may reach the fixture.
