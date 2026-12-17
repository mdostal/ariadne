// Contract C4, matching half: TextPattern, StateMatcher and the one matching function, matches(),
// over a MatchablePage. A live crawl page (matchablePageFromRaw) and a stored state
// (matchablePageFromState) are projected to the same MatchablePage, so the crawler's live hook, the
// priority frontier and flow resolution all evaluate a matcher the same way. Rules: docs/flows.md.
//
// SEC MOD-9: a glob is never turned into a RegExp. It is matched by a linear segment scan, holds at
// most MAX_GLOB_STARS '*', and consecutive '*' collapse to one. `{ re }` patterns are accepted only
// from tracked config files (validateTextPattern with allowRegex true), are length-capped, and are
// run by the linear-time NFA engine in linear-regex.ts, never by the backtracking RegExp engine.
//
// This module is reachable from src/read (src/measure/scores.ts imports its types), so it must never
// reach node:sqlite, src/store.ts or playwright, and must not resolve paths from its own location.
import { ConfigError, type SignatureConfig } from '../config.ts';
import type { RawPage, State } from '../model.ts';
import { normalizeName, normalizeRoute } from '../signature.ts';
import { LinearRegex, RegexRefused } from './linear-regex.ts';

// ---------- C4 ----------

export type TextPattern =
  | string                                 // exact, or glob when it contains '*' (any run of characters);
                                           // case-insensitive after normalizeName (src/signature.ts:40)
  | { re: string; flags?: string };        // explicit regex; no '/.../' string convention
export interface StateMatcher {            // all present fields must match (AND); at least one field
  route?: TextPattern;                     // against normalizeRoute output (src/signature.ts:22)
  title?: TextPattern;
  heading?: TextPattern;                   // any heading
  dialog?: TextPattern;                    // any open dialog name
  control?: { role?: string; name: TextPattern };   // in `to`: the last step presses it (may be blocked)
}
export interface MatchablePage { route: string; title: string; headings: string[]; dialogs: string[];
  controls: { role: string; name: string }[] }      // built from a live RawPage or a stored State

// ---------- limits ----------

/** The most '*' a glob may hold, counted after consecutive '*' collapse (SEC MOD-9). */
export const MAX_GLOB_STARS = 8;
/** The longest string pattern, in characters. */
export const MAX_PATTERN_LENGTH = 500;
/** The longest `re` source, in characters (SEC MOD-9). */
export const MAX_REGEX_LENGTH = 256;
/** A regex is tested against at most this many characters of its subject (SEC MOD-9). */
export const MAX_REGEX_SUBJECT = 1000;
/** Regex flags a pattern may set. 'g' and 'y' are refused: they make RegExp.test() stateful. */
const REGEX_FLAGS = new Set(['i', 'm', 's', 'u', 'd']);

const MATCHER_FIELDS = ['route', 'title', 'heading', 'dialog', 'control'] as const;
const CONTROL_FIELDS = ['role', 'name'];

// ---------- text ----------

/** Folds a crawled name so it can never act as a glob: every '*' becomes a space, then whitespace collapses. */
export function literalText(s: string): string {
  return s.replace(/\*/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Collapses runs of '*' into one '*'. */
function collapseStars(p: string): string {
  return p.replace(/\*{2,}/g, '*');
}

/** The number of wildcards in a string pattern, after collapsing. */
function starCount(p: string): number {
  let n = 0;
  for (const ch of collapseStars(p)) if (ch === '*') n++;
  return n;
}

/**
 * Linear glob match of `subject` against `glob` (already collapsed and normalised the same way as
 * the subject). The first segment is anchored at the start, the last at the end, and each middle
 * segment is found left to right with indexOf. Leftmost placement is always correct for a pattern
 * whose only wildcard is '*', so nothing is ever retried.
 */
function globMatch(glob: string, subject: string): boolean {
  const segs = glob.split('*');
  if (segs.length === 1) return glob === subject;
  const first = segs[0];
  const last = segs[segs.length - 1];
  if (!subject.startsWith(first)) return false;
  let pos = first.length;
  for (let i = 1; i < segs.length - 1; i++) {
    const seg = segs[i];
    if (seg === '') continue;
    const at = subject.indexOf(seg, pos);
    if (at < 0) return false;
    pos = at + seg.length;
  }
  return subject.length - last.length >= pos && subject.endsWith(last);
}

// ---------- regex safety ----------

/**
 * Why a `re` source is refused, or null. It must be at most MAX_REGEX_LENGTH characters, use only
 * the flags i, m, s, u, d, compile as a JavaScript RegExp, and compile in the linear engine
 * (src/measure/linear-regex.ts): no lookaround, backreference or `\p{…}`, and at most
 * MAX_NFA_STATES states. A pattern that passes is only ever run by the linear engine, never by RegExp.
 */
export function regexProblem(re: string, flags: string): string | null {
  if (re.length === 0) return 'the regex is empty';
  if (re.length > MAX_REGEX_LENGTH) return `the regex is longer than ${MAX_REGEX_LENGTH} characters`;
  const seen = new Set<string>();
  for (const f of flags) {
    if (!REGEX_FLAGS.has(f)) return `flag "${f}" is not allowed (allowed: ${[...REGEX_FLAGS].join('')})`;
    if (seen.has(f)) return `flag "${f}" is repeated`;
    seen.add(f);
  }
  try {
    // Syntax only: the native engine compiles the pattern but never runs it.
    new RegExp(re, flags);
  } catch (e) {
    return `invalid regex: ${(e as Error).message}`;
  }
  try {
    LinearRegex.compile(re, flags);
  } catch (e) {
    if (e instanceof RegexRefused) return `${e.message} (a glob such as "*of*done" is always accepted)`;
    throw e;
  }
  return null;
}

// ---------- validation ----------

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Throws ConfigError (code 'invalid-config') naming `field` unless `p` is a valid TextPattern.
 * A string is non-empty, at most MAX_PATTERN_LENGTH characters, and holds at most MAX_GLOB_STARS
 * '*' after collapsing. `{ re, flags? }` is accepted only with allowRegex true (tracked config
 * files; never the ARIADNE_HOME overlay) and must pass regexProblem().
 */
export function validateTextPattern(p: unknown, opts: { allowRegex: boolean }, field = 'pattern'): asserts p is TextPattern {
  if (typeof p === 'string') {
    if (p.trim() === '') throw new ConfigError(`${field} must be a non-empty pattern`);
    if (p.length > MAX_PATTERN_LENGTH) throw new ConfigError(`${field} is longer than ${MAX_PATTERN_LENGTH} characters`);
    const stars = starCount(p);
    if (stars > MAX_GLOB_STARS) throw new ConfigError(`${field} has ${stars} '*' wildcards (at most ${MAX_GLOB_STARS})`);
    return;
  }
  if (isPlainObject(p)) {
    if (!opts.allowRegex) throw new ConfigError(`${field}: { re } patterns are allowed only in tracked config files, not here`);
    for (const k of Object.keys(p)) {
      if (k !== 're' && k !== 'flags') throw new ConfigError(`${field}.${k} is not a pattern field (known: re, flags)`);
    }
    if (typeof p.re !== 'string') throw new ConfigError(`${field}.re must be a string`);
    if (p.flags !== undefined && typeof p.flags !== 'string') throw new ConfigError(`${field}.flags must be a string`);
    const why = regexProblem(p.re, (p.flags as string | undefined) ?? 'i');
    if (why) throw new ConfigError(`${field}.re: ${why}`);
    return;
  }
  throw new ConfigError(`${field} must be a string or { re, flags? }`);
}

/**
 * Throws ConfigError naming `field` unless `m` is a valid StateMatcher: a plain object with at least
 * one of route, title, heading, dialog, control; no other key; every pattern valid; `control` is
 * `{ role?, name }`.
 */
export function validateStateMatcher(m: unknown, opts: { allowRegex: boolean }, field = 'matcher'): asserts m is StateMatcher {
  if (!isPlainObject(m)) throw new ConfigError(`${field} must be an object`);
  const keys = Object.keys(m);
  for (const k of keys) {
    if (!(MATCHER_FIELDS as readonly string[]).includes(k)) throw new ConfigError(`${field}.${k} is not a matcher field (known: ${MATCHER_FIELDS.join(', ')})`);
  }
  if (keys.length === 0) throw new ConfigError(`${field} must have at least one of ${MATCHER_FIELDS.join(', ')}`);
  for (const k of ['route', 'title', 'heading', 'dialog'] as const) {
    if (m[k] !== undefined) validateTextPattern(m[k], opts, `${field}.${k}`);
  }
  if (m.control !== undefined) {
    const c = m.control;
    if (!isPlainObject(c)) throw new ConfigError(`${field}.control must be { role?, name }`);
    for (const k of Object.keys(c)) {
      if (!CONTROL_FIELDS.includes(k)) throw new ConfigError(`${field}.control.${k} is not a control field (known: ${CONTROL_FIELDS.join(', ')})`);
    }
    if (c.role !== undefined && (typeof c.role !== 'string' || c.role.trim() === '')) throw new ConfigError(`${field}.control.role must be a non-empty string`);
    if (c.name === undefined) throw new ConfigError(`${field}.control.name is required`);
    validateTextPattern(c.name, opts, `${field}.control.name`);
  }
}

// ---------- matching ----------

/** Compiled `re` patterns by flags + source; each source passed regexProblem() before it was compiled. */
const compiled = new Map<string, LinearRegex>();
const COMPILED_MAX = 256;

function regexFor(re: string, flags: string): LinearRegex {
  const key = `${flags}/${re}`;
  let rx = compiled.get(key);
  if (rx === undefined) {
    // An unvalidated `re` never runs: the same check as validation, once per pattern.
    const why = regexProblem(re, flags);
    if (why) throw new ConfigError(`regex ${JSON.stringify(re)}: ${why}`);
    rx = LinearRegex.compile(re, flags);
    if (compiled.size >= COMPILED_MAX) compiled.delete(compiled.keys().next().value as string);
    compiled.set(key, rx);
  }
  return rx;
}

/**
 * Whether `subject` matches `p`. `kind` 'name' (title, heading, dialog, control name): a string
 * pattern compares normalizeName(pattern) with normalizeName(literalText(subject)), as a glob when
 * it holds '*'. `kind` 'route': the lower-cased pattern against the lower-cased normalizeRoute
 * output, no digit folding. `{ re, flags }`: answers what new RegExp(re, flags ?? 'i').test() would on
 * the un-normalized subject (the route string, or the trimmed text, capped at MAX_REGEX_SUBJECT
 * characters), computed by the linear engine, never by RegExp (SEC MOD-9).
 */
export function matchText(p: TextPattern, subject: string, kind: 'name' | 'route'): boolean {
  if (typeof p === 'string') {
    const glob = collapseStars(p);
    if (kind === 'route') return globMatch(glob.toLowerCase(), subject.toLowerCase());
    return globMatch(normalizeName(glob), normalizeName(literalText(subject)));
  }
  const text = kind === 'route' ? subject : subject.trim();
  return regexFor(p.re, p.flags ?? 'i').test(text.slice(0, MAX_REGEX_SUBJECT));
}

/**
 * C4: true when every field present in `m` matches `p` (AND). `heading` and `dialog` match when any
 * heading or open dialog does; `control` when any control on the page has the role (if given) and a
 * matching name. A matcher with no field matches nothing (validation refuses it).
 */
export function matches(m: StateMatcher, p: MatchablePage): boolean {
  let any = false;
  if (m.route !== undefined) {
    any = true;
    if (!matchText(m.route, p.route, 'route')) return false;
  }
  if (m.title !== undefined) {
    any = true;
    if (!matchText(m.title, p.title, 'name')) return false;
  }
  if (m.heading !== undefined) {
    any = true;
    const pat = m.heading;
    if (!p.headings.some((h) => matchText(pat, h, 'name'))) return false;
  }
  if (m.dialog !== undefined) {
    any = true;
    const pat = m.dialog;
    if (!p.dialogs.some((d) => matchText(pat, d, 'name'))) return false;
  }
  if (m.control !== undefined) {
    any = true;
    const { role, name } = m.control;
    const r = role?.toLowerCase();
    if (!p.controls.some((c) => (r === undefined || c.role.toLowerCase() === r) && matchText(name, c.name, 'name'))) return false;
  }
  return any;
}

// ---------- MatchablePage builders ----------

/** The non-hidden controls' role and name: the projection both builders share. */
function visibleControls(controls: readonly { role: string; name: string; visibility: string }[]): { role: string; name: string }[] {
  return controls.filter((c) => c.visibility !== 'hidden').map((c) => ({ role: c.role, name: c.name }));
}

/** The MatchablePage of a live page: normalizeRoute(raw.url) (as State.route is built) and the non-hidden controls. */
export function matchablePageFromRaw(raw: RawPage, sigCfg: Pick<SignatureConfig, 'ignoreQueryParams'>): MatchablePage {
  return {
    route: normalizeRoute(raw.url, sigCfg),
    title: raw.title,
    headings: [...raw.headings],
    dialogs: [...raw.dialogs],
    controls: visibleControls(raw.controls),
  };
}

/** The MatchablePage of a stored state: State.route, title, headings, dialogs and the non-hidden controls. */
export function matchablePageFromState(st: Pick<State, 'route' | 'title' | 'headings' | 'dialogs' | 'controls'>): MatchablePage {
  return {
    route: st.route,
    title: st.title,
    headings: [...st.headings],
    dialogs: [...st.dialogs],
    controls: visibleControls(st.controls),
  };
}
