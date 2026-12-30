import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { buildConfig, DEFAULTS, type DigestConfig } from '../src/config.ts';
import { SCHEMA_VERSION, type Control, type Edge, type Graph, type State } from '../src/model.ts';
import { deadEnds, lostEdges, measure, measureFlow, measureScreens, scoreTerms } from '../src/digest.ts';
import { EDGES_LOST_NOTE, REACH_FAILED_NOTE } from '../src/measure/leaves/connectivity.ts';
import { measuresMarkdown, writeMeasuresSqlite } from '../src/digest-out.ts';
import { writeGraphSqlite } from '../src/store.ts';
import type { ContrastReport } from '../src/contrast.ts';
import { apcaLc, contrastCoverage, countSkipped, coverageIncomplete, coverageText, themeInitScript } from '../src/contrast.ts';

function ctl(name: string, over: Partial<Control> = {}): Control {
  const role = over.role ?? 'button';
  return {
    key: `${role}|${name}|0`, role, name, tag: role === 'link' ? 'a' : 'button',
    selector: { role, name, nth: 0, testId: null, css: 'x' }, box: { x: 0, y: 0, width: 10, height: 10 },
    visibility: 'visible', disabled: false, inDialog: false, href: null, risk: null, riskReason: null,
    required: false, groupId: null, landmark: null, navLandmark: null,
    ...over,
  };
}

function st(id: string, route: string, depth: number, controls: Control[], over: Partial<State> = {}): State {
  return {
    id, url: `https://app.test${route}`, route, title: id, headings: [], dialogs: [], selectedTabs: [], depth,
    entryUrl: depth === 0 ? 'https://app.test/' : null, parent: null, via: null, textLength: 600, pageHeight: 900,
    controls, discoveredAt: 'x', explored: true, actionsCapped: 0, wordCount: 100, sectionCount: 3,
    depthCapped: false, screenshot: null, landmarks: null, stepMarkers: null, styles: null, contrastSamples: null, audits: null,
    ...over,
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
    // Cut off by bounded mode's maxDepth: State.depthCapped, not `depth >= maxDepth`, says so in schema v2.
    st('deep', '/deep', 3, [], { depthCapped: true }),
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
      role: 'signed-out', viewport: { name: 'desktop', width: 1280, height: 800, class: 'desktop' },
      crawlSet: null, mode: 'bounded', theme: 'default', configHash: 'c'.repeat(64), measureConfigHash: null, exemplar: null, robots: null,
      startedAt: 'x', finishedAt: 'x',
      status: 'complete', stopReason: null, ariadneVersion: '0.1.0', budget: { maxDepth: 3 },
      stats: { actionsPerformed: 0, actionsFailed: 0, replays: 0, unreachableStates: 0, blockedRequests: 0, nearDuplicateMerges: 0, budgetSkips: 0, elapsedSec: 0, screenshotSec: 0, auditSec: null, styleSec: null, checkpointSec: 0 },
    },
    states,
    edges,
  };
}

function cfg(over: Partial<DigestConfig> = {}): DigestConfig {
  return { ...structuredClone(DEFAULTS.measure), ...over };
}

test('score: n = x/(x+scale), weighted mean over present measures, points add up', () => {
  const c = cfg();
  const zero = Object.fromEntries(Object.keys(c.weights).map((k) => [k, 0])) as DigestConfig['weights'];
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

/** PANT-4394: a hash-routed screen (Sosia's `#/timeline` after "Months") explored with every nav link, no edge recorded. */
function lostGraph(unreachableStates = 0): Graph {
  const g = graph();
  const nav = (name: string, href: string) => ctl(name, { role: 'link', href });
  g.states.push(
    st('timeline', '/', 1, [nav('Home', 'https://app.test/#/'), nav('Timeline', 'https://app.test/#/timeline'), ctl('Weeks')], { url: 'https://app.test/#/timeline' }),
    // Only an in-page anchor and a link to itself: nothing leads elsewhere, so a real dead end.
    st('faq', '/faq', 1, [ctl('Top', { role: 'link', href: 'https://app.test/faq#top' }), ctl('Self', { role: 'link', href: 'https://app.test/faq' })]),
    // Links elsewhere but a self-loop was recorded: its edges were recorded, so a real dead end.
    st('toggle', '/toggle', 1, [ctl('Docs', { role: 'link', href: 'https://app.test/docs' })]),
  );
  g.edges.push(edge('toggle', 'toggle', 'click Expand'));
  g.snapshot.stats.unreachableStates = unreachableStates;
  return g;
}

test('PANT-4394: an explored state with no recorded edge that links elsewhere is "edges not recorded", not a dead end', () => {
  const g = lostGraph();
  assert.deepEqual([...lostEdges(g)], [['timeline', EDGES_LOST_NOTE]]);
  assert.deepEqual([...deadEnds(g)].sort(), ['about', 'faq', 'toggle']);
  const r = measure(g, cfg());
  assert.deepEqual(r.edgesNotRecorded, ['timeline']);
  assert.ok(!r.deadEnds.includes('timeline'));
  const screen = r.screens.find((m) => m.stateId === 'timeline')!;
  assert.equal(screen.deadEnd, false);
  assert.equal(screen.edgesNotRecorded, EDGES_LOST_NOTE);
  assert.equal(r.screens.find((m) => m.stateId === 'about')!.edgesNotRecorded, null);
  const md = measuresMarkdown(r);
  assert.match(md, /- Dead ends: 3; edges not recorded: \*\*1\*\*/);
  assert.match(md, /### Edges not recorded[^\n]*\n\n- `\/` timeline \(`timeline`\): no edge recorded although/);
  // A graph with no lost edges keeps the old summary line and no section.
  assert.doesNotMatch(measuresMarkdown(measure(graph(), cfg())), /edges not recorded/i);
});

test('PANT-4394: with unreachable states logged, every explored state with no edge at all is "edges not recorded" (t-034)', () => {
  const g = lostGraph(1);
  assert.deepEqual([...lostEdges(g)].sort(), [['about', REACH_FAILED_NOTE], ['faq', REACH_FAILED_NOTE], ['timeline', REACH_FAILED_NOTE]]);
  assert.deepEqual([...deadEnds(g)], ['toggle']);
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

test('flow finalAction finds a listed control by name, with or without an edge (PANT-4395)', () => {
  // The crawl recorded no edge for Publish, and the real label is `click button "Publish"`, so an
  // anchored name pattern matches only the control's name.
  const g = graph();
  g.states.find((s) => s.id === 'pricing')!.controls.push(ctl('Publish'), ctl('Archive', { disabled: true }));
  const f = measureFlow(g, { name: 'publish', goal: { route: '^/pricing$' }, finalAction: '^publish$' }, cfg());
  assert.equal(f.found, true, f.reason ?? '');
  assert.equal(f.steps, 2);
  assert.deepEqual(f.path[1], { from: 'pricing', to: null, label: 'click button "Publish"', type: 'click', activated: false });
  // An edge whose label does not match is still found through its control's name.
  g.edges.push(edge('pricing', null, 'click button "Sign up"', { activated: false }));
  const s = measureFlow(g, { name: 'signup', goal: { route: '^/pricing$' }, finalAction: '^sign up$' }, cfg());
  assert.equal(s.found, true, s.reason ?? '');
  // Not found: the reason names the pattern, the state, and what it lists or why the match is out.
  const gone = measureFlow(g, { name: 'x', goal: { route: '^/pricing$' }, finalAction: 'delete' }, cfg());
  assert.equal(gone.found, false);
  assert.equal(gone.reason, 'final action /delete/ not found on state pricing (/pricing): no control\'s name or click label matches; it lists "Sign up", "Publish", "Archive"');
  const off = measureFlow(g, { name: 'x', goal: { route: '^/pricing$' }, finalAction: 'archive' }, cfg());
  assert.equal(off.reason, 'final action /archive/ not found on state pricing (/pricing): button "Archive" is disabled');
});

test('flow finalAction prefers the goal state that carries it', () => {
  // home and menu both match route ^/$; only menu has Checkout.
  const g = graph();
  g.states.find((s) => s.id === 'menu')!.controls.push(ctl('Checkout'));
  const f = measureFlow(g, { name: 'checkout', goal: { route: '^/$' }, finalAction: 'checkout' }, cfg());
  assert.equal(f.found, true, f.reason ?? '');
  assert.deepEqual(f.states, ['home', 'menu']);
  assert.equal(f.steps, 2);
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
  const ok = (failures: number) => ({ status: 'ok' as const, skip: null, match: 'exact' as const, failures, needsReview: 0, error: null, checkedAt: 'x',
    nodes: failures ? [{ target: '.muted', html: '<p class="muted">x</p>', box: { x: 1, y: 2, width: 3, height: 4 }, fg: '#777777', bg: '#ffffff', ratio: 4.48, required: 4.5, apca: 71.1, fontSize: '12pt', fontWeight: '400' }] : [] });
  return {
    contrastVersion: 2, snapshotId: id, themes: ['light', 'dark'], rules: ['color-contrast'], startedAt: 'x', finishedAt: 'x',
    skipped: countSkipped({}), blockedRequests: 0,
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
  // The failure count is never shown without how many screens it covers (PANT-4396).
  assert.match(md, /- Coverage: light: 3 failing elements on 2 of 6 states \(4 not audited\); dark: 0 failing elements on 1 of 6 states \(5 not audited\)/);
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

test('contrast helpers: APCA, theme init script, skip counts', () => {
  assert.equal(apcaLc('#777777', '#ffffff'), 71.1);
  assert.equal(apcaLc(null, '#fff'), null);
  assert.equal(themeInitScript({ name: 'x' }), null);
  assert.match(themeInitScript({ name: 'dark', localStorage: { theme: 'flare' } })!, /"theme":"flare"/);
  // A state counts once per reason, however many themes skipped it; audited states count nowhere.
  const r = contrast();
  const skip = (k: 'no-entry-url' | 'robots') => ({ ...r.states.home.light, status: 'skipped' as const, skip: k, match: null, failures: 0, nodes: [] });
  const counts = countSkipped({ ...r.states, menu: { light: skip('no-entry-url'), dark: skip('no-entry-url') }, priv: { light: skip('robots'), dark: skip('no-entry-url') } });
  assert.deepEqual(counts, { 'no-entry-url': 2, 'off-origin': 0, 'excluded-route': 0, robots: 1, blocked: 0 });
  assert.deepEqual(countSkipped(r.states), { 'no-entry-url': 0, 'off-origin': 0, 'excluded-route': 0, robots: 0, blocked: 0 });
});

test('contrast coverage (PANT-4396): per theme, states audited ok out of every state of the snapshot', () => {
  const c = contrastCoverage(['home', 'pricing', 'menu', 'home'], contrast());
  assert.deepEqual(c, { states: 3, themes: { light: { audited: 2, failures: 3 }, dark: { audited: 1, failures: 0 } } });
  assert.equal(coverageIncomplete(c), true);
  assert.equal(coverageText(c), 'light: 3 failing elements on 2 of 3 states (1 not audited); dark: 0 failing elements on 1 of 3 states (2 not audited)');
  // A state the report has but the snapshot does not is not counted.
  const full = contrastCoverage(['home'], contrast());
  assert.deepEqual(full, { states: 1, themes: { light: { audited: 1, failures: 2 }, dark: { audited: 1, failures: 0 } } });
  assert.equal(coverageIncomplete(full), false);
  assert.equal(coverageText(full), 'light: 2 failing elements on 1 of 1 states; dark: 0 failing elements on 1 of 1 states');
  assert.equal(coverageText({ states: 4, themes: {} }), 'no theme audited');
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
