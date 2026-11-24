// Guide: answer "how do I …" from a snapshot graph. Pure functions, no browser and no network.
// The HTTP server (guide-server.ts), the MCP server (guide-mcp.ts) and the page client
// (guide-client/guide.js) all speak the RouteAnswer shape below. docs/guide.md documents it.
import type { CrawlConfig, GuideConfig, GuideGoal, SignatureConfig, StateMatch } from './config.ts';
import { stateMatches } from './measure.ts';
import type { Box, Control, Edge, Graph, RiskKind, SelectorStrategy, State, Viewport } from './model.ts';
import { normalizeRoute } from './signature.ts';

export type GuideSettings = Pick<CrawlConfig, 'guide' | 'signature'> & { measure: Pick<CrawlConfig['measure'], 'flows'> };

// ---------- goals ----------

/** A goal the guide can route to: configured, from a key flow, or found by words in the graph. */
export interface GoalTarget {
  kind: 'goal' | 'flow' | 'screen' | 'control';
  name: string;
  description: string | null;
  /** 0..1. Configured names and aliases that match exactly score 1. */
  score: number;
  goal: StateMatch | null;
  /** Edge-label regex for the finishing control. */
  finalAction: string | null;
  /** For kind screen/control: the state ids that satisfy it. */
  stateIds?: string[];
  /** For kind control: the control key on each of those states (finishing action). */
  controlKey?: string;
}

function stem(w: string): string {
  if (w.length > 5 && w.endsWith('ing')) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith('ed')) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('es') && /(s|x|ch|sh)es$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

export function words(text: string, stop: Set<string> = new Set()): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => !stop.has(w)).map(stem);
}

/** Share of the query's words found in `text` (0..1). */
function overlap(query: string[], text: string): number {
  if (!query.length) return 0;
  const have = new Set(words(text));
  return query.filter((w) => have.has(w)).length / query.length;
}

function norm(s: string): string {
  return s.toLowerCase().replace(/\s+/g, ' ').trim();
}

function configuredGoals(s: GuideSettings): (GuideGoal & { kind: 'goal' | 'flow' })[] {
  const out: (GuideGoal & { kind: 'goal' | 'flow' })[] = s.guide.goals.map((g) => ({ ...g, kind: 'goal' as const }));
  if (s.guide.useFlows) {
    const taken = new Set(out.map((g) => norm(g.name)));
    for (const f of s.measure.flows) {
      // `steps` flows are label sequences, not destinations; only goal flows become guide goals.
      if (!f.goal || taken.has(norm(f.name))) continue;
      out.push({ kind: 'flow', name: f.name, description: f.description, goal: f.goal, finalAction: f.finalAction });
    }
  }
  return out;
}

/** Every goal the guide knows by name (for GET /goals and the MCP goal list). */
export function listGoals(s: GuideSettings): { name: string; kind: 'goal' | 'flow'; description: string | null; aliases: string[] }[] {
  return configuredGoals(s).map((g) => ({ name: g.name, kind: g.kind, description: g.description ?? null, aliases: g.aliases ?? [] }));
}

/**
 * Ranks goal targets for a query. Configured goals and flows match by name, alias and description;
 * then screens (title, headings, route, dialogs, tabs) and controls (accessible names, including
 * mapped-but-never-pressed ones) match by words. Returns best first.
 */
export function matchGoals(g: Graph, query: string, s: GuideSettings): GoalTarget[] {
  const stop = new Set(s.guide.stopWords.map((w) => w.toLowerCase()));
  const q = words(query, stop);
  const nq = norm(query);
  const out: GoalTarget[] = [];

  for (const c of configuredGoals(s)) {
    const names = [c.name, ...(c.aliases ?? [])];
    const exact = names.some((n) => norm(n) === nq);
    const score = exact ? 1 : Math.max(...names.map((n) => overlap(q, n)), 0.9 * overlap(q, c.description ?? ''));
    out.push({ kind: c.kind, name: c.name, description: c.description ?? null, score, goal: c.goal ?? null, finalAction: c.finalAction ?? null });
  }
  if (!q.length) return out.filter((t) => t.score >= 1).sort((a, b) => b.score - a.score);

  // Screens. Weight what a person reads (headings, title) over the route.
  const screens = new Map<string, GoalTarget>();
  for (const st of g.states) {
    const route = st.route.replace(/[/?=&:#_-]+/g, ' ');
    const score = Math.max(
      overlap(q, st.headings.join(' ')),
      overlap(q, st.title),
      overlap(q, [...st.dialogs, ...st.selectedTabs].join(' ')),
      0.9 * overlap(q, route),
      0.85 * overlap(q, `${st.title} ${st.headings.join(' ')} ${route}`),
    );
    if (score <= 0) continue;
    const label = st.dialogs[0] ?? st.headings[0] ?? (st.title || st.route);
    const key = `${label}|${st.route}`;
    const prev = screens.get(key);
    if (!prev || score > prev.score) screens.set(key, { kind: 'screen', name: label, description: st.route, score, goal: { id: st.id }, finalAction: null, stateIds: [st.id] });
    else if (score === prev.score) prev.stateIds!.push(st.id);
  }
  out.push(...screens.values());

  // Controls whose name says the thing ("Connect ad account", "Get started"). A control that leads
  // to a known state is already covered by that screen, so only controls without one count here.
  const leads = new Set(g.edges.filter((e) => e.to && e.activated).map((e) => `${e.from}|${e.action.controlKey}`));
  const controls = new Map<string, GoalTarget>();
  for (const st of g.states) {
    for (const c of st.controls) {
      if (c.visibility === 'hidden' || !c.name || leads.has(`${st.id}|${c.key}`)) continue;
      const score = 0.95 * overlap(q, c.name);
      if (score <= 0) continue;
      const key = `${c.role}|${norm(c.name)}`;
      const prev = controls.get(key);
      if (!prev || score > prev.score) controls.set(key, { kind: 'control', name: c.name, description: `${c.role} "${c.name}"`, score, goal: null, finalAction: null, stateIds: [st.id], controlKey: c.key });
      else if (score === prev.score) prev.stateIds!.push(st.id);
    }
  }
  out.push(...controls.values());

  const rank = { goal: 0, flow: 1, screen: 2, control: 3 } as const;
  return out.filter((t) => t.score > 0).sort((a, b) => b.score - a.score || rank[a.kind] - rank[b.kind]);
}

// ---------- where the person is ----------

export interface FromResolution {
  stateId: string;
  /** id: exact state signature; route: the URL's normalized route matched a state; start: no `from`
   * given; unknown: `from` matched nothing, so the route starts at the start screen. */
  how: 'id' | 'route' | 'start' | 'unknown';
  input: string | null;
}

export function startState(g: Graph): State {
  return g.states.find((s) => s.depth === 0) ?? g.states[0];
}

/**
 * Resolves `from`: a state signature (16 hex chars, as the client tracks it along a route), or a
 * URL / path. A route can hold several states (open menus, dialogs, tabs); the base one wins: no
 * dialog, then the shallowest.
 */
export function resolveFrom(g: Graph, from: string | null | undefined, sig: Pick<SignatureConfig, 'ignoreQueryParams'>): FromResolution {
  const input = from?.trim() || null;
  if (!input) return { stateId: startState(g).id, how: 'start', input };
  const byId = g.states.find((s) => s.id === input);
  if (byId) return { stateId: byId.id, how: 'id', input };
  let route: string | null = null;
  try {
    route = normalizeRoute(new URL(input, g.snapshot.startUrl).href, sig);
  } catch {
    route = null;
  }
  const candidates = g.states
    .filter((s) => s.route === route)
    .sort((a, b) => a.dialogs.length - b.dialogs.length || a.selectedTabs.length - b.selectedTabs.length || a.depth - b.depth);
  if (candidates.length) return { stateId: candidates[0].id, how: 'route', input };
  return { stateId: startState(g).id, how: 'unknown', input };
}

// ---------- routes ----------

export interface StepControl {
  key: string;
  role: string;
  name: string;
  tag: string;
  selector: SelectorStrategy;
  /** Playwright locator for agents (Playwright MCP, tests). */
  playwright: string;
  href: string | null;
  box: Box;
  visibility: Control['visibility'];
  /** e.g. "top right", "middle center, below the fold", "inside the “Details” dialog". */
  placement: string;
  inDialog: boolean;
}

export interface StepState {
  stateId: string;
  route: string;
  title: string;
  entryUrl: string | null;
}

export interface Step {
  n: number;
  action: 'click' | 'select' | 'type' | 'navigate';
  instruction: string;
  /** null for navigate steps. */
  control: StepControl | null;
  /** select: the option value and label; navigate: the URL. Never the crawler's typed text. */
  value: string | null;
  valueLabel: string | null;
  from: StepState;
  /** null for the finishing step on a control that was never pressed. */
  to: StepState | null;
  /** Set on mapped-but-never-pressed controls. A person may press them; an agent must not. */
  risk: RiskKind | null;
  /** False when an agent must leave this one to the person (risky). The guide never presses anything. */
  agentMayActivate: boolean;
  /** The finishing step: the goal is reached by pressing this control. */
  final: boolean;
  /** The edge was inferred from a link href rather than performed during the crawl. */
  inferred: boolean;
}

export interface RouteAnswer {
  found: boolean;
  /** Why no route, when found is false. */
  reason: string | null;
  goal: { query: string; matched: Omit<GoalTarget, 'stateIds' | 'controlKey' | 'goal'> | null; alternatives: { kind: GoalTarget['kind']; name: string; score: number }[] };
  snapshot: { id: string; target: string; role: string; viewport: string; appVersion: string | null; finishedAt: string | null };
  from: FromResolution & { route: string; title: string };
  /** States the person passes through, from the start state to the goal (ids). */
  path: string[];
  steps: Step[];
}

function q(s: string): string {
  return `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

export function playwrightLocator(c: Pick<Control, 'role' | 'name' | 'selector'>): string {
  const base = c.name ? `getByRole(${q(c.role)}, { name: ${q(c.name)}, exact: true })` : c.selector.testId ? `getByTestId(${q(c.selector.testId)})` : `locator(${q(c.selector.css)})`;
  return c.name && c.selector.nth > 0 ? `${base}.nth(${c.selector.nth})` : base;
}

export function placement(c: Pick<Control, 'box' | 'visibility' | 'inDialog'>, vp: Pick<Viewport, 'width' | 'height'>, dialog?: string): string {
  if (c.visibility === 'hidden') return 'hidden until something opens it';
  const cx = c.box.x + c.box.width / 2;
  const cy = c.box.y + c.box.height / 2;
  const h = cx < vp.width / 3 ? 'left' : cx < (2 * vp.width) / 3 ? 'center' : 'right';
  const vy = cy % vp.height;
  const v = vy < vp.height / 3 ? 'top' : vy < (2 * vp.height) / 3 ? 'middle' : 'bottom';
  const parts = [`${v} ${h}`];
  if (c.visibility === 'folded') parts.push(c.box.y >= vp.height ? 'below the fold' : 'off to the side');
  if (c.inDialog) parts.push(dialog ? `in the “${dialog}” dialog` : 'in a dialog');
  return parts.join(', ');
}

const ROLE_WORD: Record<string, string> = {
  link: 'link', button: 'button', tab: 'tab', menuitem: 'menu item', menuitemcheckbox: 'menu item', menuitemradio: 'menu item',
  checkbox: 'checkbox', radio: 'option', switch: 'switch', combobox: 'menu', option: 'option', treeitem: 'item', textbox: 'field', searchbox: 'search field',
};

function instruction(e: Edge, c: Control | undefined, where: string | null): string {
  const what = c ? `${c.name ? `“${c.name}”` : 'the unnamed'} ${ROLE_WORD[c.role] ?? c.role}` : 'the control';
  const at = where ? ` (${where})` : '';
  switch (e.action.type) {
    case 'navigate': return `Go to ${e.action.value}`;
    case 'select': {
      const opt = optionLabel(e);
      return `Choose ${opt ? `“${opt}”` : 'an option'} in ${what}${at}`;
    }
    case 'type': return `Type in ${what}${at}`;
    default: return `${c?.role === 'checkbox' || c?.role === 'switch' ? 'Toggle' : 'Click'} ${what}${at}`;
  }
}

function optionLabel(e: Edge): string | null {
  // The crawler labels select edges `select combobox "Region" = "eu"`; option labels are not stored
  // on the control, so take the label text when present, else the value.
  const m = /= "(.*)"$/.exec(e.label);
  return m ? m[1] : (e.action.value ?? null);
}

function stepState(s: State): StepState {
  return { stateId: s.id, route: s.route, title: s.title, entryUrl: s.entryUrl };
}

function buildStep(n: number, e: Edge, g: Graph, byId: Map<string, State>, final: boolean): Step {
  const from = byId.get(e.from)!;
  const c = e.action.controlKey ? from.controls.find((x) => x.key === e.action.controlKey) : undefined;
  const where = c ? placement(c, g.snapshot.viewport, from.dialogs[0]) : null;
  const to = e.to ? byId.get(e.to) ?? null : null;
  const risk = e.risk ?? c?.risk ?? null;
  return {
    n,
    action: e.action.type,
    instruction: instruction(e, c, where),
    control: c
      ? { key: c.key, role: c.role, name: c.name, tag: c.tag, selector: c.selector, playwright: playwrightLocator(c), href: c.href, box: c.box, visibility: c.visibility, placement: where!, inDialog: c.inDialog }
      : null,
    value: e.action.type === 'select' || e.action.type === 'navigate' ? e.action.value : null,
    valueLabel: e.action.type === 'select' ? optionLabel(e) : null,
    from: stepState(from),
    to: to ? stepState(to) : null,
    risk,
    agentMayActivate: !risk,
    final,
    inferred: e.note === 'inferred-from-href',
  };
}

/** Edges a person can follow: they lead to another known state. */
function forward(g: Graph): Map<string, Edge[]> {
  const out = new Map<string, Edge[]>();
  for (const e of g.edges) {
    if (!e.to || e.to === e.from) continue;
    const l = out.get(e.from) ?? [];
    l.push(e);
    out.set(e.from, l);
  }
  return out;
}

/**
 * Fewest steps from `from` to a state in `goals`. Ties go to performed edges over inferred ones,
 * then to recorded edge order, so answers are stable across calls.
 */
export function shortestRoute(g: Graph, from: string, goals: Set<string>): Edge[] | null {
  if (goals.has(from)) return [];
  const fwd = forward(g);
  for (const l of fwd.values()) l.sort((a, b) => Number(a.note === 'inferred-from-href') - Number(b.note === 'inferred-from-href'));
  const known = new Set(g.states.map((s) => s.id));
  const prev = new Map<string, Edge>();
  const seen = new Set([from]);
  let frontier = [from];
  while (frontier.length) {
    const next: string[] = [];
    for (const cur of frontier) {
      for (const e of fwd.get(cur) ?? []) {
        const to = e.to!;
        if (seen.has(to) || !known.has(to)) continue;
        seen.add(to);
        prev.set(to, e);
        if (goals.has(to)) {
          const path: Edge[] = [];
          for (let at = to; at !== from; at = prev.get(at)!.from) path.unshift(prev.get(at)!);
          return path;
        }
        next.push(to);
      }
    }
    frontier = next;
  }
  return null;
}

/** Goal states and, when the goal finishes on a control, the finishing edge per state. */
function goalStates(g: Graph, t: GoalTarget): { states: Set<string>; finish: Map<string, Edge> } {
  const finish = new Map<string, Edge>();
  let states = new Set<string>(t.stateIds ?? (t.goal ? g.states.filter((s) => stateMatches(s, t.goal!)).map((s) => s.id) : g.states.map((s) => s.id)));
  if (t.kind === 'control' && t.controlKey) {
    for (const id of states) {
      const st = g.states.find((s) => s.id === id)!;
      const c = st.controls.find((x) => x.key === t.controlKey)!;
      const e = g.edges.find((x) => x.from === id && x.action.controlKey === t.controlKey);
      finish.set(id, e ?? { from: id, to: null, action: { type: 'click', controlKey: c.key, value: null }, label: `click ${c.role} "${c.name}"`, activated: false, risk: c.risk, targetUrl: c.href, note: null });
    }
  } else if (t.finalAction) {
    const re = new RegExp(t.finalAction, 'i');
    for (const e of g.edges) if (states.has(e.from) && re.test(e.label) && !finish.has(e.from)) finish.set(e.from, e);
    states = new Set(finish.keys());
  }
  return { states, finish };
}

export interface RouteQuery {
  goal: string;
  from?: string | null;
}

function snapshotInfo(g: Graph): RouteAnswer['snapshot'] {
  const s = g.snapshot;
  return { id: s.id, target: s.target, role: s.role, viewport: s.viewport.name, appVersion: s.appVersion, finishedAt: s.finishedAt };
}

/** The answer to "how do I <goal>" from where the person is now. */
export function route(g: Graph, rq: RouteQuery, s: GuideSettings): RouteAnswer {
  const byId = new Map(g.states.map((st) => [st.id, st]));
  const from = resolveFrom(g, rq.from, s.signature);
  const fromState = byId.get(from.stateId)!;
  const ranked = matchGoals(g, rq.goal, s);
  const viable = ranked.filter((t) => t.score >= s.guide.minScore);
  const base = {
    snapshot: snapshotInfo(g),
    from: { ...from, route: fromState.route, title: fromState.title },
  };
  const alt = (list: GoalTarget[]) => list.slice(0, s.guide.maxAlternatives).map((t) => ({ kind: t.kind, name: t.name, score: round(t.score) }));
  if (!viable.length) {
    return { ...base, found: false, reason: rq.goal.trim() ? 'no goal matches' : 'goal is required', goal: { query: rq.goal, matched: null, alternatives: alt(ranked) }, path: [], steps: [] };
  }

  // Take the best-scoring goal that can be reached; remember why the others could not.
  let firstFail: string | null = null;
  for (const t of viable) {
    const { states, finish } = goalStates(g, t);
    if (!states.size) {
      firstFail ??= t.finalAction ? `“${t.name}”: no screen has the finishing control /${t.finalAction}/` : `“${t.name}”: no screen in this snapshot matches it`;
      continue;
    }
    const path = shortestRoute(g, from.stateId, states);
    if (!path) {
      firstFail ??= `“${t.name}”: not reachable from ${fromState.route}`;
      continue;
    }
    const end = path.length ? path[path.length - 1].to! : from.stateId;
    const steps = path.map((e, i) => buildStep(i + 1, e, g, byId, false));
    const fin = finish.get(end);
    if (fin) steps.push(buildStep(steps.length + 1, fin, g, byId, true));
    const { stateIds: _s, controlKey: _c, goal: _g, ...matched } = t;
    return {
      ...base,
      found: true,
      reason: null,
      goal: { query: rq.goal, matched: { ...matched, score: round(t.score) }, alternatives: alt(viable.filter((x) => x !== t)) },
      path: [from.stateId, ...path.map((e) => e.to!)],
      steps,
    };
  }
  return { ...base, found: false, reason: firstFail, goal: { query: rq.goal, matched: null, alternatives: alt(viable) }, path: [], steps: [] };
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Plain-text answer for chat and the CLI: numbered steps. */
export function routeText(a: RouteAnswer): string {
  if (!a.found) {
    const alts = a.goal.alternatives.length ? ` Did you mean: ${a.goal.alternatives.map((x) => `“${x.name}”`).join(', ')}?` : '';
    return `I can't find a way to “${a.goal.query}” (${a.reason}).${alts}`;
  }
  const head = `To ${a.goal.matched!.kind === 'goal' || a.goal.matched!.kind === 'flow' ? a.goal.matched!.name : `reach “${a.goal.matched!.name}”`}`;
  if (!a.steps.length) return `${head}: you are already there.`;
  const lines = a.steps.map((st) => `${st.n}. ${st.instruction}${st.final && st.risk ? ' — this one is yours to press' : ''}`);
  return `${head} (${a.steps.length} step${a.steps.length === 1 ? '' : 's'}):\n${lines.join('\n')}`;
}

// ---------- several snapshots ----------

/** Picks the snapshot for a role and viewport. Defaults: the first role loaded, desktop if present. */
export function pickSnapshot(graphs: Graph[], role?: string | null, viewport?: string | null): Graph | null {
  if (!graphs.length) return null;
  const r = role || graphs[0].snapshot.role;
  let list = graphs.filter((g) => g.snapshot.role === r);
  if (viewport) list = list.filter((g) => g.snapshot.viewport.name === viewport);
  if (!list.length) return null;
  if (!viewport) return list.find((g) => g.snapshot.viewport.name === 'desktop') ?? list[0];
  return list[0];
}

export type { GuideConfig };
