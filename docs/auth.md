# Signed-in crawls: test users, sign-in and the guards (D16)

A signed-in crawl loads a Playwright storageState: the session of a Clerk **development-instance test
user**. `ariadne auth` makes it, the run queue renews it before a chunk when it is old, and the
crawler checks the live session on every page. Ported from PR #7 (PANT-1390/1574) onto the dev
crawler; [decisions D16](decisions.md#d16-signed-in-crawls-on-the-d3-layers-2026-12-03) says where
the port differs from PR #7.

## What can never happen

- **No production sign-in, with one exception.** The exception is `role.signIn.mode: "ticket"`
  ([below](#production-test-account-ticket-mode)): one user id, one organization id and one https
  origin, all named in the config with `acknowledgeProduction: true`, an `orgGuard` expecting that
  organization, writes blocked, the `sk_live_` key from `ARIADNE_CLERK_SECRET_KEY` only, and a request
  naming any other organization blocked and ending the crawl. `pk_live_` and `sk_live_` are accepted
  nowhere else. Otherwise (the default mode) sign-in types only into a Clerk development instance: the
  app's own publishable key must be `pk_test_` (whatever `publishableKeyPattern` says) and decode to a
  `<name>.clerk.accounts.dev` Frontend API host (any other host is refused), the origin must be in
  `role.signIn.allowedOrigins`, and the address must match `emailPattern` (default `\+clerk_test@`).
  All three are checked before anything is typed (`preflight` in `src/clerk.ts`); the origin and the
  address are checked before any request at all. Clerk accepts the fixed code `424242` for
  `+clerk_test` addresses on development instances only, so no password is ever stored.
- **No write during a crawl.** A role with `signIn` must keep `safety.blockMutatingRequests: true`
  (a config error otherwise). The only writes a signed-in config should allow are Clerk's session-token
  refresh, by URL (`mutatingAllowPatterns`), in ticket mode the session touch naming the configured
  organization, and, on a development instance, clerk-js's environment
  touch ([below](#the-environment-touch-allowenvironmenttouch)). Convex mutations and actions go over a
  WebSocket; see [WebSockets](#websockets-safetywebsocketblock). The one write to the app itself is
  sign-in's optional `tier` step (a dev override, below), never part of a crawl.
- **No secret in a file or a log.** (The production key and the sign-in ticket of ticket mode:
  [below](#sign-in).) The development secret key (only needed to create a user past
  Clerk's bot check) is read from the environment of the one process that signs in, e.g.
  `portunus inject` or the Portunus MCP tool `portunus_resolve_exec`. It must be `sk_test_`; it is
  sent only to `api.clerk.com/v1/testing_tokens`. The storageState is written 0600, atomically,
  under `$ARIADNE_HOME/auth/` (0700): a signed-in role's `storageState` anywhere else is a config
  error. Its content is never printed; `ariadne auth` prints its path only.
- **No crawl signed out by accident.** A role with `signIn` whose storageState is missing stops
  before the browser starts. A page with no signed-in user stops the session, and so does a page the
  guard cannot verify (below): every recorded state says whether it was checked.
- **No hang.** Every step of sign-in has a time limit, the whole sign-in ends within
  `totalTimeoutMs`, and the queue bounds its call again while it holds the crawl lock (below).

## Config

```jsonc
"role": {
  "name": "trial",
  "storageState": "$ARIADNE_HOME/auth/flayr-pin-trial.json",
  "signIn": {
    "email": "ariadne-trial+clerk_test@flayr.social",
    "allowedOrigins": [],          // a pinned config adds its pin's origin (docs/pinned-crawls.md)
    "after": []                    // setup steps after sign-in: { goto | click, optional, waitForPath }
  },
  "orgGuard": { "forbiddenOrgIds": ["org_..."] }
}
```

`role.signIn` keys and defaults (`SIGN_IN_DEFAULTS`): `kind` `"clerk-test-email"`, `mode`
`"test-email"` (`"ticket"`, with `production` and `acknowledgeProduction`:
[the production test account](#production-test-account-ticket-mode)), `code` `"424242"`,
`signInPath` `/sign-in`, `signUpPath` `/sign-up`, `allowedOrigins` `[]` (nothing is allowed until a
config says so), `emailPattern` `\+clerk_test@`, `publishableKeyPattern` `^pk_test_`, `donePath`
`^/(?!sign-(in|up))`, `after` `[]`, `tier` `null` (a dev tier override: `{ value, keyEnv, endpoint,
header }`, the key from the environment), `timeoutMs` 60000 per step, `totalTimeoutMs` 300000 for the
whole sign-in, `maxAgeSec` 21600 (the queue signs in again when the storageState is older; the flayr pin config sets 18000 so that no chunk runs past the 6-hour session; every sign-in timeout is capped at one hour),
`testingToken` `{ secretKeyEnv: "CLERK_SECRET_KEY", tokenEnv: "CLERK_TESTING_TOKEN" }`,
`clerkLoadTimeoutMs` 15000 (how long the live guard waits for Clerk on a page) and `noClerkPaths` `[]`
(anchored regexes, `^...$`, over the whole path of pages that legitimately carry no Clerk; an
unanchored entry is a config error; see [the live guard](#the-live-guard)).
An unknown key is a config error. `signInPath`, `signUpPath`, every `after[].goto` and
`tier.endpoint` must be same-origin paths (`/x`, never `//host`, `https://…` or `/\host`).

`role.orgGuard`: `forbiddenOrgIds` (organizations the crawl must never be in), `expectOrgId` (the
one it must stay in; `null` = no active organization; omitted = the first one seen is pinned) and
`requireSignedIn` (default true). A role with `signIn` and no `orgGuard` still checks that the page is
signed in.

## `ariadne auth`

```sh
scripts/env.sh portunus inject --env CLERK_SECRET_KEY=<the development instance's Clerk secret key, from the vault> -- \
  npx ariadne auth --config configs/flayr-pin-trial.json        # exit 0 ok, 3 refused, 1 failed, 2 usage
npx ariadne auth --config configs/flayr-pin-trial.json --if-stale   # only when missing or older than maxAgeSec
```

(The `portunus inject` line is a sketch: use the vault's own syntax, and name the entry there, not
here: no doc carries a vault entry name or a key. The point is that the key lives only in that child's
environment. A test user that already exists needs no key at all.)

It takes the crawl lock, then:

1. checks the origin and the address (no request yet);
2. reads the app's publishable key with a plain GET of `signInPath` (then any
   `safety.clerkDevHandshake.keyPaths`): exactly one key, `pk_test_`, decoding to a Frontend API host,
   or it refuses (exit 3);
3. opens the read-only probe browser (`src/crawl/probe-browser.ts`) with every D3 layer and a fresh
   context (never the old session), plus one allowance: non-navigation writes to
   `<frontend API>/v1/` (the host the key decodes to). With a testing token, every Frontend API call
   carries it, as `@clerk/testing` does;
4. types the address, presses Continue and types the code; if Clerk has no such account, it signs up
   at `signUpPath` the same way (a `+clerk_test` address only);
5. waits for `donePath` and `window.Clerk.user`. An app built on `@clerk/nextjs` finishes
   `setActive` with a server action of its own (a POST to the sign-in page), which this browser
   refuses. When the page has not moved on within 15 s, sign-in loads `signInPath` again: clerk-js
   reads the session the Frontend API already holds and the app redirects as signed in. The app
   write is never sent;
6. runs the `after` steps (they cannot write either: only the Frontend API may be written to), sets
   the tier if configured, and writes the storageState.

Every write the browser refused while signing in is logged by method, origin and path (never a
body), e.g. `blocked: POST https://<app>/api/session/start`. That shows what a new user's
onboarding would have written. A failure leaves a 0600 screenshot next to the storageState
(`<name>-failure.png`) and says where the browser was; a sign-in removes an old one when it starts.

**Time limits.** A deadline of `totalTimeoutMs` starts before the first request. Every step (the key
read, the testing token, the browser launch, each navigation and wait, the screenshot, the cleanup)
races its own limit and the deadline; a sign-in that runs out stops at once, writes **no**
storageState, and closes its browser within a bounded cleanup. The testing token request has its own
`timeoutMs` and follows no redirect.

**Redirects.** Requests the sign-in browser sends to the Frontend API with the testing token are
made from Node without following redirects: a 3xx goes back to the browser as it is, and the
browser's own hop checks judge where it points (a 307 that would replay the sign-in POST to another
host sends that host nothing). The `tier` POST follows no redirect either, so its key header never
reaches another URL.

**Redaction.** Error text keeps only the first line of a Playwright error (its call log lists request
URLs and headers). Everything the sign-in and the crawler log passes through `redactSecrets`
(`src/clerk.ts`): the values of `__clerk*`, `__session*`, `__client*`, `__dev_session` and
`_clerk_session_id` (query, hash or cookie, also percent-encoded inside another URL's query, as in
`redirect_url=…%3F__clerk_handshake%3D…`), `#__clerk_db_jwt[…]`, `sess_…`, `dvb_…` and
`sk_test_…`/`sk_live_…` ids, `Bearer …` tokens and JWTs. That includes the redirect URLs the crawler
logs when it refuses a hop.

## Production test account (ticket mode)

`role.signIn.mode: "ticket"` is the one way to sign in to a production instance: a sign-in ticket from
Clerk's Backend API for **one named user**, opened on **one named origin**, with the session set to
**one named organization**. It exists for a sanctioned automation account (a QA user in a QA
organization). The default mode (`"test-email"`, everything else in this document) is unchanged.

```jsonc
{
  "target": "flayr-prod",
  "startUrl": "https://flayr.social/home",                 // on production.origin
  "role": {
    "name": "prod-qa",
    "storageState": "$ARIADNE_HOME/auth/flayr-prod.json",
    "signIn": {
      "mode": "ticket",
      "acknowledgeProduction": true,
      "production": {
        "userId": "user_REPLACEwithTheTestAccount",
        "orgId": "org_REPLACEwithTheQaOrganization",
        "origin": "https://flayr.social"
      }
    },
    "orgGuard": {
      "expectOrgId": "org_REPLACEwithTheQaOrganization",   // = production.orgId
      "forbiddenOrgIds": ["org_REPLACEwithARealCustomer"]  // every other organization the account is in
    }
  },
  "safety": {
    "blockMutatingRequests": true,
    "mutatingAllowPatterns": [
      "^https://clerk\\.flayr\\.social/v1/client/sessions/sess_[A-Za-z0-9]+/tokens(/[A-Za-z0-9_-]+)?(\\?(?![^#]*(_method|%))[^#]*)?$"
    ]
  }
}
```

```sh
# The key is injected per run, into this one process (the vault's own syntax; name the entry there).
scripts/env.sh portunus inject --env ARIADNE_CLERK_SECRET_KEY=<the production Clerk secret key, from the vault> -- \
  npx ariadne auth --config <the ticket config>
```

### What the config must say

Each missing piece is a config error that names it, and the sign-in and the crawler check them again:

- `signIn.production`: `userId` (`user_…`), `orgId` (`org_…`) and `origin` (`https://host[:port]`,
  nothing after it), each exact;
- `signIn.acknowledgeProduction: true`;
- `orgGuard` with `expectOrgId` equal to `production.orgId` (`requireSignedIn` cannot be false);
- `safety.blockMutatingRequests: true` and a `storageState` under `$ARIADNE_HOME/auth/`;
- `startUrl` on `production.origin`, and `safety.allowedOrigins` empty or containing only `production.origin`;
- no `safety.clerkDevHandshake` and no `pin` (both are for development instances and previews);
- none of the settings the mode never reads: `email`, `code`, `emailPattern`,
  `publishableKeyPattern`, `signUpPath`, `allowedOrigins`, `donePath`, `after`, `tier`,
  `testingToken`, `noClerkPaths` (so no setup step, no app write, and no page recorded unchecked).

### Sign-in

1. `ARIADNE_CLERK_SECRET_KEY` is read from the environment, then and only then; it must be
   `sk_live_…`. There is no other way to supply it.
2. The app's publishable key is read with a plain GET of `signInPath` on `production.origin`: exactly
   one key, `pk_live_`, decoding to `clerk.<domain>` where the origin's host is that domain or under it.
3. From Node, never the page: `POST https://api.clerk.com/v1/sign_in_tokens` with
   `{ "user_id": production.userId, "expires_in_seconds": 600 }`, `Authorization: Bearer <key>` and
   `User-Agent: ariadne-crawler` (the Backend API answers 403 without a client's own). An answer naming
   another user is refused.
4. The read-only probe browser opens `<origin>/sign-in?__clerk_ticket=<ticket>` (the app's sign-in page
   must take the ticket, as Clerk's `<SignIn />` does), then loads `/sign-in` again without it. The
   session's user must be `production.userId`.
5. `window.Clerk.setActive({ organization: production.orgId })`. `@clerk/nextjs`'s `setActive` hooks (a
   server action, which this browser refuses and which would never settle) are removed first.
6. A new load of `/sign-in` reads the session back from Clerk: the same user, and `role.orgGuard` must
   pass. Only then is the storageState written (0600, under `$ARIADNE_HOME/auth/`).

Besides GET, HEAD and OPTIONS, this browser sends three requests to the Frontend API and nothing else
(`isClerkTicketSignInWrite`, `src/clerk.ts`): the `ticket` strategy sign-in with that very ticket; the
session touch whose `active_organization_id` is `production.orgId`; and the session token refresh. No
testing token, no app write. A request naming another organization (the sign-in component touching
the new session in the account's last organization, say) is blocked and logged; the sign-in then sets
the configured one and must read it back.

The secret key and the ticket are cut from every log line and error (raw or percent-encoded, in upper
or lower hex, including encoded unreserved characters and nested encodings); any cookie or localStorage
entry carrying one (an app's analytics keeping the page's URL) is left out of the storageState; a
request carrying the ticket in its URL, body or HTTP headers (such as `Referer`) to any origin but the
app's and its Frontend API is refused, and a request whose body cannot be read fails closed; the key is
left out of the browsers' environment. A failed sign-in takes **no screenshot**: a production page may show
another organization's data. The ticket is part of one URL the app's own server receives, which is how
Clerk's ticket flow works; it is single-use and expires after 600 s.

The run queue signs in again exactly as for any signed-in role (missing or older than `maxAgeSec`,
or after a signed-out stop), so the worker needs `ARIADNE_CLERK_SECRET_KEY` in its environment.
A 4xx from the Backend API (but 408 and 429) is a refusal; anything else is tried again.

### During a crawl

Before the first navigation the crawler reads the production key the same way (the snapshot's `clerk`
records the Frontend API host). Then, ahead of every allowance in the config:

- a request that **names another organization** is blocked and **stops the crawl**: status
  `interrupted`, `org guard: a request named org_…, not role.signIn.production.orgId …; it was
  blocked`, nothing recorded afterwards (including dropping any images from an in-flight capture), and
  the queue fails the job. "Names" means an `active_organization_id` in the query or body (JSON, form
  or multipart, including `OPTIONS` bodies) of any request, any configured `forbiddenOrgIds` appearing
  in any request's URL, query or body, and, on a request to the Frontend API or a proxied `/__clerk/…`
  path, an `organization_id`, an `organization_slug`, an `/organizations/<id>` path (case-insensitive)
  or any organization id in the URL or body;
- a session touch (matching percent-decoded paths) passes only when its body is
  `active_organization_id` = `production.orgId` (and `intent`): this one write is allowed without a
  pattern, and no pattern lets another touch through (the personal account included);
- any write (or `OPTIONS` request) whose body cannot be read is refused, and any `multipart/form-data`
  write to the Frontend API or a proxied `/__clerk/…` path is refused;
- every `307`/`308` redirect hop that would re-send an allowed write is re-checked with its destination
  URL, method and re-sent body against every ticket-mode rule (and `301`/`302`/`303` hops still run the
  foreign-organization check);
- every other write is judged as in any signed-in crawl (`mutatingAllowPatterns`: the token refresh;
  the WebSocket rules and `webSocketAllowActions`: unchanged).

The live guard checks every page before it is recorded: the user must be `production.userId` (from
the first page, not the first one seen) in `production.orgId`, on the app's production key.

### What this does not cover

- The organization rule reads HTTP requests. What the app asks its own backend for over a relayed
  WebSocket is limited by `webSocketBlock` (reads only) and what the session's token says, not by an
  organization id in the arguments.
- The run queue's app-version read opens the start page with the session in the probe browser, which
  sends no write at all but has no live guard.
- The storageState is a production session: keep it under `$ARIADNE_HOME/auth/`, and give it to no
  other config (a config without `signIn.mode: "ticket"` that named it would crawl without these rules).

## The run queue

A signed-in config runs as a crawl-set-chunk job like any other:

```sh
npx ariadne queue add --config configs/flayr-pin-trial.json --viewports desktop,tablet,mobile \
  --mode full --session-limit 1800 --repeat until-empty
```

Before each chunk the worker, holding the crawl lock for the cycle, signs in again when the
storageState is missing or older than `maxAgeSec` (progress phase `sign-in`). The worker needs the
secret key in its own environment only when a user must be created. A sign-in that fails runs no
chunk, whether it is the first sign-in or the renewal of an old session:
- **Refused** (another Clerk instance or a production key, not a test user, a forbidden organization,
  a config error: `AuthRefused` or `ConfigError`): the job fails at once with `sign-in before the chunk
  failed: <reason>` (`invalid-config`). Nothing is read or crawled.
- **Anything else** (a network error, a timeout, the app or Clerk unreachable: no key page answered
  at all, `ClerkKeyUnreachable`; a robots.txt that cannot be read for now, a network error, a timeout, a
  429 or a 5xx, with which nothing else is requested either): the job goes back to `queued` and tries again after a back-off, the
  version wait's (60 s doubling to 10 minutes, `backoff.signInWaits` / `signInWaitSince`), with
  `waitingFor: { reason: 'sign-in', ... }` in its status. It fails with `sign-in-failed` only once the
  sign-ins have failed for `queue.appVersionUnknownLimitSec` (default 4 hours) in a row: `sign-in before
  the chunk failed N times in a row since <time> (...), so the next chunk did not run. Last: <reason>`.
  The first sign-in that works logs `sign-in: worked after N failed tries in a row`.

The sign-in bounds itself by `totalTimeoutMs`; the worker bounds the call again by `totalTimeoutMs` plus
30 s while it holds the lock. When that bound fires (the sign-in's own cleanup is that late), the worker
aborts it, waits up to 10 s for it to end, then kills its browser by the pid the sign-in reported
(`sign-in: it did not end 10 s after it was aborted; its browser process <pid> was killed and is
gone`), before the cycle releases the lock. That failure is not a refusal: the job waits and tries
again as above.

A stop (SIGINT, SIGTERM, SIGHUP, a cancel) that is already due never starts a sign-in, and one that
comes during it ends it within a quarter of a second: the sign-in browser leaves the signals to the
worker (`handleSIGINT/SIGTERM/SIGHUP: false`), the worker aborts the sign-in and closes the browser,
and the job goes back to `queued` with no storageState written, as for any stop of the worker.

A chunk that stops `signed out:` (including `signed out: unverified:`) drops the stale storageState so
the next cycle signs in first. When there is no next cycle (`--repeat once`, or the job's last chunk),
the job fails `internal` instead of ending `done`: what it crawled stopped signed out.

Right after a fresh sign-in (the chunk is the first on its session; `signInUnused`, across version
waits too):
- a real sign-out (`signed out: ...`, Clerk loaded and no user) fails the job (`internal`): it would
  only happen again;
- `signed out: unverified: ...` (the guard could not check a page: Clerk loading slowly on a busy host,
  a read that failed) can be transient. The first such stop signs in again once and goes on (`member
  ... was stopped unverified in a chunk that began with a fresh sign-in (...); the next cycle signs in
  again first, once`). A second unverified stop in a row fails the job (`internal`, `member ... was
  stopped unverified 2 times in a row, the last in a chunk that began with a fresh sign-in (...)`). The
  run is counted in `JobStatus.unverifiedStops`; any other chunk end resets it to 0.

**With the "version unknown" wait** (`queue.appVersionChange: "refuse"`, which a pin forces; see
`docs/graph-schema.md`, `backoff.versionWaits`). Each cycle signs in first only when the storageState is
missing or older than `role.signIn.maxAgeSec`, then reads the start page's app version:
- A refused sign-in fails the job at once: no version is read and nothing is crawled. Any other failed
  sign-in waits and tries again (above): no version is read and nothing is crawled meanwhile.
- A version that cannot be read runs no chunk and backs off (60 s doubling to 10 minutes) until
  `queue.appVersionUnknownLimitSec` (default 4 hours), then fails the job with `app-unreachable`, and the
  session file it signed in for stays: the waits do not sign in again (unless the file passes
  `maxAgeSec` meanwhile; that sign-in, during an outage, fails for a reason other than a refusal and
  waits in turn).
- A robots.txt that cannot be read for now waits the same way whatever `queue.appVersionChange` says,
  on a first chunk or a later one, and so does a session that ends `robots unavailable:` because the
  crawler's own fetch failed after the probe's worked. Nothing is requested and the snapshot is untouched.
- A cancel or a signal during the Clerk key reads (the sign-in's or the probe's) aborts the pending
  request. A probe browser whose cleanup never settles is waited for 90 s at most, then killed by its
  pid, before the crawl lock is released.
- A sign-in whose session no chunk has used yet is remembered in the job (`JobStatus.signInUnused`)
  across such waits: a chunk that then stops signed out on it fails the job as one right after a fresh
  sign-in does, instead of dropping the file and signing in again. So a signed-out stop followed by
  unreadable versions ends: the waits by their time limit, the sign-ins by this rule.
- Each wait is one job cycle, but not a chunk: `--max-chunks N` counts the cycles that ran a chunk
  (`JobStatus.chunksRun`), so an outage never uses one up (a 20-minute outage is about 5 cycles that
  only waited: readings at 0, 1, 3, 7 and 15 minutes fail; the one at 25 minutes works). `queue list`
  shows what a queued job waits for and since when.

## The live guard

At the end of every settle, before anything of the page is recorded, the crawler reads
`window.Clerk` (loaded, user, organization, publishable key) and whether a Clerk development prompt
covers the page. Clerk loads after the page, so the read is repeated (each read bounded) until Clerk
has loaded, for at most `role.signIn.clerkLoadTimeoutMs` (15 s). A violation stops the session
resumably (status `interrupted`) with one of these stop reasons:

| stopReason | When | Queue |
|---|---|---|
| `signed out: no signed-in user on the page ...` | the session ended (expired, signed out) | the worker removes the stale storageState; the next cycle signs in first. Signed out again in a chunk that began with a fresh sign-in fails the job, and so does any signed-out stop with no next cycle. |
| `signed out: unverified: no Clerk on the page within N s ...` / `... Clerk did not finish loading ...` / `... the Clerk state could not be read ...` | the guard could not check the page | as signed out, except right after a fresh sign-in: the first such stop signs in again once; a second in a row fails the job |
| `org guard: active organization ... is forbidden` / `... expected ...` | a forbidden or unexpected organization | the job fails (`internal`): never resumed into the wrong org |
| `blocked: the page's Clerk key ... is not the development key ...` | the page uses another Clerk instance than the one whose handshake was allowed | the job fails (`invalid-config`) |
| `blocked: a Clerk development prompt covers the page ("Organizations feature required") ...` | clerk-js shows a development-instance prompt over the app (see [the environment touch](#the-environment-touch-allowenvironmenttouch)) | the job fails (`invalid-config`): it would happen again |

A page that legitimately has no Clerk at all (a static legal page, say) is named in
`role.signIn.noClerkPaths` (anchored: `^/legal/terms$`; each entry is matched against the whole path);
there the guard waits 2 s for Clerk, and a page that still has neither `window.Clerk` nor a clerk-js
script is recorded **unchecked**. That is by design: on such a path a Clerk that appears after those
2 s, signed out or not, is not waited for, and the page is recorded unchecked. Everywhere else an
unverifiable page stops the session, and a state can never be recorded without a check.

**Documents that are not HTML.** A link to a Markdown file, a text file or a PDF has no Clerk, and
used to stop the member `signed out: unverified` (F11, a link to `/help/.../getting-started.md`). The
main frame's response decides: `text/html` and `application/xhtml+xml` are pages; a response with any
other Content-Type is not a page of the app. It is refused before it loads, so the guard never judges
it and the session is not dropped; the action gets a `non-html: <type> <path>` edge
([graph-schema.md](graph-schema.md)) and the crawler goes back. A response without a Content-Type may
be a page and is judged as one. Every HTML page is still verified: one the guard cannot check stops the
session as above. A start URL that is not HTML stops it `blocked: the start URL is not an HTML document
(<type>)` (the job fails `invalid-config`). The run queue's version probe judges the start page the same
way, and also refuses one sent with `Content-Disposition: attachment`: the job fails `invalid-config`
before any chunk. Such a response with status 429 or 5xx is an outage instead, and is waited for.

**After the capture.** The check runs before the screenshot, and a page could sign out while it is
taken. So every state recorded with a check has Clerk read once more after its capture (one bounded
read). The state is recorded only when both reads agree: Clerk loaded, the same user, the same
organization, no dev prompt, the same key. Otherwise its image is deleted, nothing of it is recorded,
and the session stops as above (`signed out: the page signed out during its capture ...`,
`signed out: unverified: ...` when the read fails, `org guard: ...` for another user or organization).
A capture that times out is recovered in a fresh page (the crawler's dead-page handling). When the
viewport-height shot is then taken there, that page shows the state loaded again, checked by the guard
before the shot and read again after it, as above. When the capture leaves no image and its page was
replaced by a blank one, or reloaded under the capture (t-056; the new document may not have loaded
Clerk yet, and reading it at once would stop the session `signed out: unverified` for nothing), there
is nothing to read and no image to guard: the state is recorded on its check before the capture (its
DOM was collected before that check), counted in `orgGuard.afterCaptureNoPage`, and the next settle
checks the session, through the guard, before anything else is recorded or pressed.

**The user is pinned.** The first signed-in user the guard sees in a snapshot (the user the role's
sign-in made) is recorded in `orgGuard.user`; a page signed in as anyone else stops the session
(`org guard: the signed-in user is ..., not ...`), and the queue fails the job: a snapshot is never
crawled on as another user.

Every state of a guarded crawl carries `authCheck` (`{ checked, signedIn, org, note? }`), and the
snapshot's `orgGuard` counts `checks`, `statesChecked`, `statesUnchecked`, `states`, `noClerk` and
`unverified`, `afterCapture` (states read again after their capture) and `user`. The run summary says
it in one line:
`auth guard: 41 checks this snapshot; 31 of 31 states recorded with a check; 31 read again after the capture`.

Each session's last log lines say what left the browser and what was refused, by method, host and
**path pattern**: ids and tokens become `:id` (any path segment with a digit, a prefixed id such as
`sess_…`, a hash, a percent escape), a path deeper than six segments ends in `/…`, and no line ever
carries a query or a fragment (`src/crawl/egress-log.ts`; the key also passes `redactSecrets`). Writes
come first, then reads, then every refusal of the session (each one counted in `stats.blockedRequests`)
with its kind, then the actions `safety.webSocketAllowActions` let through:

```text
  sent: 1162 requests let out of the browser, 79 not GET/HEAD/OPTIONS (by method, host and path; ids as :id, no query):
    POST <frontend API>/v1/client/sessions/:id/tokens 41
    POST <frontend API>/v1/environment 38
    GET <app>/_next/static/chunks/:id 702
    ...
  refused: 618 this session (requests, sockets, frames; by why, method, host and path):
    ws frame dropped: Mutation users:ensureUserSelf on <deployment>.convex.cloud 38
    write: POST <app>/home 38
    page guard: beacon <app>/api/:id 12
    ...
  ws: 117 action frame(s) let through by safety.webSocketAllowActions:
    Action autumn:createCustomer on <deployment>.convex.cloud 79
    Action autumn:listProducts on <deployment>.convex.cloud 38
```

The kinds of refusal: `write` (a non-GET outside `mutatingAllowPatterns`), `off the allowed origins`,
`blockRequestPatterns`, `redirect hop` (a hop safety refused), `ws closed` (a socket no rule relays, or
one in another page), `ws frame dropped` (by frame type and function), `page guard` (a beacon, a shared
worker or speculation rules refused in the page) and `response header Speculation-Rules`. Each table
names at most 30 keys and says how many more there are. Relayed WebSocket frames are also counted in
`snapshot.webSockets`.

A manual `ariadne crawl` exits 1 on any of the stops. The snapshot records `signIn` (address and
storageState time), `clerk` and `orgGuard`; see [graph-schema](graph-schema.md#snapshot).

## The dev-browser handshake (`safety.clerkDevHandshake`)

A Clerk development instance sends a browser without its dev-browser cookie through a handshake: a
307 to `https://<frontend API>/v1/client/handshake?redirect_url=<page>`, which redirects back. With
`safety.clerkDevHandshake: { "keyPaths": ["/sign-in"] }` the crawler reads the app's key from those
paths before the first navigation (a plain GET with `Accept: */*`, which Clerk answers with the page,
not the handshake), and then allows exactly that hop: on the decoded host only, path
`/v1/client/handshake`, one `redirect_url` back to an allowed origin. Every other redirect hop to
another origin is refused (a `blocked:redirect` edge, or a stopped session when it is the start URL).
No usable key (none, two, a `pk_live_` one) stops the session with `blocked: safety.clerkDevHandshake:
...` before the browser loads anything. Without the setting the crawler is as on dev (off-origin hops
are followed and recorded as left-app).

The `redirect_url` must carry no user info, and when the hop starts from a page, it must lead back to
that page's own origin and path. The same rule applies in the probe browser and in sign-in.

A Frontend API host that is not `<name>.clerk.accounts.dev` is refused everywhere. The fake Clerk app
of the tests serves its Frontend API on loopback; only `ARIADNE_TEST_CLERK_LOOPBACK=1` (set by that
fixture, never by a config) lets a `pk_test_` key decode to `127.0.0.1:<port>`.

### The environment touch (`allowEnvironmentTouch`)

clerk-js v5 on a development instance starts with
`POST https://<frontend API>/v1/environment?…&_method=PATCH` (it "touches" the environment). The
crawler refuses that write by default; clerk-js then falls back to a default environment in which
Organizations is off, and shows its development prompt "Organizations feature required" over every
page of an app that uses organizations (seen live on 2026-12-04). The live guard stops on that prompt
(`blocked:`), so a crawl never records it as the app.

**It is a write to the Clerk development instance, and allowing it is a decision.** What is known:

- clerk-js sends it, with an **empty body**, on every load of an app on a development instance away
  from localhost (clerk-js 5.128.3, `Environment.fetch({ touch })`), exactly as any developer's browser
  that opens the same preview does;
- Clerk's API reference for this endpoint (seen through a mirror of its OpenAPI description) calls it
  "Update environment using request origin", with the `Origin` header required: Clerk records
  something about the requesting origin (here, the pin's URL) on the shared development instance;
- blocked, clerk-js falls back to a default environment and covers the page with its dev prompt (above).

What is not known: exactly what Clerk stores from the origin, and whether it changes anything another
user of the development instance would see; Clerk does not document it, and nothing here has checked
the instance's settings before and after a crawl. The owner accepts this when a config sets
`allowEnvironmentTouch`; the flayr signed-in config does.

`safety.clerkDevHandshake: { "keyPaths": [...], "allowEnvironmentTouch": true }` allows exactly that
request, and only when all of these hold:

- the app's key is `pk_test_` (a development instance);
- the request is a `POST` to the origin the key decodes to, path exactly `/v1/environment`, with no
  user info or fragment;
- the body is **empty** (a request whose body cannot be read is refused);
- the query has only clerk-js's own keys, each at most once: `__clerk_api_version` (a date),
  `_clerk_js_version` (a version), `__clerk_db_jwt` (the dev-browser token) and `_method`, which must be
  there, once, equal to `PATCH`. Any other key refuses it (`organization_settings[enabled]=false`
  included).

It does not match a GET, a body, another host (another instance, `api.clerk.com`),
`/v1/environment/x`, `/v1/client/...`, `_method=DELETE`, two `_method` values, or anything at all on a
`pk_live_` instance. The session's closing lines count it on its own row
(`POST <frontend API>/v1/environment N`), about once per document load.

The prompt itself offers "Enable Organizations", which would change the shared development instance:
the flayr configs keep it risky (mapped, never pressed) whatever this setting says.

## WebSockets (`safety.webSocketBlock`)

On dev every page WebSocket is closed (D3). A signed-in app built on Convex needs its socket for
queries, so a rule can name a socket to keep:

```json
"webSocketBlock": [{ "url": "^wss://[a-z0-9-]+\\.convex\\.cloud/", "allowTypes": ["Connect", "ModifyQuerySet", "Authenticate", "Event"] }]
```

A matching socket is never connected by the browser: the crawler opens it itself from Node (wss on
port 443 to public addresses only) and relays it. Server frames reach the page; a page frame reaches
the server only when it is one JSON object whose string `type` is in the rule's `allowTypes` (an
allow-list: Convex's `Connect`, `ModifyQuerySet`, `Authenticate` and `Event`; never `Mutation` or
`Action`). Binary frames, non-JSON text, arrays, batches, objects without a string `type` and objects
with a key twice (`{"type":"Mutation","type":"Event"}`: parsed strictly, since parsers disagree on
which one counts) are dropped. Each drop is logged by type and function path only (`ws: dropped
Mutation posts:create on ...`) and counted in `stats.blockedRequests` and `snapshot.webSockets`. The
default `[]` keeps dev's behaviour and the config hash.

### Named read-only actions (`safety.webSocketAllowActions`)

A Convex `Action` can do anything (call other services, run mutations), so every one is dropped. Some
only read, and parts of the app wait on them (flayr's pricing table on `autumn:listProducts`, its
billing provider on `autumn:createCustomer`). A config may name such an action, exactly, with the reason
it changes nothing, read from the app's source:

```json
"webSocketBlock": [{ "url": "^wss://[a-z0-9-]+\\.convex\\.cloud/", "allowTypes": ["Connect", "ModifyQuerySet", "Authenticate", "Event"] }],
"webSocketAllowActions": [
  { "name": "autumn:listProducts", "reason": "GET /products_beta of the billing provider; identity read with runQuery only; no mutation, no usage event, no email" }
]
```

- Exact names only (`module:function`, as the client sends it in `udfPath`); no pattern. Each entry
  needs a reason; a name listed twice, or a list without a `webSocketBlock` rule, is a config error.
- Only `Action` frames, and only of the app's own functions (a frame with a `componentPath` is
  dropped). A `Mutation`, or any other type outside `allowTypes`, is never let through by this list.
- Each frame let through is logged (`ws: let through Action autumn:listProducts on ...`) and counted in
  the session's closing lines. Default `[]`: every action dropped; the default leaves the config hash
  as it was.

What the flayr config allows, and why, is in [pinned-crawls](pinned-crawls.md#configs).

The relay's Node side:

- connects to the address it checked (the DNS answer is pinned for the connection, so a second lookup
  cannot point it elsewhere), and keeps the `Host` header;
- gives up after 10 s without a connection (close 1011, `relay connect timeout`), and holds at most
  256 frames or 1 MB sent before the upstream is open (close 1011, `relay buffer full`);
- is closed when its page navigates to a new document or closes, when the browser context closes or
  the browser goes away (killed included), and at the end of the session. The log says so:
  `ws: 1 relayed socket(s) closed (the page navigated to a new document)`.

## Signed-in configs and the probe browser

The contrast pass (`ariadne contrast`) and breakpoint detection (`ariadne breakpoints`, and `auto`
viewports of a crawl set) load pages in the probe browser (`src/crawl/probe-browser.ts`). It has every
D3 layer but neither the live Clerk guard nor the WebSocket relay: it closes every socket, so a Convex
app renders without its data, and a session that ended would show signed-out pages, unchecked. Until
the probe carries the crawl's guard and relay, both **refuse a config whose role has `signIn` or a
`storageState`** (a config error, before any browser starts):

- the contrast pass: run it with a signed-out config of the target;
- breakpoints: a signed-in crawl set lists its viewports (`desktop,tablet,mobile` or `WxH`; `auto`
  prefers 1440, 768 and 390). Detection is not run signed out against the same origin instead: on a
  Clerk development instance a fresh browser is sent through the dev-browser handshake (a redirect the
  probe refuses) and on to the sign-in page, so it would measure the sign-in page's style sheets, not
  the signed-in app's.

The run queue's app-version read still opens the probe on the start page with the storageState, to
read the version marker only; it records nothing of the page.
