// flows-accept-cli: `ariadne flows list|accept|reject|rename|export`, the overlay accept loop (C6
// acceptedFlows / suggestionStatus through src/crawl/overlay.ts), C11 loadSuggestions, the export to
// a measure config, the single writer of suggestions.json, an accept during a live fixture crawl, and
// measure picking accepted flows up. Specs: .pHive/epics/ui-complexity-scoring/specs/flows-accept-cli.feature.
// The hostile-input rows of loadSuggestions are in READ_INPUT_CASES (test/read.test.ts).
//
// Every test points ARIADNE_HOME and ARIADNE_RUNS at fresh directories under TMPDIR (the host root,
// scripts/env.sh), for this process and for the CLI processes it spawns (argv arrays, no shell).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildConfig, type CrawlConfig } from '../src/config.ts';
import { Crawler } from '../src/crawler.ts';
import type { CheckpointV2 } from '../src/crawl/frontier.ts';
import {
  acceptSuggestion, newFlowIdError, overlayHash, readOverlay, rejectSuggestion, renameAcceptedFlow, RenameRefusedError, upsertPriority, withOverlayLock, writeOverlay,
  type Overlay,
} from '../src/crawl/overlay.ts';
import { validateMeasureConfig, withAcceptedFlows, type FlowDecl, type MeasureConfig } from '../src/measure/config.ts';
import type { StateMatcher } from '../src/measure/matcher.ts';
import { scoreOf, suggestionId, suggestionsFile, type Suggestion, type SuggestRule } from '../src/measure/suggest.ts';
import type { ScoresFile } from '../src/measure/scores.ts';
import { measureRun } from '../src/measure/index.ts';
import type { Graph } from '../src/model.ts';
import { writeGraphJson } from '../src/store.ts';
import { sampleGraph } from './helpers.ts';
import { createReadApi, NotFoundError } from '../src/read/index.ts';
import { startFixture, type Fixture } from './fixtures/server.ts';
import { underRoot } from './helpers/host-root.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const made: string[] = [];
function tmp(prefix: string): string {
  const d = mkdtempSync(join(tmpdir(), `ariadne-flows-${prefix}-`));
  made.push(d);
  return d;
}
const saved = { home: process.env.ARIADNE_HOME, runs: process.env.ARIADNE_RUNS };

interface Env { home: string; runs: string }
/** A fresh ARIADNE_HOME (not created yet) and runs root for this process; returned for the CLI's env. */
function freshEnv(): Env {
  const base = tmp('env');
  const env = { home: join(base, 'home'), runs: join(base, 'runs') };
  mkdirSync(env.runs);
  process.env.ARIADNE_HOME = env.home;
  process.env.ARIADNE_RUNS = env.runs;
  return env;
}

let fx: Fixture;
before(async () => { fx = await startFixture(); });
after(async () => {
  await fx.close();
  for (const [k, v] of [['ARIADNE_HOME', saved.home], ['ARIADNE_RUNS', saved.runs]] as const) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

const gitStatus = (): string => spawnSync('git', ['status', '--porcelain'], { cwd: REPO, encoding: 'utf8' }).stdout;

// ---------- the CLI ----------

interface CliRun { code: number | null; stdout: string; stderr: string; json: { ok: boolean; data?: unknown; error?: { code: string; message: string } } | null }

function cli(env: Env, args: string[], extra: NodeJS.ProcessEnv = {}): CliRun {
  const e: NodeJS.ProcessEnv = { ...process.env, ARIADNE_HOME: env.home, ARIADNE_RUNS: env.runs, ...extra };
  delete e.NODE_TEST_CONTEXT;
  delete e.ARIADNE_LOCK;
  if (!('ARIADNE_CALLER' in extra)) delete e.ARIADNE_CALLER;
  const r = spawnSync(process.execPath, ['--import', 'tsx', 'src/cli.ts', ...args], { cwd: REPO, env: e, encoding: 'utf8' });
  let json: CliRun['json'] = null;
  try {
    json = JSON.parse(r.stdout);
  } catch {
    /* not --json */
  }
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, json };
}
const flows = (env: Env, args: string[], extra?: NodeJS.ProcessEnv): CliRun => cli(env, ['flows', ...args], extra);

/** Runs an ES module snippet in a child process with ARIADNE_HOME = `home`; returns its stdout. */
function inChild(home: string, code: string, arg = ''): { status: number | null; stdout: string; stderr: string } {
  return spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', code, arg], {
    cwd: REPO, env: { ...process.env, ARIADNE_HOME: home }, encoding: 'utf8',
  });
}

// ---------- a crawl set with suggestions ----------

/** A valid C6 Suggestion of snapshot `snapshotId` (its id derived from `to` and `routePrefix`). */
function sugg(to: StateMatcher, routePrefix: string, name: string, snapshotId: string, rules: SuggestRule[] = ['verb'], from: StateMatcher = { route: '/v2' }): Suggestion {
  const evidence = rules.map((rule, i) => ({ rule, stateId: `${i}`.padStart(16, '0'), detail: `${rule}: ${name}` }));
  return { id: suggestionId(to, routePrefix), routePrefix, name, from, to, evidence, featureId: null, score: scoreOf(evidence), firstSeenAt: '2026-11-24T00:00:00.000Z', snapshotId };
}

interface Member { name: string; cls: 'desktop' | 'tablet' | 'mobile'; snapshotId: string; suggestions: Suggestion[] | null }

/** Writes runs/sets/<setId>/set.json and each member's runs/<snapshotId>/suggestions.json (null: none). */
function writeSet(runs: string, setId: string, target: string, members: Member[]): void {
  const size = { desktop: [1440, 900], tablet: [834, 1112], mobile: [390, 844] } as const;
  mkdirSync(join(runs, 'sets', setId), { recursive: true });
  writeFileSync(join(runs, 'sets', setId, 'set.json'), JSON.stringify({
    setVersion: 1, id: setId, target, role: 'signed-out', mode: 'bounded', configPath: 'c.json', configHash: 'x',
    createdAt: '2026-11-24T00:00:00Z', status: 'complete', breakpoints: null,
    viewports: members.map((m) => ({ name: m.name, class: m.cls, width: size[m.cls][0], height: size[m.cls][1], isMobile: m.cls === 'mobile', hasTouch: m.cls === 'mobile', source: 'preset' })),
    members: members.map((m) => ({ viewportName: m.name, snapshotId: m.snapshotId, runDir: null, status: 'complete' })),
  }));
  for (const m of members) {
    if (m.suggestions === null) continue;
    mkdirSync(join(runs, m.snapshotId), { recursive: true });
    writeFileSync(join(runs, m.snapshotId, 'suggestions.json'), JSON.stringify(suggestionsFile(m.snapshotId, setId, m.suggestions.map((s) => ({ ...s, snapshotId: m.snapshotId }))), null, 2));
  }
}

const SET = 'fixture-signed-out-set-20261124T000000Z';
const NEW_CAMPAIGN: StateMatcher = { control: { role: 'button', name: 'New campaign' } };
const PUBLISH: StateMatcher = { control: { role: 'button', name: 'Publish' } };
const SAVE: StateMatcher = { control: { role: 'button', name: 'Save settings' } };
const S = suggestionId(PUBLISH, '/v2/campaigns');
const R = suggestionId(SAVE, '/v2/settings');
const T = suggestionId(NEW_CAMPAIGN, '/v2/campaigns');
const CREATE_DIALOG: StateMatcher = { dialog: 'Create campaign' };
const D = suggestionId(CREATE_DIALOG, '/v2/campaigns');

/** Set SET: desktop, tablet and mobile all found S and R; only tablet found T. Returns the suggestions.json paths. */
function standardSet(env: Env): string[] {
  const forSnap = (snap: string, withT: boolean): Suggestion[] => [
    sugg(PUBLISH, '/v2/campaigns', 'Publish', snap, ['form-submit', 'wizard']),
    sugg(SAVE, '/v2/settings', 'Save settings', snap, ['form-submit']),
    ...(withT ? [sugg(NEW_CAMPAIGN, '/v2/campaigns', 'New campaign', snap)] : []),
  ];
  writeSet(env.runs, SET, 'fixture', [
    { name: 'desktop', cls: 'desktop', snapshotId: 'snap-d', suggestions: forSnap('snap-d', false) },
    { name: 'tablet', cls: 'tablet', snapshotId: 'snap-t', suggestions: forSnap('snap-t', true) },
    { name: 'mobile', cls: 'mobile', snapshotId: 'snap-m', suggestions: forSnap('snap-m', false) },
  ]);
  return ['snap-d', 'snap-t', 'snap-m'].map((s) => join(env.runs, s, 'suggestions.json'));
}

const overlayFile = (env: Env, target = 'fixture'): string => join(env.home, 'targets', target, 'overlay.json');
const readFile = (env: Env, target = 'fixture'): Overlay => JSON.parse(readFileSync(overlayFile(env, target), 'utf8')) as Overlay;
const bytesOf = (paths: string[]): Buffer[] => paths.map((p) => readFileSync(p));

// ---------- AC1, AC2, AC9 ----------

test('AC1 + AC2: accept writes a sugg- FlowDecl and the status; accept is idempotent; reject removes the flow', () => {
  const env = freshEnv();
  standardSet(env);
  const r = flows(env, ['accept', S, '--set', SET, '--priority', '3', '--json']);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.json?.ok, true);
  assert.deepEqual(r.json?.data, { suggestionId: S, flowId: `sugg-${S.slice(0, 8)}`, target: 'fixture', priority: 3, changed: true });
  const o = readFile(env);
  assert.equal(o.acceptedFlows.length, 1);
  const { acceptedAt, ...flow } = o.acceptedFlows[0];
  assert.deepEqual(flow, { id: `sugg-${S.slice(0, 8)}`, name: 'Publish', from: { route: '/v2' }, to: PUBLISH, fromSuggestion: S, priority: 3 });
  assert.ok(!Number.isNaN(Date.parse(acceptedAt)));
  assert.deepEqual(Object.keys(o.suggestionStatus), [S]);
  const { at, ...status } = o.suggestionStatus[S];
  assert.deepEqual(status, { status: 'accepted', priority: 3 });
  assert.equal(at, acceptedAt);
  assert.equal(statSync(overlayFile(env)).mode & 0o777, 0o600);
  assert.ok(!existsSync(join(env.home, 'targets', 'fixture', 'overlay.lock')), 'the overlay lock is released');

  // Accepting again (twice) leaves exactly one entry; the same decision writes nothing.
  const before = readFileSync(overlayFile(env));
  for (let i = 0; i < 2; i++) {
    const again = flows(env, ['accept', S, `--set=${SET}`, '--priority=3', '--json']);
    assert.equal(again.code, 0, again.stderr);
    assert.equal((again.json?.data as { changed: boolean }).changed, false);
  }
  assert.deepEqual(readFileSync(overlayFile(env)), before, 'an unchanged decision keeps overlayHash');
  const re = flows(env, ['accept', S, `--set=${SET}`, '--json']);
  assert.equal(re.code, 0, re.stderr);
  const o2 = readFile(env);
  assert.deepEqual(o2.acceptedFlows.map((f) => [f.id, f.priority, f.acceptedAt]), [[`sugg-${S.slice(0, 8)}`, null, acceptedAt]], 'one entry, updated in place');
  assert.equal(o2.suggestionStatus[S].priority, null);

  const rej = flows(env, ['reject', S, '--set', SET, '--json']);
  assert.equal(rej.code, 0, rej.stderr);
  assert.deepEqual(rej.json?.data, { suggestionId: S, target: 'fixture', removedFlowId: `sugg-${S.slice(0, 8)}`, changed: true });
  const o3 = readFile(env);
  assert.equal(o3.suggestionStatus[S].status, 'rejected');
  assert.equal(o3.suggestionStatus[S].priority, null);
  assert.deepEqual(o3.acceptedFlows, [], 'the sugg- flow is gone');

  // Accept after reject, twice: back to accepted with exactly one flow.
  assert.equal(flows(env, ['accept', S, '--set', SET]).code, 0);
  assert.equal(flows(env, ['accept', S, '--set', SET]).code, 0);
  const o4 = readFile(env);
  assert.equal(o4.acceptedFlows.filter((f) => f.id.startsWith('sugg-')).length, 1);
  assert.equal(o4.suggestionStatus[S].status, 'accepted');
});

test('AC9: an unknown suggestion id or set is {ok: false, error: {code: "not-found"}} with a non-zero exit, for every subcommand', () => {
  const env = freshEnv();
  standardSet(env);
  const missingSet = 'fixture-signed-out-set-20991231T000000Z';
  const cases: string[][] = [
    ['list', '--set', missingSet, '--json'],
    ['accept', '0123456789abcdef', '--set', SET, '--json'],
    ['accept', S, '--set', missingSet, '--json'],
    ['reject', '0123456789abcdef', '--set', SET, '--json'],
    ['reject', S, '--set', missingSet, '--json'],
    ['rename', 'sugg-00000000', 'x-y', '--target', 'fixture', '--json'],
    ['export', '--target', 'fixture', '--out', join(tmp('missing'), 'fixture.measure.json'), '--json'],
    // export's default --out: configs/fixture.measure.json of the checkout does not exist.
    ['export', '--target', 'fixture', '--json'],
  ];
  for (const args of cases) {
    const r = flows(env, args);
    assert.notEqual(r.code, 0, args.join(' '));
    assert.equal(r.json?.ok, false, args.join(' '));
    assert.equal(r.json?.error?.code, 'not-found', `${args.join(' ')}: ${r.stdout}`);
  }
  assert.ok(!existsSync(overlayFile(env)), 'nothing was written');
  assert.ok(!existsSync(join(REPO, 'configs', 'fixture.measure.json')));
});

// ---------- AC3: loadSuggestions ----------

test('AC3: loadSuggestions dedupes across viewports, unions viewports, and joins the overlay status (new, accepted, rejected)', () => {
  const env = freshEnv();
  standardSet(env);
  const api = createReadApi({ runsRoot: env.runs, home: env.home });
  const first = api.loadSuggestions(SET);
  assert.deepEqual(first.map((s) => [s.id, s.status, s.viewports]).sort(), [
    [R, 'new', ['desktop', 'tablet', 'mobile']],
    [S, 'new', ['desktop', 'tablet', 'mobile']],
    [T, 'new', ['tablet']],
  ].sort());
  // Ranked by score: Publish (wizard + form-submit) first.
  assert.equal(first[0].id, S);
  const s = first[0];
  assert.equal(s.snapshotId, 'snap-d', 'the first member that has it gives the row');
  assert.deepEqual(Object.keys(s).sort(), ['evidence', 'featureId', 'firstSeenAt', 'from', 'id', 'name', 'routePrefix', 'score', 'snapshotId', 'status', 'to', 'viewports'].sort());

  assert.equal(flows(env, ['accept', S, '--set', SET]).code, 0);
  assert.equal(flows(env, ['reject', R, '--set', SET]).code, 0);
  const second = new Map(api.loadSuggestions(SET).map((x) => [x.id, x.status]));
  assert.deepEqual([second.get(S), second.get(R), second.get(T)], ['accepted', 'rejected', 'new'], 'rejected ones are listed too');

  // `flows list` is the same data, filtered by --status.
  const all = flows(env, ['list', '--set', SET, '--json']);
  assert.equal(all.code, 0, all.stderr);
  assert.deepEqual((all.json?.data as { id: string }[]).map((x) => x.id), api.loadSuggestions(SET).map((x) => x.id));
  for (const [status, ids] of [['new', [T]], ['accepted', [S]], ['rejected', [R]]] as const) {
    const r = flows(env, ['list', `--set=${SET}`, `--status=${status}`, '--json']);
    assert.deepEqual((r.json?.data as { id: string }[]).map((x) => x.id), ids, status);
  }
  assert.equal(flows(env, ['list', '--set', SET, '--status', 'maybe', '--json']).code, 2);
});

test('[SEC MOD-4] loadSuggestions: a hostile set id is not-found; a member directory or suggestions.json symlinked out of the runs root is skipped', () => {
  const env = freshEnv();
  const outside = tmp('outside');
  const setId = 'fixture-signed-out-set-20261124T010000Z';
  writeSet(env.runs, setId, 'fixture', [
    { name: 'desktop', cls: 'desktop', snapshotId: 'snap-ok', suggestions: [sugg(PUBLISH, '/v2/campaigns', 'Publish', 'snap-ok')] },
    { name: 'tablet', cls: 'tablet', snapshotId: 'snap-dir-link', suggestions: null },
    { name: 'mobile', cls: 'mobile', snapshotId: 'snap-file-link', suggestions: null },
  ]);
  // Valid files outside the runs root, each for the member that links to it: only confinement keeps them out.
  for (const snap of ['snap-dir-link', 'snap-file-link']) {
    mkdirSync(join(outside, snap));
    writeFileSync(join(outside, snap, 'suggestions.json'), JSON.stringify(suggestionsFile(snap, setId, [sugg(SAVE, '/v2/settings', 'Save settings', snap)])));
  }
  symlinkSync(join(outside, 'snap-dir-link'), join(env.runs, 'snap-dir-link'));
  mkdirSync(join(env.runs, 'snap-file-link'));
  symlinkSync(join(outside, 'snap-file-link', 'suggestions.json'), join(env.runs, 'snap-file-link', 'suggestions.json'));
  // A set directory symlinked out of the runs root, holding a valid set.
  const linkedSet = 'linked-signed-out-set-20261124T010000Z';
  writeSet(outside, linkedSet, 'linked', [{ name: 'desktop', cls: 'desktop', snapshotId: 'snap-ok', suggestions: null }]);
  symlinkSync(join(outside, 'sets', linkedSet), join(env.runs, 'sets', linkedSet));

  const api = createReadApi({ runsRoot: env.runs, home: env.home });
  const list = api.loadSuggestions(setId);
  assert.deepEqual(list.map((s) => [s.id, s.viewports]), [[S, ['desktop']]], 'the linked members are skipped');
  for (const bad of ['../x', join(outside, 'sets', linkedSet), linkedSet, 'a'.repeat(290) + '-set-20261124T000000Z', '', 'Fixture-signed-out-set-20261124T010000Z']) {
    assert.throws(() => api.loadSuggestions(bad), (e) => e instanceof NotFoundError && e.code === 'not-found', bad);
  }
  // The CLI reads through the same function.
  const r = flows(env, ['list', '--set', setId, '--json']);
  assert.deepEqual((r.json?.data as { id: string }[]).map((x) => x.id), [S]);
  assert.equal(flows(env, ['list', '--set', linkedSet, '--json']).json?.error?.code, 'not-found');
  assert.equal(flows(env, ['list', '--set', '../x', '--json']).code, 2, 'a path is not a set id');
});

// ---------- AC4: rename ----------

test('AC4: rename while unrated; invalid, taken, sugg- and auto: ids are refused with invalid-config; a rated flow keeps its id', () => {
  const env = freshEnv();
  standardSet(env);
  assert.equal(flows(env, ['accept', S, '--set', SET, '--priority', '7']).code, 0);
  assert.equal(flows(env, ['accept', T, '--set', SET]).code, 0);
  const sId = `sugg-${S.slice(0, 8)}`;
  const tId = `sugg-${T.slice(0, 8)}`;
  for (const [args, why] of [
    [[sId, 'Signup_Start'], 'not a slug'],
    [[sId, 'signup--start'], 'double hyphen'],
    [[sId, 'a'.repeat(65)], 'longer than 64'],
    [[sId, tId], 'an existing id'],
    [[sId, 'sugg-12345678'], 'a sugg- id'],
    [[sId, 'auto:0123456789abcdef'], 'an auto: id'],
    [['auto:0123456789abcdef', 'signup-start'], 'an auto: flow'],
  ] as const) {
    const r = flows(env, ['rename', '--target', 'fixture', '--json', '--', ...args]);
    assert.equal(r.code, 2, `${why}: ${r.stdout}${r.stderr}`);
    assert.equal(r.json?.error?.code, 'invalid-config', why);
  }
  assert.deepEqual(readFile(env).acceptedFlows.map((f) => f.id), [sId, tId], 'nothing renamed');

  // No ratings file: allowed. fromSuggestion, priority and the status are kept.
  const ok = flows(env, ['rename', sId, 'signup-start', '--target', 'fixture', '--json']);
  assert.equal(ok.code, 0, ok.stderr);
  assert.deepEqual(ok.json?.data, { from: sId, to: 'signup-start', target: 'fixture' });
  const o = readFile(env);
  assert.deepEqual(o.acceptedFlows.map((f) => [f.id, f.fromSuggestion, f.priority]), [['signup-start', S, 7], [tId, T, null]]);
  assert.equal(o.suggestionStatus[S].status, 'accepted');
  // Accept follows the flow by fromSuggestion, whatever its id now is.
  assert.equal(flows(env, ['accept', S, '--set', SET, '--priority', '2']).code, 0);
  assert.deepEqual(readFile(env).acceptedFlows.map((f) => [f.id, f.priority]), [['signup-start', 2], [tId, null]], 'no second entry for S');

  // A ratings file that does not mention the flow: still allowed. One that does: refused.
  mkdirSync(join(env.home, 'ratings'), { recursive: true });
  writeFileSync(join(env.home, 'ratings', 'fixture.jsonl'), `${JSON.stringify({ subjectId: 'other-flow', rating: 3 })}\n\n`);
  assert.equal(flows(env, ['rename', 'signup-start', 'signup-begin', '--target', 'fixture']).code, 0);
  writeFileSync(join(env.home, 'ratings', 'fixture.jsonl'), `${JSON.stringify({ subjectId: 'other-flow' })}\n${JSON.stringify({ subjectId: 'signup-begin', rating: 4 })}\n`);
  const rated = flows(env, ['rename', 'signup-begin', 'signup-later', '--target', 'fixture', '--json']);
  assert.equal(rated.code, 2);
  assert.equal(rated.json?.error?.code, 'invalid-config');
  assert.match(rated.json?.error?.message ?? '', /rating/);
  assert.ok(readFile(env).acceptedFlows.some((f) => f.id === 'signup-begin'));
  // A ratings line that is not JSON: whether the flow is rated cannot be told, so it is refused.
  writeFileSync(join(env.home, 'ratings', 'fixture.jsonl'), '{not json\n');
  assert.equal(flows(env, ['rename', 'signup-begin', 'signup-later', '--target', 'fixture', '--json']).json?.error?.code, 'invalid-config');

  // The module: a file flow id is taken too; an unknown flow is not-found.
  assert.throws(() => renameAcceptedFlow('fixture', tId, 'from-file', { fileFlowIds: new Set(['from-file']), isRated: () => false }), (e) => e instanceof RenameRefusedError && e.reason === 'taken');
  assert.throws(() => renameAcceptedFlow('fixture', 'nope', 'x-y', { fileFlowIds: new Set(), isRated: () => false }), (e) => e instanceof RenameRefusedError && e.reason === 'not-found');
  assert.equal(newFlowIdError('signup-start'), null);
  assert.match(newFlowIdError('-x') ?? '', /slug/);
});

test('AC4: rename refuses an id of the measure config next to a crawl set\'s crawl config, not only configs/<target>.measure.json', () => {
  const env = freshEnv();
  standardSet(env);
  const cfgDir = tmp('crawl-config');
  const flayr = JSON.parse(readFileSync(join(REPO, 'configs', 'flayr.measure.json'), 'utf8')) as MeasureConfig;
  writeFileSync(join(cfgDir, 'fixture.measure.json'), JSON.stringify({ ...flayr, target: 'fixture', flows: [{ id: 'next-to-crawl', name: 'X', to: { route: '/x' } }] }));
  const setId = 'fixture-signed-out-set-20261124T030000Z';
  writeSet(env.runs, setId, 'fixture', [{ name: 'desktop', cls: 'desktop', snapshotId: 'snap-c', suggestions: null }]);
  const manifest = JSON.parse(readFileSync(join(env.runs, 'sets', setId, 'set.json'), 'utf8')) as { configPath: string };
  writeFileSync(join(env.runs, 'sets', setId, 'set.json'), JSON.stringify({ ...manifest, configPath: join(cfgDir, 'crawl.json') }));
  assert.equal(flows(env, ['accept', S, '--set', SET]).code, 0);
  const r = flows(env, ['rename', `sugg-${S.slice(0, 8)}`, 'next-to-crawl', '--target', 'fixture', '--json']);
  assert.equal(r.code, 2, r.stdout);
  assert.equal(r.json?.error?.code, 'invalid-config');
  assert.match(r.json?.error?.message ?? '', /measure config/);
  assert.equal(flows(env, ['rename', `sugg-${S.slice(0, 8)}`, 'free-id', '--target', 'fixture']).code, 0, 'another id is free');
});

// ---------- AC5: export ----------

/** A valid measure config of `target` (flayr's presets) with `flowsList`, written 0644 to a fresh file under TMPDIR. */
function measureConfigFile(target: string, flowsList: FlowDecl[] = [{ id: 'checkout', name: 'Checkout', to: { route: '/checkout' } }]): string {
  const flayr = JSON.parse(readFileSync(join(REPO, 'configs', 'flayr.measure.json'), 'utf8')) as MeasureConfig;
  const file = join(tmp('export'), `${target}.measure.json`);
  writeFileSync(file, `${JSON.stringify({ ...flayr, target, flows: flowsList }, null, 2)}\n`, { mode: 0o644 });
  return file;
}

test('AC5: export appends the accepted flows (stripped, sorted by id) to the measure config; it validates; a clash with different content writes nothing', () => {
  const env = freshEnv();
  standardSet(env);
  const gitBefore = gitStatus();
  assert.equal(flows(env, ['accept', T, '--set', SET, '--priority', '5']).code, 0);
  assert.equal(flows(env, ['accept', S, '--set', SET]).code, 0);
  const overlayBefore = readFileSync(overlayFile(env));
  const out = measureConfigFile('fixture');
  const original = JSON.parse(readFileSync(out, 'utf8')) as MeasureConfig;
  const r = flows(env, ['export', '--target', 'fixture', '--out', out, '--json']);
  assert.equal(r.code, 0, r.stderr);
  const ids = [`sugg-${S.slice(0, 8)}`, `sugg-${T.slice(0, 8)}`].sort();
  assert.deepEqual(r.json?.data, { out, target: 'fixture', added: ids, present: [] });
  const text = readFileSync(out, 'utf8');
  const exported = validateMeasureConfig(JSON.parse(text));
  assert.deepEqual(exported.flows.map((f) => f.id), ['checkout', ...ids], 'the file flows, then the accepted ones sorted by id');
  for (const f of exported.flows.slice(1)) assert.deepEqual(Object.keys(f).sort(), ['from', 'id', 'name', 'to'], 'fromSuggestion, priority and acceptedAt stripped');
  assert.deepEqual({ ...exported, flows: exported.flows.slice(0, 1) }, original, 'everything else is the measure config as it was');
  assert.equal(statSync(out).mode & 0o777, 0o644, 'the file keeps its mode');
  assert.deepEqual(readFileSync(overlayFile(env)), overlayBefore, 'the overlay is unchanged');

  // Again: the same flows are already there, so nothing is written.
  const again = flows(env, ['export', '--target=fixture', `--out=${out}`, '--json']);
  assert.deepEqual(again.json?.data, { out, target: 'fixture', added: [], present: ids });
  assert.equal(readFileSync(out, 'utf8'), text);

  // The same id with different content in the file: refused, nothing written.
  const clash = measureConfigFile('fixture', [{ id: ids[0], name: 'Something else', to: { route: '/elsewhere' } }]);
  const clashBytes = readFileSync(clash);
  const c = flows(env, ['export', '--target', 'fixture', '--out', clash, '--json']);
  assert.equal(c.code, 2);
  assert.equal(c.json?.error?.code, 'invalid-config');
  assert.deepEqual(readFileSync(clash), clashBytes);
  // A file of another target, or a symlink, is refused too.
  const other = measureConfigFile('other');
  assert.equal(flows(env, ['export', '--target', 'fixture', '--out', other, '--json']).json?.error?.code, 'invalid-config');
  const link = join(tmp('link'), 'fixture.measure.json');
  symlinkSync(out, link);
  assert.equal(flows(env, ['export', '--target', 'fixture', '--out', link, '--json']).json?.error?.code, 'invalid-config');
  assert.equal(gitStatus(), gitBefore, 'git status is unchanged');
});

test('withAcceptedFlows: the file flow wins on an equal id; accepted flows follow in overlay order', () => {
  const fileFlows: FlowDecl[] = [{ id: 'a', name: 'A', to: { route: '/a' } }, { id: 'sugg-0123abcd', name: 'File', to: { route: '/f' } }];
  const accepted: FlowDecl[] = [{ id: 'sugg-0123abcd', name: 'Overlay', to: { route: '/o' } }, { id: 'b', name: 'B', to: { route: '/b' } }];
  assert.deepEqual(withAcceptedFlows(fileFlows, accepted).map((f) => [f.id, f.name]), [['a', 'A'], ['sugg-0123abcd', 'File'], ['b', 'B']]);
  assert.deepEqual(withAcceptedFlows(fileFlows, []), fileFlows);
});

// ---------- [SEC MOD-2] ----------

test('[SEC MOD-2] ARIADNE_CALLER=ui: export and rename exit 2 with invalid-config and write nothing; `accept --set=<id> --priority=-3 --json -- <id>` is accepted', () => {
  const env = freshEnv();
  standardSet(env);
  const ui = { ARIADNE_CALLER: 'ui' };
  const out = measureConfigFile('fixture');
  const outBytes = readFileSync(out);
  for (const args of [
    ['export', '--target', 'fixture', '--out', out, '--json'],
    ['export', '--target=fixture', '--json'],
    ['rename', 'sugg-01234567', 'signup-start', '--target', 'fixture', '--json'],
    ['--json', '--', 'export', '--target', 'fixture'],
  ]) {
    const r = flows(env, args, ui);
    assert.equal(r.code, 2, args.join(' '));
    assert.equal(r.json?.error?.code, 'invalid-config', args.join(' '));
  }
  assert.ok(!existsSync(env.home), 'nothing was written, not even ARIADNE_HOME');
  assert.deepEqual(readFileSync(out), outBytes);

  // The UI's accept: --name=value options (a negative priority), the id after `--`.
  const r = flows(env, ['accept', `--set=${SET}`, '--priority=-3', '--json', '--', S], ui);
  assert.equal(r.code, 0, r.stderr);
  assert.equal((r.json?.data as { priority: number }).priority, -3);
  assert.equal(readFile(env).acceptedFlows[0].priority, -3);
  assert.equal(flows(env, ['reject', `--set=${SET}`, '--json', '--', S], ui).code, 0);
  assert.equal(flows(env, ['list', `--set=${SET}`, '--json'], ui).code, 0);
});

test('[SEC MOD-2] strict parsing: unknown options, option-like values, out-of-range priorities and malformed ids exit 2 with invalid-config', () => {
  const env = freshEnv();
  standardSet(env);
  for (const args of [
    ['accept', S, '--set', SET, '--bogus', '--json'],
    ['accept', S, '--set', SET, '--priority', '-3', '--json'],     // strict parseArgs: '-3' is not a value
    ['accept', S, '--set', SET, '--priority=101', '--json'],
    ['accept', S, '--set', SET, '--priority=1.5', '--json'],
    ['accept', S, '--set', SET, '--priority=1e2', '--json'],
    ['accept', S, '--set', SET, '--priority=', '--json'],
    ['accept', S.toUpperCase(), '--set', SET, '--json'],
    ['accept', S.slice(0, 15), '--set', SET, '--json'],
    ['accept', '--set', SET, '--json', '--', '--json'],
    ['accept', S, '--json'],
    ['accept', S, '--set', '../x', '--json'],
    ['accept', S, '--set', SET, '--target', 'fixture', '--json'],
    ['reject', S, '--set', SET, '--priority=1', '--json'],
    ['list', '--set', SET, '--out', 'x.json', '--json'],
    ['rename', 'a', '--target', 'fixture', '--json'],
    ['rename', 'a', 'b', '--target', '../x', '--json'],
    ['export', '--target', 'fixture', '--set', SET, '--json'],
    ['nope', '--json'],
    ['--json'],
  ]) {
    const r = flows(env, args);
    assert.equal(r.code, 2, `${args.join(' ')}: ${r.stdout}${r.stderr}`);
    assert.equal(r.json?.error?.code, 'invalid-config', args.join(' '));
  }
  assert.ok(!existsSync(overlayFile(env)), 'nothing was written');
});

// ---------- AC6 + the module ----------

test('AC6: accept, reject, rename and export leave every suggestions.json byte-for-byte unchanged (the crawler is its single writer)', () => {
  const env = freshEnv();
  const files = standardSet(env);
  const before = bytesOf(files);
  assert.equal(flows(env, ['list', '--set', SET]).code, 0);
  assert.equal(flows(env, ['accept', S, '--set', SET, '--priority', '1']).code, 0);
  assert.equal(flows(env, ['accept', T, '--set', SET]).code, 0);
  assert.equal(flows(env, ['reject', R, '--set', SET]).code, 0);
  assert.equal(flows(env, ['reject', T, '--set', SET]).code, 0);
  assert.equal(flows(env, ['rename', `sugg-${S.slice(0, 8)}`, 'publish-campaign', '--target', 'fixture']).code, 0);
  assert.equal(flows(env, ['export', '--target', 'fixture', '--out', measureConfigFile('fixture')]).code, 0);
  assert.deepEqual(bytesOf(files), before);
  for (const f of files) assert.ok(!readFileSync(f, 'utf8').includes('"status"'), 'no status lands in a suggestions file');
});

test('the overlay helpers: accept refuses a sugg- id clash with another flow; reject of an unaccepted suggestion records the status only; concurrent writers all land', () => {
  freshEnv();
  const s = sugg(PUBLISH, '/v2/campaigns', 'Publish', 'snap');
  // A hand-made flow already holds the sugg- id of S.
  withOverlayLock('fixture', () => writeOverlay({
    overlayVersion: 1, target: 'fixture', updatedAt: '', priorities: [], suggestionStatus: {},
    acceptedFlows: [{ id: `sugg-${s.id.slice(0, 8)}`, name: 'Mine', to: { route: '/mine' }, fromSuggestion: null, priority: null, acceptedAt: '2026-11-24T00:00:00.000Z' }],
  }));
  assert.throws(() => acceptSuggestion('fixture', s, null), /already has a flow/);
  assert.deepEqual(rejectSuggestion('fixture', s.id), { removedFlowId: null, changed: true });
  assert.equal(readOverlay('fixture')?.acceptedFlows.length, 1, 'the hand-made flow stays');
  assert.deepEqual(rejectSuggestion('fixture', s.id), { removedFlowId: null, changed: false });
  assert.throws(() => acceptSuggestion('fixture', { ...s, id: 'xyz' }, null), /16 lower-case hex/);
  assert.throws(() => acceptSuggestion('fixture', { ...s, id: R }, 101), /integer from -100 to 100/);

  // Two processes accepting ten suggestions each at once: all twenty land (overlay.lock, SEC MIN-2).
  const env2 = freshEnv();
  const many = Array.from({ length: 20 }, (_, i) => sugg({ route: `/v2/p${i}` }, '/v2', `P${i}`, 'snap-d'));
  const script = `import { acceptSuggestion } from ${JSON.stringify(join(REPO, 'src', 'crawl', 'overlay.ts'))};
    for (const s of JSON.parse(process.argv[1])) acceptSuggestion('fixture', s, null);`;
  const procs = [many.slice(0, 10), many.slice(10)].map((h) => inChild(env2.home, script, JSON.stringify(h)));
  for (const p of procs) assert.equal(p.status, 0, p.stderr);
  assert.equal(readOverlay('fixture')?.acceptedFlows.length, 20);
});

test('measure: an overlay that fails validation is a ConfigError, not scores that silently miss accepted flows', () => {
  const env = freshEnv();
  mkdirSync(dirname(overlayFile(env)), { recursive: true });
  writeFileSync(overlayFile(env), JSON.stringify({ overlayVersion: 1, target: 'fixture', updatedAt: 'x', priorities: [], acceptedFlows: [], suggestionStatus: {} }));
  const r = inChild(env.home, `import { measureConfigFor } from ${JSON.stringify(join(REPO, 'src', 'measure', 'index.ts'))};
    try { measureConfigFor('fixture', {}, null); console.log('no error'); } catch (e) { console.log(e.constructor.name + ': ' + e.message); }`);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^ConfigError: Invalid overlay of target fixture/);
});

// ---------- staleness: the measure config as measure would resolve it now (review fix 1) ----------

test('staleness: accept, reject, rename and a changed accepted flow all read as measure-config-changed; the run page and the list badges agree', () => {
  const env = freshEnv();
  const setId = 'fixture-signed-out-set-20261124T020000Z';
  const id = 'snap-stale';
  const g = sampleGraph();
  g.snapshot = { ...g.snapshot, id, target: 'fixture', crawlSet: setId };
  mkdirSync(join(env.runs, id));
  writeGraphJson(g, join(env.runs, id, 'graph.json'));
  writeSet(env.runs, setId, 'fixture', [{ name: 'desktop', cls: 'desktop', snapshotId: id, suggestions: [sugg({ route: '/a' }, '/a', 'A', id)] }]);
  const api = createReadApi({ runsRoot: env.runs, home: env.home });
  /** loadScores' stale and every list's badge for the snapshot: they must agree. */
  const stale = (): string | null => {
    const page = api.loadScores(id, { curves: 'none' }).stale;
    const list = api.listSnapshots().find((x) => x.id === id)?.scores.stale;
    const sets = api.listCrawlSets().flatMap((x) => (x.readable ? x.members : [])).find((x) => x.id === id)?.scores.stale;
    const runs = api.listRuns();
    const inRuns = runs.sets.flatMap((x) => (x.readable ? x.members : [])).find((x) => x.id === id)?.scores.stale;
    assert.deepEqual([list, sets, inRuns], [page, page, page], 'the run page and the list badges agree');
    return page;
  };
  const sg = sugg({ route: '/a' }, '/a', 'A', id);
  measureRun(join(env.runs, id));
  assert.equal(stale(), null, 'measured with no overlay');
  acceptSuggestion('fixture', sg, 2);
  assert.equal(stale(), 'measure-config-changed', 'an accept after the measure');
  measureRun(join(env.runs, id));
  assert.equal(stale(), null, 'measured with the accepted flow');
  upsertPriority('fixture', { match: { route: '/a*' }, weight: 5, source: 'cli' });
  acceptSuggestion('fixture', sg, 9);
  assert.equal(stale(), null, 'priorities (overlay or accept priority) never make scores stale');
  rejectSuggestion('fixture', sg.id);
  assert.equal(stale(), 'measure-config-changed', 'a reject after the measure');
  acceptSuggestion('fixture', sg, null);
  assert.equal(stale(), null, 'accepted again: the same flow as measured');
  for (const changed of [{ ...sg, name: 'A renamed' }, { ...sg, from: { route: '/b' } }]) {
    acceptSuggestion('fixture', changed, null);
    assert.equal(stale(), 'measure-config-changed', `a changed accepted flow: ${JSON.stringify(changed.name)} from ${JSON.stringify(changed.from)}`);
    acceptSuggestion('fixture', sg, null);
    assert.equal(stale(), null);
  }
  renameAcceptedFlow('fixture', `sugg-${sg.id.slice(0, 8)}`, 'renamed-a', { fileFlowIds: new Set(), isRated: () => false });
  assert.equal(stale(), 'measure-config-changed', 'a rename after the measure');
  measureRun(join(env.runs, id));
  assert.equal(stale(), null);
  // An overlay that cannot be read: nothing can be said, so the embedded flows stand.
  writeFileSync(overlayFile(env), '{not json');
  assert.equal(stale(), null);

  // Measured with a config file: an accept since then shows (the file is not re-read by the read library).
  rmSync(overlayFile(env));
  const file = measureConfigFile('fixture');
  measureRun(join(env.runs, id), { measureConfigPath: file });
  assert.equal(stale(), null);
  acceptSuggestion('fixture', sg, null);
  assert.equal(stale(), 'measure-config-changed', 'an accept after a measure with a file');
  measureRun(join(env.runs, id), { measureConfigPath: file });
  assert.equal(stale(), null);
});

// ---------- AC7 + AC8: an accept during a live fixture crawl, then measure ----------

/**
 * A flows-mode crawl of the v2 app's campaigns, settings and wizard (bounded by budget.maxStates; the
 * other v2 sections, v1 and /v2/admin excluded), no screenshots. With no declared flow it orders like
 * bounded mode; accepted flows join at a checkpoint and their goal re-scores the frontier.
 */
function v2Cfg(outDir: string): CrawlConfig {
  return buildConfig({
    target: 'fixture-v2',
    startUrl: fx.v2Url,
    budget: { maxStates: 30, maxDepth: 4, timeLimitSec: 300, perRouteCap: 6, maxActionsPerState: 40, maxSelectOptions: 2 },
    politeness: { actionDelayMs: 250, settleTimeoutMs: 1500, navigationTimeoutMs: 10000, maxLoadAvg: 0, loadWaitSec: 1 },
    screenshots: false,
    excludeRoutes: ['^/(tall|pricing|about|private)', '^/$', '^/v2/(admin|audience|help|dead-end|legacy|robots-links|search)'],
    outDir,
  });
}

interface Recorded { graph: Graph; runDir: string; logs: string[]; explore: string[]; checkpoints: CheckpointV2[] }
const readCp = (runDir: string): CheckpointV2 => JSON.parse(readFileSync(join(runDir, 'checkpoint.json'), 'utf8')) as CheckpointV2;
const EXPLORE_RE = /^explore (\S+) /;

/** Runs one flows-mode crawl, recording the explore order and checkpoint.json as each explore began. */
async function recordCrawl(config: CrawlConfig, onExplore?: (n: number) => void): Promise<Recorded> {
  const rec: Recorded = { graph: undefined as unknown as Graph, runDir: '', logs: [], explore: [], checkpoints: [] };
  const c = new Crawler({
    config, viewport: 'desktop', mode: 'flows',
    onRunDir: (_id, dir) => { rec.runDir = dir; },
    log: (m) => {
      rec.logs.push(m);
      const x = m.match(EXPLORE_RE);
      if (!x) return;
      rec.explore.push(x[1]);
      rec.checkpoints.push(readCp(rec.runDir));
      onExplore?.(rec.explore.length);
    },
  });
  rec.graph = (await c.run()).graph;
  return rec;
}

test('AC7 + AC8: an accept during a running fixture crawl changes the frontier at the next checkpoint, safely; measure picks the flows up and older scores read as stale', async () => {
  const env = freshEnv();
  const gitBefore = gitStatus();
  const setId = 'fixture-v2-signed-out-set-20261124T000000Z';
  // The set the person accepts from: the suggester's wizard Publish and "Create campaign" dialog suggestions.
  writeSet(env.runs, setId, 'fixture-v2', [{
    name: 'desktop', cls: 'desktop', snapshotId: 'snap-v2',
    suggestions: [sugg(PUBLISH, '/v2/campaigns', 'Publish', 'snap-v2', ['form-submit', 'wizard']), sugg(CREATE_DIALOG, '/v2/campaigns', 'Create campaign', 'snap-v2', ['create-dialog'])],
  }]);
  const publishFlow = `sugg-${S.slice(0, 8)}`;
  const dialogFlow = `sugg-${D.slice(0, 8)}`;
  // The run directories land in ARIADNE_RUNS (runsRoot() wins over outDir), next to the set.
  const out = tmp('crawls');

  // Baseline: the same crawl with nothing accepted.
  fx.hits.length = 0;
  const base = await recordCrawl(v2Cfg(out));
  assert.equal(base.graph.snapshot.status, 'complete');
  assert.ok(base.checkpoints.every((cp) => cp.overlayHash === null && cp.frontier.entries.every((e) => e.parts.goal === 0)), 'no goal without flows');
  const baseHits = [...fx.hits];
  const routeIn = (g: Graph) => (id: string): string | undefined => g.states.find((x) => x.id === id)?.route;
  assert.ok(base.explore.map(routeIn(base.graph)).includes('/v2/campaigns/new/step-3'), 'the baseline reaches the wizard\'s last step');

  // AC8 (before): measure the baseline run while nothing is accepted.
  assert.equal(dirname(base.runDir), env.runs);
  const m1 = cli(env, ['measure', base.runDir, '--json']);
  assert.equal(m1.code, 0, m1.stderr);
  const api = createReadApi({ runsRoot: env.runs, home: env.home });
  const baseId = base.graph.snapshot.id;
  assert.equal(api.loadScores(baseId, { curves: 'none' }).stale, null);

  // The accepts, through the CLI, after the 1st explore (the hub).
  fx.hits.length = 0;
  let hashAfter: string | null = null;
  const run = await recordCrawl(v2Cfg(out), (n) => {
    if (n !== 1) return;
    for (const id of [S, D]) {
      const r = flows(env, ['accept', id, `--set=${setId}`, '--priority=4', '--json']);
      assert.equal(r.code, 0, r.stderr);
    }
    hashAfter = overlayHash(readOverlay('fixture-v2'));
  });
  const hits = [...fx.hits];
  const routeOf = routeIn(run.graph);
  assert.ok(hashAfter !== null);
  const joined = run.logs.find((m) => m.startsWith('  walkthroughs: accepted flows '));
  assert.ok(joined && joined.includes(publishFlow) && joined.includes(dialogFlow) && joined.endsWith(' joined from the overlay'), run.logs.join('\n'));
  assert.equal(run.logs.filter((m) => m.startsWith('overlay changed: rescored')).length, 1);
  // The checkpoint written after the 1st explore re-read the overlay; the 2nd explore ran under it.
  assert.equal(run.checkpoints[0].overlayHash, null);
  assert.equal(run.checkpoints[1].overlayHash, hashAfter, 'CheckpointV2.overlayHash = overlayHash(file) at the next checkpoint');
  // The goal terms ("create", "campaign", "publish") score the wizard steps (heading "New campaign"):
  // a goal-scored entry is now the head, and it is explored next instead of the baseline's 2nd state.
  const [head] = run.checkpoints[1].frontier.entries;
  assert.ok(head.parts.goal > 0, `the accepted flows' goal is applied: ${JSON.stringify(run.checkpoints[1].frontier.entries.map((e) => [routeOf(e.stateId), e.parts.goal]))}`);
  assert.ok(base.checkpoints[1].frontier.entries.every((e) => e.parts.goal === 0));
  assert.equal(run.explore[0], base.explore[0], 'the same crawl up to the accept');
  assert.equal(run.explore[1], head.stateId, 'the head is explored next');
  assert.notEqual(run.explore[1], base.explore[1], 'the frontier order changed at the next checkpoint');
  const walk = JSON.parse(readFileSync(join(run.runDir, 'walkthroughs.json'), 'utf8')) as { walkthroughs: { flowId: string; status: string; reachedState: string | null }[] };
  assert.deepEqual(walk.walkthroughs.map((w) => [w.flowId, w.status]).sort(), [[publishFlow, 'reached'], [dialogFlow, 'reached']].sort());
  assert.equal(routeOf(walk.walkthroughs.find((w) => w.flowId === publishFlow)!.reachedState!), '/v2/campaigns/new/step-3', 'the Publish flow walked into the wizard');

  // Crawl safety: the wizard's risky Publish is never pressed and mutating requests stay aborted.
  for (const h of [baseHits, hits]) {
    assert.ok(!h.some((x) => x.path === '/v2/api/publish'), 'Publish was never requested');
    assert.ok(h.every((x) => x.method === 'GET'), 'only GET requests reached the server');
  }
  const publishEdges = run.graph.edges.filter((e) => e.label.includes('Publish'));
  assert.ok(publishEdges.length > 0 && publishEdges.every((e) => !e.activated && e.to === null), 'Publish is seen and never pressed');

  // AC8: measure the accepted run; the sugg- flows are resolved config flows.
  const m2 = cli(env, ['measure', run.runDir, '--json']);
  assert.equal(m2.code, 0, m2.stderr);
  const scores = JSON.parse(readFileSync(join(run.runDir, 'scores.json'), 'utf8')) as ScoresFile;
  assert.equal(scores.measureConfig.sourcePath, null);
  for (const id of [publishFlow, dialogFlow]) {
    const decl = scores.measureConfig.flows.find((f) => f.id === id);
    assert.ok(decl, `measureConfig.flows has ${id}`);
    assert.deepEqual(Object.keys(decl).sort(), ['from', 'id', 'name', 'to'], 'FlowDecl fields only');
    assert.equal(scores.flows[id]?.kind, 'config', id);
    assert.equal(scores.flows[id]?.status, 'resolved', id);
  }
  assert.equal(api.loadScores(run.graph.snapshot.id, { curves: 'none' }).stale, null, 'measured with the overlay flows: fresh');
  // The baseline was measured before the accept: re-measure needed (loadScores and `measure --show`).
  assert.equal(api.loadScores(baseId, { curves: 'none' }).stale, 'measure-config-changed');
  const show = cli(env, ['measure', base.runDir, '--show', '--json']);
  assert.equal(show.json?.error?.code, 'stale-graph', show.stdout);
  assert.match(show.json?.error?.message ?? '', /measure-config-changed/);
  // Priorities alone never make scores stale.
  const p = cli(env, ['priorities', 'set', '--target=fixture-v2', '--route=/v2/help*', '--weight=9']);
  assert.equal(p.code, 0, p.stderr);
  assert.equal(api.loadScores(run.graph.snapshot.id, { curves: 'none' }).stale, null);
  assert.equal(cli(env, ['measure', run.runDir, '--show', '--json']).code, 0);
  // After a reject the accepted run's scores hold a flow the overlay no longer has: stale on the run
  // page and at `measure --show`.
  assert.equal(flows(env, ['reject', D, `--set=${setId}`]).code, 0);
  assert.equal(api.loadScores(run.graph.snapshot.id, { curves: 'none' }).stale, 'measure-config-changed');
  assert.equal(cli(env, ['measure', run.runDir, '--show', '--json']).json?.error?.code, 'stale-graph');

  // The overlay lives under ARIADNE_HOME (under the host root), never in the repo.
  assert.ok(underRoot(env.home) && existsSync(overlayFile(env, 'fixture-v2')));
  assert.equal(gitStatus(), gitBefore, 'git status is unchanged');
});
