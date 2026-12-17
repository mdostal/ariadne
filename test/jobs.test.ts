// crawl-run-queue: the jobs registry writer side (C9) and SEC MIN-2 (stale heartbeat, atomic stale-lock
// takeover). test/jobs-cli.test.ts (ui-scaffold-guards) keeps covering `jobs list|cancel` as it was.
// Spec: .pHive/epics/ui-complexity-scoring/specs/crawl-run-queue.feature
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  cancelJob, cancelRequested, createJobStatus, CRASH_HEARTBEAT_SEC, heartbeat, isCrashed, isStale, markCrashedIfStale, newJobStatus, registerJob,
  STALE_HEARTBEAT_SEC, updateJob, writeJobStatus, type JobStatus,
} from '../src/jobs.ts';
import { acquireLock, bootId, createLockFile, LockError, pidNamespace, processStartTime } from '../src/lock.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const made: string[] = [];
function tmp(prefix: string): string {
  const d = mkdtempSync(join(tmpdir(), `ariadne-jobsw-${prefix}-`));
  made.push(d);
  return d;
}
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

/** A pid that is certainly not running (above the kernel's pid_max). */
const DEAD_PID = 2 ** 22 + 12345;
const mode = (p: string): number => statSync(p).mode & 0o777;

/** Runs `fn` with ARIADNE_HOME set to a fresh directory; returns the directory. */
async function withHome<T>(fn: (home: string) => T | Promise<T>): Promise<T> {
  const saved = process.env.ARIADNE_HOME;
  const home = tmp('home');
  process.env.ARIADNE_HOME = home;
  try {
    return await fn(home);
  } finally {
    if (saved === undefined) delete process.env.ARIADNE_HOME;
    else process.env.ARIADNE_HOME = saved;
  }
}

function job(id: string, over: Partial<JobStatus> = {}): JobStatus {
  return { ...newJobStatus(id, 'crawl-set-chunk', { member: 'desktop' }, new Date('2026-11-20T00:00:00Z')), ...over };
}

// ---------- status writes ----------

test('status writes are atomic and private: 0600 files, a 0700 jobs directory, no temp file left', async () => {
  await withHome((home) => {
    const old = process.umask(0o022);
    try {
      const j = registerJob('crawl-set-chunk', { member: 'desktop' });
      const file = join(home, 'jobs', `${j.id}.json`);
      assert.equal(mode(file), 0o600);
      assert.equal(mode(join(home, 'jobs')), 0o700);
      writeJobStatus({ ...j, state: 'running', pid: process.pid });
      assert.equal(mode(file), 0o600);
      assert.equal(JSON.parse(readFileSync(file, 'utf8')).state, 'running');
      assert.deepEqual(readdirSync(join(home, 'jobs')).filter((n) => n.includes('.tmp')), []);
    } finally {
      process.umask(old);
    }
  });
});

test('createJobStatus is exclusive: a second status for the same id is EEXIST', async () => {
  await withHome(() => {
    const j = job('20261120T000000Z-ex01');
    createJobStatus(j);
    assert.throws(() => createJobStatus(j), (e: NodeJS.ErrnoException) => e.code === 'EEXIST');
  });
});

test('heartbeat rewrites heartbeatAt only; updateJob keeps a cancel the sentinel reports', async () => {
  await withHome((home) => {
    const j = registerJob('crawl-set-chunk');
    updateJob(j.id, { state: 'running', pid: process.pid });
    const beat = heartbeat(j.id, new Date('2026-11-20T01:02:03Z'));
    assert.equal(beat.heartbeatAt, '2026-11-20T01:02:03.000Z');
    assert.equal(beat.state, 'running');
    // `jobs cancel` on a running job writes only the sentinel; the owner's next write reports it.
    const running = JSON.parse(readFileSync(join(home, 'jobs', `${j.id}.json`), 'utf8')) as JobStatus;
    cancelJob(running);
    assert.ok(cancelRequested(j.id));
    assert.equal(mode(join(home, 'jobs', `${j.id}.cancel`)), 0o600);
    assert.equal(heartbeat(j.id).cancelRequested, true);
    assert.equal(updateJob(j.id, { cancelRequested: false }).cancelRequested, true, 'an owner write never clears a cancel');
  });
});

// ---------- crash marking (C9 and SEC MIN-2) ----------

test('[SEC MIN-2] isStale: a dead pid after 120 s, or any pid after 10 minutes; queued and terminal jobs never', () => {
  const now = Date.parse('2026-11-20T01:00:00Z');
  const at = (sec: number) => new Date(now - sec * 1000).toISOString();
  assert.equal(CRASH_HEARTBEAT_SEC, 120);
  assert.equal(STALE_HEARTBEAT_SEC, 600);
  const cases: [Partial<JobStatus>, boolean][] = [
    [{ state: 'running', pid: DEAD_PID, heartbeatAt: at(121) }, true],
    [{ state: 'running', pid: DEAD_PID, heartbeatAt: at(119) }, false],
    [{ state: 'running', pid: process.pid, heartbeatAt: at(599) }, false],
    [{ state: 'running', pid: process.pid, heartbeatAt: at(601) }, true],
    [{ state: 'running', pid: process.pid, heartbeatAt: null, startedAt: at(700) }, true],
    [{ state: 'queued', pid: process.pid, heartbeatAt: at(9999) }, false],
    [{ state: 'done', pid: DEAD_PID, heartbeatAt: at(9999) }, false],
  ];
  cases.forEach(([over, want], i) => assert.equal(isStale(job(`20261120T000000Z-st0${i}`, over), now), want, JSON.stringify(over)));
  // isCrashed keeps its C9 meaning (dead pid only): test/jobs-cli.test.ts pins it.
  assert.equal(isCrashed(job('20261120T000000Z-st10', { state: 'running', pid: process.pid, heartbeatAt: at(999) }), now), false);
});

test('crawl follow-ups, F6: a worker recorded in another pid namespace or boot is never marked by the 120 s dead-pid rule, only by the 10-minute one', () => {
  const now = Date.parse('2026-11-20T01:00:00Z');
  const at = (sec: number) => new Date(now - sec * 1000).toISOString();
  const here = { pidBoot: bootId(), pidStart: '1', pidNs: pidNamespace() };
  const cases: [Partial<JobStatus>, boolean][] = [
    // Another pid namespace (a sandbox sharing ARIADNE_HOME): its pid means nothing here.
    [{ state: 'running', kind: 'crawl-set-chunk', pid: DEAD_PID, heartbeatAt: at(180), ...here, pidNs: 'pid:[1]' }, false],
    [{ state: 'running', kind: 'crawl-set-chunk', pid: DEAD_PID, heartbeatAt: at(601), ...here, pidNs: 'pid:[1]' }, true],
    // Another boot: the same.
    [{ state: 'running', kind: 'crawl-set-chunk', pid: DEAD_PID, heartbeatAt: at(180), ...here, pidBoot: 'another-boot' }, false],
    [{ state: 'running', kind: 'crawl-set-chunk', pid: DEAD_PID, heartbeatAt: at(601), ...here, pidBoot: 'another-boot' }, true],
    // This boot and namespace: the dead pid counts after 120 s, as before.
    [{ state: 'running', kind: 'crawl-set-chunk', pid: DEAD_PID, heartbeatAt: at(180), ...here }, true],
  ];
  cases.forEach(([over, want], i) => {
    const j = job(`20261120T000000Z-ns0${i}`, over);
    assert.equal(isStale(j, now), want, JSON.stringify(over));
    if (i % 2 === 0 && i < 4) assert.equal(isCrashed(j, now), false, JSON.stringify(over));
  });
});

test('[SEC MIN-2] markCrashedIfStale rewrites a live-pid job with a 10-minute-old heartbeat as failed/crashed', async () => {
  await withHome((home) => {
    const old = new Date(Date.now() - (STALE_HEARTBEAT_SEC + 1) * 1000).toISOString();
    const j = job('20261120T000000Z-live', { state: 'running', pid: process.pid, startedAt: old, heartbeatAt: old });
    writeJobStatus(j);
    const out = markCrashedIfStale(j);
    assert.equal(out.state, 'failed');
    assert.equal(out.error?.code, 'crashed');
    assert.match(out.error!.message, /no heartbeat for \d+ s/);
    assert.equal(JSON.parse(readFileSync(join(home, 'jobs', `${j.id}.json`), 'utf8')).state, 'failed');
    const fresh = job('20261120T000000Z-frsh', { state: 'running', pid: process.pid, heartbeatAt: new Date().toISOString() });
    assert.equal(markCrashedIfStale(fresh), fresh, 'a fresh heartbeat is left alone (and not rewritten)');
  });
});

test('[SEC MIN-2] `ariadne jobs list --json` marks a running job crashed after 10 minutes even with a live pid', () => {
  const home = tmp('cli');
  mkdirSync(join(home, 'jobs'), { recursive: true });
  const old = new Date(Date.now() - (STALE_HEARTBEAT_SEC + 5) * 1000).toISOString();
  const mid = new Date(Date.now() - 300 * 1000).toISOString();
  const stale = job('20261120T000001Z-old1', { state: 'running', pid: process.pid, startedAt: old, heartbeatAt: old, queuedAt: '2026-11-20T00:00:01Z' });
  const busy = job('20261120T000002Z-mid1', { state: 'running', pid: process.pid, startedAt: mid, heartbeatAt: mid, queuedAt: '2026-11-20T00:00:02Z' });
  for (const j of [stale, busy]) writeFileSync(join(home, 'jobs', `${j.id}.json`), JSON.stringify(j));
  const r = spawnSync(process.execPath, ['--import', 'tsx', join(REPO, 'src', 'cli.ts'), 'jobs', 'list', '--json'], {
    cwd: REPO, env: { ...process.env, ARIADNE_HOME: home }, encoding: 'utf8', timeout: 60_000,
  });
  assert.equal(r.status, 0, r.stderr);
  const env = JSON.parse(r.stdout.trim()) as { ok: boolean; data: JobStatus[] };
  const byId = new Map(env.data.map((j) => [j.id, j]));
  assert.equal(byId.get(stale.id)!.state, 'failed');
  assert.equal(byId.get(stale.id)!.error!.code, 'crashed');
  assert.equal(byId.get(busy.id)!.state, 'running', 'a 5-minute-old heartbeat with a live pid is not crashed');
});

// ---------- SEC MIN-2: atomic stale-lock takeover ----------

test('[SEC MIN-2] two processes racing for the same stale lock: exactly one acquires, 50 times', async () => {
  const dir = tmp('race');
  const N = 50;
  for (let i = 0; i < N; i++) writeFileSync(join(dir, `lock-${i}`), JSON.stringify({ pid: DEAD_PID, info: 'stale' }), { mode: 0o600 });
  // Each child signals ready, waits for the go file (which holds the start time), then tries lock i at
  // start + i x 40 ms, so both hit each stale lock at the same moment. It keeps every lock it took
  // (its pid stays alive) until the parent writes the done file.
  const child = `
    import { acquireLock } from ${JSON.stringify(join(REPO, 'src', 'lock.ts'))};
    import { existsSync, readFileSync, writeFileSync } from 'node:fs';
    const dir = process.env.RACE_DIR, me = process.env.RACE_ME, n = Number(process.env.RACE_N);
    const nap = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
    writeFileSync(dir + '/ready-' + me, '1');
    while (!existsSync(dir + '/go')) nap(5);
    const start = Number(readFileSync(dir + '/go', 'utf8'));
    const out = [];
    for (let i = 0; i < n; i++) {
      while (Date.now() < start + i * 40) {}
      try { acquireLock(dir + '/lock-' + i, 'racer ' + me); out.push(1); }
      catch (e) { out.push(e.constructor.name === 'LockError' ? 0 : 'error: ' + e.message); }
    }
    process.stdout.write(JSON.stringify(out));
    while (!existsSync(dir + '/done')) nap(20);
  `;
  const run = (me: string) => {
    const p = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', child], {
      cwd: REPO, env: { ...process.env, RACE_DIR: dir, RACE_ME: me, RACE_N: String(N) }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    const exited = new Promise<number | null>((r) => p.on('exit', (c) => r(c)));
    return { p, out: () => out, err: () => err, exited };
  };
  const a = run('a');
  const b = run('b');
  const deadline = Date.now() + 60_000;
  while (!(existsSync(join(dir, 'ready-a')) && existsSync(join(dir, 'ready-b')))) {
    assert.ok(Date.now() < deadline, `children never got ready: ${a.err()} ${b.err()}`);
    await new Promise((r) => setTimeout(r, 20));
  }
  writeFileSync(join(dir, 'go'), String(Date.now() + 300));
  while (!(a.out().endsWith(']') && b.out().endsWith(']'))) {
    assert.ok(Date.now() < deadline, `children never finished: ${a.err()} ${b.err()}`);
    await new Promise((r) => setTimeout(r, 20));
  }
  const ra = JSON.parse(a.out()) as (number | string)[];
  const rb = JSON.parse(b.out()) as (number | string)[];
  writeFileSync(join(dir, 'done'), '1');
  await Promise.all([a.exited, b.exited]);
  for (let i = 0; i < N; i++) {
    assert.equal(Number(ra[i]) + Number(rb[i]), 1, `lock ${i}: a=${ra[i]} b=${rb[i]} (exactly one acquires)`);
    const holder = JSON.parse(readFileSync(join(dir, `lock-${i}`), 'utf8')) as { info: string };
    assert.equal(holder.info, ra[i] === 1 ? 'racer a' : 'racer b', `lock ${i} names its winner`);
    assert.equal(mode(join(dir, `lock-${i}`)), 0o600);
  }
  assert.deepEqual(readdirSync(dir).filter((n) => n.includes('.stale-') || n.includes('.new-')), [], 'no aside or temp file left');
});

test('a lock is released only while it is still the file its holder created; the lock is never seen empty', () => {
  const p = join(tmp('own'), 'crawl.lock');
  const release = acquireLock(p, 'first');
  const body = JSON.parse(readFileSync(p, 'utf8')) as { pid: number; info: string };
  assert.deepEqual([body.pid, body.info], [process.pid, 'first']);
  assert.throws(() => acquireLock(p, 'second'), LockError);
  // Someone replaced the file (a takeover after this holder was judged stale): release leaves it.
  rmSync(p);
  writeFileSync(p, JSON.stringify({ pid: DEAD_PID }));
  release();
  assert.ok(existsSync(p), 'the newer lock file stays');
  // A damaged (unparseable) lock is stale and is taken over.
  writeFileSync(p, '{');
  const r2 = acquireLock(p, 'third');
  assert.equal(JSON.parse(readFileSync(p, 'utf8')).info, 'third');
  r2();
  assert.ok(!existsSync(p));
});

test('[review] the lock identity comes from the temp file descriptor before the link; release goes by token, not inode', () => {
  const dir = tmp('ident');
  const p = join(dir, 'x.lock');
  const id = createLockFile(p, '{"pid":1}');
  assert.equal(statSync(p).ino, id.ino, 'the linked file is the descriptor\'s inode');
  assert.throws(() => createLockFile(p, '{}'), (e: NodeJS.ErrnoException) => e.code === 'EEXIST');
  assert.deepEqual(readdirSync(dir), ['x.lock'], 'no temp file left');
  // Inode reuse: the same inode now holds another holder's body (rewritten in place). Release keeps it.
  const q = join(dir, 'crawl.lock');
  const release = acquireLock(q, 'mine');
  const ino = statSync(q).ino;
  writeFileSync(q, JSON.stringify({ pid: process.pid, token: 'someone-else', info: 'theirs' }));
  assert.equal(statSync(q).ino, ino, 'same inode');
  release();
  assert.ok(existsSync(q), 'a lock with another token is never removed, whatever its inode');
});

test('[review] a stale takeover runs inside <lock>.takeover: while another live process holds it, nothing is moved or removed', () => {
  const dir = tmp('takeover');
  const p = join(dir, 'crawl.lock');
  writeFileSync(p, JSON.stringify({ pid: DEAD_PID, token: 'stale', info: 'old' }));
  const ino = statSync(p).ino;
  // A live process (this one) is in the middle of a takeover.
  writeFileSync(`${p}.takeover`, JSON.stringify({ pid: process.pid, boot: bootId(), pidStart: processStartTime(process.pid), token: 't' }));
  assert.throws(() => acquireLock(p, 'waiter'), (e: Error) => e instanceof LockError && /takeover of a stale lock is in progress/.test(e.message));
  assert.equal(statSync(p).ino, ino, 'the lock was neither renamed nor replaced');
  assert.equal(JSON.parse(readFileSync(p, 'utf8')).token, 'stale');
  // An abandoned takeover file (its holder is gone) does not block: the stale lock is taken over.
  writeFileSync(`${p}.takeover`, JSON.stringify({ pid: DEAD_PID, token: 't2' }));
  const release = acquireLock(p, 'next');
  assert.equal(JSON.parse(readFileSync(p, 'utf8')).info, 'next');
  assert.ok(!existsSync(`${p}.takeover`));
  // A live lock is refused at once and never touched.
  const live = statSync(p).ino;
  assert.throws(() => acquireLock(p, 'third'), LockError);
  assert.equal(statSync(p).ino, live);
  release();
  assert.ok(!existsSync(p));
});

test('[review] a lock whose pid was reused (another boot, or another process start time) is stale', () => {
  const dir = tmp('reuse');
  const p = join(dir, 'crawl.lock');
  const me = { pid: process.pid, info: 'old holder', token: 'old' };
  // Same live pid, but recorded under another boot: a reboot reused the pid.
  writeFileSync(p, JSON.stringify({ ...me, boot: 'another-boot-id', pidStart: processStartTime(process.pid) }));
  if (bootId() !== null) {
    const r = acquireLock(p, 'after reboot');
    assert.equal(JSON.parse(readFileSync(p, 'utf8')).info, 'after reboot');
    r();
  }
  // Same live pid and boot, another start time: the pid wrapped around.
  writeFileSync(p, JSON.stringify({ ...me, boot: bootId(), pidStart: '1' }));
  if (processStartTime(process.pid) !== null) {
    const r = acquireLock(p, 'after wrap');
    assert.equal(JSON.parse(readFileSync(p, 'utf8')).info, 'after wrap');
    r();
  }
  // The real holder (same pid, boot and start time) still holds it.
  writeFileSync(p, JSON.stringify({ ...me, boot: bootId(), pidStart: processStartTime(process.pid) }));
  assert.throws(() => acquireLock(p, 'intruder'), LockError);
  const body = JSON.parse(readFileSync(p, 'utf8')) as { token: string };
  assert.equal(body.token, 'old');
});

test('[review] an unreadable <lock>.takeover is a LockError, and the stale lock is left alone', () => {
  const dir = tmp('badtakeover');
  const p = join(dir, 'crawl.lock');
  writeFileSync(p, JSON.stringify({ pid: DEAD_PID, token: 'stale' }));
  writeFileSync(`${p}.takeover`, '{');
  assert.throws(() => acquireLock(p, 'x'), (e: Error) => e instanceof LockError && /Cannot read .*\.takeover/.test(e.message));
  assert.equal(JSON.parse(readFileSync(p, 'utf8')).token, 'stale');
});
