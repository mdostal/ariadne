// Crawl follow-ups F11: a link to a document that is not HTML (a Markdown file, text, a PDF) signed the
// whole member out of a signed-in crawl: the auth guard found no Clerk on it ("signed out: unverified").
// The main frame's response decides: text/html and application/xhtml+xml are pages, anything else with
// a Content-Type is not. Such a document is never loaded: no state, no guard verdict, the session goes
// on, and the action's edge says where it went (note `non-html: <type> <path>`). An HTML page the guard
// cannot verify still stops the member. On the fake Clerk app (test/fixtures/clerk-app.ts, /g-docs/).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildConfig, type CrawlConfig } from '../src/config.ts';
import { crawl, documentType, nonHtmlNote } from '../src/crawler.ts';
import { queueAdd } from '../src/cli/queue.ts';
import { ProbeRefusedError } from '../src/crawl/probe-browser.ts';
import { memberRefusal, probeAppVersion, runWorker } from '../src/crawl/queue.ts';
import { acquireLockHandle } from '../src/lock.ts';
import { loadJobIn } from '../src/read/queue.ts';
import { startClerkApp, type ClerkApp } from './fixtures/clerk-app.ts';

let app: ClerkApp;
const made: string[] = [];
before(async () => {
  app = await startClerkApp();
});
after(async () => {
  await app?.close();
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

/** A config for `start` on the Clerk app: signed in as user_t through a storageState, or signed out (`signedOut`). */
function cfgFor(start: string, o: { signedOut?: boolean } = {}): CrawlConfig {
  const dir = mkdtempSync(join(tmpdir(), 'ariadne-nonhtml-'));
  made.push(dir);
  const state = join(dir, 'auth', 'trial.json');
  mkdirSync(join(dir, 'auth'), { recursive: true, mode: 0o700 });
  writeFileSync(state, JSON.stringify({
    cookies: [{ name: 'fx_session', value: 'user_t', domain: '127.0.0.1', path: '/', expires: -1, httpOnly: false, secure: false, sameSite: 'Lax' }],
    origins: [],
  }), { mode: 0o600 });
  const origin = new URL(app.url).origin;
  const role = o.signedOut
    ? { name: 'anon', storageState: null }
    : { name: 'trial', storageState: state, signIn: { email: 'ariadne-trial+clerk_test@flayr.social', allowedOrigins: [origin], clerkLoadTimeoutMs: 4_000 } };
  return buildConfig({
    target: 'clerk-app',
    startUrl: new URL(start, app.url).href,
    role,
    budget: { maxStates: 8, maxDepth: 3, timeLimitSec: 300, perRouteCap: 4, maxActionsPerState: 10, maxSelectOptions: 1 },
    politeness: { actionDelayMs: 250, settleTimeoutMs: 800, navigationTimeoutMs: 10_000, maxLoadAvg: 0, loadWaitSec: 1 },
    safety: o.signedOut ? {} : { clerkDevHandshake: { keyPaths: ['/g/sign-in'] } },
    screenshots: false,
    outDir: join(dir, 'runs'),
  } as Parameters<typeof buildConfig>[0]);
}

const DOCS = [
  ['/g-docs/guide.md', 'text/markdown'],
  ['/g-docs/notes.txt', 'text/plain'],
  ['/g-docs/manual.pdf', 'application/pdf'],
  ['/g-docs/readme.md', 'text/markdown'],
] as const;

test('F11: documentType reads the media type of a Content-Type; nonHtmlNote names the type and the path, never the query', () => {
  assert.equal(documentType([{ name: 'Content-Type', value: 'Text/Markdown; charset=utf-8' }]), 'text/markdown');
  assert.equal(documentType([{ name: 'content-type', value: ' application/pdf ' }]), 'application/pdf');
  assert.equal(documentType([{ name: 'content-type', value: '' }]), null);
  assert.equal(documentType([{ name: 'x-other', value: 'text/plain' }]), null);
  assert.equal(nonHtmlNote('https://a.test/help/x.md?token=abc#h', 'text/markdown'), 'non-html: text/markdown /help/x.md');
});

test('F11: a signed-in crawl does not sign out on links to Markdown, text and PDF documents: no state for them, each edge says why, the session completes', async () => {
  const lines: string[] = [];
  const hitsBefore = app.hits.length;
  const { graph } = await crawl({ config: cfgFor('/g-docs/'), viewport: 'desktop', log: (m) => lines.push(m) });
  const log = lines.join('\n');
  assert.equal(graph.snapshot.status, 'complete', `${graph.snapshot.stopReason}\n${log}`);
  assert.doesNotMatch(log, /signed out/);
  assert.deepEqual(graph.states.map((s) => new URL(s.url).pathname).sort(), ['/g-docs/', '/g-docs/next'], log);
  // Every state was recorded with the guard's verdict, signed in.
  assert.ok(graph.states.every((st) => st.authCheck?.checked === true && st.authCheck.signedIn === true), JSON.stringify(graph.states.map((st) => st.authCheck)));
  const home = graph.states.find((s) => new URL(s.url).pathname === '/g-docs/')!;
  for (const [path, type] of DOCS) {
    // The browser asked for the document (the link was followed), and the crawler did not load it.
    assert.ok(app.hits.slice(hitsBefore).some((h) => h.path === path), `${path} requested`);
    const e = graph.edges.filter((x) => x.note === `non-html: ${type} ${path}`);
    assert.equal(e.length, 1, `${path}: ${JSON.stringify(graph.edges)}`);
    assert.deepEqual(
      { from: e[0].from, to: e[0].to, activated: e[0].activated, risk: e[0].risk, targetUrl: e[0].targetUrl },
      { from: home.id, to: null, activated: true, risk: 'outbound', targetUrl: new URL(path, app.url).href },
    );
    assert.match(log, new RegExp(`~ .* -> ${new URL(path, app.url).href.replace(/[.?]/g, '\\$&')}: not an HTML document \\(${type.replace('/', '\\/')}\\); not recorded, the session goes on`));
  }
  // The crawl went back and carried on: the page after the documents was reached and recorded.
  assert.ok(graph.edges.some((x) => x.from === home.id && x.to !== null && graph.states.find((s) => s.id === x.to && new URL(s.url).pathname === '/g-docs/next')), JSON.stringify(graph.edges));
});

test('F11: a signed-in crawl still stops at an HTML page it cannot verify, after recording a Markdown link\'s edge', async () => {
  const lines: string[] = [];
  const { graph } = await crawl({ config: cfgFor('/g-docs-bare/'), viewport: 'desktop', log: (m) => lines.push(m) });
  const log = lines.join('\n');
  assert.equal(graph.snapshot.status, 'interrupted', log);
  assert.match(graph.snapshot.stopReason ?? '', /^signed out: unverified: no Clerk on the page .*\(at http:\/\/127\.0\.0\.1:\d+\/g-noclerk\/bare\)$/, log);
  assert.deepEqual(graph.states.map((s) => new URL(s.url).pathname), ['/g-docs-bare/']);
  assert.ok(graph.edges.some((x) => x.note === 'non-html: text/markdown /g-docs/guide.md'), JSON.stringify(graph.edges));
  assert.equal(memberRefusal(graph.snapshot.status, graph.snapshot.stopReason), null, 'resumable, as before');
});

test('F11: a start URL that is not an HTML document stops the session: blocked, nothing recorded, the queue fails the job invalid-config', async () => {
  const { graph } = await crawl({ config: cfgFor('/g-docs/guide.md'), viewport: 'desktop', log: () => {} });
  assert.equal(graph.snapshot.status, 'interrupted');
  assert.equal(graph.snapshot.stopReason, 'blocked: the start URL is not an HTML document (text/markdown)');
  assert.equal(graph.states.length, 0);
  assert.equal(memberRefusal(graph.snapshot.status, graph.snapshot.stopReason)?.code, 'invalid-config');
});

test('F11: a signed-out crawl records no state for non-HTML documents either', async () => {
  const lines: string[] = [];
  const { graph } = await crawl({ config: cfgFor('/g-docs/', { signedOut: true }), viewport: 'desktop', log: (m) => lines.push(m) });
  assert.equal(graph.snapshot.status, 'complete', `${graph.snapshot.stopReason}\n${lines.join('\n')}`);
  assert.deepEqual(graph.states.map((s) => new URL(s.url).pathname).sort(), ['/g-docs/', '/g-docs/next'], lines.join('\n'));
  assert.equal(graph.edges.filter((x) => x.note?.startsWith('non-html: ')).length, DOCS.length, JSON.stringify(graph.edges));
});

test('review round 1, finding 6: a PDF or attachment start URL fails the version probe with ProbeRefusedError(blocked) and the queue fails invalid-config on cycle 0', { timeout: 120_000 }, async () => {
  const server: Server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
    if (path === '/robots.txt') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('User-agent: *\nAllow: /\n');
      return;
    }
    if (path === '/report.pdf') {
      res.writeHead(200, {
        'content-type': 'application/pdf',
        'content-disposition': 'attachment; filename="report.pdf"',
      });
      res.end('%PDF-1.4\n%fake\n');
      return;
    }
    if (path === '/download.html') {
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'content-disposition': 'attachment; filename="page.html"',
      });
      res.end('<!doctype html><h1>attachment</h1>');
      return;
    }
    if (path === '/redir-pdf') {
      res.writeHead(302, { location: '/report.pdf' });
      res.end();
      return;
    }
    if (path === '/busy') {
      res.writeHead(503, { 'content-type': 'text/plain' });
      res.end('no healthy upstream');
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;
  const savedEnv = { ARIADNE_HOME: process.env.ARIADNE_HOME, ARIADNE_LOCK: process.env.ARIADNE_LOCK, ARIADNE_RUNS: process.env.ARIADNE_RUNS };
  try {
    // 1. End-to-end queue worker with real probeAppVersion on /report.pdf -> invalid-config on cycle 0.
    const home = mkdtempSync(join(tmpdir(), 'ariadne-f6-home-'));
    const lockDir = mkdtempSync(join(tmpdir(), 'ariadne-f6-lock-'));
    const runsDir = mkdtempSync(join(tmpdir(), 'ariadne-f6-runs-'));
    const cfgDir = mkdtempSync(join(tmpdir(), 'ariadne-f6-cfg-'));
    made.push(home, lockDir, runsDir, cfgDir);
    process.env.ARIADNE_HOME = home;
    process.env.ARIADNE_LOCK = join(lockDir, 'crawl.lock');
    delete process.env.ARIADNE_RUNS;
    const cfgFile = join(cfgDir, 'pdf.json');
    writeFileSync(cfgFile, JSON.stringify({
      target: 'pdf-start',
      startUrl: `${base}/report.pdf`,
      outDir: runsDir,
      politeness: { actionDelayMs: 250, settleTimeoutMs: 500, navigationTimeoutMs: 10_000, maxLoadAvg: 0, loadWaitSec: 1 },
      screenshots: false,
      queue: { minFreeBytes: 1024 * 1024, appVersionUnknownLimitSec: 5 },
    }));
    const added = await queueAdd(['--config', cfgFile, '--viewports', 'desktop', '--mode', 'full', '--session-limit', '60']);
    assert.equal(added.exit, 0, JSON.stringify(added.env));
    let crawls = 0;
    await runWorker({
      acquire: (p?: string, info?: string) => acquireLockHandle(p, info),
      deps: { crawl: async () => { crawls++; throw new Error('should not crawl'); } },
      load: () => 0,
      stallBackoffMs: 50,
      log: () => {},
    });
    const st = loadJobIn(home, added.env.jobId!)!;
    assert.equal(st.state, 'failed', JSON.stringify(st));
    assert.equal(st.error?.code, 'invalid-config', JSON.stringify(st.error));
    assert.match(st.error?.message ?? '', /not an HTML document \(application\/pdf\)/);
    assert.equal(st.cycle, 0);
    assert.equal(crawls, 0);

    // 2. Direct probeAppVersion on Content-Disposition: attachment (even with text/html) and redirect to
    //    PDF: refusals. A 503 in plain text (a gateway during a deploy) is an outage, to be waited for.
    for (const [path, kind, expected] of [
      ['/download.html', 'blocked', /Content-Disposition: attachment/],
      ['/redir-pdf', 'blocked', /application\/pdf/],
      ['/busy', 'unreachable', /text\/plain\), status 503/],
    ] as const) {
      const cfg = buildConfig({
        target: 'att',
        startUrl: `${base}${path}`,
        outDir: runsDir,
        politeness: { actionDelayMs: 250, settleTimeoutMs: 500, navigationTimeoutMs: 10_000, maxLoadAvg: 0, loadWaitSec: 1 },
        screenshots: false,
      });
      await assert.rejects(
        probeAppVersion(cfg, { width: 1280, height: 800 }),
        (e: unknown) => e instanceof ProbeRefusedError && e.kind === kind && expected.test(e.message),
      );
    }
  } finally {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await new Promise<void>((r) => server.close(() => r()));
  }
});

test('review round 1, finding 2 (probe): robots.txt 503 throws ProbeRefusedError(unreachable) and fails app-unreachable (fail-closed); Disallow fails invalid-config', { timeout: 120_000 }, async () => {
  let robotsMode: '503' | 'disallow' = '503';
  let appHits = 0;
  const server: Server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
    if (path === '/robots.txt') {
      if (robotsMode === '503') {
        res.writeHead(503, { 'content-type': 'text/plain' });
        res.end('Service Unavailable');
      } else {
        res.writeHead(200, { 'content-type': 'text/plain' });
        res.end('User-agent: *\nDisallow: /\n');
      }
      return;
    }
    appHits++;
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><h1>app</h1>');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;
  const savedEnv = { ARIADNE_HOME: process.env.ARIADNE_HOME, ARIADNE_LOCK: process.env.ARIADNE_LOCK, ARIADNE_RUNS: process.env.ARIADNE_RUNS };
  try {
    const makeCfg = (limitSec: number): { home: string; cfgFile: string } => {
      const home = mkdtempSync(join(tmpdir(), 'ariadne-f2p-home-'));
      const lockDir = mkdtempSync(join(tmpdir(), 'ariadne-f2p-lock-'));
      const runsDir = mkdtempSync(join(tmpdir(), 'ariadne-f2p-runs-'));
      const cfgDir = mkdtempSync(join(tmpdir(), 'ariadne-f2p-cfg-'));
      made.push(home, lockDir, runsDir, cfgDir);
      process.env.ARIADNE_HOME = home;
      process.env.ARIADNE_LOCK = join(lockDir, 'crawl.lock');
      delete process.env.ARIADNE_RUNS;
      const cfgFile = join(cfgDir, 'robots.json');
      writeFileSync(cfgFile, JSON.stringify({
        target: 'robots-probe',
        safety: { clerkDevHandshake: { keyPaths: ['/key'] } },
        startUrl: `${base}/app/`,
        outDir: runsDir,
        politeness: { actionDelayMs: 250, settleTimeoutMs: 500, navigationTimeoutMs: 10_000, maxLoadAvg: 0, loadWaitSec: 1 },
        screenshots: false,
        queue: { minFreeBytes: 1024 * 1024, appVersionUnknownLimitSec: limitSec },
      }));
      return { home, cfgFile };
    };

    // 1. robots.txt 503: fail-closed (0 hits to /app/), ProbeRefusedError('unreachable'), queue treats as outage (app-unreachable).
    robotsMode = '503';
    appHits = 0;
    {
      const { home, cfgFile } = makeCfg(1);
      const added = await queueAdd(['--config', cfgFile, '--viewports', 'desktop', '--mode', 'full', '--session-limit', '60']);
      assert.equal(added.exit, 0);
      await runWorker({
        acquire: (p?: string, info?: string) => acquireLockHandle(p, info),
        deps: { crawl: async () => { throw new Error('should not crawl'); } },
        load: () => 0,
        stallBackoffMs: 50,
        log: () => {},
      });
      assert.equal(appHits, 0, 'robots.txt 503 stays fail-closed');
      const st = loadJobIn(home, added.env.jobId!)!;
      assert.equal(st.state, 'failed');
      assert.equal(st.error?.code, 'app-unreachable', JSON.stringify(st.error));
    }

    // 2. robots.txt 200 Disallow: /: fail-closed (0 hits to /app/), queue refuses immediately (invalid-config).
    robotsMode = 'disallow';
    appHits = 0;
    {
      const { home, cfgFile } = makeCfg(60);
      const added = await queueAdd(['--config', cfgFile, '--viewports', 'desktop', '--mode', 'full', '--session-limit', '60']);
      assert.equal(added.exit, 0);
      await runWorker({
        acquire: (p?: string, info?: string) => acquireLockHandle(p, info),
        deps: { crawl: async () => { throw new Error('should not crawl'); } },
        load: () => 0,
        stallBackoffMs: 50,
        log: () => {},
      });
      assert.equal(appHits, 0, 'robots.txt Disallow stays fail-closed');
      const st = loadJobIn(home, added.env.jobId!)!;
      assert.equal(st.state, 'failed');
      assert.equal(st.error?.code, 'invalid-config', JSON.stringify(st.error));
      assert.equal(st.cycle, 0);
    }
  } finally {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await new Promise<void>((r) => server.close(() => r()));
  }
});
