## Bug: ui-sandbox refuses to start because no node 24 is on the server PATH

**Status:** pre-existing host setup. Not caused by story judge-wiring.
**Severity:** medium. No ui-sandbox instance can start on this host, so all of the ui-sandbox tests fail. The product code is not at fault.
**Routing:** escalated (human blocker: the host's node install). Filed here as a file because the Multica tracker was down.
**Platform:** Backend (node:test, scripts/ui-sandbox.sh)
**Test IDs:** 37 failed tests, plus 1 suite whose before hook failed and its 11 cancelled tests, in
`test/ui-sandbox.test.ts` (27 entries), `test/ui-sandbox-seed.test.ts` (11), `test/ui-sandbox-build.test.ts` (6) and `test/ui-sandbox-viewer-guide.test.ts` (5).
`results.yaml` lists each one, with `requirement_ref: FULL-SUITE`.
**Found in:** motion-grading/judge-wiring test swarm, 2026-12-30, HEAD 2f34087. The earlier run at fa9eedf (`logs/npm-test.log`) shows the same 38 failures and 11 cancelled tests.

### Expected
`ui-sandbox.sh start` starts an instance and exits 0 (for example the `startOk` helper at `test/ui-sandbox.test.ts:109`).

### Actual
It exits 1 with this message:
`ui-sandbox.sh: refused [no-node-on-path]: no node 24 or later on the server's PATH /usr/bin:/bin, so the stubs could not run`.
This message appears 29 times in `logs/npm-test-final-b.log`. The rest of the failures follow from it. The suite "ui-sandbox fixture instances started from a hostile caller" fails in its before hook, and node:test cancels its 11 tests.

### Screenshots
None. These tests start servers, but no screenshots are taken.

### Reproduction Steps
1. Run the suite under the user's nvm node 24 (v24.18.1). That node lives under the user's home folder.
2. Run `scripts/env.sh node --import tsx --test --test-concurrency=1 test/ui-sandbox.test.ts`.
3. Every start fails with the `no-node-on-path` refusal above.

### AI Hypothesis
`node_path()` (`scripts/ui-sandbox.sh:1183-1190`) builds the server's PATH from the folder of the node that runs it. If that folder is under `/home`, `/root`, `/tmp` or `/var/tmp`, it uses `/usr/bin:/bin` instead. This is deliberate: a home folder is not trusted. The node running the tests is nvm's, under the home folder, so the server gets `/usr/bin:/bin`. On this host, `/usr/bin/node` is v22.23.5 from the `nodejs-lts-jod` package. The check at `scripts/ui-sandbox.sh:1852-1855` requires 24 or later, so it refuses. The script is doing what it was written to do: the gap is in the host's node install. Story judge-wiring does not touch `scripts/ui-sandbox.sh` or any ui-sandbox test.

Possible fixes, for the owner to choose:
- (a) Install node 24 or later as the system node, replacing `nodejs-lts-jod` 22 with a 24 package.
- (b) Install node 24 somewhere outside home and temp, for example under `/pantheon`, and run the suite with that node first on PATH. `node_path()` then keeps its folder.

### Affected Code
- `scripts/ui-sandbox.sh:1183-1190` (`node_path`), `scripts/ui-sandbox.sh:1848-1855` (the node 24 check)
- Host: `/usr/bin/node` v22.23.5 (`nodejs-lts-jod`)

### Log Reference
- `.pHive/test-artifacts/motion-grading/judge-wiring/logs/npm-test-final-b.log` (full suite part B at HEAD)
- `.pHive/test-artifacts/motion-grading/judge-wiring/logs/npm-test.log` (the earlier run at fa9eedf)
