// Fixture app for crawler integration tests. Records every request so tests can prove that risky
// controls were never activated. The pages live in test/fixtures/pages/*.ts; test/fixtures/README.md
// is the route catalogue. v1 pages ('/', '/pricing', '/about', '/tall') never link into /v2/.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  assetRoutes, cookieGates, crossOriginAssetRoutes, crossOriginRedirectRoutes, htmlRoutes, redirectRoutes, ROBOTS_STANDARD, streamRoutes,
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
    const body = typeof page === 'string' ? page : page({ url: u, crossOriginUrl });
    res.writeHead(200, { 'content-type': 'text/html', ...(gate ? { 'set-cookie': `${gate.cookie}; Path=/` } : {}) });
    res.end(`<!doctype html><html><head><title>Fixture ${u.pathname}</title><meta name="app-version" content="fixture-1"></head><body>${body}</body></html>`);
  });
  const url = await listen(server);
  appUrl = url;

  return {
    url,
    v2Url: `${url}v2/`,
    crossOriginUrl,
    hits,
    crossOriginHits,
    get streamedBytes() {
      return streamedBytes;
    },
    close: async () => {
      await Promise.all([closeServer(server), closeServer(xo)]);
    },
  };
}
