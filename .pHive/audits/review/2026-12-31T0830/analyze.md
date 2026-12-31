# Scope analysis: motion-offer-page vs origin/dev (head cb57cf0)

Step: analyze (researcher), /plugin-hive:review. Read-only. 44 code/doc/test files, +6895 / -304 (stat.txt excludes .pHive and fixtures). About 40 commits.

## Files by module and change type

| Module | Files | Type |
|---|---|---|
| Demo host (new, server) | src/motion/demo-host.ts (+503), demo-origin.ts (+149), demo-host/frame.js (+220), frame.css (+24) | new HTTP listener, file serving, HTML rewriting |
| UI server boot | ui/instrumentation.ts (+16, new) | starts the demo host in the Next process |
| UI security | ui/lib/security-headers.ts (+9) | CSP gains `frame-src <demo origin>` or `'none'` |
| UI write path | ui/app/api/motion/picks/route.ts (+53, new POST), ui/lib/motion-picks.ts (+51), ui/lib/ariadne.ts (+34) | new write route, new allowlisted verb, stdin pipe |
| CLI write verb | src/motion/cli.ts (+250), src/motion/picks-body.ts (+130, new), src/motion/house-defaults.ts (+74), src/motion/usage.ts | new `motion picks`, new house-defaults writer |
| Refactor | src/motion/offer-file.ts (+277, new), offer.ts (-263), kinds.ts, catalogue.ts (turbopackIgnore only) | move of Q8 reader; offer.ts re-exports |
| CLI env | src/cli/ui-env.ts (+5) | ARIADNE_REPO_ROOT for the UI child |
| Offer page UI | ui/app/motion/offer/OfferForm.tsx (+1139), [id]/page.tsx (+160), offer.css (+251), ui/lib/motion-offer.ts (+308), motion-offer-words.ts (+87), globals.css, snapshots overview link (+7) | new page, client form, iframes, postMessage |
| Guard exceptions | test/ui-guard-exceptions.ts (+16 MOTION_DEMO_HOST), test/ui-motion-demo-host-guard.test.ts (+96) | new named exception to the UI motion guard |
| Tests | test/motion-demo-host.test.ts (+422), motion-picks-cli.test.ts (+509), ui-motion-picks.test.ts (+200), motion-offer-page.test.ts (+102), helpers, ui-ariadne-argv, ui-quality-manifest | unit |
| e2e | ui/e2e/motion-offer.spec.ts (+619), motion-offer-ac.spec.ts (+735), fixtures (stub bin/ariadne +58, make-motion-offer, offer-set), graph.spec.ts (CSP), playwright.config | e2e + stub |
| Docs | docs/decisions.md (+52), motion-offer.md (+85), reference.md (+9) | decisions D8 amended, D24 |

Not changed, though named as focus: `ui/proxy.ts` (0 lines; the new route relies on its existing write checks: Host, Origin, Sec-Fetch-Site same-origin, Content-Type JSON), `src/cli.ts` (dispatch to `motion` already existed), `src/motion/picks.ts` (writeMotionPicks, parseMotionPicks, publicPick reused as-is).

## High-risk areas (review first)

### 1. Demo host: a second listener inside the UI process (src/motion/demo-host.ts)
- 127.0.0.1, ephemeral port, GET/HEAD only, Host must be 127.0.0.1/localhost/[::1] with its own port (DNS-rebinding defence). `requireHostHeader: false` so no-Host is a 403.
- File serving: SEGMENT_RE plain names; `%`, `\`, NUL refused; realpath equality plus O_NOFOLLOW plus fstat isFile; 8 MiB cap; extension allowlist (includes .svg, .map, .json). `real !== join(realRoot, ...segs)` rejects any symlink below root, legitimate ones included.
- Roots read per request: `configs/motion-catalogue.json` (pin), `ARIADNE_HOME/deps/motion-catalogue/<commit>`, private `ARIADNE_DOSTAL_TOOLS_DIR` override or `ARIADNE_HOME/deps/dostal-tools-internal/<ref>`. Repo root from ARIADNE_REPO_ROOT, else walks up from cwd (findDemoRepoRoot).
- HTML rewriting by regex (splitScripts, elementSpans, stripAutofocus, corsStylesheets). Parser differentials (scripts in comments, `<script` inside attributes) are possible; content is the pinned catalogue, so trust rests on the pin.
- CSP hashes are computed on the *output* document (`inlineScriptHashes(doc)`), for both the public embed and the private page. Every inline script that ends up in the served doc is allowed, so the hash list does not guard against injected markup. Reviewer: confirm this is intended (D24) and that `name` (h3 text put into `<title>`, tags stripped, entities not escaped) cannot produce a script.
- Public responses: ACAO `*` on dist files and LICENSE, cached `private, max-age=86400, immutable`. Any website can probe loopback ports and read the public catalogue (public data; low).
- Private responses (/private/*): sandbox `allow-scripts allow-same-origin`, CORP same-site, no ACAO, no-store. frame-ancestors `http://127.0.0.1:* http://localhost:*` (any local port may frame it).
- **Flag (cross-port same-site):** a private frame runs with origin `http://127.0.0.1:<demoPort>`, same *site* and same cookie host as the app (`127.0.0.1:<appPort>`; cookies ignore ports). No cookies exist today (grep), and connect-src/form-action 'none' block requests, but the Epic 2 per-launch UI token, if cookie-borne, would be readable by private demo scripts. The proxy's Sec-Fetch-Site check would see `same-site` and reject (good). Record as a forward risk.
- Lifetime: `ensureDemoHost` registry on globalThis; never closed by the UI; port published via mutable `process.env`.

### 2. CSP change (ui/lib/security-headers.ts, demo-origin.ts)
- `frame-src` read per request from `process.env.ARIADNE_MOTION_DEMO_ORIGIN`, validated by `^http://127\.0\.0\.1:([1-9]\d{0,4})$` and <=65535. The proxy must run in the nodejs runtime to see the env set by instrumentation (commit 0ee1726 mentions an Edge build warning). Confirm proxy runtime and that graph.spec.ts's CSP assertion covers both states.
- demo-origin.ts uses `process.getBuiltinModule` lazily so client bundles import constants without node: modules; check that OfferForm imports nothing that touches fs at load.

### 3. New write route POST /api/motion/picks and stdin (route.ts, ui/lib/ariadne.ts, motion-picks.ts)
- Allowlist gains `["motion","picks"]`; `runAriadne`'s 4th param changes from `AbortSignal` to `AbortSignal | RunOptions` (public signature change; check all callers). stdin is a pipe only when given, capped 1 MiB, EPIPE swallowed.
- Body: readCappedJson 256 KiB -> parsePicksBody -> re-serialised JSON to stdin (only checked keys). Snapshot id becomes a positional after `--`.
- Response maps the CLI envelope to 200/404/409/400/500 and forwards only the code and an allowlisted field; isSaved checks exact `written` shapes and the date regex.
- **Flag (partial write reported as nothing written):** in src/motion/cli.ts, if `writeHouseDefaults` throws HouseDefaultsError *after* `writeMotionPicks` succeeded, the CLI refuses with field `house-defaults.yaml` (its message says motion-picks.json was written); the route maps that to 409, and OfferForm.tsx:183 shows "Nothing was written." The pre-check (`readHouseDefaults`) and the writer's re-read are separate, so a concurrent save or hand edit between them hits this path.
- No lock: last save wins for both files (documented). house-defaults is a read-modify-write on one home file shared by all runs, so two tabs can drop each other's defaults.

### 4. CLI verb `ariadne motion picks` (src/motion/cli.ts, picks-body.ts, house-defaults.ts)
- Snapshot id regex + `resolveIn(runsRoot(), id)` + isDirectory; body.run must equal the argv id. stdin read capped 1 MiB, fatal UTF-8 decode.
- Shape rules shared by client, route and CLI (picks-body.ts): strict key sets, PICK_ID_RE ids, note <=300 code points, no Cc/Cf/Zl/Zp, no lone surrogates, picks <=64 and one per kind, ratings <=4000 unique.
- Semantic checks: kind in catalogue, public option offered and fitting, private entry listed and not a catalogue id, no myDefault on private, client-sent outsideBudget/trips must equal the catalogue label. Final parseMotionPicks round trip.
- Error messages name the field only; the `internal` path uses failReason with homeRoots(null), sliced to 300 chars (the route never forwards a message anyway).
- writeHouseDefaults: JSON-quoted YAML, node/byte limits, check file 0600 beside the target, read back and compare, rename. `rmSync(check)` in finally after the rename is a no-op. Folder made 0700 via ensurePrivateDir.
- Check that `ARIADNE_CALLER=ui` handling in src/cli.ts (~line 205) needs no change for `motion picks`; it is a UI-permitted verb by design.

### 5. Offer page and form (ui/app/motion/offer/*, ui/lib/motion-offer.ts)
- Iframes: sandbox from the loader (`allow-scripts` public, `allow-scripts allow-same-origin` private), loading lazy, referrerPolicy no-referrer, mounted after hydration.
- postMessage: frame.js posts with targetOrigin `'*'` (data not sensitive: id, endState, hasPlay). The receiver checks `e.source === frame.contentWindow`, type, id equality and an endState allowlist. Sound; confirm no other listener trusts messages.
- Private frames only when `privateDemoAvailable()` (sync fs stats on each render) and the offer's private status is merged.
- Screenshot link and img use the loader's `shot.src`; check it is an app-relative path built from a validated state id.
- No raw-HTML React prop found. The 1139-line client component (state, focus, live region, save flow) is the largest UX surface.

### 6. Guard exception (test/ui-guard-exceptions.ts MOTION_DEMO_HOST)
- A new named exception lets demo motion exceed the UI motion budget because it runs outside ui/. The paired test checks that the entry names a file outside ui/, what the host serves, that no ui/ file carries catalogue code, and the app's frame-src. Reviewer: confirm the test cannot pass vacuously (an empty walk, for example) and that frame.css/frame.js stay outside ui/.

## Shared utilities and public APIs touched
- `runAriadne` signature (ui/lib/ariadne.ts) and ALLOWED_COMMANDS: every UI spawn path.
- `buildCsp` (every UI response).
- `uiServerEnv` (every `ariadne ui` launch): adds ARIADNE_REPO_ROOT.
- offer.ts -> offer-file.ts move with an `export *` re-export; kinds.ts re-exports KIND_STATUSES/KindFrom (watch for a circular import offer-file -> picks -> catalogue).
- New CLI surface: `ariadne motion picks` (usage text, docs/reference.md).
- The e2e stub bin/ariadne reads stdin synchronously, for `motion picks` only.

## Suggested reviewer focus order
1. demo-host.ts serving and headers; private sandbox same-site exposure.
2. cli.ts savePicks write ordering and the 409 "Nothing was written" mismatch.
3. route.ts + ariadne.ts stdin and allowlist.
4. security-headers.ts / proxy runtime and the env-read CSP.
5. OfferForm iframe/postMessage and loader paths.
6. Guard exception test strength; the offer-file split for behaviour parity.
