// `ariadne jobs list|cancel` and `ariadne ui`'s option and build checks (C9, SEC MAJ-2).
// Spec: .pHive/epics/ui-complexity-scoring/specs/ui-scaffold-guards.feature
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CRASH_HEARTBEAT_SEC, isCrashed, type JobStatus } from '../src/jobs.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const made: string[] = [];
function tmp(prefix: string): string {
  const d = mkdtempSync(join(tmpdir(), `ariadne-jobs-${prefix}-`));
  made.push(d);
  return d;
}
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

/** A pid that is certainly not running (above the kernel's pid_max). */
const DEAD_PID = 2 ** 22 + 12345;

function job(id: string, over: Partial<JobStatus> = {}): JobStatus {
  return {
    id, kind: 'crawl-set-chunk', state: 'queued', cycle: 1, queuedAt: '2026-11-20T00:00:00Z', startedAt: null,
    finishedAt: null, pid: null, heartbeatAt: null, cancelRequested: false, member: 'desktop', lastRunDir: null,
    exitCode: null, error: null, progress: null, checkpointSec: null, ...over,
  };
}

function home(...jobs: JobStatus[]): string {
  const h = tmp('home');
  mkdirSync(join(h, 'jobs'), { recursive: true });
  for (const j of jobs) writeFileSync(join(h, 'jobs', `${j.id}.json`), JSON.stringify(j));
  return h;
}

function cli(h: string, args: string[], cliPath = join(REPO, 'src', 'cli.ts')) {
  const r = spawnSync(process.execPath, ['--import', 'tsx', cliPath, ...args], {
    cwd: REPO, env: { ...process.env, ARIADNE_HOME: h }, encoding: 'utf8', timeout: 60_000,
  });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, json: () => JSON.parse(r.stdout.trim()) };
}

const readdir = (d: string): string[] => readdirSync(d);
const read = (h: string, id: string): JobStatus => JSON.parse(readFileSync(join(h, 'jobs', `${id}.json`), 'utf8'));
const sentinel = (h: string, id: string): boolean => existsSync(join(h, 'jobs', `${id}.cancel`));

test('jobs cancel --json -- <id> on a queued job: sentinel written, state cancelled', () => {
  const id = '20261120T000001Z-aaaa';
  const h = home(job(id));
  const r = cli(h, ['jobs', 'cancel', '--json', '--', id]);
  assert.equal(r.status, 0, r.stderr);
  const env = r.json();
  assert.equal(env.ok, true);
  assert.equal(env.data.state, 'cancelled');
  assert.ok(sentinel(h, id));
  const onDisk = read(h, id);
  assert.equal(onDisk.state, 'cancelled');
  assert.ok(onDisk.finishedAt);
  assert.equal(statSync(join(h, 'jobs', `${id}.json`)).mode & 0o777, 0o600, 'rewritten 0600');
});

test('jobs cancel <id> --json on a running job: sentinel written, cancelRequested, still running; the owner\'s status file is not rewritten', () => {
  const id = '20261120T000002Z-bbbb';
  const h = home(job(id, { state: 'running', pid: process.pid, startedAt: '2026-11-20T00:00:01Z', heartbeatAt: new Date().toISOString() }));
  const before = readFileSync(join(h, 'jobs', `${id}.json`));
  const r = cli(h, ['jobs', 'cancel', id, '--json']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.json().data.cancelRequested, true);
  assert.ok(sentinel(h, id));
  // ui-measure-action: only the sentinel is written for a running job; readers report it.
  assert.ok(readFileSync(join(h, 'jobs', `${id}.json`)).equals(before), 'the status file is the owner\'s');
  const listed = cli(h, ['jobs', 'list', '--json']).json().data.find((j: JobStatus) => j.id === id);
  assert.equal(listed.state, 'running');
  assert.equal(listed.cancelRequested, true);
});

test('jobs cancel on a terminal job is idempotent: ok, status unchanged, sentinel written', () => {
  const id = '20261120T000003Z-cccc';
  const done = job(id, { state: 'done', startedAt: '2026-11-20T00:00:01Z', finishedAt: '2026-11-20T00:00:09Z', exitCode: 0 });
  const h = home(done);
  const r = cli(h, ['jobs', 'cancel', '--json', '--', id]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.json(), { ok: true, data: done, jobId: id });
  assert.deepEqual(read(h, id), done);
  assert.ok(sentinel(h, id));
});

test('jobs cancel on an unknown or malformed id: { ok: false, error: { code: not-found } }, nothing written', () => {
  const h = home();
  for (const id of ['20261120T000004Z-none', '../x', 'abc']) {
    const r = cli(h, ['jobs', 'cancel', '--json', '--', id]);
    assert.notEqual(r.status, 0, id);
    const env = r.json();
    assert.equal(env.ok, false);
    assert.equal(env.error.code, 'not-found');
  }
  assert.deepEqual(readdir(join(h, 'jobs')), []);
});


test('jobs cancel through a symlinked status file outside ARIADNE_HOME is not-found (SEC MOD-4)', () => {
  const id = '20261120T000005Z-link';
  const h = home();
  const outside = tmp('outside');
  writeFileSync(join(outside, `${id}.json`), JSON.stringify(job(id)));
  symlinkSync(join(outside, `${id}.json`), join(h, 'jobs', `${id}.json`));
  const r = cli(h, ['jobs', 'cancel', '--json', '--', id]);
  assert.equal(r.json().error.code, 'not-found');
  assert.equal(JSON.parse(readFileSync(join(outside, `${id}.json`), 'utf8')).state, 'queued', 'the outside file is untouched');
});

test('jobs list --json marks a dead-pid job with a heartbeat older than 120 s as failed/crashed (atomic rewrite)', () => {
  const old = new Date(Date.now() - (CRASH_HEARTBEAT_SEC + 1) * 1000).toISOString();
  const fresh = new Date().toISOString();
  const ghost = job('20261120T000010Z-dead', { state: 'running', pid: DEAD_PID, startedAt: old, heartbeatAt: old, queuedAt: '2026-11-20T00:00:10Z' });
  const live = job('20261120T000011Z-live', { state: 'running', pid: process.pid, startedAt: old, heartbeatAt: old, queuedAt: '2026-11-20T00:00:11Z' });
  const recent = job('20261120T000012Z-beat', { state: 'running', pid: DEAD_PID, startedAt: old, heartbeatAt: fresh, queuedAt: '2026-11-20T00:00:12Z' });
  const queued = job('20261120T000013Z-wait', { queuedAt: '2026-11-20T00:00:13Z' });
  const done = job('20261120T000014Z-done', { state: 'done', queuedAt: '2026-11-20T00:00:14Z' });
  const h = home(ghost, live, recent, queued, done);

  const r = cli(h, ['jobs', 'list', '--json']);
  assert.equal(r.status, 0, r.stderr);
  const env = r.json();
  assert.equal(env.ok, true);
  const byId = new Map<string, JobStatus>(env.data.map((j: JobStatus) => [j.id, j]));
  assert.deepEqual([...byId.keys()], [ghost.id, live.id, recent.id, queued.id, done.id], 'queue order');
  assert.equal(byId.get(ghost.id)!.state, 'failed');
  assert.equal(byId.get(ghost.id)!.error!.code, 'crashed');
  assert.equal(read(h, ghost.id).state, 'failed', 'rewritten on disk');
  assert.equal(read(h, ghost.id).error!.code, 'crashed');
  assert.equal(statSync(join(h, 'jobs', `${ghost.id}.json`)).mode & 0o777, 0o600);
  assert.equal(byId.get(live.id)!.state, 'running', 'live pid: not crashed');
  assert.equal(byId.get(recent.id)!.state, 'running', 'fresh heartbeat: not crashed');

  const active = cli(h, ['jobs', 'list', '--active', '--json']).json();
  assert.deepEqual(active.data.map((j: JobStatus) => j.id), [live.id, recent.id, queued.id]);
  // No leftover temp files from the atomic rewrite.
  assert.deepEqual(readdir(join(h, 'jobs')).filter((n) => n.includes('.tmp')), []);
});

test('isCrashed: running only, dead pid only, heartbeat (else start) older than 120 s', () => {
  const now = Date.parse('2026-11-20T00:10:00Z');
  const at = (sec: number) => new Date(now - sec * 1000).toISOString();
  assert.equal(isCrashed(job('20261120T000020Z-a000', { state: 'running', pid: DEAD_PID, heartbeatAt: at(121) }), now), true);
  assert.equal(isCrashed(job('20261120T000020Z-a001', { state: 'running', pid: DEAD_PID, heartbeatAt: at(119) }), now), false);
  assert.equal(isCrashed(job('20261120T000020Z-a002', { state: 'running', pid: process.pid, heartbeatAt: at(999) }), now), false);
  assert.equal(isCrashed(job('20261120T000020Z-a003', { state: 'queued', pid: DEAD_PID, heartbeatAt: at(999) }), now), false);
  assert.equal(isCrashed(job('20261120T000020Z-a004', { state: 'running', pid: null, heartbeatAt: null, startedAt: at(500) }), now), true);
});

test('[SEC MAJ-2] ariadne ui --host and --hostname are unknown options: exit 2, nothing starts', () => {
  const h = home();
  for (const args of [['ui', '--host', '0.0.0.0'], ['ui', '--hostname', 'x'], ['ui', '--host=0.0.0.0'], ['ui', '-H', '0.0.0.0']]) {
    const r = cli(h, args);
    assert.equal(r.status, 2, `${args.join(' ')}: ${r.stderr}`);
    assert.doesNotMatch(r.stderr, /127\.0\.0\.1:\d+ \(loopback only\)/, 'the server never started');
  }
  for (const port of ['0', '70000', 'abc', '-1', '3200.5']) {
    assert.equal(cli(h, ['ui', '--port', port]).status, 2, port);
  }
});

test('ariadne ui without a build exits non-zero naming the build command', () => {
  // A copy of the CLI with no ui/.next beside it (the worktree may hold a real build).
  const root = tmp('nobuild');
  cpSync(join(REPO, 'src'), join(root, 'src'), { recursive: true });
  cpSync(join(REPO, 'package.json'), join(root, 'package.json'));
  symlinkSync(join(REPO, 'node_modules'), join(root, 'node_modules'));
  const r = cli(home(), ['ui'], join(root, 'src', 'cli.ts'));
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /scripts\/env\.sh npm --prefix ui run build/);
});
