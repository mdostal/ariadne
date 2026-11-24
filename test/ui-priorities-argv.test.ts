// ui-priorities-editor, SEC MOD-2: the argv /api/priorities builds (ui/lib/priorities.ts setCall/rmCall
// through buildArgv in ui/lib/ariadne.ts) runs against the real CLI (`node --import tsx src/cli.ts`) in a
// temp ARIADNE_HOME, so the e2e stub is not its only consumer. Also: the route's limits mirror the
// overlay's, its body parsing refuses what the AC lists before any spawn, and two concurrent saves
// through runAriadne (the real CLI as ARIADNE_BIN) both land.
// Spec: .pHive/epics/ui-complexity-scoring/specs/ui-priorities-editor.feature
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildArgv, runAriadne } from '../ui/lib/ariadne.ts';
import {
  MAX_FEATURE, MAX_ROUTE, MAX_STARS, MAX_WEIGHT, parseRmBody, parseSetBody, PRIORITY_ID_RE, rmCall, setCall, TARGET_RE, type CliCall,
} from '../ui/lib/priorities.ts';
import {
  MAX_OVERLAY_FEATURE, MAX_OVERLAY_PATTERN, MAX_OVERLAY_STARS, MAX_OVERLAY_WEIGHT, PRIORITY_ID_RE as OVERLAY_ID_RE, priorityId, type Overlay,
} from '../src/crawl/overlay-format.ts';
import { SLUG_RE } from '../src/paths.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const made: string[] = [];
function freshHome(): string {
  const d = mkdtempSync(join(tmpdir(), 'ariadne-ui-priorities-'));
  made.push(d);
  return join(d, 'home');
}
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

const argvOf = (c: CliCall): string[] => buildArgv(c.pair, c.options, c.positionals);

/** The real CLI with exactly `argv`, as the UI spawns it (ARIADNE_CALLER=ui), no shell. */
function realCli(home: string, argv: string[]): { code: number | null; json: { ok: boolean; data?: { id: string }; error?: { code: string } } } {
  const env: NodeJS.ProcessEnv = { ...process.env, ARIADNE_HOME: home, ARIADNE_CALLER: 'ui' };
  delete env.NODE_TEST_CONTEXT;
  delete env.ARIADNE_LOCK;
  const r = spawnSync(process.execPath, ['--import', 'tsx', 'src/cli.ts', ...argv], { cwd: REPO, env, encoding: 'utf8', shell: false, timeout: 60_000 });
  return { code: r.status, json: JSON.parse(r.stdout.trim().split('\n').pop() ?? 'null') };
}

const overlayOf = (home: string, target = 'fixture'): Overlay => JSON.parse(readFileSync(join(home, 'targets', target, 'overlay.json'), 'utf8')) as Overlay;

test('the route limits mirror the overlay and the slug rule', () => {
  assert.equal(TARGET_RE.source, SLUG_RE.source);
  assert.equal(PRIORITY_ID_RE.source, OVERLAY_ID_RE.source);
  assert.equal(MAX_ROUTE, MAX_OVERLAY_PATTERN);
  assert.equal(MAX_FEATURE, MAX_OVERLAY_FEATURE);
  assert.equal(MAX_STARS, MAX_OVERLAY_STARS);
  assert.equal(MAX_WEIGHT, MAX_OVERLAY_WEIGHT);
});

test('[SEC MOD-2] the pinned argv: set with --name=value tokens, rm with -- before the id; option-like values stay one token', () => {
  const set = parseSetBody({ target: 'fixture', match: { route: '/help*' }, weight: -20 });
  assert.ok(set.ok);
  assert.deepEqual(argvOf(setCall(set.value)), ['priorities', 'set', '--target=fixture', '--route=/help*', '--weight=-20', '--source=ui', '--json']);
  const feature = parseSetBody({ target: 'fixture', match: { feature: 'Settings' }, weight: 5 });
  assert.ok(feature.ok);
  assert.deepEqual(argvOf(setCall(feature.value)), ['priorities', 'set', '--target=fixture', '--feature=Settings', '--weight=5', '--source=ui', '--json']);
  const odd = parseSetBody({ target: 'fixture', match: { route: '--target=other' }, weight: 1 });
  assert.ok(odd.ok);
  assert.deepEqual(argvOf(setCall(odd.value)), ['priorities', 'set', '--target=fixture', '--route=--target=other', '--weight=1', '--source=ui', '--json']);
  const rm = parseRmBody({ target: 'fixture', id: 'p-1a2b3c4d' });
  assert.ok(rm.ok);
  assert.deepEqual(argvOf(rmCall(rm.value)), ['priorities', 'rm', '--target=fixture', '--json', '--', 'p-1a2b3c4d']);
});

test('AC4 / AC10: the route refuses invalid bodies (lone surrogates too) before any spawn, naming the field', () => {
  const ok = { target: 'fixture', match: { route: '/ok' }, weight: 1 };
  const cases: [unknown, string][] = [
    [{ ...ok, match: { route: '' } }, 'match'],
    [{ ...ok, match: { route: '  ' } }, 'match'],
    [{ ...ok, match: { route: 'a'.repeat(201) } }, 'match'],
    [{ ...ok, match: { route: '/a\u0000' } }, 'match'],
    [{ ...ok, match: { route: '/a\u0085' } }, 'match'],
    [{ ...ok, match: { route: '/a​' } }, 'match'],
    [{ ...ok, match: { route: '/*'.repeat(9) } }, 'match'],
    [{ ...ok, match: { route: { re: '^/a' } } }, 'match'],
    [{ ...ok, match: {} }, 'match'],
    [{ ...ok, match: { feature: 'f'.repeat(301) } }, 'match'],
    [{ ...ok, weight: 'abc' }, 'weight'],
    [{ ...ok, weight: '-20' }, 'weight'],
    [{ ...ok, weight: 1000.01 }, 'weight'],
    [{ ...ok, weight: Number.NaN }, 'weight'],
    [{ ...ok, target: 'Fixture' }, 'target'],
    [{ ...ok, target: '../x' }, 'target'],
    [{ ...ok, target: '-x' }, 'target'],
    [{ ...ok, extra: 1 }, 'body'],
    [null, 'body'],
    ['fixture', 'body'],
  ];
  for (const [body, field] of cases) {
    const r = parseSetBody(body);
    assert.equal(r.ok, false, JSON.stringify(body));
    if (!r.ok) assert.equal(r.problem.field, field, JSON.stringify(body));
  }
  assert.ok(parseSetBody({ ...ok, match: { route: '/*'.repeat(8) } }).ok, 'eight stars is the cap');
  // Text that is not well-formed (a lone surrogate) is refused, naming the field; a surrogate pair is fine.
  for (const match of [{ route: '/a\ud800' }, { route: '/a\udc00b' }, { route: '\ud800\ud800' }, { feature: 'x\udbff' }]) {
    const r = parseSetBody({ ...ok, match });
    assert.equal(r.ok, false, JSON.stringify(match));
    if (!r.ok) assert.deepEqual(r.problem, { field: 'match', reason: 'malformed' }, JSON.stringify(match));
  }
  assert.ok(parseSetBody({ ...ok, match: { route: '/a\ud83d\ude00' } }).ok, 'a surrogate pair is well formed');
  assert.ok(parseSetBody({ ...ok, weight: -1000 }).ok);
  for (const id of ['p-1234567', 'p-123456789', 'P-12345678', '../p-12345678', '--json', 'p-1234567g', '', 7]) {
    const r = parseRmBody({ target: 'fixture', id });
    assert.equal(r.ok, false, String(id));
    if (!r.ok) assert.equal(r.problem.field, 'id');
  }
});

test('AC11 [SEC MOD-2]: the route argv runs against the real CLI: set -20 writes the rule, an option-like route stays literal, rm -- <id> removes it', () => {
  const home = freshHome();
  const set = parseSetBody({ target: 'fixture', match: { route: '/help*' }, weight: -20 });
  assert.ok(set.ok);
  const r1 = realCli(home, argvOf(setCall(set.value)));
  assert.equal(r1.code, 0);
  const id = priorityId({ route: '/help*' });
  assert.deepEqual(r1.json, { ok: true, data: { id } });
  assert.deepEqual(overlayOf(home).priorities.map((p) => [p.id, p.match, p.weight, p.source]), [[id, { route: '/help*' }, -20, 'ui']]);

  const odd = parseSetBody({ target: 'fixture', match: { route: '--target=other' }, weight: 3 });
  assert.ok(odd.ok);
  const r2 = realCli(home, argvOf(setCall(odd.value)));
  assert.equal(r2.code, 0);
  assert.deepEqual(overlayOf(home).priorities.at(-1)?.match, { route: '--target=other' });
  assert.ok(!existsSync(join(home, 'targets', 'other')), 'no overlay for "other"');

  const feature = parseSetBody({ target: 'fixture', match: { feature: 'Settings' }, weight: 5 });
  assert.ok(feature.ok);
  assert.equal(realCli(home, argvOf(setCall(feature.value))).code, 0);

  const rm = parseRmBody({ target: 'fixture', id });
  assert.ok(rm.ok);
  const r3 = realCli(home, argvOf(rmCall(rm.value)));
  assert.equal(r3.code, 0);
  assert.deepEqual(r3.json, { ok: true, data: { id } });
  assert.deepEqual(overlayOf(home).priorities.map((p) => p.match), [{ route: '--target=other' }, { feature: 'Settings' }]);
  // Removing it again is the designed not-found envelope.
  const r4 = realCli(home, argvOf(rmCall(rm.value)));
  assert.equal(r4.code, 1);
  assert.equal(r4.json.error?.code, 'not-found');
});

test('two concurrent saves through runAriadne (the real CLI as ARIADNE_BIN) both land: no lost update', async () => {
  const home = freshHome();
  const saved = { bin: process.env.ARIADNE_BIN, home: process.env.ARIADNE_HOME, ctx: process.env.NODE_TEST_CONTEXT };
  process.env.ARIADNE_BIN = join(REPO, 'bin', 'ariadne.js');
  process.env.ARIADNE_HOME = home;
  delete process.env.NODE_TEST_CONTEXT;
  try {
    const routes = ['/con/a', '/con/b', '/con/c'];
    const results = await Promise.all(
      routes.map((route, i) => {
        const p = parseSetBody({ target: 'fixture', match: { route }, weight: i + 1 });
        assert.ok(p.ok);
        const c = setCall(p.value);
        return runAriadne<{ id: string }>(c.pair, c.options, c.positionals);
      }),
    );
    assert.deepEqual(results.map((r) => r.ok), [true, true, true]);
    assert.deepEqual(new Set(overlayOf(home).priorities.map((p) => (p.match as { route: string }).route)), new Set(routes));
  } finally {
    for (const [k, v] of [['ARIADNE_BIN', saved.bin], ['ARIADNE_HOME', saved.home], ['NODE_TEST_CONTEXT', saved.ctx]] as const) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});
