# Signed-in crawls: test-user sign-in (PANT-1390)

`ariadne auth --config <file>` signs the role's test user in and writes Playwright storageState
to `role.storageState` (keep these under `.auth/`, which is git-ignored). `ariadne crawl` with the
same config then starts signed in. Sign-in takes the crawl lock like a crawl does.

## How it signs in, and why it cannot sign in to production

Clerk *development* instances verify any address containing `+clerk_test` with the fixed code
`424242`, with no email sent and no password. flayr's own e2e suite uses the same pattern
(`eplus-e2e-…+clerk_test@flayr.social`). Ariadne refuses before typing anything unless:

- the start URL's origin is in `role.signIn.allowedOrigins` (flayr: only `https://dev.flayr.social`);
- the email matches `emailPattern` (default `\+clerk_test@`);
- the page's Clerk publishable key matches `publishableKeyPattern` (default `^pk_test_`, a
  development instance; production keys are `pk_live_`).

On first use the address has no account, so Ariadne signs up with the same address and code (a
random password is filled in if the form asks for one; it is never needed again). These are our
own test users on the dev Clerk instance, never a person's login.

After sign-in it runs `role.signIn.after` steps, which are clicks by accessible name (or gotos) that
skip setup screens, e.g. flayr's "Do this later" on the brand sheet. Never put publish, pay,
approve or similar actions there. During sign-in the HTTP mutation guard is off (Clerk's sign-up
POSTs must go through) but analytics stay blocked. The crawl itself runs with every guard on.

## The sign-up bot check (Clerk testing tokens)

dev.flayr.social's sign-up page shows a Cloudflare Turnstile "Verify you are human" check (seen
2026-11-24; sign-in for an existing user has none). Ariadne never tries to solve or evade it. The
sanctioned way through is a Clerk **testing token**, the same mechanism flayr's e2e uses through
`@clerk/testing`: the token goes on every Frontend API call as `__clerk_testing_token`, and Clerk
skips the bot check for that client. `role.signIn.testingToken` names where it comes from:

- `tokenEnv` (default `CLERK_TESTING_TOKEN`): a token someone minted already; or
- `secretKeyEnv` (default `CLERK_SECRET_KEY`): the instance's **development** secret key, used to
  POST `https://api.clerk.com/v1/testing_tokens`. Anything not starting `sk_test_` is refused.

Neither is ever written to config or logs. Without either, existing test users still sign in;
only creating a new one stops at the check. The alternative is for someone with Clerk dashboard
access to create the `ariadne-<role>+clerk_test@flayr.social` users once by hand.

A failed `auth` saves a full-page screenshot next to the storageState
(`.auth/<name>-failure.png`, git-ignored) and prints its path.

## Paid users

`role.signIn.tier` = `{ value, keyEnv, endpoint, header }` POSTs `{ tier }` to the app's dev
tier-override endpoint (flayr: `/api/dev/set-tier`, header `x-dev-tier-key`). The key is read from
the env var named by `keyEnv` (flayr: `E2E_DEV_TIER_KEY`) and never stored in config. Without it,
`auth` fails loudly rather than crawling a "paid" role that is really on trial. flayr's endpoint
can also be limited to a Clerk user-id allowlist (`FLAYR_DEV_TIER_ALLOWED_USER_IDS`); a new test
user must be added there, or the endpoint answers 404.

## During the crawl

- Clerk refreshes the session token with POSTs to its Frontend API
  (`/v1/client/sessions/<id>/tokens`), so signed-in configs allow those in
  `safety.mutatingAllowPatterns`. Nothing else is allowed.
- Convex mutations and actions travel over a WebSocket, which the HTTP guard cannot see.
  `safety.webSocketBlock` drops matching client-to-server frames (default: Convex `Mutation` and
  `Action` messages); queries keep flowing, so pages render normally.

## flayr

```sh
# first run only (creates the user): CLERK_SECRET_KEY (sk_test_ of the dev instance) or CLERK_TESTING_TOKEN
npx tsx src/cli.ts auth --config configs/flayr-dev-trial.json
npx tsx src/cli.ts crawl --config configs/flayr-dev-trial.json --viewport desktop --session-limit 500
# paid: needs E2E_DEV_TIER_KEY in the environment (from the secret store, never in a file)
npx tsx src/cli.ts auth --config configs/flayr-dev-paid.json
```

storageState expires with the Clerk session; run `auth` again before each crawl session.
