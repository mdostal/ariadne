// hive-wiring-and-guards: "nothing animates beyond the progress bar" (a locked decision of the plan
// ui-quality-passes) as a source guard. The guard walks every script, stylesheet and markup file under
// ui/ (outside build output and test reports) and fails on the story's five patterns: a CSS transition,
// an animation other than the progress bar's `.job-bar .sweep` (ui/app/globals.css),
// `scroll-behavior: smooth`, `behavior: "smooth"` and `.animate(`. After review it also fails on the
// other ways to animate: SVG (SMIL) animation elements, view transitions, Cytoscape animations, and the
// other spellings of the two properties (quoted keys, vendor prefixes, style assignments, any case).
// Instant state changes (hover, pressed, selected) are not motion
// and are not this guard's business; React's useTransition and startTransition animate nothing and do
// not match. The allowance is written in test/ui-guard-exceptions.ts with its reason.
// Spec: .pHive/epics/ui-quality-passes/specs/hive-wiring-and-guards.feature
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { excusedLines, matchedLines, MOTION_EXCEPTIONS } from './ui-guard-exceptions.ts';

const UI = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'ui');
const SKIP_DIRS = new Set(['node_modules', '.next', 'test-results', 'playwright-report']);
/** Scripts, stylesheets and markup: where motion can be written. */
const MOTION_FILE_RE = /\.(ts|tsx|js|jsx|mjs|cjs|css|scss|sass|less|svg|html)$/;

/** A property name in a stylesheet or a style string, with an optional vendor prefix, in any case. */
const cssProperty = (name: string) => new RegExp(`(?<![\\w$.-])(?:-[a-z]+-)?${name}(?:-[a-z]+)*\\s*:`, 'i');
/** The same property in a style object (`transitionDuration:`, `WebkitTransition:`). */
const camelKey = (name: string) => {
  const cap = name[0].toUpperCase() + name.slice(1);
  return new RegExp(`(?<![\\w$.])(?:Webkit|Moz|ms|O)?(?:${name}|${cap})(?:[A-Z]\\w*)?\\s*:`);
};
/** The property as a quoted key, a style["…"] index or a setProperty("…", …) argument. */
const quoted = (name: string) => {
  const cap = name[0].toUpperCase() + name.slice(1);
  return new RegExp(`["'\`](?:-[a-z]+-)?(?:Webkit|Moz|ms|O)?(?:${name}|${cap})(?:-[a-z-]+|[A-Z]\\w*)?["'\`]\\s*[:\\],]`);
};
/** The property set on an element's style (`el.style.transition = …`). */
const styleAssign = (name: string) => {
  const cap = name[0].toUpperCase() + name.slice(1);
  return new RegExp(`\\.style\\.(?:Webkit|Moz|ms|O)?(?:${name}|${cap})\\w*\\s*=(?!=)`);
};

/**
 * The motion patterns, as they appear in source. `transition` and `animation` match as a property (see
 * the helpers above), never as part of an identifier, so useTransition, startTransition, a `.transition`
 * class and Playwright's `animations: "disabled"` do not match. Each rule runs over the whole text of a
 * file (an SVG element may span lines) and reports the line where the match starts.
 */
const MOTION_RULES: { name: string; res: RegExp[] }[] = [
  { name: 'transition', res: [cssProperty('transition'), camelKey('transition'), quoted('transition'), styleAssign('transition')] },
  {
    name: 'animation',
    res: [cssProperty('animation'), camelKey('animation'), quoted('animation'), styleAssign('animation'), /@(?:-[a-z]+-)?keyframes\b/i],
  },
  { name: 'scroll-behavior: smooth', res: [/scroll-?behavior["'`]?\s*\]?\s*[:=,]\s*["'`]?smooth/i] },
  { name: 'behavior: "smooth"', res: [/(?<![\w-])behavior["'`]?\s*:\s*["'`]smooth/] },
  { name: '.animate(', res: [/\.animate\s*\(/] },
  // Cytoscape: cy.animation(…) and a layout's or a call's `animate: true` (or "end"); cy.animate( is above.
  { name: 'cytoscape animation', res: [/\.animation\s*\(/, /(?<![\w$.-])["'`]?animate["'`]?\s*:\s*(?:true\b|["'`]end["'`])/] },
  // SVG (SMIL): <animate>, <animateTransform>, <animateMotion>, <animateColor>, and <set attributeName=…>
  // (a <set> without attributeName animates nothing, and "/sets/<set>/…" in a comment is a path).
  { name: 'SVG animation', res: [/<animate(?:Transform|Motion|Color)?(?=[\s/>])/, /<set\b[^<>]*?\battributeName\b/] },
  {
    name: 'view transition',
    res: [
      /@view-transition\b|::view-transition|(?<![\w-])view-transition-(?:name|class)\s*:/i,
      /\bviewTransition(?:Name|Class)\s*:/,
      /\bstartViewTransition\s*\(/,
      /<(?:unstable_)?ViewTransition\b/,
      /["'`]?\bviewTransition["'`]?\s*:\s*true\b/,
    ],
  },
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

interface MotionScan { found: string[]; where: string[]; walked: number; used: Set<number> }

/**
 * Every motion pattern under `uiRoot`, as "<rule>: <relative path>" (once per file and rule), and as
 * "<rule>: <relative path>:<line>" in `where`. An excepted line excuses one line with exactly its text,
 * for every rule.
 */
function motionScan(uiRoot: string): MotionScan {
  const s: MotionScan = { found: [], where: [], walked: 0, used: new Set() };
  for (const f of files(uiRoot)) {
    s.walked++;
    const rel = toPosix(relative(uiRoot, f));
    const text = readFileSync(f, 'utf8');
    const lines = text.split('\n');
    const hits = MOTION_RULES.map((r) => [...new Set(r.res.flatMap((re) => matchedLines(text, re)))]);
    const excused = excusedLines(rel, lines, hits.flat(), MOTION_EXCEPTIONS, s.used);
    MOTION_RULES.forEach((r, k) => {
      const bad = hits[k].filter((i) => !excused.has(i)).sort((x, y) => x - y);
      if (bad.length === 0) return;
      s.found.push(`${r.name}: ${rel}`);
      for (const i of bad) s.where.push(`${r.name}: ${rel}:${i + 1}`);
    });
  }
  return s;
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
  assert.deepEqual(g.found, [], g.where.join('\n'));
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
    // Review fixes: the other kinds of motion and the other spellings.
    ['app/planted-svg-animate.tsx', 'export const A = () => <svg><rect><animate attributeName="x" to="10" dur="1s" /></rect></svg>;\n', 'SVG animation'],
    ['app/planted-svg-transform.tsx', 'export const B = () => (\n  <svg><g><animateTransform\n    attributeName="transform" type="rotate" dur="1s" /></g></svg>\n);\n', 'SVG animation'],
    ['app/planted-svg-motion.svg', '<svg xmlns="http://www.w3.org/2000/svg"><circle r="2"><animateMotion path="M0 0 L9 9" dur="2s"/></circle></svg>\n', 'SVG animation'],
    ['app/planted-svg-set.tsx', 'export const C = () => <svg><rect><set\n  attributeName="fill" to="red" begin="1s" /></rect></svg>;\n', 'SVG animation'],
    ['app/planted-view-transition.css', '@view-transition { navigation: auto; }\n', 'view transition'],
    ['app/planted-view-transition-name.css', '.vt { view-transition-name: hero; }\n', 'view transition'],
    ['lib/planted-start-view-transition.ts', 'export const v = (f: () => void) => document.startViewTransition(f);\n', 'view transition'],
    ['app/planted-view-transition.tsx', 'import { unstable_ViewTransition as ViewTransition } from "react";\nexport const V = () => <ViewTransition><i /></ViewTransition>;\n', 'view transition'],
    ['next.config.mjs', 'export default { output: "standalone", experimental: { viewTransition: true } };\n', 'view transition'],
    ['lib/planted-quoted-key.ts', 'export const q = { "transition": "opacity 1s" };\n', 'transition'],
    ['lib/planted-webkit.ts', 'export const w = { WebkitTransition: "opacity 1s" };\n', 'transition'],
    ['lib/planted-style-index.ts', 'export const i = (el: HTMLElement) => { el.style["transition"] = "opacity 1s"; };\n', 'transition'],
    ['lib/planted-set-property.ts', 'export const p = (el: HTMLElement) => el.style.setProperty("animation-duration", "1s");\n', 'animation'],
    ['lib/planted-scroll-assign.ts', 'export const sa = (el: HTMLElement) => { el.style.scrollBehavior = "smooth"; };\n', 'scroll-behavior: smooth'],
    ['lib/planted-scroll-index.ts', 'export const si = (el: HTMLElement) => { el.style["scrollBehavior"] = "smooth"; };\n', 'scroll-behavior: smooth'],
    ['app/planted-upper.css', '.u { TRANSITION: opacity 1s; }\n', 'transition'],
    ['app/planted-upper-animation.css', '.u { Animation-Name: spin; }\n', 'animation'],
    ['lib/planted-cy-animation.js', 'export const ca = (cy) => cy.animation({ zoom: 2 }).play();\n', 'cytoscape animation'],
    ['lib/planted-cy-layout.ts', 'export const layout = { name: "elk", animate: true };\n', 'cytoscape animation'],
    ['lib/planted-cy-animate.js', 'export const cz = (cy) => cy.animate({ zoom: 2 });\n', '.animate('],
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
      'export const layout = { name: "elk", animate: false };\n' +
      'export const path = "/sets/<set>/flows/<flow id>"; // and /sets/<set A>\n' +
      'export const transitions = [{ from: 1, to: 2 }];\n' +
      '// no transition and no animation here: state changes are instant.\n',
  );
  writeFileSync(join(copy, 'app', 'lookalikes.css'), '@media (prefers-reduced-motion: reduce) { .z { color: var(--ink); } }\n.transition-free:hover { color: var(--ink); }\n');
  assert.deepEqual(scan(copy), []);
});
