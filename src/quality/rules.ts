// The quality rules of `ariadne check`: the stored-data rules (story check-stored-rules, planner decision 32
// ruling 1a) and the live rules that replace some of them where the run has live facts (story check-live-rules,
// ruling 2: quality-facts.json and State.styles, contrastSamples and audits). Pure functions over a parsed graph,
// the measure facts of the same graph and the parsed facts: no file, no browser, no network. Every threshold is
// a named constant below and documented in docs/quality.md; where Ariadne's sandbox has the same rule
// (C9, scenarios/ui-quality/thresholds.yaml) the value is the same, and
// test/quality-findings.test.ts pins the two together.
//
// Two classes of finding: `decisive` (code alone decides) and `judge-confirms` (code suspects; the triage
// step sends the state to the judge). A rule that cannot decide on stored data counts the case as
// `undecided` under the missing fact's name and reports nothing. A state or control the live facts do not
// cover is checked by its stored rule.
import { DEFAULTS } from '../config.ts';
import { measureScreens, MEASURES_VERSION, type MeasuresReport } from '../digest.ts';
import type { Box, ContrastSample, Control, Graph, Landmark, State } from '../model.ts';
import { structuralContext } from '../measure/graph.ts';
import { EDGES_LOST_NOTE, measureConnectivity, REACH_FAILED_NOTE } from '../measure/leaves/connectivity.ts';
import {
  controlFacts, safeControlKey, safeControlName, safeRoutePath, stateFacts,
  type ClippedTextFact, type QualityControlFacts, type QualityFactsFile, type StateQualityFacts, type TellKey,
} from './facts.ts';
import { FORBIDDEN_CHAR_GLOBAL } from './findings.ts';

/**
 * The stored rules' version (semver), written to findings.json as `rules_version` for a run without live
 * facts. A change to a stored rule bumps it.
 */
export const RULES_VERSION = '1.0.0';
/** The version written for a run with live facts. A change to any rule bumps it. */
export const LIVE_RULES_VERSION = '1.2.0';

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
/** A fixed control covering at least this share of the viewport in both axes is a full-screen backdrop. */
export const BACKDROP_MIN_FRACTION = 0.9;
/** Edge overflow: a box may run this far past the left or right viewport edge. */
export const EDGE_TOLERANCE_PX = 1;
/** Inner scroller: same top, same height and an equal horizontal step, each within this tolerance. */
export const ROW_TOLERANCE_PX = 2;
/** Inner scroller: a row needs at least this many controls (positions) at the equal step. */
export const ROW_MIN_CONTROLS = 3;
/** Text size: the smallest text, in rem; C9 `text_min_rem`. */
export const TEXT_MIN_REM = 0.75;
/** The root font size that TEXT_MIN_REM is measured against (the facts hold computed px, not the root's size). */
export const ROOT_FONT_PX = 16;
/** Text size on a touch member: the smallest text of a text field; C9 `control_text_min_px_touch`. */
export const CONTROL_TEXT_MIN_TOUCH_PX = 16;
/** Text size: a computed size may be this much under a minimum (check 3's rounding tolerance). */
export const FONT_TOLERANCE_PX = 0.01;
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
  // Written only for a run with live facts.
  'clipped-text', 'designed-truncation', 'fixed-overlay', 'text-size', 'contrast', 'contrast-review',
  // Generated-page tells (live facts only).
  'eyebrow', 'gradient-text', 'side-tab', 'transition-all', 'ease-in', 'undefined-ease-var', 'mono-label', 'nested-card',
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
  /**
   * Tells apart findings of one check on one state that name no control or the same one (a clipped element, a
   * text with low contrast). It goes into the finding's id and nowhere else.
   */
  at?: string;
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
    else deadEnd.set(s.id, { value: null, fact: v?.error === REACH_FAILED_NOTE || v?.error === EDGES_LOST_NOTE ? 'reach' : 'coverage' });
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

type Add = (f: Omit<RuleFinding, 'state' | 'path' | 'boxes' | 'controls'> & { boxes: readonly Box[]; controls: readonly string[] }) => void;

/** A touch member: the touch target and field text minimums apply, and a title cannot be read. */
const isTouch = (vw: number): boolean => vw <= NARROW_MEMBER_MAX_WIDTH_PX;

function pageOverflow(s: State, live: StateQualityFacts | undefined, vw: number, add: Add, out: Collector): void {
  let [w, height, limit] = [0, 0, vw];
  if (live) {
    // The narrower of the two: a page without a viewport tag is laid out at 980 px on a phone, and a classic
    // scrollbar takes its width from the client area.
    const { scrollWidth, clientWidth, scrollHeight } = live.doc;
    [w, height] = [scrollWidth, scrollHeight];
    if (clientWidth > 0) limit = Math.min(vw, clientWidth);
  } else if (s.screenshot) ({ width: w, height } = s.screenshot);
  else return out.undecide('page-overflow', 'screenshot');
  if (w <= limit + PAGE_OVERFLOW_TOLERANCE_PX) return;
  const path = routePath(s.route).toLowerCase();
  if (NON_HTML_EXTENSIONS.some((ext) => path.endsWith(ext))) {
    out.excluded.push({ state: s.id, check: 'page-overflow', reason: 'non-html-document' });
    return;
  }
  add({
    check: 'page-overflow', class: 'decisive', severity: 'major',
    boxes: [{ x: limit, y: 0, width: w - limit, height }], controls: [],
    evidence: `document ${px(w)} px wide on a ${px(limit)} px viewport`,
  });
}

type FactLookup = (live: StateQualityFacts, c: Control) => QualityControlFacts | undefined;

function targetSize(s: State, live: StateQualityFacts | undefined, factOf: FactLookup, vw: number, add: Add, out: Collector): void {
  const narrow = isTouch(vw);
  for (const c of s.controls) {
    if (!isRendered(c) || c.disabled) continue;
    const f = live && factOf(live, c);
    if (f) {
      liveTargetSize(c, f, narrow, add);
      continue;
    }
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

function chromeShare(landmarks: Landmark[], live: StateQualityFacts | undefined, vw: number, vh: number, add: Add): void {
  const main = landmarks.find((l) => l.role === 'main');
  if (!main) {
    if (live) return liveChromeNoMain(live, vh, add);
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

function ambiguousLinks(s: State, show: (path: string) => string, add: Add): void {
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
      evidence: `${e.links.length} links named ${quoted(e.name)} lead to ${e.targets.size} places: ${listed(paths.map(show))}${origins}`,
    });
  }
}

function landmarksAndHeadings(s: State, live: StateQualityFacts | undefined, add: Add, out: Collector): void {
  if (s.landmarks === null) out.undecide('missing-main', 'landmarks');
  else if (!s.landmarks.some((l) => l.role === 'main')) {
    add({ check: 'missing-main', class: 'decisive', severity: 'info', boxes: [], controls: [], evidence: 'no main landmark' });
  }
  if (live) {
    if (live.firstH1 === null) add({ check: 'missing-h1', class: 'decisive', severity: 'info', boxes: [], controls: [], evidence: 'no visible level-1 heading' });
    return;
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

function overlaps(s: State, live: StateQualityFacts | undefined, factOf: FactLookup, vw: number, vh: number, add: Add, out: Collector): void {
  const cs = s.controls.filter((c) => isRendered(c) && c.box.width > 0 && c.box.height > 0);
  const facts = cs.map((c) => live && factOf(live, c));
  for (let i = 0; i < cs.length; i++) {
    for (let j = i + 1; j < cs.length; j++) {
      const [A, B] = [cs[i], cs[j]];
      const [fa, fb] = [facts[i], facts[j]];
      if (fa && fb) {
        liveOverlap(s, A, fa, B, fb, vw, vh, add, out);
        continue;
      }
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

function edgeOverflow(s: State, live: StateQualityFacts | undefined, factOf: FactLookup, vw: number, add: Add, out: Collector): void {
  const content: Control[] = [];
  const liveEntries: { c: Control; f: QualityControlFacts }[] = [];
  const fixedLive: Control[] = [];
  for (const c of s.controls) {
    if (!isRendered(c)) continue;
    const f = live && factOf(live, c);
    if (f) {
      liveEntries.push({ c, f });
      if (f.position === 'fixed') fixedLive.push(c);
    } else if (c.navLandmark === null) content.push(c);
  }
  const fixedRows = fixedLive.length >= ROW_MIN_CONTROLS ? innerScrollerControls(fixedLive) : new Set<Control>();
  for (const { c, f } of liveEntries) liveEdgeOverflow(s, c, f, vw, fixedRows.has(c), add, out);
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

// ---------- the live rules (quality-facts.json, State.styles, contrastSamples and audits) ----------

const underEither = (b: Box, min: number): boolean => b.width < min || b.height < min;

/** The box of the label that takes the click of a native checkbox, radio or switch input, or null for any other control. */
function clickLabel(c: Control, f: QualityControlFacts): Box | null {
  return c.tag.toLowerCase() === 'input' && (c.role === 'checkbox' || c.role === 'radio' || c.role === 'switch')
    ? f.label?.box ?? null : null;
}

function liveTargetSize(c: Control, f: QualityControlFacts, touch: boolean, add: Add): void {
  const label = clickLabel(c, f);
  const inline = f.display === 'inline' && f.inTextBlock;
  const under = (min: number): boolean => underEither(c.box, min) && (label === null || underEither(label, min));
  const what = `${inline ? 'inline ' : ''}${c.role} ${quoted(c.name)} ${px(c.box.width)}x${px(c.box.height)} px`
    + (label ? ` (its label ${px(label.width)}x${px(label.height)} px)` : '');
  const report = (severity: FindingSeverity, rest: string): void =>
    add({ check: 'target-size', class: 'decisive', severity, boxes: [c.box], controls: [c.key], evidence: `${what}, ${rest}` });
  if (inline) {
    // WCAG 2.5.8 exempts a link in a sentence. On touch C9 still asks the inline-link minimum of it.
    if (touch && under(TARGET_MIN_WCAG_PX)) report('minor', `under the ${TARGET_MIN_WCAG_PX} px inline link minimum for touch`);
  } else if (under(TARGET_MIN_WCAG_PX)) report('major', `under ${TARGET_MIN_WCAG_PX} px`);
  else if (touch && under(TARGET_MIN_TOUCH_PX)) report('minor', `under the ${TARGET_MIN_TOUCH_PX} px touch target`);
}

function liveChromeNoMain(live: StateQualityFacts, vh: number, add: Add): void {
  const h1 = live.firstH1;
  const flag = (boxes: Box[], evidence: string): void =>
    add({ check: 'chrome-no-main', class: 'judge-confirms', severity: 'info', boxes, controls: [], evidence });
  if (h1 === null) return flag([], 'no main landmark and no visible level-1 heading: code cannot tell where the content starts');
  const top = h1.y / vh;
  if (top > CHROME_MAX_FRACTION) flag([h1], `no main landmark; the first level-1 heading starts at ${top.toFixed(2)} of the viewport height (limit ${CHROME_MAX_FRACTION.toFixed(2)})`);
}

const area = (b: Box): number => b.width * b.height;
const overlay = (f: QualityControlFacts): boolean => f.position === 'fixed' || f.position === 'sticky';

/** The share of the smaller box that two boxes have in common; 0 for an empty box. */
function sharedFraction(a: Box, b: Box): number {
  const smaller = Math.min(area(a), area(b));
  return smaller > 0 ? intersection(a, b) / smaller : 0;
}

/** Never decisive: after clipping and the hit test, designed overlays (carousel arrows, badges) remain. */
function liveOverlap(s: State, A: Control, fa: QualityControlFacts, B: Control, fb: QualityControlFacts, vw: number, vh: number, add: Add, out: Collector): void {
  // Position is inherited in the facts, so a fixed control and a non-fixed one are on separate layers (a fixed
  // panel covering a button, or a fixed floating button over a card); same-layer containment stays treated as nested.
  const fixedVsOther = (fa.position === 'fixed') !== (fb.position === 'fixed');
  const nested = contains(A.box, B.box) || contains(B.box, A.box);
  if (!fixedVsOther && nested) return;
  const exclude = (reason: string): void => void out.excluded.push({ state: s.id, check: 'overlap', reason });
  if (fixedVsOther && nested) {
    const [fixed, fixedFacts] = fa.position === 'fixed' ? [A, fa] : [B, fb];
    const fbBox = fixedFacts.visible ?? fixed.box;
    if (fbBox.width >= vw * BACKDROP_MIN_FRACTION && fbBox.height >= vh * BACKDROP_MIN_FRACTION) return exclude('backdrop');
  }
  const [va, vb] = [fa.visible, fb.visible];
  const shared = va && vb ? sharedFraction(va, vb) : 0;
  if (shared < OVERLAP_MIN_FRACTION) {
    // The stored boxes overlap and what can be seen of them does not: say why the pair is gone.
    if (sharedFraction(A.box, B.box) >= OVERLAP_MIN_FRACTION) exclude(va && vb ? 'clipped' : 'no-visible-box');
    return;
  }
  if (offCanvas(va!, vw) || offCanvas(vb!, vw)) return exclude('off-canvas');
  // onTop is null below the first screen (the crawl measures without scrolling): only two misses exclude.
  if (fa.onTop === false && fb.onTop === false) return exclude('not-on-top');
  const percent = `${Math.round(100 * shared)}% of the smaller visible box`;
  const common = { class: 'judge-confirms', severity: 'minor', boxes: [va!, vb!], controls: [A.key, B.key] } as const;
  if (overlay(fa) !== overlay(fb)) {
    const [top, other, position] = overlay(fa) ? [A, B, fa.position] : [B, A, fb.position];
    add({ check: 'fixed-overlay', ...common, evidence: `${position} ${top.role} ${quoted(top.name)} and ${other.role} ${quoted(other.name)} overlap by ${percent}` });
  } else add({ check: 'overlap', ...common, evidence: `${A.role} ${quoted(A.name)} and ${B.role} ${quoted(B.name)} overlap by ${percent}` });
}

/**
 * A visible box is already cut by every clipping ancestor, scroll containers included, so one that reaches
 * past the edge uncut sits in neither.
 */
function liveEdgeOverflow(s: State, c: Control, f: QualityControlFacts, vw: number, inFixedScroller: boolean, add: Add, out: Collector): void {
  const past = (b: Box): boolean => b.x + b.width > vw + EDGE_TOLERANCE_PX;
  if (!past(c.box)) return;
  const v = f.visible;
  // The collector clips fixed chains to the viewport width, so a fixed control whose visible box ends at the
  // viewport right edge may be overflowing the viewport (unless it sits in a fixed horizontal scroller strip).
  const fixedCutAtEdge = f.position === 'fixed' && v !== null && Math.abs((v.x + v.width) - vw) <= EDGE_TOLERANCE_PX;
  if (fixedCutAtEdge && inFixedScroller) {
    out.excluded.push({ state: s.id, check: 'edge-overflow', reason: 'inner-scroller' });
    return;
  }
  const cut = v !== null && v.x + v.width < c.box.x + c.box.width - EDGE_TOLERANCE_PX;
  if (v === null || (!fixedCutAtEdge && (cut || !past(v)))) {
    out.excluded.push({ state: s.id, check: 'edge-overflow', reason: v === null ? 'no-visible-box' : 'clipped' });
    return;
  }
  const extent = fixedCutAtEdge ? c.box : v;
  add({
    check: 'edge-overflow', class: 'judge-confirms', severity: 'minor', boxes: [v], controls: [c.key],
    evidence: `${c.role} ${quoted(c.name)} runs past the right edge (x ${px(extent.x)} to ${px(extent.x + extent.width)} on a ${px(vw)} px viewport)`,
  });
}

/** Gives each box of a state's check its own `at`: the box, and a count for a second one in the same place. */
function places(): (b: Box) => string {
  const seen = new Map<string, number>();
  return (b) => {
    const key = [b.x, b.y, b.width, b.height].join(',');
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    return n === 1 ? key : `${key}#${n}`;
  };
}

const CUT_WORDS: Record<ClippedTextFact['axis'], string> = { x: 'sideways', y: 'below', both: 'sideways and below' };

function clippedText(s: State, live: StateQualityFacts, vw: number, add: Add, out: Collector): void {
  const touch = isTouch(vw);
  const at = places();
  for (const c of live.clipped) {
    if (c.inScroller) {
      out.excluded.push({ state: s.id, check: 'clipped-text', reason: 'inner-scroller' });
      continue;
    }
    const where = `${CUT_WORDS[c.axis]} at ${px(c.box.x)},${px(c.box.y)} (${px(c.box.width)}x${px(c.box.height)} px)`;
    const common = { class: 'decisive', boxes: [c.box], controls: [], at: at(c.box) } as const;
    if (c.truncation === 'line-clamp') add({ check: 'designed-truncation', severity: 'minor', ...common, evidence: `text cut by a line clamp ${where}` });
    else if (c.truncation === 'ellipsis' && c.hasTitle && !touch) continue; // a fine pointer can read the title
    else {
      const how = c.truncation === 'ellipsis' ? ` with an ellipsis${c.hasTitle ? ' (touch cannot read its title)' : ' and no title'}` : '';
      add({ check: 'clipped-text', severity: 'major', ...common, evidence: `text cut off ${where}${how}` });
    }
  }
}

const TEXT_MIN_PX = TEXT_MIN_REM * ROOT_FONT_PX;
const FIELD_TAGS = new Set(['input', 'select', 'textarea']);
/** Form controls that hold no typed or chosen text of their own (check 3 leaves them out of the touch minimum). */
const NOT_TEXT_FIELD_ROLES = new Set(['checkbox', 'radio', 'switch', 'slider', 'button']);
/** Under `min`, within the tolerance. A size of 0 hides the text (icon buttons do it), so it is no text size. */
const smallText = (fontPx: number, min: number): boolean => fontPx > 0 && fontPx + FONT_TOLERANCE_PX < min;
const oneDecimal = (n: number): string => String(Math.round(n * 10) / 10);

function textSize(s: State, live: StateQualityFacts, factOf: FactLookup, vw: number, add: Add, out: Collector): void {
  const touch = isTouch(vw);
  for (const c of s.controls) {
    if (!isRendered(c)) continue;
    const size = factOf(live, c)?.fontSizePx;
    if (size === undefined) continue;
    const field = touch && FIELD_TAGS.has(c.tag.toLowerCase()) && !NOT_TEXT_FIELD_ROLES.has(c.role);
    const why = smallText(size, TEXT_MIN_PX) ? `under ${TEXT_MIN_REM} rem (${TEXT_MIN_PX} px)`
      : field && smallText(size, CONTROL_TEXT_MIN_TOUCH_PX) ? `under the ${CONTROL_TEXT_MIN_TOUCH_PX} px a text field needs on touch` : null;
    if (why) add({ check: 'text-size', class: 'decisive', severity: 'minor', boxes: [c.box], controls: [c.key], evidence: `${c.role} ${quoted(c.name)} has ${oneDecimal(size)} px text, ${why}` });
  }
  if (s.styles === null) return out.undecide('text-size', 'styles');
  const small = Object.entries(s.styles.fontSizes)
    .map(([size, n]) => ({ size: Number.parseFloat(size), n }))
    .filter(({ size }) => smallText(size, TEXT_MIN_PX))
    .sort((a, b) => a.size - b.size);
  if (small.length === 0) return;
  add({
    check: 'text-size', class: 'decisive', severity: 'minor', boxes: [], controls: [],
    evidence: `text under ${TEXT_MIN_REM} rem (${TEXT_MIN_PX} px): ${listed(small.map(({ size, n }) => `${oneDecimal(size)} px on ${n} element${n === 1 ? '' : 's'}`))}`,
  });
}

const sameBox = (a: Box, b: Box): boolean => a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

/**
 * axe's color-contrast results. `audits` holds one box per failing text; `contrastSamples` the colours of the
 * same texts, then of those axe could not settle (an empty `bg`).
 */
function contrast(s: State, add: Add, out: Collector): void {
  const axe = s.audits?.engines.axe ?? null;
  if (axe === null || axe.error !== null) return out.undecide('contrast', 'axe');
  const samples = s.contrastSamples ?? [];
  const disabled = new Set(s.controls.filter((c) => c.disabled).map((c) => c.key));
  const exempt = (x: ContrastSample | undefined): boolean => {
    if (!x || x.controlKey === null || !disabled.has(safeControlKey(x.controlKey))) return false;
    out.excluded.push({ state: s.id, check: x.bg === '' ? 'contrast-review' : 'contrast', reason: 'disabled' });
    return true;
  };
  const ratioOf = new Map((s.audits?.contrast?.failing ?? []).map((f) => [f.sample, f.wcag2Ratio]));
  const failing = samples.flatMap((sample, index) => (sample.bg === '' ? [] : [{ sample, index }]));
  const at = places();
  const common = { check: 'contrast', class: 'decisive', severity: 'major' } as const;
  for (const v of axe.violations) {
    if (v.rule !== 'color-contrast') continue;
    for (const box of v.boxes) {
      const i = failing.findIndex((f) => sameBox(f.sample.box, box));
      const [hit] = i < 0 ? [] : failing.splice(i, 1);
      if (exempt(hit?.sample)) continue;
      const ratio = hit && ratioOf.get(hit.index);
      add({
        ...common, boxes: [box], controls: hit && hit.sample.controlKey !== null ? [safeControlKey(hit.sample.controlKey)] : [], at: at(box),
        evidence: `text contrast ${ratio === undefined ? '' : `${ratio.toFixed(2)}:1 `}under WCAG AA at ${px(box.x)},${px(box.y)}`
          + (hit ? ` (${hit.sample.fg || 'unknown'} on ${hit.sample.bg}, ${oneDecimal(hit.sample.fontSizePx)} px)` : ''),
      });
    }
    const rest = v.count - v.boxes.length;
    if (rest > 0) add({ ...common, boxes: [], controls: [], at: 'no-box', evidence: `${rest} more text element${rest === 1 ? '' : 's'} under WCAG AA contrast, with no box recorded` });
  }
  const review = samples.filter((x) => x.bg === '' && !exempt(x));
  if (review.length === 0) return;
  add({
    check: 'contrast-review', class: 'judge-confirms', severity: 'minor', boxes: review.map((x) => x.box), controls: [],
    evidence: `axe could not settle the contrast of ${review.length} text element${review.length === 1 ? '' : 's'} (text over an image, a gradient or another element)`,
  });
}

/**
 * The generated-page tells (docs/quality.md, "Generated-page tells"): style patterns that mark a page as
 * machine-made. One finding per check per state, with the boxes the collector kept (at most `TELL_BOX_CAP`) and the count.
 */
const TELLS: readonly { key: TellKey; check: CheckId; class: FindingClass; severity: FindingSeverity; what: string }[] = [
  { key: 'eyebrow', check: 'eyebrow', class: 'decisive', severity: 'info', what: 'short all-caps, letter-spaced label set just above a heading (an eyebrow)' },
  { key: 'gradientText', check: 'gradient-text', class: 'decisive', severity: 'minor', what: 'text painted with a gradient (background-clip: text)' },
  { key: 'sideTab', check: 'side-tab', class: 'decisive', severity: 'minor', what: 'rounded box with a coloured bar down one side (one-sided border or inset shadow)' },
  { key: 'transitionAll', check: 'transition-all', class: 'decisive', severity: 'minor', what: 'transition on all properties (`transition: all`, or no property named)' },
  { key: 'easeIn', check: 'ease-in', class: 'decisive', severity: 'info', what: 'transition with ease-in timing, which starts slow and feels laggy on UI' },
  { key: 'monoLabel', check: 'mono-label', class: 'judge-confirms', severity: 'info', what: 'small monospace label that is not code or data' },
  { key: 'nestedCard', check: 'nested-card', class: 'judge-confirms', severity: 'info', what: 'card (rounded box with a shadow or border) inside another card' },
];

function tells(live: StateQualityFacts, add: Add, out: Collector): void {
  const t = live.tells;
  if (!t) {
    for (const x of TELLS) out.undecide(x.check, 'tells');
    return out.undecide('undefined-ease-var', 'tells');
  }
  for (const x of TELLS) {
    const { count, boxes } = t[x.key];
    if (count === 0) continue;
    add({ check: x.check, class: x.class, severity: x.severity, boxes, controls: [], evidence: `${x.what}: ${count} element${count === 1 ? '' : 's'}` });
  }
  const names = t.easeVars.undefinedNames;
  if (names.length > 0) {
    add({
      check: 'undefined-ease-var', class: 'decisive', severity: 'minor', boxes: [], controls: [],
      evidence: `var() uses ${names.length === 1 ? 'an easing variable' : 'easing variables'} with no fallback that nothing defines: ${listed(names)}`
        + (t.easeVars.sheetsUnread > 0 ? ` (${t.easeVars.sheetsUnread} cross-origin stylesheet${t.easeVars.sheetsUnread === 1 ? '' : 's'} could not be read)` : ''),
    });
  }
}

/**
 * The same states with every control name and key redacted for live findings, plus a map back to each
 * control's original key so facts lookup stays on the collector's own form of the key.
 */
function withPseudonyms(g: Graph): { graph: Graph; rawKeys: WeakMap<Control, string> } {
  const rawKeys = new WeakMap<Control, string>();
  const graph: Graph = {
    ...g,
    states: g.states.map((s) => ({
      ...s,
      controls: s.controls.map((c) => {
        const next: Control = { ...c, key: safeControlKey(c.key), name: safeControlName(c.name) };
        rawKeys.set(next, c.key);
        return next;
      }),
    })),
  };
  return { graph, rawKeys };
}

/**
 * Every rule over one graph: the stored-data rules, and with `live` (the run's quality-facts.json) the live
 * rules in place of their stored forms, per state the facts cover. Findings come out in no particular order;
 * the writer sorts them.
 */
export function runRules(graph: Graph, facts: MeasureFacts, live: QualityFactsFile | null = null): RuleOutput {
  const prepared = live ? withPseudonyms(graph) : null;
  const g = prepared ? prepared.graph : graph;
  const factOf: FactLookup = (lf, c) => controlFacts(lf, prepared?.rawKeys.get(c) ?? c.key);
  const out = new Collector();
  const { width: vw, height: vh } = g.snapshot.viewport;
  const show = live ? safeRoutePath : (path: string): string => path;
  const addFor = (s: State): Add => (f) => out.findings.push({ state: s.id, path: show(routePath(s.route)), ...f, boxes: [...f.boxes], controls: [...f.controls] });
  for (const s of g.states) {
    const add = addFor(s);
    const lf = live ? stateFacts(live, s.id) : undefined;
    pageOverflow(s, lf, vw, add, out);
    targetSize(s, lf, factOf, vw, add, out);
    if (s.landmarks === null) out.undecide('chrome-share', 'landmarks');
    else chromeShare(s.landmarks, lf, vw, vh, add);
    unnamedControls(s, add);
    ambiguousLinks(s, show, add);
    landmarksAndHeadings(s, lf, add, out);
    textFlags(s, add);
    overlaps(s, lf, factOf, vw, vh, add, out);
    edgeOverflow(s, lf, factOf, vw, add, out);
    if (lf) {
      clippedText(s, lf, vw, add, out);
      textSize(s, lf, factOf, vw, add, out);
      tells(lf, add, out);
    }
    if (live) contrast(s, add, out);
    measureFindings(s, facts, add, out);
  }
  navDrift(g, addFor, out);
  return { findings: out.findings, undecided: out.undecided, excluded: out.excluded };
}
