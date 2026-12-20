// ui-crawl-sets-list: the read side of the crawl sets list. C11 listCrawlSets over hand-built sets,
// the one coverage rule, chunksCompleted from a CheckpointV2 only, scores.present / scores.stale
// (C2 staleness), scores-set.json member hashes, `running` from the jobs registry and queue files,
// and the src/read import guard (no node:sqlite). Every fixture is written under os.tmpdir().
// Spec: .pHive/epics/ui-complexity-scoring/specs/ui-crawl-sets-list.feature
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs, { mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import type { CrawlSetManifest } from '../src/crawl/crawl-set-types.ts';
import { measureRun, measureSet } from '../src/measure/index.ts';
import { stateCoverage as measureStateCoverage } from '../src/measure/coverage.ts';
import type { Graph, SnapshotMeta, State, ViewportClass } from '../src/model.ts';
import {
  createReadApi, NoScoresError, NotFoundError, type CrawlSetListing, type CrawlSetSummary, type ReadApi, type SnapshotSummary,
  type UnreadableCrawlSet,
} from '../src/read/index.ts';
import { activeSetIdsIn } from '../src/read/queue.ts';
import { hashCounter } from '../src/read/scores.ts';
import { CHECKPOINT_HEAD_BYTES, chunksCompletedOf, listCrawlSetsIn, runSummaries, stateCoverage } from '../src/read/sets.ts';
import { writeGraphJson } from '../src/store.ts';
import { sampleGraph } from './helpers.ts';
import { bareSpecifiers, walkImports } from './import-walk.ts';
import { HOST_ROOT, underRoot } from './helpers/host-root.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = (...parts: string[]): string => join(REPO, 'src', ...parts);

const made: string[] = [];
function tmp(prefix: string): string {
  const d = mkdtempSync(join(tmpdir(), `ariadne-read-sets-${prefix}-`));
  made.push(d);
  return d;
}
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

// ---------- fixtures ----------

const hex = (n: number): string => n.toString(16).padStart(16, '0');
const SET_A = 'fixture-signed-out-set-20261122T100000Z';
const SET_B = 'fixture-signed-out-set-20261122T110000Z';
const snapFor = (setId: string, vp: string): string => `${setId.replace('-set-', `-${vp}-`)}`;

interface MemberSpec {
  name: string;
  cls: ViewportClass;
  width: number;
  height: number;
  /** No snapshot yet: the member is pending. */
  pending?: boolean;
  states?: Partial<State>[];
  status?: SnapshotMeta['status'];
}

const SIZES: Record<string, [ViewportClass, number, number]> = {
  desktop: ['desktop', 1440, 900], tablet: ['tablet', 768, 1024], mobile: ['mobile', 390, 844], 'auto-640': ['mobile', 640, 900],
};
const vp = (name: string, over: Partial<MemberSpec> = {}): MemberSpec => {
  const [cls, width, height] = SIZES[name];
  return { name, cls, width, height, ...over };
};

/** A member's v2 graph: sampleGraph's states (or `states` over its first state), stamped with the set. */
function memberGraph(setId: string, m: MemberSpec): Graph {
  const g = sampleGraph();
  g.snapshot = {
    ...g.snapshot, id: snapFor(setId, m.name), target: 'fixture', crawlSet: setId, status: m.status ?? 'complete',
    viewport: { name: m.name, width: m.width, height: m.height, class: m.cls },
  };
  if (m.states) g.states = m.states.map((s, i) => ({ ...g.states[0], id: hex(i + 1), parent: null, ...s }));
  return g;
}

/** Writes set.json and the members' graph.json under `root`. */
function writeSet(root: string, setId: string, createdAt: string, members: MemberSpec[], over: Partial<CrawlSetManifest> = {}): CrawlSetManifest {
  for (const m of members) {
    if (m.pending) continue;
    mkdirSync(join(root, snapFor(setId, m.name)), { recursive: true });
    writeGraphJson(memberGraph(setId, m), join(root, snapFor(setId, m.name), 'graph.json'));
  }
  const manifest: CrawlSetManifest = {
    setVersion: 1, id: setId, target: 'fixture', role: 'signed-out', mode: 'bounded', configPath: '/cfg/fixture.json', configHash: 'c'.repeat(64),
    createdAt,
    viewports: members.map((m) => ({ name: m.name, width: m.width, height: m.height, class: m.cls, source: 'preset' as const, ...(m.cls === 'desktop' ? {} : { isMobile: true, hasTouch: true }) })),
    members: members.map((m) => m.pending
      ? { viewportName: m.name, snapshotId: null, runDir: null, status: 'pending' as const }
      : { viewportName: m.name, snapshotId: snapFor(setId, m.name), runDir: '/nowhere', status: m.status ?? 'complete' as const }),
    status: members.some((m) => m.pending) ? 'unfinished' : 'complete',
    breakpoints: null,
    ...over,
  };
  mkdirSync(join(root, 'sets', setId), { recursive: true });
  writeFileSync(join(root, 'sets', setId, 'set.json'), JSON.stringify(manifest, null, 2));
  return manifest;
}

/** A fresh runs root and ARIADNE_HOME beside it. */
function roots(prefix: string): { base: string; root: string; home: string } {
  const base = tmp(prefix);
  return { base, root: join(base, 'runs'), home: join(base, 'home') };
}

const list = (r: { root: string; home: string }): CrawlSetListing[] => createReadApi({ runsRoot: r.root, home: r.home }).listCrawlSets();
const byId = (sets: CrawlSetListing[], id: string): CrawlSetSummary => {
  const s = sets.find((x) => x.id === id);
  assert.ok(s, `set ${id} is listed`);
  assert.ok(s.readable, `set ${id} is readable`);
  return s;
};
const member = (set: CrawlSetSummary, name: string): SnapshotSummary => {
  const m = set.members.find((x) => x.viewportName === name);
  assert.ok(m, `member ${name} is summarised`);
  return m;
};

function writeJob(home: string, id: string, state: string, setId: string | null | undefined, queueOver: Record<string, unknown> = {}): void {
  mkdirSync(join(home, 'jobs'), { recursive: true });
  writeFileSync(join(home, 'jobs', `${id}.json`), JSON.stringify({ id, kind: 'crawl-set-chunk', state, cycle: 1, queuedAt: '2026-11-22T00:00:00Z' }));
  if (setId === undefined) return;
  mkdirSync(join(home, 'queue'), { recursive: true });
  writeFileSync(join(home, 'queue', `${id}.json`), JSON.stringify({
    jobVersion: 1, id, kind: 'crawl-set-chunk', target: 'fixture', setId, createdAt: '2026-11-22T00:00:00Z', createdBy: 'cli',
    args: [], repeat: { until: 'once', maxChunks: null }, ...queueOver,
  }));
}

// ---------- the coverage rule ----------

test('coverage counts follow the pinned rule; a depth-capped state is partial; sets.ts re-exports the one function', () => {
  const r = roots('coverage');
  writeSet(r.root, SET_A, '2026-11-22T10:00:00Z', [vp('desktop', {
    states: [
      { explored: false, actionsCapped: 0, depthCapped: false },   // unexplored
      { explored: true, actionsCapped: 3, depthCapped: false },    // partial (actions capped)
      { explored: true, actionsCapped: 0, depthCapped: true },     // partial (depth capped)
      { explored: true, actionsCapped: 0, depthCapped: false },    // complete
      { explored: true, actionsCapped: 0, depthCapped: false },    // complete
      { explored: false, actionsCapped: 2, depthCapped: true },    // unexplored: not explored wins over the caps
    ],
  })]);
  const desktop = member(byId(list(r), SET_A), 'desktop');
  assert.deepEqual(desktop.coverage, { complete: 2, partial: 2, unexplored: 2 });
  assert.equal(desktop.states, 6);
  assert.equal(stateCoverage, measureStateCoverage, 'one rule, declared once');
  const rule = (explored: boolean, actionsCapped: number, depthCapped: boolean) => stateCoverage({ explored, actionsCapped, depthCapped });
  assert.equal(rule(false, 0, false), 'unexplored');
  assert.equal(rule(true, 1, false), 'partial');
  assert.equal(rule(true, 0, true), 'partial');
  assert.equal(rule(true, 0, false), 'complete');
});

// ---------- chunksCompleted ----------

test('chunksCompleted is CheckpointV2.chunk.completed when checkpointVersion is 2, and 0 otherwise', () => {
  const g = sampleGraph();
  const v2 = (completed: unknown): string => JSON.stringify({ checkpointVersion: 2, graph: g, chunk: { index: 4, completed, startedAt: 'x', usage: { timeSec: 1, newStates: 1 } } });
  assert.equal(chunksCompletedOf(null), 0, 'no checkpoint');
  assert.equal(chunksCompletedOf(JSON.stringify({ graph: g, queue: [], sigParts: {} })), 0, "the crawler's v1 shape");
  assert.equal(chunksCompletedOf(v2(3)), 3);
  assert.equal(chunksCompletedOf(v2(0)), 0);
  for (const bad of [1.5, -1, '3', null]) assert.equal(chunksCompletedOf(v2(bad)), 0, JSON.stringify(bad));
  assert.equal(chunksCompletedOf(JSON.stringify({ checkpointVersion: 3, chunk: { completed: 9 } })), 0, 'another version');
  assert.equal(chunksCompletedOf('{"checkpointVersion": 2, not json'), 0, 'corrupt');
  // A v1 checkpoint whose crawled text happens to hold the key is parsed and still reads 0.
  assert.equal(chunksCompletedOf(JSON.stringify({ graph: { title: '"checkpointVersion":2' } })), 0);
});

test('listCrawlSets reads chunksCompleted from each member checkpoint.json (beside graph.json, or alone while running)', () => {
  const r = roots('chunks');
  writeSet(r.root, SET_A, '2026-11-22T10:00:00Z', [vp('desktop'), vp('tablet'), vp('mobile', { status: 'running' })]);
  const cp = (g: Graph, completed: number) => JSON.stringify({ checkpointVersion: 2, graph: g, chunk: { index: completed, completed, startedAt: 'x', usage: { timeSec: 1, newStates: 1 } } });
  // desktop: finished, with a v2 checkpoint beside graph.json. tablet: a v1 checkpoint.
  writeFileSync(join(r.root, snapFor(SET_A, 'desktop'), 'checkpoint.json'), cp(memberGraph(SET_A, vp('desktop')), 5));
  writeFileSync(join(r.root, snapFor(SET_A, 'tablet'), 'checkpoint.json'), JSON.stringify({ graph: memberGraph(SET_A, vp('tablet')), queue: [], sigParts: {} }));
  // mobile: running, only a v2 checkpoint.
  const mobileDir = join(r.root, snapFor(SET_A, 'mobile'));
  rmSync(join(mobileDir, 'graph.json'));
  writeFileSync(join(mobileDir, 'checkpoint.json'), cp(memberGraph(SET_A, vp('mobile', { status: 'running' })), 2));
  const set = byId(list(r), SET_A);
  assert.equal(member(set, 'desktop').chunksCompleted, 5);
  assert.equal(member(set, 'tablet').chunksCompleted, 0);
  assert.equal(member(set, 'mobile').chunksCompleted, 2);
  assert.equal(member(set, 'mobile').status, 'running');
  // listSnapshots fills the same field the same way.
  const snaps = createReadApi({ runsRoot: r.root, home: r.home }).listSnapshots();
  assert.equal(snaps.find((s) => s.id === snapFor(SET_A, 'desktop'))?.chunksCompleted, 5);
});

// ---------- scores.present and scores.stale ----------

test('scores.present / scores.stale: none, fresh, and graph changed after measure (C2 staleness)', () => {
  const r = roots('stale');
  writeSet(r.root, SET_A, '2026-11-22T10:00:00Z', [vp('desktop'), vp('tablet'), vp('mobile')]);
  measureRun(join(r.root, snapFor(SET_A, 'desktop')));
  measureRun(join(r.root, snapFor(SET_A, 'tablet')));
  // Rewrite tablet's graph.json bytes after measuring (same graph, other bytes).
  const tabletGraph = join(r.root, snapFor(SET_A, 'tablet'), 'graph.json');
  writeFileSync(tabletGraph, JSON.stringify(JSON.parse(readFileSync(tabletGraph, 'utf8'))));
  const set = byId(list(r), SET_A);
  assert.deepEqual(member(set, 'desktop').scores, { present: true, stale: null });
  assert.deepEqual(member(set, 'tablet').scores, { present: true, stale: 'graph-changed' });
  assert.deepEqual(member(set, 'mobile').scores, { present: false, stale: null });
  const snaps = createReadApi({ runsRoot: r.root, home: r.home }).listSnapshots();
  assert.deepEqual(snaps.find((s) => s.id === snapFor(SET_A, 'tablet'))?.scores, { present: true, stale: 'graph-changed' });
  // A scores.json this code cannot read says nothing about staleness (loadScores reports it).
  writeFileSync(join(r.root, snapFor(SET_A, 'desktop'), 'scores.json'), '{}');
  assert.deepEqual(member(byId(list(r), SET_A), 'desktop').scores, { present: true, stale: null });
});

test('a scores.json written from an older registry reads leaves-added; one from another measure config, measure-config-changed', () => {
  const r = roots('stale-reasons');
  writeSet(r.root, SET_A, '2026-11-22T10:00:00Z', [vp('desktop'), vp('tablet')]);
  for (const name of ['desktop', 'tablet']) measureRun(join(r.root, snapFor(SET_A, name)));
  const edit = (name: string, fn: (s: Record<string, unknown>) => void): void => {
    const p = join(r.root, snapFor(SET_A, name), 'scores.json');
    const s = JSON.parse(readFileSync(p, 'utf8'));
    fn(s);
    writeFileSync(p, JSON.stringify(s));
  };
  edit('desktop', (s) => { s.registryVersion = (s.registryVersion as number) - 1; });
  edit('tablet', (s) => { s.measureConfigHash = 'f'.repeat(64); });
  const set = byId(list(r), SET_A);
  assert.equal(member(set, 'desktop').scores.stale, 'leaves-added');
  assert.equal(member(set, 'tablet').scores.stale, 'measure-config-changed');
});

test('scoresSetStale: false for matching member hashes or no scores-set.json; true once a member hash no longer matches', () => {
  const r = roots('set-hashes');
  writeSet(r.root, SET_A, '2026-11-22T10:00:00Z', [vp('desktop'), vp('tablet')]);
  assert.equal(byId(list(r), SET_A).scoresSetStale, false, 'never measured as a set');
  measureSet({ root: r.root, setId: SET_A }, { now: new Date('2026-11-22T12:00:00Z') });
  const fresh = byId(list(r), SET_A);
  assert.equal(fresh.scoresSetStale, false);
  assert.ok(fresh.members.every((m) => m.scores.present && m.scores.stale === null));
  // Re-measuring one member alone rewrites its scores.json (new measuredAt): the set file's scoresHash is out of date.
  measureRun(join(r.root, snapFor(SET_A, 'tablet')), { now: new Date('2026-11-22T13:00:00Z') });
  const after = byId(list(r), SET_A);
  assert.equal(after.scoresSetStale, true);
  assert.equal(member(after, 'tablet').scores.stale, null, "the member's own scores are fresh");
  // A scores-set.json that is not a SetScoresFile of this set also counts.
  measureSet({ root: r.root, setId: SET_A });
  assert.equal(byId(list(r), SET_A).scoresSetStale, false);
  writeFileSync(join(r.root, 'sets', SET_A, 'scores-set.json'), '{ not json');
  assert.equal(byId(list(r), SET_A).scoresSetStale, true);
});

// ---------- running ----------

test('running: an active job whose queue file names the set; never set.status alone', () => {
  const r = roots('running');
  writeSet(r.root, SET_A, '2026-11-22T10:00:00Z', [vp('desktop')]);
  writeSet(r.root, SET_B, '2026-11-22T11:00:00Z', [vp('desktop'), vp('mobile', { pending: true })], { status: 'running' });
  const run = (): Record<string, boolean> => Object.fromEntries(list(r).map((s) => [s.id, s.running]));
  assert.deepEqual(run(), { [SET_A]: false, [SET_B]: false }, "set.status 'running' alone (a dead runner) is not running");

  writeJob(r.home, '20261122T000000Z-aaaa', 'running', SET_B);
  assert.deepEqual(run(), { [SET_A]: false, [SET_B]: true });
  assert.deepEqual([...activeSetIdsIn(r.home)], [SET_B]);

  writeJob(r.home, '20261122T000000Z-aaaa', 'queued', SET_B);
  assert.equal(byId(list(r), SET_B).running, true, 'queued is active');
  for (const state of ['done', 'failed', 'cancelled']) {
    writeJob(r.home, '20261122T000000Z-aaaa', state, SET_B);
    assert.equal(byId(list(r), SET_B).running, false, state);
  }
  rmSync(join(r.home, 'queue'), { recursive: true });
  rmSync(join(r.home, 'jobs'), { recursive: true });
  writeJob(r.home, '20261122T000000Z-bbbb', 'running', undefined);           // no queue file (a measure job)
  writeJob(r.home, '20261122T000000Z-cccc', 'running', 'other-set-20261122T000000Z');
  writeJob(r.home, '20261122T000000Z-dddd', 'running', SET_B, { id: '20261122T000000Z-zzzz' }); // queue file of another id
  writeJob(r.home, '20261122T000000Z-eeee', 'running', null);                // setId null
  assert.deepEqual(run(), { [SET_A]: false, [SET_B]: false });
});

test('[SEC MOD-4] a queue file that is a symlink out of ARIADNE_HOME is ignored', () => {
  const r = roots('queue-link');
  writeSet(r.root, SET_B, '2026-11-22T11:00:00Z', [vp('desktop')]);
  writeJob(r.home, '20261122T000000Z-ffff', 'running', undefined);
  mkdirSync(join(r.base, 'elsewhere'));
  writeFileSync(join(r.base, 'elsewhere', 'q.json'), JSON.stringify({ id: '20261122T000000Z-ffff', setId: SET_B }));
  mkdirSync(join(r.home, 'queue'));
  symlinkSync(join(r.base, 'elsewhere', 'q.json'), join(r.home, 'queue', '20261122T000000Z-ffff.json'));
  assert.equal(byId(list(r), SET_B).running, false);
  // And a queue directory that is a symlink out of ARIADNE_HOME.
  rmSync(join(r.home, 'queue'), { recursive: true });
  mkdirSync(join(r.base, 'elsewhere-q'));
  writeFileSync(join(r.base, 'elsewhere-q', '20261122T000000Z-ffff.json'), JSON.stringify({ id: '20261122T000000Z-ffff', setId: SET_B }));
  symlinkSync(join(r.base, 'elsewhere-q'), join(r.home, 'queue'));
  assert.equal(byId(list(r), SET_B).running, false);
});

// ---------- listing ----------

test('sets are listed newest first, with identity, status, one viewport row per manifest viewport and the members summarised', () => {
  const r = roots('order');
  writeSet(r.root, SET_A, '2026-11-22T10:00:00Z', [vp('desktop'), vp('tablet'), vp('auto-640')]);
  writeSet(r.root, SET_B, '2026-11-22T11:00:00Z', [vp('desktop'), vp('mobile', { pending: true })]);
  const sets = list(r);
  assert.deepEqual(sets.map((s) => s.id), [SET_B, SET_A]);
  const [b, a] = [byId(sets, SET_B), byId(sets, SET_A)];
  assert.deepEqual(
    { id: b.id, target: b.target, role: b.role, mode: b.mode, createdAt: b.createdAt, status: b.status, running: b.running, readable: b.readable },
    { id: SET_B, target: 'fixture', role: 'signed-out', mode: 'bounded', createdAt: '2026-11-22T11:00:00Z', status: 'unfinished', running: false, readable: true },
  );
  assert.deepEqual(b.viewports, [
    { name: 'desktop', class: 'desktop', width: 1440, height: 900, isMobile: false, hasTouch: false, source: 'preset', status: 'complete', snapshotId: snapFor(SET_B, 'desktop') },
    { name: 'mobile', class: 'mobile', width: 390, height: 844, isMobile: true, hasTouch: true, source: 'preset', status: 'pending', snapshotId: null },
  ]);
  assert.deepEqual(b.members.map((m) => m.id), [snapFor(SET_B, 'desktop')], 'a pending member has no summary');
  // An auto-<width> member keeps its class.
  assert.deepEqual(a.members.map((m) => [m.viewportName, m.viewportClass]), [['desktop', 'desktop'], ['tablet', 'tablet'], ['auto-640', 'mobile']]);
  const d = member(a, 'desktop');
  assert.deepEqual(d, {
    id: snapFor(SET_A, 'desktop'), target: 'fixture', role: 'signed-out', viewportName: 'desktop', viewportClass: 'desktop', crawlSet: SET_A,
    status: 'complete', states: 2, edges: 2, coverage: { complete: 2, partial: 0, unexplored: 0 }, chunksCompleted: 0,
    scores: { present: false, stale: null },
  });
});

test('one bad set never breaks the list: malformed set.json is listed unreadable, a non-set directory is skipped', () => {
  const r = roots('bad');
  writeSet(r.root, SET_A, '2026-11-22T10:00:00Z', [vp('desktop')]);
  const bad = 'fixture-signed-out-set-20261122T120000Z';
  mkdirSync(join(r.root, 'sets', bad), { recursive: true });
  writeFileSync(join(r.root, 'sets', bad, 'set.json'), '{"setVersion": 1, "id": "something else"}');
  const empty = 'fixture-signed-out-set-20261122T090000Z';
  mkdirSync(join(r.root, 'sets', empty));
  mkdirSync(join(r.root, 'sets', 'not-a-set-id'));
  writeFileSync(join(r.root, 'sets', 'stray.json'), '{}');
  const sets = list(r);
  assert.deepEqual(sets.map((s) => [s.id, s.readable]), [[bad, false], [SET_A, true], [empty, false]]);
  // Discriminated on `readable`: an unreadable set carries no made-up target, role, mode or status.
  assert.deepEqual(sets.find((s) => s.id === bad), { id: bad, createdAt: '2026-11-22T12:00:00.000Z', running: false, readable: false });
});

test('[SEC MOD-4] a sets directory, set directory or set.json that is a symlink is not listed', () => {
  const r = roots('set-links');
  const outside = join(r.base, 'outside');
  writeSet(outside, SET_A, '2026-11-22T10:00:00Z', [vp('desktop')]);
  mkdirSync(r.root);
  symlinkSync(join(outside, 'sets'), join(r.root, 'sets'));
  assert.deepEqual(list(r), [], 'sets/ links out of the runs root');
  rmSync(join(r.root, 'sets'));
  mkdirSync(join(r.root, 'sets'));
  symlinkSync(join(outside, 'sets', SET_A), join(r.root, 'sets', SET_A));
  assert.deepEqual(list(r), [], 'a set directory links out of the runs root');
  rmSync(join(r.root, 'sets', SET_A));
  mkdirSync(join(r.root, 'sets', SET_B));
  symlinkSync(join(outside, 'sets', SET_A, 'set.json'), join(r.root, 'sets', SET_B, 'set.json'));
  assert.deepEqual(list(r), [], 'set.json links out of the runs root');
});

test('a member whose graph is unreadable, of another set, or holds non-string fields is not summarised (and listSnapshots skips the last)', () => {
  const r = roots('defensive');
  writeSet(r.root, SET_A, '2026-11-22T10:00:00Z', [vp('desktop'), vp('tablet'), vp('mobile')]);
  // tablet: a non-string target and viewport name (graph-json.ts checks only schemaVersion).
  const tabletPath = join(r.root, snapFor(SET_A, 'tablet'), 'graph.json');
  const t = JSON.parse(readFileSync(tabletPath, 'utf8'));
  t.snapshot.target = { toString: 'x' };
  t.snapshot.viewport.name = 7;
  writeFileSync(tabletPath, JSON.stringify(t));
  // mobile: a graph stamped with another crawl set.
  writeGraphJson({ ...memberGraph(SET_B, vp('mobile')), snapshot: { ...memberGraph(SET_B, vp('mobile')).snapshot, id: snapFor(SET_A, 'mobile') } },
    join(r.root, snapFor(SET_A, 'mobile'), 'graph.json'));
  const set = byId(list(r), SET_A);
  assert.deepEqual(set.members.map((m) => m.viewportName), ['desktop']);
  assert.deepEqual(set.viewports.map((v) => v.snapshotId !== null), [true, true, true], 'the rows still name every member');
  const ids = createReadApi({ runsRoot: r.root, home: r.home }).listSnapshots().map((s) => s.id).sort();
  assert.deepEqual(ids, [snapFor(SET_A, 'desktop'), snapFor(SET_A, 'mobile')].sort());
  for (const s of createReadApi({ runsRoot: r.root, home: r.home }).listSnapshots()) {
    for (const k of ['target', 'role', 'viewportName', 'viewportClass', 'status'] as const) assert.equal(typeof s[k], 'string', `${s.id}.${k}`);
  }
});

test('no sets directory lists nothing; listCrawlSets writes nothing', () => {
  const r = roots('none');
  assert.deepEqual(list(r), []);
  mkdirSync(r.root);
  assert.deepEqual(list(r), []);
});

// ---------- the read library's rules ----------

test('import guard: nothing reachable from src/read (index.ts, sets.ts) imports node:sqlite, store.ts, crawler.ts, lock.ts or playwright', () => {
  for (const entry of [src('read', 'index.ts'), src('read', 'sets.ts'), src('read', 'queue.ts')]) {
    const mods = walkImports(entry);
    const files = [...mods.keys()];
    if (entry.endsWith('index.ts')) assert.ok(files.includes(src('read', 'sets.ts')), 'index.ts reaches sets.ts');
    for (const banned of ['store.ts', 'crawler.ts', 'lock.ts'].map((f) => src(f))) assert.ok(!files.includes(banned), `${banned} is not reachable from ${entry}`);
    assert.ok(!files.includes(src('crawl', 'crawl-set.ts')), 'the crawl-set runner (Playwright, sqlite) is not reachable');
    const bare = bareSpecifiers(mods);
    assert.deepEqual(bare.filter((s) => /sqlite|playwright/i.test(s)), [], `${entry}: no sqlite or playwright module`);
    assert.deepEqual(bare.filter((s) => !s.startsWith('node:')), [], `${entry}: only node: builtins besides relative modules`);
    for (const f of files) assert.deepEqual(buildTimePaths(f), [], `${f}: no import.meta or __dirname in UI-bundled code`);
  }
});

/** Every `import.meta` and `__dirname` in the code of `file` (comments and strings are not code). */
function buildTimePaths(file: string): string[] {
  const sf = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const out: string[] = [];
  const visit = (n: ts.Node): void => {
    if ((ts.isMetaProperty(n) && n.keywordToken === ts.SyntaxKind.ImportKeyword) || (ts.isIdentifier(n) && n.text === '__dirname')) out.push(n.getText(sf));
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

/** Compile-time: an unreadable set has exactly these keys. */
const UNREADABLE_KEYS: Record<keyof UnreadableCrawlSet, true> = { id: true, createdAt: true, running: true, readable: true };
void UNREADABLE_KEYS;

/** Compile-time: CrawlSetSummary keeps C11's names, plus the three additive fields. */
const CRAWL_SET_SUMMARY_KEYS: Record<keyof CrawlSetSummary, true> = {
  id: true, target: true, role: true, mode: true, createdAt: true, status: true, running: true, members: true,
  readable: true, viewports: true, scoresSetStale: true,
};

test('the front door: createReadApi() exposes listCrawlSets, declared with no parameters', () => {
  const r = roots('front-door');
  writeSet(r.root, SET_A, '2026-11-22T10:00:00Z', [vp('desktop')]);
  const a = createReadApi({ runsRoot: r.root, home: r.home });
  assert.equal(typeof a.listCrawlSets, 'function');
  const [s] = a.listCrawlSets();
  assert.ok(s.readable);
  assert.deepEqual(Object.keys(s).sort(), Object.keys(CRAWL_SET_SUMMARY_KEYS).sort());
  const sf = ts.createSourceFile('index.ts', readFileSync(src('read', 'index.ts'), 'utf8'), ts.ScriptTarget.Latest, true);
  let params: number | null = null;
  const visit = (n: ts.Node): void => {
    if (ts.isInterfaceDeclaration(n) && n.name.text === 'ReadApi') {
      for (const m of n.members) if (ts.isMethodSignature(m) && m.name.getText(sf) === 'listCrawlSets') params = m.parameters.length;
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  assert.equal(params, 0);
  const typed: ReadApi['listCrawlSets'] = a.listCrawlSets;
  assert.equal(typeof typed, 'function');
  // listCrawlSetsIn (which takes roots) is not on the front door.
  assert.equal(listCrawlSetsIn(r.root, r.home).length, 1);
});

// ---------- one pass for the home view (listRuns) ----------

/** Counts openSync calls per file base name while `fn` runs (validate.ts opens every file it reads with openSync). */
function countOpens<T>(fn: () => T): { result: T; opens: Map<string, number> } {
  const opens = new Map<string, number>();
  const real = fs.openSync;
  fs.openSync = ((p: fs.PathLike, ...rest: unknown[]) => {
    const key = String(p);
    opens.set(key, (opens.get(key) ?? 0) + 1);
    return (real as (...a: unknown[]) => number)(p, ...rest);
  }) as typeof fs.openSync;
  syncBuiltinESMExports();
  try {
    return { result: fn(), opens };
  } finally {
    fs.openSync = real;
    syncBuiltinESMExports();
  }
}

test('listRuns: the sets and the snapshots outside them, reading each graph.json once', () => {
  const r = roots('runs');
  writeSet(r.root, SET_A, '2026-11-22T10:00:00Z', [vp('desktop'), vp('tablet')]);
  writeSet(r.root, SET_B, '2026-11-22T11:00:00Z', [vp('desktop'), vp('mobile', { pending: true })]);
  // A loose snapshot, and a copy stamped with set A that set A's manifest does not list.
  const loose = sampleGraph();
  loose.snapshot = { ...loose.snapshot, id: 'loose-1', startedAt: '2026-11-01T00:00:00Z' };
  mkdirSync(join(r.root, 'loose-1'), { recursive: true });
  writeGraphJson(loose, join(r.root, 'loose-1', 'graph.json'));
  const copy = memberGraph(SET_A, vp('desktop'));
  copy.snapshot.id = 'copy-of-a';
  mkdirSync(join(r.root, 'copy-of-a'));
  writeGraphJson(copy, join(r.root, 'copy-of-a', 'graph.json'));

  const api = createReadApi({ runsRoot: r.root, home: r.home });
  const { result, opens } = countOpens(() => api.listRuns());
  assert.deepEqual(result.sets, api.listCrawlSets());
  assert.deepEqual(result.others.map((s) => s.id).sort(), ['copy-of-a', 'loose-1']);
  assert.deepEqual(result.others, api.listSnapshots().filter((s) => ['copy-of-a', 'loose-1'].includes(s.id)));
  // Attempts on directories with no graph.json (sets/) are opens of nothing; count the real files.
  const graphOpens = [...opens].filter(([p]) => p.endsWith('graph.json') && fs.existsSync(p));
  assert.equal(graphOpens.length, 5, 'every graph.json is opened');
  for (const [p, n] of graphOpens) assert.equal(n, 1, `${p} is opened once`);
});

test('a finished snapshot reads only the head of a v1 checkpoint.json; a v2 one (version first) is read for chunksCompleted', () => {
  const r = roots('cp-head');
  writeSet(r.root, SET_A, '2026-11-22T10:00:00Z', [vp('desktop'), vp('tablet'), vp('mobile')]);
  const g = (name: string) => memberGraph(SET_A, vp(name));
  const v2 = (graph: Graph, first: boolean) => JSON.stringify(first
    ? { checkpointVersion: 2, graph, chunk: { index: 7, completed: 7, startedAt: 'x', usage: { timeSec: 1, newStates: 1 } } }
    : { graph, chunk: { index: 7, completed: 7, startedAt: 'x', usage: { timeSec: 1, newStates: 1 } }, checkpointVersion: 2 });
  const cpOf = (name: string) => join(r.root, snapFor(SET_A, name), 'checkpoint.json');
  writeFileSync(cpOf('desktop'), JSON.stringify({ graph: g('desktop'), queue: [], sigParts: {} }));   // v1: the whole graph
  writeFileSync(cpOf('tablet'), v2(g('tablet'), true));
  writeFileSync(cpOf('mobile'), v2(g('mobile'), false));                                              // version not first
  assert.ok(readFileSync(cpOf('desktop')).length > CHECKPOINT_HEAD_BYTES);
  const { result, opens } = countOpens(() => list(r));
  const set = byId(result, SET_A);
  assert.equal(member(set, 'desktop').chunksCompleted, 0);
  assert.equal(member(set, 'tablet').chunksCompleted, 7);
  assert.equal(member(set, 'mobile').chunksCompleted, 0, 'C9 order: checkpointVersion is the first key a CheckpointV2 writer writes');
  assert.equal(opens.get(cpOf('desktop')), 1, 'v1: one open, for the head only');
  // t-048: the head and the whole file are read from the one descriptor the listing stamped.
  assert.equal(opens.get(cpOf('tablet')), 1, 'v2: one open; the head, then the whole file, from that descriptor');
  // While a member is running (checkpoint only) the whole file is the graph's source, so key order does not matter.
  rmSync(join(r.root, snapFor(SET_A, 'mobile'), 'graph.json'));
  assert.equal(member(byId(list(r), SET_A), 'mobile').chunksCompleted, 7);
});

// ---------- t-048 (perf-read-caches): summaries kept across listing calls ----------
// Spec: .pHive/epics/ui-quality-passes/specs/perf-read-caches.feature

/** A whole second an hour back (utimes keeps it exactly). */
const HOUR_AGO = new Date(Math.floor(Date.now() / 1000) * 1000 - 3_600_000);

/** Puts the modification time of every file under `dir` an hour back, so the read library trusts their stamps. */
function settleAll(dir: string): void {
  for (const e of readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (e.isFile()) utimesSync(join(e.parentPath, e.name), HOUR_AGO, HOUR_AGO);
  }
}

/** Replaces `file` by an atomic rename with `content`, settled. */
function replaceFile(file: string, content: string | Buffer): void {
  writeFileSync(`${file}.next`, content);
  utimesSync(`${file}.next`, HOUR_AGO, HOUR_AGO);
  renameSync(`${file}.next`, file);
}

/** Reads of file content (readFileSync and readSync on a descriptor) per file path, and bytes hashed, while `fn` runs. */
function readsDuring<T>(fn: () => T): { result: T; reads: Map<string, number>; hashed: number } {
  const reads = new Map<string, number>();
  const note = (fd: unknown): void => {
    if (typeof fd !== 'number') return;
    const p = fs.readlinkSync(`/proc/self/fd/${fd}`);
    reads.set(p, (reads.get(p) ?? 0) + 1);
  };
  const realFile = fs.readFileSync;
  const realSync = fs.readSync;
  fs.readFileSync = ((f: unknown, ...rest: unknown[]) => {
    note(f);
    return (realFile as (...a: unknown[]) => unknown)(f, ...rest);
  }) as typeof fs.readFileSync;
  fs.readSync = ((f: unknown, ...rest: unknown[]) => {
    note(f);
    return (realSync as (...a: unknown[]) => unknown)(f, ...rest);
  }) as typeof fs.readSync;
  syncBuiltinESMExports();
  const before = hashCounter.bytes;
  try {
    return { result: fn(), reads, hashed: hashCounter.bytes - before };
  } finally {
    fs.readFileSync = realFile;
    fs.readSync = realSync;
    syncBuiltinESMExports();
  }
}

const RUN_FILES = /\/(graph|scores|checkpoint)\.json$/;

/** A measured set of three members (desktop and tablet measured, mobile with a v2 checkpoint), a loose snapshot, all settled. */
function keptFixture(prefix: string): { r: ReturnType<typeof roots>; api: ReturnType<typeof createReadApi>; dirOf: (name: string) => string } {
  const r = roots(prefix);
  writeSet(r.root, SET_A, '2026-11-22T10:00:00Z', [vp('desktop'), vp('tablet'), vp('mobile')]);
  const dirOf = (name: string): string => join(r.root, snapFor(SET_A, name));
  for (const name of ['desktop', 'tablet']) measureRun(dirOf(name));
  writeFileSync(join(dirOf('mobile'), 'checkpoint.json'), JSON.stringify({ checkpointVersion: 2, graph: memberGraph(SET_A, vp('mobile')), chunk: { index: 2, completed: 2, startedAt: 'x', usage: { timeSec: 1, newStates: 1 } } }));
  const loose = sampleGraph();
  loose.snapshot = { ...loose.snapshot, id: 'loose-1', startedAt: '2026-11-01T00:00:00Z' };
  mkdirSync(join(r.root, 'loose-1'), { recursive: true });
  writeGraphJson(loose, join(r.root, 'loose-1', 'graph.json'));
  measureSet({ root: r.root, setId: SET_A }, { now: new Date('2026-11-22T12:00:00Z') });
  settleAll(r.root);
  return { r, api: createReadApi({ runsRoot: r.root, home: r.home }), dirOf };
}

test('t-048: listRuns, listCrawlSets and listSnapshots called again with unchanged files parse no graph.json and hash nothing', () => {
  const { api } = keptFixture('kept-warm');
  const cold = readsDuring(() => api.listRuns());
  assert.ok(cold.hashed > 0 && [...cold.reads.keys()].some((p) => p.endsWith('graph.json')), 'the first listing reads and hashes');
  const calls: [string, () => unknown][] = [['listRuns', () => api.listRuns()], ['listCrawlSets', () => api.listCrawlSets()], ['listSnapshots', () => api.listSnapshots()]];
  for (const [name, call] of calls) {
    const warm = readsDuring(call);
    assert.deepEqual([...warm.reads.keys()].filter((p) => RUN_FILES.test(p)), [], `${name}: no graph.json, scores.json or checkpoint.json content is read`);
    assert.equal(warm.hashed, 0, `${name}: no byte is hashed`);
  }
  const warm = api.listRuns();
  assert.deepEqual(warm, cold.result, 'the kept summaries are the same listing');
  assert.notEqual(warm.sets[0], cold.result.sets[0], 'a fresh object each call');
  assert.ok(runSummaries.size <= runSummaries.max, 'the kept summaries are bounded');
});

test('t-048: a change to one run\'s graph.json, scores.json or checkpoint.json summarises that run alone again', () => {
  const { api, dirOf } = keptFixture('kept-one');
  api.listRuns();
  const readDirs = (reads: Map<string, number>): string[] => [...new Set([...reads.keys()].filter((p) => RUN_FILES.test(p)).map((p) => p.replace(RUN_FILES, '')))];
  // graph.json: one more state in desktop's graph.
  const g = JSON.parse(readFileSync(join(dirOf('desktop'), 'graph.json'), 'utf8')) as Graph;
  g.states.push({ ...g.states[0], id: hex(99), parent: null });
  replaceFile(join(dirOf('desktop'), 'graph.json'), JSON.stringify(g));
  let next = readsDuring(() => api.listRuns());
  assert.deepEqual(readDirs(next.reads), [dirOf('desktop')], 'only desktop is read again');
  let desktop = member(byId(next.result.sets, SET_A), 'desktop');
  assert.equal(desktop.states, g.states.length);
  assert.deepEqual(desktop.scores, { present: true, stale: 'graph-changed' }, 'staleness is judged on the new bytes');
  assert.equal(byId(next.result.sets, SET_A).scoresSetStale, true, 'and the set file no longer matches');
  // scores.json: tablet re-measured.
  measureRun(dirOf('tablet'), { now: new Date('2026-11-22T13:00:00Z') });
  settleAll(dirOf('tablet'));
  next = readsDuring(() => api.listRuns());
  assert.deepEqual(readDirs(next.reads), [dirOf('tablet')], 'only tablet is read again');
  // checkpoint.json: mobile's crawl moves on a chunk.
  const cp = JSON.parse(readFileSync(join(dirOf('mobile'), 'checkpoint.json'), 'utf8'));
  cp.chunk.completed = 3;
  replaceFile(join(dirOf('mobile'), 'checkpoint.json'), JSON.stringify(cp));
  next = readsDuring(() => api.listRuns());
  assert.deepEqual(readDirs(next.reads), [dirOf('mobile')], 'only mobile is read again');
  assert.equal(member(byId(next.result.sets, SET_A), 'mobile').chunksCompleted, 3);
  // The listing equals one read with nothing kept.
  runSummaries.clear();
  assert.deepEqual(api.listRuns(), next.result);
  desktop = member(byId(api.listCrawlSets(), SET_A), 'desktop');
  assert.equal(desktop.scores.stale, 'graph-changed');
});

test('t-048: staleness is judged again on every listing: an overlay change shows without any run file changing', () => {
  const { r, api } = keptFixture('kept-overlay');
  assert.equal(member(byId(api.listCrawlSets(), SET_A), 'desktop').scores.stale, null);
  // An accepted flow in the target overlay changes the measure config measure would use now.
  const overlay = {
    overlayVersion: 1, target: 'fixture', updatedAt: '2026-11-24T00:00:00.000Z', priorities: [], suggestionStatus: {},
    acceptedFlows: [{ id: 'sugg-0123abcd', name: 'Pricing', to: { route: '/pricing' }, fromSuggestion: null, priority: null, acceptedAt: '2026-11-24T00:00:00.000Z' }],
  };
  mkdirSync(join(r.home, 'targets', 'fixture'), { recursive: true });
  writeFileSync(join(r.home, 'targets', 'fixture', 'overlay.json'), JSON.stringify(overlay));
  const after = readsDuring(() => api.listCrawlSets());
  const stale = member(byId(after.result, SET_A), 'desktop').scores.stale;
  assert.equal([...after.reads.keys()].filter((p) => RUN_FILES.test(p)).length, 0, 'no run file is read');
  assert.equal(stale, 'measure-config-changed', 'an accept since the measure');
  assert.equal(stale, createReadApi({ runsRoot: r.root, home: r.home }).loadScores(snapFor(SET_A, 'desktop'), { curves: 'none' }).stale,
    'the listing and loadScores judge alike');
});

test('[SEC MOD-4] t-048: a run file swapped for a symlink after a kept listing is refused as before', () => {
  const { r, api, dirOf } = keptFixture('kept-link');
  api.listRuns();
  mkdirSync(join(r.base, 'elsewhere'));
  const graphFile = join(dirOf('desktop'), 'graph.json');
  renameSync(graphFile, join(r.base, 'elsewhere', 'graph.json'));
  symlinkSync(join(r.base, 'elsewhere', 'graph.json'), graphFile);
  const scoresFile = join(dirOf('tablet'), 'scores.json');
  renameSync(scoresFile, join(r.base, 'elsewhere', 'scores.json'));
  symlinkSync(join(r.base, 'elsewhere', 'scores.json'), scoresFile);
  const set = byId(api.listCrawlSets(), SET_A);
  assert.equal(set.members.some((m) => m.viewportName === 'desktop'), false, 'a symlinked graph.json: no summary');
  assert.deepEqual(member(set, 'tablet').scores, { present: false, stale: null }, 'a symlinked scores.json counts as absent');
  assert.equal(api.listSnapshots().some((s) => s.id === snapFor(SET_A, 'desktop')), false);
});

// ---------- loadScores: NoScoresError only for a truly absent scores.json ----------

test('loadScores throws NoScoresError only when the snapshot exists and has no scores.json; refusals stay a plain NotFoundError', () => {
  const r = roots('no-scores');
  writeSet(r.root, SET_A, '2026-11-22T10:00:00Z', [vp('desktop'), vp('tablet'), vp('mobile')]);
  const api = createReadApi({ runsRoot: r.root, home: r.home });
  const plainNotFound = (e: unknown): boolean => e instanceof NotFoundError && !(e instanceof NoScoresError);
  // Never measured: NoScoresError (still a NotFoundError, code 'not-found').
  assert.throws(() => api.loadScores(snapFor(SET_A, 'desktop')), (e: unknown) => e instanceof NoScoresError && (e as NoScoresError).code === 'not-found');
  // Measured, but graph.json is a symlink out of the runs root: refused, not "not measured".
  const tablet = join(r.root, snapFor(SET_A, 'tablet'));
  measureRun(tablet);
  mkdirSync(join(r.base, 'elsewhere'));
  writeFileSync(join(r.base, 'elsewhere', 'graph.json'), readFileSync(join(tablet, 'graph.json')));
  rmSync(join(tablet, 'graph.json'));
  symlinkSync(join(r.base, 'elsewhere', 'graph.json'), join(tablet, 'graph.json'));
  assert.throws(() => api.loadScores(snapFor(SET_A, 'tablet')), plainNotFound);
  // scores.json itself a symlink out of the runs root: refused.
  const mobile = join(r.root, snapFor(SET_A, 'mobile'));
  measureRun(mobile);
  writeFileSync(join(r.base, 'elsewhere', 'scores.json'), readFileSync(join(mobile, 'scores.json')));
  rmSync(join(mobile, 'scores.json'));
  symlinkSync(join(r.base, 'elsewhere', 'scores.json'), join(mobile, 'scores.json'));
  assert.throws(() => api.loadScores(snapFor(SET_A, 'mobile')), plainNotFound);
  // An unknown or malformed id: not a snapshot, so not "not measured".
  for (const id of ['no-such-snapshot', '../x', 'sets']) assert.throws(() => api.loadScores(id), plainNotFound, id);
});

test('every fixture of this file was written under os.tmpdir(), which is under the host root', () => {
  assert.ok(underRoot(tmpdir()), `${tmpdir()} is under ${HOST_ROOT}`);
  for (const d of made) assert.ok(d.startsWith(tmpdir()), d);
});
