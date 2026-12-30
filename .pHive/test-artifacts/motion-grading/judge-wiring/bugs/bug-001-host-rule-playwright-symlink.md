## Bug: env.sh reports the Playwright browsers folder by its link target, and host-rule expects the link

**Status:** pre-existing host setup. Not caused by story judge-wiring.
**Severity:** low (test environment only; nothing the product does changes)
**Routing:** escalated (human blocker: a host decision, outside this story). Filed here as a file because the Multica tracker was down.
**Platform:** Backend (node:test, scripts/env.sh)
**Test ID:** `test/host-rule.test.ts`: "env.sh exports the defaults under the root, creates them and keeps the caller HOME for reference"
**Found in:** motion-grading/judge-wiring test swarm, 2026-12-30, HEAD 2f34087. It also fails at fa9eedf.

### Expected
`scripts/env.sh env` prints `PLAYWRIGHT_BROWSERS_PATH=/pantheon/scratch/ms-playwright`, the default the test lists at `test/host-rule.test.ts:254`.

### Actual
It prints `PLAYWRIGHT_BROWSERS_PATH=/pantheon/scratch/cardea/browsers`. The `deepStrictEqual` at `test/host-rule.test.ts:295` fails. Every other variable matches.

### Screenshots
None. There is no UI in this test.

### Reproduction Steps
1. On the host, `/pantheon/scratch/ms-playwright` is a symbolic link to `/pantheon/scratch/cardea/browsers`. The link was made on 2026-12-25.
2. Run `scripts/env.sh node --import tsx --test test/host-rule.test.ts`.
3. Result: 31 tests, 30 pass, 1 fail. The failure is the test above, with the path difference shown above.

### AI Hypothesis
`_ariadne_env_value` passes each default through `_ariadne_canonical` (`scripts/env.sh:46-56`). That function runs `realpath -m`, which follows links. On 2026-12-25 the browsers folder became a link to `scratch/cardea/browsers`, so the default now comes out as the link's target. The test still expects the literal default path. The test and env.sh last changed in c40c7b1 (2026-12-17), before the link existed. That fits a test that passed until the host changed. Story judge-wiring touches neither `scripts/env.sh` nor `test/host-rule.test.ts` (checked with `git diff --stat` against the merge base with dev).

Possible fixes, for the owner to choose:
- (a) Have the test compare against the canonical path, for example `realpathSync` of the expected default.
- (b) Make `/pantheon/scratch/ms-playwright` a real folder again, if the link to the shared browsers folder was not meant to last.

Choosing between them is a host decision, so this note does not choose.

### Affected Code
- `scripts/env.sh:46-56` (`_ariadne_canonical`), `scripts/env.sh:101` (the `PLAYWRIGHT_BROWSERS_PATH` default)
- `test/host-rule.test.ts:254` (the expected value), `test/host-rule.test.ts:290-295` (the assertion)

### Log Reference
- `.pHive/test-artifacts/motion-grading/judge-wiring/logs/host-rule-rerun.log` (the file run on its own: 30/31)
- `.pHive/test-artifacts/motion-grading/judge-wiring/logs/npm-test-final.log` (full suite part A)
- `.pHive/test-artifacts/motion-grading/judge-wiring/logs/npm-test.log` (the earlier run at fa9eedf)
