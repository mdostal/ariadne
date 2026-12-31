// `ariadne judge` (docs/judge.md, contract J1): compliance, motion options and the CTA check from the pinned
// dostal-tools checkout, written to tools-judge.json and shown by `ariadne summarize`. Unit tests inject the runners or
// use fake checkouts (test/fixtures/judge/fakes.ts); "real package at the pin" runs the real dostal-tools checkout when
// ARIADNE_DOSTAL_TOOLS_DIR is set, and is skipped otherwise (the repo is private).
// Behaviour spec: .pHive/epics/motion-grading/specs/judge-wiring.feature (pin, J1 fields, parts, parse, check, real
// package); the cta part itself is in test/judge-cta.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { judgeCommand } from '../src/judge/cli.ts';
import { compliancePart, JUDGE_FILE, judgeJson, judgeMarkdown, JudgeRefused, motionPart, parseJudge, pathOf, scrub, type ToolsJudgeFile } from '../src/judge/tools-judge.ts';
import { DostalToolsError, findCheckout, loadMotion, readPin, runCompliance, runCta, TOOL_ENV_KEYS, type Checkout } from '../src/judge/dostal-tools.ts';
import { checkCommand } from '../src/quality/cli.ts';
import { summaryMarkdown } from '../src/summary.ts';
import { AT_FORMS, ctaTool, demo, fakeCheckout, fakeMotion, fakeMotionWith, motionCheckout, ok, RESULT, runDir, tmp, withEnv, writeContrast } from './fixtures/judge/fakes.ts';

const PIN_REF = 'e787555ea09d240089e744d5979bcf63c160ef10';

const readJudge = (d: string): ToolsJudgeFile => parseJudge(readFileSync(join(d, JUDGE_FILE), 'utf8'));

// ---------- the pin and the checkout ----------

test('The pin names the commit that has both tools', () => {
  const p = readPin();
  assert.equal(p.ref, PIN_REF);
  assert.equal(p.tag, 'motion-transitions-v0.1.5');
  assert.match(p.repo, /dostal-tools-internal/);
  assert.equal(p.motion, 'packages/motion-transitions');
  assert.equal(p.compliance, 'scripts/compliance/prelaunch_check.py');
  assert.equal(p.cta, 'scripts/ui/cta_check.mjs');
  const d = tmp('pin');
  try {
    for (const cta of ['/abs/cta_check.mjs', 'scripts/../../cta_check.mjs', undefined]) {
      const f = join(d, 'pin.json');
      writeFileSync(f, JSON.stringify({ ...p, cta }));
      assert.throws(() => readPin(f), DostalToolsError, `cta ${cta}`);
    }
    // Every script path: not empty (that would run the checkout folder), no backslash, no drive letter.
    for (const key of ['motion', 'compliance', 'cta'] as const) {
      for (const bad of ['', '  ', 'scripts\\ui\\cta_check.mjs', '..\\cta_check.mjs', 'C:/tools/cta_check.mjs', 'c:cta_check.mjs']) {
        const f = join(d, 'pin.json');
        writeFileSync(f, JSON.stringify({ ...p, [key]: bad }));
        assert.throws(() => readPin(f), (e: Error) => e instanceof DostalToolsError && e.message.includes(key), `${key} ${JSON.stringify(bad)}`);
      }
    }
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test('A checkout without the CTA script still gives motion and compliance', async () => {
  const dir = motionCheckout({ 'hold-to-confirm': 'solid-buttons' });
  const d = runDir();
  try {
    const code = await withEnv({ ARIADNE_DOSTAL_TOOLS_DIR: dir }, () => judgeCommand([d], { runCompliance: () => RESULT }));
    assert.equal(code, 0);
    const j = readJudge(d);
    assert.ok(j.dostal_tools, 'the checkout is not reported missing');
    assert.equal(j.compliance.status, 'checked');
    assert.equal(j.motion.status, 'checked');
    assert.equal(j.cta!.status, 'skipped');
    assert.match(j.cta!.reason!, /scripts\/ui\/cta_check\.mjs/);
  } finally {
    rmSync(d, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------- catalogueKind on motion options ----------

test('Each motion option carries its catalogue kind', async () => {
  const d = runDir();
  try {
    const code = await judgeCommand([d, '--no-cta'], {
      findCheckout: () => fakeCheckout(), loadMotion: async () => fakeMotionWith({ 'hold-to-confirm': 'solid-buttons' }) as never, runCompliance: () => RESULT,
    });
    assert.equal(code, 0);
    const m = readJudge(d).motion;
    const all = [...m.screens!.flatMap((s) => s.options), ...m.ranked!].filter((o) => o.transition === 'hold-to-confirm');
    assert.ok(all.length >= 2);
    for (const o of all) assert.equal(o.catalogueKind, 'solid-buttons');
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test('An option with no catalogue entry has no catalogueKind', async () => {
  const dir = motionCheckout({ 'hold-to-confirm': 'solid-buttons' });
  try {
    const m = await loadMotion({ dir, pin: readPin(), head: null, pinned: false });
    const g = demo();
    const part = motionPart(m.auditMotion(m.fromAriadneGraph(g)), g, null, m.kinds);
    assert.equal(part.status, 'checked');
    const other = part.ranked!.filter((o) => o.transition === 'not-in-catalogue');
    assert.equal(other.length, 1);
    assert.equal('catalogueKind' in other[0], false);
    assert.equal(part.ranked!.find((o) => o.transition === 'hold-to-confirm')!.catalogueKind, 'solid-buttons');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('An older motion package without catalogue kinds writes options without the field', async () => {
  const dir = motionCheckout();
  try {
    const m = await loadMotion({ dir, pin: readPin(), head: null, pinned: false });
    assert.deepEqual(m.kinds, {});
    const g = demo();
    const part = motionPart(m.auditMotion(m.fromAriadneGraph(g)), g, null, m.kinds);
    assert.ok(part.ranked!.length > 0);
    for (const o of [...part.ranked!, ...part.screens!.flatMap((s) => s.options)]) assert.equal('catalogueKind' in o, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------- reading J1 ----------

test('An old tools-judge.json without cta or catalogueKind is accepted', () => {
  const g = demo();
  const old = {
    schema: 1, kind: 'ariadne-tools-judge', run: 'snap-1', target: 'demo', member: { name: 'desktop', width: 1280, height: 800 },
    dostal_tools: { repo: 'https://github.com/mdostal/dostal-tools-internal.git', ref: '0d9bfc4efe6980730b2a988fb861940d6f9439e8', head: null, pinned: false },
    compliance: { status: 'skipped', reason: '--no-compliance' },
    motion: motionPart(fakeMotion.auditMotion(fakeMotion.fromAriadneGraph(g as never)), g, null),
  };
  assert.equal(JSON.stringify(old).includes('catalogueKind'), false);
  const j = parseJudge(JSON.stringify(old));
  assert.equal(j.motion.status, 'checked');
  assert.equal(j.cta, undefined);
});

test('A new tools-judge.json with a cta part round trips', async () => {
  const tool = ctaTool();
  const d = runDir();
  try {
    assert.equal(await judgeCommand([d], { findCheckout: () => tool.checkout, loadMotion: async () => fakeMotion as never, runCompliance: () => RESULT }), 0);
    const text = readFileSync(join(d, JUDGE_FILE), 'utf8');
    const written = JSON.parse(text) as ToolsJudgeFile;
    assert.equal(written.cta!.status, 'checked');
    // A part with content, so the comparison below is not between two empty parts.
    assert.equal(written.cta!.tool_version, '9.9.9');
    assert.deepEqual(written.cta!.screens!.map((s) => [s.state, s.path, s.actions.map((a) => a.name)]), [['home', '/', ['Learn more']]]);
    const j = parseJudge(text);
    assert.deepEqual(j.cta, written.cta);
    assert.deepEqual(j, written, 'the whole file reads back as written');
  } finally {
    rmSync(d, { recursive: true, force: true });
    rmSync(tool.dir, { recursive: true, force: true });
  }
});

// ---------- parts skipped ----------

test('No checkout skips all three parts with the reason', async () => {
  const home = tmp('home');
  const d = runDir();
  try {
    const code = await withEnv({ ARIADNE_DOSTAL_TOOLS_DIR: undefined, ARIADNE_HOME: home }, () => judgeCommand([d]));
    assert.equal(code, 0);
    assert.ok(existsSync(join(d, JUDGE_FILE)));
    const j = readJudge(d);
    assert.equal(j.dostal_tools, null);
    const reasons = [j.compliance, j.motion, j.cta!].map((p) => { assert.equal(p.status, 'skipped'); return p.reason; });
    assert.match(reasons[0]!, /no dostal-tools-internal checkout/);
    assert.deepEqual(new Set(reasons).size, 1);
    assert.match(judgeMarkdown(j), /Compliance skipped: no dostal-tools-internal checkout/);
  } finally {
    rmSync(d, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});

test('--no-cta skips only the cta part', async () => {
  const tool = ctaTool();
  const a = runDir();
  const b = runDir();
  try {
    const deps = { findCheckout: () => tool.checkout, loadMotion: async () => fakeMotion as never, runCompliance: () => RESULT };
    assert.equal(await judgeCommand([a, '--no-cta'], deps), 0);
    assert.equal(tool.calls().length, 0, 'the CTA tool is not run');
    const ja = readJudge(a);
    assert.deepEqual(ja.cta, { status: 'skipped', reason: '--no-cta' });
    assert.equal(await judgeCommand([b], deps), 0);
    assert.equal(tool.calls().length, 1);
    const jb = readJudge(b);
    assert.equal(jb.cta!.status, 'checked');
    assert.deepEqual(ja.compliance, jb.compliance);
    assert.deepEqual(ja.motion, jb.motion);
  } finally {
    for (const x of [a, b, tool.dir]) rmSync(x, { recursive: true, force: true });
  }
});

// ---------- ariadne check is untouched ----------

test('ariadne check gives the same findings and exit code after a judge run', async () => {
  const tool = ctaTool();
  const d = runDir();
  try {
    const first = checkCommand([d]);
    const before = readFileSync(join(d, 'findings.json'));
    assert.equal(await judgeCommand([d], { findCheckout: () => tool.checkout, loadMotion: async () => fakeMotion as never, runCompliance: () => RESULT }), 0);
    assert.equal(readJudge(d).cta!.status, 'checked');
    const second = checkCommand([d]);
    assert.equal(second, first);
    assert.ok(readFileSync(join(d, 'findings.json')).equals(before), 'findings.json is byte for byte the same');
  } finally {
    rmSync(d, { recursive: true, force: true });
    rmSync(tool.dir, { recursive: true, force: true });
  }
});

// ---------- the tools' environment ----------

test('A spawned tool sees only the allow-listed environment, never a planted secret', async () => {
  const planted = { CLERK_SECRET_KEY: 'sk_test_planted0000000', GITHUB_TOKEN: 'ghp_planted000000000000000000', AWS_SECRET_ACCESS_KEY: 'planted', LANG: 'C.UTF-8' };
  const secret = ['CLERK_SECRET_KEY', 'GITHUB_TOKEN', 'AWS_SECRET_ACCESS_KEY'];
  const check = (env: string[], who: string) => {
    for (const k of secret) assert.equal(env.includes(k), false, `${who} sees ${k}`);
    for (const k of ['PATH', 'TMPDIR', 'LANG']) assert.ok(env.includes(k), `${who} sees ${k}`);
    assert.deepEqual(env.filter((k) => !TOOL_ENV_KEYS.includes(k)), [], `${who} sees only allow-listed names`);
  };
  await withEnv(planted, async () => {
    const tool = ctaTool();
    const d = runDir();
    const dir = tmp('compliance');
    try {
      runCta(tool.checkout, join(d, 'graph.json'), null);
      check(tool.calls()[0].env, 'the CTA check');
      // A stand-in compliance script that prints the names it sees. It runs on the Python binary itself, not a
      // wrapper such as a pyenv shim (a shell script that sets variables of its own).
      const script = join(dir, readPin().compliance);
      mkdirSync(dirname(script), { recursive: true });
      writeFileSync(script, 'import json, os\nprint(json.dumps({"env": sorted(os.environ)}))\n');
      const python = spawnSync(process.env.ARIADNE_PYTHON ?? 'python3', ['-c', 'import sys; print(sys.executable)'], { encoding: 'utf8' }).stdout.trim();
      check((runCompliance(fakeCheckout(dir), 'https://app.test/', [], { noBrowser: true, python }) as { env: string[] }).env, 'the compliance check');
    } finally {
      for (const x of [d, tool.dir, dir]) rmSync(x, { recursive: true, force: true });
    }
  });
});

// ---------- the parts (kept from the first judge story) ----------

test('scrub: e-mail, sign-in address, query strings, cookie names, C12 characters, the cap', () => {
  assert.equal(scrub('mail privacy@app.test now', null), 'mail <redacted> now');
  assert.equal(scrub('hi Tester', 'Tester'), 'hi <redacted>');
  assert.equal(scrub('see https://app.test/p?ref=x&y=2 ok', null), 'see https://app.test/p ok');
  assert.equal(scrub('Set-Cookie and __session_abc and cookie: x', null), 'set cookie and <cookie> and cookie- x');
  assert.equal(scrub('a\u0000b c', null), 'a b c');
  assert.equal([...scrub('x'.repeat(400), null)].length, 300);
  assert.equal(pathOf('/library?tab=all#x'), '/library');
});

test('compliance part: result-v1 mapped, scrubbed; another kind refused', () => {
  const c = compliancePart(RESULT, 'https://app.test/', null);
  assert.equal(c.status, 'checked');
  assert.deepEqual(c.counts, { found: 1, not_found: 1, issues: 1, needs_human: 1, 'n/a': 0 });
  assert.equal(c.items!.find((i) => i.id === 'R1')!.url, 'https://app.test/privacy');
  assert.match(c.items!.find((i) => i.id === 'R4')!.evidence, /write to <redacted>$/);
  assert.equal(c.items!.find((i) => i.id === 'R12')!.category, 'accessibility');
  assert.equal(c.axe![0].violations[0].id, 'color-contrast');
  assert.throws(() => compliancePart({ ...RESULT, kind: 'other' }, 'https://app.test/', null), JudgeRefused);
  assert.throws(() => compliancePart({ ...RESULT, schema: 2 }, 'https://app.test/', null), JudgeRefused);
});

test('motion part: options keep the state id, the path drops the query; another kind refused', () => {
  const g = demo();
  const m = motionPart(fakeMotion.auditMotion(fakeMotion.fromAriadneGraph(g as never)), g, null);
  assert.equal(m.status, 'checked');
  assert.deepEqual(m.screens!.map((s) => [s.state, s.path]), [['lib', '/library']]);
  assert.equal(m.ranked![0].transition, 'hold-to-confirm');
  assert.equal(m.ranked![0].path, '/library');
  assert.throws(() => motionPart({ ...fakeMotion.auditMotion([]), kind: 'x' }, g, null), JudgeRefused);
});

test('motion part: an e-mail or the sign-in address with its @ encoded is redacted in a path, a control name and the why text', () => {
  for (const at of AT_FORMS) {
    const audit = fakeMotion.auditMotion([{ id: 'gone', route: `/u/ann${at}example.com/tester${at}LOCALHOST/home#top`, controls: [
      { key: `button|Mail ann${at}example.com|0`, role: 'button', name: `Mail ann${at}example.com or TESTER${at}localhost`, risk: 'destructive' },
    ] }]);
    audit.ranked[0].why = `Asked for by ann${at}Example.COM`;
    const m = motionPart(audit, demo(), 'tester@localhost');
    assert.deepEqual(m.screens!.map((s) => [s.state, s.path]), [['gone', '/u/<redacted>/<redacted>/home']], at);
    const o = m.ranked![0];
    assert.equal(o.path, '/u/<redacted>/<redacted>/home', at);
    assert.deepEqual(o.controls[0], { key: 'button|Mail <redacted>|0', role: 'button', name: 'Mail <redacted> or <redacted>' }, at);
    assert.equal(o.why, 'Asked for by <redacted>', at);
    assert.equal(/ann|tester|example/i.test(JSON.stringify(m)), false, at);
    const f = { schema: 1, kind: 'ariadne-tools-judge', run: 'r', target: 't', member: { name: 'desktop', width: 1, height: 1 }, dostal_tools: null,
      compliance: { status: 'skipped' }, motion: m } as ToolsJudgeFile;
    assert.doesNotThrow(() => judgeJson(f, 'tester@localhost'), at);
  }
});

test('ariadne judge writes tools-judge.json (0600), compliance once per set, and summarize shows the parts', async () => {
  const d = runDir();
  const calls: string[] = [];
  try {
    const code = await judgeCommand([d, '--profile', 'sells', '--no-cta'], {
      findCheckout: () => fakeCheckout(),
      loadMotion: async () => fakeMotion as never,
      runCompliance: (_c, url, profile) => { calls.push(`${url} ${profile.join(',')}`); return RESULT; },
    });
    assert.equal(code, 0);
    assert.deepEqual(calls, ['https://app.test/ sells']);
    const f = join(d, JUDGE_FILE);
    assert.equal(statSync(f).mode & 0o777, 0o600);
    const j = parseJudge(readFileSync(f, 'utf8'));
    assert.equal(j.compliance.status, 'checked');
    assert.equal(j.motion.status, 'checked');
    assert.equal(j.dostal_tools!.ref, readPin().ref);
    const md = summaryMarkdown(demo(), 20, j);
    assert.match(md, /### Compliance: legal and accessibility/);
    assert.match(md, /\| R4 Cookie banner \| legal \| not_found \|/);
    assert.match(md, /\| R12 Color contrast \| accessibility \| issues \|/);
    assert.match(md, /Needs a person: R15 No fake reviews\./);
    assert.match(md, /### Motion options: missing high-craft transitions \(suggestions, not failures/);
    assert.match(md, /\| 1 \| Hold to confirm \| `\/library` \| 5 \| Delete \|/);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test('a failing compliance run is "failed", motion still checked; --no-motion skips motion', async () => {
  const d = runDir();
  try {
    const code = await judgeCommand([d, '--no-motion', '--no-cta'], {
      findCheckout: () => fakeCheckout(), loadMotion: async () => fakeMotion as never,
      runCompliance: () => { throw new DostalToolsError('compliance check exited 1: boom'); },
    });
    assert.equal(code, 0);
    const j = readJudge(d);
    assert.equal(j.compliance.status, 'failed');
    assert.equal(j.motion.status, 'skipped');
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test('the writer refuses a file that would still hold the sign-in address; usage errors exit 2', async () => {
  const f = { schema: 1, kind: 'ariadne-tools-judge', run: 'r', target: 't', member: { name: 'desktop', width: 1, height: 1 }, dostal_tools: null,
    compliance: { status: 'skipped', reason: 'mail tester@app.test' }, motion: { status: 'skipped' } } as ToolsJudgeFile;
  assert.throws(() => judgeJson(f, null), JudgeRefused);
  assert.equal(await judgeCommand([]), 2);
  assert.equal(await judgeCommand(['--bogus']), 2);
});

test('a run folder without graph.json is refused (exit 1, nothing written)', async () => {
  const d = tmp('empty');
  try {
    assert.equal(await judgeCommand([d], { findCheckout: () => fakeCheckout() }), 1);
    assert.equal(existsSync(join(d, JUDGE_FILE)), false);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

// ---------- AC 1 without the private checkout ----------

// AC 1 is proved against the real tools by "real package at the pin", which is skipped when ARIADNE_DOSTAL_TOOLS_DIR is
// not set. This is the same claim with fakes, so the default suite checks it on every run.
test('A checkout at the pin gives pinned true, a catalogueKind on every option and a checked cta part (fakes)', async () => {
  const tool = ctaTool();
  const d = runDir();
  try {
    const code = await judgeCommand([d], {
      findCheckout: () => tool.checkout, loadMotion: async () => fakeMotionWith({ 'hold-to-confirm': 'solid-buttons' }) as never, runCompliance: () => RESULT,
    });
    assert.equal(code, 0);
    const j = readJudge(d);
    // fakeCheckout is built at the pin, so pinned is true by construction here; this checks that it is written.
    // The real check that a checkout is at the pin is "real package at the pin" below.
    assert.equal(j.dostal_tools!.pinned, true);
    assert.equal(j.dostal_tools!.ref, PIN_REF);
    assert.equal(j.motion.status, 'checked');
    const options = [...j.motion.screens!.flatMap((s) => s.options), ...j.motion.ranked!];
    assert.ok(options.length >= 2, 'options in screens and in ranked');
    for (const o of options) assert.equal(o.catalogueKind, 'solid-buttons', `${o.transition} has a catalogueKind`);
    assert.equal(j.cta!.status, 'checked', j.cta!.reason);
    assert.equal(tool.calls().length, 1, 'the CTA tool ran');
    const learn = j.cta!.screens!.flatMap((s) => s.actions.map((a) => ({ ...a, state: s.state }))).find((a) => a.name === 'Learn more');
    assert.ok(learn, 'the generic "Learn more" main action is listed');
    assert.equal(learn.state, 'home');
    assert.match(learn.hint, /Learn more/);
  } finally {
    rmSync(d, { recursive: true, force: true });
    rmSync(tool.dir, { recursive: true, force: true });
  }
});

// ---------- the real package ----------

const REAL = process.env.ARIADNE_DOSTAL_TOOLS_DIR;
test('real package at the pin', { skip: REAL ? false : 'ARIADNE_DOSTAL_TOOLS_DIR not set (dostal-tools-internal is private)' }, async () => {
  const c = findCheckout(readPin());
  assert.ok(!('missing' in c), 'missing' in c ? c.missing : '');
  const checkout = c as Checkout;
  const m = await loadMotion(checkout);
  assert.equal(m.VERSION, '0.1.5');
  // D24: the package's own eleven transitions are private; the ten motion-kit pieces it also lists are not.
  assert.equal(Object.keys(m.kinds).length, 21);
  assert.equal(m.privateIds!.length, 11);
  assert.ok(m.privateIds!.includes('hold-to-confirm') && m.privateIds!.includes('press-feedback'));
  const g = demo();
  const part = motionPart(m.auditMotion(m.fromAriadneGraph(g)), g, null, m.kinds);
  const ids = part.ranked!.map((o) => o.transition);
  assert.equal(ids[0], 'hold-to-confirm');
  assert.ok(ids.includes('button-to-progress'));
  assert.ok(ids.includes('tap-pill-glide'));
  assert.ok(part.ranked!.every((o) => o.presence === 'not-checked'));

  const d = runDir();
  try {
    // One state with a primary-styled action above the threshold (3:1), one without: the tool gets a --primary entry
    // for "lib" only and falls back to its own rule on "home", and its note says so for 1 of the 2 screens.
    writeContrast(d, { lib: { light: ok([['Publish', 5.0]]) }, home: { light: ok([['Open', 1.2]]) } });
    assert.equal(await judgeCommand([d, '--no-compliance']), 0);
    const j = readJudge(d);
    assert.equal(j.dostal_tools!.pinned, true);
    assert.equal(j.dostal_tools!.ref, PIN_REF);
    assert.equal(j.motion.status, 'checked');
    assert.equal(j.motion.version, '0.1.5');
    const options = [...j.motion.screens!.flatMap((s) => s.options), ...j.motion.ranked!];
    assert.ok(options.length > 0);
    for (const o of options) assert.match(o.catalogueKind ?? '', /^[a-z-]+$/, `${o.transition} has a catalogueKind`);
    assert.equal(j.cta!.status, 'checked', j.cta!.reason);
    const learn = j.cta!.screens!.flatMap((s) => s.actions.map((a) => ({ ...a, state: s.state }))).find((a) => a.name === 'Learn more');
    assert.ok(learn, 'the generic "Learn more" main action is listed');
    assert.equal(learn.state, 'home');
    assert.match(learn.hint, /Learn more/);
    assert.match(j.cta!.note ?? '', /\b1 of 2\b/, 'the note gives the fallback count');
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});
