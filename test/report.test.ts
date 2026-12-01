import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildConfig } from '../src/config.ts';
import type { FlowMeasures, MeasuresReport, ScreenMeasures } from '../src/measure.ts';
import { buildReport, epicFor, reportHtml, reportMarkdown } from '../src/report.ts';

const epics = [
  { id: 'NAV', name: 'Navigation', routes: ['^/home$', '^/schedule'] },
  { id: 'ADS', name: 'Ads', routes: ['^/ads'] },
];

function screen(stateId: string, route: string, score: number, over: Partial<ScreenMeasures> = {}): ScreenMeasures {
  return {
    stateId, route, title: route, dialogs: [], controls: 10, controlsAboveFold: 5, controlsHidden: 0, words: 100,
    wordsEstimated: false, sections: 2, fields: 0, requiredFields: 0, optionalFields: 0, depth: 1, modals: 0,
    modalsOpen: 0, modalsReachable: 0, linksOut: 0, contrast: {}, contrastFailures: null, score, terms: [],
    heavy: score >= 55, heavyReasons: score >= 55 ? [`score ${score}`] : [], deadEnd: false, ...over,
  };
}

function flow(name: string, states: string[], over: Partial<FlowMeasures> = {}): FlowMeasures {
  const path = states.slice(1).map((to, i) => ({ from: states[i], to, label: `go ${to}`, type: 'click' as const, activated: true }));
  return {
    name, description: null, found: true, reason: null, path, states, steps: path.length, clicks: path.length,
    typingFields: 0, screens: states.length, branches: 0, deadEnds: 0, deadEndStates: [], long: false, longReasons: [],
    variant: 'shortest', cost: path.length, heaviest: null, epic: null, observedMedianSteps: null, ...over,
  };
}

function run(role: string, screens: ScreenMeasures[], flows: FlowMeasures[]): MeasuresReport {
  return {
    measuresVersion: 2, snapshotId: `snap-${role}`, target: 't', role, viewport: 'desktop', contrastThemes: [],
    config: buildConfig({ target: 't', startUrl: 'https://x.test/' }).measure, screens, flows, deadEnds: [],
  };
}

const heavyAds = { stateId: 'a', route: '/ads', title: '/ads', score: 80 };
const trial = run('trial', [screen('h', '/home', 30), screen('a', '/ads', 80), screen('l', '/ads/leads', 40), screen('x', '/other', 70)], [
  flow('find a lead', ['h', 'a', 'l'], {
    epic: 'ADS', heaviest: heavyAds,
    typical: flow('find a lead', ['h', 's', 'a', 'l'], { variant: 'typical', cost: 3.5, heaviest: heavyAds }),
  }),
  flow('approve a week', ['h'], { found: false, reason: 'no state matches goal', path: [], states: [], steps: 0, epic: 'NAV' }),
]);
const paid = run('paid', [screen('h2', '/home', 35), screen('a2', '/ads', 60)], [
  flow('find a lead', ['h2', 'a2'], { epic: 'ADS', heaviest: { ...heavyAds, stateId: 'a2', score: 60 } }),
  flow('approve a week', ['h2'], { epic: 'NAV', observedMedianSteps: 7 }),
]);

test('epicFor matches the first epic whose route pattern fits', () => {
  assert.equal(epicFor('/ads/leads', epics), 'ADS');
  assert.equal(epicFor('/home', epics), 'NAV');
  assert.equal(epicFor('/studio', epics), null);
});

test('report ranks flows (worst run, unreachable first) and screens (score boosted by main flows)', () => {
  const m = buildReport([{ label: 'trial', measures: trial }, { label: 'paid', measures: paid }], { title: 'T', epics, generatedAt: 'now' });
  // approve a week is found in paid (0 steps) but its trial cell is "not reached"; it is still found overall.
  assert.deepEqual(m.flows.map((f) => f.name), ['find a lead', 'approve a week']);
  const lead = m.flows[0];
  // Worst run: trial typical 3 steps + heaviest 80/20 = 7.
  assert.equal(lead.priority, 7);
  assert.equal(lead.cells[0].shortest, 2);
  assert.equal(lead.cells[0].typical, 3);
  assert.equal(lead.cells[0].typicalCost, 3.5);
  assert.equal(lead.cells[1].typical, null);
  assert.equal(m.flows[1].cells[0].found, false);
  assert.equal(m.flows[1].cells[1].observed, 7);
  // /ads: max score 80, on 1 flow -> 80 * 1.25 = 100; /other 70 on no flow stays 70; /home 35 on 2 flows -> 52.5.
  assert.deepEqual(m.screens.slice(0, 3).map((s) => [s.route, s.priority]), [['/ads', 100], ['/other', 70], ['/home', 52.5]]);
  const ads = m.screens[0];
  assert.deepEqual(ads.runs, [{ label: 'trial', score: 80 }, { label: 'paid', score: 60 }]);
  assert.equal(ads.epic, 'ADS');
  assert.deepEqual(m.epics.find((e) => e.id === 'ADS')!.screens.map((s) => s.route), ['/ads', '/ads/leads']);
  assert.deepEqual(m.epics.find((e) => e.id === 'NAV')!.flows.map((f) => f.name), ['approve a week']);
});

test('a flow no run reaches ranks first', () => {
  const r = run('trial', [screen('h', '/home', 10)], [
    flow('easy', ['h', 'h']),
    flow('missing', [], { found: false, reason: 'no state matches goal', path: [], steps: 0 }),
  ]);
  const m = buildReport([{ label: 'trial', measures: r }], { title: 'T', epics: [] });
  assert.deepEqual(m.flows.map((f) => [f.name, f.found]), [['missing', false], ['easy', true]]);
});

test('html is self-contained and escapes text; markdown carries the same ranking', () => {
  const evil = run('trial', [screen('h', '/home', 10, { title: '<script>x</script>' })], [flow('a <b> flow', ['h', 'h'])]);
  const m = buildReport([{ label: 'trial', measures: evil }], { title: 'T & co', epics, notes: ['paid run blocked'] });
  const html = reportHtml(m);
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(html.includes('T &amp; co'));
  assert.ok(!/<(link|img|iframe)\b|src=/.test(html), 'no external resources');
  assert.ok(html.includes('paid run blocked'));
  const md = reportMarkdown(m);
  assert.match(md, /^# T & co/);
  assert.match(md, /\| 1 \| a <b> flow \|/);
  assert.match(md, /not yet/);
  assert.match(md, /### ADS · Ads\n\nNo flows.\n\nNo screens./, 'empty epic sections say so instead of printing empty tables');
});

test('config: epic ids are unique and flows must name a configured epic', () => {
  assert.throws(
    () => buildConfig({ target: 't', startUrl: 'https://x.test/', measure: { epics: [{ id: 'A', name: 'a', routes: [] }, { id: 'A', name: 'b', routes: [] }] } }),
    /ids must be present and unique/,
  );
  assert.throws(
    () => buildConfig({ target: 't', startUrl: 'https://x.test/', measure: { epics: [{ id: 'A', name: 'a', routes: ['('] }], flows: [{ name: 'f', goal: { route: 'x' }, epic: 'B' }] } }),
    /epic B is not in measure\.epics[\s\S]*invalid regex: \(/,
  );
});
