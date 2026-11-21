// Items family leaves. items.controls: the interactive controls on a state. Every non-hidden
// control counts, risky ones included (risk is a crawl concern, not a complexity one).
import { inFold } from './fold.ts';
import { leafDef, type StateLeafImpl } from './registry.ts';

export const itemsControls: StateLeafImpl = {
  def: leafDef('items.controls')!,
  measure(state, { viewport }) {
    const shown = state.controls.filter((c) => c.visibility !== 'hidden');
    return { page: shown.length, fold: shown.filter((c) => inFold(c, viewport)).length };
  },
};
