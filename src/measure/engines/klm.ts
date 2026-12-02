// Engine A (id 'A', version 'klm@1'): times one resolved FlowPath with the Keystroke-Level Model
// (touch-KLM on touch presets), Fitts pointing from the stored control boxes, a scroll operator for
// targets outside the fold, and a per-step choice time. It implements the C5 PathCostEngine and never
// chooses or changes a path (grill H5). Rules, constants and their sources: docs/flows.md "Engine A".
//
// All seconds are relative predictions from borrowed constants, never measured time. Show them with
// timingLabel(): "relative/predicted (A klm@1, <preset name>)".
//
// Pure: no I/O, no clock, no randomness, and no module state that changes. It imports types, the
// fold rule and the preset validator only, so it is safe to reach from src/read (the UI bundle).
import type { Box, Viewport, ViewportClass } from '../../model.ts';
import { inFold } from '../leaves/fold.ts';
import { presetProblem } from './preset.ts';
import type { EnginePreset, FlowPath, Operator, PathCostEngine, PathTiming } from './types.ts';

export const ENGINE_A_ID = 'A';
export const ENGINE_A_VERSION = 'klm@1';

/** What the engine needs beyond the C5 arguments. */
export interface KlmContext {
  /**
   * The items.choiceCostSec page-scope raw value (seconds) of state `stateId`, or null when that leaf
   * is not 'ok'. For a joined flow, the states of every segment's graph must be answerable.
   */
  choiceSec(stateId: string): number | null;
}

const KLM_1 = { K: 0.28, B: 0.1, H: 0.4, M: 1.35, R: 0 } as const;
/** Mouse pointing, Shannon form: Cockburn, Gutwin and Greenberg 2007, p. 631 (the paper CHOICE comes from). */
const FITTS_MOUSE_1 = { a: 0.37, b: 0.13 } as const;
/** Finger tap, Shannon form on the nominal target width (2D): Bi, Li and Zhai 2013 (targets of 2.4 to 7.2 mm). */
const TAP_1 = { a: 0.2922, b: 0.0524 } as const;

function frozen(p: EnginePreset): EnginePreset {
  for (const part of [p.klm, p.fitts, p.tap, p.scroll, p.choice]) Object.freeze(part);
  return Object.freeze(p);
}

/**
 * The built-in presets. A preset's name carries its version: changing any value means a new name
 * (`mouse@2`), so a stored label always says which constants produced a number.
 */
export const DEFAULT_PRESETS: Readonly<Record<'mouse@1' | 'touch@1', EnginePreset>> = Object.freeze({
  'mouse@1': frozen({
    name: 'mouse@1', touch: false, klm: { ...KLM_1 },
    fitts: { ...FITTS_MOUSE_1 }, tap: { ...TAP_1 },
    scroll: { perViewportSec: 1.0 }, choice: { model: 'cockburn-2007' },
  }),
  'touch@1': frozen({
    name: 'touch@1', touch: true, klm: { ...KLM_1 },          // H is never emitted on a touch preset
    fitts: { ...FITTS_MOUSE_1 }, tap: { ...TAP_1 },
    scroll: { perViewportSec: 1.0 }, choice: { model: 'cockburn-2007' },
  }),
});

/** The built-in preset name for each viewport class. */
export const DEFAULT_PRESET_FOR: Readonly<Record<ViewportClass, keyof typeof DEFAULT_PRESETS>> = Object.freeze({
  desktop: 'mouse@1', tablet: 'touch@1', mobile: 'touch@1', custom: 'mouse@1',
});

/** The pointing difficulty used when a step has no stored control box: 2 bits, the same estimate as flows-resolve's Pbar. */
export const NO_BOX_BITS = 2;

/**
 * Fitts's law, Shannon form: a + b * log2(D / W + 1) seconds. `distance` is D in CSS px (>= 0) and
 * `width` is W, clamped to at least 1 px.
 */
export function fittsSeconds(a: number, b: number, distance: number, width: number): number {
  return a + b * Math.log2(distance / Math.max(width, 1) + 1);
}

/**
 * How many viewport heights a person scrolls to bring `box` (page coordinates) into view from the
 * top of the page: 0 when the box starts inside the first viewport, else
 * ceil((box.y + box.height - viewport.height) / viewport.height), at least 1.
 */
export function scrollViewports(box: Pick<Box, 'y' | 'height'>, viewport: Pick<Viewport, 'height'>): number {
  if (!(viewport.height > 0) || box.y < viewport.height) return 0;
  return Math.max(1, Math.ceil((box.y + box.height - viewport.height) / viewport.height));
}

/** The only label a predicted time may be shown with: "relative/predicted (A klm@1, mouse@1)". */
export function timingLabel(timing: Pick<PathTiming, 'engine' | 'version'>, presetName: string): string {
  return `relative/predicted (${timing.engine} ${timing.version}, ${presetName})`;
}

/** Throws a TypeError naming the field when `p` fails the shared preset validator (engines/preset.ts). */
function checkPreset(p: EnginePreset): void {
  const problem = presetProblem(p);
  if (problem !== null) throw new TypeError(`engine A: preset ${String((p as { name?: unknown } | null)?.name)}: ${problem}`);
}

interface Point { x: number; y: number }

function timePath(path: FlowPath, preset: EnginePreset, ctx: KlmContext): PathTiming {
  checkPreset(preset);
  const vp = path.viewport;
  const centre: Point = { x: vp.width / 2, y: vp.height / 2 };
  const seams = new Set(path.seams);
  const { K, B, H, M, R } = preset.klm;
  const { a, b } = preset.touch ? preset.tap : preset.fitts;
  const operators: Operator[] = [];

  // What carries over from step to step: where the pointer (or finger) is, in viewport coordinates,
  // and whether the hand is on the keyboard. Both start fresh at the start and at every seam.
  let pointer = centre;
  let onKeyboard = false;

  path.steps.forEach((step, i) => {
    const emit = (op: Operator['op'], seconds: number, note: string | null = null): void => {
      operators.push({ op, seconds, step: i, note });
    };
    /** One pointing-and-press: P, B, B with a mouse (after an H when the hand is on the keyboard), one TAP on touch. */
    const press = (seconds: number, note: string | null): void => {
      const blocked = step.blocked ? 'blocked' : null;
      if (preset.touch) { emit('TAP', seconds, blocked ?? note); return; }
      if (onKeyboard) { emit('H', H); onKeyboard = false; }
      emit('P', seconds, note);
      emit('B', B, blocked);
      emit('B', B, blocked);
    };

    if (seams.has(i)) { pointer = centre; onKeyboard = false; }

    // One M per step, then the time to choose among what the `from` screen offers.
    const choice = ctx.choiceSec(step.from);
    const hasChoice = typeof choice === 'number' && Number.isFinite(choice) && choice >= 0;
    emit('M', M, hasChoice ? null : 'choice n/a');
    if (hasChoice) emit('CHOICE', choice);

    if (step.action.type !== 'navigate') {
      const control = step.control;
      let optionHeight: number | null = null;
      if (control === null) {
        // No stored box: a fixed 2-bit pointing estimate; no scroll, and the pointer stays where it was.
        press(a + NO_BOX_BITS * b, 'no box');
      } else {
        const box = control.box;
        const n = inFold(control, vp) ? 0 : scrollViewports(box, vp);
        if (n > 0) emit('SCROLL', n * preset.scroll.perViewportSec, `scroll ${n} viewports`);
        // After a scroll the target sits at the viewport's vertical centre.
        const target: Point = { x: box.x + box.width / 2, y: n > 0 ? vp.height / 2 : box.y + box.height / 2 };
        const distance = Math.hypot(target.x - pointer.x, target.y - pointer.y);
        press(fittsSeconds(a, b, distance, Math.min(box.width, box.height)), null);
        pointer = target;
        optionHeight = Math.max(box.height, 1);
      }
      if (step.action.type === 'select') {
        // The option: its box is not stored, so the geometry is fixed at D = 2 * box.height, W = box.height.
        if (optionHeight === null) press(a + NO_BOX_BITS * b, 'no box');
        else press(fittsSeconds(a, b, 2 * optionHeight, optionHeight), null);
      } else if (step.action.type === 'type') {
        // An empty value types nothing, so the hand never leaves the mouse: no H and no K.
        const chars = (step.action.value ?? '').length;
        if (chars > 0 && !preset.touch) { emit('H', H); onKeyboard = true; }
        for (let k = 0; k < chars; k++) emit('K', K);
      }
    }

    if (step.to !== null && step.to !== step.from) emit('R', R);
  });

  let seconds = 0;
  for (const o of operators) seconds += o.seconds;
  return { seconds, operators, engine: ENGINE_A_ID, version: ENGINE_A_VERSION };
}

/**
 * Engine A's timing as a plain function, for a caller that cannot await (measure writes scores.json
 * synchronously): the same PathTiming as `createKlmEngine(ctx).time(path, preset)` resolves to.
 */
export function timeKlm(path: FlowPath, preset: EnginePreset, ctx: KlmContext): PathTiming {
  return timePath(path, preset, ctx);
}

/**
 * Engine A. `time()` is a pure function of (path, preset, ctx.choiceSec): the same inputs give a
 * deep-equal PathTiming, and neither the path nor the preset is changed. A preset with a missing,
 * non-finite or negative constant, or a pointing slope b that is not > 0, rejects with a TypeError naming the field.
 */
export function createKlmEngine(ctx: KlmContext): PathCostEngine {
  return {
    id: ENGINE_A_ID,
    version: ENGINE_A_VERSION,
    time: async (path, preset) => timePath(path, preset, ctx),
  };
}
