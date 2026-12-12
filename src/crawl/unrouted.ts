// Requests Playwright's context.route never sees (D3, crawl-unrouted-request-block). The crawler's
// launch() wires these closures from here: the two local proxies Chromium is launched with (the
// WebSocket black hole and the https tunnel that leaves WebTransport nothing to connect over), the
// init script that runs in every frame before the page's own scripts, and the response-header
// filter of the page's response-stage CDP session. See docs/decisions.md D3 for the full table.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { readFileSync } from 'node:fs';
import { createServer as createHttpServer, STATUS_CODES } from 'node:http';
import { BlockList, connect, createServer, isIP, type AddressInfo, type Server, type Socket } from 'node:net';

const GUARD_SRC = readFileSync(new URL('../browser/guard.js', import.meta.url), 'utf8').trim();

/** The binding the init script reports a blocked request kind through (counted in stats.blockedRequests). */
export const GUARD_BINDING = '__ariadneBlocked';

/** A local listener the crawler owns (127.0.0.1 only), closed with the browser. */
export interface LocalProxy {
  port: number;
  /** Stops listening and destroys every open connection. */
  close(): Promise<void>;
}

async function listenLocal(server: Server, open: Set<Socket>): Promise<LocalProxy> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const { port } = server.address() as AddressInfo;
  return {
    port,
    close: () => new Promise<void>((r) => {
      for (const s of open) s.destroy();
      server.close(() => r());
    }),
  };
}

function track(open: Set<Socket>, s: Socket): void {
  open.add(s);
  s.on('close', () => open.delete(s));
  s.on('error', () => {});
}

/**
 * A listener that accepts each connection and drops it at once, before reading a byte. Chromium
 * uses it as the SOCKS proxy for WebSocket URLs only (proxyArgs), so a WebSocket from any context
 * (a dedicated worker, a nested frame Playwright's WebSocket route does not reach,
 * WebSocketStream) fails to connect and its handshake never leaves the machine. Chromium cannot
 * send SOCKS credentials, so any local process could connect too: the crawler does not count
 * these connections in stats.blockedRequests (page-frame WebSockets are counted by the route).
 */
export async function startBlackhole(onConnection: () => void = () => {}): Promise<LocalProxy> {
  const open = new Set<Socket>();
  const server = createServer((socket) => {
    track(open, socket);
    socket.destroy();
    onConnection();
  });
  return listenLocal(server, open);
}

/**
 * IPv4 and IPv6 ranges the tunnel never connects to (unless the destination is a crawl origin
 * itself). Two lists: Node checks an IPv4 address against IPv6 rules in its mapped form, so one
 * list with ::ffff:0:0/96 in it would refuse every IPv4 address.
 */
const PRIVATE_V4 = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16],
  // IETF protocol assignments, benchmarking, the three TEST-NETs, multicast, reserved and broadcast.
  ['192.0.0.0', 24], ['198.18.0.0', 15], ['192.0.2.0', 24], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) PRIVATE_V4.addSubnet(net, bits, 'ipv4');
const PRIVATE_V6 = new BlockList();
// Loopback, unspecified, ULA, link-local, multicast. IPv4-mapped addresses are refused outright, and
// NAT64 (64:ff9b::/96) and 6to4 (2002::/16) addresses are judged by the IPv4 address they carry.
for (const [net, bits] of [['::1', 128], ['::', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]] as const) PRIVATE_V6.addSubnet(net, bits, 'ipv6');

/** The eight 16-bit groups of an IPv6 address Node accepts (no zone). */
function groups6(ip: string): number[] {
  const normal = new URL(`http://[${ip}]/`).hostname.slice(1, -1);
  const [head, tail] = normal.includes('::') ? normal.split('::') : [normal, null];
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const parts = tail === null ? h : [...h, ...Array(8 - h.length - t.length).fill('0'), ...t];
  return parts.map((g) => parseInt(g, 16));
}

const v4 = (hi: number, lo: number): string => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;

/**
 * True for an address the tunnel refuses: loopback, RFC 1918, link-local, CGNAT (100.64/10),
 * 192.0.0.0/24, benchmarking (198.18/15), the TEST-NETs, unspecified, multicast and reserved IPv4;
 * IPv6 loopback, unspecified, ULA, link-local (any address with a zone id), multicast, any
 * IPv4-mapped address, and NAT64 or 6to4 addresses that carry a refused IPv4 address. Not an IP
 * address at all also counts as refused.
 */
export function isPrivateAddress(ip: string): boolean {
  const zone = ip.indexOf('%');
  if (zone >= 0) return true; // a zone id only ever qualifies a link-local (or other scoped) address
  const family = isIP(ip);
  if (family === 4) return PRIVATE_V4.check(ip, 'ipv4');
  if (family !== 6) return true;
  const g = groups6(ip);
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return true;
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)) return PRIVATE_V4.check(v4(g[6], g[7]), 'ipv4');
  if (g[0] === 0x2002) return PRIVATE_V4.check(v4(g[1], g[2]), 'ipv4');
  return PRIVATE_V6.check(ip, 'ipv6');
}

/** A crawl origin the tunnel may reach even on a private address: its host (lower case, no brackets) and port. */
export interface TunnelOrigin {
  host: string;
  port: number;
}

/** The crawl origins (start origin and safety.allowedOrigins) as tunnel destinations. */
export function tunnelOrigins(origins: string[]): TunnelOrigin[] {
  return origins.map((o) => {
    const u = new URL(o);
    return { host: u.hostname.replace(/^\[|\]$/g, '').toLowerCase(), port: Number(u.port) || (u.protocol === 'https:' ? 443 : 80) };
  });
}

export interface TunnelOptions {
  /** The per-crawl password Chromium must send (Proxy-Authorization: Basic ariadne:<secret>). */
  secret: string;
  /** Crawl origins: their exact host:port is allowed whatever it resolves to; their ports are allowed on any public host. */
  origins: TunnelOrigin[];
  /** Resolves a host name to all its addresses (tests inject one; default dns.lookup). */
  lookup?: (host: string) => Promise<string[]>;
  /** At most this many tunnels at once (default 256). */
  maxTunnels?: number;
  /** A client must finish its CONNECT request headers within this many ms (default 10 000). */
  headersTimeoutMs?: number;
  /** The upstream must connect (to one of its checked addresses) within this many ms, or 502 (default 10 000). */
  connectTimeoutMs?: number;
  /** One address's attempt may take this long when more addresses are left to try (default 2 500). */
  attemptTimeoutMs?: number;
  /** Opens the upstream socket (tests inject one that never connects; default net.connect). */
  connectSocket?: (address: string, port: number) => Socket;
}

/** The Proxy-Authorization user name the crawler gives Chromium. */
export const TUNNEL_USER = 'ariadne';

/** A new per-crawl tunnel secret: random, held in memory only, never logged or stored. */
export function newTunnelSecret(): string {
  return randomBytes(24).toString('hex');
}

const defaultLookup = async (host: string): Promise<string[]> => (await lookup(host, { all: true, verbatim: true })).map((a) => a.address);

/**
 * An HTTP CONNECT proxy on 127.0.0.1 that pipes each allowed tunnel to its destination without
 * reading or changing a byte (TLS stays end to end). Chromium sends every https connection
 * through it (proxyArgs). It exists because Chromium's WebTransport client refuses to connect
 * unless its proxy resolution is DIRECT (net::ERR_TUNNEL_CONNECTION_FAILED, before any packet), so
 * with https proxied no worker, frame or page can open a WebTransport session.
 *
 * Other local processes can reach it, so it is closed to them and to private networks:
 * - every CONNECT must carry the per-crawl secret (Proxy-Authorization: Basic), or gets 407;
 * - the port must be 443 or a crawl origin's port, or 403;
 * - the host is resolved here, every address is checked, and the tunnel connects to the checked
 *   addresses, in order until one answers (no second lookup, so no DNS rebinding); a loopback,
 *   private, link-local, CGNAT or similar address gets 403, unless host:port is exactly a crawl
 *   origin's;
 * - a malformed request gets 400 (any other method 405), a failed or timed-out connect 502, more
 *   than maxTunnels open 503, slow headers are cut after headersTimeoutMs, oversized headers 400;
 * - a tunnel's slot is freed as soon as either side hangs up, so dead tunnels never pile up.
 * Nothing a client sends can throw out of a handler: the crawl never crashes because of it.
 */
export async function startTunnel(opts: TunnelOptions): Promise<LocalProxy> {
  const open = new Set<Socket>();
  const resolve = opts.lookup ?? defaultLookup;
  const maxTunnels = opts.maxTunnels ?? 256;
  const timeout = opts.headersTimeoutMs ?? 10_000;
  const connectTimeout = opts.connectTimeoutMs ?? 10_000;
  const attemptTimeout = opts.attemptTimeoutMs ?? 2_500;
  const open1 = opts.connectSocket ?? ((address: string, port: number) => connect({ host: address, port }));
  const expected = Buffer.from(`Basic ${Buffer.from(`${TUNNEL_USER}:${opts.secret}`).toString('base64')}`);
  const exact = new Set(opts.origins.map((o) => `${o.host}:${o.port}`));
  const ports = new Set([443, ...opts.origins.map((o) => o.port)]);
  let tunnels = 0;
  const server = createHttpServer({ maxHeaderSize: 16 * 1024, headersTimeout: timeout, requestTimeout: timeout, connectionsCheckingInterval: 500 }, (_req, res) => {
    res.writeHead(405, { connection: 'close' });
    res.end();
  });
  server.on('connection', (s: Socket) => track(open, s));
  server.on('clientError', (_e, socket: Socket) => {
    try {
      if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    } finally {
      socket.destroy();
    }
  });
  const refuse = (client: Socket, status: string, extra = ''): void => {
    try {
      if (client.writable) client.end(`HTTP/1.1 ${status}\r\n${extra}Connection: close\r\nContent-Length: 0\r\n\r\n`);
    } catch {
      /* already gone */
    }
    client.destroySoon?.();
    setTimeout(() => client.destroy(), 1000).unref();
  };
  const authorized = (header: string | undefined): boolean => {
    if (!header) return false;
    const got = Buffer.from(header);
    return got.length === expected.length && timingSafeEqual(got, expected);
  };
  const handle = async (req: { url?: string; headers: Record<string, string | string[] | undefined> }, client: Socket, head: Buffer): Promise<void> => {
    if (!authorized(typeof req.headers['proxy-authorization'] === 'string' ? req.headers['proxy-authorization'] : undefined)) {
      return refuse(client, '407 Proxy Authentication Required', 'Proxy-Authenticate: Basic realm="ariadne"\r\n');
    }
    const m = /^(?:\[([0-9a-fA-F:.]+)\]|([A-Za-z0-9.-]{1,253})):(\d{1,5})$/.exec(req.url ?? '');
    const port = m ? Number(m[3]) : 0;
    const host = m ? (m[1] ?? m[2]).toLowerCase() : '';
    if (!m || port < 1 || port > 65535 || (m[1] !== undefined && isIP(host) !== 6)) return refuse(client, '400 Bad Request');
    const isExact = exact.has(`${host}:${port}`);
    if (!isExact && !ports.has(port)) return refuse(client, '403 Forbidden');
    let addresses: string[];
    try {
      addresses = isIP(host) ? [host] : await resolve(host);
    } catch {
      return refuse(client, '502 Bad Gateway');
    }
    if (addresses.length === 0) return refuse(client, '502 Bad Gateway');
    if (!isExact && addresses.some(isPrivateAddress)) return refuse(client, '403 Forbidden');
    if (tunnels >= maxTunnels) return refuse(client, '503 Service Unavailable');
    if (client.destroyed || !client.readable) {
      client.destroy();
      return;
    }
    // One slot per tunnel, freed exactly once, by whichever comes first: the client hanging up
    // (end, close or error, before or after the tunnel is up), the upstream closing or failing,
    // every checked address failing, or the connect timeout.
    tunnels++;
    let done = false;
    let established = false;
    let upstream: Socket | null = null;
    let attemptTimer: NodeJS.Timeout | undefined;
    const teardown = (status?: string): void => {
      if (done) return;
      done = true;
      tunnels--;
      clearTimeout(overall);
      clearTimeout(attemptTimer);
      upstream?.destroy();
      if (status && !established) refuse(client, status);
      else client.destroy();
    };
    const overall = setTimeout(() => teardown('502 Bad Gateway'), connectTimeout);
    overall.unref();
    client.once('end', () => teardown());
    client.once('close', () => teardown());
    client.once('error', () => teardown());
    // Reading keeps the socket flowing, so a hang-up ('end') is seen even before the tunnel is up.
    // Anything the client sends early is held (at most 64 KiB) and forwarded once connected.
    const early: Buffer[] = head.length ? [head] : [];
    let earlyBytes = head.length;
    const hold = (d: Buffer): void => {
      early.push(d);
      earlyBytes += d.length;
      if (earlyBytes > 64 * 1024) teardown('400 Bad Request');
    };
    client.on('data', hold);
    // Every address passed the destination check; they are tried in order until one connects.
    const attempt = (i: number): void => {
      if (done) return;
      if (i >= addresses.length) return teardown('502 Bad Gateway');
      let sock: Socket;
      try {
        sock = open1(addresses[i], port);
      } catch {
        return attempt(i + 1);
      }
      upstream = sock;
      track(open, sock);
      let failed = false;
      const next = (): void => {
        if (failed || established) return;
        failed = true;
        clearTimeout(attemptTimer);
        sock.destroy();
        attempt(i + 1);
      };
      if (i < addresses.length - 1) {
        attemptTimer = setTimeout(next, attemptTimeout);
        attemptTimer.unref();
      }
      sock.once('error', () => (established ? teardown() : next()));
      sock.once('connect', () => {
        if (done || failed) return void sock.destroy();
        established = true;
        clearTimeout(overall);
        clearTimeout(attemptTimer);
        sock.once('close', () => teardown());
        client.off('data', hold);
        client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        for (const d of early) sock.write(d);
        sock.pipe(client);
        client.pipe(sock);
      });
    };
    attempt(0);
  };
  server.on('connect', (req, client: Socket, head: Buffer) => {
    track(open, client);
    client.setTimeout(0);
    handle(req, client, head).catch(() => client.destroy());
  });
  return listenLocal(server as unknown as Server, open);
}

/**
 * Chromium flags for the two proxies. http goes direct; https goes through the tunnel (so the
 * route layer and the CDP sessions see every request as before, and WebTransport cannot connect);
 * every other scheme falls back to the SOCKS entry, and for ws:// and wss:// Chromium picks the
 * SOCKS proxy before any other (RFC 6455 section 4.1.3), so they all go to the black hole.
 * `<-loopback>` removes the implicit loopback bypass, so localhost is treated the same.
 */
export function proxyArgs(blackholePort: number, tunnelPort: number): string[] {
  return [
    `--proxy-server=http=direct://;https=127.0.0.1:${tunnelPort};socks=socks5://127.0.0.1:${blackholePort}`,
    '--proxy-bypass-list=<-loopback>',
  ];
}

/**
 * Response headers that make the browser send requests no route sees: Speculation-Rules (rule
 * sets it fetches, then prefetches and prerenders what they list) and the Reporting API and
 * Network Error Logging endpoints (Reporting-Endpoints, Report-To, NEL).
 */
const UNROUTED_HEADERS = new Set(['speculation-rules', 'reporting-endpoints', 'report-to', 'nel']);

/**
 * The response headers without the UNROUTED_HEADERS, and whether a Speculation-Rules header was
 * among them; null when there is none. Only a document's headers matter here, and the crawler
 * pauses each document response of its page anyway (onPausedResponse).
 */
export function withoutUnroutedHeaders(headers: { name: string; value: string }[]): { kept: { name: string; value: string }[]; speculation: boolean } | null {
  const kept = headers.filter((h) => !UNROUTED_HEADERS.has(h.name.toLowerCase()));
  if (kept.length === headers.length) return null;
  return { kept, speculation: headers.some((h) => h.name.toLowerCase() === 'speculation-rules') };
}

/**
 * The reason phrase to answer a paused response with (CDP Fetch.continueResponse). HTTP/2 and HTTP/3
 * responses carry none, and Chromium refuses an empty phrase ("Invalid http status code or phrase"):
 * the response's own text when it has one, else the standard one for the code, else "Unknown".
 */
export function responsePhrase(status: number, text: string | undefined): string {
  return text || STATUS_CODES[status] || 'Unknown';
}

/** F11: the Content-Types of a document that is a page of the app; anything else is not. */
const HTML_DOCUMENT_TYPES = new Set(['text/html', 'application/xhtml+xml']);

/** F11: a response's media type (Content-Type before any `;`, trimmed, lower case), or null when it has none. */
export function documentType(headers: { name: string; value: string }[]): string | null {
  const v = headers.find((h) => h.name.toLowerCase() === 'content-type')?.value;
  const type = (v ?? '').split(';')[0].trim().toLowerCase();
  return type === '' ? null : type;
}

/**
 * F11: the media type of a response that is not a page of the app (a Content-Type that is set and is not
 * HTML), or null. The crawler and the run queue's version probe judge a main-frame document by it.
 */
export function nonHtmlDocumentType(headers: { name: string; value: string }[]): string | null {
  const type = documentType(headers);
  return type !== null && !HTML_DOCUMENT_TYPES.has(type) ? type : null;
}

/** Whether a response tells the browser to download it (Content-Disposition: attachment) instead of showing it. */
export function isAttachment(headers: { name: string; value: string }[]): boolean {
  const disposition = headers.find((h) => h.name.toLowerCase() === 'content-disposition')?.value;
  return /^\s*attachment\s*(?:;|$)/i.test(disposition ?? '');
}

export interface GuardOptions {
  /** safety.blockMutatingRequests: a beacon outside mutatingAllowPatterns is dropped. */
  dropBeacons: boolean;
  /** safety.mutatingAllowPatterns (case-insensitive RegExp sources, as the route layer reads them). */
  beaconAllow: string[];
}

/**
 * The init script (context.addInitScript) for src/browser/guard.js: SharedWorker stub, sendBeacon
 * filter, speculation-rules neutraliser, fetchLater / RTCPeerConnection / WebTransport removal.
 * It reports each blocked kind through GUARD_BINDING.
 */
export function guardScript(opts: GuardOptions): string {
  return `${GUARD_SRC}(${JSON.stringify({ binding: GUARD_BINDING, dropBeacons: opts.dropBeacons, beaconAllow: opts.beaconAllow })});`;
}
