// `ariadne judge` (docs/judge.md, contract J1): compliance and motion options from the pinned dostal-tools
// checkout, written to tools-judge.json and shown by `ariadne summarize`. Unit tests inject the compliance runner
// and the motion loader; the last test runs the real dostal-tools checkout when ARIADNE_DOSTAL_TOOLS_DIR is set
// (dostal@hive), and is skipped otherwise (the repo is private).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { judgeCommand } from '../src/judge/cli.ts';
import { compliancePart, JUDGE_FILE, judgeJson, judgeMarkdown, JudgeRefused, motionPart, parseJudge, pathOf, scrub, type ToolsJudgeFile } from '../src/judge/tools-judge.ts';
import { findCheckout, loadMotion, readPin, type Checkout, type MotionAuditLike } from '../src/judge/dostal-tools.ts';
import { summaryMarkdown } from '../src/summary.ts';
import { ctl, graph, state } from './chart-helpers.ts';

const RESULT = {
  kind: 'dostal-compliance-result', schema: 1, tool: 'prelaunch-compliance-check', tool_version: '2.1.0',
  legal_notice: 'NOT LEGAL ADVICE: presence check and flags for a human; a lawyer reviews the final policy text.',
  sites: [{
    name: 'app.test', url: 'https://app.test/', final_url: 'https://app.test/', status: 200, rendered: true, profile: ['sells'], title: 'App',
    counts: { found: 1, not_found: 1, issues: 1, needs_human: 1, 'n/a': 0 },
    items: [
      { id: 'R1', label: 'Privacy policy', category: 'legal', source: 'Braxcode reel', status: 'found', evidence: 'rendered footer link', url: 'https://app.test/privacy?ref=footer' },
      { id: 'R4', label: 'Cookie banner', category: 'legal', source: 'Braxcode reel', status: 'not_found', evidence: 'no banner while PostHog loads; write to privacy@app.test' },
      { id: 'R12', label: 'Color contrast', category: 'accessibility', source: 'Braxcode reel', status: 'issues', evidence: 'axe-core: color-contrast (serious, 3 nodes)' },
      { id: 'R15', label: 'No fake reviews', category: 'legal', source: 'Braxcode reel', status: 'needs_human', evidence: 'testimonials seen' },
    ],
    privacy_checks: [], axe: [{ page: 'https://app.test/', ran: true, violations: [{ id: 'color-contrast', impact: 'serious', nodes: 3 }] }],
    gaps: [], notes: [],
  }],
};

function demo() {
  return graph([
    state('lib', { route: '/library?tab=all', controls: [
      ctl({ key: 'button|Delete|0', name: 'Delete', risk: 'destructive' }),
      ctl({ key: 'button|Publish|0', name: 'Publish' }),
      ctl({ key: 'tab|Week|0', role: 'tab', name: 'Week' }), ctl({ key: 'tab|Month|0', role: 'tab', name: 'Month' }),
    ] }),
    state('home', { route: '/', controls: [ctl({ key: 'button|Open|0', name: 'Open' })] }),
  ], []);
}

/** A fake motion module: one option per destructive control, as the real package would rank it. */
const fakeMotion = {
  VERSION: '0.1.0', DETECTORS_VERSION: '1.0.0',
  fromAriadneGraph: (g: { states: { id: string; route: string; controls: { key: string; role: string; name: string; risk: string | null }[] }[] }) => g.states,
  auditMotion: (states: { id: string; route: string; controls: { key: string; role: string; name: string; risk: string | null }[] }[]): MotionAuditLike => {
    const screens = states.map((s) => ({
      screen: s.id, route: s.route, present: [] as string[],
      options: s.controls.filter((c) => c.risk === 'destructive').map((c) => ({
        transition: 'hold-to-confirm', name: 'Hold to confirm', screen: s.id, route: s.route, impact: 5, confidence: 'high' as const, score: 5,
        presence: 'not-checked' as const, controls: [{ key: c.key, role: c.role, name: c.name }], matched: 1,
        why: 'Stops a stray tap from destroying work or spending money.', use: 'HoldToConfirmButton from @dostal/motion-transitions/react',
      })),
    }));
    return { schema: 1, kind: 'dostal-motion-audit', version: '0.1.0', detectors_version: '1.0.0', facts: 'stored', screens,
      ranked: screens.flatMap((s) => s.options), totals: { 'hold-to-confirm': { screens: 1, controls: 1, present: 0 } } };
  },
};

function runDir(g = demo()): string {
  const d = mkdtempSync(join(tmpdir(), 'ariadne-judge-'));
  writeFileSync(join(d, 'graph.json'), JSON.stringify(g));
  return d;
}

const fakeCheckout = (): Checkout => ({ dir: '/nonexistent', pin: readPin(), head: readPin().ref, pinned: true });

test('the pin names a full commit of dostal-tools-internal and paths inside it', () => {
  const p = readPin();
  assert.match(p.ref, /^[0-9a-f]{40}$/);
  assert.match(p.repo, /dostal-tools-internal/);
  assert.equal(p.motion, 'packages/motion-transitions');
  assert.equal(p.compliance, 'scripts/compliance/prelaunch_check.py');
});

test('scrub: e-mail, sign-in address, query strings, cookie names, C12 characters, the cap', () => {
  assert.equal(scrub('mail privacy@app.test now', null), 'mail <redacted> now');
  assert.equal(scrub('hi Tester', 'Tester'), 'hi <redacted>');
  assert.equal(scrub('see https://app.test/p?ref=x&y=2 ok', null), 'see https://app.test/p ok');
  assert.equal(scrub('Set-Cookie and __session_abc and cookie: x', null), 'set cookie and <cookie> and cookie- x');
  assert.equal(scrub('a\u0000b c', null), 'a b c');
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

test('ariadne judge writes tools-judge.json (0600), compliance once per set, and summarize shows both parts', async () => {
  const d = runDir();
  const calls: string[] = [];
  try {
    const code = await judgeCommand([d, '--profile', 'sells'], {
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

test('no checkout: both parts skipped with the reason, file still written', async () => {
  const d = runDir();
  try {
    const code = await judgeCommand([d], { findCheckout: () => ({ missing: 'no dostal-tools-internal checkout at /x' }) });
    assert.equal(code, 0);
    const j = parseJudge(readFileSync(join(d, JUDGE_FILE), 'utf8'));
    assert.equal(j.compliance.status, 'skipped');
    assert.equal(j.motion.status, 'skipped');
    assert.match(j.compliance.reason!, /no dostal-tools-internal checkout/);
    assert.equal(j.dostal_tools, null);
    assert.match(judgeMarkdown(j), /Compliance skipped: no dostal-tools-internal checkout/);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test('a failing compliance run is "failed", motion still checked; --no-motion skips motion', async () => {
  const d = runDir();
  try {
    const { DostalToolsError } = await import('../src/judge/dostal-tools.ts');
    const code = await judgeCommand([d, '--no-motion'], {
      findCheckout: () => fakeCheckout(), loadMotion: async () => fakeMotion as never,
      runCompliance: () => { throw new DostalToolsError('compliance check exited 1: boom'); },
    });
    assert.equal(code, 0);
    const j = parseJudge(readFileSync(join(d, JUDGE_FILE), 'utf8'));
    assert.equal(j.compliance.status, 'failed');
    assert.equal(j.motion.status, 'skipped');
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test('the writer refuses a file that would still hold the sign-in address; usage errors exit 2', async () => {
  const g = demo();
  const f = { schema: 1, kind: 'ariadne-tools-judge', run: 'r', target: 't', member: { name: 'desktop', width: 1, height: 1 }, dostal_tools: null,
    compliance: { status: 'skipped', reason: 'mail tester@app.test' }, motion: { status: 'skipped' } } as ToolsJudgeFile;
  assert.throws(() => judgeJson(f, null), JudgeRefused);
  assert.equal(await judgeCommand([]), 2);
  assert.equal(await judgeCommand(['--bogus']), 2);
  assert.ok(g);
});

test('a run folder without graph.json is refused (exit 1, nothing written)', async () => {
  const d = mkdtempSync(join(tmpdir(), 'ariadne-judge-'));
  try {
    assert.equal(await judgeCommand([d], { findCheckout: () => fakeCheckout() }), 1);
    assert.equal(existsSync(join(d, JUDGE_FILE)), false);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

const REAL = process.env.ARIADNE_DOSTAL_TOOLS_DIR;
test('the real pinned dostal-tools checkout: motion package loads and audits a stored graph', { skip: REAL ? false : 'ARIADNE_DOSTAL_TOOLS_DIR not set (private repo)' }, async () => {
  const c = findCheckout(readPin());
  assert.ok(!('missing' in c), 'missing' in c ? c.missing : '');
  const checkout = c as Checkout;
  const m = await loadMotion(checkout);
  assert.match(m.VERSION, /^0\.1\.\d+$/);
  const g = demo();
  const part = motionPart(m.auditMotion(m.fromAriadneGraph(g)), g, null);
  const ids = part.ranked!.map((o) => o.transition);
  assert.equal(ids[0], 'hold-to-confirm');
  assert.ok(ids.includes('button-to-progress'));
  assert.ok(ids.includes('tap-pill-glide'));
  assert.ok(part.ranked!.every((o) => o.presence === 'not-checked'));
});
