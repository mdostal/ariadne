// ui-viewport-switcher: C11 sameRoute(setId, snapshotId, stateId) over hand-built crawl sets. Both
// sources (scores-set.json when current, else buildSameRoute over the member graphs) give the same
// result; the current member is never a key; members with no same-route state map to []; pending and
// unreadable members are not keys; ids are validated and nothing outside the runs root is read.
// Spec: .pHive/epics/ui-complexity-scoring/specs/ui-viewport-switcher.feature
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CrawlSetManifest } from '../src/crawl/crawl-set-types.ts';
import { measureSet } from '../src/measure/index.ts';
import { buildSameRoute, sameRouteKey } from '../src/measure/same-route.ts';
import type { SetScoresFile } from '../src/measure/scores.ts';
import type { Graph, State, ViewportClass } from '../src/model.ts';
import { createReadApi, NotFoundError } from '../src/read/index.ts';
import { writeGraphJson } from '../src/store.ts';
import { sampleGraph } from './helpers.ts';
import { importsOf } from './import-walk.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const made: string[] = [];
function tmp(prefix: string): string {
  const d = mkdtempSync(join(tmpdir(), `ariadne-same-route-${prefix}-`));
  made.push(d);
  return d;
}
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

// ---------- a hand-built 3-member set ----------

const SET_ID = 'fixture-signed-out-set-20261123T000000Z';
const snapFor = (name: string): string => `fixture-signed-out-${name}-20261123T000000Z`;
const DESKTOP = snapFor('desktop');
const TABLET = snapFor('tablet');
const MOBILE = snapFor('mobile');

type StateSpec = { id: string; route: string; dialogs?: string[]; selectedTabs?: string[] };
interface MemberSpec { name: string; cls: ViewportClass; width: number; height: number; states: StateSpec[]; pending?: boolean }

const D_HOME = 'd000000000000001';
const D_YEARLY = 'd000000000000002';
const D_MENU = 'd000000000000003';
const D_ONLY = 'd000000000000004';
const T_HOME = 'a000000000000001';
const T_YEARLY_2 = 'af00000000000009'; // graph order: af… before a0…, so the result must sort
const T_YEARLY_1 = 'a000000000000002';
const M_HOME = '3000000000000001';
const M_MENU = '3000000000000002';

const MEMBERS: MemberSpec[] = [
  { name: 'desktop', cls: 'desktop', width: 1440, height: 900, states: [
    { id: D_HOME, route: '/' },
    { id: D_YEARLY, route: '/pricing', selectedTabs: ['Yearly'] },
    { id: D_MENU, route: '/pricing', dialogs: ['Menu', 'Account'], selectedTabs: ['Yearly'] },
    { id: D_ONLY, route: '/desktop-only' },
  ] },
  { name: 'tablet', cls: 'tablet', width: 768, height: 1024, states: [
    { id: T_HOME, route: '/' },
    { id: T_YEARLY_2, route: '/pricing', selectedTabs: ['Yearly'] },
    { id: T_YEARLY_1, route: '/pricing', selectedTabs: ['Yearly'] },
  ] },
  { name: 'mobile', cls: 'mobile', width: 390, height: 844, states: [
    { id: M_HOME, route: '/' },
    // The same dialogs in another order: the same same-route key as D_MENU.
    { id: M_MENU, route: '/pricing', dialogs: ['Account', 'Menu'], selectedTabs: ['Yearly'] },
  ] },
];

function memberGraph(m: MemberSpec, setId = SET_ID): Graph {
  const g = sampleGraph();
  const tpl = g.states[0];
  g.snapshot = { ...g.snapshot, id: snapFor(m.name), target: 'fixture', crawlSet: setId,
    viewport: { name: m.name, width: m.width, height: m.height, class: m.cls } };
  g.states = m.states.map((s, i): State => ({
    ...tpl, id: s.id, route: s.route, url: `https://x.test${s.route}`, dialogs: s.dialogs ?? [], selectedTabs: s.selectedTabs ?? [],
    parent: i === 0 ? null : m.states[0].id, depth: i === 0 ? 0 : 1,
  }));
  g.edges = [];
  return g;
}

/** Writes the members' graph.json files and set.json under a fresh runs root. */
function handSet(members: MemberSpec[] = MEMBERS): { base: string; root: string; setDir: string } {
  const base = tmp('runs');
  const root = join(base, 'runs');
  for (const m of members) {
    if (m.pending) continue;
    mkdirSync(join(root, snapFor(m.name)), { recursive: true });
    writeGraphJson(memberGraph(m), join(root, snapFor(m.name), 'graph.json'));
  }
  const manifest: CrawlSetManifest = {
    setVersion: 1, id: SET_ID, target: 'fixture', role: 'signed-out', mode: 'bounded', configPath: '', configHash: 'c'.repeat(64),
    createdAt: '2026-11-23T00:00:00.000Z',
    viewports: members.map((m) => ({ name: m.name, width: m.width, height: m.height, class: m.cls, source: 'preset' as const })),
    members: members.map((m) => m.pending
      ? { viewportName: m.name, snapshotId: null, runDir: null, status: 'pending' as const }
      : { viewportName: m.name, snapshotId: snapFor(m.name), runDir: '/nonexistent/elsewhere', status: 'complete' as const }),
    status: members.some((m) => m.pending) ? 'unfinished' : 'complete',
    breakpoints: null,
  };
  const setDir = join(root, 'sets', SET_ID);
  mkdirSync(setDir, { recursive: true });
  writeFileSync(join(setDir, 'set.json'), JSON.stringify(manifest, null, 2));
  return { base, root, setDir };
}

const api = (root: string) => createReadApi({ runsRoot: root, home: join(root, '..', 'home') });
const isNotFound = (e: unknown): boolean => e instanceof NotFoundError && e.code === 'not-found';
const setFile = (setDir: string): SetScoresFile => JSON.parse(readFileSync(join(setDir, 'scores-set.json'), 'utf8')) as SetScoresFile;
const writeSetFile = (setDir: string, f: unknown): void => writeFileSync(join(setDir, 'scores-set.json'), JSON.stringify(f, null, 2));

/** Every (member, state) pair of MEMBERS. */
const ALL_STATES: [string, string][] = MEMBERS.flatMap((m) => m.states.map((s): [string, string] => [snapFor(m.name), s.id]));

/** The expected result, from buildSameRoute itself: the lookup the C11 contract describes. */
function expected(members: MemberSpec[], snapshotId: string, stateId: string): Record<string, string[]> {
  const index = buildSameRoute(members.filter((m) => !m.pending).map((m) => ({
    snapshotId: snapFor(m.name),
    states: m.states.map((s) => ({ id: s.id, route: s.route, dialogs: s.dialogs ?? [], selectedTabs: s.selectedTabs ?? [] })),
  })));
  const src = members.flatMap((m) => m.states.map((s) => ({ m, s }))).find((x) => snapFor(x.m.name) === snapshotId && x.s.id === stateId)!;
  const key = sameRouteKey({ route: src.s.route, dialogs: src.s.dialogs ?? [], selectedTabs: src.s.selectedTabs ?? [] });
  const out: Record<string, string[]> = {};
  for (const m of members) if (!m.pending && snapFor(m.name) !== snapshotId) out[snapFor(m.name)] = index[key][snapFor(m.name)] ?? [];
  return out;
}

/**
 * scores-set.json's sameRoute with every entry for DESKTOP's home key replaced by a marked list that
 * the member graphs cannot produce. Shape and hashes stay valid, so a reader that uses the file
 * returns the mark, and one that computes from the graphs does not.
 */
function markIndex(setDir: string): SetScoresFile {
  const f = setFile(setDir);
  f.sameRoute['/||'][TABLET] = ['ffffffffffffff01', 'ffffffffffffff02'];
  writeSetFile(setDir, f);
  return f;
}
const MARKED = { [TABLET]: ['ffffffffffffff01', 'ffffffffffffff02'], [MOBILE]: [M_HOME] };
const COMPUTED_HOME = { [TABLET]: [T_HOME], [MOBILE]: [M_HOME] };

// ---------- computed from the member graphs ----------

test('AC1: an unmeasured set: one key per OTHER member, sorted state ids with the same key, [] for no match', () => {
  const { root } = handSet();
  const a = api(root);
  assert.deepEqual(a.sameRoute(SET_ID, DESKTOP, D_HOME), { [TABLET]: [T_HOME], [MOBILE]: [M_HOME] });
  assert.deepEqual(a.sameRoute(SET_ID, DESKTOP, D_YEARLY), { [TABLET]: [T_YEARLY_1, T_YEARLY_2], [MOBILE]: [] }, 'sorted, not graph order');
  assert.deepEqual(a.sameRoute(SET_ID, DESKTOP, D_MENU), { [TABLET]: [], [MOBILE]: [M_MENU] }, 'dialogs compare sorted');
  assert.deepEqual(a.sameRoute(SET_ID, DESKTOP, D_ONLY), { [TABLET]: [], [MOBILE]: [] });
  assert.deepEqual(Object.keys(a.sameRoute(SET_ID, DESKTOP, D_HOME)), [TABLET, MOBILE], 'set order; the current snapshot is not a key');
  assert.deepEqual(a.sameRoute(SET_ID, TABLET, T_YEARLY_2), { [DESKTOP]: [D_YEARLY], [MOBILE]: [] });
  assert.deepEqual(Object.keys(a.sameRoute(SET_ID, MOBILE, M_MENU)), [DESKTOP, TABLET]);
  for (const [snap, state] of ALL_STATES) assert.deepEqual(a.sameRoute(SET_ID, snap, state), expected(MEMBERS, snap, state), `${snap} ${state}`);
  assert.ok(!existsSetFile(root), 'sameRoute writes nothing');
});

const existsSetFile = (root: string): boolean => {
  try {
    readFileSync(join(root, 'sets', SET_ID, 'scores-set.json'));
    return true;
  } catch {
    return false;
  }
};

test('a returned list is a copy: changing it does not change the next answer', () => {
  const { root } = handSet();
  const a = api(root);
  a.sameRoute(SET_ID, DESKTOP, D_YEARLY)[TABLET].push('x');
  assert.deepEqual(a.sameRoute(SET_ID, DESKTOP, D_YEARLY)[TABLET], [T_YEARLY_1, T_YEARLY_2]);
});

// ---------- scores-set.json, when current ----------

test('AC1: a measured set reads scores-set.json, and both sources return identical results for every state', () => {
  const { root, setDir } = handSet();
  const a = api(root);
  const computed = ALL_STATES.map(([snap, state]) => a.sameRoute(SET_ID, snap, state));
  measureSet({ root, setId: SET_ID });
  const fromFile = ALL_STATES.map(([snap, state]) => a.sameRoute(SET_ID, snap, state));
  assert.deepEqual(fromFile, computed);
  // The file is what was read: a marked index (hashes untouched) is what comes back.
  markIndex(setDir);
  assert.deepEqual(a.sameRoute(SET_ID, DESKTOP, D_HOME), MARKED);
  // Removing the file falls back to the graphs.
  rmSync(join(setDir, 'scores-set.json'));
  assert.deepEqual(a.sameRoute(SET_ID, DESKTOP, D_HOME), COMPUTED_HOME);
});

test('[SEC MOD-4] state ids from a current scores-set.json that are not isStateId are dropped', () => {
  const { root, setDir } = handSet();
  measureSet({ root, setId: SET_ID });
  const f = setFile(setDir);
  // Sorted with no repeats, so the file still passes setScoresFileError; only the id syntax is wrong.
  f.sameRoute['/||'][TABLET] = ['../../etc/passwd', 'FFFFFFFFFFFFFFFF', T_HOME, 'ffffffffffffff01'];
  writeSetFile(setDir, f);
  assert.deepEqual(api(root).sameRoute(SET_ID, DESKTOP, D_HOME), { [TABLET]: [T_HOME, 'ffffffffffffff01'], [MOBILE]: [M_HOME] });
});

test('a scores-set.json that is not current is never used: changed graph bytes, another set, malformed, a missing member, a symlink', () => {
  const cases: [string, (r: { root: string; setDir: string; base: string }) => void][] = [
    ['a member graph.json changed after measure', ({ root }) => {
      const p = join(root, TABLET, 'graph.json');
      writeFileSync(p, `${JSON.stringify(JSON.parse(readFileSync(p, 'utf8')))}\n`);
    }],
    ['another set id', ({ setDir }) => writeSetFile(setDir, { ...setFile(setDir), setId: 'other-signed-out-set-20261123T000000Z' })],
    ['malformed JSON', ({ setDir }) => writeFileSync(join(setDir, 'scores-set.json'), '{"scoresVersion": 1,')],
    ['not a SetScoresFile', ({ setDir }) => writeSetFile(setDir, { ...setFile(setDir), sameRoute: [] })],
    ['a crawled member is missing from it', ({ setDir }) => {
      const f = setFile(setDir);
      f.members = f.members.filter((m) => m.snapshotId !== MOBILE);
      for (const bySnap of Object.values(f.sameRoute)) delete bySnap[MOBILE];
      for (const k of Object.keys(f.sameRoute)) if (Object.keys(f.sameRoute[k]).length === 0) delete f.sameRoute[k];
      writeSetFile(setDir, f);
    }],
    ['scores-set.json is a symlink (to a current copy outside the runs root)', ({ setDir, base }) => {
      renameSync(join(setDir, 'scores-set.json'), join(base, 'outside-scores-set.json'));
      symlinkSync(join(base, 'outside-scores-set.json'), join(setDir, 'scores-set.json'));
    }],
  ];
  for (const [why, change] of cases) {
    const r = handSet();
    measureSet({ root: r.root, setId: SET_ID });
    markIndex(r.setDir);
    assert.deepEqual(api(r.root).sameRoute(SET_ID, DESKTOP, D_HOME), MARKED, `${why}: the marked file is used before the change`);
    change(r);
    assert.deepEqual(api(r.root).sameRoute(SET_ID, DESKTOP, D_HOME), COMPUTED_HOME, why);
  }
});

// ---------- members that are not keys ----------

test('pending members, unreadable graphs and graphs of another set are not keys; a running member is read from its checkpoint', () => {
  // Mobile pending.
  const pending = handSet(MEMBERS.map((m) => (m.name === 'mobile' ? { ...m, pending: true } : m)));
  assert.deepEqual(api(pending.root).sameRoute(SET_ID, DESKTOP, D_HOME), { [TABLET]: [T_HOME] });
  // Tablet's graph.json corrupt: left out; the others still answer.
  const corrupt = handSet();
  writeFileSync(join(corrupt.root, TABLET, 'graph.json'), '{ not json');
  assert.deepEqual(api(corrupt.root).sameRoute(SET_ID, DESKTOP, D_HOME), { [MOBILE]: [M_HOME] });
  // Tablet's graph says it belongs to another crawl set (the rule measureSet applies).
  const foreign = handSet();
  writeGraphJson(memberGraph(MEMBERS[1], 'other-signed-out-set-20261123T000000Z'), join(foreign.root, TABLET, 'graph.json'));
  assert.deepEqual(api(foreign.root).sameRoute(SET_ID, DESKTOP, D_HOME), { [MOBILE]: [M_HOME] });
  // Tablet still crawling: only checkpoint.json, in the crawler's shape. It is read and is a key.
  const running = handSet();
  rmSync(join(running.root, TABLET, 'graph.json'));
  writeFileSync(join(running.root, TABLET, 'checkpoint.json'), JSON.stringify({ graph: memberGraph(MEMBERS[1]), queue: [], sigParts: {} }));
  assert.deepEqual(api(running.root).sameRoute(SET_ID, DESKTOP, D_YEARLY), { [TABLET]: [T_YEARLY_1, T_YEARLY_2], [MOBILE]: [] });
  // A member with neither file is left out.
  const empty = handSet();
  rmSync(join(empty.root, MOBILE, 'graph.json'));
  assert.deepEqual(api(empty.root).sameRoute(SET_ID, DESKTOP, D_HOME), { [TABLET]: [T_HOME] });
});

// ---------- SEC MOD-4 ----------

test('[SEC MOD-4] every id is validated and nothing outside the runs root is read: each refusal is NotFoundError', () => {
  const { base, root, setDir } = handSet();
  // A valid set and a valid snapshot outside the runs root, each reachable only through a path or a symlink.
  const OUT_SET = 'outside-signed-out-set-20261123T000000Z';
  const outsideSet = join(base, 'outside-sets', OUT_SET);
  mkdirSync(outsideSet, { recursive: true });
  writeFileSync(join(outsideSet, 'set.json'), readFileSync(join(setDir, 'set.json'), 'utf8').replace(SET_ID, OUT_SET));
  symlinkSync(outsideSet, join(root, 'sets', OUT_SET));
  // A set whose desktop member directory is a symlink to a valid snapshot outside the runs root.
  const LINK_SET = 'linked-signed-out-set-20261123T000000Z';
  const LINK_SNAP = 'linked-signed-out-desktop-20261123T000000Z';
  mkdirSync(join(base, 'outside-snap'));
  writeGraphJson({ ...memberGraph(MEMBERS[0], LINK_SET), snapshot: { ...memberGraph(MEMBERS[0], LINK_SET).snapshot, id: LINK_SNAP } }, join(base, 'outside-snap', 'graph.json'));
  symlinkSync(join(base, 'outside-snap'), join(root, LINK_SNAP));
  mkdirSync(join(root, 'sets', LINK_SET));
  const linkManifest = JSON.parse(readFileSync(join(setDir, 'set.json'), 'utf8')) as CrawlSetManifest;
  linkManifest.id = LINK_SET;
  linkManifest.members[0].snapshotId = LINK_SNAP;
  writeFileSync(join(root, 'sets', LINK_SET, 'set.json'), JSON.stringify(linkManifest));
  // A snapshot in the runs root that is not a member of SET_ID.
  const STRANGER = 'stranger-signed-out-desktop-20261123T000000Z';
  mkdirSync(join(root, STRANGER));
  writeGraphJson({ ...memberGraph(MEMBERS[0]), snapshot: { ...memberGraph(MEMBERS[0]).snapshot, id: STRANGER } }, join(root, STRANGER, 'graph.json'));

  const a = api(root);
  const refused: [string, unknown[]][] = [
    ["'..' as the set id", ['../x', DESKTOP, D_HOME]],
    ['an absolute path to a valid set directory', [outsideSet, DESKTOP, D_HOME]],
    ['a valid set id whose directory is a symlink out of the runs root', [OUT_SET, DESKTOP, D_HOME]],
    ['a 300-character set id', ['a'.repeat(290) + '-set-20261123T000000Z', DESKTOP, D_HOME]],
    ['a set id that is not a string', [42, DESKTOP, D_HOME]],
    ["'..' as the snapshot id", [SET_ID, '../x', D_HOME]],
    ['an absolute path as the snapshot id', [SET_ID, join(root, DESKTOP), D_HOME]],
    ['a member directory that is a symlink out of the runs root', [LINK_SET, LINK_SNAP, D_HOME]],
    ['a snapshot that is not a member of the set', [SET_ID, STRANGER, D_HOME]],
    ["'..' as the state id", [SET_ID, DESKTOP, '../x']],
    ['an upper-case state id', [SET_ID, DESKTOP, D_HOME.toUpperCase().replace(/[0-9]/, 'A')]],
    ['an unknown state', [SET_ID, DESKTOP, 'ffffffffffffffff']],
    ['a state of another member', [SET_ID, DESKTOP, T_HOME]],
    ['an unknown set', ['nowhere-signed-out-set-20261123T000000Z', DESKTOP, D_HOME]],
  ];
  const call = a.sameRoute as (...args: unknown[]) => unknown;
  for (const [why, args] of refused) assert.throws(() => call(...args), isNotFound, why);
  // The control: the well-formed call works on the same root.
  assert.deepEqual(a.sameRoute(SET_ID, DESKTOP, D_HOME), COMPUTED_HOME);
});

// ---------- one rule ----------

test('src/read/sets.ts imports the same-route rule from src/measure/same-route.ts and does not restate it', () => {
  const sets = readFileSync(join(REPO, 'src', 'read', 'sets.ts'), 'utf8');
  assert.ok(importsOf(join(REPO, 'src', 'read', 'sets.ts')).specifiers.includes('../measure/same-route.ts'), 'imports same-route.ts');
  assert.match(sets, /import \{ buildSameRoute, type SameRouteMember \} from '\.\.\/measure\/same-route\.ts'/);
  assert.doesNotMatch(sets, /sort\(\)\.join\(','\)/, 'no second copy of the key');
  const same = readFileSync(join(REPO, 'src', 'measure', 'same-route.ts'), 'utf8');
  for (const line of same.split('\n').filter((l) => /^import /.test(l))) assert.match(line, /^import type /, `same-route.ts stays type-only: ${line}`);
});
