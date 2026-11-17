import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { acquireLock, LockError, waitForLoad } from '../src/lock.ts';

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
  assert.match(logs.join('\n'), /giving up/);
});
