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
import { matchablePageFromState, matches, validateStateMatcher } from '../src/measure/matcher.ts';
import { canonical, MAX_EVIDENCE, parseSuggestionsFile, RULE_SCORES, suggestionId, type Suggestion, type SuggestionsFile, type SuggestRule } from '../src/measure/suggest.ts';
import { readGraphJson } from '../src/store.ts';
import type { Graph } from '../src/model.ts';
import { startFixture, type Fixture, type Hit } from './fixtures/server.ts';
import { ATLAS_PLACES, ATLAS_REGIONS } from './fixtures/pages/v2-atlas.ts';
import { untimedAudits } from './helpers.ts';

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
  states: g.states.map(({ discoveredAt: _d, ...s }) => untimedAudits(s)),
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
  // depth-semantics-best-first: BFS never finds a shorter path later, so no depth is ever lowered.
  assert.deepEqual(plain.logs.filter((m) => m.includes('depth lowered')), []);
});

test('checkpoint.json is CheckpointV2: checkpointVersion first, configHash = configHash(cfg), and checkpointSec measured', () => {
  const file = join(plain.runDir, 'checkpoint.json');
  const text = readFileSync(file, 'utf8');
  // ui-crawl-sets-list sniffs the first 64 bytes for exactly this (src/read/sets.ts).
  assert.match(text.slice(0, 64), /^\s*\{\s*"checkpointVersion"\s*:\s*2\s*[,}]/);
  const cp = JSON.parse(text) as CheckpointV2;
  assert.equal(Object.keys(cp)[0], 'checkpointVersion');
  // measureConfigHash is additive to C8 (crawl-mode-full): the measure config of the session that wrote it.
  // appVersion: additive (t-044), the version the session recorded on; optional keys sit before totals.
  assert.deepEqual(Object.keys(cp), ['checkpointVersion', 'graph', 'sigParts', 'frontier', 'mode', 'phase', 'configHash', 'measureConfigHash', 'overlayHash', 'chunk', 'walkthroughs', 'appVersion', 'totals']);
  assert.equal(cp.appVersion, 'fixture-1');
  assert.equal(cp.measureConfigHash, null, 'no measure config');
  assert.equal(cp.checkpointVersion, 2);
  assert.deepEqual(Object.keys(cp.frontier), ['entries', 'nextSeq', 'seenRouteTemplates']);
  assert.deepEqual(cp.frontier.entries, [], 'a complete crawl leaves nothing queued');
  assert.equal(cp.frontier.nextSeq, plain.graph.states.length, 'one seq per discovered state');
  assert.deepEqual(cp.frontier.seenRouteTemplates, [...new Set(plain.graph.states.map((s) => s.route))], 'first-seen order');
  assert.deepEqual([cp.mode, cp.phase, cp.overlayHash, cp.walkthroughs], ['bounded', null, null, null]);
  assert.equal(typeof cp.chunk.completed, 'number');
  // crawl-mode-full counts chunks in full mode only: a bounded checkpoint keeps 0 and 0.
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

// ---------- depth-semantics-best-first: State.depth = min hops found so far (D10 part 2) ----------
// Spec: .pHive/epics/ui-complexity-scoring/specs/depth-semantics-best-first.feature

/** A crawl of the /depth section only (test/fixtures/pages/depth.ts), reachable from nowhere else. */
function depthCfg(outDir: string, budget: Record<string, number> = {}, flags: string[] = []): CrawlConfig {
  const cfg = cfgFor(outDir, { startUrl: `${fx.url}depth`, budget });
  cfg.priorityRules = flags.map(parsePriorityFlag);
  return cfg;
}

/** The traversable rule written out from the spec: to set, note null, 'inferred-from-href' or 'new-tab'. */
const traversable = (e: Graph['edges'][number]): boolean => e.to !== null && (e.note === null || e.note === 'inferred-from-href' || e.note === 'new-tab');

/** BFS min hops from the start state over the graph's traversable edges. */
function bfsHops(g: Graph): Map<string, number> {
  const adj = new Map<string, string[]>();
  for (const e of g.edges) if (traversable(e)) adj.set(e.from, [...(adj.get(e.from) ?? []), e.to!]);
  const root = g.states.find((s) => s.parent === null)!;
  const hops = new Map([[root.id, 0]]);
  for (const queue = [root.id]; queue.length > 0;) {
    const u = queue.shift()!;
    for (const v of adj.get(u) ?? []) {
      if (hops.has(v)) continue;
      hops.set(v, hops.get(u)! + 1);
      queue.push(v);
    }
  }
  return hops;
}

/** The /depth states by their last path segment ('' for the hub); d only when it was discovered (c expanded). */
function depthStates(g: Graph): Record<'hub' | 'a' | 'b' | 'c' | 'x', Graph['states'][number]> & { d?: Graph['states'][number] } {
  const by = (route: string) => {
    const found = g.states.filter((s) => s.route === route);
    assert.equal(found.length, 1, `one state on ${route}: ${g.states.map((s) => s.route).join(', ')}`);
    return found[0];
  };
  const d = g.states.some((s) => s.route === '/depth/d') ? by('/depth/d') : undefined;
  return { hub: by('/depth'), a: by('/depth/a'), b: by('/depth/b'), c: by('/depth/c'), x: by('/depth/x'), ...(d ? { d } : {}) };
}

const exploresOf = (r: Recorded, id: string): string[] => r.logs.filter((m) => m.startsWith(`explore ${id} `));

test('/depth with --priority \'/depth/a*=10\' --priority \'/depth/b*=9\': /depth/c is found at depth 3, lowered to 2 by x\'s inferred-from-href edge, and every depth is the BFS min hops; crawl safety holds', async () => {
  const out = mkdtempSync(join(tmpdir(), 'ariadne-crawl-'));
  fx.hits.length = 0;
  const r = await recordCrawl(depthCfg(out, {}, ['/depth/a*=10', '/depth/b*=9']));
  const g = r.graph;
  assert.equal(g.snapshot.status, 'complete');
  assert.equal(g.states.length, 6, g.states.map((s) => s.route).join(', '));
  const { hub, a, b, c, x, d } = depthStates(g);
  assert.ok(d);
  assert.deepEqual(r.explore, [hub.id, a.id, b.id, x.id, c.id, d.id], 'the long way first, then x, then c and its child');
  assert.deepEqual([d.depth, d.parent], [3, c.id], 'd is found from c at its lowered depth');

  // First recorded at depth 3 (from b), finished at depth 2.
  assert.ok(r.logs.some((m) => m === `  + state ${c.id} d3 /depth/c (${c.controls.length} controls)`), r.logs.join('\n'));
  assert.equal(c.depth, 2);
  // x's link to the known c is an inferred-from-href edge (c has an entry URL), and it lowered c.
  const xc = g.edges.filter((e) => e.from === x.id && e.to === c.id);
  assert.deepEqual(xc.map((e) => [e.note, e.activated]), [['inferred-from-href', false]]);
  const lowered = r.logs.indexOf(`  depth lowered: ${c.id} d2 /depth/c`);
  assert.ok(lowered > r.logs.indexOf(exploresOf(r, x.id)[0]), 'lowered while x was explored');
  assert.deepEqual(r.logs.filter((m) => m.includes('depth lowered')), [`  depth lowered: ${c.id} d2 /depth/c`]);
  // parent/via keep the first discovery path, through b.
  assert.equal(c.parent, b.id);
  assert.equal(c.via?.value, `${fx.url}depth/c`);
  // Every state's depth is its BFS min hops over the traversable edges.
  const hops = bfsHops(g);
  for (const s of g.states) assert.equal(s.depth, hops.get(s.id), `${s.route}: depth ${s.depth}, min hops ${hops.get(s.id)}`);
  assert.deepEqual([hub, a, b, c, x, d].map((s) => s.depth), [0, 1, 2, 2, 1, 3]);
  assert.ok(g.states.every((s) => s.explored && !s.depthCapped));

  // Re-key: queued at depth 3 while x was explored, popped at depth 2 with the same seq.
  const atX = r.frontiers[r.explore.indexOf(x.id)].find((e) => e.stateId === c.id)!;
  const atC = r.frontiers[r.explore.indexOf(c.id)][0];
  assert.deepEqual([atX.depth, atC.stateId, atC.depth, atC.seq], [3, c.id, 2, atX.seq]);
  assert.deepEqual([atC.parts.depthPenalty, atC.priority], [0, 0], 'bounded: depthPenalty weight 0');
  assert.deepEqual(exploresOf(r, c.id).map((m) => m.split(' (')[0]), [`explore ${c.id} d2 /depth/c`], 'explored once, at its lowered depth');

  // Crawl safety: the planted Delete is mapped, never pressed; only GETs reach the app.
  const del = g.edges.filter((e) => e.from === b.id && /Delete/.test(e.label));
  assert.deepEqual(del.map((e) => [e.activated, e.to, e.risk]), [[false, null, 'destructive']]);
  assert.equal(b.controls.find((ctl) => ctl.name === 'Delete')?.risk, 'destructive');
  assert.ok(fx.hits.every((h) => h.method === 'GET'), 'only GET requests reached the server');
  assert.ok(!fx.hits.some((h) => h.path.startsWith('/depth/api/')), 'the Delete target was never requested');
  assert.ok(fx.hits.some((h) => h.path === '/depth/c'));
});

test('/depth with budget.maxDepth 3 and c prioritised: c is depth-capped at 3, lowered to 2 afterwards, never re-explored, and stays depthCapped', async () => {
  const out = mkdtempSync(join(tmpdir(), 'ariadne-crawl-'));
  const r = await recordCrawl(depthCfg(out, { maxDepth: 3 }, ['/depth/a*=10', '/depth/b*=9', '/depth/c*=8']));
  const g = r.graph;
  assert.equal(g.snapshot.status, 'complete');
  const { hub, a, b, c, x } = depthStates(g);
  assert.deepEqual(r.explore, [hub.id, a.id, b.id, c.id, x.id], 'c (8) before x (0)');
  assert.equal(depthStates(g).d, undefined, 'c was never expanded, so d is never found');
  assert.deepEqual(exploresOf(r, c.id).map((m) => m.split(' (')[0]), [`explore ${c.id} d3 /depth/c`], 'explored exactly once, at depth 3');
  const capAt = r.logs.indexOf('  depth cap 3: not expanding');
  assert.ok(capAt > r.logs.indexOf(exploresOf(r, c.id)[0]));
  const lowered = r.logs.indexOf(`  depth lowered: ${c.id} d2 /depth/c`);
  assert.ok(lowered > r.logs.indexOf(exploresOf(r, x.id)[0]), 'lowered later, by x');
  assert.equal(c.depth, 2);
  assert.deepEqual([c.explored, c.depthCapped, c.actionsCapped], [true, true, 0], 'never expanded: coverage stays partial');
  assert.ok([hub, a, b, x].every((s) => s.explored && !s.depthCapped));
  assert.equal(c.parent, b.id);
  const hops = bfsHops(g);
  for (const s of g.states) assert.equal(s.depth, hops.get(s.id), s.route);
});

test('a bounded /depth crawl with budget.maxDepth 2 and no priorities depth-caps exactly /depth/b and /depth/c, and lowers nothing', async () => {
  const out = mkdtempSync(join(tmpdir(), 'ariadne-crawl-'));
  const r = await recordCrawl(depthCfg(out, { maxDepth: 2 }));
  const g = r.graph;
  assert.equal(g.snapshot.status, 'complete');
  const { hub, a, b, c, x } = depthStates(g);
  assert.deepEqual(r.explore, [hub.id, a.id, x.id, b.id, c.id], 'BFS');
  assert.equal(depthStates(g).d, undefined);
  assert.equal(c.parent, x.id, 'BFS finds c through x');
  assert.deepEqual([b, c].map((s) => [s.depth, s.explored, s.depthCapped]), [[2, true, true], [2, true, true]]);
  assert.deepEqual([hub, a, x].map((s) => [s.explored, s.depthCapped]), [[true, false], [true, false], [true, false]]);
  assert.deepEqual(r.logs.filter((m) => m.includes('depth lowered')), []);
});

test('reach() gives up past the replay-chain limit; bounded mode floors it at maxDepth + 2, so a deep bounded crawl (maxDepth 9) reaches what it did before', async () => {
  // root (entry URL) -> s1 -> ... -> sN, each reached by replaying its via: sN's chain is N replays deep.
  type Fake = Pick<Graph['states'][number], 'id' | 'entryUrl' | 'parent' | 'via' | 'depth' | 'route' | 'controls'>;
  const chain = (n: number): Fake[] => [
    { id: 'root', entryUrl: 'http://127.0.0.1:1/r', parent: null, via: null, depth: 0, route: '/r', controls: [] },
    ...Array.from({ length: n }, (_, k) => k + 1).map((i) => ({ id: `s${i}`, entryUrl: null, parent: i === 1 ? 'root' : `s${i - 1}`, via: { type: 'click' as const, controlKey: `k${i}`, value: null }, depth: i, route: '/r', controls: [] })),
  ];
  const rig = (budget: Record<string, number>, n = 3) => {
    const c = new Crawler({ config: cfgFor(mkdtempSync(join(tmpdir(), 'ariadne-crawl-')), { budget }), viewport: 'desktop', log: quiet });
    const nav: string[] = [];
    const replayed: string[] = [];
    const raw = { url: 'http://127.0.0.1:1/r', controls: [] };
    const states = chain(n);
    Object.assign(c as unknown as Record<string, unknown>, {
      graph: { snapshot: { stats: { replays: 0, unreachableStates: 0 } }, states, edges: [] },
      states: new Map(states.map((s) => [s.id, s])),
      goto: async (u: string) => { nav.push(u); },
      settle: async () => raw,
      isOn: () => true,
      perform: async (a: { controlKey: string }) => { replayed.push(a.controlKey); return true; },
    });
    const priv = c as unknown as { reach(st: Fake): Promise<unknown>; explore(st: Fake): Promise<boolean>; stats: { replays: number; unreachableStates: number } };
    return { priv, nav, replayed, last: states[n] };
  };

  // Limit 2 with maxDepth 0 (bounded floor 0 + 2 = 2): a 3-deep chain is unreachable, before any navigation.
  const two = rig({ replayChainLimit: 2, maxDepth: 0 });
  assert.equal(await two.priv.reach(two.last), null);
  assert.deepEqual([two.nav, two.replayed], [[], []], 'given up before any navigation');
  assert.equal(await two.priv.explore(two.last), true);
  assert.equal(two.priv.stats.unreachableStates, 1, 'counted as unreachable');

  // The default 10 with maxDepth 0: reached (the old guard, 0 + 2, refused it).
  const ten = rig({ maxDepth: 0 });
  assert.notEqual(await ten.priv.reach(ten.last), null);
  assert.deepEqual([ten.nav, ten.replayed, ten.priv.stats.replays], [['http://127.0.0.1:1/r'], ['k1', 'k2', 'k3'], 3]);

  // The limit counts replays: a chain exactly as long as the limit is reached.
  const three = rig({ replayChainLimit: 3, maxDepth: 0 });
  assert.notEqual(await three.priv.reach(three.last), null);

  // Deep bounded crawl, default limit 10, maxDepth 9: the old guard (9 + 2 = 11) replayed an 11-deep
  // chain, and so does the floor. A flat 10 would have made it unreachable.
  const deep = rig({ maxDepth: 9 }, 11);
  assert.notEqual(await deep.priv.reach(deep.last), null);
  assert.equal(deep.replayed.length, 11);
  const deeper = rig({ maxDepth: 9 }, 12);
  assert.equal(await deeper.priv.reach(deeper.last), null, 'one past the old guard: unreachable, as before');
  // A lower replayChainLimit cannot cut a bounded crawl below its old reach either.
  const low = rig({ maxDepth: 9, replayChainLimit: 2 }, 11);
  assert.notEqual(await low.priv.reach(low.last), null);
});

test('a depth lowered after --resume propagates to descendants recorded before the resume (the adjacency is rebuilt from the checkpoint)', async () => {
  // a=10, b=9, c=8, maxDepth 4: c is explored at depth 3 and records d at depth 4. The crawl stops as x's
  // explore begins (before x records anything); the resume explores x, whose link lowers c (explored
  // before the resume) to 2, and through the stored c -> d edge, d (queued) to 3.
  const out = mkdtempSync(join(tmpdir(), 'ariadne-crawl-'));
  const flags = ['/depth/a*=10', '/depth/b*=9', '/depth/c*=8'];
  const r1 = await recordCrawl(depthCfg(out, {}, flags), { stopAfterExplores: 5 });
  assert.equal(r1.graph.snapshot.status, 'interrupted');
  const g1 = depthStates(r1.graph);
  assert.ok(g1.d);
  assert.deepEqual(r1.explore, [g1.hub.id, g1.a.id, g1.b.id, g1.c.id, g1.x.id]);
  assert.deepEqual([g1.c.depth, g1.d.depth, g1.c.explored, g1.d.explored], [3, 4, true, false], 'd recorded at depth 4 before the resume');
  assert.deepEqual(r1.logs.filter((m) => m.includes('depth lowered')), []);
  assert.ok(!r1.graph.edges.some((e) => e.from === g1.x.id && e.to === g1.c.id), 'x recorded nothing before the stop');

  const r2 = await recordCrawl(depthCfg(out, {}, flags), { resumeDir: r1.runDir });
  const g = r2.graph;
  assert.equal(g.snapshot.status, 'complete');
  const { c, x, d } = depthStates(g);
  assert.ok(d);
  assert.deepEqual(r2.explore, [x.id, d.id], 'x first (kept at the head), then d; c is not explored again');
  assert.deepEqual(r2.logs.filter((m) => m.includes('depth lowered')), [`  depth lowered: ${c.id} d2 /depth/c`, `  depth lowered: ${d.id} d3 /depth/d`]);
  assert.deepEqual([c.depth, d.depth, d.parent], [2, 3, c.id]);
  assert.deepEqual(exploresOf(r2, d.id).map((m) => m.split(' (')[0]), [`explore ${d.id} d3 /depth/d`], 'popped at its lowered depth');
  // At depth 4 d would have hit the cap; at its lowered depth 3 it is expanded.
  assert.deepEqual([d.explored, d.depthCapped], [true, false]);
  const hops = bfsHops(g);
  for (const s of g.states) assert.equal(s.depth, hops.get(s.id), s.route);
});

// ---------- flow-suggester (C6): the rules on the fixture, ids, resume, crawl safety ----------

/** A crawl of the v2 app (the hub's /tall link, v1 and /v2/admin excluded), no screenshots. */
function v2Cfg(outDir: string, over: Record<string, unknown> = {}): CrawlConfig {
  return buildConfig({
    target: 'fixture-v2',
    startUrl: fx.v2Url,
    budget: { maxStates: 30, maxDepth: 4, timeLimitSec: 300, perRouteCap: 6, maxActionsPerState: 40, maxSelectOptions: 2 },
    politeness: { actionDelayMs: 250, settleTimeoutMs: 1500, navigationTimeoutMs: 10000, maxLoadAvg: 0, loadWaitSec: 1 },
    screenshots: false,
    excludeRoutes: ['^/(tall|pricing|about)', '^/$', '^/v2/admin/'],
    outDir,
    ...over,
  });
}

/** A crawl of the /v2/atlas/ section (28 states), no screenshots. */
function atlasCfg(outDir: string, over: Record<string, unknown> = {}): CrawlConfig {
  return v2Cfg(outDir, { target: 'fixture-atlas', startUrl: `${fx.url}v2/atlas/`, ...over });
}

interface SuggestRun extends Recorded {
  /** fx.hits of this crawl alone. */
  hits: Hit[];
  /** suggestions.json, validated (parseSuggestionsFile), or null when there is none. */
  file: SuggestionsFile | null;
}

async function suggestRun(config: CrawlConfig, over: Parameters<typeof recordCrawl>[1] = {}): Promise<SuggestRun> {
  fx.hits.length = 0;
  const r = await recordCrawl(config, over);
  const hits = [...fx.hits];
  const path = join(r.runDir, 'suggestions.json');
  return { ...r, hits, file: existsSync(path) ? parseSuggestionsFile(readFileSync(path, 'utf8'), r.graph.snapshot.id) : null };
}

let v2On: Promise<SuggestRun> | null = null;
/** The v2 crawl with the suggester on (the default), desktop: shared by the tests below. */
const v2Desktop = (): Promise<SuggestRun> => (v2On ??= suggestRun(v2Cfg(mkdtempSync(join(tmpdir(), 'ariadne-suggest-')))));

const routeOf = (g: Graph, id: string): string | undefined => g.states.find((s) => s.id === id)?.route;
/** The one suggestion whose `to` is `to`, from a state on `route`, with these rules in its evidence. */
function suggestionFor(r: SuggestRun, to: unknown, route: string, rules: SuggestRule[]): Suggestion {
  const s = r.file!.suggestions.find((x) => JSON.stringify(x.to) === JSON.stringify(to) && x.evidence.some((e) => routeOf(r.graph, e.stateId) === route));
  assert.ok(s, `a suggestion to ${JSON.stringify(to)} on ${route} in ${JSON.stringify(r.file!.suggestions.map((x) => x.to))}`);
  for (const rule of rules) assert.ok(s.evidence.some((e) => e.rule === rule && routeOf(r.graph, e.stateId) === route), `${rule} on ${route}: ${JSON.stringify(s.evidence)}`);
  return s;
}

test('flow-suggester AC1/AC2/AC8: each rule fires on its planted v2 page, one target found twice is one suggestion, and suggestions.json is a C6 SuggestionsFile', async () => {
  const r = await v2Desktop();
  const g = r.graph;
  assert.equal(g.snapshot.status, 'complete');
  assert.ok(r.file, 'suggestions.json exists');
  const f = r.file;
  // AC8: the C6 file of this snapshot; no status field anywhere (parseSuggestionsFile refuses any other key).
  assert.deepEqual([f.suggestionsVersion, f.snapshotId, f.crawlSet], [1, g.snapshot.id, g.snapshot.crawlSet]);
  for (const s of f.suggestions) {
    assert.deepEqual(Object.keys(s), ['id', 'routePrefix', 'name', 'from', 'to', 'evidence', 'featureId', 'score', 'firstSeenAt', 'snapshotId']);
    assert.equal(s.id, suggestionId(s.to, s.routePrefix));
    assert.deepEqual(s.from, { route: '/v2' }, 'every flow starts at the start state');
    for (const m of [s.from, s.to]) validateStateMatcher(m, { allowRegex: false });
    assert.ok(s.evidence.length >= 1 && s.evidence.length <= MAX_EVIDENCE);
    for (const e of s.evidence) assert.ok(routeOf(g, e.stateId) !== undefined, `evidence ${e.stateId} is a state of the graph`);
    assert.equal(r.logs.filter((m) => m === `  suggest ${s.id} ${s.name}`).length, 1, `'suggest ${s.id} ${s.name}' logged once`);
  }
  assert.ok(!JSON.stringify(f).includes('"status"'));

  // AC1: verb on the "New ..." / "Create" / "Add ..." controls, form-submit on the required-field form,
  // wizard on "Step 3 of 3", create-dialog on the "Create campaign" dialog.
  suggestionFor(r, { control: { role: 'button', name: 'New campaign' } }, '/v2/campaigns', ['verb']);
  suggestionFor(r, { control: { role: 'button', name: 'Add question' } }, '/v2/help', ['verb', 'form-submit']);
  const create = suggestionFor(r, { control: { role: 'button', name: 'Create' } }, '/v2/campaigns', ['verb', 'form-submit']);
  assert.ok(create.evidence.every((e) => g.states.find((s) => s.id === e.stateId)!.dialogs.includes('Create campaign')), 'the dialog\'s Create, seen only while it is open');
  const settings = suggestionFor(r, { control: { role: 'button', name: 'Save settings' } }, '/v2/settings', ['form-submit']);
  assert.equal(settings.score, RULE_SCORES['form-submit']);
  const dialog = suggestionFor(r, { dialog: 'Create campaign' }, '/v2/campaigns', ['create-dialog']);
  assert.equal(dialog.routePrefix, '/v2/campaigns');

  // AC2: the wizard's Publish (a submit of an inline form) is found by both rules: one suggestion.
  const publish = f.suggestions.filter((s) => JSON.stringify(s.to) === JSON.stringify({ control: { role: 'button', name: 'Publish' } }));
  assert.equal(publish.length, 1, 'one suggestion for the wizard\'s Publish');
  assert.deepEqual(publish[0].evidence.map((e) => [e.rule, routeOf(g, e.stateId)]), [['form-submit', '/v2/campaigns/new/step-3'], ['wizard', '/v2/campaigns/new/step-3']]);
  assert.match(publish[0].evidence[1].detail, /^Step 3 of 3: first submit button "Publish"$/);
  assert.equal(publish[0].score, RULE_SCORES.wizard + RULE_SCORES['form-submit'] + 1);
  assert.equal(publish[0].id, suggestionId({ control: { role: 'button', name: 'Publish' } }, '/v2/campaigns'));

  // SEC MOD-9: "Save * all" is suggested as the literal "Save all", and still matches its evidence state.
  const saveAll = suggestionFor(r, { control: { role: 'button', name: 'Save all' } }, '/v2/help', ['form-submit']);
  const help = g.states.find((s) => s.id === saveAll.evidence[0].stateId)!;
  assert.ok(help.controls.some((c) => c.name === 'Save * all'), 'the crawled name holds the "*"');
  assert.ok(matches(saveAll.to, matchablePageFromState(help)));
  assert.ok(!JSON.stringify(f.suggestions.map((s) => [s.from, s.to])).includes('*'), 'no matcher holds a "*"');
  assert.ok(!JSON.stringify(f).includes('"re"'), 'no { re } matcher');
  // The suggester's time is logged at the finish.
  assert.ok(r.logs.some((m) => /^suggest: \d+ suggestions \(\d+ new this session\); suggester [\d.]+ ms: rules [\d.]+ ms, betweenness \d+ pass(es)? [\d.]+ ms$/.test(m)), 'the suggester time is logged');
});

test('flow-suggester AC7: a pushState into the robots-disallowed /private/soft is discarded and is never evidence', async () => {
  const r = await v2Desktop();
  const g = r.graph;
  const soft = g.edges.find((e) => e.note === 'robots:soft-navigation');
  assert.ok(soft && soft.targetUrl!.endsWith('/private/soft'), 'the soft navigation is a robots blocked edge');
  assert.equal(routeOf(g, soft.from), '/v2/robots-links');
  assert.ok(!g.states.some((s) => s.route.startsWith('/private/soft') || s.controls.some((c) => c.name === 'Create private note')), 'no state of /private/soft');
  // Its client-rendered "Create private note" would be a verb suggestion: none exists.
  assert.ok(!r.file!.suggestions.some((s) => /private note/i.test(s.name) || /private note/i.test(JSON.stringify(s.to))));
  const ids = new Set(g.states.map((s) => s.id));
  assert.ok(r.file!.suggestions.every((s) => s.evidence.every((e) => ids.has(e.stateId))));
});

test('flow-suggester AC6 (crawl safety): the same requests with suggest.enabled true and false; Publish never pressed, mutating requests aborted, robots and excluded URLs never fetched', async () => {
  const on = await v2Desktop();
  const off = await suggestRun(v2Cfg(mkdtempSync(join(tmpdir(), 'ariadne-suggest-off-')), { suggest: { enabled: false } }));
  assert.equal(off.graph.snapshot.status, 'complete');
  assert.equal(off.file, null, 'suggest.enabled false writes no suggestions.json');
  assert.ok(!off.logs.some((m) => /^\s*suggest\b/.test(m)), 'and logs nothing of it');
  const requests = (hits: Hit[]): string[] => [...new Set(hits.map((h) => `${h.method} ${h.path}${h.search}`))].sort();
  assert.deepEqual(requests(on.hits), requests(off.hits), 'the suggester changes no request');
  assert.deepEqual(on.graph.states.map((s) => s.id), off.graph.states.map((s) => s.id), 'nor what is recorded, in which order');
  assert.deepEqual(on.explore, off.explore);
  for (const r of [on, off]) {
    // Every non-GET/HEAD/OPTIONS request stayed aborted: none reached the fixture.
    assert.deepEqual(r.hits.filter((h) => h.method !== 'GET'), [], 'only GET requests reached the fixture');
    const paths = r.hits.map((h) => h.path);
    for (const p of ['/v2/api/publish', '/v2/campaigns/create', '/v2/settings/save', '/v2/help/questions', '/v2/help/save-all', '/v2/api/mutate']) {
      assert.ok(!paths.includes(p), `${p} was requested`);
    }
    // The wizard's risky Publish is an unactivated blocked edge, never pressed.
    const step3 = r.graph.states.find((s) => s.route === '/v2/campaigns/new/step-3')!;
    const publish = r.graph.edges.filter((e) => e.from === step3.id && /"Publish"$/.test(e.label));
    assert.ok(publish.length === 1 && publish.every((e) => !e.activated && e.to === null && e.risk === 'destructive'), JSON.stringify(publish));
    for (const name of ['Save * all', 'Add question', 'Create', 'Save settings']) {
      const edges = r.graph.edges.filter((e) => e.label.endsWith(`"${name}"`));
      assert.ok(edges.length >= 1 && edges.every((e) => !e.activated && e.to === null && e.risk !== null), `${name} is mapped, never pressed`);
    }
    // robots.txt: no disallowed navigation; excludeRoutes: never fetched, mapped as a blocked edge.
    for (const p of ['/private/report', '/private/js', '/private/soft', '/tall', '/', '/v2/admin/old']) assert.ok(!paths.includes(p), `${p} was fetched`);
    assert.ok(r.graph.edges.some((e) => e.risk === 'excluded' && e.targetUrl!.endsWith('/v2/admin/old')));
  }
});

test('flow-suggester AC3: crawled at desktop and at mobile, every suggestion found in both has the same id in both', async () => {
  const desktop = await v2Desktop();
  const mobile = await suggestRun(v2Cfg(mkdtempSync(join(tmpdir(), 'ariadne-suggest-mobile-'))), { viewport: 'mobile' });
  assert.equal(mobile.graph.snapshot.viewport.class, 'mobile');
  const key = (s: Suggestion): string => `${canonical(s.to)}|${s.routePrefix}`;
  const d = new Map(desktop.file!.suggestions.map((s) => [key(s), s.id]));
  const m = new Map(mobile.file!.suggestions.map((s) => [key(s), s.id]));
  const both = [...d.keys()].filter((k) => m.has(k));
  for (const k of both) assert.equal(m.get(k), d.get(k), k);
  // The planted ones are in both files, under one id.
  const ids = new Set(mobile.file!.suggestions.map((s) => s.id));
  for (const to of [{ control: { role: 'button', name: 'Publish' } }, { dialog: 'Create campaign' }, { control: { role: 'button', name: 'Save settings' } }, { control: { role: 'button', name: 'Save all' } }]) {
    const s = desktop.file!.suggestions.find((x) => JSON.stringify(x.to) === JSON.stringify(to))!;
    assert.ok(ids.has(s.id), `${JSON.stringify(to)} (${s.id}) at mobile too`);
  }
  assert.ok(both.length >= 6, `${both.length} suggestions in both`);
});

test('flow-suggester AC9/AC1: on a 28-state crawl betweenness runs at 25 new states and at the end; the hub\'s entry into an unexplored region is suggested, its "*" one skipped', async () => {
  const r = await suggestRun(atlasCfg(mkdtempSync(join(tmpdir(), 'ariadne-atlas-'))));
  const g = r.graph;
  assert.equal(g.snapshot.status, 'complete');
  assert.equal(g.states.length, 28);
  // Once per 25 new states plus once at the crawl end (floor(28 / 25) + 1), never per state.
  const passes = r.logs.filter((m) => m.startsWith('  suggest: betweenness pass'));
  assert.equal(passes.length, Math.floor(g.states.length / 25) + 1, passes.join('\n'));
  assert.match(passes[0], /^ {2}suggest: betweenness pass \(25 new states\) over 25 states in [\d.]+ ms: p90 [\d.]+, 1 entry$/);
  assert.match(passes[1], /^ {2}suggest: betweenness pass \(crawl end\) over 28 states in [\d.]+ ms/);
  assert.ok(r.logs.some((m) => /^suggest: \d+ suggestions .*betweenness 2 passes [\d.]+ ms$/.test(m)), 'the suggester time is logged');

  const hub = g.states.find((s) => s.route === '/v2/atlas')!;
  const entries = r.file!.suggestions.filter((s) => s.evidence.some((e) => e.rule === 'betweenness-entry'));
  assert.deepEqual(entries.map((s) => [s.to, s.name, s.routePrefix, s.evidence.map((e) => e.stateId)]), [
    [{ route: '/v2/atlas/harbor' }, 'Explore /v2/atlas/harbor', '/v2/atlas', [hub.id]],
  ]);
  assert.match(entries[0].evidence[0].detail, /^betweenness [\d.]+ >= p90 [\d.]+; entry to unexplored \S+ \/v2\/atlas\/harbor$/);
  // SEC MOD-9: the st*r region's entry is skipped with a log line; no matcher holds a '*'.
  const star = g.states.find((s) => s.route === '/v2/atlas/st*r')!;
  assert.ok(r.logs.includes(`  suggest: betweenness-entry ${hub.id} -> ${star.id} skipped: its route holds '*' (SEC MOD-9)`));
  assert.ok(!JSON.stringify(r.file!.suggestions.map((s) => [s.from, s.to])).includes('*'));
  // "Add pin" on every place of a region: one suggestion per region prefix, evidence capped at 5.
  const pins = r.file!.suggestions.filter((s) => s.name === 'Add pin');
  assert.equal(pins.length, Object.keys(ATLAS_REGIONS).length - 2);
  for (const p of pins) {
    assert.equal(p.evidence.length, MAX_EVIDENCE);
    assert.deepEqual(p.evidence.map((e) => e.rule), ['verb', 'form-submit', 'verb', 'form-submit', 'verb'], 'first-seen order');
    assert.ok(p.evidence.every((e) => routeOf(g, e.stateId)!.startsWith(`${p.routePrefix}/`)));
    assert.equal(p.score, RULE_SCORES.verb + RULE_SCORES['form-submit'] + MAX_EVIDENCE - 1);
  }
  assert.equal(ATLAS_PLACES.length, 4);
  // Crawl safety: the hub's and the places' submits are never pressed.
  assert.deepEqual(r.hits.filter((h) => h.method !== 'GET'), []);
  assert.ok(!r.hits.some((h) => ['/v2/atlas/regions', '/v2/atlas/pins'].includes(h.path)));
});

test('flow-suggester AC5: a crawl interrupted and resumed keeps every earlier suggestion with its firstSeenAt and evidence', async () => {
  const out = mkdtempSync(join(tmpdir(), 'ariadne-suggest-resume-'));
  // Stopped as the 2nd explore begins: the hub was explored, its seven regions recorded.
  const r1 = await suggestRun(atlasCfg(out), { stopAfterExplores: 2 });
  assert.equal(r1.graph.snapshot.status, 'interrupted');
  assert.ok(r1.file && r1.file.suggestions.length >= 1, 'suggestions before the stop');
  const before = r1.file.suggestions;
  const r2 = await suggestRun(atlasCfg(out), { resumeDir: r1.runDir });
  assert.equal(r2.graph.snapshot.status, 'complete');
  assert.equal(r2.graph.snapshot.id, r1.graph.snapshot.id);
  assert.ok(r2.logs.includes(`suggest: resumed ${before.length} suggestion${before.length === 1 ? '' : 's'} from suggestions.json`));
  const after = new Map(r2.file!.suggestions.map((s) => [s.id, s]));
  for (const s of before) {
    const a = after.get(s.id);
    assert.ok(a, `${s.id} ${s.name} is still there`);
    assert.equal(a.firstSeenAt, s.firstSeenAt);
    assert.deepEqual(a.evidence.slice(0, s.evidence.length), s.evidence, 'no evidence entry dropped');
  }
  assert.deepEqual(r2.file!.suggestions.slice(0, before.length).map((s) => s.id), before.map((s) => s.id), 'first-seen order kept');
  assert.ok(r2.file!.suggestions.length > before.length, 'the resumed session added its own');
  // A resumed session logs only its own new ids.
  const newIds = r2.logs.filter((m) => /^ {2}suggest [0-9a-f]{16} /.test(m)).map((m) => m.split(' ')[3]);
  assert.ok(newIds.every((id) => !before.some((s) => s.id === id)), 'an earlier id is not logged again');
});

test('flow-suggester: an unreadable suggestions.json on --resume is kept byte for byte, logged, and the suggester is off for that session', async () => {
  const out = mkdtempSync(join(tmpdir(), 'ariadne-suggest-bad-'));
  // Stopped as the first explore begins: only the hub is recorded (its "New region" is suggested).
  const r1 = await suggestRun(atlasCfg(out), { stopAfterExplores: 1 });
  assert.equal(r1.graph.snapshot.status, 'interrupted');
  assert.ok(r1.file && r1.file.suggestions.length >= 1);
  const path = join(r1.runDir, 'suggestions.json');
  for (const bad of ['{"suggestionsVersion": 1, "snapshotId": "x"', JSON.stringify({ ...r1.file, suggestionsVersion: 2 })]) {
    writeFileSync(path, bad);
    // recordCrawl, not suggestRun: suggestRun would parse the (still) unreadable file.
    const r2 = await recordCrawl(atlasCfg(out), { resumeDir: r1.runDir, stopAfterExplores: 1 });
    assert.equal(r2.graph.snapshot.id, r1.graph.snapshot.id);
    const warn = r2.logs.filter((m) => m.startsWith('warning: suggestions.json not read ('));
    assert.equal(warn.length, 1, r2.logs.join('\n'));
    assert.match(warn[0], /the suggester is off for this session and the file is kept$/);
    assert.equal(readFileSync(path, 'utf8'), bad, 'the file is untouched');
    assert.ok(!r2.logs.some((m) => /^\s*suggest\b/.test(m)), 'no suggestion, pass or summary this session');
  }
});
