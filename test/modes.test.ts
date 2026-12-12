// crawl-mode-full (D10): `--mode bounded|full`, per-chunk and overall budgets, soft maxDepth and the
// one chunk counter (CheckpointV2.chunk.completed). Fixture crawls in both modes, no network.
// Spec: .pHive/epics/ui-complexity-scoring/specs/crawl-mode-full.feature
//
// The fixture here serves its own robots.txt, which disallows /about?from= for the crawler, and the
// main config excludes ^/tall, so the full-mode safety crawl meets a robots edge and an excluded edge.
// The CLI runs as a child process with an argument array (no shell).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { buildConfig, ConfigError, DEFAULTS, type CrawlConfig } from '../src/config.ts';
import { Crawler, stringLimitOf, type CrawlOptions } from '../src/crawler.ts';
import { runCrawlSet, type CrawlSetOptions } from '../src/crawl/crawl-set.ts';
import { CrawlModeError, type CheckpointV2, type FrontierEntry } from '../src/crawl/frontier.ts';
import { acquireLock, acquireLockHandle } from '../src/lock.ts';
import { validateMeasureConfig, type MeasureConfig } from '../src/measure/config.ts';
import type { Graph } from '../src/model.ts';
import { MAX_JSON_CHARS, readGraphJson } from '../src/store.ts';
import { closeServer, listen, startFixture, type Fixture } from './fixtures/server.ts';
import { untimedAudits } from './helpers.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ROBOTS = ['User-agent: Ariadne-crawler', 'Disallow: /about?from=', ''].join('\n');

let fx: Fixture;
let LOCK = '';
const savedLock = process.env.ARIADNE_LOCK;
before(async () => {
  fx = await startFixture({ robots: { body: ROBOTS } });
  LOCK = join(mkdtempSync(join(tmpdir(), 'ariadne-modes-lock-')), 'crawl.lock');
  process.env.ARIADNE_LOCK = LOCK; // never the machine lock
});
after(async () => {
  await fx.close();
  if (savedLock === undefined) delete process.env.ARIADNE_LOCK;
  else process.env.ARIADNE_LOCK = savedLock;
});

const tmp = (name: string): string => mkdtempSync(join(tmpdir(), `ariadne-modes-${name}-`));
const quiet = (): void => {};

/** The crawl config as a file would hold it. maxDepth 1: a hard prune in bounded mode, a penalty in full mode. */
function cfgInput(outDir: string, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    target: 'fixture',
    startUrl: fx.url,
    politeness: { actionDelayMs: 250, settleTimeoutMs: 1500, navigationTimeoutMs: 10000, maxLoadAvg: 0, loadWaitSec: 1 },
    excludeRoutes: ['^/tall'],
    outDir,
    ...over,
    budget: { maxStates: 30, maxDepth: 1, timeLimitSec: 300, perRouteCap: 6, maxActionsPerState: 40, maxSelectOptions: 2, ...(over.budget as object | undefined) },
  };
}
const cfgFor = (outDir: string, over: Record<string, unknown> = {}): CrawlConfig => buildConfig(cfgInput(outDir, over) as Parameters<typeof buildConfig>[0]);
/** The /depth section (test/fixtures/pages/depth.ts): six states, at most two actions each, depths 0-3. */
const depthCfg = (outDir: string, budget: Record<string, unknown> = {}): CrawlConfig => cfgFor(outDir, { startUrl: `${fx.url}depth`, budget });

/** Full mode with a session limit far beyond any test: a session ends only when a test says so. */
const FULL = { mode: 'full', sessionLimitSec: 3600 } as const;

interface Recorded {
  graph: Graph; runDir: string; logs: string[];
  /** State ids in the order their explore began. */
  explore: string[];
  /** frontier.entries of checkpoint.json as each explore began. */
  frontiers: FrontierEntry[][];
}

const cpOf = (dir: string): CheckpointV2 => JSON.parse(readFileSync(join(dir, 'checkpoint.json'), 'utf8')) as CheckpointV2;
const chunkOf = (dir: string): [number, number] => {
  const { index, completed } = cpOf(dir).chunk;
  return [index, completed];
};

/** One crawl session, recording explores and the frontier on disk at each. */
async function recordCrawl(config: CrawlConfig, over: Partial<CrawlOptions> & { stopAfterExplores?: number; onLog?: (m: string, rec: Recorded) => void } = {}): Promise<Recorded> {
  const rec: Recorded = { graph: undefined as unknown as Graph, runDir: over.resumeDir ?? '', logs: [], explore: [], frontiers: [] };
  const c: Crawler = new Crawler({
    config, viewport: 'desktop', ...over,
    onRunDir: (_id, dir) => { rec.runDir = dir; },
    log: (m) => {
      rec.logs.push(m);
      const x = /^explore (\S+) /.exec(m);
      if (x) {
        rec.explore.push(x[1]);
        rec.frontiers.push(cpOf(rec.runDir).frontier.entries);
      }
      over.onLog?.(m, rec);
      if (x && over.stopAfterExplores === rec.explore.length) c.requestStop();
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

interface CliRun { code: number | null; out: string }

function runCli(args: string[], env: Record<string, string> = {}): Promise<CliRun> {
  const e: NodeJS.ProcessEnv = { ...process.env, ARIADNE_LOCK: LOCK, ...env };
  delete e.NODE_TEST_CONTEXT;
  delete e.ARIADNE_RUNS;
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/cli.ts', ...args], { cwd: REPO, env: e, shell: false });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  return new Promise((r) => child.on('close', (code) => r({ code, out })));
}

/** Writes the config to <new temp dir>/fixture.json and returns the path. */
function cfgFile(input: Record<string, unknown>): string {
  const file = join(tmp('cfg'), 'fixture.json');
  writeFileSync(file, JSON.stringify(input));
  return file;
}

// ---------- AC7 + AC9: one uninterrupted full-mode crawl (also AC6's reference) ----------

let U: Recorded;
let uConfig: CrawlConfig;

test('AC7/AC9: a full crawl to completion expands past maxDepth, never depth-caps, scores depthPenalty x depth, and keeps every safety rule', async () => {
  const out = tmp('full');
  uConfig = cfgFor(out);
  fx.hits.length = 0;
  U = await recordCrawl(uConfig, { ...FULL });
  const g = U.graph;
  assert.equal(g.snapshot.status, 'complete', g.snapshot.stopReason ?? '');
  assert.equal(g.snapshot.mode, 'full');
  const cp = cpOf(U.runDir);
  assert.equal(cp.mode, 'full');
  assert.deepEqual(cp.frontier.entries, []);
  assert.deepEqual([cp.chunk.index, cp.chunk.completed], [1, 1], 'one session, finished by the empty frontier');
  assert.deepEqual(cp.totals, { states: g.states.length, timeSec: cp.graph.snapshot.stats.elapsedSec });
  // Snapshot.mode round-trips through graph.json and graph.sqlite.
  assert.equal(readGraphJson(join(U.runDir, 'graph.json')).snapshot.mode, 'full');
  const db = new DatabaseSync(join(U.runDir, 'graph.sqlite'));
  try {
    assert.equal((db.prepare('SELECT mode FROM snapshots').get() as { mode: string }).mode, 'full');
  } finally {
    db.close();
  }

  // AC7, soft maxDepth (1 here): deeper states exist and were expanded; nothing was depth-capped.
  assert.ok(g.states.some((s) => s.depth > 1), `depths ${g.states.map((s) => s.depth)}`);
  const deepExpanded = g.states.filter((s) => s.depth >= 1 && s.explored && g.edges.some((e) => e.from === s.id && e.activated));
  assert.ok(deepExpanded.length > 0, 'a state at depth >= maxDepth had its actions performed');
  assert.deepEqual(U.logs.filter((m) => m.includes('depth cap')), [], 'no depth-cap log line');
  assert.ok(g.states.every((s) => s.depthCapped === false), 'no state is depthCapped in full mode');
  // The frontier scores with the configured weights (effectiveWeights('full')): depthPenalty x depth, novelty on.
  const w = uConfig.frontier;
  const entries = U.frontiers.flat();
  assert.ok(entries.length > 0);
  for (const e of entries) {
    assert.equal(e.parts.depthPenalty, w.depthPenalty * e.depth, JSON.stringify(e));
    assert.ok(e.parts.novelty === 0 || e.parts.novelty === w.novelty, JSON.stringify(e));
  }
  assert.ok(entries.some((e) => e.depth >= 1 && e.parts.depthPenalty > 0), 'a deeper entry carries a depth penalty');
  assert.ok(entries.some((e) => e.parts.novelty === w.novelty), 'novelty is on in full mode');

  // AC9, crawl safety in full mode.
  const perRoute = new Map<string, number>();
  for (const s of g.states) perRoute.set(s.route, (perRoute.get(s.route) ?? 0) + 1);
  for (const [route, n] of perRoute) assert.ok(n <= uConfig.budget.perRouteCap, `${route}: ${n} states`);
  assert.ok(g.states.every((s) => !/^\/tall/.test(s.route)), 'no state on an excluded route');
  assert.ok(g.edges.some((e) => e.risk === 'excluded' && e.to === null && /\/tall/.test(e.targetUrl ?? '')), 'the link to /tall is an excluded edge');
  assert.ok(g.edges.some((e) => e.risk === 'robots' && e.to === null && /\/about\?from=/.test(e.targetUrl ?? '')), 'the robots-disallowed link is a robots edge');
  assert.ok(!fx.hits.some((h) => h.path === '/about' && h.search.startsWith('?from=')), 'a robots-disallowed URL was requested');
  assert.ok(!fx.hits.some((h) => h.path.startsWith('/tall')), 'an excluded route was requested');
  for (const p of ['/deleted', '/signup-done', '/checkout']) assert.ok(!fx.hits.some((h) => h.path === p), `${p} was requested`);
  assert.ok(fx.hits.every((h) => h.method === 'GET'), `only GET requests: ${fx.hits.filter((h) => h.method !== 'GET').map((h) => `${h.method} ${h.path}`)}`);
  const blocked = g.edges.filter((e) => !e.activated && e.risk);
  const labels = blocked.map((e) => e.label).join('\n');
  for (const n of ['Delete everything', 'Partner site', 'Get started', 'Checkout']) assert.match(labels, new RegExp(n));
  assert.ok(blocked.every((e) => e.to === null), 'risky edges lead nowhere: never pressed');
});

let boundedRunDir = '';

test('AC7: the same fixture in bounded mode with maxDepth 1 depth-caps, and marks those states depthCapped', async () => {
  const r = await recordCrawl(cfgFor(tmp('bounded')));
  assert.equal(r.graph.snapshot.mode, 'bounded');
  assert.equal(cpOf(r.runDir).mode, 'bounded');
  assert.deepEqual(chunkOf(r.runDir), [0, 0], 'chunks are counted in full mode only');
  const capped = r.graph.states.filter((s) => s.depthCapped);
  assert.ok(capped.length > 0, 'some states are depth-capped');
  assert.ok(capped.every((s) => s.depth >= 1));
  assert.ok(r.logs.includes('  depth cap 1: not expanding'));
  assert.ok(r.graph.states.every((s) => s.depth <= 1), 'nothing past maxDepth is discovered');
  assert.ok(r.graph.states.length < U.graph.states.length, `${r.graph.states.length} bounded vs ${U.graph.states.length} full`);
  // The bounded frontier ignores novelty and depthPenalty (effectiveWeights('bounded')).
  assert.ok(r.frontiers.flat().every((e) => e.parts.novelty === 0 && e.parts.depthPenalty === 0));
  boundedRunDir = r.runDir;
});

// ---------- AC5 + AC6: three forced sessions ----------

test('AC5/AC6: three sessions (session limit, session limit, empty frontier) count chunk.index 1,2,3 and chunk.completed 1,2,3, and end in the uninterrupted graph', async () => {
  const cfg = cfgFor(tmp('chunks'));
  let runDir: string | undefined;
  const sessions: Recorded[] = [];
  for (let i = 0; i < 3; i++) {
    // Sessions 1 and 2: the clock jumps past the session limit as the 4th explore of the session
    // begins, so that state is cut short before its first navigation. Session 3 runs to the end.
    let jumped = false;
    const r = await recordCrawl(cfg, {
      ...FULL, resumeDir: runDir,
      now: () => Date.now() + (jumped ? 3_700_000 : 0),
      onLog: (m, rec) => { if (i < 2 && /^explore /.test(m) && rec.explore.length === 4) jumped = true; },
    });
    runDir = r.runDir;
    sessions.push(r);
    const s = r.graph.snapshot;
    if (i < 2) {
      assert.equal(s.status, 'interrupted', `session ${i + 1}`);
      assert.match(s.stopReason ?? '', /^session limit 3600s/);
      assert.equal(cpOf(runDir).frontier.entries[0].stateId, r.explore[3], 'the cut-short state stays the head');
    } else {
      assert.equal(s.status, 'complete');
      assert.deepEqual(cpOf(runDir).frontier.entries, []);
    }
    assert.deepEqual(chunkOf(runDir), [i + 1, i + 1], `after session ${i + 1}`);
    assert.equal(cpOf(runDir).mode, 'full');
  }
  // Each cut-short explore is redone first by the next session: the order is the uninterrupted one.
  const order = [...sessions[0].explore.slice(0, 3), ...sessions[1].explore.slice(0, 3), ...sessions[2].explore];
  assert.deepEqual(order, U.explore);
  assert.deepEqual(timeless(sessions[2].graph), timeless(U.graph));
  // timeLimitSec (300) is ignored: the jumped clock put far more than that on this crawl.
  assert.ok(sessions[2].graph.snapshot.stats.elapsedSec > uConfig.budget.timeLimitSec);
});

test('AC5: a session stopped by requestStop (SIGINT) or by an error leaves chunk.completed unchanged; chunk.index still rises', async () => {
  const cfg = depthCfg(tmp('stops'));
  const s1 = await recordCrawl(cfg, { ...FULL, chunkMaxNewStates: 1 });
  assert.equal(s1.graph.snapshot.status, 'interrupted');
  assert.deepEqual(chunkOf(s1.runDir), [1, 1], 'a session ended by the chunk state cap is finished');
  const dir = s1.runDir;

  const s2 = await recordCrawl(cfg, { ...FULL, resumeDir: dir, stopAfterExplores: 1 });
  assert.equal(s2.graph.snapshot.status, 'interrupted');
  assert.equal(s2.graph.snapshot.stopReason, 'stop requested');
  assert.deepEqual(chunkOf(dir), [2, 1], 'a stop request does not count');

  await assert.rejects(new Crawler({
    config: cfg, viewport: 'desktop', ...FULL, resumeDir: dir,
    log: (m) => { if (m.startsWith('explore ')) throw new Error('boom'); },
  }).run(), /boom/);
  assert.equal(cpOf(dir).graph.snapshot.status, 'interrupted');
  assert.equal(cpOf(dir).graph.snapshot.stopReason, 'error: boom');
  assert.deepEqual(chunkOf(dir), [3, 1], 'an error does not count');

  const s4 = await recordCrawl(cfg, { ...FULL, resumeDir: dir });
  assert.equal(s4.graph.snapshot.status, 'complete');
  assert.deepEqual(chunkOf(dir), [4, 2]);
});

// ---------- AC4: --chunk-states ----------

test('AC4: --chunk-states 2 ends the session after exactly 2 new states, interrupted, and chunk.completed rises by exactly 1', async () => {
  const cfg = depthCfg(tmp('chunk-states'));
  const s1 = await recordCrawl(cfg, { ...FULL, chunkMaxNewStates: 2 });
  assert.equal(s1.graph.snapshot.status, 'interrupted');
  assert.equal(s1.graph.snapshot.stopReason, 'chunk states 2 (resume to continue)');
  // The cap counts what chunk.usage.newStates counts: in a new snapshot's first session, the start state too.
  assert.equal(s1.graph.states.length, 2, 'the root and 1 more: 2 new states');
  const cp1 = cpOf(s1.runDir);
  assert.deepEqual([cp1.chunk.index, cp1.chunk.completed, cp1.chunk.usage.newStates], [1, 1, 2]);
  assert.ok(cp1.frontier.entries.length > 0, 'resumable: the frontier is not empty');

  const s2 = await recordCrawl(cfg, { ...FULL, resumeDir: s1.runDir, chunkMaxNewStates: 2 });
  assert.equal(s2.graph.snapshot.status, 'interrupted');
  assert.equal(s2.graph.snapshot.stopReason, 'chunk states 2 (resume to continue)');
  assert.equal(s2.graph.states.length, 4, 'exactly 2 new states in the resumed session');
  const cp2 = cpOf(s1.runDir);
  assert.deepEqual([cp2.chunk.index, cp2.chunk.completed, cp2.chunk.usage.newStates], [2, 2, 2], 'completed rose by exactly 1');

  const s3 = await recordCrawl(cfg, { ...FULL, resumeDir: s1.runDir });
  assert.equal(s3.graph.snapshot.status, 'complete');
  assert.equal(s3.graph.states.length, 6);
  assert.deepEqual(chunkOf(s1.runDir), [3, 3]);
});

// ---------- AC3 + SEC MOD-7: overall caps ----------

test('AC3: --total-states 5 stops at 5 states, budget-exhausted "total states 5"; a further resume stops at once for the same reason', async () => {
  const cfg = depthCfg(tmp('total-states'));
  const opts = { ...FULL, sessionLimitSec: 600, totals: { states: 5, timeSec: null } };
  const r1 = await recordCrawl(cfg, opts);
  assert.equal(r1.graph.snapshot.status, 'budget-exhausted');
  assert.equal(r1.graph.snapshot.stopReason, 'total states 5');
  assert.equal(r1.graph.states.length, 5);
  assert.equal(cpOf(r1.runDir).totals.states, 5);
  assert.deepEqual(chunkOf(r1.runDir), [1, 1]);

  fx.hits.length = 0;
  const r2 = await recordCrawl(cfg, { ...opts, resumeDir: r1.runDir });
  assert.equal(r2.graph.snapshot.status, 'budget-exhausted');
  assert.equal(r2.graph.snapshot.stopReason, 'total states 5');
  assert.equal(r2.graph.states.length, 5);
  assert.deepEqual(r2.explore, [], 'nothing explored');
  assert.deepEqual(fx.hits, [], 'no browser, no request');
  assert.equal(readGraphJson(join(r1.runDir, 'graph.json')).snapshot.stopReason, 'total states 5');
  assert.deepEqual(chunkOf(r1.runDir), [2, 1], 'a session that stopped at the resume check did no work: index rises, completed does not');
});

test('[SEC MOD-7] full mode without --total-states stops at budget.hardMaxStates: budget-exhausted "hard state ceiling"; a resume stops at once', async () => {
  const cfg = depthCfg(tmp('ceiling'), { hardMaxStates: 4 });
  const r1 = await recordCrawl(cfg, { ...FULL, sessionLimitSec: 600 });
  assert.equal(r1.graph.snapshot.status, 'budget-exhausted');
  assert.equal(r1.graph.snapshot.stopReason, 'hard state ceiling');
  assert.equal(r1.graph.states.length, 4);
  fx.hits.length = 0;
  const r2 = await recordCrawl(cfg, { ...FULL, sessionLimitSec: 600, resumeDir: r1.runDir });
  assert.deepEqual([r2.graph.snapshot.status, r2.graph.snapshot.stopReason, r2.graph.states.length], ['budget-exhausted', 'hard state ceiling', 4]);
  assert.deepEqual(fx.hits, []);
  assert.deepEqual(chunkOf(r1.runDir), [2, 1], 'no chunk for the empty resume');
  // A --total-states above the ceiling is held to it.
  const r3 = await recordCrawl(depthCfg(tmp('ceiling-total'), { hardMaxStates: 4 }), { ...FULL, sessionLimitSec: 600, totals: { states: 50, timeSec: null } });
  assert.deepEqual([r3.graph.snapshot.status, r3.graph.snapshot.stopReason, r3.graph.states.length], ['budget-exhausted', 'hard state ceiling', 4]);
});

// ---------- size ceiling (performance audit, Epic 1; spec perf-string-ceiling.feature) ----------
// graph.json and checkpoint.json are each one JSON string, capped by V8 at 2^29-24 characters. The
// fixture is tiny, so the limit is injected (CrawlOptions.stringLimitChars) from a reference crawl's
// checkpoint sizes: the length of checkpoint.json as each explore began.

/** checkpoint.json's length as each explore began, and the uninterrupted crawl's state count. */
let sizeRef: { sizes: number[]; states: number } | null = null;
async function checkpointSizes(): Promise<{ sizes: number[]; states: number }> {
  if (sizeRef) return sizeRef;
  const sizes: number[] = [];
  const r = await recordCrawl(depthCfg(tmp('size-ref')), { ...FULL, onLog: (m, rec) => { if (/^explore /.test(m)) sizes.push(statSync(join(rec.runDir, 'checkpoint.json')).size); } });
  assert.equal(r.graph.snapshot.status, 'complete');
  sizeRef = { sizes, states: r.graph.states.length };
  return sizeRef;
}

test('size ceiling: once checkpoint.json reaches 80% of the string limit the crawl stops budget-exhausted "size-ceiling"; both files are written and parse; a resume stops at once', async () => {
  const { sizes, states } = await checkpointSizes();
  // The first k whose next checkpoint lands between 80% of the limit and the limit with room for
  // finish(): 0.8 L is midway between sizes[k] and sizes[k + 1].
  const k = sizes.findIndex((s, i) => i >= 1 && i + 1 < sizes.length && (s + sizes[i + 1]) / 1.6 - sizes[i + 1] >= 500);
  assert.ok(k >= 1, `a usable step in ${sizes}`);
  const limit = Math.floor((sizes[k] + sizes[k + 1]) / 1.6);
  const cfg = depthCfg(tmp('size'));
  const r1 = await recordCrawl(cfg, { ...FULL, stringLimitChars: limit });
  const s = r1.graph.snapshot;
  assert.equal(r1.explore.length, k + 1, 'explores stop once the last checkpoint reached 80% of the limit');
  assert.equal(s.status, 'budget-exhausted');
  assert.match(s.stopReason ?? '', new RegExp(`^size-ceiling: checkpoint\\.json reached \\d+% of the string limit \\(${limit} characters or UTF-8 bytes\\) at ${r1.graph.states.length} states$`));
  assert.ok(r1.graph.states.length < states, 'stopped early, with work left');
  assert.ok(!r1.logs.some((m) => /kept the previous/.test(m)), 'no write was refused: the estimate stopped first');
  // The final checkpoint and graph.json were written within the limit and parse; readers read them.
  const cpText = readFileSync(join(r1.runDir, 'checkpoint.json'), 'utf8');
  const gText = readFileSync(join(r1.runDir, 'graph.json'), 'utf8');
  assert.ok(cpText.length <= limit && gText.length <= limit, `${cpText.length} / ${gText.length} <= ${limit}`);
  const cp = JSON.parse(cpText) as CheckpointV2;
  assert.ok(cpText.startsWith('{"checkpointVersion":2,'), 'checkpointVersion stays the first key');
  assert.deepEqual(Object.keys(cp).at(-1), 'totals', 'totals stays the last key');
  assert.deepEqual([cp.graph.snapshot.status, cp.graph.snapshot.stopReason, cp.totals.states], [s.status, s.stopReason, r1.graph.states.length]);
  const g = readGraphJson(join(r1.runDir, 'graph.json'));
  assert.deepEqual([g.snapshot.status, g.snapshot.stopReason, g.states.length], [s.status, s.stopReason, r1.graph.states.length]);
  // Pretty-printed graph.json would not fit: it was written compact, and said so.
  if (JSON.stringify(g, null, 2).length > limit) assert.ok(r1.logs.some((m) => /graph\.json written as compact JSON/.test(m)), 'compact graph.json logged');
  // A resume with the same limit stops at once: no browser, no request, no new state, no chunk.
  const chunk = chunkOf(r1.runDir);
  fx.hits.length = 0;
  const r2 = await recordCrawl(cfg, { ...FULL, stringLimitChars: limit, resumeDir: r1.runDir });
  assert.deepEqual(r2.explore, []);
  assert.deepEqual(fx.hits, [], 'no browser, no request');
  assert.equal(r2.graph.snapshot.status, 'budget-exhausted');
  assert.match(r2.graph.snapshot.stopReason ?? '', /^size-ceiling: /);
  assert.equal(r2.graph.states.length, r1.graph.states.length);
  assert.deepEqual(chunkOf(r1.runDir), [chunk[0] + 1, chunk[1]], 'the empty resume counts no chunk');
  JSON.parse(readFileSync(join(r1.runDir, 'checkpoint.json'), 'utf8'));
  readGraphJson(join(r1.runDir, 'graph.json'));
});

test('size ceiling: a checkpoint that would pass the string limit is never written or thrown; the previous one stays and the crawl stops "size-ceiling"', async () => {
  const { sizes } = await checkpointSizes();
  // A step that grows the checkpoint by more than a quarter: the estimate cannot catch it, the write does.
  const j = sizes.findIndex((s, i) => i + 1 < sizes.length && s < 0.8 * (sizes[i + 1] - 100) - 50);
  assert.ok(j >= 0, `a step growing over 25% in ${sizes}`);
  const limit = sizes[j + 1] - 100;
  const cfg = depthCfg(tmp('size-write'));
  const r1 = await recordCrawl(cfg, { ...FULL, stringLimitChars: limit });
  assert.equal(r1.explore.length, j + 1);
  assert.equal(r1.graph.snapshot.status, 'budget-exhausted');
  assert.match(r1.graph.snapshot.stopReason ?? '', new RegExp(`^size-ceiling: checkpoint\\.json would pass the string limit \\(${limit} characters or UTF-8 bytes\\) at \\d+ states$`));
  assert.equal(r1.logs.filter((m) => /checkpoint\.json would pass the string limit \(\d+ characters or UTF-8 bytes\): kept the previous checkpoint\.json; stopping \(size-ceiling\)/.test(m)).length, 1, 'logged once');
  // The previous checkpoint is on disk, whole and resumable; graph.json, when it fit, parses.
  const cpText = readFileSync(join(r1.runDir, 'checkpoint.json'), 'utf8');
  assert.ok(cpText.length <= 0.8 * limit);
  assert.equal((JSON.parse(cpText) as CheckpointV2).checkpointVersion, 2);
  if (existsSync(join(r1.runDir, 'graph.json'))) assert.equal(readGraphJson(join(r1.runDir, 'graph.json')).snapshot.stopReason, r1.graph.snapshot.stopReason);
  else assert.ok(r1.logs.some((m) => /graph\.json would pass .*: kept the previous graph\.json/.test(m)));
  // A resume with the same limit redoes the one step, is refused the same write and ends budget-exhausted:
  // a terminal outcome each time (the queue counts the member finished), never a loop.
  const r2 = await recordCrawl(cfg, { ...FULL, stringLimitChars: limit, resumeDir: r1.runDir });
  assert.equal(r2.explore.length, 1);
  assert.equal(r2.graph.snapshot.status, 'budget-exhausted');
  assert.match(r2.graph.snapshot.stopReason ?? '', /^size-ceiling: checkpoint\.json would pass /);
});

/**
 * A five-page chain of Japanese pages (CJK: 3 UTF-8 bytes per character), so checkpoint.json has far
 * more bytes than characters. '/' links to /p1, each /pN to /p(N+1) and back to '/'. No robots.txt (404).
 */
async function startCjkSite(): Promise<{ url: string; close: () => Promise<void> }> {
  const K = '地図状態画面遷移記録確認設定一覧詳細検索保存編集削除追加表示';
  const text = (n: number, i: number): string => (K.slice(i % K.length) + K.repeat(8)).slice(0, n);
  const link = (href: string, i: number): string => `<a href="${href}">${text(150, i)}</a>`;
  const page = (title: string, body: string): string => `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;
  const server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    const m = /^\/p([1-5])$/.exec(path);
    if (path !== '/' && !m) {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('not found');
      return;
    }
    const n = m ? Number(m[1]) : 0;
    const heads = Array.from({ length: 9 }, (_, i) => `<h2>${text(150, n * 9 + i)}</h2>`).join('');
    const next = n < 5 ? link(`/p${n + 1}`, n) : '';
    const body = `<main><h1>${text(150, n)}</h1>${heads}<nav>${next}${n > 0 ? link('/', 99) : ''}</nav></main>`;
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(page(`${text(60, n)} ${n}`, body));
  });
  const url = await listen(server);
  return { url, close: () => closeServer(server) };
}

test('size ceiling counts UTF-8 bytes: on a CJK site the crawl stops "size-ceiling" when bytes reach 80% of the limit, before characters do; the resume reads the files back', async () => {
  const site = await startCjkSite();
  try {
    const cfgOf = (out: string): CrawlConfig => cfgFor(out, { startUrl: site.url, excludeRoutes: [] });
    // Reference: checkpoint.json's bytes and characters as each explore began.
    const ref: { bytes: number; chars: number }[] = [];
    const r0 = await recordCrawl(cfgOf(tmp('cjk-ref')), { ...FULL, onLog: (m, rec) => {
      if (/^explore /.test(m)) {
        const buf = readFileSync(join(rec.runDir, 'checkpoint.json'));
        ref.push({ bytes: buf.length, chars: buf.toString('utf8').length });
      }
    } });
    assert.equal(r0.graph.snapshot.status, 'complete');
    assert.ok(ref.every((x) => x.bytes > 1.5 * x.chars), `bytes well over characters: ${JSON.stringify(ref)}`);
    // The first k (k >= 1) where 80% of a limit L sits above checkpoint k's bytes and checkpoint k+1's
    // characters, and at or below checkpoint k+1's bytes, with room left for finish().
    let k = -1;
    let limit = 0;
    for (let i = 1; i + 1 < ref.length && k < 0; i++) {
      const lo = Math.max(ref[i].bytes, ref[i + 1].chars);
      const at = lo + (ref[i + 1].bytes - lo) / 2;
      const L = Math.floor(at / 0.8);
      if (ref[i + 1].bytes - lo > 200 && L - ref[i + 1].bytes >= 1000) [k, limit] = [i, L];
    }
    assert.ok(k >= 1, `a usable step in ${JSON.stringify(ref)}`);
    assert.ok(ref[k + 1].chars < 0.8 * limit && ref[k + 1].bytes >= 0.8 * limit, 'bytes, not characters, reach 80% at checkpoint k+1');
    const cfg = cfgOf(tmp('cjk'));
    const r1 = await recordCrawl(cfg, { ...FULL, stringLimitChars: limit });
    const s = r1.graph.snapshot;
    assert.equal(r1.explore.length, k + 1, 'stopped once the bytes reached 80% (counting characters it would have gone on)');
    assert.equal(s.status, 'budget-exhausted');
    assert.match(s.stopReason ?? '', new RegExp(`^size-ceiling: checkpoint\\.json reached \\d+% of the string limit \\(${limit} characters or UTF-8 bytes\\) at ${r1.graph.states.length} states$`));
    assert.ok(!r1.logs.some((m) => /kept the previous/.test(m)), 'no write was refused');
    // Both files are within the limit in bytes (so in characters too), and the readers read them.
    const cpBuf = readFileSync(join(r1.runDir, 'checkpoint.json'));
    const gBuf = readFileSync(join(r1.runDir, 'graph.json'));
    assert.ok(cpBuf.length <= limit && gBuf.length <= limit, `${cpBuf.length} / ${gBuf.length} bytes <= ${limit}`);
    assert.equal((JSON.parse(cpBuf.toString('utf8')) as CheckpointV2).graph.snapshot.stopReason, s.stopReason);
    const g = readGraphJson(join(r1.runDir, 'graph.json'));
    assert.equal(g.snapshot.stopReason, s.stopReason);
    assert.ok(g.states.some((st) => /[\u3000-\u9fff]/.test(st.title ?? '')), 'the CJK titles read back');
    // The resume seeds the guard from the checkpoint's byte size: it stops at once, reading it back.
    fx.hits.length = 0;
    const r2 = await recordCrawl(cfg, { ...FULL, stringLimitChars: limit, resumeDir: r1.runDir });
    assert.deepEqual(r2.explore, []);
    assert.equal(r2.graph.snapshot.status, 'budget-exhausted');
    assert.match(r2.graph.snapshot.stopReason ?? '', /^size-ceiling: checkpoint\.json reached /);
    assert.deepEqual(r2.graph.states.map((st) => st.title), r1.graph.states.map((st) => st.title));
    readGraphJson(join(r1.runDir, 'graph.json'));
  } finally {
    await site.close();
  }
});

test('stringLimitChars must be a positive integer and is held to V8\'s limit', () => {
  assert.equal(stringLimitOf(undefined), MAX_JSON_CHARS);
  assert.equal(stringLimitOf(1), 1);
  assert.equal(stringLimitOf(MAX_JSON_CHARS * 4), MAX_JSON_CHARS);
  const cfg = depthCfg(tmp('limit-rules'));
  for (const v of [0, -1, 1.5, Number.NaN, Infinity]) {
    assert.throws(() => new Crawler({ config: cfg, viewport: 'desktop', log: quiet, ...FULL, stringLimitChars: v }), ConfigError, String(v));
  }
});

test('the mode rules: full needs a session limit, totals and the chunk cap need full, each a positive number, flowsFirst needs full', () => {
  const cfg = depthCfg(tmp('rules'));
  const bad: Partial<CrawlOptions>[] = [
    { mode: 'full' }, { mode: 'full', sessionLimitSec: 0 }, { mode: 'full', sessionLimitSec: 60, chunkMaxNewStates: 0 },
    { mode: 'full', sessionLimitSec: 60, totals: { states: 1.5, timeSec: null } }, { mode: 'full', sessionLimitSec: 60, totals: { states: null, timeSec: -1 } },
    { chunkMaxNewStates: 2 }, { totals: { states: 5, timeSec: null } }, { totals: { states: null, timeSec: 60 } }, { mode: 'flows', chunkMaxNewStates: 2 },
    { flowsFirst: true }, { mode: 'flows', flowsFirst: true },
  ];
  for (const o of bad) assert.throws(() => new Crawler({ config: cfg, viewport: 'desktop', log: quiet, ...o }), CrawlModeError, JSON.stringify(o));
  assert.throws(() => new Crawler({ config: cfg, viewport: 'desktop', mode: 'full' }), { message: '--mode full requires --session-limit' });
  // SEC MOD-7 for callers that skip validate(): a missing hardMaxStates takes the default ceiling, an
  // invalid one is refused, so full mode always has a ceiling.
  const { hardMaxStates: _h, ...noCeiling } = cfg.budget;
  assert.doesNotThrow(() => new Crawler({ config: { ...cfg, budget: noCeiling } as CrawlConfig, viewport: 'desktop', log: quiet, ...FULL }));
  for (const hardMaxStates of [0, Infinity, 2_000_000, null]) {
    assert.throws(() => new Crawler({ config: { ...cfg, budget: { ...cfg.budget, hardMaxStates } } as CrawlConfig, viewport: 'desktop', log: quiet, ...FULL }), ConfigError, String(hardMaxStates));
  }
});

test('[SEC MOD-7] a direct caller whose config has no hardMaxStates still stops at the default ceiling', async () => {
  // The fixture cannot reach 5000 states, so the ceiling is read back where the crawler applies it:
  // a resumed snapshot already holding >= 5000 states stops at once with 'hard state ceiling'.
  const cfg = depthCfg(tmp('no-ceiling'));
  const r1 = await recordCrawl(cfg, { ...FULL, chunkMaxNewStates: 1 });
  const file = join(r1.runDir, 'checkpoint.json');
  const cp = cpOf(r1.runDir);
  const root = cp.graph.states[0];
  cp.graph.states = Array.from({ length: 5000 }, (_, i) => ({ ...root, id: i === 0 ? root.id : `pad${String(i).padStart(12, '0')}` }));
  writeFileSync(file, JSON.stringify(cp));
  const { hardMaxStates: _h, ...noCeiling } = cfg.budget;
  fx.hits.length = 0;
  const r2 = await recordCrawl({ ...cfg, budget: noCeiling } as CrawlConfig, { ...FULL, resumeDir: r1.runDir });
  assert.deepEqual([r2.graph.snapshot.status, r2.graph.snapshot.stopReason], ['budget-exhausted', 'hard state ceiling']);
  assert.deepEqual(fx.hits, [], 'stopped before any request');
});

// ---------- set runner plumbing (C9) ----------

const setOpts = (config: CrawlConfig, over: Partial<CrawlSetOptions> = {}): CrawlSetOptions & { log: (m: string) => void } => ({
  config, viewports: ['desktop'], mode: 'bounded', flowsFirst: false, resumeSetId: null, member: null, sessionLimitSec: null,
  totals: { states: null, timeSec: null }, log: quiet, ...over,
});

test('runCrawlSet passes mode, session limit, totals and chunk states to each member and records mode in set.json; a set resumed in another mode is refused before the lock', async () => {
  const out = tmp('set');
  const seen: CrawlOptions[] = [];
  let acquired = 0;
  const deps = {
    acquireLockHandle: (path?: string, info?: string) => { acquired++; return acquireLockHandle(path, info); },
    crawl: async (o: CrawlOptions) => { seen.push(o); return new Crawler(o).run(); },
  };
  const m = await runCrawlSet({ ...setOpts(depthCfg(out), { mode: 'full', sessionLimitSec: 600, totals: { states: 2, timeSec: null } }), chunkMaxNewStates: 5 }, deps);
  assert.equal(acquired, 1);
  assert.equal(m.mode, 'full');
  assert.deepEqual([seen[0].mode, seen[0].sessionLimitSec, seen[0].totals, seen[0].chunkMaxNewStates], ['full', 600, { states: 2, timeSec: null }, 5]);
  assert.equal(m.members[0].status, 'budget-exhausted', 'an overall cap finishes the member');
  assert.equal(m.status, 'complete');
  const set = JSON.parse(readFileSync(join(out, 'sets', m.id, 'set.json'), 'utf8')) as { mode: string };
  assert.equal(set.mode, 'full');

  // A full set resumed as bounded (and a bounded one as full) is refused before the lock.
  acquired = 0;
  await assert.rejects(runCrawlSet(setOpts(depthCfg(out), { resumeSetId: m.id }), deps), (e: unknown) => e instanceof CrawlModeError && /mode full does not match --mode bounded/.test(e.message));
  assert.equal(acquired, 0);
  const b = await runCrawlSet(setOpts(depthCfg(out, { maxStates: 1 })), deps);
  assert.equal(b.mode, 'bounded');
  acquired = 0;
  await assert.rejects(runCrawlSet(setOpts(depthCfg(out), { resumeSetId: b.id, mode: 'full', sessionLimitSec: 60 }), deps), CrawlModeError);
  // Mode 'full' without a session limit, totals or a chunk cap in bounded mode, and flowsFirst outside full: refused before the lock.
  for (const over of [{ mode: 'full' as const }, { totals: { states: 5, timeSec: null } }, { mode: 'flows' as const, flowsFirst: true }]) {
    await assert.rejects(runCrawlSet(setOpts(depthCfg(out), over), deps), CrawlModeError, JSON.stringify(over));
  }
  await assert.rejects(runCrawlSet({ ...setOpts(depthCfg(out)), chunkMaxNewStates: 2 }, deps), CrawlModeError);
  assert.equal(acquired, 0, 'no lock was taken');
});

// ---------- the CLI (AC1, AC2, AC8) ----------

let fullCliRun = { runDir: '', file: '' };

test('AC1: `crawl --mode full --session-limit 4`, resumed until complete, ignores maxStates 3 / maxDepth 1 / timeLimitSec 5; DEFAULTS.budget is untouched', async () => {
  const out = tmp('cli-full');
  const file = cfgFile(cfgInput(out, { startUrl: `${fx.url}depth`, budget: { maxStates: 3, maxDepth: 1, timeLimitSec: 5 } }));
  let r = await runCli(['crawl', '--config', file, '--mode', 'full', '--session-limit', '4']);
  assert.equal(r.code, 0, r.out);
  const runDir = /graph: (\S+)\/graph\.json/.exec(r.out)?.[1];
  assert.ok(runDir && existsSync(join(runDir, 'checkpoint.json')), r.out);
  let sessions = 1;
  while (readGraphJson(join(runDir, 'graph.json')).snapshot.status !== 'complete') {
    assert.ok(sessions < 15, `still not complete after ${sessions} sessions:\n${r.out}`);
    assert.equal(readGraphJson(join(runDir, 'graph.json')).snapshot.status, 'interrupted', r.out);
    r = await runCli(['crawl', '--config', file, '--resume', runDir, '--mode', 'full', '--session-limit', '4']);
    assert.equal(r.code, 0, r.out);
    sessions++;
  }
  const cp = cpOf(runDir);
  assert.deepEqual(cp.frontier.entries, [], 'the frontier ends empty');
  assert.equal(cp.mode, 'full');
  assert.equal(cp.graph.snapshot.mode, 'full');
  assert.ok(cp.graph.states.length > 3, `${cp.graph.states.length} states`);
  assert.ok(cp.graph.states.some((s) => s.depth > 1), 'states deeper than maxDepth 1');
  assert.equal(cp.chunk.index, sessions);
  // Every session ended by the limit or the empty frontier; one that explored nothing and found no
  // state (a 4 s session spent on a launch under load) is no chunk.
  assert.ok(cp.chunk.completed >= 1 && cp.chunk.completed <= sessions, `${cp.chunk.completed} of ${sessions}`);
  assert.deepEqual([DEFAULTS.budget.maxStates, DEFAULTS.budget.maxDepth, DEFAULTS.budget.timeLimitSec], [200, 6, 1800]);
  fullCliRun = { runDir, file };
});

test('AC2: `crawl --mode full` without --session-limit exits 2 with the message, before the lock; so do the other mode-flag errors', async () => {
  const out = tmp('cli-refused');
  const file = cfgFile(cfgInput(out));
  // This process holds the lock: a CLI that reached it would report "Another crawl is running".
  const release = acquireLock(LOCK, 'modes test');
  fx.hits.length = 0;
  try {
    const r = await runCli(['crawl', '--config', file, '--mode', 'full']);
    assert.equal(r.code, 2, r.out);
    assert.match(r.out, /--mode full requires --session-limit/);
    assert.doesNotMatch(r.out, /Another crawl is running/);
    for (const [args, msg] of [
      [['--chunk-states', '2'], /--chunk-states needs --mode full/],
      [['--total-states', '5'], /--total-states and --total-time need --mode full/],
      [['--mode', 'full', '--session-limit', '60', '--max-states', '5'], /--max-states do not apply in --mode full/],
      [['--mode', 'full', '--session-limit', '60', '--total-states', '0'], /--total-states must be a positive whole number/],
      [['--mode', 'sideways', '--session-limit', '60'], /--mode must be bounded, full or flows/],
    ] as [string[], RegExp][]) {
      const x = await runCli(['crawl', '--config', file, ...args]);
      assert.equal(x.code, 2, `${args.join(' ')}: ${x.out}`);
      assert.match(x.out, msg);
    }
  } finally {
    release();
  }
  assert.deepEqual(readdirSync(out), [], 'no set.json and no run directory');
  assert.equal(fx.hits.length, 0, 'no request reached the app');
});

test('AC8: a checkpoint resumed in the other mode exits non-zero with "checkpoint mode X does not match --mode Y", before the lock, and is left unchanged', async () => {
  assert.ok(boundedRunDir && fullCliRun.runDir, 'needs the bounded crawl and the CLI full crawl above');
  const boundedFile = cfgFile(cfgInput(dirname(boundedRunDir)));
  const release = acquireLock(LOCK, 'modes test');
  try {
    for (const [dir, file, args, msg] of [
      [boundedRunDir, boundedFile, ['--mode', 'full', '--session-limit', '600'], 'checkpoint mode bounded does not match --mode full'],
      [fullCliRun.runDir, fullCliRun.file, [], 'checkpoint mode full does not match --mode bounded'],
    ] as [string, string, string[], string][]) {
      const before = readFileSync(join(dir, 'checkpoint.json'), 'utf8');
      const r = await runCli(['crawl', '--config', file, '--resume', dir, ...args]);
      assert.equal(r.code, 2, r.out);
      assert.ok(r.out.includes(msg), r.out);
      assert.doesNotMatch(r.out, /Another crawl is running/);
      assert.equal(readFileSync(join(dir, 'checkpoint.json'), 'utf8'), before, 'the checkpoint is unchanged');
    }
  } finally {
    release();
  }
  // The crawler refuses it too (a library caller, or a checkpoint swapped after the runner's check).
  await assert.rejects(new Crawler({ config: cfgFor(dirname(boundedRunDir)), viewport: 'desktop', ...FULL, resumeDir: boundedRunDir, log: quiet }).run(),
    (e: unknown) => e instanceof CrawlModeError && e.message.startsWith('checkpoint mode bounded does not match --mode full'));
});

// ---------- optimize round: chunks that did no work, the measure hash, finished members ----------

test('a host overloaded until the session limit: the empty session is interrupted and counts no chunk', async () => {
  const out = tmp('overloaded');
  const r1 = await recordCrawl(depthCfg(out), { ...FULL, chunkMaxNewStates: 1 });
  assert.deepEqual(chunkOf(r1.runDir), [1, 1]);
  // maxLoadAvg far below any real load: the crawler waits for the load to drop until its 1 s session ends.
  const busy = cfgFor(out, { startUrl: `${fx.url}depth`, politeness: { actionDelayMs: 250, settleTimeoutMs: 1500, navigationTimeoutMs: 10000, maxLoadAvg: 0.000001, loadWaitSec: 1 } });
  const r2 = await recordCrawl(busy, { mode: 'full', sessionLimitSec: 1, resumeDir: r1.runDir });
  assert.equal(r2.graph.snapshot.status, 'interrupted');
  assert.match(r2.graph.snapshot.stopReason ?? '', /^session limit 1s/);
  assert.deepEqual(r2.explore, []);
  assert.deepEqual(chunkOf(r1.runDir), [2, 1], 'no state explored or found: no chunk');
});

/** A measure config for the /depth section; `levelsK` tells two versions apart. */
const depthMeasure = (levelsK: number): MeasureConfig => validateMeasureConfig({
  measureConfigVersion: 1,
  target: 'fixture',
  flows: [{ id: 'reach-d', name: 'Reach D', to: { route: '/depth/d' } }],
  presets: {},
  presetFor: { desktop: 'none', tablet: 'none', mobile: 'none', custom: 'none' },
  levelsK,
});

test('the measure-config warning fires once per change across chunks; a checkpoint without measureConfigHash still resumes', async () => {
  const out = tmp('measure-hash');
  const withMeasure = (levelsK: number, prio = false): CrawlConfig => ({
    ...depthCfg(out), measureConfig: depthMeasure(levelsK),
    priorityRules: prio ? [{ match: { route: '/nowhere' }, weight: 1 }] : [],
  });
  const measureWarnings = (r: Recorded): string[] => r.logs.filter((m) => m.startsWith('warning: the measure config changed'));
  const configWarnings = (r: Recorded): string[] => r.logs.filter((m) => m.startsWith('warning: config changed since checkpoint'));
  const chunk = { ...FULL, chunkMaxNewStates: 1 };

  const s1 = await recordCrawl(withMeasure(3), chunk);
  const dir = s1.runDir;
  assert.match(cpOf(dir).measureConfigHash ?? '', /^[0-9a-f]{64}$/);
  // The measure config changes: one warning.
  const s2 = await recordCrawl(withMeasure(4), { ...chunk, resumeDir: dir });
  assert.equal(measureWarnings(s2).length, 1, s2.logs.join('\n'));
  // A later chunk changes another setting (configHash changes again): the config warning, not the measure one.
  const s3 = await recordCrawl(withMeasure(4, true), { ...chunk, resumeDir: dir });
  assert.equal(configWarnings(s3).length, 1, s3.logs.join('\n'));
  assert.deepEqual(measureWarnings(s3), [], 'the measure config did not change since the last checkpoint');

  // A checkpoint written before measureConfigHash existed (the key absent) still resumes, quietly
  // under an unchanged config, and the next checkpoint carries the field again.
  const cp = cpOf(dir) as unknown as Record<string, unknown>;
  delete cp.measureConfigHash;
  writeFileSync(join(dir, 'checkpoint.json'), JSON.stringify(cp));
  const s4 = await recordCrawl(withMeasure(4, true), { ...FULL, resumeDir: dir });
  assert.equal(s4.graph.snapshot.status, 'complete');
  assert.deepEqual([...measureWarnings(s4), ...configWarnings(s4)], [], s4.logs.join('\n'));
  assert.ok(Object.hasOwn(cpOf(dir), 'measureConfigHash'), 'written again');
  assert.notEqual(cpOf(dir).measureConfigHash, s1.graph.snapshot.measureConfigHash, "the session's own (changed) measure config, not the snapshot's first-run one");
});

test('`crawl --resume` of a finished member prints why it finished and runs nothing', async () => {
  const out = tmp('cli-finished');
  const file = cfgFile(cfgInput(out, { startUrl: `${fx.url}depth` }));
  const args = ['--mode', 'full', '--session-limit', '600', '--total-states', '2'];
  const r1 = await runCli(['crawl', '--config', file, ...args]);
  assert.equal(r1.code, 0, r1.out);
  const runDir = /graph: (\S+)\/graph\.json/.exec(r1.out)?.[1];
  assert.ok(runDir, r1.out);
  assert.equal(readGraphJson(join(runDir, 'graph.json')).snapshot.status, 'budget-exhausted');
  fx.hits.length = 0;
  const r2 = await runCli(['crawl', '--config', file, '--resume', runDir, ...args]);
  assert.equal(r2.code, 0, r2.out);
  assert.match(r2.out, /member desktop is already budget-exhausted \(total states 2\): nothing to resume/);
  assert.deepEqual(fx.hits, []);
});
