# Signed-in crawls of flayr production (PANT-1574)

Ariadne crawls https://flayr.social signed in as the shared flayr QA test accounts, the same
addresses the rest of the automation uses. The accounts come from one Portunus profile, so
nobody keeps a second list. This is separate from the dev.flayr.social `+clerk_test` users in
[auth.md](auth.md) (D9). Design notes are in [decisions.md](decisions.md) D11.

## The test-account profile

Portunus secret `flayr-test-accounts-profile` (group `flayr/test-accounts`, JSON), injected as
`FLAYR_TEST_ACCOUNTS`. The same profile must also be present in dragon's Portunus, where the crawls run.

```json
{
  "forbidden_org_ids": ["org_3D2Imw6SrkJIelwMjrFNMhwsuJO"],
  "accounts": {
    "primary":    { "email": "beta-test-1@ff.events",    "user_id": "user_3KpTyvu3rPJOIuSO2V4l3jQsREw", "use_org_id": "org_3KpU3Ccz5cKbLBxuygvHVMOS9Fz" },
    "second_org": { "email": "beta-test-2@ff.events",    "user_id": "user_3KppKwuGQbsuvDFYVcwnaNlntf8", "use_org_id": "<Dana's Diner QA org id>" },
    "no_org":     { "email": "store-review@ff.events",   "user_id": "user_3LivSWe8ShHz4tHyYQdUzB74g4S", "use_org_id": null }
  }
}
```

The parser takes `accounts.<key>` or `<key>` at the top level, and accepts `user_id`/`userId`/`clerk_user_id`
and `use_org_id`/`org_id`. `use_org_id` is required: either an org id or `null` for "no org". The
`forbidden_org_ids` lists at the top level and per account are merged. **All That Technology
(`org_3D2Imw6SrkJIelwMjrFNMhwsuJO`) is a real customer.** beta-test-1 is an admin there, so it is forbidden
in every flayr config and the crawler stops the moment it sees it.

| Profile key | Config | Account | Org |
|---|---|---|---|
| `primary` | `configs/flayr-test-user.json` | beta-test-1 | QA Beta Bakery Org (expected exactly) |
| `second_org` | `configs/flayr-second-org.json` | beta-test-2 | Dana's Diner QA (pinned to the first org seen) |
| `no_org` | `configs/flayr-new-user.json` | store-review | none (a signed-in session with no active org is required) |

## Signing in: `scripts/signin-flayr.ts`

```sh
portunus inject --var FLAYR_TEST_ACCOUNTS flayr-test-accounts-profile -- \
  node --import tsx scripts/signin-flayr.ts primary            # [--force] [--max-age-hours 6]
```

1. Skips everything when `$ARIADNE_HOME/auth/flayr-<key>.json` is less than 6 h old (exit 0).
2. Reads the Clerk **production** secret key: `FLAYR_CLERK_SECRET_KEY` if set, otherwise
   `gcloud secrets versions access latest --secret social-engine-prod-clerk-secret-key --project ffe-cicd`
   (choose the identity with `ARIADNE_GCLOUD_ACCOUNT` or `ARIADNE_GCLOUD_IMPERSONATE`; on dragon this is the
   `ffe-swarm-admin` service account). The key is only held in memory and is never logged or written.
3. Refuses (exit 3, never retried) unless all of these hold: the origin is `https://flayr.social`, the address is
   `@ff.events`, the key is `sk_live_` and the page's key is `pk_live_`, the Clerk user id has that address, the
   user is a member of `use_org_id`, and `use_org_id` is not forbidden.
4. Opens the sign-in page with the crawl's request guards already installed. The only POSTs allowed through
   are to the instance's Clerk Frontend API `/v1/` (the host is decoded from the publishable key). It then
   mints a 120 s sign-in token (`POST /v1/sign_in_tokens`), signs in with `strategy: 'ticket'`, and calls
   `setActive` with `use_org_id`.
5. Loads the start page and checks that the user and org are as expected.
6. Writes the storageState to a temp file, chmods it 0600 and renames it into place. `auth/` is
   0700 and git-ignored.

Exit codes: 0 signed in or still fresh, 2 usage, 3 refused, 1 any other failure.

## Safety during the crawl

- `safety.blockMutatingRequests` stays `true`. The one exception, `mutatingAllowPatterns`, is Clerk's
  session-token refresh (`/v1/client/sessions/<id>/tokens`), which only re-issues the JWT. `/touch`, which
  is what switching orgs does, stays blocked.
- `safety.webSocketBlock` drops Convex mutations and actions (D9).
- `excludeRoutes` keeps the crawl away from sign-out, sign-in and sign-up, billing and checkout, OAuth and
  `/connect/` platform connects, creating an org, and any URL containing the ATT org id.
- `actionPatterns` (the defaults plus extra rules) block buttons for the org switcher, "create organization", billing,
  upgrade, and connect/disconnect controls. These are mapped but never pressed.
- **Org guard** (`orgGuard`): after every settle, the crawler reads Clerk's live user and org. A forbidden
  org, a missing session, or an org other than the expected or pinned one throws `OrgGuardError`. The run is
  checkpointed as `interrupted` with the reason, and nothing more is clicked.

## Re-crawl and diff: `scripts/recrawl-signed-in.sh`

```sh
portunus inject --var FLAYR_TEST_ACCOUNTS flayr-test-accounts-profile -- \
  bash scripts/recrawl-signed-in.sh --roles "primary" --viewports "desktop tablet mobile" --app-version "$DEPLOY_ID"
```

For each role and viewport, the script runs the crawl in 15-minute chunks (`--session-limit`, then `--resume`,
up to 12 chunks). Before each chunk it re-runs the sign-in check, so a session never outlives 6 h. When the
crawl is done it runs `ariadne measure`, then `ariadne diff` against the last complete run of the same
role/viewport (`$ARIADNE_HOME/state/last-<role>-<viewport>`). For the org roles, the diff checks that every
main-nav section was reached: `/home /chat /studio /publish /schedule /automate /ads /library /insights
/brand`, from flayr's `nav-config.ts`. Reports go to `$ARIADNE_HOME/reports/<stamp>/` (`summary.md`
and `diff-<role>-<viewport>.md/.json`). Exit 0 means nothing notable, 4 means something notable (missing
nav section, removed route, new risky control, a flow that stopped working, or snapshots that can't be compared), 1 means a role failed.

`ariadne diff <old-run> <new-run> [--expect-route RE]... [--out f.md] [--json f.json] [--fail-on-notable]`
can also be run by hand.

## Timer (to install on dragon)

flayr production releases go out about twice a day. The proposal is a systemd timer (or a Multica
autopilot) on dragon at 06:30 and 18:30 UTC that runs the re-crawl command above, with `--app-version`
set to the current Vercel deployment id. When the exit code is 4 it posts `summary.md` to the flayr QA
channel or ticket. A later step is to trigger it from the production deploy webhook instead of the clock.
None of this is installed yet, because this work was done in a container without Portunus or gcloud.

```ini
# /etc/systemd/system/ariadne-flayr-recrawl.timer
[Timer]
OnCalendar=*-*-* 06:30,18:30:00 UTC
Persistent=true
[Install]
WantedBy=timers.target
```
