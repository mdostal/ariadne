// SEC MOD-1 / MOD-3: source guards over the UI. ui/app and ui/lib may not use
// dangerouslySetInnerHTML, assign innerHTML or outerHTML, call eval or use the Function
// constructor; nothing under ui/ (outside node_modules, .next and test output) may carry a
// 'use server' directive (no Server Actions: writes are fetch() calls to route handlers).
// Spec: .pHive/epics/ui-complexity-scoring/specs/ui-scaffold-guards.feature
//
// hive-wiring-and-guards: the same walk of ui/app and ui/lib also carries the generic style rules that
// used to run over named file lists (TABLE_SOURCES, NEW_SOURCES): no inline style (the CSP), no colour
// literal and palette tokens only (colours belong to the globals.css tokens). A new file is guarded
// because it exists. The exceptions are written in test/ui-guard-exceptions.ts, each with a reason.
// Spec: .pHive/epics/ui-quality-passes/specs/hive-wiring-and-guards.feature
//
// The forbidden names are assembled from pieces (EVAL, FN, DSIH below) so that this file does not
// itself contain the constructs it forbids.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COLOUR_LITERAL_EXCEPTIONS, INLINE_STYLE_EXCEPTIONS } from './ui-guard-exceptions.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const UI = join(REPO, 'ui');
const SKIP_DIRS = new Set(['node_modules', '.next', 'test-results', 'playwright-report']);
const SOURCE_RE = /\.(ts|tsx|js|jsx|mjs|cjs)$/;

const EVAL = ['ev', 'al'].join('');
const FN = ['Func', 'tion'].join('');
const DSIH = ['dangerously', 'Set', 'Inner', 'HTML'].join('');
const USE_SERVER_WORDS = ['use', 'server'].join(' ');

/** The forbidden constructs in ui/app and ui/lib (SEC MOD-1). */
const DOM_RULES: { name: string; re: RegExp }[] = [
  { name: 'dangerouslySetInnerHTML', re: new RegExp(DSIH) },
  { name: 'innerHTML/outerHTML assignment', re: /\.\s*(innerHTML|outerHTML)\s*(\+?=)(?!=)/ },
  { name: 'eval call', re: new RegExp(`(^|[^\\w$.])${EVAL}\\s*\\(|\\b(window|globalThis|self)\\s*\\.\\s*${EVAL}\\b`) },
  { name: 'Function constructor', re: new RegExp(`(^|[^\\w$.])${FN}\\s*\\(|\\bnew\\s+${FN}\\b`) },
];
/** A 'use server' directive anywhere under ui/ (SEC MOD-3). */
const USE_SERVER = { name: "'use server' directive", re: new RegExp(`(['"\`])${USE_SERVER_WORDS}\\1`) };

function files(dir: string, re: RegExp = SOURCE_RE): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...files(p, re));
    else if (re.test(name)) out.push(p);
  }
  return out;
}

// ---------- the style rules (hive-wiring-and-guards) ----------

/** The files the style rules read: scripts and stylesheets under ui/app and ui/lib. */
const GUARD_RE = /\.(ts|tsx|js|jsx|mjs|cjs|css)$/;
/** The inline-style rule reads files that can hold JSX. */
const JSX_RE = /\.(tsx|jsx)$/;
// `(?<![\w-])`: a data-style={…} prop (FlowSteps, ScreenshotOverlay) is a data attribute, not a style prop.
const INLINE_STYLE = { name: 'inline style', re: /(?<![\w-])style=\{/ };
const COLOUR_LITERAL = { name: 'colour literal', re: /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|\boklch\(|\boklab\(|\blab\(|\blch\(/ };
/** The ten palette tokens of globals.css (ui-states-table AC7). */
const PALETTE_VARS = [1, 2, 3, 4, 5].flatMap((n) => [`--relative-q${n}`, `--score-${n}`]);
const PALETTE_VAR = { name: 'palette token', re: /var\((--(?:relative|score)[\w-]*)\)/g };
const PALETTE_DECL = { name: 'palette token declared outside globals.css', re: /--(?:relative|score|scale)[\w-]*\s*:/ };
const PALETTE_HOME = 'app/globals.css';

const toPosix = (p: string) => p.split(sep).join('/');

interface GuardScan { found: string[]; walked: { app: number; lib: number }; usedStyle: Set<number>; usedColour: Set<string> }

/** The inline-style, colour-literal and palette-token rules over every guarded file of ui/app and ui/lib. */
function guardScan(uiRoot: string): GuardScan {
  const found: string[] = [];
  const walked = { app: 0, lib: 0 };
  const usedStyle = new Set<number>();
  const usedColour = new Set<string>();
  const colourExcepted = new Set(COLOUR_LITERAL_EXCEPTIONS.map((e) => e.file));
  for (const sub of ['app', 'lib'] as const) {
    for (const f of files(join(uiRoot, sub), GUARD_RE)) {
      walked[sub]++;
      const rel = toPosix(relative(uiRoot, f));
      const text = readFileSync(f, 'utf8');
      if (JSX_RE.test(f)) {
        // Each excepted line excuses one line with exactly its text; any other style prop is reported.
        let bad = false;
        for (const line of text.split('\n')) {
          if (!INLINE_STYLE.re.test(line)) continue;
          const i = INLINE_STYLE_EXCEPTIONS.findIndex((e, k) => !usedStyle.has(k) && e.file === rel && e.text === line.trim());
          if (i < 0) bad = true;
          else usedStyle.add(i);
        }
        if (bad) found.push(`${INLINE_STYLE.name}: ${rel}`);
      }
      if (COLOUR_LITERAL.re.test(text)) {
        if (colourExcepted.has(rel)) usedColour.add(rel);
        else found.push(`${COLOUR_LITERAL.name}: ${rel}`);
      }
      if ([...text.matchAll(PALETTE_VAR.re)].some((m) => !PALETTE_VARS.includes(m[1]))) found.push(`${PALETTE_VAR.name}: ${rel}`);
      if (rel !== PALETTE_HOME && PALETTE_DECL.re.test(text)) found.push(`${PALETTE_DECL.name}: ${rel}`);
    }
  }
  return { found, walked, usedStyle, usedColour };
}

/** Every violation under `uiRoot`, as "<rule>: <relative path>". */
function scan(uiRoot: string): string[] {
  const found: string[] = [];
  for (const sub of ['app', 'lib']) {
    for (const f of files(join(uiRoot, sub))) {
      const text = readFileSync(f, 'utf8');
      for (const rule of DOM_RULES) if (rule.re.test(text)) found.push(`${rule.name}: ${toPosix(relative(uiRoot, f))}`);
    }
  }
  for (const f of files(uiRoot)) {
    if (USE_SERVER.re.test(readFileSync(f, 'utf8'))) found.push(`${USE_SERVER.name}: ${toPosix(relative(uiRoot, f))}`);
  }
  found.push(...guardScan(uiRoot).found);
  return found;
}

const made: string[] = [];
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

function cleanCopy(): string {
  const copy = mkdtempSync(join(tmpdir(), 'ariadne-ui-guard-'));
  made.push(copy);
  for (const sub of ['app', 'lib', 'e2e']) cpSync(join(UI, sub), join(copy, sub), { recursive: true });
  return copy;
}

test('[SEC MOD-1][SEC MOD-3] ui/ has no raw-HTML sink, eval, Function constructor or Server Action', () => {
  assert.ok(files(join(UI, 'app')).length > 0, 'the scan sees ui/app');
  assert.ok(files(join(UI, 'lib')).length > 0, 'the scan sees ui/lib');
  assert.ok(files(UI).some((f) => f.endsWith('proxy.ts')), 'the use-server scan sees all of ui/');
  assert.deepEqual(scan(UI), []);
});

test('[SEC MOD-1][SEC MOD-3] a planted violation in a temp copy makes the guard fail', () => {
  const plants: [string, string, string][] = [
    ['app/planted-a.tsx', `export const A = () => <div ${DSIH}={{ __html: x }} />;`, 'dangerouslySetInnerHTML'],
    ['lib/planted-b.ts', 'export function b(el: HTMLElement, s: string) { el.innerHTML = s; }', 'innerHTML/outerHTML assignment'],
    ['lib/planted-c.ts', 'export function c(el: HTMLElement, s: string) { el.outerHTML += s; }', 'innerHTML/outerHTML assignment'],
    ['lib/planted-d.ts', `export const d = (s: string) => ${EVAL}(s);`, 'eval call'],
    ['lib/planted-d2.ts', `export const d2 = (s: string) => globalThis.${EVAL}(s);`, 'eval call'],
    ['app/planted-e.ts', `export const e = new ${FN}("return 1");`, 'Function constructor'],
    ['lib/planted-f.ts', `export const f = ${FN}("return 1");`, 'Function constructor'],
    ['app/planted-g.ts', `'${USE_SERVER_WORDS}';\nexport async function g() {}`, "'use server' directive"],
    ['e2e/planted-h.ts', `export async function h() { "${USE_SERVER_WORDS}"; }`, "'use server' directive"],
  ];
  for (const [path, code, rule] of plants) {
    const copy = cleanCopy();
    assert.deepEqual(scan(copy), [], 'the copy starts clean');
    writeFileSync(join(copy, path), code);
    assert.deepEqual(scan(copy), [`${rule}: ${path}`], path);
  }
  // Look-alikes that are not violations.
  const copy = cleanCopy();
  writeFileSync(
    join(copy, 'lib', 'lookalikes.ts'),
    `export const csp = "script-src 'self'"; // never 'unsafe-${EVAL}'\n` +
      "export const same = (a: HTMLElement) => a.innerHTML === 'x';\n" +
      `export const is${FN} = (f: unknown) => typeof f === 'function';\n`,
  );
  assert.deepEqual(scan(copy), []);
});

// ---------- the style rules: inline style, colour literal, palette tokens (hive-wiring-and-guards) ----------

test('hive-wiring-and-guards: the style rules walk every script and stylesheet of ui/app and ui/lib, and ui/ is clean', (t) => {
  const g = guardScan(UI);
  assert.ok(g.walked.app > 0, 'the walk sees ui/app');
  assert.ok(g.walked.lib > 0, 'the walk sees ui/lib');
  // The metric of the story: this number equals `git ls-files ui/app ui/lib | wc -l` on a clean tree.
  t.diagnostic(`style rules walked ${g.walked.app + g.walked.lib} files (ui/app ${g.walked.app}, ui/lib ${g.walked.lib})`);
  assert.deepEqual(g.found, []);
});

test('hive-wiring-and-guards: every written exception has a reason and still matches the tree', () => {
  const g = guardScan(UI);
  for (const e of [...INLINE_STYLE_EXCEPTIONS, ...COLOUR_LITERAL_EXCEPTIONS]) assert.ok(e.reason.trim().length > 20, `${e.file}: the exception has a reason`);
  // An inline-style entry matches exactly one style prop; a stale entry (the prop moved away) fails here.
  INLINE_STYLE_EXCEPTIONS.forEach((e, i) => assert.ok(g.usedStyle.has(i), `inline-style exception ${e.file}:${e.line} matches a line of the tree`));
  for (const e of COLOUR_LITERAL_EXCEPTIONS) assert.ok(g.usedColour.has(e.file), `colour-literal exception ${e.file} still holds a literal`);
});

test('hive-wiring-and-guards: a planted inline style, colour literal or palette token in a temp copy is reported, with no list edited', () => {
  const plants: [string, string, string][] = [
    ['app/planted-i.tsx', 'export const I = () => <div style={{}} />;', 'inline style'],
    ['lib/planted-j.ts', 'export const J = "#ff0000";', 'colour literal'],
    ['app/planted-k.css', '.k { color: rgb(255 0 0); }', 'colour literal'],
    ['app/planted-l.css', '.l { color: var(--score-9); }', 'palette token'],
    ['lib/planted-m.css', '.m { --score-1: red; }', 'palette token declared outside globals.css'],
  ];
  for (const [path, code, rule] of plants) {
    const copy = cleanCopy();
    assert.deepEqual(scan(copy), [], 'the copy starts clean');
    writeFileSync(join(copy, path), code);
    assert.deepEqual(scan(copy), [`${rule}: ${path}`], path);
  }
  // A fourth style prop in ScreenshotOverlay.tsx fails, even with the text of an excepted one.
  const copy = cleanCopy();
  const overlay = join(copy, 'app', 'components', 'ScreenshotOverlay.tsx');
  writeFileSync(overlay, `${readFileSync(overlay, 'utf8')}\nexport const Extra = ({ at }: { at: object }) => <span\n  style={at}\n/>;\n`);
  assert.deepEqual(scan(copy), ['inline style: app/components/ScreenshotOverlay.tsx']);
  // A colour literal in a new file is caught although five other files are excepted.
  const copy2 = cleanCopy();
  writeFileSync(join(copy2, 'app', 'components', 'graph-extra.css'), '.x { --graph-node-fill: #dfe3e5; }');
  assert.deepEqual(scan(copy2), ['colour literal: app/components/graph-extra.css']);
  // Look-alikes that are not violations: a data-style prop, a ten-token reference, an id link.
  const copy3 = cleanCopy();
  writeFileSync(
    join(copy3, 'app', 'lookalikes.tsx'),
    'export const L = ({ s }: { s: string }) => <a href="#main" className="score-1" data-style={s}>x</a>;\n' +
      'export const token = "var(--score-5)";\n',
  );
  assert.deepEqual(scan(copy3), []);
});
