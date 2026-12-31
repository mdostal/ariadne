// Fixture app for crawler integration tests. Records every request so tests can prove that risky
// controls were never activated. The pages live in test/fixtures/pages/*.ts; test/fixtures/README.md
// is the route catalogue. v1 pages ('/', '/pricing', '/about', '/tall') never link into /v2/, and
// nothing outside /v2/motion/ links into the motion lab (pages/v2-motion.ts). Its trap pages send, on a
// hover, the requests a probe must block; fx.hits shows which requests were made.
import { createHash } from 'node:crypto';
import { createSocket } from 'node:dgram';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import {
  assetRoutes, cookieGates, crossOriginAssetRoutes, crossOriginRedirectRoutes, hangRoutes, htmlRoutes, pageHeaders, redirectRoutes, ROBOTS_STANDARD, streamRoutes,
  type HtmlBody, type PageContext, type RedirectRoutes, type StreamRoute,
} from './pages/index.ts';
import { RELOAD_HOLD_MS, RELOAD_HOLD_PATH, RELOAD_PAIR_WAIT_MS } from './pages/v2-reload.ts';

export { ROBOTS_STANDARD };

/**
 * What /robots.txt serves: 'standard' (the default) is ROBOTS_STANDARD with 200; 'status-500' answers
 * 503 (a 5xx: robots fails closed); 'status-404' answers 404 (no robots file: everything allowed);
 * { body } answers 200 with that exact body.
 */
export type RobotsOption = 'standard' | 'status-500' | 'status-404' | { body: string };

export interface FixtureOptions {
  robots?: RobotsOption;
  /**
   * Story motion-picks-apply (D-E, test only): serve the hook page /v2/motion/apply/ with this patch applied, as a
   * person would apply it, for `ariadne motion apply --check`. Without it /v2/motion/apply/ is a 404; the planted
   * /v2/motion/ lab pages never change either way.
   */
  motionPatch?: MotionPatchOption;
}

/** The patch the hook page serves (the text of its files), and test-only knobs for the negative controls. */
export interface MotionPatchOption {
  css: string;
  reducedCss: string;
  js: string;
  classMap: string;
  /** The inline script that puts class-map.json's hooks on the elements its selectors match (default true). */
  applyClassMap?: boolean;
  /** Extra markup at the end of the page body (the request-policy tests' scripts and subresources). */
  extraBody?: (ctx: { url: string; crossOriginUrl: string }) => string;
}

/** The hook page's folder: its page and the patch's files under it. */
export const MOTION_APPLY_PATH = '/v2/motion/apply/';
const PIC_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80" viewBox="0 0 120 80"><rect width="120" height="80" fill="#8a9aa6"/></svg>';

/**
 * The hook page: neutral targets, each in its own container with a neighbour after it (a plain button, a focusable
 * card, a picture link), the patch's two stylesheets, its module, and an inline script that applies class-map.json
 * (it stands in for the person's own edit of their markup; `apply --check` never applies the map itself).
 */
function motionApplyPage(m: MotionPatchOption, ctx: { url: string; crossOriginUrl: string }): string {
  const apply = m.applyClassMap === false ? '' : `<script>
(() => {
  const map = ${m.classMap.replace(/</g, '\\u003c')};
  for (const e of map.entries) {
    for (const s of e.selectors) {
      let els = [];
      try { els = document.querySelectorAll(s.css); } catch { continue; }
      for (const el of els) for (const h of e.hooks) {
        if (h.type === 'class') el.classList.add(h.value);
        else { const at = h.value.indexOf('='); el.setAttribute(h.value.slice(0, at), h.value.slice(at + 1)); }
      }
    }
  }
})();
</script>`;
  return `<link rel="stylesheet" href="${MOTION_APPLY_PATH}motion.css"><link rel="stylesheet" href="${MOTION_APPLY_PATH}reduced-motion.css">
<style>body { margin: 16px; font: 16px/1.4 sans-serif; } .slot { padding: 8px 0; } .card { display: block; inline-size: 240px; padding: 16px; border: 1px solid #8a9aa6; } img { display: block; }</style>
<main>
<h1>Motion apply hook page</h1>
<div class="slot" id="slot-button"><button type="button">Book a call</button></div>
<p class="neighbour">After the button.</p>
<div class="slot" id="slot-card"><div class="card" tabindex="0">A card</div></div>
<p class="neighbour">After the card.</p>
<div class="slot" id="slot-picture"><a href="${MOTION_APPLY_PATH}pic.svg"><img src="${MOTION_APPLY_PATH}pic.svg" width="120" height="80" alt="A picture"></a></div>
<p class="neighbour">After the picture.</p>
</main>
${apply}
<script type="module" src="${MOTION_APPLY_PATH}motion.js"></script>
${m.extraBody ? m.extraBody(ctx) : ''}`;
}

export interface Hit {
  method: string;
  /** The pathname. */
  path: string;
  /** The query string including '?', or '' when there is none. */
  search: string;
  /**
   * What the request is for, as the browser says in its Sec-Fetch-Dest header: 'document', 'style',
   * 'script', 'image', 'empty' (fetch, XHR, beacon), ...; '' when the client sends none (Node's fetch).
   * The motion lab's tests tell a page load's own requests from anything else by it. Set on every hit
   * this fixture records; optional because the other test servers that reuse Hit leave it out.
   */
  dest?: string;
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
  /**
   * The `<meta name="app-version">` every HTML page's shell carries (default 'fixture-1'). Set it during
   * a crawl to simulate a redeploy (t-044); null: no such meta at all.
   */
  appVersion: string | null;
  /** When set, only these paths carry the app-version meta (a version signal on the start page alone). Default null: every page. */
  appVersionOnlyAt: string[] | null;
  /** While true, every request to the app origin is held open and never answered: the app is down (t-042). */
  hang: boolean;
  /**
   * While set, every request whose path starts with this prefix is held open and never answered: one
   * section of the app hangs while the rest of it answers (t-042 final review). Default null.
   */
  hangUnder: string | null;
  /**
   * Called just before the new document of a page that reloads itself (/v2/reload/, t-056) is served,
   * with its path. A test that sets fx.appVersion here makes the page reload onto a new build: the
   * redeploy and the reload are one event. Default null.
   */
  onSelfReload: ((path: string) => void) | null;
  /**
   * Called for every request to the app origin once it is recorded in `hits`, before it is answered. A
   * test changes a knob at an exact request here (a redeploy as one page is asked for), or returns
   * 'hold' to leave that request unanswered, as fx.hang does for all of them. Default null.
   */
  onRequest: ((hit: Hit) => 'hold' | void) | null;
  /** Closes both listeners. */
  close(): Promise<void>;
}

/** The shared HTML document shell around a page body. */
function shell(path: string, body: string, appVersion: string | null): string {
  const meta = appVersion === null ? '' : `<meta name="app-version" content="${appVersion}">`;
  return `<!doctype html><html><head><title>Fixture ${path}</title>${meta}</head><body>${body}</body></html>`;
}

function record(hits: Hit[], req: IncomingMessage): URL {
  const u = new URL(req.url ?? '/', 'http://x');
  const dest = req.headers['sec-fetch-dest'];
  hits.push({ method: req.method ?? 'GET', path: u.pathname, search: u.search, dest: typeof dest === 'string' ? dest : '', at: Date.now() });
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

/** Accepts a WebSocket upgrade (RFC 6455) and records every frame the client sends (also used by clerk-app.ts). */
/** `ignoreClose`: a server that never answers a close frame (nor ends the connection); the relay's own teardown must. */
export function acceptWebSocket(req: IncomingMessage, socket: Socket, path: string, frames: WsFrame[], ignoreClose = false): void {
  socket.on('error', () => {});
  // The http server hands upgraded sockets over half-open: end ours when the client ends its side (its
  // TCP is gone), as any server does. A close *frame* is a separate matter (ignoreClose).
  socket.on('end', () => socket.end());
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
      // A close frame is answered with one and the connection ends, as a server does (RFC 6455 5.5.1).
      if (frames.at(-1)!.opcode === 8 && !ignoreClose) {
        socket.end(Buffer.from([0x88, 0x00]));
        return;
      }
    }
  });
}

function bodyOf(page: HtmlBody, ctx: PageContext): string {
  return typeof page === 'string' ? page : page(ctx);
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
  const live = {
    appVersion: 'fixture-1' as string | null, appVersionOnlyAt: null as string[] | null, hang: false, hangUnder: null as string | null,
    onSelfReload: null as ((path: string) => void) | null,
    onRequest: null as ((hit: Hit) => 'hold' | void) | null,
  };
  /** Requests each hang route has answered; and the responses held open (ended when the fixture closes). */
  const hangServed = new Map<string, number>();
  const held = new Set<ServerResponse>();
  const hold = (res: ServerResponse): void => {
    held.add(res);
    res.on('close', () => held.delete(res));
  };
  const versionFor = (path: string): string | null => (live.appVersionOnlyAt === null || live.appVersionOnlyAt.includes(path) ? live.appVersion : null);

  // t-056: a page of /v2/reload/ reloading itself (pages/v2-reload.ts). Its two requests are paired by
  // the page's path: the new document is served only once the page's blocking request is in (its main
  // thread is held), and that request is answered RELOAD_HOLD_MS later. Neither waits for the other
  // longer than RELOAD_PAIR_WAIT_MS, and a request whose client went away is dropped.
  type ReloadHalf = { key: string; answer: () => void; wait: NodeJS.Timeout };
  /** The halves waiting for their other one, by 'doc <path>' or 'hold <path>'. */
  const reloading = new Map<string, ReloadHalf>();
  const reloadTimers = new Set<NodeJS.Timeout>();
  const later = (fn: () => void, ms: number): NodeJS.Timeout => {
    const t = setTimeout(() => {
      reloadTimers.delete(t);
      fn();
    }, ms);
    reloadTimers.add(t);
    return t;
  };
  /** The half no longer waits for the other one. */
  const unpark = (h: ReloadHalf): void => {
    clearTimeout(h.wait);
    reloadTimers.delete(h.wait);
    if (reloading.get(h.key) === h) reloading.delete(h.key);
  };
  const parkReload = (half: 'doc' | 'hold', path: string, res: ServerResponse, answer: () => void): void => {
    hold(res);
    const mine: ReloadHalf = {
      key: `${half} ${path}`,
      answer: () => {
        unpark(mine);
        if (!res.writableEnded && !res.destroyed) answer();
      },
      wait: later(() => mine.answer(), RELOAD_PAIR_WAIT_MS),
    };
    reloading.get(mine.key)?.answer(); // one reload of a page at a time: an older half still waiting is answered now
    reloading.set(mine.key, mine);
    res.on('close', () => unpark(mine));
    const doc = reloading.get(`doc ${path}`);
    const blocking = reloading.get(`hold ${path}`);
    if (doc === undefined || blocking === undefined) return;
    // Both are in: the page's main thread is held. The new document now, the blocking request later.
    unpark(blocking);
    doc.answer();
    later(() => blocking.answer(), RELOAD_HOLD_MS);
  };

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
    if (live.hang || (live.hangUnder !== null && u.pathname.startsWith(live.hangUnder))) return hold(res);
    if (live.onRequest?.(hits[hits.length - 1]) === 'hold') return hold(res);
    if (u.pathname === '/robots.txt') return serveRobots(res, robots);
    if (opts.motionPatch && u.pathname.startsWith(MOTION_APPLY_PATH)) {
      const m = opts.motionPatch;
      const files: Record<string, [string, string]> = {
        'motion.css': ['text/css', m.css], 'reduced-motion.css': ['text/css', m.reducedCss], 'motion.js': ['text/javascript', m.js],
        'class-map.json': ['application/json', m.classMap], 'pic.svg': ['image/svg+xml', PIC_SVG],
      };
      const rest = u.pathname.slice(MOTION_APPLY_PATH.length);
      if (rest === '') {
        res.writeHead(200, { 'content-type': 'text/html' });
        res.end(shell(u.pathname, motionApplyPage(m, { url: appUrl, crossOriginUrl }), versionFor(u.pathname)));
        return;
      }
      const f = files[rest];
      if (!f) return notFound(res);
      res.writeHead(200, { 'content-type': `${f[0]}; charset=utf-8` });
      res.end(f[1]);
      return;
    }
    if (u.pathname === RELOAD_HOLD_PATH) {
      return parkReload('hold', u.searchParams.get('page') ?? '', res, () => {
        res.writeHead(204);
        res.end();
      });
    }
    const hangRoute = hangRoutes[u.pathname];
    if (hangRoute) {
      const n = hangServed.get(u.pathname) ?? 0;
      hangServed.set(u.pathname, n + 1);
      const answered = n < hangRoute.served || (hangRoute.answersFrom !== undefined && n >= hangRoute.answersFrom);
      if (!answered || hangRoute.body === null) return hold(res);
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(shell(u.pathname, bodyOf(hangRoute.body, { url: u, crossOriginUrl, udpPort, appVersion: live.appVersion }), versionFor(u.pathname)));
      return;
    }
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
    // The body is built as the page is served: a page may differ from build to build.
    const serve = (): void => {
      res.writeHead(200, { 'content-type': 'text/html', ...pageHeaders[u.pathname], ...(gate ? { 'set-cookie': `${gate.cookie}; Path=/` } : {}) });
      res.end(shell(u.pathname, bodyOf(page, { url: u, crossOriginUrl, udpPort, appVersion: live.appVersion }), versionFor(u.pathname)));
    };
    // t-056: a /v2/reload/ page loading its own URL again (the request's Referer is the page itself).
    if (u.pathname.startsWith('/v2/reload/') && req.headers.referer === new URL(req.url ?? '/', appUrl).href) {
      return parkReload('doc', u.pathname, res, () => {
        live.onSelfReload?.(u.pathname);
        serve();
      });
    }
    serve();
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
    get appVersion() {
      return live.appVersion;
    },
    set appVersion(v: string | null) {
      live.appVersion = v;
    },
    get appVersionOnlyAt() {
      return live.appVersionOnlyAt;
    },
    set appVersionOnlyAt(v: string[] | null) {
      live.appVersionOnlyAt = v;
    },
    get hang() {
      return live.hang;
    },
    set hang(v: boolean) {
      live.hang = v;
    },
    get hangUnder() {
      return live.hangUnder;
    },
    set hangUnder(v: string | null) {
      live.hangUnder = v;
    },
    get onSelfReload() {
      return live.onSelfReload;
    },
    set onSelfReload(v: ((path: string) => void) | null) {
      live.onSelfReload = v;
    },
    get onRequest() {
      return live.onRequest;
    },
    set onRequest(v: ((hit: Hit) => 'hold' | void) | null) {
      live.onRequest = v;
    },
    close: async () => {
      for (const s of upgraded) s.destroy();
      for (const t of reloadTimers) clearTimeout(t);
      for (const r of held) r.socket?.destroy();
      await Promise.all([closeServer(server), closeServer(xo), new Promise<void>((r) => udp.close(() => r()))]);
    },
  };
}
