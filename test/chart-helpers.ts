// Small synthetic graphs for the chart tests (no browser, no crawl). Schema v2 literals: every v2
// field is present, null where nothing was collected.
import { viewportClassFor } from '../src/config.ts';
import { SCHEMA_VERSION, type Control, type Edge, type Graph, type State } from '../src/model.ts';

export function ctl(over: Partial<Control> = {}): Control {
  return {
    key: `button|${over.name ?? 'Open'}|0`, role: 'button', name: 'Open', tag: 'button',
    selector: { kind: 'css', value: 'button' } as unknown as Control['selector'],
    box: { x: 0, y: 0, width: 10, height: 10 }, visibility: 'visible', disabled: false, inDialog: false,
    href: null, risk: null, riskReason: null, required: null, groupId: null, landmark: null, navLandmark: null, ...over,
  };
}

export function state(id: string, over: Partial<State> = {}): State {
  return {
    id, url: `https://app.test${over.route ?? '/'}`, route: '/', title: id, headings: [id], dialogs: [], selectedTabs: [],
    depth: 0, entryUrl: null, parent: null, via: null, textLength: 0, pageHeight: 800, controls: [],
    discoveredAt: '2026-11-24T00:00:00Z', explored: true, actionsCapped: 0,
    depthCapped: false, screenshot: null, landmarks: null, stepMarkers: null, styles: null, contrastSamples: null, audits: null,
    ...over,
  };
}

export function edge(from: string, to: string | null, over: Partial<Edge> = {}): Edge {
  return {
    from, to, action: { type: 'click', controlKey: null, value: null }, label: `${from}->${to ?? 'x'}`,
    activated: to !== null, risk: null, targetUrl: null, note: null, ...over,
  };
}

export function graph(states: State[], edges: Edge[], id = 'snap-1', viewport = { name: 'desktop', width: 1280, height: 800 }): Graph {
  return {
    snapshot: {
      id, schemaVersion: SCHEMA_VERSION, target: 'demo', startUrl: 'https://app.test/', appVersion: null, role: 'signed-out',
      viewport: { ...viewport, class: viewportClassFor(viewport.name) },
      crawlSet: null, mode: 'bounded', theme: 'default', configHash: 'c'.repeat(64), measureConfigHash: null, exemplar: null, robots: null,
      startedAt: '2026-11-24T00:00:00Z', finishedAt: null, status: 'complete', stopReason: null, ariadneVersion: '0.1.0',
      budget: {}, stats: {} as Graph['snapshot']['stats'],
    },
    states,
    edges,
  };
}

/** Home -> help/a -> help/b (dead end), home -> heavy settings, a blocked "Delete" on settings. */
export function demoGraph(id = 'snap-1', viewport?: { name: string; width: number; height: number }): Graph {
  const many = Array.from({ length: 120 }, (_, i) => ctl({ key: `button|b${i}|0`, name: `b${i}` }));
  return graph(
    [
      state('home', { route: '/', headings: ['Home'] }),
      state('helpa', { route: '/help/a', headings: ['Help'], depth: 1 }),
      state('helpb', { route: '/help/b?x=1', headings: ['Help'], depth: 2 }),
      state('settings', { route: '/settings', headings: ['Settings'], depth: 1, controls: many }),
    ],
    [
      edge('home', 'helpa'),
      edge('home', 'helpa', { label: 'Help (footer)' }),
      edge('helpa', 'helpb'),
      edge('helpb', 'helpb'),
      edge('home', 'settings'),
      edge('settings', 'home'),
      edge('settings', null, { label: 'Delete account', risk: 'destructive' as Edge['risk'], activated: false }),
    ],
    id,
    viewport,
  );
}
