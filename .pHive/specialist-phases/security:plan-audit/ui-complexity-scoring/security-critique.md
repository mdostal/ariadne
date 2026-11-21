# Security critique: ui-complexity-scoring (Epic 1), pre-exec plan audit

- Phase: `security:plan-audit`, workflow step `security-critique`
- Team: security-team (lead: team-lead; member: security-reviewer)
- skill_invoked: skills/security-review/SKILL.md
- Date: 2026-11-20
- Scope: a PLAN. No code exists yet for the new work. Citations point at story YAMLs, the structured outline, and the existing code the plan builds on. Story files were being edited for consistency during this audit, so line numbers may drift by a few lines; the design is what was judged.

Paths below are relative to `/pantheon/code/ariadne/`. `stories/` means `.pHive/epics/ui-complexity-scoring/stories/` and `outline` means `.pHive/epics/ui-complexity-scoring/docs/structured-outline.md`.

## Security Review Verdict: needs_revision

Two critical findings. Both are missing controls on the loopback UI that the plan can close by adding acceptance criteria to `ui-scaffold-guards`. Nothing requires a redesign.

## What was read

- outline Part 2 (C1 to C11, phases 1a to S3), Part 3b Security, Part 5 risks (R15, R16, R22, R23), Part 9
- `docs/design-discussion.md` section 3b
- Stories: ui-scaffold-guards, ui-read-lib-bridge, ui-measure-action, ui-priorities-editor, ui-suggestions-panel, flows-accept-cli, target-overlay-cli, crawl-run-queue, screenshot-capture, robots-txt-respect, host-rule-env. For context: read-lib-core, ui-state-detail, ui-crawl-progress, crawl-mode-full, viewport-presets-crawl-sets, breakpoints-auto, cogulator-engine-b-spike, statematcher-flow-config, flow-suggester
- Existing code: `src/safety.ts`, `src/crawler.ts` (launch and interception, 222-252), `src/lock.ts`, `src/store.ts`, `src/config.ts`, `src/cli.ts`, `src/browser/collect.js` (naming)
- Reference: `/pantheon/code/portunus/ui/proxy.ts`, `lib/host-guard.ts`, `lib/portunus.ts`, `scripts/check-bind.mjs`, `package.json`, `next.config.mjs`
- Host facts checked: `/pantheon` is `drwxr-xr-x mdostal`, umask 022, one human account (uid 1000), a tailscale interface and other services listening on `0.0.0.0`; `/pantheon` has 46 G free

One behaviour was verified by running Node 24 rather than assumed: `node:util parseArgs` in strict mode (what `src/cli.ts` uses today) throws `ERR_PARSE_ARGS_INVALID_OPTION_VALUE` for `--weight -20` and for `--route --target=other`, and accepts both in `--opt=value` form. Finding I2 depends on this.

## What the plan already gets right

- Host check on every method and every path, with no rebind override (`stories/ui-scaffold-guards.yaml:63-64`, design decision 1). This is stricter than portunus, where `proxy.ts:40-42` lets GET and HEAD through and `host-guard.ts:20` honours `PORTUNUS_UI_HOST`.
- Writes need a same-origin `Origin`, a loopback Host and `application/json`. That closes simple-request CSRF and forces a preflight that no route answers. No CORS headers are planned, which is correct.
- Every guard rejection is tested with raw `node:http` and an assertion that the stub CLI log stays empty.
- CLI spawns use an argv array, no shell, a first-argument allowlist, a 512-character bound and control-character rejection (`stories/ui-scaffold-guards.yaml:65`).
- Ids are allow-listed by regex before any filesystem access: job ids, 16-hex state and suggestion ids, slugs for targets, a name regex for curves.
- The enqueue route builds its argv server-side from `set.json`; no path, URL or free text from the client reaches `queue add` (`stories/ui-crawl-progress.yaml:28,99`). This removes the SSRF and arbitrary-config-read path from the UI.
- `screenshotPath` confines with `realpath`, rejects absolute and `..` stored paths, and has a symlink test (`stories/read-lib-core.yaml:28,98`). The route adds `nosniff` and `Cache-Control: private, no-store` (`stories/ui-state-detail.yaml:26,85`).
- Roots come only from `src/paths.ts`, never from request input (outline C11).
- The UI never writes files; `flows export` and `flows rename` are refused at the route (`stories/ui-suggestions-panel.yaml:78`).
- robots.txt fails closed on 5xx, network error and timeout; an opt-out needs a recorded reason.
- Existing crawler hardening stays: `serviceWorkers: 'block'` and `acceptDownloads: false` (`src/crawler.ts:231-233`), mutating requests aborted (`:244-246`), native dialogs dismissed.
- `runs/` is git-ignored; Cogulator is pinned to a commit SHA in its story.

## Findings

### Critical

- **[csrf]** `stories/ui-scaffold-guards.yaml:63` (also outline `:600`, `:815`) — The write guard is the plan's only CSRF defence, and framing bypasses it. No story sets `frame-ancestors`, `X-Frame-Options` or any Content-Security-Policy. A page on any origin can load `http://127.0.0.1:3200/progress` in an invisible iframe and get the user to click Resume, Cancel, Re-measure, Accept or Reject. Those clicks produce same-origin JSON requests from the framed page, so Host, Origin and Content-Type all pass and the CLI is spawned. The same missing header set leaves stored XSS (I1) with no second line of defence and lets other origins embed screenshot responses. Epic 2 adds `curves accept`, ratings and signed-in chunk enqueue behind the same guard.
  **Suggestion:** `ui/proxy.ts` sets, on every response including its own 403 and 415: a CSP with `default-src 'self'`, `script-src 'self'` plus a per-request nonce (no `unsafe-inline`, no `unsafe-eval`), `object-src 'none'`, `base-uri 'none'`, `form-action 'self'`, `frame-ancestors 'none'`; plus `X-Frame-Options: DENY`, `Cross-Origin-Resource-Policy: same-origin`, `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`. e2e asserts the headers on a page, an API route and the screenshot route, and that a cross-origin page cannot frame the UI.

- **[misconfiguration]** `stories/ui-scaffold-guards.yaml:32,34,71` — The bind address is the only network boundary, and the documented way to start the UI is not in the bind test. `check-bind.mjs` covers `npm start`, `npm run dev` and `npm run start:standalone` with an ambient `HOSTNAME=0.0.0.0`. `ariadne ui`, which the README will tell people to run, is specified only as "serves the standalone server on 127.0.0.1" (`:34`). A test that connects to 127.0.0.1 passes for a `0.0.0.0` bind too. Next's standalone `server.js` binds `process.env.HOSTNAME`, and falls back to all interfaces when it is unset, which is why portunus forces it in its npm script (`/pantheon/code/portunus/ui/package.json` `start:standalone`). The Host check does not help here: a LAN or tailnet client that connects directly sends `Host: localhost:3200` and no `Origin`, and passes every check. dragon has a tailscale interface and other services on `0.0.0.0`. There is no authentication behind the bind.
  **Suggestion:** add `ariadne ui` to the check-bind matrix with `HOSTNAME=0.0.0.0` and with `HOSTNAME` unset, asserting from `/proc/net/tcp{,6}` that the only listening address is 127.0.0.1. `ariadne ui` sets `HOSTNAME=127.0.0.1` in the child environment, has no host flag, and ignores `HOST` and `HOSTNAME` from its own environment.

### Informational

- **I1 [xss]** `stories/ui-state-detail.yaml:83` — Titles, headings, dialog names, control names, routes, `targetUrl`, suggestion names and evidence detail are attacker-influenced text (fully so for third-party sites in Epic 2). `src/safety.ts:71` shows `javascript:` hrefs are a real input. React escapes text by default, so nothing here is a vulnerability as specified, but no story forbids `dangerouslySetInnerHTML`, restricts which URLs become links, or plants hostile strings in the e2e data. Graph tooltips (S3) and legend text are the usual places this goes wrong.
  **Suggestion:** e2e data generator plants an `<img onerror>` payload, a `"><script>` payload and a `javascript:` href in a title, a control name, a dialog name and a route; every view's e2e asserts no dialog fires and the text renders literally. Crawled URLs become links only when the scheme is http or https, with `rel="noopener noreferrer"`. A repo grep test fails when `dangerouslySetInnerHTML` or a direct `innerHTML` assignment appears under `ui/`.

- **I2 [injection]** `stories/ui-priorities-editor.yaml:25-26,101` — The pinned argv passes free text and a negative number as separate tokens (`'--route', '/help*', '--weight', '-20'`) and puts a positional id after options with no `--`. Under the CLI's current strict `parseArgs` the negative weight and any pattern starting with `-` throw, so today this fails closed, but the e2e runs against a stub and will not notice. The likely repair (a lax parser) is what turns a pattern like `--target=other` or an id like `--json` into an option. The DELETE body's `id` has no stated validation. The spawn allowlist checks only the first argument, so `flows export --out <path>` and `flows rename` sit behind the same `flows` entry as accept and reject. `spawn('ariadne', ...)` resolves through `PATH`.
  **Suggestion:** the UI passes every option value as one `--opt=value` token and puts `--` before positionals; CLI parsers stay strict; the allowlist is on (subcommand, verb) pairs; priority ids match `^p-[0-9a-f]{8}$` in the route and the CLI; the CLI refuses person-only verbs when called with `--source ui`; `ariadne ui` hands the server an absolute CLI path.

- **I3 [csrf]** `stories/ui-crawl-progress.yaml:105` — The design allows "a server action or GET re-render" for refresh. A Server Action is a POST with a `text/plain` or multipart body and a `Next-Action` header, so the proxy answers 415. The risk is the fix: exempting `Next-Action` requests from the content-type rule reopens the no-preflight CSRF path and exposes the React Flight request decoder, which has had a pre-auth RCE class of bug, to any POST.
  **Suggestion:** no Server Actions anywhere in `ui/`; a test greps for `'use server'`; the proxy never special-cases `Next-Action`.

- **I4 [input-validation]** `src/config.ts:184`, `src/crawler.ts:256,280` — A crawl config's `target`, `role.name` and viewport names are only checked for presence, then joined into the run directory, the set id and (for `target`) `ARIADNE_HOME/targets/<target>/`. `target: "../../x"` writes outside the runs root, and a target with a space or capital letter yields a snapshot the read library's id allow-list can never open. On the read side only `screenshotPath` has a stated realpath and symlink rule; `loadGraph`, `loadScores`, `loadFeatures`, `loadSetScores`, `loadProgress` and `loadCurves` rely on regexes alone.
  **Suggestion:** config validation requires slugs for the three names; every ReadApi function that takes an id or a path goes through one validator plus `confine()`.

- **I5 [misconfiguration]** `stories/host-rule-env.yaml:70-71`, `src/store.ts:12` — Nothing sets file modes. With umask 022 every screenshot, overlay, queue file, job status and job log is world-readable, under a default home named `/pantheon/shared/ariadne/home`. `QueueJob.args` is validated when written and executed later in-process by the worker (outline `:435`), with no re-validation and no ownership check. dragon has one human account today, so the exposure is small; the same resolver creates `ARIADNE_HOME/secrets/` for Epic 2 (outline `:1186`).
  **Suggestion:** directories 0700 and files 0600 under `ARIADNE_HOME` and the runs root; the worker re-validates a `QueueJob` and refuses one it does not own or that is group or world writable.

- **I6 [secrets]** `stories/screenshot-capture.yaml:18,108,110` — Only `input[type=password]` is always masked. A show-password toggle turns the field into `type=text`; one-time-code and card fields, and password fields inside iframes, are not covered. The crawler types configured values into inputs (`src/crawler.ts:543`) before the shot. Epic 1 crawls are signed-out, so this is low today, but the mask defaults and the `screenshots` config shape are set here and inherited by Epic 2's signed-in pages. There is also no upper bound on capture height: above 16,383 px the story switches to PNG with no limit, so one very tall or infinitely scrolling page costs unbounded memory and disk.
  **Suggestion:** default masks keyed on `autocomplete` as well as `type`, applied in all frames, covering every field the crawler typed into; a test that a masking failure stores `screenshot: null`; a `screenshots.maxHeightPx` cap.

- **I7 [misconfiguration]** `stories/crawl-run-queue.yaml:112`, `stories/ui-crawl-progress.yaml:27`, `stories/crawl-mode-full.yaml:15-16` — Resource exhaustion. The UI's Resume enqueues `--repeat until-empty` with no `--max-chunks`; full mode's total caps are "unset = unlimited"; nothing checks free disk, queue length, or how many measure jobs are running. One click (or one clickjacked click, see the first critical finding) starts a crawl that screenshots at three viewports until the 46 G on `/pantheon` is gone. A crawler trap on the target makes this attacker-driven in Epic 2.
  **Suggestion:** UI-created jobs always carry a finite `--max-chunks`; the worker checks a free-space floor before each cycle; full mode has a hard per-member state ceiling; one active measure job per id; a bounded queue.

- **I8 [dependency]** `stories/ui-scaffold-guards.yaml:60` — `next` is pinned exactly; `react`, `react-dom` and the dev dependencies use carets, and no story commits `ui/package-lock.json`, uses `npm ci`, or runs an audit. Next.js is the entire trust boundary here and has a history of middleware-bypass and RSC bugs. Cogulator is SHA-pinned in its story (`stories/cogulator-engine-b-spike.yaml:15,29`), though the outline (`:739`) says only "git dependency"; a git dependency can still run install scripts.
  **Suggestion:** exact pins and a committed lockfile for `ui/`, `npm ci` in every scripted install, an `npm audit --omit=dev` gate, and `--ignore-scripts` plus a recorded licence for Cogulator.

- **I9 [input-validation]** `stories/statematcher-flow-config.yaml:127`, `stories/flow-suggester.yaml:85` — A glob `*` becomes regex `.*`. A 200-character pattern with many stars backtracks polynomially against long routes, inside the crawler at every rescore and in the read path. Patterns arrive from the UI priorities editor and, through accepted suggestions, from crawled control names: a control literally named with `*` becomes a wildcard matcher nobody wrote.
  **Suggestion:** linear-time glob matching or a low cap on stars; the suggester never emits `{ re }` matchers and never lets a crawled `*` act as a wildcard.

- **I10 [ssrf]** `stories/robots-txt-respect.yaml:12,113`, `stories/breakpoints-auto.yaml:29,77` — The UI cannot supply a URL, which is the important part and is right. Two smaller gaps: the robots.txt fetch has no stated redirect limit, size cap or scheme check, and `ariadne breakpoints <url>` does not say http and https only. Both matter more once Epic 2 points the crawler at third-party origins.
  **Suggestion:** at most 5 redirects, a 500 KiB body cap and http(s) only for robots.txt; `breakpoints` rejects other schemes before launching a browser.

- **I11 [misconfiguration]** `src/lock.ts:30,50`, `stories/crawl-run-queue.yaml:116,120`, `stories/flows-accept-cli.yaml:90` — Time-of-check races that the queue and the UI make more likely than they are today: two processes can both remove a stale lock and both acquire it; the overlay is read, modified and written with no lock, and the UI can now fire two writes at once; crash detection needs a dead pid, so a reused pid leaves a job "running" forever.
  **Suggestion:** stale takeover by rename-and-verify; an overlay write lock; staleness judged by heartbeat age alone after a longer threshold.

- **I12 [logging]** `stories/ui-scaffold-guards.yaml:29`, `stories/ui-measure-action.yaml:116` — Guard rejections are not logged, so a rebinding or CSRF attempt leaves no trace. `GET /api/jobs/[id]` returns the raw `JobStatus`, including `error.message` and an absolute `lastRunDir`, even though the page never renders them. Job logs have no size bound.
  **Suggestion:** one log line per 403 or 415 (method, path, Host, Origin, never the body); the API returns a projection without `error.message`; job logs are capped.

- **I13 [misconfiguration]** `stories/ui-scaffold-guards.yaml:24,58` — The story must "satisfy every condition in its security-plan-audit.md" at `.pHive/design/ariadne-ui-g1/security-plan-audit.md`. That path does not exist; this audit's verdict is written to `.pHive/specialist-phases/security:plan-audit/ui-complexity-scoring/verdict.md`. As written the gate condition resolves to an empty file set.
  **Suggestion:** point the story at the real verdict path, or have the orchestrator place a copy at the path the story names.

## Area-by-area assessment

| Area asked for | Assessment | Findings |
|---|---|---|
| DNS rebinding, Host on all methods | Sound. Exact-match loopback set, all methods and paths, no override. | none |
| CSRF on writes | Sound against cross-origin requests. Bypassed by framing. | Critical 1, I3 |
| CORS | Correct: no CORS headers anywhere. Add CORP so responses cannot be embedded. | Critical 1 |
| Network boundary | Bind is the only control and `ariadne ui` is not in the bind test. | Critical 2 |
| Path traversal, symlink escape | Screenshot path is well designed. Write-side names and the other read functions are not covered. | I4 |
| Command and argument injection | No shell, good. Option injection and verb allowlist need pinning. | I2 |
| File-write surfaces | Atomic writes, single CLI writer. Modes, ownership and three races are open. | I5, I11 |
| Secrets and PII in screenshots and logs | Acceptable for signed-out Epic 1. Mask defaults too narrow for what Epic 2 inherits. | I6, I12 |
| SSRF and crawl-start abuse | UI cannot name a URL or a config path. Minor hardening left. | I10 |
| XSS from crawled content | Safe by framework default, unverified, no CSP. | Critical 1, I1 |
| Supply chain | Next pinned, Cogulator SHA-pinned. Lockfile, audit and install scripts open. | I8 |
| Resource exhaustion | Unbounded by default from the UI. | I7, I6 (height), I9 |

## Summary

The trust model is right: loopback only, Host checked on every request, writes same-origin JSON, the UI reads through a confined library and writes only by spawning a validated CLI. Two controls are missing and must be in `ui-scaffold-guards` before it starts. First, nothing stops another site from framing the UI, which defeats the write guard and leaves XSS without a backstop. Second, the one thing standing between the write API and the network, the bind address, is not verified for the command people will actually run. The informational findings are hardening that belongs in the named stories; several of them (file modes, mask defaults, the argv convention, resource ceilings) become blocking at Epic 2's G2 and G3 if they are not built now.
