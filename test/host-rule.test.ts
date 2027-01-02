// Host rule: nothing an agent-run Ariadne command writes may land outside the host root, and what
// Ariadne writes is private. The host root (src/host-root.mjs) is ARIADNE_HOST_ROOT, else /pantheon
// when it exists (dragon), else <repo>/.scratch/host; every guard here is measured against it. Specs: .pHive/epics/ui-complexity-scoring/specs/host-rule-env.feature.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync, type SpawnSyncReturns } from 'node:child_process';
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import {
  ariadneHome, confine, ensurePrivateDir, homePath, isSlug, PathEscapeError, runsRoot, secretsDir, SLUG_RE,
  writePrivateAtomic,
} from '../src/paths.ts';
import { buildConfig } from '../src/config.ts';
import { crawl, resumeDirFor } from '../src/crawler.ts';
import { readGraphJson, writeGraphJson, writeGraphSqlite } from '../src/store.ts';
import { startFixture } from './fixtures/server.ts';
import { hostRoot, LOCAL_ROOT } from '../src/host-root.mjs';
import { canonicalPath, DRAGON_ROOT, hostDefaults, HOST_ROOT, HOST_SCRATCH, reEscape, underRoot } from './helpers/host-root.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ENV_SH = join(REPO, 'scripts', 'env.sh');
const GUARD = 'host rule: run tests via scripts/env.sh';
const HOST_VARS = ['TMPDIR', 'ARIADNE_HOME', 'PLAYWRIGHT_BROWSERS_PATH', 'npm_config_cache', 'UV_CACHE_DIR', 'ARIADNE_SANDBOX_HOME'] as const;
/** A path outside the host root that cannot be created (/ is not writable), so a mistake here spills nothing. */
const OUTSIDE = '/nonexistent-ariadne';
/** The defaults env.sh derives from the root of this run. */
const DEFAULTS = hostDefaults(HOST_ROOT);
/** "Not under <root>/", as env.sh and the check scripts say it. */
const NOT_UNDER = new RegExp(`not under ${reEscape(HOST_ROOT)}/`);
/** <root>/../../<tail>: starts with the root but resolves to /<tail>, outside it. */
const viaRoot = (tail: string): string => `${HOST_ROOT}${'/..'.repeat(HOST_ROOT.split('/').filter(Boolean).length)}/${tail}`;
const mode = (p: string): number => statSync(p).mode & 0o777;

/** A fresh temp directory under TMPDIR, removed when this file's tests are done. */
const made: string[] = [];
function tmp(prefix: string): string {
  const d = mkdtempSync(join(tmpdir(), `ariadne-${prefix}-`));
  made.push(d);
  return d;
}
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

function withUmask<T>(mask: number, fn: () => T): T {
  const old = process.umask(mask);
  try {
    return fn();
  } finally {
    process.umask(old);
  }
}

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

/** The caller's environment as it is before scripts/env.sh: no host-rule variable set. */
function callerEnv(over: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const k of [...HOST_VARS, 'ARIADNE_REAL_HOME', 'ARIADNE_LOCK', 'ARIADNE_RUNS', 'NODE_TEST_CONTEXT']) delete env[k];
  env.HOME = `${OUTSIDE}/caller-home`;
  for (const [k, v] of Object.entries(over)) {
    if (v === undefined) delete env[k];
    else env[k] = v;
  }
  return env;
}

function envSh(args: string[], env: NodeJS.ProcessEnv): SpawnSyncReturns<string> {
  return spawnSync(ENV_SH, args, { cwd: REPO, env, encoding: 'utf8' });
}

function parseEnv(out: string): Record<string, string> {
  return Object.fromEntries(out.split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
}

/** Every file and directory at or below `root`. */
function walk(root: string): string[] {
  const out = [root];
  if (statSync(root).isDirectory()) for (const e of readdirSync(root)) out.push(...walk(join(root, e)));
  return out;
}

// ---------- AC7: this must stay the first test of the file ----------

test(GUARD, () => {
  const outside = [
    ['HOME', process.env.HOME],
    ['TMPDIR', tmpdir()],
  ].filter(([, v]) => !underRoot(v));
  assert.equal(
    outside.length, 0,
    `run tests via scripts/env.sh, e.g. "scripts/env.sh npm test" (outside ${HOST_ROOT}: ${outside.map(([k, v]) => `${k}=${v}`).join(', ')})`,
  );
});

test('host rule: without env.sh the guard fails and names the fix', () => {
  // Only the guard test runs in the child (name pattern), and it writes nothing. tsx's compile cache
  // is switched off so the child cannot touch its (deliberately wrong) temp directory.
  const runGuard = (over: Record<string, string>) => spawnSync(
    process.execPath,
    ['--import', 'tsx', '--test', '--test-reporter=tap', `--test-name-pattern=^${GUARD}$`, 'test/host-rule.test.ts'],
    { cwd: REPO, env: { ...process.env, NODE_TEST_CONTEXT: undefined, TSX_DISABLE_CACHE: '1', ...over }, encoding: 'utf8' },
  );
  const cases: Record<string, string>[] = [{ HOME: `${OUTSIDE}/home` }, { TMPDIR: `${OUTSIDE}/tmp` }];
  for (const over of cases) {
    const r = runGuard(over);
    assert.equal(r.status, 1, `guard passed with ${JSON.stringify(over)}:\n${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /run tests via scripts\/env\.sh/);
    assert.match(r.stdout, new RegExp(`${Object.keys(over)[0]}=${OUTSIDE}`));
  }
  const ok = runGuard({});
  assert.equal(ok.status, 0, `${ok.stdout}${ok.stderr}`);
  assert.match(ok.stdout, /# pass 1\b/);
});

test('host rule: the pretest check stops plain `npm test` before any test file runs', () => {
  const check = (over: Record<string, string>) => spawnSync(process.execPath, ['scripts/check-test-env.mjs'], {
    cwd: REPO, env: { ...process.env, ...over }, encoding: 'utf8',
  });
  for (const over of [{ HOME: `${OUTSIDE}/home` }, { TMPDIR: `${OUTSIDE}/tmp` }] as Record<string, string>[]) {
    const r = check(over);
    assert.equal(r.status, 1, JSON.stringify(over));
    assert.match(r.stderr, /run tests via scripts\/env\.sh/);
    assert.match(r.stderr, new RegExp(`${Object.keys(over)[0]}=${OUTSIDE}`));
  }
  assert.equal(check({}).status, 0);
  assert.equal(check({}).stderr, '');

  // The real thing: `npm test` with HOME outside the root. npm runs pretest first; it fails, so the
  // test runner never starts (no test output) and nothing is written to the caller's temp directory.
  // (The marker stops a chain of nested runs if the pretest script is ever removed.)
  if (process.env.ARIADNE_NESTED_NPM_TEST) return;
  const npm = spawnSync('npm', ['test'], {
    cwd: REPO, env: { ...process.env, NODE_TEST_CONTEXT: undefined, ARIADNE_NESTED_NPM_TEST: '1', HOME: `${OUTSIDE}/home` }, encoding: 'utf8',
  });
  const out = `${npm.stdout}${npm.stderr}`;
  assert.equal(npm.status, 1, out);
  assert.match(out, /run tests via scripts\/env\.sh/);
  assert.doesNotMatch(out, /node --import tsx --test|^(✔|✖|ℹ tests|# tests)/m, 'no test file ran');
});

test('check-sandbox-home lists entries and exits 1; an empty or missing directory passes', () => {
  const run = (...args: string[]) => spawnSync(process.execPath, ['scripts/check-sandbox-home.mjs', ...args], { cwd: REPO, encoding: 'utf8' });
  const d = tmp('sandbox');
  assert.equal(run(d).status, 0);
  assert.equal(run(join(d, 'never-created')).status, 0);
  writeFileSync(join(d, '.npmrc'), '');
  mkdirSync(join(d, '.pki'));
  const bad = run(d);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /\.npmrc/);
  assert.match(bad.stderr, /\.pki/);
  // Without an argument it checks $HOME only when that is the env.sh sandbox HOME.
  const viaHome = (home: string, sandbox: string) => spawnSync(process.execPath, ['scripts/check-sandbox-home.mjs'], {
    cwd: REPO, env: { ...process.env, HOME: home, ARIADNE_SANDBOX_HOME: sandbox }, encoding: 'utf8',
  });
  assert.equal(viaHome(d, d).status, 1);
  assert.equal(viaHome(d, join(d, 'other')).status, 0);
});

test('check-tmp-spill fails on Chromium and Playwright entries this uid created after the start marker, and only warns on D-Bus sockets', () => {
  const run = (...args: string[]) => spawnSync(process.execPath, ['scripts/check-tmp-spill.mjs', ...args], { cwd: REPO, encoding: 'utf8' });
  // File times come from the kernel's coarse clock: let it tick past the marker (or past the
  // entries made before it) so "before" and "after" are unambiguous.
  const tick = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  const d = tmp('spill'); // stands in for /tmp
  const marker = join(tmp('spill-marker'), 'start.json');
  writeFileSync(join(d, 'dbus-before'), ''); // existed before the run: never listed
  mkdirSync(join(d, 'playwright-before')); // existed before the run: never counted
  tick();

  // A new dbus-* socket alone (Bambu Studio makes these as the same uid): a warning, exit 0.
  assert.equal(run('start', '--marker', marker).status, 0);
  assert.ok(existsSync(marker));
  tick();
  writeFileSync(join(d, 'dbus-AbCd1234'), '');
  writeFileSync(join(d, 'flayr-render-font-1'), ''); // someone else's kind of file: not a known pattern
  const warn = run('check', '--marker', marker, d);
  assert.equal(warn.status, 0, warn.stderr);
  assert.match(warn.stderr, /warning: D-Bus sockets/);
  assert.ok(warn.stderr.includes(join(d, 'dbus-AbCd1234 (file')), warn.stderr);
  assert.match(warn.stderr, /ss -xlp \| grep <path>/);
  assert.doesNotMatch(warn.stderr, /dbus-before|playwright-before|flayr-render-font/);
  assert.ok(!existsSync(marker), 'check removes the marker');

  // New Chromium and Playwright entries fail the run; a dbus-* beside them is still only a warning.
  tick();
  assert.equal(run('start', '--marker', marker).status, 0);
  tick();
  writeFileSync(join(d, 'dbus-EfGh5678'), '');
  mkdirSync(join(d, '.org.chromium.Chromium.x1y2z3'));
  mkdirSync(join(d, 'playwright-artifacts-q9'));
  const bad = run('check', '--marker', marker, d);
  assert.equal(bad.status, 1, bad.stdout);
  const [warnPart, failPart] = bad.stderr.split(/(?=check-tmp-spill: entries owned)/);
  assert.ok(warnPart.includes(join(d, 'dbus-EfGh5678 (file')), bad.stderr);
  for (const name of ['.org.chromium.Chromium.x1y2z3 (directory', 'playwright-artifacts-q9 (directory']) {
    assert.ok(failPart.includes(join(d, name)), `${name} listed as a failure:\n${bad.stderr}`);
  }
  assert.doesNotMatch(failPart, /dbus-/);
  assert.doesNotMatch(bad.stderr, /dbus-before|dbus-AbCd1234|playwright-before|flayr-render-font/);
  assert.ok(existsSync(join(d, 'dbus-EfGh5678')) && existsSync(join(d, 'playwright-artifacts-q9')), 'check deletes nothing');

  // A new run: everything above is now older than the marker.
  tick();
  assert.equal(run('start', '--marker', marker).status, 0);
  assert.equal(run('check', '--marker', marker, d).status, 0);
  // Entries another uid owns are ignored, however new.
  assert.equal(run('start', '--marker', marker).status, 0);
  tick();
  mkdirSync(join(d, 'playwright-other'));
  const other = run('check', '--marker', marker, '--uid', String(process.getuid!() + 1), d);
  assert.equal(other.status, 0, other.stderr);
  assert.doesNotMatch(other.stderr, /playwright-other/);
  // No marker (the run did not start through npm test): nothing to check.
  const none = run('check', '--marker', marker, d);
  assert.equal(none.status, 0);
  assert.match(none.stdout, /no start marker/);
  // The marker itself obeys the host rule.
  const outside = run('start', '--marker', `${OUTSIDE}/start.json`);
  assert.equal(outside.status, 1);
  assert.match(outside.stderr, NOT_UNDER);
  assert.ok(!existsSync(OUTSIDE));
});

// ---------- AC3: scripts/env.sh ----------

test('on dragon (root /pantheon) the defaults are the /pantheon paths used before the root existed', () => {
  assert.equal(DRAGON_ROOT, '/pantheon');
  assert.deepEqual(hostDefaults('/pantheon'), {
    TMPDIR: '/pantheon/scratch/tmp',
    ARIADNE_HOME: '/pantheon/shared/ariadne/home',
    PLAYWRIGHT_BROWSERS_PATH: '/pantheon/scratch/ms-playwright',
    npm_config_cache: '/pantheon/cache/npm',
    UV_CACHE_DIR: '/pantheon/cache/uv',
    ARIADNE_SANDBOX_HOME: '/pantheon/scratch/ariadne/sandbox-home',
  });
});

test('hostRoot: ARIADNE_HOST_ROOT first (canonical), else /pantheon when it exists, else <repo>/.scratch/host', () => {
  const base = tmp('hostroot');
  assert.equal(hostRoot({ ARIADNE_HOST_ROOT: join(base, 'a', '..', 'r') }), join(base, 'r'));
  symlinkSync(base, join(base, 'link'));
  assert.equal(hostRoot({ ARIADNE_HOST_ROOT: join(base, 'link', 'r') }), join(base, 'r'));
  assert.throws(() => hostRoot({ ARIADNE_HOST_ROOT: 'relative/root' }), /not an absolute path/);
  assert.throws(() => hostRoot({ ARIADNE_HOST_ROOT: '/' }), /not allowed/);
  assert.throws(() => hostRoot({ ARIADNE_HOST_ROOT: '/..' }), /not allowed/);
  const unset = hostRoot({});
  assert.equal(unset, existsSync('/pantheon') && statSync('/pantheon').isDirectory() ? '/pantheon' : canonicalPath(LOCAL_ROOT));
  assert.equal(hostRoot({ ARIADNE_HOST_ROOT: '' }), unset, 'an empty value is the same as unset');
  assert.equal(LOCAL_ROOT, join(REPO, '.scratch', 'host'));
  assert.match(readFileSync(join(REPO, '.gitignore'), 'utf8'), /^\.scratch\/$/m, '.scratch/ is ignored');
});

test('ui/e2e/host-root.ts (CommonJS for Playwright) resolves the root as src/host-root.mjs does', async () => {
  const ui = await import('../ui/e2e/host-root.ts');
  const base = tmp('uiroot');
  symlinkSync(base, join(base, 'link'));
  for (const env of [{}, { ARIADNE_HOST_ROOT: '' }, { ARIADNE_HOST_ROOT: join(base, 'a', '..', 'r') }, { ARIADNE_HOST_ROOT: join(base, 'link', 'r') }]) {
    assert.equal(ui.hostRoot(env), hostRoot(env), JSON.stringify(env));
  }
  for (const bad of ['relative', '/']) {
    assert.throws(() => ui.hostRoot({ ARIADNE_HOST_ROOT: bad }));
    assert.throws(() => hostRoot({ ARIADNE_HOST_ROOT: bad }));
  }
  assert.equal(ui.underHostRoot(join(HOST_ROOT, 'x'), HOST_ROOT), true);
  assert.equal(ui.underHostRoot(HOST_ROOT, HOST_ROOT), false);
});

test('env.sh exports the defaults under the root, creates them and keeps the caller HOME for reference', () => {
  const r = envSh(['env'], callerEnv());
  assert.equal(r.status, 0, r.stderr);
  const e = parseEnv(r.stdout);
  assert.deepEqual(
    Object.fromEntries([...HOST_VARS, 'HOME', 'ARIADNE_REAL_HOME', 'ARIADNE_HOST_ROOT'].map((k) => [k, e[k]])),
    {
      ...DEFAULTS,
      HOME: DEFAULTS.ARIADNE_SANDBOX_HOME,
      ARIADNE_REAL_HOME: `${OUTSIDE}/caller-home`,
      ARIADNE_HOST_ROOT: HOST_ROOT,
    },
  );
  for (const k of [...HOST_VARS, 'HOME'] as const) {
    assert.ok(underRoot(e[k]), `${k}=${e[k]}`);
    assert.ok(statSync(e[k]).isDirectory(), `${k} directory exists`);
  }
  assert.equal(mode(e.ARIADNE_HOME), 0o700);
  assert.equal(mode(e.HOME), 0o700);
});

test('env.sh honours overrides under the root and makes ARIADNE_HOME and the sandbox HOME 0700 under umask 022', () => {
  const base = tmp('envsh');
  const over = Object.fromEntries(HOST_VARS.map((k) => [k, join(base, 'new', k)]));
  mkdirSync(over.ARIADNE_HOME, { recursive: true });
  chmodSync(over.ARIADNE_HOME, 0o755); // a home from before this story
  const r = withUmask(0o022, () => envSh(['env'], callerEnv(over)));
  assert.equal(r.status, 0, r.stderr);
  const e = parseEnv(r.stdout);
  for (const k of HOST_VARS) {
    assert.equal(e[k], over[k]);
    assert.ok(statSync(over[k]).isDirectory(), `${k} was created`);
  }
  assert.equal(e.HOME, over.ARIADNE_SANDBOX_HOME);
  assert.equal(mode(over.ARIADNE_HOME), 0o700);
  assert.equal(mode(over.ARIADNE_SANDBOX_HOME), 0o700);
  assert.equal(mode(over.TMPDIR), 0o755, 'shared directories keep the mode the umask gives them');
});

test('env.sh works with macOS chmod, which treats -- after the mode as a path', () => {
  const bin = tmp('bsd-chmod');
  // Reproduce BSD argument handling on GNU hosts too.
  writeFileSync(join(bin, 'chmod'), `#!/bin/sh
if [ "$2" = "--" ]; then exit 1; fi
exec /bin/chmod "$@"
`, { mode: 0o755 });
  const r = envSh(['env'], callerEnv({ PATH: `${bin}:${process.env.PATH}` }));
  assert.equal(r.status, 0, r.stderr);
  const e = parseEnv(r.stdout);
  assert.equal(mode(e.ARIADNE_HOME), 0o700);
  assert.equal(mode(e.ARIADNE_SANDBOX_HOME), 0o700);
});

test('env.sh resolves a linked parent before creating directories with BSD realpath', () => {
  const base = tmp('bsd-realpath');
  const bin = join(base, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'realpath'), `#!/bin/sh
[ "$1" != "-m" ] || exit 1
PATH=/usr/bin:/bin exec realpath "$@"
`, { mode: 0o755 });
  symlinkSync(base, join(base, 'alias'));
  const r = envSh(['env'], callerEnv({
    PATH: `${bin}:${process.env.PATH}`,
    ARIADNE_HOME: join(base, 'alias', 'new folder', 'home'),
  }));
  assert.equal(r.status, 0, r.stderr);
  const home = parseEnv(r.stdout).ARIADNE_HOME;
  assert.equal(home, join(base, 'new folder', 'home'));
  assert.equal(mode(home), 0o700);
});

test('env.sh passes the exit code through and prints usage without a command', () => {
  assert.equal(envSh(['sh', '-c', 'exit 7'], callerEnv()).status, 7);
  assert.equal(envSh(['true'], callerEnv()).status, 0);
  const none = envSh([], callerEnv());
  assert.equal(none.status, 2);
  assert.match(none.stderr, /Usage/);
});

test('env.sh refuses a value outside the root, names the variable and runs nothing', () => {
  const base = tmp('refuse');
  const cases: [string, string][] = [
    ...HOST_VARS.map((k): [string, string] => [k, `${OUTSIDE}/${k}`]),
    ['TMPDIR', viaRoot(`${OUTSIDE.slice(1)}/tmp`)],
    ['TMPDIR', 'relative/tmp'],
    ['ARIADNE_HOME', HOST_ROOT],
    ['UV_CACHE_DIR', '/'],
    // No default, but refused all the same when set outside the root.
    ['ARIADNE_LOCK', `${OUTSIDE}/crawl.lock`],
    ['ARIADNE_LOCK', 'crawl.lock'],
    ['ARIADNE_RUNS', `${OUTSIDE}/runs`],
    ['ARIADNE_RUNS', viaRoot(`${OUTSIDE.slice(1)}/runs`)],
  ];
  // A symlink under the root that leads out of it is outside too.
  symlinkSync('/usr', join(base, 'out'));
  cases.push(['npm_config_cache', join(base, 'out', 'cache')]);
  for (const [k, v] of cases) {
    const marker = join(base, 'ran');
    const r = envSh(['sh', '-c', 'echo ran > "$0"', marker], callerEnv({ [k]: v }));
    assert.equal(r.status, 1, `${k}=${v} was accepted`);
    assert.match(r.stderr, new RegExp(`${k}=`), `stderr names ${k}: ${r.stderr}`);
    assert.match(r.stderr, NOT_UNDER);
    assert.ok(!existsSync(marker), `${k}=${v}: the command ran`);
    assert.equal(r.stdout, '');
  }
  assert.ok(!existsSync(OUTSIDE));
});

test('env.sh keeps ARIADNE_LOCK and ARIADNE_RUNS under the root, and leaves them unset when the caller did', () => {
  const show = ['sh', '-c', 'echo "lock=${ARIADNE_LOCK:-unset} runs=${ARIADNE_RUNS:-unset}"'];
  assert.equal(envSh(show, callerEnv()).stdout.trim(), 'lock=unset runs=unset');
  const base = tmp('lockruns');
  const r = envSh(show, callerEnv({ ARIADNE_LOCK: join(base, 'l', 'crawl.lock'), ARIADNE_RUNS: join(base, 'runs') }));
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), `lock=${join(base, 'l', 'crawl.lock')} runs=${join(base, 'runs')}`);
  assert.deepEqual(readdirSync(base), [], 'env.sh creates neither of them');
});

test('env.sh sourced exports only: the shell keeps running, and a refusal returns 1', () => {
  const script = '. scripts/env.sh; echo "rc=$? TMPDIR=$TMPDIR HOME=$HOME"';
  for (const [shell, flags] of [['bash', ['-c']], ['zsh', ['-fc']], ['sh', ['-c']]] as const) {
    const ok = spawnSync(shell, [...flags, script], { cwd: REPO, env: callerEnv(), encoding: 'utf8' });
    if ((ok.error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') continue; // shell not installed
    assert.equal(ok.stdout.trim(), `rc=0 TMPDIR=${DEFAULTS.TMPDIR} HOME=${DEFAULTS.ARIADNE_SANDBOX_HOME}`, shell);
    const bad = spawnSync(shell, [...flags, script], { cwd: REPO, env: callerEnv({ TMPDIR: `${OUTSIDE}/tmp` }), encoding: 'utf8' });
    assert.equal(bad.stdout.trim(), `rc=1 TMPDIR=${OUTSIDE}/tmp HOME=${OUTSIDE}/caller-home`, shell);
    assert.match(bad.stderr, /TMPDIR=/);
  }
});

test('env.sh derives every default from ARIADNE_HOST_ROOT, exports it, and measures the guard against it', () => {
  const root = join(tmp('envroot'), 'root');
  const r = envSh(['env'], callerEnv({ ARIADNE_HOST_ROOT: join(root, 'x', '..') }));
  assert.equal(r.status, 0, r.stderr);
  const e = parseEnv(r.stdout);
  const want = hostDefaults(root);
  for (const k of HOST_VARS) {
    assert.equal(e[k], want[k], k);
    assert.ok(statSync(e[k]).isDirectory(), `${k} directory exists`);
  }
  assert.equal(e.HOME, want.ARIADNE_SANDBOX_HOME);
  assert.equal(e.ARIADNE_HOST_ROOT, root, 'the canonical root is exported');
  // The run's own TMPDIR lies outside the new root: refused, with the new root named.
  const marker = join(root, 'ran');
  const bad = envSh(['sh', '-c', 'echo ran > "$0"', marker], callerEnv({ ARIADNE_HOST_ROOT: root, TMPDIR: DEFAULTS.TMPDIR }));
  assert.equal(bad.status, 1, bad.stdout);
  assert.match(bad.stderr, new RegExp(`TMPDIR=.* not under ${reEscape(root)}/`));
  assert.ok(!existsSync(marker));
});

test('env.sh refuses a relative ARIADNE_HOST_ROOT or /, and runs nothing', () => {
  const marker = join(tmp('badroot'), 'ran');
  for (const v of ['relative/root', '/', '/..']) {
    const r = envSh(['sh', '-c', 'echo ran > "$0"', marker], callerEnv({ ARIADNE_HOST_ROOT: v }));
    assert.equal(r.status, 1, `ARIADNE_HOST_ROOT=${v} was accepted`);
    assert.match(r.stderr, /ARIADNE_HOST_ROOT=.*absolute path other than \//);
    assert.ok(!existsSync(marker), `ARIADNE_HOST_ROOT=${v}: the command ran`);
  }
});

test('env.sh without ARIADNE_HOST_ROOT resolves the same root as src/host-root.mjs', (t) => {
  const fallback = hostRoot({});
  const base = tmp('noroot');
  if (!underRoot(base) || !resolve(base).startsWith(`${fallback}/`)) {
    t.skip(`this run's root ${HOST_ROOT} is not inside the default root ${fallback}`);
    return;
  }
  // Every value pre-set under this run's TMPDIR, so the check creates nothing anywhere else.
  const over = Object.fromEntries(HOST_VARS.map((k) => [k, join(base, k)]));
  for (const [shell, args] of [['bash', [ENV_SH, 'env']], ['sh', ['-c', '. ./scripts/env.sh && env']], ['zsh', ['-fc', '. ./scripts/env.sh && env']]] as const) {
    const r = spawnSync(shell, [...args], { cwd: REPO, env: callerEnv({ ...over, ARIADNE_HOST_ROOT: undefined }), encoding: 'utf8' });
    if ((r.error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') continue; // shell not installed
    assert.equal(r.status, 0, `${shell}: ${r.stderr}`);
    assert.equal(parseEnv(r.stdout).ARIADNE_HOST_ROOT, fallback, shell);
  }
});

test('the pretest check measures HOME and TMPDIR against ARIADNE_HOST_ROOT', () => {
  const other = join(tmp('otherroot'), 'root');
  const r = spawnSync(process.execPath, ['scripts/check-test-env.mjs'], {
    cwd: REPO, env: { ...process.env, ARIADNE_HOST_ROOT: other }, encoding: 'utf8',
  });
  assert.equal(r.status, 1);
  assert.match(r.stderr, new RegExp(`outside ${reEscape(other)}: HOME=`));
  const rel = spawnSync(process.execPath, ['scripts/check-test-env.mjs'], {
    cwd: REPO, env: { ...process.env, ARIADNE_HOST_ROOT: 'relative' }, encoding: 'utf8',
  });
  assert.equal(rel.status, 1);
  assert.match(rel.stderr, /not an absolute path/);
});

test('env.sh drops an XDG base directory that points outside the root; the cache one falls back to <root>/cache/xdg', () => {
  const r = envSh(
    ['sh', '-c', 'echo "cache=${XDG_CACHE_HOME:-unset} config=${XDG_CONFIG_HOME:-unset} data=${XDG_DATA_HOME:-unset}"'],
    callerEnv({ XDG_CACHE_HOME: `${OUTSIDE}/.cache`, XDG_CONFIG_HOME: `${DEFAULTS.TMPDIR}/xdg-config`, XDG_DATA_HOME: `${OUTSIDE}/.local/share` }),
  );
  assert.equal(r.stdout.trim(), `cache=${join(HOST_ROOT, 'cache', 'xdg')} config=${DEFAULTS.TMPDIR}/xdg-config data=unset`);
  // A cache folder under the root is kept as the caller set it.
  const kept = envSh(['sh', '-c', 'echo "cache=$XDG_CACHE_HOME"'], callerEnv({ XDG_CACHE_HOME: `${DEFAULTS.TMPDIR}/xdg-cache` }));
  assert.equal(kept.stdout.trim(), `cache=${DEFAULTS.TMPDIR}/xdg-cache`);
});

test('env.sh disables D-Bus session autolaunch unless the caller set one unix:path socket under the root', () => {
  const show = ['sh', '-c', 'echo "$DBUS_SESSION_BUS_ADDRESS"'];
  const cases: [string | undefined, string][] = [
    [undefined, 'disabled:'],
    ['unix:path=/run/user/1000/bus', 'disabled:'],
    ['autolaunch:', 'disabled:'],
    ['disabled:', 'disabled:'],
    [`unix:path=${viaRoot('run/user/1000/bus')}`, 'disabled:'],
    [`unix:path=${HOST_SCRATCH}/bus;unix:path=/run/user/1000/bus`, 'disabled:'],
    [`unix:path=${HOST_SCRATCH}/bus,guid=0`, 'disabled:'],
    [`unix:tmpdir=${HOST_SCRATCH}`, 'disabled:'],
    [`unix:path=${HOST_SCRATCH}/bus`, `unix:path=${HOST_SCRATCH}/bus`],
  ];
  for (const [given, want] of cases) {
    const r = envSh(show, callerEnv({ DBUS_SESSION_BUS_ADDRESS: given }));
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), want, `given ${given}`);
  }
});

// ---------- AC2: Playwright 1.64.1 API check (risk R24) ----------

test('playwright api: lossless WebP full-page screenshots and Request.isNavigationRequest() work', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  const server = createServer((req, res) => {
    if (req.url === '/pixel.png') {
      res.writeHead(200, { 'content-type': 'image/png' });
      res.end(png);
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<!doctype html><title>api</title><h1>api check</h1><img src="/pixel.png" alt=""><div style="height:2000px"></div>');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 800, height: 600 }, serviceWorkers: 'block' });
    const seen = new Map<string, boolean>();
    await context.route('**/*', (route) => {
      seen.set(route.request().url(), route.request().isNavigationRequest());
      return route.continue();
    });
    const page = await context.newPage();
    await page.goto(`${base}/`, { waitUntil: 'load' });
    assert.equal(seen.get(`${base}/`), true, 'page.goto is a navigation request');
    assert.equal(seen.get(`${base}/pixel.png`), false, 'an <img> sub-resource is not a navigation request');

    const shot = await page.screenshot({ type: 'webp', quality: 100, scale: 'css', animations: 'disabled', fullPage: true });
    assert.equal(shot.subarray(0, 4).toString('latin1'), 'RIFF');
    assert.equal(shot.subarray(8, 12).toString('latin1'), 'WEBP');
    assert.ok(shot.includes(Buffer.from('VP8L')), 'quality 100 is lossless (VP8L chunk)');
  } finally {
    await browser.close();
    await new Promise<void>((r) => server.close(() => r()));
  }
});

// ---------- AC5: roots and confinement ----------

test('ariadneHome, homePath and runsRoot follow ARIADNE_HOME and ARIADNE_RUNS first', () => {
  withEnv({ ARIADNE_HOME: `${HOST_SCRATCH}/h`, ARIADNE_RUNS: `${HOST_SCRATCH}/r` }, () => {
    assert.equal(ariadneHome(), `${HOST_SCRATCH}/h`);
    assert.equal(homePath('targets', 'flayr'), `${HOST_SCRATCH}/h/targets/flayr`);
    assert.equal(homePath(), `${HOST_SCRATCH}/h`);
    assert.equal(runsRoot('elsewhere'), `${HOST_SCRATCH}/r`);
    assert.equal(runsRoot(), `${HOST_SCRATCH}/r`);
    assert.throws(() => homePath('..', 'x'), PathEscapeError);
    assert.throws(() => homePath('targets', '../../x'), PathEscapeError);
  });
  withEnv({ ARIADNE_HOME: undefined, ARIADNE_RUNS: undefined }, () => {
    assert.equal(ariadneHome(), join(homedir(), '.ariadne'));
    assert.equal(runsRoot('out'), resolve('out'));
    assert.equal(runsRoot(`${HOST_SCRATCH}/abs`), `${HOST_SCRATCH}/abs`);
    assert.equal(runsRoot(), resolve('runs'));
  });
  // An empty value is the same as unset.
  withEnv({ ARIADNE_HOME: '', ARIADNE_RUNS: '' }, () => {
    assert.equal(ariadneHome(), join(homedir(), '.ariadne'));
    assert.equal(runsRoot('out'), resolve('out'));
  });
});

test('confine() throws for anything that resolves outside the root, including .. and symlinks', () => {
  const base = tmp('confine');
  const root = join(base, 'root');
  const outside = join(base, 'outside');
  mkdirSync(join(root, 'a'), { recursive: true });
  mkdirSync(join(base, 'root-evil'));
  mkdirSync(outside);
  writeFileSync(join(outside, 'secret.txt'), 's');
  symlinkSync(outside, join(root, 'link'));
  symlinkSync(join(outside, 'secret.txt'), join(root, 'file-link'));
  symlinkSync(join(base, 'gone', 'nowhere'), join(root, 'dangling'));
  for (const p of [
    '../outside', 'a/../../outside', '..', outside, join(base, 'root-evil', 'x'), '/etc/passwd',
    'link', 'link/secret.txt', 'link/new/deep.json', 'file-link', 'dangling', 'dangling/x', 'a/\0b',
  ]) {
    assert.throws(() => confine(root, p), PathEscapeError, `confine accepted ${JSON.stringify(p)}`);
  }
});

test('confine() returns the absolute path for anything inside the root', () => {
  const base = tmp('confine');
  const root = join(base, 'root');
  mkdirSync(join(root, 'a'), { recursive: true });
  writeFileSync(join(root, 'a', 'f.json'), '{}');
  symlinkSync(join(root, 'a'), join(root, 'inner'));
  symlinkSync(root, join(base, 'root-alias'));
  assert.equal(confine(root, 'a/f.json'), join(root, 'a', 'f.json'));
  assert.equal(confine(root, 'a/new/deep.json'), join(root, 'a', 'new', 'deep.json'));
  assert.equal(confine(root, join(root, 'a', '..', 'b')), join(root, 'b'));
  assert.equal(confine(root, root), root);
  assert.equal(confine(root, '.'), root);
  assert.equal(confine(root, 'inner/f.json'), join(root, 'inner', 'f.json'));
  assert.equal(confine(root, 'a/f.json/x'), join(root, 'a', 'f.json', 'x'));
  // A root reached through a symlink accepts its own children, and a root that does not exist yet works.
  assert.equal(confine(join(base, 'root-alias'), 'a/f.json'), join(base, 'root-alias', 'a', 'f.json'));
  assert.equal(confine(join(base, 'later'), 'x'), join(base, 'later', 'x'));
  assert.throws(() => confine(join(base, 'later'), '../root/a'), PathEscapeError);
  // Relative roots resolve against the working directory.
  assert.equal(confine('runs', 'snap'), resolve('runs', 'snap'));
});

// ---------- AC9 / AC10: slugs and private modes ----------

test('SLUG_RE is the one slug rule', () => {
  assert.equal(SLUG_RE.source, '^[a-z0-9][a-z0-9-]{0,63}$');
  for (const ok of ['flayr', 'signed-out', 'desktop', '0', 'a'.repeat(64), '1440x900']) assert.ok(isSlug(ok), ok);
  for (const bad of ['', '../x', 'a/b', 'My App', '--json', '-a', 'a_b', 'a.b', 'A', 'a'.repeat(65), 'a\n', 'é', null, undefined, 7, {}]) {
    assert.ok(!isSlug(bad), JSON.stringify(bad));
  }
});

test('ensurePrivateDir creates 0700 and writePrivateAtomic creates 0600, regardless of umask', () => {
  for (const mask of [0o022, 0o000, 0o077]) {
    withUmask(mask, () => {
      const base = tmp('modes');
      const leaf = join(base, 'a', 'b', 'c');
      assert.equal(ensurePrivateDir(leaf), leaf);
      for (const d of [join(base, 'a'), join(base, 'a', 'b'), leaf]) assert.equal(mode(d), 0o700, `${d} under umask ${mask.toString(8)}`);
      assert.equal(ensurePrivateDir(leaf), leaf, 'idempotent');

      // A directory from before this story (0755) is tightened.
      const old = join(base, 'old');
      mkdirSync(old);
      chmodSync(old, 0o755);
      ensurePrivateDir(old);
      assert.equal(mode(old), 0o700);

      const f = join(base, 'd', 'e', 'f.json');
      writePrivateAtomic(f, '{"a":1}');
      assert.equal(readFileSync(f, 'utf8'), '{"a":1}');
      assert.equal(mode(f), 0o600, `file under umask ${mask.toString(8)}`);
      assert.equal(mode(join(base, 'd')), 0o700);
      assert.equal(mode(join(base, 'd', 'e')), 0o700);
      writePrivateAtomic(f, new Uint8Array([1, 2, 3]));
      assert.deepEqual([...readFileSync(f)], [1, 2, 3]);
      assert.deepEqual(readdirSync(join(base, 'd', 'e')), ['f.json'], 'no temp file is left');

      // A world-readable file is replaced by a private one; a shared parent keeps its mode.
      const shared = join(base, 'shared');
      mkdirSync(shared);
      chmodSync(shared, 0o755);
      writeFileSync(join(shared, 'g.json'), 'old');
      chmodSync(join(shared, 'g.json'), 0o644);
      writePrivateAtomic(join(shared, 'g.json'), 'new');
      assert.equal(readFileSync(join(shared, 'g.json'), 'utf8'), 'new');
      assert.equal(mode(join(shared, 'g.json')), 0o600);
      assert.equal(mode(shared), 0o755);
    });
  }
});

test('writePrivateAtomic sets 0600 explicitly, even when the umask would take owner bits away', () => {
  const base = tmp('modes');
  withUmask(0o277, () => writePrivateAtomic(join(base, 'f.json'), 'x'));
  assert.equal(mode(join(base, 'f.json')), 0o600);
  assert.equal(readFileSync(join(base, 'f.json'), 'utf8'), 'x');
});

test('the secrets directory is 0700 from its first use', () => {
  const home = join(tmp('secrets'), 'home');
  withUmask(0o022, () => withEnv({ ARIADNE_HOME: home }, () => {
    assert.equal(secretsDir(), join(home, 'secrets'));
    assert.equal(mode(join(home, 'secrets')), 0o700);
    assert.equal(mode(home), 0o700);
    writePrivateAtomic(join(secretsDir(), 'state.json'), '{}');
    assert.equal(mode(join(home, 'secrets', 'state.json')), 0o600);
  }));
});

// ---------- AC6, AC9, AC10: the CLI itself ----------

interface CliResult { code: number | null; pid: number | undefined; out: string; lockSeen: { pid: number; mode: number } | null }

/** Runs `node --import tsx src/cli.ts crawl` under umask 022, watching for the lock file while it runs. */
async function runCli(args: string[], env: NodeJS.ProcessEnv, lockPath: string): Promise<CliResult> {
  const child = withUmask(0o022, () => spawn(process.execPath, ['--import', 'tsx', 'src/cli.ts', ...args], { cwd: REPO, env }));
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  let lockSeen: CliResult['lockSeen'] = null;
  const poll = setInterval(() => {
    if (lockSeen) return;
    try {
      const holder = JSON.parse(readFileSync(lockPath, 'utf8')) as { pid: number };
      lockSeen = { pid: holder.pid, mode: mode(lockPath) };
    } catch {
      /* not there yet, or half-written */
    }
  }, 20);
  const code = await new Promise<number | null>((r) => child.on('close', r));
  clearInterval(poll);
  return { code, pid: child.pid, out, lockSeen: lockSeen as CliResult['lockSeen'] };
}

function crawlEnv(home: string, ariadneHomeDir: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, ARIADNE_HOME: ariadneHomeDir };
  for (const k of ['ARIADNE_LOCK', 'ARIADNE_RUNS', 'NODE_TEST_CONTEXT', 'XDG_CACHE_HOME', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_STATE_HOME']) delete env[k];
  return env;
}

test('a CLI crawl leaves HOME empty, locks under ARIADNE_HOME, writes only private files and presses nothing risky', async () => {
  const fx = await startFixture();
  try {
    const base = tmp('cli');
    const home = join(base, 'home');
    const aHome = join(base, 'ariadne', 'home'); // does not exist: the crawl creates it
    const out = join(base, 'runs');
    mkdirSync(home);
    mkdirSync(out);
    chmodSync(out, 0o755); // a runs root from before this story
    const cfg = join(base, 'fixture.json');
    writeFileSync(cfg, JSON.stringify({
      target: 'fixture', startUrl: fx.url, outDir: out,
      budget: { maxStates: 30, maxDepth: 1, timeLimitSec: 240, perRouteCap: 6, maxActionsPerState: 40, maxSelectOptions: 2 },
      politeness: { actionDelayMs: 250, settleTimeoutMs: 1500, navigationTimeoutMs: 10000, maxLoadAvg: 0, loadWaitSec: 1 },
    }));
    const lock = join(aHome, 'crawl.lock');
    const r = await runCli(['crawl', '--config', cfg, '--viewport', 'desktop'], crawlEnv(home, aHome), lock);
    assert.equal(r.code, 0, r.out);

    // Host rule: nothing was written to HOME. The allow-list is empty.
    assert.deepEqual(readdirSync(home), [], 'HOME is still empty');

    // The lock was created under ARIADNE_HOME (0600, by a live crawl) and removed.
    assert.ok(r.lockSeen, 'ARIADNE_HOME/crawl.lock existed during the crawl');
    assert.ok(r.pid, 'the crawl process started');
    assert.equal(r.lockSeen.pid, r.pid, 'the lock names the crawl process');
    assert.equal(r.lockSeen.mode, 0o600);
    assert.ok(!existsSync(lock), 'the lock was released');
    assert.deepEqual(readdirSync(aHome), [], 'ARIADNE_HOME holds nothing else');

    // Crawl safety (D3/D4): risky controls were never pressed, and only GET reached the server.
    const paths = fx.hits.map((h) => h.path);
    assert.ok(paths.includes('/pricing'), 'the crawl did visit pages');
    for (const p of ['/deleted', '/signup-done', '/checkout']) assert.ok(!paths.includes(p), `${p} was requested`);
    assert.ok(fx.hits.every((h) => h.method === 'GET'), 'only GET requests reached the server');

    // SEC MOD-4: one run directory, directly under the runs root, named by the snapshot id, and the
    // crawl set it belongs to under sets/ (every crawl is a crawl set, D9).
    const runs = readdirSync(out).filter((f) => f !== 'sets');
    assert.equal(runs.length, 1);
    const sets = readdirSync(join(out, 'sets'));
    assert.equal(sets.length, 1);
    assert.match(sets[0], /^fixture-signed-out-set-\d{8}T\d{6}Z$/);
    assert.deepEqual(readdirSync(join(out, 'sets', sets[0])), ['set.json']);
    assert.match(runs[0], /^fixture-signed-out-desktop-\d{8}T\d{6}Z$/);
    const runDir = join(out, runs[0]);
    assert.match(r.out, new RegExp(`graph: ${runDir}/graph\\.json`));
    // features.json: written at every finish (crawl-mode-flows); suggestions.json too (flow-suggester).
    assert.deepEqual(readdirSync(runDir).sort(), ['checkpoint.json', 'features.json', 'graph.json', 'graph.sqlite', 'quality-facts.json', 'robots.json', 'screens', 'suggestions.json']);
    const graph = readGraphJson(join(runDir, 'graph.json'));
    assert.equal(graph.snapshot.id, runs[0]);
    assert.ok(graph.edges.some((e) => !e.activated && e.risk && /Delete everything/.test(e.label)));

    // SEC MOD-5: under umask 022, nothing Ariadne created is readable by group or others.
    assert.equal(graph.snapshot.crawlSet, sets[0]);
    for (const p of [join(base, 'ariadne'), ...walk(aHome), ...walk(runDir), ...walk(join(out, 'sets'))]) {
      assert.equal(mode(p) & 0o077, 0, `${p} has mode ${mode(p).toString(8)}`);
    }
    assert.equal(mode(runDir), 0o700);
    assert.equal(mode(join(runDir, 'graph.sqlite')), 0o600);

    // The store writers are private on their own too.
    const again = join(base, 'rewrite', 'deep');
    withUmask(0o022, () => {
      writeGraphJson(graph, join(again, 'graph.json'));
      writeGraphSqlite(graph, join(again, 'graph.sqlite'));
    });
    assert.deepEqual(readdirSync(again).sort(), ['graph.json', 'graph.sqlite']);
    for (const p of walk(join(base, 'rewrite'))) assert.equal(mode(p) & 0o077, 0, `${p} has mode ${mode(p).toString(8)}`);
  } finally {
    await fx.close();
  }
});

test('a config name that is not a slug stops the CLI before any directory, lock or request', async () => {
  const fx = await startFixture();
  try {
    for (const bad of [{ target: '../x' }, { target: 'fixture', role: { name: 'a/b' } }, { target: 'fixture', viewports: { desktop: { name: '--json', width: 800, height: 600 } } }]) {
      const base = tmp('cli-bad');
      const home = join(base, 'home');
      const aHome = join(base, 'ariadne-home');
      const out = join(base, 'runs');
      mkdirSync(home);
      const cfg = join(base, 'bad.json');
      writeFileSync(cfg, JSON.stringify({ startUrl: fx.url, outDir: out, ...bad }));
      fx.hits.length = 0;
      const r = await runCli(['crawl', '--config', cfg, '--viewport', 'desktop'], crawlEnv(home, aHome), join(aHome, 'crawl.lock'));
      assert.equal(r.code, 1, r.out);
      assert.match(r.out, /Invalid config/);
      assert.match(r.out, /(target|role\.name|viewports\.desktop\.name) must match/);
      assert.equal(r.lockSeen, null, 'no lock was taken');
      assert.deepEqual(readdirSync(base).sort(), ['bad.json', 'home'], 'nothing was created');
      assert.deepEqual(readdirSync(home), []);
      assert.equal(fx.hits.length, 0, 'no browser reached the app');
    }
  } finally {
    await fx.close();
  }
});

test('--resume is confined to the runs root: outside it the CLI fails before the lock or any request', async () => {
  const fx = await startFixture();
  try {
    const base = tmp('cli-resume');
    const home = join(base, 'home');
    const aHome = join(base, 'ariadne-home');
    const out = join(base, 'runs');
    const elsewhere = join(base, 'elsewhere', 'fixture-signed-out-desktop-20261120T000000Z');
    mkdirSync(home);
    mkdirSync(out);
    mkdirSync(elsewhere, { recursive: true });
    writeFileSync(join(elsewhere, 'checkpoint.json'), '{}');
    symlinkSync(elsewhere, join(out, 'link'));
    const cfg = join(base, 'fixture.json');
    writeFileSync(cfg, JSON.stringify({ target: 'fixture', startUrl: fx.url, outDir: out }));
    const before = walk(base).sort();

    for (const dir of [elsewhere, join(out, '..', 'elsewhere', 'fixture-signed-out-desktop-20261120T000000Z'), join(out, 'link'), '/etc']) {
      fx.hits.length = 0;
      const r = await runCli(['crawl', '--config', cfg, '--viewport', 'desktop', '--resume', dir], crawlEnv(home, aHome), join(aHome, 'crawl.lock'));
      assert.equal(r.code, 1, `${dir}: ${r.out}`);
      assert.match(r.out, /resolves outside/);
      assert.equal(r.lockSeen, null, 'no lock was taken');
      assert.ok(!existsSync(aHome), 'ARIADNE_HOME was not created');
      assert.equal(fx.hits.length, 0, 'no request reached the app');
    }
    assert.deepEqual(walk(base).sort(), before, 'nothing was created or removed');

    // The library entry point refuses it too, before a browser starts.
    const savedRuns = process.env.ARIADNE_RUNS;
    delete process.env.ARIADNE_RUNS;
    try {
      const config = buildConfig({ target: 'fixture', startUrl: fx.url, outDir: out });
      await assert.rejects(crawl({ config, viewport: 'desktop', resumeDir: elsewhere, log: () => {} }), PathEscapeError);
      assert.equal(fx.hits.length, 0);
      // Inside the runs root the directory is accepted (relative paths resolve against the working directory).
      assert.equal(resumeDirFor(config, join(out, 'snap')), join(out, 'snap'));
      assert.equal(resumeDirFor({ outDir: 'runs' }, 'runs/snap'), resolve('runs', 'snap'));
      assert.throws(() => resumeDirFor({ outDir: 'runs' }, 'elsewhere/snap'), PathEscapeError);
      // ARIADNE_RUNS is the runs root when set, whatever the config says.
      process.env.ARIADNE_RUNS = join(base, 'elsewhere');
      assert.equal(resumeDirFor(config, elsewhere), elsewhere);
      assert.throws(() => resumeDirFor(config, join(out, 'snap')), PathEscapeError);
    } finally {
      if (savedRuns === undefined) delete process.env.ARIADNE_RUNS;
      else process.env.ARIADNE_RUNS = savedRuns;
    }
  } finally {
    await fx.close();
  }
});
