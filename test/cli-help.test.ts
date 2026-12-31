// `ariadne help`, `--help` and `-h`, alone or after a command: the usage on stdout, exit 0.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cli = (...args: string[]) =>
  spawnSync(process.execPath, ['--import', 'tsx', 'src/cli.ts', ...args], { cwd: REPO, encoding: 'utf8', timeout: 60_000 });

for (const args of [['--help'], ['-h'], ['help']]) {
  test(`ariadne ${args.join(' ')}: the full usage on stdout, exit 0`, () => {
    const r = cli(...args);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^Usage:\n {2}ariadne crawl /);
    for (const cmd of ['measure', 'chart', 'diff', 'probe', 'review', 'ui']) assert.match(r.stdout, new RegExp(`\\n {2}ariadne ${cmd} `));
  });
}

for (const args of [['crawl', '--help'], ['measure', '-h'], ['help', 'chart'], ['chart', 'runs/x', '--help']]) {
  test(`ariadne ${args.join(' ')}: only that command's usage, exit 0`, () => {
    const r = cli(...args);
    const cmd = args[0] === 'help' ? args[1] : args[0];
    assert.equal(r.status, 0, r.stderr);
    const commands = [...r.stdout.matchAll(/^ {2}ariadne (\S+)/gm)].map((m) => m[1]);
    assert.ok(commands.length > 0, r.stdout);
    assert.deepEqual([...new Set(commands)], [cmd]);
  });
}

test('a --help after -- is an argument, not a help request', () => {
  const r = cli('summarize', '--', '--help');
  assert.notEqual(r.status, 0);
  assert.doesNotMatch(r.stdout, /^Usage:/);
});

test('an unknown command still prints the usage on stderr and exits 2', () => {
  const r = cli('no-such-command');
  assert.equal(r.status, 2);
  assert.match(r.stderr, /^Usage:/);
});
