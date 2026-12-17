// Build folders keyed by commit (story sandbox-build-by-sha, contract C6 build_sha and build_dir):
// scripts/ui-sandbox.sh `build` and `start --build`. Specs: .pHive/epics/ui-quality-passes/specs/sandbox-build-by-sha.feature.
// "ACn" below is the n-th acceptance criterion of the story. test/ui-sandbox.test.ts (story
// sandbox-start-fail-closed) is not edited; this file carries its own small helpers.
//
// Everything lives in one folder under $TMPDIR (scripts/env.sh puts it under the host root, /pantheon on dragon), removed in
// after(). No Next build runs here:
//  - `build` runs in a scratch git repository holding a copy of the script, both stubs and a tiny npm
//    project (no dependencies) whose `npm run build` writes a stand-in standalone server; so the real
//    code path (dirty check, git archive, npm ci at the root and in ui/, npm run build, assembly, rename)
//    runs in about a second, and the scratch commit's build-plan.json makes it slow or fail.
//  - `start --build` with the repository's own script serves stand-in build folders planted under the
//    test's sandbox root: standalone/ui/server.js answering 200, plus copies of both stubs in bin/.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess, type SpawnSyncReturns } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync,
  statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { underRoot } from './helpers/host-root.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = join(REPO, 'scripts', 'ui-sandbox.sh');
const DENY = join(REPO, 'ui', 'e2e', 'fixtures', 'bin', 'ariadne-deny-all');
const E2E = join(REPO, 'ui', 'e2e', 'fixtures', 'bin', 'ariadne');
const REAL_CLI = join(REPO, 'bin', 'ariadne.js'); // never run
const KEYS = ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GOOGLE_GENERATIVE_AI_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY'];
const SHA_RE = /^[0-9a-f]{40}$/;

assert.ok(underRoot(resolve(tmpdir())), 'host rule: run tests via scripts/env.sh');
const BASE = mkdtempSync(join(tmpdir(), 'ariadne-ui-sandbox-build-'));
const ROOT = join(BASE, 'root'); // start --build tests (the repository's script, planted builds)
const BROOT = join(BASE, 'build-root'); // build tests (the scratch repository's script)
const SCRATCH = join(BASE, 'scratch-repo');
const SCRATCH_SCRIPT = join(SCRATCH, 'scripts', 'ui-sandbox.sh');
const SOURCE = join(BASE, 'source');

// ---------------------------------------------------------------------------------- helpers

interface Run { status: number | null; stdout: string; stderr: string }
interface State {
  schema: number; instance: string; base_url: string; port: number; pid: number; pgid: number; mode: string; stub: string;
  data: string; build_sha: string | null; build_dir: string | null; home: string; runs: string; [k: string]: unknown;
}

function scriptEnv(over: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, UIQ_SANDBOX_ROOT: ROOT };
  for (const k of ['ARIADNE_BIN', 'UIQ_SANDBOX_BUILD', 'UIQ_SANDBOX_INSTANCE', 'NODE_TEST_CONTEXT', 'NODE_OPTIONS', ...KEYS]) delete env[k];
  for (const k of Object.keys(env)) if (k.startsWith('GIT_')) delete env[k];
  for (const [k, v] of Object.entries(over)) {
    if (v === undefined) delete env[k];
    else env[k] = v;
  }
  return env;
}
const buildEnv = (over: Record<string, string | undefined> = {}) => scriptEnv({ UIQ_SANDBOX_ROOT: BROOT, ...over });
function run(args: string[], env: NodeJS.ProcessEnv = scriptEnv(), script = SCRIPT): SpawnSyncReturns<string> {
  return spawnSync(script, args, { cwd: dirname(dirname(script)), env, encoding: 'utf8', timeout: 600_000 });
}
function runAsync(script: string, args: string[], env: NodeJS.ProcessEnv): Promise<Run> {
  return new Promise((res) => {
    const c = spawn(script, args, { cwd: dirname(dirname(script)), env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    c.stdout.on('data', (d: Buffer) => (stdout += d.toString()));
    c.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
    c.on('close', (status) => res({ status, stdout, stderr }));
  });
}
const lastLine = (s: string): string => s.trim().split('\n').pop() ?? '';
const readState = (file: string): State => JSON.parse(readFileSync(file, 'utf8')) as State;
const mode = (p: string): number => statSync(p).mode & 0o777;
const sha256 = (p: string): string => createHash('sha256').update(readFileSync(p)).digest('hex');
const fakeSha = (): string => randomBytes(20).toString('hex');

/** Started instances: state file and the script (and root) that started it, for after(). */
const started = new Map<string, { script: string; env: NodeJS.ProcessEnv }>();
function startOk(r: Run | SpawnSyncReturns<string>, script = SCRIPT, env = scriptEnv()): State {
  assert.equal(r.status, 0, `start failed:\n${r.stderr}`);
  const file = lastLine(r.stdout);
  started.set(file, { script, env });
  return readState(file);
}
function stopOk(s: State): void {
  const who = started.get(join(s.instance, 'state.json'));
  assert.ok(who);
  assert.equal(run(['stop', s.instance], who.env, who.script).status, 0);
  started.delete(join(s.instance, 'state.json'));
}

// ---------- /proc ----------

interface Listener { port: number }
function listeners(): Listener[] {
  const out: Listener[] = [];
  for (const family of ['tcp', 'tcp6']) {
    for (const line of readFileSync(`/proc/net/${family}`, 'utf8').split('\n').slice(1)) {
      const f = line.trim().split(/\s+/);
      if (f.length < 10 || f[3] !== '0A') continue;
      out.push({ port: parseInt(f[1].split(':')[1], 16) });
    }
  }
  return out;
}
const instancePorts = (): Set<number> => new Set(listeners().map((l) => l.port).filter((p) => p >= 3310 && p <= 3399));
function environ(pid: number): string[] {
  try {
    return readFileSync(`/proc/${pid}/environ`).toString('latin1').split('\0').filter(Boolean);
  } catch {
    return [];
  }
}
const envValue = (env: string[], name: string): string | undefined => env.find((e) => e.startsWith(`${name}=`))?.slice(name.length + 1);
const pidsAll = (): number[] => readdirSync('/proc').filter((n) => /^\d+$/.test(n)).map(Number);

/** A refusal: non-zero, the rule named, no state.json under `root`, no new listener in 3310-3399. */
function assertRefused(r: SpawnSyncReturns<string>, rule: string, before: Set<number>, root = ROOT): void {
  assert.notEqual(r.status, 0, `expected a refusal [${rule}]:\n${r.stdout}${r.stderr}`);
  assert.ok(r.stderr.includes(`refused [${rule}]`), `expected rule ${rule}, got:\n${r.stderr}`);
  if (existsSync(root)) {
    for (const e of readdirSync(root)) {
      const f = join(root, e, 'state.json');
      assert.ok(!existsSync(f) || started.has(f), `${e} has a state.json`);
    }
  }
  for (const p of instancePorts()) assert.ok(before.has(p), `port ${p} gained a listener`);
}

// ---------- files ----------

/** Every entry under `root`: relative path, type, size, mtime, mode, and the SHA-256 of a file's bytes. */
function fingerprint(root: string): string[] {
  const out: string[] = [];
  const walk = (rel: string) => {
    for (const name of readdirSync(join(root, rel)).sort()) {
      const r = rel ? `${rel}/${name}` : name;
      const p = join(root, r);
      const st = lstatSync(p);
      const kind = st.isSymbolicLink() ? `link ${readlinkSync(p)}` : st.isDirectory() ? 'dir' : `file ${sha256(p)}`;
      out.push(`${r} ${kind} ${st.size} ${st.mtimeMs} ${st.mode & 0o7777}`);
      if (st.isDirectory()) walk(r);
    }
  };
  walk('');
  return out;
}

// ---------- the stand-in server ----------

// As in test/ui-sandbox.test.ts: binds HOSTNAME, answers 200 on / (naming the folder it runs from, so two
// builds answer differently), and on a guarded POST spawns ARIADNE_BIN with its whole environment.
const STAND_IN = `"use strict";
const http = require("node:http");
const { spawn } = require("node:child_process");
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
http.createServer((req, res) => {
  const host = req.headers.host || "";
  if (!LOOPBACK.has(host.replace(/:\\d+$/, ""))) { res.writeHead(403); res.end(); return; }
  if (req.method === "GET" && req.url === "/") { res.writeHead(200); res.end("stand-in " + __dirname); return; }
  if (req.method !== "POST" || req.url !== "/api/run") { res.writeHead(404); res.end(); return; }
  if (req.headers.origin !== "http://" + host || !(req.headers["content-type"] || "").startsWith("application/json")) {
    res.writeHead(403); res.end(); return;
  }
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const { argv } = JSON.parse(body);
    const child = spawn(process.env.ARIADNE_BIN, argv, { shell: false, env: { ...process.env, ARIADNE_CALLER: "ui" }, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (c) => (out += c));
    child.stderr.on("data", () => {});
    child.on("error", () => { res.writeHead(500); res.end(); });
    child.on("close", (code) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ code, out })); });
  });
}).listen(Number(process.env.PORT), process.env.HOSTNAME || "0.0.0.0");
`;

// agent: false: a fresh connection each time (a kept-alive socket to a stopped instance's port would be
// reused for the next instance on that port).
function get(url: string): Promise<{ status: number; body: string }> {
  return new Promise((res, rej) => {
    request(url, { agent: false }, (r) => {
      let b = '';
      r.on('data', (d: Buffer) => (b += d.toString()));
      r.on('end', () => res({ status: r.statusCode ?? 0, body: b }));
    }).on('error', rej).end();
  });
}
function guardedPost(s: State, argv: string[]): Promise<{ status: number; body: { code: number; out: string } }> {
  const host = `127.0.0.1:${s.port}`;
  return new Promise((res, rej) => {
    const req = request(`${s.base_url}/api/run`, {
      method: 'POST',
      agent: false,
      headers: { Host: host, Origin: `http://${host}`, 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin' },
    }, (r) => {
      let b = '';
      r.on('data', (d: Buffer) => (b += d.toString()));
      r.on('end', () => res({ status: r.statusCode ?? 0, body: JSON.parse(b) as { code: number; out: string } }));
    });
    req.on('error', rej);
    req.end(JSON.stringify({ argv }));
  });
}

/** The repository's HEAD: start checks a build's stubs against the blobs of the commit it is named by. */
const REPO_HEAD = spawnSync('git', ['-C', REPO, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
assert.match(REPO_HEAD, SHA_RE);
const blob = (sha: string, name: string): Buffer =>
  spawnSync('git', ['-C', REPO, 'show', `${sha}:ui/e2e/fixtures/bin/${name}`], { encoding: 'buffer', maxBuffer: 1 << 24 }).stdout;

/** A private sandbox root of its own under BASE. */
function freshRoot(name: string): string {
  const root = join(BASE, name);
  mkdirSync(root, { mode: 0o700 });
  chmodSync(root, 0o700);
  return root;
}

/**
 * A stand-in build folder <root>/builds/<sha> (default: the repository's HEAD), laid out as `build` lays
 * one out, with the stubs of that commit (git show) and a build.json naming it.
 */
function plantBuild(root: string, sha = REPO_HEAD): string {
  const dir = join(root, 'builds', sha);
  mkdirSync(join(root, 'builds'), { recursive: true, mode: 0o700 });
  mkdirSync(join(dir, 'standalone', 'ui', '.next', 'static'), { recursive: true, mode: 0o700 });
  mkdirSync(join(dir, 'bin'), { mode: 0o700 });
  writeFileSync(join(dir, 'standalone', 'ui', 'server.js'), STAND_IN);
  writeFileSync(join(dir, 'standalone', 'ui', 'package.json'), '{"type":"commonjs"}\n');
  for (const name of ['ariadne', 'ariadne-deny-all']) {
    writeFileSync(join(dir, 'bin', name), blob(sha, name), { mode: 0o700 });
  }
  writeFileSync(join(dir, 'build.json'), JSON.stringify({ schema: 1, build_sha: sha }));
  return dir;
}

// ---------- the scratch repository ----------

function git(...a: string[]): SpawnSyncReturns<string> {
  const r = spawnSync('git', ['-C', SCRATCH, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { env: buildEnv(), encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${a.join(' ')}: ${r.stderr}`);
  return r;
}
const headSha = (): string => git('rev-parse', 'HEAD').stdout.trim();
function commitAll(msg: string): string {
  git('add', '-A');
  git('commit', '-q', '-m', msg);
  return headSha();
}
function setPlan(plan: { fail?: boolean; slowMs?: number; tag: string }): void {
  writeFileSync(join(SCRATCH, 'ui', 'build-plan.json'), `${JSON.stringify(plan)}\n`);
}
const npmProject = (name: string, scripts: Record<string, string> = {}) => ({
  pkg: `${JSON.stringify({ name, version: '1.0.0', private: true, scripts })}\n`,
  lock: `${JSON.stringify({ name, version: '1.0.0', lockfileVersion: 3, requires: true, packages: { '': { name, version: '1.0.0' } } })}\n`,
});
// `npm run build` of the scratch ui/: writes the standalone server the way next build does, then
// (postbuild) copies .next/static beside it, as ui/scripts/copy-standalone-assets.mjs does.
const FAKE_BUILD = `"use strict";
const fs = require("node:fs");
const plan = JSON.parse(fs.readFileSync("build-plan.json", "utf8"));
fs.mkdirSync(".next/standalone/ui", { recursive: true });
fs.mkdirSync(".next/static/chunks", { recursive: true });
fs.writeFileSync(".next/static/chunks/app.js", "// " + plan.tag + "\\n");
fs.writeFileSync(".next/standalone/ui/package.json", '{"type":"commonjs"}\\n');
fs.writeFileSync(".next/standalone/ui/server.js", fs.readFileSync("stand-in.cjs", "utf8"));
if (plan.slowMs) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, plan.slowMs);
if (plan.fail) { console.error("fake build: failing part-way, after server.js"); process.exit(1); }
`;
const FAKE_POSTBUILD = `"use strict";
require("node:fs").cpSync(".next/static", ".next/standalone/ui/.next/static", { recursive: true });
`;

function makeScratchRepo(): void {
  mkdirSync(join(SCRATCH, 'scripts'), { recursive: true });
  mkdirSync(join(SCRATCH, 'ui', 'e2e', 'fixtures', 'bin'), { recursive: true });
  copyFileSync(SCRIPT, SCRATCH_SCRIPT);
  chmodSync(SCRATCH_SCRIPT, 0o700);
  copyFileSync(E2E, join(SCRATCH, 'ui', 'e2e', 'fixtures', 'bin', 'ariadne'));
  copyFileSync(DENY, join(SCRATCH, 'ui', 'e2e', 'fixtures', 'bin', 'ariadne-deny-all'));
  for (const n of ['ariadne', 'ariadne-deny-all']) chmodSync(join(SCRATCH, 'ui', 'e2e', 'fixtures', 'bin', n), 0o700);
  const root = npmProject('scratch-root');
  writeFileSync(join(SCRATCH, 'package.json'), root.pkg);
  writeFileSync(join(SCRATCH, 'package-lock.json'), root.lock);
  const ui = npmProject('scratch-ui', { build: 'node fake-build.cjs', postbuild: 'node fake-postbuild.cjs' });
  writeFileSync(join(SCRATCH, 'ui', 'package.json'), ui.pkg);
  writeFileSync(join(SCRATCH, 'ui', 'package-lock.json'), ui.lock);
  writeFileSync(join(SCRATCH, 'ui', 'fake-build.cjs'), FAKE_BUILD);
  writeFileSync(join(SCRATCH, 'ui', 'fake-postbuild.cjs'), FAKE_POSTBUILD);
  writeFileSync(join(SCRATCH, 'ui', 'stand-in.cjs'), STAND_IN);
  setPlan({ tag: 'A' });
  git('init', '-q');
  commitAll('A');
}

const workspaces = (root: string): string[] => (existsSync(join(root, 'builds')) ? readdirSync(join(root, 'builds')).filter((e) => e.startsWith('.tmp-')) : []);

before(() => {
  mkdirSync(ROOT, { mode: 0o700 });
  chmodSync(ROOT, 0o700);
  mkdirSync(BROOT, { mode: 0o700 });
  chmodSync(BROOT, 0o700);
  mkdirSync(join(SOURCE, 'snap-1'), { recursive: true });
  writeFileSync(join(SOURCE, 'snap-1', 'graph.json'), '{"local":"real"}\n');
  makeScratchRepo();
});

after(() => {
  for (const [file, who] of started) run(['stop', dirname(file)], who.env, who.script);
  for (const p of pidsAll()) {
    const home = envValue(environ(p), 'ARIADNE_HOME');
    if (home?.startsWith(`${BASE}/`)) {
      try {
        process.kill(p, 'SIGKILL');
      } catch {
        // gone
      }
    }
  }
  rmSync(BASE, { recursive: true, force: true });
});

// ================================================================ build (scratch repository)

describe('ui-sandbox build: one immutable folder per commit', () => {
  let shaA = '';
  let dirA = '';
  let fpA: string[] = [];
  let stateA: State;

  test('AC1: build refuses a modified, a staged and an untracked file, and creates no folder', () => {
    const root = join(BASE, 'dirty-root');
    const env = buildEnv({ UIQ_SANDBOX_ROOT: root });
    const file = join(SCRATCH, 'ui', 'build-plan.json');
    const orig = readFileSync(file, 'utf8');
    const cases: Array<[string, () => void, () => void]> = [
      ['modified', () => writeFileSync(file, `${orig} `), () => writeFileSync(file, orig)],
      ['staged', () => { writeFileSync(file, `${orig} `); git('add', file); }, () => { git('reset', '-q', file); writeFileSync(file, orig); }],
      ['untracked', () => writeFileSync(join(SCRATCH, 'new-file.txt'), 'x\n'), () => rmSync(join(SCRATCH, 'new-file.txt'))],
    ];
    for (const [what, dirty, clean] of cases) {
      dirty();
      try {
        const r = run(['build'], env, SCRATCH_SCRIPT);
        assert.notEqual(r.status, 0, what);
        assert.ok(r.stderr.includes('refused [dirty-tree]'), `${what}: ${r.stderr}`);
        assert.ok(!existsSync(root), `${what}: a refused build created ${root}`);
      } finally {
        clean();
      }
    }
    assert.equal(git('status', '--porcelain').stdout, '');
    assert.equal(run(['build', 'x'], env, SCRATCH_SCRIPT).status, 2);
  });

  test('AC1, AC3, AC8: a clean tree builds into builds/<full SHA>, with the server, both stubs and its figures', () => {
    shaA = headSha();
    assert.match(shaA, SHA_RE);
    const r = run(['build'], buildEnv(), SCRATCH_SCRIPT);
    assert.equal(r.status, 0, r.stderr);
    dirA = join(BROOT, 'builds', shaA);
    assert.equal(lastLine(r.stdout), dirA, 'the last line of stdout is the build folder, named by the full SHA');
    // The layout copy-standalone-assets.mjs gives: server.js with .next/static beside it.
    assert.ok(statSync(join(dirA, 'standalone', 'ui', 'server.js')).isFile());
    assert.ok(statSync(join(dirA, 'standalone', 'ui', '.next', 'static')).isDirectory());
    assert.equal(readFileSync(join(dirA, 'standalone', 'ui', '.next', 'static', 'chunks', 'app.js'), 'utf8'), '// A\n');
    // Its own stubs: byte-identical to the commit's, executable, not links.
    for (const name of ['ariadne', 'ariadne-deny-all']) {
      const copy = join(dirA, 'bin', name);
      assert.ok(!lstatSync(copy).isSymbolicLink() && lstatSync(copy).isFile(), name);
      assert.ok(mode(copy) & 0o100, `${name} is executable`);
      assert.equal(sha256(copy), sha256(join(SCRATCH, 'ui', 'e2e', 'fixtures', 'bin', name)), name);
      assert.equal(readFileSync(copy, 'utf8'), git('show', `${shaA}:ui/e2e/fixtures/bin/${name}`).stdout, `${name} is the stub at ${shaA}`);
    }
    // AC8: printed and recorded: wall time with the load average beside it, and the size on disk.
    const line = r.stderr.split('\n').find((l) => l.includes(`built ${shaA} in`)) ?? '';
    assert.match(line, /built [0-9a-f]{40} in \d+ s \(load average 1\/5\/15 min: [\d.]+ [\d.]+ [\d.]+ at start, [\d.]+ [\d.]+ [\d.]+ at end\); .* takes \d+ MB on disk \(\d+ bytes\)/);
    const info = JSON.parse(readFileSync(join(dirA, 'build.json'), 'utf8')) as Record<string, unknown>;
    assert.equal(info.build_sha, shaA);
    assert.ok(Number.isInteger(info.wall_s) && (info.wall_s as number) >= 0);
    assert.equal((info.load_avg_start as number[]).length, 3);
    assert.equal((info.load_avg_end as number[]).length, 3);
    assert.ok((info.size_bytes as number) > 0);
    assert.ok(line.includes(`(${info.size_bytes as number} bytes)`), 'the printed size is the recorded one');
    // Private, whole, and nothing left beside it; the checkout itself was not built in.
    assert.equal(mode(dirA), 0o700);
    assert.equal(mode(join(BROOT, 'builds')), 0o700);
    assert.deepEqual(workspaces(BROOT), []);
    assert.ok(!existsSync(join(SCRATCH, 'ui', '.next')) && !existsSync(join(SCRATCH, 'ui', 'node_modules')), 'build wrote into the checkout');
    assert.equal(git('status', '--porcelain').stdout, '');
    fpA = fingerprint(dirA);
  });

  test('AC2: a second build at the same commit is refused and leaves every file byte-identical', () => {
    const r = run(['build'], buildEnv(), SCRATCH_SCRIPT);
    assert.notEqual(r.status, 0);
    assert.ok(r.stderr.includes('refused [build-exists]'), r.stderr);
    assert.match(r.stderr, /exists; a build folder is never overwritten/);
    assert.deepEqual(fingerprint(dirA), fpA);
    assert.deepEqual(workspaces(BROOT), []);
  });

  test('AC2: a build that fails part-way leaves no builds/<sha> and no workspace', () => {
    setPlan({ tag: 'broken', fail: true });
    const sha = commitAll('broken build');
    const r = run(['build'], buildEnv(), SCRATCH_SCRIPT);
    assert.notEqual(r.status, 0);
    assert.ok(r.stderr.includes('refused [build-failed]'), r.stderr);
    assert.match(r.stderr, /failing part-way, after server.js/);
    assert.ok(!existsSync(join(BROOT, 'builds', sha)));
    assert.deepEqual(workspaces(BROOT), []);
    assert.deepEqual(fingerprint(dirA), fpA);
  });

  test('a build while another holds the builds lock is refused', async () => {
    const lock = join(BROOT, 'builds', '.lock');
    // In its own process group, so the sleep that inherits the lock is ended with it.
    const holder: ChildProcess = spawn('flock', ['-n', lock, 'sleep', '60'], { stdio: 'ignore', detached: true });
    try {
      await new Promise((r) => setTimeout(r, 300));
      const r = run(['build'], buildEnv(), SCRATCH_SCRIPT);
      assert.notEqual(r.status, 0);
      assert.ok(r.stderr.includes('refused [build-in-progress]'), r.stderr);
    } finally {
      if (holder.pid) process.kill(-holder.pid, 'SIGKILL');
    }
    await new Promise((r) => setTimeout(r, 200));
    assert.deepEqual(workspaces(BROOT), []);
  });

  test('an existing builds folder that is not private is refused and left as it is', () => {
    const root = join(BASE, 'wide-builds-root');
    mkdirSync(join(root, 'builds'), { recursive: true, mode: 0o700 });
    chmodSync(root, 0o700);
    chmodSync(join(root, 'builds'), 0o755);
    const r = run(['build'], buildEnv({ UIQ_SANDBOX_ROOT: root }), SCRATCH_SCRIPT);
    assert.ok(r.stderr.includes('refused [builds-not-private]'), r.stderr);
    assert.equal(mode(join(root, 'builds')), 0o755);
    assert.deepEqual(readdirSync(join(root, 'builds')), []);
  });

  test('review fix 3: a non-empty .git/info/attributes is refused, and an export whose stub is not the commit\'s blob is refused', () => {
    // An uncommitted attributes file (git status does not show it) that git archive would apply.
    const attrs = join(SCRATCH, git('rev-parse', '--git-path', 'info/attributes').stdout.trim());
    mkdirSync(dirname(attrs), { recursive: true });
    writeFileSync(attrs, 'ui/e2e/fixtures/bin/* export-subst\n');
    try {
      assert.equal(git('status', '--porcelain').stdout, '');
      const sha = headSha();
      const r = run(['build'], buildEnv(), SCRATCH_SCRIPT);
      assert.notEqual(r.status, 0);
      assert.ok(r.stderr.includes('refused [local-attributes]'), r.stderr);
      assert.ok(!existsSync(join(BROOT, 'builds', sha)));
    } finally {
      rmSync(attrs);
    }
    // A committed export-subst that rewrites a stub on export: the exported stub is checked against
    // the commit's blob, so the build is refused before anything is installed.
    const stub = join(SCRATCH, 'ui', 'e2e', 'fixtures', 'bin', 'ariadne-deny-all');
    const orig = readFileSync(stub);
    writeFileSync(stub, `${orig.toString('utf8')}// $Format:%H$\n`);
    writeFileSync(join(SCRATCH, '.gitattributes'), 'ui/e2e/fixtures/bin/ariadne-deny-all export-subst\n');
    const subst = commitAll('export-subst on a stub');
    try {
      const r = run(['build'], buildEnv(), SCRATCH_SCRIPT);
      assert.notEqual(r.status, 0);
      assert.ok(r.stderr.includes('refused [stub-not-commit]'), r.stderr);
      assert.ok(!r.stderr.includes('npm ci') && !/added \d+ packages|up to date/.test(r.stderr), 'npm ran before the stub check');
      assert.ok(!existsSync(join(BROOT, 'builds', subst)));
      assert.deepEqual(workspaces(BROOT), []);
    } finally {
      writeFileSync(stub, orig);
      rmSync(join(SCRATCH, '.gitattributes'));
      commitAll('export-subst removed');
    }
  });

  test('review fix 4: a builds/.lock that is a link is refused and its target is not created', () => {
    const root = freshRoot('lock-link-root');
    mkdirSync(join(root, 'builds'), { mode: 0o700 });
    const target = join(BASE, 'lock-target');
    symlinkSync(target, join(root, 'builds', '.lock'));
    const r = run(['build'], buildEnv({ UIQ_SANDBOX_ROOT: root }), SCRATCH_SCRIPT);
    assert.notEqual(r.status, 0);
    assert.ok(r.stderr.includes('refused [build-lock-not-file]'), r.stderr);
    assert.ok(!existsSync(target), 'the link was followed');
  });

  test('review fix 5: a stale workspace of a killed build is removed once the lock is held', () => {
    const stale = join(BROOT, 'builds', `.tmp-${fakeSha()}-AbC123`);
    mkdirSync(join(stale, 'src', 'node_modules'), { recursive: true, mode: 0o700 });
    writeFileSync(join(stale, 'src', 'node_modules', 'big'), 'x');
    const other = join(BROOT, 'builds', '.tmp-not-a-workspace');
    mkdirSync(other, { mode: 0o700 });
    try {
      // HEAD's build fails (its plan says so), but only after the lock and the clean-up.
      const r = run(['build'], buildEnv(), SCRATCH_SCRIPT);
      assert.ok(r.stderr.includes('refused [build-failed]'), r.stderr);
      assert.match(r.stderr, /removing the stale workspace of a killed build/);
      assert.ok(!existsSync(stale), 'the stale workspace is still there');
      assert.ok(existsSync(other), 'an entry that is not a workspace name was removed');
    } finally {
      rmSync(other, { recursive: true, force: true });
    }
    assert.deepEqual(workspaces(BROOT), []);
  });

  test('review fix 6: an empty builds/<sha> planted during the build is not replaced', async () => {
    setPlan({ tag: 'R', slowMs: 3000 });
    const sha = commitAll('slow build R');
    const dest = join(BROOT, 'builds', sha);
    const building = runAsync(SCRATCH_SCRIPT, ['build'], buildEnv());
    // Plant the empty folder once the build is under way (after its own exists checks).
    for (let i = 0; i < 300 && workspaces(BROOT).length === 0; i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(workspaces(BROOT).length, 1, 'the build never made its workspace');
    await new Promise((r) => setTimeout(r, 500));
    mkdirSync(dest, { mode: 0o700 });
    const r = await building;
    assert.notEqual(r.status, 0, r.stderr);
    assert.ok(r.stderr.includes('refused [build-exists]'), r.stderr);
    assert.match(r.stderr, /appeared during the build/);
    assert.deepEqual(readdirSync(dest), [], 'the planted folder was replaced or filled');
    assert.deepEqual(workspaces(BROOT), []);
  });

  test('AC3, AC6: an instance of build A runs A\'s own deny-all copy and records build_sha and build_dir', async () => {
    const env = buildEnv();
    stateA = startOk(run(['start', '--build', shaA, '--mode', 'perf', '--data', 'local-real', '--source', SOURCE], env, SCRATCH_SCRIPT), SCRATCH_SCRIPT, env);
    assert.equal(stateA.build_sha, shaA);
    assert.equal(stateA.build_dir, dirA);
    assert.equal(stateA.stub, 'deny-all');
    assert.equal(envValue(environ(stateA.pid), 'ARIADNE_BIN'), join(dirA, 'bin', 'ariadne-deny-all'));
    assert.ok(!existsSync(join(stateA.instance, 'BUILD-OVERRIDE')));
    const g = await get(stateA.base_url);
    assert.equal(g.status, 200);
    assert.equal(g.body, `stand-in ${join(dirA, 'standalone', 'ui')}`);
  });

  let shaB = '';
  test('AC4, AC5: while build B runs (with a changed stub), A keeps serving the same page and A\'s folder and stub stay as they were', async () => {
    const stubA = readFileSync(join(dirA, 'bin', 'ariadne-deny-all'));
    const before = await get(stateA.base_url);
    // The working tree's deny-all stub changes, and B is a later commit whose build takes a while.
    const wt = join(SCRATCH, 'ui', 'e2e', 'fixtures', 'bin', 'ariadne-deny-all');
    writeFileSync(wt, `${readFileSync(wt, 'utf8')}// changed after build A\n`);
    setPlan({ tag: 'B', slowMs: 3000 });
    shaB = commitAll('B, with a changed deny-all stub');
    const building = runAsync(SCRATCH_SCRIPT, ['build'], buildEnv());
    let done = false;
    void building.then(() => (done = true));
    const seen: Array<{ status: number; body: string }> = [];
    while (!done) {
      seen.push(await get(stateA.base_url));
      await new Promise((r) => setTimeout(r, 100));
    }
    const rb = await building;
    assert.equal(rb.status, 0, rb.stderr);
    assert.ok(seen.length >= 10, `only ${seen.length} GETs were made during the build`);
    for (const g of seen) assert.deepEqual(g, before, 'a GET of A during build B changed');
    assert.deepEqual(fingerprint(dirA), fpA, 'a file under builds/<A> changed');
    // A kept build keeps its own stub; B carries the changed one.
    assert.equal(envValue(environ(stateA.pid), 'ARIADNE_BIN'), join(dirA, 'bin', 'ariadne-deny-all'));
    assert.deepEqual(readFileSync(join(dirA, 'bin', 'ariadne-deny-all')), stubA);
    assert.deepEqual(readFileSync(join(BROOT, 'builds', shaB, 'bin', 'ariadne-deny-all')), readFileSync(wt));
    assert.notDeepEqual(readFileSync(join(BROOT, 'builds', shaB, 'bin', 'ariadne-deny-all')), stubA);
  });

  test('AC6: builds A and B are served at once on two ports, each state naming its own build', async () => {
    const env = buildEnv();
    // B through the folder form of --build.
    const stateB = startOk(run(['start', '--build', join(BROOT, 'builds', shaB), '--mode', 'perf', '--data', 'local-real', '--source', SOURCE], env, SCRATCH_SCRIPT), SCRATCH_SCRIPT, env);
    const [ga, gb] = await Promise.all([get(stateA.base_url), get(stateB.base_url)]);
    assert.deepEqual([ga.status, gb.status], [200, 200]);
    assert.notEqual(ga.body, gb.body);
    assert.notEqual(stateA.port, stateB.port);
    for (const s of [stateA, stateB]) {
      assert.ok(s.port >= 3310 && s.port <= 3399);
      assert.match(s.build_sha ?? '', SHA_RE);
      assert.equal(s.build_dir, join(BROOT, 'builds', s.build_sha ?? ''));
      assert.ok(resolve(s.build_dir ?? '') === s.build_dir);
    }
    assert.deepEqual([stateA.build_sha, stateB.build_sha], [shaA, shaB]);
    assert.equal(envValue(environ(stateB.pid), 'ARIADNE_BIN'), join(BROOT, 'builds', shaB, 'bin', 'ariadne-deny-all'));
    // Without --build, start serves the build of HEAD (B).
    const stateH = startOk(run(['start', '--mode', 'perf', '--data', 'local-real', '--source', SOURCE], env, SCRATCH_SCRIPT), SCRATCH_SCRIPT, env);
    assert.equal(stateH.build_sha, shaB);
    for (const s of [stateA, stateB, stateH]) stopOk(s);
  });
});

// ============================================================ start --build (planted build folders)

describe('ui-sandbox start --build: the guard runs against the build\'s own stubs', () => {
  // X: the build of the repository's HEAD under ROOT. Y: the same commit's build under another root, so
  // its stubs are "another build's stubs". Every other case plants its build in a root of its own.
  const X = REPO_HEAD;
  const ROOT_Y = join(BASE, 'root-y');
  let dirX = '';
  let dirY = '';
  const perf = (...extra: string[]) => ['start', ...extra, '--mode', 'perf', '--data', 'local-real', '--source', SOURCE];
  const instances = (root: string) => readdirSync(root).filter((e) => e.startsWith('i-') && !e.endsWith('.lock'));

  before(() => {
    dirX = plantBuild(ROOT);
    mkdirSync(ROOT_Y, { mode: 0o700 });
    dirY = plantBuild(ROOT_Y);
  });

  test('AC7: a caller-set ARIADNE_BIN outside the build being started is refused, the working tree\'s stubs included', () => {
    const before = instancePorts();
    const cases: Array<[string[], string]> = [
      [perf('--build', X), DENY], // the working tree's deny-all stub
      [['start', '--build', X, '--mode', 'act'], E2E], // the working tree's e2e stub
      [['start', '--build', X, '--mode', 'look'], DENY],
      [perf('--build', X), join(dirX, 'bin', 'ariadne')], // the other mode's stub of the same build
      [['start', '--build', X, '--mode', 'act'], join(dirY, 'bin', 'ariadne')], // another build's stub
      [perf('--build', X), join(dirY, 'bin', 'ariadne-deny-all')],
      [perf('--build', X), REAL_CLI],
      [['start', '--build', X, '--mode', 'act'], REAL_CLI],
    ];
    for (const [args, bin] of cases) {
      const r = run(args, scriptEnv({ ARIADNE_BIN: bin }));
      assertRefused(r, 'bin-not-mode-stub', before);
      assert.ok(r.stderr.includes(bin), `the refusal names ${bin}`);
    }
    // A link to the build's own stub is refused too.
    const link = join(BASE, 'x-deny-link');
    symlinkSync(join(dirX, 'bin', 'ariadne-deny-all'), link);
    assertRefused(run(perf('--build', X), scriptEnv({ ARIADNE_BIN: link })), 'bin-not-mode-stub', before);
    assert.deepEqual(instances(ROOT), [], 'a refused start left an instance folder');
  });

  test('review fix 1: a replaced stub, a stub that is a link, a linked bin/ and a lying build.json are refused before anything is created', () => {
    const before = instancePorts();
    // Each in a root of its own, with --mode act: a refusal after the instance folder exists would
    // first run the fixture generator, so "no instance folder" shows the refusal came at step 3.
    const cases: Array<[string, (dir: string) => void, string]> = [
      ['replaced', (d) => writeFileSync(join(d, 'bin', 'ariadne'), '#!/usr/bin/env node\nprocess.exit(0);\n', { mode: 0o700 }), 'stub-not-commit'],
      ['replaced-deny', (d) => writeFileSync(join(d, 'bin', 'ariadne-deny-all'), `${readFileSync(DENY, 'utf8')}// one more line\n`, { mode: 0o700 }), 'stub-not-commit'],
      ['link', (d) => { rmSync(join(d, 'bin', 'ariadne')); symlinkSync(E2E, join(d, 'bin', 'ariadne')); }, 'stub-not-commit'],
      ['bin-link', (d) => { rmSync(join(d, 'bin'), { recursive: true }); symlinkSync(dirname(DENY), join(d, 'bin')); }, 'stub-not-commit'],
      ['json-lies', (d) => writeFileSync(join(d, 'build.json'), JSON.stringify({ schema: 1, build_sha: fakeSha() })), 'build-json-mismatch'],
      ['json-missing', (d) => rmSync(join(d, 'build.json')), 'build-json-mismatch'],
      ['json-link', (d) => { writeFileSync(join(BASE, 'json-target'), JSON.stringify({ build_sha: X })); rmSync(join(d, 'build.json')); symlinkSync(join(BASE, 'json-target'), join(d, 'build.json')); }, 'build-json-mismatch'],
    ];
    for (const [name, spoil, rule] of cases) {
      const root = freshRoot(`spoiled-${name}`);
      spoil(plantBuild(root));
      const r = run(['start', '--build', X, '--mode', 'act'], scriptEnv({ UIQ_SANDBOX_ROOT: root }));
      assertRefused(r, rule, before, root);
      assert.deepEqual(instances(root), [], `${name}: an instance folder was created`);
      assert.ok(!r.stderr.includes('populating'), `${name}: the generator ran`);
    }
  });

  test('AC7: a missing stub or a standalone/ that leaves the build folder is refused', () => {
    const before = instancePorts();
    const rootW = freshRoot('missing-stub');
    rmSync(join(plantBuild(rootW), 'bin', 'ariadne'));
    assertRefused(run(perf('--build', X), scriptEnv({ UIQ_SANDBOX_ROOT: rootW })), 'no-build', before, rootW);
    const rootU = freshRoot('standalone-link');
    const dirU = plantBuild(rootU);
    rmSync(join(dirU, 'standalone'), { recursive: true });
    symlinkSync(join(dirX, 'standalone'), join(dirU, 'standalone'));
    assertRefused(run(perf('--build', X), scriptEnv({ UIQ_SANDBOX_ROOT: rootU })), 'no-build', before, rootU);
  });

  test('review fix 2: standalone/ swapped for a link after the step-3 check is refused, at the final check and at the server\'s cd -P', async () => {
    const root = freshRoot('swap');
    const dir = plantBuild(root);
    const hooks = join(BASE, 'hooks');
    const swap = () => {
      renameSync(join(dir, 'standalone'), join(dir, 'standalone.orig'));
      symlinkSync(join(dirY, 'standalone'), join(dir, 'standalone'));
    };
    const unswap = () => {
      rmSync(join(dir, 'standalone'));
      renameSync(join(dir, 'standalone.orig'), join(dir, 'standalone'));
    };
    const waitFor = async (f: string) => {
      for (let i = 0; i < 600 && !existsSync(f); i++) await new Promise((r) => setTimeout(r, 100));
      assert.ok(existsSync(f), `${f} never appeared`);
    };
    const env = scriptEnv({ UIQ_SANDBOX_ROOT: root, UIQ_SANDBOX_TEST_HOOKS: hooks });
    for (const point of ['before-guard', 'before-server']) {
      rmSync(hooks, { recursive: true, force: true });
      mkdirSync(hooks, { mode: 0o700 });
      if (point === 'before-server') writeFileSync(join(hooks, 'before-guard.go'), '');
      const before = instancePorts();
      const starting = runAsync(SCRIPT, perf('--build', X), env);
      await waitFor(join(hooks, `${point}.ready`));
      swap();
      writeFileSync(join(hooks, `${point}.go`), '');
      const r = await starting;
      try {
        assert.notEqual(r.status, 0, `${point}: start served the swapped folder:\n${r.stderr}`);
        assert.ok(r.stderr.includes('refused [server-not-in-build]'), `${point}: ${r.stderr}`);
        if (point === 'before-server') assert.ok(r.stderr.includes('refused [server-failed]'), r.stderr);
        for (const p of instancePorts()) assert.ok(before.has(p), `${point}: port ${p} gained a listener`);
        assert.deepEqual(instances(root), [], `${point}: the refused instance folder was left behind`);
      } finally {
        unswap();
      }
    }
    // The pause points are honoured only with a root other than the default.
    const r = run(perf('--build', X), scriptEnv({ UIQ_SANDBOX_ROOT: undefined, UIQ_SANDBOX_TEST_HOOKS: hooks }));
    assert.ok(r.stderr.includes('refused [test-hooks-need-root]'), r.stderr);
  });

  test('a --build that is not a private SHA folder of this root is refused', () => {
    const before = instancePorts();
    // Outside <root>/builds, or not named by a SHA.
    const outside = join(BASE, 'elsewhere', X);
    mkdirSync(outside, { recursive: true, mode: 0o700 });
    assertRefused(run(perf('--build', outside)), 'build-not-in-root', before);
    mkdirSync(join(ROOT, 'builds', 'not-a-sha'), { mode: 0o700 });
    assertRefused(run(perf('--build', join(ROOT, 'builds', 'not-a-sha'))), 'build-not-in-root', before);
    assertRefused(run(perf('--build', join(ROOT, 'builds', X, 'standalone'))), 'build-not-in-root', before);
    // Missing: by SHA, and the build of HEAD when no --build is given (a root with no builds).
    assertRefused(run(perf('--build', fakeSha())), 'no-build', before);
    const empty = freshRoot('no-builds');
    const r = run(perf(), scriptEnv({ UIQ_SANDBOX_ROOT: empty }));
    assertRefused(r, 'no-build', before, empty);
    assert.ok(r.stderr.includes(join(empty, 'builds', REPO_HEAD)), r.stderr);
    // Open to others (left as it is), or a link to another build.
    const rootWide = freshRoot('wide-build');
    const dirWide = plantBuild(rootWide);
    chmodSync(dirWide, 0o755);
    assertRefused(run(perf('--build', X), scriptEnv({ UIQ_SANDBOX_ROOT: rootWide })), 'build-not-private', before, rootWide);
    assert.equal(mode(dirWide), 0o755);
    const linked = fakeSha();
    symlinkSync(dirX, join(ROOT, 'builds', linked));
    assertRefused(run(perf('--build', linked)), 'build-not-private', before);
    // The override and --build together; a value that is neither a SHA nor a path.
    assertRefused(run(perf('--build', X), scriptEnv({ UIQ_SANDBOX_BUILD: join(dirX, 'standalone', 'ui') })), 'build-override-with-build', before);
    const u = run(perf('--build', 'main'));
    assert.equal(u.status, 2);
    assert.ok(u.stderr.includes('refused [usage]'), u.stderr);
    assert.equal(run(perf('--build', X, '--build', X)).status, 2);
  });

  test('AC3: an act instance of build X runs X\'s e2e copy; the folder form of --build serves the same build', async () => {
    // One fixture instance (act needs fixture data: the generator crawls the fixture app once).
    const act = startOk(run(['start', '--build', X, '--mode', 'act']));
    const perfX = startOk(run(perf('--build', `${dirX}/`)));
    try {
      assert.deepEqual([act.mode, act.stub, act.data, act.build_sha, act.build_dir], ['act', 'e2e', 'fixture', X, dirX]);
      assert.equal(envValue(environ(act.pid), 'ARIADNE_BIN'), join(dirX, 'bin', 'ariadne'));
      assert.deepEqual([perfX.stub, perfX.build_sha, perfX.build_dir], ['deny-all', X, dirX]);
      assert.equal(envValue(environ(perfX.pid), 'ARIADNE_BIN'), join(dirX, 'bin', 'ariadne-deny-all'));
      for (const s of [act, perfX]) assert.ok(!existsSync(join(s.instance, 'BUILD-OVERRIDE')));
      // The UI's write path spawns that copy: the e2e stub logs its argv, the deny-all copy refuses.
      const p = await guardedPost(act, ['jobs', 'cancel', '--json', '--', 'no-such-job']);
      assert.equal(p.status, 200);
      const logged = readFileSync(join(act.instance, 'stub.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { argv: string[] });
      assert.deepEqual(logged.map((l) => l.argv), [['jobs', 'cancel', '--json', '--', 'no-such-job']]);
      const d = await guardedPost(perfX, ['measure', '--background', '--json', '--', 'snap-1']);
      assert.equal(d.body.code, 3);
    } finally {
      stopOk(act);
      stopOk(perfX);
    }
  });

  test('the override is recorded explicitly: build_sha null, build_dir the override folder, and the BUILD-OVERRIDE marker', async () => {
    const override = join(dirY, 'standalone', 'ui');
    const s = startOk(run(perf(), scriptEnv({ UIQ_SANDBOX_BUILD: override })));
    try {
      assert.equal(s.build_sha, null);
      assert.equal(s.build_dir, override);
      assert.equal(statSync(join(s.instance, 'BUILD-OVERRIDE')).size, 0);
      // The override runs the working tree's stubs, as sandbox-start-fail-closed has it.
      assert.equal(envValue(environ(s.pid), 'ARIADNE_BIN'), DENY);
      assert.equal((await get(s.base_url)).status, 200);
    } finally {
      stopOk(s);
    }
  });
});
