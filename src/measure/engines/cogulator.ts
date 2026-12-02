// Engine B (id 'B', version 'cogulator@<sha7>'): times one resolved FlowPath as a Cogulator GOMS
// model. The path is written out as the model a Cogulator user would write (one goal per step, the
// operators a person performs under it), and each operator is timed with Cogulator's own operator
// table (./cogulator-operators.ts, copied with attribution from the pinned commit). It implements
// the C5 PathCostEngine and never chooses or changes a path (grill H5). Rules, the operator mapping
// and the preset fields it ignores: docs/flows.md "Engine B (Cogulator)"; why the table is copied
// and Cogulator is not a dependency: docs/decisions.md D12.
//
// Cogulator itself does not run here. The model is one serial thread with no working-memory chunks,
// and for such a model Cogulator's task time is the sum of its operator times; spikes/cogulator-engine-b.ts
// checks that, line by line, against a clone of the pinned commit (on demand, not in npm test).
//
// All seconds are relative predictions, never measured time. Show them with timingLabel() of
// ./klm.ts: "relative/predicted (B cogulator@e1fd3ff, <preset name>)".
//
// Pure: no I/O, no clock, no randomness, no module state that changes, and no import beyond types,
// the fold rule, engine A's scroll rule, the preset validator and the table. Safe to reach from
// src/read (the UI bundle).
import { inFold } from '../leaves/fold.ts';
import { COGULATOR_COMMIT, COGULATOR_OPERATORS, type CogulatorOperatorId } from './cogulator-operators.ts';
import { scrollViewports, type KlmContext } from './klm.ts';
import { presetProblem } from './preset.ts';
import type { EnginePreset, FlowPath, Operator, PathCostEngine, PathTiming } from './types.ts';

export { COGULATOR_COMMIT };
export const ENGINE_B_ID = 'B';
/** `cogulator@` and the first seven characters of the commit the operator table was copied from. */
export const ENGINE_B_VERSION = `cogulator@${COGULATOR_COMMIT.slice(0, 7)}`;

/**
 * The C5 op of each Cogulator operator engine B writes. Look and Cognitive_processor have no C5
 * counterpart and become 'M'. Every Operator.note starts with the Cogulator operator's name.
 * Think is used only for the choice time and Wait only for the system response, both with an
 * explicit duration, so their table times are never what is charged.
 */
export const COGULATOR_OP_MAP: Readonly<Record<CogulatorOperatorId, Operator['op']>> = Object.freeze({
  look: 'M', cognitive_processor: 'M', think: 'CHOICE', swipe: 'SCROLL', hands: 'H', point: 'P',
  click: 'B', touch: 'TAP', tap: 'TAP', type: 'K', wait: 'R',
});

/** The longest explicit duration one Cogulator line takes: its time modifier is 1 to 5 digits of milliseconds. */
const MAX_LINE_MS = 99_999;

/** One line of the generated model. `step` is null for a goal line. */
export interface CogulatorLine {
  text: string;
  /** Index of the PathStep the line belongs to; null for a goal line. */
  step: number | null;
  /** Cogulator's lower-case operator name; null for a goal line. */
  operator: CogulatorOperatorId | null;
  /** What follows the operator name in Operator.note, or null. */
  detail: string | null;
  /**
   * The line's time in whole milliseconds, 0 for a goal line: the "(n ms)" modifier when the line
   * has one, else the table time, multiplied by the label's length for Type and Tap.
   */
  ms: number;
}

/** Whole milliseconds for an explicit duration, or a RangeError when one Cogulator line cannot hold it. */
function lineMs(seconds: number, what: string): number {
  const ms = Math.round(seconds * 1000);
  if (!(ms >= 0 && ms <= MAX_LINE_MS)) throw new RangeError(`engine B: ${what} of ${seconds} s does not fit a Cogulator time modifier (0 to ${MAX_LINE_MS} ms)`);
  return ms;
}

function checkPreset(p: EnginePreset): void {
  const problem = presetProblem(p);
  if (problem !== null) throw new TypeError(`engine B: preset ${String((p as { name?: unknown } | null)?.name)}: ${problem}`);
}

/**
 * The Cogulator model of `path`, line by line. Labels are generated ("target 3", "x" repeated for a
 * typed value): no control name, URL or typed text of the app is written into the model, so nothing
 * in a crawl can be read as Cogulator syntax ("*" comments, "<chunk>" names, "(n ms)" modifiers).
 *
 * A step, in order (mouse preset; the touch preset has Touch for Point, Cognitive_processor and Click,
 * and never Hands):
 *   Look                     acquire the target (once per press)
 *   Think (n ms)             the choice time ctx.choiceSec(step.from), when there is one
 *   Swipe                    one per viewport scrolled (engine A's scroll rule)
 *   Hands                    back to the mouse, when the hand is on the keyboard
 *   Point, Cognitive_processor, Click      the press; a select presses twice (control, then option)
 *   Hands, Type              a type step with a non-empty value (touch: Tap, timed per character)
 *   Wait (n ms)              the system response preset.klm.R, when the step changes state
 * A navigate step is Look, Think and Wait only. The hand leaves the keyboard at every seam.
 */
export function cogulatorModel(path: FlowPath, preset: EnginePreset, ctx: KlmContext): CogulatorLine[] {
  checkPreset(preset);
  const vp = path.viewport;
  const seams = new Set(path.seams);
  const lines: CogulatorLine[] = [{ text: 'Goal: flow', step: null, operator: null, detail: null, ms: 0 }];
  let onKeyboard = false;
  let segment: number | null = null;

  path.steps.forEach((step, i) => {
    /** One operator line. `explicitMs` writes a "(n ms)" modifier, which replaces the table time; Type and Tap are timed by the label's length. */
    const emit = (operator: CogulatorOperatorId, label: string, detail: string | null = null, explicitMs: number | null = null): void => {
      const row = COGULATOR_OPERATORS[operator];
      const ms = explicitMs ?? row.ms * (row.perCharacter ? label.length : 1);
      lines.push({ text: `... ${row.name} ${label}${explicitMs === null ? '' : ` (${explicitMs} ms)`}`, step: i, operator, detail, ms });
    };
    if (seams.has(i)) onKeyboard = false;
    if (step.segment !== segment) {
      segment = step.segment;
      lines.push({ text: `. Goal: segment ${segment}`, step: null, operator: null, detail: null, ms: 0 });
    }
    lines.push({ text: `.. Goal: step ${i} ${step.action.type}`, step: null, operator: null, detail: null, ms: 0 });

    const choice = ctx.choiceSec(step.from);
    const hasChoice = typeof choice === 'number' && Number.isFinite(choice) && choice >= 0;
    const blocked = step.blocked ? 'blocked' : null;
    /** What comes between the first Look of the step and its press: the choice, then any scroll. */
    const decide = (): void => {
      if (hasChoice) emit('think', `choose target ${i}`, 'choice time', lineMs(choice, 'a choice time'));
      const control = step.control;
      if (step.action.type === 'navigate' || control === null) return;
      const n = inFold(control, vp) ? 0 : scrollViewports(control.box, vp);
      for (let k = 0; k < n; k++) emit('swipe', `towards target ${i}`, `scroll ${k + 1} of ${n} viewports`);
    };
    const press = (what: string, first: boolean): void => {
      emit('look', `at ${what}`, first && !hasChoice ? 'choice n/a' : null);
      if (first) decide();
      if (preset.touch) { emit('touch', what, blocked); return; }
      if (onKeyboard) { emit('hands', 'to mouse'); onKeyboard = false; }
      emit('point', `to ${what}`);
      emit('cognitive_processor', `verify cursor over ${what}`);
      emit('click', what, blocked);
    };

    if (step.action.type === 'navigate') {
      emit('look', `at page ${i}`, hasChoice ? null : 'choice n/a');
      decide();
    } else {
      press(`target ${i}`, true);
      if (step.action.type === 'select') {
        press(`option ${i}`, false);
      } else if (step.action.type === 'type') {
        // An empty value types nothing, so the hand never leaves the mouse (as in engine A).
        const chars = (step.action.value ?? '').length;
        if (chars > 0) {
          const detail = `${chars} character${chars === 1 ? '' : 's'}`;
          if (preset.touch) emit('tap', 'x'.repeat(chars), detail);
          else { emit('hands', 'to keyboard'); onKeyboard = true; emit('type', 'x'.repeat(chars), detail); }
        }
      }
    }
    if (step.to !== null && step.to !== step.from) emit('wait', 'for response', 'system response', lineMs(preset.klm.R, 'klm.R'));
  });
  return lines;
}

function timePath(path: FlowPath, preset: EnginePreset, ctx: KlmContext): PathTiming {
  const operators: Operator[] = [];
  let ms = 0;
  for (const line of cogulatorModel(path, preset, ctx)) {
    if (line.operator === null || line.step === null) continue;
    const name = COGULATOR_OPERATORS[line.operator].name;
    operators.push({
      op: COGULATOR_OP_MAP[line.operator], seconds: line.ms / 1000, step: line.step,
      note: line.detail === null ? name : `${name}; ${line.detail}`,
    });
    ms += line.ms;
  }
  // Whole milliseconds are summed and divided once, so the total has no accumulated rounding.
  return { seconds: ms / 1000, operators, engine: ENGINE_B_ID, version: ENGINE_B_VERSION };
}

/**
 * Engine B's timing as a plain function, for measure, which cannot await (the FlowEngine form in
 * ../leaves/path-cost.ts). The same PathTiming as `createCogulatorEngine(ctx).time(path, preset)`
 * resolves to. Operators are in step order; `seconds` is the sum of the model's operator times.
 * Throws a TypeError for a preset presetProblem rejects and a RangeError for a choice time or klm.R
 * above 99.999 s (more than one Cogulator line can say).
 */
export function timeCogulator(path: FlowPath, preset: EnginePreset, ctx: KlmContext): PathTiming {
  return timePath(path, preset, ctx);
}

/**
 * Engine B as a C5 PathCostEngine. `time()` is a pure function of (path, preset, ctx.choiceSec):
 * the same inputs give a deep-equal PathTiming, and neither the path nor the preset is changed.
 * Of the preset it reads `touch` and `klm.R`; every other constant is Cogulator's own.
 */
export function createCogulatorEngine(ctx: KlmContext): PathCostEngine {
  return {
    id: ENGINE_B_ID,
    version: ENGINE_B_VERSION,
    time: async (path, preset) => timePath(path, preset, ctx),
  };
}
