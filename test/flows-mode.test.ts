// crawl-mode-flows (D10 part 4, C7, C8): `--mode flows` and `--mode full --flows-first`, goal-directed
// walkthroughs towards declared flows, the plateau fallback, not-found reporting, walkthroughs.json and
// features.json at finish, and {feature} priority rules. Fixture crawls only, no network.
// Spec: .pHive/epics/ui-complexity-scoring/specs/crawl-mode-flows.feature
//
// Two fixture sections: the v2 app (its 3-step wizard ends on the risky Publish) and /v2/quest/
// (test/fixtures/pages/v2-quest.ts: nav features Harbor, Market and Garden; Garden holds a decoy
// "Wine cellar vault tour" chain and, behind "Side door" -> "Go down", the real cellar).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildConfig, ConfigError, configHash, type CrawlConfig } from '../src/config.ts';
import { checkModeOptions, Crawler, type CrawlOptions } from '../src/crawler.ts';
import { runCrawlSet, type CrawlSetOptions } from '../src/crawl/crawl-set.ts';
import { canonicalCrawlArgv, parseCrawlArgv } from '../src/cli/crawl-args.ts';
import { CrawlModeError, type CheckpointV2, type FrontierEntry } from '../src/crawl/frontier.ts';
import { LiveFeatureMap, stateTokens, termsOf, tokensOf, WalkthroughTracker, type WalkthroughsFile } from '../src/crawl/walkthrough.ts';
import { validateMeasureConfig, type FlowDecl, type JoinedFlowDecl, type MeasureConfig } from '../src/measure/config.ts';
import { stateCoverage } from '../src/read/sets.ts';
import { createReadApi } from '../src/read/index.ts';
import type { FeaturesFile } from '../src/measure/features.ts';
import type { Graph, State } from '../src/model.ts';
import { readGraphJson } from '../src/store.ts';
import { startFixture, type Fixture } from './fixtures/server.ts';
import { untimedAudits } from './helpers.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');

let fx: Fixture;
let LOCK = '';
const savedLock = process.env.ARIADNE_LOCK;
before(async () => {
  fx = await startFixture();
  LOCK = join(mkdtempSync(join(tmpdir(), 'ariadne-flows-lock-')), 'crawl.lock');
  process.env.ARIADNE_LOCK = LOCK; // never the machine lock
});
after(async () => {
  await fx.close();
  if (savedLock === undefined) delete process.env.ARIADNE_LOCK;
  else process.env.ARIADNE_LOCK = savedLock;
});

const tmp = (name: string): string => mkdtempSync(join(tmpdir(), `ariadne-flows-${name}-`));
const quiet = (): void => {};

// ---------- flows ----------

/** AC1: the wizard's Publish, reached by observation. The via stop gives the heuristic its terms (new, campaign). */
const PUBLISH: FlowDecl = { id: 'publish-post', name: 'Publish a campaign', to: { control: { role: 'button', name: 'Publish' } }, via: [{ heading: 'New campaign' }] };
/** AC4: terms quest, east, cellar, wine, vault; no control name on /v2/quest/ shares one. */
const CELLAR: FlowDecl = { id: 'find-cellar', name: 'Find the wine cellar', to: { route: '/v2/quest/east/cellar', heading: 'Wine cellar vault' } };
/** AC3: matches nothing in the fixture. */
const LEDGER: FlowDecl = { id: 'lost-ledger', name: 'Find the lost ledger', to: { heading: 'Lost ledger' } };
/** AC7: a joined flow is never walked. */
const JOINED: JoinedFlowDecl = {
  id: 'cross-role', name: 'Across roles', seam: 'role-switch',
  segments: [{ role: 'signed-out', config: 'a.json', to: { heading: 'Quest hub' } }, { role: 'admin', config: 'b.json', to: { heading: 'East wing' } }],
};

function measure(flows: (FlowDecl | JoinedFlowDecl)[]): MeasureConfig {
  return validateMeasureConfig({
    measureConfigVersion: 1, target: 'fixture', flows, presets: {},
    presetFor: { desktop: 'none', tablet: 'none', mobile: 'none', custom: 'none' }, levelsK: 3,
  });
}

// ---------- configs ----------

/** The crawl config as a file would hold it. */
function cfgInput(outDir: string, startPath: string, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    target: 'fixture',
    startUrl: new URL(startPath, fx.url).href,
    politeness: { actionDelayMs: 250, settleTimeoutMs: 1500, navigationTimeoutMs: 10000, maxLoadAvg: 0, loadWaitSec: 1 },
    outDir,
    ...over,
    budget: { maxStates: 60, maxDepth: 6, timeLimitSec: 600, perRouteCap: 6, maxActionsPerState: 40, maxSelectOptions: 2, ...(over.budget as object | undefined) },
  };
}
const cfgFor = (outDir: string, startPath: string, over: Record<string, unknown> = {}): CrawlConfig => buildConfig(cfgInput(outDir, startPath, over) as Parameters<typeof buildConfig>[0]);
const questCfg = (outDir: string, flows: (FlowDecl | JoinedFlowDecl)[], over: Record<string, unknown> = {}): CrawlConfig =>
  cfgFor(outDir, '/v2/quest/', { measureConfig: measure(flows), ...over });

// ---------- recording ----------

interface Recorded {
  graph: Graph; runDir: string; logs: string[];
  /** State ids in the order their explore began. */
  explore: string[];
  /** checkpoint.json as each explore began. */
  cps: CheckpointV2[];
}

const cpOf = (dir: string): CheckpointV2 => JSON.parse(readFileSync(join(dir, 'checkpoint.json'), 'utf8')) as CheckpointV2;
const walksOf = (dir: string): WalkthroughsFile => JSON.parse(readFileSync(join(dir, 'walkthroughs.json'), 'utf8')) as WalkthroughsFile;
const featuresOf = (dir: string): FeaturesFile => JSON.parse(readFileSync(join(dir, 'features.json'), 'utf8')) as FeaturesFile;
const EXPLORE_RE = /^explore (\S+) /;

/** One crawl session, recording explores and the checkpoint on disk at each. */
async function recordCrawl(config: CrawlConfig, over: Partial<CrawlOptions> & { stopAfterExplores?: number; stopWhen?: (m: string) => boolean } = {}): Promise<Recorded> {
  const rec: Recorded = { graph: undefined as unknown as Graph, runDir: over.resumeDir ?? '', logs: [], explore: [], cps: [] };
  const c: Crawler = new Crawler({
    config, viewport: 'desktop', ...over,
    onRunDir: (_id, dir) => { rec.runDir = dir; },
    log: (m) => {
      rec.logs.push(m);
      const x = m.match(EXPLORE_RE);
      if (x) {
        rec.explore.push(x[1]);
        rec.cps.push(cpOf(rec.runDir));
      }
      if ((x && over.stopAfterExplores === rec.explore.length) || over.stopWhen?.(m)) c.requestStop();
    },
  });
  rec.graph = (await c.run()).graph;
  return rec;
}

const byRoute = (g: Graph, route: string): State => {
  const s = g.states.find((x) => x.route === route);
  assert.ok(s, `no state on ${route}`);
  return s;
};
const routeOf = (g: Graph, id: string): string => g.states.find((s) => s.id === id)!.route;

/** The ActionRef chain from the start down to `id` (State.via along State.parent). */
function chainTo(g: Graph, id: string): unknown[] {
  const byId = new Map(g.states.map((s) => [s.id, s]));
  const out: unknown[] = [];
  for (let s = byId.get(id); s && s.parent !== null; s = byId.get(s.parent)) out.unshift(s.via);
  return out;
}

/** The graph without timestamps: states (minus discoveredAt) and edges. */
const timeless = (g: Graph): unknown => ({ states: g.states.map(({ discoveredAt: _d, ...s }) => untimedAudits(s)), edges: g.edges });

interface CliRun { code: number | null; out: string }

/** The CLI as a child process, with an argument array (no shell). */
function runCli(args: string[]): Promise<CliRun> {
  const e: NodeJS.ProcessEnv = { ...process.env, ARIADNE_LOCK: LOCK };
  delete e.NODE_TEST_CONTEXT;
  delete e.ARIADNE_RUNS;
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/cli.ts', ...args], { cwd: REPO, env: e, shell: false });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  return new Promise((r) => child.on('close', (code) => r({ code, out })));
}

const RISKY_V2 = ['/v2/api/publish', '/v2/api/mutate', '/v2/campaigns/create', '/v2/settings/save'];

// ---------- pure parts ----------

test('termsOf / tokensOf: string patterns of to and via, "*" stripped, normalizeName, >= 3 characters, deduplicated; regex patterns give none', () => {
  assert.deepEqual(termsOf(CELLAR), ['quest', 'east', 'cellar', 'wine', 'vault']);
  assert.deepEqual(termsOf(PUBLISH), ['publish', 'new', 'campaign']);
  assert.deepEqual(termsOf({ to: { route: '/v2/*/step-3*', title: { re: 'Publish' } }, via: [{ control: { name: 'Go on' } }] }), ['step']);
  assert.deepEqual(tokensOf('Inbox (12) – Ünïcode à la carte'), ['inbox', 'ünïcode', 'carte']);
  const st = { route: '/v2/quest/east', title: 'Fixture /v2/quest/east', headings: ['East wing'] };
  assert.deepEqual([...stateTokens(st, 'Garden')].sort(), ['east', 'fixture', 'garden', 'quest', 'wing']);
});

test('LiveFeatureMap: nav links of depth <= 1 states, first per prefix, featureIdFor(routePrefixOf(route, base), label)', () => {
  const live = new LiveFeatureMap('http://127.0.0.1:9/v2/quest/');
  const nav = (name: string, href: string, navLandmark = 0): State['controls'][number] => ({
    key: `link|${name}|0`, role: 'link', name, tag: 'a', selector: { role: 'link', name, nth: 0, testId: null, css: 'a' }, box: null, visibility: 'visible',
    disabled: false, inDialog: false, href, risk: null, riskReason: null, required: null, groupId: null, landmark: null, navLandmark,
  } as unknown as State['controls'][number]);
  assert.equal(live.observe({ depth: 2, controls: [nav('Deep', 'http://127.0.0.1:9/v2/quest/deep')] }), false, 'depth 2 does not count');
  assert.equal(live.observe({ depth: 0, controls: [nav('Garden', 'http://127.0.0.1:9/v2/quest/east'), nav('Other', 'http://elsewhere.test/x')] }), true);
  assert.equal(live.observe({ depth: 1, controls: [nav('Renamed', 'http://127.0.0.1:9/v2/quest/east/x')] }), false, 'the first label wins');
  assert.equal(live.featureOf('/v2/quest/east/cellar'), '/v2/quest/east|garden');
  assert.equal(live.featureOf('/v2/quest/north'), '/v2/quest/north|');
  assert.equal(live.prefixOf('/v2/quest'), '/v2/quest');
});

test('a declared `from` is an implicit first stop: the walk must pass a `from` state before the via stops', () => {
  const page = (id: string, route: string, heading: string, parent: string | null): State => ({
    id, url: `http://127.0.0.1:9${route}`, route, title: '', headings: [heading], dialogs: [], selectedTabs: [], depth: 0, entryUrl: null,
    parent, via: parent === null ? null : { type: 'click', controlKey: `link|${heading}|0`, value: null }, textLength: 0, pageHeight: 0, controls: [],
    discoveredAt: '', explored: false, actionsCapped: 0, depthCapped: false, screenshot: null, landmarks: null, stepMarkers: null, styles: null,
    contrastSamples: null, audits: null,
  });
  const chain = [page('r', '/v2/quest', 'Quest hub', null), page('a', '/v2/quest/east', 'East wing', 'r'), page('b', '/v2/quest/east/cellar', 'Wine cellar vault', 'a')];
  const reachedWith = (flow: FlowDecl): boolean => {
    const states = new Map<string, State>();
    const t = new WalkthroughTracker([flow], { states, live: new LiveFeatureMap('http://127.0.0.1:9/v2/quest/'), plateau: 25, log: quiet });
    let hit = false;
    for (const st of chain) {
      states.set(st.id, st);
      hit = t.onStateAdded(st, 0).length > 0 || hit;
    }
    return hit;
  };
  assert.equal(reachedWith(CELLAR), true, 'no from: the start state is enough');
  assert.equal(reachedWith({ ...CELLAR, from: { heading: 'East wing' } }), true, 'from passed on the way');
  assert.equal(reachedWith({ ...CELLAR, from: { heading: 'Quest hub' } }), true, 'from on the start state');
  assert.equal(reachedWith({ ...CELLAR, from: { heading: 'Nowhere' } }), false, 'from never passed');
  // from comes first: a via stop passed only before the from state does not count.
  assert.equal(reachedWith({ ...CELLAR, from: { heading: 'Wine cellar vault' }, via: [{ heading: 'East wing' }] }), false);
  assert.equal(reachedWith({ ...CELLAR, from: { heading: 'East wing' }, via: [{ heading: 'Wine cellar vault' }] }), true, 'the to state may pass the last stop');
});

/** The raw checkpoint.json: checkpointVersion is the first key and totals the last (tail readers, crawl-run-queue). */
function assertCheckpointEnds(dir: string): void {
  const text = readFileSync(join(dir, 'checkpoint.json'), 'utf8');
  const keys = Object.keys(JSON.parse(text) as object);
  assert.equal(keys[0], 'checkpointVersion');
  assert.equal(keys.at(-1), 'totals');
  assert.match(text.slice(0, 64), /^\s*\{\s*"checkpointVersion"\s*:\s*2\s*[,}]/);
  assert.match(text.slice(-120), /"totals":\{"states":\d+,"timeSec":\d+\}\}\s*$/);
}

// ---------- AC1 + AC2: publish-post through the CLI, against a full crawl ----------

let flowsRun = { runDir: '', graph: undefined as unknown as Graph };

test('AC1: `crawl --mode flows` reaches publish-post (its measure config beside the crawl config) in fewer explores than --mode full', async () => {
  const out = tmp('publish');
  const dir = tmp('publish-cfg');
  const file = join(dir, 'fixture.json');
  writeFileSync(file, JSON.stringify(cfgInput(out, '/v2/')));
  // <config dir>/<target>.measure.json beside the crawl config: the discovery loadConfig already does.
  writeFileSync(join(dir, 'fixture.measure.json'), JSON.stringify(measure([PUBLISH])));
  fx.hits.length = 0;
  const r = await runCli(['crawl', '--config', file, '--mode', 'flows']);
  assert.equal(r.code, 0, r.out);
  const runDir = r.out.match(/graph: (\S+)\/graph\.json/)?.[1];
  assert.ok(runDir, r.out);
  const graph = readGraphJson(join(runDir, 'graph.json'));
  flowsRun = { runDir, graph };
  assert.equal(graph.snapshot.mode, 'flows');
  assert.equal(graph.snapshot.status, 'complete');
  assert.match(graph.snapshot.stopReason ?? '', /^every declared flow reached/);

  const step3 = byRoute(graph, '/v2/campaigns/new/step-3');
  const wf = walksOf(runDir);
  assert.equal(wf.walkthroughsVersion, 1);
  assert.equal(wf.snapshotId, graph.snapshot.id);
  assert.equal(wf.walkthroughs.length, 1);
  const w = wf.walkthroughs[0];
  assert.equal(w.flowId, 'publish-post');
  assert.equal(w.status, 'reached');
  assert.equal(w.reachedState, step3.id);
  assert.deepEqual(w.path, chainTo(graph, step3.id));
  assert.ok(w.path.length >= 3, 'hub -> step-1 -> step-2 -> step-3');
  assert.equal(w.featureId, '/v2/campaigns|campaigns', 'the feature holding the wizard in features.json');
  assert.deepEqual(cpOf(runDir).walkthroughs, wf.walkthroughs, 'CheckpointV2.walkthroughs');

  // A full crawl of the same hub, stopped once it records step-3: the explores begun by then.
  let fullExplores = -1;
  let n = 0;
  const full = await recordCrawl(cfgFor(tmp('publish-full'), '/v2/'), {
    mode: 'full', sessionLimitSec: 3600, log: quiet,
    stopWhen: (m) => {
      if (m.startsWith('explore ')) n++;
      if (fullExplores < 0 && m.startsWith(`  + state ${step3.id} `)) fullExplores = n;
      return fullExplores >= 0;
    },
  });
  assert.ok(fullExplores > 0, `full mode recorded step-3 (${full.graph.states.length} states)`);
  assert.ok(w.statesExplored < fullExplores, `flows ${w.statesExplored} < full ${fullExplores}`);
  // Metric crawl.flows_mode_states_saved_to_goal.
  console.log(`# metric crawl.flows_mode_states_saved_to_goal = ${fullExplores} - ${w.statesExplored} = ${fullExplores - w.statesExplored}`);
});

test('AC2: Publish was never pressed: a blocked edge maps it, only GETs reached the fixture, no other risky control was pressed', () => {
  const { graph } = flowsRun;
  assert.ok(graph, 'needs the AC1 crawl');
  const step3 = byRoute(graph, '/v2/campaigns/new/step-3');
  const publish = graph.edges.filter((e) => e.from === step3.id && /Publish/.test(e.label));
  assert.equal(publish.length, 1, 'one edge for Publish');
  assert.deepEqual([publish[0].activated, publish[0].to, publish[0].risk], [false, null, 'destructive']);
  assert.ok(fx.hits.length > 0);
  assert.deepEqual(fx.hits.filter((h) => h.method !== 'GET'), [], 'only GET requests reached the fixture');
  const paths = fx.hits.map((h) => h.path);
  for (const p of RISKY_V2) assert.ok(!paths.includes(p), `${p} was requested`);
  for (const e of graph.edges.filter((x) => x.risk !== null && x.risk !== 'outbound')) assert.equal(e.activated, false, e.label);
  // Reached by observation: the step-3 state was never explored, so nothing on it was clicked.
  assert.equal(step3.explored, false);
});

// ---------- AC3: not-found ----------

test('AC3: a flow that matches nothing ends not-found when the budget runs out: reachedState null, path [], statesExplored at the end, fallbackUsed', async () => {
  const r = await recordCrawl(questCfg(tmp('ledger'), [LEDGER], { frontier: { plateau: 3 }, budget: { maxStates: 6 } }), { mode: 'flows', log: quiet });
  assert.equal(r.graph.snapshot.status, 'budget-exhausted');
  const explored = r.graph.states.filter((s) => s.explored).length;
  const [w] = walksOf(r.runDir).walkthroughs;
  assert.deepEqual(w, { flowId: 'lost-ledger', status: 'not-found', reachedState: null, path: [], statesExplored: explored, fallbackUsed: true, featureId: null });
});

// ---------- AC4: the plateau fallback ----------

let fallbackRun: Recorded;

test('AC4: after frontier.plateau explores without a better goal score the fallback raises the goal feature\'s entries, and the flow is reached', async () => {
  const cfg = questCfg(tmp('cellar'), [CELLAR], { frontier: { plateau: 3 } });
  const r = await recordCrawl(cfg, { mode: 'flows' });
  fallbackRun = r;
  const g = r.graph;
  const garden = '/v2/quest/east|garden';
  const fell = r.logs.findIndex((m) => m.includes(`walkthrough find-cellar: no better goal score in 3 explores; fallback expands feature ${garden}`));
  assert.ok(fell >= 0, r.logs.join('\n'));
  // The decoy tour was followed until the plateau.
  const tour = r.explore.map((id) => routeOf(g, id)).filter((x) => x.includes('cellar-tour'));
  assert.ok(tour.length >= 3, `explored ${tour.join(', ')}`);
  // The checkpoints just before and just after the fallback: every queued Garden entry now has
  // parts.goal = weights.goal (1); the others kept theirs.
  const k = r.logs.slice(0, fell).filter((m) => m.startsWith('explore ')).length;
  const before = r.cps[k - 1].frontier.entries;
  const afterE = r.cps[k].frontier.entries;
  const route = (e: FrontierEntry): string => routeOf(g, e.stateId);
  const inGarden = (e: FrontierEntry): boolean => route(e).startsWith('/v2/quest/east');
  assert.ok(afterE.some(inGarden), 'Garden entries were queued');
  for (const e of afterE) {
    if (inGarden(e)) assert.equal(e.parts.goal, 1, route(e));
    else {
      const was = before.find((x) => x.stateId === e.stateId);
      if (was) assert.equal(e.parts.goal, was.parts.goal, route(e));
    }
  }
  assert.ok(before.filter(inGarden).some((e) => e.parts.goal !== 1), 'the fallback changed the Garden scores');
  // Full-mode order within the feature: the shallower Side door passage goes first, and the cellar follows.
  assert.equal(route(afterE[0]), '/v2/quest/east/passage');
  const cellar = byRoute(g, '/v2/quest/east/cellar');
  const [w] = walksOf(r.runDir).walkthroughs;
  assert.deepEqual([w.status, w.reachedState, w.fallbackUsed, w.featureId], ['reached', cellar.id, true, garden]);
  assert.deepEqual(w.path, chainTo(g, cellar.id));
  // statesExplored: the explores begun when the cellar was found, the passage's included.
  assert.equal(routeOf(g, cellar.parent!), '/v2/quest/east/passage');
  assert.equal(w.statesExplored, r.explore.indexOf(cellar.parent!) + 1);
  assert.equal(g.snapshot.status, 'complete');
  assert.deepEqual(cpOf(r.runDir).flowProgress, [{ flowId: 'find-cellar', stale: 3, fallback: true, fallbackFeature: garden, fallbackPrefix: '/v2/quest/east' }]);
  assertCheckpointEnds(r.runDir);
  // Without the fallback (a plateau the crawl never reaches) the same flow costs more explores.
  const slow = await recordCrawl(questCfg(tmp('cellar-slow'), [CELLAR], { frontier: { plateau: 1000 } }), { mode: 'flows', log: quiet });
  const [ws] = walksOf(slow.runDir).walkthroughs;
  assert.equal(ws.status, 'reached');
  assert.equal(ws.fallbackUsed, false);
  assert.ok(ws.statesExplored > w.statesExplored, `no fallback ${ws.statesExplored} > fallback ${w.statesExplored}`);
});

// ---------- AC5: --flows-first ----------

test('AC5: --mode full --flows-first: phase flows until the flows are reached or their fallbacks exhausted, then full; unreached flows stay pending until the full phase ends', async () => {
  const cfg = questCfg(tmp('ff'), [CELLAR, LEDGER], { frontier: { plateau: 3 }, budget: { maxDepth: 1 } });
  const sessions: Recorded[] = [];
  let runDir: string | undefined;
  for (let i = 0; i < 20; i++) {
    const r = await recordCrawl(cfg, { mode: 'full', flowsFirst: true, sessionLimitSec: 600, chunkMaxNewStates: 4, resumeDir: runDir, log: quiet });
    sessions.push(r);
    runDir = r.runDir;
    if (r.graph.snapshot.status !== 'interrupted') break;
    // Between sessions: unreached flows are pending while the frontier still holds work.
    const cp = cpOf(runDir);
    assert.ok(cp.frontier.entries.length > 0);
    assert.equal(cp.walkthroughs!.find((w) => w.flowId === 'lost-ledger')!.status, 'pending');
  }
  assert.ok(sessions.length > 1, 'several sessions');
  const last = sessions.at(-1)!;
  assert.equal(last.graph.snapshot.status, 'complete');
  assert.equal(last.graph.snapshot.mode, 'full');
  const g = last.graph;
  const cps = sessions.flatMap((s) => s.cps);
  const phases = cps.map((c) => c.phase);
  const firstFull = phases.indexOf('full');
  assert.ok(firstFull > 0, phases.join(','));
  assert.ok(phases.slice(0, firstFull).every((p) => p === 'flows') && phases.slice(firstFull).every((p) => p === 'full'), phases.join(','));
  // The turn: find-cellar reached, and lost-ledger in fallback with nothing of its feature queued.
  const live = new LiveFeatureMap(cfg.startUrl);
  const queuedIn = (c: CheckpointV2, prefix: string | null): boolean => prefix !== null && c.frontier.entries.some((e) => live.prefixOf(routeOf(g, e.stateId)) === prefix);
  const done = (c: CheckpointV2): boolean => {
    const cellar = c.walkthroughs!.find((w) => w.flowId === 'find-cellar')!;
    const ledger = c.flowProgress!.find((p) => p.flowId === 'lost-ledger')!;
    return cellar.status === 'reached' && ledger.fallback && !queuedIn(c, ledger.fallbackPrefix);
  };
  assert.ok(done(cps[firstFull]), 'the flows phase ended with every flow reached or its fallback exhausted');
  assert.ok(cps.slice(0, firstFull).every((c) => !done(c)), 'and not before');
  // The full phase scores no goal.
  for (const c of cps.slice(firstFull)) for (const e of c.frontier.entries) assert.equal(e.parts.goal, 0);
  // lost-ledger: pending at every checkpoint before the end, not-found once the full phase ended with an empty frontier.
  for (const c of cps) assert.equal(c.walkthroughs!.find((w) => w.flowId === 'lost-ledger')!.status, 'pending');
  assert.deepEqual(cpOf(last.runDir).frontier.entries, []);
  assertCheckpointEnds(last.runDir);
  const walks = walksOf(last.runDir).walkthroughs;
  assert.deepEqual(walks.map((w) => [w.flowId, w.status]), [['find-cellar', 'reached'], ['lost-ledger', 'not-found']]);
  assert.equal(walks[1].statesExplored, g.states.filter((s) => s.explored).length);
  // AC8 (--flows-first): maxDepth 1 is only a penalty.
  assert.ok(g.states.some((s) => s.depth > 1));
  assert.ok(g.states.every((s) => !s.depthCapped));
});

// ---------- AC6: resume equivalence, determinism, no flows ----------

test('AC6: a flows crawl stopped after its 3rd explore and resumed equals an uninterrupted one (walkthroughs, explore order, graph)', async () => {
  assert.ok(fallbackRun, 'needs the AC4 crawl as the reference');
  const cfg = questCfg(tmp('resume'), [CELLAR], { frontier: { plateau: 3 } });
  const a = await recordCrawl(cfg, { mode: 'flows', log: quiet, stopAfterExplores: 3 });
  assert.equal(a.graph.snapshot.status, 'interrupted');
  const mid = cpOf(a.runDir);
  assert.equal(mid.walkthroughs![0].status, 'pending');
  assert.ok(mid.flowProgress, 'plateau progress is in the checkpoint');
  const b = await recordCrawl(cfg, { mode: 'flows', log: quiet, resumeDir: a.runDir });
  assert.equal(b.graph.snapshot.status, 'complete');
  // The stopped explore is explored again first on resume.
  assert.deepEqual([...a.explore.slice(0, -1), ...b.explore], fallbackRun.explore);
  assert.deepEqual(walksOf(b.runDir).walkthroughs, walksOf(fallbackRun.runDir).walkthroughs);
  assert.deepEqual(timeless(b.graph), timeless(fallbackRun.graph));
  assert.deepEqual(cpOf(b.runDir).flowProgress, cpOf(fallbackRun.runDir).flowProgress);
});

test('AC6: two identical flows crawls give identical explore orders', async () => {
  const cfg = (n: string): CrawlConfig => questCfg(tmp(n), [CELLAR, LEDGER], { frontier: { plateau: 3 }, budget: { maxStates: 10 } });
  const a = await recordCrawl(cfg('det-a'), { mode: 'flows', log: quiet });
  const b = await recordCrawl(cfg('det-b'), { mode: 'flows', log: quiet });
  assert.deepEqual(a.explore, b.explore);
  assert.deepEqual(walksOf(a.runDir).walkthroughs, walksOf(b.runDir).walkthroughs);
  assert.deepEqual(a.cps.map((c) => c.frontier.entries), b.cps.map((c) => c.frontier.entries));
});

test('AC6: with no declared flows, --mode flows has every goal part 0 and explores in bounded order', async () => {
  const flows = await recordCrawl(cfgFor(tmp('noflows'), '/v2/quest/', { budget: { maxDepth: 10 } }), { mode: 'flows' });
  const bounded = await recordCrawl(cfgFor(tmp('noflows-b'), '/v2/quest/', { budget: { maxDepth: 10 } }), { log: quiet });
  assert.ok(flows.logs.includes('walkthroughs: no declared flows to walk; flows mode orders like bounded'));
  for (const c of flows.cps) for (const e of c.frontier.entries) assert.equal(e.parts.goal, 0);
  assert.ok(flows.explore.length > 5);
  assert.deepEqual(flows.explore, bounded.explore);
  assert.deepEqual(walksOf(flows.runDir).walkthroughs, []);
  assert.equal(flows.graph.snapshot.status, 'complete');
});

// ---------- AC7: artifacts at finish ----------

test('AC7: every mode writes features.json at finish; flows modes write walkthroughs.json; loadWalkthroughs reads it (null when absent); a joined flow is never walked and logged once', async () => {
  const out = tmp('artifacts');
  const flows = [CELLAR, JOINED];
  const bounded = await recordCrawl(questCfg(out, flows, { budget: { maxStates: 4 } }), { log: quiet });
  const full = await recordCrawl(questCfg(out, flows), { mode: 'full', sessionLimitSec: 600, totals: { states: 4, timeSec: null }, log: quiet });
  const walk = await recordCrawl(questCfg(out, flows, { frontier: { plateau: 3 } }), { mode: 'flows' });
  for (const r of [bounded, full, walk]) {
    const f = featuresOf(r.runDir);
    assert.equal(f.featuresVersion, 1);
    assert.equal(f.snapshotId, r.graph.snapshot.id);
  }
  assert.ok(!existsSync(join(bounded.runDir, 'walkthroughs.json')));
  assert.ok(!existsSync(join(full.runDir, 'walkthroughs.json')));
  const wf = walksOf(walk.runDir);
  assert.deepEqual(wf.walkthroughs.map((w) => w.flowId), ['find-cellar'], 'the joined flow is not walked');
  assert.equal(walk.logs.filter((m) => m.includes('joined flow cross-role not walked')).length, 1);
  // Feature.flows from the walkthroughs.
  const garden = featuresOf(walk.runDir).features.find((x) => x.id === '/v2/quest/east|garden')!;
  assert.deepEqual(garden.flows, ['find-cellar']);
  // loadWalkthroughs through the read library.
  const api = createReadApi({ runsRoot: out, home: tmp('home') });
  assert.deepEqual(api.loadWalkthroughs(walk.graph.snapshot.id), wf);
  assert.equal(api.loadWalkthroughs(bounded.graph.snapshot.id), null);
  assert.ok(readdirSync(walk.runDir).includes('walkthroughs.json'));
});

// ---------- AC8: maxDepth is a penalty, coverage follows the one rule ----------

test('AC8: a flows crawl with maxDepth 1 sets no depthCapped, and features.json coverage follows the one rule', async () => {
  const r = await recordCrawl(questCfg(tmp('depth1'), [LEDGER], { frontier: { plateau: 3 }, budget: { maxDepth: 1, maxStates: 9 } }), { mode: 'flows', log: quiet });
  const g = r.graph;
  assert.ok(g.states.some((s) => s.depth > 1), 'expanded past maxDepth 1');
  assert.ok(g.states.every((s) => !s.depthCapped));
  const byId = new Map(g.states.map((s) => [s.id, s]));
  const f = featuresOf(r.runDir);
  assert.ok(f.features.length > 0);
  const rule = (s: State): string => (!s.explored ? 'unexplored' : s.actionsCapped > 0 || s.depthCapped ? 'partial' : 'complete');
  for (const feat of f.features) {
    const states = feat.states.map((id) => byId.get(id)!);
    for (const s of states) assert.equal(stateCoverage(s), rule(s));
    const count = (k: string): number => states.filter((s) => rule(s) === k).length;
    assert.deepEqual([feat.coverage.complete, feat.coverage.partial, feat.coverage.unexplored], [count('complete'), count('partial'), count('unexplored')], feat.id);
  }
});

// ---------- AC9: {feature} priority rules ----------

test('AC9: a {feature} priority rule adds its weight to states whose live feature is its id (bounded crawl)', async () => {
  const garden = '/v2/quest/east|garden';
  const cfg = cfgFor(tmp('feature-rule'), '/v2/quest/', { priorityRules: [{ match: { feature: garden }, weight: 10 }] });
  const r = await recordCrawl(cfg, { log: quiet });
  const g = r.graph;
  const live = new LiveFeatureMap(cfg.startUrl);
  for (const s of g.states) live.observe(s);
  let seen = 0;
  for (const c of r.cps) {
    for (const e of c.frontier.entries) {
      const route = routeOf(g, e.stateId);
      assert.equal(e.parts.user, live.featureOf(route) === garden ? 10 : 0, route);
      if (e.parts.user === 10) seen++;
    }
  }
  assert.ok(seen > 0, 'Garden entries were scored');
  // The Garden subtree is explored before the other wings.
  const routes = r.explore.map((id) => routeOf(g, id));
  assert.equal(routes[1], '/v2/quest/east');
  assert.ok(routes.indexOf('/v2/quest/east/passage') < routes.indexOf('/v2/quest/north'));
  // configHash counts the rule; a default plateau stays out of it, another one counts.
  assert.notEqual(configHash(cfg), configHash(cfgFor(tmp('x'), '/v2/quest/')));
  assert.equal(configHash(cfgFor(tmp('x'), '/v2/quest/', { frontier: { plateau: 25 } })), configHash(cfgFor(tmp('y'), '/v2/quest/')));
  assert.notEqual(configHash(cfgFor(tmp('x'), '/v2/quest/', { frontier: { plateau: 3 } })), configHash(cfgFor(tmp('y'), '/v2/quest/')));
});

test('the shared crawl argv validator (crawl, queue add, the worker) takes --mode flows and --flows-first; its canonical argv keeps --flows-first bare', () => {
  const ff = parseCrawlArgv(['--config=x.json', '--mode=full', '--session-limit=60', '--flows-first'], { queued: true });
  assert.deepEqual([ff.mode, ff.flowsFirst], ['full', true]);
  const canon = canonicalCrawlArgv(ff);
  assert.ok(canon.includes('--flows-first'));
  assert.ok(!canon.some((a) => a.startsWith('--flows-first=')));
  const again = parseCrawlArgv(canon, { queued: true });
  assert.equal(again.flowsFirst, true);
  assert.deepEqual(canonicalCrawlArgv(again), canon, 'canonical is a fixed point (the worker re-checks it byte for byte)');
  const flows = parseCrawlArgv(['--config=x.json', '--mode=flows', '--max-states=9']);
  assert.deepEqual([flows.mode, flows.flowsFirst, flows.budget.maxStates], ['flows', false, 9]);
  assert.ok(!canonicalCrawlArgv(flows).some((a) => a.startsWith('--flows-first')));
  for (const argv of [['--config=x.json', '--flows-first'], ['--config=x.json', '--mode=flows', '--flows-first'], ['--config=x.json', '--mode=sideways']]) {
    assert.throws(() => parseCrawlArgv(argv), CrawlModeError, argv.join(' '));
  }
});

// ---------- the hard ceiling (SEC MOD-7) ----------

test('flows mode stops new states at min(maxStates, budget.hardMaxStates); an invalid ceiling is refused', async () => {
  const r = await recordCrawl(questCfg(tmp('ceiling'), [LEDGER], { frontier: { plateau: 3 }, budget: { maxStates: 60, hardMaxStates: 3 } }), { mode: 'flows', log: quiet });
  assert.equal(r.graph.states.length, 3);
  assert.ok(r.graph.edges.some((e) => e.note === 'budget:max-states'), 'further states were skipped');
  assert.equal(r.graph.snapshot.status, 'budget-exhausted');
  assertCheckpointEnds(r.runDir);
  // maxStates below the ceiling still caps first.
  const m = await recordCrawl(questCfg(tmp('ceiling-max'), [LEDGER], { frontier: { plateau: 3 }, budget: { maxStates: 2, hardMaxStates: 50 } }), { mode: 'flows', log: quiet });
  assert.equal(m.graph.states.length, 2);
  const cfg = questCfg(tmp('ceiling-bad'), [LEDGER]);
  for (const hardMaxStates of [0, Infinity, 2_000_000, null]) {
    assert.throws(() => new Crawler({ config: { ...cfg, budget: { ...cfg.budget, hardMaxStates } } as CrawlConfig, viewport: 'desktop', mode: 'flows', log: quiet }), ConfigError, String(hardMaxStates));
  }
});

// ---------- mode rules ----------

const setOpts = (config: CrawlConfig, over: Partial<CrawlSetOptions> = {}): CrawlSetOptions & { log: (m: string) => void } => ({
  config, viewports: ['desktop'], mode: 'bounded', flowsFirst: false, resumeSetId: null, member: null, sessionLimitSec: null,
  totals: { states: null, timeSec: null }, log: quiet, ...over,
});

test('mode rules: flows takes bounded budgets; --flows-first needs --mode full; a --flows-first checkpoint resumes only with it', async () => {
  assert.doesNotThrow(() => checkModeOptions('flows', {}));
  assert.doesNotThrow(() => checkModeOptions('flows', { sessionLimitSec: 30 }));
  assert.doesNotThrow(() => checkModeOptions('full', { sessionLimitSec: 30, flowsFirst: true }));
  for (const [mode, o, msg] of [
    ['flows', { chunkMaxNewStates: 2 }, /--chunk-states needs --mode full/],
    ['flows', { totals: { states: 5, timeSec: null } }, /--total-states and --total-time need --mode full \(flows mode/],
    ['flows', { flowsFirst: true }, /--flows-first needs --mode full/],
    ['bounded', { flowsFirst: true }, /--flows-first needs --mode full/],
    ['sideways', {}, /--mode must be bounded, full or flows/],
  ] as [never, Parameters<typeof checkModeOptions>[1], RegExp][]) {
    assert.throws(() => checkModeOptions(mode, o), (e: unknown) => e instanceof CrawlModeError && msg.test(e.message), String(msg));
  }
  // The CLI refuses before the lock (exit 2).
  const out = tmp('cli-rules');
  const file = join(tmp('cli-rules-cfg'), 'fixture.json');
  writeFileSync(file, JSON.stringify(cfgInput(out, '/v2/quest/')));
  fx.hits.length = 0;
  for (const [args, msg] of [
    [['--flows-first'], /--flows-first needs --mode full/],
    [['--mode', 'flows', '--flows-first'], /--flows-first needs --mode full/],
    [['--mode', 'flows', '--total-states', '3'], /--total-states and --total-time need --mode full/],
  ] as [string[], RegExp][]) {
    const r = await runCli(['crawl', '--config', file, ...args]);
    assert.equal(r.code, 2, `${args.join(' ')}: ${r.out}`);
    assert.match(r.out, msg);
  }
  assert.deepEqual(readdirSync(out), []);
  assert.equal(fx.hits.length, 0);
  // A --flows-first checkpoint (phase non-null) is refused without --flows-first, and a plain full one with it.
  const cfg = questCfg(tmp('ff-resume'), [LEDGER], { frontier: { plateau: 3 } });
  const ff = await recordCrawl(cfg, { mode: 'full', flowsFirst: true, sessionLimitSec: 600, chunkMaxNewStates: 2, log: quiet });
  assert.equal(ff.graph.snapshot.status, 'interrupted');
  await assert.rejects(new Crawler({ config: cfg, viewport: 'desktop', mode: 'full', sessionLimitSec: 600, resumeDir: ff.runDir, log: quiet }).run(),
    (e: unknown) => e instanceof CrawlModeError && /crawled with --flows-first \(phase flows\); resume it with --flows-first/.test(e.message));
  const plain = await recordCrawl(cfg, { mode: 'full', sessionLimitSec: 600, chunkMaxNewStates: 2, log: quiet });
  await assert.rejects(new Crawler({ config: cfg, viewport: 'desktop', mode: 'full', flowsFirst: true, sessionLimitSec: 600, resumeDir: plain.runDir, log: quiet }).run(),
    (e: unknown) => e instanceof CrawlModeError && /crawled without --flows-first/.test(e.message));
  // runCrawlSet passes flowsFirst and mode flows to its members, and records the mode.
  const seen: CrawlOptions[] = [];
  const deps = { crawl: async (o: CrawlOptions) => { seen.push(o); return new Crawler({ ...o, log: quiet }).run(); } };
  const m = await runCrawlSet(setOpts(questCfg(tmp('set-flows'), [LEDGER], { frontier: { plateau: 3 }, budget: { maxStates: 3 } }), { mode: 'flows' }), deps);
  assert.equal(m.mode, 'flows');
  assert.deepEqual([seen[0].mode, seen[0].flowsFirst], ['flows', false]);
  const m2 = await runCrawlSet(setOpts(questCfg(tmp('set-ff'), [LEDGER], { frontier: { plateau: 3 } }), { mode: 'full', flowsFirst: true, sessionLimitSec: 600, totals: { states: 3, timeSec: null } }), deps);
  assert.deepEqual([seen[1].mode, seen[1].flowsFirst, m2.mode], ['full', true, 'full']);
  assert.ok(existsSync(join(m2.members[0].runDir!, 'walkthroughs.json')));
});
