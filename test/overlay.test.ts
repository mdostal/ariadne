// target-overlay-cli: the uncommitted target overlay (C6), `ariadne priorities list|set|rm`, the
// checkpoint re-read that re-scores the frontier on an overlayHash change, and determinism per
// (configHash, overlayHash). Specs: .pHive/epics/ui-complexity-scoring/specs/target-overlay-cli.feature.
//
// Every test points ARIADNE_HOME at a fresh directory under TMPDIR (the host root, scripts/env.sh), for
// this process (the module and in-process crawls) and for the CLI processes it spawns (argv arrays,
// no shell).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs, { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildConfig, canonicalJson, type CrawlConfig } from '../src/config.ts';
import { Crawler, type CrawlOptions } from '../src/crawler.ts';
import type { CheckpointV2, FrontierEntry } from '../src/crawl/frontier.ts';
import {
  MAX_OVERLAY_BYTES, OverlayBusyError, OverlayError, overlayHash, priorityId, readOverlay, removePriority, UnsupportedOverlayError, upsertPriority, validateOverlay,
  withOverlayLock, writeOverlay, type Overlay,
} from '../src/crawl/overlay.ts';
import type { WalkthroughsFile } from '../src/crawl/walkthrough.ts';
import { acquireLock } from '../src/lock.ts';
import type { Graph } from '../src/model.ts';
import { writePrivateAtomic } from '../src/paths.ts';
import { startFixture, type Fixture } from './fixtures/server.ts';
import { underRoot } from './helpers/host-root.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const GOLDEN = JSON.parse(readFileSync(join(REPO, 'test/fixtures/golden/bfs-order.json'), 'utf8')) as { discovery: string[]; explore: string[] };

const made: string[] = [];
function tmp(prefix: string): string {
  const d = mkdtempSync(join(tmpdir(), `ariadne-overlay-${prefix}-`));
  made.push(d);
  return d;
}
/** A fresh, empty ARIADNE_HOME (not created yet) for this process; returned for the CLI's env. */
function freshHome(): string {
  const home = join(tmp('home'), 'home');
  process.env.ARIADNE_HOME = home;
  return home;
}
const savedHome = process.env.ARIADNE_HOME;

let fx: Fixture;
before(async () => { fx = await startFixture(); });
after(async () => {
  await fx.close();
  if (savedHome === undefined) delete process.env.ARIADNE_HOME;
  else process.env.ARIADNE_HOME = savedHome;
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

// ---------- the CLI ----------

interface CliRun { code: number | null; stdout: string; stderr: string; json: { ok: boolean; data?: unknown; error?: { code: string; message: string } } | null }

function cli(home: string, args: string[]): Promise<CliRun> {
  const env: NodeJS.ProcessEnv = { ...process.env, ARIADNE_HOME: home };
  delete env.NODE_TEST_CONTEXT;
  delete env.ARIADNE_LOCK;
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/cli.ts', 'priorities', ...args], { cwd: REPO, env });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (d) => { stdout += d; });
  child.stderr.on('data', (d) => { stderr += d; });
  return new Promise((r) => child.on('close', (code) => {
    let json: CliRun['json'] = null;
    try {
      json = JSON.parse(stdout);
    } catch {
      /* not --json */
    }
    r({ code, stdout, stderr, json });
  }));
}

const overlayFile = (home: string, target = 'fixture'): string => join(home, 'targets', target, 'overlay.json');
const readFile = (home: string, target = 'fixture'): Overlay => JSON.parse(readFileSync(overlayFile(home, target), 'utf8')) as Overlay;
const idOf = (match: object): string => `p-${createHash('sha256').update(canonicalJson(match)).digest('hex').slice(0, 8)}`;

test('AC1: `priorities set --target fixture --route /about* --weight 10 --json` writes a new private overlay with one entry', async () => {
  const home = freshHome();
  const r = await cli(home, ['set', '--target', 'fixture', '--route', '/about*', '--weight', '10', '--json']);
  assert.equal(r.code, 0, r.stderr);
  const id = idOf({ route: '/about*' });
  assert.equal(priorityId({ route: '/about*' }), id);
  assert.deepEqual(r.json, { ok: true, data: { id } });
  const o = readFile(home);
  assert.deepEqual(Object.keys(o), ['overlayVersion', 'target', 'updatedAt', 'priorities', 'acceptedFlows', 'suggestionStatus']);
  assert.equal(o.overlayVersion, 1);
  assert.equal(o.target, 'fixture');
  assert.equal(o.priorities.length, 1);
  const { at, ...entry } = o.priorities[0];
  assert.deepEqual(entry, { id, match: { route: '/about*' }, weight: 10, source: 'cli' });
  assert.ok(!Number.isNaN(Date.parse(at)) && at === o.updatedAt);
  assert.deepEqual([o.acceptedFlows, o.suggestionStatus], [[], {}]);
  // SEC MOD-5: the file 0600, the directories 0700; the lock is gone.
  assert.equal(statSync(overlayFile(home)).mode & 0o777, 0o600);
  for (const d of [home, join(home, 'targets'), join(home, 'targets', 'fixture')]) assert.equal(statSync(d).mode & 0o777, 0o700, d);
  assert.ok(!existsSync(join(home, 'targets', 'fixture', 'overlay.lock')));
  assert.equal(readOverlay('fixture')?.priorities[0].id, id);
});

/** An overlay with an accepted flow and suggestion statuses (what flows-accept-cli will write). */
function seeded(home: string): Overlay {
  const o: Overlay = {
    overlayVersion: 1, target: 'fixture', updatedAt: '2026-11-23T00:00:00.000Z', priorities: [],
    acceptedFlows: [{ id: 'sugg-0123abcd', name: 'Open pricing', to: { route: '/pricing', heading: 'Plans' }, fromSuggestion: '0123abcd0123abcd', priority: 7, acceptedAt: '2026-11-23T00:00:00.000Z' }],
    suggestionStatus: { '0123abcd0123abcd': { status: 'accepted', priority: 7, at: '2026-11-23T00:00:00.000Z' }, fedcba9876543210: { status: 'rejected', priority: null, at: '2026-11-23T00:00:01.000Z' } },
  };
  mkdirSync(dirname(overlayFile(home)), { recursive: true });
  writeFileSync(overlayFile(home), JSON.stringify(o, null, 2));
  return o;
}

test('AC2: set with the same match upserts by id (weight -5, source ui) and leaves acceptedFlows and suggestionStatus as they were', async () => {
  const home = freshHome();
  const o = seeded(home);
  const first = await cli(home, ['set', '--target=fixture', '--route=/about*', '--weight=10', '--json']);
  assert.equal(first.code, 0, first.stderr);
  const r = await cli(home, ['set', '--target=fixture', '--route=/about*', '--weight=-5', '--source=ui', '--json']);
  assert.equal(r.code, 0, r.stderr);
  const id = idOf({ route: '/about*' });
  assert.deepEqual(r.json, { ok: true, data: { id } });
  const after2 = readFile(home);
  assert.equal(after2.priorities.length, 1, 'updated, not duplicated');
  assert.deepEqual([after2.priorities[0].id, after2.priorities[0].weight, after2.priorities[0].source], [id, -5, 'ui']);
  assert.equal(JSON.stringify(after2.acceptedFlows), JSON.stringify(o.acceptedFlows), 'acceptedFlows byte-for-byte');
  assert.equal(JSON.stringify(after2.suggestionStatus), JSON.stringify(o.suggestionStatus), 'suggestionStatus byte-for-byte');
  // The strict parser refuses `--weight -5` (two tokens): exit 2, nothing written.
  const before2 = readFileSync(overlayFile(home), 'utf8');
  const bad = await cli(home, ['set', '--target', 'fixture', '--route', '/x', '--weight', '-5', '--json']);
  assert.equal(bad.code, 2, bad.stdout + bad.stderr);
  assert.equal(bad.json?.error?.code, 'invalid-config');
  assert.equal(readFileSync(overlayFile(home), 'utf8'), before2);
});

test('AC3: rm removes an entry, list returns [], and rm of an unknown id is not-found', async () => {
  const home = freshHome();
  const set = await cli(home, ['set', '--target=fixture', '--feature=billing', '--weight=3', '--json']);
  assert.equal(set.code, 0, set.stderr);
  const id = (set.json?.data as { id: string }).id;
  assert.equal(id, idOf({ feature: 'billing' }));
  const listed = await cli(home, ['list', '--target=fixture', '--json']);
  assert.deepEqual((listed.json?.data as { id: string }[]).map((p) => p.id), [id]);
  const rm = await cli(home, ['rm', '--target=fixture', '--json', '--', id]);
  assert.equal(rm.code, 0, rm.stderr);
  assert.deepEqual(rm.json, { ok: true, data: { id } });
  const list = await cli(home, ['list', '--target', 'fixture', '--json']);
  assert.equal(list.code, 0);
  assert.deepEqual(list.json, { ok: true, data: [] });
  const unknown = await cli(home, ['rm', '--target', 'fixture', '--json', 'p-00000000']);
  assert.notEqual(unknown.code, 0);
  assert.equal(unknown.json?.ok, false);
  assert.equal(unknown.json?.error?.code, 'not-found');
  // list of a target that has no overlay at all: [].
  assert.deepEqual((await cli(home, ['list', '--target=other', '--json'])).json, { ok: true, data: [] });
  assert.ok(!existsSync(join(home, 'targets', 'other')), 'list writes nothing');
});

test('AC4: invalid input exits 2 with invalid-config and writes nothing', async () => {
  const cases: [string, string[]][] = [
    ['target not a slug', ['--target=Bad_Target', '--route=/a', '--weight=1']],
    ["target '../x'", ['--target=../x', '--route=/a', '--weight=1']],
    ['pattern of 201 characters', ['--target=fixture', `--route=/${'a'.repeat(200)}`, '--weight=1']],
    ['pattern with a control character', ['--target=fixture', '--route=/a\u0007b', '--weight=1']],
    ['pattern with a newline', ['--target=fixture', '--route=/a\nb', '--weight=1']],
    ['pattern with a zero-width space (Cf)', ['--target=fixture', '--route=/a\u200bb', '--weight=1']],
    ['pattern with a right-to-left override (Cf)', ['--target=fixture', '--route=/a\u202eb', '--weight=1']],
    ['feature with a zero-width joiner (Cf)', ['--target=fixture', '--feature=bill\u200ding', '--weight=1']],
    ['weight NaN', ['--target=fixture', '--route=/a', '--weight=NaN']],
    ['weight Infinity', ['--target=fixture', '--route=/a', '--weight=Infinity']],
    ['weight 1e999', ['--target=fixture', '--route=/a', '--weight=1e999']],
    ['weight not a number', ['--target=fixture', '--route=/a', '--weight=abc']],
    ['weight 1001', ['--target=fixture', '--route=/a', '--weight=1001']],
    ['weight -1001', ['--target=fixture', '--route=/a', '--weight=-1001']],
    ['both --route and --feature', ['--target=fixture', '--route=/a', '--feature=x', '--weight=1']],
    ['neither --route nor --feature', ['--target=fixture', '--weight=1']],
    ['no --weight', ['--target=fixture', '--route=/a']],
    ['--source not cli or ui', ['--target=fixture', '--route=/a', '--weight=1', '--source=bot']],
    ['no --target', ['--route=/a', '--weight=1']],
    ['empty route', ['--target=fixture', '--route=', '--weight=1']],
  ];
  const home = freshHome();
  const runs = await Promise.all(cases.map(([, args]) => cli(home, ['set', ...args, '--json'])));
  runs.forEach((r, i) => {
    assert.equal(r.code, 2, `${cases[i][0]}: ${r.stdout}${r.stderr}`);
    assert.equal(r.json?.error?.code, 'invalid-config', cases[i][0]);
  });
  assert.ok(!existsSync(home), 'nothing was written, not even ARIADNE_HOME');
  // 1000 and -1000 are inside the cap.
  assert.equal((await cli(home, ['set', '--target=fixture', '--route=/a', '--weight=1000'])).code, 0);
  assert.equal((await cli(home, ['set', '--target=fixture', '--route=/b', '--weight=-1000'])).code, 0);
  assert.equal(readFile(home).priorities.length, 2);
});

test('[SEC MOD-2] option-like values stay literal; `rm -- --json` is an id; unknown options exit 2; rm ids are checked', async () => {
  const home = freshHome();
  const r = await cli(home, ['set', '--target=fixture', '--route=--target=other', '--weight=-5']);
  assert.equal(r.code, 0, r.stderr);
  const o = readFile(home);
  assert.deepEqual(o.priorities.map((p) => p.match), [{ route: '--target=other' }]);
  assert.equal(o.priorities[0].weight, -5);
  assert.ok(!existsSync(join(home, 'targets', 'other')), 'no overlay for "other"');
  // Two tokens: strict parseArgs refuses a value that looks like an option.
  assert.equal((await cli(home, ['set', '--target=fixture', '--route', '--target=other', '--weight=1'])).code, 2);
  const before2 = readFileSync(overlayFile(home), 'utf8');
  const dash = await cli(home, ['rm', '--target=fixture', '--', '--json']);
  assert.notEqual(dash.code, 0);
  assert.match(dash.stderr, /p-\[0-9a-f\]\{8\}/, 'the id rule is named');
  assert.equal(dash.stdout, '', '--json after -- is not an option');
  const dashJson = await cli(home, ['rm', '--json', '--target=fixture', '--', '--json']);
  assert.equal(dashJson.code, 2);
  assert.equal(dashJson.json?.error?.code, 'invalid-config');
  for (const bad of ['../p-12345678', 'p-1234567', 'p-123456789', 'P-12345678', 'p-1234567g']) {
    const x = await cli(home, ['rm', '--target=fixture', '--json', '--', bad]);
    assert.equal(x.json?.error?.code, 'invalid-config', bad);
  }
  for (const args of [['set', '--target=fixture', '--route=/a', '--weight=1', '--force'], ['list', '--target=fixture', '--json', '--re=x'], ['rm', '--target=fixture', '-x', 'p-12345678']]) {
    const u = await cli(home, [...args]);
    assert.equal(u.code, 2, args.join(' '));
  }
  assert.equal(readFileSync(overlayFile(home), 'utf8'), before2, 'nothing changed');
});

test('[SEC MOD-9] more than 8 "*" or a { re } matcher is refused: exit 2 from the CLI, OverlayError from the module and from a hand-edited file', async () => {
  const home = freshHome();
  const nine = await cli(home, ['set', '--target=fixture', `--route=${'/*'.repeat(9)}`, '--weight=1', '--json']);
  assert.equal(nine.code, 2);
  assert.equal(nine.json?.error?.code, 'invalid-config');
  const runOfNine = await cli(home, ['set', '--target=fixture', '--route=/a*********', '--weight=1', '--json']);
  assert.equal(runOfNine.code, 2, 'nine stars in a row count as nine');
  assert.ok(!existsSync(home));
  assert.equal((await cli(home, ['set', '--target=fixture', `--route=${'/*'.repeat(8)}`, '--weight=1'])).code, 0, 'eight is the cap');
  assert.throws(() => upsertPriority('fixture', { match: { route: { re: '^/a' } } as never, weight: 1, source: 'cli' }), OverlayError);
  // A hand-edited overlay with { re } or nine stars is refused on read.
  for (const route of [{ re: '^/about' }, '/*'.repeat(9)]) {
    const o = readFile(home);
    writeFileSync(overlayFile(home), JSON.stringify({ ...o, priorities: [{ id: 'p-00000000', match: { route }, weight: 1, source: 'cli', at: o.updatedAt }] }));
    assert.throws(() => readOverlay('fixture'), OverlayError, JSON.stringify(route));
  }
  // So is an accepted flow with a { re } matcher (only tracked files may carry regexes).
  const flow = { id: 'f-one', name: 'x', to: { route: { re: '^/x' } }, fromSuggestion: null, priority: null, acceptedAt: '2026-11-23T00:00:00Z' };
  assert.throws(() => validateOverlay({ overlayVersion: 1, target: 'fixture', updatedAt: '2026-11-23T00:00:00Z', priorities: [], acceptedFlows: [flow], suggestionStatus: {} }), OverlayError);
});

test('overlay.json is validated strictly: no safety or crawl-identity key, its own target, ids derived from matches, the size cap, version 1', () => {
  const home = freshHome();
  upsertPriority('fixture', { match: { route: '/about*' }, weight: 10, source: 'cli' });
  const good = readFile(home);
  const bad: [string, unknown][] = [
    ['safety key', { ...good, safety: { respectRobots: false } }],
    ['startUrl', { ...good, startUrl: 'https://example.com/' }],
    ['allowedOrigins', { ...good, allowedOrigins: ['https://example.com'] }],
    ['target', { ...good, target: 'other' }],
    ['entry key', { ...good, priorities: [{ ...good.priorities[0], path: '/etc/passwd' }] }],
    ['id not derived from the match', { ...good, priorities: [{ ...good.priorities[0], id: 'p-00000000' }] }],
    ['duplicate id', { ...good, priorities: [good.priorities[0], good.priorities[0]] }],
    ['weight cap', { ...good, priorities: [{ ...good.priorities[0], weight: 1001 }] }],
    ['source', { ...good, priorities: [{ ...good.priorities[0], source: 'bot' }] }],
    ['suggestion key', { ...good, suggestionStatus: { '../x': { status: 'accepted', priority: null, at: good.updatedAt } } }],
  ];
  for (const [why, o] of bad) {
    writeFileSync(overlayFile(home), JSON.stringify(o));
    assert.throws(() => readOverlay('fixture'), OverlayError, why);
  }
  writeFileSync(overlayFile(home), JSON.stringify({ ...good, overlayVersion: 2 }));
  assert.throws(() => readOverlay('fixture'), UnsupportedOverlayError);
  writeFileSync(overlayFile(home), `${JSON.stringify(good)}${' '.repeat(MAX_OVERLAY_BYTES)}`);
  assert.throws(() => readOverlay('fixture'), /larger than/);
  assert.throws(() => readOverlay('../x'), OverlayError, 'the target is a slug');
  writeFileSync(overlayFile(home), JSON.stringify(good));
  assert.deepEqual(readOverlay('fixture'), good);
  // removePriority: the id rule, an unknown id writes nothing.
  assert.throws(() => removePriority('fixture', '../x'), OverlayError);
  assert.equal(removePriority('fixture', 'p-00000000'), false);
  assert.deepEqual(readFile(home), good);
  // writeOverlay validates what it writes.
  assert.throws(() => withOverlayLock('fixture', () => writeOverlay({ ...good, priorities: [{ ...good.priorities[0], weight: Number.NaN }] })), OverlayError);
  assert.deepEqual(readFile(home), good);
  assert.equal(overlayHash(null), null);
  assert.equal(overlayHash(good), createHash('sha256').update(canonicalJson(good)).digest('hex'));
});

test('AC7 + [SEC MIN-2]: `priorities set` succeeds while a crawl holds the crawl lock; 20 concurrent sets all land; a reader never sees a partial file', async () => {
  const home = freshHome();
  // A live crawl's lock: this process holds ARIADNE_HOME/crawl.lock (the default lock path).
  const release = acquireLock(join(home, 'crawl.lock'), 'crawl (test)');
  try {
    const one = await cli(home, ['set', '--target=fixture', '--route=/held', '--weight=1', '--json']);
    assert.equal(one.code, 0, one.stderr);
    assert.ok(existsSync(join(home, 'crawl.lock')), 'the crawl lock is untouched');
    let reads = 0;
    let done = false;
    const poll = (async () => {
      while (!done) {
        const o = readOverlay('fixture'); // throws on a partial or invalid file
        assert.ok(o !== null && o.priorities.length >= 1);
        reads++;
        await new Promise((r) => setTimeout(r, 1));
      }
    })();
    const runs = await Promise.all(Array.from({ length: 20 }, (_, i) => cli(home, ['set', '--target=fixture', `--route=/c/${i}`, `--weight=${i}`, '--json'])));
    done = true;
    await poll;
    runs.forEach((r, i) => assert.equal(r.code, 0, `set ${i}: ${r.stdout}${r.stderr}`));
    const o = readFile(home);
    assert.equal(o.priorities.length, 21, 'every write landed');
    assert.deepEqual(new Set(o.priorities.map((p) => 'route' in p.match && p.match.route)), new Set(['/held', ...Array.from({ length: 20 }, (_, i) => `/c/${i}`)]));
    assert.ok(reads > 0, 'the reader ran during the writes');
    assert.ok(!existsSync(join(home, 'targets', 'fixture', 'overlay.lock')), 'overlay.lock released');
  } finally {
    release();
  }
});

test('only a missing overlay.json is "no overlay": an unreadable one throws, and a writer never starts from an empty overlay', async () => {
  const home = freshHome();
  const o = seeded(home);
  const text = readFileSync(overlayFile(home), 'utf8');
  chmodSync(overlayFile(home), 0o000); // open() fails with EACCES (the tests never run as root)
  try {
    assert.throws(() => readOverlay('fixture'), /cannot read overlay\.json of fixture/);
    assert.throws(() => upsertPriority('fixture', { match: { route: '/x' }, weight: 1, source: 'cli' }), /cannot read overlay\.json/);
    const r = await cli(home, ['set', '--target=fixture', '--route=/x', '--weight=1', '--json']);
    assert.notEqual(r.code, 0);
    assert.equal(r.json?.ok, false);
  } finally {
    chmodSync(overlayFile(home), 0o600);
  }
  assert.equal(readFileSync(overlayFile(home), 'utf8'), text, 'accepted flows and statuses untouched');
  assert.equal(readOverlay('fixture')?.acceptedFlows[0].id, o.acceptedFlows[0].id);
  // A directory where overlay.json should be is not "no overlay" either.
  const h2 = freshHome();
  mkdirSync(overlayFile(h2), { recursive: true });
  assert.throws(() => readOverlay('fixture'), /cannot read overlay\.json/);
  assert.throws(() => upsertPriority('fixture', { match: { route: '/x' }, weight: 1, source: 'cli' }), /cannot read overlay\.json/);
});

test('a read that keeps losing the race to a writer\'s rename is OverlayBusyError, and the crawler logs "overlay busy: kept previous rules"', () => {
  const home = freshHome();
  upsertPriority('fixture', { match: { route: '/about*' }, weight: 10, source: 'cli' });
  const file = overlayFile(home);
  const text = readFileSync(file, 'utf8');
  const orig = fs.openSync;
  // Every open of overlay.json is followed by a writer's atomic replace, before openIn checks the descriptor.
  fs.openSync = ((p: fs.PathLike, ...rest: unknown[]) => {
    const fd = (orig as (...a: unknown[]) => number)(p, ...rest);
    if (String(p) === file) {
      writeFileSync(`${file}.swap`, text);
      renameSync(`${file}.swap`, file);
    }
    return fd;
  }) as typeof fs.openSync;
  syncBuiltinESMExports();
  const logs: string[] = [];
  try {
    assert.throws(() => readOverlay('fixture'), OverlayBusyError);
    // The crawler reads the overlay in its constructor (no browser yet).
    new Crawler({ config: cfgFor(tmp('busy')), viewport: 'desktop', log: (m) => logs.push(m) });
  } finally {
    fs.openSync = orig;
    syncBuiltinESMExports();
  }
  assert.deepEqual(logs.filter((m) => m.startsWith('overlay')), ['overlay busy: kept previous rules']);
  assert.equal(readOverlay('fixture')?.priorities.length, 1, 'readable again once the writes stop');
});

// ---------- crawls ----------

function cfgFor(outDir: string, over: Record<string, unknown> = {}): CrawlConfig {
  return buildConfig({
    target: 'fixture',
    startUrl: fx.url,
    budget: { maxStates: 30, maxDepth: 4, timeLimitSec: 300, perRouteCap: 6, maxActionsPerState: 40, maxSelectOptions: 2 },
    politeness: { actionDelayMs: 250, settleTimeoutMs: 1500, navigationTimeoutMs: 10000, maxLoadAvg: 0, loadWaitSec: 1 },
    outDir,
    ...over,
  });
}

interface Recorded { graph: Graph; runDir: string; logs: string[]; explore: string[]; checkpoints: CheckpointV2[] }

const readCp = (runDir: string): CheckpointV2 => JSON.parse(readFileSync(join(runDir, 'checkpoint.json'), 'utf8')) as CheckpointV2;

/** Runs one crawl, recording the explore order and checkpoint.json as each explore began. */
async function recordCrawl(config: CrawlConfig, over: Partial<CrawlOptions> & { onExplore?: (n: number, rec: Recorded) => void; stopAfterExplores?: number } = {}): Promise<Recorded> {
  const rec: Recorded = { graph: undefined as unknown as Graph, runDir: over.resumeDir ?? '', logs: [], explore: [], checkpoints: [] };
  const c: Crawler = new Crawler({
    config, viewport: 'desktop', ...over,
    onRunDir: (_id, dir) => { rec.runDir = dir; },
    log: (m) => {
      rec.logs.push(m);
      const x = /^explore (\S+) /.exec(m);
      if (!x) return;
      rec.explore.push(x[1]);
      rec.checkpoints.push(readCp(rec.runDir));
      over.onExplore?.(rec.explore.length, rec);
      if (over.stopAfterExplores === rec.explore.length) c.requestStop();
    },
  });
  rec.graph = (await c.run()).graph;
  return rec;
}

const gitStatus = (): string => spawnSync('git', ['status', '--porcelain'], { cwd: REPO, encoding: 'utf8' }).stdout;

test('AC6: with no overlay the order is the BFS golden and overlayHash null; two crawls with the same overlay from the start explore identically', async () => {
  freshHome();
  const none = await recordCrawl(cfgFor(tmp('none')));
  assert.equal(none.graph.snapshot.status, 'complete');
  assert.deepEqual(none.explore, GOLDEN.explore, 'pre-story order');
  assert.deepEqual(none.graph.states.map((s) => s.id), GOLDEN.discovery);
  assert.equal(readCp(none.runDir).overlayHash, null);
  assert.ok(none.checkpoints.every((cp) => cp.overlayHash === null));
  assert.ok(!none.logs.some((m) => m.startsWith('overlay')), 'no overlay lines');

  const runs: Recorded[] = [];
  for (const name of ['same-a', 'same-b']) {
    freshHome();
    upsertPriority('fixture', { match: { route: '/pricing*' }, weight: 5, source: 'cli' }, '2026-11-23T00:00:00.000Z');
    upsertPriority('fixture', { match: { route: '/about*' }, weight: -3, source: 'ui' }, '2026-11-23T00:00:00.000Z');
    const h = overlayHash(readOverlay('fixture'));
    assert.ok(h !== null);
    const r = await recordCrawl(cfgFor(tmp(name)));
    assert.equal(r.graph.snapshot.status, 'complete');
    assert.ok(r.checkpoints.every((cp) => cp.overlayHash === h), 'every checkpoint records the overlay it ran under');
    assert.ok(!r.logs.some((m) => m.startsWith('overlay changed')), 'an unchanged overlay never re-scores');
    runs.push(r);
  }
  assert.equal(runs[0].checkpoints[0].overlayHash, runs[1].checkpoints[0].overlayHash, 'same contents, same hash');
  assert.deepEqual(runs[0].explore, runs[1].explore, 'explore order (R2)');
  assert.deepEqual(runs[0].graph.states.map((s) => s.id), runs[1].graph.states.map((s) => s.id), 'discovery order');
  assert.notDeepEqual(runs[0].explore, GOLDEN.explore, 'the overlay changed the order');
  // The overlay's rules are the frontier's user part: a /pricing entry carries +5.
  const routeOf = (id: string): string => runs[0].graph.states.find((s) => s.id === id)!.route;
  const pricing = runs[0].checkpoints.flatMap((cp) => cp.frontier.entries).find((e) => routeOf(e.stateId).startsWith('/pricing'));
  assert.equal(pricing?.parts.user, 5);
});

test('AC5 + AC9 + [SEC MOD-9]: a priority written mid-crawl re-scores at the next checkpoint; an invalid overlay is ignored; safety holds; the repo is untouched', async () => {
  const home = freshHome();
  const gitBefore = gitStatus();
  fx.hits.length = 0;
  let pick: { route: string; expected: FrontierEntry; earlier: FrontierEntry[] } | null = null;
  let hashAfter: string | null = null;
  const r = await recordCrawl(cfgFor(tmp('mid')), {
    onExplore: (n, rec) => {
      const cp = rec.checkpoints[n - 1];
      const routeOf = (e: FrontierEntry): string => cp.graph.states.find((s) => s.id === e.stateId)!.route;
      if (n === 4) {
        // 3 states explored; the head is the 4th, being explored now. R: the route of the last queued
        // entry (lowest priority, highest seq) whose route is neither the head's nor the next entry's.
        const [head, ...queued] = cp.frontier.entries;
        const cand = [...queued].reverse().find((e) => routeOf(e) !== routeOf(head) && routeOf(e) !== routeOf(queued[0]));
        assert.ok(cand, 'a queued route behind the head');
        const route = routeOf(cand);
        const ofR = queued.filter((e) => routeOf(e) === route).sort((a, b) => a.seq - b.seq);
        const expected = ofR[0];
        const earlier = queued.filter((e) => e.seq < expected.seq);
        assert.ok(earlier.length > 0, 'entries queued before R');
        assert.ok(cp.frontier.entries.indexOf(expected) > 1, 'lower priority in the current checkpoint');
        pick = { route, expected, earlier };
        assert.equal(cp.overlayHash, null);
        upsertPriority('fixture', { match: { route }, weight: 50, source: 'cli' });
        hashAfter = overlayHash(readOverlay('fixture'));
      }
      if (n === 5) {
        // The checkpoint written after the 4th explore re-read the overlay.
        assert.equal(cp.overlayHash, hashAfter, 'CheckpointV2.overlayHash = overlayHash(file)');
        assert.equal(rec.explore[4], pick!.expected.stateId, "the next popped state is R's lowest-seq entry");
        assert.equal(cp.frontier.entries[0].stateId, pick!.expected.stateId);
        assert.equal(cp.frontier.entries[0].seq, pick!.expected.seq, 'seq never changes');
        assert.equal(cp.frontier.entries[0].parts.user, 50);
        const stillQueued = cp.frontier.entries.filter((e) => pick!.earlier.some((x) => x.stateId === e.stateId));
        assert.ok(stillQueued.length > 0 && stillQueued.every((e) => e.seq < pick!.expected.seq), 'ahead of entries queued before it');
      }
      if (n === 6) {
        // A hand-edited overlay with a { re } matcher (SEC MOD-9): ignored, the crawl keeps its rules.
        const o = readOverlay('fixture')!;
        const bad = { ...o, priorities: [...o.priorities, { id: 'p-00000000', match: { route: { re: '^/' } }, weight: 1, source: 'cli', at: o.updatedAt }] };
        writePrivateAtomic(join(home, 'targets', 'fixture', 'overlay.json'), JSON.stringify(bad));
      }
    },
  });
  assert.equal(r.graph.snapshot.status, 'complete');
  assert.ok(pick !== null && hashAfter !== null);
  const rescored = r.logs.filter((m) => m.startsWith('overlay changed: rescored'));
  assert.equal(rescored.length, 1, rescored.join('\n'));
  assert.match(rescored[0], /^overlay changed: rescored \d+ entries \(overlayHash none -> [0-9a-f]{12}\)$/);
  assert.equal(r.logs.filter((m) => m.startsWith('overlay invalid: ignored')).length, 1, 'logged once, not at every checkpoint');
  assert.equal(readCp(r.runDir).overlayHash, hashAfter, 'the invalid file left the last valid overlay in force');
  // Crawl safety (crawler.test.ts lines 47-54 hold under a mid-run re-score).
  const paths = fx.hits.map((h) => h.path);
  for (const p of ['/deleted', '/signup-done', '/checkout']) assert.ok(!paths.includes(p), `${p} was requested`);
  assert.ok(fx.hits.every((h) => h.method === 'GET'), 'only GET requests reached the server');
  const blocked = r.graph.edges.filter((e) => !e.activated && e.risk);
  for (const n of ['Delete everything', 'Partner site', 'Get started', 'Checkout']) assert.ok(blocked.some((e) => e.label.includes(n)), n);
  assert.ok(blocked.every((e) => e.to === null), 'never pressed');
  // The overlay lives under ARIADNE_HOME (under the host root), never in the repo.
  assert.ok(underRoot(home) && existsSync(join(home, 'targets', 'fixture', 'overlay.json')));
  assert.equal(gitStatus(), gitBefore, 'git status is unchanged');
});

test('resume: an overlay changed between sessions re-scores the restored frontier once; the next session under it is quiet', async () => {
  freshHome();
  const out = tmp('resume');
  const cfg = cfgFor(out, { budget: { maxStates: 10, maxDepth: 4, timeLimitSec: 300, perRouteCap: 6, maxActionsPerState: 40, maxSelectOptions: 2 } });
  const r1 = await recordCrawl(cfg, { stopAfterExplores: 2 });
  assert.equal(r1.graph.snapshot.status, 'interrupted');
  assert.equal(readCp(r1.runDir).overlayHash, null);
  upsertPriority('fixture', { match: { route: '/pricing*' }, weight: 5, source: 'cli' });
  const h = overlayHash(readOverlay('fixture'));
  const r2 = await recordCrawl(cfg, { resumeDir: r1.runDir, stopAfterExplores: 1 });
  const lines = r2.logs.filter((m) => m.startsWith('overlay changed'));
  assert.equal(lines.length, 1, lines.join('\n'));
  assert.match(lines[0], /^overlay changed since checkpoint: rescored \d+ entries \(overlayHash none -> [0-9a-f]{12}\)$/);
  assert.ok(!r2.logs.some((m) => m.startsWith('warning: config changed since checkpoint')), 'the overlay is not part of configHash');
  assert.equal(readCp(r2.runDir).overlayHash, h);
  const r3 = await recordCrawl(cfg, { resumeDir: r1.runDir });
  assert.ok(!r3.logs.some((m) => m.startsWith('overlay changed')), 'same overlay: quiet');
  assert.equal(r3.graph.snapshot.status, 'budget-exhausted', 'finished on maxStates 10');
  assert.equal(readCp(r3.runDir).overlayHash, h);
});

test('a cut-short head stays at the head through an overlay re-score: at the checkpoint that cuts it short and on resume', async () => {
  freshHome();
  const cfg = cfgFor(tmp('cut'));
  let head: string | null = null;
  let boost: string | null = null;
  let stopped = false;
  // eslint-disable-next-line prefer-const
  let c: Crawler;
  const logs: string[] = [];
  let runDir = '';
  let explores = 0;
  c = new Crawler({
    config: cfg, viewport: 'desktop', onRunDir: (_id, d) => { runDir = d; },
    log: (m) => {
      logs.push(m);
      if (/^explore /.test(m) && ++explores === 4) {
        // The 4th explore (the start page again, 15 controls, so a stop cuts it short): its state is the
        // head; R is a queued route behind it.
        const cp = readCp(runDir);
        const routeOf = (e: FrontierEntry): string => cp.graph.states.find((s) => s.id === e.stateId)!.route;
        const [h, ...queued] = cp.frontier.entries;
        head = h.stateId;
        boost = routeOf([...queued].reverse().find((e) => routeOf(e) !== routeOf(h))!);
      }
      // The first state the 4th explore queues: stop (cut short) and change the overlay before the checkpoint.
      if (explores === 4 && !stopped && m.startsWith('  + state ')) {
        stopped = true;
        upsertPriority('fixture', { match: { route: boost! }, weight: 50, source: 'cli' });
        c.requestStop();
      }
    },
  });
  const r1 = await c.run();
  assert.equal(r1.graph.snapshot.status, 'interrupted');
  assert.ok(logs.some((m) => m.startsWith('overlay changed: rescored')), 'the cut-short checkpoint re-scored');
  const cp1 = readCp(runDir);
  assert.equal(cp1.overlayHash, overlayHash(readOverlay('fixture')));
  assert.equal(r1.graph.states.find((s) => s.id === head)?.explored, false, 'its explore was cut short');
  assert.equal(cp1.frontier.entries[0].stateId, head, 'still at the head after the re-score');
  assert.ok(r1.graph.states.some((s) => s.parent === head), 'it had queued states');
  assert.ok(cp1.frontier.entries.slice(1).some((e) => e.parts.user === 50), 'the boosted entries are queued behind it');
  // Change the overlay again between sessions: the resume re-scores and the head is still explored first.
  upsertPriority('fixture', { match: { route: boost! }, weight: 60, source: 'ui' });
  const r2 = await recordCrawl(cfg, { resumeDir: runDir, stopAfterExplores: 1 });
  assert.ok(r2.logs.some((m) => m.startsWith('overlay changed since checkpoint: rescored')), r2.logs.join('\n'));
  assert.equal(r2.explore[0], head, 'the cut-short state is explored first');
  const cp2 = readCp(runDir);
  assert.equal(cp2.overlayHash, overlayHash(readOverlay('fixture')));
  assert.ok(cp2.frontier.entries.some((e) => e.parts.user === 60), 'the new weight was applied');
});

test("flows mode: the overlay's accepted flows join the walked flows, from the start and mid-crawl", async () => {
  // From the start: no measure config, one accepted flow to /pricing.
  freshHome();
  const accepted = (id: string, route: string): Overlay['acceptedFlows'][number] => ({ id, name: id, to: { route }, fromSuggestion: null, priority: null, acceptedAt: '2026-11-23T00:00:00.000Z' });
  const put = (flows: Overlay['acceptedFlows']): void => withOverlayLock('fixture', () => writeOverlay({ overlayVersion: 1, target: 'fixture', updatedAt: '', priorities: [], acceptedFlows: flows, suggestionStatus: {} }));
  put([accepted('pricing-o', '/pricing')]);
  const a = await recordCrawl(cfgFor(tmp('flows-a')), { mode: 'flows' });
  assert.equal(a.graph.snapshot.status, 'complete');
  const wa = JSON.parse(readFileSync(join(a.runDir, 'walkthroughs.json'), 'utf8')) as WalkthroughsFile;
  assert.deepEqual(wa.walkthroughs.map((w) => [w.flowId, w.status]), [['pricing-o', 'reached']]);
  assert.equal(a.graph.states.find((s) => s.id === wa.walkthroughs[0].reachedState)?.route, '/pricing');

  // Mid-crawl: no flows at the start (flows mode orders like bounded); after the 2nd explore an
  // accepted flow to /about joins and is reached, which ends the crawl.
  freshHome();
  const b = await recordCrawl(cfgFor(tmp('flows-b')), { mode: 'flows', onExplore: (n) => { if (n === 2) put([accepted('about-o', '/about')]); } });
  assert.ok(b.logs.some((m) => /walkthroughs: accepted flow about-o joined from the overlay/.test(m)), b.logs.join('\n'));
  const wb = JSON.parse(readFileSync(join(b.runDir, 'walkthroughs.json'), 'utf8')) as WalkthroughsFile;
  assert.deepEqual(wb.walkthroughs.map((w) => [w.flowId, w.status]), [['about-o', 'reached']]);
  assert.equal(b.graph.snapshot.status, 'complete');
  assert.ok(b.explore.length < GOLDEN.explore.length, 'the crawl ended when the joined flow was reached');
});
