// safety.webSocketBlock (D16, ported from PR #7 onto the D3 layers): every page socket is closed
// before it connects unless a rule names its URL; such a socket is relayed through Node with the
// frame filter: JSON text that matches none of the rule's `message` goes on, anything else (a match,
// escaped or not, a binary frame, a frame that is not JSON) is dropped. Fake Clerk app's /ws/ page.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildConfig, type CrawlConfig } from '../src/config.ts';
import { crawl } from '../src/crawler.ts';
import { frameLabel, relayTargetRefusal, wsGuard } from '../src/crawl/ws-relay.ts';
import { startClerkApp, type ClerkApp } from './fixtures/clerk-app.ts';

const CONVEX = { url: '^wss://[a-z0-9-]+\\.convex\\.cloud/', message: '"type"\\s*:\\s*"(Mutation|Action)"' };

let app: ClerkApp;
const made: string[] = [];
before(async () => {
  app = await startClerkApp();
});
after(async () => {
  await app?.close();
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

test('wsGuard: a rule names the sockets that may connect; their mutations, actions, binary and non-JSON frames are dropped', () => {
  const g = wsGuard([CONVEX]);
  const rule = g.match('wss://happy-otter-123.convex.cloud/api/1.17.0/sync')!;
  assert.ok(rule);
  assert.equal(g.match('wss://evil.test/convex.cloud/'), null);
  assert.equal(g.match('ws://happy-otter-123.convex.cloud/api/sync'), null);
  assert.equal(g.dropReason(rule, JSON.stringify({ type: 'Connect', sessionId: 's' })), null);
  assert.equal(g.dropReason(rule, JSON.stringify({ type: 'ModifyQuerySet', modifications: [] })), null);
  assert.equal(g.dropReason(rule, JSON.stringify({ type: 'Authenticate', tokenType: 'User', value: 'jwt' })), null);
  assert.match(g.dropReason(rule, JSON.stringify({ type: 'Mutation', udfPath: 'posts:create' }))!, /matches/);
  assert.match(g.dropReason(rule, JSON.stringify({ type: 'Action', udfPath: 'ai:generate' }))!, /matches/);
  assert.match(g.dropReason(rule, '{"type" : "mutation"}')!, /matches/, 'case-insensitive');
  assert.match(g.dropReason(rule, '{"type":"\\u004dutation"}')!, /matches/, 'an escaped name is caught after re-serialising');
  assert.equal(g.dropReason(rule, Buffer.from([1, 2, 3])), 'binary frame');
  assert.equal(g.dropReason(rule, 'not json'), 'not JSON');
  assert.equal(frameLabel(JSON.stringify({ type: 'Mutation', udfPath: 'posts:create', args: [{ secret: 'x' }] })), 'Mutation posts:create');
  assert.equal(frameLabel(Buffer.from([1, 2])), 'binary (2 bytes)');
  assert.equal(frameLabel('nope'), 'text (4 chars)');
});

test('relayTargetRefusal: wss on 443 to public addresses only; loopback only in a loopback crawl', async () => {
  const pub = async () => ['104.18.1.1'];
  assert.equal(await relayTargetRefusal('wss://happy-otter-123.convex.cloud/api/sync', { loopbackCrawl: false, resolve: pub }), null);
  assert.equal(await relayTargetRefusal('wss://happy-otter-123.convex.cloud:443/api/sync', { loopbackCrawl: false, resolve: pub }), null);
  assert.match((await relayTargetRefusal('ws://happy-otter-123.convex.cloud/api/sync', { loopbackCrawl: false, resolve: pub }))!, /only wss/);
  assert.match((await relayTargetRefusal('wss://happy-otter-123.convex.cloud:8443/', { loopbackCrawl: false, resolve: pub }))!, /only 443/);
  assert.match((await relayTargetRefusal('wss://u:p@x.convex.cloud/', { loopbackCrawl: false, resolve: pub }))!, /credentials/);
  assert.match((await relayTargetRefusal('wss://inside.convex.cloud/', { loopbackCrawl: false, resolve: async () => ['104.18.1.1', '10.0.0.5'] }))!, /non-public address \(10\.0\.0\.5\)/);
  assert.match((await relayTargetRefusal('wss://gone.convex.cloud/', { loopbackCrawl: false, resolve: async () => [] }))!, /resolves to nothing/);
  assert.match((await relayTargetRefusal('ws://127.0.0.1:9/', { loopbackCrawl: false }))!, /loopback socket outside a loopback crawl/);
  assert.equal(await relayTargetRefusal('ws://127.0.0.1:9/', { loopbackCrawl: true }), null);
});

function cfgFor(rules: { url: string; message: string }[]): CrawlConfig {
  const outDir = mkdtempSync(join(tmpdir(), 'ariadne-ws-'));
  made.push(outDir);
  return buildConfig({
    target: 'clerk-app',
    startUrl: new URL('/ws/', app.url).href,
    budget: { maxStates: 1, maxDepth: 1, timeLimitSec: 120, perRouteCap: 1, maxActionsPerState: 1, maxSelectOptions: 1 },
    politeness: { actionDelayMs: 250, settleTimeoutMs: 1500, navigationTimeoutMs: 10_000, maxLoadAvg: 0, loadWaitSec: 1 },
    safety: { webSocketBlock: rules },
    screenshots: false,
    outDir,
  } as Parameters<typeof buildConfig>[0]);
}

test('crawl with no rule (the default): every page socket is closed before it connects, as on dev', async () => {
  const before = app.wsUpgrades.length;
  const { graph } = await crawl({ config: cfgFor([]), viewport: 'desktop', log: () => {} });
  assert.equal(graph.states.length, 1);
  assert.equal(app.wsUpgrades.length, before, 'no socket reached the server');
  assert.equal(graph.snapshot.webSockets, undefined, 'nothing to report without a rule');
});

test('crawl with a rule: its socket is relayed with only the safe frames; a socket no rule names stays closed', async () => {
  const upBefore = app.wsUpgrades.length;
  const framesBefore = app.wsFrames.length;
  const lines: string[] = [];
  const rule = { url: '^ws://127\\.0\\.0\\.1:\\d+/api/sync$', message: CONVEX.message };
  const { graph } = await crawl({ config: cfgFor([rule]), viewport: 'desktop', log: (m) => lines.push(m) });
  const log = lines.join('\n');
  assert.equal(graph.states.length, 1, log);
  const ups = app.wsUpgrades.slice(upBefore).map((h) => h.path);
  assert.ok(ups.length >= 1, log);
  assert.ok(ups.every((p) => p === '/api/sync'), `only the named socket connects: ${ups}`);
  // Data frames (a close frame, opcode 8, ends each relayed socket).
  const all = app.wsFrames.slice(framesBefore);
  assert.ok(!all.some((f) => f.opcode === 2), 'no binary frame reached the server');
  const frames = all.filter((f) => f.opcode === 1);
  const types = frames.map((f) => (JSON.parse(f.data) as { type: string }).type);
  assert.ok(types.length >= 2, log);
  assert.ok(types.every((t) => t === 'Connect' || t === 'ModifyQuerySet'), `only safe frames reached the server: ${types}`);
  const ws = graph.snapshot.webSockets!;
  assert.ok(ws.relayed >= 1 && ws.closed >= 1, JSON.stringify(ws));
  assert.equal(ws.framesSent, types.length);
  assert.equal(ws.framesDropped, 5 * ws.relayed, 'two mutations, an action, a non-JSON and a binary frame per relayed socket');
  assert.match(log, /ws: dropped Mutation posts:create on 127\.0\.0\.1:\d+ \(matches /);
  assert.match(log, /ws: dropped binary \(3 bytes\)/);
  assert.ok(!log.includes('"title"'), 'frame content is never logged');
});
