// The read side of the jobs registry (C11 loadJob/listJobs, src/read/queue.ts): JSON only, ids
// validated with isJobId (SEC MOD-4), files confined to ARIADNE_HOME/jobs with no symlink.
// The hostile-input rows live in READ_INPUT_CASES (test/read.test.ts).
// Spec: .pHive/epics/ui-complexity-scoring/specs/ui-scaffold-guards.feature
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createReadApi, CorruptJobError, isJobId, JOB_ID_RE } from '../src/read/index.ts';
import { JOB_ID_RE as JOB_ID_RE_FROM_JOBS, jobStatusPath } from '../src/jobs.ts';

const made: string[] = [];
function tmp(prefix: string): string {
  const d = mkdtempSync(join(tmpdir(), `ariadne-read-jobs-${prefix}-`));
  made.push(d);
  return d;
}
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

const status = (id: string, state = 'queued', queuedAt = '2026-11-20T00:00:00Z') =>
  JSON.stringify({ id, kind: 'measure', state, cycle: 1, queuedAt, startedAt: null, finishedAt: null, pid: null, heartbeatAt: null, cancelRequested: false, member: null, lastRunDir: null, exitCode: null, error: null, progress: null, checkpointSec: null });

function setup() {
  const base = tmp('base');
  const home = join(base, 'home');
  mkdirSync(join(home, 'jobs'), { recursive: true });
  return { base, home, api: createReadApi({ runsRoot: join(base, 'runs'), home }) };
}

test('[SEC MOD-4] isJobId is JOB_ID_RE, declared once and re-exported by src/jobs.ts', () => {
  assert.equal(JOB_ID_RE, JOB_ID_RE_FROM_JOBS);
  assert.equal(JOB_ID_RE.source, '^\\d{8}T\\d{6}Z-[a-z0-9]{4}$');
  for (const ok of ['20261120T000000Z-ab12', '20261120T235959Z-0000']) assert.ok(isJobId(ok), ok);
  for (const bad of ['../x', '..%2Fx', 'abc', 'a'.repeat(300), '20261120T000000Z-AB12', '20261120T000000Z-ab12.json', '20261120T000000Z-ab12/', ' 20261120T000000Z-ab12', 42, null]) {
    assert.equal(isJobId(bad), false, String(bad));
  }
  assert.throws(() => jobStatusPath('../x'));
});

test('loadJob reads a status file; null when there is none', () => {
  const { home, api } = setup();
  writeFileSync(join(home, 'jobs', '20261120T000000Z-ab12.json'), status('20261120T000000Z-ab12', 'running'));
  assert.equal(api.loadJob('20261120T000000Z-ab12')?.state, 'running');
  assert.equal(api.loadJob('20261120T000000Z-none'), null);
});

test('loadJob throws CorruptJobError for a file that is not a JobStatus of its id; listJobs skips it', () => {
  const { home, api } = setup();
  writeFileSync(join(home, 'jobs', '20261120T000000Z-bad1.json'), '{not json');
  writeFileSync(join(home, 'jobs', '20261120T000000Z-bad2.json'), status('20261120T000000Z-othr'));
  writeFileSync(join(home, 'jobs', '20261120T000000Z-bad3.json'), JSON.stringify({ id: '20261120T000000Z-bad3', kind: 'measure', state: 'exploded' }));
  writeFileSync(join(home, 'jobs', '20261120T000000Z-good.json'), status('20261120T000000Z-good'));
  for (const id of ['20261120T000000Z-bad1', '20261120T000000Z-bad2', '20261120T000000Z-bad3']) {
    assert.throws(() => api.loadJob(id), CorruptJobError, id);
  }
  assert.deepEqual(api.listJobs().map((j) => j.id), ['20261120T000000Z-good']);
});

test('listJobs: queue order, active filter, and non-job names skipped', () => {
  const { home, api } = setup();
  const w = (id: string, state: string, at: string) => writeFileSync(join(home, 'jobs', `${id}.json`), status(id, state, at));
  w('20261120T000003Z-cccc', 'done', '2026-11-20T00:00:03Z');
  w('20261120T000001Z-aaaa', 'running', '2026-11-20T00:00:01Z');
  w('20261120T000002Z-bbbb', 'queued', '2026-11-20T00:00:02Z');
  w('20261120T000004Z-dddd', 'failed', '2026-11-20T00:00:04Z');
  writeFileSync(join(home, 'jobs', '20261120T000001Z-aaaa.cancel'), 'x');
  writeFileSync(join(home, 'jobs', 'notes.json'), status('notes'));
  writeFileSync(join(home, 'jobs', '20261120T000005Z-eeee.json.tmp-1-ab'), status('20261120T000005Z-eeee'));
  mkdirSync(join(home, 'jobs', '20261120T000006Z-dir0.json'));
  assert.deepEqual(api.listJobs().map((j) => j.id), ['20261120T000001Z-aaaa', '20261120T000002Z-bbbb', '20261120T000003Z-cccc', '20261120T000004Z-dddd']);
  assert.deepEqual(api.listJobs({ active: true }).map((j) => j.id), ['20261120T000001Z-aaaa', '20261120T000002Z-bbbb']);
});

test('[SEC MOD-4] a jobs directory that is a symlink out of ARIADNE_HOME: listJobs is empty, loadJob is null', () => {
  const base = tmp('dirlink');
  const home = join(base, 'home');
  mkdirSync(home);
  mkdirSync(join(base, 'elsewhere'));
  writeFileSync(join(base, 'elsewhere', '20261120T000000Z-ab12.json'), status('20261120T000000Z-ab12'));
  symlinkSync(join(base, 'elsewhere'), join(home, 'jobs'));
  const api = createReadApi({ runsRoot: join(base, 'runs'), home });
  assert.deepEqual(api.listJobs(), []);
  assert.equal(api.loadJob('20261120T000000Z-ab12'), null);
});

test('no jobs directory: listJobs is empty and loadJob is null', () => {
  const base = tmp('none');
  const api = createReadApi({ runsRoot: join(base, 'runs'), home: join(base, 'home') });
  assert.deepEqual(api.listJobs(), []);
  assert.equal(api.loadJob('20261120T000000Z-ab12'), null);
});
