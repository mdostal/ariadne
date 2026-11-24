import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import type { Server } from 'node:http';
import { ask, cleanDrift, clientBundle, createGuideServer, driftSummary, listen } from '../src/guide-server.ts';
import { handle, serveMcp, TOOLS } from '../src/guide-mcp.ts';
import { guideConfig, guideGraph } from './guide-helpers.ts';

const cfg = guideConfig();
const graphs = [guideGraph()];
const driftLog = join(mkdtempSync(join(tmpdir(), 'ariadne-guide-')), 'drift.jsonl');
let server: Server;
let base: string;

before(async () => {
  server = createGuideServer({ graphs, settings: cfg, server: { ...cfg.guide.server, corsOrigins: ['https://app.test'], maxBodyBytes: 600 }, driftLog });
  base = await listen(server, '127.0.0.1', 0);
});
after(() => new Promise<void>((r) => server.close(() => r())));

test('ask: required goal, unknown snapshot, and a found route', () => {
  assert.deepEqual(ask({ graphs, settings: cfg }, { goal: '  ' }), { ok: false, status: 400, error: 'goal is required' });
  const none = ask({ graphs, settings: cfg }, { goal: 'team', role: 'admin' });
  assert.equal(none.ok, false);
  assert.match((none as { error: string }).error, /loaded: signed-out\/desktop/);
  const r = ask({ graphs, settings: cfg }, { goal: 'buy a plan', from: '/about' });
  assert.ok(r.ok);
  assert.deepEqual(r.answer.path, ['about', 'pricing']);
  assert.match(r.text, /To buy a plan \(2 steps\)/);
});

test('GET /route returns the answer as JSON (or text), with CORS only for listed origins', async () => {
  const res = await fetch(`${base}/route?goal=${encodeURIComponent('who works here')}&from=${encodeURIComponent('https://app.test/')}`, { headers: { origin: 'https://app.test' } });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('access-control-allow-origin'), 'https://app.test');
  const a = await res.json();
  assert.equal(a.found, true);
  assert.equal(a.steps[0].control.selector.css, '#open-menu');
  assert.equal(a.steps[0].control.placement, 'middle center');

  const other = await fetch(`${base}/route?goal=team`, { headers: { origin: 'https://evil.test' } });
  assert.equal(other.headers.get('access-control-allow-origin'), null);
  await other.body?.cancel();

  const text = await (await fetch(`${base}/route?goal=team%20page&format=text`)).text();
  assert.match(text, /1\. Click “Open menu” button/);

  assert.equal((await fetch(`${base}/route`)).status, 400);
  assert.equal((await fetch(`${base}/route?goal=x&viewport=phone`)).status, 404);
  const pre = await fetch(`${base}/route`, { method: 'OPTIONS', headers: { origin: 'https://app.test' } });
  assert.equal(pre.status, 204);
  assert.match(pre.headers.get('access-control-allow-methods') ?? '', /POST/);
});

test('GET /goals, /snapshots, /health, /client.js, /driver.js', async () => {
  const goals = await (await fetch(`${base}/goals`)).json();
  assert.deepEqual(goals.map((g: { name: string }) => g.name), ['meet the team', 'buy a plan']);
  const snaps = await (await fetch(`${base}/snapshots`)).json();
  assert.equal(snaps[0].states, 8);
  assert.deepEqual(await (await fetch(`${base}/health`)).json(), { ok: true, snapshots: 1 });
  const js = await fetch(`${base}/client.js`);
  assert.match(js.headers.get('content-type')!, /javascript/);
  const src = await js.text();
  assert.match(src, /var collect = \(\/\/ In-page collector/);
  assert.match(src, /window\.AriadneGuide/);
  new Function(src); // parses
  assert.equal(src, clientBundle());
  const drv = await fetch(`${base}/driver.js`);
  assert.equal(drv.status, 200);
  assert.match(await drv.text(), /this\.driver\.js=/);
  assert.equal((await fetch(`${base}/nope`)).status, 404);
});

test('POST /drift: cleaned, logged and summarised; bad and oversized bodies refused', async () => {
  const post = (body: string) => fetch(`${base}/drift`, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
  const d = { kind: 'drift', via: 'roleName', snapshotId: 's', stateId: 'home', controlKey: 'button|Open menu|0', name: 'Open menu', step: 1, url: 'https://app.test/?email=a@b.c#x', extra: 'dropped' };
  assert.equal((await post(JSON.stringify(d))).status, 202);
  assert.equal((await post(JSON.stringify({ ...d, kind: 'break', via: 'missing' }))).status, 202);
  assert.equal((await post(JSON.stringify({ ...d, controlKey: 'tab|Yearly|0', stateId: 'pricing' }))).status, 202);
  assert.equal((await post('not json')).status, 400);
  assert.equal((await post(JSON.stringify({ kind: 'oops' }))).status, 400);
  assert.equal((await post(JSON.stringify({ ...d, name: 'x'.repeat(2000) }))).status, 413);

  const rows = await (await fetch(`${base}/drift`)).json();
  assert.equal(rows.length, 2);
  assert.equal(rows[0].controlKey, 'button|Open menu|0', 'breaks first');
  assert.equal(rows[0].breaks, 1);
  assert.equal(rows[0].drifts, 1);
  assert.deepEqual(rows[0].vias, { roleName: 1, missing: 1 });
  assert.deepEqual(driftSummary(driftLog), rows);
});

test('cleanDrift keeps known fields, bounds strings and strips query strings', () => {
  const c = cleanDrift({ kind: 'break', url: 'https://a.test/x?token=1#y', name: 'n'.repeat(400), step: 1.5, evil: 1 })!;
  assert.equal(c.url, 'https://a.test/x');
  assert.equal(c.name!.length, 300);
  assert.equal(c.step, null);
  assert.ok(!('evil' in c));
  assert.equal(cleanDrift({ kind: 'nope' }), null);
  assert.equal(cleanDrift('x'), null);
});

const mcp = { graphs, settings: cfg, driftLog, version: '0.1.0' };

test('MCP: initialize, tools/list, notifications, unknown methods', () => {
  const init = handle(mcp, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } } }) as any;
  assert.equal(init.result.protocolVersion, '2025-03-26');
  assert.deepEqual(init.result.capabilities, { tools: { listChanged: false } });
  assert.equal(init.result.serverInfo.name, 'ariadne-guide');
  assert.equal((handle(mcp, { jsonrpc: '2.0', id: 9, method: 'initialize', params: { protocolVersion: '1999-01-01' } }) as any).result.protocolVersion, '2025-06-18');
  assert.equal(handle(mcp, { jsonrpc: '2.0', method: 'notifications/initialized' }), null);
  const list = handle(mcp, { jsonrpc: '2.0', id: 2, method: 'tools/list' }) as any;
  assert.deepEqual(list.result.tools.map((t: { name: string }) => t.name), ['ariadne_how_do_i', 'ariadne_goals', 'ariadne_report_drift']);
  assert.equal((handle(mcp, { jsonrpc: '2.0', id: 3, method: 'resources/list' }) as any).error.code, -32601);
  assert.equal((handle(mcp, { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'rm_rf' } }) as any).error.code, -32602);
  assert.ok(TOOLS.every((t) => t.inputSchema.type === 'object'));
});

test('MCP: ariadne_how_do_i answers with steps; the risky final step is not for agents', () => {
  const r = handle(mcp, { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'ariadne_how_do_i', arguments: { goal: 'buy a plan' } } }) as any;
  assert.equal(r.result.isError, undefined);
  const a = r.result.structuredContent;
  assert.equal(a.steps.at(-1).agentMayActivate, false);
  assert.equal(a.steps[0].control.playwright, "getByRole('link', { name: 'Pricing', exact: true })");
  assert.match(r.result.content[0].text, /yours to press/);
  const bad = handle(mcp, { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'ariadne_how_do_i', arguments: {} } }) as any;
  assert.equal(bad.result.isError, true);
  const goals = handle(mcp, { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'ariadne_goals', arguments: {} } }) as any;
  assert.equal(goals.result.structuredContent.snapshots[0].role, 'signed-out');
  const rep = handle(mcp, { jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'ariadne_report_drift', arguments: { kind: 'break', controlKey: 'tab|Monthly|0' } } }) as any;
  assert.equal(rep.result.content[0].text, 'recorded');
  assert.ok(driftSummary(driftLog).some((x) => x.controlKey === 'tab|Monthly|0'));
});

test('MCP over stdio: one JSON message per line, parse errors answered, ends with input', async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  const lines: any[] = [];
  output.on('data', (b: Buffer) => b.toString().split('\n').filter(Boolean).forEach((l) => lines.push(JSON.parse(l))));
  const done = serveMcp(mcp, input, output);
  input.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }) + '\n');
  input.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  input.write('{oops\n');
  input.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'ariadne_how_do_i', arguments: { goal: 'team page' } } }) + '\n');
  input.end();
  await done;
  await new Promise((r) => setImmediate(r));
  assert.equal(lines.length, 3);
  assert.equal(lines[0].id, 1);
  assert.equal(lines[1].error.code, -32700);
  assert.deepEqual(lines[2].result.structuredContent.path, ['home', 'menu', 'team']);
});
