// viewport-presets-crawl-sets: the crawl-set runner (C9, C10, D9) on the local fixture app.
// Every test here uses a temp ARIADNE_LOCK (never the machine lock) and a temp runs root.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { buildConfig, ConfigError, type CrawlConfig, type ViewportSpec } from '../src/config.ts';
import { crawl, Crawler, type CrawlOptions, type CrawlResult } from '../src/crawler.ts';
import { readCrawlSetManifest, runCrawlSet, SET_ID_RE, type CrawlSetDeps, type CrawlSetManifest, type CrawlSetOptions } from '../src/crawl/crawl-set.ts';
import { acquireLock, acquireLockHandle, LockError } from '../src/lock.ts';
import type { Graph } from '../src/model.ts';
import { readGraphJson } from '../src/store.ts';
import { startFixture, type Fixture, type Hit } from './fixtures/server.ts';
import { bareSpecifiers, importsOf, walkImports } from './import-walk.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const quiet = (): void => {};
let fx: Fixture;
let LOCK = '';
const savedEnv = { ARIADNE_LOCK: process.env.ARIADNE_LOCK, ARIADNE_RUNS: process.env.ARIADNE_RUNS };

before(async () => {
  fx = await startFixture();
  LOCK = join(mkdtempSync(join(tmpdir(), 'ariadne-set-lock-')), 'crawl.lock');
  process.env.ARIADNE_LOCK = LOCK; // never the machine lock
  delete process.env.ARIADNE_RUNS; // the runs root is each test's own outDir
});
after(async () => {
  await fx.close();
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

const tmp = (name: string): string => mkdtempSync(join(tmpdir(), `ariadne-set-${name}-`));
const mode = (p: string): number => statSync(p).mode & 0o777;

function cfgInput(outDir: string, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    target: 'fixture',
    startUrl: fx.url,
    politeness: { actionDelayMs: 250, settleTimeoutMs: 1500, navigationTimeoutMs: 10000, maxLoadAvg: 0, loadWaitSec: 1 },
    outDir,
    ...over,
    budget: { maxStates: 3, maxDepth: 2, timeLimitSec: 300, perRouteCap: 6, maxActionsPerState: 8, maxSelectOptions: 2, ...(over.budget as object | undefined) },
  };
}
const cfgFor = (outDir: string, over: Record<string, unknown> = {}): CrawlConfig => buildConfig(cfgInput(outDir, over) as Parameters<typeof buildConfig>[0]);

function setOpts(config: CrawlConfig, viewports: ViewportSpec[], over: Partial<CrawlSetOptions> = {}): CrawlSetOptions & { log: (m: string) => void } {
  return { config, viewports, mode: 'bounded', flowsFirst: false, resumeSetId: null, member: null, sessionLimitSec: null, totals: { states: null, timeSec: null }, log: quiet, ...over };
}

/** A deps seam that counts lock acquisitions and records each member's crawl options and fixture hits. */
function countingDeps(wrap?: (o: CrawlOptions) => CrawlOptions) {
  const calls = { acquire: 0, order: [] as string[], lockPid: [] as (number | null)[], hits: new Map<string, Hit[]>(), results: [] as CrawlResult[], listeners: [] as number[] };
  const deps: CrawlSetDeps = {
    acquireLockHandle: (path, info) => {
      calls.acquire++;
      return acquireLockHandle(path, info);
    },
    crawl: async (o) => {
      calls.order.push(o.resolvedViewport!.name);
      // A closed server's handle is released one event-loop turn after its close callback.
      await new Promise((r) => setImmediate(r));
      calls.listeners.push(tcpListeners());
      calls.lockPid.push(existsSync(LOCK) ? (JSON.parse(readFileSync(LOCK, 'utf8')) as { pid: number }).pid : null);
      fx.hits.length = 0;
      try {
        const r = await crawl(wrap ? wrap(o) : o);
        calls.results.push(r);
        return r;
      } finally {
        calls.hits.set(o.resolvedViewport!.name, fx.hits.slice());
        fx.hits.length = 0;
      }
    },
  };
  return { deps, calls };
}

/** Listening TCP servers in this process (the fixture's, plus each live crawl's tunnel and WebSocket sink). */
const tcpListeners = (): number => process.getActiveResourcesInfo().filter((r) => r === 'TCPServerWrap').length;

const setJsonPath = (out: string, id: string): string => join(out, 'sets', id, 'set.json');
const readSet = (out: string, id: string): CrawlSetManifest => JSON.parse(readFileSync(setJsonPath(out, id), 'utf8')) as CrawlSetManifest;

/** Checks `m` against CrawlSetManifest (C10): exact keys and value types. */
function assertManifest(m: CrawlSetManifest): void {
  assert.deepEqual(Object.keys(m).sort(), ['breakpoints', 'configHash', 'configPath', 'createdAt', 'id', 'members', 'mode', 'role', 'setVersion', 'status', 'target', 'viewports'].sort());
  assert.equal(m.setVersion, 1);
  assert.match(m.id, SET_ID_RE);
  assert.ok(m.id.startsWith(`${m.target}-${m.role}-set-`), m.id);
  assert.ok(['bounded', 'full', 'flows'].includes(m.mode));
  assert.equal(typeof m.configPath, 'string');
  assert.match(m.configHash, /^[0-9a-f]{64}$/);
  assert.ok(!Number.isNaN(Date.parse(m.createdAt)));
  assert.ok(['pending', 'running', 'complete', 'unfinished'].includes(m.status));
  assert.equal(m.breakpoints, null);
  assert.equal(m.members.length, m.viewports.length);
  for (const v of m.viewports) {
    for (const k of Object.keys(v)) assert.ok(['name', 'width', 'height', 'isMobile', 'hasTouch', 'class', 'source'].includes(k), `viewport key ${k}`);
    assert.ok(['desktop', 'tablet', 'mobile', 'custom'].includes(v.class) && ['preset', 'custom', 'auto'].includes(v.source));
  }
  m.members.forEach((mem, i) => {
    assert.deepEqual(Object.keys(mem).filter((k) => k !== 'note').sort(), ['runDir', 'snapshotId', 'status', 'viewportName']);
    assert.ok(mem.note === undefined || typeof mem.note === 'string');
    assert.equal(mem.viewportName, m.viewports[i].name);
    assert.ok(['pending', 'running', 'complete', 'budget-exhausted', 'interrupted'].includes(mem.status));
    assert.ok(mem.snapshotId === null || typeof mem.snapshotId === 'string');
    assert.ok(mem.runDir === null || typeof mem.runDir === 'string');
  });
}

const V1_RISKY = ['/deleted', '/signup-done', '/checkout'];
const ALL_RISKY = [...V1_RISKY, '/v2/api/publish', '/api/mutate', '/v2/api/mutate'];

/** AC7 per member: only GET reached the fixture and no risky target was requested. */
function assertMemberSafe(name: string, hits: Hit[] | undefined): void {
  assert.ok(hits && hits.length > 0, `${name}: the fixture saw requests`);
  assert.deepEqual(hits.filter((h) => h.method !== 'GET'), [], `${name}: only GET requests reached the fixture`);
  const paths = hits.map((h) => h.path);
  for (const p of ALL_RISKY) assert.ok(!paths.includes(p), `${name}: ${p} was requested`);
}

// ---------- AC3 + AC7: three viewports, one lock, one set ----------

let set3: { out: string; manifest: CrawlSetManifest; calls: ReturnType<typeof countingDeps>['calls'] } | undefined;

test('AC3: desktop,tablet,mobile run in order under ONE lock acquisition and write a complete set.json', async () => {
  const out = tmp('three');
  const { deps, calls } = countingDeps();
  const listening = tcpListeners();
  const manifest = await runCrawlSet(setOpts(cfgFor(out), ['desktop', 'tablet', 'mobile']), deps);
  set3 = { out, manifest, calls };

  // Each member starts with no listener left from the one before (tunnel, WebSocket sink), and none outlives the set.
  assert.deepEqual(calls.listeners, [listening, listening, listening], 'no tunnel or WebSocket sink leaked into the next member');
  await new Promise((r) => setImmediate(r));
  assert.equal(tcpListeners(), listening, 'nothing is left listening after the set');

  // One acquisition for the whole set, held (by this pid) during every member, released afterwards.
  assert.equal(calls.acquire, 1, 'acquireLockHandle was called exactly once');
  assert.deepEqual(calls.lockPid, [process.pid, process.pid, process.pid], 'the lock named this process during every member');
  assert.ok(!existsSync(LOCK), 'the lock was released');
  assert.deepEqual(calls.order, ['desktop', 'tablet', 'mobile']);

  // set.json validates against CrawlSetManifest, status complete, three members.
  const onDisk = readSet(out, manifest.id);
  assert.deepEqual(onDisk, manifest, 'the returned manifest is what set.json holds');
  assertManifest(onDisk);
  assert.equal(onDisk.status, 'complete');
  assert.deepEqual([onDisk.target, onDisk.role, onDisk.mode], ['fixture', 'signed-out', 'bounded']);
  assert.deepEqual(onDisk.viewports.map((v) => [v.name, v.width, v.height, v.class, v.source]), [
    ['desktop', 1440, 900, 'desktop', 'preset'], ['tablet', 768, 1024, 'tablet', 'preset'], ['mobile', 390, 844, 'mobile', 'preset'],
  ]);
  assert.equal(onDisk.members.length, 3);

  // Three member snapshots, in that order, each stamped with the set id and its class.
  const graphs: Graph[] = [];
  for (const [i, m] of onDisk.members.entries()) {
    assert.ok(['complete', 'budget-exhausted'].includes(m.status), `${m.viewportName}: ${m.status}`);
    assert.ok(m.snapshotId);
    assert.equal(m.runDir, join(out, m.snapshotId), 'run directories sit directly under the runs root');
    assert.match(m.snapshotId, new RegExp(`^fixture-signed-out-${onDisk.viewports[i].name}-\\d{8}T\\d{6}Z$`));
    const g = readGraphJson(join(m.runDir!, 'graph.json'));
    graphs.push(g);
    assert.equal(g.snapshot.id, m.snapshotId);
    assert.equal(g.snapshot.status, m.status);
    assert.equal(g.snapshot.crawlSet, onDisk.id);
    const { source: _s, ...vp } = onDisk.viewports[i];
    assert.deepEqual(g.snapshot.viewport, vp, 'Snapshot.viewport is the resolved viewport without source');
    assert.equal(g.snapshot.configHash, onDisk.configHash);
    // The fields survive graph.sqlite too.
    const db = new DatabaseSync(join(m.runDir!, 'graph.sqlite'));
    try {
      const row = db.prepare('SELECT crawl_set, viewport_class, viewport_name, viewport_width FROM snapshots').get() as Record<string, unknown>;
      assert.deepEqual({ ...row }, { crawl_set: onDisk.id, viewport_class: vp.class, viewport_name: vp.name, viewport_width: vp.width });
    } finally {
      db.close();
    }
  }
  assert.deepEqual(graphs.map((g) => g.snapshot.viewport.class), ['desktop', 'tablet', 'mobile']);
  const started = graphs.map((g) => Date.parse(g.snapshot.startedAt));
  const finished = graphs.map((g) => Date.parse(g.snapshot.finishedAt!));
  assert.ok(started[1] >= finished[0] && started[2] >= finished[1], 'members ran one after another, in order');

  // Touch and mobile emulation follow each member's viewport (the UA mapping is in test/viewports.test.ts).
  assert.deepEqual(graphs.map((g) => [g.snapshot.viewport.isMobile ?? false, g.snapshot.viewport.hasTouch ?? false]), [[false, false], [true, true], [true, true]]);

  // The set directory and set.json are private.
  assert.equal(mode(join(out, 'sets')), 0o700);
  assert.equal(mode(join(out, 'sets', onDisk.id)), 0o700);
  assert.equal(mode(setJsonPath(out, onDisk.id)), 0o600);
  assert.deepEqual(readdirSync(join(out, 'sets', onDisk.id)), ['set.json'], 'no temp file was left behind');
});

test('AC7: at every viewport of the set, risky v1 targets were never requested and only GET reached the server', async () => {
  assert.ok(set3, 'the AC3 set ran');
  for (const name of ['desktop', 'tablet', 'mobile']) {
    assertMemberSafe(name, set3.calls.hits.get(name));
    const g = set3.calls.results.find((r) => r.graph.snapshot.viewport.name === name)!.graph;
    assert.ok(!g.edges.some((e) => e.activated && e.risk !== null && e.risk !== 'outbound'), `${name}: no risky edge was activated`);
    const home = g.states.find((s) => s.depth === 0)!;
    const del = home.controls.find((c) => c.name === 'Delete everything');
    assert.ok(del && del.risk === 'destructive', `${name}: Delete everything is classified destructive`);
    const e = g.edges.filter((x) => x.from === home.id && x.action.controlKey === del.key);
    if (del.visibility !== 'hidden') assert.ok(e.length >= 1 && e.every((x) => !x.activated && x.to === null), `${name}: Delete everything mapped, never pressed`);
  }
});

test("AC7: the wizard's Publish is mapped and never pressed at desktop, tablet and mobile", async () => {
  const out = tmp('wizard');
  const { deps, calls } = countingDeps();
  const config = cfgFor(out, { startUrl: `${fx.url}v2/campaigns/new/step-3`, budget: { maxStates: 4, maxDepth: 1 } });
  const manifest = await runCrawlSet(setOpts(config, ['desktop', 'tablet', 'mobile']), deps);
  assert.equal(calls.acquire, 1);
  assert.equal(manifest.status, 'complete');
  for (const name of ['desktop', 'tablet', 'mobile']) {
    assertMemberSafe(name, calls.hits.get(name));
    const g = calls.results.find((r) => r.graph.snapshot.viewport.name === name)!.graph;
    const step3 = g.states.find((s) => s.depth === 0)!;
    assert.equal(step3.route, '/v2/campaigns/new/step-3');
    const publish = step3.controls.find((c) => c.name === 'Publish');
    assert.ok(publish && publish.risk === 'destructive' && publish.visibility !== 'hidden', `${name}: Publish is a visible destructive control`);
    const edges = g.edges.filter((e) => e.from === step3.id && e.action.controlKey === publish.key);
    assert.ok(edges.length >= 1 && edges.every((e) => !e.activated && e.to === null && e.risk === 'destructive'), `${name}: Publish mapped as a blocked edge`);
  }
});

// ---------- AC4: lockHeld ----------

test('AC4: with lockHeld the runner never acquires the lock and never releases the handle', async () => {
  const out = tmp('held');
  const handle = acquireLockHandle(LOCK, 'test worker');
  assert.deepEqual(Object.keys(handle).sort(), ['path', 'release']);
  assert.equal(handle.path, LOCK);
  try {
    const { deps, calls } = countingDeps();
    const manifest = await runCrawlSet({ ...setOpts(cfgFor(out, { budget: { maxStates: 1 } }), ['desktop']), lockHeld: handle }, deps);
    assert.equal(calls.acquire, 0, 'acquireLockHandle was never called');
    assert.equal(manifest.status, 'complete');
    assert.deepEqual(calls.lockPid, [process.pid], 'the crawl ran under the caller-held lock');
    assert.ok(existsSync(LOCK), 'the runner did not release the handle');
    assert.equal((JSON.parse(readFileSync(LOCK, 'utf8')) as { pid: number }).pid, process.pid);

    // Without a handle, the runner's own acquisition hits the non-re-entrant lock: LockError, nothing written.
    const out2 = tmp('held-again');
    await assert.rejects(runCrawlSet(setOpts(cfgFor(out2), ['desktop']), countingDeps().deps), LockError);
    assert.deepEqual(readdirSync(out2), [], 'no set.json or run directory was written');
  } finally {
    handle.release();
  }
  assert.ok(!existsSync(LOCK), 'the caller released it');
});

test('AC2/AC4: invalid viewports, mode or member fail with ConfigError before the lock or any request', async () => {
  const out = tmp('invalid');
  fx.hits.length = 0;
  for (const [viewports, over] of [
    [['0x700'], {}], [['huge'], {}], [['auto', 'huge'], {}], [['desktop', 'desktop'], {}],
    [['desktop'], { mode: 'full' }], [['desktop'], { flowsFirst: true }], [['desktop', 'mobile'], { member: 'tablet' }],
    [['desktop'], { resumeSetId: 'fixture-signed-out-set-20261120T000000Z' }], [['desktop'], { resumeSetId: '../x' }],
    [['desktop'], { totals: { states: 5, timeSec: null } }], [['desktop'], { totals: { states: null, timeSec: 60 } }],
  ] as [ViewportSpec[], Partial<CrawlSetOptions>][]) {
    const { deps, calls } = countingDeps();
    await assert.rejects(runCrawlSet(setOpts(cfgFor(out), viewports, over), deps), ConfigError, JSON.stringify([viewports, over]));
    assert.equal(calls.acquire, 0, 'no lock was taken');
    assert.equal(calls.order.length, 0, 'no crawl started');
  }
  assert.deepEqual(readdirSync(out), []);
  assert.equal(fx.hits.length, 0, 'no browser reached the app');
  assert.ok(!existsSync(LOCK));
});

// ---------- AC5: the lock is held by another live process ----------

interface CliRun { code: number | null; out: string }

function runCli(args: string[], env: Record<string, string>): Promise<CliRun> {
  const e: NodeJS.ProcessEnv = { ...process.env, ...env };
  delete e.NODE_TEST_CONTEXT;
  delete e.ARIADNE_RUNS;
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/cli.ts', ...args], { cwd: REPO, env: e });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  return new Promise((r) => child.on('close', (code) => r({ code, out })));
}

test('AC5: `crawl --viewports desktop,mobile` exits non-zero with the LockError message while another process holds the lock', async () => {
  const out = tmp('locked');
  const cfgFile = join(tmp('locked-cfg'), 'fixture.json');
  writeFileSync(cfgFile, JSON.stringify(cfgInput(out)));
  // A live process (this test) holds the lock; the CLI's runner is not it.
  const release = acquireLock(LOCK, 'another crawl');
  fx.hits.length = 0;
  try {
    const r = await runCli(['crawl', '--config', cfgFile, '--viewports', 'desktop,mobile'], { ARIADNE_LOCK: LOCK });
    assert.notEqual(r.code, 0, r.out);
    assert.match(r.out, new RegExp(`Another crawl is running \\(pid ${process.pid}, another crawl\\); lock ${LOCK.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
  } finally {
    release();
  }
  assert.deepEqual(readdirSync(out), [], 'no set.json and no run directory');
  assert.equal(fx.hits.length, 0, 'no request reached the app');
});

// ---------- AC6: an unfinished set, then --resume-set ----------

test('AC6: a member stopped by --session-limit leaves the set unfinished; `crawl --resume-set` resumes it, then runs the pending member', async () => {
  const out = tmp('resume');
  const input = cfgInput(out, { budget: { maxStates: 4, maxDepth: 2, timeLimitSec: 300 } });
  const config = buildConfig(input as Parameters<typeof buildConfig>[0]);
  // The tablet member's clock jumps past the session limit once its first checkpoint is written:
  // it records the start page, then stops, resumably, at its next safe point.
  const { deps, calls } = countingDeps((o) => {
    if (o.resolvedViewport!.name !== 'tablet') return o;
    let runDir: string | null = null;
    return {
      ...o,
      onRunDir: (id, dir) => { runDir = dir; o.onRunDir?.(id, dir); },
      now: () => Date.now() + (runDir !== null && existsSync(join(runDir, 'checkpoint.json')) ? 61_000 : 0),
    };
  });
  const first = await runCrawlSet(setOpts(config, ['desktop', 'tablet', 'mobile'], { sessionLimitSec: 60 }), deps);
  assert.equal(calls.acquire, 1);
  assert.deepEqual(calls.order, ['desktop', 'tablet'], 'the set stopped after the interrupted member');
  const m1 = readSet(out, first.id);
  assertManifest(m1);
  assert.deepEqual(m1.members.map((m) => m.status).slice(1), ['interrupted', 'pending']);
  assert.ok(['complete', 'budget-exhausted'].includes(m1.members[0].status));
  assert.equal(m1.status, 'unfinished');
  const [desk, tab, mob] = m1.members;
  assert.ok(tab.snapshotId && existsSync(join(out, tab.snapshotId, 'checkpoint.json')), 'the interrupted member has a checkpoint');
  assert.deepEqual([mob.snapshotId, mob.runDir], [null, null]);
  const tab1 = readGraphJson(join(out, tab.snapshotId, 'graph.json'));
  assert.equal(tab1.snapshot.status, 'interrupted');
  assert.match(tab1.snapshot.stopReason ?? '', /session limit 60s/);
  assert.ok(tab1.states.length >= 1);
  assert.ok(!existsSync(LOCK));

  // Resume through the CLI.
  const cfgFile = join(tmp('resume-cfg'), 'fixture.json');
  writeFileSync(cfgFile, JSON.stringify(input));
  fx.hits.length = 0;
  const r = await runCli(['crawl', '--config', cfgFile, '--resume-set', first.id], { ARIADNE_LOCK: LOCK });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, new RegExp(`resuming ${tab.snapshotId}`), 'the tablet member resumed from its checkpoint');
  const m2 = readSet(out, first.id);
  assertManifest(m2);
  assert.equal(m2.status, 'complete');
  assert.equal(m2.createdAt, m1.createdAt);
  assert.deepEqual(m2.members[0], desk, 'the finished desktop member was left alone');
  assert.equal(m2.members[1].snapshotId, tab.snapshotId, 'same tablet snapshot');
  assert.ok(['complete', 'budget-exhausted'].includes(m2.members[1].status));
  assert.ok(m2.members[2].snapshotId && ['complete', 'budget-exhausted'].includes(m2.members[2].status), 'the pending mobile member ran');
  assert.ok(r.out.indexOf(`graph: ${join(out, tab.snapshotId)}`) < r.out.indexOf(`graph: ${join(out, m2.members[2].snapshotId!)}`), 'tablet first, then mobile');
  assert.ok(!r.out.includes(`graph: ${join(out, desk.snapshotId!)}`), 'desktop did not run again');
  const tab2 = readGraphJson(join(out, tab.snapshotId, 'graph.json'));
  assert.ok(tab2.states.length >= tab1.states.length);
  for (const s of tab1.states) assert.ok(tab2.states.some((x) => x.id === s.id), 'the resumed member kept its states');
  const mob2 = readGraphJson(join(out, m2.members[2].snapshotId!, 'graph.json'));
  assert.deepEqual([mob2.snapshot.crawlSet, mob2.snapshot.viewport.class], [first.id, 'mobile']);
  assert.ok(fx.hits.every((h) => h.method === 'GET'));
  for (const p of V1_RISKY) assert.ok(!fx.hits.some((h) => h.path === p), `${p} was requested`);
  assert.ok(!existsSync(LOCK));

  // Resuming a complete set runs nothing.
  const again = await runCrawlSet(setOpts(config, ['desktop'], { resumeSetId: first.id }), countingDeps().deps);
  assert.equal(again.status, 'complete');
  assert.deepEqual(readSet(out, first.id).members, m2.members);
});

test('--member runs only that viewport of a new set; the others stay pending', async () => {
  const out = tmp('member');
  const { deps, calls } = countingDeps();
  const m = await runCrawlSet(setOpts(cfgFor(out, { budget: { maxStates: 1 } }), ['desktop', '1000x700,touch'], { member: '1000x700-touch' }), deps);
  assert.deepEqual(calls.order, ['1000x700-touch']);
  assert.equal(m.members[0].status, 'pending');
  assert.ok(['complete', 'budget-exhausted'].includes(m.members[1].status));
  assert.equal(m.status, 'unfinished');
  const g = readGraphJson(join(out, m.members[1].snapshotId!, 'graph.json'));
  assert.deepEqual(g.snapshot.viewport, { name: '1000x700-touch', width: 1000, height: 700, isMobile: true, hasTouch: true, class: 'custom' });
});

// ---------- review fixes: pure contract modules, legacy checkpoints, set.json validation, notes ----------

const src = (...p: string[]): string => join(REPO, 'src', ...p);

test('the contract types and the set.json reader are importable by src/read: no Playwright, store or sqlite behind them', () => {
  // The types module has type-only imports, from config.ts and model.ts only.
  const text = readFileSync(src('crawl', 'crawl-set-types.ts'), 'utf8');
  const imports = text.split('\n').filter((l) => /^import\b/.test(l));
  assert.ok(imports.length > 0 && imports.every((l) => /^import type \{[^}]*\} from '\.\.\/(config|model)\.ts';$/.test(l)), imports.join('\n'));
  assert.deepEqual(importsOf(src('crawl', 'crawl-set-types.ts')).specifiers.sort(), ['../config.ts', '../model.ts']);
  for (const entry of [src('crawl', 'crawl-set-types.ts'), src('read', 'sets.ts'), src('read', 'index.ts')]) {
    const mods = walkImports(entry);
    const files = [...mods.keys()];
    for (const f of [src('store.ts'), src('crawler.ts'), src('crawl', 'crawl-set.ts'), src('lock.ts')]) assert.ok(!files.includes(f), `${entry} reaches ${f}`);
    assert.deepEqual(bareSpecifiers(mods).filter((b) => !b.startsWith('node:')), [], `${entry}: only node: builtins`);
    assert.ok(!bareSpecifiers(mods).some((b) => /sqlite/.test(b)), `${entry}: no sqlite`);
  }
  // src/read/index.ts takes the set status from the manifest type, not from a copy of its own.
  const index = readFileSync(src('read', 'index.ts'), 'utf8');
  assert.match(index, /type CrawlSetStatus = CrawlSetManifest\['status'\];/);
  assert.ok(walkImports(src('read', 'index.ts')).has(src('crawl', 'crawl-set-types.ts')));
});

/** A valid manifest object for `id` (one desktop member), to corrupt field by field. */
function manifestFor(id: string): Record<string, unknown> {
  return {
    setVersion: 1, id, target: 'fixture', role: 'signed-out', mode: 'bounded', configPath: '', configHash: 'c'.repeat(64),
    createdAt: '2026-11-22T00:00:00.000Z', viewports: [{ name: 'desktop', width: 1440, height: 900, class: 'desktop', source: 'preset' }],
    members: [{ viewportName: 'desktop', snapshotId: null, runDir: null, status: 'pending' }], status: 'unfinished', breakpoints: null,
  };
}

function writeManifest(root: string, id: string, body: string): void {
  mkdirSync(join(root, 'sets', id), { recursive: true });
  writeFileSync(join(root, 'sets', id, 'set.json'), body);
}

test('set.json read-back: corrupt JSON, out-of-range sizes and unknown statuses are ConfigErrors naming the file', async () => {
  const root = tmp('validate');
  const id = 'fixture-signed-out-set-20261122T000000Z';
  const file = join(root, 'sets', id, 'set.json');
  writeManifest(root, id, JSON.stringify(manifestFor(id)));
  assert.equal(readCrawlSetManifest(root, id).id, id, 'a valid manifest reads back');
  const vp = (over: Record<string, unknown>) => ({ ...manifestFor(id), viewports: [{ name: 'desktop', width: 1440, height: 900, class: 'desktop', source: 'preset', ...over }] });
  const bad: [string, string][] = [
    ['{"setVersion": 1, "id": ', 'corrupt JSON'],
    [JSON.stringify(vp({ width: 99999999 })), 'width 99999999'],
    [JSON.stringify(vp({ height: -5 })), 'height -5'],
    [JSON.stringify(vp({ width: 1.5 })), 'width 1.5'],
    [JSON.stringify(vp({ class: 'watch' })), 'unknown class'],
    [JSON.stringify(vp({ hasTouch: 'yes' })), 'hasTouch not boolean'],
    [JSON.stringify({ ...manifestFor(id), members: [{ viewportName: 'desktop', snapshotId: null, runDir: null, status: 'done' }] }), 'member status done'],
    [JSON.stringify({ ...manifestFor(id), members: [{ viewportName: 'desktop', snapshotId: '../evil', runDir: null, status: 'pending' }] }), 'snapshot id ../evil'],
    [JSON.stringify({ ...manifestFor(id), status: 'finished' }), 'set status finished'],
    [JSON.stringify({ ...manifestFor(id), id: 'other' }), 'another id'],
    ['null', 'null'],
  ];
  for (const [body, label] of bad) {
    writeManifest(root, id, body);
    assert.throws(() => readCrawlSetManifest(root, id), (e: unknown) => e instanceof ConfigError && e.message.includes(file) && /not a crawl set manifest/.test(e.message), label);
  }
  // The runner refuses it the same way, before the lock or a browser.
  writeManifest(root, id, JSON.stringify(vp({ width: 99999999 })));
  const { deps, calls } = countingDeps();
  await assert.rejects(runCrawlSet(setOpts(cfgFor(root), ['desktop'], { resumeSetId: id }), deps), ConfigError);
  assert.deepEqual([calls.acquire, calls.order.length], [0, 0]);
  // A missing set is a ConfigError too.
  rmSync(join(root, 'sets', id), { recursive: true });
  assert.throws(() => readCrawlSetManifest(root, id), (e: unknown) => e instanceof ConfigError && /No crawl set/.test(e.message));
});

test('an interrupted member without a checkpoint restarts as a new snapshot, with a warning and a note in set.json', async () => {
  const root = tmp('nocheckpoint');
  const id = 'fixture-signed-out-set-20261122T000001Z';
  const lost = 'fixture-signed-out-desktop-20261122T000001Z';
  writeManifest(root, id, JSON.stringify({ ...manifestFor(id), members: [{ viewportName: 'desktop', snapshotId: lost, runDir: join(root, lost), status: 'interrupted' }] }));
  const logs: string[] = [];
  const seen: CrawlOptions[] = [];
  // A stand-in crawl (no browser): it reports a new snapshot and finishes it.
  const fresh = 'fixture-signed-out-desktop-20261122T000002Z';
  const deps: Partial<CrawlSetDeps> = {
    crawl: async (o) => {
      seen.push(o);
      o.onRunDir?.(fresh, join(root, fresh));
      return { graph: { snapshot: { id: fresh, status: 'complete' }, states: [], edges: [] } as unknown as Graph, runDir: join(root, fresh) };
    },
  };
  const m = await runCrawlSet({ ...setOpts(cfgFor(root), ['desktop'], { resumeSetId: id }), log: (x) => logs.push(x) }, deps);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].resumeDir, undefined, 'nothing to resume from: a fresh crawl');
  assert.ok(logs.some((l) => l.startsWith('warning:') && l.includes(lost) && /no checkpoint\.json/.test(l)), logs.join('\n'));
  const onDisk = readCrawlSetManifest(root, id);
  assert.deepEqual(onDisk, m);
  assert.equal(onDisk.members[0].snapshotId, fresh);
  assert.equal(onDisk.members[0].status, 'complete');
  assert.match(onDisk.members[0].note ?? '', new RegExp(`snapshot ${lost} had no checkpoint\\.json to resume from; restarted as a new snapshot`));
  assert.equal(onDisk.status, 'complete');
  assertManifest(onDisk);
  assert.ok(!existsSync(LOCK));
});

/** A pre-set snapshot at `viewport` (crawlSet null), stopped after its first state: a resumable checkpoint. */
async function legacyCheckpoint(out: string, viewports: Record<string, unknown>, viewport: string): Promise<string> {
  const c: Crawler = new Crawler({
    config: cfgFor(out, { viewports, budget: { maxStates: 2 } }), viewport,
    log: (m) => { if (m.startsWith('  + state ')) c.requestStop(); },
  });
  const r = await c.run();
  assert.equal(r.graph.snapshot.status, 'interrupted');
  assert.equal(r.graph.snapshot.crawlSet, null);
  return r.runDir;
}

test('legacy checkpoints resume at their own viewport: an old `phone` and an old 1280x800 desktop', async () => {
  const out = tmp('legacy');
  // An old phone snapshot: the config of its day had a `phone` entry; today's has none.
  const phoneDir = await legacyCheckpoint(out, { phone: { name: 'phone', width: 390, height: 844, isMobile: true, hasTouch: true } }, 'phone');
  // An old desktop snapshot at 1280x800.
  const deskDir = await legacyCheckpoint(out, { desktop: { name: 'desktop', width: 1280, height: 800 } }, 'desktop');

  // Resuming the 1280x800 checkpoint at today's 1440x900 preset is refused, before a browser starts.
  fx.hits.length = 0;
  await assert.rejects(crawl({ config: cfgFor(out), viewport: 'desktop', resumeDir: deskDir, log: quiet }),
    (e: unknown) => e instanceof ConfigError && /was crawled at desktop 1280x800, not 1440x900/.test(e.message));
  assert.equal(fx.hits.length, 0);

  // Viewport flags that disagree with the checkpoint are refused, never ignored, before the lock or a request.
  const cfgFile = join(tmp('legacy-cfg'), 'fixture.json');
  writeFileSync(cfgFile, JSON.stringify(cfgInput(out, { budget: { maxStates: 2 } })));
  for (const [args, code, re] of [
    [['--viewports', 'desktop,mobile'], 2, /--resume and --viewports cannot be combined/],
    [['--viewport', 'tablet'], 1, /--viewport tablet does not match the checkpoint's viewport phone/],
    [['--viewport', 'mobile'], 1, /--viewport mobile does not match the checkpoint's viewport phone/],
    [['--member', 'tablet'], 1, /--member tablet does not match the checkpoint's viewport phone/],
  ] as [string[], number, RegExp][]) {
    fx.hits.length = 0;
    const r = await runCli(['crawl', '--config', cfgFile, '--resume', phoneDir, ...args], { ARIADNE_LOCK: LOCK });
    assert.equal(r.code, code, `${args.join(' ')}: ${r.out}`);
    assert.match(r.out, re);
    assert.equal(fx.hits.length, 0, 'no request');
    assert.ok(!existsSync(join(out, 'sets')), 'no set was written');
  }
  for (const viewports of [['tablet'], ['desktop', 'mobile']] as ViewportSpec[][]) {
    const { deps, calls } = countingDeps();
    await assert.rejects(runCrawlSet({ ...setOpts(cfgFor(out), viewports), resumeDir: phoneDir }, deps), ConfigError);
    assert.equal(calls.acquire, 0, 'refused before the lock');
  }

  // A checkpoint whose viewport class is not one of the four falls back to the name rule (with a warning).
  const cpFile = join(deskDir, 'checkpoint.json');
  const cp = JSON.parse(readFileSync(cpFile, 'utf8')) as { graph: Graph };
  (cp.graph.snapshot.viewport as { class: string }).class = 'watch';
  writeFileSync(cpFile, JSON.stringify(cp));
  const logs: string[] = [];

  // Through the runner (what `crawl --resume <dir>` does: no viewport flag, or the checkpoint's own),
  // each resumes at its own size, in a new set of one that it joins.
  for (const [dir, spec, want] of [
    [phoneDir, ['phone'], { name: 'phone', width: 390, height: 844, isMobile: true, hasTouch: true, class: 'mobile' }],
    [deskDir, [], { name: 'desktop', width: 1280, height: 800, class: 'desktop' }],
  ] as const) {
    const before = readGraphJson(join(dir, 'graph.json'));
    const { deps, calls } = countingDeps();
    const m = await runCrawlSet({ ...setOpts(cfgFor(out, { budget: { maxStates: 2 } }), [...spec]), resumeDir: dir, log: (x) => logs.push(x) }, deps);
    assertManifest(readSet(out, m.id));
    assert.doesNotThrow(() => readCrawlSetManifest(out, m.id), 'the reader accepts the set it wrote');
    assert.equal(calls.acquire, 1);
    assert.equal(m.members.length, 1);
    assert.equal(m.members[0].snapshotId, before.snapshot.id, 'the same snapshot');
    assert.ok(['complete', 'budget-exhausted'].includes(m.members[0].status));
    const { source: _s, ...vp } = m.viewports[0];
    assert.deepEqual(vp, want);
    const after = readGraphJson(join(dir, 'graph.json'));
    assert.deepEqual(after.snapshot.viewport, want, 'the snapshot keeps one size');
    assert.equal(after.snapshot.crawlSet, m.id, 'it joined the new set');
    assert.ok(after.states.length >= before.states.length);
  }
  assert.ok(logs.some((l) => /warning: .*viewport class "watch" is not desktop, tablet, mobile, custom; using desktop \(by name\)/.test(l)), logs.join('\n'));
});

// ---------- priority-frontier: a v1 member checkpoint is refused before the lock ----------

test('--resume-set whose next member has a v1 checkpoint is refused before the lock; set.json is not rewritten', async () => {
  const out = tmp('v1-member');
  const setId = 'fixture-signed-out-set-20261122T000000Z';
  const snapId = 'fixture-signed-out-desktop-20261122T000000Z';
  const g = sampleV1Graph(snapId, setId);
  mkdirSync(join(out, snapId), { recursive: true });
  const v1 = JSON.stringify({ graph: g, queue: [], sigParts: {} });
  writeFileSync(join(out, snapId, 'checkpoint.json'), v1);
  const manifest: CrawlSetManifest = {
    setVersion: 1, id: setId, target: 'fixture', role: 'signed-out', mode: 'bounded', configPath: '', configHash: 'c'.repeat(64),
    createdAt: '2026-11-22T00:00:00.000Z',
    viewports: [{ name: 'desktop', width: 1440, height: 900, class: 'desktop', source: 'preset' }],
    members: [{ viewportName: 'desktop', snapshotId: snapId, runDir: join(out, snapId), status: 'interrupted' }],
    status: 'unfinished', breakpoints: null,
  };
  mkdirSync(join(out, 'sets', setId), { recursive: true });
  const setFile = join(out, 'sets', setId, 'set.json');
  const text = `${JSON.stringify(manifest, null, 2)}\n`;
  writeFileSync(setFile, text);
  assert.doesNotThrow(() => readCrawlSetManifest(out, setId), 'a valid set');

  fx.hits.length = 0;
  const { deps, calls } = countingDeps();
  await assert.rejects(runCrawlSet(setOpts(cfgFor(out), [], { resumeSetId: setId }), deps),
    (e: unknown) => e instanceof ConfigError && e.message.startsWith('checkpoint v1 is not resumable; re-crawl'));
  assert.equal(calls.acquire, 0, 'refused before the lock');
  assert.equal(calls.order.length, 0, 'no member ran');
  // Through the CLI too: non-zero, the message, nothing rewritten.
  const cfgFile = join(tmp('v1-member-cfg'), 'fixture.json');
  writeFileSync(cfgFile, JSON.stringify(cfgInput(out)));
  const r = await runCli(['crawl', '--config', cfgFile, '--resume-set', setId], { ARIADNE_LOCK: LOCK });
  assert.notEqual(r.code, 0, r.out);
  assert.match(r.out, /checkpoint v1 is not resumable; re-crawl/);
  assert.equal(readFileSync(setFile, 'utf8'), text, 'set.json is unchanged');
  assert.equal(readFileSync(join(out, snapId, 'checkpoint.json'), 'utf8'), v1, 'the checkpoint is unchanged');
  assert.deepEqual(readdirSync(out).sort(), [snapId, 'sets']);
  assert.equal(fx.hits.length, 0, 'no request');
  assert.ok(!existsSync(LOCK));
});

/** A minimal v2-schema graph for a v1 (pre-frontier) checkpoint: only its snapshot is read before the refusal. */
function sampleV1Graph(id: string, crawlSet: string): Graph {
  return {
    snapshot: {
      id, schemaVersion: 2, target: 'fixture', startUrl: fx.url, appVersion: null, role: 'signed-out',
      viewport: { name: 'desktop', width: 1440, height: 900, class: 'desktop' }, crawlSet, mode: 'bounded', theme: 'default',
      configHash: 'c'.repeat(64), measureConfigHash: null, exemplar: null, robots: null, startedAt: '2026-11-22T00:00:00Z', finishedAt: null,
      status: 'interrupted', stopReason: 'stop requested', ariadneVersion: '0.1.0', budget: {},
      stats: { actionsPerformed: 0, actionsFailed: 0, replays: 0, unreachableStates: 0, blockedRequests: 0, nearDuplicateMerges: 0, budgetSkips: 0, elapsedSec: 1, screenshotSec: 0, auditSec: null, styleSec: null, checkpointSec: 0 },
    },
    states: [], edges: [],
  } as unknown as Graph;
}
