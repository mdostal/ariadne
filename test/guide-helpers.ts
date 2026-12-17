// A small hand-built snapshot for guide tests: home, an open menu, pricing (with a yearly tab and a
// mapped-but-never-pressed Checkout), about (with a region select), and a dialog.
import { buildConfig, type CrawlConfig } from '../src/config.ts';
import { SCHEMA_VERSION, type Control, type Edge, type Graph, type State } from '../src/model.ts';

export function ctl(role: string, name: string, over: Partial<Control> = {}): Control {
  return {
    key: `${role}|${name}|0`, role, name, tag: role === 'link' ? 'a' : 'button',
    selector: { role, name, nth: 0, testId: null, css: `#${name.toLowerCase().replace(/\W+/g, '-')}` },
    box: { x: 20, y: 20, width: 80, height: 30 }, visibility: 'visible', disabled: false, inDialog: false, href: null, risk: null, riskReason: null,
    required: null, groupId: null, landmark: null, navLandmark: null,
    ...over,
  };
}

function st(id: string, route: string, over: Partial<State> = {}): State {
  return {
    id, url: `https://app.test${route}`, route, title: `App ${route}`, headings: [], dialogs: [], selectedTabs: [], depth: 1,
    entryUrl: `https://app.test${route}`, parent: null, via: null, textLength: 0, pageHeight: 800, controls: [], discoveredAt: '', explored: true, actionsCapped: 0,
    depthCapped: false, screenshot: null, landmarks: null, stepMarkers: null, styles: null, contrastSamples: null, audits: null,
    ...over,
  };
}

const nav = [ctl('link', 'Home', { box: { x: 20, y: 10, width: 60, height: 20 } }), ctl('link', 'Pricing', { box: { x: 1100, y: 10, width: 60, height: 20 } }), ctl('link', 'About', { box: { x: 1180, y: 10, width: 60, height: 20 } })];

export function guideGraph(): Graph {
  const states: State[] = [
    st('home', '/', { depth: 0, title: 'App home', headings: ['Welcome'], controls: [...nav, ctl('button', 'Open menu', { box: { x: 600, y: 300, width: 100, height: 30 } }), ctl('button', 'Show details'), ctl('link', 'Footer about', { box: { x: 20, y: 2400, width: 80, height: 20 }, visibility: 'folded' })] }),
    st('menu', '/', { headings: ['Welcome'], controls: [...nav, ctl('button', 'Open menu'), ctl('menuitem', 'Team', { box: { x: 600, y: 340, width: 100, height: 30 } })], entryUrl: null, parent: 'home' }),
    st('dlg', '/', { headings: ['Welcome'], dialogs: ['Details'], controls: [ctl('button', 'Close', { inDialog: true })], entryUrl: null }),
    st('pricing', '/pricing', { title: 'Plans', headings: ['Pricing'], controls: [...nav, ctl('tab', 'Monthly'), ctl('tab', 'Yearly'), ctl('link', 'Checkout', { risk: 'destructive', riskReason: 'name matches /checkout/' })], selectedTabs: ['Monthly'] }),
    st('yearly', '/pricing', { title: 'Plans', headings: ['Pricing'], selectedTabs: ['Yearly'], controls: [...nav, ctl('tab', 'Monthly'), ctl('tab', 'Yearly')], entryUrl: null, depth: 2 }),
    st('about', '/about', { title: 'About us', headings: ['About'], controls: [...nav, ctl('combobox', 'Region')] }),
    st('team', '/about?from=menu', { title: 'About us', headings: ['About', 'Our team'], controls: [...nav], depth: 2 }),
    st('eu', '/about', { title: 'About us', headings: ['About'], controls: [...nav, ctl('combobox', 'Region'), ctl('link', 'eu terms')], entryUrl: null, depth: 2 }),
  ];
  const click = (from: string, to: string | null, role: string, name: string, over: Partial<Edge> = {}): Edge => ({
    from, to, action: { type: 'click', controlKey: `${role}|${name}|0`, value: null }, label: `click ${role} "${name}"`, activated: true, risk: null, targetUrl: null, note: null, ...over,
  });
  const edges: Edge[] = [
    click('home', 'pricing', 'link', 'Pricing'),
    click('home', 'about', 'link', 'About'),
    click('home', 'menu', 'button', 'Open menu'),
    click('home', 'dlg', 'button', 'Show details'),
    click('menu', 'team', 'menuitem', 'Team'),
    click('dlg', 'home', 'button', 'Close'),
    click('pricing', 'yearly', 'tab', 'Yearly'),
    click('pricing', 'home', 'link', 'Home', { activated: false, note: 'inferred-from-href' }),
    click('pricing', null, 'link', 'Checkout', { activated: false, risk: 'destructive', note: 'name matches /checkout/' }),
    { from: 'about', to: 'eu', action: { type: 'select', controlKey: 'combobox|Region|0', value: 'eu' }, label: 'select "eu" in combobox "Region"', activated: true, risk: null, targetUrl: null, note: null },
    click('about', 'pricing', 'link', 'Pricing'),
  ];
  return {
    snapshot: {
      id: 'app-signed-out-desktop-20261124T000000Z', schemaVersion: SCHEMA_VERSION, target: 'app', startUrl: 'https://app.test/', appVersion: 'v1', role: 'signed-out',
      viewport: { name: 'desktop', width: 1280, height: 800, class: 'desktop' },
      crawlSet: null, mode: 'bounded', theme: 'default', configHash: 'c'.repeat(64), measureConfigHash: null, exemplar: null, robots: null,
      startedAt: '', finishedAt: '2026-11-24T00:00:00Z', status: 'complete', stopReason: null,
      ariadneVersion: '0.1.0', budget: {}, stats: { actionsPerformed: 0, actionsFailed: 0, replays: 0, unreachableStates: 0, blockedRequests: 0, nearDuplicateMerges: 0, budgetSkips: 0, elapsedSec: 0, screenshotSec: 0, auditSec: null, styleSec: null, checkpointSec: 0 },
    },
    states,
    edges,
  };
}

export function guideConfig(over: Record<string, unknown> = {}): CrawlConfig {
  return buildConfig({
    target: 'app',
    startUrl: 'https://app.test/',
    measure: { flows: [{ name: 'buy a plan', description: 'Pricing, then Checkout (never pressed).', goal: { route: '^/pricing$' }, finalAction: 'checkout' }] },
    guide: { goals: [{ name: 'meet the team', aliases: ['who works here', 'team page'], goal: { heading: 'our team' } }] },
    ...over,
  });
}
