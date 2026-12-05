// The stored-data quality rules of `ariadne check` (story check-stored-rules, planner decision 32 ruling 1a).
// Pure functions over a parsed graph (and the measure facts of the same graph): no file, no browser, no
// network. Every threshold is a named constant below and documented in docs/quality.md; where Ariadne's
// sandbox has the same rule (C9, scenarios/ui-quality/thresholds.yaml) the value is the same, and
// test/quality-findings.test.ts pins the two together.
//
// Two classes of finding: `decisive` (code alone decides) and `judge-confirms` (code suspects; the triage
// step sends the state to the judge). A rule that cannot decide on stored data counts the case as
// `undecided` under the missing fact's name and reports nothing.
import { DEFAULTS } from '../config.ts';
import { measureScreens, MEASURES_VERSION, type MeasuresReport } from '../digest.ts';
import type { Box, Control, Graph, Landmark, State } from '../model.ts';
import { structuralContext } from '../measure/graph.ts';
import { measureConnectivity, REACH_FAILED_NOTE } from '../measure/leaves/connectivity.ts';
import { FORBIDDEN_CHAR_GLOBAL } from './findings.ts';

/** The rules' version (semver), written to findings.json as `rules_version`. A rule change bumps it. */
export const RULES_VERSION = '1.0.0';

// ---------- thresholds (docs/quality.md, "Constants") ----------

/** A box at most this wide and this high is the visually-hidden pattern (skip links): not rendered. */
export const VISUALLY_HIDDEN_MAX_PX = 2;
/** Page overflow: the document may be this much wider than the viewport (check 1: scrollWidth - clientWidth <= 1). */
export const PAGE_OVERFLOW_TOLERANCE_PX = 1;
/** Route extensions of non-HTML documents, which Chrome lays out at 980 px when they have no viewport tag. */
export const NON_HTML_EXTENSIONS = ['.md', '.txt', '.json', '.xml', '.csv', '.yaml', '.yml', '.pdf'] as const;
/** WCAG 2.2 2.5.8 minimum target size; C9 `exception_rules.inline-link.min_px`. */
export const TARGET_MIN_WCAG_PX = 24;
/** The touch target size; C9 `target_min_px`. */
export const TARGET_MIN_TOUCH_PX = 44;
/** A member at most this wide is a narrow (touch) member, where the 44 px touch target applies. */
export const NARROW_MEMBER_MAX_WIDTH_PX = 720;
/** Chrome may take at most this share of the first screen; C9 `chrome_max_fraction_phone`, at every member size. */
export const CHROME_MAX_FRACTION = 0.4;
/** Overlap: the intersection must be at least this share of the smaller box. */
export const OVERLAP_MIN_FRACTION = 0.2;
/** Overlap: one box contains the other within this tolerance (a nested pair is not an overlap). */
export const CONTAIN_TOLERANCE_PX = 0.5;
/** Edge overflow: a box may run this far past the left or right viewport edge. */
export const EDGE_TOLERANCE_PX = 1;
/** Inner scroller: same top, same height and an equal horizontal step, each within this tolerance. */
export const ROW_TOLERANCE_PX = 2;
/** Inner scroller: a row needs at least this many controls (positions) at the equal step. */
export const ROW_MIN_CONTROLS = 3;
/** Evidence quotes at most this many characters of a control name. */
export const QUOTE_MAX_CHARS = 60;
/** Evidence lists at most this many names or paths, then "and N more". */
export const LIST_MAX_ITEMS = 5;

/** Error pages: the title or a stored (h1/h2) heading matches, case-insensitive, whole words. */
export const ERROR_PATTERN = /\b(?:404|page not found|not found|something went wrong|error|access denied|forbidden)\b/i;
/** Empty states: the title or a stored (h1/h2) heading matches, case-insensitive, whole words. */
export const EMPTY_PATTERN = /\b(?:no results|nothing here|no items|nothing to show)\b/i;

// ---------- output types ----------

export type FindingClass = 'decisive' | 'judge-confirms';
export type FindingSeverity = 'major' | 'minor' | 'info';

/** Every check id. Within a state, findings.json sorts findings by check id alphabetically, not in this order. */
export const CHECKS = [
  'page-overflow', 'target-size', 'chrome-share', 'chrome-no-main', 'unnamed-control', 'ambiguous-link',
  'missing-main', 'missing-h1', 'nav-drift', 'error-page', 'empty-state', 'overlap', 'edge-overflow',
  'dead-end', 'heavy-screen',
] as const;
export type CheckId = (typeof CHECKS)[number];

/** A finding before the writer gives it an id and tiles (src/quality/findings.ts). */
export interface RuleFinding {
  state: string;
  path: string;
  check: CheckId;
  class: FindingClass;
  severity: FindingSeverity;
  boxes: Box[];
  controls: string[];
  evidence: string;
}

export interface Exclusion {
  state: string;
  check: CheckId;
  reason: string;
}

export interface RuleOutput {
  findings: RuleFinding[];
  /** check -> missing fact -> count of cases. */
  undecided: Partial<Record<CheckId, Record<string, number>>>;
  excluded: Exclusion[];
}

/** What the measure (`connectivity.deadEnd`) and the digest (heavy screens) say per state. */
export interface MeasureFacts {
  /** 1 dead end, 0 not; null with the missing fact when the measure cannot decide ('coverage' or 'reach'). */
  deadEnd: Map<string, { value: 0 | 1 } | { value: null; fact: string }>;
  /** Heavy screens of the digest: state id -> its heavy reasons. */
  heavy: Map<string, string[]>;
  /** Where the heavy screens came from. */
  heavySource: 'measures.json' | 'digest-defaults';
}

// ---------- small helpers ----------

/** The route path: the route with its query (and fragment) dropped. */
export function routePath(route: string): string {
  return route.split(/[?#]/, 1)[0];
}

/** Visible or folded, and not the 2x2 visually-hidden pattern. */
export function isRendered(c: Pick<Control, 'visibility' | 'box'>): boolean {
  return c.visibility !== 'hidden' && !(c.box.width <= VISUALLY_HIDDEN_MAX_PX && c.box.height <= VISUALLY_HIDDEN_MAX_PX);
}

const px = (n: number): string => String(Math.round(n));

/**
 * A control name for evidence: whitespace (a newline and U+2028/U+2029 included) collapsed to one space,
 * the other C12-forbidden characters (zero-width and bidi controls) dropped, at most QUOTE_MAX_CHARS.
 */
export function quoted(name: string): string {
  const clean = name.replace(/\s+/g, ' ').replace(FORBIDDEN_CHAR_GLOBAL, '').replace(/ {2,}/g, ' ').trim();
  const cut = clean.length > QUOTE_MAX_CHARS ? `${clean.slice(0, QUOTE_MAX_CHARS - 1)}…` : clean;
  return JSON.stringify(cut);
}

function listed(items: string[]): string {
  const shown = items.slice(0, LIST_MAX_ITEMS).join(', ');
  return items.length > LIST_MAX_ITEMS ? `${shown} and ${items.length - LIST_MAX_ITEMS} more` : shown;
}

function intersection(a: Box, b: Box): number {
  const w = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const h = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  return w * h;
}

/** `a` contains `b` within CONTAIN_TOLERANCE_PX. */
function contains(a: Box, b: Box): boolean {
  const t = CONTAIN_TOLERANCE_PX;
  return a.x <= b.x + t && a.y <= b.y + t && a.x + a.width >= b.x + b.width - t && a.y + a.height >= b.y + b.height - t;
}

/** The box lies wholly outside the viewport horizontally (an off-canvas drawer or slide). */
function offCanvas(b: Box, vw: number): boolean {
  return b.x + b.width <= 0 || b.x >= vw;
}

/** Area of the union of `boxes` clipped to the rectangle [0, w] x [0, h]. */
export function unionArea(boxes: readonly Box[], w: number, h: number): number {
  const clipped = boxes
    .map((b) => ({ x0: Math.max(0, b.x), x1: Math.min(w, b.x + b.width), y0: Math.max(0, b.y), y1: Math.min(h, b.y + b.height) }))
    .filter((r) => r.x1 > r.x0 && r.y1 > r.y0);
  const xs = [...new Set(clipped.flatMap((r) => [r.x0, r.x1]))].sort((a, b) => a - b);
  let area = 0;
  for (let i = 0; i + 1 < xs.length; i++) {
    const [a, b] = [xs[i], xs[i + 1]];
    const spans = clipped.filter((r) => r.x0 <= a && r.x1 >= b).map((r) => [r.y0, r.y1] as const).sort((p, q) => p[0] - q[0]);
    let covered = 0;
    let end = -Infinity;
    for (const [y0, y1] of spans) {
      if (y0 > end) {
        covered += y1 - y0;
        end = y1;
      } else if (y1 > end) {
        covered += y1 - end;
        end = y1;
      }
    }
    area += covered * (b - a);
  }
  return area;
}

/** The http(s) link target as origin + path (query and fragment dropped), or null for any other href. */
function linkTarget(href: string | null): { key: string; path: string } | null {
  if (href === null) return null;
  let u: URL;
  try {
    u = new URL(href);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  return { key: `${u.origin}${u.pathname}`, path: u.pathname };
}

/**
 * The controls of `cs` that sit in an inner horizontal scroller: a row of at least ROW_MIN_CONTROLS
 * positions with the same top and height and an equal horizontal step (each within ROW_TOLERANCE_PX).
 * Controls at the same position (within the tolerance) count as one position.
 */
export function innerScrollerControls(cs: readonly Control[]): Set<Control> {
  const t = ROW_TOLERANCE_PX;
  const rows: { y: number; h: number; members: Control[] }[] = [];
  for (const c of [...cs].sort((a, b) => a.box.y - b.box.y || a.box.height - b.box.height)) {
    const row = rows.find((r) => Math.abs(r.y - c.box.y) <= t && Math.abs(r.h - c.box.height) <= t);
    if (row) row.members.push(c);
    else rows.push({ y: c.box.y, h: c.box.height, members: [c] });
  }
  const out = new Set<Control>();
  for (const row of rows) {
    if (row.members.length < ROW_MIN_CONTROLS) continue;
    const positions: { x: number; members: Control[] }[] = [];
    for (const c of [...row.members].sort((a, b) => a.box.x - b.box.x)) {
      const last = positions[positions.length - 1];
      if (last && c.box.x - last.x <= t) last.members.push(c);
      else positions.push({ x: c.box.x, members: [c] });
    }
    // Maximal runs of equal steps.
    let start = 0;
    while (start + ROW_MIN_CONTROLS - 1 < positions.length) {
      const step = positions[start + 1].x - positions[start].x;
      let end = start + 1;
      while (end + 1 < positions.length && Math.abs(positions[end + 1].x - positions[end].x - step) <= t) end++;
      if (end - start + 1 >= ROW_MIN_CONTROLS) {
        for (let i = start; i <= end; i++) for (const c of positions[i].members) out.add(c);
        start = end;
      } else start++;
    }
  }
  return out;
}

// ---------- measure facts ----------

/** The digest report in a run's measures.json, checked against the graph it should describe. */
export function measuresFromJson(doc: unknown, g: Graph): Pick<MeasuresReport, 'screens'> {
  const m = doc as Partial<MeasuresReport> | null;
  if (m?.measuresVersion !== MEASURES_VERSION) throw new Error(`measures.json has measuresVersion ${JSON.stringify(m?.measuresVersion)} (expected ${MEASURES_VERSION}); re-run \`ariadne digest\``);
  if (m.snapshotId !== g.snapshot.id) throw new Error(`measures.json is for snapshot ${JSON.stringify(m.snapshotId)}, not ${g.snapshot.id}; re-run \`ariadne digest\``);
  if (!Array.isArray(m.screens)) throw new Error('measures.json has no screens list');
  return { screens: m.screens };
}

/**
 * Dead ends by the measure (`connectivity.deadEnd`, the function `ariadne measure` runs) and heavy
 * screens by the digest: from measures.json when given (`ariadne digest` ran), else the digest library
 * with the default digest settings (DEFAULTS.measure).
 */
export function measureFacts(g: Graph, measures: Pick<MeasuresReport, 'screens'> | null): MeasureFacts {
  const conn = measureConnectivity(structuralContext(g, 1));
  const deadEnd: MeasureFacts['deadEnd'] = new Map();
  for (const s of g.states) {
    const v = conn.states[s.id]?.['connectivity.deadEnd'];
    if (v && v.status === 'ok' && (v.value === 0 || v.value === 1)) deadEnd.set(s.id, { value: v.value });
    else deadEnd.set(s.id, { value: null, fact: v?.error === REACH_FAILED_NOTE ? 'reach' : 'coverage' });
  }
  const screens = measures?.screens ?? measureScreens(g, DEFAULTS.measure, null, []);
  const heavy = new Map<string, string[]>();
  for (const sc of screens) if (sc.heavy) heavy.set(sc.stateId, [...sc.heavyReasons]);
  return { deadEnd, heavy, heavySource: measures ? 'measures.json' : 'digest-defaults' };
}

// ---------- the rules ----------

class Collector implements RuleOutput {
  findings: RuleFinding[] = [];
  undecided: RuleOutput['undecided'] = {};
  excluded: Exclusion[] = [];
  undecide(check: CheckId, fact: string, n = 1): void {
    const m = (this.undecided[check] ??= {});
    m[fact] = (m[fact] ?? 0) + n;
  }
}

type Add = (f: Omit<RuleFinding, 'state' | 'path'>) => void;

function pageOverflow(s: State, vw: number, add: Add, out: Collector): void {
  if (!s.screenshot) return out.undecide('page-overflow', 'screenshot');
  const w = s.screenshot.width;
  if (w <= vw + PAGE_OVERFLOW_TOLERANCE_PX) return;
  const path = routePath(s.route).toLowerCase();
  if (NON_HTML_EXTENSIONS.some((ext) => path.endsWith(ext))) {
    out.excluded.push({ state: s.id, check: 'page-overflow', reason: 'non-html-document' });
    return;
  }
  add({
    check: 'page-overflow', class: 'decisive', severity: 'major',
    boxes: [{ x: vw, y: 0, width: w - vw, height: s.screenshot.height }], controls: [],
    evidence: `document ${px(w)} px wide on a ${px(vw)} px viewport`,
  });
}

function targetSize(s: State, vw: number, add: Add, out: Collector): void {
  const narrow = vw <= NARROW_MEMBER_MAX_WIDTH_PX;
  for (const c of s.controls) {
    if (!isRendered(c) || c.disabled) continue;
    const { width: w, height: h } = c.box;
    const smallW = w < TARGET_MIN_WCAG_PX;
    const smallH = h < TARGET_MIN_WCAG_PX;
    const size = `${px(w)}x${px(h)} px`;
    if (smallW && smallH) {
      if (c.role === 'checkbox' || c.role === 'radio') out.undecide('target-size', 'label');
      else add({ check: 'target-size', class: 'decisive', severity: 'major', boxes: [c.box], controls: [c.key], evidence: `${c.role} ${quoted(c.name)} ${size}, under ${TARGET_MIN_WCAG_PX} px both ways` });
    } else if (smallW || smallH) out.undecide('target-size', 'inline');
    else if (narrow && (w < TARGET_MIN_TOUCH_PX || h < TARGET_MIN_TOUCH_PX)) {
      add({ check: 'target-size', class: 'decisive', severity: 'minor', boxes: [c.box], controls: [c.key], evidence: `${c.role} ${quoted(c.name)} ${size}, under the ${TARGET_MIN_TOUCH_PX} px touch target` });
    }
  }
}

function chromeShare(s: State, landmarks: Landmark[], vw: number, vh: number, add: Add): void {
  const main = landmarks.find((l) => l.role === 'main');
  if (!main) {
    add({ check: 'chrome-no-main', class: 'judge-confirms', severity: 'info', boxes: [], controls: [], evidence: 'no main landmark: the chrome share of the first screen cannot be decided by code' });
    return;
  }
  const chrome = landmarks.filter((l) => l.role === 'banner' || l.role === 'navigation');
  const mainTop = main.box.y / vh;
  const area = unionArea(chrome.map((l) => l.box), vw, vh) / (vw * vh);
  if (mainTop <= CHROME_MAX_FRACTION && area <= CHROME_MAX_FRACTION) return;
  add({
    check: 'chrome-share', class: 'decisive', severity: 'major', boxes: [main.box, ...chrome.map((l) => l.box)], controls: [],
    evidence: `main starts at ${mainTop.toFixed(2)} of the viewport height; banner and navigation cover ${area.toFixed(2)} of the first screen (limit ${CHROME_MAX_FRACTION.toFixed(2)})`,
  });
}

function unnamedControls(s: State, add: Add): void {
  for (const c of s.controls) {
    if (!isRendered(c) || c.disabled || c.name.trim() !== '') continue;
    add({ check: 'unnamed-control', class: 'decisive', severity: 'major', boxes: [c.box], controls: [c.key], evidence: `${c.role} with no accessible name, ${px(c.box.width)}x${px(c.box.height)} px at ${px(c.box.x)},${px(c.box.y)}` });
  }
}

function ambiguousLinks(s: State, add: Add): void {
  const byName = new Map<string, { name: string; targets: Map<string, string>; links: Control[] }>();
  for (const c of s.controls) {
    if (c.role !== 'link' || !isRendered(c)) continue;
    const t = linkTarget(c.href);
    const k = c.name.trim().toLowerCase();
    if (t === null || k === '') continue;
    let e = byName.get(k);
    if (!e) byName.set(k, (e = { name: c.name.trim(), targets: new Map(), links: [] }));
    e.targets.set(t.key, t.path);
    e.links.push(c);
  }
  for (const e of byName.values()) {
    if (e.targets.size < 2) continue;
    const paths = [...new Set(e.targets.values())].sort();
    const origins = paths.length < e.targets.size ? ' (on different sites)' : '';
    add({
      check: 'ambiguous-link', class: 'decisive', severity: 'minor', boxes: e.links.map((c) => c.box), controls: e.links.map((c) => c.key),
      evidence: `${e.links.length} links named ${quoted(e.name)} lead to ${e.targets.size} places: ${listed(paths)}${origins}`,
    });
  }
}

function landmarksAndHeadings(s: State, add: Add, out: Collector): void {
  if (s.landmarks === null) out.undecide('missing-main', 'landmarks');
  else if (!s.landmarks.some((l) => l.role === 'main')) {
    add({ check: 'missing-main', class: 'decisive', severity: 'info', boxes: [], controls: [], evidence: 'no main landmark' });
  }
  // Stored headings are the h1 and h2 texts without their level (docs/graph-schema.md, State): only an
  // empty list proves there is no h1.
  if (s.headings.length === 0) add({ check: 'missing-h1', class: 'decisive', severity: 'info', boxes: [], controls: [], evidence: 'no level-1 heading (no h1 or h2 stored)' });
  else out.undecide('missing-h1', 'heading-level');
}

function textFlags(s: State, add: Add): void {
  const texts: [string, string][] = [['title', s.title], ...s.headings.map((h) => ['heading', h] as [string, string])];
  for (const [check, re] of [['error-page', ERROR_PATTERN], ['empty-state', EMPTY_PATTERN]] as const) {
    for (const [where, text] of texts) {
      const m = text.match(re);
      if (!m) continue;
      add({ check, class: 'judge-confirms', severity: 'info', boxes: [], controls: [], evidence: `${where} matches ${JSON.stringify(m[0].toLowerCase())}` });
      break;
    }
  }
}

function overlaps(s: State, vw: number, add: Add, out: Collector): void {
  const cs = s.controls.filter((c) => isRendered(c) && c.box.width > 0 && c.box.height > 0);
  for (let i = 0; i < cs.length; i++) {
    for (let j = i + 1; j < cs.length; j++) {
      const [A, B] = [cs[i], cs[j]];
      const ov = intersection(A.box, B.box);
      if (ov <= 0) continue;
      const smaller = Math.min(A.box.width * A.box.height, B.box.width * B.box.height);
      if (ov / smaller < OVERLAP_MIN_FRACTION) continue;
      if (contains(A.box, B.box) || contains(B.box, A.box)) continue;
      if (A.navLandmark !== null && B.navLandmark !== null) continue;
      if (offCanvas(A.box, vw) || offCanvas(B.box, vw)) {
        out.excluded.push({ state: s.id, check: 'overlap', reason: 'off-canvas' });
        continue;
      }
      add({
        check: 'overlap', class: 'judge-confirms', severity: 'minor', boxes: [A.box, B.box], controls: [A.key, B.key],
        evidence: `${A.role} ${quoted(A.name)} and ${B.role} ${quoted(B.name)} overlap by ${Math.round((100 * ov) / smaller)}% of the smaller box`,
      });
    }
  }
}

function edgeOverflow(s: State, vw: number, add: Add, out: Collector): void {
  const content = s.controls.filter((c) => isRendered(c) && c.navLandmark === null);
  const past = content.filter((c) => c.box.x + c.box.width > vw + EDGE_TOLERANCE_PX || c.box.x < -EDGE_TOLERANCE_PX);
  if (past.length === 0) return;
  const rows = innerScrollerControls(content);
  for (const c of past) {
    if (rows.has(c)) {
      out.excluded.push({ state: s.id, check: 'edge-overflow', reason: 'inner-scroller' });
      continue;
    }
    const edge = c.box.x < -EDGE_TOLERANCE_PX ? 'left' : 'right';
    add({
      check: 'edge-overflow', class: 'judge-confirms', severity: 'minor', boxes: [c.box], controls: [c.key],
      evidence: `${c.role} ${quoted(c.name)} runs past the ${edge} edge (x ${px(c.box.x)} to ${px(c.box.x + c.box.width)} on a ${px(vw)} px viewport)`,
    });
  }
}

const navKey = (c: Control): string => `${c.role}:${c.name}`;
const nameOfNavKey = (k: string): string => k.slice(k.indexOf(':') + 1);

/**
 * Navigation drift: per state with a navigation landmark, the set of (role, name) of the non-hidden
 * controls inside one; the run's most common set is the reference (ties: the smaller key), and every
 * other state gets a finding. A state with no navigation landmark is not compared.
 */
function navDrift(g: Graph, addFor: (s: State) => Add, out: Collector): void {
  const sets = new Map<State, Map<string, Control>>();
  for (const s of g.states) {
    if (s.landmarks === null) {
      out.undecide('nav-drift', 'landmarks');
      continue;
    }
    if (!s.landmarks.some((l) => l.role === 'navigation')) continue;
    const m = new Map<string, Control>();
    for (const c of s.controls) if (c.navLandmark !== null && c.visibility !== 'hidden' && !m.has(navKey(c))) m.set(navKey(c), c);
    sets.set(s, m);
  }
  const counts = new Map<string, number>();
  const keyOf = new Map<State, string>();
  for (const [s, m] of sets) {
    const k = JSON.stringify([...m.keys()].sort());
    keyOf.set(s, k);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  if (counts.size < 2) return;
  const [refKey, refCount] = [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))[0];
  const ref = new Set(JSON.parse(refKey) as string[]);
  const names = (ks: string[]): string => (ks.length ? listed(ks.map((k) => quoted(nameOfNavKey(k)))) : 'none');
  for (const [s, m] of sets) {
    if (keyOf.get(s) === refKey) continue;
    const added = [...m.keys()].filter((k) => !ref.has(k)).sort();
    const missing = [...ref].filter((k) => !m.has(k)).sort();
    addFor(s)({
      check: 'nav-drift', class: 'decisive', severity: 'minor',
      boxes: (s.landmarks ?? []).filter((l) => l.role === 'navigation').map((l) => l.box),
      controls: added.map((k) => m.get(k)!.key),
      evidence: `navigation differs from the most common set (${refCount} of ${sets.size} states): added ${names(added)}; missing ${names(missing)}`,
    });
  }
}

function measureFindings(s: State, facts: MeasureFacts, add: Add, out: Collector): void {
  const d = facts.deadEnd.get(s.id);
  if (d && d.value === null) out.undecide('dead-end', d.fact);
  else if (d?.value === 1) add({ check: 'dead-end', class: 'decisive', severity: 'minor', boxes: [], controls: [], evidence: 'no way onward from this state but browser Back (complete coverage)' });
  const heavy = facts.heavy.get(s.id);
  if (heavy) add({ check: 'heavy-screen', class: 'decisive', severity: 'info', boxes: [], controls: [], evidence: `heavy screen (${facts.heavySource}): ${heavy.join('; ')}` });
}

/** Every stored-data rule over one graph. Findings come out in no particular order; the writer sorts them. */
export function runRules(g: Graph, facts: MeasureFacts): RuleOutput {
  const out = new Collector();
  const { width: vw, height: vh } = g.snapshot.viewport;
  const addFor = (s: State): Add => (f) => out.findings.push({ state: s.id, path: routePath(s.route), ...f });
  for (const s of g.states) {
    const add = addFor(s);
    pageOverflow(s, vw, add, out);
    targetSize(s, vw, add, out);
    if (s.landmarks === null) out.undecide('chrome-share', 'landmarks');
    else chromeShare(s, s.landmarks, vw, vh, add);
    unnamedControls(s, add);
    ambiguousLinks(s, add);
    landmarksAndHeadings(s, add, out);
    textFlags(s, add);
    overlaps(s, vw, add, out);
    edgeOverflow(s, vw, add, out);
    measureFindings(s, facts, add, out);
  }
  navDrift(g, addFor, out);
  return { findings: out.findings, undecided: out.undecided, excluded: out.excluded };
}
