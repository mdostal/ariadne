// The budget guard a motion patch carries (story motion-picks-apply, D-F; docs/motion-offer.md "Applying picks").
// `ariadne motion apply` runs the house motion budget (motionBudget of test/ui-motion-guard.test.ts) on the patch's CSS
// before it writes anything, and copies the same guard into the patch as motion-guard.test.mjs: plain JavaScript a
// person runs with `node --test` in their own repo (no tsx, no package, node: built-ins only).
//
// MOTION_BUDGET_JS is the house guard's text with its TypeScript types taken out (src/motion/guard-copy/motion-budget.js);
// runGuard runs that very file, so what apply checks is what the patch ships. test/motion-guard-copy.test.ts checks that
// it equals test/ui-motion-guard.test.ts, whitespace and comments aside (normalisedGuardText), so the patch's guard and
// the house guard never drift apart. The test file keeps its own copy (dostal-tools reads it by its text).
//
// A named preference is a pick outside the budget that a person chose: its role and date, never a name, and the panel's
// view beside it (people choose, the panel advises). It names the pick's classes (`selector`) and only the findings the
// guard really reports on that pick's own CSS (`allows`), of the rules a preference may excuse (ALLOWABLE_RULES).
// Accessibility is never a preference: reduced motion and a hover outside @media (hover: hover) are never excused, nor
// are the whole-file rules (keyframes, view transitions), which motionBudget never excuses anyway.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { motionBudget } from './guard-copy/motion-budget.js';

/** The guard's JavaScript: BUDGET_PROPS to the end of motionBudget, as the house guard has them (types out). */
export const MOTION_BUDGET_JS: string = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'guard-copy', 'motion-budget.js'), 'utf8');

/** The file name of the guard copy in a patch. */
export const GUARD_COPY_FILE = 'motion-guard.test.mjs';

/** One break of the budget, as motionBudget reports it: a budget.json rule id and "<line>: <what>". */
export interface BudgetFinding {
  rule: string;
  message: string;
}

/** A named preference, the shape of MotionPreference in test/ui-guard-exceptions.ts. */
export interface MotionPreference {
  id: string;
  selector: RegExp;
  allows: RegExp;
  pickedBy: string;
  decided: string;
  panel: string;
  reason: string;
}

/** The rules a named preference may excuse: never reduced-motion or hover-media (accessibility), never a whole-file rule. */
export const ALLOWABLE_RULES: readonly string[] = ['max-duration', 'max-travel', 'scale-range', 'properties', 'no-rotate-skew-3d'];
/** The rules no preference ever excuses: accessibility (reduced-motion, hover-media) and the whole-file rules. */
export const NEVER_ALLOWED_RULES: readonly string[] = ['reduced-motion', 'hover-media', 'no-keyframes', 'no-view-transitions'];
/** An `allows` that matches nothing: a preference that excuses no finding (spec-only trips, a private pick). */
export const ALLOWS_NOTHING = /(?!)/;

/**
 * motionBudget(css, prefs) as the guard copy runs it (the module MOTION_BUDGET_JS is read from): every finding the guard
 * copy would report on `css` with these preferences.
 */
export function runGuard(css: string, prefs: readonly MotionPreference[] = []): BudgetFinding[] {
  return motionBudget(css, prefs);
}

/** A finding's text without its "<line>: " prefix (what a preference's `allows` is matched against). */
export const findingText = (message: string): string => message.replace(/^\d+: /, '');

/**
 * The guard text for the drift test: doc comments and whole-line `//` comments out, every run of whitespace one space,
 * and no space next to punctuation, so a type stripped out (which leaves spaces) and a hand-tidied copy compare equal.
 */
export function normalisedGuardText(s: string): string {
  return s
    .replace(/\/\*\*[\s\S]*?\*\//g, ' ')
    .replace(/^[ \t]*\/\/.*$/gm, ' ')
    .replace(/\s+/g, ' ')
    .replace(/ ?([^\w$ ]) ?/g, '$1')
    .trim();
}

const reEscape = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

/** A preference's selector: any CSS rule prelude that names one of these classes (`.x`, not `.x-more`). */
export function classSelector(classes: readonly string[]): RegExp {
  return classes.length ? new RegExp(classes.map((c) => `\\.${reEscape(c)}(?![\\w-])`).join('|')) : ALLOWS_NOTHING;
}

/** An `allows` that matches exactly these finding texts (none: ALLOWS_NOTHING). */
export function allowsFor(texts: readonly string[]): RegExp {
  const unique = [...new Set(texts)];
  return unique.length ? new RegExp(unique.map(reEscape).join('|')) : ALLOWS_NOTHING;
}

/** Texts of the accessibility and whole-file findings: no preference's `allows` may match one. */
export const NEVER_ALLOWED_TEXTS: readonly string[] = [
  'no @media (prefers-reduced-motion: reduce) block that sets transition: none',
  'a hover that moves (.x:hover) outside @media (hover: hover)',
  'animations and keyframes are not in the budget (transitions only)',
  'view transitions and smooth scrolling are not in the budget',
];

function preferenceText(p: MotionPreference): string {
  return [
    '  {',
    `    id: ${JSON.stringify(p.id)},`,
    `    selector: ${String(p.selector)},`,
    `    allows: ${String(p.allows)},`,
    `    pickedBy: ${JSON.stringify(p.pickedBy)},`,
    `    decided: ${JSON.stringify(p.decided)},`,
    `    panel: ${JSON.stringify(p.panel)},`,
    `    reason: ${JSON.stringify(p.reason)},`,
    '  },',
  ].join('\n');
}

/**
 * The text of motion-guard.test.mjs for a patch whose outside-the-budget picks are `prefs`. Its tests read motion.css
 * and reduced-motion.css from the test file's own folder and check: the patch keeps the budget with the preferences;
 * each preference that excuses anything excuses a finding the patch really has, and says who, when and what the panel
 * thought; no preference excuses an accessibility finding; a finding on another selector is still caught.
 */
export function guardCopyText(prefs: readonly MotionPreference[]): string {
  const list = prefs.length ? `[\n${prefs.map(preferenceText).join('\n')}\n]` : '[]';
  return `// The motion budget guard of this patch, written by \`ariadne motion apply\` (beta). Run it in your repo with plain
// Node: \`node --test motion-guard.test.mjs\` (no package and no dependency: node: built-ins only). It reads motion.css
// and reduced-motion.css from its own folder and runs the house motion budget on them (motionBudget below, the same
// text as Ariadne's own guard). Each pick outside the budget is a named preference in MOTION_PREFERENCES: who picked it
// (a role, never a name), when, the panel's view and the findings it excuses on that pick's own rules. Accessibility is
// never a preference: the reduced-motion rules and the focus twin of a hover are never excused.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const MOTION_PREFERENCES = ${list};

${MOTION_BUDGET_JS.trimEnd()}

const HERE = dirname(fileURLToPath(import.meta.url));
const CSS = ['motion.css', 'reduced-motion.css'].map((f) => readFileSync(join(HERE, f), 'utf8')).join('\\n');
const NOTHING = '(?!)';

test('motion budget: the patch keeps it, with its named preferences', () => {
  assert.deepEqual(motionBudget(CSS), []);
});

test('motion budget: each named preference says who, when and what the panel thought, and excuses a finding the patch has', () => {
  const raw = motionBudget(CSS, []);
  for (const p of MOTION_PREFERENCES) {
    assert.ok(p.pickedBy && /^\\d{4}-\\d{2}-\\d{2}$/.test(p.decided) && p.panel && p.reason, \`\${p.id} says who, when, why and what the panel thought\`);
    if (p.allows.source === NOTHING) continue; // trips that show in the option's spec only, or a private pick: it excuses nothing
    assert.ok(raw.some((f) => p.allows.test(f.message)), \`\${p.id} allows a finding the patch has\`);
  }
});

test('motion budget: accessibility is never a preference', () => {
  const never = ${JSON.stringify(NEVER_ALLOWED_TEXTS)};
  for (const p of MOTION_PREFERENCES) for (const m of never) assert.ok(!p.allows.test(m), \`\${p.id} never excuses "\${m}"\`);
  // A file with no reduced-motion rule fails, whatever the preferences say.
  assert.ok(motionBudget('.motion-guard-probe { transition: opacity 100ms; }').some((f) => f.rule === 'reduced-motion'));
});

test('motion budget: a finding on another selector is still caught', () => {
  const found = motionBudget(\`\${CSS}\\n.motion-guard-probe { transition: transform 400ms ease; }\\n\`);
  assert.ok(found.some((f) => /400ms is over 320 ms/.test(f.message)), found.map((f) => f.message).join(' | ') || 'nothing');
});
`;
}
