# Pinned crawls: one immutable preview deployment (D17)

A crawl of a shared development deployment measures a moving target: anyone's merge redeploys it in
the middle of a chunk. A **pinned crawl** loads one immutable preview deployment instead, built from
one commit, and records exactly which. The pin is recorded once, in `$ARIADNE_HOME/pins/<name>.json`,
and every config that names it reads the URL from there. No config file carries a deployment URL.

## The process

For a target whose previews come from pull requests (flayr: Vercel previews of `firefly-events/flayr`):

1. **Branch.** Cut `release/ariadne-pin-<yyyymmdd>` from the target's development branch, with one
   commit that adds a single docs file (for example `docs/ariadne-pin-<yyyymmdd>.md`: "preview held
   open for an Ariadne crawl; do not merge"). Nothing else changes, so the preview is the
   development branch as it was.
2. **Open a draft PR** marked do-not-merge. The PR exists only to keep the preview deployment alive.
3. **Wait for the preview.** `gh pr checks <n> -R <repo>` until the deployment check passes.
4. **Record the pin** (read-only `gh` calls; nothing in the target's repository changes):

   ```sh
   npx ariadne pin record --name flayr --repo firefly-events/flayr --pr <n> \
     [--deployment <id>] [--branch-url <the branch's moving preview URL>]
   npx ariadne pin show --name flayr
   ```

   This reads the PR (it must be open; a warning if it is not a draft), its head commit, that
   commit's newest **Preview** deployment with a successful status, and that status's
   `environment_url`: the **immutable** deployment URL. A deployment whose GitHub environment is not
   `Preview` (or `Preview – <project>`) is skipped, and refused when `--deployment` names it: a pin
   never names production, whose immutable URLs look the same. The record (`pinVersion` 1: name, repo, pr, branch, commit,
   deploymentId, environment, url, branchUrl, recordedAt) is written 0600. The branch URL is kept for
   reference only; it follows new pushes and is never crawled.
5. **Prepare the backend** for a signed-in crawl ([below](#preparing-the-pins-backend)).
6. **Crawl** with a config that names the pin (below), through the queue as usual. Sign in first for a
   signed-in role ([auth.md](auth.md)).
7. **Close the PR** when the crawl is done. Closing it tears the preview down. Do not merge it.
8. **Cite the commit** in the run report: the snapshot's `pin` block carries repo, PR, branch,
   commit, deployment id and URL ([graph-schema](graph-schema.md#snapshot)).

A pin is only good while its PR is open: a closed PR's deployment may be gone, and `pin record`
refuses it.

## Config

```jsonc
{
  "target": "flayr",
  "pin": {
    "name": "flayr",                 // $ARIADNE_HOME/pins/flayr.json; ARIADNE_PIN overrides
    "path": "/",                     // the start page on the deployment (default "/"; the signed-in config: "/home")
    "hostPattern": "^social-engine-[a-z0-9-]+-firefly-events\\.vercel\\.app$"
  }
  // no startUrl
}
```

`loadConfig` resolves the pin before anything else:

- the start URL becomes `pin.path` on the pinned URL. A `startUrl` next to `pin` is a config error;
- `queue.appVersionChange` becomes `"refuse"`. `"warn"` next to `pin` is a config error. A pinned
  deployment never changes, so a change means the crawl is not loading what was pinned;
- a role with `signIn` gets the pinned origin added to `role.signIn.allowedOrigins`. Sign-in is
  allowed on that deployment and nowhere else the config does not name;
- the URL must be an https origin whose host matches `hostPattern`, so a wrong record can never
  point the config (or its sign-in) at another project;
- the record must be of a Preview deployment (`environment`), so it never points at production,
  whose immutable URLs match the same `hostPattern`. This holds for the signed-out config too.

`ARIADNE_PIN_URL=<https origin>` may only name the URL the record already holds (the snapshot then cites
`source: "env"`); any other URL is refused, since nothing would have checked that it is a Preview
deployment. To crawl another deployment, record it first (`ariadne pin record --deployment <id>`).
`ARIADNE_PIN=<name>` picks another record.

The `pin` block is left out of `configHash`: the start URL, which the pin sets, is in it. A resume
whose pinned URL differs from the checkpoint's is refused.

## Configs

- `configs/flayr-pin-signed-out.json`: signed out, from `/`: **this config covers the marketing
  site** (landing, pricing, legal, sign-in and sign-up pages). robots.txt respected, the Clerk
  dev-browser handshake allowed (`safety.clerkDevHandshake`, [auth.md](auth.md#the-dev-browser-handshake-safetyclerkdevhandshake)).
- `configs/flayr-pin-trial.json`: signed in as `ariadne-trial+clerk_test@flayr.social` (a dev
  Clerk test user, created on first use), storageState `$ARIADNE_HOME/auth/flayr-pin-trial.json`.
  It starts at `/home`, the signed-in app's home (`/` is the marketing page, which the signed-out
  config covers). It keeps `blockMutatingRequests` with only Clerk's session-token refresh and
  clerk-js's environment touch allowed. The touch is a write to the Clerk development instance (empty
  body, clerk-js's own query keys only), accepted knowingly
  ([auth.md](auth.md#the-environment-touch-allowenvironmenttouch)). It relays Convex frames of the
  read-only types only, plus two named actions (below), keeps flayr's paid and publishing controls as
  risky (generate, billing, connect, org switcher, and the "Enable Organizations" button of Clerk's
  dev prompt), and opts out of robots.txt with a reason. The preview's robots.txt disallows the
  signed-in app, and the deployment is our own.

  **Actions it lets through** (`safety.webSocketAllowActions`, [auth.md](auth.md#named-read-only-actions-safetywebsocketallowactions)),
  each read in the app's source (flayr at the pin's commit, `apps/dashboard/convex`):

  | Action | What it does | Decision |
  |---|---|---|
  | `autumn:listProducts` | `autumn.api().listProducts` (`autumn.ts:226`): the billing provider's product list, `GET /products_beta?customer_id=` (`@useautumn/convex` 0.0.23 `client/index.js:268-281`, `autumn-js` 0.1.85). The identity comes from `identifyUser` (`autumn.ts:85-151`), which only runs queries. No mutation, usage event or email. Feeds the pricing table. | allowed |
  | `autumn:createCustomer` | `autumn.api().createCustomer` (`autumn.ts:226`; package `client/index.js:244-266`): `POST /customers` in the billing provider's **sandbox**, a get-or-create (the provider returns an existing customer unchanged; `autumn.ts:393-395` relies on the same). No Convex write, usage event or email. The app's billing provider waits on it. | allowed, **only because the test user's customer already exists** ([step 8](#preparing-the-pins-backend)); for a user without one it would create it |
  | `bioLinkPresence:check` | `bioLinkPresence.ts:64-87`: reads the account through a query, then calls the publishing provider's API (`_lib/bioLink/provider.ts:16-39`: its accounts list and Instagram Business Discovery) with the deployment's provider key. | **dropped**: not a read with no outside effect (calls a third-party API on behalf of the connected accounts) |


```sh
npx ariadne pin record --name flayr --repo firefly-events/flayr --pr <n>
npx ariadne auth --config configs/flayr-pin-trial.json
npx ariadne queue add --config configs/flayr-pin-trial.json --viewports desktop,tablet,mobile \
  --mode full --session-limit 1800 --repeat until-empty
npx ariadne queue run
```

## Preparing the pin's backend

A preview of flayr gets its own empty Convex preview backend: the Vercel build of a preview skips the
seeds that development and production builds run. A signed-in crawl of an empty backend sees a reduced
app (toggle-gated features hidden, empty states everywhere), which is not what the owner wants judged.
Before the signed-in crawl, fill **the pin's own preview backend** (never the shared development
backend), only with flayr's own functions, run with `npx convex run --preview-name <the pin's branch>`
and the preview deploy key taken from the vault into that one command's environment (never printed or
written to a file). The pin's code and deployment do not change. What was done for the 2026-12-03 pin
(PR #4983), in order:

1. **Deploy seeds** the preview build skipped (flayr's `scripts/vercel-build.sh` lists them): feature
   toggles at their code defaults, the deploy launches, help videos and deals.
2. **The user row**, by the app's own path: `users:ensureUserSelf`, run as the test user (identity
   subject = the test user's Clerk user id, issuer = the development Clerk instance). Run
   `ariadne auth` first so that the user exists.
3. **Sample data** from flayr's existing dev seeds (brand voice, content, posts, chat sessions,
   generation jobs, usage counters; two social accounts with fake provider ids), keyed to the test
   user.
4. **Onboarding done**: `users:markOnboardingCompleted`, `setupOverlay:dismiss`.
5. **Tier**: `users:devSetSubscriptionOverride` to `agency`. It **expires 24 h after it is set**: set
   it again before a later crawl.
6. **Brand ready**: a brand profile and a brand voice with a guide.
7. **A schedule, a notification and a streak**, so the calendar, the bell and the streak are not empty.
8. **A billing customer** in the billing provider's sandbox, as the test user. **Required** for the
   signed-in config: it lets `autumn:createCustomer` through on the condition that the customer
   already exists, so that the call only reads. Without this step the crawl would create it.

Not seeded (empty states in the crawl): logo and media, analytics, inbox, campaigns, automations, API
keys; pages that read live from a publishing provider show the two fake accounts' errors.

Outside the pin's backend this touches only the billing sandbox customer and the analytics events the
sign-up path sends to the development project. The backend is torn down with the PR.

Check before the crawl: the development Clerk instance has Organizations enabled (read-only); the
signed-in config allows clerk-js's environment touch (a write to the development instance, accepted
knowingly; without it Clerk's "Organizations feature required" prompt covers every page, and the live
guard stops the session on it); and the test user's billing customer exists (step 8).

The contrast pass and `auto` viewports refuse the signed-in config (its probe browser has neither the
live guard nor the WebSocket relay; [auth.md](auth.md#signed-in-configs-and-the-probe-browser)): list
the viewports, as above.
