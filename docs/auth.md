# Signed-in crawls: test users, sign-in and the guards (D16)

A signed-in crawl loads a Playwright storageState: the session of a Clerk **development-instance test
user**. `ariadne auth` makes it, the run queue renews it before a chunk when it is old, and the
crawler checks the live session on every page. Ported from PR #7 (PANT-1390/1574) onto the dev
crawler; [decisions D16](decisions.md#d16-signed-in-crawls-on-the-d3-layers-2026-12-03) says where
the port differs from PR #7.

## What can never happen

- **No production sign-in.** Sign-in types only into a Clerk development instance: the app's own
  publishable key must be `pk_test_` (whatever `publishableKeyPattern` says) and decode to a
  `<name>.clerk.accounts.dev` Frontend API host (any other host is refused), the origin must be in
  `role.signIn.allowedOrigins`, and the address must match `emailPattern` (default `\+clerk_test@`).
  All three are checked before anything is typed (`preflight` in `src/clerk.ts`); the origin and the
  address are checked before any request at all. Clerk accepts the fixed code `424242` for
  `+clerk_test` addresses on development instances only, so no password is ever stored.
- **No write during a crawl.** A role with `signIn` must keep `safety.blockMutatingRequests: true`
  (a config error otherwise). The only writes a signed-in config should allow are Clerk's session-token
  refresh, by URL (`mutatingAllowPatterns`), and, on a development instance, clerk-js's environment
  touch ([below](#the-environment-touch-allowenvironmenttouch)). Convex mutations and actions go over a
  WebSocket; see [WebSockets](#websockets-safetywebsocketblock). The one write to the app itself is
  sign-in's optional `tier` step (a dev override, below), never part of a crawl.
- **No secret in a file or a log.** The development secret key (only needed to create a user past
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

`role.signIn` keys and defaults (`SIGN_IN_DEFAULTS`): `kind` `"clerk-test-email"`, `code` `"424242"`,
`signInPath` `/sign-in`, `signUpPath` `/sign-up`, `allowedOrigins` `[]` (nothing is allowed until a
config says so), `emailPattern` `\+clerk_test@`, `publishableKeyPattern` `^pk_test_`, `donePath`
`^/(?!sign-(in|up))`, `after` `[]`, `tier` `null` (a dev tier override: `{ value, keyEnv, endpoint,
header }`, the key from the environment), `timeoutMs` 60000 per step, `totalTimeoutMs` 300000 for the
whole sign-in, `maxAgeSec` 21600 (the queue signs in again when the storageState is older),
`testingToken` `{ secretKeyEnv: "CLERK_SECRET_KEY", tokenEnv: "CLERK_TESTING_TOKEN" }`,
`clerkLoadTimeoutMs` 15000 (how long the live guard waits for Clerk on a page) and `noClerkPaths` `[]`
(regexes over the path of pages that legitimately carry no Clerk; see [the live guard](#the-live-guard)).
An unknown key is a config error. `signInPath`, `signUpPath`, every `after[].goto` and
`tier.endpoint` must be same-origin paths (`/x`, never `//host`, `https://…` or `/\host`).

`role.orgGuard`: `forbiddenOrgIds` (organizations the crawl must never be in), `expectOrgId` (the
one it must stay in; `null` = no active organization; omitted = the first one seen is pinned) and
`requireSignedIn` (default true). A role with `signIn` and no `orgGuard` still checks that the page is
signed in.

## `ariadne auth`

```sh
scripts/env.sh portunus inject --env CLERK_SECRET_KEY=flayr-dev-clerk-secret-key -- \
  npx ariadne auth --config configs/flayr-pin-trial.json        # exit 0 ok, 3 refused, 1 failed, 2 usage
npx ariadne auth --config configs/flayr-pin-trial.json --if-stale   # only when missing or older than maxAgeSec
```

(The `portunus inject` line is a sketch: use the vault's own syntax. The point is that the key lives
only in that child's environment.)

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
`_clerk_session_id` (query, hash or cookie), `#__clerk_db_jwt[…]`, `sess_…`, `dvb_…` and
`sk_test_…`/`sk_live_…` ids, `Bearer …` tokens and JWTs. That includes the redirect URLs the crawler
logs when it refuses a hop.

## The run queue

A signed-in config runs as a crawl-set-chunk job like any other:

```sh
npx ariadne queue add --config configs/flayr-pin-trial.json --viewports desktop,tablet,mobile \
  --mode full --session-limit 1800 --repeat until-empty
```

Before each chunk the worker, holding the crawl lock for the cycle, signs in again when the
storageState is missing or older than `maxAgeSec` (progress phase `sign-in`). The worker needs the
secret key in its own environment only when a user must be created. A sign-in that fails fails the
cycle and the job with `sign-in before the chunk failed: <reason>` (`invalid-config` when refused,
else `internal`), within `totalTimeoutMs`. The worker bounds the call again by `totalTimeoutMs` plus
30 s while it holds the lock.

A stop (SIGINT, SIGTERM, SIGHUP, a cancel) that is already due never starts a sign-in, and one that
comes during it ends it within a quarter of a second: the sign-in browser leaves the signals to the
worker (`handleSIGINT/SIGTERM/SIGHUP: false`), the worker aborts the sign-in and closes the browser,
and the job goes back to `queued` with no storageState written, as for any stop of the worker.

A chunk that stops `signed out:` (including `signed out: unverified:`) drops the stale storageState so
the next cycle signs in first. When there is no next cycle (`--repeat once`, or the job's last chunk),
the job fails `internal` instead of ending `done`: what it crawled stopped signed out.

## The live guard

At the end of every settle, before anything of the page is recorded, the crawler reads
`window.Clerk` (loaded, user, organization, publishable key) and whether a Clerk development prompt
covers the page. Clerk loads after the page, so the read is repeated (each read bounded) until Clerk
has loaded, for at most `role.signIn.clerkLoadTimeoutMs` (15 s). A violation stops the session
resumably (status `interrupted`) with one of these stop reasons:

| stopReason | When | Queue |
|---|---|---|
| `signed out: no signed-in user on the page ...` | the session ended (expired, signed out) | the worker removes the stale storageState; the next cycle signs in first. Signed out again in a chunk that began with a fresh sign-in fails the job, and so does any signed-out stop with no next cycle. |
| `signed out: unverified: no Clerk on the page within N s ...` / `... Clerk did not finish loading ...` / `... the Clerk state could not be read ...` | the guard could not check the page | as signed out |
| `org guard: active organization ... is forbidden` / `... expected ...` | a forbidden or unexpected organization | the job fails (`internal`): never resumed into the wrong org |
| `blocked: the page's Clerk key ... is not the development key ...` | the page uses another Clerk instance than the one whose handshake was allowed | the job fails (`invalid-config`) |
| `blocked: a Clerk development prompt covers the page ("Organizations feature required") ...` | clerk-js shows a development-instance prompt over the app (see [the environment touch](#the-environment-touch-allowenvironmenttouch)) | the job fails (`invalid-config`): it would happen again |

A page that legitimately has no Clerk at all (a static legal page, say) is named in
`role.signIn.noClerkPaths`; there the guard waits 2 s for Clerk, and a page that still has neither
`window.Clerk` nor a clerk-js script is recorded **unchecked**. Everywhere else an unverifiable page
stops the session, and a state can never be recorded without a check.

Every state of a guarded crawl carries `authCheck` (`{ checked, signedIn, org, note? }`), and the
snapshot's `orgGuard` counts `checks`, `statesChecked`, `statesUnchecked`, `states`, `noClerk` and
`unverified`. The run summary says it in one line:
`auth guard: 41 checks this snapshot; 31 of 31 states recorded with a check`.

Each session's last log lines say what was checked and what left the browser, by method and host
only (never a path): `sent: 412 requests let out of the browser, 4 not GET/HEAD/OPTIONS: GET
<app> 371, ..., POST <frontend API> 4`. That counts what the browser-wide interception let go
(pages and workers) and the allowed writes the crawler sends for the page from Node; relayed
WebSocket frames are counted in `snapshot.webSockets`.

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

`safety.clerkDevHandshake: { "keyPaths": [...], "allowEnvironmentTouch": true }` allows exactly that
request, and only when all of these hold: the app's key is `pk_test_` (a development instance); the
request is a `POST` to the origin the key decodes to; the path is exactly `/v1/environment`; the query
has exactly one `_method`, equal to `PATCH`; no user info or fragment. It does not match a GET, another
host (another instance, `api.clerk.com`), `/v1/environment/x`, `/v1/client/...`, `_method=DELETE`, two
`_method` values, or anything at all on a `pk_live_` instance. It changes nothing the app shows: it
records the instance's last-active time.

The prompt itself offers "Enable Organizations", which would change the shared development instance:
the flayr configs keep it risky (mapped, never pressed) whatever this setting says.

## WebSockets (`safety.webSocketBlock`)

On dev every page WebSocket is closed (D3). A signed-in app built on Convex needs its socket for
queries, so a rule can name a socket to keep:

```json
"webSocketBlock": [{ "url": "^wss://[a-z0-9-]+\\.convex\\.cloud/", "message": "\"type\"\\s*:\\s*\"(Mutation|Action)\"" }]
```

A matching socket is never connected by the browser: the crawler opens it itself from Node (wss on
port 443 to public addresses only) and relays it. Server frames reach the page; a page frame reaches
the server only when it is one JSON object whose string `type` is in the rule's `allowTypes` (an
allow-list: Convex's `Connect`, `ModifyQuerySet`, `Authenticate` and `Event`; never `Mutation` or
`Action`). Binary frames, non-JSON text, arrays, batches and objects without a string `type` are
dropped. Each drop is logged by type and function path only (`ws: dropped Mutation posts:create on
...`) and counted in `stats.blockedRequests` and `snapshot.webSockets`. The default `[]` keeps dev's
behaviour and the config hash.

The relay's Node side:

- connects to the address it checked (the DNS answer is pinned for the connection, so a second lookup
  cannot point it elsewhere), and keeps the `Host` header;
- gives up after 10 s without a connection (close 1011, `relay connect timeout`), and holds at most
  256 frames or 1 MB sent before the upstream is open (close 1011, `relay buffer full`);
- is closed when its page navigates to a new document or closes, when the browser context closes or
  the browser goes away (killed included), and at the end of the session. The log says so:
  `ws: 1 relayed socket(s) closed (the page navigated to a new document)`.
