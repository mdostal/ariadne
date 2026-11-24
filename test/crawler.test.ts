import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildConfig, type CrawlConfig } from '../src/config.ts';
import { Crawler, crawl } from '../src/crawler.ts';
import { readGraphJson } from '../src/store.ts';
import type { Graph } from '../src/model.ts';
import { startFixture, type Fixture } from './fixtures/server.ts';

let fx: Fixture;
before(async () => { fx = await startFixture(); });
after(async () => { await fx.close(); });

function cfgFor(outDir: string, over: Record<string, unknown> = {}): CrawlConfig {
  return buildConfig({
    target: 'fixture',
    startUrl: fx.url,
    budget: { maxStates: 30, maxDepth: 4, timeLimitSec: 300, perRouteCap: 6, maxActionsPerState: 40, maxSelectOptions: 2 },
    politeness: { actionDelayMs: 250, settleTimeoutMs: 1500, navigationTimeoutMs: 10000, maxLoadAvg: 0, loadWaitSec: 1 },
    outDir,
    ...over,
  });
}

const quiet = () => {};
let full: Graph;

test('crawls states (pages, menus, dialogs, tabs, selects) and never presses risky controls', async () => {
  const out = mkdtempSync(join(tmpdir(), 'ariadne-crawl-'));
  fx.hits.length = 0;
  const { graph, runDir } = await crawl({ config: cfgFor(out), viewport: 'desktop', log: quiet });
  full = graph;
  assert.ok(graph.states.every((s) => !s.screenshot), 'screenshots are off by default');
  assert.equal(graph.snapshot.status, 'complete');
  assert.equal(graph.snapshot.appVersion, 'fixture-1');
  assert.equal(graph.snapshot.viewport.width, 1280);
  assert.ok(existsSync(join(runDir, 'graph.json')) && existsSync(join(runDir, 'graph.sqlite')));

  const routes = new Set(graph.states.map((s) => s.route));
  for (const r of ['/', '/pricing', '/about', '/about?from=menu']) assert.ok(routes.has(r), `route ${r} in ${[...routes]}`);
  assert.ok(graph.states.some((s) => s.dialogs.includes('Details')), 'dialog state');
  assert.ok(graph.states.some((s) => s.route === '/pricing' && s.selectedTabs.includes('Yearly')), 'tab state');
  assert.ok(graph.states.some((s) => s.route === '/' && s.controls.some((c) => c.name === 'Team' && c.visibility !== 'hidden')), 'menu-open state');
  assert.ok(graph.states.some((s) => s.route === '/about' && s.parent && graph.states.find((p) => p.id === s.parent)?.route === '/about'), 'select changes state');

  // Safety: none of these were ever requested.
  const paths = fx.hits.map((h) => h.path);
  for (const p of ['/deleted', '/signup-done', '/checkout']) assert.ok(!paths.includes(p), `${p} was requested`);
  assert.ok(fx.hits.every((h) => h.method === 'GET'), 'only GET requests reached the server');
  const blocked = graph.edges.filter((e) => !e.activated && e.risk);
  const blockedLabels = blocked.map((e) => e.label).join('\n');
  for (const n of ['Delete everything', 'Partner site', 'Get started', 'Checkout']) assert.match(blockedLabels, new RegExp(n));
  assert.ok(blocked.every((e) => e.to === null));

  // Placement and selectors are recorded.
  const home = graph.states.find((s) => s.route === '/' && s.depth === 0)!;
  const del = home.controls.find((c) => c.name === 'Delete everything')!;
  assert.equal(del.risk, 'destructive');
  assert.equal(del.selector.role, 'button');
  assert.ok(del.box.width > 0 && del.box.height > 0);
  assert.equal(home.controls.find((c) => c.name === 'Footer about')!.visibility, 'folded');
  assert.equal(home.controls.find((c) => c.name === 'Team')!.visibility, 'hidden');

  // States are deduped by signature, not URL: every id is unique and edges point at real states.
  const ids = new Set(graph.states.map((s) => s.id));
  assert.equal(ids.size, graph.states.length);
  for (const e of graph.edges) if (e.to) assert.ok(ids.has(e.to));
  assert.ok(!graph.states.some((s) => s.route === '/deleted'));
});

test('a phone crawl records the phone viewport', async () => {
  const out = mkdtempSync(join(tmpdir(), 'ariadne-crawl-'));
  const { graph, runDir } = await crawl({ config: cfgFor(out, { budget: { maxStates: 3 }, screenshots: true }), viewport: 'phone', log: quiet });
  assert.deepEqual([graph.snapshot.viewport.width, graph.snapshot.viewport.height], [390, 844]);
  // screenshots: true saves one JPEG per state, referenced from the state.
  for (const s of graph.states) {
    assert.equal(s.screenshot, `screenshots/${s.id}.jpg`);
    const jpg = readFileSync(join(runDir, s.screenshot!));
    assert.deepEqual([...jpg.subarray(0, 2)], [0xff, 0xd8]);
  }
  assert.equal(graph.states.length, 3);
  assert.equal(graph.snapshot.status, 'budget-exhausted');
  assert.ok(graph.edges.some((e) => e.note === 'budget:max-states'));
});

test('an interrupted crawl resumes from its checkpoint and reaches the same graph', async () => {
  const out = mkdtempSync(join(tmpdir(), 'ariadne-crawl-'));
  let explores = 0;
  const c1 = new Crawler({
    config: cfgFor(out), viewport: 'desktop',
    log: (m) => { if (m.startsWith('explore') && ++explores === 3) c1.requestStop(); },
  });
  const r1 = await c1.run();
  assert.equal(r1.graph.snapshot.status, 'interrupted');
  const cp = JSON.parse(readFileSync(join(r1.runDir, 'checkpoint.json'), 'utf8'));
  assert.ok(cp.queue.length > 0);
  const r2 = await crawl({ config: cfgFor(out), viewport: 'desktop', resumeDir: r1.runDir, log: quiet });
  assert.equal(r2.graph.snapshot.status, 'complete');
  assert.equal(r2.graph.snapshot.id, r1.graph.snapshot.id);
  assert.deepEqual(new Set(r2.graph.states.map((s) => s.id)), new Set(full.states.map((s) => s.id)));
  assert.deepEqual(readGraphJson(join(r2.runDir, 'graph.json')).states.length, r2.graph.states.length);
});

test('depth and per-route caps bound the crawl', async () => {
  const out = mkdtempSync(join(tmpdir(), 'ariadne-crawl-'));
  const { graph } = await crawl({ config: cfgFor(out, { budget: { maxDepth: 1, perRouteCap: 1 } }), viewport: 'desktop', log: quiet });
  assert.ok(graph.states.every((s) => s.depth <= 1));
  const perRoute = new Map<string, number>();
  for (const s of graph.states) perRoute.set(s.route, (perRoute.get(s.route) ?? 0) + 1);
  assert.ok([...perRoute.values()].every((n) => n <= 1));
  assert.ok(graph.edges.some((e) => e.note === 'budget:per-route'));
});

test('a page that asks "leave site?" (beforeunload) does not block later loads', async () => {
  const { createServer } = await import('node:http');
  const pages: Record<string, string> = {
    '/': `<h1>Start</h1><a href="/form">Form</a><a href="/other">Other</a>`,
    // After any click the page asks before unloading, like an unsaved setup form.
    '/form': `<h1>Form</h1><button onclick="window.onbeforeunload=(e)=>{e.preventDefault();e.returnValue='';};this.textContent='Edited'">Edit</button><a href="/">Home</a>`,
    '/other': `<h1>Other</h1><a href="/">Home</a>`,
  };
  const server = createServer((req, res) => {
    const html = pages[new URL(req.url ?? '/', 'http://x').pathname];
    res.writeHead(html ? 200 : 404, { 'content-type': 'text/html' }).end(`<!doctype html><title>t</title><body>${html ?? 'nf'}</body>`);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
  try {
    const out = mkdtempSync(join(tmpdir(), 'ariadne-leave-'));
    const { graph } = await crawl({ config: cfgFor(out, { startUrl: url, target: 'leave' }), viewport: 'desktop', log: quiet });
    const routes = new Set(graph.states.map((s) => s.route));
    for (const r of ['/', '/form', '/other']) assert.ok(routes.has(r), `route ${r} in ${[...routes]}`);
    assert.ok(graph.states.some((s) => s.route === '/form' && s.controls.some((c) => c.name === 'Edited')), 'edited form state');
    assert.equal(graph.snapshot.status, 'complete');
  } finally {
    server.close();
  }
});
