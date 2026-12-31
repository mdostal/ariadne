// Shared fakes for test/judge.test.ts and test/judge-cta.test.ts (`ariadne judge`, docs/judge.md). None of this is
// dostal-tools code: the fakes only honour the tools' published contracts (kinds, schemas, flags, exit codes), so the
// tests run without the private checkout. The fake CTA tool is a small Node script in a temporary checkout; it logs
// how it was called and answers as a mode file tells it to.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Graph } from '../../../src/model.ts';
import { readPin, type Checkout, type MotionAuditLike } from '../../../src/judge/dostal-tools.ts';
import { ctl, graph, state } from '../../chart-helpers.ts';

/** Every form of @ the scrub must catch (findings-format.ts AT_SIGN), in more than one letter case. */
export const AT_FORMS = ['@', '%40', '%2540', '&#64;', '&#064;', '&#x40;', '&#X40;', '&#x0040;', '&commat;', '&COMMAT;', '\uFF20'];

/** A compliance result-v1 document. */
export const RESULT = {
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

/**
 * The judge fixture: 'lib' (a destructive Delete, Publish, two tabs; its route has a query) and 'home' (Open, and a
 * generic "Learn more" main action under a heading).
 */
export function demo(id = 'snap-1', viewport?: { name: string; width: number; height: number }): Graph {
  return graph([
    state('lib', { route: '/library?tab=all', controls: [
      ctl({ key: 'button|Delete|0', name: 'Delete', risk: 'destructive' }),
      ctl({ key: 'button|Publish|0', name: 'Publish' }),
      ctl({ key: 'tab|Week|0', role: 'tab', name: 'Week' }), ctl({ key: 'tab|Month|0', role: 'tab', name: 'Month' }),
    ] }),
    state('home', { route: '/', headings: ['Fake heading'], controls: [
      ctl({ key: 'button|Open|0', name: 'Open' }),
      ctl({ key: 'link|Learn more|0', role: 'link', tag: 'a', name: 'Learn more' }),
    ] }),
  ], [], id, viewport);
}

/** A UI-law sample whose solid-filled actions have these WCAG ratios against their surround. */
export function sample(actions: [string, number][]) {
  return {
    viewport: { width: 1280, height: 800 }, colours: [], actionsSeen: actions.length,
    actions: actions.map(([name, ratio]) => ({ name, tag: 'button', box: { x: 0, y: 0, width: 80, height: 32 }, fill: '#123456', fillShare: 1, surround: '#ffffff', ratio, apca: null })),
  };
}

export const ok = (actions: [string, number][]) => ({ status: 'ok', uiLaws: sample(actions) });

/** A contrast.json (version 2) beside a run's graph.json with these per-state, per-theme results. */
export function writeContrast(d: string, states: Record<string, Record<string, unknown>>, themes = ['light', 'dark']): void {
  writeFileSync(join(d, 'contrast.json'), JSON.stringify({
    contrastVersion: 2, snapshotId: 'snap-1', themes, rules: [], startedAt: '', finishedAt: '', skipped: [], blockedRequests: [], states,
  }));
}

type FakeState = { id: string; route: string; controls: { key: string; role: string; name: string; risk: string | null }[] };

/** A fake motion module: one hold-to-confirm option per destructive control, as the real package would rank it. */
export function fakeMotionWith(kinds?: Record<string, string>) {
  return {
    VERSION: '0.1.0', DETECTORS_VERSION: '1.0.0',
    ...(kinds ? { kinds } : {}),
    fromAriadneGraph: (g: { states: FakeState[] }) => g.states,
    auditMotion: (states: FakeState[]): MotionAuditLike => {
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
}

/** The fake motion module without catalogue kinds (as the existing tests used it). */
export const fakeMotion = fakeMotionWith();

export function tmp(prefix: string): string {
  return mkdtempSync(join(tmpdir(), `ariadne-judge-${prefix}-`));
}

export function runDir(g: Graph = demo(), root?: string): string {
  const d = root ? join(root, g.snapshot.id) : tmp('run');
  mkdirSync(d, { recursive: true });
  writeFileSync(join(d, 'graph.json'), JSON.stringify(g));
  return d;
}

/** A checkout record at the pin, for injected runners (the directory is never read). */
export const fakeCheckout = (dir = '/nonexistent'): Checkout => ({ dir, pin: readPin(), head: readPin().ref, pinned: true });

/** What the fake CTA tool is told to do (mode.json beside its script). */
export interface CtaMode {
  /** A result to print as JSON; 'auto' builds one from the graph (every control named in `generic` is flagged). */
  result?: unknown;
  /** Raw text to print instead of a result. */
  stdout?: string;
  stderr?: string;
  exit?: number;
  sleepMs?: number;
  /** Kill itself with SIGKILL before answering (a crash). */
  crash?: boolean;
  /** Notes for an 'auto' result. */
  notes?: string[];
}

export interface CtaCall {
  args: string[];
  primary: { file: string; mode: number; map: { states: Record<string, string[]> } } | null;
  tmpdir: string | null;
  /** The names of the environment variables the tool saw. */
  env: string[];
}

// The fake tool. It reads --graph and --primary as the real one does, logs the call, then follows mode.json.
const FAKE_CTA = String.raw`
import { appendFileSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const home = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const at = (f) => { const i = args.indexOf(f); return i < 0 ? null : args[i + 1]; };
const primaryFile = at('--primary');
const primary = primaryFile ? { file: primaryFile, mode: statSync(primaryFile).mode & 0o777, map: JSON.parse(readFileSync(primaryFile, 'utf8')) } : null;
appendFileSync(join(home, 'calls.jsonl'), JSON.stringify({ args, primary, tmpdir: process.env.TMPDIR ?? null, env: Object.keys(process.env).sort() }) + '\n');
const mode = JSON.parse(readFileSync(join(home, 'mode.json'), 'utf8'));
if (mode.sleepMs) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, mode.sleepMs);
if (mode.crash) process.kill(process.pid, 'SIGKILL');
if (mode.stderr) process.stderr.write(mode.stderr);
if (mode.stdout !== undefined) process.stdout.write(mode.stdout);
else if (mode.result === 'auto') {
  const g = JSON.parse(readFileSync(at('--graph'), 'utf8'));
  const generic = ['learn more', 'get started', 'click here'];
  const screens = g.states.map((s) => {
    const shown = s.controls.filter((c) => c.visibility === 'visible' && !c.disabled && !c.navLandmark);
    const findings = shown.filter((c) => generic.includes(c.name.toLowerCase())).map((c) => ({
      key: c.key, name: c.name, role: c.role, tag: c.tag, label: c.name, confidence: 'medium', why: 'fake rule',
      context: { heading: s.headings[0] ?? null, section: null },
      hint: 'fake hint for ' + c.name,
    }));
    return { id: s.id, route: s.route.split(/[?#]/)[0], url: null, title: s.title, basis: 'heuristic', confidence: 'medium', checked: shown.length, findings };
  });
  process.stdout.write(JSON.stringify({ kind: 'dostal-cta-result', schema: 1, tool: 'cta-check', tool_version: '9.9.9', mode: 'graph',
    confidence: 'medium', counts: { screens: screens.length, checked: 0, flagged: 0 }, screens, notes: mode.notes ?? [] }));
} else if (mode.result !== undefined) process.stdout.write(JSON.stringify(mode.result));
process.exit(mode.exit ?? 0);
`;

export interface CtaTool {
  dir: string;
  checkout: Checkout;
  setMode(m: CtaMode): void;
  calls(): CtaCall[];
}

/** A temporary checkout holding only the fake CTA script at the pinned path. */
export function ctaTool(mode: CtaMode = { result: 'auto' }): CtaTool {
  const dir = tmp('tool');
  const pin = readPin();
  const script = join(dir, pin.cta);
  mkdirSync(join(script, '..'), { recursive: true });
  writeFileSync(script, FAKE_CTA);
  const setMode = (m: CtaMode) => writeFileSync(join(dir, 'mode.json'), JSON.stringify(m));
  setMode(mode);
  return {
    dir, checkout: fakeCheckout(dir), setMode,
    calls: () => existsSync(join(dir, 'calls.jsonl'))
      ? readFileSync(join(dir, 'calls.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as CtaCall) : [],
  };
}

/**
 * A temporary checkout with a built motion package (dist/index.js and dist/catalog.js, plain ESM) and a compliance
 * script file, but no CTA script. `kinds` gives each catalogue entry a catalogueKind; without it the entries carry
 * none (an older package).
 */
export function motionCheckout(kinds?: Record<string, string>): string {
  const dir = tmp('checkout');
  const pin = readPin();
  const pkg = join(dir, pin.motion);
  mkdirSync(join(pkg, 'dist'), { recursive: true });
  writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: 'fake-motion', version: '0.1.0', type: 'module' }));
  const catalog = ['hold-to-confirm', 'tap-pill-glide'].map((id) => ({ id, ...(kinds?.[id] ? { catalogueKind: kinds[id] } : {}) }));
  writeFileSync(join(pkg, 'dist', 'catalog.js'), `export const VERSION = '0.1.0';\nexport const DETECTORS_VERSION = '1.0.0';\nexport const CATALOG = ${JSON.stringify(catalog)};\n`);
  writeFileSync(join(pkg, 'dist', 'index.js'), `export { CATALOG } from './catalog.js';
export const fromAriadneGraph = (g) => g.states;
export function auditMotion(states) {
  const screens = states.map((s) => ({ screen: s.id, route: s.route, present: [], options: s.controls.filter((c) => c.risk === 'destructive').map((c) => ({
    transition: 'hold-to-confirm', name: 'Hold to confirm', screen: s.id, route: s.route, impact: 5, confidence: 'high', score: 5, presence: 'not-checked',
    controls: [{ key: c.key, role: c.role, name: c.name }], matched: 1, why: 'fake why', use: 'fake use' })).concat(s.controls.filter((c) => c.role === 'tab').slice(0, 1).map((c) => ({
    transition: 'not-in-catalogue', name: 'Not in catalogue', screen: s.id, route: s.route, impact: 2, confidence: 'low', score: 1, presence: 'not-checked',
    controls: [{ key: c.key, role: c.role, name: c.name }], matched: 1, why: 'fake why', use: 'fake use' }))) }));
  return { schema: 1, kind: 'dostal-motion-audit', version: '0.1.0', detectors_version: '1.0.0', facts: 'stored', screens,
    ranked: screens.flatMap((s) => s.options), totals: {} };
}
`);
  const py = join(dir, pin.compliance);
  mkdirSync(join(py, '..'), { recursive: true });
  writeFileSync(py, '# not run: the tests inject the compliance runner\n');
  return dir;
}

/** Runs `fn` with environment variables set (undefined removes one), then puts them back. */
export async function withEnv<T>(vars: Record<string, string | undefined>, fn: () => Promise<T> | T): Promise<T> {
  const before = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  for (const [k, v] of Object.entries(vars)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    return await fn();
  } finally {
    for (const [k, v] of Object.entries(before)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}
