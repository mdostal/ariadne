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
   commit's newest deployment with a successful status, and that status's `environment_url`: the
   **immutable** deployment URL. The record (`pinVersion` 1: name, repo, pr, branch, commit,
   deploymentId, environment, url, branchUrl, recordedAt) is written 0600. The branch URL is kept for
   reference only; it follows new pushes and is never crawled.
5. **Crawl** with a config that names the pin (below), through the queue as usual. Sign in first for a
   signed-in role ([auth.md](auth.md)).
6. **Close the PR** when the crawl is done. Closing it tears the preview down. Do not merge it.
7. **Cite the commit** in the run report: the snapshot's `pin` block carries repo, PR, branch,
   commit, deployment id and URL ([graph-schema](graph-schema.md#snapshot)).

A pin is only good while its PR is open: a closed PR's deployment may be gone, and `pin record`
refuses it.

## Config

```jsonc
{
  "target": "flayr",
  "pin": {
    "name": "flayr",                 // $ARIADNE_HOME/pins/flayr.json; ARIADNE_PIN overrides
    "path": "/",                     // the start page on the deployment (default "/")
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
- the URL must be an https origin whose host matches `hostPattern`, so a wrong record or override can
  never point the config (or its sign-in) at another project or at production.

`ARIADNE_PIN_URL=<https origin>` overrides the record's URL (for a deployment not recorded yet); the
snapshot then cites `source: "env"` and no commit unless a record holds the same URL. `ARIADNE_PIN=<name>`
picks another record.

The `pin` block is left out of `configHash`: the start URL, which the pin sets, is in it. A resume
whose pinned URL differs from the checkpoint's is refused.

## Configs

- `configs/flayr-pin-signed-out.json`: signed out, robots.txt respected, the Clerk dev-browser
  handshake allowed (`safety.clerkDevHandshake`, [auth.md](auth.md#the-dev-browser-handshake-safetyclerkdevhandshake)).
- `configs/flayr-pin-trial.json`: signed in as `ariadne-trial+clerk_test@flayr.social` (a dev
  Clerk test user, created on first use), storageState `$ARIADNE_HOME/auth/flayr-pin-trial.json`.
  It keeps `blockMutatingRequests` with only Clerk's session-token refresh allowed, drops Convex
  mutations and actions on the relayed socket, keeps flayr's paid and publishing controls as risky
  (generate, billing, connect, org switcher), and opts out of robots.txt with a reason. The preview's
  robots.txt disallows the signed-in app, and the deployment is our own.

```sh
npx ariadne pin record --name flayr --repo firefly-events/flayr --pr <n>
npx ariadne auth --config configs/flayr-pin-trial.json
npx ariadne queue add --config configs/flayr-pin-trial.json --viewports desktop,tablet,mobile \
  --mode full --session-limit 1800 --repeat until-empty
npx ariadne queue run
```
