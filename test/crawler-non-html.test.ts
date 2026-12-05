// Crawl follow-ups F11: a link to a document that is not HTML (a Markdown file, text, a PDF) signed the
// whole member out of a signed-in crawl: the auth guard found no Clerk on it ("signed out: unverified").
// The main frame's response decides: text/html and application/xhtml+xml are pages, anything else with
// a Content-Type is not. Such a document is never loaded: no state, no guard verdict, the session goes
// on, and the action's edge says where it went (note `non-html: <type> <path>`). An HTML page the guard
// cannot verify still stops the member. On the fake Clerk app (test/fixtures/clerk-app.ts, /g-docs/).
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildConfig, type CrawlConfig } from '../src/config.ts';
import { crawl, documentType, nonHtmlNote } from '../src/crawler.ts';
import { memberRefusal } from '../src/crawl/queue.ts';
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
