// role.orgGuard (PANT-1574): the crawl stops before recording a state in the wrong org.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildConfig, ConfigError, type CrawlConfig, type OrgGuardConfig } from '../src/config.ts';
import { crawl, OrgGuardError, orgViolation } from '../src/crawler.ts';
import type { Graph } from '../src/model.ts';
import { startFixture, type Fixture } from './fixtures/server.ts';

let fx: Fixture;
before(async () => { fx = await startFixture(); });
after(async () => { await fx.close(); });
const quiet = () => {};

function cfgFor(path: string, orgGuard: OrgGuardConfig | null): { cfg: CrawlConfig; out: string } {
  const out = mkdtempSync(join(tmpdir(), 'ariadne-org-'));
  const cfg = buildConfig({
    target: 'fixture',
    startUrl: new URL(path, fx.url).href,
    role: { name: 'test-user', storageState: null, orgGuard },
    budget: { maxStates: 10, maxDepth: 3, timeLimitSec: 120, perRouteCap: 4, maxActionsPerState: 10, maxSelectOptions: 1 },
    politeness: { actionDelayMs: 250, settleTimeoutMs: 800, navigationTimeoutMs: 10000, maxLoadAvg: 0, loadWaitSec: 1 },
    outDir: out,
  });
  return { cfg, out };
}

function checkpointGraph(out: string): Graph {
  const [run] = readdirSync(out);
  return JSON.parse(readFileSync(join(out, run, 'checkpoint.json'), 'utf8')).graph;
}

const ATT = { forbiddenOrgIds: ['org_att'] };

test('orgViolation: forbidden org, signed-out, expected and pinned org', () => {
  const u = 'user_t';
  assert.match(orgViolation({ ...ATT, expectOrgId: 'org_att' }, { user: u, org: 'org_att' })!, /forbidden/);
  assert.match(orgViolation(ATT, { user: null, org: null })!, /no signed-in user/);
  assert.equal(orgViolation({ ...ATT, requireSignedIn: false }, { user: null, org: null }), null);
  assert.equal(orgViolation({ ...ATT, expectOrgId: 'org_a' }, { user: u, org: 'org_a' }), null);
  assert.match(orgViolation({ ...ATT, expectOrgId: 'org_a' }, { user: u, org: null })!, /none \(personal\), expected org_a/);
  assert.match(orgViolation({ ...ATT, expectOrgId: null }, { user: u, org: 'org_a' })!, /expected none/);
  assert.equal(orgViolation({ ...ATT, expectOrgId: null }, { user: u, org: null }), null);
  // No expectOrgId: anything but a forbidden org is fine at first, then the first org is pinned.
  assert.equal(orgViolation(ATT, { user: u, org: 'org_b' }), null);
  assert.equal(orgViolation(ATT, { user: u, org: 'org_b' }, 'org_b'), null);
  assert.match(orgViolation(ATT, { user: u, org: 'org_c' }, 'org_b')!, /expected org_b/);
  assert.match(orgViolation(ATT, { user: u, org: null }, 'org_b')!, /expected org_b/);
});

test('config: orgGuard is validated', () => {
  const base = { target: 't', startUrl: 'http://x/' };
  assert.throws(() => buildConfig({ ...base, role: { name: 'r', storageState: null, orgGuard: { expectOrgId: 'o', forbiddenOrgIds: ['o'] } } }), ConfigError);
  assert.throws(() => buildConfig({ ...base, role: { name: 'r', storageState: null, orgGuard: { forbiddenOrgIds: 'o' as unknown as string[] } } }), ConfigError);
  assert.ok(buildConfig({ ...base, role: { name: 'r', storageState: null, orgGuard: { expectOrgId: null, forbiddenOrgIds: [] } } }));
});

test('crawl in the expected org completes and records the guard', async () => {
  const { cfg } = cfgFor('/org/clean', { expectOrgId: 'org_a', ...ATT });
  const { graph } = await crawl({ config: cfg, viewport: 'desktop', log: quiet });
  assert.notEqual(graph.snapshot.status, 'interrupted');
  assert.ok(graph.states.some((s) => s.route === '/org/same'));
  assert.deepEqual(graph.snapshot.orgGuard?.seen, ['org_a']);
  assert.ok((graph.snapshot.orgGuard?.checks ?? 0) >= 2);
});

test('a page in another org stops the crawl before its state is recorded', async () => {
  const { cfg, out } = cfgFor('/org', { expectOrgId: 'org_a', ...ATT });
  await assert.rejects(crawl({ config: cfg, viewport: 'desktop', log: quiet }), (e) => e instanceof OrgGuardError && /org_b, expected org_a/.test(e.message));
  const g = checkpointGraph(out);
  assert.equal(g.snapshot.status, 'interrupted');
  assert.match(g.snapshot.stopReason ?? '', /org guard/);
  assert.ok(!g.states.some((s) => s.route === '/org/b'), 'no state from the other org');
  assert.ok(g.snapshot.orgGuard?.seen.includes('org_b'));
});

test('without expectOrgId the first org is pinned', async () => {
  const { cfg, out } = cfgFor('/org', ATT);
  await assert.rejects(crawl({ config: cfg, viewport: 'desktop', log: quiet }), OrgGuardError);
  assert.ok(!checkpointGraph(out).states.some((s) => s.route === '/org/b'));
});

test('a forbidden org at the start URL records nothing', async () => {
  const { cfg, out } = cfgFor('/org/att', ATT);
  await assert.rejects(crawl({ config: cfg, viewport: 'desktop', log: quiet }), /org_att is forbidden/);
  assert.equal(checkpointGraph(out).states.length, 0);
});

test('a signed-out page stops a signed-in crawl', async () => {
  const { cfg } = cfgFor('/org/anon', ATT);
  await assert.rejects(crawl({ config: cfg, viewport: 'desktop', log: quiet }), /no signed-in user/);
});
