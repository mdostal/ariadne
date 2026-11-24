// Contract C7, walkthrough half: goal-directed walkthroughs towards declared flows (`--mode flows`,
// `--mode full --flows-first`; D10 part 4) and walkthroughs.json. Rules: docs/flows.md
// ("Walkthroughs") and docs/decisions.md D10.
//
// The crawler owns one WalkthroughTracker. It scores every pushed state (the frontier's goal part),
// records a flow as reached the first time a new state matches its `to` (and its `via` stops, in
// order, along the state's discovery chain), counts explores without a new best goal score per flow
// (the plateau) and then switches the flow to its fallback feature. It never chooses an action and
// never presses anything: a flow whose `to.control` is risky is reached by observing the control.
//
// R2 (determinism): every score is a pure function of a state, the flows and the live feature map;
// the plateau bookkeeping depends only on the order states were added and explored, which the
// checkpoint preserves. The best-so-far scores are rebuilt from the graph's state order on resume.
//
// LiveFeatureMap is the live approximation of features.json (R13): nav entries of depth <= 1 states
// give routePrefix -> navLabel, and liveFeatureOf(route) = featureIdFor(routePrefixOf(route, base),
// navLabel or null), the one id function of src/measure/features.ts.
//
// Pure module apart from writeWalkthroughs: no Playwright, node:sqlite or path resolution from its
// own location (src/read imports its types and version).
import { join } from 'node:path';
import type { FlowDecl, FlowId, JoinedFlowDecl } from '../measure/config.ts';
import { featureIdFor, routeBaseOf, routePrefixOf, type FeatureId } from '../measure/features.ts';
import { matchablePageFromState, matches, type StateMatcher, type TextPattern } from '../measure/matcher.ts';
import type { ActionRef, Control, State } from '../model.ts';
import { writePrivateAtomic } from '../paths.ts';
import { normalizeName, normalizeRoute } from '../signature.ts';

// ---------- C7 (verbatim) ----------

export interface Walkthrough {
  flowId: FlowId; status: 'reached' | 'not-found' | 'pending';
  reachedState: string | null; path: ActionRef[]; statesExplored: number;
  fallbackUsed: boolean; featureId: FeatureId | null;
}
export interface WalkthroughsFile { walkthroughsVersion: 1; snapshotId: string; walkthroughs: Walkthrough[] }

/** The one walkthroughs.json format version this code reads and writes. */
export const WALKTHROUGHS_VERSION = 1;

/**
 * Additive to C8 (crawl-mode-flows): the plateau bookkeeping of one flow, kept in
 * CheckpointV2.flowProgress so a resumed crawl continues the same count. `stale` counts finished
 * explores since the flow's best goal score last rose; `fallback` is set once it reached
 * frontier.plateau, with the feature (and its route prefix) the fallback expands.
 */
export interface FlowProgress {
  flowId: FlowId; stale: number; fallback: boolean;
  fallbackFeature: FeatureId | null; fallbackPrefix: string | null;
}

// ---------- terms ----------

/** Lower-cased word tokens of `text` (normalizeName, split on non-alphanumerics), at least 3 characters long. */
export function tokensOf(text: string): string[] {
  return normalizeName(text.replace(/\*/g, ' ')).split(/[^\p{L}\p{N}]+/u).filter((t) => t.length >= 3);
}

function patternTokens(p: TextPattern | undefined): string[] {
  return typeof p === 'string' ? tokensOf(p) : []; // a `{ re }` pattern contributes no terms
}

function matcherTokens(m: StateMatcher): string[] {
  return [m.route, m.title, m.heading, m.dialog, m.control?.name].flatMap(patternTokens);
}

/**
 * The goal terms of a flow: the tokens of every string TextPattern in `to` and each `via` stop
 * (route, title, heading, dialog, control.name), '*' stripped, deduplicated in first-seen order.
 * Regex patterns contribute none.
 */
export function termsOf(flow: Pick<FlowDecl, 'to' | 'via'>): string[] {
  return [...new Set([flow.to, ...(flow.via ?? [])].flatMap(matcherTokens))];
}

/** The literal part of a string route pattern: everything before its first '*'. Null for a regex, or when it does not start with '/'. */
export function routeLiteral(p: TextPattern | undefined): string | null {
  if (typeof p !== 'string') return null;
  const lit = p.split('*', 1)[0];
  return lit.startsWith('/') ? lit : null;
}

/** A state's tokens: its route, title and headings, and the name of the control that discovered it (State.via on its parent). */
export function stateTokens(st: Pick<State, 'route' | 'title' | 'headings'>, via: string | null): Set<string> {
  return new Set([st.route, st.title, ...st.headings, ...(via === null ? [] : [via])].flatMap(tokensOf));
}

// ---------- the live feature map ----------

/** A nav entry of a state: a non-hidden, non-risky, same-origin link inside a navigation landmark. */
function liveNavEntry(c: Control, origin: string, base: string): { prefix: string; label: string | null } | null {
  if (c.navLandmark === null || c.visibility === 'hidden' || c.risk !== null || c.href === null) return null;
  let url: URL;
  try {
    url = new URL(c.href);
  } catch {
    return null;
  }
  if (url.origin !== origin) return null;
  return { prefix: routePrefixOf(normalizeRoute(url.href, { ignoreQueryParams: [] }), base), label: c.name.trim() || null };
}

/**
 * routePrefix -> navLabel from the nav links of states at depth <= 1, in state order (navLandmark
 * index, then control order within a state); the first entry per prefix names it, as in
 * deriveFeatures. Links only: a nav button without an href needs the edge it led to, which
 * features.json (written at finish, authoritative) takes into account.
 */
export class LiveFeatureMap {
  readonly base: string;
  private readonly origin: string;
  private labels = new Map<string, string | null>();

  constructor(startUrl: string) {
    this.base = routeBaseOf(startUrl);
    this.origin = new URL(startUrl).origin;
  }

  /** Adds the nav entries of `st` when it is at depth <= 1. Returns true when a new prefix was learned. */
  observe(st: Pick<State, 'depth' | 'controls'>): boolean {
    if (st.depth > 1) return false;
    let learned = false;
    const ordered = st.controls
      .map((c, i) => ({ c, i }))
      .filter(({ c }) => c.navLandmark !== null)
      .sort((a, b) => (a.c.navLandmark as number) - (b.c.navLandmark as number) || a.i - b.i);
    for (const { c } of ordered) {
      const e = liveNavEntry(c, this.origin, this.base);
      if (e && !this.labels.has(e.prefix)) {
        this.labels.set(e.prefix, e.label);
        learned = true;
      }
    }
    return learned;
  }

  /** Rebuilds the map from `states` in order (their depths as they stand now). Returns true when it changed. */
  rebuild(states: readonly Pick<State, 'depth' | 'controls'>[]): boolean {
    const before = JSON.stringify([...this.labels]);
    this.labels.clear();
    for (const s of states) this.observe(s);
    return JSON.stringify([...this.labels]) !== before;
  }

  prefixOf(route: string): string {
    return routePrefixOf(route, this.base);
  }

  /** The live feature of a route: featureIdFor(routePrefixOf(route, base), its nav label or null). */
  featureOf(route: string): FeatureId {
    const prefix = this.prefixOf(route);
    return featureIdFor(prefix, this.labels.get(prefix) ?? null);
  }
}

// ---------- the tracker ----------

interface CompiledFlow {
  flow: FlowDecl;
  terms: string[];
  /** routePrefixOf(the literal part of to.route), or null without a string to.route. */
  toPrefix: string | null;
}

/** What the tracker reads of the crawl: the states by id and the live feature map. */
export interface TrackerEnv {
  states: ReadonlyMap<string, State>;
  live: LiveFeatureMap;
  /** frontier.plateau: explores without a new best goal score before a flow falls back. */
  plateau: number;
  log: (m: string) => void;
}

/** The goal-score bonus for a state in the route prefix of a flow's to.route (route-prefix progress). */
export const PREFIX_BONUS = 0.5;

export class WalkthroughTracker {
  private readonly flows: CompiledFlow[];
  private readonly walks = new Map<FlowId, Walkthrough>();
  private readonly progress = new Map<FlowId, FlowProgress>();
  /** Best plain score per flow over every state so far, and the first state that scored it. */
  private best = new Map<FlowId, { score: number; state: string }>();
  /** The best scores as they stood before the first child of `lastParent` was added. */
  private bestBefore = new Map<FlowId, number>();
  private lastParent: string | null = null;

  constructor(flows: readonly FlowDecl[], private readonly env: TrackerEnv) {
    this.flows = flows.map((flow) => {
      const lit = routeLiteral(flow.to.route);
      return { flow, terms: termsOf(flow), toPrefix: lit === null ? null : env.live.prefixOf(lit) };
    });
    for (const { flow } of this.flows) {
      this.walks.set(flow.id, { flowId: flow.id, status: 'pending', reachedState: null, path: [], statesExplored: 0, fallbackUsed: false, featureId: null });
      this.progress.set(flow.id, { flowId: flow.id, stale: 0, fallback: false, fallbackFeature: null, fallbackPrefix: null });
    }
  }

  get size(): number {
    return this.flows.length;
  }

  /** True when there is at least one flow and every one is reached. */
  get allReached(): boolean {
    return this.flows.length > 0 && this.flows.every(({ flow }) => this.walks.get(flow.id)!.status === 'reached');
  }

  private unreached(): CompiledFlow[] {
    return this.flows.filter(({ flow }) => this.walks.get(flow.id)!.status !== 'reached');
  }

  /**
   * Takes the walkthroughs and plateau progress of a checkpoint, by flow id: a flow declared now but
   * not then starts pending, one no longer declared is dropped. Then rebuilds the best scores from
   * `states` in discovery order.
   */
  restore(walks: readonly Walkthrough[] | null | undefined, progress: readonly FlowProgress[] | null | undefined, states: readonly State[]): void {
    for (const w of walks ?? []) {
      if (this.walks.has(w.flowId)) this.walks.set(w.flowId, { ...w, path: w.path.map((a) => ({ ...a })) });
    }
    for (const p of progress ?? []) {
      if (this.progress.has(p.flowId)) this.progress.set(p.flowId, { ...p });
    }
    this.best.clear();
    this.bestBefore.clear();
    this.lastParent = null;
    for (const s of states) this.track(s);
  }

  /** The name of the control that discovered `st` (its parent's control for State.via), or null. */
  private viaName(st: State): string | null {
    if (!st.parent || !st.via) return null;
    const parent = this.env.states.get(st.parent);
    return parent?.controls.find((c) => c.key === st.via!.controlKey)?.name ?? null;
  }

  /** A flow's plain score: |terms ∩ stateTokens| / |terms| (0 without terms), + PREFIX_BONUS in its to.route prefix. */
  private plainScore(f: CompiledFlow, st: State, tokens: Set<string>): number {
    let s = 0;
    if (f.terms.length > 0) s = f.terms.filter((t) => tokens.has(t)).length / f.terms.length;
    if (f.toPrefix !== null && this.env.live.prefixOf(st.route) === f.toPrefix) s += PREFIX_BONUS;
    return s;
  }

  /**
   * goalScore (before weights.goal): the max over unreached flows of the plain score. A flow in
   * fallback scores 1 for a state in its fallback feature (full-mode order within the feature) and
   * its plain score elsewhere. 0 without unreached flows.
   */
  score(stateId: string): number {
    const st = this.env.states.get(stateId);
    const open = this.unreached();
    if (!st || open.length === 0) return 0;
    const tokens = stateTokens(st, this.viaName(st));
    let max = 0;
    for (const f of open) {
      const p = this.progress.get(f.flow.id)!;
      const s = p.fallback && p.fallbackPrefix !== null && this.env.live.prefixOf(st.route) === p.fallbackPrefix ? 1 : this.plainScore(f, st, tokens);
      if (s > max) max = s;
    }
    return max;
  }

  /** Best-so-far bookkeeping for a state just added (in discovery order). */
  private track(st: State): void {
    if (st.parent !== null && st.parent !== this.lastParent) {
      // The first child of a new explore: the best scores before it are what that explore must beat.
      this.lastParent = st.parent;
      this.bestBefore = new Map([...this.best].map(([k, v]) => [k, v.score]));
    }
    const tokens = stateTokens(st, this.viaName(st));
    for (const f of this.flows) {
      const s = this.plainScore(f, st, tokens);
      const b = this.best.get(f.flow.id);
      if (!b || s > b.score) this.best.set(f.flow.id, { score: s, state: st.id });
    }
  }

  /** The states from the start down to `st` (its discovery chain), or null when the chain is broken. */
  private chain(st: State): State[] | null {
    const out: State[] = [st];
    const seen = new Set([st.id]);
    for (let p = st.parent; p !== null; ) {
      const s = this.env.states.get(p);
      if (!s || seen.has(p)) return null;
      seen.add(p);
      out.push(s);
      p = s.parent;
    }
    return out.reverse();
  }

  /**
   * A state was just added. Updates the best scores and returns the flows it reaches: `to` matches it
   * and the flow's `from` (when declared, an implicit first stop: the walk starts at the start state
   * and must pass a `from` state first), then every `via` stop, matched in order along its discovery
   * chain (a state may satisfy several stops, the start and the state itself included). `explored`
   * is the explores begun so far.
   */
  onStateAdded(st: State, explored: number): FlowId[] {
    this.track(st);
    return this.reach(st, this.unreached(), explored);
  }

  /** The flows of `open` that `st` reaches (see onStateAdded), marked reached. */
  private reach(st: State, open: readonly CompiledFlow[], explored: number): FlowId[] {
    const reached: FlowId[] = [];
    let chain: State[] | null | undefined;
    for (const f of open) {
      if (!matches(f.flow.to, matchablePageFromState(st))) continue;
      chain ??= this.chain(st);
      if (chain === null) continue;
      const via = [...(f.flow.from ? [f.flow.from] : []), ...(f.flow.via ?? [])];
      let i = 0;
      for (const s of chain) {
        const page = matchablePageFromState(s);
        while (i < via.length && matches(via[i], page)) i++;
      }
      if (i < via.length) continue;
      const w = this.walks.get(f.flow.id)!;
      Object.assign(w, {
        status: 'reached', reachedState: st.id, statesExplored: explored,
        path: chain.slice(1).map((s) => ({ ...s.via! })), featureId: this.env.live.featureOf(st.route),
      });
      reached.push(f.flow.id);
      this.env.log(`  = walkthrough ${f.flow.id} reached at ${st.id} after ${explored} explores${w.fallbackUsed ? ' (fallback)' : ''}`);
    }
    return reached;
  }

  /**
   * Adds flows declared mid-crawl (target-overlay-cli: the overlay's accepted flows), after the ones
   * the tracker has, in order; a flow whose id it already walks is skipped (the measure config wins).
   * Each starts pending; the best scores are rebuilt from `states` in discovery order (as restore()
   * does), and a flow an existing state already reaches is marked reached by the first such state.
   * Returns the ids added.
   */
  addFlows(flows: readonly FlowDecl[], states: readonly State[], explored: number): FlowId[] {
    const added: CompiledFlow[] = [];
    for (const flow of flows) {
      if (this.walks.has(flow.id)) continue;
      const lit = routeLiteral(flow.to.route);
      const f: CompiledFlow = { flow, terms: termsOf(flow), toPrefix: lit === null ? null : this.env.live.prefixOf(lit) };
      this.flows.push(f);
      added.push(f);
      this.walks.set(flow.id, { flowId: flow.id, status: 'pending', reachedState: null, path: [], statesExplored: 0, fallbackUsed: false, featureId: null });
      this.progress.set(flow.id, { flowId: flow.id, stale: 0, fallback: false, fallbackFeature: null, fallbackPrefix: null });
    }
    if (added.length === 0) return [];
    this.best.clear();
    this.bestBefore.clear();
    this.lastParent = null;
    for (const s of states) this.track(s);
    for (const s of states) {
      const open = added.filter(({ flow }) => this.walks.get(flow.id)!.status !== 'reached');
      if (open.length === 0) break;
      this.reach(s, open, explored);
    }
    return added.map(({ flow }) => flow.id);
  }

  /**
   * An explore of `stateId` finished. For each unreached flow not yet in fallback: a new best score
   * among the states this explore added resets its plateau count, anything else adds one. At
   * frontier.plateau the flow falls back to its goal feature: the feature of to.route's prefix, else
   * the live feature of its best-scoring state so far. Returns the flows that fell back.
   */
  onExploreDone(stateId: string): FlowId[] {
    const fell: FlowId[] = [];
    for (const f of this.unreached()) {
      const p = this.progress.get(f.flow.id)!;
      if (p.fallback) continue;
      const improved = this.lastParent === stateId && (this.best.get(f.flow.id)?.score ?? 0) > (this.bestBefore.get(f.flow.id) ?? Number.NEGATIVE_INFINITY);
      p.stale = improved ? 0 : p.stale + 1;
      if (p.stale < this.env.plateau) continue;
      let prefix = f.toPrefix;
      if (prefix === null) {
        const bs = this.best.get(f.flow.id)?.state;
        const st = bs === undefined ? undefined : this.env.states.get(bs);
        prefix = st ? this.env.live.prefixOf(st.route) : null;
      }
      p.fallback = true;
      p.fallbackPrefix = prefix;
      p.fallbackFeature = prefix === null ? null : this.env.live.featureOf(prefix);
      this.walks.get(f.flow.id)!.fallbackUsed = true;
      fell.push(f.flow.id);
      this.env.log(`  ~ walkthrough ${f.flow.id}: no better goal score in ${p.stale} explores; fallback expands feature ${p.fallbackFeature ?? '(none)'}`);
    }
    return fell;
  }

  /**
   * True when every unreached flow is in fallback and its feature has nothing left to expand
   * (`queued(prefix)` false, or no feature). False while any flow is still searched by its terms.
   */
  fallbacksExhausted(queued: (prefix: string) => boolean): boolean {
    return this.unreached().every(({ flow }) => {
      const p = this.progress.get(flow.id)!;
      return p.fallback && (p.fallbackPrefix === null || !queued(p.fallbackPrefix));
    });
  }

  /** Marks every flow still pending not-found, with the explores at the end. */
  markNotFound(explored: number): void {
    for (const w of this.walks.values()) {
      if (w.status !== 'pending') continue;
      w.status = 'not-found';
      w.statesExplored = explored;
    }
  }

  /** A pending or not-found walkthrough's statesExplored as of now (a reached one keeps its own). */
  touch(explored: number): void {
    for (const w of this.walks.values()) if (w.status !== 'reached') w.statesExplored = explored;
  }

  /**
   * Sets each walkthrough's featureId from the features derived at finish (authoritative, R13): a
   * reached flow takes the feature holding its reachedState, an unreached one its fallback feature
   * when that is a derived feature; null otherwise.
   */
  reconcileFeatures(features: readonly { id: FeatureId; states: readonly string[] }[]): void {
    const ofState = new Map<string, FeatureId>();
    for (const f of features) for (const s of f.states) ofState.set(s, f.id);
    const ids = new Set(features.map((f) => f.id));
    for (const w of this.walks.values()) {
      if (w.status === 'reached') w.featureId = w.reachedState === null ? null : ofState.get(w.reachedState) ?? null;
      else {
        const fb = this.progress.get(w.flowId)!.fallbackFeature;
        w.featureId = fb !== null && ids.has(fb) ? fb : null;
      }
    }
  }

  /** The walkthroughs in declaration order (copies). */
  walkthroughs(): Walkthrough[] {
    return this.flows.map(({ flow }) => {
      const w = this.walks.get(flow.id)!;
      return { ...w, path: w.path.map((a) => ({ ...a })) };
    });
  }

  /** The plateau progress in declaration order (copies). */
  progressList(): FlowProgress[] {
    return this.flows.map(({ flow }) => ({ ...this.progress.get(flow.id)! }));
  }
}

/** The flows a walkthrough walks: FlowDecls only. Joined flows are measured by joining crawl sets (4a), never walked. */
export function walkableFlows(flows: readonly (FlowDecl | JoinedFlowDecl)[]): { walk: FlowDecl[]; joined: FlowId[] } {
  const walk: FlowDecl[] = [];
  const joined: FlowId[] = [];
  for (const f of flows) {
    if ('segments' in f) joined.push(f.id);
    else walk.push(f);
  }
  return { walk, joined };
}

/** Writes `runDir`/walkthroughs.json atomically (0600). */
export function writeWalkthroughs(runDir: string, snapshotId: string, walkthroughs: readonly Walkthrough[]): WalkthroughsFile {
  const file: WalkthroughsFile = { walkthroughsVersion: WALKTHROUGHS_VERSION, snapshotId, walkthroughs: [...walkthroughs] };
  writePrivateAtomic(join(runDir, 'walkthroughs.json'), JSON.stringify(file, null, 2));
  return file;
}
