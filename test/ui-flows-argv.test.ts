// ui-suggestions-panel, SEC MOD-2: the argv /api/flows builds (ui/lib/suggestions.ts flowsCall through
// buildArgv in ui/lib/ariadne.ts) runs against the real CLI (`node --import tsx src/cli.ts`) in a temp runs
// root and ARIADNE_HOME, so the e2e stub is not its only consumer. Also: the route's limits mirror the
// CLI's, its body parsing refuses what the AC lists before any spawn (naming the field), and the allowlist
// holds flows accept and reject only (export, rename and list stay refused).
// Spec: .pHive/epics/ui-complexity-scoring/specs/ui-suggestions-panel.feature
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALLOWED_COMMANDS, ArgvError, buildArgv, runAriadne } from '../ui/lib/ariadne.ts';
import {
  flowsCall, groupByFeature, MAX_PRIORITY, matcherWords, parseFlowsBody, parsePriorityField, priorityText, SET_ID_RE, SUGGESTION_ID_RE,
  suggestedFlowId as uiSuggestedFlowId, type CliCall,
} from '../ui/lib/suggestions.ts';
import { MAX_ACCEPT_PRIORITY, SUGGESTION_ID_RE as OVERLAY_SUGGESTION_ID_RE, suggestedFlowId, type Overlay } from '../src/crawl/overlay.ts';
import { SET_ID_RE as CRAWL_SET_ID_RE } from '../src/crawl/crawl-set-types.ts';
import type { StateMatcher } from '../src/measure/matcher.ts';
import { scoreOf, suggestionId, suggestionsFile, type Suggestion } from '../src/measure/suggest.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SET = 'fixture-signed-out-set-20261124T000000Z';
const PUBLISH: StateMatcher = { control: { role: 'button', name: 'Publish' } };
const SAVE: StateMatcher = { control: { role: 'button', name: 'Save settings' } };
const S = suggestionId(PUBLISH, '/v2/campaigns');
const R = suggestionId(SAVE, '/v2/settings');

const made: string[] = [];
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

interface Env { home: string; runs: string }

/** A temp runs root holding crawl set SET (desktop and mobile, both with S and R) and a fresh ARIADNE_HOME. */
function freshEnv(): Env {
  const base = mkdtempSync(join(tmpdir(), 'ariadne-ui-flows-'));
  made.push(base);
  const env = { home: join(base, 'home'), runs: join(base, 'runs') };
  const members = [['desktop', 'snap-d'], ['mobile', 'snap-m']] as const;
  mkdirSync(join(env.runs, 'sets', SET), { recursive: true });
  writeFileSync(join(env.runs, 'sets', SET, 'set.json'), JSON.stringify({
    setVersion: 1, id: SET, target: 'fixture', role: 'signed-out', mode: 'bounded', configPath: 'c.json', configHash: 'x',
    createdAt: '2026-11-24T00:00:00Z', status: 'complete', breakpoints: null,
    viewports: members.map(([name]) => ({ name, class: name, width: 1440, height: 900, isMobile: name === 'mobile', hasTouch: name === 'mobile', source: 'preset' })),
    members: members.map(([name, snap]) => ({ viewportName: name, snapshotId: snap, runDir: null, status: 'complete' })),
  }));
  for (const [, snap] of members) {
    const sugg = (to: StateMatcher, prefix: string, name: string): Suggestion => {
      const evidence = [{ rule: 'form-submit' as const, stateId: '0'.repeat(16), detail: name }];
      return { id: suggestionId(to, prefix), routePrefix: prefix, name, from: { route: '/v2' }, to, evidence, featureId: null, score: scoreOf(evidence), firstSeenAt: '2026-11-24T00:00:00.000Z', snapshotId: snap };
    };
    mkdirSync(join(env.runs, snap), { recursive: true });
    writeFileSync(join(env.runs, snap, 'suggestions.json'), JSON.stringify(suggestionsFile(snap, SET, [sugg(PUBLISH, '/v2/campaigns', 'Publish'), sugg(SAVE, '/v2/settings', 'Save settings')])));
  }
  return env;
}

const argvOf = (c: CliCall): string[] => buildArgv(c.pair, c.options, c.positionals);

function callOf(body: unknown): CliCall {
  const p = parseFlowsBody(body);
  assert.ok(p.ok, JSON.stringify(body));
  return flowsCall(p.value);
}

/** The real CLI with exactly `argv`, as the UI spawns it (ARIADNE_CALLER=ui), no shell. */
function realCli(env: Env, argv: string[]): { code: number | null; json: { ok: boolean; data?: Record<string, unknown>; error?: { code: string } } } {
  const e: NodeJS.ProcessEnv = { ...process.env, ARIADNE_HOME: env.home, ARIADNE_RUNS: env.runs, ARIADNE_CALLER: 'ui' };
  delete e.NODE_TEST_CONTEXT;
  delete e.ARIADNE_LOCK;
  const r = spawnSync(process.execPath, ['--import', 'tsx', 'src/cli.ts', ...argv], { cwd: REPO, env: e, encoding: 'utf8', shell: false, timeout: 60_000 });
  return { code: r.status, json: JSON.parse(r.stdout.trim().split('\n').pop() ?? 'null') };
}

const overlayOf = (env: Env): Overlay => JSON.parse(readFileSync(join(env.home, 'targets', 'fixture', 'overlay.json'), 'utf8')) as Overlay;

test('the route limits mirror the CLI and the read library', () => {
  assert.equal(SUGGESTION_ID_RE.source, OVERLAY_SUGGESTION_ID_RE.source);
  assert.equal(SET_ID_RE.source, CRAWL_SET_ID_RE.source);
  assert.equal(MAX_PRIORITY, MAX_ACCEPT_PRIORITY);
  assert.equal(uiSuggestedFlowId(S), suggestedFlowId(S));
});

test('[SEC MOD-2] the allowlist gains exactly flows accept and flows reject; export, rename and list stay refused', () => {
  const flows = ALLOWED_COMMANDS.filter(([s]) => s === 'flows').map((p) => [...p]);
  assert.deepEqual(flows, [['flows', 'accept'], ['flows', 'reject']]);
  for (const pair of [['flows', 'export'], ['flows', 'rename'], ['flows', 'list'], ['flows', null], ['flows'], ['flows', 'accept', 'x']]) {
    assert.throws(() => buildArgv(pair as string[], { set: SET }, [S]), ArgvError, JSON.stringify(pair));
  }
});

test('[SEC MOD-2] the pinned argv: --name=value tokens, --json, then -- and the id; a negative priority is one token', () => {
  assert.deepEqual(argvOf(callOf({ action: 'accept', setId: SET, id: S, priority: 3 })), ['flows', 'accept', `--set=${SET}`, '--priority=3', '--json', '--', S]);
  assert.deepEqual(argvOf(callOf({ action: 'accept', setId: SET, id: S, priority: -3 })), ['flows', 'accept', `--set=${SET}`, '--priority=-3', '--json', '--', S]);
  assert.deepEqual(argvOf(callOf({ action: 'accept', setId: SET, id: S })), ['flows', 'accept', `--set=${SET}`, '--json', '--', S]);
  assert.deepEqual(argvOf(callOf({ action: 'accept', setId: SET, id: S, priority: null })), ['flows', 'accept', `--set=${SET}`, '--json', '--', S]);
  assert.deepEqual(argvOf(callOf({ action: 'reject', setId: SET, id: S })), ['flows', 'reject', `--set=${SET}`, '--json', '--', S]);
  assert.deepEqual(argvOf(callOf({ action: 'accept', setId: SET, id: S, priority: -0 })), ['flows', 'accept', `--set=${SET}`, '--priority=0', '--json', '--', S]);
});

test('AC5: the body is refused before any spawn, naming the field', () => {
  const ok = { action: 'accept', setId: SET, id: S, priority: 3 };
  const cases: [unknown, string][] = [
    [null, 'body'], ['accept', 'body'], [[ok], 'body'], [{ ...ok, extra: 1 }, 'body'], [{ action: 'accept', setId: SET }, 'body'],
    [{ ...ok, target: 'fixture' }, 'body'], [{ ...ok, out: '/tmp/x' }, 'body'],
    [{ ...ok, action: 'export' }, 'action'], [{ ...ok, action: 'rename' }, 'action'], [{ ...ok, action: 'list' }, 'action'],
    [{ ...ok, action: 'ACCEPT' }, 'action'], [{ ...ok, action: ['accept'] }, 'action'],
    [{ ...ok, setId: '../sets/x' }, 'setId'], [{ ...ok, setId: '/abs/path' }, 'setId'], [{ ...ok, setId: `--set=${SET}` }, 'setId'],
    [{ ...ok, setId: `${SET}\n` }, 'setId'], [{ ...ok, setId: 7 }, 'setId'],
    [{ ...ok, id: 'ABCDEF0123456789' }, 'id'], [{ ...ok, id: S.slice(0, 15) }, 'id'], [{ ...ok, id: `${S}0` }, 'id'], [{ ...ok, id: '../x' }, 'id'],
    [{ ...ok, id: '--json' }, 'id'], [{ ...ok, id: `${S.slice(0, 15)}\ud800` }, 'id'], [{ ...ok, id: 123 }, 'id'],
    [{ ...ok, priority: 101 }, 'priority'], [{ ...ok, priority: -101 }, 'priority'], [{ ...ok, priority: 2.5 }, 'priority'],
    [{ ...ok, priority: '3' }, 'priority'], [{ ...ok, priority: true }, 'priority'], [{ ...ok, priority: Number.NaN }, 'priority'],
    [{ ...ok, priority: 1e300 }, 'priority'], [{ action: 'reject', setId: SET, id: S, priority: 3 }, 'priority'],
  ];
  for (const [body, field] of cases) {
    const r = parseFlowsBody(body);
    assert.equal(r.ok, false, JSON.stringify(body));
    if (!r.ok) assert.equal(r.field, field, JSON.stringify(body));
  }
  for (const p of [100, -100, 0]) assert.ok(parseFlowsBody({ ...ok, priority: p }).ok, String(p));
  assert.ok(parseFlowsBody({ action: 'reject', setId: SET, id: S, priority: null }).ok);
});

test('AC2 / AC3 [SEC MOD-2]: the route argv runs against the real CLI: accept 3, accept -3, reject, accept instead; unknown id is not-found', () => {
  const env = freshEnv();
  const r1 = realCli(env, argvOf(callOf({ action: 'accept', setId: SET, id: S, priority: 3 })));
  assert.equal(r1.code, 0, JSON.stringify(r1.json));
  assert.equal(r1.json.data?.flowId, `sugg-${S.slice(0, 8)}`);
  let o = overlayOf(env);
  assert.deepEqual([o.suggestionStatus[S].status, o.suggestionStatus[S].priority], ['accepted', 3]);
  assert.deepEqual(o.acceptedFlows.map((f) => [f.id, f.fromSuggestion, f.priority]), [[`sugg-${S.slice(0, 8)}`, S, 3]]);

  const r2 = realCli(env, argvOf(callOf({ action: 'accept', setId: SET, id: S, priority: -3 })));
  assert.equal(r2.code, 0, JSON.stringify(r2.json));
  o = overlayOf(env);
  assert.equal(o.suggestionStatus[S].priority, -3, 'the single --priority=-3 token is read as -3');
  assert.equal(o.acceptedFlows.length, 1);

  const r3 = realCli(env, argvOf(callOf({ action: 'reject', setId: SET, id: R })));
  assert.equal(r3.code, 0, JSON.stringify(r3.json));
  assert.equal(overlayOf(env).suggestionStatus[R].status, 'rejected');

  const r4 = realCli(env, argvOf(callOf({ action: 'accept', setId: SET, id: R })));
  assert.equal(r4.code, 0, JSON.stringify(r4.json));
  o = overlayOf(env);
  assert.deepEqual([o.suggestionStatus[R].status, o.suggestionStatus[R].priority], ['accepted', null]);

  const r5 = realCli(env, argvOf(callOf({ action: 'accept', setId: SET, id: '0123456789abcdef' })));
  assert.equal(r5.code, 1);
  assert.equal(r5.json.error?.code, 'not-found');
  const r6 = realCli(env, argvOf(callOf({ action: 'reject', setId: 'nope-signed-out-set-20990101T000000Z', id: S })));
  assert.equal(r6.code, 1);
  assert.equal(r6.json.error?.code, 'not-found');
});

test('runAriadne with ARIADNE_BIN = the real CLI entry accepts a suggestion with ARIADNE_CALLER=ui', async () => {
  const env = freshEnv();
  const saved = { bin: process.env.ARIADNE_BIN, home: process.env.ARIADNE_HOME, runs: process.env.ARIADNE_RUNS, ctx: process.env.NODE_TEST_CONTEXT };
  process.env.ARIADNE_BIN = join(REPO, 'bin', 'ariadne.js');
  process.env.ARIADNE_HOME = env.home;
  process.env.ARIADNE_RUNS = env.runs;
  delete process.env.NODE_TEST_CONTEXT;
  try {
    const c = callOf({ action: 'accept', setId: SET, id: S, priority: -7 });
    const r = await runAriadne<{ flowId: string }>(c.pair, c.options, c.positionals);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(overlayOf(env).suggestionStatus[S].priority, -7);
  } finally {
    for (const [k, v] of [['ARIADNE_BIN', saved.bin], ['ARIADNE_HOME', saved.home], ['ARIADNE_RUNS', saved.runs], ['NODE_TEST_CONTEXT', saved.ctx]] as const) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test('display helpers: priority field parsing, priority text, matcher words, grouping keeps the read order', () => {
  assert.equal(parsePriorityField(''), null);
  assert.equal(parsePriorityField(' 3 '), 3);
  assert.equal(parsePriorityField('-3'), -3);
  assert.equal(parsePriorityField('−3'), -3);
  assert.equal(parsePriorityField('-0'), 0);
  for (const bad of ['101', '-101', '2.5', 'abc', '1e2', '--3', '3 4']) assert.equal(parsePriorityField(bad), 'invalid', bad);
  assert.equal(priorityText(3), 'priority 3');
  assert.equal(priorityText(-3), 'priority −3');
  assert.equal(priorityText(null), 'no priority');
  assert.equal(matcherWords({ control: { role: 'button', name: 'Publish' } }), 'control button "Publish"');
  assert.equal(matcherWords({ route: '/compose', heading: 'New post' }), 'route "/compose" and heading "New post"');
  assert.equal(matcherWords({}), 'any state');
  const cards = [{ id: 'a', featureId: 'f' }, { id: 'b', featureId: null }, { id: 'c', featureId: 'f' }, { id: 'd', featureId: 'g' }];
  assert.deepEqual(groupByFeature(cards).map((g) => [g.featureId, g.cards.map((c) => c.id)]), [['f', ['a', 'c']], [null, ['b']], ['g', ['d']]]);
});
