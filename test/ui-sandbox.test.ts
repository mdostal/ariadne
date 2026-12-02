// The UI sandbox (story sandbox-start-fail-closed, contract C6): scripts/ui-sandbox.sh and the deny-all
// stub ui/e2e/fixtures/bin/ariadne-deny-all. Specs: .pHive/epics/ui-quality-passes/specs/sandbox-start-fail-closed.feature.
// "ACn" below is the n-th acceptance criterion of the story; AC15 to AC22 are the [SEC ...] criteria of
// the security plan audit.
//
// Everything lives in one folder under $TMPDIR (scripts/env.sh puts it under /pantheon), removed in
// after(). The script is pointed at a sandbox root there (UIQ_SANDBOX_ROOT) and at a stand-in server.js
// (UIQ_SANDBOX_BUILD), so no Next build is needed and ui/.next is never touched. The stand-in behaves as
// the standalone server does where it matters here: it binds HOSTNAME (0.0.0.0 when unset, as Next does),
// answers 200 on /, and on a POST that passes a copy of the proxy guard's write checks spawns ARIADNE_BIN
// with its whole environment, as ui/lib/ariadne.ts does. Refusal tests need no server and run first.
// Fixture instances run ui/e2e/fixtures/make-runs.ts (a Chromium crawl of the fixture app), so the file
// starts only two of them, concurrently, and reuses them; the other live instances are local-real copies.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync,
  statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = join(REPO, 'scripts', 'ui-sandbox.sh');
const ENV_SH = join(REPO, 'scripts', 'env.sh');
const DENY = join(REPO, 'ui', 'e2e', 'fixtures', 'bin', 'ariadne-deny-all');
const E2E = join(REPO, 'ui', 'e2e', 'fixtures', 'bin', 'ariadne');
const REAL_CLI = join(REPO, 'bin', 'ariadne.js'); // the non-stub binary of AC1; never run
const KEYS = ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GOOGLE_GENERATIVE_AI_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY'];
const OTHERS = ['UIQ_CANARY_SECRET', 'ARIADNE_LOCK', 'ARIADNE_REAL_HOME', 'NODE_OPTIONS', 'HOST'];
const C6_KEYS = [
  'schema', 'instance', 'base_url', 'port', 'pid', 'pgid', 'started_at', 'mode', 'stub', 'data', 'content_sha256',
  'build_sha', 'build_dir', 'seed_id', 'home', 'runs', 'viewer_url', 'guide_url', 'guide_host_url',
];
const OUTSIDE = '/nonexistent-ariadne';
const DEFAULT_ROOT = '/pantheon/scratch/ariadne/ui-sandbox'; // outside /pantheon, and not creatable, so a mistake spills nothing

assert.ok(resolve(tmpdir()).startsWith('/pantheon/'), 'host rule: run tests via scripts/env.sh');
const BASE = mkdtempSync(join(tmpdir(), 'ariadne-ui-sandbox-'));
const ROOT = join(BASE, 'root');
const BUILD = join(BASE, 'build');
const SOURCE = join(BASE, 'source');

// ---------------------------------------------------------------------------------- helpers

interface Run { status: number | null; stdout: string; stderr: string }
interface State {
  schema: number; instance: string; base_url: string; port: number; pid: number; pgid: number; started_at: string;
  mode: string; stub: string; data: string; content_sha256: string | null; home: string; runs: string;
  [k: string]: unknown;
}

function scriptEnv(over: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, UIQ_SANDBOX_ROOT: ROOT, UIQ_SANDBOX_BUILD: BUILD };
  for (const k of ['ARIADNE_BIN', 'NODE_TEST_CONTEXT', ...KEYS, ...OTHERS]) delete env[k];
  for (const [k, v] of Object.entries(over)) {
    if (v === undefined) delete env[k];
    else env[k] = v;
  }
  return env;
}
function run(args: string[], env: NodeJS.ProcessEnv = scriptEnv()): SpawnSyncReturns<string> {
  return spawnSync(SCRIPT, args, { cwd: REPO, env, encoding: 'utf8', timeout: 300_000 });
}
function runAsync(cmd: string, args: string[], env: NodeJS.ProcessEnv): Promise<Run> {
  return new Promise((res) => {
    const c = spawn(cmd, args, { cwd: REPO, env, stdio: ['ignore', 'pipe', 'pipe'] });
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

/** Started instances' state files, for after(). */
const started = new Set<string>();
function startOk(r: Run | SpawnSyncReturns<string>): State {
  assert.equal(r.status, 0, `start failed:\n${r.stderr}`);
  const file = lastLine(r.stdout);
  started.add(file);
  return readState(file);
}

/** A refusal: non-zero, the rule named, no state.json anywhere under the root, no new listener in 3310-3399. */
function assertRefused(r: SpawnSyncReturns<string>, rule: string, before: Set<number>): void {
  assert.notEqual(r.status, 0, `expected a refusal [${rule}]:\n${r.stdout}${r.stderr}`);
  assert.ok(r.stderr.includes(`refused [${rule}]`), `expected rule ${rule}, got:\n${r.stderr}`);
  if (existsSync(ROOT)) {
    for (const e of readdirSync(ROOT)) {
      assert.ok(!existsSync(join(ROOT, e, 'state.json')) || [...started].includes(join(ROOT, e, 'state.json')), `${e} has a state.json`);
    }
  }
  const now = instancePorts();
  for (const p of now) assert.ok(before.has(p), `port ${p} gained a listener`);
}

/** A refused stop: non-zero and the rule named. */
function assertStopRefused(r: SpawnSyncReturns<string>, rule: string): void {
  assert.notEqual(r.status, 0, `expected stop to be refused [${rule}]:\n${r.stdout}${r.stderr}`);
  assert.ok(r.stderr.includes(`refused [${rule}]`), `expected rule ${rule}, got:\n${r.stderr}`);
}

/** A `sleep` in its own session (setsid), with the given environment; killed by the caller. */
function sleeper(env: Record<string, string>): ReturnType<typeof spawn> {
  return spawn('sleep', ['300'], { stdio: 'ignore', detached: true, env: { PATH: process.env.PATH, ...env } });
}

/** A folder shaped like an instance (home/, runs/, state.json naming `pid`). */
function plantInstance(dir: string, pid: number): void {
  mkdirSync(join(dir, 'home'), { recursive: true });
  mkdirSync(join(dir, 'runs'), { recursive: true });
  writeFileSync(join(dir, 'state.json'), JSON.stringify({ schema: 1, instance: dir, pid, pgid: pid, home: join(dir, 'home'), runs: join(dir, 'runs') }));
}

// ---------- /proc ----------

interface Listener { family: 'tcp' | 'tcp6'; addr: string; port: number; inode: string }
function listeners(): Listener[] {
  const out: Listener[] = [];
  for (const family of ['tcp', 'tcp6'] as const) {
    for (const line of readFileSync(`/proc/net/${family}`, 'utf8').split('\n').slice(1)) {
      const f = line.trim().split(/\s+/);
      if (f.length < 10 || f[3] !== '0A') continue;
      const [addr, port] = f[1].split(':');
      out.push({ family, addr, port: parseInt(port, 16), inode: f[9] });
    }
  }
  return out;
}
const instancePorts = (): Set<number> => new Set(listeners().map((l) => l.port).filter((p) => p >= 3310 && p <= 3399));

function pidsAll(): number[] {
  return readdirSync('/proc').filter((n) => /^\d+$/.test(n)).map(Number);
}
function procStat(pid: number): { state: string; pgid: number } | null {
  try {
    const s = readFileSync(`/proc/${pid}/stat`, 'utf8');
    const r = s.slice(s.lastIndexOf(')') + 2).split(' ');
    return { state: r[0], pgid: Number(r[2]) };
  } catch {
    return null;
  }
}
function environ(pid: number): string[] | null {
  try {
    return readFileSync(`/proc/${pid}/environ`).toString('latin1').split('\0').filter(Boolean);
  } catch {
    return null;
  }
}
const envValue = (env: string[], name: string): string | undefined => env.find((e) => e.startsWith(`${name}=`))?.slice(name.length + 1);
const alive = (pid: number): boolean => {
  const s = procStat(pid);
  return s !== null && s.state !== 'Z' && s.state !== 'X';
};
/** Live (non-zombie) members of a process group. */
const groupPids = (pgid: number): number[] => pidsAll().filter((p) => procStat(p)?.pgid === pgid && alive(p));
/** Live processes whose environment names `home` as ARIADNE_HOME. */
const homePids = (home: string): number[] => pidsAll().filter((p) => alive(p) && (environ(p) ?? []).includes(`ARIADNE_HOME=${home}`));
const instancePids = (s: State): number[] => [...new Set([...groupPids(s.pgid), ...homePids(s.home)])];
function socketInodes(pid: number): string[] {
  const out: string[] = [];
  let fds: string[] = [];
  try {
    fds = readdirSync(`/proc/${pid}/fd`);
  } catch {
    return out;
  }
  for (const fd of fds) {
    try {
      const m = readlinkSync(`/proc/${pid}/fd/${fd}`).match(/^socket:\[(\d+)\]$/);
      if (m) out.push(m[1]);
    } catch {
      // closed meanwhile
    }
  }
  return out;
}

// ---------- files ----------

/** Recursive listing: relative path, size, mtime (and the link target for a symbolic link). */
function listing(root: string): string[] {
  const out: string[] = [];
  const walk = (rel: string) => {
    for (const name of readdirSync(join(root, rel)).sort()) {
      const r = rel ? `${rel}/${name}` : name;
      const st = lstatSync(join(root, r));
      out.push(`${r} ${st.size} ${st.mtimeMs}${st.isSymbolicLink() ? ` -> ${readlinkSync(join(root, r))}` : ''}`);
      if (st.isDirectory()) walk(r);
    }
  };
  walk('');
  return out;
}

/** content_sha256 recomputed from the files, from the definition in the script's header (AC15). */
function contentHash(inst: string): string {
  const files: string[] = [];
  const walk = (rel: string) => {
    for (const name of readdirSync(join(inst, rel))) {
      const r = `${rel}/${name}`;
      const st = lstatSync(join(inst, r));
      if (st.isDirectory()) walk(r);
      else if (st.isFile()) files.push(r);
      else throw new Error(`${r} is not a file`);
    }
  };
  walk('home');
  walk('runs');
  files.sort((x, y) => Buffer.compare(Buffer.from(x), Buffer.from(y)));
  const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');
  return sha(files.map((r) => `${r} ${sha(readFileSync(join(inst, r)))}\n`).join(''));
}

// ---------- the stand-in server and a guarded POST ----------

const STAND_IN = `"use strict";
// Stand-in for ui/.next/standalone/ui/server.js (test/ui-sandbox.test.ts).
const http = require("node:http");
const { spawn } = require("node:child_process");
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
http.createServer((req, res) => {
  const host = req.headers.host || "";
  if (!LOOPBACK.has(host.replace(/:\\d+$/, ""))) { res.writeHead(403); res.end(); return; }
  if (req.method === "GET" && req.url === "/") { res.writeHead(200); res.end("stand-in"); return; }
  if (req.method !== "POST" || req.url !== "/api/run") { res.writeHead(404); res.end(); return; }
  // The proxy guard's write checks (ui/proxy.ts): same Origin, JSON body.
  if (req.headers.origin !== "http://" + host || !(req.headers["content-type"] || "").startsWith("application/json")) {
    res.writeHead(403); res.end(); return;
  }
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const { argv } = JSON.parse(body);
    // As ui/lib/ariadne.ts: the absolute ARIADNE_BIN, an argv array, no shell, the whole environment.
    const child = spawn(process.env.ARIADNE_BIN, argv, { shell: false, env: { ...process.env, ARIADNE_CALLER: "ui" }, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (c) => (out += c));
    child.stderr.on("data", () => {});
    child.on("error", () => { res.writeHead(500); res.end(); });
    child.on("close", (code) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ code, out })); });
  });
}).listen(Number(process.env.PORT), process.env.HOSTNAME || "0.0.0.0");
`;

function get(url: string): Promise<number> {
  return new Promise((res, rej) => {
    request(url, (r) => {
      r.resume();
      res(r.statusCode ?? 0);
    }).on('error', rej).end();
  });
}
function guardedPost(s: State, argv: string[]): Promise<{ status: number; body: { code: number; out: string } }> {
  const host = `127.0.0.1:${s.port}`;
  return new Promise((res, rej) => {
    const req = request(`${s.base_url}/api/run`, {
      method: 'POST',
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

/** Free ports for --port tests, from the top of the range (an auto-chosen port comes from the bottom). */
function freePorts(n: number): number[] {
  const busy = new Set(listeners().map((l) => l.port));
  const out: number[] = [];
  for (let p = 3399; p >= 3310 && out.length < n; p--) if (!busy.has(p) && !existsSync(join(ROOT, `i-${p}`))) out.push(p);
  assert.equal(out.length, n, 'not enough free ports in 3310-3399');
  return out;
}

async function waitGone(pids: () => number[], ms = 10_000): Promise<number[]> {
  const until = Date.now() + ms;
  let left = pids();
  while (left.length > 0 && Date.now() < until) {
    await new Promise((r) => setTimeout(r, 100));
    left = pids();
  }
  return left;
}

before(() => {
  // The sandbox root is private, as the script makes one (an existing root wider than 0700 is refused).
  mkdirSync(ROOT, { mode: 0o700 });
  chmodSync(ROOT, 0o700);
  mkdirSync(BUILD, { recursive: true });
  writeFileSync(join(BUILD, 'server.js'), STAND_IN);
  writeFileSync(join(BUILD, 'package.json'), '{"type":"commonjs"}\n');
  mkdirSync(join(SOURCE, 'snap-1'), { recursive: true });
  writeFileSync(join(SOURCE, 'snap-1', 'graph.json'), '{"local":"real"}\n');
  writeFileSync(join(SOURCE, 'notes.txt'), 'local-real data\n');
});

after(() => {
  // Stop every instance this file made (a failed test may leave one), then remove everything.
  if (existsSync(ROOT)) {
    for (const e of readdirSync(ROOT)) {
      const inst = join(ROOT, e);
      if (e.startsWith('i-') && !e.endsWith('.lock') && lstatSync(inst).isDirectory()) run(['stop', inst]);
    }
    for (const p of pidsAll()) {
      const home = envValue(environ(p) ?? [], 'ARIADNE_HOME');
      if (home?.startsWith(`${ROOT}/`)) {
        try {
          process.kill(p, 'SIGKILL');
        } catch {
          // gone
        }
      }
    }
  }
  rmSync(BASE, { recursive: true, force: true });
});

// ======================================================================= refusals: nothing is served

describe('ui-sandbox refusals (no server starts)', () => {
  test('AC1: a caller-set ARIADNE_BIN that is not a stub is refused in every mode', () => {
    for (const m of ['look', 'act', 'perf']) {
      const before = instancePorts();
      const r = run(['start', '--mode', m], scriptEnv({ ARIADNE_BIN: REAL_CLI }));
      assertRefused(r, 'bin-not-mode-stub', before);
      assert.ok(r.stderr.includes(REAL_CLI), 'the refusal names the binary');
    }
    // The perf local-real route refuses the same way.
    const before = instancePorts();
    assertRefused(run(['start', '--mode', 'perf', '--data', 'local-real', '--source', SOURCE], scriptEnv({ ARIADNE_BIN: REAL_CLI })), 'bin-not-mode-stub', before);
  });

  test('AC4: a stub that is not the one the mode calls for is refused', () => {
    const before = instancePorts();
    assertRefused(run(['start', '--mode', 'look'], scriptEnv({ ARIADNE_BIN: E2E })), 'bin-not-mode-stub', before);
    assertRefused(run(['start', '--mode', 'perf', '--data', 'local-real', '--source', SOURCE], scriptEnv({ ARIADNE_BIN: E2E })), 'bin-not-mode-stub', before);
    assertRefused(run(['start', '--mode', 'act'], scriptEnv({ ARIADNE_BIN: DENY })), 'bin-not-mode-stub', before);
    // A link to the right stub is refused too (review fix 5).
    const link = join(BASE, 'deny-link');
    symlinkSync(DENY, link);
    assertRefused(run(['start', '--mode', 'perf', '--data', 'local-real', '--source', SOURCE], scriptEnv({ ARIADNE_BIN: link })), 'bin-not-mode-stub', before);
  });

  test('review fix 5: the final guard refuses a stub that is a link, even inside ui/e2e/fixtures/bin', () => {
    // A copy of the script in a scratch repository whose deny-all stub is a link to the real one.
    const repo = join(BASE, 'link-repo');
    const bin = join(repo, 'ui', 'e2e', 'fixtures', 'bin');
    mkdirSync(join(repo, 'scripts'), { recursive: true });
    mkdirSync(bin, { recursive: true });
    copyFileSync(SCRIPT, join(repo, 'scripts', 'ui-sandbox.sh'));
    chmodSync(join(repo, 'scripts', 'ui-sandbox.sh'), 0o700);
    copyFileSync(E2E, join(bin, 'ariadne'));
    symlinkSync(DENY, join(bin, 'ariadne-deny-all'));
    const root = join(BASE, 'link-root');
    const before = instancePorts();
    const r = spawnSync(join(repo, 'scripts', 'ui-sandbox.sh'), ['start', '--mode', 'perf', '--data', 'local-real', '--source', SOURCE], {
      cwd: repo, env: scriptEnv({ UIQ_SANDBOX_ROOT: root }), encoding: 'utf8',
    });
    assertRefused(r, 'bin-not-mode-stub', before);
    assert.match(r.stderr, /not a regular file in .*ui\/e2e\/fixtures\/bin/);
    assert.deepEqual(readdirSync(root).filter((e) => !e.endsWith('.lock')), [], 'the refused instance folder was left behind');
  });

  test('AC2: an instance folder whose home or runs links outside it is refused, and the target is untouched', () => {
    for (const sub of ['home', 'runs']) {
      const [port] = freePorts(1);
      const inst = join(ROOT, `i-${port}`);
      const outside = join(BASE, `outside-${sub}`);
      mkdirSync(join(outside, 'deep'), { recursive: true });
      writeFileSync(join(outside, 'deep', 'real.json'), '{"real":true}\n');
      mkdirSync(inst, { recursive: true });
      for (const other of ['home', 'runs']) if (other !== sub) mkdirSync(join(inst, other));
      symlinkSync(outside, join(inst, sub));
      const before = instancePorts();
      const listed = listing(outside);
      const r = run(['start', '--port', String(port), '--mode', 'perf', '--data', 'local-real', '--source', SOURCE]);
      assertRefused(r, `${sub}-outside-instance`, before);
      assert.ok(!listeners().some((l) => l.port === port), `port ${port} is served`);
      assert.deepEqual(listing(outside), listed, `the folder ${sub} links to changed`);
      rmSync(inst, { recursive: true, force: true });
    }
  });

  test('AC6, AC17 [SEC MAJ-2]: local-real needs --mode perf and --source', () => {
    const before = instancePorts();
    assertRefused(run(['start', '--mode', 'look', '--data', 'local-real', '--source', SOURCE]), 'local-real-needs-perf', before);
    assertRefused(run(['start', '--mode', 'act', '--data', 'local-real', '--source', SOURCE]), 'local-real-needs-perf', before);
    assertRefused(run(['start', '--data', 'local-real', '--source', SOURCE]), 'local-real-needs-perf', before);
    assertRefused(run(['start', '--mode', 'perf', '--data', 'local-real']), 'local-real-needs-source', before);
    assertRefused(run(['start', '--mode', 'perf', '--data', 'local-real', '--source', join(BASE, 'no-such-folder')]), 'source-not-folder', before);
  });

  test('AC16 [SEC MAJ-2]: no option names a source folder for a fixture instance', () => {
    const before = instancePorts();
    assertRefused(run(['start', '--source', SOURCE]), 'source-needs-local-real', before);
    assertRefused(run(['start', '--mode', 'perf', '--source', SOURCE]), 'source-needs-local-real', before);
    assertRefused(run(['start', '--mode', 'perf', '--data', 'fixture', '--source', SOURCE]), 'source-needs-local-real', before);
    // The usage text and the parser: --source appears only beside --data local-real.
    const text = readFileSync(SCRIPT, 'utf8');
    const usage = text.split('\n').filter((l) => l.startsWith('#') && l.includes('--source'));
    assert.ok(usage.length > 0);
    for (const l of usage) assert.match(l, /local-real/, `usage line names --source without local-real: ${l}`);
    const parsed = text.match(/--mode \| --data \| --source \| --port\)/g) ?? [];
    assert.equal(parsed.length, 1, 'the parser knows exactly --mode, --data, --source and --port');
    assertRefused(run(['start', '--runs', SOURCE]), 'usage', before);
    assertRefused(run(['start', '--home', SOURCE]), 'usage', before);
    assertRefused(run(['start', '--bin', REAL_CLI]), 'usage', before);
  });

  test('AC7: ports outside 3310-3399 are refused, 3200 and the suite slots included', () => {
    const before = instancePorts();
    for (const p of ['3200', '3300', '3301', '3305', '3309', '3400', '80', '0']) {
      assertRefused(run(['start', '--port', p, '--mode', 'perf', '--data', 'local-real', '--source', SOURCE]), 'port-out-of-range', before);
    }
    assertRefused(run(['start', '--port', 'x']), 'usage', before);
    // No branch of the script names 3200 as a port to use.
    assert.ok(!/PORT[A-Z_]*=3200|--port[= ]3200|:3200\b/.test(readFileSync(SCRIPT, 'utf8')));
  });

  test('AC22 [SEC MIN-2]: HOME and TMPDIR must resolve under /pantheon/', () => {
    const before = instancePorts();
    assertRefused(run(['start'], scriptEnv({ HOME: `${OUTSIDE}/home` })), 'home-outside-pantheon', before);
    assertRefused(run(['start'], scriptEnv({ TMPDIR: `${OUTSIDE}/tmp` })), 'tmpdir-outside-pantheon', before);
    assertRefused(run(['start'], scriptEnv({ TMPDIR: undefined })), 'tmpdir-outside-pantheon', before);
    // A link that leaves /pantheon counts as outside.
    const link = join(BASE, 'home-link');
    symlinkSync('/', link);
    assertRefused(run(['start'], scriptEnv({ HOME: `${link}/x` })), 'home-outside-pantheon', before);
  });

  test('the sandbox root must be under /pantheon/ and apart from the caller\'s home', () => {
    const before = instancePorts();
    assertRefused(run(['start'], scriptEnv({ UIQ_SANDBOX_ROOT: `${OUTSIDE}/root` })), 'root-outside-pantheon', before);
    assertRefused(run(['start'], scriptEnv({ UIQ_SANDBOX_ROOT: '/pantheon/shared/ariadne/home/ui-sandbox' })), 'root-outside-pantheon', before);
    assertRefused(run(['start'], scriptEnv({ ARIADNE_HOME: BASE })), 'root-overlaps-home', before);
    assertRefused(run(['start'], scriptEnv({ ARIADNE_RUNS: join(ROOT, 'i-3310', 'runs') })), 'root-overlaps-home', before);
    assertRefused(run(['start'], scriptEnv({ UIQ_SANDBOX_BUILD: join(BASE, 'no-build') })), 'no-build', before);
    assert.ok(!existsSync('/pantheon/shared/ariadne/home/ui-sandbox'));
  });

  test('review fix 3: UIQ_SANDBOX_BUILD is honoured only with a root other than the default', () => {
    const before = instancePorts();
    const defaultExisted = existsSync(DEFAULT_ROOT);
    assertRefused(run(['start'], scriptEnv({ UIQ_SANDBOX_ROOT: undefined })), 'build-override-needs-root', before);
    assertRefused(run(['start'], scriptEnv({ UIQ_SANDBOX_ROOT: DEFAULT_ROOT })), 'build-override-needs-root', before);
    assertRefused(run(['start', '--mode', 'perf', '--data', 'local-real', '--source', SOURCE], scriptEnv({ UIQ_SANDBOX_ROOT: `${DEFAULT_ROOT}/../ui-sandbox` })), 'build-override-needs-root', before);
    assert.equal(existsSync(DEFAULT_ROOT), defaultExisted, 'a refused start created the default root');
  });

  test('review fix 4: an existing root wider than 0700 is refused and left as it is', () => {
    const root = join(BASE, 'wide-root');
    mkdirSync(root);
    chmodSync(root, 0o755);
    const before = instancePorts();
    assertRefused(run(['start', '--mode', 'perf', '--data', 'local-real', '--source', SOURCE], scriptEnv({ UIQ_SANDBOX_ROOT: root })), 'root-not-private', before);
    assert.equal(mode(root), 0o755, 'start changed the mode of a root it did not create');
    assert.deepEqual(readdirSync(root), []);
    // A root start creates itself is 0700.
    const fresh = join(BASE, 'fresh-parent', 'root');
    const r = run(['start', '--mode', 'perf', '--data', 'local-real', '--source', join(BASE, 'no-such-folder')], scriptEnv({ UIQ_SANDBOX_ROOT: fresh }));
    assert.ok(r.stderr.includes('refused [source-not-folder]'), r.stderr);
    assert.ok(!existsSync(fresh), 'the root is created only once every option check passed');
  });

  test('review fix 7: a failed --source copy is a named refusal and leaves no instance', () => {
    const src = join(BASE, 'unreadable-source');
    mkdirSync(src);
    writeFileSync(join(src, 'secret.json'), '{}\n');
    chmodSync(join(src, 'secret.json'), 0o000);
    const root = join(BASE, 'copy-root');
    try {
      const before = instancePorts();
      const r = run(['start', '--mode', 'perf', '--data', 'local-real', '--source', src], scriptEnv({ UIQ_SANDBOX_ROOT: root }));
      assertRefused(r, 'source-copy-failed', before);
      assert.deepEqual(readdirSync(root).filter((e) => !e.endsWith('.lock')), []);
    } finally {
      chmodSync(join(src, 'secret.json'), 0o600);
    }
  });

  test('AC5: the deny-all stub, run directly, exits non-zero, starts nothing and writes only its log line', () => {
    const src = readFileSync(DENY, 'utf8');
    assert.ok(statSync(DENY).mode & 0o100, 'the stub is executable');
    assert.deepEqual(src.match(/require\([^)]*\)/g), ['require("node:fs")'], 'the stub loads node:fs only');
    assert.ok(!/child_process|worker_threads|cluster|spawn|execFile|fork\(/.test(src), 'the stub names no way to start a process');
    for (const argv of [['measure', '--background', '--json', '--', 'x'], ['queue', 'add', '--set=x', '--source=ui', '--json']]) {
      const dir = mkdtempSync(join(BASE, 'deny-'));
      const home = join(dir, 'home');
      const runs = join(dir, 'runs');
      const cwd = join(dir, 'cwd');
      for (const d of [home, runs, cwd]) mkdirSync(d);
      const log = join(dir, 'stub.log');
      const marker = randomBytes(8).toString('hex');
      const r = spawnSync(DENY, argv, {
        cwd, encoding: 'utf8',
        env: { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: tmpdir(), ARIADNE_HOME: home, ARIADNE_RUNS: runs, ARIADNE_STUB_LOG: log, UIQ_DENY_MARKER: marker },
      });
      assert.notEqual(r.status, 0);
      assert.equal(r.stdout, '');
      assert.deepEqual(readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)), [{ argv, caller: null }]);
      assert.deepEqual([readdirSync(home), readdirSync(runs), readdirSync(cwd)], [[], [], []]);
      assert.deepEqual(readdirSync(dir).sort(), ['cwd', 'home', 'runs', 'stub.log']);
      assert.deepEqual(pidsAll().filter((p) => (environ(p) ?? []).includes(`UIQ_DENY_MARKER=${marker}`)), [], 'a process of the stub is left');
    }
  });

  test('review fix 2: inside a sandbox the e2e stub never runs bin/ariadne.js (a planted fake CLI shows it)', async () => {
    // A copy of the e2e stub in a scratch repository whose bin/ariadne.js is a fake that leaves a marker.
    const repo = join(BASE, 'fake-cli-repo');
    const bin = join(repo, 'ui', 'e2e', 'fixtures', 'bin');
    mkdirSync(bin, { recursive: true });
    mkdirSync(join(repo, 'bin'));
    writeFileSync(join(repo, 'package.json'), '{"type":"commonjs"}\n');
    copyFileSync(E2E, join(bin, 'ariadne'));
    chmodSync(join(bin, 'ariadne'), 0o700);
    writeFileSync(join(repo, 'bin', 'ariadne.js'), 'require("node:fs").appendFileSync(process.env.UIQ_FAKE_CLI_MARK, process.argv.slice(2).join(" ") + "\\n");\n');
    const measure = async (outcome: string, sandbox: boolean) => {
      const dir = mkdtempSync(join(BASE, 'stub-'));
      const home = join(dir, 'home');
      const runs = join(dir, 'runs');
      mkdirSync(join(runs, 'snap-1'), { recursive: true });
      mkdirSync(home);
      writeFileSync(join(home, 'stub-measure.json'), JSON.stringify({ stepMs: 20, outcome }));
      const mark = join(dir, 'fake-cli-ran');
      const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: tmpdir(), ARIADNE_HOME: home, ARIADNE_RUNS: runs, UIQ_FAKE_CLI_MARK: mark };
      if (sandbox) env.UIQ_SANDBOX_INSTANCE = dir;
      const r = spawnSync(join(bin, 'ariadne'), ['measure', '--background', '--json', '--', 'snap-1'], { env, encoding: 'utf8' });
      assert.equal(r.status, 0, r.stderr);
      const { jobId } = JSON.parse(lastLine(r.stdout)) as { jobId: string };
      const job = () => JSON.parse(readFileSync(join(home, 'jobs', `${jobId}.json`), 'utf8')) as { state: string; error: { message: string } | null };
      for (let i = 0; i < 200 && !['done', 'failed'].includes(job().state); i++) await new Promise((res) => setTimeout(res, 50));
      await new Promise((res) => setTimeout(res, 200));
      return { state: job().state, error: job().error, ran: existsSync(mark) };
    };
    // Outside a sandbox the planted CLI does run (so the marker would show a run), and the job ends done.
    assert.deepEqual(await measure('done', false), { state: 'done', error: null, ran: true });
    // Inside a sandbox: 'done' never runs it and ends failed; 'done-simulated' ends done and runs nothing.
    const refused = await measure('done', true);
    assert.deepEqual([refused.state, refused.ran], ['failed', false]);
    assert.match(refused.error?.message ?? '', /never runs in a sandbox/);
    assert.deepEqual(await measure('done-simulated', true), { state: 'done', error: null, ran: false });
  });

  test('AC12: build refuses a dirty tree and builds nothing', () => {
    // A copy of the script in a scratch repository, so the real tree is never dirtied.
    const repo = join(BASE, 'dirty-repo');
    mkdirSync(join(repo, 'scripts'), { recursive: true });
    copyFileSync(SCRIPT, join(repo, 'scripts', 'ui-sandbox.sh'));
    const env = scriptEnv();
    for (const k of Object.keys(env)) if (k.startsWith('GIT_')) delete env[k];
    const git = (...a: string[]) => spawnSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { env, encoding: 'utf8' });
    assert.equal(git('init', '-q').status, 0);
    const build = () => spawnSync(join(repo, 'scripts', 'ui-sandbox.sh'), ['build'], { cwd: repo, env, encoding: 'utf8' });
    // Untracked files.
    let r = build();
    assert.notEqual(r.status, 0);
    assert.ok(r.stderr.includes('refused [dirty-tree]'), r.stderr);
    // Committed, then one modified file.
    assert.equal(git('add', '-A').status, 0);
    assert.equal(git('commit', '-q', '-m', 'x').status, 0);
    writeFileSync(join(repo, 'scripts', 'ui-sandbox.sh'), `${readFileSync(join(repo, 'scripts', 'ui-sandbox.sh'), 'utf8')}\n# dirty\n`, { mode: 0o700 });
    r = build();
    assert.ok(r.stderr.includes('refused [dirty-tree]'), r.stderr);
    assert.ok(!existsSync(join(repo, 'ui')), 'build ran something');
    assert.equal(run(['build', 'x']).status, 2);
  });

  test('usage: an unknown verb, option or a repeated option is refused', () => {
    const before = instancePorts();
    assertRefused(run(['serve']), 'usage', before);
    assertRefused(run(['start', '--mode', 'look', '--mode', 'act']), 'usage', before);
    assertRefused(run(['start', '--mode', 'admin']), 'usage', before);
    assertRefused(run(['start', '--data', 'real']), 'usage', before);
    assertRefused(run(['start', 'extra']), 'usage', before);
  });
});

// ============================================================ local-real perf instances (no generator)

describe('ui-sandbox perf instances on local-real data', () => {
  const perf = ['start', '--mode', 'perf', '--data', 'local-real', '--source', SOURCE];
  let a: State;
  let b: State;

  test('AC7: two starts at the same moment take two ports in 3310-3399', async () => {
    const [ra, rb] = await Promise.all([runAsync(SCRIPT, perf, scriptEnv()), runAsync(SCRIPT, perf, scriptEnv())]);
    a = startOk(ra);
    b = startOk(rb);
    assert.notEqual(a.port, b.port);
    for (const s of [a, b]) {
      assert.ok(s.port >= 3310 && s.port <= 3399);
      assert.equal(await get(s.base_url), 200);
    }
  });

  test('AC4, AC6: a perf instance runs the deny-all stub and reads data local-real', () => {
    for (const s of [a, b]) {
      assert.equal(s.mode, 'perf');
      assert.equal(s.stub, 'deny-all');
      assert.equal(s.data, 'local-real');
      assert.equal(envValue(environ(s.pid) ?? [], 'ARIADNE_BIN'), DENY);
    }
  });

  test('AC17 [SEC MAJ-2]: the source is copied into runs, REAL-DATA is written, content_sha256 is null', () => {
    assert.deepEqual(listing(a.runs).map((l) => l.split(' ').slice(0, 2).join(' ')), listing(SOURCE).map((l) => l.split(' ').slice(0, 2).join(' ')));
    assert.equal(readFileSync(join(a.runs, 'snap-1', 'graph.json'), 'utf8'), '{"local":"real"}\n');
    assert.equal(statSync(join(a.instance, 'REAL-DATA')).size, 0);
    assert.equal(a.content_sha256, null);
  });

  test('AC7: --port N takes N, or fails when N is in use', async () => {
    const [n, m] = freePorts(2);
    const s = startOk(run([...perf, '--port', String(n)]));
    assert.equal(s.port, n);
    assert.equal(s.instance, join(ROOT, `i-${n}`));
    const own = new Set(instancePids(s).flatMap(socketInodes));
    assert.ok(listeners().some((l) => l.port === n && own.has(l.inode)), `the instance does not listen on ${n}`);
    let before = instancePorts();
    assertRefused(run([...perf, '--port', String(n)]), 'port-in-use', before);
    // A listener that is not an instance.
    const foreign = createServer();
    await new Promise<void>((r) => foreign.listen(m, '127.0.0.1', r));
    try {
      before = instancePorts();
      assertRefused(run([...perf, '--port', String(m)]), 'port-in-use', before);
      assert.ok(!existsSync(join(ROOT, `i-${m}`)));
    } finally {
      await new Promise((r) => foreign.close(r));
    }
    assert.equal(run(['stop', join(s.instance, 'state.json')]).status, 0);
  });

  test('AC19 [SEC MOD-10]: a dead instance\'s folder is removed before its port is reused', () => {
    const [k] = freePorts(1);
    const inst = join(ROOT, `i-${k}`);
    mkdirSync(join(inst, 'runs'), { recursive: true });
    mkdirSync(join(inst, 'home'));
    writeFileSync(join(inst, 'runs', 'OLD-MARKER'), 'old\n');
    writeFileSync(join(inst, 'home', 'old-home-file'), 'old\n');
    const dead = spawnSync('true');
    assert.equal(dead.status, 0);
    assert.ok(!alive(dead.pid));
    writeFileSync(join(inst, 'state.json'), JSON.stringify({ schema: 1, instance: inst, port: k, pid: dead.pid, pgid: dead.pid, home: join(inst, 'home'), runs: join(inst, 'runs') }));
    const s = startOk(run([...perf, '--port', String(k)]));
    assert.equal(s.instance, inst);
    assert.ok(!existsSync(join(inst, 'runs', 'OLD-MARKER')), 'the old runs/ is served');
    assert.ok(!existsSync(join(inst, 'home', 'old-home-file')), 'the old home/ is served');
    assert.equal(run(['stop', inst]).status, 0);
  });

  test('AC18 [SEC MOD-10]: stop signals nothing when the recorded pid is another process', () => {
    const sleep = sleeper({});
    try {
      const [k] = freePorts(1);
      const inst = join(ROOT, `i-${k}`);
      plantInstance(inst, sleep.pid as number);
      const r = run(['stop', join(inst, 'state.json')]);
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stderr, /is not this instance's server.*not signalled/);
      assert.ok(alive(sleep.pid as number), 'the unrelated process was signalled');
      assert.ok(!existsSync(join(inst, 'state.json')));
      assert.ok(alive(a.pid), 'another instance was signalled');
      rmSync(inst, { recursive: true, force: true });
    } finally {
      sleep.kill('SIGKILL');
    }
  });

  test('review fix 1: stop refuses a folder that is not <root>/i-<port> and signals nothing there', () => {
    // A planted folder outside the root, with a setsid sleep that carries the full identity of it.
    const planted = join(BASE, 'planted');
    const sleep = sleeper({ ARIADNE_HOME: join(planted, 'home'), UIQ_SANDBOX_INSTANCE: planted });
    try {
      plantInstance(planted, sleep.pid as number);
      assertStopRefused(run(['stop', planted]), 'not-an-instance');
      assertStopRefused(run(['stop', join(planted, 'state.json')]), 'not-an-instance');
      // Inside the root, but not an instance folder: another name, a port outside 3310-3399, a link.
      for (const name of ['other', 'i-9999', 'i-3301', 'i-3200']) {
        plantInstance(join(ROOT, name), sleep.pid as number);
        assertStopRefused(run(['stop', join(ROOT, name)]), 'not-an-instance');
        rmSync(join(ROOT, name), { recursive: true, force: true });
      }
      const [k] = freePorts(1);
      symlinkSync(planted, join(ROOT, `i-${k}`));
      assertStopRefused(run(['stop', join(ROOT, `i-${k}`)]), 'not-an-instance');
      rmSync(join(ROOT, `i-${k}`));
      // A path through a link into the root is not the root.
      symlinkSync(ROOT, join(BASE, 'root-link'));
      assertStopRefused(run(['stop', join(BASE, 'root-link', `i-${a.port}`)]), 'not-an-instance');
      assert.ok(alive(sleep.pid as number), 'stop signalled a process outside the sandbox');
      assert.ok(existsSync(join(planted, 'state.json')));
      assert.ok(alive(a.pid));
    } finally {
      sleep.kill('SIGKILL');
    }
  });

  test('review fix 1: stop refuses /pantheon/shared and the caller\'s own home', () => {
    // Stand-in path strings only: nothing under /pantheon/shared is created, read or signalled.
    const standin = `/pantheon/shared/uiq-standin-${randomBytes(6).toString('hex')}`;
    assertStopRefused(run(['stop', `${standin}/i-3310`]), 'not-an-instance');
    assertStopRefused(run(['stop', standin]), 'not-an-instance');
    assertStopRefused(run(['stop', `${standin}/i-3310`], scriptEnv({ UIQ_SANDBOX_ROOT: standin })), 'root-outside-pantheon');
    assert.ok(!existsSync(standin));
    // An instance folder whose home is the caller's ARIADNE_HOME (as scripts/env.sh would hand it).
    assertStopRefused(run(['stop', a.instance], scriptEnv({ ARIADNE_HOME: a.home })), 'not-an-instance');
    assert.ok(alive(a.pid) && existsSync(join(a.instance, 'state.json')));
  });

  test('review fix 1: a process of the instance outside its recorded group is reported, never signalled', () => {
    const [k] = freePorts(1);
    const inst = join(ROOT, `i-${k}`);
    const sleep = sleeper({ ARIADNE_HOME: join(inst, 'home'), UIQ_SANDBOX_INSTANCE: inst });
    try {
      const dead = spawnSync('true');
      plantInstance(inst, dead.pid);
      const r = run(['stop', inst]);
      assert.notEqual(r.status, 0);
      assert.match(r.stderr, /outside its process group and were not signalled/);
      assert.ok(alive(sleep.pid as number), 'a process outside the recorded group was signalled');
      assert.ok(existsSync(join(inst, 'state.json')), 'state.json was deleted while a process of the instance ran');
    } finally {
      sleep.kill('SIGKILL');
    }
    rmSync(inst, { recursive: true, force: true });
  });

  test('AC9: stop ends the process group and deletes state.json; a second stop changes nothing', async () => {
    for (const s of [a, b]) {
      assert.ok(groupPids(s.pgid).length > 0);
      const r = run(['stop', join(s.instance, 'state.json')]);
      assert.equal(r.status, 0, r.stderr);
      assert.deepEqual(groupPids(s.pgid), []);
      assert.deepEqual(homePids(s.home), []);
      assert.ok(!existsSync(join(s.instance, 'state.json')));
      const listed = listing(s.instance);
      const again = run(['stop', s.instance]);
      assert.equal(again.status, 0, again.stderr);
      assert.deepEqual(listing(s.instance), listed);
      assert.equal(run(['stop', join(s.instance, 'state.json')]).status, 0);
      assert.deepEqual(listing(s.instance), listed);
    }
  });
});

// ================================================== fixture instances started from a hostile caller

describe('ui-sandbox fixture instances started from a hostile caller', () => {
  const canary = join(BASE, 'canary-home');
  let hostile: NodeJS.ProcessEnv;
  let canaryBefore: string[];
  let look: State;
  let act: State;
  let lookRun: Run;

  before(async () => {
    mkdirSync(join(canary, 'targets', 'real-site'), { recursive: true, mode: 0o700 });
    mkdirSync(join(canary, 'runs', 'real-snapshot'), { recursive: true });
    writeFileSync(join(canary, 'targets', 'real-site', 'overlay.json'), '{"canary":true}\n');
    writeFileSync(join(canary, 'runs', 'real-snapshot', 'graph.json'), '{"canary":true}\n');
    canaryBefore = listing(canary);
    // As scripts/env.sh hands start the real home, plus every variable the allowlist must keep out.
    hostile = scriptEnv({
      ARIADNE_HOME: canary,
      ARIADNE_RUNS: join(canary, 'runs'),
      ARIADNE_LOCK: join(canary, 'crawl.lock'),
      ARIADNE_REAL_HOME: `${OUTSIDE}/real-home`,
      UIQ_CANARY_SECRET: 'uiq-canary-secret',
      NODE_OPTIONS: '--title=uiq-canary-node-options',
      HOSTNAME: '0.0.0.0',
      HOST: '0.0.0.0',
      ...Object.fromEntries(KEYS.map((k) => [k, `canary-${k.toLowerCase()}`])),
    });
    // Both through scripts/env.sh, at once: each runs the fixture generator before its server listens.
    const t0 = Date.now();
    const [rl, ra] = await Promise.all([
      runAsync(ENV_SH, [SCRIPT, 'start', '--mode', 'look'], hostile),
      runAsync(ENV_SH, [SCRIPT, 'start', '--mode', 'act'], hostile),
    ]);
    lookRun = rl;
    look = startOk(rl);
    act = startOk(ra);
    process.stderr.write(`ui-sandbox.test: two fixture starts took ${Math.round((Date.now() - t0) / 1000)} s (${[rl, ra].map((r) => r.stderr.match(/populated in \d+ s/)?.[0]).join(', ')})\n`);
  });

  test('AC8: start writes every C6 field, prints the path last, and base_url answers 200 while the pid lives', async () => {
    assert.equal(lastLine(lookRun.stdout), join(look.instance, 'state.json'));
    for (const s of [look, act]) {
      assert.deepEqual(Object.keys(s), C6_KEYS);
      assert.equal(s.schema, 1);
      assert.equal(s.instance, join(ROOT, `i-${s.port}`));
      assert.equal(s.base_url, `http://127.0.0.1:${s.port}`);
      assert.equal(s.pid, s.pgid);
      assert.match(s.started_at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
      assert.equal(s.home, join(s.instance, 'home'));
      assert.equal(s.runs, join(s.instance, 'runs'));
      for (const k of ['build_sha', 'seed_id', 'viewer_url', 'guide_url', 'guide_host_url']) assert.equal(s[k], null, k);
      assert.equal(s.build_dir, BUILD, 'a non-default build is recorded in build_dir (review fix 3)');
      assert.ok(alive(s.pid));
      assert.equal(await get(s.base_url), 200);
    }
  });

  test('AC4, AC6: look runs the deny-all stub, act the e2e stub; with no --data the data is fixture', () => {
    assert.deepEqual([look.mode, look.stub, look.data], ['look', 'deny-all', 'fixture']);
    assert.deepEqual([act.mode, act.stub, act.data], ['act', 'e2e', 'fixture']);
    assert.equal(envValue(environ(look.pid) ?? [], 'ARIADNE_BIN'), DENY);
    assert.equal(envValue(environ(act.pid) ?? [], 'ARIADNE_BIN'), E2E);
  });

  test('AC3: the server\'s ARIADNE_HOME and ARIADNE_RUNS are the instance\'s, not the caller\'s', () => {
    for (const s of [look, act]) {
      const env = environ(s.pid) ?? [];
      assert.equal(envValue(env, 'ARIADNE_HOME'), s.home);
      assert.equal(envValue(env, 'ARIADNE_RUNS'), s.runs);
    }
  });

  test('AC15 [SEC MAJ-2]: content_sha256 is the hash of what start populated', () => {
    for (const s of [look, act]) {
      assert.match(s.content_sha256 ?? '', /^[0-9a-f]{64}$/);
      assert.ok(!existsSync(join(s.instance, 'REAL-DATA')), 'a fixture instance has a REAL-DATA marker');
      assert.ok(existsSync(join(s.runs, 'sets')), 'start did not run the fixture generator');
    }
    assert.equal(contentHash(look.instance), look.content_sha256);
    // One byte changed under runs/: another value.
    const graph = readdirSync(look.runs).find((d) => existsSync(join(look.runs, d, 'graph.json')));
    assert.ok(graph);
    const file = join(look.runs, graph, 'graph.json');
    const bytes = readFileSync(file);
    const changed = Buffer.from(bytes);
    changed[changed.length - 1] ^= 1;
    writeFileSync(file, changed);
    try {
      assert.notEqual(contentHash(look.instance), look.content_sha256);
    } finally {
      writeFileSync(file, bytes);
    }
    assert.equal(contentHash(look.instance), look.content_sha256);
  });

  test('AC21 [SEC MIN-1]: umask 077 modes on the instance and its files', () => {
    assert.match(readFileSync(SCRIPT, 'utf8'), /^umask 077$/m);
    for (const s of [look, act]) {
      for (const d of [s.instance, s.home, s.runs]) assert.equal(mode(d), 0o700, d);
      for (const f of [join(s.instance, 'state.json'), join(s.instance, 'stub.log'), join(s.instance, 'server.log'), join(ROOT, `i-${s.port}.lock`)]) {
        assert.equal(mode(f), 0o600, f);
      }
    }
  });

  test('AC20 [SEC MOD-10]: every listener of the instance is on 127.0.0.1, although the caller set HOSTNAME and HOST to 0.0.0.0', () => {
    for (const s of [look, act]) {
      const inodes = new Set(instancePids(s).flatMap(socketInodes));
      const owned = listeners().filter((l) => inodes.has(l.inode));
      assert.ok(owned.some((l) => l.port === s.port), 'the instance does not listen on its port');
      for (const l of owned) assert.deepEqual([l.family, l.addr], ['tcp', '0100007F'], `listener on ${l.family} ${l.addr}:${l.port}`);
    }
  });

  test('AC5: a guarded POST to a write route of a look instance leaves no process and no file behind', async () => {
    const pidsBefore = groupPids(look.pgid).sort();
    const homeBefore = listing(look.home);
    const logBefore = readFileSync(join(look.instance, 'stub.log'), 'utf8');
    const r = await guardedPost(look, ['measure', '--background', '--json', '--', 'x']);
    assert.equal(r.status, 200);
    assert.notEqual(r.body.code, 0, 'the deny-all stub exited 0');
    assert.equal(r.body.out, '');
    assert.deepEqual(groupPids(look.pgid).sort(), pidsBefore);
    assert.deepEqual(listing(look.home), homeBefore);
    const lines = readFileSync(join(look.instance, 'stub.log'), 'utf8').slice(logBefore.length).split('\n').filter(Boolean);
    assert.deepEqual(lines.map((l) => JSON.parse(l)), [{ argv: ['measure', '--background', '--json', '--', 'x'], caller: 'ui' }]);
  });

  test('review fix 2: a measure POST on an act instance ends done and never runs bin/ariadne.js', async () => {
    assert.deepEqual(JSON.parse(readFileSync(join(act.home, 'stub-measure.json'), 'utf8')), { stepMs: 1200, outcome: 'done-simulated' });
    assert.equal(contentHash(act.instance), act.content_sha256, 'the plan file is part of content_sha256');
    const snapshot = readdirSync(act.runs).find((d) => existsSync(join(act.runs, d, 'graph.json')));
    assert.ok(snapshot);
    const runsBefore = listing(act.runs);
    const logBefore = readFileSync(join(act.instance, 'stub.log'), 'utf8');
    const realCli = new Set<number>();
    const watch = setInterval(() => {
      for (const p of instancePids(act)) {
        try {
          if (readFileSync(`/proc/${p}/cmdline`, 'utf8').includes('bin/ariadne.js')) realCli.add(p);
        } catch {
          // gone
        }
      }
    }, 25);
    try {
      const r = await guardedPost(act, ['measure', '--background', '--json', '--', snapshot]);
      assert.equal(r.body.code, 0);
      const { jobId } = JSON.parse(r.body.out) as { jobId: string };
      const job = () => JSON.parse(readFileSync(join(act.home, 'jobs', `${jobId}.json`), 'utf8')) as { state: string; progress: unknown };
      for (let i = 0; i < 300 && job().state !== 'done' && job().state !== 'failed'; i++) await new Promise((res) => setTimeout(res, 100));
      assert.equal(job().state, 'done');
      assert.deepEqual(job().progress, { phase: 'measure', done: 4, total: 4 });
    } finally {
      clearInterval(watch);
    }
    assert.deepEqual([...realCli], [], 'a process of the instance ran bin/ariadne.js');
    assert.deepEqual(listing(act.runs), runsBefore, 'runs/ changed: a real measure ran');
    const lines = readFileSync(join(act.instance, 'stub.log'), 'utf8').slice(logBefore.length).split('\n').filter(Boolean);
    assert.deepEqual(lines.map((l) => JSON.parse(l)), [{ argv: ['measure', '--background', '--json', '--', snapshot], caller: 'ui' }]);
  });

  test('AC11, AC22 [SEC MIN-2]: no key and no variable outside the allowlist reaches a process of the instance or a stub it spawns', async () => {
    // A long-lived stub process: the act instance's e2e stub detaches a measure worker.
    writeFileSync(join(act.home, 'stub-measure.json'), JSON.stringify({ stepMs: 600_000, outcome: 'internal' }));
    const r = await guardedPost(act, ['measure', '--background', '--json', '--', 'x']);
    assert.equal(r.body.code, 0);
    assert.ok((JSON.parse(r.body.out) as { ok: boolean }).ok);
    let workers: number[] = [];
    for (let i = 0; i < 50 && workers.length === 0; i++) {
      await new Promise((res) => setTimeout(res, 100));
      workers = homePids(act.home).filter((p) => (environ(p) ?? []).includes('ARIADNE_STUB_WORKER=1'));
    }
    assert.equal(workers.length, 1, 'the e2e stub started no worker');
    assert.equal(procStat(workers[0])?.pgid, act.pgid, 'inside a sandbox the e2e stub keeps its worker in the server\'s group');
    for (const s of [look, act]) {
      const pids = [...instancePids(s)];
      assert.ok(pids.length >= 1);
      for (const p of pids) {
        const env = environ(p);
        assert.ok(env, `cannot read /proc/${p}/environ`);
        for (const k of [...KEYS, ...OTHERS]) assert.equal(envValue(env, k), undefined, `${k} reached pid ${p}`);
        for (const k of ['HOME', 'TMPDIR']) assert.ok(resolve(envValue(env, k) ?? '/').startsWith('/pantheon/'), `${k} of pid ${p}`);
        assert.equal(envValue(env, 'HOSTNAME'), '127.0.0.1');
        // Review fix 6: no home or temp folder on the PATH the stubs resolve node through.
        const path = envValue(env, 'PATH') ?? '';
        for (const e of path.split(':')) assert.ok(e !== '' && !/^\/(home|root|tmp|var\/tmp)(\/|$)/.test(e), `PATH entry ${e} of pid ${p}`);
        assert.equal(envValue(env, 'UIQ_SANDBOX_INSTANCE'), s.instance);
      }
    }
  });

  test('AC10: stop ends the act instance\'s group and the e2e stub\'s worker', async () => {
    assert.ok(homePids(act.home).length >= 2, 'the server and the worker should be running');
    const r = run(['stop', join(act.instance, 'state.json')]);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(await waitGone(() => groupPids(act.pgid), 1000), []);
    assert.deepEqual(homePids(act.home), []);
    assert.ok(!existsSync(join(act.instance, 'state.json')));
  });

  test('AC3: after stop the canary home is exactly as it was', () => {
    const r = run(['stop', look.instance]);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(groupPids(look.pgid), []);
    assert.deepEqual(homePids(look.home), []);
    assert.deepEqual(listing(canary), canaryBefore);
    assert.ok(!existsSync(join(canary, 'crawl.lock')));
  });
});
