// The one app-version reader (triage t-031, t-044). The run queue's probe page (src/crawl/queue.ts,
// before each chunk) and the crawler (src/crawler.ts, during a session) run the same page script and
// normalise its answer the same way, so the two can be compared.

/**
 * The page script that reads an app version from a loaded page: meta app-version / version /
 * build-id, Next's buildId, a Vercel deployment id. Read-only: it changes nothing in the page.
 */
export const APP_VERSION_SCRIPT = `(() => {
  const meta = document.querySelector('meta[name="app-version"],meta[name="version"],meta[name="build-id"]');
  if (meta && meta.content) return meta.content;
  if (window.__NEXT_DATA__ && window.__NEXT_DATA__.buildId) return 'next:' + window.__NEXT_DATA__.buildId;
  for (const s of document.querySelectorAll('script[src]')) {
    const m = s.src.match(/\\/_next\\/static\\/([^/]+)\\/_(build|ssg)Manifest\\.js/);
    if (m) return 'next:' + m[1];
  }
  const dpl = document.documentElement.outerHTML.match(/[?&;]dpl=(dpl_[A-Za-z0-9]+)/);
  if (dpl) return 'vercel:' + dpl[1];
  return null;
})()`;

/** The longest app version kept; a longer one is cut to this many characters. */
export const APP_VERSION_MAX_LENGTH = 200;

/** What APP_VERSION_SCRIPT returned, as a version (a non-empty string, at most 200 characters) or null. */
export function normalizeAppVersion(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v.slice(0, APP_VERSION_MAX_LENGTH) : null;
}
