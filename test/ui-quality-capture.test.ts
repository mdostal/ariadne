// The capture runner and scenario generator of plan ui-quality-passes (story capture-route-views):
// scripts/ui-quality/gen-scenarios.ts and scripts/ui-quality/capture.ts. Specs:
// .pHive/epics/ui-quality-passes/specs/capture-route-views.feature. "[SEC ...]" names a criterion of the
// security plan audit.
//
// Stand-ins only, so `npm test` needs no browser, no sandbox instance and no SimMan: a stand-in repository
// (a git checkout whose HEAD commits seed.id and simman.pin, with copies of the real view files, sizes table
// and deny list), a stand-in SimMan worktree whose bin/simman logs its argv, environment and working
// directory and writes small PNGs and a run report as SimMan does, stand-in instance folders (state.json,
// home/, runs/, seed-index.json) and one stand-in page server on 127.0.0.1. Everything lives in one folder
// under $TMPDIR (scripts/env.sh puts it under /pantheon), removed in after().
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { hostname, tmpdir, userInfo } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { instanceHash, KEY_VARS } from '../scripts/ui-quality/judge-session.ts';
import { fillRoute, loadManifest, readYaml, REPO_ROOT as MANIFEST_REPO_ROOT, SIZES_PATH, VIEWS_DIR } from '../scripts/ui-quality/manifest.ts';
import {
  ALLOWED_ACTS, CAPTURE_SIZES, checkScenario, DENSITY_QUERY, deviceString, FULL_LOOK_STOPS, GenError, generateScenarios, parseSeedIndex,
  readSeedIndex, scenarioActs, writeScenarios,
} from '../scripts/ui-quality/gen-scenarios.ts';
import {
  captureArgs, fullSizeProblem, IMAGE_KEYS, INDEX_KEYS, INDEX_OPTIONAL_KEYS, PAGE_TEXT_CHECK, readCaptureIndex, reportTextHits,
} from '../scripts/ui-quality/capture.ts';
import { checkCaptureIndex, checkInstance, instanceHash as stableBaseHash, STABLE_HEARTBEAT, stableContentHash } from '../scripts/ui-quality/instance.ts';
import { judgedImages } from '../scripts/ui-quality/judge-session.ts';
import { decodeCssEscapes, decodeEntities, pageDenyHits, svgDataUrls } from '../scripts/ui-quality/simman-smoke.ts';
import { readSandboxState } from '../ui/e2e/sandbox-state.ts';
import { underRoot } from './helpers/host-root.ts';

/** ARIADNE_HOST_ROOT for a child given a minimal environment, so it resolves the same root as this run. */
const hostRootEnv = (): Record<string, string> => (process.env.ARIADNE_HOST_ROOT ? { ARIADNE_HOST_ROOT: process.env.ARIADNE_HOST_ROOT } : {});

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
assert.ok(underRoot(resolve(tmpdir())), 'host rule: run tests via scripts/env.sh');
const BASE = mkdtempSync(join(tmpdir(), 'ariadne-capture-'));
const SREPO = join(BASE, 'repo');
const SIMMAN_ROOT = join(BASE, 'simman');
const WT = join(SIMMAN_ROOT, 'wt');
const SANDBOX = join(BASE, 'sandbox');
const SCRATCH = join(BASE, 'scratch');
const CTRL = join(BASE, 'control.json');
const PAGES = join(BASE, 'pages.json');
const PROBES = join(BASE, 'probes');
const ENTRY = join(BASE, 'entry.mts');
const TSX = pathToFileURL(join(REPO, 'node_modules', 'tsx', 'dist', 'loader.mjs')).href;
const SEED_ID = randomBytes(32).toString('hex');
const OTHER_SEED = randomBytes(32).toString('hex');
const CANARY = `uiqCaptureCanary-${randomBytes(12).toString('hex')}`;
const REAL_SEED_INDEX = join(REPO, 'scenarios', 'ui-quality', 'seed-index.json');
/** The stand-in seed index: the real one with the stand-in seed id; the stand-in repository commits these bytes. */
const SEED_INDEX_TEXT = (id: string): string => `${JSON.stringify({ ...(JSON.parse(readFileSync(REAL_SEED_INDEX, 'utf8')) as object), seed_id: id }, null, 2)}\n`;
/** The job file the seed index marks clock: restamped (start rewrites its heartbeat). */
const RESTAMPED_JOB = 'home/jobs/20261201T001500Z-runn.json';
// The manifest's paths, taken from the loader (it is the only file that names them), moved under the stand-in repository.
const S_VIEWS = join(SREPO, relative(MANIFEST_REPO_ROOT, VIEWS_DIR));
const S_SIZES = join(SREPO, relative(MANIFEST_REPO_ROOT, SIZES_PATH));
let pin = '';
let server: ChildProcess | null = null;
let serverPort = 0;

const sha256hex = (b: Buffer | string): string => createHash('sha256').update(b).digest('hex');
const git = (dir: string, args: string[]): string => {
  const r = spawnSync('git', ['-C', dir, '-c', 'user.name=uiq-test', '-c', 'user.email=uiq-test@example.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};
const setControl = (c: Record<string, unknown>): void => writeFileSync(CTRL, JSON.stringify(c));
const setPages = (p: Record<string, string>): void => writeFileSync(PAGES, JSON.stringify(p));
const probes = (): Record<string, unknown>[] => (existsSync(PROBES) ? readdirSync(PROBES).sort().map((f) => JSON.parse(readFileSync(join(PROBES, f), 'utf8')) as Record<string, unknown>) : []);
const runProbes = (): Record<string, unknown>[] => probes().filter((p) => (p.argv as string[])[0] === 'run');
const clearProbes = (): void => rmSync(PROBES, { recursive: true, force: true });
const readJson = (f: string): Record<string, unknown> => JSON.parse(readFileSync(f, 'utf8')) as Record<string, unknown>;
const mode = (p: string): number => statSync(p).mode & 0o777;
const fakeSha = (): string => randomBytes(20).toString('hex');
/** Every file under `dir` whose bytes hold `marker` (the stand-in writes each PNG with its scenario's path tail). */
function filesHolding(dir: string, marker: string, anyFile = false): string[] {
  const out: string[] = [];
  const walk = (d: string): void => {
    if (!existsSync(d)) return;
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (lstatSync(p).isDirectory()) walk(p);
      else if ((anyFile || n.endsWith('.png')) && readFileSync(p).includes(marker)) out.push(p);
    }
  };
  walk(dir);
  return out;
}
const pngsUnder = (dir: string): string[] => filesHolding(dir, '');

/** The stand-in `simman`: logs a probe, prints usage, or acts out one capture run as control.json says. */
const STAND_SIMMAN = `"use strict";
const fs = require("node:fs"), path = require("node:path");
const c = JSON.parse(fs.readFileSync(${JSON.stringify(CTRL)}, "utf8"));
const argv = process.argv.slice(2);
const keys = ${JSON.stringify(KEY_VARS)};
fs.mkdirSync(${JSON.stringify(PROBES)}, { recursive: true });
fs.writeFileSync(path.join(${JSON.stringify(PROBES)}, Date.now() + "-" + process.pid + ".json"), JSON.stringify({
  argv, envNames: Object.keys(process.env).sort(), keyValues: keys.map((k) => process.env[k] || null),
  canaryAnywhere: Object.values(process.env).some((v) => String(v).includes(${JSON.stringify(CANARY)})),
  cwd: process.cwd(), cwdEntries: fs.readdirSync(process.cwd()) }));
if (argv[0] === "--help") {
  process.stdout.write(c.usage || "usage: simman run <scenario> [--base-url] [--device] [--captures] [--json] [--read-only] [--allow-origin <o>] [--report <f>] [--build-id <id>] [--skip-verify]\\n");
  process.exit(0);
}
const at = (f) => argv[argv.indexOf(f) + 1];
const device = at("--device");
const m = device.match(/^(\\d+)x(\\d+)(?:@(\\d+))?/);
const s = Number(m[3] || 1), w = Number(m[1]) * s, h = Number(m[2]) * s;
const png = (pw, ph) => { const b = Buffer.alloc(32); Buffer.from("89504e470d0a1a0a0000000d49484452", "hex").copy(b); b.writeUInt32BE(pw, 16); b.writeUInt32BE(ph, 20); b.write(device + argv[1].slice(-40), 24); return b; };
const cap = at("--captures");
fs.mkdirSync(cap, { recursive: true });
const vs = c.viewportSize || [w, h];
if (!c.noViewport) fs.writeFileSync(path.join(cap, "viewport-0.png"), png(vs[0], vs[1]));
// A touch size's scenario ends with a look (VQM-08): real, decodable viewport PNGs under full/, one per stop
// (solid, a shade per stop, the path tail in a tEXt chunk), and the scroll positions in the stdout report.
const zlib = require("node:zlib");
const scen = JSON.parse(fs.readFileSync(argv[1], "utf8").split("\\n").slice(1).join("\\n"));
const lookDo = scen.steps[2] && scen.steps[2].do.look !== undefined ? scen.steps[2].do : null;
const chunk = (type, body) => { const h = Buffer.alloc(8); h.writeUInt32BE(body.length, 0); h.write(type, 4, "latin1"); const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(Buffer.concat([h.subarray(4), body])) >>> 0, 0); return Buffer.concat([h, body, crc]); };
const realPng = (pw, ph, shade) => { const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(pw, 0); ihdr.writeUInt32BE(ph, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((pw * 3 + 1) * ph, shade); for (let y = 0; y < ph; y++) raw[y * (pw * 3 + 1)] = 0;
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", ihdr), chunk("tEXt", Buffer.from("m\\0" + device + argv[1].slice(-40))), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]); };
const cssH = Number(m[2]), pageH = c.lookPageHeight || cssH * 2;
const scroll = lookDo ? lookDo.stops.map((f) => ({ top: f * (pageH - cssH), scrollHeight: pageH, clientHeight: cssH })) : null;
if (lookDo) {
  fs.mkdirSync(path.join(cap, "full"), { recursive: true, mode: 0o700 });
  lookDo.stops.forEach((f, k) => { if (k !== c.lookSkip) fs.writeFileSync(path.join(cap, "full", k + ".png"), realPng(w, h, 10 * k)); });
} else {
  fs.writeFileSync(path.join(cap, "full.png"), png(c.fullWidth || w + 200, h + 1500));
}
if (c.plant) fs.writeFileSync(c.plant, "");
const file = at("--report");
fs.mkdirSync(file + ".steps", { mode: 0o700 });
const origin = c.origin || new URL(at("--base-url")).origin;
const steps = ["Open", "Store the visible part", "Store the whole page"].map((action, i) => {
  fs.writeFileSync(path.join(file + ".steps", String(i).padStart(2, "0") + ".png"), png(w, h), { mode: 0o600 });
  return Object.assign({ action, result: "pass", basis: "native-act", screenshot: path.basename(file) + ".steps/" + String(i).padStart(2, "0") + ".png",
    page_origin: i === (c.originStep ?? 0) ? origin : new URL(at("--base-url")).origin, console: [], page_errors: [], failed_requests: [], blocked: [], timing_ms: 5 }, i === 0 ? (c.step0 || {}) : {});
});
const report = Object.assign({ schema: 1, scenario: "s", result: c.result || "pass", simman_sha: c.sha || at("--build-id"), models: { grounding: "m", verify: "m" },
  device, read_only: argv.includes("--read-only"), skip_verify: argv.includes("--skip-verify"), steps }, c.top || {});
fs.writeFileSync(file, JSON.stringify(report), { mode: 0o600 });
process.stdout.write(JSON.stringify({ scenario: argv[1].slice(-40), flowPassed: (c.exit || 0) === 0, steps: scroll ? [{}, {}, { look: { images: [], scroll } }] : [] }) + "\\n");
process.exit(c.exit || 0);
`;

/** The stand-in page server: GET <path> answers pages.json[path] (or [default]); "404:" makes a 404. */
const PAGE_SERVER = `"use strict";
const fs = require("node:fs");
require("node:http").createServer((q, s) => {
  let pages = {};
  try { pages = JSON.parse(fs.readFileSync(${JSON.stringify(PAGES)}, "utf8")); } catch {}
  const p = new URL(q.url, "http://x").pathname;
  let body = pages[p] ?? pages.default ?? "<html><body><main id=main><h1>Stand-in</h1></main></body></html>";
  let status = 200;
  if (body.startsWith("404:")) { status = 404; body = body.slice(4); }
  s.writeHead(status, { "content-type": "text/html" }); s.end(body);
}).listen(0, "127.0.0.1", function () { process.stdout.write(String(this.address().port) + "\\n"); });
`;

/** The entry: capture.ts main() with deps pointing at the stand-ins. */
const ENTRY_TEXT = `import { readFileSync } from 'node:fs';
import { main } from ${JSON.stringify(join(REPO, 'scripts', 'ui-quality', 'capture.ts'))};
const cfg = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const deps = {
  repoRoot: cfg.repoRoot, ledger: { host: cfg.ledgerHost, repoRoot: cfg.repoRoot }, sandboxRoot: cfg.sandboxRoot,
  simmanRoot: cfg.simmanRoot, scratchRoot: cfg.scratchRoot, resolver: () => { throw new Error('no key in capture'); },
  childPath: cfg.childPath, playwrightBrowsers: undefined, say: (l: string) => process.stderr.write('capture: ' + l + '\\n'),
  sandboxScript: '/bin/false', prlimit: '/usr/bin/prlimit',
};
process.exit(await main(process.argv.slice(4), deps as never));
`;

interface Run { status: number | null; stdout: string; stderr: string }
/** Run capture.ts's main in a child process with the stand-ins; `env` adds to its environment. */
function capture(args: string[], env: Record<string, string> = {}): Promise<Run> {
  const cfg = join(BASE, 'cfg.json');
  writeFileSync(cfg, JSON.stringify({
    repoRoot: SREPO, ledgerHost: join(BASE, 'no-ledger.jsonl'), sandboxRoot: SANDBOX, simmanRoot: SIMMAN_ROOT, scratchRoot: SCRATCH,
    childPath: `${dirname(process.execPath)}:/usr/bin:/bin`,
  }));
  const child = spawn(process.execPath, ['--import', TSX, ENTRY, cfg, '--', ...args], {
    cwd: SREPO, env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', TMPDIR: process.env.TMPDIR ?? '', ...hostRootEnv(), ...env }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout?.on('data', (d: Buffer) => (stdout += d.toString()));
  child.stderr?.on('data', (d: Buffer) => (stderr += d.toString()));
  return new Promise((res) => child.on('close', (status) => res({ status, stdout, stderr })));
}

interface Inst { state: string; dir: string; build: string; root: string }
let nextPort = 3310;
/** A stand-in instance folder under the sandbox root, its state file written last. */
function makeInstance(over: Record<string, unknown> = {}, opts: { seedIndexId?: string; build?: string; heartbeat?: string; extraRun?: boolean } = {}): Inst {
  const dir = join(SANDBOX, `i-${nextPort++}`);
  mkdirSync(join(dir, 'home', 'jobs'), { recursive: true });
  mkdirSync(join(dir, 'runs', 'worstcase'), { recursive: true });
  writeFileSync(join(dir, 'home', 'jobs', 'a.json'), '{"state":"done"}\n');
  // The restamped job: start writes its heartbeat, so it differs on every instance of a seed.
  writeFileSync(join(dir, RESTAMPED_JOB), `{"state":"running","heartbeatAt":"${opts.heartbeat ?? new Date().toISOString()}"}\n`);
  writeFileSync(join(dir, 'runs', 'worstcase', 'graph.json'), '{"fixture":true}\n');
  if (opts.extraRun) writeFileSync(join(dir, 'runs', 'worstcase', 'extra.json'), '{}\n');
  writeFileSync(join(dir, 'seed-index.json'), SEED_INDEX_TEXT(opts.seedIndexId ?? SEED_ID));
  const build = opts.build ?? fakeSha();
  const st = {
    schema: 1, instance: dir, base_url: `http://127.0.0.1:${serverPort}`, port: serverPort, pid: server?.pid, pgid: server?.pid,
    started_at: new Date().toISOString(), mode: 'look', stub: 'deny-all', data: 'fixture', content_sha256: instanceHash(dir),
    build_sha: build, build_dir: join(SANDBOX, 'builds', build), seed_id: SEED_ID, home: join(dir, 'home'), runs: join(dir, 'runs'),
    viewer_url: null, guide_url: null, guide_host_url: null, ...over,
  };
  writeFileSync(join(dir, 'state.json'), JSON.stringify(st, null, 2));
  return { state: join(dir, 'state.json'), dir, build: String(st.build_sha), root: join(SCRATCH, 'captures', String(st.build_sha)) };
}
const captureArgsFor = (i: Inst, views: string[] = ['home']): string[] => ['--state', i.state, '--simman', WT, ...views.flatMap((v) => ['--view', v])];

/** Asserts a refusal: exit 1, the rule named, no simman run, no index. */
async function assertRefused(i: Inst, rule: RegExp, views: string[] = ['home']): Promise<void> {
  clearProbes();
  const r = await capture(captureArgsFor(i, views));
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, rule);
  assert.equal(probes().length, 0, 'simman was started');
  assert.equal(existsSync(join(i.root, 'index.json')), false, 'an index was written');
}

before(async () => {
  // The stand-in repository: copies of the manifest files and the deny list; HEAD commits seed.id and the pin.
  mkdirSync(join(SREPO, 'scenarios', 'ui-quality'), { recursive: true });
  cpSync(VIEWS_DIR, S_VIEWS, { recursive: true });
  cpSync(SIZES_PATH, S_SIZES);
  cpSync(join(REPO, 'scenarios', 'ui-quality', 'page-text-deny.txt'), join(SREPO, 'scenarios', 'ui-quality', 'page-text-deny.txt'));
  // The stand-in SimMan worktree.
  mkdirSync(join(WT, 'bin'), { recursive: true });
  git(WT, ['init', '--quiet', '-b', 'integration/judge']);
  writeFileSync(join(WT, 'package.json'), '{ "name": "simman", "version": "0.2.0" }\n');
  writeFileSync(join(WT, 'package-lock.json'), '{ "name": "simman", "version": "0.2.0", "lockfileVersion": 3 }\n');
  writeFileSync(join(WT, '.gitignore'), 'node_modules/\n');
  writeFileSync(join(WT, 'bin', 'simman'), STAND_SIMMAN);
  git(WT, ['add', '-A']);
  git(WT, ['commit', '--quiet', '-m', 'stand-in simman']);
  pin = git(WT, ['rev-parse', 'HEAD']);
  mkdirSync(join(WT, 'node_modules'));
  writeFileSync(join(WT, 'node_modules', '.uiq-package-lock.sha256'), `${sha256hex(readFileSync(join(WT, 'package-lock.json')))}\n`);
  writeFileSync(join(SREPO, 'scenarios', 'ui-quality', 'seed.id'), `${SEED_ID}\n`);
  writeFileSync(join(SREPO, 'scenarios', 'ui-quality', 'seed-index.json'), SEED_INDEX_TEXT(SEED_ID));
  writeFileSync(join(SREPO, 'scenarios', 'ui-quality', 'simman.pin'), `${pin}\n`);
  git(SREPO, ['init', '--quiet']);
  git(SREPO, ['add', '-A']);
  git(SREPO, ['commit', '--quiet', '-m', 'stand-in repository']);
  for (const d of [SANDBOX, SCRATCH]) mkdirSync(d, { recursive: true, mode: 0o700 });
  writeFileSync(ENTRY, ENTRY_TEXT);
  setControl({});
  setPages({});
  writeFileSync(join(BASE, 'page-server.js'), PAGE_SERVER);
  server = spawn(process.execPath, [join(BASE, 'page-server.js')], { stdio: ['ignore', 'pipe', 'ignore'] });
  serverPort = await new Promise<number>((res) => server?.stdout?.once('data', (d: Buffer) => res(Number(d.toString().trim()))));
});

after(() => {
  server?.kill('SIGKILL');
  rmSync(BASE, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------------------------- the generator

describe('gen-scenarios.ts', () => {
  const manifest = loadManifest({ seedIndexPath: REAL_SEED_INDEX });
  const seedIndex = readSeedIndex(REAL_SEED_INDEX);
  const routes = manifest.entries.filter((e) => e.kind === 'route');
  const gen = generateScenarios({ entries: routes, sizes: manifest.sizes, seedIndex });

  test('one scenario per route view, page state and size; each step a goto of the filled route or a capture', () => {
    assert.equal(routes.length, 15);
    let want = 0;
    for (const e of routes) {
      for (const [ps, key] of Object.entries(e.page_states)) {
        const seed = seedIndex.sets[e.seed]?.[key];
        if (seed?.clock !== 'static') continue;
        const sizes = CAPTURE_SIZES.filter((s) => e.sizes.includes(s));
        want += sizes.length;
        for (const size of sizes) {
          const c = gen.captures.find((x) => x.view === e.id && x.page_state === ps && x.size === size);
          assert.ok(c, `${e.id} ${ps} ${size}`);
          const route = fillRoute(e.route, seed.params);
          const q = DENSITY_QUERY[key];
          assert.equal(c.path, q === undefined ? route : `${route}${route.includes('?') ? '&' : '?'}${q}`);
          assert.equal(c.dir, `${e.id}/${ps}/${size}/light`);
          // [VQM-08] at a touch size the whole page is a look at the full-page stops, stitched by capture.ts
          const third = manifest.sizes[size]?.touch ? { look: 'full', stops: [...FULL_LOOK_STOPS] } : { capture: 'full' };
          assert.deepEqual(c.scenario.steps.map((s) => s.do), [{ goto: c.path }, { capture: 'viewport-0', viewport: true }, third]);
        }
      }
    }
    assert.equal(gen.captures.length, want);
    assert.equal(gen.captures.length, 212, 'the manifest at this commit gives 53 static page states x 4 sizes');
  });

  test('every generated scenario, parsed back from its file, holds no vision, tapRole, tapText, fill or wait step', () => {
    const root = join(BASE, 'gen-root');
    const files = writeScenarios(root, gen.captures);
    assert.equal(files.length, gen.captures.length);
    for (const f of files) {
      assert.equal(mode(f), 0o600);
      const doc = readYaml(f);
      const acts = scenarioActs(doc);
      assert.deepEqual(acts, ['goto', 'capture', /\/(phone|tablet)\.yaml$/.test(f) ? 'look' : 'capture'], f);
      for (const a of acts) assert.ok((ALLOWED_ACTS as readonly string[]).includes(a));
      for (const banned of ['vision', 'tapRole', 'tapText', 'fill', 'wait']) assert.equal(acts.includes(banned), false);
      assert.equal(Object.hasOwn(doc as object, 'baseUrl'), false);
      checkScenario(doc);
    }
    // Written again with the same text: kept; a file with other text is never rewritten.
    assert.deepEqual(writeScenarios(root, gen.captures), files);
    writeFileSync(files[0] as string, '# planted\n{}\n');
    assert.throws(() => writeScenarios(root, gen.captures), GenError);
  });

  test('checkScenario refuses any act but goto, capture and the full-page look, an absolute goto, an unknown capture and any other look', () => {
    const good = gen.captures[0]?.scenario;
    assert.ok(good);
    const withDo = (d: Record<string, unknown>): unknown => ({ ...good, steps: [...good.steps, { action: 'a', expected: 'e', do: d }] });
    for (const d of [{ vision: 'the button' }, { tapRole: 'Measure' }, { tapText: 'Cancel' }, { fill: '#q', value: 'x' }, { wait: 500 }]) {
      assert.throws(() => checkScenario(withDo(d)), GenError, JSON.stringify(d));
    }
    for (const d of [{ goto: 'http://127.0.0.1:9/' }, { goto: '//evil/' }, { capture: 'other' }, { capture: 'full', width: 400 }, { capture: 'viewport-0' },
      { look: 'other', stops: [...FULL_LOOK_STOPS] }, { look: 'full', stops: [0, 1] }, { look: 'full', stops: [...FULL_LOOK_STOPS], rubric: 'r.yaml', persona: 'p.yaml' }]) {
      assert.throws(() => checkScenario(withDo(d)), GenError, JSON.stringify(d));
    }
    assert.throws(() => checkScenario({ ...good, baseUrl: 'http://x' }), GenError);
  });

  test('the States table loaded page state carries the cols query of the four state-level families', () => {
    const c = gen.captures.find((x) => x.seed_key === 'states-table.loaded');
    assert.ok(c);
    assert.match(c.path, /\?cols=items\.controls,groupings\.clusters,levels\.minSteps,connectivity\.outDegree,families,complexity$/);
    for (const x of gen.captures.filter((y) => y.seed_key !== 'states-table.loaded')) assert.doesNotMatch(x.path, /cols=/);
  });

  test('device strings come from the sizes table', () => {
    assert.equal(deviceString(manifest.sizes.desktop!), '1440x900');
    assert.equal(deviceString(manifest.sizes.phone!), '390x844@2,touch');
    assert.equal(deviceString(manifest.sizes.tablet!), '768x1024@2,touch');
    assert.equal(deviceString(manifest.sizes['half-window']!), '720x900');
    assert.equal(gen.captures.find((c) => c.size === 'phone')?.device, '390x844@2,touch');
  });

  test('a clock: restamped page state is skipped, not counted; a page state with no seed entry is skipped and counted', () => {
    const running = gen.skipped.find((k) => k.view === 'job' && k.page_state === 'running');
    assert.ok(running);
    assert.equal(running.counted, false);
    assert.match(running.reason, /clock: restamped/);
    assert.equal(gen.captures.some((c) => c.seed_key === 'job.running'), false);
    for (const c of gen.captures) assert.equal(seedIndex.sets['worst-case']?.[c.seed_key]?.clock, 'static');
    // The generator emits goto and capture for every kind; capture.ts decides by the state file's URLs.
    const others = manifest.entries.filter((e) => e.kind !== 'route');
    const viewer = generateScenarios({ entries: others, sizes: manifest.sizes, seedIndex });
    assert.equal(viewer.captures.length, 6, 'viewer-graph, viewer-table and guide-card at desktop and phone');
    // A page state the seed index does not hold: skipped, and still counted (the capture's counts then differ).
    const without = { ...seedIndex, sets: { ...seedIndex.sets, default: {} } };
    const missing = generateScenarios({ entries: others, sizes: manifest.sizes, seedIndex: without });
    assert.equal(missing.captures.length, 0);
    assert.equal(missing.skipped.length, 3);
    assert.ok(missing.skipped.every((k) => k.counted && /no seed-index entry/.test(k.reason) && k.sizes.length === 2));
  });

  test('the seed index is read strictly (C16)', () => {
    const idx = readJson(REAL_SEED_INDEX);
    assert.throws(() => parseSeedIndex({ ...idx, extra: 1 }), GenError);
    assert.throws(() => parseSeedIndex({ ...idx, schema: 2 }), GenError);
    const sets = JSON.parse(JSON.stringify(idx.sets)) as Record<string, Record<string, Record<string, unknown>>>;
    (sets['worst-case'] as Record<string, Record<string, unknown>>)['home.loaded'] = { params: {}, clock: 'frozen' };
    assert.throws(() => parseSeedIndex({ ...idx, sets }), GenError);
  });
});

// ---------------------------------------------------------------------------------------------- the runner

describe('capture.ts', () => {
  test('captureArgs: every flag, one --allow-origin per origin', () => {
    const a = captureArgs({ scenario: '/s.yaml', baseUrl: 'http://127.0.0.1:3312', device: '390x844@2,touch', captures: '/c', report: '/r.json', pin: 'a'.repeat(40), origins: ['http://127.0.0.1:3312', 'http://127.0.0.1:3313'] });
    assert.deepEqual(a, ['run', '/s.yaml', '--base-url', 'http://127.0.0.1:3312', '--device', '390x844@2,touch', '--captures', '/c', '--json', '--read-only',
      '--allow-origin', 'http://127.0.0.1:3312', '--allow-origin', 'http://127.0.0.1:3313', '--report', '/r.json', '--build-id', 'a'.repeat(40), '--skip-verify']);
  });

  test('a full-page image is at least the viewport each way; a page wider than the viewport is kept', () => {
    const png = (w: number, h: number): Buffer => {
      const b = Buffer.alloc(24);
      Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(b);
      b.writeUInt32BE(w, 16);
      b.writeUInt32BE(h, 20);
      return b;
    };
    assert.equal(fullSizeProblem(png(1476, 21978), '390x844@2,touch'), null);
    assert.equal(fullSizeProblem(png(780, 1688), '390x844@2,touch'), null);
    assert.match(fullSizeProblem(png(780, 1000), '390x844@2,touch') ?? '', /smaller than the 780x1688 viewport/);
  });

  test('a capture: the flags, the keyless child, its working directory, the stored files, the index and the modes', async () => {
    setControl({});
    setPages({});
    clearProbes();
    // C6: each URL is exactly http://127.0.0.1:<a sandbox port> (instance.ts refuses a path; sandbox-viewer-guide).
    const viewer = 'http://127.0.0.1:3391';
    const guide = 'http://127.0.0.1:3392';
    const guideHost = 'http://127.0.0.1:3393';
    const i = makeInstance({ viewer_url: viewer, guide_url: guide, guide_host_url: guideHost });
    const env: Record<string, string> = Object.fromEntries(KEY_VARS.map((k) => [k, CANARY]));
    const r = await capture(captureArgsFor(i), env);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /images: 8 stored, 8 from the manifest/);
    assert.equal(r.stderr.includes(CANARY), false);
    const runs = runProbes();
    assert.equal(runs.length, 4);
    const base = `http://127.0.0.1:${serverPort}`;
    for (const p of runs) {
      const argv = p.argv as string[];
      const val = (f: string): string | undefined => argv[argv.indexOf(f) + 1];
      for (const f of ['--read-only', '--skip-verify', '--json']) assert.ok(argv.includes(f), f);
      assert.equal(val('--build-id'), pin);
      assert.equal(val('--base-url'), base);
      assert.match(val('--report') ?? '', /\/report\.json$/);
      const origins = argv.flatMap((a, k) => (a === '--allow-origin' ? [argv[k + 1]] : []));
      assert.deepEqual([...origins].sort(), [base, viewer, guide, guideHost].sort());
      // [SEC MOD-3] an empty working directory under the capture run's scratch folder
      assert.ok(String(p.cwd).startsWith(join(SCRATCH, 'capture-sessions', i.build, 'sessions')), String(p.cwd));
      assert.ok(!String(p.cwd).startsWith(i.root), 'a run works inside the capture root');
      assert.deepEqual(p.cwdEntries, []);
      // no key variable reaches the child, whatever the caller held
      for (const k of KEY_VARS) assert.equal((p.envNames as string[]).includes(k), false, k);
      assert.equal(p.canaryAnywhere, false);
    }
    assert.deepEqual(runs.map((p) => (p.argv as string[])[(p.argv as string[]).indexOf('--device') + 1]).sort(), ['1440x900', '390x844@2,touch', '720x900', '768x1024@2,touch']);

    // the capture index (C5)
    const index = readJson(join(i.root, 'index.json'));
    assert.deepEqual(Object.keys(index).sort(), [...INDEX_KEYS, ...INDEX_OPTIONAL_KEYS].sort());
    assert.equal(index.stable_content_sha256, stableContentHash(i.dir));
    assert.deepEqual(index.goto_queries, DENSITY_QUERY);
    assert.equal(index.page_text_check, PAGE_TEXT_CHECK);
    assert.match(String(index.page_text_check), /after it loads is not checked/);
    const st = readJson(i.state);
    assert.equal(index.schema, 1);
    assert.equal(index.build_sha, st.build_sha);
    assert.equal(index.seed_id, st.seed_id);
    assert.equal(index.content_sha256, st.content_sha256);
    assert.equal(index.simman_sha, pin);
    assert.equal(index.mode, 'look');
    assert.equal(index.data, 'fixture');
    assert.ok(!Number.isNaN(Date.parse(String(index.captured_at))));
    assert.equal(index.manifest_sha256, loadManifest({ viewsDir: S_VIEWS, sizesPath: S_SIZES }).sha256);
    assert.deepEqual(index.sizes, {
      desktop: { width: 1440, height: 900, scale: 1, touch: false }, 'half-window': { width: 720, height: 900, scale: 1, touch: false },
      phone: { width: 390, height: 844, scale: 2, touch: true }, tablet: { width: 768, height: 1024, scale: 2, touch: true },
    });
    const images = index.images as Record<string, unknown>[];
    assert.equal(images.length, 8);
    for (const im of images) {
      assert.deepEqual(Object.keys(im).sort(), [...IMAGE_KEYS].sort());
      const f = join(i.root, String(im.path));
      assert.equal(sha256hex(readFileSync(f)), im.sha256);
      assert.equal(mode(f), 0o600);
      assert.equal(im.view, 'home');
      assert.equal(im.page_state, 'loaded');
      assert.equal(im.condition, 'light');
      if (im.kind === 'viewport') {
        assert.equal(im.path, `home/loaded/${String(im.size)}/light/0.png`);
        assert.equal(im.scroll_stop, 0);
      } else {
        assert.equal(im.kind, 'full');
        assert.equal(im.path, `home/loaded/${String(im.size)}/light/full.png`);
        assert.equal(im.scroll_stop, null);
      }
    }
    assert.doesNotThrow(() => readCaptureIndex(join(i.root, 'index.json')));
    // a run report beside each image pair, naming the pin, read-only and skip-verify
    for (const size of CAPTURE_SIZES) {
      const dir = join(i.root, 'home', 'loaded', size, 'light');
      const rep = readJson(join(dir, 'report.json'));
      assert.equal(rep.simman_sha, pin);
      assert.equal(rep.read_only, true);
      assert.equal(rep.skip_verify, true);
      assert.equal(Object.hasOwn(rep, 'usage'), false);
      assert.equal(mode(join(dir, 'report.json')), 0o600);
      assert.equal(mode(join(dir, 'report.json.steps')), 0o700);
      for (const n of readdirSync(join(dir, 'report.json.steps'))) assert.equal(mode(join(dir, 'report.json.steps', n)), 0o600);
    }
    // [SEC MIN-1] the root and every folder in it 0700, every file 0600; no temporary index left
    const walk = (d: string): void => {
      assert.equal(mode(d), 0o700, d);
      for (const n of readdirSync(d)) {
        const p = join(d, n);
        if (lstatSync(p).isDirectory()) walk(p);
        else assert.equal(mode(p), 0o600, p);
        assert.doesNotMatch(n, /\.tmp/);
      }
    };
    walk(i.root);
  });

  test('a console error, a page error or a failed request is listed by report path and step, without its text, and the run succeeds', async () => {
    setControl({ step0: { console: [`error: ${CANARY} boom`], failed_requests: [{ method: 'GET', url: `http://127.0.0.1:${serverPort}/x?k=REDACTED`, status: 404 }] } });
    const i = makeInstance();
    const r = await capture(captureArgsFor(i));
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /evidence: home\/loaded\/desktop\/light: home\/loaded\/desktop\/light\/report\.json steps 0 \(console errors 1, page errors 0, failed requests 1\)/);
    assert.equal(r.stderr.includes(CANARY), false, 'page text was printed');
    setControl({});
  });

  // ---- refusals before SimMan starts or an index is written

  test('an act or a perf instance is refused', async () => {
    await assertRefused(makeInstance({ mode: 'act', stub: 'e2e' }), /mode-not-look/);
    await assertRefused(makeInstance({ mode: 'perf' }), /mode-not-look/);
  });

  test('a local-real instance is refused, and so is one hand-edited to fixture (REAL-DATA marker)', async () => {
    await assertRefused(makeInstance({ data: 'local-real', content_sha256: null }), /data-not-fixture/);
    const edited = makeInstance({ data: 'fixture' });
    writeFileSync(join(edited.dir, 'REAL-DATA'), '');
    await assertRefused(edited, /instance-marker|real-data-marker/);
  });

  test('[SEC MAJ-2] a fixture instance into whose runs/ a snapshot folder was copied after start is refused', async () => {
    const i = makeInstance();
    mkdirSync(join(i.dir, 'runs', 'copied-snapshot'));
    writeFileSync(join(i.dir, 'runs', 'copied-snapshot', 'graph.json'), '{"real":true}\n');
    await assertRefused(i, /content-hash-mismatch/);
  });

  test('[SEC MAJ-2] a seed whose embedded id is self-consistent but not the committed id is refused', async () => {
    await assertRefused(makeInstance({ seed_id: OTHER_SEED }, { seedIndexId: OTHER_SEED }), /seed-id-mismatch/);
  });

  test('[review of sandbox-seed-freeze] the seed id is the one at HEAD, never the working tree\'s; TEST-SEED and BUILD-OVERRIDE are refused', async () => {
    const seedFile = join(SREPO, 'scenarios', 'ui-quality', 'seed.id');
    writeFileSync(seedFile, `${OTHER_SEED}\n`);
    try {
      await assertRefused(makeInstance({ seed_id: OTHER_SEED }, { seedIndexId: OTHER_SEED }), /seed-id-mismatch/);
    } finally {
      writeFileSync(seedFile, `${SEED_ID}\n`);
    }
    for (const marker of ['TEST-SEED', 'BUILD-OVERRIDE']) {
      const i = makeInstance();
      writeFileSync(join(i.dir, marker), '');
      await assertRefused(i, /instance-marker/);
    }
    await assertRefused(makeInstance({ test_seed: true }), /instance-marker/);
    await assertRefused(makeInstance({ build_sha: null }), /no-build-sha/);
  });

  test('an instance that is not live is refused before its base URL is used', async () => {
    const dead = spawnSync(process.execPath, ['-e', 'process.pid'], {}).pid ?? 1;
    await assertRefused(makeInstance({ pid: dead, pgid: dead }), /instance-not-live/);
    await assertRefused(makeInstance({ base_url: 'http://127.0.0.1:1', port: 1 }), /instance-not-live/);
  });

  test('a SimMan worktree off the pin, dirty, with a planted config or a changed lock file is refused', async () => {
    const i = makeInstance();
    writeFileSync(join(WT, 'stray.txt'), 'x\n');
    try {
      await assertRefused(i, /worktree-dirty/);
    } finally {
      unlinkSync(join(WT, 'stray.txt'));
    }
    writeFileSync(join(WT, 'simman.config.yaml'), 'provider: google\n');
    try {
      await assertRefused(i, /planted-config/);
    } finally {
      unlinkSync(join(WT, 'simman.config.yaml'));
    }
    const lockHash = join(WT, 'node_modules', '.uiq-package-lock.sha256');
    const saved = readFileSync(lockHash);
    writeFileSync(lockHash, `${'0'.repeat(64)}\n`);
    try {
      await assertRefused(i, /lock-hash-mismatch/);
    } finally {
      writeFileSync(lockHash, saved);
    }
    git(WT, ['commit', '--quiet', '--allow-empty', '-m', 'off the pin']);
    try {
      await assertRefused(i, /pin-mismatch/);
    } finally {
      git(WT, ['reset', '--quiet', '--hard', pin]);
    }
  });

  // ---- what a run must show before anything is stored

  test('[SEC MAJ-1] a step whose page_origin is not an instance origin: exit non-zero and no index entry', async () => {
    for (const originStep of [0, 1]) {
      setControl({ origin: 'http://127.0.0.1:9', originStep });
      const i = makeInstance();
      const r = await capture(captureArgsFor(i));
      assert.notEqual(r.status, 0);
      assert.match(r.stderr, /foreign-origin/);
      assert.equal(existsSync(join(i.root, 'index.json')), false);
      assert.equal(existsSync(join(i.root, 'home')), false, 'an image was stored');
      assert.deepEqual(pngsUnder(join(SCRATCH, 'capture-sessions', i.build)), [], 'a stopped capture left an image in its session folder');
    }
    setControl({});
  });

  test('a run report read strictly: an unknown key, another simman_sha, read_only or skip_verify false, or usage stops the capture', async () => {
    for (const c of [{ top: { extra: 1 } }, { sha: 'b'.repeat(40) }, { top: { read_only: false } }, { top: { skip_verify: false } }, { top: { usage: { calls: 1, input_tokens: 300, output_tokens: 3 } } }, { step0: { extra: 1 } }]) {
      setControl(c);
      const i = makeInstance();
      const r = await capture(captureArgsFor(i));
      assert.notEqual(r.status, 0, JSON.stringify(c));
      assert.match(r.stderr, /bad-run-report/, JSON.stringify(c));
      assert.equal(existsSync(join(i.root, 'index.json')), false);
    }
    setControl({});
  });

  test('a run that writes a wrong-sized image is listed as failed; the counts differ and the run exits non-zero', async () => {
    setControl({ viewportSize: [100, 100] });
    const i = makeInstance();
    const r = await capture(captureArgsFor(i));
    assert.equal(r.status, 4, r.stderr);
    assert.match(r.stderr, /failed: home loaded desktop: the viewport capture viewport-0\.png is 100x100/);
    assert.match(r.stderr, /images: 0 stored, 8 from the manifest/);
    // [review finding 1] a failed run leaves no image: not in the root, not in the session folder
    assert.deepEqual(pngsUnder(i.root), []);
    assert.deepEqual(pngsUnder(join(SCRATCH, 'capture-sessions', i.build)), []);
    setControl({});
  });

  test('[VQM-08] at a touch size full.png is stitched from the look\'s viewport images; a missing or too-short look fails that run', async () => {
    setControl({ lookPageHeight: 1700 });
    const i = makeInstance();
    const r = await capture(captureArgsFor(i));
    assert.equal(r.status, 0, r.stderr);
    for (const [size, w, h] of [['phone', 780, 3400], ['tablet', 1536, 3400]] as const) {
      const f = join(i.root, 'home', 'loaded', size, 'light', 'full.png');
      const buf = readFileSync(f);
      assert.deepEqual([buf.readUInt32BE(16), buf.readUInt32BE(20)], [w, h], size);
    }
    // the stand-in's mouse full.png is 200 px wider than the viewport: the desktop one is still SimMan's own
    assert.equal(readFileSync(join(i.root, 'home', 'loaded', 'desktop', 'light', 'full.png')).readUInt32BE(16), 1640);
    for (const [c, why] of [[{ lookSkip: 5 }, /the look image full\/5\.png was not written/], [{ lookPageHeight: 20000 }, /the full page could not be stitched: rows \d+ to \d+ of the page are in no image/]] as const) {
      setControl(c);
      const j = makeInstance();
      const q = await capture(captureArgsFor(j));
      assert.equal(q.status, 4, q.stderr);
      assert.match(q.stderr, new RegExp(`failed: home loaded phone: ${why.source}`));
      assert.match(q.stderr, /images: 4 stored, 8 from the manifest/);
      assert.deepEqual(pngsUnder(join(SCRATCH, 'capture-sessions', j.build)), []);
    }
    setControl({});
  });

  test('[SEC MOD-9] a page whose text holds a denied string is not stored and is listed as skipped', async () => {
    const denyLine = readFileSync(join(SREPO, 'scenarios', 'ui-quality', 'page-text-deny.txt'), 'utf8').split('\n').find((l) => l.trim() !== '' && !l.startsWith('#')) ?? '';
    assert.ok(denyLine);
    for (const text of ['/home/someone', userInfo().username, hostname(), '/pantheon/shared/x', denyLine]) {
      setPages({ '/': `<html><body><main><p>${text.replace(/</g, '&lt;')}</p></main></body></html>`, '/progress': '<html><body>fine</body></html>' });
      const i = makeInstance();
      const r = await capture(captureArgsFor(i, ['home', 'progress']));
      assert.equal(r.status, 4, r.stderr);
      assert.match(r.stderr, /skipped: home loaded desktop: the page text holds \d+ denied string/);
      const index = readCaptureIndex(join(i.root, 'index.json'));
      assert.equal(index.images.some((im) => im.view === 'home'), false, text);
      assert.equal(index.images.filter((im) => im.view === 'progress').length, 8);
      assert.equal(existsSync(join(i.root, 'home', 'loaded')), false);
      // [review finding 1] nothing of the refused page anywhere: not in the root, not in the run's session folder
      assert.deepEqual(filesHolding(i.root, 'home/loaded/'), [], 'an image or report of the refused page is under the root');
      assert.deepEqual(filesHolding(join(SCRATCH, 'capture-sessions', i.build), 'home/loaded/', true), [], 'an image or log of the refused page is in the session folder');
    }
    setPages({});
  });

  test('a 404 page state (not-found) is captured: the page text is read at any status', async () => {
    setPages({ '/ui-quality/no-such-view': '404:<html><body><main><h1>Not found</h1></main></body></html>' });
    const r = await capture(captureArgsFor(makeInstance(), ['not-found']));
    assert.equal(r.status, 0, r.stderr);
    setPages({});
  });

  // ---- what is captured

  test('only clock: static page states are captured; a restamped one is listed as skipped', async () => {
    clearProbes();
    const i = makeInstance();
    const r = await capture(captureArgsFor(i, ['job']));
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /skipped: job running: the seed-index entry job\.running is clock: restamped/);
    assert.match(r.stderr, /images: 48 stored, 48 from the manifest/);
    const index = readCaptureIndex(join(i.root, 'index.json'));
    assert.equal(index.images.some((im) => im.page_state === 'running'), false);
    const seed = readSeedIndex(join(i.dir, 'seed-index.json'));
    for (const im of index.images) assert.equal(seed.sets['worst-case']?.[`${im.view}.${im.page_state}`]?.clock, 'static');
    assert.equal(runProbes().length, 24);
  });

  test('viewer and guide entries are skipped while their URL is null, and the run succeeds', async () => {
    const i = makeInstance();
    const r = await capture(captureArgsFor(i, ['home', 'viewer-graph', 'viewer-table', 'guide-card']));
    assert.equal(r.status, 0, r.stderr);
    for (const v of ['viewer-graph', 'viewer-table', 'guide-card']) assert.match(r.stderr, new RegExp(`skipped: ${v} loaded: no URL in the state file`));
    assert.match(r.stderr, /images: 8 stored, 8 from the manifest/);
  });

  test('add-only: a rerun adds only images not yet listed and never rewrites a listed file; another build, seed, SimMan SHA or manifest is refused and changes nothing', async () => {
    const i = makeInstance();
    let r = await capture(captureArgsFor(i, ['home']));
    assert.equal(r.status, 0, r.stderr);
    const indexFile = join(i.root, 'index.json');
    const listed = readCaptureIndex(indexFile).images;
    const before = new Map(listed.map((im) => {
      const st = statSync(join(i.root, im.path));
      return [im.path, `${st.ino}:${st.mtimeMs}:${im.sha256}`];
    }));
    clearProbes();
    r = await capture(captureArgsFor(i, ['home', 'progress']));
    assert.equal(r.status, 0, r.stderr);
    assert.equal(runProbes().length, 4, 'only progress ran');
    const after1 = readCaptureIndex(indexFile).images;
    assert.equal(after1.length, 16);
    for (const im of listed) {
      const st = statSync(join(i.root, im.path));
      assert.equal(`${st.ino}:${st.mtimeMs}:${sha256hex(readFileSync(join(i.root, im.path)))}`, before.get(im.path));
      assert.deepEqual(after1.find((x) => x.path === im.path), im);
    }
    // nothing to add: nothing runs, the index is not rewritten
    clearProbes();
    const bytes = readFileSync(indexFile);
    const mtime = statSync(indexFile).mtimeMs;
    r = await capture(captureArgsFor(i, ['home']));
    assert.equal(r.status, 0, r.stderr);
    assert.equal(runProbes().length, 0);
    assert.equal(statSync(indexFile).mtimeMs, mtime);
    // one of the four differs: refused, nothing changes
    for (const field of ['build_sha', 'seed_id', 'simman_sha', 'manifest_sha256']) {
      const x = readJson(indexFile);
      x[field] = field === 'build_sha' || field === 'simman_sha' ? fakeSha() : randomBytes(32).toString('hex');
      const planted = `${JSON.stringify(x, null, 2)}\n`;
      writeFileSync(indexFile, planted);
      clearProbes();
      r = await capture(captureArgsFor(i, ['home', 'set']));
      assert.equal(r.status, 1, r.stderr);
      assert.match(r.stderr, new RegExp(`index-mismatch.*${field}`));
      assert.equal(readFileSync(indexFile, 'utf8'), planted);
      assert.equal(probes().length, 0);
      assert.equal(existsSync(join(i.root, 'set')), false);
    }
    writeFileSync(indexFile, bytes);
    // the manifest itself changed: its hash differs from the index's
    const view = join(S_VIEWS, 'set.yaml');
    const text = readFileSync(view, 'utf8');
    writeFileSync(view, `${text}# changed\n`);
    try {
      r = await capture(captureArgsFor(i, ['home', 'set']));
      assert.equal(r.status, 1, r.stderr);
      assert.match(r.stderr, /index-mismatch.*manifest_sha256/);
      assert.deepEqual(readFileSync(indexFile), bytes);
    } finally {
      writeFileSync(view, text);
    }
    // a listed file that changed is refused, never rewritten
    const victim = join(i.root, listed[0]?.path ?? '');
    writeFileSync(victim, 'changed');
    r = await capture(captureArgsFor(i, ['home', 'set']));
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stderr, /index-file-changed/);
    assert.equal(readFileSync(victim, 'utf8'), 'changed');
  });

  // ---- review round 1

  test('[review finding 4] the deny rule sees through comments, split tags, entities, invisible characters, shown attributes, styles and key shapes', () => {
    const deny = ['/home/', '/pantheon/shared/', 'dragon'];
    const cases = [
      '<p>/pantheon<!-- -->/shared/x</p>', '<p>/ho<span>me/</span>x</p>', '<p>drag<b>on</b></p>',
      '<input value="/home/x">', '<input placeholder="/home/x">', '<img alt="/home/x">', '<a title="/home/x">a</a>', '<button aria-label="/home/x">b</button>',
      '<p>&#47;home&#47;x</p>', '<p>&#x2f;home&#x2F;x</p>', '<p>&sol;home&sol;x</p>',
      '<p>/ho\u00adme/x</p>', '<p>/ho&shy;me/x</p>', '<p>/ho\u200bme/x</p>', '<p>/ho&#8203;me/x</p>',
      '<style>.x::before{content:"/home/x"}</style><p class=x></p>', '<p style="--x:\'/home/x\'">a</p>',
      `<p>sk-ant-${'a'.repeat(20)}</p>`, `<p>sk-proj-${'a'.repeat(20)}</p>`, `<p>AIza${'B'.repeat(35)}</p>`,
      `<p>ghp_${'c'.repeat(36)}</p>`, `<p>github_pat_${'d'.repeat(30)}</p>`, `<p>npm_${'e'.repeat(36)}</p>`,
    ];
    for (const html of cases) assert.ok(pageDenyHits(html, deny).length > 0, html);
    // The hits name the deny string or the key shape, never the page's own text.
    assert.deepEqual(pageDenyHits(`<p>sk-ant-${'a'.repeat(20)}</p>`, deny), ['key shape sk-ant-']);
    // A clean page, a script holding a denied string (not shown), and an unknown entity hit nothing.
    assert.deepEqual(pageDenyHits('<html><head><style>body{color:red}</style></head><body><main><h1>Crawl sets</h1><p>21 sets &middot; newest first</p><input value="filter"></main><script>var x="/home/in-a-script"</script></body></html>', deny), []);
    assert.equal(decodeEntities('&#47;a&#x2F;&amp;&nbsp;&unknown;'), '/a/& &unknown;');
  });

  test('[review finding 5] a run report whose console, error or URL text holds a denied string: the page is skipped and nothing of it is stored', async () => {
    assert.deepEqual(reportTextHits({ steps: [{ console: ['log: fine'], page_errors: [], failed_requests: [{ method: 'GET', url: 'http://127.0.0.1:1/x' }], blocked: [] }] }, ['/home/']), []);
    assert.ok(reportTextHits({ steps: [{ console: [], page_errors: [], failed_requests: [{ method: 'GET', url: 'http://127.0.0.1:1/home/x' }], blocked: [] }] }, ['/home/']).length > 0);
    setControl({ step0: { console: ['log: /home/someone/.config/gcloud on dragon GEMINI_API_KEY=x'] } });
    const i = makeInstance();
    const r = await capture(captureArgsFor(i));
    setControl({});
    assert.equal(r.status, 4, r.stderr);
    assert.match(r.stderr, /skipped: home loaded desktop: the run report's evidence text holds \d+ denied string/);
    assert.doesNotMatch(r.stderr, /gcloud|someone/, 'the report text was printed');
    assert.equal(existsSync(join(i.root, 'home')), false);
    assert.deepEqual(pngsUnder(join(SCRATCH, 'capture-sessions', i.build)), []);
  });

  test('[review finding 3] a rerun on another instance of the same seed adds images; other instance data is refused and changes nothing', async () => {
    const build = fakeSha();
    const a = makeInstance({}, { build, heartbeat: '2026-12-02T01:00:00Z' });
    let r = await capture(captureArgsFor(a, ['home']));
    assert.equal(r.status, 0, r.stderr);
    const indexFile = join(a.root, 'index.json');
    // A second instance: start restamped its job, so content_sha256 differs, but the stable hash is the same.
    const b = makeInstance({}, { build, heartbeat: '2026-12-02T02:00:00Z' });
    assert.notEqual(readJson(a.state).content_sha256, readJson(b.state).content_sha256);
    assert.equal(stableContentHash(a.dir), stableContentHash(b.dir));
    r = await capture(captureArgsFor(b, ['home', 'progress']));
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readCaptureIndex(indexFile).images.length, 16);
    assert.equal(readCaptureIndex(indexFile).content_sha256, readJson(a.state).content_sha256, 'the first instance\'s hash stays');
    // Other data (a runs/ file more): refused before anything runs.
    const c = makeInstance({}, { build, extraRun: true });
    const bytes = readFileSync(indexFile);
    clearProbes();
    r = await capture(captureArgsFor(c, ['home', 'set']));
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stderr, /index-mismatch.*stable_content_sha256/);
    assert.deepEqual(readFileSync(indexFile), bytes);
    assert.equal(probes().length, 0);
  });

  test('[review finding 6] a changed goto query is noticed: the index records the queries, and every scenario file is compared', async () => {
    const i = makeInstance();
    let r = await capture(captureArgsFor(i, ['home']));
    assert.equal(r.status, 0, r.stderr);
    const indexFile = join(i.root, 'index.json');
    const bytes = readFileSync(indexFile);
    // A listed image's scenario that would now be generated with other text: refused before anything runs.
    const scen = join(i.root, 'scenarios', 'home', 'loaded', 'desktop.yaml');
    const text = readFileSync(scen, 'utf8');
    writeFileSync(scen, text.replace('"goto": "/"', '"goto": "/?cols=other"'));
    clearProbes();
    r = await capture(captureArgsFor(i, ['home', 'progress']));
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stderr, /never rewritten/);
    assert.equal(probes().length, 0);
    assert.equal(existsSync(join(i.root, 'scenarios', 'progress')), false, 'a scenario was written before the refusal');
    writeFileSync(scen, text);
    // An index recorded with other goto_queries: refused.
    const x = readJson(indexFile);
    writeFileSync(indexFile, JSON.stringify({ ...x, goto_queries: { 'states-table.loaded': 'cols=families' } }));
    r = await capture(captureArgsFor(i, ['home', 'progress']));
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stderr, /index-mismatch.*goto_queries/);
    writeFileSync(indexFile, bytes);
  });

  test('[review finding 7] the after-run check is the one instance check: a TEST-SEED marker planted during the run stores nothing', async () => {
    const i = makeInstance();
    setControl({ plant: join(i.dir, 'TEST-SEED') });
    const r = await capture(captureArgsFor(i));
    setControl({});
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stderr, /instance-marker/);
    assert.equal(existsSync(join(i.root, 'index.json')), false);
    assert.deepEqual(pngsUnder(i.root), []);
    assert.deepEqual(pngsUnder(join(SCRATCH, 'capture-sessions', i.build)), []);
  });

  test('[review finding 2] the one instance check: the mode a caller accepts and its stub, the committed seed index, the stable hash', async () => {
    const d = { repoRoot: SREPO, sandboxRoot: SANDBOX };
    const act = makeInstance({ mode: 'act', stub: 'e2e' });
    assert.equal((await checkInstance(act.state, d, { modes: ['act'] })).st.mode, 'act');
    await assert.rejects(checkInstance(act.state, d), /mode-not-look/);
    await assert.rejects(checkInstance(makeInstance({ mode: 'act', stub: 'deny-all' }).state, d, { modes: ['act'] }), /stub-not-mode/);
    const idx = makeInstance();
    writeFileSync(join(idx.dir, 'seed-index.json'), `${SEED_INDEX_TEXT(SEED_ID)} `);
    await assert.rejects(checkInstance(idx.state, d), /seed-index-mismatch/);
    const ok = makeInstance();
    const c = await checkInstance(ok.state, d);
    assert.equal(c.stableContentSha256, stableContentHash(ok.dir));
    assert.equal(c.buildSha, ok.build);
  });

  test('[review finding 2] checkCaptureIndex: the strict reader plus the committed seed id; images keep their kind for the judge to choose', async () => {
    const i = makeInstance();
    const r = await capture(captureArgsFor(i));
    assert.equal(r.status, 0, r.stderr);
    const idx = checkCaptureIndex(join(i.root, 'index.json'), { repoRoot: SREPO });
    assert.equal(idx.images.filter((im) => im.kind === 'viewport').length, 4);
    assert.equal(idx.images.filter((im) => im.kind === 'full').length, 4);
    for (const im of idx.images) assert.ok(im.abs.startsWith(i.root));
    const x = readJson(join(i.root, 'index.json'));
    writeFileSync(join(i.root, 'other.json'), JSON.stringify({ ...x, seed_id: OTHER_SEED }));
    assert.throws(() => checkCaptureIndex(join(i.root, 'other.json'), { repoRoot: SREPO }), /seed-id-mismatch/);
    writeFileSync(join(i.root, 'other.json'), JSON.stringify({ ...x, unknown: 1 }));
    assert.throws(() => checkCaptureIndex(join(i.root, 'other.json'), { repoRoot: SREPO }), /bad-index/);
  });

  // ---- review round 2 (folded into sandbox-viewer-guide)

  test('[review finding 9] the deny rule decodes CSS escapes in style text and reads SVG data: URLs (percent and base64) as HTML', () => {
    const deny = ['/home/', 'dragon'];
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><text x="0" y="10">/home/x</text></svg>';
    const b64 = Buffer.from(svg).toString('base64');
    const cases = [
      // CSS escapes, in a style attribute and in a <style> element (the round-2 residuals)
      '<p style="--x:\'\\2F home\\2F x\'">a</p>',
      '<style>.x::before{content:"/ho\\6D e/x"}</style><p class=x></p>',
      '<style>.x::after{content:"\\64 ragon"}</style>',
      '<style>.x::after{content:"/h\\o\\me/x"}</style>',
      // SVG data: URLs, in src, href, srcset and CSS url(), percent-encoded, base64 and plain
      `<img src="data:image/svg+xml,${encodeURIComponent(svg)}">`,
      `<img src="data:image/svg+xml;base64,${b64}">`,
      `<img src="data:image/svg+xml;charset=utf-8;base64,${b64}">`,
      `<image href="data:image/svg+xml;utf8,${svg.replace(/"/g, "'")}"></image>`,
      `<img srcset="data:image/svg+xml;base64,${b64} 2x">`,
      `<div style="background:url(&quot;data:image/svg+xml;base64,${b64}&quot;)"></div>`,
      `<style>.x{background:url(data:image/svg+xml,${encodeURIComponent(svg)})}</style>`,
      // an SVG whose text is itself an escaped entity or a nested data URL
      `<img src="data:image/svg+xml,${encodeURIComponent('<svg><text>&#47;home&#47;x</text></svg>')}">`,
      `<img src="data:image/svg+xml,${encodeURIComponent(`<svg><image href="data:image/svg+xml;base64,${b64}"/></svg>`)}">`,
    ];
    for (const html of cases) assert.ok(pageDenyHits(html, deny).length > 0, html);
    assert.equal(decodeCssEscapes('\\2F home\\2F x'), '/home/x');
    assert.equal(decodeCssEscapes('/ho\\6D e/x'), '/home/x');
    assert.equal(decodeCssEscapes('a\\\nb'), 'ab');
    assert.deepEqual(svgDataUrls([`x data:image/svg+xml;base64,${b64} y`]), [svg]);
    // Clean pages hit nothing: an escaped quote in CSS, a clean SVG and a PNG data: URL.
    const clean = `<style>.q::before{content:"\\201C"}</style><img src="data:image/svg+xml,${encodeURIComponent('<svg><text>Fit</text></svg>')}"><img src="data:image/png;base64,iVBORw0KGgo=">`;
    assert.deepEqual(pageDenyHits(clean, deny), []);
    // Three levels of nested SVG data URLs are a hit of their own.
    let nested = '<svg><text>fine</text></svg>';
    for (let k = 0; k < 3; k++) nested = `<svg><image href="data:image/svg+xml;base64,${Buffer.from(nested).toString('base64')}"/></svg>`;
    assert.deepEqual(pageDenyHits(`<img src="data:image/svg+xml;base64,${Buffer.from(nested).toString('base64')}">`, deny), ['svg data: URL nested too deep']);
  });

  test('[review finding 10] an index without goto_queries is compared as {} and refused', async () => {
    const i = makeInstance();
    let r = await capture(captureArgsFor(i, ['home']));
    assert.equal(r.status, 0, r.stderr);
    const indexFile = join(i.root, 'index.json');
    const x = readJson(indexFile);
    delete x.goto_queries;
    writeFileSync(indexFile, JSON.stringify(x));
    const bytes = readFileSync(indexFile);
    clearProbes();
    r = await capture(captureArgsFor(i, ['home', 'progress']));
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stderr, /index-mismatch.*goto_queries/);
    assert.deepEqual(readFileSync(indexFile), bytes);
    assert.equal(probes().length, 0);
  });

  test('[review finding 11] the stable hash keeps the restamped job files, with heartbeatAt set to a constant', () => {
    const a = makeInstance({}, { heartbeat: '2026-12-02T01:00:00Z' });
    const b = makeInstance({}, { heartbeat: '2026-12-02T02:00:00Z' });
    assert.notEqual(instanceHash(a.dir), instanceHash(b.dir));
    assert.equal(stableContentHash(a.dir), stableContentHash(b.dir));
    // The job file is in the stable hash: it differs from the hash with the file left out.
    assert.notEqual(stableContentHash(a.dir), stableBaseHash(a.dir, [RESTAMPED_JOB]));
    // Its bytes there are the job with heartbeatAt set to the constant, as start's restamp serialises a job.
    const fixed = `${JSON.stringify({ state: 'running', heartbeatAt: STABLE_HEARTBEAT }, null, 2)}\n`;
    writeFileSync(join(b.dir, RESTAMPED_JOB), fixed);
    assert.equal(stableContentHash(a.dir), instanceHash(b.dir));
    // Any other change to a restamped job file moves the stable hash (state drives the header's count).
    writeFileSync(join(b.dir, RESTAMPED_JOB), '{"state":"done","heartbeatAt":"2026-12-02T02:00:00Z"}\n');
    assert.notEqual(stableContentHash(a.dir), stableContentHash(b.dir));
    writeFileSync(join(b.dir, RESTAMPED_JOB), 'not json');
    assert.throws(() => stableContentHash(b.dir), /restamped-job-invalid/);
  });

  test('[review finding 12] instance.ts checkInstance and ui/e2e/sandbox-state.ts readSandboxState agree on the same planted states', async () => {
    const d = { repoRoot: SREPO, sandboxRoot: SANDBOX };
    // A state both readers can read: a sandbox port (the browser harness's range rule), not live (no liveness here).
    const inRange = { port: 3398, base_url: 'http://127.0.0.1:3398' };
    const cases: [string, Record<string, unknown>, (i: Inst) => void][] = [
      ['control', {}, () => {}],
      ['control with the three URLs', { viewer_url: 'http://127.0.0.1:3391', guide_url: 'http://127.0.0.1:3392', guide_host_url: 'http://127.0.0.1:3393' }, () => {}],
      ['another seed id', { seed_id: OTHER_SEED }, () => {}],
      ['a TEST-SEED marker', {}, (i) => writeFileSync(join(i.dir, 'TEST-SEED'), '')],
      ['a BUILD-OVERRIDE marker', {}, (i) => writeFileSync(join(i.dir, 'BUILD-OVERRIDE'), '')],
      ['a REAL-DATA marker on fixture data', {}, (i) => writeFileSync(join(i.dir, 'REAL-DATA'), '')],
      ['test_seed true', { test_seed: true }, () => {}],
      ['a changed seed index', {}, (i) => writeFileSync(join(i.dir, 'seed-index.json'), `${SEED_INDEX_TEXT(SEED_ID)} `)],
      ['a file changed after start', {}, (i) => writeFileSync(join(i.dir, 'runs', 'worstcase', 'graph.json'), '{"changed":true}\n')],
      ['data other than fixture', { data: 'other' }, () => {}],
      ['look with the e2e stub', { stub: 'e2e' }, () => {}],
      ['an unknown mode', { mode: 'walk' }, () => {}],
      ['no build SHA', { build_sha: null }, () => {}],
      ['a viewer_url on 0.0.0.0', { viewer_url: 'http://0.0.0.0:3391' }, () => {}],
      ['a viewer_url named localhost', { viewer_url: 'http://localhost:3391' }, () => {}],
      ['a guide_url with a path', { guide_url: 'http://127.0.0.1:3392/x' }, () => {}],
      ['a guide_host_url on the instance\'s own port', { guide_host_url: 'http://127.0.0.1:3398' }, () => {}],
      ['a viewer_url on a suite port', { viewer_url: 'http://127.0.0.1:3302' }, () => {}],
      ['a base_url that is not the port', { base_url: 'http://127.0.0.1:3397' }, () => {}],
    ];
    for (const [name, over, plantMore] of cases) {
      const i = makeInstance({ ...inRange, ...over });
      plantMore(i);
      let a: string;
      try {
        await checkInstance(i.state, d, { modes: ['look', 'act', 'perf'], live: false });
        a = 'accepted';
      } catch (e) {
        a = `refused ${(e as Error).message.slice(0, 80)}`;
      }
      let b: string;
      try {
        readSandboxState({ ARIADNE_SANDBOX_STATE: i.state }, SREPO);
        b = 'accepted';
      } catch (e) {
        b = `refused ${(e as Error).message.slice(0, 80)}`;
      }
      assert.equal(a.startsWith('accepted'), b.startsWith('accepted'), `${name}: instance.ts ${a}; sandbox-state.ts ${b}`);
      assert.equal(a === 'accepted', name.startsWith('control'), `${name}: instance.ts ${a}`);
    }
  });

  test('[review finding 13] judgedImages sends only a PNG of exactly its size\'s viewport; anything else is refused before a key', async () => {
    const i = makeInstance();
    const r = await capture(captureArgsFor(i));
    assert.equal(r.status, 0, r.stderr);
    const indexFile = join(i.root, 'index.json');
    const idx = checkCaptureIndex(indexFile, { repoRoot: SREPO });
    assert.equal(judgedImages(idx, 'home', 'loaded').length, 4);
    // A full.png copied over a 0.png, with the index's sha256 updated to match: the header is not the viewport.
    const x = readJson(indexFile) as { images: { path: string; sha256: string }[] };
    const vp = 'home/loaded/phone/light/0.png';
    // A full-page image: the viewport's width, 1500 px taller (the stand-in's own full.png is viewport-sized).
    const bytes = Buffer.from(readFileSync(join(i.root, vp)));
    bytes.writeUInt32BE(bytes.readUInt32BE(20) + 1500, 20);
    writeFileSync(join(i.root, vp), bytes);
    for (const im of x.images) if (im.path === vp) im.sha256 = sha256hex(bytes);
    writeFileSync(join(i.root, 'tampered.json'), JSON.stringify(x));
    const t = checkCaptureIndex(join(i.root, 'tampered.json'), { repoRoot: SREPO });
    assert.throws(() => judgedImages(t, 'home', 'loaded'), /image-size.*phone/);
    // Not a PNG at all.
    writeFileSync(join(i.root, vp), 'not a png');
    assert.throws(() => judgedImages(t, 'home', 'loaded'), /image-size/);
  });
});
