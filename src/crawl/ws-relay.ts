// safety.webSocketBlock (D16, ported from PR #7 onto the D3 layers). Every page-frame WebSocket is
// closed before it connects (D3) unless its URL matches a rule: such a socket is never connected by
// the browser (worker sockets still go to the black hole). The crawler opens it itself, from Node, to
// the exact URL (wss on port 443 to public addresses only; loopback only for a loopback crawl) and
// relays it. Server frames reach the page as they come; a page frame reaches the server only when it
// is a JSON text object whose top-level `type` is one of the rule's `allowTypes` (read types; review
// finding 13: decided on the parsed value, never on a text pattern). Everything else (another type, no
// type, an array, a binary frame, anything that is not JSON) is dropped: fail closed. Convex sends its
// mutations and actions over such a socket.
//
// Lifecycle (review findings 3, 5, 10): each relay belongs to the page that opened it (RelayRegistry);
// the crawler closes it when that page navigates away or closes, when the context or browser goes, and
// at session end. The upstream connection must open within RELAY_CONNECT_TIMEOUT_MS (else both sides
// close with 1011), frames waiting for it are capped, and it connects to the very address that was
// checked (no second DNS answer between the check and the connect). The relay owns its TCP (TLS)
// connection: a closed relay destroys it after a short grace for the close handshake, whether or not
// the server answers, and never lets the connection pool open another one.
import { lookup } from 'node:dns/promises';
import { connect as netConnect, isIP, type Socket } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import type { WebSocketRoute } from 'playwright';
import type { WebSocketRule } from '../config.ts';
import { isPrivateAddress } from './unrouted.ts';

/** How long the upstream may take to open before the relay gives up (close 1011 to the page). */
export const RELAY_CONNECT_TIMEOUT_MS = 10_000;
/** Page frames held while the upstream opens: more than this many, or bytes, closes the relay (1011). */
export const RELAY_MAX_PENDING_FRAMES = 256;
export const RELAY_MAX_PENDING_BYTES = 1024 * 1024;

export interface CompiledWsRule {
  url: RegExp;
  allowTypes: ReadonlySet<string>;
  source: WebSocketRule;
}

/** The compiled rules, and the two verdicts the relay needs. */
export function wsGuard(rules: readonly WebSocketRule[]) {
  const guards: CompiledWsRule[] = rules.map((r) => ({ url: new RegExp(r.url, 'i'), allowTypes: new Set(r.allowTypes), source: r }));
  return {
    guards,
    /** The rule that lets `url` connect (through the relay), or null: the socket is closed. */
    match(url: string): CompiledWsRule | null {
      return guards.find((g) => g.url.test(url)) ?? null;
    },
    /** Why a client-to-server frame on a socket of `rule` must not reach the server, or null to send it. */
    dropReason(rule: CompiledWsRule, frame: string | Buffer): string | null {
      if (typeof frame !== 'string') return 'binary frame';
      let v: unknown;
      try {
        v = JSON.parse(frame);
      } catch {
        return 'not JSON';
      }
      if (typeof v !== 'object' || v === null || Array.isArray(v)) return 'not a JSON object';
      const t = (v as { type?: unknown }).type;
      if (typeof t !== 'string') return 'no string type';
      if (!rule.allowTypes.has(t)) return `type ${JSON.stringify(t.slice(0, 40))} is not in allowTypes`;
      return null;
    },
  };
}

/** A short label for a dropped frame (its JSON `type` when it has one): logged, never its content. */
export function frameLabel(frame: string | Buffer): string {
  if (typeof frame !== 'string') return `binary (${frame.length} bytes)`;
  try {
    const v = JSON.parse(frame) as { type?: unknown; udfPath?: unknown };
    const t = typeof v?.type === 'string' ? v.type.slice(0, 40).replace(/[^\x20-\x7e]/g, '?') : 'no type';
    return typeof v?.udfPath === 'string' ? `${t} ${v.udfPath.slice(0, 80)}` : t;
  } catch {
    return `text (${frame.length} chars)`;
  }
}

function isLoopbackAddress(a: string): boolean {
  return /^127\./.test(a) || a === '::1' || /^::ffff:127\./i.test(a);
}

/** What the relay checked: a refusal, or the addresses it may connect to (all of them public, or all loopback in a loopback crawl). */
export type RelayTarget = { refusal: string; addresses?: undefined } | { refusal: null; addresses: string[] };

/**
 * Checks `url` for the relay. wss on port 443 to a host whose every address is public; ws/wss to a host
 * whose every address is loopback only when the crawl itself is of a loopback origin (the fixture
 * server). Returns the checked addresses: the relay connects to these and to nothing else.
 */
export async function checkRelayTarget(
  url: string, o: { loopbackCrawl: boolean; resolve?: (host: string) => Promise<string[]> },
): Promise<RelayTarget> {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return { refusal: 'not a URL' };
  }
  if (u.username || u.password) return { refusal: 'credentials in the URL' };
  if (u.protocol !== 'ws:' && u.protocol !== 'wss:') return { refusal: `${u.protocol} (not a WebSocket URL)` };
  const host = u.hostname.replace(/^\[|\]$/g, '');
  let addrs: string[];
  if (isIP(host)) addrs = [host];
  else {
    try {
      addrs = await (o.resolve ?? defaultResolve)(host);
    } catch (e) {
      return { refusal: `cannot resolve ${host} (${(e as Error).message.split('\n')[0]})` };
    }
  }
  if (addrs.length === 0) return { refusal: `${host} resolves to nothing` };
  if (addrs.every(isLoopbackAddress)) {
    return o.loopbackCrawl ? { refusal: null, addresses: addrs } : { refusal: 'loopback socket outside a loopback crawl' };
  }
  if (u.protocol !== 'wss:') return { refusal: `${u.protocol} (only wss is relayed)` };
  if (u.port !== '' && u.port !== '443') return { refusal: `port ${u.port} (only 443 is relayed)` };
  const bad = addrs.find((a) => isPrivateAddress(a));
  return bad ? { refusal: `${host} resolves to a non-public address (${bad})` } : { refusal: null, addresses: addrs };
}

/** Why the relay refuses to open `url`, or null (checkRelayTarget's verdict). */
export async function relayTargetRefusal(url: string, o: { loopbackCrawl: boolean; resolve?: (host: string) => Promise<string[]> }): Promise<string | null> {
  return (await checkRelayTarget(url, o)).refusal;
}

async function defaultResolve(host: string): Promise<string[]> {
  return (await lookup(host, { all: true, verbatim: true })).map((a) => a.address);
}

/** An undici dispatcher (the global WebSocket's) that connects only to `address`, whatever the URL's name resolves to now. */
interface Dispatcher { close(): Promise<void>; destroy(): Promise<void> }
/** What undici passes a custom connector. */
interface ConnectOpts { hostname: string; protocol: string; port: string; servername?: string | null }
type ConnectCb = (err: Error | null, socket: Socket | null) => void;
/** How long a closed relay leaves the close handshake before it destroys its connection. */
export const RELAY_CLOSE_GRACE_MS = 1_000;

/**
 * The dispatcher class of Node's own undici (the one behind the global WebSocket), or null. Node does
 * not export it; its global dispatcher, an Agent, is reachable through undici's global symbol.
 */
function undiciAgent(): (new (o: unknown) => Dispatcher) | null {
  void globalThis.WebSocket; // loads undici, which sets its global dispatcher
  const g = (globalThis as Record<symbol, unknown>)[Symbol.for('undici.globalDispatcher.1')] as { constructor?: unknown } | undefined;
  const C = g?.constructor as (new (o: unknown) => Dispatcher) | undefined;
  return typeof C === 'function' && C.name === 'Agent' ? C : null;
}

/** A pinned dispatcher and the means to end its connections for good. */
export interface PinnedDispatcher {
  dispatcher: Dispatcher;
  /** Destroys every connection it opened and refuses any later one (undici would otherwise retry the upgrade). */
  shut(): void;
  /** Connections it opened that are not destroyed yet. */
  openSockets(): number;
}

/**
 * A dispatcher that connects only to `address` (review finding 10): its own connector opens the TCP
 * (for wss, TLS with the URL's name as SNI and for the certificate check) to that address, with no DNS
 * lookup at all; the Host header keeps the URL's name. It keeps the sockets, so `shut` can end them
 * (review finding 3). Null when Node's undici is not reachable (the relay then refuses).
 */
export function pinnedDispatcher(address: string): PinnedDispatcher | null {
  const Agent = undiciAgent();
  if (Agent === null) return null;
  const sockets = new Set<Socket>();
  let shut = false;
  const connect = (opts: ConnectOpts, cb: ConnectCb): Socket | null => {
    if (shut) {
      cb(new Error('relay closed'), null);
      return null;
    }
    const secure = opts.protocol === 'https:' || opts.protocol === 'wss:';
    const port = Number(opts.port) || (secure ? 443 : 80);
    const name = opts.servername || opts.hostname;
    const s: Socket = secure
      ? tlsConnect({ host: address, port, servername: isIP(name) ? undefined : name, ALPNProtocols: ['http/1.1'] })
      : netConnect({ host: address, port });
    sockets.add(s);
    s.once('close', () => sockets.delete(s));
    let called = false;
    const once = (err: Error | null): void => {
      if (called) return;
      called = true;
      if (err) cb(err, null);
      else cb(null, s);
    };
    s.once(secure ? 'secureConnect' : 'connect', () => once(null));
    s.once('error', (e) => once(e));
    s.setNoDelay(true);
    return s;
  };
  const dispatcher = new Agent({ connect });
  return {
    dispatcher,
    shut: () => {
      shut = true;
      for (const s of sockets) s.destroy();
      void dispatcher.destroy().catch(() => {});
    },
    openSockets: () => [...sockets].filter((s) => !s.destroyed).length,
  };
}

/** Counters kept per crawl session (SnapshotMeta.webSockets). */
export interface WsRelayCounts {
  /** Sockets closed before connecting (no rule, or the relay refused the target). */
  closed: number;
  /** Sockets relayed. */
  relayed: number;
  /** Client frames sent on to the server. */
  framesSent: number;
  /** Client frames dropped (not an allowed type, binary, not JSON). */
  framesDropped: number;
}

/** One relayed socket, as the registry sees it. */
export interface RelayHandle {
  readonly url: string;
  /** The page (or other owner) whose document opened it. */
  readonly owner: object;
  /** True until both sides are closed. */
  readonly open: boolean;
  /** Closes both sides (the upstream with `code`, the page with 1001 or `code`). Idempotent. */
  close(code: number, reason: string): void;
}

/**
 * The relays of one crawl session (review finding 3). The crawler closes a page's relays when the page
 * navigates away (a new document) or closes, and all of them when the context or browser goes and at
 * session end. `openCount` is what a test (and the session-end log) reads.
 */
export class RelayRegistry {
  private relays = new Set<RelayHandle>();
  add(h: RelayHandle): void {
    this.relays.add(h);
  }
  delete(h: RelayHandle): void {
    this.relays.delete(h);
  }
  /** Closes every relay `owner` opened. Returns how many were open. */
  closeOwner(owner: object, why: string): number {
    let n = 0;
    for (const h of [...this.relays]) {
      if (h.owner !== owner) continue;
      if (h.open) n++;
      h.close(1001, why);
      this.relays.delete(h);
    }
    return n;
  }
  /** Closes every relay. Returns how many were open. */
  closeAll(why: string): number {
    let n = 0;
    for (const h of [...this.relays]) {
      if (h.open) n++;
      h.close(1001, why);
    }
    this.relays.clear();
    return n;
  }
  get openCount(): number {
    return [...this.relays].filter((h) => h.open).length;
  }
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
  /** The registry the relay joins, and its owner there (the page). */
  registry?: RelayRegistry;
  owner?: object;
  resolve?: (host: string) => Promise<string[]>;
  /** Default RELAY_CONNECT_TIMEOUT_MS. */
  connectTimeoutMs?: number;
  /** Tests inject a WebSocket class; default the global one (Node 22+). */
  WebSocketImpl?: typeof WebSocket;
}

/** A close code a client may send: 1000 or 3000-4999 (anything else is refused by the WebSocket API). */
function sendableCode(code: number | undefined): number {
  return code === 1000 || (code !== undefined && code >= 3000 && code <= 4999) ? code : 1000;
}

/**
 * Relays one page socket through Node with the frame filter. The page's socket is mocked by
 * Playwright (routeWebSocket without connectToServer): the browser never connects it. Returns the
 * relay's handle, or null when the target was refused (the page socket is then closed, 1008).
 */
export async function relaySocket(ws: WebSocketRoute, o: RelayOptions): Promise<RelayHandle | null> {
  const url = ws.url();
  const target = await checkRelayTarget(url, { loopbackCrawl: o.loopbackCrawl, resolve: o.resolve });
  const pinned = target.refusal === null && !o.WebSocketImpl ? pinnedDispatcher(target.addresses[0]) : null;
  const refusal = target.refusal ?? (pinned === null && !o.WebSocketImpl ? 'no pinned connection available (Node\'s undici Agent was not found)' : null);
  if (refusal !== null) {
    o.counts.closed++;
    o.log(`  ws: ${url} not relayed (${refusal}); closed`);
    void ws.close({ code: 1008, reason: 'blocked by the crawler' }).catch(() => {});
    return null;
  }
  o.counts.relayed++;
  const Impl = o.WebSocketImpl ?? WebSocket;
  const server = new Impl(url, { headers: { Origin: o.origin, 'User-Agent': o.userAgent }, ...(pinned ? { dispatcher: pinned.dispatcher } : {}) } as unknown as string[]);
  server.binaryType = 'arraybuffer';
  const pending: string[] = [];
  let pendingBytes = 0;
  let upOpen = false;
  let closed = false;
  const finish = (): void => {
    clearTimeout(connectTimer);
    o.registry?.delete(handle);
    // The pinned dispatcher serves this one connection. After a grace for the close handshake, its
    // connection is destroyed whatever the server did (one that never answers a close frame, or never
    // answered the upgrade, would hold it open for good), and no new one may be opened.
    if (pinned) setTimeout(() => pinned.shut(), RELAY_CLOSE_GRACE_MS).unref?.();
  };
  /** Closes both sides once: the upstream with `upCode`, the page with `pageCode`. */
  const closeBoth = (upCode: number, pageCode: number, reason: string, pageSide = true): void => {
    if (closed) return;
    closed = true;
    pending.length = 0;
    try {
      server.close(sendableCode(upCode), reason.slice(0, 120));
    } catch {
      /* already closing */
    }
    if (pageSide) void ws.close({ code: pageCode, reason: reason.slice(0, 120) }).catch(() => {});
    finish();
  };
  const handle: RelayHandle = {
    url,
    owner: o.owner ?? ws,
    get open() {
      return !closed;
    },
    close: (code, reason) => closeBoth(1000, code, reason),
  };
  o.registry?.add(handle);
  const connectTimer = setTimeout(() => {
    if (upOpen || closed) return;
    o.log(`  ws: ${new URL(url).host} did not open within ${Math.round((o.connectTimeoutMs ?? RELAY_CONNECT_TIMEOUT_MS) / 1000)} s; closed`);
    closeBoth(1000, 1011, 'relay connect timeout');
  }, o.connectTimeoutMs ?? RELAY_CONNECT_TIMEOUT_MS);
  connectTimer.unref?.();
  server.addEventListener('open', () => {
    if (closed) return;
    upOpen = true;
    clearTimeout(connectTimer);
    for (const m of pending.splice(0)) server.send(m);
    pendingBytes = 0;
  });
  server.addEventListener('message', (e: MessageEvent) => {
    if (closed) return;
    const d = e.data;
    ws.send(typeof d === 'string' ? d : Buffer.from(d as ArrayBuffer));
  });
  server.addEventListener('close', (e: CloseEvent) => {
    if (closed) {
      return;
    }
    closed = true;
    pending.length = 0;
    void ws.close({ code: sendableCode(e.code), reason: e.reason?.slice(0, 120) || undefined }).catch(() => {});
    finish();
  });
  server.addEventListener('error', () => {
    if (closed) return;
    closeBoth(1000, 1011, 'relay error');
  });
  ws.onMessage((m) => {
    if (closed) return;
    const why = o.guard.dropReason(o.rule, m);
    if (why !== null) {
      o.counts.framesDropped++;
      o.onDrop(why, m);
      return;
    }
    o.counts.framesSent++;
    if (upOpen) {
      server.send(m as string);
      return;
    }
    pending.push(m as string);
    pendingBytes += (m as string).length;
    if (pending.length > RELAY_MAX_PENDING_FRAMES || pendingBytes > RELAY_MAX_PENDING_BYTES) {
      o.log(`  ws: more than ${RELAY_MAX_PENDING_FRAMES} frames or ${RELAY_MAX_PENDING_BYTES} bytes wait for ${new URL(url).host} to open; closed`);
      closeBoth(1000, 1011, 'relay buffer full');
    }
  });
  ws.onClose((code, reason) => {
    // The page closed its socket: the upstream goes too (the page side is closed already).
    closeBoth(code ?? 1000, 1000, reason ?? '', false);
  });
  return handle;
}
