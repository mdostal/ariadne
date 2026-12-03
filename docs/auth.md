# Signed-in crawls: test users, sign-in and the guards (D16)

A signed-in crawl loads a Playwright storageState: the session of a Clerk **development-instance test
user**. `ariadne auth` makes it, the run queue renews it before a chunk when it is old, and the
crawler checks the live session on every page. Ported from PR #7 (PANT-1390/1574) onto the dev
crawler; [decisions D16](decisions.md#d16-signed-in-crawls-on-the-d3-layers-2026-12-03) says where
the port differs from PR #7.

## What can never happen

- **No production sign-in.** Sign-in types only into a Clerk development instance: the app's own
  publishable key must be `pk_test_` (whatever `publishableKeyPattern` says), the origin must be in
  `role.signIn.allowedOrigins`, and the address must match `emailPattern` (default `\+clerk_test@`).
  All three are checked before anything is typed (`preflight` in `src/clerk.ts`); the origin and the
  address are checked before any request at all. Clerk accepts the fixed code `424242` for
  `+clerk_test` addresses on development instances only, so no password is ever stored.
- **No write during a crawl.** A role with `signIn` must keep `safety.blockMutatingRequests: true`
  (a config error otherwise). The only write a signed-in config should allow is Clerk's session-token
  refresh, by URL (`mutatingAllowPatterns`). Convex mutations and actions go over a WebSocket; see
  [WebSockets](#websockets-safetywebsocketblock).
- **No secret in a file or a log.** The development secret key (only needed to create a user past
  Clerk's bot check) is read from the environment of the one process that signs in, e.g.
  `portunus inject` or the Portunus MCP tool `portunus_resolve_exec`. It must be `sk_test_`; it is
  sent only to `api.clerk.com/v1/testing_tokens`. The storageState is written 0600, atomically,
  under `$ARIADNE_HOME/auth/` (0700): a signed-in role's `storageState` anywhere else is a config
  error. Its content is never printed; `ariadne auth` prints its path only.
- **No crawl signed out by accident.** A role with `signIn` whose storageState is missing stops
  before the browser starts. A page with no signed-in user stops the session (below).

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
whole sign-in, `maxAgeSec` 21600 (the queue signs in again when the storageState is older), and
`testingToken` `{ secretKeyEnv: "CLERK_SECRET_KEY", tokenEnv: "CLERK_TESTING_TOKEN" }`. An unknown
key is a config error.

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
(`<name>-failure.png`) and says where the browser was. Error text keeps only the first line of a
Playwright error (its call log lists request URLs and headers) with Clerk's session-bearing query
values cut (`redactAuthText`).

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
else `internal`), within `totalTimeoutMs`.

## The live guard

At the end of every settle, before anything of the page is recorded, the crawler reads
`window.Clerk` (user, organization, publishable key). A violation stops the session resumably
(status `interrupted`) with one of these stop reasons:

| stopReason | When | Queue |
|---|---|---|
| `signed out: no signed-in user on the page ...` | the session ended (expired, signed out) | the worker removes the stale storageState; the next cycle signs in first. Signed out again in a chunk that began with a fresh sign-in fails the job. |
| `org guard: active organization ... is forbidden` / `... expected ...` | a forbidden or unexpected organization | the job fails (`internal`): never resumed into the wrong org |
| `blocked: the page's Clerk key ... is not the development key ...` | the page uses another Clerk instance than the one whose handshake was allowed | the job fails (`invalid-config`) |

A manual `ariadne crawl` exits 1 on any of them. The snapshot records `signIn` (address and
storageState time), `clerk` and `orgGuard` (checks made, organizations seen); see
[graph-schema](graph-schema.md#snapshot).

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

The same rule applies in the probe browser and in sign-in.

## WebSockets (`safety.webSocketBlock`)

On dev every page WebSocket is closed (D3). A signed-in app built on Convex needs its socket for
queries, so a rule can name a socket to keep:

```json
"webSocketBlock": [{ "url": "^wss://[a-z0-9-]+\\.convex\\.cloud/", "message": "\"type\"\\s*:\\s*\"(Mutation|Action)\"" }]
```

A matching socket is never connected by the browser: the crawler opens it itself from Node (wss on
port 443 to public addresses only) and relays it. Server frames reach the page; a page frame reaches
the server only when it is JSON text that matches no rule `message`, checked both as sent and as
re-serialised (so `Mutation` is caught). Binary frames and non-JSON frames are dropped. Each
drop is logged by type and function path only (`ws: dropped Mutation posts:create on ...`) and
counted in `stats.blockedRequests` and `snapshot.webSockets`. The default `[]` keeps dev's behaviour
and the config hash.
