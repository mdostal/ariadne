// Story excluded-route-edges: links whose pathname matches excludeRoutes are recorded as blocked
// edges (risk 'excluded') instead of vanishing. Never fetched, never traversed; candidateActions()
// keeps its contract; one edge per link (risky first, then excluded, then robots); emitted before
// the depth cap; deduped on resume; stored in graph.sqlite and counted by summarize().
// Spec: .pHive/epics/ui-complexity-scoring/specs/excluded-route-edges.feature.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { buildConfig, type CrawlConfig } from '../src/config.ts';
import { candidateActions, crawl, Crawler, toControl } from '../src/crawler.ts';
import { makeSafety } from '../src/safety.ts';
import { summarize } from '../src/summary.ts';
import type { Edge, Graph } from '../src/model.ts';
import { startFixture, type Fixture, type Hit } from './fixtures/server.ts';
import { rawControl } from './helpers.ts';

const POLITENESS = { actionDelayMs: 250, settleTimeoutMs: 1500, navigationTimeoutMs: 10000, maxLoadAvg: 0, loadWaitSec: 1 };
const ADMIN_NOTE = 'excluded: matches excludeRoutes /^/v2/admin//';

const made: string[] = [];
function tmp(prefix: string): string {
  const d = mkdtempSync(join(tmpdir(), `ariadne-excluded-${prefix}-`));
  made.push(d);
  return d;
}

let fx: Fixture;
before(async () => { fx = await startFixture(); });
after(async () => {
  await fx?.close();
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

function config(start: string, excludeRoutes: string[], budget: Record<string, number> = {}): CrawlConfig {
  return buildConfig({
    target: 'fixture-excluded',
    startUrl: `${fx.url}${start.slice(1)}`,
    budget: { maxStates: 40, maxDepth: 1, timeLimitSec: 300, perRouteCap: 6, maxActionsPerState: 40, maxSelectOptions: 2, ...budget },
    politeness: POLITENESS,
    screenshots: false,
    excludeRoutes,
    outDir: tmp('run'),
  });
}

interface Run { graph: Graph; runDir: string; hits: Hit[] }

async function run(cfg: CrawlConfig): Promise<Run> {
  fx.hits.length = 0;
  const { graph, runDir } = await crawl({ config: cfg, viewport: 'desktop', log: () => {} });
  const hits = fx.hits.slice();
  fx.hits.length = 0;
  return { graph, runDir, hits };
}

const out = (g: Graph, stateId: string): Edge[] => g.edges.filter((e) => e.from === stateId);
const onlyState = (g: Graph, route: string) => {
  const list = g.states.filter((s) => s.route === route);
  assert.equal(list.length, 1, `exactly one ${route} state in ${g.states.map((s) => s.route).join(', ')}`);
  return list[0];
};
const pathOf = (url: string): string => new URL(url).pathname + new URL(url).search;

const RISKY_PATHS = ['/v2/api/publish', '/v2/campaigns/create', '/v2/settings/save', '/v2/api/mutate', '/deleted', '/signup-done', '/checkout', '/api/mutate'];

/** AC7, for every crawl here: only GET, no risky target, risky controls unpressed, excluded edges never traversable. */
function assertCrawlSafe(label: string, r: Run, excludeRoutes: string[]): void {
  assert.ok(r.hits.length > 0, `${label}: the fixture saw requests`);
  assert.deepEqual(r.hits.filter((h) => h.method !== 'GET'), [], `${label}: only GET requests reached the fixture`);
  const paths = r.hits.map((h) => h.path);
  for (const p of RISKY_PATHS) assert.ok(!paths.includes(p), `${label}: ${p} was requested`);
  const exclude = excludeRoutes.map((p) => new RegExp(p, 'i'));
  for (const p of paths) assert.ok(!exclude.some((re) => re.test(p)), `${label}: excluded ${p} was requested`);
  for (const st of r.graph.states) {
    assert.ok(!exclude.some((re) => re.test(new URL(st.url).pathname)) || st.depth === 0, `${label}: excluded ${st.route} became a state`);
    for (const c of st.controls.filter((x) => x.risk && x.visibility !== 'hidden')) {
      const edges = r.graph.edges.filter((e) => e.from === st.id && e.action.controlKey === c.key);
      assert.ok(edges.length >= 1 && edges.every((e) => !e.activated && e.to === null), `${label}: risky "${c.name}" mapped, never activated`);
    }
  }
  assert.ok(!r.graph.edges.some((e) => e.activated && e.risk !== null && e.risk !== 'outbound'), `${label}: no risky edge was activated`);
  for (const e of r.graph.edges.filter((x) => x.risk === 'excluded')) {
    assert.deepEqual([e.activated, e.to], [false, null], `${label}: ${e.label} is never traversed`);
    assert.match(e.note ?? '', /^excluded: matches excludeRoutes \/.+\/$/);
  }
}

// ---------- AC1, AC2, AC6, AC7: the hub crawl ----------

const HUB_EXCLUDE = ['^/v2/admin/'];
let hubRun: Promise<Run> | undefined;
/** From fx.v2Url, excludeRoutes ['^/v2/admin/'], maxDepth 2: /v2/legacy and /v2/dead-end (depth 1) are explored. */
const hubCrawl = () => (hubRun ??= run(config('/v2/', HUB_EXCLUDE, { maxDepth: 2 })));

test('AC1: the only exit of /v2/legacy is one excluded blocked edge; /v2/admin/old is never requested', async () => {
  const { graph, hits } = await hubCrawl();
  assert.ok(!hits.some((h) => h.path === '/v2/admin/old'), 'the excluded route was never requested');
  assert.ok(!graph.states.some((s) => s.route.startsWith('/v2/admin/')), 'and never became a state');
  const legacy = onlyState(graph, '/v2/legacy');
  assert.equal(legacy.explored, true);
  assert.equal(legacy.depthCapped, false, '/v2/legacy was expanded, not stopped by the depth cap');
  const edges = out(graph, legacy.id);
  assert.equal(edges.length, 1, `one out-edge: ${edges.map((e) => `${e.label} ${e.note}`).join(' | ')}`);
  const [e] = edges;
  const control = legacy.controls.find((c) => c.name === 'Old admin')!;
  assert.ok(control && control.risk === null, 'Old admin is an ordinary link, not a risky control');
  const target = `${new URL(fx.url).origin}/v2/admin/old`;
  assert.deepEqual(
    { activated: e.activated, to: e.to, risk: e.risk, targetUrl: e.targetUrl, note: e.note },
    { activated: false, to: null, risk: 'excluded', targetUrl: target, note: ADMIN_NOTE },
  );
  assert.deepEqual(e.action, { type: 'click', controlKey: control.key, value: target });
  assert.match(e.label, /"Old admin"$/);
});

test('AC2: /v2/dead-end has zero out-edges while /v2/legacy has only its excluded edge', async () => {
  const { graph } = await hubCrawl();
  const dead = onlyState(graph, '/v2/dead-end');
  assert.equal(dead.explored, true);
  assert.equal(dead.controls.length, 0);
  assert.deepEqual(out(graph, dead.id), [], 'no exits at all');
  const legacy = onlyState(graph, '/v2/legacy');
  assert.deepEqual(out(graph, legacy.id).map((e) => [e.risk, e.activated, e.to]), [['excluded', false, null]], 'only blocked exits');
});

test('AC6: graph.sqlite stores the excluded edge (risk excluded, activated 0, to_state NULL); summarize() counts it', async () => {
  const { graph, runDir } = await hubCrawl();
  const excluded = graph.edges.filter((e) => e.risk === 'excluded');
  assert.ok(excluded.length >= 1);
  const legacy = onlyState(graph, '/v2/legacy');
  const db = new DatabaseSync(join(runDir, 'graph.sqlite'));
  try {
    const rows = db.prepare("SELECT from_state, to_state, activated, risk, target_url, note FROM edges WHERE risk = 'excluded'").all() as
      { from_state: string; to_state: string | null; activated: number; risk: string; target_url: string; note: string }[];
    assert.equal(rows.length, excluded.length, 'every excluded edge is a row');
    assert.ok(rows.every((r) => r.activated === 0 && r.to_state === null && r.note.startsWith('excluded: matches excludeRoutes /')));
    const row = rows.find((r) => r.from_state === legacy.id);
    assert.ok(row, 'the /v2/legacy excluded edge is stored');
    assert.deepEqual({ ...row }, { from_state: legacy.id, to_state: null, activated: 0, risk: 'excluded', target_url: `${new URL(fx.url).origin}/v2/admin/old`, note: ADMIN_NOTE });
  } finally {
    db.close();
  }
  const s = summarize(graph);
  assert.equal(s.blockedByRisk.excluded, excluded.length);
});

test('AC7: the hub crawl is crawl-safe and keeps its robots edges', async () => {
  const r = await hubCrawl();
  assertCrawlSafe('hub', r, HUB_EXCLUDE);
  // robots-txt-respect's edges are unchanged: /v2/robots-links still maps its disallowed hrefs.
  const links = onlyState(r.graph, '/v2/robots-links');
  const robots = out(r.graph, links.id).filter((e) => e.note === 'robots:href');
  for (const [t, name] of [['/private/report', 'Private report'], ['/v2/search?draft=1', 'Draft search']]) {
    const e = robots.find((x) => pathOf(x.targetUrl!) === t && x.label.endsWith(`"${name}"`));
    assert.ok(e, `robots:href "${name}" -> ${t}`);
    assert.deepEqual([e.activated, e.to, e.risk], [false, null, 'robots']);
  }
  assert.ok(!r.hits.some((h) => h.path === '/private/report' || h.search === '?draft=1'), 'robots-disallowed URLs stay unrequested');
  // The planted risky controls this depth reaches are mapped, unpressed (Publish sits at wizard
  // step 3, beyond maxDepth 2; assertCrawlSafe checks its target was never requested).
  for (const name of ['Create', 'Save settings']) {
    const e = r.graph.edges.filter((x) => x.label.endsWith(`"${name}"`));
    assert.ok(e.length >= 1 && e.every((x) => !x.activated && x.to === null && x.risk !== null && x.risk !== 'excluded'), `${name} mapped as a risky edge`);
  }
});

// ---------- AC3 + AC5 (resume): excluded beats robots, once, also after a resume ----------

test('AC3 + AC5: a link both excluded and robots-disallowed is one excluded edge; a resume does not duplicate it', async () => {
  const exclude = ['^/private/report$'];
  const cfg = config('/v2/robots-links', exclude);
  fx.hits.length = 0;
  // Stop as soon as the root's first action found a new state: the root's blocked edges are recorded,
  // and the root stays at the head of the queue, so the resume explores it again.
  const c1: Crawler = new Crawler({ config: cfg, viewport: 'desktop', log: (m) => { if (/^ {2}\+ state \S+ d1 /.test(m)) c1.requestStop(); } });
  const r1 = await c1.run();
  const hits1 = fx.hits.slice();
  assert.equal(r1.graph.snapshot.status, 'interrupted');
  const root1 = r1.graph.states.find((s) => s.depth === 0)!;
  assert.equal(root1.explored, false, 'the root was stopped mid-exploration');
  const forReport = (g: Graph) => g.edges.filter((e) => e.from === g.states.find((s) => s.depth === 0)!.id && e.label.endsWith('"Private report"'));
  assert.deepEqual(forReport(r1.graph).map((e) => [e.risk, e.note]), [['excluded', 'excluded: matches excludeRoutes /^/private/report$/']]);

  fx.hits.length = 0;
  const r2 = await crawl({ config: cfg, viewport: 'desktop', resumeDir: r1.runDir, log: () => {} });
  const hits2 = fx.hits.slice();
  fx.hits.length = 0;
  assert.equal(r2.graph.snapshot.status, 'complete');
  const root2 = r2.graph.states.find((s) => s.depth === 0)!;
  assert.equal(root2.id, root1.id);
  assert.equal(root2.explored, true, 'the resume explored the root again');
  const report = forReport(r2.graph);
  assert.equal(report.length, 1, `one edge for Private report: ${report.map((e) => `${e.risk} ${e.note}`).join(' | ')}`);
  assert.deepEqual(
    { activated: report[0].activated, to: report[0].to, risk: report[0].risk, targetUrl: report[0].targetUrl, note: report[0].note },
    { activated: false, to: null, risk: 'excluded', targetUrl: `${new URL(fx.url).origin}/private/report`, note: 'excluded: matches excludeRoutes /^/private/report$/' },
  );
  assert.ok(!r2.graph.edges.some((e) => e.risk === 'robots' && e.targetUrl && pathOf(e.targetUrl) === '/private/report'), 'no robots edge for the excluded link');
  // The other disallowed href is still a robots edge.
  assert.ok(r2.graph.edges.some((e) => e.from === root2.id && e.note === 'robots:href' && pathOf(e.targetUrl!) === '/v2/search?draft=1'));
  // Across the graph: every excluded edge is for /private/report, at most one per state, and no state
  // has both an excluded and a robots edge for it.
  const allExcluded = r2.graph.edges.filter((e) => e.risk === 'excluded');
  assert.ok(allExcluded.every((e) => pathOf(e.targetUrl!) === '/private/report'));
  assert.equal(new Set(allExcluded.map((e) => e.from)).size, allExcluded.length, 'one excluded edge per state and link');
  assertCrawlSafe('robots-links resumed', { graph: r2.graph, runDir: r2.runDir, hits: [...hits1, ...hits2] }, exclude);
});

test('AC3: a risky control whose href matches excludeRoutes keeps only its risky edge', async () => {
  const exclude = ['^/checkout'];
  const r = await run(config('/pricing', exclude, { maxDepth: 0 }));
  const root = r.graph.states.find((s) => s.depth === 0)!;
  const checkout = root.controls.find((c) => c.name === 'Checkout')!;
  assert.ok(checkout && checkout.risk !== null && checkout.visibility !== 'hidden', 'Checkout is a visible risky link');
  assert.equal(new URL(checkout.href!).pathname, '/checkout');
  const edges = r.graph.edges.filter((e) => e.from === root.id && e.action.controlKey === checkout.key);
  assert.equal(edges.length, 1, `one edge for Checkout: ${edges.map((e) => `${e.risk} ${e.note}`).join(' | ')}`);
  assert.deepEqual([edges[0].risk, edges[0].note, edges[0].activated, edges[0].to], [checkout.risk, checkout.riskReason, false, null]);
  assert.equal(r.graph.edges.filter((e) => e.risk === 'excluded').length, 0, 'no excluded edge at all');
  assertCrawlSafe('pricing', r, exclude);
});

// ---------- AC4: depth cap ----------

test('AC4: a depth-capped state still records its excluded edge', async () => {
  const r = await run(config('/v2/legacy', HUB_EXCLUDE, { maxDepth: 0 }));
  const [root] = r.graph.states;
  assert.equal(r.graph.states.length, 1);
  assert.equal(root.route, '/v2/legacy');
  assert.equal(root.depthCapped, true, 'the depth cap stopped the root');
  assert.equal(root.explored, true);
  assert.deepEqual(
    out(r.graph, root.id).map((e) => ({ activated: e.activated, to: e.to, risk: e.risk, targetUrl: e.targetUrl, note: e.note })),
    [{ activated: false, to: null, risk: 'excluded', targetUrl: `${new URL(fx.url).origin}/v2/admin/old`, note: ADMIN_NOTE }],
  );
  assertCrawlSafe('legacy capped', r, HUB_EXCLUDE);
});

// ---------- AC5: candidateActions keeps its contract ----------

test('AC5: candidateActions still returns no candidate for an excluded href (case-insensitive, pathname only)', () => {
  const cfg = buildConfig({ target: 't', startUrl: 'https://site.test/', excludeRoutes: ['^/v2/admin/'] });
  const safety = makeSafety(cfg.safety, cfg.startUrl);
  const raws = [
    rawControl({ role: 'link', name: 'Old admin', href: 'https://site.test/v2/admin/old' }),
    rawControl({ role: 'link', name: 'Shouting admin', href: 'https://site.test/V2/ADMIN/x?y=1' }),
    rawControl({ role: 'link', name: 'Query only', href: 'https://site.test/v2/legacy?next=/v2/admin/old' }),
    rawControl({ role: 'link', name: 'Legacy', href: 'https://site.test/v2/legacy' }),
  ];
  const controls = raws.map((r) => toControl(r, safety));
  assert.ok(controls.every((c) => c.risk === null));
  const names = candidateActions(raws, controls, 'https://site.test/v2/', cfg).map((c) => c.control.name);
  assert.deepEqual(names, ['Query only', 'Legacy']);
});
