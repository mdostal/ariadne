// Which kinds of motion a stored crawl shows (D24, `ariadne motion offer`): each kind from a named stored field, so
// the offer can say where it saw it. Pure: no I/O, no clock. docs/motion-offer.md has the table.
//
// A kind is "detected" when one of its fields holds on the graph; "not-seen" when it can be detected from stored data
// but nothing here shows it; "ask-the-person" when the stored graph cannot show it at all (cards, thumbnails,
// images-viewer, scroll-reveals, theme-switch, toasts-notices, loading-progress and every extra kind). tools-judge.json
// may add any catalogue kind (an option's catalogueKind), but only when its motion part was checked.
//
// Only controls a person can meet count: a control whose visibility is "hidden", or one marked ignored (inside
// signature.ignoreSelectors; stored graphs do not carry the mark today), is left out. Folded controls count.
import { primaryEntries } from '../judge/cta-primary.ts';
import type { ToolsJudgeFile } from '../judge/tools-judge.ts';
import type { UiLawsSample } from '../ui-laws.ts';
import type { Control, Graph, State } from '../model.ts';

export const KIND_STATUSES = ['detected', 'not-seen', 'ask-the-person'] as const;
export type KindStatus = (typeof KIND_STATUSES)[number];

/** The kinds stored data can show, each from the fields named in detectKinds. */
export const DETECTABLE_KINDS = [
  'solid-buttons', 'outline-buttons', 'text-links', 'tabs-navigation', 'dialogs-menus', 'form-feedback', 'rows-lists', 'page-changes',
] as const;

/** A repeating group of at least this many controls on one state is a list of rows. */
export const ROWS_MIN = 6;
/** How many sample controls a detected kind keeps. */
export const SAMPLES_MAX = 3;

/** One field a kind was detected from, and on how many states it held. */
export interface KindFrom {
  field: string;
  states: number;
  note?: string;
}

export interface Detection {
  from: KindFrom[];
  /** Controls that show the kind, in graph order (unscrubbed: the offer scrubs them). */
  samples: { state: State; control: Control }[];
}

/** The part of contrast.json read here (as src/judge/cta-primary.ts reads it). */
interface ContrastLike {
  themes?: unknown;
  states?: Record<string, Record<string, { status?: unknown; uiLaws?: UiLawsSample | null } | null> | null>;
}

const MENU_ROLES = new Set(['menuitem', 'menuitemcheckbox', 'menuitemradio']);
export const NO_CONTRAST_NOTE = 'the contrast pass did not run (no contrast.json with an ok UI-law sample), so both button kinds are offered';

const usable = (c: Control): boolean => c.visibility !== 'hidden' && (c as { ignored?: unknown }).ignored !== true;

/** Per state id, the action names of every ok UI-law sample (all themes the report lists). Empty when none. */
/**
 * Per state with an ok UI-law sample: the names of its ActionFills and the sampled viewport height (the tallest over
 * the themes). ActionFill covers the first viewport only, so a button lower down is unknown, not outline.
 */
function sampledActions(contrast: unknown): Map<string, { names: Set<string>; height: number }> {
  const c = (contrast ?? {}) as ContrastLike;
  const themes = Array.isArray(c.themes) ? c.themes.filter((t): t is string => typeof t === 'string') : [];
  const out = new Map<string, { names: Set<string>; height: number }>();
  for (const [id, byTheme] of Object.entries(c.states && typeof c.states === 'object' ? c.states : {})) {
    for (const t of themes) {
      const r = byTheme?.[t];
      if (r?.status !== 'ok' || !r.uiLaws || !Array.isArray(r.uiLaws.actions)) continue;
      const s = out.get(id) ?? { names: new Set<string>(), height: 0 };
      for (const a of r.uiLaws.actions) if (typeof a?.name === 'string') s.names.add(a.name);
      const h = r.uiLaws.viewport?.height;
      if (typeof h === 'number' && Number.isFinite(h) && h > s.height) s.height = h;
      out.set(id, s);
    }
  }
  return out;
}

/**
 * The kinds the graph shows, by kind id. `contrast` is contrast.json beside the run (or null), `threshold` the primary
 * threshold (primaryThreshold of measures.json), `judge` tools-judge.json (or null), `catalogueKinds` the pinned
 * catalogue's kind ids (tools-judge.json may name only those).
 */
export function detectKinds(g: Graph, contrast: unknown, threshold: number, judge: ToolsJudgeFile | null, catalogueKinds: readonly string[]): Map<string, Detection> {
  const out = new Map<string, Detection>();
  const add = (kind: string, field: string, hits: { state: State; control: Control | null }[], note?: string): void => {
    const states = new Set(hits.map((h) => h.state.id));
    if (states.size === 0) return;
    const d = out.get(kind) ?? { from: [], samples: [] };
    d.from.push({ field, states: states.size, ...(note ? { note } : {}) });
    for (const h of hits) {
      if (!h.control || d.samples.length >= SAMPLES_MAX) continue;
      if (!d.samples.some((s) => s.state.id === h.state.id && s.control.key === h.control!.key)) d.samples.push({ state: h.state, control: h.control });
    }
    out.set(kind, d);
  };
  /** Every usable control matching `p`, with its state. */
  const controls = (p: (c: Control, s: State) => boolean) => g.states.flatMap((s) => s.controls.filter((c) => usable(c) && p(c, s)).map((c) => ({ state: s, control: c })));
  const statesWhere = (p: (s: State) => boolean) => g.states.filter(p).map((s) => ({ state: s, control: null }));

  // Buttons: solid or outline from contrast.json's ActionFill when the contrast pass ran, else both.
  const buttons = controls((c) => c.role === 'button');
  const sampled = sampledActions(contrast);
  const known = new Set(g.states.map((s) => s.id));
  if (![...sampled.keys()].some((id) => known.has(id))) {
    add('solid-buttons', 'Control.role=button', buttons, NO_CONTRAST_NOTE);
    add('outline-buttons', 'Control.role=button', buttons, NO_CONTRAST_NOTE);
  } else {
    const primary = primaryEntries(contrast, threshold);
    type Hit = { state: State; control: Control | null };
    const solid = g.states.filter((s) => primary[s.id]?.length).flatMap((s): Hit[] => {
      const names = new Set(primary[s.id]);
      const named = s.controls.filter((c) => usable(c) && names.has(c.name)).map((c) => ({ state: s, control: c }));
      return named.length ? named : [{ state: s, control: null }];
    });
    add('solid-buttons', 'contrast.json ActionFill', solid);
    // Outline: a button inside the sampled first viewport whose name is in no ActionFill. One below the fold was not
    // sampled (ActionFill covers the first viewport only), so it counts as neither.
    add('outline-buttons', 'Control.role=button named in no ActionFill', buttons.filter((b) => {
      const s = sampled.get(b.state.id);
      return !!s && b.control.box.y < s.height && !s.names.has(b.control.name);
    }));
  }

  add('text-links', 'Control.role=link outside nav', controls((c) => c.role === 'link' && c.navLandmark === null));

  add('tabs-navigation', 'Control.role=tab', controls((c) => c.role === 'tab'));
  add('tabs-navigation', 'State.selectedTabs', statesWhere((s) => s.selectedTabs.length > 0));
  add('tabs-navigation', 'Control.navLandmark', controls((c) => c.navLandmark !== null));

  add('dialogs-menus', 'Control.role=menuitem', controls((c) => MENU_ROLES.has(c.role)));
  add('dialogs-menus', 'Control.inDialog', controls((c) => c.inDialog));
  add('dialogs-menus', 'State.dialogs', statesWhere((s) => s.dialogs.length > 0));

  // Form feedback: a state with a text box and a control the safety layer holds back as a form submit.
  add('form-feedback', 'Control.role=textbox, form-submit', g.states.flatMap((s) => {
    const box = s.controls.filter((c) => usable(c) && c.role === 'textbox');
    const submit = s.controls.filter((c) => usable(c) && c.risk === 'form-submit');
    return box.length && submit.length ? [...box, ...submit].map((c) => ({ state: s, control: c })) : [];
  }));

  // Rows: ROWS_MIN or more usable controls sharing one repeating group on one state.
  add('rows-lists', 'Control.groupId', g.states.flatMap((s) => {
    const groups = new Map<string, Control[]>();
    for (const c of s.controls) if (usable(c) && c.groupId !== null) groups.set(c.groupId, [...(groups.get(c.groupId) ?? []), c]);
    return [...groups.values()].filter((cs) => cs.length >= ROWS_MIN).flatMap((cs) => cs.map((c) => ({ state: s, control: c })));
  }));

  if (g.states.length > 1) add('page-changes', 'graph.states', statesWhere(() => true));

  // tools-judge.json: the catalogue kind of each motion option, only when its motion part was checked.
  if (judge?.motion?.status === 'checked') {
    const byId = new Map(g.states.map((s) => [s.id, s]));
    const hits = new Map<string, { state: State; control: null }[]>();
    const seen = (kind: unknown, stateId: unknown) => {
      if (typeof kind !== 'string' || !catalogueKinds.includes(kind)) return;
      const s = typeof stateId === 'string' ? byId.get(stateId) : undefined;
      if (s) hits.set(kind, [...(hits.get(kind) ?? []), { state: s, control: null }]);
    };
    for (const sc of judge.motion.screens ?? []) for (const o of sc.options ?? []) seen(o.catalogueKind, sc.state);
    for (const o of judge.motion.ranked ?? []) seen(o.catalogueKind, o.state);
    for (const kind of catalogueKinds) if (hits.has(kind)) add(kind, 'tools-judge catalogueKind', hits.get(kind)!);
  }
  return out;
}

/** The status of a catalogue kind, given what was detected. */
export function kindStatus(kind: string, detected: ReadonlyMap<string, Detection>): KindStatus {
  if (detected.has(kind)) return 'detected';
  return (DETECTABLE_KINDS as readonly string[]).includes(kind) ? 'not-seen' : 'ask-the-person';
}
