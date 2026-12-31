// Story motion-offer-page (AC2, AC4, D8): the UI side of the save. ui/lib/ariadne.ts gains one pair, ["motion",
// "picks"], and an optional bounded stdin (a pipe only when a body is given); ui/lib/motion-picks.ts applies the
// body's shape rules before any spawn and builds the call; the route (ui/app/api/motion/picks/route.ts) is a write
// route like the others, covered by ui/proxy.ts with no check of its own; the app's CSP gains frame-src for the demo
// host's origin only. The proxy refusals themselves are proved end to end by the e2e suite.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildArgv, MAX_STDIN, runAriadne } from '../ui/lib/ariadne.ts';
import { isPartialSave, isPicksField, MAX_BODY, parseMotionPicksBody, picksAnswer, picksCall, problemAnswer } from '../ui/lib/motion-picks.ts';
import { buildCsp } from '../ui/lib/security-headers.ts';
import { DEMO_ORIGIN_ENV, demoHostOrigin } from '../src/motion/demo-origin.ts';
import { uiServerEnv } from '../src/cli/ui-env.ts';
import { parseMotionCatalogue, readMotionCataloguePin } from '../src/motion/catalogue.ts';
import { buildOffer, motionOfferText, writeMotionOffer } from '../src/motion/offer.ts';
import { MOTION_ID_RE, MOTION_PICKS_FILE, PICK_NOTE_MAX, parseMotionPicks } from '../src/motion/picks.ts';
import { MOTION_PICK_ROLES } from '../src/motion/catalogue.ts';
import { isPicksSnapshotId, NOTE_MAX, PICK_ID_RE, PICK_ROLES } from '../src/motion/picks-body.ts';
import { graph, state } from './chart-helpers.ts';
import { MOTION_FIXTURE, seedPinnedCatalogue } from './helpers/motion-catalogue-home.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const made: string[] = [];
const tmp = (p: string) => {
  const d = mkdtempSync(join(tmpdir(), `ariadne-ui-motion-picks-${p}-`));
  made.push(d);
  return d;
};
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

async function withEnv<T>(vars: Record<string, string | undefined>, fn: () => Promise<T>): Promise<T> {
  const saved: Record<string, string | undefined> = {};
  for (const k of Object.keys(vars)) saved[k] = process.env[k];
  for (const [k, v] of Object.entries(vars)) if (v === undefined) delete process.env[k];
  else process.env[k] = v;
  try {
    return await fn();
  } finally {
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

/** A stub CLI that logs { argv, stdin } per call and prints an ok envelope. */
function stub(): { bin: string; calls(): { argv: string[]; stdin: string }[] } {
  const dir = tmp('stub');
  const bin = join(dir, 'ariadne');
  const log = join(dir, 'calls.log');
  writeFileSync(bin, `#!/usr/bin/env node
const fs = require('node:fs');
let stdin = '';
try { stdin = fs.readFileSync(0, 'utf8'); } catch (e) { stdin = 'ERR ' + e.code; }
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ argv: process.argv.slice(2), stdin }) + '\\n');
process.stdout.write(JSON.stringify({ ok: true, data: { written: ['motion-picks.json'], date: '2026-12-31' } }) + '\\n');
`);
  chmodSync(bin, 0o755);
  return { bin, calls: () => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []) };
}

const BODY = {
  run: 'snap-1', pickedBy: 'client',
  picks: [{ kind: 'solid-buttons', option: 'kit-press', source: 'public', myDefault: false, note: 'Calm.' }],
  ratings: [{ kind: 'solid-buttons', option: 'kit-press', rating: 5 }],
};

test('the body rules mirror Q7: the id rule, the roles and the note limit', () => {
  assert.equal(PICK_ID_RE.source, MOTION_ID_RE.source);
  assert.deepEqual([...PICK_ROLES], [...MOTION_PICK_ROLES]);
  assert.equal(NOTE_MAX, PICK_NOTE_MAX);
  assert.equal(MAX_BODY, 256 * 1024);
  assert.ok(MAX_STDIN >= MAX_BODY, 'stdin carries any body the route takes');
});

test('AC2 @edge: the route\'s own parse refuses a bad body before any spawn, naming the field', () => {
  const ok = parseMotionPicksBody(BODY);
  assert.ok(ok.ok);
  const p = (over: Record<string, unknown>) => ({ ...BODY, picks: [{ ...BODY.picks[0], ...over }] });
  const r = (over: Record<string, unknown>) => ({ ...BODY, ratings: [{ ...BODY.ratings[0], ...over }] });
  const cases: [unknown, string][] = [
    [r({ rating: 0 }), 'rating'], [r({ rating: 6 }), 'rating'], [r({ rating: 2.5 }), 'rating'],
    [{ ...BODY, ratings: [BODY.ratings[0], BODY.ratings[0]] }, 'rating'],
    [{ ...BODY, picks: [BODY.picks[0], { ...BODY.picks[0], option: 'kit-bounce' }] }, 'picks'],
    [p({ kind: 'Not A Kind' }), 'kind'], [p({ option: 'UPPER' }), 'option'], [p({ source: 'other' }), 'source'],
    [{ ...BODY, pickedBy: 'Mathew' }, 'pickedBy'], [p({ note: 'x'.repeat(301) }), 'note'], [p({ note: '' }), 'note'],
    [p({ note: 'a\u0007b' }), 'note'], [p({ note: 'a\u2029b' }), 'note'], [p({ note: '\ud800' }), 'note'], [p({ myDefault: 1 }), 'myDefault'],
    [{ ...BODY, date: '2026-01-01' }, 'body'], [{ ...BODY, path: '/x' }, 'body'], [[], 'body'], [null, 'body'], [undefined, 'body'], ['x', 'body'],
    [{ ...BODY, run: '../x' }, 'run'], [{ ...BODY, picks: 'x' }, 'picks'],
  ];
  for (const [b, field] of cases) {
    const parsed = parseMotionPicksBody(b);
    assert.equal(parsed.ok, false, JSON.stringify(b)?.slice(0, 100));
    if (!parsed.ok) assert.equal(parsed.problem.field, field, JSON.stringify(b)?.slice(0, 100));
  }
  const bad = parseMotionPicksBody(p({ note: 'x'.repeat(301) }));
  assert.ok(!bad.ok && bad.problem.in === 'picks' && bad.problem.index === 0 && bad.problem.kind === 'solid-buttons' && bad.problem.option === 'kit-press', 'the page can mark the control');
  assert.ok(parseMotionPicksBody(p({ note: 'é'.repeat(300) })).ok, '300 characters, not bytes');
  assert.ok(isPicksField('house-defaults.yaml') && isPicksField('note') && !isPicksField('message') && !isPicksField(1));
});

test('AC2 @security: a run id holding `..` is refused even where the id pattern allows it (field run)', () => {
  for (const run of ['snap..1', 'a..', 'x...y', '20261231T000000Z..b']) {
    assert.equal(isPicksSnapshotId(run), false, run);
    const parsed = parseMotionPicksBody({ ...BODY, run });
    assert.ok(!parsed.ok && parsed.problem.field === 'run', run);
  }
  for (const run of ['snap.1', 'a.b.c', 'snap-1_x']) assert.equal(isPicksSnapshotId(run), true, `${run}: a single dot is fine`);
});

test('AC2 [SEC MOD-2]: the call is `motion picks --json -- <id>` with the checked body on stdin', () => {
  const parsed = parseMotionPicksBody({ ...BODY, picks: [{ ...BODY.picks[0], outsideBudget: false, trips: [] }] });
  assert.ok(parsed.ok);
  const c = picksCall(parsed.value);
  assert.deepEqual(buildArgv(c.pair, c.options, c.positionals), ['motion', 'picks', '--json', '--', 'snap-1']);
  assert.deepEqual(JSON.parse(c.stdin), parsed.value);
  assert.deepEqual(buildArgv(['motion', 'picks'], {}, ['--json']), ['motion', 'picks', '--json', '--', '--json'], 'an id that looks like an option stays a positional');
});

test('AC2: runAriadne delivers stdin only when given, bounded; argv rules unchanged', async () => {
  const s = stub();
  await withEnv({ ARIADNE_BIN: s.bin }, async () => {
    const env = await runAriadne(['motion', 'picks'], {}, ['snap-1'], { stdin: JSON.stringify(BODY) });
    assert.equal(env.ok, true);
    const none = await runAriadne(['jobs', 'cancel'], {}, ['20261120T000000Z-ab12']);
    assert.equal(none.ok, true);
    const controller = new AbortController();
    assert.equal((await runAriadne(['jobs', 'cancel'], {}, ['20261120T000000Z-ab12'], controller.signal)).ok, true, 'a bare AbortSignal still works');
    const tooBig = await runAriadne(['motion', 'picks'], {}, ['snap-1'], { stdin: 'x'.repeat(MAX_STDIN + 1) });
    assert.equal(tooBig.ok, false);
    assert.equal(tooBig.error?.code, 'internal');
    const refused = await runAriadne(['motion', 'offer'], {}, ['snap-1'], { stdin: '{}' });
    assert.equal(refused.ok, false);
  });
  const calls = s.calls();
  assert.equal(calls.length, 3, 'the oversized stdin and the refused pair spawned nothing');
  assert.deepEqual(calls[0], { argv: ['motion', 'picks', '--json', '--', 'snap-1'], stdin: JSON.stringify(BODY) });
  assert.equal(calls[1].stdin, '', 'no stdin given: stdin is ignore (empty), never a pipe left open');
});

test('AC2: a real-CLI round trip through runAriadne writes a valid motion-picks.json', { timeout: 240_000 }, async () => {
  const home = tmp('home');
  const runs = tmp('runs');
  seedPinnedCatalogue(home);
  const catalogue = parseMotionCatalogue(readFileSync(MOTION_FIXTURE.catalogue, 'utf8'), MOTION_FIXTURE.catalogue);
  const run = join(runs, 'snap-1');
  mkdirSync(run, { recursive: true });
  const g = graph([state('0000000000000001', { route: '/' })], [], 'snap-1');
  writeFileSync(join(run, 'graph.json'), JSON.stringify(g));
  const offer = buildOffer({
    graph: g, contrast: null, threshold: 3, judge: null, judgeMissing: 'absent', catalogue, pin: readMotionCataloguePin(), houseDefaults: null, measured: false,
    perKind: 50, kinds: ['solid-buttons'], private: { status: 'skipped', reason: 'none' }, address: null,
  }).file;
  writeMotionOffer(run, motionOfferText(offer, catalogue, null));
  const parsed = parseMotionPicksBody(BODY);
  assert.ok(parsed.ok);
  const c = picksCall(parsed.value);
  const env = await withEnv({ ARIADNE_BIN: join(REPO, 'bin', 'ariadne.js'), ARIADNE_HOME: home, ARIADNE_RUNS: runs, NODE_TEST_CONTEXT: undefined }, () =>
    runAriadne<{ written: string[]; date: string }>(c.pair, c.options, c.positionals, { stdin: c.stdin }));
  assert.equal(env.ok, true, JSON.stringify(env));
  assert.deepEqual(env.data?.written, ['motion-picks.json']);
  const f = parseMotionPicks(readFileSync(join(run, MOTION_PICKS_FILE), 'utf8'), MOTION_PICKS_FILE, catalogue, 'snap-1');
  assert.deepEqual(f.picks.map((p) => [p.option, p.pickedBy, p.note]), [['kit-press', 'client', 'Calm.']]);
});

test('AC2: the route maps the CLI envelope to a status and a body with no message, stderr or path', () => {
  const msg = 'RAW-STDERR at /secret/path';
  const ok = picksAnswer({ ok: true, data: { written: ['motion-picks.json', 'house-defaults.yaml'], date: '2026-12-31', extra: 1 } });
  assert.deepEqual(ok, { status: 200, body: { ok: true, data: { written: ['motion-picks.json', 'house-defaults.yaml'], date: '2026-12-31' } } });
  assert.equal(picksAnswer({ ok: true, data: { written: ['house-defaults.yaml'], date: '2026-12-31' } }).status, 500, 'an odd written list is not a save');
  assert.deepEqual(picksAnswer({ ok: false, error: { code: 'not-found', message: msg } }), { status: 404, body: { ok: false, error: { code: 'not-found' } } });
  assert.deepEqual(picksAnswer({ ok: false, error: { code: 'invalid-config', message: msg }, field: 'house-defaults.yaml' }), { status: 409, body: { ok: false, error: { code: 'invalid-config' }, field: 'house-defaults.yaml' } });
  assert.deepEqual(picksAnswer({ ok: false, error: { code: 'invalid-config', message: msg }, field: 'note' }), { status: 400, body: { ok: false, error: { code: 'invalid-config' }, field: 'note' } });
  assert.deepEqual(picksAnswer({ ok: false, error: { code: 'invalid-config', message: msg }, field: '/secret/path' }), { status: 400, body: { ok: false, error: { code: 'invalid-config' } } });
  assert.deepEqual(picksAnswer({ ok: false, error: { code: 'crashed', message: msg } }), { status: 500, body: { ok: false, error: { code: 'internal' } } });
  for (const a of [ok, picksAnswer({ ok: false, error: { code: 'internal', message: msg }, field: 'house-defaults.yaml', written: ['motion-picks.json'] })]) {
    assert.ok(!JSON.stringify(a).includes('RAW-STDERR') && !JSON.stringify(a).includes('/secret'));
  }
});

test('AC2 @edge: a refusal in the second pick names it (list, pick, kind), checked against the body the route sent', async () => {
  const TWO = { ...BODY, picks: [BODY.picks[0], { kind: 'rows-lists', option: 'new-rows-hover-edge', source: 'public', myDefault: false, note: 'Quiet.' }] };
  const parsed = parseMotionPicksBody(TWO);
  assert.ok(parsed.ok);
  const sent = parsed.value;
  const msg = 'motion picks refused: note is not valid at /secret/path';
  const refusal = (extra: Record<string, unknown>) => ({ ok: false, error: { code: 'invalid-config', message: msg }, field: 'note', ...extra });
  assert.deepEqual(picksAnswer(refusal({ list: 'picks', pick: 1, kind: 'rows-lists' }), sent), {
    status: 400, body: { ok: false, error: { code: 'invalid-config' }, field: 'note', list: 'picks', pick: 1, kind: 'rows-lists' },
  });
  assert.deepEqual(picksAnswer({ ...refusal({ list: 'ratings', pick: 0, kind: 'solid-buttons' }), field: 'rating' }, sent).body,
    { ok: false, error: { code: 'invalid-config' }, field: 'rating', list: 'ratings', pick: 0, kind: 'solid-buttons' });
  // A place the body does not hold drops all three extras, never the field.
  for (const odd of [
    { list: 'picks', pick: 1, kind: 'solid-buttons' }, { list: 'picks', pick: 2, kind: 'rows-lists' }, { list: 'picks', pick: -1, kind: 'rows-lists' },
    { list: 'picks', pick: 1.5, kind: 'rows-lists' }, { list: 'picks', pick: '1', kind: 'rows-lists' }, { list: 'ratings', pick: 1, kind: 'rows-lists' },
    { list: 'other', pick: 1, kind: 'rows-lists' }, { list: 'picks', pick: 1 }, { pick: 1, kind: 'rows-lists' }, { list: 'picks', pick: 1, kind: '/secret/path' },
  ]) {
    assert.deepEqual(picksAnswer(refusal(odd), sent), { status: 400, body: { ok: false, error: { code: 'invalid-config' }, field: 'note' } }, JSON.stringify(odd));
  }
  // Without the body (or with another one) nothing is forwarded; a file refusal never carries a place.
  assert.deepEqual(picksAnswer(refusal({ list: 'picks', pick: 1, kind: 'rows-lists' })).body, { ok: false, error: { code: 'invalid-config' }, field: 'note' });
  assert.deepEqual(picksAnswer({ ...refusal({ list: 'picks', pick: 1, kind: 'rows-lists' }), field: 'motion-picks.json' }, sent).body, { ok: false, error: { code: 'invalid-config' }, field: 'motion-picks.json' });
  // The route's own parse names the same place, before any spawn.
  const bad = parseMotionPicksBody({ ...TWO, picks: [TWO.picks[0], { ...TWO.picks[1], note: 'a\u0007b' }] });
  assert.ok(!bad.ok);
  if (!bad.ok) assert.deepEqual(problemAnswer(bad.problem), { status: 400, body: { ok: false, error: { code: 'invalid-config' }, field: 'note', list: 'picks', pick: 1, kind: 'rows-lists' } });
  const whole = parseMotionPicksBody({ ...TWO, pickedBy: 'Mathew' });
  if (!whole.ok) assert.deepEqual(problemAnswer(whole.problem).body, { ok: false, error: { code: 'invalid-config' }, field: 'pickedBy' });
  // The route hands picksAnswer the body it sent, and answers its own parse refusal with problemAnswer.
  const route = readFileSync(join(REPO, 'ui', 'app', 'api', 'motion', 'picks', 'route.ts'), 'utf8');
  assert.match(route, /picksAnswer\(env, parsed\.value\)/);
  assert.match(route, /problemAnswer\(parsed\.problem\)/);
});

test('AC3 @edge: a house-defaults.yaml past its size limits is 409 with reason too-large; other reasons are dropped', () => {
  const env = (extra: Record<string, unknown>) => ({ ok: false, error: { code: 'invalid-config', message: 'RAW /secret/path' }, field: 'house-defaults.yaml', ...extra });
  assert.deepEqual(picksAnswer(env({ reason: 'too-large' })), { status: 409, body: { ok: false, error: { code: 'invalid-config' }, field: 'house-defaults.yaml', reason: 'too-large' } });
  assert.deepEqual(picksAnswer(env({})), { status: 409, body: { ok: false, error: { code: 'invalid-config' }, field: 'house-defaults.yaml' } });
  for (const reason of ['other', '/secret/path', 1, null]) assert.deepEqual(picksAnswer(env({ reason })).body, { ok: false, error: { code: 'invalid-config' }, field: 'house-defaults.yaml' }, String(reason));
  assert.ok(!('reason' in picksAnswer({ ...env({ reason: 'too-large' }), field: 'motion-picks.json' }).body), 'only for house-defaults.yaml');
  assert.ok(!('reason' in picksAnswer({ ...env({ reason: 'too-large' }), error: { code: 'internal' } }).body), 'only for a refusal');
});

test('AC2 @edge: a partial save (motion-picks.json written, house-defaults.yaml not) is its own answer, never "nothing written"', () => {
  const partial = (code: string) => ({ ok: false, error: { code, message: 'motion picks: saved only in part at /secret/path' }, field: 'house-defaults.yaml', written: ['motion-picks.json'] });
  assert.deepEqual(picksAnswer(partial('internal')), { status: 500, body: { ok: false, error: { code: 'internal' }, field: 'house-defaults.yaml', written: ['motion-picks.json'] } });
  assert.deepEqual(picksAnswer(partial('invalid-config')), { status: 409, body: { ok: false, error: { code: 'invalid-config' }, field: 'house-defaults.yaml', written: ['motion-picks.json'] } });
  assert.deepEqual(picksAnswer(partial('crashed')).body, { ok: false, error: { code: 'internal' }, field: 'house-defaults.yaml', written: ['motion-picks.json'] });
  assert.ok(isPartialSave(picksAnswer(partial('internal')).body), 'the page reads it as a partial save');
  // Only that exact shape: any other written list or field falls back to the ordinary refusal.
  for (const odd of [
    { ...partial('internal'), written: ['motion-picks.json', 'x'] },
    { ...partial('internal'), written: ['/secret/path'] },
    { ...partial('internal'), written: 'motion-picks.json' },
    { ...partial('internal'), field: 'motion-picks.json' },
    { ...partial('internal'), ok: true },
  ]) {
    assert.equal(isPartialSave(odd), false, JSON.stringify(odd));
    assert.ok(!('written' in picksAnswer(odd).body), JSON.stringify(odd));
  }
  // The page's words for it are fixed: no "Nothing was written".
  const form = readFileSync(join(REPO, 'ui', 'app', 'motion', 'offer', 'OfferForm.tsx'), 'utf8');
  const line = form.match(/const PARTIAL_TEXT =\s*"([^"]+)"/)?.[1] ?? '';
  assert.match(line, /motion-picks\.json/);
  assert.match(line, /house-defaults\.yaml was not written/);
  assert.ok(!/nothing was written/i.test(line));
});

test('AC2 @edge: through runAriadne, a CLI partial-save envelope keeps its written list for the route', async () => {
  const dir = tmp('partial');
  const bin = join(dir, 'ariadne');
  writeFileSync(bin, `#!/usr/bin/env node
require('node:fs').readFileSync(0);
process.stdout.write(JSON.stringify({ ok: false, error: { code: 'internal', message: 'RAW-STDERR /secret/path' }, field: 'house-defaults.yaml', written: ['motion-picks.json'] }) + '\\n');
process.exit(1);
`);
  chmodSync(bin, 0o755);
  const env = await withEnv({ ARIADNE_BIN: bin }, () => runAriadne(['motion', 'picks'], {}, ['snap-1'], { stdin: JSON.stringify(BODY) }));
  assert.deepEqual(picksAnswer(env), { status: 500, body: { ok: false, error: { code: 'internal' }, field: 'house-defaults.yaml', written: ['motion-picks.json'] } });
  const route = readFileSync(join(REPO, 'ui', 'app', 'api', 'motion', 'picks', 'route.ts'), 'utf8');
  assert.match(route, /const answer = picksAnswer\(env, parsed\.value\);/, 'the route answers with picksAnswer');
});

test('AC4: /api/motion/picks is a write route under ui/proxy.ts like the others, with no check of its own', () => {
  const proxy = readFileSync(join(REPO, 'ui', 'proxy.ts'), 'utf8');
  assert.match(proxy, /matcher: "\/:path\*"/, 'the proxy runs on every path');
  assert.ok(!/api\/(?:motion|priorities|measure|queue|goto|flows)/.test(proxy), 'no route-specific bypass or rule in the proxy');
  const route = readFileSync(join(REPO, 'ui', 'app', 'api', 'motion', 'picks', 'route.ts'), 'utf8');
  const code = route.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
  assert.ok(!/headers\.get\(\s*["'](?:origin|host|sec-fetch-site|content-type)/i.test(code), 'the route reads no Origin, Host, Sec-Fetch-Site or Content-Type itself');
  assert.match(code, /readCappedJson\(req, MAX_BODY\)/);
  assert.match(code, /export async function POST\(/);
  assert.ok(!/export (?:async )?function (?:GET|PUT|DELETE|PATCH)\b/.test(code), 'POST only: other methods are Next\'s 405');
  assert.ok(!/error\?\.message|\.message\b/.test(code), 'the CLI\'s message never reaches the answer');
  // The other write routes are covered the same way: none of them checks Origin itself either.
  for (const r of ['priorities', 'measure', 'queue', 'goto', 'flows']) {
    const t = readFileSync(join(REPO, 'ui', 'app', 'api', r, 'route.ts'), 'utf8').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
    assert.ok(!/headers\.get\(\s*["']origin/i.test(t), r);
  }
});

test('D8: the app\'s CSP gains frame-src for the demo host origin only; every other directive is unchanged', async () => {
  const directives = (csp: string) => new Map(csp.split(';').map((d) => d.trim().split(/\s+/)).map(([k, ...v]) => [k, v.join(' ')]));
  await withEnv({ [DEMO_ORIGIN_ENV]: undefined }, async () => {
    const off = directives(buildCsp('bm9uY2U='));
    assert.equal(off.get('frame-src'), "'none'");
    assert.equal(off.get('frame-ancestors'), "'none'");
  });
  await withEnv({ [DEMO_ORIGIN_ENV]: 'http://127.0.0.1:41234' }, async () => {
    const on = directives(buildCsp('bm9uY2U='));
    assert.equal(on.get('frame-src'), 'http://127.0.0.1:41234');
    assert.deepEqual([...on.keys()], [
      'default-src', 'script-src', 'style-src', 'img-src', 'font-src', 'connect-src', 'worker-src', 'frame-src', 'object-src', 'base-uri', 'form-action', 'frame-ancestors',
    ]);
    assert.equal(on.get('frame-ancestors'), "'none'");
    assert.equal(on.get('default-src'), "'self'");
  });
  await withEnv({ [DEMO_ORIGIN_ENV]: 'http://evil.example:1' }, async () => assert.equal(directives(buildCsp('x')).get('frame-src'), "'none'"));
});

test('`ariadne ui` hands the UI server the repo root for the demo host', () => {
  const env = uiServerEnv({}, { port: 3200, repoRoot: '/r', cliEntry: '/r/bin/ariadne.js' });
  assert.equal(env.ARIADNE_REPO_ROOT, '/r');
  const inherited = uiServerEnv({ [DEMO_ORIGIN_ENV]: 'http://127.0.0.1:3200' }, { port: 3200, repoRoot: '/r', cliEntry: '/r/bin/ariadne.js' });
  assert.equal(inherited[DEMO_ORIGIN_ENV], undefined, 'an inherited demo origin is dropped: only the UI server\'s own host sets it');
  const inst = readFileSync(join(REPO, 'ui', 'instrumentation.ts'), 'utf8');
  assert.ok(inst.indexOf('delete process.env[DEMO_ORIGIN_ENV]') >= 0 && inst.indexOf('delete process.env[DEMO_ORIGIN_ENV]') < inst.indexOf('await ensureDemoHost()'), 'register() drops it before starting the host');
});

test('a demo origin on the app\'s own port is never used (frame-src stays none)', async () => {
  const directives = (csp: string) => new Map(csp.split(';').map((d) => d.trim().split(/\s+/)).map(([k, ...v]) => [k, v.join(' ')]));
  await withEnv({ [DEMO_ORIGIN_ENV]: 'http://127.0.0.1:41234', PORT: '41234' }, async () => {
    assert.equal(demoHostOrigin(), null);
    assert.equal(directives(buildCsp('x')).get('frame-src'), "'none'");
  });
  await withEnv({ [DEMO_ORIGIN_ENV]: 'http://127.0.0.1:41234', PORT: '3417' }, async () => assert.equal(demoHostOrigin(), 'http://127.0.0.1:41234'));
});
