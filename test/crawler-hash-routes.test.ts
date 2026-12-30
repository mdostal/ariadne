// PANT-4392: in a hash-routed app (Sosia: #/talk, #/waiting) the fragment is the route. stripHash cut
// every fragment, so each screen got the start URL as its entry URL while signature.ts counted the
// fragment: states and their entry URLs disagreed. A '#/' fragment is now kept; a plain anchor
// (#section) is still cut.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildConfig } from '../src/config.ts';
import { crawl, stripHash } from '../src/crawler.ts';

const PAGE = `<!doctype html><html><head><title>Hash app</title></head><body>
<nav><a href="#/talk">Talk</a> <a href="#/waiting">Waiting</a> <a href="#about">About</a></nav>
<main id="view"></main><section id="about"><p>About this app</p></section>
<script>
  const views = { '#/talk': '<h1>Talk</h1><p>Say something</p>', '#/waiting': '<h1>Waiting</h1><p>Please wait</p>' };
  function render() { document.getElementById('view').innerHTML = views[location.hash] || '<h1>Home</h1>'; }
  addEventListener('hashchange', render);
  render();
</script></body></html>`;

let server: Server;
let base = '';
let dir = '';
before(async () => {
  server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(PAGE);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  dir = mkdtempSync(join(tmpdir(), 'ariadne-hashroutes-'));
});
after(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  if (dir) rmSync(dir, { recursive: true, force: true });
});

test('PANT-4392: stripHash keeps a #/ route and cuts a plain anchor', () => {
  assert.equal(stripHash('https://a.test/app#/x'), 'https://a.test/app#/x');
  assert.equal(stripHash('https://a.test/app?q=1#/talk/42'), 'https://a.test/app?q=1#/talk/42');
  assert.equal(stripHash('https://a.test/app#section'), 'https://a.test/app');
  assert.equal(stripHash('https://a.test/app#'), 'https://a.test/app');
  assert.equal(stripHash('https://a.test/app'), 'https://a.test/app');
});

test('PANT-4392: a hash-routed app is crawled with one entry URL per route', { timeout: 120_000 }, async () => {
  const config = buildConfig({
    target: 'hash-app',
    startUrl: base,
    budget: { maxStates: 8, maxDepth: 2, timeLimitSec: 90, perRouteCap: 4, maxActionsPerState: 10, maxSelectOptions: 1 },
    politeness: { actionDelayMs: 250, settleTimeoutMs: 800, navigationTimeoutMs: 10_000, maxLoadAvg: 0, loadWaitSec: 1 },
    screenshots: false,
    outDir: join(dir, 'runs'),
  } as Parameters<typeof buildConfig>[0]);
  const { graph } = await crawl({ config, viewport: 'desktop', log: () => {} });
  const byRoute = new Map<string, string | null>();
  for (const s of graph.states) {
    const hash = s.entryUrl ? new URL(s.entryUrl).hash : null;
    if (hash === '#/talk' || hash === '#/waiting') byRoute.set(hash, s.entryUrl);
  }
  assert.equal(byRoute.get('#/talk'), `${base}#/talk`, JSON.stringify(graph.states.map((s) => [s.route, s.entryUrl])));
  assert.equal(byRoute.get('#/waiting'), `${base}#/waiting`);
  // A plain anchor is no route: no state's entry URL keeps '#about'.
  assert.ok(graph.states.every((s) => !s.entryUrl?.includes('#about')));
});
