// scripts/test-shard.mjs: the shards of `npm test` (triage t-059). Three shards cover exactly the files
// `npm test` runs, each once; a bad shard argument is refused.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const list = (arg: string) => spawnSync(process.execPath, ['scripts/test-shard.mjs', arg, '--list'], { cwd: ROOT, encoding: 'utf8' });

function testFiles(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...testFiles(p));
    else if (e.name.endsWith('.test.ts')) out.push(relative(ROOT, p));
  }
  return out;
}

test('test-shard: 1/3, 2/3 and 3/3 together list every test file exactly once', () => {
  const shards = ['1/3', '2/3', '3/3'].map((a) => {
    const r = list(a);
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim().split('\n').filter(Boolean);
  });
  const joined = shards.flat();
  assert.equal(new Set(joined).size, joined.length, 'a file is in two shards');
  assert.deepEqual([...joined].sort(), testFiles(join(ROOT, 'test')).sort());
  for (const s of shards) assert.ok(s.length > 0);
});

test('test-shard: a bad shard argument is refused with usage', () => {
  for (const a of ['', '0/3', '4/3', '1-3', 'a/b']) {
    const r = list(a);
    assert.equal(r.status, 2, a);
    assert.match(r.stderr, /usage/);
  }
});
