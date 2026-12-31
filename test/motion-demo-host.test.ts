// Story motion-offer-page (D8, D24): the motion demo host, src/motion/demo-host.ts. It serves the pinned public
// catalogue's dist files, LICENSE, the one-option embed view and its frame assets on its own loopback origin, and the
// judge's private demo files only while that checkout is present. Every scenario here is an @demo-host @node scenario
// of .pHive/epics/motion-grading/specs/motion-offer-page.feature. The catalogue is the synthetic dist fixture
// (test/fixtures/motion-catalogue/dist/, seeded by test/helpers/motion-catalogue-home.ts); the private checkout is a
// fake with invented names. Nothing here needs the network or the real checkouts.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  appPortFromEnv, buildEmbed, DEMO_ORIGIN_ENV, demoCsp, demoFrameAncestors, readServedFile, demoEmbedPath, demoHostCaches, demoHostOrigin, EMBED_CACHE_MAX, ensureDemoHost, escapeTitleText, inlineScriptHashes, privateDemoAvailable, privateDemoPath,
  privateDemoSandbox, PUBLIC_FILE_CACHE, publicDemoSandbox, startDemoHost, type DemoHost,
} from '../src/motion/demo-host.ts';
import { readPin } from '../src/judge/dostal-tools.ts';
import { buildTimePathUses } from './import-walk.ts';
import { FIXTURE_OPTIONS, MOTION_FIXTURE, seedPinnedCatalogue, type SeededCatalogue } from './helpers/motion-catalogue-home.ts';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const made: string[] = [];
const tmp = (p: string) => {
  const d = mkdtempSync(join(tmpdir(), `ariadne-demo-host-${p}-`));
  made.push(d);
  return d;
};

let HOME = '';
let SEED: SeededCatalogue;
let host: DemoHost;
let PORT = 0;
/** The app's port the host is told: the only one that may frame it. */
const APP_PORT = 3417;
const ANCESTORS = demoFrameAncestors(APP_PORT);
const savedTools = process.env.ARIADNE_DOSTAL_TOOLS_DIR;
before(async () => {
  HOME = tmp('home');
  SEED = seedPinnedCatalogue(HOME);
  delete process.env.ARIADNE_DOSTAL_TOOLS_DIR;
  host = await startDemoHost({ home: HOME, repoRoot: REPO, appPort: APP_PORT });
  PORT = Number(new URL(host.origin).port);
});
after(async () => {
  await host.close();
  if (savedTools === undefined) delete process.env.ARIADNE_DOSTAL_TOOLS_DIR;
  else process.env.ARIADNE_DOSTAL_TOOLS_DIR = savedTools;
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

interface Reply {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
}

/** One raw request with exactly this Host header (null: none), so the Host rule is what is tested. */
function get(path: string, o: { method?: string; host?: string | null } = {}): Promise<Reply> {
  return new Promise((done, fail) => {
    const headers: Record<string, string> = {};
    if (o.host !== null) headers.Host = o.host ?? `127.0.0.1:${PORT}`;
    const req = request({ host: '127.0.0.1', port: PORT, path, method: o.method ?? 'GET', headers, setHost: false }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => done({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', fail);
    req.end();
  });
}

const C = () => SEED.pin.commit;
const dist = (f: string) => `/public/${C()}/motion-kit/catalogue/dist/${f}`;
const embed = (id: string, q = '') => `/public/${C()}/embed/${id}${q}`;

test('@demo-host: listens on 127.0.0.1 only, on its own ephemeral port, and publishes its origin', () => {
  assert.match(host.origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal(process.env[DEMO_ORIGIN_ENV], host.origin);
  assert.equal(demoHostOrigin(), host.origin);
  // /proc/net/tcp: the port is bound to 127.0.0.1 (0100007F), never 0.0.0.0, and nothing listens on it over IPv6.
  const hex = PORT.toString(16).toUpperCase().padStart(4, '0');
  const listening = (file: string) => {
    try {
      return readFileSync(file, 'utf8').split('\n').slice(1).map((l) => l.trim().split(/\s+/)).filter((c) => c[1]?.endsWith(`:${hex}`) && c[3] === '0A').map((c) => c[1]);
    } catch {
      return [];
    }
  };
  assert.deepEqual(listening('/proc/net/tcp'), [`0100007F:${hex}`]);
  assert.deepEqual(listening('/proc/net/tcp6'), []);
});

test('@demo-host: demoHostOrigin accepts only http://127.0.0.1:<port>; the path helpers match the contract', () => {
  const saved = process.env[DEMO_ORIGIN_ENV];
  try {
    for (const bad of ['http://localhost:3000', 'https://127.0.0.1:3000', 'http://127.0.0.1', 'http://127.0.0.1:0', 'http://127.0.0.1:70000', 'http://127.0.0.1:3000/', 'x']) {
      process.env[DEMO_ORIGIN_ENV] = bad;
      assert.equal(demoHostOrigin(), null, bad);
    }
  } finally {
    process.env[DEMO_ORIGIN_ENV] = saved;
  }
  assert.equal(demoEmbedPath('a'.repeat(40), 'kit-press', { reduce: false }), `/public/${'a'.repeat(40)}/embed/kit-press`);
  assert.equal(demoEmbedPath('a'.repeat(40), 'kit-press', { reduce: true }), `/public/${'a'.repeat(40)}/embed/kit-press?motion=reduce`);
  assert.equal(privateDemoPath('invented-hold'), '/private/embed/invented-hold');
});

test('@demo-host @security: GET and HEAD only; every other method is 405 with Allow: GET, HEAD', async () => {
  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']) {
    const r = await get(dist('options.css'), { method });
    assert.equal(r.status, 405, method);
    assert.equal(r.headers.allow, 'GET, HEAD', method);
    assert.ok(!r.body.toString().includes('fx-bounce'), `${method}: no file content`);
  }
});

test('@demo-host @security: only a loopback Host with its own port is answered', async () => {
  const cases: [string | null, number][] = [
    [`127.0.0.1:${PORT}`, 200], [`localhost:${PORT}`, 200], [`[::1]:${PORT}`, 200],
    ['evil.example', 403], [`evil.example:${PORT}`, 403], [`127.0.0.1:${PORT === 65535 ? PORT - 1 : PORT + 1}`, 403], ['127.0.0.1', 403], [null, 403],
  ];
  for (const [h, status] of cases) assert.equal((await get(dist('options.css'), { host: h })).status, status, String(h));
});

test('@demo-host @security: only allowlisted paths are served; the rest is 404 with no content and no path', async () => {
  writeFileSync(join(HOME, 'outside.js'), 'export const secret = 1;\n');
  symlinkSync(join(HOME, 'outside.js'), join(SEED.dist, 'linked.js'));
  mkdirSync(join(SEED.root, 'motion-kit', 'catalogue', 'src'), { recursive: true });
  writeFileSync(join(SEED.root, 'motion-kit', 'catalogue', 'src', 'build.js'), 'export const src = 1;\n');
  mkdirSync(join(SEED.root, '.git'), { recursive: true });
  writeFileSync(join(SEED.root, '.git', 'config'), '[core]\n');
  writeFileSync(join(SEED.dist, '.hidden.js'), 'export {};\n');
  const other = 'b'.repeat(40);
  const paths = [
    `/public/${C()}/../../../etc/passwd`,
    `/public/${C()}/%2e%2e/%2e%2e/configs/dostal-tools.json`,
    `/public/${C()}/embed/%2e%2e%2f%2e%2e%2fLICENSE`,
    dist('linked.js'),
    `/public/${C()}/embed/linked.js`,
    `/public/${C()}/.git/config`,
    dist('.hidden.js'),
    `/public/${C()}/motion-kit/catalogue/src/build.js`,
    `/public/${other}/motion-kit/catalogue/dist/catalogue.html`,
    '/public/not-a-commit/motion-kit/catalogue/dist/catalogue.html',
    dist('no-such-file.js'),
    dist('js'),
    `/public/${C()}/motion-kit/catalogue/dist`,
    `/public/${C()}/motion-kit/budget.json`,
    embed('no-such-option'),
    embed('Kit-Press'),
    '/private/demo/invented-hold.html',
    '/private/../.git/HEAD',
    '/host/other.js',
    '/host/../configs/dostal-tools.json',
    '/',
    '/anything-else',
    `/public/${C()}/LICENSE/x`,
    `/public/${C()}/motion-kit\\catalogue\\dist\\catalogue.html`,
  ];
  for (const p of paths) {
    const r = await get(p);
    assert.equal(r.status, 404, p);
    const body = r.body.toString();
    assert.ok(!body.includes(HOME) && !body.includes(REPO) && !body.includes('export'), `${p}: no content or path (${body})`);
    assert.equal(r.headers['access-control-allow-origin'], undefined, `${p}: no ACAO on a 404`);
  }
});

test('@demo-host @security: a symbolic link inside the served folder is refused, even one that points inside it', async () => {
  // Each target is a real file or folder the host serves under its own name; only the link's name is refused.
  symlinkSync(join(SEED.dist, 'motion-kit.js'), join(SEED.dist, 'alias.js'));
  symlinkSync('options.css', join(SEED.dist, 'alias-relative.css'));
  symlinkSync(join(SEED.dist, 'js'), join(SEED.dist, 'js-alias'));
  writeFileSync(join(HOME, 'away.js'), 'export const away = 1;\n');
  symlinkSync(join(HOME, 'away.js'), join(SEED.dist, 'away.js'));
  for (const [segs, what] of [[['alias.js'], 'a link to a file in the folder'], [['alias-relative.css'], 'a relative link in the folder'], [['js-alias', 'fixture-demos.js'], 'a file under a linked folder'], [['away.js'], 'a link out of the folder']] as const) {
    assert.equal(readServedFile(SEED.dist, segs), null, what);
    const r = await get(dist(segs.join('/')));
    assert.equal(r.status, 404, what);
    assert.ok(!r.body.toString().includes('export'), `${what}: no content`);
  }
  // The targets themselves are served.
  assert.ok(readServedFile(SEED.dist, ['motion-kit.js']) !== null);
  assert.equal((await get(dist('js/fixture-demos.js'))).status, 200);
});

const sha = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');

test('@demo-host: the pinned public files are served byte for byte, with a type, and HEAD has the same headers and no body', async () => {
  const files: [string, string, string][] = [
    [dist('catalogue.html'), join(MOTION_FIXTURE.dist, 'catalogue.html'), 'text/html; charset=utf-8'],
    [dist('motion-kit.js'), join(MOTION_FIXTURE.dist, 'motion-kit.js'), 'text/javascript; charset=utf-8'],
    [dist('options.css'), join(MOTION_FIXTURE.dist, 'options.css'), 'text/css; charset=utf-8'],
    [dist('js/fixture-demos.js'), join(MOTION_FIXTURE.dist, 'js', 'fixture-demos.js'), 'text/javascript; charset=utf-8'],
    [`/public/${C()}/embed/js/fixture-demos.js`, join(MOTION_FIXTURE.dist, 'js', 'fixture-demos.js'), 'text/javascript; charset=utf-8'],
    [dist('catalogue.json'), MOTION_FIXTURE.catalogue, 'application/json; charset=utf-8'],
    [`/public/${C()}/LICENSE`, MOTION_FIXTURE.license, 'text/plain; charset=utf-8'],
  ];
  for (const [path, src, type] of files) {
    const r = await get(path);
    assert.equal(r.status, 200, path);
    assert.equal(sha(r.body), sha(readFileSync(src)), `${path}: exact bytes`);
    assert.equal(r.headers['content-type'], type, path);
    const h = await get(path, { method: 'HEAD' });
    assert.equal(h.status, 200);
    assert.equal(h.body.length, 0, `${path}: HEAD has no body`);
    for (const k of ['content-type', 'content-length', 'content-security-policy', 'access-control-allow-origin', 'cache-control']) assert.equal(h.headers[k], r.headers[k], `${path} HEAD ${k}`);
  }
});

const CSP_BODY = "^default-src 'none'; script-src 'self'(?:(?: 'sha256-[A-Za-z0-9+/=]+')*); style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors http://127\\.0\\.0\\.1:3417 http://localhost:3417; ";
const CSP_RE = new RegExp(`${CSP_BODY}sandbox allow-scripts$`);
const PRIVATE_CSP_RE = new RegExp(`${CSP_BODY}sandbox allow-scripts allow-same-origin$`);

test('@demo-host @security: every response carries the strict headers, a 200, 403, 404 and 405 among them', async () => {
  const replies = [
    await get(dist('options.css')), await get(embed('kit-press')), await get('/host/frame.js'),
    await get(dist('options.css'), { host: 'evil.example' }), await get('/nope'), await get(dist('options.css'), { method: 'POST' }),
  ];
  assert.deepEqual(replies.map((r) => r.status), [200, 200, 200, 403, 404, 405]);
  for (const r of replies) {
    const csp = String(r.headers['content-security-policy']);
    assert.match(csp, CSP_RE, csp);
    assert.equal(r.headers['x-content-type-options'], 'nosniff');
    assert.equal(r.headers['referrer-policy'], 'no-referrer');
    assert.equal(r.headers['cross-origin-resource-policy'], undefined, 'CORP is for private files');
  }
  assert.equal(String(replies[0].headers['content-security-policy']), demoCsp([], publicDemoSandbox, ANCESTORS));
  assert.equal(publicDemoSandbox, 'allow-scripts');
  assert.equal(privateDemoSandbox, 'allow-scripts allow-same-origin');
});

test('@demo-host @security: frame-ancestors names the app\'s own origin only; with no known app port it is none', async () => {
  // The host under test was told APP_PORT: its two Host names for that port, and no wildcard or other port.
  for (const r of [await get(dist('options.css')), await get('/private/embed/x'), await get('/nope')]) {
    const fa = String(r.headers['content-security-policy']).match(/frame-ancestors ([^;]+);/)?.[1];
    assert.equal(fa, `http://127.0.0.1:${APP_PORT} http://localhost:${APP_PORT}`);
  }
  assert.ok(!/:\*/.test(ANCESTORS));
  // PORT is the default source; anything that is not a port fails closed.
  assert.equal(appPortFromEnv({ PORT: '3200' }), 3200);
  for (const v of [undefined, '', '0', '65536', '32a', ' 3200', '-1', '3200.5']) assert.equal(appPortFromEnv({ PORT: v }), null, String(v));
  assert.equal(demoFrameAncestors(null), "'none'");
  const saved = process.env.PORT;
  const warn = console.warn;
  const warned: string[] = [];
  console.warn = (...a: unknown[]) => void warned.push(a.join(' '));
  try {
    for (const [port, want] of [[undefined, "'none'"], ['41999', 'http://127.0.0.1:41999 http://localhost:41999']] as const) {
      if (port === undefined) delete process.env.PORT;
      else process.env.PORT = port;
      const h = await startDemoHost({ home: HOME, repoRoot: REPO });
      try {
        const r = await new Promise<Reply>((done, fail) => {
          const p = Number(new URL(h.origin).port);
          const req = request({ host: '127.0.0.1', port: p, path: dist('options.css'), headers: { Host: `127.0.0.1:${p}` }, setHost: false }, (res) => {
            res.resume();
            res.on('end', () => done({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.alloc(0) }));
          });
          req.on('error', fail);
          req.end();
        });
        assert.equal(String(r.headers['content-security-policy']).match(/frame-ancestors ([^;]+);/)?.[1], want, `PORT=${port}`);
      } finally {
        await h.close();
      }
    }
  } finally {
    console.warn = warn;
    if (saved === undefined) delete process.env.PORT;
    else process.env.PORT = saved;
    process.env[DEMO_ORIGIN_ENV] = host.origin;
  }
  assert.equal(warned.length, 1, 'one warning, for the host that did not know the port');
  assert.match(warned[0], /frame-ancestors is 'none'/);
});

test('@demo-host: pinned public files are cached and shared; embed HTML, frame assets and refusals are no-store', async () => {
  assert.equal(PUBLIC_FILE_CACHE, 'private, max-age=86400, immutable');
  for (const p of [dist('motion-kit.js'), dist('options.css'), `/public/${C()}/embed/js/fixture-demos.js`, `/public/${C()}/LICENSE`]) {
    const r = await get(p);
    assert.equal(r.status, 200, p);
    assert.equal(r.headers['cache-control'], PUBLIC_FILE_CACHE, p);
    assert.equal((await get(p, { method: 'HEAD' })).headers['cache-control'], PUBLIC_FILE_CACHE, `${p} HEAD`);
  }
  for (const r of [await get(embed('kit-press')), await get(embed('kit-press', '?motion=reduce')), await get('/host/frame.js'), await get('/host/frame.css'),
    await get(dist('no-such.js')), await get(dist('motion-kit.js'), { host: 'evil.example' }), await get(dist('motion-kit.js'), { method: 'POST' }), await get('/private/dist/index.js')]) {
    assert.equal(r.headers['cache-control'], 'no-store', String(r.status));
  }
});

test('@demo-host @security: Access-Control-Allow-Origin * on public files only', async () => {
  assert.equal((await get(dist('motion-kit.js'))).headers['access-control-allow-origin'], '*');
  assert.equal((await get(`/public/${C()}/embed/motion-kit.js`)).headers['access-control-allow-origin'], '*');
  assert.equal((await get(`/public/${C()}/LICENSE`)).headers['access-control-allow-origin'], '*');
  for (const r of [await get(embed('kit-press')), await get('/host/frame.css'), await get('/x'), await get(dist('x.js'), { host: 'evil.example' }), await get(dist('x.js'), { method: 'PUT' })]) {
    assert.equal(r.headers['access-control-allow-origin'], undefined);
  }
});

const count = (s: string, re: RegExp) => [...s.matchAll(re)].length;
const inlineScripts = (s: string) => [...s.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)].filter((m) => !/\bsrc\s*=/.test(m[1])).map((m) => m[2]);

test('@demo-host: the embed view holds one option only, no autofocus, the frame assets, and the pinned inline scripts', async () => {
  const page = readFileSync(join(MOTION_FIXTURE.dist, 'catalogue.html'), 'utf8');
  assert.equal(count(page, /<article class="cat-option"/g), 4, 'the fixture has four options');
  assert.ok(/<button[^>]*\sautofocus[\s>]/.test(page), 'the fixture has an autofocus attribute');
  for (const id of [...FIXTURE_OPTIONS['solid-buttons'], ...FIXTURE_OPTIONS['rows-lists']]) {
    const r = await get(embed(id, '?theme=light'));
    assert.equal(r.status, 200, id);
    const doc = r.body.toString();
    assert.equal(count(doc, /<article class="cat-option"/g), 1, `${id}: one card`);
    assert.ok(doc.includes(`data-option="${id}"`), id);
    assert.equal(count(doc, /<section class="cat-kind"/g), 1, `${id}: only its kind's section`);
    assert.ok(!/<[a-zA-Z][^<>]*\sautofocus(?=[\s=/>])/.test(doc), `${id}: no autofocus attribute in a tag`);
    assert.ok(doc.includes('[autofocus] stay text here') || id !== 'kit-bounce', 'escaped code text is left alone');
    assert.ok(doc.includes('<link rel="stylesheet" href="/host/frame.css">') && doc.includes('<script src="/host/frame.js"></script>'), id);
    assert.ok(doc.indexOf('/host/frame.js') < doc.indexOf('</head>'), `${id}: frame.js is in <head>`);
    assert.match(doc, /<html lang="en"[^>]*>/);
    assert.match(doc, /<title>Demo: [^<]+<\/title>/);
    assert.ok(doc.includes(`data-ariadne-option="${id}"`));
    // The inline scripts are byte-identical to the pinned page's, so the CSP's hashes are theirs.
    assert.deepEqual(inlineScripts(doc), inlineScripts(page), `${id}: inline scripts unchanged`);
    const hashes = inlineScripts(page).map((s) => `'sha256-${createHash('sha256').update(s).digest('base64')}'`);
    assert.equal(String(r.headers['content-security-policy']), demoCsp(hashes, publicDemoSandbox, ANCESTORS));
    assert.deepEqual(inlineScriptHashes(doc), hashes);
  }
  assert.match((await get(embed('kit-bounce'))).body.toString(), /<title>Demo: Bounce<\/title>/);
});

test('@demo-host: the embed view follows the theme and reduced-motion query', async () => {
  const cases: [string, boolean, boolean][] = [
    ['?theme=light', false, false], ['?theme=dark', false, true], ['?theme=light&motion=reduce', true, false], ['?theme=dark&motion=reduce', true, true],
    ['', false, false], ['?motion=reduce', true, false], ['?motion=full&theme=purple', false, false],
  ];
  for (const [q, reduce, dark] of cases) {
    const doc = (await get(embed('kit-press', q))).body.toString();
    const html = doc.match(/<html\b[^>]*>/)?.[0] ?? '';
    assert.equal(html.includes('data-motion="reduce"'), reduce, `${q}: ${html}`);
    assert.equal(doc.includes('data-cat-stage="kit-press" data-cat-theme="dark"'), dark, q);
  }
});

test('@demo-host: buildEmbed keeps a nested <article> inside the kept card and refuses an unknown id', () => {
  const page = '<html><head><title>T</title></head><body><main><section class="cat-kind" id="k1"><article class="cat-option" data-option="a"><h3>A</h3><div data-cat-stage="a"><article>inner</article></div></article>'
    + '<article class="cat-option" data-option="b"><h3>B</h3><article>x</article></article></section><section class="cat-kind" id="k2"><article class="cat-option" data-option="c"><h3>C</h3></article></section></main></body></html>';
  const a = buildEmbed(page, 'a', { reduce: false, theme: null }) ?? '';
  assert.ok(a.includes('<article>inner</article>') && !a.includes('data-option="b"') && !a.includes('id="k2"') && a.includes('<title>Demo: A</title>'), a);
  assert.equal(buildEmbed(page, 'zz', { reduce: false, theme: null }), null);
});

test('@demo-host @security: the title takes the card name as text: no $-pattern expansion, < > and a bare & escaped', () => {
  const page = (h3: string) => `<html><head><title>T</title></head><body><section class="cat-kind"><article class="cat-option" data-option="a"><h3>${h3}</h3></article></section><svg><title>later</title></svg><p>REST-OF-PAGE</p></body></html>`;
  for (const [h3, want] of [
    ["A $' B", "A $' B"], ['A $& $` $1 B', 'A $&amp; $` $1 B'], ['Fade &amp; slide', 'Fade &amp; slide'], ['Tom & Jerry', 'Tom &amp; Jerry'],
    ['x <i>y</i> 1 < 2', 'x y 1 &lt; 2'], ['a > b', 'a &gt; b'], ["Q $' </title><b>x</b>", "Q $' x"],
  ] as const) {
    const doc = buildEmbed(page(h3), 'a', { reduce: false, theme: null }) ?? '';
    assert.equal(doc.match(/<title>[\s\S]*?<\/title>/)?.[0], `<title>Demo: ${want}</title>`, h3);
    assert.equal(doc.split('REST-OF-PAGE').length, 2, `${h3}: the rest of the page is not copied into the title`);
  }
  assert.equal(escapeTitleText('&#38; &#x26; &lt; & &zz'), '&#38; &#x26; &lt; &amp; &amp;zz');
});

test('@demo-host: built embeds are cached per (commit, option, query), bounded, and an unknown id costs no build', async () => {
  demoHostCaches.clear();
  const first = await get(embed('kit-press', '?theme=dark'));
  assert.equal(demoHostCaches.embeds(), 1);
  const again = await get(embed('kit-press', '?theme=dark'));
  assert.equal(demoHostCaches.embeds(), 1, 'a repeat load is a cache hit');
  assert.deepEqual(again.body, first.body);
  assert.equal(again.headers['content-security-policy'], first.headers['content-security-policy']);
  assert.equal(again.headers['cache-control'], 'no-store', 'the embed HTML stays no-store');
  await get(embed('kit-press', '?theme=light&motion=reduce'));
  assert.equal(demoHostCaches.embeds(), 2, 'another query is another entry');
  assert.equal((await get(embed('not-an-option'))).status, 404);
  assert.equal(demoHostCaches.embeds(), 2, 'an id with no card is never built or kept');
  assert.ok(EMBED_CACHE_MAX >= 179 * 2, 'the real pin\'s options fit, with reduced motion');
  demoHostCaches.bound(2);
  try {
    for (const id of [...FIXTURE_OPTIONS['solid-buttons'], ...FIXTURE_OPTIONS['rows-lists']]) assert.equal((await get(embed(id))).status, 200, id);
    assert.equal(demoHostCaches.embeds(), 2, 'bounded: the least recently used are dropped');
    demoHostCaches.bound(100, 1);
    await get(embed('kit-press', '?motion=reduce'));
    assert.ok(demoHostCaches.bytes() <= 1 || demoHostCaches.embeds() <= 2, 'an entry past the byte bound is not kept');
  } finally {
    demoHostCaches.bound();
    demoHostCaches.clear();
  }
});

test('@demo-host @security: a changed catalogue page is read again; an embed with an inline script the page lacks is refused', async () => {
  const file = join(SEED.dist, 'catalogue.html');
  const original = readFileSync(file);
  try {
    assert.equal((await get(embed('kit-press'))).status, 200);
    // Markup split around another card: removing that card would join "<scr" and "ipt>" into a new inline script.
    const crafted = '<html><head><title>T</title></head><body><section class="cat-kind"><article class="cat-option" data-option="kit-press"><h3>Press</h3></article>'
      + '<p><scr<article class="cat-option" data-option="kit-bounce"><h3>B</h3></article>ipt>alert(1)</script></p></section></body></html>';
    writeFileSync(file, crafted);
    const r = await get(embed('kit-press'));
    assert.equal(r.status, 500, 'refused, not allowed by its own hash');
    assert.ok(!r.body.toString().includes('alert'), 'no content');
    writeFileSync(file, original.toString().replace('tabindex="-1">Press</h3>', 'tabindex="-1">Press again</h3>'));
    const doc = (await get(embed('kit-press'))).body.toString();
    assert.match(doc, /<title>Demo: Press again<\/title>/, 'the new page is read and built');
  } finally {
    writeFileSync(file, original);
    demoHostCaches.clear();
  }
});

test('@demo-host: the frame assets are served from outside ui/', async () => {
  const css = await get('/host/frame.css');
  const js = await get('/host/frame.js');
  assert.equal(css.status, 200);
  assert.equal(css.headers['content-type'], 'text/css; charset=utf-8');
  assert.equal(sha(css.body), sha(readFileSync(join(REPO, 'src', 'motion', 'demo-host', 'frame.css'))));
  assert.equal(js.status, 200);
  assert.equal(js.headers['content-type'], 'text/javascript; charset=utf-8');
  assert.equal(sha(js.body), sha(readFileSync(join(REPO, 'src', 'motion', 'demo-host', 'frame.js'))));
});

/** The headers of every /private/* answer: the same-origin sandbox, CORP same-origin, no-store and never ACAO. */
function assertPrivateHeaders(r: Reply, what: string): void {
  assert.match(String(r.headers['content-security-policy']), PRIVATE_CSP_RE, what);
  assert.equal(r.headers['cross-origin-resource-policy'], 'same-origin', what);
  assert.equal(r.headers['cache-control'], 'no-store', what);
  assert.equal(r.headers['access-control-allow-origin'], undefined, `${what}: never ACAO on a private file`);
  assert.equal(r.headers['x-content-type-options'], 'nosniff', what);
}

test('@demo-host: private demo files are served only while the judge\'s checkout is present, read in place', async () => {
  const pin = readPin();
  const checkout = tmp('checkout');
  const pkg = join(checkout, ...pin.motion.split('/'));
  mkdirSync(join(pkg, 'demo'), { recursive: true });
  mkdirSync(join(pkg, 'dist'), { recursive: true });
  mkdirSync(join(pkg, 'src'), { recursive: true });
  // A synthetic demo page: one page for every entry, its own anchors (the real page is never read into this repo).
  writeFileSync(join(pkg, 'demo', 'index.html'), '<!doctype html><html lang="en"><head><title>Invented demos</title></head><body><main><section id="invented-hold"><button>Hold</button></section><section id="invented-fade"></section></main><script>window.x = 1;</script></body></html>');
  writeFileSync(join(pkg, 'demo', 'invented-hold.html'), '<!doctype html><title>not the embed</title>');
  writeFileSync(join(pkg, 'demo', 'invented.css'), '.x { color: red; }\n');
  writeFileSync(join(pkg, 'dist', 'index.js'), 'export const invented = 1;\n');
  writeFileSync(join(pkg, 'src', 'secret.ts'), 'export const secret = 1;\n');
  writeFileSync(join(checkout, 'README.md'), 'invented\n');
  for (const r of [await get('/private/dist/index.js', { host: 'evil.example' }), await get('/private/dist/index.js', { method: 'POST' }), await get('/private')]) {
    assert.ok([403, 404, 405].includes(r.status), String(r.status));
    assertPrivateHeaders(r, `refusal ${r.status}`);
  }
  const absent = await get('/private/dist/index.js');
  assert.equal(absent.status, 404, 'absent checkout: 404');
  assertPrivateHeaders(absent, 'absent checkout');
  process.env.ARIADNE_DOSTAL_TOOLS_DIR = checkout;
  try {
    const js = await get('/private/dist/index.js');
    assert.equal(js.status, 200);
    assert.equal(js.body.toString(), 'export const invented = 1;\n');
    assertPrivateHeaders(js, 'dist file');
    assertPrivateHeaders(await get('/private/dist/index.js', { method: 'HEAD' }), 'dist file HEAD');
    for (const p of ['/private/demo/invented.css', '/private/embed/invented.css']) {
      const r = await get(p);
      assert.equal(r.status, 200, p);
      assertPrivateHeaders(r, p);
    }
    for (const id of ['invented-hold', 'invented-fade', 'any-entry']) {
      const page = await get(privateDemoPath(id));
      assert.equal(page.status, 200, id);
      const doc = page.body.toString();
      assert.ok(doc.includes('<title>Invented demos</title>') && doc.includes('<section id="invented-hold">'), `${id}: the package's demo/index.html`);
      assert.ok(doc.includes(`data-ariadne-private="${id}"`) && doc.includes('<script src="/host/frame.js"></script>'), id);
      assert.equal(String(page.headers['content-security-policy']), demoCsp([`'sha256-${createHash('sha256').update('window.x = 1;').digest('base64')}'`], privateDemoSandbox, ANCESTORS));
      assertPrivateHeaders(page, id);
    }
    assert.ok((await get(`${privateDemoPath('invented-hold')}?motion=reduce`)).body.toString().includes('data-motion="reduce"'));
    for (const p of ['/private/src/secret.ts', '/private/../README.md', '/private/README.md', '/private/embed/Not_An_Id', '/private/dist/../src/secret.ts', '/private/dist/%2e%2e/src/secret.ts', '/private/index.html', '/private/demo']) {
      const r = await get(p);
      assert.equal(r.status, 404, p);
      assertPrivateHeaders(r, p);
    }
    rmSync(join(pkg, 'demo', 'index.html'));
    assert.equal((await get(privateDemoPath('invented-hold'))).status, 404, 'no demo/index.html: 404');
    assert.equal((await get('/private/dist/index.js')).status, 200, 'the dist files stay');
  } finally {
    delete process.env.ARIADNE_DOSTAL_TOOLS_DIR;
  }
  assert.equal((await get('/private/dist/index.js')).status, 404, 'checkout gone again: 404');
});

test('@demo-host: privateDemoAvailable is true only while the checkout holds demo/index.html', () => {
  const pin = readPin();
  const home = tmp('avail-home');
  assert.equal(privateDemoAvailable({ repoRoot: REPO, home }), false, 'no checkout');
  const pkg = join(home, 'deps', 'dostal-tools-internal', pin.ref, ...pin.motion.split('/'));
  mkdirSync(join(pkg, 'dist'), { recursive: true });
  assert.equal(privateDemoAvailable({ repoRoot: REPO, home }), false, 'dist only');
  mkdirSync(join(pkg, 'demo'));
  assert.equal(privateDemoAvailable({ repoRoot: REPO, home }), false, 'demo/ without index.html');
  mkdirSync(join(pkg, 'demo', 'index.html'));
  assert.equal(privateDemoAvailable({ repoRoot: REPO, home }), false, 'index.html is a folder');
  rmSync(join(pkg, 'demo', 'index.html'), { recursive: true });
  const elsewhere = join(tmp('avail-target'), 'index.html');
  writeFileSync(elsewhere, 'x');
  symlinkSync(elsewhere, join(pkg, 'demo', 'index.html'));
  assert.equal(privateDemoAvailable({ repoRoot: REPO, home }), false, 'a symbolic link is not the page');
  rmSync(join(pkg, 'demo', 'index.html'));
  writeFileSync(join(pkg, 'demo', 'index.html'), '<!doctype html><title>x</title>');
  assert.equal(privateDemoAvailable({ repoRoot: REPO, home }), true, 'demo/index.html present');
  // Paths resolve at the call: ARIADNE_HOME and ARIADNE_DOSTAL_TOOLS_DIR are read each time.
  const savedHome = process.env.ARIADNE_HOME;
  process.env.ARIADNE_HOME = home;
  try {
    assert.equal(privateDemoAvailable({ repoRoot: REPO }), true, 'ARIADNE_HOME read at the call');
    process.env.ARIADNE_DOSTAL_TOOLS_DIR = tmp('avail-empty');
    assert.equal(privateDemoAvailable({ repoRoot: REPO }), false, 'ARIADNE_DOSTAL_TOOLS_DIR wins, and is empty');
  } finally {
    delete process.env.ARIADNE_DOSTAL_TOOLS_DIR;
    if (savedHome === undefined) delete process.env.ARIADNE_HOME;
    else process.env.ARIADNE_HOME = savedHome;
  }
  assert.equal(privateDemoAvailable({ repoRoot: tmp('avail-norepo'), home }), false, 'no configs/dostal-tools.json');
});

test('@demo-host: demo-origin.ts imports nothing at load (the page and the proxy import it)', () => {
  const text = readFileSync(join(REPO, 'src', 'motion', 'demo-origin.ts'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.deepEqual([...text.matchAll(/^\s*import\s(?!type\b)/gm)].map((m) => m[0]), []);
  assert.ok(!/\brequire\(|import\.meta|from ['"]node:/.test(text.replace(/typeof import\('node:[a-z]+'\)/g, '')), 'no require, import.meta or node: import');
});

test('@demo-host: the host imports no module that computes a path from import.meta.url at load', () => {
  assert.deepEqual(buildTimePathUses(join(REPO, 'src', 'motion', 'demo-host.ts')), []);
  assert.deepEqual(buildTimePathUses(join(REPO, 'src', 'motion', 'demo-origin.ts')), []);
});

test('@demo-host: ensureDemoHost starts one host per process and returns it again', async () => {
  const saved = process.env[DEMO_ORIGIN_ENV];
  const a = await ensureDemoHost({ home: HOME, repoRoot: REPO, appPort: APP_PORT });
  const b = await ensureDemoHost({ home: HOME, repoRoot: REPO, appPort: APP_PORT });
  try {
    assert.equal(a, b);
    assert.notEqual(a.origin, host.origin, 'its own port');
  } finally {
    await a.close();
    delete (globalThis as Record<symbol, unknown>)[Symbol.for('ariadne.motion.demoHost')];
    process.env[DEMO_ORIGIN_ENV] = saved;
  }
});
