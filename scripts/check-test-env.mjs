#!/usr/bin/env node
// Host-rule guard, run as `pretest`: the tests write to HOME-relative and temp paths, so they may
// only start when both are under the host root (src/host-root.mjs: /pantheon on dragon, else
// ARIADNE_HOST_ROOT or <repo>/.scratch/host). Failing here stops `npm test` before any test file
// runs, so a plain `npm test` writes nothing to /tmp or the real home directory.
// The first test of test/host-rule.test.ts makes the same check for `node --test` run directly.
import { tmpdir } from 'node:os';
import { hostRoot, underHostRoot } from '../src/host-root.mjs';

let root;
try {
  root = hostRoot();
} catch (e) {
  console.error(`run tests via scripts/env.sh, e.g. "scripts/env.sh npm test" (${e.message})`);
  process.exit(1);
}

const outside = [
  ['HOME', process.env.HOME],
  ['TMPDIR', tmpdir()],
].filter(([, v]) => !underHostRoot(v, root));

if (outside.length > 0) {
  console.error(`run tests via scripts/env.sh, e.g. "scripts/env.sh npm test" (outside ${root}: ${outside.map(([k, v]) => `${k}=${v}`).join(', ')})`);
  process.exit(1);
}
