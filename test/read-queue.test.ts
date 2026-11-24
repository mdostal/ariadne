// The run queue's read side (ui-crawl-progress, C11 loadQueue / loadProgress, src/read/queue.ts): the
// queue in FIFO order and read-only, one member's live progress from its CheckpointV2 by the one
// coverage rule, and the SEC MOD-4 confinement of both. The hostile-input rows of loadProgress live in
// READ_INPUT_CASES (test/read.test.ts); this file holds the behaviour and the queue's symlink cases.
// Spec: .pHive/epics/ui-complexity-scoring/specs/ui-crawl-progress.feature
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, readFileSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import type { QueueJob } from '../src/crawl/queue-types.ts';
import type { JobStatus } from '../src/jobs.ts';
import type { State } from '../src/model.ts';
import { createReadApi } from '../src/read/index.ts';
import { CheckpointTooLargeError, MAX_CHECKPOINT_BYTES, MAX_QUEUE_FILE_BYTES, progressCache } from '../src/read/queue.ts';
import { sampleGraph } from './helpers.ts';
import { walkImports } from './import-walk.ts';

const made: string[] = [];
function tmp(prefix: string): string {
  const d = mkdtempSync(join(tmpdir(), `ariadne-read-queue-${prefix}-`));
  made.push(d);
  return d;
}
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

const SET = 'fixture-signed-out-set-20261120T000000Z';

function status(id: string, over: Partial<JobStatus> = {}): JobStatus {
  return {
    id, kind: 'crawl-set-chunk', state: 'queued', cycle: 0, queuedAt: '2026-11-20T10:00:00Z', startedAt: null, finishedAt: null,
    pid: null, heartbeatAt: null, cancelRequested: false, member: null, lastRunDir: null, exitCode: null, error: null, progress: null,
    checkpointSec: null, ...over,
  };
}

function queueJob(id: string, over: Partial<QueueJob> = {}): QueueJob {
  return {
    jobVersion: 1, id, kind: 'crawl-set-chunk', target: 'fixture', setId: SET, createdAt: '2026-11-20T10:00:00Z', createdBy: 'ui',
    args: ['--config=/abs/c.json', '--mode=full', '--session-limit=900'], repeat: { until: 'frontier-empty', maxChunks: 20 }, ...over,
  };
}

function setup() {
  const base = tmp('base');
  const home = join(base, 'home');
  const runs = join(base, 'runs');
  mkdirSync(join(home, 'jobs'), { recursive: true });
  mkdirSync(join(home, 'queue'), { recursive: true });
  mkdirSync(runs, { recursive: true });
  const put = (s: JobStatus, q: QueueJob | null = queueJob(s.id)): void => {
    writeFileSync(join(home, 'jobs', `${s.id}.json`), JSON.stringify(s));
    if (q) writeFileSync(join(home, 'queue', `${s.id}.json`), JSON.stringify(q));
  };
  return { base, home, runs, put, api: createReadApi({ runsRoot: runs, home }) };
}

/** Every file under `dir` with its bytes and mtime, to prove a call wrote nothing. */
function snapshotOf(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of readdirSync(dir, { recursive: true, encoding: 'utf8' })) {
    const p = join(dir, f);
    const st = statSync(p);
    out[relative(dir, p)] = st.isFile() ? `${st.mtimeMs}:${readFileSync(p).toString('base64')}` : 'dir';
  }
  return out;
}

// ---------- loadQueue ----------

test('AC1: loadQueue with 2 queued and 1 running job: running first, then queued by queuedAt then id; jobs[i] is status[i]\'s QueueJob', () => {
  const { home, put, api } = setup();
  const r = '20261120T100000Z-run1';
  const q1 = '20261120T100100Z-qa01';
  const q2 = '20261120T100200Z-qb02';
  const q1b = '20261120T100100Z-qa00'; // same queuedAt as q1, lower id
  put(status(q2, { queuedAt: '2026-11-20T10:02:00Z' }));
  put(status(r, { state: 'running', queuedAt: '2026-11-20T10:05:00Z', member: 'desktop', pid: 999999, heartbeatAt: '2026-11-20T10:05:00Z' }));
  put(status(q1, { queuedAt: '2026-11-20T10:01:00Z' }));
  put(status(q1b, { queuedAt: '2026-11-20T10:01:00Z' }));
  const before = snapshotOf(home);
  const out = api.loadQueue();
  assert.deepEqual(out.status.map((s) => s.id), [r, q1b, q1, q2]);
  assert.deepEqual(out.jobs.map((j) => j.id), [r, q1b, q1, q2]);
  assert.deepEqual(out.jobs[0], queueJob(r));
  // Read-only: no file under ARIADNE_HOME changed, none was added. The running job's pid is dead and
  // its heartbeat is old, and it is still reported as running (crash marking is the CLI's).
  assert.deepEqual(snapshotOf(home), before);
  assert.equal(out.status[0].state, 'running');
});

test('loadQueue: finished, failed and cancelled jobs follow, most recently finished first', () => {
  const { put, api } = setup();
  put(status('20261120T090000Z-done', { state: 'done', finishedAt: '2026-11-20T09:30:00Z' }));
  put(status('20261120T080000Z-fail', { state: 'failed', finishedAt: '2026-11-20T09:45:00Z', error: { code: 'lock-held', message: 'x' } }));
  put(status('20261120T070000Z-canc', { state: 'cancelled', finishedAt: '2026-11-20T09:10:00Z' }));
  put(status('20261120T100000Z-que1'));
  assert.deepEqual(api.loadQueue().status.map((s) => s.id), ['20261120T100000Z-que1', '20261120T080000Z-fail', '20261120T090000Z-done', '20261120T070000Z-canc']);
});

test('loadQueue lists only queue jobs whose QueueJob file reads as one; every bad entry is skipped', () => {
  const { base, home, put, api } = setup();
  put(status('20261120T100000Z-good'));
  put(status('20261120T100001Z-meas', { kind: 'measure' }), null);
  put(status('20261120T100002Z-noqf'), null);
  put(status('20261120T100003Z-crpt'), null);
  writeFileSync(join(home, 'queue', '20261120T100003Z-crpt.json'), '{not json');
  put(status('20261120T100004Z-xkey'), { ...queueJob('20261120T100004Z-xkey'), url: 'http://x' } as unknown as QueueJob);
  put(status('20261120T100005Z-oid0'), queueJob('20261120T100005Z-othr'));
  put(status('20261120T100006Z-big0'), null);
  writeFileSync(join(home, 'queue', '20261120T100006Z-big0.json'), JSON.stringify({ ...queueJob('20261120T100006Z-big0'), args: ['x'.repeat(MAX_QUEUE_FILE_BYTES)] }));
  put(status('20261120T100007Z-bset'), queueJob('20261120T100007Z-bset', { setId: '../x' }));
  // SEC MOD-4: a queue file that is a symlink to a valid QueueJob outside ARIADNE_HOME.
  put(status('20261120T100008Z-link'), null);
  mkdirSync(join(base, 'outside'));
  writeFileSync(join(base, 'outside', 'q.json'), JSON.stringify(queueJob('20261120T100008Z-link')));
  symlinkSync(join(base, 'outside', 'q.json'), join(home, 'queue', '20261120T100008Z-link.json'));
  assert.deepEqual(api.loadQueue().status.map((s) => s.id), ['20261120T100000Z-good']);
});

test('[SEC MOD-4] loadQueue: a queue directory that is a symlink out of ARIADNE_HOME, or a symlinked status file, lists nothing', () => {
  const { base, home } = setup();
  const id = '20261120T100000Z-qdir';
  writeFileSync(join(home, 'jobs', `${id}.json`), JSON.stringify(status(id)));
  mkdirSync(join(base, 'elsewhere'));
  writeFileSync(join(base, 'elsewhere', `${id}.json`), JSON.stringify(queueJob(id)));
  rmSync(join(home, 'queue'), { recursive: true });
  symlinkSync(join(base, 'elsewhere'), join(home, 'queue'));
  assert.deepEqual(createReadApi({ runsRoot: join(base, 'runs'), home }).loadQueue(), { jobs: [], status: [] });

  // A status file that is a symlink to a valid status outside, with a real queue file.
  const { base: b2, home: h2 } = setup();
  const id2 = '20261120T100000Z-slnk';
  writeFileSync(join(h2, 'queue', `${id2}.json`), JSON.stringify(queueJob(id2)));
  mkdirSync(join(b2, 'outside-jobs'));
  writeFileSync(join(b2, 'outside-jobs', `${id2}.json`), JSON.stringify(status(id2)));
  symlinkSync(join(b2, 'outside-jobs', `${id2}.json`), join(h2, 'jobs', `${id2}.json`));
  assert.deepEqual(createReadApi({ runsRoot: join(b2, 'runs'), home: h2 }).loadQueue().status, []);
  // No home at all: an empty queue, not an error.
  assert.deepEqual(createReadApi({ runsRoot: join(b2, 'runs'), home: join(b2, 'missing') }).loadQueue(), { jobs: [], status: [] });
});

// ---------- loadProgress ----------

function st(id: string, over: Partial<State>): State {
  return { ...sampleGraph().states[0], id, ...over };
}

/** A CheckpointV2 for `dir` under `runs` with the four coverage cases and 7 frontier entries; checkpointVersion first. */
function writeCheckpoint(runs: string, dir: string, over: Record<string, unknown> = {}): void {
  const g = sampleGraph();
  const states = [
    st('a000000000000001', { explored: true, actionsCapped: 0, depthCapped: false }),
    st('a000000000000002', { explored: true, actionsCapped: 3, depthCapped: false }),
    st('a000000000000003', { explored: true, actionsCapped: 0, depthCapped: true }),
    st('a000000000000004', { explored: false, actionsCapped: 0, depthCapped: false }),
  ];
  const entries = Array.from({ length: 7 }, (_, i) => ({ stateId: `b00000000000000${i}`, seq: i, priority: 0 }));
  mkdirSync(join(runs, dir), { recursive: true });
  writeFileSync(join(runs, dir, 'checkpoint.json'), JSON.stringify({
    checkpointVersion: 2, graph: { ...g, states }, sigParts: {}, frontier: { entries, nextSeq: 7, seenRouteTemplates: [] },
    mode: 'full', phase: null, configHash: 'x', overlayHash: null,
    chunk: { index: 2, completed: 1, startedAt: '2026-11-20T10:00:00Z', usage: { timeSec: 1, newStates: 2 } }, walkthroughs: null,
    totals: { states: 4, timeSec: 10 }, ...over,
  }));
}

test('AC2: loadProgress on a member mid-crawl: phase ?? mode, explored, frontier, states and coverage by the one rule', () => {
  const { runs, api } = setup();
  writeCheckpoint(runs, 'fixture-signed-out-desktop-20261120T000000Z');
  assert.deepEqual(api.loadProgress('fixture-signed-out-desktop-20261120T000000Z'), {
    phase: 'full', done: 3, total: null, frontier: 7, states: 4, coverage: { complete: 1, partial: 2, unexplored: 1 },
  });
  writeCheckpoint(runs, 'flows-phase', { phase: 'flows' });
  assert.equal(api.loadProgress('flows-phase')?.phase, 'flows');
});

test('loadProgress is null without a CheckpointV2: absent, graph.json only, v1, corrupt, wrong shape or not an id', () => {
  const { runs, api } = setup();
  assert.equal(api.loadProgress('nothing-here'), null);
  mkdirSync(join(runs, 'finished'));
  writeFileSync(join(runs, 'finished', 'graph.json'), JSON.stringify(sampleGraph()));
  assert.equal(api.loadProgress('finished'), null, 'no checkpoint.json');
  mkdirSync(join(runs, 'v1'));
  writeFileSync(join(runs, 'v1', 'checkpoint.json'), JSON.stringify({ graph: sampleGraph(), queue: [], sigParts: {} }));
  assert.equal(api.loadProgress('v1'), null, 'a v1 checkpoint (no checkpointVersion first)');
  mkdirSync(join(runs, 'corrupt'));
  writeFileSync(join(runs, 'corrupt', 'checkpoint.json'), '{"checkpointVersion": 2, "graph": {');
  assert.equal(api.loadProgress('corrupt'), null, 'corrupt');
  writeCheckpoint(runs, 'nostates', { graph: { states: 'x' } });
  assert.equal(api.loadProgress('nostates'), null, 'graph.states is not a list');
  for (const bad of ['../x', '/etc', '.hidden', 'a/b', '']) assert.equal(api.loadProgress(bad), null, bad);
});

test('loadProgress caches by the descriptor\'s identity: an unchanged checkpoint is a hit, a rewrite is parsed again', () => {
  const { runs, api } = setup();
  progressCache.clear();
  writeCheckpoint(runs, 'cached');
  const first = api.loadProgress('cached');
  assert.equal(progressCache.size, 1);
  // A hit returns the cached value: poison the cached entry and see it come back (a copy, so the caller cannot change it).
  const key = progressCache.keys()[0];
  progressCache.set(key, { ...first!, phase: 'from-cache' });
  const hit = api.loadProgress('cached');
  assert.equal(hit?.phase, 'from-cache');
  hit!.phase = 'changed by the caller';
  assert.equal(api.loadProgress('cached')?.phase, 'from-cache');
  // A rewrite (new inode, size and mtime) is parsed again under a new key.
  writeCheckpoint(runs, 'cached', { phase: 'flows' });
  assert.equal(api.loadProgress('cached')?.phase, 'flows');
  assert.equal(progressCache.size, 2);
  assert.ok(progressCache.max <= 16, 'bounded');
});

test('loadProgress caches a v2 checkpoint that fails validation as null, so it is not parsed again until it changes', () => {
  const { runs, api } = setup();
  progressCache.clear();
  mkdirSync(join(runs, 'broken'));
  writeFileSync(join(runs, 'broken', 'checkpoint.json'), '{"checkpointVersion": 2, "graph": {');
  assert.equal(api.loadProgress('broken'), null);
  assert.equal(progressCache.size, 1);
  const key = progressCache.keys()[0];
  assert.equal(progressCache.get(key), null, 'the "no progress" result is cached');
  // A hit: the poisoned entry comes back, so the file was not parsed again.
  progressCache.set(key, { phase: 'from-cache', done: 0, total: null });
  assert.equal(api.loadProgress('broken')?.phase, 'from-cache');
  // A v1 checkpoint is refused from its head alone and is not cached.
  progressCache.clear();
  writeFileSync(join(runs, 'broken', 'checkpoint.json'), '{"graph": {"states": []}}');
  assert.equal(api.loadProgress('broken'), null);
  assert.equal(progressCache.size, 0);
});

test('loadProgress refuses a checkpoint over MAX_CHECKPOINT_BYTES (64 MiB) with CheckpointTooLargeError, before parsing it', () => {
  const { runs, api } = setup();
  assert.equal(MAX_CHECKPOINT_BYTES, 64 * 1024 * 1024);
  mkdirSync(join(runs, 'huge'));
  const file = join(runs, 'huge', 'checkpoint.json');
  writeFileSync(file, '{"checkpointVersion": 2, "graph": {"states": []}}');
  truncateSync(file, MAX_CHECKPOINT_BYTES + 1); // sparse: no 64 MiB written
  assert.throws(() => api.loadProgress('huge'), CheckpointTooLargeError);
  // A v1 checkpoint of any size is still just "no progress".
  writeFileSync(file, '{"graph": {"states": []}}');
  truncateSync(file, MAX_CHECKPOINT_BYTES + 1);
  assert.equal(api.loadProgress('huge'), null);
});

// ---------- the import graph and the set facts ----------

test('src/read reaches the QueueJob type module, never the run queue itself (which imports the crawler)', () => {
  const files = [...walkImports(join(import.meta.dirname, '..', 'src', 'read', 'index.ts')).keys()].map((f) => relative(join(import.meta.dirname, '..'), f));
  assert.ok(files.includes(join('src', 'crawl', 'queue-types.ts')));
  for (const f of ['src/crawl/queue.ts', 'src/crawler.ts', 'src/store.ts']) assert.ok(!files.includes(f), f);
});

test('the read API hands the UI no set config path: SetViewports carries none and there is no config-path reader', () => {
  const { runs, api } = setup();
  mkdirSync(join(runs, 'sets', SET), { recursive: true });
  writeFileSync(join(runs, 'sets', SET, 'set.json'), JSON.stringify({
    setVersion: 1, id: SET, target: 'fixture', role: 'signed-out', mode: 'full', configPath: '/abs/configs/fixture.json', configHash: 'x',
    createdAt: '2026-11-20T00:00:00Z', status: 'unfinished', breakpoints: null,
    viewports: [{ name: 'desktop', class: 'desktop', width: 1440, height: 900, isMobile: false, hasTouch: false, source: 'preset' }],
    members: [{ viewportName: 'desktop', snapshotId: null, runDir: null, status: 'pending' }],
  }));
  assert.ok(!('loadSetConfigPath' in api));
  assert.deepEqual(Object.keys(api.loadSetViewports(SET)).sort(), ['id', 'role', 'target', 'viewports']);
});
