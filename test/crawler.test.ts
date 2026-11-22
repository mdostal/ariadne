import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildConfig, type CrawlConfig } from '../src/config.ts';
import { Crawler, crawl } from '../src/crawler.ts';
import { hashMeasureConfig, validateMeasureConfig, type MeasureConfig } from '../src/measure/config.ts';
import { matchablePageFromState, matches } from '../src/measure/matcher.ts';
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

/** A measure config for the v1 fixture, so the live goal hook runs during the crawl-safety crawl. */
const v1Measure = (): MeasureConfig => validateMeasureConfig({
  measureConfigVersion: 1,
  target: 'fixture',
  flows: [
    { id: 'details-dialog', name: 'Open details', to: { dialog: 'Details' } },
    { id: 'delete-control', name: 'Reach Delete', to: { control: { role: 'button', name: 'Delete everything' } } },
    { id: 'pricing', name: 'Pricing', to: { route: '/pricing' } },
    { id: 'checkout', name: 'Checkout', to: { route: '/checkout' } },
  ],
  presets: {},
  presetFor: { desktop: 'none', tablet: 'none', mobile: 'none', custom: 'none' },
  levelsK: 3,
});

test('crawls states (pages, menus, dialogs, tabs, selects) and never presses risky controls', async () => {
  const out = mkdtempSync(join(tmpdir(), 'ariadne-crawl-'));
  fx.hits.length = 0;
  // The live goal hook is on for this crawl (statematcher-flow-config): every safety assertion below
  // holds with it running.
  const measure = v1Measure();
  const crawler = new Crawler({ config: cfgFor(out, { measureConfig: measure }), viewport: 'desktop', log: quiet });
  const { graph, runDir } = await crawler.run();
  full = graph;
  assert.equal(graph.snapshot.measureConfigHash, hashMeasureConfig(measure));
  const hits = crawler.goalHits;
  const home0 = graph.states.find((s) => s.route === '/' && s.depth === 0)!;
  assert.equal(hits.get('delete-control'), home0.id, 'matched on the start state, never pressed');
  assert.ok(graph.states.find((s) => s.id === hits.get('details-dialog'))?.dialogs.includes('Details'));
  assert.equal(graph.states.find((s) => s.id === hits.get('pricing'))?.route, '/pricing');
  assert.equal(hits.has('checkout'), false, 'the risky checkout page is never reached');
  assert.equal(graph.snapshot.status, 'complete');
  assert.equal(graph.snapshot.appVersion, 'fixture-1');
  assert.deepEqual([graph.snapshot.viewport.width, graph.snapshot.viewport.height], [1440, 900]);
  assert.equal(graph.snapshot.schemaVersion, 2);
  assert.equal(graph.snapshot.viewport.class, 'desktop');
  // Schema v2: only a state at the depth cap (maxDepth 4 here) can be depth-capped.
  assert.ok(graph.states.every((s) => !s.depthCapped || s.depth >= 4), 'no state below the depth cap is depth-capped');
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

test('a phone crawl records the mobile preset (`phone` is its alias)', async () => {
  const out = mkdtempSync(join(tmpdir(), 'ariadne-crawl-'));
  const { graph } = await crawl({ config: cfgFor(out, { budget: { maxStates: 3 } }), viewport: 'phone', log: quiet });
  assert.deepEqual([graph.snapshot.viewport.width, graph.snapshot.viewport.height], [390, 844]);
  assert.equal(graph.snapshot.viewport.class, 'mobile');
  assert.equal(graph.snapshot.viewport.name, 'mobile');
  // No measure config: no hash (statematcher-flow-config).
  assert.equal(graph.snapshot.measureConfigHash, null);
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
  // Schema v2: the depth cap marks the states it stopped, and only those.
  assert.ok(graph.states.some((s) => s.depthCapped), 'the depth cap stopped at least one state');
  assert.ok(graph.states.every((s) => !s.depthCapped || (s.depth >= 1 && s.explored && s.actionsCapped === 0)));
  const perRoute = new Map<string, number>();
  for (const s of graph.states) perRoute.set(s.route, (perRoute.get(s.route) ?? 0) + 1);
  assert.ok([...perRoute.values()].every((n) => n <= 1));
  assert.ok(graph.edges.some((e) => e.note === 'budget:per-route'));
});

// ---------- statematcher-flow-config: the read-only live goal hook (C4) ----------

const WIZARD = (): string => `${fx.url}v2/campaigns/new/step-1`;

/** The wizard's three steps only: every other route is excluded (recorded as a blocked edge, never visited). */
function wizardCfg(outDir: string, measureConfig: MeasureConfig | null): CrawlConfig {
  return cfgFor(outDir, { startUrl: WIZARD(), excludeRoutes: ['^/(?!v2/campaigns/new/)'], measureConfig });
}

const wizardMeasure = (): MeasureConfig => validateMeasureConfig({
  measureConfigVersion: 1,
  target: 'fixture',
  flows: [
    // Glob route AND heading: only the final step.
    { id: 'publish-campaign', name: 'Publish a campaign', to: { route: '/v2/campaigns/new/step-*', heading: 'Review' } },
    // `control` matches a risky control that is mapped and never pressed.
    { id: 'publish-button', name: 'Reach Publish', to: { control: { role: 'button', name: 'Publish' } } },
    // A regex on the route: steps 2 and 3, so the first hit is step 2.
    { id: 'past-details', name: 'Past details', to: { route: { re: '^/v2/campaigns/new/step-[23]$' } } },
    // normalizeName folds digits: this title matches every step, so the first hit is the start state.
    { id: 'any-step-title', name: 'Any step', to: { title: 'Fixture /v2/campaigns/new/step-3' } },
    { id: 'never', name: 'Never', to: { heading: 'No such heading' } },
    // A joined flow is declared, never crawled: the hook ignores it.
    { id: 'joined', name: 'Joined', seam: 'role-switch', segments: [
      { role: 'signed-out', config: 'a.json', to: { heading: 'Review' } },
      { role: 'admin', config: 'b.json', to: { heading: 'Review' } },
    ] },
  ],
  presets: {},
  presetFor: { desktop: 'none', tablet: 'none', mobile: 'none', custom: 'none' },
  levelsK: 3,
});

test('the live hook records the first state matching each flow `to`, sets measureConfigHash, and changes nothing else', async () => {
  const plainOut = mkdtempSync(join(tmpdir(), 'ariadne-crawl-'));
  const plain = await crawl({ config: wizardCfg(plainOut, null), viewport: 'desktop', log: quiet });
  assert.equal(plain.graph.snapshot.measureConfigHash, null);

  const out = mkdtempSync(join(tmpdir(), 'ariadne-crawl-'));
  const config = wizardMeasure();
  fx.hits.length = 0;
  const crawler = new Crawler({ config: wizardCfg(out, config), viewport: 'desktop', log: quiet });
  const { graph } = await crawler.run();
  assert.equal(graph.snapshot.status, 'complete');

  const byRoute = (r: string): string => graph.states.find((s) => s.route === r && s.dialogs.length === 0)!.id;
  const [s1, s2, s3] = [1, 2, 3].map((n) => byRoute(`/v2/campaigns/new/step-${n}`));
  assert.deepEqual(Object.fromEntries(crawler.goalHits), {
    'publish-campaign': s3, 'publish-button': s3, 'past-details': s2, 'any-step-title': s1,
  });
  assert.equal(graph.snapshot.measureConfigHash, hashMeasureConfig(config));
  assert.match(graph.snapshot.measureConfigHash ?? '', /^[0-9a-f]{64}$/);

  // Order unchanged: the same states, discovered in the same order, with the same edges.
  assert.deepEqual(graph.states.map((s) => s.id), plain.graph.states.map((s) => s.id));
  const edges = (g: Graph): string[] => g.edges.map((e) => `${e.from}|${e.to}|${e.label}|${e.activated}|${e.note}`);
  assert.deepEqual(edges(graph), edges(plain.graph));
  // The measure config is part of configHash, by content.
  assert.notEqual(graph.snapshot.configHash, plain.graph.snapshot.configHash);

  // Live and stored evaluation agree: the first stored state matching each flow is its goal hit.
  for (const f of config.flows) {
    if (!('to' in f)) continue;
    const first = graph.states.find((s) => matches(f.to, matchablePageFromState(s)));
    assert.equal(crawler.goalHits.get(f.id), first?.id, f.id);
  }

  // Crawl safety with the hook on: Publish is mapped as a blocked edge and never pressed; only GETs.
  const publish = graph.edges.filter((e) => /Publish/.test(e.label));
  assert.ok(publish.length > 0 && publish.every((e) => !e.activated && e.risk === 'destructive' && e.to === null), 'Publish is an activated:false edge');
  assert.ok(!fx.hits.some((h) => h.path === '/v2/api/publish'), 'Publish was never requested');
  assert.ok(fx.hits.every((h) => h.method === 'GET'), 'only GET requests reached the server');
  assert.ok(graph.states.every((s) => s.route.startsWith('/v2/campaigns/new/')), 'no excluded route was visited');
});

test('a resumed crawl rebuilds the goal hits; measureConfigHash and configHash keep their first-run values, with a warning when it changed', async () => {
  const out = mkdtempSync(join(tmpdir(), 'ariadne-crawl-'));
  const config = wizardMeasure();
  let explores = 0;
  const c1 = new Crawler({
    config: wizardCfg(out, config), viewport: 'desktop',
    log: (m) => { if (m.startsWith('explore') && ++explores === 2) c1.requestStop(); },
  });
  const r1 = await c1.run();
  assert.equal(r1.graph.snapshot.status, 'interrupted');
  const first = { measure: r1.graph.snapshot.measureConfigHash, config: r1.graph.snapshot.configHash };
  assert.equal(first.measure, hashMeasureConfig(config));
  // Resume with the same flows but another levelsK: the measure config changed.
  const changed = validateMeasureConfig({ ...config, levelsK: 4 });
  const logs: string[] = [];
  const c2 = new Crawler({ config: wizardCfg(out, changed), viewport: 'desktop', resumeDir: r1.runDir, log: (m) => logs.push(m) });
  const r2 = await c2.run();
  assert.equal(r2.graph.snapshot.status, 'complete');
  assert.equal(r2.graph.snapshot.measureConfigHash, first.measure, 'measureConfigHash keeps its first-run value');
  assert.equal(r2.graph.snapshot.configHash, first.config, 'configHash keeps its first-run value too');
  assert.ok(logs.some((m) => /^warning: the measure config changed since snapshot .* \(measureConfigHash [0-9a-f]{12} -> [0-9a-f]{12}\)/.test(m)), logs.join('\n'));
  for (const [id, state] of c1.goalHits) assert.equal(c2.goalHits.get(id), state, `${id} keeps its first hit`);
  assert.deepEqual([...c2.goalHits.keys()].sort(), ['any-step-title', 'past-details', 'publish-button', 'publish-campaign']);
});

test('a resume under the unchanged measure config logs no warning', async () => {
  const out = mkdtempSync(join(tmpdir(), 'ariadne-crawl-'));
  const config = wizardMeasure();
  let explores = 0;
  const c1 = new Crawler({
    config: wizardCfg(out, config), viewport: 'desktop',
    log: (m) => { if (m.startsWith('explore') && ++explores === 1) c1.requestStop(); },
  });
  const r1 = await c1.run();
  const logs: string[] = [];
  const r2 = await new Crawler({ config: wizardCfg(out, config), viewport: 'desktop', resumeDir: r1.runDir, log: (m) => logs.push(m) }).run();
  assert.equal(r2.graph.snapshot.status, 'complete');
  assert.ok(!logs.some((m) => m.startsWith('warning: the measure config changed')), logs.join('\n'));
});
