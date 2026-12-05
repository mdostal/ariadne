// The unbounded-call scanner (test/unbounded-calls.ts) checked against its own fixtures
// (test/fixtures/unbounded-scan/src/). Review round 2 (N4): the reviewer added eight unbounded calls to a
// copy of src/ and the scanner missed all eight. Each is a fixture line marked `// flag: case N` that must
// be flagged; the negative controls next to them must not be. No browser: the scan only reads types.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanUnboundedCalls } from './unbounded-calls.ts';

const FIX = resolve(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'unbounded-scan');
// Guards by declaration (review 3, F8b): the fixture's bounded and withTimeout, declared in src/guard.ts.
const GUARDS = { 'src/session.ts': ['src/guard.ts:bounded'] };
const GLOBAL = ['src/guard.ts:withTimeout'];

/** `file:line` of every fixture line carrying `marker`, with what follows it. */
function marked(file: string, marker: RegExp): Map<string, string> {
  const out = new Map<string, string>();
  readFileSync(join(FIX, file), 'utf8').split('\n').forEach((l, i) => {
    const m = l.match(marker);
    if (m) out.set(`${file}:${i + 1}`, m[1].trim());
  });
  return out;
}

test('review round 2, N4 and review 3, F8: each of the reviewers\' unbounded calls is flagged, and nothing else', () => {
  const r = scanUnboundedCalls(FIX, { roots: ['src/session.ts'], guards: GUARDS, globalGuards: GLOBAL });
  const want = new Map([...marked('src/session.ts', /\/\/ flag: (.*)$/), ...marked('src/probe.ts', /\/\/ flag: (.*)$/)]);
  const got = new Map(r.unbounded.map((u) => [`${u.file}:${u.line}`, u.kind]));
  for (const [where, what] of want) assert.ok(got.has(`src/${where.replace(/^src\//, '')}`), `${what} (${where}) is flagged\n${JSON.stringify(r.unbounded, null, 1)}`);
  assert.deepEqual([...got.keys()].sort(), [...want.keys()].sort(), `exactly the marked lines are flagged\n${JSON.stringify(r.unbounded, null, 1)}`);
  // The eight cases, by kind: aliases and indirect calls are references, the event wait has its own kind,
  // a closure run later is an unguarded call, and an opener's or a helper's new caller is a caller.
  const kindAt = (needle: string): string | undefined => r.unbounded.find((u) => want.get(`${u.file}:${u.line}`) === needle)?.kind;
  assert.equal(kindAt('case 1'), 'reference');
  assert.equal(kindAt('case 2'), 'reference');
  assert.equal(kindAt('case 3'), 'call');
  assert.equal(kindAt('case 4'), 'call');
  assert.equal(kindAt('case 5'), 'event-wait');
  assert.equal(kindAt('case 6'), 'reference');
  assert.equal(kindAt('case 7'), 'call', 'a method of the object an opener returns is not covered by the opener\'s justification');
  assert.equal(kindAt('case 7, new caller'), 'caller', 'a new unbounded caller of a function justified by its callers');
  assert.equal(kindAt('case 8'), 'caller');
  // Review 3, F8 (crawl follow-ups): a cast to any or unknown, and a local function named like a guard.
  assert.equal(kindAt('case 9'), 'cast');
  assert.equal(kindAt('case 9, unknown'), 'cast');
  assert.equal(kindAt('case 10'), 'call', 'a local function named bounded is not the guard');
  assert.equal(kindAt('case 10, global name'), 'call', 'a local function named withTimeout is not the global guard');
});

test('review 3, F8: the real tree\'s guards are all named by declaration, none by a bare name', async () => {
  const { GUARDS: REAL, GLOBAL_GUARDS } = await import('./unbounded-calls.ts');
  for (const spec of [...GLOBAL_GUARDS, ...Object.values(REAL).flat()]) assert.match(spec, /^(src\/[\w/.-]+:)?(type \w+|[\w.]+)$/, spec);
  assert.ok(Object.values(REAL).flat().every((s) => s.includes('.') || s.startsWith('type ')), 'no guard is trusted by a bare name');
});

test('review round 2, N4: a module no session root imports is listed as outside and not checked; once a root imports it, it is', () => {
  const r = scanUnboundedCalls(FIX, { roots: ['src/session.ts'], guards: GUARDS, globalGuards: GLOBAL });
  assert.deepEqual(r.outside, ['src/outside.ts']);
  assert.ok(!r.session.includes('src/outside.ts'));
  assert.ok(!r.unbounded.some((u) => u.file === 'src/outside.ts'));
  const asRoot = scanUnboundedCalls(FIX, { roots: ['src/session.ts', 'src/outside.ts'], guards: GUARDS, globalGuards: GLOBAL });
  const line = [...marked('src/outside.ts', /\/\/ flag-if-root: (.*)$/).keys()][0];
  assert.ok(asRoot.unbounded.some((u) => `${u.file}:${u.line}` === line), JSON.stringify(asRoot.unbounded));
  assert.deepEqual(asRoot.outside, []);
});

test('review round 2, N4: every function-wide justification is accepted only with its callers checked (they all appear as justified)', () => {
  const r = scanUnboundedCalls(FIX, { roots: ['src/session.ts'], guards: GUARDS, globalGuards: GLOBAL });
  const fn = r.justified.filter((j) => j.scope === 'function').map((j) => `${j.file}:${j.line}`);
  // openProbe's goto, selectorCheck's wait and boundedEverywhere's evaluate are accepted by their functions' comments.
  assert.equal(fn.filter((f) => f.startsWith('src/probe.ts:')).length, 3, JSON.stringify(r.justified));
});
