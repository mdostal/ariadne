// flow-result-goal, end to end: a small app whose results change neither the route nor (for most)
// the page structure. The crawl maps it, then the crawler's result probe presses each flow's final
// action and waits for its signal: a status element revealed (selector), an aria-live announcement
// (liveRegion), an aria-pressed toggle (attribute), a camera preview on a fake camera (a DOM property), a same-page anchor (urlHash), a toast (text), a
// button that appears after an allowed write (role), a route then a switch (route + attribute), a
// button whose result never comes (result-timeout), a button whose press sends a write that
// safety refuses (blocked-by-safety, and the write never reaches the server), a risky button
// (blocked-by-safety, never pressed), a final action that is not there (final-action-not-found),
// and an old route-only flow (unchanged). Then digest, measures.md, scores.json and the chart.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chartSnapshot } from '../src/chart.ts';
import { CHART_DEFAULTS } from '../src/chart-config.ts';
import { buildConfig, type FlowSpec } from '../src/config.ts';
import { Crawler } from '../src/crawler.ts';
import { measure } from '../src/digest.ts';
import { measuresMarkdown } from '../src/digest-out.ts';
import { measureRun } from '../src/measure/index.ts';
import { readResults, RESULTS_FILE, type ResultsFile } from '../src/result-goal.ts';

const HOME = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Result fixture</title>
<style>.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)} #quickstart{margin-top:2400px}</style></head>
<body><main>
<h1>Result fixture</h1>
<nav><a href="/settings">Settings</a></nav>
<section><h2>Camera</h2><button id="reveal" type="button">Show status</button><p id="status" hidden>Camera ready</p>
<video id="cam" muted playsinline width="160" height="90"></video><button id="cam-start" type="button">Start preview</button></section>
<section><h2>Check</h2><button id="announce" type="button">Run check</button><div id="live" class="sr" aria-live="polite"></div></section>
<section><h2>Mic</h2><button id="mute" type="button" aria-pressed="false">Mute</button></section>
<section><h2>Share</h2><button id="copy" type="button">Copy link</button><div id="toasts"></div></section>
<section><h2>Echo</h2><button id="never" type="button">Start echo test</button></section>
<section><h2>Server</h2><button id="ping" type="button">Ping server</button><p id="pong"></p>
<button id="echo" type="button">Echo now</button><div id="echo-out"></div>
<button id="del" type="button">Delete draft</button></section>
<a href="#quickstart">Install</a>
<section id="quickstart"><h2>Quickstart</h2><p>npm i</p></section>
</main>
<script>
document.getElementById('reveal').onclick = function () { document.getElementById('status').hidden = false; };
document.getElementById('cam-start').onclick = function () {
  navigator.mediaDevices.getUserMedia({ video: true }).then(function (st) { var v = document.getElementById('cam'); v.srcObject = st; v.play(); }, function () {});
};
document.getElementById('announce').onclick = function () { setTimeout(function () { document.getElementById('live').textContent = 'All checks passed'; }, 600); };
document.getElementById('mute').onclick = function () { var b = this; b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') === 'true' ? 'false' : 'true'); };
document.getElementById('copy').onclick = function () { var d = document.createElement('div'); d.textContent = 'Link copied'; document.getElementById('toasts').appendChild(d); };
document.getElementById('never').onclick = function () {};
document.getElementById('ping').onclick = function () {
  fetch('/api/ping', { method: 'POST', body: 'x' }).then(function (r) { return r.text(); }).then(function (t) { document.getElementById('pong').textContent = t; }, function () {});
};
document.getElementById('echo').onclick = function () {
  fetch('/api/echo', { method: 'POST', body: 'x' }).then(function (r) { return r.text(); }).then(function () {
    var b = document.createElement('button'); b.type = 'button'; b.textContent = 'Copy result'; document.getElementById('echo-out').appendChild(b);
  });
};
document.getElementById('del').onclick = function () { fetch('/api/draft', { method: 'DELETE' }); };
</script></body></html>`;

const SETTINGS = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Settings</title></head>
<body><main><h1>Settings</h1><a href="/">Home</a>
<button id="dark" type="button" role="switch" aria-checked="false">Dark mode</button>
</main><script>
document.getElementById('dark').onclick = function () { this.setAttribute('aria-checked', this.getAttribute('aria-checked') === 'true' ? 'false' : 'true'); };
</script></body></html>`;

interface Hit { method: string; path: string }

async function startApp(): Promise<{ url: string; hits: Hit[]; close(): Promise<void> }> {
  const hits: Hit[] = [];
  const server: Server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    hits.push({ method: req.method ?? 'GET', path });
    req.resume();
    if (path === '/') return void res.writeHead(200, { 'content-type': 'text/html' }).end(HOME);
    if (path === '/settings') return void res.writeHead(200, { 'content-type': 'text/html' }).end(SETTINGS);
    if (path === '/api/ping') return void res.writeHead(200, { 'content-type': 'text/plain' }).end('pong');
    if (path === '/api/echo') return void res.writeHead(200, { 'content-type': 'text/plain' }).end('echo ok');
    res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}/`, hits, close: () => new Promise<void>((r) => server.close(() => r())) };
}

const FLOWS: FlowSpec[] = [
  { name: 'reveal status', goal: { result: { selector: '#status' } }, finalAction: 'show status' },
  // fakeMediaDevices: the fake camera opens, so the video gets frames (a DOM property, not an attribute).
  { name: 'camera', goal: { result: { attribute: { selector: '#cam', name: 'readyState', value: '^[1-4]$' } } }, finalAction: 'start preview' },
  { name: 'announce', goal: { result: { liveRegion: true } }, finalAction: 'run check' },
  { name: 'toggle mute', goal: { result: { attribute: { selector: '#mute', name: 'aria-pressed', value: '^true$' } } }, finalAction: '^mute$' },
  { name: 'install', goal: { result: { urlHash: '^#quickstart$' } }, finalAction: '^install$' },
  { name: 'copy link', goal: { result: { text: 'link copied' } }, finalAction: 'copy link' },
  { name: 'allowed echo', goal: { result: { role: 'button', name: 'copy result' } }, finalAction: 'echo now' },
  { name: 'dark mode', goal: { route: '^/settings', result: { attribute: { selector: '#dark', name: 'aria-checked', value: '^true$' } } }, finalAction: 'dark mode' },
  { name: 'echo never', goal: { result: { text: 'echo finished', timeoutMs: 1500 } }, finalAction: 'start echo test' },
  { name: 'ping', goal: { result: { text: 'pong', timeoutMs: 4000 } }, finalAction: 'ping server' },
  { name: 'risky', goal: { result: { selector: '#nope' } }, finalAction: 'delete draft' },
  { name: 'missing', goal: { result: { selector: '#nope' } }, finalAction: 'launch rocket' },
  { name: 'go to settings', goal: { route: '^/settings' } },
];

test('result goals: the probe presses each final action, waits for its signal, and the digest, scores.json and the chart report it', { timeout: 600_000 }, async (t) => {
  const app = await startApp();
  t.after(() => app.close());
  const outDir = mkdtempSync(join(tmpdir(), 'ariadne-result-goal-'));
  t.after(() => rmSync(outDir, { recursive: true, force: true }));
  const config = buildConfig({
    target: 'result-fixture',
    startUrl: app.url,
    budget: { maxStates: 25, maxDepth: 3, timeLimitSec: 900, perRouteCap: 8, maxActionsPerState: 30, maxSelectOptions: 1 },
    politeness: { actionDelayMs: 250, settleTimeoutMs: 1000, navigationTimeoutMs: 20000, maxLoadAvg: 0, loadWaitSec: 1 },
    safety: { respectRobots: false, robotsOptOutReason: 'local test fixture', mutatingAllowPatterns: ['/api/echo$'] },
    screenshots: { enabled: false },
    fakeMediaDevices: true,
    outDir,
    measure: { flows: FLOWS, thresholds: { flow: { resultMs: 450 } } },
  });
  const lines: string[] = [];
  const { graph, runDir } = await new Crawler({ config, viewport: 'desktop', mode: 'full', sessionLimitSec: 600, log: (m) => lines.push(m) }).run();
  const log = lines.join('\n');
  assert.equal(graph.snapshot.status, 'complete', `${graph.snapshot.stopReason}\n${log}`);

  const results = readResults(runDir, graph.snapshot.id) as ResultsFile;
  assert.ok(results, `${RESULTS_FILE} was written\n${log}`);
  const by = new Map(results.flows.map((o) => [o.name, o]));
  // The route-only flow is never probed.
  assert.deepEqual([...by.keys()].sort(), FLOWS.filter((f) => f.goal?.result).map((f) => f.name).sort());
  const expect: Record<string, [string, string | null, number]> = {
    'reveal status': ['reached', 'selector', 1],
    camera: ['reached', 'attribute', 1],
    announce: ['reached', 'liveRegion', 1],
    'toggle mute': ['reached', 'attribute', 1],
    install: ['reached', 'urlHash', 1],
    'copy link': ['reached', 'text', 1],
    'allowed echo': ['reached', 'role', 1],
    'dark mode': ['reached', 'attribute', 2],
    'echo never': ['result-timeout', null, 1],
    ping: ['blocked-by-safety', null, 1],
    risky: ['blocked-by-safety', null, 0],
    missing: ['final-action-not-found', null, 0],
  };
  for (const [name, [status, signal, steps]] of Object.entries(expect)) {
    const o = by.get(name)!;
    assert.equal(o.status, status, `${name}: ${JSON.stringify(o)}\n${log}`);
    assert.equal(o.signal, signal, name);
    assert.equal(o.steps, steps, `${name} steps`);
    if (status === 'reached') {
      assert.ok(o.resultMs !== null && o.resultMs >= 0 && o.timeToResultMs !== null && o.timeToResultMs >= o.resultMs, `${name}: times ${o.resultMs} / ${o.timeToResultMs}`);
      assert.equal(o.reason, null);
    } else {
      assert.equal(o.resultMs, null);
      assert.ok(o.reason, `${name} says why`);
    }
  }
  assert.ok(by.get('announce')!.resultMs! >= 550, `the announcement comes 600 ms after the press (${by.get('announce')!.resultMs})`);
  assert.equal(by.get('install')!.detail, '#quickstart');
  assert.match(by.get('ping')!.reason!, /blockMutatingRequests refused .*POST .*\/api\/ping/);
  assert.ok(by.get('ping')!.blockedRequests.some((r) => r.startsWith('write: POST')));
  assert.match(by.get('risky')!.reason!, /was not pressed: it is risky \(destructive/);
  assert.equal(by.get('risky')!.pressed, null);
  // Safety held: the refused write and the risky one never reached the app; the allowed one did.
  assert.deepEqual(app.hits.filter((h) => h.path === '/api/ping' || h.path === '/api/draft'), []);
  assert.ok(app.hits.some((h) => h.method === 'POST' && h.path === '/api/echo'));

  // The digest: result flows count the press, are found only when reached, and are flagged long by resultMs.
  const report = measure(graph, config.measure, null, [], results);
  const f = new Map(report.flows.map((x) => [x.name, x]));
  assert.equal(f.get('reveal status')!.found, true);
  assert.equal(f.get('reveal status')!.steps, 1);
  assert.equal(f.get('reveal status')!.path.at(-1)!.label, 'click button "Show status"');
  assert.equal(f.get('dark mode')!.steps, 2);
  assert.equal(f.get('dark mode')!.resultStatus, 'reached');
  assert.equal(f.get('announce')!.long, true);
  assert.ok(f.get('announce')!.longReasons.some((r) => /^resultMs \d+ >= 450$/.test(r)), f.get('announce')!.longReasons.join('; '));
  for (const n of ['echo never', 'ping', 'risky', 'missing']) {
    assert.equal(f.get(n)!.found, false, n);
    assert.equal(f.get(n)!.resultStatus, expect[n]![0], n);
    assert.match(f.get(n)!.reason!, new RegExp(`^result ${expect[n]![0]}`), n);
  }
  assert.equal(f.get('go to settings')!.resultStatus, 'route-only');
  assert.equal(f.get('go to settings')!.result, null);
  assert.equal(f.get('go to settings')!.found, true);
  const md = measuresMarkdown(report);
  assert.match(md, /- Result goals: 12; reached: 8; not measurable: \*\*4\*\*/);
  assert.match(md, /### Result goals/);
  assert.match(md, /\| echo never \| \*\*result-timeout\*\* \| 1 \|/);

  // scores.json carries the probe's raw values.
  const scores = JSON.parse(readFileSync(measureRun(runDir).scoresPath, 'utf8'));
  assert.equal(scores.results['dark mode'].status, 'reached');
  assert.equal(scores.results['dark mode'].steps, 2);
  assert.equal(typeof scores.results['dark mode'].timeToResultMs, 'number');
  assert.equal(scores.results.ping.status, 'blocked-by-safety');

  // The chart shows the status and times of each flow.
  const chart = chartSnapshot({ graph, measures: report }, CHART_DEFAULTS);
  const cf = new Map(chart.flows.map((x) => [x.name, x]));
  assert.equal(cf.get('install')!.resultStatus, 'reached');
  assert.equal(cf.get('install')!.resultSignal, 'urlHash');
  assert.equal(typeof cf.get('install')!.resultMs, 'number');
  assert.equal(cf.get('missing')!.resultStatus, 'final-action-not-found');
  assert.equal(cf.get('go to settings')!.resultStatus, 'route-only');
});

// PANT-4393: a crawl the session limit ends is `interrupted`, but its result goals are still probed
// on the graph it left (the kit's pass.sh always passes --session-limit). A stop request is not.
const WIDE_PAGES = 40;
const WIDE_HOME = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Wide fixture</title></head>
<body><main><h1>Wide fixture</h1><button id="reveal" type="button">Show status</button><p id="status" hidden>Ready</p>
<nav>${Array.from({ length: WIDE_PAGES }, (_, i) => `<a href="/p/${i}">Page ${i}</a>`).join(' ')}</nav></main>
<script>document.getElementById('reveal').onclick = function () { document.getElementById('status').hidden = false; };</script></body></html>`;
const widePage = (i: number) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Page ${i}</title></head>
<body><main><h1>Page ${i}</h1><a href="/">Home</a><a href="/p/${i}/more">More ${i}</a></main></body></html>`;

async function startWideApp(): Promise<{ url: string; close(): Promise<void> }> {
  const server: Server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    req.resume();
    if (path === '/') return void res.writeHead(200, { 'content-type': 'text/html' }).end(WIDE_HOME);
    const m = /^\/p\/(\d+)/.exec(path);
    if (m) return void res.writeHead(200, { 'content-type': 'text/html' }).end(widePage(Number(m[1])));
    res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}/`, close: () => new Promise<void>((r) => server.close(() => r())) };
}

test('result goals: a crawl the session limit ends still probes them; a stop request does not', { timeout: 300_000 }, async (t) => {
  const app = await startWideApp();
  t.after(() => app.close());
  const outDir = mkdtempSync(join(tmpdir(), 'ariadne-result-goal-limit-'));
  t.after(() => rmSync(outDir, { recursive: true, force: true }));
  const config = buildConfig({
    target: 'result-limit-fixture',
    startUrl: app.url,
    budget: { maxStates: 200, maxDepth: 4, timeLimitSec: 900, perRouteCap: 8, maxActionsPerState: 60, maxSelectOptions: 1 },
    politeness: { actionDelayMs: 250, settleTimeoutMs: 1000, navigationTimeoutMs: 20000, maxLoadAvg: 0, loadWaitSec: 1 },
    safety: { respectRobots: false, robotsOptOutReason: 'local test fixture' },
    screenshots: { enabled: false },
    outDir,
    measure: { flows: [{ name: 'reveal status', goal: { result: { selector: '#status' } }, finalAction: 'show status' }] },
  });

  const lines: string[] = [];
  const { graph, runDir } = await new Crawler({ config, viewport: 'desktop', mode: 'full', sessionLimitSec: 3, log: (m) => lines.push(m) }).run();
  const log = lines.join('\n');
  assert.equal(graph.snapshot.status, 'interrupted', log);
  assert.match(graph.snapshot.stopReason ?? '', /^session limit 3s/, log);
  assert.ok(graph.states.length < WIDE_PAGES, `the limit cut the crawl short (${graph.states.length} states)`);
  const results = readResults(runDir, graph.snapshot.id) as ResultsFile;
  assert.ok(results, `${RESULTS_FILE} was written after the session-limit stop\n${log}`);
  const o = results.flows.find((x) => x.name === 'reveal status')!;
  assert.equal(o.status, 'reached', `${JSON.stringify(o)}\n${log}`);
  assert.equal(o.steps, 1);
  assert.equal(measure(graph, config.measure, null, [], results).flows[0]!.resultStatus, 'reached');

  // A stop request (a cancel, a signal) still skips the probe, and the log says why.
  const lines2: string[] = [];
  const crawler = new Crawler({ config, viewport: 'desktop', mode: 'full', sessionLimitSec: 600, log: (m) => {
    lines2.push(m);
    if (m.startsWith('explore ')) crawler.requestStop();
  } });
  const stopped = await crawler.run();
  const log2 = lines2.join('\n');
  assert.equal(stopped.graph.snapshot.status, 'interrupted', log2);
  assert.equal(readResults(stopped.runDir, stopped.graph.snapshot.id), null, log2);
  assert.match(log2, /result goals: 1 flow\(s\) not probed \(stop requested\)/);
});
