// safety.webSocketBlock (D16, ported from PR #7 onto the D3 layers): every page socket is closed
// before it connects unless a rule names its URL; such a socket is relayed through Node with the
// frame filter: a JSON object whose top-level `type` is one of the rule's `allowTypes` goes on,
// anything else (another type, however written, a binary frame, a frame that is not JSON) is dropped.
// Review findings 3, 5, 10: the relay's upstream closes with its page's document, the context and the
// browser (a kill included); it must open in time; it connects to the address that was checked.
// Fake Clerk app's /ws/ page, plus loopback servers of its own.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer as createHttpServer, type IncomingMessage } from 'node:http';
import { createServer, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page, WebSocketRoute } from 'playwright';
import { buildConfig, configHash, ConfigError, type CrawlConfig } from '../src/config.ts';
import { crawl, Crawler } from '../src/crawler.ts';
import { browserPid } from '../src/crawl/browser-process.ts';
import { checkRelayTarget, duplicateKey, frameLabel, RelayRegistry, relaySocket, relayTargetRefusal, resolveUndiciAgent, wsGuard, type WsRelayCounts } from '../src/crawl/ws-relay.ts';
import { acceptWebSocket, type WsFrame } from './fixtures/server.ts';
import { startClerkApp, type ClerkApp } from './fixtures/clerk-app.ts';

const CONVEX = { url: '^wss://[a-z0-9-]+\\.convex\\.cloud/', allowTypes: ['Connect', 'ModifyQuerySet', 'Authenticate', 'Event'] };

let app: ClerkApp;
const made: string[] = [];
before(async () => {
  app = await startClerkApp();
});
after(async () => {
  await app?.close();
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

test('wsGuard: a rule names the sockets that may connect; only frames of an allowed type go on (decided on the parsed type)', () => {
  const g = wsGuard([CONVEX]);
  const rule = g.match('wss://happy-otter-123.convex.cloud/api/1.17.0/sync')!;
  assert.ok(rule);
  assert.equal(g.match('wss://evil.test/convex.cloud/'), null);
  assert.equal(g.match('ws://happy-otter-123.convex.cloud/api/sync'), null);
  assert.equal(g.dropReason(rule, JSON.stringify({ type: 'Connect', sessionId: 's' })), null);
  assert.equal(g.dropReason(rule, JSON.stringify({ type: 'ModifyQuerySet', modifications: [] })), null);
  assert.equal(g.dropReason(rule, JSON.stringify({ type: 'Authenticate', tokenType: 'User', value: 'jwt' })), null);
  assert.equal(g.dropReason(rule, JSON.stringify({ type: 'Event', eventType: 'ClientConnect' })), null);
  assert.match(g.dropReason(rule, JSON.stringify({ type: 'Mutation', udfPath: 'posts:create' }))!, /not in allowTypes/);
  assert.match(g.dropReason(rule, JSON.stringify({ type: 'Action', udfPath: 'ai:generate' }))!, /not in allowTypes/);
  assert.match(g.dropReason(rule, '{"type" : "mutation"}')!, /not in allowTypes/, 'another case is another type');
  assert.match(g.dropReason(rule, '{"type":"\\u004dutation"}')!, /not in allowTypes/, 'an escaped name parses to Mutation');
  // Review finding 13: what the old text pattern let through.
  assert.match(g.dropReason(rule, '{"type":"Mutation\\u0000"}')!, /not in allowTypes/, 'a trailing NUL');
  assert.equal(g.dropReason(rule, '{"type":["Mutation"]}'), 'no string type', 'an array-typed type');
  assert.equal(g.dropReason(rule, '{"type":"Connect ","x":1}')!.includes('not in allowTypes'), true, 'not exactly an allowed type');
  assert.equal(g.dropReason(rule, '[{"type":"Connect"}]'), 'not a JSON object', 'a batch');
  assert.equal(g.dropReason(rule, '{"udfPath":"posts:create"}'), 'no string type');
  assert.equal(g.dropReason(rule, '"Connect"'), 'not a JSON object');
  assert.equal(g.dropReason(rule, Buffer.from([1, 2, 3])), 'binary frame');
  assert.equal(g.dropReason(rule, 'not json'), 'not JSON');
  assert.equal(frameLabel(JSON.stringify({ type: 'Mutation', udfPath: 'posts:create', args: [{ secret: 'x' }] })), 'Mutation posts:create');
  assert.equal(frameLabel(Buffer.from([1, 2])), 'binary (2 bytes)');
  assert.equal(frameLabel('nope'), 'text (4 chars)');
});

test('round-2 review N10: a frame with a key twice in one object is dropped, whichever value JSON.parse keeps', () => {
  const g = wsGuard([CONVEX]);
  const rule = g.guards[0];
  for (const f of [
    '{"type":"Mutation","type":"ModifyQuerySet"}',
    '{"type":"ModifyQuerySet","type":"Mutation"}',
    '{"type":"Mutation","\\u0074ype":"Event"}',
    '{"type":"Event","eventType":"x","eventType":"y"}',
    '{"type":"ModifyQuerySet","modifications":[{"type":"Add","type":"Remove"}]}',
  ]) assert.equal(g.dropReason(rule, f), 'a key is repeated in one object', f);
  assert.equal(duplicateKey('{"a":{"type":1},"b":{"type":2},"c":[{"type":3},{"type":4}]}'), false, 'the same key in different objects');
  assert.equal(duplicateKey('{"a":"\\"type\\":1,\\"type\\":2","type":"Event"}'), false, 'keys inside a string value');
  assert.equal(duplicateKey('{"a":"x\\\\","a":1}'), true, 'after an escaped backslash at the end of a string');
  assert.equal(g.dropReason(rule, '{"type":"ModifyQuerySet","modifications":[{"type":"Add"},{"type":"Remove"}]}'), null);
  assert.equal(frameLabel('{"type":"Mutation","udfPath":"posts:create","type":"Connect"}'), 'repeated keys', 'the label names neither value');
});

test('safety.webSocketAllowActions: only an Action of a listed name (exactly, no component) goes on; never a Mutation', () => {
  const g = wsGuard([CONVEX], [{ name: 'autumn:listProducts', reason: 'reads the product list' }]);
  const rule = g.guards[0];
  const action = (o: Record<string, unknown>): string => JSON.stringify({ type: 'Action', requestId: 1, args: [{}], ...o });
  assert.deepEqual(g.verdict(rule, action({ udfPath: 'autumn:listProducts' })), { drop: null, action: 'autumn:listProducts' });
  assert.deepEqual(g.verdict(rule, JSON.stringify({ type: 'Connect' })), { drop: null, action: null });
  for (const [f, why] of [
    [JSON.stringify({ type: 'Mutation', udfPath: 'autumn:listProducts', args: [{}] }), 'a Mutation of the same name'],
    [action({ udfPath: 'autumn:createCustomer' }), 'an Action not listed'],
    [action({ udfPath: 'autumn:listproducts' }), 'another case'],
    [action({ udfPath: 'autumn:listProducts ' }), 'not exactly the name'],
    [action({ udfPath: 'autumn.js:listProducts' }), 'another spelling of the module'],
    [action({ udfPath: 'autumn:listProducts', componentPath: 'autumn' }), 'a component\'s function'],
    [action({ udfPath: ['autumn:listProducts'] }), 'not a string'],
    ['{"type":"Action","udfPath":"autumn:listProducts","type":"Mutation"}', 'a duplicate type'],
  ] as const) assert.notEqual(g.verdict(rule, f).drop, null, why);
  assert.match(g.dropReason(rule, action({ udfPath: 'ai:generate' }))!, /not in allowTypes \(nor a function of safety\.webSocketAllowActions\)/);
  // Without the list, every Action is dropped as before.
  assert.match(wsGuard([CONVEX]).dropReason(rule, action({ udfPath: 'autumn:listProducts' }))!, /^type "Action" is not in allowTypes$/);
});

test('resolveUndiciAgent: finds Agent on globalDispatcher.1 (Node 22-24), globalDispatcher.2 (Node 26), or wrapped in Dispatcher1Wrapper', () => {
  class Agent {
    async close() {}
    async destroy() {}
  }
  class Dispatcher1Wrapper {
    dispatcher: unknown;
    constructor(d: unknown) { this.dispatcher = d; }
  }
  const s1 = Symbol.for('undici.globalDispatcher.1');
  const s2 = Symbol.for('undici.globalDispatcher.2');
  assert.equal(resolveUndiciAgent({ [s1]: new Agent() }), Agent, 'Node 22-24: Agent on .1');
  assert.equal(resolveUndiciAgent({ [s1]: new Dispatcher1Wrapper({}), [s2]: new Agent() }), Agent, 'Node 26: Agent on .2 when .1 is Dispatcher1Wrapper');
  assert.equal(resolveUndiciAgent({ [s1]: new Dispatcher1Wrapper(new Agent()) }), Agent, 'fallback: Agent wrapped on .1');
  assert.equal(resolveUndiciAgent({}), null, 'missing global dispatcher returns null');
});

test('safety.webSocketAllowActions in a config: exact names with a reason, a relayed socket to use them on; the default leaves the config hash', () => {
  const base = { target: 't', startUrl: 'https://x.test/' };
  const ws = { webSocketBlock: [CONVEX] };
  const ok = buildConfig({ ...base, safety: { ...ws, webSocketAllowActions: [{ name: 'autumn:listProducts', reason: 'reads the product list only' }] } } as Parameters<typeof buildConfig>[0]);
  assert.equal(ok.safety.webSocketAllowActions.length, 1);
  for (const [actions, re, extra] of [
    [[{ name: 'autumn:*', reason: 'reads the product list only' }], /one exact function name/, ws],
    [[{ name: '.*', reason: 'reads the product list only' }], /one exact function name/, ws],
    [[{ name: 'listProducts', reason: 'reads the product list only' }], /one exact function name/, ws],
    [[{ name: 'autumn:listProducts', reason: '' }], /reason must say why/, ws],
    [[{ name: 'autumn:listProducts' }], /reason must say why/, ws],
    [[{ name: 'autumn:listProducts', reason: 'reads the product list only', allowMutation: true }], /must be \{ name, reason \}/, ws],
    [[{ name: 'a:b', reason: 'reads the product list only' }, { name: 'a:b', reason: 'reads the product list only' }], /listed twice/, ws],
    [[{ name: 'autumn:listProducts', reason: 'reads the product list only' }], /needs a safety\.webSocketBlock rule/, {}],
    ['autumn:listProducts', /must be an array/, ws],
  ] as const) {
    assert.throws(() => buildConfig({ ...base, safety: { ...extra, webSocketAllowActions: actions } } as unknown as Parameters<typeof buildConfig>[0]), (e: unknown) => e instanceof ConfigError && re.test(e.message), JSON.stringify(actions));
  }
  const plain = buildConfig(base);
  assert.deepEqual(plain.safety.webSocketAllowActions, []);
  assert.equal(configHash(buildConfig({ ...base, safety: { webSocketAllowActions: [] } } as Parameters<typeof buildConfig>[0])), configHash(plain), 'the default [] leaves the hash');
  const fixture = { target: 'fixture', startUrl: 'http://127.0.0.1:1/', politeness: { maxLoadAvg: 30 } };
  assert.equal(configHash(buildConfig(fixture)), '888a02c1e51b762436501771debdc13722ba9c9404d016971b44520c3995dbe1', 'the default config hash is unchanged');
  assert.equal(configHash(buildConfig({ ...fixture, safety: { webSocketAllowActions: [], webSocketBlock: [], clerkDevHandshake: null } } as Parameters<typeof buildConfig>[0])), configHash(buildConfig(fixture)));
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

function cfgFor(rules: { url: string; allowTypes: string[] }[], maxStates = 1, screenshots = false): CrawlConfig {
  const outDir = mkdtempSync(join(tmpdir(), 'ariadne-ws-'));
  made.push(outDir);
  return buildConfig({
    target: 'clerk-app',
    startUrl: new URL('/ws/', app.url).href,
    budget: { maxStates, maxDepth: 2, timeLimitSec: 120, perRouteCap: 2, maxActionsPerState: 2, maxSelectOptions: 1 },
    politeness: { actionDelayMs: 250, settleTimeoutMs: 1500, navigationTimeoutMs: 10_000, maxLoadAvg: 0, loadWaitSec: 1 },
    safety: { webSocketBlock: rules },
    screenshots,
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
  const rule = { url: '^ws://127\\.0\\.0\\.1:\\d+/api/sync$', allowTypes: ['Connect', 'ModifyQuerySet'] };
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
  assert.match(log, /ws: dropped Mutation posts:create on 127\.0\.0\.1:\d+ \(type "Mutation" is not in allowTypes\)/);
  assert.match(log, /ws: dropped binary \(3 bytes\)/);
  assert.ok(!log.includes('"title"'), 'frame content is never logged');
});

// ---------- the relay's lifecycle (review findings 3, 5, 10) ----------

const RULE = { url: '^ws://127\\.0\\.0\\.1:\\d+/api/sync$', allowTypes: ['Connect', 'ModifyQuerySet'] };

/** Resolves once `cond` holds (polled), or with false after `ms`. */
async function until(cond: () => boolean, ms = 3000): Promise<boolean> {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (cond()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return cond();
}

/**
 * A crawl of /ws/ (its socket relayed) that runs `onFirst` at the first action, while the relayed
 * socket is open on the fixture; returns the crawl's outcome (or its error) and the log.
 */
async function crawlWith(onFirst: (page: Page, c: Crawler) => Promise<void>, maxStates = 2): Promise<{ status: string | null; error: string | null; log: string; crawler: Crawler }> {
  const lines: string[] = [];
  let fired = false;
  // The reviewer's probe: an upstream that never answers a close frame, so only the relay's own
  // teardown can end the connection.
  app.ignoreWsClose = true;
  const c: Crawler = new Crawler({
    config: cfgFor([RULE], maxStates), viewport: 'desktop', log: (m) => lines.push(m),
    testHooks: {
      'before-perform': async (page) => {
        if (fired || new URL(page.url()).pathname !== '/ws/') return;
        fired = true;
        assert.ok(await until(() => app.openSockets() >= 1), 'the relayed socket is open on the server before the event');
        await onFirst(page, c);
      },
    },
  });
  try {
    const { graph } = await c.run();
    return { status: graph.snapshot.status, error: null, log: lines.join('\n'), crawler: c };
  } catch (e) {
    return { status: null, error: (e as Error).message, log: lines.join('\n'), crawler: c };
  } finally {
    app.ignoreWsClose = false;
  }
}

test('review, finding 3: the page navigating to a new document closes its relayed socket upstream; the session end closes the rest', { timeout: 120_000 }, async () => {
  const seen: { path: string; open: number }[] = [];
  const lines: string[] = [];
  app.ignoreWsClose = true; // the reviewer's probe: the upstream never answers a close frame
  const c = new Crawler({
    config: cfgFor([RULE], 3), viewport: 'desktop', log: (m) => lines.push(m),
    testHooks: {
      'before-perform': async (page) => {
        const path = new URL(page.url()).pathname;
        // On /ws/next, the document that opened the socket is gone: its upstream must be too.
        seen.push({ path, open: path === '/ws/next' ? ((await until(() => app.openSockets() === 0, 3000)), app.openSockets()) : app.openSockets() });
      },
    },
  });
  let graph;
  try {
    ({ graph } = await c.run());
  } finally {
    app.ignoreWsClose = false;
  }
  const log = lines.join('\n');
  assert.deepEqual(graph.states.map((s) => new URL(s.url).pathname).sort(), ['/ws/', '/ws/next'], log);
  const onNext = seen.find((x) => x.path === '/ws/next');
  assert.ok(onNext, `an action was tried on /ws/next: ${JSON.stringify(seen)}`);
  assert.equal(onNext!.open, 0, `no upstream socket left open after navigating away\n${log}`);
  // The page's own socket closing (Playwright reports it as the document goes) or the crawler's
  // main-frame navigation hook, whichever comes first, closes the relay; its connection is destroyed
  // after the close grace although the server never answers.
  assert.ok(await until(() => app.openSockets() === 0), 'none open after the session');
  assert.equal(c.openRelays, 0);
});

test('review, finding 3: the context closing closes the relayed socket upstream', { timeout: 120_000 }, async () => {
  let after = -1;
  const r = await crawlWith(async (page) => {
    await page.context().close();
    await until(() => app.openSockets() === 0);
    after = app.openSockets();
  });
  assert.equal(after, 0, `${r.status ?? r.error}\n${r.log}`);
  // Playwright closes the context's pages first: the page's own hook may report it before the context's.
  assert.match(r.log, /ws: 1 relayed socket closed \((the page closed|the browser context closed)\)/);
  assert.ok(await until(() => app.openSockets() === 0));
});

test('review, finding 3: the page closing closes its relayed socket upstream', { timeout: 120_000 }, async () => {
  let after = -1;
  const r = await crawlWith(async (page) => {
    await page.close();
    await until(() => app.openSockets() === 0);
    after = app.openSockets();
  });
  assert.equal(after, 0, `${r.status ?? r.error}\n${r.log}`);
  assert.match(r.log, /ws: 1 relayed socket closed \(the page closed\)/);
  assert.ok(await until(() => app.openSockets() === 0));
});

test('review of the hang fix, point 6.4: a killed browser (the kill path of browser-process.ts) leaves no relayed socket open upstream', {
  timeout: 120_000,
  // browserPid reads /proc, so it finds the browser on Linux only (browser-process.ts); elsewhere there is no kill path to test.
  skip: process.platform !== 'linux' && 'browserPid reads /proc (Linux only)',
}, async () => {
  let after = -1;
  let pid: number | null = null;
  const r = await crawlWith(async (page) => {
    pid = await browserPid(page.context().browser()!);
    assert.ok(pid, 'the browser is this process\'s child');
    process.kill(-pid!, 'SIGKILL');
    await until(() => app.openSockets() === 0, 5000);
    after = app.openSockets();
  });
  assert.equal(after, 0, `${r.status ?? r.error}\n${r.log}`);
  // The dead browser's pages report 'close' too: whichever hook runs first closes the relay.
  assert.match(r.log, /ws: 1 relayed socket closed \((the page closed|the browser went away)\)/);
  assert.ok(await until(() => app.openSockets() === 0));
});

/** A WebSocketRoute stand-in: the page side of a relay, driven by the test. */
function fakeRoute(url: string) {
  let onMsg: ((m: string | Buffer) => void) | null = null;
  let onCl: ((code?: number, reason?: string) => void) | null = null;
  const sent: (string | Buffer)[] = [];
  const closes: { code?: number; reason?: string }[] = [];
  const route = {
    url: () => url,
    onMessage: (h: (m: string | Buffer) => void) => { onMsg = h; },
    onClose: (h: (code?: number, reason?: string) => void) => { onCl = h; },
    send: (m: string | Buffer) => { sent.push(m); },
    close: async (o: { code?: number; reason?: string } = {}) => { closes.push(o); },
  } as unknown as WebSocketRoute;
  return { route, sent, closes, fromPage: (m: string) => onMsg!(m), pageCloses: () => onCl?.(1000, '') };
}

const counts = (): WsRelayCounts => ({ closed: 0, relayed: 0, framesSent: 0, framesDropped: 0 });
const relayOpts = (over: Record<string, unknown> = {}) => ({
  rule: wsGuard([RULE]).guards[0], guard: wsGuard([RULE]), origin: 'http://127.0.0.1:1', userAgent: 't', loopbackCrawl: true,
  counts: counts(), onDrop: () => {}, log: () => {}, ...over,
});

/** A TCP server that accepts and never answers the upgrade. */
async function silentServer(): Promise<{ port: number; open: () => number; close: () => Promise<void> }> {
  const socks = new Set<Socket>();
  const srv = createServer((s) => {
    s.resume(); // reads (and drops) what arrives, so the client's FIN is seen and the socket closes
    socks.add(s);
    s.on('close', () => socks.delete(s));
    s.on('error', () => {});
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  return {
    port: (srv.address() as { port: number }).port,
    open: () => socks.size,
    close: async () => {
      for (const s of socks) s.destroy();
      await new Promise((r) => srv.close(r));
    },
  };
}

test('review, finding 5: an upstream that never answers the upgrade is given up within the connect bound: the page sees 1011 and the TCP connection is closed', async () => {
  const srv = await silentServer();
  try {
    const f = fakeRoute(`ws://127.0.0.1:${srv.port}/api/sync`);
    const reg = new RelayRegistry();
    const t0 = Date.now();
    const h = await relaySocket(f.route, relayOpts({ connectTimeoutMs: 700, registry: reg, owner: {} }));
    assert.ok(h);
    assert.ok(await until(() => srv.open() === 1, 2000), 'the relay connected');
    assert.ok(await until(() => f.closes.length > 0, 3000), 'the page socket was closed');
    assert.ok(Date.now() - t0 < 2500, `closed after ${Date.now() - t0} ms`);
    assert.deepEqual(f.closes[0], { code: 1011, reason: 'relay connect timeout' });
    assert.ok(await until(() => srv.open() === 0, 3000), 'the upstream TCP connection was closed');
    assert.equal(reg.openCount, 0);
  } finally {
    await srv.close();
  }
});

test('review, finding 5: frames waiting for an upstream that does not open are capped; past the cap the relay closes (1011)', async () => {
  const srv = await silentServer();
  try {
    const f = fakeRoute(`ws://127.0.0.1:${srv.port}/api/sync`);
    const c = counts();
    await relaySocket(f.route, relayOpts({ connectTimeoutMs: 30_000, counts: c }));
    for (let i = 0; i < 300 && f.closes.length === 0; i++) f.fromPage(JSON.stringify({ type: 'ModifyQuerySet', n: i }));
    assert.deepEqual(f.closes[0], { code: 1011, reason: 'relay buffer full' });
    assert.equal(c.framesSent, 257);
    assert.ok(await until(() => srv.open() === 0, 3000), 'the upstream TCP connection was closed');
  } finally {
    await srv.close();
  }
});

test('review, finding 10: the relay connects to the address it checked, not to a second DNS answer for the name', async () => {
  const frames: WsFrame[] = [];
  const hosts: string[] = [];
  const srv = createHttpServer();
  srv.on('upgrade', (req: IncomingMessage, socket: Socket) => {
    hosts.push(String(req.headers.host));
    acceptWebSocket(req, socket, '/api/sync', frames);
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const port = (srv.address() as { port: number }).port;
  try {
    // The name answers once, with the address the check accepts; any later lookup of it fails (or,
    // in a real rebinding, would answer a private address). rebind.invalid is not a real name either.
    let answers = 0;
    const resolve = async (): Promise<string[]> => {
      answers++;
      if (answers > 1) throw new Error('a second lookup');
      return ['127.0.0.1'];
    };
    const url = `ws://rebind.invalid:${port}/api/sync`;
    assert.deepEqual(await checkRelayTarget(url, { loopbackCrawl: true, resolve: async () => ['127.0.0.1'] }), { refusal: null, addresses: ['127.0.0.1'] });
    const f = fakeRoute(url);
    const reg = new RelayRegistry();
    const h = await relaySocket(f.route, relayOpts({ resolve, registry: reg, owner: {} }));
    assert.ok(h);
    f.fromPage(JSON.stringify({ type: 'Connect' }));
    assert.ok(await until(() => frames.some((x) => x.opcode === 1)), `the frame reached the checked address (closes: ${JSON.stringify(f.closes)})`);
    assert.equal(answers, 1, 'the name was resolved once, for the check');
    assert.deepEqual(hosts, [`rebind.invalid:${port}`], 'Host (and SNI for wss) keep the name');
    reg.closeAll('test end');
    assert.ok(await until(() => frames.some((x) => x.opcode === 8)), 'closed with a close frame');
  } finally {
    srv.closeAllConnections?.();
    await new Promise((r) => srv.close(r));
  }
});

test('hang-fix rebase (review 3, F8): a relay whose page or session closes during its DNS lookup never connects upstream; a lookup that never answers is given up at the connect bound', async () => {
  const srv = await silentServer();
  try {
    const url = `ws://slow-dns.invalid:${srv.port}/api/sync`;
    // The session ends (closeAll) while the name is being looked up.
    let answer: (a: string[]) => void = () => {};
    const f = fakeRoute(url);
    const reg = new RelayRegistry();
    const c = counts();
    const p = relaySocket(f.route, relayOpts({ resolve: () => new Promise<string[]>((r) => { answer = r; }), registry: reg, owner: {}, counts: c }));
    assert.equal(reg.closeAll('the session ended'), 0, 'a relay still looking up its name is not open');
    answer(['127.0.0.1']);
    assert.equal(await p, null);
    assert.deepEqual(f.closes, [{ code: 1001, reason: 'closed by the crawler' }]);
    assert.deepEqual([c.relayed, c.closed], [0, 1]);
    // Its page closes (or navigates) during the lookup: the same.
    const owner = {};
    const reg2 = new RelayRegistry();
    const g = fakeRoute(url);
    const p2 = relaySocket(g.route, relayOpts({ resolve: () => new Promise<string[]>((r) => { answer = r; }), registry: reg2, owner }));
    reg2.closeOwner(owner, 'the page closed');
    answer(['127.0.0.1']);
    assert.equal(await p2, null);
    // A later relay of a closed registry is refused without a lookup.
    let looked = 0;
    assert.equal(await relaySocket(fakeRoute(url).route, relayOpts({ resolve: async () => { looked++; return ['127.0.0.1']; }, registry: reg })), null);
    assert.equal(looked, 0);
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(srv.open(), 0, 'no upstream connection was opened');
    // A lookup that never answers: refused at the connect bound, the page socket closed (1008).
    const h = fakeRoute(url);
    const t0 = Date.now();
    assert.equal(await relaySocket(h.route, relayOpts({ resolve: () => new Promise<string[]>(() => {}), connectTimeoutMs: 400, registry: new RelayRegistry(), owner: {} })), null);
    assert.ok(Date.now() - t0 < 2000, `given up after ${Date.now() - t0} ms`);
    assert.deepEqual(h.closes, [{ code: 1008, reason: 'blocked by the crawler' }]);
    assert.equal(srv.open(), 0);
  } finally {
    await srv.close();
  }
});

test('signed-in review 3, B-5: a page that closes its own socket during the DNS lookup cancels the relay: nothing connects upstream', async () => {
  const srv = await silentServer();
  try {
    const url = `ws://slow-dns.invalid:${srv.port}/api/sync`;
    let answer: (a: string[]) => void = () => {};
    const f = fakeRoute(url);
    const c = counts();
    const lines: string[] = [];
    // No registry close at all: only the page socket's own close event says it is gone.
    const p = relaySocket(f.route, relayOpts({ resolve: () => new Promise<string[]>((r) => { answer = r; }), registry: new RelayRegistry(), owner: {}, counts: c, log: (l: string) => lines.push(l) }));
    f.pageCloses();
    answer(['127.0.0.1']);
    assert.equal(await p, null, 'the relay was set up after its page socket had closed');
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(srv.open(), 0, 'no upstream connection was opened');
    assert.deepEqual([c.relayed, c.closed], [0, 1]);
    assert.ok(lines.some((l) => /not relayed \(its page or the session closed/.test(l)), lines.join('\n'));
    // A relay set up in full still closes upstream on the page's close (the handler now points at it).
    const g = fakeRoute(url);
    const h = await relaySocket(g.route, relayOpts({ resolve: async () => ['127.0.0.1'], registry: new RelayRegistry(), owner: {}, connectTimeoutMs: 30_000 }));
    assert.ok(h && h.open);
    g.pageCloses();
    assert.equal(h.open, false, 'the page closing closes the relay');
    assert.deepEqual(g.closes, [], 'the page side, closed already, is not closed again');
  } finally {
    await srv.close();
  }
});

test('safety.webSocketAllowActions in a crawl: the listed action reaches the server, counted and logged by name; everything else on the page is dropped', async () => {
  const framesBefore = app.wsFrames.length;
  const lines: string[] = [];
  const rule = { url: '^ws://127\\.0\\.0\\.1:\\d+/api/sync$', allowTypes: ['Connect'] };
  const cfg = cfgFor([rule]);
  cfg.startUrl = new URL('/ws-actions/', app.url).href;
  cfg.safety.webSocketAllowActions = [{ name: 'billing:listProducts', reason: 'reads the product list only (test)' }];
  const { graph } = await crawl({ config: cfg, viewport: 'desktop', log: (m) => lines.push(m) });
  const log = lines.join('\n');
  assert.equal(graph.states.length, 1, log);
  const got = app.wsFrames.slice(framesBefore).filter((f) => f.opcode === 1).map((f) => JSON.parse(f.data) as { type: string; udfPath?: string; componentPath?: string });
  const n = graph.snapshot.webSockets!.relayed; // one socket per load of the page
  assert.ok(n >= 1, log);
  assert.deepEqual(got.map((f) => `${f.type} ${f.udfPath ?? ''}${f.componentPath ? ` (${f.componentPath})` : ''}`.trim()), Array(n).fill(['Connect', 'Action billing:listProducts']).flat(), log);
  assert.match(log, /ws: let through Action billing:listProducts on 127\.0\.0\.1:\d+ \(safety\.webSocketAllowActions\)/);
  assert.match(log, /ws: dropped Action billing:charge on .* \(type "Action" is not in allowTypes \(nor a function of safety\.webSocketAllowActions\)\)/);
  assert.match(log, /ws: dropped Mutation billing:listProducts on .*not in allowTypes/);
  assert.match(log, /ws: dropped repeated keys on .*\(a key is repeated in one object\)/);
  assert.match(log, new RegExp(`^ {2}ws: ${n} action frame\\(s\\) let through by safety\\.webSocketAllowActions:$`, 'm'));
  assert.match(log, new RegExp(`^ {4}Action billing:listProducts on 127\\.0\\.0\\.1:\\d+ ${n}$`, 'm'));
  assert.match(log, new RegExp(`^ {4}ws frame dropped: Action billing:charge on 127\\.0\\.0\\.1:\\d+ ${n}$`, 'm'));
  assert.equal(graph.snapshot.webSockets?.framesSent, 2 * n);
  assert.equal(graph.snapshot.webSockets?.framesDropped, 4 * n);
});

test('hang-fix rebase (round-3 F10): the viewport-height shot\'s reload in a fresh page goes through the relay like any page: only the named socket connects, only safe frames reach the server', { timeout: 120_000 }, async () => {
  const upBefore = app.wsUpgrades.length;
  const framesBefore = app.wsFrames.length;
  const lines: string[] = [];
  // captureTimeoutMs 1: the full-page shot times out, and the state is loaded again in a fresh page.
  const { graph } = await crawl({ config: cfgFor([RULE], 1, true), viewport: 'desktop', log: (m) => lines.push(m), captureTimeoutMs: 1 });
  const log = lines.join('\n');
  assert.equal(graph.states.length, 1, log);
  assert.match(graph.states[0].screenshotNote ?? '', /^shot at viewport height in a fresh page: /, log);
  assert.ok(log.includes('~ fresh page (after a screenshot timeout)'), log);
  const ups = app.wsUpgrades.slice(upBefore).map((h) => h.path);
  assert.ok(ups.every((p) => p === '/api/sync'), `only the named socket connects: ${ups}`);
  const ws = graph.snapshot.webSockets!;
  assert.ok(ws.relayed >= 2, `the first load and the reload in the fresh page are both relayed: ${JSON.stringify(ws)}\n${log}`);
  assert.equal(ws.framesDropped, 5 * ws.relayed, 'every relayed socket, the fresh page\'s too, dropped its unsafe frames');
  const all = app.wsFrames.slice(framesBefore);
  assert.ok(!all.some((f) => f.opcode === 2), 'no binary frame reached the server');
  const types = all.filter((f) => f.opcode === 1).map((f) => (JSON.parse(f.data) as { type: string }).type);
  assert.ok(types.every((t) => t === 'Connect' || t === 'ModifyQuerySet'), `only safe frames reached the server: ${types}`);
});
