// measure-crawl-set-input: `ariadne measure <crawl-set>` measures every crawled member and writes
// runs/sets/<setId>/scores-set.json (C2 SetScoresFile) with member hashes and the same-route index.
// Specs: .pHive/epics/ui-complexity-scoring/specs/measure-crawl-set-input.feature.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildConfig } from '../src/config.ts';
import type { CrawlSetManifest } from '../src/crawl/crawl-set-types.ts';
import { runCrawlSet } from '../src/crawl/crawl-set.ts';
import { acquireLock } from '../src/lock.ts';
import { crawlSetRefFor, measureSet } from '../src/measure/index.ts';
import { overlayHash, readOverlay, withOverlayLock, writeOverlay } from '../src/crawl/overlay.ts';
import { buildSameRoute, sameRouteKey } from '../src/measure/same-route.ts';
import { setScoresFileError, type ScoresFile, type SetScoresFile } from '../src/measure/scores.ts';
import type { Graph, State, ViewportClass } from '../src/model.ts';
import { writeGraphJson } from '../src/store.ts';
import { startFixture, type Fixture } from './fixtures/server.ts';
import { sampleGraph } from './helpers.ts';
import { importsOf, walkImports } from './import-walk.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = (...parts: string[]): string => join(REPO, 'src', ...parts);

const made: string[] = [];
function tmp(prefix: string): string {
  const d = mkdtempSync(join(tmpdir(), `ariadne-mset-${prefix}-`));
  made.push(d);
  return d;
}
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

const sha256 = (b: string | Uint8Array): string => createHash('sha256').update(b).digest('hex');
const SET_ID = 'fixture-signed-out-set-20261122T000000Z';

// ---------- hand-built sets ----------

type StateSpec = { id: string; route: string; dialogs?: string[]; selectedTabs?: string[] };
interface MemberSpec { name: string; cls: ViewportClass; width: number; height: number; states: StateSpec[]; pending?: boolean }
const snapFor = (name: string): string => `fixture-signed-out-${name}-20261122T000000Z`;
const hex = (n: number): string => n.toString(16).padStart(16, '0');

/** A v2 graph for one member: sampleGraph's first state as the template for every state. */
function memberGraph(m: MemberSpec): Graph {
  const g = sampleGraph();
  const tpl = g.states[0];
  g.snapshot = { ...g.snapshot, id: snapFor(m.name), target: 'fixture', crawlSet: SET_ID,
    viewport: { name: m.name, width: m.width, height: m.height, class: m.cls } };
  g.states = m.states.map((s, i): State => ({
    ...tpl, id: s.id, route: s.route, url: `https://x.test${s.route}`, dialogs: s.dialogs ?? [], selectedTabs: s.selectedTabs ?? [],
    parent: i === 0 ? null : m.states[0].id, depth: i === 0 ? 0 : 1,
  }));
  g.edges = [];
  return g;
}

const DESKTOP_HOME_2 = 'ff00000000000001';
const DESKTOP_HOME_1 = '0a00000000000001';
const DEFAULT_MEMBERS: MemberSpec[] = [
  { name: 'desktop', cls: 'desktop', width: 1440, height: 900, states: [
    { id: DESKTOP_HOME_2, route: '/' },                                   // graph order: ff… before 0a…
    { id: DESKTOP_HOME_1, route: '/' },
    { id: hex(0xd1), route: '/pricing', selectedTabs: ['Yearly'] },
  ] },
  { name: 'tablet', cls: 'tablet', width: 820, height: 1180, states: [
    { id: hex(0x71), route: '/' },
    { id: hex(0x72), route: '/pricing', selectedTabs: ['Monthly'] },
  ] },
  { name: 'mobile', cls: 'mobile', width: 390, height: 844, states: [
    { id: hex(0x31), route: '/' },
    { id: hex(0x32), route: '/pricing', selectedTabs: ['Yearly'] },
    { id: hex(0x33), route: '/pricing', dialogs: ['Menu', 'Account'], selectedTabs: ['Yearly'] },
  ] },
];

/** Writes the members' graph.json files (writeGraphJson) and set.json under a fresh runs root. */
function handSet(members: MemberSpec[] = DEFAULT_MEMBERS): { root: string; setDir: string; members: MemberSpec[] } {
  const root = join(tmp('runs'), 'runs');
  for (const m of members) {
    if (m.pending) continue;
    mkdirSync(join(root, snapFor(m.name)), { recursive: true });
    writeGraphJson(memberGraph(m), join(root, snapFor(m.name), 'graph.json'));
  }
  const manifest: CrawlSetManifest = {
    setVersion: 1, id: SET_ID, target: 'fixture', role: 'signed-out', mode: 'bounded', configPath: '', configHash: 'c'.repeat(64),
    createdAt: '2026-11-22T00:00:00.000Z',
    viewports: members.map((m) => ({ name: m.name, width: m.width, height: m.height, class: m.cls, source: 'preset' as const })),
    // runDir points nowhere: readers build <runs root>/<snapshotId> and ignore it.
    members: members.map((m) => m.pending
      ? { viewportName: m.name, snapshotId: null, runDir: null, status: 'pending' as const }
      : { viewportName: m.name, snapshotId: snapFor(m.name), runDir: '/nonexistent/elsewhere', status: 'complete' as const }),
    status: members.some((m) => m.pending) ? 'unfinished' : 'complete',
    breakpoints: null,
  };
  const setDir = join(root, 'sets', SET_ID);
  mkdirSync(setDir, { recursive: true });
  writeFileSync(join(setDir, 'set.json'), JSON.stringify(manifest, null, 2));
  return { root, setDir, members };
}

interface Cli { status: number | null; stdout: string; stderr: string }
function cli(args: string[], env: Record<string, string> = {}): Cli {
  const r = spawnSync(process.execPath, ['--import', 'tsx', src('cli.ts'), 'measure', ...args], {
    cwd: REPO, env: { ...process.env, ...env }, encoding: 'utf8', timeout: 60_000,
  });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

const readSetFile = (setDir: string): SetScoresFile => JSON.parse(readFileSync(join(setDir, 'scores-set.json'), 'utf8'));
const readScores = (runDir: string): ScoresFile => JSON.parse(readFileSync(join(runDir, 'scores.json'), 'utf8'));
const withoutMeasuredAt = <T extends { measuredAt: string }>(v: T): Omit<T, 'measuredAt'> => {
  const { measuredAt: _m, ...rest } = v;
  return rest;
};
function allKeys(v: unknown, out: string[] = []): string[] {
  if (Array.isArray(v)) for (const x of v) allKeys(x, out);
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { out.push(k); allKeys(x, out); }
  return out;
}

// ---------- compile-time contract check (npm run typecheck) ----------
const SET_SCORES_KEYS: Record<keyof SetScoresFile, true> = {
  scoresVersion: true, setId: true, measuredAt: true, members: true, sameRoute: true, featureCompleteness: true,
};
const SET_MEMBER_KEYS: Record<keyof SetScoresFile['members'][number], true> = {
  snapshotId: true, viewportName: true, viewportClass: true, scoresHash: true, graphHash: true,
};

// ---------- AC1: set by path, hashes ----------

test('AC1: `measure <runsRoot>/sets/<setId>` measures every member and writes scores-set.json with file hashes', () => {
  const { root, setDir, members } = handSet();
  const before = Date.now();
  const r = cli([setDir]);
  assert.equal(r.status, 0, r.stderr);
  for (const m of members) {
    assert.ok(existsSync(join(root, snapFor(m.name), 'scores.json')), m.name);
    assert.ok(existsSync(join(root, snapFor(m.name), 'scores.sqlite')), m.name);
  }
  const path = join(setDir, 'scores-set.json');
  assert.equal(statSync(path).mode & 0o777, 0o600);
  const f = readSetFile(setDir);
  assert.deepEqual(Object.keys(f).sort(), Object.keys(SET_SCORES_KEYS).sort());
  assert.equal(f.scoresVersion, 1);
  assert.equal(f.setId, SET_ID);
  assert.match(f.measuredAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  assert.ok(Date.parse(f.measuredAt) >= before - 1000 && Date.parse(f.measuredAt) <= Date.now());
  assert.equal(f.members.length, 3);
  for (const [i, m] of members.entries()) {
    const mem = f.members[i];
    assert.deepEqual(Object.keys(mem).sort(), Object.keys(SET_MEMBER_KEYS).sort());
    const runDir = join(root, snapFor(m.name));
    assert.deepEqual(mem, {
      snapshotId: snapFor(m.name), viewportName: m.name, viewportClass: m.cls,
      scoresHash: sha256(readFileSync(join(runDir, 'scores.json'))),
      graphHash: sha256(readFileSync(join(runDir, 'graph.json'))),
    });
    // One measuredAt for the whole run, members included.
    assert.equal(readScores(runDir).measuredAt, f.measuredAt);
  }
  assert.deepEqual(f.featureCompleteness, {});
  assert.equal(setScoresFileError(f), null);
  // Raw only: no curves name and no scores anywhere.
  const keys = allKeys(f);
  for (const banned of ['curves', 'curvesVersion', 'score', 'scores', 'leaves']) assert.ok(!keys.includes(banned), banned);
  assert.match(r.stdout, new RegExp(`set ${SET_ID}: 3 of 3 members measured`));
});

// ---------- AC2: set by bare id ----------

test('AC2: `measure <setId>` resolves the set under the runs root; output equals the by-path output apart from measuredAt', () => {
  const { root, setDir, members } = handSet();
  assert.equal(cli([setDir]).status, 0);
  const byPath = readSetFile(setDir);
  const byPathScores = members.map((m) => readScores(join(root, snapFor(m.name))));

  const r = cli([SET_ID], { ARIADNE_RUNS: root }); // cwd is the repo, not the runs root
  assert.equal(r.status, 0, r.stderr);
  const byId = readSetFile(setDir);
  assert.notEqual(byId.measuredAt, byPath.measuredAt);
  // Each member scores.json is identical apart from measuredAt ...
  members.forEach((m, i) => assert.deepEqual(withoutMeasuredAt(readScores(join(root, snapFor(m.name)))), withoutMeasuredAt(byPathScores[i])));
  // ... so scoresHash moves only with the member's measuredAt, and is still the hash of the bytes.
  const hashless = (f: SetScoresFile) => ({ ...withoutMeasuredAt(f), members: f.members.map(({ scoresHash: _h, ...rest }) => rest) });
  assert.deepEqual(hashless(byId), hashless(byPath));
  for (const mem of byId.members) assert.equal(mem.scoresHash, sha256(readFileSync(join(root, mem.snapshotId, 'scores.json'))));
});

test('AC2: by path and by id with the same clock give byte-identical scores-set.json', () => {
  const { root, setDir } = handSet();
  const now = new Date('2026-11-22T12:00:00.000Z');
  const viaPath = crawlSetRefFor(setDir, '/srv/ariadne/nowhere');
  assert.deepEqual(viaPath, { root, setId: SET_ID });
  measureSet(viaPath!, { now });
  const a = readFileSync(join(setDir, 'scores-set.json'));
  const viaId = crawlSetRefFor(SET_ID, root);
  assert.deepEqual(viaId, { root, setId: SET_ID });
  measureSet(viaId!, { now });
  assert.ok(a.equals(readFileSync(join(setDir, 'scores-set.json'))));
});

// ---------- AC3: same-route key ----------

test('AC3: sameRoute maps /pricing||Yearly to the desktop and mobile states, no tablet; two matches in one member are sorted', () => {
  const { setDir } = handSet();
  assert.equal(cli([setDir]).status, 0);
  const { sameRoute } = readSetFile(setDir);
  assert.deepEqual(sameRoute['/pricing||Yearly'], { [snapFor('desktop')]: [hex(0xd1)], [snapFor('mobile')]: [hex(0x32)] });
  assert.ok(!(snapFor('tablet') in sameRoute['/pricing||Yearly']));
  assert.deepEqual(sameRoute['/pricing||Monthly'], { [snapFor('tablet')]: [hex(0x72)] });
  assert.deepEqual(sameRoute['/pricing|Account,Menu|Yearly'], { [snapFor('mobile')]: [hex(0x33)] });
  assert.deepEqual(sameRoute['/||'], {
    [snapFor('desktop')]: [DESKTOP_HOME_1, DESKTOP_HOME_2],       // sorted, not graph order
    [snapFor('mobile')]: [hex(0x31)],
    [snapFor('tablet')]: [hex(0x71)],
  });
  // Keys in code-unit order.
  assert.deepEqual(Object.keys(sameRoute), ['/pricing|Account,Menu|Yearly', '/pricing||Monthly', '/pricing||Yearly', '/||']);
});

test('AC3: the key is route|sorted dialogs|sorted tabs, independent of list order', () => {
  assert.equal(sameRouteKey({ route: '/x', dialogs: ['B', 'A'], selectedTabs: ['T2', 'T1'] }), '/x|A,B|T1,T2');
  assert.equal(sameRouteKey({ route: '/x', dialogs: ['A', 'B'], selectedTabs: ['T1', 'T2'] }), '/x|A,B|T1,T2');
  assert.equal(sameRouteKey({ route: '/pricing', dialogs: [], selectedTabs: ['Yearly'] }), '/pricing||Yearly');
  const input = { route: '/x', dialogs: ['B', 'A'], selectedTabs: [] };
  sameRouteKey(input);
  assert.deepEqual(input.dialogs, ['B', 'A'], 'the state is not mutated');
  const idx = buildSameRoute([
    { snapshotId: 's2', states: [{ id: 'b', route: '/', dialogs: [], selectedTabs: [] }, { id: 'a', route: '/', dialogs: [], selectedTabs: [] }] },
    { snapshotId: 's1', states: [{ id: 'c', route: '/', dialogs: [], selectedTabs: [] }] },
  ]);
  assert.deepEqual(JSON.stringify(idx), JSON.stringify({ '/||': { s1: ['c'], s2: ['a', 'b'] } }));
  assert.deepEqual(buildSameRoute([]), {});
});

test('AC3: src/measure/same-route.ts is pure: type-only imports, nothing else reached', () => {
  const file = src('measure', 'same-route.ts');
  const imports = readFileSync(file, 'utf8').split('\n').filter((l) => /^import\b/.test(l));
  assert.ok(imports.length > 0 && imports.every((l) => /^import type \{[^}]*\} from '\.\.?\/[a-z/-]+\.ts';$/.test(l)), imports.join('\n'));
  assert.deepEqual(importsOf(file).specifiers.sort(), ['../model.ts', './scores.ts']);
});

// ---------- AC4: pending member ----------

test('AC4: a pending member (runDir null) is skipped with a log line; the others are measured; exit 0', () => {
  const members = DEFAULT_MEMBERS.map((m) => (m.name === 'tablet' ? { ...m, pending: true } : m));
  const { root, setDir } = handSet(members);
  const r = cli([setDir]);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stderr.split('\n').includes('skipped tablet: not crawled'), r.stderr);
  assert.ok(existsSync(join(root, snapFor('desktop'), 'scores.json')));
  assert.ok(existsSync(join(root, snapFor('mobile'), 'scores.json')));
  const f = readSetFile(setDir);
  assert.deepEqual(f.members.map((m) => m.viewportName), ['desktop', 'mobile']);
  for (const bySnap of Object.values(f.sameRoute)) assert.ok(!(snapFor('tablet') in bySnap));
  assert.equal(setScoresFileError(f), null);
  // --json reports the skip too, and stdout stays one envelope.
  const j = cli([setDir, '--json']);
  assert.equal(j.status, 0, j.stderr);
  assert.equal(j.stdout.trim().split('\n').length, 1);
  assert.deepEqual(JSON.parse(j.stdout).data.skipped, [{ viewportName: 'tablet', reason: 'not crawled' }]);
});

// ---------- every other skip path ----------

/** Rewrites set.json in `setDir` with `edit` applied. */
function editManifest(setDir: string, edit: (m: CrawlSetManifest) => void): void {
  const m = JSON.parse(readFileSync(join(setDir, 'set.json'), 'utf8')) as CrawlSetManifest;
  edit(m);
  writeFileSync(join(setDir, 'set.json'), JSON.stringify(m, null, 2));
}
/** measureSet in-process; returns the skip log lines and the set file. */
function measureLogged(root: string): { logs: string[]; file: SetScoresFile } {
  const all: string[] = [];
  const r = measureSet({ root, setId: SET_ID }, { log: (l) => all.push(l) });
  // coverage-flags: the log also gets one features.json notice per measured member (these hand-built
  // members have none); only the skip lines are checked here.
  const logs = all.filter((l) => l.startsWith('skipped '));
  assert.equal(all.length - logs.length, r.runs.length, all.join('\n'));
  assert.deepEqual(r.skipped.map((x) => `skipped ${x.viewportName}: ${x.reason}`), logs);
  assert.equal(setScoresFileError(r.file), null);
  return { logs, file: r.file };
}

test('skip: a member run directory that is a symlink out of the runs root', () => {
  const { root, setDir } = handSet();
  const outside = join(tmp('outside'), 'snap');
  renameSync(join(root, snapFor('tablet')), outside);
  symlinkSync(outside, join(root, snapFor('tablet')));
  const { logs, file } = measureLogged(root);
  assert.deepEqual(logs, [`skipped tablet: snapshot ${snapFor('tablet')} resolves outside the runs root`]);
  assert.deepEqual(file.members.map((m) => m.viewportName), ['desktop', 'mobile']);
  assert.ok(!existsSync(join(outside, 'scores.json')), 'nothing is written outside the runs root');
  // The CLI logs it on stderr and still exits 0.
  const r = cli([setDir]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /^skipped tablet: .* resolves outside the runs root$/m);
});

test('skip: a snapshot id listed twice is measured once', () => {
  const { root, setDir } = handSet();
  editManifest(setDir, (m) => { m.members[1].snapshotId = snapFor('desktop'); });
  const { logs, file } = measureLogged(root);
  assert.deepEqual(logs, [`skipped tablet: snapshot ${snapFor('desktop')} is already listed for another viewport`]);
  assert.deepEqual(file.members.map((m) => [m.viewportName, m.snapshotId]), [['desktop', snapFor('desktop')], ['mobile', snapFor('mobile')]]);
});

test('skip: a member run directory that is a symlink inside the runs root (an alias of another member)', () => {
  const { root, setDir } = handSet();
  symlinkSync(join(root, snapFor('desktop')), join(root, 'link-a'));
  editManifest(setDir, (m) => { m.members[1].snapshotId = 'link-a'; });
  const { logs, file } = measureLogged(root);
  assert.deepEqual(logs, ['skipped tablet: snapshot link-a: its run directory is a symlink']);
  assert.deepEqual(file.members.map((m) => m.snapshotId), [snapFor('desktop'), snapFor('mobile')]);
  for (const bySnap of Object.values(file.sameRoute)) assert.ok(!('link-a' in bySnap));
});

test('skip: graph.json reached through a symlink inside the member directory', () => {
  const { root } = handSet();
  const real = join(root, snapFor('tablet'), 'real-graph.json');
  renameSync(join(root, snapFor('tablet'), 'graph.json'), real);
  symlinkSync(real, join(root, snapFor('tablet'), 'graph.json'));
  const { logs } = measureLogged(root);
  assert.deepEqual(logs, [`skipped tablet: snapshot ${snapFor('tablet')}: graph.json is reached through a symlink`]);
});

test('skip: a graph.json whose snapshot id does not match the member, or that belongs to another set', () => {
  const { root } = handSet();
  // A copy of the desktop run under the tablet's name: its graph says it is the desktop snapshot.
  rmSync(join(root, snapFor('tablet')), { recursive: true });
  cpSync(join(root, snapFor('desktop')), join(root, snapFor('tablet')), { recursive: true });
  // The mobile graph belongs to another crawl set.
  const mobile = JSON.parse(readFileSync(join(root, snapFor('mobile'), 'graph.json'), 'utf8')) as Graph;
  mobile.snapshot.crawlSet = 'fixture-signed-out-set-20260101T000000Z';
  writeGraphJson(mobile, join(root, snapFor('mobile'), 'graph.json'));
  const { logs, file } = measureLogged(root);
  assert.deepEqual(logs, [
    `skipped tablet: graph.json in ${snapFor('tablet')} is snapshot ${JSON.stringify(snapFor('desktop'))}`,
    `skipped mobile: snapshot ${snapFor('mobile')} belongs to crawl set "fixture-signed-out-set-20260101T000000Z"`,
  ]);
  assert.deepEqual(file.members.map((m) => m.viewportName), ['desktop']);
  assert.ok(!existsSync(join(root, snapFor('tablet'), 'scores.json')) && !existsSync(join(root, snapFor('mobile'), 'scores.json')));
});

test('a set directory that is a symlink out of the runs root is not-found, not internal', () => {
  const { root, setDir } = handSet();
  const outside = join(tmp('outside-set'), SET_ID);
  renameSync(setDir, outside);
  symlinkSync(outside, setDir);
  assert.throws(() => measureSet({ root, setId: SET_ID }), (e: unknown) => (e as { code?: string }).code === 'not-found');
  const r = cli([SET_ID, '--json'], { ARIADNE_RUNS: root });
  assert.notEqual(r.status, 0);
  assert.equal(JSON.parse(r.stdout).error.code, 'not-found');
  assert.ok(!existsSync(join(outside, 'scores-set.json')));
});

test('a crawled member with no graph.json yet is skipped, not fatal', () => {
  const { root, setDir } = handSet();
  rmSync(join(root, snapFor('mobile'), 'graph.json'));
  writeFileSync(join(root, snapFor('mobile'), 'checkpoint.json'), '{}');
  const r = cli([setDir]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /^skipped mobile: no graph\.json yet \(complete\)$/m);
  assert.deepEqual(readSetFile(setDir).members.map((m) => m.viewportName), ['desktop', 'tablet']);
});

// ---------- AC5: run dir unchanged ----------

test('AC5: `measure <run-dir>` is unchanged: member scores.json and the ranking, no scores-set.json', () => {
  const { root } = handSet();
  const runDir = join(root, snapFor('desktop'));
  const r = cli([runDir, '--json']);
  assert.equal(r.status, 0, r.stderr);
  const env = JSON.parse(r.stdout);
  assert.equal(env.ok, true);
  assert.deepEqual(Object.keys(env.data).sort(), ['ranking', 'snapshotId']);
  assert.equal(env.data.snapshotId, snapFor('desktop'));
  assert.equal(env.data.ranking.length, 3);
  assert.ok(existsSync(join(runDir, 'scores.json')));
  const all = readdirSync(root, { recursive: true, encoding: 'utf8' });
  assert.ok(!all.some((f) => f.endsWith('scores-set.json')), all.join('\n'));
  // Text mode prints the measure-skeleton ranking.
  const t = cli([runDir]);
  assert.equal(t.status, 0, t.stderr);
  assert.match(t.stdout, /Ranked by items\.controls \(page\)/);
});

// ---------- AC6: no lock ----------

test('AC6: `measure <set>` completes while another process holds the crawl lock, without touching it', () => {
  const { setDir } = handSet();
  const lock = join(tmp('lock'), 'crawl.lock');
  const release = acquireLock(lock, 'test crawl');
  try {
    const bytes = readFileSync(lock);
    const r = cli([setDir, '--json'], { ARIADNE_LOCK: lock });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).ok, true);
    assert.ok(existsSync(join(setDir, 'scores-set.json')));
    assert.ok(readFileSync(lock).equals(bytes), 'the lock file is unchanged');
    assert.equal(JSON.parse(readFileSync(lock, 'utf8')).pid, process.pid);
  } finally {
    release();
  }
  // Nothing measureSet reaches can take it.
  for (const entry of [src('measure', 'index.ts'), src('measure', 'same-route.ts')]) {
    const files = [...walkImports(entry).keys()];
    for (const f of [src('lock.ts'), src('crawler.ts'), src('crawl', 'crawl-set.ts')]) assert.ok(!files.includes(f), `${entry} reaches ${f}`);
  }
});

// ---------- AC7: JSON envelope ----------

test('AC7: --json prints one CliEnvelope { ok, data: { setId, members } }; a missing set is not-found', () => {
  const { root, setDir } = handSet();
  const r = cli([setDir, '--json']);
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.split('\n');
  assert.equal(lines.length, 2);
  assert.equal(lines[1], '');
  const env = JSON.parse(lines[0]);
  assert.equal(env.ok, true);
  assert.equal(env.data.setId, SET_ID);
  assert.deepEqual(env.data.members, readSetFile(setDir).members);
  assert.deepEqual(env.data.skipped, []);

  const missing = 'fixture-signed-out-set-20990101T000000Z';
  const m = cli([missing, '--json'], { ARIADNE_RUNS: root });
  assert.notEqual(m.status, 0);
  const menv = JSON.parse(m.stdout);
  assert.equal(menv.ok, false);
  assert.equal(menv.error.code, 'not-found');
  assert.match(menv.error.message, new RegExp(missing));
  assert.ok(!existsSync(join(root, 'sets', missing)), 'nothing is created for a missing set');
});

test('a malformed set.json is invalid-config; --show with a set is a usage error', () => {
  const { setDir } = handSet();
  const show = cli([setDir, '--show', '--json']);
  assert.equal(show.status, 2);
  assert.equal(JSON.parse(show.stdout).error.code, 'invalid-config');
  writeFileSync(join(setDir, 'set.json'), '{"setVersion": 2}');
  const bad = cli([setDir, '--json']);
  assert.notEqual(bad.status, 0);
  assert.equal(JSON.parse(bad.stdout).error.code, 'invalid-config');
  assert.ok(!existsSync(join(setDir, 'scores-set.json')));
});

test('setScoresFileError refuses files that are not C2 SetScoresFile', () => {
  const ok: SetScoresFile = {
    scoresVersion: 1, setId: SET_ID, measuredAt: '2026-11-22T00:00:00.000Z',
    members: [{ snapshotId: 's1', viewportName: 'desktop', viewportClass: 'desktop', scoresHash: 'a'.repeat(64), graphHash: 'b'.repeat(64) }],
    sameRoute: { '/||': { s1: ['a', 'b'] } }, featureCompleteness: { 'f|': { s1: { complete: 1, partial: 0, unexplored: 2 } } },
  };
  assert.equal(setScoresFileError(ok), null);
  const bad: [string, (f: Record<string, unknown> & SetScoresFile) => void][] = [
    ['version', (f) => { (f as { scoresVersion: number }).scoresVersion = 2; }],
    ['extra key', (f) => { f.curves = 'scoring-curves@1'; }],
    ['missing key', (f) => { delete (f as Partial<SetScoresFile>).featureCompleteness; }],
    ['hash', (f) => { f.members[0].scoresHash = 'x'; }],
    ['class', (f) => { (f.members[0] as { viewportClass: string }).viewportClass = 'watch'; }],
    ['unsorted ids', (f) => { f.sameRoute['/||'].s1 = ['b', 'a']; }],
    ['unknown member', (f) => { f.sameRoute['/||'].s9 = ['a']; }],
    ['counts', (f) => { f.featureCompleteness['f|'].s1 = { complete: -1, partial: 0, unexplored: 0 }; }],
  ];
  for (const [label, edit] of bad) {
    const f = structuredClone(ok) as Record<string, unknown> & SetScoresFile;
    edit(f);
    assert.notEqual(setScoresFileError(f), null, label);
  }
});

// ---------- AC8: end to end on a fixture crawl set ----------

let fx: Fixture | undefined;
const savedEnv = { ARIADNE_LOCK: process.env.ARIADNE_LOCK, ARIADNE_RUNS: process.env.ARIADNE_RUNS };
before(async () => {
  fx = await startFixture();
});
after(async () => {
  await fx?.close();
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

test('AC8: a fixture crawl set (desktop, tablet, mobile; maxStates 5) measured end to end', async () => {
  const out = join(tmp('e2e'), 'runs');
  process.env.ARIADNE_LOCK = join(tmp('e2e-lock'), 'crawl.lock'); // never the machine lock
  delete process.env.ARIADNE_RUNS; // the runs root is the config's outDir
  const config = buildConfig({
    target: 'fixture', startUrl: fx!.url, outDir: out,
    politeness: { actionDelayMs: 250, settleTimeoutMs: 1500, navigationTimeoutMs: 10000, maxLoadAvg: 0, loadWaitSec: 1 },
    budget: { maxStates: 5, maxDepth: 2, timeLimitSec: 300, perRouteCap: 6, maxActionsPerState: 4, maxSelectOptions: 2 },
  } as Parameters<typeof buildConfig>[0]);
  const manifest = await runCrawlSet({
    config, viewports: ['desktop', 'tablet', 'mobile'], mode: 'bounded', flowsFirst: false, resumeSetId: null, member: null,
    sessionLimitSec: null, totals: { states: null, timeSec: null }, log: () => {},
  });
  assert.deepEqual(manifest.members.map((m) => m.viewportName), ['desktop', 'tablet', 'mobile']);
  const ref = crawlSetRefFor(join(out, 'sets', manifest.id));
  assert.deepEqual(ref, { root: resolve(out), setId: manifest.id });
  const r = measureSet(ref!);
  assert.deepEqual(r.skipped, []);
  const f = readSetFile(join(out, 'sets', manifest.id));
  assert.equal(setScoresFileError(f), null);
  assert.deepEqual(f, r.file);
  const snaps = manifest.members.map((m) => m.snapshotId!);
  assert.deepEqual(f.members.map((m) => m.snapshotId), snaps);
  assert.deepEqual(f.members.map((m) => m.viewportClass), ['desktop', 'tablet', 'mobile']);
  for (const mem of f.members) {
    assert.equal(mem.scoresHash, sha256(readFileSync(join(out, mem.snapshotId, 'scores.json'))));
    assert.equal(mem.graphHash, sha256(readFileSync(join(out, mem.snapshotId, 'graph.json'))));
    // Each member's start state is listed under its own same-route key.
    const g = JSON.parse(readFileSync(join(out, mem.snapshotId, 'graph.json'), 'utf8')) as Graph;
    const start = g.states.find((s) => s.parent === null)!;
    assert.equal(start.route, '/');
    assert.ok(f.sameRoute[sameRouteKey(start)]?.[mem.snapshotId]?.includes(start.id), `${mem.viewportName} start state`);
  }
  const rootRoute = new Set(Object.entries(f.sameRoute).filter(([k]) => k.startsWith('/|')).flatMap(([, bySnap]) => Object.keys(bySnap)));
  assert.deepEqual([...rootRoute].sort(), [...snaps].sort());
});

test('flows-accept-cli: the measure config is resolved once per set; an accept partway through never changes the later members\' flows', () => {
  const { root } = handSet();
  const saved = process.env.ARIADNE_HOME;
  process.env.ARIADNE_HOME = join(tmp('home'), 'home');
  try {
    let states = 0;
    const result = measureSet({ root, setId: SET_ID }, {
      // After the first member's first state: a person accepts a flow.
      onState: () => {
        if (++states !== 1) return;
        withOverlayLock('fixture', () => writeOverlay({
          overlayVersion: 1, target: 'fixture', updatedAt: '', priorities: [], suggestionStatus: {},
          acceptedFlows: [{ id: 'sugg-0123abcd', name: 'Pricing', to: { route: '/pricing' }, fromSuggestion: null, priority: null, acceptedAt: '2026-11-24T00:00:00.000Z' }],
        }));
      },
    });
    assert.ok(overlayHash(readOverlay('fixture')) !== null, 'the accept landed during the measure');
    assert.equal(result.runs.length, 3);
    const configs = result.runs.map((r) => r.scores.measureConfig);
    for (const c of configs) assert.deepEqual(c.flows, [], 'every member was measured with the config resolved before the accept');
    assert.equal(new Set(result.runs.map((r) => r.scores.measureConfigHash)).size, 1, 'one measure config hash for the whole set');
    for (const r of result.runs) assert.ok(!('sugg-0123abcd' in r.scores.flows));
    // The next set measure picks the accepted flow up, for every member.
    const again = measureSet({ root, setId: SET_ID });
    for (const r of again.runs) assert.deepEqual(r.scores.measureConfig.flows.map((f) => f.id), ['sugg-0123abcd']);
  } finally {
    if (saved === undefined) delete process.env.ARIADNE_HOME;
    else process.env.ARIADNE_HOME = saved;
  }
});
