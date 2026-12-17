// Story leaves-items: the Items family leaves (raw values, fold and page), checked against a table
// written by hand from test/fixtures/pages/*.ts, plus synthetic states for the fold edge, the role
// classes, missing structure facts, choice cost, failure isolation and leaves-added staleness.
// Specs: .pHive/epics/ui-complexity-scoring/specs/leaves-items.feature.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { buildConfig } from '../src/config.ts';
import { crawl } from '../src/crawler.ts';
import { measureGraph, measureRun, STATE_LEAVES } from '../src/measure/index.ts';
import { CHOICE_A, CHOICE_B, INPUT_ROLES, ITEMS_LEAVES, LINK_ROLES, MISSING_FACTS, itemsControls } from '../src/measure/leaves/items.ts';
import { leavesAt, REGISTRY, type StateLeafContext, type StateLeafImpl } from '../src/measure/leaves/registry.ts';
import type { LeafId, LeafScope, LeafValue, ScoresFile } from '../src/measure/scores.ts';
import type { Control, Graph, State } from '../src/model.ts';
import { createReadApi } from '../src/read/index.ts';
import { startFixture, type Fixture } from './fixtures/server.ts';
import { sampleGraph } from './helpers.ts';
import { HOST_ROOT, underRoot } from './helpers/host-root.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CURVES_DIR = join(REPO, 'test', 'fixtures', 'curves');
const CURVES = 'scoring-curves@0-test';

const made: string[] = [];
function tmp(prefix: string): string {
  const d = mkdtempSync(join(tmpdir(), `ariadne-items-${prefix}-`));
  made.push(d);
  return d;
}

// ---------- the twelve new leaves, as the story names them ----------

const NEW_LEAVES: LeafId[] = [
  'items.actions', 'items.inputs', 'items.links', 'items.navigation', 'items.requiredInputs', 'items.riskyActions',
  'items.hiddenControls', 'items.headings', 'items.textLength', 'items.textDensity', 'items.openDialogs', 'items.choiceCostSec',
];
const PAGE_ONLY: LeafId[] = ['items.hiddenControls', 'items.headings', 'items.textLength', 'items.textDensity'];
const FOLD_PAGE: LeafId[] = ['items.controls', ...NEW_LEAVES.filter((l) => !PAGE_ONLY.includes(l))];

/** The choice-cost formula from the story, written out here (constants imported, never literals). */
const hick = (n: number): number => (n >= 1 ? CHOICE_A + CHOICE_B * Math.log2(n + 1) : 0);

// ---------- synthetic states ----------

const VIEW: StateLeafContext['viewport'] = { name: 'test', width: 1000, height: 600, class: 'desktop' };
const ctx: StateLeafContext = { viewport: VIEW };

let keyN = 0;
function control(over: Partial<Control> = {}): Control {
  const role = over.role ?? 'button';
  const name = over.name ?? `c${keyN++}`;
  return {
    key: `${role}|${name}|0`, role, name, tag: role === 'link' ? 'a' : 'button',
    selector: { role, name, nth: 0, testId: null, css: 'x' },
    box: { x: 10, y: 10, width: 50, height: 20 }, visibility: 'visible', disabled: false, inDialog: false,
    href: null, risk: null, riskReason: null, required: null, groupId: null, landmark: null, navLandmark: null,
    ...over,
  };
}
const at = (y: number, over: Partial<Control> = {}): Control => control({ ...over, box: { x: 10, y, width: 50, height: 20 } });

function state(over: Partial<State> = {}): State {
  return {
    id: 'aaaaaaaaaaaaaaaa', url: 'https://x.test/', route: '/', title: 'T', headings: [], dialogs: [], selectedTabs: [],
    depth: 0, entryUrl: 'https://x.test/', parent: null, via: null, textLength: 0, pageHeight: 600, controls: [],
    discoveredAt: 'x', explored: true, actionsCapped: 0, depthCapped: false, screenshot: null,
    landmarks: [], stepMarkers: null, styles: null, contrastSamples: null, audits: null,
    ...over,
  };
}

const leaf = (id: LeafId): StateLeafImpl => {
  const l = ITEMS_LEAVES.find((x) => x.def.id === id);
  assert.ok(l, `${id} is implemented`);
  return l;
};
const run = (id: LeafId, s: State): Partial<Record<LeafScope, number | null>> => leaf(id).measure(s, ctx);

/** A one-state graph around `s`, measured with the real STATE_LEAVES (or `leaves`). */
function measureOne(s: State, leaves?: StateLeafImpl[]): ScoresFile['states'][string]['leaves'] {
  const g = sampleGraph();
  g.snapshot.viewport = { ...VIEW };
  g.states = [s];
  g.edges = [];
  return measureGraph(g, Buffer.from(JSON.stringify(g)), leaves ? { leaves } : {}).states[s.id].leaves;
}

// ---------- the registry: every Items entry pinned ----------

test('registry: all 13 Items entries, every field, written by hand (test/leaves-groupings.test.ts pins the whole registry)', () => {
  const d = (id: string, unit: string, scopes: LeafScope[], curve: 'log-normal' | 'linear-clamped', since: number) =>
    ({ id, family: 'items', level: 'state', unit, scopes, curve, informational: false, since });
  const FP: LeafScope[] = ['fold', 'page'];
  const P: LeafScope[] = ['page'];
  // No entry has bounds: deepEqual fails if one gains the key.
  assert.ok(REGISTRY.registryVersion >= 2, 'leaves-items added its leaves in registry 2');
  assert.deepEqual(REGISTRY.leaves.filter((l) => l.family === 'items'), [
      d('items.controls', 'count', FP, 'log-normal', 1),
      d('items.actions', 'count', FP, 'log-normal', 2),
      d('items.inputs', 'count', FP, 'log-normal', 2),
      d('items.links', 'count', FP, 'log-normal', 2),
      d('items.navigation', 'count', FP, 'log-normal', 2),
      d('items.requiredInputs', 'count', FP, 'log-normal', 2),
      d('items.riskyActions', 'count', FP, 'log-normal', 2),
      d('items.hiddenControls', 'count', P, 'log-normal', 2),
      d('items.headings', 'count', P, 'log-normal', 2),
      d('items.textLength', 'chars', P, 'log-normal', 2),
      d('items.textDensity', 'chars per 10k css px2', P, 'log-normal', 2),
      d('items.openDialogs', 'count', FP, 'linear-clamped', 2),
      d('items.choiceCostSec', 's', FP, 'log-normal', 2),
  ]);
  // Each implementation carries exactly its registry entry, in registry order; the Items entries come first.
  assert.deepEqual(ITEMS_LEAVES.map((l) => l.def), REGISTRY.leaves.slice(0, ITEMS_LEAVES.length));
  assert.ok(ITEMS_LEAVES.every((l, i) => l.def === REGISTRY.leaves[i]));
});

// ---------- AC2: the fold rule ----------

test('AC2: items.controls@fold counts box.y = height - 1, not box.y = height, and never a hidden control at y 0', () => {
  const s = state({ controls: [at(VIEW.height - 1), at(VIEW.height), at(0, { visibility: 'hidden' })] });
  assert.deepEqual(itemsControls.measure(s, ctx), { page: 2, fold: 1 });
  // Geometry decides, never the legacy flag: 'folded' at y 10 is in the fold; 'visible' at x = width is not.
  const t = state({
    controls: [at(10, { visibility: 'folded' }), control({ box: { x: VIEW.width, y: 10, width: 5, height: 5 } }), control({ box: { x: VIEW.width - 1, y: 10, width: 5, height: 5 } })],
  });
  assert.deepEqual(itemsControls.measure(t, ctx), { page: 3, fold: 2 });
});

test('AC2: every fold-scope Items leaf uses the same fold rule', () => {
  // The same mix of controls above and below the fold: every count leaf's fold value is half its page value.
  const mix = (y: number): Control[] => [
    at(y, { role: 'link', navLandmark: 0 }),
    at(y, { role: 'textbox', required: true }),
    at(y, { role: 'button', risk: 'destructive' }),
    at(y, { role: 'checkbox', visibility: 'folded', required: false }),
  ];
  const s = state({ controls: [...mix(0), ...mix(VIEW.height + 100)], landmarks: [{ role: 'navigation', name: null, box: { x: 0, y: 0, width: 1, height: 1 } }] });
  for (const id of FOLD_PAGE.filter((l) => l !== 'items.openDialogs' && l !== 'items.choiceCostSec')) {
    const v = run(id, s);
    assert.equal(v.fold! * 2, v.page, `${id}: ${JSON.stringify(v)}`);
    assert.ok(v.page! > 0, id);
  }
  assert.deepEqual(run('items.choiceCostSec', s), { page: hick(8), fold: hick(4) });
  // The leaves never read the stored visibility flag for the fold.
  assert.doesNotMatch(readFileSync(join(REPO, 'src', 'measure', 'leaves', 'items.ts'), 'utf8'), /folded/);
});

// ---------- AC3: role classes ----------

test('AC3: links, inputs and actions partition the controls; actions + inputs + links = controls in each scope', () => {
  assert.deepEqual([...LINK_ROLES], ['link']);
  assert.deepEqual([...INPUT_ROLES].sort(), ['checkbox', 'combobox', 'listbox', 'option', 'radio', 'searchbox', 'slider', 'spinbutton', 'switch', 'textbox']);
  const inputs = ['textbox', 'searchbox', 'combobox', 'listbox', 'checkbox', 'radio', 'switch', 'slider', 'spinbutton', 'option'];
  const actions = ['button', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'tab', 'treeitem', 'generic'];
  const below = VIEW.height + 50;
  const s = state({
    controls: [
      at(0, { role: 'link' }), at(below, { role: 'link' }), at(5, { role: 'link' }),
      ...inputs.map((role) => at(0, { role })), at(below, { role: 'textbox' }),
      ...actions.map((role) => at(0, { role })), at(below, { role: 'button' }), at(below, { role: 'menuitem' }),
      at(0, { role: 'button', visibility: 'hidden' }), at(0, { role: 'link', visibility: 'hidden' }),
    ],
  });
  assert.deepEqual(run('items.links', s), { page: 3, fold: 2 });
  assert.deepEqual(run('items.inputs', s), { page: 11, fold: 10 });
  assert.deepEqual(run('items.actions', s), { page: 9, fold: 7 });
  const c = run('items.controls', s);
  assert.deepEqual(c, { page: 23, fold: 19 });
  for (const scope of ['fold', 'page'] as const) {
    assert.equal(run('items.actions', s)[scope]! + run('items.inputs', s)[scope]! + run('items.links', s)[scope]!, c[scope], scope);
  }
});

test('AC3: requiredInputs counts inputs with required === true; navigation counts navLandmark !== null; riskyActions counts risk !== null', () => {
  const below = VIEW.height;
  const s = state({
    landmarks: [{ role: 'navigation', name: 'Main', box: { x: 0, y: 0, width: 100, height: 100 } }],
    controls: [
      at(0, { role: 'textbox', required: true }),
      at(0, { role: 'combobox', required: true }),
      at(below, { role: 'checkbox', required: true }),
      at(0, { role: 'textbox', required: false }),
      at(0, { role: 'textbox', required: null }),
      at(0, { role: 'link', required: true }), // not an input: never a required input
      at(0, { role: 'textbox', required: true, visibility: 'hidden' }),
      at(0, { role: 'link', navLandmark: 0 }),
      at(0, { role: 'button', navLandmark: 0 }), // any role counts as navigation
      at(below, { role: 'link', navLandmark: 0 }),
      at(0, { role: 'link', navLandmark: 0, visibility: 'hidden' }),
      at(0, { role: 'button', risk: 'destructive' }),
      at(0, { role: 'link', risk: 'outbound' }), // any role counts as risky
      at(below, { role: 'button', risk: 'form-submit' }),
      at(0, { role: 'button', risk: 'session', visibility: 'hidden' }),
    ],
  });
  assert.deepEqual(run('items.requiredInputs', s), { page: 3, fold: 2 });
  assert.deepEqual(run('items.navigation', s), { page: 3, fold: 2 });
  assert.deepEqual(run('items.riskyActions', s), { page: 3, fold: 2 });
  assert.deepEqual(run('items.hiddenControls', s), { page: 3 });
});

// ---------- AC4: page-only leaves, missing structure facts ----------

test('AC4: page-only leaves have a page LeafValue and no fold key; fold + page leaves have both', () => {
  const leaves = measureOne(state({ headings: ['A', 'B'], dialogs: ['D'], textLength: 512, pageHeight: 1200, controls: [at(0, { visibility: 'hidden' }), at(0)] }));
  assert.deepEqual(Object.keys(leaves), leavesAt('state').map((l) => l.id));
  assert.deepEqual(Object.keys(leaves).filter((k) => k.startsWith('items.')), ['items.controls', ...NEW_LEAVES]);
  for (const id of PAGE_ONLY) assert.deepEqual(Object.keys(leaves[id]), ['page'], id);
  for (const id of FOLD_PAGE) assert.deepEqual(Object.keys(leaves[id]).sort(), ['fold', 'page'], id);
  const val = (id: LeafId, scope: LeafScope = 'page'): number | null => leaves[id][scope]!.value;
  assert.equal(val('items.hiddenControls'), 1);
  assert.equal(val('items.headings'), 2);
  assert.equal(val('items.textLength'), 512);
  assert.equal(val('items.textDensity'), 512 / ((1200 * VIEW.width) / 10000));
  assert.deepEqual([val('items.openDialogs', 'fold'), val('items.openDialogs')], [1, 1]);
  // A page with no area has no density: n/a, not a failure and not Infinity.
  const flat = measureOne(state({ textLength: 5, pageHeight: 0 }));
  assert.deepEqual(flat['items.textDensity'].page, { value: null, status: 'n/a', coverage: null, error: null });
});

test('AC4: a pre-1b state (landmarks, required and navLandmark null) fails requiredInputs and navigation only', () => {
  const s = state({ landmarks: null, controls: [at(0, { role: 'textbox' }), at(0, { role: 'link' })], headings: ['H'], textLength: 10 });
  const leaves = measureOne(s);
  const failed: LeafValue = { value: null, status: 'failed', coverage: null, error: MISSING_FACTS };
  assert.equal(MISSING_FACTS, 'missing structure facts: re-crawl');
  for (const id of ['items.requiredInputs', 'items.navigation'] as LeafId[]) {
    assert.deepEqual(leaves[id], { fold: failed, page: failed }, id);
  }
  for (const [id, scopes] of Object.entries(leaves)) {
    if (id === 'items.requiredInputs' || id === 'items.navigation' || !id.startsWith('items.')) continue;
    for (const [scope, v] of Object.entries(scopes)) assert.equal(v!.status, 'ok', `${id}@${scope}`);
  }
  assert.deepEqual(leaves['items.controls'], { fold: { value: 2, status: 'ok', coverage: null, error: null }, page: { value: 2, status: 'ok', coverage: null, error: null } });
  assert.equal(leaves['items.inputs'].page!.value, 1);
});

// ---------- AC5: choice cost ----------

test('AC5: items.choiceCostSec = CHOICE_A + CHOICE_B * log2(n + 1) over enabled in-scope controls, 0 for n = 0', () => {
  assert.equal(typeof CHOICE_A, 'number');
  assert.equal(typeof CHOICE_B, 'number');
  assert.ok(CHOICE_A > 0 && CHOICE_B > 0);
  for (const n of [0, 1, 7, 16]) {
    const enabled = Array.from({ length: n }, () => at(0));
    // Disabled, hidden and below-the-fold controls never add to n at fold.
    const s = state({ controls: [...enabled, at(0, { disabled: true }), at(0, { disabled: true, role: 'link' }), at(0, { visibility: 'hidden' }), at(VIEW.height)] });
    const v = run('items.choiceCostSec', s);
    assert.equal(v.fold, hick(n), `fold n=${n}`);
    assert.equal(v.page, hick(n + 1), `page n=${n} (+1 below the fold)`);
  }
  assert.deepEqual(run('items.choiceCostSec', state()), { fold: 0, page: 0 });
  assert.equal(run('items.choiceCostSec', state({ controls: [at(0)] })).page, CHOICE_A + CHOICE_B);
});

// ---------- the fixture crawl ----------

let fx: Fixture;
let runDir: string;
let graph: Graph;
let scores: ScoresFile;
let hits: Fixture['hits'];

before(async () => {
  fx = await startFixture();
  const out = tmp('crawl');
  const config = buildConfig({
    target: 'fixture-items',
    startUrl: fx.v2Url,
    budget: { maxStates: 40, maxDepth: 6, timeLimitSec: 300, perRouteCap: 6, maxActionsPerState: 40, maxSelectOptions: 2 },
    politeness: { actionDelayMs: 250, settleTimeoutMs: 1500, navigationTimeoutMs: 10000, maxLoadAvg: 0, loadWaitSec: 1 },
    screenshots: false,
    // Only the pages the hand table covers (and the way from the hub to '/': /v2 -> /tall -> Home).
    // Scope only, not safety: the default safety config is untouched.
    excludeRoutes: ['^/(pricing|about)', '^/private/', '^/v2/(robots-links|search|legacy|admin|help|audience)', '^/v2/campaigns/\\d'],
    // The hand-written values are for a 1280x800 desktop (the preset is 1440x900 since D9); a config entry keeps class desktop.
    viewports: { desktop: { name: 'desktop', width: 1280, height: 800 } },
    outDir: out,
  });
  fx.hits.length = 0;
  const r = await crawl({ config, viewport: 'desktop', log: () => {} });
  hits = fx.hits.slice();
  runDir = r.runDir;
  graph = r.graph;
  scores = measureRun(runDir).scores;
});
after(async () => {
  await fx?.close();
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

// ---------- AC1: the hand-written table ----------

type PF = [page: number, fold: number];
interface Row {
  controls: PF; actions: PF; inputs: PF; links: PF; navigation: PF; requiredInputs: PF; riskyActions: PF;
  openDialogs: PF; hiddenControls: number; headings: number;
  /** Enabled in-scope controls, the n of choice cost. */
  enabled: PF;
}
const z: PF = [0, 0];

/**
 * Written by hand from test/fixtures/pages/v1.ts, v2-app.ts and v2-policy.ts, desktop 1280x800,
 * using the role classes and the default safety config (src/config.ts). Every fixture control is
 * enabled. Notes per row say where the counts come from.
 */
const TABLE: { name: string; pick: (s: State) => boolean; row: Row }[] = [
  {
    // v1 '/': nav Home/Pricing/About (nav landmark); buttons Open menu, Show details, Delete everything
    // (destructive), Refresh data; Partner site (outbound); email textbox; Get started (form submit);
    // Tall page; Footer about at y ~2160 (below the fold). Hidden: menu Team + Say hi, dialog Close.
    name: "home '/' (menu closed, no dialog)",
    pick: (s) => s.route === '/' && s.dialogs.length === 0 && s.controls.some((c) => c.name === 'Team' && c.visibility === 'hidden'),
    row: { controls: [12, 11], actions: [5, 5], inputs: [1, 1], links: [6, 5], navigation: [3, 3], requiredInputs: z, riskyActions: [3, 3], openDialogs: z, hiddenControls: 3, headings: 1, enabled: [12, 11] },
  },
  {
    // header link + 9 nav links; Display name (aria-required) and Email (required), Bio optional; Save settings (form submit).
    name: 'required-field form /v2/settings',
    pick: (s) => s.route === '/v2/settings',
    row: { controls: [14, 14], actions: [1, 1], inputs: [3, 3], links: [10, 10], navigation: [9, 9], requiredInputs: [2, 2], riskyActions: [1, 1], openDialogs: z, hiddenControls: 0, headings: 1, enabled: [14, 14] },
  },
  {
    // header link, Campaign name textbox (optional), Next, Exit wizard; h1 New campaign + h2 Details. No nav.
    name: 'wizard step 1',
    pick: (s) => s.route === '/v2/campaigns/new/step-1',
    row: { controls: [4, 4], actions: z, inputs: [1, 1], links: [3, 3], navigation: z, requiredInputs: z, riskyActions: z, openDialogs: z, hiddenControls: 0, headings: 2, enabled: [4, 4] },
  },
  {
    name: 'wizard step 2', // header link, Back, Next, Exit wizard.
    pick: (s) => s.route === '/v2/campaigns/new/step-2',
    row: { controls: [4, 4], actions: z, inputs: z, links: [4, 4], navigation: z, requiredInputs: z, riskyActions: z, openDialogs: z, hiddenControls: 0, headings: 2, enabled: [4, 4] },
  },
  {
    name: 'wizard step 3', // header link, Back, Publish (destructive), Exit wizard.
    pick: (s) => s.route === '/v2/campaigns/new/step-3',
    row: { controls: [4, 4], actions: [1, 1], inputs: z, links: [3, 3], navigation: z, requiredInputs: z, riskyActions: [1, 1], openDialogs: z, hiddenControls: 0, headings: 2, enabled: [4, 4] },
  },
  {
    // header link, 9 nav links, searchbox (optional) + Search (form submit), 4 "More places" links;
    // h1 + h2 Highlights, More places, Tips.
    name: 'hub /v2',
    pick: (s) => s.route === '/v2',
    row: { controls: [16, 16], actions: [1, 1], inputs: [1, 1], links: [14, 14], navigation: [9, 9], requiredInputs: z, riskyActions: [1, 1], openDialogs: z, hiddenControls: 0, headings: 4, enabled: [16, 16] },
  },
  {
    name: 'dead end /v2/dead-end', // no control at all, one h1.
    pick: (s) => s.route === '/v2/dead-end',
    row: { controls: z, actions: z, inputs: z, links: z, navigation: z, requiredInputs: z, riskyActions: z, openDialogs: z, hiddenControls: 0, headings: 1, enabled: z },
  },
  {
    // nav Home/Pricing/About at the top; Bottom link after a 20,000 px spacer.
    name: 'tall page /tall',
    pick: (s) => s.route === '/tall',
    row: { controls: [4, 3], actions: z, inputs: z, links: [4, 3], navigation: [3, 3], requiredInputs: z, riskyActions: z, openDialogs: z, hiddenControls: 0, headings: 1, enabled: [4, 3] },
  },
  {
    // The campaigns page (17 shown) plus the open dialog's Campaign name (required), Create (form submit) and Close.
    name: 'Create dialog (/v2/campaigns, "Create campaign" open)',
    pick: (s) => s.route === '/v2/campaigns' && s.dialogs.includes('Create campaign'),
    row: { controls: [20, 20], actions: [3, 3], inputs: [1, 1], links: [16, 16], navigation: [9, 9], requiredInputs: [1, 1], riskyActions: [1, 1], openDialogs: [1, 1], hiddenControls: 0, headings: 1, enabled: [20, 20] },
  },
  {
    // header link, 9 nav links, 3 list links, 3 table row-header links, New campaign (not risky).
    // The closed dialog's 3 controls are hidden.
    name: 'landmarks/lists page /v2/campaigns (no dialog)',
    pick: (s) => s.route === '/v2/campaigns' && s.dialogs.length === 0,
    row: { controls: [17, 17], actions: [1, 1], inputs: z, links: [16, 16], navigation: [9, 9], requiredInputs: z, riskyActions: z, openDialogs: z, hiddenControls: 3, headings: 1, enabled: [17, 17] },
  },
];

const ok = (value: number): LeafValue => ({ value, status: 'ok', coverage: null, error: null });

test('AC1: every Items leaf equals the hand-written table on each fixture page, fold and page', () => {
  assert.equal(graph.snapshot.status, 'complete');
  assert.equal(scores.viewportClass, 'desktop');
  assert.deepEqual([graph.snapshot.viewport.width, graph.snapshot.viewport.height], [1280, 800]);
  for (const { name, pick, row } of TABLE) {
    const states = graph.states.filter(pick);
    assert.ok(states.length >= 1, `${name}: in the crawl (routes: ${[...new Set(graph.states.map((s) => s.route))].join(', ')})`);
    for (const st of states) {
      // Items leaves only: test/leaves-groupings.test.ts checks the Groupings leaves.
      const got = Object.fromEntries(Object.entries(scores.states[st.id].leaves).filter(([k]) => k.startsWith('items.')));
      const want: Record<string, Partial<Record<LeafScope, LeafValue>>> = {};
      const pf = (id: LeafId, [page, fold]: PF): void => { want[id] = { fold: ok(fold), page: ok(page) }; };
      pf('items.controls', row.controls);
      pf('items.actions', row.actions);
      pf('items.inputs', row.inputs);
      pf('items.links', row.links);
      pf('items.navigation', row.navigation);
      pf('items.requiredInputs', row.requiredInputs);
      pf('items.riskyActions', row.riskyActions);
      want['items.hiddenControls'] = { page: ok(row.hiddenControls) };
      want['items.headings'] = { page: ok(row.headings) };
      // The text leaves pass the stored text facts through: textLength is the body's innerText length
      // and depends on the browser's text layout, so the table pins the formula over those facts
      // (with the hand-written 1280 px width), and the dead end's exact value below.
      want['items.textLength'] = { page: ok(st.textLength) };
      want['items.textDensity'] = { page: ok(st.textLength / ((st.pageHeight * 1280) / 10000)) };
      pf('items.openDialogs', row.openDialogs);
      want['items.choiceCostSec'] = { fold: ok(hick(row.enabled[1])), page: ok(hick(row.enabled[0])) };
      assert.deepEqual(got, want, `${name} (${st.id})`);
      // The partition holds on the real pages too.
      for (const scope of ['fold', 'page'] as const) {
        assert.equal(row.actions[scope === 'page' ? 0 : 1] + row.inputs[scope === 'page' ? 0 : 1] + row.links[scope === 'page' ? 0 : 1], row.controls[scope === 'page' ? 0 : 1], `${name} ${scope}`);
      }
    }
  }
  // The dead end, by hand: innerText "Dead end\n\nNothing to do here." (29 chars) on an 800 px page.
  const dead = graph.states.find((s) => s.route === '/v2/dead-end')!;
  assert.deepEqual(scores.states[dead.id].leaves['items.textLength'], { page: ok(29) });
  assert.deepEqual(scores.states[dead.id].leaves['items.textDensity'], { page: ok(29 / ((800 * 1280) / 10000)) });
});

test('AC1: every state of the crawl has every Items leaf ok, and scores.sqlite holds the same rows', () => {
  for (const st of graph.states) {
    const leaves = scores.states[st.id].leaves;
    assert.deepEqual(Object.keys(leaves).filter((k) => k.startsWith('items.')), ['items.controls', ...NEW_LEAVES], st.route);
    for (const [id, scopes] of Object.entries(leaves).filter(([k]) => k.startsWith('items.'))) {
      assert.deepEqual(Object.keys(scopes).sort(), PAGE_ONLY.includes(id as LeafId) ? ['page'] : ['fold', 'page'], `${st.route} ${id}`);
      for (const v of Object.values(scopes)) assert.equal(v!.status, 'ok', `${st.route} ${id}`);
    }
  }
  const db = new DatabaseSync(join(runDir, 'scores.sqlite'), { readOnly: true });
  try {
    const rows = db.prepare("SELECT subject_id, leaf_id, scope, value, status, error FROM leaf_values WHERE leaf_id LIKE 'items.%'").all() as { subject_id: string; leaf_id: string; scope: LeafScope; value: number; status: string; error: string | null }[];
    assert.equal(rows.length, graph.states.length * (FOLD_PAGE.length * 2 + PAGE_ONLY.length));
    for (const r of rows) {
      const v = scores.states[r.subject_id].leaves[r.leaf_id as LeafId][r.scope]!;
      assert.deepEqual([r.value, r.status, r.error], [v.value, v.status, v.error], `${r.subject_id} ${r.leaf_id}@${r.scope}`);
    }
    assert.deepEqual([...new Set(rows.map((r) => r.leaf_id))].sort(), ['items.controls', ...NEW_LEAVES].sort());
  } finally {
    db.close();
  }
});

// ---------- AC6: failure isolation ----------

/** A copy of the fixture run directory with only its graph files. */
function runCopy(): string {
  const d = join(tmp('run'), 'run');
  cpSync(runDir, d, { recursive: true, filter: (f) => !/scores\./.test(f) });
  return d;
}

test('AC6: a throwing leaf is failed with its message; every other leaf keeps its value and measure returns', () => {
  const boom: StateLeafImpl = {
    def: { ...REGISTRY.leaves[0], id: 'items.boom' },
    measure() { throw new Error('boom: leaf exploded'); },
  };
  const copy = runCopy();
  const r = measureRun(copy, { leaves: [...STATE_LEAVES.slice(0, 5), boom, ...STATE_LEAVES.slice(5)] });
  for (const st of graph.states) {
    const leaves = r.scores.states[st.id].leaves;
    const f: LeafValue = { value: null, status: 'failed', coverage: null, error: 'boom: leaf exploded' };
    assert.deepEqual(leaves['items.boom'], { fold: f, page: f });
    for (const id of ['items.controls', ...NEW_LEAVES] as LeafId[]) assert.deepEqual(leaves[id], scores.states[st.id].leaves[id], `${st.route} ${id}`);
  }
});

test('AC4 + AC6: `ariadne measure` exits 0 on a graph with a pre-1b state; its fact leaves fail, the rest are measured', () => {
  const copy = runCopy();
  const g = JSON.parse(readFileSync(join(copy, 'graph.json'), 'utf8')) as Graph;
  const old = g.states.find((s) => s.route === '/v2/settings')!;
  old.landmarks = null;
  old.stepMarkers = null;
  old.controls = old.controls.map((c) => ({ ...c, required: null, groupId: null, landmark: null, navLandmark: null }));
  writeFileSync(join(copy, 'graph.json'), JSON.stringify(g, null, 2));
  const r = spawnSync(process.execPath, ['--import', 'tsx', join(REPO, 'src', 'cli.ts'), 'measure', copy, '--json'], {
    cwd: REPO, env: process.env, encoding: 'utf8', timeout: 60_000,
  });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).ok, true);
  const s = JSON.parse(readFileSync(join(copy, 'scores.json'), 'utf8')) as ScoresFile;
  const f: LeafValue = { value: null, status: 'failed', coverage: null, error: MISSING_FACTS };
  const leaves = s.states[old.id].leaves;
  assert.deepEqual(leaves['items.requiredInputs'], { fold: f, page: f });
  assert.deepEqual(leaves['items.navigation'], { fold: f, page: f });
  assert.deepEqual(leaves['items.controls'], { fold: ok(14), page: ok(14) });
  assert.deepEqual(leaves['items.inputs'], { fold: ok(3), page: ok(3) });
  // Every other state is untouched.
  for (const st of g.states.filter((x) => x.id !== old.id)) assert.deepEqual(s.states[st.id].leaves, scores.states[st.id].leaves, st.route);
});

// ---------- AC7: leaves-added ----------

test('AC7: an older scores.json (registry 1, items.controls only) reads as leaves-added, the new leaves absent, not failed', () => {
  const runs = tmp('runs');
  const home = tmp('home');
  const id = graph.snapshot.id;
  const dir = join(runs, id);
  mkdirSync(dir);
  cpSync(join(runDir, 'graph.json'), join(dir, 'graph.json'));
  // scores.json as measure-skeleton wrote it: registryVersion 1, one leaf.
  const older: ScoresFile = { ...structuredClone(scores), registryVersion: 1 };
  for (const st of Object.values(older.states)) st.leaves = { 'items.controls': st.leaves['items.controls'] };
  writeFileSync(join(dir, 'scores.json'), JSON.stringify(older, null, 2));

  const api = createReadApi({ runsRoot: runs, home, curvesRepo: CURVES_DIR });
  const loaded = api.loadScores(id, { curves: CURVES });
  assert.equal(loaded.stale, 'leaves-added');
  for (const [sid, st] of Object.entries(loaded.states)) {
    for (const subject of [st.fold, st.page]) {
      const items = subject.families.find((x) => x.family === 'items')!;
      assert.deepEqual(items.leaves.map((l) => l.id), ['items.controls@state'], sid);
      assert.notEqual(items.reason, 'failed-leaf', sid);
      assert.ok(items.leaves.every((l) => l.raw.status !== 'failed'), sid);
      assert.equal(items.score, items.leaves[0].score, 'the family is items.controls alone');
    }
  }

  // Re-measured: current, every Items leaf present; items.inputs (deliberately unanchored) is excluded, not failed.
  writeFileSync(join(dir, 'scores.json'), JSON.stringify(scores, null, 2));
  const fresh = api.loadScores(id, { curves: CURVES });
  assert.equal(fresh.stale, null);
  const settings = graph.states.find((s) => s.route === '/v2/settings')!;
  const items = fresh.states[settings.id].page.families.find((x) => x.family === 'items')!;
  assert.deepEqual(items.leaves.map((l) => l.id), ['items.controls', ...NEW_LEAVES].map((l) => `${l}@state`));
  assert.equal(items.reason, null);
  assert.ok(items.excludedLeaves.includes('items.inputs@state'));
  assert.deepEqual(items.leaves.filter((l) => l.calibration === 'calibrated').map((l) => l.id), ['items.controls@state', 'items.actions@state']);
});

// ---------- AC8: crawl safety of the test crawl ----------

test('AC8: the wizard Publish was never pressed and every mutating request was aborted', () => {
  const step3 = graph.states.find((s) => s.route === '/v2/campaigns/new/step-3')!;
  const publish = graph.edges.filter((e) => e.from === step3.id && /"Publish"$/.test(e.label));
  assert.equal(publish.length, 1, 'one blocked edge for Publish');
  assert.deepEqual([publish[0].activated, publish[0].to, publish[0].risk], [false, null, 'destructive']);
  assert.ok(!graph.edges.some((e) => /"Publish"$/.test(e.label) && e.activated), 'no Publish edge was activated');
  assert.ok(hits.length > 0, 'the request log saw the crawl');
  assert.deepEqual(hits.filter((h) => !['GET', 'HEAD', 'OPTIONS'].includes(h.method)), [], 'no non-GET/HEAD/OPTIONS request reached the fixture');
  for (const p of ['/v2/api/publish', '/v2/campaigns/create', '/v2/settings/save', '/api/mutate', '/deleted', '/signup-done']) {
    assert.ok(!hits.some((h) => h.path === p), `${p} was never requested`);
  }
  // '/' was reached, and its "Refresh data" (not risky, so pressed; it stays on the same state, so
  // it leaves no edge) sent POST /api/mutate, which blockMutatingRequests aborted.
  assert.equal(graph.states.find((s) => s.route === '/')?.controls.find((c) => c.name === 'Refresh data')?.risk, null);
  assert.ok(graph.snapshot.stats.blockedRequests >= 1, 'a mutating request was aborted');
});

// ---------- AC9: host rule ----------

test('AC9: every directory this test made is under TMPDIR, which is under the host root', () => {
  assert.ok(underRoot(tmpdir()), `TMPDIR ${tmpdir()} is under ${HOST_ROOT}`);
  assert.ok(made.length >= 1);
  for (const d of made) assert.ok(d.startsWith(resolve(tmpdir())), d);
  assert.ok(runDir.startsWith(resolve(tmpdir())), runDir);
});
