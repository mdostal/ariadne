// The UI sandbox (story sandbox-start-fail-closed, contract C6): scripts/ui-sandbox.sh and the deny-all
// stub ui/e2e/fixtures/bin/ariadne-deny-all. Specs: .pHive/epics/ui-quality-passes/specs/sandbox-start-fail-closed.feature.
// "ACn" below is the n-th acceptance criterion of the story; AC15 to AC22 are the [SEC ...] criteria of
// the security plan audit.
// The last part of the file ("proof-grade-home: ...") tests the judging-session runner, the smoke run and
// the spend ledger of story proof-grade-home (specs: .pHive/epics/ui-quality-passes/specs/proof-grade-home.feature)
// with stand-ins only: a stand-in resolver hands over a canary key, a stand-in `simman` records what it
// was given, a stand-in sandbox script serves a stand-in page, and a local bare repository is the remote.
// No real key, no network and no real instance are used there.
//
// Everything lives in one folder under $TMPDIR (scripts/env.sh puts it under the host root, /pantheon on dragon), removed in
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
  chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync,
  statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { createServer, request } from 'node:http';
import { tmpdir, userInfo as osUserInfo } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { HOST_ROOT, HOST_SCRATCH, HOST_SHARED, underRoot } from './helpers/host-root.ts';
import {
  asksWithScore, checkIndex, checkJudgeReport, checkOwnerDecision, checkState, EXIT, instanceHash, judgeConfigYaml, LEAK_MESSAGE, PORTUNUS_TOOL_REL, portunusPython,
  productionDeps, sanitizeBackendText, type InstanceState, type Session,
} from '../scripts/ui-quality/judge-session.ts';
import {
  canaryPassed, checkCaptureSize, checkPageOrigins, checkPinMove, checkRunReport, deniedIn, instanceOrigins, jobFileRel, pageTextCheck, parseExpectBlocked,
  pngSize, reportCalls, runArgs, scenarioSteps, VISION_STEP_CALLS, writeRunningJob,
  callsOf, checkUsage, impliedCalls, measuredModel, MIN_INPUT_TOKENS_PER_CALL, reportUsage, usageProblem, JUDGE_USAGE_RE, lintScenario,
  checkLookImages, parseSmokeArgs, deviceText, readRunPersona, RUN_PERSONA_USAGE_RE,
} from '../scripts/ui-quality/simman-smoke.ts';
import {
  LINE_KEYS, LedgerError, ledgerSum, parseLine, priceOf, readLimits, reserve, settle, sumLines, writeCopy, type LedgerPaths,
} from '../scripts/ui-quality/ledger.ts';
import { loadSizes, readYaml } from '../scripts/ui-quality/manifest.ts';

/** ARIADNE_HOST_ROOT for a child given a minimal environment, so it resolves the same root as this run. */
const hostRootEnv = (): Record<string, string> => (process.env.ARIADNE_HOST_ROOT ? { ARIADNE_HOST_ROOT: process.env.ARIADNE_HOST_ROOT } : {});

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
const DEFAULT_ROOT = `${HOST_SCRATCH}/ariadne/ui-sandbox`; // the real default root, never started here, so a mistake spills nothing

assert.ok(underRoot(resolve(tmpdir())), 'host rule: run tests via scripts/env.sh');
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

  test('AC22 [SEC MIN-2]: HOME and TMPDIR must resolve under the host root', () => {
    const before = instancePorts();
    assertRefused(run(['start'], scriptEnv({ HOME: `${OUTSIDE}/home` })), 'home-outside-pantheon', before);
    assertRefused(run(['start'], scriptEnv({ TMPDIR: `${OUTSIDE}/tmp` })), 'tmpdir-outside-pantheon', before);
    assertRefused(run(['start'], scriptEnv({ TMPDIR: undefined })), 'tmpdir-outside-pantheon', before);
    // A link that leaves the host root counts as outside.
    const link = join(BASE, 'home-link');
    symlinkSync('/', link);
    assertRefused(run(['start'], scriptEnv({ HOME: `${link}/x` })), 'home-outside-pantheon', before);
  });

  test('the sandbox root must be under the host root and apart from the caller\'s home', () => {
    const before = instancePorts();
    assertRefused(run(['start'], scriptEnv({ UIQ_SANDBOX_ROOT: `${OUTSIDE}/root` })), 'root-outside-pantheon', before);
    assertRefused(run(['start'], scriptEnv({ UIQ_SANDBOX_ROOT: `${HOST_SHARED}/ariadne/home/ui-sandbox` })), 'root-outside-pantheon', before);
    assertRefused(run(['start'], scriptEnv({ ARIADNE_HOME: BASE })), 'root-overlaps-home', before);
    assertRefused(run(['start'], scriptEnv({ ARIADNE_RUNS: join(ROOT, 'i-3310', 'runs') })), 'root-overlaps-home', before);
    assertRefused(run(['start'], scriptEnv({ UIQ_SANDBOX_BUILD: join(BASE, 'no-build') })), 'no-build', before);
    assert.ok(!existsSync(`${HOST_SHARED}/ariadne/home/ui-sandbox`));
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

  test('host-wide port lock: a port another root\'s start holds is refused, whatever this root is', async () => {
    const [n] = freePorts(1);
    // Another start, under another root, holding port n while it populates: its host-wide lock is all
    // that shows (nothing listens yet). This root's own per-root lock for n is free.
    const hostLock = join(`${HOST_SCRATCH}/ariadne/ui-sandbox-ports`, `${n}.lock`);
    mkdirSync(dirname(hostLock), { recursive: true, mode: 0o700 });
    // Its own process group, so the kill below also ends the sleep that inherits the lock.
    const holder = spawn('flock', ['-n', hostLock, 'sleep', '60'], { stdio: 'ignore', detached: true });
    try {
      await new Promise((r) => setTimeout(r, 500));
      assert.equal(holder.exitCode, null, 'the stand-in holder did not take the lock');
      const before = instancePorts();
      assertRefused(run([...perf, '--port', String(n)]), 'port-in-use', before);
      assert.ok(!existsSync(join(ROOT, `i-${n}`)));
    } finally {
      if (holder.pid) process.kill(-holder.pid, 'SIGKILL');
    }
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

  test('review fix 1: stop refuses <host root>/shared and the caller\'s own home', () => {
    // Stand-in path strings only: nothing under the host root's shared folder is created, read or signalled.
    const standin = `${HOST_SHARED}/uiq-standin-${randomBytes(6).toString('hex')}`;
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
        for (const k of ['HOME', 'TMPDIR']) assert.ok(underRoot(resolve(envValue(env, k) ?? '/')), `${k} of pid ${p}`);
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

// ============================================================================================================
// proof-grade-home: the judging-session runner, the smoke run and the spend ledger (stand-ins only)
// ============================================================================================================

const UIQ = join(BASE, 'uiq');
const UIQ_REPO = join(UIQ, 'repo'); // stands in for the Ariadne checkout: limits, owner decisions, the pin
const UIQ_LEDGER_DIR = join(UIQ, 'ledger');
const UIQ_LEDGER = join(UIQ_LEDGER_DIR, 'spend-ledger.jsonl');
const UIQ_SANDBOX = join(UIQ, 'sandbox');
const UIQ_SIMMAN = join(UIQ, 'simman');
const UIQ_WT = join(UIQ_SIMMAN, 'wt');
const UIQ_REMOTE = join(UIQ, 'remote.git');
const UIQ_SCRATCH = join(UIQ, 'scratch');
const UIQ_OUT = join(UIQ_SCRATCH, 'proof');
const UIQ_CTRL = join(UIQ, 'control.json');
const UIQ_PROBES = join(UIQ, 'probes');
const UIQ_RESOLVER_LOG = join(UIQ, 'resolver-calls.log');
const UIQ_PAGE = join(UIQ, 'page.html');
const UIQ_CAPTURE = join(UIQ, 'capture');
const UIQ_ENTRY = join(UIQ, 'entry.mts');
const UIQ_STAND_SANDBOX = join(UIQ, 'stand-in-sandbox');
const UIQ_STAND_RESOLVER = join(UIQ, 'stand-in-resolver');
// A canary key, built at run time (key-shaped: printable, no space).
const CANARY_KEY = `uiqCanaryKey-${randomBytes(12).toString('hex')}`;
const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
// The stand-in repository's committed seed id and the stand-in instances' build (capture-route-views review: the one
// instance check requires the seed id at HEAD, the committed seed index and a build SHA).
const UIQ_SEED = createHash('sha256').update('uiq-stand-in-seed').digest('hex');
const UIQ_BUILD = createHash('sha1').update('uiq-stand-in-build').digest('hex');
/** The one image of the stand-in capture index, at C5's path. */
const IMG_REL = 'home/loaded/desktop/light/0.png';
/** A PNG header of w x h pixels (judgedImages reads only the header: capture-route-views review round 2, finding 13). */
const pngHeader = (w: number, h: number): Buffer => {
  const b = Buffer.from(PNG);
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b;
};
/** Index images as C5 makes them: exactly the size's viewport (desktop 1440x900; phone 390x844 at scale 2). */
const DESKTOP_PNG = pngHeader(1440, 900);
const PHONE_PNG = pngHeader(780, 1688);
const TSX = pathToFileURL(join(REPO, 'node_modules', 'tsx', 'dist', 'loader.mjs')).href;
const SHA_RE = /^[0-9a-f]{40}$/;

const uiqGit = (dir: string, args: string[]): string => {
  const r = spawnSync('git', ['-C', dir, '-c', 'user.name=uiq-test', '-c', 'user.email=uiq-test@example.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};
const sha256hex = (b: Buffer | string): string => createHash('sha256').update(b).digest('hex');
const setControl = (c: Record<string, unknown>): void => writeFileSync(UIQ_CTRL, JSON.stringify(c));
const resolverCalls = (): number => (existsSync(UIQ_RESOLVER_LOG) ? readFileSync(UIQ_RESOLVER_LOG, 'utf8').split('\n').filter(Boolean).length : 0);
const ledgerText = (): string => (existsSync(UIQ_LEDGER) ? readFileSync(UIQ_LEDGER, 'utf8') : '');
const probes = (): Record<string, unknown>[] => (existsSync(UIQ_PROBES) ? readdirSync(UIQ_PROBES).sort().map((f) => JSON.parse(readFileSync(join(UIQ_PROBES, f), 'utf8')) as Record<string, unknown>) : []);
const clearProbes = (): void => rmSync(UIQ_PROBES, { recursive: true, force: true });
const uiqPaths: LedgerPaths = { host: UIQ_LEDGER, repoRoot: UIQ_REPO };
let baseSha = '';
let candidate = '';
/** The prlimit the runner entry uses ('/usr/bin/prlimit'; a test points it at /bin/false). */
let entryPrlimit = '/usr/bin/prlimit';
/** The first confined pin the runner entry uses ('' = none; a test sets the stand-in base). */
let entryConfinedSince = '';

/** The stand-in `simman`: does what control.json says and writes a probe of what it was given. */
const STAND_SIMMAN = `"use strict";
const fs = require("node:fs"), path = require("node:path"), http = require("node:http"), { spawn } = require("node:child_process");
const c = JSON.parse(fs.readFileSync(${JSON.stringify(UIQ_CTRL)}, "utf8"));
const argv = process.argv.slice(2);
const keyVar = ["GEMINI_API_KEY", "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GOOGLE_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY"].find((k) => process.env[k]);
const key = keyVar ? process.env[keyVar] : "";
const argvHolders = [];
if (key) for (const p of fs.readdirSync("/proc").filter((n) => /^\\d+$/.test(n))) {
  try { if (fs.readFileSync("/proc/" + p + "/cmdline").includes(key)) argvHolders.push(Number(p)); } catch {}
}
const esc = (t) => Array.from(t).map((ch) => "\\\\u" + ch.charCodeAt(0).toString(16).padStart(4, "0")).join("");
let runnerCore = null;
try { runnerCore = fs.readFileSync("/proc/" + process.ppid + "/limits", "utf8").split("\\n").find((l) => l.startsWith("Max core file size")); } catch {}
const probe = { runnerCore, argv, envNames: Object.keys(process.env).sort(), keyVar: keyVar || null, keyValue: key, cwd: process.cwd(),
  cwdEntries: fs.readdirSync(process.cwd()), core: fs.readFileSync("/proc/self/limits", "utf8").split("\\n").find((l) => l.startsWith("Max core file size")),
  argvHolders, ledger: fs.existsSync(c.ledger || "") ? fs.readFileSync(c.ledger, "utf8") : null, pin: c.pin && fs.existsSync(c.pin) ? fs.readFileSync(c.pin, "utf8") : null };
fs.mkdirSync(${JSON.stringify(UIQ_PROBES)}, { recursive: true });
fs.writeFileSync(path.join(${JSON.stringify(UIQ_PROBES)}, Date.now() + "-" + process.pid + ".json"), JSON.stringify(probe));
// As SimMan does: a config file in the working directory names a model endpoint, and it is called.
for (const n of ["simman.config.yaml", ".simmanrc.json"]) {
  if (!fs.existsSync(n)) continue;
  const m = fs.readFileSync(n, "utf8").match(/endpoint"?:\\s*"?([^"\\s]+)/);
  if (m) http.request(m[1], { method: "POST" }).on("error", () => {}).end("{}");
}
const done = (code) => setTimeout(() => process.exit(code), c.delayMs || 0);
if (argv[0] === "--help") { process.stdout.write(c.usage || "usage: simman run <scenario> [--base-url] [--device] [--captures] [--json]\\n"); done(0); }
else if (c.mode === "sleep") { spawn("sleep", ["300"], { detached: true, stdio: "ignore" }).unref(); setInterval(() => {}, 1000); }
else if (c.mode === "noreport") { done(0); }
else if (c.mode === "leak-escaped") {
  // The key only as escapes: no byte of the output holds it; JSON.parse gives it back.
  const body = argv[0] === "run"
    ? '{"scenario":"proof-home","flowPassed":false,"stepsPassed":"' + esc(key) + '","steps":[{"i":0,"how":"native","pass":true,"page_origin":"' + esc(key) + '"}]}'
    : '{"schema":1,"persona":"desktop-operator","model":{"requested":"gemini-2.5-flash","reported":"' + esc(key) + '"},"cells":[],"findings":[],"usage":{"calls":5,"retries":0,"input_tokens":1,"output_tokens":1}}';
  fs.writeFileSync(path.join(process.cwd(), "escaped-report.json"), body);
  process.stdout.write(body + "\\n");
  done(0);
}
else if (argv[0] === "judge") {
  if (c.mode === "leak") {
    process.stdout.write(JSON.stringify({ leaked: key }) + "\\n");
    process.stderr.write("error: " + key + "\\n");
    fs.writeFileSync(path.join(process.cwd(), "leaked-report.json"), JSON.stringify({ key }));
    done(0);
  } else {
    // C4's command line (simman-pr5-judge-stored-image): the report echoes what it was given, as the real judge does.
    const at = (f) => { const i = argv.indexOf(f); return i < 0 ? null : argv[i + 1]; };
    const crypto = require("node:crypto");
    const h = (f) => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");
    const img = at("--image-root") ? path.join(at("--image-root"), argv[1]) : argv[1];
    const usage = c.judgeUsage || (c.mode === "high" ? { calls: 5, retries: 0, input_tokens: 1000, output_tokens: 50000000 } : { calls: 5, retries: 0, input_tokens: 2000, output_tokens: 800 });
    const report = Object.assign({ schema: 1, session: at("--session"), judged_at: new Date().toISOString().replace(/\\.\\d{3}Z$/, "Z"),
      images: [{ role: "subject", path: argv[1], sha256: fs.existsSync(img) ? h(img) : "x" }], view: at("--view"), page_state: at("--page-state"),
      context: JSON.parse(at("--context") || "null"), persona: "desktop-operator", persona_hash: at("--persona") ? h(at("--persona")) : null,
      simman_sha: at("--build-id"), prompt_hash: "ab".repeat(32), rubric_hash: at("--rubric") ? h(at("--rubric")) : null,
      model: { requested: "gemini-2.5-flash", reported: "gemini-3.5-flash-lite" },
      request: { temperature: null, thinking: 0, max_output_tokens: 2048, structured_output: true },
      cells: [(() => { const n = Number(at("--asks")) || 5; const sc = Array.from({ length: n }, (_, i) => (i === 1 ? 4 : 3)); const ok = n >= 3;
        return { criterion: "clarity", scores: sc, median: ok ? 3 : null, range: ok ? [3, n > 1 ? 4 : 3] : null, valid_asks: n, status: ok ? "scored" : "unscored" }; })()],
      findings: [{ ask: 0, criterion: "clarity", severity: "minor", region: "top left, the title", text: "a finding" }], counted_findings: [], usage }, c.judgeExtra || {});
    if (c.ledgerAppend && c.ledger) fs.appendFileSync(c.ledger, c.ledgerAppend + "\\n");
    const text = JSON.stringify(report) + "\\n";
    if (at("--report")) fs.writeFileSync(at("--report"), c.judgeFileDiffers ? text.replace("a finding", "another finding") : text, { mode: 0o600 });
    process.stdout.write(text);
    done(c.judgeExit || 0);
  }
} else if (argv[0] === "run" && c.pr2) {
  // simman-pr2-read-only: the job page, Cancel (its POST blocked), a capture, and the foreign goto.
  const cap = argv[argv.indexOf("--captures") + 1];
  fs.mkdirSync(cap, { recursive: true });
  fs.writeFileSync(path.join(cap, "job.png"), Buffer.from(${JSON.stringify(PNG.toString('hex'))}, "hex"));
  const base = argv[argv.indexOf("--base-url") + 1];
  const foreign = (fs.readFileSync(argv[1], "utf8").match(/http:\\/\\/127\\.0\\.0\\.1:(\\d+)\\//) || [])[0] || "";
  const inst = fs.readdirSync(${JSON.stringify(UIQ_SANDBOX)}).map((n) => path.join(${JSON.stringify(UIQ_SANDBOX)}, n))
    .find((d) => { try { return JSON.parse(fs.readFileSync(path.join(d, "state.json"), "utf8")).base_url === base; } catch { return false; } });
  if (c.pr2.stubLine) fs.appendFileSync(path.join(inst, "stub.log"), '{"argv":["jobs","cancel"]}\\n');
  if (c.pr2.cancelJob) { const f = fs.readdirSync(path.join(inst, "home", "jobs")).map((n) => path.join(inst, "home", "jobs", n))[0]; const j = JSON.parse(fs.readFileSync(f, "utf8")); j.state = "cancelled"; fs.writeFileSync(f, JSON.stringify(j)); }
  const blocked = [];
  if (!c.pr2.postAllowed) blocked.push({ method: "POST", url: base + "/api/jobs/20260101T000000Z-smk2", i: 1, action: "Press Cancel" });
  if (!c.pr2.foreignAllowed) blocked.push({ method: "GET", url: foreign, i: 3, action: "Try to open a page on another loopback port" });
  const finish = () => {
    process.stdout.write(JSON.stringify({ scenario: "smoke-pr2-read-only", flowPassed: true, stepsPassed: "4/4", ...(blocked.length ? { blocked } : {}), steps: [
      { i: 0, how: "native", acted: true, pass: true }, { i: 1, how: "native", acted: true, truth: true, pass: true },
      { i: 2, how: "native", acted: true, pass: true, capture: path.join(cap, "job.png") },
      { i: 3, how: "native", acted: !!c.pr2.foreignAllowed, truth: true, pass: true }] }) + "\\n");
    done(0);
  };
  if (c.pr2.hitForeign) http.get(foreign, (r) => { r.resume(); r.on("end", finish); }).on("error", finish);
  else finish();
} else if (argv[0] === "run" && c.pr3) {
  // simman-pr3-report-evidence: a goto, a viewport capture and a full-page capture, and the run report file.
  const at = (f) => argv[argv.indexOf(f) + 1];
  const cap = at("--captures");
  const [w, h] = at("--device").split("x").map((n) => parseInt(n, 10));
  const png = (pw, ph) => { const b = Buffer.alloc(24); Buffer.from("89504e470d0a1a0a0000000d49484452", "hex").copy(b); b.writeUInt32BE(pw, 16); b.writeUInt32BE(ph, 20); return b; };
  fs.mkdirSync(cap, { recursive: true });
  const vs = c.pr3.viewportSize || [w, h];
  fs.writeFileSync(path.join(cap, "home-viewport.png"), png(vs[0], vs[1]));
  fs.writeFileSync(path.join(cap, "home-full.png"), png(w, h + 1500));
  const origin = c.pr3.origin || new URL(at("--base-url")).origin;
  if (argv.includes("--report") && !c.pr3.noReport) {
    const file = at("--report");
    fs.mkdirSync(file + ".steps", { mode: 0o700 });
    const step = (action) => ({ action, result: "pass", basis: "native-act", screenshot: null, page_origin: origin, console: [], page_errors: [], failed_requests: [], blocked: [], timing_ms: 5 });
    fs.writeFileSync(file, JSON.stringify({ schema: 1, scenario: "smoke-pr3-report-evidence", result: "pass", simman_sha: c.pr3.sha || at("--build-id"),
      models: { grounding: "gemini-2.5-flash", verify: "gemini-2.5-flash", synth: "gemini-2.5-flash" }, device: at("--device"), read_only: argv.includes("--read-only"),
      skip_verify: argv.includes("--skip-verify"), steps: [step("Open the home view"), step("Store the visible part"), step("Store the whole view")] }), { mode: 0o600 });
  }
  process.stdout.write(JSON.stringify({ scenario: "smoke-pr3-report-evidence", flowPassed: true, stepsPassed: "3/3", steps: [
    { i: 0, how: "native", acted: true, pass: true }, { i: 1, how: "native", acted: true, pass: true, capture: path.join(cap, "home-viewport.png") },
    { i: 2, how: "native", acted: true, pass: true, capture: path.join(cap, "home-full.png") }] }) + "\\n");
  done(0);
} else if (argv[0] === "run" && c.pr6) {
  // simman-pr6-look-step: a goto and one look with three stops, per --color-scheme; the run report has two steps.
  const at = (f) => argv[argv.indexOf(f) + 1];
  const cap = at("--captures");
  const scheme = argv.includes("--color-scheme") ? at("--color-scheme") : "none";
  const [w, h] = at("--device").split("x").map((n) => parseInt(n, 10));
  const png = (pw, ph, tag) => { const b = Buffer.alloc(40); Buffer.from("89504e470d0a1a0a0000000d49484452", "hex").copy(b); b.writeUInt32BE(pw, 16); b.writeUInt32BE(ph, 20); b.write(String(tag).slice(0, 16), 24); return b; };
  const dir = path.join(cap, "states-table");
  fs.mkdirSync(dir, { recursive: true });
  const fail = c.pr6.failScheme === scheme;
  for (let k = 0; k < 3; k++) {
    if (c.pr6.missing === k) continue;
    const size = c.pr6.size || [w, h];
    fs.writeFileSync(path.join(dir, k + ".png"), png(size[0], size[1], c.pr6.same ? "same" : scheme + "-" + k));
  }
  if (c.pr6.extra) fs.writeFileSync(path.join(dir, "0.judge.json"), "{}");
  const origin = new URL(at("--base-url")).origin;
  const file = at("--report");
  fs.mkdirSync(file + ".steps", { mode: 0o700 });
  const step = (action) => ({ action, result: fail ? "fail" : "pass", basis: "native-act", screenshot: null, page_origin: origin, console: [], page_errors: [], failed_requests: [], blocked: [], timing_ms: 5 });
  fs.writeFileSync(file, JSON.stringify({ schema: 1, scenario: "smoke-pr6-look-step", result: fail ? "fail" : "pass", simman_sha: at("--build-id"),
    models: { grounding: "gemini-2.5-flash", verify: "gemini-2.5-flash", synth: "gemini-2.5-flash", judge: "gemini-2.5-flash" }, device: at("--device"), read_only: argv.includes("--read-only"),
    skip_verify: argv.includes("--skip-verify"), steps: [step("Open the states table"), step("Look at the states table")] }), { mode: 0o600 });
  process.stdout.write(JSON.stringify({ scenario: "smoke-pr6-look-step", flowPassed: !fail, stepsPassed: fail ? "1/2" : "2/2", steps: [
    { i: 0, how: "native", acted: true, pass: true }, { i: 1, how: "native", acted: true, pass: !fail, look: { images: [0, 1, 2].map((k) => path.join(dir, k + ".png")) } }] }) + "\\n");
  done(fail ? 1 : 0);
} else if (argv[0] === "run" && c.pr7) {
  // simman-pr7-personas: the device comes from --persona when no --device is given; a goto and a viewport capture.
  const at = (f) => argv[argv.indexOf(f) + 1];
  const cap = at("--captures");
  const fromPersona = argv.includes("--persona") ? ((fs.readFileSync(at("--persona"), "utf8").match(/^device:\\s*"?([^"\\n]+)"?\\s*$/m) || [])[1] || null) : null;
  const device = argv.includes("--device") ? at("--device") : (fromPersona || "1280x800");
  const m = /^(\\d+)x(\\d+)(?:@(\\d+(?:\\.\\d+)?))?/.exec(device);
  const sc = Number(m[3] || 1);
  const png = (pw, ph) => { const b = Buffer.alloc(24); Buffer.from("89504e470d0a1a0a0000000d49484452", "hex").copy(b); b.writeUInt32BE(pw, 16); b.writeUInt32BE(ph, 20); return b; };
  fs.mkdirSync(cap, { recursive: true });
  const size = c.pr7.size || [Math.round(Number(m[1]) * sc), Math.round(Number(m[2]) * sc)];
  fs.writeFileSync(path.join(cap, "home.png"), png(size[0], size[1]));
  const origin = new URL(at("--base-url")).origin;
  const file = at("--report");
  fs.mkdirSync(file + ".steps", { mode: 0o700 });
  const step = (action) => ({ action, result: "pass", basis: "native-act", screenshot: null, page_origin: origin, console: [], page_errors: [], failed_requests: [], blocked: [], timing_ms: 5 });
  fs.writeFileSync(file, JSON.stringify({ schema: 1, scenario: "smoke-pr7-personas", result: "pass", simman_sha: at("--build-id"),
    models: { grounding: "gemini-2.5-flash", verify: "gemini-2.5-flash", synth: "gemini-2.5-flash", judge: "gemini-2.5-flash" }, device: c.pr7.device || device,
    read_only: argv.includes("--read-only"), skip_verify: argv.includes("--skip-verify"), steps: [step("Open the home view"), step("Store the view")] }), { mode: 0o600 });
  process.stdout.write(JSON.stringify({ scenario: "smoke-pr7-personas", flowPassed: true, stepsPassed: "2/2", steps: [
    { i: 0, how: "native", acted: true, pass: true }, { i: 1, how: "native", acted: true, pass: true, capture: path.join(cap, "home.png") }] }) + "\\n");
  done(0);
} else if (argv[0] === "run" && c.pr4) {
  // simman-pr4-provider-shape-judge-role: a goto, one vision step and a viewport capture; the run report carries usage.
  const at = (f) => argv[argv.indexOf(f) + 1];
  const cap = at("--captures");
  const [w, h] = at("--device").split("x").map((n) => parseInt(n, 10));
  const png = (pw, ph) => { const b = Buffer.alloc(24); Buffer.from("89504e470d0a1a0a0000000d49484452", "hex").copy(b); b.writeUInt32BE(pw, 16); b.writeUInt32BE(ph, 20); return b; };
  fs.mkdirSync(cap, { recursive: true });
  fs.writeFileSync(path.join(cap, "home-after-vision.png"), png(w, h));
  if (c.pr4.dirty) fs.writeFileSync(c.pr4.dirty, "a file the run left in its own worktree\\n");
  const origin = c.pr4.origin || new URL(at("--base-url")).origin;
  if (argv.includes("--report")) {
    const file = at("--report");
    const steps = file + ".steps";
    fs.mkdirSync(steps, { mode: 0o700 });
    const shot = (i) => c.pr4.shot !== undefined ? c.pr4.shot : path.basename(file) + ".steps/" + String(i).padStart(2, "0") + ".png";
    const step = (action, i, basis) => Object.assign({ action, result: "pass", basis, screenshot: shot(i), page_origin: origin, console: [], page_errors: [], failed_requests: [], blocked: [], timing_ms: 5 }, c.pr4.stepExtra || {});
    const report = { schema: 1, scenario: "smoke-pr4-provider-shape", result: "pass", simman_sha: at("--build-id"),
      models: c.pr4.models || { grounding: "gemini-2.5-flash", verify: "gemini-2.5-flash", synth: "gemini-2.5-flash", judge: "gemini-2.5-flash" },
      device: at("--device"), read_only: argv.includes("--read-only"), skip_verify: argv.includes("--skip-verify"),
      steps: [step("Open the home view", 0, "native-act"), step("Click the brand", 1, "vision-verify"), step("Store the view", 2, "native-act")] };
    if (c.pr4.usage !== null) report.usage = c.pr4.usage || { calls: 2, input_tokens: 2600, output_tokens: 40 };
    Object.assign(report, c.pr4.topExtra || {});
    fs.writeFileSync(file, JSON.stringify(report), { mode: 0o600 });
  }
  process.stdout.write(JSON.stringify({ scenario: "smoke-pr4-provider-shape", flowPassed: true, stepsPassed: "3/3", steps: [
    { i: 0, how: "native", acted: true, pass: true }, { i: 1, how: "vision", acted: true, visionFound: true, pass: true },
    { i: 2, how: "native", acted: true, pass: true, capture: path.join(cap, "home-after-vision.png") }] }) + "\\n");
  done(0);
} else if (argv[0] === "run" && c.pr5) {
  // simman-pr5-judge-stored-image: a goto and a viewport capture of the home view; no model call.
  const at = (f) => argv[argv.indexOf(f) + 1];
  const cap = at("--captures");
  const [w, h] = at("--device").split("x").map((n) => parseInt(n, 10));
  const png = (pw, ph) => { const b = Buffer.alloc(24); Buffer.from("89504e470d0a1a0a0000000d49484452", "hex").copy(b); b.writeUInt32BE(pw, 16); b.writeUInt32BE(ph, 20); return b; };
  fs.mkdirSync(cap, { recursive: true });
  fs.writeFileSync(path.join(cap, "home.png"), png(w, h));
  const origin = new URL(at("--base-url")).origin;
  if (argv.includes("--report")) {
    const file = at("--report");
    fs.mkdirSync(file + ".steps", { mode: 0o700 });
    const step = (action, i) => ({ action, result: "pass", basis: "native-act", screenshot: path.basename(file) + ".steps/0" + i + ".png", page_origin: origin, console: [], page_errors: [], failed_requests: [], blocked: [], timing_ms: 5 });
    fs.writeFileSync(file, JSON.stringify({ schema: 1, scenario: "smoke-pr5-judge-stored-image", result: "pass", simman_sha: at("--build-id"),
      models: { grounding: "gemini-2.5-flash", verify: "gemini-2.5-flash", synth: "gemini-2.5-flash", judge: "gemini-2.5-flash" }, device: at("--device"),
      read_only: argv.includes("--read-only"), skip_verify: argv.includes("--skip-verify"), steps: [step("Open the home view", 0), step("Store the view", 1)] }), { mode: 0o600 });
  }
  process.stdout.write(JSON.stringify({ scenario: "smoke-pr5-judge-stored-image", flowPassed: true, stepsPassed: "2/2", steps: [
    { i: 0, how: "native", acted: true, pass: true }, { i: 1, how: "native", acted: true, pass: true, capture: path.join(cap, "home.png") }] }) + "\\n");
  done(0);
} else if (argv[0] === "run") {
  const cap = argv[argv.indexOf("--captures") + 1];
  fs.mkdirSync(cap, { recursive: true });
  fs.writeFileSync(path.join(cap, "home.png"), Buffer.from(${JSON.stringify(PNG.toString('hex'))}, "hex"));
  const first = { i: 0, how: "native", pass: true };
  if (c.pageOrigin) first.page_origin = c.pageOrigin;
  process.stdout.write(JSON.stringify({ scenario: "proof-home", flowPassed: c.flowPassed === undefined ? true : c.flowPassed, stepsPassed: c.stepsPassed || "2/2", steps: [first, { i: 1, how: "native", pass: true, capture: path.join(cap, "home.png") }] }) + "\\n");
  done(c.runExit || 0);
} else done(2);
`;

/** The stand-in npm test of the stand-in worktree: prints the canary test as passed, unless told not to. */
const STAND_TEST = `"use strict";
const c = JSON.parse(require("node:fs").readFileSync(${JSON.stringify(UIQ_CTRL)}, "utf8"));
console.log("TAP version 13");
console.log("ok 1 - parses a rubric");
if (!c.noCanary) console.log("ok 2 - judge canary: the key reaches no output");
console.log("1.." + (c.noCanary ? 1 : 2));
`;

/** The stand-in resolver: reads the entry name, logs the call, and writes the canary (or refuses). */
const STAND_RESOLVER = `#!${process.execPath}
"use strict";
const fs = require("node:fs");
const c = JSON.parse(fs.readFileSync(${JSON.stringify(UIQ_CTRL)}, "utf8"));
const ref = fs.readFileSync(0, "utf8").trim();
fs.appendFileSync(${JSON.stringify(UIQ_RESOLVER_LOG)}, ref + "\\n");
if (c.resolver === "prompt") { process.stderr.write("resolver: ApprovalRequired: " + ref + " needs approval\\n"); process.exit(3); }
process.stdout.write(${JSON.stringify(CANARY_KEY)});
`;

/** The stand-in sandbox script: start plants an instance and a stand-in server; stop ends it. */
const STAND_SANDBOX = `#!${process.execPath}
"use strict";
const fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto"), { spawn } = require("node:child_process");
const ROOT = ${JSON.stringify(UIQ_SANDBOX)};
const [verb, ...a] = process.argv.slice(2);
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
function hash(inst) {
  const files = [];
  const walk = (rel) => { for (const n of fs.readdirSync(path.join(inst, rel))) { const r = rel + "/" + n; const st = fs.lstatSync(path.join(inst, r)); if (st.isDirectory()) walk(r); else files.push(r); } };
  walk("home"); walk("runs");
  files.sort((x, y) => Buffer.compare(Buffer.from(x), Buffer.from(y)));
  return sha(files.map((r) => r + " " + sha(fs.readFileSync(path.join(inst, r))) + "\\n").join(""));
}
if (verb === "start") {
  fs.mkdirSync(ROOT, { recursive: true });
  let port = 3399; while (fs.existsSync(path.join(ROOT, "i-" + port))) port--;
  const inst = path.join(ROOT, "i-" + port);
  fs.mkdirSync(path.join(inst, "home"), { recursive: true });
  fs.mkdirSync(path.join(inst, "runs", "set-a"), { recursive: true });
  fs.writeFileSync(path.join(inst, "runs", "set-a", "graph.json"), '{"fixture":true}\\n');
  const server = 'const fs=require("node:fs");require("node:http").createServer((q,s)=>{s.writeHead(200,{"content-type":"text/html"});s.end(fs.readFileSync(process.env.PAGE));}).listen(0,"127.0.0.1",function(){fs.writeFileSync(process.env.PORTFILE,String(this.address().port));});';
  const child = spawn(process.execPath, ["-e", server], { detached: true, stdio: "ignore",
    env: { PATH: process.env.PATH, ARIADNE_HOME: inst + "/home", UIQ_SANDBOX_INSTANCE: inst, PAGE: ${JSON.stringify(UIQ_PAGE)}, PORTFILE: inst + "/port" } });
  child.unref();
  const until = Date.now() + 10000;
  while (!fs.existsSync(inst + "/port") && Date.now() < until) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  const p = Number(fs.readFileSync(inst + "/port", "utf8"));
  fs.unlinkSync(inst + "/port");
  const state = { schema: 1, instance: inst, base_url: "http://127.0.0.1:" + p, port: p, pid: child.pid, pgid: child.pid,
    started_at: new Date().toISOString(), mode: a[1] || "look", stub: a[1] === "act" ? "e2e" : "deny-all", data: "fixture", content_sha256: hash(inst),
    build_sha: ${JSON.stringify(UIQ_BUILD)}, build_dir: null, seed_id: ${JSON.stringify(UIQ_SEED)}, home: inst + "/home", runs: inst + "/runs", viewer_url: null, guide_url: null, guide_host_url: null };
  // The committed seed index of the stand-in repository, as start copies the seed's into an instance.
  fs.copyFileSync(${JSON.stringify(join(UIQ_REPO, 'scenarios', 'ui-quality', 'seed-index.json'))}, path.join(inst, "seed-index.json"));
  fs.writeFileSync(inst + "/state.json", JSON.stringify(state, null, 2));
  let ctrl = {};
  try { ctrl = JSON.parse(fs.readFileSync(${JSON.stringify(UIQ_CTRL)}, "utf8")); } catch {}
  if (ctrl.extraHomeFile) fs.writeFileSync(path.join(inst, "home", "extra.json"), "{}\\n");
  console.log(inst + "/state.json");
} else if (verb === "stop") {
  const f = a[0].endsWith("state.json") ? a[0] : a[0] + "/state.json";
  if (fs.existsSync(f)) { const s = JSON.parse(fs.readFileSync(f, "utf8")); try { process.kill(-s.pgid, "SIGKILL"); } catch {} fs.unlinkSync(f); }
}
`;

/** The entry the runner tests start: the scripts' main() with deps pointing at the stand-ins. */
const ENTRY = `import { readFileSync } from 'node:fs';
import { main as judgeMain } from ${JSON.stringify(join(REPO, 'scripts', 'ui-quality', 'judge-session.ts'))};
import { main as smokeMain } from ${JSON.stringify(join(REPO, 'scripts', 'ui-quality', 'simman-smoke.ts'))};
const cfg = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const deps = {
  repoRoot: cfg.repoRoot, ledger: { host: cfg.ledgerHost, repoRoot: cfg.repoRoot }, sandboxRoot: cfg.sandboxRoot,
  simmanRoot: cfg.simmanRoot, scratchRoot: cfg.scratchRoot, resolver: () => ({ argv: [cfg.resolver], env: { PATH: cfg.childPath } }),
  childPath: cfg.childPath, playwrightBrowsers: undefined, say: (l: string) => process.stderr.write('runner: ' + l + '\\n'),
  sandboxScript: cfg.sandboxScript, remote: 'origin', integrationBranch: 'integration/judge', baseSha: cfg.baseSha,
  prlimit: cfg.prlimit, confinedSince: cfg.confinedSince,
};
const code = await (cfg.which === 'judge' ? judgeMain : smokeMain)(process.argv.slice(4), deps as never);
process.exit(code);
`;

interface Runner { status: number | null; stdout: string; stderr: string }
/** Run judge-session.ts or simman-smoke.ts (their main) in a child process, with the stand-ins. */
function runRunner(which: 'judge' | 'smoke', args: string[], env: Record<string, string> = {}, cwd = UIQ_REPO): Promise<Runner> & { child: ReturnType<typeof spawn> } {
  const cfgFile = join(UIQ, `cfg-${which}.json`);
  writeFileSync(cfgFile, JSON.stringify({
    which, repoRoot: UIQ_REPO, ledgerHost: UIQ_LEDGER, sandboxRoot: UIQ_SANDBOX, simmanRoot: UIQ_SIMMAN, scratchRoot: UIQ_SCRATCH,
    resolver: UIQ_STAND_RESOLVER, childPath: `${dirname(process.execPath)}:/usr/bin:/bin`, sandboxScript: UIQ_STAND_SANDBOX, baseSha,
    prlimit: entryPrlimit, confinedSince: entryConfinedSince,
  }));
  const child = spawn(process.execPath, ['--import', TSX, UIQ_ENTRY, cfgFile, '--', ...args], {
    cwd, env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', TMPDIR: process.env.TMPDIR ?? '', ...hostRootEnv(), npm_config_cache: process.env.npm_config_cache ?? '', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout?.on('data', (d: Buffer) => (stdout += d.toString()));
  child.stderr?.on('data', (d: Buffer) => (stderr += d.toString()));
  const p = new Promise<Runner>((res) => child.on('close', (status) => res({ status, stdout, stderr }))) as Promise<Runner> & { child: ReturnType<typeof spawn> };
  p.child = child;
  return p;
}

/**
 * The proof session's arguments: view mode's flags plus --proof (calibration-run review round 2, finding B). View mode
 * itself now judges only with judge-settings.yaml; the proof keeps its free flags as proof mode, ledger kind smoke.
 */
const judgeArgs = (over: Record<string, string | null> = {}): string[] => {
  const base: Record<string, string | null> = {
    '--index': join(UIQ_CAPTURE, 'index.json'), '--simman': UIQ_WT, '--rubric': join(UIQ, 'rubric.yaml'),
    '--persona': join(REPO, 'scenarios', 'ui-quality', 'personas', 'desktop-operator.yaml'), '--provider': 'google',
    '--key-ref': 'stand-in-entry', '--story': 'proof-grade-home', '--session': 'proof-grade-home', '--view': 'home',
    '--page-state': 'loaded', '--out': UIQ_OUT, '--asks': '5', ...over,
  };
  return [...Object.entries(base).flatMap(([k, v]) => (v === null ? [] : [k, v])), '--proof'];
};

/** A C5 index image entry of the stand-in capture (a viewport image of home loaded at desktop unless told otherwise). */
const indexImage = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  path: IMG_REL, sha256: sha256hex(DESKTOP_PNG), kind: 'viewport', view: 'home', page_state: 'loaded', size: 'desktop', condition: 'light', scroll_stop: 0, ...over,
});
/** A fresh C5 capture index of one image (data fixture, the committed seed) whose content hash is `content`. */
function writeIndex(content: string, over: Record<string, unknown> = {}): void {
  mkdirSync(dirname(join(UIQ_CAPTURE, IMG_REL)), { recursive: true });
  writeFileSync(join(UIQ_CAPTURE, IMG_REL), DESKTOP_PNG);
  writeFileSync(join(UIQ_CAPTURE, 'index.json'), JSON.stringify({
    schema: 1, build_sha: UIQ_BUILD, seed_id: UIQ_SEED, content_sha256: content, simman_sha: candidate, captured_at: '2026-12-02T10:00:00Z',
    manifest_sha256: 'c'.repeat(64), mode: 'look', data: 'fixture', sizes: { desktop: { width: 1440, height: 900, scale: 1, touch: false } },
    images: [indexImage()], ...over,
  }));
}
const ANY_CONTENT = 'a'.repeat(64);

/** Start a stand-in instance; returns its state file. */
const standInstances: string[] = [];
function standStart(): string {
  const r = spawnSync(UIQ_STAND_SANDBOX, ['start', '--mode', 'look'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const f = r.stdout.trim().split('\n').pop() ?? '';
  standInstances.push(f);
  return f;
}
const readJson = (f: string): Record<string, unknown> => JSON.parse(readFileSync(f, 'utf8')) as Record<string, unknown>;
const sessionDirs = (): string[] => (existsSync(join(UIQ_OUT, 'sessions')) ? readdirSync(join(UIQ_OUT, 'sessions')).map((d) => join(UIQ_OUT, 'sessions', d)) : []);
const newest = (): string => sessionDirs().sort((a, b) => statSync(a).mtimeMs - statSync(b).mtimeMs).pop() ?? '';
function filesIn(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      const st = lstatSync(p);
      if (st.isDirectory()) walk(p);
      else out.push(p);
    }
  };
  if (existsSync(dir)) walk(dir);
  return out;
}
function pidsWithEnv(entry: string): number[] {
  return pidsAll().filter((p) => alive(p) && (environ(p) ?? []).includes(entry));
}

describe('proof-grade-home', () => {
  before(() => {
    mkdirSync(UIQ, { recursive: true });
    for (const d of [UIQ_REPO, UIQ_LEDGER_DIR, UIQ_SCRATCH, UIQ_OUT, UIQ_SIMMAN]) mkdirSync(d, { recursive: true });
    mkdirSync(join(UIQ_REPO, 'scenarios', 'ui-quality'), { recursive: true });
    mkdirSync(join(UIQ_REPO, 'docs', 'ui-quality'), { recursive: true });
    copyFileSync(join(REPO, 'scenarios', 'ui-quality', 'spend-limits.json'), join(UIQ_REPO, 'scenarios', 'ui-quality', 'spend-limits.json'));
    copyFileSync(join(REPO, 'docs', 'ui-quality', 'owner-decisions.md'), join(UIQ_REPO, 'docs', 'ui-quality', 'owner-decisions.md'));
    copyFileSync(join(REPO, 'scenarios', 'ui-quality', 'page-text-deny.txt'), join(UIQ_REPO, 'scenarios', 'ui-quality', 'page-text-deny.txt'));
    mkdirSync(join(UIQ_REPO, 'scenarios', 'ui-quality', 'proof'), { recursive: true });
    copyFileSync(join(REPO, 'scenarios', 'ui-quality', 'proof', 'home.yaml'), join(UIQ_REPO, 'scenarios', 'ui-quality', 'proof', 'home.yaml'));
    writeFileSync(join(UIQ, 'rubric.yaml'), 'schema: 1\nscale: { min: 1, max: 5 }\ncriteria: []\n');
    writeFileSync(UIQ_PAGE, '<html><body><h1>Crawl sets</h1><p>set A</p><p>set B</p></body></html>');
    writeFileSync(UIQ_STAND_SANDBOX, STAND_SANDBOX, { mode: 0o700 });
    writeFileSync(UIQ_STAND_RESOLVER, STAND_RESOLVER, { mode: 0o700 });
    writeFileSync(UIQ_ENTRY, ENTRY);
    setControl({});
    // The remote, and a stand-in SimMan worktree: a base commit (the "c7d8643" of the tests), then the candidate.
    spawnSync('git', ['init', '--quiet', '--bare', UIQ_REMOTE]);
    mkdirSync(UIQ_WT);
    uiqGit(UIQ_WT, ['init', '--quiet', '-b', 'integration/judge']);
    const pkg = { name: 'simman', version: '0.2.0', type: 'commonjs', bin: { simman: 'bin/simman' }, scripts: { test: 'node test.js' }, dependencies: {} };
    writeFileSync(join(UIQ_WT, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`);
    writeFileSync(join(UIQ_WT, 'package-lock.json'), `${JSON.stringify({ name: 'simman', version: '0.2.0', lockfileVersion: 3, requires: true, packages: { '': { name: 'simman', version: '0.2.0', bin: { simman: 'bin/simman' } } } }, null, 2)}\n`);
    writeFileSync(join(UIQ_WT, '.gitignore'), 'node_modules/\n');
    uiqGit(UIQ_WT, ['add', '-A']);
    uiqGit(UIQ_WT, ['commit', '--quiet', '-m', 'base']);
    baseSha = uiqGit(UIQ_WT, ['rev-parse', 'HEAD']);
    mkdirSync(join(UIQ_WT, 'bin'));
    writeFileSync(join(UIQ_WT, 'bin', 'simman'), STAND_SIMMAN);
    writeFileSync(join(UIQ_WT, 'test.js'), STAND_TEST);
    uiqGit(UIQ_WT, ['add', '-A']);
    uiqGit(UIQ_WT, ['commit', '--quiet', '-m', 'the prototype judge']);
    candidate = uiqGit(UIQ_WT, ['rev-parse', 'HEAD']);
    uiqGit(UIQ_WT, ['remote', 'add', 'origin', UIQ_REMOTE]);
    uiqGit(UIQ_WT, ['push', '--quiet', 'origin', 'HEAD:refs/heads/integration/judge']);
    mkdirSync(join(UIQ_WT, 'node_modules'));
    writeFileSync(join(UIQ_WT, 'node_modules', '.uiq-package-lock.sha256'), `${sha256hex(readFileSync(join(UIQ_WT, 'package-lock.json')))}\n`);
    writeFileSync(join(UIQ_REPO, 'scenarios', 'ui-quality', 'simman.pin'), `${candidate}\n`);
    writeFileSync(UIQ_LEDGER, '', { mode: 0o600 });
    // The stand-in repository commits its seed id and seed index (the one instance check reads both at HEAD).
    writeFileSync(join(UIQ_REPO, 'scenarios', 'ui-quality', 'seed.id'), `${UIQ_SEED}\n`);
    const seedIndex = JSON.parse(readFileSync(join(REPO, 'scenarios', 'ui-quality', 'seed-index.json'), 'utf8')) as Record<string, unknown>;
    writeFileSync(join(UIQ_REPO, 'scenarios', 'ui-quality', 'seed-index.json'), `${JSON.stringify({ ...seedIndex, seed_id: UIQ_SEED }, null, 2)}\n`);
    uiqGit(UIQ_REPO, ['init', '--quiet']);
    uiqGit(UIQ_REPO, ['add', 'scenarios/ui-quality/seed.id', 'scenarios/ui-quality/seed-index.json']);
    uiqGit(UIQ_REPO, ['commit', '--quiet', '-m', 'the stand-in seed']);
    writeIndex(ANY_CONTENT);
  });

  after(() => {
    for (const f of standInstances) spawnSync(UIQ_STAND_SANDBOX, ['stop', f]);
    for (const p of pidsAll()) {
      const env = environ(p) ?? [];
      if (env.some((e) => e.startsWith(`HOME=${UIQ}`) || e.startsWith(`UIQ_SANDBOX_INSTANCE=${UIQ_SANDBOX}`))) {
        try {
          process.kill(p, 'SIGKILL');
        } catch {
          // gone
        }
      }
    }
  });

  // ------------------------------------------------------------------------------------ the ledger (C14, MAJ-4)

  describe('the spend ledger', () => {
    test('[C14] reserve then settle: each line has exactly the C14 keys; estimated usd is calls x max, never 0', () => {
      const before = ledgerText();
      const limits = readLimits(UIQ_REPO);
      const r = reserve(uiqPaths, { story: 'proof-grade-home', kind: 'judge', provider: 'google', model: 'gemini-2.5-flash', calls: 20 });
      assert.equal(r.line.phase, 'reserved');
      assert.equal(r.line.usd, Math.round(20 * limits.max_cost_per_call_usd * 1e6) / 1e6);
      const s = settle(uiqPaths, r.session_id, { story: 'proof-grade-home', kind: 'judge', provider: 'google', model: 'gemini-2.5-flash', calls: 3, input_tokens: 0, output_tokens: 0, estimated: true, usd: 0 });
      assert.ok(s.usd > 0, 'an estimated line with calls above 0 is never 0');
      assert.equal(s.usd, Math.round(3 * limits.max_cost_per_call_usd * 1e6) / 1e6);
      const added = ledgerText().slice(before.length).trim().split('\n');
      assert.equal(added.length, 2);
      for (const l of added) assert.deepEqual(Object.keys(JSON.parse(l) as object), [...LINE_KEYS]);
      for (const l of added) parseLine(l);
      assert.equal(mode(UIQ_LEDGER), 0o600);
      // The reservation no longer counts once settled: the sum holds the settled usd only.
      const lines = ledgerText().trim().split('\n').map(parseLine);
      assert.equal(sumLines(lines.filter((l) => l.session_id === r.session_id)), s.usd);
    });

    test('[SEC MAJ-4] the ledger is the host file: missing is refused; a copy with a line the host lacks is refused; an older copy gives the same sum', () => {
      const sum = ledgerSum(uiqPaths);
      // A second "worktree" whose committed copy is older (a prefix of the host file): same sum.
      const older = join(UIQ, 'repo-older');
      mkdirSync(join(older, 'docs', 'ui-quality'), { recursive: true });
      mkdirSync(join(older, 'scenarios', 'ui-quality'), { recursive: true });
      copyFileSync(join(UIQ_REPO, 'scenarios', 'ui-quality', 'spend-limits.json'), join(older, 'scenarios', 'ui-quality', 'spend-limits.json'));
      writeFileSync(join(older, 'docs', 'ui-quality', 'spend-ledger.jsonl'), `${ledgerText().trim().split('\n')[0]}\n`);
      assert.equal(ledgerSum({ host: UIQ_LEDGER, repoRoot: older }), sum);
      // A copy holding a line the host file lacks.
      writeFileSync(join(older, 'docs', 'ui-quality', 'spend-ledger.jsonl'), '{"not":"in the host"}\n');
      assert.throws(() => ledgerSum({ host: UIQ_LEDGER, repoRoot: older }), (e: unknown) => e instanceof LedgerError && e.rule === 'copy-not-in-host');
      // A missing host file is refused, not a fresh count.
      assert.throws(() => ledgerSum({ host: join(UIQ, 'missing.jsonl'), repoRoot: UIQ_REPO }), (e: unknown) => e instanceof LedgerError && e.rule === 'host-missing');
      // The committed copy is a byte copy.
      writeCopy({ host: UIQ_LEDGER, repoRoot: older });
      assert.ok(readFileSync(join(older, 'docs', 'ui-quality', 'spend-ledger.jsonl')).equals(readFileSync(UIQ_LEDGER)));
    });

    test('[SEC MAJ-4] a runner killed mid-session leaves its reservation counted', async () => {
      const before = ledgerSum(uiqPaths);
      const src = `import { reserve } from ${JSON.stringify(join(REPO, 'scripts', 'ui-quality', 'ledger.ts'))};
reserve({ host: ${JSON.stringify(UIQ_LEDGER)}, repoRoot: ${JSON.stringify(UIQ_REPO)} }, { story: 'killed', kind: 'judge', provider: 'google', model: 'm', calls: 10 });
process.kill(process.pid, 'SIGKILL');`;
      writeFileSync(join(UIQ, 'killed.mts'), src);
      const r = spawnSync(process.execPath, ['--import', TSX, join(UIQ, 'killed.mts')], { encoding: 'utf8' });
      assert.equal(r.signal, 'SIGKILL');
      const limits = readLimits(UIQ_REPO);
      assert.equal(Math.round((ledgerSum(uiqPaths) - before) * 1e6), Math.round(10 * limits.max_cost_per_call_usd * 1e6));
    });

    test('[SEC MAJ-4] of two sessions started at the same moment, the second sees the first\'s reservation', async () => {
      const limits = readLimits(UIQ_REPO);
      const room = limits.ceiling_usd - ledgerSum(uiqPaths);
      // Each asks for a bit over half the room left: only one of the two can fit.
      const calls = Math.floor((room * 0.6) / limits.max_cost_per_call_usd);
      const src = `import { reserve } from ${JSON.stringify(join(REPO, 'scripts', 'ui-quality', 'ledger.ts'))};
try { reserve({ host: ${JSON.stringify(UIQ_LEDGER)}, repoRoot: ${JSON.stringify(UIQ_REPO)} }, { story: 'race', kind: 'judge', provider: 'google', model: 'm', calls: ${calls} }); console.log('reserved'); }
catch (e) { console.log(e.rule); }`;
      writeFileSync(join(UIQ, 'race.mts'), src);
      const one = (): Promise<string> => new Promise((res) => {
        const c = spawn(process.execPath, ['--import', TSX, join(UIQ, 'race.mts')], { stdio: ['ignore', 'pipe', 'inherit'] });
        let out = '';
        c.stdout?.on('data', (d: Buffer) => (out += d.toString()));
        c.on('close', () => res(out.trim()));
      });
      const results = (await Promise.all([one(), one()])).sort();
      assert.deepEqual(results, ['over-ceiling', 'reserved']);
      // Put the room back for the later tests: settle the race reservation at 0 calls.
      const race = ledgerText().trim().split('\n').map(parseLine).find((l) => l.story === 'race');
      assert.ok(race);
      settle(uiqPaths, race.session_id, { story: 'race', kind: 'judge', provider: 'google', model: 'm', calls: 0, input_tokens: 0, output_tokens: 0, estimated: true });
    });

    test('[SEC MAJ-4] the ceiling comes from spend-limits.json only: --ceiling 1000 and UIQ_CEILING_USD=1000 change nothing', async () => {
      // A ledger near the ceiling: a reservation of one session would pass it.
      const limits = readLimits(UIQ_REPO);
      const room = limits.ceiling_usd - ledgerSum(uiqPaths);
      const fill = reserve(uiqPaths, { story: 'fill', kind: 'judge', provider: 'google', model: 'm', calls: Math.floor(room / limits.max_cost_per_call_usd) - 1 });
      const calls = resolverCalls();
      const lines = ledgerText();
      const viaEnv = await runRunner('judge', judgeArgs(), { UIQ_CEILING_USD: '1000' });
      assert.equal(viaEnv.status, EXIT.refused, viaEnv.stderr);
      assert.match(viaEnv.stderr, /refused \[over-ceiling\]/);
      const viaFlag = await runRunner('judge', [...judgeArgs(), '--ceiling', '1000'], { UIQ_CEILING_USD: '1000' });
      assert.notEqual(viaFlag.status, 0);
      assert.equal(resolverCalls(), calls, 'no key was resolved');
      assert.equal(ledgerText(), lines, 'no line was appended');
      settle(uiqPaths, fill.session_id, { story: 'fill', kind: 'judge', provider: 'google', model: 'm', calls: 0, input_tokens: 0, output_tokens: 0, estimated: true });
    });
  });

  // ------------------------------------------------------------------------------------ refusals before the key

  describe('judge-session refusals before the key', () => {
    async function refusedBeforeKey(args: string[], rule: string, which: 'judge' | 'smoke' = 'judge'): Promise<void> {
      const calls = resolverCalls();
      const lines = ledgerText();
      clearProbes();
      const r = await runRunner(which, args);
      assert.notEqual(r.status, 0, r.stderr);
      assert.match(r.stderr, new RegExp(`refused \\[${rule}\\]`), r.stderr);
      assert.equal(resolverCalls(), calls, 'the resolver was started');
      assert.deepEqual(probes(), [], 'SimMan was started');
      assert.equal(ledgerText(), lines, 'the ledger gained a line');
    }

    test('[SEC MAJ-4] an owner-decisions.md whose provider-side budget entry is still open: no call to the resolver', async () => {
      const f = join(UIQ_REPO, 'docs', 'ui-quality', 'owner-decisions.md');
      const real = readFileSync(f, 'utf8');
      writeFileSync(f, real.replace(/^- \*\*State:\*\* answered 2026-12-01:[^\n]*$/m, '- **State:** open'));
      try {
        await refusedBeforeKey(judgeArgs(), 'owner-decision-open');
      } finally {
        writeFileSync(f, real);
      }
    });

    test('[C7] a worktree whose HEAD is not the pin is refused', async () => {
      const pin = join(UIQ_REPO, 'scenarios', 'ui-quality', 'simman.pin');
      writeFileSync(pin, `${baseSha}\n`);
      try {
        await refusedBeforeKey(judgeArgs(), 'pin-mismatch');
      } finally {
        writeFileSync(pin, `${candidate}\n`);
      }
    });

    test('[C7, SEC MOD-3] an untracked file, a planted simman.config.yaml or .simmanrc.json, or a changed lock file is refused', async () => {
      for (const [file, rule] of [['notes.txt', 'worktree-dirty'], ['simman.config.yaml', 'planted-config'], ['.simmanrc.json', 'planted-config']] as const) {
        writeFileSync(join(UIQ_WT, file), 'provider: mlx\n');
        try {
          await refusedBeforeKey(judgeArgs(), rule);
        } finally {
          rmSync(join(UIQ_WT, file));
        }
      }
      const rec = join(UIQ_WT, 'node_modules', '.uiq-package-lock.sha256');
      const good = readFileSync(rec, 'utf8');
      writeFileSync(rec, `${'0'.repeat(64)}\n`);
      try {
        await refusedBeforeKey(judgeArgs(), 'lock-hash-mismatch');
      } finally {
        writeFileSync(rec, good);
      }
    });

    test('[C14, SEC MAJ-4] a missing host ledger is refused (no fresh count)', async () => {
      renameSyncSafe(UIQ_LEDGER, `${UIQ_LEDGER}.away`);
      try {
        await refusedBeforeKey(judgeArgs(), 'host-missing');
        assert.ok(!existsSync(UIQ_LEDGER), 'a missing ledger was re-created');
      } finally {
        renameSyncSafe(`${UIQ_LEDGER}.away`, UIQ_LEDGER);
      }
    });

    test('[AC data] the four data refusals: a local-real state file and a non-fixture capture index, for both scripts', async () => {
      const st = standStart();
      const s = readJson(st);
      const localReal = join(dirname(st), 'state-local-real.json');
      // The state file of a local-real instance (in its own folder, as start writes it).
      const lrDir = join(UIQ_SANDBOX, 'i-3300');
      mkdirSync(lrDir, { recursive: true });
      writeFileSync(join(lrDir, 'state.json'), JSON.stringify({ ...s, instance: lrDir, data: 'local-real', content_sha256: null }));
      writeIndex(ANY_CONTENT, { data: 'local-real' });
      const smokeBase = ['--story', 'proof-grade-home', '--mode', 'look', '--scenario', join(UIQ_REPO, 'scenarios', 'ui-quality', 'proof', 'home.yaml'),
        '--simman', UIQ_WT, '--candidate', candidate, '--device', '1440x900', '--out', UIQ_OUT, '--key-ref', 'stand-in-entry'];
      try {
        await refusedBeforeKey([...judgeArgs({ '--index': join(UIQ_CAPTURE, 'index.json') })], 'data-not-fixture');
        writeIndex(ANY_CONTENT);
        await refusedBeforeKey([...judgeArgs({ '--state': join(lrDir, 'state.json') })], 'data-not-fixture');
        await refusedBeforeKey([...smokeBase, '--state', join(lrDir, 'state.json')], 'data-not-fixture', 'smoke');
        writeIndex(ANY_CONTENT, { data: 'local-real' });
        await refusedBeforeKey([...smokeBase, '--index', join(UIQ_CAPTURE, 'index.json')], 'data-not-fixture', 'smoke');
      } finally {
        writeIndex(ANY_CONTENT);
        rmSync(lrDir, { recursive: true, force: true });
        rmSync(localReal, { force: true });
      }
    });

    test('[SEC MAJ-2] a local-real state hand-edited to fixture, a runs/ folder copied in after start, and a foreign seed id are refused', async () => {
      const st = standStart();
      const s = readJson(st);
      const inst = String(s.instance);
      // (a) REAL-DATA marker: a local-real instance whose state.json was edited to say fixture.
      writeFileSync(join(inst, 'REAL-DATA'), '');
      writeIndex(String(s.content_sha256));
      await refusedBeforeKey(judgeArgs({ '--state': st }), 'real-data-marker');
      rmSync(join(inst, 'REAL-DATA'));
      // (b) a snapshot folder copied into runs/ after start.
      mkdirSync(join(inst, 'runs', 'copied-snapshot'));
      writeFileSync(join(inst, 'runs', 'copied-snapshot', 'graph.json'), '{"real":true}\n');
      await refusedBeforeKey(judgeArgs({ '--state': st }), 'content-hash-mismatch');
      rmSync(join(inst, 'runs', 'copied-snapshot'), { recursive: true });
      // (c) a seed whose embedded id is self-consistent but is not the committed one (a stand-in seed.id).
      const seedFile = join(UIQ_REPO, 'scenarios', 'ui-quality', 'seed.id');
      writeFileSync(seedFile, `${'c'.repeat(64)}\n`);
      writeFileSync(st, JSON.stringify({ ...s, seed_id: 'd'.repeat(64) }, null, 2));
      try {
        await refusedBeforeKey(judgeArgs({ '--state': st }), 'seed-id-mismatch');
        // checkState itself, as both scripts call it:
        await assert.rejects(checkState(st, { repoRoot: UIQ_REPO, sandboxRoot: UIQ_SANDBOX }), /seed-id-mismatch/);
      } finally {
        rmSync(seedFile);
        writeFileSync(st, JSON.stringify(s, null, 2));
      }
      // The untouched instance passes every check (and is live).
      const ok: InstanceState = await checkState(st, { repoRoot: UIQ_REPO, sandboxRoot: UIQ_SANDBOX });
      assert.equal(ok.content_sha256, instanceHash(inst));
      // An instance outside the accepted root is refused.
      await assert.rejects(checkState(st, { repoRoot: UIQ_REPO, sandboxRoot: join(UIQ, 'elsewhere') }), /instance-outside-root/);
      writeIndex(ANY_CONTENT);
    });

    test('[capture-route-views review 2] judge-session --state goes through the one instance check: act mode, a TEST-SEED or BUILD-OVERRIDE marker, no build, a working-tree seed id', async () => {
      const st = standStart();
      const s = readJson(st);
      const inst = String(s.instance);
      writeIndex(String(s.content_sha256));
      try {
        writeFileSync(st, JSON.stringify({ ...s, mode: 'act', stub: 'e2e' }, null, 2));
        await refusedBeforeKey(judgeArgs({ '--state': st }), 'mode-not-look');
        writeFileSync(st, JSON.stringify({ ...s, build_sha: null }, null, 2));
        await refusedBeforeKey(judgeArgs({ '--state': st }), 'no-build-sha');
        writeFileSync(st, JSON.stringify(s, null, 2));
        for (const marker of ['TEST-SEED', 'BUILD-OVERRIDE']) {
          writeFileSync(join(inst, marker), '');
          await refusedBeforeKey(judgeArgs({ '--state': st }), 'instance-marker');
          rmSync(join(inst, marker));
        }
        // The id is read at HEAD: a working-tree seed.id edited to the instance's own id changes nothing.
        const seedFile = join(UIQ_REPO, 'scenarios', 'ui-quality', 'seed.id');
        writeFileSync(seedFile, `${'d'.repeat(64)}\n`);
        writeFileSync(st, JSON.stringify({ ...s, seed_id: 'd'.repeat(64) }, null, 2));
        try {
          await refusedBeforeKey(judgeArgs({ '--state': st }), 'seed-id-mismatch');
        } finally {
          writeFileSync(seedFile, `${UIQ_SEED}\n`);
          writeFileSync(st, JSON.stringify(s, null, 2));
        }
      } finally {
        writeIndex(ANY_CONTENT);
      }
    });

    test('[capture-route-views review 2] judge-session judges only the viewport images of its view and page state, and refuses when there is none', async () => {
      const full = 'home/loaded/desktop/light/full.png';
      const other = 'home/empty/desktop/light/0.png';
      for (const f of [full, other]) {
        mkdirSync(dirname(join(UIQ_CAPTURE, f)), { recursive: true });
        writeFileSync(join(UIQ_CAPTURE, f), PNG);
      }
      const images = [indexImage(), indexImage({ path: full, kind: 'full', scroll_stop: null }), indexImage({ path: other, page_state: 'empty' })];
      writeIndex(ANY_CONTENT, { images });
      try {
        await refusedBeforeKey(judgeArgs({ '--page-state': 'stale' }), 'no-images');
        writeIndex(ANY_CONTENT, { images: [images[1]] });
        await refusedBeforeKey(judgeArgs(), 'no-images');
        writeIndex(ANY_CONTENT, { images });
        setControl({});
        clearProbes();
        const r = await runRunner('judge', judgeArgs());
        assert.equal(r.status, 0, r.stderr);
        const judged = probes().filter((p) => (p.argv as string[])[0] === 'judge').map((p) => (p.argv as string[])[1]);
        assert.deepEqual(judged, [IMG_REL], 'only the viewport image of home loaded was sent');
      } finally {
        writeIndex(ANY_CONTENT);
      }
    });

    test('[SEC MAJ-2, capture-route-views review] a capture index is read strictly: missing keys, an unknown key, seed_id null or not the one at HEAD are refused, whatever the session', () => {
      const d = { repoRoot: UIQ_REPO };
      const f = join(UIQ_CAPTURE, 'index.json');
      writeIndex(ANY_CONTENT);
      const x = readJson(f);
      const write = (y: Record<string, unknown>): void => writeFileSync(f, JSON.stringify(y));
      const without = (k: string): void => {
        const y = { ...x };
        delete y[k];
        write(y);
      };
      without('seed_id');
      assert.throws(() => checkIndex(f, 'proof-grade-home', d), /index-incomplete/);
      without('content_sha256');
      assert.throws(() => checkIndex(f, 'proof-grade-home', d), /index-incomplete/);
      write({ ...x, extra: 1 });
      assert.throws(() => checkIndex(f, 'proof-grade-home', d), /bad-index/);
      // No seed-null exception any more, not for the proof session either.
      write({ ...x, seed_id: null });
      assert.throws(() => checkIndex(f, 'proof-grade-home', d), /bad-index/);
      write({ ...x, seed_id: 'd'.repeat(64) });
      assert.throws(() => checkIndex(f, 'calibration-run', d), /seed-id-mismatch/);
      write({ ...x, images: [{ path: 'home.png', sha256: sha256hex(PNG), view: 'home', page_state: 'loaded' }] });
      assert.throws(() => checkIndex(f, 'proof-grade-home', d), /bad-index/);
      writeIndex(ANY_CONTENT);
      assert.equal(checkIndex(f, 'calibration-run', d).images.length, 1);
    });

    test('[SEC MOD-4] a storage-state path outside the instance is refused before SimMan starts', async () => {
      const st = standStart();
      const outside = join(UIQ, 'storage.json');
      writeFileSync(outside, '{}');
      setControl({});
      const r = await runRunner('smoke', ['--story', 'proof-grade-home', '--mode', 'look', '--scenario', join(UIQ_REPO, 'scenarios', 'ui-quality', 'proof', 'home.yaml'),
        '--simman', UIQ_WT, '--candidate', candidate, '--device', '1440x900', '--out', UIQ_OUT, '--key-ref', 'stand-in-entry', '--state', st, '--storage-state', outside]);
      assert.notEqual(r.status, 0);
      assert.match(r.stderr, /refused \[storage-state-outside-instance\]/);
      assert.ok(probes().every((p) => !(p.argv as string[]).includes('run')), 'simman run was started');
    });
  });

  // ------------------------------------------------------------------------------------ the keyed child

  describe('the keyed child', () => {
    test('[SEC MAJ-3] a stand-in simman that leaks its key: the runner prints no canary, deletes what holds it, keeps no C4, writes no pin, exits 6', async () => {
      setControl({ mode: 'leak' });
      writeIndex(ANY_CONTENT);
      const pin = readFileSync(join(UIQ_REPO, 'scenarios', 'ui-quality', 'simman.pin'), 'utf8');
      const r = await runRunner('judge', judgeArgs());
      assert.equal(r.status, EXIT.keyLeak, r.stderr);
      assert.ok(!r.stdout.includes(CANARY_KEY) && !r.stderr.includes(CANARY_KEY), 'the runner printed the key');
      assert.ok(r.stderr.includes(LEAK_MESSAGE));
      const dir = newest();
      for (const f of filesIn(dir)) assert.ok(!readFileSync(f).includes(CANARY_KEY), `${f} still holds the key`);
      assert.ok(!existsSync(join(dir, 'judge-0.stdout')) && !existsSync(join(dir, 'judge-0.stderr')), 'the leaking output files were not deleted');
      assert.ok(!existsSync(join(dir, 'cwd-judge-0', 'leaked-report.json')), 'the leaked report was not deleted');
      assert.deepEqual(readdirSync(dir).filter((n) => /^judge-\d+\.json$/.test(n)), [], 'a C4 file was stored');
      assert.equal(readFileSync(join(UIQ_REPO, 'scenarios', 'ui-quality', 'simman.pin'), 'utf8'), pin);
      assert.ok(!ledgerText().includes(CANARY_KEY));
      setControl({});
    });

    test('[SEC MOD-1] the child\'s environment is the allowlist: no caller canary reaches it, only the provider\'s key variable', async () => {
      clearProbes();
      setControl({ delayMs: 1200 });
      writeIndex(ANY_CONTENT);
      const hostile: Record<string, string> = {
        NODE_OPTIONS: '--title=uiq-canary', NODE_EXTRA_CA_CERTS: `${HOST_ROOT}/uiq-canary.pem`, HTTPS_PROXY: 'http://127.0.0.1:9/uiq-canary',
        SIMMAN_MLX_URL: 'http://127.0.0.1:9/uiq-canary', MLX_URL: 'http://127.0.0.1:9/uiq-canary', BASE_URL: 'http://127.0.0.1:9/uiq-canary',
        ...Object.fromEntries(KEYS.map((k) => [k, `uiq-canary-${k}`])),
      };
      const r = await runRunner('judge', judgeArgs(), hostile);
      assert.equal(r.status, 0, r.stderr);
      const p = probes().find((x) => (x.argv as string[])[0] === 'judge');
      assert.ok(p, 'the stand-in did not run');
      assert.deepEqual(p.envNames, ['GEMINI_API_KEY', 'HOME', 'PATH', 'TMPDIR'].sort());
      assert.equal(p.keyValue, CANARY_KEY, 'the key variable holds the resolved value');
      const dir = newest();
      assert.ok(String(p.cwd).startsWith(`${dir}/cwd-`), 'the child does not run in its own folder of the session');
      assert.ok(!r.stderr.includes(CANARY_KEY));
    });

    test('[SEC MOD-1] no argument of any process holds the key; core dumps are off; no file or terminal form in the three scripts', async () => {
      const p = probes().find((x) => (x.argv as string[])[0] === 'judge');
      assert.ok(p);
      assert.deepEqual(p.argvHolders, [], 'a process had the key in its argv');
      assert.ok(!(p.argv as string[]).some((a) => a.includes(CANARY_KEY)));
      assert.match(String(p.core), /^Max core file size\s+0\s+0\s/);
      for (const f of ['judge-session.ts', 'simman-smoke.ts', 'ledger.ts']) {
        const text = readFileSync(join(REPO, 'scripts', 'ui-quality', f), 'utf8');
        assert.doesNotMatch(text, /inject\s+--target\s+file|--target[ =]file/, `${f}: inject --target file`);
        assert.doesNotMatch(text, /resolve_to_tempfile|portunus resolve|mkstemp|NamedTemporaryFile/, `${f}: temp-file resolution`);
        assert.doesNotMatch(text, /console\.(log|error)\([^)]*\bkey\b/, `${f}: prints a key`);
      }
      // Only judge-session.ts asks Portunus for a key or names a key variable.
      for (const f of ['simman-smoke.ts', 'ledger.ts']) {
        const text = readFileSync(join(REPO, 'scripts', 'ui-quality', f), 'utf8');
        assert.doesNotMatch(text, /portunus|_API_KEY/i, `${f} reaches for a key`);
      }
    });

    test('[MOD-1, sandbox] while a keyed child runs, the instance\'s processes are read and hold no key; a planted holder stops the run (exit 7)', async () => {
      const st = standStart();
      const s = readJson(st);
      writeIndex(String(s.content_sha256));
      setControl({ delayMs: 1500 });
      const r = await runRunner('judge', judgeArgs({ '--state': st }));
      assert.equal(r.status, 0, r.stderr);
      const rec = readJson(join(newest(), 'session.json'));
      const checks = rec.env_checks as { reads: number; processes: number; holders: string[] };
      assert.ok(checks.reads >= 1 && checks.processes >= 1, JSON.stringify(checks));
      assert.deepEqual(checks.holders, []);
      // A process of the instance that does hold a key variable.
      const planted = spawn('sleep', ['30'], { detached: true, stdio: 'ignore', env: { PATH: process.env.PATH, ARIADNE_HOME: `${String(s.instance)}/home`, UIQ_SANDBOX_INSTANCE: String(s.instance), GEMINI_API_KEY: 'planted' } });
      try {
        const bad = await runRunner('judge', judgeArgs({ '--state': st }));
        assert.equal(bad.status, EXIT.sandboxKey, bad.stderr);
        assert.match(bad.stderr, /sandbox-holds-key/);
      } finally {
        planted.kill('SIGKILL');
      }
      writeIndex(ANY_CONTENT);
      setControl({});
    });

    test('[SEC MOD-3] simman runs from an empty folder: a simman.config.yaml naming mlx and an endpoint in the checkout root is not read', async () => {
      let hits = 0;
      const server = createServer((q, s) => {
        hits++;
        s.end('{}');
      });
      await new Promise<void>((res) => server.listen(0, '127.0.0.1', () => res()));
      const port = (server.address() as { port: number }).port;
      const cfg = join(UIQ_REPO, 'simman.config.yaml');
      writeFileSync(cfg, `provider: mlx\nendpoint: http://127.0.0.1:${port}/v1/chat/completions\n`);
      clearProbes();
      setControl({ delayMs: 300 });
      try {
        const r = await runRunner('judge', judgeArgs(), {}, UIQ_REPO);
        assert.equal(r.status, 0, r.stderr);
        const p = probes().find((x) => (x.argv as string[])[0] === 'judge');
        assert.ok(p);
        assert.deepEqual(p.cwdEntries, [], 'the working directory is not empty');
        await new Promise((res) => setTimeout(res, 300));
        assert.equal(hits, 0, 'the stand-in endpoint was called');
      } finally {
        rmSync(cfg);
        server.close();
        setControl({});
      }
    });

    test('[SEC MAJ-2] an image changed after its index was written is never sent, and the session exits non-zero', async () => {
      writeIndex(ANY_CONTENT);
      writeFileSync(join(UIQ_CAPTURE, IMG_REL), Buffer.concat([DESKTOP_PNG, Buffer.from('changed')]));
      clearProbes();
      const r = await runRunner('judge', judgeArgs());
      assert.equal(r.status, EXIT.failed, r.stderr);
      assert.match(r.stderr, /no longer matches the index; it is not sent/);
      assert.deepEqual(probes().filter((p) => (p.argv as string[])[0] === 'judge'), [], 'the image was sent');
      writeIndex(ANY_CONTENT);
    });

    test('[SEC MAJ-4] metering: when the ledger fills while an invocation runs, the session stops before the next one (exit 5) and settles', async () => {
      // Two images. While the first invocation runs, the stand-in appends another session's reservation that leaves
      // less room than the next invocation's worst case (a ledger written outside reserve(), which the meter must catch).
      const second = 'home/loaded/phone/light/0.png';
      writeIndex(ANY_CONTENT, {
        sizes: { desktop: { width: 1440, height: 900, scale: 1, touch: false }, phone: { width: 390, height: 844, scale: 2, touch: true } },
        images: [indexImage(), indexImage({ path: second, size: 'phone', sha256: sha256hex(PHONE_PNG) })],
      });
      mkdirSync(dirname(join(UIQ_CAPTURE, second)), { recursive: true });
      writeFileSync(join(UIQ_CAPTURE, second), PHONE_PNG);
      const limits = readLimits(UIQ_REPO);
      const calls = Math.floor((limits.ceiling_usd - ledgerSum(uiqPaths) - 0.6) / limits.max_cost_per_call_usd);
      const filler = { schema: 1, ts: new Date().toISOString(), session_id: 'filler-metering', phase: 'reserved', story: 'filler', kind: 'judge', provider: 'google',
        model: 'm', calls, input_tokens: 0, output_tokens: 0, usd: Number((calls * limits.max_cost_per_call_usd).toFixed(6)), estimated: true };
      setControl({ ledger: UIQ_LEDGER, ledgerAppend: JSON.stringify(filler) });
      clearProbes();
      const r = await runRunner('judge', judgeArgs());
      assert.equal(r.status, EXIT.ceiling, r.stderr);
      assert.match(r.stderr, /refused \[ceiling-reached\]/);
      assert.equal(probes().filter((p) => (p.argv as string[])[0] === 'judge').length, 1, 'the second invocation ran');
      const lines = ledgerText().trim().split('\n').map(parseLine);
      const settled = lines.filter((l) => l.phase === 'settled' && l.story === 'proof-grade-home' && l.kind === 'smoke').pop();
      assert.ok(settled && settled.calls === 5 && !settled.estimated, 'the first invocation\'s measured usage was settled');
      // Take the filler back out of the stand-in ledger so later tests have room.
      writeFileSync(UIQ_LEDGER, `${lines.filter((l) => l.session_id !== 'filler-metering').map((l) => JSON.stringify(l)).join('\n')}\n`, { mode: 0o600 });
      writeIndex(ANY_CONTENT);
      setControl({});
    });

    test('[SEC MOD-10] SIGTERM ends the child, what it started and the session; the ledger is settled', async () => {
      setControl({ mode: 'sleep' });
      clearProbes();
      writeIndex(ANY_CONTENT);
      const run = runRunner('judge', judgeArgs());
      const until = Date.now() + 20_000;
      while (probes().length === 0 && Date.now() < until) await new Promise((res) => setTimeout(res, 100));
      await new Promise((res) => setTimeout(res, 500));
      const dir = newest();
      const home = `HOME=${join(dir, 'home')}`;
      assert.ok(pidsWithEnv(home).length >= 2, 'the stand-in and its detached child should be running');
      run.child.kill('SIGTERM');
      const r = await run;
      assert.equal(r.status, 128 + 15);
      assert.deepEqual(await waitGone(() => pidsWithEnv(home), 10_000), []);
      const sid = dir.split('/').pop();
      assert.ok(ledgerText().trim().split('\n').map(parseLine).some((l) => l.session_id === sid && l.phase === 'settled'));
      setControl({});
    });

    test('[C4, SEC MIN-1] a judged image: one C4 file with a score per criterion and a region per finding; folders 0700, files 0600', async () => {
      setControl({});
      writeIndex(ANY_CONTENT);
      const r = await runRunner('judge', judgeArgs());
      assert.equal(r.status, 0, r.stderr);
      const dir = newest();
      const c4 = readJson(join(dir, 'judge-0.json'));
      assert.equal(c4.simman_sha, candidate);
      assert.deepEqual((c4.images as { path: string }[]).map((i) => i.path), [IMG_REL]);
      for (const c of c4.cells as { median: number | null; status: string }[]) assert.ok(c.status === 'unscored' || (c.median !== null && c.median >= 1 && c.median <= 5));
      for (const f of c4.findings as { region: string }[]) assert.ok(typeof f.region === 'string' && f.region.length > 0);
      assert.equal(mode(dir), 0o700);
      for (const f of filesIn(dir)) assert.equal(mode(f), 0o600, f);
      assert.equal(mode(UIQ_LEDGER), 0o600);
      const rec = readJson(join(dir, 'session.json'));
      const inv = (rec.invocations as Record<string, unknown>[])[0];
      assert.ok(inv && inv.estimated === false && inv.model_reported === 'gemini-3.5-flash-lite');
    });

    test('[AC1] a resolver that prompts or refuses: exit 3 (no unattended key) before any child starts', async () => {
      setControl({ resolver: 'prompt' });
      clearProbes();
      const r = await runRunner('judge', judgeArgs());
      assert.equal(r.status, EXIT.noKey, r.stderr);
      assert.match(r.stderr, /no unattended key/);
      assert.ok(!r.stderr.includes('stand-in-entry'), 'the entry name was printed');
      assert.deepEqual(probes(), []);
      setControl({});
    });
  });

  // ------------------------------------------------------------------------------------ the smoke run (C17)

  describe('the smoke run', () => {
    const smokeArgs = (extra: string[] = []): string[] => ['--story', 'proof-grade-home', '--mode', 'look',
      '--scenario', join(UIQ_REPO, 'scenarios', 'ui-quality', 'proof', 'home.yaml'), '--simman', UIQ_WT, '--candidate', candidate,
      '--device', '1440x900', '--out', UIQ_OUT, '--key-ref', 'stand-in-entry', ...extra];
    const pinFile = join(UIQ_REPO, 'scenarios', 'ui-quality', 'simman.pin');

    test('[SEC MOD-3] the pin moves forward only: not a descendant, or a changed version, is refused', () => {
      // A commit off the base (not a descendant of the candidate), and a descendant that bumps the version.
      uiqGit(UIQ_WT, ['checkout', '--quiet', '-b', 'side', baseSha]);
      writeFileSync(join(UIQ_WT, 'side.txt'), 'side\n');
      uiqGit(UIQ_WT, ['add', '-A']);
      uiqGit(UIQ_WT, ['commit', '--quiet', '-m', 'side']);
      const side = uiqGit(UIQ_WT, ['rev-parse', 'HEAD']);
      uiqGit(UIQ_WT, ['checkout', '--quiet', '-b', 'bump', candidate]);
      const pkg = JSON.parse(readFileSync(join(UIQ_WT, 'package.json'), 'utf8')) as Record<string, unknown>;
      writeFileSync(join(UIQ_WT, 'package.json'), `${JSON.stringify({ ...pkg, version: '0.3.0' }, null, 2)}\n`);
      uiqGit(UIQ_WT, ['add', '-A']);
      uiqGit(UIQ_WT, ['commit', '--quiet', '-m', 'bump']);
      const bump = uiqGit(UIQ_WT, ['rev-parse', 'HEAD']);
      uiqGit(UIQ_WT, ['push', '--quiet', 'origin', 'side:refs/heads/integration/judge-side', `bump:refs/heads/integration/judge`]);
      uiqGit(UIQ_WT, ['checkout', '--quiet', '--detach', candidate]);
      const o = { worktree: UIQ_WT, previous: candidate, remote: 'origin', branch: 'integration/judge', base: baseSha, allowed: [] as string[] };
      assert.throws(() => checkPinMove({ ...o, candidate: side }), /pin-not-descendant/);
      assert.throws(() => checkPinMove({ ...o, candidate: bump }), /package-changed\].*version/);
      assert.doesNotThrow(() => checkPinMove({ ...o, candidate: bump, allowed: ['version'] }));
      // The first pin: a descendant of the base, reachable from the remote branch.
      assert.doesNotThrow(() => checkPinMove({ ...o, previous: baseSha, candidate }));
      // Put the remote branch back at the candidate.
      uiqGit(UIQ_WT, ['push', '--quiet', '--force', 'origin', `${candidate}:refs/heads/integration/judge`]);
      assert.throws(() => checkPinMove({ ...o, candidate: bump, allowed: ['version'] }), /pin-not-on-remote/);
    });

    test('[SEC MAJ-3] step 1 fails unless npm test ran and passed the judge canary test', async () => {
      assert.ok(canaryPassed('ok 7 - judge canary: the key reaches no output\n'));
      assert.ok(canaryPassed('✔ judge canary: the key reaches no output (31.2ms)\n'));
      assert.ok(!canaryPassed('ok 1 - something else\n'));
      assert.ok(!canaryPassed('ok 7 - judge canary: the key reaches no output\nnot ok 8 - judge canary: the key reaches no output\n'));
      setControl({ noCanary: true });
      rmSync(pinFile, { force: true });
      const r = await runRunner('smoke', smokeArgs());
      assert.notEqual(r.status, 0);
      assert.match(r.stderr, /refused \[canary-not-run\]/);
      assert.ok(!existsSync(pinFile), 'the pin was written');
      assert.deepEqual(readdirSync(UIQ_SANDBOX).filter((n) => existsSync(join(UIQ_SANDBOX, n, 'state.json')) && !standInstances.includes(join(UIQ_SANDBOX, n, 'state.json'))), [], 'an instance was started');
      setControl({});
    });

    test('[C17, SEC MAJ-1] the smoke run in order: npm test, instance, reserved line, run with --allow-origin per origin, settled smoke line, then the pin', async () => {
      rmSync(pinFile, { force: true });
      clearProbes();
      setControl({ usage: 'usage: simman run <scenario> [--allow-origin <origin>] [--json]\n', ledger: UIQ_LEDGER, pin: pinFile });
      const r = await runRunner('smoke', smokeArgs());
      assert.equal(r.status, 0, r.stderr);
      const run = probes().find((p) => (p.argv as string[])[0] === 'run');
      assert.ok(run, 'simman run did not start');
      const argv = run.argv as string[];
      const base = argv[argv.indexOf('--base-url') + 1] ?? '';
      // MAJ-1: exactly one --allow-origin, for base_url (the stand-in instance has no viewer or guide URL).
      assert.deepEqual(argv.flatMap((a, i) => (a === '--allow-origin' ? [argv[i + 1]] : [])), [new URL(base).origin]);
      assert.equal(run.keyValue, CANARY_KEY, 'the run held the Gemini key');
      // While the scenario ran: a reserved line of this run, no settled line, no pin.
      const sid = (run.cwd as string).split('/sessions/')[1]?.split('/')[0] ?? '';
      const during = String(run.ledger).trim().split('\n').map(parseLine).filter((l) => l.session_id === sid);
      assert.deepEqual(during.map((l) => l.phase), ['reserved']);
      assert.equal(run.pin, null, 'the pin existed while the scenario ran');
      // After: the settled line of kind smoke, then the pin (one line, the candidate).
      const after = ledgerText().trim().split('\n').map(parseLine).filter((l) => l.session_id === sid);
      assert.deepEqual(after.map((l) => [l.phase, l.kind, l.estimated]), [['reserved', 'smoke', true], ['settled', 'smoke', true]]);
      assert.equal(readFileSync(pinFile, 'utf8'), `${candidate}\n`);
      assert.ok(SHA_RE.test(readFileSync(pinFile, 'utf8').trim()));
      // The image and its capture index (data fixture), 0700 and 0600; the instance was stopped.
      const index = readJson(join(UIQ_OUT, 'capture', 'index.json'));
      assert.equal(index.data, 'fixture');
      assert.equal(mode(join(UIQ_OUT, 'capture')), 0o700);
      assert.equal(mode(join(UIQ_OUT, 'capture', 'home.png')), 0o600);
      assert.equal(mode(join(UIQ_OUT, 'capture', 'index.json')), 0o600);
      const live = readdirSync(UIQ_SANDBOX).filter((n) => existsSync(join(UIQ_SANDBOX, n, 'state.json'))).map((n) => join(UIQ_SANDBOX, n, 'state.json'));
      assert.deepEqual(live.filter((f) => !standInstances.includes(f)), [], 'the instance was not stopped');
      // npm ci --ignore-scripts recorded the lock-file hash.
      assert.equal(readFileSync(join(UIQ_WT, 'node_modules', '.uiq-package-lock.sha256'), 'utf8').trim(), sha256hex(readFileSync(join(UIQ_WT, 'package-lock.json'))));
      writeFileSync(pinFile, `${candidate}\n`);
      setControl({});
    });

    test('[SEC MAJ-1] a run report with a foreign page_origin fails the run and moves no pin; without --allow-origin in the usage no flag is passed', async () => {
      const st: InstanceState = { file: '', instance: '', base_url: 'http://127.0.0.1:3311', port: 3311, pid: 1, pgid: 1, mode: 'look', data: 'fixture', content_sha256: '', seed_id: null, viewer_url: 'http://127.0.0.1:3312/', guide_url: null, guide_host_url: 'http://127.0.0.1:3313/x' };
      assert.deepEqual(instanceOrigins(st), ['http://127.0.0.1:3311', 'http://127.0.0.1:3312', 'http://127.0.0.1:3313']);
      const withFlag = runArgs({ scenario: 's.yaml', st, device: '1440x900', captures: '/c', usage: '--allow-origin <o>', storageState: null });
      assert.equal(withFlag.filter((a) => a === '--allow-origin').length, 3);
      assert.ok(!runArgs({ scenario: 's.yaml', st, device: '1440x900', captures: '/c', usage: 'usage: simman run', storageState: null }).includes('--allow-origin'));
      assert.throws(() => checkPageOrigins({ steps: [{ page_origin: 'http://127.0.0.1:3200' }] }, instanceOrigins(st), false), /foreign-origin/);
      assert.throws(() => checkPageOrigins({ steps: [{}] }, instanceOrigins(st), true), /page-origin-missing/);
      assert.doesNotThrow(() => checkPageOrigins({ steps: [{}] }, instanceOrigins(st), false));
      // End to end: the stand-in reports a foreign origin.
      writeFileSync(pinFile, `${baseSha}\n`);
      setControl({ pageOrigin: 'http://127.0.0.1:3200' });
      const r = await runRunner('smoke', smokeArgs());
      assert.notEqual(r.status, 0);
      assert.match(r.stderr, /foreign-origin/);
      assert.equal(readFileSync(pinFile, 'utf8'), `${baseSha}\n`, 'the pin moved');
      writeFileSync(pinFile, `${candidate}\n`);
      setControl({});
    });

    test('[AC1, C14] a smoke run whose key cannot be resolved exits 3, starts no simman run, and settles calls 0', async () => {
      writeFileSync(pinFile, `${baseSha}\n`);
      setControl({ resolver: 'prompt' });
      clearProbes();
      const r = await runRunner('smoke', smokeArgs());
      assert.equal(r.status, EXIT.noKey, r.stderr);
      assert.ok(!r.stderr.includes('stand-in-entry'), 'the entry name was printed');
      assert.ok(probes().every((p) => (p.argv as string[])[0] !== 'run'), 'simman run was started');
      const sid = newest().split('/').pop();
      const mine = ledgerText().trim().split('\n').map(parseLine).filter((l) => l.session_id === sid);
      assert.deepEqual(mine.map((l) => [l.phase, l.calls, l.usd]), [['reserved', 4, mine[0]?.usd], ['settled', 0, 0]]);
      assert.equal(readFileSync(pinFile, 'utf8'), `${baseSha}\n`);
      writeFileSync(pinFile, `${candidate}\n`);
      setControl({});
    });

    test('[SEC MOD-9] page text: each denied string is found, and a captured page that shows one keeps no image', async () => {
      const page = readFileSync(UIQ_PAGE, 'utf8');
      const { hostname: host, userInfo: user } = await import('node:os');
      const deny = ['/home/', user().username, host(), `${HOST_SHARED}/`, '.portunus'];
      for (const d of deny) assert.deepEqual(deniedIn(`<p>Run ${d.toUpperCase()} here</p>`, deny).length > 0, true, d);
      const server = createServer((q, s) => s.end('<html><body><script>"/home/x"</script><p>clean</p></body></html>'));
      await new Promise<void>((res) => server.listen(0, '127.0.0.1', () => res()));
      assert.deepEqual(await pageTextCheck(`http://127.0.0.1:${(server.address() as { port: number }).port}/`, deny), [], 'script text counted as page text');
      server.close();
      for (const d of deny) {
        writeFileSync(UIQ_PAGE, `<html><body><p>Instance: ${d}</p></body></html>`);
        writeFileSync(pinFile, `${baseSha}\n`);
        rmSync(join(UIQ_OUT, 'capture'), { recursive: true, force: true });
        const r = await runRunner('smoke', smokeArgs());
        assert.notEqual(r.status, 0, d);
        assert.match(r.stderr, /refused \[page-text-denied\]/);
        assert.ok(!existsSync(join(UIQ_OUT, 'capture', 'home.png')), 'the image was kept');
        assert.ok(filesIn(newest()).every((f) => !f.endsWith('.png')), 'the captured PNG was not deleted');
        assert.equal(readFileSync(pinFile, 'utf8'), `${baseSha}\n`);
      }
      writeFileSync(UIQ_PAGE, page);
      writeFileSync(pinFile, `${candidate}\n`);
    });

    test('[SEC MOD-10] SIGTERM during the smoke run ends simman, what it started, and the instance', async () => {
      rmSync(pinFile, { force: true });
      setControl({ mode: 'sleep' });
      clearProbes();
      const run = runRunner('smoke', smokeArgs());
      const until = Date.now() + 60_000;
      while (!probes().some((p) => (p.argv as string[])[0] === 'run') && Date.now() < until) await new Promise((res) => setTimeout(res, 200));
      await new Promise((res) => setTimeout(res, 500));
      const states = readdirSync(UIQ_SANDBOX).map((n) => join(UIQ_SANDBOX, n, 'state.json')).filter((f) => existsSync(f) && !standInstances.includes(f));
      assert.equal(states.length, 1, 'the smoke run started one instance');
      const st = readJson(states[0] ?? '');
      const dir = newest();
      const home = `HOME=${join(dir, 'home')}`;
      assert.ok(pidsWithEnv(home).length >= 2);
      run.child.kill('SIGTERM');
      const r = await run;
      assert.equal(r.status, 128 + 15);
      assert.deepEqual(await waitGone(() => [...pidsWithEnv(home), ...pidsWithEnv(`UIQ_SANDBOX_INSTANCE=${String(st.instance)}`)], 10_000), []);
      assert.ok(!existsSync(states[0] ?? ''), 'the instance was not stopped');
      assert.ok(!existsSync(pinFile));
      writeFileSync(pinFile, `${candidate}\n`);
      setControl({});
    });
  });

  // ------------------------------------------------------------------------------------ simman-pr2-read-only

  describe('simman-pr2-read-only: the smoke run', () => {
    const JOB = '20260101T000000Z-smk2';
    const scen = join(UIQ_REPO, 'scenarios', 'ui-quality', 'smoke', 'simman-pr2-read-only.yaml');
    const pinFile = join(UIQ_REPO, 'scenarios', 'ui-quality', 'simman.pin');
    const USAGE_PR2 = 'usage: simman run <scenario> [--read-only] [--allow-origin <origin>] [--json]\n';
    const pr2Args = (extra: string[] = []): string[] => ['--story', 'simman-pr2-read-only', '--mode', 'act', '--scenario', scen,
      '--simman', UIQ_WT, '--candidate', candidate, '--device', '1440x900', '--out', UIQ_OUT, '--key-ref', 'stand-in-entry',
      '--read-only', '--running-job', JOB, '--expect-blocked', `POST /api/jobs/${JOB}`, '--foreign-listener', ...extra];
    const runProbe = (): Record<string, unknown> | undefined => probes().find((p) => (p.argv as string[])[0] === 'run');
    const record = (): Record<string, unknown> => readJson(join(newest(), 'smoke.json'));
    before(() => {
      mkdirSync(dirname(scen), { recursive: true });
      copyFileSync(join(REPO, 'scenarios', 'ui-quality', 'smoke', 'simman-pr2-read-only.yaml'), scen);
    });

    test('[SEC MAJ-2] writeRunningJob: written after the checks, the one path left out of the hash; a second extra file is refused', () => {
      const mk = (name: string): { instance: string; content_sha256: string } => {
        const inst = join(UIQ, 'pr2-units', name);
        rmSync(inst, { recursive: true, force: true });
        mkdirSync(join(inst, 'home'), { recursive: true });
        mkdirSync(join(inst, 'runs', 'set-a'), { recursive: true });
        writeFileSync(join(inst, 'runs', 'set-a', 'graph.json'), '{"fixture":true}\n');
        return { instance: inst, content_sha256: instanceHash(inst) };
      };
      const ok = mk('clean');
      const file = writeRunningJob(ok, JOB);
      assert.equal(file, join(ok.instance, jobFileRel(JOB)));
      assert.equal(instanceHash(ok.instance, [jobFileRel(JOB)]), ok.content_sha256);
      assert.notEqual(instanceHash(ok.instance), ok.content_sha256, 'the job file is not in the instance hash');
      const job = readJson(file);
      assert.equal(job.state, 'running');
      assert.equal(job.id, JOB);
      assert.ok(Date.now() - Date.parse(String(job.heartbeatAt)) < 60_000, 'the heartbeat is not fresh');
      assert.equal(mode(file), 0o600);
      // A second extra file under home/: refused, although the job file itself is left out.
      const extra = mk('extra');
      writeFileSync(join(extra.instance, 'home', 'planted.json'), '{}\n');
      assert.throws(() => writeRunningJob(extra, JOB), /content-hash-mismatch/);
      // An existing job file and a malformed id are refused.
      assert.throws(() => writeRunningJob(ok, JOB), /job-file-exists/);
      assert.throws(() => writeRunningJob(mk('bad-id'), '../x'), /usage/);
      assert.deepEqual(parseExpectBlocked('POST /api/jobs/x'), { method: 'POST', path: '/api/jobs/x' });
      assert.throws(() => parseExpectBlocked('post /x'), /usage/);
    });

    test('[SEC MAJ-2] a second extra file under the instance home is refused before SimMan starts', async () => {
      writeFileSync(pinFile, `${baseSha}\n`);
      clearProbes();
      setControl({ usage: USAGE_PR2, extraHomeFile: true, pr2: {} });
      const r = await runRunner('smoke', pr2Args());
      assert.notEqual(r.status, 0);
      assert.match(r.stderr, /refused \[content-hash-mismatch\]/);
      assert.deepEqual(probes(), [], 'a simman process started');
      assert.equal(readFileSync(pinFile, 'utf8'), `${baseSha}\n`);
      writeFileSync(pinFile, `${candidate}\n`);
      setControl({});
    });

    test('[C17, SEC MAJ-1, MAJ-2] the PR 2 smoke run: running job, --read-only and --allow-origin, cancel POST blocked, foreign goto blocked, then the pin', async () => {
      rmSync(pinFile, { force: true });
      clearProbes();
      setControl({ usage: USAGE_PR2, ledger: UIQ_LEDGER, pin: pinFile, pr2: {} });
      const r = await runRunner('smoke', pr2Args());
      assert.equal(r.status, 0, r.stderr);
      const run = runProbe();
      assert.ok(run, 'simman run did not start');
      const argv = run.argv as string[];
      const base = argv[argv.indexOf('--base-url') + 1] ?? '';
      assert.ok(argv.includes('--read-only'));
      assert.deepEqual(argv.flatMap((a, i) => (a === '--allow-origin' ? [argv[i + 1]] : [])), [new URL(base).origin], 'the instance origins only');
      // The scratch copy names the listener's port; the committed file keeps the placeholder.
      const copy = readFileSync(argv[1] ?? '', 'utf8');
      assert.notEqual(argv[1], scen);
      assert.match(copy, /goto: "http:\/\/127\.0\.0\.1:\d+\/"/);
      assert.ok(readFileSync(scen, 'utf8').includes('__LISTENER_PORT__'));
      const rec = record();
      assert.equal(rec.stub_log_lines, 0);
      assert.equal(rec.job_state_after, 'running');
      assert.deepEqual(rec.foreign_listener, { step: 3, hits: 0 });
      assert.deepEqual((rec.running_job as Record<string, unknown>).file, jobFileRel(JOB));
      const inst = dirname(String((rec.instance as Record<string, unknown>).state));
      assert.equal(instanceHash(inst, [jobFileRel(JOB)]), (rec.instance as Record<string, unknown>).content_sha256);
      const sid = String(rec.session_id);
      const lines = ledgerText().trim().split('\n').map(parseLine).filter((l) => l.session_id === sid);
      assert.deepEqual(lines.map((l) => [l.phase, l.kind, l.story, l.estimated]), [['reserved', 'smoke', 'simman-pr2-read-only', true], ['settled', 'smoke', 'simman-pr2-read-only', true]]);
      assert.equal(lines[1]?.calls, 3, 'three steps that are not a capture, one verify each');
      assert.equal(readFileSync(pinFile, 'utf8'), `${candidate}\n`);
      setControl({});
    });

    const failures: [string, Record<string, unknown>, RegExp][] = [
      ['the listener was reached', { hitForeign: true }, /refused \[foreign-origin-reached\]/],
      ['the cancel POST was not blocked', { postAllowed: true }, /refused \[not-blocked\].*POST \/api\/jobs\//],
      ['the foreign goto was not blocked', { foreignAllowed: true }, /refused \[not-blocked\].*step 3/],
      ['a write spawned the stub', { stubLine: true }, /refused \[write-reached-server\]/],
      ['the job file changed', { cancelJob: true }, /refused \[job-changed\]/],
    ];
    for (const [what, pr2, re] of failures) {
      test(`[C17] the PR 2 smoke run fails and moves no pin when ${what}`, async () => {
        writeFileSync(pinFile, `${baseSha}\n`);
        setControl({ usage: USAGE_PR2, pr2 });
        const r = await runRunner('smoke', pr2Args());
        assert.notEqual(r.status, 0);
        assert.match(r.stderr, re);
        assert.equal(readFileSync(pinFile, 'utf8'), `${baseSha}\n`, 'the pin moved');
        writeFileSync(pinFile, `${candidate}\n`);
        setControl({});
      });
    }

    test('[review fix 5] from the confined pin on, a look run or a keyed run whose usage lacks --read-only or --allow-origin is refused before the key', async () => {
      const lookArgs = ['--story', 'proof-grade-home', '--mode', 'look', '--scenario', join(UIQ_REPO, 'scenarios', 'ui-quality', 'proof', 'home.yaml'),
        '--simman', UIQ_WT, '--candidate', candidate, '--device', '1440x900', '--out', UIQ_OUT, '--key-ref', 'stand-in-entry'];
      entryConfinedSince = baseSha;
      try {
        for (const usage of ['usage: simman run <scenario> [--allow-origin <origin>] [--json]\n', 'usage: simman run <scenario> [--read-only] [--json]\n', 'usage: simman run <scenario> [--json]\n']) {
          writeFileSync(pinFile, `${baseSha}\n`);
          clearProbes();
          const calls = resolverCalls();
          setControl({ usage });
          const r = await runRunner('smoke', lookArgs);
          assert.notEqual(r.status, 0, usage);
          assert.match(r.stderr, /refused \[confinement-flags-missing\]/);
          assert.ok(!runProbe(), 'simman run started');
          assert.equal(resolverCalls(), calls, 'the key was resolved');
          assert.equal(readFileSync(pinFile, 'utf8'), `${baseSha}\n`);
        }
        // With both flags the look run goes ahead and passes both.
        clearProbes();
        setControl({ usage: USAGE_PR2 });
        const ok = await runRunner('smoke', lookArgs);
        assert.equal(ok.status, 0, ok.stderr);
        const argv = runProbe()?.argv as string[];
        assert.ok(argv.includes('--read-only') && argv.includes('--allow-origin'));
      } finally {
        entryConfinedSince = '';
        writeFileSync(pinFile, `${candidate}\n`);
        setControl({});
      }
    });

    test('[review of simman-pr2, nit 4] a confinement reference commit missing from the worktree refuses the run before the key', async () => {
      const lookArgs = ['--story', 'proof-grade-home', '--mode', 'look', '--scenario', join(UIQ_REPO, 'scenarios', 'ui-quality', 'proof', 'home.yaml'),
        '--simman', UIQ_WT, '--candidate', candidate, '--device', '1440x900', '--out', UIQ_OUT, '--key-ref', 'stand-in-entry'];
      entryConfinedSince = 'f'.repeat(40);
      try {
        writeFileSync(pinFile, `${baseSha}\n`);
        clearProbes();
        const calls = resolverCalls();
        setControl({ usage: USAGE_PR2 });
        const r = await runRunner('smoke', lookArgs);
        assert.notEqual(r.status, 0);
        assert.match(r.stderr, /refused \[confinement-unknown\]/);
        assert.ok(!runProbe(), 'simman run started');
        assert.equal(resolverCalls(), calls, 'the key was resolved');
        assert.equal(readFileSync(pinFile, 'utf8'), `${baseSha}\n`);
      } finally {
        entryConfinedSince = '';
        writeFileSync(pinFile, `${candidate}\n`);
        setControl({});
      }
    });

    test('[decision 8] --read-only is refused without the flag in the usage; a look run passes it when the usage lists it', async () => {
      writeFileSync(pinFile, `${baseSha}\n`);
      clearProbes();
      setControl({ pr2: {} });
      const r = await runRunner('smoke', pr2Args());
      assert.notEqual(r.status, 0);
      assert.match(r.stderr, /refused \[read-only-unsupported\]/);
      assert.ok(!runProbe(), 'simman run started');
      // A look run of the proof scenario: --read-only from the usage, no story option needed.
      clearProbes();
      setControl({ usage: USAGE_PR2 });
      const look = await runRunner('smoke', ['--story', 'proof-grade-home', '--mode', 'look', '--scenario', join(UIQ_REPO, 'scenarios', 'ui-quality', 'proof', 'home.yaml'),
        '--simman', UIQ_WT, '--candidate', candidate, '--device', '1440x900', '--out', UIQ_OUT, '--key-ref', 'stand-in-entry']);
      assert.equal(look.status, 0, look.stderr);
      assert.ok((runProbe()?.argv as string[]).includes('--read-only'));
      const st: InstanceState = { file: '', instance: '', base_url: 'http://127.0.0.1:3311', port: 3311, pid: 1, pgid: 1, mode: 'act', data: 'fixture', content_sha256: '', seed_id: null, viewer_url: null, guide_url: null, guide_host_url: null };
      assert.ok(!runArgs({ scenario: 's.yaml', st, device: '1440x900', captures: '/c', usage: USAGE_PR2, storageState: null }).includes('--read-only'));
      assert.ok(runArgs({ scenario: 's.yaml', st, device: '1440x900', captures: '/c', usage: USAGE_PR2, storageState: null, readOnly: true }).includes('--read-only'));
      writeFileSync(pinFile, `${candidate}\n`);
      setControl({});
    });
  });

  // ------------------------------------------------------------------------------------ simman-pr3-report-evidence

  describe('simman-pr3-report-evidence: the smoke run', () => {
    const scen = join(UIQ_REPO, 'scenarios', 'ui-quality', 'smoke', 'simman-pr3-report-evidence.yaml');
    const pinFile = join(UIQ_REPO, 'scenarios', 'ui-quality', 'simman.pin');
    const USAGE_PR3 = 'usage: simman run <scenario> [--read-only] [--allow-origin <origin>] [--report <file>] [--build-id <id>] [--skip-verify] [--json]\n';
    const pr3Args = (extra: string[] = []): string[] => ['--story', 'simman-pr3-report-evidence', '--mode', 'look', '--scenario', scen,
      '--simman', UIQ_WT, '--candidate', candidate, '--device', '1440x900', '--out', UIQ_OUT, ...extra];
    const runProbe = (): Record<string, unknown> | undefined => probes().find((p) => (p.argv as string[])[0] === 'run');
    const header = (w: number, h: number): Buffer => {
      const b = Buffer.alloc(24);
      Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(b);
      b.writeUInt32BE(w, 16);
      b.writeUInt32BE(h, 20);
      return b;
    };
    before(() => {
      mkdirSync(dirname(scen), { recursive: true });
      copyFileSync(join(REPO, 'scenarios', 'ui-quality', 'smoke', 'simman-pr3-report-evidence.yaml'), scen);
    });

    test('[C5] the scenario is a goto, a viewport capture and a full-page capture; the image-kind and run-report checks', () => {
      const steps = scenarioSteps(readYaml(join(REPO, 'scenarios', 'ui-quality', 'smoke', 'simman-pr3-report-evidence.yaml')));
      assert.deepEqual(steps.map((x) => [x.act, x.name, x.viewport]), [['goto', null, undefined], ['capture', 'home-viewport', true], ['capture', 'home-full', false]]);
      assert.deepEqual(pngSize(header(1440, 900)), { width: 1440, height: 900 });
      assert.doesNotThrow(() => checkCaptureSize(header(1440, 900), 'viewport', '1440x900', 'v'));
      assert.doesNotThrow(() => checkCaptureSize(header(1170, 2532), 'viewport', '390x844@3,touch', 'v'));
      assert.throws(() => checkCaptureSize(header(1440, 2400), 'viewport', '1440x900', 'v'), /capture-size/);
      assert.doesNotThrow(() => checkCaptureSize(header(1440, 2400), 'full', '1440x900', 'f'));
      assert.throws(() => checkCaptureSize(header(1280, 2400), 'full', '1440x900', 'f'), /capture-size/);
      assert.throws(() => checkCaptureSize(Buffer.from('not a png'), 'full', '1440x900', 'f'), /capture-size/);
      const full = (over: Record<string, unknown> = {}): Record<string, unknown> => ({ schema: 1, scenario: 's', result: 'pass', simman_sha: candidate, models: { grounding: 'm' }, device: '1440x900', read_only: true, skip_verify: true, steps: [], ...over });
      assert.doesNotThrow(() => checkRunReport(full(), candidate));
      assert.throws(() => checkRunReport(full({ simman_sha: baseSha }), candidate), /bad-run-report\].*simman_sha/);
      assert.throws(() => checkRunReport(full({ schema: 2 }), candidate), /bad-run-report/);
      assert.throws(() => checkRunReport(null, candidate), /bad-run-report/);
      assert.throws(() => checkRunReport(full({ result: 'fail' }), candidate), /run-failed/);
      const st: InstanceState = { file: '', instance: '', base_url: 'http://127.0.0.1:3311', port: 3311, pid: 1, pgid: 1, mode: 'look', data: 'fixture', content_sha256: '', seed_id: null, viewer_url: null, guide_url: null, guide_host_url: null };
      const args = runArgs({ scenario: 's.yaml', st, device: '1440x900', captures: '/c', usage: USAGE_PR3, storageState: null, readOnly: true, report: { file: '/r/run-report.json', buildId: candidate }, skipVerify: true });
      assert.deepEqual(args.slice(-5), ['--report', '/r/run-report.json', '--build-id', candidate, '--skip-verify']);
      assert.ok(args.includes('--read-only'));
      assert.equal(args[args.indexOf('--report') + 1], '/r/run-report.json');
      assert.equal(args[args.indexOf('--build-id') + 1], candidate);
      assert.ok(args.includes('--skip-verify'));
      // A pin whose usage lists no --report gets neither flag.
      const old = runArgs({ scenario: 's.yaml', st, device: '1440x900', captures: '/c', usage: 'usage: simman run [--read-only] [--allow-origin <o>]', storageState: null, report: { file: '/r/x', buildId: candidate } });
      assert.ok(!old.includes('--report') && !old.includes('--build-id') && !old.includes('--skip-verify'));
    });

    test('[C17, AC 11] the PR 3 smoke run: no key, --read-only --skip-verify --report --build-id, both image kinds, a settled calls-0 line, then the pin', async () => {
      rmSync(pinFile, { force: true });
      clearProbes();
      setControl({ usage: USAGE_PR3, ledger: UIQ_LEDGER, pin: pinFile, pr3: {} });
      const r = await runRunner('smoke', pr3Args());
      assert.equal(r.status, 0, r.stderr);
      const run = runProbe();
      assert.ok(run, 'simman run did not start');
      const argv = run.argv as string[];
      for (const flag of ['--read-only', '--skip-verify', '--report', '--build-id', '--allow-origin']) assert.ok(argv.includes(flag), flag);
      assert.equal(argv[argv.indexOf('--build-id') + 1], candidate);
      assert.equal(run.keyVar, null, 'simman run held a key');
      const rec = readJson(join(newest(), 'smoke.json'));
      assert.deepEqual((rec.images as Record<string, unknown>[]).map((x) => [x.view, x.kind]), [['home-viewport', 'viewport'], ['home-full', 'full']]);
      assert.equal((rec.run_report as Record<string, unknown>).simman_sha, 'the candidate');
      assert.equal((rec.run_report as Record<string, unknown>).steps, 3);
      assert.equal(rec.owner_decision, undefined, 'a keyless run needs no owner decision');
      const sid = String(rec.session_id);
      const lines = ledgerText().trim().split('\n').map(parseLine).filter((l) => l.session_id === sid);
      assert.deepEqual(lines.map((l) => [l.phase, l.kind, l.story, l.calls, l.usd]), [['settled', 'smoke', 'simman-pr3-report-evidence', 0, 0]]);
      assert.equal(readFileSync(pinFile, 'utf8'), `${candidate}\n`);
      setControl({});
    });

    const failures: [string, Record<string, unknown>, RegExp][] = [
      ['the report names another build', { sha: '0'.repeat(40) }, /refused \[bad-run-report\].*simman_sha/],
      ['a step ended on another origin', { origin: 'http://127.0.0.1:3200' }, /refused \[foreign-origin\]/],
      ['the viewport image is full-page', { viewportSize: [1440, 2400] }, /refused \[capture-size\]/],
      ['no report file was written', { noReport: true }, /refused \[bad-run-report\]/],
    ];
    for (const [what, pr3, re] of failures) {
      test(`[C17] the PR 3 smoke run fails and moves no pin when ${what}`, async () => {
        writeFileSync(pinFile, `${baseSha}\n`);
        setControl({ usage: USAGE_PR3, pr3 });
        const r = await runRunner('smoke', pr3Args());
        assert.notEqual(r.status, 0);
        assert.match(r.stderr, re);
        assert.equal(readFileSync(pinFile, 'utf8'), `${baseSha}\n`, 'the pin moved');
        writeFileSync(pinFile, `${candidate}\n`);
        setControl({});
      });
    }

    test('[C17] with a vision step, or a pin without --skip-verify, the smoke run still needs a key', async () => {
      writeFileSync(pinFile, `${baseSha}\n`);
      setControl({ usage: 'usage: simman run <scenario> [--read-only] [--allow-origin <origin>] [--report <file>] [--json]\n', pr3: {} });
      const r = await runRunner('smoke', pr3Args());
      assert.notEqual(r.status, 0);
      assert.match(r.stderr, /refused \[usage\]: this SimMan needs a key/);
      assert.equal(readFileSync(pinFile, 'utf8'), `${baseSha}\n`);
      writeFileSync(pinFile, `${candidate}\n`);
      setControl({});
    });
  });

  // ------------------------------------------------------------------------------------ simman-pr4-provider-shape-judge-role

  describe('simman-pr4-provider-shape-judge-role: the exact run-report reader and the measured smoke run', () => {
    const STORY = 'simman-pr4-provider-shape-judge-role';
    const scen = join(UIQ_REPO, 'scenarios', 'ui-quality', 'smoke', `${STORY}.yaml`);
    const pinFile = join(UIQ_REPO, 'scenarios', 'ui-quality', 'simman.pin');
    const USAGE_PR4 = 'usage: simman run <scenario> [--read-only] [--allow-origin <origin>] [--report <file>] [--build-id <id>] [--skip-verify] [--json]\n';
    const pr4Args = (extra: string[] = []): string[] => ['--story', STORY, '--mode', 'look', '--scenario', scen,
      '--simman', UIQ_WT, '--candidate', candidate, '--device', '1440x900', '--out', UIQ_OUT, '--key-ref', 'stand-in-entry', '--expect-usage', ...extra];
    const runProbe = (): Record<string, unknown> | undefined => probes().find((p) => (p.argv as string[])[0] === 'run');
    const step = (over: Record<string, unknown> = {}): Record<string, unknown> => ({ action: 'a', result: 'pass', basis: 'native-act', screenshot: 'run-report.json.steps/00.png', page_origin: 'http://127.0.0.1:3311', console: [], page_errors: [], failed_requests: [], blocked: [], timing_ms: 1, ...over });
    const full = (over: Record<string, unknown> = {}): Record<string, unknown> => ({ schema: 1, scenario: 's', result: 'pass', simman_sha: candidate, models: { grounding: 'gemini-2.5-flash', verify: 'gemini-2.5-flash', judge: 'x' }, device: '1440x900', read_only: true, skip_verify: true, steps: [step()], ...over });
    before(() => {
      mkdirSync(dirname(scen), { recursive: true });
      copyFileSync(join(REPO, 'scenarios', 'ui-quality', 'smoke', `${STORY}.yaml`), scen);
    });

    test('[PR 3 review 5] checkRunReport: exactly C5\'s top-level, usage and step keys, and step images at <report>.steps/NN.png', () => {
      assert.doesNotThrow(() => checkRunReport(full(), candidate));
      assert.doesNotThrow(() => checkRunReport(full({ usage: { calls: 3, input_tokens: 10, output_tokens: 2 } }), candidate));
      assert.doesNotThrow(() => checkRunReport(full({ steps: [step({ screenshot: null }), step({ screenshot: 'run-report.json.steps/104.png' })] }), candidate));
      assert.doesNotThrow(() => checkRunReport(full({ steps: [step({ screenshot: 'r.json.steps/01.png' })] }), candidate, 'r.json'));
      const refused: [string, Record<string, unknown>][] = [
        ['an unknown top-level key', full({ env: 'x' })],
        ['a missing top-level key', (() => { const r = full(); delete r.device; return r; })()],
        ['usage with an unknown key', full({ usage: { calls: 1, input_tokens: 1, output_tokens: 1, key: 'x' } })],
        ['usage missing a key', full({ usage: { calls: 1, input_tokens: 1 } })],
        ['usage with a negative count', full({ usage: { calls: 1, input_tokens: -1, output_tokens: 1 } })],
        ['usage with a fraction', full({ usage: { calls: 1.5, input_tokens: 1, output_tokens: 1 } })],
        ['usage that is not an object', full({ usage: [1, 2, 3] })],
        ['models holding a non-string', full({ models: { grounding: { apiKey: 'x' } } })],
        ['an unknown step key', full({ steps: [step({ how: 'vision' })] })],
        ['a missing step key', full({ steps: [(() => { const x = step(); delete x.timing_ms; return x; })()] })],
        ['a step that is not an object', full({ steps: ['x'] })],
        ['steps that are not a list', full({ steps: {} })],
        ...['../x.png', '/abs/00.png', 'other.json.steps/00.png', 'run-report.json.steps/0.png', 'run-report.json.steps/00.png.txt', 'run-reportXjson.steps/00.png', 'run-report.json.steps/../00.png']
          .map((shot): [string, Record<string, unknown>] => [`the screenshot ${shot}`, full({ steps: [step({ screenshot: shot })] })]),
      ];
      for (const [what, report] of refused) assert.throws(() => checkRunReport(report, candidate), /refused \[bad-run-report\]/, what);
      // Messages name a field, never a value or an unknown key's name (both come from the child).
      assert.throws(() => checkRunReport(full({ 'stand-in-secret-name': 1 }), candidate), (e: Error) => !e.message.includes('stand-in-secret-name'));
    });

    test('[C14] the reservation counts 10 for a vision step and nothing for a native step under --skip-verify; the measured model', () => {
      const steps = scenarioSteps(readYaml(join(REPO, 'scenarios', 'ui-quality', 'smoke', `${STORY}.yaml`)));
      assert.deepEqual(steps.map((x) => x.act), ['goto', 'vision', 'capture']);
      assert.equal(callsOf(steps), 1 + VISION_STEP_CALLS);
      assert.equal(callsOf(steps, true), VISION_STEP_CALLS);
      assert.equal(reportCalls({ steps: [{ how: 'native' }, { how: 'vision' }, { how: 'native' }] }, steps, true), VISION_STEP_CALLS);
      assert.equal(measuredModel(full()), 'gemini-2.5-flash');
      assert.equal(measuredModel(full({ models: { grounding: 'gemini-2.5-flash', verify: 'claude-sonnet-4-6' } })), null);
      assert.equal(measuredModel(full({ models: { grounding: 'unpriced', verify: 'unpriced' } })), null);
      assert.deepEqual(reportUsage(full({ usage: { calls: 2, input_tokens: 5, output_tokens: 1 } })), { calls: 2, input_tokens: 5, output_tokens: 1 });
      assert.equal(reportUsage(full()), null);
      assert.doesNotThrow(() => checkUsage(full({ usage: { calls: 1, input_tokens: 1, output_tokens: 1 } })));
      for (const usage of [undefined, { calls: 0, input_tokens: 0, output_tokens: 0 }, { calls: 2, input_tokens: 0, output_tokens: 5 }, { calls: 2, input_tokens: 5, output_tokens: 0 }]) {
        assert.throws(() => checkUsage(full(usage ? { usage } : {})), /refused \[no-usage\]/);
      }
    });

    test('[C17, AC 7] the PR 4 smoke run: a key, --skip-verify, a vision step, usage in the report, a measured settled line, then the pin', async () => {
      rmSync(pinFile, { force: true });
      clearProbes();
      setControl({ usage: USAGE_PR4, ledger: UIQ_LEDGER, pin: pinFile, pr4: {} });
      const r = await runRunner('smoke', pr4Args());
      assert.equal(r.status, 0, r.stderr);
      const run = runProbe();
      assert.ok(run, 'simman run did not start');
      const argv = run.argv as string[];
      for (const flag of ['--read-only', '--skip-verify', '--report', '--build-id', '--allow-origin']) assert.ok(argv.includes(flag), flag);
      assert.ok(run.keyVar, 'the vision run held no key');
      const rec = readJson(join(newest(), 'smoke.json'));
      assert.deepEqual(rec.usage, { calls: 2, input_tokens: 2600, output_tokens: 40 });
      assert.deepEqual(rec.settled, { calls: 2, input_tokens: 2600, output_tokens: 40, estimated: false });
      const sid = String(rec.session_id);
      const lines = ledgerText().trim().split('\n').map(parseLine).filter((l) => l.session_id === sid);
      assert.deepEqual(lines.map((l) => [l.phase, l.kind, l.story, l.calls, l.input_tokens, l.output_tokens, l.usd, l.estimated]), [
        ['reserved', 'smoke', STORY, VISION_STEP_CALLS * 4, 0, 0, 2.4, true],
        ['settled', 'smoke', STORY, 2, 2600, 40, 0.00088, false],
      ]);
      assert.equal(lines[1].model, 'gemini-2.5-flash');
      assert.equal(readFileSync(pinFile, 'utf8'), `${candidate}\n`);
      setControl({});
    });

    const failures: [string, Record<string, unknown>, RegExp][] = [
      ['the report has no usage', { usage: null }, /refused \[no-usage\]/],
      ['the report shows no tokens', { usage: { calls: 2, input_tokens: 0, output_tokens: 0 } }, /refused \[no-usage\]/],
      ['the report has an unknown top-level key', { topExtra: { env: 'x' } }, /refused \[bad-run-report\]/],
      ['a step has an unknown key', { stepExtra: { how: 'vision' } }, /refused \[bad-run-report\]/],
      ['a step image is outside <report>.steps', { shot: '../elsewhere.png' }, /refused \[bad-run-report\]/],
    ];
    for (const [what, pr4, re] of failures) {
      test(`[C17] the PR 4 smoke run fails and moves no pin when ${what}`, async () => {
        writeFileSync(pinFile, `${baseSha}\n`);
        setControl({ usage: USAGE_PR4, pr4 });
        const r = await runRunner('smoke', pr4Args());
        assert.notEqual(r.status, 0);
        assert.match(r.stderr, re);
        assert.equal(readFileSync(pinFile, 'utf8'), `${baseSha}\n`, 'the pin moved');
        writeFileSync(pinFile, `${candidate}\n`);
        setControl({});
      });
    }

    // ---- review fix 1: measured settling only when plausible, and only after every check

    test('[review fix 1] usageProblem: the calls the steps imply, the reservation\'s calls and cost, tokens when there are calls', () => {
      const steps = scenarioSteps(readYaml(join(REPO, 'scenarios', 'ui-quality', 'smoke', `${STORY}.yaml`)));
      assert.equal(impliedCalls(steps, true), 2, 'a vision step: one grounding call and its verify');
      assert.equal(impliedCalls(steps, false), 3, 'and the goto\'s verify without --skip-verify');
      const o = { minCalls: 2, maxCalls: 40, maxUsd: 2.4, model: 'gemini-2.5-flash' };
      assert.equal(usageProblem({ calls: 2, input_tokens: 2327, output_tokens: 39 }, o), null);
      assert.match(String(usageProblem({ calls: 0, input_tokens: 0, output_tokens: 0 }, o)), /fewer calls/);
      assert.match(String(usageProblem({ calls: 1, input_tokens: 5, output_tokens: 5 }, o)), /fewer calls/);
      assert.match(String(usageProblem({ calls: 41, input_tokens: 5, output_tokens: 5 }, o)), /more calls/);
      assert.match(String(usageProblem({ calls: 2, input_tokens: 0, output_tokens: 0 }, o)), /no input or output tokens/);
      assert.match(String(usageProblem({ calls: 2, input_tokens: 5, output_tokens: 0 }, o)), /no input or output tokens/);
      assert.match(String(usageProblem({ calls: 2, input_tokens: 1e15, output_tokens: 1 }, o)), /cost above the reservation/);
      assert.equal(usageProblem({ calls: 2, input_tokens: 1000, output_tokens: 1e15 }, { ...o, model: null }), null, 'an unpriced model is settled as estimated anyway');
      // [review round 2] every call carries a screenshot: at least MIN_INPUT_TOKENS_PER_CALL input tokens each.
      assert.equal(MIN_INPUT_TOKENS_PER_CALL, 200);
      assert.match(String(usageProblem({ calls: 2, input_tokens: 1, output_tokens: 1 }, o)), /fewer than 200 input tokens per call/);
      assert.match(String(usageProblem({ calls: 2, input_tokens: 399, output_tokens: 10 }, o)), /fewer than 200 input tokens per call/);
      assert.equal(usageProblem({ calls: 2, input_tokens: 400, output_tokens: 10 }, o), null);
    });

    test('[simman-pr6-look-step, PR 5 review nit 9] usageProblem: the input-token floor counts first attempts only, when they are given', () => {
      const o = { minCalls: 1, maxCalls: 20, maxUsd: 1.2, model: 'gemini-2.5-flash' };
      // A heavily throttled image: 5 asks, 15 retries after 429s (no tokens), 300 input tokens per success.
      const throttled = { calls: 20, input_tokens: 1500, output_tokens: 100 };
      assert.match(String(usageProblem(throttled, o)), /fewer than 200 input tokens per call/, 'without firstCalls every request counts, as before');
      assert.equal(usageProblem({ ...throttled, firstCalls: 5 }, o), null);
      assert.match(String(usageProblem({ ...throttled, input_tokens: 999, firstCalls: 5 }, o)), /fewer than 200 input tokens per call/);
      // firstCalls is a whole number from 1 to calls (0 only with no calls).
      for (const firstCalls of [0, 21, 2.5, -1, Number.NaN]) {
        assert.match(String(usageProblem({ ...throttled, firstCalls }, o)), /first attempts/, String(firstCalls));
      }
      assert.equal(usageProblem({ calls: 0, input_tokens: 0, output_tokens: 0, firstCalls: 0 }, { ...o, minCalls: 0 }), null);
      // The cap still counts every request.
      assert.match(String(usageProblem({ calls: 21, firstCalls: 5, input_tokens: 5000, output_tokens: 10 }, o)), /more calls/);
    });

    test('[simman-pr7-personas, PR 6 review nit 2] usageProblem: first attempts at least the asks with a valid score and at most --asks', () => {
      const o = { minCalls: 1, maxCalls: 20, maxUsd: 1.2, model: 'gemini-2.5-flash' };
      // The case the review built: a report claiming 1 call and 19 retries with 200 input tokens.
      const claim = { calls: 20, firstCalls: 1, input_tokens: 200, output_tokens: 1 };
      assert.equal(usageProblem(claim, o), null, 'without the bounds the claim passes (the review\'s p7)');
      assert.match(String(usageProblem(claim, { ...o, minFirstCalls: 5, maxFirstCalls: 5 })), /fewer first attempts than the 5 asks with a valid score/);
      assert.match(String(usageProblem({ calls: 6, firstCalls: 6, input_tokens: 2000, output_tokens: 10 }, { ...o, minFirstCalls: 5, maxFirstCalls: 5 })), /more first attempts than the 5 asks/);
      assert.equal(usageProblem({ calls: 20, firstCalls: 5, input_tokens: 1500, output_tokens: 100 }, { ...o, minFirstCalls: 5, maxFirstCalls: 5 }), null);
      // Fewer valid asks lower the floor: 3 of 5 asks valid, 4 first attempts.
      assert.equal(usageProblem({ calls: 8, firstCalls: 4, input_tokens: 900, output_tokens: 50 }, { ...o, minFirstCalls: 3, maxFirstCalls: 5 }), null);
      // asksWithScore counts the asks that hold a valid score in any cell.
      assert.equal(asksWithScore([{ scores: [3, null, null, 4, null] }, { scores: [null, 2, null, null, null] }]), 3);
      assert.equal(asksWithScore([{ scores: [null, null] }]), 0);
      assert.equal(asksWithScore('x'), 0);
    });

    /** The settled line of the newest smoke session, its reservation, and the ledger sum after it. */
    const settledOf = (): { reserved: ReturnType<typeof parseLine>; settled: ReturnType<typeof parseLine>; sum: number } => {
      const sid = String(readJson(join(newest(), 'smoke.json')).session_id);
      const lines = ledgerText().trim().split('\n').map(parseLine).filter((l) => l.session_id === sid);
      assert.deepEqual(lines.map((l) => l.phase), ['reserved', 'settled']);
      return { reserved: lines[0], settled: lines[1], sum: ledgerSum(uiqPaths) };
    };
    const noExpect = (): string[] => pr4Args().filter((a) => a !== '--expect-usage');
    const atReservation: [string, Record<string, unknown>, () => string[], RegExp][] = [
      ['a run --expect-usage refuses (2 calls, 0 tokens)', { usage: { calls: 2, input_tokens: 0, output_tokens: 0 } }, () => pr4Args(), /refused \[no-usage\]/],
      ['a vision run reporting 0 calls (no --expect-usage)', { usage: { calls: 0, input_tokens: 0, output_tokens: 0 } }, noExpect, /refused \[implausible-usage\].*fewer calls/],
      ['a report claiming 1e15 input tokens (no --expect-usage)', { usage: { calls: 2, input_tokens: 1e15, output_tokens: 40 } }, noExpect, /refused \[implausible-usage\].*cost above the reservation/],
      ['a report of 2 calls with 1 input and 1 output token (no --expect-usage)', { usage: { calls: 2, input_tokens: 1, output_tokens: 1 } }, noExpect, /refused \[implausible-usage\].*fewer than 200 input tokens per call/],
    ];
    for (const [what, pr4, args, re] of atReservation) {
      test(`[review fix 1] ${what}: refused, no pin, settled at the whole reservation (estimated), the ledger under the ceiling`, async () => {
        writeFileSync(pinFile, `${baseSha}\n`);
        setControl({ usage: USAGE_PR4, pr4 });
        const r = await runRunner('smoke', args());
        assert.notEqual(r.status, 0);
        assert.match(r.stderr, re);
        assert.equal(readFileSync(pinFile, 'utf8'), `${baseSha}\n`, 'the pin moved');
        const { reserved, settled, sum } = settledOf();
        assert.deepEqual([settled.calls, settled.input_tokens, settled.output_tokens, settled.usd, settled.estimated], [reserved.calls, 0, 0, reserved.usd, true]);
        assert.equal(settled.usd, 2.4);
        assert.ok(sum < readLimits(UIQ_REPO).ceiling_usd, `the ledger sum ${sum} is over the ceiling`);
        writeFileSync(pinFile, `${candidate}\n`);
        setControl({});
      });
    }

    test('[review fix 1] plausible usage, then a later check fails: the line is settled estimated, never from the report', async () => {
      writeFileSync(pinFile, `${baseSha}\n`);
      setControl({ usage: USAGE_PR4, pr4: { origin: 'http://127.0.0.1:3200' } });
      const r = await runRunner('smoke', pr4Args());
      assert.notEqual(r.status, 0);
      assert.match(r.stderr, /refused \[foreign-origin\]/);
      const { settled } = settledOf();
      assert.equal(settled.estimated, true);
      assert.deepEqual([settled.input_tokens, settled.output_tokens], [0, 0]);
      assert.ok(settled.usd > 0);
      assert.equal(readFileSync(pinFile, 'utf8'), `${baseSha}\n`);
      writeFileSync(pinFile, `${candidate}\n`);
      setControl({});
    });

    test('[review round 2] a run that dirties its worktree is refused at step 6 before the ledger is settled: the line is the whole reservation', async () => {
      const stray = join(UIQ_WT, 'left-by-the-run.txt');
      writeFileSync(pinFile, `${baseSha}\n`);
      setControl({ usage: USAGE_PR4, pr4: { dirty: stray } });
      try {
        const r = await runRunner('smoke', pr4Args());
        assert.notEqual(r.status, 0);
        assert.match(r.stderr, /refused \[worktree-dirty\]/);
        assert.equal(readFileSync(pinFile, 'utf8'), `${baseSha}\n`, 'the pin moved');
        const { reserved, settled } = settledOf();
        assert.deepEqual([settled.calls, settled.input_tokens, settled.output_tokens, settled.usd, settled.estimated], [reserved.calls, 0, 0, 2.4, true]);
      } finally {
        rmSync(stray, { force: true });
        writeFileSync(pinFile, `${candidate}\n`);
        setControl({});
      }
    });

    test('[C17] --expect-usage needs a SimMan that writes a run report', async () => {
      writeFileSync(pinFile, `${baseSha}\n`);
      setControl({ usage: 'usage: simman run <scenario> [--read-only] [--allow-origin <origin>] [--json]\n', pr4: {} });
      const r = await runRunner('smoke', pr4Args());
      assert.notEqual(r.status, 0);
      assert.match(r.stderr, /refused \[usage\]: --expect-usage/);
      assert.equal(readFileSync(pinFile, 'utf8'), `${baseSha}\n`);
      writeFileSync(pinFile, `${candidate}\n`);
      setControl({});
    });
  });

  // ------------------------------------------------------------------------------------ simman-pr5-judge-stored-image

  describe('simman-pr5-judge-stored-image: the C4 reader, judge-session on C4\'s command line, and the judging smoke run', () => {
    const STORY = 'simman-pr5-judge-stored-image';
    const scen = join(UIQ_REPO, 'scenarios', 'ui-quality', 'smoke', `${STORY}.yaml`);
    const pinFile = join(UIQ_REPO, 'scenarios', 'ui-quality', 'simman.pin');
    const persona = join(REPO, 'scenarios', 'ui-quality', 'personas', 'desktop-operator.yaml');
    const USAGE_PR5 = 'usage: simman run <scenario> [--read-only] [--allow-origin <origin>] [--report <file>] [--build-id <id>] [--skip-verify] [--json]\n'
      + '  simman judge <image>... --rubric <file> --persona <file> --view <id>\n               --page-state <key> --context <json> --build-id <sha>\n';
    const pr5Args = (extra: string[] = []): string[] => ['--story', STORY, '--mode', 'look', '--scenario', scen, '--simman', UIQ_WT, '--candidate', candidate,
      '--device', '1440x900', '--out', UIQ_OUT, '--key-ref', 'stand-in-entry', '--judge-persona', persona, ...extra];
    const probeOf = (cmd: string): Record<string, unknown> | undefined => probes().find((p) => (p.argv as string[])[0] === cmd);
    const flag = (argv: string[], f: string): string | undefined => argv[argv.indexOf(f) + 1];
    const SHA = 'ab'.repeat(32);
    const expect = (): Parameters<typeof checkJudgeReport>[1] => ({ simmanSha: candidate, view: 'home', pageState: 'loaded', context: { size: 'desktop', scroll_stop: 0 }, session: 's', images: [{ role: 'subject', path: 'home.png', sha256: SHA }], rubricHash: SHA, personaHash: SHA, maxRequests: 12 });
    const c4 = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
      schema: 1, session: 's', judged_at: '2026-12-02T10:00:00Z', images: [{ role: 'subject', path: 'home.png', sha256: SHA }], view: 'home', page_state: 'loaded',
      context: { size: 'desktop', scroll_stop: 0 }, persona: 'desktop-operator', persona_hash: SHA, simman_sha: candidate, prompt_hash: SHA, rubric_hash: SHA,
      model: { requested: 'm', reported: null }, request: { temperature: null, thinking: 0, max_output_tokens: 2048, structured_output: true },
      cells: [{ criterion: 'cleanliness', scores: [3, 3, 3], median: 3, range: [3, 3], valid_asks: 3, status: 'scored' }],
      findings: [{ ask: 0, criterion: 'cleanliness', severity: 'major', region: 'r', text: 't' }], counted_findings: [{ criterion: 'cleanliness', severity: 'major', asks: [0, 1] }],
      usage: { calls: 3, retries: 1, input_tokens: 900, output_tokens: 60 }, ...over,
    });
    before(() => {
      mkdirSync(dirname(scen), { recursive: true });
      copyFileSync(join(REPO, 'scenarios', 'ui-quality', 'smoke', `${STORY}.yaml`), scen);
      copyFileSync(join(REPO, 'scenarios', 'ui-quality', 'rubric.yaml'), join(UIQ_REPO, 'scenarios', 'ui-quality', 'rubric.yaml'));
    });

    test('[C4, SEC MAJ-3] checkJudgeReport: exactly C4\'s keys at every level, and the values sent come back', () => {
      assert.doesNotThrow(() => checkJudgeReport(c4(), expect()));
      const refused: [string, Record<string, unknown> | null][] = [
        ['no report', null], ['schema 2', c4({ schema: 2 })], ['an extra top-level key', c4({ env: { A: 1 } })],
        ['no counted_findings', Object.fromEntries(Object.entries(c4()).filter(([k]) => k !== 'counted_findings'))],
        ['an extra cell key', c4({ cells: [{ ...(c4().cells as Record<string, unknown>[])[0], why: 'x' }] })],
        ['an extra finding key', c4({ findings: [{ ask: 0, criterion: 'c', severity: 'major', region: 'r', text: 't', raw: 'x' }] })],
        ['an extra usage key', c4({ usage: { calls: 3, retries: 0, input_tokens: 1, output_tokens: 1, thinking_tokens: 5 } })],
        ['an extra request key', c4({ request: { temperature: null, thinking: 0, max_output_tokens: 2048, structured_output: true, api_key: 'x' } })],
        ['another image', c4({ images: [{ role: 'subject', path: 'other.png', sha256: SHA }] })],
        ['another context', c4({ context: { size: 'desktop', scroll_stop: 0, extra: 1 } })],
        ['another build', c4({ simman_sha: baseSha })], ['another rubric hash', c4({ rubric_hash: 'cd'.repeat(32) })],
        ['more requests than asks x 4', c4({ usage: { calls: 3, retries: 10, input_tokens: 1, output_tokens: 1 } })],
        ['a usage that is not whole numbers', c4({ usage: { calls: 3, retries: 0, input_tokens: 1.5, output_tokens: 1 } })],
      ];
      for (const [what, rep] of refused) assert.throws(() => checkJudgeReport(rep, expect()), /refused \[bad-judge-report\]/, what);
    });

    test('[C10] judgeConfigYaml: the session runner passes the request settings through the judge role', () => {
      assert.equal(judgeConfigYaml('google', null, null, null), 'judge:\n  provider: "google"\n');
      assert.equal(judgeConfigYaml('anthropic', 'claude-sonnet-4-6', '0.2', '1024'), 'judge:\n  provider: "anthropic"\n  model: "claude-sonnet-4-6"\n  temperature: 0.2\n  thinking: 1024\n');
      assert.equal(judgeConfigYaml('openai', null, null, 'low'), 'judge:\n  provider: "openai"\n  thinking: "low"\n');
    });

    test('[C4] judge-session runs `simman judge` with C4\'s command line and stores the judge\'s own report', async () => {
      setControl({ judgeUsage: { calls: 5, retries: 2, input_tokens: 3000, output_tokens: 400 } });
      writeIndex(ANY_CONTENT);
      clearProbes();
      const r = await runRunner('judge', judgeArgs({ '--model': 'gemini-2.5-flash', '--thinking': '0' }));
      assert.equal(r.status, 0, r.stderr);
      const argv = probeOf('judge')?.argv as string[];
      assert.equal(argv[1], IMG_REL);
      assert.equal(flag(argv, '--image-root'), UIQ_CAPTURE);
      assert.equal(flag(argv, '--view'), 'home');
      assert.equal(flag(argv, '--page-state'), 'loaded');
      assert.equal(flag(argv, '--build-id'), candidate);
      assert.equal(flag(argv, '--session'), 'proof-grade-home');
      assert.deepEqual(Object.keys(JSON.parse(flag(argv, '--context') ?? '{}')), ['size', 'scroll_stop', 'condition', 'build_sha']);
      for (const gone of ['--model', '--temperature', '--thinking']) assert.ok(!argv.includes(gone), gone);
      const dir = newest();
      assert.equal(readFileSync(flag(argv, '--config') ?? '', 'utf8'), 'judge:\n  provider: "google"\n  model: "gemini-2.5-flash"\n  thinking: 0\n');
      const stored = readJson(join(dir, 'judge-0.json'));
      assert.deepEqual(Object.keys(stored), ['schema', 'session', 'judged_at', 'images', 'view', 'page_state', 'context', 'persona', 'persona_hash', 'simman_sha', 'prompt_hash', 'rubric_hash', 'model', 'request', 'cells', 'findings', 'counted_findings', 'usage']);
      assert.deepEqual(stored, JSON.parse(readFileSync(join(dir, 'judge-0.stdout'), 'utf8')));
      // Every request counts in the ledger: calls + retries.
      const inv = (readJson(join(dir, 'session.json')).invocations as Record<string, unknown>[])[0];
      assert.equal(inv.calls, 7);
      setControl({});
    });

    test('[C4] judge-session stores no C4 file when the report has a key C4 does not name', async () => {
      setControl({ judgeExtra: { env: { HOME: '/x' } } });
      writeIndex(ANY_CONTENT);
      const r = await runRunner('judge', judgeArgs());
      assert.notEqual(r.status, 0);
      assert.match(r.stderr, /refused \[bad-judge-report\]/);
      assert.deepEqual(readdirSync(newest()).filter((n) => /^judge-\d+\.json$/.test(n)), []);
      setControl({});
    });

    // [simman-pr5 review 1] judge-session settles a report's usage only after every check and only when plausible.
    const worstUsd = (): number => 5 * 4 * readLimits(UIQ_REPO).max_cost_per_call_usd;
    const notApplied: [string, Record<string, unknown>, RegExp][] = [
      ['L1: 5 calls with 1 input and 1 output token', { judgeUsage: { calls: 5, retries: 0, input_tokens: 1, output_tokens: 1 } }, /not plausible \(fewer than 200 input tokens per call\)/],
      ['L2: 0 calls on an image whose row has criteria, exit 0', { judgeUsage: { calls: 0, retries: 0, input_tokens: 0, output_tokens: 0 } }, /not plausible \(fewer calls than the 1/],
      ['L3: negative input tokens', { judgeUsage: { calls: 5, retries: 0, input_tokens: -100000000, output_tokens: 10 } }, /refused \[bad-judge-report\].*whole numbers/],
      ['L4: plausible usage, but another simman_sha', { judgeExtra: { simman_sha: 'f'.repeat(40) } }, /refused \[bad-judge-report\].*simman_sha/],
      ['L4b: plausible usage, but a key C4 does not name', { judgeExtra: { debug: true } }, /refused \[bad-judge-report\].*keys C4 names/],
      ['L8: usage without retries', { judgeUsage: { calls: 5, input_tokens: 2000, output_tokens: 800 } }, /refused \[bad-judge-report\]/],
      // [simman-pr7-personas, PR 6 review nit 2] First attempts are bounded by the report: every ask with a valid score
      // made one (here all five asks hold a valid score), and there are at most --asks (5) of them.
      ['nit 2: 1 first attempt and 19 retries for five asks with a valid score', { judgeUsage: { calls: 1, retries: 19, input_tokens: 2000, output_tokens: 400 } }, /not plausible \(fewer first attempts than the 5 asks with a valid score\)/],
      ['nit 2: 6 first attempts for 5 asks', { judgeUsage: { calls: 6, retries: 0, input_tokens: 2000, output_tokens: 400 } }, /not plausible \(more first attempts than the 5 asks\)/],
      ['a cost above the invocation\'s worst case (50M output tokens)', { mode: 'high' }, /not plausible \(a cost above the reservation\)/],
      ['an off-scale median', { judgeExtra: { cells: [{ criterion: 'clarity', scores: [3, 3, 3, 3, 3], median: 9, range: [3, 3], valid_asks: 5, status: 'scored' }] } }, /refused \[bad-judge-report\].*median or range/],
      ['a finding with a bidirectional control', { judgeExtra: { findings: [{ ask: 0, criterion: 'clarity', severity: 'minor', region: 'top', text: 'a‮finding' }] } }, /refused \[bad-judge-report\].*findings\[0\]/],
    ];
    for (const [what, ctl, re] of notApplied) {
      test(`[review 1] judge-session: ${what}: the worst case stands, no C4 file, the ledger settled and under the ceiling`, async () => {
        setControl(ctl);
        writeIndex(ANY_CONTENT);
        const r = await runRunner('judge', judgeArgs());
        assert.notEqual(r.status, 0);
        assert.match(r.stderr, re);
        const dir = newest();
        assert.deepEqual(readdirSync(dir).filter((n) => /^judge-\d+\.json$/.test(n)), [], 'a C4 file was kept');
        const sid = dir.split('/').pop();
        const lines = ledgerText().trim().split('\n').map(parseLine).filter((l) => l.session_id === sid);
        assert.deepEqual(lines.map((l) => [l.phase, l.calls, l.input_tokens, l.output_tokens, l.estimated]), [['reserved', 20, 0, 0, true], ['settled', 20, 0, 0, true]]);
        assert.equal(lines[1].usd, worstUsd());
        assert.ok(ledgerSum(uiqPaths) < readLimits(UIQ_REPO).ceiling_usd);
        setControl({});
      });
    }

    test('[review 1] judge-session: plausible usage after every check settles measured (calls + retries)', async () => {
      setControl({ judgeUsage: { calls: 5, retries: 1, input_tokens: 2400, output_tokens: 300 } });
      writeIndex(ANY_CONTENT);
      const r = await runRunner('judge', judgeArgs());
      assert.equal(r.status, 0, r.stderr);
      const sid = newest().split('/').pop();
      const settled = ledgerText().trim().split('\n').map(parseLine).filter((l) => l.session_id === sid && l.phase === 'settled')[0];
      assert.deepEqual([settled.calls, settled.input_tokens, settled.output_tokens, settled.estimated], [6, 2400, 300, false]);
      setControl({});
    });

    test('[simman-pr6-look-step, PR 5 review nit 9] judge-session: a throttled image (5 calls, 15 token-less retries) settles measured; the floor counts first attempts', async () => {
      setControl({ judgeUsage: { calls: 5, retries: 15, input_tokens: 1500, output_tokens: 100 } });
      writeIndex(ANY_CONTENT);
      const r = await runRunner('judge', judgeArgs());
      assert.equal(r.status, 0, r.stderr);
      const dir = newest();
      assert.deepEqual(readdirSync(dir).filter((n) => /^judge-\d+\.json$/.test(n)), ['judge-0.json']);
      const settled = ledgerText().trim().split('\n').map(parseLine).filter((l) => l.session_id === dir.split('/').pop() && l.phase === 'settled')[0];
      assert.deepEqual([settled.calls, settled.input_tokens, settled.output_tokens, settled.estimated], [20, 1500, 100, false]);
      // Below 200 input tokens per first attempt the worst case still stands.
      setControl({ judgeUsage: { calls: 5, retries: 15, input_tokens: 999, output_tokens: 100 } });
      writeIndex(ANY_CONTENT);
      const low = await runRunner('judge', judgeArgs());
      assert.notEqual(low.status, 0);
      assert.match(low.stderr, /not plausible \(fewer than 200 input tokens per call\)/);
      setControl({});
    });

    test('[review 3] judge-session refuses --asks below 3 before anything runs', async () => {
      clearProbes();
      for (const asks of ['1', '2']) {
        const r = await runRunner('judge', judgeArgs({ '--asks': asks }));
        assert.equal(r.status, EXIT.usage);
        assert.match(r.stderr, /--asks must be 3 to 20/);
      }
      assert.deepEqual(probes(), []);
    });

    test('[C17, AC 11, 12] the PR 5 smoke run: the run holds no key, `simman judge` holds it, the report is exactly C4 with non-zero usage, a measured settled line, then the pin', async () => {
      assert.deepEqual(lintScenario(`scenarios/ui-quality/smoke/${STORY}.yaml`, readYaml(join(REPO, 'scenarios', 'ui-quality', 'smoke', `${STORY}.yaml`))), []);
      rmSync(pinFile, { force: true });
      clearProbes();
      setControl({ usage: USAGE_PR5, ledger: UIQ_LEDGER, pin: pinFile, pr5: {}, judgeUsage: { calls: 3, retries: 1, input_tokens: 2400, output_tokens: 300 } });
      const r = await runRunner('smoke', pr5Args());
      assert.equal(r.status, 0, r.stderr);
      const run = probeOf('run');
      const judge = probeOf('judge');
      assert.ok(run && judge, 'simman run or simman judge did not start');
      assert.equal(run.keyVar, null, 'the run held a key');
      assert.equal(judge.keyVar, 'GEMINI_API_KEY', 'the judge held no key');
      const argv = judge.argv as string[];
      assert.deepEqual([argv[1], flag(argv, '--view'), flag(argv, '--page-state'), flag(argv, '--build-id'), flag(argv, '--asks')], ['home.png', 'home', 'loaded', candidate, '3']);
      assert.deepEqual(JSON.parse(flag(argv, '--context') ?? '{}'), { size: 'desktop', scroll_stop: 0, condition: 'light', build_sha: null });
      assert.ok(argv.includes('--report'));
      const rec = readJson(join(newest(), 'smoke.json'));
      assert.equal((rec.judge as Record<string, unknown>).keys, 'exactly C4');
      assert.deepEqual(rec.usage, { calls: 4, input_tokens: 2400, output_tokens: 300 });
      assert.deepEqual(rec.settled, { calls: 4, input_tokens: 2400, output_tokens: 300, estimated: false });
      const sid = String(rec.session_id);
      const lines = ledgerText().trim().split('\n').map(parseLine).filter((l) => l.session_id === sid);
      assert.deepEqual(lines.map((l) => [l.phase, l.kind, l.story, l.calls, l.input_tokens, l.output_tokens, l.estimated]), [
        ['reserved', 'smoke', STORY, 12, 0, 0, true],
        ['settled', 'smoke', STORY, 4, 2400, 300, false],
      ]);
      assert.equal(lines[0].usd, 12 * readLimits(UIQ_REPO).max_cost_per_call_usd);
      assert.equal(lines[1].usd, Number((priceOf('gemini-3.5-flash-lite', 2400, 300) ?? priceOf('gemini-2.5-flash', 2400, 300) ?? -1).toFixed(6)));
      assert.equal(readFileSync(pinFile, 'utf8'), `${candidate}\n`);
      setControl({});
    });

    const failures: [string, Record<string, unknown>, RegExp][] = [
      ['the judge report has a key C4 does not name', { judgeExtra: { prompt: 'the whole prompt' } }, /refused \[bad-judge-report\]/],
      ['the judge report on stdout is not the --report file', { judgeFileDiffers: true }, /refused \[bad-judge-report\].*stdout/],
      ['the judge report names another build', { judgeExtra: { simman_sha: 'f'.repeat(40) } }, /refused \[bad-judge-report\].*simman_sha/],
      ['the judge report shows no tokens', { judgeUsage: { calls: 3, retries: 0, input_tokens: 0, output_tokens: 0 } }, /refused \[no-usage\]/],
      ['the judge report claims 1e15 input tokens', { judgeUsage: { calls: 3, retries: 0, input_tokens: 1e15, output_tokens: 10 } }, /refused \[implausible-usage\]/],
      ['the judge exits 1', { judgeExit: 1 }, /refused \[judge-failed\]/],
    ];
    for (const [what, ctl, re] of failures) {
      test(`[C17] the PR 5 smoke run fails, moves no pin and settles the whole reservation when ${what}`, async () => {
        writeFileSync(pinFile, `${baseSha}\n`);
        setControl({ usage: USAGE_PR5, pr5: {}, ...ctl });
        const r = await runRunner('smoke', pr5Args());
        assert.notEqual(r.status, 0);
        assert.match(r.stderr, re);
        assert.equal(readFileSync(pinFile, 'utf8'), `${baseSha}\n`, 'the pin moved');
        const sid = String(readJson(join(newest(), 'smoke.json')).session_id);
        const lines = ledgerText().trim().split('\n').map(parseLine).filter((l) => l.session_id === sid);
        assert.deepEqual(lines.map((l) => [l.phase, l.calls, l.estimated]), [['reserved', 12, true], ['settled', 12, true]]);
        writeFileSync(pinFile, `${candidate}\n`);
        setControl({});
      });
    }

    test('[C17] a SimMan without C4\'s `simman judge` is refused before the key; a scenario with a vision step cannot judge', async () => {
      writeFileSync(pinFile, `${baseSha}\n`);
      assert.ok(JUDGE_USAGE_RE.test(USAGE_PR5));
      setControl({ usage: USAGE_PR5.split('\n')[0] + '\n', pr5: {} });
      clearProbes();
      const before = resolverCalls();
      const r = await runRunner('smoke', pr5Args());
      assert.notEqual(r.status, 0);
      assert.match(r.stderr, /refused \[judge-unsupported\]/);
      assert.equal(resolverCalls(), before, 'a key was resolved');
      assert.equal(probeOf('run'), undefined);
      const vision = join(UIQ_REPO, 'scenarios', 'ui-quality', 'smoke', 'simman-pr4-provider-shape-judge-role.yaml');
      mkdirSync(dirname(vision), { recursive: true });
      copyFileSync(join(REPO, 'scenarios', 'ui-quality', 'smoke', 'simman-pr4-provider-shape-judge-role.yaml'), vision);
      const v = await runRunner('smoke', pr5Args().map((a) => (a === scen ? vision : a)));
      assert.equal(v.status, EXIT.usage);
      assert.match(v.stderr, /--judge-persona needs a scenario with no vision step/);
      assert.equal(readFileSync(pinFile, 'utf8'), `${baseSha}\n`);
      writeFileSync(pinFile, `${candidate}\n`);
      setControl({});
    });
  });

  // ------------------------------------------------------------------------------------ simman-pr6-look-step

  describe('simman-pr6-look-step: look images, one run per colour scheme, and the six-image smoke run', () => {
    const STORY = 'simman-pr6-look-step';
    const rel = `scenarios/ui-quality/smoke/${STORY}.yaml`;
    const scen = join(UIQ_REPO, rel);
    const pinFile = join(UIQ_REPO, 'scenarios', 'ui-quality', 'simman.pin');
    const USAGE_PR6 = 'usage: simman run <scenario> [--read-only] [--allow-origin <origin>] [--report <file>] [--build-id <id>] [--skip-verify] [--color-scheme <light|dark>] [--json]\n';
    const pr6Args = (extra: string[] = []): string[] => ['--story', STORY, '--mode', 'look', '--scenario', scen, '--simman', UIQ_WT, '--candidate', candidate,
      '--device', '1440x900', '--out', UIQ_OUT, '--color-scheme', 'light', '--color-scheme', 'dark', ...extra];
    const runProbes = (): Record<string, unknown>[] => probes().filter((p) => (p.argv as string[])[0] === 'run');
    const header = (w: number, h: number, tag: string): Buffer => {
      const b = Buffer.alloc(40);
      Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(b);
      b.writeUInt32BE(w, 16);
      b.writeUInt32BE(h, 20);
      b.write(tag, 24);
      return b;
    };
    before(() => {
      mkdirSync(dirname(scen), { recursive: true });
      copyFileSync(join(REPO, rel), scen);
    });

    test('[AC 1, C1] the scenario is a goto and one look with stops 0, 0.5 and 1; the lint passes it and refuses a judging look', () => {
      const doc = readYaml(join(REPO, rel));
      assert.deepEqual(lintScenario(rel, doc), []);
      const steps = scenarioSteps(doc);
      assert.deepEqual(steps.map((x) => [x.act, x.name, x.stops]), [['goto', null, undefined], ['look', 'states-table', 3]]);
      assert.equal(((doc as { steps: { do: { stops: number[] } }[] }).steps[1].do.stops).join(','), '0,0.5,1');
      // A look stores: no call, under --skip-verify or not.
      assert.equal(impliedCalls(steps, true), 0);
      assert.equal(callsOf(steps, true), 0);
      assert.equal(callsOf([{ act: 'look', path: null, name: 'x', stops: 3 }], false), 0);
      // The lint refuses a look that names a rubric or a persona (it would hold a key and read host files).
      for (const extra of [{ rubric: 'r.yaml' }, { persona: 'p.yaml' }, { rubric: 'r.yaml', persona: 'p.yaml', view: 'home', page_state: 'loaded' }]) {
        const bad = { id: 'x', steps: [{ action: 'a', expected: 'b', do: { look: 'home', stops: [0], ...extra } }] };
        assert.deepEqual(lintScenario('scenarios/ui-quality/x.yaml', bad).map((f) => f.rule), ['look-judge'], JSON.stringify(extra));
      }
    });

    test('[C17] runArgs passes --color-scheme; parseSmokeArgs takes it repeatably', () => {
      const st: InstanceState = { file: '', instance: '', base_url: 'http://127.0.0.1:3311', port: 3311, pid: 1, pgid: 1, mode: 'look', data: 'fixture', content_sha256: '', seed_id: null, viewer_url: null, guide_url: null, guide_host_url: null };
      const args = runArgs({ scenario: 's.yaml', st, device: '1440x900', captures: '/c', usage: USAGE_PR6, storageState: null, readOnly: true, report: { file: '/r/run-report-dark.json', buildId: candidate }, skipVerify: true, colorScheme: 'dark' });
      assert.deepEqual(args.slice(-2), ['--color-scheme', 'dark']);
      assert.ok(!runArgs({ scenario: 's.yaml', st, device: '1440x900', captures: '/c', usage: USAGE_PR6, storageState: null }).includes('--color-scheme'));
      assert.deepEqual(parseSmokeArgs(pr6Args()).colorSchemes, ['light', 'dark']);
      assert.deepEqual(parseSmokeArgs(pr6Args().slice(0, -4)).colorSchemes, []);
    });

    test('[AC 7] checkLookImages: exactly 0.png to n-1.png, pairwise different', () => {
      const dir = join(UIQ_SCRATCH, 'look-images');
      const put = (name: string, files: Record<string, Buffer>): void => {
        rmSync(join(dir, name), { recursive: true, force: true });
        mkdirSync(join(dir, name), { recursive: true });
        for (const [f, b] of Object.entries(files)) writeFileSync(join(dir, name, f), b);
      };
      put('ok', { '0.png': header(1440, 900, 'a'), '1.png': header(1440, 900, 'b'), '2.png': header(1440, 900, 'c') });
      assert.deepEqual(checkLookImages(dir, 'ok', 3), [0, 1, 2].map((k) => join(dir, 'ok', `${k}.png`)));
      put('same', { '0.png': header(1440, 900, 'a'), '1.png': header(1440, 900, 'a'), '2.png': header(1440, 900, 'c') });
      assert.throws(() => checkLookImages(dir, 'same', 3), /look-not-scrolled/);
      put('missing', { '0.png': header(1440, 900, 'a'), '2.png': header(1440, 900, 'c') });
      assert.throws(() => checkLookImages(dir, 'missing', 3), /look-images/);
      put('extra', { '0.png': header(1440, 900, 'a'), '1.png': header(1440, 900, 'b'), '2.png': header(1440, 900, 'c'), '0.judge.json': Buffer.from('{}') });
      assert.throws(() => checkLookImages(dir, 'extra', 3), /look-images/);
      put('by-fraction', { '0.png': header(1440, 900, 'a'), '0.5.png': header(1440, 900, 'b'), '1.png': header(1440, 900, 'c') });
      assert.throws(() => checkLookImages(dir, 'by-fraction', 3), /look-images/);
      assert.throws(() => checkLookImages(dir, 'no-such-look', 3), /no-capture/);
      rmSync(dir, { recursive: true, force: true });
    });

    test('[C17, AC 7, 8] the PR 6 smoke run: two runs (light, dark) with no key, six viewport images, one settled calls-0 line, then the pin', async () => {
      rmSync(pinFile, { force: true });
      clearProbes();
      setControl({ usage: USAGE_PR6, ledger: UIQ_LEDGER, pin: pinFile, pr6: {} });
      const r = await runRunner('smoke', pr6Args());
      assert.equal(r.status, 0, r.stderr);
      const runs = runProbes();
      assert.equal(runs.length, 2, 'not one run per scheme');
      const schemes = runs.map((p) => { const a = p.argv as string[]; return a[a.indexOf('--color-scheme') + 1]; }).sort();
      assert.deepEqual(schemes, ['dark', 'light']);
      for (const p of runs) {
        const argv = p.argv as string[];
        for (const f of ['--read-only', '--skip-verify', '--report', '--build-id', '--allow-origin', '--color-scheme']) assert.ok(argv.includes(f), f);
        assert.equal(p.keyVar, null, 'a run held a key');
      }
      const rec = readJson(join(newest(), 'smoke.json'));
      const images = rec.images as Record<string, unknown>[];
      assert.deepEqual(images.map((x) => [x.path, x.condition, x.scroll_stop, x.kind, x.view]), [
        ['light/states-table/0.png', 'light', 0, 'viewport', 'states-table'], ['light/states-table/1.png', 'light', 1, 'viewport', 'states-table'], ['light/states-table/2.png', 'light', 2, 'viewport', 'states-table'],
        ['dark/states-table/0.png', 'dark', 0, 'viewport', 'states-table'], ['dark/states-table/1.png', 'dark', 1, 'viewport', 'states-table'], ['dark/states-table/2.png', 'dark', 2, 'viewport', 'states-table'],
      ]);
      assert.deepEqual(rec.look_images, { light: 3, dark: 3 });
      assert.equal((rec.runs as unknown[]).length, 2);
      for (const x of images) assert.ok(existsSync(join(UIQ_OUT, 'capture', String(x.path))), String(x.path));
      assert.equal(rec.owner_decision, undefined, 'a keyless run needs no owner decision');
      const sid = String(rec.session_id);
      const lines = ledgerText().trim().split('\n').map(parseLine).filter((l) => l.session_id === sid);
      assert.deepEqual(lines.map((l) => [l.phase, l.kind, l.story, l.calls, l.usd]), [['settled', 'smoke', STORY, 0, 0]]);
      assert.equal(readFileSync(pinFile, 'utf8'), `${candidate}\n`);
      setControl({});
    });

    const failures: [string, Record<string, unknown>, RegExp][] = [
      ['the three images of a scheme are identical (the page did not scroll)', { pr6: { same: true } }, /refused \[look-not-scrolled\]/],
      ['an image is not the viewport size', { pr6: { size: [1440, 2400] } }, /refused \[capture-size\]/],
      ['a stop has no image', { pr6: { missing: 1 } }, /refused \[look-images\]/],
      ['the look folder holds another file', { pr6: { extra: true } }, /refused \[look-images\]/],
      ['the dark run fails', { pr6: { failScheme: 'dark' } }, /refused \[run-failed\]/],
      ['the pinned SimMan has no --color-scheme', { pr6: {}, usage: USAGE_PR6.replace(' [--color-scheme <light|dark>]', '') }, /refused \[color-scheme-unsupported\]/],
    ];
    for (const [what, ctl, re] of failures) {
      test(`[C17] the PR 6 smoke run fails and moves no pin when ${what}`, async () => {
        writeFileSync(pinFile, `${baseSha}\n`);
        setControl({ usage: USAGE_PR6, ...ctl });
        const r = await runRunner('smoke', pr6Args());
        assert.notEqual(r.status, 0);
        assert.match(r.stderr, re);
        assert.equal(readFileSync(pinFile, 'utf8'), `${baseSha}\n`, 'the pin moved');
        writeFileSync(pinFile, `${candidate}\n`);
        setControl({});
      });
    }

    test('[C17] --color-scheme takes light or dark once each, and only for a run that holds no key', async () => {
      writeFileSync(pinFile, `${baseSha}\n`);
      setControl({ usage: USAGE_PR6, pr6: {} });
      clearProbes();
      for (const extra of [['--color-scheme', 'blue'], ['--color-scheme', 'light']]) {
        const r = await runRunner('smoke', [...pr6Args(), ...extra]);
        assert.equal(r.status, EXIT.usage, extra.join(' '));
        assert.match(r.stderr, /--color-scheme is light or dark, each at most once/);
      }
      const persona = join(REPO, 'scenarios', 'ui-quality', 'personas', 'desktop-operator.yaml');
      const j = await runRunner('smoke', [...pr6Args(), '--key-ref', 'stand-in-entry', '--judge-persona', persona]);
      assert.equal(j.status, EXIT.usage);
      assert.match(j.stderr, /--color-scheme needs a run that holds no key/);
      assert.deepEqual(runProbes(), []);
      assert.equal(readFileSync(pinFile, 'utf8'), `${baseSha}\n`);
      writeFileSync(pinFile, `${candidate}\n`);
      setControl({});
    });
  });

  // ------------------------------------------------------------------------------------ simman-pr7-personas

  describe('simman-pr7-personas: a run with --persona and no --device, its storage-state rule, and the smoke run', () => {
    const STORY = 'simman-pr7-personas';
    const rel = `scenarios/ui-quality/smoke/${STORY}.yaml`;
    const scen = join(UIQ_REPO, rel);
    const pinFile = join(UIQ_REPO, 'scenarios', 'ui-quality', 'simman.pin');
    const phone = join(REPO, 'scenarios', 'ui-quality', 'personas', 'phone-check-in.yaml');
    const USAGE_PR7 = 'usage: simman run <scenario> [--read-only] [--allow-origin <origin>] [--report <file>] [--build-id <id>] [--skip-verify] [--color-scheme <light|dark>] [--json]\n'
      + '  --persona <file>      (run) take the device and, when the file names one, the\n';
    const pr7Args = (persona = phone, extra: string[] = []): string[] => ['--story', STORY, '--mode', 'look', '--scenario', scen, '--simman', UIQ_WT, '--candidate', candidate,
      '--persona', persona, '--out', UIQ_OUT, ...extra];
    const runProbes = (): Record<string, unknown>[] => probes().filter((p) => (p.argv as string[])[0] === 'run');
    const flag = (argv: string[], f: string): string | undefined => argv[argv.indexOf(f) + 1];
    /** A persona file in scratch (outside the repository) from the phone persona, with `extra` lines. */
    const scratchPersona = (name: string, replace: [RegExp, string][] = []): string => {
      const dir = join(UIQ_SCRATCH, 'pr7-personas');
      mkdirSync(dir, { recursive: true });
      const f = join(dir, name);
      writeFileSync(f, replace.reduce((t, [re, to]) => t.replace(re, to), readFileSync(phone, 'utf8')));
      return f;
    };
    before(() => {
      mkdirSync(dirname(scen), { recursive: true });
      copyFileSync(join(REPO, rel), scen);
    });

    test('[AC 7, SEC MOD-4] the scenario is a goto and a viewport capture; it and the phone persona pass the lint; the persona names no storage state', () => {
      const doc = readYaml(join(REPO, rel));
      assert.deepEqual(lintScenario(rel, doc), []);
      assert.deepEqual(scenarioSteps(doc).map((x) => [x.act, x.name, x.viewport]), [['goto', null, undefined], ['capture', 'home', true]]);
      const prel = 'scenarios/ui-quality/personas/phone-check-in.yaml';
      assert.deepEqual(lintScenario(prel, readYaml(phone)), []);
      const p = readRunPersona(phone, { sizes: loadSizes(), lintRel: prel });
      assert.deepEqual([p.id, p.device, p.size, p.storageState], ['phone-check-in', '390x844@2,touch', 'phone', null]);
      // The lint refuses a committed persona that names a storage state.
      assert.deepEqual(lintScenario(prel, { ...(readYaml(phone) as object), storage_state: 'secrets/state.json' }).map((f) => f.rule), ['storage-state']);
    });

    test('[C17] --persona in place of --device: parseSmokeArgs, runArgs and the usage pattern', () => {
      assert.equal(parseSmokeArgs(pr7Args()).persona, phone);
      assert.equal(parseSmokeArgs(pr7Args()).device, '');
      assert.throws(() => parseSmokeArgs([...pr7Args(), '--device', '1440x900']), /exactly one of --device and --persona/);
      assert.throws(() => parseSmokeArgs(pr7Args().filter((a, i, all) => a !== '--persona' && all[i - 1] !== '--persona')), /exactly one of --device and --persona/);
      const st: InstanceState = { file: '', instance: '', base_url: 'http://127.0.0.1:3311', port: 3311, pid: 1, pgid: 1, mode: 'look', data: 'fixture', content_sha256: '', seed_id: null, viewer_url: null, guide_url: null, guide_host_url: null };
      const args = runArgs({ scenario: 's.yaml', st, device: '390x844@2,touch', captures: '/c', usage: USAGE_PR7, storageState: null, readOnly: true, report: { file: '/r/run-report.json', buildId: candidate }, skipVerify: true, persona: '/s/run-persona.yaml' });
      assert.ok(!args.includes('--device'), 'a persona run got --device');
      assert.equal(flag(args, '--persona'), '/s/run-persona.yaml');
      for (const f of ['--read-only', '--skip-verify', '--report', '--allow-origin']) assert.ok(args.includes(f), f);
      assert.ok(runArgs({ scenario: 's.yaml', st, device: '1440x900', captures: '/c', usage: USAGE_PR7, storageState: null }).includes('--device'));
      assert.ok(RUN_PERSONA_USAGE_RE.test(USAGE_PR7));
      // A usage that lists --persona only for `simman judge` is not enough.
      assert.ok(!RUN_PERSONA_USAGE_RE.test('  simman judge <image>... --rubric <file> --persona <file> --view <id>\n'));
      assert.equal(deviceText('390x844@2,touch'), '390x844@2,touch');
      assert.equal(deviceText('390x844@1,touch'), '390x844,touch');
      assert.equal(deviceText('1440x900@2.0'), '1440x900@2');
      assert.equal(deviceText('phone'), null);
    });

    const ro = (): { sizes: ReturnType<typeof loadSizes>; lintRel: null } => ({ sizes: loadSizes(), lintRel: null });

    test('[C15, review 2] readRunPersona: the device must be exactly the size the persona names; a null, missing or unknown size is refused', () => {
      assert.throws(() => readRunPersona(scratchPersona('no-device.yaml', [[/^device:.*$/m, 'device: null']]), ro()), /bad-persona.*device is not a device string/);
      // size: phone with a device that is not the phone size of the table.
      for (const [name, dev] of [['scale-100.yaml', '390x844@100,touch'], ['huge.yaml', '100000x100000'], ['desk-device.yaml', '1440x900'], ['no-touch.yaml', '390x844@2']] as const) {
        assert.throws(() => readRunPersona(scratchPersona(name, [[/^device:.*$/m, `device: "${dev}"`]]), ro()), /bad-persona.*device is not the size the field size names/, dev);
      }
      // No size, a null size, an unknown size.
      assert.throws(() => readRunPersona(scratchPersona('no-size.yaml', [[/^size:.*\n/m, '']]), ro()), /bad-persona.*size is not a size id/);
      assert.throws(() => readRunPersona(scratchPersona('null-size.yaml', [[/^size:.*$/m, 'size: null']]), ro()), /bad-persona.*size is not a size id/);
      assert.throws(() => readRunPersona(scratchPersona('odd-size.yaml', [[/^size:.*$/m, 'size: wristwatch']]), ro()), /bad-persona.*size is not a size id/);
      assert.throws(() => readRunPersona(join(UIQ_SCRATCH, 'no-such-persona.yaml'), ro()), /bad-persona.*cannot be opened: ENOENT/);
      const rel2 = readRunPersona(scratchPersona('relative.yaml', [[/^storage_state:.*$/m, 'storage_state: state.json']]), ro());
      assert.equal(rel2.storageState, join(UIQ_SCRATCH, 'pr7-personas', 'state.json'), 'a relative storage_state is read from the persona folder');
    });

    test('[review 1] readRunPersona reads once: a FIFO, /dev/zero, a link and an oversized file are refused without blocking or reading them all', () => {
      const dir = join(UIQ_SCRATCH, 'pr7-personas');
      mkdirSync(dir, { recursive: true });
      const fifo = join(dir, 'fifo.yaml');
      rmSync(fifo, { force: true });
      assert.equal(spawnSync('mkfifo', [fifo]).status, 0);
      const t0 = Date.now();
      assert.throws(() => readRunPersona(fifo, ro()), /bad-persona.*not a regular file/);
      const zero = join(dir, 'zero.yaml');
      rmSync(zero, { force: true });
      symlinkSync('/dev/zero', zero);
      assert.throws(() => readRunPersona(zero, ro()), /bad-persona.*cannot be opened: ELOOP/);
      const link = join(dir, 'link.yaml');
      rmSync(link, { force: true });
      symlinkSync(phone, link);
      assert.throws(() => readRunPersona(link, ro()), /bad-persona.*cannot be opened: ELOOP/, 'a link to a good persona is refused too');
      const big = join(dir, 'big.yaml');
      writeFileSync(big, `${readFileSync(phone, 'utf8')}\n# ${'x'.repeat(70 * 1024)}\n`);
      assert.throws(() => readRunPersona(big, ro()), /bad-persona.*over the 65536-byte/);
      assert.ok(Date.now() - t0 < 10_000, 'a refusal blocked');
      for (const f of [fifo, zero, link, big]) rmSync(f, { force: true });
    });

    test('[review 1] readRunPersona under a concurrent rewrite: the bytes handed on are exactly the bytes checked', async () => {
      const file = scratchPersona('racing.yaml');
      const safe = readFileSync(phone, 'utf8');
      const evil = safe.replace(/^storage_state:.*$/m, 'storage_state: "/outside/the/instance/state.json"');
      assert.notEqual(safe, evil);
      // A worker rewrites the file as fast as it can, alternating the two contents.
      const { Worker } = await import('node:worker_threads');
      const w = new Worker(`const { parentPort, workerData } = require('node:worker_threads'); const fs = require('node:fs');
        let stop = false; parentPort.on('message', () => { stop = true; });
        (function loop() { for (let i = 0; i < 200 && !stop; i++) fs.writeFileSync(workerData.file, i % 2 ? workerData.evil : workerData.safe);
          if (stop) { parentPort.postMessage('done'); return; } setImmediate(loop); })();`, { eval: true, workerData: { file, safe, evil } });
      let ok = 0, refused = 0, outside = 0;
      const t0 = Date.now();
      try {
        while (Date.now() - t0 < 3000) {
          let p;
          try { p = readRunPersona(file, ro()); } catch { refused++; continue; }
          ok++;
          const handed = p.bytes.toString('utf8');
          // The check and the copy agree: a storage state is named exactly when the bytes handed on name it.
          assert.equal(handed.includes('/outside/the/instance/'), p.storageState !== null);
          if (p.storageState !== null) outside++;
        }
      } finally {
        await new Promise<void>((res) => { w.once('message', () => res()); w.postMessage('stop'); });
        await w.terminate();
      }
      assert.ok(ok > 50, `too few reads succeeded (${ok}, ${refused} refused)`);
      assert.ok(outside > 0 && outside < ok, 'the race did not alternate');
    });

    test('[C17, AC 7, 8] the PR 7 smoke run: --persona and no --device, the report names the persona\'s device, one settled calls-0 line, then the pin', async () => {
      rmSync(pinFile, { force: true });
      clearProbes();
      setControl({ usage: USAGE_PR7, ledger: UIQ_LEDGER, pin: pinFile, pr7: {} });
      const r = await runRunner('smoke', pr7Args());
      assert.equal(r.status, 0, r.stderr);
      const runs = runProbes();
      assert.equal(runs.length, 1);
      const argv = runs[0].argv as string[];
      assert.ok(!argv.includes('--device'), 'the run got --device');
      for (const f of ['--persona', '--read-only', '--skip-verify', '--report', '--build-id', '--allow-origin']) assert.ok(argv.includes(f), f);
      assert.equal(readFileSync(flag(argv, '--persona') ?? '', 'utf8'), readFileSync(phone, 'utf8'), 'the run did not get the persona\'s bytes');
      assert.ok(!argv.includes('--storage-state'));
      assert.equal(runs[0].keyVar, null, 'the run held a key');
      const rec = readJson(join(newest(), 'smoke.json'));
      assert.deepEqual(rec.persona, { id: 'phone-check-in', device: '390x844@2,touch', size: 'phone', storage_state: null });
      assert.equal((rec.run_report as Record<string, unknown>).device, '390x844@2,touch');
      const images = rec.images as Record<string, unknown>[];
      assert.deepEqual(images.map((x) => [x.path, x.kind, x.size]), [['home.png', 'viewport', 'phone']]);
      assert.deepEqual(pngSize(readFileSync(join(UIQ_OUT, 'capture', 'home.png'))), { width: 780, height: 1688 });
      assert.equal(readJson(join(UIQ_OUT, 'capture', 'index.json')).device, '390x844@2,touch');
      const sid = String(rec.session_id);
      const lines = ledgerText().trim().split('\n').map(parseLine).filter((l) => l.session_id === sid);
      assert.deepEqual(lines.map((l) => [l.phase, l.kind, l.story, l.calls, l.usd]), [['settled', 'smoke', STORY, 0, 0]]);
      assert.equal(readFileSync(pinFile, 'utf8'), `${candidate}\n`);
      setControl({});
    });

    const failures: [string, Record<string, unknown>, RegExp][] = [
      ['the run report names another device', { pr7: { device: '1440x900' } }, /refused \[device-not-persona\]/],
      ['the capture is not the persona\'s viewport', { pr7: { size: [1440, 900] } }, /refused \[capture-size\]/],
      ['the pinned SimMan\'s run has no --persona', { pr7: {}, usage: USAGE_PR7.split('\n')[0] + '\n  simman judge <image>... --rubric <file> --persona <file> --view <id>\n' }, /refused \[persona-unsupported\]/],
    ];
    for (const [what, ctl, re] of failures) {
      test(`[C17] the PR 7 smoke run fails and moves no pin when ${what}`, async () => {
        writeFileSync(pinFile, `${baseSha}\n`);
        setControl({ usage: USAGE_PR7, ...ctl });
        const r = await runRunner('smoke', pr7Args());
        assert.notEqual(r.status, 0);
        assert.match(r.stderr, re);
        assert.equal(readFileSync(pinFile, 'utf8'), `${baseSha}\n`, 'the pin moved');
        writeFileSync(pinFile, `${candidate}\n`);
        setControl({});
      });
    }

    test('[SEC MOD-4] a persona whose storage state resolves outside the instance folder is refused before SimMan starts', async () => {
      writeFileSync(pinFile, `${baseSha}\n`);
      const st = standStart();
      const outside = join(UIQ_SCRATCH, 'pr7-personas', 'state.json');
      mkdirSync(dirname(outside), { recursive: true });
      writeFileSync(outside, '{}');
      // Relative to the persona's folder, and absolute: both outside the instance.
      for (const [name, value] of [['out-rel.yaml', 'state.json'], ['out-abs.yaml', outside], ['out-up.yaml', '../../repo/x.json']] as const) {
        clearProbes();
        setControl({ usage: USAGE_PR7, pr7: {} });
        const r = await runRunner('smoke', pr7Args(scratchPersona(name, [[/^storage_state:.*$/m, `storage_state: ${JSON.stringify(value)}`]]), ['--state', st]));
        assert.notEqual(r.status, 0, name);
        assert.match(r.stderr, /refused \[storage-state-outside-instance\]/, name);
        assert.deepEqual(runProbes(), [], `${name}: simman run was started`);
      }
      assert.equal(readFileSync(pinFile, 'utf8'), `${baseSha}\n`);
      writeFileSync(pinFile, `${candidate}\n`);
      setControl({});
    });

    test('[SEC MOD-4] a persona inside the repository that names a storage state is refused by the lint before SimMan starts', async () => {
      writeFileSync(pinFile, `${baseSha}\n`);
      const committed = join(UIQ_REPO, 'scenarios', 'ui-quality', 'personas', 'pr7-signed-in.yaml');
      mkdirSync(dirname(committed), { recursive: true });
      writeFileSync(committed, readFileSync(phone, 'utf8').replace(/^storage_state:.*$/m, 'storage_state: state.json'));
      clearProbes();
      setControl({ usage: USAGE_PR7, pr7: {} });
      const r = await runRunner('smoke', pr7Args(committed));
      assert.notEqual(r.status, 0);
      assert.match(r.stderr, /refused \[scenario-lint\].*storage-state/);
      assert.deepEqual(runProbes(), []);
      rmSync(committed, { force: true });
      writeFileSync(pinFile, `${candidate}\n`);
      setControl({});
    });

    test('[SEC MOD-4] a persona storage state inside the instance folder is checked and passed as --storage-state', async () => {
      writeFileSync(pinFile, `${baseSha}\n`);
      const st = standStart();
      const inst = dirname(st);
      const inside = join(inst, 'pr7-state.json');
      writeFileSync(inside, '{}');
      clearProbes();
      setControl({ usage: USAGE_PR7, ledger: UIQ_LEDGER, pin: pinFile, pr7: {} });
      const r = await runRunner('smoke', pr7Args(scratchPersona('inside.yaml', [[/^storage_state:.*$/m, `storage_state: ${JSON.stringify(inside)}`]]), ['--state', st]));
      assert.equal(r.status, 0, r.stderr);
      const argv = runProbes()[0].argv as string[];
      assert.equal(flag(argv, '--storage-state'), realpathSync(inside));
      assert.equal((readJson(join(newest(), 'smoke.json')).persona as Record<string, unknown>).storage_state, 'named');
      rmSync(inside, { force: true });
      writeFileSync(pinFile, `${candidate}\n`);
      setControl({});
    });
  });

  // ------------------------------------------------------------------------------------ security review fixes

  describe('security review fixes', () => {
    const pinFile = join(UIQ_REPO, 'scenarios', 'ui-quality', 'simman.pin');
    const smokeArgs = (): string[] => ['--story', 'proof-grade-home', '--mode', 'look',
      '--scenario', join(UIQ_REPO, 'scenarios', 'ui-quality', 'proof', 'home.yaml'), '--simman', UIQ_WT, '--candidate', candidate,
      '--device', '1440x900', '--out', UIQ_OUT, '--key-ref', 'stand-in-entry'];
    const escaped = (t: string): string => Array.from(t).map((ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`).join('');
    /** No file under `dir` holds the key: as bytes, as escapes, or once decoded. */
    function assertNoKeyIn(dir: string): void {
      for (const f of filesIn(dir)) {
        const t = readFileSync(f, 'utf8');
        assert.ok(!t.includes(CANARY_KEY) && !t.includes(escaped(CANARY_KEY)), `${f} holds the key`);
        try {
          assert.ok(!JSON.stringify(JSON.parse(t)).includes(CANARY_KEY), `${f} holds the key once decoded`);
        } catch (e) {
          if (e instanceof assert.AssertionError) throw e;
        }
      }
    }
    const settledOf = (sid: string | undefined) => ledgerText().trim().split('\n').map(parseLine).filter((l) => l.session_id === sid && l.phase === 'settled');

    test('[review 1] a key the judge child writes only as \\u escapes: exit 6, every file that holds it deleted, no C4 file, nothing printed', async () => {
      setControl({ mode: 'leak-escaped' });
      writeIndex(ANY_CONTENT);
      const r = await runRunner('judge', judgeArgs());
      assert.equal(r.status, EXIT.keyLeak, r.stderr);
      assert.ok(r.stderr.includes(LEAK_MESSAGE));
      assert.ok(!r.stdout.includes(CANARY_KEY) && !r.stderr.includes(CANARY_KEY) && !r.stderr.includes(escaped(CANARY_KEY)));
      const dir = newest();
      assertNoKeyIn(dir);
      assert.ok(!existsSync(join(dir, 'judge-0.stdout')), 'the escaped report on stdout was not deleted');
      assert.ok(!existsSync(join(dir, 'cwd-judge-0', 'escaped-report.json')), 'the escaped report file was not deleted');
      assert.deepEqual(readdirSync(dir).filter((n) => /^judge-\d+\.json$/.test(n) || n === 'session.json'), []);
      setControl({});
    });

    test('[review 1] smoke: an escaped key in the run report fails with exit 6; smoke.json is written checked; no pin', async () => {
      writeFileSync(pinFile, `${baseSha}\n`);
      setControl({ mode: 'leak-escaped' });
      const r = await runRunner('smoke', smokeArgs());
      assert.equal(r.status, EXIT.keyLeak, r.stderr);
      assert.ok(!r.stderr.includes(CANARY_KEY) && !r.stderr.includes(escaped(CANARY_KEY)));
      const dir = newest();
      assertNoKeyIn(dir);
      assert.ok(existsSync(join(dir, 'smoke.json')), 'the run record was not written');
      assert.equal(readFileSync(pinFile, 'utf8'), `${baseSha}\n`);
      writeFileSync(pinFile, `${candidate}\n`);
      setControl({});
    });

    test('[review 1] runner messages name a report field, never its value (flowPassed, page_origin)', async () => {
      writeFileSync(pinFile, `${baseSha}\n`);
      setControl({ flowPassed: false, stepsPassed: 'uiq-report-value-marker' });
      const r = await runRunner('smoke', smokeArgs());
      assert.notEqual(r.status, 0);
      assert.match(r.stderr, /refused \[run-failed\]: .*field flowPassed/);
      assert.ok(!r.stderr.includes('uiq-report-value-marker'));
      setControl({ pageOrigin: 'http://uiq-origin-value-marker.invalid' });
      const o = await runRunner('smoke', smokeArgs());
      assert.match(o.stderr, /refused \[foreign-origin\]: the field steps\[0\]\.page_origin/);
      assert.ok(!o.stderr.includes('uiq-origin-value-marker'));
      writeFileSync(pinFile, `${candidate}\n`);
      setControl({});
    });

    test('[review 2] the runner\'s own core dumps are off before a key is held; if prlimit fails, no key is resolved', async () => {
      clearProbes();
      setControl({});
      writeIndex(ANY_CONTENT);
      const ok = await runRunner('judge', judgeArgs());
      assert.equal(ok.status, 0, ok.stderr);
      const p = probes().find((x) => (x.argv as string[])[0] === 'judge');
      assert.ok(p, 'the stand-in did not run');
      assert.match(String(p.runnerCore), /^Max core file size\s+0\s+0\s/, 'the runner holding the key may dump core');
      entryPrlimit = '/bin/false';
      try {
        clearProbes();
        const calls = resolverCalls();
        const r = await runRunner('judge', judgeArgs());
        assert.equal(r.status, EXIT.noKey, r.stderr);
        assert.match(r.stderr, /refused \[core-dumps-on\]/);
        assert.equal(resolverCalls(), calls, 'the resolver was started');
        assert.deepEqual(probes(), []);
        assert.deepEqual(settledOf(newest().split('/').pop()).map((l) => l.calls), [0], 'a refused key settles calls 0');
      } finally {
        entryPrlimit = '/usr/bin/prlimit';
      }
    });

    test('[review 3] unknown call counts settle at the worst case: judge without a report, smoke without a report; vision steps count their retries', async () => {
      setControl({ mode: 'noreport' });
      writeIndex(ANY_CONTENT);
      const limits = readLimits(UIQ_REPO);
      const j = await runRunner('judge', judgeArgs({ '--asks': '5' }));
      // [calibration-run review round 3, finding H] The image without a report counts as unscored (all of this
      // session's cells): judged again once, then stopped for unscored cells; each session settles at the worst case.
      assert.equal(j.status, EXIT.unscored, j.stderr);
      assert.match(j.stderr, /1 cell\(s\) of failed images counted unscored\); the session is judged again from the start/);
      const js = settledOf(newest().split('/').pop());
      assert.deepEqual(js.map((l) => [l.calls, l.estimated, l.usd]), [[5 * 4, true, Math.round(20 * limits.max_cost_per_call_usd * 1e6) / 1e6]]);
      writeFileSync(pinFile, `${baseSha}\n`);
      const sm = await runRunner('smoke', smokeArgs());
      assert.notEqual(sm.status, 0);
      const ss = settledOf(newest().split('/').pop());
      assert.deepEqual(ss.map((l) => [l.kind, l.calls, l.estimated]), [['smoke', 1 * 4, true]], 'the smoke run without a report settles its reservation');
      writeFileSync(pinFile, `${candidate}\n`);
      setControl({});
      // A vision step counts 3 tap attempts of up to 3 grounding calls, and its verify; a fatal entry is unknown.
      const steps = scenarioSteps({ steps: [{ do: { goto: '/' } }, { do: { vision: 'the Measure button' } }, { do: { capture: 'x' } }] });
      assert.equal(VISION_STEP_CALLS, 10);
      assert.equal(reportCalls({ steps: [{ how: 'native' }, { how: 'vision' }, { how: 'native', capture: 'x' }] }, steps), 1 + 10 + 0);
      assert.equal(reportCalls({ steps: [{ how: 'native' }, { fatal: 'boom' }] }, steps), null);
      assert.equal(reportCalls(null, steps), null);
    });

    /** A taker process: holds the ledger lock for `holdMs`, logging "in"/"out" with its pid and the time. */
    function taker(log: string, holdMs: number): ReturnType<typeof spawn> {
      const src = `import { appendFileSync } from 'node:fs';
import { withLock } from ${JSON.stringify(join(REPO, 'scripts', 'ui-quality', 'ledger.ts'))};
withLock(${JSON.stringify(UIQ_LEDGER)}, () => {
  appendFileSync(${JSON.stringify(log)}, 'in ' + process.pid + ' ' + Date.now() + '\\n');
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${holdMs});
  appendFileSync(${JSON.stringify(log)}, 'out ' + process.pid + ' ' + Date.now() + '\\n');
});`;
      const f = join(UIQ, `taker-${holdMs}.mts`);
      writeFileSync(f, src);
      return spawn(process.execPath, ['--import', TSX, f], { stdio: 'ignore' });
    }
    const exited = (c: ReturnType<typeof spawn>): Promise<number | null> => new Promise((res) => {
      if (c.exitCode !== null || c.signalCode !== null) res(c.exitCode);
      else c.on('close', (code) => res(code));
    });
    const logEvents = (log: string): string[][] => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => l.split(' ')) : []);
    async function until(cond: () => boolean, ms: number): Promise<boolean> {
      const end = Date.now() + ms;
      while (!cond() && Date.now() < end) await new Promise((r) => setTimeout(r, 25));
      return cond();
    }

    test('[review 4] six takers of a planted stale lock never hold the ledger lock at the same time', async () => {
      const dead = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' }).stdout;
      writeFileSync(`${UIQ_LEDGER}.lock`, `${dead}\n`);
      const log = join(UIQ, 'lock-log.txt');
      rmSync(log, { force: true });
      const takers = Array.from({ length: 6 }, () => taker(log, 300));
      assert.deepEqual(await Promise.all(takers.map(exited)), [0, 0, 0, 0, 0, 0]);
      const events = logEvents(log);
      assert.equal(events.length, 12);
      // Strictly paired in/out: every "in" is followed by the "out" of the same process.
      for (let i = 0; i < events.length; i += 2) {
        assert.equal(events[i]?.[0], 'in');
        assert.equal(events[i + 1]?.[0], 'out');
        assert.equal(events[i]?.[1], events[i + 1]?.[1], 'two takers held the lock at once');
      }
      assert.ok(Number.isFinite(ledgerSum(uiqPaths)));
    });

    test('[review 4, round 2] killing any helper of a holder does not free the lock; only the holder closing or dying does', async () => {
      const log = join(UIQ, 'lock-kill-log.txt');
      rmSync(log, { force: true });
      // A holds the lock; every process it started (a flock helper, if any were still alive) is SIGKILLed.
      const a = taker(log, 2500);
      assert.ok(await until(() => logEvents(log).some((e) => e[0] === 'in'), 20_000), 'A never took the lock');
      for (const p of pidsAll()) {
        try {
          const st = readFileSync(`/proc/${p}/stat`, 'utf8');
          const ppid = Number(st.slice(st.lastIndexOf(')') + 2).split(' ')[1]);
          if (ppid === a.pid) process.kill(p, 'SIGKILL');
        } catch {
          // gone
        }
      }
      // B must not enter before A closes.
      const b = taker(log, 50);
      assert.deepEqual(await Promise.all([exited(a), exited(b)]), [0, 0]);
      const ev = logEvents(log);
      assert.deepEqual(ev.map((e) => e[0]), ['in', 'out', 'in', 'out']);
      assert.equal(ev[0]?.[1], String(a.pid));
      assert.ok(Number(ev[2]?.[2]) >= Number(ev[1]?.[2]), 'B entered while A held the lock');
      // The holder's own death releases it: C holds for 60 s and is SIGKILLed; D then enters promptly.
      rmSync(log, { force: true });
      const c = taker(log, 60_000);
      assert.ok(await until(() => logEvents(log).some((e) => e[0] === 'in'), 20_000), 'C never took the lock');
      c.kill('SIGKILL');
      await exited(c);
      const d = taker(log, 10);
      const t0 = Date.now();
      assert.equal(await exited(d), 0);
      assert.ok(Date.now() - t0 < 20_000, 'D waited for a dead holder');
      assert.deepEqual(logEvents(log).map((e) => e[0]), ['in', 'in', 'out']);
    });

    test('[review 5] the resolver interpreter is fixed: a portunus planted earlier on PATH is never used', () => {
      const planted = join(UIQ, 'planted-bin');
      mkdirSync(planted, { recursive: true });
      writeFileSync(join(planted, 'fake-python'), '#!/bin/sh\nexit 0\n', { mode: 0o700 });
      writeFileSync(join(planted, 'portunus'), `#!${join(planted, 'fake-python')}\n`, { mode: 0o700 });
      const saved = process.env.PATH;
      process.env.PATH = `${planted}:${saved ?? ''}`;
      let argv0 = '';
      try {
        argv0 = productionDeps().resolver({ dir: join(UIQ, 'sessions', 's-1'), home: join(UIQ, 'h'), tmp: join(UIQ, 't') } as Session).argv[0] ?? '';
      } finally {
        process.env.PATH = saved;
      }
      assert.ok(!argv0.startsWith(planted), 'the planted interpreter was chosen');
      assert.ok([join(osUserInfo().homedir, PORTUNUS_TOOL_REL, 'bin', 'python'), '/nonexistent/portunus-python'].includes(argv0), argv0);
      // portunusPython looks only at <home>/<tool folder>: missing → null; present → that path.
      const fake = join(UIQ, 'fake-home');
      assert.equal(portunusPython(fake), null);
      mkdirSync(join(fake, PORTUNUS_TOOL_REL, 'bin'), { recursive: true });
      writeFileSync(join(fake, PORTUNUS_TOOL_REL, 'pyvenv.cfg'), 'home = /usr/bin\n');
      writeFileSync(join(fake, PORTUNUS_TOOL_REL, 'bin', 'python'), '', { mode: 0o700 });
      assert.equal(portunusPython(fake), join(fake, PORTUNUS_TOOL_REL, 'bin', 'python'));
    });

    test('[review 6] the resolver environment: no GCE metadata probe, USER and DOSTAL_TASK name the actor and the session', () => {
      const env = productionDeps().resolver({ dir: join(UIQ, 'sessions', 'proof-grade-home-x-1'), home: join(UIQ, 'h'), tmp: join(UIQ, 't') } as Session).env;
      assert.equal(env.CLOUDSDK_CORE_CHECK_GCE_METADATA, 'false');
      assert.equal(env.CLOUDSDK_CORE_DISABLE_PROMPTS, '1');
      assert.equal(env.USER, osUserInfo().username);
      assert.equal(env.DOSTAL_TASK, 'proof-grade-home-x-1');
      for (const k of KEYS) assert.equal(env[k], undefined);
    });

    test('[review 8] a resolver error repeats no entry name, account or project', () => {
      const t = sanitizeBackendText('resolver: BackendError: gcloud access failed for my-entry: ERROR: (gcloud.secrets.versions.access) PERMISSION_DENIED: Permission denied on resource project some-project-42. This command is authenticated as someone@example.com which is the active account; projects/some-project-42/secrets/my-secret', 'my-entry');
      for (const x of ['my-entry', 'some-project-42', 'someone@example.com', 'my-secret']) assert.ok(!t.includes(x), `${x} in: ${t}`);
      assert.match(t, /PERMISSION_DENIED/);
    });

    test('[review 8] the owner\'s answer keeps its continuation lines', () => {
      const a = checkOwnerDecision(REPO);
      assert.equal(a.date, '2026-12-01');
      assert.match(a.answer, /proceed on the local controls/);
      assert.match(a.answer, /USD 100/);
      assert.match(a.answer, /no provider-side budget/);
    });

    test('[review 8] a line appended after a last line without its newline starts a line of its own; an estimated line with a wrong usd is refused', () => {
      const dir = join(UIQ, 'ledger-nl');
      mkdirSync(dir, { recursive: true });
      const host = join(dir, 'spend-ledger.jsonl');
      const limits = readLimits(UIQ_REPO);
      const first = { schema: 1, ts: new Date().toISOString(), session_id: 'cut-short', phase: 'settled', story: 's', kind: 'judge', provider: 'p', model: 'm', calls: 1, input_tokens: 0, output_tokens: 0, usd: limits.max_cost_per_call_usd, estimated: true };
      writeFileSync(host, JSON.stringify(first), { mode: 0o600 });
      const paths = { host, repoRoot: UIQ_REPO };
      reserve(paths, { story: 's', kind: 'judge', provider: 'p', model: 'm', calls: 1 });
      const lines = readFileSync(host, 'utf8').trim().split('\n');
      assert.equal(lines.length, 2);
      lines.forEach(parseLine);
      writeFileSync(host, `${JSON.stringify({ ...first, session_id: 'wrong-usd', calls: 2, usd: 0.01 })}\n`, { mode: 0o600 });
      assert.throws(() => ledgerSum(paths), (e: unknown) => e instanceof LedgerError && e.rule === 'bad-line');
    });
  });
});

function renameSyncSafe(from: string, to: string): void {
  if (existsSync(from)) copyFileSync(from, to);
  rmSync(from, { force: true });
}
