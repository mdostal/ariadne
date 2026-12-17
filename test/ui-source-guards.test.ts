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
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COLOUR_LITERAL_LINE_EXCEPTIONS, COLOUR_TOKEN_FILES, excusedLines, INLINE_STYLE_EXCEPTIONS, matchedLines } from './ui-guard-exceptions.ts';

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
const GUARD_RE = /\.(ts|tsx|js|jsx|mjs|cjs|css|scss|sass|less)$/;
/** The inline-style rule reads the scripts (a style prop is JSX, or an element's style set from code). */
const SCRIPT_RE = /\.(ts|tsx|js|jsx|mjs|cjs)$/;
// `(?<![\w-])`: a data-style={…} prop (FlowSteps, ScreenshotOverlay) is a data attribute, not a style prop.
// `(?<!\b(?:const|let|var)\s+)`: a variable named style is not a prop. Spaces and a line break may sit
// around the `=`, so the rule runs over the whole text and reports the line where the prop starts.
const INLINE_STYLE = { name: 'inline style', re: /(?<![\w-])(?<!\b(?:const|let|var)\s+)style\s*=\s*\{/ };
const COLOUR_LITERAL = {
  name: 'colour literal',
  re: /#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(|\bhwb\(|\boklch\(|\boklab\(|\blab\(|\blch\(|\bcolor\(/i,
};
/** A custom-property declaration on one line, up to its `;` or the end of its block. */
const CUSTOM_PROPERTY_DECL = /--[\w-]+\s*:[^;{}\n]*/g;
/** The ten palette tokens of globals.css (ui-states-table AC7). */
const PALETTE_VARS = [1, 2, 3, 4, 5].flatMap((n) => [`--relative-q${n}`, `--score-${n}`]);
const PALETTE_VAR = { name: 'palette token', re: /var\((--(?:relative|score)[\w-]*)\)/g };
const PALETTE_DECL = { name: 'palette token declared outside globals.css', re: /--(?:relative|score|scale)[\w-]*\s*:/ };
const PALETTE_HOME = 'app/globals.css';

const toPosix = (p: string) => p.split(sep).join('/');

interface GuardScan {
  /** "<rule>: <relative path>", once per file and rule. */
  found: string[];
  /** "<rule>: <relative path>:<line>", for every offending line (the message when `found` is not empty). */
  where: string[];
  walked: { app: number; lib: number };
  usedStyle: Set<number>;
  usedColourLines: Set<number>;
  usedTokenFiles: Set<string>;
}

/** The inline-style, colour-literal and palette-token rules over every guarded file of ui/app and ui/lib. */
function guardScan(uiRoot: string): GuardScan {
  const g: GuardScan = { found: [], where: [], walked: { app: 0, lib: 0 }, usedStyle: new Set(), usedColourLines: new Set(), usedTokenFiles: new Set() };
  const tokenFiles = new Set(COLOUR_TOKEN_FILES.map((e) => e.file));
  const report = (rule: string, rel: string, lineNos: number[]) => {
    if (lineNos.length === 0) return;
    g.found.push(`${rule}: ${rel}`);
    for (const n of lineNos) g.where.push(`${rule}: ${rel}:${n + 1}`);
  };
  for (const sub of ['app', 'lib'] as const) {
    for (const f of files(join(uiRoot, sub), GUARD_RE)) {
      g.walked[sub]++;
      const rel = toPosix(relative(uiRoot, f));
      const text = readFileSync(f, 'utf8');
      const lines = text.split('\n');
      if (SCRIPT_RE.test(f)) {
        const hit = matchedLines(text, INLINE_STYLE.re);
        const excused = excusedLines(rel, lines, hit, INLINE_STYLE_EXCEPTIONS, g.usedStyle);
        report(INLINE_STYLE.name, rel, [...new Set(hit)].filter((i) => !excused.has(i)));
      }
      // In a token-declaring stylesheet a literal may stand inside a custom-property declaration only.
      const isTokenFile = tokenFiles.has(rel);
      const colourHit: number[] = [];
      lines.forEach((line, i) => {
        if (!COLOUR_LITERAL.re.test(line)) return;
        if (isTokenFile && !COLOUR_LITERAL.re.test(line.replace(CUSTOM_PROPERTY_DECL, ''))) g.usedTokenFiles.add(rel);
        else colourHit.push(i);
      });
      const colourExcused = excusedLines(rel, lines, colourHit, COLOUR_LITERAL_LINE_EXCEPTIONS, g.usedColourLines);
      report(COLOUR_LITERAL.name, rel, colourHit.filter((i) => !colourExcused.has(i)));
      report(PALETTE_VAR.name, rel, lines.flatMap((l, i) => ([...l.matchAll(PALETTE_VAR.re)].some((m) => !PALETTE_VARS.includes(m[1])) ? [i] : [])));
      if (rel !== PALETTE_HOME) report(PALETTE_DECL.name, rel, lines.flatMap((l, i) => (PALETTE_DECL.re.test(l) ? [i] : [])));
    }
  }
  return g;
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
  assert.deepEqual(g.found, [], g.where.join('\n'));
});

/** The top-level folders of ui/ that hold source, and the folders that hold none (build output, deps). */
const UI_SOURCE_DIRS = ['app', 'e2e', 'lib', 'scripts'];
const UI_NON_SOURCE_DIRS = new Set([...SKIP_DIRS, 'public']);
const sourceDirs = (uiRoot: string) =>
  readdirSync(uiRoot).filter((n) => statSync(join(uiRoot, n)).isDirectory() && !UI_NON_SOURCE_DIRS.has(n)).sort();

test('hive-wiring-and-guards: ui/ has exactly the top-level source folders the guards expect', () => {
  // The style rules walk app and lib; the use-server rule and the motion guard walk all of ui/. A new
  // top-level folder (ui/components, say) fails here until the guards and the ui-guard-coverage concern
  // are brought to cover it, so no folder of source is left outside the style rules unnoticed.
  assert.deepEqual(sourceDirs(UI), UI_SOURCE_DIRS);
  // Planted: a new top-level folder in a copy of ui/ is seen (and would fail the assertion above).
  const copy = cleanCopy();
  mkdirSync(join(copy, 'components'));
  mkdirSync(join(copy, 'node_modules'));
  assert.deepEqual(sourceDirs(copy), ['app', 'components', 'e2e', 'lib']);
});

test('hive-wiring-and-guards: every written exception has a reason and still matches the tree', () => {
  const g = guardScan(UI);
  for (const e of [...INLINE_STYLE_EXCEPTIONS, ...COLOUR_TOKEN_FILES, ...COLOUR_LITERAL_LINE_EXCEPTIONS]) {
    assert.ok(e.reason.trim().length > 20, `${e.file}: the exception has a reason`);
  }
  // A line entry excuses exactly one line; a stale entry (the line changed or moved away) fails here.
  INLINE_STYLE_EXCEPTIONS.forEach((e, i) => assert.ok(g.usedStyle.has(i), `inline-style exception ${e.file}:${e.line} matches a line of the tree`));
  COLOUR_LITERAL_LINE_EXCEPTIONS.forEach((e, i) => assert.ok(g.usedColourLines.has(i), `colour-literal exception ${e.file}:${e.line} matches a line of the tree`));
  for (const e of COLOUR_TOKEN_FILES) assert.ok(g.usedTokenFiles.has(e.file), `${e.file} still declares a colour token`);
  // Three files in all: globals.css (every token since the pass-1 brand switch), AppGraph's canvas fallbacks
  // and ScreenshotOverlay.css's four overlay lines. (Five at 7567073, before graph.css, ScreenshotOverlay.css
  // and flows.css lost their local token copies to the brand tokens.)
  const excepted = new Set([...COLOUR_TOKEN_FILES.map((e) => e.file), ...COLOUR_LITERAL_LINE_EXCEPTIONS.map((e) => e.file)]);
  assert.equal(excepted.size, 3);
});

test('hive-wiring-and-guards: a planted inline style, colour literal or palette token in a temp copy is reported, with no list edited', () => {
  const plants: [string, string, string][] = [
    ['app/planted-i.tsx', 'export const I = () => <div style={{}} />;', 'inline style'],
    ['app/planted-i2.tsx', 'export const I2 = () => <div style ={{}} />;', 'inline style'],
    ['app/planted-i3.tsx', 'export const I3 = () => <div style= {{}} />;', 'inline style'],
    ['app/planted-i4.tsx', 'export const I4 = () => <div\n  style=\n  {{ top: 0 }}\n/>;', 'inline style'],
    ['lib/planted-i5.ts', 'export const i5 = (el: { style: object }) => { el.style = { top: 0 }; };', 'inline style'],
    ['lib/planted-j.ts', 'export const J = "#ff0000";', 'colour literal'],
    ['lib/planted-j2.ts', 'export const J2 = "#FF0000";', 'colour literal'],
    ['app/planted-k.css', '.k { color: rgb(255 0 0); }', 'colour literal'],
    ['app/planted-k2.css', '.k2 { color: hwb(0 0% 0%); }', 'colour literal'],
    ['app/planted-k3.css', '.k3 { color: color(srgb 1 0 0); }', 'colour literal'],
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
  // Look-alikes that are not violations: a data-style prop, a variable named style, a ten-token
  // reference, an id link.
  const copy3 = cleanCopy();
  writeFileSync(
    join(copy3, 'app', 'lookalikes.tsx'),
    'export const L = ({ s }: { s: string }) => <a href="#main" className="score-1" data-style={s}>x</a>;\n' +
      'export const token = "var(--score-5)";\n' +
      'export function M() { const style = { gap: 1 }; return style; }\n',
  );
  assert.deepEqual(scan(copy3), []);
});

test('hive-wiring-and-guards: a colour literal in an excepted file, outside its allowance, is reported', () => {
  const plants: [string, string][] = [
    // AppGraph.tsx: outside its twelve fallback lines.
    ['app/components/AppGraph.tsx', 'export const planted = "#ff0000";'],
    // AppGraph.tsx: a second copy of an excepted fallback line.
    ['app/components/AppGraph.tsx', 'const again = {\n    ink: v("--ink", "#1e2225"),\n};'],
    // The token stylesheets: a literal in a rule, not in a custom-property declaration.
    ['app/components/graph.css', '.planted { color: #ff0000; }'],
    ['app/globals.css', '.planted { background: rgba(255, 0, 0, 0.5); }'],
    ['app/sets/[setId]/flows/flows.css', '.planted { --ok: #ffffff; border-color: #ff0000; }'],
    ['app/components/ScreenshotOverlay.css', '.planted {\n  color: #ffffff;\n}'],
  ];
  for (const [path, code] of plants) {
    const copy = cleanCopy();
    appendFileSync(join(copy, path), `\n${code}\n`);
    assert.deepEqual(scan(copy), [`colour literal: ${path}`], `${path}: ${code}`);
  }
  // A new token declaration in the token stylesheet is allowed: that is where colours are written.
  const copy = cleanCopy();
  appendFileSync(join(copy, 'app', 'globals.css'), '\n.graph-root { --graph-node-ring: #123456; }\n');
  assert.deepEqual(scan(copy), []);
  // graph.css is no longer a token stylesheet (pass 1: its tokens moved to the brand tokens in globals.css),
  // so the same declaration there is a colour literal.
  const copy2 = cleanCopy();
  appendFileSync(join(copy2, 'app', 'components', 'graph.css'), '\n.graph-root { --graph-node-ring: #123456; }\n');
  assert.deepEqual(scan(copy2), ['colour literal: app/components/graph.css']);
});
