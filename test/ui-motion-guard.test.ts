// hive-wiring-and-guards: "nothing animates beyond the progress bar" (a locked decision of the plan
// ui-quality-passes) as a source guard. The guard walks every script and stylesheet under ui/ (outside
// build output and test reports) and fails on five patterns: a CSS transition, an animation other than
// the progress bar's `.job-bar .sweep` (ui/app/globals.css), `scroll-behavior: smooth`,
// `behavior: "smooth"` and `.animate(`. Instant state changes (hover, pressed, selected) are not motion
// and are not this guard's business; React's useTransition and startTransition animate nothing and do
// not match. The allowance is written in test/ui-guard-exceptions.ts with its reason.
// Spec: .pHive/epics/ui-quality-passes/specs/hive-wiring-and-guards.feature
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MOTION_EXCEPTIONS } from './ui-guard-exceptions.ts';

const UI = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'ui');
const SKIP_DIRS = new Set(['node_modules', '.next', 'test-results', 'playwright-report']);
/** Scripts and stylesheets: where motion can be written. */
const MOTION_FILE_RE = /\.(ts|tsx|js|jsx|mjs|cjs|css)$/;

/**
 * The five patterns, as they appear in source. `transition` and `animation` match as a property: in a
 * stylesheet or a style string (`transition: …`, `transition-duration: …`, `-webkit-animation: …`), in a
 * style object (`transition: "…"`, `transitionDuration: "…"`), or set on an element's style. The name is
 * not matched after a letter, `$` or `.`, so useTransition, startTransition and a `.transition` class
 * selector do not match.
 */
const MOTION_RULES: { name: string; re: RegExp }[] = [
  {
    name: 'transition',
    re: /(?<![\w$.])transition(?:-[a-z-]+|[A-Z]\w*)?\s*:|\.style\.transition\w*\s*=(?!=)|setProperty\(\s*["'`](?:-\w+-)?transition/,
  },
  {
    name: 'animation',
    re: /(?<![\w$.])animation(?:-[a-z-]+|[A-Z]\w*)?\s*:|@(?:-\w+-)?keyframes\b|\.style\.animation\w*\s*=(?!=)|setProperty\(\s*["'`](?:-\w+-)?animation/,
  },
  { name: 'scroll-behavior: smooth', re: /scroll-?behavior\s*:\s*["'`]?smooth/i },
  { name: 'behavior: "smooth"', re: /(?<![\w-])behavior\s*:\s*["'`]smooth["'`]/ },
  { name: '.animate(', re: /\.animate\s*\(/ },
];

function files(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...files(p));
    else if (MOTION_FILE_RE.test(name)) out.push(p);
  }
  return out;
}

const toPosix = (p: string) => p.split(sep).join('/');

interface MotionScan { found: string[]; walked: number; used: Set<number> }

/**
 * Every motion pattern under `uiRoot`, as "<rule>: <relative path>" (once per file and rule). An
 * excepted line excuses one line with exactly its text, for every rule.
 */
function motionScan(uiRoot: string): MotionScan {
  const found: string[] = [];
  const used = new Set<number>();
  const all = files(uiRoot);
  for (const f of all) {
    const rel = toPosix(relative(uiRoot, f));
    const hits = new Set<string>();
    for (const line of readFileSync(f, 'utf8').split('\n')) {
      const rules = MOTION_RULES.filter((r) => r.re.test(line));
      if (rules.length === 0) continue;
      const i = MOTION_EXCEPTIONS.findIndex((e, k) => !used.has(k) && e.file === rel && e.text === line.trim());
      if (i >= 0) used.add(i);
      else for (const r of rules) hits.add(r.name);
    }
    for (const r of MOTION_RULES) if (hits.has(r.name)) found.push(`${r.name}: ${rel}`);
  }
  return { found, walked: all.length, used };
}

const scan = (uiRoot: string) => motionScan(uiRoot).found;

const made: string[] = [];
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

/** A copy of ui/ without build output, dependencies or test reports. */
function cleanCopy(): string {
  const copy = mkdtempSync(join(tmpdir(), 'ariadne-ui-motion-'));
  made.push(copy);
  cpSync(UI, copy, { recursive: true, filter: (src) => !SKIP_DIRS.has(basename(src)) });
  return copy;
}

test('hive-wiring-and-guards: nothing under ui/ animates beyond the progress bar', (t) => {
  const g = motionScan(UI);
  assert.ok(g.walked > 0, 'the walk sees ui/');
  for (const part of ['app/globals.css', 'proxy.ts', 'playwright.config.ts']) {
    assert.ok(files(UI).some((f) => toPosix(relative(UI, f)) === part), `the walk sees ui/${part}`);
  }
  assert.ok(files(UI).some((f) => toPosix(relative(UI, f)).startsWith('e2e/')), 'the walk sees ui/e2e');
  t.diagnostic(`motion guard walked ${g.walked} files under ui/`);
  assert.deepEqual(g.found, []);
  // The allowance is the sweep and nothing else: each written line still matches, and has a reason.
  MOTION_EXCEPTIONS.forEach((e, i) => {
    assert.equal(e.file, 'app/globals.css');
    assert.match(e.text, /\.job-bar \.sweep|@keyframes job-sweep/);
    assert.ok(e.reason.trim().length > 20, `${e.file}:${e.line} has a reason`);
    assert.ok(g.used.has(i), `motion exception ${e.file}:${e.line} matches a line of the tree`);
  });
});

test('hive-wiring-and-guards: each motion pattern planted in a temp copy of ui/ is caught and named with its file', () => {
  const plants: [string, string, string][] = [
    ['app/planted-transition.css', '.x { transition: opacity 0.2s; }\n', 'transition'],
    ['app/planted-animation.css', '.y { animation: spin 1s linear infinite; }\n', 'animation'],
    ['app/planted-scroll.css', 'html { scroll-behavior: smooth; }\n', 'scroll-behavior: smooth'],
    ['lib/planted-smooth.ts', 'export const s = (el: Element) => el.scrollIntoView({ behavior: "smooth" });\n', 'behavior: "smooth"'],
    ['lib/planted-animate.ts', 'export const a = (el: Element) => el.animate([{ opacity: 0 }, { opacity: 1 }], 200);\n', '.animate('],
    // The same patterns in their other spellings.
    ['app/planted-transition-object.tsx', 'export const T = () => <i className={String({ transitionDuration: "200ms" })} />;\n', 'transition'],
    ['app/planted-transition-string.ts', 'export const css = "a { transition-property: color }";\n', 'transition'],
    ['lib/planted-transition-assign.ts', 'export const t = (el: HTMLElement) => { el.style.transition = "opacity 1s"; };\n', 'transition'],
    ['app/planted-vendor.css', '.v { -webkit-animation: spin 1s; }\n', 'animation'],
    ['app/planted-keyframes.css', '@keyframes fade { from { opacity: 0; } }\n', 'animation'],
    ['e2e/planted-scroll-to.ts', 'export const s = () => window.scrollTo({ top: 0, behavior: \'smooth\' });\n', 'behavior: "smooth"'],
    ['lib/planted-scroll-object.ts', 'export const o = { scrollBehavior: "smooth" };\n', 'scroll-behavior: smooth'],
  ];
  for (const [path, code, rule] of plants) {
    const copy = cleanCopy();
    assert.deepEqual(scan(copy), [], 'the copy starts clean');
    writeFileSync(join(copy, path), code);
    assert.deepEqual(scan(copy), [`${rule}: ${path}`], path);
  }
  // A second animation in globals.css itself: the allowance is the sweep's lines, not the file.
  const copy = cleanCopy();
  appendFileSync(join(copy, 'app', 'globals.css'), '\n.job-bar .other { animation: job-sweep 1.6s linear infinite; }\n');
  assert.deepEqual(scan(copy), ['animation: app/globals.css']);
  // A second copy of the excepted sweep line is a second animation too.
  const copy2 = cleanCopy();
  appendFileSync(join(copy2, 'app', 'globals.css'), `\n${MOTION_EXCEPTIONS[0].text}\n`);
  assert.deepEqual(scan(copy2), ['animation: app/globals.css']);
});

test('hive-wiring-and-guards: React transitions, reduced-motion queries and disabled screenshot animations are not motion', () => {
  const copy = cleanCopy();
  writeFileSync(
    join(copy, 'app', 'lookalikes.tsx'),
    'import { useTransition, startTransition } from "react";\n' +
      'export function L() { const [pending, start] = useTransition(); startTransition(() => {}); return pending ? null : <i />; }\n' +
      'export const shot = { animations: "disabled" as const, reducedMotion: "reduce" };\n' +
      '// no transition and no animation here: state changes are instant.\n',
  );
  writeFileSync(join(copy, 'app', 'lookalikes.css'), '@media (prefers-reduced-motion: reduce) { .z { color: var(--ink); } }\n.transition-free:hover { color: var(--ink); }\n');
  assert.deepEqual(scan(copy), []);
});
