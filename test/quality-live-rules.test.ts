// Story check-live-rules: the live rules of `ariadne check` (quality-facts.json, State.styles, contrastSamples and
// audits), one test per rule with its hit and each stated exclusion, on small invented fixture graphs with facts; the
// stored fallback; the refusals; determinism; SEC; the C9 pins. No browser, no network, no key. Spec:
// .pHive/epics/ui-quality-passes/specs/check-live-rules.feature.
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import tls from 'node:tls';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { readThresholds, thresholdValue } from '../scripts/ui-quality/thresholds.ts';
import { sanitizeQualityControlKey } from '../src/crawl/quality-facts.ts';
import type { Box, ContrastSample, Control, Graph, Landmark, State, StateAudits } from '../src/model.ts';
import { checkCommand } from '../src/quality/cli.ts';
import type { ClippedTextFact, QualityControlFacts, QualityFactsFile, StateQualityFacts, StateTellFacts } from '../src/quality/facts.ts';
import { buildFindingsFile, parseFindingsFile, secretIn, type FindingsFile } from '../src/quality/findings.ts';
import {
  CHROME_MAX_FRACTION, CONTROL_TEXT_MIN_TOUCH_PX, LIVE_RULES_VERSION, measureFacts, ROOT_FONT_PX, RULES_VERSION, runRules,
  TARGET_MIN_TOUCH_PX, TARGET_MIN_WCAG_PX, TEXT_MIN_REM, type CheckId, type RuleFinding, type RuleOutput,
} from '../src/quality/rules.ts';
import { triageCrawl } from '../src/quality/triage.ts';
import { sampleGraph } from './helpers.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DESKTOP = { name: 'desktop', width: 1440, height: 900 };
const PHONE = { name: 'mobile', width: 390, height: 844 };
const box = (x: number, y: number, width: number, height: number): Box => ({ x, y, width, height });
const MAIN: Landmark[] = [{ role: 'banner', name: null, box: box(0, 0, 390, 60) }, { role: 'main', name: null, box: box(0, 60, 390, 2000) }];
const NO_MAIN: Landmark[] = [{ role: 'banner', name: null, box: box(0, 0, 390, 60) }];

/** A control and its facts: by default 80x48, wholly visible, on top, 16 px text, not in a sentence. */
interface Item { c: Control; f: QualityControlFacts | null }
let seq = 0;
function item(over: Partial<Control> = {}, facts: Partial<QualityControlFacts> | null = {}): Item {
  const role = over.role ?? 'button';
  const name = over.name ?? `c${seq++}`;
  const c: Control = {
    key: `${role}|${name}|0`, role, name, tag: role === 'link' ? 'a' : 'button', selector: { role, name, nth: 0, testId: null, css: 'button' },
    box: box(100, 100, 80, 48), visibility: 'visible', disabled: false, inDialog: false, href: null, risk: null, riskReason: null,
    required: null, groupId: null, landmark: null, navLandmark: null, ...over,
  };
  const f = facts && {
    visible: c.box, onTop: true, display: 'block' as const, inTextBlock: false, label: null, position: 'static' as const, fontSizePx: 16, tabindex: null, ...facts,
  };
  return { c, f };
}

/** Tell facts with nothing found; `over` sets single tells. */
const noTells = (over: Partial<StateTellFacts> = {}): StateTellFacts => ({
  eyebrow: { count: 0, boxes: [] }, gradientText: { count: 0, boxes: [] }, sideTab: { count: 0, boxes: [] },
  transitionAll: { count: 0, boxes: [] }, easeIn: { count: 0, boxes: [] }, monoLabel: { count: 0, boxes: [] },
  nestedCard: { count: 0, boxes: [] }, easeVars: { undefinedNames: [], sheetsUnread: 0 }, ...over,
});

interface StateSpec { id?: string; items?: Item[]; state?: Partial<State>; facts?: Partial<StateQualityFacts> | null }

function build(specs: StateSpec[], viewport = DESKTOP): { g: Graph; live: QualityFactsFile } {
  const base = sampleGraph();
  const states: State[] = [];
  const facts: QualityFactsFile['states'] = {};
  specs.forEach(({ id = `s${states.length}`, items = [], state = {}, facts: over = {} }) => {
    states.push({
      ...base.states[0], id, route: '/', title: 'Home', headings: ['Welcome'], landmarks: MAIN, explored: false, actionsCapped: 0, depthCapped: false,
      controls: items.map((i) => i.c),
      styles: { sampled: 1, fontSizes: { '16px': 1 }, fontFamilies: {}, textColors: {}, spacing: {} },
      contrastSamples: [], audits: audits(), ...state,
    });
    if (over === null) return;
    facts[id] = {
      scroll: { x: 0, y: 0 }, doc: { scrollWidth: viewport.width, clientWidth: viewport.width, scrollHeight: 3000 },
      controls: Object.fromEntries(items.flatMap((i) => (i.f ? [[sanitizeQualityControlKey(i.c.key), i.f]] : []))),
      clipped: [], firstH1: box(20, 80, 200, 40), ms: { facts: 1, axe: 1 }, tells: noTells(), ...over,
    };
  });
  const g: Graph = { snapshot: { ...base.snapshot, viewport: { ...viewport, class: viewport.width <= 720 ? 'mobile' : 'desktop' } }, states, edges: [] };
  return { g, live: { schema: 1, kind: 'ariadne-quality-facts', run: g.snapshot.id, crawler: '0.2.0', states: facts } };
}

function audits(contrast: { boxes: Box[]; count?: number; failing?: { sample: number; wcag2Ratio: number; apcaLc: number }[] } = { boxes: [] }, error: string | null = null): StateAudits {
  const count = contrast.count ?? contrast.boxes.length;
  return {
    engines: {
      axe: {
        engine: 'axe', version: '4.14.1', sec: 0.1, rawPath: null, error,
        violations: [
          { rule: 'target-size', impact: 'serious', count: 1, boxes: [box(1, 1, 5, 5)] },
          ...(count > 0 ? [{ rule: 'color-contrast', impact: 'serious' as const, count, boxes: contrast.boxes }] : []),
        ],
      },
      ibm: null,
    },
    contrast: error === null ? { wcag2Failures: count, apcaFailures: 0, failing: contrast.failing ?? [] } : null,
  };
}

const live = (specs: StateSpec[], viewport = DESKTOP): RuleOutput => {
  const { g, live: f } = build(specs, viewport);
  return runRules(g, measureFacts(g, null), f);
};
const one = (items: Item[], viewport = DESKTOP): RuleOutput => live([{ items }], viewport);
const of = (out: RuleOutput, c: CheckId): RuleFinding[] => out.findings.filter((f) => f.check === c);
const reasons = (out: RuleOutput, c: CheckId): string[] => out.excluded.filter((e) => e.check === c).map((e) => e.reason);

// ---------- clipped text ----------

const cut = (over: Partial<ClippedTextFact> = {}): ClippedTextFact => ({ box: box(10, 200, 120, 20), axis: 'x', truncation: 'none', hasTitle: false, inScroller: false, ...over });
const clipped = (c: ClippedTextFact[], viewport = DESKTOP): RuleOutput => live([{ facts: { clipped: c } }], viewport);

test('clipped-text: text cut on either axis is a decisive major finding on desktop and on touch, one per element', () => {
  for (const vp of [DESKTOP, PHONE]) {
    const f = of(clipped([cut(), cut({ axis: 'y', box: box(10, 300, 120, 20) }), cut({ axis: 'both', box: box(10, 400, 120, 20) })], vp), 'clipped-text');
    assert.deepEqual(f.map((x) => [x.class, x.severity, x.evidence]), [
      ['decisive', 'major', 'text cut off sideways at 10,200 (120x20 px)'],
      ['decisive', 'major', 'text cut off below at 10,300 (120x20 px)'],
      ['decisive', 'major', 'text cut off sideways and below at 10,400 (120x20 px)'],
    ]);
    assert.deepEqual(f[0].boxes, [box(10, 200, 120, 20)]);
  }
});

test('clipped-text: an ellipsis with a title is accepted on desktop only; without a title, or with a title and no ellipsis, it is major', () => {
  const titled = cut({ truncation: 'ellipsis', hasTitle: true });
  const accepted = clipped([titled]);
  assert.equal(of(accepted, 'clipped-text').length, 0);
  assert.equal(of(clipped([titled], { name: 'w721', width: 721, height: 900 }), 'clipped-text').length, 0);
  for (const vp of [PHONE, { name: 'w720', width: 720, height: 900 }]) {
    assert.deepEqual(of(clipped([titled], vp), 'clipped-text').map((f) => [f.severity, f.evidence]), [
      ['major', 'text cut off sideways at 10,200 (120x20 px) with an ellipsis (touch cannot read its title)'],
    ]);
  }
  assert.equal(of(clipped([cut({ truncation: 'ellipsis' })]), 'clipped-text')[0].severity, 'major');
  assert.equal(of(clipped([cut({ hasTitle: true })]), 'clipped-text')[0].severity, 'major');
});

test('clipped-text: a line clamp is a minor designed-truncation finding, never major; text in a scroller is excluded (inner-scroller)', () => {
  for (const vp of [DESKTOP, PHONE]) {
    const out = clipped([cut({ truncation: 'line-clamp', axis: 'y' }), cut({ truncation: 'line-clamp', axis: 'y', hasTitle: true, box: box(10, 500, 120, 40) })], vp);
    assert.equal(of(out, 'clipped-text').length, 0);
    assert.deepEqual(of(out, 'designed-truncation').map((f) => [f.class, f.severity]), [['decisive', 'minor'], ['decisive', 'minor']]);
    const scroller = clipped([cut({ inScroller: true }), cut({ inScroller: true, truncation: 'ellipsis' }), cut({ inScroller: true, truncation: 'line-clamp' })], vp);
    assert.equal(of(scroller, 'clipped-text').length + of(scroller, 'designed-truncation').length, 0);
    assert.deepEqual(reasons(scroller, 'clipped-text'), ['inner-scroller', 'inner-scroller', 'inner-scroller']);
  }
});

test('clipped-text: several clipped elements in one state get their own ids, two in the same place included', () => {
  const { g, live: f } = build([{ facts: { clipped: [cut(), cut(), cut({ box: box(10, 900, 120, 20) })] } }]);
  const file = buildFindingsFile(g, runRules(g, measureFacts(g, null), f), LIVE_RULES_VERSION, 'stored+live');
  const found = file.findings.filter((x) => x.check === 'clipped-text');
  assert.equal(found.length, 3);
  assert.equal(new Set(found.map((x) => x.id)).size, 3);
  assert.deepEqual(found.map((x) => x.tiles), [[0], [0], [1]]);
  assert.deepEqual(Object.keys(found[0]), ['id', 'state', 'path', 'check', 'class', 'severity', 'boxes', 'tiles', 'controls', 'evidence']);
});

// ---------- overlap ----------

/** Two 100x100 controls that overlap by 30%. */
const pair = (fa: Partial<QualityControlFacts> | null = {}, fb: Partial<QualityControlFacts> | null = {}): Item[] =>
  [item({ name: 'A', box: box(0, 0, 100, 100) }, fa), item({ name: 'B', box: box(70, 0, 100, 100) }, fb)];

test('overlap: visible boxes that meet by 20% of the smaller are a minor judge-confirms flag, never decisive', () => {
  const f = of(one(pair({ onTop: true }, { onTop: false })), 'overlap');
  assert.deepEqual(f.map((x) => [x.class, x.severity, x.evidence]), [['judge-confirms', 'minor', 'button "A" and button "B" overlap by 30% of the smaller visible box']]);
  assert.deepEqual(f[0].controls, ['button|A|0', 'button|B|0']);
  // 20% is enough, 19% is not.
  const by = (x: number) => one([item({ box: box(0, 0, 100, 100) }), item({ box: box(x, 0, 100, 100) })]);
  assert.equal(of(by(80), 'overlap').length, 1);
  assert.equal(of(by(81), 'overlap').length, 0);
  assert.deepEqual(reasons(by(81), 'overlap'), []);
});

test('overlap: the share is of the smaller visible area, and the flag shows the visible boxes', () => {
  // Stored boxes meet by 10%; B is cut to a strip of which half lies over A.
  const strip = box(90, 0, 20, 100);
  const f = of(one([item({ name: 'A', box: box(0, 0, 100, 100) }), item({ name: 'B', box: box(90, 0, 100, 100) }, { visible: strip })]), 'overlap');
  assert.equal(f[0].evidence, 'button "A" and button "B" overlap by 50% of the smaller visible box');
  assert.deepEqual(f[0].boxes, [box(0, 0, 100, 100), strip]);
});

test('overlap: excluded with the reason when a side has no visible box, neither is on top, the visible parts part, or a side is off-canvas', () => {
  const cases: [Item[], string][] = [
    [pair({ visible: null, onTop: null }), 'no-visible-box'],
    [pair({}, { visible: null, onTop: null }), 'no-visible-box'],
    [pair({ onTop: false }, { onTop: false }), 'not-on-top'],
    [pair({ visible: box(0, 0, 70, 100) }), 'clipped'],
    [[item({ box: box(1440, 0, 100, 50) }), item({ box: box(1450, 0, 100, 50) })], 'off-canvas'],
  ];
  for (const [items, reason] of cases) {
    const out = one(items);
    assert.equal(of(out, 'overlap').length + of(out, 'fixed-overlay').length, 0, reason);
    assert.deepEqual(reasons(out, 'overlap'), [reason]);
  }
});

test('overlap: an unknown hit test (below the fold) excludes nothing; same-layer nested pairs are skipped, fixed-vs-flow containment is flagged', () => {
  assert.equal(of(one(pair({ onTop: null }, { onTop: null })), 'overlap').length, 1);
  assert.equal(of(one(pair({ onTop: false }, { onTop: null })), 'overlap').length, 1);
  const sameStatic = one([item({ box: box(0, 0, 100, 100) }), item({ box: box(10, 10, 50, 50) })]);
  assert.equal(of(sameStatic, 'overlap').length + of(sameStatic, 'fixed-overlay').length, 0);
  const sameFixed = one([item({ box: box(0, 0, 100, 100) }, { position: 'fixed' }), item({ box: box(10, 10, 50, 50) }, { position: 'fixed' })]);
  assert.equal(of(sameFixed, 'overlap').length + of(sameFixed, 'fixed-overlay').length, 0);
  const fixedOverCard = one([item({ name: 'Card', box: box(0, 0, 200, 200) }), item({ name: 'Ask', box: box(140, 140, 48, 48) }, { position: 'fixed' })]);
  assert.deepEqual(of(fixedOverCard, 'fixed-overlay').map((x) => [x.class, x.severity, x.evidence]), [
    ['judge-confirms', 'minor', 'fixed button "Ask" and button "Card" overlap by 100% of the smaller visible box'],
  ]);
  const fixedPanelCovering = one([item({ name: 'Panel', box: box(0, 0, 300, 200) }, { position: 'fixed' }), item({ name: 'Edit', box: box(20, 20, 60, 40) })]);
  assert.deepEqual(of(fixedPanelCovering, 'fixed-overlay').map((x) => [x.class, x.severity, x.evidence]), [
    ['judge-confirms', 'minor', 'fixed button "Panel" and button "Edit" overlap by 100% of the smaller visible box'],
  ]);
  const backdrop = one([item({ name: 'Close menu', box: box(0, 0, 1440, 900) }, { position: 'fixed' }), item({ name: 'Edit', box: box(20, 20, 60, 40) })]);
  assert.equal(of(backdrop, 'fixed-overlay').length + of(backdrop, 'overlap').length, 0);
  assert.deepEqual(reasons(backdrop, 'overlap'), ['backdrop']);
  const stickyVsFixed = one([item({ name: 'Bar', box: box(0, 0, 300, 60) }, { position: 'sticky' }), item({ name: 'Fab', box: box(20, 10, 40, 40) }, { position: 'fixed' })]);
  assert.equal(of(stickyVsFixed, 'overlap').length, 1);
  assert.equal(of(stickyVsFixed, 'fixed-overlay').length, 0);
});

test('fixed-overlay: one fixed or sticky control over content is a minor judge-confirms flag; two fixed ones are an overlap', () => {
  for (const position of ['fixed', 'sticky'] as const) {
    const out = one(pair({}, { position }));
    assert.equal(of(out, 'overlap').length, 0);
    assert.deepEqual(of(out, 'fixed-overlay').map((x) => [x.class, x.severity, x.evidence]), [
      ['judge-confirms', 'minor', `${position} button "B" and button "A" overlap by 30% of the smaller visible box`],
    ]);
  }
  assert.equal(of(one(pair({ position: 'fixed' }, { position: 'sticky' })), 'overlap').length, 1);
  assert.equal(of(one(pair({ position: 'fixed', visible: null }, {})), 'fixed-overlay').length, 0);
});

// ---------- edge overflow ----------

test('edge-overflow: a visible box more than 1 px past the right edge is a judge-confirms flag', () => {
  const out = one([
    item({ name: 'Cut', box: box(1400, 100, 100, 40) }),
    item({ name: 'Nav', box: box(1400, 200, 100, 40), navLandmark: 0 }),
    item({ name: 'Edge', box: box(1341, 300, 100, 40) }), // 1 px past
    item({ name: 'Left', box: box(-20, 400, 100, 40) }),
  ]);
  assert.deepEqual(of(out, 'edge-overflow').map((f) => [f.class, f.severity, f.evidence]), [
    ['judge-confirms', 'minor', 'button "Cut" runs past the right edge (x 1400 to 1500 on a 1440 px viewport)'],
    ['judge-confirms', 'minor', 'button "Nav" runs past the right edge (x 1400 to 1500 on a 1440 px viewport)'],
  ]);
});

test('edge-overflow: fixed controls cut at the viewport right edge are flagged; inner-clipped or off-canvas ones are excluded', () => {
  const b = box(1400, 100, 100, 40);
  const out = one([
    item({ name: 'FixedCut', box: box(1390, 40, 100, 40) }, { position: 'fixed', visible: box(1390, 40, 50, 40) }),
    item({ name: 'FixedInnerClip', box: box(1390, 90, 100, 40) }, { position: 'fixed', visible: box(1390, 90, 30, 40) }),
    item({ name: 'FixedOff', box: box(1450, 140, 100, 40) }, { position: 'fixed', visible: null, onTop: null }),
    item({ box: b }, { visible: null, onTop: null }), // a closed drawer
    item({ box: box(1400, 200, 100, 40) }, { visible: box(1400, 200, 20, 40) }), // a carousel slide cut inside the page
    item({ box: box(1400, 300, 100, 40) }, { visible: box(1400, 300, 60, 40) }), // cut past the edge
  ]);
  assert.deepEqual(of(out, 'edge-overflow').map((f) => [f.class, f.severity, f.boxes, f.evidence]), [
    ['judge-confirms', 'minor', [box(1390, 40, 50, 40)], 'button "FixedCut" runs past the right edge (x 1390 to 1490 on a 1440 px viewport)'],
  ]);
  assert.deepEqual(reasons(out, 'edge-overflow'), ['clipped', 'no-visible-box', 'no-visible-box', 'clipped', 'clipped']);
  // Evenly spaced horizontal tab strip inside a fixed bar on phone is excluded as an inner scroller.
  const fixedStrip = one([
    item({ name: 'Tab 0', box: box(0, 10, 100, 40) }, { position: 'fixed', visible: box(0, 10, 100, 40) }),
    item({ name: 'Tab 1', box: box(100, 10, 100, 40) }, { position: 'fixed', visible: box(100, 10, 100, 40) }),
    item({ name: 'Tab 2', box: box(200, 10, 100, 40) }, { position: 'fixed', visible: box(200, 10, 100, 40) }),
    item({ name: 'Tab 3', box: box(300, 10, 100, 40) }, { position: 'fixed', visible: box(300, 10, 90, 40) }),
  ], PHONE);
  assert.equal(of(fixedStrip, 'edge-overflow').length, 0);
  assert.deepEqual(reasons(fixedStrip, 'edge-overflow'), ['inner-scroller']);
});

// ---------- target size ----------

const inline = { display: 'inline', inTextBlock: true } as const;
const label = (w: number, h: number) => ({ label: { box: box(10, 10, w, h) } });

test("target-size: the signed-in sample's classes report only the 3 icon buttons", () => {
  const out = one([
    item({ role: 'link', name: 'View all', box: box(10, 80, 59, 16) }, inline),
    item({ role: 'link', name: 'Terms', box: box(10, 110, 40, 18) }, inline),
    item({ role: 'checkbox', tag: 'input', name: 'Read scope', box: box(10, 140, 13, 13) }, label(160, 24)),
    item({ role: 'radio', tag: 'input', name: 'Every brand', box: box(10, 170, 13, 13) }, label(120, 40)),
    item({ role: 'switch', tag: 'input', name: 'Auto publish', box: box(10, 200, 18, 18) }, label(200, 48)),
    item({ name: 'Edit', box: box(300, 80, 23, 20) }),
    item({ name: 'Hide drafts panel', box: box(340, 80, 22, 22) }),
    item({ name: 'Show posting health', box: box(380, 80, 22, 22) }),
    item({ name: 'Save', box: box(420, 80, 80, 24) }),
  ]);
  assert.deepEqual(of(out, 'target-size').map((f) => [f.class, f.severity, f.evidence]), [
    ['decisive', 'major', 'button "Edit" 23x20 px, under 24 px'],
    ['decisive', 'major', 'button "Hide drafts panel" 22x22 px, under 24 px'],
    ['decisive', 'major', 'button "Show posting health" 22x22 px, under 24 px'],
  ]);
  assert.equal(out.undecided['target-size'], undefined);
});

test('target-size: under 24 px in one dimension is major; half an inline exemption or a small label is none', () => {
  const out = one([
    item({ role: 'link', name: 'Block link', box: box(10, 10, 59, 16) }, { display: 'block', inTextBlock: true }),
    item({ role: 'link', name: 'Alone', box: box(10, 40, 59, 16) }, { display: 'inline', inTextBlock: false }),
    item({ role: 'checkbox', tag: 'input', name: 'Short label', box: box(10, 70, 13, 13) }, label(160, 20)),
    item({ role: 'checkbox', tag: 'input', name: 'No label', box: box(10, 100, 13, 13) }),
    item({ role: 'checkbox', tag: 'div', name: 'Not native', box: box(10, 130, 13, 13) }, label(160, 40)),
    item({ role: 'switch', tag: 'div', name: 'Div switch', box: box(10, 145, 18, 18) }, label(200, 48)),
    item({ role: 'textbox', tag: 'input', name: 'Field', box: box(10, 160, 160, 20) }, label(160, 40)),
    item({ name: 'Off', box: box(10, 190, 10, 10), disabled: true }),
    item({ name: 'Gone', box: box(10, 190, 10, 10), visibility: 'hidden' }),
  ]);
  assert.deepEqual(of(out, 'target-size').map((f) => [f.severity, f.controls[0].split('|')[1]]),
    ['Block link', 'Alone', 'Short label', 'No label', 'Not native', 'Div switch', 'Field'].map((n) => ['major', n]));
});

test('target-size: on touch an inline link needs 24 px, not 44; a standalone target under 44 px is minor; desktop has no 44 px rule', () => {
  const items = (): Item[] => [
    item({ role: 'link', name: 'Sentence 24', box: box(10, 10, 60, 24) }, inline),
    item({ role: 'link', name: 'Sentence 18', box: box(10, 40, 60, 18) }, inline),
    item({ name: 'Menu', box: box(10, 70, 30, 30) }),
    item({ name: 'Big', box: box(10, 110, 44, 44) }),
    item({ role: 'checkbox', tag: 'input', name: 'Row 30', box: box(10, 160, 13, 13) }, label(160, 30)),
    item({ role: 'checkbox', tag: 'input', name: 'Row 44', box: box(10, 200, 13, 13) }, label(160, 44)),
  ];
  assert.deepEqual(of(one(items(), PHONE), 'target-size').map((f) => [f.severity, f.evidence]), [
    ['minor', 'inline link "Sentence 18" 60x18 px, under the 24 px inline link minimum for touch'],
    ['minor', 'button "Menu" 30x30 px, under the 44 px touch target'],
    ['minor', 'checkbox "Row 30" 13x13 px (its label 160x30 px), under the 44 px touch target'],
  ]);
  assert.equal(of(one(items()), 'target-size').length, 0);
});

// ---------- text size ----------

test('text-size: a control or a StyleSample size under 12 px is a decisive minor finding; 12 px and a size of 0 are not', () => {
  const out = live([{
    items: [item({ name: 'Tiny' }, { fontSizePx: 11 }), item({ name: 'Twelve' }, { fontSizePx: 12 }), item({ name: 'Icon' }, { fontSizePx: 0 }), item({ name: 'Gone', visibility: 'hidden' }, { fontSizePx: 8 })],
    state: { styles: { sampled: 9, fontSizes: { '16px': 4, '11.2px': 3, '9px': 1, '12px': 1, '0px': 2 }, fontFamilies: {}, textColors: {}, spacing: {} } },
  }]);
  assert.deepEqual(of(out, 'text-size').map((f) => [f.class, f.severity, f.evidence]), [
    ['decisive', 'minor', 'button "Tiny" has 11 px text, under 0.75 rem (12 px)'],
    ['decisive', 'minor', 'text under 0.75 rem (12 px): 9 px on 1 element, 11.2 px on 3 elements'],
  ]);
});

test('text-size: a text field under 16 px is a finding on touch only; checkboxes and buttons are not text fields', () => {
  const items = (): Item[] => [
    item({ role: 'textbox', tag: 'input', name: 'Search' }, { fontSizePx: 14 }),
    item({ role: 'combobox', tag: 'select', name: 'Sort' }, { fontSizePx: 16 }),
    item({ role: 'checkbox', tag: 'input', name: 'All' }, { fontSizePx: 13.33 }),
    item({ role: 'button', tag: 'input', name: 'Go' }, { fontSizePx: 13.33 }),
    item({ name: 'Menu' }, { fontSizePx: 14 }),
  ];
  assert.deepEqual(of(one(items(), PHONE), 'text-size').map((f) => f.evidence), ['textbox "Search" has 14 px text, under the 16 px a text field needs on touch']);
  assert.equal(of(one(items()), 'text-size').length, 0);
});

// ---------- contrast ----------

const sample = (b: Box, bg: string, controlKey: string | null = null): ContrastSample => ({ fg: '#777777', bg, fontSizePx: 14, fontWeight: 400, box: b, controlKey });

test('contrast: each axe violation is a decisive major finding with its box and ratio; a disabled control is exempt', () => {
  const [a, b, c] = [box(10, 950, 80, 20), box(10, 40, 80, 20), box(10, 70, 80, 20)];
  const off = item({ name: 'Off', disabled: true });
  const out = live([{
    items: [off],
    state: {
      contrastSamples: [sample(a, '#888888', 'link|Docs|0'), sample(b, '#999999', off.c.key), sample(c, '#aaaaaa')],
      audits: audits({ boxes: [a, b, c], count: 5, failing: [{ sample: 0, wcag2Ratio: 1.26, apcaLc: 10 }] }),
    },
  }]);
  assert.deepEqual(of(out, 'contrast').map((f) => [f.class, f.severity, f.boxes, f.controls, f.evidence]), [
    ['decisive', 'major', [a], ['link|Docs|0'], 'text contrast 1.26:1 under WCAG AA at 10,950 (#777777 on #888888, 14 px)'],
    ['decisive', 'major', [c], [], 'text contrast under WCAG AA at 10,70 (#777777 on #aaaaaa, 14 px)'],
    ['decisive', 'major', [], [], '2 more text elements under WCAG AA contrast, with no box recorded'],
  ]);
  assert.deepEqual(reasons(out, 'contrast'), ['disabled']);
  assert.equal(of(out, 'contrast-review').length, 0);
});

test('contrast-review: what axe could not settle is one judge-confirms flag per state with every box; a disabled control is left out', () => {
  const [a, b, c] = [box(10, 10, 80, 20), box(10, 1000, 80, 20), box(10, 70, 80, 20)];
  const off = item({ name: 'Off', disabled: true });
  const out = live([{ items: [off], state: { contrastSamples: [sample(a, ''), sample(b, ''), sample(c, '', off.c.key)] } }]);
  assert.equal(of(out, 'contrast').length, 0);
  assert.deepEqual(of(out, 'contrast-review').map((f) => [f.class, f.severity, f.boxes, f.evidence]), [
    ['judge-confirms', 'minor', [a, b], 'axe could not settle the contrast of 2 text elements (text over an image, a gradient or another element)'],
  ]);
  assert.deepEqual(reasons(out, 'contrast-review'), ['disabled']);
});

test('contrast and text-size: a state whose axe step failed, never ran or sampled no styles is undecided, not passed', () => {
  const out = live([{ state: { audits: audits(undefined, 'timed out') } }, { state: { audits: null, contrastSamples: null, styles: null } }]);
  assert.equal(of(out, 'contrast').length, 0);
  assert.deepEqual(out.undecided.contrast, { axe: 2 });
  assert.deepEqual(out.undecided['text-size'], { styles: 1 });
});

// ---------- chrome without a main landmark, headings, page overflow ----------

test('chrome-no-main: the first h1 over 0.40 of the viewport height is a flag with the figure; at 0.40 none; with no h1 the flag says so', () => {
  const h1 = (y: number): StateSpec => ({ state: { landmarks: NO_MAIN }, facts: { firstH1: box(20, y, 200, 40) } });
  const out = live([h1(450), h1(360), { state: { landmarks: NO_MAIN }, facts: { firstH1: null } }, { state: { landmarks: MAIN }, facts: { firstH1: box(20, 800, 1, 1) } }]);
  assert.deepEqual(of(out, 'chrome-no-main').map((f) => [f.state, f.class, f.boxes.length, f.evidence]), [
    ['s0', 'judge-confirms', 1, 'no main landmark; the first level-1 heading starts at 0.50 of the viewport height (limit 0.40)'],
    ['s2', 'judge-confirms', 0, 'no main landmark and no visible level-1 heading: code cannot tell where the content starts'],
  ]);
});

test('missing-h1: the recorded first h1 decides it: no undecided heading-level', () => {
  const out = live([{}, { facts: { firstH1: null } }, { state: { headings: [] } }]);
  assert.deepEqual(of(out, 'missing-h1').map((f) => [f.state, f.severity, f.evidence]), [['s1', 'info', 'no visible level-1 heading']]);
  assert.equal(out.undecided['missing-h1'], undefined);
});

test('page-overflow: decided by the document with or without a screenshot; 1 px is tolerated; a non-HTML route is excluded', () => {
  const doc = (scrollWidth: number, clientWidth = 390) => ({ doc: { scrollWidth, clientWidth, scrollHeight: 2000 } });
  const out = live([
    { state: { screenshot: null }, facts: doc(444) },
    { state: { screenshot: null }, facts: doc(391) },
    { facts: doc(980, 980) }, // no viewport tag: laid out at 980 px
    { state: { route: '/docs.md' }, facts: doc(980, 980) },
    { facts: doc(385, 375) }, // a 15 px scrollbar
  ], PHONE);
  assert.deepEqual(of(out, 'page-overflow').map((f) => [f.state, f.severity, f.evidence, f.boxes]), [
    ['s0', 'major', 'document 444 px wide on a 390 px viewport', [box(390, 0, 54, 2000)]],
    ['s2', 'major', 'document 980 px wide on a 390 px viewport', [box(390, 0, 590, 2000)]],
    ['s4', 'major', 'document 385 px wide on a 375 px viewport', [box(375, 0, 10, 2000)]],
  ]);
  assert.deepEqual(reasons(out, 'page-overflow'), ['non-html-document']);
  assert.equal(out.undecided['page-overflow'], undefined);
});

// ---------- the fallback to stored rules ----------

test('a state or a control the facts do not cover keeps its stored rule, undecided counts included', () => {
  const small = (): Item => item({ role: 'link', name: 'Short', box: box(10, 10, 59, 16) }, null);
  const out = live([{ items: [small()] }, { items: [small(), ...pair()], state: { screenshot: null }, facts: null }]);
  assert.deepEqual(out.undecided['target-size'], { inline: 2 });
  assert.deepEqual(out.undecided['missing-h1'], { 'heading-level': 1 });
  assert.deepEqual(out.undecided['page-overflow'], { screenshot: 1 });
  assert.equal(of(out, 'overlap')[0].evidence, 'button "A" and button "B" overlap by 30% of the smaller box');
});

// ---------- generated-page tells ----------

const TELL_CHECKS: CheckId[] = ['eyebrow', 'gradient-text', 'side-tab', 'transition-all', 'ease-in', 'undefined-ease-var', 'mono-label', 'nested-card'];

test('tells: each tell is one finding per state with every box the collector kept, its class, severity and count', () => {
  const b1 = box(40, 100, 90, 14);
  const b2 = box(40, 400, 90, 14);
  const out = live([{
    facts: {
      tells: noTells({
        eyebrow: { count: 2, boxes: [b1, b2] }, gradientText: { count: 1, boxes: [b1] }, sideTab: { count: 1, boxes: [b2] },
        transitionAll: { count: 31, boxes: [b1] }, easeIn: { count: 1, boxes: [b2] }, monoLabel: { count: 3, boxes: [b1] },
        nestedCard: { count: 1, boxes: [b2] },
      }),
    },
  }]);
  const got = Object.fromEntries(out.findings.filter((f) => TELL_CHECKS.includes(f.check)).map((f) => [f.check, [f.class, f.severity, f.boxes.length, f.evidence]]));
  assert.deepEqual(got, {
    eyebrow: ['decisive', 'info', 2, 'short all-caps, letter-spaced label set just above a heading (an eyebrow): 2 elements'],
    'gradient-text': ['decisive', 'minor', 1, 'text painted with a gradient (background-clip: text): 1 element'],
    'side-tab': ['decisive', 'minor', 1, 'rounded box with a coloured bar down one side (one-sided border or inset shadow): 1 element'],
    'transition-all': ['decisive', 'minor', 1, 'transition on all properties (`transition: all`, or no property named): 31 elements'],
    'ease-in': ['decisive', 'info', 1, 'transition with ease-in timing, which starts slow and feels laggy on UI: 1 element'],
    'mono-label': ['judge-confirms', 'info', 1, 'small monospace label that is not code or data: 3 elements'],
    'nested-card': ['judge-confirms', 'info', 1, 'card (rounded box with a shadow or border) inside another card: 1 element'],
  });
  assert.deepEqual(of(out, 'eyebrow')[0].boxes, [b1, b2]);
});

test('undefined-ease-var: used --ease-* names nothing defines are one decisive minor finding; unread cross-origin sheets are named', () => {
  const f = of(live([{ facts: { tells: noTells({ easeVars: { undefinedNames: ['--ease-out-quart'], sheetsUnread: 0 } }) } }]), 'undefined-ease-var');
  assert.deepEqual(f.map((x) => [x.class, x.severity, x.evidence]), [
    ['decisive', 'minor', 'var() uses an easing variable with no fallback that nothing defines: --ease-out-quart'],
  ]);
  const g = of(live([{ facts: { tells: noTells({ easeVars: { undefinedNames: ['--ease-in', '--ease-out'], sheetsUnread: 2 } }) } }]), 'undefined-ease-var');
  assert.equal(g[0].evidence, 'var() uses easing variables with no fallback that nothing defines: --ease-in, --ease-out (2 cross-origin stylesheets could not be read)');
});

test('tells: a state with no tells finds none; facts written before the tells are undecided under tells, never passed', () => {
  const quiet = live([{}]);
  assert.deepEqual(quiet.findings.filter((f) => TELL_CHECKS.includes(f.check)), []);
  for (const c of TELL_CHECKS) assert.equal(quiet.undecided[c], undefined);
  const old = live([{ facts: { tells: undefined } }, { facts: { tells: undefined } }]);
  assert.deepEqual(old.findings.filter((f) => TELL_CHECKS.includes(f.check)), []);
  for (const c of TELL_CHECKS) assert.deepEqual(old.undecided[c], { tells: 2 }, c);
});

test('tells: a state without live facts is not checked for tells and counts nothing undecided (stored-only stays as it was)', () => {
  const out = live([{ facts: null }]);
  for (const c of TELL_CHECKS) assert.equal(out.undecided[c], undefined);
});

// ---------- the files ----------

const PRIVATE = { mail: 'write to jane.roe@example.org', query: 'open /cb?token=abc123', fragment: 'open /cb#access_token=xyz789' };

/** A run folder: every rule's case on one state, names that hold an address, a query and a fragment on another. */
function fixture(withFacts = true, over: { items?: Item[]; facts?: unknown } = {}): string {
  const low = box(20, 1900, 80, 20);
  const { g, live: f } = build([
    {
      id: 'a1a1a1a1a1a1a1a1',
      items: [
        item({ name: 'Hide panel', box: box(40, 1700, 22, 22) }), item({ role: 'link', name: 'Short', box: box(10, 80, 59, 16) }, inline),
        item({ role: 'checkbox', tag: 'input', name: 'Scope', box: box(10, 140, 13, 13) }, label(160, 24)),
        item({ name: 'A', box: box(0, 1000, 100, 100) }, { onTop: null }), item({ name: 'B', box: box(70, 1000, 100, 100) }, { onTop: null }),
        item({ name: 'Drawer 1', box: box(500, 1900, 100, 100) }, { visible: null, onTop: null }), item({ name: 'Drawer 2', box: box(570, 1900, 100, 100) }, { visible: null, onTop: null }),
      ],
      state: { contrastSamples: [sample(low, '#888888'), sample(box(20, 2800, 80, 20), '')], audits: audits({ boxes: [low] }) },
      facts: { clipped: [cut(), cut({ box: box(10, 600, 100, 20) })] },
    },
    {
      id: 'b2b2b2b2b2b2b2b2',
      items: over.items ?? Object.values(PRIVATE).map((name, i) => item({ role: 'link', name, href: 'https://x.test/a', box: box(10, 300 + 60 * i, 60, 16) })),
      state: { route: '/about?tab=1' },
    },
  ]);
  const dir = join(mkdtempSync(join(tmpdir(), 'ariadne-live-rules-')), 'run');
  mkdirSync(dir);
  writeFileSync(join(dir, 'graph.json'), JSON.stringify(g, null, 2));
  if (withFacts) writeFileSync(join(dir, 'quality-facts.json'), typeof over.facts === 'string' ? over.facts : JSON.stringify({ ...f, ...(over.facts as object) }));
  return dir;
}
const clean = (dir: string): void => rmSync(dirname(dir), { recursive: true, force: true });

/** checkCommand in process, with its output captured. */
function check(args: string[]): { code: number; out: string; err: string } {
  const [log, error] = [console.log, console.error];
  let [out, err] = ['', ''];
  console.log = (...a: unknown[]) => { out += `${a.join(' ')}\n`; };
  console.error = (...a: unknown[]) => { err += `${a.join(' ')}\n`; };
  try {
    return { code: checkCommand(args), out, err };
  } finally {
    console.log = log;
    console.error = error;
  }
}
const text = (dir: string): string => readFileSync(join(dir, 'findings.json'), 'utf8');

test('a run with quality-facts.json is checked as stored+live, with no undecided case left; twice gives the same bytes', () => {
  const dir = fixture();
  const r = check([dir]);
  assert.equal(r.code, 0, r.err);
  const first = text(dir);
  const f: FindingsFile = parseFindingsFile(first);
  assert.equal(f.facts, 'stored+live');
  assert.equal(f.rules_version, LIVE_RULES_VERSION);
  assert.deepEqual(f.undecided, { 'dead-end': { coverage: 2 } });
  assert.deepEqual([...new Set(f.findings.map((x) => x.check))].sort(), ['clipped-text', 'contrast', 'contrast-review', 'overlap', 'target-size']);
  assert.deepEqual(f.excluded, [{ state: 'a1a1a1a1a1a1a1a1', check: 'overlap', reason: 'no-visible-box' }]);
  assert.equal(check([dir]).code, 0);
  assert.equal(text(dir), first);
  clean(dir);
});

test('a run without quality-facts.json is byte-identical to check-stored-rules: the bytes recorded at its commit', () => {
  // SHA-256 of the findings.json that d56f5d9 (the stored rules alone) writes for this graph.
  const g = build([
    { id: 'a1a1a1a1a1a1a1a1', items: [
      item({ name: 'Hide panel', box: box(40, 1700, 22, 22) }), item({ role: 'link', name: 'Short', box: box(10, 80, 59, 16) }),
      item({ role: 'checkbox', tag: 'input', name: 'Scope', box: box(10, 140, 13, 13) }), ...pair(),
      item({ role: 'link', name: 'Docs', href: 'https://x.test/a', box: box(1400, 300, 100, 40) }), item({ role: 'link', name: 'Docs ', href: 'https://x.test/b?c=1', box: box(300, 400, 100, 40) }),
    ], state: { contrastSamples: [sample(box(1, 1, 9, 9), '')], audits: audits({ boxes: [box(1, 1, 9, 9)] }) } },
    { id: 'b2b2b2b2b2b2b2b2', state: { route: '/about?tab=1', landmarks: NO_MAIN, headings: [], screenshot: null } },
  ]).g;
  const dir = fixture(false);
  writeFileSync(join(dir, 'graph.json'), JSON.stringify(g, null, 2));
  assert.equal(check([dir]).code, 0);
  const f = parseFindingsFile(text(dir));
  assert.equal(f.facts, 'stored');
  assert.equal(f.rules_version, RULES_VERSION);
  assert.deepEqual(f.undecided['target-size'], { inline: 1, label: 1 });
  assert.equal(createHash('sha256').update(text(dir)).digest('hex'), '2d00a9a288c75e54251ad44cd62929f3c9b5eb6a93ea912cb7e0b77e2c8364ef');
  clean(dir);
});

test('a facts file that cannot be used is refused, naming it, and nothing is written', () => {
  const broken: [unknown, RegExp][] = [
    [{ schema: 2 }, /schema 2/], [{ schema: '1' }, /schema "1"/], [{ kind: 'other' }, /kind "other"/], [{ run: 'another-run' }, /another-run/],
    [{ states: { a1a1a1a1a1a1a1a1: {} } }, /must be/], ['{', /not valid JSON/], ['null', /JSON object/],
  ];
  for (const [facts, why] of broken) {
    const dir = fixture(true, { facts });
    const r = check([dir]);
    assert.equal(r.code, 1, String(why));
    assert.match(r.err, /^check refused: .*quality-facts\.json: /);
    assert.match(r.err, why);
    assert.deepEqual(readdirSync(dir).sort(), ['graph.json', 'quality-facts.json']);
    clean(dir);
  }
  const dir = fixture(false);
  symlinkSync(join(dir, 'graph.json'), join(dir, 'quality-facts.json'));
  assert.match(check([dir]).err, /not a regular file/);
  clean(dir);
});

test('triage reads the new checks: the judge-confirms ones flag a state and their tiles, the decisive ones do not', () => {
  const dir = fixture();
  const shot = Buffer.from('not really an image');
  const g = JSON.parse(readFileSync(join(dir, 'graph.json'), 'utf8')) as Graph;
  mkdirSync(join(dir, 'screens'));
  g.states.forEach((s, i) => {
    s.screenshot = { path: `screens/${s.id}.webp`, kind: 'full-page', format: 'webp', width: 1440, height: 3600, scrollX: 0, scrollY: 0 };
    writeFileSync(join(dir, s.screenshot.path), Buffer.concat([shot, Buffer.from([i])]));
  });
  writeFileSync(join(dir, 'graph.json'), JSON.stringify(g));
  assert.equal(check([dir]).code, 0);
  const [m] = triageCrawl([dir]).file.members;
  const judged = m.judged.find((j) => j.state === 'a1a1a1a1a1a1a1a1')!;
  assert.deepEqual(judged.flags, ['contrast-review', 'overlap']);
  assert.deepEqual(judged.tiles.map((t) => t.index), [0, 1, 3]); // not tile 2, where only a contrast finding sits
  clean(dir);
});

// ---------- SEC and C9 ----------

test('SEC: names that hold an address, a query or a fragment come out as pseudonyms, and every finding passes the scan', () => {
  const dir = fixture(true, { items: [
    ...Object.values(PRIVATE).map((name, i) => item({ role: 'link', name, box: box(10, 300 + 60 * i, 60, 16) })),
    item({ role: 'link', name: 'Profile', href: 'https://x.test/u/jane.roe@example.org', box: box(10, 600, 60, 40) }),
    item({ role: 'link', name: 'Profile', key: 'link|Profile|1', href: 'https://x.test/u/jane.roe%40example.org', box: box(10, 660, 60, 40) }),
  ] });
  const r = check([dir]);
  assert.equal(r.code, 0, r.err);
  const all = text(dir);
  for (const secret of ['jane', 'example.org', '%40', 'token', 'abc123', 'xyz789']) assert.ok(!all.includes(secret), secret);
  const f = parseFindingsFile(all);
  for (const x of f.findings) for (const t of [x.evidence, x.path, ...x.controls]) assert.equal(secretIn(t, 'jane.roe@example.org'), null, t);
  const small = f.findings.filter((x) => x.check === 'target-size' && x.state === 'b2b2b2b2b2b2b2b2');
  assert.equal(small.length, 3); // each found its facts under the pseudonymised key
  assert.ok(small.every((x) => /<redacted:[0-9a-f]{8}>/.test(x.evidence) && /<redacted:[0-9a-f]{8}>/.test(x.controls[0])));
  assert.equal(f.findings.find((x) => x.check === 'ambiguous-link')!.evidence.match(/\/u\/<redacted:/g)!.length, 2);
  clean(dir);
  const cookie = fixture(true, { items: [item({ name: '__session', box: box(10, 10, 20, 20) })] });
  const refused = check([cookie]);
  assert.equal(refused.code, 1);
  assert.match(refused.err, /a cookie name/);
  assert.ok(!readdirSync(cookie).includes('findings.json'));
  clean(cookie);
});

test('SEC: dotted handles in control names (@acme.studio) and routes (/u/@jane.doe) pass the scan while keeping collector facts lookup', () => {
  const handleBox = box(10, 300, 60, 16);
  const inlineBox = box(10, 340, 60, 16);
  const contrastBox = box(10, 380, 80, 20);
  const { g, live: f } = build([
    {
      id: 'a1a1a1a1a1a1a1a1',
      state: {
        route: '/u/@jane.doe',
        contrastSamples: [sample(contrastBox, '#fff', 'link|@acme.studio|0')],
        audits: audits({ boxes: [contrastBox] }),
      },
      items: [
        item({ role: 'link', name: '@acme.studio', key: 'link|@acme.studio|0', box: handleBox }),
        item({ role: 'link', name: '@inline.studio', key: 'link|@inline.studio|0', box: inlineBox }, inline),
        item({ role: 'link', name: 'pipe|@bar.baz', key: 'link|pipe|@bar.baz|0', box: box(10, 420, 60, 16) }),
      ],
    },
    {
      id: 'b2b2b2b2b2b2b2b2',
      state: { route: '/u/@jane/photo.png', landmarks: NO_MAIN },
      items: [],
    },
  ]);
  const dir = fixture(false);
  writeFileSync(join(dir, 'graph.json'), JSON.stringify(g, null, 2));
  writeFileSync(join(dir, 'quality-facts.json'), JSON.stringify(f, null, 2));
  const r = check([dir]);
  assert.equal(r.code, 0, r.err);
  const parsed = parseFindingsFile(text(dir));
  for (const x of parsed.findings) {
    for (const t of [x.evidence, x.path, ...x.controls]) assert.equal(secretIn(t, null), null, t);
  }
  // Collector facts lookup still hit for @inline.studio (exempted as inline on desktop), while standalone @acme.studio is reported.
  const sizes = parsed.findings.filter((x) => x.check === 'target-size');
  assert.equal(sizes.length, 2);
  assert.ok(sizes.every((x) => /^link\|.*<redacted:[0-9a-f]{8}>.*\|0$/.test(x.controls[0])));
  assert.ok(parsed.findings.some((x) => x.state === 'a1a1a1a1a1a1a1a1' && /^\/u\/<redacted:[0-9a-f]{8}>$/.test(x.path)));
  assert.ok(parsed.findings.some((x) => x.state === 'b2b2b2b2b2b2b2b2' && /^\/u\/<redacted:[0-9a-f]{8}>\/photo\.png$/.test(x.path)));
  const cf = parsed.findings.find((x) => x.check === 'contrast')!;
  assert.match(cf.controls[0], /^link\|<redacted:[0-9a-f]{8}>\|0$/);
  clean(dir);
});

test('SEC: the live rules make no network request and start no browser (fetch, http, https, net, tls and child_process stubbed to throw)', () => {
  const dir = fixture();
  const calls: string[] = [];
  const saved: [Record<string, unknown>, string, unknown][] = [];
  const stub = (obj: unknown, name: string, keys: string[]): void => {
    const o = obj as Record<string, unknown>;
    for (const k of keys) {
      saved.push([o, k, o[k]]);
      o[k] = () => { calls.push(`${name}.${k}`); throw new Error(`${name}.${k} called`); };
    }
  };
  stub(globalThis, 'global', ['fetch']);
  stub(http, 'http', ['request', 'get']);
  stub(https, 'https', ['request', 'get']);
  stub(net, 'net', ['connect', 'createConnection']);
  stub(net.Socket.prototype, 'net.Socket', ['connect']);
  stub(tls, 'tls', ['connect']);
  stub(childProcess, 'child_process', ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']);
  syncBuiltinESMExports();
  let r: ReturnType<typeof check>;
  try {
    r = check([dir]);
  } finally {
    for (const [o, k, v] of saved.reverse()) o[k] = v;
    syncBuiltinESMExports();
  }
  assert.deepEqual(calls, []);
  assert.equal(r.code, 0, r.err);
  assert.equal(parseFindingsFile(text(dir)).facts, 'stored+live');
  clean(dir);
});

test('C9 pin: 0.75 rem, 16 px, 24 px, 44 px and 0.40 are named constants equal to thresholds.yaml and documented', () => {
  const t = readThresholds();
  const pins: [string, number, string][] = [
    ['TEXT_MIN_REM', TEXT_MIN_REM, 'text_min_rem'], ['CONTROL_TEXT_MIN_TOUCH_PX', CONTROL_TEXT_MIN_TOUCH_PX, 'control_text_min_px_touch'],
    ['TARGET_MIN_WCAG_PX', TARGET_MIN_WCAG_PX, 'exception_rules.inline-link.min_px'], ['TARGET_MIN_TOUCH_PX', TARGET_MIN_TOUCH_PX, 'target_min_px'],
    ['CHROME_MAX_FRACTION', CHROME_MAX_FRACTION, 'chrome_max_fraction_phone'],
  ];
  for (const [name, value, c9] of pins) assert.equal(value, thresholdValue(t, c9), name);
  assert.equal(TEXT_MIN_REM * ROOT_FONT_PX, 12);
  const src = readFileSync(join(REPO, 'src', 'quality', 'rules.ts'), 'utf8');
  const doc = readFileSync(join(REPO, 'docs', 'quality.md'), 'utf8');
  for (const name of [...pins.map((p) => p[0]), 'ROOT_FONT_PX', 'FONT_TOLERANCE_PX']) {
    assert.match(src, new RegExp(`export const ${name} = [\\d.]+;`), name);
    assert.ok(doc.includes(`\`${name}\``), `docs/quality.md documents ${name}`);
  }
  const rules = src.slice(src.indexOf('// ---------- output types'));
  assert.equal(rules.match(/(?<![\w.])(?:0\.75|0\.01|12|16|24|44|720|0\.4|0\.2)(?![\w.])/g), null, 'no bare threshold below the constants');
});
