# Code review: motion-offer-page vs origin/dev (head cb57cf0)

Step: `review` (reviewer), `/plugin-hive:review` (skills/review/SKILL.md), code-review.workflow.yaml. Read-only.
Inputs: branch.diff, analyze.md, story `.pHive/epics/motion-grading/stories/motion-offer-page.yaml`, `docs/motion-offer.md`,
`docs/decisions.md` D8 (2026-12-31 amendment) and D24.

## Code Review Results

### Analysis (Researcher)
- 44 files, +6895 / -304; modules: demo host (new loopback listener), UI CSP, new write route + stdin, `motion picks` CLI verb,
  house-defaults writer, offer page + form, guard exception, tests/e2e, docs.

### Review (Reviewer)
**Verdict: needs_revision**

#### Critical
- **[correctness]** `src/motion/cli.ts:433-441`, `ui/app/api/motion/picks/route.ts:50,52`, `ui/app/motion/offer/OfferForm.tsx:183,188` —
  a partial save is reported as "Nothing was written". `savePicks` writes `motion-picks.json` (line 433) and only then
  `house-defaults.yaml`. If `writeHouseDefaults` then throws:
  - `HouseDefaultsError` (the file changed between the pre-check at ~418 and the writer's own re-read, or the read-back
    differs): line 439 calls `refuse(HOUSE_DEFAULTS_NAME, 'could not be written (motion-picks.json was)')`. `refuse` (line 279)
    appends `; nothing written`, so the CLI message contradicts itself. The envelope is `invalid-config` with field
    `house-defaults.yaml`, the route maps it to 409 (route.ts:50), and the page shows
    "✕ Not saved: your house-defaults.yaml could not be read, so it was not overwritten. Nothing was written." (OfferForm.tsx:183).
  - any other error (EACCES on `<ARIADNE_HOME>/scenarios/motion`, ENOSPC, EXDEV on rename): it becomes `internal` (cli.ts:315),
    route 500 (route.ts:52), page "Ariadne did not answer. Nothing was written; try again." (OfferForm.tsx:188).
  In both cases the run's `motion-picks.json` has already been replaced. The page keeps the edits marked unsaved and states
  something false about disk state. That breaks `docs/motion-offer.md` §Saving ("refuses, with nothing written" lists only
  checks made before any write) and the story's promise that the UI never misstates a write. No test covers this path
  (`test/motion-picks-cli.test.ts`, `test/ui-motion-picks.test.ts` and `ui/e2e/motion-offer-ac.spec.ts:454` cover only the
  pre-write 409).
  Fix (either): (a) write `house-defaults.yaml` first, then `motion-picks.json`, so a failure of the second leaves the person's
  run untouched. Or (b) keep the order and return a distinct envelope, e.g. `{ ok: false, error: { code: 'internal' }, field:
  'house-defaults.yaml', written: ['motion-picks.json'] }`, forwarded by the route as its own status or partial flag. The
  form then says "Picks saved; house-defaults.yaml was not written" and marks the picks saved. Do not append
  "nothing written" in that refusal. Add a CLI test with an unwritable `scenarios/motion` folder and one with a file
  swapped between the check and the write, plus a route test for the mapping.

#### Improvements
- **[performance]** `src/motion/demo-host.ts:302-319, 376-378` — each `/public/<commit>/embed/<id>` request rebuilds the embed from the
  ~1 MB `catalogue.html` with regex scans (`splitScripts`, `elementSpans` twice, `stripAutofocus`, `corsStylesheets`,
  `inlineScriptHashes`), synchronously on the Next server's event loop. I measured it with the dostal-tools
  `motion-kit/catalogue/dist/catalogue.html` (1.0 MB, 179 options): **82 ms per embed, 14.7 s for all 179**. While that runs, every
  app request in the process stalls (the page has up to 179 lazy frames). `cataloguePage` caches only the text. Memoize the
  built document and its hashes per (page key, option, reduce, theme), or split the cards once per page key. D8's
  "all 179 report in under a second" holds only after the server has paid this cost.
- **[security]** `src/motion/demo-origin.ts:50`, `src/motion/demo-host.ts:38-41` (forward risk) — private frames run scripts with
  `allow-same-origin` on `http://127.0.0.1:<demoPort>`. That is the same site and the same cookie host as the app on
  `127.0.0.1:<appPort>`, because cookies ignore ports. Today no cookie exists, `connect-src 'none'` holds, and the proxy refuses
  `Sec-Fetch-Site: same-site`. But if Epic 2's per-launch UI token is ever cookie-borne, private demo scripts could read it
  through `document.cookie`. Record this as a constraint on Epic 2 (a header or path-scoped token, never a host cookie) in D8,
  or serve private demos from `localhost` while the app uses `127.0.0.1`.
- **[testing]** story AC4 ("…or without the UI's token… refused like the existing routes"): there is no token yet (proxy.ts:7, Epic 2).
  The test (`test/ui-motion-picks.test.ts` "AC4: … with no check of its own") proves parity with the existing routes only.
  Mark the token half of AC4 as deferred to Epic 2 in the story, feature and verify evidence so it is not counted as passed.
- **[correctness]** `src/motion/cli.ts:415-424` + `src/motion/house-defaults.ts:140-152` — house-defaults is a read-modify-write
  across the whole validation window on one home-wide file, so two tabs or runs saving defaults can drop each other's entries.
  This is documented as last-save-wins. The writer already re-reads the file (`readHouseDefaults(path)` at 142); comparing it
  with the snapshot `savePicks` read, and refusing on a difference, would close the window cheaply. Optional.

#### Nits
- **[correctness]** `src/motion/demo-host.ts:317` — `out.replace(/<title>…/, \`<title>Demo: ${name}</title>\`)` uses a replacement
  *string*, so a `$&`, `$'` or `` $` `` in a catalogue h3 name garbles the document (for example, `$'` copies the rest of the page into
  `<title>`). The content comes from the pin, so this is low risk. Use a replacer function, as `frameDocument` already does for `<html>`.
- **[clarity]** `ui/lib/security-headers.ts:20` — the comment says the frames are "sandboxed (allow-scripts only), so their documents
  have an opaque origin". Private frames are `allow-scripts allow-same-origin` with the demo host's origin (D8 says so).
  Update the comment.
- **[convention]** `src/motion/house-defaults.ts:150-151` — `rmSync(check, { force: true })` in `finally` runs after a successful
  rename. That is harmless, but say so in a comment or move the cleanup to the failure path.
- **[clarity]** `src/motion/cli.ts:255-268` — `readStdin` waits for EOF. A person who runs `ariadne motion picks --json -- <id>`
  at a terminal sees it hang. Refuse a TTY stdin (`process.stdin.isTTY`) with the usage line.

### Checked and sound
- Demo host file serving: SEGMENT_RE, `%`/`\`/NUL refused, realpath equality plus O_NOFOLLOW plus fstat isFile, 8 MiB cap,
  extension allowlist; Host pinned to its own port (DNS rebinding); GET/HEAD only; private answers carry CORP same-site, no ACAO
  and no-store, refusals included.
- Inline-script hashes computed on the output document: every inline script comes from the pinned page or the private
  package's own page. Ids put into attributes are ID_RE-bound, and the `<title>` name has its tags stripped (RCDATA), so this
  is consistent with D24's "trust rests on the pin".
- postMessage receiver (OfferForm.tsx:221-229): checks `e.source === contentWindow`, the type, the id and the endState allowlist.
  frame.js posts non-sensitive data with `'*'`.
- Route: capped body (256 KiB), the shape checked before any spawn, only the checked keys re-serialised to stdin, the id after
  `--`, only the code and an allowlisted field forwarded. `runAriadne` stdin is a pipe only when given, capped at 1 MiB, EPIPE
  swallowed. Existing callers that pass an `AbortSignal` still work (`instanceof` branch).
- CSP `frame-src` is the validated demo origin or `'none'`. The app's `frame-ancestors 'none'` and XFO are unchanged.
- The guard-exception test is not vacuous (`files.length > 50` and a named-file existence check).

### Tests run (read-only)
`cd /pantheon/code/worktrees/ariadne/motion-offer-page && TMPDIR=/pantheon/scratch/tmp ARIADNE_SANDBOX_HOME=/pantheon/scratch/ariadne/sandbox-home/offer-page scripts/env.sh node --import tsx --test test/motion-picks-cli.test.ts test/motion-demo-host.test.ts test/ui-motion-picks.test.ts test/motion-offer-page.test.ts test/ui-motion-demo-host-guard.test.ts test/ui-ariadne-argv.test.ts`
→ **63 pass, 0 fail**. Benchmark (scratch only): `review/bench/bench.ts` with buildEmbed over 179 options gave 14706 ms total,
82.2 ms each. No UI build and no e2e were run (as instructed). The :3417 server was not touched.

### Summary
The security posture is careful and well tested. One correctness bug must be fixed before merge: a save that wrote
`motion-picks.json` but failed on `house-defaults.yaml` is reported as "Nothing was written". The per-request embed cost and
the cookie forward risk should be addressed alongside it.

Findings: critical 1, improvements 4, nits 4.
