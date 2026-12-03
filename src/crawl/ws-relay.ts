// safety.webSocketBlock (D16, ported from PR #7 onto the D3 layers). Every page-frame WebSocket is
// closed before it connects (D3) unless its URL matches a rule: such a socket is never connected by
// the browser (worker sockets still go to the black hole). The crawler opens it itself, from Node, to
// the exact URL (wss on port 443 to public addresses only; loopback only for a loopback crawl) and
// relays it. Server frames reach the page as they come; a page frame reaches the server only when it
// is JSON text that matches none of the rule's `message` (matched against the frame as sent and as
// re-serialised, so an escaped "Mutation" cannot slip past). Binary frames and anything that is not
// JSON are dropped: fail closed. Convex sends its mutations and actions over such a socket.
import { lookup } from 'node:dns/promises';
import type { WebSocketRoute } from 'playwright';
import type { WebSocketRule } from '../config.ts';
import { isPrivateAddress } from './unrouted.ts';

export interface CompiledWsRule {
  url: RegExp;
  message: RegExp;
  source: WebSocketRule;
}

/** The compiled rules, and the two verdicts the relay needs. */
export function wsGuard(rules: readonly WebSocketRule[]) {
  const guards: CompiledWsRule[] = rules.map((r) => ({ url: new RegExp(r.url, 'i'), message: new RegExp(r.message, 'i'), source: r }));
  return {
    guards,
    /** The rule that lets `url` connect (through the relay), or null: the socket is closed. */
    match(url: string): CompiledWsRule | null {
      return guards.find((g) => g.url.test(url)) ?? null;
    },
    /** Why a client-to-server frame on a socket of `rule` must not reach the server, or null to send it. */
    dropReason(rule: CompiledWsRule, frame: string | Buffer): string | null {
      if (typeof frame !== 'string') return 'binary frame';
      let canonical: string;
      try {
        canonical = JSON.stringify(JSON.parse(frame));
      } catch {
        return 'not JSON';
      }
      if (rule.message.test(frame) || rule.message.test(canonical)) return `matches /${rule.message.source}/`;
      return null;
    },
  };
}

/** A short label for a dropped frame (its JSON `type` when it has one): logged, never its content. */
export function frameLabel(frame: string | Buffer): string {
  if (typeof frame !== 'string') return `binary (${frame.length} bytes)`;
  try {
    const v = JSON.parse(frame) as { type?: unknown; udfPath?: unknown };
    const t = typeof v?.type === 'string' ? v.type.slice(0, 40) : 'no type';
    return typeof v?.udfPath === 'string' ? `${t} ${v.udfPath.slice(0, 80)}` : t;
  } catch {
    return `text (${frame.length} chars)`;
  }
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

/**
 * Why the relay refuses to open `url`, or null. wss on port 443 to a host whose every address is
 * public; ws/wss to loopback only when the crawl itself is of a loopback origin (the fixture server).
 */
export async function relayTargetRefusal(
  url: string, o: { loopbackCrawl: boolean; resolve?: (host: string) => Promise<string[]> },
): Promise<string | null> {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return 'not a URL';
  }
  if (u.username || u.password) return 'credentials in the URL';
  const loop = LOOPBACK.has(u.hostname);
  if (loop) return o.loopbackCrawl && (u.protocol === 'ws:' || u.protocol === 'wss:') ? null : 'loopback socket outside a loopback crawl';
  if (u.protocol !== 'wss:') return `${u.protocol} (only wss is relayed)`;
  if (u.port !== '' && u.port !== '443') return `port ${u.port} (only 443 is relayed)`;
  const host = u.hostname.replace(/^\[|\]$/g, '');
  let addrs: string[];
  try {
    addrs = await (o.resolve ?? defaultResolve)(host);
  } catch (e) {
    return `cannot resolve ${host} (${(e as Error).message.split('\n')[0]})`;
  }
  if (addrs.length === 0) return `${host} resolves to nothing`;
  const bad = addrs.find((a) => isPrivateAddress(a));
  return bad ? `${host} resolves to a non-public address (${bad})` : null;
}

async function defaultResolve(host: string): Promise<string[]> {
  return (await lookup(host, { all: true, verbatim: true })).map((a) => a.address);
}

/** Counters kept per crawl session (SnapshotMeta.webSockets). */
export interface WsRelayCounts {
  /** Sockets closed before connecting (no rule, or the relay refused the target). */
  closed: number;
  /** Sockets relayed. */
  relayed: number;
  /** Client frames sent on to the server. */
  framesSent: number;
  /** Client frames dropped (a rule's message, binary, not JSON). */
  framesDropped: number;
}

export interface RelayOptions {
  rule: CompiledWsRule;
  guard: ReturnType<typeof wsGuard>;
  /** The page's origin, sent as Origin (what the browser would send). */
  origin: string;
  userAgent: string;
  loopbackCrawl: boolean;
  counts: WsRelayCounts;
  onDrop: (why: string, frame: string | Buffer) => void;
  log: (m: string) => void;
  resolve?: (host: string) => Promise<string[]>;
  /** Tests inject a WebSocket class; default the global one (Node 22+). */
  WebSocketImpl?: typeof WebSocket;
}

/** A close code a client may send: 1000 or 3000-4999 (anything else is refused by the WebSocket API). */
function sendableCode(code: number | undefined): number {
  return code === 1000 || (code !== undefined && code >= 3000 && code <= 4999) ? code : 1000;
}

/**
 * Relays one page socket through Node with the frame filter. The page's socket is mocked by
 * Playwright (routeWebSocket without connectToServer): the browser never connects it.
 */
export async function relaySocket(ws: WebSocketRoute, o: RelayOptions): Promise<void> {
  const url = ws.url();
  const refusal = await relayTargetRefusal(url, { loopbackCrawl: o.loopbackCrawl, resolve: o.resolve });
  if (refusal !== null) {
    o.counts.closed++;
    o.log(`  ws: ${url} not relayed (${refusal}); closed`);
    await ws.close({ code: 1008, reason: 'blocked by the crawler' }).catch(() => {});
    return;
  }
  o.counts.relayed++;
  const Impl = o.WebSocketImpl ?? WebSocket;
  const server = new Impl(url, { headers: { Origin: o.origin, 'User-Agent': o.userAgent } } as unknown as string[]);
  server.binaryType = 'arraybuffer';
  const pending: string[] = [];
  let open = false;
  let closed = false;
  server.addEventListener('open', () => {
    open = true;
    for (const m of pending.splice(0)) server.send(m);
  });
  server.addEventListener('message', (e: MessageEvent) => {
    const d = e.data;
    ws.send(typeof d === 'string' ? d : Buffer.from(d as ArrayBuffer));
  });
  server.addEventListener('close', (e: CloseEvent) => {
    if (closed) return;
    closed = true;
    ws.close({ code: sendableCode(e.code), reason: e.reason?.slice(0, 120) || undefined }).catch(() => {});
  });
  server.addEventListener('error', () => {
    if (closed) return;
    closed = true;
    ws.close({ code: 1011, reason: 'relay error' }).catch(() => {});
  });
  ws.onMessage((m) => {
    const why = o.guard.dropReason(o.rule, m);
    if (why !== null) {
      o.counts.framesDropped++;
      o.onDrop(why, m);
      return;
    }
    o.counts.framesSent++;
    if (open) server.send(m as string);
    else pending.push(m as string);
  });
  ws.onClose((code, reason) => {
    if (closed) return;
    closed = true;
    try {
      server.close(sendableCode(code), reason?.slice(0, 120));
    } catch {
      /* already closing */
    }
  });
}
