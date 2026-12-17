// The preset in force for a snapshot: the one rule that says which EnginePreset chooses and times
// its flows. Measure (src/measure/leaves/path-cost.ts) uses it, and so does anything that labels a
// stored timing (timingLabel in ./klm.ts takes the preset name this returns).
//
// Pure: no I/O. Safe to reach from src/read (the UI bundle).
import { ConfigError } from '../../config.ts';
import type { ViewportClass } from '../../model.ts';
import type { ResolvedMeasureConfig } from '../scores.ts';
import { DEFAULT_PRESET_FOR, DEFAULT_PRESETS } from './klm.ts';
import { presetProblem } from './preset.ts';
import type { EnginePreset } from './types.ts';

const builtIn = (name: unknown): EnginePreset | null =>
  typeof name === 'string' && Object.hasOwn(DEFAULT_PRESETS, name) ? DEFAULT_PRESETS[name as keyof typeof DEFAULT_PRESETS] : null;

/**
 * The preset for `viewportClass` under `cfg`, and the name it goes by:
 *   1. `cfg.presets[cfg.presetFor[viewportClass]]` when the config declares that preset;
 *   2. else the built-in preset of that name, when `presetFor` names one (`mouse@1`, `touch@1`);
 *   3. else the built-in default of the class, `DEFAULT_PRESETS[DEFAULT_PRESET_FOR[viewportClass]]`
 *      (a target with no measure config has `presetFor` 'none' and lands here).
 * Throws ConfigError naming the field when a declared preset fails the shared validator
 * (presetProblem), so a preset returned here never makes an engine throw.
 */
export function presetInForce(
  cfg: Pick<ResolvedMeasureConfig, 'presets' | 'presetFor'>, viewportClass: ViewportClass,
): { name: string; preset: EnginePreset } {
  const name: unknown = cfg.presetFor?.[viewportClass];
  if (typeof name === 'string' && cfg.presets && Object.hasOwn(cfg.presets, name)) {
    const preset: unknown = cfg.presets[name];
    const problem = presetProblem(preset);
    if (problem !== null) throw new ConfigError(`presets.${name}: ${problem}`);
    return { name, preset: preset as EnginePreset };
  }
  const named = builtIn(name);
  if (named !== null) return { name: name as string, preset: named };
  const fallback = DEFAULT_PRESET_FOR[viewportClass] ?? DEFAULT_PRESET_FOR.custom;
  return { name: fallback, preset: DEFAULT_PRESETS[fallback] };
}
