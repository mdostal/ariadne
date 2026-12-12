## flayr / pinned preview / signed out and signed in, one queued session each (2026-12-03)

Live proof for D16 (signed-in crawls) and D17 (pins). These are short sessions, not a mapping run:
one desktop session per role through the run queue, `--mode full --session-limit 300 --repeat once`.

### The pin

| Field | Value |
|---|---|
| Repo, PR | `firefly-events/flayr` #4983 (draft, do-not-merge) |
| Branch | `release/ariadne-pin-20261203` (one docs file on top of flayr's development branch) |
| Commit | `a0bafa47a7be53fe48d91a16713fb830065b365d` |
| Deployment | GitHub deployment `8269934091` (Preview, success), app version `vercel:dpl_HA92NzH4eA5rFifx6mJSfd6P9Fr2` |
| URL (immutable) | `https://social-engine-k8a7s1j03-firefly-events.vercel.app` |
| Recorded | 2026-12-03T22:35:42Z (`ariadne pin record --name flayr --repo firefly-events/flayr --pr 4983`) |
| Backend | the preview's own Convex deployment (`fantastic-cassowary-765`), empty; nothing was seeded |
| Clerk | development instance `regular-ant-26.clerk.accounts.dev` (key `pk_test_…`, read from `/sign-in`) |

### Sign-in (`ariadne auth --config configs/flayr-pin-trial.json`)

- First run: no `ariadne-trial+clerk_test@flayr.social` user existed, so sign-up created it (Clerk user
  created 22:36:24Z, a `+clerk_test` address, with the dev testing token). Then the browser stayed on
  the code step: the app finishes Clerk's `setActive` with a Next.js server action (`POST /sign-in`),
  which the sign-in browser refuses. Fixed by loading `/sign-in` again, which picks up the session
  ([auth.md](../auth.md)); the app write is still never sent.
- Second run: crashed after the storageState was written (an unhandled rejection in the
  testing-token route; fixed, see D16). Third run: exit 0, signed in, `/dashboard`, storageState
  0600 in `$ARIADNE_HOME/auth/`.
- The writes the sign-in browser refused (each logged, none sent): Sentry envelopes,
  `POST /api/csp-report`, `POST /sign-in` (the server action), and after landing on `/dashboard`
  `POST /api/session/start` and `POST /api/gamification/streak`.

### Sessions

| | signed out | signed in (trial) |
|---|---|---|
| Config | `configs/flayr-pin-signed-out.json` | `configs/flayr-pin-trial.json` |
| Job, snapshot | `20261203T224520Z-6p4j`, `flayr-signed-out-desktop-20261203T224525Z` | `20261203T225056Z-3sig`, `flayr-trial-desktop-20261203T225126Z` |
| Sign-in before the chunk | n/a | yes. The storageState was 25203 s old (its mtime set back 7 h for the proof; `maxAgeSec` 21600), so the worker signed in again under the held crawl lock (22:50:57 to 22:51:22Z). |
| Handshake | the start page went through Clerk's dev-browser handshake; allowed to `regular-ant-26.clerk.accounts.dev` only | the same |
| Status | interrupted: session limit 300 s (resumable); chunk.completed 1 | the same |
| States, edges | 14, 23 | 10, 15 |
| App version | `vercel:dpl_HA92NzH4eA5rFifx6mJSfd6P9Fr2` on every check, no change (`refuse`) | the same |
| Requests blocked | 121 | 117 |
| Risky edges activated | 0 | 0 |
| WebSockets | n/a (every socket closed, as on dev) | 4 relayed Convex sockets; 178 client frames sent (queries, auth), **18 dropped**: `users:ensureUserSelf`, `signupAttribution:claimMine`, `clientProfiles:reconcileActiveWorkspace` (mutations), `autumn:createCustomer`, `autumn:listProducts` (actions) |
| Live guard | n/a | 4 checks (pages where Clerk was loaded), signed in each time, organization none (personal); the forbidden org never seen |
| robots.txt | respected (200, group `*`) | reasoned opt-out (the preview's robots.txt disallows the signed-in app) |

No mutating request left the browser in either session: every non-GET request is refused at the
route layer, by the browser-wide CDP session and by the in-page guard (D3). The only write a
signed-in crawl may send, Clerk's session-token refresh, is allowed by URL. Convex mutations and
actions on the relayed socket were dropped and logged by type and function name only. Neither graph
contains a session id, dev-browser JWT or testing token.

### What a new signed-in user reaches on the empty backend

- Signed in, the marketing pages render as for a visitor (with "Dashboard" in the header instead of
  sign-in). `/dashboard` renders for the new user: theme toggle, "+ Create New", the walkthrough
  (Generate Text, Create an Image, Build a Carousel; Generate a Video, Clone Your Voice, Schedule a
  Post and Connect a Platform behind "Upgrade to unlock"), tutorials ("Getting Started 1/5"),
  "Set up your brand profile", activity and calendar links. The 300 s session reached `/dashboard`
  (depth 1) but explored only the start page (about 15 s per action), so the app's inner routes
  were not visited yet.
- What blocks getting further:
  1. **Clerk's development overlay "Organizations feature required"** ("Enable Organizations to use
     `useOrganization`") sits over `/dashboard`, `/ai-setup`, `/pricing` and `/developers`, signed in
     and signed out. The dev Clerk instance has Organizations off while the app uses them. Its
     "Enable Organizations" button would change the shared dev instance, so both pin configs now
     treat it as risky (mapped, never pressed). "I'll remove it myself" is already risky by the
     default `/remove/` pattern. The overlay stays, and its dialog is part of those states'
     signatures.
  2. **The user's first-run setup never happens**, by design. The app creates the user's Convex
     record and billing customer with `users:ensureUserSelf`, `signupAttribution:claimMine`,
     `clientProfiles:reconcileActiveWorkspace` and `autumn:createCustomer`, and the crawl drops
     all of them, as well as `POST /api/session/start` and `/api/gamification/streak`. Pages that
     need that record (brand profile, workspace, plan) will show their empty or error state. No
     data was seeded, as asked.
  3. Generation, scheduling, connecting platforms and upgrades are risky controls (generate,
     schedule, connect, upgrade, billing): mapped, never pressed.
- A longer signed-in chunk will show which inner routes render without the Convex user record.
  That needs no change: `queue add --config configs/flayr-pin-trial.json --viewports
  desktop,tablet,mobile --mode full --session-limit 1800 --repeat until-empty`.

Screenshots: every state of both sessions has one (14 and 10, in each run's `screens/`).
