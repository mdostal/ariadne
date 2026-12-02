// The ScreenshotOverlay layer API and the Controls layer builder (ui/lib/overlay-layers.ts;
// ui-state-detail). Spec: .pHive/epics/ui-complexity-scoring/specs/ui-state-detail.feature
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Control } from '../src/model.ts';
import {
  CONTROLS_LEGEND, controlCounts, controlKind, controlLabel, controlsLayer, inFold, OVERLAY_STYLES, placeBox, readingOrder, styleOf,
  type OverlayItem, type OverlayLayer,
} from '../ui/lib/overlay-layers.ts';
import { sampleGraph } from './helpers.ts';

function control(over: Partial<Control>): Control {
  const base = sampleGraph().states[0].controls[0];
  return { ...base, risk: null, riskReason: null, visibility: 'visible', href: null, ...over };
}

test('controlKind: risky when risk is set, input by role or tag, link by role, action otherwise', () => {
  assert.equal(controlKind(control({ role: 'link', tag: 'a', risk: 'outbound' })), 'risky');
  assert.equal(controlKind(control({ role: 'button', tag: 'button', risk: 'destructive' })), 'risky');
  for (const role of ['textbox', 'searchbox', 'combobox', 'checkbox', 'radio', 'switch', 'slider', 'spinbutton', 'listbox']) {
    assert.equal(controlKind(control({ role, tag: 'div' })), 'input', role);
  }
  for (const tag of ['select', 'textarea', 'input', 'INPUT']) assert.equal(controlKind(control({ role: 'button', tag })), 'input', tag);
  assert.equal(controlKind(control({ role: 'link', tag: 'a' })), 'link');
  assert.equal(controlKind(control({ role: 'button', tag: 'button' })), 'action');
  assert.equal(controlKind(control({ role: 'tab', tag: 'button' })), 'action');
  assert.equal(controlKind(control({ role: 'menuitem', tag: 'li' })), 'action');
});

test('controlLabel is `${kind}: ${role} "${name || (unnamed)}"`', () => {
  assert.equal(controlLabel(control({ role: 'button', tag: 'button', name: 'Start free trial' })), 'action: button "Start free trial"');
  assert.equal(controlLabel(control({ role: 'link', tag: 'a', name: '' })), 'link: link "(unnamed)"');
  assert.equal(controlLabel(control({ role: 'button', tag: 'button', name: 'Buy now', risk: 'form-submit' })), 'risky: button "Buy now"');
});

test('controlsLayer: one item per control with its box, kind, label, hidden flag and href; the legend encodes each kind', () => {
  const controls = [
    control({ role: 'link', tag: 'a', name: 'Home', href: 'https://example.test/', box: { x: 10, y: 20, width: 30, height: 40 } }),
    control({ role: 'button', tag: 'button', name: 'Close menu', visibility: 'hidden', box: { x: 0, y: 0, width: 0, height: 0 } }),
    control({ role: 'button', tag: 'button', name: 'Later', visibility: 'folded', box: { x: 5, y: 1200, width: 50, height: 20 } }),
  ];
  const layer = controlsLayer({ controls });
  assert.equal(layer.id, 'controls');
  assert.equal(layer.name, 'Controls');
  assert.equal(layer.letter, 'C');
  assert.equal(layer.empty, 'No controls on this state.');
  assert.deepEqual(layer.items, [
    { box: { x: 10, y: 20, width: 30, height: 40 }, kind: 'link', label: 'link: link "Home"', hidden: false, url: 'https://example.test/' },
    { box: { x: 0, y: 0, width: 0, height: 0 }, kind: 'action', label: 'action: button "Close menu"', hidden: true, url: null },
    // 'folded' is the collector's legacy flag: drawn like any visible control.
    { box: { x: 5, y: 1200, width: 50, height: 20 }, kind: 'action', label: 'action: button "Later"', hidden: false, url: null },
  ]);
  assert.deepEqual(layer.legend.map((l) => [l.kind, l.style]), [['link', 'solid'], ['action', 'dashed'], ['input', 'dotted'], ['risky', 'hatched']]);
  // Four distinct outline styles; every legend style is one the layer API allows.
  assert.equal(new Set(CONTROLS_LEGEND.map((l) => l.style)).size, 4);
  for (const l of CONTROLS_LEGEND) assert.ok(OVERLAY_STYLES.includes(l.style));
  assert.equal(styleOf(layer, 'risky'), 'hatched');
  assert.equal(styleOf(layer, 'unknown-kind'), 'solid');
});

test('controlsLayer survives a damaged graph: non-object controls are left out, boxes become finite numbers', () => {
  const layer = controlsLayer({ controls: [null, 3, 'x', { role: 'link', tag: 'a', name: 5, box: { x: 'a', y: Infinity, width: -3 }, risk: null }] as unknown as Control[] });
  assert.equal(layer.items.length, 1);
  assert.deepEqual(layer.items[0].box, { x: 0, y: 0, width: 0, height: 0 });
  assert.equal(layer.items[0].label, 'link: link "(unnamed)"');
  assert.deepEqual(controlsLayer({ controls: undefined as unknown as Control[] }).items, []);
});

test('controlCounts counts every control under its kind and the hidden ones again', () => {
  const controls = [
    control({ role: 'link', tag: 'a' }), control({ role: 'link', tag: 'a', visibility: 'hidden' }),
    control({ role: 'button', tag: 'button' }), control({ role: 'textbox', tag: 'input' }),
    control({ role: 'button', tag: 'button', risk: 'destructive' }),
  ];
  assert.deepEqual(controlCounts({ controls }), { total: 5, link: 2, action: 1, input: 1, risky: 1, hidden: 1 });
});

test('readingOrder: drawn items by y then x (stable), hidden items last in layer order', () => {
  const item = (x: number, y: number, hidden = false): OverlayItem => ({ box: { x, y, width: 1, height: 1 }, kind: 'k', label: `${x},${y}`, hidden });
  const items = [item(50, 10), item(0, 0, true), item(10, 10), item(0, 5), item(10, 10), item(9, 9, true)];
  assert.deepEqual(readingOrder(items).map((e) => e.index), [3, 2, 4, 0, 1, 5]);
});

test('placeBox: percentages of the screenshot, clamped, with "outside image" beyond one px of slack', () => {
  const p = placeBox({ x: 144, y: 218.4, width: 288, height: 109.2 }, 1440, 2184);
  for (const [k, v] of [['left', 10], ['top', 10], ['width', 20], ['height', 5]] as const) assert.ok(Math.abs(p[k] - v) < 1e-9, k);
  assert.equal(p.outside, false);
  assert.equal(placeBox({ x: 0, y: 0, width: 1440.5, height: 10 }, 1440, 2184).outside, false);
  const below = placeBox({ x: 100, y: 2100, width: 100, height: 200 }, 1440, 2184);
  assert.equal(below.outside, true);
  assert.ok(Math.abs(below.top + below.height - 100) < 1e-9, 'clamped to the bottom edge');
  assert.equal(placeBox({ x: -50, y: 10, width: 100, height: 10 }, 1440, 2184).left, 0);
});

test('inFold is the pinned fold rule: box.y < viewport.height && box.x < viewport.width', () => {
  assert.equal(inFold({ x: 0, y: 899, width: 10, height: 10 }, 900, 1440), true);
  assert.equal(inFold({ x: 0, y: 900, width: 10, height: 10 }, 900, 1440), false);
  assert.equal(inFold({ x: 1440, y: 0, width: 10, height: 10 }, 900, 1440), false);
});

test('the layer API is plain data: an extra layer type-checks with no change to the module', () => {
  const extra: OverlayLayer = {
    id: 'test',
    name: 'Test layer',
    legend: [{ kind: 'x', label: 'X', style: 'dotted' }],
    items: [{ box: { x: 1, y: 2, width: 3, height: 4 }, kind: 'x', label: 'X' }],
  };
  assert.equal(styleOf(extra, 'x'), 'dotted');
  assert.deepEqual(readingOrder(extra.items).map((e) => e.item.label), ['X']);
});
