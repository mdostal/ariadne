// SEC MOD-1: the one test for whether a crawled URL may become a link. Crawled URLs (control hrefs,
// edge targetUrls, state URLs) are attacker-influenced: `javascript:` hrefs are a known input
// (src/safety.ts). Only an absolute http: or https: URL passes; everything else (javascript:,
// data:, vbscript:, file:, protocol-relative `//host`, relative paths, malformed text) does not.

/** True only for an absolute URL whose parsed protocol is http: or https:. */
export function isHttpUrl(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > 8192) return false;
  // URL parsing strips leading and trailing C0 controls and spaces and removes tabs and newlines;
  // a value that needs any of that is not one the crawler wrote, so it is refused outright.
  if (/[\x00-\x20\x7f]/.test(value)) return false;
  let parsed: URL;
  try {
    parsed = new URL(value); // no base: a relative or protocol-relative value throws
  } catch {
    return false;
  }
  return parsed.protocol === "http:" || parsed.protocol === "https:";
}
