// The pinned fold rule, used by every fold-scope leaf (C2): a control is in the fold when it is not
// hidden and its box starts inside the first viewport. Control.visibility 'folded' is never read:
// geometry decides, so every leaf agrees with every other on what the fold is.
import type { Control, Viewport } from '../../model.ts';

export function inFold(control: Pick<Control, 'visibility' | 'box'>, viewport: Pick<Viewport, 'width' | 'height'>): boolean {
  return control.visibility !== 'hidden' && control.box.y < viewport.height && control.box.x < viewport.width;
}
