#!/usr/bin/env node
// Runs one shard of the unit suite: `node scripts/test-shard.mjs <k>/<n>` runs every n-th test file
// (sorted by path, starting at the k-th), with the same host-rule checks `npm test` runs before and after
// (check-test-env, check-tmp-spill start/check, check-sandbox-home). The full suite takes about two hours
// on a loaded host, at the limit of one background command (triage t-059); three shards run one after
// another cover exactly the same files as `npm test`. Run it through scripts/env.sh, like npm test.
//   scripts/env.sh node scripts/test-shard.mjs 1/3   (then 2/3, then 3/3)
// --list prints the shard's files and runs nothing.
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join, relative, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const arg = process.argv[2] ?? '';
const m = /^([1-9][0-9]*)\/([1-9][0-9]*)$/.exec(arg);
if (!m || Number(m[1]) > Number(m[2])) {
  console.error('usage: node scripts/test-shard.mjs <k>/<n> [--list]   (1 <= k <= n)');
  process.exit(2);
}
const [k, n] = [Number(m[1]), Number(m[2])];

/** Every file `npm test` runs: test/**\/*.test.ts. */
function testFiles(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...testFiles(p));
    else if (e.name.endsWith('.test.ts')) out.push(relative(ROOT, p));
  }
  return out;
}
const all = testFiles(join(ROOT, 'test')).sort();
const mine = all.filter((_, i) => i % n === k - 1);
if (process.argv.includes('--list')) {
  for (const f of mine) console.log(f);
  process.exit(0);
}

const run = (cmd, args) => spawnSync(cmd, args, { cwd: ROOT, stdio: 'inherit' }).status ?? 1;
for (const [c, a] of [['node', ['scripts/check-test-env.mjs']], ['node', ['scripts/check-tmp-spill.mjs', 'start']]]) {
  if (run(c, a) !== 0) process.exit(1);
}
console.error(`test-shard ${k}/${n}: ${mine.length} of ${all.length} files`);
const status = run('node', ['--import', 'tsx', '--test', '--test-concurrency=1', ...mine]);
if (status !== 0) process.exit(status);
for (const [c, a] of [['node', ['scripts/check-sandbox-home.mjs']], ['node', ['scripts/check-tmp-spill.mjs', 'check']]]) {
  if (run(c, a) !== 0) process.exit(1);
}
