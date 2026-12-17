// The UI sandbox's seed (story sandbox-seed-freeze, contract C16, C6 seed_id): scripts/ui-sandbox.sh `seed` and
// the seed half of `start`. Specs: .pHive/epics/ui-quality-passes/specs/sandbox-seed-freeze.feature.
//
// No crawl runs here. Every root is a folder of this file's own under $TMPDIR (scripts/env.sh puts it under
// the host root, /pantheon on dragon), with its own archive folder (UIQ_SANDBOX_ARCHIVE) and its own committed id (<root>/seed.id),
// all removed in after(). `seed` runs a stand-in generator (UIQ_SANDBOX_SEED_GENERATOR) that writes a small
// home/ and runs/ and prints an index summary as make-sandbox-seed.ts does; `start` serves a stand-in
// server.js (UIQ_SANDBOX_BUILD) that answers / and lists the runs it was handed. The real seed's index is
// checked through its committed copy, scenarios/ui-quality/seed-index.json.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync, chmodSync, cpSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync,
  statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HOST_ROOT, HOST_SCRATCH, HOST_SHARED, underRoot } from './helpers/host-root.ts';
import { loadManifest } from '../scripts/ui-quality/manifest.ts';
import { PAGE_STATES } from '../ui/e2e/fixtures/worst-case-set.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = join(REPO, 'scripts', 'ui-sandbox.sh');
const SEED_ID_FILE = join(REPO, 'scenarios', 'ui-quality', 'seed.id');
const SEED_INDEX_COPY = join(REPO, 'scenarios', 'ui-quality', 'seed-index.json');
const REAL_SEED_INDEX = `${HOST_SCRATCH}/ariadne/ui-sandbox/seed/seed-index.json`;
const MACHINE_LOCK = `${HOST_SHARED}/ariadne/home/crawl.lock`;
const KEYS = ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GOOGLE_GENERATIVE_AI_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY'];

assert.ok(underRoot(resolve(tmpdir())), 'host rule: run tests via scripts/env.sh');
const BASE = mkdtempSync(join(tmpdir(), 'ariadne-ui-sandbox-seed-'));
const BUILD = join(BASE, 'build');
const GEN = join(BASE, 'gen.cjs');
const GEN_ABS_RUNDIR = join(BASE, 'gen-abs-rundir.cjs');
const GEN_BAD_PARAMS = join(BASE, 'gen-bad-params.cjs');
const genOf = (v: Variant): string => join(BASE, `gen-${v}.cjs`);
const MORE_VARIANTS: Variant[] = ['hardlink', 'overlap', 'broken-nonerror', 'broken-error', 'real-data'];
const CALLER_HOME = join(BASE, 'caller-home'); // HOME for the scripts; the stand-in generator counts its runs here

// ---------------------------------------------------------------------------------- stand-ins

/** The worst-case summary the stand-in generator prints: one restamped job, one static job, every param kind. */
const WC_ENTRIES = {
  'home.loaded': { params: {}, clock: 'static' },
  'states-table.loaded': { params: { snapshotId: 'snap-a' }, clock: 'static' },
  'state-detail.loaded': { params: { snapshotId: 'snap-a', stateId: 's1' }, clock: 'static' },
  'flow-detail.loaded': { params: { setId: 'set-a', flowId: 'flow-1' }, clock: 'static' },
  'priorities.loaded': { params: { target: 'tgt' }, clock: 'static' },
  'job.loaded': { params: { id: 'job-static' }, clock: 'static' },
  'job.running': { params: { id: 'job-running' }, clock: 'restamped' },
};
const DEFAULT_ENTRIES = { 'viewer-graph.loaded': { params: { snapshotId: 'snap-a' }, clock: 'static' } };

/** A stand-in for make-sandbox-seed.ts: writes a small seed into argv[2], records its environment on stderr. */
type Variant = 'ok' | 'abs-rundir' | 'bad-params' | 'hardlink' | 'overlap' | 'broken-nonerror' | 'broken-error' | 'real-data';
function standInGenerator(variant: Variant): string {
  return `"use strict";
const fs = require("node:fs");
const path = require("node:path");
const seed = process.argv[2];
const env = process.env;
// What the crawl would see: its lock, home and runs, and every name in its environment.
const environ = fs.readFileSync("/proc/self/environ").toString("latin1").split("\\0").filter(Boolean);
process.stderr.write("GEN-ENV " + JSON.stringify({ lock: env.ARIADNE_LOCK, home: env.ARIADNE_HOME, runs: env.ARIADNE_RUNS, environ }) + "\\n");
// Take and drop the lock file, as runCrawlSet does under ARIADNE_LOCK.
fs.writeFileSync(env.ARIADNE_LOCK, String(process.pid), { flag: "wx" });
const lockWasInSeed = path.dirname(env.ARIADNE_LOCK) === seed;
fs.rmSync(env.ARIADNE_LOCK);
fs.appendFileSync(path.join(env.HOME, "gen-runs.log"), "ran\\n");
const w = (rel, text) => { fs.mkdirSync(path.dirname(path.join(seed, rel)), { recursive: true }); fs.writeFileSync(path.join(seed, rel), text); };
w("home/jobs/job-static.json", JSON.stringify({ id: "job-static", state: "done", heartbeatAt: "2026-12-01T00:00:00.000Z" }, null, 2) + "\\n");
w("home/jobs/job-running.json", JSON.stringify({ id: "job-running", state: "running", heartbeatAt: "2026-12-01T00:15:01.000Z", pid: null }, null, 2) + "\\n");
w("home/targets/tgt/overlay.json", "{}\\n");
w("runs/snap-a/graph.json", JSON.stringify({ snapshot: { id: "snap-a" }, states: [{ id: "s1" }] }) + "\\n");
w("runs/snap-a/scores.json", JSON.stringify({ flows: { "flow-1": { status: "resolved" } } }) + "\\n");
w("runs/snap-a/screens/s1.webp", "not really an image\\n");
const runDir = ${variant === 'abs-rundir' ? `"${HOST_ROOT}/elsewhere/snap-a"` : '"snap-a"'};
w("runs/sets/set-a/set.json", JSON.stringify({ setVersion: 1, id: "set-a", target: "tgt", configPath: "", members: [{ viewportName: "desktop", snapshotId: "snap-a", runDir, status: "complete" }] }, null, 2));
const wc = ${JSON.stringify(WC_ENTRIES)};
${variant === 'bad-params' ? `wc["app-graph.loaded"] = { params: { snapshotId: "snap-missing" }, clock: "static" };` : ''}
${variant === 'hardlink' ? `fs.writeFileSync(path.join(env.HOME, "outside.txt"), "outside\\n"); fs.chmodSync(path.join(env.HOME, "outside.txt"), 0o644); fs.linkSync(path.join(env.HOME, "outside.txt"), path.join(seed, "runs/linked.txt"));` : ''}
${variant === 'overlap' ? `wc["job.loaded"] = { params: { id: "job-running" }, clock: "static" };` : ''}
${variant === 'broken-nonerror' || variant === 'broken-error' ? `w("runs/snap-broken/graph.json", '{"snapshot": {"id": "'); wc[${variant === 'broken-error' ? '"state-detail.error"' : '"state-detail.not-measured"'}] = { params: { snapshotId: "snap-broken", stateId: "s9" }, clock: "static" };` : ''}
${variant === 'real-data' ? `w("runs/snap-a/REAL-DATA", "");` : ''}
console.log("progress line");
console.log(JSON.stringify({ sets: { "worst-case": wc, default: ${JSON.stringify(DEFAULT_ENTRIES)} }, crawl: { lockWasInSeed, budget: { maxStates: 1 } }, generators: [] }));
`;
}

/** A stand-in for the standalone server: / answers 200; /runs lists the runs it serves with each file's hash. */
const STAND_IN_SERVER = `"use strict";
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
function list(root, rel, out) {
  for (const n of fs.readdirSync(path.join(root, rel)).sort()) {
    const r = rel ? rel + "/" + n : n;
    const st = fs.statSync(path.join(root, r));
    if (st.isDirectory()) list(root, r, out);
    else out.push(r + " " + crypto.createHash("sha256").update(fs.readFileSync(path.join(root, r))).digest("hex"));
  }
  return out;
}
http.createServer((req, res) => {
  if (req.url === "/") { res.writeHead(200); res.end("stand-in"); return; }
  if (req.url === "/runs") { res.writeHead(200); res.end(list(process.env.ARIADNE_RUNS, "", []).join("\\n")); return; }
  res.writeHead(404); res.end();
}).listen(Number(process.env.PORT), process.env.HOSTNAME);
`;

// ---------------------------------------------------------------------------------- helpers

interface State {
  instance: string; port: number; pid: number; started_at: string; seed_id: string | null; content_sha256: string | null;
  home: string; runs: string; base_url: string; [k: string]: unknown;
}
interface Root { root: string; archive: string }

const sha = (b: Buffer | string): string => createHash('sha256').update(b).digest('hex');
const lastLine = (s: string): string => s.trim().split('\n').pop() ?? '';
const mode = (p: string): number => statSync(p).mode & 0o777;

/** A fresh private root with its own archive folder. */
function newRoot(name: string): Root {
  const dir = join(BASE, name);
  mkdirSync(dir, { mode: 0o700 });
  const root = join(dir, 'root');
  mkdirSync(root, { mode: 0o700 });
  chmodSync(root, 0o700);
  return { root, archive: join(dir, 'archive') };
}

function scriptEnv(r: Root, over: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env, HOME: CALLER_HOME, UIQ_SANDBOX_ROOT: r.root, UIQ_SANDBOX_ARCHIVE: r.archive, UIQ_SANDBOX_BUILD: BUILD,
    UIQ_SANDBOX_SEED_GENERATOR: GEN,
  };
  for (const k of ['ARIADNE_BIN', 'ARIADNE_LOCK', 'NODE_TEST_CONTEXT', 'NODE_OPTIONS', ...KEYS]) delete env[k];
  for (const [k, v] of Object.entries(over)) {
    if (v === undefined) delete env[k];
    else env[k] = v;
  }
  return env;
}
function run(args: string[], env: NodeJS.ProcessEnv): SpawnSyncReturns<string> {
  return spawnSync(SCRIPT, args, { cwd: REPO, env, encoding: 'utf8', timeout: 300_000 });
}
function runAsync(args: string[], env: NodeJS.ProcessEnv): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((res) => {
    const c = spawn(SCRIPT, args, { cwd: REPO, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    c.stdout.on('data', (d: Buffer) => (stdout += d.toString()));
    c.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
    c.on('close', (status) => res({ status, stdout, stderr }));
  });
}
function seedOk(r: Root, over: Record<string, string | undefined> = {}): string {
  const out = run(['seed'], scriptEnv(r, over));
  assert.equal(out.status, 0, `seed failed:\n${out.stderr}`);
  const id = lastLine(out.stdout);
  assert.match(id, /^[0-9a-f]{64}$/);
  return id;
}
const started = new Set<string>();
function startOk(out: { status: number | null; stdout: string; stderr: string }): State {
  assert.equal(out.status, 0, `start failed:\n${out.stderr}`);
  const file = lastLine(out.stdout);
  started.add(file);
  return JSON.parse(readFileSync(file, 'utf8')) as State;
}
function stop(s: State, r: Root): void {
  const out = run(['stop', s.instance], scriptEnv(r));
  assert.equal(out.status, 0, out.stderr);
  started.delete(join(s.instance, 'state.json'));
}
const instanceFolders = (r: Root): string[] => readdirSync(r.root).filter((e) => /^i-\d+$/.test(e)).sort();
/** Runs the script and expects a refusal: non-zero, the rule named, no state.json and no new instance folder under the root. */
function refused(r: Root, args: string[], env: NodeJS.ProcessEnv, rule: string): SpawnSyncReturns<string> {
  const before = instanceFolders(r);
  const out = run(args, env);
  assert.notEqual(out.status, 0, `expected a refusal [${rule}]:\n${out.stdout}${out.stderr}`);
  assert.ok(out.stderr.includes(`refused [${rule}]`), `expected rule ${rule}, got:\n${out.stderr}`);
  for (const e of readdirSync(r.root)) assert.ok(!existsSync(join(r.root, e, 'state.json')), `${e} has a state.json`);
  // A stopped instance's folder may be reused (and removed) by start; a refused start adds none.
  for (const e of instanceFolders(r)) assert.ok(before.includes(e), `the instance folder ${e} was left`);
  return out;
}
const genRuns = (): number => (existsSync(join(CALLER_HOME, 'gen-runs.log')) ? readFileSync(join(CALLER_HOME, 'gen-runs.log'), 'utf8').split('\n').filter(Boolean).length : 0);

/** Every file and folder under `dir`: relative path, mode, mtime and, for a file, its SHA-256. */
function listing(dir: string): string[] {
  const out: string[] = [];
  const walk = (rel: string) => {
    for (const n of readdirSync(join(dir, rel)).sort()) {
      const r = rel ? `${rel}/${n}` : n;
      const st = lstatSync(join(dir, r));
      out.push(`${r} ${(st.mode & 0o7777).toString(8)} ${st.mtimeMs}${st.isFile() ? ` ${sha(readFileSync(join(dir, r)))}` : ''}`);
      if (st.isDirectory()) walk(r);
    }
  };
  walk('');
  return out;
}

/** seed_id from its definition (the story's criterion 4), written independently of the script. */
function seedIdOf(dir: string): string {
  const files: string[] = [];
  const walk = (rel: string) => {
    for (const n of readdirSync(join(dir, rel))) {
      const r = `${rel}/${n}`;
      if (lstatSync(join(dir, r)).isDirectory()) walk(r);
      else files.push(r);
    }
  };
  walk('home');
  walk('runs');
  files.sort((x, y) => Buffer.compare(Buffer.from(x), Buffer.from(y)));
  const blanked = readFileSync(join(dir, 'seed-index.json'), 'latin1').replace(/"seed_id": "[0-9a-f]{64}"/, '"seed_id": ""');
  const lines = [...files.map((r) => `${r} ${sha(readFileSync(join(dir, r)))}\n`), `seed-index.json ${sha(Buffer.from(blanked, 'latin1'))}\n`];
  return sha(lines.join(''));
}
/** content_sha256 recomputed from its definition (the header of scripts/ui-sandbox.sh). */
function contentHash(inst: string): string {
  const files: string[] = [];
  const walk = (rel: string) => {
    for (const n of readdirSync(join(inst, rel))) {
      const r = `${rel}/${n}`;
      if (lstatSync(join(inst, r)).isDirectory()) walk(r);
      else files.push(r);
    }
  };
  walk('home');
  walk('runs');
  files.sort((x, y) => Buffer.compare(Buffer.from(x), Buffer.from(y)));
  return sha(files.map((r) => `${r} ${sha(readFileSync(join(inst, r)))}\n`).join(''));
}
/** Makes a frozen folder writable again (the seed is 0500/0400), so a test can alter or delete it. */
function thaw(dir: string): void {
  chmodSync(dir, 0o700);
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (lstatSync(p).isDirectory()) thaw(p);
    else if (lstatSync(p).isFile()) chmodSync(p, 0o600);
  }
}
function get(url: string): Promise<{ status: number; body: string }> {
  return new Promise((res, rej) => {
    request(url, (r) => {
      let body = '';
      r.on('data', (d: Buffer) => (body += d.toString()));
      r.on('end', () => res({ status: r.statusCode ?? 0, body }));
    }).on('error', rej).end();
  });
}

before(() => {
  mkdirSync(BUILD, { recursive: true });
  writeFileSync(join(BUILD, 'server.js'), STAND_IN_SERVER);
  writeFileSync(join(BUILD, 'package.json'), '{"type":"commonjs"}\n');
  writeFileSync(GEN, standInGenerator('ok'));
  writeFileSync(GEN_ABS_RUNDIR, standInGenerator('abs-rundir'));
  writeFileSync(GEN_BAD_PARAMS, standInGenerator('bad-params'));
  for (const v of MORE_VARIANTS) writeFileSync(genOf(v), standInGenerator(v));
  mkdirSync(CALLER_HOME, { mode: 0o700 });
});

after(() => {
  for (const file of started) {
    const inst = dirname(file);
    const root = dirname(inst);
    run(['stop', inst], scriptEnv({ root, archive: join(dirname(root), 'archive') }));
  }
  if (existsSync(BASE)) thaw(BASE);
  rmSync(BASE, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------------- seed

describe('seed builds, indexes, freezes and archives one seed', () => {
  const r = newRoot('main');
  const canary = join(BASE, 'canary-home');
  let id = '';
  let canaryBefore: string[] = [];
  let log = '';

  before(() => {
    mkdirSync(join(canary, 'jobs'), { recursive: true, mode: 0o700 });
    writeFileSync(join(canary, 'jobs', 'real-job.json'), '{"real":true}\n');
    canaryBefore = listing(canary);
    id = seedOk(r, { ARIADNE_HOME: canary, ARIADNE_RUNS: join(canary, 'runs') });
    log = readFileSync(join(r.root, 'seed-build.log'), 'utf8');
  });

  test('AC2: the generator ran with a lock, a home and runs inside the seed folder, and the canary home is unchanged', () => {
    const rec = JSON.parse(log.split('\n').find((l) => l.startsWith('GEN-ENV '))!.slice('GEN-ENV '.length)) as { lock: string; home: string; runs: string; environ: string[] };
    const seedFolder = dirname(rec.home);
    assert.match(seedFolder, new RegExp(`^${r.root}/\\.seed-tmp-[A-Za-z0-9]+/seed$`), 'the generator works in a workspace of the root');
    assert.equal(rec.lock, join(seedFolder, 'crawl.lock'), 'ARIADNE_LOCK is a file inside the seed folder');
    assert.equal(rec.home, join(seedFolder, 'home'));
    assert.equal(rec.runs, join(seedFolder, 'runs'));
    for (const e of rec.environ) {
      assert.ok(!e.includes(MACHINE_LOCK) && !e.includes(`${HOST_SHARED}/ariadne/home`), `the generator's environment names the machine-wide home: ${e}`);
      assert.ok(!e.includes(canary), `the generator's environment names the caller's home: ${e}`);
      for (const k of KEYS) assert.ok(!e.startsWith(`${k}=`), `${k} reached the generator`);
    }
    assert.deepEqual(rec.environ.map((e) => e.split('=')[0]).sort(), ['ARIADNE_HOME', 'ARIADNE_LOCK', 'ARIADNE_RUNS', 'HOME', 'PATH', 'TMPDIR'].concat(
      process.env.PLAYWRIGHT_BROWSERS_PATH ? ['PLAYWRIGHT_BROWSERS_PATH'] : [],
    ).sort(), 'the generator gets an allowlist');
    assert.deepEqual(listing(canary), canaryBefore, 'the canary home is exactly as it was');
    assert.ok(!existsSync(join(r.root, 'seed', 'crawl.lock')), 'the lock file is not part of the frozen seed');
    assert.ok(!readdirSync(r.root).some((n) => n.startsWith('.seed-tmp-')), 'the workspace is removed');
  });

  test('AC3: the seed holds home/, runs/ and seed-index.json; the index copies the summary\'s sets', () => {
    const seed = join(r.root, 'seed');
    assert.deepEqual(readdirSync(seed).sort(), ['home', 'runs', 'seed-index.json']);
    const index = JSON.parse(readFileSync(join(seed, 'seed-index.json'), 'utf8')) as Record<string, unknown>;
    assert.deepEqual(Object.keys(index), ['schema', 'seed_id', 'sets']);
    assert.equal(index.schema, 1);
    assert.equal(index.seed_id, id);
    assert.deepEqual(index.sets, { 'worst-case': WC_ENTRIES, default: DEFAULT_ENTRIES }, 'params and clock unchanged, under worst-case and default');
    assert.deepEqual((index.sets as Record<string, Record<string, { params: object }>>)['worst-case']['home.loaded'].params, {});
  });

  test('AC4: seed_id is the hash over the file hashes; one changed byte of any file changes it', () => {
    const seed = join(r.root, 'seed');
    assert.equal(seedIdOf(seed), id);
    const copy = join(BASE, 'main-copy');
    cpSync(seed, copy, { recursive: true });
    thaw(copy);
    for (const rel of ['home/jobs/job-static.json', 'runs/snap-a/screens/s1.webp', 'seed-index.json']) {
      const p = join(copy, rel);
      const before = readFileSync(p);
      const changed = Buffer.from(before);
      changed[changed.length - 2] ^= 1;
      writeFileSync(p, changed);
      assert.notEqual(seedIdOf(copy), id, `a byte of ${rel} changed and the id did not`);
      writeFileSync(p, before);
    }
    assert.equal(seedIdOf(copy), id);
    rmSync(copy, { recursive: true });
  });

  test('the frozen seed is read-only: folders 0500, files 0400', () => {
    const seed = join(r.root, 'seed');
    assert.equal(mode(seed), 0o500);
    for (const line of listing(seed)) {
      const [rel, m] = line.split(' ');
      assert.equal(m, statSync(join(seed, rel)).isDirectory() ? '500' : '400', rel);
    }
  });

  test('AC7: the archive folder holds <seed_id>.tar and <seed_id>.sha256 with the tar\'s hash', () => {
    const tar = join(r.archive, `${id}.tar`);
    assert.ok(statSync(tar).isFile());
    assert.equal(readFileSync(join(r.archive, `${id}.sha256`), 'utf8'), `${sha(readFileSync(tar))}  ${id}.tar\n`);
    assert.ok(!r.archive.startsWith(`${r.root}/`), 'the archive is outside the sandbox root');
  });

  test('AC10: the disk budget was written before the generator ran, with the free space it was checked against', () => {
    const rec = JSON.parse(readFileSync(join(r.root, 'seed-build.json'), 'utf8')) as Record<string, unknown>;
    assert.ok(Number(rec.disk_budget_bytes) > 0);
    assert.ok(Number(rec.free_bytes_root) >= 2 * Number(rec.disk_budget_bytes));
    assert.equal(rec.seed_id, id);
    assert.ok(Number(rec.seed_bytes) > 0 && Number(rec.archive_bytes) > 0);
    assert.ok(log.indexOf('GEN-ENV') >= 0);
    const budgetAt = Date.parse(String(rec.started_at));
    assert.ok(budgetAt <= statSync(join(r.root, 'seed-build.log')).mtimeMs, 'the budget was recorded before the generator ended');
  });

  test('AC5: a second seed is a no-op: exit 0, no generator, every hash and mtime unchanged', () => {
    const runs = genRuns();
    const before = [...listing(join(r.root, 'seed')), '--', ...listing(r.archive)];
    const again = seedOk(r);
    assert.equal(again, id);
    assert.equal(genRuns(), runs, 'the generator ran again');
    assert.deepEqual([...listing(join(r.root, 'seed')), '--', ...listing(r.archive)], before);
  });

  test('a seed that no longer verifies is never regenerated: seed-mismatch', () => {
    const t = newRoot('mismatch');
    seedOk(t);
    const f = join(t.root, 'seed', 'runs', 'snap-a', 'graph.json');
    chmodSync(f, 0o600);
    appendFileSync(f, ' ');
    const runs = genRuns();
    refused(t, ['seed'], scriptEnv(t), 'seed-mismatch');
    assert.equal(genRuns(), runs);
  });

  test('an index entry naming an id the seed does not hold is refused: seed-params-missing, no seed, no archive', () => {
    const t = newRoot('bad-params');
    const out = refused(t, ['seed'], scriptEnv(t, { UIQ_SANDBOX_SEED_GENERATOR: GEN_BAD_PARAMS }), 'seed-params-missing');
    assert.ok(out.stderr.includes('snap-missing'));
    assert.ok(!existsSync(join(t.root, 'seed')));
    assert.deepEqual(existsSync(t.archive) ? readdirSync(t.archive) : [], []);
    assert.ok(!readdirSync(t.root).some((n) => n.startsWith('.seed-tmp-')));
  });

  test('the test-only overrides are refused with the default root, and an archive inside the root is refused', () => {
    const t = newRoot('overrides');
    for (const [k, rule] of [['UIQ_SANDBOX_ARCHIVE', 'archive-override-needs-root'], ['UIQ_SANDBOX_SEED_GENERATOR', 'generator-override-needs-root']] as const) {
      const env = scriptEnv(t, { UIQ_SANDBOX_ROOT: undefined, UIQ_SANDBOX_BUILD: undefined, UIQ_SANDBOX_ARCHIVE: undefined, UIQ_SANDBOX_SEED_GENERATOR: undefined, [k]: join(BASE, 'x') });
      const out = run(['seed'], env);
      assert.notEqual(out.status, 0);
      assert.ok(out.stderr.includes(`refused [${rule}]`), out.stderr);
    }
    refused(t, ['seed'], scriptEnv(t, { UIQ_SANDBOX_ARCHIVE: join(t.root, 'archive') }), 'archive-in-root');
  });
});

// ---------------------------------------------------------------------------------- restore

describe('archive and restore', () => {
  test('AC7: a deleted seed is restored from its archive with the same id, without the generator, and passes start', () => {
    const r = newRoot('restore');
    const id = seedOk(r);
    thaw(join(r.root, 'seed'));
    rmSync(join(r.root, 'seed'), { recursive: true });
    const runs = genRuns();
    assert.equal(seedOk(r), id);
    assert.equal(genRuns(), runs, 'restore ran the generator');
    assert.equal(seedIdOf(join(r.root, 'seed')), id);
    assert.equal(mode(join(r.root, 'seed')), 0o500);
    writeFileSync(join(r.root, 'seed.id'), `${id}\n`);
    const s = startOk(run(['start'], scriptEnv(r)));
    assert.equal(s.seed_id, id);
    stop(s, r);
  });

  test('a damaged archive is refused: bytes that differ from .sha256, a link entry, a path outside the seed', () => {
    const src = newRoot('archive-src');
    const id = seedOk(src);
    const tar = join(src.archive, `${id}.tar`);
    const cases: [string, (dir: string, r: Root) => void][] = [
      ['changed byte', (_dir, r) => {
        const b = readFileSync(tar);
        b[600] ^= 1;
        writeFileSync(join(r.archive, `${id}.tar`), b);
        writeFileSync(join(r.archive, `${id}.sha256`), readFileSync(join(src.archive, `${id}.sha256`)));
      }],
      ['link entry', (dir, r) => {
        mkdirSync(join(dir, 'home'), { recursive: true });
        mkdirSync(join(dir, 'runs'));
        writeFileSync(join(dir, 'seed-index.json'), '{}');
        symlinkSync('/etc/passwd', join(dir, 'home', 'link'));
        spawnSync('tar', ['-cf', join(r.archive, `${id}.tar`), '-C', dir, 'home', 'runs', 'seed-index.json']);
        writeFileSync(join(r.archive, `${id}.sha256`), `${sha(readFileSync(join(r.archive, `${id}.tar`)))}  ${id}.tar\n`);
      }],
      ['outside path', (dir, r) => {
        mkdirSync(join(dir, 'home'), { recursive: true });
        mkdirSync(join(dir, 'runs'));
        writeFileSync(join(dir, 'seed-index.json'), '{}');
        writeFileSync(join(dir, 'extra.txt'), 'x');
        spawnSync('tar', ['-cf', join(r.archive, `${id}.tar`), '-C', dir, 'home', 'runs', 'seed-index.json', 'extra.txt']);
        writeFileSync(join(r.archive, `${id}.sha256`), `${sha(readFileSync(join(r.archive, `${id}.tar`)))}  ${id}.tar\n`);
      }],
    ];
    let k = 0;
    for (const [what, make] of cases) {
      const r = newRoot(`archive-bad-${k++}`);
      mkdirSync(r.archive, { mode: 0o700 });
      const dir = join(BASE, `tar-src-${k}`);
      mkdirSync(dir);
      make(dir, r);
      const runs = genRuns();
      refused(r, ['seed'], scriptEnv(r), 'archive-corrupt');
      assert.ok(!existsSync(join(r.root, 'seed')), `${what}: a seed was left`);
      assert.equal(genRuns(), runs, `${what}: the generator ran`);
    }
  });

  test('no seed is regenerated while the committed id has no seed and no archive: seed-lost', () => {
    const r = newRoot('lost');
    writeFileSync(join(r.root, 'seed.id'), `${'a'.repeat(64)}\n`);
    const runs = genRuns();
    refused(r, ['seed'], scriptEnv(r), 'seed-lost');
    assert.equal(genRuns(), runs);
    assert.ok(!existsSync(join(r.root, 'seed')));
  });
});

// ---------------------------------------------------------------------------------- start

describe('start serves a verified copy of the seed', () => {
  const r = newRoot('start');
  let id = '';
  before(() => {
    id = seedOk(r);
    writeFileSync(join(r.root, 'seed.id'), `${id}\n`);
  });

  test('AC6, SEC MAJ-2, SEC MIN-2: an intact seed starts; seed_id, content_sha256 and every set.json path hold', () => {
    const s = startOk(run(['start', '--mode', 'look'], scriptEnv(r)));
    assert.equal(s.seed_id, id);
    assert.equal(s.data, 'fixture');
    assert.equal(contentHash(s.instance), s.content_sha256, 'content_sha256 is taken after the copy and the restamp');
    assert.deepEqual(readFileSync(join(s.instance, 'seed-index.json')), readFileSync(join(r.root, 'seed', 'seed-index.json')));
    const sets = join(s.runs, 'sets');
    for (const id of readdirSync(sets)) {
      const m = JSON.parse(readFileSync(join(sets, id, 'set.json'), 'utf8')) as { configPath: string; members: { runDir: string | null }[] };
      for (const v of [m.configPath, ...m.members.map((x) => x.runDir)]) {
        if (typeof v !== 'string' || v === '') continue;
        assert.ok(resolve(s.runs, v).startsWith(`${s.instance}/`), `${id}: ${v} resolves outside the instance`);
      }
    }
    stop(s, r);
  });

  test('SEC MAJ-2: start has no option that names a source folder for a fixture instance', () => {
    refused(r, ['start', '--data', 'fixture', '--source', join(r.root, 'seed')], scriptEnv(r), 'source-needs-local-real');
  });

  test('AC8: only the restamped job gets a fresh heartbeat, only in the instance; the seed does not change', () => {
    const seed = join(r.root, 'seed');
    const before = listing(seed);
    const t0 = Date.now();
    const s = startOk(run(['start', '--mode', 'act'], scriptEnv(r)));
    const t1 = Date.now();
    const running = JSON.parse(readFileSync(join(s.home, 'jobs', 'job-running.json'), 'utf8')) as { heartbeatAt: string; state: string };
    const beat = Date.parse(running.heartbeatAt);
    assert.ok(beat >= t0 - 1000 && beat <= t1 + 1000, `heartbeatAt ${running.heartbeatAt} is not the start time`);
    assert.ok(Math.abs(beat - Date.parse(s.started_at)) < 5000, 'within a few seconds of started_at');
    assert.equal(running.state, 'running');
    assert.deepEqual(readFileSync(join(s.home, 'jobs', 'job-static.json')), readFileSync(join(seed, 'home', 'jobs', 'job-static.json')), 'the static job is byte-identical');
    assert.notDeepEqual(readFileSync(join(s.home, 'jobs', 'job-running.json')), readFileSync(join(seed, 'home', 'jobs', 'job-running.json')));
    assert.deepEqual(listing(seed), before, 'no file inside the seed folder changed');
    assert.equal(contentHash(s.instance), s.content_sha256);
    stop(s, r);
  });

  test('AC9: two instances from one seed: two ports, two copies, one seed_id, the same body', async () => {
    const [a, b] = await Promise.all([runAsync(['start'], scriptEnv(r)), runAsync(['start'], scriptEnv(r))]);
    const s1 = startOk(a);
    const s2 = startOk(b);
    assert.notEqual(s1.port, s2.port);
    assert.notEqual(s1.instance, s2.instance);
    for (const s of [s1, s2]) {
      assert.equal(s.home, join(s.instance, 'home'));
      assert.equal(s.runs, join(s.instance, 'runs'));
      assert.ok(lstatSync(s.home).isDirectory() && lstatSync(s.runs).isDirectory());
    }
    assert.equal(s1.seed_id, id);
    assert.equal(s2.seed_id, id);
    const [g1, g2] = await Promise.all([get(`${s1.base_url}/runs`), get(`${s2.base_url}/runs`)]);
    assert.equal(g1.status, 200);
    assert.ok(g1.body.includes('snap-a/graph.json'));
    assert.equal(g1.body, g2.body);
    stop(s1, r);
    stop(s2, r);
  });

  test('SEC MAJ-2: a self-consistent seed whose id is not the committed one is refused; no committed id is refused', () => {
    writeFileSync(join(r.root, 'seed.id'), `${'b'.repeat(64)}\n`);
    refused(r, ['start'], scriptEnv(r), 'seed-mismatch');
    rmSync(join(r.root, 'seed.id'));
    refused(r, ['start'], scriptEnv(r), 'seed-id-not-committed');
    writeFileSync(join(r.root, 'seed.id'), `${id}\n`);
  });

  test('AC6: a seed with one file altered, or one removed, after freezing is refused: seed-mismatch, nothing served', () => {
    const t = newRoot('tamper');
    const tid = seedOk(t);
    writeFileSync(join(t.root, 'seed.id'), `${tid}\n`);
    const f = join(t.root, 'seed', 'home', 'jobs', 'job-static.json');
    const bytes = readFileSync(f);
    chmodSync(f, 0o600);
    writeFileSync(f, Buffer.concat([bytes.subarray(0, bytes.length - 1), Buffer.from('\t')]));
    refused(t, ['start'], scriptEnv(t), 'seed-mismatch');
    writeFileSync(f, bytes);
    const s = startOk(run(['start'], scriptEnv(t)));
    stop(s, t);
    chmodSync(join(t.root, 'seed', 'runs', 'snap-a', 'screens'), 0o700);
    rmSync(join(t.root, 'seed', 'runs', 'snap-a', 'screens', 's1.webp'));
    refused(t, ['start'], scriptEnv(t), 'seed-mismatch');
  });

  test('SEC MIN-2: a seed whose set.json names a runDir outside the instance is refused', () => {
    const t = newRoot('abs-rundir');
    const tid = seedOk(t, { UIQ_SANDBOX_SEED_GENERATOR: GEN_ABS_RUNDIR });
    writeFileSync(join(t.root, 'seed.id'), `${tid}\n`);
    refused(t, ['start'], scriptEnv(t), 'set-path-outside-instance');
  });

  test('the default root serves only its seed: a missing seed is refused before anything is created', () => {
    // A root of the test's own without a seed folder keeps the earlier behaviour (test/ui-sandbox.test.ts);
    // the default root never does. Here the seed folder of a test root is a link: refused.
    const t = newRoot('seed-link');
    symlinkSync(join(r.root, 'seed'), join(t.root, 'seed'));
    writeFileSync(join(t.root, 'seed.id'), `${id}\n`);
    refused(t, ['start'], scriptEnv(t), 'seed-not-folder');
  });
});

// ---------------------------------------------------------------------------------- the generator's guard

describe('make-sandbox-seed.ts', () => {
  test('AC2: it refuses a lock, home or runs outside its seed folder before writing anything', () => {
    const dir = join(BASE, 'gen-guard');
    mkdirSync(join(dir, 'home'), { recursive: true });
    mkdirSync(join(dir, 'runs'));
    const ok = { ARIADNE_HOME: join(dir, 'home'), ARIADNE_RUNS: join(dir, 'runs'), ARIADNE_LOCK: join(dir, 'crawl.lock') };
    for (const bad of [{ ARIADNE_LOCK: MACHINE_LOCK }, { ARIADNE_HOME: join(BASE, 'canary-home') }, { ARIADNE_RUNS: undefined }]) {
      const env: NodeJS.ProcessEnv = { ...process.env, ...ok, ...bad };
      for (const [k, v] of Object.entries(bad)) if (v === undefined) delete env[k];
      const r = spawnSync(process.execPath, ['--import', 'tsx', 'ui/e2e/fixtures/make-sandbox-seed.ts', dir], { cwd: REPO, env, encoding: 'utf8', timeout: 120_000 });
      assert.equal(r.status, 2, r.stderr);
      assert.ok(r.stderr.includes('refused'), r.stderr);
      assert.deepEqual(readdirSync(dir).sort(), ['home', 'runs']);
      assert.deepEqual(readdirSync(join(dir, 'home')), []);
      assert.deepEqual(readdirSync(join(dir, 'runs')), []);
    }
  });
});

// ---------------------------------------------------------------------------------- the real seed's index

describe('the frozen seed\'s index and the view manifest', () => {
  test('[view-manifest keys] every page-state key of the 18 view entries is under its entry\'s seed set', () => {
    const committed = readFileSync(SEED_ID_FILE, 'utf8');
    assert.match(committed, /^[0-9a-f]{64}\n$/, 'scenarios/ui-quality/seed.id is one line');
    const index = JSON.parse(readFileSync(SEED_INDEX_COPY, 'utf8')) as { seed_id: string; sets: Record<string, Record<string, unknown>> };
    assert.equal(index.seed_id, committed.trim(), 'the committed index copy is the committed seed\'s');
    const m = loadManifest({ seedIndexPath: SEED_INDEX_COPY });
    const refs = m.report.filter((x) => x.kind === 'page-state');
    assert.equal(m.entries.length, 18);
    assert.equal(refs.length, m.entries.reduce((n, e) => n + Object.keys(e.page_states).length, 0));
    assert.deepEqual(refs.filter((x) => x.status !== 'valid'), [], 'no page-state key is invalid or unchecked');
    for (const e of m.entries) assert.equal(e.seed, e.kind === 'route' ? 'worst-case' : 'default', e.id);
    assert.deepEqual(index.sets['worst-case'], PAGE_STATES, 'sets.worst-case is the worst-case generator\'s summary, unchanged');
  });

  test('the committed index copy is the real seed\'s index, byte for byte, where the real seed is on this host', (t) => {
    if (!existsSync(REAL_SEED_INDEX)) {
      t.skip(`no real seed at ${REAL_SEED_INDEX} on this host`);
      return;
    }
    assert.deepEqual(readFileSync(SEED_INDEX_COPY), readFileSync(REAL_SEED_INDEX));
  });
});

// ---------------------------------------------------------------------------------- security review fixes

describe('security review fixes', () => {
  test('fix 1: an instance served from a test root\'s seed is marked TEST-SEED, with test_seed true in state.json', () => {
    const r = newRoot('fix1-marked');
    const id = seedOk(r);
    writeFileSync(join(r.root, 'seed.id'), `${id}\n`);
    const s = startOk(run(['start'], scriptEnv(r)));
    assert.equal(s.seed_id, id);
    assert.equal(s.test_seed, true);
    assert.equal(Object.keys(s).at(-1), 'test_seed', 'an optional field after the C6 keys');
    assert.ok(statSync(join(s.instance, 'TEST-SEED')).isFile());
    assert.equal(readFileSync(join(s.instance, 'TEST-SEED'), 'utf8'), '');
    stop(s, r);
  });

  test('fix 1: a seed holding a REAL-DATA marker anywhere is refused: by seed when it builds, by seed and start on an existing seed', () => {
    const r = newRoot('fix1-real-built');
    refused(r, ['seed'], scriptEnv(r, { UIQ_SANDBOX_SEED_GENERATOR: genOf('real-data') }), 'seed-real-data');
    assert.ok(!existsSync(join(r.root, 'seed')));
    assert.deepEqual(existsSync(r.archive) ? readdirSync(r.archive) : [], []);
    for (const where of ['REAL-DATA', 'runs/snap-a/REAL-DATA', 'home/jobs/REAL-DATA']) {
      const t = newRoot(`fix1-real-${where.replace(/\W/g, '-')}`);
      const id = seedOk(t);
      writeFileSync(join(t.root, 'seed.id'), `${id}\n`);
      const dir = dirname(join(t.root, 'seed', where));
      chmodSync(dir, 0o700);
      writeFileSync(join(t.root, 'seed', where), '');
      refused(t, ['start'], scriptEnv(t), 'seed-real-data');
      refused(t, ['seed'], scriptEnv(t), 'seed-real-data');
    }
  });

  test('fix 2: restore refuses an archive folder open to others (0777) before listing it', () => {
    const src = newRoot('fix2-src');
    const id = seedOk(src);
    const r = newRoot('fix2');
    mkdirSync(r.archive);
    for (const n of readdirSync(src.archive)) cpSync(join(src.archive, n), join(r.archive, n));
    chmodSync(r.archive, 0o777);
    const runs = genRuns();
    const out = refused(r, ['seed'], scriptEnv(r), 'archive-not-private');
    assert.ok(out.stderr.includes('777'), out.stderr);
    assert.ok(!existsSync(join(r.root, 'seed')));
    assert.equal(genRuns(), runs);
    assert.equal(mode(r.archive), 0o777, 'the mode is not changed');
    chmodSync(r.archive, 0o700);
    assert.equal(seedOk(r), id, 'restored once the folder is private');
  });

  test('fix 3: the no-op seed refuses a truncated archive and a missing .sha256', () => {
    const r = newRoot('fix3');
    const id = seedOk(r);
    const tar = join(r.archive, `${id}.tar`);
    const sumf = join(r.archive, `${id}.sha256`);
    const bytes = readFileSync(tar);
    chmodSync(tar, 0o600);
    writeFileSync(tar, bytes.subarray(0, bytes.length - 512));
    let out = refused(r, ['seed'], scriptEnv(r), 'archive-corrupt');
    assert.ok(out.stderr.includes('hashes to'), out.stderr);
    writeFileSync(tar, bytes);
    assert.equal(seedOk(r), id);
    const sum = readFileSync(sumf);
    chmodSync(r.archive, 0o700);
    rmSync(sumf, { force: true });
    out = refused(r, ['seed'], scriptEnv(r), 'archive-corrupt');
    assert.ok(out.stderr.includes('.sha256'), out.stderr);
    writeFileSync(sumf, sum);
    assert.equal(seedOk(r), id);
  });

  test('fix 4: a test root with seed.id and no seed folder is refused no-seed, never filled by make-runs', () => {
    const r = newRoot('fix4');
    writeFileSync(join(r.root, 'seed.id'), `${'c'.repeat(64)}\n`);
    const out = refused(r, ['start'], scriptEnv(r), 'no-seed');
    assert.ok(!out.stderr.includes('make-runs'), out.stderr);
  });

  test('fix 5: a seed file with more than one hard link is refused, and the outside file is left as it was', () => {
    const r = newRoot('fix5');
    const out = refused(r, ['seed'], scriptEnv(r, { UIQ_SANDBOX_SEED_GENERATOR: genOf('hardlink') }), 'seed-failed');
    assert.ok(out.stderr.includes('hard links'), out.stderr);
    assert.ok(!existsSync(join(r.root, 'seed')));
    assert.equal(mode(join(CALLER_HOME, 'outside.txt')), 0o644, 'freeze never reached the outside inode');
    rmSync(join(CALLER_HOME, 'outside.txt'));
    // A link planted into a frozen seed: the no-op refuses it.
    const t = newRoot('fix5-planted');
    seedOk(t);
    const outside = join(BASE, 'fix5-outside.txt');
    writeFileSync(outside, 'x');
    chmodSync(join(t.root, 'seed', 'runs'), 0o700);
    linkSync(outside, join(t.root, 'seed', 'runs', 'linked.txt'));
    const o2 = refused(t, ['seed'], scriptEnv(t), 'seed-mismatch');
    assert.ok(o2.stderr.includes('hard links'), o2.stderr);
  });

  test('fix 6: one job named by a static and a restamped entry is refused: seed-index-invalid', () => {
    const r = newRoot('fix6');
    const out = refused(r, ['seed'], scriptEnv(r, { UIQ_SANDBOX_SEED_GENERATOR: genOf('overlap') }), 'seed-index-invalid');
    assert.ok(out.stderr.includes('job-running'), out.stderr);
    assert.ok(!existsSync(join(r.root, 'seed')));
  });

  test('fix 7: a stateId inside an unparseable graph is accepted for an *.error key only', () => {
    const r = newRoot('fix7');
    const out = refused(r, ['seed'], scriptEnv(r, { UIQ_SANDBOX_SEED_GENERATOR: genOf('broken-nonerror') }), 'seed-params-missing');
    assert.ok(out.stderr.includes('state-detail.not-measured'), out.stderr);
    const ok = newRoot('fix7-error');
    seedOk(ok, { UIQ_SANDBOX_SEED_GENERATOR: genOf('broken-error') });
  });
});
