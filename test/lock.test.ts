import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { acquireLock, defaultLockPath, LockError, waitForLoad } from '../src/lock.ts';

/** Runs `fn` with these variables set (undefined = unset), then restores the environment. */
function withEnv<T>(vars: Record<string, string | undefined>, fn: () => T): T {
  const saved = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  try {
    for (const [k, v] of Object.entries(vars)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    return fn();
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

test('defaultLockPath resolves ARIADNE_LOCK, then ARIADNE_HOME/crawl.lock, then ~/.ariadne/crawl.lock', () => {
  withEnv({ ARIADNE_LOCK: undefined, ARIADNE_HOME: '/srv/ariadne/scratch/x' }, () => {
    assert.equal(defaultLockPath(), '/srv/ariadne/scratch/x/crawl.lock');
  });
  withEnv({ ARIADNE_LOCK: '/srv/ariadne/scratch/y/my.lock', ARIADNE_HOME: '/srv/ariadne/scratch/x' }, () => {
    assert.equal(defaultLockPath(), '/srv/ariadne/scratch/y/my.lock');
  });
  withEnv({ ARIADNE_LOCK: '/srv/ariadne/scratch/y/my.lock', ARIADNE_HOME: undefined }, () => {
    assert.equal(defaultLockPath(), '/srv/ariadne/scratch/y/my.lock');
  });
  withEnv({ ARIADNE_LOCK: undefined, ARIADNE_HOME: undefined }, () => {
    assert.equal(defaultLockPath(), join(homedir(), '.ariadne', 'crawl.lock'));
  });
  // Empty values count as unset.
  withEnv({ ARIADNE_LOCK: '', ARIADNE_HOME: '' }, () => {
    assert.equal(defaultLockPath(), join(homedir(), '.ariadne', 'crawl.lock'));
  });
});

test('the default lock lives in a private ARIADNE_HOME; the lock file is 0600 and still not re-entrant', () => {
  const base = mkdtempSync(join(tmpdir(), 'ariadne-lock-'));
  const home = join(base, 'home');
  mkdirSync(home);
  chmodSync(home, 0o755); // a home from before the private-mode rule
  const shared = join(base, 'shared');
  mkdirSync(shared);
  chmodSync(shared, 0o755);
  const old = process.umask(0o022);
  try {
    withEnv({ ARIADNE_LOCK: undefined, ARIADNE_HOME: home }, () => {
      const release = acquireLock(undefined, 'a');
      assert.equal(statSync(join(home, 'crawl.lock')).mode & 0o777, 0o600);
      assert.equal(statSync(home).mode & 0o777, 0o700, 'ARIADNE_HOME was tightened');
      assert.throws(() => acquireLock(undefined, 'b'), LockError);
      release();
      assert.ok(!existsSync(join(home, 'crawl.lock')));
    });
    // An explicit lock path: the file is private, a missing directory is created 0700, and an
    // existing (possibly shared) directory keeps its mode.
    const r1 = acquireLock(join(shared, 'x.lock'));
    assert.equal(statSync(join(shared, 'x.lock')).mode & 0o777, 0o600);
    assert.equal(statSync(shared).mode & 0o777, 0o755);
    r1();
    const r2 = acquireLock(join(base, 'new', 'dir', 'x.lock'));
    assert.equal(statSync(join(base, 'new', 'dir')).mode & 0o777, 0o700);
    assert.equal(statSync(join(base, 'new')).mode & 0o777, 0o700);
    r2();
  } finally {
    process.umask(old);
  }
});

test('only one crawl may hold the lock; stale locks are taken over', () => {
  const p = join(mkdtempSync(join(tmpdir(), 'ariadne-lock-')), 'crawl.lock');
  const release = acquireLock(p, 'a');
  assert.throws(() => acquireLock(p, 'b'), LockError);
  release();
  assert.ok(!existsSync(p));
  writeFileSync(p, JSON.stringify({ pid: 999999999 }));
  const r2 = acquireLock(p);
  r2();
});

test('waitForLoad waits while load is above the ceiling', async () => {
  const seq = [40, 35, 10];
  let calls = 0;
  const logs: string[] = [];
  await waitForLoad({ maxLoadAvg: 30, loadWaitSec: 0.001 }, (m) => logs.push(m), () => seq[Math.min(calls++, seq.length - 1)]);
  assert.ok(calls >= 3);
  assert.match(logs[0], /waiting/);
  let c2 = 0;
  await waitForLoad({ maxLoadAvg: 0, loadWaitSec: 1 }, () => {}, () => { c2++; return 999; });
  assert.equal(c2, 0);
});

test('waitForLoad gives up when the caller says so', async () => {
  const logs: string[] = [];
  const ok = await waitForLoad({ maxLoadAvg: 30, loadWaitSec: 60 }, (m) => logs.push(m), () => 99, () => true);
  assert.equal(ok, false);
  assert.match(logs.join('\n'), /giving up the wait/);
});

test('waitForLoad bounds sustained overload even when its poll interval is longer', async () => {
  const logs: string[] = [];
  const start = performance.now();
  await assert.rejects(
    waitForLoad({ maxLoadAvg: 1, loadWaitSec: 60, maxLoadWaitSec: 0.02 }, (m) => logs.push(m), () => 99),
    /timed out.*politeness.maxLoadAvg to 0/,
  );
  assert.ok(performance.now() - start < 1000, 'deadline caps the 60-second check interval');
  assert.match(logs[0], /0.02s.*skip/);
});

test('waitForLoad resumes below the ceiling before its deadline', async () => {
  let calls = 0;
  assert.equal(await waitForLoad(
    { maxLoadAvg: 1, loadWaitSec: 0.001, maxLoadWaitSec: 1 },
    () => {}, () => ++calls === 1 ? 2 : 1,
  ), true);
  assert.equal(calls, 2, 'one load sample per poll');
});

test('waitForLoad honours cancellation during a wait and bypasses all checks when disabled', async () => {
  let cancelled = false;
  assert.equal(await waitForLoad(
    { maxLoadAvg: 1, loadWaitSec: 0.001, maxLoadWaitSec: 1 },
    () => { cancelled = true; }, () => 99, () => cancelled,
  ), false);
  assert.equal(await waitForLoad(
    { maxLoadAvg: 0, loadWaitSec: 60, maxLoadWaitSec: 0.001 },
    () => assert.fail('must not log'), () => assert.fail('must not sample'), () => true,
  ), true);
});
