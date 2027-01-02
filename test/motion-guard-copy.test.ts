// Story motion-picks-apply (D-F): the guard copy a motion patch carries. The @node scenario AC3.8 of
// .pHive/epics/motion-grading/specs/motion-picks-apply.feature: MOTION_BUDGET_JS (src/motion/guard-copy/motion-budget.js)
// is the house guard's motionBudget (test/ui-motion-guard.test.ts) word for word, types out, and its limits are the
// pinned budget.json's. The generated-module parse checks (AC1.4, AC1.5) are in test/motion-apply.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MOTION_BUDGET_JS, normalisedGuardText, runGuard } from '../src/motion/guard-copy.ts';
import { BUDGET_RULES, MAX_MS, MAX_TRAVEL_PX } from '../src/motion/guard-copy/motion-budget.js';
import { MOTION_FIXTURE } from './helpers/motion-catalogue-home.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const GUARD = join(REPO, 'test', 'ui-motion-guard.test.ts');

/** The house guard's region, BUDGET_PROPS to the end of motionBudget, as TypeScript. */
function houseRegion(text = readFileSync(GUARD, 'utf8')): string {
  const from = text.indexOf('export const BUDGET_PROPS');
  const fn = text.indexOf('export function motionBudget');
  assert.ok(from >= 0 && fn > from, 'the house guard has BUDGET_PROPS and motionBudget');
  const end = text.indexOf('\n}\n', fn);
  assert.ok(end > fn);
  return text.slice(from, end + 2);
}

const asJs = (ts: string) => normalisedGuardText(stripTypeScriptTypes(ts, { mode: 'strip' }));

test("AC3.8 The guard copy's motionBudget is the house guard's, word for word", () => {
  const region = houseRegion();
  assert.equal(normalisedGuardText(MOTION_BUDGET_JS), asJs(region));
  // The list in the copy is named MOTION_PREFERENCES, so motionBudget's default argument is the same name.
  assert.match(region, /prefs: readonly MotionPreference\[\] = MOTION_PREFERENCES\)/);
  assert.match(MOTION_BUDGET_JS, /prefs = MOTION_PREFERENCES\)/);
  // The drift test is not vacuous: one changed limit fails it.
  const drifted = region.replace('export const MAX_MS = 320;', 'export const MAX_MS = 321;');
  assert.notEqual(drifted, region);
  assert.notEqual(normalisedGuardText(MOTION_BUDGET_JS), asJs(drifted));
});

test('AC3.8 The copy\'s limits equal budget.json in the pinned catalogue', () => {
  const budget = JSON.parse(readFileSync(MOTION_FIXTURE.budget, 'utf8')) as { rules: { id: string; limit: Record<string, unknown> }[] };
  const limit = (id: string) => budget.rules.find((r) => r.id === id)!.limit;
  assert.equal(MAX_MS, limit('max-duration').maxMs);
  assert.equal(MAX_MS, 320);
  assert.equal(MAX_TRAVEL_PX, limit('max-travel').maxPx);
  assert.equal(MAX_TRAVEL_PX, 4);
  assert.equal(limit('scale-range').min, 0.95);
  assert.equal(limit('scale-range').max, 1.05);
  assert.match(MOTION_BUDGET_JS, /k < 0\.95 \|\| k > 1\.05/);
  assert.deepEqual(BUDGET_RULES, budget.rules.map((r) => r.id));
});

test('AC3.8 runGuard runs the shipped JavaScript: each way to break the budget is found', () => {
  const css = [
    '.a { transition: transform 400ms ease, width 100ms; }',
    '.a:hover { transform: translateY(-9px) rotate(2deg) scale(1.2); }',
    '@keyframes k { to { opacity: 1 } }',
  ].join('\n');
  assert.deepEqual(runGuard(css, []).map((f) => f.rule).sort(), [
    'hover-media', 'max-duration', 'max-travel', 'no-keyframes', 'no-rotate-skew-3d', 'properties', 'reduced-motion', 'scale-range',
  ]);
  const ok = '.b { transition: opacity 100ms; }\n@media (prefers-reduced-motion: reduce) { .b { transition: none; } }\n';
  assert.deepEqual(runGuard(ok, []), []);
  // A preference excuses only what it names, on the rules it names.
  const pref = { id: 'p', selector: /\.a(?![\w-])/, allows: /400ms is over 320 ms/, pickedBy: 'owner', decided: '2026-12-30', panel: 'x', reason: 'y' };
  const rules = runGuard(css, [pref]).map((f) => f.rule);
  assert.ok(!rules.includes('max-duration') && rules.includes('properties') && rules.includes('reduced-motion'));
});

test('AC3.8 The house guard still takes its preference list by the name the copy uses', () => {
  // The copy names its list MOTION_PREFERENCES, as test/ui-motion-guard.test.ts imports it from ui-guard-exceptions.ts.
  const text = readFileSync(GUARD, 'utf8');
  assert.match(text, /import \{[^}]*MOTION_PREFERENCES[^}]*\} from '\.\/ui-guard-exceptions\.ts'/);
});
