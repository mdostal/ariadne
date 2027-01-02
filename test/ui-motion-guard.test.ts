// hive-wiring-and-guards, then the motion budget (2026-12-19): motion in the review UI lives in one file,
// ui/app/motion.css, and stays within a budget; nothing else animates beyond the progress bar. Until
// 2026-12-19 the rule was "nothing animates beyond the progress bar" (a locked decision of the plan
// ui-quality-passes); the owner replaced it with this budget after the 30-persona motion panel. The
// first half below is that guard as it was, minus the motion file; the second half is the budget. The guard walks every script, stylesheet and markup file under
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
import { excusedLines, matchedLines, MOTION_EXCEPTIONS, MOTION_FILE, MOTION_PREFERENCES, type MotionPreference } from './ui-guard-exceptions.ts';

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
/**
 * The property as a quoted key, a style["…"] index or a setProperty("…", …) argument. A kebab suffix must be
 * one of the property's CSS longhands, so a check id such as "transition-all" (ui/lib/overlay-layers.ts) is
 * not a property.
 */
const quoted = (name: string, longhands: readonly string[]) => {
  const cap = name[0].toUpperCase() + name.slice(1);
  return new RegExp(`["'\`](?:-[a-z]+-)?(?:Webkit|Moz|ms|O)?(?:${name}|${cap})(?:-(?:${longhands.join('|')})|[A-Z]\\w*)?["'\`]\\s*[:\\],]`);
};
const TRANSITION_LONGHANDS = ['property', 'duration', 'timing-function', 'delay', 'behavior'];
const ANIMATION_LONGHANDS = [
  'name', 'duration', 'timing-function', 'delay', 'iteration-count', 'direction', 'fill-mode', 'play-state',
  'composition', 'timeline', 'range-start', 'range-end', 'range',
];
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
  { name: 'transition', res: [cssProperty('transition'), camelKey('transition'), quoted('transition', TRANSITION_LONGHANDS), styleAssign('transition')] },
  {
    name: 'animation',
    res: [cssProperty('animation'), camelKey('animation'), quoted('animation', ANIMATION_LONGHANDS), styleAssign('animation'), /@(?:-[a-z]+-)?keyframes\b/i],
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
    if (rel === MOTION_FILE.file) continue; // checked by the budget below, not excused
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

test('motion budget: nothing under ui/ animates outside app/motion.css beyond the progress bar', (t) => {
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
    ['lib/planted-quoted-longhand.ts', 'export const ql = { "transition-timing-function": "ease-in" };\n', 'transition'],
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
      'export const marks = { "transition-all": 3, "animation-free": 4 }; // check ids, not properties\n' +
      '// no transition and no animation here: state changes are instant.\n',
  );
  writeFileSync(join(copy, 'app', 'lookalikes.css'), '@media (prefers-reduced-motion: reduce) { .z { color: var(--ink); } }\n.transition-free:hover { color: var(--ink); }\n');
  assert.deepEqual(scan(copy), []);
});

// ---------- the motion budget of app/motion.css ----------

// The limits and rule ids below are dostal-tools' motion-kit/budget.json (D24): test/motion-catalogue.test.ts
// checks that they are equal. dostal-tools' motion-kit/test/catalogue.test.mjs also reads the three limit
// lines below and the scale test in motionBudget by their text, so keep that text as it is.

/** Properties a transition in the motion file may move. */
export const BUDGET_PROPS = new Set(['transform', 'opacity', 'color', 'background-color', 'border-color', 'box-shadow', 'outline-color', 'background-size', 'none']);
export const MAX_MS = 320;
export const MAX_TRAVEL_PX = 4;

/** The rule ids a finding of motionBudget carries: the ids of budget.json's rules, in its order. */
export const BUDGET_RULES = [
  'max-duration', 'max-travel', 'scale-range', 'properties', 'no-keyframes', 'no-view-transitions', 'no-rotate-skew-3d',
  'hover-media', 'reduced-motion',
] as const;
export type BudgetRule = (typeof BUDGET_RULES)[number];
/** One break of the budget: its budget.json rule id and its message, "<line>: <what>". */
export interface BudgetFinding { rule: BudgetRule; message: string }

interface CssRule { prelude: string; body: string; context: string[]; line: number }

/** The style rules of a stylesheet with the at-rules around each (a small parser: comments out, braces counted). */
function cssRules(css: string): CssRule[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
  const out: CssRule[] = [];
  const stack: { prelude: string; start: number }[] = [];
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '{') {
      stack.push({ prelude: text.slice(from, i).trim(), start: i + 1 });
      from = i + 1;
    } else if (c === '}') {
      const open = stack.pop();
      if (!open) continue;
      if (!open.prelude.startsWith('@')) {
        out.push({ prelude: open.prelude, body: text.slice(open.start, i), context: stack.map((s) => s.prelude), line: text.slice(0, open.start).split('\n').length });
      }
      from = i + 1;
    }
  }
  return out;
}

const decls = (body: string) => body.split(';').map((d) => d.trim()).filter(Boolean).map((d) => {
  const k = d.indexOf(':');
  return { prop: d.slice(0, k).trim().toLowerCase(), value: d.slice(k + 1).trim() };
});
const toMs = (v: string) => (v.endsWith('ms') ? parseFloat(v) : parseFloat(v) * 1000);

/**
 * Every way the motion file breaks the budget, as { rule, message }: `rule` is the budget.json rule id and
 * `message` is "<line>: <what>". Empty when it keeps it. A finding in a CSS rule that a preference names, of
 * a kind it allows (matched against the message text, never the rule id), is the owner's pick, not a break.
 * The three whole-file findings (keyframes, view transitions, no reduced-motion block) are never excused.
 */
export function motionBudget(css: string, prefs: readonly MotionPreference[] = MOTION_PREFERENCES): BudgetFinding[] {
  const bad: BudgetFinding[] = [];
  let cssRule: CssRule | null = null;
  const push = (rule: BudgetRule, message: string) => {
    const what = message.replace(/^\d+: /, '');
    if (cssRule && prefs.some((p) => p.selector.test(cssRule!.prelude) && p.allows.test(what))) return;
    bad.push({ rule, message });
  };
  if (/@(?:-[a-z]+-)?keyframes\b|(?<![\w-])animation(?:-[a-z-]+)?\s*:/i.test(css)) bad.push({ rule: 'no-keyframes', message: '0: animations and keyframes are not in the budget (transitions only)' });
  if (/view-transition|scroll-behavior\s*:\s*smooth/i.test(css)) bad.push({ rule: 'no-view-transitions', message: '0: view transitions and smooth scrolling are not in the budget' });
  const rules = cssRules(css);
  let reducedOff = false;
  for (const r of rules) {
    cssRule = r;
    const inHover = r.context.some((c) => /^@media[^{]*\(\s*hover\s*:\s*hover\s*\)/i.test(c));
    const inReduce = r.context.some((c) => /prefers-reduced-motion\s*:\s*reduce/i.test(c));
    for (const { prop, value } of decls(r.body)) {
      if (prop === 'transition' || prop === 'transition-property' || prop === 'transition-duration') {
        if (inReduce && /^none$/i.test(value)) reducedOff = true;
        for (const part of value.split(/,(?![^(]*\))/)) {
          const words = part.trim().split(/\s+/);
          if (prop !== 'transition-duration') {
            const name = words.find((w) => /^[a-z-]+$/i.test(w) && !/^(?:ease|ease-in|ease-out|ease-in-out|linear|step-start|step-end)$/i.test(w));
            if (name && !BUDGET_PROPS.has(name.toLowerCase())) push('properties', `${r.line}: transition of "${name}" (only ${[...BUDGET_PROPS].filter((p) => p !== 'none').join(', ')})`);
          }
          for (const d of part.match(/(?<![\w.(-])\d*\.?\d+m?s\b/g) ?? []) if (toMs(d) > MAX_MS) push('max-duration', `${r.line}: ${d} is over ${MAX_MS} ms`);
        }
      }
      if (prop === 'transform' && !/^none$/i.test(value)) {
        for (const m of value.matchAll(/translate[XY]?\(([^)]*)\)/gi)) for (const n of m[1].split(',')) {
          const px = parseFloat(n);
          if (!/px\s*$/.test(n.trim()) && px !== 0) push('max-travel', `${r.line}: ${m[0]} travels in a unit other than px`);
          else if (Math.abs(px) > MAX_TRAVEL_PX) push('max-travel', `${r.line}: ${m[0]} travels over ${MAX_TRAVEL_PX} px`);
        }
        for (const m of value.matchAll(/scale\(([^)]*)\)/gi)) for (const n of m[1].split(',')) {
          const k = parseFloat(n);
          if (k < 0.95 || k > 1.05) push('scale-range', `${r.line}: ${m[0]} is outside 0.95-1.05`);
        }
        for (const m of value.matchAll(/scale([XY])\(([^)]*)\)/gi)) {
          const k = parseFloat(m[2]);
          if (k !== 0 && k !== 1) push('scale-range', `${r.line}: ${m[0]} (a line draws from scale${m[1]}(0) to scale${m[1]}(1); nothing else scales on one axis)`);
        }
        if (/\brotate|skew|perspective|matrix/i.test(value)) push('no-rotate-skew-3d', `${r.line}: ${value} (no rotation, skew or 3D)`);
        if (/:hover/.test(r.prelude) && !inHover && !inReduce) push('hover-media', `${r.line}: a hover that moves (${r.prelude}) outside @media (hover: hover)`);
      }
    }
  }
  if (!reducedOff) bad.push({ rule: 'reduced-motion', message: '0: no @media (prefers-reduced-motion: reduce) block that sets transition: none' });
  return bad;
}

test('motion budget: app/motion.css exists, is loaded by the layout, and keeps the budget', () => {
  const css = readFileSync(join(UI, MOTION_FILE.file), 'utf8');
  assert.deepEqual(motionBudget(css), []);
  assert.match(readFileSync(join(UI, 'app', 'layout.tsx'), 'utf8'), /import "\.\/motion\.css";/);
  assert.ok(MOTION_FILE.reason.length > 20);
});

test('motion budget: the owner\'s picks are allowed by name, each one used, and nothing else rides on them', () => {
  const css = readFileSync(join(UI, MOTION_FILE.file), 'utf8');
  // Without the preferences the picks are breaks of the budget: every preference allows something real.
  const raw = motionBudget(css, []);
  for (const p of MOTION_PREFERENCES) {
    assert.ok(raw.some((f) => p.allows.test(f.message)), `${p.id} allows a finding the file has`);
    assert.ok(p.reason.length > 20 && p.panel.length > 20 && /^\d{4}-\d{2}-\d{2}$/.test(p.decided) && p.pickedBy, `${p.id} says who, when, why and what the panel thought`);
  }
  assert.deepEqual(motionBudget(css), []);
  // The same finding on another selector, and another finding on a named selector, are still caught.
  const plants: [string, RegExp][] = [
    ['\n@media (hover: hover) { .tab:hover { transition: transform 380ms ease-out; } }\n', /380ms is over 320 ms/],
    ['\n.row img { transition: object-position 2.2s ease-in-out; }\n', /transition of "object-position"/],
    ['\n@media (hover: hover) { .btn-solid:hover:not([aria-disabled="true"]) { transform: translateY(-8px); } }\n', /travels over 4 px/],
    ['\n@media (hover: hover) { .btn-solid:hover:not([aria-disabled="true"]) { transform: rotate(2deg); } }\n', /no rotation/],
  ];
  for (const [add, want] of plants) {
    const found = motionBudget(css + add);
    assert.ok(found.some((f) => want.test(f.message)), `${add.trim()} -> ${found.map((f) => f.message).join(' | ') || 'nothing'}`);
  }
});

test('motion budget: each way to break it, planted in a copy of the motion file, is caught', () => {
  const base = readFileSync(join(UI, MOTION_FILE.file), 'utf8');
  const plants: [string, RegExp][] = [
    ['\n.x { transition: width 200ms ease-out; }\n', /transition of "width"/],
    ['\n.x { transition: opacity 600ms ease-out; }\n', /600ms is over 320 ms/],
    ['\n.x { transition: transform 0.5s; }\n', /0\.5s is over 320 ms/],
    ['\n@media (hover: hover) { .x:hover { transform: translateY(-12px); } }\n', /travels over 4 px/],
    ['\n@media (hover: hover) { .x:hover { transform: scale(1.2); } }\n', /outside 0\.95-1\.05/],
    ['\n@media (hover: hover) { .x:hover { transform: rotate(3deg); } }\n', /no rotation/],
    ['\n.x:hover { transform: translateY(-2px); }\n', /outside @media \(hover: hover\)/],
    ['\n@keyframes bob { to { opacity: 0.5; } }\n', /animations and keyframes/],
    ['\n.x { animation: bob 1s; }\n', /animations and keyframes/],
    ['\n.x { view-transition-name: hero; }\n', /view transitions/],
  ];
  for (const [add, want] of plants) {
    const found = motionBudget(base + add);
    assert.ok(found.some((f) => want.test(f.message)), `${add.trim()} -> ${found.map((f) => f.message).join(' | ') || 'nothing'}`);
  }
  // Without its reduced-motion block the file breaks the budget.
  const noReduce = base.replace(/@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\n\}\n?/, '');
  assert.notEqual(noReduce, base);
  assert.ok(motionBudget(noReduce).some((f) => /prefers-reduced-motion/.test(f.message)));
  // Motion written anywhere else under ui/ is still caught by the guard above.
  const copy = cleanCopy();
  writeFileSync(join(copy, 'app', 'planted-elsewhere.css'), '.y { transition: opacity 100ms; }\n');
  assert.deepEqual(scan(copy), ['transition: app/planted-elsewhere.css']);
});
