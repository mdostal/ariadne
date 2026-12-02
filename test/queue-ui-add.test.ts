// `queue add` from the UI (ui-crawl-progress fix round 1; src/cli/queue.ts belongs to crawl-run-queue,
// changed here by planner decision): the REAL CLI run with the exact argv POST /api/queue builds
// (ui/lib/enqueue-argv.ts enqueueOptions + ui/lib/ariadne.ts buildArgv) for Resume and Start-new;
// --set from the UI takes the set's own config and refuses every path option; and the SEC MOD-7 rules
// re-checked under ARIADNE_HOME/queue/add.lock, so concurrent adds for one set give exactly one job.
// No crawl runs: enqueueing sends no request.
// Spec: .pHive/epics/ui-complexity-scoring/specs/ui-crawl-progress.feature
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { acquireLock } from '../src/lock.ts';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { QueueJob } from '../src/crawl/queue-types.ts';
import type { JobStatus } from '../src/jobs.ts';
import { buildArgv } from '../ui/lib/ariadne.ts';
import { enqueueOptions } from '../ui/lib/enqueue-argv.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const made: string[] = [];
function tmp(name: string): string {
  const d = mkdtempSync(join(tmpdir(), `ariadne-queue-ui-${name}-`));
  made.push(d);
  return d;
}
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

interface Env { home: string; runs: string; cfg: string; lock: string }
interface CliRun { code: number | null; env: { ok: boolean; jobId?: string; error?: { code: string; message: string } }; err: string }

function setup(): Env {
  const base = tmp('base');
  const runs = join(base, 'runs');
  mkdirSync(runs);
  const cfg = join(base, 'configs', 'fixture.json');
  mkdirSync(dirname(cfg));
  writeFileSync(cfg, JSON.stringify({ target: 'fixture', startUrl: 'http://127.0.0.1:9/', outDir: runs }));
  return { home: join(base, 'home'), runs, cfg, lock: join(base, 'crawl.lock') };
}

/** The real CLI, as `ariadne ui` spawns it: ARIADNE_CALLER=ui unless `caller` says otherwise, ARIADNE_RUNS set. */
function cli(e: Env, argv: string[], caller: string | null = 'ui'): Promise<CliRun> {
  const env: NodeJS.ProcessEnv = { ...process.env, ARIADNE_HOME: e.home, ARIADNE_RUNS: e.runs, ARIADNE_LOCK: e.lock };
  delete env.NODE_TEST_CONTEXT;
  if (caller === null) delete env.ARIADNE_CALLER;
  else env.ARIADNE_CALLER = caller;
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/cli.ts', ...argv], { cwd: REPO, env, shell: false });
  let out = '';
  let err = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { err += d; });
  return new Promise((r) => child.on('close', (code) => r({ code, env: JSON.parse(out.trim().split('\n').pop() || '{}'), err })));
}

const queueJobOf = (e: Env, id: string): QueueJob => JSON.parse(readFileSync(join(e.home, 'queue', `${id}.json`), 'utf8')) as QueueJob;
const statusOf = (e: Env, id: string): JobStatus => JSON.parse(readFileSync(join(e.home, 'jobs', `${id}.json`), 'utf8')) as JobStatus;
function setStatus(e: Env, id: string, patch: Partial<JobStatus>): void {
  writeFileSync(join(e.home, 'jobs', `${id}.json`), JSON.stringify({ ...statusOf(e, id), ...patch }));
}

/** A full-mode crawl set created by the person at the CLI (its own job then ended), as the UI finds it. */
async function personSet(e: Env): Promise<string> {
  const r = await cli(e, ['queue', 'add', `--config=${e.cfg}`, '--viewports=desktop,tablet,mobile', '--mode=full', '--session-limit=900', '--json'], null);
  assert.equal(r.code, 0, r.err);
  setStatus(e, r.env.jobId!, { state: 'done', finishedAt: new Date().toISOString() });
  return queueJobOf(e, r.env.jobId!).setId!;
}

/** The argv the route builds (enqueueOptions + buildArgv). */
function routeArgv(action: 'resume' | 'new', setId: string, o: { sessionLimitSec?: number; maxChunks?: number } = {}): string[] {
  return buildArgv(['queue', 'add'], enqueueOptions({ action, setId, sessionLimitSec: o.sessionLimitSec ?? 900, maxChunks: o.maxChunks ?? 20 }));
}

test('Resume: the route\'s exact argv runs through the real CLI\'s validation; the job carries the set\'s own config', async () => {
  const e = setup();
  const setId = await personSet(e);
  const argv = routeArgv('resume', setId);
  // AC4's pinned argv: ids only, `--name=value` tokens.
  assert.deepEqual(argv, ['queue', 'add', `--set=${setId}`, '--mode=full', '--session-limit=900', '--repeat=until-empty', '--max-chunks=20', '--source=ui', '--json']);
  const r = await cli(e, argv);
  assert.equal(r.code, 0, `${r.err} ${JSON.stringify(r.env)}`);
  const q = queueJobOf(e, r.env.jobId!);
  assert.equal(q.setId, setId);
  assert.equal(q.createdBy, 'ui');
  assert.deepEqual(q.repeat, { until: 'frontier-empty', maxChunks: 20 });
  assert.deepEqual(q.args, [`--config=${e.cfg}`, '--session-limit=900', '--mode=full']);
  assert.equal(statusOf(e, r.env.jobId!).state, 'queued');
});

test('Start-new: the route\'s exact argv runs through the real CLI; a new pending set from the same config', async () => {
  const e = setup();
  const setId = await personSet(e);
  const argv = routeArgv('new', setId, { sessionLimitSec: 1800, maxChunks: 7 });
  // AC5's argv (planner decision): the set id only; the CLI takes the config and viewports from its set.json.
  assert.deepEqual(argv, ['queue', 'add', `--from-set=${setId}`, '--mode=full', '--session-limit=1800', '--repeat=until-empty', '--max-chunks=7', '--source=ui', '--json']);
  const r = await cli(e, argv);
  assert.equal(r.code, 0, `${r.err} ${JSON.stringify(r.env)}`);
  const q = queueJobOf(e, r.env.jobId!);
  assert.notEqual(q.setId, setId);
  assert.equal(q.createdBy, 'ui');
  assert.deepEqual(q.repeat, { until: 'frontier-empty', maxChunks: 7 });
  const set = JSON.parse(readFileSync(join(e.runs, 'sets', q.setId!, 'set.json'), 'utf8'));
  assert.equal(set.configPath, e.cfg);
  assert.deepEqual(set.viewports.map((v: { name: string }) => v.name), ['desktop', 'tablet', 'mobile']);
  assert.deepEqual(q.args, [`--config=${e.cfg}`, '--viewports=desktop,tablet,mobile', '--session-limit=1800', '--mode=full']);
});

test('planner decisions on AC4/AC5: any UI caller is refused --config, --measure-config, --priorities, --viewport and --viewports (exit 2), writing nothing', async () => {
  const e = setup();
  const setId = await personSet(e);
  const before = readdirSync(join(e.home, 'queue')).sort();
  const tail = ['--mode=full', '--session-limit=900', '--max-chunks=20'];
  const extras = [`--config=${e.cfg}`, '--measure-config=/etc/passwd', '--priorities=/etc/passwd', '--viewports=desktop', '--viewport=desktop'];
  for (const named of [[`--set=${setId}`], [`--from-set=${setId}`], []]) {
    for (const extra of extras) {
      for (const [caller, source] of [['ui', []], [null, ['--source=ui']]] as const) {
        const r = await cli(e, ['queue', 'add', ...named, extra, ...tail, ...source, '--json'], caller);
        assert.equal(r.code, 2, `${named} ${extra} ${caller}: ${r.err}`);
        assert.equal(r.env.error?.code, 'invalid-config');
      }
    }
  }
  // An unknown set, --set with --from-set, and no --max-chunks (SEC MOD-7) are refused too.
  assert.equal((await cli(e, ['queue', 'add', '--set=nope-signed-out-set-20261122T000000Z', ...tail, '--json'])).code, 2);
  assert.equal((await cli(e, ['queue', 'add', '--from-set=nope-signed-out-set-20261122T000000Z', ...tail, '--json'])).code, 2);
  assert.equal((await cli(e, ['queue', 'add', `--set=${setId}`, `--from-set=${setId}`, ...tail, '--json'])).code, 2);
  assert.equal((await cli(e, ['queue', 'add', `--set=${setId}`, '--mode=full', '--session-limit=900', '--json'])).code, 2);
  // At the CLI, --from-set replaces --config and --viewports, so it takes neither.
  assert.equal((await cli(e, ['queue', 'add', `--from-set=${setId}`, `--config=${e.cfg}`, '--mode=full', '--session-limit=900', '--json'], null)).code, 2);
  assert.deepEqual(readdirSync(join(e.home, 'queue')).sort(), before);
  // The person at the CLI still passes --config with --set, and may use --from-set alone.
  assert.equal((await cli(e, ['queue', 'add', `--set=${setId}`, `--config=${e.cfg}`, '--mode=full', '--session-limit=900', '--json'], null)).code, 0);
  const fromCli = await cli(e, ['queue', 'add', `--from-set=${setId}`, '--mode=full', '--session-limit=900', '--json'], null);
  assert.equal(fromCli.code, 0, fromCli.err);
  assert.equal(queueJobOf(e, fromCli.env.jobId!).createdBy, 'cli');
});

test('[SEC MOD-7] three concurrent UI adds for one set: exactly one job; the others answer running with its id', async () => {
  const e = setup();
  const setId = await personSet(e);
  const argv = routeArgv('resume', setId);
  const n = Number(process.env.CONCURRENT_ADDS ?? 3);
  const runs = await Promise.all(Array.from({ length: n }, () => cli(e, argv)));
  const ok = runs.filter((r) => r.code === 0);
  assert.equal(ok.length, 1, runs.map((r) => JSON.stringify(r.env)).join('\n'));
  const winner = ok[0].env.jobId!;
  for (const r of runs.filter((x) => x.code !== 0)) {
    assert.equal(r.code, 1, r.err);
    assert.equal(r.env.error?.code, 'running', `${JSON.stringify(r.env)} ${r.err}`);
    assert.deepEqual((r.env as { data?: unknown }).data, { reason: 'set-active' });
    assert.equal(r.env.jobId, winner);
  }
  const active = readdirSync(join(e.home, 'queue')).filter((n) => n.endsWith('.json')).map((n) => n.slice(0, -5))
    .filter((id) => ['queued', 'running'].includes(statusOf(e, id).state));
  assert.deepEqual(active, [winner]);
  assert.ok(!existsSync(join(e.home, 'queue', 'add.lock')), 'the add lock is released');
});

test('[SEC MOD-7] the CLI refuses a UI add when 10 jobs are queued; a running job whose owner died does not block the set', async () => {
  const e = setup();
  const setId = await personSet(e);
  // A ghost: running, dead pid, heartbeat an hour old. listQueue marks it crashed, so Resume is allowed.
  const first = await cli(e, routeArgv('resume', setId));
  assert.equal(first.code, 0, first.err);
  const hourAgo = new Date(Date.now() - 3_600_000).toISOString();
  setStatus(e, first.env.jobId!, { state: 'running', pid: 2 ** 22 + 7, startedAt: hourAgo, heartbeatAt: hourAgo });
  const again = await cli(e, routeArgv('resume', setId));
  assert.equal(again.code, 0, JSON.stringify(again.env));
  assert.equal(statusOf(e, first.env.jobId!).error?.code, 'crashed');
  // Nine more queued jobs from the person (the CLI's own adds are not limited): ten queued.
  for (let i = 0; i < 9; i++) {
    const r = await cli(e, ['queue', 'add', `--config=${e.cfg}`, '--viewports=desktop', '--mode=full', '--session-limit=900', '--json'], null);
    assert.equal(r.code, 0, r.err);
  }
  const full = await cli(e, routeArgv('new', setId));
  assert.equal(full.code, 1);
  assert.equal(full.env.error?.code, 'running');
  assert.match(full.env.error!.message, /^queue full: 10 jobs are queued/);
  assert.deepEqual((full.env as { data?: unknown }).data, { reason: 'queue-full' });
  assert.equal(full.env.jobId, undefined, 'a full queue links no other set\'s job');
});

test('[SEC MOD-7] an add lock held by a live process past the wait answers "queue busy, try again" (reason queue-busy), writing nothing', async () => {
  const e = setup();
  const setId = await personSet(e);
  const before = readdirSync(join(e.home, 'queue')).sort();
  // This test process holds ARIADNE_HOME/queue/add.lock (alive, so never taken over), as a hung add would.
  const release = acquireLock(join(e.home, 'queue', 'add.lock'), 'a hung add');
  let r: CliRun;
  try {
    r = await cli(e, routeArgv('resume', setId));
  } finally {
    release();
  }
  assert.equal(r.code, 1, r.err);
  assert.equal(r.env.error?.code, 'running');
  assert.match(r.env.error!.message, /^queue busy, try again/);
  assert.deepEqual((r.env as { data?: unknown }).data, { reason: 'queue-busy' });
  assert.equal(r.env.jobId, undefined);
  assert.deepEqual(readdirSync(join(e.home, 'queue')).filter((n) => n !== 'add.lock').sort(), before.filter((n) => n !== 'add.lock'));
});

test('an error escaping the add path inside the lock (crash marking cannot write) still prints one internal JSON envelope and frees the lock', async () => {
  const e = setup();
  const setId = await personSet(e);
  // A ghost job that listQueue must mark crashed, in a jobs directory it cannot write.
  const first = await cli(e, routeArgv('resume', setId));
  assert.equal(first.code, 0, first.err);
  const hourAgo = new Date(Date.now() - 3_600_000).toISOString();
  setStatus(e, first.env.jobId!, { state: 'running', pid: 2 ** 22 + 7, startedAt: hourAgo, heartbeatAt: hourAgo });
  chmodSync(join(e.home, 'jobs'), 0o500);
  let r: CliRun;
  try {
    r = await cli(e, routeArgv('new', setId));
  } finally {
    chmodSync(join(e.home, 'jobs'), 0o700);
  }
  assert.equal(r.code, 1, r.err);
  assert.equal(r.env.ok, false);
  assert.equal(r.env.error?.code, 'internal');
  assert.match(r.env.error!.message, /^queue add failed: /);
  assert.ok(!existsSync(join(e.home, 'queue', 'add.lock')), 'the add lock is released');
});
