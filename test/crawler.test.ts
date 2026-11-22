import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildConfig, ConfigError, configHash, loadConfig, type CrawlConfig } from '../src/config.ts';
import { Crawler, crawl, type CrawlOptions } from '../src/crawler.ts';
import { parsePriorityFlag, type CheckpointV2, type FrontierEntry } from '../src/crawl/frontier.ts';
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

// ---------- priority-frontier (C8, D10) ----------

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const GOLDEN = JSON.parse(readFileSync(join(REPO, 'test/fixtures/golden/bfs-order.json'), 'utf8')) as { discovery: string[]; explore: string[] };

interface Recorded {
  graph: Graph; runDir: string; logs: string[];
  /** State ids in the order they were explored. */
  explore: string[];
  /** frontier.entries of checkpoint.json as each explore began (the checkpoint written just before it). */
  frontiers: FrontierEntry[][];
}

/** Runs one crawl, recording the explore order and the frontier on disk at each explore. */
async function recordCrawl(config: CrawlConfig, over: Partial<CrawlOptions> & { stopAfterExplores?: number; onLog?: (m: string, rec: Recorded) => void } = {}): Promise<Recorded> {
  const rec: Recorded = { graph: undefined as unknown as Graph, runDir: over.resumeDir ?? '', logs: [], explore: [], frontiers: [] };
  const c: Crawler = new Crawler({
    config, viewport: 'desktop', ...over,
    onRunDir: (_id, dir) => { rec.runDir = dir; },
    log: (m) => {
      rec.logs.push(m);
      over.onLog?.(m, rec);
      const x = /^explore (\S+) /.exec(m);
      if (!x) return;
      rec.explore.push(x[1]);
      rec.frontiers.push((JSON.parse(readFileSync(join(rec.runDir, 'checkpoint.json'), 'utf8')) as CheckpointV2).frontier.entries);
      if (over.stopAfterExplores === rec.explore.length) c.requestStop();
    },
  });
  rec.graph = (await c.run()).graph;
  return rec;
}

/** The graph without timestamps and run statistics: states (minus discoveredAt) and edges. */
const timeless = (g: Graph): unknown => ({
  states: g.states.map(({ discoveredAt: _d, ...s }) => s),
  edges: g.edges,
});

let plain: Recorded;

test('bounded with no priorities and no flows reproduces the BFS golden (discovery and explore order)', async () => {
  const out = mkdtempSync(join(tmpdir(), 'ariadne-crawl-'));
  plain = await recordCrawl(cfgFor(out));
  assert.equal(plain.graph.snapshot.status, 'complete');
  assert.deepEqual(plain.graph.states.map((s) => s.id), GOLDEN.discovery);
  assert.deepEqual(plain.explore, GOLDEN.explore);
  // Every entry was pure seq: priority 0, every part 0.
  for (const fr of plain.frontiers) assert.ok(fr.every((e) => e.priority === 0 && Object.values(e.parts).every((v) => v === 0)), JSON.stringify(fr));
});

test('checkpoint.json is CheckpointV2: checkpointVersion first, configHash = configHash(cfg), and checkpointSec measured', () => {
  const file = join(plain.runDir, 'checkpoint.json');
  const text = readFileSync(file, 'utf8');
  // ui-crawl-sets-list sniffs the first 64 bytes for exactly this (src/read/sets.ts).
  assert.match(text.slice(0, 64), /^\s*\{\s*"checkpointVersion"\s*:\s*2\s*[,}]/);
  const cp = JSON.parse(text) as CheckpointV2;
  assert.equal(Object.keys(cp)[0], 'checkpointVersion');
  assert.deepEqual(Object.keys(cp), ['checkpointVersion', 'graph', 'sigParts', 'frontier', 'mode', 'phase', 'configHash', 'overlayHash', 'chunk', 'totals', 'walkthroughs']);
  assert.equal(cp.checkpointVersion, 2);
  assert.deepEqual(Object.keys(cp.frontier), ['entries', 'nextSeq', 'seenRouteTemplates']);
  assert.deepEqual(cp.frontier.entries, [], 'a complete crawl leaves nothing queued');
  assert.equal(cp.frontier.nextSeq, plain.graph.states.length, 'one seq per discovered state');
  assert.deepEqual(cp.frontier.seenRouteTemplates, [...new Set(plain.graph.states.map((s) => s.route))], 'first-seen order');
  assert.deepEqual([cp.mode, cp.phase, cp.overlayHash, cp.walkthroughs], ['bounded', null, null, null]);
  assert.equal(typeof cp.chunk.completed, 'number');
  assert.deepEqual([cp.chunk.index, cp.chunk.completed, cp.chunk.usage.newStates], [0, 0, plain.graph.states.length]);
  assert.ok(!Number.isNaN(Date.parse(cp.chunk.startedAt)) && cp.chunk.usage.timeSec > 0);
  assert.deepEqual(cp.totals, { states: plain.graph.states.length, timeSec: cp.graph.snapshot.stats.elapsedSec });
  const cfg = cfgFor(join(plain.runDir, '..'));
  assert.equal(cp.configHash, configHash(cfg));
  assert.equal(cp.graph.snapshot.configHash, configHash(cfg));
  assert.equal(plain.graph.snapshot.configHash, configHash(cfg));
  // checkpointSec counts every write: graph.json has the last one, checkpoint.json is one write behind.
  const final = readGraphJson(join(plain.runDir, 'graph.json')).snapshot.stats.checkpointSec;
  assert.ok(cp.graph.snapshot.stats.checkpointSec > 0 && final > cp.graph.snapshot.stats.checkpointSec, `${cp.graph.snapshot.stats.checkpointSec} -> ${final}`);
});

test('an interrupted crawl resumes from its checkpoint into the same graph and explore order as an uninterrupted one', async () => {
  const out = mkdtempSync(join(tmpdir(), 'ariadne-crawl-'));
  const r1 = await recordCrawl(cfgFor(out), { stopAfterExplores: 3 });
  assert.equal(r1.graph.snapshot.status, 'interrupted');
  const cp = JSON.parse(readFileSync(join(r1.runDir, 'checkpoint.json'), 'utf8')) as CheckpointV2;
  assert.equal(cp.checkpointVersion, 2);
  assert.ok(cp.frontier.entries.length > 0);
  assert.equal(cp.frontier.entries[0].stateId, r1.explore[2], 'the interrupted state is still at the head');
  assert.equal(cp.frontier.nextSeq, r1.graph.states.length);
  assert.ok(cp.frontier.seenRouteTemplates.length > 0);
  const r2 = await recordCrawl(cfgFor(out), { resumeDir: r1.runDir });
  assert.equal(r2.graph.snapshot.status, 'complete');
  assert.equal(r2.graph.snapshot.id, r1.graph.snapshot.id);
  // The 3rd explore was cut short before its first action: the resume explores it again, first.
  assert.deepEqual([...r1.explore.slice(0, 2), ...r2.explore], plain.explore);
  assert.deepEqual(timeless(r2.graph), timeless(plain.graph));
  assert.deepEqual(readGraphJson(join(r2.runDir, 'graph.json')).states.length, r2.graph.states.length);
  assert.ok(!r2.logs.some((m) => m.startsWith('warning: config changed since checkpoint')), 'same config: no warning');
});

/** A temp config dir holding fixture.json and fixture.priorities.json (a negative route rule and a feature rule). */
function priorityConfigDir(out: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'ariadne-prio-cfg-'));
  writeFileSync(join(dir, 'fixture.json'), JSON.stringify({
    target: 'fixture', startUrl: fx.url, outDir: out,
    budget: { maxStates: 30, maxDepth: 4, timeLimitSec: 300, perRouteCap: 6, maxActionsPerState: 40, maxSelectOptions: 2 },
    politeness: { actionDelayMs: 250, settleTimeoutMs: 1500, navigationTimeoutMs: 10000, maxLoadAvg: 0, loadWaitSec: 1 },
  }));
  writeFileSync(join(dir, 'fixture.priorities.json'), JSON.stringify({
    prioritiesVersion: 1, target: 'fixture',
    rules: [{ match: { route: '/pricing*' }, weight: -5 }, { match: { feature: 'billing' }, weight: 50 }],
  }));
  return dir;
}

/** What `crawl --config <dir>/fixture.json --priority '/about*=10'` resolves to. */
function priorityCfg(dir: string): CrawlConfig {
  const cfg = loadConfig(join(dir, 'fixture.json'));
  cfg.priorityRules = [...cfg.priorityRules, parsePriorityFlag('/about*=10')];
  return cfg;
}

/** Explore index of each state. */
const exploreIndex = (r: Recorded): Map<string, number> => new Map(r.explore.map((id, i) => [id, i]));

let prio: Recorded;

test('--priority \'/about*=10\' and a negative priorities-file rule reorder the frontier; feature rules score 0; crawl safety holds', async () => {
  const out = mkdtempSync(join(tmpdir(), 'ariadne-crawl-'));
  const dir = priorityConfigDir(out);
  const cfg = priorityCfg(dir);
  assert.deepEqual(cfg.priorityRules.map((r) => r.weight), [-5, 50, 10], 'file rules, then the flag');
  fx.hits.length = 0;
  prio = await recordCrawl(cfg);
  const g = prio.graph;
  assert.equal(g.snapshot.status, 'complete');
  assert.equal(g.snapshot.configHash, configHash(cfg));
  assert.notEqual(g.snapshot.configHash, plain.graph.snapshot.configHash, 'priority rules are part of configHash');
  assert.deepEqual(new Set(g.states.map((s) => s.id)), new Set(plain.graph.states.map((s) => s.id)), 'the same states, in another order');
  assert.notDeepEqual(prio.explore, plain.explore);

  const route = new Map(g.states.map((s) => [s.id, s.route]));
  const at = exploreIndex(prio);
  const isAbout = (id: string): boolean => /^\/about/.test(route.get(id)!);
  const isPricing = (id: string): boolean => /^\/pricing/.test(route.get(id)!);
  assert.ok(g.states.some((s) => isAbout(s.id)) && g.states.some((s) => isPricing(s.id)));
  let sawAbout = false;
  let sawPricing = false;
  prio.frontiers.forEach((entries, i) => {
    // The explored state is the head of the frontier as it stood.
    assert.equal(entries[0]?.stateId, prio.explore[i]);
    for (const e of entries) {
      // Feature rules contribute 0: user is exactly the route rules' sum.
      assert.equal(e.parts.user, isAbout(e.stateId) ? 10 : isPricing(e.stateId) ? -5 : 0, e.stateId);
      assert.deepEqual([e.parts.goal, e.parts.novelty, e.parts.depthPenalty], [0, 0, 0], 'bounded: only user is live');
      assert.equal(e.priority, e.parts.user);
      if (isAbout(e.stateId)) sawAbout = true;
      if (isPricing(e.stateId)) sawPricing = true;
    }
    // Queued at the same time: every /about entry explores before every lower-priority one, and
    // every zero-priority entry before every /pricing one.
    for (const a of entries) {
      for (const b of entries) {
        if (isAbout(a.stateId) && a.priority > b.priority) assert.ok(at.get(a.stateId)! < at.get(b.stateId)!, `${a.stateId} before ${b.stateId}`);
        if (isPricing(b.stateId) && a.priority === 0) assert.ok(at.get(a.stateId)! < at.get(b.stateId)!, `${a.stateId} before /pricing ${b.stateId}`);
      }
    }
  });
  assert.ok(sawAbout && sawPricing, 'both rules met queued entries');

  // Crawl safety: the frontier only reorders; risky controls stay unpressed and only GETs reach the app.
  const paths = fx.hits.map((h) => h.path);
  for (const p of ['/deleted', '/signup-done', '/checkout']) assert.ok(!paths.includes(p), `${p} was requested`);
  assert.ok(fx.hits.every((h) => h.method === 'GET'), 'only GET requests reached the server');
  const blocked = g.edges.filter((e) => !e.activated && e.risk);
  for (const n of ['Delete everything', 'Partner site', 'Get started', 'Checkout']) assert.match(blocked.map((e) => e.label).join('\n'), new RegExp(n));
  assert.ok(blocked.every((e) => e.to === null));
});

interface CliRun { code: number | null; out: string }

function runCli(args: string[], env: Record<string, string> = {}): Promise<CliRun> {
  const e: NodeJS.ProcessEnv = { ...process.env, ARIADNE_LOCK: join(mkdtempSync(join(tmpdir(), 'ariadne-lock-')), 'crawl.lock'), ...env };
  delete e.NODE_TEST_CONTEXT;
  delete e.ARIADNE_RUNS;
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/cli.ts', ...args], { cwd: REPO, env: e });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  return new Promise((r) => child.on('close', (code) => r({ code, out })));
}

test('two identical crawls (the CLI with --priority, and in process) give the same discovery and explore order', async () => {
  const out = mkdtempSync(join(tmpdir(), 'ariadne-crawl-'));
  const dir = priorityConfigDir(out);
  const r = await runCli(['crawl', '--config', join(dir, 'fixture.json'), '--viewport', 'desktop', '--priority', '/about*=10']);
  assert.equal(r.code, 0, r.out);
  const explore = [...r.out.matchAll(/^explore (\S+) /gm)].map((m) => m[1]);
  const runs = readdirSync(out).filter((d) => d !== 'sets');
  assert.equal(runs.length, 1, runs.join(','));
  const g = readGraphJson(join(out, runs[0], 'graph.json'));
  assert.equal(g.snapshot.status, 'complete');
  assert.deepEqual(g.states.map((s) => s.id), prio.graph.states.map((s) => s.id), 'discovery order');
  assert.deepEqual(explore, prio.explore, 'explore order');
  assert.equal(g.snapshot.configHash, prio.graph.snapshot.configHash, 'the flag resolves to the same config');
});

test('a v1 checkpoint is refused on --resume: non-zero exit, the message, and nothing written', async () => {
  const out = mkdtempSync(join(tmpdir(), 'ariadne-crawl-'));
  const v2 = JSON.parse(readFileSync(join(plain.runDir, 'checkpoint.json'), 'utf8')) as CheckpointV2;
  const runDir = join(out, v2.graph.snapshot.id);
  mkdirSync(runDir);
  const v1 = JSON.stringify({ graph: { ...v2.graph, snapshot: { ...v2.graph.snapshot, status: 'interrupted' } }, queue: [v2.graph.states[1].id], sigParts: v2.sigParts });
  writeFileSync(join(runDir, 'checkpoint.json'), v1);
  const cfgFile = join(mkdtempSync(join(tmpdir(), 'ariadne-v1-cfg-')), 'fixture.json');
  writeFileSync(cfgFile, JSON.stringify({ target: 'fixture', startUrl: fx.url, outDir: out, politeness: { actionDelayMs: 250, maxLoadAvg: 0 } }));
  fx.hits.length = 0;
  const r = await runCli(['crawl', '--config', cfgFile, '--resume', runDir]);
  assert.notEqual(r.code, 0, r.out);
  assert.match(r.out, /checkpoint v1 is not resumable; re-crawl/);
  assert.deepEqual(readdirSync(out), [v2.graph.snapshot.id], 'no set and no other run directory');
  assert.deepEqual(readdirSync(runDir), ['checkpoint.json']);
  assert.equal(readFileSync(join(runDir, 'checkpoint.json'), 'utf8'), v1, 'the checkpoint is unchanged');
  assert.equal(fx.hits.length, 0, 'no request');
  // The crawler itself refuses it too, before a browser starts.
  await assert.rejects(crawl({ config: cfgFor(out), viewport: 'desktop', resumeDir: runDir, log: quiet }),
    (e: unknown) => e instanceof ConfigError && e.message.startsWith('checkpoint v1 is not resumable; re-crawl'));
  assert.equal(fx.hits.length, 0);
  assert.equal(readFileSync(join(runDir, 'checkpoint.json'), 'utf8'), v1);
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
  // The checkpoint records the config of the session that wrote it (so the next chunk does not warn again).
  assert.equal((JSON.parse(readFileSync(join(r2.runDir, 'checkpoint.json'), 'utf8')) as CheckpointV2).configHash, configHash(wizardCfg(out, changed)), 'the checkpoint has the new hash');
  assert.notEqual(configHash(wizardCfg(out, changed)), first.config);
  // The measure config is part of configHash: the crawler warns that the config changed and continues.
  assert.ok(logs.some((m) => /^warning: config changed since checkpoint \(configHash [0-9a-f]{12} -> [0-9a-f]{12}\)/.test(m)), logs.join('\n'));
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

// ---------- priority-frontier fix round: resume hashes and an interrupted head ----------

test('a changed config warns once: the checkpoint records each session\'s configHash, the snapshot keeps its first-run one', async () => {
  const out = mkdtempSync(join(tmpdir(), 'ariadne-crawl-'));
  const a = wizardCfg(out, null);
  const b = (): CrawlConfig => ({ ...wizardCfg(out, null), priorityRules: [{ match: { route: '/nowhere' }, weight: 1 }] });
  const cpOf = (dir: string): CheckpointV2 => JSON.parse(readFileSync(join(dir, 'checkpoint.json'), 'utf8')) as CheckpointV2;
  const warned = (r: Recorded): string[] => r.logs.filter((m) => m.startsWith('warning: config changed since checkpoint'));

  const r1 = await recordCrawl(a, { stopAfterExplores: 1 });
  assert.equal(r1.graph.snapshot.status, 'interrupted');
  assert.equal(cpOf(r1.runDir).configHash, configHash(a));
  assert.equal(r1.graph.snapshot.configHash, configHash(a));

  // The first later session under the changed config warns, once, and records the new hash.
  const r2 = await recordCrawl(b(), { resumeDir: r1.runDir, stopAfterExplores: 2 });
  assert.equal(r2.graph.snapshot.status, 'interrupted');
  assert.equal(warned(r2).length, 1, r2.logs.join('\n'));
  assert.match(warned(r2)[0], new RegExp(`configHash ${configHash(a).slice(0, 12)} -> ${configHash(b()).slice(0, 12)}`));
  assert.equal(cpOf(r1.runDir).configHash, configHash(b()));
  assert.equal(r2.graph.snapshot.configHash, configHash(a), 'the snapshot keeps its first-run hash');

  // The next session under the same changed config is quiet.
  const r3 = await recordCrawl(b(), { resumeDir: r1.runDir });
  assert.equal(r3.graph.snapshot.status, 'complete');
  assert.deepEqual(warned(r3), [], r3.logs.join('\n'));
  assert.equal(r3.graph.snapshot.configHash, configHash(a));
  assert.equal(cpOf(r1.runDir).configHash, configHash(b()));
});

test('a session limit mid-state, after it queued a child that outranks it: the resume explores in the uninterrupted order', async () => {
  const out = mkdtempSync(join(tmpdir(), 'ariadne-crawl-'));
  const cfg = priorityCfg(priorityConfigDir(out));
  // The clock jumps past the session limit as soon as the first explore (the root) queues an /about
  // state (priority 10, above the root's 0): the root is cut short with an outranking child queued.
  let jumped = false;
  const r1 = await recordCrawl(cfg, {
    sessionLimitSec: 60,
    now: () => Date.now() + (jumped ? 61_000 : 0),
    onLog: (m, rec) => { if (rec.explore.length === 1 && /^ {2}\+ state \S+ d\d+ \/about/.test(m)) jumped = true; },
  });
  assert.ok(jumped, 'the root queued an /about state');
  assert.equal(r1.graph.snapshot.status, 'interrupted');
  assert.match(r1.graph.snapshot.stopReason ?? '', /session limit 60s/);
  assert.equal(r1.explore.length, 1, 'only the root was explored, and not to the end');
  const root = r1.explore[0];
  const cp = JSON.parse(readFileSync(join(r1.runDir, 'checkpoint.json'), 'utf8')) as CheckpointV2;
  const head = cp.frontier.entries[0];
  assert.equal(head.stateId, root, 'the interrupted root is still the head');
  assert.deepEqual([head.parts.user, head.priority], [0, 10], 'raised to the top priority, parts as scored');
  assert.ok(cp.frontier.entries.slice(1).some((e) => e.parts.user === 10 && e.seq > head.seq), 'an outranking /about child is queued behind it');

  const r2 = await recordCrawl(cfg, { resumeDir: r1.runDir });
  assert.equal(r2.graph.snapshot.status, 'complete');
  assert.equal(r2.explore[0], root, 'the resume re-explores the root first');
  // The same order as the uninterrupted crawl of the same config (the priority test above).
  assert.deepEqual([...r1.explore.slice(0, -1), ...r2.explore], prio.explore);
  assert.deepEqual(r2.graph.states.map((s) => s.id), prio.graph.states.map((s) => s.id), 'discovery order');
});
