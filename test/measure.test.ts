import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { buildConfig, DEFAULTS, type MeasureConfig } from '../src/config.ts';
import { SCHEMA_VERSION, type Control, type Edge, type Graph, type State } from '../src/model.ts';
import { deadEnds, measure, measureFlow, measureScreens, scoreTerms } from '../src/measure.ts';
import { measuresMarkdown, writeMeasuresSqlite } from '../src/measure-out.ts';
import { writeGraphSqlite } from '../src/store.ts';
import type { ContrastReport } from '../src/contrast.ts';
import { apcaLc, planFor, themeInitScript } from '../src/contrast.ts';

function ctl(name: string, over: Partial<Control> = {}): Control {
  const role = over.role ?? 'button';
  return {
    key: `${role}|${name}|0`, role, name, tag: role === 'link' ? 'a' : 'button',
    selector: { role, name, nth: 0, testId: null, css: 'x' }, box: { x: 0, y: 0, width: 10, height: 10 },
    visibility: 'visible', disabled: false, inDialog: false, href: null, risk: null, riskReason: null, required: false,
    ...over,
  };
}

function st(id: string, route: string, depth: number, controls: Control[], over: Partial<State> = {}): State {
  return {
    id, url: `https://app.test${route}`, route, title: id, headings: [], dialogs: [], selectedTabs: [], depth,
    entryUrl: depth === 0 ? 'https://app.test/' : null, parent: null, via: null, textLength: 600, pageHeight: 900,
    controls, discoveredAt: 'x', explored: true, actionsCapped: 0, wordCount: 100, sectionCount: 3, ...over,
  };
}

function edge(from: string, to: string | null, label: string, over: Partial<Edge> = {}): Edge {
  return {
    from, to, action: { type: 'click', controlKey: `button|${label}|0`, value: null }, label, activated: true, risk: null,
    targetUrl: null, note: null, ...over,
  };
}

/** home -> menu (dialog), pricing, about (dead end); menu -> pricing; pricing -> signup; signup has a blocked submit. */
function graph(): Graph {
  const states = [
    st('home', '/', 0, [
      ctl('Menu'), ctl('Pricing'), ctl('About'),
      ctl('More 1', { visibility: 'folded' }), ctl('More 2', { visibility: 'folded' }),
      ctl('Collapsed', { visibility: 'hidden' }),
      ctl('Partner', { role: 'link', href: 'https://partner.test/' }),
      ctl('Docs', { role: 'link', href: 'https://app.test/docs' }),
      ctl('Email', { role: 'textbox', required: true }),
      ctl('News', { role: 'checkbox', visibility: 'folded' }),
      ctl('Hidden field', { role: 'textbox', required: true, visibility: 'hidden' }),
    ]),
    st('menu', '/', 1, [ctl('Pricing')], { dialogs: ['Menu'], parent: 'home', via: { type: 'click', controlKey: 'button|Menu|0', value: null } }),
    st('pricing', '/pricing', 1, [ctl('Sign up')], { entryUrl: 'https://app.test/pricing' }),
    st('about', '/about', 1, [], { wordCount: undefined, sectionCount: undefined, textLength: 1200 }),
    st('signup', '/signup', 2, [
      ctl('Email', { role: 'textbox', required: true }),
      ctl('Password', { role: 'textbox', required: true }),
      ctl('Nickname', { role: 'textbox' }),
      ctl('Create account', { risk: 'form-submit' }),
    ], { entryUrl: 'https://app.test/signup' }),
    st('deep', '/deep', 3, []),
  ];
  const edges = [
    edge('home', 'menu', 'click Menu'),
    edge('home', 'pricing', 'click Pricing'),
    edge('home', 'about', 'click About'),
    edge('menu', 'pricing', 'click Pricing'),
    edge('pricing', 'signup', 'click Sign up'),
    edge('signup', null, 'click Create account', { activated: false, risk: 'form-submit' }),
  ];
  return {
    snapshot: {
      id: 'snap-m', schemaVersion: SCHEMA_VERSION, target: 'app', startUrl: 'https://app.test/', appVersion: null,
      role: 'signed-out', viewport: { name: 'desktop', width: 1280, height: 800 }, startedAt: 'x', finishedAt: 'x',
      status: 'complete', stopReason: null, ariadneVersion: '0.1.0', budget: { maxDepth: 3 },
      stats: { actionsPerformed: 0, actionsFailed: 0, replays: 0, unreachableStates: 0, blockedRequests: 0, nearDuplicateMerges: 0, budgetSkips: 0, elapsedSec: 0 },
    },
    states,
    edges,
  };
}

function cfg(over: Partial<MeasureConfig> = {}): MeasureConfig {
  return { ...structuredClone(DEFAULTS.measure), ...over };
}

test('score: n = x/(x+scale), weighted mean over present measures, points add up', () => {
  const c = cfg();
  const zero = Object.fromEntries(Object.keys(c.weights).map((k) => [k, 0])) as MeasureConfig['weights'];
  c.weights = { ...zero, controls: 1, words: 1, contrastFailures: 2 };
  const a = scoreTerms({ controls: c.scales.controls, words: c.scales.words, contrastFailures: null }, c);
  assert.equal(a.score, 50); // both at their scale -> 0.5 each; contrast missing, not in the denominator
  assert.equal(a.terms.length, 2);
  const b = scoreTerms({ controls: c.scales.controls, words: 0, contrastFailures: c.scales.contrastFailures * 3 }, c);
  // (1*0.5 + 1*0 + 2*0.75) / 4 = 0.5
  assert.equal(b.score, 50);
  assert.equal(b.terms[0].measure, 'contrastFailures');
  assert.ok(Math.abs(b.terms.reduce((n, t) => n + t.points, 0) - 50) < 1e-9);
});

test('screen measures: controls, fold, fields, required, links out, modals, words estimate', () => {
  const g = graph();
  const s = Object.fromEntries(measureScreens(g, cfg()).map((m) => [m.stateId, m]));
  const h = s.home;
  assert.equal(h.controls, 9); // 11 recorded, two hidden
  assert.equal(h.controlsHidden, 2);
  assert.equal(h.controlsAboveFold, 6);
  assert.equal(h.fields, 2); // Email + News; hidden field ignored
  assert.equal(h.requiredFields, 1);
  assert.equal(h.optionalFields, 1);
  assert.equal(h.linksOut, 1); // partner.test; app.test/docs is same-origin
  assert.equal(h.modals, 1); // the menu state one click away
  assert.equal(h.modalsReachable, 1);
  assert.equal(h.words, 100);
  assert.equal(h.sections, 3);
  assert.equal(h.contrastFailures, null);
  assert.equal(s.menu.modalsOpen, 1);
  assert.equal(s.about.words, 200);
  assert.equal(s.about.wordsEstimated, true);
  assert.equal(s.about.sections, null);
  assert.equal(s.signup.requiredFields, 2);
});

test('heavy: score or any measure threshold', () => {
  const g = graph();
  const c = cfg();
  c.thresholds = { ...c.thresholds, screen: { score: 99, fields: 2 } };
  const s = Object.fromEntries(measureScreens(g, c).map((m) => [m.stateId, m]));
  assert.equal(s.home.heavy, true);
  assert.deepEqual(s.home.heavyReasons, ['fields 2 >= 2']);
  assert.equal(s.pricing.heavy, false);
  c.thresholds.screen = { score: 0 };
  assert.ok(measureScreens(g, c).every((m) => m.heavy));
});

test('dead ends: explored, below the depth cap, no edge onward (a blocked submit is onward)', () => {
  assert.deepEqual([...deadEnds(graph())], ['about']);
});

test('flow by goal: shortest path, typing, screens, branches, dead ends', () => {
  const g = graph();
  const f = measureFlow(g, { name: 'signup', goal: { route: '^/signup' } }, cfg());
  assert.equal(f.found, true);
  assert.deepEqual(f.states, ['home', 'pricing', 'signup']);
  assert.equal(f.steps, 2);
  assert.equal(f.clicks, 2);
  assert.equal(f.screens, 3);
  // Reaching /signup fills nothing: home's required Email is another form, and the path stops before the submit.
  assert.equal(f.typingFields, 0);
  assert.equal(f.branches, 2); // menu and about off home
  assert.equal(f.deadEnds, 1);
  assert.deepEqual(f.deadEndStates, ['about']);
  assert.equal(f.long, false);
});

test('flow finalAction adds the never-pressed step and can make it long', () => {
  const c = cfg();
  c.thresholds = { ...c.thresholds, flow: { steps: 3 } };
  const f = measureFlow(graph(), { name: 'signup', goal: { route: '^/signup' }, finalAction: 'create account' }, c);
  assert.equal(f.steps, 3);
  assert.equal(f.path[2].activated, false);
  assert.equal(f.typingFields, 2); // submitting the sign-up form: Email + Password (Nickname optional, home Email not in the way)
  assert.equal(f.long, true);
  assert.deepEqual(f.longReasons, ['steps 3 >= 3']);
  const missing = measureFlow(graph(), { name: 'x', goal: { route: '^/signup' }, finalAction: 'publish' }, c);
  assert.equal(missing.found, false);
  assert.match(missing.reason!, /final action/);
});

test('flow by steps and via; a modal on the same route is not a new screen', () => {
  const g = graph();
  const f = measureFlow(g, { name: 'menu', steps: ['menu', 'pricing', 'sign up'] }, cfg());
  assert.deepEqual(f.states, ['home', 'menu', 'pricing', 'signup']);
  assert.equal(f.screens, 3);
  const v = measureFlow(g, { name: 'via', via: [{ dialog: 'menu' }], goal: { route: '^/pricing$' } }, cfg());
  assert.deepEqual(v.states, ['home', 'menu', 'pricing']);
  const bad = measureFlow(g, { name: 'nope', goal: { route: '^/checkout' } }, cfg());
  assert.equal(bad.found, false);
  assert.equal(bad.reason, 'goal not reachable');
  const badStep = measureFlow(g, { name: 'nope', steps: ['menu', 'checkout'] }, cfg());
  assert.match(badStep.reason!, /step 2/);
});

function contrast(id = 'snap-m'): ContrastReport {
  const ok = (failures: number) => ({ status: 'ok' as const, match: 'exact' as const, failures, needsReview: 0, error: null, checkedAt: 'x',
    nodes: failures ? [{ target: '.muted', html: '<p class="muted">x</p>', box: { x: 1, y: 2, width: 3, height: 4 }, fg: '#777777', bg: '#ffffff', ratio: 4.48, required: 4.5, apca: 71.1, fontSize: '12pt', fontWeight: '400' }] : [] });
  return {
    contrastVersion: 1, snapshotId: id, themes: ['light', 'dark'], rules: ['color-contrast'], startedAt: 'x', finishedAt: 'x',
    states: {
      home: { light: ok(2), dark: ok(0) },
      pricing: { light: ok(1), dark: { ...ok(0), status: 'theme-not-applied' } },
    },
  };
}

test('measure joins a contrast report per theme; unaudited themes are null', () => {
  const g = graph();
  const r = measure(g, cfg(), contrast());
  const s = Object.fromEntries(r.screens.map((m) => [m.stateId, m]));
  assert.deepEqual(s.home.contrast, { light: 2, dark: 0 });
  assert.equal(s.home.contrastFailures, 2);
  assert.ok(s.home.terms.some((t) => t.measure === 'contrastFailures'));
  assert.deepEqual(s.pricing.contrast, { light: 1, dark: null });
  assert.equal(s.about.contrastFailures, null);
  assert.ok(!s.about.terms.some((t) => t.measure === 'contrastFailures'));
  assert.throws(() => measure(g, cfg(), contrast('other')), /contrast report is for other/);
});

test('measures markdown and SQLite tables', () => {
  const g = graph();
  const c = cfg();
  c.flows = [{ name: 'signup', goal: { route: '^/signup' }, finalAction: 'create account' }];
  const r = measure(g, c, contrast());
  const md = measuresMarkdown(r, 10, contrast());
  assert.match(md, /Top 6 screens by complexity score/);
  assert.match(md, /\| signup \| yes \| 3 \|/);
  assert.match(md, /Create account \(not pressed\)/);
  assert.match(md, /#777777/);
  const d = mkdtempSync(join(tmpdir(), 'ariadne-measure-'));
  const db = join(d, 'graph.sqlite');
  writeGraphSqlite(g, db);
  writeMeasuresSqlite(r, db, contrast());
  writeMeasuresSqlite(r, db, contrast()); // idempotent
  const q = new DatabaseSync(db);
  assert.equal((q.prepare('SELECT count(*) n FROM screen_measures').get() as { n: number }).n, 6);
  assert.equal((q.prepare('SELECT steps FROM flow_measures WHERE name = ?').get('signup') as { steps: number }).steps, 3);
  assert.equal((q.prepare('SELECT count(*) n FROM contrast_failures').get() as { n: number }).n, 2);
  assert.equal((q.prepare('SELECT count(*) n FROM states').get() as { n: number }).n, 6);
  q.close();
});

test('contrast helpers: APCA, theme init script, replay plan', () => {
  assert.equal(apcaLc('#777777', '#ffffff'), 71.1);
  assert.equal(apcaLc(null, '#fff'), null);
  assert.equal(themeInitScript({ name: 'x' }), null);
  assert.match(themeInitScript({ name: 'dark', localStorage: { theme: 'flare' } })!, /"theme":"flare"/);
  const g = graph();
  const byId = new Map(g.states.map((s) => [s.id, s]));
  const p = planFor(byId.get('menu')!, byId)!;
  assert.equal(p.url, 'https://app.test/');
  assert.deepEqual(p.actions.map((a) => a.action.controlKey), ['button|Menu|0']);
  assert.equal(planFor({ ...byId.get('menu')!, parent: null }, byId), null);
});

test('config validates measure and contrast settings', () => {
  const base = { target: 't', startUrl: 'https://x.test' };
  assert.throws(() => buildConfig({ ...base, measure: { weights: { controls: -1 } } }), /weight/);
  assert.throws(() => buildConfig({ ...base, measure: { scales: { words: 0 } } }), /scale/);
  assert.throws(() => buildConfig({ ...base, measure: { flows: [{ name: 'a' }] } }), /goal|steps/);
  assert.throws(() => buildConfig({ ...base, measure: { flows: [{ name: 'a', goal: { route: '(' } }] } }), /regex/);
  assert.throws(() => buildConfig({ ...base, measure: { flows: [{ name: 'a', steps: ['x'] }, { name: 'a', steps: ['y'] }] } }), /unique|duplicate/i);
  assert.throws(() => buildConfig({ ...base, contrast: { themes: [{ name: 'a' }, { name: 'a' }] } }), /theme/);
  assert.equal(buildConfig(base).contrast.reducedMotion, 'reduce');
  assert.throws(() => buildConfig({ ...base, contrast: { reducedMotion: 'slow' as 'reduce' } }), /reducedMotion/);
  const ok = buildConfig({ ...base, measure: { flows: [{ name: 'a', goal: { route: '^/x' } }] } });
  assert.equal(ok.measure.flows.length, 1);
  assert.equal(ok.measure.weights.controls, DEFAULTS.measure.weights.controls);
});

/** Two ways to /goal: a hidden 1-step menu shortcut, or 2 visible steps through /hub. */
function typicalGraph(): Graph {
  const g = graph();
  g.states = [
    st('home', '/', 0, [ctl('Shortcut', { visibility: 'hidden' }), ctl('Hub')]),
    st('hub', '/hub', 1, [ctl('Goal'), ctl('Busy')]),
    st('goal', '/goal', 1, [ctl('A'), ctl('B'), ctl('C'), ctl('D'), ctl('E'), ctl('F')], { wordCount: 900 }),
  ];
  g.edges = [edge('home', 'goal', 'Shortcut'), edge('home', 'hub', 'Hub'), edge('hub', 'goal', 'Goal')];
  return g;
}

test('typical path prefers visible controls; shortest takes the hidden shortcut', () => {
  const cfg: MeasureConfig = { ...DEFAULTS.measure, typical: { stepCost: 1, visibilityCost: { visible: 0, folded: 0.5, hidden: 1.5 }, labelCosts: [] } };
  const g = typicalGraph();
  const spec = { name: 'reach goal', goal: { route: '^/goal$' } };
  const short = measureFlow(g, spec, cfg);
  const typ = measureFlow(g, spec, cfg, { variant: 'typical' });
  assert.equal(short.steps, 1);
  assert.equal(short.variant, 'shortest');
  assert.deepEqual(typ.path.map((p) => p.label), ['Hub', 'Goal']);
  assert.equal(typ.steps, 2);
  assert.equal(typ.cost, 2);
  // A cheap hidden menu (label preference) wins back the shortcut.
  const prefer = { ...cfg, typical: { ...cfg.typical, labelCosts: [{ match: '^Shortcut$', cost: -0.9 }] } };
  assert.equal(measureFlow(g, spec, prefer, { variant: 'typical' }).steps, 1);
});

test('typicalVia forces the typical path through a waypoint; heaviest names the top screen', () => {
  const g = typicalGraph();
  g.edges.push(edge('home', 'goal', 'Direct'));
  g.states[0].controls.push(ctl('Direct'));
  const spec = { name: 'via hub', goal: { route: '^/goal$' }, typicalVia: [{ route: '^/hub$' }], epic: 'FFE-1', observedMedianSteps: 4 };
  const r = measure(g, { ...DEFAULTS.measure, flows: [spec] });
  const f = r.flows[0];
  assert.equal(f.steps, 1, 'shortest ignores typicalVia');
  assert.equal(f.typical!.steps, 2);
  assert.equal(f.epic, 'FFE-1');
  assert.equal(f.observedMedianSteps, 4);
  assert.equal(f.heaviest!.route, '/goal');
  assert.equal(f.typical!.heaviest!.route, '/goal');
  const goalScore = r.screens.find((s) => s.stateId === 'goal')!.score;
  assert.equal(f.heaviest!.score, goalScore);
});

test('typical config is validated', () => {
  assert.throws(() => buildConfig({ target: 't', startUrl: 'https://x.test/', measure: { typical: { stepCost: 1, labelCosts: [{ match: 'x', cost: -1 }] } } }), /stepCost \+ cost/);
});
