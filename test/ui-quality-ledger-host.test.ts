// The host ledger may not lie where git could commit it: inside a worktree is refused unless the worktree
// ignores the file (the host root <repo>/.scratch/host on a machine without /pantheon).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hostInWorktree, checkHost, LedgerError } from '../scripts/ui-quality/ledger.ts';

function repo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'ariadne-ledger-host-'));
  execFileSync('git', ['init', '-q', dir]);
  writeFileSync(join(dir, '.gitignore'), '.scratch/\n');
  return dir;
}

function ledgerAt(dir: string): string {
  mkdirSync(dir, { recursive: true });
  const f = join(dir, 'spend-ledger.jsonl');
  writeFileSync(f, '');
  chmodSync(f, 0o600);
  return f;
}

test('a ledger in a folder the worktree ignores is accepted', () => {
  const r = repo();
  try {
    const f = ledgerAt(join(r, '.scratch', 'host', 'shared', 'ariadne', 'ui-quality'));
    assert.equal(hostInWorktree(f), false);
    assert.doesNotThrow(() => checkHost(f));
  } finally {
    rmSync(r, { recursive: true, force: true });
  }
});

test('a ledger in a folder the worktree does not ignore is refused (host-in-worktree)', () => {
  const r = repo();
  try {
    const f = ledgerAt(join(r, 'docs'));
    assert.equal(hostInWorktree(f), true);
    assert.throws(() => checkHost(f), (e: unknown) => e instanceof LedgerError && e.rule === 'host-in-worktree');
  } finally {
    rmSync(r, { recursive: true, force: true });
  }
});
