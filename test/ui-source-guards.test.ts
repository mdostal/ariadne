// SEC MOD-1 / MOD-3: source guards over the UI. ui/app and ui/lib may not use
// dangerouslySetInnerHTML, assign innerHTML or outerHTML, call eval or use the Function
// constructor; nothing under ui/ (outside node_modules, .next and test output) may carry a
// 'use server' directive (no Server Actions: writes are fetch() calls to route handlers).
// Spec: .pHive/epics/ui-complexity-scoring/specs/ui-scaffold-guards.feature
//
// The forbidden names are assembled from pieces (EVAL, FN, DSIH below) so that this file does not
// itself contain the constructs it forbids.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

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

function files(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...files(p));
    else if (SOURCE_RE.test(name)) out.push(p);
  }
  return out;
}

/** Every violation under `uiRoot`, as "<rule>: <relative path>". */
function scan(uiRoot: string): string[] {
  const found: string[] = [];
  for (const sub of ['app', 'lib']) {
    for (const f of files(join(uiRoot, sub))) {
      const text = readFileSync(f, 'utf8');
      for (const rule of DOM_RULES) if (rule.re.test(text)) found.push(`${rule.name}: ${relative(uiRoot, f)}`);
    }
  }
  for (const f of files(uiRoot)) {
    if (USE_SERVER.re.test(readFileSync(f, 'utf8'))) found.push(`${USE_SERVER.name}: ${relative(uiRoot, f)}`);
  }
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
