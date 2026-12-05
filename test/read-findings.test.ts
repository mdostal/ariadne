import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { createReadApi, NotFoundError } from '../src/read/index.ts';
import { judgedReason, judgementNotice, skippedReason, summarizeQuality, type QualityMember } from '../ui/lib/quality.ts';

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
  rmSync(join(run, 'judged.json'));
  writeFileSync(join(root, 'docs', 'judged.json'), JSON.stringify(q3));
  symlinkSync(join(root, 'docs', 'judged.json'), join(run, 'judged.json'));
  assert.equal(api.loadRunQuality(id).judgement.status, 'refused');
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

// One finding and one counted judge finding per string, to see which of them each file's reader shows.
const withEvidence = (texts: readonly string[]) => ({ ...q1, findings: texts.map((evidence) => ({ ...q1.findings[0], evidence })) });
const withJudgeText = (texts: readonly string[]) => ({ ...q3, states: [{ ...q3.states[0], tiles: [{ ...q3.states[0]!.tiles[0],
  counted: texts.map((text) => ({ criterion: 'readability', severity: 'major', region: 'top', text })) }] }] });
function shown(api: ReturnType<typeof setup>['api']) {
  const { findings, judgement } = api.loadRunQuality(id);
  assert.equal(findings.status, 'available');
  assert.equal(judgement.status, 'available');
  return {
    evidence: findings.data.findings.map((f) => f.evidence),
    judged: judgement.data.states[0]!.tiles[0]!.counted.map((f) => f.text),
  };
}

test('quality reader hides what each writer refuses and shows the evidence it allows', (t) => {
  const { api, put } = setup(t);
  const allowed = ['textbox "Password:" 20x20 px, under 24 px', 'link "Authorization = admin" 10x10 px',
    '2 links named "Reset password: help" lead to different routes', 'button "Cookie settings" overlaps "Need help?"'];
  const refused = ['link "person@example.test"', 'link to /reset?token=planted', 'Set-Cookie: planted', '__session planted'];
  put('findings.json', withEvidence([...allowed, ...refused]));
  const judgeAllowed = ['The "Password:" field has no visible label', 'The link "Authorization = admin" is small'];
  const judgeRefused = ['It shows password: hunter2planted', 'Bearer plantedcredential123', 'Authorization: planted',
    'key sk-ant-plantedplanted', 'Cookie: planted', 'mail person@example.test'];
  put('judged.json', withJudgeText([...judgeAllowed, ...judgeRefused]));
  const omitted = (n: number) => Array<string>(n).fill('[private text omitted]');
  assert.deepEqual(shown(api), {
    evidence: [...allowed, ...omitted(refused.length)],
    judged: [...judgeAllowed, ...omitted(judgeRefused.length)],
  });
});

test('quality reader clips long text on code points, as the writer counts it', (t) => {
  const { api, put } = setup(t);
  const fits = '\u{1F600}'.repeat(300);
  put('findings.json', withEvidence([fits, `${fits}x`]));
  put('judged.json', withJudgeText([`a${fits}`]));
  const { evidence, judged } = shown(api);
  assert.equal(evidence[0], fits);
  assert.equal(evidence[1], `${'\u{1F600}'.repeat(299)}…`);
  assert.equal(judged[0], `a${'\u{1F600}'.repeat(298)}…`);
  // In Unicode mode a pair is one character, so this matches a lone surrogate only.
  assert.doesNotMatch([...evidence, ...judged].join(' '), /\p{Surrogate}/u);
});

test('quality reader calls a file that is there but cannot be read unreadable, not missing', (t) => {
  const { api, put, run } = setup(t);
  const findings = join(run, 'findings.json');
  const judged = join(run, 'judged.json');
  const refused = (file: string, why: string) => ({ status: 'refused', message: `${file}: unreadable, ${why}` });
  mkdirSync(findings);
  execFileSync('mkfifo', [judged]);
  assert.deepEqual(api.loadRunQuality(id), {
    findings: refused('findings.json', 'it is a directory'),
    judgement: refused('judged.json', 'it is a FIFO'),
  });
  rmSync(findings, { recursive: true });
  rmSync(judged);
  put('findings.json', q1);
  chmodSync(findings, 0o000);
  // root reads any file, so the permission case needs an ordinary user.
  if (process.getuid?.() !== 0) {
    assert.deepEqual(api.loadRunQuality(id).findings, refused('findings.json', 'it cannot be opened (check its permissions)'));
  }
  chmodSync(findings, 0o600);
  assert.equal(api.loadRunQuality(id).findings.status, 'available');
  assert.equal(api.loadRunQuality(id).judgement.status, 'missing');
});

test('quality reader holds judged.json back while its publication is unfinished', (t) => {
  const { api, put, run } = setup(t);
  put('findings.json', q1);
  const pointer = join(run, 'judged.pending.json');
  const judgement = () => api.loadRunQuality(id).judgement;
  put('judged.pending.json', {});
  // The first publication of a run: the pointer is there before judged.json is.
  assert.equal(judgement().status, 'pending');
  put('judged.json', q3);
  const pending = judgement();
  assert.equal(pending.status, 'pending');
  assert.match(judgementNotice(pending as Exclude<typeof pending, { status: 'available' }>),
    /^Judgement pending: being published\. judged\.json of this run is not published: /);
  assert.equal(api.loadRunQuality(id).findings.status, 'available');
  rmSync(pointer);
  assert.equal(judgement().status, 'available');
  put('judged.json', { ...q3, images: 2 });
  const next = judgement();
  assert.equal(next.status === 'available' && next.data.images, 2);
});

test('quality reader takes every reason the judge session writes, and shows an unknown one as it is', (t) => {
  const { api, put } = setup(t);
  const judged = ['representative', 'flagged', 'random', 'baseline', 'untriaged', 'a new reason'];
  const other = 'b000000000000002';
  const notJudged: [string, string, string][] = [
    ['same-screen', `same screen as ${other}`, `Same screen as ${other}`],
    ['same-image', `same image bytes as ${other}`, `Same image bytes as ${other}`],
    ['decided-by-code', `decisive findings (target-size); same screen as ${other}`,
      `Decided by code · decisive findings (target-size); same screen as ${other}`],
    ['not-sampled', `not in random sample; same screen as ${other}`, `Not in the sample · same screen as ${other}`],
    ['unjudged', 'no screenshot stored', 'Could not be judged · no screenshot stored'],
    ['owner-excluded', 'left out by the owner-approved selection representatives', 'Left out by the owner-approved selection, option “representatives”'],
    ['budget-cap', 'stopped early', 'budget-cap (a reason this viewer does not know) · stopped early'],
  ];
  const idOf = (index: number) => `c${String(index).padStart(15, '0')}`;
  put('judged.json', {
    ...q3,
    states: judged.map((reason, index) => ({ ...q3.states[0], state: idOf(index), reason, flags: reason === 'flagged' ? ['overlap'] : [] })),
    not_judged: notJudged.map(([reason, detail], index) => ({ state: idOf(100 + index), reason, detail })),
  });
  const { judgement } = api.loadRunQuality(id);
  assert.equal(judgement.status, 'available');
  assert.deepEqual(judgement.data.states.map(judgedReason), [
    'Representative of its screen', 'Flagged by code · overlap', 'Random sample', 'Judged again to compare with the baseline',
    'Judged without triage', 'a new reason (a reason this viewer does not know)',
  ]);
  assert.deepEqual(notJudged.map((_, index) => skippedReason(judgement.data, idOf(100 + index))), notJudged.map(([, , words]) => words));
});
