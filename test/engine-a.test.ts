// path-cost-engine-a: engine A (KLM / touch-KLM, Fitts, scroll, M, choice) on hand-computed paths.
// Specs: .pHive/epics/ui-complexity-scoring/specs/path-cost-engine-a.feature. Rules: docs/flows.md "Engine A".
// Every expected number is written out from the preset constants here, not taken from the engine's helpers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createKlmEngine, DEFAULT_PRESET_FOR, DEFAULT_PRESETS, ENGINE_A_ID, ENGINE_A_VERSION, fittsSeconds, scrollViewports, timingLabel,
} from '../src/measure/engines/klm.ts';
import { presetProblem } from '../src/measure/engines/preset.ts';
import type { EnginePreset, FlowPath, Operator, PathStep } from '../src/measure/engines/types.ts';
import { ConfigError } from '../src/config.ts';
import { approxStepCost, stepPreset } from '../src/measure/flows.ts';
import { choiceCostSec } from '../src/measure/leaves/items.ts';
import type { ActionRef, Box, Control } from '../src/model.ts';
import { buildTimePaths, importsOf } from './import-walk.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MOUSE = DEFAULT_PRESETS['mouse@1'];
const TOUCH = DEFAULT_PRESETS['touch@1'];
const DESKTOP: FlowPath['viewport'] = { name: 'desktop', width: 1440, height: 900, class: 'desktop' };
const MOBILE: FlowPath['viewport'] = { name: 'mobile', width: 390, height: 844, isMobile: true, hasTouch: true, class: 'mobile' };

function control(name: string, box: Box, over: Partial<Control> = {}): Control {
  return {
    key: `button|${name}|0`, role: 'button', name, tag: 'button', selector: { role: 'button', name, nth: 0, testId: null, css: 'button' },
    box, visibility: 'visible', disabled: false, inDialog: false, href: null, risk: null, riskReason: null,
    required: null, groupId: null, landmark: null, navLandmark: null, ...over,
  };
}
const box = (x: number, y: number, width: number, height: number): Box => ({ x, y, width, height });
function step(from: string, to: string | null, type: ActionRef['type'], c: Control | null, over: Partial<PathStep> & { value?: string | null } = {}): PathStep {
  const { value = null, ...rest } = over;
  return { from, to, action: { type, controlKey: c?.key ?? null, value }, control: c, blocked: to === null, segment: 0, ...rest };
}
function pathOf(steps: PathStep[], viewport = DESKTOP, seams: number[] = []): FlowPath {
  return { flowId: 'hand-built', steps, seams, viewport };
}
const ops = (os: Operator[]): string[] => os.map((o) => o.op);
const ofStep = (os: Operator[], i: number): Operator[] => os.filter((o) => o.step === i);
const sum = (xs: number[]): number => xs.reduce((s, x) => s + x, 0);
const near = (actual: number, expected: number, what = 'seconds'): void => {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${what}: ${actual} is not ${expected}`);
};
/** A choice time for every state. */
const CHOICE: Record<string, number> = { a: 0.5, b: 0.6, c: 0.7, d: 0.8, e: 0.9 };
const engine = createKlmEngine({ choiceSec: (id) => CHOICE[id] ?? null });

// ---------- presets ----------

test('the built-in presets hold the pinned constants and are frozen', () => {
  assert.deepEqual(MOUSE, {
    name: 'mouse@1', touch: false, klm: { K: 0.28, B: 0.1, H: 0.4, M: 1.35, R: 0 },
    fitts: { a: 0.37, b: 0.13 }, tap: { a: 0.2922, b: 0.0524 }, scroll: { perViewportSec: 1.0 }, choice: { model: 'cockburn-2007' },
  });
  assert.deepEqual(TOUCH, {
    name: 'touch@1', touch: true, klm: { K: 0.28, B: 0.1, H: 0.4, M: 1.35, R: 0 },
    fitts: { a: 0.37, b: 0.13 }, tap: { a: 0.2922, b: 0.0524 }, scroll: { perViewportSec: 1.0 }, choice: { model: 'cockburn-2007' },
  });
  assert.deepEqual(DEFAULT_PRESET_FOR, { desktop: 'mouse@1', tablet: 'touch@1', mobile: 'touch@1', custom: 'mouse@1' });
  assert.deepEqual(Object.keys(DEFAULT_PRESETS), ['mouse@1', 'touch@1']);
  for (const p of [MOUSE, TOUCH]) {
    assert.ok(Object.isFrozen(p) && Object.isFrozen(p.klm) && Object.isFrozen(p.fitts) && Object.isFrozen(p.tap) && Object.isFrozen(p.scroll));
    assert.throws(() => { (p.klm as { K: number }).K = 9; }, TypeError);
  }
});

test('fittsSeconds is the Shannon form with W clamped to 1; scrollViewports follows the pinned formula', () => {
  near(fittsSeconds(0.1, 0.15, 0, 40), 0.1);
  near(fittsSeconds(0.1, 0.15, 300, 100), 0.1 + 0.15 * 2);            // log2(300 / 100 + 1) = 2
  near(fittsSeconds(0.1, 0.15, 7, 0), 0.1 + 0.15 * 3);                // W 0 -> 1: log2(7 / 1 + 1) = 3
  near(fittsSeconds(0.15, 0.2, 15, 0.25), 0.15 + 0.2 * 4);            // W 0.25 -> 1: log2(16) = 4
  assert.equal(scrollViewports({ y: 2000, height: 50 }, { height: 900 }), 2);   // ceil(1150 / 900)
  assert.equal(scrollViewports({ y: 899, height: 500 }, { height: 900 }), 0);   // starts inside the first viewport
  assert.equal(scrollViewports({ y: 900, height: 0 }, { height: 900 }), 1);     // outside: at least one
  assert.equal(scrollViewports({ y: 900, height: 900 }, { height: 900 }), 1);
  assert.equal(scrollViewports({ y: 900, height: 901 }, { height: 900 }), 2);
  assert.equal(scrollViewports({ y: 5000, height: 10 }, { height: 0 }), 0);     // no viewport height: no division by zero
});

// ---------- AC1: click then type, mouse ----------

test('a click then a type on mouse@1 gives the hand-computed operators and their sum', async () => {
  const save = control('Open', box(670, 430, 100, 40));     // centre (720, 450): the viewport centre
  const name = control('Name', box(300, 200, 200, 30));     // centre (400, 215)
  const path = pathOf([step('a', 'b', 'click', save), step('b', 'b', 'type', name, { value: 'abc' })]);
  const t = await engine.time(path, MOUSE);

  assert.deepEqual(ops(t.operators), ['M', 'CHOICE', 'P', 'B', 'B', 'R', 'M', 'CHOICE', 'P', 'B', 'B', 'H', 'K', 'K', 'K']);
  const p1 = 0.37 + 0.13 * Math.log2(0 / 40 + 1);                          // D 0: the pointer starts on it
  const p2 = 0.37 + 0.13 * Math.log2(Math.hypot(320, 235) / 30 + 1);       // (720, 450) -> (400, 215), W = min(200, 30)
  const expected = [1.35, 0.5, p1, 0.1, 0.1, 0, 1.35, 0.6, p2, 0.1, 0.1, 0.4, 0.28, 0.28, 0.28];
  t.operators.forEach((o, i) => near(o.seconds, expected[i], `operator ${i} (${o.op})`));
  near(t.seconds, sum(expected));
  near(p1, 0.37);
  near(t.seconds, 5.81 + p2);                                             // 1.35 + 0.5 + 0.2 + 0 + 1.35 + 0.6 + 0.2 + 0.4 + 0.84 = 5.44, plus p1 = 0.37
  // By hand: hypot(320, 235) = 397.02, / 30 + 1 = 14.234, log2 = 3.8313, p2 = 0.37 + 0.4981 = 0.8681; the sum is 6.678.
  assert.ok(Math.abs(t.seconds - 6.678) < 1e-3, `${t.seconds}`);
  assert.deepEqual(t.operators.map((o) => o.step), [0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1]);
  assert.ok(t.operators.every((o) => o.note === null));
  assert.equal(t.engine, 'A');
  assert.equal(t.version, 'klm@1');
});

// ---------- AC2: scroll ----------

test('a target below the fold costs a SCROLL before its P, and Fitts is measured to the vertical centre', async () => {
  const far = control('Far', box(100, 2000, 200, 50));
  const t = await engine.time(pathOf([step('a', 'b', 'click', far)]), MOUSE);
  assert.deepEqual(ops(t.operators), ['M', 'CHOICE', 'SCROLL', 'P', 'B', 'B', 'R']);
  const scroll = t.operators[2];
  near(scroll.seconds, 1.0 * Math.ceil((2000 + 50 - 900) / 900));
  assert.equal(scroll.seconds, 2);
  assert.equal(scroll.note, 'scroll 2 viewports');
  // pointer (720, 450) -> target (100 + 100, 900 / 2): D = 520, W = 50
  near(t.operators[3].seconds, 0.37 + 0.13 * Math.log2(520 / 50 + 1));
  near(t.seconds, 1.35 + 0.5 + 2 + 0.37 + 0.13 * Math.log2(520 / 50 + 1) + 0.2);

  // The pointer then rests at the scrolled position (200, 450), not at the page position (200, 2025).
  const next = control('Next', box(150, 430, 100, 40));     // centre (200, 450)
  const two = await engine.time(pathOf([step('a', 'a', 'click', far), step('a', 'b', 'click', next)]), MOUSE);
  near(ofStep(two.operators, 1).find((o) => o.op === 'P')!.seconds, 0.37);
});

test('the fold rule decides: a box that starts inside the first viewport never scrolls, on touch a far one does', async () => {
  const cut = control('Cut off', box(100, 880, 200, 400));  // starts at 880 < 900: in the fold, although it runs past it
  const t = await engine.time(pathOf([step('a', 'b', 'click', cut)]), MOUSE);
  assert.ok(!ops(t.operators).includes('SCROLL'));
  // Not in the fold, but no vertical scroll would help: hidden, or off to the right.
  for (const c of [control('Hidden', box(100, 100, 50, 50), { visibility: 'hidden' }), control('Right', box(2000, 100, 50, 50))]) {
    assert.ok(!ops((await engine.time(pathOf([step('a', 'b', 'click', c)]), MOUSE)).operators).includes('SCROLL'), c.name);
  }
  const far = control('Far', box(20, 844, 350, 44));        // starts exactly at the fold on mobile: outside
  const touch = await engine.time(pathOf([step('a', 'b', 'click', far)], MOBILE), TOUCH);
  assert.deepEqual(ops(touch.operators), ['M', 'CHOICE', 'SCROLL', 'TAP', 'R']);
  assert.equal(touch.operators[2].seconds, 1);              // ceil((844 + 44 - 844) / 844) = 1
  assert.equal(touch.operators[2].note, 'scroll 1 viewports');
  near(touch.operators[3].seconds, 0.2922);                   // (195, 422) -> (195, 422): D 0
});

// ---------- AC3: touch ----------

test('on touch@1 each press is one TAP, there is no P, B or H, and K stays for typed characters', async () => {
  const open = control('Open', box(20, 600, 350, 44));      // centre (195, 622)
  const name = control('Name', box(20, 100, 350, 40));      // centre (195, 120)
  const path = pathOf([step('a', 'b', 'click', open), step('b', 'b', 'type', name, { value: 'abc' })], MOBILE);
  const t = await engine.time(path, TOUCH);
  assert.deepEqual(ops(t.operators), ['M', 'CHOICE', 'TAP', 'R', 'M', 'CHOICE', 'TAP', 'K', 'K', 'K']);
  for (const op of ['P', 'B', 'H']) assert.ok(!ops(t.operators).includes(op), op);
  const tap1 = 0.2922 + 0.0524 * Math.log2(200 / 44 + 1);        // (195, 422) -> (195, 622)
  const tap2 = 0.2922 + 0.0524 * Math.log2(502 / 40 + 1);        // (195, 622) -> (195, 120)
  near(t.operators[2].seconds, tap1);
  near(t.operators[6].seconds, tap2);
  near(t.seconds, 1.35 + 0.5 + tap1 + 0 + 1.35 + 0.6 + tap2 + 3 * 0.28);
  // Touch uses tap.a/b, never fitts.a/b: the same path on the mouse preset differs.
  const mouse = await engine.time(path, MOUSE);
  near(mouse.operators.find((o) => o.op === 'P')!.seconds, 0.37 + 0.13 * Math.log2(200 / 44 + 1));
});

// ---------- every action type ----------

test('select opens the list and picks the option with the fixed geometry D = 2 * height, W = height', async () => {
  const sel = control('Country', box(620, 435, 200, 30), { role: 'combobox' });   // centre (720, 450)
  const path = pathOf([step('a', 'a', 'select', sel, { value: 'nl' })]);
  const m = await engine.time(path, MOUSE);
  assert.deepEqual(ops(m.operators), ['M', 'CHOICE', 'P', 'B', 'B', 'P', 'B', 'B']);
  near(m.operators[2].seconds, 0.37);
  near(m.operators[5].seconds, 0.37 + 0.13 * Math.log2(60 / 30 + 1));
  near(m.seconds, 1.35 + 0.5 + 0.37 + 0.2 + 0.37 + 0.13 * Math.log2(3) + 0.2);
  assert.ok(Math.abs(m.seconds - 3.196) < 1e-3, `${m.seconds}`);         // by hand: 2.99 + 0.13 * 1.585 = 3.196

  const mobileSel = control('Country', box(20, 400, 350, 44), { role: 'combobox' });   // centre (195, 422)
  const t = await engine.time(pathOf([step('a', 'a', 'select', mobileSel, { value: 'nl' })], MOBILE), TOUCH);
  assert.deepEqual(ops(t.operators), ['M', 'CHOICE', 'TAP', 'TAP']);
  near(t.operators[2].seconds, 0.2922);
  near(t.operators[3].seconds, 0.2922 + 0.0524 * Math.log2(88 / 44 + 1));
});

test('navigate has no press: M, CHOICE and R only, and the pointer does not move', async () => {
  const nav: PathStep = { from: 'a', to: 'b', action: { type: 'navigate', controlKey: null, value: 'https://app.test/x' }, control: null, blocked: false, segment: 0 };
  const btn = control('Go', box(670, 430, 100, 40));        // at the viewport centre
  const t = await engine.time(pathOf([nav, step('b', 'c', 'click', btn)]), MOUSE);
  assert.deepEqual(ops(ofStep(t.operators, 0)), ['M', 'CHOICE', 'R']);
  near(ofStep(t.operators, 1).find((o) => o.op === 'P')!.seconds, 0.37);   // still measured from the centre
  near(t.seconds, 1.35 + 0.5 + 0 + 1.35 + 0.6 + 0.37 + 0.2 + 0);            // 4.37
});

test('typing leaves the hand on the keyboard: an H precedes the next P, and only then', async () => {
  const name = control('Name', box(300, 200, 200, 30));     // centre (400, 215)
  const save = control('Save', box(350, 300, 100, 40));     // centre (400, 320); from (400, 215): D = 105
  const more = control('More', box(350, 300, 100, 40));
  const path = pathOf([step('a', 'a', 'type', name, { value: 'hi' }), step('a', 'b', 'click', save), step('b', 'c', 'click', more)]);
  const t = await engine.time(path, MOUSE);
  assert.deepEqual(ops(ofStep(t.operators, 0)), ['M', 'CHOICE', 'P', 'B', 'B', 'H', 'K', 'K']);
  assert.deepEqual(ops(ofStep(t.operators, 1)), ['M', 'CHOICE', 'H', 'P', 'B', 'B', 'R']);
  assert.deepEqual(ops(ofStep(t.operators, 2)), ['M', 'CHOICE', 'P', 'B', 'B', 'R']);
  near(ofStep(t.operators, 1)[3].seconds, 0.37 + 0.13 * Math.log2(105 / 40 + 1));
  assert.deepEqual(t.operators.filter((o) => o.op === 'H').map((o) => [o.step, o.seconds]), [[0, 0.4], [1, 0.4]]);
  // Two type steps in a row: the hand goes back to the mouse for the second P, then to the keyboard again.
  const twice = await engine.time(pathOf([step('a', 'a', 'type', name, { value: 'a' }), step('a', 'a', 'type', name, { value: 'b' })]), MOUSE);
  assert.deepEqual(ops(ofStep(twice.operators, 1)), ['M', 'CHOICE', 'H', 'P', 'B', 'B', 'H', 'K']);
});

test('a type step with an empty or null value emits no H pair and no K', async () => {
  const name = control('Name', box(300, 200, 200, 30));
  const save = control('Save', box(350, 300, 100, 40));
  for (const value of ['', null]) {
    const t = await engine.time(pathOf([step('a', 'a', 'type', name, { value }), step('a', 'b', 'click', save)]), MOUSE);
    assert.deepEqual(ops(ofStep(t.operators, 0)), ['M', 'CHOICE', 'P', 'B', 'B'], String(value));
    assert.deepEqual(ops(ofStep(t.operators, 1)), ['M', 'CHOICE', 'P', 'B', 'B', 'R'], String(value));   // the hand never left the mouse
    assert.ok(!ops(t.operators).some((op) => op === 'H' || op === 'K'));
    // 2 * (1.35 + 0.2) + 0.5 + 0.5, plus the two P
    near(t.seconds, 4.1 + 0.37 + 0.13 * Math.log2(Math.hypot(320, 235) / 30 + 1) + 0.37 + 0.13 * Math.log2(105 / 40 + 1));
    const touch = await engine.time(pathOf([step('a', 'a', 'type', name, { value })], MOBILE), TOUCH);
    assert.deepEqual(ops(touch.operators), ['M', 'CHOICE', 'TAP']);
  }
  // An empty type that follows a real one still gets the H back to the mouse, and adds none of its own.
  const after = await engine.time(pathOf([step('a', 'a', 'type', name, { value: 'x' }), step('a', 'a', 'type', name, { value: '' }), step('a', 'b', 'click', save)]), MOUSE);
  assert.deepEqual(ops(ofStep(after.operators, 1)), ['M', 'CHOICE', 'H', 'P', 'B', 'B']);
  assert.deepEqual(ops(ofStep(after.operators, 2)), ['M', 'CHOICE', 'P', 'B', 'B', 'R']);
});

test('a step with no stored control points with the 2-bit estimate, the one flows-resolve prices with', async () => {
  const btn = control('Go', box(670, 430, 100, 40));        // at the viewport centre
  const m = await engine.time(pathOf([step('a', 'b', 'click', null), step('b', 'c', 'click', btn)]), MOUSE);
  assert.deepEqual(ops(ofStep(m.operators, 0)), ['M', 'CHOICE', 'P', 'B', 'B', 'R']);
  const p = ofStep(m.operators, 0)[2];
  near(p.seconds, 0.37 + 2 * 0.13);
  assert.equal(p.note, 'no box');
  near(ofStep(m.operators, 1).find((o) => o.op === 'P')!.seconds, 0.37);   // the pointer did not move
  const t = await engine.time(pathOf([step('a', 'b', 'click', null)], MOBILE), TOUCH);
  near(t.operators.find((o) => o.op === 'TAP')!.seconds, 0.2922 + 2 * 0.0524);
  assert.equal(t.operators.find((o) => o.op === 'TAP')!.note, 'no box');
  const s = await engine.time(pathOf([step('a', 'a', 'select', null, { value: 'x' })]), MOUSE);
  assert.deepEqual(s.operators.filter((o) => o.op === 'P').map((o) => [o.seconds, o.note]), [[0.37 + 2 * 0.13, 'no box'], [0.37 + 2 * 0.13, 'no box']]);

  // With no choice time and no box, a step costs what approxStepCost (flows-resolve) says, less the CHOICE it never counts.
  const silent = createKlmEngine({ choiceSec: () => null });
  for (const preset of [MOUSE, TOUCH]) {
    for (const action of [
      { type: 'click', controlKey: null, value: null }, { type: 'type', controlKey: null, value: 'abcd' },
      { type: 'select', controlKey: null, value: 'x' }, { type: 'navigate', controlKey: null, value: '/x' },
    ] as ActionRef[]) {
      const one = await silent.time(pathOf([{ from: 'a', to: 'a', action, control: null, blocked: false, segment: 0 }]), preset);
      const homing = action.type === 'type' && !preset.touch ? 0.4 : 0;   // approxStepCost has no H
      near(one.seconds, approxStepCost(action, preset) + homing, `${preset.name} ${action.type}`);
    }
  }
});

// ---------- AC4 + carryover: blocked steps ----------

test('a blocked last step keeps its press operators, marks them, and has no R', async () => {
  const open = control('Open', box(670, 430, 100, 40));
  const del = control('Delete', box(670, 530, 100, 40), { risk: 'destructive' as Control['risk'] });   // centre (720, 550): D = 100
  const path = pathOf([step('a', 'b', 'click', open), step('b', null, 'click', del)]);
  const t = await engine.time(path, MOUSE);
  assert.deepEqual(ops(ofStep(t.operators, 1)), ['M', 'CHOICE', 'P', 'B', 'B']);
  assert.deepEqual(ofStep(t.operators, 1).map((o) => o.note), [null, null, null, 'blocked', 'blocked']);
  assert.equal(t.operators.at(-1)!.op, 'B');
  assert.equal(t.operators.filter((o) => o.op === 'R').length, 1);          // the first step's only
  near(t.seconds, 1.35 + 0.5 + 0.37 + 0.2 + 0 + 1.35 + 0.6 + 0.37 + 0.13 * Math.log2(100 / 40 + 1) + 0.2);

  const touch = await engine.time(pathOf([step('b', null, 'click', control('Delete', box(20, 400, 350, 44)))], MOBILE), TOUCH);
  assert.deepEqual(touch.operators.map((o) => [o.op, o.note]), [['M', null], ['CHOICE', null], ['TAP', 'blocked']]);
});

test('a blocked press in the middle of a joined path is timed, and the steps after it too', async () => {
  const publish = control('Publish', box(670, 430, 100, 40));
  const inbox = control('Inbox', box(670, 430, 100, 40));
  const path = pathOf([
    step('a', 'b', 'click', control('Draft', box(670, 430, 100, 40))),
    step('b', null, 'click', publish),                       // the end of segment 0: blocked, in the middle
    step('c', 'd', 'click', inbox, { segment: 1 }),
    step('d', null, 'click', control('Approve', box(670, 430, 100, 40)), { segment: 1 }),
  ], DESKTOP, [2]);
  const t = await engine.time(path, MOUSE);
  assert.deepEqual(ops(ofStep(t.operators, 1)), ['M', 'CHOICE', 'P', 'B', 'B']);
  assert.deepEqual(ops(ofStep(t.operators, 2)), ['M', 'CHOICE', 'P', 'B', 'B', 'R']);
  assert.deepEqual(ops(ofStep(t.operators, 3)), ['M', 'CHOICE', 'P', 'B', 'B']);
  assert.deepEqual(t.operators.filter((o) => o.note === 'blocked').map((o) => o.step), [1, 1, 3, 3]);
  near(t.seconds, 4 * (1.35 + 0.37 + 0.2) + 0.5 + 0.6 + 0.7 + 0.8);         // 7.68 + 2.6 = 10.28
  near(t.seconds, 10.28);
});

test('a step that stays on its state has no R; R carries preset.klm.R when the screen changes', async () => {
  const c = control('Toggle', box(670, 430, 100, 40));
  const slow: EnginePreset = { ...MOUSE, name: 'mouse-slow@1', klm: { ...MOUSE.klm, R: 0.75 } };
  const t = await engine.time(pathOf([step('a', 'a', 'click', c), step('a', 'b', 'click', c)]), slow);
  assert.deepEqual(ops(t.operators), ['M', 'CHOICE', 'P', 'B', 'B', 'M', 'CHOICE', 'P', 'B', 'B', 'R']);
  assert.equal(t.operators.at(-1)!.seconds, 0.75);
  near(t.seconds, 2 * (1.35 + 0.5 + 0.37 + 0.2) + 0.75);                   // 5.59
  near(t.seconds, 5.59);
});

// ---------- AC5: choice ----------

test('CHOICE comes from choiceSec(from); a null one leaves no CHOICE and marks the M', async () => {
  const c = control('Next', box(670, 430, 100, 40));
  const asked: string[] = [];
  const e = createKlmEngine({ choiceSec: (id) => { asked.push(id); return id === 's1' ? 1.7 : null; } });
  const t = await e.time(pathOf([step('s1', 's2', 'click', c), step('s2', 's3', 'click', c)]), MOUSE);
  assert.deepEqual(asked, ['s1', 's2']);                     // the `from` state of each step, once
  assert.deepEqual(ofStep(t.operators, 0).slice(0, 2).map((o) => [o.op, o.seconds, o.note]), [['M', 1.35, null], ['CHOICE', 1.7, null]]);
  assert.deepEqual(ops(ofStep(t.operators, 1)), ['M', 'P', 'B', 'B', 'R']);
  assert.equal(ofStep(t.operators, 1)[0].note, 'choice n/a');
  near(t.seconds, 1.35 + 1.7 + 0.37 + 0.2 + 1.35 + 0.37 + 0.2);            // 5.54
  near(t.seconds, 5.54);

  // A choice time of 0 (a screen with nothing enabled) is a value; NaN and negatives are n/a.
  const odd = createKlmEngine({ choiceSec: (id) => ({ z: 0, n: Number.NaN, m: -1 })[id] ?? null });
  const o = await odd.time(pathOf([step('z', 'z', 'click', c), step('n', 'n', 'click', c), step('m', 'm', 'click', c)]), MOUSE);
  assert.deepEqual(ofStep(o.operators, 0).slice(0, 2).map((x) => [x.op, x.seconds, x.note]), [['M', 1.35, null], ['CHOICE', 0, null]]);
  for (const i of [1, 2]) assert.deepEqual(ofStep(o.operators, i).slice(0, 2).map((x) => [x.op, x.note]), [['M', 'choice n/a'], ['P', null]]);
});

test('the items.choiceCostSec value passes through unchanged', async () => {
  const e = createKlmEngine({ choiceSec: () => choiceCostSec(7) });   // 0.24 + 0.08 * log2(8) = 0.48
  const t = await e.time(pathOf([step('a', 'b', 'click', control('Go', box(670, 430, 100, 40)))]), MOUSE);
  near(t.operators[1].seconds, 0.48);
});

// ---------- AC6: seams ----------

test('a seam resets the pointer to the viewport centre and emits no operator of its own', async () => {
  const corner = control('Corner', box(0, 0, 100, 40));      // centre (50, 20)
  const mid = control('Mid', box(670, 430, 100, 40));        // centre (720, 450)
  const steps = [
    step('a', 'b', 'click', mid), step('b', 'c', 'click', mid), step('c', 'd', 'click', corner),
    step('e', 'a', 'click', mid, { segment: 1 }),
  ];
  const joined = await engine.time(pathOf(steps, DESKTOP, [3]), MOUSE);
  const plain = await engine.time(pathOf(steps, DESKTOP, []), MOUSE);
  const p3 = (os: Operator[]): number => ofStep(os, 3).find((o) => o.op === 'P')!.seconds;
  near(p3(joined.operators), 0.37);                                            // from the centre: D 0
  near(p3(plain.operators), 0.37 + 0.13 * Math.log2(Math.hypot(670, 430) / 40 + 1));   // from (50, 20)
  assert.deepEqual(ops(joined.operators), ops(plain.operators));               // the seam adds nothing
  assert.equal(joined.operators.length, 4 * 6);
  near(plain.seconds - joined.seconds, 0.13 * Math.log2(Math.hypot(670, 430) / 40 + 1));

  // The hand starts on the mouse again after a seam: no H carried over from a type that ended the segment.
  const typed = [step('a', 'a', 'type', mid, { value: 'x' }), step('e', 'a', 'click', mid, { segment: 1 })];
  assert.ok(!ops(ofStep((await engine.time(pathOf(typed, DESKTOP, [1]), MOUSE)).operators, 1)).includes('H'));
  assert.ok(ops(ofStep((await engine.time(pathOf(typed, DESKTOP, []), MOUSE)).operators, 1)).includes('H'));
});

// ---------- AC7: determinism, purity ----------

test('timing is deterministic, labelled A klm@1, and changes neither the path nor the preset', async () => {
  const path = pathOf([
    step('a', 'b', 'click', control('Far', box(100, 2000, 200, 50))),
    step('b', 'b', 'type', control('Name', box(300, 200, 200, 30)), { value: 'abc' }),
    step('b', 'c', 'select', control('Kind', box(300, 300, 200, 30)), { value: 'k' }),
    step('c', null, 'click', control('Delete', box(10, 10, 20, 20))),
  ], DESKTOP, [2]);
  const before = structuredClone(path);
  const first = await engine.time(path, MOUSE);
  const second = await engine.time(path, MOUSE);
  assert.deepStrictEqual(first, second);
  assert.notEqual(first.operators, second.operators);
  assert.equal(first.engine, 'A');
  assert.equal(first.version, 'klm@1');
  assert.equal(engine.id, ENGINE_A_ID);
  assert.equal(engine.version, ENGINE_A_VERSION);
  assert.deepStrictEqual(path, before);
  near(first.seconds, sum(first.operators.map((o) => o.seconds)));
  assert.ok(first.operators.every((o) => Number.isFinite(o.seconds) && o.seconds >= 0 && Number.isInteger(o.step)));
  // A second engine with the same context agrees; an empty path costs nothing.
  assert.deepStrictEqual(await createKlmEngine({ choiceSec: (id) => CHOICE[id] ?? null }).time(path, MOUSE), first);
  assert.deepStrictEqual(await engine.time(pathOf([]), MOUSE), { seconds: 0, operators: [], engine: 'A', version: 'klm@1' });
  assert.equal(timingLabel(first, MOUSE.name), 'relative/predicted (A klm@1, mouse@1)');
  assert.equal(timingLabel(first, TOUCH.name), 'relative/predicted (A klm@1, touch@1)');
});

test('a preset with a constant the engine cannot use is refused, naming the field', async () => {
  const c = control('Go', box(0, 0, 10, 10));
  const path = pathOf([step('a', 'b', 'click', c)]);
  await assert.rejects(engine.time(path, { ...MOUSE, klm: { ...MOUSE.klm, M: Number.NaN } }), /preset mouse@1: klm\.M must be a finite number >= 0/);
  await assert.rejects(engine.time(path, { ...MOUSE, fitts: { a: 0.1, b: -1 } }), /fitts\.b/);
  // The pointing pair: a >= 0 and b > 0, the same rule as stepPreset (flows-resolve), so a preset flows accepts never throws here.
  await assert.rejects(engine.time(path, { ...MOUSE, fitts: { a: -0.01, b: 5 } }), /preset mouse@1: fitts\.a must be a finite number >= 0/);
  await assert.rejects(engine.time(path, { ...MOUSE, fitts: { a: 0.1, b: 0 } }), /preset mouse@1: fitts\.b must be a finite number > 0/);
  await assert.rejects(engine.time(path, { ...TOUCH, tap: { a: 0.2, b: 0 } }), /preset touch@1: tap\.b must be a finite number > 0/);
  near((await engine.time(path, { ...MOUSE, fitts: { a: 0, b: 0.1 } })).operators.find((o) => o.op === 'P')!.seconds, 0.1 * Math.log2(Math.hypot(715, 445) / 10 + 1));
  for (const fitts of [{ a: -5, b: 1 }, { a: -0.01, b: 5 }, { a: 0.1, b: 0 }, { a: 1, b: -0.1 }]) {
    const cfg = { presets: { p: { ...MOUSE, fitts } }, presetFor: { desktop: 'p', tablet: 'p', mobile: 'p', custom: 'p' } };
    assert.throws(() => stepPreset(cfg, 'desktop'), ConfigError, JSON.stringify(fitts));
    await assert.rejects(engine.time(path, { ...MOUSE, fitts }), TypeError, JSON.stringify(fitts));
  }
  // One validator (engines/preset.ts): whatever engine A refuses, flows refuses with the same wording, and the reverse.
  const { H: _h, ...noH } = MOUSE.klm;
  const broken: unknown[] = [
    { ...MOUSE, klm: noH }, { ...MOUSE, klm: { ...MOUSE.klm, R: -1 } }, { ...MOUSE, scroll: {} }, { ...MOUSE, scroll: { perViewportSec: Number.NaN } },
    { ...MOUSE, klm: undefined }, { ...MOUSE, touch: 'no' }, { ...TOUCH, tap: undefined }, null,
  ];
  for (const p of broken) {
    const problem = presetProblem(p);
    assert.equal(typeof problem, 'string', JSON.stringify(p));
    const cfg = { presets: { p: p as EnginePreset }, presetFor: { desktop: 'p', tablet: 'p', mobile: 'p', custom: 'p' } };
    assert.throws(() => stepPreset(cfg, 'desktop'), (e: Error) => e instanceof ConfigError && e.message === `presets.p: ${problem}`);
    await assert.rejects(engine.time(path, p as EnginePreset), (e: Error) => e instanceof TypeError && e.message.endsWith(`: ${problem}`));
  }
  for (const p of [MOUSE, TOUCH]) {
    assert.equal(presetProblem(p), null);
    assert.equal(stepPreset({ presets: { p }, presetFor: { desktop: 'p', tablet: 'p', mobile: 'p', custom: 'p' } }, 'desktop'), p);
  }
  await assert.rejects(engine.time(path, { ...TOUCH, tap: { a: Infinity, b: 0.2 } }), /preset touch@1: tap\.a/);
  await assert.rejects(engine.time(path, { ...MOUSE, scroll: {} as EnginePreset['scroll'] }), /scroll\.perViewportSec/);
  // The pointing pair the preset does not use is not checked.
  await engine.time(path, { ...MOUSE, tap: { a: Number.NaN, b: Number.NaN } });
});

test('src/measure/engines/klm.ts is pure: types and the fold rule only, no node: module, no import.meta', () => {
  const dir = join(REPO, 'src', 'measure');
  const entry = join(dir, 'engines', 'klm.ts');
  const fold = join(dir, 'leaves', 'fold.ts');
  // Type-only imports are erased, so what klm.ts loads at run time is its value imports, followed through.
  const valueImports = (file: string): string[] =>
    [...readFileSync(file, 'utf8').matchAll(/^(?:import|export)\s+(?!type\b)[^;]*?from\s+'([^']+)'/gm)].map((m) => m[1]);
  assert.deepEqual(importsOf(entry).specifiers.sort(), ['../../model.ts', '../leaves/fold.ts', './preset.ts', './types.ts']);
  const presetFile = join(dir, 'engines', 'preset.ts');
  assert.deepEqual(valueImports(entry), ['../leaves/fold.ts', './preset.ts']);
  assert.deepEqual(valueImports(fold), []);
  assert.deepEqual(valueImports(presetFile), []);
  for (const file of [entry, fold, presetFile]) {
    assert.deepEqual(importsOf(file).opaque, [], `${file} loads a module it does not name`);
    assert.deepEqual(buildTimePaths(file), [], `${file} uses a build-time path`);
  }
  for (const f of [entry, join(dir, 'engines', 'preset.ts')]) {
    const text = readFileSync(f, 'utf8');
    assert.ok(!/import\.meta|__dirname|process\.|Date\.|Math\.random|node:|require\(|import\(/.test(text), `${f}: no import.meta, env, clock, randomness or node: module`);
  }
});
