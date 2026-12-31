# Code review, iteration 2: motion-offer-page (cb57cf0..14befd4)

Step: `review` (reviewer), `/plugin-hive:review` (skills/review/SKILL.md), rubric hive/references/rubric-format.md. Read-only.
Inputs: iteration 1 `review.md` (needs_revision, 1 critical) and `security.md` (passed, 8 informational); fix commits
`abdbfb0`, `5b49811`, `679b88f`, `14befd4` (`git diff cb57cf0..origin/motion-offer-page`, 18 files, +546/-96). The worktree
HEAD is 14befd4 (= origin). The checkout was not changed.

## Verdict: needs_optimization

No critical findings. The iteration 1 critical is fixed correctly and tested. One improvement: the acceptance spec
(`motion-offer-page.feature`) now contradicts the code on CORP and has no partial-save scenario. Fixing it is a doc-only
change, and verify needs it.

## Iteration 1 critical: partial save reported as "Nothing was written". FIXED

- **Pre-checks before either write** (`src/motion/cli.ts:425-460`): the picks-file reader, the house-defaults reader
  and limits (`houseDefaultsText`), `accessSync(W_OK)` on the snapshot folder, and, only for "my default",
  `ensurePrivateDir` plus `W_OK` on the house-defaults folder. All of these run before `writeMotionPicks` (line 462).
  Each refusal is an honest "nothing written". (The house-defaults folder may be created first. That is harmless and
  not a file.)
- **Partial-save answer** (cli.ts:464-475): the second write is injectable (`deps.writeDefaults`). A
  `HouseDefaultsError` returns `invalid-config`, and any other error returns `internal`. Both carry
  `field: house-defaults.yaml` and `written: ["motion-picks.json"]`. The message is "saved only in part:
  motion-picks.json was written; house-defaults.yaml was not (…)", with no "nothing written". The reason goes through
  `failReason`, which cuts paths to their last part. The `refuse()` helper is no longer used here.
- **Route** (`ui/lib/motion-picks.ts:56,76`, `picksAnswer`): the partial-save check runs before the 409/400 field
  mapping. Only the exact shape is forwarded (`written.length === 1`, `[0] === "motion-picks.json"`, field fixed), as
  409 or 500. The message, stderr and paths are never forwarded. Unknown codes fall back to `internal`.
- **Page** (`OfferForm.tsx:184,778`): fixed `PARTIAL_TEXT`, with no "Nothing was written" and no CLI text. The picks
  are marked saved (true: the picks file holds everything sent). The status is `partial` inside `role=status`, and the
  save line reads "Saved in part at …". An edit resets it to idle. The Save button is not gated on `dirty`, so "Save
  again to try once more" works. An empty `date` is handled (`w.date ? … : ""`, line 932).
- **Tests**: CLI file swapped between check and write (invalid-config, swapped file kept, no HOME in output, no temp
  files left), EACCES on the second write (internal), unwritable house-defaults folder and unwritable snapshot
  folder (nothing written, no `written` list, root-skipped), `picksAnswer` mapping plus odd shapes rejected, a
  runAriadne round trip, a source check that `PARTIAL_TEXT` has no "nothing was written", and an e2e case for both
  codes (not run here, as instructed).

## Iteration 1 improvements and nits

| Item | Status |
|---|---|
| Embed rebuilt per request, 82 ms | Fixed: linear `elementSpans` and `removeSpans`, page cached per stamp, bounded LRU of built embeds. Measured below. |
| Cookie forward risk (D8 note) | Skipped. Reasonable: the planned token (`ariadne-distribution` `ui-per-launch-token`, decisions.md:625) is an HttpOnly cookie, so private scripts cannot read it, and the proxy's Origin and Sec-Fetch-Site checks still gate writes. See nit N2. |
| AC4 token half deferred | Skipped. Reasonable: the feature already says the token does not exist yet (`motion-offer-page.feature:75,817`). |
| House-defaults lost-update refusal | Skipped. Reasonable: it conflicts with the documented last-save-wins (`docs/motion-offer.md` §Saving). |
| `<title>` `$`-pattern | Fixed: a replacer function plus `escapeTitleText`. Tests cover `$'`, `` $` ``, `$&`, `</title>`, `<`, `>`, a bare `&` and existing references. |
| security-headers comment | Fixed (and the guard-exceptions comment too). |
| `rmSync` in `finally` | Fixed: the cleanup now runs only on the failure path (`catch` → rm → rethrow). |
| TTY stdin hang | Fixed (cli.ts:316): exit 2 with the usage, only when no `readBody` is injected. Tested by forcing `isTTY`. |
| Security I3 (hashes from output) | Fixed: an output inline script that is not in the source page's set is a 500, for public and private embeds. |
| Security I5 (inherited origin) | Fixed: `uiServerEnv` and `register()` both delete it, and `register()` sets it from `host.origin`. |
| Security I6 (CORP, frame-ancestors) | CORP is now `same-origin`. Narrowing frame-ancestors was skipped. See nit N1. |

## New code checked for regressions

- **Embed cache** (`src/motion/demo-host.ts:366-420`):
  - It is bounded: 512 entries, 32 MiB, and the byte count stays consistent on insert and evict.
  - An entry bigger than the byte bound is never kept.
  - The key is (commit + sha256 of the page, option, reduce, theme). The theme is normalised to light, dark or null by
    `embedQuery`, so the query cannot grow the key space.
  - The page is re-read when commit, dist, dev, inode, size or mtime changes. A new pin or edited content gives a new
    key, so stale entries become unreachable and age out of the LRU.
  - An unknown id returns 404 without a build (a superset id set, consistent with ID_RE).
  - Private embeds are never cached.
  - A failed integrity check throws before anything is stored, and the handler's catch answers a bare 500 (private
    headers included).
- **Real-pin check** (scratch `review/bench/bench2.ts` against
  `/pantheon/shared/ariadne/home/deps/motion-catalogue/f394dc9…/catalogue.html`):
  - 179 ids × reduce × 3 themes gives 1074 embeds built, 0 null, and **0 refused by the new inline-script check**.
  - The build takes **2.3 ms each** (82 ms before).
  - The largest embed is 27 KB of text, about 44 KB in memory, so 512 entries fit in about 23 MB.
  - The page has 3 inline scripts, and `FRAME_HEAD` adds only external scripts.
- **CORP same-origin on private files**:
  - The app sets no COEP, so CORP does not apply to the iframe navigation.
  - The private page's subresources are same-origin on the demo host (allow-same-origin), and `/host/*` carries no
    CORP. The app loads `/private/*` only as an iframe `src` (`ui/lib/motion-offer.ts:198`). So the private frame and
    its modules still load.
  - The unit tests assert the new header on every `/private/*` answer.
- **Inherited demo origin and the app's own port**:
  - The `delete` comes before `ensureDemoHost`, and the origin is re-set from the returned host. So a second
    `register()` in one process (registry hit) still publishes the origin.
  - `demoHostOrigin` returns null when the port equals `PORT`. `uiServerEnv` sets `PORT`, so this works under
    `ariadne ui`.
  - Tests cover the CSP falling back to `'none'`.
- **TTY refusal**: when the UI spawns the CLI, stdin is a pipe, so `isTTY` is undefined. Every test passes `readBody`.
  No false refusal.

## Findings

### Critical
None.

### Improvements
- **I1 [testing/spec drift]** `.pHive/epics/motion-grading/specs/motion-offer-page.feature:471,512-513`: the feature
  still requires `Cross-Origin-Resource-Policy "same-site"` on every `/private/*` answer, but the code and its tests now
  send `same-origin`. The feature and the story also have no scenario for the new partial-save contract (the CLI
  `written` envelope, route 409/500 with `written`, the page's fixed words) or for the pre-write folder checks.
  `docs/motion-offer.md` was updated, but the acceptance spec that verify maps to evidence was not. A verify run would
  either fail the CORP claim or have no AC for the critical fix. Fix: change both lines to `"same-origin"`, and add
  `@ac2/@ac3 @edge` scenarios for the partial save and the unwritable folders that point at the new tests.

### Nits
- **N1 [security]** `src/motion/demo-host.ts:73`: the reason given for skipping a narrower frame-ancestors ("register()
  can't know the app port") is weaker than stated. This branch now trusts `process.env.PORT` as the app's port
  (`demo-origin.ts` `demoHostOrigin`), and `uiServerEnv` always sets it. When `PORT` is set, `/private/*` could
  narrow frame-ancestors to `http://127.0.0.1:$PORT http://localhost:$PORT`. Low impact: CORP same-origin now blocks
  inclusion, and frame.js posts only non-sensitive data. Optional.
- **N2 [security, forward]** add one line to the `ui-per-launch-token` backlog item: SameSite=Strict does not separate
  loopback ports, so the cookie is sent from the private demo frame's origin. The token must stay HttpOnly, and the
  proxy's exact-Origin and Sec-Fetch-Site same-origin checks must stay in front of it.
- **N3 [clarity]** `test/motion-demo-host.test.ts` ("the real pin's options fit, with reduced motion",
  `EMBED_CACHE_MAX >= 179 * 2`): with the 3 theme values there are 1074 keys, so the cache can churn across
  themes. That is harmless at 2.3 ms a build, but the comment overstates it.

## Tests run (read-only)
`cd /pantheon/code/worktrees/ariadne/motion-offer-page && TMPDIR=/pantheon/scratch/tmp ARIADNE_SANDBOX_HOME=/pantheon/scratch/ariadne/sandbox-home/offer-page scripts/env.sh node --import tsx --test test/motion-picks-cli.test.ts test/motion-demo-host.test.ts test/ui-motion-picks.test.ts test/motion-offer-page.test.ts test/ui-motion-demo-host-guard.test.ts test/ui-ariadne-argv.test.ts`
gave **74 pass, 0 fail** (63 in iteration 1, plus the new cases). `… --test test/motion-offer.test.ts test/tree.test.ts`
gave **160 pass, 0 fail**. Benchmark: `review/bench/bench2.ts` (scratch only), results above. No UI build or e2e was run
(as instructed).

## Summary
The critical is fixed properly. Every check for both files runs before the first write. A failure inside the second
write returns a distinct partial-save envelope that the route forwards in exact shape only, and the page states it in
fixed, honest words. All of this is covered at CLI, route and e2e level. None of the hardening introduced a
regression: the bounded, correctly keyed cache never caches private embeds, the integrity check passes all 1074
real-pin embeds, CORP same-origin does not break the private frame, and the origin and TTY guards are sound. What
remains is updating the feature file to match (I1) and three optional nits.

Findings: critical 0, improvements 1, nits 3.
