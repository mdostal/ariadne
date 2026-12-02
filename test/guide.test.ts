import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildConfig, ConfigError } from '../src/config.ts';
import { listGoals, matchGoals, pickSnapshot, placement, playwrightLocator, resolveFrom, route, routeText, words } from '../src/guide.ts';
import { ctl, guideConfig, guideGraph } from './guide-helpers.ts';

const g = guideGraph();
const cfg = guideConfig();

test('configured goal by alias: shortest route with selectors, placement and states', () => {
  const a = route(g, { goal: 'Who works here' }, cfg);
  assert.equal(a.found, true);
  assert.equal(a.goal.matched?.kind, 'goal');
  assert.equal(a.goal.matched?.name, 'meet the team');
  assert.equal(a.goal.matched?.score, 1);
  assert.deepEqual(a.path, ['home', 'menu', 'team']);
  assert.equal(a.steps.length, 2);
  const [s1, s2] = a.steps;
  assert.equal(s1.action, 'click');
  assert.equal(s1.control?.name, 'Open menu');
  assert.deepEqual(s1.control?.selector, { role: 'button', name: 'Open menu', nth: 0, testId: null, css: '#open-menu' });
  assert.equal(s1.control?.playwright, "getByRole('button', { name: 'Open menu', exact: true })");
  assert.equal(s1.control?.placement, 'middle center');
  assert.equal(s1.instruction, 'Click “Open menu” button (middle center)');
  assert.equal(s1.from.stateId, 'home');
  assert.equal(s1.to?.stateId, 'menu');
  assert.equal(s2.control?.role, 'menuitem');
  assert.equal(s2.to?.route, '/about?from=menu');
  assert.ok(a.steps.every((s) => s.agentMayActivate && !s.final && !s.risk));
  assert.equal(a.snapshot.viewport, 'desktop');
});

test('a key flow with a finishing action ends on the never-pressed control, which agents must not press', () => {
  const a = route(g, { goal: 'buy a plan' }, cfg);
  assert.equal(a.found, true);
  assert.equal(a.goal.matched?.kind, 'flow');
  assert.equal(a.steps.length, 2);
  const last = a.steps[1];
  assert.equal(last.final, true);
  assert.equal(last.control?.name, 'Checkout');
  assert.equal(last.risk, 'destructive');
  assert.equal(last.agentMayActivate, false);
  assert.equal(last.to, null);
  assert.match(routeText(a), /2\. Click “Checkout” link .* yours to press/);
});

test('free text matches screens by heading, title and tab, and controls by name', () => {
  const yearly = route(g, { goal: 'how do I see yearly pricing?' }, cfg);
  assert.equal(yearly.found, true);
  assert.equal(yearly.goal.matched?.kind, 'screen');
  assert.deepEqual(yearly.path, ['home', 'pricing', 'yearly']);
  assert.equal(yearly.steps[1].control?.role, 'tab');

  const details = route(g, { goal: 'open the details' }, cfg);
  assert.deepEqual(details.path, ['home', 'dlg']);

  // "Checkout" has no known target state, so it matches as a control and finishes the route.
  const checkout = route(g, { goal: 'checkout' }, cfg);
  assert.equal(checkout.goal.matched?.kind, 'control');
  assert.equal(checkout.steps.at(-1)?.final, true);
  assert.equal(checkout.steps.at(-1)?.agentMayActivate, false);
});

test('select steps carry the option value; typed text is never exposed', () => {
  const a = route(g, { goal: 'eu terms' }, cfg);
  assert.equal(a.found, true);
  const sel = a.steps.find((s) => s.action === 'select')!;
  assert.equal(sel.value, 'eu');
  assert.equal(sel.instruction, 'Choose “eu” in “Region” menu (top left)');
});

test('from: state id, URL or path (base state of the route), unknown, or missing', () => {
  assert.deepEqual(resolveFrom(g, 'yearly', cfg.signature), { stateId: 'yearly', how: 'id', input: 'yearly' });
  assert.equal(resolveFrom(g, 'https://app.test/pricing?utm_source=x', cfg.signature).stateId, 'pricing');
  assert.equal(resolveFrom(g, '/', cfg.signature).stateId, 'home', 'base state, not the menu or dialog');
  assert.equal(resolveFrom(g, '/about', cfg.signature).stateId, 'about');
  assert.equal(resolveFrom(g, '/nope', cfg.signature).how, 'unknown');
  assert.equal(resolveFrom(g, '', cfg.signature).how, 'start');

  const fromAbout = route(g, { goal: 'buy a plan', from: 'https://app.test/about' }, cfg);
  assert.deepEqual(fromAbout.path, ['about', 'pricing']);
  assert.equal(fromAbout.from.how, 'route');
});

test('already there, no match, unreachable', () => {
  const here = route(g, { goal: 'pricing', from: '/pricing' }, cfg);
  assert.equal(here.found, true);
  assert.equal(here.steps.length, 0);
  assert.match(routeText(here), /already there/);

  const none = route(g, { goal: 'quantum flux capacitor' }, cfg);
  assert.equal(none.found, false);
  assert.equal(none.reason, 'no goal matches');

  // From the team page there is no recorded way back to the menu-only team route... but the
  // goal "Details" dialog is only reachable from home, and team has no edges at all.
  const stuck = route(g, { goal: 'details', from: 'team' }, cfg);
  assert.equal(stuck.found, false);
  assert.match(stuck.reason!, /not reachable/);
  assert.match(routeText(stuck), /can't find a way/);
});

test('performed edges win ties over inferred ones', () => {
  const g2 = guideGraph();
  // A second, inferred edge home -> pricing listed first.
  g2.edges.unshift({ from: 'home', to: 'pricing', action: { type: 'click', controlKey: 'link|Pricing|0', value: null }, label: 'click link "Pricing"', activated: false, risk: null, targetUrl: null, note: 'inferred-from-href' });
  const a = route(g2, { goal: 'buy a plan' }, cfg);
  assert.equal(a.steps[0].inferred, false);
});

test('matching: stop words dropped, plurals stemmed, aliases exact, goals listed', () => {
  assert.deepEqual(words('How do I see my plans?', new Set(cfg.guide.stopWords)), ['plan']);
  const ranked = matchGoals(g, 'team page', cfg);
  assert.equal(ranked[0].name, 'meet the team');
  assert.equal(ranked[0].score, 1);
  assert.deepEqual(listGoals(cfg).map((x) => [x.name, x.kind]), [['meet the team', 'goal'], ['buy a plan', 'flow']]);
  // A configured goal shadows a flow of the same name.
  const both = guideConfig({ guide: { goals: [{ name: 'Buy a plan', goal: { route: '^/about$' } }] } });
  assert.deepEqual(listGoals(both).map((x) => x.kind), ['goal']);
});

test('placement: thirds of the viewport, below the fold, dialogs, hidden', () => {
  const vp = { width: 1280, height: 800 };
  assert.equal(placement(ctl('link', 'x', { box: { x: 1200, y: 10, width: 40, height: 20 } }), vp), 'top right');
  assert.equal(placement(ctl('link', 'x', { box: { x: 10, y: 2410, width: 40, height: 20 }, visibility: 'folded' }), vp), 'top left, below the fold');
  assert.equal(placement(ctl('button', 'x', { box: { x: 600, y: 700, width: 40, height: 20 }, inDialog: true }), vp, 'Details'), 'bottom center, in the “Details” dialog');
  assert.equal(placement(ctl('button', 'x', { visibility: 'hidden' }), vp), 'hidden until something opens it');
});

test('playwright locator: quotes escaped, nth only when needed, test id when unnamed', () => {
  assert.equal(playwrightLocator(ctl('button', "Bob's \\ plan")), "getByRole('button', { name: 'Bob\\'s \\\\ plan', exact: true })");
  const second = ctl('button', 'Like');
  second.selector.nth = 2;
  assert.equal(playwrightLocator(second), "getByRole('button', { name: 'Like', exact: true }).nth(2)");
  const unnamed = ctl('button', '');
  unnamed.selector.testId = 'close-x';
  assert.equal(playwrightLocator(unnamed), "getByTestId('close-x')");
});

test('pickSnapshot by role and viewport; desktop by default', () => {
  const d = guideGraph();
  const p = guideGraph();
  p.snapshot.viewport = { name: 'phone', width: 390, height: 844, class: 'mobile' };
  const t = guideGraph();
  t.snapshot.role = 'trial';
  assert.equal(pickSnapshot([p, d, t]), d);
  assert.equal(pickSnapshot([p, d, t], null, 'phone'), p);
  assert.equal(pickSnapshot([p, d, t], 'trial'), t);
  assert.equal(pickSnapshot([p, d], 'admin'), null);
  assert.equal(pickSnapshot([]), null);
});

test('config validation for guide goals', () => {
  assert.throws(() => buildConfig({ target: 'x', startUrl: 'https://x.test/', guide: { goals: [{ name: 'a' }] } }), ConfigError);
  assert.throws(() => buildConfig({ target: 'x', startUrl: 'https://x.test/', guide: { goals: [{ name: 'a', finalAction: '(' }] } }), /invalid regex/);
  assert.throws(() => buildConfig({ target: 'x', startUrl: 'https://x.test/', guide: { minScore: 2 } }), /minScore/);
});
