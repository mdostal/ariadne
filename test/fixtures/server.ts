// Fixture app for crawler integration tests. Records every request so tests can prove that risky
// controls were never activated. The pages live in test/fixtures/pages/*.ts; test/fixtures/README.md
// is the route catalogue. v1 pages ('/', '/pricing', '/about', '/tall') never link into /v2/.
import { createHash } from 'node:crypto';
import { createSocket } from 'node:dgram';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import {
  assetRoutes, cookieGates, crossOriginAssetRoutes, crossOriginRedirectRoutes, htmlRoutes, pageHeaders, redirectRoutes, ROBOTS_STANDARD, streamRoutes,
  type RedirectRoutes, type StreamRoute,
} from './pages/index.ts';

export { ROBOTS_STANDARD };

/**
 * What /robots.txt serves: 'standard' (the default) is ROBOTS_STANDARD with 200; 'status-500' answers
 * 503 (a 5xx: robots fails closed); 'status-404' answers 404 (no robots file: everything allowed);
 * { body } answers 200 with that exact body.
 */
export type RobotsOption = 'standard' | 'status-500' | 'status-404' | { body: string };

export interface FixtureOptions {
  robots?: RobotsOption;
}

export interface Hit {
  method: string;
  /** The pathname. */
  path: string;
  /** The query string including '?', or '' when there is none. */
  search: string;
  /** Arrival time (Date.now()). */
  at: number;
}

/** A WebSocket message the app origin received (crawl-unrouted-request-block: there must be none). */
export interface WsFrame {
  /** The pathname of the WebSocket's upgrade request. */
  path: string;
  /** The frame's opcode (1 text, 2 binary, 8 close, ...). */
  opcode: number;
  /** The unmasked payload, as UTF-8. */
  data: string;
  at: number;
}

export interface Fixture {
  url: string;
  /** The /v2/ hub. Tests that need the v2 pages start here. */
  v2Url: string;
  /** A second listener on another port: the cross-origin asset host (serves /x/breakpoints.css). */
  crossOriginUrl: string;
  /** Every request to the app origin, in arrival order. */
  hits: Hit[];
  /** Every request to the cross-origin listener, in arrival order. */
  crossOriginHits: Hit[];
  /**
   * Every WebSocket upgrade request to the app origin, any path (method 'GET'). The app accepts
   * each one, so a frame sent over it would show in wsFrames.
   */
  wsUpgrades: Hit[];
  /** Every WebSocket frame the app origin received, in order. */
  wsFrames: WsFrame[];
  /** A UDP listener on 127.0.0.1 (a WebTransport target: QUIC runs over UDP). */
  udpPort: number;
  /** UDP datagrams the listener has received so far. */
  readonly udpPackets: number;
  /** Body bytes the streamed routes (/v2/big-download, /v2/slow-page) have written so far. */
  readonly streamedBytes: number;
  /** Closes both listeners. */
  close(): Promise<void>;
}

function record(hits: Hit[], req: IncomingMessage): URL {
  const u = new URL(req.url ?? '/', 'http://x');
  hits.push({ method: req.method ?? 'GET', path: u.pathname, search: u.search, at: Date.now() });
  return u;
}

function notFound(res: ServerResponse): void {
  res.writeHead(404, { 'content-type': 'text/html' });
  res.end('<h1>Not found</h1>');
}

/** Answers a redirect route; `base` makes the Location absolute when given. */
function redirect(res: ServerResponse, to: RedirectRoutes[string], base?: string, method = 'GET'): void {
  const { status, location } = typeof to === 'string' ? { status: 302, location: to } : method !== 'GET' && method !== 'HEAD' && to.post ? to.post : to;
  res.writeHead(status, { location: base ? new URL(location, base).href : location });
  res.end();
}

/** Writes a stream route as it goes, honouring backpressure; stops when the client goes away. */
function serveStream(res: ServerResponse, s: StreamRoute, count: (n: number) => void): void {
  let closed = false;
  res.on('close', () => { closed = true; });
  if (s.kind === 'attachment') {
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="big.bin"', 'content-length': String(s.bytes) });
    const chunk = Buffer.alloc(64 * 1024);
    let left = s.bytes;
    const pump = (): void => {
      while (left > 0 && !closed) {
        const n = Math.min(chunk.length, left);
        left -= n;
        count(n);
        if (!res.write(n === chunk.length ? chunk : chunk.subarray(0, n))) {
          res.once('drain', pump);
          return;
        }
      }
      if (!closed) res.end();
    };
    pump();
    return;
  }
  res.writeHead(200, { 'content-type': 'text/html' });
  res.write(s.head);
  count(s.head.length);
  let i = 0;
  const timer = setInterval(() => {
    if (closed) return clearInterval(timer);
    const part = `<p>Part ${++i}</p>`;
    res.write(part);
    count(part.length);
    if (i === s.parts) {
      clearInterval(timer);
      res.end(s.tail);
    }
  }, s.intervalMs);
}

function serveRobots(res: ServerResponse, robots: RobotsOption): void {
  if (robots === 'status-500') {
    res.writeHead(503, { 'content-type': 'text/plain' });
    res.end('Service unavailable');
  } else if (robots === 'status-404') {
    notFound(res);
  } else {
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end(robots === 'standard' ? ROBOTS_STANDARD : robots.body);
  }
}

/** Accepts a WebSocket upgrade (RFC 6455) and records every frame the client sends. */
function acceptWebSocket(req: IncomingMessage, socket: Socket, path: string, frames: WsFrame[]): void {
  socket.on('error', () => {});
  const key = String(req.headers['sec-websocket-key'] ?? '');
  const accept = createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  let buf = Buffer.alloc(0);
  socket.on('data', (chunk: Buffer) => {
    buf = Buffer.concat([buf, chunk]);
    for (;;) {
      if (buf.length < 2) return;
      let len = buf[1] & 0x7f;
      let off = 2;
      if (len === 126) {
        if (buf.length < 4) return;
        len = buf.readUInt16BE(2);
        off = 4;
      } else if (len === 127) {
        if (buf.length < 10) return;
        len = Number(buf.readBigUInt64BE(2));
        off = 10;
      }
      const masked = (buf[1] & 0x80) !== 0;
      const end = off + (masked ? 4 : 0) + len;
      if (buf.length < end) return;
      const mask = masked ? buf.subarray(off, off + 4) : null;
      const payload = Buffer.from(buf.subarray(end - len, end));
      if (mask) for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
      frames.push({ path, opcode: buf[0] & 0x0f, data: payload.toString('utf8'), at: Date.now() });
      buf = buf.subarray(end);
    }
  });
}

export async function listen(server: Server): Promise<string> {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${port}/`;
}

export function closeServer(server: Server): Promise<void> {
  return new Promise((r) => server.close(() => r()));
}

export async function startFixture(opts: FixtureOptions = {}): Promise<Fixture> {
  const robots = opts.robots ?? 'standard';
  const hits: Hit[] = [];
  const crossOriginHits: Hit[] = [];
  const wsUpgrades: Hit[] = [];
  const wsFrames: WsFrame[] = [];
  const upgraded = new Set<Socket>();
  let udpPackets = 0;
  const udp = createSocket('udp4');
  udp.on('message', () => { udpPackets++; });
  await new Promise<void>((r) => udp.bind(0, '127.0.0.1', () => r()));
  const udpPort = udp.address().port;
  let streamedBytes = 0;

  let appUrl = ''; // set once the app listener is up; the second listener redirects back to it
  const xo: Server = createServer((req, res) => {
    const u = record(crossOriginHits, req);
    const back = crossOriginRedirectRoutes[u.pathname];
    if (back !== undefined) return redirect(res, back, appUrl);
    const asset = crossOriginAssetRoutes[u.pathname];
    if (!asset) return notFound(res);
    res.writeHead(200, { 'content-type': asset.type });
    res.end(asset.body);
  });
  const crossOriginUrl = await listen(xo);

  const server: Server = createServer((req, res) => {
    const u = record(hits, req);
    if (u.pathname === '/robots.txt') return serveRobots(res, robots);
    const to = redirectRoutes[u.pathname];
    if (to !== undefined) return redirect(res, to, undefined, req.method);
    const stream = streamRoutes[u.pathname];
    if (stream) return serveStream(res, stream, (n) => { streamedBytes += n; });
    const gate = cookieGates[u.pathname];
    const gateCookie = gate && (req.headers.cookie ?? '').split(/;\s*/).includes(gate.cookie);
    if (gate && gateCookie) return redirect(res, gate.location);
    const asset = assetRoutes[u.pathname];
    if (asset) {
      res.writeHead(200, { 'content-type': asset.type });
      res.end(asset.body);
      return;
    }
    const page = htmlRoutes[u.pathname];
    if (page === undefined) return notFound(res);
    const body = typeof page === 'string' ? page : page({ url: u, crossOriginUrl, udpPort });
    res.writeHead(200, { 'content-type': 'text/html', ...pageHeaders[u.pathname], ...(gate ? { 'set-cookie': `${gate.cookie}; Path=/` } : {}) });
    res.end(`<!doctype html><html><head><title>Fixture ${u.pathname}</title><meta name="app-version" content="fixture-1"></head><body>${body}</body></html>`);
  });
  // WebSocket endpoint (crawl-unrouted-request-block): any path is accepted and recorded.
  server.on('upgrade', (req: IncomingMessage, socket: Socket) => {
    const u = record(wsUpgrades, req);
    upgraded.add(socket);
    socket.on('close', () => upgraded.delete(socket));
    acceptWebSocket(req, socket, u.pathname, wsFrames);
  });
  const url = await listen(server);
  appUrl = url;

  return {
    url,
    v2Url: `${url}v2/`,
    crossOriginUrl,
    hits,
    crossOriginHits,
    wsUpgrades,
    wsFrames,
    udpPort,
    get udpPackets() {
      return udpPackets;
    },
    get streamedBytes() {
      return streamedBytes;
    },
    close: async () => {
      for (const s of upgraded) s.destroy();
      await Promise.all([closeServer(server), closeServer(xo), new Promise<void>((r) => udp.close(() => r()))]);
    },
  };
}
