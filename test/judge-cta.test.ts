// The cta part of `ariadne judge` (docs/judge.md, contract J1): the dostal-tools CTA check run in graph mode on each
// member's graph.json, with --primary built from contrast.json, mapped and scrubbed into tools-judge.json, and the
// "Calls to action (suggestions)" section of `ariadne summarize`. The tool is a fake script in a temporary checkout
// (test/fixtures/judge/fakes.ts), so no private code is needed.
// Behaviour spec: .pHive/epics/motion-grading/specs/judge-wiring.feature (the cta part, --primary, exit codes,
// privacy, the summary section).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { judgeCommand, type JudgeDeps } from '../src/judge/cli.ts';
import { runCta, toolMessage } from '../src/judge/dostal-tools.ts';
import { ctaPart, ctaWritable, failReason, JUDGE_FILE, judgeJson, judgeMarkdown, JudgeRefused, parseJudge, type CtaPart, type ToolsJudgeFile } from '../src/judge/tools-judge.ts';
import { readJudgeBeside, readMeasuresBeside } from '../src/judge/read.ts';
import type { CrawlSetManifest } from '../src/crawl/crawl-set-types.ts';
import { summaryMarkdown } from '../src/summary.ts';
import { graph, state, ctl } from './chart-helpers.ts';
import { AT_FORMS, ctaTool, demo, fakeCheckout, fakeMotion, RESULT, runDir, tmp, type CtaTool } from './fixtures/judge/fakes.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const readJudge = (d: string): ToolsJudgeFile => parseJudge(readFileSync(join(d, JUDGE_FILE), 'utf8'));

function deps(tool: CtaTool, more: Partial<JudgeDeps> = {}): JudgeDeps {
  return { findCheckout: () => tool.checkout, loadMotion: async () => fakeMotion as never, runCompliance: () => RESULT, ...more };
}

/** A UI-law sample whose solid-filled actions have these WCAG ratios against their surround. */
function sample(actions: [string, number][]) {
  return {
    viewport: { width: 1280, height: 800 }, colours: [], actionsSeen: actions.length,
    actions: actions.map(([name, ratio]) => ({ name, tag: 'button', box: { x: 0, y: 0, width: 80, height: 32 }, fill: '#123456', fillShare: 1, surround: '#ffffff', ratio, apca: null })),
  };
}

const ok = (actions: [string, number][]) => ({ status: 'ok', uiLaws: sample(actions) });

function writeContrast(d: string, states: Record<string, Record<string, unknown>>, themes = ['light', 'dark']): void {
  writeFileSync(join(d, 'contrast.json'), JSON.stringify({
    contrastVersion: 2, snapshotId: 'snap-1', themes, rules: [], startedAt: '', finishedAt: '', skipped: [], blockedRequests: [], states,
  }));
}

function writeMeasures(d: string, m: unknown): void {
  writeFileSync(join(d, 'measures.json'), JSON.stringify(m));
}

/** A measures.json (after PANT-3229) with these primary-action counts per screen and theme. */
function measures(threshold: number, counts: Record<string, [string, Record<string, number>]>) {
  return {
    measuresVersion: 1, snapshotId: 'snap-1', target: 'demo', role: 'signed-out', viewport: 'desktop', contrastThemes: ['light', 'dark'],
    config: { laws: { primaryActionsTarget: 1, primaryMinRatio: threshold, accentMinChroma: 0.06, accentMaxShare: 0.15, progressMinSteps: 3 } },
    screens: Object.entries(counts).map(([stateId, [route, byTheme]]) => ({
      stateId, route, title: stateId,
      uiLaws: {
        primaryActions: Object.fromEntries(Object.entries(byTheme).map(([t, n]) => [t, { count: n, actions: [], standout: null }])),
        colourShare: {}, flags: [],
      },
    })),
    flows: [], deadEnds: [], edgesNotRecorded: [],
  };
}

async function withTool(mode: Parameters<typeof ctaTool>[0], fn: (tool: CtaTool, d: string) => Promise<void>, g = demo()): Promise<void> {
  const tool = ctaTool(mode);
  const d = runDir(g);
  try {
    await fn(tool, d);
  } finally {
    rmSync(d, { recursive: true, force: true });
    rmSync(tool.dir, { recursive: true, force: true });
  }
}

/** A crawl set of two members (desktop, mobile) under a fresh runs root. */
function twoMembers(desk = demo('demo-desktop-20261230T000000Z'), phone = demo('demo-mobile-20261230T000000Z', { name: 'mobile', width: 390, height: 844 })) {
  const root = join(tmp('set'), 'runs');
  const setId = 'demo-set-20261230T000000Z';
  const dirs = [runDir(desk, root), runDir(phone, root)];
  const vp = (name: string, width: number, height: number) => ({ name, width, height, class: name as 'desktop', source: 'preset' as const });
  const manifest: CrawlSetManifest = {
    setVersion: 1, id: setId, target: 'demo', role: 'signed-out', mode: 'bounded', configPath: '', configHash: 'c'.repeat(64),
    createdAt: '2026-12-30T00:00:00.000Z', viewports: [vp('desktop', 1280, 800), vp('mobile', 390, 844)],
    members: [
      { viewportName: 'desktop', snapshotId: desk.snapshot.id, runDir: '/nonexistent', status: 'complete' },
      { viewportName: 'mobile', snapshotId: phone.snapshot.id, runDir: '/nonexistent', status: 'complete' },
    ],
    status: 'complete', breakpoints: null,
  };
  mkdirSync(join(root, 'sets', setId), { recursive: true });
  writeFileSync(join(root, 'sets', setId, 'set.json'), JSON.stringify(manifest));
  return { root, setDir: join(root, 'sets', setId), dirs };
}

// ---------- the cta part ----------

test('The CTA tool runs on each member\'s own graph, never on a URL', async () => {
  const tool = ctaTool();
  const phoneGraph = demo('demo-mobile-20261230T000000Z', { name: 'mobile', width: 390, height: 844 });
  phoneGraph.states[1].controls.push(ctl({ key: 'button|Get started|0', name: 'Get started' }));
  const set = twoMembers(undefined, phoneGraph);
  try {
    assert.equal(await judgeCommand([set.setDir], deps(tool)), 0);
    const calls = tool.calls();
    assert.equal(calls.length, 2, 'once per member');
    assert.deepEqual(calls.map((c) => c.args[c.args.indexOf('--graph') + 1]).sort(), set.dirs.map((d) => join(d, 'graph.json')).sort());
    for (const c of calls) {
      assert.equal(c.args.includes('--url'), false);
      assert.ok(!c.args.some((a) => /^https?:/.test(a)), 'never given a URL');
    }
    const names = set.dirs.map((d) => readJudge(d).cta!.screens!.flatMap((s) => s.actions.map((a) => a.name)).sort());
    assert.deepEqual(names, [['Learn more'], ['Get started', 'Learn more']]);
  } finally {
    rmSync(dirname(set.root), { recursive: true, force: true });
    rmSync(tool.dir, { recursive: true, force: true });
  }
});

const RESULT_CTA = {
  kind: 'dostal-cta-result', schema: 1, tool: 'cta-check', tool_version: '1.1.0', mode: 'graph',
  source: { graph: 'graph.json', snapshot: 'snap-1', target: 'demo', viewport: 'desktop' }, primary: { given: false },
  confidence: 'medium', counts: { screens: 2, checked: 4, flagged: 1 },
  screens: [
    { id: 'lib', route: '/library', url: 'https://app.test/library', title: 'Library', basis: 'heuristic', confidence: 'medium', checked: 2, findings: [] },
    { id: 'home', route: '/', url: 'https://app.test/', title: 'Home', basis: 'heuristic', confidence: 'medium', checked: 2, findings: [
      { key: 'link|Learn more|0', name: 'Learn more', role: 'link', tag: 'a', label: 'Learn more', confidence: 'medium', why: 'rule',
        context: { heading: 'Fake heading', section: null }, hint: 'fake hint for Learn more' },
    ] },
  ],
  notes: [],
};

test('The tool\'s result is mapped, not passed through', () => {
  const g = demo();
  const p = ctaPart(RESULT_CTA, g, null);
  assert.equal(p.status, 'checked');
  assert.deepEqual(p.screens, [{ state: 'home', path: '/', actions: [{ name: 'Learn more', hint: 'fake hint for Learn more' }] }]);
  const text = JSON.stringify(p);
  for (const dropped of ['basis', 'findings', 'label', 'url', 'key', 'title', 'context']) assert.equal(text.includes(`"${dropped}"`), false, dropped);
});

// In RESULT_CTA the tool's route and the graph's route are the same, so the test above cannot tell which one the
// path came from. Here they differ: the graph's route for the state wins (without its query), as the scenario says.
test('The tool\'s result is mapped: the path is the graph\'s route for the state, not the tool\'s', () => {
  const at = (id: string, route: string) => ctaPart({ ...RESULT_CTA, screens: [{ ...RESULT_CTA.screens[1], id, route }] }, demo(), null).screens!.map((s) => [s.state, s.path]);
  assert.deepEqual(at('home', '/somewhere-else'), [['home', '/']]);
  assert.deepEqual(at('lib', '/tool-route?x=1'), [['lib', '/library']]);
});

test('The tool\'s fallback note is kept', () => {
  const note = 'fake note: 1 of 2 screens used the fallback';
  const p = ctaPart({ ...RESULT_CTA, confidence: 'mixed', primary: { given: true, file: 'primary.json' }, notes: [note] }, demo(), null);
  assert.equal(p.note, note);
  assert.equal('note' in ctaPart(RESULT_CTA, demo(), null), false);
});

/** A RESULT_CTA whose flagged screen ("home") is changed by `screen`, and the result by `more`. */
const withHome = (screen: Record<string, unknown>, more: Record<string, unknown> = {}) =>
  ({ ...RESULT_CTA, ...more, screens: [RESULT_CTA.screens[0], { ...RESULT_CTA.screens[1], ...screen }] });
const FINDING = RESULT_CTA.screens[1].findings[0];

/** Broken CTA tool output: each is refused (the part is then failed), never coerced into a name, hint or list. */
const BROKEN: [string, unknown, RegExp][] = [
  ['a finding name that is not a string', withHome({ findings: [{ ...FINDING, name: 41 }] }), /screen 2 finding 1 needs a string name and hint/],
  ['a finding without a name', withHome({ findings: [{ ...FINDING, name: undefined }] }), /screen 2 finding 1 needs a string name and hint/],
  ['a hint that is not a string', withHome({ findings: [{ ...FINDING, hint: { text: 'x' } }] }), /screen 2 finding 1 needs a string name and hint/],
  ['a finding without a hint', withHome({ findings: [{ ...FINDING, hint: undefined }] }), /screen 2 finding 1 needs a string name and hint/],
  ['a finding that is not an object', withHome({ findings: [FINDING, 'Learn more'] }), /screen 2 finding 2 needs a string name and hint/],
  ['findings that is not a list', withHome({ findings: { 0: FINDING } }), /screen 2 findings is not a list/],
  ['a screen without findings', withHome({ findings: undefined }), /screen 2 findings is not a list/],
  ['a screen that is not an object', { ...RESULT_CTA, screens: [null] }, /screen 1 is not an object/],
  ['a screen id that is not a string', withHome({ id: 7 }), /screen 2 has no string id/],
  ['a route that is not a string', withHome({ route: ['/'] }), /screen 2 route is not a string/],
  ['notes that are not strings', withHome({}, { notes: [{ text: 'n' }] }), /notes is not a list of strings/],
  ['a tool_version that is not a string', withHome({}, { tool_version: 1.1 }), /tool_version is not a string/],
];

test('Broken tool output is refused, not coerced', () => {
  for (const [what, result, why] of BROKEN) {
    assert.throws(() => ctaPart(result, demo(), null), (e: Error) => e instanceof JudgeRefused && /^CTA result is broken: /.test(e.message) && why.test(e.message), what);
  }
  // Absent route, notes and tool_version are fine.
  const bare = { ...withHome({ route: undefined }), notes: undefined, tool_version: undefined };
  assert.deepEqual(ctaPart(bare, demo(), null), { status: 'checked', screens: [{ state: 'home', path: '/', actions: [{ name: 'Learn more', hint: 'fake hint for Learn more' }] }] });
});

test('A path in the tool\'s note is cut to its last part, as in a failure reason', () => {
  const run = join(tmpdir(), 'runs', 'acme-corp-20261230T000000Z');
  const checkout = join(tmpdir(), 'deps', 'dostal-tools-internal');
  const notes = [`read ${join(run, 'graph.json')} and ${join(checkout, 'scripts', 'ui', 'cta_words.json')}`, `wrote nothing to ${join(homedir(), 'acme-corp', 'x.json')}`];
  const p = ctaPart({ ...RESULT_CTA, notes }, demo(), null, [run, checkout]);
  assert.equal(p.note, 'read graph.json and cta_words.json wrote nothing to x.json');
});

// ---------- privacy ----------

test('Paths lose query strings and fragments', () => {
  const g = graph([state('lib', { route: '/library?tab=all#top' })], []);
  const r = { ...RESULT_CTA, screens: [{ ...RESULT_CTA.screens[1], id: 'lib', route: '/library?tab=all#top' }] };
  assert.equal(ctaPart(r, g, null).screens![0].path, '/library');
  // A screen the graph does not know keeps the tool's route, cut the same way.
  assert.equal(ctaPart({ ...r, screens: [{ ...r.screens[0], id: 'gone' }] }, g, null).screens![0].path, '/library');
});

test('E-mail addresses and the sign-in address are redacted', async () => {
  const g = demo();
  (g.snapshot as unknown as { signIn: { email: string } }).signIn = { email: 'tester@localhost' };
  const finding = { ...RESULT_CTA.screens[1].findings[0], name: 'Mail ann@example.com or tester@localhost', hint: 'Write to ann@example.com; signed in as tester@localhost.' };
  const result = { ...RESULT_CTA, screens: [{ ...RESULT_CTA.screens[1], id: 'other', route: '/u/ann@example.com/tester@localhost', findings: [finding] }] };
  await withTool({ result }, async (tool, d) => {
    assert.equal(await judgeCommand([d], deps(tool)), 0);
    assert.ok(existsSync(join(d, JUDGE_FILE)), 'tools-judge.json is written');
    const s = readJudge(d).cta!.screens![0];
    assert.equal(s.path, '/u/<redacted>/<redacted>', 'each segment is scrubbed on its own');
    assert.equal(s.actions[0].name, 'Mail <redacted> or <redacted>');
    assert.equal(s.actions[0].hint, 'Write to <redacted>; signed in as <redacted>.');
    const text = readFileSync(join(d, JUDGE_FILE), 'utf8');
    assert.equal(/ann@example\.com|tester@localhost/.test(text), false);
  }, g);
});

test('A path keeps its shape when one segment holds an e-mail', () => {
  const r = { ...RESULT_CTA, screens: [{ ...RESULT_CTA.screens[1], id: 'gone', route: '/u/Ann.Lee@Example.com/home?x=1#top' }] };
  assert.equal(ctaPart(r, demo(), null).screens![0].path, '/u/<redacted>/home');
});

test('An e-mail or the sign-in address with its @ encoded is redacted in a path, a name and a hint', () => {
  for (const at of AT_FORMS) {
    const finding = { ...RESULT_CTA.screens[1].findings[0], name: `Mail ann${at}example.com`, hint: `Write to Ann${at}Example.COM; signed in as TESTER${at}localhost.` };
    const r = { ...RESULT_CTA, screens: [{ ...RESULT_CTA.screens[1], id: 'gone', route: `/u/ann${at}example.com/tester${at}LOCALHOST/home?x=1`, findings: [finding] }] };
    const p = ctaPart(r, demo(), 'tester@localhost');
    assert.deepEqual(p.screens, [{ state: 'gone', path: '/u/<redacted>/<redacted>/home', actions: [{ name: 'Mail <redacted>', hint: 'Write to <redacted>; signed in as <redacted>.' }] }], at);
    assert.equal(/ann|tester|example/i.test(JSON.stringify(p)), false, at);
    assert.doesNotThrow(() => judgeJson(judgeFile(p), 'tester@localhost'), at);
  }
});

test('The sign-in address is redacted in any letter case, so the member is still written', async () => {
  const g = demo();
  // No top-level domain, so only the sign-in address rule (not the e-mail rule) can catch it.
  (g.snapshot as unknown as { signIn: { email: string } }).signIn = { email: 'tester@localhost' };
  const finding = { ...RESULT_CTA.screens[1].findings[0], name: 'Hi TESTER@LocalHost', hint: 'signed in as Tester@localhost' };
  const result = { ...RESULT_CTA, screens: [{ ...RESULT_CTA.screens[1], id: 'other', route: '/u/TESTER@LOCALHOST/home', findings: [finding] }] };
  await withTool({ result }, async (tool, d) => {
    assert.equal(await judgeCommand([d], deps(tool)), 0);
    const s = readJudge(d).cta!.screens![0];
    assert.equal(s.path, '/u/<redacted>/home');
    assert.equal(s.actions[0].name, 'Hi <redacted>');
    assert.equal(s.actions[0].hint, 'signed in as <redacted>');
    assert.equal(/tester@localhost/i.test(readFileSync(join(d, JUDGE_FILE), 'utf8')), false);
  }, g);
});

test('Hints are cut at 600 characters and names at 300', () => {
  const long = 'h'.repeat(900);
  const mid = 'k'.repeat(420);
  const name = 'n'.repeat(400);
  const findings = [
    { ...RESULT_CTA.screens[1].findings[0], name, hint: long },
    { ...RESULT_CTA.screens[1].findings[0], name: 'Get started', hint: mid },
  ];
  const p = ctaPart({ ...RESULT_CTA, screens: [{ ...RESULT_CTA.screens[1], findings }] }, demo(), null);
  const [a, b] = p.screens![0].actions;
  assert.equal([...a.hint].length, 600);
  assert.ok(a.hint.endsWith('…'));
  assert.equal(b.hint, mid, 'a hint of 420 characters is kept whole');
  assert.equal([...a.name].length, 300);
  assert.match(readFileSync(join(REPO, 'docs', 'judge.md'), 'utf8'), /600 characters/);
});

test('Text the scrub cannot clean in a part other than cta refuses the file', async () => {
  const tool = ctaTool();
  const set = twoMembers();
  const leaky = { ...RESULT, sites: [{ ...RESULT.sites[0], items: [{ ...RESULT.sites[0].items[1], evidence: 'Paste Bearer abcdefghijklmnopqrstuvwxyz0123 here.' }] }] };
  try {
    assert.equal(await judgeCommand([set.setDir], deps(tool, { runCompliance: () => leaky })), 1);
    for (const d of set.dirs) assert.equal(existsSync(join(d, JUDGE_FILE)), false);
  } finally {
    rmSync(dirname(set.root), { recursive: true, force: true });
    rmSync(tool.dir, { recursive: true, force: true });
  }
});

// The CTA check never fails judge: what the scrub cannot clean in the cta part fails that part only.
const UNCLEAN: { what: string; mode: Parameters<typeof ctaTool>[0]; reason: string }[] = [
  { what: 'a hint holding a bearer credential', mode: { result: withHome({ findings: [{ ...FINDING, hint: 'Paste Bearer abcdefghijklmnopqrstuvwxyz0123 here.' }] }) }, reason: 'hint text could not be cleaned' },
  { what: 'a name holding an API key', mode: { result: withHome({ findings: [{ ...FINDING, name: 'Use sk-ant-abcdefghijklmnop' }] }) }, reason: 'name text could not be cleaned' },
  { what: 'a route holding a JWT', mode: { result: withHome({ id: 'gone', route: '/t/eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N' }) }, reason: 'path text could not be cleaned' },
  { what: 'a note holding a credential value', mode: { result: withHome({}, { notes: ['password=hunter2hunter2'] }) }, reason: 'note text could not be cleaned' },
  { what: 'a failure reason holding an authorization header', mode: { exit: 1, stderr: 'cta_check: sent Authorization: Bearer abcdefghijklmnop' }, reason: 'reason text could not be cleaned' },
];

for (const u of UNCLEAN) {
  test(`Text the scrub cannot clean in the cta part fails only that part, and judge exits 0: ${u.what}`, async () => {
    const tool = ctaTool(u.mode);
    const set = twoMembers();
    try {
      assert.equal(await judgeCommand([set.setDir], deps(tool)), 0);
      for (const d of set.dirs) {
        const j = readJudge(d);
        assert.deepEqual(j.cta, { status: 'failed', reason: u.reason });
        assert.equal(j.compliance.status, 'checked');
        assert.equal(j.motion.status, 'checked');
        assert.equal(j.motion.ranked![0].transition, 'hold-to-confirm', 'the rest of the file is kept');
      }
    } finally {
      rmSync(dirname(set.root), { recursive: true, force: true });
      rmSync(tool.dir, { recursive: true, force: true });
    }
  });
}

test('ctaWritable keeps a clean part as it is', () => {
  const p = ctaPart(RESULT_CTA, demo(), null);
  assert.equal(ctaWritable(p, null), p);
  assert.deepEqual(ctaWritable({ status: 'skipped', reason: '--no-cta' }, null), { status: 'skipped', reason: '--no-cta' });
});

// ---------- --primary from contrast.json ----------

test('--primary names the primary-styled actions per state, across themes', async () => {
  await withTool({ result: 'auto' }, async (tool, d) => {
    writeContrast(d, { home: { light: ok([['Save', 4.0], ['Open', 1.5]]), dark: ok([['Get started', 3.0]]) } });
    assert.equal(await judgeCommand([d], deps(tool)), 0);
    const p = tool.calls()[0].primary;
    assert.ok(p, 'a --primary file is given');
    assert.deepEqual([...p.map.states.home].sort(), ['Get started', 'Save']);
    assert.equal(p.map.states.home.includes('Open'), false);
  });
});

test('measures.json sets the threshold', async () => {
  await withTool({ result: 'auto' }, async (tool, d) => {
    writeContrast(d, { home: { light: ok([['Save', 3.5], ['Buy', 5.0]]) } });
    writeMeasures(d, measures(4.5, {}));
    assert.equal(await judgeCommand([d], deps(tool)), 0);
    assert.deepEqual(tool.calls()[0].primary!.map.states.home, ['Buy']);
  });
});

test('A state with no primary action is left out of the primary file', async () => {
  await withTool({ result: 'auto' }, async (tool, d) => {
    writeContrast(d, {
      lib: { light: ok([['Publish', 2.0], ['Delete', 1.2]]), dark: ok([['Publish', 2.5]]) },
      home: { light: { status: 'theme-not-applied', uiLaws: sample([['Open', 7]]) }, sepia: ok([['Open', 7]]) },
      pick: { light: ok([['Buy', 6]]) },
    });
    assert.equal(await judgeCommand([d], deps(tool)), 0);
    const states = tool.calls()[0].primary!.map.states;
    assert.deepEqual(Object.keys(states), ['pick']);
    assert.equal('lib' in states, false);
    assert.equal('home' in states, false);
  });
});

test('No contrast.json means no --primary', async () => {
  await withTool({ result: 'auto' }, async (tool, d) => {
    assert.equal(await judgeCommand([d], deps(tool)), 0);
    const c = tool.calls()[0];
    assert.equal(c.args.includes('--primary'), false);
    assert.equal(c.primary, null);
  });
});

test('The primary file is private, under TMPDIR and removed', async () => {
  for (const mode of [{ result: 'auto' }, { exit: 1, stderr: 'boom' }]) {
    await withTool(mode, async (tool, d) => {
      writeContrast(d, { home: { light: ok([['Save', 4.0]]) } });
      const before = readdirSync(d).sort();
      assert.equal(await judgeCommand([d], deps(tool)), 0);
      const p = tool.calls()[0].primary!;
      assert.equal(p.mode, 0o600);
      assert.ok(p.file.startsWith(resolve(tmpdir()) + '/'), `${p.file} is under TMPDIR`);
      assert.equal(existsSync(p.file), false, 'the file is gone');
      assert.equal(existsSync(dirname(p.file)), false, 'its folder is gone');
      assert.deepEqual(readdirSync(d).sort(), [...before, JUDGE_FILE].sort());
      assert.equal(readJudge(d).cta!.status, mode.exit ? 'failed' : 'checked');
    });
  }
});

// ---------- the tool's exit codes and output ----------

const OUTCOMES: { outcome: string; mode: Parameters<typeof ctaTool>[0]; status: CtaPart['status']; reason: RegExp | null; run?: JudgeDeps['runCta'] }[] = [
  { outcome: 'exits 0 with a valid result', mode: { result: 'auto' }, status: 'checked', reason: null },
  { outcome: 'exits 2', mode: { exit: 2, stderr: 'cta_check: graph: no states array' }, status: 'failed', reason: /^bad input/ },
  { outcome: 'exits 3', mode: { exit: 3, stderr: 'cta_check: playwright is not installed' }, status: 'skipped', reason: /^browser unavailable$/ },
  { outcome: 'exits 1', mode: { exit: 1, stderr: 'cta_check: unexpected' }, status: 'failed', reason: /exited 1/ },
  { outcome: 'crashes', mode: { crash: true }, status: 'failed', reason: /SIGKILL/ },
  { outcome: 'cannot be started', mode: { result: 'auto' }, status: 'failed', reason: /could not run/,
    run: (c, g, p) => runCta(c, g, p, { node: join(tmpdir(), 'no-such-node-binary') }) },
  { outcome: 'runs past its time limit', mode: { sleepMs: 5000, result: 'auto' }, status: 'failed', reason: /ran past its time limit \(300 ms\)/,
    run: (c, g, p) => runCta(c, g, p, { timeoutMs: 300 }) },
  { outcome: 'prints text that is not JSON', mode: { stdout: 'hello, not json' }, status: 'failed', reason: /not JSON/ },
  { outcome: 'prints a result of another kind', mode: { result: { ...RESULT_CTA, kind: 'dostal-other-result' } }, status: 'failed', reason: /dostal-cta-result.*kind dostal-other-result/ },
  { outcome: 'prints a result of another schema', mode: { result: { ...RESULT_CTA, schema: 2 } }, status: 'failed', reason: /schema 1.*schema 2/ },
  ...BROKEN.map(([what, result, why]) => ({ outcome: `prints a broken result: ${what}`, mode: { result }, status: 'failed' as const, reason: new RegExp(`^CTA result is broken: ${why.source}$`) })),
];

for (const o of OUTCOMES) {
  test(`The CTA tool's outcome sets the cta part, and judge still exits 0: ${o.outcome}`, async () => {
    await withTool(o.mode, async (tool, d) => {
      assert.equal(await judgeCommand([d], deps(tool, o.run ? { runCta: o.run } : {})), 0);
      const j = readJudge(d);
      assert.equal(j.cta!.status, o.status, j.cta!.reason);
      if (o.reason) assert.match(j.cta!.reason ?? '', o.reason);
      else assert.equal('reason' in j.cta!, false);
      assert.equal(j.compliance.status, 'checked');
      assert.equal(j.motion.status, 'checked');
    });
  });
}

test('A failure reason is short and private', async () => {
  const stderr = `cta_check: cannot write ${join(tmpdir(), 'deep', 'private', 'runs', 'acme-corp', 'out.json')}: ask owner@acme.example\n${'x'.repeat(800)}`;
  await withTool({ exit: 1, stderr }, async (tool, d) => {
    assert.equal(await judgeCommand([d], deps(tool)), 0);
    const reason = readJudge(d).cta!.reason!;
    assert.ok([...reason].length <= 300, `${[...reason].length} characters`);
    assert.equal(/@acme\.example/.test(reason), false);
    assert.equal(reason.includes(tmpdir()), false, 'no absolute path');
  });
});

/** What Node prints for an uncaught error in an ES module: location, echoed source line, caret, error, stack. */
const NODE_CRASH = [
  'file:///home/someone/.ariadne/deps/dostal-tools-internal/abc/scripts/ui/cta_check.mjs:12',
  '  const privateSourceLine = graph.states.missing.length;',
  '                                                ^',
  '',
  "TypeError: Cannot read properties of undefined (reading 'length')",
  '    at checkGraph (file:///home/someone/.ariadne/deps/dostal-tools-internal/abc/scripts/ui/cta_check.mjs:12:49)',
  '    at main (file:///home/someone/.ariadne/deps/dostal-tools-internal/abc/scripts/ui/cta_check.mjs:40:3)',
  '    at file:///home/someone/.ariadne/deps/dostal-tools-internal/abc/scripts/ui/cta_check.mjs:44:1',
  '',
  'Node.js v22.12.0',
].join('\n');

test('A crashed tool\'s reason keeps only the error line, never its source, location or stack', () => {
  const line = toolMessage(NODE_CRASH);
  assert.equal(line, "TypeError: Cannot read properties of undefined (reading 'length')");
  const reason = failReason(`CTA check exited 1: ${line}`, null);
  assert.equal(reason, "CTA check exited 1: TypeError: Cannot read properties of undefined (reading 'length')");
  // Even given the whole text, file:// URLs are cut to their last part.
  const whole = failReason(NODE_CRASH, null);
  assert.equal(/file:|\/home|someone/.test(whole), false, whole);
  assert.match(whole, /^cta_check\.mjs:12 /);
  // The tool's own one-line message is kept; a stray stack frame is not.
  assert.equal(toolMessage('cta_check: graph: no states array\n'), 'cta_check: graph: no states array');
  assert.equal(toolMessage('something odd\n    at x (file:///a/b.mjs:1:1)'), 'something odd');
  assert.equal(toolMessage(''), '');
});

test('A real crash of the tool, in folders with spaces, gives a short and private reason', async () => {
  const base = tmp('crash');
  const checkout = join(base, 'My Tools');
  const script = join(checkout, fakeCheckout().pin.cta);
  mkdirSync(dirname(script), { recursive: true });
  writeFileSync(script, [
    "const graphFile = process.argv[process.argv.indexOf('--graph') + 1];",
    "const privateSourceLine = 'private source text'; throw new TypeError('cannot use ' + graphFile);",
    '',
  ].join('\n'));
  const d = runDir(demo(), join(base, 'acme corp runs'));
  try {
    assert.equal(await judgeCommand([d], { findCheckout: () => fakeCheckout(checkout), loadMotion: async () => fakeMotion as never, runCompliance: () => RESULT }), 0);
    const reason = readJudge(d).cta!.reason!;
    assert.equal(readJudge(d).cta!.status, 'failed');
    assert.equal(reason, 'CTA check exited 1: TypeError: cannot use graph.json');
    for (const bad of ['file:', 'privateSourceLine', 'private source', 'acme corp', 'My Tools', tmpdir(), '^', ' at ', 'Node.js']) {
      assert.equal(reason.includes(bad), false, `${bad} in ${reason}`);
    }
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('Paths in a reason are cut to their last part: spaces, ~/, home, file:// and Windows', () => {
  assert.equal(failReason('cannot read /srv/acme corp/run x/graph.json', null, ['/srv/acme corp/run x']), 'cannot read graph.json');
  assert.equal(failReason('cannot read /srv/acme corp/run x', null, ['/srv/acme corp/run x/']), 'cannot read …');
  assert.equal(failReason('cannot write ~/runs/acme-corp/out.json: denied', null), 'cannot write out.json: denied');
  assert.equal(failReason(`cannot open ${join(homedir(), 'acme-corp', 'out.json')}`, null), 'cannot open out.json');
  assert.equal(failReason(`cannot open ${join(tmpdir(), 'acme-corp', 'x.json')}`, null), 'cannot open x.json');
  assert.equal(failReason('see file:///home/someone/acme/cta_check.mjs:12', null), 'see cta_check.mjs:12');
  assert.equal(failReason('cannot open C:\\Users\\acme\\x.json', null), 'cannot open x.json');
  // A root does not cut a longer folder name that only starts with it (the general rule then applies).
  assert.equal(failReason('/srv/acme2/deep/x.json', null, ['/srv/acme']), 'x.json');
});

// ---------- ariadne summarize ----------

/** A judge file for summary tests: the parts from fakes, and this cta part (or none). */
function judgeFile(cta: CtaPart | undefined): ToolsJudgeFile {
  return {
    schema: 1, kind: 'ariadne-tools-judge', run: 'snap-1', target: 'demo', member: { name: 'desktop', width: 1280, height: 800 },
    dostal_tools: { repo: 'r', ref: 'e787555ea09d240089e744d5979bcf63c160ef10', head: 'e787555ea09d240089e744d5979bcf63c160ef10', pinned: true },
    compliance: { status: 'skipped', reason: '--no-compliance' },
    motion: { status: 'skipped', reason: '--no-motion' },
    ...(cta ? { cta } : {}),
  };
}

const CHECKED: CtaPart = {
  status: 'checked', tool_version: '1.1.0',
  screens: [
    { state: 'home', path: '/', actions: [{ name: 'Learn more', hint: 'fake hint A' }, { name: 'Get started', hint: 'fake hint B' }] },
    { state: 'lib', path: '/library', actions: [{ name: 'Click here', hint: 'fake hint C' }] },
  ],
};

const sections = (md: string) => md.split('\n').filter((l) => l.startsWith('### ')).map((l) => l.slice(4));
const section = (md: string, title: string) => md.slice(md.indexOf(`### ${title}`)).split('\n### ')[0];

test('The summary lists flagged calls to action after Motion options', () => {
  const md = summaryMarkdown(demo(), 20, judgeFile(CHECKED));
  const s = sections(md);
  const i = s.findIndex((x) => x.startsWith('Motion options'));
  assert.ok(i >= 0);
  assert.equal(s[i + 1], 'Calls to action (suggestions)');
  const cta = section(md, 'Calls to action (suggestions)');
  assert.match(cta, /\| `\/` \| home \| Learn more \| fake hint A \|/);
  assert.match(cta, /\| `\/` \| home \| Get started \| fake hint B \|/);
  assert.match(cta, /\| `\/library` \| lib \| Click here \| fake hint C \|/);
});

test('The summary says why the CTA check did not give results', () => {
  for (const p of [{ status: 'skipped', reason: '--no-cta' }, { status: 'failed', reason: 'bad input: graph: no states array' }] as CtaPart[]) {
    // In the summary itself and in the judge's own sections it embeds.
    for (const md of [summaryMarkdown(demo(), 20, judgeFile(p)), judgeMarkdown(judgeFile(p))]) {
      const cta = section(md, 'Calls to action (suggestions)');
      assert.match(cta, new RegExp(`CTA check ${p.status}: ${p.reason!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
    }
  }
});

test('The summary cites measures.json\'s primary-action counts instead of measuring', () => {
  const d = runDir();
  try {
    writeFileSync(join(d, JUDGE_FILE), judgeJson(judgeFile(CHECKED), null));
    writeMeasures(d, measures(3, { home: ['/', { light: 2, dark: 1 }], lib: ['/library', { light: 0 }] }));
    writeContrast(d, { home: { light: ok([['A', 9], ['B', 9], ['C', 9], ['D', 9]]) }, lib: { light: ok([['E', 9], ['F', 9]]) } });
    const r = spawnSync(process.execPath, ['--import', 'tsx', join(REPO, 'src', 'cli.ts'), 'summarize', d], { cwd: REPO, encoding: 'utf8', timeout: 60_000 });
    assert.equal(r.status, 0, r.stderr);
    const cta = section(r.stdout, 'Calls to action (suggestions)');
    assert.match(cta, /PANT-3229/);
    assert.match(cta, /`\/` light 2, dark 1/);
    assert.match(cta, /`\/library` light 0/);
    assert.equal(/light 4|light 6/.test(cta), false, 'not re-measured from contrast.json');
    // The same through the functions the CLI calls.
    assert.equal(section(summaryMarkdown(demo(), 20, readJudgeBeside(d), readMeasuresBeside(d)), 'Calls to action (suggestions)'), cta);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test('The counts line follows the J1 path rule: no query, fragment, e-mail or sign-in address', () => {
  const g = demo();
  (g.snapshot as unknown as { signIn: { email: string } }).signIn = { email: 'tester@localhost' };
  const m = measures(3, {
    home: ['/u/Tester@LocalHost/home?email=ann@example.com&token=abc#frag', { light: 2 }],
    lib: ['/team/ann@example.com/library#top', { light: 1 }],
  });
  const cta = section(summaryMarkdown(g, 20, judgeFile(CHECKED), m), 'Calls to action (suggestions)');
  assert.match(cta, /`\/u\/<redacted>\/home` light 2/);
  assert.match(cta, /`\/team\/<redacted>\/library` light 1/);
  assert.equal(/@|\?|#|token|frag|email=/i.test(cta.slice(cta.indexOf('Primary-styled'))), false, cta);
  // Something the scrub cannot clean leaves the line out rather than printing it.
  const bad = measures(3, { home: ['/x/password=hunter2', { light: 2 }] });
  const none = section(summaryMarkdown(g, 20, judgeFile(CHECKED), bad), 'Calls to action (suggestions)');
  assert.equal(/Primary-styled|hunter2/.test(none), false, none);
});

test('No measures.json, no counts line', () => {
  const d = runDir();
  try {
    const none = section(judgeMarkdown(judgeFile(CHECKED), 15, readMeasuresBeside(d)), 'Calls to action (suggestions)');
    assert.equal(/PANT-3229|primary-styled/i.test(none), false);
    // Written before PANT-3229: no contrastThemes, no uiLaws.
    writeMeasures(d, { measuresVersion: 1, snapshotId: 'snap-1', target: 'demo', role: 'signed-out', viewport: 'desktop', config: {}, screens: [{ stateId: 'home', route: '/', title: 'home' }], flows: [], deadEnds: [] });
    const old = section(judgeMarkdown(judgeFile(CHECKED), 15, readMeasuresBeside(d)), 'Calls to action (suggestions)');
    assert.equal(/PANT-3229|primary-styled/i.test(old), false);
    assert.equal(old, none);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test('An old tools-judge.json without cta says the CTA check was not run', () => {
  const g = demo();
  const old = { ...judgeFile(undefined), compliance: { status: 'checked' as const, url: 'https://app.test/', rendered: true, counts: { found: 1 }, items: [] },
    motion: { status: 'checked' as const, version: '0.1.1', detectors_version: '1.0.0', facts: 'stored' as const, screens: [],
      ranked: [{ transition: 'hold-to-confirm', name: 'Hold to confirm', impact: 5, confidence: 'high', score: 5, presence: 'not-checked',
        controls: [{ role: 'button', name: 'Delete' }], matched: 1, why: 'w', use: 'u', state: 'lib', path: '/library' }], totals: {} } };
  const parsed = parseJudge(JSON.stringify(old));
  const md = summaryMarkdown(g, 20, parsed);
  assert.deepEqual(sections(md).slice(-3).map((x) => x.split(':')[0]), ['Compliance', 'Motion options', 'Calls to action (suggestions)']);
  assert.match(section(md, 'Calls to action (suggestions)'), /CTA check was not run/);
  assert.match(md, /- Checked: https:\/\/app\.test\/ \(rendered in a browser: yes/);
  assert.match(md, /\| 1 \| Hold to confirm \| `\/library` \| 5 \| Delete \| w \| u \|/);
});

test('A hand-edited cta part of another shape is refused as unsupported, and summarize still prints', () => {
  const bad: unknown[] = [
    'checked', null, [], { reason: 'no status' }, { status: 1 },
    { status: 'checked', screens: {} },
    { status: 'checked', screens: [{ state: 'home', path: '/', actions: null }] },
    { status: 'checked', screens: [{ state: 'home', path: '/', actions: [{ name: 'Learn more', hint: 7 }] }] },
    { status: 'checked', screens: [null] },
    // The independent review's examples: a status outside checked|skipped|failed, and a note that is not a string.
    { status: 'weird' }, { status: 'checked', note: { x: 1 } },
    { status: 'failed', reason: 7 }, { status: 'checked', tool_version: 1 }, { status: 'checked', note: null },
    { status: 'checked', screens: [{ state: 's', path: '/', actions: [{ name: 1, hint: 'h' }] }] },
  ];
  for (const cta of bad) {
    const text = JSON.stringify({ ...judgeFile(undefined), cta });
    assert.throws(() => parseJudge(text), (e: Error) => e instanceof JudgeRefused && /^not ariadne-tools-judge schema 1/.test(e.message), JSON.stringify(cta));
  }
  // Still accepted: no cta, a skipped part without screens, and a checked part.
  for (const cta of [undefined, { status: 'skipped', reason: '--no-cta' }, { status: 'failed', reason: 'r' }, { ...CHECKED, note: 'n' }, CHECKED]) assert.doesNotThrow(() => parseJudge(JSON.stringify(judgeFile(cta as CtaPart | undefined))));
  const d = runDir();
  try {
    writeFileSync(join(d, JUDGE_FILE), JSON.stringify({ ...judgeFile(undefined), cta: { status: 'checked', screens: [{ state: 'home', path: '/', actions: null }] } }));
    const r = spawnSync(process.execPath, ['--import', 'tsx', join(REPO, 'src', 'cli.ts'), 'summarize', d], { cwd: REPO, encoding: 'utf8', timeout: 60_000 });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /not used: not ariadne-tools-judge schema 1: the cta part has an unsupported shape/);
    assert.equal(r.stdout.includes('### Calls to action'), false);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});
