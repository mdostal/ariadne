// Result goals (flow-result-goal): a flow whose result does not change the route or the page's
// structure (a camera preview starts, a mic meter moves, a toast or an aria-live status line
// announces, an aria-pressed toggle flips, a same-page anchor jumps to #quickstart). The flow's
// `goal.result` names the signal; the crawler presses the flow's `finalAction` once the crawl is done
// and waits for it (src/crawler.ts probeResults), and writes what happened to `results.json` next to
// graph.json. The digest (src/digest.ts), `ariadne measure` (scores.json) and the chart read it.
// Rules: docs/measures.md "Result goals".
//
// Pure: no playwright, no node:sqlite. The in-page watcher is a source string (RESULT_WATCH_SRC).
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FlowSpec } from './config.ts';

/** A selector, attribute (or DOM property) name and value regex: the signal fires when a matching element's value starts to match. */
export interface ResultAttribute {
  selector: string;
  name: string;
  value: string;
}

/**
 * What "the result appeared" means for a flow (`measure.flows[].goal.result`). Give at least one
 * signal; the first that fires wins. Regexes are case-insensitive regex sources.
 */
export interface ResultGoal {
  /** A CSS selector: an element matching it becomes visible (one that was visible before the press does not count). */
  selector?: string;
  /** A regex: it starts to match more of the page's visible text, or of a live region's text. */
  text?: string;
  /** An ARIA role: one more element with this role (and `name`, when given) is exposed. */
  role?: string;
  /** A regex over the accessible name, with `role`. */
  name?: string;
  /** true: any aria-live (polite or assertive), role=status, role=alert, role=log or <output> region announces new text. */
  liveRegion?: boolean;
  /** An attribute or DOM property starts to match, e.g. { selector: 'button.mic', name: 'aria-pressed', value: '^true$' }. */
  attribute?: ResultAttribute;
  /** A regex over location.hash after the press (e.g. '^#quickstart$'). */
  urlHash?: string;
  /** How long to wait for a signal after the press (default RESULT_TIMEOUT_MS). */
  timeoutMs?: number;
}

export type ResultSignal = 'liveRegion' | 'selector' | 'text' | 'role' | 'attribute' | 'urlHash';
/** The order signals are checked in on each poll (the first that fires is reported). */
export const RESULT_SIGNALS: readonly ResultSignal[] = ['liveRegion', 'selector', 'text', 'attribute', 'role', 'urlHash'];

/**
 * Per-flow status:
 * - `reached`: the final action was pressed (when the flow has one) and a signal fired;
 * - `result-timeout`: pressed, and no signal within timeoutMs;
 * - `final-action-not-found`: no visible, enabled control on the goal screen matches finalAction;
 * - `blocked-by-safety`: the control is risky under the safety rules, or pressing it fired a write
 *   that safety.blockMutatingRequests refused (outside mutatingAllowPatterns);
 * - `not-reached`: the route part (start, via, goal) could not be found in the graph or replayed;
 * - `not-probed`: the flow has a result goal but no probe ran for it (no results.json: a crawl
 *   stopped by a request or a refusal, not by its session limit; or results.json probed another
 *   version of the goal);
 * - `route-only`: the flow has no result goal (measured from the graph as before).
 */
export type ResultStatus = 'reached' | 'result-timeout' | 'final-action-not-found' | 'blocked-by-safety' | 'not-reached' | 'not-probed' | 'route-only';
export const RESULT_STATUSES: readonly ResultStatus[] = ['reached', 'result-timeout', 'final-action-not-found', 'blocked-by-safety', 'not-reached', 'not-probed', 'route-only'];

export const RESULT_TIMEOUT_MS = 10_000;
export const RESULT_TIMEOUT_MIN_MS = 100;
export const RESULT_TIMEOUT_MAX_MS = 120_000;
/** How often the probe checks for a signal while it waits. */
export const RESULT_POLL_MS = 50;
export const RESULTS_FILE = 'results.json';
export const RESULTS_VERSION = 1;

const RESULT_KEYS = ['selector', 'text', 'role', 'name', 'liveRegion', 'attribute', 'urlHash', 'timeoutMs'];
const ATTRIBUTE_KEYS = ['selector', 'name', 'value'];

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function regexError(field: string, v: unknown): string | null {
  if (typeof v !== 'string' || v === '') return `${field} must be a non-empty regex source`;
  try {
    new RegExp(v, 'i');
    return null;
  } catch {
    return `${field}: invalid regex ${v}`;
  }
}

/**
 * The errors of one `goal.result` (empty when valid). `field` prefixes each message;
 * `selectorErrors` checks CSS selectors (config.ts passes its own, the one signature.ignoreSelectors uses).
 */
export function resultGoalErrors(r: unknown, field: string, selectorErrors: (field: string, sels: string[]) => string[]): string[] {
  if (!isPlainObject(r)) return [`${field} must be an object`];
  const errs: string[] = [];
  for (const k of Object.keys(r)) if (!RESULT_KEYS.includes(k)) errs.push(`${field}.${k} is not a setting (known: ${RESULT_KEYS.join(', ')})`);
  const signals = ['selector', 'text', 'role', 'liveRegion', 'attribute', 'urlHash'].filter((k) => r[k] !== undefined && r[k] !== false);
  if (signals.length === 0) errs.push(`${field} needs at least one signal: selector, text, role (+ name), liveRegion, attribute or urlHash`);
  if (r.selector !== undefined) {
    if (typeof r.selector !== 'string' || r.selector.trim() === '') errs.push(`${field}.selector must be a non-empty CSS selector`);
    else errs.push(...selectorErrors(`${field}.selector`, [r.selector]));
  }
  if (r.text !== undefined) {
    const e = regexError(`${field}.text`, r.text);
    if (e) errs.push(e);
  }
  if (r.role !== undefined && (typeof r.role !== 'string' || !/^[a-z]+$/.test(r.role))) errs.push(`${field}.role must be an ARIA role name (lower-case letters, e.g. "status")`);
  if (r.name !== undefined) {
    if (r.role === undefined) errs.push(`${field}.name needs role (it is the accessible name of that role)`);
    const e = regexError(`${field}.name`, r.name);
    if (e) errs.push(e);
  }
  if (r.liveRegion !== undefined && typeof r.liveRegion !== 'boolean') errs.push(`${field}.liveRegion must be true or false`);
  if (r.attribute !== undefined) {
    const a = r.attribute;
    if (!isPlainObject(a)) errs.push(`${field}.attribute must be { selector, name, value }`);
    else {
      for (const k of Object.keys(a)) if (!ATTRIBUTE_KEYS.includes(k)) errs.push(`${field}.attribute.${k} is not a setting (known: ${ATTRIBUTE_KEYS.join(', ')})`);
      if (typeof a.selector !== 'string' || a.selector.trim() === '') errs.push(`${field}.attribute.selector must be a non-empty CSS selector`);
      else errs.push(...selectorErrors(`${field}.attribute.selector`, [a.selector]));
      if (typeof a.name !== 'string' || !/^[A-Za-z_:][-A-Za-z0-9_:.]*$/.test(a.name)) errs.push(`${field}.attribute.name must be an attribute or property name (e.g. aria-pressed, data-state, readyState)`);
      const e = regexError(`${field}.attribute.value`, a.value);
      if (e) errs.push(e);
    }
  }
  if (r.urlHash !== undefined) {
    const e = regexError(`${field}.urlHash`, r.urlHash);
    if (e) errs.push(e);
  }
  if (r.timeoutMs !== undefined && !(typeof r.timeoutMs === 'number' && Number.isInteger(r.timeoutMs) && r.timeoutMs >= RESULT_TIMEOUT_MIN_MS && r.timeoutMs <= RESULT_TIMEOUT_MAX_MS)) {
    errs.push(`${field}.timeoutMs must be an integer from ${RESULT_TIMEOUT_MIN_MS} to ${RESULT_TIMEOUT_MAX_MS}`);
  }
  return errs;
}

/** The flow's result goal, or null for a route-only flow. */
export function resultGoalOf(f: FlowSpec): ResultGoal | null {
  return f.goal?.result ?? null;
}

/**
 * The hash that ties a probe to the flow it probed: start, via, goal (with its result) and
 * finalAction. A results.json entry whose hash differs was probed for another version of the flow.
 */
export function resultSpecHash(f: FlowSpec): string {
  const canon = (v: unknown): unknown => (Array.isArray(v) ? v.map(canon) : isPlainObject(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v);
  return createHash('sha256').update(JSON.stringify(canon({ start: f.start ?? null, via: f.via ?? null, goal: f.goal ?? null, finalAction: f.finalAction ?? null }))).digest('hex').slice(0, 16);
}

/** One probed flow in results.json. */
export interface ResultOutcome {
  name: string;
  specHash: string;
  status: Exclude<ResultStatus, 'route-only' | 'not-probed'>;
  /** The signal that fired (status reached only). */
  signal: ResultSignal | null;
  /** What fired, briefly (the live region's text, the hash, the attribute value), truncated. */
  detail: string | null;
  /** Why the flow did not reach its result (every status but reached). */
  reason: string | null;
  /** Route steps replayed plus the final press, when it was pressed. */
  steps: number;
  routeSteps: number;
  /** The label of the control pressed (`click button "Start preview"`), or null. */
  pressed: string | null;
  /** Press to signal, in ms (status reached only). */
  resultMs: number | null;
  /** Flow start (loading the start screen) to signal, in ms, without Ariadne's own polite pauses (status reached only). */
  timeToResultMs: number | null;
  /** Requests safety refused between the press and the end of the wait (by kind, method, host and path; no query). */
  blockedRequests: string[];
}

export interface ResultsFile {
  resultsVersion: number;
  snapshotId: string;
  probedAt: string;
  flows: ResultOutcome[];
}

/** Reads `<runDir>/results.json`: null when there is none, or it is for another snapshot or version. */
export function readResults(runDir: string, snapshotId: string): ResultsFile | null {
  const p = join(runDir, RESULTS_FILE);
  if (!existsSync(p)) return null;
  let r: unknown;
  try {
    r = JSON.parse(readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
  if (!isPlainObject(r) || r.resultsVersion !== RESULTS_VERSION || r.snapshotId !== snapshotId || !Array.isArray(r.flows)) return null;
  return r as unknown as ResultsFile;
}

/** The outcome results.json holds for flow `f`, or null (none, or probed for another version of the flow). */
export function outcomeFor(results: ResultsFile | null | undefined, f: FlowSpec): ResultOutcome | null {
  if (!results) return null;
  const hash = resultSpecHash(f);
  return results.flows.find((o) => o.name === f.name && o.specHash === hash) ?? null;
}

/**
 * Whether a refusal the crawler counted (`<class>: <METHOD> <host><path>`) is a write that
 * safety.blockMutatingRequests refused: such a refusal after the press makes the flow
 * blocked-by-safety. Analytics hosts (blockRequestPatterns) and beacons are listed, not counted.
 */
export function isBlockedWrite(refusal: string): boolean {
  return refusal.startsWith('write: ');
}

/** A truncated, single-line detail. */
export function brief(s: string, n = 120): string {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
}

/**
 * The in-page watcher, as a source string: `(${RESULT_WATCH_SRC})(opts)`.
 * opts: { goal: { selector, text, liveRegion, attribute } | null, mode: 'install' | 'fresh' | 'check' }.
 * 'install' takes the baseline (what is already there before the press does not count); 'fresh'
 * installs with an empty baseline (a new document after the press: everything on it is new); 'check'
 * returns { installed, fired, detail } and never installs. Role and urlHash are checked from Node.
 * Plain JavaScript in one function: it runs in the page.
 */
export const RESULT_WATCH_SRC = `function (opts) {
  var W = window;
  var LIVE = '[aria-live="polite"],[aria-live="assertive"],[role="status"],[role="alert"],[role="log"],output';
  function shown(el) {
    if (!el || !el.getBoundingClientRect) return false;
    var r = el.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0)) return false;
    if (el.checkVisibility) return el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    var cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none' && cs.opacity !== '0';
  }
  function all(sel) { try { return Array.prototype.slice.call(document.querySelectorAll(sel)); } catch (e) { return []; } }
  function valueOf(el, name) {
    if (el.hasAttribute && el.hasAttribute(name)) return el.getAttribute(name);
    if (name in el) { var v = el[name]; return v === null || v === undefined ? null : String(v); }
    return null;
  }
  function count(re, s) { if (!s) return 0; var g = new RegExp(re.source, 'gi'); var m = s.match(g); return m ? m.length : 0; }
  function liveText() { return all(LIVE).map(function (r) { return r.textContent || ''; }).join('\\n'); }
  function bodyText() { return document.body ? document.body.innerText || '' : ''; }
  if (opts.mode === 'check') {
    var w = W.__ariadneResult;
    if (!w) return { installed: false, fired: null, detail: null };
    if (w.fired) return { installed: true, fired: w.fired, detail: w.detail };
    var g0 = w.goal;
    if (g0.selector) {
      var hit = all(g0.selector).filter(function (el) { return !w.selSeen.has(el) && shown(el); })[0];
      if (hit) return { installed: true, fired: 'selector', detail: (hit.textContent || hit.tagName).trim().slice(0, 200) };
    }
    if (w.textRe) {
      if (count(w.textRe, bodyText()) > w.textBody || count(w.textRe, liveText()) > w.textLive) {
        var t = (bodyText() + ' ' + liveText()).match(w.textRe);
        return { installed: true, fired: 'text', detail: t ? t[0].slice(0, 200) : null };
      }
    }
    if (g0.attribute) {
      var vre = new RegExp(g0.attribute.value, 'i');
      var a = all(g0.attribute.selector).filter(function (el) { var v = valueOf(el, g0.attribute.name); return v !== null && vre.test(v) && !w.attrSeen.has(el); })[0];
      if (a) return { installed: true, fired: 'attribute', detail: g0.attribute.name + '=' + String(valueOf(a, g0.attribute.name)).slice(0, 200) };
    }
    return { installed: true, fired: null, detail: null };
  }
  var fresh = opts.mode === 'fresh';
  var goal = opts.goal || {};
  var st = { goal: goal, fired: null, detail: null, selSeen: new WeakSet(), attrSeen: new WeakSet(), textRe: null, textBody: 0, textLive: 0, live: new WeakMap() };
  if (goal.selector && !fresh) all(goal.selector).forEach(function (el) { if (shown(el)) st.selSeen.add(el); });
  if (goal.text) {
    st.textRe = new RegExp(goal.text, 'i');
    if (!fresh) { st.textBody = count(st.textRe, bodyText()); st.textLive = count(st.textRe, liveText()); }
  }
  if (goal.attribute && !fresh) {
    var re0 = new RegExp(goal.attribute.value, 'i');
    all(goal.attribute.selector).forEach(function (el) { var v = valueOf(el, goal.attribute.name); if (v !== null && re0.test(v)) st.attrSeen.add(el); });
  }
  if (goal.liveRegion) {
    if (!fresh) all(LIVE).forEach(function (r) { st.live.set(r, (r.textContent || '').trim()); });
    var onNode = function (n) {
      if (st.fired) return;
      var el = n && (n.nodeType === 1 ? n : n.parentElement);
      var region = el && el.closest ? el.closest(LIVE) : null;
      if (!region) return;
      var text = (region.textContent || '').trim();
      var before = st.live.has(region) ? st.live.get(region) : '';
      if (text && text !== before) { st.fired = 'liveRegion'; st.detail = text.slice(0, 200); }
    };
    var mo = new MutationObserver(function (records) {
      records.forEach(function (rec) {
        onNode(rec.target);
        if (rec.addedNodes) Array.prototype.forEach.call(rec.addedNodes, function (n) {
          onNode(n);
          if (n.nodeType === 1 && n.querySelectorAll) Array.prototype.forEach.call(n.querySelectorAll(LIVE), onNode);
        });
      });
    });
    mo.observe(document, { subtree: true, childList: true, characterData: true });
  }
  W.__ariadneResult = st;
  return true;
}`;
