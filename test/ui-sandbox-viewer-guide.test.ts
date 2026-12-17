// The chart viewer and the guide card in the UI sandbox (story sandbox-viewer-guide; contract C6 viewer_url,
// guide_url, guide_host_url): `scripts/ui-sandbox.sh seed` keeps the chart site and the guide client per seed id and
// build SHA, and `start --with-viewer-guide` serves them. Specs: .pHive/epics/ui-quality-passes/specs/sandbox-viewer-guide.feature.
//
// No crawl and no browser run here. Every root is a folder of this file's own under $TMPDIR (scripts/env.sh puts it
// under the host root, /pantheon on dragon), removed in after(). `seed` runs a stand-in generator (UIQ_SANDBOX_SEED_GENERATOR) that writes a
// small seed whose one snapshot is a minimal schema-2 graph, and a stand-in checkout (UIQ_SANDBOX_CHART_REPO) whose
// bin/ariadne.js stands in for `ariadne chart` and `ariadne guide serve` and records how it was run. `start --build`
// serves a stand-in build folder of the repository's HEAD (its stubs are the commit's, its server.js a stand-in). The
// servers the switch adds are the real ones: the script's chart-site server, the repository's `ariadne guide serve`
// on the instance's snapshot, and the host page running the real fixture app (test/fixtures/server.ts).
//
// This story's tests live in a file of their own (the planner's rule for the sandbox stories after proof-grade-home);
// test/ui-sandbox.test.ts keeps its tests unchanged apart from the judge index's image sizes.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { underRoot } from './helpers/host-root.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = join(REPO, 'scripts', 'ui-sandbox.sh');
const KEYS = ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GOOGLE_GENERATIVE_AI_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY'];
const SIDE_ALLOWLIST = ['PATH', 'HOME', 'TMPDIR', 'HOSTNAME', 'ARIADNE_HOME', 'UIQ_SANDBOX_INSTANCE'];
const REPO_HEAD = spawnSync('git', ['-C', REPO, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
const PORT_MIN = 3310;
const PORT_MAX = 3399;

assert.ok(underRoot(resolve(tmpdir())), 'host rule: run tests via scripts/env.sh');
const BASE = mkdtempSync(join(tmpdir(), 'ariadne-ui-sandbox-vg-'));
const GEN = join(BASE, 'gen.cjs');
const CHART_REPO = join(BASE, 'chart-repo');
const CHART_CALLS = join(BASE, 'chart-calls.jsonl');
const CALLER_HOME = join(BASE, 'caller-home');
const CALLER_TMP = join(BASE, 'caller-tmp');

// ---------------------------------------------------------------------------------- stand-ins

/** A minimal schema-2 graph: enough for `ariadne guide serve` to load it and answer /health. */
const GRAPH = {
  snapshot: {
    id: 'snap-a', schemaVersion: 2, target: 'seedapp', startUrl: 'http://127.0.0.1:1/', appVersion: null, role: 'signed-out',
    viewport: { name: 'desktop', width: 1440, height: 900, class: 'desktop' }, startedAt: '2026-12-02T00:00:00.000Z', finishedAt: '2026-12-02T00:01:00.000Z',
  },
  states: [],
  edges: [],
};
/** The stand-in for make-sandbox-seed.ts: one snapshot, and a default set naming it for the three non-route views. */
const GEN_TEXT = `"use strict";
const fs = require("node:fs");
const path = require("node:path");
const seed = process.argv[2];
const w = (rel, text) => { fs.mkdirSync(path.dirname(path.join(seed, rel)), { recursive: true }); fs.writeFileSync(path.join(seed, rel), text); };
w("home/jobs/job-static.json", JSON.stringify({ id: "job-static", state: "done", heartbeatAt: "2026-12-01T00:00:00.000Z" }, null, 2) + "\\n");
w("runs/snap-a/graph.json", ${JSON.stringify(`${JSON.stringify(GRAPH)}\n`)});
const e = { params: { snapshotId: "snap-a" }, clock: "static" };
console.log(JSON.stringify({ sets: { default: { "home.loaded": { params: {}, clock: "static" }, "viewer-graph.loaded": e, "viewer-table.loaded": e, "guide-card.loaded": e } }, crawl: null, generators: [] }));
`;
/** The stand-in viewer page: the table button, a marker, and </body> (what /table/ adds a script before). */
const STAND_IN_INDEX = '<!doctype html><html><head><title>stand-in chart</title><link rel="stylesheet" href="viewer.css"></head><body><button id="table-btn" aria-pressed="false">Table</button><div id="table-view" hidden></div><script src="viewer.js"></script></body></html>\n';
const STAND_IN_CLIENT = '/* stand-in guide client */ window.AriadneGuide = { start: function () { return Promise.resolve(); } };\n';
/** The stand-in checkout's bin/ariadne.js: `chart` writes a small site; `guide serve` answers /client.js and /health. */
const CHART_BIN = `"use strict";
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const argv = process.argv.slice(2);
const environ = fs.readFileSync("/proc/self/environ").toString("latin1").split("\\0").filter(Boolean).map((kv) => kv.split("=")[0]);
fs.appendFileSync(${JSON.stringify(CHART_CALLS)}, JSON.stringify({ argv, cwd: process.cwd(), environ }) + "\\n");
if (argv[0] === "chart") {
  const out = argv[argv.indexOf("--out") + 1];
  fs.mkdirSync(path.join(out, "vendor"), { recursive: true });
  fs.writeFileSync(path.join(out, "index.html"), ${JSON.stringify(STAND_IN_INDEX)});
  fs.writeFileSync(path.join(out, "viewer.js"), "window.ariadneViewer = {};\\n");
  fs.writeFileSync(path.join(out, "viewer.css"), "body { margin: 0 }\\n");
  fs.writeFileSync(path.join(out, "vendor", "lib.js"), "// vendored\\n");
  console.log("chart: " + out + "/index.html (4 files)");
} else if (argv[0] === "guide" && argv[1] === "serve") {
  const s = http.createServer((req, res) => {
    if (req.url === "/client.js") { res.writeHead(200, { "content-type": "text/javascript" }); res.end(${JSON.stringify(STAND_IN_CLIENT)}); return; }
    if (req.url === "/health") { res.writeHead(200); res.end('{"ok":true}'); return; }
    res.writeHead(404); res.end();
  });
  s.listen(Number(argv[argv.indexOf("--port") + 1]), argv[argv.indexOf("--host") + 1], () => console.log("guide: http://127.0.0.1:" + s.address().port + " (1 snapshot)"));
} else process.exit(2);
`;
/** The stand-in standalone server of a planted build: / answers 200. */
const STAND_IN_SERVER = `"use strict";
require("node:http").createServer((req, res) => { res.writeHead(req.url === "/" ? 200 : 404); res.end("stand-in UI"); }).listen(Number(process.env.PORT), process.env.HOSTNAME);
`;

// ---------------------------------------------------------------------------------- helpers

interface State {
  instance: string; port: number; pid: number; pgid: number; seed_id: string | null; content_sha256: string | null; base_url: string;
  viewer_url: string | null; guide_url: string | null; guide_host_url: string | null; [k: string]: unknown;
}
const sha = (b: Buffer | string): string => createHash('sha256').update(b).digest('hex');
const lastLine = (s: string): string => s.trim().split('\n').pop() ?? '';
const mode = (p: string): number => statSync(p).mode & 0o777;

function newRoot(name: string): string {
  const root = join(BASE, name, 'root');
  mkdirSync(root, { recursive: true, mode: 0o700 });
  chmodSync(join(BASE, name), 0o700);
  chmodSync(root, 0o700);
  return root;
}
function scriptEnv(root: string, over: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env, HOME: CALLER_HOME, TMPDIR: CALLER_TMP, UIQ_SANDBOX_ROOT: root, UIQ_SANDBOX_ARCHIVE: join(dirname(root), 'archive'),
    UIQ_SANDBOX_SEED_GENERATOR: GEN, UIQ_SANDBOX_CHART_REPO: CHART_REPO,
  };
  for (const k of ['ARIADNE_BIN', 'ARIADNE_LOCK', 'UIQ_SANDBOX_BUILD', 'NODE_TEST_CONTEXT', 'NODE_OPTIONS', ...KEYS]) delete env[k];
  for (const [k, v] of Object.entries(over)) {
    if (v === undefined) delete env[k];
    else env[k] = v;
  }
  return env;
}
function run(args: string[], env: NodeJS.ProcessEnv): SpawnSyncReturns<string> {
  return spawnSync(SCRIPT, args, { cwd: REPO, env, encoding: 'utf8', timeout: 300_000 });
}
/** Plants <root>/builds/<sha> as `build` lays one out: the commit's stubs, a stand-in server, build.json. */
function plantBuild(root: string, s = REPO_HEAD): string {
  const dir = join(root, 'builds', s);
  mkdirSync(join(root, 'builds'), { recursive: true, mode: 0o700 });
  mkdirSync(join(dir, 'standalone', 'ui', '.next', 'static'), { recursive: true, mode: 0o700 });
  mkdirSync(join(dir, 'bin'), { mode: 0o700 });
  writeFileSync(join(dir, 'standalone', 'ui', 'server.js'), STAND_IN_SERVER);
  writeFileSync(join(dir, 'standalone', 'ui', 'package.json'), '{"type":"commonjs"}\n');
  for (const name of ['ariadne', 'ariadne-deny-all']) {
    const blob = spawnSync('git', ['-C', REPO, 'show', `${s}:ui/e2e/fixtures/bin/${name}`], { encoding: 'buffer', maxBuffer: 1 << 24 }).stdout;
    writeFileSync(join(dir, 'bin', name), blob, { mode: 0o700 });
  }
  writeFileSync(join(dir, 'build.json'), JSON.stringify({ schema: 1, build_sha: s }));
  return dir;
}
/** seed, with the id committed for the root (<root>/seed.id) once it exists. Returns the id and the run. */
function seedOk(root: string, over: Record<string, string | undefined> = {}): { id: string; out: SpawnSyncReturns<string> } {
  const out = run(['seed'], scriptEnv(root, over));
  assert.equal(out.status, 0, `seed failed:\n${out.stderr}`);
  const id = lastLine(out.stdout);
  assert.match(id, /^[0-9a-f]{64}$/);
  if (!existsSync(join(root, 'seed.id'))) writeFileSync(join(root, 'seed.id'), `${id}\n`);
  return { id, out };
}
const started = new Map<string, string>(); // state file -> root
function startOk(root: string, args: string[], over: Record<string, string | undefined> = {}): State {
  const out = run(['start', ...args], scriptEnv(root, over));
  assert.equal(out.status, 0, `start failed:\n${out.stderr}`);
  const file = lastLine(out.stdout);
  started.set(file, root);
  return JSON.parse(readFileSync(file, 'utf8')) as State;
}
function stopOk(s: State): void {
  const file = join(s.instance, 'state.json');
  const out = run(['stop', s.instance], scriptEnv(started.get(file) ?? dirname(s.instance)));
  assert.equal(out.status, 0, out.stderr);
  started.delete(file);
}
/** A refusal: non-zero, the rule named, and no state.json anywhere under the root. */
function refused(root: string, args: string[], env: NodeJS.ProcessEnv, rule: string): SpawnSyncReturns<string> {
  const out = run(args, env);
  assert.notEqual(out.status, 0, `expected a refusal [${rule}]:\n${out.stdout}${out.stderr}`);
  assert.ok(out.stderr.includes(`refused [${rule}]`), `expected rule ${rule}, got:\n${out.stderr}`);
  for (const e of readdirSync(root)) assert.ok(!existsSync(join(root, e, 'state.json')) || started.has(join(root, e, 'state.json')), `${e} has a state.json`);
  return out;
}
/** Every file and folder under `dir`: path, mode, mtime and a file's SHA-256. */
function listing(dir: string): string[] {
  const out: string[] = [];
  const walk = (rel: string): void => {
    for (const n of readdirSync(join(dir, rel)).sort()) {
      const r = rel ? `${rel}/${n}` : n;
      const st = statSync(join(dir, r));
      if (st.isDirectory()) {
        out.push(`${r}/ ${(st.mode & 0o777).toString(8)} ${st.mtimeMs}`);
        walk(r);
      } else out.push(`${r} ${(st.mode & 0o777).toString(8)} ${st.mtimeMs} ${sha(readFileSync(join(dir, r)))}`);
    }
  };
  walk('');
  return out;
}
const chartCalls = (): { argv: string[]; cwd: string; environ: string[] }[] =>
  (existsSync(CHART_CALLS) ? readFileSync(CHART_CALLS, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { argv: string[]; cwd: string; environ: string[] }) : []);
function get(url: string): Promise<{ status: number; body: string; type: string }> {
  return new Promise((res, rej) => {
    const req = request(url, { method: 'GET', timeout: 30_000 }, (r) => {
      const chunks: Buffer[] = [];
      r.on('data', (d: Buffer) => chunks.push(d));
      r.on('end', () => res({ status: r.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8'), type: String(r.headers['content-type'] ?? '') }));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', rej);
    req.end();
  });
}
/** Live processes of process group `pgid`. */
function groupPids(pgid: number): number[] {
  const out: number[] = [];
  for (const n of readdirSync('/proc')) {
    if (!/^\d+$/.test(n)) continue;
    try {
      const s = readFileSync(`/proc/${n}/stat`, 'utf8');
      const r = s.slice(s.lastIndexOf(')') + 2).split(' ');
      if (r[0] !== 'Z' && Number(r[2]) === pgid) out.push(Number(n));
    } catch {
      // gone
    }
  }
  return out;
}
function environ(pid: number): string[] {
  try {
    return readFileSync(`/proc/${pid}/environ`).toString('latin1').split('\0').filter(Boolean);
  } catch {
    return [];
  }
}
/** Processes anywhere whose environment names the instance (its home or its identity variable). */
function namingInstance(inst: string): number[] {
  return readdirSync('/proc').filter((n) => /^\d+$/.test(n)).map(Number)
    .filter((p) => environ(p).some((kv) => kv === `UIQ_SANDBOX_INSTANCE=${inst}` || kv === `ARIADNE_HOME=${inst}/home`));
}
/** Listening TCP sockets (both families): family, address (hex), port, inode. */
function listeners(): { family: string; addr: string; port: number; inode: string }[] {
  const out: { family: string; addr: string; port: number; inode: string }[] = [];
  for (const family of ['tcp', 'tcp6']) {
    for (const line of readFileSync(`/proc/net/${family}`, 'utf8').split('\n').slice(1)) {
      const f = line.trim().split(/\s+/);
      if (f.length < 10 || f[3] !== '0A') continue;
      const [addr, port] = (f[1] as string).split(':');
      out.push({ family, addr: addr as string, port: parseInt(port as string, 16), inode: f[9] as string });
    }
  }
  return out;
}
function socketInodes(pid: number): Set<string> {
  const out = new Set<string>();
  let fds: string[] = [];
  try {
    fds = readdirSync(`/proc/${pid}/fd`);
  } catch {
    return out;
  }
  for (const fd of fds) {
    try {
      const m = readlinkSync(`/proc/${pid}/fd/${fd}`).match(/^socket:\[(\d+)\]$/);
      if (m) out.add(m[1] as string);
    } catch {
      // closed meanwhile
    }
  }
  return out;
}
const portOf = (u: string | null): number => Number(new URL(String(u)).port);

// ---------------------------------------------------------------------------------- setup

let ROOT = '';
let SEED_ID = '';
let DERIVED = '';

before(() => {
  for (const d of [CALLER_HOME, CALLER_TMP, join(CHART_REPO, 'bin')]) mkdirSync(d, { recursive: true, mode: 0o700 });
  writeFileSync(GEN, GEN_TEXT);
  writeFileSync(join(CHART_REPO, 'bin', 'ariadne.js'), CHART_BIN);
  ROOT = newRoot('main');
  plantBuild(ROOT);
  SEED_ID = seedOk(ROOT).id;
  DERIVED = join(ROOT, 'derived', SEED_ID, REPO_HEAD);
});

after(() => {
  for (const [file, root] of started) run(['stop', dirname(file)], scriptEnv(root));
  spawnSync('chmod', ['-R', 'u+w', BASE]);
  rmSync(BASE, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------------- seed

describe('seed: the chart site and the guide client, per seed and build (AC1, AC8)', () => {
  test('AC1: seed ran the chart command of the checkout on the seed\'s snapshot and kept the site outside the hashed seed', () => {
    const calls = chartCalls();
    const chart = calls.filter((c) => c.argv[0] === 'chart');
    const guide = calls.filter((c) => c.argv[0] === 'guide');
    assert.equal(chart.length, 1);
    assert.equal(guide.length, 1);
    // `ariadne chart <runDir> --out <dir>`: the seed's own run folder, a workspace output; run from the checkout.
    assert.equal(chart[0]?.argv[1], join(ROOT, 'seed', 'runs', 'snap-a'));
    assert.equal(chart[0]?.argv[2], '--out');
    assert.match(chart[0]?.argv[3] ?? '', new RegExp(`^${join(ROOT, 'derived')}/\\.tmp-[A-Za-z0-9]+/out/chart$`));
    assert.equal(chart[0]?.cwd, CHART_REPO);
    // `ariadne guide serve --config <the committed sandbox config> <runDir> --host 127.0.0.1 --port 0`.
    assert.deepEqual(guide[0]?.argv, ['guide', 'serve', '--config', join(CHART_REPO, 'test', 'fixtures', 'configs', 'sandbox-guide.json'), join(ROOT, 'seed', 'runs', 'snap-a'), '--host', '127.0.0.1', '--port', '0']);
    // An allowlisted environment: no key, no home of the caller's.
    for (const c of calls) assert.deepEqual([...c.environ].sort(), ['HOME', 'PATH', 'TMPDIR']);
    // The derived folder: chart/, guide/client.js and derived.json, named by the seed id and HEAD, read-only.
    assert.ok(existsSync(join(DERIVED, 'chart', 'index.html')));
    assert.equal(readFileSync(join(DERIVED, 'chart', 'index.html'), 'utf8'), STAND_IN_INDEX);
    assert.equal(readFileSync(join(DERIVED, 'guide', 'client.js'), 'utf8'), STAND_IN_CLIENT);
    const rec = JSON.parse(readFileSync(join(DERIVED, 'derived.json'), 'utf8')) as Record<string, unknown>;
    assert.equal(rec.seed_id, SEED_ID);
    assert.equal(rec.build_sha, REPO_HEAD);
    assert.equal(rec.chart_snapshot, 'snap-a');
    assert.equal(rec.guide_snapshot, 'snap-a');
    const files = rec.files as Record<string, string>;
    assert.deepEqual(Object.keys(files).sort(), ['chart/index.html', 'chart/vendor/lib.js', 'chart/viewer.css', 'chart/viewer.js', 'guide/client.js']);
    for (const [r, h] of Object.entries(files)) assert.equal(sha(readFileSync(join(DERIVED, r))), h, r);
    assert.equal(mode(DERIVED), 0o500);
    assert.equal(mode(join(DERIVED, 'chart')), 0o500);
    assert.equal(mode(join(DERIVED, 'chart', 'index.html')), 0o400);
    // Outside the seed: nothing of it under <root>/seed, and no workspace left.
    assert.deepEqual(readdirSync(join(ROOT, 'seed')).sort(), ['home', 'runs', 'seed-index.json']);
    assert.deepEqual(readdirSync(join(ROOT, 'derived')).sort(), [SEED_ID]);
  });

  test('AC1: a second seed rebuilds nothing, and the seed and its id are unchanged', () => {
    const before = listing(ROOT.replace(/\/root$/, ''));
    const calls = chartCalls().length;
    const { id, out } = seedOk(ROOT);
    assert.equal(id, SEED_ID);
    assert.match(out.stderr, /verify in .*; nothing to do/);
    assert.equal(chartCalls().length, calls, 'the chart command ran again');
    // Nothing under the seed, the derived folder or the archive changed (seed.lock's mtime aside).
    assert.deepEqual(listing(ROOT.replace(/\/root$/, '')).filter((l) => !l.startsWith('root/seed.lock')), before.filter((l) => !l.startsWith('root/seed.lock')));
  });

  test('AC1: no build folder for HEAD, or no viewer snapshot in the seed index: seed exits 0 with the id and builds nothing', () => {
    const r1 = newRoot('no-build');
    const calls = chartCalls().length;
    const { out } = seedOk(r1);
    assert.match(out.stderr, /no build folder for HEAD/);
    assert.equal(existsSync(join(r1, 'derived')), false);
    assert.equal(chartCalls().length, calls);
    // A generator whose default set names no viewer snapshot.
    const r2 = newRoot('no-viewer');
    plantBuild(r2);
    const gen2 = join(BASE, 'gen-no-viewer.cjs');
    writeFileSync(gen2, GEN_TEXT.replace(/"viewer-graph\.loaded": e, /, ''));
    const o2 = seedOk(r2, { UIQ_SANDBOX_SEED_GENERATOR: gen2 }).out;
    assert.match(o2.stderr, /names no snapshot for viewer-graph\.loaded/);
    assert.equal(existsSync(join(r2, 'derived')), false);
    assert.equal(chartCalls().length, calls);
  });

  test('a derived folder that no longer matches its derived.json is refused by seed and by start, and left as it is', () => {
    const r = newRoot('tampered');
    plantBuild(r);
    const { id } = seedOk(r);
    const d = join(r, 'derived', id, REPO_HEAD);
    chmodSync(d, 0o700);
    chmodSync(join(d, 'chart'), 0o700);
    chmodSync(join(d, 'chart', 'index.html'), 0o600);
    writeFileSync(join(d, 'chart', 'index.html'), '<p>changed</p>');
    const out = run(['seed'], scriptEnv(r));
    assert.notEqual(out.status, 0);
    assert.match(out.stderr, /refused \[derived-mismatch\]: .*chart\/index\.html/);
    assert.equal(readFileSync(join(d, 'chart', 'index.html'), 'utf8'), '<p>changed</p>');
    refused(r, ['start', '--build', REPO_HEAD, '--with-viewer-guide'], scriptEnv(r), 'derived-mismatch');
    // A file added to the folder is a mismatch too.
    writeFileSync(join(d, 'chart', 'index.html'), STAND_IN_INDEX);
    writeFileSync(join(d, 'chart', 'extra.js'), '// extra');
    refused(r, ['start', '--build', REPO_HEAD, '--with-viewer-guide'], scriptEnv(r), 'derived-mismatch');
  });

  test('UIQ_SANDBOX_CHART_REPO is honoured only with a root other than the default, and refused before anything is read or locked', () => {
    // UIQ_SANDBOX_ROOT unset: the default root. The refusal comes before the seed lock, the seed or the archive is touched.
    const env = scriptEnv(ROOT, { UIQ_SANDBOX_ROOT: undefined, UIQ_SANDBOX_ARCHIVE: undefined, UIQ_SANDBOX_SEED_GENERATOR: undefined });
    const out = run(['seed'], env);
    assert.notEqual(out.status, 0);
    assert.match(out.stderr, /refused \[chart-repo-needs-root\]/);
    const r = newRoot('chart-repo-missing');
    const o2 = run(['seed'], scriptEnv(r, { UIQ_SANDBOX_CHART_REPO: join(BASE, 'no-such-checkout') }));
    assert.match(o2.stderr, /refused \[chart-repo-needs-root\]/);
    assert.deepEqual(readdirSync(r), []);
  });
});

// ---------------------------------------------------------------------------------- start

describe('start --with-viewer-guide (AC2, AC5, AC7, AC8, SEC MOD-10, SEC MAJ-2)', () => {
  test('refusals: the override build, data not from a seed, no derived folder, a value or a repeat of the switch', () => {
    // The test-only override build has no build SHA, so no derived folder can match it.
    const over = join(BASE, 'override');
    mkdirSync(over, { recursive: true });
    writeFileSync(join(over, 'server.js'), STAND_IN_SERVER);
    refused(ROOT, ['start', '--with-viewer-guide'], scriptEnv(ROOT, { UIQ_SANDBOX_BUILD: over }), 'viewer-guide-needs-build');
    // local-real data is not the seed's.
    const src = join(BASE, 'source');
    mkdirSync(src, { recursive: true });
    refused(ROOT, ['start', '--build', REPO_HEAD, '--mode', 'perf', '--data', 'local-real', '--source', src, '--with-viewer-guide'], scriptEnv(ROOT), 'viewer-guide-needs-seed');
    // A seed seeded before the build existed: no derived folder for that build.
    const r = newRoot('no-derived');
    seedOk(r);
    plantBuild(r);
    refused(r, ['start', '--build', REPO_HEAD, '--with-viewer-guide'], scriptEnv(r), 'no-derived');
    refused(ROOT, ['start', '--build', REPO_HEAD, '--with-viewer-guide=1'], scriptEnv(ROOT), 'usage');
    refused(ROOT, ['start', '--build', REPO_HEAD, '--with-viewer-guide', '--with-viewer-guide'], scriptEnv(ROOT), 'usage');
  });

  test('without the switch the three URLs are null and nothing is added', () => {
    const s = startOk(ROOT, ['--build', REPO_HEAD]);
    for (const k of ['viewer_url', 'guide_url', 'guide_host_url'] as const) assert.equal(s[k], null, k);
    assert.deepEqual(groupPids(s.pgid), [s.pid]);
    assert.equal(existsSync(join(s.instance, 'vg')), false);
    stopOk(s);
  });

  test('with the switch: three loopback URLs on ports of their own; each view answers; loopback only; no key; nothing written under home/, runs/ or outside the instance; stop ends it all', async () => {
    const keyEnv = Object.fromEntries(KEYS.map((k) => [k, `canary-${k}`]));
    const homeBefore = listing(CALLER_HOME);
    const s = startOk(ROOT, ['--build', REPO_HEAD, '--with-viewer-guide'], { ...keyEnv, HOSTNAME: '0.0.0.0', HOST: '0.0.0.0' });
    const inst = s.instance;
    // AC2: http://127.0.0.1:<port>, ports of 3310 to 3399, all different and none the instance's.
    const urls = [s.viewer_url, s.guide_url, s.guide_host_url];
    for (const u of urls) assert.match(String(u), /^http:\/\/127\.0\.0\.1:\d{4}$/);
    const ports = urls.map(portOf);
    for (const p of ports) assert.ok(p >= PORT_MIN && p <= PORT_MAX, String(p));
    assert.equal(new Set([s.port, ...ports]).size, 4);

    // AC2 and AC8: the viewer is the kept chart site (not src/viewer of the working tree); /table/ adds one script.
    const v = await get(`${s.viewer_url}/`);
    assert.equal(v.status, 200);
    assert.equal(v.body, readFileSync(join(DERIVED, 'chart', 'index.html'), 'utf8'));
    assert.notEqual(v.body, readFileSync(join(REPO, 'src', 'viewer', 'index.html'), 'utf8'));
    const t = await get(`${s.viewer_url}/table/`);
    assert.equal(t.status, 200);
    assert.equal(t.body.replace(/<script>\(function\(\)\{function go\(\)[\s\S]*?<\/script><\/body>/, '</body>'), v.body, 'the table page is the viewer page plus one script');
    assert.match(t.body, /getElementById\("table-btn"\)[\s\S]*click\(\)/);
    assert.equal((await get(`${s.viewer_url}/table/viewer.js`)).body, readFileSync(join(DERIVED, 'chart', 'viewer.js'), 'utf8'));
    // The chart-site server serves nothing outside the site and only GET and HEAD.
    assert.equal((await get(`${s.viewer_url}/../derived.json`)).status, 404);
    assert.equal((await get(`${s.viewer_url}/%2e%2e/derived.json`)).status, 404);
    assert.equal((await get(`${s.viewer_url}/%2e%2e/%2e%2e/build.json`)).status, 404);

    // AC2: the guide server is `ariadne guide serve` of the repository, on the instance's snapshot.
    const g = await get(`${s.guide_url}/health`);
    assert.equal(g.status, 200);
    assert.deepEqual(JSON.parse(g.body), { ok: true, snapshots: 1 });
    const cfg = JSON.parse(readFileSync(join(inst, 'vg', 'guide-config.json'), 'utf8')) as { guide: { server: Record<string, unknown> } };
    assert.deepEqual(cfg.guide.server.corsOrigins, [s.guide_host_url]);
    assert.equal(cfg.guide.server.driftLog, join(inst, 'vg', 'guide-drift.jsonl'));
    assert.equal(cfg.guide.server.host, '127.0.0.1');
    assert.equal(cfg.guide.server.port, ports[1]);

    // AC2: the host page is the fixture app, with the kept client and one start call added.
    const h = await get(`${s.guide_host_url}/`);
    assert.equal(h.status, 200);
    assert.match(h.body, /<h1>Fixture home<\/h1>/);
    // The fixture app has no viewport meta: the host page adds a device-width one (touch sizes), once.
    assert.match(h.body, /<head><meta name="viewport" content="width=device-width, initial-scale=1">/);
    assert.equal(h.body.split('name="viewport"').length, 2);
    assert.match(h.body, /<script src="\/\.ariadne-guide\/client\.js"><\/script><script src="\/\.ariadne-guide\/start\.js"><\/script><\/body>/);
    assert.equal((await get(`${s.guide_host_url}/.ariadne-guide/client.js`)).body, STAND_IN_CLIENT);
    const st = await get(`${s.guide_host_url}/.ariadne-guide/start.js`);
    assert.equal(st.body, `AriadneGuide.start("meet the team", { server: ${JSON.stringify(s.guide_url)}, persist: false, reportDrift: false });\n`);
    assert.match((await get(`${s.guide_host_url}/about`)).body, /<h1>About<\/h1>/);

    // AC5 and AC7: the processes of the group. The UI server leads it; the three added ones and their children follow.
    const pids = groupPids(s.pgid);
    assert.ok(pids.includes(s.pid));
    assert.ok(pids.length >= 4, `group ${s.pgid}: ${pids.join(' ')}`);
    for (const p of pids) {
      const env = environ(p);
      const names = env.map((kv) => kv.split('=')[0] as string);
      for (const k of KEYS) assert.equal(names.includes(k), false, `${p} holds ${k}`);
      assert.ok(!env.some((kv) => kv.includes('canary-')), `${p} holds a canary value`);
      assert.ok(!names.includes('HOST'), `${p} holds HOST`);
      if (p === s.pid) continue;
      for (const n of names) assert.ok(SIDE_ALLOWLIST.includes(n), `${p} holds ${n}`);
      assert.ok(env.includes(`ARIADNE_HOME=${inst}/home`) && env.includes(`UIQ_SANDBOX_INSTANCE=${inst}`), `${p} lacks the identity`);
      assert.ok(env.includes(`HOME=${inst}/vg/home`) && env.includes(`TMPDIR=${inst}/vg/tmp`), `${p}: HOME or TMPDIR outside the instance`);
    }
    // SEC MOD-10: every listening socket of a process of the instance is on 127.0.0.1, whatever HOSTNAME and HOST said.
    const inodes = new Set<string>();
    for (const p of pids) for (const i of socketInodes(p)) inodes.add(i);
    const owned = listeners().filter((l) => inodes.has(l.inode));
    for (const p of [s.port, ...ports]) assert.ok(owned.some((l) => l.port === p), `port ${p} is not a listener of the instance`);
    for (const l of owned) assert.ok(l.family === 'tcp' && l.addr === '0100007F', `${l.family} ${l.addr}:${l.port}`);

    // SEC MAJ-2: the views were opened; home/ and runs/ still hash to content_sha256.
    const { instanceHash } = await import('../scripts/ui-quality/instance.ts');
    assert.equal(instanceHash(inst), s.content_sha256);
    // AC7: the drift log path and every file the added servers write are in the instance; the caller's home is untouched.
    assert.deepEqual(listing(CALLER_HOME), homeBefore);
    assert.deepEqual(readdirSync(join(inst, 'vg')).sort().filter((n) => !n.endsWith('.log')), ['guide-config.json', 'home', 'tmp']);

    // AC5: stop ends every process start started, frees every port and deletes state.json.
    stopOk(s);
    assert.deepEqual(groupPids(s.pgid), []);
    assert.deepEqual(namingInstance(inst), []);
    const after = listeners();
    for (const p of [s.port, ...ports]) assert.ok(!after.some((l) => l.port === p), `port ${p} still has a listener`);
    for (const l of owned) assert.ok(!after.some((x) => x.inode === l.inode), `the socket on ${l.port} is still open`);
    assert.equal(existsSync(join(inst, 'state.json')), false);
  });

  test('the ports the switch takes are skipped by the next start while the instance runs', () => {
    const a = startOk(ROOT, ['--build', REPO_HEAD, '--with-viewer-guide']);
    const b = startOk(ROOT, ['--build', REPO_HEAD]);
    const taken = [a.port, portOf(a.viewer_url), portOf(a.guide_url), portOf(a.guide_host_url)];
    assert.equal(taken.includes(b.port), false, `the second instance took ${b.port}`);
    stopOk(b);
    stopOk(a);
  });
});
