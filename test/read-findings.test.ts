import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { createReadApi, NotFoundError } from '../src/read/index.ts';
import { summarizeQuality, type QualityMember } from '../ui/lib/quality.ts';

const id = 'quality-fixture-desktop-20261205T000000Z';
const state = 'a000000000000001';
const q1 = {
  schema: 1, kind: 'ariadne-quality-findings', run: id, undecided: { 'missing-h1': { 'heading-level': 2 } },
  findings: [{
    state, path: '/checkout?private=planted#section', check: 'missing-main', class: 'decisive', severity: 'info',
    boxes: [], evidence: 'Name <img src=x onerror=alert(1)>\u202E', typedValue: 'planted-typed-value',
  }],
};
const q3 = {
  schema: 1, kind: 'ariadne-judged-states', run: id, session_id: 'session-1',
  model: { model: 'fixture-model', reported: null }, judged_at: '2026-12-05T00:00:00Z', spend_usd: 0.05, images: 1,
  states: [{
    state, path: 'https://user:secret@example.test/checkout?q=planted', reason: 'random', flags: [],
    tiles: [{ index: 3, y: 2734, aligned: 'bottom', asked: ['readability'], cells: [], counted: [{
      criterion: 'readability', severity: 'major', region: 'above the button', text: 'Cookie: session=planted',
    }] }],
  }], not_judged: [], criteria_not_judged: [{ criterion: 'touch-comfort', reason: 'Contact person@example.test' }],
};

function setup(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'read-quality-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const runsRoot = join(root, 'runs');
  const run = join(runsRoot, id);
  mkdirSync(run, { recursive: true });
  writeFileSync(join(run, 'graph.json'), '{}');
  const put = (file: string, value: unknown) => writeFileSync(join(run, file), JSON.stringify(value));
  return { api: createReadApi({ runsRoot, home: root, curvesRepo: null }), put, run, root };
}

test('quality reader distinguishes absent, unsupported and malformed artifacts', (t) => {
  const { api, put, run } = setup(t);
  assert.deepEqual(api.loadRunQuality(id), { findings: { status: 'missing' }, judgement: { status: 'missing' } });
  put('findings.json', { ...q1, schema: 'private@example.test' });
  put('judged.json', { ...q3, kind: 'private@example.test' });
  assert.deepEqual(api.loadRunQuality(id), {
    findings: { status: 'refused', message: 'findings.json: unsupported schema' },
    judgement: { status: 'refused', message: 'judged.json: unsupported kind' },
  });
  put('findings.json', { ...q1, kind: 'other-findings' });
  put('judged.json', { ...q3, schema: 2 });
  assert.deepEqual(api.loadRunQuality(id), {
    findings: { status: 'refused', message: 'findings.json: unsupported kind' },
    judgement: { status: 'refused', message: 'judged.json: unsupported schema' },
  });
  writeFileSync(join(run, 'judged.json'), 'private@example.test');
  assert.deepEqual(api.loadRunQuality(id).judgement, { status: 'refused', message: 'judged.json: invalid JSON or file contents' });
  put('findings.json', { ...q1, run: 'a-different-run' });
  assert.deepEqual(api.loadRunQuality(id).findings, { status: 'refused', message: 'findings.json: belongs to a different run' });
});

test('quality reader projects paths and quoted data without private fields', (t) => {
  const { api, put, run } = setup(t);
  put('findings.json', q1);
  put('judged.json', q3);
  const { findings, judgement } = api.loadRunQuality(id);
  assert.equal(findings.status, 'available');
  assert.equal(judgement.status, 'available');
  assert.equal(findings.data.findings[0].evidence, 'Name <img src=x onerror=alert(1)>\\u{202E}');
  assert.equal(findings.data.findings[0].path, '/checkout');
  assert.equal(judgement.data.states[0].path, '/checkout');
  assert.equal(judgement.data.states[0].tiles[0].y, 2734);
  assert.equal(judgement.data.states[0].tiles[0].counted[0]?.text, '[private text omitted]');
  assert.doesNotMatch(JSON.stringify({ findings, judgement }), /planted|person@example|user:secret|typedValue/);
  assert.equal(readFileSync(join(run, 'findings.json'), 'utf8'), JSON.stringify(q1));
  assert.equal(readFileSync(join(run, 'judged.json'), 'utf8'), JSON.stringify(q3));
});

test('quality reader refreshes cached results after edits, replacement and deletion', (t) => {
  const { api, put, run } = setup(t);
  put('findings.json', q1);
  const first = api.loadRunQuality(id);
  assert.deepEqual(api.loadRunQuality(id), first);
  // A caller cannot poison the shared cache by changing its returned projection.
  const mutable = api.loadRunQuality(id);
  if (mutable.findings.status === 'available') {
    (mutable.findings.data.findings as unknown[]).length = 0;
  }
  assert.deepEqual(api.loadRunQuality(id), first);
  put('findings.json', { ...q1, findings: [] });
  assert.notDeepEqual(api.loadRunQuality(id), first);
  put('replacement.json', q1);
  renameSync(join(run, 'replacement.json'), join(run, 'findings.json'));
  assert.deepEqual(api.loadRunQuality(id), first);
  rmSync(join(run, 'findings.json'));
  assert.equal(api.loadRunQuality(id).findings.status, 'missing');
});

test('quality reader confines both artifacts to the requested member of the runs root', (t) => {
  const { api, put, run, root } = setup(t);
  for (const invalid of ['../outside', '/absolute/path', 'missing-run']) {
    assert.throws(() => api.loadRunQuality(invalid), NotFoundError);
  }
  mkdirSync(join(root, 'docs', 'ui-quality'), { recursive: true });
  const outside = join(root, 'docs', 'ui-quality', 'findings.json');
  writeFileSync(outside, JSON.stringify(q1));
  assert.equal(api.loadRunQuality(id).findings.status, 'missing');
  symlinkSync(outside, join(run, 'findings.json'));
  put('judged.json', q3);
  assert.equal(api.loadRunQuality(id).findings.status, 'refused');
  assert.equal(api.loadRunQuality(id).judgement.status, 'available');
  assert.equal(readFileSync(outside, 'utf8'), JSON.stringify(q1));
});

test('quality summary adds member shares of a session and counts random-sample misses', () => {
  const tile = (severity: string) => ({ index: 0, y: 0, aligned: 'top' as const, asked: [], cells: [],
    counted: [{ criterion: 'readability', severity, region: 'top', text: 'small' }] });
  const member = (name: string, spend: number, images: number, flagged: boolean): QualityMember => ({
    id: name, name,
    quality: {
      findings: { status: 'available', data: { undecided: [{ check: 'overlap', fact: 'box', count: 2 }], findings: flagged
        ? [{ state: 's-random', path: '/a', check: 'overlap', class: 'judge-confirms', severity: 'minor', boxes: [], evidence: 'x' }]
        : [] } },
      judgement: { status: 'available', data: {
        sessionId: 'one-session', model: 'fixture', date: '', spend, images, notJudged: [], criteriaNotJudged: [],
        states: [{ state: 's-random', path: '/a', reason: 'random', flags: [], tiles: [tile('major')] }],
      } },
    },
  });
  const summary = summarizeQuality([member('desktop', 0.25, 3, false), member('mobile', 0.5, 4, true)]);
  assert.deepEqual(summary.sessions, [{ sessionId: 'one-session', model: 'fixture', date: '', spend: 0.75, images: 7 }]);
  // The mobile state was flagged by code, so only the desktop one is a miss.
  assert.deepEqual([summary.misses, summary.randomTiles], [1, 2]);
  assert.deepEqual(summary.undecided, [['box', 4]]);
});
