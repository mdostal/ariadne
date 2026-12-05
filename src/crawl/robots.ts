// robots.txt (RFC 9309): parse, pick the group, match on path plus query, and fetch with limits.
// Pure apart from fetchRobots (Node fetch). No browser and no node:sqlite: anything may import it.

export interface RobotsRule {
  allow: boolean;
  /** The path pattern as normalised for matching (see normalisePattern). */
  pattern: string;
}

export interface RobotsGroup {
  /** User-agent values of the group, lowercased. */
  agents: string[];
  rules: RobotsRule[];
  crawlDelaySec: number | null;
}

/** What a robots.txt fetch decided for one origin. */
export interface RobotsPolicy {
  /** HTTP status of the last response, or null when none arrived (network error, timeout, refused URL). */
  status: number | null;
  /** The selected group's rules, or a blanket decision (4xx: allow all; 5xx/unreachable: disallow all). */
  rules: RobotsRule[] | 'allow-all' | 'disallow-all';
  crawlDelaySec: number | null;
  /**
   * Review round 1 (finding 2): true when a fail-closed 'disallow-all' came from a temporary fetch
   * failure (network error, timeout, 429 or 5xx) rather than a deterministic rule, redirect violation
   * or egress block. Robots itself stays fail-closed; callers use this to tell retries from refusals.
   */
  transient?: boolean;
  /** Human-readable cause, e.g. "robots.txt answered 503". */
  reason: string;
}

/** SEC MIN-1 limits. */
export const ROBOTS_MAX_REDIRECTS = 5;
export const ROBOTS_MAX_BYTES = 500 * 1024;
export const ROBOTS_TIMEOUT_MS = 10_000;
/** The longest Crawl-delay honoured. A robots.txt asking for more stops the crawl (it is never shortened). */
export const ROBOTS_MAX_CRAWL_DELAY_SEC = 60;
/** A cached robots.txt decision is reused for at most this long (RFC 9309 section 2.4). */
export const ROBOTS_CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * The one egress hook shared by the browser interceptor and the robots.txt fetch. Epic 1 allows
 * everything (the fixture and the Pantheon UIs are on loopback). Epic 2 (G2) fills it: when the
 * target origin is public, requests to loopback, RFC 1918 and link-local addresses are refused.
 */
export function egressAllowed(_url: string, _startOrigin: string): boolean {
  return true;
}

/** The product token of a user agent suffix: its first whitespace-separated token. */
export function productToken(userAgentSuffix: string): string {
  return userAgentSuffix.trim().split(/\s+/)[0] ?? '';
}

const UNRESERVED = /[A-Za-z0-9\-._~]/;
/** Printable ASCII that a URL never carries raw (WHATWG encodes it in the path): encoded on both sides. */
const ALWAYS_ENCODED = new Set(['"', '<', '>', '`', '{', '}']);

/**
 * Percent-encoding normalised for comparison (RFC 9309 2.2.2): an encoded unreserved character is
 * decoded (%7E -> ~), any other escape gets upper-case hex (%2f -> %2F), and characters outside
 * printable ASCII, and " < > ` { }, are UTF-8 percent-encoded.
 */
export function normalisePercent(s: string): string {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '%' && /^[0-9A-Fa-f]{2}$/.test(s.slice(i + 1, i + 3))) {
      const hex = s.slice(i + 1, i + 3).toUpperCase();
      const dec = String.fromCharCode(parseInt(hex, 16));
      out += UNRESERVED.test(dec) ? dec : `%${hex}`;
      i += 2;
    } else if (ch.charCodeAt(0) > 0x7e || ch.charCodeAt(0) < 0x21 || ALWAYS_ENCODED.has(ch)) {
      const cp = s.codePointAt(i)!;
      const chars = String.fromCodePoint(cp);
      for (const b of new TextEncoder().encode(chars)) out += `%${b.toString(16).toUpperCase().padStart(2, '0')}`;
      i += chars.length - 1;
    } else {
      out += ch;
    }
  }
  return out;
}

function normalisePattern(raw: string): string {
  let p = raw.trim();
  if (p && !p.startsWith('/') && !p.startsWith('*')) p = `/${p}`;
  return normalisePercent(p);
}

/** Parses a robots.txt body into groups. Unknown lines are ignored; a group may have no rules. */
export function parseRobots(body: string): RobotsGroup[] {
  const groups: RobotsGroup[] = [];
  let current: RobotsGroup | null = null;
  // A user-agent line after any rule line starts a new group; consecutive user-agent lines share one.
  let lastWasAgent = false;
  for (const rawLine of body.replace(/^﻿/, '').split(/\r\n|\r|\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const value = m[2].trim();
    if (key === 'user-agent') {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [], crawlDelaySec: null };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    if (!current) continue; // a rule before any user-agent line belongs to no group
    if (key === 'allow' || key === 'disallow') {
      lastWasAgent = false;
      if (value === '') continue; // an empty rule matches nothing
      current.rules.push({ allow: key === 'allow', pattern: normalisePattern(value) });
    } else if (key === 'crawl-delay') {
      lastWasAgent = false;
      const n = Number(value);
      // An overflowing value ("1e400") is a request for an endless delay, not one to ignore: the
      // crawler stops on anything above ROBOTS_MAX_CRAWL_DELAY_SEC.
      if (n === Infinity) current.crawlDelaySec = Number.MAX_SAFE_INTEGER;
      else if (Number.isFinite(n) && n >= 0) current.crawlDelaySec = Math.max(current.crawlDelaySec ?? 0, n);
    }
    // Other records (sitemap, host, ...) are ignored and do not end the group.
  }
  return groups;
}

/**
 * The rules for `token`: every group naming it (case-insensitive), merged; else every '*' group,
 * merged; else none (everything allowed).
 */
export function selectGroup(groups: RobotsGroup[], token: string): { agent: string | null; rules: RobotsRule[]; crawlDelaySec: number | null } {
  const t = token.toLowerCase();
  for (const agent of [t, '*']) {
    const hit = groups.filter((g) => g.agents.includes(agent));
    if (hit.length > 0) {
      const delays = hit.map((g) => g.crawlDelaySec).filter((d): d is number => d !== null);
      // Duplicate rules (the same verdict and pattern, often from merged groups) are kept once.
      const seen = new Set<string>();
      const rules = hit.flatMap((g) => g.rules).filter((r) => {
        const k = `${r.allow ? 'A' : 'D'}${r.pattern}`;
        return seen.has(k) ? false : (seen.add(k), true);
      });
      return { agent, rules, crawlDelaySec: delays.length ? Math.max(...delays) : null };
    }
  }
  return { agent: null, rules: [], crawlDelaySec: null };
}

/** Path plus query of a URL, percent-normalised. */
/**
 * Path plus query of a URL, percent-normalised. An empty query ("/a?") is kept: the URL parser drops
 * it, but it is part of the request target a "/*?" rule matches.
 */
function target(url: string): string {
  const u = new URL(url);
  const emptyQuery = u.search === '' && stripFragment(url).endsWith('?');
  return normalisePercent(u.pathname + u.search + (emptyQuery ? '?' : ''));
}

function stripFragment(url: string): string {
  const i = url.indexOf('#');
  return i < 0 ? url : url.slice(0, i);
}

/**
 * Literal '*' and '$' in a path, and in a pattern written %2A / %24 (RFC 9309 section 2.2.3) or as a
 * '$' that is not the final anchor, compare in one form: %2A and %24.
 */
function literalForm(s: string): string {
  return s.includes('*') || s.includes('$') ? s.replace(/\*/g, '%2A').replace(/\$/g, '%24') : s;
}

/** A pattern split at its wildcards: literal segments, and whether a final '$' anchors the end. */
interface CompiledPattern {
  segs: string[];
  anchored: boolean;
  /** Necessary conditions, checked first: the path is at least this long and contains `key`. */
  minLen: number;
  /** The longest literal segment. */
  key: string;
}

const COMPILED = new Map<string, CompiledPattern>();

function compilePattern(pattern: string): CompiledPattern {
  let c = COMPILED.get(pattern);
  if (!c) {
    const anchored = pattern.endsWith('$');
    // The wildcards split the pattern; what is left is literal ('$' included, as %24).
    const segs = (anchored ? pattern.slice(0, -1) : pattern).split('*').map(literalForm);
    const key = segs.reduce((a, b) => (b.length > a.length ? b : a), '');
    c = { segs, anchored, minLen: segs.reduce((n, x) => n + x.length, 0), key };
    if (COMPILED.size > 50_000) COMPILED.clear();
    COMPILED.set(pattern, c);
  }
  return c;
}

/**
 * True when `pattern` matches a prefix of `path` ('*' matches any sequence, a final '$' anchors the
 * end; a '$' elsewhere is literal). The pattern is split into literal segments at its wildcards and
 * each segment is placed at its leftmost occurrence after the previous one, which is exact for
 * '*'-only patterns: at most one indexOf per segment, so a pattern full of wildcards cannot
 * backtrack. No RegExp is ever built from robots.txt input.
 */
export function patternMatches(pattern: string, rawPath: string): boolean {
  const { segs, anchored, minLen, key } = compilePattern(pattern);
  const path = literalForm(rawPath);
  if (path.length < minLen || !path.includes(key)) return false;
  const first = segs[0];
  if (!path.startsWith(first)) return false;
  if (segs.length === 1) return anchored ? path.length === first.length : true;
  let pos = first.length;
  const last = segs.length - 1;
  for (let i = 1; i < last; i++) {
    const seg = segs[i];
    if (seg === '') continue;
    const at = path.indexOf(seg, pos);
    if (at < 0) return false;
    pos = at + seg.length;
  }
  const tail = segs[last];
  return anchored ? path.length - tail.length >= pos && path.endsWith(tail) : path.indexOf(tail, pos) >= 0;
}

/** The deciding rule for a URL: the longest matching pattern, an Allow winning a tie. Null: no rule matches. */
export function matchingRule(rules: RobotsRule[], url: string): RobotsRule | null {
  const path = target(url);
  let best: RobotsRule | null = null;
  for (const r of rules) {
    if (!patternMatches(r.pattern, path)) continue;
    if (!best || r.pattern.length > best.pattern.length || (r.pattern.length === best.pattern.length && r.allow && !best.allow)) best = r;
  }
  return best;
}

/** True when `rules` allow the URL. /robots.txt itself is always allowed. */
export function isAllowed(rules: RobotsRule[], url: string): boolean {
  if (new URL(url).pathname === '/robots.txt') return true;
  const r = matchingRule(rules, url);
  return !r || r.allow;
}

/** Whether `policy` allows `url`, and why not when it does not. */
export function robotsVerdict(policy: RobotsPolicy, url: string): { allowed: boolean; reason: string } {
  if (new URL(url).pathname === '/robots.txt' || policy.rules === 'allow-all') return { allowed: true, reason: policy.reason };
  if (policy.rules === 'disallow-all') return { allowed: false, reason: `${policy.reason}: disallow all` };
  const r = matchingRule(policy.rules, url);
  return !r || r.allow ? { allowed: true, reason: r ? `Allow: ${r.pattern}` : 'no rule matches' } : { allowed: false, reason: `Disallow: ${r.pattern}` };
}

/**
 * Crawl-delay only ever raises the action delay. Callers stop the crawl when the delay is above
 * ROBOTS_MAX_CRAWL_DELAY_SEC instead of calling this with it.
 */
export function effectiveActionDelayMs(actionDelayMs: number, crawlDelaySec: number | null): number {
  return crawlDelaySec === null ? actionDelayMs : Math.max(actionDelayMs, Math.ceil(crawlDelaySec * 1000));
}

export interface FetchRobotsOptions {
  /** Sent as the User-Agent header: the crawl's userAgentSuffix. */
  userAgent: string;
  timeoutMs?: number;
  /** Tests: the fetch implementation. */
  fetchImpl?: typeof fetch;
  /** Tests: the timer. Calls `fire` after `ms`; returns a function that cancels it. */
  setTimer?: (ms: number, fire: () => void) => () => void;
  /** Given up by the caller: the pending request is aborted (the policy is then a temporary disallow-all). */
  signal?: AbortSignal;
}

/** Reads at most `max` bytes of a body; `truncated` is true when more was available. */
async function readCapped(res: Response, max: number): Promise<{ bytes: Uint8Array; truncated: boolean }> {
  if (!res.body) return { bytes: new Uint8Array(0), truncated: false };
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (size + value.byteLength > max) {
      chunks.push(value.subarray(0, max - size));
      size = max;
      truncated = true;
      await reader.cancel().catch(() => {});
      break;
    }
    chunks.push(value);
    size += value.byteLength;
  }
  const bytes = new Uint8Array(size);
  let off = 0;
  for (const c of chunks) {
    bytes.set(c, off);
    off += c.byteLength;
  }
  return { bytes, truncated };
}

/**
 * Fetches `<origin>/robots.txt` and decides the policy for the product token of `userAgent`.
 * 2xx: the file's rules. 4xx other than 429: allow all. 429, 5xx, a network error, the timeout, more than 5 redirects,
 * a redirect to a non-http(s) URL or a URL egressAllowed refuses: disallow all (fail closed). At most
 * 500 KiB of the body is parsed; a line cut by the cap is dropped.
 */
export async function fetchRobots(origin: string, opts: FetchRobotsOptions): Promise<RobotsPolicy> {
  const doFetch = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? ROBOTS_TIMEOUT_MS;
  const setTimer = opts.setTimer ?? ((ms, fire) => {
    const t = setTimeout(fire, ms);
    return () => clearTimeout(t);
  });
  const startOrigin = new URL(origin).origin;
  const ctrl = new AbortController();
  let timedOut = false;
  const cancel = setTimer(timeoutMs, () => {
    timedOut = true;
    ctrl.abort();
  });
  const giveUp = (): void => ctrl.abort();
  opts.signal?.addEventListener('abort', giveUp, { once: true });
  if (opts.signal?.aborted) giveUp();
  const unreachable = (status: number | null, why: string, transient: boolean): RobotsPolicy => ({
    status, rules: 'disallow-all', crawlDelaySec: null, transient, reason: `robots.txt unreachable (${why})`,
  });
  let url = `${startOrigin}/robots.txt`;
  let status: number | null = null;
  try {
    for (let hop = 0; ; hop++) {
      if (!egressAllowed(url, startOrigin)) return unreachable(status, `egress refused for ${url}`, false);
      const res = await doFetch(url, { method: 'GET', redirect: 'manual', signal: ctrl.signal, headers: { 'user-agent': opts.userAgent } });
      status = res.status;
      if (status >= 300 && status < 400) {
        await res.body?.cancel().catch(() => {});
        const loc = res.headers.get('location');
        if (!loc) return unreachable(status, `redirect ${status} without a Location`, false);
        if (hop + 1 > ROBOTS_MAX_REDIRECTS) return unreachable(status, `more than ${ROBOTS_MAX_REDIRECTS} redirects`, false);
        let next: URL;
        try {
          next = new URL(loc, url);
        } catch {
          return unreachable(status, 'unparseable redirect', false);
        }
        if (next.protocol !== 'http:' && next.protocol !== 'https:') return unreachable(status, `redirect to a ${next.protocol} URL`, false);
        url = next.href;
        continue;
      }
      if (status === 429) {
        // Too many requests: the file exists but is not readable now. Unreachable, fail closed.
        await res.body?.cancel().catch(() => {});
        return unreachable(status, 'answered 429 Too Many Requests', true);
      }
      if (status >= 400 && status < 500) {
        await res.body?.cancel().catch(() => {});
        return { status, rules: 'allow-all', crawlDelaySec: null, reason: `robots.txt answered ${status}: allow all` };
      }
      if (status >= 500) {
        await res.body?.cancel().catch(() => {});
        return { status, rules: 'disallow-all', crawlDelaySec: null, transient: true, reason: `robots.txt answered ${status}` };
      }
      if (status < 200) return unreachable(status, `status ${status}`, false);
      const { bytes, truncated } = await readCapped(res, ROBOTS_MAX_BYTES);
      let text = new TextDecoder().decode(bytes);
      if (truncated) text = text.slice(0, Math.max(0, text.search(/[\r\n][^\r\n]*$/)));
      const g = selectGroup(parseRobots(text), productToken(opts.userAgent));
      return {
        status,
        rules: g.rules,
        crawlDelaySec: g.crawlDelaySec,
        reason: `robots.txt answered ${status}${g.agent ? ` (group "${g.agent}")` : ' (no group applies)'}${truncated ? `, parsed up to ${ROBOTS_MAX_BYTES} bytes` : ''}`,
      };
    }
  } catch (e) {
    return unreachable(null, timedOut ? `timed out after ${timeoutMs} ms` : (e as Error).message, true);
  } finally {
    cancel();
    opts.signal?.removeEventListener('abort', giveUp);
  }
}
