// The one validator of a C5 EnginePreset. Flow resolution (src/measure/flows.ts stepPreset) and
// engine A (engines/klm.ts) both call it, so a preset that flows accepts can never make the engine
// throw. Pure: type-only imports, no I/O.
import type { EnginePreset } from './types.ts';

/**
 * What is wrong with `p` as an EnginePreset, naming the field, or null when every constant an engine
 * reads is usable: `touch` is a boolean; klm.K, B, H, M, R and scroll.perViewportSec are finite and
 * >= 0; the pointing pair of the preset's mode (`tap` when touch, else `fitts`) has a >= 0 and
 * b > 0. The pair the mode does not use is not checked.
 */
export function presetProblem(p: unknown): string | null {
  if (typeof p !== 'object' || p === null) return 'must be an object';
  const preset = p as Partial<EnginePreset>;
  if (typeof preset.touch !== 'boolean') return 'touch must be true or false';
  const pair = preset.touch ? 'tap' : 'fitts';
  const pointing = preset[pair];
  const used: [string, unknown, boolean][] = [
    ...(['K', 'B', 'H', 'M', 'R'] as const).map((k): [string, unknown, boolean] => [`klm.${k}`, preset.klm?.[k], false]),
    [`${pair}.a`, pointing?.a, false], [`${pair}.b`, pointing?.b, true],
    ['scroll.perViewportSec', preset.scroll?.perViewportSec, false],
  ];
  for (const [field, v, positive] of used) {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || (positive && v === 0)) {
      return `${field} must be a finite number ${positive ? '> 0' : '>= 0'}`;
    }
  }
  return null;
}
