// The motion demo host (story motion-offer-page, D8, D24): a small node:http server that serves the pinned public
// motion catalogue's demos, one option at a time, to the offer page's sandboxed frames, on its own loopback origin.
//
// ui/instrumentation.ts starts it inside the UI server process (Next's register(), nodejs runtime only), however the
// server is started (ariadne ui, npm start, the standalone e2e server). It listens on 127.0.0.1 with an ephemeral
// port and publishes http://127.0.0.1:<port> in process.env.ARIADNE_MOTION_DEMO_ORIGIN (src/motion/demo-origin.ts):
// a different origin from the app, so the catalogue's own scripts and styles never run in the app's origin. The UI
// motion guard (test/ui-motion-guard.test.ts) walks ui/ only; this file and the frame assets it serves live outside
// it, and test/ui-guard-exceptions.ts names it as MOTION_DEMO_HOST.
//
// Requests: GET and HEAD only (405, Allow: GET, HEAD); the Host must be 127.0.0.1, localhost or [::1] with this
// host's own port (403). Paths (everything else is 404, with no file content and no path in the body):
//   /public/<pin commit>/<pin dist dir>/<file>   a file of the pinned catalogue's dist folder (motion-kit/catalogue/dist)
//   /public/<pin commit>/LICENSE                 the pinned checkout's LICENSE
//   /public/<pin commit>/embed/<option id>       the embed view of one option, built from the pinned catalogue.html
//        [?motion=reduce][&theme=light|dark]     (every other option card and every autofocus attribute stripped;
//                                                 <html data-motion="reduce"> when asked; the stage dark when asked;
//                                                 stylesheets linked crossorigin="anonymous"; /host/frame.css and
//                                                 /host/frame.js linked in <head>)
//   /public/<pin commit>/embed/<file>            the same dist files, at the URLs the embed view's relative links
//                                                 resolve to (its inline scripts stay byte-identical to the pinned page's)
//   /host/frame.css, /host/frame.js              the frame assets (src/motion/demo-host/)
//   /private/embed/<entry id>                    only while the judge's dostal-tools checkout is present:
//   /private/embed/<file>, /private/demo/<file>,  packages/motion-transitions/demo/<entry id>.html and the package's
//   /private/dist/<file>                          demo and dist folders, read in place, never copied
// Only the pinned commit (configs/motion-catalogue.json) is served. A file is served only when every path segment is
// a plain name (no dot first, so no .git and no dotfile; no %, no backslash), its real path is exactly that path under
// the served folder (no symbolic link anywhere below it, checked with realpath and an O_NOFOLLOW open) and it is a
// regular file of a known type.
//
// Every response carries the same strict headers: the CSP below (script-src gains the sha256 of each inline script of
// the served document), X-Content-Type-Options nosniff, Referrer-Policy no-referrer and Cache-Control no-store.
// Access-Control-Allow-Origin: * is sent on public dist files and LICENSE only: the frames are sandboxed without
// allow-same-origin, so their documents have an opaque origin and load the catalogue's module scripts in CORS mode.
// Private files never carry it (another site's page could otherwise read them from the loopback port).
//
// Paths are passed in or read at call time: nothing here computes a path from import.meta.url, because this module is
// bundled into the UI server (test/tree.test.ts import-walk rule). The repo root (for configs/ and the frame assets)
// comes from opts.repoRoot, else ARIADNE_REPO_ROOT (`ariadne ui` sets it), else the working directory or the nearest
// folder above it that holds configs/motion-catalogue.json and src/motion/demo-host/frame.js.
import { createHash } from 'node:crypto';
import { closeSync, constants, existsSync, fstatSync, openSync, readFileSync, readSync, realpathSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { isAbsolute, join, resolve, sep } from 'node:path';
import { ariadneHome } from '../paths.ts';
import { DEMO_ORIGIN_ENV, demoEmbedPath, demoHostOrigin, isDemoOrigin, privateDemoPath } from './demo-origin.ts';

export { DEMO_ORIGIN_ENV, demoEmbedPath, demoHostOrigin, isDemoOrigin, privateDemoPath };

/**
 * Where the demo host may be framed from: the UI on 127.0.0.1 or localhost, any port. [::1] is left out: CSP source
 * expressions have no IPv6 literal (browsers report `http://[::1]:*` as an unsupported source and ignore it), and
 * the UI binds 127.0.0.1 only, so it is never served from [::1].
 */
export const DEMO_FRAME_ANCESTORS = 'http://127.0.0.1:* http://localhost:*';
/** The environment variable that names the repo root for the UI server (`ariadne ui` sets it). */
export const REPO_ROOT_ENV = 'ARIADNE_REPO_ROOT';
/** The frame assets, relative to the repo root. */
export const FRAME_ASSET_DIR = ['src', 'motion', 'demo-host'] as const;
/** The largest file the host serves (the pinned catalogue.html is about 1 MB). */
export const DEMO_MAX_FILE_BYTES = 8 * 1024 * 1024;
/** An option or private entry id (MOTION_ID_RE in src/motion/picks.ts, which this module must not import). */
const ID_RE = /^[a-z0-9][a-z0-9-]{0,80}$/;
const SHA_RE = /^[0-9a-f]{40}$/;
/** A path segment the host serves: a plain name, never a dot first (no `.`, `..`, `.git` or dotfile). */
const SEGMENT_RE = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,200}$/;
/** A pin path in the repo (as readMotionCataloguePin allows it): letters, digits, . _ - and /, no `..`, no .git. */
const REPO_PATH_RE = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/;

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

/** The Content-Security-Policy of every demo host response; `hashes` are 'sha256-…' sources of inline scripts. */
export function demoCsp(hashes: readonly string[] = []): string {
  return [
    "default-src 'none'",
    ["script-src 'self'", ...hashes].join(' '),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
    `frame-ancestors ${DEMO_FRAME_ANCESTORS}`,
    'sandbox allow-scripts',
  ].join('; ');
}

export interface DemoHostOptions {
  /** ARIADNE_HOME (default: ariadneHome() at each request). */
  home?: string;
  /** The repo root: configs/ and the frame assets (default: see the header). */
  repoRoot?: string;
}

export interface DemoHost {
  origin: string;
  close(): Promise<void>;
}

// ---------- paths ----------

/** The repo root the host reads configs/ and its frame assets from. Throws when none is found. */
export function demoRepoRoot(given?: string): string {
  const looksLikeRoot = (d: string) =>
    existsSync(join(/*turbopackIgnore: true*/ d, 'configs', 'motion-catalogue.json')) && existsSync(join(/*turbopackIgnore: true*/ d, ...FRAME_ASSET_DIR, 'frame.js'));
  if (given) return resolve(/*turbopackIgnore: true*/ given);
  const env = process.env[REPO_ROOT_ENV];
  if (env && isAbsolute(env) && !env.includes('\0')) return resolve(/*turbopackIgnore: true*/ env);
  // The working directory or the nearest folder above it (the standalone server runs in ui/.next/standalone/ui).
  for (let d = process.cwd(), up = ''; d !== up; up = d, d = resolve(/*turbopackIgnore: true*/ d, '..')) if (looksLikeRoot(d)) return d;
  throw new Error(`demo host: no repo root (set ${REPO_ROOT_ENV})`);
}

interface CataloguePin {
  commit: string;
  /** The dist folder's path in the checkout, as segments (motion-kit/catalogue/dist). */
  dist: string[];
}

/** configs/motion-catalogue.json's commit and the catalogue's folder, with readMotionCataloguePin's checks. */
function readCataloguePin(repoRoot: string): CataloguePin | null {
  try {
    const raw = JSON.parse(readFileSync(join(/*turbopackIgnore: true*/ repoRoot, 'configs', 'motion-catalogue.json'), 'utf8')) as { commit?: unknown; catalogue?: unknown };
    const { commit, catalogue } = raw;
    if (typeof commit !== 'string' || !SHA_RE.test(commit)) return null;
    if (typeof catalogue !== 'string' || !REPO_PATH_RE.test(catalogue) || catalogue.includes('..')) return null;
    const parts = catalogue.split('/');
    if (parts.length < 2 || parts.some((p) => p.startsWith('.'))) return null;
    return { commit, dist: parts.slice(0, -1) };
  } catch {
    return null;
  }
}

/** The private motion package folder in the judge's checkout, or null when the checkout is not here. */
function privatePackageDir(repoRoot: string, home: string): string | null {
  let ref: unknown;
  let motion: unknown;
  try {
    ({ ref, motion } = JSON.parse(readFileSync(join(/*turbopackIgnore: true*/ repoRoot, 'configs', 'dostal-tools.json'), 'utf8')) as { ref?: unknown; motion?: unknown });
  } catch {
    return null;
  }
  if (typeof ref !== 'string' || !SHA_RE.test(ref) || typeof motion !== 'string' || !REPO_PATH_RE.test(motion) || motion.split('/').some((p) => p.startsWith('.'))) return null;
  // As findCheckout (src/judge/dostal-tools.ts) finds it, without running git and without importing that module.
  const override = process.env.ARIADNE_DOSTAL_TOOLS_DIR;
  const dir = override ? resolve(/*turbopackIgnore: true*/ override) : join(/*turbopackIgnore: true*/ home, 'deps', 'dostal-tools-internal', ref);
  const pkg = join(/*turbopackIgnore: true*/ dir, ...motion.split('/'));
  return isDir(join(/*turbopackIgnore: true*/ pkg, 'demo')) || isDir(join(/*turbopackIgnore: true*/ pkg, 'dist')) ? pkg : null;
}

function isDir(p: string): boolean {
  try {
    return statSync(/*turbopackIgnore: true*/ p).isDirectory();
  } catch {
    return false;
  }
}

/** Plain-name segments only; null for anything else (empty, dot first, %, backslash, NUL). */
function segmentsOf(rel: string[]): string[] | null {
  return rel.length > 0 && rel.every((s) => SEGMENT_RE.test(s)) ? rel : null;
}

const extOf = (name: string): string => {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(i).toLowerCase() : '';
};

/**
 * The bytes of `root`/`segs` when it is a regular file whose real path is exactly that path under the real `root`
 * (no symbolic link below `root`), opened with O_NOFOLLOW, at most DEMO_MAX_FILE_BYTES; else null.
 */
export function readServedFile(root: string, segs: readonly string[]): Buffer | null {
  let realRoot: string;
  let real: string;
  try {
    realRoot = realpathSync(/*turbopackIgnore: true*/ root);
    real = realpathSync(/*turbopackIgnore: true*/ join(/*turbopackIgnore: true*/ root, ...segs));
  } catch {
    return null;
  }
  if (real !== join(/*turbopackIgnore: true*/ realRoot, ...segs) || !real.startsWith(realRoot + sep)) return null;
  let fd: number;
  try {
    fd = openSync(/*turbopackIgnore: true*/ real, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch {
    return null;
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.size > DEMO_MAX_FILE_BYTES) return null;
    const buf = Buffer.alloc(st.size);
    let got = 0;
    while (got < buf.length) {
      const n = readSync(fd, buf, got, buf.length - got, null);
      if (n === 0) break;
      got += n;
    }
    return buf.subarray(0, got);
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}

// ---------- the embed view ----------

const SCRIPT_RE = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;

/** The 'sha256-…' CSP source of each inline script (a <script> without src) in `html`, in document order. */
export function inlineScriptHashes(html: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(SCRIPT_RE)) {
    if (/\bsrc\s*=/i.test(m[1])) continue;
    out.push(`'sha256-${createHash('sha256').update(m[2], 'utf8').digest('base64')}'`);
  }
  return [...new Set(out)];
}

/** `html` split into script elements (kept byte for byte) and the markup between them. */
function splitScripts(html: string): { script: boolean; text: string }[] {
  const parts: { script: boolean; text: string }[] = [];
  let at = 0;
  for (const m of html.matchAll(SCRIPT_RE)) {
    if (m.index > at) parts.push({ script: false, text: html.slice(at, m.index) });
    parts.push({ script: true, text: m[0] });
    at = m.index + m[0].length;
  }
  if (at < html.length) parts.push({ script: false, text: html.slice(at) });
  return parts;
}

interface Span {
  start: number;
  end: number;
  startTag: string;
}

/** The spans of every `tag` element whose start tag matches `open`, counting nested `tag` elements. */
function elementSpans(text: string, tag: string, open: RegExp): Span[] {
  const spans: Span[] = [];
  for (const m of text.matchAll(new RegExp(open.source, 'gi'))) {
    if (spans.some((s) => m.index >= s.start && m.index < s.end)) continue;
    let depth = 0;
    let end = -1;
    for (const t of text.slice(m.index).matchAll(new RegExp(`<${tag}\\b[^>]*>|</${tag}\\s*>`, 'gi'))) {
      depth += t[0][1] === '/' ? -1 : 1;
      if (depth === 0) {
        end = m.index + t.index + t[0].length;
        break;
      }
    }
    if (end < 0) break;
    spans.push({ start: m.index, end, startTag: m[0] });
  }
  return spans;
}

const removeSpans = (text: string, spans: Span[]): string => {
  let out = text;
  for (const s of [...spans].sort((a, b) => b.start - a.start)) out = out.slice(0, s.start) + out.slice(s.end);
  return out;
};

/**
 * The page's stylesheet links fetched in CORS mode: the frame's document has an opaque origin (sandbox without
 * allow-same-origin), so without it frame.js could not read options.css's rules to force a hover end state. Public
 * files carry Access-Control-Allow-Origin: *, so the sheet still loads.
 */
const corsStylesheets = (text: string): string =>
  text.replace(/<link\b[^>]*\brel=["']?stylesheet["']?[^>]*>/gi, (tag) => (/\scrossorigin\b/i.test(tag) ? tag : tag.replace(/^<link\b/i, '<link crossorigin="anonymous"')));

/** Every autofocus attribute, in real start tags only (escaped code in <pre> is text, not a tag). */
const stripAutofocus = (text: string): string =>
  text.replace(/<[a-zA-Z][^<>]*>/g, (tag) => tag.replace(/\s+autofocus(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?(?=[\s/>])/gi, ''));

const OPTION_START = /<article\b[^>]*\bclass="cat-option"[^>]*>/;
const SECTION_START = /<section\b[^>]*\bclass="cat-kind"[^>]*>/;
const FRAME_HEAD = '<link rel="stylesheet" href="/host/frame.css">\n<script src="/host/frame.js"></script>\n';

export interface EmbedQuery {
  reduce: boolean;
  /** The stage's theme when the query names one; null follows the system (frame.js). */
  theme: 'light' | 'dark' | null;
}

/** `attrs` added to <html>, and the frame assets linked before </head>. */
function frameDocument(html: string, attrs: string): string {
  let out = /<html\b[^>]*>/i.test(html) ? html.replace(/<html\b([^>]*)>/i, (_m, a: string) => `<html${a}${attrs}>`) : `<html lang="en"${attrs}>${html}`;
  out = /<\/head\s*>/i.test(out) ? out.replace(/<\/head\s*>/i, (m) => `${FRAME_HEAD}${m}`) : FRAME_HEAD + out;
  return out;
}

/**
 * The embed document for `optionId` from the catalogue page `html`, or null when the page holds no card for it.
 * Inline scripts are kept byte for byte (their hashes go in the CSP); only markup between them changes.
 */
export function buildEmbed(html: string, optionId: string, q: EmbedQuery): string | null {
  let name: string | null = null;
  const parts = splitScripts(html).map((p) => {
    if (p.script) return p.text;
    let text = p.text;
    const cards = elementSpans(text, 'article', OPTION_START);
    const keep = cards.find((c) => c.startTag.includes(`data-option="${optionId}"`));
    if (keep) name = (text.slice(keep.start, keep.end).match(/<h3\b[^>]*>([\s\S]*?)<\/h3>/i)?.[1] ?? '').replace(/<[^>]*>/g, '').trim();
    text = removeSpans(text, cards.filter((c) => c !== keep));
    text = removeSpans(text, elementSpans(text, 'section', SECTION_START).filter((s) => !OPTION_START.test(text.slice(s.start, s.end))));
    if (q.theme === 'dark') text = text.replace(`data-cat-stage="${optionId}"`, `data-cat-stage="${optionId}" data-cat-theme="dark"`);
    return corsStylesheets(stripAutofocus(text));
  });
  if (name === null) return null;
  let out = frameDocument(parts.join(''), ` data-ariadne-option="${optionId}"${q.reduce ? ' data-motion="reduce"' : ''}`);
  if (name) out = out.replace(/<title>[\s\S]*?<\/title>/i, `<title>Demo: ${name}</title>`);
  return out;
}

/** The catalogue page text, re-read only when the file changes. */
let pageCache: { key: string; text: string } | null = null;
function cataloguePage(dist: string): string | null {
  const buf = readServedFile(dist, ['catalogue.html']);
  if (buf === null) return null;
  const key = `${dist}\0${createHash('sha256').update(buf).digest('hex')}`;
  if (pageCache?.key !== key) pageCache = { key, text: buf.toString('utf8') };
  return pageCache.text;
}

// ---------- the handler ----------

interface Answer {
  status: number;
  body: Buffer | string;
  type: string;
  hashes?: string[];
  cors?: boolean;
  allow?: string;
}

const TEXT = 'text/plain; charset=utf-8';
const notFound = (): Answer => ({ status: 404, body: 'Not found\n', type: TEXT });

function file(root: string, segs: string[] | null, cors: boolean, type?: string): Answer {
  if (segs === null) return notFound();
  const t = type ?? TYPES[extOf(segs[segs.length - 1])];
  if (!t) return notFound();
  const body = readServedFile(root, segs);
  return body === null ? notFound() : { status: 200, body, type: t, cors };
}

function embedQuery(search: URLSearchParams): EmbedQuery {
  const theme = search.get('theme');
  return { reduce: search.get('motion') === 'reduce', theme: theme === 'dark' || theme === 'light' ? theme : null };
}

/** The answer for one GET/HEAD path (already past the Host and method checks). */
function route(pathname: string, search: URLSearchParams, repoRoot: string, home: string): Answer {
  // No served path needs percent-encoding, a backslash or NUL: refusing them refuses every encoded traversal.
  if (/[%\\\0]/.test(pathname)) return notFound();
  const segs = pathname.split('/').slice(1);
  if (segs[0] === 'host' && segs.length === 2 && (segs[1] === 'frame.css' || segs[1] === 'frame.js')) {
    return file(join(/*turbopackIgnore: true*/ repoRoot, ...FRAME_ASSET_DIR), [segs[1]], false);
  }
  if (segs[0] === 'public') {
    const pin = readCataloguePin(repoRoot);
    if (pin === null || segs[1] !== pin.commit) return notFound();
    const root = join(/*turbopackIgnore: true*/ home, 'deps', 'motion-catalogue', pin.commit);
    const dist = join(/*turbopackIgnore: true*/ root, ...pin.dist);
    const rest = segs.slice(2);
    if (rest.length === 1 && rest[0] === 'LICENSE') return file(root, ['LICENSE'], true, TEXT);
    if (rest[0] === 'embed' && rest.length === 2 && ID_RE.test(rest[1])) {
      const page = cataloguePage(dist);
      const doc = page === null ? null : buildEmbed(page, rest[1], embedQuery(search));
      return doc === null ? notFound() : { status: 200, body: doc, type: TYPES['.html'], hashes: inlineScriptHashes(doc) };
    }
    if (rest[0] === 'embed') return file(dist, segmentsOf(rest.slice(1)), true);
    if (rest.length > pin.dist.length && pin.dist.every((p, i) => rest[i] === p)) return file(dist, segmentsOf(rest.slice(pin.dist.length)), true);
    return notFound();
  }
  if (segs[0] === 'private') {
    const pkg = privatePackageDir(repoRoot, home);
    if (pkg === null) return notFound();
    const rest = segs.slice(1);
    const demo = join(/*turbopackIgnore: true*/ pkg, 'demo');
    if (rest[0] === 'embed' && rest.length === 2 && ID_RE.test(rest[1])) {
      const page = readServedFile(demo, [`${rest[1]}.html`]);
      if (page === null) return notFound();
      const doc = frameDocument(page.toString('utf8'), ` data-ariadne-private="${rest[1]}"${embedQuery(search).reduce ? ' data-motion="reduce"' : ''}`);
      return { status: 200, body: doc, type: TYPES['.html'], hashes: inlineScriptHashes(doc) };
    }
    if (rest[0] === 'embed') return file(demo, segmentsOf(rest.slice(1)), false);
    if (rest[0] === 'demo' || rest[0] === 'dist') return file(join(/*turbopackIgnore: true*/ pkg, rest[0]), segmentsOf(rest.slice(1)), false);
    return notFound();
  }
  return notFound();
}

/** True when `host` (the Host header) is 127.0.0.1, localhost or [::1] with exactly `port`. */
export function isOwnHost(host: string | undefined, port: number): boolean {
  if (!host) return false;
  const h = host.toLowerCase();
  return h === `127.0.0.1:${port}` || h === `localhost:${port}` || h === `[::1]:${port}`;
}

function send(req: IncomingMessage, res: ServerResponse, a: Answer): void {
  const body = typeof a.body === 'string' ? Buffer.from(a.body, 'utf8') : a.body;
  const headers: Record<string, string> = {
    'Content-Security-Policy': demoCsp(a.hashes),
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-store',
    'Content-Type': a.type,
    'Content-Length': String(body.length),
  };
  if (a.cors && a.status === 200) headers['Access-Control-Allow-Origin'] = '*';
  if (a.allow) headers.Allow = a.allow;
  res.writeHead(a.status, headers);
  res.end(req.method === 'HEAD' ? undefined : body);
}

/** The request handler for a host listening on `port()`. */
export function demoHandler(port: () => number, opts: DemoHostOptions = {}): (req: IncomingMessage, res: ServerResponse) => void {
  return (req, res) => {
    try {
      if (!isOwnHost(req.headers.host, port())) return send(req, res, { status: 403, body: 'Forbidden\n', type: TEXT });
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(req, res, { status: 405, body: 'Method not allowed\n', type: TEXT, allow: 'GET, HEAD' });
      const url = req.url ?? '/';
      if (!url.startsWith('/')) return send(req, res, notFound());
      const q = url.indexOf('?');
      const pathname = q < 0 ? url : url.slice(0, q);
      const search = new URLSearchParams(q < 0 ? '' : url.slice(q + 1));
      send(req, res, route(pathname, search, demoRepoRoot(opts.repoRoot), opts.home ?? ariadneHome()));
    } catch {
      if (!res.headersSent) send(req, res, { status: 500, body: 'Internal error\n', type: TEXT });
      else res.destroy();
    }
  };
}

/**
 * Starts a demo host on 127.0.0.1 with an ephemeral port and publishes its origin in ARIADNE_MOTION_DEMO_ORIGIN.
 * close() stops it and clears the variable when it still names this host.
 */
export function startDemoHost(opts: DemoHostOptions = {}): Promise<DemoHost> {
  return new Promise((done, fail) => {
    let port = 0;
    // No repo root, no host: the origin is never published for frames the host could not serve.
    let repoRoot: string;
    try {
      repoRoot = demoRepoRoot(opts.repoRoot);
    } catch (e) {
      fail(e);
      return;
    }
    opts = { ...opts, repoRoot };
    // requireHostHeader off: a request with no Host is this handler's 403, like any other wrong Host (not Node's 400).
    const server: Server = createServer({ requireHostHeader: false }, demoHandler(() => port, opts));
    server.on('error', fail);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const origin = addr !== null && typeof addr === 'object' ? `http://127.0.0.1:${addr.port}` : '';
      if (!isDemoOrigin(origin) || addr === null || typeof addr !== 'object') {
        server.close();
        fail(new Error('demo host: no loopback port'));
        return;
      }
      port = addr.port;
      process.env[DEMO_ORIGIN_ENV] = origin;
      done({
        origin,
        close: () =>
          new Promise<void>((closed) => {
            if (process.env[DEMO_ORIGIN_ENV] === origin) delete process.env[DEMO_ORIGIN_ENV];
            server.closeAllConnections();
            server.close(() => closed());
          }),
      });
    });
  });
}

const REGISTRY = Symbol.for('ariadne.motion.demoHost');
type Registry = { [REGISTRY]?: Promise<DemoHost> };

/** The one demo host of this process (ui/instrumentation.ts): started on the first call, the same one after. */
export function ensureDemoHost(opts: DemoHostOptions = {}): Promise<DemoHost> {
  const g = globalThis as Registry;
  g[REGISTRY] ??= startDemoHost(opts).catch((e: unknown) => {
    delete g[REGISTRY];
    throw e;
  });
  return g[REGISTRY];
}
