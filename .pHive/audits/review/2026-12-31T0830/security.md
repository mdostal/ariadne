# Security review: motion-offer-page vs origin/dev (head cb57cf0)

Dimension `--security` of /plugin-hive:review. Persona hive/agents/security-reviewer.md; procedure skills/security-review/SKILL.md (security-critique, then synthesis per hive/workflows/security-audit.workflow.yaml). Read-only on code.

## Security Review Verdict: passed

## Evidence gathered

- Code read: src/motion/demo-host.ts, demo-origin.ts, demo-host/frame.js, ui/instrumentation.ts, ui/lib/security-headers.ts, ui/proxy.ts, ui/lib/host-guard.ts, ui/app/api/motion/picks/route.ts, ui/lib/ariadne.ts (diff), ui/lib/motion-picks.ts, src/motion/picks-body.ts, src/motion/cli.ts (picks verb), src/motion/house-defaults.ts (writer), src/paths.ts (writePrivateAtomic, ensurePrivateDir), ui/app/motion/offer/OfferForm.tsx (frames, message listener, screenshot links), ui/lib/motion-offer.ts (frame src), test/ui-guard-exceptions.ts.
- Live probes, read-only, against the running build (app 127.0.0.1:3417; demo host `http://127.0.0.1:39979` from the offer page's `frame-src`):
  - App CSP: `frame-src http://127.0.0.1:39979`, `frame-ancestors 'none'`, `X-Frame-Options: DENY`.
  - `/public/<pin>/LICENSE` 200 with `sandbox allow-scripts`, ACAO `*`, nosniff, no-referrer, immutable cache.
  - `/private/embed/x` 404 still carries `sandbox allow-scripts allow-same-origin`, CORP `same-site`, `no-store`, no ACAO.
  - Path traversal: `..%2f..%2f`, raw `../../` (`--path-as-is`), `//etc/passwd`, `.git/config`: all 404. An absolute-form request target is also 404.
  - Host (DNS rebinding): `evil.example:<port>`, `127.0.0.1` with no port, `foo.localhost:<port>` are 403. POST is 405.
  - Embed `/public/<pin>/embed/kit-thread-edge`: three inline hashes plus `'self'`, `connect-src 'none'`, `form-action 'none'`, no-store. Built in about 100 to 120 ms per request.
- Tests: `TMPDIR=/pantheon/scratch/tmp ARIADNE_SANDBOX_HOME=/pantheon/scratch/ariadne/sandbox-home/offer-page scripts/env.sh node --import tsx --test test/motion-demo-host.test.ts test/ui-motion-picks.test.ts test/ui-motion-demo-host-guard.test.ts test/ui-ariadne-argv.test.ts`: 40 pass, 0 fail.
- Repro (pure function, no I/O): `buildEmbed` with an h3 of `A $' B` inserts the rest of the document into `<title>` (see I2).

## Findings

### Critical

None.

### Informational

- **I1 [auth]** `src/motion/demo-origin.ts:50`, `src/motion/demo-host.ts:38` — Private frames run with origin `http://127.0.0.1:<demo port>`. That is the same site as the app, and cookies are scoped by host, not port. No cookies exist today, so nothing is exposed. The risk comes later: if the per-launch UI token (backlog `ui-per-launch-token`) is a cookie that scripts can read, private demo scripts could read it. If it is HttpOnly, requests from the private frame would still carry it. Those requests are already blocked by `connect-src 'none'`, `form-action 'none'`, and the proxy's `Sec-Fetch-Site` same-origin and exact Origin checks (`ui/proxy.ts:41-51`).
  **Suggestion:** In `ui-per-launch-token`, do not use a cookie (keep a header token), or make it HttpOnly with the `__Host-` prefix. Keep the proxy's same-origin check as the gate. Add a test that a same-site (`127.0.0.1:<other port>`) Origin is rejected.

- **I2 [xss]** `src/motion/demo-host.ts:317` — The `<title>` rewrite passes `` `<title>Demo: ${name}</title>` `` to `String.replace` as a replacement string, so `$'`, `` $` `` and `$&` inside a catalogue h3 are expanded. I confirmed that `$'` copies the rest of the document into the title. If that copied text contains a later `</title>` (for example an SVG `<title>` in a demo), the copied markup is parsed as live markup. The name is also not HTML-escaped (tags are stripped; `&` and a trailing `<` pass through). Only the pinned catalogue controls `name`, and every inline script that ends up in the output is hashed (I3), so this is defense in depth, not an open hole.
  **Suggestion:** Use a function replacer, `out.replace(re, () => ...)`, and escape `& < >` in `name`. Add a unit case with `$'` and `</title>` in an h3.

- **I3 [xss]** `src/motion/demo-host.ts:378`, `:394` — The CSP hashes come from the rewritten output (`inlineScriptHashes(doc)`), not from the pinned input. Any inline `<script>` the rewriter produces, or one a parser differential lets through, is allowed automatically. That makes script-src about as permissive as the pinned page. Differentials inside script bodies fail closed (the hash does not match), so the remaining risk is new markup added outside them, as in I2.
  **Suggestion:** Hash the scripts of the input page (or the private page) and refuse to serve, with a 500, when the output's inline-script set is not a subset of the input's.

- **I4 [misconfiguration]** `src/motion/demo-host.ts:323-329`, `:376-378` — Each embed request re-reads and re-hashes the 1 MB catalogue and runs the regex rewrite synchronously on the UI server's event loop (about 100 ms measured). The Host check passes for any browser request to `127.0.0.1:<port>`. So once a website finds the ephemeral port (by scanning; the commit is public), it can stall the app with repeated `<img>` or `<iframe>` loads. Newer Chrome versions ask for local-network permission first.
  **Suggestion:** Cache the built embed by (page hash, option id, query), with a small LRU. Consider reading files with `fs.promises`. Optionally limit concurrent embed builds.

- **I5 [misconfiguration]** `ui/instrumentation.ts:11-15`, `src/motion/demo-origin.ts:24-27`, `src/cli/ui-env.ts:15-17` — `ARIADNE_MOTION_DEMO_ORIGIN` is trusted from the process environment and only its format is checked. `uiServerEnv` does not strip an inherited value. If the demo host fails to start, a stale or user-set value stays in place and drives both `frame-src` and the frame `src`. If that value named the app's own port, a private frame (`allow-scripts allow-same-origin`) would be same-origin with the app, which defeats the sandbox. Exploiting this needs control of the launch environment, which is a local trust boundary, so it is low.
  **Suggestion:** Delete the variable in `uiServerEnv` and at the start of `register()` before calling `ensureDemoHost`. Also make `demoHostOrigin()` refuse an origin whose port equals the app's own port.

- **I6 [misconfiguration]** `src/motion/demo-host.ts:68`, `:422` — `frame-ancestors http://127.0.0.1:* http://localhost:*` and CORP `same-site` let any page on any loopback port frame `/private/*` or load `/private/dist/*.js` as a classic no-cors script. That includes other local dev servers, or a local site under crawl. Such a page could run the owner-private package code inside itself. Module and CORS reads stay blocked because there is no ACAO.
  **Suggestion:** Send CORP `same-origin` on private subresources. CORP does not apply to the framed document's own navigation, and the private page loads its modules same-origin. Also narrow `frame-ancestors` to the app's exact origin, passed in when the host starts.

- **I7 [misconfiguration]** `ui/lib/security-headers.ts:20`, `test/ui-guard-exceptions.ts:202` — Both comments say the frames are sandboxed with "allow-scripts only" and have an opaque origin. Private frames are `allow-scripts allow-same-origin` and run on the demo origin. A wrong rationale in a security header comment misleads future reviewers.
  **Suggestion:** Reword both comments to describe the two sandboxes, as `demo-origin.ts:43-50` already does.

- **I8 [auth]** `ui/app/api/motion/picks/route.ts:36` — This is the known backlog `ui-per-launch-token` (noted, not blocking). The new write route relies only on the proxy's Host, Origin, Sec-Fetch-Site and Content-Type checks. These stop browsers, but any local non-browser process can forge the headers and write `motion-picks.json` and `house-defaults.yaml`. This is the same exposure as the existing write routes.
  **Suggestion:** Cover this route when `ui-per-launch-token` lands. The route's header comment already says so.

## Done well

- Demo host: GET and HEAD only. Exact Host and port check, with no-Host answered 403 (`requireHostHeader: false`). `%`, `\` and NUL refused. Segments must be plain names with no dot first. realpath equality, `O_NOFOLLOW` and `O_NONBLOCK` open, fstat `isFile`, 8 MiB cap, extension allowlist. Only the pinned commit is served. Error bodies carry no path. Private headers are on every `/private/*` answer, errors included.
- Public frames get an opaque origin twice (iframe `sandbox` plus the CSP `sandbox` header). No top navigation, popups or forms. `connect-src 'none'` stops exfiltration, and the app's `frame-src` limits frame navigation to the demo origin.
- `postMessage`: the receiver requires `e.source === frame.contentWindow`, the type, id equality and an endState allowlist (`OfferForm.tsx:221-224`). The sender posts only non-sensitive fields.
- Q7, Q8 and catalogue strings render as React text nodes or attributes only. There is no raw-HTML sink: no inner-HTML prop and no string-built markup in the offer page.
- The screenshot `src` and `href` are app-relative and built from a validated state id.
- Write path: 256 KiB body cap, then a strict-key shape parse. The CLI gets a re-serialised checked body on stdin (capped at 1 MiB on both sides), and the snapshot id is passed after `--`. The allowlist adds only `motion picks`. The CLI checks again: snapshot regex plus `resolveIn`, `run` equals the argv id, every id checked against the catalogue and the offer, budget labels set on the server, `parseMotionPicks` round trip. Refusals forward only a code and an allowlisted field, never a message, stderr or a path.
- Files: `motion-picks.json` and `house-defaults.yaml` are written via `writePrivateAtomic` (0600, exclusive create, rename). The house-defaults path is fixed at `<ARIADNE_HOME>/scenarios/motion/house-defaults.yaml` (`house-defaults.ts:44-46`), its folder is 0700, every key and id is JSON-quoted, and the file is read back and compared before the rename. An unreadable existing file is never replaced.
- Owner-private data: notes and ratings stay in the run folder. The demo host serves only the catalogue and the private package, never runs or ARIADNE_HOME data.

## Summary

The demo host is tightly built: no traversal, no rebinding, a strict CSP sandbox, no CORS on private files, and checked `postMessage`. The write path validates at every hop and never leaks paths or CLI output. There are no critical findings, so nothing blocks integration. The main forward item is I1: keep the per-launch token out of cookies that same-site private frames could read. I2 and I3 are cheap hardening of the HTML rewrite.

## Synthesis (security-audit.workflow.yaml `synthesis`)

### Security Audit: motion-offer-page (demo host, CSP frame-src, POST /api/motion/picks, `motion picks` CLI, offer page)

### Findings
- `src/motion/demo-origin.ts:50`: private frame is same-site with the app; future cookie token exposure [severity: moderate]
- `src/motion/demo-host.ts:317`: `$`-pattern and unescaped name in the title rewrite [severity: minor]
- `src/motion/demo-host.ts:378`: CSP hashes taken from the rewritten output [severity: minor]
- `src/motion/demo-host.ts:376`: about 100 ms synchronous embed build reachable from any web page [severity: minor]
- `ui/instrumentation.ts:11`: inherited `ARIADNE_MOTION_DEMO_ORIGIN` is trusted when the host fails to start [severity: minor]
- `src/motion/demo-host.ts:68`: any loopback port may frame or include `/private/*` [severity: minor]
- `ui/lib/security-headers.ts:20`: comment says the frames use "allow-scripts only" [severity: minor]
- `ui/app/api/motion/picks/route.ts:36`: no per-launch token (known backlog) [severity: minor]

### Recommended Changes
- Design the `ui-per-launch-token` so it is not a cookie scripts can read (header token, or HttpOnly `__Host-`), and test a same-site Origin rejection.
- Use a function replacer and HTML-escape the title. Hash inline scripts from the input and refuse an output that adds any.
- Cache embed builds. Clear the inherited demo-origin variable before start. Use CORP `same-origin` and an exact `frame-ancestors` for `/private/*`. Fix the two comments.

### Threat Model Notes
- The trust root for frame content is the pinned catalogue commit in ARIADNE_HOME, plus the owner's own private checkout. Anyone who can write there already controls the user's account.
- Web attacker: can read public catalogue files (public data). Cannot read private files (no ACAO; CORP and frame-ancestors block cross-site pages). Cannot rebind DNS (Host check). Cannot write picks (Origin and Sec-Fetch-Site checks). Can cause load (I4).
- Other loopback origins are same-site: they can frame or include private files (I6), and cookies are shared (I1).

### Verdict
approved (plan-audit vocabulary). The security-review lane verdict is **passed**: 0 critical, 8 informational.
