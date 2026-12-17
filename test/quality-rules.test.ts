// Story check-stored-rules: one test per stored-data rule of `ariadne check`, its hit and its stated
// exclusion, on small invented sample graphs (built from test/helpers.ts sampleGraph). Spec:
// .pHive/epics/ui-quality-passes/specs/check-stored-rules.feature, feature "The stored-data rules".
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Box, Control, Edge, Graph, Landmark, State } from '../src/model.ts';
import {
  innerScrollerControls, measureFacts, runRules, unionArea, type CheckId, type RuleFinding, type RuleOutput,
} from '../src/quality/rules.ts';
import { sampleGraph } from './helpers.ts';

let seq = 0;
function ctl(over: Partial<Control> = {}): Control {
  const role = over.role ?? 'button';
  const name = over.name ?? `c${seq++}`;
  return {
    key: `${role}|${name}|0`, role, name, tag: role === 'link' ? 'a' : 'button',
    selector: { role, name, nth: 0, testId: null, css: 'button' },
    box: { x: 100, y: 100, width: 80, height: 48 }, visibility: 'visible', disabled: false, inDialog: false,
    href: null, risk: null, riskReason: null, required: null, groupId: null, landmark: null, navLandmark: null,
    ...over,
  };
}

const box = (x: number, y: number, width: number, height: number): Box => ({ x, y, width, height });
const lm = (role: Landmark['role'], b: Box): Landmark => ({ role, name: null, box: b });
/** A main landmark below a thin banner: passes chrome-share. */
const MAIN = [lm('banner', box(0, 0, 1440, 60)), lm('main', box(0, 60, 1440, 2000))];

function st(id: string, over: Partial<State> = {}): State {
  const base = sampleGraph().states[0];
  return {
    ...base, id, route: '/', title: 'Home', headings: ['Welcome'], controls: [], landmarks: MAIN,
    explored: false, actionsCapped: 0, depthCapped: false, ...over,
  };
}

function graph(states: State[], viewport = { name: 'desktop', width: 1440, height: 900 }, edges: Edge[] = []): Graph {
  const g = sampleGraph();
  return { snapshot: { ...g.snapshot, viewport: { ...viewport, class: viewport.width <= 720 ? 'mobile' : 'desktop' } }, states, edges };
}

const PHONE = { name: 'mobile', width: 390, height: 844 };
const check = (g: Graph): RuleOutput => runRules(g, measureFacts(g, null));
const of = (out: RuleOutput, c: CheckId): RuleFinding[] => out.findings.filter((f) => f.check === c);

// ---------- page overflow ----------

test('page-overflow: a document wider than the viewport by more than 1 px is a decisive major finding', () => {
  const shot = (width: number) => ({ path: 'screens/a.webp', kind: 'full-page' as const, format: 'webp' as const, width, height: 2000, scrollX: 0, scrollY: 0 });
  const out = check(graph([
    st('a', { route: '/docs/content', screenshot: shot(444) }),
    st('b', { route: '/ok', screenshot: shot(391) }),
  ], PHONE));
  const f = of(out, 'page-overflow');
  assert.equal(f.length, 1);
  assert.equal(f[0].state, 'a');
  assert.equal(f[0].class, 'decisive');
  assert.equal(f[0].severity, 'major');
  assert.equal(f[0].evidence, 'document 444 px wide on a 390 px viewport');
  assert.deepEqual(f[0].boxes, [box(390, 0, 54, 2000)]);
});

test('page-overflow: a non-HTML document laid out at 980 px is excluded, not a finding; no screenshot is undecided', () => {
  const shot = { path: 'screens/a.webp', kind: 'full-page' as const, format: 'webp' as const, width: 980, height: 3000, scrollX: 0, scrollY: 0 };
  const routes = ['/docs.md', '/llms-full.txt', '/a.json', '/b.xml', '/c.csv', '/d.yaml', '/e.yml', '/f.PDF', '/help/x.md?lang=en'];
  const out = check(graph([...routes.map((route, i) => st(`s${i}`, { route, screenshot: shot })), st('none', { screenshot: null })], PHONE));
  assert.equal(of(out, 'page-overflow').length, 0);
  assert.deepEqual(out.excluded.filter((e) => e.check === 'page-overflow').map((e) => e.reason), routes.map(() => 'non-html-document'));
  assert.deepEqual(out.undecided['page-overflow'], { screenshot: 1 });
});

// ---------- target size ----------

test('target-size: under 24 px both ways is major; checkboxes and radios are undecided (label); one dimension is undecided (inline)', () => {
  const out = check(graph([st('a', {
    controls: [
      ctl({ name: 'Edit', box: box(10, 10, 23, 20) }),
      ctl({ name: 'Hide panel', box: box(40, 10, 22, 22) }),
      ctl({ role: 'checkbox', name: 'Read scope', box: box(10, 40, 13, 13) }),
      ctl({ role: 'radio', name: 'Every brand', box: box(10, 60, 13, 13) }),
      ctl({ role: 'link', name: 'View all', box: box(10, 80, 59, 16) }),
      ctl({ role: 'link', name: 'Narrow', box: box(10, 100, 16, 40) }),
    ],
  })]));
  const f = of(out, 'target-size');
  assert.deepEqual(f.map((x) => [x.severity, x.evidence]), [
    ['major', 'button "Edit" 23x20 px, under 24 px both ways'],
    ['major', 'button "Hide panel" 22x22 px, under 24 px both ways'],
  ]);
  assert.ok(f.every((x) => x.class === 'decisive'));
  assert.deepEqual(out.undecided['target-size'], { label: 2, inline: 2 });
});

test('target-size: hidden, disabled and 2x2 visually-hidden controls are not judged', () => {
  const out = check(graph([st('a', {
    controls: [
      ctl({ box: box(10, 10, 10, 10), visibility: 'hidden' }),
      ctl({ box: box(10, 10, 10, 10), disabled: true }),
      ctl({ box: box(0, 0, 1, 1) }),
      ctl({ box: box(0, 0, 2, 2) }),
    ],
  })]));
  assert.equal(of(out, 'target-size').length, 0);
  assert.equal(out.undecided['target-size'], undefined);
});

test('target-size: on a member 720 px wide or less, under 44 px in either dimension is minor; not on desktop', () => {
  const controls = (): Control[] => [ctl({ name: 'Menu', box: box(10, 10, 30, 30) }), ctl({ name: 'Big', box: box(10, 50, 44, 44) }), ctl({ name: 'Wide', box: box(10, 100, 200, 40) })];
  const phone = of(check(graph([st('a', { controls: controls() })], PHONE)), 'target-size');
  assert.deepEqual(phone.map((x) => [x.severity, x.evidence]), [
    ['minor', 'button "Menu" 30x30 px, under the 44 px touch target'],
    ['minor', 'button "Wide" 200x40 px, under the 44 px touch target'],
  ]);
  assert.equal(of(check(graph([st('a', { controls: controls() })], { name: 'w720', width: 720, height: 900 })), 'target-size').length, 2);
  assert.equal(of(check(graph([st('a', { controls: controls() })], { name: 'w721', width: 721, height: 900 })), 'target-size').length, 0);
  assert.equal(of(check(graph([st('a', { controls: controls() })])), 'target-size').length, 0);
});

// ---------- chrome share ----------

test('chrome-share: main starting below 0.40 of the viewport height is a decisive major finding with both figures', () => {
  const out = check(graph([st('a', { landmarks: [lm('banner', box(0, 0, 1440, 450)), lm('main', box(0, 450, 1440, 2000))] })]));
  const f = of(out, 'chrome-share');
  assert.equal(f.length, 1);
  assert.equal(f[0].class, 'decisive');
  assert.equal(f[0].severity, 'major');
  assert.equal(f[0].evidence, 'main starts at 0.50 of the viewport height; banner and navigation cover 0.50 of the first screen (limit 0.40)');
});

test('chrome-share: the union of banner and navigation over 0.40 of the first screen is a finding; overlapping boxes count once', () => {
  const sidebar = lm('navigation', box(0, 0, 640, 900)); // 0.44 of 1440x900
  const hit = check(graph([st('a', { landmarks: [sidebar, lm('main', box(640, 0, 800, 2000))] })]));
  assert.equal(of(hit, 'chrome-share').length, 1);
  // Two landmarks over the same 0.30 of the screen: the union is 0.30 (a sum would be 0.60).
  const same = box(0, 0, 1440, 270);
  const miss = check(graph([st('a', { landmarks: [lm('banner', same), lm('navigation', same), lm('main', box(0, 270, 1440, 2000))] })]));
  assert.equal(of(miss, 'chrome-share').length, 0);
  assert.equal(unionArea([box(0, 0, 10, 10), box(5, 5, 10, 10), box(-50, -50, 10, 10)], 100, 100), 175);
});

test('chrome-share: with no main landmark the judge confirms (chrome-no-main) and missing-main is an info finding', () => {
  const out = check(graph([st('a', { landmarks: [lm('banner', box(0, 0, 1440, 60))] })]));
  assert.equal(of(out, 'chrome-share').length, 0);
  const flag = of(out, 'chrome-no-main');
  assert.equal(flag.length, 1);
  assert.equal(flag[0].class, 'judge-confirms');
  const mm = of(out, 'missing-main');
  assert.deepEqual(mm.map((x) => [x.class, x.severity]), [['decisive', 'info']]);
});

test('landmarks not collected (an older crawler): chrome-share, missing-main and nav-drift are undecided (landmarks)', () => {
  const out = check(graph([st('a', { landmarks: null }), st('b', { landmarks: null })]));
  assert.equal(of(out, 'chrome-share').length + of(out, 'chrome-no-main').length + of(out, 'missing-main').length + of(out, 'nav-drift').length, 0);
  assert.deepEqual(out.undecided['chrome-share'], { landmarks: 2 });
  assert.deepEqual(out.undecided['missing-main'], { landmarks: 2 });
  assert.deepEqual(out.undecided['nav-drift'], { landmarks: 2 });
});

// ---------- names ----------

test('unnamed-control: a rendered, enabled control with a blank name is a decisive major finding naming its role and box', () => {
  const out = check(graph([st('a', {
    controls: [
      ctl({ key: 'button||0', name: '  ', box: box(10, 20, 40, 40) }),
      ctl({ key: 'button||1', name: '', disabled: true }),
      ctl({ key: 'button||2', name: '', visibility: 'hidden' }),
      ctl({ name: 'Named' }),
    ],
  })]));
  const f = of(out, 'unnamed-control');
  assert.equal(f.length, 1);
  assert.deepEqual([f[0].class, f[0].severity, f[0].evidence], ['decisive', 'major', 'button with no accessible name, 40x40 px at 10,20']);
  assert.deepEqual(f[0].controls, ['button||0']);
});

test('ambiguous-link: equal names (trimmed, case-folded) to different paths give one finding per name; same path or mailto do not', () => {
  const link = (name: string, href: string, n: number) => ctl({ key: `link|${name}|${n}`, role: 'link', name, href, box: box(10, 30 * n, 80, 30) });
  const out = check(graph([st('a', {
    controls: [
      link('Help', 'https://x.test/help', 0), link('help ', 'https://x.test/support?from=nav#top', 1),
      link('Docs', 'https://x.test/docs?a=1', 2), link('Docs', 'https://x.test/docs#x', 3),
      link('Write us', 'mailto:a@x.test', 4), link('Write us', 'mailto:b@x.test', 5),
    ],
  })]));
  const f = of(out, 'ambiguous-link');
  assert.equal(f.length, 1);
  assert.deepEqual([f[0].class, f[0].severity], ['decisive', 'minor']);
  assert.equal(f[0].evidence, '2 links named "Help" lead to 2 places: /help, /support');
  assert.ok(!f[0].evidence.includes('?'));
});

// ---------- headings ----------

test('missing-h1: no stored heading is an info finding; stored headings carry no level, so they are undecided (heading-level)', () => {
  const out = check(graph([st('a', { headings: [] }), st('b', { headings: ['Welcome', 'Pricing'] })]));
  const f = of(out, 'missing-h1');
  assert.deepEqual(f.map((x) => [x.state, x.class, x.severity]), [['a', 'decisive', 'info']]);
  assert.deepEqual(out.undecided['missing-h1'], { 'heading-level': 1 });
});

// ---------- navigation drift ----------

test('nav-drift: states whose navigation set differs from the most common one get a finding; no navigation landmark is not compared', () => {
  const NAV = [lm('navigation', box(0, 0, 1440, 60)), lm('main', box(0, 60, 1440, 2000))];
  const nav = (...names: string[]): Control[] => names.map((name, i) => ctl({ role: 'link', name, navLandmark: 0, box: box(100 * i, 10, 90, 40) }));
  const out = check(graph([
    st('a', { landmarks: NAV, controls: nav('Home', 'Docs') }),
    st('b', { landmarks: NAV, controls: nav('Docs', 'Home') }),
    st('c', { landmarks: NAV, controls: nav('Home', 'Docs') }),
    st('d', { landmarks: NAV, controls: nav('Home', 'Blog') }),
    st('e', { landmarks: MAIN, controls: [ctl({ name: 'Other' })] }),
  ]));
  const f = of(out, 'nav-drift');
  assert.equal(f.length, 1);
  assert.deepEqual([f[0].state, f[0].class, f[0].severity], ['d', 'decisive', 'minor']);
  assert.equal(f[0].evidence, 'navigation differs from the most common set (3 of 4 states): added "Blog"; missing "Docs"');
  assert.deepEqual(f[0].controls, ['link|Blog|0']);
  assert.deepEqual(f[0].boxes, [box(0, 0, 1440, 60)]);
});

// ---------- error and empty pages ----------

test('error-page and empty-state: title or stored heading, whole words, are judge-confirms flags', () => {
  const out = check(graph([
    st('a', { title: 'Page not found | App' }),
    st('b', { headings: ['Something went wrong'] }),
    st('c', { headings: ['Search', 'No results'] }),
    st('d', { title: 'Errors and terrors', headings: ['Forbiddenness', 'Notfound'] }),
    st('e', { title: '404' }),
  ]));
  assert.deepEqual(of(out, 'error-page').map((x) => [x.state, x.class, x.evidence]), [
    ['a', 'judge-confirms', 'title matches "page not found"'],
    ['b', 'judge-confirms', 'heading matches "something went wrong"'],
    ['e', 'judge-confirms', 'title matches "404"'],
  ]);
  assert.deepEqual(of(out, 'empty-state').map((x) => [x.state, x.evidence]), [['c', 'heading matches "no results"']]);
});

// ---------- overlap ----------

test('overlap: two rendered controls overlapping by 20% or more of the smaller box are a judge-confirms flag naming the pair', () => {
  const a = ctl({ name: 'A', box: box(0, 0, 100, 100) });
  const b = ctl({ name: 'B', box: box(70, 0, 100, 100) }); // 30%
  const out = check(graph([st('s', { controls: [a, b] })]));
  const f = of(out, 'overlap');
  assert.equal(f.length, 1);
  assert.deepEqual([f[0].class, f[0].evidence], ['judge-confirms', 'button "A" and button "B" overlap by 30% of the smaller box']);
  assert.deepEqual(f[0].controls, [a.key, b.key]);
});

test('overlap: under 20%, nested (0.5 px tolerance), both in navigation, or off-canvas: no flag; off-canvas pairs are listed as excluded', () => {
  const pairs: [Control, Control][] = [
    [ctl({ box: box(0, 0, 100, 100) }), ctl({ box: box(90, 0, 100, 100) })], // 10%
    [ctl({ box: box(0, 0, 100, 100) }), ctl({ box: box(10, 10, 90.4, 50) })], // nested: 0.4 px past the right edge, within 0.5 px
    [ctl({ navLandmark: 0, box: box(0, 0, 100, 100) }), ctl({ navLandmark: 0, box: box(50, 0, 100, 100) })],
    [ctl({ navLandmark: 0, box: box(-300, 0, 280, 50) }), ctl({ box: box(-250, 20, 100, 50) })], // drawer off the left edge
    [ctl({ box: box(1440, 0, 100, 50) }), ctl({ box: box(1450, 0, 100, 50) })], // slide off the right edge
  ];
  const out = check(graph(pairs.map(([p, q], i) => st(`s${i}`, { controls: [p, q] }))));
  assert.equal(of(out, 'overlap').length, 0);
  assert.deepEqual(out.excluded.filter((e) => e.check === 'overlap'), [
    { state: 's3', check: 'overlap', reason: 'off-canvas' },
    { state: 's4', check: 'overlap', reason: 'off-canvas' },
  ]);
});

// ---------- edge overflow ----------

test('edge-overflow: a content control past the right or left edge is a judge-confirms flag; a navigation control is not', () => {
  const out = check(graph([st('s', {
    controls: [
      ctl({ name: 'Cut', box: box(1400, 100, 100, 40) }),
      ctl({ name: 'Left', box: box(-20, 300, 100, 40) }),
      ctl({ name: 'Edge', box: box(1340, 500, 101, 40) }), // 1 px past: within the tolerance
      ctl({ name: 'Drawer', navLandmark: 0, box: box(1500, 0, 100, 40) }),
    ],
  })]));
  assert.deepEqual(of(out, 'edge-overflow').map((x) => [x.class, x.evidence]), [
    ['judge-confirms', 'button "Cut" runs past the right edge (x 1400 to 1500 on a 1440 px viewport)'],
    ['judge-confirms', 'button "Left" runs past the left edge (x -20 to 80 on a 1440 px viewport)'],
  ]);
});

test('edge-overflow: a row of three or more controls with the same top and height at an equal step is an inner scroller, excluded', () => {
  // A carousel: x = 1176, 1368, 1560, 1752 (a step of 192 px), tops within 2 px.
  const row = [1176, 1368, 1560, 1752].map((x, i) => ctl({ role: 'link', name: `Card ${i}`, box: box(x, 400 + (i % 2), 180, 120) }));
  const out = check(graph([st('s', { controls: [...row, ctl({ name: 'Alone', box: box(1400, 900, 100, 40) })] })]));
  assert.deepEqual(of(out, 'edge-overflow').map((x) => x.evidence), ['button "Alone" runs past the right edge (x 1400 to 1500 on a 1440 px viewport)']);
  assert.deepEqual(out.excluded.filter((e) => e.check === 'edge-overflow').map((e) => e.reason), ['inner-scroller', 'inner-scroller', 'inner-scroller']);
  // Unequal steps or different tops are not a row.
  const uneven = [0, 192, 500].map((x) => ctl({ box: box(x, 0, 100, 40) }));
  assert.equal(innerScrollerControls(uneven).size, 0);
  const tops = [0, 192, 384].map((x, i) => ctl({ box: box(x, i * 10, 100, 40) }));
  assert.equal(innerScrollerControls(tops).size, 0);
  const two = [0, 192].map((x) => ctl({ box: box(x, 0, 100, 40) }));
  assert.equal(innerScrollerControls(two).size, 0);
});

// ---------- measure findings ----------

test('dead-end: a complete-coverage state with no exit is a minor decisive finding; a state not complete is undecided (coverage)', () => {
  const edge: Edge = { from: 'a', to: 'b', action: { type: 'click', controlKey: 'x', value: null }, label: 'click x', activated: true, risk: null, targetUrl: null, note: null };
  const out = check(graph([st('a', { explored: true }), st('b', { explored: true }), st('c', { explored: false })], undefined, [edge]));
  assert.deepEqual(of(out, 'dead-end').map((x) => [x.state, x.class, x.severity]), [['b', 'decisive', 'minor']]);
  assert.deepEqual(out.undecided['dead-end'], { coverage: 1 });
});

test('heavy-screen: a heavy screen of the digest is an info finding; measures.json is used when given', () => {
  const many = Array.from({ length: 120 }, (_, i) => ctl({ name: `Item ${i}`, box: box(0, 50 * i, 200, 48) }));
  const g = graph([st('a', { controls: many }), st('b')]);
  const lib = of(check(g), 'heavy-screen');
  assert.equal(lib.length, 1);
  assert.equal(lib[0].state, 'a');
  assert.match(lib[0].evidence, /^heavy screen \(digest-defaults\): .*controls 120 >= 100/);
  const fromFile = runRules(g, measureFacts(g, { screens: [{ stateId: 'b', heavy: true, heavyReasons: ['words 2000 >= 1500'] }] as never }));
  assert.deepEqual(of(fromFile, 'heavy-screen').map((x) => [x.state, x.severity, x.evidence]), [['b', 'info', 'heavy screen (measures.json): words 2000 >= 1500']]);
});
