// Items family leaves: what a person has to look at and choose between on one state. Raw counts and
// units only; scoring happens at read time (src/measure/tree.ts). Catalogue: docs/measure.md "Items".
//
// In-scope sets: page = controls whose visibility is not 'hidden'; fold = the page set filtered by
// the pinned fold rule (inFold). Geometry decides: the collector's legacy below-the-fold flag is never read.
import type { Control, State } from '../../model.ts';
import { inFold } from './fold.ts';
import { leafDef, type StateLeafContext, type StateLeafImpl } from './registry.ts';

/** Links: the 'link' role. */
export const LINK_ROLES: ReadonlySet<string> = new Set(['link']);
/** Inputs: roles that take a value. Every other role is an action, so actions + inputs + links = controls. */
export const INPUT_ROLES: ReadonlySet<string> = new Set([
  'textbox', 'searchbox', 'combobox', 'listbox', 'checkbox', 'radio', 'switch', 'slider', 'spinbutton', 'option',
]);
export type RoleClass = 'action' | 'input' | 'link';
/** A control's role class. Stored controls carry no type or submit flag, so the role alone decides. */
export function roleClass(role: string): RoleClass {
  return LINK_ROLES.has(role) ? 'link' : INPUT_ROLES.has(role) ? 'input' : 'action';
}

/**
 * Hick-Hyman expert decision time, T = a + b * H (Cockburn, Gutwin & Greenberg, "A Predictive Model
 * of Menu Performance", CHI 2007, p. 632, calibration of Equation 7: T = 0.08 log2(n) + 0.24).
 * CHOICE_A is the intercept a_hh in seconds, CHOICE_B the slope b_hh in seconds per bit.
 */
export const CHOICE_A = 0.24;
export const CHOICE_B = 0.08;

/** The error a leaf reports when the state predates the structure facts (collector-structure-facts). */
export const MISSING_FACTS = 'missing structure facts: re-crawl';

/** items.choiceCostSec for n enabled controls: CHOICE_A + CHOICE_B * log2(n + 1), or 0 when there is nothing to choose. */
export function choiceCostSec(n: number): number {
  return n >= 1 ? CHOICE_A + CHOICE_B * Math.log2(n + 1) : 0;
}

/** The page and fold in-scope control sets of `state`. */
export function inScope(state: Pick<State, 'controls'>, { viewport }: StateLeafContext): { page: Control[]; fold: Control[] } {
  const page = state.controls.filter((c) => c.visibility !== 'hidden');
  return { page, fold: page.filter((c) => inFold(c, viewport)) };
}

/**
 * Returns State.landmarks, or throws MISSING_FACTS when `state` has no structure facts. State.landmarks
 * is null only before collector-structure-facts; every other structure fact can be legitimately
 * null or all-null (a page with no list has every groupId null), so this is the one test.
 * Shared by the Items and Groupings leaves.
 */
export function requireStructureFacts(state: Pick<State, 'landmarks'>): NonNullable<State['landmarks']> {
  if (state.landmarks === null || state.landmarks === undefined) throw new Error(MISSING_FACTS);
  return state.landmarks;
}

/** A fold + page leaf that counts the in-scope controls matching `pred`. */
function counting(id: Parameters<typeof leafDef>[0], pred: (c: Control) => boolean, needsFacts = false): StateLeafImpl {
  return {
    def: leafDef(id)!,
    measure(state, ctx) {
      if (needsFacts) requireStructureFacts(state);
      const { page, fold } = inScope(state, ctx);
      return { page: page.filter(pred).length, fold: fold.filter(pred).length };
    },
  };
}

// items.controls: the interactive controls on a state. Every non-hidden control counts, risky ones
// included (risk is a crawl concern, not a complexity one). Unchanged from measure-skeleton.
export const itemsControls: StateLeafImpl = {
  def: leafDef('items.controls')!,
  measure(state, { viewport }) {
    const shown = state.controls.filter((c) => c.visibility !== 'hidden');
    return { page: shown.length, fold: shown.filter((c) => inFold(c, viewport)).length };
  },
};

export const itemsActions = counting('items.actions', (c) => roleClass(c.role) === 'action');
export const itemsInputs = counting('items.inputs', (c) => roleClass(c.role) === 'input');
export const itemsLinks = counting('items.links', (c) => roleClass(c.role) === 'link');
/** Controls inside a navigation landmark, of any role (so it overlaps items.links). */
export const itemsNavigation = counting('items.navigation', (c) => c.navLandmark !== null, true);
export const itemsRequiredInputs = counting('items.requiredInputs', (c) => roleClass(c.role) === 'input' && c.required === true, true);
/** Controls the crawl classified as risky (never pressed), of any role. */
export const itemsRiskyActions = counting('items.riskyActions', (c) => c.risk !== null);

export const itemsHiddenControls: StateLeafImpl = {
  def: leafDef('items.hiddenControls')!,
  measure: (state) => ({ page: state.controls.filter((c) => c.visibility === 'hidden').length }),
};

/** The collector keeps visible h1/h2 only, at most 10, so this saturates at 10. */
export const itemsHeadings: StateLeafImpl = {
  def: leafDef('items.headings')!,
  measure: (state) => ({ page: state.headings.length }),
};

export const itemsTextLength: StateLeafImpl = {
  def: leafDef('items.textLength')!,
  measure: (state) => ({ page: state.textLength }),
};

/** Characters per 10,000 CSS px² of page (pageHeight x viewport width); n/a for a page with no area. */
export const itemsTextDensity: StateLeafImpl = {
  def: leafDef('items.textDensity')!,
  measure(state, { viewport }) {
    const area = (state.pageHeight * viewport.width) / 10000;
    return { page: area > 0 ? state.textLength / area : null };
  },
};

/** Open dialogs; a dialog is in view, so fold and page are the same. */
export const itemsOpenDialogs: StateLeafImpl = {
  def: leafDef('items.openDialogs')!,
  measure: (state) => ({ page: state.dialogs.length, fold: state.dialogs.length }),
};

/** Seconds to choose among the enabled in-scope controls. Engine A (path cost) reuses this value per screen. */
export const itemsChoiceCostSec: StateLeafImpl = {
  def: leafDef('items.choiceCostSec')!,
  measure(state, ctx) {
    const { page, fold } = inScope(state, ctx);
    const enabled = (cs: Control[]): number => cs.filter((c) => c.disabled === false).length;
    return { page: choiceCostSec(enabled(page)), fold: choiceCostSec(enabled(fold)) };
  },
};

/** Every Items leaf, in registry order. */
export const ITEMS_LEAVES: StateLeafImpl[] = [
  itemsControls, itemsActions, itemsInputs, itemsLinks, itemsNavigation, itemsRequiredInputs, itemsRiskyActions,
  itemsHiddenControls, itemsHeadings, itemsTextLength, itemsTextDensity, itemsOpenDialogs, itemsChoiceCostSec,
];
