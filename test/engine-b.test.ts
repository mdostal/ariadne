// cogulator-engine-b-spike: engine B (a Cogulator GOMS model of the path, timed with Cogulator's
// operator table) on hand-built paths.
// Specs: .pHive/epics/ui-complexity-scoring/specs/cogulator-engine-b-spike.feature.
// Rules: docs/flows.md "Engine B (Cogulator)"; the spike and its go/no-go: docs/decisions.md D12.
// Every expected number is written out from Cogulator's operator table (milliseconds): Look 550,
// Point 950, Cognitive_processor 70, Click 320, Hands 450, Type 280 per character, Touch 490,
// Tap 450 per character, Swipe 170. The measure-level checks (timings A and B on one path, the
// joined flow's choice times, a failing engine B) are in test/flows.test.ts. Whether these numbers
// are still Cogulator's is checked on demand by spikes/cogulator-engine-b.ts, not here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  COGULATOR_COMMIT, COGULATOR_OP_MAP, cogulatorModel, createCogulatorEngine, ENGINE_B_ID, ENGINE_B_VERSION, timeCogulator,
} from '../src/measure/engines/cogulator.ts';
import { COGULATOR_OPERATORS } from '../src/measure/engines/cogulator-operators.ts';
import { createKlmEngine, DEFAULT_PRESETS, timingLabel } from '../src/measure/engines/klm.ts';
import type { EnginePreset, FlowPath, Operator, PathStep } from '../src/measure/engines/types.ts';
import { ENGINES } from '../src/measure/leaves/path-cost.ts';
import type { ActionRef, Box, Control } from '../src/model.ts';
import { buildTimePaths, importsOf } from './import-walk.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MOUSE = DEFAULT_PRESETS['mouse@1'];
const TOUCH = DEFAULT_PRESETS['touch@1'];
const DESKTOP: FlowPath['viewport'] = { name: 'desktop', width: 1440, height: 900, class: 'desktop' };
const MOBILE: FlowPath['viewport'] = { name: 'mobile', width: 390, height: 844, isMobile: true, hasTouch: true, class: 'mobile' };
const C5_OPS = ['K', 'P', 'B', 'H', 'M', 'TAP', 'SCROLL', 'CHOICE', 'R'];

const box = (x: number, y: number, width: number, height: number): Box => ({ x, y, width, height });
function control(name: string, b: Box = box(100, 100, 80, 30)): Control {
  return {
    key: `button|${name}|0`, role: 'button', name, tag: 'button', selector: { role: 'button', name, nth: 0, testId: null, css: 'button' },
    box: b, visibility: 'visible', disabled: false, inDialog: false, href: null, risk: null, riskReason: null,
    required: null, groupId: null, landmark: null, navLandmark: null,
  };
}
function step(from: string, to: string | null, type: ActionRef['type'], c: Control | null, over: Partial<PathStep> & { value?: string | null } = {}): PathStep {
  const { value = null, ...rest } = over;
  return { from, to, action: { type, controlKey: c?.key ?? null, value }, control: c, blocked: to === null, segment: 0, ...rest };
}
const pathOf = (steps: PathStep[], viewport = DESKTOP, seams: number[] = []): FlowPath => ({ flowId: 'hand-built', steps, seams, viewport });
/** [op, milliseconds, note] of each operator of step `i`. */
const ofStep = (os: Operator[], i: number): [string, number, string | null][] =>
  os.filter((o) => o.step === i).map((o) => [o.op, Math.round(o.seconds * 1000), o.note]);
const CHOICE: Record<string, number> = { a: 0.5, b: 0.6004, c: 0.7, d: 0.8, e: 0.9 };
const ctx = { choiceSec: (id: string): number | null => CHOICE[id] ?? null };

/** click, type 'hello' two viewports down, select, navigate, then a blocked press. */
const mixed = (viewport = DESKTOP): FlowPath => pathOf([
  step('a', 'b', 'click', control('Next')),
  step('b', 'c', 'type', control('Name', box(100, 2000, 200, 30)), { value: 'hello' }),   // ceil((2030 - h) / h) = 2 on both viewports
  step('c', 'd', 'select', control('Kind'), { value: 'opt' }),
  step('d', 'e', 'navigate', null),
  step('e', null, 'click', control('Publish')),
], viewport);

test('engine B is id B, version cogulator@<sha7> of the commit the table was copied from', () => {
  assert.equal(COGULATOR_COMMIT, 'e1fd3ff4b0ebb69ec2e3bcaa3f93322caab101b0');
  assert.equal(ENGINE_B_ID, 'B');
  assert.equal(ENGINE_B_VERSION, 'cogulator@e1fd3ff');
  const engine = createCogulatorEngine(ctx);
  assert.deepEqual([engine.id, engine.version], ['B', ENGINE_B_VERSION]);
  assert.equal(timingLabel({ engine: engine.id, version: engine.version }, 'mouse@1'), 'relative/predicted (B cogulator@e1fd3ff, mouse@1)');
});

test('the operator table is the eleven rows copied from Cogulator, frozen, and attributed', () => {
  assert.deepEqual(COGULATOR_OPERATORS, {
    look: { name: 'Look', resource: 'see', ms: 550, perCharacter: false },
    think: { name: 'Think', resource: 'cognitive', ms: 1250, perCharacter: false },
    cognitive_processor: { name: 'Cognitive_processor', resource: 'cognitive', ms: 70, perCharacter: false },
    click: { name: 'Click', resource: 'hands', ms: 320, perCharacter: false },
    hands: { name: 'Hands', resource: 'hands', ms: 450, perCharacter: false },
    point: { name: 'Point', resource: 'hands', ms: 950, perCharacter: false },
    swipe: { name: 'Swipe', resource: 'hands', ms: 170, perCharacter: false },
    tap: { name: 'Tap', resource: 'hands', ms: 450, perCharacter: true },
    touch: { name: 'Touch', resource: 'hands', ms: 490, perCharacter: false },
    type: { name: 'Type', resource: 'hands', ms: 280, perCharacter: true },
    wait: { name: 'Wait', resource: 'system', ms: 1000, perCharacter: false },
  });
  assert.ok(Object.isFrozen(COGULATOR_OPERATORS) && Object.values(COGULATOR_OPERATORS).every((r) => Object.isFrozen(r)));
  assert.deepEqual(Object.keys(COGULATOR_OP_MAP).sort(), Object.keys(COGULATOR_OPERATORS).sort());
  // Apache-2.0 attribution: in the file that holds the table and in the repository's notices.
  const header = readFileSync(join(REPO, 'src', 'measure', 'engines', 'cogulator-operators.ts'), 'utf8');
  const notices = readFileSync(join(REPO, 'THIRD_PARTY_NOTICES.md'), 'utf8');
  for (const text of [header, notices]) {
    for (const needle of ['https://github.com/Cogulator/Cogulator', 'packages/modeling-engine/src/default-operators.js', COGULATOR_COMMIT,
      'Copyright 2014 The MITRE Corporation', 'Apache License, Version 2.0', `/blob/${COGULATOR_COMMIT}/LICENSE`]) {
      assert.ok(text.includes(needle), needle);
    }
  }
});

test('Cogulator is not a dependency, and the equivalence script is not part of npm test', () => {
  const pkg = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')) as { dependencies: Record<string, string>; devDependencies: Record<string, string>; scripts: Record<string, string> };
  const lock = JSON.parse(readFileSync(join(REPO, 'package-lock.json'), 'utf8')) as { packages: Record<string, unknown> };
  const names = [...Object.keys(pkg.dependencies), ...Object.keys(pkg.devDependencies), ...Object.keys(lock.packages)].map((n) => n.toLowerCase());
  for (const gone of ['cogulator', 'groq-sdk', 'electron', 'update-electron-app', 'jquery']) {
    assert.deepEqual(names.filter((n) => n === gone || n.endsWith(`/${gone}`)), [], gone);
  }
  assert.ok(!Object.values(pkg.dependencies).concat(Object.values(pkg.devDependencies)).some((spec) => /git|github/i.test(spec)), 'no git dependency');
  assert.ok(!Object.values(pkg.scripts).some((cmd) => cmd.includes('spikes')), 'no npm script runs a spike');
  assert.match(pkg.scripts.test, /'test\/\*\*\/\*\.test\.ts'/);
});

test('ENGINES runs A then B', () => {
  assert.deepEqual(ENGINES.map((make) => { const e = make(ctx); return [e.id, e.version]; }), [['A', 'klm@1'], ['B', ENGINE_B_VERSION]]);
});

test('mouse preset: each step is Look, the choice, the scroll, Point, Cognitive_processor, Click, with Hands and Type for typing', () => {
  const t = timeCogulator(mixed(), MOUSE, ctx);
  assert.deepEqual([t.engine, t.version], ['B', ENGINE_B_VERSION]);
  assert.deepEqual(ofStep(t.operators, 0), [
    ['M', 550, 'Look'], ['CHOICE', 500, 'Think; choice time'],
    ['P', 950, 'Point'], ['M', 70, 'Cognitive_processor'], ['B', 320, 'Click'], ['R', 0, 'Wait; system response'],
  ]);
  assert.deepEqual(ofStep(t.operators, 1), [
    ['M', 550, 'Look'], ['CHOICE', 600, 'Think; choice time'],               // 0.6004 s, to the millisecond
    ['SCROLL', 170, 'Swipe; scroll 1 of 2 viewports'], ['SCROLL', 170, 'Swipe; scroll 2 of 2 viewports'],
    ['P', 950, 'Point'], ['M', 70, 'Cognitive_processor'], ['B', 320, 'Click'],
    ['H', 450, 'Hands'], ['K', 1400, 'Type; 5 characters'], ['R', 0, 'Wait; system response'],
  ]);
  assert.deepEqual(ofStep(t.operators, 2), [
    ['M', 550, 'Look'], ['CHOICE', 700, 'Think; choice time'],
    ['H', 450, 'Hands'],                                                      // back from the keyboard
    ['P', 950, 'Point'], ['M', 70, 'Cognitive_processor'], ['B', 320, 'Click'],
    ['M', 550, 'Look'], ['P', 950, 'Point'], ['M', 70, 'Cognitive_processor'], ['B', 320, 'Click'],   // the option
    ['R', 0, 'Wait; system response'],
  ]);
  assert.deepEqual(ofStep(t.operators, 3), [['M', 550, 'Look'], ['CHOICE', 800, 'Think; choice time'], ['R', 0, 'Wait; system response']]);
  // The blocked press is timed and marked, and nothing answers it.
  assert.deepEqual(ofStep(t.operators, 4), [
    ['M', 550, 'Look'], ['CHOICE', 900, 'Think; choice time'], ['P', 950, 'Point'], ['M', 70, 'Cognitive_processor'], ['B', 320, 'Click; blocked'],
  ]);
  const ms = (550 + 500 + 1340) + (550 + 600 + 340 + 1340 + 450 + 1400) + (550 + 700 + 450 + 1340 + 550 + 1340) + (550 + 800) + (550 + 900 + 1340);
  assert.equal(t.seconds, ms / 1000);
  assert.ok(Math.abs(t.operators.reduce((n, o) => n + o.seconds, 0) - t.seconds) < 1e-9);
  assert.deepEqual(t.operators.map((o) => o.step), [...t.operators.map((o) => o.step)].sort((x, y) => x - y), 'operators are in step order');
});

test('touch preset: Touch presses, Tap types per character, and the hand never moves to a keyboard', () => {
  const t = timeCogulator(mixed(MOBILE), TOUCH, ctx);
  assert.deepEqual(ofStep(t.operators, 0), [['M', 550, 'Look'], ['CHOICE', 500, 'Think; choice time'], ['TAP', 490, 'Touch'], ['R', 0, 'Wait; system response']]);
  assert.deepEqual(ofStep(t.operators, 1), [
    ['M', 550, 'Look'], ['CHOICE', 600, 'Think; choice time'],
    ['SCROLL', 170, 'Swipe; scroll 1 of 2 viewports'], ['SCROLL', 170, 'Swipe; scroll 2 of 2 viewports'],
    ['TAP', 490, 'Touch'], ['TAP', 2250, 'Tap; 5 characters'], ['R', 0, 'Wait; system response'],
  ]);
  assert.deepEqual(ofStep(t.operators, 2), [
    ['M', 550, 'Look'], ['CHOICE', 700, 'Think; choice time'], ['TAP', 490, 'Touch'], ['M', 550, 'Look'], ['TAP', 490, 'Touch'], ['R', 0, 'Wait; system response'],
  ]);
  assert.deepEqual(ofStep(t.operators, 4), [['M', 550, 'Look'], ['CHOICE', 900, 'Think; choice time'], ['TAP', 490, 'Touch; blocked']]);
  assert.ok(!t.operators.some((o) => o.op === 'H' || o.op === 'P' || o.op === 'B' || o.op === 'K'));
  assert.equal(t.seconds, ((550 + 500 + 490) + (550 + 600 + 340 + 490 + 2250) + (550 + 700 + 490 + 550 + 490) + (550 + 800) + (550 + 900 + 490)) / 1000);
});

test('every operator is a C5 op and its note starts with the Cogulator operator it came from', () => {
  const cogulatorNames = new Map(Object.keys(COGULATOR_OP_MAP).map((k) => [k, k.charAt(0).toUpperCase() + k.slice(1)]));
  for (const [path, preset] of [[mixed(), MOUSE], [mixed(MOBILE), TOUCH]] as const) {
    const model = cogulatorModel(path, preset, ctx).filter((l) => l.operator !== null);
    const { operators } = timeCogulator(path, preset, ctx);
    assert.equal(operators.length, model.length, 'one C5 operator per Cogulator operator');
    operators.forEach((o, i) => {
      assert.ok(C5_OPS.includes(o.op), o.op);
      const name = cogulatorNames.get(model[i].operator as string) as string;
      assert.equal(o.op, COGULATOR_OP_MAP[model[i].operator!]);
      assert.ok(o.note === name || o.note?.startsWith(`${name}; `), `${o.note} names ${name}`);
      assert.ok(Number.isFinite(o.seconds) && o.seconds >= 0);
    });
  }
  // What a line is charged is what its operator costs: the table time, per character for Type and Tap, or the "(n ms)" written on the line.
  for (const line of cogulatorModel(mixed(), MOUSE, ctx)) {
    if (line.operator === null) { assert.equal(line.ms, 0); continue; }
    const row = COGULATOR_OPERATORS[line.operator];
    const explicit = /\((\d+) ms\)$/.exec(line.text);
    const label = line.text.slice(`... ${row.name} `.length);
    assert.equal(line.ms, explicit ? Number(explicit[1]) : row.ms * (row.perCharacter ? label.length : 1), line.text);
    assert.equal(explicit !== null, line.operator === 'think' || line.operator === 'wait', line.text);
  }
  // The two Cogulator operators C5 has no op for are M.
  assert.deepEqual([COGULATOR_OP_MAP.look, COGULATOR_OP_MAP.cognitive_processor], ['M', 'M']);
  assert.deepEqual(Object.keys(COGULATOR_OP_MAP).sort(), ['click', 'cognitive_processor', 'hands', 'look', 'point', 'swipe', 'tap', 'think', 'touch', 'type', 'wait']);
});

test('engine B is deterministic, leaves its inputs alone, and its sync and C5 forms agree', async () => {
  const path = mixed();
  const before = structuredClone(path);
  const presetBefore = structuredClone(MOUSE);
  const one = timeCogulator(path, MOUSE, ctx);
  const two = timeCogulator(path, MOUSE, ctx);
  assert.deepStrictEqual(one, two);
  assert.deepStrictEqual(await createCogulatorEngine(ctx).time(path, MOUSE), one);
  assert.deepStrictEqual(path, before);
  assert.deepStrictEqual(structuredClone(MOUSE), presetBefore);
  // A and B time the identical path object: the same steps, in the same order.
  const a = await createKlmEngine(ctx).time(path, MOUSE);
  assert.deepEqual([...new Set(a.operators.map((o) => o.step))], [...new Set(one.operators.map((o) => o.step))]);
});

test('choice: the same ctx.choiceSec as engine A, to the millisecond; a step with none says so and has no CHOICE', async () => {
  const path = pathOf([step('a', 'b', 'click', control('Next')), step('nowhere', 'c', 'click', control('Go'))]);
  const b = timeCogulator(path, MOUSE, ctx);
  const a = await createKlmEngine(ctx).time(path, MOUSE);
  assert.deepEqual(b.operators.filter((o) => o.op === 'CHOICE').map((o) => [o.step, o.seconds]), [[0, 0.5]]);
  assert.deepEqual(a.operators.filter((o) => o.op === 'CHOICE').map((o) => [o.step, o.seconds]), [[0, 0.5]]);
  assert.deepEqual(ofStep(b.operators, 1)[0], ['M', 550, 'Look; choice n/a']);
  // Rounded to the millisecond: Cogulator's time modifier is whole milliseconds.
  const fine = timeCogulator(pathOf([step('a', 'b', 'click', control('Next'))]), MOUSE, { choiceSec: () => 1.2346 });
  assert.equal(fine.operators.find((o) => o.op === 'CHOICE')!.seconds, 1.235);
  // A choice time one Cogulator line cannot hold is an error, not a silent clamp.
  assert.throws(() => timeCogulator(path, MOUSE, { choiceSec: () => 100 }), RangeError);
  for (const bad of [Number.NaN, -1, Number.POSITIVE_INFINITY]) {
    assert.ok(!timeCogulator(path, MOUSE, { choiceSec: () => bad }).operators.some((o) => o.op === 'CHOICE'));
  }
});

test('the system response is preset.klm.R, on steps that change state only', () => {
  const slow: EnginePreset = { ...MOUSE, klm: { ...MOUSE.klm, R: 0.25 } };
  const path = pathOf([step('a', 'b', 'click', control('Next')), step('b', 'b', 'click', control('Toggle')), step('b', null, 'click', control('Delete'))]);
  const t = timeCogulator(path, slow, ctx);
  assert.deepEqual(t.operators.filter((o) => o.op === 'R').map((o) => [o.step, o.seconds, o.note]), [[0, 0.25, 'Wait; system response']]);
  assert.throws(() => timeCogulator(path, { ...MOUSE, klm: { ...MOUSE.klm, R: 100 } }, ctx), RangeError);
});

test('a joined path: the blocked press mid-path is timed and marked, and the hand is off the keyboard after the seam', () => {
  const steps = (): PathStep[] => [
    step('a', 'b', 'type', control('Name'), { value: 'ab' }),
    step('b', null, 'click', control('Save')),                                 // segment 0 ends on a blocked press
    step('c', 'd', 'click', control('Next'), { segment: 1 }),
  ];
  const joined = timeCogulator(pathOf(steps(), DESKTOP, [2]), MOUSE, ctx);
  assert.deepEqual(ofStep(joined.operators, 1), [
    ['M', 550, 'Look'], ['CHOICE', 600, 'Think; choice time'], ['H', 450, 'Hands'], ['P', 950, 'Point'], ['M', 70, 'Cognitive_processor'], ['B', 320, 'Click; blocked'],
  ]);
  // Typing then pressing leaves the hand on the mouse, so make the last thing before the seam a type step.
  const typeThenSeam = (seams: number[]): Operator[] => timeCogulator(pathOf([
    step('a', 'b', 'type', control('Name'), { value: 'ab' }), step('c', 'd', 'click', control('Next'), { segment: 1 }),
  ], DESKTOP, seams), MOUSE, ctx).operators;
  assert.ok(!ofStep(typeThenSeam([1]), 1).some(([op]) => op === 'H'), 'a seam starts with the hand off the keyboard');
  assert.ok(ofStep(typeThenSeam([]), 1).some(([op]) => op === 'H'), 'without the seam the hand comes back from the keyboard');
  // One goal per segment in the model.
  assert.deepEqual(cogulatorModel(pathOf(steps(), DESKTOP, [2]), MOUSE, ctx).filter((l) => l.text.startsWith('. Goal:')).map((l) => l.text), ['. Goal: segment 0', '. Goal: segment 1']);
});

test('a control with no stored box is pressed without a scroll; an empty value types nothing; an empty path is 0 seconds', () => {
  const t = timeCogulator(pathOf([step('a', 'b', 'click', null), step('b', 'c', 'type', control('Name'), { value: '' })]), MOUSE, ctx);
  assert.deepEqual(ofStep(t.operators, 0).map(([op]) => op), ['M', 'CHOICE', 'P', 'M', 'B', 'R']);
  assert.deepEqual(ofStep(t.operators, 1).map(([op]) => op), ['M', 'CHOICE', 'P', 'M', 'B', 'R']);
  assert.deepEqual(timeCogulator(pathOf([]), MOUSE, ctx), { seconds: 0, operators: [], engine: 'B', version: ENGINE_B_VERSION });
});

test('nothing from the app reaches the Cogulator model: labels are generated and a typed value is a placeholder of its length', () => {
  const hostile = '* Goal: x <chunk> (5 seconds)\nAlso: y';
  const path: FlowPath = {
    ...pathOf([step('a <s> (9 ms)', 'b\n* c', 'type', control(hostile), { value: hostile }), step('b\n* c', 'd', 'select', control(hostile), { value: hostile })]),
    flowId: hostile,
  };
  const model = cogulatorModel(path, MOUSE, ctx);
  const text = model.map((l) => l.text).join('\n');
  assert.ok(model.every((l) => /^[A-Za-z0-9_.: ()]+$/.test(l.text)), text);
  for (const fragment of ['*', '<', 'chunk', 'Also', 'seconds']) assert.ok(!text.includes(fragment), fragment);
  assert.ok(text.includes(`... Type ${'x'.repeat(hostile.length)}`));
  const t = timeCogulator(path, MOUSE, ctx);
  assert.equal(t.operators.find((o) => o.op === 'K')!.seconds, (hostile.length * 280) / 1000);
  assert.equal(t.operators.find((o) => o.op === 'K')!.note, `Type; ${hostile.length} characters`);
});

test('a preset the shared validator rejects is a TypeError naming the field, as in engine A', async () => {
  const path = mixed();
  assert.throws(() => timeCogulator(path, { ...MOUSE, klm: { ...MOUSE.klm, R: Number.NaN } }, ctx), (e: unknown) => e instanceof TypeError && /engine B: preset mouse@1: klm\.R/.test(e.message));
  assert.throws(() => timeCogulator(path, { ...MOUSE, fitts: { a: 0.1, b: 0 } }, ctx), /fitts\.b/);
  await assert.rejects(createCogulatorEngine(ctx).time(path, null as unknown as EnginePreset), TypeError);
});

test('engine B is pure: types, the fold rule, engine A\'s scroll rule, the validator and the table; no package, no node: module, no import.meta', () => {
  const dir = join(REPO, 'src', 'measure', 'engines');
  const file = join(dir, 'cogulator.ts');
  const table = join(dir, 'cogulator-operators.ts');
  assert.deepEqual(importsOf(file).specifiers.sort(), ['../leaves/fold.ts', './cogulator-operators.ts', './klm.ts', './preset.ts', './types.ts']);
  assert.deepEqual(importsOf(table).specifiers, []);
  // Type-only imports are erased, so what it loads at run time is its value imports, followed through:
  // relative modules only, each of which names what it loads.
  const valueImports = (f: string): string[] =>
    [...readFileSync(f, 'utf8').matchAll(/^(?:import|export)\s+(?!type\b)[^;]*?from\s+'([^']+)'/gm)].map((m) => m[1]);
  assert.deepEqual(valueImports(file), ['../leaves/fold.ts', './cogulator-operators.ts', './klm.ts', './preset.ts']);
  const loaded = new Set<string>();
  const todo = [file];
  while (todo.length > 0) {
    const f = todo.pop() as string;
    if (loaded.has(f)) continue;
    loaded.add(f);
    assert.deepEqual(importsOf(f).opaque, [], `${f} loads a module it does not name`);
    assert.deepEqual(buildTimePaths(f), [], `${f} uses a build-time path`);
    for (const spec of valueImports(f)) {
      assert.ok(spec.startsWith('.'), `${f} loads ${spec}`);
      todo.push(resolve(dirname(f), spec));
    }
  }
  assert.deepEqual([...loaded].map((f) => f.slice(join(REPO, 'src', 'measure').length + 1)).sort(),
    ['engines/cogulator-operators.ts', 'engines/cogulator.ts', 'engines/klm.ts', 'engines/preset.ts', 'leaves/fold.ts']);
  for (const f of [file, table]) assert.deepEqual(buildTimePaths(f), [], `${f} uses a build-time path`);
});
