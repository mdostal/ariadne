// What left the browser and what was refused, by method, host and path pattern (round-2 review N5):
// the session's closing log lines. Log-only: nothing here is written to the snapshot or the checkpoint.
//
// A key never carries a query, a fragment, user info, an id or a token. The path keeps only segments
// that read as words (`v1`, `client`, `sessions`, `tokens`, `_next`, `static`); any other segment
// (anything with a digit beyond a short version, mixed-case runs, ids such as `sess_…`, `user_…`,
// Convex or UUID ids, hashes, file names with a hash, percent escapes) becomes `:id`, and a path deeper
// than PATH_MAX_SEGMENTS ends in `/…`. The whole key then goes through redactSecrets as well.
import { redactSecrets } from '../clerk.ts';

/** At most this many path segments are kept; a deeper path ends in `/…`. */
export const PATH_MAX_SEGMENTS = 6;
/** A tally keeps at most this many keys; later new keys count under `(other)`. */
export const TALLY_KEYS_MAX = 300;

/** True when a path segment reads as a word (kept as is); anything else is an id (`:id`). */
export function wordSegment(seg: string): boolean {
  if (/^v\d{1,2}$/i.test(seg)) return true; // API versions: v1, v2
  if (!/^[A-Za-z_][A-Za-z_.-]{0,39}$/.test(seg)) return false; // a digit, an escape or a long run: an id
  if (/^[a-z]{1,12}_[A-Za-z]{6,}$/.test(seg)) return false; // prefixed ids that happen to have no digit (sess_abcdefg)
  // A run of letters that switches case more than twice reads as a token (kJhGfdSaQw), not a word (billingPortal).
  return (seg.match(/[a-z][A-Z]|[A-Z][a-z]/g)?.length ?? 0) <= 3;
}

/** `host/path/pattern` of `url`: no query, no fragment, no user info, ids replaced by `:id`. Null for a URL that does not parse. */
export function pathPattern(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const host = u.host || u.protocol;
  const segs = u.pathname.split('/').slice(1);
  const kept = segs.slice(0, PATH_MAX_SEGMENTS).map((s) => (s === '' ? '' : wordSegment(s) ? s : ':id'));
  const path = `/${kept.join('/')}${segs.length > PATH_MAX_SEGMENTS ? '/…' : ''}`;
  return redactSecrets(`${host}${path}`);
}

/** A method for a key: an HTTP token, upper case, or `?`. */
function methodOf(m: string): string {
  const up = m.toUpperCase();
  return /^[A-Z]{1,16}$/.test(up) ? up : '?';
}

/** `METHOD host/path` for a request (null URL: `METHOD (unparsable URL)`). */
export function requestKey(method: string, url: string): string {
  return `${methodOf(method)} ${pathPattern(url) ?? '(unparsable URL)'}`;
}

/** Counts by key, capped (TALLY_KEYS_MAX), printed most first. */
export class Tally {
  private counts = new Map<string, number>();
  add(key: string, n = 1): void {
    const k = this.counts.size >= TALLY_KEYS_MAX && !this.counts.has(key) ? '(other)' : key;
    this.counts.set(k, (this.counts.get(k) ?? 0) + n);
  }
  get total(): number {
    let n = 0;
    for (const c of this.counts.values()) n += c;
    return n;
  }
  /** [key, count], most first, then by key. */
  entries(): [string, number][] {
    return [...this.counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }
  /** Lines `    <key> <count>`, at most `max`, then one `    … N more keys (M)` line. */
  lines(max: number, indent = '    '): string[] {
    const all = this.entries();
    const out = all.slice(0, max).map(([k, c]) => `${indent}${k} ${c}`);
    if (all.length > max) out.push(`${indent}… ${all.length - max} more keys (${all.slice(max).reduce((n, [, c]) => n + c, 0)})`);
    return out;
  }
}
