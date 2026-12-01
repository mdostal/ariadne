# flayr.social signed in as the test user: not run yet (2026-12-01, PANT-1574)

**Status: the live crawl has not run yet.** This file exists so the gap is on record and not
mistaken for a pass.

## Why

The work was done in a Multica runtime container. That container has no Portunus (so no
`FLAYR_TEST_ACCOUNTS`), no gcloud and no service account for `ffe-cicd`, and no
`FLAYR_CLERK_SECRET_KEY`. Without the production Clerk secret, no sign-in token can be minted, and
Ariadne will not sign in to production any other way.

## What was checked instead

- Unit and integration tests against the local fixture (`npm test`): profile parsing, refusal
  rules (origin, address, key kind, Clerk user/address/org membership, forbidden org), the ticket
  sign-in flow with the guards on (the fixture's `setActive` write is blocked), the 0600
  storageState, the org guard (expected, pinned, forbidden, signed-out), and the diff.
- End-to-end smoke of `scripts/recrawl-signed-in.sh` against the fixture: two runs, each in 15 s
  chunks. Chunks resumed until the crawl finished (`budget-exhausted`, then `complete`, 9 states, 30 edges),
  `measure` and `diff` ran, and `summary.md` was written. The fixture has no flayr nav, so the
  nav check correctly reported 0/10 reached and exited 4.

## To run it (on dragon)

```sh
portunus inject --var FLAYR_TEST_ACCOUNTS flayr-test-accounts-profile -- \
  bash scripts/recrawl-signed-in.sh --roles primary --viewports "desktop tablet mobile"
```

Then replace this file with the real summaries (`ariadne measure --md` per viewport, plus the
`summary.md` from the report). Acceptance: all ten main-nav sections reached in the diff's
"Expected routes", and no `OrgGuardError`, with `orgGuard.seen` in each graph listing only the QA
org. The guard lets no mutating request through apart from the token refresh, and
`stats.blockedRequests` records how many it stopped.
