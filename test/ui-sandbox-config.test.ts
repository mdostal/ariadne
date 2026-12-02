// The sandbox Playwright config (story mobile-projects-harness): ui/playwright.sandbox.config.ts and the
// C6 reader it uses, ui/e2e/sandbox-state.ts. The config is loaded in a child process (it reads its state
// file when loaded) against planted instance folders; the reader and the liveness check run in this one.
// No sandbox instance and no browser is needed.
// Spec: .pHive/epics/ui-quality-passes/specs/mobile-projects-harness.feature (AC1, AC2, SEC MIN-4, the
// consumer rule from the review of sandbox-seed-freeze)
import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkLiveness, committedSeedId, readSandboxState, sandboxGlobalSetup, SandboxStateError, type SandboxState } from '../ui/e2e/sandbox-state.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const UI = join(REPO, 'ui');
const CONFIG = join(UI, 'playwright.sandbox.config.ts');
const SEED_ID = committedSeedId();

const made: string[] = [];
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

/** A planted instance folder <tmp>/i-<port> with a C6 state.json (edited by `edit`) and a seed index. */
function plant(edit: (s: Record<string, unknown>) => void = () => {}, opts: { markers?: string[]; port?: number } = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'ariadne-sandbox-config-'));
  made.push(root);
  const port = opts.port ?? 3350;
  const inst = join(root, `i-${port}`);
  mkdirSync(join(inst, 'home'), { recursive: true });
  mkdirSync(join(inst, 'runs'));
  const s: Record<string, unknown> = {
    schema: 1, instance: inst, base_url: `http://127.0.0.1:${port}`, port, pid: process.pid, pgid: process.pid,
    started_at: '2026-12-02T09:00:00Z', mode: 'look', stub: 'deny-all', data: 'fixture', content_sha256: 'a'.repeat(64),
    build_sha: 'b'.repeat(40), build_dir: join(root, 'builds', 'b'.repeat(40)), seed_id: SEED_ID, home: join(inst, 'home'),
    runs: join(inst, 'runs'), viewer_url: null, guide_url: null, guide_host_url: null,
  };
  edit(s);
  writeFileSync(join(inst, 'state.json'), JSON.stringify(s));
  // The committed copy of the frozen seed's index (same seed_id), so the sweep can list its page states.
  writeFileSync(join(inst, 'seed-index.json'), readFileSync(join(REPO, 'scenarios', 'ui-quality', 'seed-index.json')));
  for (const m of opts.markers ?? []) writeFileSync(join(inst, m), '');
  return join(inst, 'state.json');
}

const read = (p: string | undefined) => readSandboxState(p === undefined ? {} : { ARIADNE_SANDBOX_STATE: p });
const refusedAs = (rule: string, fn: () => unknown) =>
  assert.throws(fn, (e: unknown) => e instanceof SandboxStateError && e.rule === rule && e.message.startsWith(`sandbox config: refused [${rule}]: `));

/** Loads the sandbox config in a child process and prints what the tests read of it. */
const LOADER = `
const m = await import(${JSON.stringify(CONFIG)});
const c = m.default.default ?? m.default;
process.stdout.write(JSON.stringify({
  webServer: c.webServer ?? null, baseURL: c.use?.baseURL, use: c.use, workers: c.workers, globalSetup: c.globalSetup, retries: c.retries,
  projects: c.projects.map((p) => ({ name: p.name, testMatch: p.testMatch, use: p.use })),
}));
`;
function loadConfig(env: Record<string, string>) {
  const e: Record<string, string | undefined> = { ...process.env, ...env };
  if (!('ARIADNE_SANDBOX_STATE' in env)) delete e.ARIADNE_SANDBOX_STATE;
  delete e.NODE_OPTIONS;
  return spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', LOADER], { cwd: REPO, env: e, encoding: 'utf8', timeout: 120_000 });
}

describe('loading the sandbox config', () => {
  test('a valid state file: no webServer, base URL from the file, seven projects at their C15 sizes, perf records nothing', () => {
    const r = loadConfig({ ARIADNE_SANDBOX_STATE: plant() });
    assert.equal(r.status, 0, r.stderr);
    const c = JSON.parse(r.stdout);
    assert.equal(c.webServer, null);
    assert.equal(c.baseURL, 'http://127.0.0.1:3350');
    assert.ok(c.workers > 1, `workers ${c.workers}`);
    assert.equal(c.retries, 0);
    assert.match(c.globalSetup, /sandbox-state\.ts$/);
    assert.deepEqual(c.projects.map((p: { name: string }) => p.name), ['phone', 'tablet', 'tablet-landscape', 'half-window', 'reflow', 'desktop', 'perf']);
    const want: Record<string, [number, number, number, boolean]> = {
      phone: [390, 844, 2, true], tablet: [768, 1024, 2, true], 'tablet-landscape': [1024, 768, 2, true],
      'half-window': [720, 900, 1, false], reflow: [320, 844, 2, true], desktop: [1440, 900, 1, false],
    };
    for (const p of c.projects) {
      if (p.name === 'perf') continue;
      const [w, h, scale, touch] = want[p.name];
      assert.deepEqual([p.use.viewport.width, p.use.viewport.height, p.use.deviceScaleFactor, p.use.hasTouch, p.use.isMobile], [w, h, scale, touch, touch], p.name);
      assert.deepEqual(p.testMatch, p.name === 'desktop' ? ['mobile/**/*.spec.ts', 'a11y-tree/**/*.spec.ts', 'a11y-modes/**/*.spec.ts'] : ['mobile/**/*.spec.ts'], p.name);
    }
    const perf = c.projects.find((p: { name: string }) => p.name === 'perf');
    assert.deepEqual(perf.testMatch, ['perf/**/*.spec.ts']);
    // SEC MIN-4
    assert.deepEqual([perf.use.trace, perf.use.screenshot, perf.use.video], ['off', 'off', 'off']);
  });

  test('ARIADNE_SANDBOX_STATE unset: loading throws and names the variable, so no test runs', () => {
    const r = loadConfig({});
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /refused \[no-state-file\]: ARIADNE_SANDBOX_STATE is not set/);
  });

  test('an instance from another seed: loading throws and names the seed', () => {
    const r = loadConfig({ ARIADNE_SANDBOX_STATE: plant((s) => { s.seed_id = 'f'.repeat(64); }) });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /refused \[seed-mismatch\]/);
  });

  test('playwright --list shows exactly the seven projects (no browser, no instance needed)', () => {
    const e: Record<string, string | undefined> = { ...process.env, ARIADNE_SANDBOX_STATE: plant() };
    delete e.NODE_OPTIONS;
    const r = spawnSync(process.execPath, [join(UI, 'node_modules', '@playwright', 'test', 'cli.js'), 'test', '--config', 'playwright.sandbox.config.ts', '--list', '--reporter=list'], { cwd: UI, env: e, encoding: 'utf8', timeout: 300_000 });
    assert.equal(r.status, 0, r.stderr);
    const projects = new Set([...r.stdout.matchAll(/^\s+\[([a-z-]+)\] › /gm)].map((m) => m[1]));
    assert.deepEqual([...projects].sort(), ['desktop', 'half-window', 'phone', 'reflow', 'tablet', 'tablet-landscape']);
    // perf matches only e2e/perf/, which holds no spec yet; the six size projects list the sweep.
    assert.match(r.stdout, /\[phone\] › mobile\/sweep\.spec\.ts:\d+:\d+ › home check-1 at phone/);
    assert.doesNotMatch(r.stdout, /\[phone\] › mobile\/sweep\.spec\.ts:\d+:\d+ › home check-1 at tablet/, 'a size test is listed only in its own project');
  });
});

describe('the state file and the consumer rule', () => {
  test('a valid file is read', () => {
    const s = read(plant());
    assert.equal(s.base_url, 'http://127.0.0.1:3350');
    assert.equal(s.seed_id, SEED_ID);
  });
  test('variable unset', () => refusedAs('no-state-file', () => read(undefined)));
  test('file missing', () => refusedAs('state-file-missing', () => read(join(tmpdir(), 'no-such-instance', 'state.json'))));
  for (const port of [3200, 3301, 3305, 3309, 3400]) {
    test(`port ${port}: outside 3310 to 3399, never a fallback`, () => refusedAs('port-out-of-range', () => read(plant(() => {}, { port }))));
  }
  test('base_url on another port than `port`', () => refusedAs('base-url-mismatch', () => read(plant((s) => { s.base_url = 'http://127.0.0.1:3200'; }))));
  test('base_url not on 127.0.0.1', () => refusedAs('base-url-mismatch', () => read(plant((s) => { s.base_url = 'http://localhost:3350'; }))));
  test('a viewer_url on a suite port', () => refusedAs('url-out-of-range', () => read(plant((s) => { s.viewer_url = 'http://127.0.0.1:3302'; }))));
  test('seed_id other than HEAD:scenarios/ui-quality/seed.id', () => refusedAs('seed-mismatch', () => read(plant((s) => { s.seed_id = '0'.repeat(64); }))));
  test('a TEST-SEED marker', () => refusedAs('marker-test-seed', () => read(plant(() => {}, { markers: ['TEST-SEED'] }))));
  test('test_seed: true', () => refusedAs('marker-test-seed', () => read(plant((s) => { s.test_seed = true; }))));
  test('a BUILD-OVERRIDE marker', () => refusedAs('marker-build-override', () => read(plant(() => {}, { markers: ['BUILD-OVERRIDE'] }))));
  test('a REAL-DATA marker', () => refusedAs('marker-real-data', () => read(plant(() => {}, { markers: ['REAL-DATA'] }))));
  test('data: local-real', () => refusedAs('data-not-fixture', () => read(plant((s) => { s.data = 'local-real'; s.content_sha256 = null; }))));
  test('an unknown key', () => refusedAs('unknown-key', () => read(plant((s) => { s.api_key = 'x'; }))));
  test('an unknown schema', () => refusedAs('unknown-schema', () => read(plant((s) => { s.schema = 2; }))));
  test('a missing key', () => refusedAs('missing-key', () => read(plant((s) => { delete s.guide_host_url; }))));
  test('instance naming another folder', () => refusedAs('instance-mismatch', () => read(plant((s) => { s.instance = tmpdir(); }))));
  test('the instance seed index naming another seed', () => {
    const p = plant();
    writeFileSync(join(dirname(p), 'seed-index.json'), JSON.stringify({ schema: 1, seed_id: '1'.repeat(64), sets: {} }));
    refusedAs('seed-index-mismatch', () => read(p));
  });
  test('the committed id is the one line at HEAD', () => {
    assert.equal(SEED_ID, readFileSync(join(REPO, 'scenarios', 'ui-quality', 'seed.id'), 'utf8').trim());
  });
});

describe('liveness, before the first test', () => {
  async function server(status: number): Promise<{ url: string; close: () => Promise<void> }> {
    const srv = http.createServer((_q, res) => { res.statusCode = status; res.end('x'); });
    await new Promise<void>((done) => srv.listen(0, '127.0.0.1', done));
    const { port } = srv.address() as AddressInfo;
    return { url: `http://127.0.0.1:${port}`, close: () => new Promise((done) => srv.close(() => done())) };
  }
  const stateAt = (base_url: string, pid = process.pid) => ({ ...read(plant()), base_url, pid }) as SandboxState;

  test('a live pid and a 200: liveness holds', async () => {
    const s = await server(200);
    try { await checkLiveness(stateAt(s.url)); } finally { await s.close(); }
  });
  test('a GET that returns 500', async () => {
    const s = await server(500);
    try {
      await assert.rejects(checkLiveness(stateAt(s.url)), (e: unknown) => e instanceof SandboxStateError && e.rule === 'base-url-not-200' && /returned 500/.test(e.message));
    } finally { await s.close(); }
  });
  test('nothing listening on base_url', async () => {
    const s = await server(200);
    await s.close();
    await assert.rejects(checkLiveness(stateAt(s.url)), (e: unknown) => e instanceof SandboxStateError && e.rule === 'base-url-unreachable');
  });
  test('a pid that is not running', async () => {
    const child = spawn(process.execPath, ['-e', '0']);
    await new Promise((done) => child.on('exit', done));
    const s = await server(200);
    try {
      await assert.rejects(checkLiveness(stateAt(s.url, child.pid!)), (e: unknown) => e instanceof SandboxStateError && e.rule === 'pid-not-alive');
    } finally { await s.close(); }
  });
  test('the global setup refuses a planted instance whose server is gone', async () => {
    const before = process.env.ARIADNE_SANDBOX_STATE;
    process.env.ARIADNE_SANDBOX_STATE = plant((st) => { st.port = 3398; st.base_url = 'http://127.0.0.1:3398'; }, { port: 3398 });
    try {
      await assert.rejects(sandboxGlobalSetup(), (e: unknown) => e instanceof SandboxStateError && (e.rule === 'base-url-unreachable' || e.rule === 'base-url-not-200'));
    } finally {
      if (before === undefined) delete process.env.ARIADNE_SANDBOX_STATE;
      else process.env.ARIADNE_SANDBOX_STATE = before;
    }
  });
});
