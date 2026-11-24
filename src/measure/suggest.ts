// Contract C6, suggestion half: the flow suggester (flow-suggester, Phase 4b). Five deterministic
// rules propose candidate flows from what a crawl captured, with ids that stay the same across
// viewports, re-crawls and nav changes (R27). Rules, ids and score: docs/flows.md ("Suggester");
// the file: docs/graph-schema.md ("suggestions.json").
//
// Pure: every function here reads a recorded State and its RawPage (or the graph) and returns
// Suggestions. Nothing here touches a page, a file or the overlay. The crawler (src/crawler.ts) is
// the single writer of runs/<id>/suggestions.json; a suggestion's status (accepted, rejected,
// priority) lives only in the ARIADNE_HOME overlay, written by the CLI (flows-accept-cli).
//
// SEC MOD-9: crawled text never becomes pattern syntax. Every control and dialog name goes through
// literalText() (src/measure/matcher.ts: each '*' becomes a space) before it is put in a matcher,
// the suggester emits plain string patterns only (never `{ re }`), and a betweenness-entry whose
// route holds '*' is skipped (routes are compared without the name fold, so '*' would be a glob).
//
// No Playwright, node:sqlite, src/store.ts or path resolution from its own location: src/read may
// import it (loadSuggestions, flows-accept-cli).
import { createHash } from 'node:crypto';
import { canonicalJson } from '../config.ts';
import type { Graph, RawControl, RawPage, State } from '../model.ts';
import { normalizeName } from '../signature.ts';
import type { FeatureId } from './features.ts';
import { buildTraversableGraph, simpleView } from './graph.ts';
import { betweenness } from './leaves/connectivity.ts';
import { literalText, validateStateMatcher, type StateMatcher, type TextPattern } from './matcher.ts';

// ---------- C6 (verbatim) ----------

export type SuggestRule = 'verb' | 'form-submit' | 'wizard' | 'create-dialog' | 'betweenness-entry';
export interface Suggestion {
  id: string;                              // sha256(canonical(to) + '|' + routePrefix).slice(0, 16)
  routePrefix: string;                     // route prefix of the evidence state; part of the id
  name: string; from: StateMatcher; to: StateMatcher;
  evidence: { rule: SuggestRule; stateId: string; detail: string }[];   // capped at 5
  featureId: FeatureId | null;             // display and grouping only; never part of the id
  score: number;
  firstSeenAt: string; snapshotId: string;
}
export interface SuggestionsFile {         // runs/<id>/suggestions.json; single writer: the crawler
  suggestionsVersion: 1; snapshotId: string; crawlSet: string | null;
  suggestions: Suggestion[];               // never removed; no status field; rewritten atomically
}

export type SuggestionEvidence = Suggestion['evidence'][number];

// ---------- constants ----------

/** The one suggestions.json format version this code reads and writes. */
export const SUGGESTIONS_VERSION = 1;
/** The most evidence entries one suggestion keeps (first-seen order). */
export const MAX_EVIDENCE = 5;
/** Each rule's share of a suggestion's score, counted once per distinct rule in its evidence. */
export const RULE_SCORES: Readonly<Record<SuggestRule, number>> = { wizard: 5, 'create-dialog': 4, 'form-submit': 3, verb: 3, 'betweenness-entry': 2 };
export const SUGGEST_RULES = Object.keys(RULE_SCORES) as SuggestRule[];
/** Creation and connection verbs (design discussion §3a): the verb rule wants one as a whole word. */
export const CREATION_VERBS = ['create', 'new', 'add', 'invite', 'connect', 'build', 'set up', 'upload'] as const;
/** The betweenness-entry rule runs only on a graph of at least this many states. */
export const MIN_BETWEENNESS_STATES = 10;
/** A hub's betweenness must be at least this percentile of the graph's (nearest rank). */
export const BETWEENNESS_PERCENTILE = 0.9;
/** Past this share of the graph's states, the betweenness interval grows with the graph (see betweennessInterval). */
export const BETWEENNESS_GROWTH = 0.1;
/** The longest suggestion name and evidence detail kept, in characters (the overlay takes names up to 300). */
export const MAX_NAME = 200;
const MAX_DETAIL = 300;
const SUGGESTION_ID_RE = /^[0-9a-f]{16}$/;
/** firstSeenAt as the crawler writes it: Date.prototype.toISOString() (UTC, milliseconds, 'Z'). */
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
/** Control characters (C0, DEL, C1) and invisible format characters: never kept in a name or detail. */
const CONTROL_RE = /[\p{Cc}\p{Cf}]/gu;
/** A dialog the create-dialog rule takes: its name starts with "Create" or "New". */
const CREATE_DIALOG_RE = /^(create|new)\b/i;
/** A control that leads to a later step (the aria-current="step" fallback of the wizard rule). */
const NEXT_STEP_RE = /^(next|continue)\b/;

const SUGGESTION_KEYS = ['id', 'routePrefix', 'name', 'from', 'to', 'evidence', 'featureId', 'score', 'firstSeenAt', 'snapshotId'];
const FILE_KEYS = ['suggestionsVersion', 'snapshotId', 'crawlSet', 'suggestions'];
const EVIDENCE_KEYS = ['rule', 'stateId', 'detail'];

// ---------- cadence ----------

/**
 * How many new states the crawler waits between two betweenness passes: max(every,
 * ceil(BETWEENNESS_GROWTH x states)). Brandes is O(V x E) (about 14 ns x V x E measured: ~65 s at
 * 20k states), so a fixed interval would cost O(V^2 x E) over a long crawl; growing it with the
 * graph keeps the total near a constant multiple (about 6x) of the final pass. Small crawls keep
 * exactly `every` (25 by default) until 10 x every states.
 */
export function betweennessInterval(every: number, states: number): number {
  return Math.max(every, Math.ceil(BETWEENNESS_GROWTH * states));
}

// ---------- ids and score ----------

/**
 * A string pattern as it enters an id. Names (title, heading, dialog, control name) fold like
 * matching does, through normalizeName (counters, case, whitespace; at most 80 characters). Routes
 * are only lower-cased, as route matching compares them (C6 amendment, flow-suggester optimize):
 * normalizeRoute has already made numeric segments ':id', so the digits left in a route name a
 * different place ('/wizard/step-1' vs '/wizard/step-2', '/reports/q1' vs '/reports/q2') and are kept,
 * whole.
 */
function canonPattern(p: TextPattern, kind: 'name' | 'route'): unknown {
  if (typeof p !== 'string') return p;
  return kind === 'route' ? p.toLowerCase() : normalizeName(p);
}

/**
 * The canonical text of a matcher: JSON with keys sorted recursively (canonicalJson); a string route
 * lower-cased, every other string TextPattern passed through normalizeName (src/signature.ts),
 * `{ re }` objects kept verbatim, a control's role as written.
 */
export function canonical(to: StateMatcher): string {
  const m: Record<string, unknown> = {};
  if (to.route !== undefined) m.route = canonPattern(to.route, 'route');
  for (const k of ['title', 'heading', 'dialog'] as const) {
    const p = to[k];
    if (p !== undefined) m[k] = canonPattern(p, 'name');
  }
  if (to.control !== undefined) {
    m.control = { ...(to.control.role !== undefined ? { role: to.control.role } : {}), name: canonPattern(to.control.name, 'name') };
  }
  return canonicalJson(m);
}

/**
 * The C6 suggestion id: the first 16 hex of sha256(canonical(to) + '|' + routePrefix). Neither the
 * nav landmark nor the feature id ever enters it, so a nav change cannot re-key a suggestion (R27).
 */
export function suggestionId(to: StateMatcher, routePrefix: string): string {
  return createHash('sha256').update(`${canonical(to)}|${routePrefix}`).digest('hex').slice(0, 16);
}

/** The sum of RULE_SCORES over the distinct rules in `evidence`, plus (evidence count - 1). */
export function scoreOf(evidence: readonly Pick<SuggestionEvidence, 'rule'>[]): number {
  if (evidence.length === 0) return 0;
  const rules = new Set(evidence.map((e) => e.rule));
  let s = evidence.length - 1;
  for (const r of rules) s += RULE_SCORES[r];
  return s;
}

/**
 * `existing` with the evidence of `incoming` (the same id) appended: in first-seen order, never a
 * second entry for the same rule and state, at most MAX_EVIDENCE. Everything else (name, from, to,
 * featureId, firstSeenAt, snapshotId) stays as first seen; the score is recomputed. `changed` is
 * false when no entry was added (the suggestion is returned as it was).
 */
export function mergeSuggestion(existing: Suggestion, incoming: Pick<Suggestion, 'id' | 'evidence'>): { suggestion: Suggestion; changed: boolean } {
  if (existing.id !== incoming.id) throw new Error(`cannot merge suggestion ${incoming.id} into ${existing.id}`);
  const evidence = [...existing.evidence];
  for (const e of incoming.evidence) {
    if (evidence.length >= MAX_EVIDENCE) break;
    if (evidence.some((x) => x.rule === e.rule && x.stateId === e.stateId)) continue;
    evidence.push(e);
  }
  if (evidence.length === existing.evidence.length) return { suggestion: existing, changed: false };
  return { suggestion: { ...existing, evidence, score: scoreOf(evidence) }, changed: true };
}

/** Suggestions by id, in first-seen order: what one crawl has suggested so far. Entries are never removed. */
export class SuggestionSet {
  private byId = new Map<string, Suggestion>();

  constructor(initial: readonly Suggestion[] = []) {
    for (const s of initial) this.byId.set(s.id, s);
  }

  /**
   * Adds each suggestion, merging one whose id is known (mergeSuggestion). Returns the suggestions
   * that were new, and whether anything changed (a new id or new evidence).
   */
  add(incoming: readonly Suggestion[]): { added: Suggestion[]; changed: boolean } {
    const added: Suggestion[] = [];
    let changed = false;
    for (const s of incoming) {
      const known = this.byId.get(s.id);
      if (known === undefined) {
        const first = { ...s, evidence: s.evidence.slice(0, MAX_EVIDENCE) };
        first.score = scoreOf(first.evidence);
        this.byId.set(s.id, first);
        added.push(first);
        changed = true;
        continue;
      }
      const m = mergeSuggestion(known, s);
      if (m.changed) {
        this.byId.set(s.id, m.suggestion);
        changed = true;
      }
    }
    return { added, changed };
  }

  get size(): number {
    return this.byId.size;
  }

  get(id: string): Suggestion | undefined {
    return this.byId.get(id);
  }

  /** Every suggestion, in first-seen order. */
  list(): Suggestion[] {
    return [...this.byId.values()];
  }
}

// ---------- building one suggestion ----------

/** What every rule needs besides the page: where flows start, the route-prefix rule, the live feature map. */
export interface SuggestContext {
  /** The start state's route: every suggestion's `from` is `{ route: startRoute }`. */
  startRoute: string;
  /** The route prefix of a route (routePrefixOf in src/measure/features.ts, with the crawl's base). Part of every id. */
  prefixOf: (route: string) => string;
  /** The live feature of a route (display and grouping only), or null. Never part of an id. */
  featureOf?: (route: string) => FeatureId | null;
  snapshotId: string;
  /** firstSeenAt of each suggestion this call creates (ISO 8601). */
  now: string;
}

/** A name or detail as kept: control and format characters become spaces, whitespace collapses, at most `max` characters. */
function cleanText(s: string, max: number): string {
  return s.replace(CONTROL_RE, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

/**
 * True when `m` may be emitted: string patterns only (never `{ re }`), no route holding '*', and it
 * passes validateStateMatcher with allowRegex false (the overlay's rule for accepted flows), so an
 * accepted suggestion is always a valid FlowDecl end.
 */
export function emittable(m: StateMatcher): boolean {
  const patterns: unknown[] = [m.route, m.title, m.heading, m.dialog, m.control?.name].filter((p) => p !== undefined);
  if (patterns.some((p) => typeof p !== 'string')) return false;
  if (typeof m.route === 'string' && m.route.includes('*')) return false;
  try {
    validateStateMatcher(m, { allowRegex: false });
    return true;
  } catch {
    return false;
  }
}

function make(ctx: SuggestContext, at: Pick<State, 'id' | 'route'>, rule: SuggestRule, to: StateMatcher, name: string, detail: string): Suggestion | null {
  const from: StateMatcher = { route: ctx.startRoute };
  if (!emittable(from) || !emittable(to)) return null;
  const shown = cleanText(name, MAX_NAME);
  if (shown === '') return null;
  const routePrefix = ctx.prefixOf(at.route);
  const evidence: SuggestionEvidence[] = [{ rule, stateId: at.id, detail: cleanText(detail, MAX_DETAIL) }];
  return {
    id: suggestionId(to, routePrefix), routePrefix, name: shown, from, to, evidence,
    featureId: ctx.featureOf?.(at.route) ?? null, score: scoreOf(evidence), firstSeenAt: ctx.now, snapshotId: ctx.snapshotId,
  };
}

/** A `to: { control }` suggestion for a crawled control; its name passes through literalText (SEC MOD-9). */
function controlSuggestion(ctx: SuggestContext, at: Pick<State, 'id' | 'route'>, rule: SuggestRule, c: Pick<RawControl, 'role' | 'name'>, detail: (name: string) => string): Suggestion | null {
  const name = literalText(c.name);
  if (name === '') return null;
  return make(ctx, at, rule, { control: { role: c.role, name } }, name, detail(name));
}

// ---------- the per-state rules ----------

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && /[\p{L}\p{N}]/u.test(ch);
}

/** The first creation verb that is a whole word of the normalized name, or null. */
export function creationVerbOf(name: string): string | null {
  const n = normalizeName(literalText(name));
  for (const verb of CREATION_VERBS) {
    for (let at = n.indexOf(verb); at >= 0; at = n.indexOf(verb, at + 1)) {
      if (!isWordChar(n[at - 1]) && !isWordChar(n[at + verb.length])) return verb;
    }
  }
  return null;
}

/**
 * Why the page is the last step of a wizard, or null: its "Step n of m" text has n === m (m >= 2);
 * or, with no such text, it marks `aria-current="step"` and no visible control leads to a later step
 * (none is named "Next ..." or "Continue ...").
 */
export function lastStepOf(raw: Pick<RawPage, 'stepMarkers' | 'controls'>): string | null {
  const sm = raw.stepMarkers;
  if (sm === null) return null;
  if (sm.current !== null && sm.total !== null) {
    return sm.total >= 2 && sm.current === sm.total ? (sm.text ?? `Step ${sm.current} of ${sm.total}`) : null;
  }
  if (!sm.ariaCurrentStep) return null;
  const later = raw.controls.some((c) => c.visibility !== 'hidden' && NEXT_STEP_RE.test(normalizeName(literalText(c.name))));
  return later ? null : 'aria-current="step" with no next step';
}

export interface SuggestInput extends SuggestContext {
  /** The state as recorded (addState). */
  state: Pick<State, 'id' | 'route'>;
  /** The page it was recorded from (its final collect). */
  raw: Pick<RawPage, 'controls' | 'dialogs' | 'stepMarkers'>;
}

/**
 * The suggestions one newly recorded state gives, merged by id (one target found by two rules is one
 * suggestion with both evidence entries). Only non-hidden controls count. Rules, in this order:
 * - verb: a control whose normalized name holds a creation verb as a whole word -> to { control }.
 * - form-submit: a submit control inside a form (blocked or not) -> to { control }.
 * - wizard: the last step of a wizard (lastStepOf) -> to { control } of its first submit.
 * - create-dialog: an open dialog named "Create ..." or "New ..." -> to { dialog }.
 * Every `from` is the start state's route. The betweenness-entry rule reads the whole graph: see
 * betweennessEntries. Pure and deterministic.
 */
export function suggestForState(input: SuggestInput): Suggestion[] {
  const { state, raw } = input;
  const found: (Suggestion | null)[] = [];
  const controls = raw.controls.filter((c) => c.visibility !== 'hidden');
  for (const c of controls) {
    const verb = creationVerbOf(c.name);
    if (verb !== null) found.push(controlSuggestion(input, state, 'verb', c, (n) => `${c.role} "${n}" (verb "${verb}")`));
  }
  const submits = controls.filter((c) => c.isSubmit && c.inForm);
  for (const c of submits) found.push(controlSuggestion(input, state, 'form-submit', c, (n) => `submit ${c.role} "${n}" in a form`));
  const step = lastStepOf(raw);
  if (step !== null && submits.length > 0) {
    const c = submits[0];
    found.push(controlSuggestion(input, state, 'wizard', c, (n) => `${step}: first submit ${c.role} "${n}"`));
  }
  for (const d of raw.dialogs) {
    const name = literalText(d);
    if (!CREATE_DIALOG_RE.test(name)) continue;
    found.push(make(input, state, 'create-dialog', { dialog: name }, name, `dialog "${name}"`));
  }
  const set = new SuggestionSet();
  set.add(found.filter((s): s is Suggestion => s !== null));
  return set.list();
}

// ---------- the betweenness-entry rule ----------

export interface BetweennessResult {
  suggestions: Suggestion[];
  /** False when the graph has fewer than MIN_BETWEENNESS_STATES states: nothing was computed. */
  computed: boolean;
  /** The p90 betweenness (nearest rank), or null when nothing was computed. */
  p90: number | null;
  /** Entries refused because their route holds '*' (SEC MOD-9), as log lines. */
  skipped: string[];
}

/**
 * The betweenness-entry rule over the whole graph: a hub is a state whose betweenness (Brandes on
 * the traversable simple view, src/measure/leaves/connectivity.ts) is above 0 and at least the
 * graph's p90 (nearest rank); each traversable out-edge of a hub to a still-unexplored state
 * (`frontier`) whose route prefix differs from the hub's gives to { route: that state's route }, with
 * the hub as evidence. Runs only when the graph has at least MIN_BETWEENNESS_STATES states. An entry
 * whose route holds '*' is skipped (SEC MOD-9). O(V * E) for the betweenness, then linear.
 */
export function betweennessEntries(graph: Pick<Graph, 'states' | 'edges'>, frontier: ReadonlySet<string>, ctx: SuggestContext): BetweennessResult {
  const n = graph.states.length;
  if (n < MIN_BETWEENNESS_STATES) return { suggestions: [], computed: false, p90: null, skipped: [] };
  const tg = buildTraversableGraph(graph);
  const bc = betweenness(simpleView(tg));
  const sorted = [...bc].sort((a, b) => a - b);
  const p90 = sorted[Math.max(0, Math.ceil(BETWEENNESS_PERCENTILE * n) - 1)];
  const outOf = new Map<number, number[]>();
  for (const e of tg.edges) {
    const list = outOf.get(e.from);
    if (list) list.push(e.to);
    else outOf.set(e.from, [e.to]);
  }
  const found: Suggestion[] = [];
  const skipped: string[] = [];
  graph.states.forEach((hub, i) => {
    if (tg.index.get(hub.id) !== i || !(bc[i] > 0) || bc[i] < p90) return;
    const hubPrefix = ctx.prefixOf(hub.route);
    const seen = new Set<number>();
    for (const j of outOf.get(i) ?? []) {
      if (j === i || seen.has(j)) continue;
      seen.add(j);
      const target = graph.states[j];
      if (!frontier.has(target.id) || ctx.prefixOf(target.route) === hubPrefix) continue;
      if (target.route.includes('*')) {
        skipped.push(`suggest: betweenness-entry ${hub.id} -> ${target.id} skipped: its route holds '*' (SEC MOD-9)`);
        continue;
      }
      const s = make(ctx, hub, 'betweenness-entry', { route: target.route }, `Explore ${target.route}`,
        `betweenness ${bc[i].toFixed(4)} >= p90 ${p90.toFixed(4)}; entry to unexplored ${target.id} ${target.route}`);
      if (s !== null) found.push(s);
    }
  });
  const set = new SuggestionSet();
  set.add(found);
  return { suggestions: set.list(), computed: true, p90, skipped };
}

// ---------- the file ----------

/** A suggestions.json that cannot be read: not JSON, another version or not a C6 SuggestionsFile. */
export class SuggestionsFileError extends Error {}

/** The C6 SuggestionsFile of `suggestions`. */
export function suggestionsFile(snapshotId: string, crawlSet: string | null, suggestions: readonly Suggestion[]): SuggestionsFile {
  return { suggestionsVersion: SUGGESTIONS_VERSION, snapshotId, crawlSet, suggestions: [...suggestions] };
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function exactKeys(o: Record<string, unknown>, keys: readonly string[], field: string): void {
  const got = Object.keys(o);
  for (const k of got) if (!keys.includes(k)) throw new SuggestionsFileError(`${field}.${k} is not a C6 field (known: ${keys.join(', ')})`);
  for (const k of keys) if (!got.includes(k)) throw new SuggestionsFileError(`${field}.${k} is missing`);
}

function validateSuggestion(s: unknown, field: string): asserts s is Suggestion {
  if (!isPlainObject(s)) throw new SuggestionsFileError(`${field} must be an object`);
  exactKeys(s, SUGGESTION_KEYS, field);
  for (const k of ['routePrefix', 'name', 'firstSeenAt', 'snapshotId'] as const) {
    if (typeof s[k] !== 'string') throw new SuggestionsFileError(`${field}.${k} must be a string`);
  }
  const seen = s.firstSeenAt as string;
  if (!ISO_RE.test(seen) || Number.isNaN(Date.parse(seen)) || new Date(seen).toISOString() !== seen) {
    throw new SuggestionsFileError(`${field}.firstSeenAt must be an ISO 8601 UTC timestamp (YYYY-MM-DDTHH:mm:ss.sssZ)`);
  }
  const name = s.name as string;
  if (name.trim() === '' || name.length > MAX_NAME || /[\p{Cc}\p{Cf}]/u.test(name)) {
    throw new SuggestionsFileError(`${field}.name must be 1 to ${MAX_NAME} characters with no control or format character`);
  }
  for (const k of ['from', 'to'] as const) {
    try {
      validateStateMatcher(s[k], { allowRegex: false }, `${field}.${k}`);
    } catch (e) {
      throw new SuggestionsFileError((e as Error).message);
    }
  }
  if (typeof s.id !== 'string' || !SUGGESTION_ID_RE.test(s.id) || s.id !== suggestionId(s.to as StateMatcher, s.routePrefix as string)) {
    throw new SuggestionsFileError(`${field}.id must be sha256(canonical(to) + '|' + routePrefix).slice(0, 16)`);
  }
  if (!Array.isArray(s.evidence) || s.evidence.length < 1 || s.evidence.length > MAX_EVIDENCE) {
    throw new SuggestionsFileError(`${field}.evidence must list 1 to ${MAX_EVIDENCE} entries`);
  }
  s.evidence.forEach((e: unknown, i: number) => {
    const f = `${field}.evidence[${i}]`;
    if (!isPlainObject(e)) throw new SuggestionsFileError(`${f} must be an object`);
    exactKeys(e, EVIDENCE_KEYS, f);
    if (!SUGGEST_RULES.includes(e.rule as SuggestRule)) throw new SuggestionsFileError(`${f}.rule must be one of ${SUGGEST_RULES.join(', ')}`);
    if (typeof e.stateId !== 'string' || typeof e.detail !== 'string') throw new SuggestionsFileError(`${f}.stateId and .detail must be strings`);
  });
  if (s.featureId !== null && typeof s.featureId !== 'string') throw new SuggestionsFileError(`${field}.featureId must be a string or null`);
  if (s.score !== scoreOf(s.evidence as SuggestionEvidence[])) throw new SuggestionsFileError(`${field}.score must be scoreOf(evidence) (${scoreOf(s.evidence as SuggestionEvidence[])})`);
}

/**
 * Parses and validates suggestions.json text: exactly the C6 keys (so no status field), version 1,
 * the snapshot id `snapshotId` when given, unique ids that match their `to` and routePrefix, and
 * `{ re }`-free matchers. Throws SuggestionsFileError.
 */
export function parseSuggestionsFile(text: string, snapshotId?: string): SuggestionsFile {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new SuggestionsFileError(`suggestions.json is not valid JSON: ${(e as Error).message}`);
  }
  if (!isPlainObject(raw)) throw new SuggestionsFileError('suggestions.json must be a JSON object');
  if (raw.suggestionsVersion !== SUGGESTIONS_VERSION) {
    throw new SuggestionsFileError(`Unsupported suggestionsVersion ${JSON.stringify(raw.suggestionsVersion)} (expected ${SUGGESTIONS_VERSION})`);
  }
  exactKeys(raw, FILE_KEYS, 'suggestions.json');
  if (typeof raw.snapshotId !== 'string') throw new SuggestionsFileError('suggestions.json.snapshotId must be a string');
  if (snapshotId !== undefined && raw.snapshotId !== snapshotId) {
    throw new SuggestionsFileError(`suggestions.json is for snapshot ${raw.snapshotId}, not ${snapshotId}`);
  }
  if (raw.crawlSet !== null && typeof raw.crawlSet !== 'string') throw new SuggestionsFileError('suggestions.json.crawlSet must be a string or null');
  if (!Array.isArray(raw.suggestions)) throw new SuggestionsFileError('suggestions.json.suggestions must be an array');
  const ids = new Set<string>();
  raw.suggestions.forEach((s: unknown, i: number) => {
    validateSuggestion(s, `suggestions[${i}]`);
    if (ids.has(s.id)) throw new SuggestionsFileError(`suggestions[${i}].id ${s.id} is listed twice`);
    ids.add(s.id);
  });
  return raw as unknown as SuggestionsFile;
}
