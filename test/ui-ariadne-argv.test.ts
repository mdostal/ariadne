// SEC MOD-2: the UI's one write path, ui/lib/ariadne.ts. The argv is built only by buildArgv()
// ([subcommand, verb, --name=value..., --json, --, positionals...]), the (subcommand, verb) pair must
// be allowlisted, ARIADNE_BIN must be an absolute path, every spawn sets ARIADNE_CALLER=ui, and the
// `jobs cancel` argv is run against the real CLI. Spec: .pHive/epics/ui-complexity-scoring/specs/ui-scaffold-guards.feature
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALLOWED_COMMANDS, ArgvError, buildArgv, runAriadne } from '../ui/lib/ariadne.ts';
import type { JobStatus } from '../src/jobs.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ID = '20261120T000000Z-ab12';

const made: string[] = [];
function tmp(prefix: string): string {
  const d = mkdtempSync(join(tmpdir(), `ariadne-argv-${prefix}-`));
  made.push(d);
  return d;
}
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

async function withBin<T>(bin: string | undefined, fn: () => Promise<T>): Promise<T> {
  const saved = process.env.ARIADNE_BIN;
  if (bin === undefined) delete process.env.ARIADNE_BIN;
  else process.env.ARIADNE_BIN = bin;
  try {
    return await fn();
  } finally {
    if (saved === undefined) delete process.env.ARIADNE_BIN;
    else process.env.ARIADNE_BIN = saved;
  }
}

/** A stub CLI that records { argv, caller } per call and prints an ok envelope. */
function stub(): { bin: string; log: string; calls(): { argv: string[]; caller: string | null }[] } {
  const dir = tmp('stub');
  const bin = join(dir, 'ariadne');
  const log = join(dir, 'calls.log');
  writeFileSync(
    bin,
    `#!/usr/bin/env node\nrequire('node:fs').appendFileSync(${JSON.stringify(log)}, JSON.stringify({ argv: process.argv.slice(2), caller: process.env.ARIADNE_CALLER ?? null }) + '\\n');\nprocess.stdout.write(JSON.stringify({ ok: true, data: { echoed: process.argv.slice(2) } }) + '\\n');\n`,
  );
  chmodSync(bin, 0o755);
  return {
    bin,
    log,
    calls: () => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []),
  };
}

test('[SEC MOD-2] the allowlist is a table of (subcommand, verb) pairs: jobs cancel, measure (no verb, ui-measure-action), queue add (ui-crawl-progress), priorities set and rm (ui-priorities-editor), flows accept and reject (ui-suggestions-panel), motion picks (motion-offer-page)', () => {
  assert.deepEqual(ALLOWED_COMMANDS.map((p) => [...p]), [
    ['jobs', 'cancel'], ['measure', null], ['queue', 'add'], ['priorities', 'set'], ['priorities', 'rm'], ['flows', 'accept'], ['flows', 'reject'], ['motion', 'picks'],
  ]);
  // `motion offer` (and any other motion verb) is not allowed: the page only saves.
  assert.throws(() => buildArgv(['motion', 'offer'], {}, ['snap-1']), ArgvError);
  assert.throws(() => buildArgv(['motion', null], {}, ['snap-1']), ArgvError);
  // `priorities list` is not allowed: the page reads through loadOverlay.
  assert.throws(() => buildArgv(['priorities', 'list'], { target: 'fixture' }), ArgvError);
  assert.throws(() => buildArgv(['priorities', null]), ArgvError);
});

test('[SEC MOD-2] ui-crawl-progress: [queue, add] builds one --name=value token per option, then --json; queue run, rm and list stay refused', () => {
  const opts = {
    set: 'fixture-signed-out-set-20261120T000000Z', config: '/abs/c.json', mode: 'full', 'session-limit': '900', repeat: 'until-empty', 'max-chunks': '20', source: 'ui',
  };
  assert.deepEqual(buildArgv(['queue', 'add'], opts), [
    'queue', 'add', '--set=fixture-signed-out-set-20261120T000000Z', '--config=/abs/c.json', '--mode=full', '--session-limit=900',
    '--repeat=until-empty', '--max-chunks=20', '--source=ui', '--json',
  ]);
  for (const pair of [['queue', 'run'], ['queue', 'rm'], ['queue', 'list'], ['queue', null], ['queue'], ['queue', 'add', 'x']]) {
    assert.throws(() => buildArgv(pair as string[], opts), ArgvError, JSON.stringify(pair));
  }
});

test('[SEC MOD-2] ui-measure-action: [measure, null] builds the pinned argv; other measure shapes are refused', () => {
  const id = 'fixture-signed-out-desktop-20261123T000000Z';
  assert.deepEqual(buildArgv(['measure', null], { background: true }, [id]), ['measure', '--background', '--json', '--', id]);
  assert.deepEqual(buildArgv(['measure', null], { background: true }, ['--json']), ['measure', '--background', '--json', '--', '--json']);
  for (const pair of [['measure'], ['measure', 'run'], ['measure', ''], ['jobs', null], [null, null], ['measure', null, 'x']]) {
    assert.throws(() => buildArgv(pair as string[], { background: true }, [id]), ArgvError, JSON.stringify(pair));
  }
});

test('[SEC MOD-2] buildArgv: subcommand, verb, --name=value tokens, --json, then -- and the positionals', () => {
  assert.deepEqual(buildArgv(['jobs', 'cancel'], {}, [ID]), ['jobs', 'cancel', '--json', '--', ID]);
  assert.deepEqual(buildArgv(['jobs', 'cancel']), ['jobs', 'cancel', '--json']);
  assert.deepEqual(
    buildArgv(['jobs', 'cancel'], { reason: '-x --evil', force: true, skip: false }, ['--not-an-option']),
    ['jobs', 'cancel', '--reason=-x --evil', '--force', '--json', '--', '--not-an-option'],
  );
});

test('[SEC MOD-2] pairs outside the allowlist are rejected before any spawn', async () => {
  const s = stub();
  const refused = [['flows', 'export'], ['flows', 'rename'], ['queue', 'run'], ['queue', 'rm'], ['crawl'], ['ui'], ['crawl', 'run'], ['jobs', 'list'], ['jobs'], []];
  for (const pair of refused) {
    assert.throws(() => buildArgv(pair, {}, [ID]), ArgvError, pair.join(' '));
    const env = await withBin(s.bin, () => runAriadne(pair, {}, [ID]));
    assert.equal(env.ok, false, pair.join(' '));
    assert.equal(env.error?.code, 'internal');
  }
  assert.deepEqual(s.calls(), [], 'nothing was spawned');
});

test('[SEC MOD-2] length, control characters and option names are checked before any spawn', async () => {
  const s = stub();
  const bad: [Record<string, string | boolean>, string[]][] = [
    [{}, ['x'.repeat(513)]],
    [{}, ['a\nb']],
    [{}, ['a\u0000b']],
    [{}, ['a\u007fb']],
    [{ reason: 'x'.repeat(600) }, []],
    [{ reason: 'tab\there' }, []],
    [{ 'Bad Name': 'v' }, []],
    [{ '-x': 'v' }, []],
    [{ json: true }, []],
  ];
  for (const [opts, pos] of bad) {
    assert.throws(() => buildArgv(['jobs', 'cancel'], opts, pos), ArgvError, JSON.stringify([opts, pos]).slice(0, 60));
    const env = await withBin(s.bin, () => runAriadne(['jobs', 'cancel'], opts, pos));
    assert.equal(env.ok, false);
  }
  assert.equal(buildArgv(['jobs', 'cancel'], {}, ['x'.repeat(512)]).length, 5, '512 characters is allowed');
  assert.deepEqual(s.calls(), []);
});

test('[SEC MOD-2] no spawn when ARIADNE_BIN is unset or relative; never a PATH lookup', async () => {
  const s = stub();
  for (const bin of [undefined, '', 'ariadne', 'bin/ariadne.js', './ariadne']) {
    const env = await withBin(bin, () => runAriadne(['jobs', 'cancel'], {}, [ID]));
    assert.equal(env.ok, false, String(bin));
    assert.equal(env.error?.code, 'internal');
  }
  assert.deepEqual(s.calls(), []);
});

test('[SEC MOD-2] the spawn is the absolute ARIADNE_BIN with the built argv and ARIADNE_CALLER=ui', async () => {
  const s = stub();
  const env = await withBin(s.bin, () => runAriadne<{ echoed: string[] }>(['jobs', 'cancel'], {}, [ID]));
  assert.equal(env.ok, true);
  assert.deepEqual(s.calls(), [{ argv: ['jobs', 'cancel', '--json', '--', ID], caller: 'ui' }]);
  // A missing absolute binary is an internal error, not a throw.
  const missing = await withBin(join(tmp('none'), 'ariadne'), () => runAriadne(['jobs', 'cancel'], {}, [ID]));
  assert.equal(missing.ok, false);
  assert.equal(missing.error?.code, 'internal');
});

function queuedJob(id: string): JobStatus {
  return {
    id, kind: 'measure', state: 'queued', cycle: 1, queuedAt: '2026-11-20T00:00:00Z', startedAt: null, finishedAt: null,
    pid: null, heartbeatAt: null, cancelRequested: false, member: null, lastRunDir: null, exitCode: null, error: null,
    progress: null, checkpointSec: null,
  };
}

test('[SEC MOD-2] the jobs cancel argv runs against the real CLI (node --import tsx src/cli.ts)', () => {
  const home = tmp('home');
  mkdirSync(join(home, 'jobs'), { recursive: true });
  writeFileSync(join(home, 'jobs', `${ID}.json`), JSON.stringify(queuedJob(ID)));
  const argv = buildArgv(['jobs', 'cancel'], {}, [ID]);
  const r = spawnSync(process.execPath, ['--import', 'tsx', join(REPO, 'src', 'cli.ts'), ...argv], {
    cwd: REPO, env: { ...process.env, ARIADNE_HOME: home, ARIADNE_CALLER: 'ui' }, encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  const env = JSON.parse(r.stdout.trim());
  assert.equal(env.ok, true);
  assert.equal(env.data.state, 'cancelled');
  assert.ok(existsSync(join(home, 'jobs', `${ID}.cancel`)));
});

test('[SEC MOD-2] runAriadne with ARIADNE_BIN = the real CLI entry (as `ariadne ui` sets it) cancels a job', async () => {
  const home = tmp('home2');
  mkdirSync(join(home, 'jobs'), { recursive: true });
  writeFileSync(join(home, 'jobs', `${ID}.json`), JSON.stringify(queuedJob(ID)));
  const saved = process.env.ARIADNE_HOME;
  process.env.ARIADNE_HOME = home;
  try {
    const env = await withBin(join(REPO, 'bin', 'ariadne.js'), () => runAriadne<JobStatus>(['jobs', 'cancel'], {}, [ID]));
    assert.equal(env.ok, true, JSON.stringify(env));
    assert.equal(env.data?.state, 'cancelled');
    const unknown = await withBin(join(REPO, 'bin', 'ariadne.js'), () => runAriadne<JobStatus>(['jobs', 'cancel'], {}, ['20261120T000000Z-none']));
    assert.equal(unknown.ok, false);
    assert.equal(unknown.error?.code, 'not-found');
  } finally {
    if (saved === undefined) delete process.env.ARIADNE_HOME;
    else process.env.ARIADNE_HOME = saved;
  }
});

test('runAriadne with a bare AbortSignal: aborting kills the child and the call settles as a failure', { timeout: 30_000 }, async () => {
  const dir = tmp('abort');
  const bin = join(dir, 'ariadne');
  const pidFile = join(dir, 'pid');
  // Prints an ok envelope only if it lives 8 s: an aborted call must never see it.
  writeFileSync(bin, `#!/usr/bin/env node
require('node:fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
setTimeout(() => process.stdout.write(JSON.stringify({ ok: true, data: null }) + '\\n'), 8000);
`);
  chmodSync(bin, 0o755);
  const controller = new AbortController();
  const started = Date.now();
  const env = await withBin(bin, async () => {
    const call = runAriadne(['jobs', 'cancel'], {}, [ID], controller.signal);
    while (!existsSync(pidFile) || readFileSync(pidFile, 'utf8') === '') await new Promise((r) => setTimeout(r, 20));
    controller.abort();
    return call;
  });
  assert.equal(env.ok, false, JSON.stringify(env));
  assert.equal(env.error?.code, 'internal');
  assert.ok(Date.now() - started < 6000, 'settled on the abort, not when the child would have answered');
  const pid = Number(readFileSync(pidFile, 'utf8'));
  let alive = true;
  for (let i = 0; i < 100 && alive; i++) {
    try {
      process.kill(pid, 0);
      await new Promise((r) => setTimeout(r, 20));
    } catch {
      alive = false;
    }
  }
  assert.equal(alive, false, 'the child was killed');
});
