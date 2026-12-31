# Ariadne test baseline

Written by the plugin-hive test scout on 2026-12-30 (story motion-grading/judge-wiring). Update it when the test setup changes.

## Project structure
- `src/`: TypeScript CLI (`src/cli.ts`, `bin/ariadne.js`). Subsystems in folders: `crawl/`, `quality/` (`ariadne check`, findings.json), `judge/` (`ariadne judge`, tools-judge.json, contract J1), `read/`, plus `summary.ts`, `ui-laws.ts`, `paths.ts`, `config.ts`.
- `ui/`: Next.js review UI with its own package.json and Playwright e2e (`ui/e2e`, `ui/playwright.config.ts`).
- `configs/`: pins and configs (for example `configs/dostal-tools.json`).
- `docs/`: contracts (for example `docs/judge.md`).
- `.pHive/`: epics, stories, behaviour specs (`.pHive/epics/<epic>/specs/<story>.feature`), episodes.

## Tech stack
Node 24, TypeScript (tsx at runtime, `tsc --noEmit` to typecheck), Playwright Chromium for crawls, Next.js for ui/.

## Test infrastructure
- Root unit and integration tests: `node:test` with `node:assert/strict`, run by `npm test` = `node --import tsx --test --test-concurrency=1 'test/**/*.test.ts'`. There are about 136 files in `test/`.
- Always run through `scripts/env.sh`, for example `scripts/env.sh npm test`. It points TMPDIR, HOME (a sandbox), ARIADNE_HOME, the npm and Playwright caches and the XDG caches under /pantheon. `pretest` and `posttest` fail a run that spills into /tmp or leaves files in the sandbox HOME.
- Typecheck: `npm run typecheck` (tsc, tsconfig includes src, test and spikes). ui e2e: `npm run test:ui` (needs `npm --prefix ui ci` and browsers).
- There is no root lint or build script.
- Fixtures live in `test/fixtures/` (judge fakes, parity-app, golden, pages, a server). Shared builders are in `test/chart-helpers.ts` (`graph`, `state`, `ctl`).

## Known patterns
- Test names are the behaviour-spec scenario titles, word for word. Each file's header comment names the feature file it covers.
- Tests inject dependencies (for example `JudgeDeps`: `findCheckout`, `loadMotion`, `runCompliance`, `runCta`) or use fake checkouts in temporary folders. No mocking library is used.
- Each test removes its temporary folders in a `finally` block. `withEnv` sets and then restores environment variables.
- A test that needs a private dependency is skipped with a reason, `{ skip: ENV ? false : '<reason>' }`, and runs when the environment variable is set (for example `ARIADNE_DOSTAL_TOOLS_DIR`).

## Test Frameworks (updated 2026-12-30)
- node:test with node:assert/strict through tsx. Confirmed working through `package.json` `scripts.test`.
  - Last verified on 2026-12-30 at 2f34087 (story motion-grading/judge-wiring).
  - Story files: 55 tests, all 55 pass with the pin checkout.
  - Full suite at HEAD, split into 3 runs: 2620 tests, 2489 pass. Every failure was host setup or load (see below).
- Playwright ui e2e: not run in this session (no UI change). It has not been confirmed since this baseline was written.

## Running the full suite (updated 2026-12-30)
- A background command stops at 2 hours. A serial `scripts/env.sh npm test` takes 3.5 to 4.2 hours on this host, so **split the suite**:
  1. Start `npm test` and let it run until the cap.
  2. List the files it did not finish.
  3. Run those files with `scripts/env.sh node --import tsx --test --test-concurrency=1 <files>`. Split them into more than one run if they would pass the cap.
  4. Check with `comm` that the lists together hold every `test/**/*.test.ts`. Keep one log per run.
- Split runs call node --test directly, so npm's `pretest` and `posttest` guards do not run in them. npm also skips `posttest` after a failing run. After a split run, run `node scripts/check-tmp-spill.mjs` and `node scripts/check-sandbox-home.mjs` through `scripts/env.sh` by hand.
- There is no root `lint` or `build` script. npm answers "Missing script". Record that as "no script", never as a pass.
- Freezing other agent work during test runs (quiet.sh) is allowed and cuts the load flakes listed below.

## Load-flaky tests (updated 2026-12-30)
Before you call one of these a bug, re-run the file alone or in a smaller run. Count it as transient only when the re-run passes.
- `test/modes.test.ts`, AC1 (`crawl --mode full --session-limit 4`, resumed until complete): on a loaded host each 4-second session explores about one state, and the test fails with "still not complete after 15 sessions". AC8 then fails too, because it depends on AC1. Both pass on a quieter run.
- `test/queue.test.ts`, "a session that cannot explore one state within the session limit (host load fine) ...": the first cycle records a stall (`{stalls: 1}` where `null` is expected). The file passes when run alone (37/37).

## Known host-setup failures (updated 2026-12-30; these are not story bugs)
- `test/host-rule.test.ts`, "env.sh exports the defaults under the root ...": since 2026-12-25, `/pantheon/scratch/ms-playwright` has been a link to `/pantheon/scratch/cardea/browsers`. env.sh exports canonical paths, so `PLAYWRIGHT_BROWSERS_PATH` comes out as the link's target, and the test expects the link. It fails when run alone too. Note: `.pHive/test-artifacts/motion-grading/judge-wiring/bugs/bug-001-host-rule-playwright-symlink.md`.
- `test/ui-sandbox*.test.ts` (4 files, 37 failures plus 11 cancelled): `ui-sandbox.sh` refuses with `no-node-on-path`. The nvm node 24 lives under home, so the server PATH falls back to `/usr/bin:/bin`, and the system node there is v22. This stays red until a node 24 or later is installed outside home and temp. Note: `.pHive/test-artifacts/motion-grading/judge-wiring/bugs/bug-002-ui-sandbox-node24.md`.

## Test Patterns (updated 2026-12-30)
- A fake dostal-tools checkout: a temporary folder holding a fake `scripts/ui/cta_check.mjs` and a `motionCheckout` with a built dist. Tests inject it through `JudgeDeps` (`findCheckout`, `loadMotion`, `runCompliance`, `runCta`). This lets the default suite prove what the real-package test proves, without the private package.
  - Source: motion-grading/judge-wiring. Framework: node:test. Example: `test/fixtures/judge/fakes.ts`, used by `test/judge-cta.test.ts` and `test/judge.test.ts`.
- A gated real-package test passes only when the env var is set. Run it separately and cite its own log, because the full suite always skips it. Example: `ARIADNE_DOSTAL_TOOLS_DIR=<checkout at the pin> scripts/env.sh node --import tsx --test --test-name-pattern='real package at the pin' test/judge.test.ts`.

## Regression Suite
- "A checkout at the pin gives pinned true, a catalogueKind on every option and a checked cta part (fakes)": covers judge-wiring AC-1 in the default suite.
  - Path: `test/judge.test.ts`
  - Added: 2026-12-30, from motion-grading/judge-wiring

## UI e2e (updated 2026-12-31, story motion-grading/motion-offer-page)
- Playwright ui e2e confirmed working on 2026-12-31 at `acfdcd0`: `ARIADNE_E2E_SLOT=3 TMPDIR=/pantheon/scratch/tmp scripts/env.sh npm --prefix ui run test:e2e -- <spec files>`. The webServer runs `npm ci`, the build and the standalone server itself, which takes about 2 minutes before the first test. Check that the slot's lock (`/pantheon/scratch/ariadne/ui-quality/slots/slot-<n>.lock`) and ports (3301 + 3 * (slot - 1), three ports) are free.
- Since 2026-12-31 `posttest:e2e` (`scripts/check-sandbox-home.mjs`) exits 1 after green tests: `/pantheon/scratch/ariadne/sandbox-home` holds `.local` (2026-12-09) and `.config` (2026-12-09, 2026-12-18), left by older runs. This is host setup, not a story bug. Read the "N passed" line, not the exit code.
- Patterns:
  - Fixture graphs have `screenshot: null`. To exercise a screenshot, give a state `{ path: "screens/<id>.png", ... }` and write the file. The reader accepts only `screens/<name>.webp|png` (`src/read/validate.ts`).
  - With `raw()` (ui/e2e/helpers.ts), set `Content-Length` yourself for a DELETE with a body. Node does not frame it, and the server answers 400 from its parser.
  - Under ui/ (ui/e2e included), no file may contain `motion-kit`, `options.css`, `catalogue.html` or `data-cat-`. `test/ui-motion-demo-host-guard.test.ts` fails on any of them.
  - A demo frame is cross-origin, but `frame.evaluate` works (Chromium). `window.parent.postMessage` from inside the frame is how to send messages "from that frame".
- The motion offer's e2e lives in `ui/e2e/motion-offer.spec.ts` (developers, 28 tests) and `ui/e2e/motion-offer-ac.spec.ts` (test swarm, 32). Both rebuild the fixtures from `ui/e2e/fixtures/make-motion-offer.ts` in beforeAll. Together they take about 4 minutes.

## Regression Suite (added 2026-12-31)
- "AC2 (metric motion.offer.page_saves): a save from the offer page holds a pick for every offered kind": `test/motion-offer-page.test.ts`, the story metric (from motion-grading/motion-offer-page).
- "AC1 @edge @security: a message from another card's frame, or one not well formed, changes no card" and "AC4 @security: a demo frame cannot write": `ui/e2e/motion-offer-ac.spec.ts`.

## motion-offer-page promotion (2026-12-31, test swarm step 8)

### Test Frameworks (updated 2026-12-31)
- node:test (tsx): confirmed again at `3527358` (story motion-grading/motion-offer-page). The 12 story files and guards: 153/153 pass. The full suite (143 files, 2728 tests) at `0ee1726`: every failure left is a known host failure (below).
- Playwright ui e2e: the **full** ui e2e confirmed at `3527358`: `scripts/env.sh npm --prefix ui run test:e2e`, 457/457 passed in 13.7 min, 1 worker, retries 0.
  - Last verified: 2026-12-31. Pass rate: 100%.

### Running the suites (updated 2026-12-31)
- Give each run its own sandbox HOME: `ARIADNE_SANDBOX_HOME=/pantheon/scratch/ariadne/sandbox-home/<run name>` (env.sh validates it under the root, creates it 0700 and exports it as HOME). Then `posttest:e2e` (`check-sandbox-home`) passes, because the stale `.local` and `.config` in the shared `/pantheon/scratch/ariadne/sandbox-home` are not in the run's folder. This replaces the "read the N passed line, not the exit code" advice above for runs that set it.
- The serial `scripts/env.sh npm test` reached file 67 of 143 in about 100 minutes on a loaded host. What worked: stop it, then split the files it did not finish into four parts balanced by earlier per-file durations and run them in parallel, each with its own TMPDIR and sandbox HOME (`run-part.sh` in `/pantheon/scratch/ariadne/motion-intake-1228/offer-page/test/`). The four parts took about 14 minutes. Run pretest once before them and posttest (check-sandbox-home, check-tmp-spill) once after.
- Repeat a suspect e2e file before calling it stable: `scripts/env.sh npm --prefix ui run test:e2e -- e2e/<file> --repeat-each=10 --reporter=line`.

### Test Patterns (updated 2026-12-31)
- A new route under `ui/app/` must have a view entry in `scenarios/ui-quality/views/` or be a named pending route in `test/ui-quality-manifest.test.ts` (as Offer, Quality and Sets are), and the file counts there move with it. Otherwise 4 of the 57 tests fail.
  - Source: motion-offer-page (de92d4b). Framework: node:test. Example: `test/ui-quality-manifest.test.ts`.
- No `requestAnimationFrame(` in `ui/app` or `ui/lib` except `app/components/LogoFold.tsx`: `test/ui-fold-guard.test.ts` matches any call, even one that animates nothing. Defer with a zero timeout, or do the work in the event handler.
  - Source: motion-offer-page (0e53d4b, 3527358). Framework: node:test. Example: `ui/app/motion/offer/OfferForm.tsx` (`jumpTo`).
- An exact-CSP e2e assertion lists every directive. When a decision adds one (D8 added `frame-src` for the motion demo host), update the expected map and the test title, and keep the rest exact. Re-run the whole spec file: `graph.spec.ts` is serial, so one failure skips 19 tests.
  - Source: motion-offer-page (7571f09). Framework: Playwright. Example: `ui/e2e/graph.spec.ts:669`.
- Keyboard e2e on a client form: wait for a hydration marker before pressing keys (OfferForm sets `data-ready` on `[data-save]` once mounted). A server-rendered form is visible before it hydrates, and keys pressed then do nothing. Chromium also defers its own fragment focus until the page has loaded (late iframes), which can pull focus back mid-test; jump links that focus their target synchronously avoid it.
  - Source: motion-offer-page (3527358). Framework: Playwright. Example: `ui/e2e/motion-offer.spec.ts` `open()` and the keyboard test at line 440.

### Regression Suite (added 2026-12-31, from motion-grading/motion-offer-page)
- "every control is reached by keyboard: jump list, Pick, ratings, note, default and Save": covers motion-offer-page AC1 and AC2 keyboard reach. Was flaky before 3527358, 280/280 on repeat-10 after.
  - Path: `ui/e2e/motion-offer.spec.ts:440`
- "the graph page's CSP is ui-scaffold-guards' policy plus worker-src 'self' and the demo host's frame-src only": the app-wide CSP after D8.
  - Path: `ui/e2e/graph.spec.ts:669`

### Known host-setup failures (checked again 2026-12-31)
- Still red, unchanged: `test/host-rule.test.ts` (ms-playwright symlink, 1 fail) and `test/ui-sandbox*.test.ts` (no node 24 on /usr/bin, 37 fail plus 11 cancelled). Records: `.pHive/test-artifacts/motion-grading/motion-offer-page/bugs.yaml` bug-004, bug-005.

### Not promoted
- The 3 gated skipped node tests (unverified here), the host-red expectations above, and frame.js's live `prefers-color-scheme` listener (no test exists; `ui/e2e/motion-offer.spec.ts:531`'s comment names a test that is not there).
