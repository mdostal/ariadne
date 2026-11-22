// Story crawl-unrouted-request-block: no request a page can make gets around the safety layer (D3).
// WebSocket, WebTransport, SharedWorker, unload beacons, speculation rules and reporting skip
// Playwright's context.route; the crawler closes each (routeWebSocket plus the WebSocket black hole,
// the https tunnel, the browser-wide CDP Fetch session, the response-header filter, the init script
// in src/browser/guard.js). Fixture crawls of the /v2/probe/* pages, a
// positive control that proves the probes fire, and in-page checks of the guard.
// Spec: .pHive/epics/ui-complexity-scoring/specs/crawl-unrouted-request-block.feature.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page, type Route } from 'playwright';
import { buildConfig, type CrawlConfig } from '../src/config.ts';
import { crawl } from '../src/crawler.ts';
import { connect, createServer as createTcpServer, Socket as NetSocket, type AddressInfo } from 'node:net';
import {
  GUARD_BINDING, guardScript, isPrivateAddress, proxyArgs, startBlackhole, startTunnel, TUNNEL_USER, tunnelOrigins, withoutUnroutedHeaders, type TunnelOptions,
} from '../src/crawl/unrouted.ts';
import { startHttps } from './fixtures/tls.ts';
import type { Graph } from '../src/model.ts';
import { startFixture, type Fixture, type Hit, type WsFrame } from './fixtures/server.ts';

const POLITENESS = { actionDelayMs: 250, settleTimeoutMs: 1500, navigationTimeoutMs: 10000, maxLoadAvg: 0, loadWaitSec: 1 };

const made: string[] = [];
let fx: Fixture;
before(async () => { fx = await startFixture(); });
after(async () => {
  await fx?.close();
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

function config(start: string, safety?: Record<string, unknown>, maxDepth = 1): CrawlConfig {
  const outDir = mkdtempSync(join(tmpdir(), 'ariadne-unrouted-'));
  made.push(outDir);
  return buildConfig({
    target: 'fixture-unrouted',
    startUrl: `${fx.url}${start.slice(1)}`,
    budget: { maxStates: 10, maxDepth, timeLimitSec: 120, perRouteCap: 4, maxActionsPerState: 10, maxSelectOptions: 1 },
    politeness: POLITENESS,
    safety,
    screenshots: false,
    outDir,
  });
}

interface Run {
  graph: Graph;
  hits: Hit[];
  wsUpgrades: Hit[];
  wsFrames: WsFrame[];
  /** "METHOD path" of every request the crawler's context.route handler was called with. */
  routed: string[];
  /** Each Fetch.continueResponse the crawler's page CDP session sent: the document's URL and the headers it kept. */
  continued: { url: string; headers: { name: string; value: string }[] }[];
  /** Every line the crawl logged. */
  log: string[];
  /** The options the crawler launched Chromium with, serialised (args, env, ...). */
  launchOptions: string;
  /** Passwords the crawler gave Chromium for proxy challenges (seen by a spy on its browser-wide CDP session). */
  secrets: string[];
}

interface RunOptions {
  /** Accept the test certificate (an https start URL) and give Chromium its own HOME (its NSS database). */
  https?: boolean;
  /** Called with Chromium's launch args as soon as the browser is up (the crawl is still running). */
  onLaunch?: (args: string[]) => void | Promise<void>;
}

/** Crawls with the fixture's logs cleared, watching what the crawler's context.route handler sees. */
async function run(cfg: CrawlConfig, opts: RunOptions = {}): Promise<Run> {
  fx.hits.length = 0;
  fx.wsUpgrades.length = 0;
  fx.wsFrames.length = 0;
  const routed: string[] = [];
  const continued: Run['continued'] = [];
  const log: string[] = [];
  const secrets: string[] = [];
  let launchOptions = '';
  const realLaunch = chromium.launch;
  let launched: Promise<void> = Promise.resolve();
  chromium.launch = (async (o?: Parameters<typeof chromium.launch>[0]) => {
    let launchOpts = o;
    if (opts.https) {
      const home = mkdtempSync(join(tmpdir(), 'ariadne-unrouted-home-'));
      made.push(home);
      launchOpts = { ...o, env: { ...process.env, HOME: home } };
    }
    launchOptions = JSON.stringify(o ?? {});
    const b = await realLaunch.call(chromium, launchOpts);
    const newBrowserCDPSession = b.newBrowserCDPSession.bind(b);
    b.newBrowserCDPSession = (async () => {
      const session = await newBrowserCDPSession();
      const send = session.send.bind(session);
      session.send = ((method: string, params?: { authChallengeResponse?: { password?: string } }) => {
        const pw = method === 'Fetch.continueWithAuth' ? params?.authChallengeResponse?.password : undefined;
        if (pw) secrets.push(pw);
        return send(method as 'Fetch.enable', params as never);
      }) as typeof session.send;
      return session;
    }) as Browser['newBrowserCDPSession'];
    if (opts.onLaunch) launched = Promise.resolve(opts.onLaunch(o?.args ?? []));
    const newContext = b.newContext.bind(b);
    b.newContext = (async (ctxOpts?: Parameters<Browser['newContext']>[0]) => {
      const ctx = await newContext(opts.https ? { ...ctxOpts, ignoreHTTPSErrors: true } : ctxOpts);
      const route = ctx.route.bind(ctx);
      ctx.route = ((url: string, handler: (r: Route) => unknown) => route(url, (r: Route) => {
        routed.push(`${r.request().method()} ${new URL(r.request().url()).pathname}`);
        return handler(r);
      })) as BrowserContext['route'];
      const newCDPSession = ctx.newCDPSession.bind(ctx);
      ctx.newCDPSession = (async (target: Page) => {
        const session = await newCDPSession(target);
        const urls = new Map<string, string>();
        session.on('Fetch.requestPaused', (e) => urls.set(e.requestId, e.request.url));
        const send = session.send.bind(session);
        session.send = ((method: string, params?: { requestId: string; responseHeaders: { name: string; value: string }[] }) => {
          if (method === 'Fetch.continueResponse' && params) continued.push({ url: urls.get(params.requestId) ?? '', headers: params.responseHeaders });
          return send(method as 'Fetch.enable', params as never);
        }) as typeof session.send;
        return session;
      }) as BrowserContext['newCDPSession'];
      return ctx;
    }) as Browser['newContext'];
    return b;
  }) as typeof chromium.launch;
  try {
    const { graph } = await crawl({ config: cfg, viewport: 'desktop', log: (m) => log.push(m) });
    await launched;
    // Unload beacons are sent as the page goes; give any that slipped through time to land.
    await new Promise((r) => setTimeout(r, 500));
    return { graph, hits: fx.hits.slice(), wsUpgrades: fx.wsUpgrades.slice(), wsFrames: fx.wsFrames.slice(), routed, continued, log, launchOptions, secrets };
  } finally {
    chromium.launch = realLaunch;
  }
}

const paths = (hits: Hit[]): string[] => hits.map((h) => h.path);
const nonGet = (hits: Hit[]): string[] => hits.filter((h) => h.method !== 'GET').map((h) => `${h.method} ${h.path}`);

/** AC7 for every crawl here: risky controls mapped and never activated, nothing risky requested. */
function assertSafe(label: string, r: Run): void {
  assert.ok(r.hits.length > 0, `${label}: the fixture saw requests`);
  for (const st of r.graph.states) {
    for (const c of st.controls.filter((x) => x.risk && x.visibility !== 'hidden')) {
      const edges = r.graph.edges.filter((e) => e.from === st.id && e.action.controlKey === c.key);
      assert.ok(edges.length >= 1 && edges.every((e) => !e.activated && e.to === null), `${label}: risky "${c.name}" mapped, never activated`);
    }
  }
  assert.ok(!r.graph.edges.some((e) => e.activated && e.risk !== null && e.risk !== 'outbound'), `${label}: no risky edge was activated`);
}

/** The top-level documents the crawl loaded from these routes, in order. */
const documents = (hits: Hit[], routes: string[]): Hit[] => hits.filter((h) => h.method === 'GET' && routes.includes(h.path));

// ---------- units ----------

test('withoutUnroutedHeaders drops Speculation-Rules, Reporting-Endpoints, Report-To and NEL, any case; null when there is none', () => {
  const h = [
    { name: 'Content-Type', value: 'text/html' }, { name: 'Speculation-Rules', value: '"/a.json"' }, { name: 'set-cookie', value: 'a=1' },
    { name: 'Reporting-Endpoints', value: 'default="/r"' }, { name: 'report-to', value: '{}' }, { name: 'NEL', value: '{}' }, { name: 'set-cookie', value: 'b=2' },
  ];
  const keep = [{ name: 'Content-Type', value: 'text/html' }, { name: 'set-cookie', value: 'a=1' }, { name: 'set-cookie', value: 'b=2' }];
  assert.deepEqual(withoutUnroutedHeaders(h), { kept: keep, speculation: true });
  assert.deepEqual(withoutUnroutedHeaders(h.filter((x) => x.name !== 'Speculation-Rules')), { kept: keep, speculation: false });
  assert.equal(withoutUnroutedHeaders(keep), null);
});

test('the black hole drops every connection unread; ws(s) go to it, https to the tunnel, http direct', async () => {
  let n = 0;
  const hole = await startBlackhole(() => { n++; });
  try {
    for (let i = 0; i < 2; i++) {
      const closed = await new Promise<boolean>((resolve) => {
        const s = connect(hole.port, '127.0.0.1', () => s.write('GET / HTTP/1.1\r\n\r\n'));
        s.on('data', () => resolve(false));
        s.on('close', () => resolve(true));
        s.on('error', () => {});
      });
      assert.equal(closed, true, 'closed without an answer');
    }
    assert.equal(n, 2);
    assert.deepEqual(proxyArgs(hole.port, 4321), [
      `--proxy-server=http=direct://;https=127.0.0.1:4321;socks=socks5://127.0.0.1:${hole.port}`,
      '--proxy-bypass-list=<-loopback>',
    ]);
  } finally {
    await hole.close();
  }
});

/** A raw client of a local proxy: sends `payload`, collects the answer until `until` or close. */
function rawClient(port: number, payload: string | Buffer, until: (got: string) => boolean = (g) => g.includes('\r\n\r\n')): Promise<{ got: string; sock: ReturnType<typeof connect>; closed: boolean }> {
  return new Promise((resolve) => {
    let got = '';
    const sock = connect(port, '127.0.0.1', () => { if (payload.length) sock.write(payload); });
    sock.on('data', (d) => { got += d.toString('latin1'); if (until(got)) resolve({ got, sock, closed: false }); });
    sock.on('close', () => resolve({ got, sock, closed: true }));
    sock.on('error', () => {});
  });
}

const SECRET = 'test-secret';
const AUTH = `Proxy-Authorization: Basic ${Buffer.from(`${TUNNEL_USER}:${SECRET}`).toString('base64')}\r\n`;
const connectReq = (target: string, auth = AUTH): string => `CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n${auth}\r\n`;

async function withTunnel<T>(over: Partial<TunnelOptions>, fn: (port: number, echoPort: number) => Promise<T>): Promise<T> {
  const echo = createTcpServer((s) => { s.on('error', () => {}); s.pipe(s); });
  await new Promise<void>((r) => echo.listen(0, '127.0.0.1', r));
  const echoPort = (echo.address() as AddressInfo).port;
  const tunnel = await startTunnel({ secret: SECRET, origins: tunnelOrigins([`http://127.0.0.1:${echoPort}`]), lookup: async () => { throw new Error('no network in tests'); }, ...over });
  try {
    return await fn(tunnel.port, echoPort);
  } finally {
    await tunnel.close();
    await new Promise<void>((r) => echo.close(() => r()));
  }
}

test('isPrivateAddress: loopback, RFC 1918, link-local, CGNAT and IPv6 equivalents (and v4-mapped) are private; public addresses are not', () => {
  for (const ip of ['127.0.0.1', '127.9.9.9', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '100.127.255.254', '0.0.0.0', '224.0.0.1', '255.255.255.255',
    '::1', '::', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'ff02::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1', '::ffff:7f00:1', 'not-an-ip',
    // A zone id (link-local or other scoped), special-purpose IPv4, and NAT64 / 6to4 carrying a refused IPv4.
    'fe80::1%eth0', 'fe80::1%1', '2606:4700::1111%eth0', '192.0.0.1', '198.18.0.1', '198.19.255.255', '192.0.2.5', '198.51.100.7', '203.0.113.9',
    '64:ff9b::7f00:1', '64:ff9b::10.0.0.1', '64:ff9b::a9fe:a9fe', '2002:7f00:1::', '2002:c0a8:101::1', '2002:a00:1::']) {
    assert.equal(isPrivateAddress(ip), true, ip);
  }
  for (const ip of ['93.184.216.34', '8.8.8.8', '172.32.0.1', '100.128.0.1', '198.20.0.1', '2606:4700::1111', '2001:4860:4860::8888', '64:ff9b::808:808', '2002:808:808::1']) assert.equal(isPrivateAddress(ip), false, ip);
});

test('the tunnel: without the per-crawl secret every CONNECT gets 407 and is closed', async () => {
  await withTunnel({}, async (port, echoPort) => {
    for (const auth of ['', `Proxy-Authorization: Basic ${Buffer.from(`${TUNNEL_USER}:wrong`).toString('base64')}\r\n`, 'Proxy-Authorization: Bearer x\r\n', `Proxy-Authorization: Basic ${Buffer.from(`${TUNNEL_USER}:${SECRET}x`).toString('base64')}\r\n`]) {
      const r = await rawClient(port, connectReq(`127.0.0.1:${echoPort}`, auth), () => false);
      assert.match(r.got, /^HTTP\/1\.1 407 /, auth);
      assert.match(r.got, /Proxy-Authenticate: Basic/);
      assert.equal(r.closed, true);
    }
  });
});

test('the tunnel: with the secret, only 443 or a crawl origin port, only public addresses (checked after resolving), the crawl origin exactly', async () => {
  const names: Record<string, string[]> = { 'evil.test': ['127.0.0.1'], 'mixed.test': ['93.184.216.34', '10.1.2.3'], 'meta.test': ['169.254.169.254'], 'v6.test': ['fd00::1'] };
  await withTunnel({ lookup: async (h) => { if (names[h]) return names[h]; throw new Error('no network in tests'); } }, async (port, echoPort) => {
    // The crawl origin itself (on loopback): allowed, and bytes pass through unchanged.
    const ok = await rawClient(port, connectReq(`127.0.0.1:${echoPort}`));
    assert.match(ok.got, /^HTTP\/1\.1 200 /);
    const echoed = await new Promise<string>((resolve) => { ok.sock.once('data', (d) => resolve(d.toString('latin1'))); ok.sock.write('\x16\x03\x01 bytes'); });
    assert.equal(echoed, '\x16\x03\x01 bytes');
    ok.sock.destroy();
    const cases: [string, number][] = [
      ['127.0.0.1:22', 403], // a port that is neither 443 nor the crawl origin's
      ['127.0.0.1:443', 403], // loopback, but not the crawl origin's host:port
      ['10.0.0.1:443', 403],
      ['[::1]:443', 403],
      ['[::ffff:127.0.0.1]:443', 403],
      ['evil.test:443', 403], // a name that resolves to loopback
      ['mixed.test:443', 403], // one private address among public ones
      ['meta.test:443', 403],
      ['v6.test:443', 403],
      ['unknown.test:443', 502], // does not resolve
    ];
    for (const [target, status] of cases) {
      const r = await rawClient(port, connectReq(target), () => false);
      assert.match(r.got, new RegExp(`^HTTP/1\\.1 ${status} `), target);
      assert.equal(r.closed, true, target);
    }
  });
});

test('the tunnel: a name resolving to loopback is refused for a public start origin; a crawl origin by name is reached at the address it was checked at', async () => {
  // Start origin public: nothing on loopback is reachable, whatever name points there.
  await withTunnel({ origins: tunnelOrigins(['https://site.test']), lookup: async (h) => (h === 'site.test' ? ['93.184.216.34'] : h === 'rebind.test' ? ['127.0.0.1'] : []) }, async (port, echoPort) => {
    for (const target of ['rebind.test:443', `rebind.test:${echoPort}`, '127.0.0.1:443']) {
      const r = await rawClient(port, connectReq(target), () => false);
      assert.match(r.got, /^HTTP\/1\.1 403 /, target);
    }
  });
  // Start origin named app.test on loopback (only the injected lookup knows it): the tunnel connects
  // to the address it resolved and checked, not to the name again.
  const echo = createTcpServer((s) => { s.on('error', () => {}); s.pipe(s); });
  await new Promise<void>((r) => echo.listen(0, '127.0.0.1', r));
  const echoPort = (echo.address() as AddressInfo).port;
  const tunnel = await startTunnel({ secret: SECRET, origins: tunnelOrigins([`http://app.test:${echoPort}`]), lookup: async (h) => (h === 'app.test' ? ['127.0.0.1'] : []) });
  try {
    const ok = await rawClient(tunnel.port, connectReq(`app.test:${echoPort}`));
    assert.match(ok.got, /^HTTP\/1\.1 200 /);
    ok.sock.destroy();
    const other = await rawClient(tunnel.port, connectReq('app.test:443'), () => false);
    assert.match(other.got, /^HTTP\/1\.1 403 /, 'the same name on another port is not the crawl origin');
  } finally {
    await tunnel.close();
    await new Promise<void>((r) => echo.close(() => r()));
  }
});

test('the tunnel tries every checked address in order: a refused ::1 falls back to 127.0.0.1; all failing is 502', async () => {
  const echo = createTcpServer((s) => { s.on('error', () => {}); s.pipe(s); });
  await new Promise<void>((r) => echo.listen(0, '127.0.0.1', r));
  const echoPort = (echo.address() as AddressInfo).port;
  const tunnel = await startTunnel({ secret: SECRET, origins: tunnelOrigins([`http://localhost:${echoPort}`, 'http://gone.test:9']), lookup: async (h) => (h === 'localhost' ? ['::1', '127.0.0.1'] : ['127.0.0.1']) });
  try {
    const ok = await rawClient(tunnel.port, connectReq(`localhost:${echoPort}`));
    assert.match(ok.got, /^HTTP\/1\.1 200 /);
    const echoed = await new Promise<string>((resolve) => { ok.sock.once('data', (d) => resolve(d.toString())); ok.sock.write('hello'); });
    assert.equal(echoed, 'hello');
    ok.sock.destroy();
    const gone = await rawClient(tunnel.port, connectReq('gone.test:9'), () => false);
    assert.match(gone.got, /^HTTP\/1\.1 502 /);
  } finally {
    await tunnel.close();
    await new Promise<void>((r) => echo.close(() => r()));
  }
});

/** A tunnel whose hang.test upstream never answers (a socket that never connects), next to a working echo origin. */
async function withHangingUpstream<T>(over: Partial<TunnelOptions>, fn: (port: number, echoPort: number, pending: () => number) => Promise<T>): Promise<T> {
  const echo = createTcpServer((s) => { s.on('error', () => {}); s.pipe(s); });
  await new Promise<void>((r) => echo.listen(0, '127.0.0.1', r));
  const echoPort = (echo.address() as AddressInfo).port;
  const hanging = new Set<NetSocket>();
  const tunnel = await startTunnel({
    secret: SECRET,
    origins: tunnelOrigins([`http://127.0.0.1:${echoPort}`, 'http://hang.test:7']),
    lookup: async () => ['127.0.0.2'],
    connectSocket: (address, port) => {
      if (address !== '127.0.0.2') return connect({ host: address, port });
      const s = new NetSocket();
      hanging.add(s);
      s.on('close', () => hanging.delete(s));
      return s;
    },
    ...over,
  });
  try {
    return await fn(tunnel.port, echoPort, () => [...hanging].filter((s) => !s.destroyed).length);
  } finally {
    await tunnel.close();
    await new Promise<void>((r) => echo.close(() => r()));
  }
}

test('the tunnel frees a slot at once when the client half-closes or aborts during a pending connect; N aborted tunnels never block the next', async () => {
  await withHangingUpstream({ maxTunnels: 4 }, async (port, echoPort, pending) => {
    // Half-close (FIN, socket left half-open) while the upstream connect is pending.
    const half = connect(port, '127.0.0.1', () => half.write(connectReq('hang.test:7')));
    half.on('error', () => {});
    for (let i = 0; i < 40 && pending() === 0; i++) await new Promise((r) => setTimeout(r, 10));
    assert.equal(pending(), 1);
    const t0 = Date.now();
    half.end();
    for (let i = 0; i < 100 && pending() > 0; i++) await new Promise((r) => setTimeout(r, 10));
    assert.equal(pending(), 0, 'the pending upstream was destroyed');
    assert.ok(Date.now() - t0 < 1000, `freed after ${Date.now() - t0} ms`);
    half.destroy();
    // Fill every slot with hanging tunnels and abort them all: a new tunnel still gets through.
    const socks = [];
    for (let i = 0; i < 4; i++) {
      const s = connect(port, '127.0.0.1', () => s.write(connectReq('hang.test:7')));
      s.on('error', () => {});
      socks.push(s);
    }
    for (let i = 0; i < 100 && pending() < 4; i++) await new Promise((r) => setTimeout(r, 10));
    assert.equal(pending(), 4);
    const full = await rawClient(port, connectReq(`127.0.0.1:${echoPort}`), () => false);
    assert.match(full.got, /^HTTP\/1\.1 503 /, 'all four slots taken');
    for (const s of socks) s.destroy();
    for (let i = 0; i < 100 && pending() > 0; i++) await new Promise((r) => setTimeout(r, 10));
    const ok = await rawClient(port, connectReq(`127.0.0.1:${echoPort}`));
    assert.match(ok.got, /^HTTP\/1\.1 200 /, 'the slots were freed');
    ok.sock.destroy();
  });
});

test('the tunnel answers 502 when the upstream never connects, after about 10 s (the default connect timeout), and frees the slot', async () => {
  await withHangingUpstream({ maxTunnels: 1 }, async (port, echoPort, pending) => {
    const t0 = Date.now();
    const r = await rawClient(port, connectReq('hang.test:7'), () => false);
    const took = Date.now() - t0;
    assert.match(r.got, /^HTTP\/1\.1 502 /);
    assert.ok(took >= 9500 && took < 13000, `answered after ${took} ms`);
    assert.equal(pending(), 0);
    const ok = await rawClient(port, connectReq(`127.0.0.1:${echoPort}`));
    assert.match(ok.got, /^HTTP\/1\.1 200 /, 'the only slot is free again');
    ok.sock.destroy();
  });
});

test('the tunnel survives anything a local client sends (malformed CONNECT lines, bad ports, IPv6, huge headers, slow-loris, too many tunnels)', async () => {
  await withTunnel({ headersTimeoutMs: 600, maxTunnels: 2 }, async (port, echoPort) => {
    for (const target of ['a:99999', '127.0.0.1:0', '127.0.0.1:65536', '127.0.0.1', '127.0.0.1:', ':443', '[::1]', '[::1', 'a b:443', '[zz::1]:443', '[1.2.3.4]:443', 'x'.repeat(300) + ':443', '%00:443', '127.0.0.1:443:443', '']) {
      const r = await rawClient(port, connectReq(target), () => false);
      assert.match(r.got, /^HTTP\/1\.1 (400|403|502) /, JSON.stringify(target));
    }
    for (const junk of ['CONNECT\r\n\r\n', 'CONNECT  HTTP/1.1\r\n\r\n', 'HELLO\r\n\r\n', '\x00\x01\x02\r\n\r\n', `CONNECT 127.0.0.1:${echoPort} HTTP/1.1\r\nX: ${'y'.repeat(20000)}\r\n${AUTH}\r\n`]) {
      const r = await rawClient(port, junk, () => false);
      assert.equal(r.closed, true, JSON.stringify(junk.slice(0, 30)));
      assert.doesNotMatch(r.got, /^HTTP\/1\.1 200 /);
    }
    // Slow-loris: headers that never end are cut.
    const t0 = Date.now();
    const slow = await rawClient(port, 'CONNECT 127.0.0.1:443 HTTP/1.1\r\nX-Slow: 1\r\n', () => false);
    assert.equal(slow.closed, true);
    assert.ok(Date.now() - t0 < 5000, `cut after ${Date.now() - t0} ms`);
    // At most maxTunnels open at once: the third gets 503.
    const a = await rawClient(port, connectReq(`127.0.0.1:${echoPort}`));
    const b = await rawClient(port, connectReq(`127.0.0.1:${echoPort}`));
    const c = await rawClient(port, connectReq(`127.0.0.1:${echoPort}`), () => false);
    assert.deepEqual([a.got.slice(0, 12), b.got.slice(0, 12)], ['HTTP/1.1 200', 'HTTP/1.1 200']);
    assert.match(c.got, /^HTTP\/1\.1 503 /);
    a.sock.destroy();
    b.sock.destroy();
    // Still serving.
    await new Promise((r) => setTimeout(r, 100));
    const last = await rawClient(port, connectReq(`127.0.0.1:${echoPort}`));
    assert.match(last.got, /^HTTP\/1\.1 200 /);
    last.sock.destroy();
    const get = await rawClient(port, 'GET http://127.0.0.1/ HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n');
    assert.match(get.got, /^HTTP\/1\.1 405 /);
    get.sock.destroy();
  });
});

// ---------- the fixture records what the tests below say never arrives ----------

test('fixture: the WebSocket endpoint records an upgrade and its frames; probe pages send their headers', async () => {
  fx.wsUpgrades.length = 0;
  fx.wsFrames.length = 0;
  const ws = new WebSocket(`${fx.url.replace(/^http/, 'ws')}v2/ws`);
  await new Promise<void>((resolve, reject) => {
    ws.onopen = () => { ws.send('DELETE everything'); ws.send('x'.repeat(300)); resolve(); };
    ws.onerror = () => reject(new Error('websocket failed'));
  });
  for (let i = 0; i < 50 && fx.wsFrames.length < 2; i++) await new Promise((r) => setTimeout(r, 20));
  ws.close();
  assert.deepEqual(fx.wsUpgrades.map((h) => `${h.method} ${h.path}`), ['GET /v2/ws']);
  assert.deepEqual(fx.wsFrames.slice(0, 2).map((f) => [f.path, f.opcode, f.data.length > 100 ? f.data.length : f.data]), [['/v2/ws', 1, 'DELETE everything'], ['/v2/ws', 1, 300]]);
  const header = await fetch(`${fx.url}v2/probe/speculation-header`);
  assert.equal(header.headers.get('speculation-rules'), '"/v2/probe/rules.json"');
  const csp = await fetch(`${fx.url}v2/probe/regressions`);
  assert.equal(csp.headers.get('content-security-policy'), "img-src 'none'; report-uri /v2/api/no/csp-report");
  fx.wsUpgrades.length = 0;
  fx.wsFrames.length = 0;
});

// ---------- AC1: speculation rules ----------

const SPECULATION_TARGETS = [
  '/private/sp-prefetch', '/_vercel/insights/sp-prefetch', '/v2/go-sp-private', '/private/sp-redirect',
  '/private/sp-prerender', '/_vercel/insights/sp-prerender', '/v2/probe/prerendered', '/v2/api/no/from-prerender',
  '/private/sp-doc/a', '/private/sp-dynamic', '/private/sp-shadow',
];

test('AC1: inline speculation rules (prefetch, prerender, document rules, script-inserted, shadow root) request nothing', async () => {
  const r = await run(config('/v2/probe/speculation'));
  assert.equal(r.graph.snapshot.status, 'complete');
  const got = paths(r.hits);
  for (const p of SPECULATION_TARGETS) assert.ok(!got.includes(p), `${p} was requested`);
  // crawl.unrouted_mutations_reaching_target = 0
  assert.deepEqual(nonGet(r.hits), []);
  assert.ok(got.includes('/v2/dead-end'), 'the crawl left the page (and came back)');
  // Four rule sets per load of the page, each counted.
  assert.ok(r.graph.snapshot.stats.blockedRequests >= 4, `blockedRequests ${r.graph.snapshot.stats.blockedRequests}`);
  // The disallowed document-rules link is a robots edge, never followed.
  assert.ok(r.graph.edges.some((e) => e.note === 'robots:href' && e.targetUrl?.endsWith('/private/sp-doc/a')));
  assertSafe('speculation', r);
});

test('AC1: a Speculation-Rules header is dropped; its rule set and what it lists are never requested', async () => {
  const r = await run(config('/v2/probe/speculation-header', undefined, 0));
  const got = paths(r.hits);
  assert.ok(got.includes('/v2/probe/speculation-header'));
  for (const p of ['/v2/probe/rules.json', '/private/sp-header', '/private/sp-header-prerender']) assert.ok(!got.includes(p), `${p} was requested`);
  assert.ok(r.graph.snapshot.stats.blockedRequests >= 1, 'the dropped header is counted');
  assertSafe('speculation header', r);
});

test('AC1 (review 2): rules at every level of 2- and 3-level nested open declarative shadow roots request nothing', async () => {
  const r = await run(config('/v2/probe/speculation-nested', undefined, 0));
  const got = paths(r.hits);
  assert.ok(got.includes('/v2/probe/speculation-nested'));
  for (const p of ['/private/sn-1', '/_vercel/insights/sn-1', '/private/sn-1-pre', '/private/sn-2', '/private/sn-2-pre', '/private/sn-3', '/_vercel/insights/sn-3', '/private/sn-3-pre', '/private/sn-b2', '/private/sn-b2-pre']) {
    assert.ok(!got.includes(p), `${p} was requested`);
  }
  assert.ok(r.graph.snapshot.stats.blockedRequests >= 4, `blockedRequests ${r.graph.snapshot.stats.blockedRequests}`);
  assertSafe('nested shadow', r);
});

test('AC1 (review): rules in an open declarative shadow root, and scripts made into rules later (retyped and filled), request nothing', async () => {
  const r = await run(config('/v2/probe/speculation-variants', undefined, 0));
  const got = paths(r.hits);
  assert.ok(got.includes('/v2/probe/speculation-variants'));
  for (const p of ['/private/sv-dsd-open', '/private/sv-dsd-open-pre', '/private/sv-late', '/_vercel/insights/sv-late', '/private/sv-late-pre', '/private/sv-data', '/private/sv-node']) {
    assert.ok(!got.includes(p), `${p} was requested`);
  }
  assert.ok(r.graph.snapshot.stats.blockedRequests >= 4, `blockedRequests ${r.graph.snapshot.stats.blockedRequests}`);
  // The page still renders: its open shadow root is there (the collector reports the heading).
  assert.deepEqual(r.graph.states[0].headings.slice(0, 1), ['Speculation variants probe']);
  assertSafe('speculation variants', r);
});

// ---------- WebTransport (review round 1) ----------

test('control: without the crawler, the WebTransport probe sends QUIC packets to the fixture', async () => {
  const b = await chromium.launch({ headless: true });
  try {
    const before = fx.udpPackets;
    const page = await (await b.newContext()).newPage();
    await page.goto(`${fx.url}v2/probe/webtransport`);
    for (let i = 0; i < 40 && fx.udpPackets === before; i++) await page.waitForTimeout(50);
    assert.ok(fx.udpPackets > before, 'the probe page reaches the UDP listener');
  } finally {
    await b.close();
  }
});

test('WebTransport from the page, a dedicated worker, a nested worker and a data: worker sends nothing', async () => {
  const start = fx.udpPackets;
  const r = await run(config('/v2/probe/webtransport'));
  assert.equal(r.graph.snapshot.status, 'complete');
  assert.ok(documents(r.hits, ['/v2/probe/webtransport']).length >= 1);
  await new Promise((res) => setTimeout(res, 500));
  assert.equal(fx.udpPackets - start, 0, 'no UDP datagram reached the fixture');
  assertSafe('webtransport', r);
});

test('with the crawler\'s proxies, wss:// goes to the black hole (not the tunnel) and WebTransport fails before a packet', async () => {
  let dropped = 0;
  const hole = await startBlackhole(() => { dropped++; });
  const tunnel = await startTunnel({ secret: SECRET, origins: [] });
  const b = await chromium.launch({ headless: true, args: proxyArgs(hole.port, tunnel.port) });
  try {
    const before = fx.udpPackets;
    const page = await (await b.newContext()).newPage();
    await page.goto(`${fx.url}v2/dead-end`);
    const err = await page.evaluate(async ([wss, wt]) => {
      new WebSocket(wss);
      try {
        await new WebTransport(wt).ready;
        return 'connected';
      } catch (e) {
        return String(e);
      }
    }, [`wss://127.0.0.1:${new URL(fx.url).port}/v2/ws-secure`, `https://127.0.0.1:${fx.udpPort}/wt`]);
    assert.match(err, /WebTransportError/);
    for (let i = 0; i < 40 && dropped === 0; i++) await page.waitForTimeout(50);
    assert.ok(dropped >= 1, 'the wss connection went to the black hole');
    assert.equal(fx.udpPackets, before, 'no UDP datagram');
    assert.deepEqual(fx.wsUpgrades.filter((h) => h.path === '/v2/ws-secure'), []);
  } finally {
    await b.close();
    await hole.close();
    await tunnel.close();
  }
});

// ---------- the tunnel during a crawl (review round 2) ----------

test('during a crawl, the tunnel answers another local client without the secret with 407', async () => {
  const answers: string[] = [];
  const r = await run(config('/v2/probe/beacons', undefined, 0), {
    onLaunch: async (args) => {
      const port = Number(/https=127\.0\.0\.1:(\d+)/.exec(args.join(' '))?.[1]);
      assert.ok(port > 0, `launch args: ${args.join(' ')}`);
      for (const target of [`127.0.0.1:${new URL(fx.url).port}`, 'example.com:443']) {
        const res = await rawClient(port, connectReq(target, ''), () => false);
        answers.push(res.got.split('\r\n')[0]);
      }
    },
  });
  assert.deepEqual(answers, ['HTTP/1.1 407 Proxy Authentication Required', 'HTTP/1.1 407 Proxy Authentication Required']);
  assert.equal(r.graph.snapshot.status, 'complete', 'the crawl went on');
});

/** Every file under `dir`, recursively. */
function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesUnder(join(dir, e.name)) : [join(dir, e.name)]));
}

/** The real tunnel secret, captured from what Chromium was given, appears in nothing the crawl leaves behind. */
function assertSecretKept(r: Run, outDir: string): void {
  assert.ok(r.secrets.length >= 1, 'Chromium was given the tunnel secret (so it was captured here)');
  assert.equal(new Set(r.secrets).size, 1, 'one secret per crawl');
  const secret = r.secrets[0];
  assert.match(secret, /^[0-9a-f]{48}$/);
  const forms = [secret, Buffer.from(`${TUNNEL_USER}:${secret}`).toString('base64')];
  const places: [string, string][] = [
    ['the launch options (args, env)', r.launchOptions],
    ['the crawl log', r.log.join('\n')],
    ['the graph', JSON.stringify(r.graph)],
    ...filesUnder(outDir).map((f): [string, string] => [f, readFileSync(f).toString('latin1')]),
  ];
  assert.ok(places.some(([p]) => p.endsWith('graph.json')) && places.some(([p]) => p.endsWith('checkpoint.json')) && places.some(([p]) => p.endsWith('graph.sqlite')));
  for (const [where, text] of places) for (const f of forms) assert.ok(!text.includes(f), `the secret is in ${where}`);
}

/** Crawls an https site (bound to 127.0.0.1 only) at `host`, through the authenticated tunnel. */
async function httpsCrawl(host: string): Promise<{ r: Run; hits: string[]; outDir: string }> {
  const hits: string[] = [];
  const site = await startHttps((req, res) => {
    req.resume();
    req.on('end', () => {
      hits.push(`${req.method} ${req.url}`);
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(req.url === '/next'
        ? '<main><h1>Next</h1><a href="/">Home</a></main>'
        : `<main><h1>Secure home</h1><a href="/next">Next page</a></main><script>fetch('/api/no/post', { method: 'POST', body: 'x' }).catch(function () {}); new Worker(URL.createObjectURL(new Blob(["fetch(location.origin + '/from-worker')"])));</script>`);
    });
  });
  try {
    const outDir = mkdtempSync(join(tmpdir(), 'ariadne-unrouted-https-'));
    made.push(outDir);
    const cfg = buildConfig({
      target: 'fixture-https', startUrl: site.url.replace('127.0.0.1', host),
      budget: { maxStates: 5, maxDepth: 1, timeLimitSec: 60, perRouteCap: 3, maxActionsPerState: 5, maxSelectOptions: 1 },
      politeness: POLITENESS, screenshots: false, outDir,
      safety: { respectRobots: false, robotsOptOutReason: 'test fixture with a self-signed certificate' },
    });
    return { r: await run(cfg, { https: true }), hits, outDir };
  } finally {
    await new Promise<void>((res) => site.server.close(() => res()));
  }
}

test('an https crawl works through the authenticated tunnel, every safety layer still applies, and the secret is left nowhere', async () => {
  const { r, hits, outDir } = await httpsCrawl('127.0.0.1');
  assert.equal(r.graph.snapshot.status, 'complete');
  assert.deepEqual(r.graph.states.map((st) => st.headings[0]).sort(), ['Next', 'Secure home']);
  assert.ok(hits.includes('GET /from-worker'), `a worker's https fetch went through too: ${hits.join(', ')}`);
  assert.deepEqual(hits.filter((h) => !h.startsWith('GET ')), [], 'the POST was still blocked');
  assert.ok(r.graph.snapshot.stats.blockedRequests >= 1);
  assertSecretKept(r, outDir);
});

test('an https site bound only to 127.0.0.1 is crawled at https://localhost (::1 is tried first, then 127.0.0.1)', async () => {
  const { r, hits, outDir } = await httpsCrawl('localhost');
  assert.equal(r.graph.snapshot.status, 'complete', String(r.graph.snapshot.stopReason));
  assert.deepEqual(r.graph.states.map((st) => st.headings[0]).sort(), ['Next', 'Secure home']);
  assert.ok(hits.includes('GET /'));
  assertSecretKept(r, outDir);
});

// ---------- reporting headers (review round 1) ----------

test('Reporting-Endpoints, Report-To and NEL are stripped from the page response; no report is sent', async () => {
  const r = await run(config('/v2/probe/reporting', undefined, 0));
  const doc = r.continued.find((c) => new URL(c.url).pathname === '/v2/probe/reporting');
  assert.ok(doc, `continueResponse calls: ${r.continued.map((c) => c.url).join(', ')}`);
  const names = doc.headers.map((h) => h.name.toLowerCase());
  for (const n of ['reporting-endpoints', 'report-to', 'nel']) assert.ok(!names.includes(n), `${n} kept`);
  assert.ok(names.includes('content-type') && names.includes('content-security-policy'), 'other headers are kept');
  assert.deepEqual(nonGet(r.hits), []);
  assert.equal(r.graph.snapshot.stats.blockedRequests, 0, 'reporting headers alone are not counted');
  assertSafe('reporting', r);
});

// ---------- AC2: WebSocket ----------

test('AC2: no WebSocket upgrade or frame reaches the fixture (page, about:blank frame, dedicated worker); each is counted', async () => {
  const r = await run(config('/v2/probe/websocket'));
  assert.equal(r.graph.snapshot.status, 'complete');
  assert.deepEqual(r.wsUpgrades, [], 'no WebSocket upgrade reached the fixture');
  assert.deepEqual(r.wsFrames, [], 'no frame reached the fixture');
  // Per load of the page the route closes and counts two (page, about:blank frame); the black hole
  // drops the worker's, uncounted (any local process can reach it).
  const loads = documents(r.hits, ['/v2/probe/websocket']).length;
  assert.ok(loads >= 1);
  assert.ok(r.graph.snapshot.stats.blockedRequests >= 2 * loads, `blockedRequests ${r.graph.snapshot.stats.blockedRequests} for ${loads} loads`);
  assert.deepEqual(nonGet(r.hits), []);
  assertSafe('websocket', r);
});

// ---------- AC3: SharedWorker ----------

test('AC3: a SharedWorker never starts (its POST never arrives) and the page still renders', async () => {
  const r = await run(config('/v2/probe/shared-worker'));
  assert.ok(!paths(r.hits).includes('/v2/api/no/shared'), 'the SharedWorker POST never arrived');
  assert.deepEqual(nonGet(r.hits), []);
  const root = r.graph.states.find((s) => s.route === '/v2/probe/shared-worker');
  assert.ok(root, `states: ${r.graph.states.map((s) => s.route).join(', ')}`);
  // Written by the page's script after both constructors returned.
  assert.deepEqual(root.headings, ['SharedWorker probe', 'Worker started']);
  assert.ok(r.graph.snapshot.stats.blockedRequests >= 2, 'both SharedWorkers are counted');
  assertSafe('shared worker', r);
});

// ---------- AC4: beacons on pagehide and unload ----------

test('AC4: beacons (string, Blob, FormData; pagehide, unload; any realm) and keepalive fetches never reach the fixture', async () => {
  const r = await run(config('/v2/probe/beacons'));
  assert.equal(r.graph.snapshot.status, 'complete');
  assert.ok(paths(r.hits).includes('/v2/dead-end'), 'the crawler navigated away from the page');
  assert.deepEqual(nonGet(r.hits), [], 'no beacon or keepalive POST reached the fixture');
  assert.ok(!paths(r.hits).includes('/_vercel/insights/keepalive-pagehide'), 'a keepalive GET into blockRequestPatterns is refused too');
  assert.ok(r.graph.snapshot.stats.blockedRequests >= 1);
  // D4 unchanged: the pause still comes before every navigation.
  const docs = documents(r.hits, ['/v2/probe/beacons', '/v2/dead-end']);
  const gaps = docs.slice(1).map((h, i) => h.at - docs[i].at);
  assert.ok(gaps.length >= 1 && Math.min(...gaps) >= POLITENESS.actionDelayMs, `gaps ${gaps.join(', ')} ms`);
  assertSafe('beacons', r);
});

test('control: with blockMutatingRequests false the probes do send (the tests above are not vacuous)', async () => {
  const r = await run(config('/v2/probe/beacons', { blockMutatingRequests: false }));
  const posts = nonGet(r.hits);
  for (const p of ['/v2/api/no/beacon-pagehide-string', '/v2/api/no/beacon-pagehide-blob', '/v2/api/no/beacon-pagehide-form', '/v2/api/no/keepalive-pagehide']) {
    assert.ok(posts.includes(`POST ${p}`), `${p} in ${posts.join(', ')}`);
  }
  // blockRequestPatterns still applies to an unload keepalive.
  assert.ok(!paths(r.hits).includes('/_vercel/insights/keepalive-pagehide'));
  // The regression pins fire too: each would reach the fixture without the mutating block.
  const g = await run(config('/v2/probe/regressions', { blockMutatingRequests: false }));
  const sent = nonGet(g.hits);
  for (const p of ['POST /v2/api/no/worker', 'PUT /v2/api/no/fetch-put', 'PURGE /v2/api/no/fetch-purge', 'POST /v2/api/no/xhr-sync', 'POST /v2/api/no/csp-report', 'POST /v2/api/no/ping', 'POST /v2/api/no/srcdoc', 'POST /v2/api/no/keepalive-pagehide']) {
    assert.ok(sent.includes(p), `${p} in ${sent.join(', ')}`);
  }
});

// ---------- AC5: allowlisted beacon ----------

test('AC5: an allowlisted beacon reaches the fixture exactly once, through context.route', async () => {
  const r = await run(config('/v2/probe/beacon-allowed', { mutatingAllowPatterns: ['/v2/api/ok/beacon$', '/v2/api/ok/beacon-hide$'] }));
  const sent = r.hits.filter((h) => h.path === '/v2/api/ok/beacon');
  assert.deepEqual(sent.map((h) => h.method), ['POST'], 'exactly one beacon, never two');
  assert.deepEqual(r.routed.filter((x) => x === 'POST /v2/api/ok/beacon'), ['POST /v2/api/ok/beacon'], 'the route layer saw it, once');
  // The allowlisted pagehide beacon: at most one per load of the page (never two). Sent while the
  // document unloads, it is judged by the browser-wide Fetch session, not the route layer.
  const loads = documents(r.hits, ['/v2/probe/beacon-allowed']).length;
  const hide = r.hits.filter((h) => h.path === '/v2/api/ok/beacon-hide').length;
  assert.ok(hide >= 1 && hide <= loads, `${hide} pagehide beacons for ${loads} loads`);
  assert.deepEqual(nonGet(r.hits).filter((x) => !x.startsWith('POST /v2/api/ok/')), []);
  assertSafe('allowed beacon', r);
});

// ---------- AC6: regression pins ----------

test('AC6: worker POST, every mutating fetch method, XHR, open-page beacon and keepalive, a[ping], CSP report, srcdoc frame, pagehide keepalive and a sub-resource redirect hop stay blocked', async () => {
  const r = await run(config('/v2/probe/regressions'));
  assert.equal(r.graph.snapshot.status, 'complete');
  assert.ok(r.graph.edges.some((e) => e.label === 'click link "Dead end with ping"' && e.activated), 'the ping link was followed');
  assert.deepEqual(nonGet(r.hits), [], 'no non-GET request reached the fixture');
  // A GET sub-resource's redirect hop never passes the route layer; the browser-wide session refuses it.
  assert.ok(paths(r.hits).includes('/v2/go-insights'), 'the redirecting fetch was sent');
  assert.ok(!paths(r.hits).includes('/_vercel/insights/view'), 'its hop into blockRequestPatterns was never requested');
  assert.ok(r.graph.snapshot.stats.blockedRequests >= 10, `blockedRequests ${r.graph.snapshot.stats.blockedRequests}`);
  assertSafe('regressions', r);
});

// ---------- the guard, in the page ----------

async function guardedPage(b: Browser, guard: Parameters<typeof guardScript>[0]): Promise<{ ctx: BrowserContext; page: Page; told: string[] }> {
  const ctx = await b.newContext({ serviceWorkers: 'block' });
  const told: string[] = [];
  await ctx.exposeBinding(GUARD_BINDING, (_src, kind: string) => { told.push(kind); });
  await ctx.addInitScript(guardScript(guard));
  // Nothing reaches the fixture from here.
  await ctx.route('**/*', (r) => (r.request().url().endsWith('/v2/dead-end') ? r.continue() : r.abort('blockedbyclient')));
  const page = await ctx.newPage();
  await page.goto(`${fx.url}v2/dead-end`);
  return { ctx, page, told };
}

test('guard: SharedWorker is an inert stub in every realm, sendBeacon drops what the mutating block refuses, speculation rules are unsupported', async () => {
  const b = await chromium.launch({ headless: true });
  try {
    const { page, told } = await guardedPage(b, { dropBeacons: true, beaconAllow: ['/ok$'] });
    const got = await page.evaluate(async () => {
      const w = new SharedWorker('/w.js');
      const errored = await new Promise<boolean>((res) => { w.addEventListener('error', () => res(true)); setTimeout(() => res(false), 1000); });
      let callThrows = false;
      try {
        (SharedWorker as unknown as () => void)();
      } catch (e) {
        callThrows = e instanceof TypeError;
      }
      const f = document.createElement('iframe');
      document.body.appendChild(f);
      const fw = f.contentWindow as unknown as typeof globalThis;
      new fw.SharedWorker('/w2.js');
      return {
        stub: w instanceof SharedWorker && w instanceof EventTarget && w.port instanceof MessagePort,
        errored,
        callThrows,
        dropped: navigator.sendBeacon('/no', 'x'),
        droppedProto: Navigator.prototype.sendBeacon.call(navigator, '/no2', 'x'),
        droppedFrame: fw.navigator.sendBeacon('/no3', 'x'),
        allowed: navigator.sendBeacon('/ok', 'x'),
        supports: HTMLScriptElement.supports('speculationrules'),
        supportsFrame: fw.HTMLScriptElement.supports('speculationrules'),
        classic: HTMLScriptElement.supports('classic'),
        removed: ['fetchLater', 'RTCPeerConnection', 'webkitRTCPeerConnection', 'WebTransport'].filter((k) => k in window || k in fw),
      };
    });
    assert.deepEqual(got, {
      stub: true, errored: true, callThrows: true, dropped: false, droppedProto: false, droppedFrame: false, allowed: true,
      supports: false, supportsFrame: false, classic: true, removed: [],
    });
    await page.waitForTimeout(200);
    assert.deepEqual(told.sort(), ['beacon', 'beacon', 'beacon', 'shared-worker', 'shared-worker']);
  } finally {
    await b.close();
  }
});

test('guard: speculation-rules scripts are retyped and removed (parsed, script-inserted, fragment, shadow root); other scripts run', async () => {
  const b = await chromium.launch({ headless: true });
  try {
    const { page, told } = await guardedPage(b, { dropBeacons: true, beaconAllow: [] });
    const left = await page.evaluate(async () => {
      const rules = '{"prefetch":[{"source":"list","urls":["/private/x"]}]}';
      const s = document.createElement('script');
      s.setAttribute('type', 'speculationrules');
      s.textContent = rules;
      document.head.appendChild(s);
      document.body.appendChild(document.createRange().createContextualFragment(`<script type="speculationrules">${rules}<\/script>`));
      const root = document.body.appendChild(document.createElement('div')).attachShadow({ mode: 'closed' });
      const t = document.createElement('script');
      t.type = 'SpeculationRules ';
      t.textContent = rules;
      root.appendChild(t);
      const ok = document.createElement('script');
      ok.textContent = 'window.__ran = 1';
      document.head.appendChild(ok);
      await new Promise((r) => setTimeout(r, 50));
      return { inDocument: document.querySelectorAll('script[type="speculationrules" i]').length, inShadow: root.querySelectorAll('script').length, ran: (window as unknown as { __ran?: number }).__ran };
    });
    assert.deepEqual(left, { inDocument: 0, inShadow: 0, ran: 1 });
    await page.waitForTimeout(200);
    assert.equal(told.filter((k) => k === 'speculation-rules').length, 3);
  } finally {
    await b.close();
  }
});

test('guard: with blockMutatingRequests false every beacon goes to the native sendBeacon', async () => {
  const b = await chromium.launch({ headless: true });
  try {
    const { page, told } = await guardedPage(b, { dropBeacons: false, beaconAllow: [] });
    assert.equal(await page.evaluate(() => navigator.sendBeacon('/anything', 'x')), true);
    assert.deepEqual(told, []);
  } finally {
    await b.close();
  }
});
